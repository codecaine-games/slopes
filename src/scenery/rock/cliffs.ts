import { MathUtils } from 'three'
import { ground, LENGTH } from '../../course'
import { relief } from '../../granite'
import { generator } from '../sectors'
import type { RockBatch } from './batch'

// Each row is a fraction of the face height and a setback in metres.
// A pair of closely spaced rows forms each recess in the rock.
const beds = [
  [0, 0],
  [0.14, 0.3],
  [0.25, -0.76],
  [0.31, -0.18],
  [0.34, 1.9],
  [0.45, 2.2],
  [0.53, 1.4],
  [0.61, 1.9],
  [0.64, 3.3],
  [0.72, 4.1],
  [0.83, 2.8],
  [0.855, 5.1],
  [0.89, 4.5],
  [0.96, 4.1],
  [0.985, 4.5],
  [1, 6.2],
  [0.98, 8.4],
  [0.915, 10.34],
  // Break up the back face seen end-on from the jump camera.
  [0.88, 11.5],
  [0.81, 10.9],
  [0.79, 13.7],
  [0.74, 14.5],
  [0.66, 13.6],
  [0.62, 15.4],
  [0.54, 13.9],
  [0.50, 16.4],
  [0.36, 17.7],
  [0.23, 19.8],
  [0.09, 18.3],
  [0, 20],
]

// Fraction across the bed, forward curl, rise, sky visibility.
// Return under the edge before rolling up into the wind-loaded crest.
const cornice = [
  [0.09, 0, -0.31, 0.35],
  [0, 0.43, -0.08, 0.57],
  [0, 0.46, 0.29, 0.89],
  [0.21, 0.12, 0.59, 1],
  [0.73, 0, 0.43, 0.95],
  [1, 0, -0.31, 0.58],
]

const columns = 60
const segments = 96
// Cubic B-spline weights for the finer snow strips. Share the knots
// across all four shelves and all cliffs.
const knots = Array.from({ length: segments + 1 }, (_, i) => {
  const t = i * columns / segments
  const k = Math.floor(t)
  const u = t - k
  const v = 1 - u
  return {
    k,
    a: v ** 3 / 6,
    b: (4 - 6 * u * u + 3 * u ** 3) / 6,
    c: (4 - 6 * v * v + 3 * v ** 3) / 6,
    d: u ** 3 / 6,
  }
})

function sample(line: Float32Array, i: number) {
  const { k, a, b, c, d } = knots[i]
  return a * line[Math.max(0, k - 1)] + b * line[k] +
    c * line[Math.min(columns, k + 1)] + d * line[Math.min(columns, k + 2)]
}

function soften(line: Float32Array, weight: number) {
  let previous = line[0]
  for (let i = 0; i <= columns; i++) {
    const current = line[i]
    line[i] += weight * (previous + line[Math.min(columns, i + 1)] - 2 * current)
    previous = current
  }
}

