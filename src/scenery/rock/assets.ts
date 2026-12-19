import * as T from 'three'
import { loadRanges } from '../packs'

// Capture mode draws the start gate only once. Decode the tiles before
// the first frame, in parallel with the motion graph. Unit tests need no DOM.
const root = './look/rocks/'
async function binary(name: string) {
  if (typeof document === 'undefined') return Bun.file('public/look/rocks/' + name).arrayBuffer()
  const response = await fetch(root + name)
  if (!response.ok) throw Error('Missing rock mesh ' + name)
  return response.arrayBuffer()
}

async function tile(name: string, repeat = false) {
  const map =
    typeof document === 'undefined'
      ? new T.Texture()
      : await new T.TextureLoader().loadAsync(root + name + '.webp')
  map.name = name
  if (repeat) map.wrapS = map.wrapT = T.RepeatWrapping
  map.anisotropy = 4
  return map
}

export const [blocks, crags, heights, mineral, reliefMap, faults, west, east, distant, fir] = await Promise.all([
  binary('blocks.bin'),
  binary('crags.bin'),
  loadRanges(),
  tile('granite', true),
  tile('relief', true),
  tile('faults', true),
  tile('west'),
  tile('east'),
  tile('distant'),
  tile('fir'),
])
mineral.colorSpace = T.SRGBColorSpace
