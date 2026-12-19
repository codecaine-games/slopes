import { type Object3D, Vector3, Vector4 } from 'three'

// Joint centres in the fitted pose. Use separate segments at elbows and
// knees so the occluder folds with the sleeve or trouser leg.
const segments = [
  ['Pelvis', 'Neck', 0.166],
  ['UpperArmL', 'ForearmL', 0.076],
  ['UpperArmR', 'ForearmR', 0.076],
  ['ForearmL', 'HandL', 0.065],
  ['ForearmR', 'HandR', 0.065],
  ['ThighL', 'ShinL', 0.112],
  ['ThighR', 'ShinR', 0.112],
  ['ShinL', 'FootL', 0.095],
  ['ShinR', 'FootR', 0.095],
] as const

export function riderLight() {
  const capsules = segments.map(() => ({ start: new Vector4(), axis: new Vector4() }))
  const a = new Vector3()
  const b = new Vector3()
  let joints: (Object3D | undefined)[][] = []
  return {
    uniform: { value: capsules.flatMap(({ start, axis }) => [start, axis]) },
    bind(root: Object3D) {
      joints = segments.map(([from, to]) => [root.getObjectByName(from), root.getObjectByName(to)])
    },
    update() {
      for (let i = 0; i < joints.length; i++) {
        const [from, to] = joints[i]
        const { start, axis } = capsules[i]
        if (!from || !to) {
          start.w = 0
          continue
        }
        from.getWorldPosition(a)
        to.getWorldPosition(b).sub(a)
        start.set(a.x, a.y, a.z, segments[i][2] ** 2)
        axis.set(b.x, b.y, b.z, 1 / Math.max(0.0001, b.lengthSq()))
      }
    },
  }
}

// Project the closest sphere of each capsule onto the receiving hemisphere,
// as in The Last Ride's local light. Use the smooth skinned normal here:
// a normal-map wrinkle must not occlude itself against its own limb.
export const riderVertex = /* glsl */ `
  uniform vec4 riderCapsules[${segments.length * 2}];
  varying float bodyAccess;
  float openHemisphere(vec3 p, vec3 n) {
    float access=1.;
    for(int i=0;i<${segments.length * 2};i+=2) {
      vec4 start=riderCapsules[i], axis=riderCapsules[i+1];
      vec3 d=start.xyz-p;
      d+=axis.xyz*clamp(-dot(d,axis.xyz)*axis.w,0.,1.);
      float inv=inversesqrt(max(.0001,dot(d,d)));
      float cover=min(1.,start.w*inv*inv)*max(0.,dot(n,d)*inv);
      access*=1.-.94*cover;
    }
    return .10+.90*access;
  }
`

