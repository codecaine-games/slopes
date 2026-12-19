import * as T from 'three'
import { blanketGeometry, maxShoots } from './blanket'
import { generator } from '../sectors'
import type { Tree } from './stands'
import type { grow } from './grow'

const V = T.Vector3
type Crown = ReturnType<typeof grow>

// A unit shoot points along Y. X spans the old spray and Z points out
// of its face. Use one branched brush for all five species. The placement,
// width, twist and bend come from their own baked branch skeletons.
function shootGeometry() {
  const xyz: number[] = [],
    normals: number[] = [],
    uv: number[] = [],
    indices: number[] = []
  const rand = generator(913)
  const stem = (y: number) => new V(0, y, -0.052 * Math.sin(y * Math.PI))
  function tuft(a: T.Vector3, b: T.Vector3, width: number, planes: number) {
    const axis = b.clone().sub(a).normalize()
    const side = new V(0, 0, 1)
      .cross(axis)
      .normalize()
      .applyAxisAngle(axis, rand() * Math.PI)
    // The same twig carries two ranks of needles at right angles.
    // Stagger their tips so the two cutouts end at different heights.
    for (let j = 0; j < 2; j++) {
      side.applyAxisAngle(axis, Math.PI / 2)
      const tile = Math.floor(rand() * 4)
      if (j >= planes) continue
      const face = side.clone().cross(axis)
      const k = xyz.length / 3
      for (const end of [0, 1])
        for (const sign of [-1, 1]) {
          const p = (end ? b : a).clone()
          if (j) p.lerp(end ? a : b, end ? 0.09 : 0.04)
          p.addScaledVector(side, sign * width * (end ? 0.68 : 1))
          const n = face
            .clone()
            .addScaledVector(side, sign * 2.35)
            .addScaledVector(axis, end ? 0.7 : -0.12)
            .normalize()
          xyz.push(p.x, p.y, p.z)
          normals.push(n.x, n.y, n.z)
          uv.push((tile + 0.5 + sign * 0.49) / 4, end)
        }
      indices.push(k, k + 1, k + 3, k, k + 3, k + 2)
    }
  }
  // Spend the crossed planes on exposed lateral shoots. The inner
  // pairs and the short forks behind the snow share the same stem.
  for (let j = 0; j < 5; j++) tuft(stem(j / 5), stem((j + 1) / 5), 0.024, j < 3 ? 1 : 2)
  for (const sign of [-1, 1])
    for (let j = 0; j < 8; j++) {
      const t = 0.055 + 0.112 * j + rand() * 0.085
      const s = (0.115 + rand() * 0.11) * (1 - 0.34 * t)
      const a = stem(t)
      const b = a.clone().add(new V(sign * s, 0.025 + 0.126 * rand(), (rand() - 0.5) * 0.29))
      tuft(a, b, 0.019 + rand() * 0.011, j < 2 ? 1 : 2)
      if (j % 2 === 0) {
        const fork = a.clone().lerp(b, 0.53)
        const end = fork.clone().add(new V(0.07 * sign, 0.068 * rand(), 0.11 * (rand() - 0.44)))
        tuft(fork, end, 0.019, j === 4 ? 1 : 0)
      }
    }
  // A short upright fork near the base comes through gaps in the snow.
  // Twist and roll vary with the supporting shoot.
  const fork = stem(0.115)
  const tip = fork.clone().add(new V(-0.036, 0.165, 0.327))
  tuft(fork, tip, 0.024, 2)
  tuft(fork.clone().lerp(tip, 0.58), tip.clone().add(new V(0.096, 0.032, -0.024)), 0.025, 1)
  // Tapered wood is visible between the tufts and through the cutouts.
  for (let i = 0; i <= 2; i++)
    for (let j = 0; j < 3; j++) {
      const a = (2 * Math.PI * j) / 3
      const n = new V(Math.cos(a), 0, Math.sin(a))
      const p = stem(i / 2).addScaledVector(n, 0.006 - 0.0025 * i)
      xyz.push(p.x, p.y, p.z)
      normals.push(n.x, n.y, n.z)
      uv.push(0.125, 0.006)
      if (!i) continue
      const k = xyz.length / 3 - 1,
        l = k - j + ((j + 1) % 3)
      indices.push(k - 3, k, l, l, l - 3, k - 3)
    }
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute(xyz, 3))
  geometry.setAttribute('normal', new T.Float32BufferAttribute(normals, 3))
  geometry.setAttribute('uv', new T.Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  return geometry
}

