// Schema 2 repeats the first rule's metadata on every expanded pair. Share
// complete variant lists and keep the rules as the single source of metadata.
type Variant = { rule: string; contexts: string[][] }
type Export = {
  schema: number
  version: string
  states: { id: string }[]
  rules: object[]
  arbitration: object[]
  tricks: object[]
  transitions: { from: string; to: string; rules: string[]; variants: Variant[] }[]
}

export function packGraph(graph: Export) {
  const { schema, version, states, rules, arbitration, tricks, transitions } = graph
  const ids = new Map(states.map((s, i) => [s.id, i]))
  const index = new Map<string, number>()
  const variants: Variant[][] = []
  const pairs = transitions.map((t) => {
    if (t.variants.length !== t.rules.length || t.variants.some((v, i) => v.rule !== t.rules[i]))
      throw Error('Transition variants disagree with rule order')
    const key = JSON.stringify(t.variants)
    let id = index.get(key)
    if (id === undefined) {
      id = variants.length
      index.set(key, id)
      variants.push(t.variants)
    }
    if (!ids.has(t.from) || !ids.has(t.to)) throw Error('Unknown state in graph')
    return [ids.get(t.from)!, ids.get(t.to)!, id]
  })
  return { schema, version, states, rules, arbitration, tricks, variants, pairs }
}

export function unpackGraph({ variants, pairs, ...data }: ReturnType<typeof packGraph>) {
  const rows = variants.map((group) => ({ variants: group, rules: group.map((v) => v.rule) }))
  const transitions = pairs.map(([from, to, group]) => ({
    from: data.states[from].id,
    to: data.states[to].id,
    ...rows[group],
  }))
  return { ...data, transitions }
}
