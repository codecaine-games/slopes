import * as T from 'three'
import { sunDir } from '../../lighting/sun'

// Close band of the piste crystal model in lighting/snow.ts. Use the same
// world grid, seed texture, facet direction and footprint in pixels. The
// bough mesh ends at 7.5 m, before the distant bands take over.
const crystals = /* glsl */ `
  uniform sampler2D pillows, snowGrain;
  uniform vec3 treeSun;
  float boughGlint(vec2 site, vec3 halfVector, float path) {
    vec2 grid=43.*site;
    vec2 dx=dFdx(grid),dy=dFdy(grid);
    float span=max(length(dx),length(dy));
    if(span>=.47) return 0.;
    vec4 seed=texelFetch(snowGrain,ivec2(floor(grid)) & 255,0);
    float azimuth=6.2831853*seed.z;
    vec2 plane=vec2(cos(azimuth),sin(azimuth))*sqrt(1.-seed.w*seed.w);
    float alignment=dot(halfVector,vec3(plane.x,seed.w,plane.y));
    float det=max(1.e-6,abs(dx.x*dy.y-dx.y*dy.x));
    float grazing=smoothstep(2.25,6.,span*span/det);
    float cone=(.18+.14*path+grazing*(.06+.4*path))*min(1.,.014/det);
    float flash=smoothstep(1.-cone,1.-.28*cone,alignment);
    vec2 delta=fract(grid)-.5-(seed.xy-.5)*.57;
    vec2 q=vec2(delta.x*dy.y-delta.y*dy.x,delta.y*dx.x-delta.x*dx.y);
    float big=seed.y*seed.y*seed.y;
    q/=det*(.47+.58*big+.1*grazing*path);
    q.x*=1.-.53*grazing;
    return flash*(1.-smoothstep(.14,.47,span))*(1.9+3.*big)*exp2(-1.45*dot(q,q));
  }
`

// Let the lower whorls settle into powder. Follow the local grade at the
// tips so the tree stays upright, even on a steep bank. Fold the skirt
// inward on the piste verge and keep the narrow saplings clear.
const clearance = /* glsl */ `
  if (bud > 0.) {
    float low = 1. - smoothstep(1., 4.6, position.y);
    float edge = 1. - treeData.y;
    transformed.xz *= 1. - low * edge;
    transformed.y += low * (clamp(dot(transformed.xz,treeData.zw),-1.2,1.2)
                           + edge * 1.65 + .15 * max(0.,1./instanceMatrix[1].y-1.));
  }
`

// The unit well has a 2.65 m radius. Both the normal and the vertex
// follow the fitted bed, including the mound shared by close trunks.
const apron = /* glsl */ `
  attribute vec4 drift, bed;
  uniform sampler2D treeRim;
  vec3 bedShape(vec2 p) {
    vec2 slope = treeData.zw;
    vec2 bend = 2.*bed.xz*p + bed.y*p.yx;
    float y = dot(p, slope + .5*bend);
    vec2 d = (p - drift.zw) / drift.x;
    float hill = max(0.,1. - dot(d,d)*.68);
    float rise = .36*drift.y;
    vec3 inner = vec3(slope + bend - (2.72*rise*hill/drift.x)*d, y + rise*hill*hill);
    float blend = smoothstep(1.15,2.65,length(position.xz));
    if (blend <= 0.) return inner;
    int i = int(bed.w + uv.x);
    vec3 rim = texelFetch(treeRim,ivec2(i % 1024,i / 1024),0).xyz;
    rim.z += dot(p - normalize(p) * (2.65 * drift.x),rim.xy);
    return mix(inner,rim,blend);
  }
`

// Box-filtered alpha quantiles from textures.py. A narrow hashed cutoff
// gives fractional edge coverage on the single-sample HDR target. Keep
// the distant and depth silhouettes deterministic at subpixel sizes.
const coverage = /* glsl */ `
  vec2 dx = dFdx(vMapUv), dy = dFdy(vMapUv);
  float footprint = 2048. * max(length(dx), length(dy));
  bool coarse = max(vMapUv.x, vMapUv.y) < .5;
  float cutoff;
  if (coarse) {
    bool terminal = min(vMapUv.x, vMapUv.y) > .25;
    cutoff = terminal ? .45 : .59;
    cutoff = mix(cutoff, terminal ? .29 : .34, smoothstep(128., 256., footprint));
  } else {
    float hash = fract(52.982 * fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715))));
    cutoff = .47 + .065 * smoothstep(3.,32.,footprint)
           + .15 * (hash-.5) * (1.-smoothstep(64.,128.,footprint));
  }
  diffuseColor.a += .5 - cutoff;
`

