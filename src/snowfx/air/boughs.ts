import { MathUtils } from 'three'
import type { Rider } from '../../contracts'
import { center, ground, obstacles, pisteWidth } from '../../course'
import { randomStream } from '../contact'
import { write4, type Instances } from './instances'

const smooth = MathUtils.smoothstep

// Choose the piste-facing bough of a few tall conifers. Keep the source
// fixed on the tree as the rider and the prevailing wind move past it.
function sources() {
  const rand = randomStream(378531)
  const chosen = []
  for (const tree of obstacles) {
    if (tree.kind !== 'tree') continue
    const { x, s, height } = tree
    const side = Math.sign(x - center(s))
    if (height < 8 || Math.abs(x - center(s)) > pisteWidth(s) + 7 || rand() > 0.28) continue
    const period = 14 + 14 * rand()
    chosen.push({
      x: x - side * height * 0.14,
      s: s - height * 0.06,
      y: ground(x, s) + height * (0.46 + 0.21 * rand()),
      period,
      offset: period * rand(),
      seed: rand() * 6.28,
    })
  }
  return chosen
}

export function boughs(air: Instances) {
  const trees = sources()
  return function sift(r: Rider, windZ: number) {
    for (let k = 0; k < trees.length; k++) {
      const tree = trees[k]
      if (Math.abs(tree.s - r.s - 24) > 36) continue
      const age = (r.time + tree.offset) % tree.period
      if (age > 3.3) continue
      const visibility = 1 - smooth(Math.hypot(tree.x - r.x, tree.s - r.s), 39, 60)
      if (!visibility) continue
      // A small packet breaks loose first. Lighter fines follow, reaching
      // a lower terminal speed and drifting farther downwind.
      for (let i = 0; i < 24; i++) {
        const phase = tree.seed + i * 2.4
        const t = age - i * 0.038
        if (t <= 0 || t >= 2.35) continue
        const speed = 4.1 - 0.088 * i
        const height = tree.y - speed * (t - 0.31 * (1 - Math.exp(-t / 0.31)))
        const spread = 0.14 + t * 0.24
        const x = tree.x + 0.42 * t * t + spread * Math.cos(phase + t)
        const s = tree.s - windZ * 0.36 * t * t + spread * Math.sin(phase)
        const h = height - ground(x, s)
        const alpha = visibility * smooth(t, 0, 0.32) * (1 - smooth(t, 1.05, 2.35)) * smooth(h, 0.12, 0.8)
        if (alpha < 0.02) continue
        const alphaOut = 0.17 * alpha
        const slot = air.reserve(alphaOut)
        if (slot >= 0) {
          write4(air.values, slot, x, height, -s, h)
          write4(air.values, slot + 4, 0.37 + 0.62 * t, 0.63 + 0.81 * t, 0, alphaOut)
          write4(air.values, slot + 8, i % 4, windZ, 0, 0)
        }
        const glint = smooth(Math.cos(phase + 7 * t), 0.73, 1)
        const glintAlpha = 0.43 * alpha
        const glintSlot = air.reserve(glintAlpha)
        if (glintSlot >= 0) {
          write4(air.values, glintSlot, x, height, -s, h)
          write4(air.values, glintSlot + 4, 0.08, 0.08, 0, glintAlpha)
          write4(air.values, glintSlot + 8, 6, glint, 0, 0)
        }
      }
    }
  }
}
