import * as T from "three";
// Start the skier and terrain before awaiting the sky and scenery textures.
import "./warm";
import { materials as conifers } from "../scenery/tree/material";
import { materials as park } from "../scenery/prop/materials";
import { airGLSL, airUniforms } from "./air";
import { bankField, bankVertex } from "./banks";
import { contactGLSL, skiContact } from "./contact";
import { clothLight, gearLight, riderLight, riderVertex } from "./rider";
import { skyGLSL, skyUniforms } from "./sky";
import { grains, groomGLSL, snowGLSL } from "./snow";
import { createSun, landscapeLayer, movingLayer, solarGLSL } from "./sun";

// Minimum roughness, dielectric F0, specular weight and thin transmission.
const finishes = {
  stone: [0.48, 0.035, 0.75, 0],
  bark: [0.7, 0.034, 0.53, 0],
  needle: [0.48, 0.04, 0.29, 0.6],
  metal: [0.14, 0.04, 1, 0],
  paint: [0.25, 0.04, 1, 0],
  plastic: [0.21, 0.045, 1, 0],
  fabric: [0.62, 0.033, 0.45, 0],
  leather: [0.34, 0.042, 0.85, 0],
  visor: [0.085, 0.34, 1, 0],
  net: [0.49, 0.04, 0.6, 0.45],
  glass: [0.08, 0.046, 1, 0],
};
type Kind = keyof typeof finishes | "snow" | "track";

function kindOf(kind: unknown): Kind {
  if (kind === "snow" || kind === "track") return kind;
  return typeof kind === "string" && Object.hasOwn(finishes, kind)
    ? (kind as keyof typeof finishes)
    : "paint";
}

