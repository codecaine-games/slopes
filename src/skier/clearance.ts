import { Mesh, Quaternion, Vector3, type Object3D } from 'three'
import type { bindRig } from './rig'
import { approachLength, center, features, kickers, rampLength, snowHeight } from '../course'

// Include the footprint of thin decks. Sample the pipe, kickers and banks at
// the contact point, which can be well uphill of the rider's centre.
export function surface(x: number, s: number, margin = 0) {
  let y = snowHeight(x, s)
  for (let i = 0; i < features.length; i++) {
    const f = features[i]
    if (s < f.start - margin || s > f.end + margin || Math.abs(x - f.x(s)) > f.width / 2 + margin) continue
    y = Math.max(y, f.y(Math.max(f.start, Math.min(s, f.end))))
  }
  return y
}

// The binding stays rigid, but each end has its own morph. Cache the
// underside and outer rail of each section once, including both upturns.
// Read the live morphs after the pose, not the unbent ski bounds.
function runningEdge(node: Object3D) {
  if (!(node instanceof Mesh)) throw Error('Missing ski geometry')
  const position = node.geometry.getAttribute('position')
  const samples = new Map<number, number>()
  const base = new Map<number, number>()
  let nose = 0, tail = 0
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i), y = position.getY(i), z = position.getZ(i)
    if (z > position.getZ(nose)) nose = i
    if (z < position.getZ(tail)) tail = i
    // Ignore boot hardware on the rigid centre section.
    if (Math.abs(z) <= 0.26 && y > 0.013) continue
    const section = 2 * Math.round(z * 12) + Number(x > 0)
    const contact = base.get(section)
    if (contact === undefined || y - Math.abs(x) < position.getY(contact) - Math.abs(position.getX(contact)))
      base.set(section, i)
    const bin = 4 * Math.round(z * 1000) + (x > 0 ? 2 : 0)
    const bottom = samples.get(bin)
    const edge = samples.get(bin + 1)
    if (bottom === undefined || y < position.getY(bottom)) samples.set(bin, i)
    if (edge === undefined || Math.abs(x) > Math.abs(position.getX(edge))) samples.set(bin + 1, i)
  }

  // The centre of each curved end extends beyond the last edge.
  // The first part covers the smooth groomed lane at 8 cm intervals.
  // Use every section on the pipe, jumps, banks and raised decks.
  const indices = new Set(base.values()).add(nose).add(tail)
  const flatLength = indices.size * 5
  for (const i of samples.values()) indices.add(i)
  // The relative morphs only change Y and Z. Pack the coefficients at
  // load time so contact doesn't fetch three attributes for every test.
  const data = new Float64Array(5 * indices.size)
  let cursor = 0
  for (const i of indices) {
    const z = position.getZ(i)
    const morph = node.geometry.morphAttributes.position![z > 0 ? 0 : 1]
    data[cursor++] = position.getX(i)
    data[cursor++] = position.getY(i)
    data[cursor++] = z
    data[cursor++] = morph.getY(i)
    data[cursor++] = morph.getZ(i)
  }
  const weights = node.morphTargetInfluences!
  return (flat: boolean) => {
    const m = node.matrixWorld.elements
    const length = flat ? flatLength : data.length
    // Include the nominal running plane under the boot during compression.
    let lift = surface(m[12] - 0.007 * m[4], 0.007 * m[6] - m[14]) - m[13] + 0.007 * m[5]
    for (let i = 0; i < length; i += 5) {
      const weight = weights[data[i + 2] > 0 ? 0 : 1]
      const x = data[i]
      const y = data[i + 1] + weight * data[i + 3]
      const z = data[i + 2] + weight * data[i + 4]
      const wx = m[0] * x + m[4] * y + m[8] * z + m[12]
      const wy = m[1] * x + m[5] * y + m[9] * z + m[13]
      const ws = -(m[2] * x + m[6] * y + m[10] * z + m[14])
      lift = Math.max(lift, surface(wx, ws) - wy)
    }
    // Allow for the rounded steel edge between samples. A millimetre
    // of lateral error projects to a larger height on a steep section.
    return lift + (Math.abs(m[1]) > 0.5 || Math.abs(m[9]) > 0.5 ? 0.0015 : 0.0006)
  }
}

