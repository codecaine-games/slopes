import type { Rider } from './contracts'

/**
 * The feel contract. The score engine writes these records. The HUD, the
 * screens and the sound mixer only read them, so picture and sound agree.
 * Tricks pack a charge. Each gate banks charge × multiplier. A crash loses both.
 */
export const LADDER = [1, 2, 3, 4, 5, 6, 8, 10] as const
export type Phase = 'title' | 'maps' | 'ski' | 'paused' | 'finish'
export type Quality = 'stomped' | 'heavy' | 'sketchy'
export type TrickKind = 'air' | 'rail' | 'box' | 'wall' | 'butter'

/** `t` is simulation time in seconds (rider.time) at the tick that made the event. */
export type FeelEvent =
  | { type: 'start'; t: number }
  | {
      type: 'trick'
      t: number
      name: string
      /** Stable identity for variety. Never shown. */
      family: string
      kind: TrickKind
      /** Value before landing quality and the repeat penalty. */
      base: number
      /** Value added to the charge. */
      points: number
      quality: Quality
      /** Repeat factor for this family in this run: 1, 0.75, 0.5 or 0.25. */
      stale: number
      /** True when the family is new since the last crash and the landing was stomped. */
      fresh: boolean
    }
  | { type: 'step'; t: number; from: number; to: number; tier: number; reason: 'trick' | 'gate' }
  | { type: 'gate'; t: number; gate: number; of: number; hot: boolean; speed: number; bonus: number }
  | {
      type: 'bank'
      t: number
      charge: number
      multiplier: number
      amount: number
      /** Banked score after this bank. */
      score: number
      reason: 'gate' | 'finish'
      /** True when this is the largest bank of the run so far. */
      record: boolean
    }
  | { type: 'lost'; t: number; charge: number; multiplier: number; amount: number; reason: 'crash' | 'reset' }
  | { type: 'bonus'; t: number; id: 'line' | 'full-line'; label: string; points: number }
  | { type: 'finish'; t: number; summary: Summary }

/** A same-tick hot gate emits in this order: gate, step, bank. */
export type ScoreView = {
  /** Banked points. Never lost. */
  score: number
  charge: number
  multiplier: number
  /** Index of `multiplier` in LADDER. */
  tier: number
  /** charge × multiplier. */
  atRisk: number
  /** Next gate, 1-based. `gates + 1` means the finish line. */
  gate: number
  gates: number
  /** Progress through the current leg, 0 at the last gate and 1 at the next. */
  leg: number
  /** Metres to the next gate or to the finish. */
  toGate: number
  /** The trick in progress in the air or on a feature, with its provisional base value. */
  live: { name: string; points: number } | null
}

export type RankId = 'green' | 'blue' | 'black' | 'double' | 'triple'
export const RANKS: readonly { id: RankId; name: string; marks: number; shape: 'circle' | 'square' | 'diamond'; min: number }[] = [
  { id: 'green', name: 'Green Circle', marks: 1, shape: 'circle', min: 0 },
  { id: 'blue', name: 'Blue Square', marks: 1, shape: 'square', min: 30000 },
  { id: 'black', name: 'Black Diamond', marks: 1, shape: 'diamond', min: 100000 },
  { id: 'double', name: 'Double Black', marks: 2, shape: 'diamond', min: 150000 },
  { id: 'triple', name: 'Triple Black', marks: 3, shape: 'diamond', min: 200000 },
]
export const rankOf = (total: number) => RANKS.findLast((r) => total >= r.min)!

export type SummaryRow = {
  id: 'tricks' | 'gates' | 'line' | 'time' | 'clean'
  label: string
  /** Short qualifier, for example "5/5 · 3 hot". */
  detail: string
  points: number
  /** False dims the row, for example a lost clean-run bonus. */
  earned: boolean
}
export type Summary = {
  rows: SummaryRow[]
  total: number
  rank: RankId
  time: number
  bestBank: number
  bestMultiplier: number
  /** km/h */
  topSpeed: number
  falls: number
  tricks: number
}
export type Best = { total: number; rank: RankId }

export type UiEvent = { type: 'move' | 'confirm' | 'pause' | 'resume' | 'skip' }

/** One rendered frame. The HUD, the screens and the sound are pure readers of this record. */
export type Frame = {
  /** Presentation clock in seconds. Monotonic. It runs in every phase and the capture tool steps it. */
  now: number
  dt: number
  phase: Phase
  /** The phase under the pause sheet. */
  prior: Phase
  /** True for a bot run. A bot run never sets a best. */
  demo: boolean
  rider: Rider
  view: ScoreView
  /** Feel events since the previous frame, in order. Each event arrives exactly once. */
  events: readonly FeelEvent[]
  ui: readonly UiEvent[]
  /** Set from the finish frame on. */
  summary: Summary | null
  /** `now` of the finish frame, or null. */
  finishedAt: number | null
  /** True after the player skips the results count. */
  skipped: boolean
  /** The stored best before this run. */
  best: Best | null
  newBest: boolean
  /** prefers-reduced-motion. No shake, no slam scale and no screen punch. */
  reduced: boolean
  muted: boolean
}

/** Shared timing of the results count, in seconds after `finishedAt`. Screens and sound both use it. */
export function tally(summary: Summary) {
  let at = 0.5
  const rows = summary.rows.map((row) => {
    const roll = row.points > 0 && row.earned ? 0.45 : 0.12
    const slot = { at, roll }
    at += roll + 0.18
    return slot
  })
  const total = { at: at + 0.1, roll: 0.9 }
  const stamp = total.at + total.roll + 0.25
  return { rows, total, stamp, best: stamp + 0.55, end: stamp + 1.1 }
}

/** A rolled number at time `x` (0..1) of its roll. Fast start, soft landing, exact end. */
export const rolled = (from: number, to: number, x: number) =>
  x >= 1 ? to : x <= 0 ? from : Math.round(from + (to - from) * (1 - (1 - x) ** 3))

/** Shared beat of a gate bank, in seconds after the bank event. The HUD and the sound both use it. */
export const BANK = { hold: 0.15, roll: 0.75, banner: 0.9 } as const
/** Shared beat of a loss: the old values freeze, then break apart. The voice waits for the hit to clear. */
export const LOSS = { freeze: 0.2, shatter: 0.4, voice: 0.25 } as const
/** Points to the next rank, or null at the top rank. */
export function nextRank(total: number) {
  const next = RANKS.find((r) => r.min > total)
  return next ? { rank: next, points: next.min - total } : null
}
