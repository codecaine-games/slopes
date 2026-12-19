import {
  BufferAttribute, BufferGeometry, Float32BufferAttribute, IcosahedronGeometry, InstancedMesh, Int16BufferAttribute,
  Mesh, MeshDepthMaterial, MeshStandardMaterial, Object3D, Vector3, type Material, type Scene,
} from 'three'
import type { Kicker } from '../contracts'
import { ground, kickers, rampLength } from '../course'
import { grade } from '../layouts'
import { PIPE_CENTER, PIPE_LIP, pipeHeight } from '../pipe'
import { landscapeLayer } from '../lighting/sun'
import { cutFlanks, pipeCapClass, pipeShoulderClass } from '../lighting/snow'

// The snowfield itself carries the entire cut and the dye. Split the face
// to bound the error of diagonal triangles as its height changes downhill.
// Keep the half-metre columns used by the rest of the piste.
const inner = .625
const outer = 2.5
const approach = 12
const runout = 3
const clusters = 4
const perJump = 2 * clusters * 3
const pitch = -Math.atan(grade)

// The colour and shadow cuts share one approach length. Short ramps still
// need both rim columns for the full cut, long ones for the full takeoff.
function rimStart(jump: Kicker) {
  return jump.lip - Math.max(approach, Math.ceil(rampLength(jump)))
}

export function kickerColumns(row: number[], jump: Kicker, s: number) {
  if (s < rimStart(jump) || s > jump.landing + 15) return
  for (const sign of [-1, 1]) {
    const edge = jump.x + sign * jump.width / 2
    const blend = s >= jump.landing + runout
    const face = blend ? [.125, .1875, .25, .3125, .375, .4375, .5625, inner] : [.125, .3125, inner]
    for (const dx of face) row.push(edge + sign * dx)
    if (blend) for (let dx = .75; dx <= 7; dx += .25) {
      const fromCenter = jump.width / 2 + dx
      if (fromCenter % (fromCenter > 10 ? 1 : .5)) row.push(edge + sign * dx)
    }
  }
  row.sort((a, b) => a - b)
}

// Look up the actual rim vertices, including shared rows at sector joins.
function vertex(surface: BufferGeometry, x: number, s: number, count = surface.attributes.position.count) {
  const p = surface.attributes.position
  let lo = 0, hi = count
  while (lo < hi) {
    const mid = (lo + hi) >> 1
    const row = -p.getZ(mid)
    if (row < s || (row === s && p.getX(mid) < x)) lo = mid + 1
    else hi = mid
  }
  if (p.getX(lo) !== x || -p.getZ(lo) !== s) throw Error('Missing kicker rim')
  return lo
}

// Flatten and fracture the larger faces of one low-poly snow block.
// Each instance varies the aspect, tilt, heading and burial depth.
function rubble() {
  const shape = new IcosahedronGeometry(1)
  const p = shape.attributes.position
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i)
    p.setXYZ(i, x + .16 * z, Math.min(.58, y + .13 * x), z - .18 * x * y)
  }
  shape.computeVertexNormals()
  const snow = new MeshStandardMaterial({ color: 0xf2f8ff, roughness: .86 })
  snow.userData.lookKind = 'snow'
  const blocks = new InstancedMesh(shape, snow, perJump)
  blocks.name = 'Kicker debris'
  blocks.receiveShadow = true
  blocks.frustumCulled = false
  blocks.count = 0
  return blocks
}

function extendSector(surface: BufferGeometry, count: number, triangles: number) {
  const base = surface.attributes.position.count
  const index = surface.index!
  const Index = base + count > 65535 ? Uint32Array : Uint16Array
  const indices = new Index(index.count + triangles * 3)
  indices.set(index.array)
  // Extend each attribute once, preserving the cached signed bed normals.
  for (const [name, attr] of Object.entries(surface.attributes)) {
    const length = (base + count) * attr.itemSize
    const array = attr.array instanceof Int16Array ? new Int16Array(length) : new Float32Array(length)
    array.set(attr.array)
    surface.setAttribute(name, new BufferAttribute(array, attr.itemSize, attr.normalized))
  }
  surface.setIndex(new BufferAttribute(indices, 1))
  return { indices, base, offset: index.count }
}

