import { Matrix4, Quaternion, Vector3, type Object3D } from 'three'

// Solve in the preview's bind space (+X left, +Z forward). The armature
// already has a 15 degree pitch and the suit is its sibling, not its child.
const identity = new Quaternion()

function required(model: Object3D, name: string) {
  const node = model.getObjectByName(name)
  if (!node) throw new Error(`Missing skier joint: ${name}`)
  return node
}

function joint(node: Object3D) {
  const origin = node.getWorldPosition(new Vector3())
  const rotation = node.getWorldQuaternion(new Quaternion())
  const parentInverse = node.parent!.getWorldQuaternion(new Quaternion()).invert()
  const inverse = new Quaternion()
  const inverseBind = rotation.clone().invert()
  return {
    origin,
    rotationFromBind(parentDelta: Quaternion, result: Quaternion) {
      return result
        .copy(parentInverse)
        .invert()
        .premultiply(parentDelta)
        .multiply(node.quaternion)
        .multiply(inverseBind)
    },
    turn(delta: Quaternion, parentDelta = identity) {
      node.quaternion
        .copy(parentInverse)
        .multiply(inverse.copy(parentDelta).invert())
        .multiply(delta)
        .multiply(rotation)
    },
  }
}

// Two rigid links with a preferred bending plane. Clamping the reach keeps
// elbows and knees stable at extension, without stretching cuffs or boots.
function limb(start: Vector3, bend: Vector3, end: Vector3) {
  const first = bend.clone().sub(start)
  const second = end.clone().sub(bend)
  const a = first.length()
  const b = second.length()
  first.normalize()
  second.normalize()
  const axis = new Vector3()
  const upper = new Quaternion()
  const lower = new Quaternion()
  const direction = new Vector3()
  const result = { upper, lower }
  return (base: Vector3, target: Vector3, hint: Vector3) => {
    axis.subVectors(target, base)
    const d = Math.min(a + b - 0.0001, Math.max(Math.abs(a - b) + 0.0001, axis.length()))
    axis.normalize()
    const along = (d * d + a * a - b * b) / (2 * d)
    const height = Math.sqrt(Math.max(0, a * a - along * along))
    hint.addScaledVector(axis, -hint.dot(axis)).normalize()
    upper.setFromUnitVectors(
      first,
      direction.copy(axis).multiplyScalar(along).addScaledVector(hint, height).normalize(),
    )
    lower.setFromUnitVectors(
      second,
      direction
        .copy(axis)
        .multiplyScalar(d - along)
        .addScaledVector(hint, -height)
        .normalize(),
    )
    return result
  }
}

