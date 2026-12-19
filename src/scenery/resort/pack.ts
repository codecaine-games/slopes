import * as T from 'three'
import { loadResort } from '../packs'

// Decode in parallel with
// the scenery textures and bind typed views straight to the upload.
export async function readResort() {
  const buffer = await loadResort()
  const [n, count, pen] = new Uint32Array(buffer, 0, 3)
  let offset = 12
  function floats(length: number) {
    const a = new Float32Array(buffer, offset, length)
    offset += length * 4
    return a
  }
  const sites = Array.from({ length: n }, () => {
    const [s, end, snowEnd] = floats(3)
    return { s, end, snowEnd }
  })
  const markers = Array.from({ length: count }, () => {
    const frame = new T.Matrix4().fromArray(floats(16))
    return { frame, s: -frame.elements[14] }
  })
  function geometry(kind: 'opaque' | 'net' | 'snow') {
    const [vertices, indices] = new Uint32Array(buffer, offset, 2)
    offset += 8
    const geo = new T.BufferGeometry()
    for (const [name, size] of Object.entries({ position: 3, normal: 3, uv: 2, color: 3, finish: 2 })) {
      if (name === 'finish' && kind !== 'opaque') continue
      if (kind === 'snow' && (name === 'uv' || name === 'color')) continue
      geo.setAttribute(name, new T.BufferAttribute(floats(vertices * size), size))
    }
    const deltas = new Int16Array(buffer, offset, indices)
    const index = vertices < 65536 ? new Uint16Array(indices) : new Uint32Array(indices)
    offset += indices * 2
    index[0] = deltas[0]
    for (let i = 1; i < indices; i++) index[i] = index[i - 1] + deltas[i]
    geo.setIndex(new T.BufferAttribute(index, 1))
    return geo
  }
  return { sites, markers, pen, opaque: geometry('opaque'), net: geometry('net'), snow: geometry('snow') }
}