// Adapted from The Last Ride. The flux uniforms already include 1/π.
// GGX distribution, correlated Smith visibility and Schlick Fresnel.
function landscapeGLSL(kind: keyof typeof finishes, cloth: boolean, ski: boolean) {
  const [, , sheen, transmission] = finishes[kind];
  const floor = ski ? "skiFinish.x" : finishes[kind][0];
  const f0 = ski ? "skiFinish.y" : finishes[kind][1];
  return /* glsl */ `
    ${ski ? "uniform vec2 skiFinish;" : ""}
    ${cloth ? "varying float bodyAccess;" : ""}
    ${kind === "metal" || kind === "plastic" ? `
      #ifdef PARK_DECK
        ${contactGLSL}
      #endif
    ` : ""}
    vec3 landscape(vec3 base, vec3 n, vec3 v, float rough, float metal, float visibility, float ao) {
      vec3 l=alpineSun;
      vec3 h=normalize(l+v);
      float vh=clamp(dot(v,h),0.,1.);
      float nv=clamp(abs(dot(n,v)),.002,1.);
      float nh=clamp(dot(n,h),0.,1.);
      float nl=dot(n,l), front=max(nl,0.);
      rough=clamp(rough,${floor},${kind === "visor" ? ".16" : kind === "glass" ? ".22" : "1."});
      vec3 f0=mix(vec3(${f0}),base,metal);
      ${kind === "visor" ? "f0=mix(vec3(.09,.4,.61),vec3(.59,.235,.15),lookFifth(nv)); base*=.065;" : ""}
      ${kind === "glass" ? "base*=.095;" : ""}
      vec3 F=f0+(1.-f0)*lookFifth(1.-vh);
      float alpha=rough*rough;
      float a2=alpha*alpha;
      float d=1.+(a2-1.)*nh*nh;
      float D=a2/(d*d);
      float lambdaV=front*sqrt(a2+(1.-a2)*nv*nv);
      float lambdaL=nv*sqrt(a2+(1.-a2)*front*front);
      float G=.5/max(.0001,lambdaV+lambdaL);
      float retro=2.*rough*vh*vh-.5;
      float scatter=(1.+retro*lookFifth(1.-nv))*(1.+retro*lookFifth(1.-front));
      const float thin=${transmission.toFixed(3)};
      float transmitted=thin*(max(-nl,0.)+.82*pow(max(0.,dot(-v,l)),5.5));
      vec3 diffuse=base*(1.-metal)*(1.-F);
      vec3 beam=diffuse*(scatter*front*(1.-.32*thin)+transmitted*vec3(1.06,1.02,.74));
      const float spec=${sheen.toFixed(3)};
      vec3 specular=F*(front*D*G*spec);
      vec3 indirect=skyDiffuse(n,visibility);
      // In full shade the rough bib and boot see broad fields of snow
      // and sky. Skip the detailed sun and ridge probe behind the trees.
      #if defined(RIDER_BIB) || defined(RIDER_BOOT)
        vec3 reflection=mix(snowBounce(0.),alpineSky,smoothstep(-.4,.3,reflect(-v,n).y));
        if(visibility>0.) reflection=mix(reflection,skyReflection(reflect(-v,n),rough,visibility),visibility);
      #else
      vec3 reflection=${kind === "visor" ? "visorReflection" : "skyReflection"}(reflect(-v,n),rough,visibility);
      #endif
      vec3 envF=f0+(max(vec3(1.-rough),f0)-f0)*lookFifth(1.-nv);
      // Pigmented paint scatters some reflected light through its coat.
      // Keep the bare metal exposed at the wear mask.
      ${
        kind === "paint"
          ? `
        float chroma=max(max(base.r,base.g),base.b)-min(min(base.r,base.g),base.b);
        float coat=(1.-metal)*smoothstep(.13,.45,chroma);
        reflection*=mix(vec3(1.),sqrt(base),.68*coat);`
          : ""
      }
      vec3 ambient=base*(1.-metal)*(1.-envF)*indirect+reflection*(envF*(1.-.62*alpha)*spec);
      ${
        kind === "fabric"
          ? `
        #ifdef USE_SHEEN
        // Broad fibre lobe on the rider. Only sun-facing folds receive
        // direct light. Filter the sky lobe as in The Last Ride's coat.
        float grazing=(1.-nv)*(1.-nv);
        float sky=smoothstep(-.25,.65,reflect(-v,n).y);
        vec3 fibre=sheenColor*mix(vec3(1.),sqrt(base),.48);
        beam+=fibre*front*(.17+2.4*grazing);
        ambient+=fibre*(.10+.56*grazing)*mix(indirect,alpineSky,sky);
        ambient+=fibre*min(reflection,vec3(1.4))*(.34*sky);
        ${cloth ? clothLight : ""}
        #else
        vec3 fuzz=mix(vec3(.5),base,.6)*lookFifth(1.-nv);
        beam+=fuzz*front*.28;
        ambient+=indirect*fuzz*.38;
        // Fine fibres pick up the bright sky even behind a tree crown.
        float rim=pow(1.-nv,3.)*(1.-visibility)*smoothstep(-.4,.6,nl);
        ambient+=vec3(.18,.16,.14)*rim;
        #endif
      `
          : ""
      }
      ${kind === "plastic" || kind === "metal" ? gearLight : ""}
      ${["metal", "plastic", "paint", "leather"].includes(kind) ? `
        // Brushed metal sees a broad strip of bright horizon beyond its
        // mirror direction. Keep the snow return off the recessed underside.
        float shade=1.-visibility;
        float crown=max(0.,n.y);
        float shelter=1.-smoothstep(-.72,.18,n.y);
        vec3 bank=snowBounce(.52);
        ambient*=1.-shade*(.33*shelter+.18*(1.-crown));
        #if defined(RIDER_SKI) || defined(RIDER_BOOT) || defined(RIDER_HELMET)
          ambient+=shade*(.34*base*bank*crown+.13*envF*bank);
        #else
          ambient+=shade*crown*(base*bank*(.23+.34*crown)
            +envF*vec3(.50,.66,.90)*(.34+.48*crown-.52*rough));
        #endif
        #ifdef PARK_DECK
          if(vDeck.x>0.) {
            // The worn crown sees the open sky along the slide. Use the
            // existing ski segments so the contact follows a swap or hop.
            ambient+=shade*metal*crown*(1.-rough)*vec3(.24,.32,.45);
            float contact=skiOcclusion(lookWorld,skiBase[0],skiBase[1])
                         +skiOcclusion(lookWorld,skiBase[2],skiBase[3]);
            ao*=1.-shade*min(.88,contact);
          } else if(vDeck.x<0.) {
            // Rolled bevel and zinc reveal above the painted side.
            ambient+=shade*(.25+.63*crown)*vec3(.56,.72,.94);
          }
        #endif
      ` : ""}
      // Integrate the broad dielectric tail beyond the mirror direction.
      ambient+=skyDiffuse(vec3(0.,-1.,0.),visibility)*rough*rough*(1.-metal)*.031*spec;
      return alpineFlux*visibility*(beam+specular)+ambient*ao;
    }
  `;
}