type Bough = { center: T.Vector3; first: number; end: number; bud: number; shoots: number; load: number }
function boughs(crown: Crown, nextRow: () => number, fingers?: Float32Array) {
  const snow = crown.snow.attributes.bud
  const snowCenters = new T.BufferAttribute(new Float32Array(snow.count * 3), 3)
  let vertex = 0
  while (vertex < snow.count && snow.getX(vertex) < 0) vertex++
  const { position, bud } = crown.needle.attributes
  const centers = new T.BufferAttribute(new Float32Array(position.count * 3), 3)
  const groups: Bough[] = []
  const root = new V(), delta = new V(), other = new V()
  for (let first = 0; first < position.count;) {
    // Solid bands follow all the shoot cards and keep their own mesh up close.
    if (crown.needle.attributes.foliage.getZ(first) < 0) break
    let end = first + 4
    while (end < position.count && bud.getX(end) === bud.getX(first)) end += 4
    // The terminal pair starts halfway along the limb and ends at its tip.
    const center = new V()
      .fromBufferAttribute(position, end - 4)
      .add(new V().fromBufferAttribute(position, end - 3))
      .multiplyScalar(0.5)
    for (let i = first; i < end; i++) centers.setXYZ(i, center.x, center.y, center.z)
    const shoots = (end - first) / 4
    let load = -1, shootsLoaded = 0
    for (let j = first; j < end; j += 4) {
      if (crown.needle.attributes.foliage.getW(j) < 0.8) continue
      if (load < 0) load = nextRow()
      // The runtime uses the welded bake. Inspection tools can request
      // the original shoot axes to check their alignment with the snow.
      if (!fingers) break
      // Reuse the centre line of this exact needle card, before the
      // terrain deformation. Each pair of texels describes one finger.
      if (shootsLoaded === maxShoots) throw Error('Too many loaded shoots')
      const offset = 8 * (load * maxShoots + shootsLoaded++)
      root.fromBufferAttribute(position, j)
      delta.fromBufferAttribute(position, j + 2).sub(root)
      root.lerp(other.fromBufferAttribute(position, j + 1), 0.5)
      const length = delta.length()
      const radius = T.MathUtils.clamp(0.11 * length, 0.036, 0.054)
      const reach = 0.59 + 0.135 * Math.sin(37 * root.y + 9 * delta.z + 8 * delta.x)
      root.y += 0.038 + 0.67 * radius
      delta.y -= 0.052 * length
      root.toArray(fingers, offset)
      fingers[offset + 3] = radius
      delta.multiplyScalar(reach).toArray(fingers, offset + 4)
      fingers[offset + 7] = Math.min(0.071, 0.123 * length)
    }
    // Loaded rows in the bake and in the near mesh follow the same
    // growth order. The cap and its replacement share one blend weight.
    if (load >= 0) {
      if (snow.getX(vertex) !== bud.getX(first)) throw Error('Unmatched snow load')
      while (vertex < snow.count && snow.getX(vertex) === bud.getX(first))
        snowCenters.setXYZ(vertex++, center.x, center.y, center.z)
    }
    groups.push({ center, first, end, bud: bud.getX(first), shoots, load })
    first = end
  }
  crown.snow.setAttribute('branchCenter', snowCenters)
  crown.needle.setAttribute('branchCenter', centers)
  return groups
}

