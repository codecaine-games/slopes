import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { materials, wireRadius } from '../scenery/prop/materials'
import {
  BufferGeometry, DynamicDrawUsage, Float32BufferAttribute, Group, InstancedMesh,
  Matrix4, Mesh, type Scene, Vector3,
} from 'three'
import { ground, obstacles } from '../course'
import { alloy, coral, ice, Parts, petrol, type Point } from './parts'

const towers = obstacles.filter((o) => o.id.startsWith('lift-'))
const steel = 0x29414a
const cable = 0x162637
const spacing = 36
const tracks = [-2.8, 2.8]
const slope = (towers[1].s - towers[0].s) / (towers[1].x - towers[0].x)
const [left, right] = towers
const station = (x: number) => left.s + (x - left.x) * slope
const top = (o: typeof left) => ground(o.x, o.s) + o.height
const rise = top(right) - top(left)
const width = right.x - left.x
const span = Math.hypot(width, right.s - left.s)
// Catenary scale = horizontal tension / weight per metre. Keep the 2.5 m
// sag and solve for the low point with the two unequal support heights.
const scale = (span * span) / (8 * 2.5)
const low = span / 2 - scale * Math.asinh(rise / (2 * scale * Math.sinh(span / (2 * scale))))
const y0 = top(left)
const datum = y0 - scale * Math.cosh(low / scale)
const elevation = (x: number) => {
  const t = (x - left.x) / width
  if (t < 0 || t > 1) return y0 + rise * t + Math.max(-t, t - 1) * 29
  return datum + scale * Math.cosh((t * span - low) / scale)
}

// Shared rings leave no cracks at joins. The long straight returns need
// fewer rings than the hanging span. UVs run continuously in metres.
function haulRopes() {
  const positions: number[] = [], normals: number[] = [], axes: number[] = []
  const uv: number[] = [], indices: number[] = []
  const sides = 8
  const across = new Vector3(slope, 0, 1).normalize()
  for (const offset of tracks) {
    let previous: Vector3 | undefined
    let distance = 0
    // Sixteen sections per return and one per metre between supports.
    for (let step = -16; step <= width + 16; step++) {
      const x = step < 0 ? left.x + step * 18 : step > width ? right.x + (step - width) * 17.5 : left.x + step
      const point = new Vector3(x, elevation(x), -station(x) - offset)
      if (previous) distance += previous.distanceTo(point)
      const tangent = new Vector3(1, elevation(x + 0.5) - elevation(x - 0.5), -slope).normalize()
      const up = new Vector3().crossVectors(across, tangent)
      for (let j = 0; j <= sides; j++) {
        const angle = (2 * Math.PI * j) / sides
        const n = up.clone().multiplyScalar(Math.cos(angle)).addScaledVector(across, Math.sin(angle))
        const i = positions.length / 3
        positions.push(...point.clone().addScaledVector(n, wireRadius).toArray())
        normals.push(...n.toArray())
        axes.push(...tangent.toArray())
        uv.push(wireRadius * angle, distance)
        if (previous && j < sides) {
          const k = i - sides - 1
          indices.push(k, k + 1, i, i, k + 1, i + 1)
        }
      }
      previous = point
    }
  }
  const geometry = new BufferGeometry()
  geometry.setAttribute('position', new Float32BufferAttribute(positions, 3))
  geometry.setAttribute('normal', new Float32BufferAttribute(normals, 3))
  geometry.setAttribute('wireAxis', new Float32BufferAttribute(axes, 3))
  geometry.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geometry.setIndex(indices)
  return geometry
}

