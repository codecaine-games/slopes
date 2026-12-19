import { Euler, MathUtils, Quaternion, Vector3, type Object3D } from 'three'
import { skiEvent, type Controls, type Layers, type Rider } from '../contracts'
import { snowHeight } from '../course'
import { surface } from './clearance'

const { smoothstep, damp } = MathUtils

// Integrate a linearly moving target over the simulation interval. Use
// cumulative angles so crossing 180 degrees never reverses the rotation.
function trailingAngle() {
  let previous = 0, gap = 0
  return (angle: number, dt: number, lag: number, start: boolean, command: number) => {
    if (start) previous = gap = 0
    const delta = angle - previous
    if (dt > 0) {
      const next = damp(gap, delta * lag / dt, 1 / lag, dt)
      // Once the measured turn reverses, the legs must reverse too.
      // Spend part of that travel closing the remaining gap.
      gap = command * gap < 0 && command * delta > 0 && Math.abs(next - gap) > Math.abs(delta) * 0.7
        ? gap + delta * 0.7
        : next
    }
    previous = angle
    return gap
  }
}

// Approximate the skier's centre of mass, including boots and both skis.
const masses = [
  ['Pelvis', 0.32], ['Chest', 0.27], ['Head', 0.09],
  ['ShinL', 0.08], ['ShinR', 0.08], ['FootL', 0.08], ['FootR', 0.08],
] as const

export function aerialMotion(model: Object3D) {
  const yaw = trailingAngle(), flip = trailingAngle(), roll = trailingAngle()
  const spine = model.getObjectByName('Spine')!
  const neck = model.getObjectByName('Neck')!
  const points = masses.map(([name, weight]) => ({ node: model.getObjectByName(name)!, weight }))
  const centre = new Vector3(), point = new Vector3(), inverse = new Quaternion()
  const turn = new Quaternion(), frame = new Quaternion(), euler = new Euler()
  const lead = new Vector3()
  let previous = -1, age = -1, tight = 0, pitch = 0, lip = 0

  // Apply the lead in the skier's frame, independent of bone bind rotations.
  function wind(node: Object3D, delta: Vector3, amount: number) {
    node.parent!.getWorldQuaternion(frame).premultiply(inverse)
    turn.setFromEuler(euler.set(delta.x * amount, delta.y * amount, delta.z * amount, 'YXZ'))
    turn.multiply(frame).premultiply(frame.invert())
    node.quaternion.premultiply(turn)
  }

  return (r: Rider, input: Controls, layers: Layers, preview: boolean) => {
    if (preview) return
    const root = model.parent!
    const dt = r.time - previous
    previous = r.time
    const t = r.airTime
    if (r.support !== 'air' || (t <= 0 && !r.rampArc) || skiEvent(r, 'reset')) {
      age = -1
      pitch = r.pitch
      return
    }
    const start = age < 0 || t < age || dt < 0 || dt > 0.25
    if (start) {
      lead.set(0, 0, 0)
      tight = 0
      // The last ski length on a lip can be steeper than the average
      // launch gradient. Carry that pitch through the extension.
      lip = r.rampArc && t < 0.1 && dt > 0 && dt < 0.1
        ? MathUtils.clamp(pitch - (r.pitch - r.flip), -0.12, 0.12)
        : 0
    }
    age = t
    const step = start ? (t < 0.1 ? t : 0) : dt
    const h = r.y - surface(r.x, r.s)
    const clear = smoothstep(h, 0.05, 1.35)
    const turning = smoothstep(Math.hypot(r.spin, r.flip, r.roll), 0, 0.55)
    // Keep short hops true to the deck. Return the measured angles on
    // approach to the snow, even when the player is still rotating.
    const approach = r.rampArc ? smoothstep(t, 0.45, 1.15) : 1
    const room = 1 - approach * (1 - smoothstep(h, 0.05, 3))

    // Throw the head and shoulders first, then fold into the reach.
    const drive = (1 - smoothstep(t, 0.085, 0.28)) * (r.rampArc ? 1 : clear)
    point.set(input.flip * 0.4, -input.spin * 0.42, -input.roll * 0.25)
    lead.lerp(point.multiplyScalar(drive), -Math.expm1(-step * 17))
    // Drawing the knees in shortens the lever. The legs catch up with
    // the torso and carry through briefly after the controls go neutral.
    tight = damp(tight, r.grab ? 1 : 0, 5, step)
    const lag = 0.18 - smoothstep(t, 0.18, 1.12) * (0.05 + 0.06 * tight)
    const spinGap = yaw(r.spin, step, lag, start, input.spin) * room
    const pitchGap = flip(r.flip, step, lag * 0.84, start, input.flip) * room
    const rollGap = roll(r.roll, step, lag * 0.84, start, input.roll) * room

    // Stop following the changing grade under each half turn. On short
    // rail exits, tip the skis to the receiving slope before they touch.
    let grade = (r.pitch - r.flip) * (1 - smoothstep(h, 0.14, 3.8) * turning)
    grade += lip * (1 - smoothstep(t, 0, 0.16))
    if (layers.body?.id === 'air_spot' && h < 0.85 && r.vy < 0) {
      const dx = 0.15 * Math.sin(r.yaw), ds = 0.15 * Math.cos(r.yaw)
      const rise = snowHeight(r.x + dx, r.s + ds) - snowHeight(r.x - dx, r.s - ds)
      const align = smoothstep(layers.body.elapsed, 0, 0.12) * (1 - smoothstep(h, 0, 0.85))
      grade = MathUtils.lerp(grade, Math.atan2(rise, 0.3), align)
    }
    root.rotation.set(grade + r.flip - pitchGap, -r.yaw + spinGap, -r.roll + rollGap, 'YXZ')
    inverse.copy(root.quaternion).invert()
    // Hand contact constrains the spine. Let the eyes keep leading
    // the turn, then look downhill as the skier extends to land.
    const hands = layers.hands
    const free = !hands ? 1 : hands.id.endsWith('_reach') ? 1 - smoothstep(hands.elapsed, 0, 0.14) : 0
    const spot = r.rampArc && r.vy < 0 ? turning * clear * (1 - smoothstep(h, 1.4, 5)) : 0
    if (lead.lengthSq() > 1e-10 && free) wind(spine, lead, 0.68 * free)
    if (lead.lengthSq() > 1e-10 || spot) {
      point.copy(lead).multiplyScalar(0.32)
      point.x -= spot * 0.17
      point.y -= spot * MathUtils.clamp(spinGap, -0.25, 0.25)
      wind(neck, point, 1)
    }
    const pivot = turning * clear
    if (!pivot) return

    // The collision point follows the snow at the boots. In flight keep
    // the mass on the arc while the skis swing over the head. Translate
    // the whole pose together to preserve every hand and boot lock.
    model.updateWorldMatrix(true, true)
    centre.set(0, 0, 0)
    for (const { node, weight } of points) {
      point.setFromMatrixPosition(node.matrixWorld).sub(root.position)
      centre.addScaledVector(point, weight)
    }
    point.set(0, 0.76, 0).sub(centre).applyQuaternion(inverse)
    model.position.addScaledVector(point, pivot)
  }
}
