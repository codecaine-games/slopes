import { layoutFor } from '../layouts'
import type { MapId } from '../maps'

const summit = 74
const drop = 532
const landmarks: Record<MapId, [name: string, station: number, edge: number, offset: number][]> = {
  'sundial-cut': [['PARK BOWL', 319, 690, 34], ['TIMBER', 820, 137, 38], ['PIPE RIDGE', 1235, 571, 33]],
  bluebird: [['SUN BOWL', 246, 651, 31], ['MEADOW', 490, 92, 46], ['CRUISER', 1175, 86, 34]],
  razorback: [['THE CHUTE', 405, 584, 10], ['HIGH WIRE', 815, 675, 30], ['KNIFE EDGE', 1450, 113, 27]],
}

// Project the run onto the mountainside. Soften the short straight sections
// around the lips so that turns still read at the scale of a resort map.
function project(id: MapId) {
  const layout = layoutFor(id)
  const station = (s: number) => Math.round(drop * s / layout.length)
  const center = Array.from({ length: drop + 1 }, (_, i) => layout.center(layout.length * i / drop))
  const bends = center.map((_, i) => {
    let x = 0
    for (let j = -31; j <= 31; j++) x += (32 - Math.abs(j)) * center[Math.max(0, Math.min(drop, i + j))]
    return x / 1024
  })
  const scale = (id === 'razorback' ? 235 : 212) / Math.max(1, Math.max(...bends) - Math.min(...bends))
  const slope = id === 'bluebird' ? -124 : id === 'razorback' ? 70 : 111
  const trail = bends.map((bend, i) => {
    const t = i / drop
    const x = 360 + slope * (0.5 - t) + bend * scale
    const radius = 13 + layout.width(t * layout.length) * (1.1 + 0.67 * t)
    return { x, y: summit + i, radius }
  })
  return { layout, trail, at: (s: number) => trail[station(s)] }
}

