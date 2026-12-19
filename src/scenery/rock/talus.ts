import type { Obstacle } from '../../contracts'
import { ground } from '../../course'
import { generator } from '../sectors'
import type { RockBatch } from './batch'

// Spalls lie in the lee of the bank. Keep the tall edge inside the
// obstacle and bury the outer edge so it cannot form a second obstacle.
export function talus(stone: RockBatch, snow: RockBatch, { x, s, radius }: Obstacle) {
  const random = generator(Math.floor(s * 773 + x * 41))
  for (let group = 0; group < 2; group++) {
    // Snow sloughs down the sheltered face. A second cluster breaks off
    // along the exposed uphill edge instead of piling onto the first.
    const bearing = group ? 1.5 * Math.PI + (random() - 0.5) * 1.24 : Math.PI + 0.26 + random() * 0.56
    for (let chip = 0; chip < 2; chip++) {
      const a = bearing + (chip - 1) * 0.14
      const c = Math.cos(a), d = Math.sin(a)
      const size = Math.min(0.37, radius * 0.134) * (0.46 + random() * 0.61)
      const length = size * (chip === 1 ? 1.38 : 0.85)
      const r = radius - size * (0.49 + 0.27 * random())
      const high = 0.083 + size * (0.7 + random() * 0.78)
      const tilt = random() - 0.5
      let start = 0
      for (let j = 0; j < 5; j++) {
        const angle = (j + random() * 0.55) * (2 * Math.PI / 5)
        const out = Math.min(Math.cos(angle) * size, radius - r - length ** 2 / radius)
        const along = Math.sin(angle) * length
        const px = x + (r + out) * c - along * d
        const ps = s + (r + out) * d + along * c
        const base = ground(px, ps)
        const h = high - Math.max(0, out) * 0.8 + tilt * along
        const k = stone.vertex(px, base - 0.18, -ps, 0.32, 6)
        stone.vertex(px - c * size * 0.19, base + h, -ps + d * size * 0.19, 0.86, 6.34)
        if (!j) start = k
        const next = j === 4 ? start : k + 2
        stone.indices.push(k, next, k + 1, k + 1, next, next + 1)
        if (j > 0 && j < 4) stone.indices.push(start + 1, k + 1, next + 1)
      }
      // Crumbs break off the cap and partially sink into the toe. Keep
      // the crest low enough to disappear under a passing ski.
      const scale = Math.min(size, 0.14)
      const offset = radius + scale * (1.1 + random() * 2.5)
      const cx = x + offset * c, cs = s + offset * d
      const tip = snow.vertex(cx, ground(cx, cs) + 0.057 + scale * 0.45, -cs, 0.96, 0)
      for (let j = 0; j < 6; j++) {
        const angle = (j + random() * 0.41) * (Math.PI / 3)
        const px = cx + scale * Math.cos(angle)
        const ps = cs + scale * 0.77 * Math.sin(angle)
        const k = snow.vertex(px, ground(px, ps) - 0.02, -ps, 0.78, 0)
        snow.indices.push(tip, k, j === 5 ? tip + 1 : k + 1)
      }
    }
  }
  snow.end(s, 'near')
  stone.end(s, 'near')
}
