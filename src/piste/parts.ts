import * as T from 'three'
import { materials, type Finish } from '../scenery/prop/materials'

export const coral = 0xff4e25
export const petrol = 0x0a3040
export const ice = 0xe6f9ff
export const alloy = 0xb7c6cb
export const dye = 0x0067b7
export type Point = [number, number, number]
export type UV = [number, number]
const up = new T.Vector3(0, 1, 0)
const block = new T.BoxGeometry()
const tubes = new Map<number, T.CylinderGeometry>()
const tint = new T.Color()
const world = ([x, y, s]: Point) => new T.Vector3(x, y, -s)

// Repeatable across reloads, including negative stations.
export function variation(x: number, s: number) {
  const hash = Math.sin(43.91 * x + 31.17 * s) * 43758.5453
  return hash - Math.floor(hash)
}

/** One contiguous index range per sector and finish. Dimensions and UVs are
 * in metres, except for the net's explicit number of cord repeats. */
export class Layer {
  // One rotation and translation for all the sleeves on a support.
  private cos = 1
  private sin = 0
  private offset = 0

  weather(seed: number) {
    const angle = 1.1 * (seed - 0.5)
    this.cos = Math.cos(angle)
    this.sin = Math.sin(angle)
    this.offset = seed
  }

  private readonly decks: { at: number; half: number; end: number }[] = []
  constructor(private readonly kind: Finish = 'paint') {}

  private positions: number[] = []
  private colors: number[] = []
  private normals: number[] = []
  private uv: number[] = []
  private strokes: number[] = []
  private indices: number[] = []
  readonly ends: { start: number; end: number }[] = []

  private vertex(point: T.Vector3, normal: T.Vector3, u: number, v: number) {
    this.positions.push(point.x, point.y, point.z)
    this.normals.push(normal.x, normal.y, normal.z)
    this.uv.push(u, v)
    this.colors.push(tint.r, tint.g, tint.b)
  }

  quad(
    color: number,
    a: Point,
    b: Point,
    c: Point,
    d: Point,
    uv?: [UV, UV, UV, UV],
    sides?: [T.Vector3, T.Vector3, T.Vector3?, T.Vector3?],
    deckHalf = 0,
    deckEnd = 0,
    light?: [number, number, number, number],
  ) {
    const i = this.positions.length / 3
    if (deckHalf) this.decks.push({ at: i, half: deckHalf, end: deckEnd })
    const p = world(a),
      q = world(b),
      r = world(c),
      t = world(d)
    const u = q.clone().sub(p).normalize()
    const normal = new T.Vector3().crossVectors(u, t.clone().sub(p)).normalize()
    // Project trapezoids and triangular caps in their own plane. A square
    // UV layout would stretch the material near the narrow end.
    if (!uv) {
      const v = new T.Vector3().crossVectors(normal, u)
      const project = (position: T.Vector3): UV => {
        const local = position.clone().sub(p)
        return [local.dot(u), local.dot(v)]
      }
      uv = [[0, 0], project(q), project(r), project(t)]
    }
    const [A, B, C, D] = uv
    tint.setHex(color)
    this.vertex(p, sides?.[0] ?? normal, ...A)
    this.vertex(q, sides?.[1] ?? normal, ...B)
    this.vertex(r, sides?.[2] ?? sides?.[1] ?? normal, ...C)
    this.vertex(t, sides?.[3] ?? sides?.[0] ?? normal, ...D)
    if (light) {
      for (let j = 0; j < 12; j++) this.colors[i * 3 + j] *= light[Math.floor(j / 3)]
    }
    this.indices.push(i, i + 1, i + 2)
    if (c !== d) this.indices.push(i, i + 2, i + 3)
  }

  // Snow uses shared vertices. Project the grain from above, with enough
  // density for the steep sides of the small caps. Coordinates run down -Z.
  private snowPoint(x: number, y: number, s: number, nx: number, ns: number, ny = 1, light = 1) {
    const k = 1 / Math.sqrt(ny * ny + nx * nx + ns * ns)
    this.positions.push(x, y, -s)
    this.normals.push(nx * k, ny * k, -ns * k)
    this.colors.push(light, light, light)
    this.uv.push(6 * x, -6 * s)
  }

