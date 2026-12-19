import { DT, type Rider } from './contracts'
import { checkpoints, features, kickers, LENGTH } from './course'
import { LADDER, rankOf, type FeelEvent, type Quality, type ScoreView, type Summary } from './feel'
import type { TrickRecord, Tricks } from './tricks'

export const RULES = {
  air: {
    minimumSeconds: 0.3, perSecond: 100, halfTurn: 100, halfTurnSquared: 50,
    flip: 150, flipOffset: 3, dip: 300, grab: 100, grabPerSecond: 200, grabCap: 3, switch: 1.2,
  },
  slide: { rail: 150, box: 100, perMetre: 25, swap: 150, swapCap: 2, balanceLimit: 0.25, balanced: 1.25 },
  butter: [0, 50, 150, 300],
  quality: { stomped: 1.25, heavy: 0.75, sketchy: 0.5 },
  stale: [1, 0.75, 0.5, 0.25],
  gate: 200, hotSpeed: 84, hotBonus: 300,
  // A hop or a plain short air pays nothing. Only a trick worth this much can raise the multiplier.
  minimumAir: 150, stepBase: 300,
  line: 150, fullLine: 3000,
  par: 120, perSecondUnder: 50, clean: 2000,
  awardSeconds: 1.45,
} as const

const mainLine = new Set([
  ...kickers.map((k) => k.id),
  ...features.filter((f) => !f.id.startsWith('side-')).map((f) => f.id),
])
const gates = checkpoints.length - 1

function baseValue(trick: TrickRecord, paidSwaps: number) {
  const { kind, halfTurns, flips, dips } = trick
  if (kind === 'butter') return RULES.butter[halfTurns] ?? 0
  if (kind === 'rail' || kind === 'box') {
    const s = RULES.slide
    const swaps = Math.min(trick.swaps, s.swapCap - paidSwaps)
    const base = s[kind] + trick.slideMetres * s.perMetre + swaps * s.swap
    return Math.round(base * (trick.meanBalance < s.balanceLimit ? s.balanced : 1))
  }
  const a = RULES.air
  const grab = trick.grab ? a.grab + a.grabPerSecond * Math.min(trick.grabSeconds, a.grabCap) : 0
  const spin = a.halfTurn * halfTurns + a.halfTurnSquared * halfTurns ** 2
  const flip = a.flip * flips * (flips + a.flipOffset)
  const base = a.perSecond * trick.airSeconds + spin + flip + a.dip * dips + grab
  return Math.round(base * (trick.switchTakeoff ? a.switch : 1))
}

function landing(r: Rider): Quality {
  const detail = r.events.find((e) => e.type === 'land')?.detail ?? r.landing
  if (detail === 'save') return 'sketchy'
  if (detail === 'heavy' || detail === 'revert') return 'heavy'
  return 'stomped'
}

/** One run. Trick points stay at risk until an upright gate or the finish. */
export class Score {
  slides = 0
  falls = 0
  jumps = 0
  peak = 0
  last = ''
  until = 0
  private started = false
  private finished = false
  private queue: FeelEvent[] = []
  private live: ScoreView['live'] = null
  private charge = 0
  private tier = 0
  private readonly families = new Set<string>()
  private readonly repeats = new Map<string, number>()
  private readonly swaps = new Map<string, number>()
  private readonly line = new Set<string>()
  private readonly passed = new Set<number>()
  private hot = 0
  private resets = 0
  private tricks = 0
  private banked = 0
  private finishBonus = 0
  private bestBank = 0
  private bestMultiplier = 1

  private get gatePoints() {
    return this.passed.size * RULES.gate + this.hot * RULES.hotBonus
  }

  private get linePoints() {
    return this.line.size * RULES.line + (this.line.size === mainLine.size ? RULES.fullLine : 0)
  }

  get total() {
    return this.banked + this.gatePoints + this.linePoints + this.finishBonus
  }

  get combo() {
    return LADDER[this.tier]
  }

