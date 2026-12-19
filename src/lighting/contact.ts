import * as T from 'three'
import { obstacles } from '../course'

// Gather only obstacles close enough to influence this terrain row.
// Store a soft occlusion field at the vertices, never displace game geometry.
export function snowShelter(s: number) {
  const nearby = obstacles.filter((o) => Math.abs(o.s - s) < o.radius + 4)
  return (x: number) => {
    let shelter = 0
    for (const o of nearby) {
      const dx = o.x - x
      const ds = o.s - s
      const radius = o.radius + (o.kind === 'rock' ? 1.6 : o.kind === 'tree' ? 2.4 : 0.65)
      const influence = Math.max(0, 1 - (dx * dx + ds * ds) / (radius * radius))
      shelter = Math.max(shelter, influence * influence)
    }
    return shelter
  }
}

// Sample the actual ski transforms after animation. Segment distance fades
// the occlusion as a base lifts, including through a press or pipe approach.
export function skiContact() {
  const bases = Array.from({ length: 4 }, () => new T.Vector3(0, 1000, 0))
  const skis: T.Object3D[] = []
  return {
    uniform: { value: bases },
    bind(root: T.Object3D) {
      skis.length = 0
      for (const base of bases) base.set(0, 1000, 0)
      for (const name of ['left_ski', 'right_ski']) {
        const ski = root.getObjectByName(name)
        if (ski) skis.push(ski)
      }
    },
    update() {
      for (let i = 0; i < skis.length; i++) {
        const ski = skis[i]
        ski.updateWorldMatrix(true, false)
        bases[2 * i].set(0, 0, -0.69).applyMatrix4(ski.matrixWorld)
        bases[2 * i + 1].set(0, 0, 0.74).applyMatrix4(ski.matrixWorld)
      }
    },
  }
}

export const contactGLSL = /* glsl */ `
  uniform vec3 skiBase[4];
  float skiOcclusion(vec3 p, vec3 a, vec3 b) {
    vec3 v=b-a;
    vec3 r=p-a;
    vec3 delta=r-v*clamp(dot(r,v)/max(dot(v,v),.001),0.,1.);
    float d2=dot(delta,delta);
    return .76*exp(-d2*165.)+.22*exp(-d2*39.);
  }
`
