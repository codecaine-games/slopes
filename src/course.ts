import type { Feature, Kicker, Obstacle } from './contracts'
import { grade, layoutFor } from './layouts'
import { activeMap } from './maps'
import { pipeHeight } from './pipe'

const layout = layoutFor(activeMap)
export const { length: LENGTH, checkpoints, center, width: pisteWidth } = layout
export const HALF_WIDTH = pisteWidth(0)
const { sideDecks, rollers, hips } = layout

function smooth(t: number) {
  return t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t)
}

export const kickers: Kicker[] = layout.ramps.map(([lip, width, height, table], i) => ({
  id: 'jump-' + (i + 1),
  x: center(lip),
  lip,
  width,
  height,
  landing: lip + table,
}))

// Quadratic takeoff. Each successive lip has a steeper tangent.
export function rampLength(jump: Kicker) {
  return (2 * jump.height) / (grade + 0.183 + (jump.height - 2.8) / 30)
}

function jumpHeight(jump: Kicker, x: number, s: number) {
  const d = s - jump.lip
  const t = s - jump.landing
  const side = Math.abs(x - jump.x) - jump.width / 2
  const wall = 4.5 + 0.14 * Math.max(0, t)
  if (side >= wall || t >= 90) return 0
  // A 12.5 cm rim carries the dye. Feather the half-metre cut back into
  // the original landing bank over 12 m beyond the rounded knuckle.
  const face = Math.max(0, Math.min(1, (side - 0.125) * 2))
  const mask = 1 - (t <= 3 ? face : t >= 15 ? smooth(side / wall)
    : face + (smooth(side / wall) - face) * smooth((t - 3) / 12))
  if (d <= 0) return mask * jump.height * Math.max(0, 1 + d / rampLength(jump)) ** 2

  // Cancel the base grade on the deck. Round the last four metres into a
  // constant fall line, easing out over 16 m to meet the original grade.
  const drop = (jump.height + grade * (jump.landing - jump.lip + 82)) / 84
  const knuckle = t < 0 ? Math.max(0, t + 4) ** 2 / 8 : t + 2
  const apron = (Math.max(0, t - 74) ** 2 / 32) * (drop - grade)
  return mask * (jump.height + grade * d - drop * knuckle + apron)
}

// Integral of a linear slope transition. The flat rail sits on a benched
// section, with a 24 m transition on each side to keep the skis planted.
function soften(d: number) {
  return d < 0 ? 0 : d < 24 ? (d * d) / 48 : d - 12
}

export function ground(x: number, s: number) {
  return pipeHeight(x, s, terrain(x, s))
}

function terrain(x: number, s: number) {
  const offset = x - center(s)
  const edge = Math.abs(offset)
  // Bench for the flat bar, then a sustained 55% pitch below the pipe exit.
  let y = -grade * s + grade * (soften(s - 680) - soften(s - 719))
  y -= 0.16 * (soften(s - 1526) - soften(s - 1676))
  // Indexed reads avoid constructing destructuring iterators per snow sample.
  for (let i = 0; i < rollers.length; i++) {
    const roller = rollers[i]
    const crest = roller[0], radius = roller[1], amplitude = roller[2]
    if (Math.abs(s - crest) < radius) y += amplitude * (1 - smooth(Math.abs(s - crest) / radius))
  }
  for (let i = 0; i < kickers.length; i++) {
    const jump = kickers[i]
    if (s > jump.lip - 20 && s < jump.landing + 90) y += jumpHeight(jump, x, s)
  }
  if (edge <= 3) return y
  for (let i = 0; i < sideDecks.length; i++) {
    const side = sideDecks[i]
    const start = side[2], length = side[3], dx = side[4]
    if (s < start - 8 || s > start + length + 7) continue
    const pad = smooth((s - start + 8) / 7) * smooth((start + length + 7 - s) / 6)
    y += 0.42 * pad * smooth((3.1 - Math.abs(x - center(start) - dx)) / 1.8)
  }
  for (let i = 0; i < hips.length; i++) {
    const crest = hips[i][0], dx = hips[i][1]
    const d = s - crest
    if (d > -7 && d < 16) {
      y += 2.15 * smooth((3.5 - Math.abs(offset - dx)) / 3.5) * smooth(1 + d / 7) * smooth(1 - d / 16)
    }
  }

  const width = pisteWidth(s)
  const bank = layout.bank(s)
  const berm = 0.5 + 0.105 * Math.max(0, Math.sign(offset) * bank)
  y += berm * smooth((edge - 3) / (width - 2))
  // Leave a smooth traverse from the park to the halfpipe decks.
  const rough = edge - width - pipeApron(s, width) * smooth((x - 12) / 5)
  if (rough <= 0) return y
  return (
    y +
    smooth(rough / 15) *
      (1.4 +
        rough * (0.25 + 0.12 * Math.sin(0.046 * s + x * 0.064)) +
        1.6 * Math.sin(x * 0.24 - s * 0.13) +
        0.6 * Math.sin(x * 0.46 + s * 0.235))
  )
}