function nearFeature(s: number) {
  for (let i = 0; i < features.length; i++) {
    const f = features[i]
    if (s >= f.start - approachLength - 2 && s <= f.end + 2) return true
  }
  for (let i = 0; i < kickers.length; i++) {
    const jump = kickers[i]
    if (s >= jump.lip - rampLength(jump) - 2 && s <= jump.landing + 2) return true
  }
  return false
}

export function skiContact(model: Object3D, rig: ReturnType<typeof bindRig>) {
  const left = runningEdge(rig.left.runner)
  const right = runningEdge(rig.right.runner)
  const vertical = new Vector3()
  return (planted: boolean, x: number, s: number, attached: number) => {
    const flat = planted && Math.abs(x - center(s)) < 3 && !nearFeature(s)
    const l = left(flat), r = right(flat)
    let lift = Math.max(l, r)
    if (lift <= 0) return
    // Raise just the loaded uphill foot on a bank. Keep the other ski
    // down. A stride, grab or roll instead keeps the authored separation.
    if (planted && Math.abs(l - r) > 0.002) {
      const side = l > r ? rig.left : rig.right
      const m = model.matrixWorld.elements
      const shared = Math.max(0, Math.min(l, r))
      side.binding.addScaledVector(vertical.set(m[1], m[5], m[9]), lift - shared)
      side.lockFoot()
      lift = shared
    }
    // Move the visual pose along world up even during a spin. The physics
    // root, the bindings in model space and the next clip sample stay put.
    const m = model.parent!.matrixWorld.elements
    model.position.addScaledVector(vertical.set(m[1], m[5], m[9]), lift * attached)
    model.updateWorldMatrix(false, true)
  }
}

