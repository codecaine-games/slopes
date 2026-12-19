import { MathUtils, Matrix4, Mesh, Quaternion, Vector3, type Object3D } from 'three'
import { DT, type Rider, type Tumble } from '../contracts'
import { surface } from './clearance'

// Both bindings are part of the ski mesh. Include the raised tips and the
// tops of the heel and toe pieces, which can hit first on an inverted ski.
const hull: Vector3[] = []
for (const [z, bottom, top] of [
  [-0.82, 0.016, 0.05], [-0.74, -0.007, 0.022], [-0.46, -0.007, 0.01],
  [-0.26, -0.007, 0.132], [-0.13, -0.007, 0.132], [0, -0.007, 0.015],
  [0.1, -0.007, 0.07], [0.25, -0.007, 0.07], [0.5, -0.007, 0.015],
  [0.78, -0.007, 0.015], [0.9, 0.016, 0.05],
]) {
  for (const x of [-0.075, 0.075]) hull.push(new Vector3(x, bottom, z), new Vector3(x, top, z))
}

function looseSki(mesh: Object3D, side: number) {
  if (!(mesh instanceof Mesh)) throw new Error('Missing ski mesh')
  // The lens uses opaque alpha to tag the rider's moving pixels. Dither
  // coverage before that pass and keep both finishes on the same shader.
  const finishes = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
  for (const material of finishes) material.alphaHash = true
  const mount = mesh.matrix.clone()
  const held = new Matrix4()
  const inverse = new Matrix4()
  const position = new Vector3(), velocity = new Vector3(), angular = new Vector3()
  const scale = new Vector3(), orientation = new Quaternion(), turn = new Quaternion()
  const axis = new Vector3(), arm = new Vector3(), normal = new Vector3()
  const point = new Vector3(), impulse = new Vector3()
  let sampled = false

  function slope(x: number, s: number) {
    normal.set(
      surface(x - 0.05, s) - surface(x + 0.05, s),
      0.1,
      surface(x, s + 0.05) - surface(x, s - 0.05),
    ).normalize()
  }

  function launch(hit: Tumble, replay: boolean) {
    if (!sampled && !replay) {
      mesh.updateWorldMatrix(true, false)
      held.copy(mesh.matrixWorld)
    }
    sampled = false
    held.decompose(position, orientation, scale)
    const speed = Math.hypot(hit.vx, hit.vs)
    const forward = point.set(hit.vx, 0, -hit.vs).normalize()
    if (speed < 0.1) forward.set(0, 0, -1)
    const across = axis.set(-forward.z, 0, forward.x)
    // A chest strike sheds more forward speed than a caught edge. The
    // two heels kick out to opposite sides of the incoming track.
    velocity.copy(forward).multiplyScalar(speed * ((hit.struck ? 0.18 : 0.49) + side * 0.045))
      .addScaledVector(across, side * (2.6 + Math.min(1.8, speed * 0.055)))
    slope(position.x, -position.z)
    velocity.y = MathUtils.clamp(-velocity.dot(normal) / normal.y, -5, 3)
      + Math.min(6.7, 4.25 + 0.08 * hit.normalSpeed + 0.045 * speed) + side * 0.48
    angular.copy(across).multiplyScalar(side * 5.6 + hit.flip * 0.5)
      .addScaledVector(forward, side * 4.2 + hit.roll * 0.55)
    angular.y = -0.55 * hit.spin + 2.7 * side
  }

  function step() {
    position.addScaledVector(velocity, DT)
    position.y -= 0.5 * 9.81 * DT * DT
    velocity.y -= 9.81 * DT
    axis.copy(angular).normalize()
    orientation.premultiply(turn.setFromAxisAngle(axis, angular.length() * DT)).normalize()

    let lift = 0
    for (const corner of hull) {
      point.copy(corner).applyQuaternion(orientation).add(position)
      const depth = surface(point.x, -point.z, 0.025) + 0.004 - point.y
      if (depth > lift) {
        lift = depth
        arm.subVectors(point, position)
      }
    }
    if (!lift) return
    position.y += lift
    slope(position.x + arm.x, -position.z - arm.z)
    // Resolve the velocity of the striking edge. A tip hit converts spin
    // into rebound and a binding hit can turn a ski over onto its base.
    const speed = point.crossVectors(angular, arm).add(velocity).dot(normal)
    if (speed < 0) {
      axis.set(0, 0, 1).applyQuaternion(orientation)
      impulse.crossVectors(arm, normal)
      const twist = impulse.dot(axis)
      const rebound = -1.24 * speed / (1 + 4 * impulse.lengthSq() + 72 * twist * twist)
      velocity.addScaledVector(normal, rebound)
      angular.addScaledVector(impulse, 4 * rebound).addScaledVector(axis, 72 * twist * rebound)
    }
    velocity.multiplyScalar(0.94)
    angular.multiplyScalar(0.9)
  }

  return {
    restore() {
      mount.decompose(mesh.position, mesh.quaternion, mesh.scale)
    },
    hold() {
      held.copy(mesh.matrixWorld)
      sampled = true
    },
    launch,
    step,
    draw() {
      // Keep the original hierarchy for materials, shadows and disposal.
      mesh.matrix.compose(position, orientation, scale)
      mesh.matrix.premultiply(inverse.copy(mesh.parent!.matrixWorld).invert())
      mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale)
      mesh.updateWorldMatrix(false, false)
    },
    fade(opacity: number) {
      mesh.visible = opacity > 0
      for (const material of finishes) material.opacity = opacity
    },
  }
}

export function crashSkis(model: Object3D) {
  const skis = [
    looseSki(model.getObjectByName('left_ski')!, -1),
    looseSki(model.getObjectByName('right_ski')!, 1),
  ]
  let active: Tumble | undefined
  let frame = 0, release = -1
  return {
    restore() {
      if (active) for (const ski of skis) ski.restore()
    },
    // Return how much of the runner's ground clearance the boots carry.
    contact(r: Rider, preview: boolean, reset: boolean) {
      if (preview) {
        if (active) for (const ski of skis) ski.fade(1)
        return 1
      }
      const hit = !reset && r.support === 'fallen' ? r.tumble : undefined
      if (!active && !hit) return 1
      const elapsed = hit || release < 0 ? 0 : r.time - release
      const target = Math.round(Math.min(3, r.fallTime + elapsed) / DT)
      if (hit && (active !== hit || target < frame)) {
        for (const ski of skis) ski.launch(hit, active === hit)
        active = hit
        frame = 0
        release = -1
      }
      if (!hit && release < 0) release = r.time
      // Fade the scattered skis where they stopped. Refit them while
      // hidden, then reveal them as the get-up puts weight on the boots.
      if (reset || (!hit && (r.support !== 'snow' || !r.fallTime || elapsed < 0 || elapsed >= 0.6))) {
        active = undefined
        for (const ski of skis) ski.fade(1)
        return 1
      }
      if (elapsed >= 0.28) {
        for (const ski of skis) ski.fade(MathUtils.smoothstep(elapsed, 0.47, 0.6))
        return MathUtils.smoothstep(elapsed, 0.28, 0.47)
      }
      for (const ski of skis) ski.fade(1 - MathUtils.smoothstep(elapsed, 0, 0.22))
      while (frame < target) {
        for (const ski of skis) ski.step()
        frame++
      }
      return 0
    },
    draw(attached: number) {
      for (const ski of skis) {
        if (attached) ski.hold()
        else ski.draw()
      }
    },
  }
}
