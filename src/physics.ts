import type { Controls, Feature, Rider } from './contracts'
import { skiMove } from './input/moves'
import { judge } from './contact'
import { canFlip, flightGravity, G } from './motion/flight'
import { lipArc, PIPE_LIP, pipeLane, pipeSection, pipeX } from './pipe'
import {
  approachAt,
  approachLength,
  bankCrest,
  bankWidth,
  boundary,
  captureWidth,
  deckBank,
  snowHeight,
  center,
  checkpoints,
  features,
  ground,
  kickers,
  LENGTH,
  obstacles,
  pisteWidth,
  rampLength,
} from './course'

const bigJumpScale = 0.5
// Traverse the same arc in 80% of the time. Lift scales with pace and
// gravity with its square, so the peak stays put. Spins keep real time.
const jumpPace = 1.25
const PI = Math.PI
const clamp = (x: number, limit = 1) => Math.max(-limit, Math.min(limit, x))
const wrap = (angle: number) => Math.atan2(Math.sin(angle), Math.cos(angle))
const ease = (x: number, target: number, rate: number, dt: number) =>
  x + (target - x) * (1 - Math.exp(-rate * dt))
const heading = (r: Rider) => Math.atan2(r.vx, r.vs)
const facing = (r: Rider) => heading(r) + (r.switch ? PI : 0)
const direction = (value: number): 1 | -1 => (value < 0 ? -1 : 1)

// Keep the dynamics on the rider so two runs can be interleaved or replayed independently.
function dynamics() {
  return {
    jumping: false,
    jumpScale: 1,
    airGravity: G,
    snow: 0,
    snowRate: 0,
    dropping: false,
    pipeFlight: false,
    pivoting: false,
    swapping: false,
    hopSwap: false,
    resetting: false,
    offPisteTime: 0,
    buffer: 0,
    grace: 0,
    pivotTime: 0,
    pivotDuration: 0,
    pivotSign: 1,
    spinRate: 0,
    flipRate: 0,
    rollRate: 0,
    unwind: 0,
    slip: 0,
    stopSide: 0,
    stagger: 0,
    immune: 0,
    rising: 0,
    balancing: false,
    sitting: false,
    rollToSide: 0,
    mountOffset: 0,
    mountAge: 0,
    sideways: false,
  }
}
type Body = Rider & ReturnType<typeof dynamics>

function terrain(x: number, s: number) {
  const section = pipeSection(x, s)
  if (section) return section
  const dx = (ground(x + 0.15, s) - ground(x - 0.15, s)) / 0.3
  const ds = (ground(x, s + 0.15) - ground(x, s - 0.15)) / 0.3
  const wall = !pipeLane(x, s) && Math.abs(dx) > 0.6 && Math.abs(x - center(s)) > pisteWidth(s) * 0.8
  return { dx, ds, wall }
}
type Slope = ReturnType<typeof terrain>
function slopePitch(slope: Slope, yaw: number) {
  return Math.atan(slope.dx * Math.sin(yaw) + slope.ds * Math.cos(yaw))
}

function spawn(checkpoint: number, s = checkpoints[checkpoint]): Body {
  const x = center(s)
  return {
    ...dynamics(),
    rampArc: null,
    x,
    s,
    y: ground(x, s),
    vx: 0,
    vy: 0,
    vs: 0,
    speed: 0,
    yaw: 0,
    pitch: slopePitch(terrain(x, s), 0),
    roll: 0,
    lean: 0,
    turn: 0,
    press: 0,
    load: 0,
    switch: false,
    lead: 1,
    support: 'snow',
    feature: null,
    balance: 0,
    airTime: 0,
    fallTime: 0,
    grab: null,
    spin: 0,
    flip: 0,
    time: 0,
    checkpoint,
    finished: false,
    landing: null,
    events: [],
  }
}

export function createRider(): Rider {
  return spawn(0)
}

function offPiste(x: number, s: number, margin = 0) {
  const middle = center(s)
  const side = direction(x - middle)
  return side * (x - (middle + boundary(s, side, 0))) > margin
}

// Leave a short straight glide before the next ramp, bank or obstacle.
function clearStart(s: number) {
  const x = center(s)
  const runway = 6
  for (const jump of kickers) {
    if (s + runway >= jump.lip - rampLength(jump) && s <= jump.landing + 6) return false
  }
  for (const f of features) {
    if (s + runway < f.start - approachLength || s > f.end + 2) continue
    if (Math.abs(x - f.x(s)) < bankWidth(f) + fallRadius) return false
  }
  for (let ahead = 0; ahead <= runway; ahead++) {
    if (blocker(x, s + ahead, -Infinity, fallRadius) || offPiste(x, s + ahead)) return false
  }
  return true
}

// Search both ways from the slide, without crossing a gate or the finish.
function reentry(r: Rider) {
  const start = checkpoints[r.checkpoint]
  const end = (checkpoints[r.checkpoint + 1] ?? LENGTH) - 1
  const s = Math.max(start, Math.min(r.s, end))
  for (let d = 0; d <= end - start; d++) {
    if (s - d >= start && clearStart(s - d)) return s - d
    if (d && s + d <= end && clearStart(s + d)) return s + d
  }
  return start
}

function reset(r: Body, input: Controls, recenter = false) {
  const next = spawn(r.checkpoint, recenter ? reentry(r) : undefined)
  delete r.tumble
  Object.assign(r, next, { time: r.time, resetting: input.reset })
  r.events.push({ type: 'reset', value: r.checkpoint, ...(recenter ? { detail: 'recenter' } : {}) })
}

