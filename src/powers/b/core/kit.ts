import * as THREE from 'three';
import type { BaseKitModifier, BaseKitStats, BaseMove, BaseMoveEvent, DamageInfo, DamageType, Entity, GameContext, HeroAnim, HeroSocket, PowerId, PowerRuntime, Prop, StatusEffect, StatusId, SurfaceKind } from '@/contracts';
import { powerScale } from '@/contracts';
import { rubbleMesh } from '../fx/assets';
import { clamp, easeIn, easeOut, getFx, lerp, rand, randDir, ringDir, UP, V, type Fx, type Live, type Pal } from '../fx/fx';

export type Body = Prop | Entity;
export const isProp = (b: Body): b is Prop => 'launch' in b;
export const MELEE: BaseMove[] = ['punch', 'kick', 'finisher', 'airAttack', 'sprintAttack'];

/** Debug counters: how often each talent's behavior fired. */
export const procs = new Map<string, number>();

// Bodies currently driven by this pack, across all runtimes.
const claimed = new WeakMap<Body, () => void>();
export const isClaimed = (b: Body) => claimed.has(b);

export interface HitOpts { kb?: THREE.Vector3 | number; up?: number; tags?: string[]; type?: DamageType; at?: THREE.Vector3; status?: [StatusId, number, number?] }
export interface AoeOpts { kb?: number; up?: number; pull?: number; destr?: number; status?: [StatusId, number, number?]; type?: DamageType; tags?: string[]; falloff?: number; quiet?: boolean }

export interface Grip {
  body: Body; pos: THREE.Vector3; target: THREE.Vector3; vel: THREE.Vector3;
  /** Follow stiffness; 0 = caller sets pos directly. */
  stiff: number; spin: number; t: number; held: boolean; radius: number;
  release(v?: THREE.Vector3): void;
  /** Hurl toward a point. */
  hurl(to: THREE.Vector3, speed: number, dmg: number, o?: HurlOpts): void;
  consume(): void;
}
export interface HurlOpts { radius?: number; destr?: number; onHit?: (p: THREE.Vector3, e: Entity | null) => void; home?: Entity | null; trail?: boolean; type?: DamageType; pierce?: boolean }

export interface ShotOpts {
  from: THREE.Vector3; to?: THREE.Vector3; dir?: THREE.Vector3; speed?: number; home?: Entity | null; turn?: number;
  radius?: number; range?: number; size?: number; pierce?: boolean; curve?: THREE.Vector3; gravity?: number; delay?: number;
  color?: Pal; trail?: number; draw?: (p: THREE.Vector3, v: THREE.Vector3, t: number, dt: number) => void;
  hit?: (p: THREE.Vector3, e: Entity | null, n: THREE.Vector3) => void; noWorld?: boolean; life?: number;
}

/** Optional extras exposed by the real engine. */
interface PlayerExtras { iframes?: number; sprinting?: boolean; drive?: unknown }
interface CombatExtras { applyStatus?(t: Entity, s: StatusEffect): void }
let uid = 0;

interface Thrown { body: Body; t: number; last: THREE.Vector3; speed: number; done: (p: THREE.Vector3) => void }

export class Kit {
  ctx: GameContext; p; fx: Fx; m: number;
  /** Visual scale from mastery. */
  s: number;
  id: string;
  ability = '';
  private lives = new Set<Live>();
  private cds = new Map<string, number>();
  private before: Partial<Record<BaseMove | 'melee', ((e: BaseMoveEvent) => void)[]>> = {};
  private after: Partial<Record<BaseMove | 'melee', ((e: BaseMoveEvent) => void)[]>> = {};
  private statFns: ((s: BaseKitStats) => void)[] = [];
  private anims: ((m: BaseMove, step: number) => HeroAnim | null)[] = [];
  private mods: ((t: Entity, i: DamageInfo) => DamageInfo | null)[] = [];
  private thrown: Thrown[] = [];
  private landFns: ((p: THREE.Vector3, b: Body) => void)[] = [];
  private throwFns: ((b: Body, e: BaseMoveEvent) => void)[] = [];
  private lastHeld: Body | null = null;
  private grips = new Set<Grip>();
  disposed = false;
  cur = '';
  /** Free-form per-runtime storage shared by this tree's talents. */
  st: Record<string, any> = {};

