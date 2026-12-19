import * as T from 'three'
import { LENGTH } from '../course'

/** Scenery draws in sectors of this length along the course. */
export const stride = 96

export function generator(seed: number) {
  return () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
}

export type Item = { matrix: T.Matrix4; color: T.Color }
export type Batch = Map<T.BufferGeometry, Item[]>
export type Sector = { s: number; start: number; group: T.Group }

const pivot = new T.Object3D()

/** Queue one instance of a geometry for the current sector. */
export function place(
  batch: Batch,
  geo: T.BufferGeometry,
  x: number,
  y: number,
  z: number,
  w: number,
  h: number,
  d: number,
  color: number,
  ry = 0,
  rz = 0,
  rx = 0,
) {
  pivot.position.set(x, y, z)
  pivot.rotation.set(rx, ry, rz, 'YXZ')
  pivot.scale.set(w, h, d)
  pivot.updateMatrix()
  if (!batch.has(geo)) batch.set(geo, [])
  batch.get(geo)!.push({ matrix: pivot.matrix.clone(), color: new T.Color(color) })
}

/** One group per sector. Each scenery module owns its own groups. */
export function sectors(scene: T.Scene) {
  const list: Sector[] = []
  for (let start = -stride; start <= LENGTH + 90; start += stride) {
    const group = new T.Group()
    scene.add(group)
    list.push({ s: start + stride * 0.5, start, group })
  }
  return list
}

export function instances(geo: T.BufferGeometry, material: T.Material, items: Item[]) {
  const mesh = new T.InstancedMesh(geo, material, items.length)
  items.forEach(({ matrix, color }, i) => {
    mesh.setMatrixAt(i, matrix)
    mesh.setColorAt(i, color)
  })
  mesh.receiveShadow = true
  mesh.computeBoundingSphere()
  return mesh
}

/** Show the sectors near the rider. */
export function near(list: Sector[], s: number) {
  for (const part of list) part.group.visible = part.s > s - 100 && part.s < s + 405
}
