import * as T from 'three'
import { grade } from '../layouts'
import { sunDir, sunlight, openSky } from './sun'

// Decode before play so capture seeks always see the same sky.
async function image(name: string) {
  const texture = typeof document === 'undefined'
    ? new T.Texture()
    : await new T.TextureLoader().loadAsync('./look/lighting/' + name + '.webp')
  texture.wrapS = T.RepeatWrapping
  return texture
}
const [clouds, peaks] = await Promise.all([image('dawn'), image('ridge')])
peaks.flipY = false

export const skyUniforms = {
  alpineSun: { value: sunDir },
  alpineFlux: { value: sunlight },
  alpineSky: { value: openSky },
  dawnProbe: { value: clouds },
  ridgeProbe: { value: peaks },
}

// Analytic probe shared with the visible sky. Broaden the horizon, aureole
// and snow line with the reflection cone. The direct GGX term owns the disc.
export const skyGLSL = /* glsl */ `
  uniform vec3 alpineSun, alpineFlux, alpineSky;
  uniform sampler2D dawnProbe, ridgeProbe;
  vec3 dawn(vec3 dir, float rough) {
    // The pass opens seven degrees downhill. Keep the cirrus fixed to
    // the pass while the warm horizon follows the solar azimuth.
    float cloudHeight=max(0.,dir.y+.125*max(0.,-dir.z));
    float facing=max(0.,dot(dir.xz,normalize(alpineSun.xz)));
    float h=max(0.,dir.y+.112*max(0.,-dir.z));
    float mu=max(0.,dot(dir,alpineSun));
    float blur=rough*rough;
    facing*=facing;
    facing*=facing;
    facing*=facing;
    facing*=facing;
    vec3 horizon=mix(vec3(.79,.96,1.15),vec3(2.04,1.48,1.06),facing);
    float height=h/(1.+.65*blur);
    vec3 clear=mix(vec3(.40,.70,1.04),vec3(.084,.287,.64),smoothstep(.01,.245,height));
    clear=mix(clear,vec3(.016,.065,.20),smoothstep(.24,.91,height));
    vec3 sky=mix(horizon,clear,smoothstep(.0,.085+.012*facing,height));
    // A shallow layer of wind-sheared ice. Use the same texture and
    // cone width in the sky and the specular probe.
    vec2 uv=vec2(.5+atan(dir.x,-dir.z)*.15915494,cloudHeight*2.);
    float cirrus=textureLod(dawnProbe,uv,rough*7.).r;
    cirrus*=smoothstep(.01,.074,cloudHeight)*(1.-smoothstep(.185,.37,cloudHeight));
    cirrus*=1.-smoothstep(.975,.995,mu);
    vec3 ice=mix(vec3(.44,.48,.52),vec3(.89,.67,.44),mu*mu);
    float spread=.00052+.5*blur*blur;
    float glow=.072*pow(mu,32.)+.205*pow(mu,160.)+.00048*exp((mu-1.)/spread)/spread;
    return sky+ice*cirrus+glow*vec3(3.92,2.94,1.72);
  }
  vec3 snowBounce(float visibility) {
    return mix(vec3(.34,.42,.56),vec3(.88,.83,.77),visibility);
  }
  vec3 skyDiffuse(vec3 n, float visibility) {
    float ground=.5-.5*n.y;
    // Even upward faces see light returned by the surrounding banks.
    return mix(alpineSky,snowBounce(.45+.55*visibility),.066+.934*ground);
  }
  vec3 visorReflection(vec3 r, float rough, float visibility) {
    // The downhill valley lies below the horizontal. Match the game's grade.
    float rise=r.y/max(.001,length(r.xz))-${grade}*r.z;
    vec2 uv=vec2(atan(r.x,-r.z)*.15915494,(rise+.095)/.52);
    vec4 peaks=textureLod(ridgeProbe,uv,rough*5.);
    vec3 ridges=.065+2.*peaks.rgb*peaks.rgb;
    vec3 sky=mix(dawn(r,rough),ridges,peaks.a*(1.-smoothstep(.95,1.,uv.y)));
    vec3 slope=snowBounce(visibility)*mix(.49,1.,smoothstep(-1.,-.24,r.y));
    return mix(slope,sky,smoothstep(-.07,.08,uv.y));
  }
  vec3 skyReflection(vec3 r, float rough, float visibility) {
    float width=.007+.36*rough*rough;
    // A broken ridge between the reflected sky and the bright snowfield.
    float a=atan(r.x,r.z);
    float crest=.06+(.044*sin(a*9.)+.023*sin(a*27.)+.011*sin(a*57.))*(1.-rough);
    vec3 ridge=vec3(.064,.095,.14)+.24*smoothstep(.01,.10,r.y);
    vec3 distant=mix(ridge,dawn(r,rough),smoothstep(crest-width,crest+width,r.y));
    return mix(snowBounce(visibility),distant,smoothstep(-.105-width,-.105+width,r.y));
  }
`

export function sky(low: boolean) {
  const material = new T.ShaderMaterial({
    side: T.BackSide,
    depthWrite: false,
    uniforms: skyUniforms,
    vertexShader: `
      varying vec3 ray;
      void main() {
        ray = position;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.);
      }`,
    fragmentShader: `
      varying vec3 ray;
      ${skyGLSL}
      void main() {
        vec3 d=normalize(ray);
        vec3 color=dawn(d,${low ? '.12' : '0.'});
        // Visible sky only. A finite solar disc with an inverse-square
        // aureole. Keep direct irradiance and the reflection probe fixed.
        float r=length(alpineSun-d);
        float disc=1.-smoothstep(.0038,.0055,r);
        float halo=.00155/(.00016+r*r)*(1.-smoothstep(.12,.27,r));
        gl_FragColor=vec4(color+alpineFlux*(19.*disc)+vec3(1.,.84,.65)*halo,1.);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }`,
  })
  material.addEventListener('dispose', () => {
    clouds.dispose()
    peaks.dispose()
  })
  const mesh = new T.Mesh(new T.SphereGeometry(2460, 32, 16), material)
  mesh.renderOrder = 10
  return mesh
}
