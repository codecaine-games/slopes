import { Euler, MathUtils, Quaternion, Vector3 } from 'three'
import { skiEvent, type Controls, type Layers, type Rider } from '../contracts'
import { LENGTH } from '../course'
import { trackMotion } from './response'
import type { bindRig } from './rig'
import graph from '../data/graph.json'

const { clamp, lerp, smoothstep } = MathUtils

export function animator(rig: ReturnType<typeof bindRig>) {
  const { hips, shoulders, tilt } = rig
  const angles = new Euler(0, 0, 0, 'ZXY')
  const look = new Quaternion()
  const grip = new Vector3()
  const pole = new Vector3()
  const goal = new Vector3()
  const across = new Vector3()
  const measure = trackMotion()
  let tuck = 0,
    skid = 0,
    safety = 0,
    mute = 0,
    tail = 0,
    rail = 0,
    down = 0
  let previous = -1
  let reverse = 0,
    lead = 0,
    turn = 0,
    flight = 0,
    rotation = 0,
    inversion = 0,
    lateral = 0,
    spin = 0,
    load = 0,
    pop = 0,
    heavy = 0
  let angulation = 0,
    edging = 0,
    carve = 0,
    balance = 0
  let grabbingSide = 1,
    fallSide = 1,
    wedge = 0
  return (r: Rider, input: Controls, layers: Layers, dt: number) => {
    const shot = layers.interrupt ?? layers.body
    const body = shot?.id ?? ''
    const age = shot?.elapsed ?? 0
    const time = r.time
    const fallen = r.support === 'fallen'
    const air = r.support === 'air'
    const grind = r.support === 'rail' || r.support === 'box'
    const reset = previous < 0 || time < previous || time - previous > 0.3 || !!skiEvent(r, 'reset')
    previous = time
    const fade = reset ? 1 : 1 - Math.exp(-16 * dt)
    const motion = measure(r, input, reset)
    const rising = body === 'get_up_side' || body === 'slide_pop_up_left'
    const rise = rising ? smoothstep(age, 0.04, body === 'get_up_side' ? 1.45 : 0.72) : 1
    const sitting = body === 'sit'
    if (fallen || rising || reset) fallSide = layers.interrupt && !layers.interrupt.mirror ? -1 : 1
    down = sitting
      ? 0
      : fallen
        ? smoothstep(r.fallTime, 0, 0.38)
        : rising
          ? 1 - rise
          : down * (reset ? 0 : Math.exp(-6 * dt))
    rig.floorContact = down
    // Keep both running edges planted as the tips converge. Closing
    // the wedge early must not take a partial stance straight to full.
    wedge = lerp(wedge, Number(body.startsWith('wedge') && body !== 'wedge_out'), fade)
    const brace = 4 * rise * (1 - rise)
    rail = lerp(rail, Number(grind), fade)
    tuck = lerp(
      tuck,
      Number(!air && !grind && !fallen && !r.switch && input.tuck) * (input.tuckDepth ?? 1),
      fade,
    )
    skid = lerp(
      skid,
      Number(!air && !grind && !fallen && (input.brake || input.skid)) *
        (input.skid ? 1 : (input.brakeDepth ?? 1)),
      fade,
    )
    safety = lerp(safety, Number(r.grab === 'safety'), fade)
    // Both cross-body grabs use the same reach if the motion pack is absent.
    mute = lerp(mute, Number(r.grab === 'mute' || r.grab === 'critical'), fade)
    tail = lerp(tail, Number(r.grab === 'tail'), fade)
    const grab = safety + mute + tail
    // Draft 1 used right-hand grabs. Draft 2 authors every source on the left.
    if (reset) grabbingSide = 1
    if (r.grab) grabbingSide = (graph.schema === 1 ? -1 : 1) * (layers.hands?.mirror ? -1 : 1)
    const speed = clamp(r.speed / 14, 0, 1)
    const pace = smoothstep(r.speed, 4, 30)
    const cycle = Math.sin(3.4 * time) + 0.35 * Math.sin(7.2 * time)
    lead = lerp(lead, grind ? Math.sin(r.yaw - Math.atan2(r.vx, r.vs)) : 0, fade)
    balance = lerp(balance, clamp(r.balance, -1, 1), fade)
    // Tip onto the new edges first. The hips follow, then settle over the outside ski.
    const pressure = air || fallen || grind ? 0 : r.lean * (r.switch ? -1 : 1)
    edging = lerp(edging, pressure, reset ? 1 : 1 - Math.exp(-28 * dt))
    carve = lerp(carve, edging, reset ? 1 : 1 - Math.exp(-12 * dt))
    const edge = Math.abs(carve)
    // Release some angulation as the skis flatten. Dropping it all at
    // once winds the jacket back into the old turn while the hips cross.
    // The knees lead. Drop the hip and reach out with the inside glove
    // while the upper body counters the turn.
    const carving = body === 'carve_left' || body === 'carve_deep_left'
    const edgeLoad = carving ? 1 : body === 'edge_change' ? 0.5 : 0
    angulation = lerp(angulation, edgeLoad * (0.6 + 0.4 * pace), fade)
    const lean = carve * angulation
    const depth = Math.abs(lean)
    // Passing 90 degrees during a spin is not a switch stance. Only look
    // back over the shoulder once the angular input has been released.
    reverse = lerp(reverse, Number(r.switch && !grind && !fallen && Math.abs(motion.yaw) < 0.1), fade)
    turn = lerp(turn, air ? motion.yaw : r.turn, fade)
    rotation = lerp(rotation, motion.yaw, fade)
    inversion = lerp(inversion, motion.flip, fade)
    lateral = lerp(lateral, motion.roll, fade)
    const spot = Number(body.endsWith('_spot') || body === 'air_rail_spot_left')
    flight = lerp(flight, air ? smoothstep(r.airTime, 0.045, 0.21) * (1 - 0.85 * spot) : 0, fade)
    spin = lerp(
      spin,
      flight * Math.max(Math.abs(motion.yaw), Math.abs(motion.flip), Math.abs(motion.roll)),
      fade,
    )
    load = lerp(load, r.load, fade)
    pop = lerp(pop, air ? 1 - smoothstep(r.airTime, 0.02, 0.15) : 0, fade)
    const clean = body === 'land_clean' || body === 'land_switch'
    const land =
      body.startsWith('land_') || body === 'stumble_recover'
        ? Math.sin(Math.PI * clamp(age / (clean ? 0.32 : 0.52), 0, 1))
        : 0
    heavy = lerp(heavy, land * (clean ? 0.46 : 1), fade)
    const flop = fallen ? Math.sin(Math.PI * clamp(r.fallTime / 0.48, 0, 1)) : 0
    const finish =
      r.finished || layers.overlay?.id === 'finish_raise' ? 1 : smoothstep(r.s, LENGTH - 8, LENGTH)
    const swing = Math.sin(8 * time) * (0.014 * speed + 0.1 * rail + 0.18 * flop)
    const free = flight * (1 - grab)
    const tip = free * inversion
    const cant = free * lateral
    const squeeze = motion.compression * (1 - down)
    const compress = Math.max(
      (0.12 + 0.125 * pace) * tuck,
      0.16 * brace,
      0.24 * load,
      0.21 * heavy,
      0.08 * skid,
      0.13 * rail,
      0.17 * flight + 0.09 * spin,
      0.34 * grab,
    )
    const height =
      0.85 - 0.05 * pace - 0.16 * edge - 0.22 * depth - compress - squeeze + 0.042 * pop + 0.008 * cycle
    const bank =
      0.35 * carve +
      0.46 * lean +
      0.3 * balance +
      0.29 * cant -
      grabbingSide * (0.43 * safety + 0.34 * mute + 0.24 * tail)
    const fold = Math.max(
      (0.56 + 0.37 * pace) * tuck,
      0.58 * brace,
      0.1 * speed + 0.16 * edge,
      0.48 * load,
      0.52 * heavy,
      0.28 * flight + 0.31 * spin - 0.18 * tip,
      0.86 * (safety + mute),
    )
    const twist =
      lead * 0.88 +
      1.01 * reverse +
      0.48 * carve -
      0.33 * lean -
      0.58 * rotation * free -
      grabbingSide * (0.76 * mute - 0.88 * tail)
    const fallRoll = fallSide * down * (1.44 + 0.1 * flop - 0.28 * brace)
    hips.set(
      lerp(-0.4 * carve - 0.27 * lean - 0.17 * balance - 0.07 * cant, -0.49 * fallSide, down),
      lerp(clamp(height, 0.45, 0.87), 0.23, down),
      lerp(-0.56 * compress - 0.45 * squeeze - 0.05 * edge + 0.18 * r.press - 0.16 * tail, -0.21, down),
    )
    if (sitting) hips.set(0, 0.24, -0.49)
    tilt.setFromEuler(angles.set(0.5 * fold, 0.21 * twist, 0.25 * bank + 0.14 * carve + fallRoll))
    shoulders.setFromEuler(
      angles.set(
        fold + 0.72 * squeeze - 0.14 * tail + 0.018 * cycle + 0.22 * flop,
        twist,
        bank + fallRoll - 0.1 * Math.sin(5 * time) * rail,
      ),
    )
    look.setFromEuler(
      angles.set(
        0.24 * fold - 0.04 - 0.32 * tip,
        twist * 0.55 + lead * 0.82 + reverse * 1.52 - 0.4 * turn,
        0.36 * bank + 0.18 * cant + fallRoll * 0.89,
      ),
    )
    rig.bend(look)

    // Contact points are independent. Edge the skis about their inside
    // edges and stagger the feet as the outside leg takes the load.
    let width =
      0.19 + 0.09 * wedge + 0.055 * skid + 0.065 * rail - 0.064 * tuck + flight * (0.058 - 0.11 * spin)
    if (r.feature?.kind === 'rail') {
      // A swap passes through a parallel stance. Bring both ski centres
      // over the deck as they turn down the rail, then spread out again.
      const parallel = 1 - smoothstep(Math.abs(Math.sin(r.yaw)), 0, 0.7)
      width = lerp(width, Math.min(width, r.feature.width / 2), parallel * rail)
    }
    for (let i = 0; i < rig.sides.length; i++) {
      const side = rig.sides[i]
      const { sign, ski, binding } = side
      const opposite = sign !== grabbingSide
      const lift = air ? (opposite ? 0.24 * mute : 0.23 * safety + 0.15 * tail + 0.07 * mute) : 0
      const roll = (0.58 + 0.2 * pace + 0.37 * angulation) * edging + fallSide * down * 1.36
      const pitch = air
        ? (opposite ? -0.31 * mute : 0.99 * tail + 0.18 * safety) +
          free * (opposite ? 0.055 : -0.055) +
          0.12 * tip
        : 0
      const yaw = air ? -sign * 0.32 * mute + sign * 0.25 * tail : -sign * 0.24 * wedge
      ski.setFromEuler(angles.set(pitch, yaw, roll))
      binding.set(
        lerp(sign * width, 0.075 * fallSide + 0.02 * sign, down),
        0.067 * Math.abs(Math.sin(roll)) + lift + (sign === fallSide ? 0.25 * down : 0),
        lerp(
          -sign * (0.135 * carve + 0.12 * reverse + 0.09 * free * rotation) +
            0.069 * flight * (opposite ? -1 : 1) +
            0.15 * safety,
          sign * fallSide * 0.17,
          down,
        ),
      )
      if (!air && !fallen && r.press !== 0) {
        // Stagger moves a boot along the pitched base. Each edged ski also
        // loses a fraction of its vertical flex as the bend tilts sideways.
        const pitchOffset = r.feature ? 0.12 : 0.16
        const bend = r.press > 0 ? 0.09 : 0.055
        const flex = bend * (1 - Math.cos(roll)) * (0.5 - 0.2 * sign * r.lean)
        binding.y += binding.z * r.press * pitchOffset + Math.abs(r.press) * flex
      }
      side.plant(sign * (0.14 + 0.38 * grab) - 0.44 * edging)
    }

    for (let i = 0; i < rig.sides.length; i++) {
      const { sign, hold } = rig.sides[i]
      const right = sign === -1
      const inside = Math.max(0, -sign * carve)
      const outside = Math.max(0, sign * carve)
      const counter = sign * (edging - carve + 0.55 * balance + 0.4 * cant)
      const sweep = sign * (sign === grabbingSide ? free : flight) * rotation
      const spread = Math.max(
        rail,
        skid * 0.7,
        inside * 0.68,
        flight * (1 - spin),
        heavy,
        flop,
        finish,
        sign === grabbingSide ? 0 : grab,
      )
      const close = Math.max(tuck * (1 - 0.76 * edge), spin * (1 - grab))
      // Express the grips relative to the jacket so they follow a twist.
      grip
        .set(
          sign * (0.39 + 0.32 * spread - 0.23 * close),
          0.15 + 0.32 * spread + 0.46 * finish - 0.44 * inside + sign * swing + 0.2 * counter + 0.1 * sweep,
          0.39 - 0.22 * spread + 0.12 * close - 0.15 * load + 0.12 * outside - 0.16 * sweep - 0.11 * tip,
        )
        .applyQuaternion(shoulders)
        .add(hips)
      grip.y += (0.28 + 0.22 * pace) * tuck - 0.38 * squeeze
      grip.z += (0.13 + 0.2 * pace) * tuck * (1 - edge)
      grip.lerp(goal.set(hips.x + sign * 0.57, 0.11, 0.16), smoothstep(inside * angulation, 0, 0.85))
      const lower = sign === -fallSide
      grip.lerp(goal.set(fallSide * (lower ? -0.94 : -0.74), lower ? 0.18 : 0.52, lower ? 0.44 : -0.46), down)
      if (lower) grip.lerp(goal.set(-0.65 * fallSide, 0.16, 0.25), brace)
      const plant =
        layers.overlay?.id === 'pole_plant_left' && right === layers.overlay.mirror
          ? Math.sin(Math.PI * clamp(layers.overlay.elapsed / 0.4, 0, 1))
          : 0
      grip.lerp(goal.set(sign * 0.5, 0.96, 0.52), plant)
      if (sign === grabbingSide && grab > 0) {
        // Blend points in the two ski frames. A direct safety-to-mute
        // change travels across the bindings instead of jumping between skis.
        const near = right ? rig.right : rig.left
        const far = right ? rig.left : rig.right
        const same = safety + tail
        goal
          .set(sign * 0.065, 0.025, same > 0 ? (-0.53 * tail) / same : 0)
          .applyQuaternion(near.ski)
          .add(near.binding)
        across
          .set(-sign * 0.065, 0.025, 0.35)
          .applyQuaternion(far.ski)
          .add(far.binding)
        grip
          .multiplyScalar(1 - grab)
          .addScaledVector(goal, same)
          .addScaledVector(across, mute)
      }
      const drag = Math.max(speed, spread, close, load, reverse, down)
      pole.set(
        sign * (0.42 + 0.28 * spread - 0.25 * close + 0.18 * inside - 0.18 * counter),
        -0.87 + 0.39 * drag + 0.36 * close + 0.58 * down,
        -0.25 - 0.72 * drag + sign * swing,
      )
      pole.lerp(goal.set(sign * 0.39, -1, 0.26), plant)
      if (sign === grabbingSide) pole.lerp(goal.set(sign * 0.49, 0.35, -1), grab)
      // Keep the metal tip above the contact plane while reaching out.
      if (!air && pole.normalize().y < -grip.y / 1.08) {
        const drop = clamp(grip.y / 1.08, 0, 0.995)
        pole.y = (-Math.hypot(pole.x, pole.z) * drop) / Math.sqrt(1 - drop * drop)
      }
      hold(grip, pole, tuck)
    }
  }
}
