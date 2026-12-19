import { BANK, rolled, type FeelEvent } from '../feel'
import { tierWord } from '../brand'

export const clamp = (n: number) => Math.max(0, Math.min(1, n))

/** Re-target from the value on screen, including when a second trick lands mid-roll. */
export class Counter {
  private from = 0
  private to = 0
  private began = -Infinity
  private duration = 0.25

  read(value: number, now: number, reset = false, bank = false) {
    const current = rolled(this.from, this.to, (now - this.began) / this.duration)
    if (reset || value !== this.to) {
      this.from = reset ? value : current
      this.to = value
      this.began = bank ? now + BANK.hold : now
      this.duration = bank ? BANK.roll : Math.min(0.9, 0.25 + Math.abs(value - this.from) / 30000)
      return this.from
    }
    return current
  }

  remaining(now: number) {
    return this.from !== this.to ? this.duration - (now - this.began) : -Infinity
  }
}

/** Compress past the resting size at impact, then spring back once. */
export function slam(age: number, reduced: boolean, peak = 2.2) {
  if (reduced || age >= 0.11 || age < 0) return 1
  if (age < 0.075) return 0.9 + (Math.min(2.2, peak) - 0.9) * (1 - age / 0.075) ** 2
  return 1 - 0.1 * ((0.11 - age) / 0.035) ** 2
}

/** Each doubling above 2,000 pays off in a larger word, up to the viewport limit. */
export function bankScale(amount: number) {
  return Math.min(1.5, 0.74 + 0.14 * Math.log2(1 + amount / 2000))
}

export function jitter(now: number, amplitude: number) {
  const [x, y] = kicks[Math.floor(now * 30) % kicks.length]
  return `translate(${x * amplitude}px, ${y * amplitude}px)`
}

const kicks = [[1, -0.6], [-0.9, 0.75], [0.68, 0.45], [-0.52, -0.5], [0.32, 0.4], [-0.18, 0.16]]
export function shake(age: number, tier: number, reduced: boolean) {
  const i = Math.floor(age * 60)
  if (reduced || i < 0 || i >= 3 + Math.floor(tier / 2)) return ''
  const [x, y] = kicks[i]
  const size = 0.22 + tier * 0.1
  return `translate(calc(var(--game-u) * ${x * size}), calc(var(--game-u) * ${y * size}))`
}

export type Cue<K extends FeelEvent['type']> = Extract<FeelEvent, { type: K }>
export type Banner = Cue<'start' | 'step' | 'gate' | 'bank' | 'lost'>

/** Tricks have their own lower slot. A gate without a bank gets just a tick. */
export function banner(events: readonly FeelEvent[]): Banner | undefined {
  if (!events.length) return
  return events.findLast((e) => e.type === 'lost')
    ?? events.findLast((e): e is Cue<'bank'> => e.type === 'bank' && e.amount > 0)
    ?? events.findLast((e) => e.type === 'gate')
    ?? events.findLast((e): e is Cue<'step'> => e.type === 'step' && tierWord(e.tier) !== '')
    ?? events.findLast((e) => e.type === 'start')
}
