import * as T from 'three'
import type { Rider } from './contracts'
import { powder } from './snowfx/powder'
import { spray } from './snowfx/spray'
import { spindrift } from './spindrift'
import { tracks } from './tracks'

export function trail(scene: T.Scene) {
  const imprint = tracks(scene)
  const shared = powder()
  const plume = spray(scene, shared)
  const drift = spindrift(scene, shared)
  const before = scene.onBeforeRender
  scene.onBeforeRender = function (...args) {
    before.apply(this, args)
    plume.sort(args[2])
    drift.sort(args[2])
  }
  function impact(r: Rider, force: number) {
    imprint.impact(r)
    plume.impact(r, force)
  }
  function frame(r: Rider, _dt: number) {
    imprint(r)
    plume.frame(r)
    drift(r)
    shared.uniforms.boots.value.set(r.x, r.y, -r.s)
  }
  return {
    frame,
    impact,
    setDepth: shared.setDepth,
    gain: shared.uniforms.gain,
    snowfxShadow: shared.uniforms.snowfxShadow,
  }
}