export function bindRig(model: Object3D) {
  const part = (name: string) => joint(required(model, name))
  const root = required(model, 'Pelvis')
  const bind = root.parent!.matrixWorld.clone()
  const inverse = bind.clone().invert()
  const pelvis = part('Pelvis')
  const spine = part('Spine')
  const chest = part('Chest')
  const neck = part('Neck')
  const head = part('Head')
  const hips = new Vector3()
  const torso = new Vector3()
  const tilt = new Quaternion()
  const middle = new Quaternion()
  const shoulders = new Quaternion()
  const offset = new Vector3()

  const toLocal = new Matrix4()
  const local = new Matrix4()
  const up = new Vector3(0, 1, 0)
  function readPose() {
    root.updateWorldMatrix(true, true)
    toLocal.copy(model.matrixWorld).invert()
  }
  function relative(node: Object3D) {
    return local.multiplyMatrices(toLocal, node.matrixWorld).elements
  }

  function side(sign: 1 | -1) {
    const suffix = sign === 1 ? 'L' : 'R'
    const bone = (name: string) => part(name + suffix)
    const thigh = bone('Thigh')
    const shin = bone('Shin')
    const foot = bone('Foot')
    const knee = bone('Knee')
    const skirt = bone('Skirt')
    const arm = bone('UpperArm')
    const forearm = bone('Forearm')
    const hand = bone('Hand')
    const elbow = bone('Elbow')
    const sleeve = bone('Sleeve')
    const twist = bone('Twist')
    const shoulder = bone('Shoulder')
    const leg = limb(thigh.origin, shin.origin, foot.origin)
    const reach = limb(arm.origin, forearm.origin, hand.origin)
    const pole = required(model, sign === 1 ? 'left_pole' : 'right_pole')
    const gripToWrist = hand.origin.clone().sub(pole.getWorldPosition(new Vector3()))
    const shaft = new Vector3(0, -1, 0).applyQuaternion(pole.getWorldQuaternion(new Quaternion()))
    const base = new Vector3()
    const target = new Vector3()
    const hint = new Vector3()
    const helper = new Quaternion()
    const wrist = new Quaternion()
    const ski = new Quaternion()
    const binding = new Vector3()
    const touchdown = new Vector3()
    const runner = required(model, sign === 1 ? 'left_ski' : 'right_ski')
    // The mesh origin sits ahead of the leg solver's contact point.
    const sole = new Vector3(0, 0.007, runner.getWorldPosition(new Vector3()).z)
    function contact(target: Vector3) {
      const e = relative(runner)
      target.set(e[12], 0, e[14]).sub(offset.copy(sole).applyQuaternion(ski))
    }
    function solveLeg() {
      base.subVectors(thigh.origin, pelvis.origin).applyQuaternion(tilt).add(hips)
      // Ankle offset from a point on the running surface below the boot.
      target
        .set(0, foot.origin.y + 0.007, foot.origin.z)
        .applyQuaternion(ski)
        .add(binding)
      const { upper, lower } = leg(base, target, hint)
      thigh.turn(upper, tilt)
      shin.turn(lower, upper)
      foot.turn(ski, lower)
      skirt.turn(helper.copy(tilt).slerp(upper, 0.44), tilt)
      knee.turn(helper.copy(upper).slerp(lower, 0.65), upper)
    }
    return {
      sign,
      binding,
      ski,
      // Read the recorded binding in the contact plane. Retain the
      // fore-aft stride, stance width and yaw even on the loaded side.
      runner,
      // Two compact contact pads in boot space. A loose ski can be
      // metres from the ankle and must never lift the shin or pelvis.
      bootPads: [-0.12, 0.12].map((z) => ({
        offset: new Vector3(0, 0.104, z).applyMatrix4(runner.matrix),
        radius: 0.1,
      })),
      settle(weight: number) {
        if (weight === 0) contact(touchdown)
        binding.x += (touchdown.x - binding.x) * (1 - weight)
        binding.z += (touchdown.z - binding.z) * (1 - weight)
      },
      loaded() {
        const e = relative(runner)
        if (e[13] > 0.004) return false
        ski.setFromAxisAngle(up, Math.atan2(e[8], e[10]))
        contact(binding)
        binding.y = 0
        return true
      },
      // These rotations are deltas from the same bind frame as the IK
      // solution. The ski boot allows only a small bend at the ankle.
      tumble(upper: Quaternion, lower: Quaternion, boot: Quaternion, armTurn: Quaternion, reachTurn: Quaternion) {
        thigh.turn(upper, tilt)
        shin.turn(lower, upper)
        foot.turn(boot, lower)
        skirt.turn(helper.copy(tilt).slerp(upper, 0.44), tilt)
        knee.turn(helper.copy(upper).slerp(lower, 0.65), upper)
        arm.turn(armTurn, shoulders)
        forearm.turn(reachTurn, armTurn)
        hand.turn(reachTurn, reachTurn)
        shoulder.turn(helper.copy(shoulders).slerp(armTurn, 0.78), shoulders)
        sleeve.turn(reachTurn, armTurn)
        twist.turn(reachTurn, armTurn)
        elbow.turn(helper.copy(armTurn).slerp(reachTurn, 0.63), armTurn)
      },
      plant(kneeOut: number) {
        hint.set(kneeOut, 0, 1)
        solveLeg()
      },
      // The animation chooses the knee plane. Contact still fixes the
      // ankle and ski, even for packs authored with a different stride.
      lockFoot() {
        hint.subVectors(shin.origin, thigh.origin).applyQuaternion(thigh.rotationFromBind(tilt, helper))
        solveLeg()
      },
      hold(grip: Vector3, poleDirection: Vector3, tuck: number) {
        base.subVectors(arm.origin, chest.origin).applyQuaternion(shoulders).add(torso)
        wrist.setFromUnitVectors(shaft, poleDirection.normalize())
        target.copy(gripToWrist).applyQuaternion(wrist).add(grip)
        hint.set(sign * 0.9, -0.45, -1).applyQuaternion(shoulders)
        // In a deep tuck, drop the elbows under the grips instead of
        // following the jacket's forward pitch up past the helmet.
        hint.y -= 1.75 * tuck
        const { upper, lower } = reach(base, target, hint)
        arm.turn(upper, shoulders)
        forearm.turn(lower, upper)
        hand.turn(wrist, lower)
        shoulder.turn(helper.copy(shoulders).slerp(upper, 0.78), shoulders)
        sleeve.turn(lower, upper)
        twist.turn(lower, upper)
        elbow.turn(helper.copy(upper).slerp(lower, 0.63), upper)
      },
    }
  }

  const left = side(1)
  const right = side(-1)
  const sides = [left, right]
  const wrists = [required(model, 'HandL'), required(model, 'HandR')]
  const helmet = required(model, 'Head')
  const lens = required(model, 'Lens')
  // Joint-to-surface clearances include the padded suit and helmet.
  const contacts = [
    { node: root, radius: 0.16 },
    { node: helmet, radius: 0.17 },
    ...wrists.map((node) => ({ node, radius: 0.075 })),
    ...['L', 'R'].flatMap((side) => [
      { node: required(model, 'Elbow' + side), radius: 0.095 },
      { node: required(model, 'Knee' + side), radius: 0.115 },
    ]),
  ]
  function pin(stride = false) {
    hips.copy(root.position).applyMatrix4(bind)
    pelvis.rotationFromBind(identity, tilt)
    if (stride) readPose()
    if (!stride || left.loaded()) left.lockFoot()
    if (!stride || right.loaded()) right.lockFoot()
  }
  return {
    hips,
    tilt,
    shoulders,
    floorContact: 0,
    sides,
    left,
    right,
    pin,
    // Contact fixes height immediately. Bring the feet into the new
    // stance over several frames instead of snapping at touchdown.
    settle(weight: number) {
      if (weight === 0) readPose()
      for (const side of sides) side.settle(weight)
    },
    stride() {
      pin(true)
    },
    // A ski-relative fall lacks a floor height. Translate the entire
    // pose as one unit, without changing any of the captured joint angles.
    groundFall() {
      readPose()
      let floor = Math.min(relative(helmet)[13] - 0.15, relative(root)[13] - 0.16)
      for (const wrist of wrists) floor = Math.min(floor, relative(wrist)[13] - 0.07)
      for (const side of sides) {
        const e = relative(side.runner)
        floor = Math.min(floor, e[13] - 0.007 - 0.067 * Math.abs(e[1]) - 0.7 * Math.abs(e[9]))
      }
      root.position.applyMatrix4(bind)
      root.position.y -= floor
      root.position.applyMatrix4(inverse)
    },
    // Clamp in world space after blending. A hand or knee can be a
    // metre uphill of the physics root. Only lift the animated pelvis,
    // never the rider or the root that sets the direction of travel.
    clearSnow(height: (x: number, s: number) => number, released = false) {
      root.updateWorldMatrix(true, true)
      let lift = 0
      for (const { node, radius } of contacts) {
        const e = node.matrixWorld.elements
        lift = Math.max(lift, height(e[12], -e[14]) + radius - e[13])
      }
      if (released) {
        for (const side of sides) {
          for (const pad of side.bootPads) {
            offset.copy(pad.offset).applyMatrix4(side.runner.parent!.matrixWorld)
            lift = Math.max(lift, height(offset.x, -offset.z) + pad.radius - offset.y)
          }
        }
        const crown = lens.matrixWorld.elements
        lift = Math.max(lift, height(crown[12], -crown[14]) + 0.16 - crown[13])
      }
      if (lift > 0) {
        const e = toLocal.copy(root.parent!.matrixWorld).invert().elements
        root.position.addScaledVector(offset.set(e[4], e[5], e[6]), lift)
      }
    },
    bend(look: Quaternion) {
      root.position.copy(hips).applyMatrix4(inverse)
      pelvis.turn(tilt)
      middle.copy(tilt).slerp(shoulders, 0.55)
      spine.turn(middle, tilt)
      chest.turn(shoulders, middle)
      torso.subVectors(spine.origin, pelvis.origin).applyQuaternion(tilt).add(hips)
      torso.add(offset.subVectors(chest.origin, spine.origin).applyQuaternion(middle))
      middle.copy(shoulders).slerp(look, 0.46)
      neck.turn(middle, shoulders)
      head.turn(look, middle)
    },
  }
}