  constructor(public rt: PowerRuntime, public pal: Pal, public type: DamageType, public powerId: PowerId) {
    this.ctx = rt.ctx; this.p = rt.player ?? rt.ctx.player; this.fx = getFx(this.ctx);
    this.m = clamp(rt.mastery ?? 0); this.s = 1 + this.m * 1.3; this.id = rt.powerId;
    rt.run((dt) => { this.fx.drive(this, dt); });
    const mod: BaseKitModifier = {
      id: `powersB.${this.id}.${Math.random().toString(36).slice(2, 7)}`, priority: 10,
      stats: (s) => { for (const f of this.statFns) f(s); },
      before: (e) => this.dispatch(this.before, e, true),
      after: (e) => this.dispatch(this.after, e, false),
      anim: (mv, step) => { for (let i = this.anims.length - 1; i >= 0; i--) { const a = this.anims[i](mv, step); if (a) return a; } return null; },
    };
    this.pendingMod = mod;
    rt.onDispose(() => this.dispose());
    this.run((dt) => this.tick(dt));
    if (rt.ctx.events.onAny) rt.onDispose(rt.ctx.events.onAny('kit:throwImpact', (e: { entity: Entity; point: THREE.Vector3 }) => {
      const i = this.thrown.findIndex((t) => t.body === e.entity);
      if (i >= 0) this.thrown.splice(i, 1)[0].done(e.point.clone());
    }));
  }
  private get px() { return this.p as unknown as PlayerExtras; }
  private claimedMove: BaseMoveEvent | null = null;
  private pendingMod: BaseKitModifier | null;
  /** Register the aggregated modifier once all talents are installed. */
  commit() {
    if (!this.pendingMod) return;
    if (this.ctx.kit?.addModifier) this.rt.onDispose(this.ctx.kit.addModifier(this.pendingMod));
    this.pendingMod = null;
    if (this.mods.length) this.rt.onDispose(this.ctx.combat.addModifier((t, i) => {
      if (this.disposed) return i;
      let r: DamageInfo | null = i.source === this.p || t === this.p ? { ...i } : i;
      if (r === i) return i;
      for (const f of this.mods) { r = f(t, r); if (!r) return null; }
      return r;
    }));
  }
  private dispose() {
    this.disposed = true;
    for (const l of [...this.lives]) l.stop();
    for (const g of [...this.grips]) g.release();
    this.fx.undrive(this);
  }
  private dispatch(map: typeof this.before, e: BaseMoveEvent, pre: boolean) {
    if (this.disposed) return;
    // Moves replaced by someone else are theirs. Our own replacements still feed our follow-up hooks.
    if (e.cancelled && (pre || this.claimedMove !== e)) return;
    if (e.move === 'throw') {
      const b = e.prop ?? e.targets?.[0] ?? this.ctx.kit.held() ?? this.lastHeld;
      if (pre) { if (b) this.lastHeld = b; }
      else if (b) {
        this.lastHeld = null;
        for (const f of this.throwFns) f(b, e);
        if (this.landFns.length) this.track(b, (p) => { for (const f of this.landFns) f(p, b); });
      }
    }
    const lists = MELEE.includes(e.move) ? [map.melee, map[e.move]] : [map[e.move]];
    for (const l of lists) if (l) for (const f of l) f(e);
    if (pre && e.cancelled) { this.claimedMove = e; if (e.move === 'dodge' && this.px.iframes !== undefined) this.px.iframes = Math.max(this.px.iframes, 0.3); }
  }
  private tick(dt: number) {
    const h = this.ctx.kit?.held?.();
    if (h) this.lastHeld = h;
    for (let i = this.thrown.length - 1; i >= 0; i--) {
      const t = this.thrown[i]; t.t += dt;
      const sp = t.last.distanceTo(t.body.position) / Math.max(dt, 1e-3);
      const v = Math.max(sp, t.body.velocity.length());
      t.speed = Math.max(t.speed, v);
      t.last.copy(t.body.position);
      if (isProp(t.body) && (t.body.health <= 0 || !t.body.object.parent)) { this.thrown.splice(i, 1); t.done(this.center(t.body)); continue; }
      if (t.t < 0.08) continue;
      const c = this.center(t.body);
      const near = this.foes(c, t.body.radius + 0.6).some((e) => e !== t.body);
      const grounded = t.body.position.y - this.floorY(t.body.position) < (isProp(t.body) ? t.body.radius * 0.8 : 0.2) + 0.2;
      if (near || (t.speed > 6 && v < t.speed * 0.45) || (grounded && t.t > 0.25 && t.body.velocity.y <= 0.5) || t.t > 3 || (!isProp(t.body) && !t.body.alive)) {
        this.thrown.splice(i, 1); t.done(c);
      }
    }
  }
  track(b: Body, done: (p: THREE.Vector3) => void) { this.thrown.push({ body: b, t: 0, last: b.position.clone(), speed: 0, done }); }

  // ---------- talents & hooks ----------
  has(n: string) { return this.rt.has(`${this.powerId}.${n}`); }
  /** Mark a talent as having fired (debug + test coverage). */
  proc(n: string) { const k = `${this.powerId}.${n}`; procs.set(k, (procs.get(k) ?? 0) + 1); return true; }
  /** has(n) and record the proc. */
  use(n: string) { return this.has(n) && this.proc(n); }
  /** Internal cooldown gate. */
  cd(key: string, sec: number) { const now = this.fx.time; if ((this.cds.get(key) ?? -1) > now) return false; this.cds.set(key, now + sec); return true; }
  /** Mastery-scaled value. */
  lv(a: number, b: number) { return lerp(a, b, this.m); }

