import * as T from 'three'
import { snowMaterial } from '../alpine'
import { sunDir } from '../lighting/sun'
import { randomStream } from './contact'

// Tile broken grains over the banks. One half metre per repeat. The larger
// clumps break up the silhouette in the mesh. The finer grains catch sun here.
function crystals() {
  const size = 256
  const noise = randomStream(3638)
  const h = new Float32Array(size * size)
  for (let i = 0; i < h.length; i++) h[i] = noise() * 0.22
  const index = (x: number, y: number) => (x & 255) + (y & 255) * size
  for (let i = 0; i < 3900; i++) {
    const radius = 1 + noise() ** 4 * 9
    const cx = Math.floor(noise() * size),
      cy = Math.floor(noise() * size)
    const height = radius * (0.14 + noise() * 0.4)
    for (let y = -Math.floor(radius); y <= radius; y++) {
      for (let x = -Math.floor(radius); x <= radius; x++) {
        const z = 1 - (x * x + y * y) / (radius * radius)
        if (z > 0) h[index(cx + x, cy + y)] += Math.sqrt(z) * height
      }
    }
  }
  const data = new Uint8Array(size * size * 4)
  const n = new T.Vector3()
  for (let i = 0; i < h.length; i++) {
    const x = i % size,
      y = i >> 8
    n.set(h[index(x - 1, y)] - h[index(x + 1, y)], h[index(x, y - 1)] - h[index(x, y + 1)], 2).normalize()
    data[4 * i] = 127.5 * (n.x + 1)
    data[4 * i + 1] = 127.5 * (n.y + 1)
    data[4 * i + 2] = 127.5 * (n.z + 1)
    data[4 * i + 3] = Math.min(255, h[i] * 68)
  }
  return grainMap(data, size)
}

// The 25.6 cm tile repeats after eight large cells. Site offsets repeat with
// it, while facet directions vary over 64 cells to break up the highlights.
const cells = 8
const jitter = 0.54

function packedSnow(sites: Uint8Array) {
  const size = 128
  const random = randomStream(6731)
  const index = (x: number, y: number) => (x & 127) + (y & 127) * size
  const h = new Float32Array(size * size)
  // Take the upper envelope of round caps. Smaller grains fill the gaps
  // between larger neighbours without erasing their rounded shoulders.
  function layer(count: number, min: number, max: number, lift: number) {
    const pitch = size / count
    for (let row = 0; row < count; row++) {
      for (let col = 0; col < count; col++) {
        const site = (row * 64 + col) * 4
        const u = count === cells ? sites[site] / 255 : random()
        const v = count === cells ? sites[site + 1] / 255 : random()
        const cx = pitch * (col + 0.5 + jitter * (u - 0.5)) - 0.5
        const cy = pitch * (row + 0.5 + jitter * (v - 0.5)) - 0.5
        const radius = min + (max - min) * random()
        const rise = lift * (0.66 + 0.52 * random())
        const inv = 1 / (radius * radius)
        for (let y = Math.ceil(cy - radius); y <= cy + radius; y++) {
          for (let x = Math.ceil(cx - radius); x <= cx + radius; x++) {
            const cap = 1 - ((x - cx) ** 2 + (y - cy) ** 2) * inv
            if (cap <= 0) continue
            const k = index(x, y)
            h[k] = Math.max(h[k], Math.sqrt(cap) * rise)
          }
        }
      }
    }
  }
  // Two millimetres per texel. Diameters range from 5 to 40 mm.
  layer(cells, 5.75, 10, 3.85)
  layer(16, 3.1, 5.6, 3.05)
  layer(32, 1.25, 2.9, 2.12)
  const data = new Uint8Array(size * size * 4)
  for (let i = 0; i < h.length; i++) {
    const x = i % size, y = i >> 7
    const dx = h[index(x - 1, y)] - h[index(x + 1, y)]
    const dy = h[index(x, y - 1)] - h[index(x, y + 1)]
    data[4 * i] = 128 + 120 * T.MathUtils.clamp(dx, -1, 1)
    data[4 * i + 1] = 128 + 120 * T.MathUtils.clamp(dy, -1, 1)
    // Local convexity catches skylight. Sample two blockers in the low
    // sun direction for a short pocket in the lee of each grain.
    const ring = (h[index(x - 4, y)] + h[index(x + 4, y)] +
      h[index(x, y - 4)] + h[index(x, y + 4)]) * 0.25
    const cover = Math.max(h[index(x - 2, y + 2)], h[index(x - 5, y + 5)] - 0.52)
    data[4 * i + 2] = 255 * T.MathUtils.clamp(0.5 + 0.38 * (h[i] - ring), 0, 1)
    data[4 * i + 3] = 255 * T.MathUtils.clamp(0.5 + 0.39 * (h[i] - cover + 0.18), 0, 1)
  }
  return grainMap(data, size)
}

