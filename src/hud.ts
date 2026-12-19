import type { Run } from './run'
import { clock, RULES } from './score'
import { BANK, LOSS, type Frame } from './feel'
import { graph } from './motion/graph'
import raw from './data/graph.json'
import { WORDS } from './brand'
import { elements, opacity, points, state, write, type Nodes } from './hud/elements'
import { createBanners } from './hud/banner'
import { tierEffects, multiplier, shatter } from './hud/cluster'
import { clamp, Counter, slam, type Cue } from './hud/motion'

export function describe(run: Run) {
  const {
    rider: r,
    motion: { layers },
  } = run
  if (r.support === 'fallen') return run.demo ? 'Fallen' : 'Down  ·  F to get up'
  if (r.speed < 0.05 && r.support === 'snow') return 'Stopped'
  if (run.tricks.current) return run.tricks.current
  const pose = layers.interrupt ?? layers.body
  const trick = layers.rotation?.name
  return [trick || pose?.name, layers.hands?.name].filter(Boolean).join('  ·  ')
}

type Perf = { fps: number; calls: number; triangles: number }

function inspect(debug: HTMLElement, clips: ReadonlySet<string>, run: Run, { fps, calls, triangles }: Perf) {
  const { motion: m, rider: r } = run
  const real = [...clips].filter((id) => m.ids.has(id))
  const lines = [
    raw.version +
      '   ' +
      (fps > 0 ? Math.round(fps) + ' fps' : 'fixed capture') +
      '   ' +
      calls +
      ' draws   ' +
      Math.round(triangles / 1000) +
      'k triangles',
    'support    ' +
      (raw.schema === 2 ? 'on_' + (r.support === 'fallen' ? 'down' : r.support) : r.support) +
      '  ' +
      (r.feature?.id ?? ''),
    'stance     ' + (r.switch ? 'switch' : 'forward') + '  /  ' + (r.lead > 0 ? 'left' : 'right') + ' lead',
    ...(['body', 'rotation', 'hands', 'overlay', 'interrupt'] as const).map((key) => {
      const pose = m.layers[key]
      return key.padEnd(11) + (pose ? pose.id + '  ' + (clips.has(pose.id) ? 'clip' : 'procedural') : '·')
    }),
    '',
    graph.rules + ' rules   ' + graph.pairs + ' pairs',
    'Clips   ' + real.length + '/' + m.ids.size + '   ' + real.join(', '),
    '',
    'Recent transitions',
    ...m.history
      .slice(-10)
      .reverse()
      .map((h) => h.rule + '  ' + h.from + ' → ' + h.to + '   / ' + h.trigger),
  ]
  write(debug, lines.join('\n'))
}

const tick = (left: number, reduced: boolean) => !reduced && left <= 0 && left > -0.08 ? 'scale(1.06)' : ''

function race(el: Nodes, f: Frame, detonating: boolean, last: { tenth: number; gate: number; distance: number }) {
  const { now, rider, view } = f
  const speed = 3.6 * rider.speed
  const kmh = Math.floor(speed)
  state(el.speed, 'hot', speed >= RULES.hotSpeed ? 'yes' : '')
  write(el.velocity, String(kmh))
  el.bar.style.transform = `scaleX(${clamp(speed / 100)})`
  const tenth = Math.floor(rider.time * 10)
  if (last.tenth !== tenth) {
    last.tenth = tenth
    write(el.clock, clock(rider.time))
  }
  opacity(el.bot, Number(f.demo))
  const distance = Math.ceil(view.toGate)
  if (view.gate !== last.gate || distance !== last.distance) {
    last.gate = view.gate
    last.distance = distance
    write(el.gate, view.gate > view.gates ? 'Finish' : `Gate ${view.gate}/${view.gates} · ${distance} m`)
  }
  const remaining = detonating ? 0 : clamp(1 - view.leg)
  el.burning.style.transform = `scaleX(${remaining})`
  el.tip.style.transform = `translateX(${100 * remaining}%)`
  const near = view.toGate < 60 && view.charge > 0
  const pulse = Math.sin(now * (near ? 53 : 19))
  el.marker.style.transform = f.reduced ? '' : `scale(${(near ? 1.3 : 1) + pulse * 0.18}) rotate(${now * 180}deg)`
  opacity(el.balance, Number(Boolean(rider.feature)))
  if (rider.feature) el.needle.style.transform = `translateX(${rider.balance * 48}%)`
}

