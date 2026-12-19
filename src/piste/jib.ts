import { Vector3 } from 'three'
import type { Feature } from '../contracts'
import { approachLength, approachRunout, bankWidth, bankCrest, deckBank, ground, obstacles } from '../course'
import { materials } from '../scenery/prop/materials'
import { alloy, coral, dye, ice, type Layer, Parts, petrol, type Point, variation } from './parts'

type Section = [number, number]
const zinc = 0x8999a0

// Only the two existing deck batches supply vDeck to the light pass.
for (const material of [materials.metal, materials.plastic]) {
  material.defines = { ...material.defines, PARK_DECK: 1 }
}

/** An irregular collar follows the snow grade rather than hovering on the
 * downhill side of a base plate. */
export function bank(parts: Parts, x: number, s: number, r: number) {
  const n = r === 0.48 ? 6 : 12
  parts.layer('snow').patch(0xfffafd, n, (i, j) => {
    const u = (2 * i) / n - 1,
      v = (2 * j) / n - 1
    const X = x + u * r * 1.3,
      S = s + v * r
    const grains = 0.017 * Math.sin(14 * u + S) * Math.cos(23 * v + x) + 0.023 * Math.sin(11 * v + 9 * u)
    // Turn the bank back into the piste before the edge of the grid.
    // A steep cut here leaves a dark polygon around a sunlit post.
    const radius = Math.hypot(u, v) + 0.04 * Math.cos(6 * u + 5 * v + s)
    const rim = Math.max(0, 1 - radius * radius)
    const drift = 0.31 + grains + 0.045 * Math.sin(9 * u + s) * Math.cos(v * 7)
    const h = drift * rim * rim - 0.014 - 0.14 * Math.max(0, radius - 0.86)
    return [X, ground(X, S) + r * h, S]
  })
}

// Separate blade strokes meet on a continuous rolled lip. The foot of the
// cut must advance monotonically around the pocket, even at the corners.
function cutFace(snow: Layer, x: number, start: number, rim: Point[]) {
  const grade = ground(x, start + 1) - ground(x, start)
  let run = 2048
  const wall = rim.map((top, i) => {
    const [u, y, s] = top
    if (i) run += Math.hypot(u - rim[i - 1][0], s - rim[i - 1][2])
    const seed = variation(u, s)
    const dx = (x - u) * (.23 + .08 * seed)
    const ds = .34 * Math.max(0, 1 - (s - start) / .95)
    const bottom = ground(u + dx, s + ds) - .026
    const drop = Math.max(.01, y - bottom + grade * ds)
    const at = (t: number, depth: number): Point =>
      [u + t * dx, y - depth * drop + grade * t * ds, s + t * ds]
    // A ghost row supplies the upward tangent where the blade broke
    // through the crown. The middle section stays nearly upright.
    const column = [at(-.32, 0), top, at(.12, .05 + .03 * seed),
      at(.22 + .12 * seed, .27), at(.62 + .08 * seed, .81), at(1, 1)]
    return { column, run }
  })
  snow.patch(0xffffff, 4, (i, j) =>
    wall[Math.max(0, Math.min(wall.length - 1, i))].column[Math.min(5, j + 1)],
    wall.length - 1, undefined, (i, j) => {
      const { column, run } = wall[i]
      const p = column[j + 1]
      return [run, column[1][1] - p[1] + grade * (p[2] - column[1][2])]
    })

  // The shovel pushes a low drift against the back wall. Small rounded
  // clumps collect at its edges and along the base of each side cut.
  const s = start + .49
  snow.mound([x, ground(x, s), s], .48, .09, grade, 9)
  for (const side of [-1, 1]) {
    for (let j = 0; j < 5; j++) {
      const seed = variation(x + side, start + j)
      const u = x + side * (.26 + .13 * Math.min(1, j) + .07 * seed)
      const z = start + .36 + .14 * j + .06 * seed
      const r = .04 + .02 * seed
      const y = ground(u, z) + (j === 0 ? .05 : j === 1 ? .018 : 0)
      snow.mound([u, y, z], r, .95 * r, grade, 7)
      snow.mound([u - side * r, y, z + .044], r * .58, .46 * r, grade, 5)
    }
  }
}

