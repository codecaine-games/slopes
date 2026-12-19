import { activeMap } from '../maps'

// The production bundle awaits each scenery module in turn. Start all
// streams at the first pack import, alongside the panorama. Starting them
// with the lighting imports would compete with the skier download.
function pack(file: string) {
  const path = '/look/' + file
  async function load() {
    if (typeof document === 'undefined')
      return Bun.gunzipSync(await Bun.file('public' + path).bytes()).slice().buffer
    const response = await fetch('.' + path)
    if (!response.ok || !response.body) throw Error('Missing scenery pack ' + file)
    return new Response(response.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer()
  }

  let pending = typeof document === 'undefined' ? undefined : load()
  // The consumer still receives the original rejection if the fetch fails
  // before the module loads. Do not retain unpacked bytes after handoff.
  pending?.catch(() => {})
  return () => {
    const data = pending ?? load()
    pending = undefined
    return data
  }
}

// Sundial's original forest contains the common crowns and branch snow.
// Only the planting data, piste drifts and fixtures vary with the course.
export const sundialPacks = {
  planting: 'trees/forest.bin',
  drift: 'drift/snow.bin',
  resort: 'resort/stations.bin',
}
export const mapPacks = activeMap === 'sundial-cut' ? undefined : {
  planting: activeMap + '/planting.bin',
  drift: activeMap + '/snow.bin',
  resort: activeMap + '/stations.bin',
}
export const loadForest = pack(sundialPacks.planting)
export const loadRanges = pack('rocks/ranges.bin')
export const loadPlanting = mapPacks && pack(mapPacks.planting)
export const loadDrift = pack((mapPacks ?? sundialPacks).drift)
export const loadResort = pack((mapPacks ?? sundialPacks).resort)
