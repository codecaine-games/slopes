import { handRows, skiModifier, skiMoves } from './moves'
import { forwardLabel, label, type Profile } from './profile'
import { graph } from '../motion/graph'
import { motionTable, type Library } from '../skier/library'

export type Cut = {
  name: string
  id: string
  side: number
  duration: number
  lock: string
}

// Use actual take names, not the graph's shared aliases or procedural states.
export function fittedCuts(library: Library): Cut[] {
  const byName = new Map<string, Cut>()
  for (const [id, row] of motionTable(library)) {
    if (row.left !== id) continue
    const state = graph.state(id)
    for (const side of [-1, 1]) {
      const name = side < 0 ? row.left : row.right
      if (byName.has(name)) continue
      byName.set(name, {
        name,
        id,
        side,
        duration: state.seconds || library.takes.get(name)!.duration,
        lock: row.lock,
      })
    }
  }
  return [...library.takes.keys()].map((name) => byName.get(name)!).filter(Boolean)
}

// Braced words are physical bindings. The same recipes serve keyboard,
// all presets and a calibrated controller with its own button numbers.
const routes: Record<string, string> = {
  gate_ready: 'Hold {brake} at the start gate.',
  ready: 'Wait at the start or stop on snow.',
  push_start: 'From rest, hold {tuck}.',
  skate: 'Glide straight and hold {stride}.',
  shuffle: 'Glide straight and hold {shuffle}.',
  double_pole: 'Glide straight and hold {pole}.',
  ride: 'Release the controls on snow.',
  tuck: 'Hold {tuck} on a straight run.',
  skid_left: 'Hold {skid} and steer {side}.',
  carve_left: 'Steer {side} on snow.',
  edge_change: 'Carve {opposite}, then turn sharply {side}.',
  hockey_stop_left: 'Turn {side} at speed, then hold {brake}.',
  brake_slide_left: 'Keep holding {brake} after a {side} stop.',
  brake_out_left: 'Release {brake} during a {side} slide.',
  wedge: 'Hold {brake} + {skid} while moving forward.',
  wedge_stop_in: 'Glide straight below 29 km/h. Press {brake}.',
  wedge_brake: 'Hold {brake} after a slow, straight stop starts.',
  wedge_out: 'Release {brake} during a wedge.',
  sideslip_left: 'Hold {stride} and steer {side}.',
  ride_to_crouch: 'Press {jump} on snow.',
  crouch: 'Hold {jump} for half a second.',
  crouch_to_pop: 'Release {jump} without a press.',
  spin_set_left: 'Hold {jump} and wind {spin} {side}.',
  spin_set_switch_left: 'Use {swap} to ski switch. Hold {jump} and wind {spin} {side}.',
  nose_press: 'Hold {nose} while gliding.',
  tail_press: 'Hold {tail} while gliding.',
  ollie: 'Hold {tail} and release {jump}.',
  nollie: 'Hold {nose} and release {jump}.',
  flip_set_back: 'Hold {jump} + {backflip}.',
  flip_set_front: 'Hold {jump}, then push {frontflip}.',
  flip_set_side_left: 'Hold {jump} + {roll}.',
  air_neutral: 'Ride off a lip with the controls centred.',
  air_compact: 'Hold {spin} after takeoff.',
  rotation_open: 'Release {spin} high above the landing.',
  air_open: 'Stay neutral after opening out of a rotation.',
  air_spot: 'Release the trick before touching snow.',
  air_rail_spot_left: 'Approach a rail sideways in air with the {side} foot leading from your last slide.',
  land_clean: 'Land straight after a small jump.',
  land_heavy: 'Land straight after a long drop.',
  land_frontseat: 'Tap {frontflip} on launch. Land a little nose-heavy.',
  land_backseat: 'Tap {backflip} on launch. Land a little tail-heavy.',
  land_hand_drag_left: 'Hold a grab and steer {side} through landing.',
  land_butt_check: 'Hold {spread} through a straight landing.',
  land_revert_left: 'Land partway through a spin while steering {side}.',
  stumble_recover: 'Brush a course pole on snow.',
  rail_catch_left: 'Land across a rail with the {side} foot leading.',
  rail_slide_left: 'Stay on the bar after a {side} catch.',
  rail_5050: 'Jump onto a rail with the skis parallel to the bar.',
  rail_pop: 'Release {jump} on a slide with steering centred.',
  rail_surface_swap: 'Tap {swap} on a slide to put the {side} foot ahead.',
  rail_back_swap: 'Tap {stride} on a sideways slide to put the {side} foot ahead.',
  rail_balance_save: 'With the {side} foot ahead, countersteer near the balance limit.',
  rail_hop_off_left: 'Steer {side} as you release {jump} on a rail.',
  rail_spin_out_set_left: 'Hold {jump} and wind {spin} {side} on a slide.',
  rail_slip_fall: 'Lose balance with the {side} foot leading.',
  pivot_switch_left: 'Steer {side} and tap {swap} on snow.',
  switch_look_left: 'Change to switch after leading with the {side} foot.',
  pipe_drop_in: 'Turn {side} into the pipe from its deck.',
  pipe_wall: 'Steer {side} onto the wall and coast.',
  pipe_takeoff: 'Leave the lip while steering {side}.',
  air_pipe_spot: 'Approach the wall in air after a slide with the {side} foot ahead.',
  land_pipe: 'Touch down on a pipe wall while steering {side}.',
  fall_side_left: 'Land sideways at low speed with a partial {side} roll ({roll}).',
  fall_highside_left: 'At low speed, crash while flailing and steering {side}. Hard hits trigger a tumble.',
  slide_side_left: 'Stay down after a {side} fall.',
  rest_side_left: 'Wait for a {side} slide to stop.',
  get_up_side: 'Press {recover} after a {side} slide stops.',
  slide_pop_up_left: 'Press {recover} while still sliding after a {side} fall.',
  sit: 'Hold {stride} as a fall comes to a stop.',
  roll_to_side: 'From sitting, steer {side} and release {stride}.',
  air_spread: 'Hold {spread} in the air.',
}
export function recipe(cut: Cut, profile?: Profile, standard = true) {
  const arcade = profile?.preset === 'Arcade'
  const hybrid = profile?.preset === 'Hybrid'
  const key = (slot: number) => label(profile!.map[slot], standard)
  const dir = cut.side > 0 ? 'right' : 'left'
  const buttons = profile ? handRows.map((h) => key(arcade ? h.arcade : h.pad)) : []
  const tweak = profile ? key(hybrid ? 16 : 18).replace('→', '↔') : 'A / D'
  const steer = profile ? key(16).replace('→', '↔') : 'A / D'
  const rotation = profile ? key(hybrid ? 18 : 16).replace('→', '↔') : 'Q / E'
  const tokens: Record<string, string> = {
    side: dir,
    opposite: cut.side > 0 ? 'left' : 'right',
    ...(profile
      ? {
          jump: key(arcade || hybrid ? 4 : 0),
          stride: key(3),
          shuffle: key(3) + ' + ' + key(13),
          pole: key(3) + ' + ' + key(12),
          tuck: forwardLabel(profile, standard) + ' or ' + key(7),
          brake: key(6),
          skid: key(2),
          swap: key(1),
          nose: key(12),
          tail: key(13),
          recover: key(0),
          spread: key(13),
          spin: hybrid ? rotation : steer,
          roll: key(cut.side > 0 ? 15 : 14),
          frontflip: hybrid ? key(19).replace('↓', '') + ' up' : forwardLabel(profile, standard),
          backflip: key(hybrid ? 19 : 17).replace('↓', '') + ' down',
        }
      : {
          jump: 'Space',
          stride: 'G',
          shuffle: 'N',
          pole: 'T',
          tuck: 'W',
          brake: 'S',
          skid: 'Shift',
          swap: 'X',
          nose: 'I',
          tail: 'K',
          recover: 'F',
          spread: '8',
          spin: 'Q / E',
          roll: cut.side > 0 ? 'V' : 'Z',
          frontflip: 'Y',
          backflip: 'H',
        }),
  }
  const mirror =
    profile && !hybrid ? key(cut.side > 0 ? 15 : 14) : profile ? tweak + ' ' + dir : cut.side > 0 ? 'D' : 'A'
  const move = skiMoves.find((m) => m.id === cut.id || 'land_' + m.save === cut.id)
  if (move) {
    const second = arcade ? move.arcade : move.pad
    const combo = profile
      ? key(skiModifier(arcade)) + (second === null ? '' : ' + ' + key(second))
      : 'Shift + ' + move.digit
    const side = move.save === 'one_ski' ? ' · ' + mirror : ''
    return cut.id === move.id
      ? combo + ' in air' + side + '.'
      : 'Hold ' + combo + side + ' through a straight snow landing.'
  }
  const match = /^grab_([a-z]+)(?:_(reach|release|tweak))?$/.exec(cut.id)
  if (match) {
    const i = handRows.findIndex((h) => h.grab === match[1] || h.extra === match[1])
    if (i < 0) return ''
    const extra = handRows[i].extra === match[1]
    const button = profile
      ? (extra ? key(12) + ' then ' : '') + buttons[i]
      : extra
        ? handRows[i].extraKey
        : handRows[i].key
    const phase =
      match[2] === 'release'
        ? 'Release the grab.'
        : match[2] === 'tweak'
          ? 'Steer during the hold.'
          : match[2] === 'reach'
            ? 'Start in air.'
            : 'Stop steering and hold.'
    const aim = match[1] === 'stale' ? mirror : tweak + ' ' + dir
    return button + ' · ' + aim + ' at the reach. ' + phase
  }
  const style = handRows.findIndex((h) => h.style === cut.id)
  if (style >= 0)
    return (
      (profile ? key(13) + ' + ' + buttons[style] : String(style + 4)) +
      ' in air' +
      (cut.id === 'shifty_left' ? ' · ' + tweak + ' ' + dir : '')
    )
  return routes[cut.id]?.replace(/\{(\w+)\}/g, (_, name) => tokens[name]) ?? ''
}