function line() {
  const parts = new Parts(),
    metal = parts.layer('metal')
  for (const { x, s } of towers) {
    const y = ground(x, s),
      top = elevation(x)
    const pt = (v: number): Point => [x, v, s]
    const snow = parts.layer('snow')
    snow.mound(pt(y), 1.67, 0.67, (ground(x, s + 1) - ground(x, s - 1)) / 2, 16)
    snow.mound(pt(y + 0.55), 0.82, 0.25, 0, 16)
    snow.ridge([x, top - 0.585, s - 2.87], [x, top - 0.585, s + 2.87], 0.288, 0.211, 17)
    metal.tube(alloy, pt(y - 0.7), pt(top - 0.42), 1.16, 24, 0.59)
    parts.beam(steel, pt(y - 0.9), pt(y + 0.46), 1.63, 1.63)
    metal.tube(0x768791, pt(y + 0.46), pt(y + 0.55), 1.42, 20)
    for (let j = 0; j < 10; j++) {
      const a = (j * Math.PI) / 5,
        X = x + 0.635 * Math.cos(a),
        S = s + 0.635 * Math.sin(a)
      metal.tube(alloy, [X, y + 0.55, S], [X, y + 0.64, S], 0.073, 6)
    }
    parts.tube(coral, pt(y + 0.66), pt(y + 1.92), 1.21, 18)
    for (const v of [y + 2, y + 7, y + 12]) metal.tube(steel, pt(v), pt(v + 0.085), 1.27 - (v - y) * 0.031, 18)
    parts.beam(steel, [x, top - 0.84, s - 2.87], [x, top - 0.84, s + 2.87], 0.49)
    for (const d of [-1, 1]) {
      const rail = (v: number, offset: number): Point => [x + d * 0.84, top + v, s + offset]
      for (const v of [0.091, 0.561]) snow.ridge(rail(v, -2.37), rail(v, 2.37), 0.043, 0.052, 12)
      metal.beam(alloy, [x + d * 0.26, y + 1.4, s - 0.71], [x + d * 0.26, top - 0.25, s - 0.71], 0.062)
      metal.beam(alloy, [x + d * 0.51, top - 0.53, s - 2.42], [x + d * 0.51, top - 0.53, s + 2.42], 0.74, 0.088)
      for (const v of [top + 0.07, top + 0.54])
        metal.tube(alloy, [x + d * 0.84, v, s - 2.37], [x + d * 0.84, v, s + 2.37], 0.052, 6)
      for (let k = -2; k <= 2; k++) {
        const X = x + d * 0.84,
          S = s + k * 1.18
        metal.tube(alloy, [X, top - 0.54, S], [X, top + 0.56, S], 0.054, 6)
      }
    }
    for (let v = y + 2; v < top - 1; v += 2.25) {
      for (const d of [-1, 1])
        metal.beam(steel, [x + d * 0.26, v, s - 0.71], [x + d * 0.26, v, s - 0.17], 0.053)
    }
    for (let v = y + 1.5; v < top - 0.25; v += 0.32)
      metal.sleeve(alloy, [x - 0.26, v, s - 0.71], [x + 0.26, v, s - 0.71], 0.035, 6)
    for (const off of tracks) {
      parts.tube(steel, pt(top - 3.17), [x, top - 0.78, s + off], 0.206)
      metal.beam(alloy, [x, top - 0.62, s + off], [x, top - 0.27, s + off], 0.24)
      const axle = (X: number): Point => [X, elevation(X) - 0.34, station(X) + off]
      for (const d of [-1, 1]) parts.beam(petrol, axle(x), axle(x + 1.91 * d), 0.195)
      for (let j = -3; j <= 3; j++) {
        const X = x + j * 0.56,
          Y = elevation(X) - 0.25,
          S = station(X) + off
        const p = (d: number): Point => [X - d * slope, Y, S + d]
        parts.tube(cable, p(-0.089), p(0.089), 0.453, 14)
        for (const d of [-1, 1]) {
          metal.tube(alloy, p(0.089 * d), p(0.11 * d), 0.382, 12)
          parts.tube(steel, p(0.11 * d), p(0.155 * d), 0.168, 8)
        }
      }
    }
  }
  return parts
}
function cabin() {
  const parts = new Parts()
  const corners = [
    [-0.9, -1],
    [0.9, -1],
    [1.26, -0.65],
    [1.26, 0.65],
    [0.9, 1],
    [-0.9, 1],
    [-1.26, 0.65],
    [-1.26, -0.65],
  ]
  const glass = parts.layer('glass')
  const point = (i: number, y: number, size: number): [number, number, number] => [
    corners[i % 8][0] * size,
    y,
    corners[i % 8][1] * size,
  ]
  for (let i = 0; i < 8; i++) {
    const panel = (tint: number, y: number, w: number, Y: number, W: number, layer = parts.layer('paint')) =>
      layer.quad(tint, point(i, y, w), point(i + 1, y, w), point(i + 1, Y, W), point(i, Y, W))
    panel(steel, -3.76, 0.8, -3.57, 0.92)
    panel(coral, -3.57, 0.92, -2.95, 1)
    panel(ice, -2.95, 1, -2.89, 1)
    panel(0x537486, -2.89, 1, -1.86, 0.97, glass)
    panel(0x86a3b7, -1.86, 0.97, -1.63, 0.95, glass)
    panel(steel, -1.63, 0.95, -1.51, 0.97)
    panel(ice, -1.51, 0.97, -1.39, 0.86)
    const mid: Point = [0, -3.76, 0]
    parts.quad(steel, point(i, -3.76, 0.8), point(i + 1, -3.76, 0.8), mid, mid)
    const roof: Point = [0, -1.38, 0]
    parts.quad(ice, point(i, -1.39, 0.86), point(i + 1, -1.39, 0.86), roof, roof)
    parts.beam(cable, point(i, -2.89, 1), point(i, -1.63, 0.95), 0.069)
    parts.beam(cable, point(i, -2.87, 1), point(i + 1, -2.87, 1), 0.047)
    parts.beam(cable, point(i, -1.66, 0.95), point(i + 1, -1.66, 0.95), 0.05)
  }
  // Powder-coated door and skid trim share the cabin paint batch.
  // The rounded roof load travels in the same instance as the windows.
  const snow = parts.layer('snow')
  snow.ridge([-1.17, -1.42, 0], [1.17, -1.42, 0], 1.01, 0.24, 12)
  for (const side of [-1, 1]) {
    parts.beam(alloy, [0, -3.53, 0.936 * side], [0, -2.95, side], 0.044)
    parts.beam(cable, [0, -2.95, side], [0, -1.63, 0.95 * side], 0.05)
    parts.beam(alloy, [-0.89, -2.95, side], [0.89, -2.95, side], 0.043)
    parts.beam(steel, [side * 0.77, -3.26, -0.73], [side * 0.77, -3.26, 0.73], 0.47, 0.18)
    parts.beam(steel, [side * 0.98, -3.24, 0], [side * 0.98, -2.63, 0], 0.14, 1.51)
    parts.beam(alloy, [-0.76, -3.77, side * 0.42], [0.76, -3.77, side * 0.42], 0.066)
    parts.beam(alloy, [-0.8, -1.36, side * 0.49], [0.8, -1.36, side * 0.49], 0.084)
    parts.tube(alloy, [side * 0.29, -0.08, 0], [side * 0.29, 0.084, 0], 0.19, 8)
  }
  parts.beam(ice, [0, -1.46, 0], [0, -1.39, 0], 1.89, 1.72)
  parts.beam(steel, [0, -1.39, 0], [0, -1.16, 0.52], 0.14)
  parts.beam(steel, [0, -1.16, 0.52], [0, 0.08, 0.52], 0.14)
  parts.beam(steel, [0, 0.08, 0.52], [0, 0.08, 0], 0.14)
  parts.beam(cable, [-0.45, 0, 0], [0.45, 0, 0], 0.15)
  const geometry = mergeGeometries(
    Array.from(parts.layers.values(), (layer) => layer.build()),
    true,
  )
  geometry.computeBoundingBox()
  return new InstancedMesh(
    geometry,
    Array.from(parts.layers.keys(), (key) => materials[key]),
    20,
  )
}

