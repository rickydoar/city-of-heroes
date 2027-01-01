import * as THREE from 'three';
import type { GameContext, ScreenFx } from '@/contracts';
import { Particles, type P, type Spr, type Shared } from './particles';
import { RibbonBatch, Trail, Bolt, STYLE, type TrailOpts, type BoltOpts, type RibbonStyle } from './ribbons';
import { Rocks, loadScans, type EruptOpts } from './rocks';
import { Shells, type ShellKind, type ShellOpts, type Shell } from './shells';
import { Decals, type DecalOpts } from './decals';
import { Distortion, type DistortKind, type DistortOpts } from './distort';
import { Ghosts } from './ghosts';
import { Chasms, type AddPostHook } from './chasm';
export type { Chasm } from './chasm';
import { QUALITY, v3, rnd, TAU, col, clamp, lerp, textures, uEmit, type Col, type V3 } from './util';
export * from './util';
export { rockGeometry, rockMaterial, stoneMaterial, rockMesh, loadScans } from './rocks';
export type { Rock, EruptOpts, RockShape, DebrisOpts } from './rocks';
export type { Shell, ShellOpts, ShellKind } from './shells';
export type { DecalOpts, Decal } from './decals';
export type { Ghost } from './ghosts';
export type { Trail, Bolt, P };

export const preloadFx = () => Promise.all([textures().ready, loadScans()]);

export interface Palette { core: Col; mid: Col; edge: Col }
export const PAL = {
  speed: { core: 0xfff4e0, mid: 0xffb45a, edge: 0xd8481e } as Palette,
  earth: { core: 0xf2e2c8, mid: 0xc8a478, edge: 0x6e5640 } as Palette,
  wind: { core: 0xf4f6f8, mid: 0xc4ccd4, edge: 0x80888f } as Palette,
  volt: { core: 0xe0ecff, mid: 0x6aa4ff, edge: 0x3a58d8 } as Palette,
  fire: { core: 0xffd9a0, mid: 0xff7a24, edge: 0xa82a08 } as Palette,
  shadow: { core: 0xcfc4e0, mid: 0x7a68a8, edge: 0x2a2040 } as Palette,
  gravity: { core: 0xe4e0f4, mid: 0x8c84c8, edge: 0x3a3470 } as Palette,
  rad: { core: 0xeaffd0, mid: 0x8fd04a, edge: 0x3c6a1a } as Palette,
};
export const DUST = 0x80756a, DUST_DARK = 0x4f4740, SMOKE = 0x2e2b29, VAPOR = 0xd8dadc;

export interface BurstOpts {
  n?: number; speed?: number | [number, number]; life?: number | [number, number]; size?: number | [number, number]; grow?: number;
  color?: Col; color1?: Col; pal?: Palette; hdr?: number; alpha?: number;
  dir?: V3; spread?: number; up?: number; flat?: boolean; radius?: number;
  drag?: number; grav?: number; spr?: Spr; stretch?: number; turb?: number; spin?: number; smoke?: boolean; delay?: number; inward?: boolean;
}
const rr = (v: number | [number, number] | undefined, d: number) => v === undefined ? d * rnd(0.7, 1.3) : typeof v === 'number' ? v * rnd(0.75, 1.25) : rnd(v[0], v[1]);

type Task = { t: number; fn: (dt: number, t: number) => boolean | void; dead?: boolean };
interface Strip { pts: V3[]; c: THREE.Color; c2?: THREE.Color; hdr: number; style: number; w: number; life: number; t: number; seed: number; taper: boolean }


/** Shared VFX service for pack D. One per GameContext. */
export class Fx {
  root = new THREE.Group();
  q: number;
  time = 0;
  u: Shared = { uTime: { value: 0 }, uSun: { value: v3(0.4, 0.6, 0.5).normalize() }, uSunCol: { value: new THREE.Color(1.3, 1.15, 1) }, uAmb: { value: new THREE.Color(0.42, 0.46, 0.52) }, uGlowP: { value: new THREE.Vector4() }, uGlowC: { value: new THREE.Color() } };
  private glowT = 0; private glowD = 1; private glowC = new THREE.Color();
  distortion: Distortion; chasms: Chasms;
  add: Particles; mix: Particles;
  ribbons: RibbonBatch; rocks: Rocks; shells: Shells; decals: Decals; ghosts: Ghosts;
  private trails: Trail[] = []; private bolts: Bolt[] = []; private strips: Strip[] = [];
  private tasks: Task[] = [];
  private lastCtx = -1;
  /** When true, screen/camera feedback is suppressed (previews). */
  quiet = false;
  stats = { emitted: 0 };

