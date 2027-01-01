import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import type { CalmInfo } from '@/core/calm';
import { Rocks, loadScans } from '@/powers/d/fx/rocks';
import { getFx as iceFx } from '@/powers/g/vfx/fx';
import { tex } from '../fx/assets';
import { getFx, type Fx } from '../fx/fx';
import { P, type Emit } from '../fx/particles';
import { SIM, type Puff } from '../fx/smoke';
import { Batch, R, S } from './batch';
import { HUE, TAU, UP, V, dir3, loadShared, out3, rr, sat, shared, type Hue } from './glsl';
import { bodies, Shape, type ShapeId, type ShapeOpts } from './shapes';
import { Sims } from './sims';

export interface Task { t: number; life: number; done: boolean; stop(): void }
interface Item extends Task { fn: (k: number, dt: number, t: number) => boolean | void; end?: () => void }
export interface Light { position: Vec3; intensity: number; release(): void }

export interface Sparks { n?: number; speed?: number; life?: number; size?: number; grav?: number; drag?: number; dir?: Vec3; spread?: number; up?: number; r?: number; flat?: boolean; i?: number; kind?: number; stretch?: number; inward?: boolean; vel?: Vec3; delay?: number; grow?: number }
export interface Cloud { v?: Vec3; s1?: number; life?: number; a?: number; c?: THREE.Color; drag?: number; rise?: number; floor?: number; delay?: number; sim?: number; aspect?: number; rot?: number; spin?: number; swirl?: number; c0?: Vec3; heat?: number; burn?: number }
export interface BoltOpts { w?: number; life?: number; jag?: number; forks?: number; i?: number; regen?: number; from?: () => Vec3; to?: () => Vec3; bow?: Vec3 }

const _e: Emit = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, s0: 1, s1: 1, r: 1, g: 1, b: 1, a: 1, drag: 0, grav: 0, kind: 0, stretch: 0, delay: 0 };
const _v = V(), _p = V(), _c = new THREE.Color();
export const DUST = new THREE.Color(0.3, 0.27, 0.24), VAPOR = new THREE.Color(0.85, 0.87, 0.9), SOOT = new THREE.Color(0.08, 0.075, 0.07);

/** A ribbon that follows a moving point. */
export class Trail {
  pts: { p: Vec3; t: number }[] = []; alive = true; head = V(); seed = rr(0, 9);
  constructor(private fx: SynFx, public h: Hue | THREE.Color, public w: number, public life: number, public st: number = R.FLOW, public a = 1, public grow = 0) {}
  push(p: Vec3) {
    this.head.copy(p);
    const l = this.pts[0];
    if (!l || l.p.distanceToSquared(p) > 0.09) { this.pts.unshift({ p: p.clone(), t: this.fx.time }); if (this.pts.length > 48) this.pts.pop(); }
    return this;
  }
  end() { this.alive = false; }
  draw() {
    const now = this.fx.time;
    while (this.pts.length && now - this.pts[this.pts.length - 1].t > this.life) this.pts.pop();
    if (!this.alive && this.pts.length < 2) return false;
    if (this.pts.length < 2) return true;
    const P2 = this.pts.map((q) => q.p), n = P2.length - 1;
    const age = (t: number) => sat((now - this.pts[Math.round(t * n)].t) / this.life);
    this.fx.b.ribbon(P2, (t) => this.w * (this.grow ? 0.6 + age(t) * this.grow : 1 - age(t) * 0.8), this.h, (t) => this.a * (1 - age(t)) * Math.min(1, t * 12 + 0.3), this.st, { seed: this.seed, speed: 0.6, tile: 0.6 / Math.max(0.5, this.w) });
    return true;
  }
}

/** Effects shared by the synergies of packs A and B. */
export class SynFx {
  root = new THREE.Group();
  base: Fx; b: Batch; sims: Sims;
  time = 0; q: number;
  cam = V();
  private items: Item[] = []; private trails: Trail[] = [];
  private pool = new Map<ShapeId, Shape[]>(); private projPool = new Map<ShapeId, Shape[]>(); private live = new Set<Shape>();
  private marks: Task[] = [];
  private _rocks: Rocks | null = null;
  private scratch = Array.from({ length: 96 }, () => V());
  private lights = 0;

