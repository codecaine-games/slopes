import * as T from 'three'
import { grade } from '../layouts'
import { sunDir } from './sun'

// The piste stores the distance from the paint, distance from the lip and
// bank width (4.5 m until the landing, then 14 cm wider per metre).
// Clip the same rectangle in the colour and depth programs.
export function cutFlanks(material: T.Material, inner: number, outer: number, approach: number, runout: number) {
  const clip = `
    if (pisteCut.x > ${inner} && pisteCut.x < ${outer} && pisteCut.y > -${approach.toFixed(1)}
        && pisteCut.z > 4. && pisteCut.z < ${4.5 + .14 * runout}) discard;
  `
  material.userData.lookDepth = true
  material.onBeforeCompile = shader => {
    const colour = shader.vertexShader.includes('#define STANDARD')
    if (colour) {
      // Helpers outside thin triangles can extrapolate a positive bank width
      // into a debris tag. Keep the material class fixed across the primitive.
      shader.vertexShader = 'flat varying float cutClass;\n' +
        shader.vertexShader.replace('void main() {', 'void main() { cutClass=cut.z;')
      shader.fragmentShader = '#define KICKER_CUTS\nflat varying float cutClass;\n' + shader.fragmentShader.replace(/}\s*$/, `
        // Second line of defence. Keep a bad fragment out of the lens with
        // plain sun and sky on snow, independent of the surface derivatives.
        #ifndef SKIP_SNOW_GUARD
        if (any(isnan(gl_FragColor.rgb)) || any(isinf(gl_FragColor.rgb))) {
          float lit=lookSun>=0. && lookSun<=1. ? lookSun : 1.;
          gl_FragColor.rgb=alpineSky+.8*alpineFlux*lit;
        }
        #endif
      }`)
    } else {
      shader.vertexShader = 'attribute vec4 cut; varying vec4 pisteCut;\n' +
        shader.vertexShader.replace('void main() {', 'void main() { pisteCut=cut;')
      shader.fragmentShader = 'varying vec4 pisteCut;\n' + shader.fragmentShader
    }
    // Discarding a neighbour before the snow derivatives run can leave a
    // zero face normal. Keep all four fragments through colour shading.
    const anchor = colour ? '#include <opaque_fragment>' : '#include <clipping_planes_fragment>'
    shader.fragmentShader = shader.fragmentShader.replace(anchor, anchor + '\n' + clip)
  }
}

// A periodic height field of overlapping, wind-stretched caps. Store its
// signed downhill gradients and convexity so ordinary mip filtering
// integrates the unresolved slopes to a flat bed at grazing angles.
function snowRelief() {
  const size = 256
  const index = (x: number, y: number) => (x & 255) + (y & 255) * size
  const h = new Float32Array(size * size)
  let seed = 5813
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let i = 0; i < 540; i++) {
    const x = Math.floor(random() * size)
    const y = Math.floor(random() * size)
    const r = 2 + 28 * random() ** 5
    const stretch = 1 + random() * 0.97
    const height = r * (0.13 + random() * 0.24)
    const shear = random() * 0.48 - 0.53
    const span = Math.ceil(r * stretch)
    for (let dx = -span; dx <= span; dx++) {
      const u = dx / (r * stretch)
      const offset = shear * dx
      for (let dy = Math.ceil(offset - r); dy <= offset + r; dy++) {
        const v = (dy - offset) / r
        const cap = Math.max(0, 1 - u * u - v * v)
        const k = index(x + dx, y + dy)
        h[k] = Math.max(h[k], height * cap * cap)
      }
    }
  }
  const bytes = new Uint8ClampedArray(h.length * 4)
  for (let i = 0; i < h.length; i++) {
    const x = i % size, y = i >> 8
    const l = h[index(x - 1, y)], r = h[index(x + 1, y)]
    const b = h[index(x, y - 1)], t = h[index(x, y + 1)]
    bytes[4 * i] = 127.5 + 110 * (l - r)
    bytes[4 * i + 1] = 127.5 + 110 * (b - t)
    bytes[4 * i + 2] = 127.5 + 370 * (4 * h[i] - l - r - b - t)
    bytes[4 * i + 3] = 30 * h[i]
  }
  return reliefTexture(bytes, size)
}

// Shards left by the cutter. Intersect skewed planes for the broken sides
// and cap each shard with a different tilted face. One filtered lookup carries
// both slopes, short cast shadows and height for the scatter mask.
function cutRelief() {
  const size = 256
  const index = (x: number, y: number) => (x & 255) + (y & 255) * size
  const h = new Float32Array(size * size)
  let seed = 7631
  const random = () => (seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0) / 4294967296
  for (let i = 0; i < 1600; i++) {
    const x = Math.floor(random() * size)
    const y = Math.floor(random() * size)
    const r = 1.3 + 14 * random() ** 6
    const span = Math.ceil(1.6 * r)
    const angle = Math.PI * random()
    const c = Math.cos(angle), s = Math.sin(angle)
    const aspect = 1 + 1.2 * random()
    const top = .22 + .56 * random()
    const tilt = random() - .5
    const shear = random() - .5
    for (let dy = -span; dy <= span; dy++) {
      for (let dx = -span; dx <= span; dx++) {
        const u = (c * dx + s * dy) / r
        const v = (c * dy - s * dx) * aspect / r + shear * u
        const rim = Math.max(Math.abs(u), Math.abs(v), .76 * Math.abs(u + v), .65 * Math.abs(u - v))
        const height = r * Math.min(1.45 * (1 - rim), top + tilt * u + .23 * v)
        const k = index(x + dx, y + dy)
        h[k] = Math.max(h[k], height)
      }
    }
  }
  const bytes = new Uint8ClampedArray(h.length * 4)
  for (let i = 0; i < h.length; i++) {
    const x = i % size, y = i >> 8
    let shade = 0
    // March toward the dawn sun (-X, downhill) in texel units.
    for (let d = 1; d <= 13; d++) {
      const cover = h[index(x - d, y + Math.round(sunDir.z / sunDir.x * d))] - h[i] + sunDir.y / sunDir.x * d
      shade = Math.max(shade, cover / (1 + .22 * d))
    }
    bytes[4 * i] = 127.5 + 53 * (h[index(x - 1, y)] - h[index(x + 1, y)])
    bytes[4 * i + 1] = 127.5 + 53 * (h[index(x, y - 1)] - h[index(x, y + 1)])
    bytes[4 * i + 2] = 182 * shade
    bytes[4 * i + 3] = 37 * h[i]
  }
  return reliefTexture(bytes, size)
}

function reliefTexture(bytes: Uint8ClampedArray, size: number) {
  const map = new T.DataTexture(new Uint8Array(bytes.buffer), size, size)
  map.wrapS = map.wrapT = T.RepeatWrapping
  map.minFilter = T.LinearMipmapLinearFilter
  map.magFilter = T.LinearFilter
  map.generateMipmaps = map.needsUpdate = true
  return map
}

// Four independent bands, mipmapped for oblique views across the slope.
export function grains() {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  let seed = 461
  for (let i = 0; i < data.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    data[i] = seed >>> 24
  }
  const texture = new T.DataTexture(data, size, size)
  texture.wrapS = texture.wrapT = T.RepeatWrapping
  texture.anisotropy = 4
  texture.generateMipmaps = true
  texture.minFilter = T.LinearMipmapLinearFilter
  texture.magFilter = T.LinearFilter
  texture.needsUpdate = true
  const relief = snowRelief()
  const shards = cutRelief()
  texture.addEventListener('dispose', () => {
    relief.dispose()
    shards.dispose()
  })
  return Object.assign(texture, { relief, shards })
}

