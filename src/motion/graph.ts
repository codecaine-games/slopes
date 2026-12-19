import { Schema } from 'effect'
import type { Pose, Rider, Support, Transition } from '../contracts'
import data from '../data/graph.json'

const condition = Schema.Union([Schema.String, Schema.Array(Schema.String)])
const State = Schema.Struct({
  id: Schema.String,
  name: Schema.String,
  source: Schema.optional(Schema.Struct({ type: Schema.String, of: Schema.optional(Schema.String) })),
  group: Schema.String,
  kind: Schema.String,
  seconds: Schema.Number,
  sides: Schema.Number,
  stance: Schema.String,
  layer: Schema.optional(Schema.String),
  priority: Schema.optional(Schema.String),
  surface: Schema.optional(condition),
  markers: Schema.optional(Schema.Array(Schema.String)),
  buffer_from: Schema.optional(Schema.String),
  reach: Schema.optional(Schema.String),
  release: Schema.optional(Schema.String),
  tweak: Schema.optional(Schema.String),
  of: Schema.optional(Schema.String),
})
const Guard = Schema.Struct({
  surface: Schema.optional(condition),
  support: Schema.optional(condition),
  stance: Schema.optional(condition),
  event: Schema.optional(condition),
  landing: Schema.optional(condition),
  minSpeed: Schema.optional(Schema.Number),
  maxSpeed: Schema.optional(Schema.Number),
})
// The guard is also supplied as prose for animators. Evaluate the data fields,
// and leave contact measurements and trick classification to the simulation.
const Conditions = Schema.Struct({
  surface: Schema.optional(condition),
  next_surface: Schema.optional(Schema.String),
  stance: Schema.optional(Schema.String),
  stance_out: Schema.optional(Schema.String),
  load: Schema.optional(Schema.String),
  speed: Schema.optional(Schema.String),
  feature: Schema.optional(Schema.String),
  location: Schema.optional(Schema.String),
})
const metadata = {
  conditions: Schema.optional(Conditions),
  guard: Schema.optional(Schema.Union([Guard, Schema.String])),
  guards: Schema.optional(Schema.Array(Guard)),
  priority: Schema.optional(Schema.Literals([1, 2, 3, 4, 5])),
  layer: Schema.optional(Schema.String),
  interrupt: Schema.optional(Schema.String),
  returns: Schema.optional(Schema.String),
}
const Context = Schema.Tuple([Schema.String, Schema.String, Schema.String, Schema.String])
const Graph = Schema.Struct({
  schema: Schema.optional(Schema.Number),
  states: Schema.Array(State),
  rules: Schema.Array(
    Schema.Struct({
      id: Schema.String,
      trigger: Schema.optional(Schema.String),
      blend: Schema.optional(Schema.Number),
      ...metadata,
    }),
  ),
  transitions: Schema.Array(
    Schema.Struct({
      from: Schema.String,
      to: Schema.String,
      trigger: Schema.optional(Schema.String),
      blend: Schema.optional(Schema.Number),
      rules: Schema.Array(Schema.String),
      variants: Schema.optional(
        Schema.Array(Schema.Struct({ rule: Schema.String, contexts: Schema.Array(Context) })),
      ),
      ...metadata,
    }),
  ),
})

function accepts(test: typeof condition.Type | undefined, value: string) {
  if (!test || test === 'any') return true
  return typeof test === 'string' ? test === value : test.includes(value)
}

function allowed(guard: typeof Guard.Type, rider: Rider) {
  return (
    accepts(guard.support, rider.support) &&
    accepts(guard.surface, surface(rider.support)) &&
    accepts(guard.stance, rider.switch ? 'sw' : 'fwd') &&
    accepts(guard.landing, rider.landing ?? '') &&
    (!guard.event || rider.events.some((e) => accepts(guard.event, e.type))) &&
    rider.speed >= (guard.minSpeed ?? 0) &&
    rider.speed <= (guard.maxSpeed ?? Infinity)
  )
}

const surface = (s: Support) => (s === 'fallen' ? 'down' : s)

function matches(c: typeof Conditions.Type, r: Rider, before: Support, wasSwitch: boolean) {
  const next = surface(r.support)
  const origin = surface(before)
  if (c.surface?.length && !accepts(c.surface, origin)) return false
  if (c.next_surface && c.next_surface !== 'keep' && c.next_surface !== next) return false
  if ((c.stance === 'fwd' && wasSwitch) || (c.stance === 'sw' && !wasSwitch)) return false
  if (c.stance_out === 'flip' && r.switch === wasSwitch) return false
  if ((c.stance_out === 'sw' && !r.switch) || (c.stance_out === 'fwd' && r.switch)) return false
  if ((c.speed === 'rest' && r.speed >= 0.05) || (c.speed === 'moving' && r.speed < 0.05)) return false
  if ((c.load === 'nose' && r.press <= 0) || (c.load === 'tail' && r.press >= 0)) return false
  return true
}

