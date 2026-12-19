import {
  BufferAttribute,
  BufferGeometry,
  DataTexture,
  FloatType,
  RGBAFormat,
  RGBAIntegerFormat,
  ShortType,
} from 'three'
import { samples as vertices, sides } from './blanket'
import { rimSides } from './drift'
import { snag, type grow } from './grow'
import type { Tree } from './stands'

// Fixed order shared by the offline grower and reader. The course and
// its colliders still determine root XZ, size and rotation.
export function variants<T>(make: (i: number, level: 0 | 1 | 2, shadow: boolean) => T) {
  return {
    near: Array.from({ length: snag }, (_, i) => make(i, 0, false)),
    middle: Array.from({ length: snag + 1 }, (_, i) => make(i, 1, false)),
    far: [make(0, 2, false), make(1, 2, false)],
    shadow: Array.from({ length: snag + 1 }, (_, i) => make(i, 2, true)),
  }
}

// Keep the old submillimetre grid so the cutouts and the tips of
// neighbouring shoots still meet after decoding. Positions are unsigned
// offsets from the minimum of each axis of the mesh.
export const grid = 2048

// One aligned count followed by the exact terrain elevation of each
// root. Retain double precision so the bounds and matrix match a live
// sample, even at the bottom of the run.
export function rootHeights(buffer: ArrayBuffer) {
  const count = new Float64Array(buffer, 0, 1)[0]
  return new Float64Array(buffer, 8, count)
}

// Keep the octahedral decode loop separate from mesh construction.
// V8 can optimize this hot loop without recompiling the mesh setup.
function decodeNormals(words: Uint16Array, cursor: number, count: number) {
  const normals = new Float32Array(count * 3)
  for (let i = 0; i < normals.length; i += 3) {
    const word = words[cursor++]
    let x = (word & 255) - 127
    let z = (word >> 8) - 127
    const y = 127 - Math.abs(x) - Math.abs(z)
    const fold = Math.min(y, 0)
    x += Math.sign(x) * fold
    z += Math.sign(z) * fold
    const scale = 1 / Math.sqrt(x * x + y * y + z * z)
    normals[i] = x * scale
    normals[i + 1] = y * scale
    normals[i + 2] = z * scale
  }
  return normals
}

export function unpack(buffer: ArrayBuffer, trees: Tree[], planting?: ArrayBuffer) {
  const words = new Uint16Array(buffer)
  const signed = new Int16Array(buffer)
  // Skip the original roots even when planting a different number of trees.
  const original = rootHeights(buffer).length
  let cursor = 4 * (1 + original)
  function geometry(shadow = false, needle = false) {
    const geo = new BufferGeometry()
    const count = words[cursor++]
    const indices = words[cursor++]
    const xyz = new Float32Array(count * 3)
    for (let axis = 0; axis < 3; axis++) {
      const origin = signed[cursor++]
      for (let i = axis; i < xyz.length; i += 3) xyz[i] = (origin + words[cursor++]) / grid
    }
    geo.setAttribute('position', new BufferAttribute(xyz, 3))
    // Feed signed normalized channels straight to WebGL. Three also
    // normalizes the CPU reads used to group shoots and match the caps.
    function normalized(name: string, size: number) {
      const data = signed.subarray(cursor, cursor + count * size)
      cursor += data.length
      geo.setAttribute(name, new BufferAttribute(data, size, true))
    }
    if (!shadow) {
      const normals = decodeNormals(words, cursor, count)
      cursor += count
      geo.setAttribute('normal', new BufferAttribute(normals, 3))
    }
    const uv = new Float32Array(count * 2)
    if (shadow && !needle) uv.fill(0.002)
    else for (let i = 0; i < uv.length; i++) uv[i] = signed[cursor++] / grid
    geo.setAttribute('uv', new BufferAttribute(uv, 2))
    normalized('bud', 1)
    if (needle && !shadow && count) normalized('foliage', 4)
    // Adjacent triangles usually refer to the same few vertices.
    const index = new Uint16Array(indices)
    let v = 0
    for (let i = 0; i < indices; i++) index[i] = v += signed[cursor++]
    geo.setIndex(new BufferAttribute(index, 1))
    return geo
  }
  const crowns = variants((_, __, shadow): ReturnType<typeof grow> => ({
    bark: geometry(shadow),
    needle: geometry(shadow, true),
    snow: geometry(shadow),
  }))
  const apron = geometry()
  const samples = trees.length * rimSides
  const start = cursor + original * (3 * rimSides + 20)
  // A separate planting pack has the same fields without the meshes between them.
  const field = planting ? new Int16Array(planting) : signed
  if (planting) cursor = 4 * (1 + trees.length)
  const end = cursor + 3 * samples + trees.length * 20
  if (planting && end !== field.length) throw Error('Invalid planting data for this course')
  const count = (words.length - start) / (4 * vertices)
  if (!Number.isInteger(count) || count <= 0)
    throw Error('Forest pack has an unexpected length')
  const rows = Math.ceil(samples / 1024)
  const data = new Float32Array(rows * 1024 * 4)
  for (let i = 0; i < samples; i++) {
    for (let j = 0; j < 3; j++) data[i * 4 + j] = field[cursor++] / 2048
  }
  // The 16-bit geometry stream can end between float boundaries.
  const terrain = new Float32Array((planting ?? buffer).slice(cursor * 2, end * 2))
  trees.forEach((tree, i) => {
    tree.slopeX = terrain[i * 10]
    tree.slopeZ = terrain[i * 10 + 1]
    tree.drift.fromArray(terrain, i * 10 + 2)
    tree.bed.fromArray(terrain, i * 10 + 6)
    tree.rim = i * rimSides
  })
  const rim = new DataTexture(data, 1024, rows, RGBAFormat, FloatType)
  rim.needsUpdate = true
  // Undo the ring predictor into the final GPU upload. Never modify
  // the input buffer, which is shared by restarts and multiple scenes.
  const size = count * vertices
  const points = new Int16Array(size * 4)
  const bytes = new Uint8Array(buffer, start * 2)
  for (let axis = 0; axis < 3; axis++) {
    const lo = axis * 2 * size
    const hi = lo + size
    for (let i = 0, j = axis; i < size; i++, j += 4) {
      const delta = bytes[lo + i] | (bytes[hi + i] << 8)
      points[j] = delta + (i < sides ? 0 : points[j - sides * 4])
    }
  }
  for (let i = 0; i < size; i++) points[i * 4 + 3] = words[start + 3 * size + i]
  const loads = new DataTexture(points, vertices, count, RGBAIntegerFormat, ShortType)
  loads.needsUpdate = true
  return { ...crowns, apron, rim, loads }
}
