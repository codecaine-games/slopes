import {
  DataTexture,
  LoadingManager,
  LinearFilter,
  LinearMipmapLinearFilter,
  Mesh,
  MeshPhysicalMaterial,
  MeshStandardMaterial,
  RepeatWrapping,
  Texture,
  Vector4,
  WebGLRenderer,
  type Object3D,
} from 'three'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { KTX2Loader } from 'three/addons/loaders/KTX2Loader.js'

const skierModel = './look/skier/skier.glb'

export function loadOutfit() {
  const manager = new LoadingManager()
  manager.setURLModifier((url) => {
    if (/^(blob:|data:)/.test(url) || new URL(url, document.baseURI).origin === location.origin) return url
    throw new Error('Skier assets must be local')
  })
  const loader = new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder)
  skierTextures(loader)
  return { loader, model: loader.loadAsync(skierModel) }
}

// The game creates the renderer after loading. Probe the same GPU preference
// only for KTX2 models. Release the probe before decoding the textures.
export function skierTextures(loader: GLTFLoader) {
  loader.register(({ json, options }) => {
    const name = 'SkierTextures'
    if (!json.extensionsUsed?.includes('KHR_texture_basisu')) return { name }
    const probe = new WebGLRenderer({ powerPreference: 'high-performance' })
    // Vite emits both transcoder URLs from three's KTX2Loader in production.
    // In dev the optimized module lives outside its original libs directory.
    const decoder = new KTX2Loader(options.manager)
    if (import.meta.env?.DEV) decoder.setTranscoderPath('/node_modules/three/examples/jsm/libs/basis/')
    decoder.detectSupport(probe)
    probe.dispose()
    probe.forceContextLoss()
    options.ktx2Loader = decoder
    return {
      name,
      afterRoot() {
        decoder.dispose()
        return null
      },
    }
  })
}

type Kind = 'fabric' | 'visor' | 'plastic' | 'leather' | 'metal'

function finish(source: MeshStandardMaterial, kind: Kind, gear?: 'HELMET' | 'BOOT' | 'SKI') {
  const m = new MeshPhysicalMaterial()
  if (source instanceof MeshPhysicalMaterial) m.copy(source)
  else {
    MeshStandardMaterial.prototype.copy.call(m, source)
    m.defines = { STANDARD: '', PHYSICAL: '' }
  }
  m.userData.lookKind = kind
  if (gear) m.defines = { ...m.defines, ['RIDER_' + gear]: 1 }
  for (const value of Object.values(m)) {
    if (value instanceof Texture) value.anisotropy = 8
  }
  return m
}

// The pose moves the pelvis laterally by 40 cm at full edge. Use that
// excursion as a spray estimate. Integrate in metres so a redraw or pause
// cannot accumulate powder. Large seeks start with settled snow.
function snowLoad(model: Object3D, bootHeight: () => number) {
  const hip = model.getObjectByName('Pelvis')
  const load = { value: 0 }
  let last = 0
  return {
    load,
    update() {
      const s = -(model.parent?.position.z ?? 0)
      const step = s - last
      if (!step) return
      last = s
      if (step > 4 || step < 0) {
        load.value = 0.68 * Math.min(1, Math.max(0, s / 64))
        return
      }
      const edge = Math.min(1, Math.abs(hip?.position.x ?? 0) * 2.5)
      // skiFlex gives zero boot offset in flight and during a fall.
      // A fitted side slide puts the pelvis low and out to one side.
      // Compact grabs lower it too, but keep it between the skis.
      const height = hip?.position.y ?? 0
      const unloaded = bootHeight() === 0 && height > 0
      const fallen = unloaded && height < 0.5 && edge > 0.7
      const target = unloaded ? (fallen ? 1 : 0) : 0.68 + 0.32 * edge
      const distance = unloaded ? (fallen ? 1.5 : 24) : target > load.value ? 4 : 55
      load.value += (target - load.value) * (1 - Math.exp(-step / distance))
    },
  }
}

// Keep the mask in bind space as the suit deforms. Both the dust and the
// broad compression folds follow the authored surface through every pose.
function weather(m: MeshPhysicalMaterial, snow: ReturnType<typeof snowLoad>) {
  const compile = m.onBeforeCompile
  const key = m.customProgramCacheKey()
  m.customProgramCacheKey = () => key + ':powder'
  m.onBeforeRender = snow.update
  m.defines = { ...m.defines, RIDER_POWDER: 1 }
  // The outfit packs occlusion, roughness and metalness into one texture.
  // Keep the stock paths for preview models with separate maps.
  const packed = m.roughnessMap && m.roughnessMap === m.aoMap && m.roughnessMap === m.metalnessMap
  if (packed) m.defines.RIDER_PACKED = 1
  m.onBeforeCompile = (shader, renderer) => {
    compile.call(m, shader, renderer)
    if (packed) {
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <metalnessmap_fragment>',
        'float metalnessFactor = metalness * texelRoughness.b;',
      )
    }
    shader.uniforms.snowLoad = snow.load
    shader.vertexShader = 'varying vec3 suitPoint; varying float suitUp;\n' + shader.vertexShader.replace(
      '#include <begin_vertex>',
      `#include <begin_vertex>
      suitPoint = position;
      suitUp = normal.y;`,
    )
    shader.fragmentShader = 'varying vec3 suitPoint; varying float suitUp; uniform float snowLoad;\n' + shader.fragmentShader
  }
  return m
}

