import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import type { GameContext, Quality, ScreenFx, Vec3 } from '@/contracts';
import { T, model, onTex } from './assets';
import { hazeMaterial, iceMaterial } from './refract';
import { COMMON, FLIP, PREMUL, PARTICLE_VS, PARTICLE_FS, RIBBON_VS, RIBBON_FS, DECAL_VS, DECAL_FS } from './glsl';
import { makeGeos, shapeMaterial, type ShapeKind, type ShapeStyle } from './shapes';

export const P = { glow: 0, flame: 1, smoke: 2, spark: 3, ember: 4, wisp: 5, streak: 6, glint: 7, shard: 8, puff: 9, crackle: 10, blast: 11, haze: 12, lens: 13, dust: 14 } as const;
export const D = { scorch: 0, frost: 1, elec: 3, crack: 4, light: 5, sigil: 6, wet: 7, shock: 8 } as const;
export const R = { bolt: 0, soft: 1, fire: 2, beam: 3 } as const;

export type Col = THREE.Color;
const colCache = new Map<number, Col>();
export function C(hex: number): Col { let c = colCache.get(hex); if (!c) { c = new THREE.Color(hex); colCache.set(hex, c); } return c; }
export const WHITE = C(0xffffff);
export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = V(0, 1, 0);
export const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
export const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
const _v = V(), _w = V(), _q = new THREE.Quaternion(), _m = new THREE.Matrix4(), _s = V();

export function randDir(out = V()) {
  const z = rnd(-1, 1), a = rnd(0, Math.PI * 2), r = Math.sqrt(1 - z * z);
  return out.set(r * Math.cos(a), z, r * Math.sin(a));
}

const BUDGET: Record<Quality, { parts: number; vol: number; mul: number; decals: number; solids: number; lights: number; refract: boolean }> = {
  low: { parts: 3000, vol: 700, mul: 0.35, decals: 120, solids: 300, lights: 2, refract: false },
  medium: { parts: 6000, vol: 1400, mul: 0.65, decals: 220, solids: 600, lights: 4, refract: true },
  high: { parts: 10000, vol: 2400, mul: 1, decals: 320, solids: 1000, lights: 6, refract: true },
  ultra: { parts: 16000, vol: 3600, mul: 1.4, decals: 480, solids: 1500, lights: 8, refract: true },
};

/** Ring-buffered instanced quads. */
class QuadBatch {
  mesh: THREE.Mesh;
  attrs: THREE.InstancedBufferAttribute[];
  head = 0; lo = Infinity; hi = -1; wrapped = false; full = false;
  constructor(public cap: number, sizes: [string, number][], mat: THREE.Material) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = sizes.map(([n, s]) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * s), s); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; });
    g.instanceCount = cap;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
  }
  next() { const i = this.head; this.head = (i + 1) % this.cap; if (this.head === 0) this.wrapped = true; this.mark(i); return i; }
  mark(i: number) { if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i; }
  arr(k: number) { return this.attrs[k].array as Float32Array; }
  flush() {
    if (this.hi < 0) return;
    for (const a of this.attrs) {
      // Ranges accumulate until the renderer consumes them, so several updates per frame are safe.
      if (this.wrapped) { a.clearUpdateRanges(); this.full = true; a.onUpload(() => { this.full = false; }); }
      else if (!this.full) a.addUpdateRange(this.lo * a.itemSize, (this.hi - this.lo + 1) * a.itemSize);
      a.needsUpdate = true;
    }
    this.lo = Infinity; this.hi = -1; this.wrapped = false;
  }
}

export interface Emit {
  v?: Vec3; vx?: number; vy?: number; vz?: number;
  life?: number; s0?: number; s1?: number; col?: Col; a?: number;
  g?: number; drag?: number; turb?: number; spin?: number; delay?: number; floor?: number; heat?: number;
}

export interface Shape {
  mesh: THREE.Mesh; u: Record<string, THREE.IUniform>; kind: string;
  life: number; t: number; dead: boolean;
  tick?: (s: Shape, t01: number, dt: number) => void;
  kill(): void;
}
export interface ShapeOpts {
  geo?: string; col?: Col | number; col2?: Col | number; i?: number; a?: number; life?: number;
  scale?: number | Vec3; disp?: number; flow?: [number, number]; twist?: number;
  tick?: (s: Shape, t01: number, dt: number) => void;
}

interface Bolt { pts: Vec3[]; branches: Vec3[][]; col: Col; w: number; t: number; life: number; a: Vec3; b: Vec3; jag: number; re: number; nb: number; follow?: () => [Vec3, Vec3] }
export interface Trail { pts: { p: Vec3; t: number }[]; col: Col; w: number; life: number; mode: number; a: number; done: boolean; push(p: Vec3): void; end(): void }
interface Beam { a: Vec3; b: Vec3; col: Col; w: number; t: number; life: number; mode: number; a0: number }

export type SolidKind = 'crystal' | 'rock' | 'chunk' | 'spike' | 'rubble';
interface Solid { p: Vec3; v: Vec3; q: THREE.Quaternion; spin: Vec3; s: Vec3; t: number; life: number; grow: number; mode: 0 | 1; floor: number; col: Col; delay: number; out: number }

