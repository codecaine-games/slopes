import * as T from 'three'
import { shoulder } from './blocks'
import { capMaterial } from './material'
import { ground, obstacles } from '../../course'

// Fractional radius, bank height, lee scoop, ambient return.
// The high bank stays inside the footprint and tapers into the piste.
const profile = [
  [0.52, 0.075, 0, 0.51],
  [0.79, 0.13, 0.035, 0.57],
  [0.944, 0.096, 0.049, 0.71],
  [1.035, 0.075, 0.027, 0.83],
  [1.14, 0.052, 0, 0.97],
  [1.32, 0.014, 0, 1],
  [1.49, -0.032, 0, 1],
]
const sides = 22
const count = sides * profile.length

export function bankGeometry() {
  const sites = obstacles.filter((o) => o.kind === 'rock').sort((a, b) => a.s - b.s)
  const geometry = new T.InstancedBufferGeometry()
  const points = new Float32Array(count * 3)
  const indices: number[] = []
  for (let j = 1; j < profile.length; j++) {
    for (let i = 0; i < sides; i++) {
      const k = j * sides + i
      const next = j * sides + ((i + 1) % sides)
      indices.push(k - sides, k, next, next, next - sides, k - sides)
    }
  }
  geometry.setIndex(indices)
  geometry.setAttribute('position', new T.BufferAttribute(points, 3))

  // One row per site, two texels per vertex. Fit the bank once on load.
  // gl_InstanceID selects the row, so moving through the course only
  // changes the first row and instance count. No per-frame uploads.
  const rows = new Float32Array(sites.length * count * 8)
  const n = new T.Vector3()
  sites.forEach((rock, site) => {
    const { x, s, radius } = rock
    const axis = shoulder(rock)
    for (let j = 0; j < profile.length; j++) {
      const [scale, rise, scoop, ambient] = profile[j]
      for (let i = 0; i < sides; i++) {
        const a = (i * 2 * Math.PI) / sides
        const wind = 0.5 + 0.5 * (Math.cos(a) * axis.x - Math.sin(a) * axis.z)
        const gust = 0.13 * Math.sin(3 * a + s) + 0.084 * Math.cos(5 * a - x)
        const tail = Math.max(0, scale - 0.9) * (0.95 * wind ** 4 + gust)
        const r = (scale + tail + 0.16 * gust) * radius
        const px = x + r * Math.cos(a)
        const ps = s + r * Math.sin(a)
        // Snow banks against the low shoulder. The opposite trough
        // drops to the piste, with a raised rim just beyond the lip.
        const bank = rise * (0.76 + 4.6 * wind ** 6 + gust) - scoop * (1 - wind) ** 3
        const reach = T.MathUtils.lerp(radius, Math.min(radius, 1.15), T.MathUtils.smoothstep(scale, 0.78, 1.04))
        const lift = bank * reach
        const k = j * sides + i
        const at = (site * count + k) * 8
        points[3 * k] = rows[at] = px
        points[3 * k + 1] = rows[at + 1] = ground(px, ps) + lift
        points[3 * k + 2] = rows[at + 2] = -ps
        rows[at + 3] = 1 - 0.94 * T.MathUtils.smoothstep(lift, 0.01, 0.16)
        rows[at + 7] = ambient
      }
    }
    geometry.computeVertexNormals()
    const normals = geometry.getAttribute('normal')
    for (let k = 0; k < count; k++) {
      const at = (site * count + k) * 8
      n.fromBufferAttribute(normals, k)
      // Remove the final buried ring's slope before it meets the piste.
      if (k >= count - 2 * sides) {
        const px = rows[at],
          ps = -rows[at + 2]
        n.set(
          ground(px - 0.25, ps) - ground(px + 0.25, ps),
          0.5,
          ground(px, ps + 0.25) - ground(px, ps - 0.25),
        ).normalize()
      }
      rows[at + 4] = n.x
      rows[at + 5] = n.y
      rows[at + 6] = n.z
    }
  })
  return { geometry, sites, rows, count }
}

export function drifts(scene: T.Object3D) {
  const { geometry, sites, rows, count } = bankGeometry()
  const table = new T.DataTexture(rows, count * 2, sites.length, T.RGBAFormat, T.FloatType)
  table.needsUpdate = true
  const first = { value: 0 }
  const material = capMaterial({ table, first })
  material.addEventListener('dispose', () => table.dispose())
  const mesh = new T.Mesh(geometry, material)
  mesh.name = 'Boulder snow banks'
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  // Rendering the shadow pass is unnecessary under the solid block.
  mesh.onBeforeShadow = () => {
    geometry.instanceCount = 0
  }
  let visible = 0
  mesh.onAfterShadow = () => {
    geometry.instanceCount = visible
  }
  scene.add(mesh)
  let last = NaN
  return (s: number) => {
    const sector = Math.round(s / 12) * 12
    if (last === sector) return
    last = sector
    let start = 0
    while (start < sites.length && sites[start].s < sector - 36) start++
    let end = start
    while (end < sites.length && sites[end].s < sector + 124) end++
    first.value = start
    geometry.instanceCount = visible = end - start
  }
}