  private wrap<A extends any[]>(f: (...a: A) => void) { const tag = this.cur; return tag ? (...a: A) => { this.proc(tag); f(...a); } : f; }
  stats(f: (s: BaseKitStats) => void) { this.statFns.push(f); if (this.cur) this.proc(this.cur); }
  anim_(f: (m: BaseMove, step: number) => HeroAnim | null) { this.anims.push(f); }
  pre(mv: BaseMove | 'melee' | (BaseMove | 'melee')[], f: (e: BaseMoveEvent) => void) { for (const m of [mv].flat()) (this.before[m] ??= []).push(this.wrap(f)); }
  on(mv: BaseMove | 'melee' | (BaseMove | 'melee')[], f: (e: BaseMoveEvent) => void) { for (const m of [mv].flat()) (this.after[m] ??= []).push(this.wrap(f)); }
  /** Like `on`, without automatic proc tracking. */
  onMove(mv: BaseMove | 'melee', f: (e: BaseMoveEvent) => void) { (this.after[mv] ??= []).push(f); }
  /** Per enemy struck by base melee. */
  onHit(f: (t: Entity, e: BaseMoveEvent) => void, mv: BaseMove | 'melee' | BaseMove[] = 'melee') { const w = this.wrap(f); for (const m of [mv].flat()) (this.after[m] ??= []).push((e) => { for (const t of e.targets) w(t, e); }); }
  onThrow(f: (b: Body, e: BaseMoveEvent) => void) { this.throwFns.push(this.wrap(f)); }
  onLand(f: (p: THREE.Vector3, b: Body) => void) { this.landFns.push(this.wrap(f)); }
  /** While holding something with the base grab. */
  whileHeld(f: (b: Body, dt: number, t: number) => void) {
    let t = 0; const tag = this.cur;
    this.run((dt) => { const b = this.ctx.kit?.held?.(); if (b) { if (t === 0 && tag) this.proc(tag); t += dt; f(b, dt, t); } else t = 0; });
  }
  /** Outgoing damage modifier (any source from the player). */
  outgoing(f: (t: Entity, i: DamageInfo) => void) { const tag = this.cur; this.mods.push((t, i) => { if (i.source === this.p && t !== this.p && !i.tags?.includes('proc')) { const c = this.cur; this.cur = tag; f(t, i); this.cur = c; } return i; }); }
  /** Incoming damage. Return false to negate. */
  incoming(f: (i: DamageInfo) => boolean | void) {
    this.mods.push((t, i) => {
      if (t !== this.p) return i;
      // Modifiers run before the engine's invulnerability check; don't spend defenses on hits that would miss.
      if (this.p.invulnerable || !this.p.alive || ((this.px.iframes ?? 0) > 0 && !i.tags?.includes('dot'))) return i;
      return f(i) === false ? null : i;
    });
  }
  onHurt(f: (src: Entity | undefined, dealt: number, i: DamageInfo) => void) { const w = this.wrap(f); this.rt.onDispose(this.ctx.events.on('entity:damaged', (e) => { if (e.target === this.p && e.dealt > 0) w(e.info.source, e.dealt, e.info); })); }
  onDealt(f: (t: Entity, dealt: number, i: DamageInfo) => void) { this.rt.onDispose(this.ctx.events.on('entity:damaged', (e) => { if (e.info.source === this.p && e.target !== this.p && e.dealt > 0 && !e.info.tags?.includes('proc')) f(e.target, e.dealt, e.info); })); }
  onKill(f: (t: Entity, i: DamageInfo) => void) { const w = this.wrap(f); this.rt.onDispose(this.ctx.events.on('entity:killed', (e) => { if (e.info.source === this.p && e.target.team !== 'player' && e.target.team !== 'civilian') w(e.target, e.info); })); }
  /** Record proc for the current talent from inside outgoing/incoming/every. */
  mark() { const tag = this.cur; return () => { if (tag) this.proc(tag); }; }

  // ---------- scheduling (runs inside the fx clock so immediate drawing works) ----------
  private own(make: (end: () => void) => Live, end?: () => void): Live {
    let l: Live | null = null, ended = false;
    l = make(() => { ended = true; if (l) this.lives.delete(l); end?.(); });
    if (!ended) this.lives.add(l);
    if (this.disposed) l.stop();
    return l;
  }
  run(f: (dt: number, t: number) => boolean | void, end?: () => void) { return this.own((e) => this.fx.loop(f, e), end); }
  during(dur: number, f: (k: number, dt: number, t: number) => boolean | void, end?: () => void) { return this.own((e) => this.fx.anim(dur, f, e), end); }
  later(s: number, f: () => void) { let c = false; const l = this.during(s, () => {}, () => { if (!c && !this.disposed) f(); }); return () => { c = true; l.stop(); }; }
  every(s: number, f: () => void, dur = Infinity) { let a = 0; const g = (dt: number) => { a += dt; while (a >= s) { a -= s; f(); } }; return dur === Infinity ? this.run(g) : this.during(dur, (_k, dt) => g(dt)); }
  /** Lingering zone with periodic ticks and per-frame drawing. */
  zone(dur: number, tick: number, onTick: (t: number) => void, draw?: (k: number, dt: number, t: number) => void, end?: () => void) {
    let a = tick;
    return this.during(dur, (k, dt, t) => { a += dt; if (a >= tick) { a -= tick; onTick(t); } draw?.(k, dt, t); }, end);
  }
  repeat(n: number, gap: number, f: (i: number) => void) { for (let i = 0; i < n; i++) i && gap ? this.later(i * gap, () => f(i)) : f(i); }

