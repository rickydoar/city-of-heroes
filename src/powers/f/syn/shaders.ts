import { HEAD } from './glsl';

/**
 * Ground decals projected onto whatever the depth buffer holds inside a box.
 * uK 0..1 life, uP heat, uQ growth radius 0..1, uV.x mode.
 * Modes: 0 scorched cracks, 1 lava, 2 lightning figure, 3 shadow pool, 4 shock front, 5 vortex, 6 frost cracks.
 */
const decal = /* glsl */`${HEAD}
uniform mat4 uInvVP, uInvM;
void main(){
  vec2 suv = gl_FragCoord.xy/uRes;
  float z = texture2D(tScene, suv).a;
  vec4 far = uInvVP*vec4(suv*2.0-1.0, 1.0, 1.0);
  vec3 rd = normalize(far.xyz/far.w - cameraPosition);
  vec3 fw = -vec3(viewMatrix[0][2], viewMatrix[1][2], viewMatrix[2][2]);
  vec3 W = cameraPosition + rd*(z/max(dot(rd,fw),1e-3));
  vec3 N = normalize(cross(dFdx(W), dFdy(W)));
  vec3 L = (uInvM*vec4(W,1.0)).xyz;
  vec2 q = L.xz; float r = length(q);
  if (z > 5000.0 || r > 1.0 || abs(L.y) > 1.0) discard;
  float mask = smoothstep(1.0,0.6,abs(L.y)) * smoothstep(0.35,0.7,abs(N.y));
  vec2 o = vec2(uSeed*7.1, uSeed*3.3);
  float S = uV.y; // metres per unit
  vec2 wm = W.xz;
  vec3 n1 = nz(q*0.7+o), n2 = nz(wm*0.35+o), n3 = fl(wm*0.12+o);
  vec3 G = texture2D(tGround, q*0.5+0.5).rgb;
  float grow = smoothstep(uQ, uQ-0.25, r+(n1.r-0.5)*0.3);
  float edge = smoothstep(1.0,0.75,r);
  vec3 c = vec3(0.0); float a = 0.0;
  int mode = int(uV.x+0.5);
  if (mode == 0) {
    float soot = max(G.b*0.7, smoothstep(0.8,0.2,r+(n1.r-0.5)*0.6)*0.5);
    a = clamp(soot*0.75 + G.r*0.7, 0.0, 0.85)*grow;
    float heat = uP*(1.15-r*0.9)*(0.7+0.5*n2.r);
    float flick = 0.8+0.2*sin(uTime*3.0+n2.g*20.0);
    float ht = min(heat,1.2)*(G.r*0.75+G.g*0.3);
    vec3 e = mix(ramp(uC1, ht), fireRamp(ht), uV.z);
    float gate = smoothstep(0.4,0.7,n1.g*0.5+n3.r*0.6);
    c = e*(G.r*0.9+G.g*0.2)*min(heat,1.5)*flick*grow*(0.15+0.85*gate);
    c += hue(uC2)*smoothstep(0.85,1.05,n2.g*0.6+n3.b*0.6)*soot*uP*0.5*grow;
  } else if (mode == 1) {
    float body = smoothstep(0.95,0.7,r+(n1.r-0.5)*0.5)*grow;
    vec2 w = wm*0.16 + (n3.r-0.5)*0.4;
    float l1 = texture2D(tLava, w + vec2(uTime*0.01, 0.0)).r;
    float l2 = texture2D(tLava, w*1.7 + vec2(0.3, -uTime*0.013)).r;
    float lava = max(l1, l2*0.85);
    float open = clamp(uP*(1.25-r) + (n1.r-0.5)*0.7 + G.g*0.5, 0.0, 1.4);
    float t = clamp(smoothstep(0.35,1.0,lava)*open*1.1 + G.r*uP*0.6, 0.0, 1.3);
    float rad = smoothstep(0.5,0.7,nz(wm*0.08+o+uTime*0.02).r);
    c = mix(fireRamp(t), ramp(uC2,t), rad*uV.z)*smoothstep(0.1,0.5,t)*1.2*body;
    a = body*0.92;
    c += vec3(0.02,0.018,0.016)*(uAmb+uSunCol*0.3)*a*4.0*(0.5+n2.g)/uGain;
  } else if (mode == 2) {
    float fig = texture2D(tLava, q*0.5+0.5).b;
    float fr = floor(uTime*14.0);
    float gate = smoothstep(0.35,0.65,nz(q*0.8+vec2(h11(fr+uSeed),h11(fr*1.7))).r + uV.z);
    float pulse = 0.5+0.5*sin(r*18.0-uTime*14.0+n1.r*4.0);
    a = clamp(fig + G.b*0.5, 0.0, 0.8)*grow;
    c = (ramp(uC1, fig*0.9)*fig*fig*gate*(0.5+pulse*0.6)*1.3 + ramp(uC2,0.5)*fig*0.25)*uP*grow;
  } else if (mode == 3) {
    float ang = atan(q.y,q.x)/6.2831;
    vec3 s = fl(vec2(r*0.8-uTime*0.12, ang*3.0+r*0.6)+o);
    float body = smoothstep(1.0,0.55,r+(n1.r-0.5)*0.5+(s.g-0.5)*0.4)*grow;
    a = body*0.8;
    float vein = smoothstep(0.8,1.1,s.g*0.8+n2.b*0.4)*smoothstep(0.2,0.6,r);
    c = (ramp(uC1, 0.4+vein*0.4)*vein*0.6 + uC2*s.r*0.03)*body*uP;
    c += vec3(0.004,0.003,0.008)*a;
  } else if (mode == 4) {
    float R = 0.08+0.85*(1.0-pow(1.0-uK,3.0));
    float ang = atan(q.y,q.x)/6.2831;
    vec3 s = fl(vec2(r*0.6-uK*0.8, ang*4.0)+o);
    float d = r-R+(n1.r-0.5)*0.18+(s.g-0.5)*0.1;
    float front = smoothstep(0.03,0.0,d)*smoothstep(-0.18,0.0,d);
    float f = (1.0-uK)*(1.0-uK);
    float m = front*smoothstep(0.45,0.85,s.g+n2.r*0.3)*f;
    c = ramp(uC1, 0.3+m*0.6)*m*uP*0.7;
    a = m*uV.z; c += uC2*(uAmb+uSunCol*0.4)*a/uGain;
  } else if (mode == 5) {
    float ang = atan(q.y,q.x)/6.2831;
    vec3 s = fl(vec2(r*0.7+uTime*0.35, ang*3.0+r*1.2-uTime*0.25)+o);
    vec3 s2 = fl(vec2(r*1.3+uTime*0.5, ang*5.0+r*1.5-uTime*0.4)+o*2.0);
    float body = smoothstep(1.0,0.5,r+(n1.r-0.5)*0.4)*grow;
    float st = smoothstep(0.72,1.05,s.g*0.7+s2.g*0.5)*body;
    a = body*(0.25+0.4*s.r)*(1.0-r*0.5);
    c = (ramp(uC1,0.3+st*0.6)*st*0.6 + uC2*st*st*0.2)*uP;
  } else {
    float fig = max(G.r, texture2D(tLava, q*0.5+0.5).b*uV.z);
    float halo = max(G.g, fig*0.6);
    float pulse = pow(0.5+0.5*sin(r*14.0-uTime*10.0+n1.r*5.0),3.0);
    float frost = smoothstep(0.9,0.3,r+(n1.r-0.5)*0.7)*smoothstep(0.3,0.7,n2.r+halo*0.6)*grow;
    a = frost*0.35;
    c = vec3(0.55,0.68,0.8)*(uAmb+uSunCol*0.5)*a/uGain;
    c += ramp(uC1, fig*(0.5+pulse*0.5))*(fig*(0.3+pulse*0.9)+halo*0.1)*uP*grow*0.9;
  }
  float k = uA*mask*edge;
  gl_FragColor = outc(c*k*uGain, a*k);
}`;