// Batch the chipped cap into the existing snow sector after the fixture
// paint has been projected. The collision surface stays at the cut line.
function pipeTrim(surface: BufferGeometry, start: number, end: number) {
  const steps = 2 * (end - start)
  const pieces = Math.floor((end - start) / 3)
  // Share the last sector upload. The exit has four strips per shoulder.
  const exit = end === 1360
  const spans = 24
  const vertices = 2 * (3 * (steps + 1) + 5 * pieces + (exit ? 5 * (spans + 1) : 0))
  const triangles = 2 * (4 * steps + 5 * pieces + (exit ? 8 * spans : 0))
  const { indices, base, offset } = extendSector(surface, vertices, triangles)
  const { position, normal, cut, groom } = surface.attributes
  let next = base, cursor = offset
  let seed = start
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (const side of [-1, 1]) {
    const edge = PIPE_CENTER + side * PIPE_LIP
    const point = (s: number, x: number, h: number, nx: number, deck?: number) => {
      position.setXYZ(next, edge + side * x, (deck ?? pipeHeight(edge, s, 0)) + h, -s)
      normal.setXYZ(next, nx * side, Math.sqrt(.96 - nx * nx), -.2)
      groom.setX(next, deck === undefined ? side : side * (PIPE_LIP + x))
      cut.setZ(next++, deck === undefined ? pipeCapClass : pipeShoulderClass)
    }
    const face = (a: number, b: number, c: number) => {
      indices[cursor++] = a
      indices[cursor++] = side > 0 ? b : c
      indices[cursor++] = side > 0 ? c : b
    }
    // Keep the sector boundaries buried. Intermittent deep scuffs leave
    // gaps in the cap. The outboard slope spills onto the blue dye.
    for (let i = 0; i <= steps; i++) {
      const jitter = .61 * (random() - .5)
      const s = start + (i + (i && i < steps ? jitter : 0)) / 2
      const load = .5 + .31 * Math.sin(1.3 * s + side) + .19 * Math.sin(.41 * s)
      const h = !i || i === steps ? -.04 : .086 * load + .093 * random() - .039
      const overhang = Math.max(0, h) * (.34 + random() * .55)
      const a = next
      point(s, .012, -.142, -.94)
      point(s, .012 - overhang, h, -.61)
      point(s, .12 + .18 * random(), -.031, .41)
      if (i) {
        face(a - 3, a - 2, a)
        face(a, a - 2, a + 1)
        face(a - 2, a - 1, a + 1)
        face(a + 1, a - 1, a + 2)
      }
    }
    // Break the tips into short uneven ridges. Bury the underside
    // and gather pairs of chips on either side of the marker paint.
    for (let i = 0; i < pieces; i++) {
      const s = start + 6 * Math.floor(i / 2) + .38 + 1.86 * random()
      const x = .094 + .42 * random() ** 2
      const r = .052 + .106 * random() ** 2
      const a = next
      point(s - r, x - .65 * r, -.017, -.34)
      point(s - .6 * r, x + r, -.023, .48)
      point(s + 1.36 * r, x - .38 * r, -.018, -.16)
      point(s - .51 * r, x + .27 * r, (.21 + .35 * random()) * r, .08)
      point(s + .47 * r, x - .33 * r, (.29 + .32 * random()) * r, -.11)
      face(a, a + 1, a + 3)
      face(a + 1, a + 2, a + 3)
      face(a + 3, a + 2, a + 4)
      face(a + 2, a, a + 4)
      face(a, a + 3, a + 4)
    }
    if (!exit) continue
    // Read the actual deck elevation as the wall sinks back into the
    // piste. Keep even the buried edge outboard of the riding surface.
    // The plough leaves a bank that widens and rolls off at the last turn.
    for (let i = 0; i <= spans; i++) {
      const s = end + Math.round(i * 80 / spans) * .5
      const deck = position.getY(vertex(surface, edge, s, base))
      const reach = Math.min(1, i / 6, (spans - i) / (6 + side))
      const roll = reach * reach * (3 - 2 * reach)
      const width = .41 + roll * (1.1 + .24 * Math.sin(.47 * s + side))
      const h = roll * (.46 + .12 * Math.sin(.58 * s + side) + .16 * Math.sin(.23 * s)) - .045
      const a = next
      point(s, .01, -.12, -.94, deck)
      point(s, .10 * width, h * .72, -.77, deck)
      point(s, .22 * width, h, -.16, deck)
      point(s, .48 * width, h * .84, .36, deck)
      point(s, width, -.10, .48, deck)
      if (i) for (let b = a; b < a + 4; b++) {
        face(b - 5, b - 4, b)
        face(b, b - 4, b + 1)
      }
    }
  }
}

