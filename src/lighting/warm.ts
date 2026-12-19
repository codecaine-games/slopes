import { BufferAttribute, BufferGeometry } from 'three'
import { activeMap } from '../maps'
import { loadOutfit } from '../skier/materials'
import { stride, type SectorData } from './bed'

// Start the GLB before the world modules wait for images. Keep the original
// rejection for the game's recovery screen, even if it happens before mount.
let outfit = typeof document === 'undefined' ? undefined : loadOutfit()
outfit?.model.catch(() => { takeSurfaces() })

export function takeOutfit() {
  const result = outfit ?? loadOutfit()
  outfit = undefined
  return result
}

// Workers start during module loading, before the model is decoded. Transfer
// the exact attribute arrays, including Three's generated normals and index.
// A synchronous build still works outside the browser or on an early mount.
let prepared = new Map<number, BufferGeometry>()
const workers: Worker[] = []
if (typeof document !== 'undefined' && typeof Worker !== 'undefined') {
  const count = Math.min(4, Math.max(1, Math.floor(navigator.hardwareConcurrency / 2)))
  for (let i = 0; i < count; i++) {
    let worker: Worker
    try {
      worker = new Worker(new URL('./bed.ts', import.meta.url), { type: 'module', name: activeMap })
    } catch {
      // A blocked worker leaves the same synchronous builder available.
      break
    }
    workers.push(worker)
    worker.onmessage = ({ data }: MessageEvent<SectorData>) => {
      const geometry = new BufferGeometry()
      for (const [name, { array, itemSize, normalized }] of Object.entries(data.attributes)) {
        geometry.setAttribute(name, new BufferAttribute(array, itemSize, normalized))
      }
      geometry.setIndex(new BufferAttribute(data.index, 1))
      prepared.set(data.start, geometry)
    }
    worker.postMessage({ first: (i - 1) * stride, step: count * stride })
  }
}

export function takeSurfaces() {
  for (const worker of workers.splice(0)) {
    worker.onmessage = null
    worker.terminate()
  }
  const result = prepared
  prepared = new Map()
  return result
}
