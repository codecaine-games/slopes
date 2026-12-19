import { Vector3 } from 'three'
import { ground } from '../course'
import { bank } from './jib'
import { alloy, coral, ice, Parts, petrol, type Point } from './parts'

const rubber = 0x13212a
const zinc = 0x849398

// The rubber mat has a central snow lane for the skis. Its ribs run across
// the grade. The cut inner shoulder continues forward past the timing line.
function pad(parts: Parts, side: number) {
  const mat = parts.layer('plastic')
  const point = (u: number, s: number, h: number): Point => [side * u, ground(side * u, s) + h, s]
  const strip = (color: number, a: number, b: number, h: number) =>
    mat.quad(color, point(0.44, a, h), point(0.91, a, h), point(0.91, b, h), point(0.44, b, h))
  strip(rubber, -1.12, 0.18, 0.011)
  for (let i = 0; i < 23; i++) {
    const s = -1.08 + i * 0.055
    strip(i === 19 ? coral : 0x556168, s, s + 0.028, 0.016)
    mat.quad(
      rubber,
      point(0.44, s, 0.011),
      point(0.91, s, 0.011),
      point(0.91, s, 0.016),
      point(0.44, s, 0.016),
    )
  }
  const snow = parts.layer('snow')
  // Carry the slope normal through both shoulders. The wide skirt sinks
  // into the mat, and the short edge meets the ski lane at ground pitch.
  snow.patch(0xffffff, 22, (i, j) => {
    const u = side * (i / 4 - 1)
    const s = -1.26 + j * 0.1
    const taper = Math.max(0, Math.min(1, j / 3, (22 - j) / 5))
    const height = (0.058 + 0.009 * Math.sin(j * 1.3 + side)) * Math.max(0, 1 - u * u) ** 2
    return point(0.417 + 0.077 * u + 0.007 * Math.sin(j * 1.8), s, taper * height - 0.003)
  }, 8)
}

function timing(parts: Parts, side: number) {
  const x = side * 1.1
  const metal = parts.layer('metal')
  const plastic = parts.layer('plastic')
  const pt = (y: number, inset = 0, s = 0): Point => [x - side * inset, y, s]

  const snow = parts.layer('snow')
  snow.cap(pt(1.018), 0.075, 0.068, 22)
  snow.ridge(pt(0.782, 0.08), pt(0.782, 0.22), 0.051, 0.034, 5)
  snow.mound(pt(0.074, -0.09, 0.024), 0.167, 0.061, 0, 18)
  metal.beam(zinc, pt(-0.065), pt(0.063), 0.31, 0.34)
  metal.beam(alloy, pt(0.063), pt(0.077), 0.326, 0.356)
  for (const u of [-0.124, 0.124])
    for (const s of [-0.137, 0.137]) {
      metal.tube(zinc, pt(0.077, u, s), pt(0.092, u, s), 0.045, 6)
      metal.tube(alloy, pt(0.092, u, s), pt(0.103, u, s), 0.023, 6)
    }
  metal.tube(zinc, pt(0.077), pt(0.164), 0.163, 16, 0.78)
  parts.sleeve(petrol, pt(0.149), pt(0.992), 0.113, 16)
  metal.tube(alloy, pt(0.988), pt(1.018), 0.124, 16, 0.81)
  plastic.tube(coral, pt(0.921), pt(0.95), 0.116, 16)
  for (const h of [0.18, 0.636, 0.782]) metal.tube(zinc, pt(h), pt(h + 0.025), 0.128, 14)

  // Split clamp, optical barrel, sun hood and recessed tinted eye.
  parts.tube(petrol, pt(0.653), pt(0.779), 0.148, 14)
  metal.beam(zinc, pt(0.718, 0.04), pt(0.718, 0.17), 0.072)
  parts.tube(petrol, pt(0.718, 0.118), pt(0.718, 0.222), 0.129, 16)
  plastic.tube(coral, pt(0.718, 0.177), pt(0.718, 0.205), 0.132, 16)
  metal.sleeve(zinc, pt(0.718, 0.222), pt(0.718, 0.26), 0.101, 16)
  plastic.tube(0x0b4865, pt(0.718, 0.22), pt(0.718, 0.238), 0.088, 16)
  metal.tube(alloy, pt(0.717, 0, -0.061), pt(0.717, 0, -0.086), 0.041, 6)

  // Power lead loops out of the gland before disappearing into the bank.
  const lead = (t: number) =>
    pt(0.712 - 0.79 * t * t, -0.049 - 0.205 * Math.sin(t * 2.38), -0.041 - 0.077 * t)
  metal.tube(zinc, lead(0), lead(0.09), 0.036, 12)
  // Sweep shared rings through the bend. Independent cylinders leave
  // wedges of daylight at the gland. Keep the grain continuous as well.
  const ring = (t: number) => {
    const p = lead(t)
    const axis = new Vector3(side * 0.205 * 2.38 * Math.cos(t * 2.38), -1.58 * t, 0.077).normalize()
    const a = new Vector3(-axis.y, axis.x, 0).normalize()
    const b = new Vector3().crossVectors(axis, a)
    return Array.from({ length: 10 }, (_, i) => {
      const angle = i * Math.PI / 5
      const n = a.clone().multiplyScalar(Math.cos(angle)).addScaledVector(b, Math.sin(angle))
      const point: Point = [p[0] + n.x * 0.0085, p[1] + n.y * 0.0085, p[2] - n.z * 0.0085]
      return { point, n }
    })
  }
  let prev = ring(0.07)
  let distance = 0
  for (let j = 1; j <= 18; j++) {
    const next = ring(0.07 + 0.93 * j / 18)
    const [x, y, s] = prev[0].point
    const end = distance + Math.hypot(next[0].point[0] - x, next[0].point[1] - y, next[0].point[2] - s)
    for (let i = 0; i < 10; i++) {
      const k = (i + 1) % 10, u = i * 0.00534, v = u + 0.00534
      plastic.quad(rubber, prev[i].point, prev[k].point, next[k].point, next[i].point,
        [[u, distance], [v, distance], [v, end], [u, end]], [prev[i].n, prev[k].n, next[k].n, next[i].n])
    }
    prev = next
    distance = end
  }
  bank(parts, x + side * 0.274, 0.066, 0.42)
  if (side < 0) {
    // A spring hinge holds the wand swung clear of the moving rider.
    metal.beam(zinc, pt(0.498), pt(0.498, 0.137), 0.091)
    parts.tube(coral, pt(0.438, 0.132), pt(0.556, 0.132), 0.115, 14)
    for (const h of [0.422, 0.55]) metal.tube(alloy, pt(h, 0.132), pt(h + 0.024, 0.132), 0.126, 12)
    snow.cap(pt(0.574, 0.132), 0.077, 0.043, 18)
    const wand = (t: number) => pt(0.495, 0.132 + 0.727 * t, 0.67 * t)
    plastic.tube(ice, wand(0), wand(1), 0.034)
    for (const t of [0.07, 0.63, 0.85]) plastic.tube(coral, wand(t), wand(t + 0.147), 0.037)
  }
}

export function startPad(parts: Parts) {
  parts.imprint('skis', -0.04, -2.2, 7.4, 0.13, 0.67)
  for (const side of [-1, 1]) {
    parts.imprint('boots', side * 2.05, -3.9, 5.8, side * -0.67)
    parts.imprint('plants', side * 1.3, -2.4, 4.2, side * 0.28, 0.81 * side)
    parts.imprint('plants', side * 0.71, -2, 4.9, side * -0.09, 0.57 * side)
    pad(parts, side)
    timing(parts, side)
  }
}
