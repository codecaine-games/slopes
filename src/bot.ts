import { neutral, type Controls, type Rider } from './contracts'
import { center, features, kickers, obstacles } from './course'
import { activeMap } from './maps'

const sundial = activeMap === 'sundial-cut'
const decks = features.filter((f) => !f.id.startsWith('side-'))
const pace = activeMap === 'razorback' ? 28 : 31
const target = obstacles.find((o) => o.id === 'target')
const steer = (x: number) => Math.max(-1, Math.min(1, x))

// Follow the course at a short lookahead. Use the same held inputs as a player,
// including jump release, countersteering on features and getting up after a fall.
export function createBot(): (r: Rider) => Controls {
  let stoppedAt = -1
  let trick = -1
  let tucking = false
  let brakingForRail = false
  let spinOn = false
  return (r) => {
    const c = neutral()
    if (r.support === 'fallen') {
      c.recover = r.fallTime > 1.35
      return c
    }
    if (r.feature) {
      spinOn = false
      c.steer = steer(-r.balance * 2)
      // Settle into the slide on the flat bar. Swap earlier on the faster rails.
      const swapAfter = r.feature.id === 'flat' ? 0.32 * r.vs : 3
      c.swap = r.feature.kind === 'rail' && r.s > r.feature.start + swapAfter
      return c
    }
    if (r.support === 'air') {
      if (trick === -1) {
        if (spinOn && Math.abs(r.spin) < 1) c.spin = 1
        return c
      }
      const sign = trick % 2 ? -1 : 1
      if (r.airTime > 0.23 && r.airTime < 2.15)
        c.grab = trick === 3 ? 'critical' : (['mute', 'safety', 'tail'] as const)[trick % 3]
      // Release early to account for angular momentum as the rider opens up.
      const rotation = trick === 2 || trick === 4 ? 3 * Math.PI : 2 * Math.PI
      if (trick !== 1 && Math.abs(r.spin) < rotation - 0.66) c.spin = sign
      if (trick === 1 && r.flip < 4 * Math.PI - 0.56) c.flip = 1
      if (trick === 3 && Math.abs(r.flip) < 5.72) c.flip = -1
      if (trick === 5 && Math.abs(r.roll) < 5.72) c.roll = -1
      return c
    }
    const next = kickers.findIndex((k) => k.lip > r.s)
    const distance = next < 0 ? Infinity : kickers[next].lip - r.s
    const pop = activeMap !== 'bluebird' && (next === 0 || next === 2)
    trick = distance < 13 ? next : -1
    if (trick >= 0 && distance < 0.25 * r.vs) {
      const sign = trick % 2 ? -1 : 1
      if (trick !== 1) c.spin = sign
      if (trick === 1) c.flip = 1
      if (trick === 3) c.flip = -1
      if (trick === 5) c.roll = -1
    }
    // A light pop clears the knuckle without overshooting the receiving slope.
    c.jump = pop && distance < 0.08 * r.vs
    // Approach the down rail with a quarter turn and pop straight onto the second box.
    const ahead = decks.find((f) => f.start > r.s)
    const deck = ahead && ahead.start - r.s < 1.4 * r.vs ? ahead : undefined
    spinOn = deck?.id === 'down'
    const jumpOn = deck && (spinOn || deck.id === 'box-2')
    if (jumpOn) c.jump = deck.start - r.s > 0.68 * r.vs
    // Carry less speed off the flat rail so the skis touch down before the bend.
    brakingForRail = deck?.id === 'flat' && r.speed > (brakingForRail ? 22 : 24)
    if (r.s > 72 && stoppedAt < 0 && r.speed < 0.1) stoppedAt = r.time
    c.brake = brakingForRail || (sundial && r.s > 72 && (stoppedAt < 0 || r.time - stoppedAt < 0.45))
    // Tuck through the open sections. Stand up over the tight rollers to keep an edge.
    const open = !ahead || (activeMap !== 'razorback' && r.checkpoint < 2)
    tucking = !c.brake && (open || r.speed < (tucking ? pace : pace - 2))
    c.tuck = tucking
    const look = Math.max(5, r.speed * 0.7)
    const s = r.s + look
    // Counter lateral drift before the pop. Once airborne the line is fixed.
    let x = jumpOn ? deck.x(deck.start) - 0.35 * r.vx : center(s)
    if (sundial && s < 68) x -= 5.6 * Math.sin((2 * Math.PI * s) / 68)
    if (sundial && s > 1815 && s < 1885) x -= 6 * Math.sin((2 * Math.PI * (s - 1815)) / 70)
    c.pivot = r.switch && r.checkpoint === 3
    if (target && r.s < target.s && s > target.s - 44) {
      const t = Math.min(1, (s - target.s + 44) / 40)
      x += (target.x - x) * t * t * (3 - 2 * t)
    }
    c.steer = steer(((x - r.x) / look) * (c.tuck ? 1.58 : 1.3))
    return c
  }
}
