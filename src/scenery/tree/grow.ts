import { BufferGeometry, Float32BufferAttribute, Vector3 as V } from 'three'
import { generator } from '../sectors'
import { rimSides } from './drift'

// Adapted from The Last Ride's pine grower. All levels use the same limb
// centre lines. Fine detail never advances the stream for next year's buds.
export const snag = 5
export const height = 10
export const atlasWidth = 6.6
const tau = 2 * Math.PI
const radial = (a: number, r: number, y: number) => new V(r * Math.cos(a), y, r * Math.sin(a))
type Level = 0 | 1 | 2

class Surface {
  xyz: number[] = []
  uv: number[] = []
  indices: number[] = []
  // One switch point per bough, shared by its wood, shoots and snow at
  // every level. Never dissolve a branch into disconnected screen pixels.
  bud = -0.5
  buds: number[] = []
  normals: number[] = []
  foliage: number[] = []

  point(p: V, u: number, v: number) {
    this.xyz.push(p.x, Math.min(height, p.y), p.z)
    this.uv.push(u, v)
    this.buds.push(this.bud)
  }
  // Join corresponding samples on successive rings, including a UV seam.
  join(stride: number) {
    const i = this.xyz.length / 3 - 1
    this.indices.push(i - stride - 1, i - stride, i, i - stride - 1, i, i - 1)
  }
  geometry() {
    const geo = new BufferGeometry()
    geo.setAttribute('position', new Float32BufferAttribute(this.xyz, 3))
    geo.setAttribute('uv', new Float32BufferAttribute(this.uv, 2))
    geo.setIndex(this.indices)
    geo.setAttribute('bud', new Float32BufferAttribute(this.buds, 1))
    if (this.foliage.length) geo.setAttribute('foliage', new Float32BufferAttribute(this.foliage, 4))
    if (this.normals.length) geo.setAttribute('normal', new Float32BufferAttribute(this.normals, 3))
    else geo.computeVertexNormals()
    return geo
  }
}

// Sweep a taper along the branch, transporting the tangent around bends.
// Continuous grain, root flutes and a splintered end on snapped branches.
function limb(wood: Surface, path: V[], radius: number, sides: number, trunk = false, snapped = false) {
  const tangent = new V(1, 0, 0)
  if (Math.abs(path[1].x - path[0].x) > path[0].distanceTo(path[1]) * 0.8) tangent.set(0, 0, 1)
  let v = path[0].y
  for (const [j, p] of path.entries()) {
    const axis = (path[j + 1] ?? p)
      .clone()
      .sub(path[j - 1] ?? p)
      .normalize()
    const side = axis.clone().cross(tangent).normalize()
    tangent.crossVectors(side, axis)
    if (j) v += p.distanceTo(path[j - 1]) / 1.12
    const t = trunk ? Math.max(0, p.y / height) : j / (path.length - 1)
    const size = radius * (1 - (snapped ? 0.77 : 0.96) * t)
    const flare = trunk ? Math.exp(-2.35 * Math.max(0, p.y)) * 0.89 : 0
    for (let i = 0; i <= sides; i++) {
      const a = (tau * i) / sides
      const flute = Math.sin(5 * a + p.y * 0.37)
      const ridge =
        trunk && sides > 16 ? 0.054 * Math.cos(11 * a + p.y * 1.23) + 0.033 * Math.sin(7 * a - 2.1 * p.y) : 0
      const r = size * (1 + ridge + flare + (0.058 + flare * 0.58) * flute)
      const q = p
        .clone()
        .addScaledVector(tangent, r * Math.cos(a))
        .addScaledVector(side, r * Math.sin(a))
      if (snapped && j === path.length - 1) q.addScaledVector(axis, r * (Math.sin(3 * a) + Math.cos(a)))
      wood.point(q, (i / sides) * (trunk ? 1.8 : 0.29), v)
      if (i && j) wood.join(sides + 1)
    }
  }
  if (snapped) {
    const end = wood.xyz.length / 3
    wood.point(path[path.length - 1], 0.5, v)
    for (let i = end - sides - 1; i < end - 1; i++) wood.indices.push(i, i + 1, end)
  }
}

