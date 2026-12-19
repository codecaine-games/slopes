import { MathUtils, Quaternion, Vector3, type Object3D } from 'three'
import { DT, skiEvent, type Rider, type Tumble } from '../contracts'
import { obstacles } from '../course'
import { surface } from './clearance'
import type { bindRig } from './rig'

// World axes, translated with the existing slide collider. The centre of mass
// follows the run. Gravity and contact impulses move the limbs around it.
const v = () => new Vector3()
const q = () => new Quaternion()
const x = v(),
  y = v(),
  axis = v(),
  error = v(),
  spin = v()
const turn = q()
function rotate(orientation: Quaternion, omega: Vector3, scale: number) {
  const speed = omega.length()
  if (speed < 1e-8) return
  axis.copy(omega).multiplyScalar(1 / speed)
  orientation.premultiply(turn.setFromAxisAngle(axis, speed * scale)).normalize()
}
function rotationVector(rotation: Quaternion, out: Vector3) {
  out.set(rotation.x, rotation.y, rotation.z)
  const s = out.length()
  if (s < 1e-8) return out.setScalar(0)
  return out.multiplyScalar(((rotation.w < 0 ? -2 : 2) * Math.atan2(s, Math.abs(rotation.w))) / s)
}

// Keep the same arc as the recovery pose moves past a half turn. A fresh
// shortest arc each frame would reverse the joint in the middle of a blend.
function recover(from: Quaternion, to: Quaternion, mix: number, previous: Quaternion) {
  const delta = turn.copy(from).invert().multiply(to)
  if (previous.dot(delta) < 0) delta.set(-delta.x, -delta.y, -delta.z, -delta.w)
  previous.copy(delta)
  if (delta.w >= 0) return from.slerp(to, mix)
  // Split the longer turn into two arcs that slerp can follow directly.
  delta.w += 1
  delta.normalize().premultiply(from)
  return mix < 0.5 ? from.slerp(delta, 2 * mix) : from.copy(delta).slerp(to, 2 * mix - 1)
}

class Link {
  readonly position = v()
  readonly rotation = q()
  readonly velocity = v()
  readonly angular = v()
  readonly last = v()
  readonly prior = q()
  readonly centre: Vector3
  readonly origin: Vector3
  readonly bindInverse: Quaternion
  readonly weight: number
  readonly inertia: number
  readonly local = q()

  constructor(
    readonly bone: Object3D,
    end: Vector3,
    mass: number,
    radius: number,
  ) {
    this.origin = bone.getWorldPosition(v())
    this.centre = this.origin.clone().lerp(end, 0.5)
    this.bindInverse = bone.getWorldQuaternion(q()).invert()
    this.weight = 1 / mass
    this.inertia = this.weight / (radius * radius)
  }

  place(root: Vector3, velocity: Vector3, omega: Vector3, pivot: Vector3) {
    this.bone.getWorldQuaternion(this.rotation).multiply(this.bindInverse)
    this.bone.getWorldPosition(this.position).sub(root)
    this.position.add(x.subVectors(this.centre, this.origin).applyQuaternion(this.rotation))
    this.velocity.crossVectors(omega, x.subVectors(this.position, pivot)).add(velocity)
    this.angular.copy(omega)
  }

  predict() {
    this.last.copy(this.position)
    this.prior.copy(this.rotation)
    this.velocity.y -= 9.81 * DT
    this.position.addScaledVector(this.velocity, DT)
    rotate(this.rotation, this.angular, DT)
  }

  finish() {
    this.velocity
      .subVectors(this.position, this.last)
      .multiplyScalar(0.987 / DT)
      .clampLength(0, 10)
    rotationVector(turn.copy(this.prior).invert().premultiply(this.rotation), this.angular)
      .multiplyScalar(0.986 / DT)
      .clampLength(0, 15)
  }

  // Effective inverse mass along an impulse, including its lever arm.
  inverseMass(arm: Vector3, n: Vector3) {
    return this.weight + this.inertia * spin.crossVectors(arm, n).lengthSq()
  }

  push(arm: Vector3, n: Vector3, amount: number) {
    this.position.addScaledVector(n, amount * this.weight)
    rotate(this.rotation, spin.crossVectors(arm, n), amount * this.inertia)
  }
}

