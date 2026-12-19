import { BANK, LOSS, type Frame } from '../feel'
import { opacity, state, write, type Nodes } from './elements'
import { clamp, jitter, shake, slam } from './motion'

const flicker = [0.9, 0.74, 1, 0.83, 0.94, 0.81, 0.99]
export function tierEffects(el: Nodes, { view, now, reduced }: Frame) {
  const tier = view.tier
  if (el.section.dataset.tier !== String(tier)) {
    state(el.section, 'tier', String(tier))
    el.pips.forEach((pip, i) => state(pip, 'filled', i <= tier ? 'yes' : ''))
  }
  if (tier < 3) return
  const fire = reduced ? 1 : flicker[Math.floor(now * 16) % flicker.length]
  opacity(el.embers, fire)
  if (tier === 7) {
    el.fire.style.transform = `scaleY(${0.55 + 0.45 * fire})`
    el.streak.style.transform = `translateX(${reduced ? 0 : (now % 1) * 50 - 25}%)`
    // Move the mask across the stationary gradient without repainting the text.
    const sweep = reduced ? 0 : (now % 1) * 260 - 125
    el.sweep.style.transform = `translateX(${sweep}%)`
    el.heat.style.transform = `translateX(${-sweep}%)`
  }
}

export function multiplier(el: Nodes, f: Frame, factor: number, stepAge: number, bankAge: number) {
  const { now, reduced, view: { tier } } = f
  const number = String(factor)
  write(el.factors[0], number[0])
  write(el.factors[1], number[1] ?? '')
  const hold = bankAge < BANK.hold
  const kick = shake(stepAge, tier, reduced)
  el.cluster.style.transform = reduced ? '' : hold ? jitter(now, 5) : kick || (tier === 6 ? jitter(now, 2) : '')
  const pulse = reduced || tier !== 7 ? 1 : 1 + 0.085 * (1 - (now % 0.5) * 2) ** 4
  state(el.multiplier, 'step', stepAge < 0.45 ? 'yes' : '')
  // A compact badge can punch further without covering the charge or total.
  const peak = el.pack.dataset.mode === 'badge' ? 1.65 : tier === 7 ? 1.12 : 1.44
  const scale = slam(stepAge, reduced, peak) * pulse
  el.multiplier.style.transform = scale === 1 ? 'rotate(-4deg) scale(1)' : `rotate(-4deg) scale(${scale})`
}

/** Break up the existing digit cells. The order and paths repeat exactly on capture. */
export function shatter(el: Nodes, age: number, reduced: boolean, empty = false) {
  const progress = reduced ? 0 : clamp((age - LOSS.freeze) / LOSS.shatter)
  const falling = progress > 0 && progress < 1
  if (!falling && el.pack.dataset.falling !== 'yes') return
  state(el.pack, 'falling', falling ? 'yes' : '')
  el.pieces.forEach((cell, i) => {
    if (!falling) {
      cell.style.transform = cell.style.opacity = ''
      return
    }
    if (!cell.textContent) return
    // With no charge lost, only the multiplier breaks. Stray zeros read as noise.
    if (empty && cell.textContent === '0') {
      cell.style.opacity = '0'
      return
    }
    const x = ((i * 7) % 13 - 6) * progress
    const y = 17 * progress ** 2 - (i * 5 % 9) * progress
    cell.style.transform = `translate(calc(var(--game-u) * ${x}), calc(var(--game-u) * ${y})) rotate(${x * 26}deg)`
  })
}
