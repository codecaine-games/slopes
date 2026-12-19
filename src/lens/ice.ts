import * as T from 'three'
import { sunDir } from '../lighting/sun'
import { openings } from './shafts'

// A small, repeating volume of windborne facets. The fade finishes inside
// the cell on all axes, so no point jumps when the camera overtakes it.
export function diamondDust(size: T.Vector2) {
  const geometry = new T.BufferGeometry()
  const seeds = new Uint16Array(12000 * 3)
  let seed = 2647
  for (let i = 0; i < seeds.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    seeds[i] = seed >>> 16
  }
  geometry.setAttribute('position', new T.Uint16BufferAttribute(seeds, 3, true))
  const uniforms = {
    airMap: { value: null as T.DepthTexture | null },
    shadowMatrix: { value: new T.Matrix4() },
    size: { value: size },
    sunDir: { value: sunDir },
    layer: { value: new T.Vector4() },
    forest: { value: 0 },
    age: { value: 0 },
  }
  const material = new T.ShaderMaterial({
    name: 'Diamond dust',
    uniforms,
    transparent: true,
    depthWrite: false,
    blending: T.AdditiveBlending,
    vertexShader: /* glsl */ `
      uniform highp sampler2DShadow airMap;
      uniform mat4 shadowMatrix;
      uniform float age,forest;
      uniform vec4 layer;
      uniform vec2 size;
      uniform vec3 sunDir;
      varying float spark;
      ${openings}
      void main(){
        vec3 drift=age*vec3(.56,-.082,.14);
        // Share the point budget between nearby flakes and suspended
        // facets farther down the same sunlit columns as the march.
        bool distant=(gl_VertexID&3)==0;
        float scale=distant?2.65:1.;
        vec3 cell=vec3(30.,13.,30.)*scale;
        vec3 offset=mod(cell*position+drift-cameraPosition+.5*cell,cell)-.5*cell;
        // Trade one in eight distant seeds for facets in the narrow
        // gaps. Use world coordinates and fade before each wrap.
        float station=layer.z-layer.w;
        bool apron=layer.w>-49.;
        bool selected=(gl_VertexID&31)==0;
        bool inGap=selected && (apron || (station>510. && station<639.));
        float weight=0.;
        if(inGap){
          int id=gl_VertexID>>5;
          vec4 gap=gapAtGrade(apron?apronGaps[id%5]:pineGaps[id%7]);
          vec3 local=fract(position+age*vec3(.04,-.05,.12))-.5;
          float x=gap.z+local.x*14.;
          vec3 p=vec3(x,gap.y+x*sunDir.y/sunDir.x+local.y*1.6,x-gap.x+local.z);
          offset=p-cameraPosition;
          weight=1.-smoothstep(.22,.5,max(abs(local.x),max(abs(local.y),abs(local.z))));
        }
        float d=length(offset);
        vec3 dir=offset/max(.01,d);
        vec3 p=cameraPosition+offset;
        vec2 facet=fract(position.xy*37.+position.zz*19.);
        float flash=cos(84.*position.z+age*(2.+2.*facet.x)+dot(dir,vec3(5.,-4.,3.)));
        float r=d/scale;
        float fade=smoothstep(2.,5.,r)*(1.-smoothstep(10.,15.,r));
        float h=layer.y+offset.y-layer.x*offset.z;
        fade*=(1.-smoothstep(4.,6.5,abs(offset.y)/scale))*(1.-smoothstep(2.,6.,h/scale));
        spark=fade*forest*smoothstep(.66,1.,flash)*smoothstep(0.,.62,dot(dir,sunDir));
        if(inGap){
          float path=smoothstep(9.,18.,d)*(1.-smoothstep(44.,54.,d));
          float above=smoothstep(1.,3.,h-d*(apron?.07:.12));
          spark=.27*weight*forest*path*above*smoothstep(.48,.98,flash);
        }
        if(selected){
          float edge=min(abs(layer.w+49.),abs(abs(station-574.5)-64.5));
          spark*=smoothstep(0.,3.,edge);
        }
        gl_Position=projectionMatrix*viewMatrix*vec4(p,1.);
        gl_PointSize=clamp((2.7+3.2*facet.y)*size.y/900.*10./max(4.,r),2.,6.);
        if(inGap) gl_PointSize=3.3*size.y/900.;
        if(spark<.005 || gl_Position.w<0.) {
          gl_Position=vec4(2.,2.,2.,1.);
          return;
        }
        // Facets shine only inside a lit gap between tree shadows.
        vec3 uv=(shadowMatrix*vec4(p,1.)).xyz;
        if(inGap){
          spark*=textureLod(airMap,uv,0.);
          return;
        }
        vec2 travel=(mat3(shadowMatrix)*dir).xy;
        vec3 side=vec3((2./176.)*vec2(-travel.y,travel.x)/max(1.e-6,length(travel)),0.);
        float gap=1.-min(textureLod(airMap,uv+side,0.),textureLod(airMap,uv-side,0.));
        spark*=textureLod(airMap,uv,0.)*gap;
      }
    `,
    fragmentShader: /* glsl */ `
      varying float spark;
      void main(){
        vec2 q=2.*gl_PointCoord-1.;
        float energy=spark*exp(-5.*dot(q,q));
        gl_FragColor=vec4(6.4,6.2,5.9,energy);
      }
    `,
  })
  const points = new T.Points(geometry, material)
  points.frustumCulled = false
  points.name = material.name
  return {
    attach(scene: T.Scene, light?: T.DirectionalLight) {
      points.removeFromParent()
      if (!light) return
      uniforms.shadowMatrix.value = light.shadow.matrix
      points.onBeforeRender = () => {
        uniforms.airMap.value = light.shadow.map?.depthTexture ?? null
      }
      scene.add(points)
    },
    update(age: number, forest: number, layer: T.Vector4) {
      uniforms.layer.value = layer
      uniforms.age.value = age
      uniforms.forest.value = forest
      points.visible = forest > 0
    },
    dispose() {
      points.removeFromParent()
      material.dispose()
      geometry.dispose()
    },
  }
}
