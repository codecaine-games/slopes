import * as T from 'three'
import { center, ground, kickers, LENGTH, obstacles } from '../course'
import type { Obstacle } from '../contracts'
import { alloy, coral, ice, Parts, petrol, variation, type Point } from '../piste/parts'
import { instances, place, stride, type Batch } from './sectors'
import { materials } from './prop/materials'
import { trailSign } from './prop/sign'

function pole(parts: Parts, x: number, y: number, s: number, h: number) {
  const plastic = parts.layer('plastic'),
    metal = parts.layer('metal')
  const seed = variation(x, s)
  plastic.weather(seed)
  metal.weather(seed)
  const lean = 0.046 * (seed - 0.5)
  const at = (v: number): Point => [x + v * lean, y + v, s]
  const snow = parts.layer('snow')
  snow.cap(at(h + 0.035), 0.05, 0.038, 10, seed)
  snow.mound(at(0), 0.33, 0.134, ground(x, s + 0.5) - ground(x, s - 0.5))
  metal.sleeve(0x505562, at(-0.16), at(0.23), 0.089, 8)
  for (let j = 0; j < 5; j++) metal.sleeve(alloy, at(0.07 + j * 0.027), at(0.084 + j * 0.027), 0.099, 8)
  plastic.sleeve(coral, at(0.21), at(h), 0.061)
  plastic.sleeve(ice, at(h - 0.56), at(h - 0.44), 0.065)
  plastic.sleeve(petrol, at(h), at(h + 0.035), 0.07)
  const d = Math.sign(x - center(s)),
    fabric = parts.layer('fabric')
  function tip(j: number, v: number): Point {
    return [x + (h - v) * lean + d * j * 0.114, y + h - 0.06 - v - j * 0.012, s + 0.068 * Math.sin(j * 1.9 + v) + j * 0.04]
  }
  for (let j = 0; j < 4; j++) {
    fabric.quad(j === 3 ? coral : petrol, tip(j, 0), tip(j + 1, 0), tip(j + 1, 0.31), tip(j, 0.31))
    fabric.quad(ice, tip(j, 0.31), tip(j + 1, 0.31), tip(j + 1, 0.336), tip(j, 0.336))
  }
}

function span(parts: Parts, tape: Batch, cube: T.BoxGeometry, a: Obstacle, b: Obstacle) {
  const dx = b.x - a.x,
    ds = b.s - a.s
  const y = ground(a.x, a.s),
    dy = ground(b.x, b.s) - y
  const width = Math.hypot(ds, dx, dy)
  place(
    tape,
    cube,
    a.x + dx / 2,
    y + dy / 2 + 1.29,
    -a.s - ds / 2,
    0.018,
    0.095,
    width + 0.05,
    coral,
    -Math.atan2(dx, ds),
    0,
    Math.atan2(dy, Math.hypot(dx, ds)),
  )
  const snow = parts.layer('snow')
  const top = 1.29 + (0.0475 * width) / Math.hypot(dx, ds)
  snow.ridge([a.x, y + top, a.s], [b.x, y + dy + top, b.s], 0.03, 0.031, 3)
  snow.ridge([a.x, y, a.s], [b.x, y + dy, b.s], 0.44, 0.126, 3, true)
  const net = parts.layer('net'),
    edge = parts.layer('fabric')
  const point = (j: number, v: number): Point => {
    const t = j / 3,
      slack = Math.sin(t * Math.PI)
    return [
      a.x + t * dx + 0.047 * slack * Math.sin(v * Math.PI),
      y + dy * t + 0.145 + v * 1.112 - 0.084 * slack * (1 - v),
      a.s + t * ds,
    ]
  }
  // One tile has eight openings from hem to tape. End on a pair of
  // cords at each post so the coarse grid lines up across spans.
  const pairs = Math.round((Math.hypot(dx, ds) * 4) / 1.112)
  const repeats = pairs / 4
  for (let j = 0; j < 3; j++) {
    edge.quad(coral, point(j, -0.033), point(j + 1, -0.033), point(j + 1, 0), point(j, 0))
    for (const v of [0, 0.5]) {
      const left = (j / 3) * repeats,
        right = ((j + 1) / 3) * repeats
      net.quad(coral, point(j, v), point(j + 1, v), point(j + 1, v + 0.5), point(j, v + 0.5), [
        [left, v],
        [right, v],
        [right, v + 0.5],
        [left, v + 0.5],
      ])
    }
  }
}