  // The shoulder rolls past the support and curls back through its
  // wall. Keep a continuous radius even where wind has scoured the top.
  cap([x, y, s]: Point, radius: number, height: number, count = 12, load = variation(x + y, s)) {
    const h = height * (0.61 + 0.62 * load)
    const lean = radius * (0.31 * load - 0.1)
    const first = this.positions.length / 3
    const rings = count >= 9 ? 5 : 4
    let drip: Point | undefined
    this.snowPoint(x + lean, y + h, s, -lean / radius, 0)
    for (let i = 0; i < count; i++) {
      const a = (i * 2 * Math.PI) / count
      const u = Math.cos(a), v = Math.sin(a)
      const ripple = Math.sin(3 * a + load * 14) * 0.055 + 0.04 * Math.cos(2 * a - s)
      const r = radius * (1 + ripple)
      const depth = h * (0.22 + ripple + 0.11 * v)
      const slope = h / r
      if (rings === 5) {
        this.snowPoint(x + 0.56 * lean + u * r * 0.54, y + h * (0.855 + ripple), s + v * r * 0.54,
          u * slope * 0.55, v * slope * 0.55)
        this.snowPoint(x + u * r * 0.88, y + h * (0.51 + ripple), s + v * r * 0.88, u * slope, v * slope, 0.72)
      } else {
        this.snowPoint(x + 0.39 * lean + u * r * 0.76, y + h * (0.73 + ripple), s + v * r * 0.76,
          u * slope * 0.89, v * slope * 0.89)
      }
      this.snowPoint(x + u * r, y + h * (0.15 + ripple), s + v * r, u, v, 0.05)
      this.snowPoint(x + u * r * 0.89, y - depth * 0.56, s + v * r * 0.89, u, v, -1.2, 0.77)
      this.snowPoint(x + u * radius * 0.43, y - depth, s + v * radius * 0.43, u, v, -2.7, 0.49)
      const j = first + 1 + i * rings, k = first + 1 + ((i + 1) % count) * rings
      this.indices.push(first, j, k)
      for (let row = 0; row < rings - 1; row++) {
        const left = j + row, right = k + row
        this.indices.push(left, left + 1, right, right, left + 1, right + 1)
      }
      if (load > 0.77 && i === Math.round(count * 0.375)) {
        drip = [x + u * r * 0.88, y + h * 0.21, s + v * r * 0.88]
      }
    }
    if (drip) this.tube(0xc2dfef, drip, [drip[0], y - 0.82 * h, drip[2]], 0.16 * radius, 5, 0.1)
  }

  mound([x, y, s]: Point, radius: number, height: number, grade = 0, count = 10) {
    const first = this.positions.length / 3
    const steep = height / radius
    const wind = variation(x, s) - 0.35
    this.snowPoint(x + wind * 0.45 * radius, y + height, s, 0, -grade)
    for (let i = 0; i < count; i++) {
      const angle = (2 * Math.PI * i) / count
      const u = Math.cos(angle),
        v = Math.sin(angle)
      const r = radius * (1 + 0.074 * Math.sin(3 * angle + s + x))
      const h = height * (0.47 + 0.09 * Math.cos(2 * angle + x) + wind * u * 0.2)
      this.snowPoint(
        x + u * r * 0.7,
        y + h + v * r * 0.7 * grade,
        s + v * r * 0.7,
        u * steep * 1.49,
        v * steep * 1.49 - grade,
      )
      this.snowPoint(
        x + u * r,
        y - 0.16 * height + v * r * grade,
        s + v * r,
        u * steep * 0.2,
        v * steep * 0.2 - grade,
      )
      const a = first + 1 + i * 2,
        b = first + 1 + ((i + 1) % count) * 2
      this.indices.push(first, a, b, a, a + 1, b, b, a + 1, b + 1)
    }
  }