// A folded sled follows the piste grade. The longer first plate spreads
// load down the entry pocket without cutting back the skiable shoulder.
function shoe(parts: Parts, x: number, s: number, under: number, first: boolean, half: number) {
  const metal = parts.layer('metal'), snow = parts.layer('snow')
  const y = ground(x, s)
  const grade = ground(x, s + .5) - ground(x, s - .5)
  const rise = first ? .13 : .066
  const from = -.1, to = first ? .815 : .32
  const at = (u: number, v: number, h = 0): Point => [x + u, y + grade * v + rise + h, s + v]
  const corners = [[-half, from], [half, from], [half, to], [-half, to]]
  metal.quad(zinc, at(-half, from), at(half, from), at(half, to), at(-half, to))
  for (let i = 0; i < 4; i++) {
    const [u, v] = corners[i], [a, b] = corners[(i + 1) % 4]
    // A bright ground edge above the dark steel return.
    metal.quad(alloy, at(u, v), at(a, b), at(a, b, -.012), at(u, v, -.012))
    metal.quad(0x344853, at(u, v, -.012), at(a, b, -.012), at(a, b, -.054), at(u, v, -.054))
    // Pack the foot into the snow. Two rings carry occlusion out from
    // the underside even when the whole feature is in tree shadow.
    const base = (dx: number, ds: number, outer: boolean) => {
      const k = outer ? .11 + .13 * variation(s + dx, ds) : -.012
      return at(dx + Math.sign(dx) * k, ds + Math.sign(ds) * k, outer ? -rise - .015 : -.044)
    }
    snow.quad(0xffffff, base(u, v, false), base(u, v, true), base(a, b, true), base(a, b, false),
      undefined, undefined, 0, 0, [.29, 1, 1, .29])
  }
  for (const side of [-1, 1]) {
    const u = side * .23
    metal.tube(alloy, at(u, 0), at(u, 0, .034), .068, 6)
    if (first) metal.tube(alloy, at(side * .33, to - .074), at(side * .33, to - .074, .034), .068, 6)
    // Welded cheek and triangular gusset carry the upright into the shoe.
    const edge = side * .101
    const tip = at(edge, .09, .094)
    metal.quad(0x526873, at(edge, -.09), at(edge, .09), [x + edge, under, s + .09], [x + edge, under, s - .09])
    metal.quad(alloy, at(edge, .09), at(side * .156, .09), tip, tip)
    metal.quad(zinc, at(edge, .09), at(edge, .253), tip, tip)
  }
  const side = variation(s, x) > .5 ? 1 : -1
  snow.mound(at(side * .129, from + .017), first ? .058 : .068, .033, grade, first ? 10 : 5)
  if (first) {
    const d = .11 + .09 * variation(x, s)
    snow.mound(at(.14, d), .036, .025, grade, 9)
    snow.mound(at(.176, d + .016), .02, .015, grade, 7)
    snow.mound(at(.124, d + .034), .018, .012, grade, 6)
    snow.mound(at(side * .159, from + .043), .032, .023, grade, 7)
  }
  snow.mound(at(-side * (half + .045), to, -rise), .108, .058, grade, 6)
}