function socket(a: Link, b: Link, lower: Vector3, upper: Vector3) {
  const from = b.origin.clone().sub(a.centre)
  const to = b.origin.clone().sub(b.centre)
  return () => {
    // Limit relative swing and twist in the parent's bind axes. Knees
    // and elbows have one wide axis, hips and shoulders have three.
    rotationVector(turn.copy(a.rotation).invert().multiply(b.rotation), error)
    error.sub(x.copy(error).clamp(lower, upper)).applyQuaternion(a.rotation)
    const w = 0.7 / (a.inertia + b.inertia)
    rotate(a.rotation, error, w * a.inertia)
    rotate(b.rotation, error, -w * b.inertia)
    x.copy(from).applyQuaternion(a.rotation)
    y.copy(to).applyQuaternion(b.rotation)
    error.copy(b.position).add(y).sub(a.position).sub(x)
    const d = error.length()
    if (d < 1e-7) return
    error.multiplyScalar(1 / d)
    const impulse = d / (a.inverseMass(x, error) + b.inverseMass(y, error))
    a.push(x, error, impulse)
    b.push(y, error, -impulse)
  }
}

function contact(body: Link, bind: Vector3, radius: number) {
  const offset = bind.clone().sub(body.centre)
  const normal = v(),
    plane = v(),
    rel = v()
  return {
    sample(root: Vector3) {
      plane.copy(offset).applyQuaternion(body.rotation).add(body.position)
      const px = plane.x + root.x,
        s = -plane.z - root.z
      const floor = surface(px, s, radius)
      const near = plane.y + root.y - floor < radius + 0.16
      normal.set(0, 1, 0)
      if (near) {
        const dx = (surface(px + 0.04, s, radius) - surface(px - 0.04, s, radius)) / 0.08
        const ds = (surface(px, s + 0.04, radius) - surface(px, s - 0.04, radius)) / 0.08
        normal.set(-dx, 1, ds).normalize()
      }
      plane.y = floor - root.y
    },
    solve() {
      rel.copy(offset).applyQuaternion(body.rotation)
      const depth = radius - error.copy(rel).add(body.position).sub(plane).dot(normal)
      if (depth <= 0) return
      body.push(rel, normal, Math.min(0.08, depth) / body.inverseMass(rel, normal))
    },
  }
}

