import * as T from 'three'
import type { Rider } from './contracts'
import { center, ground, kickers, pisteWidth } from './course'
import { grade } from './layouts'
import { PIPE_CENTER, PIPE_LIP, pipeLane } from './pipe'
import { boughs } from './snowfx/air/boughs'
import { crystals } from './snowfx/air/crystals'
import { randomStream } from './snowfx/contact'
import { liftSnow } from './snowfx/crests'
import { instances, write4 } from './snowfx/air/instances'
import type { powder } from './snowfx/powder'
import { drift, windSample, east, south } from './snowfx/wind'

const smooth = T.MathUtils.smoothstep
const wrap = (d: number, size: number) => d - size * Math.floor(d / size + 0.5)

export function spindrift(scene: T.Scene, shared: ReturnType<typeof powder>) {
  const random = randomStream(36570)
  const seeds = Array.from({ length: 52 }, () => ({
    x: random() * 44,
    s: random() * 58,
    phase: random() * Math.PI * 2,
    span: 1.25 + random() * 1.12,
  }))
  const stream = instances(scene, shared, seeds.length * 15, 'wind')
  const lip = instances(scene, shared, 600, 'crest')
  const lift = liftSnow(lip)
  // The crest shader already handles soft depth, sun visibility and ice
  // glints. Keep airborne grains separate from the ground-level streams.
  const air = instances(scene, shared, 640, 'crest')
  air.mesh.name = 'Airborne ice'
  const flash = crystals(air)
  const sift = boughs(air)
  const wind = windSample()
  function frame(r: Rider) {
    drift(r.time, wind)
    const wx = east * wind.along - south * wind.across,
      wz = south * wind.along + east * wind.across
    // A front sweeps the whole field occasionally, between local pulses.
    const squall = smooth(Math.sin(0.77 * r.time), 0.87, 1)
    lift(r.time, r.x, r.s, wind.z)
    lip.flush()
    flash(r, wx, wz)
    sift(r, wind.z)
    air.flush()
    // Low ribbons travel independently of the skier. Sample the snow at
    // each bend so the bands can pass over a roller without clipping.
    for (let k = 0; k < seeds.length; k++) {
      const p = seeds[k]
      const dx = wrap(p.x + wx - r.x, 44),
        ds = wrap(p.s - wz - r.s - 19, 58)
      const fade = (1 - smooth(Math.abs(dx), 15, 22)) * (1 - smooth(Math.abs(ds), 21, 29))
      if (fade <= 0) continue
      const x = r.x + dx,
        s = r.s + ds + 19
      const widthAtS = pisteWidth(s)
      const bank = smooth(Math.abs(x - center(s)) / widthAtS, 0.48, 1.14)
      let exposure = Math.max(bank * 0.08, smooth(s, 1290, 1360))
      for (let j = 0; j < kickers.length; j++)
        exposure = Math.max(exposure, (1 - smooth(Math.abs(kickers[j].lip - s), 14, 44)) * smooth(widthAtS, 9, 18))
      if (pipeLane(x, s)) exposure = 1 - smooth(Math.abs(Math.abs(x - PIPE_CENTER) - PIPE_LIP), 1, 4)
      const phase = p.phase + r.time * 1.76
      const gust = smooth(Math.sin(phase), -0.96, 0.75)
      const opacity = exposure * (0.06 + 0.71 * gust + 0.34 * squall) * fade
      if (opacity < 0.015) continue
      const bearing = wind.z + 0.115 * Math.sin(phase * 0.6)
      const lateral = Math.sqrt(1 - bearing * bearing)
      const step = p.span * 0.65
      let prev = ground(x - 3 * step * lateral, s + 3 * step * bearing)
      let y = ground(x - 2 * step * lateral, s + 2 * step * bearing)
      for (let i = -2; i <= 2; i++) {
        const wave = Math.sin(phase + i * 1.2)
        const height = 0.09 + 0.038 * wave + 0.022 * gust
        const px = x + lateral * i * step,
          ps = s - bearing * i * step
        const next = ground(px + lateral * step, ps - bearing * step)
        const rise = (next - prev) / (2 * step)
        prev = y
        y = next
        const alpha = opacity * (1 - smooth(Math.abs(rise), 0.38, 0.7)) * (1 - 0.145 * i * i)
        if (alpha < 0.01) continue
        const width = 1.42 * p.span
        const slot = stream.reserve(alpha)
        if (slot >= 0) {
          write4(stream.values, slot, px, prev + height, -ps, height)
          write4(stream.values, slot + 4, width, 0.23 + 0.19 * gust + 0.24 * squall, rise, alpha)
          write4(stream.values, slot + 8, 4 + (Math.abs(i) % 2), bearing, 0, -grade)
        }
        const ice = 1.6 * alpha * (1 - smooth(dx * dx + (ds + 19) ** 2, 144, 576))
        if (ice < 0.01) continue
        for (let j = 0; j < 2; j++) {
          const seed = p.phase * (7 + j) + i * 4.7
          const d = Math.sin(seed) * width * 0.38
          const h = 0.17 + Math.cos(phase + seed) * 0.12
          const glint = Math.max(0, Math.cos(seed + 12 * r.time)) ** 6
          const size = 0.019 + 0.024 * glint
          const slot = stream.reserve(ice)
          if (slot >= 0) {
            write4(stream.values, slot, px + lateral * d, prev + rise * d + h, -(ps - bearing * d), h)
            write4(stream.values, slot + 4, size, size, 0, ice)
            write4(stream.values, slot + 8, 6, glint, 0, -grade)
          }
        }
      }
    }
    stream.flush()
  }
  return Object.assign(frame, {
    sort(camera: T.Camera) {
      stream.sort(camera)
      lip.sort(camera)
      air.sort(camera)
    },
  })
}
