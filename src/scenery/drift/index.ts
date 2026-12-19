import type { Scene } from 'three'
import { loadDrift } from '../packs'
import { buildDrift } from './mesh'

const packed = await loadDrift()

export function drift(scene: Scene) {
  return buildDrift(scene, packed)
}