function card(
  needles: Surface,
  start: V,
  delta: V,
  roll: number,
  tile: number,
  width: number,
  cover: number,
  shaded: boolean,
) {
  // The two detailed levels use a full comb tile. The reduced
  // far and depth brushes share the lower left quadrant.
  const stamp = shaded ? (tile === 3 ? 3 : 1 + tile % 2) : tile
  const scale = shaded ? 0.5 : 0.25
  // The three combs only reach texels 140..869 of 1024. Trim the
  // transparent sides in both mesh and UV space, leaving a mip gutter.
  // Keep the shaft and its lean unchanged for the close brush.
  const half = shaded ? 0.38 : 0.493
  const crop = half / 0.493
  const across = new V(-delta.z, 0, delta.x)
    .setLength(width * crop)
    .applyAxisAngle(delta.clone().normalize(), roll)
  // Bend the two sides of each spray around its rachis. The middle
  // faces up and the ends face out, even on the two-triangle level.
  const face = across.clone().cross(delta).normalize()
  const edge = across.clone().normalize()
  const tip = delta.clone().normalize()
  for (const t of [0, 1]) {
    const p = start.clone().addScaledVector(delta, t)
    for (const side of [-1, 1]) {
      const n = face
        .clone()
        .addScaledVector(edge, 1.24 * side * crop)
        .addScaledVector(tip, 1.13 * t - 0.24)
        .normalize()
      needles.normals.push(n.x, n.y, n.z)
      const reach = Math.hypot(p.x, p.z) / Math.max(0.32, 2.36 - 0.212 * p.y)
      const open = Math.min(1, 0.68 * reach + 0.38 * t + (0.08 * p.y) / height)
      const fresh = (tile === 3 ? 0.25 : 0) + 0.52 * t + 0.23 * needles.bud
      // The overlapping upper fans screen the sky. Preserve the original
      // transmission at the perimeter and in the distant canopy.
      const sky = shaded ? open * (0.46 + 0.54 * open) : open
      needles.foliage.push(sky, fresh, t * 0.65 + (tile === 3 ? 0.35 : 0.1), cover)
      needles.point(
        p.clone().addScaledVector(across, side),
        ((stamp & 1) + 0.5 + side * half) * scale,
        ((stamp >> 1) + 0.006 + 0.988 * t) * scale,
      )
    }
  }
  needles.join(2)
}

// Each band closes the shaded space between whorls. Share the folded
// outline across adjoining bands and both rider levels. Independent bud
// keys let the far sprays take over in stages. Negative transmission marks
// the solid inner needles, which never turn into individual brush shoots.
function heart(needles: Surface, variant: number, stem: (t: number) => V) {
  const sides = 14
  const tiers = variant === 2 ? 21 : 24
  const skirt = [1.09, 0.96, 1.12, 0.99, 0.99][variant]
  for (let tier = 0; tier < tiers; tier++) {
    for (let panel = 0; panel < sides; panel++) {
      needles.bud = (0.5 + ((tier * 11 + panel * 17) % 41)) / 41
      for (let ring = tier; ring <= tier + 1; ring++) {
        for (let i = panel; i <= panel + 1; i++) {
          const a = (tau * i) / sides + variant
          const fold = Math.sin(5 * a + ring * 2.4)
          const y = 0.53 + ring * 0.36 + 0.08 * fold
          const rim = Math.min(1, 0.55 + 0.16 * ring, (tiers - ring + 0.25) / 3)
          const r = (height - y) * skirt * rim * (0.23 - 0.012 * fold + 0.009 * Math.sin(3 * a - ring))
          const p = stem(y / height).add(radial(a + 0.08 * Math.sin(ring * 2), r, 0))
          const n = radial(a + (i === panel ? -0.53 : 0.53), -1, 0.24 * fold).normalize()
          needles.normals.push(n.x, n.y, n.z)
          needles.foliage.push(0.31 - 0.21 * fold, 0.24, -1, 0)
          needles.point(p, i === panel ? 0.08 : 0.42, ring === tier ? 0.97 : 0.52)
        }
      }
      needles.join(2)
    }
  }
}

// Each cross section passes through an actual shoot. Adjacent pillows
// share the crest and side vertices at their saddle. The closed underside
// sits on the sprays, including where the branch bends toward the snow.
export type Deposit = { root: V; left: number; right: number; depth: number }

