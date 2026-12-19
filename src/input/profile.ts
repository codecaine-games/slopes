import { Schema } from 'effect'

export const presets = ['Hybrid', 'Arcade', 'Flick'] as const
export type Preset = (typeof presets)[number]
// The first 16 slots use the W3C button order. The last four are signed axes.
export const names = [
  'South',
  'East',
  'West',
  'North',
  'LB',
  'RB',
  'LT',
  'RT',
  'Select',
  'Start',
  'L3',
  'R3',
  'D ↑',
  'D ↓',
  'D ←',
  'D →',
  'LS →',
  'LS ↓',
  'RS →',
  'RS ↓',
]
export const slots = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 12, 13, 14, 15, 16, 17, 18, 19]
export type Raw = { axes: readonly number[]; buttons: readonly { pressed: boolean; value?: number }[] }
const Source = Schema.Struct({
  kind: Schema.Literals(['button', 'axis', 'hat']),
  index: Schema.Number,
  rest: Schema.Number,
  end: Schema.Number,
})
type Source = typeof Source.Type
const Settings = Schema.Struct({
  preset: Schema.Literals(presets),
  zone: Schema.Number,
  rumble: Schema.Boolean,
  map: Schema.Array(Source),
  calibrated: Schema.Boolean,
})
export type Profile = { preset: Preset; zone: number; rumble: boolean; map: Source[]; calibrated: boolean }
export const defaults = (): Profile => ({
  preset: 'Hybrid',
  zone: 0.16,
  rumble: true,
  calibrated: false,
  map: names.map((_, i) => ({
    kind: i < 16 ? 'button' : 'axis',
    index: i < 16 ? i : i - 16,
    rest: 0,
    end: 1,
  })),
})
const decode = Schema.decodeUnknownSync(Settings)
export function loadProfile(
  key: string,
  storage?: Pick<Storage, 'getItem'>,
  preset: Preset = 'Hybrid',
): Profile {
  try {
    const p = decode(JSON.parse((storage ?? localStorage).getItem(key) ?? 'null'))
    if (
      p.zone >= 0.05 &&
      p.zone <= 0.35 &&
      p.map.length === names.length &&
      p.map.every(
        (s, i) =>
          Number.isInteger(s.index) &&
          s.index >= 0 &&
          s.index < 256 &&
          Number.isFinite(s.rest) &&
          Number.isFinite(s.end) &&
          s.rest !== s.end &&
          (i < 16 || s.kind === 'axis'),
      )
    )
      return { ...p, map: [...p.map] }
  } catch {
    /* Unknown versions, invalid values and private windows use defaults. */
  }
  return { ...defaults(), preset }
}
export function saveProfile(key: string, p: Profile, storage?: Pick<Storage, 'setItem'>) {
  try {
    ;(storage ?? localStorage).setItem(key, JSON.stringify(p))
    return true
  } catch {
    return false
  }
}
export function label(s: Source, standard: boolean) {
  if (s.kind === 'button') return standard && names[s.index] && s.index < 16 ? names[s.index] : 'B' + s.index
  if (s.kind === 'hat') return 'Hat ' + s.index + ' · ' + s.end.toFixed(2)
  const axis = standard && s.index < 4 ? names[s.index + 16] : 'Axis ' + s.index
  return axis + (s.end < s.rest ? ' −' : '')
}
export function forwardLabel(profile: Profile, standard: boolean) {
  const source = profile.map[17]
  const reversed = source.end < source.rest
  if (standard && source.index < 4) {
    const axis = names[16 + source.index]
    return reversed ? axis : axis.replace('↓', '↑').replace('→', '←')
  }
  return 'Axis ' + source.index + (reversed ? ' +' : ' −')
}
const pressure = (b?: Raw['buttons'][number]) => b?.value ?? Number(!!b?.pressed)
export function samplePad(pad: Raw, map: readonly Source[]) {
  return map.map((s, i) => {
    if (s.kind === 'button') return pressure(pad.buttons[s.index])
    const x = pad.axes[s.index] ?? s.rest
    if (s.kind === 'hat') return Number(Math.abs(x - s.end) < 0.08)
    const t = (x - s.rest) / (s.end - s.rest)
    return Math.max(i < 16 ? 0 : -1, Math.min(1, t))
  })
}
// Wait for neutral between prompts. Capture axis polarity and the actual resting
// position, including USB triggers that rest at -1 and hats outside [-1,1].
export function learn(pad: Raw, rest: readonly number[], slot: number): Source | undefined {
  const button = pad.buttons.findIndex((b) => pressure(b) > 0.55)
  if (button >= 0 && slot < 16) return { kind: 'button', index: button, rest: 0, end: 1 }
  const hat = slot >= 12 && slot <= 15
  let index = -1,
    largest = hat ? 0.12 : 0.55
  pad.axes.forEach((v, i) => {
    const delta = Math.abs(v - rest[i])
    if (delta > largest) {
      index = i
      largest = delta
    }
  })
  if (index < 0) return
  return { kind: hat ? 'hat' : 'axis', index, rest: rest[index], end: pad.axes[index] }
}
export function bindSlot(map: Source[], slot: number, next: Source) {
  const conflict = slots.find((i) => {
    const s = map[i]
    return (
      i !== slot &&
      s.kind === next.kind &&
      s.index === next.index &&
      (s.kind === 'hat'
        ? Math.abs(s.end - next.end) < 0.08
        : i >= 16 || slot >= 16 || Math.sign(s.end - s.rest) === Math.sign(next.end - next.rest))
    )
  })
  if (conflict !== undefined) {
    if (slot < 16 !== conflict < 16) return false
    map[conflict] = map[slot]
  }
  map[slot] = next
  return true
}