  view(r: Rider): ScoreView {
    const from = checkpoints[r.checkpoint]
    const to = checkpoints[r.checkpoint + 1] ?? LENGTH
    return {
      score: this.total,
      charge: this.charge,
      multiplier: this.combo,
      tier: this.tier,
      atRisk: this.charge * this.combo,
      gate: r.checkpoint + 1,
      gates,
      leg: Math.min(1, Math.max(0, (r.s - from) / (to - from))),
      toGate: Math.max(0, to - r.s),
      live: this.live,
    }
  }

  drain(): FeelEvent[] {
    const events = this.queue
    this.queue = []
    return events
  }

  step(r: Rider, tricks: Pick<Tricks, 'live' | 'completed'>) {
    if (this.finished) return
    const t = r.time
    if (!this.started) {
      this.started = true
      this.queue.push({ type: 'start', t })
    }
    this.peak = Math.max(this.peak, r.speed)
    // The impact already lost this combo. Returning the skier to the run is free.
    const loss = r.events.find((e) => (e.type === 'reset' && e.detail !== 'recenter') || e.type === 'crash')
    this.live = null
    if (loss || r.events.some((e) => e.type === 'land' && e.detail === 'bail')) {
      this.lose(t, loss?.type === 'reset' ? 'reset' : 'crash')
    } else if (r.support !== 'fallen') {
      if (tricks.completed) this.complete(r, tricks.completed)
      if (tricks.live) {
        const points = this.base(tricks.live)
        if (points) this.live = { name: tricks.live.name, points }
      }
      for (const e of r.events) {
        if (e.type === 'lip' && e.detail) this.ride(t, e.detail)
        if (e.type === 'checkpoint') this.gate(r, e.value ?? r.checkpoint)
      }
    }
    if (r.finished) this.finish(t)
  }

  private base(trick: TrickRecord) {
    if ((trick.kind === 'air' || trick.kind === 'wall') && trick.airSeconds < RULES.air.minimumSeconds) return 0
    const base = baseValue(trick, trick.featureId ? this.swaps.get(trick.featureId) ?? 0 : 0)
    return trick.kind === 'air' && base < RULES.minimumAir ? 0 : base
  }

  private complete(r: Rider, trick: TrickRecord) {
    const { name, family, kind, featureId } = trick
    const t = r.time
    // Count powered jumps even when they fall below the scoring threshold.
    if ((kind === 'air' || kind === 'wall') && trick.airSeconds >= RULES.air.minimumSeconds) this.jumps++
    const base = this.base(trick)
    if (!base) return
    if ((kind === 'rail' || kind === 'box') && featureId) {
      this.slides++
      const count = (this.swaps.get(featureId) ?? 0) + trick.swaps
      this.swaps.set(featureId, Math.min(count, RULES.slide.swapCap))
      this.ride(t, featureId)
    }
    const quality = kind === 'air' || kind === 'wall' ? landing(r) : 'stomped'
    const count = this.repeats.get(family) ?? 0
    const stale = RULES.stale[Math.min(count, RULES.stale.length - 1)]
    const fresh =
      kind !== 'butter' && quality === 'stomped' && base >= RULES.stepBase && !this.families.has(family)
    // Only a landing that could step uses up the family. A heavy or small first try keeps the chance.
    if (fresh) this.families.add(family)
    this.repeats.set(family, count + 1)
    // A ground butter has no touchdown bonus.
    const points = Math.round(base * (kind === 'butter' ? 1 : RULES.quality[quality]) * stale)
    this.charge += points
    this.tricks++
    this.last = name + '  +' + points
    this.until = t + RULES.awardSeconds
    this.queue.push({ type: 'trick', t, name, family, kind, base, points, quality, stale, fresh })
    if (fresh) this.raise(t, 'trick')
  }

  private raise(t: number, reason: 'trick' | 'gate') {
    if (this.tier === LADDER.length - 1) return
    const from = this.combo
    this.tier++
    this.queue.push({ type: 'step', t, from, to: this.combo, tier: this.tier, reason })
  }