function ridge(snow: Surface, row: Deposit[], a: number, coarse: boolean) {
  if (!row.length) return
  const cross = radial(a + Math.PI / 2, 1, 0)
  const first = snow.buds.length
  const sides = coarse ? 3 : 6
  const last = first + 1 + row.length * sides
  // Unroll the slopes so the powder retains its scale on steep limbs.
  let along = row[0].root.y
  const profile = coarse
    ? [
        [0, 1, 1],
        [1, 0.12, -0.08],
        [-1, 0.12, -0.08],
      ]
    : [
        [0, 1, 1],
        [0.76, 0.82, 0.81],
        [1, 0.12, -0.18],
        [0, 0, -1],
        [-1, 0.12, -0.18],
        [-0.76, 0.82, 0.81],
      ]
  for (let j = 0; j < row.length; j++) {
    const { root, left, right, depth } = row[j]
    const prev = row[Math.max(j - 1, 0)]
    const next = row[Math.min(j + 1, row.length - 1)]
    const axis = row.length > 1 ? next.root.clone().sub(prev.root).normalize() : radial(a, 1, 0)
    const up = cross.clone().cross(axis).normalize()
    along += root.distanceTo(prev.root)
    function end(sign: number) {
      const p = root
        .clone()
        .addScaledVector(axis, sign * depth * 0.76)
        .addScaledVector(up, depth * 0.25)
      snow.point(p, 0, along + sign * depth * 0.76)
      snow.normals.push(sign * axis.x, sign * axis.y, sign * axis.z)
    }
    if (!j) end(-1)
    for (let i = 0; i < sides; i++) {
      const [x, y, ny] = profile[i]
      const w = x > 0 ? right : left
      const extension = w / (left + right)
      const drop = Math.max(0, extension - 0.44) * depth * 0.79
      const p = root
        .clone()
        .addScaledVector(cross, x * w)
        .addScaledVector(up, y * depth - drop * x ** 2)
      const slope =
        j === 0
          ? -0.47
          : j === row.length - 1
            ? 0.47
            : (prev.depth - next.depth) / prev.root.distanceTo(next.root)
      const n = up
        .clone()
        .multiplyScalar(ny)
        .addScaledVector(cross, x)
        .addScaledVector(axis, y * slope)
        .normalize()
      snow.point(p, x * w + Math.sign(x) * (1 - y) * depth, along)
      snow.normals.push(n.x, n.y, n.z)
      const k = first + 1 + j * sides + i
      const l = first + 1 + j * sides + ((i + 1) % sides)
      if (!j) snow.indices.push(first, l, k)
      else snow.indices.push(k - sides, l - sides, l, k - sides, l, k)
      if (j === row.length - 1) snow.indices.push(k, l, last)
    }
    if (j === row.length - 1) end(1)
  }
}

// A closed, low mound. Two staggered sets of vertices keep the outward
// normals round without spending triangles on a hidden lower hemisphere.
function dab(snow: Surface, center: V, delta: V, radius: number, depth: number) {
  const axis = delta.clone().normalize()
  const cross = new V(-axis.z, 0, axis.x).normalize()
  const up = cross.clone().cross(axis).normalize()
  const k = snow.buds.length
  function vertex(r: number, angle: number, y: number, ny: number) {
    const edge = axis
      .clone()
      .multiplyScalar(Math.cos(angle))
      .addScaledVector(cross, Math.sin(angle) * 0.77)
    const p = center
      .clone()
      .addScaledVector(edge, r * radius)
      .addScaledVector(up, y * depth)
    const n = edge.multiplyScalar(r).addScaledVector(up, ny).normalize()
    // Offset by whole repeats to identify the separate twig deposits.
    snow.point(p, p.x + 8, p.z)
    snow.normals.push(n.x, n.y, n.z)
  }
  vertex(0, 0, 1, 1)
  for (let i = 0; i < 4; i++) {
    const a = (tau * i) / 4
    vertex(0.64, a, 0.81, 0.94)
    vertex(1, a - tau / 16, 0.06, -0.13)
    vertex(1, a + tau / 16, 0.06, -0.13)
    const h = k + 1 + 3 * i
    const next = k + 1 + 3 * ((i + 1) % 4)
    snow.indices.push(k, next, h, h, h + 2, h + 1, h, next, h + 2, next, next + 1, h + 2)
  }
  for (let i = 1; i < 7; i++) {
    const rim = (j: number) => k + 2 + j + Math.floor(j / 2)
    snow.indices.push(rim(0), rim(i), rim(i + 1))
  }
}

