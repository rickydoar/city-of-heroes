import * as THREE from 'three';
import { COMMON, OUT, PREMUL } from './glsl';

export type ShapeKind = 'orb' | 'shell' | 'column' | 'wall' | 'crescent' | 'disc' | 'cloud' | 'flare';
export type ShapeStyle = 'fire' | 'ice' | 'elec' | 'rad' | 'energy' | 'dark' | 'wind';
const STYLES: ShapeStyle[] = ['fire', 'ice', 'elec', 'rad', 'energy', 'dark', 'wind'];
const KINDS: ShapeKind[] = ['orb', 'shell', 'column', 'wall', 'crescent', 'disc', 'cloud', 'flare'];

const VS = /* glsl */`
uniform float uTime; uniform float uDisp; uniform float uSeed; uniform sampler2D uNoise; uniform float uTwist;
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vL;
void main(){
  vUv = uv; vL = position;
  vec3 p = position;
  #if KIND==7
    vec4 c = modelViewMatrix*vec4(0.,0.,0.,1.);
    float s = length(modelMatrix[0].xyz);
    c.xy += position.xy*s;
    vN=vec3(0.,0.,1.); vV=vN;
    gl_Position=projectionMatrix*c; return;
  #endif
  #if KIND==2
    float a = uTwist*p.y + uTime*2.;
    p.xz += vec2(sin(p.y*5.+uTime*3.+uSeed), cos(p.y*4.+uTime*2.3))*uDisp*p.y;
  #endif
  #if KIND==0 || KIND==6 || KIND==1
    if(uDisp>0.){
      vec3 q = position*0.35+uSeed;
      float n = texture2D(uNoise, q.xy+vec2(uTime*0.2,q.z*0.5-uTime*0.3)).r + texture2D(uNoise, q.zy*1.3-uTime*0.25).g;
      p += normal*(n-0.9)*uDisp;
    }
  #endif
  vec4 w = modelMatrix*vec4(p,1.);
  vN = normalize(mat3(modelMatrix)*normal);
  vV = normalize(cameraPosition-w.xyz);
  gl_Position = projectionMatrix*viewMatrix*w;
}`;

const FS = /* glsl */`
uniform vec3 uCol; uniform vec3 uCol2; uniform float uA; uniform float uT; uniform float uSeed; uniform vec2 uFlow; uniform float uI; uniform vec3 uAmb; uniform vec3 uSunCol;
varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec3 vL;
vec3 pat(vec2 uv){
  vec3 a = nz(uv+uFlow*uTime+uSeed);
  vec3 b = nz(uv*2.03+uFlow*uTime*1.7+a.rg*0.15+uSeed*1.7);
  return vec3(a.r*0.6+b.r*0.4, a.g*0.6+b.g*0.4, max(a.b,b.b*0.9));
}
float turb(vec2 uv){
  vec2 w = nz(uv*0.5+uFlow*uTime*0.5+uSeed).rg-0.5;
  vec2 p = uv+w*0.25+uFlow*uTime+uSeed;
  return nz(p).r*0.5+nz(p*2.1+0.3).r*0.3+nz(p*4.3).b*0.2;
}
vec4 shade(float d, vec3 n, float tb){
  #if STYLE==0
    float f = clamp(d*tb*2.2-0.45,0.,1.2);
    return vec4(fireRamp(f*0.9)*uCol*uI, clamp(f,0.,1.)*0.35);
  #elif STYLE==1
    float v = smoothstep(0.35,0.9,tb)*d;
    vec3 c = mix(uCol,vec3(0.8,0.9,1.),0.6)*(uAmb+uSunCol*0.5);
    return vec4(c*v*0.5*uI, v*0.35);
  #elif STYLE==2
    float l = smoothstep(0.72,0.97,n.z);
    float fl = 0.7+0.3*fract(sin(floor(uTime*20.)*12.9898)*437.5);
    return vec4((uCol*(d*0.3+l*d*2.5)+uCol2*l*d)*uI*fl*uExposure, 0.);
  #elif STYLE==5
    float a = smoothstep(0.1,0.7,d*(tb*1.8-0.3));
    return vec4((uCol*0.05+uCol2*smoothstep(0.6,0.95,n.z)*uI)*a, a*0.8);
  #elif STYLE==6
    float a = smoothstep(0.35,0.9,tb)*d*0.6;
    return vec4(uCol*(uAmb+uSunCol*0.4)*a*uI, a*0.6);
  #else
    float v = d*max(tb*1.8-0.4,0.);
    return vec4((uCol*v+uCol2*v*v*0.6)*uI*uExposure, 0.);
  #endif
}
void main(){
  float ndv = abs(dot(normalize(vN+1e-5),normalize(vV)));
  float rim = pow(1.-ndv,3.);
  vec4 o;
  #if KIND==0
    vec2 uv = vec2(vL.x*0.4+vL.z*0.3, vL.y*0.4+vL.z*0.2);
    float core = pow(ndv,2.);
    o = shade(core*1.1, pat(uv), turb(uv));
    #if STYLE==2 || STYLE==3 || STYLE==4
      o.rgb += uCol2*pow(ndv,6.)*1.5*uI*uExposure;
    #endif
  #elif KIND==1
    vec2 uv = vec2(atan(vL.z,vL.x)*0.4775, vL.y*0.8);
    o = shade((0.15+rim*0.9), pat(uv), turb(uv));
  #elif KIND==2
    float y = vUv.y; vec2 uv = vec2(vUv.x*2.+y*0.7, y*0.9);
    float tb = turb(uv);
    float m = smoothstep(0.,0.1,y)*smoothstep(1.,0.4,y+(tb-0.5)*0.5)*smoothstep(0.05,0.75,ndv);
    o = shade(m, pat(uv), tb);
  #elif KIND==3
    float y = vUv.y; vec2 uv = vec2(vUv.x*8., y*0.45);
    float tb = turb(uv);
    float m = (1.-y)*smoothstep(0.,0.08,y)*1.3;
    o = shade(m*m, pat(uv), tb);
  #elif KIND==4
    float x = vUv.x, y = vUv.y; vec2 uv = vec2(x*1.2, y*0.25);
    float taper = pow(max(sin(x*3.14159),0.),1.5);
    float sweep = smoothstep(uT*1.6-1.0, uT*1.6-0.2, x)*(1.-smoothstep(uT*2.2-0.1,uT*2.2+0.05,x));
    float m = taper*sweep*smoothstep(0.,0.75,y)*smoothstep(1.,0.8,y);
    o = shade(m*1.2, pat(uv), turb(uv));
  #elif KIND==5
    vec2 c = vUv*2.-1.; float r=length(c); float an=atan(c.y,c.x);
    vec2 uv = vec2(an*0.4775+r*0.8-uTime*0.3, r*0.6);
    o = shade(smoothstep(1.,0.4,r)*smoothstep(0.0,0.3,r), pat(uv), turb(uv));
  #elif KIND==6
    vec2 uv = vL.xz*0.45+vL.y*0.3; vec3 n = pat(uv);
    float a = smoothstep(0.0,0.8,ndv)*smoothstep(0.2,0.75,n.x*0.6+n.y*0.6);
    float lit = 0.45+0.55*clamp(vN.y*0.5+0.5+(n.y-0.5),0.,1.);
    o = vec4((uCol*uAmb*lit + uCol2*uI*(smoothstep(0.4,0.9,n.x)+0.2)*uExposure)*a, a*0.9);
  #else
    vec2 c = vUv*2.-1.; float r=length(c);
    float g = exp(-r*6.)*smoothstep(1.,0.5,r);
    float streak = exp(-abs(c.y)*30.)*exp(-abs(c.x)*4.)*0.25;
    o = vec4((uCol*(g+streak)+uCol2*exp(-r*18.))*uI*uExposure, 0.);
  #endif
  gl_FragColor = o*uA;
  ${OUT}
}`;