  constructor(public ctx: GameContext) {
    loadShared(); tex('syn/marks.jpg', false, false);
    this.base = getFx(ctx); this.q = this.base.q;
    this.root.name = 'powersA.synfx';
    this.b = new Batch(this.q < 0.5 ? 16000 : 40000); this.sims = new Sims(this.root);
    this.root.add(this.b.mesh); this.base.root.add(this.root);
    // Ride the pack's clock so effects finish after their runtime is gone.
    let last = this.base.time;
    this.base.hooks.push(() => { const dt = this.base.time - last; last = this.base.time; if (dt > 0) this.update(dt); });
    const clear = this.base.clear.bind(this.base);
    this.base.clear = () => { this.clear(); clear(); };
  }
  get ph() { return this.base.phys; }
  get rocks() {
    if (!this._rocks) {
      void loadScans();
      this._rocks = new Rocks(Math.max(0.5, this.q), (x, y, z) => this.floor(x, y, z));
      this._rocks.onTrail = (r, s) => this.cloud(r.pos, 0.2 + s, { s1: 0.6 + s * 3, life: rr(0.5, 0.9), a: 0.2, c: r.glowAmt > 0.3 ? SOOT : DUST, heat: r.glowAmt > 0.3 ? 1 : 0, burn: 3 });
      this.root.add(this._rocks.group);
    }
    return this._rocks;
  }
  get ice() { return iceFx(this.ctx); }

  update(dt: number) {
    this.time += dt; shared.uTime.value = this.time;
    this.ctx.camera.getWorldPosition(this.cam);
    if (!this.items.length && !this.trails.length && !this.b.mesh.visible) { this.sims.update(dt, this.cam); this._rocks?.update(dt); return; }
    this.b.begin(this.ctx.camera);
    for (const s of this.live) s.u.uT.value += dt;
    if (this.live.size) this.maskBodies();
    const L = this.items;
    for (let i = 0; i < L.length; i++) {
      const it = L[i]; if (it.done) continue;
      it.t += dt; if (it.t < 0) continue;
      const k = it.life === Infinity ? 0 : Math.min(1, it.t / it.life);
      if (it.fn(k, dt, it.t) === false || it.t >= it.life) it.stop();
    }
    if (L.some((i) => i.done)) this.items = L.filter((i) => !i.done);
    if (this.trails.length) this.trails = this.trails.filter((t) => t.draw());
    this.b.end();
    this.sims.update(dt, this.cam); this._rocks?.update(dt);
  }
  private maskBodies() {
    const pl = this.ctx.player, B = bodies.value; let n = 0;
    if (pl) B[n++].set(pl.position.x, pl.position.y, pl.position.z, (pl.radius || 0.4) * 1.6);
    const list = pl && this.ctx.entities?.hostiles?.('player', pl.position, 45);
    if (list) for (const e of list) { if (n >= B.length) break; B[n++].set(e.position.x, e.position.y, e.position.z, Math.max(0.6, e.radius * 1.4)); }
    if (n < B.length) B[n].w = 0;
  }
  clearing = false;
  clear() {
    this.clearing = true;
    for (const it of [...this.items]) it.stop();
    this.clearing = false;
    this.items = []; this.trails = []; this.marks = [];
    for (const s of [...this.live]) this.free(s);
    this.sims.clear(); this._rocks?.clear(); this.b.begin(this.ctx.camera); this.b.end(); this.lights = 0;
  }

  // ---------- scheduling ----------
  anim(life: number, fn: Item['fn'], end?: () => void, delay = 0): Task {
    const it: Item = { t: -delay, life, done: false, fn, end, stop: () => { if (it.done) return; it.done = true; it.end?.(); } };
    this.items.push(it); return it;
  }
  after(s: number, fn: () => void) { return this.anim(s, () => {}, () => { if (!this.clearing) fn(); }); }
  n(c: number) { const v = c * this.q; return Math.floor(v) + (Math.random() < v % 1 ? 1 : 0); }

