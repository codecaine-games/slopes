import * as T from 'three'
import { center, pisteWidth } from '../course'
import { grade } from '../layouts'

// Resample existing piste rows onto a metre grid, with no new ground queries.
// R holds height above the mean grade in 25 cm steps. GB hold the horizontal
// normal components, A the shelter at the foot of a tree or boulder.
const width = 192
const rows = 2201
export function bankField(scene: T.Scene) {
  const field = new Uint8ClampedArray((width + 1) * rows * 4)
  // The last column describes the snow coordinates for meshes without
  // piste attributes. Pack millimetres so grain phase matches at a join.
  for (let row = 0; row < rows; row++) {
    const j = 4 * (row * (width + 1) + width)
    const mid = Math.round(1000 * (center(row - 100) + 32))
    const edge = Math.round(1000 * pisteWidth(row - 100))
    field[j] = mid >> 8
    field[j + 1] = mid & 255
    field[j + 2] = edge >> 8
    field[j + 3] = edge & 255
  }
  scene.traverse((mesh) => {
    if (!(mesh instanceof T.Mesh)) return
    const { position, bed, groom, stroke } = mesh.geometry.attributes
    if (mesh.name === 'park-dye' && stroke) {
      // Stop the two stock approach imprints where groomSnow takes over.
      // These are the only ski strips longer than 20 m. Preserve the
      // texture scale and the uphill endpoint in the projected triangles.
      for (let i = 0; i < stroke.count; i++) {
        const span = stroke.getW(i)
        if (stroke.getZ(i) !== -4 || Math.abs(span) <= 20) continue
        const length = 14
        stroke.setY(i, (stroke.getY(i) + 1) * Math.abs(span) / length - 1)
        stroke.setW(i, Math.sign(span) * length)
      }
    }
    if (!bed || !groom) return
    for (let i = 1; i < position.count; i++) {
      const s = -position.getZ(i)
      if (!Number.isInteger(s) || s !== -position.getZ(i - 1)) continue
      const left = position.getX(i - 1)
      const right = position.getX(i)
      for (let x = Math.max(-width / 2, Math.ceil(left)); x < Math.min(width / 2, right); x++) {
        const j = 4 * ((s + 100) * (width + 1) + x + width / 2)
        const t = (x - left) / (right - left)
        const u = 1 - t
        field[j] = 80 + 4 * (u * position.getY(i - 1) + t * position.getY(i) + grade * s)
        field[j + 1] = 128 + 127 * (u * bed.getX(i - 1) + t * bed.getX(i))
        field[j + 2] = 128 + 127 * (u * bed.getZ(i - 1) + t * bed.getZ(i))
        field[j + 3] = 255 * (u * groom.getW(i - 1) + t * groom.getW(i))
      }
    }
  })
  const map = new T.DataTexture(new Uint8Array(field.buffer), width + 1, rows)
  map.magFilter = map.minFilter = T.LinearFilter
  map.needsUpdate = true
  return map
}

// Gather only at mesh vertices. Keep the light direction for the fragment's
// fine relief, like the directional irradiance field in The Last Ride.
export const bankVertex = /* glsl */ `
  uniform sampler2D bankField;
  uniform vec3 alpineSun;
  varying vec4 bankFlux;
  vec4 bankAt(vec2 xz) {
    return textureLod(bankField,(vec2(xz.x,-xz.y)+vec2(96.5,100.5))/vec2(193.,2201.),0.);
  }
  vec4 powderCoordinates(vec2 xz) {
    vec4 row=bankAt(vec2(96.,xz.y));
    vec2 decode=vec2(256.,1.)*.255;
    float u=xz.x+32.-dot(row.rg,decode);
    float edge=abs(u)-dot(row.ba,decode);
    float shelter=abs(xz.x)<95.?bankAt(xz).a:0.;
    return vec4(u,max(1.5,edge),0.,shelter);
  }
  #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS >= 3 && defined(SHADOWMAP_TYPE_PCF)
    uniform highp sampler2DShadow directionalShadowMap[NUM_DIR_LIGHT_SHADOWS];
    void gatherBank(vec3 p, vec3 n, vec2 offset, inout vec4 flux) {
      vec2 xz=p.xz+offset;
      vec4 texel=bankAt(xz);
      vec2 tilt=(texel.gb*255.-128.)/127.;
      vec3 source=vec3(tilt.x,sqrt(max(0.,1.-dot(tilt,tilt))),tilt.y);
      vec3 site=vec3(xz.x,texel.r*63.75-20.+${grade}*xz.y,xz.y);
      vec3 ray=normalize(site-p);
      float facing=max(0.,-dot(ray,source));
      float incidence=max(0.,dot(source,alpineSun));
      float cosine=max(0.,dot(n,ray));
      float weight=facing*incidence*smoothstep(.055,.17,cosine)*smoothstep(.75,2.5,length(offset))
                   *(1.-smoothstep(14.,21.,length(offset)));
      if(weight>.001) {
        // The broad map integrates branch tips. Lift by a texel to clear
        // quantisation of the snow height and the map's comparison footprint.
        const int last=NUM_DIR_LIGHT_SHADOWS-1;
        vec3 uv=(directionalShadowMatrix[last]*vec4(site+.35*source,1.)).xyz;
        float sun=texture(directionalShadowMap[last],uv);
        flux+=vec4(ray,cosine)*(weight*sun);
      }
    }
  #endif
  vec4 bankIrradiance(vec3 p, vec3 n) {
    vec4 flux=vec4(0.);
    #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS >= 3 && defined(SHADOWMAP_TYPE_PCF)
      float fade=(1.-smoothstep(45.,85.,distance(p,cameraPosition)))
                 *(1.-smoothstep(65.,75.,abs(p.x)));
      if(fade>0.) {
        // Fixed world columns keep a narrow illuminated crest in the
        // quadrature as the receiver moves. Bias toward faces lit from -X.
        float start=3.*floor(p.x/3.)-p.x;
        for(int i=1;i<=7;i++) gatherBank(p,n,vec2(start+3.*float(i),0.),flux);
        gatherBank(p,n,vec2(-5.,0.),flux);
        gatherBank(p,n,vec2(-10.,0.),flux);
        gatherBank(p,n,vec2(0.,-6.),flux);
        gatherBank(p,n,vec2(0.,6.),flux);
        flux*=fade*.55/(1.+flux.w);
      }
    #endif
    return flux;
  }
`
