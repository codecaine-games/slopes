import { BufferGeometry, Float32BufferAttribute, Int16BufferAttribute, type BufferAttribute, type TypedArray } from 'three'
import { center, features, ground, kickers, LENGTH, pisteWidth } from '../course'
import { lipArc, pipeSection, PIPE_LIP } from '../pipe'
import { snowShelter } from './contact'
import { kickerColumns } from '../piste/walls'

export type SectorData = {
  start: number
  index: TypedArray
  attributes: Record<string, { array: TypedArray; itemSize: number; normalized: boolean }>
}

// Compare generated bank normals with the offline reference by sector.
// Its key includes all positions and the set of bank vertices.
export function bedKey(position: BufferAttribute, groom: ArrayLike<number>) {
  const words = new Uint32Array(position.array.buffer, position.array.byteOffset, position.count * 3)
  let hash = 2166136261
  for (let i = 0; i < position.count; i++) {
    hash = Math.imul(hash ^ words[i * 3], 16777619)
    hash = Math.imul(hash ^ words[i * 3 + 1], 16777619)
    hash = Math.imul(hash ^ words[i * 3 + 2], 16777619)
    hash = Math.imul(hash ^ (groom[i * 4 + 1] < -1 ? 1 : 0), 16777619)
  }
  return hash >>> 0
}

export function readBeds(buffer: ArrayBuffer) {
  const sectors = new Map<number, Int16Array>()
  const view = new DataView(buffer)
  for (let i = 0; i < buffer.byteLength;) {
    const key = view.getUint32(i, true)
    const size = view.getUint32(i + 4, true)
    sectors.set(key, new Int16Array(buffer, i + 8, size))
    i += 8 + 2 * size
  }
  return sectors
}

export const stride = 100
const half = [
  ...Array.from({ length: 21 }, (_, i) => i * 0.5),
  11,
  12,
  13,
  14,
  15,
  16,
  17,
  18,
  20,
  22,
  24,
  26,
  28,
  30,
  ...Array.from({ length: 25 }, (_, i) => 34 + i * 4),
]
const offsets = [
  ...half
    .slice(1)
    .reverse()
    .map((x) => -x),
  ...half,
]

// Keep both pipe lips on vertex columns even as the main line moves. The last
// metre of each wall has extra samples to resolve its tight radius at the rim.
function rowXs(s: number) {
  const mid = center(s)
  const xs = offsets.map((dx) => mid + dx)
  if (s < 1000 || s > 1410) return xs
  const row = xs.filter((x) => x < 16.75)
  for (let x = 17; x <= 55;) {
    row.push(x)
    x += (x >= 26 && x < 27) || (x >= 45 && x < 46) ? 0.125 : 0.5
  }
  return row.concat(xs.filter((x) => x > 55.25))
}

const cutEnd = 90
const bankWidth = (afterLanding: number) => 4.5 + 0.14 * Math.max(0, afterLanding)