function showTrick(el: Nodes, f: Frame, trick: Cue<'trick'> | undefined, age: number, peak: number) {
  const landed = trick && age < (f.view.live ? 0.35 : 1.1) ? trick : undefined
  const active = landed ?? f.view.live
  opacity(el.trick, Number(Boolean(active)))
  if (!active) return peak
  const portrait = window.innerWidth <= window.innerHeight
  // Stack a spin over its grab, keeping the points next to the grab.
  const split = portrait ? -1 : active.name.lastIndexOf(' · ')
  const move = split < 0 ? '' : active.name.slice(0, split)
  const name = split < 0 ? active.name : active.name.slice(split + 3)
  const award = '+' + points(active.points)
  const changed = el.name.textContent !== name || el.rotation.textContent !== move
  const digitsChanged = el.points.textContent?.length !== award.length
  if (changed) el.line.setAttribute('aria-label', active.name)
  write(el.rotation, move)
  write(el.name, name)
  write(el.points, award)
  write(el.quality, landed ? WORDS[landed.quality] : '')
  const variety = landed?.fresh ? (f.view.tier === 7 ? 'Max' : WORDS.fresh) : ''
  write(el.fresh, landed && landed.stale < 1
    ? `${WORDS.repeat} ${Math.round(landed.stale * 100)}%`
    : variety)
  state(el.trick, 'quality', landed?.quality ?? 'live')
  const still = !landed || f.reduced || landed.stale < 1
  // Reserve horizontal room for the outline. Let the landing punch
  // expand vertically even when a long name fills the available width.
  if (changed || digitsChanged || (age === 0 && landed)) {
    peak = Math.min(1.6, window.innerWidth * (portrait ? 0.86 : 0.285) / el.trick.offsetWidth)
  }
  const pop = slam(age, still, 1.6)
  const scale = Math.min(1, peak)
  const yScale = portrait ? Math.min(peak, pop) : Math.min(1.2, scale * pop)
  el.trick.style.transform = `translateX(-50%) scale(${Math.min(peak, pop)}, ${yScale})`
  const fly = landed && !f.reduced ? clamp((age - 0.33) / 0.32) : 0
  opacity(el.points, fly === 1 ? 0 : 1)
  // Fly from the last word toward the charge counter.
  const x = -fly * 0.15 * window.innerWidth / scale
  const y = window.innerHeight * (0.1 * fly ** 2 - 0.025 * Math.sin(fly * Math.PI))
  el.points.style.transform = fly ? `translate(${x}px, ${y}px) scale(${1 - 0.7 * fly})` : ''
  return peak
}

/** A pure reader of the frame. Run feeds only the graph inspector. */
export function createHud(root: HTMLElement, clips: ReadonlySet<string>) {
  const section = root.querySelector<HTMLElement>('section.hud')!
  const debug = root.querySelector<HTMLElement>('pre.debug')!
  const el = elements(section)
  const score = new Counter()
  const charge = new Counter()
  const lastRace = { tenth: -1, gate: -1, distance: -1 }
  let rider: Frame['rider'] | undefined
  let trick: Cue<'trick'> | undefined
  let landedAt = -Infinity
  let steppedAt = -Infinity
  let trickPeak = 1
  const banners = createBanners(el)
  let held: Cue<'bank' | 'lost'> | undefined
  let bankedAt = -Infinity
  let lostAt = -Infinity

  return {
    frame(f: Frame, run: Run, perf: Perf) {
      if (!debug.hidden) inspect(debug, clips, run, perf)
      const { now, view, events, reduced } = f
      const reset = rider !== f.rider || (events.length > 0 && events.some(e => e.type === 'start'))
      if (reset) {
        rider = f.rider
        trick = undefined
        steppedAt = bankedAt = lostAt = -Infinity
        held = undefined
        banners.reset()
      }
      for (const e of events) {
        if (e.type === 'trick') {
          trick = e
          landedAt = now
          lostAt = bankedAt = -Infinity
        } else if (e.type === 'step') {
          steppedAt = now
        } else if (e.type === 'bank' && e.amount > 0) {
          trick = undefined
          held = e
          bankedAt = now
        } else if (e.type === 'lost') {
          trick = undefined
          steppedAt = bankedAt = -Infinity
          held = e
          lostAt = now
        }
      }
      tierEffects(el, f)
      const bankAge = now - bankedAt
      const lossAge = now - lostAt
      const lost = lossAge < LOSS.freeze + LOSS.shatter
      const hold = lost || bankAge < BANK.hold ? held : undefined
      const amount = charge.read(view.charge, now, reset || bankAge === 0 || lossAge === 0)
      const show = hold || view.charge > 0 || view.tier > 0
      opacity(el.pack, Number(Boolean(show)))
      shatter(el, lossAge, reduced, held?.type === 'lost' && held.amount === 0)
      if (show) {
        const mode = lost ? 'lost' : hold ? 'bank' : view.charge === 0 ? 'badge' : 'open'
        state(el.pack, 'mode', mode)
        el.writeCharge(hold?.charge ?? amount)
        el.charge.style.transform = tick(charge.remaining(now), reduced || Boolean(hold))
        el.writeRisk(hold?.amount ?? (amount === view.charge ? view.atRisk : amount * view.multiplier))
        multiplier(el, f, hold?.multiplier ?? view.multiplier, now - steppedAt, bankAge)
      } else {
        el.cluster.style.transform = ''
      }
      if (hold) opacity(el.trick, 0)
      else trickPeak = showTrick(el, f, trick, now - landedAt, trickPeak)

      race(el, f, bankAge < BANK.hold, lastRace)
      el.writeScore(score.read(view.score, now, reset, bankAge === 0))
      const left = score.remaining(now)
      state(el.score, 'rolling', left > 0 && (reduced || bankAge >= BANK.hold) ? 'yes' : '')
      const snap = left <= 0 && left + f.dt > 0
      el.score.style.transform = snap && !reduced ? 'scale(1.12)' : ''
      banners.frame(f)
    },
    dispose() {
      section.replaceChildren()
    },
  }
}