// Continuous value noise fixed to the atlas. Integrate the fine dust
// into a faint film once a pixel spans more than one grain.
const powderLight = /* glsl */ `
  #if defined(USE_MAP) && (defined(RIDER_POWDER) || defined(RIDER_SKI))
    vec2 snowUV=vMapUv;
    #ifdef RIDER_SKI
      // Both skis share a program. Along the topsheet U runs tail to tip.
      float loaded=.68*(1.-exp(min(0.,lookWorld.z)/32.));
      float binding=1.-smoothstep(.15,.235,abs(snowUV.x-.477));
      float tips=smoothstep(.801,.95,snowUV.x)+1.-smoothstep(.046,.165,snowUV.x);
      float top=1.-step(.204,snowUV.y);
      float catchment=top*(.055+.78*binding+.58*tips)+.73*step(.412,snowUV.y);
      catchment*=smoothstep(-.1,.52,n.y);
      float underBoot=top*(1.-smoothstep(.093,.166,abs(snowUV.x-.477)));
      ao*=1.-.78*underBoot;
      snowUV*=vec2(220.,185.);
    #else
      float loaded=snowLoad;
      float shelf=smoothstep(-.2,.84,suitUp);
      #ifdef RIDER_SHELL
        float shoulder=smoothstep(1.32,1.505,suitPoint.y);
        float arm=smoothstep(.20,.27,abs(suitPoint.x));
        float catchment=max(shoulder,arm*.22)*(.085+.34*shelf+.23*shellCavity);
        snowUV*=267.;
      #elif defined(RIDER_BIB)
        float hem=1.-smoothstep(.15,.39,suitPoint.y);
        float catchment=(1.-smoothstep(.28,.60,suitPoint.y))*
          (.22+.48*hem+.24*shelf+.64*(1.-bibRelief.x));
        snowUV*=245.;
      #elif defined(RIDER_BOOT)
        float catchment=.14+.38*shelf+.24*smoothstep(.09,.21,suitPoint.y)+.19*metal;
        snowUV*=145.;
      #elif defined(RIDER_HELMET)
        float catchment=.54*smoothstep(1.768,1.858,suitPoint.y)*shelf;
        snowUV*=168.;
      #else
        float catchment=(1.-step(-.95,suitPoint.y))*(.71+.29*shelf);
        snowUV*=93.;
      #endif
    #endif
    float footprint=max(fwidth(snowUV.x),fwidth(snowUV.y));
    float deposit=clamp(loaded*catchment,0.,1.);
    #ifdef RIDER_HELMET
      // The balaclava shares the shell atlas below the goggle opening.
      float mask=(1.-smoothstep(1.64,1.70,suitPoint.y))*smoothstep(.01,.06,suitPoint.z);
    #else
      const float mask=0.;
    #endif
    if(deposit+mask>0.) {
      float resolved=1.-smoothstep(.38,1.12,footprint);
      float grain=0.;
      if(resolved>0.) {
        vec2 cell=floor(snowUV);
        vec2 f=fract(snowUV);
        f=f*f*(3.-2.*f);
        vec4 hash=fract((cell.x+vec4(0.,1.,0.,1.))*.1031+(cell.y+vec4(0.,0.,1.,1.))*.3713);
        hash*=hash+33.33;
        hash=fract(hash*(hash+hash));
        grain=mix(mix(hash.x,hash.y,f.x),mix(hash.z,hash.w,f.x),f.y)-.5;
      }
      #ifdef RIDER_HELMET
        ambient+=mask*indirect*(.036+.114*grain*resolved);
        specular*=1.-.84*mask;
      #endif
      float fleck=smoothstep(.275,.49,grain+.24*deposit);
      float cover=min(1.,deposit*(.011+mix(.082*deposit,1.52*fleck,resolved)));
      float flash=resolved*smoothstep(.32,.48,grain);
      vec3 ice=mix(vec3(.76,.91,1.18),vec3(1.04,1.10,1.18),visibility);
      float glint=flash*smoothstep(.44,.98,nh);
      ambient=mix(ambient,ice,cover);
      beam=mix(beam,vec3(.84*front+.14+glint*1.8),cover);
      specular*=1.-cover;
    }
  #endif
`

