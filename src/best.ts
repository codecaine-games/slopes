import { rankOf, type Best, type Summary } from './feel'
import { activeMap, type MapId } from './maps'

const key = (map: MapId) => `ski.best.${map}.v1`
/** Even reading the localStorage property can throw in a private window. */
export function loadBest(storage?: Pick<Storage, 'getItem'>, map: MapId = activeMap): Best | null {
  try {
    const total = JSON.parse((storage ?? globalThis.localStorage)?.getItem(key(map)) ?? 'null')?.total
    return Number.isFinite(total) && total > 0 ? { total, rank: rankOf(total).id } : null
  } catch {
    return null
  }
}

/** Returns true when the summary beats the stored best and was saved. */
export function saveBest(summary: Summary, storage?: Pick<Storage, 'getItem' | 'setItem'>) {
  try {
    const target = storage ?? globalThis.localStorage
    if (!target || summary.total <= (loadBest(target)?.total ?? 0)) return false
    target.setItem(key(activeMap), JSON.stringify({ total: summary.total }))
    return true
  } catch {
    return false
  }
}