const clothFragment = /* glsl */ `
  varying vec3 clothUp;
  vec3 bibRelief;
  float shellCavity;
  // A shallow trough with a convex lip. The first channel is its slope,
  // the second is cavity coverage. Fade both below the pixel footprint.
  vec2 crease(float offset, float width) {
    float t=offset/width;
    float core=exp2(-t*t);
    return vec2(-2.1*t*core,core)*(1.-smoothstep(.65,2.3,fwidth(t)));
  }
  // Two pulls from opposite side seams, one slack fold above the
  // waistband, and a pair of shorter creases behind each bent elbow.
  float shellFolds(inout vec3 n) {
    vec3 p=suitPoint;
    float sleeve=smoothstep(.20,.25,abs(p.x));
    float back=(1.-sleeve)*(1.-smoothstep(-.10,.035,p.z));
    float bow=1.7*p.x*p.x;
    vec2 folds=back*(
       crease(p.y-1.29-.52*p.x+bow,.025)*smoothstep(-.08,.10,p.x)
      +crease(p.y-1.14+.56*p.x+bow,.022)*(1.-smoothstep(-.12,.07,p.x))
      +.76*crease(p.y-1.071-.31*p.x+bow,.021)*smoothstep(-.13,.07,p.x)
      +.69*crease(p.y-.965+.21*p.x-bow,.024));
    float elbow=p.y-1.194+.25*p.z;
    folds+=sleeve*(crease(elbow,.019)+.63*crease(elbow-.056-.62*p.z,.017)
            +.45*crease(p.y-1.015-.32*p.z,.016));
    vec3 axis=clothUp*inversesqrt(max(1.e-6,dot(clothUp,clothUp)));
    n=normalize(n+.45*folds.x*(axis-n*dot(axis,n)));
    return min(1.,folds.y);
  }
  vec3 trouserFolds(inout vec3 n) {
    vec3 p=suitPoint;
    float side=abs(p.x)-.15;
    float back=1.-smoothstep(-.085,.052,p.z);
    float leg=sign(p.x);
    float knee=p.y-.493+.012*leg;
    float cuff=p.y-.192-.009*leg;
    float bow=side*side*2.6;
    float outer=smoothstep(-.080,.053,side);
    float tuck=knee+(.30+.16*leg)*side+.28*(p.z+.10)-bow;
    vec2 folds=back*(
       crease(tuck,.018)
      +(.43+.38*outer)*crease(knee-.053-.24*side+.15*p.z+bow,.014)
      +(.63-.40*outer)*crease(knee+.050+.49*side-.22*(p.z+.10),.016));
    folds+=(.64-.26*outer)*crease(cuff+(.18-.14*leg)*side+.09*p.z-bow,.015)
          +(.23+.40*outer)*crease(cuff-.068-.38*side-.20*p.z+bow,.017)
          +.39*crease(knee-.16+.45*side,.027)*back;
    // The cloth stays taut over the kneecap. Project the leg axis into
    // the tangent plane so the mapped normal cannot flip at a seam.
    vec3 axis=clothUp*inversesqrt(max(1.e-6,dot(clothUp,clothUp)));
    n=normalize(n+1.12*folds.x*(axis-n*dot(axis,n)));
    float thigh=smoothstep(.47,.56,p.y)*(1.-smoothstep(.74,.83,p.y));
    float legPanel=1.-smoothstep(.73,.85,p.y);
    return vec3(1.-.56*min(folds.y,1.),thigh,legPanel);
  }
`