export function cliffs(stone: RockBatch, snow: RockBatch) {
  const random = generator(492)
  const rubble = generator(941)
  for (const side of [-1, 1]) {
    for (let start = -52; start < LENGTH; start += 98) {
      if (random() < 0.26) continue
      const s = start + random() * 28
      const x = 82 + random() * 15
      const height = 12 + random() * 23
      const width = 52 + random() * 32
      const dip = random() * 0.31 - 0.16
      // Reverse strip winding on the opposite side of the valley.
      function strip(
        batch: RockBatch,
        i: number,
        j: number,
        px: number,
        ps: number,
        y: number,
        ao: number,
        h: number,
        count = columns,
      ) {
        const k = batch.vertex(side * px, y, -ps, ao, h)
        if (i && j) {
          const a = k - count - 2,
            b = k - count - 1
          if (side > 0) batch.indices.push(a, k - 1, k, a, k, b)
          else batch.indices.push(a, b, k, a, k, k - 1)
        }
      }
      // A fault normally persists across several columns. Its scarp faces
      // uphill or downhill depending on which block was lifted.
      // Keep the placement stream independent of tessellation.
      const weather = Array.from({ length: 45 }, () => random() ** 6)
      const fractures = generator(137 + Math.floor(s * 4))
      const slabs: { lift: number; face: number; fault: boolean }[] = []
      while (slabs.length <= columns) {
        const count = 3 + Math.floor(14 * fractures() ** 2.2)
        const lift = (fractures() - 0.5) * 0.325
        const face = (fractures() - 0.5) * 6.4
        for (let k = 0; k < count; k++) slabs.push({ lift, face, fault: k === 0 })
      }
      const pitch = (fractures() - 0.5) * 7.2
      const joints = Array.from({ length: columns + 1 }, (_, i) => {
        const u = i / columns
        const ps = s + width * (u - 0.5)
        // Sample terrain on the baseline. Sampling inside the recessed
        // joints would amplify individual columns into spikes.
        const cut = weather[Math.round(u * (weather.length - 1))]
        const taper = MathUtils.smoothstep(Math.min(u, 1 - u), 0, 0.24)
        const { lift, face, fault } = slabs[i]
        const seam = Math.abs(relief(ps * 0.049, x))
        const gully = Math.max(0, 1 - seam * 3.2)
        const px = x + face + 3 * relief(ps * 0.106, side * 17) + 5 * gully + 7 * (1 - taper)
        const base = ground(side * x, ps)
        const h =
          taper *
          Math.max(
            3,
            height * (0.73 + lift + 0.144 * relief(ps * 0.135, x + 1) - 0.22 * gully) +
              width * (u - 0.5) * dip,
          )
        return { ps, px, base, h, cut: fault ? 0.84 + 0.16 * cut : cut * 0.72, gully }
      })
      // Round the exposed crest across a joint. Leave the full step below.
      const crest = joints.map(({ px, h }, i) => {
        const left = joints[Math.max(0, i - 1)]
        const right = joints[Math.min(columns, i + 1)]
        return { x: (left.px + 2 * px + right.px) / 4, y: (left.h + 2 * h + right.h) / 4 }
      })
      // Stagger each bedding plane. Use the same edges for the stone and
      // the drift, so a shelf can narrow to a bare seam without a gap.
      const bed = beds.map(([t, r], j) =>
        joints.map(({ ps, px, base, h, cut, gully }, i) => {
          const bottom = j === 0 || j === beds.length - 1
          const shelf = j === 4 || j === 8 || j === 11
          const level = shelf ? j - 1 : j
          const tilt = relief(ps * 0.114, level * 0.39)
          const round = 0.84 * MathUtils.smoothstep(t, 0.72, 1)
          // Beds cross the columns. Lower shelves follow a continuous
          // dipping plane even where the roof steps up into a pillar.
          const shelfHeight = MathUtils.lerp(crest[i].y, height * 0.69, 0.54)
          const rise = MathUtils.lerp(h, Math.min(h * 1.21, shelfHeight), 1 - MathUtils.smoothstep(t, 0.28, 0.85))
          const roof = MathUtils.lerp(rise, crest[i].y, round)
          // A notch through the rim exposes the side of the adjoining
          // pillar. Keep its two lips registered across the roof.
          const notch = Math.min(1.9, rise * 0.105) * cut * MathUtils.smoothstep(t, 0.75, 1)
          // Adjacent fins erode at different rates. Stagger the reverse
          // face to break the flat cut visible end-on above the jump.
          const fin = MathUtils.smoothstep(t, 0.63, 0.98) * 0.142 * relief(ps * 0.27, x + 74 + 60 * side)
          const back = j >= 17 ? 0.11 * relief(ps * 0.36, j * 0.56) - 0.057 : 0
          const top = roof * (t + 0.033 * tilt + fin + back) + 0.31 * relief(ps * 0.34, level) - notch
          const y = base + (bottom ? -9 : top)
          const crack = cut * Math.min(1, 0.28 + 4 * (1 - t))
          const recess = shelf ? 1.62 * relief(ps * 0.15, j) : 0
          const edge =
            MathUtils.lerp(px, crest[i].x, round) +
            r +
            (j >= 17 ? -2.32 : 4.36) * crack +
            recess +
            2.2 * relief(ps * 0.24, level * 0.46) * (1 - 0.43 * round) +
            0.42 * relief(ps * 0.59, j * 0.48)
          // Vary the strike across beds as well as along the cliff. At a
          // grazing angle the rider sees the side profile of each bed.
          const at =
            ps + pitch * t + 1.14 * relief(ps * 0.12, level * 0.73) + (j > 16 ? 1.4 * tilt + 1.21 * relief(ps * 0.31, j) : 0)
          const ao = (shelf ? 0.62 : 1) * (1 - 0.71 * crack) * (1 - 0.3 * gully)
          strip(stone, i, j, edge, at, y, ao, t)
          return { edge, at, y, ao }
        }),
      )
      stone.end(s, 'cliff')
      // A single low resolution shell casts the whole band, including
      // its crown. Do not submit the shelves and apron to three cascades.
      const rows = [0, 2, 4, 6, 8, 10, 13, 15, 17, 20, beds.length - 1]
      const stride = columns / 2 + 1
      rows.forEach((row, j) => {
        for (let i = 0; i <= columns; i += 2) {
          // Low-pass filter both axes before decimating. Carry the
          // rounded lip across a joint without cutting off its peak.
          const point = bed[row][i]
          const left = bed[row][Math.max(0, i - 1)]
          const right = bed[row][Math.min(columns, i + 1)]
          const before = bed[Math.max(0, row - 1)][i]
          const after = bed[Math.min(beds.length - 1, row + 1)][i]
          const mean = (key: 'edge' | 'at' | 'y') =>
            0.32 * point[key] + 0.24 * (left[key] + right[key]) + 0.1 * (before[key] + after[key])
          const k = stone.vertex(side * mean('edge'), mean('y'), -mean('at'), point.ao, beds[row][0])
          if (!i || !j) continue
          const a = k - stride - 1
          if (side > 0) stone.indices.push(a, k - 1, k, a, k, a + 1)
          else stone.indices.push(a, a + 1, k, a, k, k - 1)
        }
      })
      stone.end(s, 'shell')
      for (const row of [3, 7, 10, 14]) {
        const banks = joints.map(({ ps, h }, i) => {
          const front = bed[row][i]
          const back = bed[row === 14 ? 16 : row + 1][i]
          const left = bed[row][Math.max(0, i - 1)]
          const right = bed[row][Math.min(columns, i + 1)]
          const grade = Math.abs(right.y - left.y) / Math.max(0.2, right.at - left.at)
          const depth = back.edge - front.edge
          const retention = row === 14 ? 1 : MathUtils.smoothstep(depth, 0.72, 2.49)
          const wind = 1.24 + 0.64 * relief(ps * 0.17, row) - grade * 0.53
          const load = Math.min(1, h / 6) * retention * MathUtils.clamp(wind, row === 14 ? 0.77 : 0, 1.4)
          return { front, back, load }
        })
        // A cubic spline lets snow bridge a joint without a polygonal
        // elbow. The buried edge hugs the rock and the lip spans two
        // more neighbours. Use the extra segments along the shelf.
        cornice.forEach(([f, curl, rise, light], j) => {
          const smooth = 0.26 * MathUtils.smoothstep(rise, -0.32, 0.28)
          const edge = new Float32Array(banks.length)
          const at = new Float32Array(banks.length)
          const y = new Float32Array(banks.length)
          banks.forEach(({ front, back, load }, i) => {
            edge[i] = MathUtils.lerp(front.edge, back.edge, f) - curl * load
            at[i] = MathUtils.lerp(front.at, back.at, f)
            y[i] = MathUtils.lerp(front.y, back.y, f) + rise * load - 0.25 * (1 - load)
          })
          soften(edge, smooth)
          soften(at, smooth)
          soften(y, smooth)
          for (let i = 0; i <= segments; i++) {
            strip(snow, i, j, sample(edge, i), sample(at, i), sample(y, i), light, 1, segments)
          }
        })
      }
      // A wide foot below each chute narrows into its source joint.
      // Sample the actual slope under the apron, including the buried toe.
      for (let j = 0; j < 6; j++) {
        joints.forEach(({ ps, h, cut, gully }, i) => {
          const spread =
            (joints[Math.max(0, i - 1)].gully + 2 * gully + joints[Math.min(columns, i + 1)].gully) / 4
          const fan = MathUtils.lerp(spread, gully, j / 5)
          const depth = [14, 11, 7, 3, 0, -4][j]
          const row = crest[i].x - depth * (1 + 0.59 * fan) + relief(ps * 0.28, 0) + cut * j * 0.46
          const rise = [-0.9, 0.11, 0.48, 1.55, 2.23, 2.5][j]
          const cone = [0, 0.18, 1, 2.1, 3.8, 4.5][j] * fan
          const y = ground(side * row, ps) + ((rise + cone) * h) / 14
          strip(snow, i, j, row, ps, y, 1 - (0.18 + 0.19 * cut) * (j / 5) ** 2, 0)
        })
      }
      snow.end(s, 'cliff')
      // Angular chips collect in small fans under each vertical joint.
      for (let i = 0; i < 51; i++) {
        const { px, ps, h } = joints[Math.floor(rubble() * columns)]
        const d = rubble() * 10
        const xx = side * (px - d),
          ss = ps + rubble() * 2
        const floor = ground(xx, ss)
        const y = floor + h * 0.106 * (1 - d / 11)
        const r = 0.21 + rubble() ** 3 * 1.18
        const k = stone.vertex(xx + r * 0.54, y + r * 0.63, -ss - r * 0.22, 0.75, 0)
        for (let j = 0; j < 6; j++) {
          const a = (Math.PI * j) / 3
          stone.vertex(
            xx + Math.cos(a) * r * 1.5,
            y + r * (rubble() - 0.46),
            -ss + Math.sin(a) * r * 1.24,
            0.61,
            0,
          )
          const next = k + 1 + ((j + 1) % 6)
          stone.indices.push(k, next, k + 1 + j, k + 7, k + 1 + j, next)
        }
        stone.vertex(xx, floor - r, -ss, 0.43, 0)
      }
      stone.end(s, 'scree')
    }
  }
}