// Fixed crystal centres and facet directions. Project each unit vector
// onto the upper hemisphere here to avoid trigonometry per fragment.
function facets() {
  const size = 64
  const random = randomStream(875)
  const data = new Uint8Array(size * size * 4)
  // Mask both coordinates to the first 8 × 8 sites in the RGBA atlas.
  const cellMask = ((cells - 1) * size + cells - 1) * 4
  for (let i = 0; i < data.length; i += 4) {
    const angle = 2 * Math.PI * random()
    const radius = Math.sqrt(1 - random() ** 2)
    const cell = i & cellMask
    data[i] = i === cell ? 255 * random() : data[cell]
    data[i + 1] = i === cell ? 255 * random() : data[cell + 1]
    data[i + 2] = 127.5 * (1 + radius * Math.cos(angle))
    data[i + 3] = 127.5 * (1 + radius * Math.sin(angle))
  }
  const texture = new T.DataTexture(data, size, size)
  texture.needsUpdate = true
  return { sites: texture, packed: packedSnow(data) }
}

// Keep isolated fragments separate from the densely packed groove normals.
// UV axes follow world X and downhill (-Z). Bake a short lee shadow into
// each fragment so the direct light falls away without a dark ring in shade.
function scatter() {
  const size = 128
  const random = randomStream(5131)
  const index = (x: number, y: number) => (x & 127) + (y & 127) * size
  const h = new Float32Array(size * size)
  for (let i = 0; i < 290; i++) {
    const x = Math.floor(random() * size), y = Math.floor(random() * size)
    const radius = 0.9 + 3.8 * random() ** 5
    const span = Math.ceil(radius)
    const skew = random() - 0.5
    const aspect = 1 + 0.8 * random()
    for (let v = -span; v <= span; v++) {
      for (let u = -span; u <= span; u++) {
        const a = Math.abs(u + skew * v), b = Math.abs(v * aspect)
        const edge = Math.max(a, b, 0.68 * (a + b))
        const k = index(x + u, y + v)
        h[k] = Math.max(h[k], (radius - edge) * (0.53 + 0.32 * random()))
      }
    }
  }
  const data = new Uint8Array(h.length * 4)
  for (let i = 0; i < h.length; i++) {
    const x = i % size, y = Math.floor(i / size)
    let shadow = 0
    for (let d = 1; d <= 6; d++) {
      const sx = Math.round(sunDir.x * d), sy = Math.round(-sunDir.z * d)
      const cover = h[index(x + sx, y + sy)] - h[i] - sunDir.y * d
      shadow = Math.max(shadow, Math.min(1, cover * 1.5))
    }
    // Turn the receiving normal away from the direct beam. Sky fill
    // still reaches the patch, including in a tree's shadow.
    const occlusion = shadow * Math.max(0, 1 - h[i] * 1.8)
    const dx = h[index(x - 1, y)] - h[index(x + 1, y)] - 1.6 * sunDir.x * occlusion
    const dy = h[index(x, y - 1)] - h[index(x, y + 1)] + 1.6 * sunDir.z * occlusion
    data[4 * i] = 128 + 65 * T.MathUtils.clamp(dx, -1.9, 1.9)
    data[4 * i + 1] = 128 + 65 * T.MathUtils.clamp(dy, -1.9, 1.9)
    data[4 * i + 2] = 255 * shadow
    data[4 * i + 3] = 255 * Math.min(1, h[i] * 1.8)
  }
  return grainMap(data, size)
}

function grainMap(data: Uint8Array, size: number) {
  const texture = new T.DataTexture(data, size, size)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.magFilter = T.LinearFilter
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.generateMipmaps = texture.needsUpdate = true
  return texture
}