  // ---------- spatial ----------
  get pos() { return this.p.position; }
  sock(s: HeroSocket = 'handR') {
    const a = this.p.avatar;
    if (a?.socketWorld) return a.socketWorld(s, V());
    return this.center(this.p);
  }
  center(b: Body, out = V()) { out.copy(b.position); if (!isProp(b)) out.y += b.height * 0.55; return out; }
  chest() { return this.center(this.p); }
  fwd() { const d = this.p.aimRay().dir; const f = V(d.x, 0, d.z); return f.lengthSq() < 1e-4 ? V(-Math.sin(this.p.yaw), 0, -Math.cos(this.p.yaw)) : f.normalize(); }
  right() { return V().crossVectors(this.fwd(), UP); }
  floorY(p: THREE.Vector3) { return this.fx.floor(p); }
  ground(p: THREE.Vector3) { return V(p.x, this.floorY(p), p.z); }
  aim(range = 80) { return this.p.aimPoint(range); }
  /** Ground point under the crosshair. */
  aimGround(range = 60, min = 4) {
    const a = this.aim(range); const p = (a.entity ? a.entity.position : a.point).clone();
    const d = V(p.x - this.pos.x, 0, p.z - this.pos.z), l = d.length();
    if (l > range) p.copy(this.pos).addScaledVector(d, range / l);
    else if (l < min && !a.entity) p.copy(this.pos).addScaledVector(this.fwd(), Math.max(min, Math.min(range, 12)));
    return this.ground(p);
  }
  foes(p: THREE.Vector3, r: number) { return this.ctx.entities.hostiles('player', p, r).filter((e) => e.alive); }
  nearest(p: THREE.Vector3, r: number, not?: Entity | Entity[] | null) {
    const ex = not ? [not].flat() : [];
    return this.foes(p, r).filter((e) => !ex.includes(e)).sort((a, b) => a.position.distanceToSquared(p) - b.position.distanceToSquared(p));
  }
  /** Aimed enemy, or the best one near the crosshair. */
  target(range = 60, cone = 0.35): Entity | null {
    const a = this.aim(range); if (a.entity?.alive) return a.entity;
    const { origin, dir } = this.p.aimRay(); let best: Entity | null = null, bs = cone;
    for (const e of this.foes(this.pos, range)) {
      const d = this.center(e).sub(origin).normalize(); const ang = Math.acos(clamp(d.dot(dir), -1, 1));
      if (ang < bs) { bs = ang; best = e; }
    }
    return best;
  }
  aimAt(range = 80) { const t = this.target(range, 0.12); return t ? this.center(t) : this.aim(range).point.clone(); }
  inLine(a: THREE.Vector3, b: THREE.Vector3, w: number) {
    const ab = V().subVectors(b, a), L = ab.length(); ab.divideScalar(L || 1);
    return this.foes(V().lerpVectors(a, b, 0.5), L / 2 + w + 2).filter((e) => {
      const c = this.center(e).sub(a), t = clamp(c.dot(ab), 0, L);
      return c.addScaledVector(ab, -t).length() < w + e.radius + e.height * 0.3;
    });
  }
  inCone(dir: THREE.Vector3, range: number, half: number, from = this.pos) {
    const f = V(dir.x, 0, dir.z).normalize();
    return this.foes(from, range).filter((e) => { const d = V(e.position.x - from.x, 0, e.position.z - from.z); const l = d.length(); return l < 1.5 || d.divideScalar(l).dot(f) > Math.cos(half); });
  }
  props(p: THREE.Vector3, r: number, maxMass = 5000) {
    const held = this.ctx.kit?.held?.();
    return (this.ctx.props?.query(p, r, maxMass) ?? []).filter((q) => !q.held && q !== held && !claimed.has(q) && q.mass <= maxMass);
  }
  movable(e: Entity, maxMass = 3000) { return e.alive && !e.tags.has('braced') && !e.tags.has('boss') && !e.tags.has('huge') && !e.tags.has('anchored') && !e.tags.has('immovable') && e.mass <= maxMass && !claimed.has(e) && !e.statuses.has('held'); }

