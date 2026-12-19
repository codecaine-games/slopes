import * as T from 'three'
import { snowMaterial } from '../alpine'
import { skyGLSL, skyUniforms } from '../lighting/sky'
import { snowGLSL } from '../lighting/snow'
import { randomStream } from './contact'

// Red stores distant coverage. Green has torn powder and broken ice for
// close views, sampled with the same footprint and mip level.
function atlas() {
  const random = randomStream(50471)
  const grid = Float32Array.from({ length: 128 * 128 }, random)
  const read = (x: number, y: number) => grid[(x & 127) + (y & 127) * 128]
  function noise(x: number, y: number) {
    const i = Math.floor(x),
      j = Math.floor(y)
    const u = T.MathUtils.smoothstep(x - i, 0, 1),
      v = T.MathUtils.smoothstep(y - j, 0, 1)
    return T.MathUtils.lerp(
      T.MathUtils.lerp(read(i, j), read(i + 1, j), u),
      T.MathUtils.lerp(read(i, j + 1), read(i + 1, j + 1), u),
      v,
    )
  }
  const size = 128
  const pixels = size * size * 8
  const bytes = new Uint8Array(pixels * 2)
  for (let i = 0; i < pixels; i++) {
    const col = i % (4 * size),
      row = Math.floor(i / (4 * size))
    const tile = Math.floor(col / size) + Math.floor(row / size) * 4
    const x = (((col % size) + 0.5) / size) * 2 - 1,
      y = (((row % size) + 0.5) / size) * 2 - 1
    const a = x * 2.35 + tile * 13,
      b = y * 2.35
    const curl = noise(a, b) - 0.5
    const ridge = y + curl * 0.7 + 0.14 * x
    const fines = noise(10 * a, 10 * b)
    const rough = 0.56 * noise(2 * a + curl, 2 * b) + 0.31 * noise(5 * a, 5 * b) + 0.13 * fines
    const wisp = noise(1.7 * a, 8 * ridge + curl)
    const d = Math.hypot(x, y)
    let density =
      (1 - T.MathUtils.smoothstep(d, 0.05, 0.98)) *
      (0.13 + 0.78 * T.MathUtils.smoothstep(rough + 0.24 * curl, 0.03, 0.9))
    if (tile === 4 || tile === 5) {
      const tail = 1 - T.MathUtils.smoothstep(Math.abs(ridge), 0.04, 0.86)
      const torn = T.MathUtils.smoothstep(rough + 0.3 * fines, 0.23, 0.83)
      density =
        tail *
        (1 - T.MathUtils.smoothstep(Math.abs(y), 0.68, 0.98)) *
        (1 - T.MathUtils.smoothstep(Math.abs(x), 0.08, 0.98)) *
        (0.16 + 1.25 * wisp) *
        (0.14 + torn) *
        (0.38 + noise(1.5 * a, b))
    }
    if (tile === 6) density = Math.exp(-5.7 * d * d) * (1 - T.MathUtils.smoothstep(d, 0.7, 0.95))
    if (tile === 7) {
      const radius = Math.hypot(x + 0.08 * curl, y * 1.14) + 0.24 * curl + 0.18 * rough
      density = 1 - T.MathUtils.smoothstep(radius, 0.49, 0.62)
    }
    bytes[2 * i] = Math.min(255, 255 * density)
    if (tile < 4) {
      // The local x axis points along the throw. As grains fly out from
      // the edge, neighbouring paths diverge. Keep clumps and crystals
      // in unstretched coordinates so only their distribution fans out.
      const width = 1 + 0.55 * x
      const across = y / width
      const fan = noise(1.12 * a, 7.6 * across + tile)
      const lump = 0.36 * rough + 0.30 * noise(4 * a, 4 * b) + 0.34 * fan
      const grit = random()
      const radius = Math.hypot(x, across) + 0.16 * curl
      const reach = Math.max(Math.abs(x), Math.abs(y))
      const taper = 1 - T.MathUtils.smoothstep(reach, 0.65, 0.96)
      const mass = T.MathUtils.smoothstep(lump + 0.16 * grit - 0.39 * radius, 0.19, 0.44)
      density = taper * mass * (0.08 + 0.38 * lump + 0.19 * fines + 0.28 * grit)
      // Reserve the top of the coverage range for sunlit grains. Let a
      // few of them separate from the main body at its ragged boundary.
      if (reach < 0.89 && grit + 0.16 * fines + 0.1 * mass > 1.17) density = 1
    } else if (tile < 6) {
      // Wind uses only red. Store two curling filaments in the spare
      // green channel so they keep their soft profile at every mip.
      const arc = tile === 4 ? 0.47 - 1.26 * x * x : 0.42 * Math.sin(4.3 * x - 0.6)
      const trail = y - arc + 0.23 * curl
      const taper = 1 - T.MathUtils.smoothstep(Math.abs(x + 0.08), 0.04, 0.91)
      const width = 0.12 + 0.44 * taper
      const feather = noise(a, 9 * trail + curl)
      const core = Math.exp(-3.2 * (trail / width) ** 2)
      density = core * taper * (0.36 + 0.64 * feather + 0.3 * rough)
        * (1 - T.MathUtils.smoothstep(Math.abs(y), 0.72, 0.97))
    } else {
      // A fracture along three planes, with smaller splinters either side.
      const cut = Math.max(Math.abs(x + 0.29 * y), Math.abs(1.27 * y - 0.2 * x), x - 1.13 * y)
      const chip = tile === 7
      const shard = cut + 0.12 * (rough - 0.5)
      const fleck = Math.min(
        Math.abs(x + 0.63) + Math.abs(y - 0.32),
        Math.abs(x - 0.51) + 1.4 * Math.abs(y + 0.51),
      )
      density = Math.max(
        1 - T.MathUtils.smoothstep(shard, chip ? 0.39 : 0.22, chip ? 0.46 : 0.37),
        1 - T.MathUtils.smoothstep(fleck, 0.07, 0.18),
      )
    }
    bytes[2 * i + 1] = Math.min(255, 255 * density)
  }
  const map = new T.DataTexture(bytes, size * 4, size * 2, T.RGFormat)
  // Minified sheets can cover only a handful of pixels at a distant lip.
  map.magFilter = T.LinearFilter
  map.minFilter = T.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

// Independent components of a repeating distortion field. Sample at
// two speeds so the grains shear inside a billow throughout its flight.
function turbulence() {
  const random = randomStream(1071)
  const data = Uint8Array.from({ length: 128 * 128 * 2 }, () => 256 * random())
  const field = new T.DataTexture(data, 128, 128, T.RGFormat)
  field.wrapS = field.wrapT = T.RepeatWrapping
  field.minFilter = field.magFilter = T.LinearFilter
  field.needsUpdate = true
  return field
}

export function powder() {
  const puffs = atlas()
  const uniforms = {
    puffs: { value: puffs },
    turbulence: { value: turbulence() },
    eddy: { value: new T.Vector3() },
    ...skyUniforms,
    pigment: { value: snowMaterial().color },
    boots: { value: new T.Vector3() },
    snowfxShadow: { value: 1 },
    gain: { value: 1 },
    sceneDepth: new T.Uniform<T.Texture | null>(null),
    clip: { value: new T.Vector2() },
    resolution: { value: new T.Vector2(1440, 900) },
  }
  // Supply a depth COPY. Sampling the scene's active attachment is illegal.
  function setDepth(texture: T.Texture | null, near: number, far: number, resolution: T.Vector2) {
    uniforms.sceneDepth.value = texture
    uniforms.clip.value.set(texture ? near : 0, far)
    uniforms.resolution.value.copy(resolution)
  }
  return { uniforms, setDepth }
}

export function sheets(
  scene: T.Scene,
  shared: ReturnType<typeof powder>,
  count: number,
  kind: 'spray' | 'wind' | 'crest' | 'shadow' = 'spray',
) {
  const wind = kind === 'wind' || kind === 'crest'
  const shadow = kind === 'shadow'
  const geometry = new T.InstancedBufferGeometry()
  geometry.instanceCount = 0
  const quad = new T.PlaneGeometry()
  geometry.setIndex(quad.index)
  geometry.setAttribute('position', quad.attributes.position)
  geometry.setAttribute('uv', quad.attributes.uv)
  const stride = kind === 'spray' ? 16 : 12
  const data = new T.InstancedInterleavedBuffer(new Float32Array(count * stride), stride)
    .setUsage(T.DynamicDrawUsage)
  if (kind === 'spray') geometry.setAttribute('flow', new T.InterleavedBufferAttribute(data, 4, 12))
  geometry.setAttribute('origin', new T.InterleavedBufferAttribute(data, 4, 0))
  geometry.setAttribute('shape', new T.InterleavedBufferAttribute(data, 4, 4))
  geometry.setAttribute('grain', new T.InterleavedBufferAttribute(data, 2, 8))
  geometry.setAttribute('slope', new T.InterleavedBufferAttribute(data, 2, 10))
  const material = new T.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    lights: true,
    uniforms: { ...T.UniformsUtils.clone(T.UniformsLib.lights), ...shared.uniforms },
    defines:
      kind === 'wind'
        ? { SPINDRIFT: 1, GROUND_VEIL: 1 }
        : wind
          ? { SPINDRIFT: 1 }
          : shadow
            ? { FOOTPRINT: 1 }
            : {},
    vertexShader: /* glsl */ `
      ${skyGLSL}
      float lookFifth(float x) { float sq=x*x; return sq*sq*x; }
      ${snowGLSL}
      uniform vec3 pigment, boots;
      uniform float snowfxShadow;
      uniform vec2 resolution;
      attribute vec4 origin, shape, flow;
      attribute vec2 grain, slope;
      varying vec4 sheet, scatter;
      varying vec3 lit;
      uniform vec3 eddy;
      varying vec2 field, facet;
      varying float transmission, detail, clod, diffusion;
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS >= 3 && defined(SHADOWMAP_TYPE_PCF)
        uniform mat4 directionalShadowMatrix[NUM_DIR_LIGHT_SHADOWS];
        uniform highp sampler2DShadow directionalShadowMap[NUM_DIR_LIGHT_SHADOWS];
        float sampleSun(highp sampler2DShadow shadow, mat4 transform, vec3 p) {
          vec3 st=(transform*vec4(p,1.)).xyz;
          float edge=max(abs(st.x-.5),abs(st.y-.5));
          return mix(texture(shadow,st-vec3(0.,0.,.00008)),1.,smoothstep(.46,.5,edge));
        }
      #endif
      // One hardware-filtered tap per cascade at each corner of the puff.
      // Map zero sees only the skier. Map one and up see the landscape.
      float visibility(vec3 p, float dist) {
        float light = snowfxShadow;
        #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS >= 3 && defined(SHADOWMAP_TYPE_PCF)
          light *= sampleSun(directionalShadowMap[0],directionalShadowMatrix[0],p);
          float nearSun=sampleSun(directionalShadowMap[1],directionalShadowMatrix[1],p);
          #if NUM_DIR_LIGHT_SHADOWS == 3
            float blend=smoothstep(30.,40.,dist);
          #else
            float blend=smoothstep(15.,20.,dist);
          #endif
          if(blend>0.) nearSun=mix(nearSun,sampleSun(directionalShadowMap[2],directionalShadowMatrix[2],p),blend);
          light *= nearSun;
        #endif
        return light;
      }
      void main() {
        vec4 eye = viewMatrix * vec4(origin.xyz,1.);
        float z = max(.01,-eye.z);
        float pixel = 2.*z / (resolution.y * projectionMatrix[1][1]);
        float tileId = mod(grain.x,8.);
        float grainLight = grain.y;
        float ice = step(5.5,tileId);
        vec3 corner;
        float height = origin.w;
        vec2 coord = uv;
        float opacity = shape.w * smoothstep(.55,1.65,z);
        #ifdef FOOTPRINT
          // Lay the penumbra along the solar ray on the local snow plane.
          vec2 dir=normalize(-alpineSun.xz);
          vec2 span=position.xy*shape.xy*min(1.,224.*pixel/shape.x);
          vec2 stretch=dir*span.x+vec2(dir.y,-dir.x)*span.y;
          vec3 groundOffset=vec3(stretch.x,dot(stretch,vec2(slope.x,-slope.y)),stretch.y);
          eye.xyz+=mat3(viewMatrix)*groundOffset;
          gl_Position=projectionMatrix*eye;
          float light=visibility(origin.xyz+groundOffset,z);
          vec3 normal=normalize(vec3(-slope.x,1.,slope.y));
          lit=shadeSnow(pigment,normal,normalize(cameraPosition-origin.xyz),.65,0.,1.,0.);
          sheet=vec4(position.xy*2.,light*opacity,0.);
          return;
        #endif
        #ifdef SPINDRIFT
          // Orient the long edge in world space so it stays on the slope
          // when the camera moves across a gust.
          if (ice > .5) {
            vec2 v = position.xy * clamp(shape.xy,vec2(2.*pixel),vec2(6.*pixel));
            eye.xy += v;
            corner = (vec4(v,0.,0.)*viewMatrix).xyz;
          } else {
            vec3 dir = vec3(sqrt(1.-grain.y*grain.y),shape.z,grain.y);
            vec2 v = position.xy * shape.xy * min(1.,640.*pixel/shape.x);
            corner = dir*v.x + vec3(0.,v.y,0.);
            height += v.y;
            eye.xyz += mat3(viewMatrix)*corner;
          }
          opacity *= smoothstep(1.5,4.,z);
          facet = vec2(0.);
        #else
          // A negative scale marks a skipping fragment in the spray pool.
          clod = float(flow.w < 0.);
          float angle = shape.z;
          if (grain.x >= 8.) {
            vec2 dir=vec2(cos(angle),sin(angle));
            vec3 throwDir=vec3(dir.x,grain.y+dot(dir,slope),-dir.y);
            vec2 axis=(mat3(viewMatrix)*throwDir).xy;
            if (dot(axis,axis)>.0001) angle=atan(axis.y,axis.x);
          }
          // Fade by the projected size of the skier. A puff passing close
          // to the chase camera must not change the whole plume's shape.
          float scale = projectionMatrix[1][1]/max(.1,distance(cameraPosition,boots));
          detail = smoothstep(.50,.64,scale);
          vec2 plumeSize = shape.xy;
          float limit = mix(grain.x>=8. ? 164. : 190.,5.,ice);
          if (detail>0. && grain.x!=4. && grain.x!=5.) {
            vec2 axis=(mat3(viewMatrix)*flow.xyz).xy;
            float stretch=smoothstep(.35,4.2,length(axis));
            if (ice>.5) {
              plumeSize*=mix(1.,1.38,detail*(1.-clod));
              limit+=detail;
            } else {
              // Blend directions as vectors so the angle can pass through
              // pi without reversing the rotation of an ageing wisp.
              if (stretch>0.) {
                vec2 dir=mix(vec2(cos(angle),sin(angle)),normalize(axis),detail*stretch);
                if (dot(dir,dir)>.0001) angle=atan(dir.y,dir.x);
              }
              bool blade=grain.x>=8.;
              // At close range resolve the broad base between the grain
              // paths, then separate them as the fan rises.
              float base=1.-smoothstep(.35,.95,height);
              float width=blade ? .93+.22*flow.w : .63+.37*flow.w+.24*base;
              vec2 streak=vec2(1.+.28*stretch,1.-.23*stretch);
              angle+=(tileId-1.5)*.18*detail*stretch;
              plumeSize=mix(plumeSize,plumeSize.x*width*streak,detail);
              limit=mix(limit,(blade ? 166. : 130.)*width,detail);
            }
          }
          // A shed filament follows its parent fragment or the wind
          // tangent. Its scale is independent of the close camera.
          if (grain.x==4.) {
            vec2 axis=(mat3(viewMatrix)*flow.xyz).xy;
            if (dot(axis,axis)>.0001) angle=atan(axis.y,axis.x);
            // Clod trails carry the actual displacement during the
            // emission interval, which can point into the camera.
            if (grain.y>0.) plumeSize.x=1.5*length(axis);
            else {
              // Hash the launch seed once per vertex. Every corner uses
              // the same bend, and the projected tangent still follows
              // the wind. Keep clod trails attached to their fragments.
              vec4 h=fract(flow.w*vec4(41.73,89.31,153.17,307.91));
              angle+=.84*(h.x-.5);
              plumeSize*=vec2(.71+.58*h.y,1.13+1.12*h.z);
              grainLight=-h.w;
            }
          }
          // Keep the packed fan broad and shallow even at chase range.
          if (grain.x>=8.) plumeSize*=vec2(1.22,.92);
          else if (grain.x<4. && grain.y>=1.) {
            // The low camera sees the gaps between trajectories. Let the
            // expanding cloud fill them instead of shrinking into streaks.
            plumeSize=shape.x*vec2(1.54,1.27+.27*flow.w);
            limit=274.;
            angle*=.42;
          } else if (grain.x<4. && grain.y>0.) {
            // Sweep the loose powder along the edge. Keep the cut's
            // granular texture when the rider fills the frame.
            plumeSize*=mix(vec2(1.46,1.34),vec2(1.),detail);
            limit+=73.*(1.-detail);
            angle*=.45+.55*detail;
          }
          vec2 extent = plumeSize * min(1., limit * pixel / max(plumeSize.x,plumeSize.y));
          // The smooth mask falls to zero at the perimeter. Crop its
          // faint border as opacity falls, keeping texels at their
          // original size. Never crop the close granular mask.
          float crop = 1.;
          if (grain.x<6.) {
            crop=grain.x<4. && grain.y>=1. ? .78 :
              mix(.50+.25*smoothstep(.015,.36,opacity),1.,detail);
            coord=position.xy*crop+.5;
          } else if (grain.x>=8.) {
            crop=mix(.55,.76,smoothstep(.04,.76,opacity));
            coord=position.xy*crop+.5;
          }
          vec2 v = position.xy * crop * max(extent, vec2(1.1*ice*pixel));
          mat2 rotate = mat2(cos(angle),sin(angle),-sin(angle),cos(angle));
          vec2 offset = rotate*v;
          corner = (vec4(offset,0.,0.)*viewMatrix).xyz;
          // Settled dust lies in the tangent plane at its release site.
          if (grain.x==5.) {
            vec2 dir=vec2(cos(shape.z),sin(shape.z));
            vec2 span=dir*v.x+vec2(-dir.y,dir.x)*v.y;
            corner=vec3(span.x,dot(span,slope),-span.y);
            eye.xyz+=mat3(viewMatrix)*corner;
          } else eye.xy+=offset;
          // Measure the top of a tilted powder card above the bed,
          // including its change in elevation across a steep pitch.
          height += ice>.5 ? offset.y : corner.y-dot(corner.xz,vec2(slope.x,-slope.y));
          // Loose snow uses the cropped card boundary. Ice keeps its
          // rotated facet for specular lighting.
          facet = ice>.5 ? rotate*(coord*2.-1.) : position.xy*2.;
          // Nearby sheets share a rolling front in the ski frame.
          // A small along-ski offset keeps layers at depth distinct.
          vec2 relative=(origin.xz+corner.xz-boots.xz)*vec2(1.,-1.);
          float side=dot(relative,eddy.xy);
          float aft=dot(relative,vec2(eddy.y,-eddy.x));
          field=vec2(side,height+.16*aft);
        #endif
        gl_Position = projectionMatrix * eye;
        vec2 tile = vec2(mod(tileId,4.),floor(tileId*.25));
        #ifndef SPINDRIFT
          // Only free filaments curl. The short trail behind a flying
          // clod follows its ballistic path and reuses the dust mask.
          if (grain.x==4. && grain.y<=0.) {
            tile.x=step(.5,fract(57.23*flow.w));
            if (fract(103.7*flow.w)<.5) coord.y=1.-coord.y;
          } else if (grain.x==4. || grain.x==5.) tile.y=0.;
        #endif
        sheet = vec4((coord+tile)*vec2(.25,.5),opacity,height);
        vec3 ray = normalize(origin.xyz-cameraPosition);
        float mu = max(0.,dot(ray,alpineSun));
        // Sample above the local tangent even for the lower two corners.
        corner.y=max(corner.y,corner.x*slope.x-corner.z*slope.y+.015-origin.w);
        float sun = visibility(origin.xyz+corner*.74,z);
        vec3 n = normalize(vec3(-slope.x,1.,slope.y));
        // The snow surface is the diffuse floor of the scattering lobe.
        // Fines near the sun transmit the strongest forward peak.
        lit = shadeSnow(pigment,n,-ray,.65,sun,1.,0.);
        // A suspended cluster sees reflected skylight from below as well.
        vec3 bounce = skyDiffuse(vec3(0.,0.,1.),sun);
        // The coarse mask overlaps more sky-lit clumps in projection.
        float skyReturn=.62;
        #ifndef SPINDRIFT
          skyReturn=mix(.50,.62,max(ice,detail));
        #endif
        lit+=skyReturn*bounce*(1.-sun);
        float phase=.33+.22*mu+.56*pow(mu,5.);
        transmission = sun * smoothstep(.0,.76,mu);
        #ifdef SPINDRIFT
          // Loosened crystals catch low sun from below the grazing angle
          // of the bed. Add sky return even under a shaded tree crown.
          phase = .62+.55*mu+1.4*pow(mu,5.);
          #ifdef GROUND_VEIL
            sheet.z *= mix(.51,.18,sun);
          #else
            // Strips overlap in projection when seen edge-on.
            sheet.z *= .72-.42*abs(ray.x);
          #endif
          lit += alpineSky*mix(2.4,1.47,sun);
        #else
          // Carve fines carry a height limit of at least one metre.
          // Impact puffs have a lower ceiling or none at all.
          diffusion=0.;
          if (grain.x<4.) {
            vec2 wake = (origin.xz-boots.xz)*vec2(1.,-1.);
            float aft = abs(dot(wake,vec2(eddy.y,-eddy.x)));
            float lift = smoothstep(.04,.45,origin.w);
            float spread=abs(dot(wake,eddy.xy));
            if (grain.y>=1.) {
              // Fade the thinning margins before a single parcel can
              // carry the silhouette. All cameras see the same wake.
              sheet.z*=(1.-.88*smoothstep(.88,3.86,aft))*(1.-smoothstep(1.95,4.37,spread));
              // At close range the fastest fines project above the bank.
              // Shed their opacity before the two layers separate.
              sheet.z*=mix(.62,1.,lift)*(1.-detail*smoothstep(.87,1.26,origin.w));
              // Cull parcels too thin to affect a single pixel.
              if (sheet.z<.004) gl_Position=vec4(2.,2.,2.,1.);
            } else {
              float core=1.-smoothstep(.42,2.58,aft);
              float mass=grain.y>0. ? (.025+.975*core)*mix(.3,1.,lift) : .14+.21*lift;
              diffusion=1.-mass*(1.-.78*smoothstep(1.65,3.35,spread)*detail);
            }
          }
          // At grazing camera angles an old puff can pass directly between
          // the eye and the skier. Thin that part above the boot line.
          vec3 foot=(viewMatrix*vec4(boots,1.)).xyz;
          vec2 delta=eye.xy*max(.01,-foot.z)/z-foot.xy;
          float cover=(1.-smoothstep(.32,.6,abs(delta.x)))*smoothstep(-.12,.12,delta.y);
          // Lofted near-camera puffs can project beyond the skyline.
          sheet.z *= mix(smoothstep(1.05,2.5,z),1.,max(ice,1.-smoothstep(.17,.44,origin.w)));
          sheet.z *= 1.-cover*(1.-ice)*smoothstep(.0,.35,-foot.z-z);
          // An eye just above the slope looks through many more layers
          // of the same fan. Compensate for the longer path through it.
          float grazing=1.-smoothstep(.08,.38,abs(dot(ray,n)));
          sheet.z *= mix(.80+.26*detail-.09*grazing,1.,ice);
        #endif
        lit += sun*alpineFlux*pigment*phase;
        #ifndef SPINDRIFT
          // The sky dominates away from the beam. Backlit fines have a
          // broad warm lobe and a narrower peak close to the solar disc.
          float forward=smoothstep(.0,.76,mu);
          vec3 tint=mix(vec3(.88,.94,1.04),vec3(1.05,1.,.95),forward);
          float energy=mix(.82,1.48,forward)+.82*lookFifth(mu);
          lit=mix(lit,lit.g*tint*mix(energy,1.16,ice),sun);
          transmission=sun*forward;
        #endif
        scatter = vec4(sun,grain.x,grainLight,-eye.z);
      }
    `,
    fragmentShader: /* glsl */ `
      uniform sampler2D puffs, sceneDepth, turbulence;
      uniform vec2 clip, resolution;
      uniform vec3 alpineSky, alpineSun, alpineFlux;
      uniform float gain;
      varying vec4 sheet, scatter;
      varying vec3 lit;
      uniform vec3 eddy;
      varying vec2 field, facet;
      varying float transmission, detail, clod, diffusion;
      void main() {
        #ifdef FOOTPRINT
          float falloff=max(0.,1.-dot(sheet.xy,sheet.xy));
          gl_FragColor=vec4(lit,falloff*falloff*sheet.z);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          return;
        #endif
        // The tile number is constant per card. Interpolation leaves it a hair off an integer and GPUs differ on which side.
        float tile = floor(scatter.y + .5);
        float ice = step(5.5,mod(tile,8.));
        // Ice can be a single pixel. Stop before the mip that joins
        // adjacent atlas cells, keeping its highlight inside the facet.
        vec2 uvMask=sheet.xy;
        #ifndef SPINDRIFT
          // Bend the filament inside the green atlas cell. The clamped
          // perimeter is empty. Sample before any alpha rejection.
          bool filament=tile==4. && scatter.z<.5;
          if(filament) uvMask.y=clamp(uvMask.y+.19*(scatter.z+.5)*facet.x*facet.x,.51,.99);
        #endif
        vec2 mask = texture2D(puffs,uvMask,-.55-2.45*ice).rg;
        float density = mask.r;
        #ifndef SPINDRIFT
          // Split the condensed snow into loose suspended fines. Above
          // the crest their coverage softens back into diffuse mist.
          bool fan=tile>=8. || (tile<4. && scatter.z>.91);
          float grains=detail;
          if (tile<4.) grains*=1.-smoothstep(.28,.84,sheet.w);
          if (filament) grains=1.;
          density=mix(mask.r,mask.g,grains);
        #endif
        float alpha = density * sheet.z;
        #ifndef SPINDRIFT
          // Apply the same beam to coverage and colour. Corners of
          // one sheet may lie on opposite sides of the skier's shadow.
          float beam=smoothstep(0.,.32,scatter.x);
          if(tile<4. && !fan) {
            float haze=diffusion*beam;
            float soft=max(0.,1.-dot(facet,facet));
            alpha=mix(alpha,.35*sheet.z*soft*soft,haze)*(1.-haze);
          }
          float rise=0.;
          if(fan) {
            // The atlas describes breakup inside a continuous volume.
            // Even the blank parts carry suspended fines. Keep its soft
            // envelope independent of the atlas cut and the camera.
            float core=max(0.,1.-dot(facet,facet));
            float mass=core*core*(.32+.66*mask.r+1.07*mask.g);
            float top=tile>=8. ? .89 : scatter.z;
            float bank=1.-smoothstep(.42,1.16,sheet.w);
            alpha=sheet.z*mass*(1.-smoothstep(.58*top,top,sheet.w));
            alpha*=tile>=8. ? .42 : .89+1.14*bank;
          } else if(tile>=4. && ice<.5) {
            alpha*=tile==4. ? .63 : .21;
            if(filament) alpha*=1.-smoothstep(-.37,.92,facet.x);
          } else if(ice<.5) {
            // The bank has greater optical depth. Thin out the upper
            // veil as individual grain paths resolve at close range.
            float bank=1.-smoothstep(.5,1.21,sheet.w);
            alpha*=mix(2.65-1.15*detail,4.85-1.61*detail,bank);
            if(scatter.z>0.) alpha*=1.-smoothstep(scatter.z*.63,scatter.z,sheet.w);
          } else {
            float core=max(0.,1.-dot(facet,facet));
            alpha=core*core*sheet.z;
          }
          // Fade the last texels before the cropped edge. Backlighting
          // can reveal even very low coverage against the shaded bank.
          if(ice<.5) alpha*=1.-smoothstep(.55,1.,dot(facet,facet));
          if(alpha<.001) discard;
          if(fan) {
            float r=abs(field.x);
            vec2 stream=vec2(r,field.y-.42*min(r,1.5));
            vec2 roll=textureLod(turbulence,(stream*vec2(3.2,7.)-eddy.z*vec2(4.,1.6))/128.,0.).rg-.5;
            rise=smoothstep(.01,.58,sheet.w+.15*roll.x);
            alpha*=1.+1.22*roll.y;
          } else if(tile<4.) {
            float r=abs(field.x);
            vec2 stream=vec2(r,field.y-.42*min(r,1.5));
            vec2 roll=textureLod(turbulence,(stream*vec2(1.75,3.1)-eddy.z*vec2(3.,1.6))/128.,0.).rg-.5;
            vec2 braid=textureLod(turbulence,((stream+.14*roll.yx)*vec2(8.,19.)-eddy.z*vec2(15.,3.))/128.,0.).rg-.5;
            // The underside follows the fan out from the running edge.
            // Use the same light boundary for every overlapping layer.
            // Only the shallow lee side stays screened from the low sun.
            float toward=field.x*dot(eddy.xy,vec2(alpineSun.x,-alpineSun.z));
            float bank=mix(.18,.082,smoothstep(-.55,.55,toward));
            float front=sheet.w-bank*min(r,1.69)+.50*roll.x+.26*braid.y;
            rise=smoothstep(.012,.212,front);
            float tear=smoothstep(-.26,.19,roll.y+.65*braid.x+.4*(mask.g-.26));
            float gap=smoothstep(.08,.42,sheet.w);
            alpha*=mix(1.18,.55+1.37*tear,gap);
          }
        #endif
        float distant=0.;
        if (clip.x > 0.) {
          float raw = textureLod(sceneDepth,gl_FragCoord.xy / resolution,0.).r;
          float distanceZ = clip.x*clip.y / mix(clip.y,clip.x,raw);
          distant=smoothstep(3.,9.,distanceZ-scatter.w);
          alpha *= smoothstep(.001,mix(.068,.012,ice),distanceZ-scatter.w);
        } else {
          alpha *= smoothstep(.001,mix(.052,.012,ice),sheet.w);
        }
        if(alpha < .002) discard;
        vec3 radiance=lit;
        #ifdef SPINDRIFT
          if(ice>.5) radiance+=scatter.z*(alpineSky*4.+scatter.x*alpineFlux*8.);
        #else
          const vec3 snowWhite=vec3(1.80,1.79,1.82);
          const float SHADE_FAN=.42;
          float fleck=0.;
          if(ice>.5) {
            // A rotating grain only brightens as it catches the sun.
            // Tight circular support keeps the facet subpixel at distance.
            alpha*=.29+.15*detail;
            radiance=vec3(3.1)+scatter.z*(alpineSky*2.7+scatter.x*alpineFlux.g*(2.+4.*transmission));
          } else if(fan) {
            // Keep the light concentrated along the running edge. The
            // same falloff applies to every crossing layer of the fan.
            float aft=abs(field.y-sheet.w)*6.25;
            vec3 radius=vec3(max(0.,abs(field.x)-.24),max(0.,aft-.44),max(0.,.86*sheet.w));
            float core=1.-smoothstep(.53,1.,dot(radius,radius));
            float scatterSun=.54+.46*transmission;
            float white=2.85+scatterSun*(.56+7.4*core+.38*rise)+.46*mask.g;
            // At grazing range individual crystal paths cut the beam
            // against the bright piste. Keep the upper veil lit too.
            white+=detail*rise*(.7+.9*mask.g);
            radiance=vec3(white,white+.01,white+.052);
          } else {
            if(tile==4.) {
              radiance=vec3(2.68)+.37*lit;
            } else if(tile==5.) {
              radiance=vec3(2.68)+.31*lit;
            } else {
              // Low light crosses the suspended bank even when it grazes
              // the bed. Lift the rim toward the sun, retaining the shadow
              // map on both the diffusing body and the transmitted light.
              float rim=4.*rise*(1.-rise);
              vec3 body=lit*.42+scatter.x*vec3(1.99,2.05,2.10);
              radiance=mix(1.44*alpineSky,body,rise)+lit*(.095+.18*transmission)*rim;
              radiance*=1.01+1.12*mask.g;
              // Airborne fines from an impact lose the direct beam
              // toward the top and outside edges of the burst.
              float reach=max(.28*abs(field.x),1.12*abs(field.y-sheet.w));
              float isolated=smoothstep(.78,1.36,max(.85*sheet.w,reach));
              radiance=mix(radiance,min(radiance,snowWhite),isolated);
            }
            fleck=smoothstep(.62,.94,mask.g)*float(tile<4.);
            radiance+=fleck*(alpineSky+scatter.x*alpineFlux*1.7);
          }
          // Only direct sunlight is screened by the bank. With the beam
          // blocked, both faces scatter skylight and the crest sees more
          // sky. Keep shaded layers translucent over the distant snow.
          float fill=2.08+.27*mask.g+rise*(.42+1.17*mask.g)+.63*fleck;
          vec3 veil=alpineSky*vec3(.94,1.,1.1)*fill;
          if(fan) {
            // Shaded powder still transmits light scattered by the bed.
            // Reduce extinction against distant sunlit snow and sky.
            veil=alpineSky*mix(vec3(.94,1.,1.06),vec3(.9,1.03,1.05),distant)*
              SHADE_FAN*(10.3+1.37*rise+2.3*mask.g+11.*distant);
          }
          if(ice>.5) veil=alpineSky*vec3(.66,1.04,1.19)*(11.+3.*scatter.z);
          radiance=mix(veil,radiance,beam);
          alpha*=mix(fan ? mix(.152,.034,distant) : ice>.5 ? .062 : .14,1.,beam);
        #endif
        // Straight alpha. The atlas stores coverage only, with no matte.
        gl_FragColor = vec4(gain*radiance,min(1.,alpha));
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `,
  })
  if (kind === 'spray') material.addEventListener('dispose', () => {
    shared.uniforms.puffs.value.dispose()
    shared.uniforms.turbulence.value.dispose()
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.name = kind === 'crest' ? 'Lip streamers' : wind ? 'Spindrift' : shadow ? 'Spray shadow' : 'Ski spray'
  mesh.frustumCulled = false
  mesh.renderOrder = wind ? -1 : shadow ? -2 : 1
  mesh.visible = false
  scene.add(mesh)
  return { mesh, data }
}
