import { skiMove } from './input/moves'
import { Schema } from 'effect'
import { DT, type Layers, type Rider } from './contracts'
import type { TrickKind } from './feel'
import data from './data/graph.json'

const Trick = Schema.Struct({
  name: Schema.String,
  stance: Schema.String,
  support: Schema.String,
  body: Schema.String,
  hands: Schema.NullOr(Schema.String),
  rotation: Schema.Struct({
    state: Schema.String,
    axis: Schema.String,
    yaw: Schema.Number,
    inversions: Schema.Number,
    dips: Schema.Number,
  }),
  feature: Schema.optional(
    Schema.Struct({
      action: Schema.NullOr(Schema.String),
      entry: Schema.Number,
      swap: Schema.Number,
      exit: Schema.Number,
      section: Schema.String,
      lead: Schema.String,
      approach: Schema.String,
    }),
  ),
  wall: Schema.optional(Schema.String),
})
const Catalog = Schema.Struct({ tricks: Schema.optional(Schema.Array(Trick)) })
const table = Schema.decodeUnknownSync(Catalog)(data).tricks ?? []
const labels = new Map(data.states.map((s) => [s.id, s.name]))
type Flight = {
  axis: string
  yaw: number
  inversions: number
  dips: number
  hand: string
  stance: string
  wall?: number
}
const degrees = 180 / Math.PI

/** The graph measures positive yaw to the skier's left. The world uses positive X to the right. */
export function airName(f: Flight, rows = table) {
  const rotationMatches = (t: typeof Trick.Type) =>
    t.support === 'on_air' &&
    t.stance === f.stance &&
    t.rotation.state === f.axis &&
    t.rotation.inversions === f.inversions &&
    t.rotation.dips === f.dips
  const wall = f.wall
  if (wall) {
    // A downhill turn changes yaw sign on the opposite wall. Mirror the
    // measured direction into the wall named by the authored row.
    const pipe = rows.find((t) => {
      if (!t.wall || !rotationMatches(t) || t.hands !== f.hand) return false
      const side = t.wall.startsWith('left') ? -1 : 1
      return t.rotation.yaw === f.yaw * side * wall
    })
    if (pipe) return pipe.name
  }
  const matches = (t: typeof Trick.Type) => !t.wall && rotationMatches(t) && t.rotation.yaw === f.yaw
  const exact = rows.find(
    (t) =>
      matches(t) &&
      t.hands === f.hand &&
      (f.axis !== 'rotation_free' || f.hand !== 'hands_free' || t.body === 'air_neutral'),
  )
  if (exact) return exact.name
  // A combination can be playable without a named row. Compose the observed
  // rotation and held pose from the same export, without naming a different trick.
  const rotation = rows.find((t) => matches(t) && t.hands === 'hands_free')
  const base = rotation?.name ?? labels.get(f.axis)
  return [
    f.axis !== 'rotation_free' ? base : undefined,
    f.hand !== 'hands_free' ? labels.get(f.hand) : undefined,
  ]
    .filter(Boolean)
    .join(' · ')
}

export type TrickRecord = {
  kind: TrickKind
  family: string
  name: string
  halfTurns: number
  flips: number
  dips: number
  grab: Rider['grab']
  grabSeconds: number
  airSeconds: number
  switchTakeoff: boolean
  featureId: string | null
  slideMetres: number
  swaps: number
  meanBalance: number
}

const neutral = {
  halfTurns: 0, flips: 0, dips: 0, grab: null, grabSeconds: 0, airSeconds: 0,
  switchTakeoff: false, featureId: null, slideMetres: 0, swaps: 0, meanBalance: 0,
}

export class Tricks {
  live: TrickRecord | null = null
  completed: TrickRecord | null = null
  private launched = false
  private lip: string | null = null
  private grab: Rider['grab'] = null
  private grabTicks = 0
  private slide: TrickRecord | null = null
  private lockAt = 0
  private balanceSum = 0
  private balanceTicks = 0
  private pressing: TrickRecord | null = null
  private turned = false
  current = ''
  landed = ''
  private previous: Rider['support'] = 'snow'
  private stance = 'fwd'
  private axis = 'rotation_free'
  private hand = 'hands_free'
  private wall = 0
  private turns = 0
  private flips = 0
  private dips = 0
  private approach = 0
  private entry = 0
  private butter = 0
  private butterEnd = ''
  private butterAt = -1

