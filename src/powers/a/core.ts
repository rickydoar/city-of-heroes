import * as THREE from 'three';
import type {
  AbilityDef, BaseKitModifier, BaseKitStats, BaseMove, BaseMoveEvent, DamageInfo, DamageType, Entity, GameContext, GameEvents,
  HeroAnim, HeroSocket, LocomotionOverride, PowerDef, PowerId, PowerRuntime, Prop, SlotId, StatusEffect, StatusId, Vec3,
} from '@/contracts';
import { getFx, type Fx, type Pal, type Trail } from './fx/fx';
import { icon } from './icons';
import { hasDestruction, wallHits } from './building';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = V(0, 1, 0);
export const flat = (v: Vec3) => { const o = V(v.x, 0, v.z); return o.lengthSq() < 1e-6 ? V(0, 0, -1) : o.normalize(); };
export const yawOf = (d: Vec3) => Math.atan2(-d.x, -d.z);
export const fwd = (yaw: number) => V(-Math.sin(yaw), 0, -Math.cos(yaw));
export const mid = (e: Entity) => V(e.position.x, e.position.y + e.height * 0.55, e.position.z);
export const above = (p: Vec3, h: number) => V(p.x, p.y + h, p.z);
export const rand = (a = 0, b = 1) => a + (b - a) * Math.random();
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
export const around = (c: Vec3, r: number, a: number, h = 0) => V(c.x + Math.cos(a) * r, c.y + h, c.z + Math.sin(a) * r);
export const isProp = (o: Prop | Entity): o is Prop => 'launch' in o;

/** Shared cross-power state for one game context. */
export interface Shared { moveLock: number; scaleBy: Map<string, number>; speedLines: Map<string, number>; carried: Set<Entity>; fired: Set<string>; flying: boolean; seq: number; seatT?: number }
const sharedMap = new WeakMap<object, Shared>();
export function shared(ctx: GameContext): Shared {
  let s = sharedMap.get(ctx);
  if (!s) sharedMap.set(ctx, (s = { moveLock: 0, scaleBy: new Map(), speedLines: new Map(), carried: new Set(), fired: new Set(), flying: false, seq: 0 }));
  return s;
}

/**
 * City vehicles take six points of damage per point of destruction and have about 100 health.
 * Compress ordinary blows so they dent and shove traffic; only the heaviest still flatten it.
 */
const wreck = (d: number) => (d <= 0 ? 0 : d < 70 ? Math.min(d, 2 + d * 0.12) : Math.min(100, 10 + (d - 70) * 3));

export interface Hit { kb?: number; up?: number; st?: [StatusId, number, number?]; st2?: [StatusId, number, number?]; type?: DamageType; tags?: string[]; dir?: Vec3; from?: Vec3; id?: string }
export interface Aoe extends Hit { d?: number; fall?: number }

type MoveFn = (e: BaseMoveEvent) => void;

export class K {
  ctx: GameContext; p; fx: Fx; m: number; sh: Shared;
  s: Record<string, any> = {};
  private cds = new Map<string, number>();
  private before = new Map<string, MoveFn[]>(); private after = new Map<string, MoveFn[]>();
  private statFns: ((s: BaseKitStats) => void)[] = [];
  private animFns: ((m: BaseMove, step: number) => HeroAnim | null)[] = [];
  private unmod: (() => void) | null = null;
  private lastMove = new Map<string, number>();
  cur = '';
  dead = false;
  /** id of the talent currently being installed, used for trigger tracking */
  installing = '';

  constructor(public rt: PowerRuntime, public id: string, public type: DamageType, public pal: Pal) {
    this.ctx = rt.ctx; this.p = rt.player; this.fx = getFx(this.ctx); this.sh = shared(this.ctx);
    this.m = clamp(rt.mastery || 0, 0, 1);
    rt.state.powersA = this;
    rt.run(() => { this.fx.sync(); this.pollMoves(); });
    // Runs as a passive override so the correction lands before the city syncs its props.
    if (rt.powerId !== 'synergy') this.override(`${id}.seat`, 1000, (dt) => { this.seatHeld(dt); return false; });
    rt.onDispose(() => { this.dead = true; for (const f of [...this.cleanups]) f(); this.cleanups.clear(); this.unmod?.(); this.lines(0); this.scale(1); });
  }
  private cleanups = new Set<() => void>();
  cleanup(f: () => void) { this.cleanups.add(f); return () => { this.cleanups.delete(f); }; }
  get powerId(): PowerId | undefined { return this.rt.powerId === 'synergy' ? undefined : this.rt.powerId; }
  get t() { return this.ctx.time; }
  /** mastery-lerped value */
  lv(a: number, b: number) { return a + (b - a) * this.m; }

