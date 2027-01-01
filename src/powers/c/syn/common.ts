import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import type { K } from '../core/kit';
import { tex } from '../fx/assets';
import { Fx, V, rnd, type Col } from '../fx/fx';
import { COMMON, OUT, PREMUL } from '../fx/glsl';

export const flowTex = () => tex('flow.jpg', { fill: [90, 100, 50] });
export const tongueTex = () => tex('tongues.jpg', { clamp: true, fill: [0, 0, 0] });
export const wingTex = () => tex('wingfire.jpg', { clamp: true, fill: [0, 0, 0] });
export const trailTex = () => tex('trailfire.jpg', { clamp: true, fill: [0, 0, 0] });
export const wallTex = () => tex('wallfire.jpg', { clamp: true, fill: [0, 0, 0] });
export const plumeTex = () => tex('plumefire.jpg', { clamp: true, fill: [0, 0, 0] });
export const volTex = () => tex('volumes.jpg', { clamp: true, fill: [0, 0, 0] });
export const fracTex = () => tex('fracture.jpg', { fill: [40, 20, 110] });
// Start loading with the module so the first cast has its textures.
for (const f of [flowTex, tongueTex, wingTex, trailTex, wallTex, plumeTex, volTex, fracTex]) f();
export const lin = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
export const EMBER = lin(1, 0.34, 0.06), SPARK = lin(1, 0.52, 0.16), GOLD = lin(1, 0.42, 0.08);
export const up = (p: Vec3, y: number) => V(p.x, p.y + y, p.z);
export const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };
export const TAU = Math.PI * 2;

export const SYN = /* glsl */`
uniform sampler2D uFlow;
uniform vec3 uAmb; uniform vec3 uSun; uniform vec3 uSunCol;
uniform sampler2D uDepth; uniform vec4 uDepthP;
vec3 fl(vec2 uv){ return texture2D(uFlow, uv).rgb; }
// Blackbody ramp: deep red fringe, orange body, gold, then a white-hot core. The engine's grade
// compresses highlights hard, so the core needs a wide range to separate from the body.
vec3 blaze(float t){
  t = clamp(t, 0., 2.);
  vec3 c = mix(vec3(0.12,0.006,0.), vec3(0.34,0.012,0.), smoothstep(0.08,0.28,t));
  c = mix(c, vec3(0.68,0.03,0.), smoothstep(0.28,0.48,t));
  c = mix(c, vec3(1.15,0.12,0.), smoothstep(0.48,0.72,t));
  c = mix(c, vec3(1.6,0.45,0.), smoothstep(0.72,0.98,t));
  c = mix(c, vec3(3.6,1.7,0.02), smoothstep(0.98,1.25,t));
  c = mix(c, vec3(12.,7.,0.6), smoothstep(1.25,1.55,t));
  c = mix(c, vec3(24.,20.,10.), smoothstep(1.55,1.9,t));
  return c*smoothstep(0.,0.15,t)*uExposure;
}
// Premultiplied fire: translucent at the fringe, denser in the body so it holds against a bright sky.
vec4 fireOut(float t, float dens){
  float a = smoothstep(0.06,0.5,t)*dens;
  return vec4(blaze(t)*mix(0.75,1.,smoothstep(0.1,0.5,t)), a);
}
// Fluid-simulated fire (dev/powers-c/bake/bake_fire.py): 48 looping frames, three per cell.
uniform sampler2D uWing, uTrail;
float simCell(sampler2D s, vec2 g, float i, vec2 uv, float lod){
  float c = floor(i/3.), ch = i-c*3.;
  vec2 cell = vec2(mod(c,g.x), g.y-1.-floor(c/g.x));
  vec3 v = textureLod(s, (cell+uv)/g, lod).rgb;
  return (ch<0.5?v.r:ch<1.5?v.g:v.b)*2.;
}
float simFire(sampler2D s, vec2 g, float f, vec2 uv, float lod){
  uv = clamp(uv, 0.004, 0.996); f = mod(f,48.); float i = floor(f);
  return mix(simCell(s,g,i,uv,lod), simCell(s,g,mod(i+1.,48.),uv,lod), f-i);
}
float trailFire(float f, vec2 uv){ return simFire(uTrail, vec2(2.,8.), f, uv, 0.3); }
float wingFire(float f, vec2 uv){ return simFire(uWing, vec2(4.,4.), f, uv, 0.3); }
uniform sampler2D uWall, uPlume, uVol, uFrac;
// Wall of flame, tiling along x; y = 0 at the base.
float wallFire(float f, vec2 uv){ return simFire(uWall, vec2(4.), f, vec2(fract(uv.x), uv.y), 0.5); }
float plumeFire(float f, vec2 uv){ return simFire(uPlume, vec2(8.,2.), f, uv, 0.5); }
// Volumes (dev/powers-c/bake/pack_syn.py): heat, shading, opacity.
vec3 volCell(float i, vec2 uv){
  vec2 c = vec2(mod(i,16.), 7.-floor(i/16.));
  return textureLod(uVol, (c+uv)/vec2(16.,8.), 0.3).rgb;
}
vec3 vol(float q, float f, vec2 uv, bool loop){
  uv = clamp(uv, 0.01, 0.99);
  f = loop ? mod(f,32.) : clamp(f,0.,30.999);
  float i = floor(f), j = loop ? mod(i+1.,32.) : i+1.;
  return mix(volCell(q*32.+i,uv), volCell(q*32.+j,uv), f-i);
}
vec3 frac3(vec2 uv){ return texture2D(uFrac, uv).rgb; }
uniform sampler2D uTongue;
vec3 tongueCell(float i, vec2 uv){
  vec2 c = vec2(mod(i,8.), 7.-floor(i/8.));
  return textureLod(uTongue, (c+uv)/8., 0.5).rgb;
}
// R wide blaze, G tall flame, B fireball. uv.y = 0 at the base.
vec3 tongue(float f, vec2 uv){
  uv = clamp(uv, 0.01, 0.99); f = mod(f,64.); float i = floor(f);
  return mix(tongueCell(i,uv), tongueCell(mod(i+1.,64.),uv), f-i);
}
float softDepth(float viewZ, float range){
  if(uDepthP.z<=0.) return 1.;
  float d = textureLod(uDepth, gl_FragCoord.xy*uDepthP.zw, 0.).r;
  float n = uDepthP.x, f = uDepthP.y;
  return smoothstep(0., range, (n*f)/(f-d*(f-n)) - viewZ);
}
`;

