import { PerspectiveCamera, Vector3, MathUtils } from 'three'
import { center, ground } from './course'
import { grade } from './layouts'
import type { Rider } from './contracts'

const clamp = MathUtils.clamp

/** Follow horizontal momentum, never ski yaw or trick rotation. */
export class Follow {
  camera = new PerspectiveCamera(52, 1, 0.08, 2600)
  wide = false
  private heading = 0
  private height = 0
  private distance = 5
  private aim = new Vector3()
  private initialized = false
  private impact = 0
  private bob = 0
  private pitch = 0
  private roll = 0

  contact(force: number) {
    this.impact = Math.max(this.impact, clamp((force - 4) / 9, 0, 1))
    this.bob = 0
  }

  resize(width: number, height: number) {
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
  }
  reset() {
    this.initialized = false
    this.impact = this.roll = 0
  }

  frame(r: Rider, dt: number, title: boolean) {
    const cam = this.camera
    // Portrait screens stack the points below the rider. Leave room for
    // ski tips and the lower score strip even when the pipe pitches up.
    cam.zoom = title || r.finished ? 1 : MathUtils.lerp(0.65, 1, MathUtils.smoothstep(cam.aspect, 1, 1.32))
    if (r.finished) {
      // A finish portrait at the line also works on direct replay seeks.
      cam.position.set(r.x + 3.6, r.y + 1.35, -r.s - 4.9)
      cam.lookAt(r.x + 0.55, r.y + 1.06, -r.s + 1.75)
      cam.fov = 36
      cam.updateProjectionMatrix()
      return
    }
    if (title) {
      cam.position.set(r.x - 2.58, r.y + 1.45, -r.s + 2.85)
      cam.lookAt(r.x + Math.max(-0.28, 1.5 - cam.aspect * 1.04), r.y + 0.98, -r.s - 1.55)
      cam.fov = cam.aspect < 1 ? 58 : 41
      cam.updateProjectionMatrix()
      return
    }
    const speed = clamp(r.speed / 26, 0, 1)
    const smooth = (a: number, b: number, k: number) => (this.initialized ? MathUtils.damp(a, b, k, dt) : b)
    const wall = r.support === 'wall'
    const fall = r.support === 'fallen'
    const lead = 8 + speed * 13
    const alpha = Math.atan2(r.vx, Math.max(r.vs, 3))
    const bend = Math.atan2(center(r.s + lead) - center(r.s), lead)
    const heading = wall ? alpha * 0.72 : alpha * 0.75 + bend * 0.25
    this.heading = smooth(this.heading, clamp(heading, -0.94, 0.94), 5.8)
    const dx = Math.sin(this.heading),
      ds = Math.cos(this.heading)
    // Keep the rider's centre in shot while the skis pass overhead.
    const inversion = r.support === 'air' ? MathUtils.smoothstep(Math.hypot(r.flip, r.roll), 0, 1.8) : 0
    const pullBack = this.wide ? 7.4 : fall ? 4.35 : wall ? 4.35 : r.feature ? 4.2 : 3.72
    const distance = (this.distance = smooth(this.distance, pullBack + speed * 0.12 + inversion * 0.27, 5.8))
    const s = r.s - ds * distance,
      x = r.x - dx * distance
    const behind = ground(x, s)
    const under = ground(r.x, r.s)
    const ahead = ground(r.x + dx * lead, r.s + ds * lead)
    const slope = clamp((ahead - behind) / (lead + distance), -0.54, 0.04)
    this.pitch = smooth(this.pitch, slope, 6.3)

    // Keep the sight line over the crest when the bases have passed it.
    const floor = Math.max(behind + 1.56, ground((r.x + x) / 2, (r.s + s) / 2) + 1.1)
    const lift = this.wide ? 4.5 : fall ? 2.05 : 1.76 + 0.08 * speed
    const y = r.y - this.pitch * distance + lift - clamp((r.y - under) * 0.13, 0, 0.83)
    this.height = Math.max(floor, smooth(this.height, y, 12))
    this.bob += dt
    const kick = this.impact * Math.exp(-this.bob * 10)
    const shake = kick * (Math.sin(this.bob * 48) * 0.165 + Math.sin(this.bob * 86) * 0.045)
    cam.position.set(x + ds * shake * 0.4, this.height - shake, -s + dx * shake * 0.4)
    const headroom = this.wide ? 1.93 : fall ? 0.76 : r.feature ? 1.01 : 1.14
    const bias = clamp((this.pitch + grade) * 0.57, -0.14, 0.11)
    const aimY = r.y + headroom - inversion * 0.12 + bias - clamp((r.y - under) * 0.035, 0, 0.19)
    const look = clamp(alpha - this.heading, -0.5, 0.5) * 0.39
    this.aim.set(r.x + ds * look, smooth(this.aim.y, aimY, 18), -r.s + dx * look)
    cam.lookAt(this.aim)
    this.roll = smooth(this.roll, -r.lean * 0.05, 7)
    cam.rotateZ(this.roll + shake * 0.05)
    cam.fov = smooth(cam.fov, (this.wide ? 56 : 50) + 14 * speed * speed + kick * 1.6, 4)
    cam.updateProjectionMatrix()
    this.initialized = true
  }
}