/** Paint the chooser illustration once per selection. Coordinates are in print points at 2×. */
export function drawTrailMap(canvas: HTMLCanvasElement, id: MapId): void {
  canvas.width = 1440
  canvas.height = 1360
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.scale(2, 2)
  ctx.lineJoin = 'round'
  ctx.lineCap = 'round'
  const { layout, trail, at } = project(id)
  const expert = id === 'razorback'
  const easy = id === 'bluebird'
  let seed = easy ? 112 : expert ? 45 : 827
  const random = () => ((seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296)
  const style = getComputedStyle(canvas)
  const brand = (name: string) => style.getPropertyValue('--game-' + name).trim()
  const ink = brand('ink'), paper = brand('paper'), fuse = brand('fuse'), spark = brand('spark'), ice = brand('ice')
  const fade = (y: number, end: number, a: string, b: string) => {
    const tint = ctx.createLinearGradient(0, y, 0, end)
    tint.addColorStop(0, a)
    tint.addColorStop(1, b)
    return tint
  }
  const fill = (paint: string | CanvasGradient, path: string | Path2D) => {
    ctx.fillStyle = paint
    ctx.fill(typeof path === 'string' ? new Path2D(path) : path)
  }
  const line = (paint: string, width: number, path: string | Path2D) => {
    ctx.lineWidth = width
    ctx.strokeStyle = paint
    ctx.stroke(typeof path === 'string' ? new Path2D(path) : path)
  }
  const place = (x: number, y: number, w: number, h = w) => {
    ctx.save()
    ctx.translate(x, y)
    ctx.scale(w, h)
  }

  // Distant divide, morning sun and the two faces of each nearer summit.
  fill(fade(0, 103, expert ? '#3855a6' : easy ? '#0ba6e8' : '#429de3', easy ? '#eaffff' : expert ? '#f1c6b8' : '#ffd599'), 'M0 0H720V200H0Z')
  const sun = new Path2D()
  const sx = easy ? 473 : 193
  const glow = ctx.createRadialGradient(sx, 54, 28, sx, 54, 127)
  glow.addColorStop(0, '#fff4beb8')
  glow.addColorStop(1, '#ffdb8e00')
  fill(glow, 'M0 0H720V150H0Z')
  sun.arc(sx, 54, 33, 0, Math.PI * 2)
  fill(fade(22, 78, '#fffde1', spark), sun)
  fill('#fffeebbe', 'M0 41L124 36 91 41 232 44 0 48M406 22L720 11V18L551 22 590 25M130 60L338 49 310 55 388 56')
  for (let x = -30; x < 790; x += 25 + random() * 40) {
    const y = 45 + random() * 33
    place(x, y, 0.5 + random() * 0.6)
    fill('#8aacd7', 'M-95 72L-30 20 -24 23 0 0 14 10 17 8 78 82Z')
    fill('#e0f4ff', 'M-95 72L-30 20 -24 23 0 0 -6 16 -5 21 -35 49 -19 27Z')
    ctx.restore()
  }
  const peak = (x: number, y: number, width: number, height: number) => {
    place(x, y, width, height)
    fill('#fff9ea', 'M-155 124L-71 51 -60 49 -38 21 -31 25 -16 9 -10 10 0 0 15 10 22 25 36 29 53 52 61 52 90 89 139 115Z')
    fill('#598dc2', 'M0 0L15 10 22 25 36 29 53 52 61 52 90 89 139 115 68 108 22 64 24 79 -16 40 -27 52 -13 27 -5 24Z')
    fill('#b3d6ed', 'M-38 21L-31 25 -46 55 -39 50 -102 107 -68 68 -86 79 -50 46ZM-10 10L-25 35 -21 25 -41 43ZM0 0L11 27 8 29 41 76 6 41 1 31 -12 42ZM33 32L66 74 39 54Z')
    fill('#305787', 'M-6 20L-1 12 -4 28 -15 37ZM13 13L22 25 36 29 50 49 32 36 36 46 25 37 24 46 19 27ZM4 36L17 58 12 56 23 72 -1 51 -9 49ZM50 61L58 55 78 83 66 76 70 84Z')
    fill(paper, 'M-126 104L-60 49 -70 68 -57 61 -83 86 -72 72ZM-40 65L-5 25 -19 50 -18 43 -58 94ZM0 0L17 14 11 12 16 22Z')
    fill('#86b3da', 'M-24 23L-57 70 -50 53 -90 97 -43 36 -43 46ZM-70 52L-84 72 -113 91ZM-3 41L-30 80 -26 64 -74 113 -13 38 -18 58Z')
    fill('#f9fdff', 'M14 39L37 72 33 61 57 87 30 48 33 57ZM17 19L33 31 26 28 35 40ZM-22 37L-15 19 -49 55 -30 40 -48 68Z')
    ctx.restore()
  }
  peak(easy ? 39 : 82, expert ? 13 : 22, easy ? 1.7 : 1.3, expert ? 2.3 : 1.53)
  peak(692, 31, 1.2, 1.6)
  peak(expert ? 598 : 615, easy ? 58 : 8, expert ? 0.91 : 1.2, expert ? 2.08 : 1.75)
  const start = trail[0]
  const crown = start.x
  fill(fade(95, 660, expert ? '#aac6ed' : '#c7e4fc', '#9dd1ec'),
    `M0 173L${crown - 182} 87 Q${crown} 26 ${crown + 138} 82 L720 171V680H0Z`)
  place(crown, 0, 1)
  fill('#f3fbff', 'M-334 132L-182 87Q0 26 138 82L227 118 51 88 -165 201 -67 120 -133 138 -45 79Z')
  fill('#99c3e9', 'M-178 91L-95 77 -120 92 -59 76 -167 123 -108 89 -269 115Z')
  fill('#88afda', 'M98 69L294 143 208 129 237 149 123 109 167 140Z')
  ctx.restore()

  // Glacial folds and sharp windward rims above the tree line.
  for (const side of [-1, 1]) {
    place(side < 0 ? 0 : 720, 0, -side, 1)
    for (let i = 0; i < 6; i++) {
      place(-15, 94 + i * 102 + random() * 40, 0.72 + random() * 0.78, 0.65 + random() * 0.85)
      fill(fade(0, 146, '#4374ad', '#c4e5fc99'), 'M0 0Q90 63 156 68L130 65Q206 95 310 158L212 125 235 142 143 118Q168 128 183 149L0 95Z')
      fill('#f1fbff', 'M0 -15Q101 60 156 68L124 62Q194 82 263 127Q186 86 101 67L128 79Q55 54 0 52Z')
      fill('#ffffff86', 'M0 71Q143 101 228 196L171 152 190 173Q44 85 0 101M127 111L295 161 176 130Z')
      fill('#3672a844', 'M0 17Q62 55 121 72L76 64 129 92 98 83 159 120 0 68Z')
      if (expert || i === 0 || i === 3) {
        fill('#446b99', 'M0 7L39 25 55 36 66 37 83 52 85 46 104 62 117 65 140 89 91 74 48 68 25 51 0 51Z')
        fill('#254875', 'M30 25L57 42 64 40 71 50 46 39 73 69 48 59 46 63 21 39ZM83 52L104 68 99 60 111 74 96 71Z')
        fill('#e3f6ff', 'M0 2L46 23 76 43 56 35 48 34 57 41 26 23 30 30 0 14ZM23 46L66 68 57 66 80 83ZM68 46L126 73 103 66 94 66Z')
      }
      ctx.restore()
    }
    ctx.restore()
  }

  // Sweep an elliptical snow groomer along the route. Its footprint widens in
  // the bowls and covers the full outside of each switchback.
  const left = new Float32Array(680).fill(720)
  const right = new Float32Array(680)
  for (const { x, y, radius } of trail) {
    for (let dy = 0; dy <= radius * 0.56; dy++) {
      const dx = Math.sqrt(radius ** 2 - (dy / 0.56) ** 2)
      for (const row of [y - dy, y + dy]) {
        left[row] = Math.min(left[row], x - dx)
        right[row] = Math.max(right[row], x + dx)
      }
    }
  }
  const piste = new Path2D()
  for (let y = 0; y < 680; y++) if (right[y]) piste.lineTo(left[y], y)
  for (let y = 679; y >= 0; y--) if (right[y]) piste.lineTo(right[y], y)
  piste.closePath()
  line('#dff5ff', 19, piste)
  line('#8ab8da', 12, piste)
  line('#ccefff', 9, piste)
  fill('#fcfdff', piste)
  ctx.save()
  ctx.clip(piste)
  ctx.translate(13, -4)
  line('#e2f4ff', 23, piste)
  line('#c6e3fb', 3, piste)
  ctx.restore()

  // Trees share the dawn light. Paint their long blue shadows before the crowns.
  const trees = []
  for (let group = 0; group < 58; group++) {
    const cx = random() * 720
    const cy = (expert ? 195 : 118) + random() * 570
    for (let n = 0; n < (easy ? 21 : 16); n++) {
      const dx = (random() - 0.5) * 137
      const x = cx + dx
      const y = Math.round(cy + (random() - 0.5) * 43 + dx * (x < 360 ? 0.4 : -0.4))
      const h = (5 + y * 0.083) * (0.44 + random() * 0.78)
      if (y < 140 || y > 716 || (x > left[y] - h * 0.4 && x < right[y] + h * 0.4)) continue
      if (y > 555 && x > (easy ? 100 : 204) && x < (easy ? 518 : 594)) continue
      trees.push({ x, y, h })
    }
  }
  for (let i = 0; i < 18; i++) {
    const edge = i % 2 ? 720 : 0
    trees.push({ x: edge + (i % 2 ? -1 : 1) * random() * 138, y: 654 + random() * 69, h: 55 + random() * 74 })
  }
  const shadow = new Path2D('M-2 0L9 1 8 3 19 3 16 5 32 8 13 8 15 10 -3 2Z')
  const pine = new Path2D('M0 -35L4 -22 2 -23 6 -15 3 -16 8 -8 5 -9 10 -2 2 -4 1 0 -1 0 -2 -4 -9 -3 -5 -9 -8 -8 -3 -17 -6 -15 -2 -23 -4 -22Z')
  const snow = new Path2D('M0 -35L1 -27 -1 -27 -3 -24ZM-1 -24L3 -18 -1 -20 -2 -17 -3 -18 -6 -15ZM-2 -16L1 -12 -2 -13 -3 -10 -4 -11 -8 -8ZM-3 -9L-1 -7 -4 -7 -7 -4Z')
  const shade = new Path2D('M0 -31L4 -22 2 -23 6 -15 3 -16 8 -8 5 -9 10 -2 2 -4 -1 -8 3 -7 -2 -14 2 -13 -1 -19 1 -18Z')
  trees.sort((a, b) => a.y - b.y)
  for (const { x, y, h } of trees) {
    place(x, y, h / 35)
    fill('#386aac64', shadow)
    ctx.restore()
  }
  for (const { x, y, h } of trees) {
    place(x, y, (h / 35) * (0.74 + random() * 0.42), h / 35)
    fill(easy ? '#268687' : '#2e7691', pine)
    fill(y < 250 ? '#37618d' : '#0c3154', shade)
    if (h > 62 || random() < 0.78) fill('#def7ff', snow)
    ctx.restore()
  }

  // Haul rope over the upper bowl.
  line('#244066', 1.7, 'M-20 457L235 79M-20 475L250 83')
  for (const [x, y, size] of [[241, 81, 0.55], [113, 275, 1]]) {
    place(x, y, size)
    fill('#386aac64', 'M-4 62L5 59 47 68 40 71Z')
    fill('#223d57', 'M-4 62L-2 2H-18V-3H17V2H2L4 62ZM-16 0L0 8 16 0 0 14Z')
    fill(fuse, 'M-5 62V49H5V62Z')
    ctx.restore()
  }
  for (let i = 0; i < 4; i++) {
    const x = 216 - i * 59
    place(x, 79 + (235 - x) * 378 / 255, 0.65 + i * 0.16)
    line(ink, 2.3, 'M-4 5L4 -5M0 0V13')
    fill(ink, 'M-14 13L-10 10H10L14 13 16 27 12 35H-11L-15 31Z')
    fill(fuse, 'M-13 24H14L11 32H-10ZM-12 13L-10 11H10L13 13Z')
    fill('#9eeaff', 'M-11 15H-4V22H-12ZM-2 15H11L12 22H-2Z')
    fill('#fbfaf5', 'M-1 15H5L0 22H-2ZM-11 11H10L13 13H-13Z')
    fill('#be3920', 'M-13 24H-3V32H-10Z')
    ctx.restore()
  }

  // A cluster of timber lodges beside the finish apron.
  for (const [x, y, size] of [[503, 572, 0.82], [548, 590, 0.77], [451, 604, 1.15]]) {
    place(easy ? 720 - x : x, y, size)
    fill('#4483bc88', 'M-24 0L12 -14 104 4 51 13Z')
    fill('#743925', 'M-25 0V-23L-8 -39 34 -24V-4L9 4Z')
    fill('#173556', 'M9 4V-23H34V-4ZM-20 -4V-17H6V-1Z')
    fill('#da4b25', 'M-29 -19L-8 -42 23 -44 41 -23 10 -18 -8 -35 -24 -17Z')
    fill('#fbfcfa', 'M-33 -20L-9 -45 24 -48 42 -27 11 -23 -9 -41 -26 -20Z')
    fill('#7ba2c7', 'M-9 -45L24 -48 42 -27 11 -23Z')
    fill('#e3f6ff', 'M-9 -45L24 -48 30 -40 18 -42 20 -39 2 -40 11 -25Z')
    fill('#693931', 'M19 -36V-54H26V-37Z')
    fill(paper, 'M17 -56H28V-53H17ZM-34 -1L-23 -4 10 3 38 -4 58 -1 47 -1 17 6Z')
    fill(spark, 'M-18 -14H-12V-7H-18ZM-8 -14H-3V-6H-8ZM0 -13H5V-6H0ZM-10 -25H-5V-20H-10ZM14 -14H19V-8H14ZM24 -15H29V-9H24Z')
    ctx.restore()
  }

  // Small sun glints on undisturbed snow.
  for (let i = 0; i < 31; i++) {
    const x = random() * 720, y = 150 + Math.floor(random() * 520)
    if (x >= left[y] && x <= right[y]) continue
    place(x, y, 0.32 + random() * 0.76)
    fill(paper, 'M0 -7L1 -1 6 0 1 1 0 7 -1 1 -6 0 -1 -1Z')
    ctx.restore()
  }

  for (const s of layout.checkpoints.slice(1)) {
    // Move the flag pair up the approach where a hairpin would hide the inside pole.
    const tight = (id === 'sundial-cut' && s === layout.checkpoints[1]) || (expert && s === layout.checkpoints[2])
    const gate = tight ? s - 30 : s
    const { x, y } = at(gate)
    const before = at(gate - 14), after = at(gate + 14)
    const tilt = Math.atan2(before.x - after.x, after.y - before.y)
    for (const side of [-1, 1]) {
      place(x, y, expert ? 0.9 : 1)
      ctx.rotate(tilt)
      ctx.scale(side, 1)
      const flag = 'M11 5V-12L23 -10V0H11'
      line(paper, 6, flag)
      line(ink, 3, flag)
      fill(ice, 'M12 -11L22 -9V-1H12Z')
      fill(ink, 'M12 -3L22 -6V-1H12Z')
      ctx.restore()
    }
  }

  const route = new Path2D()
  route.moveTo(start.x, start.y - 18)
  route.quadraticCurveTo(start.x, start.y, trail[4].x, trail[4].y)
  for (const { x, y } of trail.slice(5, -5)) route.lineTo(x, y)
  route.quadraticCurveTo(trail[drop].x, trail[drop].y, trail[drop].x, trail[drop].y + 19)
  line(paper, 17, route)
  line(ink, 12, route)
  line(fuse, 7.5, route)

  for (const s of layout.jumps) {
    const { x, y } = at(s)
    place(x, y, 1)
    const badge = 'M0 -15L15 0 0 15 -15 0Z'
    line(paper, 6, badge)
    line(ink, 3.5, badge)
    fill(spark, badge)
    fill(ink, 'M-9 4Q-2 2 5 -6V5Z')
    line(ink, 1.7, 'M-6 -2L0 -6M-3 -7L0 -6 -1 -3')
    ctx.restore()
  }

  ctx.textAlign = 'center'
  ctx.font = 'italic 900 24px ' + brand('font-display')
  for (const [text, s, edge, rise] of landmarks[id]) {
    const { x, y } = at(s)
    const side = Math.sign(edge - x)
    const tx = edge - side * ctx.measureText(text).width / 2
    const leader = `M${x + side * 30} ${y}l${side * 22} ${rise}H${edge}`
    line(paper, 6, leader)
    line(ink, 2, leader)
    const pin = new Path2D()
    pin.arc(x + side * 30, y, 3.2, 0, Math.PI * 2)
    line(paper, 3, pin)
    fill(ink, pin)
    ctx.strokeStyle = paper
    ctx.lineWidth = 7
    ctx.strokeText(text, tx, y + rise - 6)
    ctx.fillStyle = ink
    ctx.fillText(text, tx, y + rise - 6)
  }
  for (const finish of [false, true]) {
    const { x, y } = finish ? trail[drop] : start
    place(x, finish ? y + 31 : y - 34, 1)
    const banner = 'M-76 -18H83L76 18H-83Z'
    line(paper, 10, banner)
    line(ink, 5, banner)
    fill(finish ? ink : spark, banner)
    for (const side of [-1, 1]) {
      place(64 * side, 0, 1)
      ctx.transform(1, 0, -0.19, 1, 0, 0)
      if (finish) {
        ctx.fillStyle = paper
        for (let j = 0; j < 4; j++) ctx.fillRect(j % 2 ? -7 : 0, j * 7 - 14, 7, 7)
      } else fill(fuse, 'M-4 -18H5L-3 18H-12ZM10 -18H15L7 18H2Z')
      ctx.restore()
    }
    ctx.fillStyle = finish ? paper : ink
    ctx.font = 'italic 900 31px ' + brand('font-display')
    ctx.fillText(finish ? 'FINISH' : 'START', 0, 10)
    ctx.restore()
  }
}
