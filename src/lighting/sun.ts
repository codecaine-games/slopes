import * as T from 'three'

/** Unit vector from the scene toward the sun. 45° left of the fall line, 13° above the horizon. */
export const sunDir = new T.Vector3(-0.689, 0.225, -0.689).normalize()

/** Solar and open sky irradiance divided by π, in scene-linear units. */
export const sunlight = new T.Color(2.3, 1.99, 1.54)
export const openSky = new T.Color(0.135, 0.204, 0.331)

// The first capture follows the skier. The remaining captures cover fixed
// world distances. Leave room for movement between updates and for blending.
function captures(low: boolean) {
  return [
    { width: 6, pixels: low ? 512 : 1024, travel: 0, end: 0 },
    { width: low ? 96 : 56, pixels: low ? 1024 : 2048, travel: 5, end: low ? 40 : 20 },
    ...(low ? [] : [{ width: 176, pixels: 2048, travel: 18, end: 65 }]),
    { width: 640, pixels: low ? 1024 : 2048, travel: 32, end: 278, fade: 250 },
  ]
}

const right = new T.Vector3().crossVectors(new T.Vector3(0, 1, 0), sunDir).normalize()
const up = new T.Vector3().crossVectors(sunDir, right)
export const landscapeLayer = 1
export const movingLayer = 2

export function createSun(scene: T.Scene, low: boolean) {
  const maps = captures(low).map(({ width, pixels, travel }, i) => {
    const light = new T.DirectionalLight(sunlight, 0)
    light.castShadow = true
    const { shadow } = light
    shadow.autoUpdate = false
    shadow.mapSize.setScalar(pixels)
    const camera = shadow.camera
    camera.layers.set(i === 0 ? movingLayer : landscapeLayer)
    const half = width * 0.5
    // Extend the capture upstream. A 20 m fir can cast over 85 m.
    const pull = i === 0 ? 24 : half + 140
    Object.assign(camera, { left: -half, right: half, top: half, bottom: -half, near: 1, far: 2 * pull })
    camera.updateProjectionMatrix()
    const texel = width / pixels
    shadow.normalBias = texel * (i === 0 ? 0.3 : 0.54)
    scene.add(light, light.target)
    return { light, pull, texel, travel }
  })
  const focus = new T.Vector3()
  let dirty = true
  return {
    invalidate() {
      dirty = true
    },
    update(camera: T.Camera, moving: T.Object3D | undefined) {
      // Stagger cache refreshes. Camera cuts invalidate every affected map.
      let refreshed = false
      for (const { light, texel, pull, travel } of maps) {
        if (!travel && moving) {
          moving.getWorldPosition(focus)
          focus.y += 0.85
        } else focus.copy(camera.position)
        const p = light.target.position
        const delta = p.distanceToSquared(focus)
        if (!dirty && travel && light.shadow.map && delta < (travel + (refreshed ? 2 : 0)) ** 2) continue
        if (travel) refreshed = true
        p.copy(focus)
        // Quantize in the light's basis. Rounding XYZ moves the sampling grid.
        for (const axis of [right, up]) {
          const projection = p.dot(axis)
          p.addScaledVector(axis, Math.round(projection / texel) * texel - projection)
        }
        light.position.copy(p).addScaledVector(sunDir, pull)
        light.shadow.needsUpdate = true
      }
      dirty = false
    },
    dispose() {
      for (const { light } of maps) {
        scene.remove(light, light.target)
        light.dispose()
      }
    },
  }
}