function hash(x: number, y: number, z: number) { const h = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return h - Math.floor(h); }
function vnoise(x: number, y: number, z: number) {
  const i = Math.floor(x), j = Math.floor(y), k = Math.floor(z); let u = x - i, v = y - j, w = z - k;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const L = (a: number, b: number, t: number) => a + (b - a) * t;
  return L(L(L(hash(i, j, k), hash(i + 1, j, k), u), L(hash(i, j + 1, k), hash(i + 1, j + 1, k), u), v), L(L(hash(i, j, k + 1), hash(i + 1, j, k + 1), u), L(hash(i, j + 1, k + 1), hash(i + 1, j + 1, k + 1), u), v), w);
}
export const fbm3 = (x: number, y: number, z: number, o = 4) => { let s = 0, a = 0.5; for (let i = 0; i < o; i++) { s += a * (vnoise(x, y, z) - 0.5); x *= 2.03; y *= 2.03; z *= 2.03; a *= 0.5; } return s; };

/** Irregular glacial shard: a cluster-free fractured prism, chipped by noise, base at y=0, tip at y=1. */
export function crystalGeo(seed = 1, sides = 7, sharp = 0.6) {
  const g = new THREE.CylinderGeometry(1, 1, 1, sides * 3, 14, false); g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  const rad = Array.from({ length: sides }, (_, i) => 0.65 + hash(i, seed, 3) * 0.6);
  const lean = (hash(seed, 1, 2) - 0.5) * 0.7;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), r0 = Math.hypot(x, z);
    const a = (Math.atan2(z, x) / (Math.PI * 2) + 1) % 1, f = a * sides, k = Math.floor(f) % sides, u = f - Math.floor(f);
    // flat-ish facets between irregular corners
    const seg = (Math.PI * 2) / sides, th = (u - 0.5) * seg;
    const facet = Math.cos(seg / 2) / Math.cos(th);
    const cr = (rad[k] * (1 - u) + rad[(k + 1) % sides] * u) * facet;
    const taper = Math.pow(Math.max(0, 1 - y), sharp) * (1 + 0.25 * (1 - y));
    const chip = fbm3(x * 1.5 + seed * 7, y * 4, z * 1.5, 3) * 0.55;
    const r = r0 * Math.max(0, cr * taper * (1 + chip));
    p.setXYZ(i, Math.cos(a * 6.2832) * r + lean * y * y, y, Math.sin(a * 6.2832) * r * 0.75);
  }
  const n = g.toNonIndexed(); n.deleteAttribute('uv'); n.deleteAttribute('normal');
  const m = mergeVertices(n); const out = toCreasedNormals(m, 0.6);
  return out;
}
/** Fractured chunk: noise-displaced and plane-clipped. */
export function rockGeo(detail: number, amt: number, seed: number, cuts = 7) {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail); g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const planes = Array.from({ length: cuts }, (_, i) => ({ n: V(hash(i, seed, 1) - 0.5, hash(i, seed, 2) - 0.5, hash(i, seed, 3) - 0.5).normalize(), d: 0.55 + hash(i, seed, 4) * 0.3 }));
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) {
    _v.fromBufferAttribute(p, i).normalize();
    let r = 1.15;
    for (const pl of planes) { const c = _v.dot(pl.n); if (c > 0.05) r = Math.min(r, pl.d / c); }
    r *= 1 + fbm3(_v.x * 2 + seed, _v.y * 2, _v.z * 2, 4) * amt * 2;
    _v.multiplyScalar(r); p.setXYZ(i, _v.x, _v.y * 0.85, _v.z);
  }
  const out = toCreasedNormals(g, 0.7);
  const q = out.attributes.position, uv = new Float32Array(q.count * 2);
  for (let i = 0; i < q.count; i++) { uv[i * 2] = q.getX(i) * 0.6 + q.getZ(i) * 0.3; uv[i * 2 + 1] = q.getY(i) * 0.6 + q.getZ(i) * 0.4; }
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return out;
}
function pbr(name: string, color = 0xffffff) {
  const m = new THREE.MeshStandardMaterial({ color, roughness: 0.95 });
  onTex(name + '_c.jpg', (t) => { m.map = t; m.needsUpdate = true; }, { srgb: true });
  onTex(name + '_n.jpg', (t) => { m.normalMap = t; m.needsUpdate = true; }, { fill: [128, 128, 255] });
  return m;
}