export function lift(scene: Scene) {
  const towers = new Group()
  for (const [key, layer] of line().layers) {
    const mesh = new Mesh(layer.build(), materials[key])
    mesh.castShadow = mesh.receiveShadow = true
    towers.add(mesh)
  }
  const ropes = new Mesh(haulRopes(), materials.wire)
  ropes.castShadow = ropes.receiveShadow = true
  towers.add(ropes)
  const cars = cabin()
  cars.castShadow = cars.receiveShadow = true
  cars.frustumCulled = false
  cars.instanceMatrix.setUsage(DynamicDrawUsage)
  scene.add(towers, cars)
  const matrix = new Matrix4()
  return (s: number, time: number) => {
    cars.visible = towers.visible = s < 480
    if (!cars.visible) return
    for (let i = 0; i < cars.count; i++) {
      const track = i % 2
      const off = tracks[track]
      const phase = track ? -time * 4.5 : time * 4.5 + spacing * 0.5
      const x = (Math.floor(i / 2) - 5) * spacing + (((phase % spacing) + spacing) % spacing)
      matrix.makeRotationY(Math.atan(slope) + (track ? 0 : Math.PI))
      matrix.setPosition(x, elevation(x), -station(x) - off)
      cars.setMatrixAt(i, matrix)
    }
    cars.instanceMatrix.needsUpdate = true
  }
}
