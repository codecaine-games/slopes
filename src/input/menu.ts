import { skiModifier } from './moves'
import { clipCheck } from './check'
import type { Cut } from './catalog'
import {
  bindSlot,
  defaults,
  forwardLabel,
  label,
  learn,
  names,
  presets,
  saveProfile,
  slots,
  type Profile,
  type Raw,
} from './profile'
import type { Support } from '../contracts'
import type { Phase } from '../feel'
import { COURSE } from '../brand'
import { createMapMenu } from '../screens/maps'
import { lessonKeys } from './lesson'
import { glyph } from './glyphs'

export const help = {
  Ride: [
    ['Carve / balance', 'A · D or ← →'],
    ['Speed / brake', 'W · S or ↑ ↓'],
    ['Skid / pivot', 'Shift · X'],
    ['Charge → release', 'Space'],
    ['Nose / tail press', 'I · K'],
    ['Skate / sideslip', 'G / G + steer'],
    ['Pole push / shuffle', 'T / N'],
    ['Wedge / edge change', 'S + Shift / Reverse turn'],
    ['Start stance', 'Hold S at gate'],
  ],
  Air: [
    ['Spin', 'Q · E or steer'],
    ['Flip / roll', 'Y · H / Z · V'],
    ['Safety / Mute', 'J · L'],
    ['Tail / Critical', 'U · O'],
    ['Tweak a grab', 'A · D'],
    ['Japan / Blunt / Nose / Stalefish', '1 · 2 · 3 · 9'],
    ['Layout / Shifty', '4 · 5'],
    ['Flail / Pitch / Spread', '6 · 7 · 8'],
    ['Iron / Screamin’ cross', 'Shift + 1 / 2'],
    ['Nose / tail tap', 'Shift + 3 / 4'],
    ['Backscratcher', 'Shift + 5'],
  ],
  Rails: [
    ['Slide', 'Land on a rail'],
    ['Swap lead', 'X'],
    ['Hop swap', 'Hold Space + tap X'],
    ['Back swap / hop off', 'G / Steer + jump'],
    ['Get up / checkpoint', 'F or Space · R'],
    ['Sit / roll after fall', 'Hold G / steer + release'],
  ],
  System: [
    ['Change view', 'C'],
    ['Sound', 'M'],
    ['Pause / resume', 'Esc · P · Enter'],
    ['Demo', 'B'],
    ['Drag / butt check', 'Land grabbing / spread'],
    ['High-side / tumble', 'Slow flail / hard crash'],
    ['One ski / hands / case', 'Land cross / tap / scratch'],
  ],
}
const summary = (profile: Profile, standard: boolean) => {
  const arcade = profile.preset === 'Arcade',
    flick = profile.preset === 'Flick'
  const key = (i: number) => label(profile.map[i], standard)
  const axis = (i: number) => key(i).replace('→', '↔').replace('↓', '↕')
  const jump = arcade ? key(4) : flick ? axis(19) + ' flick / ' + key(0) : key(0) + ' or ' + key(4)
  const rotation = arcade || flick ? 16 : 18
  const mod = key(skiModifier(arcade))
  return [
    axis(16),
    forwardLabel(profile, standard) + ' or ' + key(7) + ' / ' + key(6),
    key(2) + ' · ' + key(1),
    jump,
    (arcade ? axis(19) + ' or ' : '') + key(12) + ' / ' + key(13),
    key(3) + ' / ' + key(3) + ' + steer',
    key(3) + ' + ' + key(12) + ' / ' + key(13),
    key(6) + ' + ' + key(2) + ' / Reverse turn',
    'Hold ' + key(6) + ' at gate',
    axis(rotation),
    axis(rotation + 1) + ' / ' + key(6) + ' · ' + key(7),
    key(arcade ? 0 : 4) + ' · ' + key(arcade ? 2 : 5),
    key(3) + ' · ' + key(1),
    axis(arcade || flick ? 18 : 16),
    key(12) + ' + ' + [key(arcade ? 0 : 4), key(arcade ? 2 : 5), key(3), key(1)].join(' · '),
    key(13) + ' + ' + key(arcade ? 0 : 4) + ' · ' + key(arcade ? 2 : 5),
    key(13) + ' + ' + key(3) + ' · ' + key(1) + ' / ' + key(13),
    mod + ' + ' + key(arcade ? 0 : 4) + ' / ' + key(arcade ? 2 : 5),
    mod + ' + ' + key(12) + ' / ' + key(13),
    mod,
    'Land on a rail',
    key(1),
    'Hold ' + (flick ? axis(19) : key(4)) + ' + tap ' + key(1),
    key(3) + ' / Steer + jump',
    key(0) + ' · Hold ' + key(8),
    'Hold ' + key(3) + ' / steer + release',
    'Tap ' + key(8),
    'Pause menu',
    key(9),
    'Map menu · ' + key(3),
    'Land grabbing / spread',
    'Slow flail / hard crash',
    'Land cross / tap / scratch',
  ]
}
function roles(p: Profile) {
  const arc = p.preset === 'Arcade',
    flick = p.preset === 'Flick'
  return [
    arc ? 'Safety / Japan' : 'Confirm / Jump',
    'Pivot / Critical / Stalefish',
    arc ? 'Mute / Blunt' : 'Skid / ski moves',
    'Stride / Tail / Nose',
    arc ? 'Jump / ski moves' : flick ? 'Safety / Japan' : 'Jump / Safety / Japan',
    arc ? 'Tweak' : 'Mute / Blunt',
    'Brake / Roll left',
    'Tuck / Roll right',
    'View / Reset',
    'Pause',
    '',
    '',
    'Nose / Extra grabs',
    'Tail / Air poses',
    'Roll left',
    'Roll right',
    arc || flick ? 'Carve / Spin' : 'Carve / Tweak',
    arc ? 'Speed / Flip' : flick ? 'Speed / Tail / Flip' : 'Speed / Tail',
    arc || flick ? 'Tweak' : 'Spin',
    arc ? 'Press' : flick ? 'Flick jump' : 'Flip',
  ]
}

