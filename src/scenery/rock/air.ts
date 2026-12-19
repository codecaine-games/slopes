import { Color } from 'three'
import { airGLSL, airUniforms } from '../../lighting/air'
import { skyGLSL, skyUniforms } from '../../lighting/sky'

// Same clean snow as alpine.snowMaterial. The range bake stores only
// scalar factors, so changes to the sky or sun colours need no rebake.
export const mountainUniforms = {
  ...airUniforms,
  ...skyUniforms,
  snowTint: { value: new Color(0xf9fcff) },
}

export const mountainGLSL = /* glsl */ `
  ${airGLSL}
  ${skyGLSL}
  uniform vec3 snowTint;
  // Both annuli sit below eye level. Keep the inversion below the
  // shoulders of the pass as the rider descends through the valley.
  vec3 rangeAir(vec3 light, vec3 ray) {
    float distanceToEye = length(ray);
    vec3 dir = ray / distanceToEye;
    // The pass is compressed in depth. Project the top of the cold
    // layer down the pass, with shallow banks drifting into side gullies.
    float across = dir.x + .05*dir.z;
    float bank = textureLod(dawnProbe,vec2(.5+.24*across,.16-.43*dir.y),2.).r;
    float depth = smoothstep(.097,.177,-dir.y+.027*bank);
    float forward = max(0., dot(dir,airSun));
    float far = smoothstep(770.,1370.,distanceToEye);
    vec3 haze = mix(vec3(.18,.31,.53),vec3(.265,.43,.69),far);
    float clear = exp(-.000103*distanceToEye-.097*far);
    // Leave the first wooded spur clear. The longer path through the
    // inversion behind it catches a warm return from the sun.
    vec3 mist = vec3(.59,.69,.85)+vec3(.69,.38,.10)*pow(forward,4.);
    float fog = depth*smoothstep(345.,1170.,distanceToEye);
    return mix(mix(haze,light,clear),mist,.66*fog);
  }
`