  step(r: Rider, layers: Layers) {
    const before = this.previous
    this.previous = r.support
    this.landed = ''
    this.current = ''
    if (r.support !== 'snow' || !r.press || r.events.some((e) => e.type === 'reset')) this.butter = 0
    this.completed = this.live = null
    if (r.support === 'fallen' || r.events.some((e) => e.type === 'reset' || e.type === 'crash')) {
      this.slide = this.pressing = null
      this.launched = false
      return
    }
    if (this.slide) {
      const slide = this.slide
      slide.slideMetres = Math.max(0, r.s - this.lockAt)
      if (r.events.some((e) => e.type === 'swap')) slide.swaps++
      if (r.events.some((e) => e.type === 'exit')) {
        this.completed = slide
        this.slide = null
      }
    }
    // Physics starts a pivot before the rotation. Wait for the stance change,
    // then allow the next tick to extend the same press to a 360 or 540.
    if (this.pressing) {
      if (this.turned) this.completed = this.pressing
      if (this.turned || r.support !== 'snow') this.pressing = null
      else if (this.pressing.switchTakeoff !== r.switch) {
        this.turned = true
        if (r.finished || r.events.some((e) => e.type === 'checkpoint')) {
          this.completed = this.pressing
          this.pressing = null
        }
      }
    }
    if (r.support === 'air' && before !== 'air') {
      this.stance = r.switch ? 'sw' : 'fwd'
      const lip = r.events.find((e) => e.type === 'lip')?.detail
      this.lip = lip ?? null
      this.launched = false
      this.grab = null
      this.grabTicks = 0
      this.wall = lip === 'pipe-left' ? -1 : lip === 'pipe-right' ? 1 : 0
      this.axis = 'rotation_free'
      this.hand = 'hands_free'
      this.turns = this.flips = this.dips = 0
    }
    if (r.support === 'air' || before === 'air') {
      if (layers.rotation?.id.startsWith('axis_')) this.axis = layers.rotation.id
      if (r.events.some((e) => e.type === 'lip' || e.type === 'pop')) this.launched = true
      const shape = skiMove(layers.hands?.id)
      if (shape) this.hand = shape.id
      if (r.grab) {
        this.hand = 'grab_' + r.grab
        this.grab = r.grab
        this.grabTicks++
      }
      if (r.support === 'air') {
        this.turns = -r.spin * degrees
        this.flips = Math.abs(r.flip) * degrees
        this.dips = Math.abs(r.roll) * degrees
      }
      const yaw = Math.trunc((Math.abs(this.turns) + 25) / 180) * 180 * Math.sign(this.turns)
      const inversions = Math.floor((this.flips + 30) / 360)
      const dips = Math.floor((this.dips + 30) / 360)
      const name = airName({
        wall: this.wall,
        stance: this.stance,
        axis: this.axis,
        yaw,
        inversions,
        dips,
        hand: this.hand,
      })
      if (this.launched) {
        const kind = this.wall ? 'wall' : 'air'
        const record: TrickRecord = {
          ...neutral,
          kind,
          family: [kind, this.stance, this.axis, yaw / 180, inversions, dips].join(':'),
          name: name || 'Straight air',
          halfTurns: Math.abs(yaw) / 180,
          flips: inversions,
          dips,
          grab: this.grab,
          grabSeconds: this.grabTicks * DT,
          airSeconds: Math.round(r.airTime / DT) * DT,
          switchTakeoff: this.stance === 'sw',
          featureId: this.lip,
        }
        if (r.support === 'air') this.live = record
        else if (r.events.some((e) => e.type === 'land' || e.type === 'lock')) this.completed = record
      }
      if (before === 'air' && r.support !== 'air') this.landed = name
      else if (this.axis !== 'rotation_free' || r.grab || shape) this.current = name
    }
    const body = layers.body?.id
    if (r.feature) {
      if (before !== r.support) {
        this.entry = before === 'air' ? 90 * Math.round(this.turns / 90) : 0
        if (before !== 'air') this.stance = r.switch ? 'sw' : 'fwd'
      }
      const section =
        r.feature.id === 'kink' && r.s > (r.feature.start + r.feature.end) / 2 && before === 'air'
          ? 'past kink'
          : 'first'
      const side = this.approach < -0.15 ? 'left' : this.approach > 0.15 ? 'right' : 'centre'
      const lead = r.lead > 0 ? 'left' : 'right'
      const matches = (t: typeof Trick.Type, pose: string | undefined) => {
        const f = t.feature
        if (!f || t.support !== 'on_' + r.support || f.exit || t.stance !== this.stance) return false
        if (f.action) return f.action === pose
        if (t.body !== pose || f.section !== section || f.entry !== this.entry) return false
        if (f.lead === 'even') return true
        return f.lead === lead && f.approach === side
      }
      const bar = table.find((t) => matches(t, body))
      this.current = bar?.name ?? ''
      if (!this.slide) {
        // A catch pose precedes the loop. Freeze the lock identity now so a
        // swap or balance save cannot rename the slide or create a new family.
        const kind = r.feature.kind
        const across = body === 'rail_catch_left' || body === 'rail_slide_left'
        const pose = across ? 'rail_slide_left' : kind === 'rail' ? 'rail_5050' : 'box_straight'
        const row = table.find((t) => matches(t, pose))
        const fallback = across ? (this.entry ? Math.abs(this.entry) + ' on' : 'Slide') :
          kind === 'rail' ? '50-50' : 'Straight box'
        this.slide = {
          ...neutral,
          kind,
          family: [kind, this.stance, pose, this.entry, row?.feature?.section ?? 'first'].join(':'),
          name: row?.name ?? (this.stance === 'sw' ? 'Switch ' : '') + fallback,
          switchTakeoff: this.stance === 'sw',
          featureId: r.feature.id,
        }
        this.lockAt = r.s
        this.balanceTicks = this.balanceSum = 0
      }
      this.balanceSum += Math.abs(r.balance)
      this.slide.meanBalance = this.balanceSum / ++this.balanceTicks
      this.live = this.slide
    } else if (r.support === 'snow') {
      const pivot = r.events.find((e) => e.type === 'pivot')
      if (pivot?.detail === 'nose' || pivot?.detail === 'tail') {
        if (pivot.detail !== this.butterEnd || r.time - this.butterAt > 1) this.butter = 0
        this.butterEnd = pivot.detail
        this.butterAt = r.time
        this.butter += 180
      }
      const onSnow = table.find((t) => {
        if (t.support !== 'on_snow') return false
        if (t.rotation.axis.endsWith('_butter_left')) {
          return (
            this.butter > 0 &&
            t.rotation.axis === this.butterEnd + '_butter_left' &&
            t.rotation.yaw === this.butter &&
            r.time - this.butterAt < 0.85
          )
        }
        return t.body === body && t.stance === (r.switch ? 'sw' : 'fwd')
      })
      this.current = onSnow?.name ?? ''
      if ((pivot?.detail === 'nose' || pivot?.detail === 'tail') && onSnow?.rotation.axis.endsWith('_butter_left')) {
        // Only a longer named butter replaces the previous one. Holding past
        // the last catalog entry must not discard the completed rotation.
        if (this.completed?.kind === 'butter' && this.butter > 180) this.completed = null
        this.turned = false
        this.pressing = {
          ...neutral,
          kind: 'butter',
          family: 'snow:' + pivot.detail + ':' + this.butter,
          name: onSnow.name,
          halfTurns: this.butter / 180,
          switchTakeoff: r.switch,
        }
      }
    }
    if (!r.feature) this.approach = -r.vx
  }
}
