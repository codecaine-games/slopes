import { layered } from './motion/layered'
import type { Motion, MarkerTimes } from './contracts'
import { draft1 } from './motion/draft1'
import { graph } from './motion/graph'

export function createMotion(markers?: MarkerTimes): Motion {
  return graph.schema === 2 ? layered(graph, markers) : draft1()
}
