import { airScatter } from './shafts'

export const snowKey = 0.625

// Bounded log meter, highlight extraction and luminance film curve
// adapted from The Last Ride. The meter samples the lower two thirds
// and gives a dark tree or a sun disc little influence over the snow.
const luminance = /* glsl */ `
  float luma(vec3 c){return dot(c,vec3(.2126,.7152,.0722));}
`

export const meter = /* glsl */ `
  ${luminance}
  uniform sampler2D image,eye;
  uniform vec2 response;
  uniform float radiance;
  void main(){
    vec2 sum=vec2(0.);
    for(int i=0;i<96;i++){
      vec2 uv=(vec2(i%12,i/12)+.5)/12.;
      float y=luma(textureLod(image,uv,0.).rgb)*radiance;
      float w=smoothstep(.065,.22,y);
      sum+=vec2(smoothstep(.3,.92,y),1.)*w;
    }
    // A sunlit patch fixes the white point. Lift the eye only when
    // most of the snow has gone into shade. Ignore black sky cutouts.
    float sunFraction=sum.x/max(sum.y,1.);
    float target=.125*(1.-smoothstep(.025,.16,sunFraction))*smoothstep(3.,16.,sum.y);
    float last=texture2D(eye,vec2(.5)).r;
    float ev=mix(last,target,target<last ? response.x : response.y);
    gl_FragColor=vec4(ev,0.,0.,1.);
  }
`

const highlights = /* glsl */ `
  ${luminance}
  vec3 spill(vec3 c){
    float y=luma(c);
    float ramp=clamp(y-1.45,0.,.5);
    float excess=max(y-1.7,ramp*ramp);
    return c*(min(excess,18.)/max(y,.0001));
  }
`

// Transfer a fraction of each bright sample to a normalized scatter
// kernel. Extract before reducing to keep isolated sparkles.
export const extract = /* glsl */ `
  ${highlights}
  uniform sampler2D image;
  uniform float radiance;
  varying vec2 st;
  void main(){
    vec2 d=vec2(.5,-.5)/vec2(textureSize(image,0));
    vec3 sum=spill(texture2D(image,st+d.xx).rgb*radiance)
            +spill(texture2D(image,st+d.xy).rgb*radiance)
            +spill(texture2D(image,st+d.yx).rgb*radiance)
            +spill(texture2D(image,st+d.yy).rgb*radiance);
    gl_FragColor=vec4(.25*sum,1.);
  }
`

export const blur = /* glsl */ `
  uniform sampler2D fine;
  varying vec2 st;
  void main(){
    // Gather the four adjacent half-resolution texels. Wider offsets
    // spread a single crystal across neighbouring quarter-size blocks.
    vec2 d=vec2(.5,-.5)/vec2(textureSize(fine,0));
    vec3 sum=texture2D(fine,st+d.xx).rgb+texture2D(fine,st+d.xy).rgb
            +texture2D(fine,st+d.yx).rgb+texture2D(fine,st+d.yy).rgb;
    gl_FragColor=vec4(.25*sum,1.);
  }
`

export const sun = /* glsl */ `
  uniform vec3 disc;
  uniform vec2 frustum;
  uniform sampler2D zbuf;
  varying float sunOpen,edgeGlow;
  void measureSun(){
    sunOpen=0.;
    edgeGlow=0.;
    if(disc.z<=0.) return;
    // When the disc grazes the frame, let the nearest clear sky carry
    // the outer halo. Only visible samples contribute diffraction rays.
    vec2 edge=clamp(disc.xy,0.,1.);
    float gap=length((disc.xy-edge)*2.*frustum)*disc.z;
    if(gap>.31) return;
    vec2 offset=vec2(1.,0.);
    for(int i=0;i<13;i++){
      offset=mat2(-.737369,.67549,-.67549,-.737369)*offset;
      vec2 uv=disc.xy+offset*(.00235*sqrt((float(i)+.5)/13.))/(frustum*disc.z);
      float clear=step(.99999994,textureLod(zbuf,clamp(uv,0.,1.),0.).r)/13.;
      if(all(lessThanEqual(abs(uv-.5),vec2(.5)))) sunOpen+=clear;
      else edgeGlow+=clear;
    }
    edgeGlow*=1.-smoothstep(.0,.31,gap);
  }
`

const sharpen = /* glsl */ `
  vec3 filterColor(vec3 centre){
    vec2 d=vec2(1.,0.)/size;
    vec2 e=vec2(0.,1.)/size;
    vec3 a=texture2D(image,st+d).rgb,b=texture2D(image,st-d).rgb;
    vec3 c=texture2D(image,st+e).rgb,f=texture2D(image,st-e).rgb;
    vec3 lo=min(centre,min(min(a,b),min(c,f)));
    vec3 hi=max(centre,max(max(a,b),max(c,f)));
    float contrast=luma(hi-lo)/max(.003,luma(hi+lo));
    float gain=.49*(1.-smoothstep(.16,.59,contrast));
    vec3 residual=clamp(centre-.25*(a+b+c+f),-.35*centre,.35*centre);
    return centre+gain*residual;
  }
`

