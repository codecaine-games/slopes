import * as T from 'three'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { LENGTH } from '../course'
import { atlasWidth, type grow, height, snag } from './tree/grow'
import { brushes } from './tree/brush'
import { rootHeights, unpack } from './tree/pack'
import { materials } from './tree/material'
import { stands, type Tree } from './tree/stands'
import { loadForest, loadPlanting } from './packs'

const [packed, planting] = await Promise.all([loadForest(), loadPlanting?.()])

type Crown = ReturnType<typeof grow>
type Part = keyof Crown
const parts: Part[] = ['bark', 'needle', 'snow']
export const treeLimits = { near: 7, middle: 32, far: 296 } as const
const landscape = 1
const farShape = (variant: number) => (variant === 1 || variant === 4 ? 1 : 0)

// Three clears the range on upload. Keep an unconsumed range when a
// level or its shadow was hidden, and reuse the record on the next draw.
function uploader(attr: T.InstancedBufferAttribute) {
  const range = { start: 0, count: 0 }
  return (first: number, end: number) => {
    let start = first * attr.itemSize
    let limit = end * attr.itemSize
    if (attr.updateRanges.length) {
      start = Math.min(start, range.start)
      limit = Math.max(limit, range.start + range.count)
    } else attr.updateRanges.push(range)
    range.start = start
    range.count = limit - start
    attr.needsUpdate = true
  }
}

// All surfaces in a batch share the same transforms and transition data.
function batch(
  scene: T.Scene,
  entries: [T.BufferGeometry, T.MeshStandardMaterial][],
  capacity: number,
  depth?: T.MeshDepthMaterial,
) {
  const data = new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(T.DynamicDrawUsage)
  const snow = entries.find(([, mat]) => mat.userData.lookTerrain)?.[0]
  const fields: T.InstancedBufferAttribute[] = []
  const selected = entries[0][0].hasAttribute('species')
    ? new T.InstancedBufferAttribute(new Float32Array(capacity), 1)
    : null
  if (selected) {
    entries[0][0].setAttribute('selected', selected)
    fields.push(selected)
  }
  if (snow) {
    for (const key of ['drift', 'bed']) {
      const field = new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(
        T.DynamicDrawUsage,
      )
      snow.setAttribute(key, field)
      fields.push(field)
    }
  }
  const winter = new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(
    T.DynamicDrawUsage,
  )
  fields.push(winter)
  const atlas = entries[0][0] instanceof T.PlaneGeometry
  const meshes = entries.map(([geo, mat]) => {
    const mesh = new T.InstancedMesh(geo, mat, capacity)
    mesh.name = 'Conifers ' + mat.userData.lookKind
    mesh.frustumCulled = false // Already culled per tree.
    mesh.receiveShadow = !depth
    // Draw the close ridges before the many overlapping needle cutouts.
    // The atlas can then reject pixels hidden behind either surface.
    if (!depth) mesh.renderOrder = atlas ? 3 : mat.userData.lookKind === 'needle' ? 2 : 1
    if (depth) {
      mesh.castShadow = true
      mesh.layers.set(landscape)
      mesh.customDepthMaterial = depth
    }
    geo.setAttribute('treeData', data)
    geo.setAttribute('winter', winter)
    scene.add(mesh)
    return mesh
  })
  const transforms = meshes[0].instanceMatrix.setUsage(T.DynamicDrawUsage)
  for (const mesh of meshes) mesh.instanceMatrix = transforms
  const uploadData = uploader(data)
  const uploads = [...fields, transforms].map(uploader)
  const slots = new Array<Tree | undefined>(capacity)
  let version = transforms.version
  let first = capacity, end = 0, firstFade = capacity, endFade = 0
  const triangles = entries.reduce((n, [geo]) => n + geo.index!.count / 3, 0)
  let count = 0
  return {
    meshes,
    add(tree: Tree, fade = 1, profile = -1) {
      // A tree's transform and winter profile are fixed in this batch.
      // Only the fade can change in place. The initial warm draw can
      // overwrite a shared matrix, so also check for an external write.
      if (slots[count] === tree && transforms.version === version) {
        if (data.getX(count) !== Math.fround(fade)) {
          data.setX(count, fade)
          firstFade = Math.min(firstFade, count)
          endFade = count + 1
        }
        count++
        return
      }
      slots[count] = tree
      first = Math.min(first, count)
      end = count + 1
      selected?.setX(count, tree.variant)
      winter.setXYZW(count, tree.lean, tree.tint, tree.load, profile)
      meshes[0].setMatrixAt(count, tree.matrix)
      if (snow) {
        tree.drift.toArray(fields[0].array, count * 4)
        fields[1].setXYZW(count, tree.bed.x, tree.bed.y, tree.bed.z, tree.rim)
      }
      data.setXYZW(count++, fade, atlas ? tree.variant : tree.bed.w, tree.slopeX, tree.slopeZ)
    },
    finish() {
      for (const mesh of meshes) {
        mesh.visible = count > 0
        mesh.count = count
      }
      if (end) {
        for (const upload of uploads) upload(first, end)
        version = transforms.version
      }
      if (end || endFade) {
        uploadData(Math.min(first, firstFade), Math.max(end, endFade))
        first = firstFade = capacity
        end = endFade = 0
      }
      const total = depth ? 0 : count * triangles
      count = 0
      return total
    },
  }
}