export function props(scene: T.Scene) {
  const parts = new Parts(),
    plastic = parts.layer('plastic')
  const cube = new T.BoxGeometry()
  // Physical UV density along each ~2 m length of top tape.
  const uv = cube.attributes.uv
  for (let i = 0; i < uv.count; i++)
    uv.setXY(i, uv.getX(i) * 3.4, uv.getY(i) * (Math.abs(cube.attributes.normal.getY(i)) ? 3.4 : 0.14))
  const tapes: { mesh: T.InstancedMesh; start: number; counts: number[] }[] = []
  const fabric = materials.fabric.clone()
  fabric.vertexColors = false
  // Woven selvedges are part of the tape, including on steep spans.
  fabric.onBeforeCompile = (shader) => {
    shader.fragmentShader = shader.fragmentShader.replace(
      '#include <color_fragment>',
      `
      #include <color_fragment>
      float seam = abs(abs(vMapUv.y-.07)-.054);
      diffuseColor.rgb *= 1.-.38*(1.-smoothstep(.001,.004+fwidth(seam),seam))*(1.-smoothstep(.002,.015,fwidth(seam)));
    `,
    )
  }
  const fences: (Obstacle | undefined)[] = []
  // Combine three scenery sectors at a time to bound instance draw count.
  // Keep the instance batches, but trim the forward edge and the index
  // buffers to 24 m boundaries. The course already sorts by distance.
  const block = stride * 3
  const step = stride / 4
  // Leave 30 m past the last shadow cascade and room for the uphill camera.
  const ahead = 280, behind = 48
  let cursor = 0
  for (let start = 0; start <= LENGTH; start += block) {
    const batch: Batch = new Map()
    let sector = start
    const counts: number[] = []
    function close() {
      parts.sector(sector)
      counts.push(batch.get(cube)?.length ?? 0)
      sector += step
    }
    while (cursor < obstacles.length && obstacles[cursor].s < start + block) {
      const o = obstacles[cursor++]
      const { x, s, height: h, kind } = o
      if (kind !== 'pole' && kind !== 'fence' && kind !== 'sign') continue
      while (s >= sector + step) close()
      const y = ground(x, s)
      if (kind === 'pole') pole(parts, x, y, s, h)
      if (kind === 'sign') trailSign(parts, x, y, s, Number(o.id.slice(5)) < kickers.length)
      if (kind === 'fence') {
        // Lean around the tape clamp so the span stays pinned at both ends.
        const seed = variation(x, s)
        plastic.weather(seed)
        const pt = (v: number): Point => [x + (v - 1.29) * (seed - 0.5) * 0.052, y + v, s]
        parts.layer('snow').cap(pt(h + 0.02), 0.066, 0.047, 12, seed)
        plastic.sleeve(coral, pt(-0.22), pt(h - 0.036), 0.091, 8)
        plastic.beam(ice, pt(h - 0.042), pt(h + 0.02), 0.104, 0.104, true, 8, 0.86, true)
        for (const v of [0.12, 1.29]) plastic.sleeve(petrol, pt(v - 0.021), pt(v + 0.021), 0.105, 6)
        const side = x < center(s) ? 0 : 1
        const prev = fences[side]
        fences[side] = o
        if (prev && s > prev.s && s - prev.s <= 2.1) span(parts, batch, cube, prev, o)
      }
    }
    while (sector < start + block) close()
    const items = batch.get(cube)
    if (items) {
      const mesh = instances(cube, fabric, items)
      mesh.castShadow = true
      scene.add(mesh)
      tapes.push({ mesh, start, counts })
    }
  }
  const update = parts.install(scene, step, ahead, behind)
  return (s: number) => {
    update(s)
    for (const { mesh, start, counts } of tapes) {
      const end = Math.min(counts.length, Math.ceil((s + ahead - start) / step))
      mesh.count = counts[end - 1] ?? 0
      mesh.visible = start + block > s - behind && mesh.count > 0
    }
  }
}
