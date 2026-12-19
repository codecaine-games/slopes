import * as T from 'three'
import type { Obstacle } from '../../contracts'
import { generator } from '../sectors'
import { center, ground } from '../../course'
import { blocks, crags } from './assets'

// Four meshes per cut. Each vertex holds normalized XYZ and sky visibility.
function positionOfTop(geo: T.BufferGeometry) {
  geo.computeBoundingBox()
  return geo.boundingBox!.max.y
}

function decode(bytes: ArrayBuffer) {
  const data = new Int16Array(bytes)
  const shapes: T.BufferGeometry[] = []
  let at = 0
  while (at < data.length) {
    const count = data[at++],
      faces = data[at++]
    const position = new T.BufferAttribute(new Float32Array(count * 3), 3)
    const uv = new T.BufferAttribute(new Float32Array(count * 2), 2)
    for (let i = 0; i < count; i++) {
      const x = data[at++] / 32767,
        y = data[at++] / 32767,
        z = data[at++] / 32767
      position.setXYZ(i, x, y, z)
      uv.setXY(i, data[at++] / 32767, y)
    }
    const geo = new T.BufferGeometry()
    geo.setAttribute('position', position)
    geo.setAttribute('uv', uv)
    geo.setIndex(new T.Uint16BufferAttribute(data.subarray(at, at + faces * 3), 1))
    geo.userData.cap = shapes.length % 4 >= 2
    shapes.push(geo)
    if (shapes.length % 4 === 0) {
      // Keep both levels registered. Simplification can lose the summit,
      // so restore the collider ceiling on the coarse crown too.
      const top = positionOfTop(shapes[shapes.length - 2])
      for (const part of shapes.slice(-4)) {
        part.scale(1, 1 / (part === shapes.at(-1) ? positionOfTop(part) : top), 1)
        part.computeVertexNormals()
      }
    }
    at += faces * 3
  }
  return shapes
}
export const cuts = decode(blocks)
export const pillars = decode(crags)
for (const part of pillars) part.userData.crag = true

export function outcrop() {
  return cuts[0].clone()
}

// Strike of the low, buried shoulder. The exposed break usually faces
// the run. Use the same local direction for the cap and the snow bank.
export function shoulder({ x, s, height }: Obstacle) {
  const random = generator(Math.floor(s * 773 + x * 41))
  const strike = random()
  const lateral = x - center(s)
  const side = lateral < 0 ? -1 : 1
  // The open run collects snow on the downhill flank. Outside the
  // corridor the short side runs into the rising bank instead.
  const outside = T.MathUtils.smoothstep(Math.abs(lateral), 8, 16)
  const bank = height >= 3 ? strike : 0.34 + 0.78 * strike
  const angle = T.MathUtils.lerp(2 + strike * 0.9, bank, outside)
  return {
    x: side * Math.cos(angle), z: -Math.sin(angle),
    tilt: 0.42 + random() * 0.34,
    cut: 0.2 + random() * 0.24,
    rake: random() - 0.5,
  }
}

// Move both shells together so the rolled lip follows each break.
// Keep the wide foot under a much narrower, off-centre summit.
export function fitBlock(
  geo: T.BufferGeometry, site: Obstacle, y: number, c: number, d: number,
  xyz: Float32Array, uv: Float32Array, first: number,
) {
  const { x, s, radius, height } = site
  const rise = Array.from({ length: 12 }, (_, i) => {
    const a = (Math.PI * i) / 6
    const r = radius * 1.6
    return (ground(x + r * Math.cos(a), s - r * Math.sin(a)) - y) / height
  })
  const peak = Math.max(...rise)
  const crag = geo.userData.crag === true
  const axis = shoulder(site)
  const exposure = T.MathUtils.smoothstep(peak, 0.26, 0.47)
  const p = geo.getAttribute('position')
  const ao = geo.getAttribute('uv')
  const cap = geo.userData.cap === true
  let summit = 0
  for (let k = 0; k < p.count; k++) {
    const u = p.getX(k), v = p.getZ(k)
    const dx = (c * u - d * v) / radius
    const dz = (d * u + c * v) / radius
    const h = p.getY(k)
    const angle = 12 + Math.atan2(dz, dx) * (6 / Math.PI)
    const side = Math.floor(angle)
    const bank = T.MathUtils.lerp(rise[side % 12], rise[(side + 1) % 12], angle - side)
    if (crag) {
      // These beds and snow pillows are already paired in the bake.
      // Raise both above steep banks, holding the foot and summit fixed.
      const load = T.MathUtils.smoothstep(bank * 0.8 + peak * 0.2, 0.16, 0.56)
      const lift = 0.34 + 0.53 * load
      const level = h + lift * Math.min(1 - h, Math.max(0, h * 4.3))
      const at = first + k
      xyz[3 * at] = x + dx * radius
      xyz[3 * at + 1] = y + level * height
      xyz[3 * at + 2] = -s + dz * radius
      uv[2 * at] = ao.getX(k)
      uv[2 * at + 1] = 9 + level
      continue
    }
    const along = dx * axis.x + dz * axis.z
    const across = dz * axis.x - dx * axis.z
    const scour = T.MathUtils.smoothstep(bank * 0.84 + peak * 0.16, 0.17, 0.59) * exposure
    const raised = Math.min(0.41 + h * 1.4, 0.565 + h * 0.435)
    const edge = T.MathUtils.lerp(raised, 1, 0.9 * scour * T.MathUtils.smoothstep(raised, 0.12, 0.57))
    // Two intersecting planes cut the shoulder and a cross joint takes
    // a smaller bite from the opposite corner. Leave the foot untouched.
    const ramp = Math.max(0, along - 0.07, 0.71 * along + axis.rake * across + 0.12)
    const chip = Math.max(0, Math.abs(across + axis.rake * along) - 0.53)
    const drop = axis.tilt * ramp + 0.38 * chip
    const level = edge * (1 - drop * (1 - 0.72 * scour))
    const top = T.MathUtils.smoothstep(edge, 0.33, 0.9)
    const inset = top * (axis.cut * Math.max(0, along + 0.24) + 0.4 * chip)
    // In rotated mesh coordinates, bevel the two oblique faces and
    // leave a projecting nose on the other side of the joint.
    const cut = Math.max(0, 0.84 * u - v * 0.55 + 0.58 * edge - 1.09,
      -0.5 * u + 0.86 * v + 0.78 * edge - 1.19)
    const scale = 1 - Math.min(0.16, inset + 0.52 * cut)
    const at = first + k
    xyz[3 * at] = x + dx * radius * scale
    xyz[3 * at + 1] = level
    xyz[3 * at + 2] = -s + dz * radius * scale
    uv[2 * at] = ao.getX(k)
    summit = Math.max(summit, level)
  }
  if (crag) return p.count
  // The simplified pillow may lose the high point where planes meet.
  // Stretch its last few centimetres to the exact collision height.
  for (let at = first; at < first + p.count; at++) {
    let level = xyz[3 * at + 1]
    if (cap) level += (1 - summit) * T.MathUtils.smoothstep(level / summit, 0.7, 1)
    xyz[3 * at + 1] = y + height * level
    uv[2 * at + 1] = level + 6
  }
  return p.count
}