  // ---------- world ----------
  floor(x: number, y: number, z: number) { const w = this.ctx.world; if (!w?.floorHeight) return y; const f = w.floorHeight(x, z, y); return Number.isFinite(f) ? f : y; }
  ground(p: Vec3, o = V()) { return o.set(p.x, this.floor(p.x, p.y + 1.5, p.z), p.z); }
  /** True when a point lies in open air near the reference height. */
  open(p: Vec3, ref: number) {
    const b = this.ctx.world?.buildings?.at(p.x, p.z);
    if (b && b.topY > ref + 1.5 && b.baseY < ref + 3) return false;
    return Math.abs(p.y - ref) < 4;
  }
  /** Thin the destruction module's dust, fire and debris around a blast. Call before the damage. */
  calm(point: Vec3, radius: number, duration = 6, o: Partial<CalmInfo> = {}) {
    if (!this.base.quiet) this.ctx.events?.emitAny?.('destruction:calm', { point, radius, duration, ...o } satisfies CalmInfo);
  }
  /** Ground angle the camera looks along. */
  heading() {
    const e = this.ctx.camera.matrixWorld.elements;
    return Math.atan2(-e[10] + e[6] * 0.01, -e[8] + e[4] * 0.01);
  }
  /** How far open ground runs from `at` along angle `a`. */
  run(at: Vec3, a: number, max: number) {
    for (let d = 3; d <= max; d += 3) if (!this.open(this.ground(_p.set(at.x + Math.cos(a) * d, at.y, at.z + Math.sin(a) * d), _p), at.y)) return d - 3;
    return max;
  }
  /** Open ground in front of the camera, `d` metres from `at`, sliding along the street when a wall is in the way. */
  ahead(at: Vec3, d: number, spread = 0.9) {
    const a0 = this.heading() + rr(-spread, spread);
    for (let i = 0; i < 8; i++) {
      const a = a0 + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.3, q = this.ground(_v.set(at.x + Math.cos(a) * d, at.y, at.z + Math.sin(a) * d));
      if (this.open(q, at.y)) return q;
    }
    return this.ground(_v.set(at.x + Math.cos(a0) * d * 0.4, at.y, at.z + Math.sin(a0) * d * 0.4));
  }
  /** 0 close to the camera, so heavy smoke can be kept out of the view. */
  clearView(p: Vec3, r = 6) {
    const d = Math.hypot(p.x - this.cam.x, p.z - this.cam.z);
    return sat((d - r * 0.4) / r);
  }

  // ---------- shapes ----------
  shape(id: ShapeId, o: ShapeOpts = {}, proj = false) {
    const s = ((proj ? this.projPool : this.pool).get(id)?.pop() ?? new Shape(id, proj)).reset(o);
    if (this.lifted && s.mesh.renderOrder > 6) s.mesh.renderOrder += 10;
    this.live.add(s); this.root.add(s.mesh); return s;
  }
  private lifted = 0;
  /** Draw airborne effects over the smoke of collapsing buildings for a while. */
  overSmoke(life: number) {
    const set = (d: number) => { this.lifted += d; const on = this.lifted > 0; this.b.mesh.renderOrder = on ? 27 : 17; this.sims.over(on); };
    set(1); return this.anim(life, () => {}, () => set(-1));
  }
  free(s: Shape) {
    if (!this.live.delete(s)) return;
    s.mesh.removeFromParent();
    const pool = s.proj ? this.projPool : this.pool; let l = pool.get(s.id); if (!l) pool.set(s.id, (l = []));
    if (l.length < 16) l.push(s); else s.mesh.material.dispose();
  }
  temp(id: ShapeId, o: ShapeOpts, life: number, fn: (s: Shape, k: number, t: number, dt: number) => void, delay = 0) {
    const s = this.shape(id, o); fn(s, 0, 0, 0); if (delay) s.mesh.visible = false;
    const task = this.anim(life, (k, dt, t) => { s.mesh.visible = true; fn(s, k, t, dt); }, () => this.free(s), delay);
    return Object.assign(task, { s });
  }
  /** Lay a flat shape over the terrain. */
  decal(id: 'mark' | 'pool' | 'wave' | 'rift', at: Vec3, r: number, o: ShapeOpts, life: number, fn: (s: Shape, k: number, t: number) => void, delay = 0, dir?: Vec3, aspect = 1) {
    const g = this.ground(at), proj = shared.uDepthP.value.w > 0;
    if (dir && !proj) return this.anim(0, () => {});
    // With scene depth, marks are projected so they follow craters dug after they were laid.
    const d = proj ? null : this.ph.drape(g, r, 0.08);
    const s = d ? this.shape(id, { ...o, geo: d.geo, at: g, s: d.scale }) : this.shape(id, { ...o, at: g, s: [r, Math.min(5, 1.5 + r * 0.3), r * aspect] }, true);
    if (id === 'mark') s.x.w = sat((r - 6) / 12);
    if (d) s.pos.y += 0.06 + rr(0, 0.04);
    s.mesh.rotateY(dir ? Math.atan2(-dir.z, dir.x) : d ? d.rot : rr(0, TAU));
    fn(s, 0, 0); if (delay) s.mesh.visible = false;
    const task = this.anim(life, (k, _dt, t) => { s.mesh.visible = true; fn(s, k, t); }, () => {
      this.free(s); if (d) this.ph.dropDrape(d.geo); const i = this.marks.indexOf(task); if (i >= 0) this.marks.splice(i, 1);
    }, delay);
    if (id === 'mark' || id === 'pool') { this.marks.push(task); if (this.marks.length > 20) this.marks[0].stop(); }
    return task;
  }

