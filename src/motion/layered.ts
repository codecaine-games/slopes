import type { Controls, Layers, MarkerTimes, Motion, Pose, Rider, Support, Transition } from '../contracts'
import { skiEvent } from '../contracts'
import { captureWidth, features, ground, kickers } from '../course'
import { pipeSection } from '../pipe'
import { flightAxis, flightGravity } from './flight'
import type { MotionGraph } from './graph'

type Channel = Transition['channel']
type Edge = NonNullable<ReturnType<MotionGraph['edge']>>
type Request = { edge: Edge; side: number }
const channels: Channel[] = ['interrupt', 'body', 'rotation', 'hands', 'overlay']
const supportId: Record<Support, string> = {
  fallen: 'on_down',
  snow: 'on_snow',
  air: 'on_air',
  wall: 'on_wall',
  rail: 'on_rail',
  box: 'on_box',
}
const onDeck = (s: Support) => s === 'rail' || s === 'box'

function riding(r: Rider, input: Controls) {
  if (r.speed < 0.05) return 'ready'
  if (Math.abs(r.press) > 0.28) return r.press > 0 ? 'nose_press' : 'tail_press'
  if (input.skid) return 'skid_left'
  if (Math.abs(r.turn) > 0.7) return 'carve_deep_left'
  if (Math.abs(r.turn) > 0.12) return 'carve_left'
  return input.tuck ? 'tuck' : 'ride'
}

// Project a short ballistic arc toward load-bearing surfaces. Preparation
// gives way to the actual contact, including a different surface or a crash.
function predict(r: Rider, lead: number) {
  if (lead <= 0 || r.vy >= 0 || Math.cos(r.flip) * Math.cos(r.roll) < Math.SQRT1_2) return
  for (let i = 1; i <= 4; i++) {
    const t = (lead * i) / 4
    const travel = (r.rampArc?.rate ?? 1) * t
    const x = r.x + r.vx * travel,
      s = r.s + r.vs * travel,
      y = r.y + r.vy * t - flightGravity(r) * 0.5 * t * t
    for (const f of features) {
      if (s < f.start || s > f.end || Math.abs(f.x(s) - x) > captureWidth(f)) continue
      if (y <= f.y(s) && r.y >= f.y(r.s)) {
        const across = Math.abs(Math.sin(r.yaw - Math.atan2(r.vx, r.vs))) > 0.72
        return across ? 'air_rail_spot_left' : 'air_spot'
      }
    }
    if (y <= ground(x, s)) {
      const pipe = pipeSection(x, s)
      if (pipe) return pipe.wall ? 'air_pipe_spot' : 'air_spot'
      const bank = (ground(x + 0.15, s) - ground(x - 0.15, s)) / 0.3
      return Math.abs(bank) > 0.6 ? 'air_pipe_spot' : 'air_spot'
    }
  }
}

function sideApproach(r: Rider) {
  return features.some((f) => {
    const s = Math.max(f.start, r.s)
    if (s >= f.end || s - r.s > r.vs * 0.7) return false
    const lateral = f.x(s) - r.x
    return Math.abs(lateral) > f.width / 2 && Math.abs(lateral) < 2.5 && lateral * r.vx > 0
  })
}

function touchdown(r: Rider) {
  if (r.contactPose) return r.contactPose
  if (onDeck(r.support)) {
    const across = r.support === 'rail' || Math.abs(Math.sin(r.yaw - Math.atan2(r.vx, r.vs))) > 0.72
    return across ? 'rail_catch_left' : 'box_straight'
  }
  if (r.support === 'wall') return 'land_pipe'
  if (r.landing === 'revert') return 'land_revert_left'
  if (r.landing === 'save') return 'land_backseat'
  if (r.switch || r.landing === 'switch') return r.landing === 'heavy' ? 'land_switch_heavy' : 'land_switch'
  return r.landing === 'heavy' ? 'land_heavy' : 'land_clean'
}

