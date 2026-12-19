import * as T from 'three'
import { startPrograms } from '../lighting/engine'
import { sunDir } from '../lighting/sun'
import { frameCounts } from './counts'
import { particleDepth } from './particles'
import { blur, display, extract, meter, sun } from './hdr'
import { diamondDust } from './ice'
import { airLight, shafts, treeAir } from './shafts'
import { tagMotion } from './motion'
import { occlusion } from './occlusion'
import { accumulate, offsets, temporal } from './temporal'

export function createLens(renderer: T.WebGLRenderer, low: boolean, rider?: T.Object3D) {
  // Query the limit before queuing any links. The first anisotropic upload
  // otherwise drains the driver queue before WebP decoding can overlap it.
  renderer.capabilities.getMaxAnisotropy()
  const params = new URLSearchParams(location.search)
  const bypass = params.get('lens') === 'off'
  const hdr = renderer.extensions.has('EXT_color_buffer_float')
  const lowSun = low
  low ||= !hdr
  const type = hdr ? T.HalfFloatType : T.UnsignedByteType
  const sceneTarget = new T.WebGLRenderTarget(1, 1, {
    type,
    depthTexture: new T.DepthTexture(1, 1, T.UnsignedIntType),
  })
  const counts = frameCounts(renderer)
  const particles = particleDepth(renderer, sceneTarget)
  const buffer = (format: T.PixelFormat = T.RGBAFormat) =>
    new T.WebGLRenderTarget(1, 1, { type, format, depthBuffer: false })
  const contacts = buffer(T.RGFormat)
  const air = [buffer(T.RGFormat), buffer(T.RGFormat)]
  let light: T.DirectionalLight | undefined
  const history = [buffer(), buffer()]
  const eyes = [buffer(T.RedFormat), buffer(T.RedFormat)]
  const fine = buffer()
  const glow = buffer()
  const size = new T.Vector2()
  const dust = low || bypass ? undefined : diamondDust(size)
  const frustum = new T.Vector2()
  const jitter = new T.Vector2()
  const clipRange = new T.Vector2()
  const response = new T.Vector2()
  const sunView = new T.Vector3()
  const disc = new T.Vector3()
  const previous = new T.Matrix4()
  const previousRider = new T.Matrix4()
  const vp = new T.Matrix4()
  const inverse = new T.Matrix4()
  const reproject = new T.Matrix4()
  const riderReproject = new T.Matrix4()
  const lastEye = new T.Vector3()
  const compensation = new T.Uniform(T.MathUtils.clamp(Number(params.get('ev')) || 0, -4, 4))
  const uniforms = {
    size: { value: size },
    airMap: { value: null as T.DepthTexture | null },
    viewToLight: { value: new T.Matrix4() },
    layer: { value: new T.Vector4() },
    eyeToWorld: { value: new T.Matrix4() },
    forest: { value: 0 },
    age: { value: 0 },
    strata: { value: 0 },
    persistence: { value: 0 },
    lastAir: { value: air[1].texture },
    beams: { value: air[0].texture },
    frustum: { value: frustum },
    clipRange: { value: clipRange },
    jitter: { value: jitter },
    reproject: { value: reproject },
    riderReproject: { value: riderReproject },
    sunView: { value: sunView },
    disc: { value: disc },
    zbuf: { value: sceneTarget.depthTexture },
    source: { value: sceneTarget.texture },
    image: { value: sceneTarget.texture },
    contacts: { value: contacts.texture },
    contactStrength: { value: params.get('ao') === 'off' ? 0 : 1 },
    history: { value: history[0].texture },
    weight: { value: 0 },
    fine: { value: fine.texture },
    glow: { value: glow.texture },
    eye: { value: eyes[0].texture },
    response: { value: response },
    radiance: { value: T.MathUtils.clamp(Number(params.get('radiance')) || 1, 0.01, 64) },
    compensation,
  }
  function pass(name: string, fragmentShader: string, output = false) {
    return new T.ShaderMaterial({
      name,
      uniforms,
      vertexShader: `
        varying vec2 st;
        ${output ? sun : ''}
        void main(){
          ${output ? 'measureSun();' : ''}
          st=position.xy*.5+.5;
          gl_Position=vec4(position.xy,0.,1.);
        }`,
      fragmentShader,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
      blending: T.NoBlending,
    })
  }
  const march = pass('Air', shafts)
  const shade = pass('Contacts', occlusion)
  const resolve = pass('Temporal', temporal)
  const integrate = pass('Still', accumulate)
  const adapt = pass('Meter', meter)
  const highlights = pass('Highlights', extract)
  const scatter = pass('Scatter', blur)
  const present = pass('Display', display(low), true)
  const geometry = new T.BufferGeometry()
  geometry.setAttribute('position', new T.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3))
  const triangle = new T.Mesh(geometry, present)
  triangle.frustumCulled = false
  const flat = new T.OrthographicCamera()
  // Queue the post programs while the CPU builds the course. Compile linear
  // passes against a real offscreen target. Compiling Temporal against the
  // sRGB canvas misses its cache key on the first live frame after a still.
  let releaseTemplates: (() => void) | undefined
  if (!bypass) {
    const target = renderer.getRenderTarget()
    renderer.compile(triangle, flat)
    if (hdr) {
      renderer.setRenderTarget(eyes[0])
      const passes = low ? [adapt] : [adapt, shade, march, resolve, highlights, scatter]
      if (!low && params.has('capture')) passes.push(integrate)
      for (const pass of passes) {
        triangle.material = pass
        renderer.compile(triangle, flat)
      }
      if (rider && renderer.extensions.has('KHR_parallel_shader_compile')) {
        releaseTemplates = startPrograms(renderer, rider, lowSun, low ? () => () => {} : tagMotion)
      }
      renderer.setRenderTarget(target)
    }
  }
  let counting = true
  function post(material: T.ShaderMaterial, target: T.WebGLRenderTarget | null) {
    renderer.setRenderTarget(target)
    triangle.material = material
    renderer.render(triangle, flat)
    if (counting) counts.fullscreen()
  }

  let haveAir = false
  let frame = 0
  let eye = 0
  let metered = false
  let tagged: T.Scene | undefined
  let release = () => {}
  function reset() {
    frame = 0
    metered = false
  }
  function resize(width: number, height: number) {
    size.set(Math.max(1, width), Math.max(1, height))
    sceneTarget.setSize(size.x, size.y)
    if (!low) {
      for (const target of history) target.setSize(size.x, size.y)
      contacts.setSize(Math.ceil(size.x / 2), Math.ceil(size.y / 2))
      fine.setSize(contacts.width, contacts.height)
      glow.setSize(Math.ceil(size.x / 4), Math.ceil(size.y / 4))
      // One column per 4.5 display pixels. Four bilinear taps reconstruct the shafts.
      for (const target of air) target.setSize(Math.ceil(size.x / 4.5), Math.ceil(size.y / 4.5))
    }
    reset()
  }

  function draw(scene: T.Scene, camera: T.PerspectiveCamera, dt: number, still = false) {
    if (bypass) {
      counts.scene(scene, camera)
      return
    }
    if (tagged !== scene) {
      release()
      particles.release()
      particles.install(scene)
      light = airLight(scene)
      dust?.attach(scene, light)
      tagged = scene
      if (!low) release = tagMotion(scene, rider)
      reset()
    }
    if (!size.x) resize(renderer.domElement.width, renderer.domElement.height)
    camera.updateMatrixWorld()
    const projection = camera.projectionMatrix.elements
    const x = projection[8],
      y = projection[9]
    clipRange.set(camera.near, camera.far)
    frustum.set(1 / projection[0], 1 / projection[5])
    sunView.copy(sunDir).transformDirection(camera.matrixWorldInverse)
    if (dust) {
      const forest = light ? treeAir(camera, sunView, frustum, uniforms.layer.value) : 0
      uniforms.forest.value = forest
      uniforms.eyeToWorld.value = camera.matrixWorld
      uniforms.age.value += dt
      dust.update(uniforms.age.value, forest, uniforms.layer.value)
    }
    const forward = Math.max(0.0001, -sunView.z)
    disc.set(
      0.5 + (0.5 * sunView.x) / (forward * frustum.x),
      0.5 + (0.5 * sunView.y) / (forward * frustum.y),
      -sunView.z,
    )
    vp.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    inverse.copy(vp).invert()
    if (still || camera.position.distanceToSquared(lastEye) > 16) reset()
    lastEye.copy(camera.position)
    if (still) reproject.identity()
    else reproject.multiplyMatrices(previous, inverse)

    const auto = renderer.autoClear
    const autoShadow = renderer.shadowMap.autoUpdate
    const autoReset = renderer.info.autoReset
    const count = still && !low ? offsets.length : 1
    // Count the first sample (with real shadow updates) and the
    // common post passes. Extra still samples are capture work only.
    renderer.info.reset()
    renderer.info.autoReset = false
    try {
      for (let i = 0; i < count; i++) {
        if (!low) {
          const offset = offsets[frame % offsets.length]
          jitter.set(offset[0] / size.x, offset[1] / size.y)
          projection[8] = x - 2 * jitter.x
          projection[9] = y - 2 * jitter.y
          camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
        }
        renderer.autoClear = true
        renderer.setRenderTarget(sceneTarget)
        particles.reset()
        counting = i === 0
        if (counting) counts.scene(scene, camera)
        else renderer.render(scene, camera)
        renderer.autoClear = false
        renderer.shadowMap.autoUpdate = false
        if (low) break
        if (rider && !still) {
          riderReproject.copy(rider.matrixWorld).invert().premultiply(previousRider).multiply(inverse)
          previousRider.multiplyMatrices(vp, rider.matrixWorld)
        }
        if (uniforms.forest.value && light?.shadow.map?.depthTexture) {
          uniforms.airMap.value = light.shadow.map.depthTexture
          uniforms.viewToLight.value.multiplyMatrices(light.shadow.matrix, camera.matrixWorld)
          uniforms.strata.value = ((frame * 5) % 8) / 8
          uniforms.persistence.value = haveAir ? Math.min(0.8, frame / (frame + 1)) : 0
          uniforms.lastAir.value = air[1 - (frame % 2)].texture
          const column = air[frame % 2]
          post(march, column)
          uniforms.beams.value = column.texture
          haveAir = true
        } else {
          uniforms.forest.value = 0
          haveAir = false
        }
        post(shade, contacts)
        const next = history[frame % 2]
        uniforms.history.value = history[1 - (frame % 2)].texture
        uniforms.weight.value = Math.min(still ? 1 : 0.87, frame / (frame + 1))
        post(still ? integrate : resolve, next)
        uniforms.image.value = next.texture
        frame++
      }
      counting = true
      previous.copy(vp)
      // Slow adaptation is bounded to 0.125 stops in deep shade.
      // The byte fallback uses the calibrated snow key with fixed gain.
      if (hdr) {
        if (metered) response.set(-Math.expm1(-dt / 1.65), -Math.expm1(-dt / 3.2))
        else response.set(1, 1)
        eye = 1 - eye
        post(adapt, eyes[eye])
        uniforms.eye.value = eyes[eye].texture
        metered = true
      }
      if (!low) {
        post(highlights, fine)
        post(scatter, glow)
      }
      post(present, null)
      counts.finish()
      if (still) frame = 0
    } finally {
      releaseTemplates?.()
      releaseTemplates = undefined
      renderer.info.autoReset = autoReset
      renderer.autoClear = auto
      renderer.shadowMap.autoUpdate = autoShadow
      renderer.setRenderTarget(null)
      projection[8] = x
      projection[9] = y
      camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert()
    }
  }
  return {
    counts,
    size,
    depthCopy: bypass ? null : particles.depth,
    draw,
    resize,
    reset,
    compensation,
    dispose() {
      releaseTemplates?.()
      release()
      particles.release()
      dust?.dispose()
      for (const resource of [
        sceneTarget,
        contacts,
        ...history,
        ...air,
        march,
        ...eyes,
        fine,
        glow,
        geometry,
        shade,
        resolve,
        integrate,
        adapt,
        highlights,
        scatter,
        present,
      ])
        resource.dispose()
    },
  }
}
