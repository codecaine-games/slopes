import * as T from 'three'
import { heights, west, east, distant } from './scenery/rock/assets'
import { mountainGLSL, mountainUniforms } from './scenery/rock/air'

export const noise = `
  float hash(vec2 p) {
    vec3 q = fract(p.xyx * vec3(.1031,.1137,.1373));
    q += dot(q,q.yzx + 31.32);
    return fract((q.x + q.y) * q.z);
  }
  float noise(vec2 p) {
    vec2 f = fract(p), i = floor(p);
    f = f*f*(3.-2.*f);
    return mix(mix(hash(i), hash(i+vec2(1,0)),f.x),
      mix(hash(i+vec2(0,1)), hash(i+vec2(1)),f.x), f.y);
  }
`
function random(i: number) {
  let a = Math.imul(i ^ (i >>> 16), 0x45d9f3b)
  a = Math.imul(a ^ (a >>> 16), 0x45d9f3b)
  return (a ^ (a >>> 16)) / 2147483648
}
export function relief(x: number, z: number) {
  const a = Math.floor(x)
  const b = Math.floor(z)
  const k = a + b * 487
  const u = T.MathUtils.smoothstep(x - a, 0, 1)
  const v = T.MathUtils.smoothstep(z - b, 0, 1)
  return T.MathUtils.lerp(
    T.MathUtils.lerp(random(k), random(k + 1), u),
    T.MathUtils.lerp(random(k + 487), random(k + 488), u),
    v,
  )
}

// The two annuli each have their own angular spacing and radial profile.
// More vertices face down the fall line. Close the seam behind the skier.
function ridge(offset: number) {
  const [cols, rows] = new Uint16Array(heights, offset, 2)
  const angles = new Float32Array(heights, offset + 4, cols + 1)
  const radius = new Float32Array(heights, angles.byteOffset + angles.byteLength, rows + 1)
  const u = new Float32Array(heights, radius.byteOffset + radius.byteLength, cols + 1)
  const count = (cols + 1) * (rows + 1)
  const v = new Uint16Array(heights, u.byteOffset + u.byteLength, count)
  const field = new Int16Array(heights, v.byteOffset + v.byteLength, count)
  const position = new Float32Array(count * 3)
  const uv = new Float32Array(count * 2)
  // Build the two static index buffers at their final size. Avoid a
  // second copy and a scan of every triangle on the first frame.
  const indices = count < 65536 ? new Uint16Array(cols * rows * 6) : new Uint32Array(cols * rows * 6)
  for (let i = 0; i <= cols; i++) {
    const x = Math.sin(angles[i])
    const z = -Math.cos(angles[i])
    for (let j = 0; j <= rows; j++) {
      const k = j * (cols + 1) + i
      position[k * 3] = x * radius[j]
      position[k * 3 + 1] = field[k] / 32
      position[k * 3 + 2] = z * radius[j]
      uv[k * 2] = u[i]
      uv[k * 2 + 1] = v[k] / 65535
      // Draw from the divide towards the viewer. At grazing angles the
      // front and back share depth values, so the front must win ties.
      if (i && j) {
        let at = ((j - 1) * cols + i - 1) * 6
        indices[at++] = k - cols - 2
        indices[at++] = k - 1
        indices[at++] = k
        indices[at++] = k - cols - 2
        indices[at++] = k
        indices[at++] = k - cols - 1
      }
    }
  }
  const geo = new T.BufferGeometry()
  geo.setAttribute('position', new T.BufferAttribute(position, 3))
  geo.setAttribute('uv', new T.BufferAttribute(uv, 2))
  geo.setIndex(new T.BufferAttribute(indices, 1))
  return geo
}

export function nextRange(offset: number) {
  // Two header fields, one azimuth per column, one radius per row,
  // one U per column, then a V and a signed height for each vertex.
  // V follows the surface down the face. Heights are in 1/32 m units.
  const [cols, rows] = new Uint16Array(heights, offset, 2)
  return offset + 4 * (2 * cols + rows + 4 + (cols + 1) * (rows + 1))
}

export function range(far: boolean, sun: T.Vector3) {
  const geo = ridge(far ? nextRange(0) : 0)
  const material = new T.ShaderMaterial({
    side: T.DoubleSide,
    uniforms: {
      ...mountainUniforms,
      alpineSun: { value: sun },
      leftTile: { value: far ? distant : west },
      rightTile: { value: east },
    },
    vertexShader: `
      varying vec2 coord;
      varying vec3 ray;
      void main() {
        coord = uv;
        ray = (modelMatrix*vec4(position,1.)).xyz-cameraPosition;
        gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    fragmentShader: `
      varying vec2 coord;
      varying vec3 ray;
      uniform sampler2D leftTile, rightTile;
      ${mountainGLSL}
      void main() {
        // The bake integrates irradiance and albedo before mip filtering.
        // R is ambient return, G is solar return, B is the normal’s Y component.
        vec2 p = coord;
        ${
          far
            ? 'vec3 layer = texture2D(leftTile,p,-.84).rgb;'
            : `
          p.x *= 2.;
          vec2 dx = dFdx(p)*.56, dy = dFdy(p)*.56;
          vec3 layer = p.x < 1. ? textureGrad(leftTile,p,dx,dy).rgb
                                : textureGrad(rightTile,p-vec2(1.,0.),dx,dy).rgb;`
        }
        // Leave headroom for snowfields that return light into the shade.
        float ambient = layer.r / .58;
        float beam = layer.g / 1.65;
        // Recover the sun-facing slivers averaged with shade by the mip chain.
        beam /= .36+1.15*beam;
        float snow = smoothstep(.44,.82,ambient);
        float visible = smoothstep(.0,.08,beam);
        // skyDiffuse integrates the hemisphere from the normal's Y component.
        vec3 indirect = skyDiffuse(vec3(0.,layer.b,0.),visible)*ambient;
        float forward = max(0.,dot(normalize(ray),alpineSun));
        forward *= forward;
        // Along the low solar path the shorter wavelengths scatter out
        // first. Apply the extra column to the beam only. The observer
        // still sees the shared rangeAir haze over both contributions.
        float column = .000155*length(ray)*airColumn(ray.y/1700.)/alpineSun.y;
        float distanceMix = smoothstep(650.,1250.,length(ray));
        vec3 extinction = vec3(.044,.13,.245);
        vec3 transmission = exp(-column*extinction);
        vec3 direct = alpineFlux*transmission*beam*mix(.91,1.40+.10*forward*forward,snow);
        // Steep shaded walls receive clear sky and less snow bounce.
        indirect = mix(indirect,alpineSky*ambient, .77-.41*visible);
        // Snowfields return skylight across the bowl. The far divide
        // sees more of the blue sky through the gap in the pass.
        vec3 shade = mix(vec3(.95,1.10,1.19),vec3(.89,1.11,1.29),distanceMix);
        shade *= mix(.91,1.40+.09*distanceMix,snow);
        indirect *= mix(shade,vec3(1.),visible);
        vec3 tint = mix(vec3(1.),snowTint,snow);
        vec3 light = tint*(indirect+direct);
        gl_FragColor = vec4(rangeAir(light,ray),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(geo, material)
  // Keep the nearer watershed behind the tree line but well clear of
  // the far range. Depth, parallax and air all see the same distance.
  if (!far) mesh.scale.setScalar(0.74)
  // Let nearer opaque slopes reject hidden fragments before shading the peaks.
  mesh.renderOrder = far ? 9 : 8
  return mesh
}

export { outcrop } from './scenery/rock/blocks'
export { rockMaterial } from './scenery/rock/material'
