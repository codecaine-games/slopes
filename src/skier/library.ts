import { Schema } from 'effect'
import { MathUtils, Quaternion, Vector3, type Object3D } from 'three'
import { skiEvent, type Layers, type Rider } from '../contracts'
import { graph } from '../motion/graph'
import type { bindRig } from './rig'

const header = Schema.decodeUnknownSync(
  Schema.Struct({
    bones: Schema.Array(Schema.String),
    clips: Schema.Array(
      Schema.Struct({ name: Schema.String, frames: Schema.Number, floor: Schema.optional(Schema.Boolean) }),
    ),
  }),
)

// One row per exported graph state. The exporter uses the state ID as
// the clip name and appends _right or replaces _left on mirrored cuts.
// Absent cuts deliberately leave the procedural channel in charge.
type Lock = 'planted' | 'stride' | 'free'
const strides = new Set([
  'push_start',
  'double_pole',
  'shuffle',
  'skate',
  'ollie',
  'nollie',
  'rail_pop',
  'rail_hop_off_left',
  'land_one_ski',
])
const free = new Set(['air', 'grab', 'fall', 'recover'])
const stops = new Set(['hockey_stop_left', 'brake_slide_left', 'brake_out_left'])
const skiing = new Set(['ready', 'ride', 'tuck'])
for (const id of graph.ids) if (graph.state(id).group === 'turn') skiing.add(id)

export function motionTable(library: Library) {
  const table = new Map<
    string,
    { left: string; right: string; lock: Lock; roll: number; landing: boolean; entry: number; poleYaw: number }
  >()
  for (const id of graph.ids) {
    const { source, group, of } = graph.state(id)
    // Until the deep take ships, keep T02 through the entire turn.
    const base = id === 'carve_deep_left' && !library.takes.has(id) ? 'carve_left' : id
    const left = source?.type === 'shared' ? source.of : base
    if (!left || !library.takes.has(left)) continue
    const right = left.replace(/(_left)?$/, '_right')
    table.set(id, {
      left,
      right: library.takes.has(right) ? right : left,
      lock: free.has(group) ? 'free' : strides.has(left) ? 'stride' : 'planted',
      // Most older falls were levelled against the skis. The repaired
      // sit and roll already include the complete floor-relative rotation.
      // T12 slides on a bank of about 61 degrees. The moving get-up
      // starts short of 90 degrees to keep its first ski level with the slide.
      roll:
        (group === 'fall' || group === 'recover') && !library.takes.get(left)?.floor
          ? left === 'slide_side_left'
            ? 1.06
            : left === 'slide_pop_up_left'
              ? 1.4
              : Math.PI / 2
          : 0,
      landing: group === 'land',
      // T60 B passes the shaft through the grabbing side's shin. Swing
      // the pole out at the grip, leaving both the glove and the boot fixed.
      poleYaw: id === 'grab_critical' || of === 'grab_critical' ? 0.3 : 0,
      // Ease the first shoulder twitch but finish before T40's fast
      // edge catch. Extending the fade into the catch amplifies it.
      entry: left === 'fall_highside_left' ? 0.12 : 0.065,
    })
  }
  return table
}

// These cuts animate the whole body. Select just one, in graph priority
// order. A physics axis or an unrecorded gesture can coexist with a body.
const channels = ['interrupt', 'overlay', 'hands', 'launch', 'rotation', 'body'] as const

