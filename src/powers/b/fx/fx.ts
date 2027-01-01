import * as THREE from 'three';
import type { GameContext, Quality } from '@/contracts';
import { makeNoise, MESH_VERT } from './glsl';
import { ParticlePool, type Emit, type Shape } from './particles';
import { Batch, type RIBBON, type SPRITE } from './batch';
import { SHADERS, type ShaderDef, type ShaderName } from './shaders';
import { geo, type GeoName } from './geometry';
import { assets } from './assets';
import { SceneGrab } from './grab';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = V(0, 1, 0);
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const clamp = (x: number, a = 0, b = 1) => Math.min(b, Math.max(a, x));
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const easeOut = (t: number) => 1 - Math.pow(1 - clamp(t), 3);
export const easeIn = (t: number) => Math.pow(clamp(t), 2.5);
export const easeBack = (t: number) => { t = clamp(t); const c = 1.7; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };
export const randDir = (out = V()) => { const u = rand(-1, 1), a = rand(0, 6.2832), s = Math.sqrt(1 - u * u); return out.set(s * Math.cos(a), u, s * Math.sin(a)); };
export const ringDir = (a: number, y = 0) => V(Math.cos(a), y, Math.sin(a));

export interface Pal { a: THREE.Color; b: THREE.Color; hot: THREE.Color; glow: THREE.Color; glow2: THREE.Color; css: string; dark?: boolean }
const desat = (c: THREE.Color, k: number) => { const l = c.r * 0.3 + c.g * 0.59 + c.b * 0.11; return c.lerp(new THREE.Color(l, l, l), k); };
export function pal(a: string, b: string, k = 2.2, dark = false): Pal {
  const A = desat(new THREE.Color(a), 0.25), B = desat(new THREE.Color(b), 0.3);
  return { a: A, b: B, hot: A.clone().lerp(new THREE.Color(1, 1, 1), 0.55).multiplyScalar(k * 1.4), glow: A.clone().multiplyScalar(k), glow2: B.clone().multiplyScalar(k), css: a, dark };
}

const QUALITY: Record<Quality, { n: number; cap: number; debris: number; lights: number }> = {
  low: { n: 0.35, cap: 6000, debris: 80, lights: 2 }, medium: { n: 0.6, cap: 12000, debris: 160, lights: 3 },
  high: { n: 1, cap: 24000, debris: 300, lights: 5 }, ultra: { n: 1.4, cap: 40000, debris: 450, lights: 6 },
};

export interface MeshOpts { a?: THREE.ColorRepresentation; b?: THREE.ColorRepresentation; power?: number; param?: number; wobble?: number; scale?: number | THREE.Vector3; at?: THREE.Vector3; geo?: GeoName | THREE.BufferGeometry; side?: THREE.Side }
export class FxMesh {
  mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  u: Record<string, THREE.IUniform>;
  dead = false;
  constructor(public fx: Fx, public key: string, mesh: THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>) { this.mesh = mesh; this.u = mesh.material.uniforms; }
  get pos() { return this.mesh.position; }
  get obj() { return this.mesh; }
  set alpha(v: number) { this.u.uAlpha.value = v; }
  get alpha() { return this.u.uAlpha.value as number; }
  set life(v: number) { this.u.uLife.value = v; }
  set param(v: number) { this.u.uParam.value = v; }
  set power(v: number) { this.u.uPower.value = v * 0.6; }
  scale(s: number, y = s, z = s) { this.mesh.scale.set(s, y, z); return this; }
  /** Stretch a +Y geometry between two points. */
  span(a: THREE.Vector3, b: THREE.Vector3, r: number) {
    const d = _a.subVectors(b, a), l = Math.max(0.001, d.length());
    this.mesh.position.copy(a); this.mesh.quaternion.setFromUnitVectors(UP, d.divideScalar(l)); this.mesh.scale.set(r, l, r);
    return this;
  }
  face(n: THREE.Vector3) { this.mesh.quaternion.setFromUnitVectors(UP, _a.copy(n).normalize()); return this; }
  remove() { if (!this.dead) { this.dead = true; this.fx.release(this); } }
}
const _a = V(), _b = V(), _c = V(), _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = V();

interface Task { t: number; dur: number; fn: (k: number, dt: number, t: number) => boolean | void; end?: () => void; dead?: boolean }
export interface Live { stop(): void; readonly done: boolean }

export interface BurstOpts { n?: number; speed?: number; size?: number; life?: number; shape?: Shape; grav?: number; drag?: number; dir?: THREE.Vector3; spread?: number; up?: number; radius?: number; color?: THREE.Color; color2?: THREE.Color; size2?: number; flat?: boolean; alpha?: number }

interface Chunk { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Vector3; w: THREE.Vector3; s: number; life: number; floor: number; pull?: THREE.Vector3; flat: number; orbit?: number }

export class Trail {
  pts: THREE.Vector3[] = [];
  head = V();
  alive = true;
  fade = 1;
  constructor(public color: THREE.Color, public width: number, public len = 18, public style: keyof typeof RIBBON = 'soft', public dark = false) {}
  set(p: THREE.Vector3) { this.head.copy(p); if (!this.pts.length) this.pts.push(p.clone()); return this; }
}

