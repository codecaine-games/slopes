import { brand } from '../brand'
import { BANK, LOSS, tally, type Frame, type RankId, type UiEvent } from '../feel'

export type Voice = 'drop-in' | 'stomped' | 'steep' | 'vertical' | 'kaboom' | 'hot-gate' |
  'yard-sale' | 'new-best' | `rank-${RankId}` | typeof brand.voice

export type Cue =
  | { kind: 'start' | 'knock' | 'latch' | 'snap' | 'lost' | 'scatter' | 'bonus' | 'stamp' | 'best' | UiEvent['type'] }
  | { kind: 'title' | 'end-title' | 'total-hit' }
  | { kind: 'riser'; duration: number }
  | { kind: 'pop' | 'chime'; variation: number }
  | { kind: 'step'; tier: number }
  | { kind: 'pulse'; tier: number; beat: number; energy: number }
  | { kind: 'fuse'; level: number }
  | { kind: 'gate'; hot: boolean }
  | { kind: 'bank'; amount: number }
  | { kind: 'roll'; track: 'charge' | 'cash' | 'row' | 'total'; duration: number; row?: number }
  | { kind: 'hit'; row: number }
  | { kind: 'voice'; id: Voice }

export type TimedCue = { at: number; cue: Cue }
export const initial = {
  now: -1, nextTitle: -1, lastEvent: 0, landings: 0, stomps: 0, hot: false,
  tier: 0, fuse: 0, holdUntil: 0, skipped: false, shift: 0,
}

export function priority(id: Voice) {
  if (id.startsWith('rank-') || id === 'new-best') return 7
  if (id === brand.voice) return 6
  if (id === 'yard-sale') return 5
  if (id === 'kaboom') return 4
  if (id === 'steep' || id === 'vertical') return 3
  if (id === 'hot-gate') return 2
  return id === 'drop-in' ? 1 : 0
}

/** The pulse grid is sixteenths at 150 BPM. A roll is one cue with a fixed 24 Hz clock. */
export const pulseInterval = 0.1
export const titleInterval = 0.96
export const ticksPerSecond = 24
export const stepSpacing = 0.034
export const stepTicks = (tier: number) => Math.min(5, tier)