  has(n: string) { return this.rt.has(`${this.id}.${n}`); }
  /** True if the talent is owned; records that it triggered. */
  use(n: string) { const id = `${this.id}.${n}`; if (!this.rt.has(id)) return false; this.sh.fired.add(id); return true; }
  mark(id = this.installing) { if (id) this.sh.fired.add(id); }
  cd(key: string, sec: number) {
    const t = this.cds.get(key) ?? -1e9;
    if (this.t - t < sec && this.t >= t) return false;
    this.cds.set(key, this.t); return true;
  }
  /** use() gated by an internal cooldown */
  proc(n: string, sec: number) { return this.has(n) && this.cd(n, sec) && this.use(n); }

  // ---------- scheduling ----------
  run(fn: (dt: number, t: number) => boolean | void) { return this.rt.run(fn); }
  wait(s: number, fn: () => void) { return this.rt.after(s, fn); }
  /** Run fn for `dur` seconds then `end`. */
  during(dur: number, fn: (dt: number, t: number, u: number) => boolean | void, end?: () => void) {
    let over = false;
    const fin = () => { if (!over) { over = true; this.cleanups.delete(fin); end?.(); } };
    this.cleanups.add(fin);
    const stop = this.rt.run((dt, t) => {
      if (over) return false;
      if (fn(dt, t, Math.min(1, t / dur)) === false || t >= dur) { fin(); return false; }
    });
    return () => { stop(); fin(); };
  }
  every(sec: number, fn: () => void) { let a = sec * 0.5; return this.run((dt) => { a += dt; if (a >= sec) { a = 0; fn(); } }); }
  /** Wraps a callback so triggering it marks the installing talent. */
  private wrap<A extends any[], R>(fn: (...a: A) => R, track = true) {
    const id = this.installing;
    return track && id ? (...a: A) => { this.sh.fired.add(id); return fn(...a); } : fn;
  }

  // ---------- base kit ----------
  stats(fn: (s: BaseKitStats) => void) { this.statFns.push(fn); this.mark(); }
  on(moves: BaseMove | BaseMove[] | 'melee' | 'hit', fn: MoveFn, track = true) { this.hook(this.after, moves, fn, track); }
  /** `first` runs ahead of handlers registered earlier. */
  pre(moves: BaseMove | BaseMove[] | 'melee' | 'hit', fn: MoveFn, track = true, first = false) { this.hook(this.before, moves, fn, track, first); }
  animFor(fn: (m: BaseMove, step: number) => HeroAnim | null) { this.animFns.push(fn); }
  private hook(map: Map<string, MoveFn[]>, moves: BaseMove | BaseMove[] | 'melee' | 'hit', fn: MoveFn, track: boolean, first = false) {
    const w = this.wrap(fn, track);
    const f: MoveFn = moves === 'hit' ? (e) => { if (e.targets.length) w(e); } : w;
    const list = moves === 'melee' || moves === 'hit' ? ['punch', 'kick', 'finisher', 'airAttack', 'sprintAttack'] : Array.isArray(moves) ? moves : [moves];
    for (const m of list) { if (!map.has(m)) map.set(m, []); if (first) map.get(m)!.unshift(f); else map.get(m)!.push(f); }
  }
  private dispatch(map: Map<string, MoveFn[]>, e: BaseMoveEvent) {
    const l = map.get(e.move); if (!l) return;
    // The engine still runs `after` for replaced moves; only dodges keep their riders.
    if (map === this.after && e.cancelled && e.move !== 'dodge') return;
    for (const f of l) f(e);
  }
  commit() {
    this.unmod?.();
    const mod: BaseKitModifier = {
      id: `powersA.${this.id}`, priority: 10,
      stats: (s) => { for (const f of this.statFns) f(s); },
      before: (e) => { if (this.dedupe(e.move, 'b')) this.dispatch(this.before, e); },
      after: (e) => { if (this.dedupe(e.move, 'a')) this.dispatch(this.after, e); },
      anim: (m, s) => { for (const f of this.animFns) { const a = f(m, s); if (a) return a; } return null; },
    };
    this.unmod = this.ctx.kit?.addModifier(mod) ?? null;
  }
  private dedupe(m: string, ph: string) {
    if (m !== 'jump' && m !== 'dodge' && m !== 'land' && m !== 'sprint') return true;
    const k = ph + m, last = this.lastMove.get(k) ?? -1;
    if (this.t - last < 0.15 && this.t >= last) return false;
    this.lastMove.set(k, this.t); return true;
  }
  /** Fire our own movement hooks (used when an override performs the move, or the kit stays silent). */
  moved(move: BaseMove, dir?: Vec3) {
    const e: BaseMoveEvent = { move, step: 0, origin: this.p.position.clone(), dir: dir ?? this.facing(), targets: [], damage: { amount: 0, type: this.type, source: this.p }, cancelled: false };
    if (this.dedupe(move, 'b')) this.dispatch(this.before, e);
    if (this.dedupe(move, 'a')) this.dispatch(this.after, e);
  }
  /** The engine ignores dodge input while an override drives, so raise the hook ourselves. */
  private pollMoves() {
    const inp = this.ctx.input, p = this.p;
    if (!p.alive || inp.enabled === false || p.controlEnabled === false) return;
    if (inp.pressed('dodge') && this.after.has('dodge')) this.wait(0.03, () => this.moved('dodge', this.wishOrFace()));
  }