  // A wind-loaded crest along a tube, or a low bank along a net. Pin
  // consecutive bank ends to the same transverse profile at each post.
  ridge(a: Point, b: Point, radius: number, height: number, steps: number, bank = false) {
    const dx = b[0] - a[0],
      ds = b[2] - a[2],
      dy = b[1] - a[1]
    const length = Math.hypot(dx, ds)
    const u = dx / length,
      v = ds / length,
      grade = dy / length
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = a[0] + t * dx,
        y = a[1] + t * dy,
        s = a[2] + t * ds
      const wave = Math.sin(x * 8.2 + s * 7.3) + 0.55 * Math.cos(x * 16 - s * 4.1)
      const end = i === 0 || i === steps
      // Exposed tape between wind-packed clumps. Keep the bank continuous.
      const crust = bank ? 1 : Math.max(0.18, 0.88 + 0.32 * Math.sin(18.7 * x - 9.4 * s + y) + 0.23 * wave)
      const r = radius * (1 + 0.12 * wave) * (end && !bank ? 0.65 : 1) * Math.sqrt(crust)
      const h = height * crust * (1 + 0.17 * wave) * (end ? (bank ? 1.32 : 0.33) : 1)
      const first = this.positions.length / 3
      const n = bank ? 4 : 6
      for (let j = 0; j < n; j++) {
        const sign = j < n / 2 ? -1 : 1
        const edge = j === 0 || j === n - 1
        const rim = !bank && (j === 1 || j === 4)
        // A broad crown catches the low sun above the rolled edge.
        const shoulder = bank ? sign * 0.43 + wave * 0.12 : sign * 0.56 + wave * 0.08
        const crown = bank ? 0.91 + sign * wave * 0.085 : 0.94 + sign * wave * 0.04
        const w = r * (edge ? sign * (bank ? 1 : 0.09) : rim ? sign : shoulder)
        const rise = edge ? -0.36 * height * crust : rim ? h * 0.29 : h * crown
        const slope = sign * (edge ? (bank ? 0.07 : 0.65) : rim ? 1 : (bank ? 0.56 : 0.18) * h / r)
        const ny = edge && !bank ? -1 : rim ? 0.13 : 1
        this.snowPoint(x - w * v, y + rise, s + w * u, -u * grade * ny - v * slope,
          -v * grade * ny + u * slope, ny, edge && !bank ? 0.53 : 1)
        if (i && j) {
          const k = first + j
          this.indices.push(k - n - 1, k - 1, k, k - n - 1, k, k - n)
        }
      }
    }
  }

  patch(color: number, n: number, point: (i: number, j: number) => Point, columns = n,
    ramp?: { x: number; start: number; crest: number; slot: { left: number; right: number; row: number } | undefined },
    faceUv?: (i: number, j: number) => UV) {
    const first = this.positions.length / 3
    tint.setHex(color)
    const grid = Array.from({ length: columns + 3 }, (_, i) =>
      Array.from({ length: n + 3 }, (_, j) => world(point(i - 1, j - 1))),
    )
    const dx = new T.Vector3(),
      ds = new T.Vector3()
    for (let i = 0; i <= columns; i++)
      for (let j = 0; j <= n; j++) {
        const p = grid[i + 1][j + 1]
        dx.subVectors(grid[i + 2][j + 1], grid[i][j + 1])
        ds.subVectors(grid[i + 1][j + 2], grid[i + 1][j])
        const normal = dx.cross(ds).normalize()
        if (ramp) {
          // Park snow uses a separate UV tile on ride-ons. The depth pass
          // excludes this tile only, so small caps still cast on the piste.
          const x = p.x - ramp.x
          const shoulder = Math.abs(x) - ramp.crest
          const u = shoulder > 0 ? Math.sign(x) * (1 + shoulder) : x / ramp.crest
          this.vertex(p, normal, u, 1024 - p.z - ramp.start)
        } else if (faceUv) this.vertex(p, normal, ...faceUv(i, j))
        else this.vertex(p, normal, p.x * 1.6, p.z * 1.6)
        // The deck captures the centre of the crest. Leave space underneath
        // it for the stand. The miss slopes outside this slot stay intact.
        const slot = ramp?.slot
        if (slot && j >= slot.row && i >= slot.left && i < slot.right) continue
        if (i < columns && j < n) {
          const k = first + i * (n + 1) + j,
            next = k + n + 1
          this.indices.push(k, next, k + 1, k + 1, next, next + 1)
        }
      }
  }

  beam(
    color: number,
    a: Point,
    b: Point,
    width: number,
    depth = width,
    round = false,
    segments = 10,
    top = 1,
    open = false,
  ) {
    const p = world(a),
      delta = world(b).sub(p)
    const length = delta.length()
    const rotation = new T.Quaternion().setFromUnitVectors(up, delta.normalize())
    const matrix = new T.Matrix4().compose(
      p.addScaledVector(delta, length * 0.5),
      rotation,
      new T.Vector3(width, length, depth),
    )
    const key = open ? -segments : segments
    if (round && !tubes.has(key)) tubes.set(key, new T.CylinderGeometry(0.5, 0.5, 1, segments, 1, open))
    const geometry = round ? tubes.get(key)! : block
    const { position, normal, uv } = geometry.attributes
    const start = this.positions.length / 3
    tint.setHex(color)
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i)
      delta.fromBufferAttribute(normal, i)
      const radial = round && !delta.y
      const w = radial ? Math.PI * Math.max(width, depth) : delta.x ? depth : width
      const h = delta.y ? depth : length
      if (top !== 1) {
        if (p.y > 0) {
          p.x *= top
          p.z *= top
        }
        if (radial) delta.y = ((1 - top) * width * 0.5) / length
      }
      const u = uv.getX(i) * w, v = uv.getY(i) * h
      this.vertex(
        p.applyMatrix4(matrix),
        delta.applyQuaternion(rotation).normalize(),
        this.cos * u - this.sin * v + this.offset,
        this.sin * u + this.cos * v + 2.7 * this.offset,
      )
    }
    for (const i of geometry.index!.array) this.indices.push(start + i)
  }

  tube(color: number, a: Point, b: Point, diameter: number, segments = 10, top = 1) {
    this.beam(color, a, b, diameter, diameter, true, segments, top)
  }

  // Both ends meet other hardware or run into the snow.
  sleeve(color: number, a: Point, b: Point, diameter: number, segments = 10) {
    this.beam(color, a, b, diameter, diameter, true, segments, 1, true)
  }

  // Reuse the exact piste vertices and normals. Stroke coordinates can go
  // outside [-1,1] on each triangle. The fragment shader feathers the edge.
  mark(surface: T.BufferGeometry, first: number, stroke: ProjectedStroke) {
    const { position, normal } = surface.attributes
    const { color, x1, x2, s1, s2, shift } = stroke
    tint.setHex(color)
    for (let j = first; j < first + 3; j++) {
      const i = surface.index!.getX(j)
      const cached = stroke.vertices.get(i)
      if (cached !== undefined) {
        this.indices.push(cached)
        continue
      }
      const x = position.getX(i), z = position.getZ(i)
      const v = (-z - s1) / (s2 - s1)
      this.strokes.push(
        ((x - x1 - shift * v) * 2) / (x2 - x1) - 1,
        2 * v - 1,
        stroke.relief ? -stroke.relief : Math.max(1, (x2 - x1) / 0.31),
        stroke.relief ? (s2 - s1) * (stroke.mirror ? -1 : 1) : Math.max(1, (s2 - s1) / 0.31),
      )
      const index = this.positions.length / 3
      stroke.vertices.set(i, index)
      this.indices.push(index)
      this.positions.push(x, position.getY(i), z)
      this.normals.push(normal.getX(i), normal.getY(i), normal.getZ(i))
      this.colors.push(tint.r, tint.g, tint.b)
      this.uv.push(x, z)
    }
  }

  close(start: number) {
    this.ends.push({ start, end: this.indices.length })
  }

  build() {
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', new T.Float32BufferAttribute(this.positions, 3))
    geo.setAttribute('normal', new T.Float32BufferAttribute(this.normals, 3))
    geo.setAttribute('color', new T.Float32BufferAttribute(this.colors, 3))
    geo.setAttribute('uv', new T.Float32BufferAttribute(this.uv, 2))
    if (this.kind === 'metal' || this.kind === 'plastic') {
      const decks = new Float32Array((this.positions.length / 3) * 2)
      for (const { at, half, end } of this.decks) {
        for (let i = at; i < at + 4; i++) {
          decks[i * 2] = half
          decks[i * 2 + 1] = end + this.positions[i * 3 + 2]
        }
      }
      geo.setAttribute('deck', new T.BufferAttribute(decks, 2))
    }
    if (this.strokes.length) geo.setAttribute('stroke', new T.Float32BufferAttribute(this.strokes, 4))
    geo.setIndex(this.indices)
    geo.computeBoundingSphere()
    return geo
  }
}

