import { tierWord, WORDS } from '../brand'
import { BANK, type Frame } from '../feel'
import { RULES } from '../score'
import { opacity, points, state, write, type Nodes } from './elements'
import { banner, bankScale, clamp, jitter, slam, type Banner, type Cue } from './motion'

function announce(el: Nodes, event: Banner, frame: Frame) {
  let call: string
  let value = ''
  let hot = ''
  let duration = 0.7
  let small = false
  const gate = frame.events.findLast(e => e.type === 'gate')
  if (gate?.hot && (event.type === 'bank' || event.type === 'gate')) {
    const step = frame.events.findLast((e): e is Cue<'step'> => e.type === 'step' && e.reason === 'gate')
    hot = `${WORDS.hotGate} +${RULES.hotBonus}${step ? ' · ×' + step.from + ' → ×' + step.to : ''}`
  }
  switch (event.type) {
    case 'start':
      call = WORDS.start
      duration = 0.9
      break
    case 'bank':
      call = event.amount >= 20000 ? WORDS.bigBank : WORDS.bank
      value = '+' + points(event.amount)
      duration = BANK.banner
      break
    case 'gate':
      small = true
      call = `Gate ${event.gate}/${event.of} +${points(event.bonus)}`
      break
    case 'lost':
      call = WORDS.lost
      if (event.amount) value = `${points(event.amount)} ${WORDS.lostTag}`
      if (event.multiplier > 1) hot = `×${event.multiplier} → ×1`
      duration = 1
      break
    case 'step':
      call = tierWord(event.tier)
      duration = 0.6
      break
  }
  write(el.call, call)
  write(el.value, value)
  write(el.hot, hot)
  state(el.banner, 'event', event.type)
  state(el.banner, 'size', small ? 'small' : call.length >= 9 ? 'wide' : 'large')

  // Measure once on entry. The extra margin covers the italic stroke, tilt and kick.
  const width = el.banner.offsetWidth
  const height = el.banner.offsetHeight
  const portrait = window.innerWidth <= window.innerHeight
  // The longer big-bank word needs the full left column at chase distance.
  const limit = window.innerWidth * (portrait ? 0.38 : call === WORDS.bigBank ? 0.305 : 0.29)
  const peak = Math.min(2.2, limit / width, window.innerHeight * (portrait ? 0.28 : 0.38) / height)
  // Preserve a difference between 20k and 50k even on a width-limited phone.
  const scale = event.type === 'bank'
    ? Math.min(peak, peak * (0.58 + 0.42 * bankScale(event.amount) / bankScale(50000)))
    : Math.min(peak, 1)
  el.banner.style.transform = `translateX(-50%) scale(${scale})`
  const flight = { from: 0, x: 0, y: 0 }
  if (event.type === 'bank') {
    const peakBox = el.peak.getBoundingClientRect()
    const amountY = el.banner.offsetTop + (el.value.offsetTop + el.value.offsetHeight / 2) * scale
    // On narrow screens the charge sits directly below the skis.
    // Start inside the burst there so the payout never crosses the rider.
    flight.from = portrait ? el.value.offsetHeight * 0.45 : (el.pack.getBoundingClientRect().top - amountY) / scale
    flight.x = (peakBox.left + peakBox.width / 2 - el.banner.offsetLeft) / scale
    flight.y = (peakBox.top + peakBox.height / 2 - amountY) / scale
  }
  return { event, duration, peak: peak / scale, small, flight }
}

function payout(el: Nodes, age: number, { flight }: ReturnType<typeof announce>) {
  opacity(el.value, 1)
  const enter = age - BANK.hold
  const fly = clamp((age - (BANK.banner - 0.27)) / 0.27) ** 2
  const x = flight.x * fly
  const y = flight.from * (1 - clamp(enter / 0.12)) ** 3 + flight.y * Math.sqrt(fly)
  const scale = slam(enter, false, 1.28) * (1 - 0.78 * fly)
  el.value.style.transform = `translate(${x}px, ${y}px) scale(${scale})`
}

export function createBanners(el: Nodes) {
  let active: ReturnType<typeof announce> | undefined
  let queued: Cue<'step'> | undefined
  let at = 0
  return {
    reset() {
      active = queued = undefined
    },
    frame(f: Frame) {
      const { now, reduced, events } = f
      const cue = banner(events)
      if (cue) {
        const step = events.findLast(e => e.type === 'step')
        if (active?.event.type === 'bank' && now - at < BANK.banner && cue.type === 'step') {
          queued = cue
        } else {
          queued = (cue.type === 'bank' || cue.type === 'gate') && step && tierWord(step.tier) ? step : undefined
          active = announce(el, cue, f)
          at = now
        }
      }
      if (active && now - at + 1e-8 >= active.duration) {
        at += active.duration
        active = queued ? announce(el, queued, f) : undefined
        queued = undefined
      }
      opacity(el.banner, Number(Boolean(active)))
      const age = Math.max(0, now - at)
      const bank = active?.event.type === 'bank'
      const punch = !active || active.small || reduced ? 0 : bank ? clamp(1 - age / 0.22) : age < 2 / 60 ? 0.55 : 0
      opacity(el.punch, punch)
      opacity(el.flash, Number(bank && !reduced && age < BANK.hold))
      const bursting = bank && !reduced && age < 0.29
      opacity(el.burst, Number(bursting))
      if (bursting) {
        const progress = clamp(age / 0.29)
        el.burst.style.transform = `scale(${1.35 - progress * 0.55}) rotate(${progress * 50}deg)`
      }
      if (!active) return
      const { event, duration, peak, small } = active
      const rest = 1 - clamp(age / duration)
      const kick = !small && !reduced ? jitter(age, (bank ? 7 : 5) * rest ** 2) : ''
      const tilt = small ? 0 : event.type === 'lost' ? 5 : -4
      const pop = slam(age, reduced || small, 1.45)
      el.call.style.transform = `${kick} rotate(${tilt}deg) scale(${Math.min(peak, pop)}, ${pop})`
      const angle = reduced ? 0 : Math.floor(age * 24) * 7
      const depth = bank ? 0.56 : 0.36
      el.rays.style.transform = `translate(-50%, -50%) scaleY(${depth})`
      el.rays.style.setProperty('--burst-angle', angle + 'deg')
      if (bank && !reduced && age >= BANK.hold) payout(el, age, active)
      else {
        el.value.style.transform = ''
        opacity(el.value, Number(!bank || age >= BANK.hold))
      }
    },
  }
}
