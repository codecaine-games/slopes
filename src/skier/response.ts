import { MathUtils } from 'three'
import type { Controls, Rider } from '../contracts'

const { clamp, lerp } = MathUtils

// Measure changes between simulation samples. Reuse the last rates if the
// renderer draws twice in a tick, and discard history on a seek or respawn.
export function trackMotion() {
  const state = { compression: 0, yaw: 0, flip: 0, roll: 0 }
  let time = -1,
    spin = 0,
    flip = 0,
    roll = 0,
    grade = 0
  let support: Rider['support'] | undefined
  return (r: Rider, input: Controls, reset: boolean) => {
    const dt = Math.max(0, r.time - time)
    if (!reset && dt === 0 && support === r.support) return state
    const entering = reset || support !== r.support || dt <= 0
    if (r.support === 'air') {
      // Follow momentum after the controls are released. Angles are cumulative.
      state.yaw = entering ? input.spin : clamp((r.spin - spin) / (8.5 * dt), -1, 1)
      state.flip = entering ? input.flip : clamp((r.flip - flip) / (6.4 * dt), -1, 1)
      state.roll = entering ? input.roll : clamp((r.roll - roll) / (6.4 * dt), -1, 1)
    } else {
      state.yaw = state.flip = state.roll = 0
    }
    // The bindings rise with the terrain. Let the pelvis follow a slower
    // grade so knees fold into a ramp and extend over a crest.
    const slope = r.vy / Math.max(1, r.speed)
    if (entering) grade = slope
    const rise = (slope - grade) * r.speed
    const travel = r.support === 'air' || r.support === 'fallen' ? 0 : clamp(0.11 * rise, -0.026, 0.12)
    state.compression = reset ? 0 : lerp(state.compression, travel, 1 - Math.exp(-19 * dt))
    grade = lerp(grade, slope, 1 - Math.exp(-8 * dt))
    time = r.time
    support = r.support
    spin = r.spin
    flip = r.flip
    roll = r.roll
    return state
  }
}
