import * as THREE from 'three';
import { NOISE, additive, premul } from './glsl';

export const P = { glow: 0, spark: 1, smoke: 2, flare: 3, ring: 4, wisp: 5, ember: 6, streak: 7, fire: 8 } as const;
export type PKind = keyof typeof P;

const MOTION = /* glsl */`
attribute vec3 aPos; attribute vec3 aVel; attribute vec4 aTime; attribute vec4 aCol; attribute vec4 aMisc;
uniform float uTime;
varying vec2 vUv; varying vec4 vCol; varying float vT; varying float vKind; varying float vSeed; varying float vFade;
vec3 motion(float age){
  float drag = max(aMisc.y, 0.001);
  vec3 p = aPos + aVel * (1.0-exp(-drag*age))/drag;
  p.y -= 0.5*aMisc.z*age*age;
  return p;
}`;

const vert = /* glsl */`${MOTION}
void main(){
  float age = uTime - aTime.x; float t = age / aTime.y;
  if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.0,2.0,2.0,1.0); return; }
  float k = aMisc.x, drag = max(aMisc.y, 0.001), seed = aMisc.w;
  vec3 p = motion(age);
  vec3 vel = aVel*exp(-drag*age) - vec3(0.0, aMisc.z*age, 0.0);
  if (k == 5.0 || k == 6.0) p += vec3(sin(age*3.0+seed*40.0), cos(age*2.3+seed*17.0)*0.5, cos(age*2.7+seed*29.0)) * 0.3 * (0.3+t);
  float size = mix(aTime.z, aTime.w, 1.0-(1.0-t)*(1.0-t));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vec2 c = position.xy;
  float energy = 1.0;
  if (k == 1.0 || k == 6.0 || k == 7.0) {
    // keep sub-pixel sparks stable by clamping width and dimming
    float minS = -mv.z*0.0016; if (size < minS) { energy = size/minS; size = minS; }
  }
  if (k == 1.0 || k == 7.0) {
    vec3 vv = (viewMatrix * vec4(vel,0.0)).xyz;
    float sp = length(vv.xy);
    vec2 d = sp > 1e-4 ? vv.xy/sp : vec2(0.0,1.0);
    float len = size + sp * (k==7.0 ? 0.05 : 0.022);
    mv.xy += d*(c.y-0.6)*len + vec2(-d.y, d.x)*c.x*size;
    energy *= clamp(size*6.0/len, 0.35, 1.0);
  } else {
    float a = k == 3.0 ? 0.0 : seed*6.2831 + age*(seed-0.5);
    mv.xy += mat2(cos(a),sin(a),-sin(a),cos(a))*c*size*(k==3.0 ? vec2(1.6,0.6) : vec2(1.0));
  }
  vUv = c; vCol = vec4(aCol.rgb*energy, aCol.a); vT = t; vKind = k; vSeed = seed;
  vFade = smoothstep(0.5 + size*0.3, 2.0 + size*1.5, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const fragAdd = /* glsl */`${NOISE}