  /** The kit floats big props well above the hero's hands; rest them on the hands instead. */
  private seated: { o: Prop; p: Vec3; drop: number } | null = null;
  private seatHeld(dt: number) {
    const o = this.ctx.kit?.held?.();
    if (!o || !isProp(o) || o.radius <= 0.9 || this.ctx.kit.stats.grabRange > 8) { this.seated = null; return; }
    if (this.sh.seatT === this.t) return; this.sh.seatT = this.t;
    if (this.seated?.o !== o) {
      const half = (o as { half?: Vec3 }).half;
      this.seated = { o, p: o.position.clone(), drop: half ? half.y : o.radius * 0.35 };
    }
    const want = above(this.pos, this.p.height * 0.92 + this.seated.drop);
    this.seated.p.lerp(want, 1 - Math.exp(-dt * 16)); o.position.copy(this.seated.p);
    if (o.object.position !== o.position) o.object.position.copy(o.position);
  }

  // ---------- events & modifiers ----------
  ev<E extends keyof GameEvents>(k: E, fn: (e: GameEvents[E]) => void) { this.rt.onDispose(this.ctx.events.on(k, fn)); }
  onKill(fn: (e: Entity, info: DamageInfo) => void, track = true) {
    const w = this.wrap(fn, track);
    this.ev('entity:killed', (e) => { if (e.info.source === this.p && e.target.team === 'monster') w(e.target, e.info); });
  }
  /** Incoming damage hook. Return a multiplier, null to negate, or undefined. */
  guard(fn: (info: DamageInfo) => number | null | void) {
    this.rt.onDispose(this.ctx.combat.addModifier((target, info) => {
      if (target !== this.p || this.evading(info)) return info;
      const r = fn(info);
      if (r === null) return null;
      return typeof r === 'number' ? { ...info, amount: info.amount * r } : info;
    }));
  }
  /** True when the engine will discard this hit anyway. */
  private evading(i: DamageInfo) { return !!this.p.invulnerable || this.p.statuses.has('invulnerable') || (((this.p as { iframes?: number }).iframes ?? 0) > 0 && !i.tags?.includes('dot')); }
  /** Scale incoming knockback; `fn` returns the fraction kept. */
  brace(fn: () => number) {
    this.rt.onDispose(this.ctx.combat.addModifier((target, info) => {
      if (target !== this.p || !info.knockback) return info;
      const f = fn(); return f === 1 ? info : { ...info, knockback: info.knockback.clone().multiplyScalar(f) };
    }));
  }
  /** Outgoing damage multiplier. */
  amp(fn: (target: Entity, info: DamageInfo) => number | void) {
    this.rt.onDispose(this.ctx.combat.addModifier((target, info) => {
      if (info.source !== this.p || target === this.p) return info;
      const r = fn(target, info);
      return typeof r === 'number' && r !== 1 ? { ...info, amount: info.amount * r } : info;
    }));
  }
  /** Reactive helper bound to the installing talent with a cooldown. */
  trig(sec = 0) { const id = this.installing; return () => { if (sec && !this.cd(id, sec)) return false; this.sh.fired.add(id); return true; }; }

