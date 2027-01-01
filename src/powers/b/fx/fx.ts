import * as THREE from 'three';
import type { GameContext, Quality, ScreenFx } from '@/contracts';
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

export interface Pal { a: THREE.Color; b: THREE.Color; hot: THREE.Color; glow: THREE.Color; glow2: THREE.Color; css: string; kinetic?: boolean }
const desat = (c: THREE.Color, k: number) => { const l = c.r * 0.3 + c.g * 0.59 + c.b * 0.11; return c.lerp(new THREE.Color(l, l, l), k); };
/** `kinetic` palettes describe pure force: effects render as dust, grit and refraction instead of light. */
export function pal(a: string, b: string, k = 2.2, kinetic = false): Pal {
  const A = desat(new THREE.Color(a), kinetic ? 0.25 : 0.08), B = desat(new THREE.Color(b), kinetic ? 0.3 : 0.1);
  return { a: A, b: B, hot: A.clone().lerp(new THREE.Color(1, 1, 1), 0.55).multiplyScalar(k * 1.4), glow: A.clone().multiplyScalar(k), glow2: B.clone().multiplyScalar(k), css: a, kinetic };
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

interface Chunk { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Vector3; w: THREE.Vector3; s: number; life: number; floor: number; pull?: THREE.Vector3; flat: number; set: number }

export class Trail {
  pts: THREE.Vector3[] = [];
  head = V();
  alive = true;
  fade = 1;
  constructor(public color: THREE.Color, public width: number, public len = 18, public style: keyof typeof RIBBON = 'soft', public dark = false) {}
  set(p: THREE.Vector3) { this.head.copy(p); if (!this.pts.length) this.pts.push(p.clone()); return this; }
}

const systems = new WeakMap<GameContext, Fx>();
export function getFx(ctx: GameContext): Fx {
  let f = systems.get(ctx);
  if (!f || f.disposed) { f = new Fx(ctx); systems.set(ctx, f); }
  return f;
}

/** Map the effect strengths used here (10-600) onto the engine's artistic 1-4 light range. */
const lightLevel = (i: number) => Math.min(4, 0.5 + Math.log2(1 + Math.max(0, i) / 10) * 0.65);

/** Advance an existing effect system from the engine clock when no runtime drives it. */
export function updateFx(ctx: GameContext, dt: number) {
  const f = systems.get(ctx);
  if (!f || f.disposed) return;
  f.external = true;
  if (!f.driven) f.update(dt);
}
/** Optional extras exposed by the real renderer. */
interface RenderExtras { lighting?: { exposure?: number }; exposureBias?: number; depthTexture?: THREE.Texture }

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
  private debrisSets: THREE.InstancedMesh[];
  private lights = 0;
  private cracks: Live[] = [];
  private scratch = Array.from({ length: 64 }, () => V());
  /** Drivers: the fx clock advances once per frame no matter who calls. */
  private driver: object | null = null;
  private lastCtx = -1;
  private frameSeen = false;
  muted = false;
  external = false;
  private screenFx: ScreenFx | null = null;
  private weather: { saved: NonNullable<GameContext['render']['weather']> | undefined; n: number } | null = null;

  constructor(public ctx: GameContext) {
    this.q = QUALITY[ctx.quality] ?? QUALITY.high;
    assets.load();
    const F = assets.flips;
    this.grab.enabled = ctx.quality !== 'low';
    this.grab.hostDepth = () => (ctx.render as RenderExtras | undefined)?.depthTexture;
    this.shared = { uTime: { value: 0 }, uNoise: { value: makeNoise(512) }, uSmoke: F.smoke, uWisp: F.wisp, uBurst: F.burst, uExpl: F.explosion, uPlasma: F.plasma, uPlasma2: F.plasma2,
      uSun: { value: V(0.4, 0.8, 0.3).normalize() }, uSunCol: { value: new THREE.Color(1.5, 1.35, 1.2) }, uAmb: { value: new THREE.Color(0.42, 0.46, 0.55) }, uGain: { value: 1 }, ...this.grab.uniforms };
    this.add = new ParticlePool(this.q.cap, true, this.shared);
    this.smoke = new ParticlePool(Math.floor(this.q.cap / 6), false, this.shared);
    this.glowB = new Batch(24000, true, this.shared);
    this.darkB = new Batch(8000, false, this.shared);
    const mk = (g: THREE.BufferGeometry, m: THREE.Material) => { const im = new THREE.InstancedMesh(g, m, this.q.debris); im.count = 0; im.frustumCulled = false; im.castShadow = ctx.quality !== 'low'; im.receiveShadow = true; im.instanceMatrix.setUsage(THREE.DynamicDrawUsage); return im; };
    this.debrisSets = [mk(geo('chip'), assets.concrete), mk(geo('chip2'), assets.rubble), mk(geo('chip'), assets.brick), mk(assets.pebble, assets.pebbleMat)];
    assets.onRocks(() => { this.debrisSets[3].geometry = assets.pebble; this.debrisSets[3].material = assets.pebbleMat; });
    for (const m of [this.add.mesh, this.smoke.mesh, this.glowB.mesh, this.darkB.mesh]) m.onBeforeRender = (rd, _s, cam) => { if (cam === this.ctx.camera) this.grab.syncDepth(rd, cam); };
    this.root.name = 'powersB.fx';
    this.root.add(this.smoke.mesh, this.darkB.mesh, this.add.mesh, this.glowB.mesh, ...this.debrisSets);
    // Fallback clock for previews, where no PowerRuntime drives us.
    const sentinel = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true }));
    sentinel.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
    sentinel.frustumCulled = false; sentinel.renderOrder = -1000; sentinel.name = 'powersB.clock';
    let last = performance.now();
    sentinel.onBeforeRender = () => {
      const now = performance.now(), wall = (now - last) / 1000;
      if (wall < 0.004 && this.frameSeen) return;
      last = now; this.frameSeen = true;
      if (this.driver || this.external) return;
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
  get driven() { return !!this.driver; }
  undrive(owner: object) { if (this.driver === owner) { this.driver = null; this.lastCtx = this.ctx.time; } }

  n(count: number) { const c = count * this.q.n; return Math.floor(c) + (Math.random() < c % 1 ? 1 : 0); }

  update(dt: number) {
    this.time += dt;
    this.shared.uTime.value = this.time;
    this.add.time = this.smoke.time = this.time;
    const ru = this.ctx.render?.uniforms as (GameContext['render']['uniforms'] & { skyFill?: { value: THREE.Color } }) | undefined;
    const rx = this.ctx.render as RenderExtras | undefined, exposure = rx?.lighting?.exposure;
    if (exposure && exposure > 0) {
      // Keep emissive effects at a steady apparent brightness across the day.
      this.shared.uGain.value = clamp(0.9 / (exposure * (rx!.exposureBias ?? 1)), 0.5, 1.7);
    }
    if (ru?.skyFill?.value && ru.sunColor?.value && ru.sunDir?.value) {
      // Engine sun color carries intensity (about 5-6.6 by day) and drops under cloud.
      this.shared.uSun.value.copy(ru.sunDir.value).normalize();
      desat((this.shared.uSunCol.value as THREE.Color).copy(ru.sunColor.value).multiplyScalar(0.25), 0.25);
      (this.shared.uAmb.value as THREE.Color).copy(ru.skyFill.value).multiplyScalar(0.42);
    } else if (ru?.sunDir?.value && ru.sunDir.value.lengthSq() > 0.5) {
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
    }
    if (ts.some((t) => t.dead)) this.tasks = ts.filter((t) => !t.dead);
    for (const tr of this.trails) {
      if (tr.alive) {
        if (dt > 0 && tr.pts[0] && (tr.pts.length < 2 || tr.pts[1].distanceToSquared(tr.head) > 0.01)) tr.pts.unshift(tr.head.clone());
        else if (tr.pts[0]) tr.pts[0].copy(tr.head);
        if (tr.pts.length > tr.len) tr.pts.length = tr.len;
      } else { tr.fade -= dt * 5; if (tr.pts.length > 2) tr.pts.pop(); }
      const w = tr.width, f = Math.max(0, tr.fade);
      if (tr.dark) this.darkB.ribbon(tr.pts, (s) => w * (0.6 + s), tr.color, (s) => (1 - s) * f * 0.45, tr.style);
      else this.glowB.ribbon(tr.pts, (s) => w * (1 - s), tr.color, (s) => (1 - s) * f, tr.style);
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
    const g = o.geo ? (typeof o.geo === 'string' ? geo(o.geo) : o.geo) : geo(def.geo);
    if (!m) {
      const mat = new THREE.ShaderMaterial({
        vertexShader: def.vert || MESH_VERT, fragmentShader: def.frag,
        defines: { ...(def.blend === 'add' ? { ADD: 1 } : { PREMUL: 1 }), STEPS: this.q.n < 0.5 ? 48 : 90, STEPK: this.q.n < 0.5 ? '1.8' : '1.0' },
        uniforms: { ...this.shared, uA: { value: new THREE.Color() }, uB: { value: new THREE.Color() }, uAlpha: { value: 1 }, uT: { value: 0 }, uLife: { value: 0 }, uSeed: { value: 0 }, uPower: { value: 1 }, uParam: { value: 0 }, uWobble: { value: 0 } },
        transparent: true, depthWrite: false,
      });
      if (def.blend === 'add') mat.blending = THREE.AdditiveBlending;
      // Leave target alpha alone: the engine stores material data there.
      if (def.blend === 'premul') { mat.blending = THREE.CustomBlending; mat.blendSrc = THREE.OneFactor; mat.blendDst = THREE.OneMinusSrcAlphaFactor; mat.blendSrcAlpha = THREE.ZeroFactor; mat.blendDstAlpha = THREE.OneFactor; }
      if (def.noDepth) mat.depthTest = false;
      mat.forceSinglePass = true;
      const mesh = new THREE.Mesh(g, mat); mesh.name = 'powersB.' + name;
      if (def.geo === 'quad') mesh.frustumCulled = false;
      if (def.refract) mesh.onBeforeRender = (rd, _s, cam) => this.grab.capture(rd, cam, this.ctx.camera);
      else mesh.onBeforeRender = (rd, _s, cam) => { if (cam === this.ctx.camera) this.grab.syncDepth(rd, cam); };
      m = new FxMesh(this, key, mesh);
    }
    m.dead = false;
    const me = m.mesh; me.geometry = g;
    me.material.side = o.side ?? (def.side === 'double' ? THREE.DoubleSide : def.side === 'back' ? THREE.BackSide : THREE.FrontSide);
    // Refraction draws before the city's smoke (order 5), which it would otherwise paint over.
    me.renderOrder = def.order ?? (def.refract ? 4 : def.geo === 'plane' ? 3 : def.blend === 'add' ? 10 : 7);
    me.position.set(0, 0, 0); me.quaternion.identity(); me.scale.setScalar(1); me.visible = true;
    if (o.at) me.position.copy(o.at);
    if (typeof o.scale === 'number') me.scale.setScalar(o.scale); else if (o.scale) me.scale.copy(o.scale);
    const u = m.u;
    u.uA.value.set(o.a ?? 0xffffff); u.uB.value.set(o.b ?? o.a ?? 0xffffff);
    u.uAlpha.value = 1; u.uT.value = 0; u.uLife.value = 0; u.uSeed.value = Math.random() * 10;
    u.uPower.value = (o.power ?? 2) * 0.6; u.uParam.value = o.param ?? (name === 'grid' || name === 'vortex' || name === 'pillar' ? 1 : 0); u.uWobble.value = o.wobble ?? 0;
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

  /** Wake behind a fast body: dust for pure force, light otherwise. */
  wake(c: Pal, width: number, len = 14) { return c.kinetic ? this.trail(DUSTC, width, len, 'smoke', true) : this.trail(c.glow, width, len, 'energy'); }

  // ---------- particles ----------
  emit(e: Emit) { this.add.emit(e); }
  puff(e: Emit) { this.smoke.emit({ shape: 'smoke', spin: rand(-0.4, 0.4), ...e }); }

  burst(p: THREE.Vector3, c: Pal, o: BurstOpts = {}) {
    const shape = o.shape ?? 'spark', soft = shape === 'wisp' || shape === 'glow';
    if (c.kinetic && !o.color) { const v = V(); for (let i = 0, k = this.n((o.n ?? 24) * 0.8); i < k; i++) { randDir(v); if (o.flat) { v.y *= 0.1; } if (o.dir) v.multiplyScalar(o.spread ?? 0.5).add(o.dir).normalize(); v.multiplyScalar((o.speed ?? 10) * rand(0.3, 1.1)); v.y += o.up ?? 0; this.smoke.emit({ p, v, color: GRIT, size: 0.02 + (o.size ?? 0.1) * 0.2, life: (o.life ?? 0.6) * rand(0.6, 1.4), shape: 'streak', stretch: 0.025, drag: o.drag ?? 2, grav: o.grav ?? 8, alpha: 0.75 }); } return; }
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
      if (c.kinetic) this.smoke.emit({ p: q, v: d.multiplyScalar(-r / l), color: GRIT, size: 0.02 + size * 0.25, life: l, shape: 'streak', stretch: 0.03, alpha: 0.7 });
      else this.add.emit({ p: q, v: d.multiplyScalar(-r / l), color: c.glow2, color2: c.hot, size: size * 0.25, size2: size * 0.6, life: l, shape: 'spark', stretch: 0.04 });
    }
  }
  dust(p: THREE.Vector3, radius: number, n = 14, color: THREE.ColorRepresentation = 0x8f857a, o: { rise?: number; life?: number; size?: number; alpha?: number } = {}) {
    const k = this.n(n * 0.7), col = new THREE.Color(color).multiplyScalar(1.5), q = V(), v = V();
    for (let i = 0; i < k; i++) {
      const a = rand(0, 6.283), s = Math.min(9, (o.size ?? radius * 0.4)) * rand(0.7, 1.3);
      q.set(p.x + Math.cos(a) * radius * 0.25, p.y + s * 0.45, p.z + Math.sin(a) * radius * 0.25);
      const sp = radius * rand(1.0, 2.6);
      v.set(Math.cos(a) * sp, (o.rise ?? 1) * rand(0.3, 1.8), Math.sin(a) * sp);
      this.puff({ p: q, v, color: col, size: s * 0.6, size2: s * 1.6, life: (o.life ?? 2.2) * rand(0.8, 1.5), drag: 2.4, grav: -0.15, alpha: (o.alpha ?? 0.5) * 0.85, shape: i % 3 ? 'smoke' : 'haze' });
    }
  }
  smokePuff(p: THREE.Vector3, size: number, n = 6, color: THREE.ColorRepresentation = 0x7d756c, o: { speed?: number; life?: number; rise?: number; alpha?: number; radius?: number; shape?: Shape } = {}) {
    const k = this.n(n), col = new THREE.Color(color).multiplyScalar(1.5), q = V(), v = V();
    for (let i = 0; i < k; i++) {
      randDir(v); q.copy(p).addScaledVector(v, (o.radius ?? size * 0.5) * Math.random());
      v.multiplyScalar((o.speed ?? 1.5) * rand(0.4, 1.2)); v.y += o.rise ?? 0.8;
      this.puff({ p: q, v, color: col, size: size * 0.8, size2: size * rand(1.3, 1.9), life: (o.life ?? 1.4) * rand(1, 1.6), drag: 1.8, alpha: o.alpha ?? 0.6, shape: o.shape ?? 'smoke' });
    }
  }
  /** Billowing one-shot dust/smoke explosion sprite. */
  billow(p: THREE.Vector3, size: number, n = 3, color: THREE.ColorRepresentation = 0x8a8076, life = 2.2, hot?: THREE.Color) {
    const col = new THREE.Color(color).multiplyScalar(1.6);
    for (let i = 0, k = Math.max(1, Math.min(6, this.n(n))); i < k; i++) {
      const d = i ? randDir().setY(Math.abs(rand(-0.2, 1))) : V();
      this.smoke.emit({ p: p.clone().addScaledVector(d, size * 0.5), v: d.multiplyScalar(size * 0.8), color: col, color2: hot ?? col, size: size * 1.1, size2: size * rand(1.5, 2), life: life * rand(0.9, 1.3), drag: 2, shape: hot ? 'blast' : 'burst', alpha: 0.9, delay: i * 0.04 });
    }
  }
  /** Ground impact: an upright plume of dust with a spreading skirt. */
  plume(p: THREE.Vector3, r: number, life = 2.4, color: THREE.ColorRepresentation = 0x8f857a, alpha = 0.9) {
    const col = new THREE.Color(color).multiplyScalar(1.5), s = Math.min(r, 22);
    this.smoke.emit({ p: _n.copy(p).setY(p.y + s * 0.55), v: V(0, s * 0.4, 0), color: col, size: s * 0.9, size2: s * 1.4, life, drag: 2, shape: 'burst', alpha: alpha * 0.85 });
    if (r > 2) this.dust(p, s, 6 + s, color, { life: life * 0.9 });
  }
  /** Dense spray of dark ejecta, as thrown by a ground blast. */
  ejecta(p: THREE.Vector3, r: number, n = 60, dir?: THREE.Vector3) {
    const v = V();
    for (let i = 0, k = this.n(n); i < k; i++) {
      randDir(v); v.y = Math.abs(v.y) * 1.4 + 0.3;
      if (dir) v.multiplyScalar(0.5).add(dir);
      v.normalize().multiplyScalar((6 + r * 2.5) * rand(0.4, 1.3));
      this.smoke.emit({ p, v, color: GRIT, size: rand(0.015, 0.04) * (1 + r * 0.25), life: rand(0.6, 1.4), grav: 18, drag: 0.8, shape: 'streak', stretch: 0.025, alpha: 0.85 });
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
        s: size * (0.25 + Math.pow(Math.random(), 2.5) * 1.5), life: (o.life ?? 3.5) * rand(0.7, 1.3), floor, pull: o.pull, flat: rand(0.5, 1), set: Math.floor(rand(0, 4)),
      });
      if (o.dir) this.chunks[this.chunks.length - 1].v.addScaledVector(o.dir, speed);
    }
  }
  floor(p: THREE.Vector3) { const w = this.ctx.world; return w?.floorHeight ? w.floorHeight(p.x, p.z, p.y + 1) : w?.groundHeight?.(p.x, p.z) ?? 0; }
  private stepDebris(dt: number) {
    let j = 0; const cnt = [0, 0, 0, 0];
    for (const c of this.chunks) {
      c.life -= dt; if (c.life <= 0) continue;
      if (c.pull) {
        _a.subVectors(c.pull, c.p); const d = _a.length();
        if (d < 0.6) continue;
        _a.divideScalar(d);
        c.v.multiplyScalar(1 - Math.min(1, dt * 1.5)).addScaledVector(_a, 40 * dt);
        c.v.x += -_a.z * 45 * dt; c.v.z += _a.x * 45 * dt;
        c.p.addScaledVector(c.v, dt); c.r.addScaledVector(c.w, dt);
        if (d < 4) c.s *= 1 - dt * 1.5;
      } else {
        c.v.y -= 22 * dt; c.p.addScaledVector(c.v, dt); c.r.addScaledVector(c.w, dt);
        if (c.p.y < c.floor + c.s * 0.4) { c.p.y = c.floor + c.s * 0.4; c.v.y *= -0.3; c.v.x *= 0.6; c.v.z *= 0.6; c.w.multiplyScalar(0.5); }
      }
      const s = c.s * Math.min(1, c.life * 2.5);
      _m.compose(c.p, _q.setFromEuler(_e.set(c.r.x, c.r.y, c.r.z)), _s.set(s, s * c.flat, s * (0.7 + c.flat * 0.4)));
      this.debrisSets[c.set].setMatrixAt(cnt[c.set]++, _m);
      this.chunks[j++] = c;
    }
    this.chunks.length = j;
    this.debrisSets.forEach((m, i) => { m.count = cnt[i]; if (j) m.instanceMatrix.needsUpdate = true; });
  }

  // ---------- light & camera ----------
  light(p: THREE.Vector3, c: THREE.ColorRepresentation, intensity: number, range: number, dur: number) {
    if (!this.ctx.render?.light || this.lights >= this.q.lights) return null;
    this.lights++;
    const at = p.clone(); at.y = Math.max(at.y, this.floor(at) + 1.5);
    const h = this.ctx.render.light(at, c, lightLevel(intensity), Math.min(range, 45), dur);
    let done = false;
    const release = () => { if (done) return; done = true; this.lights--; if (dur === Infinity) h.release(); };
    if (dur !== Infinity) this.anim(dur, () => {}, release);
    return { position: h.position, set: (i: number) => { h.intensity = lightLevel(i); }, release };
  }
  shake(i: number, d = 0.3) { if (!this.muted) this.ctx.cam?.shake(clamp(i), d); }
  get screen(): ScreenFx | null {
    const s = this.muted ? null : this.ctx.render?.fx;
    if (!s) return null;
    // The engine's flash and shockwave are strong, so cap them.
    return (this.screenFx ??= {
      flash: (c, k, d) => s.flash(c, Math.min(0.3, k * 0.6), Math.min(d, 0.6)),
      shockwave: (p, k, d, r) => s.shockwave(p, Math.min(0.55, k * 0.6), d, r),
      chromatic: (k, d) => s.chromatic(Math.min(0.6, k), d),
      speedLines: (k) => s.speedLines(k),
      desaturate: (k, d) => s.desaturate(k, d),
      tint: (c, k, d) => s.tint(c, k, d),
      hitStop: (d, k) => s.hitStop(d, k),
      slowMo: (k, d) => s.slowMo(k, d),
    });
  }
  /** Darken the sky. Overlapping requests share one saved state, restored when the last ends. */
  overcast(): () => void {
    const r = this.ctx.render;
    if (!r?.setWeather) return () => {};
    if (!this.weather) {
      this.weather = { saved: r.weather ? { ...r.weather } : undefined, n: 0 };
      r.setWeather({ overcast: Math.max(this.weather.saved?.overcast ?? 0, 0.6) }, 1);
    }
    const w = this.weather; w.n++;
    let done = false;
    return () => {
      if (done) return; done = true;
      if (--w.n > 0 || this.weather !== w) return;
      this.weather = null; r.setWeather(w.saved ?? {}, 2);
    };
  }
  sound(name: string, at?: THREE.Vector3, volume = 1, pitch = 1, duration?: number) { if (!this.muted) this.ctx.audio?.play(name, { at, volume, pitch, duration }); }

  // ---------- composite one-shots ----------
  flash(p: THREE.Vector3, c: Pal, size: number, dur = 0.25, style: keyof typeof SPRITE = 'flare') {
    if (c.kinetic) return;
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
    const m = this.temp('ring', { a: c.a, b: c.b, at: p, scale: radius * 1.15, power: c.kinetic ? 0 : power }, dur * 1.5);
    m.pos.y += 0.15;
    if (radius > 6) this.warp(_n.copy(p).setY(p.y + 1), radius, dur);
    return m;
  }
  /** Rolling wall of dust racing outward over the ground. */
  shockwall(p: THREE.Vector3, _c: Pal, radius: number, height: number, dur = 0.6) {
    const n = Math.min(36, this.n(10 + radius * 1.2)), s = Math.min(8, Math.max(height, radius * 0.12)), g = p.clone();
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283 + rand(-0.1, 0.1), d = V(Math.cos(a), 0, Math.sin(a));
      this.smoke.emit({ p: g.clone().addScaledVector(d, radius * 0.1).setY(g.y + s * 0.5), v: d.multiplyScalar(radius * 3.2 * rand(0.8, 1.1)).setY(1), color: DUSTC, size: s * 0.6, size2: s * rand(1.3, 1.9), life: dur + rand(1.2, 2), drag: 3.5, shape: i % 2 ? 'smoke' : 'haze', alpha: 0.4, spin: rand(-0.5, 0.5) });
    }
  }
  private stamp(src: THREE.MeshStandardMaterial, p: THREE.Vector3, radius: number, dur: number, normal?: THREE.Vector3) {
    if (this.cracks.length > 16) this.cracks[0].stop();
    const mat = src.clone(), me = new THREE.Mesh(geo('plane'), mat);
    me.position.copy(p); me.scale.setScalar(radius); me.receiveShadow = true; me.renderOrder = 2;
    if (normal) { me.quaternion.setFromUnitVectors(UP, normal); me.position.addScaledVector(normal, 0.08); } else me.position.y += 0.04;
    me.rotateY(rand(0, 6.28));
    this.root.add(me);
    const l = this.anim(dur + 3, (k, _dt, t) => { mat.opacity = Math.min(1, t * 8, (1 - k) * 5); }, () => { me.removeFromParent(); mat.dispose(); this.cracks.splice(this.cracks.indexOf(l), 1); });
    this.cracks.push(l);
  }
  /** Cracked (or, for energetic palettes, scorched) ground. */
  scorch(p: THREE.Vector3, c: Pal, radius: number, dur = 6) {
    const D = assets.decals;
    if (D) {
      const r = Math.min(radius, 14);
      if (!c.kinetic) this.stamp(D.scorch, p, r * 1.3, dur);
      if (c.kinetic || radius > 5) this.stamp(D.crack[radius > 3 ? 0 : 1], p, r * 1.35, dur);
      return null;
    }
    const m = this.temp('scorch', { a: c.a, b: c.b, at: p, scale: radius, power: c.kinetic ? 0 : 1.5 }, dur + 2);
    m.pos.y += 0.05 + Math.random() * 0.03; m.obj.rotation.y = rand(0, 6.28);
    return m;
  }
  /** Cracks spreading over a wall. */
  crackWall(p: THREE.Vector3, normal: THREE.Vector3, radius: number) { if (assets.decals) this.stamp(assets.decals.wall, p, Math.min(radius, 8), 8, normal); }
  shellPop(p: THREE.Vector3, c: Pal, r0: number, r1: number, dur = 0.4, kind: ShaderName = 'shell') {
    return this.temp(kind, { a: c.a, b: c.b, at: p, power: c.kinetic ? 0.3 : 2, wobble: 0.12 }, dur, (m, k) => { m.scale(lerp(r0, r1, easeOut(k))); m.alpha = 1 - k * k; });
  }
  decal(kind: ShaderName, p: THREE.Vector3, c: Pal, radius: number, dur: number, power = 2) {
    const m = this.temp(kind, { a: c.a, b: c.b, at: p, power: c.kinetic ? power * 0.12 : power }, dur, (mm, k, t) => {
      mm.scale(radius * (kind === 'frost' ? 1 : 0.6 + 0.4 * easeOut(t / 0.4)));
      mm.alpha = Math.min(1, t / 0.25, ((1 - k) * dur) / 0.6);
    });
    m.pos.y += 0.1 + Math.random() * 0.04;
    return m;
  }
  pillar(p: THREE.Vector3, c: Pal, radius: number, height: number, dur = 0.8) {
    return this.temp('pillar', { a: c.a, b: c.b, at: p, power: 2.5 }, dur, (m, k) => { const r = radius * (1 - easeIn(k) * 0.7) * (0.5 + easeOut(k * 5) * 0.5); m.scale(r + 0.01, height, r + 0.01); m.alpha = 1 - k; });
  }
  /** Branching electric arc between two points. */
  bolt(a: THREE.Vector3, b: THREE.Vector3, c: Pal, width = 0.25, dur = 0.25, jag = 0.12, branches = 1) {
    const A = a.clone(), B = b.clone(), L = A.distanceTo(B);
    let pts: { p: THREE.Vector3[]; w: number }[] = [], next = 0;
    const make = (s: THREE.Vector3, e: THREE.Vector3, amp: number, it: number) => {
      let out = [s.clone(), e.clone()], d = s.distanceTo(e) * amp * 1.3;
      for (let k = 0; k < it; k++) { const nx = [out[0]]; for (let i = 1; i < out.length; i++) nx.push(V().lerpVectors(out[i - 1], out[i], rand(0.4, 0.6)).add(randDir(_a).multiplyScalar(d * rand(0.3, 1))), out[i]); out = nx; d *= 0.58; }
      return out;
    };
    const fork = (src: THREE.Vector3[], depth: number, w: number, n: number) => {
      for (let i = 0; i < n; i++) {
        const j = Math.floor(rand(src.length * 0.1, src.length * 0.8)), s = src[j];
        const dir = V().subVectors(src[src.length - 1], src[0]).normalize().add(randDir().multiplyScalar(0.9)).normalize();
        const len = src[0].distanceTo(src[src.length - 1]) * rand(0.15, 0.4);
        const f = make(s, s.clone().addScaledVector(dir, len), jag * 1.3, depth ? 4 : 3);
        pts.push({ p: f, w });
        if (depth) fork(f, 0, w * 0.5, 2);
      }
    };
    this.anim(dur, (k, _dt, t) => {
      if (t >= next) {
        next = t + 0.09; const main = make(A, B, jag, L > 3 ? 6 : 4); pts = [{ p: main, w: 1 }];
        if (L > 2) fork(main, 1, 0.45, branches + 2);
      }
      const f = (1 - k * k) * rand(0.6, 1);
      for (const { p, w } of pts) {
        const W = Math.max(0.05, width) * w;
        if (w === 1) this.ribbon(p, W * 4, c.glow2, f * 0.06, 'soft');
        this.ribbon(p, w === 1 ? W : (q) => W * (1 - q * 0.85), c.hot, w === 1 ? f : (q) => f * (1 - q) * 0.8, 'bolt');
      }
    });
  }
  /** Flowing tether drawn for one frame. */
  tether(a: THREE.Vector3, b: THREE.Vector3, c: Pal, width = 0.15, sag = 0.5, alpha = 1, seed = 0, style: keyof typeof RIBBON = 'energy') {
    const t = this.time;
    for (let i = 0; i < 3; i++) {
      const sd = seed + i * 3.1;
      const pts = this.path(32, (s, o) => { o.lerpVectors(a, b, s); const w = Math.sin(s * Math.PI); o.y += w * sag; o.x += Math.sin(s * 9 - t * 8 + sd) * w * width * 2; o.z += Math.cos(s * 8 - t * 7 + sd) * w * width * 2; o.y += Math.sin(s * 13 - t * 11 + sd) * w * width; });
      if (c.kinetic) this.ribbon(pts, width * 1.5, DUSTC, alpha * 0.25, 'smoke', sd, true);
      else this.ribbon(pts, width * (i ? 0.5 : 1.6), i ? c.glow : c.glow2, alpha * (i ? 0.7 : 0.35), style, sd);
    }
  }
  /** One-shot beam. */
  beam(a: THREE.Vector3, b: THREE.Vector3, c: Pal, r: number, dur = 0.35) {
    const A = a.clone(), B = b.clone(), L = A.distanceTo(B);
    const outer = this.mesh('beam', { a: c.a, b: c.b, param: L, power: 3 });
    const inner = this.mesh('beam', { a: 0xffffff, b: c.a, param: L * 0.7, power: 4 });
    for (let i = 0, n = this.n(Math.min(16, L / 2)); i < n; i++) this.puff({ p: V().lerpVectors(A, B, Math.random()), v: randDir().multiplyScalar(1 + r * 2), color: SMOKE, size: r * 1.5, size2: r * 4, life: rand(0.8, 1.6), shape: 'haze', alpha: 0.2, drag: 2 });
    this.anim(dur, (k, _dt, t) => {
      const s = r * (k < 0.15 ? lerp(0.3, 1.2, k / 0.15) : lerp(1.2, 0, easeIn((k - 0.15) / 0.85))) + 0.001;
      outer.span(A, B, s * 1.2); inner.span(A, B, s * 0.25);
      this.sprite(A, r * 3, c.glow, 1 - k, 'flare', 0, 1.6); this.sprite(B, r * 4, c.glow, 1 - k, 'star', t);
    }, () => { outer.remove(); inner.remove(); });
  }
  slash(p: THREE.Vector3, dir: THREE.Vector3, c: Pal, size: number, roll = 0, dur = 0.25) {
    const m = this.temp('slash', { a: c.a, b: c.b, at: p, scale: size, power: c.kinetic ? 0.4 : 3 }, dur);
    m.obj.lookAt(_a.copy(p).sub(dir)); m.obj.rotateZ(roll);
    if (Math.random() < 0.5) m.obj.scale.x *= -1;
    return m;
  }
  /** Standard impact. size ~ radius in meters. */
  impact(p: THREE.Vector3, c: Pal, size = 1, normal?: THREE.Vector3) {
    if (c.kinetic) {
      this.ejecta(p, size, 16 + size * 12, normal);
      this.smokePuff(p, size * 0.9, 2 + size, 0x8a8076, { speed: 2.5 * size, life: 1.1, alpha: 0.45 });
      this.warp(p, size * 2.6, 0.35);
      return;
    }
    this.flash(p, c, size * 1.8, 0.18);
    this.burst(p, c, { n: 14 + size * 10, speed: 9 + size * 7, size: 0.05 + size * 0.025, life: 0.5, dir: normal, spread: 0.9, grav: 12, drag: 1.8 });
    this.emit({ p, color: c.glow, color2: c.glow2, size: size * 1.1, size2: size * 1.8, life: 0.35, shape: 'blast', alpha: 0.8 });
    this.smokePuff(p, size * 0.8, 2 + size, 0x77706a, { speed: 2.5 * size, life: 1.1, alpha: 0.35 });
    if (size >= 1.2) this.warp(p, size * 2.6, 0.35);
    this.light(p, c.a, 6 + size * 8, 6 + size * 5, 0.2);
  }
  /** Big layered explosion on the ground or in the air. */
  explode(p: THREE.Vector3, c: Pal, R: number, o: { ground?: boolean; quiet?: boolean; debris?: boolean } = {}) {
    const fl = this.floor(p), g = V(p.x, fl, p.z), grounded = o.ground ?? p.y - fl < R * 0.6;
    const ctr = grounded ? V(p.x, Math.max(p.y, fl + R * 0.25), p.z) : p.clone();
    this.warp(ctr, R * 2.6, 0.55);
    if (c.kinetic) {
      if (grounded) { this.plume(g, R * 1.2, 2.2 + R * 0.1); this.ejecta(g, R, 60 + R * 10); }
      this.billow(ctr, R * 0.7, 2 + R * 0.3, 0x8a8076, 1.8 + R * 0.12);
    } else {
      this.flash(ctr, c, R * 2, 0.3, 'star');
      for (let i = 0, n = Math.max(1, this.n(2 + R * 0.25)); i < n; i++) {
        const d = randDir(); if (grounded) d.y = Math.abs(d.y);
        this.emit({ p: ctr.clone().addScaledVector(d, R * 0.35 * Math.random()), v: d.multiplyScalar(R * 1.5), color: c.glow, color2: c.glow2, size: R * 0.6, size2: R * rand(0.9, 1.3), life: rand(0.45, 0.8), shape: 'blast', drag: 3, alpha: 0.6, delay: rand(0, 0.08) });
      }
      const hot = c.glow.clone().multiplyScalar(1.6);
      this.billow(ctr, R * 0.8, 2 + R * 0.3, 0x5a5550, 1.8 + R * 0.12, hot);
      this.burst(ctr, c, { n: 40 + R * 8, speed: 12 + R * 4, size: 0.08 + R * 0.012, life: 1.1, grav: 14, up: grounded ? R * 1.2 : 0, drag: 1.2 });
      this.burst(ctr, c, { n: 14 + R * 2, speed: R * 2.2, size: 0.14 + R * 0.02, life: 2, shape: 'ember', grav: -1, drag: 2 });
      this.light(V(ctr.x, ctr.y + R * 0.4 + 1, ctr.z), c.a, 80 + R * 30, R * 6 + 10, 0.6);
    }
    if (grounded) {
      this.ring(g, c, R * 2, 0.6);
      if (R > 3) this.shockwall(g, c, R * 1.5, R * 0.4, 0.6);
      this.scorch(g, c, R * 1.15, 6 + R * 0.4);
      this.dust(g, R * 1.2, 8 + R);
      if (o.debris !== false) this.debris(g, 10 + R * 3, 7 + R * 1.3, 0.12 + R * 0.04, { radius: R * 0.5, floor: fl });
    }
    if (!o.quiet) {
      const s = clamp(R / 14);
      this.shake(0.15 + s * 0.85, 0.3 + s);
      this.screen?.shockwave(ctr, 0.3 + s * 0.6, 0.5 + s * 0.5, R * 2.5);
      if (R > 5) { this.screen?.chromatic(0.2 + s * 0.5, 0.4 + s * 0.4); if (!c.kinetic) this.screen?.flash(c.a, 0.06 + s * 0.14, 0.25); }
      if (R > 8) this.screen?.hitStop(0.05 + s * 0.07);
      this.sound(c.kinetic && R <= 9 ? 'impact.heavy' : R > 9 ? 'explosion.large' : R > 4 ? 'explosion.medium' : 'explosion.small', ctr, 0.6 + s * 0.4);
    }
  }
  /** Ice spikes erupting from the ground. */
  spikes(p: THREE.Vector3, n: number, radius: number, height: number, dur = 1.2) {
    for (let i = 0; i < n; i++) {
      const a = rand(0, 6.283), r = i ? radius * Math.sqrt(Math.random()) : 0;
      const h = height * rand(0.5, 1.2) * (1 - (r / (radius + 0.01)) * 0.5);
      const obj = new THREE.Mesh(geo(i ? 'spike' : 'cluster'), assets.ice); obj.castShadow = true; this.root.add(obj);
      obj.position.set(p.x + Math.cos(a) * r, p.y - 0.2, p.z + Math.sin(a) * r);
      obj.rotation.set(Math.sin(a) * (r / radius) * 0.6, rand(0, 6), -Math.cos(a) * (r / radius) * 0.6); obj.scale.setScalar(0.001);
      const w = h * rand(0.8, 1.3), d = (r / (radius + 0.01)) * 0.2;
      this.anim(dur + d, (_k, _dt, t) => { const s = Math.max(0.001, easeOut((t - d) / 0.15) * (1 - easeIn((t - d - dur + 0.35) / 0.35))); obj.scale.set(w * s, h * s, w * s); }, () => obj.removeFromParent());
    }
  }

  get stats() { return { tasks: this.tasks.length, meshes: this.live.size, trails: this.trails.length, debris: this.chunks.length, lights: this.lights }; }
  clear() {
    const old = this.tasks; this.tasks = []; this.clearing = true;
    for (const t of old) if (!t.dead) { t.dead = true; t.end?.(); } this.clearing = false; for (const m of [...this.live]) m.remove();
    this.trails = []; this.chunks = []; this.add.clear(); this.smoke.clear(); this.lights = 0;
  }
  dispose() {
    this.clear(); this.disposed = true; this.root.removeFromParent();
    this.add.dispose(); this.smoke.dispose(); this.glowB.dispose(); this.darkB.dispose(); this.shared.uNoise.value.dispose(); this.grab.dispose();
  }
}
const _n = V();
const GRIT = new THREE.Color(0.16, 0.145, 0.13), SMOKE = new THREE.Color(0.5, 0.5, 0.52), DUSTC = new THREE.Color(0.45, 0.4, 0.35);