// Stamp the larger, static instances directly into the piste sector.
// Both colour and sun passes then draw the bank in the existing piste
// batch. Only the fine scatter on the outer apron needs the instance pool.
function brokenBank(surface: BufferGeometry, jump: Kicker, corners: Vector3[], faces: number[]) {
  // The first fifth of the quadratic ramp is nearly flush with the berm.
  // Start the relief on a half-metre row with a positive wall to carve.
  const start = jump.lip - Math.min(10, Math.floor(2 * .8 * rampLength(jump)) / 2)
  const last = jump.landing - 1
  const rows = (last - start) * 2 + 1
  // The old apron still seals the base. The packed cut runs from the
  // dye to the outer slope, with two blade steps and a crumbling crown.
  const pieces = 9
  const columns = 11
  const slabs = 5, chunks = 30, crumbs = 46
  const count = 2 * ((3 + columns) * rows + pieces * corners.length + (slabs + chunks) * 8 + crumbs * 4)
  const triangles = 2 * (2 * (2 + columns - 1) * (rows - 1) + pieces * faces.length / 3 + (slabs + chunks) * 12 + crumbs * 4)
  const { indices, base, offset } = extendSector(surface, count, triangles)
  let cursor = offset
  const { position, normal, cut, groom } = surface.attributes
  const block = new Object3D()
  const v = new Vector3(), n = new Vector3()
  let seed = 16381 + jump.lip
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  let next = base
  for (const side of [-1, 1]) {
    const edge = jump.x + side * jump.width / 2
    const first = next
    // Read the original sorted vertices, excluding the new unsorted tail.
    const floors = new Float64Array(rows), tops = new Float64Array(rows)
    const floorAt = (row: number, s: number) => {
      const f = 2 * (s - start) - row
      return floors[row] + Math.abs(f) * (floors[row + Math.sign(f)] - floors[row])
    }
    for (let row = 0; row < rows; row++) {
      const s = start + .5 * row
      const rim = vertex(surface, edge + side * inner, s, base)
      tops[row] = position.getY(rim - 3 * side)
      const floor = floors[row] = position.getY(rim)
      const fade = Math.min(1, row / 6, (rows - 1 - row) / 5)
      const h = (.068 + .126 * random()) * fade
      const shoulder = .94 + .13 * random()
      const toe = 1.11 + .10 * random()
      for (let k = 0; k < 3; k++) {
        const dx = k === 0 ? .609 : k === 1 ? shoulder : toe
        const y = k === 0 ? .025 : k === 1 ? h * (.61 + .3 * random()) : -.08
        position.setXYZ(next, edge + side * dx, floor + y - .045 * (1 - fade), -s)
        n.set(side * (k === 1 ? .53 : .3), 1, -grade).normalize()
        normal.setXYZ(next, n.x, n.y, n.z)
        cut.setXYZW(next, dx, s - jump.lip, -8, 0)
        groom.setX(next, side)
        if (row && k) {
          const a = next - 4
          if (side > 0) indices.set([a, a + 1, a + 3, a + 3, a + 1, next], cursor)
          else indices.set([a, a + 3, a + 1, a + 3, next, a + 1], cursor)
          cursor += 6
        }
        next++
      }
    }
    // Scatter loose pieces over the low apron.
    for (let i = 0; i < pieces; i++) {
      const t = (Math.floor(i / 3) + .5) / (pieces / 3)
      const row = Math.round(5 + t ** 1.38 * (rows - 10) + (random() - .5) * 2)
      const s = start + .5 * row + .45 * (random() - .5)
      const big = i % 3 === 0
      const size = big ? .135 + random() * .055 : .061 + random() * .078
      const dx = big ? .996 + .033 * random() : .929 + .14 * random()
      // Follow the ridge between rows, sinking the sides into the bank.
      const j = first + 3 * row + 1
      const b = j + (s > start + .5 * row ? 3 : -3)
      const tRow = 2 * Math.abs(s - start - .5 * row)
      const ridge = cut.getX(j) + tRow * (cut.getX(b) - cut.getX(j))
      const y = position.getY(j) + tRow * (position.getY(b) - position.getY(j))
      const level = y - .64 * Math.abs(dx - ridge)
      const floor = floorAt(row, s)
      block.position.set(edge + side * dx, Math.max(floor + (big ? .061 : -.018), level), -s)
      block.rotation.set(pitch + .72 * (random() - .5), Math.PI * random(), .72 * (random() - .5))
      block.scale.set(.72 * size, size * (.63 + random() * .43), size)
      block.updateMatrix()
      for (const face of faces) indices[cursor++] = next + face
      for (const corner of corners) {
        v.copy(corner).applyMatrix4(block.matrix)
        position.setXYZ(next, v.x, v.y, v.z)
        n.copy(corner).applyQuaternion(block.quaternion).normalize()
        normal.setXYZ(next, n.x, n.y, n.z)
        cut.setXYZW(next, dx, s - jump.lip, -9, 0)
        groom.setX(next, side)
        next++
      }
    }
    // Keep the physical wall behind the relief. The packed face shares
    // its exact top edge and tapers back into it at both ends. A negative
    // cut width of -6 identifies this layer, with w selecting its finish.
    const profile = next
    const put = (dx: number, y: number, s: number, finish: number) => {
      position.setXYZ(next, edge + side * dx, y, -s)
      normal.setXYZ(next, n.x, n.y, n.z)
      cut.setXYZW(next, dx, s - jump.lip, -6, finish)
      groom.setX(next, side)
      next++
    }
    for (let row = 0; row < rows; row++) {
      const s = start + row * .5
      const floor = floors[row]
      const top = tops[row]
      const rise = top - floor
      const fade = Math.min(1, row / 4, (rows - 1 - row) / 3, rise / 1.1)
      const h = (.42 + .18 * random() + .09 * Math.sin(row * .81 + side)) * fade
      const step = (depth: number, push: number) => {
        n.set(side, .15, 0).normalize()
        put(Math.min(inner - .012 * fade, .125 + .5 * depth / rise + push * fade), top - depth, s, -2)
      }
      const a = .32 * (rise - h) + (.088 * random() + .067 * Math.sin(.73 * row)) * fade
      const b = .68 * (rise - h) + (.10 * random() + .084 * Math.sin(.91 * row)) * fade
      // Roll the crown out past the blade. The nicks stay outside the
      // shared top vertex. Break the crust more often on the ramp.
      const roll = random() * (s <= jump.lip ? 1 : .64)
      const cap = .046 + .128 * roll
      step(0, 0)
      step((.012 - .066 * roll) * fade, cap)
      step((.046 + .062 * random()) * fade, cap * .69)
      step(a, .018 + .044 * random())
      step(a + .064 * fade, .036 + .145 * random())
      step(b, .012 + .054 * random())
      step(b + .08 * fade, .037 + .145 * random())
      step(rise - h, .027 * random())
      n.set(side * .72, 1, -grade).normalize()
      put(.66 + .14 * random(), floor + h, s, 0)
      put(1.04 + .22 * random(), floor + h * (.12 + .34 * random()), s, 0)
      put(1.28 + .27 * random(), floor - .09, s, 0)
      if (!row) continue
      for (let k = next - columns; k < next - 1; k++) {
        const j = k - columns
        if (side > 0) indices.set([j, j + 1, k, k, j + 1, k + 1], cursor)
        else indices.set([j, k, j + 1, k, k + 1, j + 1], cursor)
        cursor += 6
      }
    }

    // Fracture a squat prism by shearing and chipping its corners. Stamp
    // the slabs, fragments and tiny tetrahedra in the same sector draw.
    block.position.set(0, 0, 0)
    const prism = [0,2,1, 1,2,3, 4,5,6, 5,7,6, 0,4,2, 4,6,2, 1,3,5, 5,3,7,
      0,1,4, 1,5,4, 2,6,3, 3,6,7]
    const tetra = [0,1,2, 0,3,1, 1,3,2, 2,3,0]
    const points = [[-1,-.6,-.7], [.95,-.7,-.5], [0,-.5,1], [.13,1,.12]]
    for (let i = -slabs; i < chunks + crumbs; i++) {
      const slab = i < 0, crumb = i >= chunks
      const group = i < 0 ? i + slabs : Math.floor(i / 4)
      const t = slab ? .18 + group * .15 : ((group % 9) + .5) / 9
      const row = Math.round(4 + t ** 1.36 * (rows - 9) + 2 * (random() - .5))
      const j = profile + columns * row
      const s = start + row * .5 + .34 * (random() - .5)
      const floor = floorAt(row, s)
      const large = !crumb && (i % 4 === 0 || i % 8 === 5)
      const r = crumb ? .052 + .067 * random() : large ? .235 + .118 * random() : .087 + .109 * random()
      let dx = crumb ? 1.21 + .50 * random() : large ? .97 + .46 * random() : .92 + .64 * random()
      let y: number
      if (slab) {
        const depth = .30 + .43 * random()
        dx = .125 + .5 * depth + .025
        y = floor + (1 - depth) * (position.getY(j) - floor)
        block.scale.set(.092, Math.min(.19 + .14 * random(), (position.getY(j) - floor) * .14), .38 + .51 * random())
        block.rotation.set(.54 * (random() - .5), .15 * (random() - .5), side * .12)
      } else {
        block.scale.set(.76 * r, r * (.57 + .32 * random()), r)
        // Keep the whole fragment within 1.2 m of the wall at any tilt.
        dx = Math.min(dx, inner + 1.2 - block.scale.length())
        const bank = (position.getY(j + 8) - floor) * (1 - (dx - .73) / .54)
        y = floor + (crumb ? -.032 : large ? Math.max(-.015, bank + .012) : Math.max(-.044, bank - .034))
        block.rotation.set(pitch + .66 * (random() - .5), Math.PI * random(), .98 * (random() - .5))
      }
      block.updateMatrix()
      for (const face of crumb ? tetra : prism) indices[cursor++] = next + face
      for (let k = 0; k < (crumb ? 4 : 8); k++) {
        if (crumb) v.fromArray(points[k])
        else v.set(k & 1 ? 1 : -1, k & 2 ? 1 : -1, k & 4 ? 1 : -1)
        v.multiplyScalar(.67 + .33 * random())
        if (slab) {
          // Sink the lower corners and one end into the cut. A fully
          // exposed rectangle throws a hard, detached shadow in low sun.
          v.x += side * (.52 * Math.min(0, v.y) - .46 * Math.max(0, v.z))
          v.z += .36 * v.y
          v.y *= .83 + .24 * v.z
        }
        n.copy(v).applyQuaternion(block.quaternion).normalize()
        v.applyMatrix4(block.matrix)
        const x = dx + v.x * side
        put(slab ? Math.min(.613, Math.max(.13, x)) : x, y + v.y, s - v.z, slab ? -2 : -1)
      }
    }
  }
}