  // ---------- drawing ----------
  path(n: number, f: (t: number, o: Vec3, i: number) => void) {
    n = Math.min(n, this.scratch.length); const out: Vec3[] = new Array(n);
    for (let i = 0; i < n; i++) { f(i / (n - 1), this.scratch[i], i); out[i] = this.scratch[i]; }
    return out;
  }
  trail(h: Hue | THREE.Color, w: number, life = 0.4, st: number = R.FLOW, a = 1, grow = 0) { const t = new Trail(this, h, w, life, st, a, grow); this.trails.push(t); return t; }
  flash(p: Vec3, h: Hue, size: number, life = 0.25, a = 1, st: number = S.FLARE) {
    const q = p.clone(), seed = rr(0, 9);
    // keep big flashes from washing out the whole view
    size = Math.min(size, Math.max(4, q.distanceTo(this.cam) * 0.45));
    this.anim(life, (k) => { this.b.sprite(q, size * (0.7 + out3(k) * 0.5), h, a * (1 - k) ** 2, st, seed, st === S.FLARE ? 1.5 : 1); });
  }

  /** Branching discharge. */
  bolt(a: Vec3, b: Vec3, h: Hue = HUE.volt, o: BoltOpts = {}) {
    const A = a.clone(), B = b.clone(), len = A.distanceTo(B); if (len < 0.05) return;
    const w = o.w ?? Math.min(1.6, 0.25 + len * 0.03), life = o.life ?? 0.3, jag = o.jag ?? 0.13, I = o.i ?? 1;
    let segs: { p: Vec3[]; w: number; main: boolean }[] = [], next = 0;
    const make = (s: Vec3, e: Vec3, depth: number, amp: number, bow?: Vec3) => {
      let pts = [s.clone(), e.clone()], d = s.distanceTo(e) * amp;
      for (let k = 0; k < depth; k++) {
        const nx = [pts[0]];
        for (let i = 1; i < pts.length; i++) nx.push(V().lerpVectors(pts[i - 1], pts[i], rr(0.35, 0.65)).addScaledVector(dir3(_v), d * rr(0.3, 1)), pts[i]);
        pts = nx; d *= 0.56;
      }
      if (bow) pts.forEach((p, i) => p.addScaledVector(bow, Math.sin((i / (pts.length - 1)) * Math.PI)));
      return pts;
    };
    const fork = (src: Vec3[], n: number, fw: number, depth: number) => {
      const L = src[0].distanceTo(src[src.length - 1]), dir = V().subVectors(src[src.length - 1], src[0]).normalize();
      for (let i = 0; i < n; i++) {
        const s = src[Math.floor(rr(0.08, 0.8) * src.length)];
        const e = s.clone().addScaledVector(dir.clone().addScaledVector(dir3(_v), 1.0).normalize(), L * rr(0.15, 0.4));
        const f = make(s, e, depth ? 5 : 4, jag * 1.5); segs.push({ p: f, w: fw, main: false });
        if (depth) fork(f, 2, fw * 0.6, 0);
      }
    };
    const build = () => {
      if (o.from) A.copy(o.from()); if (o.to) B.copy(o.to());
      const main = make(A, B, len > 25 ? 7 : len > 4 ? 6 : 4, jag, o.bow);
      segs = [{ p: main, w: 1, main: true }];
      fork(main, this.n(o.forks ?? (len > 25 ? 6 : len > 4 ? 2 : 0)), 0.5, len > 25 ? 1 : 0);
    };
    build(); next = o.regen ?? 1e9;
    this.anim(life, (k, _dt, t) => {
      if (t > next) { next = t + o.regen!; build(); }
      // return strokes along the same channel
      const pulse = o.regen ? rr(0.6, 1) : 0.35 + 0.9 * Math.exp(-((k * 3) % 1) * 4);
      const f = I * pulse * (o.regen ? Math.min(1, (1 - k) * 5) : 1 - k * k);
      for (const s of segs) {
        if (s.main) this.b.ribbon(s.p, w, h, f, R.BOLT);
        else this.b.ribbon(s.p, (q) => w * s.w * (1 - q * 0.8), h, (q) => f * (1 - q) * 0.9 * (o.regen ? 1 : 1 - k), R.BOLT, { minPx: 0.005 });
      }
    });
  }
  /** One-shot beam. */
  beam(a: Vec3, b: Vec3, h: Hue, w: number, life = 0.35, o: { helix?: number; i?: number } = {}) {
    const A = a.clone(), B = b.clone(), L = A.distanceTo(B), seed = rr(0, 9), I = o.i ?? 1;
    const d = V().subVectors(B, A).normalize(), t1 = V().crossVectors(d, Math.abs(d.y) > 0.9 ? V(1, 0, 0) : UP).normalize(), t2 = V().crossVectors(d, t1);
    const pts = Array.from({ length: 12 }, (_, i) => V().lerpVectors(A, B, i / 11));
    this.anim(life, (k, _dt, t) => {
      const s = (k < 0.12 ? k / 0.12 : (1 - (k - 0.12) / 0.88) ** 1.5), W = w * (0.3 + s * 0.9);
      this.b.ribbon(pts, W * 1.6, h, s * I, R.BEAM, { seed, speed: 4, tile: 0.5 / Math.max(0.5, w * 2) });
      for (let j = 0; j < (o.helix ?? 2); j++) {
        const hp = this.path(40, (q, p) => { const an = q * L * 0.5 / Math.max(0.6, w * 2) - t * 18 + j * 3.14, r = w * (1 + k * 2.5) * Math.sin(q * Math.PI) ** 0.5; p.lerpVectors(A, B, q).addScaledVector(t1, Math.cos(an) * r).addScaledVector(t2, Math.sin(an) * r); });
        this.b.ribbon(hp, w * 0.35, h, s * 0.8 * I, R.FILAMENT, { seed: seed + j, speed: 3 });
      }
      this.b.sprite(B, w * 5, h, s * I, S.CORE, seed); this.b.sprite(B, w * 7, h, s * 0.6 * I, S.FLARE, seed, 1.6);
    });
  }