type Stroke = {
  relief?: number
  mirror?: boolean
  color: number
  x1: number
  x2: number
  s1: number
  s2: number
  shift: number
}

// One cache per stroke and sector. Adjacent triangles can share a vertex
// within a stamp, but overlapping marks need distinct texture coordinates.
type ProjectedStroke = Stroke & { vertices: Map<number, number>; left: number; right: number }

export class Parts extends Layer {
  readonly layers = new Map<Finish, Layer>([['paint', this]])
  private marks: Stroke[] = []

  layer(kind: Finish) {
    if (!this.layers.has(kind)) this.layers.set(kind, new Layer(kind))
    return this.layers.get(kind)!
  }

  paint(color: number, x1: number, x2: number, s1: number, s2: number, shift = 0) {
    this.marks.push({ color, x1, x2, s1, s2, shift })
  }

  // Half-metre strips in impressions.webp, projected on the original piste.
  // The sign mirrors a shovel blade so its berm faces the feature.
  imprint(kind: 'boots' | 'shovel' | 'plants' | 'skis' | 'rake', x: number, s: number, length: number,
    shift = 0, width = 0.5) {
    const relief = { boots: 1, shovel: 2, plants: 3, skis: 4, rake: 5 }[kind]
    const half = Math.abs(width) / 2
    this.marks.push({ relief, mirror: width < 0, color: 0xffffff, x1: x - half, x2: x + half,
      s1: s, s2: s + length, shift })
  }