export function decodeLibrary(buffer: ArrayBuffer) {
  const length = new DataView(buffer).getUint32(0, true)
  const json = new TextDecoder().decode(new Uint8Array(buffer, 4, length))
  const { bones, clips } = header(JSON.parse(json))
  const packedStride = 4 + bones.length * 2
  const stride = 4 + bones.length * 4
  const packed = new Float32Array(buffer)
  const shorts = new Int16Array(buffer)
  let cursor = 1 + Math.ceil(length / 4)
  const framesInPack = (packed.length - cursor) / packedStride
  if (!Number.isInteger(framesInPack) || bones[0] !== 'Pelvis') throw Error('Invalid skier rig')
  // Unpack all joint rotations once, before the gate. Each frame starts
  // with time and pelvis XYZ, followed by unit quaternions in rig order.
  const floats = new Float32Array(framesInPack * stride)
  const q = new Quaternion()
  let first = 0
  const takes = new Map<string, { first: number; last: number; duration: number; floor: boolean }>()
  for (const { name, frames, floor = false } of clips) {
    const last = first + (frames - 1) * stride
    if (!Number.isInteger(frames) || frames < 1 || last + stride > floats.length || takes.has(name))
      throw Error('Invalid motion table')
    for (let frame = first; frame <= last; frame += stride) {
      for (let i = 0; i < 4; i++) floats[frame + i] = packed[cursor + i]
      for (let i = 0; i < bones.length; i++) {
        q.fromArray(shorts, cursor * 2 + 8 + i * 4)
          .normalize()
          .toArray(floats, frame + 4 + i * 4)
      }
      cursor += packedStride
    }
    takes.set(name, { first, last, floor, duration: floats[last] })
    first = last + stride
  }
  if (first !== floats.length) throw Error('Invalid skier rig')
  return { bones, takes, stride, floats }
}

export type Library = ReturnType<typeof decodeLibrary>