// The lighting pass consumes the final pigment and normal. Interpolate
// occlusion, growth and optical path separately, so even two sides of
// one shoot can have different colours under grazing and transmitted sun.
// Both sprig maps share UVs. Reuse the derivatives from before the alpha
// and atlas fade discards, while the neighbouring samples are still active.
const pigment = /* glsl */ `
  vec4 sprig = textureGrad(normalMap, vNormalMapUv, dx, dy);
  ${T.ShaderChunk.normal_fragment_maps.replaceAll('texture2D( normalMap, vNormalMapUv )', 'sprig')}
  vec3 light = mat3(viewMatrix) * treeSun;
  float behind = max(0., -dot(normal, light));
  float through = max(0., dot(-normalize(vViewPosition), light));
  float thin = max(0., shoot.z) * (.68 + .32 * (1. - min(1., diffuseColor.a)));
  float amber = thin * (behind + through * through * through);
  vec3 flush = mix(vec3(.53,.78,1.12),vec3(2.55,1.98,1.36),shoot.y);
  float occlusion = mix(.34,1.24,shoot.x);
  diffuseColor.rgb *= flush * occlusion * (1. + amber * vec3(2.93,1.99,.56));
  // The underside and hanging tips stay green. Reduce the snowfield
  // return deep in the crown before applying the dust on top.
  float dust = shoot.w * max(0., sprig.a - .004) * (1. - .43*shoot.z);
  // A little light reaches the back of snow caught across a fork.
  if (!gl_FrontFacing) dust *= .14;
  float lightAccess = smoothstep(.18,.99,shoot.x);
  diffuseColor.rgb *= mix(1.,.035+.49*lightAccess*lightAccess,lee);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.84,.89,.96), dust);
`

// The light pass transmits the sun through needle materials. Tint the
// waxy tips separately from the sheltered wood. Powder lies on upward
// tufts even when seen through a gap from underneath the branch.
const frost = /* glsl */ `
  float tip=abs(fract(vMapUv.x*4.)*2.-1.);
  float sky=mix(.40,1.32,tint.x);
  float outer=smoothstep(.35,.88,tip);
  float green=smoothstep(-.018,.006,diffuseColor.g-diffuseColor.r);
  float top=smoothstep(-.15,.72,tint.w);
  float snow=top*(.12+.45*tint.z)*smoothstep(.011,.098,diffuseColor.g);
  float ice=(snow+outer*(.16+.14*tint.z))*green;
  diffuseColor.rgb*=sky*mix(vec3(.44,.81,1.03),vec3(1.19,1.36,.85),tint.y);
  diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.72,.82,.93),ice);
`

// Keep the trunk's grain continuous across branch levels. Frost catches
// first in the dark cracks and on windward shelves between bark plates.
const rime = /* glsl */ `
  if(crust>0.) {
    vec3 trunk=(vec4(normalize(vNormal),0.)*viewMatrix).xyz;
    vec3 plate=(vec4(normal,0.)*viewMatrix).xyz;
    float wind=dot(trunk.xz,vec2(-.94,-.34));
    float furrow=1.-smoothstep(.016,.064,diffuseColor.g);
    float frost=.46*wind+.51*furrow+.39*plate.y+.17*trunk.y+.19;
    float cover=crust*smoothstep(.79,1.09,frost);
    diffuseColor.rgb*=1.+crust*(.13-.49*furrow);
    diffuseColor.rgb=mix(diffuseColor.rgb,vec3(.77,.83,.90),cover);
    normal=normalize(mix(normal,normalize(vNormal),.56*cover));
  }
`

// In backlight the branch seen against the trunk is screened from
// the bright snowfield below. Let the effect fade with projected size.
const shelter = /* glsl */ `
  vec2 axis = instanceMatrix[3].xz - cameraPosition.xz;
  float reach = length(axis);
  float facing = dot(axis,treeSun.xz)/max(.01,reach);
  float halfHeight = reach / projectionMatrix[1][1];
  lee = smoothstep(.46,.88,facing) * smoothstep(5.,8.,reach)
      * (1.-smoothstep(11.,15.,halfHeight));
`

