import * as THREE from 'three';
import type { GameContext } from '@/contracts';

/**
 * Shared toolkit for the synergy effects of packs D and E. Everything is authored in display
 * space (1.0 is about paper white) and rescaled by the engine exposure on output.
 */

export type V3 = THREE.Vector3;
export type C = THREE.Color;
export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const rgb = (hex: number, k = 1) => new THREE.Color(hex).multiplyScalar(k);
export const TAU = Math.PI * 2;
export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
export const sat = (x: number) => (x < 0 ? 0 : x > 1 ? 1 : x);
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const out3 = (t: number) => 1 - (1 - sat(t)) ** 3;
export const in3 = (t: number) => sat(t) ** 3;
export const sstep = (a: number, b: number, x: number) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const dir3 = (o = v3()) => { const y = rnd(-1, 1), a = rnd(0, TAU), r = Math.sqrt(1 - y * y); return o.set(Math.cos(a) * r, y, Math.sin(a) * r); };
export const ring = (c: V3, r: number, a: number, y = 0) => v3(c.x + Math.cos(a) * r, c.y + y, c.z + Math.sin(a) * r);
export const up = (c: V3, y: number) => v3(c.x, c.y + y, c.z);
export const flatDir = (a: V3, b: V3) => { const d = v3(b.x - a.x, 0, b.z - a.z); return d.lengthSq() < 1e-8 ? d.set(0, 0, -1) : d.normalize(); };
export function basis(d: V3): [V3, V3] {
  const x = (Math.abs(d.y) > 0.95 ? v3(1, 0, 0) : v3(0, 1, 0)).cross(d).normalize();
  return [x, v3().crossVectors(d, x)];
}
export const BLACK = new THREE.Color(0, 0, 0);

export const PREMUL = {
  transparent: true, depthWrite: false, blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
} as const;