export function snowfield(start: number) {
  const vertices: number[] = []
  const groom: number[] = []
  const cut: number[] = []
  const traffic: number[] = []
  const indices: number[] = []
  let previous: number[] = []
  let firstWidth = 0
  for (let s = start; s <= start + stride;) {
    const row = rowXs(s)
    const first = vertices.length / 3
    const mid = center(s)
    const width = pisteWidth(s)
    const shelter = snowShelter(s)
    const entries = features.filter((f) => s > f.start - 32 && s < f.start + 1)
    const jump = kickers.find((j) => s >= j.lip - 21 && s <= j.landing + cutEnd)
    if (jump) kickerColumns(row, jump, s)
    for (const x of row) {
      vertices.push(x, ground(x, s), -s)
      const pipe = pipeSection(x, s)
      let wear = 0
      for (const f of entries) {
        const along = Math.min(1, (s - f.start + 32) / 16, (f.start + 1 - s) / 4)
        wear = Math.max(wear, along * (1 - Math.abs(x - f.x(s)) / 5))
      }
      traffic.push(wear)
      // Use arc length to keep the teeth equally spaced up the circular walls.
      const u = pipe && pipe.d >= PIPE_LIP ? pipe.side * (lipArc + pipe.d - PIPE_LIP) : pipe?.arc
      // Signed distances keep the blade edge sharp between widely spaced rows.
      // Negative strength identifies the pipe. Fade both ends of each cut.
      if (pipe) {
        cut.push(0, Math.abs(u!) - lipArc, 0, -Math.min(1, (s - 1050) / 5, (1360 - s) / 5))
      } else if (jump && (x < 17 || s < 1000 || s > 1410)) {
        const d = s - jump.lip
        const t = s - jump.landing
        cut.push(Math.abs(x - jump.x) - jump.width / 2, d, bankWidth(t),
          Math.min(1, (d + 21) / 12, (cutEnd - t) / 65))
      } else {
        // Keep the final bank width. Interpolating it back to zero would
        // cross the cut interval again on the first row after the fade.
        cut.push(0, 0, bankWidth(cutEnd), 0)
      }
      groom.push(u ?? x - mid, pipe ? pipe.d - 13 : Math.abs(x - mid) - width,
        pipe?.wall ? Math.abs(pipe.dx) : 0, shelter(x))
    }
    if (s === start) firstWidth = row.length
    else {
      // Join rows of different densities without splitting the mesh at the pipe.
      const last = first - previous.length
      let a = 0
      let b = 0
      while (a < previous.length - 1 || b < row.length - 1) {
        const advance =
          b === row.length - 1 ||
          (a < previous.length - 1 && previous[a + 1] - row[b] <= row[b + 1] - previous[a])
        if (advance) {
          indices.push(last + a, last + a + 1, first + b)
          a++
        } else {
          indices.push(last + a, first + b + 1, first + b)
          b++
        }
      }
    }
    previous = row
    const ramp = kickers.some((j) => s >= j.lip - 20 && s < j.landing + 3)
    s += ramp || (s >= 1000 && s < 1410) ? 0.5 : 1
  }
  const geometry = new BufferGeometry()
  const position = new Float32BufferAttribute(vertices, 3)
  geometry.setAttribute('position', position)
  geometry.setAttribute('groom', new Float32BufferAttribute(groom, 4))
  geometry.setAttribute('cut', new Float32BufferAttribute(cut, 4))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  // Identical analytic normals on both copies of each shared row hide the seam.
  const normals = geometry.getAttribute('normal')
  for (const [row, width] of [
    [0, firstWidth],
    [position.count - previous.length, previous.length],
  ]) {
    for (let i = row; i < row + width; i++) {
      const s = -position.getZ(i)
      const x = position.getX(i)
      const nx = ground(x - 0.25, s) - ground(x + 0.25, s)
      const nz = ground(x, s + 0.25) - ground(x, s - 0.25)
      const length = Math.hypot(nx, 0.5, nz)
      normals.setXYZ(i, nx / length, 0.5 / length, nz / length)
    }
  }
  // Keep the mesh normals for shadow bias. Across the coarse outer rows,
  // shade with the continuous ground gradient sampled a ski width apart.
  const bed = new Int16BufferAttribute(position.count * 4, 4, true)
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const s = -position.getZ(i)
    bed.setW(i, traffic[i])
    if (groom[4 * i + 1] < -1) {
      bed.setXYZ(i, normals.getX(i), normals.getY(i), normals.getZ(i))
      continue
    }
    const nx = ground(x - 0.05, s) - ground(x + 0.05, s)
    const nz = ground(x, s + 0.05) - ground(x, s - 0.05)
    const length = Math.hypot(nx, 0.1, nz)
    bed.setXYZ(i, nx / length, 0.1 / length, nz / length)
  }
  geometry.setAttribute('bed', bed)
  return geometry
}

// Vite also bundles this module as the terrain worker entry.
if ('importScripts' in globalThis) {
  self.onmessage = ({ data: { first, step } }: MessageEvent<{ first: number; step: number }>) => {
    for (let start = first; start <= LENGTH + stride; start += step) {
      const geometry = snowfield(start)
      const index = geometry.index!.array
      const attributes: SectorData['attributes'] = {}
      const transfer = [index.buffer]
      for (const [name, { array, itemSize, normalized }] of Object.entries(geometry.attributes)) {
        attributes[name] = { array, itemSize, normalized }
        transfer.push(array.buffer)
      }
      self.postMessage({ start, index, attributes }, { transfer })
    }
    self.close()
  }
}
