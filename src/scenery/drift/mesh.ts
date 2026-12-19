import * as T from 'three'
import { grade } from '../../layouts'

// Static instances share one indexed draw, in course order. The bake
// conforms each instance to its own terrain triangles before packing.
export function buildDrift(scene: T.Scene, packed: ArrayBuffer) {
  const [count, size, stride, sectors] = new Uint32Array(packed, 0, 4)
  const lengths = new Uint32Array(packed, 16, sectors)
  const ends = new Uint32Array(lengths.length + 1)
  for (let i = 0; i < lengths.length; i++) ends[i + 1] = ends[i] + lengths[i]
  const offsets = new Int16Array(packed, 16 + lengths.byteLength, count * 3)
  const deltas = new Int16Array(packed, offsets.byteOffset + offsets.byteLength, size)
  const axes = new Int8Array(packed, deltas.byteOffset + deltas.byteLength)
  const index = new Uint32Array(size)
  const position = new Float32Array(count * 3)
  const normal = new Int8Array(count * 3)
  const color = new Uint8Array(count * 3).fill(255)
  let x = 0, y = 0, s = 0
  for (let i = 0; i < count; i++) {
    // Short deltas wrap at 16 bits. Only downhill distance needs extra range.
    x = ((x + offsets[i]) << 16) >> 16
    y = ((y + offsets[count + i]) << 16) >> 16
    s += offsets[2 * count + i]
    position[i * 3] = x / 256
    position[i * 3 + 1] = y / 512 - grade * s / 256
    position[i * 3 + 2] = -s / 256
    const nx = axes[i], nz = axes[i + count], flags = axes[i + 2 * count]
    normal[i * 3] = nx
    normal[i * 3 + 1] = Math.round(Math.sqrt(Math.max(0, 127 ** 2 - nx * nx - nz * nz))) * (flags & 1 ? -1 : 1)
    normal[i * 3 + 2] = nz
    const kind = flags >> 1
    if (kind === 1) color.set([12, 7, 4], i * 3)
    if (kind === 2) color.set([7, 15, 12], i * 3)
    if (kind === 3) color.set([75, 50, 24], i * 3)
    if (kind === 4) color.set([56, 55, 54], i * 3)
  }
  index[0] = deltas[0]
  for (let i = 1; i < size; i++) index[i] = index[i - 1] + deltas[i]
  const geometry = new T.BufferGeometry()
  geometry.setIndex(new T.BufferAttribute(index, 1))
  geometry.setAttribute('position', new T.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new T.BufferAttribute(normal, 3, true))
  geometry.setAttribute('color', new T.BufferAttribute(color, 3, true))
  const material = new T.MeshStandardMaterial({ color: 0xf9fcff, roughness: .82, vertexColors: true })
  material.defines = { ...material.defines, WIND_DRIFT: 1 }
  material.userData.lookKind = 'snow'
  material.userData.lookTerrain = true
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Piste banks and wind drifts'
  mesh.castShadow = mesh.receiveShadow = true
  scene.add(mesh)

  let station = 0
  function range(behind: number, ahead: number) {
    const start = ends[Math.max(0, Math.floor((station - behind) / stride))]
    const end = ends[Math.min(lengths.length, Math.ceil((station + ahead) / stride))]
    geometry.setDrawRange(start, end - start)
  }
  // The 640 m sun map cannot resolve a 15 cm crest. Only submit
  // casters to the two local maps and tighten the window for each.
  mesh.intersectsFrustum = (frustum) => {
    if (!(frustum instanceof T.Frustum)) return true
    const [left, right] = frustum.planes
    return left.normal.dot(right.normal) > -.99999 || left.constant + right.constant < 200
  }
  mesh.onBeforeShadow = (_renderer, _object, _camera, light) => {
    const radius = light instanceof T.OrthographicCamera && light.right < 50 ? 48 : 96
    range(radius, radius)
  }
  mesh.onAfterShadow = () => range(36, 174)
  function update(s: number) {
    station = s
    range(36, 174)
  }
  update(0)
  return update
}