function prepare(
  m: T.MeshStandardMaterial | T.MeshDepthMaterial,
  kind: string,
  rim?: T.DataTexture,
  litter?: T.Texture,
) {
  m.customProgramCacheKey = () => 'spruce-' + kind
  m.onBeforeCompile = (shader) => {
    const needle = kind === 'needle'
    const ground = kind === 'apron'
    const snow = ground || kind === 'snow'
    const depth = kind === 'depth'
    if (ground) {
      shader.uniforms.treeRim = { value: rim }
      shader.uniforms.litter = { value: litter }
    }
    const crown = needle || kind === 'snow'
    if (crown) shader.uniforms.treeSun = { value: sunDir }
    // A treeFade below -1 marks the overlap with the stand atlas.
    // Otherwise switch intact branches and collapse hidden triangles.
    const shared =
      (crown ? 'varying float lee;\n' : '') +
      'varying float treeFade, crust;\n' +
      (ground ? 'varying float apronRim;\n' : snow ? 'varying vec3 powderPoint;\n' : '') +
      (needle ? 'varying vec4 shoot;\n' : '')
    shader.vertexShader =
      shared +
      'attribute vec4 treeData; attribute vec4 winter; attribute float bud;\n' +
      (crown ? 'uniform vec3 treeSun;\n' : '') +
      (ground ? apron : '') +
      (needle ? 'attribute vec4 foliage;\n' : '') +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
       treeFade = treeData.x;
       // The two far skeletons support five profiles. Leave the broken
       // leader bare and roll its highest whorl down around the break.
       if (winter.w >= 2.) {
         if (winter.w == 2. && bud > 0.) transformed.y -= .94 * max(0.,position.y-8.42);
         if (winter.w == 3.) transformed.xz *= .67;
         if (winter.w == 4.) transformed.xz *= 1.22 - .025 * position.y;
       }
       ${clearance}
       ${ground ? '' : 'transformed.x += winter.x * max(0.,transformed.y - 2.5);'}
       ${crown ? shelter : ''}
       ${
         needle
           ? `
           shoot = foliage;
           shoot.x *= .69 + .62 * winter.y;
           shoot.y += .25 * (winter.y - .5);
           shoot.w *= step(bud,winter.z);
           // The four sprig tiles run from root to tip in V. Drop just
           // the outer edge of the hanging sprays, with unequal corners.
           float tiles = max(uv.x,uv.y) < .5 ? 4. : 2.;
           float tip = step(.5,fract(uv.y * tiles));
           float side = step(.5,fract(uv.x * tiles));
           float fringe = tip * (1. - foliage.w) * step(0., foliage.z);
           transformed.y -= lee * fringe * (.025 + .125 * bud + .084 * side);
           transformed.xz *= 1. + .022 * fringe * lee;
           `
           : ''
       }
       ${
         kind === 'bark'
           ? `
         crust = (1.-smoothstep(.30,.54,length(position.xz))) *
                 (1.-smoothstep(6.,10.,distance(cameraPosition,instanceMatrix[3].xyz)));
         float growth = (transformed.y - position.y) / 1.12;
         vMapUv.y += growth;
         vRoughnessMapUv.y += growth;
         vNormalMapUv.y += growth;`
           : ''
       }
       ${
         ground
           ? `
           vNormalMapUv = position.xz * .69;
           transformed.xz *= drift.x;
           // Feather the last centimetres of cover into the bed before the rim.
           transformed.y = position.y * drift.y + groundShape.z;
           float radius = length(position.xz);
           apronRim = smoothstep(1.48,2.65,radius);
           crust = .73*smoothstep(.26,.84,radius) + .23*smoothstep(.94,2.18,radius);
           crust = mix(crust * (.83 + .17*smoothstep(0.,.78,normal.y)),1.,apronRim) * (1. - uv.y);
           transformed.y -= 0.72 * (1. - treeFade);
           treeFade = 1.;`
           : snow
             ? `
           // Roll the shoulder down over the fan. Keep narrow tips
           // near the trunk from folding through the opposite side.
           transformed.xz -= lee * normal.xz * min(.034,.021*length(position.xz));
           transformed.y += lee * (.022 * normal.y - .033 * (1.-abs(normal.y)));
           powderPoint = transformed;
           crust = smoothstep(-.44,.87,normal.y);
           // Remove the entire load, with the same bud key used by the brush.
           if (bud > winter.z) transformed = vec3(0.);`
             : ''
       }
       ${
         depth
           ? ''
           : `
         if (treeFade < -1.) treeFade += 1. + clamp((transformed.y+.4)/10.8,0.,1.);
         else {
           if (treeFade < 0. ? abs(bud) < -treeFade : abs(bud) >= treeFade) transformed = vec3(0.);
           treeFade = 1.;
         }`
       }
       `,
      )
    if (ground)
      shader.vertexShader = shader.vertexShader.replace(
        '#include <beginnormal_vertex>',
        `#include <beginnormal_vertex>
       vec3 groundShape = vec3(0.);
       if (bud < -.505) {
         groundShape = bedShape(position.xz * drift.x);
         objectNormal.xz = objectNormal.xz * drift.y/drift.x - objectNormal.y * groundShape.xy;
       }`,
      )
    shader.fragmentShader =
      shared +
      (ground ? 'uniform sampler2D litter;\n' : '') +
      shader.fragmentShader.replace(
        '#include <alphatest_fragment>',
        `${needle || depth ? coverage : ''}
         ${
           snow
             ? `
         // A fixed powder mask breaks up the toe where two tessellations
         // meet. Keep it in the tree's UVs across camera and sun updates.
         vec4 grain = texture2D(normalMap, vNormalMapUv);
         ${
           ground
             ? `
           // Needles wash into the hollow. Fade to clean snow on the outer bank.
           float debris = texture2D(litter, vNormalMapUv * 1.7).a;
           float hollow = 1.-smoothstep(.41,1.08,length(vNormalMapUv));
           diffuseColor.rgb *= mix(vec3(1.), vec3(.11,.067,.035), hollow * smoothstep(.03,.61,debris));
           float edge = dot(grain.xy - .5,vec2(2.42,-1.96)) + .66*(grain.a - .55);
           if (apronRim > clamp(.56 + edge,.16,.98)) discard;
           diffuseColor.rgb *= 1. + mix(.54,.16,apronRim)*(grain.x-.5);
          `
             : `
           // A second projection keeps the noise isotropic on bent limbs.
           // Modulate sheltered grains without tinting the sunlit ridge.
           vec2 crossUv = powderPoint.xz + powderPoint.y * vec2(.87,-.66);
           float deposit = mix(grain.a,texture2D(normalMap,crossUv*1.37).a,.56);
           // Bite into the flanks between shoots. The branch coordinate
           // follows the curved stem even on the three-sided middle mesh.
           if(vNormalMapUv.y>=0.){
             float across = abs(vNormalMapUv.x);
             float scallop = sin(34.*vNormalMapUv.y - 12.*across + 7.*deposit + 3.*grain.y);
             float toe = smoothstep(.105,.42,across);
             deposit -= (.16*(1.-crust)+.16*toe)*smoothstep(-.22,.84,scallop);
           }
           // CLOSE_POWDER
           if (deposit + .24 * crust < .54 + lee * (.036 + .05*(1.-crust))) discard;
           // The sheltered rim between pine and snow receives less sky.
           diffuseColor.rgb *= (.62 + .59 * deposit) * (.69 + .31 * crust);
           float exposed = smoothstep(.04, .59, crust);
           float relief = clamp(1. + 2.1*(deposit-.58) + .94*(grain.y-.5),.44,1.64);
           diffuseColor.rgb *= mix(vec3(1.),vec3(2.31,2.17,1.99)*relief,lee*exposed);
         `
         }
         diffuseColor.rgb *= mix(vec3(.105,.15,.21),vec3(1.),crust);`
             : ''
         }
         #include <alphatest_fragment>
         ${depth ? '' : 'if (treeFade < 0.) discard;'}`,
      )
    // Reuse the same texel for relief and the overhang mask.
    if (snow)
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        T.ShaderChunk.normal_fragment_maps.replaceAll('texture2D( normalMap, vNormalMapUv )', 'grain'),
      )
    if (kind === 'bark')
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        '#include <normal_fragment_maps>\n' + rime,
      )
    if (needle) {
      // Preserve gaps between needles when a hanging spray turns edge-on.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <map_fragment>',
        `diffuseColor *= texture2D(map,vMapUv,-.65-.29*lee);
         // See the back of the crown through the sprays. The inward
         // faces fill gaps without covering the near side of a bough.
         if (shoot.z < 0.) {
           float span = max(1.e-6, length(vViewPosition));
           float face = dot(vNormal,vViewPosition)/span;
           diffuseColor.a = gl_FrontFacing ? diffuseColor.a + smoothstep(.03,.28,face) : 0.;
         }`,
      )
      shader.fragmentShader =
        'uniform vec3 treeSun;\n' + shader.fragmentShader.replace('#include <normal_fragment_maps>', pigment)
    }
  }
}

// Hold the bearing fixed in the local downhill frame. Mixing unrelated
// views per pixel made even stationary crowns look perforated. Only the
// supporting plane follows the eye, so passing a bearing never swaps art.
function standMaterial(map: T.Texture, surface: T.Texture) {
  const m = new T.MeshStandardMaterial({ map, roughness: 0.87, alphaTest: 0.49, shadowSide: T.DoubleSide })
  m.userData.lookKind = 'needle'
  m.customProgramCacheKey = () => 'spruce-stand'
  m.addEventListener('dispose', () => surface.dispose())
  m.onBeforeCompile = (shader) => {
    shader.uniforms.treeSurface = { value: surface }
    const shared = 'varying mat3 treeNormal; varying float treeFade, bearing, row; varying vec2 winterTone;\n'
    shader.vertexShader =
      shared +
      'attribute vec4 treeData; attribute vec4 winter;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
      mat3 basis = inverse(mat3(instanceMatrix));
      vec3 eye = basis * (cameraPosition - instanceMatrix[3].xyz);
      vec2 aim = normalize(eye.xz);
      transformed.xz = position.x * vec2(aim.y,-aim.x);
      transformed.x += winter.x * max(0.,position.y - 2.5);
      treeFade = treeData.x;
      row = treeData.y;
      winterTone = winter.yz;
      bearing = mod(floor(atan(basis[2].x,basis[2].z) * (4./3.14159265) + 8.5),8.);
      treeNormal = mat3(viewMatrix) * transpose(basis);
      `,
      )
    shader.fragmentShader =
      shared +
      'uniform sampler2D treeSurface;\n' +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          /* glsl */ `
        vec2 cell = vec2(bearing,row);
        vec2 grid = vec2(8.,6.);
        vec2 atlas = (cell + clamp(vMapUv,.022,.978)) / grid;
        vec2 dx = dFdx(vMapUv) / grid, dy = dFdy(vMapUv) / grid;
        diffuseColor *= textureGrad(map,atlas,dx,dy);
        // Mixed atlas texels average exposed green and the remaining load.
        float snow = smoothstep(.08,.45,diffuseColor.g);
        vec3 needles = mix(vec3(.52,.61,.74),vec3(1.63,1.45,1.19),winterTone.x);
        vec3 powder = mix(vec3(.22,.31,.34),vec3(1.16),winterTone.y);
        diffuseColor.rgb *= mix(needles,powder,snow);
        if (vMapUv.y > treeFade) discard;
      `,
        )
        .replace(
          '#include <normal_fragment_begin>',
          /* glsl */ `#include <normal_fragment_begin>
        vec3 canopy = textureGrad(treeSurface,atlas,dx,dy).rgb*2.-1.;
        normal = normalize(treeNormal * (canopy + vec3(0.,.35*snow,0.)));
      `,
        )
  }
  return m
}

