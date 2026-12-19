import * as T from 'three'

// The particles draw after opaque geometry. Blit once, just before the
// first visible sheet in each jitter sample, without redrawing the scene.
export function particleDepth(renderer: T.WebGLRenderer, sceneTarget: T.WebGLRenderTarget) {
  const depth = new T.DepthTexture(1, 1, T.UnsignedIntType)
  const copy = new T.WebGLRenderTarget(1, 1, { format: T.RedFormat, depthTexture: depth })
  const restore: (() => void)[] = []
  let ready = false
  function install(scene: T.Scene) {
    scene.traverse((mesh) => {
      if (!(mesh instanceof T.Mesh && mesh.material instanceof T.ShaderMaterial)) return
      if (mesh.material.uniforms.sceneDepth?.value !== depth) return
      const before = mesh.onBeforeRender
      mesh.onBeforeRender = function (gl, scene, camera, geometry, material, group) {
        before.call(this, gl, scene, camera, geometry, material, group)
        if (ready || renderer.getRenderTarget() !== sceneTarget) return
        copy.setSize(sceneTarget.width, sceneTarget.height)
        renderer.initRenderTarget(copy)
        renderer.copyTextureToTexture(sceneTarget.depthTexture!, depth)
        // Three unbinds the read and draw framebuffers after the blit.
        renderer.setRenderTarget(sceneTarget)
        ready = true
      }
      restore.push(() => { mesh.onBeforeRender = before })
    })
  }
  return {
    depth,
    install,
    reset() { ready = false },
    release() {
      for (const undo of restore) undo()
      restore.length = 0
      copy.dispose()
    },
  }
}
