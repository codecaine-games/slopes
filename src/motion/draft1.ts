import type { Controls, Layers, Motion, Pose, Rider, SkiEvent, Support, Transition } from '../contracts'
import { ground as snowHeight } from '../course'
import { flightAxis } from './flight'
import { graph } from './graph'

const ready = 'idle_ready_loop'
const glide = (r: Rider) => (r.switch ? 'ride_switch_loop' : 'ride_loop')
const flight = (r: Rider) => (r.switch ? 'air_switch_loop' : 'air_neutral_loop')
const expired = (pose: Pose) => pose.elapsed + 1e-8 >= graph.state(pose.id).seconds
const feature = (s: Support) => s === 'rail' || s === 'box'

function riding(r: Rider, input: Controls) {
  if (r.speed < 0.05) return ready
  if (Math.abs(r.press) > 0.28) return r.press > 0 ? 'nose_press_loop' : 'tail_press_loop'
  if (Math.abs(r.turn) > 0.12 || input.skid) {
    if (r.switch) return 'switch_carve_left_loop'
    if (input.skid) return 'skid_left_loop'
    return Math.abs(r.turn) > 0.7 ? 'carve_deep_left_loop' : 'carve_left_loop'
  }
  return input.tuck && !r.switch ? 'tuck_loop' : glide(r)
}

function rotation(r: Rider, input: Controls) {
  const family = flightAxis(r, input)
  if (family === 'upright') return 'spin_compact_loop'
  if (!family || family === 'backflip' || family === 'frontflip') return family
  return family + '_left'
}

// Predict only a pose. The actual touchdown and its outcome come from Rider.
function nearSnow(r: Rider) {
  const lead = 0.35
  return r.vy < 0 && r.y + r.vy * lead <= snowHeight(r.x + r.vx * lead, r.s + r.vs * lead)
}

function landing(r: Rider) {
  if (r.support === 'wall') return 'land_pipe'
  if (r.landing === 'revert') return 'land_revert_left'
  if (r.landing === 'save') return 'land_backseat'
  if (r.switch || r.landing === 'switch') return 'land_switch'
  return r.landing === 'heavy' ? 'land_heavy' : 'land_clean'
}