// Draft 1 stores all non-overlay clips as body clips. Explicit channel tags
// in later exports take precedence over the old group convention.
function channel(state: typeof State.Type, layer = state.layer): Transition['channel'] {
  if (layer === 'overlay' || layer === 'rotation' || layer === 'hands' || layer === 'interrupt') return layer
  if (state.group === 'rot') return 'rotation'
  if (state.group === 'grab') return 'hands'
  return 'body'
}

export function compileGraph(source: unknown) {
  const graph = Schema.decodeUnknownSync(Graph)(source)
  const states = new Map(graph.states.map((s) => [s.id, s]))
  const rules = new Map(graph.rules.map((rule) => [rule.id, rule]))
  function state(id: string) {
    const result = states.get(id)
    if (!result) throw Error(`Missing animation state ${id}`)
    return result
  }

  function pose(id: string, blend = 0, side = 0): Pose {
    const s = state(id)
    return {
      id,
      name: s.name,
      elapsed: 0,
      blend,
      loop: s.kind === 'loop' || s.kind === 'cycle',
      mirror: s.sides === 2 && side > 0,
    }
  }

  type Edge = Transition & {
    blend: number
    priority: number
    guards: (typeof Guard.Type)[]
    guard: string
    interrupt: string
    returns: string
    conditions: typeof Conditions.Type | undefined
    contexts: readonly (typeof Context.Type)[] | undefined
  }
  const outgoing = new Map<string, Map<string, Edge[]>>()
  for (const t of graph.transitions) {
    // Self edges change parameters without restarting the current loop.
    state(t.from)
    const targets = outgoing.get(t.from) ?? new Map<string, Edge[]>()
    outgoing.set(t.from, targets)
    const edges = targets.get(t.to) ?? []
    targets.set(t.to, edges)
    for (const id of t.rules) {
      const rule = rules.get(id)
      if (!rule) throw Error(`Missing animation rule ${id}`)
      const guards = [...(rule.guards ?? []), ...(t.guards ?? [])]
      if (typeof rule.guard === 'object') guards.push(rule.guard)
      if (typeof t.guard === 'object') guards.push(t.guard)
      // In schema 2 the edge fields summarize the first variant only.
      const variant = t.variants?.find((v) => v.rule === id)
      const meta = variant ? rule : t
      const guard = meta.guard ?? rule.guard
      edges.push({
        from: t.from,
        to: t.to,
        trigger: meta.trigger ?? rule.trigger ?? '',
        blend: meta.blend ?? rule.blend ?? 0,
        rule: id,
        guards,
        conditions: meta.conditions ?? rule.conditions,
        contexts: variant?.contexts,
        channel: channel(state(t.to), t.layer ?? rule.layer),
        priority: meta.priority ?? rule.priority ?? 5,
        guard: typeof guard === 'string' ? guard : '',
        interrupt: meta.interrupt ?? rule.interrupt ?? '',
        returns: meta.returns ?? rule.returns ?? '',
      })
    }
    edges.sort((a, b) => a.priority - b.priority)
  }

  function edge(
    from: string,
    to: string,
    rider: Rider,
    before = rider.support,
    wasSwitch = rider.switch,
    evidence?: 'recatch' | 'wallLip',
  ) {
    const candidates = outgoing.get(from)?.get(to)
    if (!candidates) return
    const s = state(to)
    if (s.priority === 'P3') return
    const next = s.layer === 'interrupt' && before === 'fallen' ? 'down' : surface(rider.support)
    const travel = rider.switch ? 'sw' : 'fwd'
    if (graph.schema === 2 && !accepts(s.stance, travel)) return
    if (!accepts(s.surface, next)) return
    return candidates.find((e) => {
      // Several rules can connect the same pair. A measured recatch or lip
      // needs the matching variant, even when a generic contact is also legal.
      if ((e.conditions?.feature === 'same') !== (evidence === 'recatch')) return false
      if ((e.conditions?.location === 'lip') !== (evidence === 'wallLip')) return false
      if (
        e.contexts &&
        !e.contexts.some(
          ([a, b, c, d]) =>
            a === surface(before) && b === (wasSwitch ? 'sw' : 'fwd') && c === next && d === travel,
        )
      )
        return false
      return (
        (!e.conditions || matches(e.conditions, rider, before, wasSwitch)) &&
        e.guards.every((g) => allowed(g, rider))
      )
    })
  }
  const pairs = [...outgoing.values()].reduce((n, targets) => n + targets.size, 0)
  return { schema: graph.schema ?? 1, state, pose, edge, ids: new Set(states.keys()), pairs, rules: rules.size }
}

export type MotionGraph = ReturnType<typeof compileGraph>
export const graph = compileGraph(data)