// Follow the local edge tangent. Limit the span near corners and keep
// the two taps inside a pixel across the gradient on the low path.
const spatial = /* glsl */ `
  vec3 filterColor(vec3 centre){
    vec2 d=vec2(1.,-1.)/size;
    float a=luma(texture2D(image,st+d.xx).rgb);
    float b=luma(texture2D(image,st+d.xy).rgb);
    float c=luma(texture2D(image,st+d.yx).rgb);
    float f=luma(texture2D(image,st+d.yy).rgb);
    float hi=max(max(a,b),max(c,f));
    float lo=min(min(a,b),min(c,f));
    if(hi-lo<max(.012,.11*hi)) return centre;
    vec2 t=vec2(a+c-b-f,b+f-a-c);
    vec2 span=clamp(t/(min(abs(t.x),abs(t.y))+.09*hi),-3.,3.)/size;
    vec3 edge=.5*(texture2D(image,st+.35*span).rgb+texture2D(image,st-.35*span).rgb);
    return mix(centre,edge,.72);
  }
`

export function display(low: boolean) {
  return /* glsl */ `
    ${highlights}
    varying vec2 st;
    uniform vec2 size,frustum;
    uniform vec3 disc;
    varying float sunOpen,edgeGlow;
    uniform sampler2D image,eye,glow,fine;
    uniform float compensation,radiance;
    ${low ? spatial : sharpen + airScatter}
    vec3 glare(){
      if(sunOpen+edgeGlow<.001) return vec3(0.);
      vec2 q=(st-disc.xy)*2.*frustum*disc.z;
      float r=length(q);
      if(r>.34) return vec3(0.);
      float axis=sin(4.*atan(q.y,q.x+.00001)+.26)*r;
      float blade=.17*exp(-18.*r)/(1.+axis*axis*34000.);
      float veil=(.11*sunOpen+.068*edgeGlow)*exp(-11.*r);
      return vec3(1.,.78,.46)*(blade*sunOpen+veil)*(1.-smoothstep(.2,.34,r));
    }
    float filmGain(float y){
      // Preserve petrol and the blue fill in the toe. The extra factor
      // fades that lift before the shoulder so the sum stays below one.
      float toe=1.+5.*y;
      return y/(y*y+.395)+1.8/(toe*toe*(1.+y*y));
    }
    vec3 film(vec3 c){
      // A unit white maps to 76% sRGB. Move the shoulder to the
      // strongest channel for vivid surfaces before it leaves gamut.
      // One gain preserves linear RGB ratios through the roll-off.
      float peak=max(c.r,max(c.g,c.b));
      float y=luma(c);
      float key=mix(y,peak,smoothstep(.43,.68,(peak-y)/max(peak,.001)));
      float gain=filmGain(key);
      // Neutral highlights can also run out of headroom. Gradually
      // converge towards white only for these very bright highlights.
      float room=max(0.,1.-y*gain);
      float chroma=(peak-y)*gain;
      float excess=max(0.,chroma-.85*room);
      float loss=excess*excess/max(.00001,excess+.15*room);
      return c*gain-(c-y)*gain*(loss/max(.00001,chroma));
    }
    void main(){
      vec3 raw=texture2D(image,st).rgb;
      vec3 rgb=filterColor(raw)*radiance;
      ${low ? '' : 'rgb+=.065*(texture2D(glow,st).rgb-spill(raw*radiance));'}
      ${low ? '' : `
        rgb+=scatterAir(raw)*radiance;
        // A bright sky sample just across an occluding edge wraps around
        // a twig or a helmet. Keep the core narrow and leave snow alone.
        vec2 angle=(st-disc.xy)*2.*frustum*disc.z;
        if(disc.z>0. && dot(angle,angle)<.04){
          float wrap=1.-smoothstep(.001,.04,dot(angle,angle));
          rgb+=.18*wrap*max(vec3(0.),texture2D(fine,st).rgb-spill(raw*radiance));
        }
      `}
      float ev=texture2D(eye,vec2(.5)).r+compensation;
      vec3 sdr=film(max(vec3(0.),rgb+glare())*(${snowKey}*exp2(ev)));
      // Zero-mean triangular dither at one code value, fixed for replay.
      vec3 seed=fract(gl_FragCoord.xyx*vec3(.1031,.1030,.0973));
      seed+=dot(seed,seed.yzx+33.33);
      vec2 noise=fract((seed.xx+seed.yz)*seed.zy);
      gl_FragColor=vec4(sRGBTransferOETF(vec4(sdr,1.)).rgb+(noise.x+noise.y-1.)/255.,1.);
    }
  `
}