// A mip-filtered thread tile avoids evaluating tiny periodic patterns at
// screen resolution. RG encodes tangent slope, B the roughness variation.
function weave(m: MeshPhysicalMaterial, shell: boolean) {
  // Repeats are authored per UV atlas. Older previews use the original tile.
  const authored = m.userData.weaveRepeats
  const hasWeave = Number.isFinite(authored) && authored > 0
  const repeats = hasWeave ? authored : shell ? 40 : 48
  const grid = hasWeave ? 16 : 32
  const size = 128
  const data = new Uint8Array(size * size * 4)
  const tau = Math.PI * 2
  const height = (x: number, y: number) => {
    const warp = Math.cos((x * tau) / 4)
    const weft = Math.cos((y * tau) / 4)
    if (!shell) return 0.23 * Math.cos(((x + y) * tau) / 8) + 0.08 * warp * weft
    const cord = (v: number) => ((1 + Math.cos((v * tau) / grid)) * 0.5) ** (hasWeave ? 10 : 26)
    return 0.095 * (warp + weft) + (hasWeave ? 0.24 : 0.42) * (cord(x) + cord(y))
  }
  for (let y = 0, i = 0; y < size; ++y) {
    for (let x = 0; x < size; ++x) {
      data[i++] = 128 + 84 * (height(x - 1, y) - height(x + 1, y))
      data[i++] = 128 + 84 * (height(x, y + 1) - height(x, y - 1))
      data[i++] = 128 + 104 * height(x, y)
      data[i++] = 255
    }
  }
  const tile = new DataTexture(data, size, size)
  tile.wrapS = tile.wrapT = RepeatWrapping
  tile.generateMipmaps = true
  tile.magFilter = LinearFilter
  tile.minFilter = LinearMipmapLinearFilter
  tile.anisotropy = 8
  tile.needsUpdate = true
  m.addEventListener('dispose', () => tile.dispose())
  m.sheen = 0.43
  m.sheenColor.set(0xb9b4aa)
  m.sheenRoughness = 0.76
  m.defines = { ...m.defines, [shell ? 'RIDER_SHELL' : 'RIDER_BIB']: 1 }
  m.customProgramCacheKey = () => (shell ? 'ripstop' : 'twill') + repeats
  m.onBeforeCompile = (shader) => {
    shader.vertexShader =
      'varying vec3 clothUp;\n' +
      shader.vertexShader.replace(
        '#include <skinnormal_vertex>',
        `#include <skinnormal_vertex>
        vec3 axis = vec3(0.,1.,0.);
        #ifdef USE_SKINNING
          axis = mat3(skinMatrix)*axis;
        #endif
        clothUp = normalMatrix*axis;`,
      )
    shader.fragmentShader = clothFragment + shader.fragmentShader
    shader.uniforms.uWeave = { value: tile }
    shader.fragmentShader =
      'uniform sampler2D uWeave;\n' +
      shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
      #ifdef USE_NORMALMAP_TANGENTSPACE
        vec3 yarn = texture2D(uWeave, vNormalMapUv * ${repeats.toFixed(1)}).rgb - 0.502;
        normal = normalize(normal + tbn * vec3(yarn.xy * 2.0, 0.0));
        roughnessFactor = clamp(roughnessFactor - yarn.z * .52, .1, 1.);
        diffuseColor.rgb *= 1. + yarn.z * .65;
      #endif
      #ifdef RIDER_BIB
        bibRelief = trouserFolds(normal);
      #else
        shellCavity = shellFolds(normal);
      #endif`,
      )
  }
}

// Select whole triangles from the v2 atlas islands. Only the runtime draw
// index is partitioned. Skis share a source index, so never edit it in place.
function slots(
  mesh: Mesh,
  materials: MeshPhysicalMaterial[],
  pick: (u: number, v: number, y: number) => number,
) {
  const geometry = mesh.geometry
  const index = geometry.getIndex()!
  const uv = geometry.getAttribute('uv')
  const position = geometry.getAttribute('position')
  const batches = materials.map(() => new Array<number>())
  for (let i = 0; i < index.count; i += 3) {
    const a = index.getX(i),
      b = index.getX(i + 1),
      c = index.getX(i + 2)
    const u = (uv.getX(a) + uv.getX(b) + uv.getX(c)) / 3
    const v = (uv.getY(a) + uv.getY(b) + uv.getY(c)) / 3
    const y = (position.getY(a) + position.getY(b) + position.getY(c)) / 3
    batches[pick(u, v, y)].push(a, b, c)
  }
  geometry.setIndex(batches.flat())
  geometry.clearGroups()
  let start = 0
  batches.forEach((batch, i) => {
    geometry.addGroup(start, batch.length, i)
    start += batch.length
  })
  mesh.material = materials
}