// The fixture batch projects each stroke onto the original piste. Retain
// those exact positions and its filtered spray texture. Vary only the
// jump trim, once the batch is installed and before the first upload.
function weatherDye(scene: Scene) {
  const dye = scene.getObjectByName('park-dye')
  if (!(dye instanceof Mesh)) return
  const { position, stroke, color } = dye.geometry.attributes
  for (let i = 0; i < stroke.count; i++) {
    // Filter the two long strokes by their span in nozzle widths. Skip
    // imprints (negative span), approach dashes and short gate marks.
    const span = stroke.getZ(i)
    if (span < 0 || (span < 20 && stroke.getW(i) < 30)) continue
    const s = -position.getZ(i)
    const jump = kickers.find(j => s >= j.lip - 12.5 && s <= j.lip + .5)
    if (!jump) continue
    const x = position.getX(i) - jump.x
    const lip = span > 20 // The only full-width stroke on this ramp.
    const u = lip ? x + jump.lip : s + Math.sign(x) * 11
    const wave = Math.sin(3.6 * u) + .56 * Math.sin(8.4 * u)
    const dust = .5 + .5 * Math.sin(5.4 * u + wave)
    const wear = lip ? Math.max(0, 1 - .34 * Math.abs(x)) : 0
    const white = .035 + .28 * dust * dust + wear * (.20 + .25 * dust)
    // The lip keeps its coral dye: the player reads the take-off line by it.
    if (lip) color.setXYZ(i, color.getX(i) + (1 - color.getX(i)) * white * .7,
      color.getY(i) + (1 - color.getY(i)) * white * .7, color.getZ(i) + (1 - color.getZ(i)) * white * .7)
    else color.setXYZ(i, white, .24 + .76 * white, .51 + .49 * white)
    // Shift the spray nozzle by centimetres and thin the centre line
    // where skis pull the surface layer off the lip.
    if (lip) stroke.setY(i, stroke.getY(i) * (1.07 + .24 * wave + .37 * wear) + .22 * wave)
    else stroke.setX(i, stroke.getX(i) * (1.28 + .23 * wave) - .24 * wave)
  }
}