// ---------- textures ----------
let texs: ReturnType<typeof loadTex> | null = null;
function loadTex() {
  const base = (import.meta.env?.BASE_URL ?? './') + 'powers/';
  const L = typeof document === 'undefined' ? null : new THREE.TextureLoader();
  const load = (f: string, repeat = false, srgb = false) => {
    const t = L ? L.load(base + f) : new THREE.Texture();
    t.flipY = false;
    if (repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
    if (srgb) t.colorSpace = THREE.SRGBColorSpace;
    return t;
  };
  return {
    atlas: load('d/synfx/atlas.jpg'), flame: load('d/synfx/flame.jpg'), noise: load('d/synfx/noise.jpg', true),
    ice: load('d/synfx/ice.jpg', true), masks: load('d/synfx/masks.jpg'),
    lava: load('d/lava_emit.jpg', true), flow: load('e/flow.jpg', true),
    rock: load('d/rock_albedo.jpg', true, true), rockN: load('d/rock_normal.jpg', true),
    asphalt: load('d/asphalt_albedo.jpg', true, true), dirt: load('d/dirt_albedo.jpg', true, true),
  };
}
export const textures = () => (texs ??= loadTex());

export const GLSL = /* glsl */ `
uniform sampler2D tNoise, tFlow, tMasks, tIce, tLava, tRock, tRockN, tDepth;
uniform float uTime, uGain; uniform vec3 uSun, uSunCol, uAmb; uniform vec4 uSoft; // 1/w, 1/h, near, far
#define TAU 6.2831853
#define PI 3.1415927
float sat(float x){ return clamp(x, 0., 1.); }
mat2 rot(float a){ float c = cos(a), s = sin(a); return mat2(c, s, -s, c); }
vec3 nz(vec2 p){ return texture2D(tNoise, p).rgb; }
vec3 nzl(vec2 p){ return textureLod(tNoise, p, 0.).rgb; }
float flw(vec2 p){ return texture2D(tFlow, p).r; }
float sq(float x){ return x * x; }
// Blackbody-like ramp: deep red, orange, yellow, white.
vec3 heatRamp(float h){
  h = max(h, 0.);
  vec3 c = mix(vec3(0.6, 0.02, 0.0), vec3(1.0, 0.16, 0.008), smoothstep(0.0, 0.5, h));
  c = mix(c, vec3(1.0, 0.42, 0.05), smoothstep(0.5, 1.1, h));
  c = mix(c, vec3(1.0, 0.75, 0.4), smoothstep(1.1, 2.0, h));
  return c * h * (0.5 + h * 0.8) * 1.3;
}
// Same shape for coloured energy. Keeps its hue until well past white.
vec3 tintRamp(float h, vec3 t){
  h = max(h, 0.);
  vec3 deep = t * t * t * 1.4;
  vec3 c = mix(deep, t, smoothstep(0.2, 1.0, h));
  c = mix(c, vec3(1.), smoothstep(1.5, 3.0, h) * 0.6);
  return c * h * h * 1.1;
}
`;
const SOFT = /* glsl */ `
float sceneZ(){ float d = texture2D(tDepth, gl_FragCoord.xy * uSoft.xy).r; float n = uSoft.z, f = uSoft.w; return n * f / (f - d * (f - n)); }
float softZ(float range){ if (uSoft.w <= 0.) return 1.; return sat((sceneZ() - 1. / gl_FragCoord.w) / range); }
`;

// ---------- particles ----------
export const K_ = { blast: 0, dust: 1, fire: 2, wisp: 3, flame: 4, spark: 5, glow: 6, chip: 7, ember: 8, cinder: 9 } as const;
export type Kind = keyof typeof K_;
export interface Emit {
  k: Kind; p: V3; v?: V3; life?: number; s?: number; s1?: number;
  /** albedo for smoke, tint for light */ c?: C;
  /** emission tint; for blast/fire/flame omit for natural fire */ g?: C; heat?: number;
  a?: number; drag?: number; grav?: number; stretch?: number; spin?: number; delay?: number; turb?: number;
  /** orbit around (x, z) at w rad/s, radius growing by `grow` m/s */ orbit?: { x: number; z: number; w: number; grow?: number };
  /** first and last frame fraction */ f0?: number; f1?: number;
}

const PVS = /* glsl */ `
attribute vec4 a0, a1, a2, a3, a4, a5, a6, a7;
uniform float uTime; uniform vec3 uSun;
varying vec2 vUv; varying vec4 vCol; varying vec4 vG; varying vec4 vI; varying vec3 vL; varying vec2 vQ; varying float vS; varying vec2 vF;
void main(){
  float t = uTime - a0.w, life = a1.w, u = t / life;
  if (u < 0. || u >= 1.) { gl_Position = vec4(2., 2., 2., 1.); return; }
  float k = max(a4.w, 0.001), e = exp(-k * t), f = (1. - e) / k;
  vec3 g = vec3(0., -a5.x, 0.);
  vec3 p = a0.xyz + a1.xyz * f + g / k * (t - f);
  vec3 vel = a1.xyz * e + g * f;
  float seed = a5.w, kind = a2.z;
  if (a5.z > 0.) p += a5.z * t * vec3(sin(t * 2.3 + seed * 40.), sin(t * 1.9 + seed * 70.) * 0.6, cos(t * 2.1 + seed * 20.));
  if (a6.z != 0.) {
    vec2 d = p.xz - a6.xy; float r = length(d);
    d *= max(r + a6.w * t, 0.) / max(r, 1e-3);
    float an = a6.z * t, cs = cos(an), sn = sin(an);
    mat2 R = mat2(cs, sn, -sn, cs); d = R * d; p.xz = a6.xy + d;
    vel.xz = R * vel.xz + vec2(-d.y, d.x) * a6.z;
  }
  float ease = 1. - (1. - u) * (1. - u);
  float s = mix(a2.x, a2.y, ease);
  vec4 mv = viewMatrix * vec4(p, 1.);
  vec2 q = position.xy, off;
  vec3 L = mat3(viewMatrix) * uSun;
  float asp = kind == 4. ? 0.5 : kind == 9. ? 0.8 : 1.;
  if (a5.y > 0.) {
    vec3 vv = mat3(viewMatrix) * vel; float sp = length(vv.xy);
    vec2 ax = sp > 1e-3 ? vv.xy / sp : vec2(0., 1.); vec2 sd = vec2(ax.y, -ax.x);
    off = sd * q.x * s * asp + ax * q.y * (s + min(sp * a5.y, s * 30. + 1.));
    L.xy = vec2(dot(L.xy, sd), dot(L.xy, ax));
  } else {
    float r = a7.x + a7.y * t, cs = cos(r), sn = sin(r); mat2 R = mat2(cs, sn, -sn, cs);
    off = R * (q * vec2(s * asp, s)); L.xy = transpose(R) * L.xy;
  }
  mv.xy += off;
  vQ = off / max(s, 1e-3);
  vUv = vec2(q.x * 0.5 + 0.5, 0.5 - q.y * 0.5);
  if (seed > 0.5 && (kind < 4.5 || kind == 9.)) { vUv.x = 1. - vUv.x; L.x = -L.x; }
  vL = L;
  float fin = kind < 1.5 || kind == 5. ? 0.03 : 0.12;
  float fade = smoothstep(0., fin, u) * (1. - smoothstep(kind < 1.5 ? 0.7 : 0.5, 1., u));
  float nf = min(s, 8.);
  fade *= smoothstep(0.4 + nf * 0.3, 1.2 + nf * 1.2, -mv.z);
  vCol = vec4(a3.rgb, a3.w * fade); vG = vec4(a4.rgb, a2.w);
  vI = vec4(u, kind, seed, t); vF = a7.zw; vS = clamp(s * 0.6, 0.15, 5.);
  gl_Position = projectionMatrix * mv;
}`;
const PFS = GLSL + SOFT + /* glsl */ `
uniform sampler2D tAtlas, tFlame;
varying vec2 vUv; varying vec4 vCol; varying vec4 vG; varying vec4 vI; varying vec3 vL; varying vec2 vQ; varying float vS; varying vec2 vF;
vec3 cellA(float i){ vec2 c = vec2(mod(i, 8.), floor(i / 8.)); return texture2D(tAtlas, (c + clamp(vUv, 0.01, 0.99)) / 8.).rgb; }
vec3 clipA(float clip, float f, bool loop){
  float i = floor(f), j = loop ? mod(i + 1., 16.) : min(i + 1., 15.);
  return mix(cellA(clip * 16. + i), cellA(clip * 16. + j), f - i);
}
float cellF(float i){ vec2 c = vec2(mod(i, 8.), floor(i / 8.)); return texture2D(tFlame, (c + clamp(vUv, 0.01, 0.99)) / vec2(8., 4.)).r; }
vec3 emit(float h){ return vG.r + vG.g + vG.b > 0. ? tintRamp(h, vG.rgb) : heatRamp(h); }
vec3 lit(float shade){
  vec3 n = normalize(vec3(vQ * 0.8, 0.7));
  float d = sat(dot(n, vL) * 0.5 + 0.5);
  float back = pow(max(-vL.z, 0.), 3.) * (1. - shade) * 0.5;
  return uAmb * (0.5 + 0.5 * (vQ.y * 0.5 + 0.5)) * (0.4 + shade * 0.7) + uSunCol * (d * d * (0.1 + shade * shade * 1.6) + back * 0.5);
}
void main(){
  float u = vI.x, kind = floor(vI.y + 0.5), seed = vI.z, t = vI.w;
  vec2 q = vUv * 2. - 1.; float r2 = dot(q, q);
  vec4 o = vec4(0.);
  float a = vCol.a;
  if (kind < 1.5) {
    vec3 s = clipA(kind, mix(vF.x, vF.y, pow(u, 0.8)) * 15., false);
    float d = s.g * softZ(vS) * a; if (d < 0.003) discard;
    if (kind < 0.5) {
      bool tinted = vG.r + vG.g + vG.b > 0.;
      float h = pow(s.r, tinted ? 1.8 : 1.4) * vG.w * (tinted ? 0.85 : 0.95);
      vec3 sm = vCol.rgb * lit(s.b * 1.4) + emit(0.45) * s.r * 0.5 * vG.w;
      o = vec4((sm * (1. - sat(h)) + emit(h * 1.2)) * d, d);
    } else {
      vec3 c = vCol.rgb * lit(s.b) + vG.rgb * vG.w * 0.35 * sq(1. - u) * (1. - s.b) * s.g;
      o = vec4(c * d, d);
    }
  } else if (kind < 2.5 || kind == 4.) {
    float h;
    if (kind == 4.) { float f = mod(seed * 32. + t * 22., 32.); float i = floor(f); h = mix(cellF(i), cellF(mod(i + 1., 32.)), f - i); }
    else h = clipA(2., mod(seed * 16. + t * 14., 16.), true).r;
    h = max(h - 0.15 - u * 0.5, 0.) * 1.3 * softZ(vS);
    h = h * (0.55 + h * 0.6);
    if (h < 0.003) discard;
    float occ = smoothstep(0.02, 0.5, h) * 0.55;
    o = vec4(emit(h * vG.w) * a, occ * a);
  } else if (kind < 3.5) {
    vec3 s = clipA(3., mod(seed * 16. + t * 8., 16.), true);
    float d = s.g * softZ(vS) * a; if (d < 0.003) discard;
    vec3 c = vCol.rgb * lit(s.b) + vG.rgb * vG.w * 0.3 * sq(1. - u) * s.b;
    o = vec4(c * d, d);
  } else if (kind == 5.) {
    float g = exp(-q.x * q.x * 7.) * smoothstep(1., -0.6, q.y) * smoothstep(-1., -0.75, q.y);
    float k = g * (1. - u * u) * a;
    o = vec4(mix(vCol.rgb * 0.6, vCol.rgb + 0.6, g * g) * k * 3. * vG.w, k * 0.25);
  } else if (kind == 6.) {
    float g = (exp(-r2 * 14.) + exp(-r2 * 4.) * 0.15) * max(1. - r2, 0.) * (1. - u) * (1. - u) * a * softZ(vS);
    o = vec4(vCol.rgb * g * vG.w, 0.);
  } else if (kind == 7.) {
    float n = nz(vUv * 0.3 + seed * 5.).r;
    float d = smoothstep(0.5, 0.4, sqrt(r2) * 0.7 + (n - 0.5) * 0.7) * (1. - smoothstep(0.7, 1., r2)) * a;
    if (d < 0.01) discard;
    o = vec4((vCol.rgb * (uAmb + uSunCol * (0.5 + 0.5 * vQ.y)) + vG.rgb * vG.w * (1. - u)) * d, d);
  } else if (kind == 9.) { // black flame: soot in the shape of fire, with embers burning in its heart
    float f = mod(seed * 32. + t * 20., 32.), i = floor(f);
    float h = mix(cellF(i), cellF(mod(i + 1., 32.)), f - i);
    float n = flw(vec2(vUv.y * 0.8 + t * 0.8 + seed * 7., vUv.x * 0.6 + seed * 3.));
    float e = h * (0.7 + n * 0.6) - 0.04 - u * 0.3;
    float m = smoothstep(0., 0.3, e) * softZ(vS) * a;
    if (m < 0.003) discard;
    float low = smoothstep(0.45, 1., vUv.y);
    float hot = (smoothstep(0.7, 1.25, e * 0.6 + n * 0.6) * (0.15 + low) + (1. - smoothstep(0.1, 0.35, e)) * smoothstep(0.55, 0.85, n) * 0.9) * vG.w * (1.2 - u * 0.7);
    vec3 c = vCol.rgb * lit(0.3 + n * 0.6);
    o = vec4((c + heatRamp(hot) * smoothstep(0.05, 0.3, hot)) * m, m * 0.92);
  } else {
    float fl = 0.6 + 0.4 * sin(t * 17. + seed * 90.);
    float g = exp(-r2 * 10.) * max(1. - r2, 0.) * a * fl;
    o = vec4(vCol.rgb * g * 4. * vG.w, 0.);
  }
  gl_FragColor = vec4(o.rgb * uGain, o.a);
}`;

class Sprites {
  mesh: THREE.Mesh;
  private b: Float32Array[] = []; private at: THREE.InstancedBufferAttribute[] = [];
  private head = 0; private lo = Infinity; private hi = -1; private wrap = false; private last = 0;
  constructor(private cap: number, mat: THREE.Material, order: number) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    for (let i = 0; i < 8; i++) {
      const b = new Float32Array(cap * 4);
      if (i === 0) for (let j = 0; j < cap; j++) b[j * 4 + 3] = -1e6;
      if (i === 1) for (let j = 0; j < cap; j++) b[j * 4 + 3] = 1;
      const a = new THREE.InstancedBufferAttribute(b, 4).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('a' + i, a); this.b.push(b); this.at.push(a);
    }
    g.instanceCount = cap;
    this.mesh = new THREE.Mesh(g, mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = order; this.mesh.visible = false;
  }
  emit(now: number, e: Emit) {
    const i = this.head; if (++this.head >= this.cap) { this.head = 0; this.wrap = true; }
    if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i;
    const j = i * 4, kind = K_[e.k], life = e.life ?? 1, birth = now + (e.delay ?? 0), s = e.s ?? 1;
    const c = e.c ?? GREY, g = e.g ?? BLACK, v = e.v, o = e.orbit;
    const set = (n: number, x: number, y: number, z: number, w: number) => { const b = this.b[n]; b[j] = x; b[j + 1] = y; b[j + 2] = z; b[j + 3] = w; };
    set(0, e.p.x, e.p.y, e.p.z, birth);
    set(1, v?.x ?? 0, v?.y ?? 0, v?.z ?? 0, life);
    set(2, s, e.s1 ?? s, kind, e.heat ?? 1);
    set(3, c.r, c.g, c.b, e.a ?? 1);
    set(4, g.r, g.g, g.b, e.drag ?? 0);
    set(5, e.grav ?? 0, e.stretch ?? 0, e.turb ?? 0, Math.random());
    set(6, o?.x ?? 0, o?.z ?? 0, o?.w ?? 0, o?.grow ?? 0);
    set(7, kind === 4 || kind === 9 ? rnd(-0.15, 0.15) : kind === 0 ? rnd(-0.6, 0.6) : rnd(0, TAU), e.spin ?? 0, e.f0 ?? 0, e.f1 ?? 1);
    this.last = Math.max(this.last, birth + life);
  }
  flush(now: number) {
    if (this.hi >= 0) {
      for (const a of this.at) {
        if (this.wrap || a.updateRanges.length > 12) { a.clearUpdateRanges(); a.addUpdateRange(0, this.cap * 4); }
        else a.addUpdateRange(this.lo * 4, (this.hi - this.lo + 1) * 4);
        a.needsUpdate = true;
      }
      this.lo = Infinity; this.hi = -1; this.wrap = false;
    }
    this.mesh.visible = now < this.last;
  }
  clear() { for (let j = 0; j < this.cap; j++) this.b[0][j * 4 + 3] = -1e6; this.wrap = true; this.hi = 0; this.last = 0; }
}
const GREY = new THREE.Color(0.3, 0.3, 0.3);

// ---------- ribbons ----------
const RS = { bolt: 0, energy: 1, ink: 2, slash: 3, cut: 4, fire: 5, glow: 6} as const;
export interface Strip {
  k: keyof typeof RS; c: C; c2?: C; w: number | ((u: number) => number); a?: number | ((u: number) => number);
  seed?: number; scroll?: number; scale?: number; sides?: V3[];
}
const RVS = /* glsl */ `
attribute vec3 aTan; attribute vec4 aC; attribute vec4 aC2; attribute vec4 aI; attribute float aW;
varying vec4 vC; varying vec4 vC2; varying vec4 vI; varying float vX;
void main(){
  vec3 toC = cameraPosition - position; float L = length(toC);
  vec3 side = aC2.w > 0.5 ? aTan : cross(aTan, toC / L);
  float l = length(side); side = l > 1e-4 ? side / l : vec3(1., 0., 0.);
  // keep thin bolts at least a pixel or so wide, trading width for opacity
  float w = aW, minW = L * 0.004, comp = 1.;
  if (aI.x < 0.5 && w < minW) { comp = max(w / minW, 0.25); w = minW; }
  vec3 p = position + side * aI.z * w;
  vC = vec4(aC.rgb, aC.a * comp * smoothstep(1.5, 7., L)); vC2 = aC2; vI = aI; vX = aI.w;
  gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.);
}`;
const RFS = GLSL + /* glsl */ `
varying vec4 vC; varying vec4 vC2; varying vec4 vI; varying float vX;
void main(){
  float st = floor(vI.x + 0.5), seed = vI.y, y = vI.z, d = abs(y), u = fract(vC2.w) * 1.002;
  float a = vC.a, edge = 1. - smoothstep(0.65, 1., d);
  float sc = floor(seed) / 4. - 8.; seed = fract(seed) * 10.;
  vec4 o;
  if (st < 0.5) { // lightning: hairline core inside a saturated sheath
    float core = exp(-d * d * 110.), mid = exp(-d * d * 16.), halo = exp(-d * d * 4.) * edge;
    o = vec4((mix(vC.rgb, vec3(1.), 0.8) * core * 3.5 + vC.rgb * mid * 1.4 + vC.rgb * vC.rgb * halo * 0.5) * a, sat(mid * 0.6 + halo * 0.15) * sat(a));
  } else if (st < 1.5) { // fibrous energy
    float t = uTime * sc;
    float f1 = flw(vec2(vX * 0.05 - t + seed, y * 0.2 + seed)), f2 = flw(vec2(vX * 0.11 - t * 1.7, y * 0.45 + f1 * 0.2 + seed));
    float yy = abs(y + (f1 - 0.5) * 0.3);
    float h = exp(-yy * yy * 5.) * smoothstep(0.35, 0.9, f1 * 0.55 + f2 * 0.6) * 1.4 + exp(-yy * yy * 60.) * (0.5 + f2 * 0.8);
    h *= edge;
    o = vec4(tintRamp(h * 1.25, vC.rgb) * a, sat(h) * 0.45 * sat(a));
  } else if (st < 2.5) { // ink smoke with a lit rim
    float t = uTime * sc;
    float w1 = nz(vec2(vX * 0.06 - t * 0.4 + seed, y * 0.15 + seed)).r;
    float f1 = flw(vec2(vX * 0.06 - t * 0.5 + seed, y * 0.3 + w1 * 0.3)), f2 = nz(vec2(vX * 0.15 - t * 0.8, y * 0.4 + f1 * 0.2)).g;
    float fib = f1 * 0.6 + f2 * 0.4;
    float yy = abs(y + (w1 - 0.5) * 0.7);
    float body = exp(-yy * yy * 2.6) * 1.35 - (1. - fib) * 1.25;
    float m = smoothstep(0., 0.45, body) * edge;
    float rim = smoothstep(0., 0.15, body) * (1. - smoothstep(0.15, 0.6, body)) * edge;
    vec3 c = vC.rgb * (uAmb + uSunCol * (0.2 + f2 * 0.8)) + uAmb * rim * 0.12 + vC2.rgb * rim * (0.3 + f2);
    o = vec4(c * m, m * 0.95) * sat(a);
  } else if (st < 4.5) { // swept crescent, outer edge at y = 1
    float e = y * 0.5 + 0.5;
    float f1 = flw(vec2(vX * 0.08 + seed, e * 0.6 + seed)), f2 = flw(vec2(vX * 0.2 + seed * 2., e * 1.3));
    float prof = smoothstep(0., 0.85, e) * (1. - smoothstep(0.82, 1., e));
    float body = max(prof * (f1 + f2 * 0.8 - 0.45) * 1.6, 0.) * smoothstep(0., 0.7, u);
    float lip = exp(-sq((e - 0.84) * 12.)) * smoothstep(0.2, 0.9, u) * (0.5 + f2);
    if (st < 3.5) o = vec4(tintRamp(body * 1.1 + lip * 0.9, vC.rgb) * a, sat(body) * 0.3 * sat(a));
    else { float m = smoothstep(0.05, 0.6, body); o = vec4(vC.rgb * (uAmb + uSunCol * 0.3) * m + tintRamp(lip * 1.3 + body * 0.25, vC2.rgb), m * 0.95) * sat(a); }
  } else if (st < 5.5) { // streaming flame
    float t = uTime * sc;
    float w1 = nz(vec2(vX * 0.08 - t + seed, y * 0.2)).r;
    float f1 = flw(vec2(vX * 0.1 - t * 1.3 + seed, y * 0.35 + w1 * 0.4)), f2 = nz(vec2(vX * 0.25 - t * 2., y * 0.5 + seed)).g;
    float yy = abs(y + (w1 - 0.5) * 0.8);
    float h = max(exp(-yy * yy * 3.) * 1.5 - (1. - (f1 * 0.6 + f2 * 0.4)) * 1.6, 0.) * edge;
    vec3 c = vC.r + vC.g + vC.b > 0. ? tintRamp(h * 1.3, vC.rgb) : heatRamp(h * 1.25);
    o = vec4(c * a, smoothstep(0., 0.4, h) * 0.6 * sat(a));
  } else {
    float g = exp(-d * d * 5.) * edge;
    o = vec4(vC.rgb * g * a, 0.);
  }
  gl_FragColor = vec4(o.rgb * uGain, o.a);
}`;

class Strips {
  mesh: THREE.Mesh; private g = new THREE.BufferGeometry();
  private P: Float32Array; private T: Float32Array; private A: Float32Array; private B: Float32Array; private I: Float32Array; private W: Float32Array; private X: Uint32Array;
  nv = 0; ni = 0;
  constructor(private cap: number, u: Record<string, THREE.IUniform>) {
    const mk = (n: string, k: number) => { const a = new Float32Array(cap * k); this.g.setAttribute(n, new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage)); return a; };
    this.P = mk('position', 3); this.T = mk('aTan', 3); this.A = mk('aC', 4); this.B = mk('aC2', 4); this.I = mk('aI', 4); this.W = mk('aW', 1);
    this.X = new Uint32Array(cap * 3); this.g.setIndex(new THREE.BufferAttribute(this.X, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({ ...PREMUL, vertexShader: RVS, fragmentShader: RFS, uniforms: u, side: THREE.DoubleSide, forceSinglePass: true });
    this.mesh = new THREE.Mesh(this.g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 14; this.mesh.visible = false;
  }
  draw(pts: ArrayLike<V3>, s: Strip, n = pts.length) {
    n = Math.min(n, pts.length);
    if (n < 2 || this.nv + n * 2 > this.cap) return;
    const st = RS[s.k], c2 = s.c2 ?? BLACK, seed = Math.round(((s.scroll ?? 1) + 8) * 4) + ((s.seed ?? 0.37) % 1) * 0.99;
    const fixed = s.sides ? 1 : 0, sc = 1 / (s.scale ?? 1);
    let x = 0;
    for (let i = 0; i < n; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)], u = i / (n - 1);
      if (i) x += p.distanceTo(pts[i - 1]) * sc;
      const w = typeof s.w === 'number' ? s.w : s.w(u), al = s.a === undefined ? 1 : typeof s.a === 'number' ? s.a : s.a(u);
      const sd = s.sides?.[i];
      const tx = sd ? sd.x : b.x - a.x, ty = sd ? sd.y : b.y - a.y, tz = sd ? sd.z : b.z - a.z;
      const v = this.nv;
      for (let k = 0; k < 2; k++) {
        const q = v + k;
        this.P[q * 3] = p.x; this.P[q * 3 + 1] = p.y; this.P[q * 3 + 2] = p.z;
        this.T[q * 3] = tx; this.T[q * 3 + 1] = ty; this.T[q * 3 + 2] = tz;
        this.A[q * 4] = s.c.r; this.A[q * 4 + 1] = s.c.g; this.A[q * 4 + 2] = s.c.b; this.A[q * 4 + 3] = al;
        this.B[q * 4] = c2.r; this.B[q * 4 + 1] = c2.g; this.B[q * 4 + 2] = c2.b; this.B[q * 4 + 3] = fixed + Math.min(u, 0.998);
        this.I[q * 4] = st; this.I[q * 4 + 1] = seed; this.I[q * 4 + 2] = k ? 1 : -1; this.I[q * 4 + 3] = x;
        this.W[q] = w;
      }
      if (i) { const X = this.X; let j = this.ni; X[j++] = v - 2; X[j++] = v - 1; X[j++] = v; X[j++] = v - 1; X[j++] = v + 1; X[j++] = v; this.ni = j; }
      this.nv += 2;
    }
  }
  flush() {
    this.mesh.visible = this.ni > 0;
    if (!this.ni) return;
    for (const k in this.g.attributes) { const a = this.g.attributes[k] as THREE.BufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, this.nv * a.itemSize); a.needsUpdate = true; }
    const ix = this.g.index!; ix.clearUpdateRanges(); ix.addUpdateRange(0, this.ni); ix.needsUpdate = true;
    this.g.setDrawRange(0, this.ni);
  }
}