/** Camera-facing billboard effects. uV.x mode: 0 plasma star, 1 singularity lens, 2 shock ring, 3 haze, 4 Cherenkov burst. */
const sprite = /* glsl */`${HEAD}
uniform vec3 uCenter; uniform float uSize;
void main(){
  vec2 p = vUv*2.0-1.0; float r = length(p); if (r>1.0) discard;
  vec2 suv = gl_FragCoord.xy/uRes; vec2 asp = vec2(uRes.y/uRes.x,1.0);
  float edge = smoothstep(1.0,0.7,r);
  int mode = int(uV.x+0.5);
  vec3 c = vec3(0.0); float a = 0.0;
  float ang = atan(p.y,p.x)/6.2831;
  if (mode == 0) {
    // boiling star: granulated disc inside r=0.4, corona and prominences beyond
    float R = 0.4; float d = r/R;
    vec2 w = fl(p*0.8+uSeed+uTime*0.05).rg-0.5;
    if (d < 1.0) {
      float zz = sqrt(1.0-d*d);
      vec3 sp = vec3(p/R, zz);
      float ca = cos(uTime*0.4), sa = sin(uTime*0.4); sp.xz = mat2(ca,sa,-sa,ca)*sp.xz;
      vec3 g1 = nz(sp.xy*0.9+sp.z*0.5+w*0.3+uTime*0.04), g2 = nz(sp.zy*2.1-uTime*0.07+g1.r*0.3);
      float gran = g1.g*0.6+g2.g*0.5+g2.r*0.3;
      float t = (smoothstep(0.35,1.15,gran)*0.85+0.2)*(0.55+0.45*zz)*uP;
      c = mix(ramp(uC1,t), fireRamp(t), uV.y)*1.2;
      c += ramp(uC2, 0.7)*smoothstep(0.7,0.95,g2.b)*0.5;
      a = smoothstep(1.0,0.93,d)*0.95;
      c *= smoothstep(1.02,0.95,d);
    }
    vec3 s = fl(vec2(r*0.9-uTime*0.5, ang*3.0+uSeed)+w*0.2);
    vec3 s2 = fl(vec2(r*1.6-uTime*0.8, ang*6.0-uTime*0.05+uSeed));
    float out1 = max(r-R*0.95,0.0);
    float cor = exp(-out1*9.0)*(0.4+1.4*s.g*s2.g*1.6)*smoothstep(R*0.8,R,r);
    float rays = exp(-out1*4.0)*smoothstep(0.55,0.9,s2.g)*smoothstep(R*0.9,R*1.05,r);
    c += (ramp(uC1, 0.2+cor*0.6)*cor*0.9 + ramp(uC2, 0.3+rays*0.5)*rays*0.6)*uP;
    a = max(a, clamp(cor*0.3,0.0,0.4));
  } else if (mode == 1) {
    // gravitational lens around a black core of radius 0.3
    float R = 0.3; float d = r/R;
    float bend = (R*R)/max(r*r,R*R*0.5)*edge;
    vec2 dir = p/max(r,1e-3); vec2 tang = vec2(-dir.y,dir.x);
    float sc = uSize/max(vZ,1.0)*0.9;
    vec2 off = (-dir*bend*0.55 + tang*bend*0.25)*sc*asp;
    vec3 bg = vec3(0.0);
    if (uHasScene>0.5) {
      float bz = texture2D(tScene, suv+off).a; if (bz < vZ-uSize) off = vec2(0.0);
      bg = vec3(texture2D(tScene,suv+off).r, texture2D(tScene,suv+off*1.06).g, texture2D(tScene,suv+off*1.12).b);
    }
    float core = smoothstep(1.02,0.96,d);
    float ring = exp(-sq((d-1.05)*22.0));
    vec3 s = fl(vec2(r*1.5+uTime*0.6, ang*2.0+r*2.0-uTime*0.5)+uSeed);
    float halo = exp(-(d-1.0)*2.2)*step(0.95,d);
    float swirl = smoothstep(0.45,0.9,s.g)*halo;
    float lensA = uHasScene>0.5 ? smoothstep(0.0,0.25,bend)*edge*step(vZ-uSize*0.6, sceneZ()) : 0.0;
    vec3 e = (mix(uC1,vec3(1.0),0.5)*ring*1.8 + ramp(uC2,0.3+swirl*0.7)*swirl*1.2 + uC2*halo*0.12)*uP;
    a = max(core, lensA*0.95);
    vec3 back = bg*(1.0-core)*(1.0-halo*0.75)*lensA*0.95;
    gl_FragColor = outc((back + e*uGain*edge)*uA, a*uA);
    return;
  } else if (mode == 2) {
    float R = 0.1+0.8*(1.0-pow(1.0-uK,3.0));
    vec3 n = nz(vec2(ang*3.0, r*0.5)+uSeed);
    float d = (r-R+(n.r-0.5)*0.1)/0.1;
    float w = exp(-d*d)*(1.0-uK);
    vec2 dir = p/max(r,1e-3);
    if (uHasScene>0.5) {
      vec2 off = dir*w*(-d*0.7+0.5)*0.05*uP*asp*clamp(uSize/vZ,0.3,1.2);
      vec3 bg = vec3(texture2D(tScene,suv-off).r, texture2D(tScene,suv-off*1.1).g, texture2D(tScene,suv-off*1.2).b);
      float behind = clamp((sceneZ()-(vZ-uSize))/max(uSize*0.5,0.5),0.0,1.0);
      a = smoothstep(0.0,0.2,w)*behind;
      gl_FragColor = outc((bg*a*(1.0+0.2*w) + uC1*w*w*uQ*uGain*behind)*uA, a*uA);
      return;
    }
    c = uC1*w*w*uQ;
  } else if (mode == 3) {
    if (uHasScene<0.5) discard;
    vec3 n = fl(p*0.9+vec2(uSeed,-uTime*0.7)); vec3 n2 = nz(p*1.3+vec2(uTime*0.1,-uTime*1.1)+uSeed);
    float m = (1.0-r*r)*uA;
    vec2 off = ((n.rg+n2.rg)-1.0)*m*0.02*uP*asp;
    float behind = clamp((sceneZ()-(vZ-uSize*0.5))/max(uSize*0.5,0.5),0.0,1.0);
    a = smoothstep(0.0,0.3,m)*behind;
    gl_FragColor = outc(texture2D(tScene,suv+off).rgb*a, a); return;
  } else {
    // starburst of fine rays
    vec3 s = fl(vec2(r*0.25-uK*0.6, ang*5.0+uSeed));
    vec3 s2 = nz(vec2(ang*9.0+uSeed, 0.3+uSeed));
    float R = 0.3+0.7*(1.0-pow(1.0-uK,3.0));
    float ray = smoothstep(0.5,0.85,s.g)*smoothstep(0.4,0.8,s2.b+0.15)*smoothstep(R,R*0.3,r);
    float core = exp(-r*r*30.0);
    float f = (1.0-uK)*(1.0-uK);
    c = (ramp(uC1, 0.4+ray*0.6+core)*ray*1.1 + mix(uC1,vec3(1.0),0.6)*core*2.5 + uC1*exp(-r*6.0)*0.25)*f*uP;
    a = clamp(ray,0.0,1.0)*f*0.15;
  }
  gl_FragColor = outc(c*uA*edge*uGain, a*uA*edge);
}`;