class SolidBatch {
  mesh: THREE.InstancedMesh; list: Solid[] = [];
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, public cap: number) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, WHITE);
    this.mesh.count = 0; this.mesh.frustumCulled = false;
  }
  add(s: Solid) { if (this.list.length >= this.cap) this.list.shift(); this.list.push(s); return s; }
  update(dt: number) {
    const L = this.list; let n = 0;
    for (let i = 0; i < L.length; i++) {
      const s = L[i];
      if (s.delay > 0) { s.delay -= dt; L[n++] = s; continue; }
      s.t += dt;
      if (s.t >= s.life) continue;
      L[n++] = s;
      if (s.mode === 1) {
        s.v.y -= 18 * dt; s.p.addScaledVector(s.v, dt);
        if (s.p.y < s.floor) { s.p.y = s.floor; s.v.y *= -0.35; s.v.x *= 0.6; s.v.z *= 0.6; s.spin.multiplyScalar(0.5); }
        const sp = s.spin.length();
        if (sp > 0.01) { _q.setFromAxisAngle(_v.copy(s.spin).divideScalar(sp), sp * dt); s.q.premultiply(_q); }
      }
    }
    L.length = n;
    let k = 0;
    for (const s of L) {
      if (s.delay > 0) continue;
      let f = s.grow > 0 ? Math.min(1, s.t / s.grow) : 1;
      f = 1 - Math.pow(1 - f, 4);
      const rem = s.life - s.t;
      if (rem < s.out) f *= rem / s.out;
      _s.copy(s.s).multiplyScalar(Math.max(f, 0.001));
      if (s.mode === 0) _s.y = Math.max(0.001, s.s.y * f);
      _m.compose(s.p, s.q, _s);
      this.mesh.setMatrixAt(k, _m); this.mesh.setColorAt(k, s.col); k++;
    }
    this.mesh.count = k;
    this.mesh.visible = k > 0;
    if (k) { this.mesh.instanceMatrix.needsUpdate = true; this.mesh.instanceColor!.needsUpdate = true; }
  }
}

interface Task { fn: (dt: number, t: number) => boolean | void; t: number; dead: boolean; owner?: object }

export class Fx {
  readonly root = new THREE.Group();
  readonly shared: Record<string, THREE.IUniform>;
  readonly mul: number;
  time = 0;
  private add: QuadBatch; private alpha: QuadBatch; private decals: QuadBatch; private haze: QuadBatch | null = null; private batches: QuadBatch[];
  /** Default ground height for soft particle contact; set by the hub. */
  floorAt: ((x: number, y: number, z: number) => number) | null = null;
  private floorCache = -1e4; private floorKey = '';
  private rib: THREE.Mesh; private ribGeo = new THREE.BufferGeometry();
  private rPos: Float32Array; private rTan: Float32Array; private rCol: Float32Array; private rP: Float32Array;
  private rN = 0; private rCap = 24000;
  private bolts: Bolt[] = []; private trails: Trail[] = []; private beams: Beam[] = [];
  private shapes: Shape[] = []; private pool = new Map<string, Shape[]>();
  readonly geos = makeGeos();
  readonly solids: Record<SolidKind, SolidBatch>;
  readonly iceMat: THREE.Material; readonly clearIceMat: THREE.Material;
  private tasks: Task[] = [];
  private lights = 0; private maxLights: number;
  /** Immediate-mode ribbon callbacks, invoked each frame. */
  drawers = new Set<(fx: Fx) => void>();
  quiet = false; // suppress screen fx (previews)
  onClear = new Set<() => void>();