  // ---------- combat ----------
  info(base: number, o: { type?: DamageType; tags?: string[]; at?: THREE.Vector3 } = {}): DamageInfo {
    return { amount: this.rt.dmg(base), type: o.type ?? this.type, source: this.p, powerId: this.powerId, abilityId: this.ability || undefined, point: o.at, tags: o.tags ?? [] };
  }
  statusOf(s: [StatusId, number, number?]): StatusEffect {
    const [id, duration, mag = 1] = s;
    const scaled = id === 'burn' || id === 'regen' || id === 'irradiated' || id === 'shield';
    return { id, duration, magnitude: scaled ? this.rt.dmg(mag) : mag, source: this.p, powerId: this.powerId };
  }
  apply(e: Entity, s: StatusEffect) { const c = this.ctx.combat as CombatExtras; if (c.applyStatus) c.applyStatus(e, s); else e.addStatus(s); }
  status(e: Entity, id: StatusId, dur: number, mag = 1) { if (e.alive) this.apply(e, this.statusOf([id, dur, mag])); }
  hit(e: Entity, base: number, o: HitOpts = {}) {
    if (!e.alive) return 0;
    const i = this.info(base, { ...o, at: o.at ?? this.center(e) });
    if (o.kb !== undefined || o.up) {
      const kb = typeof o.kb === 'object' ? o.kb.clone() : V(e.position.x - this.pos.x, 0, e.position.z - this.pos.z).normalize().multiplyScalar(o.kb ?? 0);
      kb.y += o.up ?? 0; i.knockback = kb;
    }
    const d = this.ctx.combat.damage(e, i);
    if (o.status) this.status(e, ...o.status);
    return d;
  }
  /** Proc damage: does not re-trigger outgoing hooks. */
  zap(e: Entity, base: number, o: HitOpts = {}) { return this.hit(e, base, { ...o, tags: ['proc', ...(o.tags ?? [])] }); }
  aoe(c: THREE.Vector3, r: number, base: number, o: AoeOpts = {}) {
    const i = this.info(base, { type: o.type, tags: ['aoe', ...(o.tags ?? [])] });
    const hit = this.ctx.combat.damageArea({ ...i, center: c.clone(), radius: r, knockback: o.kb, lift: o.up, falloff: o.falloff ?? 0.3, status: o.status ? this.statusOf(o.status) : undefined, destruction: this.budget(c, r, o.destr ?? clamp(base * 0.4 * (0.6 + this.m), 0, 100)) });
    if (o.pull) for (const e of hit) this.pull(e, c, o.pull);
    return hit;
  }
  /** Damage over time in an area without repeated destruction. */
  dot(c: THREE.Vector3, r: number, base: number, o: AoeOpts = {}) { return this.aoe(c, r, base, { falloff: 0, ...o, destr: o.destr ?? 0, tags: ['dot', 'proc', ...(o.tags ?? [])] }); }
  private hits: { p: THREE.Vector3; r: number; power: number; t: number }[] = [];
  /** Each impact spawns its own debris, so drop weaker repeats that overlap a recent one. */
  private budget(p: THREE.Vector3, r: number, power: number) {
    power = clamp(power, 0, 100);
    if (power <= 0) return 0;
    const now = this.fx.time;
    this.hits = this.hits.filter((h) => now - h.t < 0.5);
    if (power < 60 && (this.hits.length > 10 || this.hits.some((h) => h.power >= power * 0.8 && h.p.distanceTo(p) < Math.max(h.r, r) * 0.6))) return 0;
    this.hits.push({ p: p.clone(), r, power, t: now });
    return power;
  }
  smash(p: THREE.Vector3, r: number, power: number, dir?: THREE.Vector3, type = this.type) {
    power = this.budget(p, r, power);
    if (power > 0) this.ctx.destruction.impact({ point: p.clone(), radius: r, power, type, dir, byPlayer: true });
  }
  rubble(p: THREE.Vector3, kind: SurfaceKind = 'concrete', n = 10, speed = 10) { this.ctx.destruction.debris?.(p, kind, n, speed); }
  pull(e: Entity, c: THREE.Vector3, speed: number) {
    if (!e.alive || e.tags.has('boss') || claimed.has(e)) return;
    const d = V().subVectors(c, e.position); const l = d.length(); if (l < 0.5) return;
    e.applyImpulse(d.multiplyScalar(Math.min(speed, l * 2.5) / l));
  }
  push(e: Entity, from: THREE.Vector3, speed: number, up = 0) {
    if (!e.alive || claimed.has(e)) return;
    const d = V(e.position.x - from.x, 0, e.position.z - from.z).normalize().multiplyScalar(speed); d.y = up; e.applyImpulse(d);
  }
  /** Fling loose props away from (or toward, if negative) a point. */
  shoveProps(c: THREE.Vector3, r: number, speed: number, up = 6, maxMass = 3000, max = 10) {
    for (const q of this.props(c, r, maxMass).sort((a, b) => b.mass - a.mass).slice(0, max)) {
      const v = V().subVectors(q.position, c).setY(0).normalize().multiplyScalar(speed * rand(0.7, 1.2)); v.y = up * rand(0.7, 1.3);
      q.launch(v, this.p, this.info(6, { tags: ['thrown', 'proc'] }));
    }
  }
  heal(frac: number) { this.p.heal(this.p.maxHealth * frac); }
  shield(frac: number, dur: number) { this.apply(this.p, { id: 'shield', duration: dur, magnitude: this.p.maxHealth * frac, source: this.p, powerId: this.powerId }); }
  buff(id: StatusId, dur: number, mag = 1) { this.apply(this.p, { id, duration: dur, magnitude: id === 'regen' ? this.p.maxHealth * mag : mag, source: this.p, powerId: this.powerId }); }
  energy(n: number) { this.p.energy = Math.min(this.p.maxEnergy, this.p.energy + n); }
  play(a: HeroAnim, duration?: number) { this.p.avatar?.play(a, duration ? { duration } : undefined); }
  get scale() { return powerScale(this.p.level); }