export class Tendril {
  pts: THREE.Vector3[];
  mesh: THREE.Mesh;
  grow = 1;
  private seg: number; private sides = 7;
  private posA: Float32Array; private nA: Float32Array;
  constructor(public fx: Fx, public mat: FxMesh, public radius: number, seg = 16) {
    this.seg = seg;
    this.pts = Array.from({ length: seg + 1 }, () => V());
    const n = (seg + 1) * (this.sides + 1);
    this.posA = new Float32Array(n * 3); this.nA = new Float32Array(n * 3);
    const uv = new Float32Array(n * 2), idx: number[] = [];
    for (let i = 0; i <= seg; i++) for (let j = 0; j <= this.sides; j++) {
      const k = i * (this.sides + 1) + j; uv[k * 2] = j / this.sides; uv[k * 2 + 1] = i / seg;
      if (i < seg && j < this.sides) { const b = k + this.sides + 1; idx.push(k, k + 1, b, k + 1, b + 1, b); }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.posA, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nA, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx);
    mat.mesh.geometry = g; mat.mesh.frustumCulled = false; mat.mesh.material.side = THREE.DoubleSide;
    this.mesh = mat.mesh;
  }
  /** Fill points along a writhing curve from a to b. */
  curve(a: THREE.Vector3, b: THREE.Vector3, bend: THREE.Vector3, t: number, wiggle = 0.3, seed = 0) {
    const L = a.distanceTo(b);
    for (let i = 0; i <= this.seg; i++) {
      const s = (i / this.seg) * this.grow, w = Math.sin(s * Math.PI);
      const p = this.pts[i].lerpVectors(a, b, s).addScaledVector(bend, w);
      const amp = wiggle * Math.min(1, L / 6) * (0.3 + s);
      p.x += Math.sin(s * 7 - t * 6 + seed) * amp; p.z += Math.cos(s * 6 - t * 5 + seed * 2) * amp; p.y += Math.sin(s * 5 - t * 4 + seed) * amp * 0.5;
    }
    this.build();
  }
  build(taper = 1) {
    const T = _a, N = _b, B = _c;
    N.set(0.3, 0.1, 1).normalize();
    for (let i = 0; i <= this.seg; i++) {
      const p = this.pts[i];
      T.subVectors(this.pts[Math.min(this.seg, i + 1)], this.pts[Math.max(0, i - 1)]).normalize();
      B.crossVectors(T, N).normalize(); N.crossVectors(B, T);
      const s = i / this.seg, r = this.radius * (1 - s * 0.92 * taper) * (1 + 0.12 * Math.sin(s * 20));
      for (let j = 0; j <= this.sides; j++) {
        const an = (j / this.sides) * Math.PI * 2, c = Math.cos(an), d = Math.sin(an), k = (i * (this.sides + 1) + j) * 3;
        const x = N.x * c + B.x * d, y = N.y * c + B.y * d, z = N.z * c + B.z * d;
        this.nA[k] = x; this.nA[k + 1] = y; this.nA[k + 2] = z;
        this.posA[k] = p.x + x * r; this.posA[k + 1] = p.y + y * r; this.posA[k + 2] = p.z + z * r;
      }
    }
    this.mesh.geometry.attributes.position.needsUpdate = true; this.mesh.geometry.attributes.normal.needsUpdate = true;
  }
  remove() { if (this.mat.dead) return; this.mesh.geometry.dispose(); this.mat.remove(); }
}

const systems = new WeakMap<GameContext, Fx>();
export function getFx(ctx: GameContext): Fx {
  let f = systems.get(ctx);
  if (!f || f.disposed) { f = new Fx(ctx); systems.set(ctx, f); }
  return f;
}

/** Global multiplier for ctx.render.light intensity (see NOTES.md). */
export const LIGHT_SCALE = 1;

export class Fx {
  root = new THREE.Group();
  time = 0;
  disposed = false;
  q: (typeof QUALITY)[Quality];
  shared: Record<string, THREE.IUniform> & { uTime: { value: number }; uNoise: { value: THREE.Texture } };
  grab = new SceneGrab();
  add: ParticlePool; smoke: ParticlePool;
  glowB: Batch; darkB: Batch;
  private tasks: Task[] = [];
  private trails: Trail[] = [];
  private live = new Set<FxMesh>();
  private pool = new Map<string, FxMesh[]>();
  private chunks: Chunk[] = [];
  private debrisMesh: THREE.InstancedMesh;
  private debris2: THREE.InstancedMesh;
  rockMat = assets.rock;
  private lights = 0;
  private scratch = Array.from({ length: 64 }, () => V());
  /** Drivers: the fx clock advances once per frame no matter who calls. */
  private driver: object | null = null;
  private lastCtx = -1;
  private frameSeen = false;
  muted = false;

