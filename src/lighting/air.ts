import { sunDir } from './sun'

export const airUniforms = { airSun: { value: sunDir } }

// Pass a world-space point in metres. cameraPosition is supplied by Three.
// At the scaled panorama ranges use the apparent world point after parallax.
export const airGLSL = /* glsl */ `
  uniform vec3 airSun;
  float airColumn(float rise) {
    return abs(rise)<.001 ? 1.-.5*rise : (1.-exp(-rise))/rise;
  }
  vec3 mountainAir(vec3 color, vec3 ray, vec3 sun) {
    float d=max(length(ray),.001);
    float mu=clamp(dot(ray,sun)/d,-1.,1.);
    // Keep the two divides on distinct optical paths. The atmosphere
    // follows the panorama's vertical parallax through the descent.
    float path=d*smoothstep(4.,120.,d);
    float tauR=.000155*path*airColumn(ray.y/1700.)*exp(-cameraPosition.y/1700.);
    float tauM=.000032*path*airColumn(ray.y/48.)*exp(-.039*cameraPosition.y/48.);
    float phaseR=.75*(1.+mu*mu);
    const float g=.78;
    float den=1.+g*g-2.*g*mu;
    float phaseM=(1.-g*g)/(12.56637*den*sqrt(den));
    vec3 blue=vec3(.172,.31,.54)*(.76+.24*phaseR);
    vec3 mist=vec3(.32,.39,.49)+vec3(1.,.78,.48)*(.12+1.04*phaseM);
    float density=tauR+tauM;
    vec3 air=(blue*tauR+mist*tauM)/max(density,1.e-6);
    return mix(air,color,exp(-density));
  }
  vec3 distanceAir(vec3 color, vec3 world) {
    return mountainAir(color,world-cameraPosition,airSun);
  }
`