function fragment(kind: Kind, terrain: boolean, low: boolean, cloth: boolean, ski: boolean) {
  const snow = kind === "snow" || kind === "track";
  const common = /* glsl */ `
    varying vec3 lookWorld;
    ${skyGLSL}
    ${airGLSL}
    ${solarGLSL(low, kind === "needle")}
    float lookFifth(float x) { float sq=x*x; return sq*sq*x; }
    ${terrain ? contactGLSL + groomGLSL : ""}
    ${snow ? snowGLSL : landscapeGLSL(kind, cloth, ski)}
  `;
  const light = /* glsl */ `
    #ifndef STANDARD
      float roughnessFactor=.65;
      float metalnessFactor=0.;
    #endif
    float lookAO=1.;
    #ifdef RIDER_PACKED
      lookAO=clamp(1.+(texelRoughness.r-1.)*aoMapIntensity,0.,1.);
    #elif defined(USE_AOMAP)
      lookAO=clamp(1.+(texture2D(aoMap,vAoMapUv).r-1.)*aoMapIntensity,0.,1.);
    #endif
    vec3 lookN=normalize((vec4(normal,0.)*viewMatrix).xyz);
    vec3 lookV=normalize(cameraPosition-lookWorld);
    float lookDistance=distance(cameraPosition,lookWorld);
    float lookCosine=dot(lookN,alpineSun);
    ${
      snow
        ? `
      float sparkle=0.;
      ${terrain ? "float comb; vec3 bedNormal; groomSnow(lookWorld,lookV,lookDistance,lookN,diffuseColor.rgb,roughnessFactor,sparkle,bedNormal,comb);" : ""}
      ${
        kind === "track"
          ? `
        // Project the sun onto the transverse floor coordinate. The
        // sunward bank shadows the first centimetres of compacted snow.
        vec3 grad=cross(dFdy(lookWorld),lookN)*dFdx(trench.x)+cross(lookN,dFdx(lookWorld))*dFdy(trench.x);
        float side=dot(alpineSun,grad)*inversesqrt(max(1.e-18,dot(grad,grad)));
        float width=max(.14,.58*fwidth(trench.x));
        float rim=.69+.27*(grain-.32);
        float line=smoothstep(rim-width,rim+width,trench.x*sign(side))*smoothstep(.03,.46,abs(side));
        lookAO*=1.-.33*line*trench.y;
        diffuseColor.rgb*=mix(.93,1.03-.46*line,trench.y);
        roughnessFactor=clamp(roughnessFactor,.32,.82);`
          : ""
      }
    `
        : ""
    }
    float lookSun=sunVisibility(lookDistance,lookCosine);
    ${
      terrain
        ? `
      float shade=1.-lookSun;
      vec3 bankReturn=vec3(0.);
      if(shade>0.) {
        float relief=clamp(dot(lookN-bedNormal,alpineSun),-.28,.28);
        float local=clamp(bankFlux.w+dot(lookN-bedNormal,bankFlux.xyz),0.,.34);
        // Retain the cool diffuse sky on the wall. Let the opposite bank
        // light the flanks of individual ridges from its actual direction.
        bankReturn=shade*local*(vec3(.81,.78,.73)+2.*alpineSky);
        float nearBed=1.-smoothstep(12.,25.,lookDistance);
        diffuseColor.rgb*=1.+shade*(1.05*relief+comb-.029*nearBed);
      }`
        : ""
    }
    vec3 outgoingLight=${
      snow
        ? "shadeSnow(diffuseColor.rgb,lookN,lookV,roughnessFactor,lookSun,lookAO,sparkle)"
        : "landscape(diffuseColor.rgb,lookN,lookV,roughnessFactor,metalnessFactor,lookSun,lookAO)"
    };
    ${terrain ? "outgoingLight+=bankReturn*diffuseColor.rgb*lookAO;" : ""}
    outgoingLight=distanceAir(outgoingLight+totalEmissiveRadiance,lookWorld);
    // Glass uses alpha compositing. Skip the stock transmission buffer read.
    #undef USE_TRANSMISSION
  `;
  return { common, light };
}