  // ---------- spatial ----------
  get pos() { return this.p.position; }
  chest() { return mid(this.p); }
  sock(s: HeroSocket) { return this.p.avatar.socketWorld(s, V()); }
  facing() { return fwd(this.p.yaw); }
  wishOrFace() { const w = this.p.wishDir(V()); return w.lengthSq() > 0.01 ? flat(w) : this.facing(); }
  aimDir() { return this.p.aimRay().dir.clone().normalize(); }
  aimFlat() { return flat(this.p.aimRay().dir); }
  ground(p: Vec3) { const o = p.clone(); o.y = this.ctx.world.floorHeight(o.x, o.z, o.y + 2); return o; }
  alt() { return this.pos.y - this.ctx.world.floorHeight(this.pos.x, this.pos.z, this.pos.y + 0.5); }
  foes(at: Vec3 = this.pos, r = 10) { return this.ctx.entities.hostiles('player', at, r).filter((e) => e.alive); }
  nearest(at: Vec3 = this.pos, r = 20, skip?: Set<Entity> | Entity) {
    let best: Entity | null = null, bd = Infinity;
    for (const e of this.foes(at, r)) {
      if (skip === e || (skip instanceof Set && skip.has(e))) continue;
      const d = e.position.distanceToSquared(at); if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  /** Best target near the crosshair. */
  target(range = 40, cone = 0.8): Entity | null {
    const a = this.p.aimPoint(range);
    if (a.entity && a.entity.alive && a.entity.team === 'monster') return a.entity;
    const o = this.chest(), d = this.aimDir();
    let best: Entity | null = null, bs = -1;
    for (const e of this.foes(o, range)) {
      const to = mid(e).sub(o), dist = to.length(); const c = to.normalize().dot(d);
      if (c < cone && dist > 4) continue;
      const sc = c - dist / range * 0.3; if (sc > bs) { bs = sc; best = e; }
    }
    return best;
  }
  aim(range = 40, preferFoe = true) {
    if (preferFoe) { const t = this.target(range, 0.9); if (t) return t.position.clone(); }
    const a = this.p.aimPoint(range);
    let pt = a.point.clone();
    const off = pt.clone().sub(this.pos);
    if (off.length() > range) pt = this.pos.clone().add(off.setLength(range));
    if (off.length() < 3) pt = this.pos.clone().addScaledVector(this.aimFlat(), Math.min(range, 12));
    return pt;
  }
  aimGround(range = 40) { return this.ground(this.aim(range)); }
  props(at: Vec3, r: number, maxMass = 20000) { return (this.ctx.props?.query(at, r, maxMass) ?? []).filter((p) => !p.held); }
  /** True when p lies inside a standing building. */
  inBuilding(p: Vec3) {
    const w = this.ctx.world, b = w.buildings?.at(p.x, p.z);
    return !!b && b.topY > p.y + 1.5 && b.baseY < p.y + 3 && w.floorHeight(p.x, p.z, b.topY + 1) > p.y + 1.5;
  }
  /** Pull a destination back so a straight run from the hero stops short of any wall. */
  clearTo(to: Vec3, from: Vec3 = this.pos, gap = 1.5) {
    const a = above(from, 1.2), d = above(to, 1.2).sub(a), len = d.length();
    if (len < 0.5) return to.clone();
    d.divideScalar(len);
    const h = this.ctx.world.raycast(a, d, len + gap * 0.5);
    if (!h || Math.abs(h.normal.y) > 0.7) return to.clone();
    return a.addScaledVector(d, Math.max(0, h.dist - gap)).setY(a.y - 1.2);
  }

  // ---------- combat ----------
  status(id: StatusId, duration: number, magnitude = 1): StatusEffect {
    const scaled = id === 'burn' || id === 'regen' || id === 'irradiated' || id === 'shield';
    return { id, duration, magnitude: scaled ? this.rt.dmg(magnitude) : magnitude, source: this.p, powerId: this.powerId };
  }
  st(e: Entity, id: StatusId, dur: number, mag = 1) {
    if (!e.alive) return;
    const s = this.status(id, dur, mag), c = this.ctx.combat as { applyStatus?: (t: Entity, s: StatusEffect) => void };
    if (c.applyStatus) c.applyStatus(e, s); else e.addStatus(s);
  }
  buff(id: StatusId, dur: number, mag = 1) { this.st(this.p, id, dur, mag); }
  heal(frac: number) { this.p.heal(this.p.maxHealth * frac); }
  energy(n: number) { this.p.energy = Math.min(this.p.maxEnergy, this.p.energy + n); }
  info(base: number, h: Hit = {}): DamageInfo {
    return { amount: this.rt.dmg(base), type: h.type ?? this.type, source: this.p, powerId: this.powerId, abilityId: h.id ?? (this.cur || `${this.id}.passive`), tags: h.tags ?? ['proc'] };
  }
  private applySt(e: Entity, h: Hit) { if (h.st) this.st(e, ...h.st); if (h.st2) this.st(e, ...h.st2); }
  hit(e: Entity, base: number, h: Hit = {}) {
    if (!e.alive) return 0;
    const i = this.info(base, h); i.point = mid(e);
    if (h.kb || h.up) { const d = h.dir ? flat(h.dir) : flat(e.position.clone().sub(h.from ?? this.pos)); i.knockback = d.multiplyScalar(h.kb ?? 0).setY(h.up ?? (h.kb ? h.kb * 0.3 : 0)); }
    const r = this.ctx.combat.damage(e, i); this.applySt(e, h); return r;
  }
  aoe(at: Vec3, r: number, base: number, h: Aoe = {}) {
    const i = this.info(base, { ...h, tags: h.tags ?? ['aoe', 'proc'] });
    const hitList = this.ctx.combat.damageArea({ ...i, center: at.clone(), radius: r, knockback: (h.kb ?? 6) < 0.5 ? 0 : h.kb ?? 6, lift: h.up ?? 4, falloff: h.fall ?? 0.3, destruction: this.wreckage(at, r, h.d ?? clamp(base * 0.4, 0, 100), undefined, i.type) });
    for (const e of hitList) this.applySt(e, h);
    return hitList;
  }
  /** Main (non-proc) area hit for actives. */
  blast(at: Vec3, r: number, base: number, h: Aoe = {}) { return this.aoe(at, r, base, { ...h, tags: ['aoe', ...(h.tags ?? [])] }); }
  smash(at: Vec3, r: number, power: number, dir?: Vec3, type?: DamageType) {
    const p = this.wreckage(at, r, power, dir, type ?? this.type);
    if (p > 0) this.ctx.destruction.impact({ point: at.clone(), radius: r, power: p, type: type ?? this.type, dir, byPlayer: true });
  }
  /** Returns the power to apply over the whole area, after striking any buildings in reach at full strength. */
  private wreckage(at: Vec3, r: number, d: number, dir: Vec3 | undefined, type: DamageType) {
    if (d <= 0 || !hasDestruction(this.ctx)) return wreck(d);
    if (d >= 70) return Math.min(100, d);
    // Tight impacts on the walls themselves: hole size follows power alone, and props down the street are spared.
    // Super Strength's solid blows always open a hole, even at low mastery.
    const hit = this.id === 'strength' && d >= 12 ? Math.max(d, 16 + (d - 12) * 0.9) : d;
    for (const h of wallHits(this.ctx, at, r, hit)) this.ctx.destruction.impact({ point: h.p, radius: 1, power: h.power, type, dir: dir?.clone(), byPlayer: true });
    return wreck(d);
  }
  inCone(range: number, half: number, o = this.chest(), dir = this.aimFlat()) {
    return this.foes(o, range).filter((e) => { const to = mid(e).sub(o); return to.length() < 2.5 || to.normalize().angleTo(dir) <= half; });
  }
  cone(range: number, half: number, base: number, h: Hit & { d?: number } = {}, o = this.chest(), dir = this.aimFlat()) {
    const out = this.inCone(range, half, o, dir);
    for (const e of out) {
      this.hit(e, base, { dir: flat(mid(e).sub(o)), ...h });
    }
    if (h.d) for (let k = 1; k <= 3; k++) this.smash(o.clone().addScaledVector(dir, (range * k) / 3.2), range * 0.3, h.d, dir);
    return out;
  }
  line(a: Vec3, b: Vec3, w: number, base: number, h: Hit & { d?: number } = {}) {
    const seg = new THREE.Line3(a, b), c = V(), out: Entity[] = [];
    const len = a.distanceTo(b), m = a.clone().lerp(b, 0.5);
    for (const e of this.foes(m, len / 2 + w + 2)) {
      const q = mid(e); seg.closestPointToPoint(q, true, c);
      if (c.distanceTo(q) <= w + e.radius) { this.hit(e, base, { from: c.clone().addScaledVector(b.clone().sub(a).normalize(), -1), ...h }); out.push(e); }
    }
    if (h.d) { const n = Math.max(1, Math.ceil(len / 8)); for (let i = 1; i <= n; i++) this.smash(a.clone().lerp(b, i / n), w + 2, h.d, b.clone().sub(a).normalize()); }
    return out;
  }
  push(e: Entity, v: Vec3) { if (e.alive && !e.tags.has('boss')) e.applyImpulse(v); }
  pull(at: Vec3, r: number, k = 10) { for (const e of this.foes(at, r)) { const d = at.clone().sub(e.position); d.y = 0; const l = d.length(); if (l > 1) this.push(e, d.multiplyScalar(Math.min(k, l * 2) / l).setY(2)); } }
  heavy(e: Entity, max = 3000) { return e.tags.has('boss') || (e.tags.has('huge') && max <= 3000) || e.mass > max; }
  /** Take hold of an enemy for scripted motion. Returns release fn or null. */
  hold(e: Entity, max = 3000) {
    if (this.heavy(e, max) || !e.alive || this.sh.carried.has(e) || e.tags.has('braced')) return null;
    this.sh.carried.add(e); e.setHeld(true, this.p);
    let done = false;
    const rel = (v?: Vec3) => { if (done) return; done = true; this.cleanups.delete(rel); this.sh.carried.delete(e); e.setHeld(false); if (v && e.alive) { e.velocity.set(0, 0, 0); e.applyImpulse(v); } };
    this.cleanups.add(rel);
    return rel;
  }
  fling(prop: Prop, v: Vec3, base = 20) { if (prop.held) prop.setHeld(false); prop.launch(v, this.p, this.info(base, { tags: ['thrown', 'proc'] })); }
  /** Knock loose props away from a point. */
  scatter(at: Vec3, r: number, k = 14, max = 6) {
    // Favour the substantial things; litter is already thrown about by the impact itself.
    const list = this.props(at, r).filter((p) => !p.anchored || k >= 16).sort((a, b) => b.mass - a.mass);
    const sp = Math.min(k, 6 + k * 0.35);
    for (const p of list.slice(0, max)) this.fling(p, flat(p.position.clone().sub(at)).multiplyScalar(sp).setY(sp * 0.6), 10);
  }

  // ---------- scripted constructs ----------
  /** Own a scene object for the runtime's lifetime. */
  private owned = new Map<object, () => void>();
  own<T extends THREE.Object3D>(o: T, dispose?: () => void): T { this.fx.root.add(o); this.owned.set(o, this.cleanup(() => { this.fx.root.remove(o); dispose?.(); })); return o; }
  drop(o: THREE.Object3D) { this.fx.root.remove(o); this.owned.get(o)?.(); this.owned.delete(o); }
  keep<T extends { stop(): void }>(h: T): T { this.cleanup(() => h.stop()); return h; }
  trail(col: number, w = 0.3, life = 0.4, i = 3) { return this.ownTrail(this.fx.trail(col, w, life, i)); }
  vapor(w = 0.15, life = 0.6, a = 0.45) { return this.ownTrail(this.fx.vaporTrail(w, life, a)); }
  private ownTrail(t: Trail) {
    const off = this.cleanup(() => t.end());
    const end = t.end.bind(t); t.end = () => { off(); end(); }; return t;
  }

  /** Generic projectile. */
  shoot(from: Vec3, to: Vec3 | Entity, o: { speed?: number; obj?: THREE.Object3D; arc?: number; r?: number; col?: number; w?: number; home?: boolean; pierce?: boolean; onHit: (at: Vec3, e: Entity | null) => void; tick?: (p: Vec3, dt: number) => void; max?: number }) {
    const pos = from.clone(), start = from.clone();
    const tgt = 'position' in to && 'team' in to ? (to as Entity) : null;
    const dest = tgt ? mid(tgt) : (to as Vec3).clone();
    const dist = Math.max(1, start.distanceTo(dest)), dur = dist / (o.speed ?? 50);
    const tr = o.col !== undefined ? this.trail(o.col, o.w ?? 0.35, 0.3) : null;
    if (o.obj) { this.own(o.obj); o.obj.position.copy(pos); }
    const seen = new Set<Entity>(); let hitE: Entity | null = null, ended = false;
    const dir = dest.clone().sub(start).normalize();
    this.during(dur, (dt, _t, u) => {
      if (tgt && tgt.alive && o.home !== false) dest.copy(mid(tgt));
      const prev = pos.clone();
      pos.lerpVectors(start, dest, u); if (o.arc) pos.y += Math.sin(u * Math.PI) * o.arc;
      if (o.obj) { o.obj.position.copy(pos); o.obj.rotation.x += dt * 9; o.obj.rotation.z += dt * 5; }
      tr?.push(pos); o.tick?.(pos, dt);
      const seg = pos.distanceTo(prev);
      if (o.pierce || (!tgt && u < 1)) {
        const h = this.ctx.entities.raycast(prev, seg > 1e-4 ? pos.clone().sub(prev).normalize() : dir, seg + (o.r ?? 0.8), (e) => e.team === 'monster' && e.alive && !seen.has(e));
        if (h) { if (o.pierce) { seen.add(h.entity); o.onHit(h.point, h.entity); } else { hitE = h.entity; pos.copy(h.point); return false; } }
      }
    }, () => {
      if (ended) return; ended = true;
      tr?.end(); if (o.obj) this.drop(o.obj);
      if (this.dead) return;
      o.onHit(pos.clone(), hitE ?? (tgt && tgt.alive && !o.pierce ? tgt : null));
    });
  }

  // ---------- movement ----------
  override(id: string, priority: number, update: (dt: number) => boolean) {
    const o: LocomotionOverride = { id: `powersA.${id}`, priority, update: (dt) => (this.dead || !this.p.alive ? false : update(dt)) };
    const off = this.p.addOverride(o); this.rt.onDispose(off); return off;
  }
  /** Collide-and-slide without gravity. Returns the wall normal on contact. */
  step(dt: number, o: { noCollide?: boolean; snap?: number; water?: boolean } = {}): Vec3 | null {
    const p = this.p, w = this.ctx.world, n = V();
    const dist = p.velocity.length() * dt, steps = clamp(Math.ceil(dist / 1.5), 1, 12), h = dt / steps;
    let hitN: Vec3 | null = null;
    for (let i = 0; i < steps; i++) {
      const prevY = p.position.y;
      p.position.addScaledVector(p.velocity, h);
      if (!o.noCollide && w.collide(p.position, Math.max(0.4, p.radius), p.height, n)) {
        // The world also reports floors and roofs here; only walls count as contact.
        if (Math.abs(n.y) < 0.7) {
          hitN = n.clone();
          const into = p.velocity.dot(n); if (into < 0) p.velocity.addScaledVector(n, -into);
        }
      }
      let f = w.floorHeight(p.position.x, p.position.z, Math.max(prevY, p.position.y) + 1.2);
      if (o.water && w.isWater(p.position.x, p.position.z)) f = Math.max(f, w.seaLevel);
      if (p.position.y <= f || (o.snap && p.velocity.y <= 0 && p.position.y - f < o.snap)) { p.position.y = f; if (p.velocity.y < 0) p.velocity.y = 0; p.onGround = true; }
      else p.onGround = false;
    }
    const b = w.bounds; if (b) { p.position.x = clamp(p.position.x, b.minX, b.maxX); p.position.z = clamp(p.position.z, b.minZ, b.maxZ); }
    return hitN;
  }
  face(d: Vec3) { if (d.x * d.x + d.z * d.z > 1e-6) this.p.yaw = yawOf(d); }
  /** Scripted high-priority motion. fn returns false to finish. */
  drive(id: string, maxT: number, fn: (dt: number, t: number) => boolean | void, end?: () => void, anim?: HeroAnim) {
    let t = 0, over = false;
    this.sh.moveLock++;
    const abort = () => finish(false);
    const finish = (callEnd: boolean) => {
      if (over) return; over = true; this.sh.moveLock--; off(); this.cleanups.delete(abort);
      if (callEnd) end?.();
    };
    const off = this.p.addOverride({
      id: `powersA.${id}.${++this.sh.seq}`, priority: 60,
      update: (dt) => {
        if (over) return false;
        t += dt; if (anim) this.p.avatar.setLocomotion(anim, this.p.velocity.length());
        if (fn(dt, t) === false || t >= maxT) { finish(true); return true; }
        return true;
      },
    });
    // safety if a higher override or disabled controller starves us
    this.wait(maxT + 0.5, () => finish(true));
    this.cleanups.add(abort);
    return () => finish(false);
  }
  /** Dash in a straight line to a point. */
  dashTo(to: Vec3, speed: number, o: { end?: () => void; tick?: (dt: number) => void; arc?: number; anim?: HeroAnim; ghost?: boolean } = {}) {
    const from = this.pos.clone(), d = to.clone().sub(from), dur = Math.max(0.06, d.length() / speed);
    this.face(d);
    return this.drive('dash', dur, (dt, t) => {
      const u = Math.min(1, t / dur), prev = this.pos.clone();
      this.pos.lerpVectors(from, to, u); if (o.arc) this.pos.y += Math.sin(u * Math.PI) * o.arc;
      // Capped: the city blows up any car the hero passes at very high reported speed.
      this.p.velocity.subVectors(this.pos, prev).divideScalar(Math.max(dt, 1e-3)).clampLength(0, 40);
      o.tick?.(dt);
    }, () => { this.p.velocity.multiplyScalar(0.1); if (!o.ghost) this.ctx.world.collide(this.pos, 0.5, this.p.height); this.p.onGround = this.alt() < 0.3; o.end?.(); }, o.anim ?? 'dash');
  }

  // ---------- presentation ----------
  play(a: HeroAnim, duration = 0.5, hold = false) { this.p.avatar.play(a, { duration, hold }); }
  scale(s: number) {
    if (s === 1) { if (!this.sh.scaleBy.delete(this.id)) return; } else this.sh.scaleBy.set(this.id, s);
    this.p.avatar.setScale(Math.max(1, ...this.sh.scaleBy.values()));
  }
  lines(v: number) {
    const m = this.sh.speedLines;
    if (v <= 0.01) { if (!m.delete(this.id)) return; } else m.set(this.id, v);
    this.ctx.render.fx.speedLines(Math.max(0, ...m.values()));
  }
  get scr() { return this.ctx.render.fx; }
  get ph() { return this.fx.phys; }
  /** Register a handler on a named hook; several talents can share one hook. */
  hookOn(key: string, fn: (...a: any[]) => any, track = true) {
    const prev = this.s[key], id = this.installing;
    this.s[key] = (...a: any[]) => { const r = prev?.(...a); if (track) this.mark(id); return fn(...a) ?? r; };
  }
  /** Temporary damage reduction without a visible barrier. */
  toughen(key: string, sec: number, mult: number) {
    if (!this.s.tough) { this.s.tough = {}; this.guard(() => { let m = 1; for (const v of Object.values(this.s.tough) as { until: number; mult: number }[]) if (this.t < v.until) m *= v.mult; return m < 1 ? m : undefined; }); }
    this.s.tough[key] = { until: this.t + sec, mult };
  }
  airborne(e: Entity) { return e.tags.has('flying') || e.position.y - this.ctx.world.floorHeight(e.position.x, e.position.z, e.position.y + 0.5) > 2; }
  isRanged(i: DamageInfo) { return !!i.source && i.source !== this.p && !!i.tags && (i.tags.includes('projectile') || i.tags.includes('thrown')); }
}

// ---------- definition helpers ----------
export interface TalentSpec { id: string; name: string; desc: string; icon?: string; on?: (k: K) => void; grants?: string; cap?: boolean; req?: string[]; pts?: number }
/** What each talent builds on, shown in the talent screen. */
export type Enhances = Record<string, string>;
export interface BranchSpec { id: string; name: string; desc: string; icon: string; nodes: TalentSpec[] }
export const T = (id: string, name: string, desc: string, on?: (k: K) => void, x: Partial<TalentSpec> = {}): TalentSpec => ({ id, name, desc, on, ...x });

export function kitOf(rt: PowerRuntime): K { return rt.state.powersA as K; }

export function ability(id: string, name: string, description: string, ic: string, cooldown: number, energy: number, fn: (k: K) => boolean | void,
  x: { slot?: SlotId; anim?: HeroAnim; range?: number; power?: PowerId | 'synergy' } = {}): AbilityDef {
  return {
    id, name, description, icon: icon(ic), kind: 'instant', cooldown, energy, range: x.range ?? 30,
    powerId: x.power ?? (id.split('.')[0] as PowerId), preferredSlot: x.slot, anim: x.anim,
    activate(_ctx, rt) {
      const k = kitOf(rt); if (!k) return false;
      k.cur = id; k.p.faceAim();
      if (x.anim) k.play(x.anim, 0.6);
      k.sh.fired.add(id);
      try { return fn(k); } finally { k.cur = ''; }
    },
  };
}

export function definePower(d: Omit<PowerDef, 'talents' | 'branches' | 'install' | 'icon'> & { icon: string; pal: Pal; tree: BranchSpec[]; enh: Enhances; base: (k: K) => void; post?: (k: K) => void }): PowerDef {
  const enhOf = (id: string) => { for (const [what, ids] of Object.entries(d.enh)) if (ids.split(' ').includes(id)) return what === 'melee' || what === 'throw' || what === 'jump' || what === 'dodge' || what === 'sprint' || what === 'defense' || what === 'passive' ? what : `${d.id}.${what}`; return 'passive'; };
  const talents = d.tree.flatMap((b, bi) => b.nodes.map((n, i) => {
    // 10 nodes per branch: root, then two interleaved lanes that merge into a capstone.
    const full = (s: string) => `${d.id}.${s}`;
    const lane = i === 0 || i === 9 ? 0 : i % 2 ? -1 : 1;
    const tier = i === 0 ? 0 : i === 9 ? 5 : Math.ceil(i / 2);
    const req = n.req ?? (i === 0 ? [] : i <= 2 ? [b.nodes[0].id] : i === 9 ? [b.nodes[7].id] : [b.nodes[i - 2].id]);
    return {
      id: full(n.id), name: n.name, description: n.desc, branch: b.id, tier, col: bi * 2 + (lane > 0 ? 1 : 0), maxRank: 1,
      requires: req.map(full), requiresPoints: n.pts ?? [0, 0, 4, 10, 16, 24][tier] ?? 0,
      grants: n.grants ? full(n.grants) : undefined, icon: icon(n.icon ?? (n.cap || i === 9 ? 'crown' : b.icon)), capstone: i === 9 || undefined,
      enhances: n.grants ? undefined : enhOf(n.id),
    };
  }));
  const { tree, enh: _e, base, post, pal, ...rest } = d;
  return {
    ...rest, icon: icon(d.icon), talents, branches: tree.map((b) => ({ id: b.id, name: b.name, description: b.desc })),
    install(rt) {
      const k = new K(rt, d.id, d.damageType, pal);
      base(k);
      for (const b of tree) for (const n of b.nodes) {
        if (n.on && k.has(n.id)) { k.installing = `${d.id}.${n.id}`; n.on(k); k.installing = ''; }
      }
      post?.(k);
      k.commit();
      // Muscle and flight have no glow of their own.
      if (!pal.phys) rt.player.avatar.setAura(d.id, pal.c, 0.15 + k.m * 0.85);
    },
  };
}
