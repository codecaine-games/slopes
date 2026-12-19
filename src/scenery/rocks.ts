import * as T from 'three'
import { PIPE_CENTER } from '../pipe'
import { center, ground, obstacles } from '../course'
import { generator } from './sectors'
import { RockBatch } from './rock/batch'
import { cuts, pillars } from './rock/blocks'
import { rockMaterial, capMaterial } from './rock/material'
import { cliffs } from './rock/cliffs'
import { talus } from './rock/talus'
import { drifts } from './rock/drifts'

export function* boulders() {
  const random = generator(23)
  const sites = obstacles.filter(o => o.kind === 'rock')
  for (const site of sites) {
    const { radius, height } = site
    const y = ground(site.x, site.s)
    const angle = random() * 2 * Math.PI
    const c = Math.cos(angle) * radius,
      d = Math.sin(angle) * radius
    // Interlocking shoulders of a crag can be shorter than its summit.
    const large = height >= 3 || (height >= 2.2 && sites.some(other =>
      other !== site && (site.x - other.x) ** 2 + (site.s - other.s) ** 2 < (radius + other.radius) ** 2,
    ))
    // A boulder well outside both rideable lanes can never come close
    // to the chase camera. Keep just its silhouette and shadow there.
    const lateral = Math.abs(site.x - center(site.s))
    const pipe = site.s > 950 && site.s < 1460 ? Math.abs(site.x - PIPE_CENTER) : Infinity
    const distant = Math.min(lateral, pipe) > Math.max(36, 17 * radius)
    const variants = large ? pillars : cuts
    const shape = Math.floor((random() * variants.length) / 4) * 4
    yield { site, y, c, d, distant, variants, shape }
  }
}

export function rocks(scene: T.Scene) {
  const stone = new RockBatch(),
    snow = new RockBatch()
  for (const { site, y, c, d, distant, variants, shape } of boulders()) {
    if (!distant) talus(stone, snow, site)
    for (let i = 0; i < 4; i++) {
      if (distant && i % 2 === 0) continue
      const batch = i < 2 ? stone : snow
      const geo = variants[shape + i]
      batch.place(geo, site, y, c, d, distant ? 'distant' : i % 2 ? 'far' : 'near')
    }
  }
  cliffs(stone, snow)
  const stoneBatch = stone.install(scene, rockMaterial())
  const snowBatch = snow.install(scene, capMaterial())
  const drawDrifts = drifts(snowBatch.mesh)
  return (s: number) => {
    drawDrifts(s)
    stoneBatch.update(s)
    snowBatch.update(s)
  }
}