  // ---------- gripping bodies ----------
  grip(b: Body, o: { stiff?: number; spin?: number; maxTime?: number } = {}): Grip {
    claimed.get(b)?.();
    const prop = isProp(b);
    b.setHeld(true, this.p);
    if (!prop) this.status(b as Entity, 'held', o.maxTime ?? 12);
    const k = this;
    // Area damage from the same power would shatter held props in the city, so pad their health while gripped.
    const hp = prop ? (b as Prop).health : 0, padded = prop && Number.isFinite(hp) && hp > 0;
    if (padded) b.health = 1e7;
    const unpad = () => { if (padded && b.health > 1e6) b.health = hp; };
    const g: Grip = {
      body: b, pos: b.position.clone(), target: b.position.clone(), vel: V(), stiff: o.stiff ?? 8, spin: o.spin ?? (prop ? 1.5 : 0), t: 0, held: true, radius: b.radius,
      release(v) {
        if (!g.held) return; g.held = false; claimed.delete(b); k.grips.delete(g); live.stop(); unpad();
        if (!isProp(b)) { b.removeStatus('held'); b.object.rotation.x = 0; b.object.rotation.z = 0; }
        b.setHeld(false, k.p);
        if (v) { if (isProp(b)) b.launch(v, k.p); else { b.velocity.set(0, 0, 0); b.applyImpulse(v); } }
      },
      hurl(to, speed, dmg, ho = {}) {
        if (!g.held) return;
        const from = k.center(b);
        if (isProp(b)) {
          const T = Math.max(0.15, from.distanceTo(to) / speed);
          const v = V().subVectors(to, from).divideScalar(T); v.y += 0.5 * 9.81 * T;
          g.held = false; claimed.delete(b); k.grips.delete(g); live.stop(); unpad();
          b.setHeld(false, k.p);
          b.launch(v, k.p, k.info(dmg, { type: ho.type, tags: ['thrown'] }));
          k.follow(b, ho, dmg);
        } else {
          // Drive hurled enemies ourselves so impacts are reliable.
          g.stiff = -1;
          const v = V().subVectors(to, from).normalize().multiplyScalar(speed);
          let t = 0; const tr = ho.trail === false ? null : k.fx.wake(k.pal, b.radius, 12);
          const struck = new Set<Entity>();
          k.run((dt) => {
            if (!g.held) return false;
            t += dt; v.y -= 9.8 * dt * 0.5;
            const step = v.clone().multiplyScalar(dt);
            g.pos.add(step); b.position.copy(g.pos);
            const c = k.center(b); tr?.set(c);
            b.object.rotation.x += dt * 10;
            const other = k.foes(c, b.radius + 0.5).find((e) => e !== b && !struck.has(e));
            if (other && ho.pierce) { struck.add(other); k.hit(other, dmg * 0.6, { kb: v.clone().multiplyScalar(0.4), up: 5, tags: ['thrown'] }); }
            const wall = k.ctx.world.raycast(c.clone().sub(step), step.clone().normalize(), step.length() + b.radius);
            if ((other && !ho.pierce) || wall || g.pos.y <= k.floorY(g.pos) || t > 2.5 || !b.alive) {
              if (wall && wall.normal.y < 0.7) g.pos.copy(b.position.addScaledVector(wall.normal, b.radius));
              g.pos.y = Math.max(g.pos.y, k.ctx.world.groundHeight(g.pos.x, g.pos.z)); b.position.copy(g.pos);
              g.release(v.clone().multiplyScalar(0.15));
              k.hit(b, dmg, { tags: ['thrown'], type: ho.type, status: ['stun', 1.2] });
              k.landImpact(c, dmg, ho, other ?? null, b);
              return false;
            }
          }, () => { if (tr) tr.alive = false; if (g.held) g.release(); });
        }
      },
      consume() {
        if (!g.held) return;
        if (isProp(b)) { g.release(); k.ctx.props.remove(b); }
        else { g.release(); k.hit(b, 400, { tags: ['ultimate'] }); }
      },
    };
    const live = this.run((dt) => {
      g.t += dt;
      if (isProp(b) ? !b.held : !b.alive) { g.release(); return false; }
      if (g.stiff < 0) return;
      if (g.t > (o.maxTime ?? (prop ? 12 : 5))) { g.release(); return false; }
      if (g.stiff > 0) { const a = 1 - Math.exp(-g.stiff * dt); g.vel.subVectors(g.target, g.pos).multiplyScalar(a / Math.max(dt, 1e-3)); g.pos.addScaledVector(g.vel, dt); }
      b.position.copy(g.pos); b.velocity.set(0, 0, 0);
      if (isProp(b)) { b.object.rotation.x += g.spin * dt; b.object.rotation.z += g.spin * 0.6 * dt; }
      else { b.object.rotation.z = Math.sin(g.t * 3) * 0.25; b.object.rotation.x = Math.sin(g.t * 2.3) * 0.2 - 0.2; }
    });
    claimed.set(b, () => g.release());
    this.grips.add(g);
    if (prop && !(b as Prop).held) g.release();
    return g;
  }
  private landImpact(c: THREE.Vector3, dmg: number, ho: HurlOpts, e: Entity | null, self?: Body) {
    const r = ho.radius ?? 3;
    if (r > 0) {
      for (const f of this.foes(c, r)) if (f !== self) this.hit(f, dmg * 0.6, { kb: 8, up: 5, tags: ['thrown', 'aoe'], type: ho.type });
      this.smash(c, r, ho.destr ?? dmg * 0.5);
    }
    ho.onHit?.(c, e);
  }
  private follow(b: Prop, ho: HurlOpts, dmg: number) {
    const tr = ho.trail === false ? null : this.fx.wake(this.pal, Math.min(1.5, b.radius * 0.6), 12);
    if (tr) this.run(() => { tr.set(b.position); }, () => { tr.alive = false; });
    this.track(b, (p) => { if (tr) tr.alive = false; this.landImpact(p, dmg, ho, this.foes(p, b.radius + 1.5)[0] ?? null); });
  }
  /** Grab up to n bodies near p: enemies and/or props, topping up with torn street slabs. */
  gather(p: THREE.Vector3, r: number, n: number, o: { foes?: boolean; props?: boolean; fill?: 'slab' | 'rubble' | 'boulder' | 'ice' | false; maxMass?: number; foeMass?: number; size?: number; heavy?: boolean; object?: () => THREE.Object3D } = {}): Grip[] {
    const out: Grip[] = [];
    if (o.foes) for (const e of this.nearest(p, r)) { if (out.length >= n) break; if (this.movable(e, o.foeMass ?? 1500)) out.push(this.grip(e)); }
    if (o.props !== false) {
      // The real city has hundreds of small props; prefer substantial ones and leave room for torn pavement.
      const topped = !!o.fill;
      const score = (q: Prop) => (o.heavy ? -(q.mass / (400 + q.position.distanceToSquared(p))) : q.position.distanceTo(p) - Math.min(8, Math.sqrt(q.mass) * 0.25));
      const ps = this.props(p, r, o.maxMass ?? 4000).filter((q) => !topped || q.mass >= 25).map((q) => ({ q, s: score(q) })).sort((a, b) => a.s - b.s);
      const cap = topped ? Math.max(out.length, Math.ceil(n * 0.65)) : n;
      for (const { q } of ps) { if (out.length >= cap) break; const g = this.grip(q); if (g.held) out.push(g); }
    }
    const fill = o.fill === undefined ? 'rubble' : o.fill;
    while (fill && out.length < n) {
      const a = rand(0, 6.283), d = rand(2, Math.min(r, 10));
      const at = this.ground(V(p.x + Math.cos(a) * d, p.y + 1, p.z + Math.sin(a) * d));
      const q = this.spawnProp(fill, at.add(V(0, 0.5, 0)), (o.size ?? 1) * rand(0.7, 1.3), o.object?.());
      if (!q) break;
      this.fx.dust(at, 1.5, 3); this.fx.debris(at, 3, 5, 0.15);
      out.push(this.grip(q));
    }
    return out;
  }
  /** Temporary physics prop. Masonry and slabs always use this pack's fractured meshes. */
  spawnProp(kind: string, at: THREE.Vector3, size: number, obj?: THREE.Object3D): Prop | null {
    if (!this.ctx.props) return null;
    const q = this.ctx.props.spawn(kind, at, size, obj ?? rubbleMesh(kind, size * 0.6)) ?? null;
    // The city derives mass from the bounding box, which overstates irregular chunks.
    if (q) q.mass = Math.min(q.mass, Math.max(20, (kind === 'slab' ? 250 : 500) * size ** 3));
    return q;
  }
  /** Lift an enemy, hold, then optionally slam. Bosses and heavy foes are only staggered. */
  lift(e: Entity, h: number, dur: number, slam = 0, onSlam?: (p: THREE.Vector3) => void): Grip | null {
    if (!this.movable(e, 2500 * this.s)) { this.status(e, 'slow', dur, 0.5); if (slam) this.later(dur, () => { this.hit(e, slam); onSlam?.(e.position.clone()); }); return null; }
    const g = this.grip(e, { stiff: 5, maxTime: dur + 2 });
    const base = e.position.clone();
    this.during(dur, (_k, _dt, t) => { if (!g.held) return false; g.target.set(base.x, base.y + h + Math.sin(t * 3) * 0.25, base.z); }, () => {
      if (!g.held) return;
      if (slam && !this.disposed) this.slamDown(g, slam, onSlam); else g.release();
    });
    return g;
  }
  slamDown(g: Grip, dmg: number, onSlam?: (p: THREE.Vector3) => void, r = 3) {
    const fl = this.ctx.world.floorHeight(g.pos.x, g.pos.z, g.pos.y + 0.5) + (isProp(g.body) ? g.radius * 0.5 : 0);
    const y0 = g.pos.y; g.stiff = 0;
    this.during(0.16, (k) => { g.pos.y = lerp(y0, fl, easeIn(k)); g.body.position.copy(g.pos); }, () => {
      if (!g.held) return;
      const at = V(g.pos.x, fl, g.pos.z); g.release();
      if (this.disposed) return;
      if (!isProp(g.body)) this.hit(g.body, dmg, { status: ['stun', 1], tags: ['thrown'] });
      this.aoe(at, r, dmg * 0.4, { kb: 6, up: 4 });
      onSlam?.(at);
    });
  }

