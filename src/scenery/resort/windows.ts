// Atlas coordinates start at the top left. Finish codes come from shop.ts.
export const windows = /* glsl */ `
  if (vFinish.x < -4.5) {
    vec3 n = normalize((vec4(normalize(vNormal),0.) * viewMatrix).xyz);
    vec3 right = cross(vec3(0.,1.,0.), n);
    right *= inversesqrt(max(.001,dot(right,right)));
    vec3 up = cross(n,right);
    vec2 p = vMapUv*2.-1.;
    vec3 light;
    if (vFinish.x > -5.5) {
      // Slightly convex silvered mirror. The rim masks the bevel.
      n = normalize(n + .12*p.x*right + .145*p.y*up);
      vec3 r = reflect(-lookV,n);
      vec3 sky = skyReflection(r,.021,.94);
      float sun = smoothstep(.9996,.99997,dot(r,alpineSun))*lookSun;
      light = mix(vec3(1.51,1.75,2.02),sky,smoothstep(-.13,-.088,r.y))*.85 + alpineFlux*sun*57.;
      light *= 1.-.62*smoothstep(.89,1.,max(abs(p.x),abs(p.y)));
    } else if (vFinish.x > -6.5) {
      // Parabolic reflector behind fluted glass. The apparent bulb and
      // the bright return move behind the stationary seal as the eye moves.
      vec2 q = p - .43*vec2(dot(lookV,right),dot(lookV,up));
      float a = length(q);
      float ring = 1.-smoothstep(.038,.18,abs(a-.66));
      float flute = .83 + .17*cos(44.*p.x)*cos(13.*p.y);
      float rim = smoothstep(.82,.91,length(p));
      float returnLight = (.085 + ring*1.48 + .26*smoothstep(.27,.46,a)) * flute;
      vec3 r = reflect(-lookV,normalize(n+.39*(p.x*right+p.y*up)));
      light = vec3(.82,.95,1.) * returnLight * (1.-.83*rim)
        + .21*skyReflection(r,.09,.9) + alpineFlux*smoothstep(.998,1.,dot(r,alpineSun))*lookSun*7.;
    } else if (vFinish.x > -7.5) {
      // Amber dome over a parked polished rotor, with a ribbed lower skirt.
      float v = vMapUv.y;
      float rotor = dot(n,normalize(vec3(-.74,.08,.67)));
      float core = smoothstep(.1,.24,v)*(1.-smoothstep(.63,.78,v));
      float blade = smoothstep(.68,.97,abs(rotor));
      vec3 r = reflect(-lookV,n);
      float ribs = .83+.17*cos(v*77.);
      light = vec3(1.,.265,.012)*(.36 + core*(.35+blade*2.6))*ribs +
        skyReflection(r,.065,.85)*(.09+.42*lookFifth(1.-abs(dot(lookV,n))));
    } else {
      light = vec3(.18,2.6,.61);
    }
    gl_FragColor.rgb = distanceAir(light,lookWorld);
  } else if (vFinish.x < 0.) {
    bool cab = vFinish.x < -1.5 && vFinish.x > -3.5;
    // Interpolation can move even constant finish ids by one ulp on NVIDIA.
    bool screen = cab && vFinish.x > -2.5;
    vec2 uv = vMapUv;
    vec3 n = normalize((vec4(normalize(vNormal),0.) * viewMatrix).xyz);
    vec3 right = normalize(cross(vec3(0.,1.,0.), n));
    // Two laminated interfaces. Use the unpainted normal, not the dimple
    // map on the frame. Slight bow in the windscreen bends the horizon.
    if (screen) n = normalize(n + vec3(0.,.148 * (uv.y-.5),0.));
    float nv = clamp(abs(dot(n,lookV)),.001,1.);
    float f = .045 + .955 * lookFifth(1.-nv);
    float fresnel = 2.*f/(1.+f);
    vec3 r = reflect(-lookV,n);
    float frost = texture2D(paneAtlas,vec2(.003,.503)+vec2(vFinish.y<0. ? 1.-uv.x : uv.x,1.-uv.y)*.494).r;
    if (screen) {
      vec2 blade = vec2((abs(uv.x-.5)-.195)*1.82, (uv.y-.032)*1.325);
      float radius = length(blade);
      float sweep = smoothstep(.408,.42,radius)*(1.-smoothstep(1.124,1.135,radius));
      sweep *= smoothstep(-.012,.005,blade.x+.51*blade.y) *
               smoothstep(-.012,.005,.193*blade.y-blade.x);
      float trail = smoothstep(.83,1.,sin(179.*radius)+.17*cos(251.*radius));
      frost = frost * (1.-.89*sweep) + .022*(1.-sweep) + .005*sweep*trail;
    }
    // Parallax remains continuous across mullions. Each layer has a
    // different setback from the pane. Clamp grazing views to the jamb.
    vec2 q = vec2((uv.x-.5)*(screen ? 1.82 : .98)+vFinish.y, .5-uv.y);
    vec2 slide = vec2(-dot(right,lookV),dot(cross(n,right),lookV))/max(.26,nv);
    vec3 room;
    if (cab) {
      vec2 scale = vec2(.39,.946);
      vec2 back = clamp(.5+scale*(q+slide*.76),.025,.975);
      vec2 front = clamp(.5+scale*(q+slide*.28),.025,.975);
      vec3 rear = texture2D(paneAtlas,vec2(0.,.375)+back*vec2(.5,.125)).rgb;
      vec4 dash = texture2D(paneAtlas,vec2(.5,.375)+front*vec2(.5,.125));
      room = mix(.115*rear*rear,.23*dash.rgb*dash.rgb,dash.a)*vec3(.42,.89,1.);
    } else {
      // Project a ray onto the timber wall, coat rail and worktop. The
      // timing room occupies the right half of each row in rooms.mjs.
      vec2 start = vec2(vFinish.x < -3.5 ? .75 : .25,.0625);
      vec2 scale = vec2(.1,.125/1.8);
      q.y *= 1.28;
      vec2 limit = vec2(.244,.059);
      vec2 farUV = (q+slide*1.34)*scale;
      vec3 wall = texture2D(paneAtlas,start+clamp(farUV,-limit,limit)).rgb;
      vec4 chair = texture2D(paneAtlas,start+vec2(0.,.125)+clamp((q+slide*.82)*scale,-limit,limit));
      vec4 desk = texture2D(paneAtlas,start+vec2(0.,.25)+clamp((q+slide*.32)*scale,-limit,limit));
      float lamp = smoothstep(.68,.85,wall.g)*smoothstep(.76,.99,wall.r);
      float display = smoothstep(.45,.85,desk.b);
      room = (.39 + lamp*1.9)*wall*wall;
      room *= 1.-.63*smoothstep(.188,.265,abs(farUV.x));
      room = mix(room,chair.rgb*chair.rgb*.49,chair.a);
      room = mix(room,desk.rgb*desk.rgb*(.32+display*.79),desk.a);
    }

    // The huts sit on level pads. Use the local horizon instead of the
    // steep downhill probe projection used for a skier's visor.
    vec3 sky = skyReflection(r,.055,.85);
    float slope = r.y/max(.01,length(r.xz))-.025*r.z;
    vec2 forest = vec2(fract(atan(r.x,-r.z)*.63662+.23),clamp(.535-slope*2.75,.01,.99));
    float fir = texture2D(paneAtlas,.5+forest*.5).r;
    vec3 snow = mix(vec3(.28,.48,.79),vec3(1.43,1.83,2.15),smoothstep(-.255,-.073,slope));
    vec3 vista = mix(snow,sky,smoothstep(-.099,-.067,slope));
    vista = mix(vista,vec3(.035,.066,.09),fir*.68);
    // A small, directional solar reflection only on sunlit panes.
    float sun = smoothstep(.99968,.99997,dot(r,alpineSun))*lookSun*max(0.,dot(n,alpineSun));
    vec3 light = (1.-fresnel)*room + fresnel*(vista*vec3(.76,.97,1.11)+alpineFlux*sun*92.);
    vec2 edges = min(uv,1.-uv);
    light *= .58+.42*smoothstep(.012,.063,min(edges.x,edges.y));
    light = mix(light,vec3(.38,.51,.64)+.44*alpineFlux*lookSun,clamp(frost*.85,0.,1.));
    gl_FragColor.rgb = distanceAir(light,lookWorld);
  }
`