  // ---------- particles ----------
  spark(p: Vec3, v: Vec3, c: THREE.Color, i: number, size: number, life: number, o: Partial<Emit> = {}) {
    const e = _e; e.x = p.x; e.y = p.y; e.z = p.z; e.vx = v.x; e.vy = v.y; e.vz = v.z;
    e.r = c.r * i; e.g = c.g * i; e.b = c.b * i; e.a = o.a ?? 1; e.s0 = size; e.s1 = o.s1 ?? size * 0.4; e.life = life;
    e.drag = o.drag ?? 1.5; e.grav = o.grav ?? 0; e.kind = o.kind ?? P.STREAK; e.stretch = o.stretch ?? 0.04; e.delay = o.delay ?? 0;
    this.base.add.emit(e);
  }
  sparks(p: Vec3, h: Hue, o: Sparks = {}) {
    const n = this.n(o.n ?? 20), sp = o.speed ?? 12, life = o.life ?? 0.6, size = o.size ?? 0.03, kind = o.kind ?? P.STREAK;
    for (let i = 0; i < n; i++) {
      dir3(_v);
      if (o.flat) { _v.y = rr(0, 0.15); _v.normalize(); }
      if (o.dir) _v.multiplyScalar(o.spread ?? 0.6).add(o.dir).normalize();
      _p.copy(p); if (o.r) _p.addScaledVector(_v, o.inward ? o.r : o.r * Math.random());
      const l = life * rr(0.5, 1.3);
      _v.multiplyScalar(o.inward ? -o.r! / l : sp * rr(0.3, 1.25));
      _v.y += (o.up ?? 0) * rr(0.5, 1.3); if (o.vel) _v.add(o.vel);
      const s = size * rr(0.6, 1.4);
      this.spark(_p, _v, i % 4 ? h.mid : _c.copy(h.mid).lerp(WHITE, 0.5), (o.i ?? 4) * rr(0.6, 1.3), s, l, { s1: s * (o.grow ?? 0.4), kind, drag: o.inward ? 0 : o.drag ?? 1.8, grav: o.inward ? 0 : o.grav ?? 12, stretch: o.stretch ?? 0.045, delay: o.delay ? rr(0, o.delay) : 0 });
    }
  }
  embers(p: Vec3, h: Hue, o: Sparks = {}) { this.sparks(p, h, { kind: P.EMBER, speed: 4, life: 1.8, size: 0.05, grav: -1.5, drag: 1.5, ...o }); }
  cloud(p: Vec3, s: number, o: Cloud = {}) {
    const c = o.c ?? DUST, v = rr(0.85, 1.12);
    const q: Partial<Puff> & { x: number; y: number; z: number } = { x: p.x, y: p.y, z: p.z, vx: o.v?.x ?? 0, vy: o.v?.y ?? 0, vz: o.v?.z ?? 0, s0: s, s1: o.s1 ?? s * 2, life: o.life ?? 2, a: o.a ?? 0.5,
      r: c.r * v, g: c.g * v, b: c.b * v, drag: o.drag ?? 2, rise: o.rise ?? 0.4, floor: o.floor, delay: o.delay, sim: o.sim, aspect: o.aspect, rot: o.rot, spin: o.spin, heat: o.heat, burn: o.burn };
    if (o.swirl && o.c0) { q.swirl = o.swirl; q.cx = o.c0.x; q.cz = o.c0.z; }
    this.ph.smoke.emit(q);
  }

