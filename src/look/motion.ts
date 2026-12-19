import { Vector3, type Object3D } from 'three'
import { neutral, type Layers } from '../contracts'
import { center, ground } from '../course'
import { graph } from '../motion/graph'
import { createRider } from '../physics'
import type { loadSkier } from '../skier'

// Isolate one graph channel on a flat stretch. Leave the live Run untouched.
export function sampleMotion(
  skier: Awaited<ReturnType<typeof loadSkier>>,
  id: string,
  side: number,
  elapsed: number,
  lean: number,
  travelSpeed?: number,
) {
  const state = graph.state(id)
  const pose = graph.pose(id, 0, side)
  pose.elapsed = elapsed
  const layers: Layers = { body: null, hands: null, rotation: null, overlay: null }
  if (state.layer === 'interrupt') layers.interrupt = pose
  else if (state.layer === 'hands') layers.hands = pose
  else if (state.layer === 'overlay') layers.overlay = pose
  else layers.body = pose
  const r = createRider()
  // Move along the straight bench before the flat rail for stride checks.
  r.s = travelSpeed === undefined ? 65 : 685 + elapsed * travelSpeed
  r.x = center(r.s)
  r.pitch = Math.atan((ground(r.x, r.s + 0.15) - ground(r.x, r.s - 0.15)) / 0.3)
  r.time = 2 + elapsed
  r.speed = r.vs = travelSpeed ?? (lean ? 22 : state.group === 'flat' ? 4 : 0)
  r.turn = r.lean = lean
  r.switch = state.stance === 'sw'
  if (state.surface?.includes('air') && !state.surface.includes('snow')) {
    r.support = 'air'
    r.airTime = elapsed + 0.3
    r.pitch = 0
  } else if (state.surface?.includes('rail') && !state.surface.includes('snow')) r.support = 'rail'
  else if (state.surface?.includes('wall') && !state.surface.includes('snow')) r.support = 'wall'
  else if (state.group === 'fall' || (state.group === 'recover' && !/^(get_up|slide_pop)/.test(id))) {
    r.support = 'fallen'
    r.fallTime = state.kind === 'hold' || state.group === 'recover' ? 1 : elapsed
  }
  r.y = ground(r.x, r.s) + (r.support === 'air' ? 1.5 : 0)
  if (!elapsed && id === 'wedge_out') {
    r.events.push({ type: 'reset' })
    skier.update(r, neutral(), { ...layers, body: graph.pose('wedge_brake') }, 1 / 60, true)
    r.events.length = 0
  } else if (!elapsed) r.events.push({ type: 'reset' })
  skier.update(r, neutral(), layers, 1 / 60, true)
  return r
}

// Return landmarks in the skier's contact plane, in metres. The two
// points per ski bound the running length, excluding the curved tips.
export function landmarks(root: Object3D) {
  const point = (name: string, z = 0) =>
    root.worldToLocal(root.getObjectByName(name)!.localToWorld(new Vector3(0, 0, z))).toArray()
  return {
    head: point('Head'),
    hips: point('Pelvis'),
    thighs: [point('ThighL'), point('ThighR')],
    bindings: [point('left_ski'), point('right_ski')],
    chest: point('Chest'),
    left: point('HandL'),
    right: point('HandR'),
    skis: ['left_ski', 'right_ski'].map((name) => [point(name, -0.8), point(name, 0.8)]),
  }
}
