import * as T from 'three'
import type { Obstacle } from '../../contracts'
import { fitBlock } from './blocks'

type Detail = 'near' | 'far' | 'distant'

interface Section {
  s: number
  first: number
  end: number
  detail: Detail | 'cliff' | 'scree' | 'shell'
  bounds: T.Sphere
}

// Each material has one static vertex buffer. Select contiguous index runs
// from 12 m sectors. Shadows reuse the low detail shells.
export class RockBatch {
  private xyz: number[] = []
  private uv: number[] = []
  indices: number[] = []
  private parts: Section[] = []
  private vertexStart = 0

  vertex(x: number, y: number, z: number, ao: number, height: number) {
    this.xyz.push(x, y, z)
    this.uv.push(ao, height)
    return this.xyz.length / 3 - 1
  }

  end(s: number, detail: Section['detail']) {
    const box = new T.Box3()
    const point = new T.Vector3()
    for (let i = this.vertexStart; i < this.xyz.length; i += 3) {
      box.expandByPoint(point.fromArray(this.xyz, i))
    }
    this.vertexStart = this.xyz.length
    const bounds = box.getBoundingSphere(new T.Sphere())
    this.parts.push({ s, first: this.parts.at(-1)?.end ?? 0, end: this.indices.length, detail, bounds })
  }

  // Write each transformed template straight into its final buffer.
  private templates: {
    geo: T.BufferGeometry
    site: Obstacle
    y: number
    c: number
    d: number
    detail: Detail
  }[] = []

  place(geo: T.BufferGeometry, site: Obstacle, y: number, c: number, d: number, detail: Detail) {
    this.templates.push({ geo, site, y, c, d, detail })
  }

  install(scene: T.Scene, material: T.Material) {
    const g = new T.BufferGeometry()
    let vertices = this.xyz.length / 3
    let count = this.indices.length
    for (const { geo } of this.templates) {
      vertices += geo.getAttribute('position').count
      count += geo.index!.count
    }
    const xyz = new Float32Array(vertices * 3)
    const uv = new Float32Array(vertices * 2)
    const source = new Uint32Array(count)
    xyz.set(this.xyz)
    uv.set(this.uv)
    source.set(this.indices)
    let first = this.xyz.length / 3
    let end = this.indices.length
    for (const { geo, site, y, c, d, detail } of this.templates) {
      const { x, s, radius, height } = site
      const size = fitBlock(geo, site, y, c, d, xyz, uv, first)
      const start = end
      const index = geo.index!.array
      for (let k = 0; k < index.length; k++) source[end++] = first + index[k]
      const bounds = new T.Sphere(new T.Vector3(x, y, -s), Math.hypot(radius, height))
      this.parts.push({ s, first: start, end, detail, bounds })
      first += size
    }
    g.setAttribute('position', new T.BufferAttribute(xyz, 3))
    g.setIndex(new T.BufferAttribute(source, 1))
    g.computeVertexNormals()
    g.setAttribute('uv', new T.BufferAttribute(uv, 2))
    const active = new T.BufferAttribute(new Uint32Array(250_000 * 3), 1).setUsage(T.DynamicDrawUsage)
    g.setIndex(active)
    const mesh = new T.Mesh(g, material)
    mesh.receiveShadow = mesh.castShadow = true
    scene.add(mesh)
    const parts = this.parts
    const views = new Map<Section, Uint32Array>()
    for (const p of parts) views.set(p, source.subarray(p.first, p.end))
    const candidates: Section[] = []
    const frustum = new T.Frustum()
    const projection = new T.Matrix4()
    const shown: Section[] = []
    let center = NaN,
      visible = 0,
      shadowStart = 0,
      shadow = 0
    // Keep the complete caster list after the visible indices. Only
    // rewrite the visible suffix when a section enters or leaves view.
    mesh.onBeforeRender = (_renderer, _scene, camera) => {
      projection.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
      frustum.setFromProjectionMatrix(projection)
      let count = 0
      let cursor = 0
      let changed = -1
      for (const p of candidates) {
        if (!frustum.intersectsSphere(p.bounds)) continue
        if (changed < 0 && shown[count] !== p) changed = cursor
        if (changed >= 0) active.array.set(views.get(p)!, cursor)
        cursor += p.end - p.first
        shown[count++] = p
      }
      shown.length = count
      visible = cursor
      g.setDrawRange(0, visible)
      if (changed >= 0) {
        active.addUpdateRange(changed, cursor - changed)
        active.needsUpdate = true
      }
    }
    mesh.onBeforeShadow = () => g.setDrawRange(shadowStart, shadow)
    mesh.onAfterShadow = () => g.setDrawRange(0, visible)
    const update = (s: number) => {
      const next = Math.round(s / 12) * 12
      if (center === next) return
      center = next
      candidates.length = 0
      shown.length = 0
      let cursor = 0
      const append = (p: Section) => {
        candidates.push(p)
        shown.push(p)
        active.array.set(views.get(p)!, cursor)
        cursor += p.end - p.first
      }
      for (const p of parts) {
        const d = p.s - center
        if (d < -84 || d > 396) continue
        // Beyond 210 m use the silhouette without individual lips.
        // The shadow cameras always draw this shell.
        if (p.detail === 'distant') append(p)
        else if (p.detail === 'scree') {
          if (d <= 144) append(p)
        } else if (p.detail === 'cliff' || p.detail === 'shell') {
          if ((p.detail === 'cliff') === (d <= 210)) append(p)
        } else {
          if ((p.detail === 'near') === (d >= -26 && d <= 40)) append(p)
        }
      }
      shadowStart = visible = cursor
      for (const p of parts) {
        const caster = p.detail === 'far' || p.detail === 'distant' || p.detail === 'shell'
        if (caster && p.s >= center - 70 && p.s <= center + 270) {
          active.array.set(views.get(p)!, cursor)
          cursor += p.end - p.first
        }
      }
      shadow = cursor - shadowStart
      g.setDrawRange(0, visible)
      active.clearUpdateRanges()
      active.addUpdateRange(0, cursor)
      active.needsUpdate = true
    }
    return { mesh, update }
  }
}