  project(surface: T.BufferGeometry, start: number) {
    // Include triangles from both sectors for strokes that cross a seam.
    const marks = this.marks
      .filter((m) => m.s2 >= start && m.s1 <= start + 100)
      .map((m) => ({ ...m, vertices: new Map<number, number>(), left: m.x1, right: m.x2 }))
    if (!marks.length) return
    const p = surface.attributes.position,
      indices = surface.index!.array
    const layer = this.layer('dye')
    // A piste row shares its distance interval across the slope. Cull
    // stamps once per row before checking the triangle's lateral extent.
    let from = Infinity,
      to = -Infinity,
      row = marks
    for (let i = 0; i < indices.length; i += 3) {
      const a = indices[i],
        b = indices[i + 1],
        c = indices[i + 2]
      const lo = -Math.max(p.getZ(a), p.getZ(b), p.getZ(c))
      const hi = -Math.min(p.getZ(a), p.getZ(b), p.getZ(c))
      if (lo !== from || hi !== to) {
        from = lo
        to = hi
        row = marks.filter((m) => hi >= m.s1 && lo <= m.s2)
        for (const m of row) {
          const slope = m.shift / (m.s2 - m.s1)
          const near = (lo - m.s1) * slope, far = (hi - m.s1) * slope
          m.left = m.x1 + Math.min(near, far)
          m.right = m.x2 + Math.max(near, far)
        }
      }
      if (!row.length) continue
      const left = Math.min(p.getX(a), p.getX(b), p.getX(c))
      const right = Math.max(p.getX(a), p.getX(b), p.getX(c))
      for (const m of row) {
        if (left > m.right || right < m.left) continue
        layer.mark(surface, i, m)
      }
    }
  }

  sector(start: number) {
    for (const layer of this.layers.values()) layer.close(start)
  }

  install(scene: T.Scene, stride: number, ahead: number, behind = 90) {
    const batches = Array.from(this.layers, ([key, layer]) => {
      const mesh = new T.Mesh(layer.build(), materials[key])
      mesh.name = 'park-' + key
      mesh.castShadow = key !== 'dye'
      mesh.receiveShadow = true
      if (key === 'dye') mesh.renderOrder = -1
      scene.add(mesh)
      return { mesh, ends: layer.ends }
    })
    return windowSectors(batches, stride, ahead, behind)
  }
}

// Adjacent sectors share a draw. Only the index limits change on replay seeks.
function windowSectors(batches: { mesh: T.Mesh; ends: Layer['ends'] }[], stride: number, ahead: number, behind: number) {
  return (s: number) => {
    for (const { mesh, ends } of batches) {
      let first = 0,
        last = 0
      for (const sector of ends) {
        if (sector.start >= s + ahead) break
        last = sector.end
        if (sector.start + stride <= s - behind) first = last
      }
      mesh.visible = last > first
      mesh.geometry.setDrawRange(first, last - first)
    }
  }
}
