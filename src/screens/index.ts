import { WORDS } from '../brand'
import { LADDER, nextRank, RANKS, rolled, tally, type Best, type Frame, type Summary } from '../feel'
import { clock } from '../score'
import { breathe, snowball, growTotal, punch, shake, slam, slideIn, stampMove } from './motion'

const format = new Intl.NumberFormat('en-US')
const write = (el: HTMLElement, value: string) => {
  if (el.textContent !== value) el.textContent = value
}
const opacity = (el: ElementCSSInlineStyle, value: string) => {
  if (el.style.opacity !== value) el.style.opacity = value
}
const transform = (el: ElementCSSInlineStyle, value: string) => {
  if (el.style.transform !== value) el.style.transform = value
}
const blink = (el: ElementCSSInlineStyle, now: number, enabled: boolean) =>
  opacity(el, enabled && now % 0.6 >= 0.3 ? '1' : '0')

function rankDisplay(parent: HTMLElement, name: HTMLElement) {
  const marks = parent.querySelectorAll<HTMLElement>('.piste > span')
  return (id?: Best['rank']) => {
    RANKS.forEach((rank, i) => opacity(marks[i], rank.id === id ? '1' : '0'))
    write(name, RANKS.find((rank) => rank.id === id)?.name ?? '')
  }
}

function counter(el: HTMLElement) {
  let previous: number | undefined
  return (age: number, roll: number, points: number) => {
    const value = rolled(0, points, age / roll)
    if (previous !== value) write(el, format.format(value))
    previous = value
  }
}

type Find = (selector: string) => HTMLElement

function titleScreen(at: Find, flash: HTMLElement) {
  const logo = at('.logo')
  const ball = logo.querySelector<SVGGElement>('.snowball')!
  const start = at('.cover .blink')
  const bestScore = at('.personal strong')
  const bestRank = rankDisplay(at('.personal'), at('.best-rank'))
  const intro = [logo, at('.facts'), at('.menu'), at('.personal')]
  let best: Best | null | undefined

  return ({ now, reduced, best: saved }: Frame) => {
    if (saved !== best) {
      best = saved
      write(bestScore, best ? format.format(best.total) : 'No run yet')
      bestRank(best?.rank)
    }
    const age = now - 0.25
    intro.forEach((el, i) => {
      const time = age - i * 0.06
      opacity(el, time < 0 ? '0' : '1')
      transform(el, el === logo && time >= 0.11 ? breathe(time, reduced) : slam(time, reduced))
    })
    transform(ball, snowball(age, reduced))
    blink(start, now, !reduced)
    opacity(flash, punch(age, reduced))
  }
}

function resultScreen(at: Find, flash: HTMLElement) {
  const results = at('.results')
  const heading = at('.results h2')
  const runTime = at('.results time')
  const bot = at('.bot-note')
  const rows = Array.from(results.querySelectorAll<HTMLElement>('.score-row'), (el) => ({
    el,
    label: el.querySelector('span')!,
    missed: el.querySelector('s')!,
    detail: el.querySelector('small')!,
    count: counter(el.querySelector('strong')!),
  }))
  const total = at('.score-total')
  const count = counter(at('.result-score'))
  const next = at('.next-rank')
  const stats = at('.stats')
  const banks = stats.querySelectorAll('strong')
  const [speed, falls] = stats.querySelectorAll('b')
  const stamp = at('.stamp')
  const wash = at('.rank-wash')
  const setRank = rankDisplay(stamp, at('.stamp strong'))
  const record = at('.record')
  const restart = at('.results .primary')
  const light = at('.results .blink')
  let current: Summary | undefined
  let schedule: ReturnType<typeof tally>
  let settled = false

  function prepare(summary: Summary, demo: boolean) {
    current = summary
    schedule = tally(summary)
    settled = false
    write(runTime, clock(summary.time))
    write(bot, demo ? ' · Bot run · No record' : '')
    rows.forEach((slot, i) => {
      const row = summary.rows[i]
      write(slot.label, row.earned ? row.label : '')
      write(slot.missed, row.earned ? '' : row.label)
      write(slot.detail, row.detail)
    })
    const target = nextRank(summary.total)
    write(next, target ? `${format.format(target.points)} to ${target.rank.name}` : 'Top rank')
    const multiplier = summary.bestMultiplier || 1
    banks.forEach((bank, i) => {
      write(bank, LADDER[i] === multiplier ? `${format.format(summary.bestBank)} at ×${multiplier}` : '')
    })
    write(speed, Math.round(summary.topSpeed) + ' km/h')
    write(falls, String(summary.falls))
    setRank(summary.rank)
  }

  return (f: Frame, summary: Summary, finishedAt: number) => {
    if (summary !== current) prepare(summary, f.demo)
    const { now, reduced } = f
    const time = f.skipped ? schedule.end : now - finishedAt
    const age = time - schedule.stamp
    blink(light, now, !reduced && age >= 0.08)
    if (settled) return
    transform(heading, slam(time, reduced))
    summary.rows.forEach((row, i) => {
      const slot = rows[i]
      const elapsed = time - schedule.rows[i].at
      opacity(slot.el, elapsed < 0 ? '0' : row.earned ? '1' : '0.87')
      transform(slot.el, slideIn(elapsed, reduced))
      slot.count(elapsed, schedule.rows[i].roll, row.points)
    })

    const roll = time - schedule.total.at
    const impact = roll - schedule.total.roll
    opacity(total, roll < 0 ? '0' : '1')
    transform(total, growTotal(impact, reduced))
    count(roll, schedule.total.roll, summary.total)
    opacity(next, impact < 0 ? '0' : '1')
    opacity(stats, roll < 0 ? '0' : '1')
    opacity(stamp, age < 0 ? '0' : '1')
    transform(stamp, stampMove(age, reduced))
    opacity(wash, !reduced && age >= 0 && age < 0.61 ? '1' : '0')
    transform(results, shake(impact, reduced) || shake(age, reduced))
    opacity(flash, punch(age, reduced))
    opacity(restart, age < 0.08 ? '0.56' : '1')
    const newBest = f.newBest && !f.demo && time >= schedule.best
    write(record, newBest ? WORDS.newBest : '')
    transform(record, newBest ? slam(time - schedule.best, reduced) : '')
    settled = time >= schedule.end
  }
}

/** Title, controls, pause and results. The game owns visibility, input and focus. */
export function createScreens(root: HTMLElement) {
  const at: Find = (selector) => root.querySelector<HTMLElement>(selector)!
  const flash = at('.screen-punch')
  const title = titleScreen(at, flash)
  const result = resultScreen(at, flash)
  const [score, multiplier] = at('.paused-score').querySelectorAll('strong')
  return {
    frame(f: Frame) {
      if (f.phase === 'title') title(f)
      if (f.phase === 'paused') {
        write(score, f.prior === 'ski' ? format.format(f.view.score) : '')
        write(multiplier, f.prior === 'ski' ? '×' + f.view.multiplier : '')
      }
      if (f.phase === 'finish' && f.summary && f.finishedAt !== null) result(f, f.summary, f.finishedAt)
    },
    dispose() {
      // No timers or listeners. The Effect UI mount owns the nodes.
    },
  }
}
