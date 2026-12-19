import { handRows } from './moves'
import { label, names, type Profile } from './profile'

export function lessonKeys(profile: Profile, standard: boolean, pad: boolean) {
  const safety = handRows[0]
  if (!pad)
    return {
      speed: 'W / ↑',
      brake: 'S / ↓',
      left: 'A / ←',
      right: 'D / →',
      jump: 'Space',
      grab: safety.key,
      flip: 'H',
      spin: 'E',
      swap: 'X',
      recover: 'F',
      pause: 'Esc',
      confirm: 'Enter',
      reset: 'R',
    }

  function key(slot: number, direction = 1) {
    const source = profile.map[slot]
    if (source.kind !== 'axis') return label(source, standard)
    const negative = (source.end - source.rest) * direction < 0
    if (!standard || source.index >= 4) return 'Axis ' + source.index + (negative ? ' −' : ' +')
    const axis = names[16 + source.index]
    return negative ? axis.replace('→', '←').replace('↓', '↑') : axis
  }

  const arcade = profile.preset === 'Arcade'
  const rotation = profile.preset === 'Hybrid' ? 18 : 16
  return {
    speed: key(7),
    brake: key(6),
    left: key(16, -1),
    right: key(16),
    jump: key(arcade ? 4 : 0),
    grab: key(arcade ? safety.arcade : safety.pad),
    flip: key(rotation + 1),
    spin: key(rotation),
    swap: key(1),
    recover: key(0),
    pause: key(9),
    confirm: key(0),
    reset: key(8),
  }
}
