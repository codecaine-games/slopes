import { Schema } from 'effect'
import type { Landing, Rider } from './contracts'
import data from './data/graph.json'

const Row = Schema.Struct({
  result: Schema.String,
  target: Schema.String,
  surface: Schema.String,
  priority: Schema.Number,
  match: Schema.Record(Schema.String, Schema.Union([Schema.Boolean, Schema.String])),
})
const rows = Schema.decodeUnknownSync(Schema.Struct({ arbitration: Schema.optional(Schema.Array(Row)) }))(
  data,
).arbitration
const ordered = rows?.slice().sort((a, b) => a.priority - b.priority)
export type Surface = 'snow' | 'wall' | 'rail' | 'box'
export type Touchdown = {
  surface: Surface
  impact: number
  pitch: number
  bank: number
  alignment: number
  lateral: number
  across: boolean
  lipStrike?: boolean
  spread?: boolean
  save?: undefined | 'one_ski' | 'hands_down' | 'knuckle'
}

/** Classify one measured patch. All angles are relative to the actual contact plane. */
export function judge(r: Rider, hit: Touchdown): Landing {
  const { surface, impact, pitch, bank, alignment, lateral, across } = hit
  const onFeature = surface === 'box' || surface === 'rail'
  const severe = hit.lipStrike || Math.abs(pitch) > 1.03 || bank > 1.02 || impact > 22
  const failed = onFeature ? Math.abs(lateral) > 7 || impact > 13 : alignment > 1.31 && r.speed > 6
  const save =
    hit.save ??
    (hit.spread
      ? 'butt_check'
      : Math.abs(pitch) > 0.54
        ? pitch > 0
          ? 'backseat'
          : 'frontseat'
        : bank > 0.5 || alignment > 1.07 || r.grab
          ? 'hand_drag_left'
          : 'none')
  const residual = alignment > 0.56 && save === 'none' ? 'half' : 'none'
  const heavy = impact > 10
  const facts: Record<string, string | boolean> = {
    severe,
    failed,
    flat: true,
    fits: true,
    orientation: across ? 'across' : 'along',
    residual,
    save,
    stance: r.switch ? 'sw' : 'fwd',
    impact: heavy ? 'heavy' : 'soft',
  }
  if (ordered) {
    const match = ordered.find(
      (row) =>
        (row.surface === 'any' || row.surface.split(' ').includes(surface)) &&
        Object.entries(row.match).every(([key, value]) => facts[key] === value),
    )
    if (!match) throw Error('Graph has no outcome for the measured surface')
    r.contactPose = match.target
    switch (match.result) {
      case 'severe':
      case 'fall':
      case 'straddle':
      case 'rail slip':
        return 'bail'
      case 'pipe wall':
        return 'wall'
      case 'rail':
      case '50-50':
      case 'box':
        return surface === 'box' ? 'box' : 'rail'
      case 'switch':
        return heavy ? 'heavy' : 'switch'
      case 'save':
      case 'revert':
      case 'clean':
      case 'heavy':
        return match.result
      default:
        throw Error('Unsupported contact outcome ' + match.result)
    }
  }
  // Schema 1 has no arbitration rows.
  if (severe || failed) return 'bail'
  if (surface !== 'snow') return surface
  if (save !== 'none') return 'save'
  if (residual === 'half') return 'revert'
  if (heavy) return 'heavy'
  return r.switch ? 'switch' : 'clean'
}
