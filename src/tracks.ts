import * as T from 'three'
import type { Rider } from './contracts'
import { approachAt, approachLength, approachRunout, bankCrest, features, ground, snowHeight } from './course'
import { sunDir } from './lighting/sun'
import { pipeSection } from './pipe'
import { contact, contactSample, onSnow, randomStream, resetEvent } from './snowfx/contact'
import { trackMaterial } from './snowfx/track-material'

const capacity = 12000
const block = 32
const maxBlocks = 14
// The shader fades to zero at 32 m. Allow 8.1 m for the wide camera,
// the previous station of a segment (up to 2.8 m) and its outer skirt.
const drawDistance = 45
// Match the pressed strip at the end of each approach in piste/jib.
const plateClearance = 0.018
const pressedDepth = 0.009
// Each ski spans twelve columns. They fan out to meet on the centre
// line in a broadside slide. Keep six crumb fans and one powder strip.
const row = 24
const band = 2 * row + 6 * 7
// Metres across a hard carve. Reserve half the strip for the first 30 cm.
const spreadProfile = [0, 0.055, 0.13, 0.3, 0.47, 0.7, 1]
const section = spreadProfile.length
const vertices = band + 2 * section
const stride = 13
// On a carve four crumb fans become four extra sections of the loaded
// edge. Each spans six faces. The two spare fans cap it and spill outside.
// Match the five existing boundary points exactly, splitting only the
// interior of the segment so consecutive stamps need no stitching.
const inset = 2 * row
const slices = 5
const inner = [0, 1, 1, 2, 2, 3, 4]
const cap = [0, 0.76, 0.94, 1, 0, 0, 0]
const skirt = [0, 0.12, 0.55, 1, 1, 0.85, 0]
function topology(side: number, far = false) {
  const pattern: number[] = []
  for (const ski of [0, 12]) {
    for (let i = 0; i < 11; i++) {
      const a = ski + i
      if ((side < 0 && a < 4) || (side > 0 && a >= 19)) continue
      pattern.push(a, a + 1, a + row, a + row, a + 1, a + 1 + row)
    }
  }
  if (side) {
    const foot = side < 0 ? 4 : 19
    const edge = [0, 1, 1, 2, 3, 3, 4].map(i => foot + side * i)
    function at(i: number, j: number) {
      if (!i) return edge[j]
      if (i === slices) return edge[j] + row
      return inset + (i - 1) * 7 + j
    }
    for (let i = 0; i < slices; i++) {
      for (let j = 0; j < 6; j++) {
        const a = at(i, j), b = at(i, j + 1), c = at(i + 1, j), d = at(i + 1, j + 1)
        if (a !== b) pattern.push(a, side > 0 ? b : c, side > 0 ? c : b)
        if (c !== d) pattern.push(c, side > 0 ? b : d, side > 0 ? d : b)
      }
    }
  }
  if (!far) {
    for (let tip = side ? band - 14 : inset; tip < band; tip += 7) {
      for (let i = 0; i < 6; i++) pattern.push(tip, tip + 1 + i, tip + 1 + ((i + 1) % 6))
    }
  }
  for (let a = band; a < band + section - 1; a++) {
    pattern.push(a, a + 1, a + section, a + section, a + 1, a + 1 + section)
  }
  return new Uint8Array(pattern)
}

const templates = [topology(-1), topology(0), topology(1), topology(0, true)]
const budget = 24000 * 3