// Three binds comparison samplers. As in The Last Ride, estimate blocker
// separation by testing slices along the sun ray, without a second depth map.
export function solarGLSL(low: boolean, foliage = false) {
  const maps = captures(low)
  function sample(i: number) {
    const { width, pixels } = maps[i]
    const depth = i === 0 ? 47 : width + 279
    return `sunFilter(directionalShadowMap[${i}],vDirectionalShadowCoord[${i}].xyz,
        ${width}., ${pixels}., ${depth}., slope, ${i === 0})`
  }
  // Use explicit sampler indices for WebGL. Blend by camera distance, never
  // by distance to a cached map edge that jumps when the map is refreshed.
  return /* glsl */ `
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS >= ${maps.length} && defined(SHADOWMAP_TYPE_PCF)
    float sunFilter(sampler2DShadow depths, vec3 q, float width, float pixels, float span, float slope, bool rider) {
      float texel=1./pixels;
      q.z-=(.14+.33*slope)*width*texel/span;
      ${foliage ? `
      // Alpha-tested branchlets overlap many times. Their narrow receivers
      // need a stable contact footprint, not a separate blocker search.
      vec2 a=vec2(.59,.31)*texel;
      vec2 b=vec2(-a.y,a.x);
      return .25*(texture(depths,q+vec3(a,0.))+texture(depths,q-vec3(a,0.))
                 +texture(depths,q+vec3(b,0.))+texture(depths,q-vec3(b,0.)));
      ` : `
      vec2 axis=vec2(.92388,.38268);
      float nearGap=rider?.18:1.3;
      // Match the search footprint across cascades, in light-space metres.
      // The centre and inner ring find thin casters such as poles.
      vec2 disk=max(.65*texel,(rider?.014:.145)/width)*axis;
      vec3 depthStep=vec3(0.,0.,nearGap/span);
      float covered=1.-texture(depths,q-depthStep);
      ${low ? '' : `
      // Only distant blockers cast a penumbra wide enough to need an
      // outer ring. Test it once, at the deepest slice, and reuse those
      // hits in all shallower slices.
      vec3 slices=(rider?vec3(.72,2.16,3.6):vec3(6.,25.,64.))/span;
      vec2 outer=(rider?.024:.39)/width*axis;
      float distant=0.;`}
      for(int i=0;i<4;i++) {
        covered+=1.-texture(depths,q+vec3(disk,0.)-depthStep);
        disk=vec2(-disk.y,disk.x);
        ${low ? '' : `
        distant+=1.-texture(depths,q+vec3(outer,-slices.z));
        outer=vec2(-outer.y,outer.x);`}
      }
      ${low ? '' : 'covered+=distant;'}
      if(covered<.001) {
        // A small fixed kernel keeps the ski bases and posts attached.
        vec2 h=texel*vec2(.47,.24);
        vec2 k=vec2(-h.y,h.x);
        return .25*(texture(depths,q+vec3(h,0.))+texture(depths,q-vec3(h,0.))
                   +texture(depths,q+vec3(k,0.))+texture(depths,q-vec3(k,0.)));
      }
      ${low ? 'float separation=rider?1.2:10.;' : `
      // Integrate the fraction still blocked at increasing offsets along
      // the ray. The weights approximate the depth between slice midpoints.
      vec3 blocked=vec3(distant);
      for(int i=0;i<5;i++) {
        vec2 uv=q.xy+(i==0?vec2(0.):disk);
        blocked+=1.-vec3(texture(depths,vec3(uv,q.z-slices.x)),
                         texture(depths,vec3(uv,q.z-slices.y)),
                         texture(depths,vec3(uv,q.z-slices.z)));
        disk=vec2(-disk.y,disk.x);
      }
      vec3 weights=rider?vec3(1.,1.44,1.6):vec3(11.,29.,50.);
      float separation=(rider?.45:3.5)+dot(blocked,weights)/max(.05,covered);`}
      float radius=max(texel,(rider?.006:${low ? ".0075" : ".0046"})*separation/width*smoothstep(0.,.9,covered));
      float sum=0.;
      const int taps=${low ? 6 : 20};
      for(int i=0;i<taps;i++) {
        float r=radius*sqrt((float(i)+.5)/float(taps));
        sum+=texture(depths,q+vec3(axis*r,0.));
        axis=mat2(-.737369,.67549,-.67549,-.737369)*axis;
      }
      return sum/float(taps);
      `}
    }
    #endif

    float sunVisibility(float dist, float cosine) {
      #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS >= ${maps.length} && defined(SHADOWMAP_TYPE_PCF)
        float slope=sqrt(max(0.,1.-cosine*cosine))/max(.22,abs(cosine));
        float moving=1.;
        vec3 edge=abs(vDirectionalShadowCoord[0].xyz-.5);
        float fade=smoothstep(.42,.49,max(edge.x,max(edge.y,edge.z)));
        if(fade<1.) moving=mix(${sample(0)},1.,fade);
        float visible=0.;
        float remaining=1.;
        ${maps.slice(1).map(({ end, fade }, i) => `
        {
          float transition=smoothstep(${(fade ?? end * 0.76).toFixed(2)},${end}.,dist);
          if(remaining>0. && transition<1.)
            visible+=remaining*(1.-transition)*${sample(i + 1)};
          remaining*=transition;
        }`).join('')}
        return moving*(visible+remaining);
      #else
        return 1.;
      #endif
    }
  `
}