// One open surface from the dark root collar out to the undisturbed bed.
// The roll on the lee side accumulates more snow than the windward lip.
function well(snow: Surface, variant: number, lod: Level) {
  const sides = lod === 2 ? rimSides / 2 : rimSides
  const rings = [
    [0.14, 0.27, 0.42, 0.59, 0.75, 0.93, 1.13, 1.37, 1.66, 1.96, 2.23, 2.46, 2.65],
    [0.14, 0.39, 0.72, 1.12, 1.65, 2.16, 2.65],
    [0.14, 0.76, 1.65, 2.65],
  ][lod]
  function profile(x: number, z: number) {
    const r = Math.hypot(x, z)
    const a = Math.atan2(z, x) + variant
    const lee = 0.12 * Math.cos(a) + 0.054 * Math.sin(3 * a) + 0.032 * Math.cos(6 * a + r * 3)
    const d = r * (1 - lee * 0.65)
    const lip = 0.18 * Math.exp(-(((d - 0.86) / 0.39) ** 2))
    const hollow = 0.54 * Math.exp(-((d / 0.53) ** 2))
    const cover = 0.39 + lee + lip - hollow + 0.024 * Math.sin(x * 9 + variant) * Math.sin(z * 6)
    const t = Math.max(0, Math.min(1, (r - 0.72) / 1.93))
    return cover * (1 - t * t * (3 - 2 * t)) - 0.47 * t ** 4 * (1 - t)
  }
  for (const r of rings) {
    for (let i = 0; i <= sides; i++) {
      const p = radial((tau * i) / sides, r, 0)
      const { x, z } = p
      p.y = profile(x, z)
      const n = new V(
        profile(x - 0.04, z) - profile(x + 0.04, z),
        0.08,
        profile(x, z - 0.04) - profile(x, z + 0.04),
      ).normalize()
      n.lerp(new V(0, 1, 0), Math.max(0, (r - 1.92) / 0.73)).normalize()
      snow.normals.push(n.x, n.y, n.z)
      snow.point(p, ((i % sides) * rimSides) / sides, 0)
      if (i && r !== rings[0]) snow.join(sides + 1)
    }
  }
  if (lod) return
  // A load breaks on impact. Keep an offset heap, a scuffed pit and
  // smaller fragments near the impact. Each group has its own
  // aspect and orientation, with clear stretches between falls.
  const rand = generator(917 + variant * 641)
  function fragment(origin: V, size: number, heap: boolean) {
    const phase = rand() * tau
    const aspect = 0.55 + rand() * 0.66
    const crest = 0.47 + rand() * 0.61
    const sides = heap ? 9 : 6
    // A raised crescent around the compressed centre keeps the pit
    // visible against the continuous bed underneath.
    const profileRings = heap
      ? [
          [0, crest, 0],
          [0.43, 0.84 * crest, 0.62],
          [0.78, 0.25, 1.16],
          [0.98, 0.015, -0.47],
          [1.26, 0.19, 0.25],
          [1.58, -0.32, 0.67],
        ]
      : [
          [0, crest, 0],
          [0.58, 0.59 * crest, 0.64],
          [1.18, -0.33, 1.34],
        ]
    for (const [radius, y, slope] of profileRings) {
      for (let i = 0; i <= sides; i++) {
        const a = (tau * i) / sides
        const lobe = 1 + 0.19 * Math.cos(3 * a + phase) + 0.09 * Math.sin(5 * a - phase)
        const dx = size * (radius * lobe * Math.cos(a) + 0.35 * y)
        const dz = size * radius * aspect * lobe * Math.sin(a)
        const p = origin.clone()
        p.x += dx * Math.cos(phase) - dz * Math.sin(phase)
        p.z += dz * Math.cos(phase) + dx * Math.sin(phase)
        p.y = profile(p.x, p.z) + size * (y + 0.105 * radius * Math.cos(a - phase))
        const n = radial(a + phase, slope, 0.86).normalize()
        snow.normals.push(n.x, n.y, n.z)
        const rim = Math.round((Math.atan2(p.z, p.x) / tau + 1) * rimSides) % rimSides
        snow.point(p, rim, slope < 0 ? 0.45 : 0)
        if (i && radius) snow.join(sides + 1)
      }
    }
  }
  const groups = 3 + Math.floor(rand() * 3)
  for (let j = 0; j < groups; j++) {
    const a = rand() * tau
    const origin = radial(a, 0.64 + rand() * 1.12, 0)
    const size = 0.088 + 0.16 * rand() ** 1.7
    fragment(origin, size, true)
    const crumbs = 2 + Math.floor(rand() * 4)
    for (let i = 0; i < crumbs; i++) {
      const p = origin.clone().add(radial(a + 1.8 + 3.1 * rand(), size * (1.18 + 1.97 * rand()), 0))
      fragment(p, size * (0.12 + 0.47 * rand() ** 2), false)
    }
  }
}

