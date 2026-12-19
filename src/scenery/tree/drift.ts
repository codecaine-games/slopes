import { DataTexture, FloatType, MathUtils, RGBAFormat } from 'three'
import { center, ground, pisteWidth } from '../../course'
import type { Tree } from './stands'

// Coordinates are local to the trunk. Fit a quadratic patch through
// samples of the same ground used for the collider. A tangent alone can
// float above a convex shoulder or bury half the well on the uphill side.
export function drifts(trees: Tree[]) {
  for (let i = 0; i < trees.length; i++) {
    const tree = trees[i]
    const m = tree.matrix.elements
    const x = m[12],
      s = -m[14],
      width = Math.hypot(m[0], m[2])
    const height = m[5]
    let radius = MathUtils.clamp(1.2 + 1.32 * width, 1.5, 3)
    const edge = Math.abs(x - center(s)) - pisteWidth(s)
    if (edge < 6) {
      // Account for a turning piste as well as the width at the root.
      for (let j = -6; j <= 6; j++) {
        const row = s + j * 0.5
        const gap = Math.max(0, Math.abs(x - center(row)) - pisteWidth(row))
        radius = Math.min(radius, Math.hypot(gap, row - s) - 0.22)
      }
      radius = Math.max(0.5, radius)
    }
    // The terrain mesh uses wider triangles on remote shoulders. Stop
    // short of the break in grade instead of cantilevering over it.
    const slope = (Math.hypot(tree.slopeX, tree.slopeZ) * height) / width
    const scale = 1 - 0.38 * MathUtils.smoothstep(slope, 0.94, 1.34)
    radius *= scale
    const r = radius / width
    const sample = (u: number, v: number) =>
      (ground(x + r * (m[0] * u + m[8] * v), s - r * (m[2] * u + m[10] * v)) - m[13]) / height
    const a = sample(1, 0),
      b = sample(0, 1)
    const xx = (a + sample(-1, 0)) / 2,
      zz = (b + sample(0, -1)) / 2
    const xz = sample(1, 1) - a - b
    tree.bed.set(xx / (r * r), xz / (r * r), zz / (r * r), Math.min(1, radius / (2 * scale)))
    // The nearest tree lends half of a shared mound. Evaluate both
    // halves at the same world midpoint, even for unequal tree sizes.
    let distance = 3.1
    for (const step of [-1, 1]) {
      for (let j = i + step; trees[j]; j += step) {
        const p = trees[j].matrix.elements
        const dx = p[12] - x,
          dz = p[14] + s
        if (Math.abs(dz) >= distance) break
        const d = Math.hypot(dx, dz)
        if (d >= distance) continue
        distance = d
        tree.drift.z = (m[0] * dx + m[2] * dz) / (2 * width * width)
        tree.drift.w = (m[8] * dx + m[10] * dz) / (2 * width * width)
      }
    }
    tree.drift.x = r / 2.65
    tree.drift.y = ((0.45 + 0.55 * Math.min(1.3, height)) * tree.bed.w * scale) / height
  }
}

// One texel per rim vertex. Upload once so drawing a new stand never
// blocks on a texture update. All three levels share the same ring.
export const rimSides = 16
export function rimSamples(trees: Tree[]) {
  const width = 1024
  const rows = Math.ceil((trees.length * rimSides) / width)
  const data = new Float32Array(width * rows * 4)
  const texture = new DataTexture(data, width, rows, RGBAFormat, FloatType)
  texture.needsUpdate = true
  let next = 0
  for (const tree of trees) {
    const m = tree.matrix.elements
    const radius = 2.65 * tree.drift.x
    tree.rim = next
    for (let i = 0; i < rimSides; i++) {
      const a = (i * Math.PI * 2) / rimSides
      const u = Math.cos(a) * radius,
        v = Math.sin(a) * radius
      const x = m[12] + m[0] * u + m[8] * v
      const s = -m[14] - m[2] * u - m[10] * v
      // Use the same 0.5 m normal stencil as the piste, then express
      // the slope and elevation in the rotated, scaled tree frame.
      const dx = 2 * (ground(x + 0.25, s) - ground(x - 0.25, s))
      const dz = 2 * (ground(x, s - 0.25) - ground(x, s + 0.25))
      const index = 4 * next++
      data[index] = (dx * m[0] + dz * m[2]) / m[5]
      data[index + 1] = (dx * m[8] + dz * m[10]) / m[5]
      data[index + 2] = (ground(x, s) - m[13]) / m[5]
    }
  }
  return texture
}