// ---------- custom shader meshes ----------
export const VARY = /* glsl */ `varying vec3 vP; varying vec3 vN; varying vec3 vW; varying vec2 vUv;`;
export const HEAD = GLSL + /* glsl */ `uniform vec3 uC1, uC2; uniform float uA, uT, uAge, uSeed; uniform vec4 uP; uniform vec3 uV;` + VARY;
export const STD_VS = HEAD + `void main(){ vUv = uv; vP = position; vec4 w = modelMatrix * vec4(position, 1.); vW = w.xyz; vN = normalize(mat3(modelMatrix) * normal); gl_Position = projectionMatrix * viewMatrix * w; }`;
/** Camera-facing quad; uP.w pulls it toward the camera. */
export const BILL_VS = HEAD + `void main(){ vUv = uv; vP = position; vN = vec3(0., 0., 1.); vW = (modelMatrix * vec4(0., 0., 0., 1.)).xyz;
  vec4 c = viewMatrix * vec4(vW, 1.); c.xy += position.xy * vec2(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz));
  vec4 q = projectionMatrix * c; c.z += min(uP.w, max(0., -c.z - 1.)); vec4 z = projectionMatrix * c; q.z = z.z / z.w * q.w; gl_Position = q; }`;
export const frag = (body: string, lib = '') => HEAD + SOFT + lib + `
void main(){
  vec3 N = normalize(vN), V = normalize(cameraPosition - vW);
  vec4 o = vec4(0.);
  ${body}
  o *= uA; gl_FragColor = vec4(max(o.rgb, 0.) * uGain, sat(o.a));
}`;