export function kickerWalls(scene: Scene, snow: Material, surfaces: BufferGeometry[], stride: number) {
  // The face has geometric normals in the shader. Keep its steep gradient
  // out of the dye and the flat apron on the two shared crease columns.
  for (const [sector, surface] of surfaces.entries()) {
    // Only the approach, table and first three metres of runout have
    // crease columns. Include both copies of a shared sector boundary.
    const start = (sector - 1) * stride
    if (!kickers.some(j => rimStart(j) <= start + stride && j.landing + runout >= start)) continue
    const { cut, normal, bed, groom } = surface.attributes
    for (let i = 0; i < cut.count; i++) {
      if (cut.getZ(i) < 4.5 || cut.getZ(i) > 4.93) continue
      const dx = cut.getX(i)
      if (dx !== .125 && dx !== inner) continue
      const j = i + Math.sign(groom.getX(i)) * (dx === inner ? 1 : -1)
      for (const attr of [normal, bed]) attr.setXYZ(i, attr.getX(j), attr.getY(j), attr.getZ(j))
    }
  }
  const positions: number[] = []
  const groom: number[] = []
  const cut: number[] = []
  const bed: number[] = []
  const indices: number[] = []
  const backing: number[] = []
  const blocks = rubble()
  // Test burial and cast shadows once per distinct corner. The colour mesh
  // repeats the 12 corners across its 60 vertices for flat normals.
  const shape = blocks.geometry.attributes.position
  const corners: Vector3[] = []
  const faces: number[] = []
  for (let i = 0; i < shape.count; i++) {
    const corner = new Vector3().fromBufferAttribute(shape, i)
    const at = corners.findIndex(p => p.equals(corner))
    faces.push(at < 0 ? corners.push(corner) - 1 : at)
  }
  const block = new Object3D()
  const matrices = new Float32Array(16 * perJump * kickers.length)
  const ends = [0]
  let instances = 0
  let seed = 78439
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (const jump of kickers) for (const side of [-1, 1]) {
    const start = jump.lip - approach
    const end = jump.landing + runout
    const edge = jump.x + side * jump.width / 2
    const offset = positions.length / 3
    // The strip tucks under the last eighth of the face to seal its base.
    // A shallow trough exposes the tops of packed chunks in the toe.
    const columns = [.5, inner, 1, 1.5, 2, outer]
    const count = columns.length
    for (let s = start; s <= end; s += .5) {
      const surface = surfaces[1 + Math.floor(s / stride)]
      const rim = vertex(surface, edge + side * inner, s)
      const source = surface.attributes
      const first = positions.length / 3
      const fade = Math.min(1, (s - start) / 2, (end - s) / 2)
      // Back-face shadow maps record the exit from the snow. At the lee
      // foot the exit coincides with the receiver, leaking direct light
      // through the shadow bias. Back the buried return inside the cut.
      if (side > 0) {
        const rise = source.position.getY(rim - 3) - source.position.getY(rim)
        backing.push(3 * first, edge + .09, source.position.getY(rim) + Math.min(.85, .72 * rise))
      }
      for (const [k, dx] of columns.entries()) {
        const x = edge + side * dx
        const i = k < 2 ? rim : vertex(surface, x, s)
        const depth = k === 0 ? .01 : [0, 0, .04, .043, .036, 0][k] * fade
        positions.push(x, source.position.getY(i) - depth, -s)
        groom.push(x - jump.x, source.groom.getY(rim) + dx - inner, 0, source.groom.getW(i))
        cut.push(dx, s - jump.lip, -source.cut.getZ(rim), source.cut.getW(rim))
        if (k === count - 1) bed.push(source.bed.getX(i), source.bed.getY(i), source.bed.getZ(i), source.bed.getW(i))
        else bed.push(0, 0, 0, 0)
      }
      if (s === start) continue
      for (let k = 0; k < count - 1; k++) {
        const a = first + k - count, b = a + count
        if (side > 0) indices.push(a, a + 1, b, b, a + 1, b + 1)
        else indices.push(a + 1, a, b + 1, b + 1, a, b)
      }
    }
    // Sink each fractured piece into the trough. Its highest corner
    // stays under the physical snow even on the steepest grade.
    const corner = new Vector3()
    for (let cluster = 0; cluster < clusters; cluster++) {
      const row = Math.floor(6 + (cluster + random()) / clusters * ((end - start) * 2 - 12))
      for (let k = 0; k < 3; k++) {
        const i = offset + count * (row + Math.floor(3 * random()) - 1)
        const at = (column: number, axis: number) => positions[(i + column) * 3 + axis]
        const radius = k ? .036 + .067 * random() : .14 + .13 * random()
        const dx = 1.02 + random() ** 2 * .78
        const s = -at(1, 2) + .4 * (random() - .5)
        const x = edge + side * dx
        block.rotation.set(pitch + .27 * (random() - .5), random() * Math.PI, .32 * (random() - .5))
        block.scale.set(radius, .46 * radius, radius * (.7 + .59 * random()))
        block.updateMatrix()
        let floor = Infinity
        for (const point of corners) {
          corner.copy(point).applyMatrix4(block.matrix)
          floor = Math.min(floor, ground(x + corner.x, s - corner.z) - corner.y)
        }
        block.matrix.setPosition(x, floor - .008, -s)
        block.matrix.toArray(matrices, instances++ * 16)
      }
    }
    if (side === 1) ends.push(indices.length)
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('groom', new Float32BufferAttribute(groom, 4))
  geometry.setAttribute('cut', new Float32BufferAttribute(cut, 4))
  // Match the piste format when the lighting pass samples bank normals.
  geometry.setAttribute('bed', new Int16BufferAttribute(bed.map(x => Math.round(x * 32767)), 4, true))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  const normal = geometry.attributes.normal
  const floor = geometry.attributes.bed
  for (let i = 0; i < normal.count; i++) {
    if (floor.getY(i) === 0) floor.setXYZ(i, normal.getX(i), normal.getY(i), normal.getZ(i))
    else normal.setXYZ(i, floor.getX(i), floor.getY(i), floor.getZ(i))
  }
  const material = snow.clone()
  material.userData.groomed = false
  material.userData.lookCut = true
  material.userData.lookTerrain = true
  // Keep the same program and normals on either side of the rim.
  for (const m of [snow, material]) cutFlanks(m, inner, outer, approach, runout)
  const walls = new Mesh(geometry, material)
  walls.name = 'Kicker cuts'
  walls.receiveShadow = true

  // Batch the two silhouettes into one draw for the sun. Keep only positions
  // in this pass and reuse the same instance transforms as the colour pass.
  const depth = new BufferGeometry()
  for (const jump of kickers) brokenBank(surfaces[1 + Math.floor(jump.lip / stride)], jump, corners, faces)
  for (let start = 1050; start < 1360;) {
    const sector = 1 + Math.floor(start / stride)
    const end = Math.min(1360, sector * stride)
    pipeTrim(surfaces[sector], start, end)
    start = end
  }
  const xyz = new Float32Array(positions.length + instances * corners.length * 3)
  xyz.set(positions)
  for (let i = 0; i < backing.length; i += 3) {
    xyz[backing[i]] = backing[i + 1]
    xyz[backing[i] + 1] = backing[i + 2]
  }
  const shadowIndices = new Uint16Array(indices.length + instances * faces.length)
  let next = 0
  const shadowEnds = [0]
  const v = new Vector3()
  let cursor = positions.length / 3
  for (let j = 0; j < kickers.length; j++) {
    for (let i = ends[j]; i < ends[j + 1]; i++) shadowIndices[next++] = indices[i]
    for (let k = 0; k < perJump; k++) {
      block.matrix.fromArray(matrices, 16 * (j * perJump + k))
      for (const face of faces) shadowIndices[next++] = cursor + face
      for (const corner of corners) v.copy(corner).applyMatrix4(block.matrix).toArray(xyz, 3 * cursor++)
    }
    shadowEnds.push(next)
  }
  depth.setAttribute('position', new BufferAttribute(xyz, 3))
  depth.setIndex(new BufferAttribute(shadowIndices, 1))
  const caster = new Mesh(depth, new MeshDepthMaterial())
  caster.name = 'Kicker shadows'
  caster.castShadow = true
  caster.layers.set(landscapeLayer)
  scene.add(walls, blocks, caster)

  // Keep the visible sectors in a single range. Even the largest blocks
  // are subpixel before the next pool enters view.
  let active = -1
  let firstDraw = true
  return (s: number) => {
    if (firstDraw) {
      weatherDye(scene)
      firstDraw = false
    }
    let first = 0
    while (first < kickers.length && kickers[first].landing + runout < s - 90) first++
    let last = first
    while (last < kickers.length && kickers[last].lip - approach < s + 510) last++
    geometry.setDrawRange(ends[first], ends[last] - ends[first])
    depth.setDrawRange(shadowEnds[first], shadowEnds[last] - shadowEnds[first])
    const nearest = kickers.findIndex(jump => jump.lip >= s - 70)
    if (active === nearest) return
    active = nearest
    blocks.count = active < 0 ? 0 : perJump
    if (active < 0) return
    const start = active * perJump * 16
    blocks.instanceMatrix.array.set(matrices.subarray(start, start + perJump * 16))
    blocks.instanceMatrix.needsUpdate = true
  }
}
