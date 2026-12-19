import { MathUtils } from 'three'
import { center, ground, kickers, LENGTH, pisteWidth } from '../course'
import { grade } from '../layouts'
import { PIPE_CENTER, PIPE_LIP } from '../pipe'
import { randomStream } from './contact'
import { write4, type Instances } from './air/instances'
import { speed } from './wind'

const smooth = MathUtils.smoothstep
type Crest = { x: number; s: number; span: number; pipe: boolean; seed: number }

// Measure distance along a deck in s, and across a jump or roller in x.
function crests(): Crest[] {
  const lines: Crest[] = [
    { x: PIPE_CENTER - PIPE_LIP, s: 1050, span: 310, pipe: true, seed: 2337 },
    { x: PIPE_CENTER + PIPE_LIP, s: 1050, span: 310, pipe: true, seed: 629 },
  ]
  for (const jump of kickers) {
    lines.push({ x: jump.x - jump.width / 2, s: jump.lip, span: jump.width, pipe: false, seed: jump.lip + 7 })
  }
  // Wind strips snow off the convex shoulders of the final rollers.
  for (let s = 1320; s < LENGTH; s += 2) {
    const x = center(s)
    const bend = 2 * ground(x, s) - ground(x, s - 8) - ground(x, s + 8)
    if (bend < 0.48 || kickers.some((jump) => Math.abs(jump.lip - s) < 44)) continue
    const shoulder = s + 16
    const span = pisteWidth(shoulder) * 1.1
    lines.push({ x: center(shoulder) - span / 2, s: shoulder, span, pipe: false, seed: s })
    s += 44
  }
  return lines
}

// Each front has an independent clock. Even the last snow released in a
// pulse settles before this clock starts another one. Rebuild from the
// cycle index on seeks, including the snow that was airborne at t = 0.
function front(line: Crest, channel: number) {
  const seed = (line.seed + channel * 846) * 397
  const random = randomStream(seed)
  const period = 7.6 + 4 * random()
  const offset = period * random()
  const current = { cycle: -1, age: 0, middle: 0, radius: 0, duration: 0, phase: 0, reach: 0, loft: 0 }
  return (time: number) => {
    const cycle = Math.floor((time + offset) / period)
    if (cycle !== current.cycle) {
      random.reset(seed ^ Math.imul(1 + cycle, 0x9e3779b9))
      current.cycle = cycle
      current.middle = line.span * (0.02 + 0.96 * random())
      current.radius = (1.1 + 5 * random() ** 2) * (line.pipe ? 1.65 : 0.8)
      current.duration = 3.6 + 2.1 * random()
      current.phase = random() * Math.PI * 2
      current.reach = 4.2 + 4.6 * random()
      current.loft = 0.47 + 0.9 * random()
    }
    current.age = time + offset - cycle * period
    return current
  }
}

function fade(px: number, ps: number, riderX: number, riderS: number) {
  return smooth(ps - riderS, -12, -4) *
    (1 - smooth(ps - riderS, 38, 85)) *
    (1 - smooth(Math.abs(px - riderX), 28, 44))
}

export function liftSnow(lip: Instances) {
  const lines = crests().map((line) => ({
    ...line,
    fronts: line.pipe ? [front(line, 0), front(line, 1)] : [front(line, 0)],
  }))
  return (time: number, riderX: number, riderS: number, windZ: number) => {
    for (let k = 0; k < lines.length; k++) {
      const line = lines[k]
      const { x, s, span, pipe } = line
      if (s - riderS > 85 || s + (pipe ? span : 0) - riderS < -12) continue
      // A shallow, continuous veil connects the lifting snow to the bed.
      // Keep the haze in world space as the rider crosses the deck.
      const step = pipe ? 1.36 : 0.95
      for (let u = 0; u <= span; u += step) {
        const px = pipe ? x : x + u
        const ps = pipe ? s + u : s
        const phase = 0.79 * u + 1.63 * time + x
        const alpha = fade(px, ps, riderX, riderS) * (0.049 + 0.02 * Math.sin(phase))
        if (alpha < 0.003) continue
        const h = 0.1 + 0.04 * Math.sin(phase * 1.8)
        const slot = lip.reserve(alpha)
        if (slot >= 0) {
          write4(lip.values, slot, px + 0.46, ground(px, ps) + h, -ps, h)
          write4(lip.values, slot + 4, 3.8, 0.58, 0.06, alpha)
          write4(lip.values, slot + 8, 4, windZ, 0, -grade)
        }
      }

      for (let n = 0; n < line.fronts.length; n++) {
        const pulse = line.fronts[n](time)
        if (pulse.age > pulse.duration + pulse.reach / speed) continue
        // Trace packets back to release. Adjacent strips share the large
        // eddies but split at their trailing edges as the wind shears.
        for (let j = -3; j <= 3; j++) {
          const across = j / 3
          const phase = pulse.phase + j * 1.73
          const length = pulse.reach * (0.86 + 0.14 * Math.sin(phase))
          for (let i = 0; i < 9; i++) {
            const t = ((((time * speed) / length + phase + i / 9) % 1) + 1) % 1
            const d = length * t
            const release = pulse.age - d / speed
            const energy =
              smooth(release, 0, 1.3) * (1 - smooth(release, pulse.duration - 1.8, pulse.duration))
            if (!energy) continue
            const curl = pulse.phase + release * 2.1
            const sweep = (release - pulse.duration / 2) * (pipe ? -speed * windZ : 0.85)
            const u = pulse.middle + sweep + 0.57 * Math.sin(curl) + pulse.radius * across
            const px = pipe ? x : x + u
            const ps = pipe ? s + u : s
            const envelope = smooth(Math.min(u, span - u), 0, 0.85) * (1 - 0.86 * across * across)
            const weight = fade(px, ps, riderX, riderS) * energy * envelope
            const alpha = weight * smooth(t, 0, 0.23) * (1 - smooth(t, 0.33, 1)) * 0.25
            if (alpha < 0.003) continue
            const bearing = windZ + 0.09 * Math.sin(curl + across)
            const lift = pulse.loft * (0.82 + 0.22 * Math.sin(curl) + 0.16 * Math.cos(phase + 3 * release))
            // The upwind wall turns the flow upwards. Its steep
            // tangent relaxes back to the deck grade over a few metres.
            const updraft = pipe && x > PIPE_CENTER ? 0.72 + 0.26 * Math.sin(curl + 2 * across) : 0
            const decay = Math.exp(-0.86 * d)
            const h = 0.075 + lift * smooth(t, 0, 0.85) + updraft * (1 - decay)
            const q = Math.min(1, t / 0.85)
            const deckRise = (pipe ? grade : -0.08) * bearing
            const rise = deckRise + updraft * 0.86 * decay + (lift * 6 * q * (1 - q)) / (length * 0.85)
            const slot = lip.reserve(alpha)
            if (slot >= 0) {
              write4(lip.values, slot, px + d * Math.sqrt(1 - bearing * bearing), ground(px, ps) + d * deckRise + h, -(ps - d * bearing), h)
              write4(lip.values, slot + 4, length * (0.34 + 0.29 * t), 0.52 + t * 1.51, rise, alpha)
              write4(lip.values, slot + 8, 4 + (i % 2), bearing, 0, -grade)
            }
          }
        }
      }
    }
  }
}