  constructor(public ctx: GameContext) {
    this.q = QUALITY[ctx.quality] ?? QUALITY.high;
    assets.load();
    const F = assets.flips;
    this.grab.enabled = ctx.quality !== 'low';
    this.shared = { uTime: { value: 0 }, uNoise: { value: makeNoise(512) }, uSmoke: F.smoke, uWisp: F.wisp, uBurst: F.burst, uExpl: F.explosion, uPlasma: F.plasma, uPlasma2: F.plasma2,
      uSun: { value: V(0.4, 0.8, 0.3).normalize() }, uSunCol: { value: new THREE.Color(1.5, 1.35, 1.2) }, uAmb: { value: new THREE.Color(0.42, 0.46, 0.55) }, ...this.grab.uniforms };
    this.add = new ParticlePool(this.q.cap, true, this.shared);
    this.smoke = new ParticlePool(Math.floor(this.q.cap / 6), false, this.shared);
    this.glowB = new Batch(24000, true, this.shared);
    this.darkB = new Batch(8000, false, this.shared);
    const mk = (g: THREE.BufferGeometry, m: THREE.Material) => { const im = new THREE.InstancedMesh(g, m, this.q.debris); im.count = 0; im.frustumCulled = false; im.castShadow = ctx.quality !== 'low'; im.receiveShadow = true; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); return im; };
    this.debrisMesh = mk(geo('chip'), assets.concrete); this.debris2 = mk(assets.pebble, assets.pebbleMat);
    assets.onRocks(() => { this.debris2.geometry = assets.pebble; this.debris2.material = assets.pebbleMat; });
    this.root.name = 'powersB.fx';
    this.root.add(this.smoke.mesh, this.darkB.mesh, this.add.mesh, this.glowB.mesh, this.debrisMesh, this.debris2);
    // Fallback clock for previews, where no PowerRuntime drives us.
    const sentinel = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    sentinel.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
    sentinel.frustumCulled = false; sentinel.renderOrder = -1000; sentinel.name = 'powersB.clock';
    let last = performance.now();
    sentinel.onBeforeRender = () => {
      const now = performance.now(), wall = (now - last) / 1000;
      if (wall < 0.004 && this.frameSeen) return;
      last = now; this.frameSeen = true;
      if (this.driver) return;
      const ct = this.ctx.time;
      const dt = ct !== this.lastCtx && this.lastCtx >= 0 ? ct - this.lastCtx : this.ctxDriven ? 0 : wall;
      if (this.lastCtx >= 0 && ct !== this.lastCtx) this.ctxDriven = true;
      this.lastCtx = ct;
      this.update(clamp(dt, 0, 0.05));
    };
    this.root.add(sentinel);
    ctx.scene.add(this.root);
    this.glowB.begin(ctx.camera); this.darkB.begin(ctx.camera);
  }
  private ctxDriven = false;

  /** Advance from an external per-frame caller; the first caller becomes the clock owner. */
  drive(owner: object, dt: number) {
    if (!this.driver) this.driver = owner;
    if (this.driver === owner) this.update(dt);
  }
  undrive(owner: object) { if (this.driver === owner) { this.driver = null; this.lastCtx = this.ctx.time; } }

  n(count: number) { const c = count * this.q.n; return Math.floor(c) + (Math.random() < c % 1 ? 1 : 0); }

  update(dt: number) {
    this.time += dt;
    this.shared.uTime.value = this.time;
    this.add.time = this.smoke.time = this.time;
    const ru = this.ctx.render?.uniforms;
    if (ru?.sunDir?.value && ru.sunDir.value.lengthSq() > 0.5) {
      this.shared.uSun.value.copy(ru.sunDir.value).normalize();
      const night = clamp(ru.night?.value ?? 0), sc = ru.sunColor?.value;
      const day = 1 - night * 0.85;
      (this.shared.uSunCol.value as THREE.Color).setRGB(1.5, 1.35, 1.2);
      if (sc && sc.r + sc.g + sc.b > 0.1) (this.shared.uSunCol.value as THREE.Color).copy(sc).multiplyScalar(1.5 / Math.max(sc.r, sc.g, sc.b));
      this.shared.uSunCol.value.multiplyScalar(day * clamp(this.shared.uSun.value.y * 6 + 0.2));
      (this.shared.uAmb.value as THREE.Color).setRGB(0.42, 0.46, 0.55).multiplyScalar(0.25 + 0.75 * day);
    }
    this.ctx.camera.updateMatrixWorld();
    this.glowB.begin(this.ctx.camera); this.darkB.begin(this.ctx.camera);
    for (const m of this.live) m.u.uT.value += dt;
    const ts = this.tasks;
    for (let i = 0; i < ts.length; i++) {
      const t = ts[i];
      if (t.dead) continue;
      t.t += dt;
      const k = t.dur === Infinity ? 0 : Math.min(1, t.t / t.dur);
      const r = t.fn(k, dt, t.t);
      if ((r === false || t.t >= t.dur) && !t.dead) { t.dead = true; t.end?.(); }
    this.clearing = false;
    }
    if (ts.some((t) => t.dead)) this.tasks = ts.filter((t) => !t.dead);
    for (const tr of this.trails) {
      if (tr.alive) {
        if (dt > 0 && tr.pts[0] && (tr.pts.length < 2 || tr.pts[1].distanceToSquared(tr.head) > 0.01)) tr.pts.unshift(tr.head.clone());
        else if (tr.pts[0]) tr.pts[0].copy(tr.head);
        if (tr.pts.length > tr.len) tr.pts.length = tr.len;
      } else { tr.fade -= dt * 5; if (tr.pts.length > 2) tr.pts.pop(); }
      const w = tr.width, f = Math.max(0, tr.fade);
      (tr.dark ? this.darkB : this.glowB).ribbon(tr.pts, (s) => w * (1 - s), tr.color, (s) => (1 - s) * f, tr.style);
    }
    this.trails = this.trails.filter((t) => t.fade > 0);
    this.stepDebris(dt);
    this.glowB.end(); this.darkB.end();
    this.add.flush(); this.smoke.flush();
  }

  // ---------- scheduling ----------
  /** Run fn for dur seconds; k goes 0..1. */
  anim(dur: number, fn: (k: number, dt: number, t: number) => boolean | void, end?: () => void): Live {
    const t: Task = { t: 0, dur: Math.max(dur, 1e-4), fn, end };
    this.tasks.push(t);
    return { stop: () => { if (!t.dead) { t.dead = true; t.end?.(); } }, get done() { return !!t.dead; } };
  }
  loop(fn: (dt: number, t: number) => boolean | void, end?: () => void) { return this.anim(Infinity, (_k, dt, t) => fn(dt, t), end); }
  later(s: number, fn: () => void) { let c = false; const l = this.anim(s, () => {}, () => { if (!c && !this.clearing) fn(); }); return { stop: () => { c = true; l.stop(); } }; }
  private clearing = false;

  // ---------- meshes ----------
  mesh(name: ShaderName, o: MeshOpts = {}): FxMesh {
    const def: ShaderDef = SHADERS[name];
    const custom = o.geo && typeof o.geo !== 'string';
    const key = custom ? '' : name;
    let m = key ? this.pool.get(key)?.pop() : undefined;
    const g = o.geo ? (typeof o.geo === 'string' ? geo(o.geo) : o.geo) : geo(def.geo === 'any' ? 'sphere' : def.geo);
    if (!m) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: def.vert || MESH_VERT, fragmentShader: def.frag,
        defines: { ...(def.blend === 'add' ? { ADD: 1 } : { PREMUL: 1 }), STEPS: this.q.n < 0.5 ? 48 : 90, STEPK: this.q.n < 0.5 ? '1.8' : '1.0' },
        uniforms: { ...this.shared, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uAlpha: { value: 1 }, uT: { value: 0 }, uLife: { value: 0 }, uSeed: { value: 0 }, uPower: { value: 1 }, uParam: { value: 0 }, uWobble: { value: 0 } },
        transparent: true, depthWrite: false,
      });
      if (def.blend === 'add') mat.blending = THREE.AdditiveBlending;
      if (def.blend === 'premul') { mat.blending = THREE.CustomBlending; mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor; }
      mat.forceSinglePass = true;
      const mesh = new THREE.Mesh(g, mat); mesh.name = 'powersB.' + name;
      if (def.geo === 'quad') mesh.frustumCulled = false;
      if (def.refract) mesh.onBeforeRender = (rd, _s, cam) => this.grab.capture(rd, cam, this.ctx.camera);
      m = new FxMesh(this, key, mesh);
    }
    m.dead = false;
    const me = m.mesh; me.geometry = g;
    me.material.side = o.side ?? (def.side === 'double' ? THREE.DoubleSide : def.side === 'back' ? THREE.BackSide : THREE.FrontSide);
    me.material.depthWrite = def.geo === 'any';
    me.renderOrder = def.order ?? (def.refract ? 5 : def.geo === 'plane' ? 3 : def.blend === 'add' ? 10 : 7);
    me.position.set(0, 0, 0); me.quaternion.identity(); me.scale.setScalar(1); me.visible = true;
    if (o.at) me.position.copy(o.at);
    if (typeof o.scale === 'number') me.scale.setScalar(o.scale); else if (o.scale) me.scale.copy(o.scale);
    const u = m.u;
    u.uA.value.set(o.a ?? 0xffffff); u.uB.value.set(o.b ?? o.a ?? 0xffffff);
    u.uAlpha.value = 1; u.uT.value = 0; u.uLife.value = 0; u.uSeed.value = Math.random() * 10;
    u.uPower.value = (o.power ?? 2) * 0.6; u.uParam.value = o.param ?? (name === 'grid' || name === 'vortex' || name === 'darkvortex' || name === 'pillar' ? 1 : 0); u.uWobble.value = o.wobble ?? 0;
    this.root.add(me); this.live.add(m);
    return m;
  }
  release(m: FxMesh) {
    this.live.delete(m); m.mesh.removeFromParent(); m.mesh.clear();
    if (!m.key) { m.mesh.material.dispose(); return; }
    let p = this.pool.get(m.key); if (!p) this.pool.set(m.key, (p = []));
    if (p.length < 24) p.push(m); else m.mesh.material.dispose();
  }
  /** Mesh living for `dur`, animated by fn. */
  temp(name: ShaderName, o: MeshOpts, dur: number, fn?: (m: FxMesh, k: number, t: number) => void): FxMesh {
    const m = this.mesh(name, o);
    if (fn) { m.alpha = 1; fn(m, 0, 0); }
    this.anim(dur, (k, _dt, t) => { if (m.dead) return false; m.life = k; fn?.(m, k, t); }, () => m.remove());
    return m;
  }
  tendril(p: Pal, radius: number, kind: ShaderName = 'umbra', seg = 16) {
    return new Tendril(this, this.mesh(kind, { a: p.a, b: p.b, geo: new THREE.BufferGeometry(), power: 2.2 }), radius, seg);
  }

  // ---------- immediate drawing (valid inside anim/loop callbacks) ----------
  sprite(p: THREE.Vector3, size: number, c: THREE.Color, a = 1, style: keyof typeof SPRITE = 'glow', seed = 0, aspect = 1) {
    (style === 'dark' ? this.darkB : this.glowB).sprite(p, size, c, a, style, seed, aspect);
  }
  ribbon(pts: ArrayLike<THREE.Vector3>, w: number | ((t: number) => number), c: THREE.Color, a: number | ((t: number) => number) = 1, style: keyof typeof RIBBON = 'soft', seed = 0, dark = false) {
    (dark ? this.darkB : this.glowB).ribbon(pts, w, c, a, style, seed);
  }
  /** Scratch points for immediate ribbons. */
  path(n: number, f: (t: number, out: THREE.Vector3, i: number) => void) {
    const out: THREE.Vector3[] = [];
    n = Math.min(n, 64);
    for (let i = 0; i < n; i++) { f(i / (n - 1), this.scratch[i], i); out.push(this.scratch[i]); }
    return out;
  }
  trail(c: THREE.Color, width: number, len = 18, style: keyof typeof RIBBON = 'soft', dark = false) {
    const t = new Trail(c, width, len, style, dark); this.trails.push(t); return t;
  }

  // ---------- particles ----------
  emit(e: Emit) { this.add.emit(e); }
  puff(e: Emit) { this.smoke.emit({ shape: 'smoke', spin: rand(-0.4, 0.4), ...e }); }

  burst(p: THREE.Vector3, c: Pal, o: BurstOpts = {}) {
    const shape = o.shape ?? 'spark', soft = shape === 'wisp' || shape === 'glow';
    const n = this.n((o.n ?? 24) * (soft ? 0.6 : 0.8)), sp = o.speed ?? 10, size = (o.size ?? 0.12) * (soft ? 1.3 : 0.45), life = o.life ?? 0.6;
    const v = V(), q = V();
    for (let i = 0; i < n; i++) {
      randDir(v);
      if (o.flat) { v.y *= 0.08; v.normalize(); }
      if (o.dir) v.multiplyScalar(o.spread ?? 0.5).add(o.dir).normalize();
      v.multiplyScalar(sp * rand(0.2, 1.2)); v.y += (o.up ?? 0) * rand(0.5, 1.2);
      q.copy(p); if (o.radius) q.addScaledVector(randDir(_b), o.radius * Math.random());
      const s = size * rand(0.5, 1.4);
      this.add.emit({ p: q, v, color: o.color ?? (i % 3 ? c.glow : c.hot), color2: o.color2 ?? c.glow2, size: s, size2: o.size2 !== undefined ? o.size2 * (soft ? 1.3 : 0.45) : s * 0.3, life: life * rand(0.5, 1.4), shape, drag: o.drag ?? 2.5, grav: o.grav ?? 0, alpha: (o.alpha ?? 1) * (soft ? 0.7 : 1), stretch: shape === 'spark' ? 0.035 : 0, spin: soft || shape === 'shard' ? rand(-2, 2) : 0 });
    }
  }
  /** Particles converging on p. */
  implode(p: THREE.Vector3, c: Pal, radius: number, n = 30, life = 0.5, size = 0.1) {
    const k = this.n(n * 0.7), d = V(), q = V();
    for (let i = 0; i < k; i++) {
      randDir(d); const l = life * rand(0.7, 1.2), r = radius * rand(0.7, 1.1);
      q.copy(p).addScaledVector(d, r);
      this.add.emit({ p: q, v: d.multiplyScalar(-r / l), color: c.glow2, color2: c.hot, size: size * 0.25, size2: size * 0.6, life: l, shape: 'spark', stretch: 0.04 });
    }
  }
  dust(p: THREE.Vector3, radius: number, n = 14, color: THREE.ColorRepresentation = 0x8a8076, o: { rise?: number; life?: number; size?: number; alpha?: number } = {}) {
    const k = this.n(n), col = new THREE.Color(color).multiplyScalar(1.5), q = V(), v = V();
    for (let i = 0; i < k; i++) {
      const a = rand(0, 6.283), s = Math.min(9, (o.size ?? radius * 0.4)) * rand(0.7, 1.3);
      q.set(p.x + Math.cos(a) * radius * 0.25, p.y + s * 0.45, p.z + Math.sin(a) * radius * 0.25);
      const sp = radius * rand(1.0, 2.6);
      v.set(Math.cos(a) * sp, (o.rise ?? 1) * rand(0.3, 1.8), Math.sin(a) * sp);
      this.puff({ p: q, v, color: col, size: s * 0.5, size2: s * 1.7, life: (o.life ?? 2.2) * rand(0.8, 1.6), drag: 2.4, grav: -0.15, alpha: (o.alpha ?? 0.5) * 0.9, shape: i % 3 ? 'smoke' : 'haze' });
    }
  }
  smokePuff(p: THREE.Vector3, size: number, n = 6, color: THREE.ColorRepresentation = 0x6e6862, o: { speed?: number; life?: number; rise?: number; alpha?: number; radius?: number; shape?: Shape } = {}) {
    const k = this.n(n), col = new THREE.Color(color).multiplyScalar(1.5), q = V(), v = V();
    for (let i = 0; i < k; i++) {
      randDir(v); q.copy(p).addScaledVector(v, (o.radius ?? size * 0.5) * Math.random());
      v.multiplyScalar((o.speed ?? 1.5) * rand(0.4, 1.2)); v.y += o.rise ?? 0.8;
      this.puff({ p: q, v, color: col, size: size * 0.7, size2: size * rand(1.3, 2), life: (o.life ?? 1.4) * rand(0.8, 1.4), drag: 1.8, alpha: o.alpha ?? 0.6, shape: o.shape ?? 'smoke' });
    }
  }
  /** Billowing one-shot dust/smoke explosion sprite. */
  billow(p: THREE.Vector3, size: number, n = 3, color: THREE.ColorRepresentation = 0x7d746b, life = 2.2, hot?: THREE.Color) {
    const col = new THREE.Color(color).multiplyScalar(1.6);
    for (let i = 0, k = Math.max(1, this.n(n)); i < k; i++) {
      const d = i ? randDir().setY(Math.abs(rand(-0.2, 1))) : V();
      this.smoke.emit({ p: p.clone().addScaledVector(d, size * 0.5), v: d.multiplyScalar(size * 0.8), color: col, color2: hot ?? col, size: size * 0.9, size2: size * rand(1.3, 1.8), life: life * rand(0.8, 1.2), drag: 2, shape: hot ? 'blast' : 'burst', alpha: 0.9, delay: i * 0.04 });
    }
  }

  // ---------- debris ----------
  debris(p: THREE.Vector3, n: number, speed: number, size = 0.25, o: { pull?: THREE.Vector3; radius?: number; life?: number; up?: number; floor?: number; dir?: THREE.Vector3 } = {}) {
    const k = this.n(n);
    const floor = o.floor ?? this.floor(p);
    for (let i = 0, g = Math.min(30, k); i < g && !o.pull; i++) this.smoke.emit({ p, v: (o.dir ? o.dir.clone().multiplyScalar(speed) : V()).add(randDir().multiplyScalar(speed)).add(_c.set(0, speed * 0.6, 0)), color: GRIT, size: 0.03 + size * 0.12, life: rand(0.6, 1.3), grav: 20, shape: 'grit', spin: 8 });
    for (let i = 0; i < k; i++) {
      if (this.chunks.length >= this.q.debris) this.chunks.shift();
      const a = rand(0, 6.283), r = (o.radius ?? 0.5) * Math.sqrt(Math.random());
      this.chunks.push({
        p: V(p.x + Math.cos(a) * r, p.y + rand(0, 0.5), p.z + Math.sin(a) * r),
        v: V(Math.cos(a) * speed * rand(0.2, 0.8), speed * rand(0.5, 1.3) * (o.up ?? 1), Math.sin(a) * speed * rand(0.2, 0.8)),
        r: V(rand(0, 6), rand(0, 6), rand(0, 6)), w: randDir().multiplyScalar(rand(3, 12)),
        s: size * (0.25 + Math.pow(Math.random(), 2.5) * 1.5), life: (o.life ?? 3.5) * rand(0.7, 1.3), floor, pull: o.pull, flat: rand(0.5, 1),
      });
      if (o.dir) this.chunks[this.chunks.length - 1].v.addScaledVector(o.dir, speed);
    }
  }
  floor(p: THREE.Vector3) { const w = this.ctx.world; return w?.floorHeight ? w.floorHeight(p.x, p.z, p.y + 1) : w?.groundHeight?.(p.x, p.z) ?? 0; }
  private stepDebris(dt: number) {
    let j = 0;
    for (const c of this.chunks) {
      c.life -= dt; if (c.life <= 0) continue;
      if (c.pull) {
        _a.subVectors(c.pull, c.p); const d = _a.length();
        if (d < 0.6) continue;
        _a.divideScalar(d);
        c.v.multiplyScalar(1 - Math.min(1, dt * 1.5)).addScaledVector(_a, 40 * dt);
        c.v.x += -_a.z * 30 * dt; c.v.z += _a.x * 30 * dt;
        c.p.addScaledVector(c.v, dt); c.r.addScaledVector(c.w, dt);
        if (d < 4) c.s *= 1 - dt * 1.5;
      } else {
        c.v.y -= 22 * dt; c.p.addScaledVector(c.v, dt); c.r.addScaledVector(c.w, dt);
        if (c.p.y < c.floor + c.s * 0.4) { c.p.y = c.floor + c.s * 0.4; c.v.y *= -0.3; c.v.x *= 0.6; c.v.z *= 0.6; c.w.multiplyScalar(0.5); }
      }
      const s = c.s * Math.min(1, c.life * 2.5);
      _m.compose(c.p, _q.setFromEuler(_e.set(c.r.x, c.r.y, c.r.z)), _s.set(s, s * c.flat, s));
      (j % 3 ? this.debrisMesh : this.debris2).setMatrixAt(j % 3 ? j - Math.floor(j / 3) - 1 : j / 3, _m);
      this.chunks[j++] = c;
    }
    this.chunks.length = j;
    const n2 = Math.ceil(j / 3); this.debris2.count = n2; this.debrisMesh.count = j - n2;
    if (j) this.debrisMesh.instanceMatrix.needsUpdate = this.debris2.instanceMatrix.needsUpdate = true;
  }

  // ---------- light & camera ----------
  light(p: THREE.Vector3, c: THREE.ColorRepresentation, intensity: number, range: number, dur: number) {
    if (!this.ctx.render?.light || this.lights >= this.q.lights) return null;
    this.lights++;
    const h = this.ctx.render.light(p.clone(), c, intensity * LIGHT_SCALE, range, dur);
    let done = false;
    const release = () => { if (done) return; done = true; this.lights--; if (dur === Infinity) h.release(); };
    if (dur !== Infinity) this.anim(dur, () => {}, release);
    return { position: h.position, set: (i: number) => { h.intensity = i * LIGHT_SCALE; }, release };
  }
  shake(i: number, d = 0.3) { if (!this.muted) this.ctx.cam?.shake(clamp(i), d); }
  get screen() { return this.muted ? null : this.ctx.render?.fx ?? null; }
  sound(name: string, at?: THREE.Vector3, volume = 1, pitch = 1) { if (!this.muted) this.ctx.audio?.play(name, { at, volume, pitch }); }

  // ---------- composite one-shots ----------
  flash(p: THREE.Vector3, c: Pal, size: number, dur = 0.25, style: keyof typeof SPRITE = 'flare') {
    const q = p.clone(), s = rand(0, 6);
    this.anim(dur, (k) => { const e = (1 - k) * (1 - k); this.sprite(q, size * (0.8 + easeOut(k) * 0.5), c.glow, e, style, s, style === 'flare' ? 1.6 : 1); });
  }
  /** Refraction pulse in the air. */
  warp(p: THREE.Vector3, radius: number, dur = 0.5) {
    if (!this.grab.enabled) return null;
    return this.temp('warp', { at: p, scale: radius }, dur);
  }
  ring(p: THREE.Vector3, c: Pal, radius: number, dur = 0.5, normal?: THREE.Vector3, power = 2.5) {
    if (normal) { this.warp(p, radius * 1.2, dur); return null; }
    const m = this.temp('ring', { a: c.a, b: c.b, at: p, scale: radius * 1.15, power }, dur * 1.5);
    m.pos.y += 0.15;
    if (radius > 6) this.warp(_n.copy(p).setY(p.y + 1), radius, dur);
    return m;
  }
  shockwall(p: THREE.Vector3, c: Pal, radius: number, height: number, dur = 0.6) {
    return this.temp('wall', { a: c.a, b: c.b, at: p, power: 2 }, dur * 1.6, (m, k) => { const r = Math.max(0.1, radius * easeOut(k)); m.scale(r, height * (0.6 + k * 0.6), r); });
  }
  scorch(p: THREE.Vector3, c: Pal, radius: number, dur = 6) {
    const m = this.temp('scorch', { a: c.a, b: c.b, at: p, scale: radius, power: 1.5 }, dur + 2);
    m.pos.y += 0.05 + Math.random() * 0.03; m.obj.rotation.y = rand(0, 6.28);
    return m;
  }
  shellPop(p: THREE.Vector3, c: Pal, r0: number, r1: number, dur = 0.4, kind: ShaderName = 'shell') {
    return this.temp(kind, { a: c.a, b: c.b, at: p, power: 2, wobble: 0.12 }, dur, (m, k) => { m.scale(lerp(r0, r1, easeOut(k))); m.alpha = 1 - k * k; });
  }
  decal(kind: ShaderName, p: THREE.Vector3, c: Pal, radius: number, dur: number, power = 2) {
    const m = this.temp(kind, { a: c.a, b: c.b, at: p, power }, dur, (mm, k, t) => {
      mm.scale(radius * (kind === 'pool' || kind === 'frost' ? 1 : 0.6 + 0.4 * easeOut(t / 0.4)));
      mm.alpha = Math.min(1, t / 0.25, ((1 - k) * dur) / 0.6);
    });
    m.pos.y += 0.1 + Math.random() * 0.04;
    return m;
  }
  pillar(p: THREE.Vector3, c: Pal, radius: number, height: number, dur = 0.8) {
    return this.temp('pillar', { a: c.a, b: c.b, at: p, power: 2.5 }, dur, (m, k) => { const r = radius * (1 - easeIn(k) * 0.7) * (0.5 + easeOut(k * 5) * 0.5); m.scale(r + 0.01, height, r + 0.01); m.alpha = 1 - k; });
  }
  /** Jagged electric arc between two points. */
  bolt(a: THREE.Vector3, b: THREE.Vector3, c: Pal, width = 0.25, dur = 0.25, jag = 0.12, branches = 1) {
    const A = a.clone(), B = b.clone();
    let pts: THREE.Vector3[][] = [], next = 0;
    const make = (s: THREE.Vector3, e: THREE.Vector3, amp: number) => {
      let out = [s.clone(), e.clone()], d = s.distanceTo(e) * amp * 1.6;
      for (let it = 0; it < 5; it++) { const nx = [out[0]]; for (let i = 1; i < out.length; i++) nx.push(V().lerpVectors(out[i - 1], out[i], 0.5).add(randDir(_a).multiplyScalar(d * Math.random())), out[i]); out = nx; d *= 0.55; }
      return out;
    };
    this.anim(dur, (k, _dt, t) => {
      if (t >= next) {
        next = t + 0.06; const main = make(A, B, jag); pts = [main];
        for (let i = 0; i < branches + 1; i++) { const s = main[6 + Math.floor(rand(0, 18))]; pts.push(make(s, V().lerpVectors(s, B, 0.4).add(randDir().multiplyScalar(A.distanceTo(B) * 0.25)), jag)); }
      }
      const f = (1 - k) * rand(0.5, 1);
      pts.forEach((p, i) => { const w = (i ? 0.45 : 1) * width; this.ribbon(p, w * 3, c.glow2, f * 0.12, 'soft'); this.ribbon(p, (q) => w * (i ? 1 - q : 1), c.glow, f, 'bolt'); });
    });
  }
  /** Flowing tether drawn for one frame. */
  tether(a: THREE.Vector3, b: THREE.Vector3, c: Pal, width = 0.15, sag = 0.5, alpha = 1, seed = 0, style: keyof typeof RIBBON = 'energy') {
    const t = this.time;
    for (let i = 0; i < 2; i++) {
      const sd = seed + i * 3.1;
      const pts = this.path(20, (s, o) => { o.lerpVectors(a, b, s); const w = Math.sin(s * Math.PI); o.y += w * sag; o.x += Math.sin(s * 9 - t * 8 + sd) * w * width * 2.5; o.z += Math.cos(s * 8 - t * 7 + sd) * w * width * 2.5; o.y += Math.sin(s * 13 - t * 11 + sd) * w * width; });
      this.ribbon(pts, width * (i ? 1 : 2.2), i ? c.glow : c.glow2, alpha * (i ? 0.8 : 0.5), style, sd);
    }
  }
  /** One-shot beam. */
  beam(a: THREE.Vector3, b: THREE.Vector3, c: Pal, r: number, dur = 0.35, helix = 0) {
    const A = a.clone(), B = b.clone(), L = A.distanceTo(B);
    const outer = this.mesh('beam', { a: c.a, b: c.b, param: L, power: 3 });
    const inner = this.mesh('beam', { a: 0xffffff, b: c.a, param: L * 0.7, power: 4 });
    const d = V().subVectors(B, A).normalize(), u = V().crossVectors(d, Math.abs(d.y) > 0.95 ? V(1, 0, 0) : UP).normalize(), w = V().crossVectors(d, u);
    for (let i = 0, n = this.n(Math.min(24, L / 2)); i < n; i++) this.puff({ p: V().lerpVectors(A, B, Math.random()), v: randDir().multiplyScalar(1 + r * 2), color: SMOKE, size: r * 1.5, size2: r * 4, life: rand(0.8, 1.6), shape: 'haze', alpha: 0.25, drag: 2 });
    this.anim(dur, (k, _dt, t) => {
      const s = r * (k < 0.15 ? lerp(0.3, 1.2, k / 0.15) : lerp(1.2, 0, easeIn((k - 0.15) / 0.85))) + 0.001;
      outer.span(A, B, s * 1.3); inner.span(A, B, s * 0.35);
      this.sprite(A, r * 4, c.glow, 1 - k, 'flare', 0, 1.6); this.sprite(B, r * 5, c.glow, 1 - k, 'star', t);
      for (let h = 0; h < helix; h++) {
        const pts = this.path(48, (q, o) => { const an = q * L * 0.5 - t * 14 + (h * 6.283) / helix, rr = r * (1.4 + k * 2.5) * (1 + 0.3 * Math.sin(q * 20 + h)); o.lerpVectors(A, B, q).addScaledVector(u, Math.cos(an) * rr).addScaledVector(w, Math.sin(an) * rr); });
        this.ribbon(pts, r * 0.3, c.glow2, (1 - k) * 0.6, 'energy', h);
      }
    }, () => { outer.remove(); inner.remove(); });
  }
  slash(p: THREE.Vector3, dir: THREE.Vector3, c: Pal, size: number, roll = 0, dur = 0.25) {
    const m = this.temp('slash', { a: c.a, b: c.b, at: p, scale: size, power: 3 }, dur);
    m.obj.lookAt(_a.copy(p).sub(dir)); m.obj.rotateZ(roll);
    if (Math.random() < 0.5) m.obj.scale.x *= -1;
    return m;
  }
  /** Standard impact. size ~ radius in meters. */
  impact(p: THREE.Vector3, c: Pal, size = 1, normal?: THREE.Vector3) {
    this.flash(p, c, size * 1.8, 0.18);
    this.burst(p, c, { n: 14 + size * 10, speed: 9 + size * 7, size: 0.05 + size * 0.025, life: 0.5, dir: normal, spread: 0.9, grav: 12, drag: 1.8 });
    this.emit({ p, color: c.glow, color2: c.glow2, size: size * 1.1, size2: size * 1.8, life: 0.35, shape: 'blast', alpha: 0.8 });
    this.smokePuff(p, size * 0.8, 2 + size, 0x77706a, { speed: 2.5 * size, life: 1.1, alpha: 0.35 });
    if (size >= 1.2) this.warp(p, size * 2.6, 0.35);
    this.light(p, c.a, 15 + size * 15, 6 + size * 5, 0.2);
  }
  /** Big layered explosion on the ground or in the air. */
  explode(p: THREE.Vector3, c: Pal, R: number, o: { ground?: boolean; quiet?: boolean; debris?: boolean; fire?: boolean } = {}) {
    const fl = this.floor(p), g = V(p.x, fl, p.z), grounded = o.ground ?? p.y - fl < R * 0.6;
    const ctr = grounded ? V(p.x, Math.max(p.y, fl + R * 0.25), p.z) : p.clone();
    this.flash(ctr, c, R * 2, 0.3, 'star');
    this.warp(ctr, R * 2.6, 0.55);
    for (let i = 0, n = Math.max(2, this.n(3 + R * 0.4)); i < n; i++) {
      const d = randDir(); if (grounded) d.y = Math.abs(d.y);
      this.emit({ p: ctr.clone().addScaledVector(d, R * 0.35 * Math.random()), v: d.multiplyScalar(R * 1.5), color: c.glow, color2: c.glow2, size: R * 0.6, size2: R * rand(0.9, 1.3), life: rand(0.45, 0.8), shape: 'blast', drag: 3, alpha: 0.75, delay: rand(0, 0.08) });
    }
    this.billow(ctr, R * 0.8, 2 + R * 0.35, o.fire ? 0x4a4540 : 0x857c72, 1.8 + R * 0.12, o.fire ? c.glow : undefined);
    this.burst(ctr, c, { n: 40 + R * 8, speed: 12 + R * 4, size: 0.08 + R * 0.012, life: 1.1, grav: 14, up: grounded ? R * 1.2 : 0, drag: 1.2 });
    this.burst(ctr, c, { n: 14 + R * 2, speed: R * 2.2, size: 0.14 + R * 0.02, life: 2, shape: 'ember', grav: -1, drag: 2 });
    if (grounded) {
      this.ring(g, c, R * 2, 0.6);
      this.shockwall(g, c, R * 1.5, R * 0.5, 0.6);
      this.scorch(g, c, R * 1.15, 6 + R * 0.4);
      this.dust(g, R * 1.2, 10 + R * 1.5);
      if (o.debris !== false) this.debris(g, 10 + R * 3, 7 + R * 1.3, 0.12 + R * 0.04, { radius: R * 0.5, floor: fl });
    }
    this.light(V(ctr.x, ctr.y + R * 0.4 + 1, ctr.z), c.a, 80 + R * 30, R * 6 + 10, 0.6);
    if (!o.quiet) {
      const s = clamp(R / 14);
      this.shake(0.15 + s * 0.85, 0.3 + s);
      this.screen?.shockwave(ctr, 0.3 + s * 0.6, 0.5 + s * 0.5, R * 2.5);
      if (R > 5) { this.screen?.chromatic(0.2 + s * 0.5, 0.4 + s * 0.4); this.screen?.flash(c.a, 0.06 + s * 0.14, 0.25); }
      if (R > 8) this.screen?.hitStop(0.05 + s * 0.07);
      this.sound(R > 9 ? 'explosion.large' : R > 4 ? 'explosion.medium' : 'explosion.small', ctr, 0.6 + s * 0.4);
    }
  }
  /** Spikes erupting from the ground. */
  spikes(p: THREE.Vector3, c: Pal, n: number, radius: number, height: number, dur = 1.2, kind: ShaderName | 'rock' = 'crystal') {
    for (let i = 0; i < n; i++) {
      const a = rand(0, 6.283), r = i ? radius * Math.sqrt(Math.random()) : 0;
      const h = height * rand(0.5, 1.2) * (1 - (r / (radius + 0.01)) * 0.5);
      const at = V(p.x + Math.cos(a) * r, p.y - 0.2, p.z + Math.sin(a) * r);
      const tilt = _e.set(Math.sin(a) * (r / radius) * 0.6, rand(0, 0.1), -Math.cos(a) * (r / radius) * 0.6);
      const q = new THREE.Quaternion().setFromEuler(tilt);
      const w = h * rand(0.8, 1.3), d = (r / (radius + 0.01)) * 0.2;
      let obj: THREE.Object3D, done: () => void;
      const g: GeoName = kind === 'umbra' ? 'fang' : 'spike';
      if (kind === 'rock' || kind === 'crystal') {
        const grp = new THREE.Group(), m = new THREE.Mesh(kind === 'rock' ? assets.boulder : geo(g), kind === 'rock' ? assets.boulderMat : assets.ice);
        if (kind === 'rock') { m.scale.set(0.3, 0.6, 0.3); m.position.y = 0.4; }
        m.castShadow = true; grp.add(m); this.root.add(grp); obj = grp; done = () => grp.removeFromParent();
      } else { const m = this.mesh(kind, { a: c.a, b: c.b, geo: g, power: 1.8 }); obj = m.obj; done = () => m.remove(); }
      obj.position.copy(at); obj.quaternion.copy(q); obj.rotateY(rand(0, 6)); obj.scale.setScalar(0.001);
      this.anim(dur + d, (_k, _dt, t) => { const s = easeBack((t - d) / 0.18) * (1 - easeIn((t - d - dur + 0.35) / 0.35)); obj.scale.set(w * Math.max(s, 0.001), h * Math.max(s, 0.001), w * Math.max(s, 0.001)); }, done);
    }
  }

  get stats() { return { tasks: this.tasks.length, meshes: this.live.size, trails: this.trails.length, debris: this.chunks.length, lights: this.lights }; }
  clear() {
    const old = this.tasks; this.tasks = []; this.clearing = true;
    for (const t of old) if (!t.dead) { t.dead = true; t.end?.(); } for (const m of [...this.live]) m.remove();
    this.trails = []; this.chunks = []; this.add.clear(); this.smoke.clear(); this.lights = 0;
  }
  dispose() {
    this.clear(); this.disposed = true; this.root.removeFromParent();
    this.add.dispose(); this.smoke.dispose(); this.glowB.dispose(); this.darkB.dispose(); this.shared.uNoise.value.dispose(); this.grab.dispose();
  }
}
const _n = V();
const GRIT = new THREE.Color(0.25, 0.23, 0.21), SMOKE = new THREE.Color(0.5, 0.5, 0.52);
export const DARK = new THREE.Color(0.01, 0.005, 0.015);