export function equipmentContact(model: Object3D, side: 'L' | 'R') {
  const arm = model.getObjectByName('UpperArm' + side)!
  const hand = model.getObjectByName('Hand' + side)!
  const pole = model.getObjectByName(side === 'L' ? 'left_pole' : 'right_pole')!
  const rest = pole.quaternion.clone()
  const points = [
    { node: hand, radius: 0.08 },
    { node: pole, radius: 0.074 },
    { node: model.getObjectByName('Fingers' + side)!, radius: 0.057 },
    { node: model.getObjectByName('Tips' + side)!, radius: 0.05 },
    { node: model.getObjectByName('ThumbTip' + side)!, radius: 0.042 },
  ]
  const normal = new Vector3()
  const axis = new Vector3()
  const direction = new Vector3()
  const origin = new Vector3()
  const outward = new Vector3()
  const rotation = new Quaternion()
  const parent = new Quaternion()
  const initial = new Quaternion()
  const previous = new Vector3()
  const identity = new Quaternion()
  let last = -Infinity
  let correcting = false

  function gloveClear() {
    for (let i = 0; i < points.length; i++) {
      const { node, radius } = points[i]
      const e = node.matrixWorld.elements
      const x = e[12],
        s = -e[14],
        y = e[13]
      const gap = y - surface(x, s, radius)
      if (gap < radius) return false
      // On a steep wall the outside of a glove can hit even though the
      // centre clears. Sample around the padded section of each finger.
      if (gap > 0.4) continue
      const d = radius * 0.8
      if (
        y <
        radius * 0.65 + Math.max(surface(x - d, s), surface(x + d, s), surface(x, s - d), surface(x, s + d))
      )
        return false
    }
    return true
  }

  function poleClear() {
    const e = pole.matrixWorld.elements
    // Local -Y runs down the shaft. The 43 mm basket sits 80 mm up
    // from the tip. Check its rim as well as the centre on steep walls.
    const x = e[12] - e[4]
    const s = -e[14] + e[6]
    const y = e[13] - e[5]
    if (y - surface(x, s, 0.05) < 0.23) {
      for (let i = 0; i < 8; i++) {
        const a = (i * Math.PI) / 4
        const u = 0.045 * Math.cos(a)
        const v = 0.045 * Math.sin(a)
        if (
          y + u * e[1] + v * e[9] <
          surface(x + u * e[0] + v * e[8], s - u * e[2] - v * e[10], 0.02) + 0.009
        )
          return false
      }
    }
    for (let i = 18; i > 0; i--) {
      const d = i * 0.06
      if (e[13] - d * e[5] < surface(e[12] - d * e[4], -e[14] + d * e[6], 0.04) + 0.018) return false
    }
    return true
  }

  // Rotate rigidly around the shoulder or grip. Search for the first
  // clear angle toward the local surface normal. Never pull up the skis.
  function clear(node: Object3D, test: () => boolean) {
    if (test()) return false
    origin.setFromMatrixPosition(node.matrixWorld)
    direction.setFromMatrixPosition(pole.matrixWorld)
    const { x, z } = direction
    normal
      .set(
        snowHeight(x - 0.05, -z) - snowHeight(x + 0.05, -z),
        0.1,
        snowHeight(x, -z + 0.05) - snowHeight(x, -z - 0.05),
      )
      .normalize()
    if (node === pole) {
      direction.set(0, -1, 0).transformDirection(pole.matrixWorld)
      // A pole pointing straight into the snow has no preferred tangent.
      // Guide it outside the rider so it cannot flip across the legs.
      const into = -direction.dot(normal)
      if (into > 0.5) {
        outward.setFromMatrixPosition(model.matrixWorld).sub(origin).projectOnPlane(normal).normalize()
        normal.addScaledVector(outward, -3 * (into - 0.5)).normalize()
      }
    } else direction.sub(origin).normalize()
    axis.crossVectors(direction, normal)
    if (axis.lengthSq() < 1e-8) axis.set(1, 0, 0)
    parent.setFromRotationMatrix(node.parent!.matrixWorld).normalize().invert()
    axis.normalize().applyQuaternion(parent)
    initial.copy(node.quaternion)
    let lo = 0,
      hi = direction.angleTo(normal)
    for (let i = 0; i < 9; i++) {
      const angle = (hi + lo) / 2
      node.quaternion.copy(initial).premultiply(rotation.setFromAxisAngle(axis, angle))
      node.updateWorldMatrix(false, true)
      if (test()) hi = angle
      else lo = angle
    }
    node.quaternion.copy(initial).premultiply(rotation.setFromAxisAngle(axis, hi))
    node.updateWorldMatrix(false, true)
    return true
  }

  return (time: number, reset: boolean, yaw: number) => {
    // Pole meshes inherit hand motion but have no authored joint track.
    pole.quaternion.copy(rest)
    if (yaw) {
      // Use the skier's up axis during flips and spins. Terrain contact
      // below still takes precedence over the clip's pole angle.
      parent.setFromRotationMatrix(hand.matrixWorld).normalize().invert()
      axis.setFromMatrixColumn(model.matrixWorld, 1).normalize().applyQuaternion(parent)
      pole.quaternion.premultiply(rotation.setFromAxisAngle(axis, yaw))
    }
    pole.updateWorldMatrix(false, false)
    clear(arm, gloveClear)
    const adjusted = clear(pole, poleClear)
    const dt = time - last
    last = time
    direction.set(0, -1, 0).transformDirection(pole.matrixWorld)
    // Keep the pole on the same side of the grip through a fall. Limit
    // only the correction and its release, then enforce contact again.
    if ((adjusted || correcting) && !reset && dt >= 0 && dt < 0.1 && direction.angleTo(previous) > 18 * dt) {
      rotation.setFromUnitVectors(direction, previous).rotateTowards(identity, 18 * dt)
      parent.setFromRotationMatrix(hand.matrixWorld).normalize()
      rotation.multiply(parent)
      pole.quaternion.premultiply(rotation.premultiply(parent.invert()))
      pole.updateWorldMatrix(false, false)
      clear(pole, poleClear)
      direction.set(0, -1, 0).transformDirection(pole.matrixWorld)
      correcting = true
    } else correcting = adjusted
    previous.copy(direction)
  }
}
