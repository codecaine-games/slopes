import * as T from 'three'
import { materials } from '../prop/materials'
import { stride } from '../sectors'
import { readResort } from './pack'
import { windows } from './windows'

const [data, atlas] = await Promise.all([
  readResort(),
  typeof document === 'undefined' ? new T.Texture() : new T.TextureLoader().loadAsync('./look/resort/panes.webp'),
])
atlas.flipY = false

// The pack omits the uniform white tint. Restore it once so the drifts
// can use the same settled snow program as the fixed park equipment.
const white = new Uint8Array(data.snow.getAttribute('position').count * 3).fill(255)
data.snow.setAttribute('color', new T.BufferAttribute(white, 3, true))

// One opaque pass for the supports and machinery. Carry roughness and
// metalness at each vertex so the glass and ice don't inherit paint wear.
function hardware() {
  const m = materials.paint.clone()
  m.name = 'resort hardware'
  const finish: T.MeshStandardMaterial['onBeforeCompile'] = (shader) => {
    shader.vertexShader =
      'attribute vec2 finish; varying vec2 vFinish;\n' +
      shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvFinish=finish;')
    shader.fragmentShader =
      'varying vec2 vFinish;\n' +
      shader.fragmentShader.replace(
        '#include <metalnessmap_fragment>',
        `
      #include <metalnessmap_fragment>
      if (vFinish.x>0.) {
        roughnessFactor=vFinish.x;
        metalnessFactor=vFinish.y;
      } else if (vFinish.x<0.) {
        roughnessFactor=.09;
        metalnessFactor=.38;
      } else {
        float worn = texture2D(roughnessMap,vRoughnessMapUv).r;
        diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.42,.47,.49),worn*worn);
      }`,
      )
    // The lighting pass wraps this hook and supplies the shared probes
    // and sun visibility. Stock Three uses the PBR parameters above.
    if (m.onBeforeCompile !== finish) {
      shader.uniforms.paneAtlas = { value: atlas }
      shader.fragmentShader = 'uniform sampler2D paneAtlas;\n' +
        shader.fragmentShader.replace('#include <opaque_fragment>', '#include <opaque_fragment>\n' + windows)
    }
  }
  m.onBeforeCompile = finish
  return m
}

export function resort(scene: T.Scene) {
  const { sites, pen, net, opaque, snow } = data
  const banks = new T.Mesh(snow, materials.snow)
  banks.name = 'Resort drifts'
  banks.receiveShadow = true
  scene.add(banks)
  const mesh = new T.Mesh(net, materials.net)
  mesh.name = 'Finish net'
  mesh.receiveShadow = true
  scene.add(mesh)
  const solid = new T.Mesh(opaque, hardware())
  solid.castShadow = solid.receiveShadow = true
  solid.name = 'Resort'
  scene.add(solid)
  // Packed plates cast with the supports. The snow receives the same
  // shadows as the piste and needs only one additional camera draw.
  const step = stride / 8
  let last = NaN
  const update = (s: number) => {
    const sector = Math.floor(s / step)
    if (sector === last) return
    last = sector
    // Keep the full 250 m shadow reach through the end of the sector,
    // plus room for the longest fence. Leave both chase cameras behind.
    const start = sector * step - 36,
      end = (sector + 1) * step + 260
    let first = 0,
      limit = 0,
      bankStart = 0,
      bankEnd = 0
    for (let i = 0; i < sites.length; i++) {
      if (sites[i].s >= end) break
      limit = sites[i].end
      bankEnd = sites[i].snowEnd
      if (sites[i].s < start) {
        first = limit
        bankStart = bankEnd
      }
    }
    solid.geometry.setDrawRange(first, limit - first)
    banks.geometry.setDrawRange(bankStart, bankEnd - bankStart)
    mesh.visible = pen >= start && pen < end
  }
  update(0)
  return update
}
