import type { Scene } from 'three'
import { drift } from './scenery/drift'
import { props } from './scenery/props'
import { resort } from './scenery/resort'
import { rocks } from './scenery/rocks'
import { forest } from './scenery/trees'

/** Everything beside the piste. Each module owns its own sectors, materials and updates. */
export function scenery(scene: Scene) {
  const parts = [forest(scene), rocks(scene), props(scene), drift(scene), resort(scene)]
  return (s: number) => {
    for (const update of parts) update(s)
  }
}