type Setup = {
  todo: number[]
  rest: number[] | null
  waiting: boolean
  map: Profile['map']
  full: boolean
  travel?: number
}
export function createInputMenu(root: HTMLElement, phase: () => Phase, cuts: Cut[]) {
  const check = clipCheck(root, cuts)
  const maps = createMapMenu(root)
  const at = (selector: string) => root.querySelector<HTMLElement>(selector)!
  const controls = at('.controls'),
    editor = at('.pad-editor'),
    prompt = at('.pad-prompt'),
    banner = at('.pad-status'),
    hints = at('.ride-hints')
  let pad = false,
    standard = true,
    connected = false,
    key = '',
    profile = defaults(),
    setup: Setup | null = null
  let haptics = false
  let lastHint = ''
  let editing = false
  const keyName = (slot: number) => label(profile.map[slot], standard)
  let prompts = { ...lessonKeys(profile, standard, pad), skip: 'N' }
  function update() {
    check.update(profile, standard, pad)
    prompts = { ...lessonKeys(profile, standard, pad), skip: pad ? keyName(3) : 'N' }
    root.dataset.device = pad ? 'pad' : 'keyboard'
    root.dataset.preset = profile.preset
    for (const button of root.querySelectorAll<HTMLElement>('.menu button, .results button, .map-panel [data-action]')) {
      const cmd = button.dataset.action
      const k = button.querySelector('kbd')!
      if (cmd === 'pause' || cmd === 'back') glyph(k, pad ? keyName(1) : 'Esc')
      else if (cmd === 'tutorial') glyph(k, pad ? keyName(13) + ' + ' + keyName(0) : 'T')
      else if (cmd === 'watch')
        glyph(k, !pad ? 'B' : button.closest('.map-panel') ? keyName(3) : keyName(13) + ' + ' + keyName(0))
      else if (cmd === 'maps' && button.closest('.results')) glyph(k, pad ? keyName(12) + ' + ' + keyName(0) : 'T')
      else glyph(k, pad ? keyName(0) : 'Enter')
    }
    at('canvas').setAttribute(
      'aria-label',
      pad
        ? COURSE + '. ' + keyName(0) + ' to choose a map. Down then ' + keyName(0) + ' for tutorial.'
        : COURSE + '. Enter to choose a map. T for tutorial. Escape for controls.',
    )
    at('.device-name').textContent = pad ? profile.preset + '  /  Gamepad' : 'Keyboard'
    const rows = summary(profile, standard)
    root
      .querySelectorAll<HTMLElement>('.bindings tbody kbd')
      .forEach((el, i) => glyph(el, pad ? rows[i] : el.dataset.key!))
    glyph(at('.pad-nav'), pad
      ? keyName(12) + ' ' + keyName(13) + ' Move    ·    ' + keyName(0) + ' Choose    ·    ' + keyName(1) + ' Back'
      : 'Tab Move    ·    Enter Choose    ·    Esc Back')
    for (const b of editor.querySelectorAll<HTMLElement>('button[data-preset]'))
      b.setAttribute('aria-pressed', String(b.dataset.preset === profile.preset))
    at('[data-pad="zone"]').textContent = 'Dead zone ' + Math.round(100 * profile.zone) + '%'
    at('[data-pad="rumble"]').textContent = haptics
      ? 'Rumble ' + (profile.rumble ? 'on' : 'off')
      : 'Rumble unavailable'
    glyph(at('.pad-chords'),
      keyName(12) +
      ' + ' +
      [
        keyName(profile.preset === 'Arcade' ? 0 : 4),
        keyName(profile.preset === 'Arcade' ? 2 : 5),
        keyName(3),
        keyName(1),
      ].join(' / ') +
      '   =   Japan / Blunt / Nose / Stalefish    ·    ' +
      keyName(13) +
      ' + grab   =   Air poses' +
      (profile.preset === 'Hybrid'
        ? ''
        : '   ·   ' + keyName(14) + ' / ' + keyName(15) + ' mirror crosses and Stalefish'))
    const role = roles(profile)
    for (const b of editor.querySelectorAll<HTMLButtonElement>('[data-slot]')) {
      const i = Number(b.dataset.slot)
      b.querySelector('span')!.textContent = role[i]
      glyph(b.querySelector('kbd')!, keyName(i))
      b.disabled = !connected
    }
    for (const cmd of ['calibrate', 'reset', 'zone', 'rumble'])
      editor.querySelector<HTMLButtonElement>('[data-pad="' + cmd + '"]')!.disabled =
        !connected || (cmd === 'rumble' && !haptics)
    lastHint = ''
  }
  function showEditor(value: boolean) {
    editing = value
    controls.dataset.screen = value ? 'edit' : 'help'
    setup = null
    update()
    at(value ? '.pad-editor button' : '.back').focus({ preventScroll: true })
    controls.scrollTop = 0
  }
  function persist(message: string) {
    banner.textContent = saveProfile(key, profile) ? message : 'Changes apply until you close this page.'
    update()
  }
  function begin(slot?: number) {
    if (!connected) return
    if (check.active) check.close()
    setup = {
      todo: slot === undefined ? [...slots] : [slot],
      waiting: true,
      rest: null,
      map: profile.map.slice(),
      full: slot === undefined,
    }
    controls.dataset.screen = 'listen'
    at('.pad-step').textContent = slot === undefined ? 'Controller setup' : 'Change binding'
    at('.pad-ask').textContent = 'Release all controls'
    at('.pad-cue').textContent = 'Centre both sticks. Leave the triggers up.'
    prompt.querySelector('button')!.focus()
  }
  function capture(raw: Raw) {
    const task = setup
    if (!task) return
    const slot = task.todo[0]
    if (raw.buttons.filter((b) => b.pressed).length >= 2) {
      showEditor(true)
      return
    }
    if (task.waiting) {
      // The first threshold crossing identifies an axis, not necessarily
      // its full range. Track its peak until the player lets go.
      if (task.travel !== undefined) {
        const source = task.map[task.travel]
        const x = raw.axes[source.index]
        if (
          Math.sign(x - source.rest) === Math.sign(source.end - source.rest) &&
          Math.abs(x - source.rest) > Math.abs(source.end - source.rest)
        ) {
          task.map[task.travel] = { ...source, end: x }
        }
      }
      if (
        raw.buttons.some((b) => b.pressed) ||
        (task.rest && raw.axes.some((v, i) => Math.abs(v - task.rest![i]) > 0.11))
      )
        return
      delete task.travel
      if (!task.todo.length) {
        profile.map = task.map
        if (task.full) profile.calibrated = true
        showEditor(true)
        persist(
          task.full
            ? 'Setup complete. Check each binding below.'
            : 'Binding saved. Duplicate controls swap places.',
        )
        return
      }
      task.rest ??= [...raw.axes]
      task.waiting = false
      at('.pad-step').textContent = task.full
        ? 'Setup   ' + (slots.length - task.todo.length + 1) + ' / ' + slots.length
        : 'Change binding'
      at('.pad-ask').textContent =
        slot >= 16
          ? 'Move ' + names[slot]
          : task.full
            ? 'Press ' + names[slot]
            : 'Press a button for ' + roles(profile)[slot]
      const directions = ['bottom', 'right', 'left', 'top']
      const cue = task.full && slot < 4 ? 'Use the ' + directions[slot] + ' face button. ' : ''
      at('.pad-cue').textContent =
        slot >= 16
          ? 'Move the stick to the edge, then centre it.'
          : cue + 'Press once, then release. Two buttons cancel.'
      return
    }
    const next = learn(raw, task.rest!, slot)
    if (!next) return
    if (task.full) {
      if (
        slots.slice(0, slots.length - task.todo.length).some((i) => {
          const prev = task.map[i]
          return (
            prev.kind === next.kind &&
            prev.index === next.index &&
            (slot >= 16 || Math.abs(prev.end - next.end) < 0.1)
          )
        })
      ) {
        at('.pad-cue').textContent = 'Already assigned. Release and try a different control.'
        return
      }
      task.map[slot] = next
    } else if (!bindSlot(task.map, slot, next)) {
      at('.pad-cue').textContent = 'Use a different control. Stick axes must stay separate.'
      return
    }
    task.todo.shift()
    if (next.kind === 'axis') task.travel = slot
    task.waiting = true
    at('.pad-ask').textContent = 'Release and centre'
  }
  function edit(b: HTMLElement) {
    const cmd = b.dataset.pad,
      preset = presets.find((p) => p === b.dataset.preset)
    if (cmd === 'clips') check.open()
    else if (cmd === 'clip-back') check.close()
    else if (check.active && cmd) check.command(cmd)
    else if (cmd === 'open') showEditor(true)
    else if (cmd === 'close') showEditor(false)
    else if (cmd === 'cancel') showEditor(true)
    else if (cmd === 'calibrate') begin()
    else if (b.dataset.slot) begin(Number(b.dataset.slot))
    else {
      if (preset) profile.preset = preset
      if (cmd === 'zone')
        profile.zone = profile.zone >= 0.32 ? 0.08 : Math.round((profile.zone + 0.04) * 100) / 100
      if (cmd === 'rumble') profile.rumble = !profile.rumble
      if (cmd === 'reset') {
        if (!standard) {
          begin()
          return
        }
        Object.assign(profile, defaults())
      }
      persist('Saved · ' + profile.preset + '    /    Select a row to swap controls.')
    }
  }
  function navigate(direction: number, confirm: boolean) {
    if (check.active) return check.navigate(direction, confirm)
    const section = at(
      phase() === 'title'
        ? '.menu'
        : phase() === 'finish'
          ? '.results .actions'
          : editing
            ? '.pad-editor'
            : '.sheet .actions',
    )
    const buttons = Array.from(section.querySelectorAll<HTMLButtonElement>('button:enabled'))
    const i = buttons.findIndex((b) => b === document.activeElement)
    const index = ((i < 0 ? 0 : i) + direction + buttons.length) % buttons.length
    const target = buttons[index]
    target?.focus({ preventScroll: true })
    target?.scrollIntoView({ block: 'nearest' })
    if (confirm) target?.click()
  }
  update()
  return {
    check,
    maps,
    get profile() {
      return profile
    },
    get prompts() {
      return prompts
    },
    get setup() {
      return !!setup
    },
    get editing() {
      return editing
    },
    device(value: boolean) {
      if (pad !== value) {
        pad = value
        update()
      }
    },
    attach(id: string, p: Profile, isStandard: boolean, rumble: boolean, available: boolean) {
      key = id
      profile = p
      standard = isStandard
      haptics = rumble
      connected = available
      if (setup) showEditor(true)
      banner.textContent = available
        ? (standard ? 'Standard pad' : 'Custom pad') + '    /    Select a row to swap controls.'
        : 'Connect a controller and press a button.'
      update()
    },
    capture,
    begin,
    edit,
    navigate,
    back() {
      if (check.active) {
        check.close()
        return true
      }
      if (!editing && !setup) return false
      showEditor(!!setup)
      return true
    },
    close() {
      if (check.active) check.close()
      if (editing || setup) showEditor(false)
    },
    hints(support: Support, load: number, demo: boolean) {
      if (hints.hidden !== demo) hints.hidden = demo
      if (demo) return
      if (support !== lastHint) {
        lastHint = support
        const arc = profile.preset === 'Arcade'
        const key = (n: number, k: string) => (pad ? keyName(n) : k)
        const items =
          support === 'fallen'
            ? [key(0, 'F'), 'Get up', key(8, 'R'), 'Reset']
            : support === 'air'
              ? [key(arc ? 0 : 4, 'J'), 'Safety', key(arc ? 2 : 5, 'L'), 'Mute']
              : support === 'rail' || support === 'box'
                ? [key(1, 'X'), 'Swap', key(arc ? 4 : 0, 'Space'), 'Hop off']
                : [
                    key(arc ? 4 : 0, 'Space'),
                    'Jump',
                    pad ? forwardLabel(profile, standard) : 'W',
                    'Speed',
                  ]
        items.push(key(9, 'Esc'), 'Controls')
        hints.querySelectorAll<HTMLElement>('kbd,span').forEach((node, i) => {
          if (node.tagName === 'KBD') glyph(node, items[i])
          else node.textContent = items[i]
        })
      }
      if (hints.style.getPropertyValue('--charge') !== String(load))
        hints.style.setProperty('--charge', String(load))
    },
  }
}
