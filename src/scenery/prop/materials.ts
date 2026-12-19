import * as T from 'three'
import { grade } from '../../layouts'
import { sunDir } from '../../lighting/sun'

// Adapted from The Last Ride's surface(): repeat in physical UVs, keep data
// maps linear, and filter at grazing angles. Decode before the first still.
const names = [
  'finish',
  'wear',
  'dents',
  'brushed',
  'grooves',
  'scoring',
  'sheet',
  'canvas',
  'weft',
  'cord',
  'braid',
  'spray',
  'frost',
  'impressions',
] as const
const loader = new T.TextureLoader()
const tiles = await Promise.all(
  names.map(async (name) => {
    const tile =
      typeof document === 'undefined'
        ? new T.Texture()
        : await loader.loadAsync('./look/props/' + name + '.webp')
    tile.wrapS = tile.wrapT = T.RepeatWrapping
    if (['finish', 'brushed', 'sheet', 'canvas', 'cord'].includes(name)) tile.colorSpace = T.SRGBColorSpace
    tile.anisotropy = 8
    tile.name = name
    return tile
  }),
)
const [finish, wear, dents, brushed, grooves, scoring, sheet, canvas, weft, cord, braid, spray, frost, impressions] = tiles

function surface(lookKind: string, settings: T.MeshStandardMaterialParameters) {
  const material = new T.MeshStandardMaterial({
    side: T.DoubleSide,
    vertexColors: true,
    map: finish,
    normalMap: dents,
    ...settings,
  })
  material.userData.lookKind = lookKind
  material.name = 'park-' + lookKind
  material.forceSinglePass = true
  return material
}

const paint = surface('paint', { roughnessMap: wear, metalnessMap: wear, metalness: 0.86 })
paint.customProgramCacheKey = () => 'park-paint'
paint.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <color_fragment>',
    `
    #include <color_fragment>
    float worn = texture2D(roughnessMap, vRoughnessMapUv).r;
    diffuseColor.rgb = mix(diffuseColor.rgb, vec3(.42,.47,.49), worn*worn);
  `,
  )
}
const dye = surface('snow', {
  map: spray,
  normalMap: scoring,
  roughness: 0.93,
  transparent: true,
  depthWrite: false,
  // Filter the light from the actual snow under each mark. This preserves
  // the groom, crystals and shadows without shading a second snow surface.
  blending: T.MultiplyBlending,
  premultipliedAlpha: true,
  fog: false,
  polygonOffset: true,
  polygonOffsetFactor: -1,
  polygonOffsetUnits: -2,
})
dye.customProgramCacheKey = () => 'park-dye'
dye.onBeforeCompile = (shader) => {
  shader.uniforms.impressions = { value: impressions }
  shader.uniforms.sunDirection = { value: sunDir }
  shader.vertexShader =
    'attribute vec4 stroke; varying vec4 vStroke;\n' +
    shader.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvStroke=stroke;')
  shader.fragmentShader =
    'uniform sampler2D impressions; uniform vec3 sunDirection; varying vec4 vStroke;\n' +
    shader.fragmentShader
      .replace(
        '#include <map_fragment>',
        `
        if (vStroke.z < 0.) {
          float extent = max(abs(vStroke.x),abs(vStroke.y));
          float hand = sign(vStroke.w);
          float station = (vStroke.y+1.)*.5*abs(vStroke.w);
          // Across each lane, keep all mip taps inside its gutter. The
          // rows tile downhill, with image row zero at the uphill end.
          vec2 uv = vec2((min(4.,-vStroke.z)-.5+.46*vStroke.x*hand)*.25, -station*.5);
          vec2 dx = dFdx(uv), dy = dFdy(uv);
          if (extent > 1.) discard;
          vec3 cut = (textureGrad(impressions,uv,dx,dy).rgb-128./255.)*2.;
          // Apply a signed change to the existing lit snow. Flat areas
          // keep the bed's actual colour, shadow, grain and glints.
          float relief = dot(cut.xy, sunDirection.xz*vec2(hand,-1.));
          float sheen = max(0.,cut.z);
          float gain = 1.43*relief + .67*min(0.,cut.z) + .24*sheen;
          // Break up the blade marks along the bank and soften the
          // underside where the shovel pushes snow against the steel.
          if (abs(vStroke.z+2.)<.5) {
            gain *= .62+.21*sin(4.3*vMapUv.y+2.*vMapUv.x)+.14*cos(8.7*vMapUv.y);
          }
          if (vStroke.z < -4.5) {
            float tooth = 13.7*vMapUv.x + .13*sin(7.*vMapUv.x+station);
            float comb = sin(6.283185*tooth)*(1.-smoothstep(.16,.46,fwidth(tooth)));
            gain = .31*comb*(.73+.27*sin(3.*vMapUv.x+station));
          }
          diffuseColor.rgb = vec3(1.+clamp(gain,-.71,.77));
          diffuseColor.a *= (1.-smoothstep(.81,1.,extent))*
            (1.-smoothstep(.025,.11,max(length(dx),length(dy))));
        } else {
        float mist = texture2D(map, vMapUv).g - .615;
        vec2 d = 1. + (abs(vStroke.xy)-1.)*vStroke.zw;
        float edge = max(d.x,d.y);
        float feather = min(.48,fwidth(edge)*.5);
        float opacityDye = 1. - smoothstep(.69-feather,1.04+feather,edge-.25*mist);
        diffuseColor.a *= opacityDye * clamp(.927+.16*mist,0.,.98);
        }
        if(diffuseColor.a < .006) discard;
        `,
      )
      .replace(
        '#include <opaque_fragment>',
        '#include <opaque_fragment>\ngl_FragColor.rgb = diffuseColor.rgb;',
      )
}
const net = surface('net', {
  map: cord,
  normalMap: braid,
  transparent: true,
  depthWrite: false,
  roughness: 0.78,
  // Enable the separate sun coverage test below.
  alphaTest: 0.2,
})