// The flat cut class distinguishes the pipe cap from kicker debris.
// Both use the same fractured snow shading and the same piste draw.
export const pipeCapClass = -1
export const pipeShoulderClass = -2
export const groomGLSL = /* glsl */ `
  varying vec4 pisteGroom, pisteCut, pisteBed;
  uniform sampler2D snowRelief, snowShards;
  uniform sampler2D snowGrain;
  varying vec4 bankFlux;

  // Project the gradient of the across-piste coordinate onto the actual
  // triangle. The same profile follows the bends, kicker and pipe arc.
  vec3 crossSlope(vec3 n, vec3 p, float u) {
    vec3 x=dFdx(p), y=dFdy(p);
    vec3 grad=cross(y,n)*dFdx(u)+cross(n,x)*dFdy(u);
    // Derivatives can overflow or vanish across a triangle edge. Return
    // zero there, and the caller falls back to the bed tangent.
    float g=dot(grad,grad);
    return g>1.e-18 && g<1.e30 ? grad*inversesqrt(g) : vec3(0.);
  }

  // Share the crystal's colour with shadeSnow without changing the terrain
  // interface. Tracks and other snow materials have no crystal layer.
  #define SNOW_FACETS
  vec3 facetTint=vec3(1.);
  float groomBeam=1.;

  float facet(vec2 grid, vec2 dx, vec2 dy, vec3 halfVector, float path, float weight, float footprint) {
    if(weight<=0. || footprint>=.47) return 0.;
    vec4 seed=texelFetch(snowGrain,ivec2(floor(grid)) & 255,0);
    float azimuth=6.2831853*seed.z;
    vec2 plane=vec2(cos(azimuth),sin(azimuth))*sqrt(1.-seed.w*seed.w);
    float alignment=dot(halfVector,vec3(plane.x,seed.w,plane.y));
    // Limit the number of visible flashes when many sites project
    // onto a small area of the image.
    float det=dx.x*dy.y-dx.y*dy.x;
    float grazing=smoothstep(2.25,6.,footprint*footprint/max(.00001,abs(det)));
    float cone=(.18+.14*path+grazing*(.06+.4*path))*min(1.,.014/max(.001,abs(det)));
    float flash=smoothstep(1.-cone,1.-.28*cone,alignment);
    if(flash<=0.) return 0.;

    // Map a world site back to pixel offsets. A grazing view stretches
    // the reflected highlight across the slope, up to twice its width.
    vec2 delta=fract(grid)-.5-(seed.xy-.5)*.57;
    vec2 q=vec2(delta.x*dy.y-delta.y*dy.x,delta.y*dx.x-delta.x*dx.y);
    q*=inversesqrt(max(1.e-12,det*det));
    // Most crystals are pinpoints. A few are larger and much brighter.
    float big=seed.y*seed.y*seed.y;
    float width=.47+.58*big+.1*grazing*path;
    q/=width;
    q.x*=1.-.53*grazing;
    float r2=dot(q,q);
    float core=exp2(-1.45*r2);
    // Offset the shaded face to avoid a circular outline. Its wider
    // footprint offsets the bright core after film compression.
    vec2 leeSide=q-vec2(1.45,1.);
    float lee=exp2(-.064*dot(leeSide,leeSide));
    // Keep the sparse sites in the reflection corridor active across
    // the scale transition, especially on the receding slope.
    float corridor=grazing*path;
    float fade=weight*mix(weight,1.,corridor)*flash*(1.-smoothstep(.14,.47,footprint));
    // Allow a little dispersion at the edge of a minority of flashes.
    float hue=fract(31.*seed.x+19.*seed.y);
    vec3 tint=hue<.13 ? vec3(.60,.92,1.65) : hue<.23 ? vec3(1.52,1.,.54)
              : hue<.26 ? vec3(1.5,.72,1.07) : vec3(1.);
    facetTint=mix(facetTint,tint,smoothstep(.002,.03,core*fade));
    return fade*((1.9+3.0*big)*core-.045*lee);
  }

  float glitter(vec2 p, vec2 dx, vec2 dy, vec3 halfVector, float dist, float path) {
    if(dist>=42.) return 0.;
    // Use the projected footprint as well as distance. A low camera
    // sees many more cells in one pixel than a steep chase view.
    // Reuse the pixel footprint in both frequency bands.
    float span=sqrt(max(dot(dx,dx),dot(dy,dy)));
    float nearSites=1.-smoothstep(.004,.008,span);
    float farSites=smoothstep(.012,.022,span);
    float distant=smoothstep(.032,.06,span);
    // Four bands, in sites per metre. Only two neighbours ever overlap.
    // Promote the brightest unresolved groups to sparse distant glints.
    float rate=nearSites>0. ? 43. : 7.;
    float weight=nearSites+farSites-distant;
    float result=facet(p*rate,dx*rate,dy*rate,halfVector,path,weight,span*rate);
    rate=distant>0. ? .65 : 20.;
    weight=1.-nearSites-farSites+.58*distant;
    result+=facet(p*rate,dx*rate,dy*rate,halfVector,path,weight,span*rate);
    return result*(1.-smoothstep(26.,42.,dist));
  }

  // Callers outside the piste shader pass no derivatives. They have no early
  // exits before this call, so the screen derivatives are defined there.
  float glitter(vec2 p, vec3 halfVector, float dist, float path) {
    return glitter(p,dFdx(p),dFdy(p),halfVector,dist,path);
  }

  // Only the piste and kicker walls carry cut and bed attributes. The other
  // snow meshes have zero cut and bed height, so never enter these branches.
  #ifdef PISTE_ATTRIBUTES
  // Return the two slopes, change in brightness and packed area of a
  // ski pair. Differentiate the continuous path before wrapping to the next
  // pair. Widen the groove by the projected pixel and conserve its area.
  vec4 oldPair(float path, float turn, float interval, float spacing, float fan,
               vec2 dx, vec2 dy) {
    // Reject the space between tracks before computing their pixel
    // footprints. The full filter cuts off at a 22 cm pixel and four
    // standard widths, including the fan on a braking turn.
    float lateral=(fract(path/interval+.5)-.5)*interval;
    float bound=.5*spacing+.54+2.6*fan;
    if(lateral*lateral>bound*bound*(1.+turn*turn)) return vec4(0.);
    vec2 normal=normalize(vec2(1.,-turn));
    float pixel2=dot(dx,normal)*dot(dx,normal)+dot(dy,normal)*dot(dy,normal);
    float offset=lateral*normal.x;
    float d=abs(offset)-.5*spacing;
    float width=.048+fan;
    float span2=width*width+.32*pixel2;
    // At four widths both the groove and the rim are below 1e-6.
    if(d*d>16.*span2 || pixel2>=.0484) return vec4(0.);
    float pixel=sqrt(pixel2);
    float filtered=sqrt(span2);
    float u=d/filtered;
    float floorMask=exp(-u*u);
    float rim=exp(-3.4*(abs(u)-1.42)*(abs(u)-1.42));
    float cover=width/filtered*(1.-smoothstep(.065,.22,pixel));
    float gradient=clamp(offset/filtered,-1.,1.)*u*(.105*rim-.24*floorMask)*width/filtered;
    // The bank facing away from the sun shades only the near edge of
    // the compacted floor. Spread that narrow line over the pixel too.
    float edge=sign(offset)*d+.036;
    float span=sqrt(.00032+.32*pixel2);
    float shadow=.018/span*exp(-edge*edge/(span*span));
    return cover*vec4(normal*gradient,.082*rim+.061*floorMask-.45*shadow,floorMask+.26*rim);
  }

  vec4 oldTracks(vec2 bed, vec2 dx, vec2 dy, vec4 drift, float approach) {
    // At the apex, turn radius is 1 / (amplitude * frequency squared).
    // Vary the radii (10, 15 and 22 m) and phase independently.
    vec3 rate=vec3(.177,.132,.152);
    vec3 phase=bed.y*rate+vec3(.58,5.07,4.52);
    vec3 arc=vec3(3.12,3.81,1.96)*sin(phase);
    vec3 turn=vec3(3.12,3.81,1.96)*rate*cos(phase);
    float fan=.112*smoothstep(.72,1.,abs(arc.x)/3.12)*smoothstep(-.22,.28,drift.y);
    vec4 wear=oldPair(bed.x-arc.x,turn.x,5.96,.33,fan,dx,dy)*(.8+.38*drift.z);
    wear+=oldPair(bed.x-arc.y+.42,turn.y,7.27,.26,0.,dx,dy)*(.69+.53*drift.y);
    wear+=oldPair(bed.x-arc.z-.47,turn.z,8.63,.37,.008,dx,dy)*(.67+.57*drift.w);
    // A longer traverse cuts across several groomer passes. Fan the
    // outside edge where the skier brakes at the end of the turn.
    float traverse=.084*bed.y+.7;
    wear+=oldPair(bed.x-7.3*sin(traverse)+1.3,.6132*cos(traverse),15.7,.31,
                  .065*smoothstep(.78,1.,abs(sin(traverse))),dx,dy)*(.92+.6*drift.x);
    // Riders straighten their skis as they line up for a box or rail.
    if(approach>0.) {
      float angle=.16*bed.y;
      wear+=approach*oldPair(bed.x-.7*sin(angle),.112*cos(angle),1.64,.28,0.,dx,dy);
    }
    return wear;
  }

  // The bed is the unrolled pipe. Each pair traverses the floor and
  // turns up both walls, occasionally crossing a lip. The wrap falls
  // outside the decks, so each line belongs to just one rider.
  vec4 pipeTracks(vec2 bed, vec2 dx, vec2 dy, vec4 drift) {
    vec3 rate=vec3(.103,.116,.085);
    vec3 angle=rate*bed.y+vec3(2.49,1.63,2.69);
    vec3 reach=vec3(11.6,10.2,11.1);
    vec3 path=bed.x-reach*sin(angle);
    vec3 turn=reach*rate*cos(angle);
    vec4 wear=oldPair(path.x,turn.x,64.,.32,.008,dx,dy)*(.89+.6*drift.x);
    wear+=oldPair(path.y,turn.y,64.,.27,0.,dx,dy)*(.70+.56*drift.y);
    wear+=oldPair(path.z,turn.z,64.,.36,.018,dx,dy)*(.82+.55*drift.w);
    return wear;
  }

  #endif

  // Blur a narrow cut over the pixel footprint while preserving its area.
  float bladeLine(float offset, float width, float pixel) {
    float span=sqrt(width*width+.32*pixel*pixel);
    return width/span*exp(-offset*offset/(span*span));
  }

  // Both walls drain into the same turn. The two ruts converge on
  // the left of the floor, crossing a wider arc left by the groomer.
  // Return the slopes and direct light. A hollow still sees the sky.
  vec3 pipeRunout(vec2 q, vec2 dx, vec2 dy, vec4 drift, vec4 clumps) {
    vec2 angle=q.y*vec2(.221,.155)+vec2(1.45,2.25);
    vec2 path=vec2(-5.4,-1.3)+vec2(2.8,5.6)*sin(angle);
    vec2 rate=vec2(.6188,.868)*cos(angle);
    vec2 turn=q-vec2(-1.,-3.);
    float radius=length(turn);
    vec2 radial=turn/max(.1,radius);
    vec3 offset=vec3(q.x-path,radius-9.4);
    offset+=.49*drift.xyw+.075*clumps.yxx;
    vec3 u=offset*vec3(1.77,1.52,1.45);
    vec3 worn=vec3(.85,.97,smoothstep(-5.,1.,turn.y))*(.72+.91*drift.yzx+.15*clumps.zyx);
    vec3 floorMask=exp(-u*u)*worn;
    vec3 shoulder=abs(u)-1.44;
    vec3 ridge=exp(-3.*shoulder*shoulder)*worn;
    vec3 grad=.49*sign(u)*shoulder*ridge-.64*u*floorMask;
    vec2 slope=vec2(grad.x+grad.y,-dot(grad.xy,rate))+radial*grad.z;

    // Uneven piles of cut snow spread out from the ends of the walls.
    float bank=abs(q.x+.22*q.y)-8.-1.4*drift.z;
    float pile=exp(-.19*bank*bank-.006*q.y*q.y);
    vec2 scale=vec2(.084,.071);
    vec4 caps=textureGrad(snowRelief,(q+1.1*drift.xy)*scale,dx*scale,dy*scale)-.5;
    // The outside teeth of the returning blade describe concentric arcs.
    // Filter across the turn, where the downhill footprint can be large.
    float swath=worn.z*(1.-smoothstep(.86,1.93,abs(offset.z)));
    float span=length(vec2(dot(radial,dx),dot(radial,dy)));
    float comb=swath*(1.-smoothstep(.012,.034,span))*sin(98.*radius);
    slope+=radial*(.20*comb);
    float lip=dot(ridge,vec3(1.));
    float soft=.48+.59*lip+1.16*pile;
    slope+=soft*caps.xy+.16*clumps.xy;
    float lee=dot(floorMask,vec3(1.))-.35*lip+.95*soft*caps.x+.86*(slope.x-slope.y);
    float beam=1.+.53*lip-smoothstep(.18,.94,lee)+.17*comb*(radial.x+radial.y);
    return vec3(slope,beam);
  }

  void groomSnow(vec3 p, vec3 v, float dist, inout vec3 n, inout vec3 pigment,
                 inout float rough, out float sparkle, out vec3 bedNormal, out float comb) {
    #ifdef WIND_DRIFT
    // The baked crests already carry the large rolls in their normals.
    // They stay clear of the groomed bed, so only shade the wind crust,
    // loose grains and sheltered roots. Keep crystals at the same sites.
    {
      vec2 uv=vec2(pisteGroom.x,p.z);
      vec2 wind=mat2(.95,.315,-.315,.95)*vec2(p.x,-p.z);
      vec4 field=texture2D(snowGrain,uv*vec2(.0028,.00063))-.5;
      vec4 caps=texture2D(snowRelief,(wind+.54*field.xy)*vec2(.139,.043))-.5;
      vec4 flecks=texture2D(snowGrain,uv*.45)-.5;
      float fade=1.-smoothstep(70.,145.,dist);
      float crust=smoothstep(-.21,.28,field.b+.38*caps.a);
      vec2 slope=caps.xy*vec2(.71-.29*crust,.31)*mat2(.95,.315,-.315,.95);
      vec3 tile=vec3(slope.x,0.,-slope.y)*fade+.13*vec3(flecks.x,0.,-flecks.y);
      bedNormal=n;
      n=normalize(n+tile-n*dot(n,tile));
      pigment*=(1.+.054*field.g+.2*flecks.b+fade*(.18*caps.b+.05*caps.a))
               *(1.-.52*pisteGroom.w);
      rough=.82+fade*(.067-.33*crust);
      comb=0.;
      float path=smoothstep(.82,.99,dot(-v.xz,normalize(alpineSun.xz))/max(.01,length(v.xz)));
      sparkle=glitter(uv,normalize(v+alpineSun),dist,path);
    }
    #else
    // Instanced rock drifts provide their own normals and no bed attribute.
    if(pisteBed.y>0.) n=normalize(pisteBed.xyz);
    vec3 worldDx=dFdx(p), worldDy=dFdy(p);
    // A helper fragment just beyond the pipe deck can extrapolate the cut
    // tag into the kicker range and return early. Take the groom derivatives
    // while the whole quad is active. A NaN pitch spoils both relief and light.
    vec2 coord=vec2(pisteGroom.x,p.z);
    vec4 drift=texture2D(snowGrain,coord*vec2(.0028,.00063))-.5;
    vec4 clumps=texture2D(snowGrain,coord*vec2(.053,.034))-.5;
    vec4 grit=texture2D(snowGrain,coord*.45)-.5;
    vec2 coordDx=dFdx(coord), coordDy=dFdy(coord);
    vec4 windField=texture2D(snowGrain,coord*vec2(.00085,.00031))-.5;
    float u=pisteGroom.x+.089*sin(.11*p.z)+.012*sin(.69*p.z+.2*p.x)
            +.006*drift.z+.0017*clumps.x;
    // Bend the whole blade path before taking derivatives. The outer
    // passes curl inwards at the ends of each shoulder. Adjacent passes
    // steer independently, but the tooth coordinate stays continuous.
    // Longer overlapping passes fit on open snow. In the narrow
    // chute the whole piste gets skied out from one margin to the other.
    float openRun=smoothstep(10.,18.,abs(coord.x)-pisteGroom.y);
    float piste=openRun*step(.001,pisteBed.y)*(1.-smoothstep(.0,.6,abs(pisteCut.w)));
    piste*=1.-smoothstep(-1.6,0.,pisteGroom.y);
    float shoulder=smoothstep(4.,14.,abs(coord.x));
    float bend=sin(.088*p.z+.41*coord.x);
    float turn=smoothstep(.61,1.,sin(.065*p.z+sign(coord.x)*1.9));
    u+=piste*((.085+.09*shoulder)*bend+.62*sin(.046*p.z)+sign(coord.x)*shoulder*1.35*turn);
    vec3 across=crossSlope(n,p,u);
    float cycles=u/.040;
    float phase=6.2831853*cycles;
    float bandwidth=length(vec2(dFdx(cycles),dFdy(cycles)));
    float pitch=fwidth(u);

    #ifdef KICKER_CUTS
    // The bank and its larger fragments share the piste draw. Use the
    // actual fracture planes, easing only the corners of the loose pieces.
    bool packedCut=cutClass < -5.5 && cutClass > -6.5;
    bool bladeFace=packedCut && pisteCut.w < -1.5;
    if (cutClass == ${pipeCapClass.toFixed(1)} || cutClass < -7. || (packedCut && !bladeFace)) {
      bool block=cutClass < -8.5 || pisteCut.w < -.5;
      vec3 plane=normalize(cross(worldDx,worldDy));
      vec2 uv=vec2(p.z,p.x-sign(pisteGroom.x)*p.y);
      vec4 chips=texture2D(snowShards,uv*.46);
      vec4 grain=texture2D(snowRelief,uv*2.5);
      // Keep the top fracture flat and blend into the softer buried end.
      n=normalize(mix(plane,n,block ? .31-.23*n.y : .48));
      bedNormal=n;
      vec2 slope=(chips.xy-.5)*(block ? .35 : .93)+.39*(grain.xy-.5);
      n=normalize(n+vec3(slope.x,0.,slope.y));
      pigment*=.96+.12*chips.a-.20*chips.b+.12*(grain.z-.5);
      rough=.85;
      comb=0.;
      sparkle=glitter(uv,dFdx(uv),dFdy(uv),normalize(v+alpineSun),dist,0.);
      return;
    }
    if (bladeFace || (pisteCut.z > 4.49 && pisteCut.z < 6.6 && pisteCut.x > .125 && pisteCut.x < .625)) {
      vec3 plane=normalize(cross(worldDx,worldDy));
      if (bladeFace || plane.y < .68) {
        n=plane;
        // Project into the blade plane so the grain keeps its scale even
        // on the steepest face. The finest layer resolves 640 texels per metre.
        vec2 uv=vec2(p.z,p.y);
        vec4 chunks=texture2D(snowShards,uv*vec2(.031,.123));
        vec4 pits=texture2D(snowShards,uv*.54+chunks.xy*.011);
        vec4 grit=texture2D(snowGrain,uv*.048)-.5;
        // Broad, compressed layers under parallel blade scratches. Filter
        // by the projected height before the strokes become subpixel.
        float pass=p.y+.039*grit.r+.022*chunks.x+.006*pits.g;
        float pixel=abs(worldDx.y)+abs(worldDy.y);
        float seam=sin(12.7*pass+.6*chunks.g);
        float blade=sin(pass*48.)*(1.-smoothstep(.026,.068,pixel));
        float layer=smoothstep(.53,1.,seam)*(1.-smoothstep(.09,.23,pixel));
        float spall=smoothstep(.34,.66,chunks.a+.12*pits.b);
        float pit=smoothstep(.29,.57,pits.a+.11*chunks.b);
        float depth=(pisteCut.x-.125)*abs(n.x)/max(n.y,.04);
        float rim=smoothstep(.08,.54,dot(n,alpineSun))*(1.-smoothstep(.0,.094,depth+.055*grit.g+.024*chunks.y));
        // On the packed face the lower blade meets loose snow well
        // above the ground. Only the exposed original cut has a foot seam.
        float toe=packedCut ? 0. : 1.-smoothstep(.0,.23,(.625-pisteCut.x)*abs(n.x)/max(n.y,.04));
        vec2 slope=(.39-.96*spall)*(chunks.xy-.5)+(.24-.62*pit)*(pits.xy-.5);
        bedNormal=n;
        n=normalize(n+vec3(0.,slope.y+.088*blade+.13*layer,slope.x));
        pigment*=vec3(.74,.81,.90)*(1.07-.13*spall-.14*pit-.21*chunks.b-.10*pits.b
                 +.061*blade+.086*grit.g-.24*toe-.135*layer+.18*rim);
        rough=.84;
        comb=0.;
        // Only the direct-light term sees the crest. shadeSnow applies
        // shadow visibility to it, including shadows from the trees.
        sparkle=glitter(uv,dFdx(uv),dFdy(uv),normalize(v+alpineSun),dist,0.)+.046*rim;
        return;
      }
    }
    // The rounded runout lies beyond the chipped cap. Keep the form
    // of the rolled shoulder under a thin layer of loose grains.
    if(cutClass == ${pipeShoulderClass.toFixed(1)}) {
      bedNormal=n;
      vec3 slope=vec3(.14*clumps.x,.09*grit.y,.12*clumps.z);
      vec3 bank=n+slope;
      n=bank*inversesqrt(max(1.e-8,dot(bank,bank)));
      pigment*=.89+.24*n.y+.17*drift.g+.12*clumps.z+.15*grit.x;
      rough=.79;
      comb=0.;
      sparkle=0.;
      return;
    }
    #endif
    float edge=pisteGroom.y+drift.x*1.18+clumps.y*.21;
    float groom=1.-smoothstep(-.28,.46,edge);
    float wall=smoothstep(.08,.95,pisteGroom.z);
    // The level pipe deck meets a groomed apron, not a powder bank.
    float bankEdge=edge+.24+.69*drift.g+.18*clumps.w;
    float load=smoothstep(-.31,.32,drift.z+.36*clumps.z);
    float berm=exp(-bankEdge*bankEdge*(bankEdge<0.?1.86:1.23))*load*(1.-smoothstep(.0,.6,-pisteCut.w));
    // On steep banks the projected groomer axis can flip across a
    // triangle edge. Align wind relief to the continuous bed instead.
    // A face that looks straight down the fall line has no horizontal
    // tangent of its own. normalize(0) is not a number on some drivers.
    float bankLength=dot(n.xy,n.xy);
    vec3 bankAcross=bankLength>1.e-12 ? vec3(n.y,-n.x,0.)*inversesqrt(bankLength) : vec3(1.,0.,0.);
    // At a cut face the projected gradient can vanish. Use the bed tangent there.
    across=mix(bankAcross,across,groom);
    across=dot(across,across)>0. ? normalize(across) : bankAcross;
    vec3 along=cross(n,across);

    // Differentiate a 40 mm periodic height profile with a narrower trough.
    // Attenuate each harmonic separately before its Nyquist limit.
    // Continue the pitch up the wall using the arc length attribute.
    // Looking along the wall, a tooth can project to dozens of pixels
    // even at grazing incidence. Mask the hidden troughs before shading.
    float visible=1.-wall*(1.-smoothstep(.08,.42,dot(n,v))*smoothstep(.025,.093,bandwidth));
    float fundamental=visible*(1.-smoothstep(.19,.43,bandwidth));
    float overtone=visible*(1.-smoothstep(.09,.205,bandwidth));
    // Both harmonics and the cavity vanish outside the resolved footprint.
    float profile=0.,trough=.5;
    if(fundamental>0.) {
      float c=cos(phase);
      profile=sin(phase)*(fundamental-.62*c*overtone);
      trough-=.5*c;
    }
    float churn=smoothstep(.16,.49,drift.b+.41*clumps.z);
    float ridge=.154*profile*(1.+drift.r*.19+clumps.w*.29)*(1.-.34*wall-.43*churn);
    // The blade spills a few centimetres of loose snow into the join.
    // Keep the windward face and its narrow lee shadow on opposite sides.
    float lane=(u+.33)/4.86;
    float joinDistance=(fract(lane)-.5)*4.86;
    float seam=bladeLine(joinDistance,.098,pitch)*(1.-smoothstep(.12,.46,pitch));
    float crest=seam*clamp(joinDistance*14.,-1.,1.);
    // Wind and ski traffic gradually knock down the exposed lip.
    float lipLoad=smoothstep(-.36,.24,drift.x+.45*clumps.y);
    // Spilled snow breaks the even blade edge into small, ragged piles.
    ridge=ridge*(1.-.66*seam)+crest*(.074+piste*(.18+.32*lipLoad+.42*clumps.z));

    // In the tangent frame the second axis points downhill (-world Z).
    vec2 bed=vec2(coord.x,-coord.y);
    vec2 dx=vec2(coordDx.x,-coordDx.y), dy=vec2(coordDy.x,-coordDy.y);
    vec2 footprint=abs(dx)+abs(dy);
    vec2 slope=vec2(ridge,.018*drift.y);
    float shelter=pisteGroom.w;
    float driftToe=4.*shelter*(1.-shelter);
    float relief=1.;
    float finish=0.;
    float compression=0.;
    // A firmer strip between tiller passes reflects a narrower band of
    // sky. Wind smooths broad patches. Braking scores longer, thinner
    // strips down steep sections, spilling crumbs along their margins.
    float polish=smoothstep(.08,.39,windField.y+.28*drift.z);
    float brake=smoothstep(.292,.39,-n.z)*smoothstep(.065,.32,drift.g+.21*clumps.x);
    float worn=piste*max(polish,brake);
    float spill=4.*worn*(1.-worn);
    slope.x*=1.-.15*worn;
    slope+=.14*spill*clumps.xy;
    float nearGrain=1.-smoothstep(3.,6.5,dist);
    float cut=pisteCut.w;
    float shaped=abs(cut)*(1.-smoothstep(60.,110.,dist));
    // The cut attribute extends to the end of the landing and right
    // across the valley. Limit the extra relief to the blade's reach.
    if(cut>0. && (pisteCut.x>8. || pisteCut.y>23.)) shaped=0.;
    // The arc attribute ends at 1360 m, before the wall flattens.
    // Keep the exit in world metres as the main piste bends away.
    vec2 exitBed=vec2(p.x-36.,bed.y-1406.);
    float exitWear=0.;
    float shoulderCut=0.;
    if(abs(exitBed.y+26.)<26. && abs(exitBed.x)<13.) {
      shoulderCut=smoothstep(1354.,1361.,bed.y)*(1.-smoothstep(1389.,1400.,bed.y))
                  *(1.-smoothstep(11.,13.,abs(exitBed.x)))*(1.-smoothstep(60.,110.,dist));
    }
    if(abs(exitBed.y-2.)<36. && abs(exitBed.x)<16. && dist<68.) {
      exitWear=(1.-smoothstep(9.5,16.,abs(exitBed.x)))*(1.-smoothstep(18.,36.,abs(exitBed.y-2.)))
               *(1.-smoothstep(38.,68.,dist));
    }
    float powder=max(1.-groom,max(berm,driftToe))*(1.-smoothstep(70.,145.,dist))*(1.-max(exitWear,shoulderCut));
    if(powder>.001 || shaped>.001) {
      vec4 shards=vec4(.5,.5,0.,0.);
      if(berm>.001 || (cut>0. && shaped>.001)) {
        // Stretch along the blade travel, and bend the repeat with the wind field.
        vec2 scale=vec2(.29,.195);
        shards=textureGrad(snowShards,(bed+.56*drift.xy)*scale,dx*scale,dy*scale);
      }
      if(powder>.001) {
        vec4 chunks=textureGrad(snowRelief,bed*.41,dx*.41,dy*.41)-.5;
        // On steep faces large overlapping caps read as facets. Stretch
        // the deposits along the grade and let finer snow break them up.
        float steep=1.-smoothstep(.58,.97,n.y);
        float fresh=(1.-groom)*(1.-smoothstep(70.,145.,dist));
        // The narrow strip between the level pipe deck and the main
        // run is sheltered. Fade the crests before the deck UV seam.
        float apron=smoothstep(998.,1050.,bed.y)*(1.-smoothstep(1360.,1412.,bed.y))
                   *(1.-smoothstep(13.,22.,abs(p.x-36.)));
        float natural=fresh*(1.-apron);
        // At chase distance one broad roll spans several metres. Bend
        // the crests slowly, then compress the lee face of each cap.
        mat2 wind=mat2(.95,.315,-.315,.95);
        vec2 swell=vec2(.029,.014);
        vec2 blown=wind*vec2(p.x,-p.z);
        vec2 wx=wind*vec2(worldDx.x,-worldDx.z);
        vec2 wy=wind*vec2(worldDy.x,-worldDy.z);
        vec4 rolls=textureGrad(snowRelief,(blown+2.7*windField.xy)*swell,
                               wx*swell,wy*swell)-.5;
        // Mip filter smaller wind ridges across their narrow axis.
        // Soften the exposed snow between crests on polished patches.
        vec2 scale=vec2(.139,.043);
        vec4 ridges=textureGrad(snowRelief,(blown+.54*drift.xy)*scale,
                                wx*scale*1.4,wy*scale*1.4)-.5;
        float crust=smoothstep(-.21,.28,drift.b+.54*rolls.a+.38*windField.x);
        vec2 swellSlope=rolls.xy*vec2(.96+.73*max(0.,rolls.x),.59);
        vec2 fine=ridges.xy*vec2(.71-.29*crust,.31);
        vec2 dunes=(swellSlope+fine)*wind+.14*chunks.xy;
        dunes*=(1.-.21*steep)*(1.-.76*apron);
        slope=mix(slope,dunes,fresh);
        finish+=natural*(.067-.33*crust);
        float lee=smoothstep(.085,.42,dunes.x-dunes.y);
        relief+=natural*(.23*rolls.b+.12*rolls.a-.38*lee+.18*ridges.b+.051*ridges.a);

        // A low roll continues between the larger baked piles, breaking
        // into thrown clods on the outside of the last tiller pass.
        float returnTurn=1.-smoothstep(0.,12.,abs(bed.y-98.));
        float toe=pisteGroom.y-.69+.72*drift.g+.29*clumps.x-2.1*returnTurn*returnTurn;
        float roll=natural*exp(-1.75*toe*toe)*(.88+.69*drift.w);
        float blade=berm*(1.-smoothstep(55.,100.,dist));
        float bank=max(blade,roll);
        slope.x+=sign(coord.x)*(blade*bankEdge*(.54+.38*drift.w)+roll*toe*1.51);
        slope+=bank*(1.46*(shards.xy-.5)+.41*clumps.xy+1.21*chunks.xy);
        relief+=bank*(.43*shards.a-.42*shards.b+.39*chunks.b-.09);
        // Snow knocked off boughs punches hollows surrounded by chunks.
        float bomb=natural*driftToe*smoothstep(-.17,.24,chunks.a);
        slope+=driftToe*(1.32*chunks.xy+.26*clumps.xy)-bomb*2.8*chunks.xy;
        relief+=driftToe*(.37*chunks.b+.22*chunks.a)-.56*bomb;

        // Two wind-filled traverses in clearings. Across the ski pair
        // each trough changes sign at its floor, then rolls up a rim.
        float s=bed.y;
        float side=sign(coord.x);
        float clearing=side>0. ? min(min(abs(s-53.)-17.,abs(s-201.)-40.),abs(s-1681.)-23.)
                              : min(min(abs(s-1287.)-45.,abs(s-1403.)-29.),abs(s-978.)-32.);
        if(clearing<7. && natural>0.) {
          vec2 phase=s*vec2(.179,.145)+vec2(1.3,4.1);
          vec2 turn=sin(phase);
          vec2 arc=pisteGroom.y-vec2(6.6,9.8)-vec2(3.05,2.74)*turn;
          vec2 groove=abs(arc)-vec2(.17,.19);
          float filterWidth=footprint.x+.56*footprint.y;
          float trail=natural*(1.-smoothstep(0.,7.,clearing))*(1.-smoothstep(.12,.53,filterWidth));
          vec2 wear=trail*vec2(.94+.47*drift.g,.68+.42*drift.z)*exp(-48.*groove*groove);
          vec2 cutSlope=wear*sign(arc)*groove*7.9;
          slope-=vec2(side*dot(cutSlope,vec2(1.)),-dot(cutSlope,cos(phase)*vec2(.546,.397)));
          relief-=.48*dot(wear,vec2(1.));
        }
        // Boot prints lead to the start cabin and both lift towers.
        // A narrower, shorter stride crosses the glade above the chute.
        if((s<24. || abs(s-397.)<15. || abs(s-70.)<10.) && natural>0.) {
          bool paw=abs(s-70.)<10.;
          vec2 target=paw ? vec2(-28.,70.) : s<24. ? vec2(26.,21.)
                            : side<0. ? vec2(-31.,388.25) : vec2(41.,406.25);
          vec2 path=vec2((p.x-target.x)*side,s-target.y);
          float stepSize=paw ? .39 : .64;
          float stepIndex=floor(path.y/stepSize+.5);
          float stride=stepIndex*stepSize;
          vec2 foot=vec2(path.x-(paw ? .69*sin(.56*stride) : .76*stride)
                         -(mod(stepIndex,2.)-.5)*(paw ? .09 : .24),path.y-stride);
          vec2 radius=paw ? vec2(.068,.084) : vec2(.107,.206);
          foot.x-=paw ? 0. : .49*foot.y;
          foot/=radius;
          float mark=natural*(1.-smoothstep(.05,.22,length(footprint)))
                     *(1.-smoothstep(6.,9.,abs(path.y)))*(paw ? 1. : step(path.y,-.5))
                     *(1.-smoothstep(.4,1.32,dot(foot,foot)));
          slope-=vec2(side,1.)*foot*.7*mark;
          relief-=.48*mark;
        }
      }
      #ifdef PISTE_ATTRIBUTES
      if(shaped>.001 && cut>0.) {
        float side=pisteCut.x;
        float bankWidth=abs(pisteCut.z);
        float softBank=smoothstep(4.92,6.6,bankWidth);
        float foot=side-mix(.625,bankWidth,softBank);
        float lip=pisteCut.y;
        float ramp=shaped*(1.-smoothstep(-.12,.12,side));
        float strength=shaped*smoothstep(-12.,-1.,lip);
        float brokenEdge=side+.039*clumps.x+.054*drift.y;
        float cutEdge=strength*(1.-smoothstep(2.,18.,lip));
        float flank=softBank*cutEdge*smoothstep(-.07,.13+footprint.x,brokenEdge)
                    *(1.-smoothstep(-.86,.06,foot));
        float takeoff=ramp*(1.-smoothstep(-.09,.04,lip));
        float burnish=0., score=0.;
        if(takeoff>.001) {
          // Subtract the local run-in to recover a constant station per
          // jump. Smooth hash channels avoid quantising a varying at the lip.
          vec4 key=sin((bed.y-lip)*vec4(.0317,.0719,.0191,.0471));
          float bias=1.41*key.x;
          vec3 lanes=vec3(smoothstep(-.72,.26,key.y),1.,smoothstep(-.28,.76,key.w));
          vec3 centre=bias+vec3(-1.83-.54*key.z,.24*key.w,1.74+.48*key.y);
          // Each approach bends into a shallow polished channel. Use
          // the local tangent to filter both the dish and the ski edges.
          vec3 bend=vec3(.069,-.045,-.076)*key.w+.063*key.y;
          vec3 curve=vec3(-.013,.009,.015)*key.z;
          vec3 heading=bend+curve*lip;
          vec3 line=bed.x-centre-(bend+.5*curve*lip)*lip+.087*drift.x;
          vec3 pixel=abs(dx.x-heading*dx.y)+abs(dy.x-heading*dy.y);
          vec3 width=vec3(.244,.286,.233)+.047*key.yzw;
          vec3 span=inversesqrt(width*width+.32*pixel*pixel);
          vec3 dish=line*span;
          vec3 laneMask=lanes*exp(-dish*dish)*width*span;
          burnish=takeoff*min(1.,dot(laneMask,vec3(.84,1.,.79)));
          // A widening speed check ends in a sideways fan of snow.
          float skid=lip+5.4+2.1*key.y+1.05*line.y*key.x+.32*drift.g;
          float scrub=takeoff*exp(-.72*skid*skid-.36*line.y*line.y);
          float crush=min(.99,takeoff*(.86+.025*key.z)+.12*burnish+.055*scrub);
          compression=.78*crush;
          slope*=1.-crush;
          profile*=1.-crush;
          fundamental*=1.-crush;
          visible*=1.-crush;
          float bank=takeoff*dot(laneMask,dish);
          float crumbs=takeoff*dot(laneMask,1.-laneMask)*smoothstep(.01,.32,clumps.y+.6*drift.g);
          slope.x-=.33*bank;
          slope+=crumbs*.84*(shards.xy-.5)+scrub*(.22*clumps.xy+vec2(.06*key.x,.14*skid));
          finish-=.18*burnish;
          relief+=burnish*(.49*lookFifth(1.-clamp(dot(v,n),0.,1.))-.118)+.15*bank
                  +crumbs*(.56*shards.a-.74*shards.b)+scrub*(.25*clumps.z-.135);
          // A last steering correction cuts across the softer bands.
          vec3 swing=vec3(.51,.46,.43)*lip+3.*key.yzw;
          vec3 track=line+.26*sin(swing)+.026*lip*key.wxy+.024*drift.g;
          heading-=vec3(.1326,.1196,.1118)*cos(swing)+.026*key.wxy;
          pixel=abs(dx.x-heading*dx.y)+abs(dy.x-heading*dy.y);
          vec3 inv=inversesqrt(.0025+.32*pixel*pixel);
          vec3 offset=(abs(track)-vec3(.13,.142,.123))*inv;
          vec3 groove=exp(-offset*offset)*.05*inv*(1.-smoothstep(.063,.21,pixel));
          score=takeoff*min(1.,dot(groove,vec3(.83,1.,.76))*(.89+.65*drift.z));
          relief-=.19*score;
          slope.x-=.15*takeoff*dot(groove,offset*sign(track));
        }

        // Ragged shovel strokes run through the rolled edge. A hand-cut
        // band follows the chips, with less powder in the ski grooves.
        float margin=smoothstep(-.86,.06,side)*(1.-smoothstep(.12,.31,side));
        float nick=.094*clumps.y+.074*shards.b+.051*drift.x;
        float edgeLip=lip+.16+nick;
        float rake=max(takeoff*smoothstep(-1.18,-.13,lip),margin*cutEdge);
        float stroke=sin(23.*lip+1.6*bed.x+1.4*drift.y)*(1.-smoothstep(.044,.124,footprint.y));
        float loose=rake*(1.-.58*burnish-.35*score)*smoothstep(-.33,.22,drift.g+.52*clumps.b);
        slope+=loose*((shards.xy-.5)*.81+vec2(.22*sign(bed.x),.105*stroke));
        relief+=loose*(.50*shards.a-.58*shards.b+.14*stroke);

        // Let the last few centimetres catch the sun, then roll the
        // highlight into a soft contact shadow on the lee side.
        float bevel=ramp*bladeLine(edgeLip+.17,.108,footprint.y);
        float crest=bladeLine(brokenEdge,.158,footprint.x)*cutEdge;
        vec3 panel=vec3(sign(bed.x)*.71,.72,n.z-.06);
        float lee=step(0.,bed.x)*(1.-softBank)*smoothstep(-.16,.12,brokenEdge)
                 *(1.-smoothstep(.125,.16,side))*cutEdge;
        n=normalize(mix(n,panel,max(.79*flank,.74*lee))+alpineSun*(.49*crest*(1.-lee)+.40*bevel));
        relief-=.17*ramp*bladeLine(edgeLip-.22,.14,footprint.y)+.07*flank;
        // The deck retains both crawler tracks. Their broad ribs and
        // compressed outside seams fade as the knuckle turns downhill.
        if(lip>0. && ramp>.001) {
          float table=ramp*smoothstep(.0,.7,lip)*(1.-smoothstep(.11,.38,-n.z));
          float belt=abs(bed.x)-1.64+.09*drift.x;
          float edge=bladeLine(abs(belt)-.47,.071,footprint.x);
          float tread=(1.-smoothstep(.35,.51,abs(belt)))*(1.-smoothstep(.052,.134,footprint.y));
          float bar=sin(26.*lip+.32*clumps.x);
          float roll=smoothstep(.018,.14,-n.z);
          relief-=table*(.18*edge+tread*(.073+.13*bar)+.19*roll);
          slope.y+=table*tread*.12*bar;
        }

        if(side>-2.3) {
          // Rubble collects in patches at the foot. Vary the spread along
          // the wall and let just the larger fragments reach the flat snow.
          float spread=foot+.62*drift.z+.21*clumps.r;
          relief-=.24*strength*(1.-softBank)*exp(-9.*abs(foot));
          float scatter=smoothstep(-.15,.32,drift.y+.38*clumps.z+.27*drift.g);
          float scree=(1.-softBank)*smoothstep(-.05,.04,foot);
          float pile=strength*exp(-1.16*spread*spread)*max(scatter,.71*scree);
          // A broken fillet catches light along the blade's last pass.
          float chipsAtToe=scree*pile;
          slope+=chipsAtToe*vec2(.34*sign(bed.x),.0);
          relief+=chipsAtToe*(.56*shards.a-.66*shards.b-.06);
          groom*=1.-chipsAtToe;
          float chips=pile*smoothstep(.09,.52,shards.a+.23*pile);
          slope=mix(slope,.21*clumps.xy,flank);
          slope+=(shards.xy-.5)*(.40*flank+1.33*chips+.85*chipsAtToe);
          relief+=(.12*shards.a-.18*shards.b-.024)*flank+(.33*shards.a-.35*shards.b)*pile;
        }
        finish=.10*flank-.15*burnish-.05*score;
        groom*=1.-flank;
      } else if(shaped>.001) {
        // The bed runs from a four metre half-floor over a 6.25 m
        // radius to the lip. Use arc distance even on the last steep row,
        // where the mesh normal is shared with the horizontal deck.
        float lip=pisteCut.y;
        float arc=abs(bed.x)-4.;
        float side=sign(bed.x);
        float pixel=length(vec2(dx.x,dy.x));
        float deck=smoothstep(-.02,.02+pixel*.36,lip);
        float bowl=shaped*(1.-deck);
        float face=bowl*smoothstep(-2.67,.08,arc+1.2*drift.g);
        // Pressure binds the fine sugar into a continuous skin. Filter
        // the grain as well as the slope, especially on the shaded wall.
        grit*=1.-.43*face;
        clumps*=1.-.23*face;
        float rim=shaped*(1.-smoothstep(.18,.73,abs(lip)));
        vec3 pipeNormal=normalize(vec3(-side*3.2*(1.-deck),1.,-${grade}));
        vec3 bank=mix(n,pipeNormal,rim);
        n=bank*inversesqrt(max(.00001,dot(bank,bank)));

        // Project the left lip onto the graded floor. The shadow map
        // supplies the occlusion. Widen the penumbra on the bright side.
        float reach=4.5*(-alpineSun.x)/(alpineSun.y-${grade}*alpineSun.z);
        float border=bed.x+10.-reach;
        groomBeam-=bowl*.83*(1.-smoothstep(-.06,.39,border))*smoothstep(-1.,-.42,border);

        // Follow the arc with the side cutter. Vary the pitch smoothly,
        // so the seams wander without snapping teeth to a pass index.
        float pass=lip+.084*sin(1.95*lip+.21*side)+.087*drift.x+.014*clumps.z;
        float join=(fract(pass/1.32+.44)-.5)*1.32;
        float seamMask=bladeLine(join,.032,pixel)*(1.-smoothstep(.10,.32,pixel));
        float band=sin(4.76*pass+.27*drift.w)*(1.-smoothstep(.28,.7,pixel));
        float tooth=sin(66.64*pass)*(1.-smoothstep(.016,.036,pixel));
        float scrape=smoothstep(.04,.34,drift.z+.46*clumps.g+.23*grit.b);
        float polish=face*smoothstep(.9,4.6,arc+1.4*drift.g);
        float ice=polish*smoothstep(-2.65,-.29,pass+1.12*drift.g);
        float broken=ice*smoothstep(-.04,.22,drift.y+.39*clumps.z-.24*grit.w);
        float nick=lip+.071*clumps.y+.069*drift.w;
        float edgeLight=rim*bladeLine(nick,.056,pixel);
        float shadow=face*bladeLine(nick+.105,.07,pixel);
        float turn=smoothstep(.0,6.9,arc);
        float sunward=smoothstep(-.1,.5,-n.x);
        float shine=.44+.83*lookFifth(1.-clamp(dot(n,v),0.,1.));
        float polishMask=polish*(.26+.69*scrape);
        groomBeam*=1.-sunward*face*(.13+.41*turn-.031*band)
                      +sunward*(shine*broken+.21*polishMask)+.41*edgeLight;
        pigment*=vec3(1.)+face*turn*vec3(.034,.0,-.065)+broken*vec3(-.17,-.05,.09);
        // Broad arcs of polished ice cross the cutter at an angle. The
        // pressure falls away at the sides, exposing uneven lengths of rib.
        float carve=arc-1.62-2.04*sin(.32*bed.y+side)+.85*drift.x;
        float crossing=face*(1.-smoothstep(.16,1.54,abs(carve)));
        float fresh=smoothstep(-1.35,-.44,lip);
        float fill=face*smoothstep(-.09,.17,drift.w+.16*clumps.z)*(1.-fresh);
        float lower=face*(1.-smoothstep(3.2,5.3,arc+drift.g));
        float glaze=lower*smoothstep(-.13,.14,drift.g+.49*drift.x+.21*clumps.y);
        // Even the untouched patches near the toe have been planed
        // down by traffic. Save the clean teeth for the upper passes.
        float wear=max(max(crossing,fill),max(.91*lower,polishMask*(1.-fresh)));
        float cutPass=face*(1.-max(wear,glaze))*(.64+.33*band+.44*drift.g);
        float joint=seamMask*cutPass;
        relief+=cutPass*(.053*band+.12*tooth)-.26*joint-.092*face*scrape
                +.29*edgeLight-.55*shadow+.20*ice*clumps.w+.14*fill*clumps.z
                +.081*fill-.09*glaze-.16*crossing;
        slope*=1.-face;
        slope.x+=side*(.13*cutPass*tooth+.32*joint*clamp(join*34.,-1.,1.));
        slope+=.11*fill*clumps.xy;
        compression=.31*face+.23*max(crossing,glaze)+.39*lower;
        groomBeam+=shine*(.34*crossing+.30*glaze);
        fundamental*=1.-face;
        visible*=1.-face;
        profile*=1.-face;
        seam*=1.-face;
        crest*=1.-face;
        finish=-.034*ice-.073*broken-.14*max(crossing,glaze)+.048*fill;

        // Slough catches along both toes and down the floor centre.
        float toe=arc+.78*drift.z+.16*clumps.y;
        float middle=bed.x+.38*drift.g+.14*clumps.x;
        float spill=bowl*(exp(-1.24*toe*toe)+.79*exp(-2.6*middle*middle))*(.22+.78*scrape);
        slope+=(.54*spill+.35*ice)*clumps.xy;
        relief+=spill*(.34*clumps.b-.16)-.13*bowl*exp(-.42*toe*toe);
        if (lip>0.) {
          // Follow the blue marker with staggered boot scuffs. Wind
          // breaks up the imprints between the busier drop-in clusters.
          float path=lip-1.18-.44*sin(.17*bed.y+side)-.39*drift.x;
          float stepPhase=.92*bed.y+side+.28*drift.y;
          vec2 heel=vec2(abs(path)-.145,fract(stepPhase+step(0.,path)*.5)-.5);
          vec2 boot=(heel+.019*clumps.xy)*vec2(10.,5.);
          float stamp=shaped*deck*(1.-smoothstep(-.19,.39,windField.x+.71*drift.y))
                      *(1.-smoothstep(.056,.23,length(footprint)))
                      *(1.-smoothstep(.38,1.46,dot(boot,boot)));
          float scuff=shaped*deck*(1.-smoothstep(.14,.69,abs(path)))*scrape;
          slope+=scuff*.49*clumps.xy-stamp*.6*boot*vec2(sign(path)*side,1.);
          relief+=scuff*(.42*clumps.g-.21)-.31*stamp;
          fundamental*=1.-.81*scuff;
        }
      }
      #endif
    }
    if(exitWear>0.) {
      vec3 runout=pipeRunout(exitBed,dx,dy,drift,clumps);
      float flatten=smoothstep(9.,28.,dist);
      slope=mix(slope,runout.xy,exitWear);
      relief=mix(relief,1.,exitWear);
      finish=mix(finish,-.13,exitWear);
      groomBeam*=mix(1.,runout.z,exitWear*(1.-.37*flatten));
    }
    float crownShade=0.;
    if(shoulderCut>0.) {
      // The world-space deck continues past the end of the arc attribute.
      // Keep the rim tight and let the scooped bank lose height with the
      // actual 50 m transition. The foot sees less sky than the open floor.
      float lip=abs(exitBed.x)-10.;
      float depth=smoothstep(0.,50.,1410.-bed.y);
      float foot=lip+4.6+.43*drift.z;
      float line=lip+.044*drift.g+.016*clumps.z;
      float pixel=length(vec2(worldDx.x,worldDy.x));
      float rim=bladeLine(line,.12,pixel);
      float toe=exp(-.21*foot*foot);
      float inner=1.-smoothstep(-.1,.02,lip);
      float shelter=depth*(.27*toe+.35*bladeLine(line+.21,.18,pixel));
      relief*=1.+shoulderCut*(.54*rim-shelter);
      slope*=1.-.61*shoulderCut*inner;
      // The low sun projects the left crown uphill. Evaluate the deck at
      // the ray's crossing, including the rolled bank above the deck.
      float run=exitBed.x+10.;
      float station=bed.y+run;
      float rise=4.5*smoothstep(0.,50.,1410.-station)+.48*(1.-smoothstep(1389.,1400.,station));
      float gap=run*(alpineSun.y-${grade}*alpineSun.z)/(-alpineSun.x)-rise;
      float shadow=smoothstep(.0,.14,run)*(1.-smoothstep(-.19,.24,gap+.06*drift.x));
      crownShade=shoulderCut*shadow;
      groomBeam*=1.+shoulderCut*(.54*rim-.23*inner*toe*depth)-.96*crownShade;
    }
    float packedArea=0.;
    #ifdef PISTE_ATTRIBUTES
    // Leave the knuckle and landing clean. Tracks near the margins
    // weather away faster than the continuous traffic down the middle.
    float traffic=groom*(1.-smoothstep(16.,29.,dist))*step(.001,pisteBed.y);
    traffic*=1.-smoothstep(0.,.2,-cut);
    traffic*=1.-max(0.,cut);
    float pipeWear=max(0.,-cut)*(1.-smoothstep(27.,52.,dist))*(1.-smoothstep(-.45,-.12,pisteCut.y));
    if(traffic>.001 || pipeWear>.001) {
      float approach=pisteBed.w;
      float center=1.-smoothstep(2.,13.,abs(bed.x));
      vec4 marks=vec4(0.);
      // Wind softens old cuts on the wall faster than on the sheltered floor.
      if(pipeWear>.001) marks+=pipeTracks(bed,dx,dy,drift)*pipeWear*(.90-.49*wall);
      if(traffic>.001) marks+=oldTracks(bed,dx,dy,drift,approach)*traffic*(.43+.72*max(center,approach)+.28*approach);
      marks*=1.+.53*clumps.z;
      packedArea=min(1.,marks.w);
      // Powder pushed aside by older skis breaks up the rim. Leave the
      // compressed centre smooth, especially where two pairs cross.
      float crumbs=4.*packedArea*(1.-packedArea);
      slope=slope*(1.-.89*packedArea)+marks.xy+.13*crumbs*clumps.xy;
      relief+=marks.z+.14*crumbs*grit.g;
      finish-=.09*packedArea;
    }
    #endif
    if(nearGrain>0.) {
      vec4 gritCap=textureGrad(snowRelief,bed*4.8,dx*4.8,dy*4.8)-.5;
      float broken=nearGrain*(.44+1.05*smoothstep(.07,.41,clumps.z+.21*grit.b));
      slope+=gritCap.xy*broken;
      relief+=broken*(.33*gritCap.b+.11*gritCap.a);
    }
    slope+=(.042+.103*churn)*clumps.xy+(.128+.15*churn)*grit.xy;
    // A compacted launch face also presses the fine facets into the
    // snow. At grazing incidence these account for most of the shimmer.
    slope*=1.-compression;
    // A cut face or bevel changes the bed itself. Only loose snow and
    // grooming above that bed contribute small-scale contrast in shade.
    bedNormal=n;
    // Keep the bed normal if the perturbed normal degenerates.
    vec3 tilted=n+across*slope.x+along*slope.y;
    float tilt=dot(tilted,tilted);
    n=tilt>1.e-12 && tilt<1.e30 ? tilted*inversesqrt(tilt) : bedNormal;
    pigment*=max(.24,relief);
    // The machine returns uphill on the other side of the centre
    // pass. Each outbound and return pair balances over its width.
    float pass=clamp(4.*cos(3.14159265*lane),-1.,1.)*sign(u)*smoothstep(1.5,3.,abs(u));
    rough=mix(.82,.57+.09*(1.-fundamental)-.21*wall,groom)+finish
          +piste*(.049*pass+.09*polish-.14*brake);
    fundamental*=1.-.89*packedArea;
    float grazing=1.-smoothstep(.08,.37,dot(n,alpineSun));
    float trench=trough*fundamental*grazing;
    float chips=smoothstep(.17,.43,clumps.x+grit.w*.29)*churn;
    // Small occlusion lobes between packed grains retain the profile
    // under overcast light. Zero mean when the teeth go subpixel.
    float cavity=(trough-.5)*fundamental*groom;
    // The tiller leaves small height differences between groups of teeth.
    // These broader furrows still resolve across a foreshortened wall or
    // floor when the individual teeth no longer fit in two pixels.
    float broad=sin(phase*.25+drift.g*1.7)*(1.-smoothstep(.62,1.5,bandwidth));
    float fine=sin(phase*.5+drift.w)*(1.-smoothstep(.31,.79,bandwidth));
    comb=visible*groom*(1.-.89*packedArea)*(1.-.6*churn)*(1.-.84*fundamental)
         *(.060*broad+.072*fine+.05*profile-.10*cavity)
         *(.93+.58*drift.b+.27*clumps.w);
    // Redistribute the direct beam across the filtered teeth. The low
    // sun leaves the lee slope in blue skylight. Lift the resolved crest
    // to balance the film shoulder, fading both with the same footprint.
    float teeth=groom*(1.-wall)*(1.-.89*packedArea)*(1.-.43*churn);
    float face=dot(across,alpineSun)*profile;
    // Anchor the broad light to the mean grade so a roller keeps its
    // soft shadow even when the individual ridges are smaller than a pixel.
    float baseLight=dot(normalize(vec3(0.,1.,-${grade})),alpineSun);
    float form=clamp((dot(bedNormal,alpineSun)-baseLight)*6.8,-.58,.056)
              *smoothstep(.05,.18,-bedNormal.z);
    float sheen=pass*(.16+.14*windField.w);
    float joinLight=(-1.12*crest-.30*seam)*(.39+.61*lipLoad)*(1.-packedArea);
    // Treat each distant pair as one broad, filtered skid. A low eye
    // sees more of the polished floor between passes and the shaded
    // shoulder of the next roller. Leave the near white point alone.
    float farBed=groom*step(.001,pisteBed.y)*(1.-smoothstep(.0,.6,abs(cut)))
                 *smoothstep(7.,17.,dist)*(1.-smoothstep(150.,205.,dist));
    float steepRun=smoothstep(.29,.38,-bedNormal.z);
    float reach=farBed*(1.+steepRun)*(1.-.35*smoothstep(.08,.45,dot(bedNormal,v)));
    float bundle=0.;
    if(farBed>.001) {
      float arc=.177*bed.y;
      float path=bed.x-3.12*sin(arc);
      float driftRate=.55224*cos(arc);
      float pixel=length(vec2(dx.x-driftRate*dx.y,dy.x-driftRate*dy.y));
      bundle=bladeLine((fract(path/5.96+.5)-.5)*5.96,.19,pixel);
    }
    float body=piste*(form+sheen+joinLight-.092*polish-.084*brake+.14*windField.r+.006)
              +reach*(.46*pass+1.07*windField.r+1.04*drift.g-.41*brake-.37*polish
                      +.63*joinLight-.35*bundle+min(.0,form));
    float ribs=(.68*face-.25*cavity+.045*fundamental)+piste*(.21*face-.077*cavity+.015*fundamental);
    groomBeam*=exp2(teeth*ribs*(1.-.18*worn)
                    +(1.-wall)*comb+body);
    // Outside this strip even the wider ski shadow is below 1e-9.
    float contact=0.;
    if(abs(p.z-skiBase[0].z)<3.4)
      contact=skiOcclusion(p,skiBase[0],skiBase[1])+skiOcclusion(p,skiBase[2],skiBase[3]);
    pigment*=1.+.054*drift.g+.11*clumps.g+.20*grit.b-.09*berm
           -groom*(.121*trench+.073*seam+.178*wall+.167*wall*fundamental*trough)
           -.13*chips-.09*cavity;
    pigment*=1.-.52*shelter+.063*driftToe;
    pigment*=1.-min(.8,contact*.89);
    // Skip crystal sites on the back of the bank and outside the lobe.
    // The projected crown blocks the flash as well as the direct beam.
    sparkle=0.;
    float incidence=dot(n,alpineSun);
    if(dist<80. && incidence>.04 && crownShade<1.) {
      float path=smoothstep(.82,.99,dot(-v.xz,normalize(alpineSun.xz))/max(.01,length(v.xz)));
      if(dist<42.) {
        // A grazing view sees a wider range of crystal normals. Transfer
        // a small share of the direct beam into the extra flashes.
        float skim=groom*(1.-smoothstep(.13,.39,dot(bedNormal,v)))*(1.-path);
        vec3 halfVector=v+alpineSun;
        halfVector*=inversesqrt(max(1.e-10,dot(halfVector,halfVector)));
        sparkle=glitter(coord,coordDx,coordDy,halfVector,dist,path+.084*skim);
        groomBeam*=1.-.002*skim;
      }
      sparkle+=.009*path*smoothstep(.18,.57,incidence)*(1.-smoothstep(40.,80.,dist));
      sparkle*=1.-crownShade;
    }
    #endif
  }
`