export function registeredPlayer(model: Object3D, rig: ReturnType<typeof bindRig>, library: Library) {
  const { bones, takes, stride, floats } = library
  const joints = bones.map((name) => {
    const node = model.getObjectByName(name)
    if (!node) throw Error('Missing skier joint ' + name)
    return { node, rest: node.quaternion.clone(), from: new Quaternion(), last: new Quaternion() }
  })
  const pelvis = joints[0].node
  // The cut's Skier node is identity. The preview has a pitched armature.
  const inverse = pelvis.parent!.matrixWorld.clone().invert()
  const parent = new Quaternion().setFromRotationMatrix(inverse)
  const from = new Vector3(),
    last = new Vector3(),
    position = new Vector3(),
    end = new Vector3()
  const q = new Quaternion(),
    next = new Quaternion()
  const roll = new Quaternion()
  const forward = new Vector3(0, 0, 1)
  const table = motionTable(library)
  const clips = new Set(table.keys())
  let poleYaw = 0, fromYaw = 0
  let previousLock: Lock = 'planted'
  let following = false
  let contact = ''
  let plantedAt = -Infinity
  let current = '',
    changedAt = 0,
    fade = 0,
    previous = -1

  return {
    clips,
    get poleYaw() {
      return poleYaw
    },
    get name() {
      return current
    },
    reset() {
      for (let i = 0; i < joints.length; i++) joints[i].node.quaternion.copy(joints[i].rest)
    },
    apply(r: Rider, layers: Layers) {
      let pose
      for (let i = 0; i < channels.length; i++) {
        const channel = channels[i]
        const candidate = layers[channel]
        if (!candidate) continue
        // The graph finishes a reach even if the player let go. Return
        // to the body pose instead of pulling a free glove onto the ski.
        if (channel === 'hands' && candidate.blend > 0 && candidate.id.startsWith('grab_') &&
            candidate.id.endsWith('_reach') && graph.state(candidate.id).of !== 'grab_' + r.grab) continue
        if ((channel === 'rotation' || channel === 'overlay') && !clips.has(candidate.id)) continue
        pose = candidate
        break
      }
      const id = pose?.id ?? ''
      const row = table.get(id)
      const name = row ? (pose?.mirror ? row.right : row.left) : id
      const take = row && takes.get(name)
      const state = take && graph.state(id)
      const label = take ? name : 'procedural ' + id
      const dt = r.time - previous
      const reset = previous < 0 || dt < 0 || dt > 0.3 || !!skiEvent(r, 'reset')
      previous = r.time
      const lock = r.support === 'air' ? 'free' : (row?.lock ?? 'planted')
      // Clip Check samples with zero blend. Keep launches, short neutral
      // hops and physical contacts on their original timing.
      const live = !reset && !!pose && pose.blend > 0
      const flight =
        live && r.support === 'air' && !layers.interrupt &&
        (state?.group === 'grab' ||
          (state?.group === 'air' && previousLock === 'free' && (id === 'air_compact' || pose?.loop || following)))
      const follow = flight || (
        live && r.support === 'snow' && previousLock === 'planted' && pose === layers.body && skiing.has(id)
      )
      if (reset || lock !== 'planted') plantedAt = -Infinity
      else if (previousLock !== 'planted') plantedAt = r.time
      const cut = current !== label || previousLock !== lock
      if (reset || following !== follow || cut) changedAt = r.time
      if (reset || following !== follow || (!follow && cut)) {
        fade = reset || follow ? 0 : MathUtils.clamp(pose?.blend ?? 0, row?.entry ?? 0.065, 0.18)
        fromYaw = poleYaw
        from.copy(last)
        for (let i = 0; i < joints.length; i++) joints[i].from.copy(joints[i].last)
      }
      current = label
      following = follow
      previousLock = lock
      const mix = fade ? MathUtils.smoothstep(r.time - changedAt, 0, fade) : 1
      const lastYaw = poleYaw
      poleYaw = 0
      let remaining = flight && contact === name ? 0 : Infinity
      let entry = 1
      contact = ''
      if (pose && take && row && state) {
        const { first, last, duration } = take
        const { seconds } = state
        const grab = flight && state.of ? graph.state(state.of) : undefined
        const target = grab?.reach === id ? table.get(grab.id) : undefined
        if (target) contact = pose.mirror ? target.right : target.left
        const hold = target && takes.get(contact)
        // The last reach sample can still be 13 degrees off the grip.
        // Aim into the same-side hold ahead of the two smoothing stages,
        // then shorten their response so contact lands on the graph cue.
        const elapsed = hold ? pose.elapsed + 0.065 : pose.elapsed
        if (hold) remaining = seconds - pose.elapsed
        // A release often starts in a full tweak. Ease changes between
        // those targets without stopping the movement in the shoulders.
        else if (flight && state.group === 'grab' && remaining > 0) {
          entry = MathUtils.smoothstep(r.time - changedAt + dt, 0, 0.08)
        }
        if (flight && id === 'air_spot') {
          // The body can start spotting under a release. Count only the
          // visible part of the spot before the planted leg solve takes over.
          remaining = 0.16 - (r.time - changedAt)
        }
        const t =
          pose.loop && duration
            ? elapsed % duration
            : duration * Math.min(1, elapsed / (seconds || duration || 1))
        if (row.poleYaw) {
          const progress = seconds ? elapsed / seconds : 1
          const amount = id.endsWith('_release')
            ? 1 - MathUtils.smoothstep(progress, 0.2, 1)
            : MathUtils.smoothstep(progress, 0.35, 1)
          poleYaw = (pose.mirror ? 1 : -1) * row.poleYaw * amount
        }
        let a = first
        while (a < last && floats[a + stride] <= t) a += stride
        const b = Math.min(last, a + stride)
        const f = a === b ? 0 : (t - floats[a]) / (floats[b] - floats[a])
        // Close a looping air cut on its first sample before time wraps.
        const loop = flight && pose.loop && duration > 0
        const endpoint = hold ?? (loop ? take : undefined)
        const toward = hold ? MathUtils.smoothstep(elapsed, 0, seconds)
          : loop ? MathUtils.smoothstep(t, Math.max(0, duration - 0.08), duration) : 0
        let weight = 1,
          hipWeight = 1
        if (lock === 'planted') {
          if (row.left === 'carve_left' || (follow && id === 'edge_change')) {
            // T02 offsets the pelvis against the turn. Use the live edge
            // through the change too, when the skis pass through neutral.
            const speed = 0.55 + 0.45 * MathUtils.smoothstep(r.speed, 4, 24)
            weight = 0.52 - 0.39 * MathUtils.smoothstep(Math.abs(r.lean), 0, 1) * speed
            hipWeight = 0
          } else {
            // A reversal can cross zero lean with the next turn already
            // loaded. T03 also carries stop yaw already applied to the skis.
            const steering = follow || id === 'ride_to_crouch' || id === 'crouch'
            const load = steering ? Math.abs(r.turn) * Math.min(1, r.speed / 13) : 0
            // Finish the pivot at the same blend weight. The stance flag
            // changes one tick before the pose ends.
            const pivot = live && id === 'pivot_switch_left'
            const pressure = pivot || r.switch || r.feature || (follow && stops.has(id))
              ? 1
              : MathUtils.smoothstep(Math.max(Math.abs(r.lean), load), 0, 0.27)
            weight = 0.82 - 0.38 * pressure
            hipWeight = (row.landing ? 0.28 : 0.65) * (1 - pressure)
          }
        }
        if (row.roll) roll.setFromAxisAngle(forward, (pose.mirror ? 1 : -1) * rig.floorContact * row.roll)
        position.fromArray(floats, a + 1).lerp(end.fromArray(floats, b + 1), f)
        if (endpoint) position.lerp(end.fromArray(floats, endpoint.first + 1), toward)
        if (row.roll) position.applyQuaternion(roll)
        position.applyMatrix4(inverse)
        pelvis.position.lerp(position, hipWeight)
        for (let i = 0; i < joints.length; i++) {
          const offset = 4 + i * 4
          q.fromArray(floats, a + offset)
          if (f) q.slerp(next.fromArray(floats, b + offset), f)
          if (endpoint) q.slerp(next.fromArray(floats, endpoint.first + offset), toward)
          if (!i && row.roll) q.premultiply(roll)
          if (!i) q.premultiply(parent)
          joints[i].node.quaternion.slerp(q, i ? weight : hipWeight)
        }
      }
      if (follow && remaining <= 0) {
        // Keep the exact packed grip or landing pose in both stages.
        from.copy(pelvis.position)
        fromYaw = poleYaw
        for (let i = 0; i < joints.length; i++) joints[i].from.copy(joints[i].node.quaternion)
      } else if (follow) {
        // Carry both stages across cuts. Re-seeding from the last pose
        // stopped the shoulders for a frame on every turn or grab change.
        const response = Math.min(remaining / 2.5, 0.04)
        const gain = dt / (response + dt)
        const approach = gain * entry
        if (flight) {
          fromYaw = MathUtils.lerp(fromYaw, poleYaw, approach)
          poleYaw = MathUtils.lerp(lastYaw, fromYaw, gain)
        }
        from.lerp(pelvis.position, approach)
        pelvis.position.copy(last).lerp(from, gain)
        for (let i = 0; i < joints.length; i++) {
          const joint = joints[i]
          joint.from.slerp(joint.node.quaternion, approach)
          joint.node.quaternion.copy(joint.last).slerp(joint.from, gain)
        }
      } else if (mix < 1) {
        poleYaw = MathUtils.lerp(fromYaw, poleYaw, mix)
        pelvis.position.lerp(from, 1 - mix)
        for (let i = 0; i < joints.length; i++) {
          const joint = joints[i]
          joint.node.quaternion.slerp(joint.from, 1 - mix)
        }
      }
      const settling = r.time - plantedAt < 0.15
      if (settling) rig.settle(MathUtils.smoothstep(r.time - plantedAt, 0, 0.15))
      if (lock === 'planted' && (take || follow || mix < 1 || settling)) rig.pin()
      if (lock === 'stride') rig.stride()
      if (row?.roll) rig.groundFall()
      last.copy(pelvis.position)
      for (let i = 0; i < joints.length; i++) joints[i].last.copy(joints[i].node.quaternion)
      return lock
    },
  }
}