interface Reg { depth: Record<string, THREE.IUniform>; bind: THREE.Object3D['onBeforeRender']; live: Set<() => void>; kept: Set<() => void> }
const regs = new WeakMap<Fx, Reg>();
function reg(fx: Fx) {
  let r = regs.get(fx);
  if (r) return r;
  const uDepth = { value: fx.shared.uNoise.value as THREE.Texture }, uDepthP = { value: new THREE.Vector4() }, vp = new THREE.Vector4();
  const live = new Set<() => void>(), kept = new Set<() => void>();
  r = {
    depth: { uDepth, uDepthP, uFlow: flowTex(), uTongue: tongueTex(), uWing: wingTex(), uTrail: trailTex(), uWall: wallTex(), uPlume: plumeTex(), uVol: volTex(), uFrac: fracTex() }, live, kept,
    bind: (rd, _s, cam) => {
      const d = (fx.ctx.render as { depthTexture?: THREE.Texture } | undefined)?.depthTexture, c = cam as THREE.PerspectiveCamera;
      rd.getCurrentViewport(vp);
      const img = d?.image as { width: number; height: number } | undefined;
      if (!d || !img || cam !== fx.ctx.camera || img.width !== vp.z || img.height !== vp.w) { uDepthP.value.z = 0; return; }
      uDepth.value = d; uDepthP.value.set(c.near, c.far, 1 / vp.z, 1 / vp.w);
    },
  };
  fx.onClear.add(() => { for (const f of [...live]) f(); queueMicrotask(() => kept.forEach((f) => f())); });
  regs.set(fx, r);
  return r;
}

export type U = Record<string, THREE.IUniform>;
export function mat(fx: Fx, vs: string, fs: string, u: U = {}, o: Partial<THREE.ShaderMaterialParameters> = {}) {
  return new THREE.ShaderMaterial({
    ...PREMUL, side: THREE.DoubleSide, forceSinglePass: true,
    vertexShader: vs, fragmentShader: COMMON + SYN + fs.replace('/*OUT*/', OUT),
    uniforms: { ...fx.shared, ...reg(fx).depth, ...u }, ...o,
  });
}
export const shared = (fx: Fx) => reg(fx).depth;
export const bindDepth = (fx: Fx) => reg(fx).bind;
export const uni = <T>(value: T) => ({ value });

export function mesh(fx: Fx, geo: THREE.BufferGeometry, m: THREE.Material, order = 6) {
  const o = new THREE.Mesh(geo, m);
  o.frustumCulled = false; o.renderOrder = order; o.onBeforeRender = reg(fx).bind;
  return o;
}

