import type { WebGLRenderer, Scene, Camera } from 'three'

const pass = () => ({ calls: 0, triangles: 0 })

// Three renders the shadow maps inside render(scene, camera). Count
// their draw calls at that boundary, including any cache refresh.
export function frameCounts(renderer: WebGLRenderer) {
  const main = pass(), shadow = pass(), post = pass()
  const info = renderer.info.render
  const maps = renderer.shadowMap
  const render = maps.render
  // Submit the first large snow draw while the CPU prepares the rest of
  // the scene. flush queues work without waiting for the GPU to finish.
  let draw = renderer.renderBufferDirect
  const submit: typeof draw = function (camera, scene, geometry, material, object, group) {
    draw.call(renderer, camera, scene, geometry, material, object, group)
    if (!material.userData.groomed) return
    renderer.renderBufferDirect = draw
    renderer.getContext().flush()
  }
  const countShadows: typeof render = function (lights, scene, camera) {
    const { calls, triangles } = info
    render.call(maps, lights, scene, camera)
    renderer.renderBufferDirect = submit
    shadow.calls = info.calls - calls
    shadow.triangles = info.triangles - triangles
  }
  return {
    get passes() {
      return { main: { ...main }, shadow: { ...shadow }, post: { ...post } }
    },
    scene(scene: Scene, camera: Camera) {
      post.calls = post.triangles = 0
      shadow.calls = shadow.triangles = 0
      draw = renderer.renderBufferDirect
      maps.render = countShadows
      try {
        renderer.render(scene, camera)
        main.calls = info.calls - shadow.calls
        main.triangles = info.triangles - shadow.triangles
      } finally {
        renderer.renderBufferDirect = draw
        maps.render = render
      }
    },
    // Each post pass draws one full-screen triangle.
    fullscreen() {
      post.calls++
      post.triangles++
    },
    finish() {
      info.calls = main.calls + shadow.calls + post.calls
      info.triangles = main.triangles + shadow.triangles + post.triangles
    },
    describe() {
      return Object.entries({ main, shadow, post })
        .map(([name, p]) => name + ' ' + p.calls + ' draws / ' + p.triangles + ' triangles')
        .join('\n')
    },
  }
}