// A small index buffer points at nearby blocks of the full ring. Leave
// the old vertex data on the GPU, including tracks above a checkpoint.
function localIndex(mesh: T.Mesh<T.BufferGeometry>, buffer: T.InterleavedBuffer) {
  const geo = mesh.geometry
  const count = templates[0].length
  const sides = new Int8Array(capacity)
  const counts = new Uint16Array(capacity)
  let firstIndex = 0
  const indices = new T.BufferAttribute(new Uint32Array(maxBlocks * block * count), 1).setUsage(
    T.DynamicDrawUsage,
  )
  // Reuse one dirty interval across consecutive stamps and sparse seeks.
  const dirty = { start: 0, count: 0 }
  geo.setIndex(indices)
  geo.setDrawRange(0, 0)
  // Tracks usually run behind the camera. Skip a contiguous prefix of
  // fully hidden segments without changing the ring or uploading indices.
  // Test the actual camera on every draw, including replay and close views.
  const radii = new Float32Array(capacity)
  const points = buffer.array
  mesh.onBeforeRender = (_renderer, _scene, camera) => {
    const view = camera.matrixWorldInverse.elements
    const end = geo.drawRange.start + geo.drawRange.count
    let offset = firstIndex
    while (offset < end) {
      const index = indices.array[offset]
      const slot = Math.floor(index / vertices)
      const p = slot * vertices * stride
      const behind = view[2] * points[p] + view[6] * points[p + 1] + view[10] * points[p + 2] + view[14]
      if (behind <= radii[slot]) break
      offset += counts[slot]
    }
    geo.setDrawRange(offset, end - offset)
  }
  const active = new Int32Array(maxBlocks).fill(-1)
  const starts = new Int32Array(maxBlocks), ends = starts.slice(), sizes = starts.slice()
  const blocksTotal = capacity / block
  const min = new Float32Array(blocksTotal),
    max = min.slice()
  return (s: number, cursor: number, used: number, added: boolean, side = 0) => {
    const newest = Math.floor(((cursor + capacity - 1) % capacity) / block)
    if (added) {
      // Bound both the raised and flattened positions. Use the first
      // stored point as the centre, also on steep pipe walls.
      const slot = (cursor + capacity - 1) % capacity
      sides[slot] = side
      const start = slot * vertices * stride
      let square = 0
      for (let p = start; p < start + vertices * stride; p += stride) {
        const dx = points[p] - points[start], dz = points[p + 2] - points[start + 2]
        const y = points[p + 1] - points[start + 1]
        const dy = Math.max(Math.abs(y), Math.abs(y - points[p + 11]))
        square = Math.max(square, dx * dx + dy * dy + dz * dz)
      }
      radii[slot] = Math.sqrt(square) + 0.01
      const b = newest
      min[b] = Infinity
      max[b] = -Infinity
      for (let j = b * block; j < Math.min(used, (b + 1) * block); j++) {
        const station = -points[(j * vertices + row + 5) * stride + 2]
        min[b] = Math.min(min[b], station)
        max[b] = Math.max(max[b], station)
      }
    }
    let selected = 0,
      length = 0
    const blocks = Math.ceil(used / block)
    let first = 0
    // Keep the most recent marks when a rider repeatedly crosses one area.
    // Draw the partially filled block last so the draw range cuts it exactly.
    for (let j = 0; j < blocks; j++) {
      const b = (newest - j + blocks) % blocks
      if (s < min[b] - drawDistance || s > max[b] + drawDistance) continue
      first = b
      if (++selected === maxBlocks) break
    }
    const visible = selected
    selected = 0
    for (let j = 0; j < blocks && selected < visible; j++) {
      const b = (first + j) % blocks
      if (s < min[b] - drawDistance || s > max[b] + drawDistance) continue
      const size = Math.min(block, used - b * block)
      // Even the wide camera stays within 8.1 m of the rider. Keep
      // detail several metres past the last visible crumbs (12 m).
      const far = s < min[b] - 24 || s > max[b] + 24
      const key = far ? b + blocksTotal : b
      const reuse = active[selected] === key && starts[selected] === length
      const firstSlot = b * block
      const append = reuse && sizes[selected] + 1 === size
      if (reuse && sizes[selected] === size && !(added && b === newest)) {
        length = ends[selected]
      } else {
        if (append) length = ends[selected]
        const offset = length
        for (let i = firstSlot + (append ? size - 1 : 0); i < firstSlot + size; i++) {
          const pattern = templates[far ? 3 : sides[i] + 1]
          counts[i] = pattern.length
          const base = i * vertices
          for (let k = 0; k < pattern.length; k++) indices.array[length++] = base + pattern[k]
        }
        if (indices.updateRanges.length === 0) {
          dirty.start = offset
          dirty.count = length - offset
          indices.updateRanges.push(dirty)
        } else {
          const end = Math.max(length, dirty.start + dirty.count)
          dirty.start = Math.min(offset, dirty.start)
          dirty.count = end - dirty.start
        }
        indices.needsUpdate = true
        active[selected] = key
        if (!append) starts[selected] = offset
        ends[selected] = length
        sizes[selected] = size
      }
      selected++
    }
    active.fill(-1, selected)
    // Stop on a complete stamp, including on a long slow traverse.
    firstIndex = 0
    while (length - firstIndex > budget) firstIndex += counts[Math.floor(indices.array[firstIndex] / vertices)]
    geo.setDrawRange(firstIndex, length - firstIndex)
  }
}

// Reject distant banks once per stamp, not for each contact vertex.
// A landing reaches back up to 2 m and scatters another 1.85 m.
function nearApproach(s: number) {
  for (let i = 0; i < features.length; i++) {
    const d = s - features[i].start
    if (d > -approachLength - 4 && d < approachRunout + 4) return true
  }
  return false
}

