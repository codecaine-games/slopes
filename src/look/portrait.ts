import { MathUtils, type PerspectiveCamera } from 'three'
import type { Rider } from '../contracts'
import { features, ground, obstacles } from '../course'

/** Close review cameras for look stills. Capture mode only. Play never calls this. */
export type Portrait = 'close-back' | 'close-front' | 'low'

// The survey injects its independent, finer clearance check in the browser.
declare global {
  var checkPortrait: ((camera: PerspectiveCamera, rider: Rider) => void) | undefined
}

const smooth = MathUtils.smoothstep
type Shot = Pick<Rider, 'x' | 'y' | 's' | 'time' | 'yaw'> & { rider: Rider; view: Portrait; lift: number; reach: number }
const history = new WeakMap<PerspectiveCamera, Shot>()

export function portrait(camera: PerspectiveCamera, r: Rider, view: Portrait) {
  // A wall landing can change heading in one tick. Follow the short arc,
  // settling in half a second. Never carry the previous shot across a seek.
  const last = history.get(camera)
  let keep = 0
  let { x: focusX, y: focusY, s: focusS, yaw } = r
  if (last && last.rider === r && last.view === view) {
    const dt = r.time - last.time
    // pipe() first draws at the gate, then moves the same rider to the
    // deck at the same tick. Reset on teleports as well as time skips.
    if (dt >= 0 && dt < 0.05 && Math.hypot(r.x - last.x, r.s - last.s, r.y - last.y) < 3) {
      keep = Math.exp(-9 * dt)
      const turn = yaw - last.yaw
      yaw -= Math.atan2(Math.sin(turn), Math.cos(turn)) * keep
      // Filter snaps onto and off a deck, without lag at constant speed.
      focusX += (last.x + r.vx * dt - r.x) * keep
      focusY += (last.y + r.vy * dt - r.y) * keep
      focusS += (last.s + r.vs * dt - r.s) * keep
    }
  }

  const fx = Math.sin(yaw),
    fz = -Math.cos(yaw)
  const rx = -fz,
    rz = fx
  // [forward, right, up, look height, look ahead, field of view]
  const [f, side, up, aim, ahead, fov] =
    view === 'close-back'
      ? [-2.05, 1.15, 1.3, 0.98, 0.2, 40]
      : view === 'close-front'
        ? [2.25, -1.3, 1.05, 0.95, 0, 40]
        : [-3.4, 0.9, 0.32, 0.5, 6, 46]
  const eyeX = focusX + fx * f + rx * side,
    eyeZ = -focusS + fz * f + rz * side
  const dx = eyeX - r.x, ds = -eyeZ - r.s
  const hip = r.y + 0.75
  let y = Math.max(focusY + up, ground(eyeX, -eyeZ) + 0.28)
  const fade = Math.max(2, r.speed * 0.5)
  const decks = features.filter(d => r.s > d.start - fade - 4 && r.s < d.end + fade + 4)
  const props = obstacles.filter(o => !o.featureId && Math.abs(o.s - r.s) < o.radius + 5)
  // The course colliders are posts two metres apart. Check the mesh
  // between neighbours too, without inflating the posts towards the rider.
  const nets = props.filter(o => o.kind === 'fence')
  let reach = 1
  // March from the hips, at most 5.5 cm per step. Each point at fraction t
  // sets a lower bound on the eye height. This includes the pipe and jump cuts.
  for (let i = 1; i <= 64; i++) {
    const t = i / 64
    const x = r.x + dx * t, s = r.s + ds * t
    const snow = ground(x, s)
    let top = snow + 0.1
    for (const d of decks) {
      // Ease over the extended deck on approach and departure. Taper the
      // sides too, so a bar rotating through the shot cannot pop into view.
      const along = Math.max(d.start - s, s - d.end)
      const across = Math.abs(x - d.x(s)) - d.width / 2
      const weight = (1 - smooth(along, 0, fade)) * (1 - smooth(across, 0, 1.5))
      const end = MathUtils.clamp(s, d.start, d.end)
      const lift = d.y(end) - (end === s ? snow : ground(x, end))
      top = Math.max(top, snow + weight * (lift + 0.24 * t))
    }
    y = Math.max(y, hip + (top - hip) / t)
    // Shorten in front of tall props instead of climbing to treetop height.
    for (const o of props) {
      let gap = Math.hypot(x - o.x, s - o.s) - o.radius
      let ceiling = -Infinity
      if (o.kind === 'fence' && s >= o.s && s <= o.s + 2) {
        const next = nets.find(p => p.s === o.s + 2 && Math.abs(p.x - o.x) < 3)
        if (next) {
          const u = (s - o.s) / 2
          gap = Math.min(gap, Math.abs(x - MathUtils.lerp(o.x, next.x, u)) - 0.09)
          ceiling = MathUtils.lerp(ground(o.x, o.s), ground(next.x, next.s), u) + o.height
        }
      }
      if (gap > 0.28 || Math.max(ceiling, ground(o.x, o.s) + o.height) < hip + t * (y - hip) - 0.1) continue
      reach = Math.min(reach, MathUtils.lerp(t - 1 / 64, 1, smooth(gap, 0.09, 0.28)))
    }
  }
  // Keep the safety bound hard on entry. Ease the remaining correction away
  // when the line of sight clears, including after fast spins over a rail.
  if (last && keep) {
    y = Math.max(y, focusY + up + last.lift * keep)
    reach = Math.min(reach, 1 - (1 - last.reach) * keep)
  }
  history.set(camera, {
    rider: r, view, time: r.time, yaw, x: focusX, y: focusY, s: focusS, lift: y - focusY - up, reach,
  })
  // A high eye looking six metres ahead crops the rider below the frame.
  const lead = ahead * reach * (1 - smooth(y - r.y, 1.55, 3))
  camera.position.set(eyeX, y, eyeZ)
  if (reach < 1) camera.position.set(r.x + dx * reach, hip + (y - hip) * reach, -(r.s + ds * reach))
  camera.lookAt(
    focusX + fx * lead,
    focusY + aim + (0.75 - aim) * (1 - reach),
    -focusS + fz * lead,
  )
  camera.fov = fov
  camera.updateProjectionMatrix()
  globalThis.checkPortrait?.(camera, r)
}