  // ---------- projectiles ----------
  shoot(o: ShotOpts) {
    const c = o.color ?? this.pal, p = o.from.clone(), speed = o.speed ?? 60, size = o.size ?? 0.3;
    const v = (o.dir ? o.dir.clone() : V().subVectors(o.to ?? this.aimAt(), p)).normalize().multiplyScalar(speed);
    if (o.curve) v.add(o.curve);
    const start = () => {
      const tr = o.trail === 0 ? null : this.fx.wake(c, o.trail ?? size * 0.6, 16);
      tr?.set(p);
      const struck = new Set<Entity>(); let dist = 0; const seed = rand(0, 9);
      const maxD = o.range ?? 120;
      this.run((dt, t) => {
        let home = o.home;
        if (home && !home.alive) home = o.home = null;
        const goal = home ? this.center(home) : o.curve && o.to ? o.to : null;
        if (goal) {
          const want = V().subVectors(goal, p).normalize().multiplyScalar(speed);
          v.lerp(want, 1 - Math.exp(-(o.turn ?? 6) * (o.curve ? Math.min(3, 0.3 + t * 3) : 1) * dt)).setLength(speed);
        }
        if (o.gravity) v.y -= o.gravity * dt;
        const step = v.clone().multiplyScalar(dt), L = step.length(), d = step.clone().divideScalar(L || 1);
        const w = o.noWorld ? null : this.ctx.world.raycast(p, d, L);
        const reach = w ? w.dist : L;
        const eh = this.ctx.entities.raycast(p, d, reach + (o.radius ?? 0.3), (e) => e.alive && e.team === 'monster' && !struck.has(e));
        let e = eh?.entity ?? null;
        if (!e && (o.radius ?? 0) > 0.5) e = this.foes(p, o.radius!).find((f) => !struck.has(f)) ?? null;
        if (e) {
          const at = eh ? eh.point.clone() : this.center(e);
          struck.add(e); o.hit?.(at, e, d.clone().negate());
          if (!o.pierce) return false;
        }
        if (w) { o.hit?.(w.point.clone(), null, w.normal.clone()); return false; }
        if (!home && o.to && o.noWorld && p.distanceTo(o.to) <= L) { o.hit?.(o.to.clone(), null, UP.clone()); return false; }
        p.add(step); dist += L;
        if (dist > maxD || t > (o.life ?? 4)) { o.hit?.(p.clone(), null, UP.clone()); return false; }
        tr?.set(p);
        if (o.draw) o.draw(p, v, t, dt);
        else if (c.kinetic) { if (Math.random() < dt * 20) this.fx.warp(p, size * 4, 0.2); }
        else {
          this.fx.sprite(p, size * 3, c.glow, 0.6, 'glow'); this.fx.sprite(p, size * 1.8, c.glow, 1, 'core', seed);
        }
      }, () => { if (tr) tr.alive = false; });
    };
    if (o.delay) this.later(o.delay, start); else start();
  }