// The capture driver renders the title just once. Decode in parallel on
// module load so the first draw already has coverage and bark normals.
const assets = [
  'brush',
  'sprig',
  'sprig-normal',
  'bark',
  'bark-normal',
  'bark-roughness',
  'powder',
  'pillows',
  'stand',
  'stand-normal',
  'stand-shadow',
] as const
const loader = new T.ImageLoader()
const images = new Map(
  await Promise.all(
    assets.map(
      async (name) =>
        [
          name,
          typeof document === 'undefined'
            ? undefined
            : await loader.loadAsync('./look/trees/' + name + '.webp'),
        ] as const,
    ),
  ),
)

export function materials(rim: T.DataTexture, loads: T.DataTexture) {
  function load(file: (typeof assets)[number], color = false) {
    const texture = new T.Texture(images.get(file))
    texture.needsUpdate = true
    if (color) texture.colorSpace = T.SRGBColorSpace
    if (file.startsWith('bark') || file === 'powder' || file === 'pillows')
      texture.wrapS = texture.wrapT = T.RepeatWrapping
    // Sample the silhouette and the snow mask with the same mip
    // footprint. Grazing bark still needs anisotropic filtering.
    texture.anisotropy = file.startsWith('bark') ? 4 : 1
    return texture
  }
  const needle = new T.MeshStandardMaterial({
    map: load('sprig', true),
    normalMap: load('sprig-normal'),
    normalScale: new T.Vector2(0.34, 0.34),
    alphaTest: 0.5,
    roughness: 0.68,
    side: T.DoubleSide,
  })
  const bark = new T.MeshStandardMaterial({
    color: 0xc6c3bf,
    map: load('bark', true),
    normalMap: load('bark-normal'),
    roughnessMap: load('bark-roughness'),
    normalScale: new T.Vector2(1.38, 1.38),
  })
  const snow = new T.MeshStandardMaterial({
    color: 0xe9eef3,
    normalMap: load('powder'),
    normalScale: new T.Vector2(1.12, 1.12),
    roughness: 0.86,
  })
  const range = { value: 7.5 }
  const closeNeedle = needle.clone()
  const closeSnow = snow.clone()
  const sharedBark = bark.clone()
  const brush = new T.MeshStandardMaterial({
    map: load('brush', true),
    roughness: 0.58,
    alphaTest: 0.2,
    side: T.DoubleSide,
  })
  const pillows = load('pillows')
  const blanket = snow.clone()
  blanket.addEventListener('dispose', () => pillows.dispose())
  // Ground powder has metre-scale drift relief projected onto XZ. The
  // blanket already has physical relief, including vertical overhangs.
  blanket.roughness = 0.91
  blanket.normalScale.setScalar(0.21)
  blanket.addEventListener('dispose', () => loads.dispose())
  for (const [kind, m] of Object.entries({ closeNeedle, closeSnow, sharedBark, brush, blanket })) {
    const original = m === closeNeedle || m === brush ? 'needle' : m === sharedBark ? 'bark' : 'snow'
    m.userData.lookKind = original
    if (m !== brush && m !== blanket) prepare(m, original)
    const compile = m.onBeforeCompile
    m.customProgramCacheKey = () => 'spruce-' + kind
    m.onBeforeCompile = (shader, renderer) => {
      compile.call(m, shader, renderer)
      if (m === sharedBark) {
        shader.vertexShader =
          'attribute float species, selected;\n' +
          shader.vertexShader.replace(
            '#include <project_vertex>',
            'if(species!=selected) transformed=vec3(0.);\n#include <project_vertex>',
          )
        return
      }
      shader.uniforms.detailRange = range
      const shared = 'varying float weight;\n'
      let vertex = ''
      if (m === closeNeedle) {
        vertex = `
          float d=distance(cameraPosition,(instanceMatrix*vec4(branchCenter,1.)).xyz);
          weight=max(-shoot.z,smoothstep(max(0.,detailRange-2.6),detailRange,d));
          if (weight<=0.) transformed=vec3(0.);
        `
      } else if (m === closeSnow) {
        vertex = `
          float d=distance(cameraPosition,(instanceMatrix*vec4(branchCenter,1.)).xyz);
          weight=bud>0. ? 1.-smoothstep(max(0.,detailRange-2.6),detailRange,d) : 0.;
          if (weight>=1.) transformed=vec3(0.);
        `
      } else if (m === brush) {
        shader.vertexShader = shader.vertexShader.replace(
          '#include <beginnormal_vertex>',
          `#include <beginnormal_vertex>
           float bend=.56*sin(47.*detail.z+9.*detail.y);
           float angle=bend*position.y*3.;
           mat2 twist=mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
           objectNormal.xz=twist*objectNormal.xz;`,
        )
        vertex = `
          weight=detail.x;
          tint=vec4(detail.yzw,dot(normalize(transformedNormal),viewMatrix[1].xyz));
          transformed.xz=twist*transformed.xz;
          transformed.z+=.09*sin(3.14*transformed.y)*bend;`
      } else {
        shader.uniforms.treeSun = { value: sunDir }
        shader.uniforms.pillows = { value: pillows }
        shader.uniforms.loads = { value: loads }
        shader.vertexShader =
          `uniform highp isampler2D loads;
          attribute vec2 loadRow;
          vec3 loadNormal(int bits) {
            vec2 f=vec2(bits & 255,(bits >> 8) & 255)/127.-1.;
            vec3 n=vec3(f.x,1.-abs(f.x)-abs(f.y),f.y);
            n.xz-=sign(f)*max(0.,-n.y);
            return normalize(n);
          }
          ` +
          shader.vertexShader.replace(
            '#include <beginnormal_vertex>',
            `
            ivec4 a=texelFetch(loads,ivec2(uv.x,loadRow.x),0);
            ivec4 b=texelFetch(loads,ivec2(uv.y,loadRow.x),0);
            vec3 position=vec3(3*a.xyz+b.xyz)/8192.;
            vec3 objectNormal=3.*loadNormal(a.w)+loadNormal(b.w);
            // Inverse transpose of the low bough deformation (clearance).
            float h=clamp((position.y-1.)/3.6,0.,1.);
            float low=1.-h*h*(3.-2.*h);
            float dy=6.*h*(h-1.)/3.6;
            float edge=1.-detail.y;
            float scale=1.-edge*low;
            float grade=dot(position.xz,detail.zw)*scale;
            vec2 slope=low*detail.zw*step(abs(grade),1.2);
            float rise=clamp(grade,-1.2,1.2)+edge*1.65+.15*max(0.,1./instanceMatrix[1].y-1.);
            objectNormal.xz/=scale;
            objectNormal.y=(objectNormal.y+edge*dy*dot(position.xz,objectNormal.xz))/(max(.08,1.+dy*rise));
            objectNormal.xz-=objectNormal.y*slope;
            objectNormal=normalize(objectNormal);
            `,
          )
        vertex = `
          weight=detail.x;
          vec4 treeData=detail;
          float bud=1.;
          ${clearance}
          transformed.x+=loadRow.y*max(0.,transformed.y-2.5);
        `
      }
      shader.vertexShader =
        shared +
        'uniform float detailRange;\n' +
        (m === closeNeedle || m === closeSnow
          ? 'attribute vec3 branchCenter;\n'
          : 'attribute vec4 detail;\n') +
        (m === brush ? 'varying vec4 tint;\n' : '') +
        shader.vertexShader.replace('#include <project_vertex>', vertex + '\n#include <project_vertex>')
      const relief =
        m === blanket || m === closeSnow
          ? `
        // Weight the three projections by slope. No stretch along a hanging tip.
        vec4 powderNoise(vec3 p,vec3 worldN) {
          // Rotate off the grid before blending, especially on long caps.
          mat3 turn=mat3(.8,.6,0.,-.48,.64,.6,.36,-.48,.8);
          p=turn*p;
          vec3 n=turn*worldN;
          vec3 blend=n*n;
          return texture2D(normalMap,p.yz)*blend.x+texture2D(normalMap,p.zx)*blend.y+texture2D(normalMap,p.xy)*blend.z;
        }
      `
          : ''
      // Fade the two surfaces over the same stable patches of powder.
      // A small overlap covers the difference between their silhouettes.
      const powder = `
        vec3 snowN=normalize((vec4(vNormal,0.)*viewMatrix).xyz);
        vec3 snowP=cameraPosition-(vec4(vViewPosition,0.)*viewMatrix).xyz;
        vec4 grainDetail=powderNoise(snowP*.77,snowN);
        float patchWeight=.015+.78*smoothstep(.15,.95,grainDetail.a);
      `
      const pigment =
        m === brush
          ? frost
          : m === blanket
            ? `
        ${powder}
        vec4 grain=grainDetail;
        // Blend the three slopes in world space before projecting them
        // onto the bough. The rim needs the same resolution as the top.
        vec3 blend=snowN*snowN;
        vec3 site=snowP*1.4;
        vec3 a=(texture2D(pillows,site.yz).rgb-vec3(.5,.5,0.))*blend.x;
        vec3 b=(texture2D(pillows,site.zx).rgb-vec3(.5,.5,0.))*blend.y;
        vec3 c=(texture2D(pillows,site.xy).rgb-vec3(.5,.5,0.))*blend.z;
        vec3 slope=vec3(b.y+c.x,c.y+a.x,a.y+b.x);
        float mound=smoothstep(.11,.81,a.z+b.z+c.z);
        float crust=smoothstep(-.50,.69,snowN.y);
        vec3 eyeDir=normalize(cameraPosition-snowP);
        float forward=smoothstep(.67,1.,dot(-eyeDir,treeSun));
        float flash=boughGlint(snowP.xz,normalize(treeSun+eyeDir),forward);
        // Keep derivatives valid up to the edge of the fading patch.
        if(weight<patchWeight)discard;
        float beam=dot(snowN,treeSun);
        float rim=1.-smoothstep(.01,.48,abs(dot(snowN,eyeDir)));
        float wrap=1.-smoothstep(.03,.52,abs(beam));
        totalEmissiveRadiance+=vec3(1.,.94,.86)*wrap*(.021+.24*forward*rim);
        diffuseColor.rgb*=mix(vec3(.26,.37,.53),vec3(1.03,1.04,1.05),crust)
            *mix(vec3(.77,.85,.93),vec3(1.),mound)
            *(.99+.26*(grain.x-.5)+4.*flash*smoothstep(.04,.32,beam));
      `
            : ''
      shader.fragmentShader =
        shared +
        (m === brush ? 'varying vec4 tint;\n' : '') +
        (m === blanket ? crystals : '') +
        shader.fragmentShader.replace('void main()', relief + '\nvoid main()').replace(
          '#include <alphatest_fragment>',
          `
        ${m === closeNeedle || m === brush ? 'diffuseColor.a*=sqrt(weight);' : ''}
        ${pigment}
        #include <alphatest_fragment>
      `,
        )
      if (m === closeSnow)
        shader.fragmentShader = shader.fragmentShader.replace(
          '// CLOSE_POWDER',
          `// The detached caps stay on the outer brush through the blend.
          if(vNormalMapUv.x>4.){
            deposit=.65;
            grain.xy=mix(vec2(.5),grain.xy,.21);
          }
          if(weight>0.){
            ${powder}
            if(weight>.10+patchWeight)discard;
          }`,
        )
      if (m === blanket)
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <normal_fragment_maps>',
          // Keep the triplanar slopes in world space. A tangent frame
          // derived from each strip's UVs flips at its seams and poles.
          `slope=.82*slope+.22*vec3(grain.x-.5,0.,grain.y-.5);
           normal=normalize(normal+mat3(viewMatrix)*(slope-snowN*dot(slope,snowN)));`,
        )
    }
  }
  brush.addEventListener('dispose', () => brush.map?.dispose())
  const ground = snow.clone()
  ground.userData.lookKind = 'snow'
  ground.userData.lookTerrain = true
  prepare(ground, 'apron', rim, pillows)
  ground.addEventListener('dispose', () => rim.dispose())
  const stand = standMaterial(load('stand', true), load('stand-normal'))
  for (const [kind, m] of Object.entries({ bark, needle, snow })) {
    m.userData.lookKind = kind
    prepare(m, kind, rim)
  }
  const depth = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })
  prepare(depth, 'depth')
  needle.addEventListener('dispose', () => depth.dispose())
  for (const m of [needle, bark, snow, stand])
    m.addEventListener('dispose', () => {
      m.map?.dispose()
      m.normalMap?.dispose()
      m.roughnessMap?.dispose()
    })
  const silhouette = standDepth(load('stand-shadow'))
  stand.addEventListener('dispose', () => silhouette.dispose())
  return {
    needle,
    bark,
    snow,
    ground,
    stand,
    depth,
    silhouette,
    sharedBark,
    closeNeedle,
    closeSnow,
    brush,
    blanket,
    range,
  }
}

