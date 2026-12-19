import { recipe, type Cut } from './catalog'
import { label, type Profile } from './profile'

// A virtual list keeps a full pack out of the HUD's normal layout pass.
export function clipCheck(root: HTMLElement, cuts: Cut[]) {
  const find = (selector: string) => root.querySelector<HTMLElement>(selector)!
  const panel = find('.clip-check')
  const list = find('.clip-list')
  const opener = root.querySelector<HTMLButtonElement>('[data-pad="clips"]')
  if (opener) opener.disabled = !cuts.length
  let index = 0
  let active = false
  let angle = 0
  let profile: Profile, standard: boolean, pad: boolean
  function paint() {
    if (!active) return
    const cut = cuts[index]
    find('.clip-number').textContent = index + 1 + ' / ' + cuts.length + '   ·   ' + cut.lock
    find('.clip-name').textContent = cut.name
    find('.clip-pad').textContent = profile.preset + '   /   ' + recipe(cut, profile, standard)
    find('.clip-keys').textContent = 'Keys   /   ' + recipe(cut)
    const first = Math.max(0, Math.min(index - 4, cuts.length - list.children.length))
    Array.from(list.children).forEach((item, i) => {
      const n = first + i
      item.textContent = cuts[n] ? String(n + 1).padStart(3, '0') + '    ' + cuts[n].name : ''
      item.setAttribute('aria-current', String(n === index))
      item.setAttribute('data-pad', 'cut-' + n)
    })
    find('.clip-nav').textContent =
      '↑ ↓ Clip    ·    ← → Skip 10    ·    ' +
      (pad ? label(profile.map[0], standard) : 'Enter') +
      ' Camera    ·    ' +
      (pad ? label(profile.map[1], standard) : 'Esc') +
      ' Exit'
  }
  function choose(delta: number) {
    index = (index + delta + cuts.length) % cuts.length
    paint()
  }
  function camera() {
    angle = (angle + 1) % 4
  }
  return {
    get active() {
      return active
    },
    get cut() {
      return active ? cuts[index] : undefined
    },
    get angle() {
      return angle
    },
    update(p: Profile, isStandard: boolean, isPad: boolean) {
      profile = p
      standard = isStandard
      pad = isPad
      paint()
    },
    open() {
      if (!opener || !cuts.length) return
      active = true
      find('.controls').dataset.screen = 'clips'
      panel.focus({ preventScroll: true })
      find('.controls').scrollTop = 0
      paint()
    },
    close() {
      active = false
      find('.controls').dataset.screen = 'help'
      opener?.focus({ preventScroll: true })
    },
    command(cmd: string) {
      if (cmd.startsWith('cut-')) choose(Number(cmd.slice(4)) - index)
      if (cmd === 'camera') camera()
    },
    navigate(direction: number, confirm: boolean) {
      if (direction) choose(direction)
      if (confirm) camera()
    },
    key(code: string) {
      if (code === 'Enter' || code === 'Space') camera()
      else if (code === 'ArrowDown') choose(1)
      else if (code === 'ArrowUp') choose(-1)
      else if (code === 'ArrowLeft' || code === 'PageUp') choose(-10)
      else if (code === 'ArrowRight' || code === 'PageDown') choose(10)
      else if (code === 'Home') choose(-index)
      else if (code === 'End') choose(cuts.length - 1 - index)
      else return false
      return true
    },
  }
}
