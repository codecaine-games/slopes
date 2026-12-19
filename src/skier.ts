import { fittedCuts } from './input/catalog'
import { Schema } from 'effect'
import {
  Group,
  Material,
  MathUtils,
  Mesh,
  Skeleton,
  SkinnedMesh,
  Texture,
  type AnimationClip,
  type Object3D,
} from 'three'
import type { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { skiEvent, type Controls, type Layers, type Rider } from './contracts'
import { ground } from './course'
import { decodeLibrary, registeredPlayer, type Library } from './skier/library'
import { clipPlayer } from './skier/clips'
import { skiFlex } from './skier/flex'
import { skierMaterials } from './skier/materials'
import { takeOutfit } from './lighting/warm'
import { animator } from './skier/pose'
import { aerialMotion } from './skier/aerial'
import { equipmentContact, skiContact, surface } from './skier/clearance'
import { ragdoll } from './skier/ragdoll'
import { crashPoles } from './skier/poles'
import { crashSkis } from './skier/skis'
import { bindRig } from './skier/rig'

function release(model: Object3D) {
  const materials = new Set<Material>()
  const textures = new Set<Texture>()
  const skeletons = new Set<Skeleton>()
  model.traverse((node) => {
    if (node instanceof Mesh) {
      node.geometry.dispose()
      if (Array.isArray(node.material)) node.material.forEach((m) => materials.add(m))
      else materials.add(node.material)
    }
    if (node instanceof SkinnedMesh) skeletons.add(node.skeleton)
  })
  for (const skeleton of skeletons) skeleton.dispose()
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value)
    material.dispose()
  }
  for (const texture of textures) {
    texture.dispose()
    if (typeof ImageBitmap !== 'undefined' && texture.image instanceof ImageBitmap) texture.image.close()
  }
}

const filenames = Schema.decodeUnknownSync(Schema.Array(Schema.String))
async function packs(loader: GLTFLoader) {
  const response = await fetch('./assets/packs.json')
  if (!response.ok) return undefined
  const names = filenames(await response.json())
  const library = names.includes('skier-motion.bin')
    ? fetch('./assets/skier-motion.bin')
        .then((r) => r.arrayBuffer())
        .then(decodeLibrary)
        .catch(() => undefined)
    : undefined
  const files = names.filter((name) => /^[^/\\]+\.glb$/i.test(name) && name !== 'skier.glb')
  const results = await Promise.allSettled(
    files.map(async (file) => {
      const pack = await loader.loadAsync('./assets/' + encodeURIComponent(file))
      release(pack.scene)
      return pack.animations
    }),
  )
  return {
    library: await library,
    clips: results.flatMap((result) => (result.status === 'fulfilled' ? result.value : [])),
  }
}

// Pitch follows the ski direction. Sample the cross slope separately so
// both bases meet a bank, including when sliding sideways down a rail.
function bank(r: Rider) {
  const dx = -0.2 * Math.cos(r.yaw)
  const ds = 0.2 * Math.sin(r.yaw)
  const rise = r.feature
    ? r.feature.y(r.s + ds) - r.feature.y(r.s - ds)
    : ground(r.x + dx, r.s + ds) - ground(r.x - dx, r.s - ds)
  return Math.atan2(rise * Math.cos(r.pitch), 0.4)
}

export function createSkier(model: Group, animations: AnimationClip[], markers?: unknown, library?: Library) {
  model.updateMatrixWorld(true)
  const rig = bindRig(model)
  const left = equipmentContact(model, 'L')
  const right = equipmentContact(model, 'R')
  const flex = skiFlex(model)
  const skis = skiContact(model, rig)
  const animate = animator(rig)
  const previewPose = animator(rig)
  const aerial = aerialMotion(model)
  const tumble = ragdoll(model, rig)
  const poles = crashPoles(model)
  let tumbling = false
  let crossSlope = 0, bootHeight = 0
  const player = clipPlayer(model, animations, markers)
  // A paused preview borrows the bones but must not consume the live
  // pose filters. Both players share the same immutable sample buffer.
  const live = library && registeredPlayer(model, rig, library)
  const inspector = library && registeredPlayer(model, rig, library)
  let registered = live
  const root = new Group()
  root.add(model)
  skierMaterials(model, () => bootHeight)
  const looseSkis = crashSkis(model)
  return {
    root,
    cuts: library ? fittedCuts(library) : [],
    clips: new Set([...player.clips, ...(registered?.clips ?? [])]),
    get clip() {
      return tumbling ? 'ragdoll' : registered?.name
    },
    markerTimes: player.markerTimes,
    update(r: Rider, input: Controls, layers: Layers, dt: number, preview = false) {
      // Clip Check borrows this rig while paused. Keep the running crash's
      // momentum and clock intact when sampling a different rider.
      poles.restore()
      looseSkis.restore()
      if (!preview) tumble.capture(r)
      root.position.set(r.x, r.y, -r.s)
      root.rotation.set(r.pitch, -r.yaw, -r.roll, 'YXZ')
      // Start rolling onto the wall while spotting the landing. Waiting
      // for support to change would turn the body sideways in one frame.
      if (!preview) crossSlope = r.support === 'air' ? crossSlope * Math.exp(-18 * dt) : bank(r)
      let roll = preview ? (r.support === 'air' ? 0 : bank(r)) : crossSlope
      if (r.support === 'air' && layers.body?.id === 'air_pipe_spot') {
        roll = MathUtils.lerp(roll, bank(r), MathUtils.smoothstep(layers.body.elapsed, 0, 0.32))
      }
      model.rotation.set(0, Math.PI, roll, 'YXZ')
      bootHeight = flex(r, layers.body)
      model.position.set(0, bootHeight, 0)
      registered = preview ? inspector : live
      registered?.reset()
      player.reset()
      const pose = preview ? previewPose : animate
      pose(r, input, layers, dt)
      const lock = registered?.apply(r, layers) ?? 'planted'
      const animatedLegs = player.apply(layers)
      if (animatedLegs && r.support !== 'air' && r.support !== 'fallen') {
        if (lock === 'stride') rig.stride()
        else if (lock === 'planted') rig.pin()
      }
      aerial(r, input, layers, preview)
      if (!preview) tumble.pose(r)
      tumbling = !preview && tumble.active
      const reset = !!skiEvent(r, 'reset')
      const attached = looseSkis.contact(r, preview, reset)
      if (tumbling || attached < 1 || lock === 'free' || r.support === 'fallen' || layers.interrupt) {
        rig.clearSnow(surface, tumbling || attached < 1)
      }
      model.updateWorldMatrix(true, true)
      // The start pose rests on the gate plane before the first movement.
      const planted = !tumbling && lock === 'planted' && !layers.interrupt && r.support !== 'air' && r.support !== 'fallen'
      if (attached && r.s > 0) skis(planted, r.x, r.s, attached)
      if (!preview) looseSkis.draw(attached)
      const yaw = registered?.poleYaw ?? 0
      left(r.time, reset, Math.min(0, yaw))
      right(r.time, reset, Math.max(0, yaw))
      poles.update(r, preview, reset)
    },
    dispose() {
      root.removeFromParent()
      release(model)
    },
  }
}

export async function loadSkier() {
  const { loader, model: outfit } = takeOutfit()
  const [model, clips, markers] = await Promise.all([
    outfit,
    packs(loader).catch(() => undefined),
    fetch('./assets/clips.json')
      .then((response) => (response.ok ? response.json() : undefined))
      .catch(() => undefined),
  ])
  return createSkier(model.scene, clips?.clips ?? [], markers, clips?.library)
}