/**
 * Show `obj` and tick it until `tick` returns false. Effects tied to a kit end with it;
 * the rest play out on their own. `keep` marks effects that last as long as the kit. `done` runs once either way.
 */
export function live(fx: Fx, obj: THREE.Object3D | null, tick: (dt: number, t: number) => boolean | void, o: { k?: K; keep?: boolean; done?: () => void } = {}) {
  const r = reg(fx);
  let over = false, stop = () => {};
  const run = () => { stop = fx.run((dt, t) => {
    try { if (tick(dt, t) === false) { end(); return false; } } catch (err) { console.error('[powersC] syn', err); end(); return false; }
  }); };
  const end = () => {
    if (over) return; over = true; stop(); r.live.delete(end); r.kept.delete(run);
    if (obj) fx.root.remove(obj);
    o.done?.();
  };
  if (o.keep) r.kept.add(run); else r.live.add(end);
  if (obj) fx.root.add(obj);
  o.k?.onDispose(end);
  if (tick(0, 0) === false) { end(); return end; }
  run();
  return end;
}

// ---------- camera-facing strips ----------
const STRIP_VS = /* glsl */`
attribute vec3 aTan; attribute vec4 aCol; attribute vec4 aP; attribute vec2 aQ;
varying vec4 vCol; varying vec4 vP; varying vec2 vQ; varying float vZ; flat varying vec2 vK;
void main(){
  vec3 toCam = cameraPosition-position; float dist = length(toCam); toCam/=max(dist,1e-4);
  vec3 side = cross(aTan,toCam); float l = length(side);
  side = l>1e-3 ? side/l : vec3(1.,0.,0.);
  // Keep thin filaments at least a pixel or so wide.
  float w = max(aP.z, dist*0.0016);
  vCol = aCol; vCol.a *= mix(1., aP.z/w, 0.7);
  vP = vec4(aP.x, aP.y, aP.w, 0.); vQ = aQ; vK = vec2(aP.y, aQ.y);
  vec4 mv = viewMatrix*vec4(position + side*aP.x*w, 1.);
  vZ = -mv.z;
  gl_Position = projectionMatrix*mv;
}`;
const STRIP_FS = /* glsl */`
varying vec4 vCol; varying vec4 vP; varying vec2 vQ; varying float vZ; flat varying vec2 vK;
void main(){
  float x = abs(vP.x), s = vP.y, mode = vP.z, u = vQ.x, seed = vK.y;
  float edge = smoothstep(1.,0.6,x);
  vec4 o;
  if(mode<0.5){ // streaming fire; u runs 0 (head) .. 1 (tail), s is the number of chained lengths
    vec2 w = fl(vec2(u*1.5 - uTime*1.2 + seed, vP.x*0.2+seed)).rg-0.37;
    float y = vP.x*0.5+0.5+w.y*0.1*u, T;
    s = vK.x;
    if(s<1.5){
      if(fract(seed*3.7)>0.5) y = 1.-y;
      T = trailFire(seed*17.+uTime*24., vec2(0.06+u*0.8+w.x*0.02, y));
    } else {
      float q = u*s, id = floor(q), f = q-id; T = 0.;
      for(int j=0;j<2;j++){
        float i = id-float(j); if(i<0.) continue;
        float hs = fract(sin(i*12.9898+seed)*43758.5), l = (f+float(j))*0.5;
        float yy = hs>0.5 ? 1.-y : y;
        T += trailFire(hs*48.+uTime*24., vec2(0.12+l*0.5, yy))*sin(l*3.14159)*0.8;
      }
      if(q<1.) T += trailFire(seed*17.+uTime*24., vec2(0.08+q*0.4, y))*(1.-q);
    }
    T *= vCol.a*(1.15-0.6*u)*smoothstep(0.,0.1,u)*smoothstep(1.,0.75,u);
    o = fireOut(T*edge, 0.6)*smoothstep(1.5,6.,vZ);
    o.rgb *= vCol.rgb;
  } else if(mode<1.5){ // lightning
    float core = exp(-x*x*120.);
    float mid = exp(-x*x*22.);
    float halo = exp(-x*5.)*edge;
    vec3 c = vCol.rgb*(halo*0.45+mid*1.3) + mix(vCol.rgb,vec3(1.),0.7)*core*8.;
    o = vec4(punch(c)*vCol.a*uExposure, 0.);
  } else if(mode<2.5){ // kinetic current: fine braided filaments in a soft haze
    vec2 uv = vec2(vP.x*0.12+seed, s*0.035 - uTime*0.6);
    vec3 a = fl(uv); vec3 b = fl(uv*vec2(1.7,1.3)+vec2(0.37, -uTime*0.3));
    float body = exp(-x*x*4.)*edge;
    float wob = (a.g-0.4)*1.2;
    float l1 = exp(-abs(vP.x-wob-0.25*sin(s*0.9+seed))*22.), l2 = exp(-abs(vP.x+wob*0.7+0.3*sin(s*0.6-seed*2.))*30.);
    float gate = smoothstep(0.25,0.6,b.g+a.r*0.4);
    float f = (l1+l2*0.7)*gate*edge + smoothstep(0.45,1.,a.b+b.b*0.5)*body*0.6;
    float g = body*(0.15+0.5*a.r)*0.5;
    o = vec4(punch(vCol.rgb*(f*1.6+g) + vec3(f*f*0.4))*vCol.a*uExposure, (f*0.12+g*0.3)*min(vCol.a,1.));
    o *= smoothstep(2.,7.,vZ);
  } else if(mode<3.5){ // smoke or vapour ribbon
    vec2 uv = vec2(vP.x*0.2+seed, s*0.08 - uTime*0.25);
    vec3 a = fl(uv); vec3 b = fl(uv*2.1+a.g*0.1);
    float d = (1.-x*x)*(a.g*0.9+b.g*0.5+a.r*0.4);
    float al = smoothstep(0.25+u*0.4, 0.95, d)*vCol.a*edge;
    vec3 c = vCol.rgb*(uAmb*0.85+uSunCol*(0.35+0.6*b.g)*(0.8-vP.x*0.2));
    o = vec4(c*al, al);
  } else { // soft glow line
    float g = exp(-x*x*5.)*edge;
    o = vec4(vCol.rgb*g*vCol.a*uExposure, 0.);
  }
  o *= smoothstep(0.5, 3., vZ)*softDepth(vZ, 0.6);
  gl_FragColor = o;
  /*OUT*/
}`;
export const S = { fire: 0, bolt: 1, kinetic: 2, smoke: 3, glow: 4 } as const;
type Fn = number | ((u: number) => number);