export function draft1(): Motion {
  const layers: Layers = { body: graph.pose(ready), rotation: null, hands: null, overlay: null }
  const history: Transition[] = []
  let previous: Support = 'snow'
  let saved: Pose | null = null
  let turnSide = 0
  let braking = false
  let sideways = false

  function record(edge: Transition, channel = edge.channel) {
    const { from, to, trigger, rule } = edge
    history.push({ from, to, trigger, rule, channel })
    if (history.length > 10) history.shift()
  }

  function step(r: Rider, input: Controls, dt: number) {
    for (const pose of [layers.body, layers.rotation, layers.hands, layers.overlay]) {
      if (pose) pose.elapsed += dt
    }
    if (layers.overlay && expired(layers.overlay)) layers.overlay = null
    const before = previous
    previous = r.support
    const changed = before !== r.support
    const side = Math.abs(r.turn) > 0.12 ? Math.sign(r.turn) : 0
    const edgeChange = side !== 0 && side !== turnSide
    const brakeTap = input.brake && !braking
    turnSide = side
    braking = input.brake
    const event = (type: SkiEvent['type']) => r.events.find((e) => e.type === type)
    const body = () => layers.body!
    const direction = side || input.steer

    // Rule, trigger, blend and destination layer all come from the selected edge.
    function play(to: string, mirrorSide = direction, from = body()) {
      const edge = graph.edge(from.id, to, r)
      if (!edge) return false
      const { channel, blend } = edge
      const active = layers[channel]
      if (active?.id === to) return true
      layers[channel] = graph.pose(to, blend, mirrorSide)
      record(edge)
      return true
    }

    // Returning from a concurrent channel leaves the underlying clock untouched.
    function release(channel: 'hands' | 'rotation') {
      const active = layers[channel]
      if (!active) return
      const base = (channel === 'hands' && layers.rotation) || body()
      const edge = graph.edge(active.id, base.id, r)
      if (edge) record(edge, channel)
      if (channel === 'hands' && layers.overlay?.id === 'grab_tweak') layers.overlay = null
      layers[channel] = null
    }

    // Some draft contacts have no incoming edge from a short, interrupted shot.
    // Rebase on the committed support without inventing a transition for history.
    function contact(to: string, mirrorSide = direction) {
      if (body().id !== to && !play(to, mirrorSide)) layers.body = graph.pose(to, 0, mirrorSide)
    }

    function interrupt(to: string) {
      const base = body()
      if (!play(to)) return false
      if (base.loop) saved = base
      return true
    }

    function resume(fallback: string) {
      const base = saved
      saved = null
      if (!base || !play(base.id)) {
        if (!play(fallback)) return
        if (base && base.id !== fallback) play(base.id)
      }
      if (base && body().id === base.id) layers.body = base
    }

    const reset = event('reset')
    const crash = event('crash')
    if (changed || reset || crash) {
      layers.rotation = layers.hands = layers.overlay = saved = null
    }
    if (reset) {
      if (play('respawn')) play(ready)
      else layers.body = graph.pose(ready)
      return
    }
    if (crash || r.support === 'fallen') {
      if (changed || crash) {
        if (feature(before) && play('rail_slip_fall', r.lead)) return
        if (crash && crash.detail !== 'landing' && play('hit_front')) return
        contact(before === 'air' ? 'fall_forward' : 'fall_side_left')
      } else if (!body().loop && expired(body())) {
        play('slide_side_loop')
      }
      return
    }
    if (event('recover') || before === 'fallen') {
      contact('get_up_side')
      return
    }

    if (r.support === 'air') {
      if (changed) {
        const pop = event('pop')
        if (feature(before)) {
          if (pop || input.spin) play(input.spin ? 'rail_back_270_out' : 'rail_off', input.spin)
          else if (!body().loop) play(sideways ? 'rail_slide_loop' : 'box_straight_loop', r.lead)
        } else if (before === 'wall') {
          play('pipe_takeoff')
        } else if (pop) {
          const takeoff =
            pop.detail === 'nollie' || pop.detail === 'ollie'
              ? pop.detail
              : r.switch
                ? 'switch_pop'
                : input.spin
                  ? 'spin_set_left'
                  : 'crouch_to_pop'
          if (!play(takeoff, input.spin) && play('ride_to_crouch')) play(takeoff, input.spin)
        } else if (event('lip')) play('absorb_lip')
        contact(flight(r))
      }
      const axis = rotation(r, input)
      const spot = r.switch ? 'air_spot_switch' : 'air_spot'
      const prepare = !axis && !r.grab && nearSnow(r)
      if (saved && (!prepare || body().id !== spot)) {
        layers.body = saved
        saved = null
      }
      if (!saved && body().id !== flight(r)) play(flight(r))
      if (!axis) release('rotation')
      else if (layers.rotation?.id !== axis) play(axis, input.spin || input.roll, layers.rotation ?? body())
      else if (graph.state(axis).sides === 2) layers.rotation.mirror = (input.spin || input.roll) > 0
      if (!r.grab) release('hands')
      else {
        const grab = `grab_${r.grab}_loop`
        if (layers.hands?.id !== grab) play(grab, direction, layers.hands ?? layers.rotation ?? body())
        if (layers.hands && edgeChange) play('grab_tweak', direction, layers.hands)
      }
      if (prepare && !saved) interrupt(spot)
      return
    }

    if (feature(r.support)) {
      if (changed || event('lock')) {
        sideways = r.support === 'rail' || Math.abs(Math.sin(r.yaw - Math.atan2(r.vx, r.vs))) > 0.72
        if (!sideways) contact('box_straight_loop')
        else if (before !== 'air' && !r.switch) {
          if (!play('rail_urban_on', r.lead)) {
            play(glide(r))
            contact('rail_urban_on', r.lead)
          }
        } else
          contact(
            Math.abs(r.spin) > Math.PI ? 'rail_spin_on' : r.switch ? 'rail_switch_tails_on' : 'rail_on_left',
            r.lead,
          )
        return
      }

      const swap = event('swap')
      if (!sideways && (swap || input.skid)) sideways = play('rail_on_left', r.lead)
      const base = sideways ? 'rail_slide_loop' : 'box_straight_loop'
      // A committed swap or save can shorten the catch, even on a short rail.
      if (!body().loop && (expired(body()) || swap || event('save'))) {
        if (saved) resume(base)
        else play(base, r.lead)
      }
      if (event('save')) interrupt('rail_balance_save')
      else if (swap) play(input.spin < 0 ? 'rail_back_swap' : 'rail_front_swap', r.lead)
      return
    }

    if (before === 'air' || feature(before) || event('land')) {
      const target = landing(r)
      if (!play(target)) {
        // Draft 1 routes clean and revert contacts through the spot pose.
        play(r.switch ? 'air_spot_switch' : 'air_spot')
        contact(target)
      }
      return
    }

    if (body().id === ready && r.speed >= 0.05) play(glide(r))
    if (event('stumble') && interrupt('stumble_recover')) return
    const pivot = event('pivot')
    if (pivot) {
      const butter = pivot.detail === 'nose' || pivot.detail === 'tail'
      const target = butter ? `${pivot.detail}_butter_left` : 'pivot_switch_left'
      if (!play(target, pivot.value) && play(glide(r))) play(target, pivot.value)
      return
    }

    if (body().id === 'ride_to_crouch' || body().id === 'crouch_loop') {
      if (!input.jump) resume(glide(r))
      else if (expired(body())) play('crouch_loop')
      return
    }
    if (input.jump && Math.abs(r.press) <= 0.28 && interrupt('ride_to_crouch')) return

    const target = riding(r, input)
    if (!body().loop) {
      if (!expired(body())) return
      if (saved) resume(glide(r))
      else if (!play(target) && !play(glide(r)) && !play(ready)) contact(glide(r))
      return
    }
    if (brakeTap && r.speed > 0.05) {
      if (r.switch && play('switch_stop_left')) return
      if (side && play('hockey_stop_left')) return
      if (interrupt('speed_check_left')) return
    }
    if (body().id === target) {
      if (graph.state(target).sides === 2) body().mirror = direction > 0
    } else if (!play(target) && play(glide(r))) play(target)

    if (event('finish')) play('finish_raise')
    else if (event('checkpoint')) play('gate_clear_left')
    else if (edgeChange) play('pole_plant_left')
  }

  return { layers, history, ids: graph.ids, step }
}