export const snowGLSL = /* glsl */ `
  vec3 shadeSnow(vec3 pigment, vec3 n, vec3 v, float rough, float visibility,
                 float ao, float sparkle) {
    vec3 l=alpineSun;
    float nl=dot(n,l);
    float incidence=max(0.,(nl+.086)/1.086);
    // Increasing masking between facets on the steepest sunward faces.
    incidence/=1.+1.36*max(0.,incidence-.36);
    float forward=pow(max(0.,dot(-v,l)),4.);
    float nv=clamp(abs(dot(n,v)),.001,1.);
    vec3 h=normalize(v+l);
    float nh=max(0.,dot(n,h));
    float a2=rough*rough*rough*rough;
    float d=1.+(a2-1.)*nh*nh;
    float fresnel=.018+.982*lookFifth(1.-clamp(dot(v,h),0.,1.));
    float sheen=.23*fresnel*a2*max(nl,0.)/(d*d*(nv+.25));
    // White balance the sunlit bed separately from the cool sky fill.
    // The lens keeps its fixed key for the rider and distant ranges.
    // The specular lobe contains no blue diffuse fill. Match its white
    // to sunlit snow so the grazing reflection stays neutral near the sun.
    vec3 reflection=vec3(.91,1.,1.14)*sheen;
    vec3 direct=vec3(1.88,1.94,2.11)*alpineFlux*(incidence*pigment*(.98+.12*forward)+reflection);
    // Warm subsurface return at the penumbra, cold diffuse in full shade.
    float edge=4.*visibility*(1.-visibility);
    vec3 indirect=skyDiffuse(n,visibility)*pigment*ao*(1.19+.12*max(0.,nl));
    indirect+=vec3(.058,.045,.026)*edge*min(1.,incidence*3.);
    vec3 crystal=vec3(13.,12.6,12.2)*sparkle*(1.+1.9*forward)*smoothstep(.04,.32,nl);
    #ifdef SNOW_FACETS
    direct*=groomBeam;
    crystal*=facetTint;
    #endif
    // An occluded facet can only remove the direct beam.
    return indirect+visibility*max(.43*direct,direct+crystal);
  }
`