export interface Def { geo: () => THREE.BufferGeometry; vs?: string; fs: string; side?: THREE.Side; order?: number; solid?: boolean; own?: boolean }
export type ShaderMesh = THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial> & { u: Record<string, THREE.IUniform> };

export interface Task { t: number; dur: number; dead: boolean; kill(): void }
interface TaskI extends Task { fn: (u: number, dt: number, t: number) => unknown }
export interface FxOpts {
  p: V3; s?: number | V3; c?: C; c2?: C; dur?: number; a?: number; fin?: number; fout?: number; delay?: number;
  P?: [number, number, number, number]; tick?: (m: ShaderMesh, u: number, dt: number, t: number) => void;
}
export interface Handle extends Task { m: ShaderMesh }

interface Post { renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; target: THREE.WebGLRenderTarget; depth: THREE.Texture; width: number; height: number; pass(m: THREE.ShaderMaterial, t: THREE.WebGLRenderTarget | null): void }
type Engine = GameContext['render'] & { addPostHook?: (s: 'afterOpaque' | 'afterFog', fn: (c: Post) => void) => () => void; depthTexture?: THREE.Texture; lighting?: { exposure?: number }; pipeline?: { final?: { uExposure?: { value: number } } } };

const geos = new Map<Def, THREE.BufferGeometry>();
const registry = new WeakMap<object, Kit>();
export function kit(ctx: GameContext): Kit {
  let k = registry.get(ctx);
  if (!k) { k = new Kit(ctx); registry.set(ctx, k); }
  return k;
}
export const tickKit = (ctx: GameContext) => registry.get(ctx)?.sync();

