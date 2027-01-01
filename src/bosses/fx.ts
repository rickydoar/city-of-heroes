import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { GameContext, Quality } from '@/contracts';

const url = (f: string) => import.meta.env.BASE_URL + 'bosses/fx/' + f + '.webp';
export const TEX: Record<string, THREE.Texture> = {};
const SRGB = ['hide_a', 'keratin_a', 'flesh_a', 'rock_a', 'stone_a', 'ice_a', 'crater', 'scorch', 'scorch_e', 'explosion', 'explosion_e', 'airburst', 'airburst_e', 'fireball', 'flame'];
const LIN = ['hide_n', 'keratin_n', 'flesh_n', 'rock_n', 'stone_n', 'ice_n', 'crater_n', 'noise', 'smoke', 'smoke_neg', 'plume', 'plume_neg'];
/** Scanned props normalized to a unit bounding radius. */
export const PROPS: Record<string, { geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial }> = {};
let loading: Promise<void> | null = null;
async function loadProp(n: string) {
  const g = await new GLTFLoader().loadAsync(import.meta.env.BASE_URL + 'bosses/fx/' + n + '.glb'); g.scene.updateMatrixWorld(true);
  let mesh: THREE.Mesh | null = null; g.scene.traverse((o) => { if (!mesh && (o as THREE.Mesh).isMesh) mesh = o as THREE.Mesh; });
  const m = mesh as unknown as THREE.Mesh; const src = m.geometry; const geo = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) { const a = src.attributes[k]; const f = new Float32Array(a.count * a.itemSize); for (let i = 0; i < a.count; i++) for (let c = 0; c < a.itemSize; c++) f[i * a.itemSize + c] = a.getComponent(i, c); geo.setAttribute(k, new THREE.BufferAttribute(f, a.itemSize)); }
  geo.setIndex(src.index); geo.applyMatrix4(m.matrixWorld); geo.computeBoundingSphere(); const bs = geo.boundingSphere!;
  geo.translate(-bs.center.x, -bs.center.y, -bs.center.z); const k = 1.15 / bs.radius; geo.scale(k, k, k);
  const mat = m.material as THREE.MeshStandardMaterial; mat.metalness = 0; PROPS[n] = { geo, mat };
}
export function loadFx() {
  const L = new THREE.TextureLoader();
  return (loading ??= Promise.all([...['chunk', 'boulder', 'barrier'].map(loadProp), ...[...SRGB, ...LIN].map(async (n) => {
    const t = await L.loadAsync(url(n)); if (SRGB.includes(n)) t.colorSpace = THREE.SRGBColorSpace;
    if ((/_(a|n)$/.test(n) && n !== 'crater_n') || n === 'noise') { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
    TEX[n] = t;
  })]).then(() => {}));
}
export function pbr(n: string, o: THREE.MeshStandardMaterialParameters = {}) {
  return new THREE.MeshStandardMaterial({ map: TEX[n + '_a'], normalMap: TEX[n + '_n'], roughness: 0.8, ...o });
}

const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
const V = () => new THREE.Vector3();
const _a = V(), _b = V(), _c = V(), _col = new THREE.Color(), _m4 = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = V();
const UP = new THREE.Vector3(0, 1, 0), _n = new THREE.Vector3();

// ---------------- particles ----------------
export interface P {
  p: THREE.Vector3; v?: THREE.Vector3; life: number; size: number; size1?: number; color?: THREE.ColorRepresentation; alpha?: number;
  drag?: number; grav?: number; spin?: number; f0?: number; f1?: number; stretch?: number; fadeIn?: number; floor?: number; glow?: number; rot?: number; fadeOut?: number;
}
interface Sheet { tex: string; tex2?: string; cols: number; rows: number; mode: 0 | 1 | 2 | 3; pivot?: number } // 0 six-way lit smoke, 1 explosion + emission, 2 additive, 3 spark

const PVERT = `
attribute vec3 iPos; attribute vec3 iVel; attribute vec4 iA; attribute vec4 iC; attribute float iF; attribute float iS;
uniform vec3 sunW; uniform float uPivot;
varying vec2 vUv; varying vec4 vC; varying float vF; varying float vH; varying float vNear; varying float vSoft; varying vec3 vL;
void main(){
  vUv = uv; vC = iC; vF = iF;
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  vec2 q = position.xy; float c = cos(iA.y), s = sin(iA.y); vec2 r = vec2(c*q.x - s*q.y, s*q.x + c*q.y);
  vec3 L = normalize((viewMatrix*vec4(sunW, 0.0)).xyz); vL = vec3(c*L.x + s*L.y, -s*L.x + c*L.y, L.z);
  vSoft = iA.x*0.3 + 0.2;
  if (iS > 0.0) {
    vec3 vv = (viewMatrix * vec4(iVel, 0.0)).xyz; vec2 d = vv.xy; float l = length(d); d = l > 1e-4 ? d/l : vec2(0.0, 1.0);
    mv.xy += d*q.y*(iA.x + l*iS) + vec2(-d.y, d.x)*q.x*iA.x;
  } else if (uPivot > 0.0) {
    // ground-anchored sprite standing upright
    vec3 right = normalize(vec3(viewMatrix[0][0], 0.0, viewMatrix[2][0]));
    mv = viewMatrix * vec4(iPos + right*q.x*iA.x + vec3(0.0, (q.y + uPivot)*iA.x, 0.0), 1.0);
    mv.z += iA.x*0.15;
  } else mv.xy += r*iA.x;
  vH = uPivot > 0.0 ? 1e3 : iPos.y + r.y*iA.x - iA.z;
  vNear = smoothstep(iA.x*0.15, iA.x*0.9 + 0.5, -mv.z);
  gl_Position = projectionMatrix * mv;
}`;
const PFRAG = `
uniform sampler2D map; uniform sampler2D map2; uniform vec2 grid; uniform vec3 sunC; uniform vec3 ambC; uniform float uMode; uniform float uGain;
varying vec2 vUv; varying vec4 vC; varying float vF; varying float vH; varying float vNear; varying float vSoft; varying vec3 vL;
vec2 cellUv(float f){ float n = grid.x*grid.y; f = clamp(f, 0.0, n-1.0); vec2 cell = vec2(mod(f, grid.x), grid.y-1.0-floor(f/grid.x)); return (cell + clamp(vUv, 0.01, 0.99))/grid; }
void main(){
  if (uMode > 2.5) { vec2 d = vUv*2.0-1.0; float a = max(0.0, 1.0 - dot(d, d)); gl_FragColor = vec4(vC.rgb*a*a*vC.a*uGain, 1.0); }
  else {
    float f0 = floor(vF), ft = fract(vF); vec2 u0 = cellUv(f0), u1 = cellUv(f0+1.0);
    vec4 t = mix(texture2D(map, u0), texture2D(map, u1), ft);
    float soft = smoothstep(0.0, vSoft, vH) * vNear;
    if (uMode < 0.5) {
      vec3 ng = mix(texture2D(map2, u0).rgb, texture2D(map2, u1).rgb, ft);
      vec3 P = max(vL, 0.0), N = max(-vL, 0.0);
      float l = dot(P*P, vec3(t.r, t.g, ng.b)) + dot(N*N, vec3(ng.r, ng.g, t.b));
      vec3 lit = ambC*(0.45 + 0.5*t.g + 0.2*ng.g) + sunC*l*1.15;
      gl_FragColor = vec4(vC.rgb*lit, t.a*vC.a*soft);
    } else if (uMode < 1.5) {
      vec3 e = mix(texture2D(map2, u0).rgb, texture2D(map2, u1).rgb, ft);
      vec3 base = t.rgb*(ambC*1.6 + sunC*0.5); vec3 cc = vC.r < 0.0 ? vec3(dot(base, vec3(0.33)))*0.7 + (-vC.rgb)*(e.r*0.9*uGain + dot(t.rgb, vec3(0.33))*0.3) : (base + e*2.2*uGain)*vC.rgb; gl_FragColor = vec4(cc, t.a*vC.a*soft);
    } else {
      float l = dot(t.rgb, vec3(0.45, 0.4, 0.15));
      gl_FragColor = vec4(vC.rgb*(l*l*1.6 + l*0.5)*vC.a*soft*uGain, 1.0);
    }
  }
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

class Pool {
  mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; n = 0;
  pos: Float32Array; vel: Float32Array; A: Float32Array; C: Float32Array; F: Float32Array; S: Float32Array; // S: age life s0 s1 drag grav spin f0 f1 a0 fade r g b
  attrs: THREE.InstancedBufferAttribute[];
  constructor(public max: number, sh: Sheet, shared: Record<string, THREE.IUniform>) {
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute([-0.5, -0.5, 0, 0.5, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0], 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 1, 0, 1, 1, 0, 1], 2)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (name: string, k: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * k), k); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(name, a); return a; };
    this.attrs = [mk('iPos', 3), mk('iVel', 3), mk('iA', 4), mk('iC', 4), mk('iF', 1), mk('iS', 1)]; this.St = this.attrs[5].array as Float32Array; this.defSt = sh.mode === 3 ? 0.035 : 0;
    [this.pos, this.vel, this.A, this.C, this.F] = this.attrs.map((a) => a.array as Float32Array); this.S = new Float32Array(max * 15);
    const add = sh.mode >= 2;
    const mat = new THREE.ShaderMaterial({
      vertexShader: PVERT, fragmentShader: PFRAG, transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { ...shared, map: { value: TEX[sh.tex] }, map2: { value: TEX[sh.tex2 ?? sh.tex] }, uPivot: { value: sh.pivot ?? 0 }, grid: { value: new THREE.Vector2(sh.cols, sh.rows) }, uMode: { value: sh.mode } },
    });
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = add ? 12 : 10 + sh.mode; g.instanceCount = 0;
    this.frames = sh.cols * sh.rows;
  }
  frames: number; St: Float32Array; defSt: number;
  emit(o: P) {
    if (this.n >= this.max) return; const i = this.n++;
    this.pos[i * 3] = o.p.x; this.pos[i * 3 + 1] = o.p.y; this.pos[i * 3 + 2] = o.p.z; this.St[i] = o.stretch ?? this.defSt; const v = o.v; this.vel[i * 3] = v?.x ?? 0; this.vel[i * 3 + 1] = v?.y ?? 0; this.vel[i * 3 + 2] = v?.z ?? 0;
    _col.set(o.color ?? 0xffffff).multiplyScalar(o.glow ?? 1);
    this.A.set([o.size, o.rot ?? rnd(0, 6.28), o.floor ?? -1e5, Math.random()], i * 4);
    this.S.set([0, o.life, o.size, o.size1 ?? o.size, o.drag ?? 0, o.grav ?? 0, o.spin ?? rnd(-0.4, 0.4), o.f0 ?? 0, o.f1 ?? this.frames - 1, o.alpha ?? 1, o.fadeIn ?? 0.1, _col.r, _col.g, _col.b, o.fadeOut ?? 0.45], i * 15);
  }
  private kill(i: number) {
    const j = --this.n; if (i === j) return;
    const cp = (a: Float32Array, k: number) => a.copyWithin(i * k, j * k, j * k + k);
    cp(this.pos, 3); cp(this.vel, 3); cp(this.A, 4); cp(this.C, 4); cp(this.F, 1); cp(this.St, 1); cp(this.S, 15);
  }
  update(dt: number) {
    const { S, pos, vel, A, C, F } = this;
    for (let i = 0; i < this.n; i++) {
      const s = i * 15; S[s] += dt; if (S[s] >= S[s + 1]) { this.kill(i); i--; continue; }
      const t = S[s] / S[s + 1], k = i * 3, dr = Math.exp(-S[s + 4] * dt);
      vel[k + 1] -= S[s + 5] * dt; vel[k] *= dr; vel[k + 1] *= dr; vel[k + 2] *= dr;
      pos[k] += vel[k] * dt; pos[k + 1] += vel[k + 1] * dt; pos[k + 2] += vel[k + 2] * dt;
      const fl = A[i * 4 + 2]; if (pos[k + 1] < fl) { pos[k + 1] = fl; vel[k + 1] *= -0.3; }
      const e = 1 - (1 - t) * (1 - t);
      A[i * 4] = S[s + 2] + (S[s + 3] - S[s + 2]) * e; A[i * 4 + 1] += S[s + 6] * dt;
      F[i] = S[s + 7] + (S[s + 8] - S[s + 7]) * t;
      const fi = S[s + 10]; const a = S[s + 9] * Math.min(1, fi > 0 ? t / fi : 1) * Math.min(1, (1 - t) / S[s + 14]);
      C[i * 4] = S[s + 11]; C[i * 4 + 1] = S[s + 12]; C[i * 4 + 2] = S[s + 13]; C[i * 4 + 3] = a;
    }
    this.geo.instanceCount = this.n; this.mesh.visible = this.n > 0;
    if (this.n) for (const a of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }
  clear() { this.n = 0; this.geo.instanceCount = 0; }
}

// ---------------- debris ----------------
class Debris {
  mesh: THREE.InstancedMesh; items: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; s: number; life: number; floor: number }[] = []; i = 0;
  constructor(max: number) {
    this.mesh = new THREE.InstancedMesh(PROPS.chunk.geo, PROPS.chunk.mat, max); this.mesh.castShadow = true; this.mesh.receiveShadow = true; this.mesh.frustumCulled = false;
    for (let i = 0; i < max; i++) { this.items.push({ p: V(), v: V(), r: new THREE.Euler(), w: V(), s: 0, life: 0, floor: 0 }); this.mesh.setMatrixAt(i, _m4.makeScale(0, 0, 0)); this.mesh.setColorAt(i, _col.setScalar(rnd(0.55, 1.1))); }
  }
  emit(p: THREE.Vector3, v: THREE.Vector3, s: number, floor: number) {
    const d = this.items[this.i++ % this.items.length]; d.p.copy(p); d.v.copy(v); d.s = s; d.life = rnd(2.5, 4.5); d.floor = floor; d.w.set(rnd(-8, 8), rnd(-8, 8), rnd(-8, 8));
  }
  update(dt: number) {
    let any = false;
    this.items.forEach((d, i) => {
      if (d.life <= 0) return; any = true; d.life -= dt;
      d.v.y -= 22 * dt; d.p.addScaledVector(d.v, dt);
      if (d.p.y < d.floor + d.s * 0.4) { d.p.y = d.floor + d.s * 0.4; d.v.y *= -0.3; d.v.x *= 0.6; d.v.z *= 0.6; d.w.multiplyScalar(0.6); }
      d.r.x += d.w.x * dt; d.r.y += d.w.y * dt; d.r.z += d.w.z * dt;
      const s = d.life <= 0 ? 0 : d.s * Math.min(1, d.life * 2);
      this.mesh.setMatrixAt(i, _m4.compose(d.p, _q.setFromEuler(d.r), _s.set(s * 1.3, s * (0.45 + (i % 5) * 0.12), s)));
    });
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }
  clear() { this.items.forEach((d, i) => { d.life = 0; this.mesh.setMatrixAt(i, _m4.makeScale(0, 0, 0)); }); this.mesh.instanceMatrix.needsUpdate = true; }
}

// ---------------- ground decals & telegraphs ----------------
const DVERT = `varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.0); }`;
const TFRAG = `
uniform sampler2D noise; uniform vec3 color; uniform float prog, time, alpha, shape, arc, aspect; varying vec2 vUv;
void main(){
  vec2 p = vUv*2.0-1.0; float d, edge, fillMask = 1.0; vec2 w = p;
  if (shape < 0.5) { d = length(p); if (d > 1.0) discard; edge = d; }
  else if (shape < 1.5) { // line: along +v
    d = vUv.y; w = vec2(p.x, vUv.y*aspect*2.0); float sx = abs(p.x); edge = max(sx, 1.0 - (1.0-d)*aspect*2.0); edge = max(edge, 1.0 - d*aspect*4.0);
  } else { // cone opening toward +v
    d = length(p); float a = abs(atan(p.x, p.y)); if (d > 1.0 || a > arc) discard; edge = max(d, 1.0 - (arc-a)*d*1.2);
  }
  float n = texture2D(noise, w*1.3 + time*0.05).r, n2 = texture2D(noise, w*3.0 - vec2(0.0, time*0.4)).g, cr = texture2D(noise, w*1.7).b;
  float rim = smoothstep(0.955, 0.985, edge) * (1.0 - smoothstep(0.99, 1.0, edge)*0.5);
  float inner = smoothstep(0.6, 1.0, edge)*0.18;
  float front = prog + (n2-0.5)*0.06;
  float fill = smoothstep(front+0.01, front-0.3, d);
  float lip = exp(-abs(d-front)*45.0) * step(0.02, prog);
  float pulse = 0.8 + 0.2*sin(time*12.0);
  float a = 0.03 + inner*0.8 + fill*(0.05 + 0.12*cr + 0.05*n) + rim*0.6*pulse + lip*0.4;
  vec3 c = color*(0.8 + rim*1.0 + lip*1.2 + fill*cr*0.6);
  gl_FragColor = vec4(c, clamp(a, 0.0, 0.9)*alpha*fillMask);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const CFRAG = `
uniform sampler2D map; uniform sampler2D map2; uniform sampler2D noise; uniform vec3 color; uniform vec3 lightC; uniform float heat, alpha, time, kind; varying vec2 vUv;
void main(){
  vec2 p = vUv*2.0-1.0; float r = length(p);
  if (kind < 0.5) { vec4 t = texture2D(map, vUv); vec3 n = texture2D(map2, vUv).xyz*2.0-1.0; float sh = clamp(0.75 + dot(n.xy, vec2(0.6, 0.5))*1.2, 0.3, 1.4);
    float l = dot(t.rgb, vec3(0.33)); float crack = smoothstep(0.08, 0.01, l)*smoothstep(0.5, 1.0, t.a);
    gl_FragColor = vec4(t.rgb*lightC*sh + color*heat*crack*2.0*(1.0-smoothstep(0.1, 0.7, r)), t.a*alpha); }
  else if (kind < 1.5) { vec4 t = texture2D(map, vUv); float e = dot(texture2D(map2, vUv).rgb, vec3(0.5));
    float fl = 0.75 + 0.25*texture2D(noise, vUv*2.0 + time*0.05).r;
    gl_FragColor = vec4(t.rgb*lightC + color*0.04 + color*heat*(e*5.0 + t.a*0.12)*fl, t.a*alpha); }
  else if (kind < 2.5) { float m = smoothstep(1.0, 0.1, r); gl_FragColor = vec4(0.0, 0.0, 0.0, m*m*alpha); }
  else { vec4 nz = texture2D(noise, vUv*1.5); float m = smoothstep(1.0, 0.7, r + (nz.r-0.5)*0.7); float w = texture2D(noise, vUv*2.5 + time*0.04).g;
    gl_FragColor = vec4(color*lightC*(0.25 + 0.5*w) + color*heat*w, m*alpha*0.7); }
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const BFRAG = `
uniform sampler2D noise; uniform vec3 color; uniform float time, alpha, len; varying vec2 vUv; varying float vFace;
void main(){
  vec2 uv = vec2(vUv.x*2.0, vUv.y*len*0.08 - time*3.5);
  float n = texture2D(noise, uv).g, n2 = texture2D(noise, uv*vec2(1.5, 2.3) + 0.3).r, r = texture2D(noise, uv*0.7).b;
  float core = pow(vFace, 2.5); float body = smoothstep(0.25, 0.8, n*0.6 + n2*0.5 + core*0.5) * vFace;
  float ends = smoothstep(0.0, 0.04, vUv.y) * smoothstep(1.0, 0.9, vUv.y);
  vec3 c = color*(body*0.9 + r*body*1.2) + mix(color, vec3(1.0), 0.5)*core*core*0.9*(0.5+n);
  gl_FragColor = vec4(c*alpha*ends, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const BVERT = `uniform float time; uniform sampler2D noise; varying vec2 vUv; varying float vFace;
void main(){ vUv = uv; float n = texture2D(noise, vec2(uv.x, uv.y*2.0 - time*2.0)).r; vec3 p = position*(1.0 + vec3(1,0,1)*(n-0.5)*0.7);
  vec4 mv = modelViewMatrix*vec4(p,1.0); vFace = abs(dot(normalize(normalMatrix*normal), normalize(-mv.xyz))); gl_Position = projectionMatrix*mv; }`;

const JFRAG = `
uniform sampler2D noise; uniform vec3 color; uniform vec3 lightC; uniform float time, alpha, len; varying vec2 vUv; varying float vFace;
void main(){
  vec2 uv = vec2(vUv.x*3.0, vUv.y*len*0.05 - time*5.0);
  float n = texture2D(noise, uv).g, n2 = texture2D(noise, uv*vec2(2.0, 1.7) + 0.4).r;
  float body = vFace*(1.3 - vUv.y*0.5) + (n - 0.5)*1.1 + (n2 - 0.5)*0.7;
  float a = smoothstep(0.35, 0.9, body) * smoothstep(0.0, 0.03, vUv.y) * smoothstep(1.0, 0.75, vUv.y);
  vec3 c = color*lightC*(0.3 + 0.7*n*n2*2.0 + 0.6*pow(vFace, 4.0));
  gl_FragColor = vec4(c, a*alpha*0.75);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const JVERT = `uniform float time; uniform sampler2D noise; varying vec2 vUv; varying float vFace;
void main(){ vUv = uv; float n = texture2D(noise, vec2(uv.x*2.0, uv.y*3.0 - time*4.0)).r; vec3 p = position; p.xz *= (0.4 + uv.y*0.7)*(0.85 + n*0.4);
  vec4 mv = modelViewMatrix*vec4(p,1.0); vFace = abs(dot(normalize(normalMatrix*normal), normalize(-mv.xyz))); gl_Position = projectionMatrix*mv; }`;

export interface Telegraph { mesh: THREE.Mesh; set(prog: number): void; move(p: THREE.Vector3, yaw?: number): void; end(): void }
export interface Beam { set(a: THREE.Vector3, b: THREE.Vector3, r: number): void; end(): void }
interface Timed { t: number; life: number; fn: (k: number, dt: number, t: number) => void | boolean; end?: () => void }

export type Element = 'dust' | 'fire' | 'acid' | 'water' | 'ink' | 'blood' | 'web' | 'gamma' | 'shock';
export const ELEM: Record<Element, { glow: number; smoke: number; hot: boolean; tele: number }> = {
  dust: { glow: 0xffc890, smoke: 0x8a8278, hot: false, tele: 0xff5a2a },
  fire: { glow: 0xff7a28, smoke: 0x2e2a28, hot: true, tele: 0xff5a1a },
  acid: { glow: 0xb8b040, smoke: 0x6e6a48, hot: false, tele: 0xff7a20 },
  water: { glow: 0x9cc8d8, smoke: 0xb8c4c8, hot: false, tele: 0xff6a30 },
  ink: { glow: 0x8060c0, smoke: 0x15121c, hot: false, tele: 0xff5040 },
  blood: { glow: 0xff3020, smoke: 0x4a0c08, hot: false, tele: 0xff2a20 },
  web: { glow: 0xe8e4d8, smoke: 0xcfcac0, hot: false, tele: 0xff8a40 },
  gamma: { glow: 0x70ff50, smoke: 0x4a5a48, hot: true, tele: 0xff5030 },
  shock: { glow: 0xd8e8ff, smoke: 0x9a948c, hot: false, tele: 0xff7a30 },
};

export class Fx {
  root = new THREE.Group();
  smoke: Pool; plume: Pool; boom: Pool; burst: Pool; fire: Pool; flame: Pool; spark: Pool; debris: Debris;
  k: number; pools: Pool[];
  private timed: Timed[] = [];
  private shared: Record<string, THREE.IUniform>;
  private plane = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  private beamGeo = new THREE.CylinderGeometry(1, 1, 1, 20, 24, true).translate(0, 0.5, 0);
  private decals: THREE.Mesh[] = [];
  time = 0;

  constructor(public ctx: GameContext) {
    const q: Record<Quality, number> = { low: 0.35, medium: 0.6, high: 1, ultra: 1.3 }; this.k = q[ctx.quality] ?? 1;
    this.shared = { sunC: { value: new THREE.Color(1, 0.9, 0.8) }, ambC: { value: new THREE.Color(0.35, 0.38, 0.45) }, sunW: { value: new THREE.Vector3(0.5, 0.7, 0.3) }, uGain: { value: 1 }, lightC: { value: new THREE.Color(1, 1, 1) } };
    const n = (x: number) => Math.ceil(x * this.k);
    const g8 = { cols: 8, rows: 8 };
    this.smoke = new Pool(n(900), { tex: 'smoke', tex2: 'smoke_neg', ...g8, mode: 0 }, this.shared);
    this.plume = new Pool(n(60), { tex: 'plume', tex2: 'plume_neg', ...g8, mode: 0, pivot: 0.33 }, this.shared);
    this.boom = new Pool(n(60), { tex: 'explosion', tex2: 'explosion_e', ...g8, mode: 1, pivot: 0.37 }, this.shared);
    this.burst = new Pool(n(60), { tex: 'airburst', tex2: 'airburst_e', ...g8, mode: 1 }, this.shared);
    this.fire = new Pool(n(700), { tex: 'fireball', ...g8, mode: 2 }, this.shared);
    this.flame = new Pool(n(200), { tex: 'flame', ...g8, mode: 2, pivot: 0.4 }, this.shared);
    this.spark = new Pool(n(900), { tex: 'noise', cols: 1, rows: 1, mode: 3 }, this.shared);
    this.pools = [this.smoke, this.plume, this.boom, this.burst, this.fire, this.flame, this.spark];
    this.debris = new Debris(n(220));
    this.root.add(...this.pools.map((p) => p.mesh), this.debris.mesh);
    this.root.name = 'bossFx'; ctx.scene.add(this.root);
  }
  n(x: number) { return Math.max(1, Math.round(x * this.k)); }
  wet(x: number, z: number) { const w = this.ctx.world; return w.groundHeight(x, z) < (w.seaLevel ?? 0) - 0.3; }
  ground(x: number, z: number) { const w = this.ctx.world; return Math.max(w.groundHeight(x, z), w.seaLevel ?? 0); }
  /** Surface under a point: terrain, or a deck or low platform just above it. */
  surface(x: number, z: number, y: number) { const g = this.ground(x, z); const f = this.ctx.world.floorHeight(x, z, y + 1.5); return Number.isFinite(f) && f > g && f < y + 1.6 ? f : g; }
  /** Bend a grid decal over the terrain. `o` is the transform root; `m` may be offset and scaled inside it. */
  private drape(m: THREE.Mesh, o: THREE.Object3D, base: number) {
    o.updateMatrixWorld(true); const P = m.geometry.attributes.position as THREE.BufferAttribute;
    for (let i = 0; i < P.count; i++) { _n.set(P.getX(i), 0, P.getZ(i)).applyMatrix4(m.matrixWorld); P.setY(i, this.ground(_n.x, _n.z) - base); }
    P.needsUpdate = true; m.geometry.computeBoundingSphere();
  }
  private grid(nx: number, nz: number) { return new THREE.PlaneGeometry(2, 2, nx, nz).rotateX(-Math.PI / 2); }
  /** Tilt a flat decal to follow the terrain. */
  conform(o: THREE.Object3D, c: THREE.Vector3, r: number, yaw = 0) {
    const d = Math.max(1, Math.min(r, 30) * 0.6); const hx = this.ground(c.x + d, c.z) - this.ground(c.x - d, c.z), hz = this.ground(c.x, c.z + d) - this.ground(c.x, c.z - d);
    o.quaternion.setFromUnitVectors(UP, _n.set(-hx / (2 * d), 1, -hz / (2 * d)).normalize()).multiply(_q.setFromAxisAngle(UP, yaw));
  }

  run(life: number, fn: Timed['fn'], end?: () => void) { const t: Timed = { t: 0, life, fn, end }; this.timed.push(t); return t; }
  after(s: number, fn: () => void) { return this.run(s, () => {}, fn); }

  update(dt: number) {
    this.time += dt;
    const u = this.ctx.render?.uniforms;
    if (u) {
      const night = u.night?.value ?? 0; const sc = this.shared.sunC.value as THREE.Color, ac = this.shared.ambC.value as THREE.Color;
      sc.copy(u.sunColor?.value ?? _col.setRGB(1, 1, 1)); const mx = Math.max(sc.r, sc.g, sc.b, 1e-3); if (mx > 1.5) sc.multiplyScalar(1.5 / mx);
      const lum = sc.r * 0.3 + sc.g * 0.59 + sc.b * 0.11; sc.lerp(_col.setRGB(lum, lum, lum), 0.45); sc.multiplyScalar(1.0 * (1 - night * 0.9));
      ac.setRGB(0.36, 0.4, 0.48).multiplyScalar(1 - night * 0.8);
      (this.shared.lightC.value as THREE.Color).copy(ac).add(_col.copy(sc).multiplyScalar(0.6));
      if (u.sunDir) (this.shared.sunW.value as THREE.Vector3).copy(u.sunDir.value);
    }
    for (let i = this.timed.length - 1; i >= 0; i--) {
      const t = this.timed[i]; t.t += dt; const r = t.fn(Math.min(1, t.t / t.life), dt, t.t);
      if (t.t >= t.life || r === false) { const j = this.timed.indexOf(t); if (j >= 0) this.timed.splice(j, 1); t.end?.(); }
    }
    for (const p of this.pools) p.update(dt);
    this.debris.update(dt);
  }
  clearing = false;
  clear() { this.clearing = true; for (const t of this.timed.splice(0)) if ((t as any).cleanup) t.end?.(); this.clearing = false; for (const p of this.pools) p.clear(); this.debris.clear(); }
  /** Visual-only timed effect whose cleanup also runs on clear(). */
  vis(life: number, fn: Timed['fn'], end: () => void) { const t = this.run(life, fn, end); (t as any).cleanup = true; return t; }
  dispose() { this.clear(); this.root.removeFromParent(); }

  light(p: THREE.Vector3, color: THREE.ColorRepresentation, i: number, range: number, dur: number) { try { this.ctx.render.light(p, color, i, range, dur); } catch { /* optional */ } }
  shake(p: THREE.Vector3, amt: number, dur = 0.5, range = 120) {
    const d = this.ctx.camera.position.distanceTo(p); const f = Math.max(0, 1 - d / range); if (f > 0.02) this.ctx.cam.shake(Math.min(1, amt * f), dur);
  }

  // ---------- primitives ----------
  puff(p: THREE.Vector3, v: THREE.Vector3, size: number, life: number, color: THREE.ColorRepresentation = ELEM.dust.smoke, alpha = 0.55, o: Partial<P> = {}) {
    const f = Math.floor(rnd(4, 16)); this.smoke.emit({ p, v, size: size * 1.2, life, color, alpha, drag: 1.8, grav: -0.4, f0: f, f1: f + 44, fadeIn: 0.08, spin: rnd(-0.25, 0.25), ...o, size1: (o.size1 ?? size * 2.4) * 1.2 });
  }
  dust(c: THREE.Vector3, r: number, count = 14, color: THREE.ColorRepresentation = ELEM.dust.smoke, power = 1) {
    const n = this.n(count); if (color === ELEM.dust.smoke && this.wet(c.x, c.z)) color = ELEM.water.smoke;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + rnd(-0.3, 0.3), s = r * rnd(0.8, 1.8) * power, d = r * rnd(0.1, 0.5);
      _a.set(c.x + Math.cos(a) * d, c.y + r * 0.15, c.z + Math.sin(a) * d); _b.set(Math.cos(a) * s, r * rnd(0.1, 0.5) * power, Math.sin(a) * s);
      this.puff(_a, _b, r * rnd(0.35, 0.6), rnd(1.4, 2.8), color, rnd(0.25, 0.42), { floor: c.y - r * 0.15, glow: rnd(0.7, 1.05), size1: r * 1.2 });
    }
  }
  column(c: THREE.Vector3, r: number, h: number, count = 8, color: THREE.ColorRepresentation = ELEM.dust.smoke) {
    const n = Math.max(1, Math.round(count / 4.5));
    for (let i = 0; i < n; i++) {
      _a.set(c.x + (i ? rnd(-r, r) * 0.6 : 0), c.y, c.z + (i ? rnd(-r, r) * 0.6 : 0)); const s = Math.max(r * 2.4, h * 1.2) * (i ? rnd(0.5, 0.8) : 1);
      this.plume.emit({ p: _a, size: s * 0.8, size1: s * 1.25, life: rnd(2.4, 3.4), color, alpha: 0.55, f0: 2, f1: 63, fadeIn: 0.03, rot: 0, spin: 0 });
    }
  }
  sparks(c: THREE.Vector3, count: number, speed: number, color: THREE.ColorRepresentation = 0xffa040, size = 0.12, dir?: THREE.Vector3, floor?: number) {
    for (let i = 0; i < this.n(count); i++) {
      _b.set(rnd(-1, 1), rnd(-0.2, 1), rnd(-1, 1)).normalize(); if (dir) _b.lerp(dir, 0.6).normalize(); _b.multiplyScalar(speed * rnd(0.3, 1));
      this.spark.emit({ p: c, v: _b, size: size * rnd(0.6, 1.4), size1: size * 0.3, life: rnd(0.4, 1.2), color, glow: 3, grav: 18, drag: 0.8, fadeIn: 0, floor });
    }
  }
  rocks(c: THREE.Vector3, r: number, count: number, speed: number, size = r * 0.06) {
    if (this.wet(c.x, c.z)) return;
    for (let i = 0; i < this.n(count); i++) {
      const a = rnd(0, 6.283), s = speed * rnd(0.3, 1);
      _a.set(c.x + Math.cos(a) * r * 0.3, c.y + 0.3, c.z + Math.sin(a) * r * 0.3); _b.set(Math.cos(a) * s * 0.6, s * rnd(0.6, 1.3), Math.sin(a) * s * 0.6);
      this.debris.emit(_a, _b, size * (0.3 + Math.random() ** 2 * 1.8), c.y);
    }
  }
  glowPuff(c: THREE.Vector3, v: THREE.Vector3, size: number, life: number, color: THREE.ColorRepresentation, o: Partial<P> = {}) {
    const f = Math.floor(rnd(0, 30)); this.fire.emit({ p: c, v, size, size1: size * 1.8, life, color, f0: f, f1: f + 30, drag: 1.5, glow: 0.9, ...o });
  }

  /** Ground impact flavored by element. */
  impact(c: THREE.Vector3, r: number, el: Element = 'dust', power = 1) {
    const E = ELEM[el];
    if (this.wet(c.x, c.z) && c.y < (this.ctx.world.seaLevel ?? 0) + 0.5) {
      this.dust(c, r, 10 * power, ELEM.water.smoke, power); this.splash(c, r * 1.3, 'water'); if (r > 3) this.column(c, r * 0.5, r * 1.8 * power, 6, ELEM.water.smoke);
      if (E.hot) this.explode(c, r * 0.7, el === 'fire' ? undefined : E.glow);
      this.shake(c, Math.min(1, 0.25 + r * 0.04) * power, 0.6, 60 + r * 8); return;
    } const sp = Math.min(45, 9 + r * 1.8) * power; const heavy = power > 1.15;
    const dc = E.hot || el === 'shock' || el === 'blood' || el === 'web' ? ELEM.dust.smoke : E.smoke;
    this.dust(c, r, Math.min(24, 8 + r * 0.6) * power, dc, power);
    if (r > 3) this.column(c, r * 0.5, r * (heavy ? 1.3 : 1.0), heavy ? 9 : 3, dc);
    this.rocks(c, r, Math.min(40, 8 + r) * power, sp, THREE.MathUtils.clamp(r * 0.04, 0.1, 1.6));
    if (el !== 'fire') this.decal(c, r * (heavy ? 1.5 : 1.15), 0, E.glow, E.hot ? 1 : 0);
    if (el === 'fire') { this.explode(c, r * 0.8); this.decal(c, r * 1.2, 1, E.glow, 1); }
    else if (el === 'gamma') this.explode(c, r * 0.7, E.glow);
    else if (el !== 'dust' && el !== 'shock') this.splash(c, r, el);
    if (heavy) {
      this.rocks(c, r * 0.8, 5, sp * 0.7, THREE.MathUtils.clamp(r * 0.08, 0.2, 3));
      this.slabs(c, r);
      // fast low skirt of grit
      for (let i = 0; i < this.n(16); i++) { const a = rnd(0, 6.283); _a.set(c.x, c.y + r * 0.08, c.z); _b.set(Math.cos(a) * r * 4, r * 0.3, Math.sin(a) * r * 4); this.puff(_a, _b, r * 0.3, rnd(0.8, 1.4), 0x6e665c, 0.5, { drag: 3, floor: c.y - 0.5 }); }
      this.sparks(_a.set(c.x, c.y + 0.3, c.z), 14, sp * 1.4, 0xffb070, Math.max(0.06, r * 0.008), undefined, c.y);
    }
    this.shake(c, Math.min(1, 0.25 + r * 0.04) * power * (heavy ? 1.4 : 1), heavy ? 0.8 : 0.5, 60 + r * 8);
    if (r > 6 || heavy) this.ctx.render.fx.shockwave(c, Math.min(1, 0.3 + r / 30), 0.6, r * 2);
  }
  /** Broken slabs of pavement heaved up around a crater. */
  slabs(c: THREE.Vector3, r: number) {
    const g = new THREE.Group(); g.position.copy(c); const n = this.n(9);
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + rnd(-0.2, 0.2), s = Math.min(4, r * rnd(0.12, 0.2)), d = r * rnd(0.55, 0.85); const m = new THREE.Mesh(PROPS.chunk.geo, PROPS.chunk.mat);
      const dx = Math.cos(a) * d, dz = Math.sin(a) * d; m.position.set(dx, THREE.MathUtils.clamp(this.ground(c.x + dx, c.z + dz) - c.y, -r, r), dz); m.scale.set(s * 1.5, s * 0.45, s * 1.2); m.rotation.set(0, -a, rnd(0.35, 0.8), 'YXZ'); m.castShadow = m.receiveShadow = true; g.add(m);
    }
    this.root.add(g);
    this.vis(10, (_k, _dt, t) => { g.position.y = c.y - (t < 0.12 ? (1 - t / 0.12) * r * 0.2 : t > 8.5 ? ((t - 8.5) / 1.5) * r * 0.3 : 0); }, () => g.removeFromParent());
  }
  explode(c: THREE.Vector3, r: number, tint?: number, air = false) {
    if (tint === undefined) {
      if (air) this.burst.emit({ p: c, v: _b.set(0, r * 0.2, 0), size: r * 3, size1: r * 3.8, life: rnd(1.6, 2.2), f0: 1, f1: 63, fadeIn: 0.02, spin: 0.1 });
      else {
        this.boom.emit({ p: c, size: r * 3.4, size1: r * 4, life: rnd(2, 2.6), f0: 1, f1: 63, fadeIn: 0.02, rot: 0, spin: 0 });
        if (r > 8) for (let i = 0; i < 2; i++) this.boom.emit({ p: _a.set(c.x + rnd(-0.6, 0.6) * r, c.y, c.z + rnd(-0.6, 0.6) * r), size: r * 2.2, size1: r * 2.8, life: rnd(1.6, 2.4), f0: 0, f1: 63, fadeIn: 0.05, rot: 0, spin: 0 });
      }
    } else {
      // recolor the simulated explosion: its emission is mostly red, so tint through a desaturating path
      const tc = new THREE.Color(tint).multiplyScalar(-1);
      if (air) this.burst.emit({ p: c, v: _b.set(0, r * 0.2, 0), size: r * 3, size1: r * 3.8, life: rnd(1.6, 2.2), f0: 1, f1: 63, fadeIn: 0.02, spin: 0.1, color: tc });
      else this.boom.emit({ p: c, size: r * 3.4, size1: r * 4, life: rnd(2, 2.6), f0: 1, f1: 63, fadeIn: 0.02, rot: 0, spin: 0, color: tc });
      _a.set(c.x, c.y + r * 0.4, c.z); this.glowPuff(_a, _b.set(0, r * 0.5, 0), r * 1.6, 0.6, tint, { size1: r * 2.6, glow: 0.6 });
    }
    const col = tint ?? 0xff8030; _a.copy(c); if (!air) _a.y += r * 0.4;
    this.sparks(_a, 24, 15 + r * 2, col, Math.max(0.08, r * 0.012), undefined, air ? undefined : c.y);
    this.light(_a, col, 3, r * 6, 0.6);
  }
  splash(c: THREE.Vector3, r: number, el: Element) {
    const E = ELEM[el];
    for (let i = 0; i < this.n(14); i++) {
      const a = rnd(0, 6.283), s = r * rnd(0.5, 1.6);
      _a.set(c.x, c.y + r * 0.1, c.z); _b.set(Math.cos(a) * s, r * rnd(1, 2.5), Math.sin(a) * s);
      this.puff(_a, _b, r * rnd(0.15, 0.3), rnd(0.6, 1.2), E.smoke, 0.7, { grav: r * 4, drag: 0.5, size1: r * 0.5 });
    }
    this.sparks(_a.set(c.x, c.y + 0.5, c.z), 16, 6 + r * 2, E.glow, Math.max(0.08, r * 0.02), undefined, c.y);
    if (el !== 'water') this.decal(c, r, 3, E.smoke, el === 'acid' ? 0.15 : 0, 6);
  }
  /** Expanding wall of dust. */
  ringWave(c: THREE.Vector3, r0: number, r1: number, dur: number, el: Element = 'dust') {
    const E = ELEM[el]; const o = c.clone(); let acc = 0; const w = Math.min(8, Math.max(1.2, r1 * 0.05));
    this.vis(dur, (k, dt) => {
      const r = r0 + (r1 - r0) * k; acc += dt * 80 * this.k * Math.min(3, 1 + r / 20);
      while (acc > 1) {
        acc--; const a = rnd(0, 6.283); _a.set(o.x + Math.cos(a) * r, 0, o.z + Math.sin(a) * r); const gy = this.ground(_a.x, _a.z); _b.set(Math.cos(a) * w * 2, w * rnd(0.5, 1.5), Math.sin(a) * w * 2);
        _a.y = gy + w * 0.5; this.puff(_a, _b, w * rnd(1.6, 2.6), rnd(0.8, 1.4), this.wet(_a.x, _a.z) ? ELEM.water.smoke : E.hot ? ELEM.dust.smoke : E.smoke, rnd(0.3, 0.5), { floor: gy - w * 0.5 });
        if (E.hot && Math.random() < 0.3) this.glowPuff(_a, _b, w * 1.5, 0.5, E.glow, { glow: 0.4 });
        if (Math.random() < 0.15 && !this.wet(_a.x, _a.z)) this.debris.emit(_a, _b.set(_b.x, w * 4, _b.z), w * 0.15, gy);
      }
    }, () => {});
  }

  // ---------- decals ----------
  private decalMesh(frag: string, u: Record<string, THREE.IUniform>, order = 2) {
    const m = new THREE.Mesh(this.plane, new THREE.ShaderMaterial({ vertexShader: DVERT, fragmentShader: frag, uniforms: u, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }));
    m.renderOrder = order; m.userData.fogged = true; this.root.add(m); return m;
  }
  decal(c: THREE.Vector3, r: number, kind: 0 | 1 | 3, color: THREE.ColorRepresentation, heat: number, life = 14) {
    if (this.wet(c.x, c.z) && c.y < (this.ctx.world.seaLevel ?? 0) + 0.5) return null;
    if (this.decals.length > 20 * this.k + 6) (this.decals[0].userData.t as Timed).t = 1e9;
    const u = { map: { value: kind === 1 ? TEX.scorch : TEX.crater }, map2: { value: kind === 1 ? TEX.scorch_e : TEX.crater_n }, noise: { value: TEX.noise }, lightC: this.shared.lightC, color: { value: new THREE.Color(color) }, heat: { value: heat }, alpha: { value: 1 }, time: { value: 0 }, kind: { value: kind } };
    const m = this.decalMesh(CFRAG, u); m.position.set(c.x, c.y + 0.08 + Math.min(r, 40) * 0.01, c.z); m.scale.set(r, 1, r); m.rotation.y = rnd(0, 6.28);
    const base = this.ground(c.x, c.z); m.geometry = this.grid(8, 8); if (c.y - base < 0.5) this.drape(m, m, base); this.decals.push(m);
    m.userData.t = this.vis(life, (k, _dt, t) => { u.time.value = t; u.heat.value = heat * (kind === 0 ? Math.max(0, 1 - t / 5) : 1 - k * 0.6); u.alpha.value = Math.min(1, t * 8, (1 - k) * 4); },
      () => { m.removeFromParent(); m.geometry.dispose(); (m.material as THREE.Material).dispose(); this.decals.splice(this.decals.indexOf(m), 1); });
    return m;
  }
  blobShadow(r: number) {
    const u = { map: { value: TEX.crater }, map2: { value: TEX.crater }, lightC: this.shared.lightC, noise: { value: TEX.noise }, color: { value: new THREE.Color() }, heat: { value: 0 }, alpha: { value: 0.5 }, time: { value: 0 }, kind: { value: 2 } };
    const m = this.decalMesh(CFRAG, u, 1); m.scale.set(r, 1, r); return m;
  }
  telegraph(shape: 'circle' | 'line' | 'cone', c: THREE.Vector3, r: number, o: { yaw?: number; width?: number; arc?: number; color?: THREE.ColorRepresentation } = {}): Telegraph {
    const sh = shape === 'circle' ? 0 : shape === 'line' ? 1 : 2; const w = o.width ?? r * 0.2;
    const u = { noise: { value: TEX.noise }, color: { value: new THREE.Color(o.color ?? 0xff5a2a) }, prog: { value: 0 }, time: { value: rnd(10) }, alpha: { value: 0 }, shape: { value: sh }, arc: { value: o.arc ?? 0.6 }, aspect: { value: r / w } };
    const m = this.decalMesh(TFRAG, u, 3); const holder = new THREE.Group(); this.root.add(holder); holder.add(m);
    // plane uv.y runs toward -Z, matching forward
    if (sh === 1) { m.scale.set(w / 2, 1, r / 2); m.position.z = -r / 2; } else m.scale.set(r, 1, r);
    const lift = 0.15 + Math.min(r, 60) * 0.012; m.userData.fogged = false;
    const seg = r > 40 ? 20 : 10; m.geometry = sh === 1 ? this.grid(2, Math.min(40, Math.ceil(r / 6))) : this.grid(seg, seg);
    const last = new THREE.Vector3(1e9, 0, 0); let lastYaw = 0;
    const move = (p: THREE.Vector3, yaw?: number) => {
      if (yaw !== undefined) holder.rotation.y = yaw; holder.position.set(p.x, p.y + lift, p.z);
      if (last.distanceToSquared(p) < 0.04 && Math.abs(lastYaw - holder.rotation.y) < 0.01) return;
      last.copy(p); lastYaw = holder.rotation.y; const base = this.ground(p.x, p.z); if (p.y - base < 0.5) this.drape(m, holder, base);
    };
    move(c, o.yaw ?? 0);
    let dying = -1;
    const t = this.vis(Infinity, (_k, dt, tt) => { u.time.value += dt; if (dying < 0) u.alpha.value = Math.min(1, tt * 6); else { dying += dt; u.alpha.value = Math.max(0, 1 - dying * 5); if (dying > 0.2) return false; } },
      () => { holder.removeFromParent(); m.geometry.dispose(); (m.material as THREE.Material).dispose(); });
    return { mesh: m, set: (p) => (u.prog.value = p), move, end: () => { if (dying < 0) dying = 0; void t; } };
  }
  /** Additive energy beam, or an opaque-ish liquid jet. */
  beam(color: THREE.ColorRepresentation, liquid = false): Beam {
    const u = { noise: { value: TEX.noise }, color: { value: new THREE.Color(color) }, time: { value: 0 }, alpha: { value: 0 }, len: { value: 10 }, lightC: this.shared.lightC };
    const g = new THREE.Group(); const mat = liquid ? new THREE.ShaderMaterial({ vertexShader: JVERT, fragmentShader: JFRAG, uniforms: u, transparent: true, depthWrite: false }) : new THREE.ShaderMaterial({ vertexShader: BVERT, fragmentShader: BFRAG, uniforms: u, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    const a = new THREE.Mesh(this.beamGeo, mat), b = new THREE.Mesh(this.beamGeo, mat); b.scale.set(1.9, 1, 1.9); a.frustumCulled = b.frustumCulled = false; a.renderOrder = b.renderOrder = 12; g.add(a, b); this.root.add(g);
    let dying = false;
    this.vis(Infinity, (_k, dt) => { u.time.value += dt; u.alpha.value += ((dying ? 0 : 1) - u.alpha.value) * Math.min(1, dt * 12); if (dying && u.alpha.value < 0.03) return false; }, () => { g.removeFromParent(); mat.dispose(); });
    return { set: (p, q, r) => { _c.subVectors(q, p); const L = _c.length(); g.position.copy(p); g.quaternion.setFromUnitVectors(UP, _c.normalize()); g.scale.set(r, L, r); u.len.value = L / Math.max(r, 0.5) * 0.5; }, end: () => { dying = true; } };
  }
  /** Jagged bolt or tether drawn as stretched sparks for one instant; call every frame for a sustained tether. */
  arc(a: THREE.Vector3, b: THREE.Vector3, color: THREE.ColorRepresentation, jag = 0.1, size = 0.15, life = 0.08) {
    const L = a.distanceTo(b); const n = 10; const prev = a.clone(), cur = V(), d = V();
    for (let i = 1; i <= n; i++) {
      cur.lerpVectors(a, b, i / n); if (i < n) cur.add(_s.set(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(L * jag));
      // a tiny velocity along the segment with a huge stretch factor draws the segment in place
      d.subVectors(cur, prev).multiplyScalar(0.01);
      this.spark.emit({ p: _e2.lerpVectors(prev, cur, 0.5), v: d, size, life, color, glow: 2.5, fadeIn: 0, stretch: 130 });
      prev.copy(cur);
    }
  }
}
const _e2 = V();
