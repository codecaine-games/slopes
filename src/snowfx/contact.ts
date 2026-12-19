import type { Rider } from '../contracts'
import { snowHeight } from '../course'

export function onSnow(r: Rider) {
  return (
    !r.feature &&
    (r.support === 'snow' ||
      r.support === 'wall' ||
      (r.support === 'fallen' && r.y <= snowHeight(r.x, r.s) + 0.02))
  )
}

export function resetEvent(r: Rider) {
  for (let i = 0; i < r.events.length; i++) if (r.events[i].type === 'reset') return true
  return false
}

export function contactSample() {
  return { dx: 0, ds: 0, skid: 0, edge: 0, speed: 0, outside: 0 }
}

// Yaw includes a half turn in switch. Keep left and right in the travel frame.
export function contact(r: Rider, out = contactSample()) {
  const heading = Math.atan2(r.vx, r.vs)
  const angle = r.yaw - heading
  const slip = Math.sin(angle) * (Math.cos(angle) < 0 ? -1 : 1)
  const skid = r.support === 'fallen' ? 1 : Math.abs(slip)
  const edge = Math.min(1, Math.abs(r.lean) * 1.35) * (1 - skid)
  const speed = Math.min(1, r.speed / 16)
  const outside = -Math.sign(skid > 0.4 ? slip : r.lean)
  out.dx = Math.sin(heading)
  out.ds = Math.cos(heading)
  out.skid = skid
  out.edge = edge
  out.speed = speed
  out.outside = outside
  return out
}

export function randomStream(seed: number) {
  function random() {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed / 4294967296
  }
  random.reset = (next: number) => { seed = next }
  return random
}