const QUAD_VS = `varying vec2 vUv; void main(){ vUv = position.xy * 0.5 + 0.5; gl_Position = vec4(position.xy, 0., 1.); }`;

export class Kit {
  root = new THREE.Group();
  time = 0; q: number;
  u: Record<string, THREE.IUniform>;
  cam = v3();
  private smoke: Sprites; private light_: Sprites; private strips: Strips;
  private tasks: TaskI[] = [];
  private pool = new Map<Def, ShaderMesh[]>();
  private lastCtx = -1;
  private inUpdate = false; private queued: [V3[], Strip][] = [];
  /** Ground projections drawn before fog, and half-resolution volumes drawn after it. */
  private decals = new THREE.Scene(); private vols = new THREE.Scene();
  private volRT: THREE.WebGLRenderTarget | null = null; private comp: THREE.ShaderMaterial | null = null;
  readonly engine: boolean;

  constructor(public ctx: GameContext) {
    this.q = { low: 0.35, medium: 0.6, high: 1, ultra: 1.4 }[ctx.quality] ?? 1;
    const T = textures();
    this.u = {
      tAtlas: { value: T.atlas }, tFlame: { value: T.flame }, tNoise: { value: T.noise }, tFlow: { value: T.flow }, tMasks: { value: T.masks },
      tIce: { value: T.ice }, tLava: { value: T.lava }, tRock: { value: T.rock }, tRockN: { value: T.rockN }, tDepth: { value: null },
      uTime: { value: 0 }, uGain: { value: 1 }, uSun: { value: v3(0.4, 0.7, 0.5).normalize() }, uSunCol: { value: new THREE.Color(1.5, 1.4, 1.25) },
      uAmb: { value: new THREE.Color(0.4, 0.45, 0.55) }, uSoft: { value: new THREE.Vector4() },
      uInvVP: { value: new THREE.Matrix4() }, uRes: { value: new THREE.Vector2(1, 1) },
    };
    const pm = new THREE.ShaderMaterial({ ...PREMUL, vertexShader: PVS, fragmentShader: PFS, uniforms: this.u });
    this.smoke = new Sprites(Math.round(2600 * this.q), pm, 11);
    this.light_ = new Sprites(Math.round(5000 * this.q), pm, 15);
    this.strips = new Strips(Math.round(30000 * Math.max(0.5, this.q)), this.u);
    const drv = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Array(9).fill(0), 3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    drv.frustumCulled = false; drv.renderOrder = -1000; drv.onBeforeRender = () => this.sync();
    this.root.name = 'synfx'; this.root.add(drv, this.smoke.mesh, this.strips.mesh, this.light_.mesh);
    ctx.scene.add(this.root);
    const r = ctx.render as Engine | undefined;
    this.engine = typeof r?.addPostHook === 'function';
    if (this.engine) {
      r!.addPostHook!('afterOpaque', (c) => { if (!this.decals.children.length) return; this.bind(c, 1); c.renderer.render(this.decals, c.camera); });
      r!.addPostHook!('afterFog', (c) => { this.drawDim(c); this.drawVolumes(c); });
    }
  }

