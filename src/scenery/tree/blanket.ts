import { BufferGeometry, Float32BufferAttribute } from 'three'

// One row of the vertex texture per loaded bough. The same closed strip
// connects the samples of every row, including the two end caps.
export const rings = 46
export const sides = 14
export const samples = rings * sides + 2

// The longest limb has ten pairs of lateral shoots.
export const maxShoots = 20

// Cut each longitudinal corner at the quarter points (Chaikin). The
// refined mesh uses two indices into the original bake per vertex. This
// keeps the extra rings out of the download and the startup decoder.
export function blanketGeometry(refine = false) {
  const sections = refine ? 2 * rings : rings
  const geo = new BufferGeometry()
  const indices: number[] = []
  const uv = [0, 0]
  for (let j = 0; j < sections; j++) {
    for (let i = 0; i < sides; i++) {
      const k = 1 + j * sides + i
      const l = 1 + j * sides + ((i + 1) % sides)
      if (!j) indices.push(0, l, k)
      else indices.push(k - sides, l - sides, l, k - sides, l, k)
      if (j === sections - 1) indices.push(k, l, 1 + sections * sides)
      const row = refine ? Math.floor(j / 2) : j
      const next = refine ? row + (j % 2 ? 1 : -1) : row
      uv.push(1 + row * sides + i, next < 0 ? 0 : next === rings ? samples - 1 : 1 + next * sides + i)
    }
  }
  uv.push(samples - 1, samples - 1)
  const positions = new Float32Array(3 * (sections * sides + 2))
  geo.setIndex(indices)
  geo.setAttribute('uv', new Float32BufferAttribute(uv, 2))
  geo.setAttribute('position', new Float32BufferAttribute(positions, 3))
  return geo
}