// The compiler needs the same defines, geometry flags and hooks as a draw.
// Templates never draw, so they can omit the world textures and live pose.
function materialPass(low: boolean, resources?: {
  grain: ReturnType<typeof grains>;
  banks: T.DataTexture;
  contact: ReturnType<typeof skiContact>;
  body: ReturnType<typeof riderLight>;
}) {
  const uniforms = {
    ...airUniforms,
    ...skyUniforms,
    snowGrain: { value: resources?.grain },
    skiBase: resources?.contact.uniform,
  };
  const installed = new Map<T.Material, () => void>();
  const depths = new Map<T.Material, T.MeshDepthMaterial>();
  function prepare(material: T.Material, moving: boolean) {
    if (installed.has(material)) return;
    if (!(
      material instanceof T.MeshStandardMaterial ||
      material instanceof T.MeshLambertMaterial
    ))
      return;
    const kind = kindOf(material.userData.lookKind);
    // The ski topsheet and edge use the same gear lobe. The stock clearcoat
    // accumulation is replaced below. Keep its unused define out of the key.
    const ski = material instanceof T.MeshPhysicalMaterial && material.defines?.RIDER_SKI === 1 &&
      (kind === "plastic" || kind === "metal") && material.onBeforeCompile === T.Material.prototype.onBeforeCompile;
    const clearcoat = ski ? material.clearcoat : undefined;
    if (ski) material.clearcoat = 0;
    const cloth = moving && kind === "fabric";
    const groomed = kind === "snow" &&
      !!(material.userData.groomed || material.userData.lookCut);
    const terrain =
      groomed || (kind === "snow" && material.userData.lookTerrain === true);
    const compile = material.onBeforeCompile;
    const cache = material.customProgramCacheKey;
    const key = cache.call(material);
    // A material opts in with userData.lookDepth when its hook moves vertices or cuts alpha
    // and is safe to run in a depth shader. Other hooks read varyings a depth shader lacks.
    if (
      compile !== T.Material.prototype.onBeforeCompile &&
      material.userData.lookDepth
    ) {
      const depth = new T.MeshDepthMaterial();
      depth.onBeforeCompile = (shader, renderer) =>
        compile.call(material, shader, renderer);
      depth.customProgramCacheKey = () => "alpine-depth:" + key;
      depths.set(material, depth);
    }
    installed.set(material, () => {
      if (clearcoat !== undefined && material instanceof T.MeshPhysicalMaterial)
        material.clearcoat = clearcoat;
      material.onBeforeCompile = compile;
      material.customProgramCacheKey = cache;
      material.needsUpdate = true;
    });
    material.customProgramCacheKey = () =>
      [key, "alpine", ski ? "ski" : kind, groomed, terrain, low, cloth].join(":");
    material.onBeforeCompile = (shader, renderer) => {
      compile.call(material, shader, renderer);
      Object.assign(shader.uniforms, uniforms);
      if (ski) {
        const [floor, f0] = finishes[kind];
        shader.uniforms.skiFinish = { value: new T.Vector2(floor, f0) };
      }
      if (cloth && resources) shader.uniforms.riderCapsules = resources.body.uniform;
      if (terrain && resources) {
        const { banks, grain } = resources;
        shader.uniforms.bankField = { value: banks };
        shader.uniforms.snowRelief = { value: grain.relief };
        shader.uniforms.snowShards = { value: grain.shards };
      }
      // mvPosition includes instancing, morphs, wind and the current bone pose.
      shader.vertexShader =
        "varying vec3 lookWorld;\n" +
        (cloth ? riderVertex : "") +
        (groomed ? "attribute vec4 groom, cut, bed;\n" : "") +
        (terrain ? "varying vec4 pisteGroom, pisteCut, pisteBed;\n" : "") +
        shader.vertexShader
          .replace("void main()", (terrain ? bankVertex : "") + "\nvoid main()")
          .replace(
            "#include <project_vertex>",
            `
          #include <project_vertex>
          lookWorld=cameraPosition+(vec4(mvPosition.xyz,0.)*viewMatrix).xyz;
          ${cloth ? "bodyAccess=openHemisphere(lookWorld,normalize((vec4(transformedNormal,0.)*viewMatrix).xyz));" : ""}
          ${
            terrain
              ? `
            ${
              groomed
                ? "pisteGroom=groom; pisteCut=cut; pisteBed=bed;"
                : "pisteGroom=powderCoordinates(lookWorld.xz); pisteCut=vec4(0.); pisteBed=vec4(0.);"
            }
            bankFlux=bankIrradiance(lookWorld,normalize((vec4(transformedNormal,0.)*viewMatrix).xyz));`
              : ""
          }
        `,
          );
      // Our BRDF replaces Three's lighting and shadow functions entirely.
      // Compile only the declarations used by the custom comparison taps.
      const source = shader.fragmentShader
        .replace("#include <lights_pars_begin>", "")
        .replace("#include <lights_physical_pars_fragment>", "")
        .replace("#include <lights_lambert_pars_fragment>", "")
        .replace(
          "#include <shadowmap_pars_fragment>",
          `
          #if defined(USE_SHADOWMAP) && NUM_DIR_LIGHT_SHADOWS > 0 && defined(SHADOWMAP_TYPE_PCF)
            uniform highp sampler2DShadow directionalShadowMap[NUM_DIR_LIGHT_SHADOWS];
            varying vec4 vDirectionalShadowCoord[NUM_DIR_LIGHT_SHADOWS];
          #endif`,
        );
      const start = source.indexOf("#include <emissivemap_fragment>");
      const end = source.indexOf("#include <opaque_fragment>");
      if (start < 0 || end <= start)
        throw Error("Incompatible Three material shader");
      const { common, light } = fragment(kind, terrain, low, cloth, ski);
      shader.fragmentShader = (
        source.slice(0, start) +
        "#include <emissivemap_fragment>\n" +
        light +
        source.slice(end)
      ).replace("void main()", (groomed ? "#define PISTE_ATTRIBUTES\n" : "") + common + "\nvoid main()");
    };
    material.needsUpdate = true;
  }

  return { prepare, installed, depths };
}

