import * as THREE from 'three';

export const COMMON = /* glsl */`
uniform sampler2D uNoise;
uniform float uTime;
uniform float uExposure;
uniform float uSat;
// Pre-compensate for desaturating tone mappers (AgX).
vec3 punch(vec3 c){ float y=dot(c,vec3(0.3,0.6,0.1)); return max(mix(vec3(y),c,uSat),vec3(0.)); }
vec3 nz(vec2 uv){ return texture2D(uNoise, uv).rgb; }
// Blackbody-like emission. t in 0..1 maps roughly 900K..2600K.
vec3 fireRamp(float t){
  t = clamp(t,0.,1.2);
  vec3 c = vec3(0.9, 0.10, 0.01);
  c = mix(c, vec3(1.0,0.22,0.02), smoothstep(0.1,0.4,t));
  c = mix(c, vec3(1.0,0.36,0.05), smoothstep(0.35,0.7,t));
  c = mix(c, vec3(1.0,0.62,0.25), smoothstep(0.7,1.15,t));
  return punch(c)*(t*t*t*2.4+t*t*0.7+t*0.2)*uExposure;
}
`;

export const OUT = /* glsl */`
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

/** Premultiplied output: rgb is added, a occludes. */
export const PREMUL = {
  transparent: true,
  depthWrite: false,
  blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor,
  blendDst: THREE.OneMinusSrcAlphaFactor,
  // Leave destination alpha alone: the engine stores material data there.
  blendSrcAlpha: THREE.ZeroFactor,
  blendDstAlpha: THREE.OneFactor,
};

// Flipbook atlas (4096x2048, premultiplied). See dev/powers-c/bake/pack_flipbook.py.
export const FLIP = /* glsl */`
uniform sampler2D uFlip;
struct Seq { vec2 o; vec2 cell; float cols; float n; };
const Seq S_BLAST = Seq(vec2(0.,0.), vec2(256.), 5., 25.);
const Seq S_BLAST2 = Seq(vec2(1280.,0.), vec2(192.), 5., 25.);
const Seq S_FLAME = Seq(vec2(2304.,0.), vec2(128.,256.), 14., 64.);
const Seq S_BALL = Seq(vec2(0.,1280.), vec2(128.), 16., 64.);
const Seq S_SMOKE = Seq(vec2(2048.,1280.), vec2(128.), 16., 32.);
const Seq S_WISP = Seq(vec2(2048.,1536.), vec2(128.), 16., 32.);
const Seq S_DUST = Seq(vec2(0.,1792.), vec2(128.), 25., 25.);
const Seq S_LICK = Seq(vec2(0.,1920.), vec2(128.), 32., 32.);
vec4 seqCell(Seq q, float i, vec2 uv, float lod){
  vec2 px = q.o + (vec2(mod(i,q.cols), floor(i/q.cols)) + vec2(uv.x, 1.-uv.y))*q.cell;
  return textureLod(uFlip, vec2(px.x/4096., 1.-px.y/2048.), lod);
}
vec4 seq(Seq q, float f, vec2 uv, bool loop, float lod){
  uv = clamp(uv, 0.01, 0.99);
  f = loop ? mod(f,q.n) : clamp(f,0.,q.n-1.001);
  float i = floor(f); float j = loop ? mod(i+1.,q.n) : min(i+1.,q.n-1.);
  return mix(seqCell(q,i,uv,lod), seqCell(q,j,uv,lod), f-i);
}
// Flame variants (2048x1024), one temperature field per channel. See dev/powers-c/bake/pack_flames.py.
uniform sampler2D uFlames;
vec3 flameCell(float i, vec2 uv, float lod){
  vec2 px = (vec2(mod(i,16.), floor(i/16.)) + vec2(uv.x, 1.-uv.y))*vec2(128.,192.);
  return textureLod(uFlames, vec2(px.x/2048., 1.-px.y/1024.), lod).rgb;
}
float flameSeq(float f, vec2 uv, float v, float lod){
  uv = clamp(uv, 0.01, 0.99); f = mod(f,64.);
  float i = floor(f);
  vec3 c = mix(flameCell(i,uv,lod), flameCell(mod(i+1.,64.),uv,lod), f-i);
  return v<0.4 ? c.r : v<0.72 ? c.g : c.b;
}
float ballCell(float i, vec2 uv, float lod){
  float j = mod(i,32.);
  vec2 px = vec2(0.,768.) + (vec2(mod(j,16.), floor(j/16.)) + vec2(uv.x, 1.-uv.y))*128.;
  vec2 c = textureLod(uFlames, vec2(px.x/2048., 1.-px.y/1024.), lod).rg;
  return i<32. ? c.r : c.g;
}
float ballSeq(float f, vec2 uv, float lod){
  uv = clamp(uv, 0.01, 0.99); f = mod(f,64.);
  float i = floor(f);
  return mix(ballCell(i,uv,lod), ballCell(mod(i+1.,64.),uv,lod), f-i);
}
float h1(float x){ return fract(sin(x*917.13)*4375.85); }
`;

export const PARTICLE_VS = /* glsl */`
attribute vec4 aPos;   // xyz, birth
attribute vec4 aVel;   // xyz, life
attribute vec4 aCol;   // rgb, alpha/intensity
attribute vec4 aSize;  // s0, s1, kind, seed
attribute vec4 aPhys;  // gravity, drag, turbulence, spin/stretch
attribute vec2 aEx;    // floor y, heat
uniform float uTime;
uniform vec3 uSun;
varying vec2 vUv;
varying vec4 vCol;
varying vec4 vInfo; // age01, kind, seed, heat
varying vec4 vL;    // light dir in sprite space xy, fade, age
varying vec2 vH;    // height above floor, softness
varying float vZ;   // view depth
void main(){
  float age = uTime - aPos.w;
  float life = aVel.w;
  float t = age/life;
  if(life<=0.0||t<0.0||t>1.0){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float drag = max(aPhys.y, 0.001);
  float k = (1.0-exp(-drag*age))/drag;
  vec3 p = aPos.xyz + aVel.xyz*k;
  p.y -= 0.5*aPhys.x*age*age;
  vec3 vel = aVel.xyz*exp(-drag*age) - vec3(0.,aPhys.x*age,0.);
  float sd = aSize.w*6.2831;
  float tb = aPhys.z*age;
  p += vec3(sin(age*3.1+sd*3.), sin(age*2.3+sd*5.)*0.6, cos(age*2.7+sd*7.))*tb;
  float kind = aSize.z;
  float size = mix(aSize.x, aSize.y, 1.0-(1.0-t)*(1.0-t));
  float r1 = fract(aSize.w*13.71), r2 = fract(aSize.w*57.13), r3 = fract(aSize.w*131.7);
  bool isFlame = kind>0.5 && kind<1.5, isStreak = kind>5.5 && kind<6.5, isPuff = kind>8.5 && kind<9.5;
  if(isFlame || isStreak || isPuff) size *= 0.75+0.5*r1;
  vec4 mv = viewMatrix*vec4(p,1.0);
  vec2 q = position.xy;
  vUv = q*0.5+0.5;
  vInfo = vec4(t, kind, aSize.w, aEx.y);
  vec3 sunV = (viewMatrix*vec4(uSun,0.)).xyz;
  vec2 off;
  float rot = 0.;
  if((kind>2.5 && kind<3.5) || (kind>7.5 && kind<8.5)){ // velocity stretched
    vec3 vv = (viewMatrix*vec4(vel,0.)).xyz;
    vec2 d = vv.xy; float l = length(d);
    d = l>1e-4 ? d/l : vec2(0.,1.);
    float len = size + l*aPhys.w;
    off = d*q.y*len + vec2(-d.y,d.x)*q.x*size;
  } else if(kind>5.5 && kind<6.5){ // flame streak along velocity
    vec3 vv = (viewMatrix*vec4(vel,0.)).xyz;
    vec2 d = vv.xy; float l = length(d);
    // Seen end-on the streak has no stable direction; let it rise like a flame.
    d = normalize(d + vec2(0., 0.15*length(vv)+1e-3));
    if(r2>0.5) vUv.x = 1.-vUv.x;
    float len = size*(1.1+0.5*r3+min(1.8, l*aPhys.w));
    off = d*q.y*len + vec2(-d.y,d.x)*q.x*size*(0.8+0.4*r2);
  } else if(kind>0.5 && kind<1.5){ // upright flame, leaning into velocity
    vec3 vv = (viewMatrix*vec4(vel,0.)).xyz;
    rot = clamp(-vv.x/(abs(vv.y)+6.),-1.2,1.2)*0.8 + (r3-0.5)*0.5;
    if(r2>0.5) vUv.x = 1.-vUv.x;
    float c=cos(rot), s=sin(rot);
    off = mat2(c,s,-s,c)*(q*vec2(size*(0.7+0.45*r2),size*(1.05+0.5*r3)));
  } else {
    bool upright = (kind>10.5 && kind<11.5) || kind>13.5;
    rot = upright ? (aSize.w-0.5)*0.5 : sd + age*aPhys.w;
    float c=cos(rot), s=sin(rot);
    off = mat2(c,s,-s,c)*q*size;
  }
  mv.xy += off;
  float c=cos(-rot), s=sin(-rot);
  vec2 l2 = mat2(c,s,-s,c)*sunV.xy;
  // Fade out before a sprite can fill the view.
  float vol = (kind<0.5 || isFlame || isStreak || isPuff || (kind>1.5&&kind<2.5) || (kind>4.5&&kind<5.5) || (kind>10.5&&kind<11.5) || kind>13.5) ? 1. : 0.;
  float nearF = mix(smoothstep(0.3, 1.0+size*0.8, -mv.z), smoothstep(0.6+size*0.5, 2.0+size*1.6, -mv.z), vol);
  vL = vec4(l2, nearF, age);
  // world height of this corner for soft ground contact
  vec2 upW = vec2(viewMatrix[1][0], viewMatrix[1][1]);
  vH = vec2(p.y + dot(upW, off) - aEx.x, max(0.2, size*0.6));
  vZ = -mv.z;
  gl_Position = projectionMatrix*mv;
  vCol = aCol;
}`;

export const PARTICLE_FS = /* glsl */`
uniform vec3 uAmb; uniform vec3 uSunCol;
varying vec2 vUv;
varying vec4 vCol;
varying vec4 vInfo;
varying vec4 vL;
varying vec2 vH;
varying float vZ;
uniform sampler2D uDepth;
uniform vec4 uDepthP; // near, far, 1/width, 1/height (z = 0 when unavailable)
vec3 toLin(vec3 c){ return c*c*(c*0.3+0.7); }
// Emissive boost for baked fire colour (straight, display-referred).
vec3 fireHDR(vec3 c, float k){ vec3 l = toLin(c); float y = dot(l, vec3(0.4,0.5,0.1)); return punch(l)*(0.8+y*1.6)*k*uExposure; }
vec3 smokeLight(float shade){
  // baked top light, re-oriented loosely toward the sun
  vec2 c = vUv*2.-1.;
  float dirl = 0.75+0.35*dot(c, vL.xy);
  return (uAmb*0.8 + uSunCol*shade*dirl*0.8);
}
void main(){
  vec2 c = vUv*2.-1.;
  float r = length(c);
  float t = vInfo.x, kind = vInfo.y, sd = vInfo.z, heat = vInfo.w;
  float soft = clamp(vH.x/vH.y, 0., 1.);
  if(uDepthP.z>0.){
    float d = textureLod(uDepth, gl_FragCoord.xy*uDepthP.zw, 0.).r;
    float n = uDepthP.x, f = uDepthP.y;
    float gap = (n*f)/(f-d*(f-n)) - vZ;
    // Grazing views stretch the gap, so scale the fade with distance as well as size.
    soft = smoothstep(0., vH.y*1.6 + vZ*0.02, gap);
  }
  soft = soft*soft*(3.-2.*soft);
  float lod = clamp(log2(max(length(dFdx(vUv)),length(dFdy(vUv)))*128.), 0., 3.);
  vec2 uv = vUv; if(fract(sd*7.31)>0.5) uv.x = 1.-uv.x;
  vec4 o = vec4(0.);
  // Feather every flipbook cell so clipped simulation borders never show as straight seams.
  float win = smoothstep(1.0,0.72,r);
  if(kind<0.5){ // glow
    float g = exp(-r*r*5.)*smoothstep(1.,0.6,r);
    float a = smoothstep(0.,0.1,t)*(1.-t)*(1.-t);
    o = vec4(vCol.rgb*g*a*vCol.a*uExposure, 0.)*soft;
  } else if(kind<1.5){ // flame
    float v = h1(sd), sp = h1(sd+0.37);
    vec2 w = vUv + (nz(vUv*0.5+vec2(sd*9., -vL.w*0.6)).rg-0.5)*0.12*vUv.y;
    float f = flameSeq(sp*64.+vL.w*(18.+18.*h1(sd+0.71)), w, v, lod+0.3);
    float env = smoothstep(0.,0.2,t)*smoothstep(1.,0.5,t);
    float T = clamp(pow(max(f*1.3-0.04,0.),0.7), 0., 1.1);
    T = max(T-(1.-env)*0.6-(1.-soft)*0.3, 0.)*smoothstep(0.02,0.22,vUv.y - abs(c.x)*0.12);
    float m = smoothstep(0.0,0.3,T)*env;
    o = vec4(fireRamp((0.36+T*0.5)*heat*(0.92+0.16*sp))*vCol.rgb*m*vCol.a*1.1, m*0.45*min(vCol.a,1.))*soft;
  } else if(kind<2.5){ // smoke billow
    vec4 f = seq(S_SMOKE, sd*32.+vL.w*8., uv, true, lod);
    float shade = clamp(f.g/max(f.a,1e-3)*1.6-0.3, 0., 1.2);
    float er = smoothstep(0.45,1.,t)*0.8;
    float a = clamp((f.a-er)/(1.-er),0.,1.)*smoothstep(0.,0.15,t)*smoothstep(1.,0.75,t)*vCol.a*win;
    vec3 col = vCol.rgb*smokeLight(shade)*(0.6+shade);
    col += fireRamp(0.45)*heat*(1.-t)*(1.-t)*smoothstep(0.6,-0.8,c.y)*0.12;
    o = vec4(col*a, a)*soft;
  } else if(kind<3.5){ // spark
    float g = exp(-c.x*c.x*6.)*smoothstep(1.,0.2,abs(c.y))*(0.4+0.6*vUv.y);
    o = vec4(vCol.rgb*g*(1.-t*t)*vCol.a*uExposure, 0.);
  } else if(kind<4.5){ // ember / mote
    float g = exp(-r*r*7.)*smoothstep(1.,0.7,r);
    float fl = 0.6+0.4*sin(uTime*17.+sd*90.)*sin(uTime*7.3+sd*40.);
    o = vec4(vCol.rgb*g*fl*smoothstep(0.,0.1,t)*(1.-t)*vCol.a*uExposure, 0.);
  } else if(kind<5.5){ // vapour wisp
    vec4 f = seq(S_WISP, sd*32.+vL.w*10., uv, true, lod);
    float a = clamp(f.a*1.5,0.,1.)*smoothstep(0.,0.2,t)*(1.-t);
    float shade = clamp(f.g/max(f.a,1e-3)*1.5-0.2,0.,1.2);
    o = vec4(vCol.rgb*smokeLight(shade)*a*vCol.a, a*min(vCol.a,1.))*soft;
  } else if(kind<6.5){ // jet streak
    float v = h1(sd), sp = h1(sd+0.37);
    vec2 w = vUv + (nz(vUv*0.5+vec2(sd*9., -vL.w)).rg-0.5)*0.14;
    // heat > 1.12 marks the dense jet core.
    float f = heat>1.12 ? ballSeq(sp*64.+vL.w*40., w, lod)*win*1.3 : v<0.8 ? flameSeq(sp*64.+vL.w*(30.+25.*sp), w, v*1.25, lod+0.3) : ballSeq(sp*64.+vL.w*30., w, lod)*win;
    float env = smoothstep(0.,0.08,t)*smoothstep(1.,0.4,t);
    float T = clamp(pow(max(f*1.3-0.04,0.),0.7), 0., 1.1);
    T = max(T-(1.-soft)*0.3, 0.);
    float m = smoothstep(0.04,0.35,T)*env*smoothstep(0.,0.3,vUv.y-abs(c.x)*0.12);
    o = vec4(fireRamp((0.3+T*0.55)*(1.1-t*0.4)*min(heat,1.1))*vCol.rgb*m*vCol.a, m*0.65)*soft;
  } else if(kind<7.5){ // glint
    vec2 a = abs(c);
    float g = (exp(-a.x*30.)*exp(-a.y*4.)+exp(-a.y*30.)*exp(-a.x*4.))*0.5 + exp(-r*r*30.);
    o = vec4(vCol.rgb*g*sin(t*3.14159)*vCol.a*uExposure, 0.);
  } else if(kind<8.5){ // ice splinter
    float d = abs(c.x)*1.2+abs(c.y);
    float a = smoothstep(1.,0.6,d)*smoothstep(1.,0.6,t);
    vec3 col = vCol.rgb*(uAmb*0.8+uSunCol*(c.x>0.?1.2:0.3))*vCol.a;
    o = vec4(col*a, a*0.6);
  } else if(kind<9.5){ // rolling fire, cooling into soot
    float v = h1(sd), fr = h1(sd+0.37)*64.+vL.w*(22.+18.*v);
    vec2 w = uv + (nz(uv*0.6+vec2(sd*5., vL.w*0.5)).rg-0.5)*0.16;
    vec4 l = seq(S_LICK, fr*0.5, w.yx, true, lod);
    float L = l.r*0.5+l.g*0.8;
    float B;
    if(v<0.4){ vec4 f = seq(S_BALL, fr, w, true, lod); B = f.r*0.5+f.g*0.8; }
    else if(v<0.75) B = ballSeq(fr, w, lod)*1.15;
    else B = L*1.7;
    B *= smoothstep(1.,0.6,r);
    float env = smoothstep(0.,0.06,t);
    float burn = 1.-smoothstep(0.25,0.85,t);
    float T = clamp(mix(B, L*1.6, smoothstep(0.2,0.8,t))*mix(0.6,1.,burn)*mix(0.6,1.,clamp(heat,0.,1.)),0.,1.2);
    T = max(T-(1.-soft)*0.4, 0.);
    float m = smoothstep(0.15,0.6,T);
    vec3 e = fireRamp((0.18+T*0.68)*heat)*m*burn*env*vCol.rgb*vCol.a*1.1;
    float soot = clamp(B,0.,1.)*smoothstep(0.3,0.7,t)*smoothstep(1.,0.7,t)*0.5;
    o = vec4(e + vec3(0.06)*soot, max(soot, m*burn*env*0.6))*soft;
  } else if(kind<10.5){ // electric crackle
    float fr = floor(uTime*24.+sd*50.);
    float n = nz(vUv*0.35+vec2(fr*0.137,fr*0.291)).b;
    float l = smoothstep(0.75,0.97,n)*smoothstep(1.,0.3,r);
    o = vec4(vCol.rgb*l*2.5*(1.-t)*vCol.a*uExposure, 0.);
  } else if(kind<11.5){ // explosion: fireball rolling into black smoke
    float ff = 2.5+pow(t,1.1)*21.5;
    vec4 f; if(fract(sd*3.7)>0.75) f = seq(S_BLAST2, ff, uv, false, lod+0.6); else f = seq(S_BLAST, ff, uv, false, lod+1.);
    vec3 col = f.rgb/max(f.a,1e-3);
    float hot = smoothstep(0.05,0.35,col.r-col.b);
    float a = f.a*smoothstep(1.,0.8,t)*smoothstep(1.0,0.8,r);
    vec3 sm = (vec3(dot(toLin(col),vec3(0.33)))*1.7 + vec3(0.05,0.048,0.047))*smokeLight(0.8);
    vec3 e = fireHDR(col*vec3(1.,0.9,0.75), 1.15*heat);
    if(vCol.a<1.) a *= vCol.a;
    o = vec4(mix(sm, e, hot)*a*mix(vec3(1.),vec3(max(vCol.a,1.)),hot), a)*soft;
  } else { // dust / debris burst
    vec4 f = seq(S_DUST, 1.+t*23., uv, false, lod);
    float shade = clamp(f.g/max(f.a,1e-3)*1.8-0.3,0.,1.2);
    float a = f.a*vCol.a*smoothstep(1.,0.7,t)*smoothstep(0.95,0.5,r+(nz(vUv*0.6+sd).r-0.5)*0.3)*win;
    o = vec4(vCol.rgb*smokeLight(shade)*(0.5+shade)*a, a)*soft;
  }
  o *= vL.z;
  if(o.a+o.r+o.g+o.b<0.002) discard;
  gl_FragColor = o;
  ${OUT}
}`;

export const RIBBON_VS = /* glsl */`
attribute vec3 aTan;
attribute vec4 aCol;
attribute vec4 aP; // side, along, width, mode
varying vec4 vCol;
varying vec3 vP;
void main(){
  vec3 toCam = normalize(cameraPosition-position);
  vec3 side = cross(aTan,toCam);
  float l = length(side);
  side = l>1e-4 ? side/l : vec3(1.,0.,0.);
  vCol = aCol; vP = vec3(aP.x,aP.y,aP.w);
  gl_Position = projectionMatrix*viewMatrix*vec4(position + side*aP.x*aP.z,1.);
}`;

export const RIBBON_FS = /* glsl */`
varying vec4 vCol;
varying vec3 vP;
void main(){
  float x = abs(vP.x);
  float mode = vP.z;
  vec3 c; float a = 0.;
  float edge = smoothstep(1.,0.7,x);
  if(mode<0.5){ // bolt
    float core = exp(-x*x*60.);
    float glow = exp(-x*5.)*edge;
    c = (vCol.rgb*glow*0.8 + mix(vCol.rgb,vec3(1.),0.75)*core*6.)*vCol.a*uExposure;
  } else if(mode<1.5){ // vapour trail
    float n = nz(vec2(vP.y*0.12-uTime*0.8, vP.x*0.15)).r*0.6+nz(vec2(vP.y*0.4-uTime*1.3, vP.x*0.3)).r*0.4;
    float g = smoothstep(0.,0.6,(1.-x)*n*1.8*vCol.a-0.15)*edge;
    c = vCol.rgb*g*0.6*uExposure; a = g*0.15;
  } else if(mode<2.5){ // fire trail
    vec2 uv = vec2(vP.y*0.1-uTime*1.4, vP.x*0.14+0.3);
    float w = nz(uv*0.7).r;
    float n = nz(uv+w*0.15).r*0.55+nz(uv*2.6-vec2(uTime,0.)).b*0.45;
    float f = clamp((1.-x*x)*n*2.0*vCol.a-0.35,0.,1.2)*edge;
    c = fireRamp(f)*vCol.rgb; a = clamp(f,0.,1.)*0.3;
  } else { // beam
    float core = exp(-x*x*18.);
    float g = exp(-x*3.5)*edge;
    float n2 = nz(vec2(vP.y*0.15-uTime*5., vP.x*0.3+0.5)).b;
    float n = nz(vec2(vP.y*0.08-uTime*3., vP.x*0.25)).r;
    c = (vCol.rgb*(g*(0.5+n)+smoothstep(0.55,0.95,n2)*g*1.5) + mix(vCol.rgb,vec3(1.),0.7)*core*4.)*vCol.a*uExposure;
  }
  gl_FragColor = vec4(c,a);
  ${OUT}
}`;

export const DECAL_VS = /* glsl */`
attribute vec4 aPos; // xyz, radius
attribute vec4 aCol; // rgb, intensity
attribute vec4 aP;   // birth, life, mode, seed
attribute vec3 aN;
uniform float uTime;
varying vec2 vUv; varying vec4 vCol; varying vec4 vP; varying vec3 vW; varying vec3 vNw;
void main(){
  float age = uTime-aP.x;
  if(aP.y<=0.||age<0.||age>aP.y){ gl_Position=vec4(2.,2.,2.,1.); return; }
  vec3 n = aN;
  vec3 t = normalize(abs(n.y)>0.9 ? cross(n,vec3(1.,0.,0.)) : cross(n,vec3(0.,1.,0.)));
  vec3 b = cross(n,t);
  float grow = aP.z>4.5 ? 1. : 0.4+0.6*(1.-pow(1.-min(age/(aP.z>0.5&&aP.z<1.5?0.9:0.35),1.),3.));
  vec3 p = aPos.xyz + (t*position.x+b*position.y)*aPos.w*grow + n*0.04;
  vUv = position.xy; vCol=aCol; vW=p; vNw=n;
  vP = vec4(age, aP.y, aP.z, aP.w);
  gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
}`;

export const DECAL_FS = /* glsl */`
uniform vec3 uAmb; uniform vec3 uSun; uniform vec3 uSunCol;
uniform sampler2D uIceMask, uIceN, uSnowN, uScorchC, uScorchM;
varying vec2 vUv; varying vec4 vCol; varying vec4 vP; varying vec3 vW; varying vec3 vNw;
void main(){
  float age=vP.x, life=vP.y, mode=vP.z, sd=vP.w;
  float r = length(vUv);
  if(r>1.) discard;
  float fade = smoothstep(0.,0.2,age)*smoothstep(life,life*0.7,age);
  vec2 wp = abs(vNw.y)>0.7 ? vW.xz : vec2(vW.x+vW.z, vW.y);
  vec3 n = nz(wp*0.07);
  vec3 n2 = nz(wp*0.31+0.37);
  float rr = r+(n.r-0.5)*0.6+(n2.r-0.5)*0.25;
  float lim = smoothstep(1.,0.8,r);
  vec3 V = normalize(cameraPosition-vW);
  vec3 light = uAmb*0.8+uSunCol*max(uSun.y,0.)*1.2;
  vec4 o = vec4(0.);
  if(mode<0.5){ // scorch: charred ground with dying embers
    vec3 m = texture2D(uScorchM, wp*0.28).rgb;
    vec3 alb = texture2D(uScorchC, wp*0.28).rgb;
    float a = smoothstep(0.95,0.35,rr+(m.g-0.5)*0.5)*lim;
    float heat = (1.-smoothstep(0.,min(life*0.6,6.),age))*smoothstep(0.9,0.1,rr);
    float fl = 0.6+0.4*nz(wp*0.2+uTime*0.05).r;
    float em = smoothstep(0.25,0.9,m.r)*smoothstep(0.35,0.7,n2.r+n.r*0.4);
    vec3 glow = fireRamp(em*heat*fl*1.1)*vCol.a;
    o = vec4(alb*0.25*light*a*0.75+glow, a*0.75);
  } else if(mode<1.5){ // ice sheet with rime
    vec3 m = texture2D(uIceMask, wp*0.22).rgb;
    vec3 m2 = texture2D(uIceMask, wp*0.61+0.3).rgb;
    vec3 nm = texture2D(uIceN, wp*0.22).xyz*2.-1.;
    vec3 sn = texture2D(uSnowN, wp*0.5).xyz*2.-1.;
    float cover = smoothstep(0.95,0.6,rr+(m2.g-0.5)*0.35)*lim;
    float rime = smoothstep(0.5,0.95,n.r*0.6+n2.r*0.5+smoothstep(0.5,0.9,rr)*0.3+m.r*0.3);
    vec3 N = normalize(vNw + vec3(nm.x+sn.x*rime, 0., nm.y+sn.y*rime)*0.6);
    float ndv = max(dot(N,V),0.);
    float fres = 0.02+0.98*pow(1.-ndv,5.);
    vec3 H = normalize(V+uSun);
    float spec = pow(max(dot(N,H),0.),mix(400.,40.,rime))*mix(12.,0.6,rime);
    vec3 sky = uAmb*vec3(0.75,0.88,1.05)*1.3;
    vec3 deep = vec3(0.10,0.17,0.22)*light + vec3(0.55,0.68,0.78)*(m.r*0.7+m2.g*0.25)*light;
    vec3 snow = vec3(0.7,0.78,0.86)*(uAmb*0.8+uSunCol*max(dot(N,uSun),0.)*1.1);
    vec3 col = mix(mix(deep, sky, fres), snow, rime*0.85) + uSunCol*spec;
    float a = cover*mix(0.55,0.9,max(rime,fres*0.8));
    o = vec4(col*a, a);
  } else if(mode<3.5 && mode>2.5){ // crawling current
    float fr = floor(uTime*14.);
    vec3 m = nz(wp*0.15+vec2(fr*0.173,fr*0.311));
    float e = smoothstep(1.,0.4,rr)*lim;
    float l = smoothstep(0.8,0.98,m.b)+smoothstep(0.85,0.99,nz(wp*0.3+fr*0.07).b)*0.7;
    o = vec4(vCol.rgb*l*3.*e*vCol.a*uExposure, 0.);
  } else if(mode<4.5){ // fractured, glowing ground
    vec3 alb = texture2D(uScorchC, wp*0.3).rgb;
    vec3 m3 = texture2D(uScorchM, wp*0.17+sd).rgb;
    float cr = smoothstep(0.45,1.,m3.r)*smoothstep(0.75,0.1,rr)*smoothstep(0.3,0.7,n.r+0.1)*0.8;
    float heat = 1.-smoothstep(life*0.1,life*0.8,age);
    float a = smoothstep(0.95,0.4,rr)*lim*0.7;
    vec3 g = vCol.r>vCol.b*1.5 ? fireRamp(cr*heat) : vCol.rgb*cr*heat*2.*uExposure;
    o = vec4(alb*0.3*light*a+g*vCol.a, a);
  } else if(mode<5.5){ // bounce light pool
    float g = exp(-r*r*4.)*lim;
    o = vec4(vCol.rgb*g*vCol.a*(1.-age/life)*0.5*uExposure, 0.);
  } else if(mode<6.5){ // heat shimmer / gathering glow telegraph
    float k = age/life;
    float g = smoothstep(1.,0.2,rr)*lim*(0.3+0.7*n2.r);
    o = vec4(vCol.rgb*g*k*k*0.5*vCol.a*uExposure, 0.);
  } else if(mode<7.5){ // wet
    float a = smoothstep(0.9,0.6,rr)*lim;
    float fres = 0.03+0.97*pow(1.-max(V.y,0.),5.);
    vec3 col = uAmb*vec3(0.7,0.8,0.95)*fres*1.4;
    o = vec4(col*a, a*(0.45+fres*0.4));
  } else if(mode<8.5){ // pressure front: faint, broken
    float t = age/life;
    float R = 1.-pow(1.-t,3.);
    float w = 0.3*(1.-t)+0.08;
    float ring = smoothstep(w,0.,abs(r-R*0.9+(n.r-0.5)*0.25))*smoothstep(0.3,0.8,n2.r+n.r*0.3);
    o = vec4(vCol.rgb*ring*(1.-t)*vCol.a*0.35*uExposure, 0.);
    fade = 1.;
  }
  gl_FragColor=o*fade;
  ${OUT}
}`;