// Extrude each cross section vertically below the exact collision surface.
// Vertical end cuts keep both the kink and the two ends at their true stations.
export function jib(parts: Parts, f: Feature) {
  const x = f.x(f.start),
    half = f.width / 2
  const crest = bankCrest(f)
  const toe = bankWidth(f)
  // Concentrate samples on the curved shoulders, the short runout and
  // the last 12 cm of snow. The leading strip exposes the metal return
  // without dropping the snow below the skis by more than 2 cm.
  const roll = [0, .11, .255, .42, .59, .75, .89, 1, 1.1]
  const stations = [-.12, -.034, 0, .12, .24, .43, .68, .97, 1.26, 1.53, 1.77, 1.93, approachRunout, 2.1]
  const snowLayer = parts.layer('snow')
  const slot = f.kind === 'rail' && !f.id.startsWith('side-') ? { left: 7, right: 13, row: 12 } : undefined
  const profile = (i: number, j: number): Point => {
    const col = Math.abs(i - 10)
    let offset = col <= 3 ? crest * col / 3 : crest + roll[col - 3]
    let d = j < 12 ? -approachLength + j * .49 : stations[j - 12]
    if (slot && col === 4 && j >= 11 && j <= 15) offset = crest + .077
    if (slot && col <= 3 && j >= slot.row) {
      // Round the two shovel cuts into the sides of the recess. Leave
      // both miss slopes outside the capture width unchanged.
      const nick = variation(i + f.start, j)
      const t = Math.max(0, 1 - (d + .12) / .65)
      offset *= 1 - .22 * t * t - .055 * nick
      d += t * (.018 + .112 * (col / 3) ** 3 + .021 * nick + (col === 0 ? .059 : 0))
    }
    const u = x + Math.sign(i - 10) * offset
    const s = f.start + d
    const snow = ground(u, s)
    const height = deckBank(f, u, s, snow)
    const edge = Math.max(0, Math.min(1, (offset - crest + .12) * 4))
    const pressed = .002 + .006 * Math.max(0, 1 - offset / crest)
      + .0048 * Math.max(0, 1 - Math.abs(offset - crest) * 8)
      + (d > 1.2 && offset <= crest ? .0024 : 0)
    const chip = variation(i, s)
    const pat = .009 * (chip - .42) * edge
    const notch = Math.max(0, Math.min(1, 1 - (Math.abs(d - .043) - .045) / .14))
    const scrape = (slot ? .008 : .0175) - .001 * Math.cos(32 * u)
    const cut = pressed + notch * (1 - edge) * (scrape - pressed)
    return [u, height - cut + pat - Math.max(0, .006 + .009 * chip - (height - snow)), s]
  }
  snowLayer.patch(0xffffff, 24, profile, 20, { x, start: f.start, crest, slot })
  if (slot) {
    const rim: Point[] = []
    for (let j = 24; j > slot.row; j--) rim.push(profile(slot.left, j))
    for (let i = slot.left; i <= slot.right; i++) rim.push(profile(i, slot.row))
    for (let j = slot.row + 1; j <= 24; j++) rim.push(profile(slot.right, j))
    cutFace(snowLayer, x, f.start, rim)
  }
  const box = f.kind === 'box'
  const round = ['down', 'side-starter', 'side-pro', 'side-high', 'side-last'].includes(f.id)
  const metal = parts.layer('metal'),
    plastic = parts.layer('plastic')
  const at = ([side, depth]: Section, s: number): Point => [x + side, f.y(s) - depth, s]
  const spans = f.id === 'kink' ? 2 : 1
  for (let i = 0; i < spans; i++) {
    const a = f.start + (i * (f.end - f.start)) / spans,
      b = a + (f.end - f.start) / spans
    const panel = (
      layer: Layer,
      color: number,
      p: Section,
      q: Section,
      from = a,
      to = b,
      angles?: [number, number],
    ) => {
      const w = Math.hypot(q[0] - p[0], q[1] - p[1]),
        v = (to - from) * 0.69
      const u = round ? Math.atan2(p[0], half - p[1]) * half : p[0] + p[1]
      const slope = (f.y(to) - f.y(from)) / (to - from)
      const normal = (angle: number) =>
        new Vector3(Math.sin(angle), Math.cos(angle), slope * Math.cos(angle)).normalize()
      // Negative width marks bare trim without giving it the wax tracks
      // of the positive-width riding surface.
      const deck = (p[1] === 0 && q[1] === 0) || (round && layer === metal)
      const trim = layer === metal && Math.max(p[1], q[1]) <= 0.052
      layer.quad(
        color,
        at(p, from),
        at(q, from),
        at(q, to),
        at(p, to),
        [
          [u, 0],
          [u + w, 0],
          [u + w, v],
          [u, v],
        ],
        angles ? [normal(angles[0]), normal(angles[1])] : undefined,
        deck ? half : trim ? -half : 0,
        f.end,
      )
    }
    // Fold the front plate over the first 12 cm of the deck. Split the
    // actual panels, so the join stays flush even on the round section.
    const strip = (...args: Parameters<typeof panel>) => {
      const [layer, color, p, q, from = a, to = b, angles] = args
      if (from === f.start && ((p[1] === 0 && q[1] === 0) || (round && layer === metal))) {
        panel(metal, 0x637780, p, q, from, from + .019, angles)
        panel(metal, 0xc8d4d6, p, q, from + .019, from + .108, angles)
        panel(metal, 0x3a505b, p, q, from + .108, from + .12, angles)
        panel(layer, color, p, q, from + .12, to, angles)
      } else if (slot && layer === parts && from === f.start) {
        // The plug wraps around the painted sides beneath the polished rim.
        panel(layer, coral, p, q, from, from + .105, angles)
        panel(layer, petrol, p, q, from + .105, to, angles)
      } else panel(...args)
    }
    if (box) {
      const edge = half - 0.058
      let start = a
      while (start < b) {
        const end = Math.min(start + 2.45, b),
          seam = end < b ? 0.008 : 0
        strip(plastic, 0xeff6f6, [-edge, 0], [edge, 0], start, end - seam)
        if (seam) strip(plastic, 0x798996, [-edge, 0], [edge, 0], end - seam, end)
        start = end
      }
      strip(parts, petrol, [-half + 0.04, 0.43], [half - 0.04, 0.43])
      for (const d of [-1, 1]) {
        const side = d * half,
          inner = side - d * 0.058,
          skin = side - d * 0.045
        strip(metal, alloy, [inner, 0], [side - d * 0.012, 0])
        strip(metal, zinc, [side - d * 0.012, 0], [side, 0.012])
        strip(metal, alloy, [side, 0.012], [side, 0.047])
        strip(parts, petrol, [side, 0.047], [side, 0.091])
        strip(parts, petrol, [side, 0.091], [skin, 0.098])
        strip(parts, coral, [skin, 0.098], [skin, 0.385])
        strip(parts, petrol, [skin, 0.385], [skin, 0.43])
        const panels = Math.ceil((b - a) / 2.6)
        for (let j = 0; j <= panels; j++) {
          const s = a + 0.026 + ((b - a - 0.052) * j) / panels
          strip(parts, petrol, [skin + d * 0.008, 0.093], [skin + d * 0.008, 0.41], s - 0.024, s + 0.024)
          for (const depth of [0.13, 0.36])
            metal.tube(alloy, at([skin, depth], s), at([skin + d * 0.016, depth], s), 0.031, 6)
        }
      }
    } else if (round) {
      const arc = (j: number): Section => [
        half * Math.sin((j * Math.PI) / 24),
        half * (1 - Math.cos((j * Math.PI) / 24)),
      ]
      for (let j = -24; j < 24; j++) {
        // Polish is concentrated along the crown. Darker shoulders remain
        // where the edge of a ski only brushes the paint on a boardslide.
        const distance = Math.abs(j + 0.5)
        const tint = distance < 2 ? 0xe2e8ea : distance < 5 ? alloy : distance < 6 ? zinc : petrol
        strip(distance < 6 ? metal : parts, tint, arc(j), arc(j + 1), a, b, [
          (j * Math.PI) / 24,
          ((j + 1) * Math.PI) / 24,
        ])
      }
    } else {
      const w = half - 0.018
      strip(metal, alloy, [-w, 0], [-w + 0.021, 0])
      strip(metal, 0xd2dce0, [-w + 0.021, 0], [w - 0.021, 0])
      strip(metal, alloy, [w - 0.021, 0], [w, 0])
      strip(parts, petrol, [-w, 0.32], [w, 0.32])
      for (const d of [-1, 1]) {
        const edge = d * half
        if (d === 1) {
          strip(metal, alloy, [w, 0], [edge - 0.005, 0.006], a, b, [0, 0.78])
          strip(metal, alloy, [edge - 0.005, 0.006], [edge, 0.018], a, b, [0.78, Math.PI / 2])
        } else {
          strip(metal, alloy, [edge, 0.018], [edge + 0.005, 0.006], a, b, [-Math.PI / 2, -0.78])
          strip(metal, alloy, [edge + 0.005, 0.006], [-w, 0], a, b, [-0.78, 0])
        }

        strip(parts, petrol, [edge, 0.018], [edge, 0.048])
        strip(metal, zinc, [edge, 0.048], [edge, 0.052])
        strip(parts, petrol, [edge, 0.052], [edge, 0.305], a, b === f.end ? b - 0.72 : b)
        strip(metal, zinc, [edge, 0.305], [w * d, 0.32])
        if (b === f.end) strip(parts, coral, [edge, 0.052], [edge, 0.305], b - 0.72, b)
      }
    }
  }
  // End plates sit inside the exposed rim of the hollow section.
  for (const d of [-1, 1]) {
    const s = d < 0 ? f.start : f.end
    const depth = box ? 0.43 : round ? f.width : 0.32
    const contour: Section[] = round
      ? Array.from({ length: 48 }, (_, i) => [
          half * Math.sin((i * Math.PI) / 24),
          half * (1 - Math.cos((i * Math.PI) / 24)),
        ])
      : [
          [-half + 0.018, 0],
          [half - 0.018, 0],
          [half, 0.018],
          [half, depth - 0.018],
          [half - 0.018, depth],
          [-half + 0.018, depth],
          [-half, depth - 0.018],
          [-half, 0.018],
        ]
    const inset = ([u, v]: Section): Section => [u * (1 - 0.014 / half), 0.014 + v * (1 - 0.028 / depth)]
    for (let j = 0; j < contour.length; j++) {
      const p = contour[j],
        q = contour[(j + 1) % contour.length],
        P = inset(p),
        Q = inset(q)
      metal.quad(zinc, at(p, s), at(q, s), at(Q, s), at(P, s))
      metal.quad(alloy, at(P, s), at(Q, s), at(Q, s - d * 0.007), at(P, s - d * 0.007))
      const mid = at([0, depth / 2], s - d * 0.007)
      parts.quad(box ? petrol : coral, at(P, s - d * 0.007), at(Q, s - d * 0.007), mid, mid, [
        P,
        Q,
        [0, depth / 2],
        [0, depth / 2],
      ])
    }
    if (box) {
      // Reflective corner flashes and a narrow folded return, recessed
      // below the deck. Keep the leading edge clear of protruding studs.
      for (const side of [-1, 1]) {
        const face = (u: number, h: number) => at([side * (half - u), h], s - d * 0.004)
        for (const offset of [0.16, 0.276]) {
          plastic.quad(
            offset === 0.16 ? coral : ice,
            face(offset, 0.32),
            face(offset + 0.065, 0.32),
            face(offset + 0.15, 0.11),
            face(offset + 0.085, 0.11),
          )
        }
        metal.quad(zinc, face(0.024, 0.044), face(0.035, 0.044), face(0.035, 0.386), face(0.024, 0.386))
      }
      metal.quad(
        alloy,
        at([0.025 - half, 0.018], s),
        at([half - 0.025, 0.018], s),
        at([half - 0.025, 0.041], s),
        at([0.025 - half, 0.041], s),
      )
      for (const offset of [-1, 1])
        for (const h of [0.1, 0.32]) {
          const side = offset * (half - 0.084)
          metal.tube(alloy, at([side, h], s - d * 0.014), at([side, h], s), 0.032, 6)
        }
    } else {
      // Captive socket heads on the two recessed rail plugs.
      for (const side of [-1, 1]) {
        const center: Section = [side * half * 0.59, depth / 2]
        metal.tube(zinc, at(center, s - d * 0.009), at(center, s), 0.032, 8)
        metal.tube(0x1c2932, at(center, s), at(center, s + d * 0.001), 0.015, 6)
      }
    }
  }

  for (const post of obstacles) {
    if (post.featureId !== f.id) continue
    const s = post.s,
      y = ground(x, s),
      under = f.y(s) - (box ? 0.4 : round ? f.width - 0.04 : 0.28)
    parts.beam(petrol, [x, y - 0.15, s], [x, under, s], post.radius * 2, 0.18)
    if (slot) {
      shoe(parts, x, s, under, s === f.start + 1, f.id === 'flat' ? .43 : .4)
      continue
    }
    metal.beam(zinc, [x, y - 0.07, s], [x, y + 0.05, s], 0.52, 0.28)
    for (const side of [-1, 1]) {
      const u = x + 0.23 * side
      metal.tube(alloy, [u, y + 0.05, s], [u, y + 0.078, s], 0.055, 6)
      if (under > y + 0.12)
        metal.beam(zinc, [x + side * 0.092, y + 0.05, s], [x + side * 0.092, under, s], 0.017, 0.186)
    }
    bank(parts, x, s, 0.48)
    const side = Math.sin(s * 175) > 0 ? 1 : -1
    snowLayer.mound([x + side * .28, y, s], .27, .115,
      ground(x, s + .5) - ground(x, s - .5))
  }
  for (const side of [-1, 1]) {
    const edge = x + side * (crest + .12)
    const drift = side * Math.sin(f.start) * 0.21
    const path = x + side * (half + 0.72)
    parts.imprint('boots', x + side * (toe + .62), f.start - 5.4 + side * .44, 8.2, -side * .31 + drift, side * .58)
    parts.imprint('boots', path, f.end - 2.1 - side * 0.32, 6.1, side * 0.84 - drift, -side * 0.5)
    parts.imprint('shovel', x + side * (toe + .05), f.start - 4.6 + side * .37, 6.3, side * .08, side * .5)
    parts.imprint('shovel', x + side * (half + .18), f.start + 1.8, f.end - f.start - .9, 0, side * .52)
    parts.imprint('skis', x + side * 0.19 + drift, f.start - 8 + side * 0.25, 3.7, -drift, side * 0.43)
    parts.imprint('skis', x + side * 0.13, f.end - 0.08 + side * 0.23, 9.4, side * 0.37 + drift, side * 0.56)
    // Throw the cuttings down the shoulder into small groups near its foot.
    for (let j = 0; !slot && j < 8; j++) {
      const seed = variation(x + side * j, f.start)
      const s = f.start + .58 - .64 * j + .52 * (seed - .5)
      const u = x + side * (toe + .08 + .16 * Math.sin(s * 35))
      const r = .083 + .14 * variation(u, s)
      const grade = ground(u, s + .5) - ground(u, s - .5)
      snowLayer.mound([u, ground(u, s), s], r, r * (.29 + .24 * seed), grade, 6)
      if (seed < .42) continue
      const v = u + side * r * .86
      snowLayer.mound([v, ground(v, s), s - .067], r * .47, r * .29, grade, 5)
    }
    // Continue the sprayed shoulder stripe over the groom under the toe.
    parts.paint(dye, edge - .12, edge + .12, f.start - 7, f.start - 4.5)
  }
}