// Low sun projection for the outer shadow map. Select the atlas bearing
// from the light view, so the distant cast shape stays fixed as we turn.
function standDepth(mask: T.Texture) {
  const m = new T.MeshDepthMaterial({ depthPacking: T.RGBADepthPacking })
  m.customProgramCacheKey = () => 'spruce-stand-shadow'
  m.addEventListener('dispose', () => mask.dispose())
  m.onBeforeCompile = (shader) => {
    shader.uniforms.treeMask = { value: mask }
    shader.fragmentShader =
      'uniform sampler2D treeMask;\n' +
      shader.fragmentShader
        .replace('#include <map_fragment>', '')
        .replace('#include <alphatest_fragment>', 'if (texture2D(treeMask,vMapUv).r < .41) discard;')
    shader.vertexShader =
      'attribute vec4 treeData; attribute vec4 winter;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        /* glsl */ `#include <begin_vertex>
      vec3 light = vec3(viewMatrix[0].z,viewMatrix[1].z,viewMatrix[2].z);
      vec2 aim = normalize((inverse(mat3(instanceMatrix)) * light).xz);
      transformed.xz = position.x * vec2(aim.y,-aim.x);
      transformed.x += winter.x * max(0.,position.y - 2.5);
      float bearing = floor(atan(aim.x,aim.y) * (4./3.14159265) + 8.5);
      vMapUv = (uv + vec2(mod(bearing,8.),treeData.y))/vec2(8.,6.);
    `,
      )
  }
  return m
}