  // ---------- feedback ----------
  light(p: Vec3, c: THREE.ColorRepresentation, i: number, range: number, dur: number): Light | null {
    if (!this.ctx.render?.light) return null;
    if (dur === Infinity && this.lights >= 3) return null;
    const at = p.clone(); at.y = Math.max(at.y, this.floor(at.x, at.y + 1, at.z) + 1.5);
    const l = this.ctx.render.light(at, c, Math.min(4, i), Math.min(45, range), dur);
    if (dur !== Infinity) return l;
    this.lights++; let done = false;
    return { position: l.position, get intensity() { return l.intensity; }, set intensity(v) { l.intensity = Math.min(4, v); }, release: () => { if (!done) { done = true; this.lights--; l.release(); } } };
  }
  /** Dim the daylight for a while. */
  dim(amount: number, life: number) {
    const r = this.ctx.render as (GameContext['render'] & { pushWeather?: (w: { overcast: number }, s: number) => (s?: number) => void }) | undefined;
    if (!r?.pushWeather) return null;
    const off = r.pushWeather({ overcast: amount }, 0.8);
    return this.anim(life, () => {}, () => off(1.5));
  }
}

const WHITE = new THREE.Color(1, 1, 1);
const reg = new WeakMap<object, SynFx>();
export function synFx(ctx: GameContext) { let f = reg.get(ctx); if (!f) reg.set(ctx, (f = new SynFx(ctx))); return f; }
export { P, R, S, SIM, HUE, TAU };
