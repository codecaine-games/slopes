import { center, chuteLength, chuteOffset, ground } from '../course'
import { alloy, coral, ice, Parts, petrol, type Point } from './parts'

// The eyelet axis points out of the cloth. A black shock cord passes
// through the pressed rim and wraps over the nearest support.
export function tie(parts: Parts, p: Point, anchor: Point, side = 0) {
  const metal = parts.layer('metal')
  const face = (v: number): Point => [p[0] - side * v, p[1], p[2] - (side ? 0 : v)]
  metal.tube(alloy, face(-0.006), face(0.01), 0.059, 8)
  metal.sleeve(0x182735, face(0.011), anchor, 0.023, 6)
}

export function chute(parts: Parts, gate: number, side: number) {
  const fabric = parts.layer('fabric')
  const metal = parts.layer('metal')
  const frame = (d: number, h: number, inset = 0): Point => {
    const s = gate === 0 ? d : gate - d
    const x = center(s) + side * chuteOffset(s)
    return [x - side * inset, ground(x, s) + h, s]
  }
  for (let d = 0; d <= chuteLength; d += 2) {
    parts.sleeve(petrol, frame(d, -0.15), frame(d, 1.16), 0.077, 8)
    metal.tube(alloy, frame(d, 1.14), frame(d, 1.18), 0.087, 8, 0.88)
    const snow = parts.layer('snow')
    snow.cap(frame(d, 1.18), 0.067, 0.055)
    const base = frame(d, 0)
    const [x, , s] = base
    snow.mound(base, 0.356, 0.152, ground(x, s + 0.5) - ground(x, s - 0.5))
    if (d === chuteLength) break
    snow.ridge(frame(d, 1.157), frame(d + 2, 1.157), 0.051, 0.057, 7)
    for (const h of [0.099, 1.129]) metal.sleeve(alloy, frame(d, h), frame(d + 2, h), 0.057, 8)
    // Each panel is stretched between four corners. Hem tension pulls
    // folds diagonally inwards and the lower edge sags between ties.
    const cloth = (u: number, v: number) => {
      const slack = Math.sin(u * Math.PI)
      const wave = Math.sin(17 * u + v * 4 + d) * Math.sin(6 * v - 3 * u)
      const billow = 0.056 * slack * Math.sin(v * Math.PI) + 0.026 * wave
      return frame(d + 0.075 + 1.85 * u, 0.157 + 0.907 * v - slack * (0.045 - 0.03 * v), 0.026 + billow)
    }
    // The slashes share vertices with the cloth so a fold can never
    // cover the print. Slide the two pairs of edges across each row.
    const rows = [0, 0.031, 0.13, 0.32, 0.52, 0.69, 0.84, 0.92, 1]
    const panel = (i: number, v: number) => {
      const k = 0.225 * Math.min(1, Math.max(0, (v - 0.13) / 0.71))
      const u = [0, 0.048, 0.09 + k, 0.26 + k, 0.37 + k, 0.49 + k, 0.66 + k, 0.949, 1][i]
      return cloth(u, v)
    }
    const index = (d / 2) % 4
    for (let i = 0; i < 8; i++) {
      for (let j = 1; j < rows.length; j++) {
        const v = rows[j - 1],
          V = rows[j]
        const slash = index && (i === 2 || i === 5) && v >= 0.13 && V <= 0.84
        const hem = j === 1 || i === 0 || i === 7
        let color = hem ? 0x234351 : petrol
        if (slash) color = index === 3 ? coral : ice
        if (V === 1) color = coral
        fabric.quad(color, panel(i, v), panel(i + 1, v), panel(i + 1, V), panel(i, V))
      }
    }
    for (const u of [0.035, 0.965])
      for (const v of [0.049, 0.951]) {
        tie(parts, cloth(u, v), frame(d + 0.075 + 1.85 * u, v > 0.5 ? 1.149 : 0.073, 0.02), side)
      }
  }
}

export function flag(parts: Parts, x: number, top: number, s: number, side: number) {
  const metal = parts.layer('metal')
  const fabric = parts.layer('fabric')
  const frame = (u: number, v: number): Point => [x + side * 1.78 * u, top - v * (3.34 - 0.49 * u), s]
  parts.layer('snow').ridge(frame(0, -0.012), frame(1, -0.014), 0.06, 0.058, 7)
  metal.sleeve(alloy, frame(0, 0), frame(1, 0), 0.082)
  metal.sleeve(alloy, frame(0, 1), frame(1, 1), 0.073)
  metal.tube(alloy, frame(1, 0), frame(1, 1), 0.069)
  const cloth = (u: number, v: number): Point => {
    const p = frame(0.067 + 0.894 * u, 0.03 + 0.94 * v)
    p[2] += 0.036 + Math.sin(v * Math.PI) * (0.09 + 0.052 * Math.sin(u * 13 + v * 6))
    return p
  }
  for (let j = 0; j < 10; j++) {
    const u = j / 10,
      U = (j + 1) / 10
    const rows = [0, 0.037, 0.24, 0.5, 0.73, 0.756, 0.97, 1]
    for (let i = 1; i < rows.length; i++) {
      const v = rows[i - 1],
        V = rows[i]
      const color = i === 5 ? ice : i > 5 || i === 1 ? coral : petrol
      fabric.quad(color, cloth(u, v), cloth(U, v), cloth(U, V), cloth(u, V))
    }
  }
  for (const u of [0.04, 0.5, 0.96])
    for (const v of [0.02, 0.98]) tie(parts, cloth(u, v), frame(0.067 + 0.894 * u, v > 0.5 ? 1 : 0))
}