  private bind(c: Post, s: number) {
    this.u.tDepth.value = c.depth;
    (this.u.uInvVP.value as THREE.Matrix4).multiplyMatrices(c.camera.projectionMatrix, c.camera.matrixWorldInverse).invert();
    (this.u.uRes.value as THREE.Vector2).set(c.width * s, c.height * s);
  }
  private dimMat: THREE.ShaderMaterial | null = null;
  private dims: { k: number; c: C; at: V3; r: number }[] = [];
  /** Darken the world (sky included) beneath the effects, most strongly around `at`. */
  dim(at: V3, r: number, c: C, dur: number, fin = 0.8, fout = 1, amount = 0.7) {
    const d = { k: 0, c, at: at.clone(), r };
    this.dims.push(d);
    return this.run(dur, (_u, _dt, t) => { d.k = amount * sstep(0, fin, t) * sstep(dur, dur - fout, t); }, () => { this.dims.splice(this.dims.indexOf(d), 1); });
  }
  private drawDim(c: Post) {
    if (!this.dims.length) return;
    const d = this.dims.reduce((a, b) => (b.k > a.k ? b : a));
    this.dimMat ??= new THREE.ShaderMaterial({ ...PREMUL, depthTest: false, vertexShader: QUAD_VS,
      uniforms: { tDepth: this.u.tDepth, uInvVP: this.u.uInvVP, uK: { value: 0 }, uC: { value: new THREE.Color() }, uAt: { value: new THREE.Vector4() }, uGain: this.u.uGain },
      fragmentShader: `uniform sampler2D tDepth; uniform mat4 uInvVP; uniform float uK, uGain; uniform vec3 uC; uniform vec4 uAt; varying vec2 vUv;
void main(){ float dz = texture2D(tDepth, vUv).r; vec4 w = uInvVP * vec4(vUv * 2. - 1., min(dz, 0.99999) * 2. - 1., 1.);
  float f = dz >= 1. ? 1.15 : 0.75 + 0.35 * (1. - smoothstep(uAt.w * 0.5, uAt.w * 2., length(w.xyz / w.w - uAt.xyz)));
  vec2 q = vUv - 0.5; float a = 1. - pow(1. - clamp(uK * f * (0.85 + dot(q, q) * 0.9), 0., 0.95), 2.2); gl_FragColor = vec4(uC * uGain * a, a); }` });
    const u = this.dimMat.uniforms; this.bind(c, 1);
    u.uK.value = d.k; u.uC.value.copy(d.c); u.uAt.value.set(d.at.x, d.at.y, d.at.z, d.r);
    c.pass(this.dimMat, c.target);
  }
  private drawVolumes(c: Post) {
    if (!this.vols.children.length) return;
    const s = this.q >= 1.4 ? 0.6 : this.q >= 1 ? 0.5 : 0.4;
    const w = Math.max(1, Math.round(c.width * s)), h = Math.max(1, Math.round(c.height * s));
    if (!this.volRT) {
      this.volRT = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
      this.comp = new THREE.ShaderMaterial({ ...PREMUL, depthTest: false, vertexShader: QUAD_VS, uniforms: { tV: { value: this.volRT.texture }, uPx: { value: new THREE.Vector2() } },
        fragmentShader: `uniform sampler2D tV; uniform vec2 uPx; varying vec2 vUv;
void main(){ vec4 a = texture2D(tV, vUv) * 0.4; a += (texture2D(tV, vUv + uPx * vec2(1., .5)) + texture2D(tV, vUv + uPx * vec2(-1., -.5)) + texture2D(tV, vUv + uPx * vec2(-.5, 1.)) + texture2D(tV, vUv + uPx * vec2(.5, -1.))) * 0.15; gl_FragColor = a; }` });
    }
    if (this.volRT.width !== w || this.volRT.height !== h) this.volRT.setSize(w, h);
    this.comp!.uniforms.uPx.value.set(1 / w, 1 / h);
    this.bind(c, 1); (this.u.uRes.value as THREE.Vector2).set(w, h);
    const r = c.renderer, prev = r.getClearAlpha(), col = r.getClearColor(tmpC);
    r.setRenderTarget(this.volRT); r.setClearColor(0x000000, 0); r.clear(true, false, false);
    r.render(this.vols, c.camera);
    r.setClearColor(col, prev);
    c.pass(this.comp!, c.target);
  }

