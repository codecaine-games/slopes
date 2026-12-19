import { Schema } from 'effect'
import {
  Bone,
  Quaternion,
  QuaternionKeyframeTrack,
  type AnimationClip,
  type Interpolant,
  type Object3D,
} from 'three'
import type { Layers, MarkerTimes } from '../contracts'
import { graph } from '../motion/graph'

const names = new Set([...graph.ids].filter((id) => graph.state(id).kind !== 'code'))
const legJoint = /^(Thigh|Shin|Foot)[LR]$/
const channels = ['body', 'rotation', 'hands', 'overlay', 'interrupt'] as const

// GLTFLoader installs a sampler on the track, including its custom cubic
// quaternion interpolant. Three's type declarations omit this instance member.
function sampler(track: QuaternionKeyframeTrack): Interpolant {
  if ('createInterpolant' in track && typeof track.createInterpolant === 'function')
    return track.createInterpolant()
  return track.InterpolantFactoryMethodLinear()
}

function mirrorName(name: string) {
  return name.replace(/([a-z])([LR])$/, (_, letter, side) => letter + (side === 'L' ? 'R' : 'L'))
}

const isRecord = Schema.is(Schema.Record(Schema.String, Schema.Unknown))

// clips.json is keyed first by graph state, then by marker. Bad or absent
// entries leave the graph's estimated timing intact for that marker.
function markerTimes(data: unknown, tracks: ReadonlyMap<string, { duration: number }>): MarkerTimes {
  const result = new Map<string, ReadonlyMap<string, number>>()
  if (!isRecord(data)) return result
  for (const id of names) {
    const state = graph.state(id)
    const clip = tracks.get(state.id)
    const times = data[state.id]
    if (!clip || !state.markers || !isRecord(times)) continue
    const valid = new Map<string, number>()
    for (const marker of state.markers) {
      const t = times[marker]
      if (typeof t === 'number' && t >= 0 && t <= clip.duration + 1e-6) valid.set(marker, t)
    }
    if (valid.size) result.set(state.id, valid)
  }
  return result
}

export function clipPlayer(model: Object3D, packs: AnimationClip[], markers?: unknown) {
  const bones = new Map<string, Bone>()
  // Only descendants of Pelvis can be driven. Ignore root motion, equipment,
  // scales and translations, even when a pack exports the whole scene.
  model.getObjectByName('Pelvis')?.traverse((node) => {
    if (node instanceof Bone && node.name !== 'Pelvis') bones.set(node.name, node)
  })
  const tracks = new Map<
    string,
    { duration: number; curves: { bone: Bone; mirror: Bone; sample: Interpolant }[] }
  >()
  const rest = new Map<Bone, Quaternion>()
  for (const clip of packs) {
    if (!names.has(clip.name) || !Number.isFinite(clip.duration)) continue
    const curves = []
    for (const track of clip.tracks) {
      if (!(track instanceof QuaternionKeyframeTrack) || !track.name.endsWith('.quaternion')) continue
      // GLTFLoader strips dots from Blender's .L and .R suffixes.
      const name = track.name.slice(0, -'.quaternion'.length).replaceAll('.', '')
      const bone = bones.get(name)
      if (!bone) continue
      const mirror = bones.get(mirrorName(name)) ?? bone
      rest.set(bone, bone.quaternion.clone())
      rest.set(mirror, mirror.quaternion.clone())
      curves.push({ bone, mirror, sample: sampler(track) })
    }
    if (curves.length) tracks.set(clip.name, { duration: clip.duration, curves })
  }

  const bindPose = Array.from(rest)
  const q = new Quaternion()
  return {
    clips: new Set(tracks.keys()),
    markerTimes: markerTimes(markers, tracks),
    reset() {
      for (const [bone, rotation] of bindPose) bone.quaternion.copy(rotation)
    },
    apply(layers: Layers) {
      if (!tracks.size) return false
      let legs = false
      for (const channel of channels) {
        const pose = layers[channel]
        if (!pose) continue
        const clip = tracks.get(pose.id)
        if (!clip) continue
        const t =
          pose.loop && clip.duration > 0
            ? pose.elapsed % clip.duration
            : Math.min(pose.elapsed, clip.duration)
        const weight = pose.blend > 0 ? Math.min(1, pose.elapsed / pose.blend) : 1
        for (const curve of clip.curves) {
          q.fromArray(curve.sample.evaluate(t)).normalize()
          if (pose.mirror) q.set(q.x, -q.y, -q.z, q.w)
          const target = pose.mirror ? curve.mirror : curve.bone
          target.quaternion.slerp(q, weight)
          legs ||= legJoint.test(target.name)
        }
      }
      return legs
    },
  }
}