export function trackMaterial(
  capacity: number,
  stride: number,
  cursor: T.Uniform<number>,
  rider: T.Uniform<T.Vector2>,
  clock: T.Uniform<number>,
) {
  const normalMap = crystals()
  const debris = scatter()
  const { sites, packed } = facets()
  packed.anisotropy = 2
  const material = snowMaterial()
  material.setValues({
    normalMap,
    roughness: 0.35,
    metalness: 0,
    transparent: true,
    polygonOffset: true,
    polygonOffsetFactor: -0.15,
    polygonOffsetUnits: -1,
  })
  material.userData = { lookKind: 'track' }
  material.addEventListener('dispose', () => {
    normalMap.dispose()
    debris.dispose()
    packed.dispose()
    sites.dispose()
  })
  material.onBeforeCompile = (shader) => {
    shader.uniforms.trackSun = { value: sunDir }
    shader.uniforms.trackDebris = { value: debris }
    shader.uniforms.trackPacked = { value: packed }
    shader.uniforms.trackSites = { value: sites }
    shader.uniforms.trackClock = clock
    shader.uniforms.trackCursor = cursor
    shader.uniforms.trackRider = rider
    shader.vertexShader =
      'flat varying float trackDeposit; attribute float lift, pressure, birth; uniform vec2 trackRider; attribute vec3 bank; varying vec3 relief; varying vec3 trench; varying float loaded, fresh; uniform float trackCursor, trackClock;\n' +
      shader.vertexShader
        .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = vec3(normal.x, 1., normal.y);')
        .replace(
          '#include <project_vertex>',
          /* glsl */ `
        // Settle the raised silhouette before dropping the inner
        // sections. Leave the compacted groove and grain on the bed.
        float range = length(position.xz - trackRider);
        fresh = 1. - smoothstep(.65,3.8,trackClock-birth);
        transformed.y -= lift * (1. - fresh*(smoothstep(.32,1.1,range) - smoothstep(16.,20.,range)));
        #include <project_vertex>
        float slot = floor(float(gl_VertexID) / ${stride}.);
        // Only loaded shoulders occlude the sun. A negative pressure
        // marks snow scraped across the direction of travel.
        float column = mod(float(gl_VertexID), ${stride}.);
        float across = mod(column,12.) - 5.5;
        // Columns 48..75 carry either unpressurized crumbs or four
        // seven-point sections from the foot to the outside of the cut.
        // Signed irradiance stores the orientation on these sections.
        if (column >= 48. && column < 76. && pressure > 0.) {
          float j = mod(column - 48.,7.);
          across = sign(bank.y) * (2. + .5*j + .5*step(5.5,j) - .5*step(j,.5));
        }
        trench = vec3(across*.58, max(0.,pressure)*(1.-bank.x), max(0.,-pressure));
        // Let the cut shadow die out above the foot of the wall.
        loaded = smoothstep(.08,.49,pressure);
        trench.y *= 1. - loaded * (.46 + .46 * smoothstep(1.5,2.5,abs(across)));
        float age = mod(trackCursor - slot - 1., ${capacity}.);
        float fade = 1. - smoothstep(${capacity - 256}., ${capacity - 1}., age);
        // Wind fills old cuts from the outside in. Lose the loose lip
        // and clods completely. Retain only a translucent, settled bed.
        fade *= mix(.48 * (1. - clamp(bank.x,0.,1.)), 1., fresh);
        bool powder = bank.x >= 2.;
        // Powder and the ski bed occupy separate triangles. Do not classify
        // helper fragments from an extrapolated loose grain value.
        trackDeposit = powder ? 1. : 0.;
        if (powder) fade *= 1. - smoothstep(.48,3.25,trackClock - (bank.x - 2.));
        if (powder) loaded = 1.;
        // Each dome is independent of the strip's column coordinates.
        if (bank.x > 1.1 && !powder) {
          fade *= 1. - smoothstep(6.,12.,length(mvPosition.xyz));
          loaded = 1.;
          trench = vec3(2.,0.,0.);
        }
        relief = vec3(powder ? 2. : bank.x, abs(bank.y), bank.z * fade *
          (1. - smoothstep(19., 32., length(mvPosition.xyz))));
      `,
        )
    shader.fragmentShader =
      'flat varying float trackDeposit; uniform vec3 trackSun; uniform sampler2D trackDebris, trackPacked, trackSites; varying vec3 relief; varying vec3 trench; varying float loaded, fresh;\n' +
      shader.fragmentShader
        .replace(
          '#include <color_fragment>',
          /* glsl */ `
        #include <color_fragment>
        bool deposit = trackDeposit > .5;
        float loose = clamp(relief.x,0.,1.);
        vec4 granules = texture2D(normalMap, vNormalMapUv);
        float grain = granules.a;
        float grazing = 1. - smoothstep(.04,.36,abs(dot(normalize(vViewPosition),normalize(vNormal))));
        // A pixel footprint in large cells. The mip chain filters the
        // finer grains first, then the whole bank falls back to smooth snow.
        vec2 grid = vNormalMapUv * 15.625;
        vec2 dx = dFdx(grid), dy = dFdy(grid);
        float span = max(length(dx),length(dy));
        vec2 scatterSlope = vec2(0.);
        vec2 chisel = vec2(0.);
        float crest = 0.;
        float floorMask = 0.;
        if (deposit) {
          // Coverage comes from separate chips. A little fine dust softens
          // the grooming only at the crest. The rest stays transparent.
          vec4 chip = texture2D(trackDebris, vNormalMapUv*.53);
          float shadow = chip.b*(1.-chip.a);
          float dust = (.08+.44*relief.z)*(.28+.72*grain);
          float fragments = sqrt(relief.z) * (1.26*chip.a + 1.13*shadow);
          diffuseColor.a *= min(1., relief.z*dust + fragments);
          diffuseColor.rgb *= relief.y * (1.+.37*chip.a-.23*shadow);
          scatterSlope = (chip.rg-.5)*1.85;
        } else {
          diffuseColor.rgb *= relief.y * (1. + (.12 * (grain-.3) - .15*grazing) * loose);
          // Keep the light imprint of an unloaded, running ski. Under
          // pressure the chips fuse into an opaque crest with a soft toe.
          float chips = smoothstep(.14,.63,grain);
          float crust = relief.z * (1. + (1.31*chips-.46)*loose);
          diffuseColor.rgb *= 1. + loose*(1.-loaded)*(.73*(chips-.37) + .64*(granules.r-.5));
          float across = abs(trench.x);
          float cut = smoothstep(.25,.92,across+.31*(grain-.38)) * trench.y;
          diffuseColor.rgb *= 1. - cut * vec3(.41,.35,.26);
          floorMask = loaded * (1.-smoothstep(.61,1.06,across+.14*(grain-.38)));
          float lip = smoothstep(1.33,1.48,across);
          float wall = loaded * smoothstep(.85,.99,across)*(1.-lip);
          // The ski cuts parallel scores at roughly 1.5 cm spacing.
          // Fade the fine pass first as the projected width approaches a pixel.
          float furrow = vNormalMapUv.x * 31.;
          float pixelWidth = fwidth(furrow);
          float scrape = sin(6.283185*furrow)*(1.-smoothstep(.22,.5,pixelWidth))
            + .46*sin(10.7*furrow)*(1.-smoothstep(.13,.29,pixelWidth));
          scrape *= floorMask*(.57+.43*fresh);
          // Horizontal strata stop at the top of the wall. Resolve
          // them only while several pixels still span a layer.
          float bands = sin(44.*across)*wall*(1.-smoothstep(1.2,3.,44.*fwidth(across)));
          chisel.x = .145*scrape + .09*bands;
          // Freshly compacted snow sees more blue sky than direct sun.
          diffuseColor.rgb *= (1. + .26*scrape - .12*wall + .16*bands)
            * (1. - vec3(.46,.38,.26)*floorMask*fresh);

          vec4 snow = texture2D(trackPacked,grid / ${cells}.);
          float bank = loaded*lip*(1.-smoothstep(2.28,3.14,across));
          crest = bank*fresh;
          float detail = fresh*(1.-smoothstep(.22,.66,span));
          float reliefLight = detail*(1.96*(snow.b-.5) + 1.43*(snow.a-.5));
          chisel += (snow.rg-.5)*detail*(1.19*crest+.07*wall);
          diffuseColor.rgb *= max(.24, 1.+crest*(.26+.53*fresh+reliefLight)+wall*.08*reliefLight);
          crust = mix(crust,relief.z*(1.18+.52*bank*reliefLight+.24*fresh*floorMask),loaded);
          diffuseColor.a *= min(1.,crust*1.07);
        }
        if (trench.z > .001) {
          // The two halves share a distance coordinate. A yawed ski
          // chatters across the slide and leaves ragged transverse cuts.
          vec2 p = vNormalMapUv;
          float comb = texture2D(normalMap,vec2(p.x*.13, p.y*1.18 + .026*p.x*p.x)).a;
          float scrape = smoothstep(.21,.76,comb+.29*grain);
          diffuseColor.rgb *= 1.04 - .37*scrape*trench.z;
          diffuseColor.a *= .83 + .32*scrape;
        }
        if (relief.x < 0.) {
          vec2 p = vNormalMapUv;
          float radius = length(p);
          float basket = 1.-smoothstep(.045,.13,abs(radius-.53));
          float hole = 1.-smoothstep(.12,.27,radius);
          float rim = smoothstep(.61,.7,radius);
          float light = .87 - .72*hole - basket*(.43-.42*p.x) + .39*rim;
          diffuseColor.rgb *= vec3(light,light+.05,light+.13);
          diffuseColor.a *= 1.-smoothstep(.69,.85,radius);
        }
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          '#include <roughnessmap_fragment>\nroughnessFactor += (.24 + .15*grazing) * loose - .03*floorMask;',
        )
        .replace(
          '#include <normal_fragment_maps>',
          /* glsl */ `
        if (deposit) {
          normal = normalize(tbn * vec3(scatterSlope,1.));
        } else {
          float blend = .045 + .54 * loose*(1.-.91*loaded);
          normal = normalize(tbn * (vec3(chisel,1.-blend) + blend*(granules.xyz*2.-1.)));
        }
      `,
        )
        .replace(
          '#include <opaque_fragment>',
          /* glsl */ `
        // Stock lights have no visibility term. The alpine pass replaces
        // this default with its shadow sample before opaque_fragment.
        float lookSun = 1.;
        #include <opaque_fragment>
        // The lighting pass replaces everything up to opaque_fragment.
        // Keep this after its screen derivatives and before writing depth.
        if (relief.z <= .001 || diffuseColor.a < .01) discard;
        // Low-angle reflection from the compressed base. Approximate
        // the bright horizon with a cool sky lobe in scene-linear light.
        gl_FragColor.rgb += vec3(.035,.062,.103)*grazing*floorMask;
        // A flat ski bears weight even with no lateral edge pressure.
        // In shadow the cut sees less sky, the loose lip sees more.
        // Keep this broad response independent of the grain footprint.
        if (!deposit && lookSun < 1. && relief.x >= 0.) {
          float sky = (1.-lookSun)*(1.-trench.z);
          float bed = (1.-loose)*(1.-.64*floorMask);
          float lip = loose*(1.-loaded)*fresh;
          gl_FragColor.rgb *= 1. + sky*(.83*lip - vec3(.51,.45,.32)*bed);
          gl_FragColor.rgb += vec3(.018,.033,.058)*grazing*bed*sky*fresh;
        }
        // Use the same projected crystal footprint as the piste. Anchor
        // sites to the cut, jitter their centres, and fade to the sheen
        // when a footprint spans half a cell. Only a lit facet can flash.
        // Sky fill is blue even on bright beads. Isolate the warm direct
        // component so elevated pigment alone cannot flash in deep shade.
        float sun = smoothstep(.07,.55,outgoingLight.r-.79*outgoingLight.b);
        float beam = sun*crest*(.22+.78*fresh);
        if (beam > 0. && span < .47) {
          vec4 seed = texelFetch(trackSites,ivec2(floor(grid)) & 63,0);
          vec2 axis = 2.*seed.zw-1.;
          vec3 sum = trackSun + (vec4(normalize(vViewPosition),0.)*viewMatrix).xyz;
          vec3 halfDir = sum * inversesqrt(max(1.e-12,dot(sum,sum)));
          float alignment = dot(halfDir.xz,axis) + halfDir.y*sqrt(max(0.,1.-dot(axis,axis)));
          float det = abs(dx.x*dy.y-dx.y*dy.x);
          float cone = .34*min(1.,.024/max(.001,det));
          float flash = smoothstep(1.-cone,1.-.28*cone,alignment);
          vec2 d = fract(grid)-.5-(seed.xy-.5)*${jitter};
          vec2 pixel = vec2(d.x*dy.y-d.y*dy.x,d.y*dx.x-d.x*dx.y) / max(1.e-6,det);
          float core = exp2(-1.45*dot(pixel,pixel));
          gl_FragColor.rgb += vec3(35.,34.,33.)*beam*flash*core*(1.-smoothstep(.2,.47,span));
        }
      `,
        )
  }
  return material
}