  constructor(public ctx: GameContext) {
    this.q = QUALITY[ctx.quality] ?? 1;
    textures();
    this.root.name = 'powersD.fx';
    this.add = new Particles(Math.round(9000 * this.q), true, this.u);
    this.mix = new Particles(Math.round(3000 * this.q), false, this.u);
    this.ribbons = new RibbonBatch(Math.round(24000 * Math.max(0.5, this.q)), this.u.uTime);
    this.rocks = new Rocks(this.q, (x, y, z) => this.floor(x, z, y));
    this.rocks.onTrail = (r, s) => {
      const hot = r.glowAmt > 0.3;
      this.s({ x: r.pos.x, y: r.pos.y, z: r.pos.z, vx: r.vel.x * 0.08, vy: r.vel.y * 0.08, vz: r.vel.z * 0.08, life: rnd(0.6, 1.2), size: 0.15 + s * 1.2, size1: 0.5 + s * 3.5, color: hot ? SMOKE : DUST_DARK, color1: hot ? SMOKE : DUST, alpha: 0.3, spr: 'smoke', drag: 2 });
      if (hot) this.p({ x: r.pos.x, y: r.pos.y, z: r.pos.z, life: 0.35, size: s * 1.8, size1: s, color: r.glow, hdr: 2.5, spr: 'fire' });
    };
    this.shells = new Shells(this.u);
    this.decals = new Decals(this.u, Math.round(128 * Math.max(0.5, this.q)));
    this.distortion = new Distortion(this.u.uTime); this.distortion.enabled = this.q >= 0.5;
    this.ghosts = new Ghosts(this.u.uTime, this.q < 0.5 ? 6 : 14);
    const hookR = ctx.render as (GameContext['render'] & { addPostHook?: AddPostHook }) | undefined;
    this.chasms = new Chasms(this.u, (p) => this.ground(p), hookR?.addPostHook ? (st, fn) => hookR.addPostHook!(st, fn) : undefined, (c) => { if (!this.quiet || c.r === 0) this.ctx.events?.emitAny('ground:cut', c); });
    this.root.add(this.chasms.group, this.distortion.group, this.decals.mesh, this.rocks.group, this.mix.mesh, this.shells.group, this.ghosts.group, this.add.mesh, this.ribbons.mesh);
    // Fallback driver for when no runtime ticks us (e.g. previews).
    const hook = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    hook.geometry.setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3));
    hook.frustumCulled = false; hook.renderOrder = -1000;
    hook.onBeforeRender = () => this.sync();
    this.root.add(hook);
    ctx.scene.add(this.root);
  }

  floor(x: number, z: number, y = 1e4) {
    const w = this.ctx.world; if (!w) return 0;
    const h = w.floorHeight(x, z, y);
    return Number.isFinite(h) ? h : w.groundHeight(x, z);
  }
  ground(p: V3, lift = 0) { return v3(p.x, this.floor(p.x, p.z, p.y + 2) + lift, p.z); }

  /** Advance to ctx.time once per frame. */
  sync() {
    const t = this.ctx.time;
    if (t === this.lastCtx) return;
    const dt = this.lastCtx < 0 ? 0.016 : clamp(t - this.lastCtx, 0, 0.1);
    this.lastCtx = t; this.update(dt);
  }
  update(dt: number) {
    this.time += dt; this.u.uTime.value = this.time;
    const un = this.ctx.render?.uniforms;
    const fill = (un as { skyFill?: { value: THREE.Color } } | undefined)?.skyFill?.value;
    if (un && fill && un.sunColor) {
      // Engine units are physical (sun ~5, Lambert / PI). Match them so effects sit in the scene.
      const ex = (this.ctx.render as { lighting?: { exposure?: number } }).lighting?.exposure;
      uEmit.value = ex ? clamp(0.9 / ex, 0.55, 1.6) : 1;
      if (un.sunDir.value.lengthSq() > 0.01) this.u.uSun.value.copy(un.sunDir.value).normalize();
      const sc = un.sunColor.value; const l = sc.r * 0.3 + sc.g * 0.59 + sc.b * 0.11;
      this.u.uSunCol.value.copy(sc).lerp(tmpC.setRGB(l, l, l), 0.35).multiplyScalar(0.24);
      this.u.uAmb.value.copy(fill).multiplyScalar(0.45).add(tmpC.copy(un.fogColor.value).multiplyScalar(0.1));
    } else if (un) {
      const night = clamp(un.night?.value ?? 0);
      if (un.sunDir?.value && un.sunDir.value.lengthSq() > 0.01) { this.u.uSun.value.copy(un.sunDir.value).normalize(); if (this.u.uSun.value.y < 0 && night < 0.5) this.u.uSun.value.negate(); }
      const sc = un.sunColor?.value; const m = sc ? Math.max(sc.r, sc.g, sc.b, 1e-3) : 1;
      if (sc) this.u.uSunCol.value.copy(sc).multiplyScalar(lerp(1.05, 0.12, night) / m);
      const fc = un.fogColor?.value;
      this.u.uAmb.value.setRGB(0.42, 0.46, 0.52);
      if (fc) { const fm = Math.max(fc.r, fc.g, fc.b, 1e-3); this.u.uAmb.value.lerp(tmpC.copy(fc).multiplyScalar(0.55 / fm), 0.5); }
      this.u.uAmb.value.multiplyScalar(lerp(1, 0.3, night));
    }
    if (this.glowT > 0) { this.glowT -= dt; const f = Math.max(0, this.glowT / this.glowD); this.u.uGlowC.value.copy(this.glowC).multiplyScalar(f * f); if (f <= 0) this.u.uGlowP.value.w = 0; }
    if (this.tasks.length) {
      const ts = this.tasks;
      for (let i = 0; i < ts.length; i++) { const k = ts[i]; if (k.dead) continue; k.t += dt; if (k.fn(dt, k.t) === false) k.dead = true; }
      this.tasks = this.tasks.filter((k) => !k.dead);
    }
    this.rocks.update(dt); this.shells.update(dt); this.decals.update(dt); this.ghosts.update(dt); this.distortion.update(dt); this.chasms.update(dt);
    const b = this.ribbons; b.begin();
    if (this.trails.length) this.trails = this.trails.filter((t) => t.update(dt, b, this.time));
    if (this.bolts.length) this.bolts = this.bolts.filter((t) => t.update(dt, b));
    if (this.strips.length) this.strips = this.strips.filter((s) => {
      s.t += dt; if (s.t >= s.life) return false; const f = 1 - s.t / s.life;
      b.strip(s.pts, s.pts.length, s.c, s.hdr, s.style, s.seed, (_i, u) => s.w * (0.4 + 0.6 * f) * (s.taper ? Math.sin(Math.PI * clamp(u, 0.02, 0.98)) : 1), () => f, s.c2);
      return true;
    });
    b.end();
    this.add.flush(this.time); this.mix.flush(this.time);
  }

  // ----- scheduling -----
  run(fn: (dt: number, t: number) => boolean | void) { const k: Task = { t: 0, fn }; this.tasks.push(k); return () => { k.dead = true; }; }
  during(dur: number, fn: (dt: number, f: number, t: number) => void, done?: () => void) {
    return this.run((dt, t) => { fn(dt, Math.min(1, t / dur), t); if (t >= dur) { done?.(); return false; } });
  }
  after(sec: number, fn: () => void) { return this.run((_dt, t) => { if (t >= sec) { fn(); return false; } }); }
  /** Frame-rate independent emission count. */
  n(count: number) { const c = count * this.q; const i = Math.floor(c); return i + (Math.random() < c - i ? 1 : 0); }

  // ----- primitives -----
  p(o: P, orbit?: { x: number; z: number; w: number }) { this.stats.emitted++; this.add.emit(this.time, o, orbit); }
  s(o: P, orbit?: { x: number; z: number; w: number }) { this.stats.emitted++; this.mix.emit(this.time, o, orbit); }

  burst(at: V3, o: BurstOpts = {}) {
    const n = o.n !== undefined && o.n < 2 ? this.n(o.n) : Math.max(1, this.n(o.n ?? 20));
    if (!n) return;
    const pal = o.pal; const spread = o.spread ?? 1; const rad = o.radius ?? 0;
    const floor = o.smoke || o.spr === 'fire' || o.spr === 'blast' ? this.floor(at.x, at.z, at.y + 1) : -1e5;
    const ax = at.x, ay = at.y, az = at.z;
    for (let i = 0; i < n; i++) {
      let x = rnd(-1, 1), y = rnd(-1, 1), z = rnd(-1, 1);
      if (o.flat) { const a = rnd(0, TAU); x = Math.cos(a); z = Math.sin(a); y = rnd(0, 0.12); }
      else { const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l; }
      if (o.dir) { x = o.dir.x + x * spread; y = o.dir.y + y * spread; z = o.dir.z + z * spread; const l = Math.hypot(x, y, z) || 1; x /= l; y /= l; z /= l; }
      if (o.up) y += o.up;
      const sp = rr(o.speed, 8), size = rr(o.size, 0.15), r = rad * Math.cbrt(Math.random());
      let px = ax + x * r, py = ay + y * r, pz = az + z * r;
      const life = rr(o.life, 0.6);
      let vx = x * sp, vy = y * sp, vz = z * sp;
      if (o.inward) { px = ax + x * rad; py = ay + y * rad; pz = az + z * rad; vx = -x * rad / life; vy = -y * rad / life; vz = -z * rad / life; }
      const c0 = o.color ?? (pal ? (i % 2 ? pal.mid : pal.core) : o.smoke ? DUST : 0xffffff);
      const P: P = {
        x: px, y: Math.max(py, floor + 0.05), z: pz, vx, vy, vz, life, size, size1: size * (o.grow ?? (o.smoke ? 2.5 : 0.3)),
        color: c0, color1: o.color1 ?? pal?.edge ?? c0,
        hdr: o.hdr ?? (o.smoke ? 1 : 3), alpha: o.alpha ?? (o.smoke ? 0.5 : 1), drag: o.drag ?? (o.inward ? 0.01 : 2.5), grav: o.grav ?? 0,
        spr: o.spr ?? (o.smoke ? 'smoke' : 'core'), stretch: o.stretch, turb: o.turb, spin: o.spin ?? (o.smoke ? rnd(-0.6, 0.6) : o.spr === 'flame' || o.spr === 'fire' ? rnd(-1.5, 1.5) : 0), delay: o.delay, floor,
      };
      if (o.smoke && P.spr === 'billow' && i % 3 === 2) { P.spr = 'wisp'; P.size1! *= 1.3; }
      if (o.smoke) this.s(P); else this.p(P);
    }
  }
  sparks(at: V3, pal: Palette, n = 20, speed = 14, o: BurstOpts = {}) { this.burst(at, { n, speed: [speed * 0.3, speed * 1.3], pal, life: [0.2, 0.7], size: [0.012, 0.03], grow: 0.6, stretch: 0.035, spr: 'streak', grav: 12, drag: 1.2, hdr: 8, ...o }); }
  embers(at: V3, pal: Palette, n = 20, speed = 4, o: BurstOpts = {}) { this.burst(at, { n, speed, pal, life: [0.8, 2], size: [0.015, 0.035], grow: 0.4, grav: -1.2, drag: 1.5, turb: 1.2, hdr: 7, spr: 'streak', stretch: 0.04, ...o }); }
  dust(at: V3, n = 10, speed = 5, size = 1.2, o: BurstOpts = {}) { this.burst(at, { n, speed: [speed * 0.3, speed * 1.2], size: [size * 0.5, size * 1.6], smoke: true, spr: 'billow', life: [1.8, 3.6], drag: 2.4, grav: -0.35, up: 0.35, alpha: 0.5, color: DUST, radius: size * 0.5, grow: 2.6, turb: 0.3, ...o }); }
  dustRing(at: V3, radius: number, n = 24, size = 1.5, o: BurstOpts = {}) { this.burst(v3(at.x, at.y + size * 0.35, at.z), { n, speed: [radius * 1.0, radius * 2.6], size: [size * 0.6, size * 1.3], smoke: true, spr: 'billow', flat: true, life: [1.8, 3.8], drag: 2.4, grav: -0.3, alpha: 0.5, color: DUST, radius: radius * 0.25, grow: 2.8, turb: 0.25, ...o }); }
  /** Jets of soil and grit thrown up by an impact. */
  ejecta(at: V3, n = 12, speed = 10, size = 1, o: BurstOpts = {}) {
    this.burst(at, { n: n * 0.7, speed: [speed * 0.4, speed * 1.1], size: [size * 0.35, size * 0.7], smoke: true, spr: 'wisp', dir: UP_, spread: 0.8, life: [0.6, 1.2], drag: 2, grav: 8, grow: 3.4, alpha: 0.5, color: DUST_DARK, color1: DUST, stretch: 0.04, ...o });
    this.burst(at, { n: n * 1.5, speed: [speed * 0.4, speed * 1.1], size: [0.02, 0.06 * Math.min(2, Math.max(1, size))], smoke: true, spr: 'chip', spread: 0.9, life: [0.6, 1.1], drag: 0.6, grav: 22, grow: 1, alpha: 1, color: 0x4a423a, spin: 10, dir: o.dir ?? UP_, radius: o.radius, delay: o.delay });
  }
  vapor(at: V3, n = 8, speed = 6, size = 1, o: BurstOpts = {}) { this.burst(at, { n, speed, size, smoke: true, spr: 'wisp', life: [0.5, 1.1], drag: 3.5, grow: 2.6, alpha: 0.35, color: VAPOR, ...o }); }
  flames(at: V3, pal: Palette, n = 10, speed = 4, size = 0.8, o: BurstOpts = {}) { this.burst(at, { n, speed, size, color: pal.mid, color1: pal.edge, spr: 'fire', life: [0.45, 1.0], grow: 1.7, grav: -5, drag: 2.2, hdr: 2.5, radius: size * 0.5, ...o }); }
  smoke(at: V3, n = 6, speed = 3, size = 1.5, o: BurstOpts = {}) { this.burst(at, { n, speed, size, smoke: true, spr: 'smoke', life: [2, 4], drag: 1.5, grav: -1.5, grow: 3, alpha: 0.6, color: SMOKE, radius: size * 0.5, turb: 0.4, ...o }); }
  flash(at: V3, color: Col, size = 3, life = 0.2, hdr = 3) {
    this.p({ x: at.x, y: at.y, z: at.z, size, size1: size * 1.3, life, color, hdr: hdr * 0.6, spr: 'glow' });
    this.p({ x: at.x, y: at.y, z: at.z, size: size * 0.5, size1: size * 0.3, life: life * 0.6, color: 0xffffff, color1: color, hdr: hdr * 2, spr: 'core' });
  }
  fireball(at: V3, radius: number, pal: Palette = PAL.fire) {
    const g = this.floor(at.x, at.z, at.y + 1);
    this.p({ x: at.x, y: at.y + radius * 0.3, z: at.z, vy: radius * 0.5, size: radius * 1.1, size1: radius * 1.6, life: 1.1, color: pal.mid, color1: pal.edge, hdr: 2.2, hdr1: 1, spr: 'blast' });
    this.flames(at, pal, 5 + radius, radius * 2.2, radius * 0.45, { hdr: 2 });
    this.s({ x: at.x, y: at.y + radius * 0.5, z: at.z, vy: radius * 0.6, size: radius * 1.0, size1: radius * 1.8, life: 2.8, color: 0x4a4440, alpha: 0.9, spr: 'burst', delay: 0.15, floor: g });
    this.smoke(at, 5 + radius, radius, radius * 0.6, { delay: 0.3 });
    this.embers(at, pal, 20 + radius * 5, radius * 3, { grav: 3 });
    this.distort('wave', at, { size: radius * 0.5, size1: radius * 3.5, life: 0.6 });
    this.distort('haze', at, { size: radius * 1.6, life: 1.6, strength: 0.6 });
    this.light(v3(at.x, at.y + radius * 0.5, at.z), pal.mid, 20 + radius * 6, radius * 5, 0.9);
  }

  trail(o: TrailOpts) { const t = new Trail(o); this.trails.push(t); return t; }
  bolt(a: V3, b: V3, o: BoltOpts = {}) { if (this.bolts.length > 60 * this.q + 10) this.bolts.shift(); const k = new Bolt(a, b, o); this.bolts.push(k); return k; }
  streak(pts: V3[], o: { color?: Col; color2?: Col; width?: number; life?: number; hdr?: number; style?: RibbonStyle; taper?: boolean } = {}) {
    this.strips.push({ pts: pts.map((p) => p.clone()), c: col(o.color ?? 0xffffff), c2: o.color2 !== undefined ? col(o.color2) : undefined, hdr: o.hdr ?? 3, style: STYLE[o.style ?? 'energy'], w: o.width ?? 0.3, life: o.life ?? 0.4, t: 0, seed: Math.random(), taper: o.taper ?? true });
  }
  line(a: V3, b: V3, o: Parameters<Fx['streak']>[1] = {}) { const pts: V3[] = []; for (let i = 0; i <= 8; i++) pts.push(v3().lerpVectors(a, b, i / 8)); this.streak(pts, o); }
  /** Bundle of thin motion streaks between two points. */
  smear(a: V3, b: V3, pal: Palette, n = 6, radius = 0.6, life = 0.35) {
    for (let i = 0, m = Math.max(2, this.n(n)); i < m; i++) {
      const off = v3(rnd(-1, 1) * radius, rnd(-1, 1) * radius * 1.3, rnd(-1, 1) * radius);
      const s0 = v3().lerpVectors(a, b, rnd(0, 0.5)).add(off), s1 = v3().lerpVectors(a, b, rnd(0.6, 1)).addScaledVector(off, 0.7);
      const hot = i % 4 === 0;
      this.line(s0, s1, { color: hot ? pal.core : pal.mid, color2: pal.edge, width: (hot ? rnd(0.02, 0.05) : rnd(0.08, 0.25)) * (0.6 + radius), life: life * rnd(0.5, 1.4), hdr: hot ? rnd(3, 5) : rnd(0.5, 1.4), style: hot ? 'energy' : i % 2 ? 'wind' : 'energy' });
    }
  }

  distort(kind: DistortKind, at: V3, o: DistortOpts = {}) { return this.distortion.add(kind, at, o); }
  shell(kind: ShellKind, at: V3, o: ShellOpts = {}) { return this.shells.add(kind, at, o); }
  ring(at: V3, radius: number, pal: Palette, life = 0.5, o: ShellOpts = {}) { return this.shell('ring', at, { color: pal.core, color2: pal.mid, size: radius * 0.15, size1: radius * 1.2, life, hdr: 1.6, ...o }); }
  /** Pressure front: refraction plus a puff of condensation. */
  wave(at: V3, radius: number, life = 0.5, strength = 1) {
    this.distort('wave', at, { size: radius * 0.2, size1: radius * 1.25, life, strength });
    this.burst(at, { n: Math.min(30, 10 + radius), speed: [radius * 2.5, radius * 4], size: [Math.min(radius, 15) * 0.08, Math.min(radius, 15) * 0.14], grow: 2.2, smoke: true, spr: 'wisp', color: VAPOR, alpha: 0.12 * Math.min(strength, 1.2), life: [life * 0.8, life * 1.6], drag: 4, flat: true });
  }
  dome(at: V3, radius: number, pal: Palette, life = 0.5, o: ShellOpts = {}) { return this.shell('dome', at, { color: pal.core, color2: pal.mid, size: radius * 0.2, size1: radius, life, hdr: 1.8, erode: true, ...o }); }
  glowPool(at: V3, radius: number, color: Col, life = 0.6, hdr = 0.8) { return this.shell('disc', v3(at.x, at.y + 0.08, at.z), { color, size: radius, life, hdr, fadeOut: life }); }
  beam(a: V3, b: V3, r: number, pal: Palette, life = 0.4, o: ShellOpts = {}) { return this.shell('beam', a, { color: pal.core, color2: pal.mid, life, hdr: 2.5, rep: Math.max(1, a.distanceTo(b) / 8), ...o }).span(a, b, r); }
  pillar(at: V3, r: number, h: number, pal: Palette, life = 0.8, o: ShellOpts = {}) { return this.shell('pillar', at, { color: pal.core, color2: pal.mid, size: [r * 0.6, h], size1: [r * 1.2, h], life, hdr: 2.2, erode: true, ...o }); }
  slash(at: V3, dir: V3, r: number, pal: Palette, roll = rnd(-0.8, 0.8), life = 0.25) {
    const s = this.shell('slash', at, { color: pal.core, color2: pal.mid, size: r * 0.8, size1: r * 1.15, life, hdr: 2.5, fadeOut: life * 0.4 });
    s.mesh.rotation.set(Math.asin(clamp(dir.y, -1, 1)), Math.atan2(-dir.x, -dir.z), roll, 'YXZ');
    return s;
  }
  decal(at: V3, o: DecalOpts = {}) {
    if (o.normal) return this.decals.add(at.clone().addScaledVector(o.normal, 0.04), o);
    const g = this.ground(at, 0.05 + Math.random() * 0.03); const e = Math.max(1, (o.size ?? 3) * 0.6);
    // Tilt to the slope so large decals don't sink into hillsides.
    const hx = this.floor(g.x + e, g.z, g.y + 3) - this.floor(g.x - e, g.z, g.y + 3), hz = this.floor(g.x, g.z + e, g.y + 3) - this.floor(g.x, g.z - e, g.y + 3);
    if ((Math.abs(hx) > 0.02 || Math.abs(hz) > 0.02) && Math.abs(hx) < e * 1.5 && Math.abs(hz) < e * 1.5) return this.decals.add(g, { ...o, normal: v3(-hx, 2 * e, -hz).normalize() });
    return this.decals.add(g, o);
  }
  ghost(src: THREE.Object3D, o?: Parameters<Ghosts['snap']>[1]) { return this.ghosts.snap(src, o); }

  // ----- feedback -----
  light(at: V3, color: Col, intensity = 40, range = 14, dur = 0.35) {
    // the strongest recent light also scatters inside smoke
    if (isFinite(dur) && intensity >= 20) { this.u.uGlowP.value.set(at.x, at.y, at.z, range); this.glowC.copy(col(color)).multiplyScalar(Math.min(4, intensity / 15)); this.glowT = this.glowD = Math.max(dur, 0.15); }
    // Authored in the pack's own units; the engine expects 0.5-4 and normalizes by range.
    const p = at.clone(); const fl = this.floor(p.x, p.z, p.y + 1); if (p.y < fl + 1.5) p.y = fl + 1.5;
    return this.ctx.render?.light?.(p, color, clamp(0.5 + Math.log2(1 + intensity / 8) * 0.75, 0.5, 4), Math.min(range, 45), dur); }
  shake(i: number, d = 0.3) { if (!this.quiet) this.ctx.cam?.shake(clamp(i), d); }
  fov(deg: number, d = 0.4) { if (!this.quiet) this.ctx.cam?.fovKick(deg, d); }
  private screenFx: ScreenFx | null = null;
  get screen(): ScreenFx | null {
    const f = this.quiet ? null : this.ctx.render?.fx; if (!f) return null;
    return (this.screenFx ??= {
      flash: (c, s, d) => f.flash(c, Math.min(s, 0.3), Math.min(d, 0.5)),
      shockwave: (p, s, d, r) => f.shockwave(p, Math.min(s * 0.6, 0.55), d, r),
      chromatic: (s, d) => f.chromatic(s, d), speedLines: (s) => f.speedLines(s), desaturate: (a, d) => f.desaturate(a, d),
      tint: (c, a, d) => f.tint(c, a, d), hitStop: (d, s) => f.hitStop(d, s), slowMo: (s, d) => f.slowMo(s, d),
    });
  }
  sound(name: string, at?: V3, volume = 1, pitch = 1) { if (!this.quiet) this.ctx.audio?.play(name, { at, volume, pitch }); }

  // ----- composites -----
  /** Kinetic impact. k ~ 1 jab, 3 heavy, 8 ultimate. */
  impact(at: V3, pal: Palette, k = 1, o: { dir?: V3; ground?: boolean; quiet?: boolean } = {}) {
    const p = at.clone(); const g = this.ground(p);
    const onGround = o.ground ?? p.y - g.y < 1.5 + k * 0.6;
    this.flash(p, pal.mid, 0.7 * k + 0.4, 0.12 + k * 0.02, 2);
    this.sparks(p, pal, 8 + 10 * k, 9 + 5 * k, o.dir ? { dir: o.dir, spread: 0.8 } : {});
    this.vapor(p, 3 + 3 * k, 4 + 3 * k, 0.4 + 0.35 * k, o.dir ? { dir: o.dir, spread: 0.9 } : {});
    this.distort('wave', p, { size: 0.4 * k + 0.3, size1: 1.5 + k * 2.2, life: 0.3 + k * 0.05, strength: 0.6 + k * 0.15 });
    if (k >= 2.5) this.wave(p, 1.5 + k * 1.8, 0.4 + k * 0.05, 0.8);
    if (onGround) {
      if (k >= 1.2) this.dustRing(g, 1.5 + k * 2.5, 6 + 6 * k, 0.6 + k * 0.35);
      if (k >= 3) { this.decal(g, { kind: 'cracks', size: k * 1.6, life: 8 }); this.rocks.debris(g, 6 + 4 * k, 6 + 2 * k, 0.08 + 0.04 * k, { shape: 'block', radius: k * 0.6 }); }
      this.glowPool(g, 1.5 + k * 2, pal.mid, 0.3, 0.5);
    }
    this.light(p, pal.mid, 15 + 20 * k, 8 + 4 * k, 0.2 + k * 0.04);
    if (!o.quiet) {
      this.shake(0.08 + k * 0.1, 0.15 + k * 0.08);
      if (k >= 2) { this.screen?.shockwave(p, clamp(k / 6, 0.2, 1), 0.5, 4 + k * 4); this.screen?.chromatic(clamp(k / 10, 0.1, 0.6), 0.25); }
      if (k >= 6) this.screen?.flash(pal.core, 0.2, 0.3);
    }
  }

  /** Ground rupture: fractured earth, heaved paving, debris and rolling dust. `heat` only for fire synergies. */
  quake(at: V3, radius: number, o: { heat?: Palette; slabs?: number; debris?: number; quiet?: boolean; spikes?: number; dust?: number } = {}) {
    const g = this.ground(at); const k = radius / 4; const dk = o.dust ?? 1;
    const surf = this.ctx.world?.surfaceAt?.(g.x, g.z);
    const paved = !surf || surf === 'asphalt' || surf === 'concrete' || surf === 'brick';
    this.decal(g, { kind: 'cracks', size: radius * 1.15, life: 10 + k * 2, glow: o.heat?.mid, glowLife: 4 });
    this.rocks.debris(g, o.debris ?? 12 + 10 * k, 7 + 4 * k, 0.14 + 0.1 * k, { radius: radius * 0.4, glow: o.heat?.mid, glowAmt: 1.2, trail: 0.12 + 0.05 * Math.min(k, 3) });
    if (paved) this.rocks.debris(g, 5 + 5 * k, 6 + 3 * k, 0.15 + 0.1 * k, { radius: radius * 0.5, shape: 'plate' });
    this.ejecta(g, 8 + 6 * k, 8 + 5 * k, 0.8 + 0.6 * k, { radius: radius * 0.3 });
    this.dustRing(g, radius * 1.1, (10 + 9 * k) * dk, 0.8 + 0.7 * k);
    this.dust(g, (3 + 3 * k) * dk, 2 + 2 * k, 0.8 + 0.6 * k, { up: 0.6, radius: radius * 0.4, life: [2, 3.5] });
    for (let i = 0; i < 2 + Math.min(4, k * 1.5); i++) this.s({ x: g.x + rnd(-0.3, 0.3) * radius, y: g.y + radius * rnd(0.15, 0.4), z: g.z + rnd(-0.3, 0.3) * radius, vy: (1 + k) * rnd(0.8, 2), vx: rnd(-1, 1) * k, vz: rnd(-1, 1) * k, drag: 1, size: radius * 0.4, size1: radius * rnd(0.6, 0.85), life: rnd(2, 3), color: i % 2 ? DUST : 0x6e6358, color1: DUST, alpha: 0.75 * Math.min(1, dk), spr: 'burst', floor: g.y, delay: i * 0.04 });
    const slabs = this.n(o.slabs ?? 5 + 4 * k);
    for (let i = 0; i < slabs; i++) {
      const a = (i / slabs) * TAU + rnd(-0.3, 0.3), d = radius * rnd(0.3, 0.75);
      const p = this.ground(v3(g.x + Math.cos(a) * d, g.y, g.z + Math.sin(a) * d));
      const s = (0.45 + 0.5 * k) * rnd(0.6, 1.4);
      this.rocks.erupt(p, { shape: paved ? 'roadslab' : 'slab', width: s, height: s * (paved ? 1.2 : 1), dir: v3(Math.cos(a) * rnd(0.5, 1.3), 1, Math.sin(a) * rnd(0.5, 1.3)), hold: rnd(3, 5), sink: 1.2, delay: (d / radius) * 0.15, glow: o.heat?.mid, glowAmt: 1.5 });
    }
    const spikes = Math.round((o.spikes ?? 0) * Math.max(0.6, this.q));
    for (let i = 0; i < spikes; i++) {
      const a = (i / spikes) * TAU + rnd(-0.4, 0.4), d = radius * rnd(0.25, 0.85);
      this.spike(v3(g.x + Math.cos(a) * d, g.y, g.z + Math.sin(a) * d), (1.5 + 1.6 * k) * rnd(0.6, 1.4), { dir: v3(Math.cos(a) * 0.55, 1, Math.sin(a) * 0.55), delay: (d / radius) * 0.25, glow: o.heat?.mid, hold: rnd(2, 3.5) });
    }
    if (k > 0.8) this.distort('wave', v3(g.x, g.y + 1, g.z), { size: radius * 0.3, size1: radius * 1.8, life: 0.55, strength: 0.5 + k * 0.2 });
    if (o.heat) { this.embers(g, o.heat, 15 + 12 * k, 5 + 3 * k, { radius: radius * 0.5, up: 1 }); this.light(v3(g.x, g.y + 2, g.z), o.heat.mid, 40 + 30 * k, radius * 4, 1.5); }
    if (!o.quiet) {
      this.shake(0.15 + 0.15 * k, 0.3 + 0.15 * k);
      if (k > 1.5) this.screen?.shockwave(g, clamp(k / 5, 0.2, 1), 0.6, radius * 1.5);
      this.sound(k > 2 ? 'earth.quake' : 'earth.spike', g, Math.min(1, 0.6 + 0.1 * k));
    }
  }

  chasm(a: V3, b: V3, width: number, o?: Parameters<Chasms['add']>[3]) { return this.chasms.add(a, b, width, o); }

  /** Towering column of dust that keeps boiling upward. */
  plume(at: V3, radius: number, height: number, dur = 1.5, color: Col = DUST) {
    const g = this.ground(at);
    this.during(dur, (dt, f) => {
      for (let i = this.n(dt * 26 * (1 - f * 0.6)); i > 0; i--) {
        const a = rnd(0, TAU), r = radius * Math.sqrt(Math.random()) * 0.8, up = height * rnd(0.35, 1.1);
        this.s({ x: g.x + Math.cos(a) * r, y: g.y + radius * 0.3, z: g.z + Math.sin(a) * r, vx: Math.cos(a) * radius * rnd(0.3, 1.3), vy: up, vz: Math.sin(a) * radius * rnd(0.3, 1.3), drag: 1.1, grav: -1.5,
          life: rnd(3, 5.5), size: radius * rnd(0.4, 0.8), size1: radius * rnd(1.3, 2.4), color: Math.random() < 0.4 ? DUST_DARK : color, color1: color, alpha: 0.6, spr: i % 4 ? 'billow' : 'wisp', spin: rnd(-0.3, 0.3), turb: 1.0, floor: g.y });
      }
    });
  }

  /** Cluster of tall sheared crags bursting from one root. */
  crag(at: V3, h: number, o: { dir?: V3; hold?: number; n?: number; glow?: Col; delay?: number; onEnd?: (p: V3) => void } = {}) {
    const g = this.ground(at); const d = (o.dir ?? v3(rnd(-0.15, 0.15), 1, rnd(-0.15, 0.15))).clone().normalize(); const hold = o.hold ?? 3;
    const main = this.rocks.erupt(g, { shape: 'crag', height: h, width: h * rnd(0.9, 1.2), dir: d, rise: 0.25 + h * 0.012, hold, sink: 1.2, glow: o.glow, delay: o.delay, onEnd: o.onEnd });
    const n = o.n ?? 4;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd(0, 1.2), r = h * rnd(0.1, 0.2), hh = h * rnd(0.3, 0.7);
      this.rocks.erupt(v3(g.x + Math.cos(a) * r, g.y, g.z + Math.sin(a) * r), { shape: 'crag', height: hh, width: hh * rnd(1, 1.5), dir: v3(d.x + Math.cos(a) * 0.5, 1, d.z + Math.sin(a) * 0.5), rise: 0.3, hold: hold * rnd(0.8, 1.2), sink: 1, delay: (o.delay ?? 0) + rnd(0.03, 0.2), glow: o.glow });
    }
    return main;
  }

  /** A monolith of bedrock punching up, with satellite shards at its foot. */
  spike(at: V3, h: number, o: EruptOpts & { shatter?: boolean; cluster?: number } = {}) {
    const g = this.ground(at);
    const { shatter, cluster, ...e } = o;
    const hold = e.hold ?? 1.8;
    const r = this.rocks.erupt(g, { shape: 'spike', height: h, width: h * rnd(0.85, 1.25), hold, ...e, onEnd: shatter ? (p) => this.shatter(p, h * 0.3, e.glow) : e.onEnd });
    const nc = cluster ?? (h > 2.5 ? 2 : h > 1.2 ? 1 : 0);
    for (let i = 0; i < nc; i++) {
      const a = rnd(0, TAU), d = h * rnd(0.15, 0.28);
      const dir = v3(Math.cos(a) * 0.6 + (e.dir?.x ?? 0), 1, Math.sin(a) * 0.6 + (e.dir?.z ?? 0));
      this.rocks.erupt(v3(g.x + Math.cos(a) * d, g.y, g.z + Math.sin(a) * d), { shape: i % 2 ? 'boulder' : 'spike', height: i % 2 ? h * 0.16 : h * rnd(0.3, 0.5), dir, hold: hold * rnd(0.8, 1.1), delay: (e.delay ?? 0) + 0.05, glow: e.glow, glowAmt: e.glowAmt });
    }
    const go = () => {
      this.dust(g, 2 + h * 0.3, 2 + h * 0.6, 0.4 + h * 0.2);
      this.ejecta(g, 3 + h * 0.6, 5 + h * 1.5, 0.5 + h * 0.2);
      this.rocks.debris(g, 4 + h, 5 + h * 1.2, 0.07 + h * 0.035, { radius: h * 0.2, trail: h > 3 ? 0.15 : 0 });
    };
    if (e.delay) this.after(e.delay, go); else go();
    return r;
  }
  shatter(p: V3, size: number, glow?: Col, dir?: V3) {
    this.rocks.debris(p, 8 + size * 6, 5 + size * 3, size * 0.35, { radius: size * 0.6, glow, dir, spread: 1 });
    this.dust(p, 4 + size * 3, 2 + size * 2, 0.6 + size * 0.8, { radius: size * 0.6 });
    this.ejecta(p, 5, 6 + size * 2, 0.6 + size * 0.4, dir ? { dir } : {});
  }

  /** Dust devil / tornado built from layered volumes, orbiting dust and entrained debris. */
  vortex(at: V3, radius: number, height: number, o: { life?: number; dust?: Col; fire?: Palette; glow?: Palette; debris?: number } = {}) {
    const pos = at.clone(); const life = o.life ?? Infinity; const fire = o.fire, glow = o.fire ?? o.glow;
    const follow = (out: V3) => { out.copy(pos); };
    const layers: Shell[] = [];
    const dustC = col(o.dust ?? 0x7a6c5e), dark = dustC.clone().multiplyScalar(0.4);
    const L = (rs: number, hs: number, sp: number, extra: ShellOpts) => layers.push(this.shell('vortex', pos, { size: [radius * rs, height * hs], life, follow, fadeIn: 0.5, fadeOut: 0.8, scroll: [sp, -0.5], wobble: 0.18, ...extra }));
    L(0.6, 1, -1.5, { smoke: true, color: fire ? 0x3a302a : dustC, color2: fire ? 0x151210 : dark, alpha: fire ? 0.8 : 1.6 });
    L(0.72, 1, -1.2, { smoke: true, color: fire ? 0x3a302a : dustC, color2: fire ? 0x151210 : dark, alpha: fire ? 0.6 : 1.0, rep: 0.8 });
    L(0.9, 1.05, -1.0, { smoke: true, color: fire ? 0x4a403a : dustC, color2: fire ? 0x1c1816 : dark, alpha: fire ? 0.5 : 0.8, rep: 1.3 });
    if (this.q > 0.5) L(1.25, 0.6, -0.8, { smoke: true, color: dustC, color2: dark, alpha: 0.35 });
    if (glow) { L(0.7, 0.95, -1.3, { color: fire ? glow.mid : glow.core, color2: fire ? glow.edge : glow.mid, hdr: fire ? 1.3 : 1.0, alpha: 0.7 }); L(1.0, 0.8, -1.7, { color: glow.mid, color2: glow.edge, hdr: 0.9, alpha: 0.5 }); }
    const prof = (h: number) => radius * (0.28 + 0.72 * Math.pow(h, 1.5));
    const rocks = Array.from({ length: this.n(o.debris ?? 24) }, (_, i) => {
      const a0 = rnd(0, TAU), sp = rnd(3, 6), h0 = Math.random(), s = rnd(0.06, 0.3) * Math.sqrt(radius / 4), rr_ = rnd(0.9, 1.5);
      const r = this.rocks.add(i % 4 ? 'chunk' : 'plate', pos, s, (r, dt) => {
        const h = ((h0 + r.t * 0.15) % 1) * 0.8, a = a0 + r.t * sp, rad = prof(h) * rr_ + 0.5;
        r.pos.set(pos.x + Math.cos(a) * rad, pos.y + 0.3 + h * height, pos.z + Math.sin(a) * rad);
        r.quat.x += dt * 2; r.quat.y += dt; r.quat.normalize(); r.scale.setScalar(s * Math.min(1, Math.sin((h / 0.8) * Math.PI) * 3) + 0.001);
      }, true);
      if (fire) { r.glow.copy(col(fire.mid)); r.glowAmt = 3; }
      return r;
    });
    let t = 0, ended = false;
    const stop = this.run((dt) => {
      t += dt; if (t > life) { end(); return false; }
      const sc = radius / 5;
      for (let i = this.n(dt * 70); i > 0; i--) {
        const h = Math.random() ** 1.3 * 0.9, a = rnd(0, TAU), rad = prof(h) * rnd(0.7, 1.2);
        const x = pos.x + Math.cos(a) * rad, y = pos.y + h * height, z = pos.z + Math.sin(a) * rad;
        this.s({ x, y, z, vy: rnd(3, 8) * sc, vx: Math.cos(a) * 1.5, vz: Math.sin(a) * 1.5, life: rnd(0.8, 1.5), size: (1.0 + h * 2.2) * sc, size1: (2 + h * 3.5) * sc, color: fire ? SMOKE : i % 3 ? dustC : dark, alpha: (fire ? 0.25 : 0.5) * (1 - h * 0.5), spr: i % 2 ? 'wisp' : 'smoke', spin: 1.5, floor: pos.y }, { x: pos.x, z: pos.z, w: 4.5 - h * 2.5 });
        if (fire && i % 2) this.p({ x, y, z, vy: rnd(5, 11) * sc, life: rnd(0.5, 1), size: rnd(0.6, 1.2) * sc * (0.7 + h), size1: 2 * sc * (0.7 + h), spr: 'flame', color: fire.mid, color1: fire.edge, hdr: 1.3, spin: 2 }, { x: pos.x, z: pos.z, w: 5 - h * 2.5 });
        else if (glow && i % 2) this.p({ x, y, z, vy: 6, life: 0.6, size: 0.03, size1: 0.02, stretch: 0.08, spr: 'streak', color: glow.core, color1: glow.mid, hdr: 6 }, { x: pos.x, z: pos.z, w: 5 });
      }
      for (let i = this.n(dt * 18); i > 0; i--) {
        const a = rnd(0, TAU), rad = radius * rnd(0.3, 0.9);
        this.s({ x: pos.x + Math.cos(a) * rad, y: pos.y + rnd(0.3, 1.5) * sc, z: pos.z + Math.sin(a) * rad, vy: rnd(0.5, 3), vx: Math.cos(a) * 4 * sc, vz: Math.sin(a) * 4 * sc, life: rnd(1.2, 2.2), size: radius * 0.2, size1: radius * 0.55, color: fire ? 0x4a403a : dustC, alpha: 0.45, spin: 0.8, drag: 1, spr: 'billow', floor: pos.y }, { x: pos.x, z: pos.z, w: 2.5 });
      }
      if (fire) for (let i = this.n(dt * 30); i > 0; i--) { const a = rnd(0, TAU); this.p({ x: pos.x + Math.cos(a) * radius * 0.4, y: pos.y + rnd(0, height * 0.6), z: pos.z + Math.sin(a) * radius * 0.4, vy: rnd(6, 14), vx: Math.cos(a) * 5, vz: Math.sin(a) * 5, life: rnd(1, 2), size: 0.04, size1: 0.02, stretch: 0.05, spr: 'streak', color: fire.core, color1: fire.edge, hdr: 8 }, { x: pos.x, z: pos.z, w: 3 }); }
    });
    const end = () => {
      if (ended) return; ended = true; stop(); layers.forEach((l) => l.end(0.8));
      for (const r of rocks) { if (!r.alive) continue; r.vel.set((r.pos.x - pos.x) * 1.5, 4, (r.pos.z - pos.z) * 1.5); r.spin.set(5, 3, 4); this.rocks.ballistic(r, pos.y, 2.5); }
      this.dustRing(pos, radius * 1.5, 16, radius * 0.35, { color: dustC });
    };
    return { pos, end, layers };
  }

  get active() { return this.tasks.length + this.trails.length + this.bolts.length + this.strips.length + this.shells.list.length + this.rocks.count + this.ghosts.live.length; }
  clear() { this.tasks = []; this.trails = []; this.bolts = []; this.strips = []; this.add.clear(); this.mix.clear(); this.rocks.clear(); this.shells.clear(); this.decals.clear(); this.ghosts.clear(); this.distortion.clear(); this.chasms.clear(); }
  dispose() { this.clear(); for (const s of [this.add, this.mix, this.ribbons, this.rocks, this.shells, this.decals, this.ghosts, this.distortion, this.chasms]) s.dispose(); this.root.removeFromParent(); if (registry.get(this.ctx) === this) registry.delete(this.ctx); }
}
const tmpC = new THREE.Color();
const UP_ = v3(0, 1, 0);
const registry = new WeakMap<GameContext, Fx>();
/** Per-frame clock exported to the engine, so lingering effects finish after runtimes are disposed. */
export function updateFx(ctx: GameContext, _dt: number) { registry.get(ctx)?.sync(); }
export function getFx(ctx: GameContext): Fx {
  let f = registry.get(ctx);
  if (!f) { f = new Fx(ctx); registry.set(ctx, f); }
  if (f.root.parent !== ctx.scene) ctx.scene.add(f.root);
  return f;
}