function setGrab(r: Rider, grab: Controls['grab']) {
  if (r.grab === grab) return
  if (r.grab) r.events.push({ type: 'release', detail: r.grab })
  if (grab) r.events.push({ type: 'grab', detail: grab })
  r.grab = grab
}

function slow(r: Rider, factor: number) {
  r.vx *= factor
  r.vs *= factor
}

function crash(r: Body, detail: string, normalSpeed = 0, struck = false) {
  // Only a bail can release the limbs. A clean heavy landing is still a landing.
  // Capture rates before the ground solver clears the roll and deflects the slide.
  const air = r.support === 'air'
  const rotation = air ? Math.hypot(r.spinRate, r.flipRate, r.rollRate) : 0
  if (detail === 'severe' || r.speed >= 14 || normalSpeed >= 10 || rotation >= 4) {
    r.tumble = {
      vx: r.vx, vs: r.vs, normalSpeed, struck,
      spin: air ? r.spinRate : 0,
      flip: air ? r.flipRate : 0,
      roll: air ? r.rollRate : 0,
    }
  }
  // Preserve the low-speed washout direction before roll resets. Rail
  // lead can describe an old feature on the opposite side of the course.
  r.events.push({ type: 'crash', detail, value: r.speed,
    ...(detail === 'washout' ? { side: direction(r.roll) } : {}),
  })
  setGrab(r, null)
  r.support = 'fallen'
  r.rampArc = null
  r.feature = null
  r.landing = 'bail'
  r.hopSwap = false
  r.sitting = false
  r.rollToSide = r.fallTime = 0
  r.pivotTime = r.buffer = r.grace = r.load = r.balance = 0
  r.roll = r.press = r.lean = r.stopSide = 0
  slow(r, 0.54)
  separate(r, impactRadius)
}

const impactRadius = 0.55
const fallRadius = 1.4
const riseTime = 0.7
const obstacleReach = Math.max(...obstacles.map((o) => o.radius)) + fallRadius

function blocker(x: number, s: number, y: number, radius: number) {
  for (let i = firstObstacle(s - obstacleReach); i < obstacles.length; i++) {
    const o = obstacles[i]
    if (o.s > s + obstacleReach) break
    if ((x - o.x) ** 2 + (s - o.s) ** 2 >= (radius + o.radius) ** 2) continue
    if (y > ground(o.x, o.s) + o.height) continue
    return o
  }
}

// The bindings are the origin. Allow room for the torso and head as
// the skier rolls onto a hip. Prefer the shortest outward push. Where
// several obstacles overlap, follow rays to the first clear boundary
// instead of bouncing indefinitely between two opposing normals.
function separate(r: Body, radius: number) {
  const onSnow = r.y <= ground(r.x, r.s) + 0.01
  const height = onSnow ? -Infinity : r.y
  const hit = blocker(r.x, r.s, height, radius)
  if (hit) {
    let best = Infinity
    let nx = 0
    let ns = 0
    for (let i = -1; i < 24; i++) {
      const angle = i < 0 ? Math.atan2(r.x - hit.x, r.s - hit.s) : (2 * PI * i) / 24
      const dx = Math.sin(angle)
      const ds = Math.cos(angle)
      let distance = 0
      let o: typeof hit | undefined = hit
      while (o && distance < best) {
        const x = o.x - r.x
        const s = o.s - r.s
        const cross = dx * s - ds * x
        const chord = Math.sqrt(Math.max(0, (radius + o.radius) ** 2 - cross ** 2))
        distance = dx * x + ds * s + chord + 0.001
        o = blocker(r.x + dx * distance, r.s + ds * distance, height, radius)
      }
      if (distance >= best) continue
      best = distance
      nx = dx
      ns = ds
      if (i < 0 && best <= radius + hit.radius - Math.hypot(r.x - hit.x, r.s - hit.s) + 0.002) break
    }
    r.x += nx * best
    r.s += ns * best
    const incoming = -(nx * r.vx + ns * r.vs)
    if (incoming > 0) {
      const tangent = nx * r.vs - ns * r.vx
      const impact = r.support === 'fallen' && r.fallTime === 0
      // Deflect part of the normal motion around the obstacle on impact.
      const slide = impact ? direction(tangent) * Math.hypot(tangent, 0.67 * incoming) : tangent
      r.vx = -ns * slide
      r.vs = nx * slide
    }
  }
  const snow = ground(r.x, r.s)
  if (onSnow || r.y < snow) {
    r.y = snow
    r.vy = 0
  }
}

