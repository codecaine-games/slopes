import * as T from 'three'
import { center, ground, pisteWidth } from '../course'
import { grade } from '../layouts'
import { depth } from './occlusion'

// The middle landscape cascade covers 88 m on either side of its centre.
// Leave room for the cached light to lag the camera by 20 m.
export function airLight(scene: T.Scene) {
  return scene.children.find(
    (child): child is T.DirectionalLight =>
      child instanceof T.DirectionalLight && child.castShadow && child.shadow.camera.right === 88,
  )
}

// Approximate the layer of blowing crystals by the local grade, even over
// a bank or in the air. A wide, exposed piste has no canopy to shed snow.
export function treeAir(camera: T.Camera, sun: T.Vector3, frustum: T.Vector2, layer: T.Vector4) {
  const { x, y, z } = camera.position
  const s = -z
  // Follow the entrance and exit of the pine belt at the start of
  // the march. The camera sees beneath the canopy before reaching it.
  const edge = (s > 510 && s < 605) || (s > 903 && s < 1050)
  // The first visible gap is 31 m beyond the open bowl. Ease back
  // to the usual 17 m sample as the rider reaches the forest.
  const ahead = edge ? T.MathUtils.clamp(31 - (s - 546) * 0.6, 17, 31) : 0
  const width = pisteWidth(s + ahead)
  const forest = 1 - T.MathUtils.smoothstep(width, 12, 21)
  const facing = Math.abs(sun.x) * frustum.x + Math.abs(sun.y) * frustum.y - sun.z
  if (!forest || facing <= 0) return 0
  const surface = ground(center(s), s)
  const localGrade = (surface - ground(center(s + 24), s + 24)) / 24
  layer.set(localGrade, y - surface, x, z)
  return forest
}

// Each drift names a measured opening in the middle shadow map.
// Components are x-z, height at x=0, centre x and relative density.
// The same planes place a small fraction of the windborne crystals.
export const openings = /* glsl */ `
  // Heights were measured at 27% grade, before the rail bench.
  const float extraDrop=${grade}-0.27;
  vec4 gapAtGrade(vec4 gap){
    gap.y-=extraDrop*(gap.x-gap.z);
    return gap;
  }
  const vec4 apronGaps[5]=vec4[5](
    vec4(52.8,13.75,28.,3.6), vec4(58.12,11.15,24.,2.85),
    vec4(16.3,-9.,-21.,2.35), vec4(29.7,-11.,-14.,1.95),
    vec4(53.35,-15.2,-16.,1.15)
  );
  const vec4 pineGaps[7]=vec4[7](
    vec4(551.17,-153.4,-26.,2.2), vec4(560.,-154.4,-19.,.87),
    vec4(564.65,-156.26,-19.,.92), vec4(586.92,-160.4,-16.,1.3),
    vec4(634.2,-160.82,10.,1.12), vec4(638.9,-167.1,-3.,1.58),
    vec4(633.5,-164.64,-4.,1.65)
  );
`

// The title camera sees the next stand across the first bend, beyond
// the usual 54 m layer. Its light-space distance is still under 70 m.
const stands = /* glsl */ `
  float gateAir(float z){return smoothstep(-6.,1.,z);}
  float bendAir(float z){return 1.-smoothstep(5.,21.,abs(z+610.));}
`

