import * as T from 'three'
import { nextRange } from './granite'
import { mountainGLSL, mountainUniforms } from './scenery/rock/air'
import { fir, heights } from './scenery/rock/assets'

function valleyMesh(geometry: T.BufferGeometry, map: T.Texture, trees: boolean) {
  const material = new T.ShaderMaterial({
    uniforms: { ...mountainUniforms, surface: { value: map } },
    vertexShader: `
      varying vec3 ray;
      varying vec2 coord;
      #ifdef FOREST
        attribute float exposure;
        varying vec3 light;
        ${mountainGLSL}
      #endif
      void main() {
        ray = (modelMatrix*vec4(position,1.)).xyz-cameraPosition;
        coord = uv;
        #ifdef FOREST
          light = alpineSky * (.46+1.39*uv.y) + alpineFlux * exposure * (.12+1.19*uv.y);
        #endif
        gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.);
      }`,
    defines: trees ? { FOREST: 1 } : {},
    fragmentShader: `
      varying vec3 ray;
      varying vec2 coord;
      uniform sampler2D surface;
      #ifdef FOREST
        varying vec3 light;
      #endif
      ${mountainGLSL}
      void main() {
        #ifdef FOREST
          vec3 branch = texture2D(surface,coord,-.75).rgb;
          if (branch.b < .34) discard;
          // The fir atlas stores coverage-weighted snow and needle colour.
          float frost = (.88*branch.r+.22*branch.g)/branch.b;
          frost *= .20+1.45*coord.y;
          vec3 cover = mix(vec3(.035,.077,.061),snowTint,smoothstep(.18,.69,frost));
          vec3 value = cover*light;
        #else
          // Filter sky and direct return independently across the sharp
          // boundary between exposed ribs and the long shadows behind them.
          vec2 layer = texture2D(surface,coord,-.62).rg;
          vec3 indirect = alpineSky*vec3(3.12,3.10,3.04)*layer.r;
          vec3 value = snowTint*(indirect+alpineFlux*(layer.g/(.35+.72*layer.g)));
        #endif
        gl_FragColor=vec4(rangeAir(value,ray),1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  const mesh = new T.Mesh(geometry, material)
  mesh.renderOrder = 7
  return mesh
}

function forest(stands: Float32Array) {
  const count = stands.length / 6
  const vertices = new Float32Array(count * 18)
  const indices = new Uint16Array(count * 3)
  for (let n = 0; n < count; n++) {
    const i = n * 6
    const x = stands[i],
      y = stands[i + 1],
      z = stands[i + 2]
    const h = stands[i + 3],
      r = stands[i + 4],
      light = stands[i + 5]
    // Fixed triangles keep a narrow silhouette. Leave a skirt under the
    // roots where the ground slopes across the width of each stand.
    vertices.set(
      [x - r, y - 1.25, z, 0, 0, light, x + r, y - 1.25, z, 1, 0, light, x, y + h, z, 0.5, 1, light],
      n * 18,
    )
  }
  for (let i = 0; i < indices.length; i++) indices[i] = i
  const buffer = new T.InterleavedBuffer(vertices, 6)
  const trees = new T.BufferGeometry()
  trees.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0))
  trees.setAttribute('uv', new T.InterleavedBufferAttribute(buffer, 2, 3))
  trees.setAttribute('exposure', new T.InterleavedBufferAttribute(buffer, 1, 5))
  trees.setIndex(new T.BufferAttribute(indices, 1))
  return valleyMesh(trees, fir, true)
}

export function foothills() {
  // valley.py appends the mesh, stand locations and a shared RG8 light
  // map after the two rings. Geometry uses views into the unpacked bytes.
  const start = nextRange(nextRange(0))
  const header = new Uint32Array(heights, start, 5)
  const [width, height, count, elements, stands] = header
  const vertices = new Float32Array(heights, start + header.byteLength, count * 5)
  const indices = new Uint16Array(heights, vertices.byteOffset + vertices.byteLength, elements)
  const firs = new Float32Array(heights, indices.byteOffset + indices.byteLength, stands * 6)
  // Rejoin the sky and sun planes for the same interleaved RG8 upload.
  const pixels = width * height
  const planes = new Uint8Array(heights, firs.byteOffset + firs.byteLength, pixels * 2)
  const data = new Uint8Array(planes.length)
  for (let i = 0; i < pixels; i++) {
    data[i * 2] = planes[i]
    data[i * 2 + 1] = planes[pixels + i]
  }
  const map = new T.DataTexture(data, width, height, T.RGFormat)
  map.minFilter = T.LinearMipMapLinearFilter
  map.magFilter = T.LinearFilter
  map.anisotropy = 4
  map.generateMipmaps = true
  map.needsUpdate = true
  const land = new T.BufferGeometry()
  const buffer = new T.InterleavedBuffer(vertices, 5)
  land.setAttribute('position', new T.InterleavedBufferAttribute(buffer, 3, 0))
  land.setAttribute('uv', new T.InterleavedBufferAttribute(buffer, 2, 3))
  land.setIndex(new T.BufferAttribute(indices, 1))
  const group = new T.Group()
  group.add(valleyMesh(land, map, false), forest(firs))
  return group
}