function slideFall(r: Body, input: Controls, dt: number) {
  r.fallTime += dt
  const section = pipeSection(r.x, r.s)
  const sliding = r.y <= ground(r.x, r.s) + 0.01
  const wall = sliding && section?.wall
  // Project gravity onto the wall. A fall still carries through the
  // transition before the rider can settle on the flat bottom.
  if (wall) {
    const length = Math.hypot(1, section.dx)
    const across = (r.vx * length - ((G * section.dx) / length) * dt) * (1 - 0.34 * dt)
    r.x = pipeX(section.arc + across * dt)
    r.vx = across / Math.hypot(1, terrain(r.x, r.s).dx)
    r.vs *= 1 - 0.9 * dt
  } else {
    // Drag below already includes the downhill component. The crosswise
    // component of gravity curves a deflected slide back down the grade.
    if (sliding && !section && r.speed > 0) {
      const slope = terrain(r.x, r.s)
      const turn = (G * (slope.ds * r.vx - slope.dx * r.vs) * dt) / r.speed ** 2
      const angle = heading(r) + clamp(turn, 0.1)
      r.vx = r.speed * Math.sin(angle)
      r.vs = r.speed * Math.cos(angle)
    }
    slow(r, Math.max(0, 1 - (0.68 + 3 / Math.max(0.01, r.speed)) * dt))
    r.x += r.vx * dt
  }
  r.s += r.vs * dt
  if (sliding) r.y = ground(r.x, r.s)
  else {
    r.vy -= G * dt
    r.y += r.vy * dt
  }
  const roll = Math.min(1, r.fallTime / 0.38)
  separate(r, impactRadius + (fallRadius - impactRadius) * roll ** 2)
  const snow = ground(r.x, r.s)
  // A slide out of a pipe wall settles with both skis across the grade.
  const restYaw = section ? (direction(r.vx || r.yaw) * PI) / 2 : 0
  r.yaw = ease(wrap(r.yaw), restYaw, 3.5, dt)
  r.pitch = slopePitch(terrain(r.x, r.s), r.yaw)
  // Let the impact play. A skier still beyond the net cannot stand up
  // there, even if they press recover or hold the seated pose.
  r.offPisteTime = offPiste(r.x, r.s) ? r.offPisteTime + dt : 0
  if (r.offPisteTime) return
  // Hold the seated rest until the player releases, then give the roll
  // its full recovery window before the normal get-up can take over.
  if (r.y === snow && !wall && r.speed < 0.05 && input.stride && !input.recover) {
    r.sitting = true
    return
  }
  if (r.sitting) {
    r.sitting = false
    r.rollToSide = 0.9
  }
  if (r.rollToSide > 0) {
    r.rollToSide -= dt
    return
  }
  if (r.y === snow && !wall && r.fallTime > (input.recover ? 0.95 : 2.65)) {
    r.support = 'snow'
    r.switch = false
    r.landing = null
    r.rising = riseTime
    r.lean = r.turn = r.roll = r.spin = r.flip = 0
    // A moving slide can point across the velocity vector. Let the normal
    // skid decay align the skis instead of snapping to travel on the next tick.
    r.slip = r.speed >= 0.05 ? wrap(r.yaw - facing(r)) : 0
    delete r.tumble
    r.events.push({ type: 'recover' })
  }
}

function takeoff(r: Body, input: Controls, pop: boolean) {
  r.rampArc = null
  r.jumpScale = 1
  r.airGravity = G
  r.stopSide = 0
  const feature = r.feature
  if (feature) {
    r.events.push({ type: 'exit', detail: feature.id })
    r.feature = null
    r.balance = 0
  }
  r.pipeFlight = r.support === 'wall' && !!pipeSection(r.x, r.s)
  r.support = 'air'
  r.landing = null
  r.pivotTime = r.airTime = r.spin = r.flip = r.spinRate = r.flipRate = r.rollRate = 0
  // Open the skis toward the runout unless the player sets a spin out.
  r.unwind = feature && !input.spin ? wrap(facing(r) - r.yaw) : 0
  if (feature && r.hopSwap && pop) {
    // A short hop exchanges the downhill foot on the same bar. At the
    // measured recontact the normal touchdown judge checks top overlap.
    r.unwind = -r.lead * PI
    r.vy += 2.1
    r.events.push({ type: 'pop', detail: 'swap', value: r.load })
    r.load = r.grace = r.buffer = 0
    return
  }
  r.hopSwap = false
  r.grace = pop ? 0 : 0.12
  if (pop) impulse(r)
}

function impulse(r: Body) {
  const detail = r.press > 0.28 ? 'nollie' : r.press < -0.28 ? 'ollie' : r.switch ? 'switch' : 'pop'
  r.events.push({ type: 'pop', detail, value: r.load })
  // Full charge can launch a trick between ramps. Keep short, precise
  // approaches onto steel and the pipe's cross-wall momentum intact.
  const railEntry = r.vs > 0 && features.some(f => f.start > r.s - 1 && f.start - r.s < r.vs &&
    Math.abs(f.x(f.start) - r.x - r.vx * (f.start - r.s) / r.vs) < bankCrest(f) + 1)
  const boost = r.pipeFlight || railEntry || r.rampArc
    ? 0
    : Math.max(0, clamp((r.speed - 15) / 6)) * r.load ** 2
  // Send a charged lip release upward. The runout is only so long.
  if (r.rampArc) r.rampArc.rate *= 1 - 0.13 * r.load ** 2
  const pop = 2.45 + r.load * 2.3 + Math.abs(r.press) * 0.25
  // Ease into the quicker arc on open snow. Leave short rail and pipe
  // approaches on their own trajectory, even with a full charge.
  const pace = r.rampArc ? jumpPace : 1 + (jumpPace - 1) * boost
  if (boost) {
    r.jumpScale = 1 - (1 - bigJumpScale) * boost
    r.airGravity = G * r.jumpScale * pace ** 2
    r.snow = ground(r.x, r.s)
    r.snowRate = r.vy
  }
  r.vy += (pop + 6.6 * boost) * r.jumpScale * pace
  r.load = r.grace = r.buffer = 0
}

function pivot(r: Body, input: Controls, dt: number) {
  const butter = Math.abs(r.press) > 0.48 && (Math.abs(r.turn) > 0.5 || !!input.spin)
  if (r.pivotTime <= 0 && ((input.pivot && !r.pivoting) || butter)) {
    r.pivotSign = direction(input.spin || input.steer || -1)
    r.pivotDuration = r.pivotTime = butter ? 0.8 : 0.65
    const detail = butter ? (r.press > 0 ? 'nose' : 'tail') : 'pivot'
    r.events.push({ type: 'pivot', detail, value: r.pivotSign })
  }
  if (r.pivotTime <= 0) return 0
  r.pivotTime = Math.max(0, r.pivotTime - dt)
  if (!r.pivotTime) {
    r.switch = !r.switch
    return 0
  }
  const t = 1 - r.pivotTime / r.pivotDuration
  return PI * r.pivotSign * t * t * (3 - 2 * t)
}

