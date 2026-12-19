import { MathUtils } from 'three'
import type { Rider } from '../../contracts'
import { ground } from '../../course'
import { grade } from '../../layouts'
import { sunDir } from '../../lighting/sun'
import { randomStream } from '../contact'
import { write4, type Instances } from './instances'

const smooth = MathUtils.smoothstep
const wrap = (d: number, size: number) => d - size * Math.floor(d / size + 0.5)

// Repeat a sparse field in world space. Extinguish each facet before
// wrapping it. Only the brief alignment with the sun emits a particle.
export function crystals(air: Instances) {
  const random = randomStream(78121)
  const field = Array.from({ length: 320 }, () => ({
    x: 36 * random(),
    s: 34 * random(),
    y: 6 * random(),
    spin: 2.9 + random() * 2.6,
    phase: random() * Math.PI * 2,
    size: 0.032 + 0.034 * random(),
  }))
  return function flash(r: Rider, wx: number, wz: number) {
    for (let k = 0; k < field.length; k++) {
      const p = field[k]
      const alignment = Math.cos(p.phase + p.spin * r.time)
      if (alignment < 0.85) continue
      const dx = wrap(p.x + 0.14 * wx - r.x, 36)
      const ds = wrap(p.s - 0.14 * wz - r.s - 11, 34)
      const h = 3 + wrap(p.y - 0.14 * r.time, 6)
      const fade = (1 - smooth(Math.abs(dx), 12, 18)) * (1 - smooth(Math.abs(ds), 11, 17)) *
        (1 - smooth(Math.abs(h - 3), 2.2, 3))
      if (!fade) continue
      const x = r.x + dx, s = r.s + ds + 11
      // The shadow cascades decide whether a facet sees the sun. Weight
      // the returning beam by its alignment with the downhill sightline.
      const view = (dx * sunDir.x - (ds + 15) * sunDir.z) / Math.hypot(dx, ds + 15, 3)
      const flash = fade * smooth(alignment, 0.85, 1) * (0.12 + 0.88 * smooth(view, 0.15, 0.98))
      if (flash < 0.014) continue
      const alphaOut = 0.34 * flash
      const slot = air.reserve(alphaOut)
      if (slot >= 0) {
        write4(air.values, slot, x, ground(x, s) + h, -s, h)
        write4(air.values, slot + 4, p.size, p.size, 0, alphaOut)
        write4(air.values, slot + 8, 6, 1.5, 0, -grade)
      }
    }
  }
}