// In shade a narrow opening overhead and the snow underfoot illuminate
// opposite sides of each fold. The shoulder facing the dawn sees the warm
// edge of the sky through the same rough reflection used for the fabric.
export const clothLight = /* glsl */ `
  vec3 r=reflect(-v,n);
  float up=max(0.,dot(n,normalize(vec3(alpineSun.x*.42,1.,alpineSun.z*.42))));
  float down=max(0.,-n.y);
  vec3 snow=snowBounce(.65);
  vec3 fill=alpineSky*(.46+3.55*up*up)+snow*(.39+1.08*down*down);
  // Open banks light vertical folds even when a tree or the pipe lip
  // blocks the direct beam. The slope rises towards +Z behind the rider.
  float shade=1.-visibility;
  vec3 bounce=snowBounce(.48);
  #ifndef RIDER_BIB
    float bank=max(0.,dot(n,vec3(-.48,-.55,.68)));
    fill+=shade*(bounce*(.52+.72*bank+.33*down)+alpineSky*(.46+up));
  #endif
  float openSky=smoothstep(-.22,.58,r.y);
  vec3 nap=fibre*(.24+1.8*grazing);
  vec3 cloth=base*(1.-metal)*(1.-envF)*fill;
  cloth+=nap*(alpineSky*up*openSky+snow*down*.52);
  cloth+=min(reflection,vec3(1.4))*(envF*spec+fibre*(.05+.85*grazing)*openSky);
  // Snow returns warm light to the back even when the shadow map
  // sees open sun above a fold that faces away from the beam.
  ambient=mix(cloth,ambient,visibility*smoothstep(0.,.32,front));
  // Forward scatter rises sharply at grazing angles. The beam is shadowed
  // by both the rider and the course. Only the sky lobe survives in shade.
  float forward=max(0.,dot(-v,l));
  beam+=fibre*front*grazing*grazing*(1.-nv)*(2.8+8.2*forward);
  ambient+=fibre*alpineSky*grazing*(.45+openSky);
  // Cloth fibres scatter across the bright edge of the valley. Restrict
  // the broad lobe to exposed, grazing folds facing the downhill opening.
  float wrap=grazing*max(0.,nl+.26);
  ambient+=shade*fibre*wrap*(2.3*bounce+2.*alpineSky*openSky);
  ao*=bodyAccess*ao*mix(1.,bodyAccess,shade);
  #ifdef RIDER_BIB
    float thigh=bibRelief.y;
    ambient+=fibre*alpineSky*(.23+1.15*up)*thigh;
    ambient+=fibre*bibRelief.z*(alpineSky*(.74*up+1.2*grazing)+snow*.17*down);
    // In tree shade the bib sees a narrow sky opening and a much wider
    // snow bank. Light returned by the trousers carries the fabric dye.
    // A broad sheen follows the fold normals and fades inside each crease.
    float bank=max(0.,dot(n,vec3(-.36,-.72,.59)));
    // Bent legs screen part of the sky over the gaiter. The outer
    // thigh still receives the open sky and the facing snow bank.
    float windowLight=up*up;
    float exposure=.31+1.58*thigh;
    vec3 returnLight=base*exposure*(bounce*(.58+2.3*bank*bank+1.3*down)+alpineSky*(.35+6.*windowLight));
    returnLight+=fibre*alpineSky*openSky*(.55*windowLight+1.35*grazing);
    // The high bank behind the skier lights the back of each bent leg.
    // Fade it into the gap and cut it off under the jacket's overhang.
    float rear=1.-smoothstep(-.105,.015,suitPoint.z);
    float outside=smoothstep(.015,.105,abs(suitPoint.x));
    float seat=rear*smoothstep(.50,.62,suitPoint.y)*(1.-smoothstep(.83,.90,suitPoint.y));
    float bankSky=smoothstep(-.69,.65,n.y+.58*n.z);
    float hemShadow=smoothstep(.772,.83,suitPoint.y);
    ao*=1.-seat*max((1.-outside)*.80,hemShadow*.85);
    ambient=mix(ambient,mix(.76*ambient,returnLight,bibRelief.z),shade);
    ambient+=shade*seat*outside*(.31+.69*bankSky)*(base*bounce*2.52+fibre*alpineSky*.64);
    ao*=bibRelief.x*bodyAccess;
    beam*=mix(.61,1.,bibRelief.x);
  #else
    // A rough shell reflects a wider patch of blue sky than the mirror ray.
    ambient+=shade*envF*alpineSky*(.78+.55*up);
    // Wide sky highlight on the ripstop, with softer return in the troughs.
    ambient+=fibre*grazing*(alpineSky*(1.25+1.8*up)+bounce*.43);
    #ifdef RIDER_SHELL
      ao*=1.-.39*shellCavity;
      beam*=1.-.22*shellCavity;
    #endif
    float trim=smoothstep(.18,.6,metal);
    ambient+=trim*reflection*.19;
    specular+=front*trim*(.25+.75*pow(nh,14.));
  #endif
  // The liners and adjacent panels return some diffuse light even
  // where both legs block the direct view of the sky and snow.
  ao=mix(.065,1.,ao);
  ${powderLight}
`