// Preserve the exact digital endpoints for existing replays.
function resistance(depth: number) {
  return depth === 1 ? 0.00245 : 0.0048 - depth * 0.00235
}

// On the transition resolve velocity along the snow arc and along the
// fall line. Edging turns existing momentum. Pumping does work only on
// loaded, curved snow. Letting go of steer preserves the traverse.
function ridePipe(
  r: Body,
  input: Controls,
  dt: number,
  section: NonNullable<ReturnType<typeof pipeSection>>,
) {
  const stretch = Math.hypot(1, section.dx)
  let across = r.vx * stretch
  const speed = Math.hypot(across, r.vs)
  const course = Math.atan2(across, r.vs)
  const turn = clamp(r.turn * 0.8 - course) * Math.abs(r.turn)
  const angle = course + clamp(3 * turn, 16 / Math.max(1, speed)) * dt
  const tuck = input.tuckDepth ?? Number(input.tuck)
  const pump = section.wall ? tuck * Math.min(1.9, across ** 2 * 0.03) : 0
  const drag =
    0.18 + resistance(tuck) * speed ** 2 + (input.brake ? 14 * (input.brakeDepth ?? 1) : input.skid ? 4.2 : 0)
  across = speed * Math.sin(angle) + (Math.sign(across) * pump - (G * section.dx) / stretch) * dt
  r.vs = speed * Math.cos(angle) - ((G * section.ds) / (1 + section.ds ** 2)) * dt
  const friction = Math.max(0, 1 - (drag * dt) / Math.max(0.001, Math.hypot(across, r.vs)))
  across *= friction
  r.vs *= friction
  if (input.brake && !friction && speed) r.events.push({ type: 'stop' })
  const arc = section.arc + across * dt
  r.s += r.vs * dt
  r.x = pipeX(arc)
  r.y = ground(r.x, r.s)
  const launch = Math.abs(arc) >= lipArc && Math.abs(across) > 2 && pipeSection(r.x, r.s)
  // The last loaded ski is still tangent to the wall before release.
  const slope = launch ? section : terrain(r.x, r.s)
  r.vx = across / Math.hypot(1, slope.dx)
  r.vy = slope.dx * r.vx + slope.ds * r.vs
  const yaw = facing(r) + pivot(r, input, dt)
  if (speed > 2) r.yaw = yaw
  else if (friction) r.yaw += clamp(wrap(yaw - r.yaw), 6 * dt)
  r.pitch = slopePitch(slope, r.yaw) - r.press * 0.16
  r.lean = ease(r.lean, r.turn * Math.min(speed / 13, 1), 8, dt)
  if (collide(r)) return
  if (launch) {
    // Extend off the bank. Holding the outside edge leaves almost no
    // clearance over the coping. Releasing it directs the skis back in.
    const side = Math.sign(arc)
    const inward = 0.004 + 0.075 * (1 - side * r.turn)
    r.vx = -side * Math.abs(across) * inward
    r.vy = Math.abs(across) * Math.sqrt(1 - inward ** 2) + slope.ds * r.vs
    r.events.push({ type: 'lip', detail: side > 0 ? 'pipe-right' : 'pipe-left' })
    takeoff(r, input, r.buffer > 0)
    return
  }
  r.support = slope.wall ? 'wall' : 'snow'
  if (r.buffer > 0) takeoff(r, input, true)
}

// A pole stroke fades as the hands lose contact with the snow. Forward
// drive lasts longer on straight skis. Two speed controls never stack.
function drive(r: Body, input: Controls, tuck: number) {
  if (input.brake || input.skid || r.switch || r.pivotTime > 0) return 0
  const stroke =
    input.stride === 'double_pole' ? 1 : input.stride === 'skate' ? 0.75 : input.stride === 'shuffle' ? 0.15 : 0
  const stride = 4.6 * stroke * Math.max(0, 1 - (r.speed / 16) ** 2)
  const limit = 22 - 6 * Math.abs(r.turn)
  const forward = 5.5 * tuck * Math.max(0, 1 - (r.speed / limit) ** 2)
  return Math.max(stride, forward)
}

// The ski follows short ripples. Over a convex crest let it leave the
// surface if its free flight clears the next patch by more than 7 cm.
const crestTime = 0.16
function releaseCrest(r: Body, input: Controls, dt: number) {
  // Absorb the steepest part of a side hit with the knees. A sheer
  // jump wall must not launch the body at the slope's full vertical rate.
  const vy = Math.min(r.vy, 2.4)
  // Check the very next step too. A convex drop ahead does not mean
  // the skier has already left a rising ramp.
  const t = crestTime
  if (r.y + (vy - G * t / 2) * t <= ground(r.x + r.vx * t, r.s + r.vs * t) + 0.07) return
  if (r.y + (vy - G * dt) * dt <= ground(r.x + r.vx * dt, r.s + r.vs * dt)) return
  r.vy = vy
  takeoff(r, input, false)
}

