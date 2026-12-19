import { BufferGeometry, Group, Mesh, type Material, type Scene } from 'three'
import { checkpoints, features, kickers, LENGTH } from './course'
import { snowfield, stride } from './lighting/bed'
import { takeSurfaces } from './lighting/warm'
import { gate, jib, jumpPaint, pipePaint } from './piste/fixtures'
import { Parts } from './piste/parts'
import { kickerWalls } from './piste/walls'

export function buildPiste(scene: Scene, snow: Material): (s: number) => void {
  const prepared = takeSurfaces()
  const parts = new Parts()
  const surfaces: BufferGeometry[] = []
  const chunks: { start: number; group: Group }[] = []
  for (let start = -stride; start <= LENGTH + stride; start += stride) {
    const group = new Group()
    const surface = new Mesh(prepared.get(start) ?? snowfield(start), snow)
    surface.receiveShadow = true
    group.add(surface)

    surfaces.push(surface.geometry)
    const inside = (s: number) => start <= s && s < start + stride
    for (const s of [...checkpoints, LENGTH]) if (inside(s)) gate(parts, s)
    for (const f of features) if (inside(f.start)) jib(parts, f)
    for (const jump of kickers) if (inside(jump.lip)) jumpPaint(parts, jump)
    pipePaint(parts, start)
    parts.sector(start)
    scene.add(group)
    chunks.push({ start, group })
  }

  for (const [i, surface] of surfaces.entries()) {
    const start = chunks[i].start
    parts.project(surface, start)
    parts.layer('dye').close(start)
  }
  // Only the groomed snow program can clip the original flanks in both passes.
  const cuts = snow.userData.groomed ? kickerWalls(scene, snow, surfaces, stride) : undefined
  const fixtures = parts.install(scene, stride, 510)

  const update = (s: number) => {
    cuts?.(s)
    fixtures(s)
    for (const chunk of chunks) chunk.group.visible = chunk.start + stride > s - 90 && chunk.start < s + 510
  }
  update(0)
  return update
}