export const shafts = /* glsl */ `
  ${depth}
  varying vec2 st;
  uniform highp sampler2DShadow airMap;
  uniform sampler2D lastAir,source;
  uniform mat4 viewToLight, reproject, eyeToWorld;
  uniform vec2 frustum, jitter;
  uniform vec3 sunView;
  uniform vec4 layer;
  uniform float strata, persistence;
  // At the two forest entrances, integrate narrow gaps in sun space.
  // A drift is a vertical plane parallel to the light. Its cross section
  // follows the nearest actual crown shadow, with a falloff into open air.
  ${openings}
  ${stands}
  // An 8 x 8 blue-noise tile, three bits per sample. Each rank
  // occurs eight times. Rotate by five ranks between frames.
  float airOffset(){
    const uint rows[8]=uint[8](0xa83cafu,0xce99cbu,0x3d60efu,0x7429d0u,
                               0xc662f4u,0x0e8f42u,0x98a8bdu,0x3e610bu);
    ivec2 cell=ivec2(gl_FragCoord.xy)&7;
    uint rank=(rows[cell.y]>>(3*cell.x))&7u;
    return fract((float(rank)+.5)*.125+strata);
  }
  // Integrate the illuminated volume around a crown. Centre the
  // interval on its position across the sun, independent of the view.
  // Only a lit sample with a shadowed neighbour contributes.
  float canopy(vec3 world,vec3 lightRay,float d,vec3 crown,float f){
    float speed=max(.001,world.x-world.z);
    float first=(crown.x-layer.z+layer.w-1.7)/speed;
    if(first>d || first<3.) return 0.;
    float stride=.425/speed;
    // Windborne snow thins above and below each bough. Track the
    // settling cloud in metres, perpendicular to the sun.
    vec3 sun=mat3(eyeToWorld)*sunView;
    float slope=sun.y/sun.x;
    float rise=world.y-slope*world.x;
    crown.y-=extraDrop*(-layer.w-(first+4.*stride)*world.z);
    float offset=eyeToWorld[3].y-slope*layer.z+first*rise-crown.y;
    float dh=rise*stride;
    if(abs(offset+4.*dh)>3.*crown.z+4.*abs(dh)) return 0.;
    offset+=f*dh;
    vec3 p=viewToLight[3].xyz+(first+f*stride)*lightRay;
    vec3 side=vec3(0.,1.15/176.,0.);
    float sum=0.;
    for(int i=0;i<8;i++){
      float direct=textureLod(airMap,p,0.);
      float shadow=1.-min(textureLod(airMap,p-side,0.),textureLod(airMap,p+side,0.));
      float h=offset/crown.z;
      sum+=direct*shadow*exp(-.5*h*h);
      offset+=dh;
      p+=stride*lightRay;
    }
    float path=smoothstep(0.,3.,min(first-3.,d-first-3.4/speed));
    return path*sum*stride;
  }
  float drift(vec3 world,vec3 lightRay,float d,vec4 band){
    band=gapAtGrade(band);
    float across=band.x-layer.z+layer.w;
    float t=across/max(.001,world.x-world.z);
    if(t>=d || t<=5.) return 0.;
    float x=layer.z+t*world.x;
    float h=eyeToWorld[3].y+t*world.y;
    vec3 sun=mat3(eyeToWorld)*sunView;
    float offset=h-band.y-x*sun.y/sun.x;
    // Wind thins the suspended crystals downstream of the gap.
    float downwind=x-band.z;
    float plume=smoothstep(-9.,-2.,downwind)*(1.-smoothstep(-3.,13.,downwind));
    float fade=smoothstep(0.,5.,min(across,min(t-5.,d-t)));
    vec3 p=viewToLight[3].xyz+lightRay*t;
    vec3 side=vec3(0.,1.5/176.,0.);
    float clear=textureLod(airMap,p,0.);
    float edge=1.-min(textureLod(airMap,p-side,0.),textureLod(airMap,p+side,0.));
    float density=exp(-offset*offset*(band.z>20.?3.05:2.15));
    return band.w*clear*(.32+.68*edge)*plume*density*fade;
  }
  void main(){
    vec2 ndc=2.*(st-jitter)-1.;
    vec3 ray=vec3(ndc*frustum,-1.);
    float rayLength=length(ray);
    vec3 direction=ray/rayLength;
    float mu=dot(direction,sunView);
    float zbufValue=textureLod(zbuf,st,0.).r;
    float gate=gateAir(layer.w);
    float bend=bendAir(layer.w);
    float volume=gate+bend;
    float d=min(54.+40.*gate,metres(zbufValue)*rayLength);
    gl_FragColor=vec4(0.,d,0.,1.);
    // The gate looks across the light. The right hillside receives
    // side scatter even where a forward-only phase function is zero.
    float station=layer.z-layer.w;
    float apron=smoothstep(-52.,-46.,layer.w);
    if(d<24. || (mu<=0. && apron+volume<=0.) || zbufValue>=.99999994 || textureLod(source,st,0.).g>.65) return;

    // Replace the coarse march inside the two drift belts.
    float ambient=smoothstep(36.,44.,station)*smoothstep(55.,68.,abs(station-579.));
    float beam=0.;
    if(ambient>0. && mu>0.){
      // Interleave the samples over eight frames. The flanking shadow queries
      // distinguish a gap in the canopy from an entirely open sunlit slope.
      float f=fract(52.982*fract(dot(gl_FragCoord.xy,vec2(.06711056,.00583715)))+strata);
      // Sample beyond the clear foreground. The near field contains only
      // a few individual crystals, drawn separately by the ice pass.
      const int steps=10;
      float stride=(d-19.)/float(steps);
      float first=19./stride+f;
      vec3 delta=mat3(viewToLight)*direction*stride;
      vec3 p=viewToLight[3].xyz+delta*first;
      vec3 stepWorld=mat3(eyeToWorld)*direction*stride;
      float rise=stepWorld.y-layer.x*stepWorld.z;
      float h=layer.y+rise*first;
      float lit=0.;
      // A ray looking into the sun can follow one gap for many metres.
      // Narrow the cross section here to avoid lighting the whole crown.
      vec2 across=vec2(-delta.y,delta.x);
      vec3 side=vec3(((2.85-1.7*mu)/176.)*across/max(1.e-6,length(across)),0.);
      for(int i=0;i<steps;i++){
        float gap=2.-textureLod(airMap,p+side,0.)-textureLod(airMap,p-side,0.);
        // Crystals shed high in the canopy settle toward the snow.
        float height=(h-5.)/7.;
        float density=1./(1.+height*height*height*height);
        float direct=textureLod(airMap,p,0.)*density;
        lit+=direct*gap*gap;
        p+=delta;
        h+=rise;
      }
      float phase=smoothstep(0.,.42,mu)*(.42+.78/(1.+12.*(1.-mu)));
      beam=ambient*min(.8,lit*stride*phase*.069);
    }
    vec3 world=mat3(eyeToWorld)*direction;
    vec3 lightRay=mat3(viewToLight)*direction;
    if(apron>0. && gate<1.){
      for(int i=0;i<5;i++) beam+=apron*drift(world,lightRay,d,apronGaps[i]);
    }
    if(station>510. && station<639. && bend<1.){
      for(int i=0;i<7;i++) beam+=drift(world,lightRay,d,pineGaps[i]);
    }
    if(volume>0.){
      float f=airOffset();
      // Fir crowns on the far turn, behind the helmet and above the hut.
      // Each entry holds x-z, height at x=0 and vertical spread in metres.
      const vec3 gateFir[3]=vec3[3](vec3(84.7,-7.,.58),vec3(58.,11.68,.52),vec3(52.6,15.18,.48));
      const vec3 bendFir[3]=vec3[3](vec3(637.3,-164.16,.35),vec3(634.5,-159.59,.34),vec3(634.5,-162.77,.27));
      float column=0.;
      for(int i=0;i<3;i++) column+=canopy(world,lightRay,d,gate>0.?gateFir[i]:bendFir[i],f);
      // Ice scatters across the sun here, even when the sun is off-screen.
      beam=mix(beam,min(.64,(gate>0.?1.35:.67)*column),volume);
    }
    float history=max(ambient,volume);
    if(persistence>0. && history>0.){
      // Reproject the middle of the air column. Reject changes of depth
      // across silhouettes and limit the lifetime of an occluded shaft.
      float z=mix(9.5+.5*d,bend>0.?17.:min(d*.9,70.),volume)/rayLength;
      float raw=(clipRange.y-clipRange.x*clipRange.y/z)/(clipRange.y-clipRange.x);
      vec4 prev=reproject*vec4(ndc,2.*raw-1.,1.);
      vec2 uv=.5+.5*prev.xy/max(.001,prev.w);
      vec2 last=textureLod(lastAir,uv,0.).rg;
      float trust=1.-smoothstep(.03,.25,abs(last.y-d)/max(1.,d));
      if(prev.w>0. && all(lessThan(abs(uv-.5),vec2(.5))))
        beam=mix(beam,clamp(last.x,beam-.36,beam+.26),persistence*trust*history);
    }
    gl_FragColor=vec4(beam,d,0.,1.);
  }
`