// Speed follows the grade. Edge pressure changes the direction of travel, with
// a limited lateral acceleration at speed. On loose skis the tips turn first.
function ride(r: Body, input: Controls, dt: number) {
  const section = pipeSection(r.x, r.s)
  if (section && section.d < PIPE_LIP) {
    r.dropping = false
    return ridePipe(r, input, dt, section)
  }
  const slope = terrain(r.x, r.s)
  const offset = r.x - center(r.s)
  const powder = pipeLane(r.x, r.s) ? 0 : Math.max(0, Math.abs(offset) - pisteWidth(r.s))
  const rotation = pivot(r, input, dt)
  const braking = input.brake && r.speed > 0
  const skid = input.skid || rotation !== 0
  const tuck = input.tuckDepth ?? Number(input.tuck)
  const grip = skid ? 0.42 : 1 - 0.16 * tuck
  const target = r.turn * (0.93 - Math.min(0.23, r.speed * 0.009)) * grip
  const bank = clamp(slope.dx * 0.65 + Math.sign(offset) * powder * 0.18, 1.1)
  const course = heading(r)
  const maxRate = Math.min(2.85, 18 / Math.max(1, r.speed) + 0.37 * Math.max(0, clamp((r.speed - 22) / 10)))
  const rate = clamp((clamp(target - bank, 1.22) - course) * (skid ? 2.5 : 4.6), maxRate)
  const angle = course + rate * dt
  const grade = slope.dx * Math.sin(angle) + slope.ds * Math.cos(angle)
  const pull = (-G * grade) / (1 + grade * grade)
  // Flat skis gather speed downhill. Fade the extra pull from 27 to
  // 34 m/s and as the skier loads an edge for the next turn.
  const brake = input.brake ? (input.brakeDepth ?? 1) : 0
  const glide = Math.max(0, Math.min(1 - Math.abs(r.turn), (34 - r.speed) / 7))
  const boost = skid ? 0 : 0.38 * Math.max(0, pull) * glide * (1 - brake)
  const drag = 0.82 * resistance(tuck) * r.speed ** 2
  const turnLoss = Math.abs(rate * r.speed) * (skid ? 0.15 : 0.04)
  const friction =
    0.18 +
    drag +
    turnLoss +
    Math.min(3, powder * 0.35) +
    (input.brake ? 14 * brake : input.skid ? 4.2 : rotation ? 1.1 : 0) +
    (r.switch ? 0.2 : 0) +
    (r.stagger > 0 ? 1.5 : 0)
  // Keep moving after stopping on an uphill face, even without a stick.
  const start = !input.brake && !input.skid && r.speed < 4 ? Math.max(1, 1.6 + friction - pull) : 0
  const push = Math.max(start, drive(r, input, tuck))
  const speed = Math.max(0, Math.min(36, r.speed + (pull + boost + push - friction) * dt))
  if (braking && speed === 0) r.events.push({ type: 'stop', detail: r.switch ? 'switch' : 'hockey' })
  r.vx = speed * Math.sin(angle)
  r.vs = speed * Math.cos(angle)
  const oldS = r.s
  r.x += r.vx * dt
  r.s += r.vs * dt
  // Stay on the loaded edge until the brake is released. A thumb crossing
  // centre must not reverse a hockey stop. The facing angle is undefined
  // at zero velocity, so leave the skis where they came to rest.
  if (!input.brake && !input.skid) r.stopSide = 0
  else if (!r.stopSide) r.stopSide = direction(input.steer || r.turn || r.slip || -1)
  const slip = r.stopSide * (input.brake ? 1.38 * brake : 0.9)
  if (speed || rotation) {
    const line = angle + (r.switch ? PI : 0) + rotation
    r.slip = ease(r.slip, slip, 5, dt)
    const yaw = line + r.slip
    r.yaw += clamp(wrap(yaw - r.yaw), (rotation ? 10 : 4.5) * dt)
  }
  r.lean = ease(r.lean, r.turn * Math.min(speed / 13, 1) * grip, 8, dt)
  r.pitch = slopePitch(slope, r.yaw) - r.press * 0.16
  r.y = ground(r.x, r.s)
  r.vy = slope.ds * r.vs + slope.dx * r.vx
  r.support = slope.wall ? 'wall' : 'snow'
  const patch = pipeSection(r.x, r.s)
  const commit = patch && patch.d >= PIPE_LIP && patch.d - PIPE_LIP < -patch.side * r.vx * 0.45
  if (commit && !r.dropping) r.events.push({ type: 'drop' })
  r.dropping = !!commit
  if (section && patch?.wall) {
    r.support = 'wall'
    r.vx /= Math.hypot(1, patch.dx)
    r.vy = patch.dx * r.vx + patch.ds * r.vs
    r.pitch = slopePitch(patch, r.yaw)
  }
  if (collide(r)) return

  for (const k of kickers) {
    if (oldS >= k.lip || Math.abs(r.x - k.x) > k.width * 0.5 || speed < 5) continue
    // Use the shaped lip for the release, even when the next tick is
    // already over the table. A deliberate early pop is still allowed.
    if (r.s < k.lip) {
      // Resolve a slightly early release at the lip instead of popping
      // into the ramp or skimming over its launch trigger.
      if (r.s + r.vs * 0.25 >= k.lip) {
        if (r.buffer) r.buffer = Math.max(r.buffer, (k.lip - r.s) / r.vs + 2 * dt)
        return
      }
      continue
    }
    const lip = ground(r.x, k.lip)
    const rise = (lip - ground(r.x, k.lip - 0.8)) / 0.8
    r.y = lip
    r.vy = Math.max(0, rise * r.vs)
    r.events.push({ type: 'lip', detail: k.id })
    const pop = r.buffer > 0
    takeoff(r, input, false)
    r.snow = lip
    r.snowRate = 0
    r.jumpScale = bigJumpScale
    r.airGravity = G * r.jumpScale
    if (r.vs >= 10) {
      // Keep the landing on the receiving slope as airtime shortens.
      const speedFactor = Math.max(0, clamp((r.vs - 10) / 18))
      const duration = 3.1 + speedFactor * 0.85 + (k.height - 2.8) * 0.2
      const reach = Math.min(50 + 17 * speedFactor, duration * r.vs)
      const seconds = duration / jumpPace
      const gravity = 7 * jumpPace ** 2
      r.airGravity = gravity * r.jumpScale
      r.rampArc = { rate: reach / (seconds * r.vs), flipUntil: seconds - 1.12, x: k.x }
      const drop = lip - ground(k.x, r.s + reach)
      r.vy = 0.5 * gravity * seconds - drop / seconds
      r.grace = 0.32
    }
    r.vy *= r.jumpScale
    if (pop) impulse(r)
    return
  }
  const approach = approachAt(r.x, r.s)
  if (approach) {
    const { x, s } = r
    const offset = Math.abs(x - approach.x(s))
    if (oldS < approach.start && s >= approach.start && offset <= bankCrest(approach)) {
      if (!r.buffer && offset <= captureWidth(approach) && Math.abs(r.vx) <= 0.3 * r.vs) {
        touchdown(r, slope, approach)
        return
      }
      // A glancing pass or jump carries the last ski length of uphill
      // momentum across the crown, not the steep downslope behind it.
      if (r.buffer || speed > 6) {
        const top = approach.y(approach.start)
        const rise = (top - deckBank(approach, x, approach.start - 0.8)) / 0.8
        r.vy = rise * r.vs
        r.y = top + rise * (s - approach.start)
        takeoff(r, input, r.buffer > 0)
        return
      }
    }
    r.y = deckBank(approach, x, s, r.y)
    const ds = (deckBank(approach, x, s + 0.05) - deckBank(approach, x, s - 0.05)) / 0.1
    const dx = (deckBank(approach, x + 0.05, s) - deckBank(approach, x - 0.05, s)) / 0.1
    r.vy = ds * r.vs + dx * r.vx
    r.pitch = Math.atan(ds * Math.cos(r.yaw) + dx * Math.sin(r.yaw)) - r.press * 0.16
  }
  if (r.buffer > 0) takeoff(r, input, true)
  else if (!approach && !section && !patch && r.support === 'snow' && !r.rising && !rotation && speed > 6) {
    releaseCrest(r, input, dt)
  }
}