  constructor(readonly ctx: GameContext) {
    const b = BUDGET[ctx.quality] ?? BUDGET.medium;
    this.mul = b.mul; this.maxLights = b.lights;
    this.root.name = 'powersC.fx';
    const uRes = { value: new THREE.Vector2(1, 1) };
    this.shared = { uNoise: T.noise(), uFlip: T.flip(), uTime: { value: 0 }, uExposure: { value: 1 }, uSat: { value: 1 }, uRes, uAmb: { value: new THREE.Color(0.55, 0.6, 0.7) }, uSun: { value: V(0.3, 0.8, 0.2).normalize() }, uSunCol: { value: new THREE.Color(1, 0.95, 0.9) } };
    const uDepth = { value: T.noise().value as THREE.Texture }, uDepthP = { value: new THREE.Vector4() };
    const pm = new THREE.ShaderMaterial({ ...PREMUL, side: THREE.DoubleSide, vertexShader: PARTICLE_VS, fragmentShader: COMMON + FLIP + PARTICLE_FS, uniforms: { ...this.shared, uFlames: T.flames(), uDepth, uDepthP } });
    const pa: [string, number][] = [['aPos', 4], ['aVel', 4], ['aCol', 4], ['aSize', 4], ['aPhys', 4], ['aEx', 2]];
    this.alpha = new QuadBatch(b.vol, pa, pm);
    this.add = new QuadBatch(b.parts, pa, pm);
    const dm = new THREE.ShaderMaterial({ ...PREMUL, side: THREE.DoubleSide, vertexShader: DECAL_VS, fragmentShader: COMMON + DECAL_FS, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4,
      uniforms: { ...this.shared, uIceMask: T.iceMask(), uIceN: T.iceN(), uSnowN: T.snowN(), uScorchC: T.scorchC(), uScorchM: T.scorchMask() } });
    this.decals = new QuadBatch(b.decals, [['aPos', 4], ['aCol', 4], ['aP', 4], ['aN', 3]], dm);
    this.batches = [this.add, this.alpha];
    // Soft particles against the host's scene depth (raw 0..1), when it exposes one.
    const vp = new THREE.Vector4();
    const bindDepth = (r: THREE.WebGLRenderer, _s: THREE.Scene, cam: THREE.Camera) => {
      const d = (ctx.render as { depthTexture?: THREE.Texture } | undefined)?.depthTexture, c = cam as THREE.PerspectiveCamera;
      r.getCurrentViewport(vp);
      const img = d?.image as { width: number; height: number } | undefined;
      if (!d || !img || cam !== ctx.camera || img.width !== vp.z || img.height !== vp.w) { uDepthP.value.z = 0; return; }
      uDepth.value = d; uDepthP.value.set(c.near, c.far, 1 / vp.z, 1 / vp.w);
    };
    this.add.mesh.onBeforeRender = this.alpha.mesh.onBeforeRender = bindDepth;
    if (b.refract) {
      this.haze = new QuadBatch(160, pa, hazeMaterial(this.shared));
      this.haze.mesh.renderOrder = -1; this.haze.mesh.visible = false;
      const v4 = new THREE.Vector4();
      this.haze.mesh.onBeforeRender = (r) => { r.getCurrentViewport(v4); uRes.value.set(v4.z, v4.w); };
      this.batches.push(this.haze); this.root.add(this.haze.mesh);
    }

    const mk = (n: number) => { const a = new THREE.BufferAttribute(new Float32Array(this.rCap * n), n); a.setUsage(THREE.DynamicDrawUsage); return a; };
    const [p, t, c, q] = [mk(3), mk(3), mk(4), mk(4)];
    this.rPos = p.array as Float32Array; this.rTan = t.array as Float32Array; this.rCol = c.array as Float32Array; this.rP = q.array as Float32Array;
    this.ribGeo.setAttribute('position', p); this.ribGeo.setAttribute('aTan', t); this.ribGeo.setAttribute('aCol', c); this.ribGeo.setAttribute('aP', q);
    this.rib = new THREE.Mesh(this.ribGeo, new THREE.ShaderMaterial({ ...PREMUL, side: THREE.DoubleSide, vertexShader: RIBBON_VS, fragmentShader: COMMON + RIBBON_FS, uniforms: this.shared }));
    this.rib.frustumCulled = false;

    this.iceMat = iceMaterial(this.shared, 1, 0.05);
    this.clearIceMat = iceMaterial(this.shared, 0.2, 0.25);
    const rockMat = pbr('rock'), concMat = pbr('concrete', 0x8a8580);
    const chunk = rockGeo(1, 0.12, 5, 9); chunk.scale(0.6, 1.3, 0.45);
  const slab = rockGeo(1, 0.25, 8.1, 8); slab.scale(1.3, 0.5, 0.9);
    const half = Math.floor(b.solids / 2);
    this.solids = {
      crystal: new SolidBatch(crystalGeo(1), this.iceMat, b.solids),
      spike: new SolidBatch(crystalGeo(7, 6, 0.9), rockMat, half),
      chunk: new SolidBatch(chunk, this.clearIceMat, half),
      rock: new SolidBatch(rockGeo(2, 0.2, 1.3), rockMat, half),
      rubble: new SolidBatch(slab, concMat, half),
    };
    const sp = this.solids.spike.mesh.geometry, sq = sp.attributes.position, suv = new Float32Array(sq.count * 2);
    for (let i = 0; i < sq.count; i++) { suv[i * 2] = sq.getX(i) + sq.getZ(i) * 0.5; suv[i * 2 + 1] = sq.getY(i) * 2; }
    sp.setAttribute('uv', new THREE.BufferAttribute(suv, 2));
    for (const k of ['crystal', 'rock', 'rubble', 'spike'] as SolidKind[]) this.solids[k].mesh.castShadow = ctx.quality === 'high' || ctx.quality === 'ultra';
    model('rock.glb').then((g) => {
      let src: THREE.Mesh | null = null; g?.traverse((o) => { if (!src && (o as THREE.Mesh).isMesh) src = o as THREE.Mesh; });
      if (!src) return; const sm = src as THREE.Mesh; const geo = sm.geometry.clone(); geo.computeBoundingSphere();
      const bs = geo.boundingSphere!; geo.translate(-bs.center.x, -bs.center.y, -bs.center.z); const k = 1.1 / bs.radius; geo.scale(k, k, k);
      this.solids.rock.mesh.geometry = geo; this.solids.rock.mesh.material = sm.material;
    });
    this.decals.mesh.renderOrder = 1; this.alpha.mesh.renderOrder = 5; this.add.mesh.renderOrder = 6; this.rib.renderOrder = 7;
    this.root.add(this.decals.mesh, this.alpha.mesh, this.add.mesh, this.rib);
    for (const s of Object.values(this.solids)) this.root.add(s.mesh);
    ctx.scene.add(this.root);
  }

  /** Scale a particle count by quality. */
  n(count: number) { const c = count * this.mul; const f = Math.floor(c); return f + (Math.random() < c - f ? 1 : 0); }