varying vec2 vUv; varying vec4 vCol; varying float vT; varying float vKind; varying float vSeed; varying float vFade;
void main(){
  float r2 = dot(vUv,vUv); if (r2 > 1.0) discard;
  float r = sqrt(r2); float edge = 1.0-r2;
  float a; vec3 col = vCol.rgb; float fade = 1.0 - vT;
  float lum = max(col.r,max(col.g,col.b));
  if (vKind < 0.5) { // inverse-square-like glare
    a = (0.01/(r2+0.01) - 0.01) * edge * 0.7 + exp(-r2*8.0)*0.06*edge;
    a *= fade*fade;
  } else if (vKind < 1.5 || (vKind > 6.5 && vKind < 7.5)) {
    float head = smoothstep(-1.0, 0.8, vUv.y);
    a = exp(-r2*5.0) * edge * (0.25+head) * 1.6 * fade;
    col = mix(col*vec3(1.0,0.55,0.35)*0.6, mix(col, vec3(lum), 0.5), fade); // cools as it dies
  } else if (vKind < 3.5) { // restrained anamorphic glare
    vec2 q = abs(vUv);
    a = exp(-r2*30.0)*1.2 + exp(-q.y*40.0)*pow(1.0-q.x,3.0)*0.35 + exp(-r2*5.0)*0.08;
    a *= fade*fade*edge;
  } else if (vKind < 5.5) {
    vec4 n = nz(vUv*0.3 + vSeed*7.0 + vec2(0.0, -vT*0.25));
    vec4 n2 = nz(vUv*0.7 + vSeed*3.0 + n.ra*0.2);
    a = smoothstep(0.45, 1.0, n.r*0.6 + n2.g*0.5 + edge*0.3 - 0.15) * edge * sin(vT*3.14159) * 0.55;
  } else {
    a = exp(-r2*6.0)*edge * (0.55+0.45*sin(uTime*17.0+vSeed*90.0)) * sin(vT*3.14159) * 1.4;
  }
  gl_FragColor = vec4(clamp(col * a * vCol.a * vFade, 0.0, 40.0)*uGain, 1.0);
}`;

const vertSmoke = /* glsl */`${MOTION}
attribute vec4 aEm;
uniform vec3 uSunDir; uniform vec3 uSunCol; uniform vec3 uPL[3]; uniform vec3 uPLc[3];
varying vec4 vEm; varying vec3 vL; varying vec3 vPLdir; varying vec3 vPLcol; varying float vFrame; varying float vH; varying float vR;
void main(){
  float age = uTime - aTime.x; float t = age / aTime.y;
  if (t < 0.0 || t >= 1.0) { gl_Position = vec4(2.0,2.0,2.0,1.0); return; }
  float seed = aMisc.w;
  vec3 p = motion(age);
  float size = mix(aTime.z, aTime.w, 1.0-(1.0-t)*(1.0-t));
  vec4 mv = viewMatrix * vec4(p, 1.0);
  float a = (seed-0.5)*6.2831 + age*(fract(seed*7.3)-0.5)*0.5;
  mat2 r = mat2(cos(a),sin(a),-sin(a),cos(a));
  mat2 ri = mat2(cos(a),-sin(a),sin(a),cos(a));
  vec2 off = r*position.xy*size;
  mv.xy += off;
  vec3 L = (viewMatrix*vec4(uSunDir,0.0)).xyz; vL = vec3(ri*L.xy, L.z);
  vec3 pc = vec3(0.0), pd = vec3(0.0);
  for (int i=0;i<3;i++){ vec3 d = uPL[i]-p; float w = 1.0/(1.0+dot(d,d)*0.02); pc += uPLc[i]*w; pd += d*w*dot(uPLc[i],vec3(0.33)); }
  vPLcol = pc; vec3 pdl = (viewMatrix*vec4(pd,0.0)).xyz; pdl = length(pdl)>1e-4?normalize(pdl):vec3(0,0,1); vPLdir = vec3(ri*pdl.xy,pdl.z);
  vFrame = aMisc.x > 7.5 ? t*31.0 : 32.0 + floor(fract(seed*13.7)*4.0)*8.0 + t*6.99;
  // soften intersection with the ground the puff was born near
  vH = (p.y - aEm.w) + off.y;
  vH /= max(size*0.5, 0.3); vR = clamp(size*0.5, 0.3, 6.0);
  vUv = position.xy; vCol = aCol; vT = t; vKind = aMisc.x; vSeed = seed; vEm = aEm;
  vFade = smoothstep(0.5, 2.0 + size*0.8, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;

const fragSmoke = /* glsl */`${NOISE}
uniform sampler2D uSmokeA; uniform sampler2D uSmokeB; uniform vec3 uLight; uniform vec3 uSunCol; uniform float uHasSmoke;
varying vec2 vUv; varying vec4 vCol; varying float vT; varying float vKind; varying float vSeed; varying float vFade;
varying vec4 vEm; varying vec3 vL; varying vec3 vPLdir; varying vec3 vPLcol; varying float vFrame; varying float vH; varying float vR;
vec2 cell(float f, vec2 uv){ return (vec2(mod(f,8.0), 7.0-floor(f/8.0)) + uv)/8.0; }
float six(vec4 A, vec4 B, vec3 L){
  vec3 w = L*L;
  return (L.x>0.0?A.r:B.r)*w.x + (L.y>0.0?A.g:B.g)*w.y + (L.z>0.0?A.b:(1.0-A.a)*0.8+0.1)*w.z;
}
void main(){
  vec2 uv = vUv*0.5+0.5;
  float f0 = floor(vFrame), fr = vFrame-f0; float f1 = min(f0+1.0, 63.0);
  vec4 A, B;
  if (uHasSmoke > 0.5) {
    A = mix(texture2D(uSmokeA, cell(f0,uv)), texture2D(uSmokeA, cell(f1,uv)), fr);
    B = mix(texture2D(uSmokeB, cell(f0,uv)), texture2D(uSmokeB, cell(f1,uv)), fr);
  } else {
    float n = nz(vUv*0.3+vSeed*9.0).r; float d = clamp((1.0-length(vUv))*1.6 + (n-0.5), 0.0, 1.0);
    A = vec4(vec3(0.5+vUv.y*0.3), d); B = vec4(0.4,0.3,d,1.0);
  }
  bool blast = vKind > 7.5;
  float env = blast ? (1.0-smoothstep(0.6,1.0,vT)) : smoothstep(0.0,0.15,vT)*(1.0-smoothstep(0.45,1.0,vT));
  // erode thin edges first as the puff ages
  float ero = blast ? 0.0 : smoothstep(0.3,1.0,vT)*0.6;
  float a = clamp((A.a-ero)/(1.0-ero),0.0,1.0) * env * vCol.a * vFade * (uDepthP.w>0.0 ? softZ(vR) : smoothstep(-0.2,1.0,vH));
  float sun = six(A,B,normalize(vL));
  float amb = 0.35 + 0.65*A.g;
  vec3 col = (vCol.rgb*0.85+0.03) * (uLight*amb*0.7 + uSunCol*sun*1.1) + (vCol.rgb+0.05)*vPLcol*six(A,B,vPLdir)*1.2;
  vec3 em = vec3(0.0);
  if (vEm.r+vEm.g+vEm.b > 0.0) {
    float temp = blast ? B.b : (1.0-A.b)*A.a*(1.0-vT)*0.9;
    temp = clamp(temp*1.1, 0.0, 1.2);
    // blackbody-like ramp toward white
    vec3 hot = vEm.rgb*vEm.rgb/max(max(vEm.r,max(vEm.g,vEm.b)),1e-3)*0.5; hot = mix(hot, vEm.rgb, smoothstep(0.2,0.7,temp));
    hot = mix(hot, vec3(max(vEm.r,max(vEm.g,vEm.b)))*1.3, smoothstep(0.8,1.2,temp)*0.6);
    em = hot*temp*smoothstep(0.05,0.7,temp)*1.3*vFade*(1.0-smoothstep(0.7,1.0,vT))*(uDepthP.w>0.0 ? softZ(vR) : smoothstep(-0.2,0.6,vH))*uGain;
  }
  if (a < 0.003 && em.r+em.g+em.b < 0.003) discard;
  gl_FragColor = vec4(col*a + em, a);
}`;

export interface Emit {
  kind?: PKind; p: THREE.Vector3; v?: THREE.Vector3; life?: number; size?: number; size1?: number;
  color: THREE.Color; intensity?: number; alpha?: number; drag?: number; gravity?: number; delay?: number;
  /** smoke only: inner emission color (premultiplied by strength) and ground height for soft contact */
  glow?: THREE.Color; floor?: number;
}

export class ParticlePool {
  mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private bufs: THREE.InstancedBufferAttribute[];
  private arr: Float32Array[];
  private head = 0;
  private lo = Infinity; private hi = -1; private wrapped = false;
  constructor(public cap: number, private smoke: boolean, uniforms: Record<string, THREE.IUniform>) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n: string, s: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * s), s); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; };
    this.bufs = [mk('aPos', 3), mk('aVel', 3), mk('aTime', 4), mk('aCol', 4), mk('aMisc', 4)];
    if (smoke) this.bufs.push(mk('aEm', 4));
    this.arr = this.bufs.map((b) => b.array as Float32Array);
    for (let i = 0; i < cap; i++) { this.arr[2][i * 4] = -100; this.arr[2][i * 4 + 1] = 1; }
    g.instanceCount = cap;
    const m = smoke ? premul(new THREE.ShaderMaterial({ vertexShader: vertSmoke, fragmentShader: fragSmoke, uniforms })) : additive(new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: fragAdd, uniforms }));
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = smoke ? 10 : 20;
    this.geo = g;
  }
  emit(now: number, e: Emit) {
    const i = this.head; this.head = (i + 1) % this.cap;
    if (this.head === 0) this.wrapped = true;
    if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i;
    const [P0, V, T, C, M, E] = this.arr;
    const i3 = i * 3, i4 = i * 4;
    P0[i3] = e.p.x; P0[i3 + 1] = e.p.y; P0[i3 + 2] = e.p.z;
    V[i3] = e.v?.x ?? 0; V[i3 + 1] = e.v?.y ?? 0; V[i3 + 2] = e.v?.z ?? 0;
    const s = e.size ?? 0.5, k = e.intensity ?? 1;
    T[i4] = now + (e.delay ?? 0); T[i4 + 1] = e.life ?? 1; T[i4 + 2] = s; T[i4 + 3] = e.size1 ?? s;
    C[i4] = e.color.r * k; C[i4 + 1] = e.color.g * k; C[i4 + 2] = e.color.b * k; C[i4 + 3] = e.alpha ?? 1;
    M[i4] = P[e.kind ?? 'glow']; M[i4 + 1] = e.drag ?? 0; M[i4 + 2] = e.gravity ?? 0; M[i4 + 3] = Math.random();
    if (this.smoke) { E[i4] = e.glow?.r ?? 0; E[i4 + 1] = e.glow?.g ?? 0; E[i4 + 2] = e.glow?.b ?? 0; E[i4 + 3] = e.floor ?? -1e4; }
  }
  flush() {
    if (this.hi < 0) return;
    for (const b of this.bufs) {
      b.clearUpdateRanges();
      if (!this.wrapped) b.addUpdateRange(this.lo * b.itemSize, (this.hi - this.lo + 1) * b.itemSize);
      b.needsUpdate = true;
    }
    this.lo = Infinity; this.hi = -1; this.wrapped = false;
  }
  clear() {
    const T = this.arr[2];
    for (let i = 0; i < this.cap; i++) T[i * 4] = -100;
    this.wrapped = true; this.hi = 0; this.flush();
  }
  dispose() { this.geo.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