export function ragdoll(model: Object3D, rig: ReturnType<typeof bindRig>) {
  const node = (name: string) => model.getObjectByName(name)!
  const at = (name: string) => node(name).getWorldPosition(v())
  const links: Link[] = []
  const sockets: Array<() => void> = []
  const pads: ReturnType<typeof contact>[] = []
  function segment(name: string, end: string, mass: number, radius: number) {
    const body = new Link(node(name), at(end), mass, radius)
    links.push(body)
    return body
  }
  const hip = segment('Pelvis', 'Chest', 18, 0.23)
  const chest = segment('Chest', 'Head', 24, 0.25)
  const head = segment('Head', 'Lens', 4.8, 0.13)
  sockets.push(
    socket(hip, chest, v().set(-0.5, -0.68, -0.46), v().set(0.7, 0.68, 0.46)),
    socket(chest, head, v().set(-0.42, -0.75, -0.38), v().set(0.6, 0.75, 0.38)),
  )
  pads.push(
    contact(hip, hip.origin, 0.18),
    contact(chest, chest.origin, 0.19),
    contact(head, head.origin, 0.17),
    contact(head, at('Lens'), 0.16),
  )
  const limbs = rig.sides.map((side) => {
    const suffix = side.sign === 1 ? 'L' : 'R'
    const thigh = segment('Thigh' + suffix, 'Shin' + suffix, 8, 0.19)
    const shin = segment('Shin' + suffix, 'Foot' + suffix, 4.5, 0.18)
    const boot = new Link(node('Foot' + suffix), side.runner.localToWorld(v().set(0, 0.07, 0.06)), 2, 0.14)
    links.push(boot)
    const arm = segment('UpperArm' + suffix, 'Forearm' + suffix, 3, 0.15)
    const sleeve = segment('Forearm' + suffix, 'Hand' + suffix, 2.5, 0.18)
    sockets.push(
      socket(
        hip,
        thigh,
        v().set(-1.6, -0.56, side.sign > 0 ? -0.19 : -0.9),
        v().set(0.48, 0.56, side.sign > 0 ? 0.9 : 0.19),
      ),
      socket(thigh, shin, v().set(-0.58, -0.15, -0.12), v().set(1.75, 0.15, 0.12)),
      socket(shin, boot, v().set(-0.24, -0.13, -0.14), v().set(0.3, 0.13, 0.14)),
      socket(
        chest,
        arm,
        v().set(-2.5, -1.2, side.sign > 0 ? -0.4 : -1.95),
        v().set(1.2, 1.2, side.sign > 0 ? 1.95 : 0.4),
      ),
      socket(arm, sleeve, v().set(-1.14, -0.48, -0.46), v().set(0.74, 0.48, 0.46)),
    )
    pads.push(
      contact(shin, shin.origin, 0.12),
      ...side.bootPads.map(({ offset, radius }) => contact(boot, boot.bone.localToWorld(offset.clone()), radius)),
      contact(arm, arm.origin, 0.14),
      contact(sleeve, sleeve.origin, 0.1),
      contact(sleeve, at('Hand' + suffix), 0.115),
    )
    return {
      kick(across: Vector3, forward: Vector3, strength: number, lead: number) {
        // The downhill leg folds while the other kicks clear. Release
        // the wrists outwards as the grips leave the hands.
        const sideKick = -side.sign * strength
        sleeve.velocity.addScaledVector(across, sideKick).addScaledVector(forward, sideKick * lead)
        boot.velocity.addScaledVector(across, sideKick * 0.78).addScaledVector(forward, -sideKick * lead)
        boot.velocity.y += strength * (side.sign === lead ? 1.3 : 0.4)
        shin.angular.addScaledVector(across, sideKick * lead * 2.6)
      },
      pose() {
        side.tumble(thigh.local, shin.local, boot.local, arm.local, sleeve.local)
      },
    }
  })
  const pelvis = node('Pelvis')
  const pose: { node: Object3D; rotation: Quaternion; entry: Quaternion; arc: Quaternion }[] = []
  pelvis.traverse((node) => {
    if (node.type === 'Bone') pose.push({ node, rotation: q(), entry: q(), arc: q() })
  })
  const centre = v(),
    normal = v(),
    root = v(),
    saved = v(),
    angular = v(),
    velocity = v(),
    pivot = v()
  const inverse = q(),
    entry = q(),
    initial = v()
  let active: Tumble | undefined
  let frame = 0,
    release = 0,
    weight = 0,
    lastTime = 0,
    releasedWeight = 0
  let blockers: { x: number; s: number; radius: number; top: number }[] = []

  function start(r: Rider, hit: Tumble) {
    active = hit
    frame = release = 0
    weight = 1
    // Read the live pose before resetting the mixer or adopting slide yaw.
    model.updateWorldMatrix(true, true)
    model.parent!.getWorldPosition(root)
    pelvis.getWorldPosition(pivot).sub(root)
    for (const p of pose) {
      p.entry.copy(p.node.quaternion)
      p.arc.identity()
    }
    pelvis.getWorldQuaternion(entry)
    const speed = Math.hypot(hit.vx, hit.vs)
    const forward = new Vector3(hit.vx, 0, -hit.vs)
    if (speed < 0.1) forward.set(Math.sin(r.yaw), 0, -Math.cos(r.yaw))
    forward.normalize()
    const magnitude = Math.min(7, 2.1 + speed * 0.15 + hit.normalSpeed * 0.11)
    angular.set(hit.flip, -hit.spin, -hit.roll).applyAxisAngle(y.set(0, 1, 0), -r.yaw)
    // A caught ski pitches the upper body ahead. A chest strike stops it
    // while the boots carry on. Side deflection supplies the roll.
    angular.addScaledVector(axis.set(forward.z, 0, -forward.x), magnitude * (hit.struck ? -1 : 1))
    angular.addScaledVector(forward, MathUtils.clamp((hit.vx - r.vx) * 0.38 + r.lead * 1.7, -5, 5))
    angular.clampLength(0, 11)
    velocity.copy(forward).multiplyScalar(Math.min(1.8, speed * 0.09))
    velocity.y = Math.min(2.4, 0.35 + hit.normalSpeed * 0.12 + speed * 0.035)
    for (const link of links) link.place(root, velocity, angular, pivot)
    const across = axis.set(-forward.z, 0, forward.x)
    for (const limb of limbs) limb.kick(across, forward, magnitude * 0.44, r.lead)
    const reach = 4 + Math.hypot(r.vx, r.vs) * 2.2
    blockers = obstacles
      .filter((o) => Math.hypot(r.x - o.x, r.s - o.s) < reach + o.radius)
      .map((o) => ({ ...o, top: surface(o.x, o.s) + o.height }))
  }

  function step() {
    centre.set(0, 0, 0)
    let mass = 0
    for (const b of links) {
      b.predict()
      centre.addScaledVector(b.position, 1 / b.weight)
      mass += 1 / b.weight
    }
    // The slide solver owns travel along the slope. Measuring the shift
    // horizontally would count a standing skier's height as downhill
    // travel and kick the body uphill on the first simulation step.
    centre.projectOnPlane(normal)
    centre.multiplyScalar(1 / mass)
    if (centre.length() > 0.35) {
      centre.setLength(centre.length() - 0.35)
      for (const b of links) b.position.sub(centre)
    }
    for (const p of pads) p.sample(root)
    for (let i = 0; i < 7; i++) {
      for (const join of sockets) join()
      for (const p of pads) p.solve()
      for (const o of blockers) {
        if (Math.abs(o.s + root.z) > o.radius + 3 || Math.abs(o.x - root.x) > o.radius + 3) continue
        for (const b of links) {
          const dx = root.x + b.position.x - o.x,
            dz = root.z + b.position.z + o.s
          const d = Math.hypot(dx, dz)
          if (d < 1e-6 || d > o.radius + 0.16 || root.y + b.position.y > o.top) continue
          b.position.addScaledVector(x.set(dx, 0, dz), (o.radius + 0.16 - d) / d)
        }
      }
    }
    for (const b of links) b.finish()
  }

  return {
    get active() {
      return weight > 0
    },
    capture(r: Rider) {
      const reset = skiEvent(r, 'reset')
      if (
        reset ||
        r.time < lastTime ||
        (r.support === 'fallen' ? !r.tumble : r.support !== 'snow' || !r.fallTime)
      ) {
        active = undefined
        weight = 0
      }
      if (!reset && r.support === 'fallen' && r.tumble && active !== r.tumble) start(r, r.tumble)
      lastTime = r.time
    },
    pose(r: Rider) {
      if (!active || !weight) return
      root.set(r.x, r.y, -r.s)
      model.getWorldQuaternion(inverse).invert()
      normal.setFromMatrixColumn(model.matrixWorld, 1).normalize()
      if (r.support !== 'fallen') {
        if (!release) {
          release = r.time
          releasedWeight = weight
        }
        weight = releasedWeight * (1 - MathUtils.smoothstep(r.time - release, 0, 0.5))
      } else {
        const last = Math.round(Math.min(r.fallTime, 2.2) / DT)
        while (frame < last) {
          step()
          frame++
        }
        weight = 1 - MathUtils.smoothstep(r.fallTime, 1.35, 2.2)
      }
      if (weight <= 0) return
      if (weight < 1) {
        saved.copy(pelvis.position)
        for (const p of pose) p.rotation.copy(p.node.quaternion)
      }
      for (const b of links) b.local.multiplyQuaternions(inverse, b.rotation)
      rig.hips.subVectors(hip.origin, hip.centre).applyQuaternion(hip.rotation).add(hip.position).add(root)
      model.worldToLocal(rig.hips)
      rig.tilt.copy(hip.local)
      rig.shoulders.copy(chest.local)
      rig.bend(head.local)
      for (const limb of limbs) limb.pose()
      const enter = MathUtils.smoothstep(frame * DT, 0, 0.14)
      if (enter < 1) {
        // The slide can reset pitch and roll between two draws. Blend in
        // world orientation so an inverted landing starts inverted.
        pelvis.parent!.getWorldQuaternion(inverse).invert()
        pelvis.position.lerp(pelvis.parent!.worldToLocal(initial.copy(pivot).add(root)), 1 - enter)
        for (const p of pose) {
          const start = p.node === pelvis ? inverse.multiply(entry) : p.entry
          p.node.quaternion.slerp(start, 1 - enter)
        }
      }
      if (weight < 1) {
        pelvis.position.lerp(saved, 1 - weight)
        for (const p of pose) recover(p.node.quaternion, p.rotation, 1 - weight, p.arc)
      }
    },
  }
}
