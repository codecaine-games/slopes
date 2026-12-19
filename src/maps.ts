// The terrain workers build the same course as the main thread before the first draw.
export const maps = [
  { id: 'sundial-cut', name: 'Sundial Cut', difficulty: 'Intermediate', shape: 'square' },
  { id: 'bluebird', name: 'Bluebird', difficulty: 'Easy', shape: 'circle' },
  { id: 'razorback', name: 'Razorback', difficulty: 'Expert', shape: 'diamond' },
] as const
export type MapId = (typeof maps)[number]['id']
const preference = 'ski.map.v1'

export function resolveMap(value: string | null) {
  return maps.find((m) => m.id === value) ?? maps[0]
}

function readMap() {
  if ('importScripts' in globalThis) return self.name
  const param = new URLSearchParams(globalThis.location?.search).get('map')
  if (param !== null) return param
  try {
    return globalThis.localStorage?.getItem(preference) ?? null
  } catch {
    return null
  }
}

export const currentMap = resolveMap(readMap())
export const activeMap: MapId = currentMap.id

export function rememberMap(id: MapId) {
  try {
    localStorage.setItem(preference, id)
  } catch {
    // The map in the address still works without storage.
  }
}