/** Cross each boundary once, even when a capture advances several frames in one draw. */
export function cues(f: Frame, prev: Readonly<typeof initial>) {
  const { now, view } = f
  const state = { ...prev, now }
  const out: TimedCue[] = []
  function emit(cue: Cue, at = now) {
    if (!f.muted) out.push({ at, cue })
  }
  let winner: Voice | undefined
  function call(id: Voice) {
    if (!winner || priority(id) > priority(winner)) winner = id
  }
  // Start on the first advancing title frame. The initial layout draw
  // has no elapsed time, and the live context may still be locked.
  if (f.phase === 'title' && now > 0 && !f.muted && !f.ui.some(u => u.type === 'confirm')) {
    if (state.nextTitle < 0) state.nextTitle = now
    while (state.nextTitle <= now) {
      emit({ kind: 'title' }, state.nextTitle)
      state.nextTitle += titleInterval
    }
  } else if (prev.nextTitle >= 0) {
    emit({ kind: 'end-title' })
    state.nextTitle = -1
  }
  // Gate, step and bank can arrive together. Keep the hold clear of
  // the gate tones and the pulse, without touching the wind or contacts.
  const banking = f.events.some(e => e.type === 'bank')
  const release = banking ? now + BANK.hold : now
  if (banking) {
    state.holdUntil = release
    emit({ kind: 'latch' })
  }
  for (const u of f.ui) emit({ kind: u.type })
  for (const e of f.events) {
    state.lastEvent = now
    switch (e.type) {
      case 'start':
        state.landings = state.stomps = 0
        state.hot = false
        emit({ kind: 'start' })
        call('drop-in')
        break
      case 'trick': {
        const variation = state.landings++ % 3
        emit({ kind: 'pop', variation })
        if (e.quality === 'stomped') {
          emit({ kind: 'chime', variation })
          if (++state.stomps % 3 === 0) call('stomped')
        } else emit({ kind: 'knock' })
        emit({ kind: 'roll', track: 'charge', duration: 0.4 })
        break
      }
      case 'step':
        emit({ kind: 'step', tier: e.tier }, release + (e.reason === 'gate' ? 0.14 : 0.055))
        if (e.tier === 3) call('steep')
        if (e.tier === 6) call('vertical')
        if (e.tier === 7) call(brand.voice)
        break
      case 'gate':
        emit({ kind: 'gate', hot: e.hot }, release)
        if (e.hot && !state.hot) call('hot-gate')
        state.hot ||= e.hot
        break
      case 'bank':
        emit({ kind: 'bank', amount: e.amount }, release)
        emit({ kind: 'roll', track: 'cash', duration: BANK.roll }, release)
        emit({ kind: 'snap' }, release + BANK.roll)
        if (e.amount >= 20000) call('kaboom')
        break
      case 'lost':
        emit({ kind: 'lost' })
        emit({ kind: 'scatter' }, now + LOSS.freeze)
        if (e.amount > 0 || e.multiplier >= 3) call('yard-sale')
        break
      case 'bonus':
        emit({ kind: 'bonus' })
        break
    }
  }
  if (winner) emit({ kind: 'voice', id: winner }, winner === 'yard-sale' ? now + LOSS.voice : release)

  const riding = f.phase === 'ski' && !f.muted
  state.tier = riding ? view.tier : 0
  state.fuse = riding && now >= state.holdUntil && view.charge > 0 && view.toGate < 60 ? Math.min(1, 1 - view.toGate / 60) : 0
  if (state.fuse !== prev.fuse) emit({ kind: 'fuse', level: state.fuse })
  if (!state.tier && prev.tier) emit({ kind: 'pulse', tier: 0, beat: 0, energy: 0 })
  if (state.tier) {
    const last = Math.floor((now + 1e-9) / pulseInterval)
    const first = prev.tier ? Math.floor((prev.now + 1e-9) / pulseInterval) + 1 : Math.ceil((now - 1e-9) / pulseInterval)
    for (let beat = first; beat <= last; beat++) {
      const at = beat * pulseInterval
      if (at < state.holdUntil) continue
      // One beat to settle to a lone kick. A charged approach rebuilds
      // the groove over the first half of the final 60 metres.
      const decay = 1 - (at - state.lastEvent - 4) / (4 * pulseInterval)
      const energy = state.tier === 7 ? 1 : Math.min(1, Math.max(decay, 2 * state.fuse))
      emit({ kind: 'pulse', tier: state.tier, beat, energy }, at)
    }
  }

  if (f.phase === 'finish' && f.summary && f.finishedAt !== null) {
    const times = tally(f.summary)
    const elapsed = now - f.finishedAt
    const skip = (f.skipped || f.ui.some(u => u.type === 'skip')) && !prev.skipped
    if (skip) {
      if (!f.ui.some(u => u.type === 'skip')) emit({ kind: 'skip' })
      state.skipped = true
      state.shift = Math.max(0, times.stamp - elapsed)
    }
    const origin = f.finishedAt - state.shift
    const crossed = (time: number) => origin + time > prev.now && origin + time <= now
    if (!state.skipped) {
      for (const [row, slot] of [...times.rows, times.total].entries()) {
        const track = slot === times.total ? 'total' : 'row'
        if (crossed(slot.at)) emit({ kind: 'roll', track, duration: slot.roll, row }, origin + slot.at)
        if (crossed(slot.at + slot.roll)) emit({ kind: 'hit', row }, origin + slot.at + slot.roll)
      }
      const settled = times.total.at + times.total.roll
      if (crossed(settled)) emit({ kind: 'total-hit' }, origin + settled)
      const rise = Math.max(settled, times.stamp - 0.45)
      if (rise < times.stamp && crossed(rise)) {
        emit({ kind: 'riser', duration: times.stamp - rise }, origin + rise)
      }
    }
    if ((skip && state.shift > 0) || (!prev.skipped && crossed(times.stamp))) {
      const at = skip ? now : origin + times.stamp
      emit({ kind: 'stamp' }, at)
      emit({ kind: 'voice', id: `rank-${f.summary.rank}` }, at)
    }
    if (f.newBest && crossed(times.best)) {
      emit({ kind: 'best' }, origin + times.best)
      // The rank reads for up to 1.43 s. Let the fanfare answer first,
      // then call the record on its final note so neither word is cut off.
      emit({ kind: 'voice', id: 'new-best' }, origin + times.best + 1.04)
    }
  }
  return { state, out }
}