export const airScatter = /* glsl */ `
  ${depth}
  ${stands}
  uniform sampler2D beams, source;
  uniform float forest;
  uniform vec4 layer;
  uniform mat4 eyeToWorld;
  vec3 scatterAir(vec3 raw){
    if(forest<=0. || raw.g>=.65) return vec3(0.);
    float z=textureLod(zbuf,st,0.).r;
    vec3 ray=vec3((2.*st-1.)*frustum,-1.);
    float rayLength=length(ray);
    float gate=gateAir(layer.w);
    float bend=bendAir(layer.w);
    float d=min(54.+40.*gate,metres(z)*rayLength);
    if(d<24. || z>=.99999994) return vec3(0.);
    // Reject the snow bed before fetching air. Smooth both thresholds so
    // the light fades as the ground curves away from the local grade.
    float level=luma(raw);
    float h=layer.y+d*dot(mat3(eyeToWorld)*ray,vec3(0.,1.,-layer.x))/rayLength;
    // The apron and the pine turn flatten beyond the local grade.
    // Bound the bed's rise inside the column, including distant
    // snow seen beyond it. Fade the bound as each pitch straightens.
    float apron=smoothstep(-50.,-30.,layer.w);
    float pines=1.-smoothstep(54.,78.,abs(layer.w+584.));
    h-=d*(.07*apron+.12*pines);
    float bed=level+.08*(apron+pines);
    if(h<.75 && bed>.08) return vec3(0.);
    // A symmetric footprint cancels the diagonal of the interleaved
    // pattern. Weight in metres so no ray leaks through the skier.
    vec2 stepUV=(.68-.37*(apron+pines))/vec2(textureSize(beams,0));
    vec2 sum=vec2(0.);
    for(int i=0;i<4;i++){
      vec2 tap=textureLod(beams,st+stepUV*(2.*vec2(i&1,i>>1)-1.),0.).rg;
      float diff=(tap.y-d)/(.3+.14*d);
      sum+=vec2(tap.x,1.)/(1.+diff*diff);
    }
    float column=sum.x/max(1.3,sum.y);
    // Apply the short-path fade at *full* resolution. Even a single
    // needle in front of a bright gap must retain its own contrast.
    float core=smoothstep(.14,.55,column);
    float opacity=forest*smoothstep(24.+gate+bend,36.,d)*column*(.015+.41*core);
    float ground=(1.-smoothstep(.75,3.,h))*smoothstep(.04,.08,bed);
    opacity*=1.-ground;
    // The distant rock behind the first stand is blue in shade.
    // Let the edge continue over it while holding white snow fixed.
    float ridge=gate*smoothstep(68.,84.,d);
    opacity*=1.-smoothstep(.14,.58+.25*ridge,level);
    vec3 light=vec3(1.,.945,.835);
    // Static coverage comes from the scene alpha. Do not scatter
    // through suspended powder or its moving edges.
    if(bend>0.) opacity*=mix(1.,smoothstep(.998,1.,textureLod(source,st,0.).a),bend);
    return min(opacity,.52)*max(light-raw,vec3(0.));
  }
`
