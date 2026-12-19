import { panel } from '../scenery/prop/sign'
import { chute, flag, tie } from './banner'
import { startPad } from './start'
import { bank } from './jib'
import type { Kicker } from '../contracts'
import { center, checkpoints, gateOffset, gateTop, ground, LENGTH, obstacles } from '../course'
import { PIPE_CENTER, PIPE_LIP } from '../pipe'
import { alloy, coral, dye, ice, Parts, petrol, type Point } from './parts'

// Italic cut vinyl on the start and finish gantries and split flags.
// Coordinates are columns 0–4, rows 0–6, read from the bottom left.
const letters: Record<string, string[]> = {
  B: ['000636464333', '03434000'],
  O: ['0006464000'],
  W: ['0600234046'],
  L: ['060040'],
  P: ['0006464303'],
  E: ['46060040', '0333'],
  D: ['00063645413000'],
  G: ['460600404323'],
  S: ['460603434000'],
  T: ['0646', '2620'],
  A: ['00064640', '0343'],
  R: ['0006464303', '2340'],
  F: ['000646', '0333'],
  I: ['2620'],
  N: ['00064046'],
  H: ['0006', '4046', '0343'],
  1: ['042620', '0040'],
  2: ['064643030040'],
  3: ['06464000', '0343'],
  4: ['060343', '4640'],
  5: ['460603434000'],
}

function lettering(parts: Parts, label: string, x: number, y: number, s: number, unit: number) {
  for (let i = 0; i < label.length; i++) {
    const left = x + (i - label.length / 2) * 6.5 * unit + 0.65 * unit
    for (const path of letters[label[i]]) {
      for (let j = 2; j < path.length; j += 2) {
        const point = (at: number): [number, number, number] => {
          const v = Number(path[at + 1])
          return [left + (Number(path[at]) + v * 0.16) * unit, y + v * unit, s]
        }
        const [x1, y1] = point(j - 2)
        const [x2, y2] = point(j)
        const w = unit * 0.58
        const dx = Math.abs(y2 - y1) > Math.abs(x2 - x1) ? w : 0
        const dy = dx ? 0 : w
        parts
          .layer('fabric')
          .quad(
            ice,
            [x1 - dx, y1 - dy, s],
            [x2 - dx, y2 - dy, s],
            [x2 + dx, y2 + dy, s],
            [x1 + dx, y1 + dy, s],
          )
      }
    }
  }
}

function banner(parts: Parts, mid: number, top: number, s: number, half: number, label: string) {
  const fabric = parts.layer('fabric')
  const count = Math.ceil(half * 6)
  const point = (j: number, v: number): Point => {
    const u = (2 * j) / count - 1
    const wave = (0.034 + 0.028 * Math.sin(j * 1.34 + v * 3)) * Math.sin((v * Math.PI) / 1.48)
    return [mid + half * u, top - v, s - 0.098 - wave]
  }
  for (let j = 0; j < count; j++) {
    const stripe = (color: number, v: number, w: number) =>
      fabric.quad(color, point(j, v), point(j + 1, v), point(j + 1, w), point(j, w))
    stripe(coral, 0, 0.077)
    stripe(petrol, 0.077, 0.11)
    const color = half > 4 && (j < 6 || j >= count - 6) ? coral : petrol
    stripe(color, 0.11, 0.46)
    stripe(color, 0.46, 0.94)
    stripe(color, 0.94, 1.34)
    stripe(0x254451, 1.34, 1.36)
    stripe(coral, 1.36, 1.48)
    if (j % 4 === 1 || j === count - 1)
      for (const v of [0.061, 1.42]) {
        const p = point(j, v)
        tie(parts, p, [p[0], top - (v < 1 ? -0.055 : 1.54), s])
      }
  }
  lettering(parts, label, mid, top - 1.19, s - 0.164, 0.148)
}