function deck(
  id: string,
  kind: Feature['kind'],
  start: number,
  length: number,
  width: number,
  lift: number,
  offset = 0,
): Feature {
  const x = center(start) + offset
  const entry = ground(x, start) + lift
  const slope = (ground(x, start + length) + lift - entry) / length
  return {
    id,
    kind,
    start,
    end: start + length,
    width,
    x: () => x,
    y: (s) =>
      entry + slope * (s - start) + (id === 'kink' ? 0.085 * Math.min(s - start, start + length - s) : 0),
  }
}

export const features: Feature[] = [
  ...layout.mainDecks.map((args) => deck(...args)),
  ...sideDecks.map(([id, kind, start, length, dx, width]) =>
    deck('side-' + id, kind, start, length, width, kind === 'box' ? 0.57 : 0.72, dx),
  ),
]

// The bank is separate from the piste grade, like the deck above it.
// The shoulders and short back slope let a missed approach run out.
export const approachLength = 6
export const approachRunout = 2
// A ski must overlap the steel or the box. The snow apron is wider.
export const captureWidth = (f: Feature) => f.width / 2 + (f.kind === 'rail' ? 0.18 : 0)
export const bankCrest = (f: Feature) => f.width / 2 + (f.kind === 'rail' ? 0.5 : 0.15)
export const bankWidth = (f: Feature) => bankCrest(f) + 1
export function deckBank(f: Feature, x: number, s: number, snow = ground(x, s)) {
  const d = s - f.start
  const across = smooth(bankWidth(f) - Math.abs(x - f.x(s)))
  const along = d < 0 ? smooth(1 + d / approachLength) : smooth(1 - d / approachRunout)
  return snow + Math.max(0, f.y(s) - snow) * across * along
}

export function approachAt(x: number, s: number) {
  for (let i = 0; i < features.length; i++) {
    const f = features[i]
    if (s > f.start - approachLength && s < f.start + approachRunout && Math.abs(x - f.x(s)) < bankWidth(f))
      return f
  }
}

export function snowHeight(x: number, s: number) {
  const approach = approachAt(x, s)
  return approach ? deckBank(approach, x, s) : ground(x, s)
}

export const gateOffset = (s: number) => (s === 0 ? 6 : Math.min(12, pisteWidth(s) - 1))
export function gateTop(s: number) {
  return ground(center(s), s) + (s === 0 || s === LENGTH ? 6.65 : 5.9)
}

export const chuteLength = 14
export function chuteOffset(s: number) {
  return s < LENGTH / 2 ? gateOffset(0) + s / 5 : gateOffset(LENGTH) + (LENGTH - s) / 5
}
export const obstacles: Obstacle[] = []
function place(id: string, kind: Obstacle['kind'], s: number, dx: number, radius: number, height: number) {
  const x = center(s) + dx
  if (s + radius >= 1000 && s - radius <= 1410 && x + radius >= 17 && x - radius <= 55) return
  obstacles.push({ id, kind, s, x, radius, height })
}

if (activeMap === 'sundial-cut') place('target', 'rock', 650, 5, 1.25, 1.55)
for (const f of features) {
  const spans = Math.ceil((f.end - f.start - 2) / 4)
  for (let i = 0; i <= spans; i++) {
    const s = f.start + 1 + ((f.end - f.start - 2) * i) / spans
    const x = f.x(s)
    obstacles.push({
      id: f.id + '-' + i,
      kind: 'post',
      featureId: f.id,
      x,
      s,
      radius: 0.1,
      height: f.y(s) - ground(x, s),
    })
  }
}

let seed = 48271
function random() {
  seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
  return seed / 4294967296
}

