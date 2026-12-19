import { BufferAttribute, MathUtils, Mesh, type Object3D } from 'three'
import { skiEvent, type Pose, type Rider } from '../contracts'

// The v2 ski runs along local +Z. Both binding assemblies fit between
// -0.25 and +0.25 m. A separate relative morph bends each free end.
const clampEnd = 0.26
const maxBend = 0.12

function flexors(model: Object3D, name: string) {
  const ski = model.getObjectByName(name)
  if (!(ski instanceof Mesh)) throw new Error(`Missing ski mesh: ${name}`)
  const geometry = ski.geometry
  geometry.computeBoundingBox()
  const position = geometry.getAttribute('position')
  const normal = geometry.getAttribute('normal')
  geometry.morphTargetsRelative = true
  geometry.morphAttributes.position = []
  geometry.morphAttributes.normal = []
  for (const sign of [1, -1]) {
    const length = (sign > 0 ? geometry.boundingBox!.max.z : -geometry.boundingBox!.min.z) - clampEnd
    const shape = new BufferAttribute(new Float32Array(position.count * 3), 3)
    const shading = new BufferAttribute(new Float32Array(position.count * 3), 3)
    shape.name = sign > 0 ? 'Nose' : 'Tail'
    for (let i = 0; i < position.count; ++i) {
      const u = (sign * position.getZ(i) - clampEnd) / length
      if (u <= 0) continue
      // Cantilever under end load. Rotate the cross-section with the
      // tangent so the sidewalls retain their thickness and highlights.
      const lift = (maxBend * u * u * (3 - u)) / 2
      const slope = (sign * maxBend * 1.5 * u * (2 - u)) / length
      const cos = 1 / Math.hypot(1, slope)
      const sin = slope * cos
      const y = position.getY(i)
      shape.setXYZ(i, 0, lift + y * (cos - 1), -y * sin)
      const ny = normal.getY(i),
        nz = normal.getZ(i)
      shading.setXYZ(i, 0, ny * (cos - 1) + nz * sin, nz * (cos - 1) - ny * sin)
    }
    geometry.morphAttributes.position.push(shape)
    geometry.morphAttributes.normal.push(shading)
  }
  ski.updateMorphTargets()
  geometry.computeBoundingBox()
  geometry.computeBoundingSphere()
  return ski.morphTargetInfluences!
}

export function skiFlex(model: Object3D) {
  const left = flexors(model, 'left_ski')
  const right = flexors(model, 'right_ski')
  let previousLoad = 0,
    previousPress = 0,
    airborne = false
  let impact = 0,
    contact = -1
  return (r: Rider, pose: Pose | null) => {
    const id = pose?.id ?? ''
    const pop = skiEvent(r, 'pop')
    const landing = skiEvent(r, 'land')
    const air = r.support === 'air'
    if (landing) {
      contact = r.time
      impact = MathUtils.clamp((landing.value ?? 6) / 14, 0.28, 1)
    } else if (
      air ||
      r.support === 'fallen' ||
      r.time < contact ||
      !!skiEvent(r, 'reset')
    ) {
      contact = -1
    }
    const elapsed = contact >= 0 ? r.time - contact : id.startsWith('land_') && pose ? pose.elapsed : 1
    const strength = contact >= 0 ? impact : id === 'land_heavy' ? 1 : 0.52
    const compression = strength * Math.sin(Math.PI * MathUtils.clamp(elapsed / 0.32, 0, 1))
    let load = r.load,
      pressure = r.press
    const release = air ? Math.exp(-16 * r.airTime) * Math.cos(29 * r.airTime) : 1
    if (air) {
      // The simulation clears load on launch. Keep the stored bend for
      // the release, then let the ski rebound and settle in free flight.
      if (!airborne || pop) {
        previousLoad = pop?.value ?? Math.max(previousLoad, load)
        const shot = pop?.detail ?? id
        if (shot === 'ollie' || shot === 'nollie') previousPress = shot === 'ollie' ? -1 : 1
        else if (Math.abs(pressure) > Math.abs(previousPress)) previousPress = pressure
      }
      load = previousLoad * release
      pressure = previousPress
    } else {
      previousLoad = load
      previousPress = pressure
    }
    airborne = air
    const butter = id.includes('_butter_') ? 1.12 : 1
    // A 6.25 m pipe radius needs up to 5 cm of camber when crossing
    // the transition. Use the speed along the arc, including its rise.
    const wall =
      r.support === 'wall' ? (r.vx ** 2 + (r.vy + 0.27 * r.vs) ** 2) / Math.max(1, r.speed ** 2) : 0
    const both = 0.024 * load + 0.045 * compression + 0.05 * wall
    const nose = both + 0.09 * Math.max(0, pressure) * release * butter
    const tail = both + 0.09 * Math.max(0, -pressure) * release * butter
    const bias = 0.14 * MathUtils.clamp(r.lean, -1, 1)
    left[0] = Math.min(1, (nose * (1 + bias)) / maxBend)
    left[1] = Math.min(1, (tail * (1 + bias)) / maxBend)
    right[0] = Math.min(1, (nose * (1 - bias)) / maxBend)
    right[1] = Math.min(1, (tail * (1 - bias)) / maxBend)
    // Offset the boots by the height of the loaded running surface.
    // Nose and tail contact distances differ on this twin-tip ski.
    if (air || r.support === 'fallen') return 0
    const rise = r.feature ? (pressure > 0 ? 0.049 : 0.03) : pressure > 0 ? 0.076 : 0.048
    return Math.abs(pressure) * rise - 0.005 * Math.min(1, both / 0.024) + (r.support === 'wall' ? 0.014 : 0)
  }
}