// The metal slot contains the tapered shaft above the basket and the point
// below it. Give only the shaft a half-pixel fringe, leaving the shadow
// caster, grip, basket and point at their authored size.
function poleMetal(source: MeshStandardMaterial) {
  const metal = finish(source, 'metal')
  const viewport = new Vector4()
  const height = { value: 900 }
  metal.transparent = true
  metal.onBeforeRender = (renderer) => {
    renderer.getCurrentViewport(viewport)
    height.value = viewport.w
  }
  metal.onBeforeCompile = (shader) => {
    shader.uniforms.poleHeight = height
    shader.vertexShader =
      'uniform float poleHeight; varying vec3 shaft;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
        shaft = vec3(0.);
        if (position.y > -1.) {
          vec3 centre = (modelViewMatrix * vec4(0.,position.y,0.,1.)).xyz;
          vec3 axis = modelViewMatrix[1].xyz;
          vec2 tangent = axis.xy - centre.xy * (axis.z / centre.z);
          vec2 normal2D = vec2(-tangent.y,tangent.x) / max(.0001,length(tangent));
          float pixels = -.5 * poleHeight * projectionMatrix[1][1] / centre.z;
          float radius = length(position.xz) * pixels;
          float thin = 1. - smoothstep(1.,2.,radius);
          transformed.xz *= 1. + .6 * thin / max(.001,radius);
          vec3 offset = mat3(modelViewMatrix) * vec3(transformed.x,0.,transformed.z);
          shaft = vec3(dot(normal2D,offset.xy - centre.xy * (offset.z / centre.z)) * pixels,radius,thin);
        }`,
      )
    shader.fragmentShader =
      'varying vec3 shaft;\n' +
      shader.fragmentShader.replace(
        '#include <opaque_fragment>',
        `#include <opaque_fragment>
        // Integrate across the projected cylinder. A highlight smaller
        // than a pixel must not turn the whole width into a sky reflection.
        float coverage = clamp(.5 + shaft.y - abs(shaft.x),0.,1.);
        gl_FragColor.a *= mix(1.,coverage,shaft.z);
        float light = dot(gl_FragColor.rgb,vec3(.2126,.7152,.0722));
        gl_FragColor.rgb /= 1. + 12. * shaft.z * light;
        float strip = (shaft.x + .34 * shaft.y) / max(.48, .28 * shaft.y);
        gl_FragColor.rgb += vec3(.18,.20,.23) * exp2(-strip*strip) * smoothstep(.24,1.4,shaft.y);`,
      )
  }
  return metal
}

export function skierMaterials(model: Object3D, bootHeight = () => model.position.y) {
  // Ignore the visual clearance offset when deciding whether to shed snow.
  const snow = snowLoad(model, bootHeight)
  model.traverse((mesh) => {
    if (!(mesh instanceof Mesh)) return
    mesh.castShadow = mesh.receiveShadow = true
    const source = mesh.material
    if (!(source instanceof MeshStandardMaterial)) return
    switch (source.name) {
      case 'Ridge / Shell':
      case 'Ridge / Bib': {
        const cloth = finish(source, 'fabric')
        cloth.normalScale.setScalar(source.name === 'Ridge / Shell' ? 1.57 : 1.19)
        weave(cloth, source.name === 'Ridge / Shell')
        mesh.material = weather(cloth, snow)
        break
      }
      case 'Ridge / Visor': {
        const mirror = finish(source, 'visor')
        mirror.clearcoat = 0.93
        mirror.clearcoatRoughness = 0.07
        mirror.envMapIntensity = 1.2
        mirror.iridescence = 0.21
        mirror.iridescenceThicknessRange = [170, 240]
        const helmet = weather(finish(source, 'plastic', 'HELMET'), snow)
        helmet.roughness = 0.57
        mirror.roughness = 0.72
        mirror.onBeforeCompile = (shader) => {
          shader.fragmentShader = shader.fragmentShader.replace(
            '#include <opaque_fragment>',
            `#include <opaque_fragment>
            vec3 ray = reflect(-vViewPosition,normal) * inversesqrt(max(.0001,dot(vViewPosition,vViewPosition)));
            float rise = (vec4(ray,0.) * viewMatrix).y;
            // Increase contrast between the snowfield and the reflected ridge.
            gl_FragColor.rgb *= mix(vec3(1.46,1.54,1.78),vec3(.63,1.24,1.87),smoothstep(-.26,.36,rise));`,
          )
        }
        const leather = finish(source, 'leather')
        leather.normalScale.setScalar(1.65)
        leather.roughness = 0.74
        slots(mesh, [helmet, mirror, leather], (u, v) =>
          v > 0.46 ? 2 : v > 0.278 && u < 0.356 ? 1 : 0,
        )
        break
      }
      case 'Boot':
        mesh.material = weather(finish(source, 'plastic', 'BOOT'), snow)
        break
      case 'Ski': {
        const sheet = finish(source, 'plastic', 'SKI')
        sheet.clearcoat = 0.48
        sheet.clearcoatRoughness = 0.22
        slots(mesh, [sheet, finish(source, 'metal', 'SKI')], (_, v) =>
          (v > 0.29 && v < 0.336) || v > 0.412 ? 1 : 0,
        )
        break
      }
      case 'Pole':
        slots(mesh, [weather(finish(source, 'plastic'), snow), poleMetal(source)], (_, __, y) =>
          (y < -0.135 && y > -0.985) || y < -1.03 ? 1 : 0,
        )
        break
    }
  })
}