// Exposed granite at the inside of the bends, with smaller broken blocks below.
for (const [crest, side, height] of [
  [39, -1, 5],
  [94, 1, 4],
  [157, -1, 6],
  [308, 1, 7],
  [423, -1, 5],
  [580, 1, 6],
  [675, -1, 4],
  [776, 1, 5],
  [891, -1, 5],
  [1086, -1, 7],
  [1208, -1, 5],
  [1366, -1, 6],
  [1514, 1, 5],
  [1671, -1, 6],
  [1840, 1, 5],
]) {
  for (let i = 0; i < 5; i++) {
    const s = crest + i * 3
    const h = height * (1 - i * 0.17)
    const radius = h * 0.8
    place('granite-' + crest + '-' + i, 'rock', s, side * (pisteWidth(s) + radius + 1.7), radius, h)
  }
}

// Flare the right shoulder before the entry and taper it over the runout.
function pipeApron(s: number, width: number) {
  if (s <= 945 || s >= 1500) return 0
  return smooth((s - 945) / 55) * smooth((1500 - s) / 90) * (57 - center(s) - width)
}

export function boundary(s: number, side: number, inset: number) {
  // Route the right net around the halfpipe. Keep the traverse open.
  const width = pisteWidth(s)
  return side * (width + inset) + (side === 1 ? pipeApron(s, width) : 0)
}

for (const side of [-1, 1]) {
  for (const s of [...checkpoints, LENGTH]) {
    const dx = side * gateOffset(s)
    place('gate-' + s + '-' + side, 'post', s, dx, 0.29, gateTop(s) - ground(center(s) + dx, s))
  }
  for (let i = 1; i <= chuteLength; i++) {
    for (const s of [i, LENGTH - i])
      place('chute-' + s + '-' + side, 'post', s, side * chuteOffset(s), 0.28, 1.12)
  }
  // Tight stands flank the timber chute. Breaks elsewhere reveal the valley.
  for (let glade = -50; glade < LENGTH + 80; glade += 40 + random() * 36) {
    const timber = glade > 560 && glade < 935
    const near = timber ? 1 : 2 + random() * 7
    for (let i = 0; i < (timber ? 44 : 31); i++) {
      const rock = random() < 0.18
      const h = rock ? 0.9 + random() * 3.7 : 4 + random() * 11
      const s = glade + random() * (timber ? 59 : 41)
      const radius = rock ? h * 0.76 : h * 0.04
      const dx = boundary(s, side, near + radius + random() ** 2 * (timber ? 32 : 54))
      place('glade-' + obstacles.length, rock ? 'rock' : 'tree', s, dx, radius, h)
    }
  }
  for (let s = 16; s < LENGTH; s += 16) {
    if ((activeMap === 'sundial-cut' && Math.abs(s - 650) < 7) || [...checkpoints, LENGTH].some((g) => Math.abs(g - s) < 6)) continue
    place('edge-' + obstacles.length, 'pole', s, boundary(s, side, -0.55), 0.09, 2.2)
  }
  for (const [start, end] of [
    [20, 58],
    [110, 206],
    [256, 300],
    [358, 416],
    [466, 534],
    [592, 636],
    [688, 720],
    [782, 838],
    [882, 928],
    [965, 992],
    [1070, 1150],
    [1250, 1318],
    [1424, 1470],
    [1526, 1568],
    [1638, 1688],
    [1720, 1770],
    [1832, 1880],
  ]) {
    for (let s = start; s <= end; s += 2) {
      place('net-' + side + '-' + s, 'fence', s, boundary(s, side, 0.55), 0.84, 1.45)
    }
  }
}
const signs = [
  ...kickers.map((j) => j.lip - 35),
  ...features.filter((f) => !f.id.startsWith('side-')).map((f) => f.start - 23),
]
for (const [i, s] of signs.entries()) {
  const inset = Math.min(8.5, pisteWidth(s) - 1.7)
  place('sign-' + i, 'sign', s, (i % 2 ? -1 : 1) * inset, 0.27, 2.6)
}
for (const x of [-31, 41]) {
  const s = 396 + 0.25 * x
  place('lift-' + x, 'post', s, x - center(s), 0.7, 16)
}
place('pipe-entry', 'post', 985, 10, 0.22, 3.25)
obstacles.sort((a, b) => a.s - b.s)