// Single draw per variant for shadow depth. Solid surfaces sample an opaque
// patch of the needle map. The branchlets retain their real alpha cutouts.
function caster(crown: Crown) {
  return mergeGeometries(parts.map((part) => crown[part]))
}

// All three detail bands use the same range. Select the three cutoffs.
// An entry outside a band's radius cannot displace any entry inside it.
function distanceAt(ranges: Float64Array, count: number, rank: number) {
  if (rank >= count) return Infinity
  let lo = 0, hi = count - 1
  while (lo < hi) {
    const pivot = ranges[(lo + hi) >>> 1]
    let i = lo, j = hi
    while (i <= j) {
      while (ranges[i] < pivot) i++
      while (ranges[j] > pivot) j--
      if (i <= j) {
        const tmp = ranges[i]
        ranges[i++] = ranges[j]
        ranges[j--] = tmp
      }
    }
    if (rank <= j) hi = j
    else if (rank >= i) lo = i
    else break
  }
  return ranges[rank]
}

export function forest(scene: T.Scene) {
  const trees = stands(rootHeights(planting ?? packed))
  const meshes = unpack(packed, trees, planting)
  const mat = materials(meshes.rim, meshes.loads)
  const batches: ReturnType<typeof batch>[] = []
  function group(...args: Parameters<typeof batch>) {
    const b = batch(...args)
    batches.push(b)
    return b
  }
  const crown = (tree: Crown, capacity: number) =>
    group(
      scene,
      parts.filter((part) => tree[part].index!.count).map((part) => [tree[part], mat[part]]),
      capacity,
    )
  const shadow = (tree: Crown, capacity: number) =>
    group(scene, [[caster(tree), mat.needle]], capacity, mat.depth)
  const plane = () => new T.PlaneGeometry(atlasWidth, height + 0.8).translate(0, height * 0.5, 0)
  const wells = group(scene, [[meshes.apron, mat.ground]], treeLimits.middle)
  // One silhouette per variant across all three sun cascades.
  const shadows = meshes.shadow.map((tree) => shadow(tree, 512))
  // One bark + snow batch for all snags, with no transitions until the
  // atlas. Five green crowns x 3 parts x 2 levels + 2 far shapes x 3
  // parts + the snag, apron and atlas = 40 draws, even in a wide view.
  const dead = crown(meshes.middle[snag], treeLimits.far)
  const detail = brushes(scene, meshes.near, mat.brush, mat.blanket, mat.range, meshes.loads.image.height)
  // Pack the three smallest stems into one draw, freeing two slots for
  // the brush and its powder. The vertex shader keeps the matching stem.
  const shared = [0, 2, 3]
  const stems = mergeGeometries(
    shared.map((i) => {
      const geo = meshes.near[i].bark
      geo.setAttribute(
        'species',
        new T.BufferAttribute(new Float32Array(geo.attributes.position.count).fill(i), 1),
      )
      return geo
    }),
  )
  const trunks = group(scene, [[stems, mat.sharedBark]], treeLimits.near)
  // Outside the close band keep exactly the existing materials and draw
  // order. The alternate meshes share all geometry and instance uploads.
  const near = meshes.near.map((tree, i) => {
    const normal = crown(tree, treeLimits.near)
    const [wood, needles, cap] = normal.meshes
    function alternate(source: typeof wood, material: T.MeshStandardMaterial) {
      const mesh = new T.InstancedMesh(source.geometry, material, treeLimits.near)
      mesh.instanceMatrix = source.instanceMatrix
      mesh.name = source.name
      mesh.frustumCulled = false
      mesh.receiveShadow = true
      mesh.renderOrder = source.renderOrder
      scene.add(mesh)
      return mesh
    }
    const sprays = alternate(needles, mat.closeNeedle)
    const load = alternate(cap, mat.closeSnow)
    return {
      add: normal.add,
      switchLevel() {
        sprays.count = load.count = wood.count
        sprays.visible = load.visible = detail.active && wood.visible
        if (!detail.active) return
        needles.visible = cap.visible = false
        if (shared.includes(i)) wood.visible = false
      },
    }
  })
  const middle = meshes.middle.slice(0, snag).map((tree) => crown(tree, treeLimits.middle))
  const far = meshes.far.map((tree) => crown(tree, treeLimits.far))
  const ranks = group(scene, [[plane(), mat.stand]], trees.length)
  const outer = group(scene, [[plane(), mat.stand]], trees.length, mat.silhouette)

  const frustum = new T.Frustum()
  const projection = new T.Matrix4()
  const shadowMaps: T.Frustum[] = []
  const ranges = new Float64Array(trees.length)
  const visible = new Array<Tree>(trees.length)
  const before = scene.onBeforeRender
  let start = 0,
    end = trees.length,
    middleOrder = 1
  // The scene hook runs after camera updates and before both the render
  // list and shadow maps. This avoids a one-frame delay on capture seeks.
  scene.onBeforeRender = function (...args) {
    before.apply(this, args)
    const camera = args[2]
    // From below the finish, the middle crowns overlap the uphill drifts.
    // On Radeon, drawing piste then drifts then crowns can leave drift
    // colour at trunk depth. In group 0 the crown materials sort before
    // the drifts. Keep the usual occlusion order above the finish.
    const order = camera.position.z < -LENGTH ? 0 : 1
    if (middleOrder !== order) {
      for (const { meshes: [wood, , cap] } of middle) wood.renderOrder = cap.renderOrder = order
      middleOrder = order
    }
    frustum.setFromProjectionMatrix(
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse),
    )
    shadowMaps.length = 0
    for (const light of scene.children) {
      if (!(light instanceof T.DirectionalLight) || !light.castShadow) continue
      const sun = light.shadow
      if (sun.camera.layers.mask === 1) sun.camera.layers.enable(landscape)
      if (!sun.camera.layers.isEnabled(landscape) || !(sun.autoUpdate || sun.needsUpdate)) continue
      sun.updateMatrices(light)
      shadowMaps.push(sun.getFrustum())
    }
    detail.reset(camera, frustum)
    let rangeCount = 0
    let close = 0
    let shown = 0
    // These two lists are visited thousands of times per frame. Index
    // them directly so culling needs no iterator per tree during warmup.
    const planes = frustum.planes
    candidates: for (let i = start; i < end; i++) {
      const tree = trees[i]
      const { bounds, variant } = tree
      const d = bounds.center.distanceTo(camera.position)
      if (d < 325) {
        for (let j = 0; j < shadowMaps.length; j++) {
          if (!shadowMaps[j].intersectsSphere(bounds)) continue
          if (d < 32) shadows[variant].add(tree)
          else outer.add(tree)
          break
        }
      }
      let outside = 0
      for (let j = 0; j < planes.length; j++) {
        const plane = planes[j]
        // A tall trunk just outside a side plane need not draw a
        // complete close crown. Keep the wider sphere for tilted views.
        const extent = Math.min(bounds.radius, tree.reach + Math.abs(plane.normal.y) * bounds.radius)
        const gap = -plane.distanceToPoint(bounds.center) - extent
        if (gap <= outside) continue
        // Outside this plane and too far to affect even the widest
        // detail band. Shadow casters were already collected above.
        if (d + 3 * gap >= 72) continue candidates
        outside = gap
      }
      const range = d + 3 * outside
      if (range < 28) close++
      if (range < 72) ranges[rangeCount++] = range
      if (!outside) visible[shown++] = tree
    }
    const maxNear = close > treeLimits.near ? distanceAt(ranges, rangeCount, treeLimits.near) : Infinity
    const maxMid = distanceAt(ranges, rangeCount, treeLimits.middle)
    const farLimit = distanceAt(ranges, rangeCount, treeLimits.far)
    const maxFar = farLimit < 68 ? farLimit : Infinity
    for (let i = 0; i < shown; i++) {
      const tree = visible[i]
      const { bounds, variant } = tree
      const d = bounds.center.distanceTo(camera.position)
      // Switch whole branches in the near and middle bands. The atlas
      // takes over one tier at a time, from the foot to the leader.
      const size = tree.matrix.elements[5]
      // Beyond both outer blend limits the atlas is always fully opaque.
      const middleEnd = 23 + 15 * size
      if (d >= 68 && d >= middleEnd) {
        ranks.add(tree)
        continue
      }
      const a = T.MathUtils.smoothstep(
        d,
        Math.min(8 + 7 * size, maxNear * 0.72),
        Math.min(10 + 9 * size, maxNear),
      )
      const b = T.MathUtils.smoothstep(
        d,
        Math.min(19 + 13 * size, maxMid * 0.78),
        Math.min(middleEnd, maxMid),
      )
      const c = T.MathUtils.smoothstep(d, Math.min(54, maxFar * 0.81), Math.min(68, maxFar))
      // Bury the apron as the last middle branches fade. Use one batch
      // across variants so terrain lighting never reaches branch snow.
      if (b < 1) wells.add(tree, 1 - b)
      if (variant === snag) {
        if (c < 1) dead.add(tree, c > 0 ? -1 - c : 1)
        if (c > 0) ranks.add(tree, c)
        continue
      }
      if (a < 1) {
        const fade = a > 0 ? -a : 1
        if (shared.includes(variant)) trunks.add(tree, fade)
        near[variant].add(tree, fade)
        detail.add(tree, a)
      }
      if (a > 0 && b < 1) middle[variant].add(tree, b > 0 ? -b : a)
      if (b > 0 && c < 1) far[farShape(variant)].add(tree, c > 0 ? -1 - c : b, variant)
      if (c > 0) ranks.add(tree, c)
    }
    let available = 700000
    for (const b of batches) available -= b.finish()
    if (!detail.active) trunks.meshes[0].visible = false
    for (const level of near) level.switchLevel()
    detail.finish(available)
  }
  return (s: number) => {
    // Stands are sorted downhill. Move each edge only past the trees
    // crossed since the previous frame, including during reverse seeks.
    while (start > 0 && -trees[start - 1].bounds.center.z >= s - 450) start--
    while (start < trees.length && -trees[start].bounds.center.z < s - 450) start++
    while (end < trees.length && -trees[end].bounds.center.z <= s + 450) end++
    while (end > start && -trees[end - 1].bounds.center.z > s + 450) end--
  }
}