// Match the chords of the rendered pipe. The analytical wall can sit several
// centimetres below them near the lip.
function surface(x: number, s: number, nearBank: boolean) {
  const wall = pipeSection(x, s)
  if (!wall?.wall) return nearBank ? snowHeight(x, s) : ground(x, s)
  const step = wall.d >= 9 ? 0.125 : 0.5
  const left = Math.floor(x / step) * step
  return T.MathUtils.lerp(snowHeight(left, s), snowHeight(left + step, s), (x - left) / step)
}

export function tracks(scene: T.Scene) {
  const cursor = new T.Uniform(0)
  const geo = new T.BufferGeometry()
  const buffer = new T.InterleavedBuffer(new Float32Array(capacity * vertices * stride), stride).setUsage(
    T.DynamicDrawUsage,
  )
  geo.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0))
  // Before normalization the Y component is always one. Store the two
  // slopes and use the spare float for the exact time of this shared row.
  geo.setAttribute('normal', new T.InterleavedBufferAttribute(buffer, 2, 3))
  geo.setAttribute('birth', new T.InterleavedBufferAttribute(buffer, 1, 5))
  geo.setAttribute('uv', new T.InterleavedBufferAttribute(buffer, 2, 6))
  geo.setAttribute('bank', new T.InterleavedBufferAttribute(buffer, 3, 8))
  geo.setAttribute('lift', new T.InterleavedBufferAttribute(buffer, 1, 11))
  geo.setAttribute('pressure', new T.InterleavedBufferAttribute(buffer, 1, 12))
  const rider = new T.Uniform(new T.Vector2())
  const clock = new T.Uniform(0)
  const mesh = new T.Mesh(geo, trackMaterial(capacity, vertices, cursor, rider, clock))
  const draw = localIndex(mesh, buffer)
  geo.boundingSphere = new T.Sphere(new T.Vector3(0, -260, -950), 1200)
  mesh.name = 'Ski tracks'
  mesh.frustumCulled = false
  mesh.receiveShadow = true
  mesh.renderOrder = -3
  scene.add(mesh)

  const sample = contactSample()
  const random = randomStream(0)
  let x = 0,
    s = 0,
    last = -1,
    valid = false,
    used = 0,
    landing = -1,
    landingX = 0,
    landingS = 0,
    planting = 0,
    lastPlant = -1
  // Before a draw the only partial stamp is the previous taper. Full
  // stamps are consecutive, with one split at the ring wrap or a reset.
  const taper = { start: 0, count: 0 }
  const stamps = { start: 0, count: 0 }
  const wrapped = { start: 0, count: 0 }
  const prev = new Float32Array(row * stride)
  const next = new Float32Array((vertices - row) * stride)
  const prevBand = new Float32Array(section * stride)
  const freshRow = next.subarray(0, row * stride)
  const bandStart = (band - row) * stride
  const bandEnd = bandStart + prevBand.length
  const current = next.subarray(bandEnd)
  let lastSide = 0,
    pathLength = 0,
    nearBank = false,
    scraping = false
  function point(
    i: number,
    px: number,
    ps: number,
    height: number,
    nx: number,
    nz: number,
    loose: number,
    light: number,
    alpha: number,
    bed = surface(px, ps, nearBank),
  ) {
    const offset = i * stride
    next[offset] = px
    next[offset + 1] = bed + height
    next[offset + 2] = -ps
    next[offset + 3] = nx
    next[offset + 4] = nz
    next[offset + 5] = clock.value
    next[offset + 6] = px * 2
    next[offset + 7] = ps * 2
    next[offset + 8] = loose
    next[offset + 9] = light
    next[offset + 10] = alpha
    next[offset + 11] = Math.max(0, height - 0.004)
    next[offset + 12] = 0
  }
  function restoreTaper() {
    const start = (((cursor.value + capacity - 1) % capacity) * vertices + row) * stride
    buffer.array.set(prev, start)
    if (scraping) buffer.array.fill(0, start + (band - row) * stride, start + (vertices - row) * stride)
    if (!buffer.updateRanges.length) {
      taper.start = start
      taper.count = (scraping ? vertices - row : row) * stride
      buffer.updateRanges.push(taper)
    }
  }
  // End the last pair of grooves on the pressed snow just before the
  // metal return. Reuse the tapered row. Air and missed mounts keep it.
  function finishMount(r: Rider) {
    const f = r.feature
    if (!f || !valid || !pathLength || scraping || s >= f.start || f.start - s > 0.65 ||
      Math.abs(x - f.x(s)) + 0.3 > bankCrest(f)) return
    const end = f.start - plateClearance
    for (let i = 0; i < prev.length; i += stride) {
      prev[i + 1] = snowHeight(prev[i], end) - pressedDepth
      prev[i + 2] = -end
      prev[i + 11] = 0
    }
    restoreTaper()
    buffer.needsUpdate = true
  }
  function leave(r: Rider) {
    if (r.time < last) {
      used = cursor.value = 0
      valid = false
      landing = lastPlant = -1
      planting = 0
    }
    const gap = r.time - last
    last = clock.value = r.time
    rider.value.set(r.x, -r.s)
    if (resetEvent(r)) {
      valid = false
      planting = 0
      landing = -1
    }
    if (!onSnow(r) || r.speed < 0.2) {
      if (r.feature) finishMount(r)
      planting = 0
      valid = false
      draw(r.s, cursor.value, used, false)
      return
    }
    const distance = Math.hypot(r.x - x, r.s - s)
    if (distance > 2.8 || gap > 0.25) valid = false
    if (gap === 0 && valid) return
    if (valid && distance < (r.support === 'wall' ? 0.06 : 0.14)) return
    const { dx, ds, skid, edge, speed, outside } = contact(r, sample)
    random.reset(871 + Math.round(r.time * 120))
    // Weight transfer compresses the snow for roughly one ski length.
    const touchdown = r.time - landing < 0.3 ? Math.hypot(r.x - landingX, r.s - landingS) : Infinity
    const impact = 1 - T.MathUtils.smoothstep(touchdown, 0.45, 2)
    // The rounded tails touch first. Start the imprint behind the boot,
    // tapering its depth and width into the undisturbed snow.
    const tail = !valid && impact > 0
    // A seek into an established carve is not a new pole stroke.
    if (!valid || gap > 0.25) planting = edge > 0.42 ? outside : 0
    if (edge < 0.18) planting = 0
    const plant = valid && edge > 0.42 && outside !== planting && r.time - lastPlant > 0.5 &&
      r.support === 'snow' && skid < 0.25 && !impact
    if (plant) {
      planting = outside
      lastPlant = r.time
    }
    nearBank = nearApproach(r.s)
    const slopeX = (snowHeight(r.x + 0.04, r.s) - snowHeight(r.x - 0.04, r.s)) / 0.08
    const slopeZ = (snowHeight(r.x, r.s + 0.04) - snowHeight(r.x, r.s - 0.04)) / 0.08
    // Project the transverse axis onto the snow, perpendicular to the
    // actual 3D travel vector. This keeps spacing constant on a pipe wall.
    const climb = slopeX * dx + slopeZ * ds
    const tx = ds + slopeZ * climb
    const ts = -dx - slopeX * climb
    const across = 1 / Math.hypot(tx, ts, tx * slopeX + ts * slopeZ)
    const extend = valid && pathLength > 0
    pathLength = valid ? pathLength + distance * Math.hypot(1, climb) : 0
    const scrape = T.MathUtils.smoothstep(skid, 0.09, 0.86)
    const fan = (r.support === 'fallen' ? 0.59 : 0.83) * (0.86 + 0.14 * speed + 0.08 * random())
    const ramp = T.MathUtils.smoothstep(pathLength, 0, impact ? 0.48 : 0.86)
    const wall = r.support === 'wall'
    const contactAlpha = ramp * (wall ? 0.9 : 1)
    const polish = wall ? 0.76 : 0.89
    const spacing = 0.164
    const width = 0.051 + 0.021 * edge + 0.036 * impact
    const lerp = T.MathUtils.lerp
    // Keep the original fans for a plant, a slide or a landing.
    // Project a ray from the crown onto the local sloping bed. A
    // sunward cut shades its groove, the opposite cut shades its apron.
    const crossSun = outside * (sunDir.x * ds + sunDir.z * dx)
    const elevation = Math.max(0.08, sunDir.y - sunDir.x * slopeX + sunDir.z * slopeZ)
    const loadedEdge = edge * (0.48 + 0.52 * speed)
    const heaping = valid && !plant && !impact && !wall && scrape < 0.25 && loadedEdge > 0.085
    let clods = 0
    for (let side = -1; side <= 1; side += 2) {
      const load = loadedEdge * (outside === side ? 1 : 0.74)
      for (let bank = -1; bank <= 1; bank += 2) {
        const centre = side * spacing
        const b = (side < 0 ? 0 : 12) + (bank < 0 ? 5 : 6)
        const lump = random() ** 2
        const pressure = Math.min(1, (bank === outside ? load : 0) * (0.79 + 0.28 * random()) + impact)
        const outer = bank === side ? 1 : 1 - scrape
        // Put the displaced volume on the loaded outside ski only. Leave
        // space between the opposite pair of edges, even at full lean.
        const heap = bank === outside && side === outside && !impact && !wall
          ? T.MathUtils.smoothstep(load, 0.065, 0.38) : 0
        const height = (0.003 + 0.035 * pressure) * (0.13 + lump * 1.62)
        const spread = (0.025 + 0.084 * pressure) * (0.62 + 0.89 * lump)
        const lip = 0.006 + 0.014 * pressure
        const reach = tail ? 0.57 + 0.055 * side : 0
        const shift = (random() - 0.5) * (0.002 + 0.017 * pressure)
        // Shave only the ridge tops on flat bases. Roll into a curved
        // furrow on the loaded side, then kick up a broken shoulder.
        const bite = pressure * (0.74 + 0.26 * lump)
        const wash = 1 - 0.56 * edge
        const carving = T.MathUtils.smoothstep(pressure, 0.08, 0.49)
        // Roll the bank up over several stations, with occasional separate
        // heaps. Keep the tooth at the top of the cut narrower than the toe.
        const pile = heap ? 0.5 + 0.5 * Math.sin(5.8 * pathLength + 1.7 * Math.sin(3.1 * pathLength)) : 0
        const crown = lerp(height, load * (0.037 + 0.025 * pile + 0.012 * lump), heap)
        const span = lerp(lip + spread, 0.104 + load * (0.078 + 0.036 * pile + 0.026 * lump), heap)
        const peak = lerp(lip, span * (0.285 + 0.088 * lump), heap)
        const cut = lerp(lip * 0.48, 0.005 + 0.007 * load, heap)
        // Evaluate the six columns in order, without capturing the stamp
        // and the bank in a new vertex closure for every pair of edges.
        for (let j = 0; j < 6; j++) {
          let d: number, h: number, tilt: number, loose: number, ao: number, alpha: number
          if (j === 0) {
            d = width * 0.4
            h = 0.001
            tilt = 0.11 * pressure
            loose = 0
            ao = polish + lerp(-0.14, 0.05, carving) * bite
            alpha = 0.66 * wash + 0.32 * pressure
          } else if (j === 1) {
            d = width
            h = 0
            tilt = -0.18 * pressure
            loose = 0
            ao = polish + 0.02 - lerp(0.61, 0.18, carving) * bite
            alpha = 0.31 * wash + 0.85 * pressure
          } else if (j === 2) {
            d = width + cut
            h = crown * (0.46 + 0.34 * heap)
            tilt = -(0.64 + 0.49 * heap) * bite
            loose = 0.58 - 0.38 * heap
            ao = 0.88 - lerp(0.42, 0.23, carving) * bite + 0.27 * heap
            alpha = lerp(0.18 + 0.84 * bite, 1, heap)
          } else if (j === 3) {
            d = width + peak
            h = crown
            tilt = -0.12 * bite
            loose = 1
            ao = 1.23
            alpha = lerp(0.23 + 0.79 * bite, 1, heap)
          } else if (j === 4) {
            d = width + lerp(peak, span, 0.45)
            h = crown * (0.55 + heap * (0.12 - 0.14 * lump))
            tilt = 0.42 * bite + 0.05 * load * heap
            loose = 1
            ao = 1.02
            alpha = lerp(0.14 + 0.69 * bite, 0.82, heap)
          } else {
            d = width + span
            h = tilt = alpha = 0
            loose = 0.84
            ao = 1
          }
          const i = b + bank * j
          // When the skier turns broadside the two sets of columns
          // become halves of a single rounded fan. Both meet at u = 0.
          const u = (bank === side ? 6 + j : 5 - j) / 11
          const fringe = T.MathUtils.smoothstep(u, 0.56, 1)
          const edgeX = centre + bank * (d + shift) * (tail ? 0.68 : 1)
          const lateral = lerp(edgeX, side * fan * u, scrape)
          const offset = lateral * across
          const rake = reach + scrape * (0.24 * u * u - 0.12 * lateral)
          const bankTilt = lerp(bank * tilt, side * fringe * (lump - 0.5) * 0.31, scrape)
          const rise = lerp(h, 0.012 * fringe * lump, scrape)
          const lee = (peak + width - d) * crossSun
          const cover = heap && ramp * heap * T.MathUtils.smoothstep(lee, 0, 0.018) *
            T.MathUtils.smoothstep((crown - h) * Math.abs(crossSun) - Math.abs(peak + width - d) * elevation, -0.012, 0.014)
          point(
            i,
            r.x + tx * offset - dx * rake,
            r.s + ts * offset - ds * rake,
            0.004 + rise * ramp,
            -slopeX + ds * bankTilt,
            slopeZ + dx * bankTilt,
            lerp(loose, 0.13 + fringe * 0.78, scrape),
            lerp(ao * (1 - 0.55 * cover), 0.86 + fringe * (lump - 0.28), scrape),
            contactAlpha * lerp(alpha, 0.62 * (1 - fringe), scrape),
          )
          // Unwrap the extra distance up the face. Otherwise the grain
          // stretches into vertical streaks at the steepest part of a cut.
          const face = j >= 2 ? bank * j * crown * 0.32 * (1 - scrape) : 0
          next[i * stride + 6] = (lateral + face) * 2
          next[i * stride + 7] = (pathLength - rake) * 2
          next[i * stride + 12] = lerp(pressure, -1, scrape)
        }
        const basket = plant && side === -outside && bank === side
        if (heaping && heap) {
          // Interpolate the sampled terrain, not a new set of ground()
          // queries. Modulate the compressed core and the looser shoulder
          // separately. Keep both ends locked to the adjoining stamps.
          const foot = b + bank
          const weight = ramp * T.MathUtils.smoothstep(load, 0.085, 0.47)
          for (let step = 1; step < slices; step++) {
            const t = step / slices
            const peakIndex = (foot + 2 * bank) * stride
            const high = lerp(prev[peakIndex + 11], next[peakIndex + 11], t)
            const offset = Math.min(0.074 - high, high * (random() - 0.34) * 0.44) * weight
            const shoulder = (random() - 0.42) * high * 0.52 * weight
            const skew = (random() - 0.5) * weight * 0.024
            const rake = (random() - 0.5) * weight * 0.46
            for (let j = 0; j < 7; j++) {
              const a = (foot + bank * inner[j]) * stride
              const dest = (row + (step - 1) * 7 + j) * stride
              for (let k = 0; k < stride; k++) {
                let value = lerp(prev[a + k], next[a + k], t)
                if (j === 2 || j === 4) {
                  const c = a + bank * stride
                  value = lerp(value, lerp(prev[c + k], next[c + k], t), j === 2 ? 0.52 : 0.44)
                }
                next[dest + k] = value
              }
              // The new columns round over the top instead of following
              // the straight chord between the cut and the apron.
              const lift = next[dest + 11]
              const shift = skirt[j] * skew
              const rise = j === 4 ? Math.min(0.074 - lift, high * 0.11 + shoulder * 0.43)
                : j === 5 ? shoulder : cap[j] * offset + (j === 2 ? high * 0.064 : 0)
              next[dest] += ds * shift
              next[dest + 1] += rise + shift * (ds * slopeX - dx * slopeZ)
              next[dest + 2] += dx * shift
              next[dest + 3] += dx * rake * skirt[j]
              next[dest + 4] -= ds * rake * skirt[j]
              next[dest + 6] += shift * 2
              next[dest + 9] *= bank
              next[dest + 11] += rise
              next[dest + 12] = Math.max(0.0001, next[dest + 12])
            }
          }
          // One clod sits on a sampled crown. The other spills over
          // the toe, occasionally tumbling back down the cut.
          for (let clod = 0; clod < 2; clod++) {
            const loose = clod === 1
            const k = row + 28 + clod * 7
            const tip = (row + 7 * Math.floor(random() * 4) + 3) * stride
            const offset = !loose ? (random() - 0.45) * 0.028 :
              random() < 0.28 ? -peak - 0.056 * random() : span + 0.22 * random() ** 2
            const cx = next[tip] + bank * ds * offset, cs = -next[tip + 2] - bank * dx * offset
            const radius = weight * (loose ? 0.007 + 0.014 * random() : 0.024 + 0.022 * random())
            const base = loose ? 0 : next[tip + 11]
            const rise = radius * (loose ? 0.49 : 0.25 + 0.31 * random())
            const angle = random() * Math.PI
            const bed = surface(cx, cs, nearBank)
            point(k, cx, cs, 0.005 + base + rise, -slopeX, slopeZ, 1.25, 1.23, weight, bed)
            for (let j = 0; j < 6; j++) {
              const a = angle + j * Math.PI / 3
              const u = Math.cos(a), v = Math.sin(a)
              const lee = Math.max(0, v * sunDir.z - u * sunDir.x)
              const toe = radius * (0.94 + 0.66 * random()) + lee * rise
              const top = !loose && (j === 0 || j === 1)
              point(k + j + 1, cx + toe * u, cs + toe * v,
                top ? 0.004 + base + rise * 0.38 : 0.003 + base * 0.78,
                1.4 * u - slopeX, slopeZ - 1.4 * v, 1.25,
                top ? 1.08 : 0.72 - 0.42 * lee, weight * (top ? 0.78 : 0.28 + 0.52 * lee),
                bed + toe * (slopeX * u + slopeZ * v))
            }
          }
        }
        const fans = heaping ? 0 : side === bank ? 2 : 1
        for (let clod = 0; clod < fans; clod++) {
          const scatter = random() ** 2
          // One existing fan breaks the skyline. Let its skirt bury
          // into the shoulder so it never floats above the cut.
          const crest = clod === 0 ? heap * (1 - scrape) : 0
          const acrossRim = lerp(lip + spread * (0.04 + scatter * 1.22), peak + scatter * 0.025, crest)
          const lateral = lerp(centre + bank * (width + acrossRim),
            side * fan * (0.64 + 0.46 * scatter), scrape) * across
          const run = random() * (0.11 - 0.08 * crest) + clod * 0.11
          let cx = r.x + tx * lateral + dx * run,
            cs = r.s + ts * lateral + ds * run
          let radius = (0.003 + random() ** 1.5 * (0.012 + pressure * 0.044 + scrape * 0.025)) * outer * ramp
          const k = row + clods++ * 7
          const angle = random() * Math.PI
          // A plant borrows one of this segment's six fans. The circular
          // basket and the puncture share its local texture coordinates.
          if (basket && clod === 0) {
            const offset = side * across * (0.68 + edge * 0.23)
            const px = r.x + tx * offset, ps = r.s + ts * offset
            for (let j = 0; j <= 6; j++) {
              const u = j ? Math.cos(j * Math.PI / 3) : 0
              const v = j ? Math.sin(j * Math.PI / 3) : 0
              point(k + j, px + 0.089 * u, ps + 0.089 * v, 0.006, -slopeX, slopeZ, -1, 1, 1)
              next[(k + j) * stride + 6] = u
              next[(k + j) * stride + 7] = v
            }
            continue
          }
          // Distribute the landing's clods around both tails and tips.
          // Successive rings interleave, with no additional GPU slots.
          if (impact > 0) {
            const theta = clods * Math.PI / 3 + touchdown * 2.7 + 0.43 * random()
            const around = Math.cos(theta) * (0.42 + 0.15 * random()) * across
            const along = 0.6 + Math.sin(theta) * (1.02 + 0.23 * random())
            cx = landingX + ds * around + dx * along
            cs = landingS - dx * around + ds * along
            radius = 0.018 + random() * 0.042
          }
          radius *= 1 - 0.29 * crest
          const base = crest * crown * ramp
          // A crumb is only a few centimetres wide. Use the tangent
          // at its centre, except where the pipe bends across the cap.
          const bed = surface(cx, cs, nearBank)
          point(k, cx, cs, 0.005 + base + radius * (0.53 - 0.26 * crest), -slopeX, slopeZ, 1, 1.19 + 0.32 * crest, 1, bed)
          for (let j = 0; j < 6; j++) {
            const u = Math.cos(angle + (j * Math.PI) / 3),
              v = Math.sin(angle + (j * Math.PI) / 3)
            const size = radius * lerp(0.73 + 0.58 * random(), 1, crest * 0.65)
            point(
              k + j + 1,
              cx + size * u,
              cs + size * v * 1.4,
              0.003 + base * 0.84 + random() * radius * 0.24,
              0.46 * u - slopeX,
              slopeZ - 0.46 * v,
              1,
              0.61 + 0.43 * crest,
              0.49 - 0.3 * crest,
              wall ? undefined : bed + size * (slopeX * u + slopeZ * v * 1.4),
            )
          }
        }
      }
    }
    const pushing = scrape > 0.6
    if (pushing) {
      // The same strip carries the pile pushed ahead of a sideways ski.
      // Its ridge bows downhill and the ends trail the centre.
      for (let j = 0; j < section; j++) {
        const u = j / (section - 1) * 2 - 1
        const offset = u * fan * across
        const along = 0.28 - 0.25 * u * u + random() * 0.085
        const crest = (1 - u * u) * scrape
        for (let k = 0; k < 2; k++) {
          const forward = along + (k ? 0.09 : -0.14)
          const index = band - row + j + k * section
          point(
            index,
            r.x + tx * offset + dx * forward,
            r.s + ts * offset + ds * forward,
            0.005 + k * crest * (0.036 + random() * 0.038),
            -slopeX - dx * 0.26,
            slopeZ + ds * 0.26,
            1,
            1.28,
            k * crest * ramp,
          )
          // The pile sits beyond the leading ski. Leave it raised even
          // while the snow directly beneath the boots is flattened.
          next[index * stride + 11] = 0
        }
      }
    } else {
      // A feathered deposit follows the outside cut. Keep columns ordered
      // left to right, and break the strip when the loaded edge changes.
      const pressure = T.MathUtils.smoothstep(edge, 0.07, 0.64) * speed
      // Collapse the transparent skirt on flat skis. A fully loaded
      // carve still casts its outer grains up to 1.1 m from the cut.
      const span = pressure * (0.82 + 0.28 * random())
      const startEdge = spacing + width + 0.01
      const pile = pressure * (0.38 + 0.62 * random())
      // Shift each row by a few centimetres to break up the texture repeat.
      // Adjacent segments share the entire row, including its grain phase.
      const phase = (random() - 0.5) * 0.056
      // All seven columns coincide when an unloaded ski casts no powder.
      const flatBed = pressure === 0 ? surface(r.x + tx * outside * startEdge * across,
        r.s + ts * outside * startEdge * across, nearBank) : undefined
      for (let i = 0; i < section; i++) {
        const u = spreadProfile[outside < 0 ? section - 1 - i : i]
        const offset = outside * (startEdge + span * u) * across
        const rim = Math.max(0, 1 - u * 2.4)
        const ridge = pile * (u === 0 ? 0 : 0.023 * rim + 0.016 * (1 - u))
        const tilt = outside * pile * rim * (0.12 + 0.24 * (random() - 0.5))
        const amount = u === 0 ? 0 : (0.68 * rim + 0.42 * (1 - u)) * (0.48 + 0.52 * random())
        const index = band - row + section + i
        point(
          index,
          r.x + tx * offset,
          r.s + ts * offset,
          0.005 + ridge,
          -slopeX + ds * tilt,
          slopeZ + dx * tilt,
          2 + r.time, // The band carries its birth time in the loose grain channel.
          1.04 + 0.12 * rim,
          pressure * amount,
          flatBed,
        )
        next[index * stride + 6] += phase
      }
      next.set(valid && !scraping && outside === lastSide ? prevBand : current, bandStart)
      lastSide = outside
    }
    // A crumb or the far side of a turning ski can reach the plate before
    // the boots do. Clip these contacts while still on the snow.
    const bank = nearBank && approachAt(r.x, r.s)
    if (bank && r.s < bank.start && bank.start - r.s < 2) {
      const end = bank.start - plateClearance
      for (let i = 0; i < next.length; i += stride) {
        if (-next[i + 2] <= end || Math.abs(next[i] - bank.x(end)) > bankCrest(bank)) continue
        next[i + 1] = snowHeight(next[i], end) - pressedDepth
        next[i + 2] = -end
        if (i >= row * stride) next[i + 10] = 0
        next[i + 11] = 0
      }
    }
    if (!pushing) prevBand.set(current)
    if (valid) {
      const start = cursor.value * vertices * stride
      // Keep the live end feathered. Only restore the shared row when
      // another sample continues this stroke. Air, stops and resets keep
      // the taper without needing a synthetic sample across the gap.
      if (extend) restoreTaper()
      buffer.array.set(prev, start)
      buffer.array.set(next, start + row * stride)
      for (let i = row; i < 2 * row; i++) buffer.array[start + i * stride + 10] = 0
      const pending = buffer.updateRanges
      const latest = pending[pending.length - 1]
      if (!latest || latest === taper) {
        stamps.start = start
        stamps.count = vertices * stride
        pending.push(stamps)
      } else if (start === 0 && latest.start !== 0) {
        wrapped.start = 0
        wrapped.count = vertices * stride
        pending.push(wrapped)
      } else {
        latest.count = Math.max(latest.count, start + vertices * stride - latest.start)
      }
      buffer.needsUpdate = true
      cursor.value = (cursor.value + 1) % capacity
      used = Math.min(used + 1, capacity)
    }
    draw(r.s, cursor.value, used, valid, heaping ? outside : 0)
    prev.set(freshRow)
    scraping = pushing
    x = r.x
    s = r.s
    valid = true
  }
  return Object.assign(leave, {
    impact(r: Rider) {
      if (r.feature || r.support !== 'snow') return
      landing = r.time
      landingX = r.x
      landingS = r.s
    },
  })
}