export function layered(graph: MotionGraph, markers?: MarkerTimes): Motion {
  const layers: Layers = {
    body: graph.pose('ready'),
    rotation: null,
    hands: null,
    overlay: null,
    interrupt: null,
  }
  const history: Transition[] = []
  const pending = new Map<Channel, Request>()
  const sources: (string | undefined)[] = []
  let previous: Support = 'snow'
  let previousSpeed = 0
  let previousSwitch = false
  let previousSide = 0
  let previousBrake = false
  let saved: Pose | null = null
  let fallSide = -1
  let sideways = false
  let backSwap = false
  let bufferedSwap = false
  let hop: { feature: string; lead: number } | undefined

  function done(p: Pose | null | undefined) {
    if (!p) return false
    const state = graph.state(p.id)
    const last = state.markers?.at(-1)
    const end = last ? markers?.get(p.id)?.get(last) : undefined
    return state.kind === 'shot' && p.elapsed + 1e-8 >= (end ?? state.seconds)
  }

  function canCut(p: Pose, edge: Edge) {
    const s = graph.state(p.id)
    if (edge.priority <= 3 || s.kind !== 'shot' || done(p)) return true
    if (!s.markers || !s.buffer_from) return false
    // Missing timestamps fall back to evenly spaced markers.
    const window = edge.interrupt.toLowerCase()
    const named = s.markers.find((m) => window.includes('from ' + m) || window === 'at ' + m + '.')
    if (edge.priority === 5 && !named) return false
    const marker = named ?? s.buffer_from
    const time = markers?.get(p.id)?.get(marker)
    if (time !== undefined) return p.elapsed + 1e-8 >= time
    const index = s.markers.indexOf(marker)
    return index >= 0 && p.elapsed >= (s.seconds * index) / Math.max(1, s.markers.length - 1)
  }

  function apply({ edge, side }: Request) {
    const { from, to, trigger, rule, channel, blend } = edge
    const active = layers[channel]
    const state = graph.state(to)
    if (channel === 'body' && active && active.id !== to) {
      if (saved?.id === to) {
        layers.body = saved
        saved = null
      } else {
        if (saved && state.kind !== 'shot' && to !== 'crouch') saved = null
        if (edge.returns && state.kind === 'shot' && graph.state(active.id).kind !== 'shot') saved = active
        layers.body = graph.pose(to, blend, side)
      }
    } else if (active?.id !== to) {
      layers[channel] = state.group === 'channels' ? null : graph.pose(to, blend, side)
    } else if (graph.state(from).layer !== 'interrupt') return
    history.push({ from, to, trigger, rule, channel })
    if (history.length > 10) history.shift()
  }

  function step(r: Rider, input: Controls, dt: number) {
    pending.clear()
    if (layers.launch) {
      layers.launch.elapsed += dt
      const push = layers.launch.id === 'push_start'
      if (
        done(layers.launch) ||
        (push ? r.support !== 'snow' || input.brake || input.jump : r.support !== 'air')
      )
        layers.launch = null
    }
    const before = previous
    const startSpeed = previousSpeed
    previousSpeed = r.speed
    const changed = before !== r.support
    const side = Math.abs(r.turn) > 0.12 ? Math.sign(r.turn) : 0
    const edgeChange = side !== 0 && side !== previousSide
    // Eased steering crosses neutral over several ticks. Detect the command
    // while the old edge is still loaded and can supply the transition.
    const reverse = side !== 0 && (side === -previousSide || side * input.steer < -0.4) && !changed
    const wasSwitch = previousSwitch
    const switched = r.switch && (!wasSwitch || changed) && r.support !== 'air'
    const brake = input.brake && !previousBrake
    previous = r.support
    previousSwitch = r.switch
    previousSide = side
    previousBrake = input.brake
    const body = layers.body
    const mask = layers.overlay
    const down = layers.interrupt
    const hands = layers.hands
    const rotation = layers.rotation
    for (let i = 0; i < channels.length; i++) {
      const active = layers[channels[i]]
      if (active) active.elapsed += dt
    }

    // A cue may start on another layer. Only active states can supply edges.
    sources[0] = down?.id
    sources[1] = body?.id
    sources[2] = rotation?.id ?? 'rotation_free'
    sources[3] = hands?.id ?? 'hands_free'
    sources[4] = mask?.id ?? 'overlay_off'
    sources[5] = supportId[before]
    sources[6] = supportId[r.support]
    sources[7] = r.switch ? 'switch' : 'forward'
    function request(to: string, mirror = side, cue?: string, evidence?: 'recatch') {
      let best: Edge | undefined
      // Prefer the active layer that supplied a cue when tied on priority.
      // Physical changes can still interrupt every other layer.
      const priority = cue && sources.includes(cue) ? -1 : 0
      for (let i = priority; i < sources.length; i++) {
        const from = i < 0 ? cue : sources[i]
        if (!from) continue
        const current =
          from === 'switch' || from === 'forward' || from === 'hands_free' || from === 'overlay_off'
        const origin = from === down?.id && down?.id !== 'respawn' ? 'fallen' : current ? r.support : before
        const edge = graph.edge(from, to, r, origin, current ? r.switch : wasSwitch, evidence)
        if (!edge || (best && best.priority <= edge.priority)) continue
        const active = layers[edge.channel]
        if (active && active.id !== to && !canCut(active, edge)) continue
        best = edge
      }
      if (!best) return false
      const other = pending.get(best.channel)
      if (!other || best.priority < other.edge.priority)
        pending.set(best.channel, { edge: best, side: mirror })
      return true
    }

    function commit() {
      if (!pending.size) return
      for (const item of [...pending.values()].sort((a, b) => a.edge.priority - b.edge.priority)) apply(item)
    }

    function clear() {
      bufferedSwap = false
      saved = layers.rotation = layers.hands = layers.overlay = layers.interrupt = null
    }

    // Only a committed physical change can bypass a missing graph edge. Never
    // report those initializations as transitions or delay the contact a frame.
    function physical(to: string, channel: 'body' | 'interrupt', mirror = side, cue?: string) {
      if (!request(to, mirror, cue) && graph.ids.has(to)) layers[channel] = graph.pose(to, 0, mirror)
    }

    if (skiEvent(r, 'reset')) {
      layers.launch = null
      clear()
      physical('respawn', 'interrupt')
      commit()
      layers.body = graph.pose('ready')
      return
    }
    const crash = skiEvent(r, 'crash')
    if (crash || r.support === 'fallen') {
      if (changed || crash) {
        clear()
        layers.body = null
        const reaction =
          !onDeck(before) && (input.style === 'air_flail' || input.brake)
            ? 'fall_highside_left'
            : crash?.detail === 'washout'
              ? 'fall_side_left'
              : onDeck(before)
                ? 'rail_slip_fall'
                : crash?.detail === 'landing'
                  ? 'tip_dive'
                  : 'hit_front'
        const severe = crash?.detail === 'severe' || Math.cos(r.flip) < 0
        // Keep the same shoulder down through the slide and recovery.
        fallSide =
          reaction === 'fall_highside_left'
            ? Math.sign(input.steer) || r.lead
            : graph.state(reaction).sides === 2
              ? crash?.side ?? r.lead
              : -1
        if (severe || !request(reaction, fallSide)) physical('ragdoll', 'interrupt')
      } else if (down?.id === 'sit') {
        if (!input.stride || input.recover) {
          fallSide = Math.sign(input.steer) || fallSide
          request('roll_to_side', fallSide)
        }
      } else if (down?.id === 'rest_side_left' && input.stride) {
        request('sit')
      } else if (down?.id === 'roll_to_side') {
        if (done(down)) request('rest_side_left', fallSide)
      } else if (done(down) || down?.id === 'ragdoll') {
        // A tumbling lip strike stays uncontrolled through the transition.
        // Do not pin the sliding pose while the wall is rolling under it.
        if (down?.id === 'ragdoll' && r.speed >= 0.05 && pipeSection(r.x, r.s)) return
        if (!request(r.speed < 0.05 ? 'rest_side_left' : 'slide_side_left', fallSide)) request('ragdoll')
      } else if (r.speed < 0.05) request('rest_side_left', fallSide)
      return commit()
    }
    if (before === 'fallen' || skiEvent(r, 'recover')) {
      physical(r.speed >= 0.05 ? 'slide_pop_up_left' : 'get_up_side', 'interrupt', fallSide)
      layers.body = graph.pose(r.speed > 0.05 ? 'ride' : 'ready')
      return commit()
    }
    if (down && !changed) {
      if (done(down) || down.id === 'respawn') {
        request(r.speed > 0.05 ? 'ride' : 'ready')
        layers.interrupt = null
      }
      return commit()
    }

    if (changed) {
      // Charge release and loss of support can share one simulation tick.
      // Consume the impulse on the previous support, then the physical edge.
      const pop = skiEvent(r, 'pop')
      const swap = body?.id === 'rail_front_swap' && pop?.detail === 'swap'
      const wallLip = before === 'wall' && skiEvent(r, 'lip')
      if ((pop || wallLip) && !swap && body && r.support === 'air') {
        const target = onDeck(before)
          ? Math.abs(input.steer) > 0.35
            ? 'rail_hop_off_left'
            : 'rail_pop'
          : before === 'wall'
            ? 'pipe_takeoff'
            : before === 'snow' && sideApproach(r)
              ? 'rail_side_hop_on'
              : pop?.detail === 'ollie' || pop?.detail === 'nollie'
                ? pop.detail
                : 'crouch_to_pop'
        const loaded = { ...r, support: before, switch: wasSwitch }
        const edge =
          (rotation && graph.edge(rotation.id, target, loaded)) ??
          graph.edge(body.id, target, loaded, before, wasSwitch, wallLip ? 'wallLip' : undefined)
        if (edge) {
          const launchSide = target === 'rail_hop_off_left' ? Math.sign(input.steer) : side
          apply({ edge, side: launchSide })
          // The graph consumes the release and air edge in the same tick.
          // Keep the release visible without delaying the physical transition.
          layers.launch = graph.pose(target, edge.blend, launchSide)
          sources[1] = target
        }
      }
      clear()
      if (r.support === 'air') {
        physical('air_neutral', 'body')
        if (swap) request('swap_yaw', -r.lead)
      } else if (onDeck(r.support)) {
        const pose = touchdown(r)
        sideways = pose === 'rail_catch_left'
        const recatch =
          rotation?.id === 'swap_yaw' &&
          hop &&
          r.feature?.id === hop.feature &&
          r.lead !== hop.lead &&
          Math.abs(Math.abs(r.spin) - Math.PI) < 0.25
        if (!(recatch && request(pose, r.lead, rotation.id, 'recatch'))) {
          const cue =
            !body?.id.startsWith('air_rail_spot') && rotation?.id.startsWith('axis_')
              ? rotation.id
              : undefined
          physical(pose, 'body', r.lead, cue)
        }
        hop = undefined
      } else if (before === 'air' || onDeck(before)) {
        const target = touchdown(r)
        physical(target, 'body', target === 'land_one_ski' ? input.steer || side : side)
      } else physical(r.support === 'wall' ? 'pipe_wall' : 'ride', 'body')
    }

    if (!changed && r.support !== 'air') {
      const set =
        input.roll && !input.spin
          ? 'flip_set_side_left'
          : input.flip
            ? input.flip > 0
              ? 'flip_set_back'
              : 'flip_set_front'
            : r.switch
              ? 'spin_set_switch_left'
              : 'spin_set_left'
      const winding =
        (input.spin || input.flip || input.roll) &&
        (input.jump ||
          (r.support === 'snow' &&
            graph.ids.has(set) &&
            kickers.some(
              (k) =>
                k.lip > r.s &&
                k.lip - r.s <= graph.state(set).seconds * r.vs &&
                Math.abs(r.x - k.x) <= k.width / 2,
            )))
      if (winding && onDeck(r.support) && input.spin) request('rail_spin_out_set_left', input.spin)
      else if (winding) request(set, input.spin || input.roll)
      else if (rotation && Math.abs(r.press) < 0.28) {
        if ((body?.id !== 'pivot_switch_left' && body?.id !== 'land_revert_left') || done(body))
          request('rotation_free')
      }
    }

    if (r.support === 'air') {
      const family = flightAxis(r, input)
      const turn = family && 'axis_' + family
      const direction = input.spin || input.roll
      // Let the initiated hop finish before accepting another axis.
      if (pending.get('rotation')?.edge.to === 'swap_yaw' || rotation?.id === 'swap_yaw') return commit()
      if (turn && turn !== rotation?.id) {
        // A lip may pass between samples. At the first measured angular impulse,
        // expose the code-only axis without inventing a missed wind-up clip.
        if (
          !request(turn, direction) &&
          !rotation &&
          (r.spin || r.flip || r.roll) &&
          graph.ids.has(turn) &&
          graph.state(turn).kind === 'code'
        ) {
          layers.rotation = graph.pose(turn, 0, direction)
        }
      } else if (!turn && rotation && !changed) request('rotation_free')
      const shape = !r.grab && input.style
      const gesture = shape && graph.state(shape).layer === 'hands'
      const grab = r.grab ? 'grab_' + r.grab : gesture ? shape : null
      const hand = hands && graph.state(hands.id)
      // A steer change tweaks the hold. Keep the reaching hand through release.
      const gripSide = hands?.mirror ? 1 : -1
      if (hand && hand.kind === 'shot') {
        if (done(hands)) {
          const reached = grab && grab === hand.of && graph.state(grab).reach === hand.id
          request(reached ? grab : 'hands_free', gripSide)
        }
      } else if (hand && hand.id !== grab) {
        request(hand.release ?? 'hands_free', gripSide)
        if (mask && mask.id === hand.tweak) request('overlay_off')
      } else if (!hand && grab && graph.ids.has(grab)) {
        // The stick and grab can arrive together, before the eased turn responds.
        const reachSide = Math.abs(input.steer) > 0.12 ? Math.sign(input.steer) : side
        request(graph.state(grab).reach ?? grab, reachSide, rotation?.id)
      } else if (hands && gesture && graph.state(hands.id).sides === 2 && Math.abs(input.steer) > 0.12) {
        hands.mirror = input.steer > 0
      } else if (hand?.tweak && side) request(hand.tweak, gripSide)
      if (!changed) {
        const spot = body && graph.edge(body.id, 'air_spot', r)
        const lead = spot
          ? spot.blend + (graph.ids.has('rotation_open') ? graph.state('rotation_open').seconds : 0)
          : 0
        const predicted = predict(r, lead)
        const releasing =
          hands && hand?.kind === 'shot' && hand.of && graph.state(hand.of).release === hands.id
        if (shape && !gesture && !hands) {
          if (body?.id !== shape && !request(shape)) request('air_neutral')
        } else if (body?.id === 'air_layout' && !turn && !grab) request('air_open')
        else if (predicted && (!hands || releasing) && !grab && (!turn || predicted !== 'air_spot')) {
          request(predicted, r.lead, releasing ? hands.id : rotation?.id)
        } else if ((turn || grab) && !hands && body?.id !== 'air_compact') request('air_compact')
        else if ((body?.id === 'air_compact' || rotation?.id.startsWith('axis_')) && !hands && !turn)
          request('rotation_open', side, rotation?.id)
        else if (done(body)) request('air_open')
      }
    } else if (!changed && onDeck(r.support)) {
      const swap = skiEvent(r, 'swap')
      if (swap) {
        bufferedSwap = true
        backSwap = swap.detail === 'back'
        hop = swap.detail === 'hop' && r.feature ? { feature: r.feature.id, lead: r.lead } : undefined
      }
      const base = sideways ? 'rail_slide_left' : r.support === 'rail' ? 'rail_5050' : 'box_straight'
      if (skiEvent(r, 'save')) request('rail_balance_save', r.lead)
      else if (bufferedSwap && !sideways) {
        sideways = request('box_pivot_left', r.lead)
        bufferedSwap = false
      } else if (
        bufferedSwap &&
        request(hop ? 'rail_front_swap' : backSwap ? 'rail_back_swap' : 'rail_surface_swap', r.lead)
      ) {
        bufferedSwap = false
      } else if (done(body) && !(body?.id === 'rail_front_swap' && input.jump))
        request(saved?.id ?? base, r.lead)
      else if (Math.abs(r.press) > 0.28) request(r.press > 0 ? 'nose_press' : 'tail_press')
      else if (body?.id === 'nose_press' || body?.id === 'tail_press') request(base, r.lead)
    } else if (!changed && r.support === 'wall') {
      if (input.jump) request('ride_to_crouch')
      else if (input.tuck) request('pipe_pump')
      else if (side) request('pipe_wall_turn_left')
      else if (body?.id !== 'pipe_wall') request('pipe_wall')
    } else if (!changed && r.support === 'snow') {
      if (r.s < 1 && !r.switch && r.speed < 0.05 && input.brake && !input.jump) {
        if (body?.id === 'gate_ready' || request('gate_ready')) return commit()
      }
      if (body?.id === 'gate_ready') {
        request('ready')
        return commit()
      }
      const target = riding(r, input)
      const pivot = skiEvent(r, 'pivot')
      if (skiEvent(r, 'stumble')) request('stumble_recover')
      if (reverse && !input.jump && !input.brake && !pivot) request('edge_change', input.steer || side)
      if (body?.id === 'pivot_switch_left' && !rotation && !done(body)) request('pivot_yaw')
      if (body?.id === 'land_revert_left' && !rotation && !done(body)) request('revert_yaw')
      if (pivot) {
        const butter = pivot.detail === 'nose' || pivot.detail === 'tail'
        request(butter ? `${pivot.detail}_butter_left` : 'pivot_switch_left', pivot.value)
      }
      const pipe = pipeSection(r.x, r.s)
      if (body?.id === 'pipe_drop_in' && pipe && pipe.side * r.vx < 0 && !done(body)) return commit()
      if (skiEvent(r, 'drop')) request('pipe_drop_in')
      else if (body?.id === 'pivot_switch_left' && !done(body) && !input.jump) return commit()
      else if (!r.switch && !input.jump && (input.stride || (input.skid && input.brake))) {
        const move = input.skid && input.brake ? 'wedge' : input.stride!
        if (body?.id === move) body.mirror = input.steer > 0
        else if (!request(move, input.steer)) request('ride')
      } else if (body?.id === 'wedge' && !input.brake) request('wedge_out')
      else if (body?.id === 'wedge_stop_in' || body?.id === 'wedge_brake') {
        if (!input.brake) request('wedge_out')
        else if (r.speed < 0.05) request('ready')
        else if (done(body)) request('wedge_brake')
      } else if (brake && !side && !r.switch && r.speed < 8 && request('wedge_stop_in')) return commit()
      else if (body?.id === 'ready' && !r.switch && startSpeed < 0.05 && !input.brake && input.tuck && !input.jump) {
        // Physics already added this tick's drive. Judge the push at the
        // speed the skier had when the poles planted.
        const push = graph.edge('ready', 'push_start', { ...r, speed: startSpeed })
        if (push) {
          apply({ edge: push, side })
          layers.launch = graph.pose('push_start', push.blend)
        }
      } else if (
        !input.jump && !input.brake && !r.switch && target === 'tuck' && r.speed < 10 &&
        (body?.id === 'double_pole' || body?.id === 'ride' || body?.id === 'push_start')
      ) {
        if (body.id !== 'double_pole') request('double_pole')
      } else if (input.jump && Math.abs(r.press) <= 0.28) {
        if (body && graph.state(body.id).group === 'land') request('crouch')
        else if (body?.id === 'ride_to_crouch') {
          if (done(body)) request('crouch')
        } else if (body?.id !== 'crouch') request('ride_to_crouch')
      } else if (brake) {
        // Keep the loaded side through the slide and the release, even
        // when the stick crosses neutral while the skis are sideways.
        request(side ? 'hockey_stop_left' : 'speed_check_left', input.steer || r.turn)
      } else if (input.brake && body?.id === 'speed_check_left' && body.elapsed > 0.22)
        request('hockey_stop_left', body.mirror ? 1 : -1)
      else if (input.brake && body?.id === 'hockey_stop_left' && r.speed > 0.05) {
        if (done(body)) request('brake_slide_left', body.mirror ? 1 : -1)
      } else if (body?.id === 'brake_slide_left') {
        if (!input.brake || r.speed < 0.05) request('brake_out_left', body.mirror ? 1 : -1)
      } else if (saved && (done(body) || body?.id === 'crouch' || body?.id === 'ride_to_crouch')) {
        if (!request(saved.id)) request(target)
      } else if (body?.id === target) {
        if (graph.state(target).sides === 2) body.mirror = side > 0
      } else if (!request(target)) request('ride')
      if (skiEvent(r, 'finish')) request('finish_raise')
      else if (edgeChange) request('pole_plant_left')
    }
    if (switched) request('switch_look_left', r.lead)
    if (mask && !changed) {
      if (done(mask)) request('overlay_off')
      const grip = graph.state(mask.id).of
      if (grip && !side && layers.hands?.id === grip) request('overlay_off')
    }
    commit()
  }
  return { layers, history, ids: graph.ids, step }
}
