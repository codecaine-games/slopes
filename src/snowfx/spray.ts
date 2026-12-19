import * as T from 'three'
import type { Rider } from '../contracts'
import { snowHeight } from '../course'
import { sunDir } from '../lighting/sun'
import { contact, contactSample, onSnow, randomStream, resetEvent } from './contact'
import { instances, write4, sprayCapacity as capacity } from './air/instances'
import type { powder } from './powder'
import { drift, windSample, speed as windSpeed } from './wind'

export function spray(scene: T.Scene, shared: ReturnType<typeof powder>) {
  const batch = instances(scene, shared, capacity)
  // The two spray draws share a ceiling of 5,600 + 576 triangles.
  const footprint = instances(scene, shared, 288, 'shadow')
  const pool = Array.from({ length: capacity }, () => ({
    x: 0,
    s: 0,
    y: 0,
    vx: 0,
    vs: 0,
    vy: 0,
    birth: 0,
    slopeX: 0,
    slopeS: 0,
    drag: 0,
    burst: false,
    touchdown: 0,
    bounce: 0,
    life: 0,
    opacity: 0,
    size: 0,
    seed: 0,
    angle: 0,
    tile: 0,
    cohesion: 0,
    ceiling: 0,
    settle: false,
    curl: 0,
    heading: 0,
    launchX: 0,
    launchS: 0,
    scale: 0,
  }))
  const sample = contactSample()
  const random = randomStream(0)
  let cursor = 0,
    last = -1,
    nextClod = 0,
    remainder = 0
  function reset() {
    for (let i = 0; i < capacity; i++) pool[i].life = 0
    cursor = nextClod = remainder = 0
  }
  function emit(r: Rider, power: number, amount: number, burst: boolean, elapsed: number) {
    const { dx, ds, outside, skid } = contact(r, sample)
    const fallen = r.support === 'fallen'
    const hard = T.MathUtils.smoothstep(Math.abs(r.lean), 0.64, 0.84)
    // Keep the tail of a light turn low. On edge, entrain the fines
    // in the turbulent air passing over the loaded ski.
    const load = T.MathUtils.smoothstep(power, 0.32, 0.95)
    const tick = Math.round(r.time * 120)
    random.reset(185 + tick * 65537 + (burst ? 87 : 0))
    // A level landing still meets one edge first. Seed that imbalance
    // once at contact and let a deliberate lean override it.
    const landing = burst && !fallen
    const bias = landing
      ? T.MathUtils.clamp(0.52 * r.lean + (random() < 0.5 ? -0.12 : 0.12), -0.32, 0.32)
      : 0
    const puffShare = landing ? 0.31 : burst ? 0.28 : 0.17 + 0.18 * skid
    const split = 0.5 - bias
    const wall = skid * skid * T.MathUtils.smoothstep(r.speed, 0, 6)
    // The velocity on release is relative to the inclined bed, so a plume
    // does not disappear into the ramp or hover above a steep landing.
    const slopeX = snowHeight(r.x + 0.5, r.s) - snowHeight(r.x - 0.5, r.s)
    const slopeS = snowHeight(r.x, r.s + 0.5) - snowHeight(r.x, r.s - 0.5)
    for (let i = 0; i < amount; i++) {
      const p = pool[cursor++ % capacity]
      const type = random()
      const puff = type < puffShare
      const chip = !puff && type > 0.88
      const side = !burst && outside && random() < 0.82 ? outside : random() > split ? 1 : -1
      const skirt = landing && type < 0.105
      const strand = landing && type >= 0.275 && puff
      const energy = power * (side === outside || burst || skid > 0.55 ? 1 : 0.46)
      // Spread pressure over the running edge. Its maximum trails the boot
      // slightly. Shed a low skirt at both ends of the ski.
      const lag = random() * elapsed
      const loaded = !burst && side === outside
      const across = fallen
        ? side * (0.42 + 0.36 * random())
        : skirt ? (random() - 0.5) * 0.64
        : side * (0.21 + random() * 0.043) + (random() - 0.5) * 1.4 * skid
      const edge = burst ? (random() - 0.5) * 1.45 : random() * 1.46 - 0.81
      const pressure = 1 - T.MathUtils.smoothstep(Math.abs(edge + 0.14), 0.08, 0.83)
      const along = edge * (burst ? 1 : 1 - skid) - r.speed * lag
      p.launchX = dx * r.speed
      p.launchS = ds * r.speed
      p.birth = r.time - lag
      p.x = r.x + ds * across + dx * along
      p.s = r.s - dx * across + ds * along
      p.y = snowHeight(p.x, p.s) + 0.018 + random() * 0.026
      p.slopeX = slopeX
      p.slopeS = slopeS
      const azimuth = random() * Math.PI * 2
      const variation = 0.22 + 0.78 * random()
      const kick = variation * energy
      let outward: number, forward: number, lift: number
      let mist = false
      p.bounce = 0
      p.ceiling = burst || !puff ? 0 : 1 + 0.3 * hard
      if (fallen) {
        // A broadside impact ploughs two low banks. The heavy pieces
        // roll out of the banks and skip once before coming to rest.
        outward = side * (1.75 + kick * 4.45)
        forward = r.speed * (0.78 + 0.51 * random()) + 2.4 * kick * Math.sin(azimuth)
        lift = 0.49 + energy * (0.63 + 1.58 * random())
        p.seed = random()
        if (chip && p.seed > 0.91) p.bounce = 0.56 * lift / 9.81
        if (puff) p.ceiling = 0.82
      } else if (burst) {
        // The layer between the bases shears along the slope. Give it a
        // continuous range of signed speeds through zero. The upper fan
        // opens faster on the loaded side and breaks into fine streaks.
        p.seed = random()
        const spread = energy * (1 + side * bias)
        outward = skirt ? (p.seed - 0.5) * 5.6 * energy
          : side * spread * (0.16 + 6.55 * variation)
        forward = r.speed * (0.86 + 0.33 * random()) + Math.sin(azimuth) * kick * 2
        lift = skirt ? 0.45 + 1.8 * kick
          : 0.38 + spread * (1.55 + 3.35 * p.seed + (strand ? 0.65 : 0))
      } else {
        // The packed sheet peels off sideways and back in the ski frame.
        // Fines carry more speed at launch and lose it faster than chips.
        p.seed = random()
        mist = loaded && puff && p.seed > 0.56
        const shard = loaded && chip && p.seed > 0.84
        const crest = loaded ? pressure * energy : 0
        const tail = loaded ? 1 - T.MathUtils.smoothstep(edge, -0.77, -0.34) : 0
        const spread = loaded ? energy * (1.8 + 0.97 * pressure) : 0
        outward = side * (0.31 + Math.min(4.4, r.speed * 0.29) * kick + spread + wall * 2)
        // Fines leaving the running edge keep more speed down the slope.
        // The tail sheds a slower skirt that falls behind the ski.
        const carry = mist || shard
          ? 1.025 + 0.18 * variation
          : loaded && puff
            ? 0.86 + 0.17 * variation + 0.06 * pressure
            : 0.46 + 0.36 * random() + 0.18 * crest
        forward = r.speed * (carry - 0.42 * tail) + wall * (3 + 5 * random())
        const loft = mist ? T.MathUtils.smoothstep(p.seed, 0.63, 0.91) : 0
        lift = mist || shard
          ? Math.sqrt(energy) * (2.58 + 1.52 * variation + 0.9 * pressure + (shard ? 2.38 : 1.8 * loft))
          : 0.18 + energy * (0.37 + 1.46 * random() + wall * 1.6) +
            crest * (1.66 + 0.83 * variation)
        if (mist) {
          // The airborne sheet keeps its momentum past the ski tail.
          // Only the settling fraction should immediately fall behind it.
          forward += Math.min(4.4, 0.25 * r.speed) * (1 - tail) + 0.175 * r.speed * tail * load
          lift *= 0.83 + 0.09 * hard + load * (0.07 + 0.2 * loft)
          // Keep the rising sheet with the bank. Adding a second kick
          // to the fastest fines used to open a gap above the skis.
          outward = side * (0.75 + Math.sqrt(energy) * (5.03 + 2.50 * variation) + wall * 2)
        }
        // Meter the heavy pieces by time on edge, independently of the
        // density of fines. Retain forward speed through the leading bank.
        if (loaded && chip && !shard && energy > 0.55 && tick >= nextClod) {
          nextClod = tick + 4
          forward = r.speed * (1.14 + 0.16 * p.seed)
          outward = side * Math.sqrt(energy) * (5.1 + 3.5 * variation)
          lift = Math.sqrt(energy) * (2.03 + 1.23 * p.seed)
          p.bounce = (2 * 0.31 * lift) / 9.81
        }
      }
      p.cohesion = puff && loaded
        ? T.MathUtils.smoothstep(energy, 0.2, 0.76) *
          (1 - skid) *
          (0.32 + 0.68 * T.MathUtils.smoothstep(edge, -0.76, -0.38))
        : 0
      // Fine grains entrained in the wake lose their forward momentum
      // quickly. Keep their launch positions spread along the whole ski.
      p.settle = p.cohesion > 0 && p.seed < 0.23
      if (p.settle) outward = side * (0.72 + Math.sqrt(energy) * (5.92 + 3.52 * variation))
      p.vx = ds * outward + dx * forward
      p.vs = -dx * outward + ds * forward
      p.vy = lift + p.vx * slopeX + p.vs * slopeS
      p.burst = burst
      p.drag = burst
        ? landing ? 1.75 + 1.65 * variation : 2.9
        : chip ? 0.96 : p.settle ? 3.1 + 2.7 * variation : puff ? 1.85 : 1.35
      // Estimate the time to return to the tangent plane under drag.
      const flight = (lift + Math.sqrt(lift * lift + 0.5)) / 9.81
      p.touchdown = flight / (1 + (p.drag * flight) / 6)
      p.curl = mist ? (0.48 + 0.52 * hard) * p.cohesion : 0
      if (p.cohesion) p.heading = Math.atan2(-dx * side, ds * side)
      p.life = burst ? 0.85 + 0.32 * random() : 0.32 + random() * 0.22 + 0.15 * energy
      if (puff && !burst) p.life *= mist ? 0.81 + 0.16 * load : 0.81
      if (p.settle) p.life = 0.94 + 0.1 * variation
      const variationAngle = random()
      p.angle = (variationAngle - 0.5) * (puff ? 1.43 : 6)
      p.scale = variationAngle ** 3
      p.size = puff
        ? (0.29 + 0.35 * energy + 0.14 * wall) * (0.61 + random() * 0.8)
        : chip
          ? 0.016 + random() ** 2 * 0.061
          : 0.007 + random() ** 2 * 0.016
      if (fallen) {
        p.life *= 0.55
        if (puff) p.size *= 1.12
      }
      if (mist || p.settle) {
        // Keep adjacent parcels overlapping as their paths diverge.
        p.size = 0.46 * p.size + 0.54 * (0.99 + 0.33 * load)
      }
      if (loaded && chip && !p.bounce && p.seed < 0.35) {
        p.size *= 1 + 1.1 * energy
      }
      if (p.bounce) {
        p.size = 0.105 + p.size * 0.94
        p.life = Math.min(0.79, p.touchdown + p.bounce + 0.21)
      }
      p.tile = puff ? Math.floor(random() * 4) : chip ? 7 : 6
      p.opacity = puff
        ? (0.21 + 0.61 * energy) * (burst ? 0.51 : mist ? 0.46 + 0.32 * load : loaded ? 0.59 : 1)
        : 0.63 + random() * 0.37
      // An edged carve sheds its spray from the loaded ski. A broad
      // skid still throws both ways as the skis turn across the run.
      if (!burst && puff && !loaded && outside) p.opacity *= wall
      if (landing && puff) {
        if (strand) {
          // Reuse the draw from the seeded stream. Reserve a quarter of
          // these paths for single facets above the landing skirt.
          if (p.tile === 0) {
            p.tile = 6
            p.size = 0.018 + 0.013 * variationAngle
            p.opacity = 0.96
          } else {
            p.tile = 4
            p.scale = variationAngle
            p.size *= 0.82 + 0.68 * variation
          }
        } else if (skirt) {
          p.angle *= 0.25
          p.size *= 1.32
          p.scale = 0
        } else {
          p.angle = side * (0.28 + 0.45 * variationAngle)
          p.size *= 0.93 + 0.65 * variationAngle
        }
      }
    }
  }
  function impact(r: Rider, force: number) {
    if (r.feature || r.support === 'box' || r.support === 'rail') return
    const fallen = r.support === 'fallen'
    const power = Math.min(1.35, fallen ? 0.35 + force / 10 : force / 7.3)
    emit(r, power, Math.floor((fallen ? 570 : 435) * power), true, 0)
  }
  const wind = windSample()
  function frame(r: Rider) {
    const dt = Math.max(0, Math.min(1 / 24, r.time - last))
    if (r.time < last || resetEvent(r)) reset()
    last = r.time
    if (r.support === 'fallen') {
      // Each new contact during the tumble throws a short pulse.
      // The initial crash already emitted the first one in impact().
      const beat = r.fallTime * 7
      if (beat >= 1 && beat % 1 < dt * 7 && onSnow(r) && r.speed > 1) {
        const power = Math.min(0.92, r.speed * 0.104)
        emit(r, power, Math.floor(160 * power), true, dt)
      }
    } else if (onSnow(r) && r.speed > 0.3 && dt > 0) {
      const { edge, speed, skid } = contact(r, sample)
      const power =
        Math.min(1, 0.075 + 1.86 * edge + 1.32 * skid) *
        (0.7 + speed * 0.3) *
        T.MathUtils.smoothstep(r.speed, 0, 7)
      remainder += (r.speed * 7 + speed * power * (2720 + 680 * skid)) * dt
      const amount = Math.floor(remainder)
      remainder -= amount
      emit(r, power, amount, false, dt)
    }
    // Analytical advection from the emission tick. Air drag slows fines
    // while the heavier crystals continue on short ballistic arcs.
    drift(r.time, wind)
    const heading = Math.atan2(r.vx, r.vs)
    const acrossX = Math.cos(heading), acrossS = -Math.sin(heading)
    shared.uniforms.eddy.value.set(acrossX, acrossS, r.time)
    for (let i = 0; i < capacity; i++) {
      const p = pool[i]
      const age = r.time - p.birth
      if (age < 0 || age >= p.life) continue
      // Tiny crystals sink on first contact. Allow for curvature of the
      // bed beyond the release tangent, then stop sampling buried grains.
      const sinking = p.tile === 6 && !p.burst ? age - p.touchdown : 0
      if (sinking >= 0.12) continue
      const u = age / p.life
      const ice = p.tile >= 6
      const chip = p.tile === 7
      const t = -Math.expm1(-p.drag * age) / p.drag
      const carry = p.bounce ? 0 : (age - t) * windSpeed * (chip ? 0.15 : 1)
      const rolling = chip ? Math.max(0, age - p.touchdown) : 0
      // Enter the snow at the ballistic speed, then lose momentum to
      // rolling friction. Integrate from birth for frame-rate independence.
      const hop = Math.min(rolling, p.bounce)
      const slide = rolling > 0
        ? Math.exp(-p.drag * p.touchdown) *
          (p.bounce ? 0.42 * hop * (1 - 0.5 * hop / p.bounce) : -Math.expm1(-15 * rolling) / 15)
        : 0
      const travel = rolling > 0 ? -Math.expm1(-p.drag * p.touchdown) / p.drag + slide : t
      // Flow rolls back over the lip on hard turns. Bend the horizontal
      // trajectory along the outward normal without adding vertical lift.
      const hook = p.curl * 0.48 * T.MathUtils.smoothstep(age, 0.14, 0.43)
      const hookX = hook && hook * Math.cos(p.heading)
      const hookS = hook && hook * Math.sin(p.heading)
      const x = p.x + p.vx * travel + wind.x * carry - hookX
      const s = p.s + p.vs * travel - wind.z * carry - hookS
      const d2 = (x - r.x) ** 2 + (s - r.s) ** 2
      // A landing stays at the impact site even after the skier leaves.
      if (!p.burst && !p.settle && d2 > 25) continue
      // These grains only contribute to the packed sheet and its shadow.
      // Skip the bed lookup once both have dispersed.
      const packedOnly = p.cohesion > 0 && p.seed <= 0.56 && !p.settle
      if (packedOnly && (age >= 0.32 || d2 >= 3.24)) continue
      // Give the boot time to clear the new sheet. Previously the full
      // width of a dense card appeared on its first rendered frame.
      let release = p.burst ? 1 : T.MathUtils.smoothstep(age, 0, ice ? 0.018 : 0.045)
      if (sinking > 0.05) release *= 1 - T.MathUtils.smoothstep(sinking, 0.05, 0.12)
      if (r.support === 'fallen') {
        // Keep a moving channel through the spray along the slide.
        const side = (x - r.x) * acrossX + (s - r.s) * acrossS
        release *= T.MathUtils.smoothstep(side * side + 0.12 * d2, 0.08, 0.65)
      }
      const fade = release *
        (1 - T.MathUtils.smoothstep(u, chip || p.burst ? 0.48 : 0.28, 1)) *
        (p.burst || p.settle ? 1 : 1 - T.MathUtils.smoothstep(d2, 10, 25))
      if (p.opacity * fade < 0.003) continue
      const y =
        p.y +
        p.vy * t -
        ((ice ? 9.81 : p.burst ? 5.3 : 10.8) / p.drag) * (age - t) +
        (travel - t) * (p.vx * p.slopeX + p.vs * p.slopeS) +
        carry * (wind.x * p.slopeX - wind.z * p.slopeS)
      const bed = snowHeight(x, s)
      // Follow the local bed on the short second arc. Both translation
      // and rotation stop at the end of that arc, even on a paused frame.
      let above = y - bed - hookX * p.slopeX - hookS * p.slopeS
      // Mix into the wake over the first quarter second. Turbulence
      // supports fines above the local bed until the eddy loses energy.
      if (p.settle) {
        const loft = p.cohesion * (0.36 + 0.59 * p.scale)
        // Beyond the main wake let the last fines skim the bed.
        const lift = (0.28 + loft) * (1 - T.MathUtils.smoothstep(age, 0.39, 0.78)) *
          (1 - T.MathUtils.smoothstep(d2, 64, 100))
        const layer = lift + 0.12 * (1 - u)
        above = T.MathUtils.lerp(above, layer, T.MathUtils.smoothstep(age, 0.09, 0.28))
      }
      if (p.bounce) {
        const contact = T.MathUtils.smoothstep(age, 0.8 * p.touchdown, p.touchdown)
        above = T.MathUtils.lerp(above, p.size * 0.35, contact) + 0.5 * 9.81 * hop * (p.bounce - hop)
      }
      // Heavy fragments slide and roll on the bed after touchdown. Their
      // apparent diameter shrinks as they settle into the groomer ridges.
      const roll = chip ? Math.max(0, p.size * 0.35 - above) : 0
      const height = above + roll
      if (height < -0.02) continue
      const opacity = p.opacity * fade * (chip ? 1 : T.MathUtils.smoothstep(height, -0.02, 0.028))
      const size = p.size * (ice ? 1 - Math.min(0.52, roll) : 0.36 + 1.1 * Math.sqrt(u))
      const spinAge = p.bounce ? age - rolling + hop : age
      const spin = p.angle * (1 + spinAge / p.life) + (slide ? (slide * Math.hypot(p.vx, p.vs)) / p.size : 0)
      // Only impact clods leave trails, shadows and secondary puffs.
      // Loose ice from a carve scatters as individual grains.
      let alphaOut = opacity
      let vx = 0, vy = 0, vs = 0
      if (!ice || (p.burst && p.bounce)) {
        // Keep the dense streak within a ski length of the boot. Fines
        // leave the streak as they rise and disperse in the crosswind.
        const sheet = p.seed < 0.23 ? 0 : p.cohesion
        const packed = sheet * (1 - T.MathUtils.smoothstep(age, 0.065, 0.32)) *
          (1 - T.MathUtils.smoothstep(d2, 1.2, 3.24))
        if (p.bounce || packed > 0 || (p.burst && p.seed > 0.74)) {
          // Intersect the ray from each cluster with its local tangent, then
          // anchor the soft footprint to the terrain at that projected point.
          const incidence = sunDir.y - sunDir.x * p.slopeX + sunDir.z * p.slopeS
          const distance = height / Math.max(0.12, incidence)
          // A diffuse carve casts only a soft contact shadow. The
          // larger ballistic pieces retain their own impact shadows.
          const density = p.bounce ? (0.84 * fade) / (1 + 2.4 * height) : 0.17 * opacity
          const weight = p.burst
            ? density * (1 - T.MathUtils.smoothstep(distance, 3.5, 5.2))
            : 0.0055 * packed * fade * (1 - T.MathUtils.smoothstep(distance, 0.65, 1.95))
          if (weight > 0.003 && incidence > 0) {
            const sx = x - sunDir.x * distance
            const ss = s + sunDir.z * distance
            const width = p.bounce ? size * 0.84 + 0.09 * height : 0.41 + 0.51 * size + 0.43 * height
            const slot = footprint.reserve(weight)
            if (slot >= 0) {
              write4(footprint.values, slot, sx, snowHeight(sx, ss) + 0.025, -ss, 0)
              write4(footprint.values, slot + 4, 1.45 * width, width, 0, weight)
              write4(footprint.values, slot + 8, 0, 0, p.slopeX, p.slopeS)
            }
          }
        }
        // Airflow in the moving ski frame. Drag and dispersion gradually
        // release the alignment as the sheet breaks up into drifting snow.
        const stretch = (1 - p.drag * t) * (1 - u)
        vx = (p.vx - p.launchX) * stretch
        vs = (p.vs - p.launchS) * stretch
        vy = (p.vy - p.launchX * p.slopeX - p.launchS * p.slopeS - 9.81 * t) * stretch
        if (packed > 0.003) {
          // Tiles 8–11 reuse the four puff masks with a harder edge. The
          // two orientation fields hold the azimuth and rising tangent.
          const length = p.size * (1.12 + age * 1.14) * (1 - 0.22 * T.MathUtils.smoothstep(height, 0.27, 0.7))
          const alphaOut = packed * fade * (1 - 0.68 * T.MathUtils.smoothstep(height, 0.36, 0.94))
          const slot = batch.reserve(alphaOut)
          if (slot >= 0) {
            write4(batch.values, slot, x, bed + height, -s, height)
            write4(batch.values, slot + 4, length, length * (0.67 + p.seed * 0.26), p.heading, alphaOut)
            write4(batch.values, slot + 8, p.tile + 8, 0.63 - (2.2 + 2.8 * p.curl) * age, p.slopeX, p.slopeS)
            write4(batch.values, slot + 12, vx, vy, -vs, p.scale)
          }
        }
        // Keep the tail centred half a flight sample behind each clod.
        // Its end meets the ice even when the camera turns across the run.
        if (p.bounce && age < p.touchdown) {
          const flight = Math.min(age, 0.021)
          const back = flight * (1 - p.drag * t)
          const drop = (p.vy * (1 - p.drag * t) - 9.81 * t) * flight
          const weight = T.MathUtils.smoothstep(height, 0.04, 0.19)
          const alphaOut = 0.62 * weight * fade
          const slot = batch.reserve(alphaOut)
          if (slot >= 0) {
            write4(batch.values, slot, x - p.vx * back * 0.5, bed + height - drop * 0.5, -(s - p.vs * back * 0.5), height)
            write4(batch.values, slot + 4, Math.hypot(p.vx * back, drop, p.vs * back) * 1.4, p.size * 0.84, 0, alphaOut)
            write4(batch.values, slot + 8, 4, 1, p.slopeX, p.slopeS)
            write4(batch.values, slot + 12, p.vx * back, drop, -(p.vs * back), 1)
          }
        }
        // Peel off a short filament along the turning tangent. As the
        // plume slows, the prevailing wind catches its upper edge.
        if (p.curl && p.seed > 0.82) {
          const weight = T.MathUtils.smoothstep(height, 0.25, 0.68)
          const curl = T.MathUtils.smoothstep(age, 0.09, 0.36)
          const crystal = p.seed > 0.936
          const alphaOut = (crystal ? 0.94 : 0.13) * p.cohesion * weight * fade *
            (1 - T.MathUtils.smoothstep(height, crystal ? 1.06 : 0.75, crystal ? 1.85 : 1.4))
          const slot = batch.reserve(alphaOut)
          if (slot >= 0) {
            write4(batch.values, slot, x, bed + height, -s, height)
            if (crystal) {
              const radius = 0.016 + 0.012 * p.scale
              write4(batch.values, slot + 4, radius, radius, spin, alphaOut)
              write4(batch.values, slot + 8, 6, 0.41 + 0.58 * p.scale, p.slopeX, p.slopeS)
              write4(batch.values, slot + 12, vx, vy, -vs, p.scale)
            } else {
              write4(batch.values, slot + 4, p.size * (0.49 + 0.24 * curl), p.size * 0.15, p.heading, alphaOut)
              write4(batch.values, slot + 8, 4, 0, p.slopeX, p.slopeS)
              write4(batch.values, slot + 12, vx + wind.x * curl * 2, vy - 2.8 * curl, -(vs - wind.z * curl * 2), p.seed)
            }
          }
        }
        // A fraction of the fine grains falls out immediately and sits
        // over the groomer grooves while the rest hangs in the wake.
        if (p.settle && age < 0.4 && p.seed < 0.15) {
          const weight = T.MathUtils.smoothstep(age, 0, 0.08) *
            (1 - T.MathUtils.smoothstep(age, 0.11, 0.4))
          const span = 0.12 + 0.62 * p.scale
          const sx = p.x + Math.cos(p.heading) * span
          const ss = p.s + Math.sin(p.heading) * span
          const alphaOut = 0.52 * p.cohesion * weight
          const slot = batch.reserve(alphaOut)
          if (slot >= 0) {
            write4(batch.values, slot, sx, snowHeight(sx, ss) + 0.027, -ss, 0.027)
            write4(batch.values, slot + 4, 0.55 + span, 0.44, p.heading, alphaOut)
            write4(batch.values, slot + 8, 5, 0, p.slopeX, p.slopeS)
            write4(batch.values, slot + 12, 0, 0, -0, 1)
          }
        }
        // First contact kicks up a small puff at the impact site. Keep it
        // anchored there as the heavier piece continues on its second arc.
        if (p.bounce && rolling > 0 && rolling < 0.16) {
          const impactX = x - p.vx * slide
          const impactS = s - p.vs * slide
          const spread = 0.12 + 1.54 * rolling
          const weight = T.MathUtils.smoothstep(rolling, 0, 0.023) *
            (1 - T.MathUtils.smoothstep(rolling, 0.023, 0.16))
          const rise = 0.036 + 0.4 * rolling
          const alphaOut = 0.46 * weight * fade
          const slot = batch.reserve(alphaOut)
          if (slot >= 0) {
            write4(batch.values, slot, impactX, snowHeight(impactX, impactS) + rise, -impactS, rise)
            write4(batch.values, slot + 4, spread, spread * 0.61, p.angle, alphaOut)
            write4(batch.values, slot + 8, Math.floor(4 * p.seed), 0.2, p.slopeX, p.slopeS)
            write4(batch.values, slot + 12, 0, 0, -0, 1)
          }
        }
        // As the fan expands the same mass of loose powder covers a
        // larger area. Leave a translucent veil above the solid crest.
        if (packedOnly) continue
        // Behind the bank only a thin dusting follows the full eddy.
        const wake = p.settle ? 0.49 - 0.33 * T.MathUtils.smoothstep(d2, 10, 25) : 1
        const loose = opacity * (1 - 0.56 * packed) * wake
        const thinning = p.ceiling ? T.MathUtils.smoothstep(height, 0.58, p.ceiling) : 0
        alphaOut = T.MathUtils.lerp(loose, Math.min(loose, 0.09 * fade), thinning)
      }
      const slot = batch.reserve(alphaOut)
      if (slot >= 0) {
        write4(batch.values, slot, x, bed + height, -s, height)
        write4(batch.values, slot + 4, size, size * (ice ? 0.86 : p.tile === 4 ? 0.065 : 0.56 + 0.43 * p.scale), spin, alphaOut)
        // Only ice uses glint. Powder carries its vertical fade instead.
        let light = p.ceiling + 0.83 * p.cohesion
        if (ice) {
          const facing = Math.max(0, Math.cos(6.28 * p.seed + 23 * age))
          const cube = facing * facing * facing
          light = (cube * cube) ** 2
        }
        write4(batch.values, slot + 8, p.tile, light, p.slopeX, p.slopeS)
        write4(batch.values, slot + 12, vx, vy, -vs, p.bounce ? -1 : p.scale)
      }
    }
    footprint.flush()
    batch.flush()
  }
  return {
    frame,
    impact,
    sort: batch.sort,
    particles: pool as ReadonlyArray<Readonly<(typeof pool)[number]>>,
  }
}