  /** Chain from a starting enemy through neighbours. */
  chain(from: Entity, n: number, r: number, f: (a: Entity, b: Entity, i: number) => void, gap = 0.07) {
    const seen = [from]; let cur = from;
    for (let i = 0; i < n; i++) {
      const nx = this.nearest(cur.position, r, seen)[0]; if (!nx) break;
      const a = cur; seen.push(nx); cur = nx;
      this.later(gap * (i + 1), () => f(a, nx, i));
    }
    return seen.length - 1;
  }

  // ---------- movement ----------
  /** Drive the player along a path for `dur` seconds. */
  dash(to: THREE.Vector3, dur: number, o: { arc?: number; each?: (p: THREE.Vector3, k: number) => void; end?: () => void; ease?: boolean } = {}) {
    const from = this.pos.clone(), dest = to.clone(); let t = 0, fin = false;
    const prev = V();
    const stop = () => { if (fin) return; fin = true; off(); this.rt.state['powersB.dash'] = null; };
    (this.rt.state['powersB.dash'] as (() => void) | null)?.();
    const off = this.p.addOverride({
      id: 'powersB.dash', priority: 50, update: (dt, pl) => {
        if (fin) return false;
        t += dt; const k = Math.min(1, t / dur), e = o.ease === false ? k : easeOut(k) * 0.5 + k * 0.5;
        prev.copy(pl.position);
        const want = V().lerpVectors(from, dest, e); want.y += Math.sin(k * Math.PI) * (o.arc ?? 0);
        pl.velocity.subVectors(want, pl.position).divideScalar(Math.max(dt, 1e-3));
        pl.moveAndCollide(dt);
        o.each?.(pl.position, k);
        if (k >= 1) { pl.velocity.multiplyScalar(0.1); stop(); o.end?.(); }
        return true;
      },
    });
    this.rt.state['powersB.dash'] = stop;
    this.later(dur + 0.5, () => { if (!fin) { stop(); o.end?.(); } });
    return stop;
  }
  override(id: string, priority: number, update: (dt: number) => boolean) {
    const off = this.p.addOverride({ id: `powersB.${id}.${++uid}`, priority, update: (dt) => !this.disposed && update(dt) });
    this.rt.onDispose(off); return off;
  }
  /** Safe destination along dir. */
  blinkDest(dir: THREE.Vector3, dist: number, from = this.pos) {
    const o = from.clone().add(V(0, 1, 0)), d = dir.clone().normalize();
    const w = this.ctx.world.raycast(o, d, dist + 0.8);
    const L = w ? Math.max(0, w.dist - 1) : dist;
    const p = from.clone().addScaledVector(d, L);
    const fl = this.ctx.world.floorHeight(p.x, p.z, p.y + 2);
    if (p.y < fl || this.p.onGround && p.y - fl < 3) p.y = fl;
    return p;
  }
  moveDir() { const w = this.p.wishDir(V()); return w.lengthSq() > 0.01 ? w.setY(0).normalize() : this.fwd(); }
  get airborne() { return !this.p.onGround && this.pos.y - this.floorY(this.pos) > 1.2; }
  get sprinting() { return (this.px.sprinting ?? !!this.ctx.input?.down('sprint')) && Math.hypot(this.p.velocity.x, this.p.velocity.z) > 4; }

  /** Hover/fly on held jump while airborne. */
  hover(o: { speed: number; rise?: number; maxTime?: number; glide?: boolean; prio?: number; draw: (dt: number, t: number, vel: THREE.Vector3) => void; start?: () => void; end?: () => void }) {
    let on = false, t = 0, used = 0, air = 0;
    const mark = this.mark();
    const finish = () => { if (on) { on = false; o.end?.(); } };
    this.rt.onDispose(finish);
    this.run((dt) => {
      if (this.p.onGround) { used = 0; air = 0; } else air += dt;
      if (on) o.draw(dt, t, this.p.velocity);
    });
    this.override('hover.' + this.id, o.prio ?? 5, (dt) => {
      const inp = this.ctx.input;
      const want = inp.down('jump') && !this.p.onGround && !this.p.flying && air > 0.25 && used < (o.maxTime ?? Infinity) && !this.px.drive && this.p.controlEnabled !== false;
      if (!want) { finish(); return false; }
      if (!on) { on = true; t = 0; mark(); o.start?.(); }
      t += dt; used += dt;
      const w = this.p.wishDir(V()).multiplyScalar(o.speed * (inp.down('sprint') ? 1.6 : 1));
      w.y = o.glide ? -2.5 : inp.down('descend') ? -8 : o.rise ?? 3;
      this.p.velocity.lerp(w, 1 - Math.exp(-5 * dt));
      this.p.moveAndCollide(dt);
      this.p.avatar?.setLocomotion(o.glide ? 'fly' : 'hover', this.p.velocity.length());
      return true;
    });
  }

  // ---------- shared flourishes ----------
  /** Briefly darken the sky, then restore whatever weather was there. */
  dim(dur: number) {
    this.during(dur, () => {}, this.fx.overcast());
  }
  castFx(at = this.sock('handR'), size = 1) { this.fx.warp(at, 1.5 * size * this.s, 0.35); this.fx.flash(at, this.pal, 0.8 * size * this.s, 0.2); }
  /** Escalating ground blast. */
  blast(p: THREE.Vector3, r: number, dmg: number, o: AoeOpts & { fx?: boolean; c?: Pal } = {}) {
    if (o.fx !== false) this.fx.explode(p, o.c ?? this.pal, r * 0.75);
    return this.aoe(p, r, dmg, { kb: 10, up: 6, ...o });
  }
  ringPts(c: THREE.Vector3, r: number, n: number, off = 0) { return Array.from({ length: n }, (_, i) => c.clone().add(ringDir(off + (i / n) * Math.PI * 2).multiplyScalar(r))); }
}
