import { handRows, skiModifier, skiMoves } from './moves'
import { DT, neutral, type Controls, type Support } from '../contracts'
import { type Preset } from './profile'

export function stick(x: number, y: number, zone: number, power: number) {
  const length = Math.hypot(x, y)
  if (length <= zone) return [0, 0]
  const radius = Math.min(1, (length - zone) / (0.96 - zone)) ** power
  const scale = radius / length
  const clean = (v: number) => (Math.abs(v) < 0.1 * length ? 0 : v * scale)
  return [clean(x), clean(y)]
}
const trigger = (v: number) => Math.min(1, Math.max(0, (v - 0.05) / 0.95))
export const idle = () => Array<number>(20).fill(0)

// Consume a sample at a simulation boundary. The previous support is the
// context in which each held button was pressed.
export class PadRide {
  private previous = idle()
  private air = false
  private jumping = -1
  private pressing = false
  private driving = false
  private ready = true
  private blocked = new Set<number>()
  private flick = 0
  private select = 0
  private recovered = false
  private grabLead = 0
  private bufferedHand = -1
  private hand = -1
  private row = 0
  private skiChord: number | null = null
  private extraTime = 0
  camera = false
  tick(v: number[], support: Support, preset: Preset, zone: number, resuming = false) {
    const air = support === 'air',
      fallen = support === 'fallen',
      arcade = preset === 'Arcade',
      hybrid = preset === 'Hybrid'
    const down = (i: number) => v[i] > 0.5
    const hit = (i: number) => down(i) && this.previous[i] <= 0.5
    this.camera = false
    const c = neutral()
    // A hand button held just before launch can catch the first air tick.
    // The jump source, ground commands and triggers still require a release.
    if (!air) {
      this.grabLead = Math.max(0, this.grabLead - DT)
      if (hit(3) || (!arcade && hit(5))) {
        this.bufferedHand = hit(3) ? 3 : 5
        this.grabLead = 0.08
      }
    }
    if (air !== this.air) {
      this.ready = !air || hybrid || Math.hypot(this.previous[16], this.previous[17]) <= zone
      // Never convert tuck to roll, swap to grab, or a grab to a ground move.
      for (const i of [0, 1, 2, 3, 4, 5, 6, 7]) {
        if (air && this.grabLead > 0 && i === this.bufferedHand) continue
        if (!air && this.blocked.has(i)) {
          this.blocked.delete(i)
          continue
        }
        if ((resuming && air && i >= 6) || this.previous[i] > (i >= 6 ? 0.05 : 0.5)) this.blocked.add(i)
      }
      this.pressing = false
      this.extraTime = 0
      this.hand = -1
      this.row = 0
      for (const i of [12, 13]) if (this.previous[i] > 0.5) this.blocked.add(i)
    }
    for (const i of this.blocked) if (v[i] <= (i >= 6 ? 0.05 : 0.5)) this.blocked.delete(i)
    const held = (i: number) => !this.blocked.has(i) && down(i)
    if (this.skiChord !== null && !held(skiModifier(arcade))) {
      // The two fingers rarely lift in the same sample. Do not turn a
      // released cross into a grab, or a released tap into a spread.
      if (down(this.skiChord)) this.blocked.add(this.skiChord)
      this.skiChord = null
    }
    const [lx, ly] = stick(v[16], v[17], zone, 1.35)
    const [rx, ry] = stick(v[18], v[19], Math.min(0.4, zone + 0.04), 1.1)
    if (Math.hypot(v[16], v[17]) <= zone) this.ready = true
    // A forward hold stays speed through jump charge. Charge first, then
    // push forward to deliberately set a frontflip in Arcade or Flick.
    const onSnow = support === 'snow' || support === 'wall'
    this.driving = ly < 0 && (this.driving || (onSnow && (hybrid || this.jumping < 0)))
    const railPress = !this.driving && (support === 'rail' || support === 'box')
    const press = arcade ? ry : railPress ? ly : Math.max(0, ly)
    if (Math.abs(press) < 0.4) this.pressing = false
    if (Math.abs(press) > 0.7 && (arcade || Math.abs(lx) < 0.35)) this.pressing = true
    c.press = +held(12) - +held(13) || (this.pressing ? -press : 0)
    c.steer = air && !hybrid ? rx : lx
    c.spin = hybrid ? rx : air && this.ready ? lx : 0
    c.flip = hybrid ? ry : air && this.ready ? ly : 0
    const left = this.blocked.has(6) ? 0 : trigger(v[6]),
      right = this.blocked.has(7) ? 0 : trigger(v[7])
    c.roll = +held(15) - +held(14) || (air ? right - left : 0)
    if (!air) {
      c.brake = left > 0
      c.brakeDepth = left
      c.tuckDepth = c.brake ? 0 : Math.max(right, onSnow && this.driving ? -ly : 0)
      c.tuck = c.tuckDepth > 0
      c.pivot = c.swap = held(1)
      c.skid = held(2)
      if (held(3)) {
        c.stride = down(12)
          ? 'double_pole'
          : down(13)
            ? 'shuffle'
            : Math.abs(lx) > 0.12
              ? 'sideslip_left'
              : 'skate'
        c.press = 0
      }
    } else if (held(skiModifier(arcade))) {
      // A skid held into launch must not turn into an air pose. The
      // modifier and its chord use the same fresh-press gate as grabs.
      this.hand = -1
      this.extraTime = 0
      const move = skiMoves.find((m) => {
        const button = arcade ? m.arcade : m.pad
        return button === null || held(button)
      })!
      this.skiChord = arcade ? move.arcade : move.pad
      c.style = move.id
    } else {
      // A short tap frees the left thumb to select a hand on the stick.
      this.extraTime = held(12) ? 0.4 : Math.max(0, this.extraTime - DT)
      const chord = !arcade && held(4) && held(5)
      const hand =
        held(1) || chord ? 3 : held(3) ? 2 : handRows.findIndex((h) => held(arcade ? h.arcade : h.pad))
      if (hand !== this.hand) {
        this.hand = hand
        this.row = held(13) ? 2 : this.extraTime > 0 ? 1 : 0
        if (hand >= 0) this.extraTime = 0
      }
      const choice = handRows[hand]
      if (choice) {
        if (this.row === 2) c.style = choice.style
        else c.grab = this.row === 1 ? choice.extra : choice.grab
      } else if (held(13)) c.style = 'air_spread'
      if (arcade && held(5) && c.grab && !c.steer) c.steer = -1
    }
    // In Arcade and Flick the face buttons and the tweak stick use the
    // same thumb. Offer a left-thumb mirror input for the new face holds.
    if (!hybrid && (c.grab === 'stale' || c.style === 'iron_cross' || c.style === 'screamin_seaman')) {
      const mirror = +down(15) - +down(14)
      if (mirror) {
        c.steer = mirror
        c.roll = right - left
        this.blocked.add(mirror > 0 ? 15 : 14)
      }
    }
    if (fallen) {
      this.jumping = -1
      this.flick = 0
      this.recovered = down(0)
    }
    if (!down(0)) this.recovered = false
    c.recover = fallen && down(0)
    if (this.jumping < 0 && !air && !fallen) {
      if (preset !== 'Flick' && hit(4)) this.jumping = 4
      else if (!arcade && hit(0) && !this.recovered) this.jumping = 0
      else if (preset === 'Flick' && ry >= 0.65) {
        this.jumping = 19
        this.flick = 0
      }
    }
    if (this.jumping === 19) {
      this.flick = ry > 0.4 ? 0 : this.flick + DT
      if (ry < -0.55 || this.flick > 0.16) {
        c.cancelJump = this.flick > 0.16
        this.jumping = -1
      }
    } else if (this.jumping >= 0 && !down(this.jumping)) this.jumping = -1
    c.jump = this.jumping >= 0
    if (!hybrid && !air && c.jump) {
      c.spin = lx
      c.flip = this.driving ? 0 : ly
      if (!arcade) c.press = +held(12) - +held(13)
    }
    if (down(8)) {
      if (this.select < 0.65) {
        this.select += DT
        c.reset = this.select >= 0.65
      }
    } else {
      this.camera = this.select > 0 && this.select < 0.65
      this.select = 0
    }
    this.air = air
    this.previous = v
    return c
  }
}

// Only queue changes to digital levels. Analog samples can replace each other
// until a tick runs, but a press and its release need distinct ticks.
export class TickBuffer<T> {
  private queue: T[] = []
  private state: T
  private mask = 0
  constructor(initial: T) {
    this.state = initial
  }
  put(next: T, mask: number) {
    if (this.mask !== mask) {
      if (this.queue.length >= 16) this.queue.shift()
      this.queue.push(next)
    } else if (this.queue.length) this.queue[this.queue.length - 1] = next
    else this.state = next
    this.mask = mask
  }
  take() {
    if (this.queue.length) this.state = this.queue.shift()!
    return this.state
  }
}