const capacity = 1650
const loads = 128
export function brushes(
  scene: T.Scene,
  crowns: Crown[],
  material: T.MeshStandardMaterial,
  ice: T.MeshStandardMaterial,
  range: { value: number },
  layout: number | T.DataTexture,
) {
  let row = 0
  const next = () => row++
  const fingers = typeof layout === 'number' ? undefined : (layout.image.data as Float32Array)
  const groups = crowns.map((crown) => boughs(crown, next, fingers))
  if (row !== (typeof layout === 'number' ? layout : layout.image.height)) throw Error('Unmatched blanket rows')
  function layer(geometry: T.BufferGeometry, mat: T.MeshStandardMaterial, capacity: number) {
    const mesh = new T.InstancedMesh(geometry, mat, capacity)
    mesh.name = 'Conifers ' + mat.userData.lookKind
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    mesh.renderOrder = mat === ice ? 1 : 2
    mesh.instanceMatrix.setUsage(T.DynamicDrawUsage)
    const attr = new T.InstancedBufferAttribute(new Float32Array(capacity * 4), 4).setUsage(
      T.DynamicDrawUsage,
    )
    geometry.setAttribute('detail', attr)
    scene.add(mesh)
    return { mesh, attr }
  }
  const brush = layer(shootGeometry(), material, capacity)
  // The startup pass binds a placeholder for pools with a deferred map.
  // Bind the brush program too. Three reflects its uniforms on first use,
  // which otherwise waits for the GPU at the first low branch (626 m).
  // Zero instances prepare the vertex array without drawing anything.
  const before = brush.mesh.onBeforeRender
  brush.mesh.onBeforeRender = function (renderer, scene, camera, geometry) {
    brush.mesh.onBeforeRender = before
    if (brush.mesh.count === 0) {
      renderer.renderBufferDirect(camera, scene, geometry, material, brush.mesh, {
        start: 0, count: geometry.index!.count, materialIndex: 0,
      })
    }
  }
  const blanket = layer(blanketGeometry(true), ice, loads)
  const rows = new T.InstancedBufferAttribute(new Float32Array(loads * 2), 2).setUsage(T.DynamicDrawUsage)
  blanket.mesh.geometry.setAttribute('loadRow', rows)
  const pool: { tree: Tree; branch: Bough; d: number }[] = []
  const active: typeof pool = []
  const center = new V(),
    origin = new V(),
    tip = new V(),
    across = new V(),
    up = new V(),
    delta = new V(),
    side = new V()
  const matrix = new T.Matrix4()
  let eye: T.Vector3, view: T.Frustum
  // Same skirt deformation as clearance in material.ts, at both ends
  // of the shoot. Reuse these vectors across every branch and frame.
  function outside(radius: number) {
    for (const plane of view.planes) if (plane.distanceToPoint(center) < -radius) return true
    return false
  }
  function place(tree: Tree, p: T.Vector3) {
    const low = 1 - T.MathUtils.smoothstep(p.y, 1, 4.6)
    const edge = 1 - tree.bed.w
    p.x *= 1 - low * edge
    p.z *= 1 - low * edge
    p.y +=
      low *
      (T.MathUtils.clamp(p.x * tree.slopeX + p.z * tree.slopeZ, -1.2, 1.2) +
        edge * 1.65 +
        0.15 * Math.max(0, 1 / tree.matrix.elements[5] - 1))
    p.x += tree.lean * Math.max(0, p.y - 2.5)
    return p.applyMatrix4(tree.matrix)
  }
  return {
    reset(camera: T.Camera, frustum: T.Frustum) {
      view = frustum
      eye = camera.position
      active.length = 0
    },
    add(tree: Tree, fade: number) {
      const m = tree.matrix.elements
      if ((eye.x - m[12]) ** 2 + (eye.z - m[14]) ** 2 > 121) return
      for (const branch of groups[tree.variant]) {
        if (branch.bud < fade) continue
        const d = center.copy(branch.center).applyMatrix4(tree.matrix).distanceTo(eye)
        if (d >= 7.5 || outside(3.1 * m[5])) continue
        const index = active.length
        const entry = pool[index] ?? (pool[index] = { tree, branch, d })
        entry.tree = tree
        entry.branch = branch
        entry.d = d
        active.push(entry)
      }
    },
    get active() {
      return active.length > 0
    },
    finish(available: number) {
      const cards = brush.mesh.geometry.index!.count / 3
      const shell = blanket.mesh.geometry.index!.count / 3
      active.sort((a, b) => a.d - b.d)
      // Stop at the first whole bough that cannot fit. A smooth ramp
      // ends at that distance for both the new and original materials.
      let count = 0,
        snow = 0
      range.value = 7.5
      for (const { tree, branch, d } of active) {
        count += branch.shoots
        if (branch.load >= 0 && branch.bud <= tree.load) snow++
        if (count > capacity || snow > loads || count * cards + snow * shell > available) {
          range.value = d
          break
        }
      }
      count = snow = 0
      for (const { tree, branch, d } of active) {
        if (d >= range.value) break
        const weight = 1 - T.MathUtils.smoothstep(d, Math.max(0, range.value - 2.6), range.value)
        const loaded = branch.load >= 0 && branch.bud <= tree.load
        const before = count
        const { position, foliage } = crowns[tree.variant].needle.attributes
        for (let j = branch.first; j < branch.end; j += 4) {
          origin.fromBufferAttribute(position, j)
          side.fromBufferAttribute(position, j + 1)
          tip.fromBufferAttribute(position, j + 2)
          delta.subVectors(tip, origin)
          origin.lerp(side, 0.5)
          tip.addVectors(origin, delta)
          place(tree, origin)
          place(tree, tip)
          place(tree, side)
          delta.subVectors(tip, origin)
          across.subVectors(side, origin)
          up.crossVectors(across, delta).normalize()
          const length = delta.length()
          // A branch can graze the frustum while all its shoots are behind
          // the eye. Allow for side forks, the raised tips and powder.
          center.copy(origin).addScaledVector(delta, 0.5)
          if (outside(0.8 * length + 0.28)) continue
          // Snow bends the supporting sprays below the rolled edge.
          if (foliage.getW(j) > 0.8) delta.y -= 0.052 * length
          // Let long hanging shoots end under their own load. Otherwise
          // their outer forks can pierce the next whorl from the side.
          if (branch.load >= 0 && foliage.getW(j) === 0 && delta.y < -0.36)
            delta.multiplyScalar(1 - 0.19 * T.MathUtils.smoothstep(-delta.y, 0.36, 0.63))
          delta.clampLength(0, 2.22)
          across.crossVectors(delta, up).setLength(Math.min(1.18, length * 1.06))
          matrix.makeBasis(across, delta, up.multiplyScalar(Math.min(length, 0.98))).setPosition(origin)
          brush.mesh.setMatrixAt(count, matrix)
          brush.attr.setXYZW(
            count++,
            weight,
            foliage.getX(j) * (0.69 + 0.62 * tree.tint),
            foliage.getY(j + 2),
            loaded ? foliage.getW(j) : 0,
          )
        }
        if (loaded && count > before) {
          blanket.mesh.setMatrixAt(snow, tree.matrix)
          rows.setXY(snow, branch.load, tree.lean)
          blanket.attr.setXYZW(snow++, weight, tree.bed.w, tree.slopeX, tree.slopeZ)
        }
      }
      function update(layer: typeof brush, n: number) {
        layer.mesh.visible = n > 0
        layer.mesh.count = n
        if (!n) return
        for (const attr of [layer.attr, layer.mesh.instanceMatrix]) {
          attr.clearUpdateRanges()
          attr.addUpdateRange(0, n * attr.itemSize)
          attr.needsUpdate = true
        }
      }
      update(brush, count)
      update(blanket, snow)
      if (snow) rows.needsUpdate = true
    },
  }
}