function tangent(f: Feature, s: number) {
  const a = Math.max(f.start, s - 0.1)
  const b = Math.min(f.end, s + 0.1)
  return { dx: (f.x(b) - f.x(a)) / (b - a), ds: (f.y(b) - f.y(a)) / (b - a) }
}

// All touchdown decisions use velocity relative to the surface, not world vy.
// Facing backward is valid. Landing across a rail is valid too.
function touchdown(r: Body, slope: Slope, feature: Feature | null, style?: Controls['style']) {
  const line = feature ? tangent(feature, r.s) : slope
  const surfaceSpeed = line.ds * r.vs + (feature ? 0 : line.dx * r.vx)
  // Absorb a ramp landing with the knees. Rotation, grab and alignment
  // still decide whether a skier lands upright.
  const cushion = r.rampArc ? 0.54 : 1
  const impact = Math.max(0, surfaceSpeed * (r.rampArc?.rate ?? 1) - r.vy) * cushion / Math.hypot(1, line.ds, line.dx)
  r.rampArc = null
  // Resolve stance on contact. Within ten degrees of perpendicular the
  // previous shoulder wins. A straight approach from snow assists a rail
  // entry, while a precise airborne entry can land lengthwise on the bar.
  const along = Math.cos(r.yaw - heading(r))
  if (Math.abs(along) > Math.sin(PI / 18)) r.switch = along < 0
  const across =
    !!feature && ((feature.kind === 'rail' && r.support !== 'air') || Math.abs(wrap(r.yaw - facing(r))) > 0.8)
  r.hopSwap = false
  const patch = pipeSection(r.x, r.s)
  // A boot or outer edge straddling the coping takes the vertical
  // impact against the deck, even if the ski centers reach the wall.
  const lipStrike =
    r.pipeFlight && !!patch && Math.abs(patch.d - PIPE_LIP) < 0.28 && line.ds * r.vs - r.vy > 4
  r.pipeFlight = false
  const result = judge(r, {
    lipStrike,
    spread: style === 'air_spread',
    save: skiMove(style)?.save,
    surface: feature?.kind ?? (slope.wall ? 'wall' : 'snow'),
    impact,
    across,
    pitch: wrap(r.pitch - slopePitch(slope, r.yaw)),
    bank: Math.abs(wrap(r.roll)),
    alignment: Math.abs(wrap(r.yaw - facing(r))),
    lateral: r.vx - line.dx * r.vs,
  })
  r.landing = result
  r.y = feature ? feature.y(r.s) : snowHeight(r.x, r.s)
  if (patch?.wall) {
    // Remove the incoming normal component, retaining the velocity
    // down the wall. A vertical landing must carry into the next traverse.
    r.vx += ((r.vy - surfaceSpeed) * slope.dx) / (1 + slope.dx ** 2)
    r.vy = slope.dx * r.vx + slope.ds * r.vs
  } else r.vy = surfaceSpeed
  r.grace = 0
  setGrab(r, null)
  if (result === 'bail') {
    const failure = Math.abs(r.roll) > 0.8 && Math.abs(r.pitch) < 0.6 ? 'washout' : 'landing'
    crash(r, r.contactPose === 'ragdoll' ? 'severe' : (feature?.id ?? failure), impact)
    return
  }
  r.roll = 0
  if (feature) {
    r.support = feature.kind
    r.feature = feature
    r.sideways = across
    r.balance = ((r.x - feature.x(r.s)) / captureWidth(feature)) * 0.4
    r.balancing = false
    r.lead = direction(Math.sin(r.yaw - heading(r)) || r.turn || 1)
    // Keep the actual contact point. Centre the stance over the
    // same 150 ms as the binding blend without changing balance.
    r.mountOffset = r.x - feature.x(r.s)
    r.mountAge = 0
    r.vx = line.dx * r.vs
    r.pitch = Math.atan(line.ds * Math.cos(r.yaw)) - 0.12 * r.press
    r.events.push({ type: 'lock', detail: feature.id, value: impact })
    return
  }
  r.support = result === 'wall' ? 'wall' : 'snow'
  r.events.push({ type: 'land', detail: result, value: impact })
  r.slip = wrap(r.yaw - facing(r))
  r.pitch = slopePitch(slope, r.yaw)
  if (result === 'save' || result === 'revert') {
    r.stagger = 0.52
    slow(r, result === 'save' ? 0.68 : 0.83)
    if (result === 'save') r.events.push({ type: 'save', detail: 'landing' })
  } else if (result === 'heavy') {
    slow(r, 0.9)
  }
}