function crescentGeo() {
  const g = new THREE.BufferGeometry();
  const pos: number[] = [], uv: number[] = [], nor: number[] = [], idx: number[] = [];
  const N = 40, arc = 2.6;
  for (let i = 0; i <= N; i++) {
    const u = i / N, a = (u - 0.5) * arc, w = 0.15 + 0.55 * Math.sin(u * Math.PI);
    for (let j = 0; j <= 1; j++) {
      const r = 1 - (1 - j) * w;
      pos.push(Math.sin(a) * r, 0, -Math.cos(a) * r); uv.push(u, j); nor.push(0, 1, 0);
    }
    if (i < N) { const k = i * 2; idx.push(k, k + 1, k + 2, k + 1, k + 3, k + 2); }
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function columnGeo(top: number, bot: number, bulge = 0) {
  const pts: THREE.Vector2[] = [];
  for (let i = 0; i <= 16; i++) { const t = i / 16; pts.push(new THREE.Vector2(bot + (top - bot) * t * t + Math.sin(t * Math.PI) * bulge, t)); }
  return new THREE.LatheGeometry(pts, 40);
}

export function makeGeos(): Record<string, THREE.BufferGeometry> {
  const disc = new THREE.PlaneGeometry(2, 2); disc.rotateX(-Math.PI / 2);
  return {
    orb: new THREE.IcosahedronGeometry(1, 5),
    shell: new THREE.SphereGeometry(1, 48, 24),
    dome: new THREE.SphereGeometry(1, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2),
    column: columnGeo(1, 1),
    funnel: columnGeo(1, 0.25),
    plume: columnGeo(0.3, 1, 0.2),
    wall: columnGeo(1.08, 1),
    crescent: crescentGeo(),
    disc,
    cloud: new THREE.IcosahedronGeometry(1, 5),
    flare: new THREE.PlaneGeometry(2, 2),
  };
}

export function shapeMaterial(kind: ShapeKind, style: ShapeStyle, shared: Record<string, THREE.IUniform>) {
  return new THREE.ShaderMaterial({
    ...PREMUL,
    side: kind === 'orb' || kind === 'cloud' || kind === 'flare' ? THREE.FrontSide : THREE.DoubleSide,
    defines: { KIND: KINDS.indexOf(kind), STYLE: STYLES.indexOf(style) },
    vertexShader: VS,
    fragmentShader: COMMON + FS,
    uniforms: {
      ...shared,
      uCol: { value: new THREE.Color(1, 1, 1) }, uCol2: { value: new THREE.Color(1, 1, 1) },
      uA: { value: 1 }, uT: { value: 0 }, uSeed: { value: Math.random() * 10 }, uFlow: { value: new THREE.Vector2(0.05, -0.4) },
      uI: { value: 1 }, uDisp: { value: 0 }, uTwist: { value: 0 },
    },
  });
}