export const wireRadius = 0.037
// Mark the full filter footprint as reactive in the lens's motion channel,
// including the transparent rim. Otherwise history slides across the rope
// at the speed of the hills and leaves broken trails just outside its edge.
const wire = surface('metal', {
  color: 0x52606b,
  vertexColors: false,
  map: brushed,
  normalMap: scoring,
  normalScale: new T.Vector2(0.32, 0.32),
  roughness: 0.44,
  metalness: 0.78,
  transparent: true,
  depthWrite: false,
  side: T.FrontSide,
  blending: T.CustomBlending,
  blendSrcAlpha: T.ZeroFactor,
  blendDstAlpha: T.ZeroFactor,
})
const viewport = new T.Vector4()
const pixelHeight = { value: 900 }
wire.onBeforeRender = (renderer) => {
  renderer.getCurrentViewport(viewport)
  pixelHeight.value = Math.max(1, viewport.w)
}
wire.onBeforeCompile = (shader) => {
  shader.uniforms.cableHeight = pixelHeight
  shader.vertexShader =
    'uniform float cableHeight; attribute vec3 wireAxis; varying vec2 vWire;\n' +
    shader.vertexShader.replace(
      '#include <begin_vertex>',
      `
      #include <begin_vertex>
      // Keep the physical core for shadows. In the camera pass cover both
      // filter shoulders, including between adjacent octagon vertices.
      const float core = ${wireRadius};
      float focal = projectionMatrix[1][1]*cableHeight*.5;
      vec3 centre = (modelViewMatrix*vec4(position-normal*core,1.)).xyz;
      vec3 across = cross(centre,normalMatrix*wireAxis);
      across /= max(.00001,length(across.xy));
      float radius = core + 1.5*max(0.,-centre.z)/focal;
      transformed += normal*(radius-core);
      vWire = focal*vec2(radius*dot(normalMatrix*normal,across),core*length(across));
      `,
    )
  shader.fragmentShader =
    'varying vec2 vWire;\n' +
    shader.fragmentShader
      .replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        // Signed distance and physical radius in screen pixels. Integrate
        // a smooth kernel across the steel, including partial edge pixels.
        vec2 wirePx = abs(vWire)*gl_FragCoord.w;
        float r = max(.31,wirePx.y);
        float d = wirePx.x;
        diffuseColor.a *= smoothstep(-1.12,1.12,d+r)-smoothstep(-1.12,1.12,d-r);
        `,
      )
      .replace(
        '#include <normal_fragment_maps>',
        `
        #include <normal_fragment_maps>
        // Six helically laid strands, each made of finer twisted wires.
        // Fade each normal frequency before it can alias at distance.
        float lay = 6.*(vMapUv.x/${2 * Math.PI * wireRadius}-vMapUv.y/.48);
        float filaments = 6.*lay + vMapUv.y*32.;
        float resolved = 1.-smoothstep(.16,.49,fwidth(lay));
        float strand = sin(6.283185*lay)*resolved;
        float detail = sin(6.283185*filaments)*(1.-smoothstep(.16,.49,fwidth(filaments)));
        normal = normalize(normal + tbn*vec3(-.39,.19,0.)*(strand+.31*detail));
        float groove = smoothstep(.58,1.,cos(6.283185*lay));
        diffuseColor.rgb *= 1.+resolved*(.65-1.26*groove)+.17*detail;
        `,
      )
}

export const materials = {
  paint,
  wire,
  dye,
  net,
  fabric: surface('fabric', { map: canvas, normalMap: weft, roughness: 0.84 }),
  metal: surface('metal', {
    map: brushed,
    normalMap: scoring,
    roughnessMap: grooves,
    metalnessMap: grooves,
    metalness: 0.88,
    roughness: 0.84,
    normalScale: new T.Vector2(0.55, 0.55),
  }),
  plastic: surface('plastic', { map: sheet, normalMap: scoring, roughnessMap: grooves, roughness: 1 }),
  snow: settledSnow(true),
  glass: surface('glass', {
    map: finish,
    normalMap: scoring,
    normalScale: new T.Vector2(0.06, 0.06),
    roughness: 0.095,
    metalness: 0.32,
    transparent: true,
    opacity: 0.88,
  }),
}
export type Finish = keyof typeof materials

// The half-width marks only deck vertices. Keep the true height, seams,
// bevels and exposed steel edges in geometry. The cuts follow the fall line.
for (const material of [materials.metal, materials.plastic]) {
  // Three otherwise joins the entire shader hook source into the cache
  // key when changing programs. Both decks share the same hook.
  material.customProgramCacheKey = () => 'park-deck'
  material.onBeforeCompile = (shader) => {
    shader.uniforms.frost = { value: frost }
    shader.uniforms.sunDirection = { value: sunDir }
    shader.vertexShader =
      'attribute vec2 deck; varying vec3 vDeck;\n' +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        '#include <begin_vertex>\nvDeck = vec3(deck.x, position.z, deck.y);',
      )
    shader.fragmentShader =
      'uniform sampler2D frost; uniform vec3 sunDirection; varying vec3 vDeck;\n' +
      shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `
        #include <normal_fragment_maps>
        vec3 worldN = (vec4(normal, 0.) * viewMatrix).xyz;
        if (vDeck.x > 0.) {
          vec2 meter = vec2(vMapUv.x, vDeck.y);
          vec3 wear = texture2D(frost, meter*.5).rgb;
          // Long wax streaks conserve the direction across panel joins.
          float offset = meter.x + .008*sin(1.3*meter.y);
          float across = abs(offset);
          float track = min(.21,.31*vDeck.x);
          float lane = 1.-smoothstep(.026,.094,abs(across-track)+.039*(wear.r-.5));
          float margin = smoothstep(.55,.96,abs(meter.x)/vDeck.x);
          float tail = 1.-smoothstep(0.,.63,vDeck.z);
          float wax = wear.b*lane;
          float score = smoothstep(.059,.51,wear.g);
          float scrape = (1.-smoothstep(.003,.016,abs(abs(across-track)-.041)))
                         *(1.-smoothstep(.009,.031,fwidth(meter.x)));
          score += .33*scrape*(.46+wear.b);
          float powder = smoothstep(.59,.87,wear.r + .29*margin + tail*(.21+.14*margin)
                                    - wear.g*.47 - .21*lane);
          float polish = clamp(.74*lane + .46*wax + .22*score,0.,1.);
          diffuseColor.rgb *= 1. - .39*score + .18*lane + .34*wax - .14*(1.-margin);
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(1.,1.04,1.08), powder);
          roughnessFactor = mix(mix(roughnessFactor,.145,polish),.83,powder);
          metalnessFactor *= 1.-powder;
          normal = normalize(normal + tbn*vec3(.092*(score-.19),.0,.0)*(1.-powder));
        }
        #ifdef USE_METALNESSMAP
          else {
            float cold = 1.-smoothstep(-.32,.42,dot(worldN,sunDirection));
            float ice = smoothstep(.53,.88,texture2D(frost,vMapUv*.63).r);
            float rime = cold*(.075+.47*ice)*smoothstep(-.68,-.14,worldN.y);
            diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.71,.84,.96),rime);
            roughnessFactor = mix(max(.158,roughnessFactor-.055),.77,rime);
            metalnessFactor *= 1.-rime;
          }
        #endif
      `,
      )
  }
}

// Hardware already models the whole drift, down to its lip. Ground-scale
// dune normals and shelter from the ground below would darken the cap twice.
// Keep the piste pigment, shadow taps and crystals, with only fine relief.
export function settledSnow(vertexColors = false) {
  const material = new T.MeshStandardMaterial({ color: 0xf9fcff, roughness: 0.82, vertexColors })
  // Park meshes carry UVs for stock Three lighting. The alpine pass
  // supplies its own world-space colour and normal maps for both meshes.
  if (vertexColors) {
    material.map = finish
    material.normalMap = dents
    material.normalScale.setScalar(0.16)
  }
  material.name = 'park-snow'
  material.userData.lookKind = 'snow'
  material.userData.lookTerrain = true
  material.userData.lookDepth = vertexColors
  material.customProgramCacheKey = () => vertexColors ? 'park-bank' : 'park-cap'
  material.onBeforeCompile = function snow(shader) {
    if (this.onBeforeCompile === snow) return
    if (!shader.vertexShader.includes('#define STANDARD')) {
      // Every vertex of a ride-on belongs to the same UV tile. Cull its
      // triangles before rasterisation in the cached sun maps only.
      shader.vertexShader = shader.vertexShader.replace('#include <project_vertex>', `
        #include <project_vertex>
        if (uv.y > 512.) gl_Position = vec4(2.,2.,2.,1.);
      `)
      return
    }
    if (vertexColors) {
      shader.uniforms.impressions = { value: impressions }
      // Match the piste's 40 mm blade path. The last bank-field column
      // holds the local piste width even where a ramp covers the bed.
      shader.vertexShader = 'varying vec2 vBank;\n' + shader.vertexShader.replace('#include <project_vertex>', `
        #include <project_vertex>
        vBank=vec2(0.);
        if(uv.y>512.) {
          float width=dot(bankAt(vec2(96.,position.z)).ba,vec2(256.,1.)*.255);
          vBank=vec2(smoothstep(10.,18.,width),sin(.731*(uv.y+position.z)));
        }
      `)
      shader.fragmentShader = 'uniform sampler2D impressions; varying vec2 vBank;\n' + shader.fragmentShader
    }
    shader.fragmentShader = shader.fragmentShader
      .replace('#include <map_fragment>', '')
      .replace('#include <normal_fragment_maps>', '')
      .replace('#include <color_fragment>', `
        #include <color_fragment>
        vec3 capPigment=diffuseColor.rgb;
      `)
      .replace('#include <opaque_fragment>', `
        #include <opaque_fragment>
        groomBeam=1.;
        // The shallow layer scatters light across the crest. Let its true
        // normal roll the direct beam off smoothly around the shaded rim.
        vec3 shell=normalize((vec4(normal,0.)*viewMatrix).xyz);
        vec2 coord=vec2(pisteGroom.x,lookWorld.z);
        #ifdef USE_MAP
          // Project powder onto the cut face so steep cuts keep their grain.
          if(vMapUv.x>1536.) coord=vMapUv-vec2(2048.,0.);
        #endif
        vec4 grain=texture2D(snowRelief,coord*4.8)-.5;
        vec4 powder=texture2D(snowRelief,coord*.56)-.5;
        float catchSun=dot(shell,alpineSun)+.43*max(shell.y,0.);
        float beam=lookSun*smoothstep(-.28,.32,catchSun);
        // Blend toward the open snow bed for diffuse return.
        vec3 slope=vec3(0.,1.,${-grade})+.26*(shell-vec3(0.,1.,0.));
        vec3 capN=normalize(slope+.18*vec3(grain.x,0.,grain.y));
        // Preserve the rounded form under skylight as well as direct sun.
        capPigment*=.965+.035*shell.y+.26*grain.z+.11*grain.w+.24*powder.z;
        float path=smoothstep(.82,.99,dot(-lookV.xz,normalize(alpineSun.xz))/max(.01,length(lookV.xz)));
        facetTint=vec3(1.);
        float gleam=glitter(coord,normalize(lookV+alpineSun),lookDistance,path);
        float finishRough=.82;
        #ifdef USE_MAP
          if(vMapUv.y>512.) {
            // Each shoulder is one metre wide. The crest spans -1 to 1.
            float u=vMapUv.x, along=vMapUv.y-1024.;
            float across=abs(u);
            float pixel=max(.0001,fwidth(u));
            float shoulder=smoothstep(.92,1.26,across);
            float near=1.-smoothstep(16.,44.,lookDistance);
            float seed=vBank.y*sign(u);
            float churn=.37*powder.x+.68*grain.y+.35*powder.z;
            // Bed furrows run through the footprint. Groups of teeth
            // disappear under overlapping shovel strokes up the slope.
            float blade=coord.x+.089*sin(.11*coord.y)+.012*sin(.69*coord.y+.2*lookWorld.x)
                 +vBank.x*(.085*sin(.088*coord.y+.41*coord.x)+.62*sin(.046*coord.y));
            float cycles=blade*25.;
            float pitch=length(vec2(dFdx(cycles),dFdy(cycles)));
            float wave=6.2831853*cycles;
            float edge=across+.17*churn+.042*sin(7.*along+seed);
            float foot=smoothstep(1.57,1.94,edge);
            // The lanes fade in over the same comb that they flatten.
            // Keep the seed continuous across the centre of the bank.
            float traffic=smoothstep(-5.6,-.36,along+.25*churn+.24*sin(4.*u+vBank.y));
            float pressed=traffic*(.84+.16*smoothstep(-2.2,-.15,along));
            float teeth=near*mix(1.-pressed,foot,shoulder);
            float comb=teeth*(1.-smoothstep(.19,.43,pitch));
            float rib=comb*sin(wave);
            capN=normalize(capN+vec3(.14*rib,0.,0.));
            groomBeam=exp2(-.57*rib+.15*comb*cos(wave));
            capPigment*=1.+.07*comb*cos(wave)-.21*rib*(1.-beam);
            // Reuse signed shovel cuts and boot treads. Shift the pitch,
            // angle and footprint independently on either side of the lip.
            float shovel=shoulder*near*smoothstep(-4.8,-3.2,along+.35*churn);
            // Sample only where the shaper stood. Use the undistorted
            // blade footprint so loose grains do not drive the mip level.
            float mip=log2(460.*max(pixel,fwidth(along)));
            float strokes=0.;
            if(shovel>0.) {
              float runout=along*(.39+.083*seed)+seed+.074*sin(along*2.7+seed);
              float reach=edge-1.51+.115*sin(4.*along+seed);
              vec2 spat=vec2(.375+clamp(reach*.31,-.119,.119),-runout+reach*(.087*sin(5.2*along+seed)-.083));
              float load=.72+.25*sin(6.3*along+seed)+.25*powder.y;
              vec3 cut=(textureLod(impressions,spat,mip).rgb-128./255.)*load*(1.-smoothstep(.27,.38,abs(reach)));
              float stance=1.-smoothstep(.55,1.23,abs(along+1.31+1.76*seed));
              float sole=across-1.68+.09*sin(2.*along+seed);
              stance*=1.-smoothstep(.155,.208,abs(sole));
              if(stance>0.) {
                vec2 boot=vec2(.125+sole*.56,-.52*along+seed);
                cut+=stance*(textureLod(impressions,boot,mip).rgb-128./255.);
              }
              strokes=shovel*(.48*churn*(1.-foot)+
                   2.8*dot(cut.xy,alpineSun.xz*vec2(sign(u),-1.))+1.7*cut.z);
            }
            // The grooves draw together at the metal, where the skis
            // leave narrow wax streaks on the folded steel return.
            float run=near*traffic*(1.-shoulder)*(1.-smoothstep(-.08,.06,along));
            if(run>0.) {
              float nose=smoothstep(-1.45,-.12,along);
              float lane=abs(u+.026*sin(1.5*along)+.012*powder.x)-mix(.23,.095,nose);
              float crossLane=abs(u+.17*along+.51)-.22;
              float polish=bladeLine(lane,.082,pixel)+.54*bladeLine(crossLane,.067,pixel);
              float grooves=bladeLine(lane-.066,.017,pixel)-bladeLine(lane+.066,.019,pixel)
                            +.65*(bladeLine(crossLane-.065,.015,pixel)-bladeLine(crossLane+.065,.015,pixel));
              // Scraped grains collect just beyond the outer edge.
              float crumbs=bladeLine(abs(lane)-.116,.043,pixel)*smoothstep(.11,.31,churn);
              strokes+=run*(.73*grooves-.17*polish+.64*crumbs);
              finishRough-=.37*run*min(1.,polish);
            }
            float lip=1.-smoothstep(.0,.32,abs(along+.058*grain.x));
            strokes-=lip*(.14+.34*grain.y)*(1.-shoulder)*near;
            capPigment*=clamp(1.+strokes,.29,1.84);
            // Sprayed pigment follows the actual receiver, including sloped
            // faces. Broken edges expose bare snow where skis scuff the lip.
            float width=.106+.025*powder.x+.029*grain.y;
            float line=abs(across-1.12+.016*sin(2.9*along+u)+.048*grain.z);
            float dye=1.-smoothstep(width-.025-pixel,width+.011+pixel,line);
            float wear=smoothstep(-.38,.22,grain.z+.34*powder.y+.16-.19*smoothstep(-2.,0.,along));
            dye*=wear*(1.-smoothstep(-.26,-.065,along))*(1.-smoothstep(.16,.57,pixel));
            capPigment*=mix(vec3(1.),vec3(.016,.18,.52),dye);
          } else if(vMapUv.x>1536.) {
            // The cut face carries distance along the wall and depth
            // below its broken crest. Both axes stay in metres.
            vec2 cut=vMapUv-vec2(2048.,0.);
            float footprint=max(.0001,max(fwidth(cut.x),fwidth(cut.y)));
            float blade=cut.x+.031*sin(cut.x*4.7)+.09*cut.y+.03*powder.y+.014*grain.x;
            float strata=cut.y+.015*sin(5.9*cut.x)+.031*powder.z+.011*grain.y;
            float line=abs(fract(strata*6.4+.3)-.5);
            float seam=abs(fract(3.3*blade)-.5);
            float crease=bladeLine(line,.084,footprint*6.4)*(.85+.38*sin(cut.x*11.))
                        +bladeLine(seam,.065,footprint*3.3)*(.69+.51*powder.x);
            vec2 mark=vec2(.375+.25*clamp(cut.y-.29,-.44,.44),-.53*blade);
            vec3 scrape=textureLod(impressions,mark,log2(460.*footprint)).rgb-128./255.;
            // Light scatters through the broken edge. Fade into blue sky
            // fill down the face, then darken the seams between strokes.
            float depth=cut.y+.028*grain.x+.048*powder.y;
            float rim=1.-smoothstep(.0,.11,depth);
            float fill=1.-smoothstep(.0,.6,depth);
            float relief=.09*rim-.31*crease+.81*scrape.z+.45*grain.y+.25*powder.x;
            float broken=smoothstep(.0,.063,depth);
            capPigment*=mix(1.,clamp(.92+.53*fill+relief,.47,1.8),broken);
            capN=normalize(capN+vec3(.19*scrape.xy,0.));
            beam=lookSun*smoothstep(-.52,.41,catchSun+.23*rim+.14*grain.z)*(1.-.2*crease);
          }
        #endif
        outgoingLight=shadeSnow(capPigment,capN,lookV,finishRough,beam,1.,max(0.,gleam));
        gl_FragColor.rgb=distanceAir(outgoingLight,lookWorld);
      `)
  }
  return material
}

// A fixed cutoff loses the fine yarn completely in the coarse cascades.
// Keep real strand silhouettes in the near map. As the mesh falls below
// a shadow texel, distribute its mip coverage across the sun filter taps.
// Use cloth UVs for the threshold so it stays put when a cascade moves.
net.userData.lookDepth = true
net.onBeforeCompile = (shader) => {
  shader.fragmentShader = shader.fragmentShader.replace(
    '#include <alphatest_fragment>',
    `
    #ifdef DEPTH_PACKING
      vec2 cell = floor(vMapUv * 512.);
      float threshold = fract(52.982 * fract(dot(cell,vec2(.06711056,.00583715))));
      float footprint = max(fwidth(vMapUv.x), fwidth(vMapUv.y));
      if (diffuseColor.a < mix(.179, threshold, smoothstep(.044,.105,footprint))) discard;
    #else
      // The two axes can differ by many mip levels along a receding fence.
      // Filter each separately. Broaden subpixel cords to hold contrast, then
      // integrate to a low mean as the openings drop below two pixels.
      vec2 cell = vMapUv * 8.;
      vec2 pixel = max(fwidth(cell),vec2(.0001));
      // Every second cord carries the load at distance. Both grids share
      // their origin at a post so the stronger lines never jump a knot.
      vec2 centre = abs(fract(.5*cell+.5)-.5)*2.;
      vec2 halfPixel = pixel*.5;
      vec2 fine = clamp(.5 + (.5*clamp(.90*pixel,.072,.22)-min(centre,1.-centre))/pixel,0.,1.);
      vec2 bold = clamp(.5 + (.5*min(.98*pixel,.46)-centre)/pixel,0.,1.);
      vec2 coverage = mix(fine,bold,smoothstep(.20,.43,pixel));
      coverage = mix(coverage,vec2(.055),smoothstep(.32,.60,halfPixel));
      float mesh = 1.-(1.-coverage.x)*(1.-coverage.y);
      float coarse = smoothstep(.06,.14,max(pixel.x,pixel.y));
      diffuseColor.a = mix(diffuseColor.a,mesh,coarse);
      // The upper edge of each horizontal cord traps broken grains of rime.
      float yarn = fract(cell.y+.5)-.5;
      float rime = smoothstep(.003,.032,yarn)*(1.-smoothstep(.033,.064,yarn));
      rime *= .55+.41*sin(63.*vMapUv.x+cell.y*15.);
      diffuseColor.rgb = mix(diffuseColor.rgb,vec3(.9,.94,1.),.59*rime*(1.-coarse));
      if (diffuseColor.a < .006) discard;
    #endif
    `,
  )
}
