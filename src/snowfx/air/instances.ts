import type * as T from 'three'
import { sheets, type powder } from '../powder'

// All sheets sort synchronously, one camera at a time. Size one workspace
// for the largest draw, including landing bursts. No per-mesh copy buffer.
export const sprayCapacity = 2800
const depth = new Float32Array(sprayCapacity)
const keys = new Uint32Array(depth.buffer)
const order = new Uint32Array(sprayCapacity)
const scratch = new Uint32Array(sprayCapacity)
const bins = new Uint32Array(256)
const saved = new Float32Array(16)

// Match the old stable ascending sort on Float32 camera depths. Flip the
// sign bit on positive values and invert negatives to get unsigned keys.
// Sorting four bytes preserves submission order for equal depths.
export function sortInstances(values: Float32Array, stride: number, n: number, m: T.Matrix4['elements']) {
  if (n < 2) return false
  let ordered = true
  for (let i = 0; i < n; i++) {
    const j = i * stride
    depth[i] = m[2] * values[j] + m[6] * values[j + 1] + m[10] * values[j + 2]
    const bits = depth[i] === 0 ? 0 : keys[i]
    keys[i] = bits ^ (bits >>> 31 ? 0xffffffff : 0x80000000)
    order[i] = i
    if (i && keys[i] < keys[i - 1]) ordered = false
  }
  if (ordered) return false

  for (let shift = 0; shift < 32; shift += 8) {
    const src = shift & 8 ? scratch : order
    const dst = shift & 8 ? order : scratch
    bins.fill(0)
    for (let i = 0; i < n; i++) bins[(keys[i] >>> shift) & 255]++
    let total = 0
    for (let i = 0; i < 256; i++) {
      const count = bins[i]
      bins[i] = total
      total += count
    }
    for (let i = 0; i < n; i++) {
      const j = src[i]
      dst[bins[(keys[j] >>> shift) & 255]++] = j
    }
  }

  // Rotate each permutation cycle through one saved record. Mark slots in
  // place as we go. The unused tail of the GPU buffer stays untouched.
  for (let i = 0; i < n; i++) {
    if (order[i] === i) continue
    for (let k = 0; k < stride; k++) saved[k] = values[i * stride + k]
    let j = i
    while (order[j] !== i) {
      const source = order[j]
      for (let k = 0; k < stride; k++) values[j * stride + k] = values[source * stride + k]
      order[j] = j
      j = source
    }
    for (let k = 0; k < stride; k++) values[j * stride + k] = saved[k]
    order[j] = j
  }
  return true
}

export function instances(
  scene: T.Scene,
  shared: ReturnType<typeof powder>,
  capacity: number,
  kind: 'spray' | 'wind' | 'crest' | 'shadow' = 'spray',
) {
  if (capacity > sprayCapacity) throw Error('Snow instance capacity exceeds the sorting workspace')
  const { mesh, data } = sheets(scene, shared, capacity, kind)
  const geometry = mesh.geometry
  const values = data.array as Float32Array
  const stride = data.stride
  const range = { start: 0, count: 0 }
  let size = 0

  function reserve(opacity: number) {
    return size >= capacity || opacity < 0.003 ? -1 : size++ * stride
  }
  function upload() {
    range.count = geometry.instanceCount * stride
    data.clearUpdateRanges()
    data.updateRanges.push(range)
    data.needsUpdate = true
  }
  function flush() {
    geometry.instanceCount = size
    mesh.visible = size > 0
    upload()
    size = 0
  }
  // Three uploads the buffer before mesh.onBeforeRender. The scene hook
  // supplies the actual chase or portrait camera, including stills.
  function sort(camera: T.Camera) {
    if (sortInstances(values, stride, geometry.instanceCount, camera.matrixWorldInverse.elements)) upload()
  }
  return { mesh, values, reserve, flush, sort }
}

export type Instances = ReturnType<typeof instances>

// Small writes let the VM keep computed coordinates in registers. Passing
// the entire record in a single call boxed 12 to 16 numbers per particle.
export function write4(a: Float32Array, i: number, x: number, y: number, z: number, w: number) {
  a[i] = x
  a[i + 1] = y
  a[i + 2] = z
  a[i + 3] = w
}