/** Immediate-mode strips for one effect. */
export class Strips {
  mesh: THREE.Mesh;
  private geo = new THREE.BufferGeometry();
  private pos: Float32Array; private tan: Float32Array; private col: Float32Array; private p: Float32Array; private q: Float32Array;
  private idx: Uint32Array; private n = 0; private ni = 0;
  constructor(fx: Fx, private cap = 4000, order = 7) {
    const mk = (name: string, s: number) => { const a = new THREE.BufferAttribute(new Float32Array(cap * s), s); a.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(name, a); return a.array as Float32Array; };
    this.pos = mk('position', 3); this.tan = mk('aTan', 3); this.col = mk('aCol', 4); this.p = mk('aP', 4); this.q = mk('aQ', 2);
    this.idx = new Uint32Array(cap * 3);
    const ia = new THREE.BufferAttribute(this.idx, 1); ia.setUsage(THREE.DynamicDrawUsage); this.geo.setIndex(ia);
    this.geo.setDrawRange(0, 0);
    this.mesh = mesh(fx, this.geo, mat(fx, STRIP_VS, STRIP_FS), order);
  }
  begin() { this.n = this.ni = 0; }
  /** `along` offsets the texture so it stays fixed in the world on moving trails. Fire ignores it. */
  add(pts: Vec3[], w: Fn, col: Col, a: Fn, mode: number, seed = 0, along = 0, count = pts.length) {
    if (count < 2 || this.n + count * 2 > this.cap) return;
    const fire = mode === S.fire;
    if (fire) {
      // Chain lengths of the baked stream so long trails keep their proportions.
      let len = 0; for (let i = 1; i < count; i++) len += pts[i].distanceTo(pts[i - 1]);
      const mid = typeof w === 'number' ? w : w(0.5);
      along = Math.min(5, Math.max(1, Math.round(len / Math.max(0.1, mid * 5))));
    }
    for (let i = 0; i < count; i++) {
      const u = i / (count - 1), c = pts[i], p0 = pts[Math.max(0, i - 1)], p1 = pts[Math.min(count - 1, i + 1)];
      let tx = p1.x - p0.x, ty = p1.y - p0.y, tz = p1.z - p0.z; const l = Math.hypot(tx, ty, tz) || 1; tx /= l; ty /= l; tz /= l;
      if (i && !fire) along += c.distanceTo(p0);
      const ww = typeof w === 'number' ? w : w(u), aa = typeof a === 'number' ? a : a(u);
      for (let s = 0; s < 2; s++) {
        const v = this.n + s;
        this.pos[v * 3] = c.x; this.pos[v * 3 + 1] = c.y; this.pos[v * 3 + 2] = c.z;
        this.tan[v * 3] = tx; this.tan[v * 3 + 1] = ty; this.tan[v * 3 + 2] = tz;
        this.col[v * 4] = col.r; this.col[v * 4 + 1] = col.g; this.col[v * 4 + 2] = col.b; this.col[v * 4 + 3] = aa;
        this.p[v * 4] = s ? 1 : -1; this.p[v * 4 + 1] = along; this.p[v * 4 + 2] = ww; this.p[v * 4 + 3] = mode;
        this.q[v * 2] = u; this.q[v * 2 + 1] = seed;
      }
      if (i) { const b = this.n - 2, I = this.idx; I[this.ni++] = b; I[this.ni++] = b + 1; I[this.ni++] = b + 3; I[this.ni++] = b; I[this.ni++] = b + 3; I[this.ni++] = b + 2; }
      this.n += 2;
    }
  }
  end() {
    this.geo.setDrawRange(0, this.ni); this.mesh.visible = this.ni > 0;
    if (!this.ni) return;
    for (const k in this.geo.attributes) { const a = this.geo.attributes[k] as THREE.BufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
    const ia = this.geo.index!; ia.clearUpdateRanges(); ia.addUpdateRange(0, this.ni); ia.needsUpdate = true;
  }
  dispose() { this.geo.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** History of a moving point, newest first. */
export class Wake {
  pts: Vec3[] = []; age: number[] = []; seed = rnd(0, 10); dist = 0;
  constructor(public life: number, public max = 40) {}
  push(p: Vec3, dt: number) {
    for (let i = 0; i < this.age.length; i++) this.age[i] += dt;
    while (this.age.length && (this.age[this.age.length - 1] > this.life || this.age.length >= this.max)) { this.age.pop(); this.pts.pop(); }
    if (this.pts.length) this.dist += p.distanceTo(this.pts[0]);
    this.pts.unshift(p.clone()); this.age.unshift(0);
  }
  fade(dt: number) { for (let i = 0; i < this.age.length; i++) this.age[i] += dt; while (this.age.length && this.age[this.age.length - 1] > this.life) { this.age.pop(); this.pts.pop(); } return this.pts.length > 1; }
  draw(s: Strips, w: number, col: Col, a: number, mode: number, grow = 0) {
    const n = this.pts.length - 1; if (n < 1) return;
    const k = (u: number) => 1 - this.age[Math.round(u * n)] / this.life;
    if (mode === S.fire) { s.add(this.pts, (u) => w * 1.8 * (1 + grow * u), col, a, mode, this.seed, -this.dist); return; }
    s.add(this.pts, (u) => w * (grow ? 1 + grow * (1 - k(u)) : 0.25 + 0.75 * k(u)) * Math.min(1, 0.5 + u * 8), col, (u) => a * Math.pow(Math.max(0, k(u)), 0.8), mode, this.seed, -this.dist);
  }
}

/** Standalone trail that follows `src` until `stop` is called, then fades. */
export function wake(fx: Fx, src: () => Vec3 | null, o: { w: number; life: number; col?: Col; a?: number; mode?: number; grow?: number; max?: number }) {
  const s = new Strips(fx, 120), w = new Wake(o.life, 50), col = o.col ?? new THREE.Color(1, 1, 1);
  let on = true;
  live(fx, s.mesh, (dt, t) => {
    const p = on && t < (o.max ?? 12) ? src() : null;
    if (p) { if (dt > 0 || !w.pts.length) w.push(p, dt); } else { on = false; if (!w.fade(dt)) return false; }
    s.begin(); w.draw(s, o.w, col, o.a ?? 1, o.mode ?? S.fire, o.grow); s.end();
  }, { done: () => s.dispose() });
  return () => { on = false; };
}

/** Grid geometry helper: fn(u, v) fills position. */
export function grid(nu: number, nv: number, fn: (u: number, v: number, out: Vec3) => void) {
  const pos: number[] = [], uv: number[] = [], idx: number[] = [], p = V();
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    fn(i / nu, j / nv, p); pos.push(p.x, p.y, p.z); uv.push(i / nu, j / nv);
    if (i < nu && j < nv) { const a = j * (nu + 1) + i, b = a + nu + 1; idx.push(a, a + 1, b + 1, a, b + 1, b); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
