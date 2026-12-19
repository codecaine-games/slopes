import type { Cut } from './input/catalog'
import { keyboardMove, skiMove } from './input/moves'
import { neutral, type Controls, type Support } from './contracts'
import type { Phase } from './feel'
import { createInputMenu } from './input/menu'
import { loadProfile, samplePad, type Profile } from './input/profile'
import { idle, PadRide, TickBuffer } from './input/ride'

export type Action = 'start' | 'watch' | 'pause' | 'restart' | 'camera' | 'debug' | 'sound' | 'maps' | 'back' | 'tutorial' | 'skip'
const commands = new Map<string, Action>([
  ['Enter', 'start'],
  ['KeyB', 'watch'],
  ['Escape', 'pause'],
  ['KeyP', 'pause'],
  ['KeyC', 'camera'],
  ['Backquote', 'debug'],
  ['F3', 'debug'],
  ['KeyM', 'sound'],
])
const playingKeys = [
  'KeyA',
  'KeyD',
  'ArrowLeft',
  'ArrowRight',
  'KeyW',
  'ArrowUp',
  'KeyS',
  'ArrowDown',
  'ShiftLeft',
  'ShiftRight',
  'KeyX',
  'KeyI',
  'KeyK',
  'Space',
  'KeyQ',
  'KeyE',
  'KeyY',
  'KeyH',
  'KeyZ',
  'KeyV',
  'KeyO',
  'KeyJ',
  'KeyL',
  'KeyU',
  'KeyF',
  'KeyR',
  'KeyG',
  'KeyT',
  'KeyN',
  ...Array.from({ length: 9 }, (_, i) => 'Digit' + (i + 1)),
]
export function readInput(keys: ReadonlySet<string>): Controls {
  const down = (...codes: string[]) => codes.some((k) => keys.has(k))
  const side = (a: string, b: string) => +down(b) - +down(a)
  const steer = side('KeyA', 'KeyD') || side('ArrowLeft', 'ArrowRight')
  const move = keyboardMove(keys)
  return {
    steer,
    tuck: down('KeyW', 'ArrowUp'),
    brake: down('KeyS', 'ArrowDown'),
    skid: down('ShiftLeft', 'ShiftRight'),
    pivot: down('KeyX'),
    press: side('KeyK', 'KeyI'),
    jump: down('Space'),
    spin: side('KeyQ', 'KeyE') || (skiMove(move.style) ? 0 : steer),
    flip: side('KeyY', 'KeyH'),
    roll: side('KeyZ', 'KeyV'),
    ...move,
    ...(down('KeyG')
      ? { stride: steer ? ('sideslip_left' as const) : ('skate' as const) }
      : down('KeyT')
        ? { stride: 'double_pole' as const }
        : down('KeyN')
          ? { stride: 'shuffle' as const }
          : {}),
    swap: down('KeyX'),
    recover: down('KeyF', 'Space'),
    reset: down('KeyR'),
  }
}

function pads() {
  try {
    return Array.from(navigator.getGamepads?.() ?? []).filter((p): p is Gamepad => !!p?.connected)
  } catch {
    return []
  }
}
function actuator(p?: Gamepad) {
  const a: (GamepadHapticActuator & { effects?: readonly string[] }) | undefined = p?.vibrationActuator
  return a && typeof a.playEffect === 'function' && (!a.effects || a.effects.includes('dual-rumble'))
    ? a
    : undefined
}
function mask(v: number[]) {
  let bits = 0
  for (let i = 0; i < 16; i++) if (v[i] > 0.5) bits |= 1 << i
  return bits
}
function active(v: number[], previous: number[]) {
  return (
    !!(mask(v) & ~mask(previous)) ||
    v.some(
      (x, i) =>
        (i >= 16 &&
          Math.abs(x) > 0.4 &&
          (Math.abs(previous[i]) <= 0.4 || Math.abs(x - previous[i]) > 0.06)) ||
        ((i === 6 || i === 7) && x > 0.12 && (previous[i] <= 0.12 || Math.abs(x - previous[i]) > 0.06)),
    )
  )
}