  private lose(t: number, reason: 'crash' | 'reset') {
    const charge = this.charge
    const multiplier = this.combo
    this.queue.push({ type: 'lost', t, charge, multiplier, amount: charge * multiplier, reason })
    if (reason === 'crash') this.falls++
    else this.resets++
    this.charge = this.tier = this.until = 0
    this.families.clear()
  }

  private ride(t: number, id: string) {
    if (!mainLine.has(id) || this.line.has(id)) return
    this.line.add(id)
    this.queue.push({ type: 'bonus', t, id: 'line', label: 'Line', points: RULES.line })
    if (this.line.size === mainLine.size) {
      this.queue.push({ type: 'bonus', t, id: 'full-line', label: 'Full line', points: RULES.fullLine })
    }
  }

  private gate(r: Rider, gate: number) {
    if (this.passed.has(gate)) return
    this.passed.add(gate)
    const t = r.time
    const speed = r.speed * 3.6
    const hot = speed >= RULES.hotSpeed
    if (hot) this.hot++
    const bonus = RULES.gate + (hot ? RULES.hotBonus : 0)
    this.queue.push({ type: 'gate', t, gate, of: gates, hot, speed, bonus })
    if (hot) this.raise(t, 'gate')
    this.bank(t, 'gate')
  }

  private bank(t: number, reason: 'gate' | 'finish') {
    if (!this.charge) return
    const charge = this.charge
    const multiplier = this.combo
    const amount = charge * multiplier
    const record = amount > this.bestBank
    if (record) {
      this.bestBank = amount
      this.bestMultiplier = multiplier
    }
    this.charge = 0
    this.banked += amount
    this.queue.push({ type: 'bank', t, charge, multiplier, amount, score: this.total, reason, record })
  }

  private finish(t: number) {
    this.finished = true
    this.live = null
    this.bank(t, 'finish')
    // Remove accumulation error at exact whole seconds on the fixed simulation clock.
    const seconds = Math.max(0, RULES.par - Math.ceil(Math.round(t / DT) * DT))
    const time = seconds * RULES.perSecondUnder
    const clean = !this.falls && !this.resets
    this.finishBonus = time + (clean ? RULES.clean : 0)
    const line = this.line.size + '/' + mainLine.size + (this.line.size === mainLine.size ? ' · full line' : '')
    const losses = [
      this.falls ? this.falls + (this.falls === 1 ? ' fall' : ' falls') : '',
      this.resets ? this.resets + (this.resets === 1 ? ' reset' : ' resets') : '',
    ].filter(Boolean).join(' · ')
    const rows: Summary['rows'] = [
      { id: 'tricks', label: 'Tricks banked', detail: '', points: this.banked, earned: this.banked > 0 },
      { id: 'gates', label: 'Gates', detail: this.passed.size + '/' + gates + ' · ' + this.hot + ' hot',
        points: this.gatePoints, earned: this.gatePoints > 0 },
      { id: 'line', label: 'Line', detail: line, points: this.linePoints, earned: this.linePoints > 0 },
      { id: 'time', label: 'Time', detail: seconds + ' s under par', points: time, earned: time > 0 },
      { id: 'clean', label: 'Clean run', detail: losses, points: clean ? RULES.clean : 0, earned: clean },
    ]
    const summary: Summary = {
      rows, total: this.total, rank: rankOf(this.total).id, time: t,
      bestBank: this.bestBank, bestMultiplier: this.bestMultiplier, topSpeed: Math.round(this.peak * 3.6),
      falls: this.falls, tricks: this.tricks,
    }
    this.queue.push({ type: 'finish', t, summary })
  }
}

export function clock(time: number) {
  const tenths = Math.floor(time * 10)
  return (
    Math.floor(tenths / 600) + ':' + String(Math.floor(tenths / 10) % 60).padStart(2, '0') + '.' + (tenths % 10)
  )
}