export function gate(parts: Parts, s: number) {
  const mid = center(s),
    half = gateOffset(s),
    top = gateTop(s)
  if (s === 0) startPad(parts)
  const arch = s === 0 || s === LENGTH
  const metal = parts.layer('metal'),
    fabric = parts.layer('fabric')
  for (const d of [-1, 1]) {
    const x = mid + d * half,
      y = ground(x, s)
    if (arch) {
      chute(parts, s, d)
      for (const side of [-1, 1])
        parts.tube(coral, [x + side * 0.18, y - 0.2, s], [x + side * 0.18, top + 0.13, s], 0.115)
      for (let i = 0; i < 10; i++) {
        const h = top - i * 0.51,
          offset = (i % 2 ? 1 : -1) * 0.18
        metal.sleeve(alloy, [x + offset, h, s], [x - offset, h - 0.51, s], 0.052, 6)
      }
    } else {
      parts.tube(petrol, [x, y - 0.2, s], [x, top + 0.1, s], 0.169)
      const edge = x + d * 1.7
      flag(parts, x, top, s, d)
      lettering(parts, String(checkpoints.indexOf(s)), (edge + x) / 2, top - 1.8, s - 0.02, 0.22)
    }
    fabric.tube(coral, [x, y - 0.19, s], [x, y + 1.77, s], 0.58, 16)
    for (const h of [0.21, 1.35, 1.65])
      fabric.sleeve(h === 1.35 ? ice : petrol, [x, y + h, s], [x, y + h + 0.071, s], 0.596, 16)
    metal.tube(alloy, [x, top + 0.08, s], [x, top + 0.14, s], arch ? 0.49 : 0.2)
    const snow = parts.layer('snow')
    snow.cap([x, top + 0.14, s], arch ? 0.31 : 0.138, arch ? 0.147 : 0.096, 12)
    snow.cap([x, y + 1.77, s], 0.34, 0.12, 12)
    bank(parts, x, s, 0.69)
  }
  const left = mid - half,
    right = mid + half
  const snow = parts.layer('snow')
  const high = top + (arch ? 0.066 : 0.03)
  snow.ridge([left, high, s], [right, high, s], arch ? 0.103 : 0.066, arch ? 0.124 : 0.074, Math.ceil(half * 4))
  const span = arch ? half : 3.65
  snow.ridge([mid - span, top, s - 0.098], [mid + span, top, s - 0.098], 0.052, 0.048, Math.ceil(span * 6))
  parts.tube(petrol, [left, top, s], [right, top, s], arch ? 0.134 : 0.061)
  if (!arch) {
    metal.sleeve(alloy, [mid - 3.65, top - 1.49, s], [mid + 3.65, top - 1.49, s], 0.08)
    for (const side of [-1, 1]) {
      const x = mid + 3.65 * side
      metal.tube(alloy, [x, top + 0.06, s], [x, top - 1.54, s], 0.084)
      for (const h of [top, top - 1.49]) metal.tube(alloy, [x - 0.07, h, s], [x + 0.07, h, s], 0.125, 8)
    }
  } else {
    parts.tube(coral, [left, top - 1.49, s], [right, top - 1.49, s], 0.113)
    for (let i = 0; i < half * 2; i++) {
      const h = top - (i % 2) * 1.49
      metal.sleeve(alloy, [left + i, h, s], [left + i + 1, top - (1 - (i % 2)) * 1.49, s], 0.067, 6)
    }
  }
  const label =
    s === LENGTH ? 'FINISH' : ['START', 'BOWL', 'PINES', 'PIPE', 'RIDGE', 'DROP'][checkpoints.indexOf(s)]
  banner(parts, mid, top, s, arch ? half : 3.65, label)
  if (s === LENGTH) {
    // A single dye pass centred on the timing plane.
    parts.paint(dye, left, right, s - 0.34, s + 0.34)
  } else {
    parts.paint(arch ? coral : dye, mid - half, mid + half, s, s + (arch ? 0.35 : 0.15))
  }
}

export { jib } from './jib'

export function jumpPaint(parts: Parts, jump: Kicker) {
  const { x, width, lip } = jump
  const half = width / 2
  parts.paint(coral, x - half, x + half, lip - 0.32, lip)
  parts.imprint('rake', x, lip - 2.24, 2.18, 0, width - 0.7)
  for (const side of [-1, 1]) {
    parts.imprint('skis', x + side * 0.91, lip - 29, 28.7, -side * 0.57, side * 0.72)
    parts.imprint('skis', x + side * 0.39, jump.landing + 1, 12.4, side * 0.63, side * 0.78)
    parts.imprint('shovel', x + side * (half - 0.55), lip - 9.8, 9.53, 0, side * 0.48)
  }
  // Short dye strokes pick out the rising face and the far edge of the table.
  for (const side of [-1, 1]) {
    const edge = x + side * (half - 0.12)
    parts.paint(dye, edge - 0.235, edge + 0.235, lip - 12, lip - 0.36)
    parts.paint(dye, edge - 0.214, edge + 0.214, jump.landing, jump.landing + 5)
    for (let i = 0; i < 3; i++) {
      const s = lip - 20 + 2.5 * i
      const mark = x + side * (half + 0.75)
      parts.paint(dye, mark - 0.235, mark + 0.235, s, s + 1.3, -side * 0.62)
    }
  }
}

export function pipePaint(parts: Parts, start: number) {
  const sign = obstacles.find((o) => o.id === 'pipe-entry')!
  if (sign.s >= start && sign.s < start + 100) {
    const { x, s } = sign
    const y = ground(x, s)
    parts.layer('metal').tube(alloy, [x, y - 0.15, s + 0.09], [x, y + 3.25, s + 0.09], 0.16)
    parts.beam(coral, [x, y - 0.15, s], [x, y + 1.05, s], 0.44, 0.44, true)
    bank(parts, x, s, 0.58)
    parts.layer('snow').cap([x, y + 1.05, s], 0.261, 0.119)
    panel(parts, x, y + 2.55, s, 4.8, 1.4)
    lettering(parts, 'PIPE', x - 0.63, y + 2.13, s - 0.1, 0.137)
    for (const side of [-1, 1]) {
      parts.beam(
        coral,
        [x + 1.25, y + 2.55 + side * 0.46, s - 0.1],
        [x + 1.92, y + 2.55, s - 0.1],
        0.185,
        0.075,
      )
    }
    for (let i = 0; i < 4; i++) {
      const from = 1006 + 6 * i
      const left = 9 + 3.6 * i
      parts.paint(dye, left, left + 0.38, from, from + 2.6, 2.8)
      parts.paint(dye, left + 2.8, left + 3.18, from + 2.6, from + 5.2, -2.8)
    }
  }
  // A continuous stroke has only two feathered ends across all sectors.
  if (start !== 1000) return
  const from = 1050,
    to = 1360
  for (const side of [-1, 1]) {
    const x = PIPE_CENTER + side * (PIPE_LIP + 0.225)
    parts.paint(dye, x - 0.184, x + 0.184, from, to)
    for (let s = from; s < to; s += 10) {
      const tick = x + side * 0.65
      parts.paint(s % 50 ? dye : coral, tick - 0.48, tick + 0.48, s, s + 0.32)
    }
  }
}