  sync() {
    const now = this.ctx.time ?? 0;
    if (now === this.lastCtx) return;
    const dt = this.lastCtx < 0 ? 1 / 60 : Math.min(0.1, Math.max(0, now - this.lastCtx));
    this.lastCtx = now; this.update(dt);
  }
  private update(dt: number) {
    this.time += dt; this.u.uTime.value = this.time;
    this.lighting();
    this.ctx.camera?.getWorldPosition(this.cam);
    this.strips.nv = this.strips.ni = 0; this.inUpdate = true;
    for (const [p, s] of this.queued) this.strips.draw(p, s);
    this.queued.length = 0;
    const list = this.tasks;
    for (let i = 0; i < list.length; i++) {
      const k = list[i]; if (k.dead) continue;
      k.t += dt; if (k.t < 0) continue;
      const u = k.dur === Infinity ? 0 : Math.min(1, k.t / k.dur);
      let r: unknown;
      try { r = k.fn(u, dt, k.t); } catch (e) { console.error('[synfx]', e); r = false; }
      if (r === false || k.t >= k.dur) k.kill();
    }
    this.inUpdate = false;
    if (list.some((k) => k.dead)) this.tasks = list.filter((k) => !k.dead);
    this.strips.flush(); this.smoke.flush(this.time); this.light_.flush(this.time);
  }
  private lighting() {
    const r = this.ctx.render as Engine | undefined, ru = r?.uniforms as (GameContext['render']['uniforms'] & { skyFill?: { value: C } }) | undefined;
    if (!ru?.sunDir?.value) return;
    if (ru.sunDir.value.lengthSq() > 0.01) (this.u.uSun.value as V3).copy(ru.sunDir.value).normalize();
    const fill = ru.skyFill?.value;
    if (!fill?.isColor) return;
    const gain = 1.1 / Math.max(0.3, r!.pipeline?.final?.uExposure?.value ?? r!.lighting?.exposure ?? 1);
    this.u.uGain.value = gain;
    (this.u.uSunCol.value as C).copy(ru.sunColor.value).multiplyScalar(0.36 / gain);
    (this.u.uAmb.value as C).copy(fill).multiplyScalar(0.6 / gain);
    const d = r!.depthTexture, img = d?.image as { width: number; height: number } | undefined, cam = this.ctx.camera;
    if (d && img?.width && cam) { this.u.tDepth.value = d; (this.u.uSoft.value as THREE.Vector4).set(1 / img.width, 1 / img.height, cam.near, cam.far); }
  }