export function apronGeometry() {
  const snow = new Surface()
  snow.bud = -0.51
  well(snow, 0, 0)
  return snow.geometry()
}

export function grow(
  variant: number,
  lod: Level,
  shadow = false,
  includeWell = !shadow,
  blanket?: (row: Deposit[], angle: number) => void,
) {
  // A long spray becomes two overlapping shoots at rider distance.
  // Each 1011-pixel tile spans at most 1.14 m before instance scaling.
  function spray(needles: Surface, start: V, delta: V, roll: number, tile: number, width: number, cover = 0) {
    if (lod) return card(needles, start, delta, roll, tile, width, cover, lod === 1)
    width = Math.min(width, 0.57)
    if (delta.length() <= 1.14) return card(needles, start, delta, roll, tile, width, cover, true)
    const shoot = delta.clone().setLength(1.14)
    card(needles, start, shoot, roll, tile, width, cover, true)
    card(needles, start.clone().add(delta).sub(shoot), shoot, roll + 0.36, tile, width * 0.82, 0, true)
  }
  const rand = generator(523 + variant * 94)
  const wood = new Surface(),
    needles = new Surface(),
    snow = new Surface()
  const bare = variant === snag
  const fir = variant === 1 || variant === 4
  const broken = variant === 2
  const taper = [0.68, 0.77, 0.5, 0.64, 0.86][variant]
  const missing = broken ? 0.21 : 0.035
  const skirt = [0.175, 0.15, lod === 2 ? 0.35 : 0.19, 0.16, 0.165, 0.22][variant]
  const span = [2.35, 2.48, 2.02, 2.1, 2.52][variant]
  // Wind bends the leader above skier height. Keep the basal trunk
  // concentric with the collider, including on the leaning snags.
  const lean = [0.26, 0.38, 0.82, 0.47, 0.65, 0.91][variant]
  const stem = (t: number) => radial(variant + t, lean * Math.max(0, (t - 0.25) / 0.75) ** 1.6, t * height)
  const trunk = [new V(0, -0.52, 0), new V(0, 0, 0)]
  if (!lod) for (const y of [0.18, 0.39, 0.54]) trunk.push(stem(y / height))
  const rings = [14, 7, 3][lod]
  for (let i = 1; i <= rings; i++) trunk.push(stem((i / rings) * (broken ? 0.9 : 0.985)))
  limb(wood, trunk, bare ? 0.217 : 0.174, [28, bare ? 14 : 9, 4][lod], true, bare || broken)
  if (includeWell) {
    // Distinguish the slope-aligned drift from dead wood in the snow
    // shader. The trunk and its dead branches share the -0.5 key.
    snow.bud = -0.51
    well(snow, variant, lod)
    snow.bud = -0.5
  }
  if (bare || lod !== 2) {
    const dead = generator(1974 + variant)
    const count = bare ? 20 : broken ? 13 : 7
    for (let i = 0; i < count; i++) {
      const t = 0.068 + ((i + dead()) / count) * (bare ? 0.85 : skirt - 0.01)
      const a = i * 2.4 + dead()
      const run = 0.36 + dead() ** 2 * (t < 0.21 ? 0.48 : bare ? 1.25 : 0.84)
      const base = stem(t)
      const elbow = base.clone().add(radial(a, run * 0.54, 0.08))
      const end = base.clone().add(radial(a + 0.14, run, run * (dead() - 0.63)))
      if (lod === 2) limb(wood, [base, end], 0.044, 3)
      else {
        limb(wood, [base, elbow, end], 0.061, lod ? 3 : 5, false, true)
        if (run > 0.48 && (!lod || i % 2 === 0)) {
          // Dead limbs use the trunk's switch point and stay below the
          // lifted crown. Only the root well follows the ground gradient.
          if (lod) ridge(snow, [{ root: elbow, left: 0.09, right: 0.09, depth: 0.083 }], a, true)
          else dab(snow, elbow, end.clone().sub(base), Math.min(0.15, run * 0.24), 0.083)
        }
        if (run > 0.46 && (!bare || !lod))
          limb(wood, [elbow, elbow.clone().add(radial(a - 1, run * 0.36, -0.14))], 0.021, 3)
      }
    }
  }
  if (!bare) {
    // A heavy cap straddles the top of the intact leader. Use the
    // trunk switch point so the cap survives a shed on either side.
    if (lod !== 2 && !broken) {
      const axis = radial(variant, 1, 0)
      dab(snow, stem(0.952), axis, 0.268, 0.248)
      dab(snow, stem(0.968).addScaledVector(axis, 0.052), axis, 0.19, 0.28)
    }
    const years = [16, 16, 13, 17, 16][variant]
    for (let year = 0; year < years; year++) {
      const fraction = year / years
      const level = skirt + fraction * ((broken ? 0.864 : 0.983) - skirt)
      const buds = (broken ? 5 : 6) + Math.floor(rand() * 3)
      const bearing = tau * rand()
      for (let i = 0; i < buds; i++) {
        const a = bearing + (tau * (i + rand() * 0.4)) / buds
        const t = level + 0.029 * (rand() - 0.5)
        if (rand() < missing || (broken && Math.abs(t - 0.53) < 0.09 && Math.cos(a - variant) > 0.81))
          continue
        const base = stem(t)
        const run = (0.1 + span * (1 - fraction) ** taper) * (0.78 + 0.32 * rand())
        const rise = run * ((fir ? -0.45 : -0.61) + 0.51 * fraction + 0.29 * rand())
        // The lowest loaded whorl folds into the drift. Use the same
        // curvature for wood, snow, needles and the depth silhouette.
        const sink = year === 0 && (!broken || lod !== 2) ? 0.77 : 0
        const sag = run * (0.055 + 0.102 * rand()) + 0.31 * sink
        const turn = (rand() - 0.5) * 0.41
        const catchSnow = rand() < (broken ? 0.8 : 0.96 - 0.035 * fraction)
        // One exposure per bough across both rider levels. Wind scours
        // the exposed face and leaves thicker loads on the lee side.
        const wind = Math.cos(a - variant)
        const load = 0.9 - 0.24 * wind + 0.19 * Math.sin(17 * a + year)
        const loaded = catchSnow && (lod === 2 || broken || load > 0.58 || fraction > 0.84)
        // Split a whorl into upper and lower fans. The tip turns down
        // under a full load, most on the long, sheltered side. Keep the
        // lowest whorl on the bed and the leader upright.
        const fall = lod === 2 || !year
          ? 0
          : Math.min(1, run) * ((i % 2 ? 0.28 : 0.03) + (loaded ? 0.14 * run * load : 0))
        const point = (u: number) => {
          const bend = lod !== 2 && loaded ? run * load * u * (0.23 - 0.21 * u) : 0
          const y = (rise - sink) * u - 4 * sag * u * (1 - u) - bend - fall * u ** 2
          // Bend the tip down and out. Leave the longest limbs in place.
          const sweep = lod === 2 ? 0 : Math.max(0, Math.min(run * 0.21, 2.44 - run))
          return base.clone().add(radial(a + turn * (1 - u), (run + sweep * u) * u, y - 0.75 * sweep * u ** 2))
        }
        const detail = generator(year * 119 + i * 613 + variant * 1313)
        const tile = () => Math.floor(detail() * 3)
        wood.bud = needles.bud = snow.bud = (((year * 47 + i * 73) % 113) + 0.5) / 113
        const end = 0.94 + rand() * 0.09
        const start = 0.045 + rand() ** 3 * 0.055
        const width = (0.081 + run * 0.159) * (0.84 + rand() * 0.31)
        const snowLine = (u: number) => point(start + u * (end - start))
        if (lod === 2) {
          // Alternate the fall of the outer fan around the stem.
          const side = i % 2 ? 1 : -1
          const root = point(0.06)
          root.y -= run * 0.07
          const d = point(1.11)
            .sub(root)
            .add(radial(a + Math.PI / 2, side * run * 0.09, -run * 0.21))
          spray(needles, root, d, side * 0.96, tile(), width * (shadow ? 1.02 : 2.05), loaded ? 0.44 : 0)
          if (loaded) {
            // Aggregate the missing snow fingers into one raised ridge.
            // Keep the sun-facing area when the branch is only a few pixels.
            const mid = snowLine(0.54)
            if (shadow) {
              // Two sloping triangles give the snow thickness even in
              // side view. Leave the gaps between hanging shoots clear.
              const k = snow.buds.length
              const cross = radial(a + Math.PI / 2, width * 0.93, width * 0.42)
              for (const p of [base, mid.clone().add(cross), mid.sub(cross), point(1)]) {
                snow.point(p, 0, 0)
                snow.normals.push(0, 1, 0)
              }
              snow.indices.push(k, k + 1, k + 2, k + 1, k + 3, k + 2)
              continue
            }
            const cap = width * 1.01
            mid.y += cap * 0.22
            snow.point(snowLine(0), 0, -3)
            snow.point(mid.clone().add(radial(a + Math.PI / 2, cap, 0)), 0.45, -3)
            snow.point(mid.clone().add(new V(0, cap * 0.72, 0)), 0.47, -2)
            snow.point(mid.clone().add(radial(a - Math.PI / 2, cap, 0)), 0.54, -3)
            snow.point(snowLine(1.04), 1, -3)
            for (const [across, along, up] of [
              [0, -1, 0.42],
              [1, 0, 0.28],
              [0, 0, 1],
              [-1, 0, 0.28],
              [0, 1, 0.38],
            ]) {
              const n = radial(a, along, up)
                .add(radial(a + Math.PI / 2, across, 0))
                .normalize()
              snow.normals.push(n.x, n.y, n.z)
            }
            const k = snow.xyz.length / 3 - 5
            snow.indices.push(k, k + 1, k + 2, k, k + 2, k + 3, k + 1, k + 4, k + 2, k + 2, k + 4, k + 3)
          }
          continue
        }
        if (t < (lod ? 0.26 : 0.48))
          limb(
            wood,
            lod ? [base, point(0.72)] : [base, point(0.34), point(0.68), point(1)],
            0.005 + run * 0.021,
            lod || t > 0.35 ? 3 : 4,
          )
        // Each pair of overlapping sprays supports one pillow. Its two
        // shoulders follow the lateral shoots. Neighbours share the saddle
        // rather than hiding a stack of closed domes inside the ridge.
        const row: Deposit[] = []
        const shoulders: Deposit[] = []
        // A lost patch leaves a narrow saddle, with one shoulder
        // extending past the other. Sample it at both ring densities.
        const gap = 0.34 + 0.42 * (0.5 + 0.5 * Math.sin(3 * a + 17 * year))
        const count = 4 + Math.floor(1.58 * run) + (!lod && year < 2 ? 2 : 0)
        for (let k = 0; k < count; k++) {
          const u = (k + 0.32 + detail() * 0.36) / count
          const origin = snowLine(u)
          const spread = width * (0.74 + 0.44 * Math.sin(Math.PI * u)) * (1 - 0.35 * u)
          const left = spread * (0.72 + 0.58 * detail())
          const right = spread * (0.72 + 0.58 * detail())
          const depth = spread * (0.69 + 0.42 * detail())
          const scoured = Math.max(0, 1 - Math.abs(u - gap) * 6.8)
          const lip = 1 + 0.09 * u ** 3
          const mass = (0.39 + 0.63 * load) * lip * (1 - 0.65 * scoured)
          if (loaded && (!lod || k % 2 === 0 || k === count - 1)) {
            const root = origin.clone()
            root.y += 0.035
            // Narrow the saddles without leaving a sharp cut across the snow.
            const saddle = !lod && year < 4 && k % 2 === 1
            const reach = mass * (lod ? 1.14 : 1.12) * Math.min(1, (year < 4 && !lod ? 0.315 : 0.37) / spread)
            row.push({
              root,
              left: left * reach * (k % (lod ? 4 : 2) ? 0.67 : 1.21),
              right: right * reach * (k % (lod ? 4 : 2) ? 1.21 : 0.67),
              depth: Math.min(0.4, mass * Math.min(saddle ? 0.19 : 0.36, depth * (saddle ? 0.76 : 1.18))),
            })
          }
          const shoulder = loaded && blanket && !lod ? { ...row[k], depth: row[k].depth * 0.81 } : null
          if (shoulder) shoulders.push(shoulder)
          for (const side of [-1, 1]) {
            const b = a + side * (0.64 + detail() * 0.71)
            const length = (side < 0 ? left : right) * (1.38 + 0.64 * detail())
            // Keep the supporting fork shallow enough for settled snow.
            // The longer hanging shoots below it can turn more steeply.
            const slope = 0.16 * fraction - 0.15 - detail() * 0.30
            const delta = radial(b, length, length * slope)
            // The snow spine covers the inner fork. Project each actual
            // shoot across the limb, leaving the outer needles exposed.
            if (shoulder) {
              const span = Math.abs(Math.sin(b - a)) * length
              const reach = 0.59 + 0.135 * Math.sin(37 * origin.y + 9 * delta.z + 8 * delta.x)
              shoulder[side < 0 ? 'left' : 'right'] = span * reach * Math.sqrt(mass)
            }
            const roll = side * (0.32 + detail() * 0.47)
            // The sparse tile exposes the shaft between successive
            // sprays. Alternate sides and retain the same growth stream.
            const choice = tile()
            const fan = (k + side + i) % 3 === 0 && u > 0.54 ? 3 : choice
            const half = length * 0.23
            if (!lod || (k > 0 && side === (k % 2 ? 1 : -1)))
              spray(needles, origin, delta, roll, fan, half * (lod ? 0.95 : 0.88), loaded ? 0.97 : 0)
            const fork = origin.clone().addScaledVector(delta, 0.53)
            const tips = generator(541 * k + 397 * i + 31 * year + variant * 977 + side * 892)
            const settled = loaded && (broken || mass > 0.54)
            // Only the broken crown exposes its innermost deposits.
            const exposed = broken || u > 0.39
            if (!lod && settled && exposed && k % 2 === 0 && side === ((i + k / 2) % 2 ? -1 : 1)) {
              const radius = Math.min(0.087, spread * (0.13 + tips() * 0.17))
              const bed = origin.clone().addScaledVector(delta, 0.72)
              bed.y -= 0.067 * length
              dab(snow, bed, delta, radius, radius * (0.69 + 0.23 * tips()))
              if (year < 4 && k > 0 && u < 0.75) {
                const tip = bed.clone().addScaledVector(delta, 0.14)
                tip.y -= length * 0.018
                dab(snow, tip, delta, radius * 0.43, radius * 0.37)
              }
            }
            // Short, hanging secondaries break the rim of the loaded fan.
            if (u > 0.45 && (!lod || (k % 2 === 0 && side < 0))) {
              // At the middle level fold a lower fan down from the
              // same shaft. Keep the short close-range brush axes.
              const tail = lod
                ? radial(b + side * 0.32, length * 0.58, -length * (0.29 + 0.36 * tips()))
                : radial(b + side * 0.41, length * 0.39, -length * (0.38 + 0.46 * tips()))
              spray(
                needles,
                fork,
                tail,
                roll - side * 1.5,
                k % 2 ? choice : 3,
                half * (lod ? 0.77 : 0.71),
              )
            }
            if (!lod && k % 2 === 1 && run > 0.52 && u > 0.46) {
              const twig = radial(b - side * 0.73, length * 0.33, -length * (0.27 + 0.27 * tips()))
              spray(needles, origin.clone().addScaledVector(delta, 0.76), twig, roll + side, 3, half * 0.48)
            }
          }
        }
        if (shoulders.length) blanket?.(shoulders, a)
        // Leave snow over the tip and scallop the windward shoulder.
        // A narrow saddle separates the clumps without stripping the spine.
        for (let j = 0; j < row.length; j++) {
          const u = j / (row.length - 1)
          const shelter = 1 - 0.48 * Math.max(0, 1 - 5 * Math.abs(u - gap))
          row[j].left *= 0.96 * shelter
          row[j].right *= 0.96 * shelter
          row[j].depth *= 0.96 * Math.sqrt(shelter)
        }
        ridge(snow, row, a, !!lod)
        // One hanging fan screens the trunk behind the loaded shoulder.
        const curtain = radial(a, run * 0.31, -Math.min(0.83, run * 0.54))
        spray(needles, point(0.05), curtain, 0.72, tile(), width * 0.69)
        // Hang terminal fans past the edge of the solid inner sprays.
        for (const sign of [-1, 1]) {
          if (!lod)
            spray(
              needles,
              point(0.59),
              point(1.11).sub(point(0.59)),
              sign * 0.9,
              sign > 0 ? 3 : tile(),
              width * 0.46,
              loaded ? 0.56 : 0,
            )
        }
      }
    }
    needles.bud = 0.5
    for (let i = 0; !broken && i < 7; i++) {
      const t = 0.94 + i * 0.006
      spray(needles, stem(t), radial(i * 2.4, 0.24 - 0.03 * i, (1 - t) * 9.75), i, 3, 0.13)
    }
    if (lod !== 2) heart(needles, variant, stem)
  }
  return { bark: wood.geometry(), needle: needles.geometry(), snow: snow.geometry() }
}
