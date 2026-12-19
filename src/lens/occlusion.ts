// Paired samples from The Last Ride. A flat plane contributes zero even on
// the steep runout. Work in metres, so the contact radius survives zoom.
export const depth = /* glsl */ `
  uniform sampler2D zbuf;
  uniform vec2 clipRange;
  float metres(float z) {
    return clipRange.x*clipRange.y / mix(clipRange.y,clipRange.x,z);
  }
`

export const occlusion = /* glsl */ `
  ${depth}
  uniform vec2 size,frustum;
  uniform vec3 sunView;
  void main(){
    ivec2 limit=ivec2(size)-1;
    ivec2 px=min(2*ivec2(gl_FragCoord.xy),limit);
    float d=metres(texelFetch(zbuf,px,0).r);
    gl_FragColor=vec4(0.,d,0.,1.);
    if(d>46.) return;
    vec2 uv=(vec2(px)+.5)/size;
    vec3 ray=vec3((2.*uv-1.)*frustum,-1.);
    vec3 p=ray*d;
    vec3 eye=normalize(-ray);
    vec2 pixelRay=2.*frustum/size;
    float radius=min(30.,.19/(pixelRay.y*d));
    ivec2 room=min(px,limit-px);
    const vec2 axes[5]=vec2[5](vec2(.145,.04),vec2(-.15,.27),
      vec2(-.30,-.37),vec2(.64,-.20),vec2(.05,.90));
    float blocked=0.;
    for(int i=0;i<5;i++){
      ivec2 off=clamp(ivec2(round(radius*axes[i])),-room,room);
      vec3 delta=vec3(vec2(off)*pixelRay,0.);
      vec3 a=(ray+delta)*metres(texelFetch(zbuf,px+off,0).r)-p;
      vec3 b=(ray-delta)*metres(texelFetch(zbuf,px-off,0).r)-p;
      vec2 d2=vec2(dot(a,a),dot(b,b));
      vec2 inv=inversesqrt(max(d2,vec2(1e-10)));
      float bend=.5*dot(eye,a*inv.x+b*inv.y);
      float range=max(0.,1.-max(d2.x,d2.y)/(.37*.37));
      blocked+=max(0.,bend-.045)*range*range;
    }
    float contact=0.;
    if(d<18.){
      // A rising receiver can cover its own ray. Only count a closer
      // blocker that also breaks the slope on the opposite side.
      for(int i=1;i<=4;i++){
        vec3 q=p+sunView*(float(i)*min(.046,.009*d));
        ivec2 off=ivec2(round((q.xy/(-q.z)-ray.xy)/pixelRay));
        if(any(greaterThan(abs(off),room))) break;
        float hit=metres(texelFetch(zbuf,px+off,0).r);
        float back=metres(texelFetch(zbuf,px-off,0).r);
        float gap=min(d,-q.z)-hit;
        float rise=max(0.,d-d*back/max(.001,2.*back-d));
        float cover=smoothstep(.008,.032,gap-rise)*(1.-smoothstep(.065,.15,gap));
        contact=max(contact,cover*(1.-.11*float(i)));
      }
    }
    float ao=min(.29,.27*blocked)*(1.-smoothstep(24.,46.,d));
    gl_FragColor.r=min(.37,ao+.23*contact*(1.-smoothstep(10.,18.,d)));
  }
`

export const visibility = /* glsl */ `
  uniform sampler2D contacts;
  uniform float contactStrength;
  vec3 visibility(float d) {
    if(d>46.) return vec3(1.);
    vec2 cell=(gl_FragCoord.xy-.5)*.5;
    vec2 f=fract(cell);
    vec2 sum=vec2(0.);
    for(int i=0;i<4;i++){
      vec2 corner=vec2(i&1,i>>1);
      ivec2 p=min(ivec2(cell+corner),textureSize(contacts,0)-1);
      vec2 sampleAO=texelFetch(contacts,p,0).rg;
      vec2 w=mix(1.-f,f,corner);
      float err=abs(sampleAO.y-d)/(.012+.009*d);
      sum+=vec2(sampleAO.x,1.)*(w.x*w.y/(1.+err*err));
    }
    // No separate irradiance buffer. Leave a little more sky fill in blue.
    return 1.-vec3(1.,.86,.61)*contactStrength*sum.x/max(.18,sum.y);
  }
`
