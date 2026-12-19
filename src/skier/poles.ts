import { Matrix4, Quaternion, Vector3, type Object3D } from 'three'
import type { Rider, Tumble } from '../contracts'
import { surface } from './clearance'

const dt = 1 / 120
// The GLB's origin is in the grip. Its cap and tip lie on local Y.
const cap = 0.07
const length = 1.15

function loosePole(mesh: Object3D, side: number) {
  const local = mesh.matrix.clone()
  const grip = new Matrix4()
  const inverse = new Matrix4()
  const rotation = new Quaternion(), turn = new Quaternion()
  const scale = new Vector3(), point = new Vector3(), axis = new Vector3()
  const ends = [new Vector3(), new Vector3()]
  const velocities = [new Vector3(), new Vector3()]
  const direction = new Vector3()
  let held = false

  function launch(hit: Tumble) {
    grip.decompose(ends[0], rotation, scale)
    direction.set(0, -1, 0).applyQuaternion(rotation)
    ends[0].addScaledVector(direction, -cap)
    ends[1].copy(ends[0]).addScaledVector(direction, length)
    const speed = Math.hypot(hit.vx, hit.vs)
    const forward = point.set(hit.vx, 0, -hit.vs).normalize()
    if (speed < 0.1) forward.set(0, 0, -1)
    const outward = axis.set(-forward.z, 0, forward.x).multiplyScalar(side)
    // Carry some impact speed past the sliding body. Unequal kicks split
    // the two arcs, with opposite cartwheels around the shaft centres.
    const kick = Math.min(4.6, 2.6 + hit.normalSpeed * 0.09 + speed * 0.04)
    velocities[0].copy(forward).multiplyScalar(speed * (0.57 + side * 0.05))
      .addScaledVector(outward, 2.35 + side * 0.35)
    velocities[0].y = kick + side * 0.45
    velocities[1].copy(velocities[0])
    axis.multiplyScalar(6 + side).addScaledVector(forward, 4 * side)
    axis.y = 2 - hit.spin * 0.3
    axis.cross(direction).multiplyScalar(length / 2)
    velocities[0].sub(axis)
    velocities[1].add(axis)
  }

  function step() {
    for (let i = 0; i < 2; i++) {
      velocities[i].y -= 9.81 * dt
      ends[i].addScaledVector(velocities[i], dt)
    }
    // Project the endpoints back onto a rigid rod, then resolve each
    // end against the slope. A tip strike can flip the handle over it.
    for (let pass = 0; pass < 4; pass++) {
      axis.subVectors(ends[1], ends[0])
      axis.multiplyScalar(0.5 * (1 - length / axis.length()))
      ends[0].add(axis)
      ends[1].sub(axis)
      for (let i = 0; i < 2; i++) {
        const p = ends[i]
        const floor = surface(p.x, -p.z, 0.05) + (i ? 0.05 : 0.07)
        if (p.y >= floor) continue
        p.y = floor
        if (pass === 0) {
          velocities[i].multiplyScalar(0.91)
          velocities[i].y = Math.max(0, -velocities[i].y * 0.24)
        }
      }
    }
    axis.subVectors(ends[1], ends[0]).normalize()
    rotation.premultiply(turn.setFromUnitVectors(direction, axis)).normalize()
    direction.copy(axis)
    // Remove axial velocity after contact, retaining the tangential spin.
    const axial = point.subVectors(velocities[1], velocities[0]).dot(axis) / 2
    velocities[0].addScaledVector(axis, axial)
    velocities[1].addScaledVector(axis, -axial)
  }

  return {
    restore() {
      local.decompose(mesh.position, mesh.quaternion, mesh.scale)
    },
    hold() {
      grip.copy(mesh.matrixWorld)
      held = true
    },
    start(hit: Tumble) {
      if (!held) {
        grip.copy(mesh.matrixWorld)
        held = true
      }
      launch(hit)
    },
    step,
    draw(frame: number) {
      // Sample the whole shaft over convex banks and narrow features.
      let lift = 0
      for (let i = 0; frame > 0 && i <= 20; i++) {
        point.copy(ends[0]).addScaledVector(direction, length * i / 20)
        const radius = i <= 3 ? 0.08 : i >= 18 ? 0.05 : 0.015
        lift = Math.max(lift, surface(point.x, -point.z, radius) + radius - point.y)
      }
      point.copy(ends[0]).addScaledVector(direction, cap)
      point.y += lift
      // Keep the original mesh and hierarchy for lighting and disposal.
      // Undo the hand transform only after normal glove clearance runs.
      mesh.matrix.compose(point, rotation, scale)
      mesh.matrix.premultiply(inverse.copy(mesh.parent!.matrixWorld).invert())
      mesh.matrix.decompose(mesh.position, mesh.quaternion, mesh.scale)
      mesh.updateWorldMatrix(false, false)
    },
  }
}

export function crashPoles(model: Object3D) {
  const poles = [
    loosePole(model.getObjectByName('left_pole')!, -1),
    loosePole(model.getObjectByName('right_pole')!, 1),
  ]
  let active: Tumble | undefined
  let frame = 0
  return {
    restore() {
      if (active) for (const pole of poles) pole.restore()
    },
    update(r: Rider, preview: boolean, reset: boolean) {
      if (preview) return
      const hit = !reset && r.support === 'fallen' ? r.tumble : undefined
      if (!hit) {
        active = undefined
        for (const pole of poles) pole.hold()
        return
      }
      const target = Math.round(Math.min(3, r.fallTime) / dt)
      if (active !== hit || target < frame) {
        active = hit
        frame = 0
        for (const pole of poles) pole.start(hit)
      }
      while (frame < target) {
        for (const pole of poles) pole.step()
        frame++
      }
      for (const pole of poles) pole.draw(frame)
    },
  }
}
