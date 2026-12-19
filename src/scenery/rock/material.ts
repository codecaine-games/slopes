import * as T from 'three'
import { sunDir } from '../../lighting/sun'
import { faults, mineral, reliefMap } from './assets'

// Adapted from The Last Ride's stoneScans. Project the registered scan on
// three planes at 1.2 m per repeat. Reorient the slopes before blending.
export function rockMaterial() {
  const stone = new T.MeshStandardMaterial({ map: mineral, normalMap: reliefMap, roughness: 0.88 })
  stone.userData.lookKind = 'stone'
  stone.shadowSide = T.BackSide
  stone.onBeforeCompile = (shader) => {
    shader.uniforms.stoneSun = { value: sunDir }
    shader.uniforms.faults = { value: faults }
    const channel = 'varying vec3 veinPoint; varying vec2 cavity; varying float crag; varying float boulder;\n'
    shader.vertexShader =
      channel +
      shader.vertexShader.replace(
        '#include <begin_vertex>',
        `#include <begin_vertex>
       veinPoint = (modelMatrix * vec4(position,1.)).xyz;
       // Cliff beds have unshifted heights. Placed blocks use +6, tall ones +9.
       boulder = step(4.,uv.y);
       crag = step(7.5,uv.y);
       cavity = vec2(uv.x,uv.y-6.*boulder-3.*crag);`,
      )
    shader.fragmentShader =
      channel +
      `
      uniform vec3 stoneSun;
      uniform sampler2D faults;
      vec3 mineralSample(sampler2D scan, vec3 p, vec3 w) {
        return w.x*texture2D(scan,p.zy).rgb + w.y*texture2D(scan,p.xz).rgb
             + w.z*texture2D(scan,p.xy).rgb;
      }
    ` +
      shader.fragmentShader
        .replace(
          '#include <map_fragment>',
          `
        vec3 plane = normalize(cross(dFdx(vViewPosition),dFdy(vViewPosition))*mat3(viewMatrix));
        vec3 smoothFace = normalize((vec4(vNormal,0.)*viewMatrix).xyz);
        vec3 face = normalize(mix(smoothFace,plane,.62+.15*crag));
        vec3 w = pow(abs(normalize(mix(smoothFace,plane,.18))),vec3(5.));
        w /= dot(w,vec3(1.));
        vec3 q = veinPoint / 1.20;
        vec3 rock = mineralSample(map,q,w);
        vec3 bed = q;
        bed.y += .23*bed.x-.17*bed.z;
        float quartz = mineralSample(map,bed*.31+vec3(.35,.56,.9),w).r;
        float wall = smoothstep(68.,76.,abs(veinPoint.x));
        // At cliff distance use a single oblique projection for each
        // broad band. Keep three projections for the close scan and relief.
        vec2 strike = vec2(q.z+.71*q.x,bed.y);
        vec3 mass = texture2D(map,strike*.061).rgb;
        float layer = texture2D(map,strike*vec2(.12,.56)).r;
        float grit = mineralSample(map,q*2.57,w).g;
        float flake = texture2D(map,(q.xy+q.z*vec2(.61,.38))*6.12).g;
        float seam = 1.-smoothstep(.053,.114,quartz+.24*(grit-.15));
        float pockets = max(seam,1.-smoothstep(.052,.11,rock.g));
        float ledge = smoothstep(.32,.83,face.y + .29*(grit-.16));
        // Water darkens and polishes streaks down the face below each cap.
        float channel = texture2D(map,vec2(q.x+.59*q.z,q.y*.085)*1.32).r;
        float wet = smoothstep(.17,.43,cavity.y)*(1.-ledge)
                  * smoothstep(.195,.267,channel+.32*(quartz-.15)+.034*pockets);
        float colony = texture2D(map,vec2(q.z-.79*q.x,q.y)*.62+rock.rg*.17).r;
        float crust = smoothstep(.223,.248,colony+.68*(quartz-.16)+.28*(flake-.15))
                    * smoothstep(-.57,.44,dot(face,stoneSun)+.22*face.y)*(1.-wet);
        vec3 lichen = mix(vec3(.16,.19,.065),vec3(.355,.348,.165),smoothstep(.095,.217,grit));
        // The decoded scan averages (.182,.154,.128) linear. Neutralise
        // its ochre cast and centre clean feldspar around .35 reflectance.
        vec3 balance = vec3(1.92,2.27,2.72);
        vec3 pigment = rock * balance * (.57+2.8*grit);
        pigment = mix(pigment,lichen*(.61+2.6*flake),crust*.79);
        // Long breaks and short cross joints share a relief and an
        // occlusion field. Read slopes in each projection before blending.
        vec3 tile = bed * mix(.151,.069,wall);
        vec3 fx = texture2D(faults,tile.zy).rgb;
        vec3 fy = texture2D(faults,tile.xz).rgb;
        vec3 fz = texture2D(faults,tile.xy).rgb;
        float exposed = dot(w,vec3(fx.b,fy.b,fz.b));
        float joint = 1.-smoothstep(.22,.54,exposed);
        float split = max(wall,crag);
        vec3 strata = mass * balance * (.13 + 3.52*layer + 1.03*grit);
        pigment = mix(pigment,strata,wall*.79);
        // Lighter feldspar on intact arrises, low return in wet seams.
        pigment *= mix(1.,clamp(1.96*exposed-.22,.18,1.65),.24+.48*split);
        pigment *= 1.+crag*(.04-.19*crust+.71*(quartz-.17));
        pigment *= mix(vec3(1.),vec3(1.,.97,.93),crag);
        wet = max(wet,joint*smoothstep(.155,.245,channel)*(.16+.6*split));
        // Wet joints freeze in shade. A broken crust catches on the
        // windward arris, leaving the polished stone visible below.
        float ice = crag*joint*smoothstep(.11,.42,wet)*(1.-smoothstep(.03,.54,dot(face,stoneSun)));
        float rime = crag*smoothstep(.34,.83,face.z-.42*face.x)*smoothstep(.24,.58,cavity.y)
                   * smoothstep(.225,.295,quartz+.11*joint+.4*(flake-.15));
        pigment = mix(pigment,vec3(.31,.43,.51),ice*.74);
        float occlusion = cavity.x*(1.-.37*pockets)*(.76+.24*smoothstep(-.1,.17,cavity.y));
        // Preserve the colour variation but keep the clean rock in the
        // granite range before applying contact and water darkening.
        pigment = mix(pigment,clamp(pigment,.25,.45),.46*crag);
        pigment *= occlusion*(1.-.29*wet);
        float shelf = mix(smoothFace.y,face.y,.39) + .22*seam + .98*(grit-.16) + .72*(quartz-.16);
        float rim = (1.-.56*crag)*smoothstep(.32,.66,cavity.y) * smoothstep(.13,.25,quartz+.37*(grit-.16));
        float powder = smoothstep(.39,.67,shelf+.54*(rock.g-.15)+wall*(1.52*(layer-.15)+.025)
                      +.18*joint*split+.39*rim);
        // Light powder clings to the protected face just below a cornice.
        // The darkest strip under the lip remains visible through it.
        float drift = smoothstep(.22,.49,cavity.y)*(1.-smoothstep(.66,.99,cavity.x));
        powder = max(powder,drift*smoothstep(.113,.237,grit+.34*joint+.51*(flake-.15))*.77);
        powder *= smoothstep(.015,.155,cavity.y);
        // The cap has a real rolled underside. On boulders only shallow
        // fracture shelves can hold additional powder, never a sheer wall.
        powder *= mix(1.,smoothstep(.766,.9,plane.y),boulder);
        pigment *= mix(vec3(1.),vec3(.68,.61,.55),boulder);
        pigment = mix(pigment,vec3(.66,.73,.83)*cavity.x,rime*.78);
        diffuseColor.rgb *= mix(pigment,vec3(.78,.83,.89)*sqrt(cavity.x),powder);
      `,
        )
        .replace(
          '#include <roughnessmap_fragment>',
          `
        float roughnessFactor = mix(roughness-.22*smoothstep(.12,.24,quartz),.98,max(crust,pockets));
        roughnessFactor = mix(roughnessFactor,.5,wet*(1.-.83*wall));
        roughnessFactor = mix(roughnessFactor,.24,ice);
        roughnessFactor = mix(roughnessFactor,.82,max(powder,rime));
      `,
        )
        .replace(
          '#include <normal_fragment_maps>',
          `
        vec2 rx = texture2D(normalMap,q.zy).xy*2.-1.;
        vec2 ry = texture2D(normalMap,q.xz).xy*2.-1.;
        vec2 rz = texture2D(normalMap,q.xy).xy*2.-1.;
        vec3 gradient = w.x*vec3(0.,rx.y,rx.x)+w.y*vec3(ry.x,0.,ry.y)+w.z*vec3(rz,0.);
        // Keep fractured normals at distance when the fine map mips out.
        vec2 gx = fx.rg-.5, gy = fy.rg-.5, gz = fz.rg-.5;
        vec3 breaks = w.x*vec3(0.,gx.y,gx.x)+w.y*vec3(gy.x,0.,gy.y)+w.z*vec3(gz,0.);
        gradient += breaks * mix(1.5,2.54,split);
        gradient -= face*dot(gradient,face);
        normal = normalize(mat3(viewMatrix)*(face+gradient*mix(1.14,.12,powder)));
      `,
        )
  }
  return stone
}

