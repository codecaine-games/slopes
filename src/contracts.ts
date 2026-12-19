import type { Grab, Stride, Style } from './input/moves'
// Coordinates are metres. Downhill distance s = -worldZ. Angles are in radians.
export type Feature = {
  id: string
  kind: 'box' | 'rail'
  start: number
  end: number
  width: number
  x(s: number): number
  y(s: number): number
}
export type Kicker = { id: string; x: number; lip: number; width: number; height: number; landing: number }
export type Obstacle = {
  id: string
  kind: 'tree' | 'rock' | 'fence' | 'post' | 'pole' | 'sign'
  x: number
  s: number
  radius: number
  height: number
  featureId?: string
}
export type Controls = {
  steer: number
  tuckDepth?: number
  brakeDepth?: number
  cancelJump?: boolean
  tuck: boolean
  brake: boolean
  skid: boolean
  pivot: boolean
  press: number
  jump: boolean
  spin: number
  flip: number
  roll: number
  grab: Grab
  stride?: Stride
  style?: Style
  swap: boolean
  recover: boolean
  reset: boolean
}
export const neutral = (): Controls => ({
  steer: 0,
  tuck: false,
  brake: false,
  skid: false,
  pivot: false,
  press: 0,
  jump: false,
  spin: 0,
  flip: 0,
  roll: 0,
  grab: null,
  swap: false,
  recover: false,
  reset: false,
})
export type Support = 'snow' | 'air' | 'rail' | 'box' | 'wall' | 'fallen'
export type Landing = 'clean' | 'heavy' | 'switch' | 'revert' | 'save' | 'bail' | 'rail' | 'box' | 'wall'
export type SkiEvent = {
  type:
    | 'reset'
    | 'crash'
    | 'stumble'
    | 'land'
    | 'pop'
    | 'drop'
    | 'lip'
    | 'lock'
    | 'exit'
    | 'save'
    | 'swap'
    | 'pivot'
    | 'stop'
    | 'recover'
    | 'checkpoint'
    | 'finish'
    | 'grab'
    | 'release'
  detail?: string
  side?: -1 | 1
  value?: number
}
// The same event queue is read by the motion graph, rig and ski flex.
export function skiEvent(r: Rider, type: SkiEvent['type']) {
  for (let i = 0; i < r.events.length; i++) if (r.events[i].type === type) return r.events[i]
}

// Keep the incoming momentum across simulation ticks. The renderer can
// advance over the one tick that carried the crash event.
export type Tumble = {
  vx: number
  vs: number
  normalSpeed: number
  spin: number
  flip: number
  roll: number
  struck: boolean
}

export interface Rider {
  tumble?: Tumble
  x: number
  y: number
  s: number
  vx: number
  vy: number
  vs: number
  speed: number
  yaw: number
  pitch: number
  roll: number
  lean: number
  turn: number
  press: number
  load: number
  switch: boolean
  lead: -1 | 1
  support: Support
  feature: Feature | null
  balance: number
  airTime: number
  /** Downward acceleration shared by the flight integrator and landing prediction. */
  airGravity?: number
  /** A ramp trades some forward travel for hang time without losing exit speed. */
  rampArc?: { rate: number; flipUntil: number; x: number } | null
  fallTime: number
  grab: Controls['grab']
  spin: number
  flip: number
  time: number
  checkpoint: number
  finished: boolean
  landing: Landing | null
  contactPose?: string
  events: SkiEvent[]
}
export type Channel = 'body' | 'rotation' | 'hands' | 'overlay'
export type Pose = {
  id: string
  name: string
  elapsed: number
  loop: boolean
  blend: number
  mirror: boolean
}
export type Layers = Record<Channel, Pose | null> & { interrupt?: Pose | null; launch?: Pose | null }
export type Transition = {
  from: string
  to: string
  trigger: string
  rule: string
  channel: Channel | 'interrupt'
}
export type MarkerTimes = ReadonlyMap<string, ReadonlyMap<string, number>>
export interface Motion {
  layers: Layers
  history: Transition[]
  ids: ReadonlySet<string>
  step(r: Rider, input: Controls, dt: number): void
}
export const DT = 1 / 120