// Hold the template references until the real materials acquire their programs.
// Three releases a linked program when the last material using it is disposed.
export function startPrograms(renderer: T.WebGLRenderer, rider: T.Object3D, low: boolean,
  tag: (scene: T.Scene, rider: T.Group) => () => void) {
  const scene = new T.Scene();
  const sun = createSun(scene, low);
  const { prepare, depths } = materialPass(low);
  const models = new T.Group();
  const copies = new Map<T.Material, T.Material>();
  function template(material: T.Material, moving: boolean) {
    const existing = copies.get(material);
    if (existing) return existing;
    const copy = material.clone();
    // MeshPhysicalMaterial.copy resets the garment and equipment defines.
    if (copy instanceof T.MeshStandardMaterial && material instanceof T.MeshStandardMaterial)
      copy.defines = { ...material.defines };
    copy.onBeforeCompile = material.onBeforeCompile;
    copy.customProgramCacheKey = material.customProgramCacheKey;
    copies.set(material, copy);
    prepare(copy, moving);
    return copy;
  }
  rider.traverse((mesh) => {
    if (!(mesh instanceof T.Mesh)) return;
    const proxy = mesh.clone(false);
    proxy.material = Array.isArray(mesh.material)
      ? mesh.material.map((m) => template(m, true))
      : template(mesh.material, true);
    models.add(proxy);
  });
  scene.add(models);
  const geometry = new T.PlaneGeometry();
  for (const material of Object.values(park)) {
    const copy = template(material, false);
    if (material !== park.glass) scene.add(new T.Mesh(geometry, copy));
    // The moving lift uses the same three layers as cabin() in piste/lift.
    if (material === park.snow || material === park.paint || material === park.glass) {
      const lift = new T.InstancedMesh(geometry, copy, 0);
      lift.userData.lookMoving = true;
      scene.add(lift);
    }
  }
  // Compile the static crown variants while their actual buffers are unpacked.
  // The placeholders only supply texture types. No template reaches a draw.
  const trees = conifers(new T.DataTexture(), new T.DataTexture());
  for (const mat of Object.values(trees)) {
    if (!(mat instanceof T.MeshStandardMaterial) || mat === trees.blanket) continue;
    prepare(mat, false);
    const tree = new T.InstancedMesh(geometry, mat, 0);
    if (mat === trees.brush) tree.instanceMatrix.setUsage(T.DynamicDrawUsage);
    scene.add(tree);
  }
  const release = tag(scene, models);
  const { enabled, type } = renderer.shadowMap;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  try {
    void renderer.compileAsync(scene, new T.PerspectiveCamera());
  } finally {
    renderer.shadowMap.enabled = enabled;
    renderer.shadowMap.type = type;
  }
  return () => {
    release();
    sun.dispose();
    geometry.dispose();
    for (const material of copies.values()) material.dispose();
    for (const material of Object.values(trees))
      if (material instanceof T.MeshStandardMaterial) material.dispose();
    for (const depth of depths.values()) depth.dispose();
  };
}

