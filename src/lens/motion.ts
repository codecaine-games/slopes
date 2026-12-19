import * as T from 'three'

// The spare channel in the linear scene encodes coverage. Use the actual
// geometry pass, including skinning, morphs, instances and alpha tests.
// This avoids a second draw and silhouette disagreement on thin poles.
export function tagMotion(scene: T.Scene, rider?: T.Object3D) {
  const restore: (() => void)[] = []
  const installed = new Set<T.Material>()
  function tag(node: T.Object3D, subject: boolean) {
    if (!(node instanceof T.Mesh || node instanceof T.Line || node instanceof T.Points)) return
    for (const material of Array.isArray(node.material) ? node.material : [node.material]) {
      const m: T.Material = material
      if (installed.has(m)) continue
      installed.add(m)
      if (m.transparent) {
        // Leave RGB compositing intact. Write the fraction of underlying
        // static geometry still visible through spray and wind streaks.
        if (m.blending !== T.NormalBlending && m.blending !== T.AdditiveBlending) continue
        const { blending, blendSrc, blendDst, blendSrcAlpha, blendDstAlpha } = m
        m.blending = T.CustomBlending
        m.blendSrc = m.premultipliedAlpha ? T.OneFactor : T.SrcAlphaFactor
        m.blendDst = blending === T.AdditiveBlending ? T.OneFactor : T.OneMinusSrcAlphaFactor
        m.blendSrcAlpha = T.ZeroFactor
        m.blendDstAlpha = T.OneMinusSrcAlphaFactor
        restore.push(() => Object.assign(m, { blending, blendSrc, blendDst, blendSrcAlpha, blendDstAlpha }))
      } else {
        const compile = m.onBeforeCompile
        const key = m.customProgramCacheKey
        const prior = key.call(m)
        // The lift can share a material with its fixed supports.
        const instances = node instanceof T.InstancedMesh
        m.customProgramCacheKey = () => prior + ':motion:' + subject + ':' + instances
        m.onBeforeCompile = function (shader, renderer) {
          compile.call(this, shader, renderer)
          if (instances && !shader.instancing) return
          const code = shader.fragmentShader.replace(/void main\s*\(/, 'void skiSurface(')
          shader.fragmentShader =
            code +
            `
            void main(){
              skiSurface();
              gl_FragColor.a=${subject ? '-1.' : '0.'};
            }`
        }
        m.needsUpdate = true
        restore.push(() => {
          m.onBeforeCompile = compile
          m.customProgramCacheKey = key
          m.needsUpdate = true
        })
      }
    }
  }
  rider?.traverse((node) => tag(node, true))
  scene.traverse((node) => {
    if (node.userData.lookMoving) node.traverse((child) => tag(child, false))
    else if (
      node instanceof T.Points ||
      node instanceof T.Line ||
      (node instanceof T.Mesh &&
        node.material instanceof T.ShaderMaterial &&
        node.material.transparent &&
        !node.material.depthWrite) ||
      // The forest repacks visible instances each frame. Their roots are
      // stationary and need camera reprojection through LOD crossfades.
      (node instanceof T.InstancedMesh && node.instanceMatrix.usage === T.DynamicDrawUsage &&
        !node.geometry.hasAttribute('treeData'))
    )
      tag(node, false)
  })
  return () => {
    for (const reset of restore) reset()
  }
}