  // ---------- particles ----------
  private hazeUntil = 0;
  emit(kind: number, x: number, y: number, z: number, o: Emit) {
    let B = this.add;
    if (kind === P.haze || kind === P.lens) { if (!this.haze) return; B = this.haze; this.hazeUntil = Math.max(this.hazeUntil, this.time + (o.delay ?? 0) + (o.life ?? 1)); }
    else if (kind === P.smoke || kind === P.puff || kind === P.blast || kind === P.flame || kind === P.dust || kind === P.wisp || kind === P.streak) B = this.alpha;
    const idx = B.next(), i = idx * 4;
    let a = B.arr(0); a[i] = x; a[i + 1] = y; a[i + 2] = z; a[i + 3] = this.time + (o.delay ?? 0);
    a = B.arr(1); a[i] = o.v ? o.v.x : o.vx ?? 0; a[i + 1] = o.v ? o.v.y : o.vy ?? 0; a[i + 2] = o.v ? o.v.z : o.vz ?? 0; a[i + 3] = o.life ?? 1;
    const c = o.col ?? WHITE;
    a = B.arr(2); a[i] = c.r; a[i + 1] = c.g; a[i + 2] = c.b; a[i + 3] = o.a ?? 1;
    a = B.arr(3); a[i] = o.s0 ?? 0.5; a[i + 1] = o.s1 ?? o.s0 ?? 0.5; a[i + 2] = kind; a[i + 3] = Math.random();
    a = B.arr(4); a[i] = o.g ?? 0; a[i + 1] = o.drag ?? 0; a[i + 2] = o.turb ?? 0; a[i + 3] = o.spin ?? (kind === P.spark ? 0.04 : kind === P.shard ? 0.03 : 0.3);
    let fl = o.floor ?? -1e4;
    if (o.floor === undefined && this.floorAt && (B === this.alpha || kind === P.glow)) {
      const key = `${Math.round(x / 4)},${Math.round(y / 4)},${Math.round(z / 4)}`;
      if (key !== this.floorKey) { this.floorKey = key; this.floorCache = this.floorAt(x, y, z); }
      fl = this.floorCache;
    }
    a = B.arr(5); a[idx * 2] = fl; a[idx * 2 + 1] = o.heat ?? (kind === P.smoke ? 0 : 1);
  }
  at(kind: number, p: Vec3, o: Emit) { this.emit(kind, p.x, p.y, p.z, o); }

  /** Radial burst helper. */
  burst(kind: number, p: Vec3, count: number, speed: number, o: Emit & { up?: number; spread?: number; jit?: number; dir?: Vec3; flat?: boolean }) {
    const n = this.n(count), j = o.jit ?? 0.4, sp = o.spread ?? 0;
    const life = o.life ?? 1, s0 = o.s0 ?? 0.5, s1 = o.s1 ?? s0;
    for (let i = 0; i < n; i++) {
      randDir(_w);
      if (o.flat) { _w.y *= 0.15; _w.normalize(); }
      if (o.up) { _w.y = Math.abs(_w.y) * 0.5 + o.up; }
      if (o.dir) _w.multiplyScalar(0.6).add(o.dir);
      const v = speed * rnd(1 - j, 1 + j * 0.5), k = rnd(1 - j, 1 + j);
      this.emit(kind, p.x + _w.x * sp, p.y + _w.y * sp, p.z + _w.z * sp, { ...o, v: undefined, vx: _w.x * v, vy: _w.y * v, vz: _w.z * v, life: life * rnd(0.6, 1.2), s0: s0 * k, s1: s1 * k });
    }
  }

  // ---------- decals ----------
  decal(mode: number, p: Vec3, r: number, life: number, col: Col = WHITE, a = 1, normal: Vec3 = UP) {
    const B = this.decals, idx = B.next(), i = idx * 4;
    let d = B.arr(0); d[i] = p.x; d[i + 1] = p.y; d[i + 2] = p.z; d[i + 3] = r;
    d = B.arr(1); d[i] = col.r; d[i + 1] = col.g; d[i + 2] = col.b; d[i + 3] = a;
    d = B.arr(2); d[i] = this.time; d[i + 1] = life; d[i + 2] = mode; d[i + 3] = Math.random();
    d = B.arr(3); d[idx * 3] = normal.x; d[idx * 3 + 1] = normal.y; d[idx * 3 + 2] = normal.z;
    return idx;
  }
  endDecal(idx: number) {
    const d = this.decals.arr(2), i = idx * 4, age = this.time - d[i];
    if (age < d[i + 1] * 0.7) { d[i + 1] = age / 0.7 + 0.01; this.decals.mark(idx); }
  }