// Share one terrain shader between the two batches. A negative row selects
// the baked cap vertices. A nonnegative row selects a run of instanced drifts.
export function capMaterial(drift?: { table: T.DataTexture; first: { value: number } }) {
  const cap = new T.MeshStandardMaterial({ color: 0xf9fcff, roughness: 0.84 })
  cap.userData.lookKind = 'snow'
  cap.userData.lookTerrain = true
  cap.shadowSide = T.BackSide
  cap.onBeforeCompile = function snowCap(shader) {
    shader.uniforms.driftRows = { value: drift?.table ?? null }
    shader.uniforms.firstDrift = drift?.first ?? { value: -1 }
    const channel = 'varying float capAO;\n'
    shader.vertexShader =
      channel +
      `
      uniform highp sampler2D driftRows;
      uniform int firstDrift;
    ` +
      shader.vertexShader
        .replace(
          '#include <beginnormal_vertex>',
          `
          #include <beginnormal_vertex>
          vec4 bank = vec4(position,1.);
          capAO = uv.x;
          if (firstDrift >= 0) {
            ivec2 cell = ivec2(2 * gl_VertexID, firstDrift + gl_InstanceID);
            bank = texelFetch(driftRows,cell,0);
            vec4 slope = texelFetch(driftRows,cell + ivec2(1,0),0);
            objectNormal = slope.xyz;
            capAO = slope.w;
          }
        `,
        )
        .replace('#include <begin_vertex>', 'vec3 transformed = bank.xyz;')
    // Only the lighting wrapper supplies powder coordinates and relief.
    // The drifts and cliff aprons use ground coordinates. Mark caps
    // in the unused bed channel so the lip can use its own projection.
    if (cap.onBeforeCompile !== snowCap) {
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
          if (firstDrift >= 0) {
            pisteGroom.w *= bank.w;
          } else {
            pisteBed.w = step(.01,uv.y);
          }
        `,
      )
      // Blend three projections on the rounded lip. Keep each texture
      // gradient in its own plane before projecting onto the tangent.
      shader.fragmentShader = shader.fragmentShader.replace(
        '#include <normal_fragment_maps>',
        `
          #include <normal_fragment_maps>
          vec3 face = normalize((vec4(normal,0.)*viewMatrix).xyz);
          if (firstDrift < 0) {
            vec3 w = face*face;
            w *= w;
            w /= dot(w,vec3(1.));
            vec3 q = lookWorld*3.6;
            vec3 x = texture2D(snowRelief,q.zy).rgb-.5;
            vec3 y = texture2D(snowRelief,q.xz).rgb-.5;
            vec3 z = texture2D(snowRelief,q.xy).rgb-.5;
            vec3 grad = w.x*vec3(0.,x.y,x.x)+w.y*vec3(y.x,0.,y.y)+w.z*vec3(z.x,z.y,0.);
            diffuseColor.rgb *= 1.+.57*dot(w,vec3(x.z,y.z,z.z));
            grad -= face*dot(grad,face);
            normal = normalize(normal+mat3(viewMatrix)*grad*.42);
          }
          // The shared groomSnow pass adds a second, horizontal projection.
          // Retain it on banks and aprons. On the caps supply the original
          // bed normal for bank light, with no piste grooves.
          #define groomSnow(p,v,d,n,a,r,g,b,c) if (firstDrift >= 0 || pisteBed.w < .5) { groomSnow(p,v,d,n,a,r,g,b,c); } else { b = face; c = 0.; }
        `,
      )
    }
    shader.fragmentShader =
      channel +
      'uniform int firstDrift;\n' +
      shader.fragmentShader.replace(
        '#include <color_fragment>',
        `
        #include <color_fragment>
        float up = (vec4(vNormal,0.)*viewMatrix).y;
        diffuseColor.rgb *= capAO*(firstDrift >= 0 ? 1. : mix(.4,.77,smoothstep(-.75,.07,up)));
      `,
      )
  }
  return cap
}