function spot(angle: number, period: number, rate: number, dt: number) {
  const target = Math.round(angle / period) * period
  if (!target || Math.abs(target - angle) > 1.35 || Math.abs(rate) > 0.6) return 0
  return ease(0, target - angle, 8, dt)
}

function fly(r: Body, input: Controls, dt: number) {
  if (r.buffer > 0 && r.grace > 0) impulse(r)
  r.airTime += dt
  // On big air the free stick can trim the landing line independently
  // of trick rotation. Keep the takeoff speed and preserve neutral drift.
  if (r.rampArc && input.steer && !input.spin && !input.grab) {
    const angle = heading(r)
    const trim = clamp(input.steer * 0.34 - angle, 0.66 * dt)
    r.vx = r.speed * Math.sin(angle + trim)
    r.vs = r.speed * Math.cos(angle + trim)
    r.yaw += trim
  }
  const travel = dt * (r.rampArc?.rate ?? 1)
  r.vy -= flightGravity(r) * dt
  r.x += r.vx * travel
  r.s += r.vs * travel
  if (r.jumpScale < 1 && dt > 0) {
    // Scale motion relative to the snow. On kickers use the centre line
    // so steering past an edge cannot drag the skier down the side wall.
    const snow = ground(r.rampArc?.x ?? r.x, r.s)
    // Follow the rounded knuckle, never the sheer side of a ramp.
    const change = clamp((snow - r.snow) / dt - r.snowRate, 60 * dt)
    r.vy += (1 - r.jumpScale) * change
    r.snow = snow
    r.snowRate += change
  }
  r.y += r.vy * dt
  r.lean = ease(r.lean, 0, 7, dt)
  setGrab(r, input.grab)
  const compact = r.grab ? 1.1 : 1
  r.spinRate = ease(r.spinRate, r.hopSwap ? 0 : input.spin * 8.5 * compact, 13, dt)
  const flipInput = canFlip(r) ? input.flip : 0
  r.flipRate = ease(r.flipRate, flipInput * 6.4 * compact, 12, dt)
  r.rollRate = ease(r.rollRate, input.roll * 6.4 * compact, 12, dt)
  const align = clamp(r.unwind, 7.5 * dt)
  r.unwind -= align
  r.spin += r.spinRate * dt + (r.hopSwap ? align : 0)
  r.yaw += r.spinRate * dt + align
  const base = r.pitch - r.flip
  r.flip += r.flipRate * dt
  r.roll += r.rollRate * dt
  // Opening up near the end of a rotation lets the skier spot the
  // landing. An unfinished inversion or a held input still carries on.
  if (r.rampArc) {
    if (!input.flip) r.flip += spot(r.flip, 2 * PI, r.flipRate, dt)
    if (!input.roll) r.roll += spot(r.roll, 2 * PI, r.rollRate, dt)
    if (!input.spin) {
      const correction = spot(r.spin, PI, r.spinRate, dt)
      r.spin += correction
      r.yaw += correction
    }
  }
  const slope = terrain(r.x, r.s)
  const snow = snowHeight(r.x, r.s)
  const pitch = slopePitch(slope, r.yaw)
  // Spot the hill with the bases as the skier descends. Keep the full flip
  // angle so a failed inversion is still a failed inversion at contact.
  r.pitch = ease(base, r.vy < 0 ? pitch : 0, 5, dt) + r.flip

  const deck = features.find(
    (f) =>
      r.s >= f.start &&
      r.s < f.end &&
      Math.abs(r.x - f.x(r.s)) <= captureWidth(f) &&
      r.y <= f.y(r.s) &&
      r.y - r.vy * dt >= f.y(r.s - r.vs * travel) - 0.01,
  )
  // A hard hit wins over a landing on the same tick. A deck protects its own posts.
  if (collide(r, deck)) return
  if (deck || r.y <= snow) touchdown(r, slope, deck ?? null, input.style)
}