export function bindInput(root: HTMLElement, phase: () => Phase, action: (a: Action) => void, cuts: Cut[]) {
  const menu = createInputMenu(root, phase, cuts)
  const keys = new Set<string>()
  const profiles = new Map<string, Profile>()
  const fallback = loadProfile('ski.pad.v1')
  menu.attach('ski.pad.v1', fallback, true, false, false)
  let keyboard = new TickBuffer(neutral()),
    gamepad = new TickBuffer(idle()),
    ride = new PadRide()
  let pad: Gamepad | undefined,
    usingPad = false,
    cancel = false,
    skipButtons = 0,
    lastDirection = 0
  let previous = idle(),
    ignored = false,
    blocked = false,
    awaitNeutral = false
  let lastBuzz = -Infinity
  function silence() {
    try {
      actuator(pad)
        ?.reset?.()
        .catch(() => {})
    } catch {
      /* Optional haptics */
    }
  }
  function clear() {
    keys.clear()
    keyboard = new TickBuffer(neutral())
    gamepad = new TickBuffer(idle())
    ride = new PadRide()
    cancel = true
    skipButtons = mask(previous) & ~((1 << 6) | (1 << 7))
    silence()
  }
  function device(value: boolean) {
    if (value === usingPad) return
    clear()
    usingPad = value
    menu.device(value)
  }
  function keyboardChange() {
    keyboard.put(
      readInput(keys),
      playingKeys.reduce((bits, k, i) => (keys.has(k) ? bits + 2 ** i : bits), 0),
    )
  }
  function keydown(e: KeyboardEvent) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.repeat) return
    if (menu.setup) {
      if (e.code === 'Escape') {
        e.preventDefault()
        menu.back()
      }
      return
    }
    if (menu.check.active && menu.check.key(e.code)) {
      device(false)
      e.preventDefault()
      return
    }
    if (e.code === 'Tab') {
      device(false)
      return
    }
    const cmd = commands.get(e.code)
    if (!cmd && !playingKeys.includes(e.code)) return
    device(false)
    if (e.target instanceof HTMLButtonElement && (e.code === 'Enter' || e.code === 'Space')) return
    e.preventDefault()
    if (phase() === 'maps') {
      if (e.code === 'ArrowUp' || e.code === 'ArrowLeft') menu.maps.move(-1)
      if (e.code === 'ArrowDown' || e.code === 'ArrowRight') menu.maps.move(1)
      if (e.code === 'Escape') action('back')
      if (e.code === 'Enter' || e.code === 'Space') action('start')
      if (e.code === 'KeyB') action('watch')
      return
    }
    if (phase() === 'title' || phase() === 'finish') {
      if (e.code === 'ArrowDown' || e.code === 'ArrowUp') menu.navigate(e.code === 'ArrowDown' ? 1 : -1, false)
      if (e.code === 'KeyT') return action(phase() === 'title' ? 'tutorial' : 'maps')
    }
    if (phase() === 'ski' && root.dataset.tutorial === 'true') {
      if (e.code === 'KeyN') return action('skip')
      if (e.code === 'Enter' && root.dataset.lesson === 'done') return action('maps')
      if (cmd === 'watch') return
    }
    if (e.code === 'Escape' && menu.back()) return
    if (cmd) {
      action(cmd)
      return
    }
    if (phase() !== 'ski') return
    keys.add(e.code)
    keyboardChange()
  }
  function keyup(e: KeyboardEvent) {
    if (keys.delete(e.code)) keyboardChange()
  }
  function pause() {
    clear()
    if (phase() === 'ski') action('pause')
  }
  function blur() {
    blocked = true
    awaitNeutral = usingPad
    pause()
  }
  function focus() {
    blocked = false
  }
  function visibility() {
    if (document.hidden) blur()
    else focus()
  }
  function disconnect() {
    if (usingPad) {
      awaitNeutral = true
      pause()
      device(false)
    }
    pad = undefined
    previous = idle()
    lastDirection = 0
    menu.attach('ski.pad.v1', fallback, true, false, false)
  }
  function unplug(e: GamepadEvent) {
    if (pad && pad.index === e.gamepad.index) disconnect()
  }
  function poll(launchDevice?: 'pad' | 'keyboard') {
    if (blocked || document.hidden) return
    const available = pads()
    if (pad && !available.some((p) => p.index === pad?.index && p.id === pad.id)) disconnect()
    const p = available.find((v) => v.index === pad?.index) ?? available[0]
    if (!p) return
    // Older browser shims omit mapping. The actual API reports an empty
    // string when it cannot supply a standard layout.
    const standard = p.mapping === 'standard' || p.mapping === undefined
    if (!pad) {
      const key = 'ski.pad.v1.' + JSON.stringify([p.mapping, p.id, p.buttons.length, p.axes.length])
      const profile = profiles.get(key) ?? loadProfile(key, undefined, fallback.preset)
      profiles.set(key, profile)
      menu.attach(key, profile, standard, !!actuator(p), true)
      ignored = false
    }
    pad = p
    const { profile } = menu
    const v = samplePad(p, profile.map)
    const old = previous
    previous = v
    // A map change reloads the document. Treat the first button mask as
    // already held so Start cannot pause or South charge on arrival.
    if (launchDevice) {
      if ((standard || profile.calibrated) && (launchDevice === 'pad' || active(v, old))) device(true)
      return
    }
    const rawChange = !standard && !profile.calibrated && p.buttons.some((b) => b.pressed)
    if (menu.setup) {
      menu.capture(p)
      previous = samplePad(p, profile.map)
      skipButtons = mask(previous)
      return
    }
    if (!standard && !profile.calibrated && !menu.editing && !rawChange) ignored = false
    if (!standard && !profile.calibrated && !ignored) {
      if (!rawChange) return
      ignored = true
      device(true)
      if (phase() === 'maps') action('back')
      if (phase() !== 'paused') action('pause')
      menu.begin()
      return
    }
    // A cancelled wizard must not interpret uncalibrated axes as game input.
    if (!standard && !profile.calibrated && !menu.editing) return
    if (awaitNeutral) {
      if (!mask(v) && v.slice(16).every((x) => Math.abs(x) < 0.4)) awaitNeutral = false
      return
    }
    if (!usingPad && !active(v, old)) return
    if (!usingPad) {
      device(true)
      skipButtons = mask(old) & mask(v) & ~((1 << 6) | (1 << 7))
    }
    const pressed = mask(v)
    skipButtons &= pressed
    const hit = pressed & ~mask(old) & ~skipButtons
    const dir =
      v[12] > 0.5 || v[14] > 0.5 || v[17] < -0.58 || v[16] < -0.58
        ? -1
        : v[13] > 0.5 || v[15] > 0.5 || v[17] > 0.58 || v[16] > 0.58
          ? 1
          : 0
    const moved = dir && dir !== lastDirection ? dir : 0
    lastDirection = dir
    if (phase() === 'maps') {
      if (hit & 2) action('back')
      else if (hit & (1 << 3)) action('watch')
      else if (hit & (1 | (1 << 9))) action('start')
      else if (moved) menu.maps.move(moved)
      return
    }
    if (hit & (1 << 9)) {
      menu.close()
      action('start')
      return
    }
    if (phase() !== 'ski') {
      if (hit & 2) {
        if (!menu.back()) action('pause')
      } else if (moved || hit & 1)
        menu.navigate(
          menu.check.active && (v[14] > 0.5 || v[15] > 0.5 || Math.abs(v[16]) > 0.58) ? moved * 10 : moved,
          !!(hit & 1),
        )
      return
    }
    if (root.dataset.tutorial === 'true') {
      if (hit & (1 << 3)) return action('skip')
      if (hit & 1 && root.dataset.lesson === 'done') return action('maps')
    }
    const sample = v.slice()
    for (let i = 0; i < 16; i++) if (skipButtons & (1 << i)) sample[i] = 0
    const flick = profile.preset === 'Flick' ? (v[19] > 0.55 ? 1 : v[19] < -0.5 ? 2 : 0) : 0
    gamepad.put(sample, mask(sample) | (flick << 16))
  }
  window.addEventListener('keydown', keydown)
  window.addEventListener('keyup', keyup)
  window.addEventListener('blur', blur)
  window.addEventListener('focus', focus)
  window.addEventListener('gamepaddisconnected', unplug)
  document.addEventListener('visibilitychange', visibility)
  return {
    clear,
    poll,
    menu,
    tick(support: Support) {
      const c = usingPad
        ? ride.tick(gamepad.take(), support, menu.profile.preset, menu.profile.zone, cancel)
        : keyboard.take()
      if (usingPad && ride.camera) action('camera')
      if (cancel) {
        cancel = false
        return { ...c, cancelJump: true }
      }
      return c
    },
    buzz(event: 'crash' | 'lock' | 'land' | 'charge', force = 0) {
      if (!usingPad || !menu.profile.rumble) return
      const a = actuator(pad),
        now = performance.now()
      if (!a || (event !== 'crash' && now - lastBuzz < 85)) return
      lastBuzz = now
      const duration = { crash: 170, lock: 35, charge: 25, land: Math.min(120, 50 + force * 4) }[event]
      const strongMagnitude =
        event === 'crash' ? 0.85 : event === 'land' ? Math.min(0.7, 0.18 + force * 0.04) : 0.1
      try {
        a.playEffect('dual-rumble', { duration, weakMagnitude: 0.36, strongMagnitude }).catch(() => {})
      } catch {
        /* Driver refused the optional effect */
      }
    },
    dispose() {
      silence()
      window.removeEventListener('keydown', keydown)
      window.removeEventListener('keyup', keyup)
      window.removeEventListener('blur', blur)
      window.removeEventListener('focus', focus)
      window.removeEventListener('gamepaddisconnected', unplug)
      document.removeEventListener('visibilitychange', visibility)
    },
  }
}