/**
 * Flowing energy on a mesh. uv.x around, uv.y along.
 * uV: x mode, y scroll speed, z spin, w tiling. Modes: 0 disc/funnel swirl, 1 column, 2 cone wake, 3 shell, 4 vapour wall.
 */
const flow = /* glsl */`${HEAD}
void main(){
  int mode = int(uV.x+0.5);
  vec3 V = normalize(cameraPosition-vW); vec3 N = normalize(vN);
  float ndv = abs(dot(N,V));
  float x = vUv.x, y = vUv.y; float T = max(1.0,floor(uV.w+0.5));
  vec2 q = vec2(y*1.0 - uTime*uV.y, x*T + uTime*uV.z + uSeed);
  vec3 w = fl(q*vec2(0.8,1.0)+uSeed);
  vec3 f = fl(q + (w.rg-0.5)*0.3);
  vec3 f2 = fl(q*vec2(2.1,2.0) + vec2(-uTime*uV.y*0.7, 0.37) + (w.r-0.5)*0.2);
  float ridge = nz(q*vec2(1.5,1.0)+(f.r-0.5)*0.4).b;
  float soft = softZ(vZ, 1.5)*smoothstep(2.0,10.0,vZ);
  vec3 c = vec3(0.0); float a = 0.0;
  if (mode == 0) { // accretion disc / funnel: y = 0 inner .. 1 outer
    vec2 s = vec2(y*0.8 + uTime*uV.y, x*T + y*1.5 - uTime*uV.z + uSeed);
    vec3 g = fl(s); vec3 g2 = fl(s*vec2(1.9,2.0)+g.r*0.25+0.5);
    float prof = smoothstep(0.0,0.12,y)*smoothstep(1.0,0.45,y+(g.r-0.5)*0.4);
    float dens = clamp((g.g*0.8+g2.g*0.6+g.r*0.3-0.6)*1.6,0.0,1.2)*prof;
    float t = (0.25+dens*0.8)*(1.3-y)*uP;
    c = mix(ramp(uC1,t), ramp(uC2,t), smoothstep(0.1,0.6,y))*dens*1.2*(1.2-y);
    a = clamp(dens*1.3,0.0,0.85)*uQ;
    c += uC3*(uAmb+uSunCol*0.3)*a/uGain;
  } else if (mode == 1) { // column
    float prof = smoothstep(0.0,0.06,y)*smoothstep(1.0,0.55,y+(f.r-0.5)*0.5);
    float face = pow(ndv,2.2);
    float dens = clamp((f.g*0.8+f2.g*0.6+ridge*0.3-0.6)*1.8,0.0,1.2)*prof*face;
    float core = pow(ndv,8.0)*prof*(0.3+f.r);
    float t = (0.25+dens*0.7 + core*0.4)*uP;
    c = mix(ramp(uC1,t), fireRamp(t), uK)*clamp(dens*1.2+core*0.5,0.0,1.3)*1.0;
    c += ramp(uC2,0.6)*smoothstep(0.7,0.95,ridge)*prof*face*uP*0.5;
    a = clamp(dens,0.0,0.8)*uQ*0.7;
  } else if (mode == 2) { // cone wake, apex at y=0
    float prof = smoothstep(0.0,0.1,y)*smoothstep(1.0,0.3,y+(f.r-0.5)*0.5);
    float rim = mix(0.3,1.1,pow(1.0-ndv,1.5))*smoothstep(0.05,0.5,ndv);
    float dens = clamp((f.g+f2.g*0.5-0.75)*2.0,0.0,1.0)*prof*rim;
    float front = exp(-sq((y-0.25)*6.0))*prof*rim*f.r;
    c = (ramp(uC1,0.35+dens*0.6)*dens*1.0 + uC2*front*0.2)*uP;
    a = clamp(dens,0.0,0.6)*uQ*0.5;
  } else if (mode == 3) { // expanding shell
    vec3 n = nz(vO.xz*0.8+vO.y*0.6+uSeed); vec3 n2 = fl(vO.xy*1.3+uSeed*2.0-uTime*0.3);
    float m = smoothstep(0.55+uK*0.25,0.9+uK*0.25,n.r*0.7+n2.g*0.6);
    float rim = pow(1.0-ndv,2.5)*smoothstep(0.0,0.35,ndv);
    float k = (1.0-uK);
    c = ramp(uC1,0.3+rim*m*0.9)*(rim*1.2+0.05)*m*k*uP;
    a = rim*m*k*uQ; c += uC3*(uAmb+uSunCol*0.5)*a/uGain;
  } else { // rolling vapour wall
    float prof = smoothstep(0.0,0.15,y)*smoothstep(1.0,0.3,y+(f.r-0.5)*0.7);
    float dens = clamp(((f.r*0.7+f2.r*0.5+f.g*0.4)-0.55)*1.8,0.0,1.0)*prof*smoothstep(0.1,0.8,ndv);
    a = dens*uQ;
    float lit = 0.5+0.5*dot(N,uSunDir);
    c = uC3*(uAmb*(0.7+f2.r*0.6)+uSunCol*lit*(0.3+f.g*0.6))*a/uGain;
    c += ramp(uC1,0.6)*smoothstep(0.8,1.1,ridge*f.g*1.6)*dens*uP*0.5;
  }
  float k = uA*soft;
  gl_FragColor = outc(c*k*uGain, a*k);
}`;

export const SHADERS = { decal, sprite, flow };
