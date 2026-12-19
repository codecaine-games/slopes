import { grade } from './layouts'

// The pipe is cut into a single graded plane. Leave the adjoining course
// untouched outside the two approach ramps and the skirts of the decks.
export const PIPE_CENTER = 36
export const PIPE_LIP = 10
const FLAT = 4
const RADIUS = 6.25
const DECK = 13
const SKIRT = 19
const START = 1000
const END = 1410
const RAMP = 50
const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t))
const rise = (d: number) => RADIUS - Math.sqrt(RADIUS ** 2 - Math.max(0, d - FLAT) ** 2)
const depth = rise(PIPE_LIP)

export function pipeLane(x: number, s: number) {
  return s >= START && s <= END && Math.abs(x - PIPE_CENTER) <= SKIRT
}

export function pipeHeight(x: number, s: number, y: number): number {
  if (!pipeLane(x, s)) return y
  const d = Math.abs(x - PIPE_CENTER)
  const blend = smooth((SKIRT - d) / (SKIRT - DECK)) * smooth(Math.min(s - START, END - s) / RAMP)
  // The deck follows the grade below the 39 m rail bench, 1 m above piste level.
  const deck = 1 - grade * (s - 39)
  const snow = deck - depth + rise(Math.min(d, PIPE_LIP))
  return y + blend * (snow - y)
}

// Arc length is the travel coordinate across the pipe. Integrate in this
// coordinate so skis speed up downhill and slow down on the opposite wall
// without losing speed to the horizontal projection at either lip.
export function pipeSection(x: number, s: number) {
  const d = Math.abs(x - PIPE_CENTER)
  if (s < START + RAMP || s > END - RAMP || d > DECK) return
  const side = Math.sign(x - PIPE_CENTER)
  const wall = d > FLAT && d < PIPE_LIP
  const angle = wall ? side * Math.asin((d - FLAT) / RADIUS) : 0
  const arc = wall ? side * FLAT + RADIUS * angle : x - PIPE_CENTER
  return { side, d, wall, arc, dx: Math.tan(angle), ds: -grade }
}

export const lipArc = FLAT + RADIUS * Math.asin((PIPE_LIP - FLAT) / RADIUS)
export function pipeX(arc: number) {
  const d = Math.min(lipArc, Math.abs(arc))
  const run = d <= FLAT ? d : FLAT + RADIUS * Math.sin((d - FLAT) / RADIUS)
  return PIPE_CENTER + Math.sign(arc) * run
}