// The rider's atlas masks select finishes inside the existing draw groups.
// These lobes supplement GGX with the wider highlights from satin surfaces.
export const gearLight = /* glsl */ `
  #if defined(RIDER_HELMET) && defined(USE_MAP)
    if(vMapUv.y>.278 && vMapUv.x>.356) {
      // Webbing over the hard shell. The rough fibres scatter sky light.
      ambient+=sqrt(base)*indirect*.34;
      specular*=.55;
    } else {
      float edge=lookFifth(1.-nv);
      float coat=smoothstep(1.68,1.76,suitPoint.y)*smoothstep(.08,.46,base.g);
      specular+=front*coat*(1.85*pow(nh,112.)+.55*edge);
      ambient+=coat*alpineSky*(.72*edge+.21*max(0.,n.y));
    }
  #endif
  #if defined(RIDER_BOOT) || defined(RIDER_SKI)
    // A small curved face on a clasp or a binding spans several reflection
    // directions. Integrate over it even when the highlight is subpixel.
    float shadeWeight=1.-visibility;
    float alloy=smoothstep(.20,.72,metal);
    // A polished facet facing the sky returns a broad, cool highlight.
    // Keep the facing rubber dark. Apply the snow coating afterwards.
    float skyFace=smoothstep(-.20,.45,reflect(-v,n).y);
    vec3 skylight=vec3(.54,.70,.95)*shadeWeight;
    ambient+=alloy*(.32*indirect+.43*reflection);
    specular+=alloy*front*(.25+1.2*pow(nh,10.));
    #ifdef RIDER_BOOT
      float satin=(1.-nv)*(1.-nv);
      ambient+=(1.-alloy)*(.057*indirect+.29*satin*reflection);
      specular+=(1.-alloy)*front*(.12*satin+.17*pow(nh,22.));
      float shell=smoothstep(.055,.086,suitPoint.y);
      // The moulded shell clears the rubber sole. Its curved instep
      // reflects a strip of sky and the heel sees the bank behind it.
      ambient*=1.-shadeWeight*.68*(1.-shell)*(1.-alloy);
      ambient+=shell*shadeWeight*base*(1.-alloy)*snowBounce(.48)*(1.2+.75*max(0.,n.z));
      ambient+=skylight*(shell*(.24+.31*satin)*skyFace+alloy*(.41+skyFace));
    #elif defined(USE_MAP)
      // Grazing reflections on the clearcoat along both topsheets.
      if(vMapUv.y<.204) {
        float coat=(1.-nv)*(1.-nv)*(1.-alloy);
        ambient+=coat*reflection*.32;
        specular+=front*coat*.34;
        ambient+=skylight*skyFace*.08*coat;
      } else if(vMapUv.y<.29) {
        // Waxed running surface. Keep it distinct from the polished edges
        // even in a backlit grab when the sun is behind the ski.
        ambient=base*indirect+.044*snowBounce(visibility);
        specular*=.24;
      } else if(vMapUv.y<.412) {
        // The two millimetres of ground steel and the rolled upper lip
        // collect the horizon. Fade the reflection up the dark sidewall.
        float edge=1.-smoothstep(.366,.373,vMapUv.y);
        ambient+=edge*(.54*indirect+.22*reflection)+skylight*(edge*(.57+.52*skyFace)+.18*skyFace);
      } else if(vMapUv.y>.412) {
        // The binding has metal jaws above a black mounting plate.
        ambient+=skylight*(.78+1.45*alloy)*(.73+.27*skyFace);
      }
    #endif
  #endif
  ${powderLight}
`