// On first use Three reads the program and both shader logs even on
// success. Populate its uniform and attribute cache for completed links.
// Leave pending or failed programs to Three's full diagnostic path.
function warmBindings(renderer: T.WebGLRenderer) {
  const gl = renderer.getContext();
  const parallel = gl.getExtension("KHR_parallel_shader_compile");
  const debug = renderer.debug;
  if (!parallel || !debug.checkShaderErrors || debug.onShaderError) return;
  debug.checkShaderErrors = false;
  try {
    for (const entry of renderer.info.programs ?? []) {
      const handle = entry.program;
      if (handle instanceof WebGLProgram &&
          gl.getProgramParameter(handle, parallel.COMPLETION_STATUS_KHR) &&
          gl.getProgramParameter(handle, gl.LINK_STATUS)) entry.getUniforms();
    }
  } finally {
    debug.checkShaderErrors = true;
  }
}

// WebGL queues links on the driver while the browser decodes WebP on upload.
// A single large batch fills the transfer queue and blocks the next image.
// Keep the original scene as the light source, including for hidden meshes.
function compileScene(renderer: T.WebGLRenderer, scene: T.Scene, camera: T.Camera, textures: Set<T.Texture>) {
  const images = [...textures].filter((t): t is T.Texture<HTMLImageElement> => t.image instanceof HTMLImageElement);
  const known = new Set(textures);
  const checked = new Set<T.Material>();
  let next = 0;
  for (const child of scene.children) {
    if (child instanceof T.Light) continue; // Already included via targetScene.
    const before = renderer.info.programs?.length ?? 0;
    const materials = renderer.compile(child, camera, scene);
    // Custom hooks add maps like frost and granite faults during compile.
    // Queue those decodes alongside the remaining links, before first use.
    for (const material of materials) {
      if (checked.has(material)) continue;
      checked.add(material);
      const state = renderer.properties.get(material) as { uniforms?: Record<string, T.IUniform> };
      for (const { value } of Object.values(state.uniforms ?? {})) {
        if (!(value instanceof T.Texture && value.image instanceof HTMLImageElement) || known.has(value)) continue;
        known.add(value);
        textures.add(value);
        images.push(value);
      }
    }
    const links = (renderer.info.programs?.length ?? 0) - before;
    if (!links || next === images.length) continue;
    renderer.getContext().flush();
    // The panorama group links several small programs at once. Queue the
    // piste immediately behind them before uploading the panorama maps.
    if (!(child instanceof T.Mesh)) continue;
    // Overlap each heavier mesh link with about two 1K maps on the Radeon.
    // This only changes order. All remaining maps upload before play.
    let pixels = links * 2_300_000;
    while (pixels > 0 && next < images.length) {
      const map = images[next++];
      pixels -= map.image.width * map.image.height;
      renderer.initTexture(map);
      textures.delete(map);
    }
  }
  for (const map of textures) renderer.initTexture(map);
}

