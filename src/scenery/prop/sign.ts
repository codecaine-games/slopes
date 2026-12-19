import { ground } from '../../course'
import { alloy, coral, ice, Parts, petrol, type Point } from '../../piste/parts'

/** Rolled aluminium edge, enamel face, reflective inset and corner bolts.
 * The face looks uphill. Distances on the course increase towards -Z. */
export function panel(parts: Parts, x: number, y: number, s: number, w: number, h: number) {
  const snow = parts.layer('snow')
  const top = y + h / 2
  snow.ridge([x - w / 2 + 0.09, top, s], [x + w / 2 - 0.09, top, s], 0.077, 0.084, Math.ceil(w * 24))
  snow.cap([x, top + 0.054, s + 0.09], 0.084, 0.066)
  const metal = parts.layer('metal')
  const point = (i: number, inset: number, z: number): Point => {
    const corner = Math.floor(i / 5) % 4
    const a = (corner * Math.PI) / 2 + ((i % 5) * Math.PI) / 8
    return [
      x + (corner === 1 || corner === 2 ? -1 : 1) * (w / 2 - 0.12) + (0.12 - inset) * Math.cos(a),
      y + (corner >= 2 ? -1 : 1) * (h / 2 - 0.12) + (0.12 - inset) * Math.sin(a),
      s - z,
    ]
  }
  const face = parts.layer('plastic')
  for (let i = 0; i < 20; i++) {
    const strip = (a: number, z: number, b: number, Z: number, tint: number) =>
      metal.quad(tint, point(i, a, z), point(i + 1, a, z), point(i + 1, b, Z), point(i, b, Z))
    strip(0, -0.03, 0, 0.022, 0x8b979c)
    strip(0, 0.022, 0.012, 0.036, alloy)
    const A = point(i, 0.012, 0.036),
      B = point(i + 1, 0.012, 0.036)
    const mid: Point = [x, y, s - 0.036]
    face.quad(petrol, A, B, mid, mid, [
      [A[0] - x, A[1] - y],
      [B[0] - x, B[1] - y],
      [0, 0],
      [0, 0],
    ])
    const back: Point = [x, y, s + 0.03]
    metal.quad(0x8f9999, point(i, 0, -0.03), point(i + 1, 0, -0.03), back, back)
    face.quad(
      ice,
      point(i, 0.042, 0.038),
      point(i + 1, 0.042, 0.038),
      point(i + 1, 0.06, 0.038),
      point(i, 0.06, 0.038),
    )
  }
  metal.tube(alloy, [x, y - h / 2, s + 0.09], [x, y + h / 2 + 0.054, s + 0.09], 0.114, 14)
  for (const d of [-1, 1]) {
    const Y = y + d * (h / 2 - 0.127)
    metal.beam(0x7e8a93, [x - w * 0.45, Y, s + 0.065], [x + w * 0.45, Y, s + 0.065], 0.067)
    for (const side of [-1, 1]) {
      const X = x + side * (w / 2 - 0.13)
      metal.tube(0x75858a, [X, Y, s - 0.035], [X, Y, s - 0.044], 0.056)
      metal.tube(alloy, [X, Y, s - 0.044], [X, Y, s - 0.056], 0.036, 6)
    }
  }
}

export function trailSign(parts: Parts, x: number, y: number, s: number, jump: boolean) {
  const metal = parts.layer('metal')
  const mid = y + 2.09
  metal.tube(alloy, [x, y - 0.2, s + 0.09], [x, mid, s + 0.09], 0.114, 14)
  metal.tube(0x87989e, [x, y - 0.12, s + 0.09], [x, y + 0.23, s + 0.09], 0.16)
  const foot = s + 0.09
  const slope = ground(x, foot + 0.5) - ground(x, foot - 0.5)
  parts.layer('snow').mound([x, ground(x, foot), foot], 0.48, 0.201, slope, 12)
  panel(parts, x, mid, s, 1.54, 1)
  const face = parts.layer('plastic')
  const line = (ax: number, ay: number, bx: number, by: number, w: number, tint = ice) => {
    const len = Math.hypot(bx - ax, by - ay),
      u = (((by - ay) * w) / len) * 0.5,
      v = (((ax - bx) * w) / len) * 0.5
    const p = (a: number, b: number, d: number): Point => [x + a + d * u, mid + b + d * v, s - 0.045]
    face.quad(tint, p(ax, ay, -1), p(bx, by, -1), p(bx, by, 1), p(ax, ay, 1))
  }
  if (jump) {
    line(-0.53, -0.19, -0.22, -0.19, 0.088)
    line(-0.24, -0.19, 0.06, -0.033, 0.09)
    line(0.12, 0.046, 0.49, 0.218, 0.086, coral)
    line(0.255, 0.27, 0.52, 0.223, 0.078, coral)
    line(0.478, 0.25, 0.36, 0.006, 0.078, coral)
  } else {
    for (const side of [-1, 1]) line(side * 0.38, -0.234, side * 0.38, 0.004, 0.076)
    line(-0.54, 0.018, 0.54, 0.018, 0.096)
    line(-0.54, 0.17, 0.54, 0.17, 0.045, coral)
  }
}
