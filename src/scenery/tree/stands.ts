import { Matrix4, Sphere, Vector3, Vector4 } from 'three'
import { center, ground, LENGTH, obstacles } from '../../course'
import { activeMap } from '../../maps'
import { generator, stride } from '../sectors'
import { drifts } from './drift'
import { height, snag } from './grow'

export type Tree = {
  matrix: Matrix4
  bounds: Sphere
  reach: number
  variant: number
  lean: number
  tint: number
  load: number
  slopeX: number
  slopeZ: number
  drift: Vector4
  rim: number
  bed: Vector4
}

// Keep the colliders intact. Outside them, use a jittered grid with holes
// on two scales, so clumps of new growth alternate with open rock faces.
export function stands(terrain: 'sample' | 'packed' | Float64Array = 'sample') {
  const trees: Tree[] = []
  const rand = generator(378531)
  // Growth must never advance the placement stream.
  const growth = generator(309981)
  function plant(
    x: number, s: number, h: number, radius: number,
    outer = false, windward?: { yaw: number; lean: number; variant: number },
  ) {
    const y = terrain instanceof Float64Array ? 0 : ground(x, s)
    const shape = rand() < 0.037 ? snag : rand() * snag
    // Broken leaders are rarer than healthy trees. Preserve the random
    // stream that fixes placement, size and bearing for the whole glade.
    let variant = shape >= 2.42 && shape < 3 ? (shape < 2.71 ? 0 : 4) : Math.floor(shape)
    const yaw = windward?.yaw ?? rand() * Math.PI * 2
    const spread = 0.68 + 0.44 * rand()
    // Young trees share wind-scoured patches on the remote banks. Keep
    // the original roots and collider heights, including broken leaders.
    const age = growth()
    const exposure = Math.sin(0.085 * s + x * 0.061) * Math.cos(0.104 * x - 0.032 * s)
    if (outer) {
      if (age < 0.27 + exposure * 0.24) h *= 0.52
      else h = Math.min(17, h * (1.12 - 0.26 * exposure))
      if (shape < 0.18) variant = snag
    }
    const scale = h / height
    const width = growth()
    const w = windward ? radius / 0.4 : Math.min(
      scale * (width < 0.31 ? 0.56 + 0.57 * width : width < 0.52 ? 1.23 : spread),
      outer ? 1.7 : radius / 0.4,
    )
    // The bend starts above head height and rotates with the crown.
    const bend = 2 * growth() - 1
    const lean = windward?.lean ?? 0.23 * bend ** 3
    const tint = growth()
    const wind = growth() + 0.21 * exposure
    const load = wind < 0.49 ? 1 : Math.max(0.04, 1 - (wind - 0.49) * 2.08)
    const matrix = new Matrix4()
      .makeRotationY(yaw)
      .scale(new Vector3(w, scale, w))
      .setPosition(x, y, -s)
    const dx = terrain !== 'sample' ? 0 : (ground(x + 0.6, s) - ground(x - 0.6, s)) / 1.2
    const dz = terrain !== 'sample' ? 0 : (ground(x, s - 0.6) - ground(x, s + 0.6)) / 1.2
    const slope = (i: number) => (matrix.elements[i] * dx + matrix.elements[i + 2] * dz) / scale
    // Select the outer tree's profile once for every mesh and its shadow.
    // Hash the root independently of the placement and growth streams.
    if (outer && variant !== snag) {
      let key = Math.imul(Math.round(x * 100), 73856093) ^ Math.imul(Math.round(s * 100), 19349663)
      key = Math.imul(key ^ (key >>> 16), 0x45d9f3b)
      variant = (key >>> 0) % snag
    }
    // A wind-swept leader can overhang the lowest whorl. Cover its
    // displacement above the straight lower quarter in the culling bounds.
    const overhang = windward ? w * (height * 0.75 * lean + 1) : 0
    const radius3D = windward ? Math.max(h * 0.62, Math.hypot(h * 0.52, overhang)) : h * 0.62
    trees.push({
      matrix,
      drift: new Vector4(0, 0, 99, 99),
      rim: -1,
      bed: new Vector4(),
      variant: windward?.variant ?? variant,
      lean,
      tint,
      load,
      slopeX: slope(0),
      slopeZ: slope(8),
      reach: Math.max(3, w * 3.56, overhang),
      bounds: new Sphere(new Vector3(x, y + h * 0.48, -s), radius3D),
    })
  }
  for (const o of obstacles) if (o.kind === 'tree') plant(o.x, o.s, o.height, o.radius)
  for (let start = -stride; start <= LENGTH + 90; start += stride) {
    for (const side of [-1, 1]) {
      for (let i = 0; i < 18; i++)
        for (let j = 0; j < 8; j++) {
          const s = start + (stride * (i + rand() * 0.84)) / 18
          const x = center(s) + side * (61 + 5.6 * (j + rand() * 0.84))
          if (s > 990 && s < 1420 && x > 0 && x < 60) continue
          const patch = Math.sin(x * 0.17 + s * 0.07) * Math.cos(s * 0.14 - x * 0.09)
          if (rand() > 0.62 + 0.44 * patch) continue
          const h = 5 + 9 * rand() + 3 * patch
          plant(x, s, h, h * 0.04, true)
        }
    }
  }
  // Sundial's tall firs use world coordinates. Follow the left shoulder
  // on the other trails to keep the trunks clear of each bend.
  const shoulder = (x: number, s: number) => activeMap === 'sundial-cut' ? x : x + center(s)
  // Old firs on the left bank. At this sun angle x + s stays constant
  // along a shadow. Vary the root elevation and leave gaps between bands.
  // Plant last to preserve both random streams for the existing glades.
  for (const [x, s, h] of [
    // Bowl
    [-51, 362, 28],
    [-52.5, 375.5, 31],
    [-52, 382, 32],
    [-64, 401, 32],
    [-60, 408, 32],
    [-55.5, 412.5, 31],
    [-52, 421, 27],
    // Terrace
    [-63.5, 1069.5, 25],
    [-63, 1081, 31],
    [-63, 1093, 30],
    [-71.5, 1109.5, 25],
    [-65.5, 1115.5, 32],
    [-64, 1122, 30],
    [-66, 1136, 27],
    // Ridge landing
    [-61.5, 1215, 22],
    [-76, 1250, 23],
    [-55, 1237, 24],
    [-53.5, 1247.5, 25],
    [-53, 1263, 31],
    [-53, 1275, 30],
    [-53, 1283, 27],
    [-53.5, 1295.5, 31],
    [-53, 1307, 25],
    // Box exit
    [-67.5, 1365.5, 28],
    [-67, 1373, 32],
    [-72, 1390, 31],
    [-72, 1399, 32],
    [-72, 1408, 32],
    [-72, 1414, 32],
    [-73, 1439, 31],
    // Isolated bowl fir on the high shoulder
    [-52, 387, 32],
  ]) {
    plant(shoulder(x, s), s, h, 1.06)
    const fir = trees[trees.length - 1]
    if (fir.variant === snag) fir.variant = 1
  }
  // Exposed shoulder above the box exit. The crowns lean into the
  // clearing, roughly along the sun ray. Keep the trunks on the bank.
  for (const [x, s, h, radius, yaw, lean, variant] of [
    [-64, 1365, 31, 1.12, -0.9, 0.12, 4],
    [-64.5, 1369.5, 32, 1.23, -0.7, 0.17, 1],
    [-67.25, 1378.25, 32, 1.18, -0.81, 0.25, 0],
    [-76.25, 1389.25, 32, 1.26, -0.72, 0.29, 4],
    [-75.25, 1392.25, 32, 1.15, -0.89, 0.32, 1],
    [-71.5, 1402, 32, 1.26, -0.82, 0.46, 4],
    [-71.5, 1405, 32, 1.28, -0.71, 0.49, 1],
  ]) {
    plant(shoulder(x, s), s, h, radius, false, { yaw, lean, variant })
  }
  trees.sort((a, b) => b.bounds.center.z - a.bounds.center.z)
  if (terrain instanceof Float64Array) {
    // The pack uses the same downhill order as the rim and bed samples.
    if (trees.length !== terrain.length) {
      throw Error('Forest pack does not match ' + activeMap)
    }
    for (let i = 0; i < trees.length; i++) {
      trees[i].matrix.elements[13] = terrain[i]
      trees[i].bounds.center.y += terrain[i]
    }
  } else if (terrain === 'sample') drifts(trees)
  return trees
}