  // ---------- ribbons ----------
  private rv(p: Vec3, t: Vec3, c: Col, a: number, side: number, along: number, w: number, mode: number) {
    const i = this.rN++;
    this.rPos[i * 3] = p.x; this.rPos[i * 3 + 1] = p.y; this.rPos[i * 3 + 2] = p.z;
    this.rTan[i * 3] = t.x; this.rTan[i * 3 + 1] = t.y; this.rTan[i * 3 + 2] = t.z;
    this.rCol[i * 4] = c.r; this.rCol[i * 4 + 1] = c.g; this.rCol[i * 4 + 2] = c.b; this.rCol[i * 4 + 3] = a;
    this.rP[i * 4] = side; this.rP[i * 4 + 1] = along; this.rP[i * 4 + 2] = w; this.rP[i * 4 + 3] = mode;
  }
  /** Draw a camera-facing strip this frame. */
  strip(pts: Vec3[], w: number | ((u: number) => number), col: Col, a: number | ((u: number) => number), mode: number = R.soft) {
    const n = pts.length; if (n < 2 || this.rN + n * 6 > this.rCap) return;
    let along = 0, pa = 0, pw = 0, pal = 0; const pt = _pt;
    for (let i = 0; i < n; i++) {
      const u = i / (n - 1);
      _v.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]).normalize();
      if (i > 0) along += pts[i].distanceTo(pts[i - 1]);
      const ww = typeof w === 'number' ? w : w(u), aa = typeof a === 'number' ? a : a(u);
      if (i > 0) {
        const p0 = pts[i - 1], p1 = pts[i];
        this.rv(p0, pt, col, pa, -1, pal, pw, mode); this.rv(p0, pt, col, pa, 1, pal, pw, mode); this.rv(p1, _v, col, aa, 1, along, ww, mode);
        this.rv(p0, pt, col, pa, -1, pal, pw, mode); this.rv(p1, _v, col, aa, 1, along, ww, mode); this.rv(p1, _v, col, aa, -1, along, ww, mode);
      }
      pt.copy(_v); pa = aa; pw = ww; pal = along;
    }
  }
  private jagPts(a: Vec3, b: Vec3, jag: number, out: Vec3[] = []) {
    const len = a.distanceTo(b);
    const segs = Math.max(4, Math.min(this.mul < 0.5 ? 14 : 28, Math.ceil(len / 1.2)));
    out.length = 0;
    const amp = Math.min(len * jag, 6);
    let ox = 0, oy = 0, oz = 0;
    for (let i = 0; i <= segs; i++) {
      const u = i / segs, env = Math.sin(u * Math.PI);
      ox = ox * 0.6 + rnd(-1, 1) * 0.6; oy = oy * 0.6 + rnd(-1, 1) * 0.6; oz = oz * 0.6 + rnd(-1, 1) * 0.6;
      out.push(V().lerpVectors(a, b, u).add(_w.set(ox, oy, oz).multiplyScalar(amp * env * 1.6)));
    }
    return out;
  }
  private regen(b: Bolt) {
    this.jagPts(b.a, b.b, b.jag, b.pts);
    b.branches.length = 0;
    const len = b.a.distanceTo(b.b);
    for (let i = 0; i < b.nb; i++) {
      const s = b.pts[1 + Math.floor(Math.random() * (b.pts.length - 2))];
      const d = V().subVectors(b.b, b.a).normalize().add(randDir(_w).multiplyScalar(0.9)).normalize();
      b.branches.push(this.jagPts(s, s.clone().addScaledVector(d, len * rnd(0.15, 0.35)), 0.18));
    }
  }
  bolt(a: Vec3, b: Vec3, col: Col, o: { w?: number; life?: number; jag?: number; branches?: number; follow?: () => [Vec3, Vec3] } = {}) {
    if (this.bolts.length > 160 * Math.max(0.5, this.mul)) this.bolts.shift();
    const bolt: Bolt = { pts: [], branches: [], col, w: o.w ?? 0.25, t: 0, life: o.life ?? 0.25, a: a.clone(), b: b.clone(), jag: o.jag ?? 0.1, re: 0.06, nb: Math.round((o.branches ?? 2) * Math.min(1, this.mul + 0.2)), follow: o.follow };
    this.regen(bolt); this.bolts.push(bolt);
    return bolt;
  }
  trail(col: Col, w = 0.3, life = 0.3, mode: number = R.soft, a = 1): Trail {
    const tr: Trail = { pts: [], col, w, life, mode, a, done: false, push: (p) => { tr.pts.push({ p: p.clone(), t: this.time }); if (tr.pts.length > 48) tr.pts.shift(); }, end: () => { tr.done = true; } };
    this.trails.push(tr); return tr;
  }
  beam(a: Vec3, b: Vec3, col: Col, w = 0.5, life = 0.3, mode: number = R.beam, alpha = 1) {
    const bm = { a: a.clone(), b: b.clone(), col, w, t: 0, life, mode, a0: alpha }; this.beams.push(bm); return bm;
  }

  // ---------- shapes ----------
  shape(kind: ShapeKind, style: ShapeStyle, p: Vec3, o: ShapeOpts = {}): Shape {
    const key = kind + style;
    let s = this.pool.get(key)?.pop();
    if (!s) {
      const mat = shapeMaterial(kind, style, this.shared);
      const mesh = new THREE.Mesh(this.geos[kind], mat);
      mesh.frustumCulled = false; mesh.renderOrder = kind === 'cloud' ? 4 : 6;
      const sh: Shape = { mesh, u: mat.uniforms, kind: key, life: 1, t: 0, dead: false, kill: () => { sh.dead = true; } };
      s = sh;
    }
    s.mesh.geometry = this.geos[o.geo ?? kind];
    s.mesh.position.copy(p); s.mesh.rotation.set(0, 0, 0); s.mesh.quaternion.identity();
    if (typeof o.scale === 'object') s.mesh.scale.copy(o.scale); else s.mesh.scale.setScalar(o.scale ?? 1);
    const def = STYLE_DEF[style];
    setCol(s.u.uCol.value, o.col ?? def[0]); setCol(s.u.uCol2.value, o.col2 ?? def[1]);
    s.u.uI.value = o.i ?? (kind === 'cloud' ? 0 : 1); s.u.uA.value = o.a ?? 1; s.u.uT.value = 0; s.u.uDisp.value = o.disp ?? 0; s.u.uTwist.value = o.twist ?? 0;
    s.u.uSeed.value = Math.random() * 10;
    const fl = o.flow ?? (kind === 'column' || kind === 'wall' ? [0.1, -0.8] : [0.08, -0.3]);
    s.u.uFlow.value.set(fl[0], fl[1]);
    s.life = o.life ?? 1; s.t = 0; s.dead = false; s.tick = o.tick;
    this.shapes.push(s); this.root.add(s.mesh);
    s.tick?.(s, 0, 0);
    return s;
  }

  // ---------- solids ----------
  /** A crystal/spike that erupts from the ground. */
  spike(kind: SolidKind, p: Vec3, h: number, r: number, o: { dir?: Vec3; life?: number; delay?: number; col?: Col; grow?: number } = {}) {
    const q = new THREE.Quaternion().setFromUnitVectors(UP, o.dir ? _v.copy(o.dir).normalize() : UP);
    q.multiply(_q.setFromAxisAngle(UP, rnd(0, 6.28)));
    return this.solids[kind].add({ p: p.clone(), v: V(), q, spin: V(), s: V(r, h, r), t: 0, life: o.life ?? 3, grow: o.grow ?? 0.18, mode: 0, floor: 0, col: o.col ?? (kind === 'crystal' ? ICE : WHITE), delay: o.delay ?? 0, out: 0.5 });
  }
  debris(kind: SolidKind, p: Vec3, count: number, speed: number, size: number, o: { col?: Col; floor?: number; life?: number; dir?: Vec3; up?: number } = {}) {
    const n = Math.max(1, this.n(count));
    for (let i = 0; i < n; i++) {
      const v = randDir().multiplyScalar(speed * rnd(0.4, 1)); v.y = Math.abs(v.y) + speed * (o.up ?? 0.4);
      if (o.dir) v.addScaledVector(o.dir, speed * 0.7);
      const s = size * rnd(0.4, 1.3);
      this.solids[kind].add({ p: p.clone(), v, q: new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd(6), rnd(6), rnd(6))), spin: randDir().multiplyScalar(rnd(4, 14)), s: V(s, s, s), t: 0, life: (o.life ?? 1.6) * rnd(0.7, 1.3), grow: 0, mode: 1, floor: (o.floor ?? p.y - 1) + s * 0.3, col: o.col ?? (kind === 'chunk' ? ICE : WHITE), delay: 0, out: 0.4 });
    }
  }

  // ---------- tasks ----------
  run(fn: (dt: number, t: number) => boolean | void, owner?: object) { const t: Task = { fn, t: 0, dead: false, owner }; this.tasks.push(t); return () => { t.dead = true; }; }
  after(sec: number, fn: () => void, owner?: object) { return this.run((_, t) => { if (t >= sec) { fn(); return false; } }, owner); }
  clearOwner(owner: object) { for (const t of this.tasks) if (t.owner === owner) t.dead = true; }

  // ---------- engine fx wrappers ----------
  light(p: Vec3, col: Col | number, intensity: number, range: number, dur: number) {
    if (this.lights >= this.maxLights || !this.ctx.render?.light) return null;
    this.lights++;
    // The engine normalizes lights by range, so very wide ones flood whole streets.
    range = Math.min(range, 45);
    const at = p.clone();
    if (this.floorAt) at.y = Math.max(at.y, this.floorAt(at.x, at.y, at.z) + 1.5);
    const h = this.ctx.render.light(at, col, lightI(intensity), range, dur);
    let done = false;
    const rel = () => { if (!done) { done = true; this.lights--; } };
    if (isFinite(dur)) this.after(dur, rel);
    return { get position() { return h.position; }, set intensity(v: number) { h.intensity = lightI(v); }, release: () => { if (!done) { rel(); h.release(); } } };
  }
  shake(i: number, d = 0.3) { if (!this.quiet) this.ctx.cam?.shake(Math.min(1, i), d); }
  private sfxCap: ScreenFx | null = null;
  /** Screen effects with strengths kept inside what the engine renders cleanly. */
  get sfx() {
    const f = this.ctx.render?.fx;
    if (this.quiet || !f) return null;
    return (this.sfxCap ??= {
      flash: (c, s, d) => f.flash(c, Math.min(0.3, s), Math.min(0.5, d)),
      shockwave: (p, s, d, r) => f.shockwave(p, Math.min(0.5, s * 0.6), d, r),
      chromatic: (s, d) => f.chromatic(Math.min(0.5, s), d),
      speedLines: (s) => f.speedLines(s), desaturate: (a, d) => f.desaturate(a, d), tint: (c, a, d) => f.tint(c, a, d),
      hitStop: (d, s) => f.hitStop(d, s), slowMo: (s, d) => f.slowMo(s, d),
    });
  }
  sound(name: string, at?: Vec3, volume = 1, pitch = 1) { if (!this.quiet) this.ctx.audio?.play(name, { at, volume, pitch }); }

  clear() {
    for (const f of this.onClear) f();
    for (const b of this.batches) { b.arr(1).fill(0); b.wrapped = true; b.mark(0); }
    this.decals.arr(2).fill(0); this.decals.wrapped = true; this.decals.mark(0);
    this.bolts = []; this.trails = []; this.beams = []; this.tasks = []; this.lights = 0;
    for (const s of this.shapes) s.dead = true;
    for (const s of Object.values(this.solids)) s.list = [];
  }

  update(dt: number) {
    this.time += dt;
    this.shared.uTime.value = this.time;
    const ru = this.ctx.render?.uniforms;
    if (ru) {
      const night = ru.night?.value ?? 0;
      const amb = this.shared.uAmb.value as Col, sun = this.shared.uSunCol.value as Col;
      if (ru.sunDir) { const sd = (this.shared.uSun.value as Vec3).copy(ru.sunDir.value).normalize(); if (sd.y < 0 && night < 0.5) sd.negate(); }
      const fill = (ru as any).skyFill?.value as Col | undefined;
      if (fill) {
        // Engine convention: sunColor and skyFill are irradiance (sun ~5). Convert to our radiance scale.
        amb.copy(fill).multiplyScalar(0.55);
        sun.copy(ru.sunColor.value).multiplyScalar(0.25);
        this.shared.uSat.value = 1.35;
        const ex = (this.ctx.render as any).lighting?.exposure ?? 1;
        this.shared.uExposure.value = Math.min(1.8, Math.max(0.6, 1 / ex)) * 0.8;
      } else {
        amb.setRGB(0.55, 0.6, 0.7).multiplyScalar(1 - night * 0.85);
        if (ru.sunColor) sun.copy(ru.sunColor.value).multiplyScalar(1 - night * 0.8);
      }
    }
    const tasks = this.tasks;
    for (let i = 0; i < tasks.length; i++) {
      const t = tasks[i]; if (t.dead) continue;
      t.t += dt;
      if (t.fn(dt, t.t) === false) t.dead = true;
    }
    if (tasks.some((t) => t.dead)) this.tasks = tasks.filter((t) => !t.dead);

    for (let i = this.shapes.length - 1; i >= 0; i--) {
      const s = this.shapes[i];
      s.t += dt;
      if (!s.dead && s.t < s.life) { const u = isFinite(s.life) ? s.t / s.life : 0; s.u.uT.value = u; s.tick?.(s, u, dt); }
      if (s.dead || s.t >= s.life) {
        s.dead = true; this.root.remove(s.mesh); this.shapes.splice(i, 1);
        let pl = this.pool.get(s.kind); if (!pl) this.pool.set(s.kind, (pl = [])); pl.push(s);
      }
    }
    for (const k in this.solids) this.solids[k as SolidKind].update(dt);

    this.rN = 0;
    this.bolts = this.bolts.filter((b) => (b.t += dt) < b.life);
    for (const b of this.bolts) {
      if (b.follow) { const [a, c] = b.follow(); b.a.copy(a); b.b.copy(c); }
      if ((b.re -= dt) <= 0) { b.re = 0.05 + Math.random() * 0.04; this.regen(b); }
      const f = (1 - b.t / b.life) * (0.7 + Math.random() * 0.5);
      this.strip(b.pts, b.w, b.col, f * 1.3, R.bolt);
      for (const br of b.branches) this.strip(br, (u) => b.w * 0.55 * (1 - u), b.col, f * 0.8, R.bolt);
    }
    this.trails = this.trails.filter((t) => {
      while (t.pts.length && this.time - t.pts[0].t > t.life) t.pts.shift();
      return !(t.done && t.pts.length < 2);
    });
    for (const t of this.trails) {
      if (t.pts.length < 2) continue;
      const n = t.pts.length - 1;
      const age = (u: number) => 1 - (this.time - t.pts[Math.round(u * n)].t) / t.life;
      this.strip(t.pts.map((q) => q.p), (u) => t.w * (0.2 + 0.8 * age(u)) * Math.min(1, u * 4 + 0.1), t.col, (u) => t.a * age(u), t.mode);
    }
    this.beams = this.beams.filter((b) => (b.t += dt) < b.life);
    for (const b of this.beams) {
      const u = b.t / b.life, f = Math.min(1, u * 10) * (1 - u * u);
      _seg[0] = b.a; _seg[1] = b.b;
      this.strip(_seg, b.w * (0.6 + 0.4 * f), b.col, b.a0 * f, b.mode);
    }
    for (const d of this.drawers) d(this);
    this.ribGeo.setDrawRange(0, this.rN);
    this.rib.visible = this.rN > 0;
    if (this.rN) for (const k of ['position', 'aTan', 'aCol', 'aP']) {
      const a = this.ribGeo.attributes[k] as THREE.BufferAttribute;
      a.clearUpdateRanges(); a.addUpdateRange(0, this.rN * a.itemSize); a.needsUpdate = true;
    }
    for (const b of this.batches) b.flush(); this.decals.flush();
    if (this.haze) this.haze.mesh.visible = this.time < this.hazeUntil;
  }
}
const _pt = V(); const _seg = [V(), V()];
export const ICE = new THREE.Color(1, 1, 1);
export const ROCK = new THREE.Color(0.32, 0.29, 0.26);
/** Multiplier from our light strength to ctx.render.light's artistic 1-4 scale. */
export let LIGHT_UNIT = 1;
const lightI = (i: number) => (i <= 2.5 ? i : Math.min(4, 2.5 + (i - 2.5) * 0.3)) * LIGHT_UNIT;
export function setLightUnit(u: number) { LIGHT_UNIT = u; }

const STYLE_DEF: Record<ShapeStyle, [number, number]> = {
  fire: [0xffffff, 0xffaa44], ice: [0x3a9cff, 0xd8f4ff], elec: [0x4a7cff, 0xdfe8ff], rad: [0x48ff20, 0xd8ff90],
  energy: [0xb060ff, 0xffffff], dark: [0x301848, 0xa060ff], wind: [0xc8c0b8, 0xffffff],
};
function setCol(c: Col, v: Col | number) { if (typeof v === 'number') c.set(v); else c.copy(v); }
