import { depth, visibility } from './occlusion'

// Rotated, stratified 8-sample pattern. Every prefix of even length
// has a zero centroid. Each axis visits all eight strata exactly once.
export const offsets = [
  [1, -3],
  [-1, 3],
  [7, 1],
  [-7, -1],
  [3, 7],
  [-3, -7],
  [5, -5],
  [-5, 5],
].map(([x, y]) => [x / 16, y / 16])

const inputs = /* glsl */ `
  varying vec2 st;
  uniform sampler2D source,history;
  uniform float weight;
  ${depth}
  ${visibility}
`

// A still integrates scene radiance before bloom and film. A moving frame
// must never clamp or reproject the still's samples.
export const accumulate = /* glsl */ `
  ${inputs}
  void main(){
    vec3 c=texture2D(source,st).rgb*visibility(metres(texture2D(zbuf,st).r));
    if(weight>0.) c=mix(c,texture2D(history,st).rgb,weight);
    gl_FragColor=vec4(c,1.);
  }
`

export const temporal = /* glsl */ `
  ${inputs}
  uniform mat4 reproject,riderReproject;
  uniform vec2 size,jitter;
  // Luminance-compressed YCoCg confines bright glints without clipping
  // the chroma of the neighbouring signal paint.
  vec3 encodeColor(vec3 c){
    float y=dot(c,vec3(.25,.5,.25));
    return vec3(y,.5*(c.r-c.b),c.g-y)/(1.+y);
  }
  vec3 decodeColor(vec3 c){
    return max(vec3(0.),vec3(c.x+c.y-c.z,c.x+c.z,c.x-c.y-c.z)/max(.0001,1.-c.x));
  }
  // Compensate for the bilinear blur of repeated reprojection. A
  // five-tap cubic reconstruction keeps history sharp between texels.
  // Retain the central depth for rejection and clamp colour afterwards.
  vec4 sampleHistory(vec2 uv){
    vec2 pos=uv*size-.5;
    vec2 f=fract(pos),p=floor(pos);
    vec2 left=-.4*f*(1.-f)*(1.-f);
    vec2 right=-.4*f*f*(1.-f);
    vec2 middle=1.-left-right;
    vec2 centre=(p+.5+(f+left-2.*right)/middle)/size;
    vec4 c=texture2D(history,centre);
    vec3 x=left.x*texture2D(history,vec2((p.x-.5)/size.x,centre.y)).rgb
          +right.x*texture2D(history,vec2((p.x+2.5)/size.x,centre.y)).rgb;
    vec3 y=left.y*texture2D(history,vec2(centre.x,(p.y-.5)/size.y)).rgb
          +right.y*texture2D(history,vec2(centre.x,(p.y+2.5)/size.y)).rgb;
    c.rgb=max(vec3(0.),c.rgb*(middle.x+middle.y-1.)+x+y);
    return c;
  }
  void main(){
    vec4 sampleColor=texture2D(source,st);
    float z=texture2D(zbuf,st).r;
    float d=metres(z);
    vec3 centre=sampleColor.rgb*visibility(d);
    vec3 now=encodeColor(centre);
    vec3 lo=now,hi=now;
    vec4 filtered=vec4(now,1.)*exp2(-4.5*dot(jitter*size,jitter*size));
    float tag=sampleColor.a,nearest=z,farthest=z;
    float opacity=1.-abs(sampleColor.a);
    // The centre is already in the accumulator. A single eight-tap
    // loop keeps the same addition order and nearest-depth tie break.
    const ivec2 ring[8]=ivec2[8](
      ivec2(-1,-1),ivec2(0,-1),ivec2(1,-1),ivec2(-1,0),
      ivec2(1,0),ivec2(-1,1),ivec2(0,1),ivec2(1,1));
    for(int i=0;i<8;i++) {
      vec2 offset=vec2(ring[i]);
      vec2 uv=st+offset/size;
      vec4 tap=texture2D(source,uv);
      opacity=max(opacity,1.-abs(tap.a));
      vec3 c=encodeColor(tap.rgb);
      lo=min(lo,c);
      hi=max(hi,c);
      vec2 q=offset-jitter*size;
      filtered+=vec4(c,1.)*exp2(-4.5*dot(q,q));
      float raw=texture2D(zbuf,uv).r;
      farthest=max(farthest,raw);
      // At silhouettes use the closer surface's motion on both sides.
      // Otherwise every missed sample of a wire follows the hill behind it.
      if(raw<nearest){
        nearest=raw;
        tag=tap.a;
      }
    }
    float front=metres(nearest);
    float edge=smoothstep(.025,.10,metres(farthest)/front-1.);
    edge=max(edge,smoothstep(.09,.24,hi.x-lo.x));
    // Alpha-blended ice and powder have no reusable history. Resolve
    // subpixel coverage here, including low-contrast wisps over snow.
    edge=max(edge,smoothstep(.015,.12,opacity));
    // Reconstruct coverage at the unjittered pixel centre. Keep full
    // resolution for relief and fabric, even on the first frame.
    now=mix(now,filtered.rgb/filtered.a,edge);
    bool rider=tag<-.5;
    bool reactive=(!rider && tag<.965) || (sampleColor.a>=-.5 && sampleColor.a<.965);
    gl_FragColor=vec4(decodeColor(now),reactive ? 0. : (rider ? -front : front));
    if(reactive || weight<=0.) return;
    vec2 ray=st-jitter;
    vec4 clip=(rider ? riderReproject : reproject)*vec4(ray*2.-1.,nearest*2.-1.,1.);
    vec2 uv=.5+.5*clip.xy/max(.001,clip.w)+jitter;
    if(clip.w<=0. || any(greaterThan(abs(uv-.5),vec2(.5)))) return;
    vec4 previous=sampleHistory(uv);
    if((previous.a<0.)!=rider || previous.a==0.) return;
    float speed=length((st-uv)*size);
    float expected=clip.w*front;
    float mismatch=abs(abs(previous.a)-expected)/max(.25,expected);
    // At long range, a subpixel cable hits alternate samples of sky.
    // Camera parallax is small there. Preserve fractional coverage when
    // depth changes, with a narrow colour allowance for missed samples.
    float distant=smoothstep(80.,175.,min(front,previous.a));
    float reject=smoothstep(.016,.065,mismatch);
    if(!rider) reject*=smoothstep(.35,3.5,speed)*(1.-distant);
    if(reject>=1.) return;
    vec3 old=encodeColor(previous.rgb);
    vec3 allowance=vec3(.018,.006,.006)*distant;
    vec3 clipped=clamp(old,lo-allowance,hi+allowance);
    float trust=1.-reject;
    // The root follows the skis and torso. Limit persistence on the
    // independently moving limbs, especially during a trick.
    if(rider) trust*=.76-.59*smoothstep(.035,.23,abs(old.x-now.x));
    else trust*=1.-.37*smoothstep(3.,35.,speed)*(1.-distant);
    gl_FragColor.rgb=decodeColor(mix(now,clipped,weight*trust));
  }
`