function grind(r: Body, feature: Feature, input: Controls, dt: number) {
  if ((input.swap || input.stride) && !r.swapping) {
    r.hopSwap =
      input.jump &&
      !input.stride &&
      r.sideways &&
      Math.abs(Math.cos(r.yaw - heading(r))) < 0.35 &&
      feature.end - r.s > 0.5 * r.vs
    if (!r.hopSwap) r.lead = r.lead === 1 ? -1 : 1
    r.sideways = true
    r.events.push({
      type: 'swap',
      detail: r.hopSwap ? 'hop' : input.stride ? 'back' : feature.id,
      value: r.lead,
    })
  }
  if (input.skid) r.sideways = true
  const drift = feature.kind === 'rail' ? 0.24 : 0.09
  r.balance += (r.balance * 0.8 + drift * r.lead + input.steer * 1.55) * dt
  r.lean = r.balance
  if (Math.abs(r.balance) >= 1) {
    crash(r, feature.id)
    return
  }
  if (Math.abs(r.balance) > 0.66) r.balancing = true
  if (r.balancing && Math.abs(r.balance) < 0.42) {
    r.balancing = false
    r.events.push({ type: 'save', detail: feature.id })
  }
  const line = tangent(feature, r.s)
  r.vs = Math.max(1.5, r.vs - (line.ds * G + 0.45) * dt)
  r.s = Math.min(feature.end, r.s + r.vs * dt)
  r.mountAge = Math.min(1, r.mountAge + dt / 0.15)
  const t = r.mountAge
  r.x = feature.x(r.s) + r.mountOffset * (1 - t * t * (3 - 2 * t))
  r.y = feature.y(r.s)
  r.vx = line.dx * r.vs
  r.vy = line.ds * r.vs
  const yaw = r.sideways ? heading(r) + (r.lead * PI) / 2 : facing(r)
  r.yaw += clamp(wrap(yaw - r.yaw), dt * 9)
  r.pitch = Math.atan(line.ds * Math.cos(r.yaw)) - 0.12 * r.press
  if (collide(r, feature)) return
  if (r.s >= feature.end || r.buffer > 0) takeoff(r, input, r.buffer > 0)
}

// The course is sorted. Only test objects in the rider's immediate vicinity.
function firstObstacle(start: number) {
  let lo = 0
  let hi = obstacles.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (obstacles[mid].s < start) lo = mid + 1
    else hi = mid
  }
  return lo
}

function collide(r: Body, deck?: Feature) {
  if (r.rising > 0 && r.support === 'snow') separate(r, 0.31 + ((fallRadius - 0.31) * r.rising) / riseTime)
  for (let i = firstObstacle(r.s - 4); i < obstacles.length; i++) {
    const o = obstacles[i]
    if (o.s > r.s + 4) break
    if (deck && o.featureId === deck.id) continue
    const dx = r.x - o.x,
      ds = r.s - o.s
    if (Math.abs(dx) > o.radius + 0.31 || Math.abs(ds) > o.radius + 0.31) continue
    if (Math.hypot(dx, ds) > o.radius + 0.31) continue
    // On a down rail the post center can be higher than the deck beneath the skier.
    let support: Feature | undefined
    if (o.featureId) {
      for (let j = 0; j < features.length; j++) {
        if (features[j].id !== o.featureId) continue
        support = features[j]
        break
      }
    }
    const top = support ? support.y(r.s) : ground(o.x, o.s) + o.height
    if (r.y > top) continue
    if (o.kind === 'pole' || o.height < 0.45 || r.speed < 4) {
      if (r.immune > 0) continue
      r.stagger = 0.65
      r.immune = 0.85
      r.events.push({ type: 'stumble', detail: o.id, value: r.speed })
      slow(r, 0.64)
      return false
    }
    crash(r, o.id, 0, true)
    return true
  }
  return false
}

export function step(rider: Rider, input: Controls, dt: number): void {
  const r = rider as Body
  r.events.length = 0
  delete r.contactPose
  if (r.finished) return
  r.time += dt
  const valid = Number.isFinite(r.x + r.y + r.s + r.vx + r.vy + r.vs + r.yaw + r.pitch + r.roll + r.speed)
  if (!valid || (input.reset && !r.resetting)) return reset(r, input)
  if (r.support !== 'fallen') {
    // A moving get-up can carry the skis over the edge. Otherwise keep
    // the usual 30 m margin for deliberate side hits and long flights.
    const rising = r.rising > 0 && (r.support === 'snow' || r.support === 'wall')
    if (offPiste(r.x, r.s, rising ? 0 : 30)) return reset(r, input, rising)
  }
  r.resetting = input.reset
  r.stagger = Math.max(0, r.stagger - dt)
  r.rising = Math.max(0, r.rising - dt)
  r.immune = Math.max(0, r.immune - dt)
  r.grace = Math.max(0, r.grace - dt)
  r.buffer = Math.max(0, r.buffer - dt)
  if (input.cancelJump) {
    r.jumping = false
    r.buffer = r.load = 0
  }
  if (r.support === 'fallen') {
    r.jumping = false
    slideFall(r, input, dt)
    if (r.offPisteTime >= 0.55) return reset(r, input, true)
  } else {
    r.turn = ease(r.turn, clamp(input.steer), 10, dt)
    r.press = ease(r.press, r.support === 'air' ? 0 : input.press, 9, dt)
    if (Math.abs(r.press) < 0.001) r.press = 0
    if (input.jump && (r.support !== 'air' || r.grace > 0)) r.load = Math.min(1, r.load + dt / 0.46)
    if (r.jumping && !input.jump) r.buffer = 0.15
    if (!input.jump && !r.buffer) r.load = 0
    if (r.support === 'air') fly(r, input, dt)
    else {
      r.airTime = r.spin = r.flip = 0
      if (r.feature) grind(r, r.feature, input, dt)
      else ride(r, input, dt)
    }
    r.jumping = input.jump
  }
  r.pivoting = input.pivot
  r.swapping = input.swap || !!(r.feature && input.stride)
  r.speed = Math.hypot(r.vs, r.vx)
  if (r.s >= checkpoints[r.checkpoint + 1]) {
    r.checkpoint++
    r.events.push({ type: 'checkpoint', value: r.checkpoint })
  }
  if (r.s >= LENGTH && r.support !== 'fallen') {
    r.finished = true
    r.events.push({ type: 'finish', value: r.time })
  }
}