  // ----- scheduling -----
  run(dur: number, fn: (u: number, dt: number, t: number) => unknown, end?: () => void, delay = 0): Task {
    const k: TaskI = { t: -delay, dur, dead: false, fn, kill: () => { if (k.dead) return; k.dead = true; end?.(); } };
    this.tasks.push(k); return k;
  }
  after(s: number, fn: () => void) { return this.run(s, (u) => { if (u >= 1) fn(); }); }
  n(x: number) { const c = x * this.q, i = Math.floor(c); return i + (Math.random() < c - i ? 1 : 0); }
  get active() { return this.tasks.length; }
  clear() { for (const k of this.tasks) k.kill(); this.tasks = []; this.smoke.clear(); this.light_.clear(); }

  // ----- primitives -----
  emit(e: Emit) { (e.k === 'dust' || e.k === 'cinder' || e.k === 'wisp' || e.k === 'chip' || e.k === 'blast' ? this.smoke : this.light_).emit(this.time, e); }
  strip(pts: V3[], s: Strip, n = pts.length) {
    if (this.inUpdate) this.strips.draw(pts, s, n);
    else if (this.queued.length < 300) this.queued.push([pts.slice(0, n).map((p) => p.clone()), s]);
  }
  floor(x: number, z: number, y: number) { const h = this.ctx.world?.floorHeight?.(x, z, y + 2); return h !== undefined && Number.isFinite(h) ? h : y; }
  ground(p: V3, lift = 0) { return v3(p.x, this.floor(p.x, p.z, p.y) + lift, p.z); }
  /** Engine light in its 0.5-4 range. */
  light(p: V3, c: THREE.ColorRepresentation, i: number, range: number, dur = 0.4) {
    const r = this.ctx.render; if (!r?.light) return undefined;
    const q = p.clone(); q.y = Math.max(q.y, this.floor(q.x, q.z, q.y) + 1.5);
    return r.light(q, c, this.engine ? Math.min(3, i * 0.6) : i * 25, Math.min(range, 40), dur);
  }

  private make(d: Def, vol = false): ShaderMesh {
    let g = geos.get(d); if (!g) geos.set(d, (g = d.geo()));
    const u = { ...this.u, uC1: { value: new THREE.Color() }, uC2: { value: new THREE.Color() }, uA: { value: 0 }, uT: { value: 0 }, uAge: { value: 0 }, uSeed: { value: 0 }, uP: { value: new THREE.Vector4() }, uV: { value: v3() } };
    const mat = new THREE.ShaderMaterial({ ...PREMUL, vertexShader: d.vs ?? STD_VS, fragmentShader: d.fs, uniforms: u, side: d.side ?? THREE.FrontSide, forceSinglePass: true });
    if (d.solid) mat.depthWrite = true;
    if (vol) { mat.blendSrcAlpha = THREE.OneFactor; mat.blendDstAlpha = THREE.OneMinusSrcAlphaFactor; mat.depthTest = false; mat.side = THREE.BackSide; }
    const m = new THREE.Mesh(g, mat) as unknown as ShaderMesh;
    m.u = u; m.frustumCulled = false; m.renderOrder = d.order ?? (d.solid ? 3 : 12); m.userData.fogged = false;
    return m;
  }
  private spawn(d: Def, o: FxOpts, parent: THREE.Object3D, mode: 0 | 1 | 2): Handle {
    const m = (!d.own && this.pool.get(d)?.pop()) || this.make(d, mode === 2);
    if (mode === 1) { m.material.depthTest = false; m.material.side = THREE.BackSide; }
    if (d.own) m.geometry = d.geo();
    const u = m.u;
    u.uC1.value.copy(o.c ?? BLACK); u.uC2.value.copy(o.c2 ?? BLACK); u.uP.value.set(...(o.P ?? [0, 0, 0, 0])); u.uV.value.set(0, 0, 0);
    u.uSeed.value = rnd(0, 10); u.uT.value = 0; u.uAge.value = 0; u.uA.value = 0;
    m.position.copy(o.p); m.quaternion.identity();
    if (typeof o.s === 'object') m.scale.copy(o.s); else m.scale.setScalar(o.s ?? 1);
    m.visible = !o.delay; parent.add(m);
    const dur = o.dur ?? 1, fin = o.fin ?? 0.05, fout = o.fout ?? Math.min(0.5, dur * 0.4), a = o.a ?? 1;
    const h = this.run(dur, (f, dt, t) => {
      m.visible = true; u.uT.value = f; u.uAge.value = t;
      u.uA.value = a * sat(t / Math.max(fin, 1e-3)) * (dur === Infinity ? 1 : sat((dur - t) / Math.max(fout, 1e-3)));
      o.tick?.(m, f, dt, t);
    }, () => {
      m.removeFromParent();
      if (d.own) { m.geometry.dispose(); m.material.dispose(); return; }
      let l = this.pool.get(d); if (!l) this.pool.set(d, (l = [])); l.push(m);
    }, o.delay ?? 0) as Handle;
    h.m = m; return h;
  }
  mesh(d: Def, o: FxOpts) { return this.spawn(d, o, this.root, 0); }
  /** Box-projected ground effect. Skipped outside the engine. */
  project(d: Def, o: FxOpts) { return this.engine ? this.spawn(d, o, this.decals, 1) : null; }
  /** Half-resolution raymarched volume. Skipped outside the engine. */
  volume(d: Def, o: FxOpts) { return this.engine ? this.spawn(d, o, this.vols, 2) : null; }
  /** Keep any object in the scene for `dur`. */
  add(obj: THREE.Object3D, dur: number, fn: (u: number, dt: number, t: number) => unknown, end?: () => void) {
    this.root.add(obj);
    return this.run(dur, fn, () => { obj.removeFromParent(); end?.(); });
  }
}
const tmpC = new THREE.Color();