export function createLighting(scene: T.Scene, low: boolean) {
  const sun = createSun(scene, low);
  const grain = grains();
  const banks = bankField(scene);
  const contact = skiContact();
  const body = riderLight();
  const { prepare, installed, depths } = materialPass(low, { grain, banks, contact, body });
  const casters = new Map<T.Mesh, () => void>();
  let rider: T.Object3D | undefined;

  function install(object: T.Object3D, moving = false) {
    if (moving) {
      rider = object;
      contact.bind(object);
      body.bind(object);
    }
    if (!moving) sun.invalidate();
    object.traverse((mesh) => {
      if (!(mesh instanceof T.Mesh)) return;
      const material = mesh.material;
      if (Array.isArray(material)) material.forEach((m) => prepare(m, moving));
      else prepare(material, moving);
      const cast = mesh.castShadow;
      if (!cast && (Array.isArray(material) || !material.userData.groomed))
        return;
      if (casters.has(mesh)) return;
      const mask = mesh.layers.mask;
      const intersects = mesh.intersectsFrustum;
      // Piste chunks are 260 m wide but only 100 m long. Their bounding
      // spheres admit several complete sectors behind a small sun camera.
      if (
        !Array.isArray(material) &&
        material.userData.groomed &&
        mesh.geometry.hasAttribute("groom")
      ) {
        mesh.geometry.computeBoundingBox();
        const bounds = mesh.geometry.boundingBox!;
        const world = new T.Box3();
        mesh.intersectsFrustum = function (frustum) {
          return frustum.intersectsBox(
            world.copy(bounds).applyMatrix4(this.matrixWorld),
          );
        };
      }
      const custom = mesh.customDepthMaterial;
      const before = mesh.onBeforeShadow;
      casters.set(mesh, () => {
        mesh.castShadow = cast;
        mesh.layers.mask = mask;
        mesh.intersectsFrustum = intersects;
        mesh.customDepthMaterial = custom;
        mesh.onBeforeShadow = before;
      });
      mesh.castShadow = true;
      mesh.layers.enable(moving ? movingLayer : landscapeLayer);
      if (!Array.isArray(material)) {
        mesh.customDepthMaterial = custom ?? depths.get(material);
        // Three substitutes the visible alpha test (or .5 for coverage).
        // Preserve a dedicated depth cutoff for fine branches and nets.
        const cutoff = custom?.alphaTest || material.alphaTest;
        if (material.alphaToCoverage || cutoff !== material.alphaTest) {
          mesh.onBeforeShadow = function (...args) {
            args[5].alphaTest = cutoff;
            before.apply(this, args);
          };
        }
      }
    });
  }
  install(scene);
  // Wait for the lens to chain its material hooks before compiling the scene.
  const before = scene.onBeforeRender;
  const warm: typeof before = function (this: T.Scene, ...args) {
    scene.onBeforeRender = before;
    before.apply(this, args);
    // Compile traverses hidden meshes in Three r187. It skips buffer uploads.
    // Submit each geometry with zero instances once, including the index that
    // Three only binds after selecting a program. No vertices reach the GPU.
    const renderer = args[0];
    const geometry = new Set<T.BufferGeometry>();
    const pools: [T.InstancedMesh, number, T.Material | T.Material[]][] = [];
    const active = new Set<T.Material>();
    scene.traverseVisible((node) => {
      if (node instanceof T.Mesh) for (const mat of [node.material].flat()) active.add(mat);
    });
    const later = new Set<T.Texture>();
    const textures = new Set<T.Texture>();
    const uniforms = new Set<T.Texture>();
    scene.traverse((node) => {
      if (!(node instanceof T.Mesh)) return;
      if (!node.morphTargetInfluences) geometry.add(node.geometry);
      if (!node.visible && node instanceof T.InstancedMesh)
        pools.push([node, node.count, node.material]);
      for (const material of [node.material].flat()) {
        for (const value of Object.values(material))
          if (value instanceof T.Texture && value.image)
            (active.has(material) ? textures : later).add(value);
        // The panorama and spray maps live in uniforms. Spray turbulence
        // first draws after push-off. Leave render target attachments alone.
        if (material instanceof T.ShaderMaterial)
          for (const { value } of Object.values(material.uniforms))
            if (value instanceof T.DataTexture ||
                (value instanceof T.Texture && value.image instanceof HTMLImageElement)) uniforms.add(value);
      }
    });
    for (const texture of uniforms) textures.add(texture);
    for (const texture of textures) later.delete(texture);
    // Three.compile traverses shadow-only proxies too. They never use a
    // colour program. Keep their geometry and the actual shadow draws.
    const shadows: [T.Mesh, T.Material | T.Material[]][] = [];
    scene.traverse((node) => {
      if (node instanceof T.Mesh && !node.layers.test(args[2].layers) && node.castShadow) {
        shadows.push([node, node.material]);
        node.material = [];
      }
    });
    try {
      compileScene(renderer, scene, args[2], textures);
    } finally {
      for (const [node, material] of shadows) node.material = material;
    }
    const upload = new T.Group();
    const material = new T.RawShaderMaterial({
      vertexShader: "attribute vec3 position; void main(){gl_Position=vec4(position,1.);}",
      fragmentShader: "void main(){gl_FragColor=vec4(0.);}",
    });
    for (const buffer of geometry) {
      const mesh = new T.InstancedMesh(buffer, material, 0);
      mesh.frustumCulled = false;
      upload.add(mesh);
    }
    scene.add(upload);
    // Include hidden maps before autoplay can start, even without a title frame.
    for (const texture of later) renderer.initTexture(texture);
    warmBindings(renderer);
    // A hidden instance pool also needs its vertex buffers. Draw one empty
    // instance in this first frame, then hide the pool again.
    const empty = new T.Matrix4().makeScale(0, 0, 0);
    for (const [pool] of pools) {
      if ([pool.material].flat().some((m) => Object.values(m).some((v) => v instanceof T.Texture && later.has(v)))) {
        pool.material = material;
        pool.count = 0;
        pool.visible = true;
        continue;
      }
      pool.setMatrixAt(0, empty);
      pool.instanceMatrix.needsUpdate = true;
      pool.count = 1;
      pool.visible = true;
    }
    const after = scene.onAfterRender;
    scene.onAfterRender = function (this: T.Scene, ...rest) {
      scene.onAfterRender = after;
      scene.remove(upload);
      for (const node of upload.children) (node as T.InstancedMesh).dispose();
      material.dispose();
      after.apply(this, rest);
      for (const [pool, count, original] of pools) {
        pool.material = original;
        pool.count = count;
        pool.visible = false;
      }
    };
  };
  scene.onBeforeRender = warm;
  return {
    install,
    update(camera: T.Camera, _dt: number) {
      contact.update();
      body.update();
      sun.update(camera, rider);
    },
    dispose() {
      if (scene.onBeforeRender === warm) scene.onBeforeRender = before;
      sun.dispose();
      for (const restore of casters.values()) restore();
      for (const restore of installed.values()) restore();
      for (const depth of depths.values()) depth.dispose();
      grain.dispose();
      banks.dispose();
    },
  };
}
