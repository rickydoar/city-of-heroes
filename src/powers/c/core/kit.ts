import * as THREE from 'three';
import type { BaseKitStats, BaseMove, BaseMoveEvent, DamageInfo, DamageType, Entity, GameContext, GameEvents, HeroAnim, HeroSocket, Player, PowerId, PowerRuntime, Prop, StatusEffect, StatusId, Vec3 } from '@/contracts';
import { D, Fx, P, R, V, UP, WHITE, easeOut, rnd, crystalGeo, type Shape, type Trail } from '../fx/fx';
import { PAL, VAPOR, cataclysm, shatter, skyBolt, explosion, flash, groundDecal, groundFx, hitFx, orb, orient, shockRing, trailFx, type El } from '../fx/recipes';
import { Hub, hub, type Cell, type WorldEvent } from './world';

export const center = (e: Entity, out = V()) => out.set(e.position.x, e.position.y + e.height * 0.55, e.position.z);
export const flat = (v: Vec3) => { v.y = 0; return v.lengthSq() < 1e-6 ? v.set(0, 0, -1) : v.normalize(); };
export const isProp = (o: Prop | Entity): o is Prop => 'launch' in o;
export const MELEE: BaseMove[] = ['punch', 'kick', 'finisher', 'airAttack', 'sprintAttack'];

export interface HitEv { e: Entity; info: DamageInfo; dealt: number; ab: string; proc: boolean; tags: string[] }
export interface Hooks {
  hit: HitEv;                       // direct damage from this power
  anyHit: HitEv;                    // any damage dealt by the player (non-proc)
  kill: { e: Entity; info: DamageInfo; mine: boolean };
  hurt: { info: DamageInfo; src?: Entity; dealt: number };
  cast: { ab: string; p: Vec3; target: Entity | null };
  impact: { ab: string; p: Vec3; e: Entity | null };  // projectile / strike landed
  end: { ab: string; p: Vec3 };     // an ability's effect finished
  tick: { dt: number };             // 4 Hz
  frame: { dt: number };
  world: { kind: WorldEvent; p: Vec3; data: any };
  low: {};                          // health crossed below 35%
  status: { e: Entity; id: StatusId };
  zone: { z: Zone; e: Entity };
  still: { t: number };
  cell: { e: Entity; el: El; c: Cell | null }; // enemy standing in an elemental cell (2 Hz)
}
type HookName = keyof Hooks | BaseMove | 'melee';
type HookArg<N extends HookName> = N extends keyof Hooks ? Hooks[N] : BaseMoveEvent;

export interface DmgOpts { kb?: number; up?: number; dir?: Vec3; tags?: string[]; type?: DamageType; proc?: boolean; ab?: string; at?: Vec3 }
export interface AoeOpts extends DmgOpts { el?: El; destr?: number; status?: [StatusId, number, number]; fx?: boolean | 'small'; falloff?: number; world?: boolean; big?: boolean }
export interface Proj {
  p: Vec3; v: Vec3; t: number; dead: boolean; target: Entity | null; hitSet: Set<Entity>; size: number; el: El; shape?: Shape; obj?: THREE.Object3D; data: any;
}
export interface ProjOpts {
  from: Vec3; to?: Vec3; dir?: Vec3; speed?: number; el?: El; size?: number; ab?: string; target?: Entity | null; home?: number;
  pierce?: number; life?: number; grav?: number; radius?: number; obj?: THREE.Object3D; noShape?: boolean; trail?: boolean; quietTrail?: boolean;
  onHit: (p: Vec3, e: Entity | null, pr: Proj) => void; onTick?: (pr: Proj, dt: number) => void; data?: any; noWorld?: boolean;
}
export interface Zone {
  p: Vec3; r: number; t: number; life: number; el: El; ab: string; dead: boolean; inside: Entity[]; data: any; follow?: Entity | null;
  tick?: (z: Zone, inside: Entity[]) => void; frame?: (z: Zone, dt: number) => void; end?: (z: Zone) => void; shapes: Shape[];
}
export interface ZoneOpts { r: number; life: number; el?: El; ab?: string; dps?: number; every?: number; status?: [StatusId, number, number]; tick?: Zone['tick']; frame?: Zone['frame']; end?: Zone['end']; follow?: Entity | null; fx?: number; decal?: boolean; data?: any; pull?: number }

export interface Minion { p: Vec3; obj: THREE.Object3D; t: number; life: number; target: Entity | null; cd: number; dead: boolean; i: number; data: any }
export interface MinionOpts { life: number; make: (i: number) => THREE.Object3D; speed?: number; range?: number; rate?: number; hover?: number; attack: (m: Minion, e: Entity) => void; frame?: (m: Minion, dt: number) => void; orbit?: number; end?: (m: Minion) => void; leash?: number }

/** Global proc counters, read by the harness to confirm each talent fired. */
export const procLog: Record<string, number> = {};

const EL_OF: Partial<Record<PowerId, El>> = { fire: 'fire', ice: 'ice', lightning: 'elec' };

export class K {
  ctx: GameContext; pl: Player; fx: Fx; hub: Hub; el: El; type: DamageType; pid: PowerId;
  m: number;   // mastery 0..1
  s: number;   // visual scale
  hooks = new Map<string, { fn: (a: any) => void; node: string }[]>();
  mem = new Map<number, Record<string, any>>();
  st: Record<string, any> = {};
  zones: Zone[] = []; minions: Minion[] = [];
  cur = '';     // node currently being installed
  ab = '';      // ability currently resolving
  private cds = new Map<string, number>();
  private before: { fn: (e: BaseMoveEvent) => void; node: string; moves: string[] }[] = [];
  private statFns: ((s: BaseKitStats) => void)[] = [];
  private animFns: ((m: BaseMove, step: number) => HeroAnim | null)[] = [];
  private cleanup: (() => void)[] = [];
  private lastMove = new Map<string, number>();
  now = 0; private tickAcc = 0; private wasLow = false; stillT = 0; combatT = -99;
  disposed = false;
  /** multiplier hook for outgoing damage of this kit */
  amps: ((e: Entity, base: number, o: DmgOpts) => number)[] = [];

  constructor(readonly rt: PowerRuntime, readonly prefix: string, el?: El, pid?: PowerId) {
    this.ctx = rt.ctx; this.pl = rt.player ?? rt.ctx.player; this.hub = hub(this.ctx); this.fx = this.hub.fx;
    this.pid = pid ?? (rt.powerId as PowerId);
    this.el = el ?? EL_OF[this.pid] ?? 'force'; this.type = PAL[this.el].type;
    this.m = Math.min(1, Math.max(0, rt.mastery || 0)); this.s = 0.75 + this.m * 1.25;
    this.hub.dmgScale = rt.dmg(1);
  }

  // ---------- setup ----------
  has(id: string) { return this.rt.has(id.includes('.') ? id : `${this.prefix}.${id}`); }
  get id() { return this.prefix; }
  onDispose(fn: () => void) { this.cleanup.push(fn); }
  listen<E extends keyof GameEvents>(k: E, fn: (e: GameEvents[E]) => void) { this.onDispose(this.ctx.events.on(k, fn)); }

  start() {
    const ctx = this.ctx;
    this.onDispose(this.hub.attach(this));
    kits(ctx).add(this);
    this.hub.hurt = (e, el, dps, c) => worldHurt(ctx, e, el, dps, c);
    this.onDispose(() => { kits(ctx).delete(this); if (!kits(ctx).size) this.hub.hurt = null; });

    if (ctx.kit) {
      this.onDispose(ctx.kit.addModifier({
        id: `powersC.${this.prefix}`, priority: 10,
        stats: (s) => { for (const f of this.statFns) f(s); },
        before: (e) => { for (const b of this.before) if (b.moves.includes(e.move) || (b.moves[0] === 'melee' && MELEE.includes(e.move))) this.guard(b.node, () => b.fn(e)); },
        after: (e) => this.move(e),
        anim: (m, st) => { for (const f of this.animFns) { const a = f(m, st); if (a) return a; } return null; },
      }));
    }
    this.listen('entity:damaged', ({ target, info, dealt }) => {
      if (target === this.pl) {
        if (dealt <= 0 && (this.evading(info) || info.amount <= 0)) return;
        this.combatT = this.now;
        this.fire('hurt', { info, src: info.source, dealt });
        const low = this.pl.health < this.pl.maxHealth * 0.35;
        if (low && !this.wasLow && this.pl.health > 0) this.fire('low', {});
        this.wasLow = low;
        return;
      }
      if (info.source !== this.pl || target.team !== 'monster') return;
      this.combatT = this.now;
      const tags = info.tags ?? [];
      if (tags.includes('dot')) return;
      const ev: HitEv = { e: target, info, dealt, ab: info.abilityId ?? '', proc: tags.includes('proc'), tags };
      if (ev.proc) return;
      if (info.powerId === this.pid && this.ownsHits) this.fire('hit', ev);
      this.fire('anyHit', ev);
    });
    this.listen('entity:killed', ({ target, info }) => {
      if (target.team !== 'monster') return;
      const mine = info.powerId === this.pid || (info.source === this.pl && !!this.mem.get(target.id)?.touched);
      if (info.source === this.pl || mine || this.mem.has(target.id)) this.fire('kill', { e: target, info, mine });
      this.mem.delete(target.id);
    });
    this.onDispose(this.hub.on((kind, p, data) => this.fire('world', { kind, p, data })));

    let airT = 0, wasGround = this.pl.onGround, vy = 0;
    this.rt.run((dt) => {
      if (this.disposed) return false;
      this.now += dt;
      this.hub.drive(this, dt);
      // Fallbacks in case the engine kit does not emit movement events.
      const g = this.pl.onGround;
      if (wasGround && !g && this.pl.velocity.y > 2) this.fallback('jump');
      if (!g) { airT += dt; vy = Math.min(vy, this.pl.velocity.y); }
      if (!g) this.peak = Math.max(this.peak, this.air); else if (wasGround && (this.groundT += dt) > 0.3) this.peak = 0;
      if (!wasGround && g) { this.groundT = 0; if (airT > 0.25) this.fallback('land', -vy); airT = 0; vy = 0; }
      wasGround = g;
      if (!ctx.kit && ctx.input?.pressed('dodge')) this.fallback('dodge');
      this.fire('frame', { dt });
      this.stepZones(dt); this.stepMinions(dt);
      this.tickAcc += dt;
      if (this.tickAcc >= 0.25) {
        const sp = Math.hypot(this.pl.velocity.x, this.pl.velocity.z);
        this.stillT = sp < 0.5 ? this.stillT + this.tickAcc : 0;
        if (this.sprinting) this.fallback('sprint');
        if (this.stillT > 1) this.fire('still', { t: this.stillT });
        if (this.wasLow && this.pl.health > this.pl.maxHealth * 0.5) this.wasLow = false;
        this.fire('tick', { dt: this.tickAcc });
        this.tickAcc = 0;
      }
      return true;
    });
    this.rt.onDispose(() => this.dispose());
  }
  ownsHits = true;
  /** Highest altitude of the current or just-finished jump. */
  peak = 0; private groundT = 0;
  /** Shorten a running cooldown through the game module. */
  refund(ab: string, seconds?: number) { this.ctx.events.emitAny('ability:cooldown', { abilityId: ab === '*' || ab.includes('.') ? ab : `${this.prefix}.${ab}`, seconds }); }
  get sprinting() { const sp = Math.hypot(this.pl.velocity.x, this.pl.velocity.z), eng = (this.pl as { sprinting?: boolean }).sprinting; if (eng !== undefined) return eng || sp > (this.pl.locomotion?.runSpeed ?? 7) * 1.25; return (this.ctx.input?.down('sprint') && sp > 3) || sp > (this.pl.locomotion?.runSpeed ?? 7) * 1.25; }
  get inCombat() { return this.now - this.combatT < 6; }

  private fallback(move: BaseMove, mag = 0) {
    if (this.now - (this.lastMove.get(move) ?? -9) < (move === 'sprint' ? 0.3 : 0.2)) return;
    const d = this.pl.velocity.lengthSq() > 0.1 ? flat(this.pl.velocity.clone()) : this.fwd();
    this.move({ move, step: Math.round(mag), origin: this.pl.position.clone(), dir: d, targets: [], damage: { amount: mag, type: 'physical', source: this.pl }, cancelled: false });
  }
  private move(e: BaseMoveEvent) {
    if (e.cancelled || (e as { available?: boolean }).available === false) return;
    if (e.move === 'jump' || e.move === 'land' || e.move === 'dodge' || e.move === 'sprint') {
      if (this.now - (this.lastMove.get(e.move) ?? -9) < (e.move === 'sprint' ? 0.24 : 0.2)) return;
      this.lastMove.set(e.move, this.now);
    }
    if (MELEE.includes(e.move)) { this.fire('melee', e); if (e.targets.length) this.combatT = this.now; }
    this.fire(e.move, e);
  }
  dispose() {
    if (this.disposed) return;
    this.disposed = true;
    for (const z of this.zones) this.killZone(z, false);
    for (const m of this.minions) this.fx.root.remove(m.obj);
    this.zones = []; this.minions = [];
    this.fx.clearOwner(this);
    for (const f of this.cleanup.reverse()) { try { f(); } catch (err) { console.error('[powersC]', err); } }
    this.cleanup = [];
  }

  // ---------- hooks ----------
  on<N extends HookName>(n: N | N[], fn: (a: HookArg<N>) => void) {
    for (const k of Array.isArray(n) ? n : [n]) {
      let l = this.hooks.get(k); if (!l) this.hooks.set(k, (l = []));
      l.push({ fn, node: this.cur });
    }
  }
  /** Hook restricted to one ability id. */
  onAb<N extends 'cast' | 'impact' | 'end' | 'hit'>(n: N, ab: string, fn: (a: Hooks[N]) => void) {
    const id = ab.includes('.') ? ab : `${this.prefix}.${ab}`;
    this.on(n, (a: any) => { if (a.ab === id) fn(a); });
  }
  pre(moves: BaseMove | 'melee' | (BaseMove | 'melee')[], fn: (e: BaseMoveEvent) => void) { this.before.push({ fn, node: this.cur, moves: Array.isArray(moves) ? moves : [moves] }); }
  stats(fn: (s: BaseKitStats) => void) { this.statFns.push(fn); this.proc(); }
  anim(fn: (m: BaseMove, step: number) => HeroAnim | null) { this.animFns.push(fn); }
  /** Modifiers run before the engine checks invulnerability and dodge frames. */
  private evading(info: DamageInfo) { return this.pl.invulnerable || this.pl.statuses.has('invulnerable') || (((this.pl as { iframes?: number }).iframes ?? 0) > 0 && !info.tags?.includes('dot')); }
  /** Modify incoming damage to the player. Return a multiplier, or null to negate. */
  guardIn(fn: (info: DamageInfo) => number | null | void) {
    const node = this.cur;
    this.onDispose(this.ctx.combat.addModifier((t, info) => {
      if (t !== this.pl || this.disposed || this.evading(info)) return info;
      let r: number | null | void = undefined;
      this.guard(node, () => { r = fn(info); }, true);
      if (r === undefined) return info;
      this.proc(node);
      return r === null ? null : { ...info, amount: info.amount * r };
    }));
  }
  /** Modify any outgoing player damage. */
  ampOut(fn: (e: Entity, info: DamageInfo) => number | void) {
    const node = this.cur;
    this.onDispose(this.ctx.combat.addModifier((t, info) => {
      if (info.source !== this.pl || t === this.pl || this.disposed) return info;
      let r: number | void = undefined;
      this.guard(node, () => { r = fn(t, info); }, true);
      if (r === undefined || r === 1) return info;
      this.proc(node);
      return { ...info, amount: info.amount * r };
    }));
  }
  fire<N extends HookName>(n: N, a: HookArg<N>) {
    const l = this.hooks.get(n); if (!l) return;
    for (const h of l) this.guard(h.node, () => h.fn(a), n === 'frame' || n === 'tick' || n === 'world' || n === 'anyHit' || n === 'still' || n === 'cell' || n === 'zone' || n === 'status');
  }
  private guard(node: string, fn: () => void, silent = false) {
    const prev = this.cur; this.cur = node;
    try { fn(); if (!silent) this.proc(node); } catch (err) { console.error(`[powersC] ${node}`, err); procLog['!error:' + node] = (procLog['!error:' + node] ?? 0) + 1; }
    this.cur = prev;
  }
  proc(node = this.cur) { if (node) procLog[node] = (procLog[node] ?? 0) + 1; }
  /** Internal cooldown gate; also records a proc. */
  cd(key: string, sec: number) {
    const k = this.cur + key;
    if ((this.cds.get(k) ?? -1) > this.now) return false;
    this.cds.set(k, this.now + sec); this.proc(); return true;
  }
  chance(p: number) { return (this.ctx.rand?.() ?? Math.random()) < p; }
  /** Per-entity scratch memory. */
  of(e: Entity) { let m = this.mem.get(e.id); if (!m) { m = {}; this.mem.set(e.id, m); if (this.mem.size > 300) this.mem.delete(this.mem.keys().next().value!); } return m; }
  /** Count up a per-entity stack; returns true and resets on reaching n. */
  stack(e: Entity, key: string, n: number) { const m = this.of(e); m[key] = (m[key] ?? 0) + 1; if (m[key] >= n) { m[key] = 0; return true; } return false; }
  count(key: string, n: number) { this.st[key] = (this.st[key] ?? 0) + 1; if (this.st[key] >= n) { this.st[key] = 0; return true; } return false; }

  // ---------- scheduling ----------
  run(fn: (dt: number, t: number) => boolean | void) {
    const node = this.cur;
    return this.fx.run((dt, t) => { const prev = this.cur; this.cur = node; try { return fn(dt, t); } catch (err) { console.error(`[powersC] ${node}`, err); procLog['!error:' + node] = 1; return false; } finally { this.cur = prev; } }, this);
  }
  after(s: number, fn: () => void) { return this.run((_, t) => { if (t >= s) { fn(); return false; } }); }
  every(s: number, n: number, fn: (i: number) => void, immediate = true) { for (let i = 0; i < n; i++) { if (i === 0 && immediate) fn(0); else this.after(s * (immediate ? i : i + 1), () => fn(i)); } }
  /** Keep a shape alive only as long as this kit. */
  keep<T extends Shape>(s: T): T { this.onDispose(() => s.kill()); return s; }
  attach(o: THREE.Object3D) { this.fx.root.add(o); this.onDispose(() => this.fx.root.remove(o)); return o; }
  drawer(fn: (fx: Fx) => void) { this.fx.drawers.add(fn); const off = () => { this.fx.drawers.delete(fn); }; this.onDispose(off); return off; }

  // ---------- queries ----------
  get pos() { return this.pl.position; }
  get chest() { return center(this.pl); }
  hand(left = false) { return this.sock(left ? 'handL' : 'handR'); }
  /** The hand reaching furthest forward: where two-handed casts originate whatever the rig's pose. */
  muzzle() { const a = this.hand(), b = this.hand(true), f = this.fwd(); const da = a.dot(f), db = b.dot(f); const m = Math.abs(da - db) < 0.15 ? a.lerp(b, 0.5) : da > db ? a : b; return m.addScaledVector(f, 0.25); }
  sock(s: HeroSocket) {
    const a = this.pl.avatar;
    if (a?.socketWorld) { const v = a.socketWorld(s, V()); if (v && v.distanceToSquared(this.pl.position) < 100) return v; }
    return center(this.pl);
  }
  fwd() { return V(-Math.sin(this.pl.yaw), 0, -Math.cos(this.pl.yaw)); }
  aim(range = 80) {
    const a = this.pl.aimPoint(range);
    let e = a.entity && a.entity.alive && a.entity.team === 'monster' ? a.entity : null;
    const p = a.point.clone();
    if (!e) { // generous assist
      const o = this.chest, d = p.clone().sub(o).normalize(); let best = 0.97;
      for (const h of this.foes(o, range)) { const c = center(h).sub(o); const dist = c.length(); const dot = c.divideScalar(dist).dot(d) + Math.min(0.02, h.radius / dist); if (dot > best) { best = dot; e = h; } }
      if (e) center(e, p);
    }
    return { p, e, n: a.normal };
  }
  aimDir(from = this.chest, range = 80) { return this.aim(range).p.sub(from).normalize(); }
  /** Ground target under the crosshair, clamped to range. */
  aimGround(range = 50) {
    const { p, e } = this.aim(range);
    const d = p.clone().sub(this.pos);
    if (!e && d.length() >= range * 0.98) { const f = this.nearest(this.pos.clone().addScaledVector(flat(d.clone()), range * 0.5), range * 0.5); if (f) return this.ground(f.position); }
    if (d.length() > range) p.copy(this.pos).addScaledVector(d.normalize(), range);
    return this.ground(p);
  }
  /** Ground target kept at least `min` meters away, for large blasts. */
  aimFar(range: number, min: number) {
    const g = this.aimGround(range), d = g.clone().sub(this.pos).setY(0);
    if (d.length() >= min) return g;
    const q = this.pos.clone().addScaledVector(d.lengthSq() > 0.5 ? d.normalize() : this.fwd(), min);
    return this.ground(q.setY(this.pos.y + 2));
  }
  ground(p: Vec3) { return this.hub.ground(p); }
  foes(p: Vec3, r: number) { return this.ctx.entities.hostiles('player', p, r).filter((e) => e.alive); }
  nearest(p: Vec3, r: number, not?: Entity | Set<Entity> | Entity[]) {
    let best: Entity | null = null, bd = Infinity;
    for (const e of this.foes(p, r)) {
      if (not && (not === e || (not instanceof Set ? not.has(e) : Array.isArray(not) && not.includes(e)))) continue;
      const d = e.position.distanceToSquared(p); if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  near(p: Vec3, r: number, n: number, not?: Entity) { return this.foes(p, r).filter((e) => e !== not).sort((a, b) => a.position.distanceToSquared(p) - b.position.distanceToSquared(p)).slice(0, n); }
  inCone(o: Vec3, dir: Vec3, range: number, half: number) {
    const d = dir.clone().normalize(), c = Math.cos(half);
    return this.foes(o, range).filter((e) => { const v = center(e).sub(o); const l = v.length(); return l < e.radius + 1.5 || v.divideScalar(l).dot(d) > c - Math.min(0.3, e.radius / l); });
  }
  inLine(a: Vec3, b: Vec3, w: number) {
    const ab = b.clone().sub(a), L = ab.length(); ab.divideScalar(L || 1);
    return this.foes(a.clone().lerp(b, 0.5), L / 2 + w).filter((e) => { const v = center(e).sub(a); const t = Math.max(0, Math.min(L, v.dot(ab))); return v.addScaledVector(ab, -t).length() < w + e.radius; });
  }
  is(e: Entity, s: StatusId) { return e.statuses.has(s); }
  big(e: Entity) { return e.tags.has('boss') || e.tags.has('huge'); }

  // ---------- combat ----------
  dmg(e: Entity, base: number, o: DmgOpts = {}) {
    if (!e.alive) return 0;
    for (const a of this.amps) base = a(e, base, o);
    const tags = o.tags ? [...o.tags] : [];
    if (o.proc ?? !!this.cur) tags.push('proc');
    let kb: Vec3 | undefined;
    if (o.kb || o.up) { kb = o.dir ? flat(o.dir.clone()) : flat(e.position.clone().sub(o.at ?? this.pos)); kb.multiplyScalar(o.kb ?? 0); kb.y = o.up ?? (o.kb ? o.kb * 0.25 : 0); }
    this.of(e).touched = true;
    return this.ctx.combat.damage(e, { amount: this.rt.dmg(base), type: o.type ?? this.type, source: this.pl, powerId: this.pid, abilityId: o.ab ?? (this.cur || this.ab || this.prefix), point: center(e), knockback: kb, tags });
  }
  status(e: Entity, id: StatusId, dur: number, mag = 1) {
    if (!e.alive) return;
    const scaled = id === 'burn' || id === 'irradiated' || id === 'regen' || id === 'shield';
    if (this.big(e) && (id === 'freeze' || id === 'stun' || id === 'lift' || id === 'fear' || id === 'root')) dur *= 0.3;
    const s: StatusEffect = { id, duration: dur, magnitude: scaled ? this.rt.dmg(mag) : mag, source: this.pl, powerId: this.pid };
    const had = e.statuses.has(id);
    const c = this.ctx.combat as { applyStatus?: (t: Entity, s: StatusEffect) => void };
    if (c.applyStatus) c.applyStatus(e, s); else e.addStatus(s);
    if (e !== this.pl) { this.of(e).touched = true; if (!had) { statusFx(this, e, id); this.fire('status', { e, id }); } }
  }
  /** The element's signature status. */
  afflict(e: Entity, k = 1, el = this.el) {
    switch (el) {
      case 'fire': this.status(e, 'burn', 4, 3 * k); break;
      case 'ice': this.chill(e, k); break;
      case 'elec': this.status(e, 'shock', 3, 0.3); this.drain(2 * k); break;
    }
  }
  chill(e: Entity, k = 1) {
    const m = this.of(e);
    if (this.now - (m.chillT ?? -9) > 6) m.chill = 0;
    m.chillT = this.now; m.chill = (m.chill ?? 0) + k;
    this.status(e, 'chill', 5, Math.min(0.7, 0.2 + m.chill * 0.12));
    if (m.chill >= (this.st.freezeAt ?? 4) && !e.statuses.has('freeze')) { m.chill = 0; this.status(e, 'freeze', this.st.freezeDur ?? 2.5, 1); }
  }
  buff(id: StatusId, dur: number, mag: number) { this.status(this.pl, id, dur, mag); }
  heal(frac: number) { this.pl.heal(this.pl.maxHealth * frac); }
  drain(n: number) { this.pl.energy = Math.min(this.pl.maxEnergy, this.pl.energy + n); }
  push(e: Entity, v: Vec3) { if (!this.big(e)) e.applyImpulse(v); }
  pull(e: Entity, to: Vec3, f: number) { const d = to.clone().sub(e.position); d.y = Math.max(0, d.y) * 0.5; const l = d.length(); if (l > 0.5) this.push(e, d.multiplyScalar(Math.min(f, l * 2) / l)); }

  private hitBudget = 12; private hitT = 0;
  impact(p: Vec3, r: number, power: number, type = this.type, dir?: Vec3) {
    // Each impact can spawn debris in the world, so thin out bursts of small ones.
    if (power < 25) { this.hitBudget = Math.min(12, this.hitBudget + (this.now - this.hitT) * 15); this.hitT = this.now; if (this.hitBudget < 1) return; this.hitBudget--; }
    this.ctx.destruction?.impact({ point: p.clone(), radius: r, power: Math.min(100, power), type, dir, byPlayer: true });
  }
  /** Apply this element to the world surface. */
  touch(p: Vec3, r: number, el = this.el, k = 1) {
    switch (el) {
      case 'fire': this.hub.ignite(p, r, 4 * k); break;
      case 'ice': this.hub.freeze(p, r, 8 * k); break;
      case 'elec': return this.conduct(p, 10 + r * 2, 8 * k);
    }
    return null;
  }
  /** Send current through water and metal, shocking everything connected. */
  conduct(p: Vec3, r = 14, base = 10) {
    const res = this.hub.conduct(p, r);
    if (!res.points.length) return res;
    const hit = new Set<Entity>();
    const zap = (e: Entity, from: Vec3) => {
      if (hit.has(e)) return; hit.add(e);
      this.fx.bolt(from, center(e), PAL.elec.a, { w: 0.18, life: 0.3 });
      this.dmg(e, base * (res.water ? 1.5 : 1), { type: 'electric', proc: true, tags: ['conduct'] });
      this.status(e, 'shock', 3, 0.3); this.status(e, 'stun', 0.6, 1);
    };
    if (res.water) for (const e of this.foes(p, res.reach)) if (this.hub.isWater(e.position.x, e.position.z) || e.position.y - this.hub.floor(e.position.x, e.position.z) < 2) zap(e, this.ground(e.position));
    for (const q of res.points) for (const e of this.foes(q, 4)) zap(e, q);
    for (const pr of res.props) pr.damage({ amount: this.rt.dmg(base), type: 'electric', source: this.pl, powerId: this.pid, point: pr.position.clone() });
    return res;
  }

  aoe(p: Vec3, r: number, base: number, o: AoeOpts = {}): Entity[] {
    const el = o.el ?? this.el, type = o.type ?? PAL[el].type;
    const g = this.ground(p), grounded = p.y - g.y < Math.max(2.5, r * 0.6);
    if (o.fx !== false) {
      if (o.big) cataclysm(this.fx, g, el, r);
      else if (o.fx === 'small') { hitFx(this.fx, p, el, Math.max(1, r * 0.5)); if (grounded) shockRing(this.fx, g, el, r, 0.4); }
      else explosion(this.fx, grounded && p.y - g.y < 0.5 ? V(p.x, g.y + Math.min(1.5, r * 0.3), p.z) : p, el, r, grounded ? g : null, this.m);
    }
    const tags = ['aoe', ...(o.tags ?? [])];
    if (o.proc ?? !!this.cur) tags.push('proc');
    const destr = o.destr ?? Math.min(100, base * 0.4 * (0.6 + this.m));
    let hits: Entity[];
    if (this.amps.length) {
      hits = this.foes(p, r);
      for (const e of hits) { const f = 1 - (o.falloff ?? 0.3) * Math.min(1, e.position.distanceTo(p) / r); this.dmg(e, base * f, { ...o, type, at: p, tags: ['aoe', ...(o.tags ?? [])] }); }
      if (destr > 0) this.impact(p, r, destr, type);
    } else {
      hits = this.ctx.combat.damageArea({ center: p.clone(), radius: r, amount: this.rt.dmg(base), type, source: this.pl, powerId: this.pid, abilityId: o.ab ?? (this.cur || this.ab || this.prefix), knockback: o.kb ?? 0, lift: o.up ?? 0, falloff: o.falloff ?? 0.3, destruction: Math.min(100, destr), tags });
      for (const e of hits) this.of(e).touched = true;
    }
    if (o.status) for (const e of hits) this.status(e, ...o.status);
    if (o.world && grounded) this.touch(g, Math.min(r, 12), el);
    else if (o.world && el === 'elec') this.conduct(p, r * 2);
    if (r > 8) this.ctx.city?.alarm(p, r * 3);
    return hits;
  }

  /** Expanding ground ring that hits each enemy once. */
  nova(g: Vec3, r: number, base: number, o: AoeOpts & { dur?: number; each?: (e: Entity) => void; h?: number } = {}) {
    const el = o.el ?? this.el, dur = o.dur ?? 0.5, c = g.clone(), done = new Set<Entity>();
    if (o.fx !== false) { shockRing(this.fx, c, el, r, dur + 0.2, 2.5); this.fx.light(V(c.x, c.y + 2, c.z), PAL[el].hex, 4, r * 2.5, dur + 0.3); }
    if ((o.destr ?? base * 0.3) > 0) this.impact(c, r, o.destr ?? base * 0.3 * (0.6 + this.m), PAL[el].type);
    if (o.world) this.touch(c, Math.min(r, 12), el);
    this.run((dt, t) => {
      const rr = r * easeOut(t / dur);
      if (o.fx !== false && t < dur) for (let i = this.fx.n(6 + r * 0.5); i > 0; i--) { const a = rnd(0, 6.283), h = (o.h ?? Math.max(1.2, r * 0.2)) * rnd(0.4, 0.7); const x = c.x + Math.cos(a) * rr, z = c.z + Math.sin(a) * rr; if (el === 'fire') { if (i % 2) this.fx.emit(P.flame, x, c.y + h * 0.9, z, { vx: Math.cos(a) * 4, vy: 2, vz: Math.sin(a) * 4, s0: h * rnd(0.6, 1.1), s1: h * 0.8, life: rnd(0.45, 0.75), a: 0.8 }); } else if (el === 'ice') { if (i % 3 === 0) this.fx.spike('crystal', V(x, c.y - 0.1, z), h * 1.6, h * 0.4, { dir: V(Math.cos(a), 1.2, Math.sin(a)), life: 1.6 }); } else trailFx(this.fx, V(x, c.y + 0.6, z), el, 1.5, 1 / 30); }
      for (const e of this.foes(c, rr + 0.5)) {
        if (done.has(e)) continue; done.add(e);
        if (base > 0) this.dmg(e, base, { kb: 6, ...o, type: o.type ?? PAL[el].type, at: c, tags: ['aoe', ...(o.tags ?? [])] });
        if (o.status) this.status(e, ...o.status);
        o.each?.(e);
      }
      return t < dur;
    });
  }
  /** A travelling front along the ground. */
  wave(from: Vec3, dir: Vec3, len: number, w: number, base: number, o: AoeOpts & { speed?: number; step?: (p: Vec3, i: number) => void; each?: (e: Entity) => void; gap?: number } = {}) {
    const d = flat(dir.clone()), sp = o.speed ?? 35, gap = o.gap ?? 2.5, el = o.el ?? this.el, done = new Set<Entity>(), start = from.clone();
    let next = 1.5, i = 0;
    this.run((_, t) => {
      const dist = Math.min(len, t * sp);
      while (next <= dist) {
        const p = start.clone().addScaledVector(d, next); p.y = this.hub.floor(p.x, p.z, start.y + 4 + next * 0.3);
        if (o.step) o.step(p, i); else { hitFx(this.fx, V(p.x, p.y + 0.8, p.z), el, w * 0.6); groundDecal(this.fx, p, el, w, 4); }
        if (o.world && i % 2 === 0) this.touch(p, w, el, 0.7);
        if (i % 3 === 0 && (o.destr ?? 5) > 0) this.impact(p, w, o.destr ?? Math.min(40, 4 + base * 0.3), PAL[el].type, d);
        for (const e of this.foes(p, w + 0.5)) {
          if (done.has(e)) continue; done.add(e);
          if (base > 0) this.dmg(e, base, { dir: d, ...o, type: o.type ?? PAL[el].type, tags: ['aoe'] });
          if (o.status) this.status(e, ...o.status);
          o.each?.(e);
        }
        next += gap; i++;
      }
      return dist < len;
    });
  }
  /** Chain between enemies with a bolt or streak. */
  chain(from: Entity | Vec3, n: number, range: number, base: number, o: DmgOpts & { el?: El; each?: (e: Entity) => void; exclude?: Entity } = {}) {
    const el = o.el ?? this.el, seen = new Set<Entity>(); if (o.exclude) seen.add(o.exclude);
    let src: Vec3 = 'position' in from ? center(from) : from.clone();
    if ('position' in from) seen.add(from);
    let i = 0;
    const hop = () => {
      const e = this.nearest(src, range, seen); if (!e || i >= n) return;
      seen.add(e); i++;
      const c = center(e); this.zap(src, c, el);
      this.dmg(e, base, { ...o, type: o.type ?? PAL[el].type, tags: ['chain'] }); hitFx(this.fx, c, el, 0.8);
      o.each?.(e); src = c; this.after(0.07, hop);
    };
    hop();
  }
  zap(a: Vec3, b: Vec3, el = this.el, w = 0.25) {
    if (el === 'elec') { this.fx.bolt(a, b, PAL.elec.a, { w, life: 0.3, branches: 2 }); this.fx.sound('electric.zap', b, 0.5, rnd(0.9, 1.3)); }
    else this.fx.beam(a, b, el === 'fire' ? WHITE : PAL[el].a, w * 1.6, 0.35, el === 'fire' ? R.fire : R.beam, 1.2);
  }
  /** Delayed strike from the sky. */
  strike(g: Vec3, r: number, base: number, o: AoeOpts & { delay?: number; h?: number } = {}) {
    const el = o.el ?? this.el, delay = o.delay ?? 0.5, p = g.clone();
    if (delay > 0.15) this.fx.decal(D.sigil, p, r, delay + 0.1, PAL[el].a, 1.5);
    const land = () => this.aoe(p, r, base, { ...o, el });
    if (el === 'elec') this.after(delay, () => { skyBoltFx(this, p, r); land(); });
    else {
      const fall = Math.min(0.6, Math.max(0.25, delay)), h = o.h ?? 45;
      this.after(Math.max(0, delay - fall), () => {
        const from = V(p.x + h * 0.25, p.y + h, p.z + h * 0.1);
        this.proj({ from, to: p, speed: from.distanceTo(p) / fall, el, size: Math.max(0.8, r * 0.3), noWorld: true, life: fall, onHit: () => land() });
      });
    }
  }

  proj(o: ProjOpts): Proj {
    const el = o.el ?? this.el, size = o.size ?? 0.5, speed = o.speed ?? 60;
    const dir = o.dir ? o.dir.clone().normalize() : (o.to ?? (o.target ? center(o.target) : this.aim().p)).clone().sub(o.from).normalize();
    const pr: Proj = { p: o.from.clone(), v: dir.multiplyScalar(speed), t: 0, dead: false, target: o.target ?? null, hitSet: new Set(), size, el, data: o.data ?? {}, obj: o.obj };
    if (o.grav && o.to) { const T = o.from.distanceTo(o.to) / speed; pr.v.subVectors(o.to, o.from).divideScalar(T); pr.v.y += 0.5 * o.grav * T; }
    let trail: Trail | null = null;
    if (o.obj) { this.attach(o.obj); o.obj.position.copy(pr.p); }
    else if (!o.noShape) {
      if (el === 'ice') { pr.obj = this.attach(iceLance(this.fx, size)); }
      else pr.shape = this.keep(orb(this.fx, pr.p, el, size * (el === 'fire' ? 0.45 : 0.6)));
    }
    if (o.trail !== false) trail = this.fx.trail(el === 'fire' ? WHITE : PAL[el].b, size * (el === 'fire' ? 0.6 : 0.3), 0.14 + size * 0.06, el === 'fire' ? R.fire : R.soft, el === 'fire' ? 1.1 : 0.7);
    const life = o.life ?? 2.5; let pierce = o.pierce ?? 0;
    const step = V(), nd = V();
    const finish = () => { pr.dead = true; pr.shape?.kill(); if (pr.obj) this.fx.root.remove(pr.obj); trail?.end(); };
    this.run((dt, t) => {
      if (pr.dead) { finish(); return false; }
      pr.t = t;
      if (pr.target && o.home && pr.target.alive) {
        const want = center(pr.target).sub(pr.p).normalize(), sp = pr.v.length();
        pr.v.normalize().lerp(want, Math.min(1, o.home * dt)).normalize().multiplyScalar(sp);
      }
      if (o.grav) pr.v.y -= o.grav * dt;
      o.onTick?.(pr, dt);
      step.copy(pr.v).multiplyScalar(dt); const L = step.length(); nd.copy(step).divideScalar(L || 1);
      if (!o.noWorld) {
        const rad = (o.radius ?? 0.4) + size * 0.5;
        let hitE: Entity | null = null, hd = L + 1e-3; const hp = V();
        for (const e of this.foes(pr.p.clone().addScaledVector(step, 0.5), L / 2 + rad + 1)) {
          if (pr.hitSet.has(e)) continue;
          const c = center(e), along = Math.max(0, Math.min(L, c.clone().sub(pr.p).dot(nd)));
          const q = pr.p.clone().addScaledVector(nd, along);
          const dy = Math.max(0, Math.abs(q.y - c.y) - e.height * 0.5);
          if (Math.hypot(q.x - c.x, dy, q.z - c.z) < e.radius + rad && along <= hd) { hd = along; hitE = e; hp.copy(q); }
        }
        const wh = this.ctx.world?.raycast(pr.p, nd, L);
        if (hitE && (!wh || hd <= wh.dist)) {
          pr.hitSet.add(hitE); pr.p.copy(hp);
          if (o.ab) this.fire('impact', { ab: o.ab, p: hp.clone(), e: hitE });
          o.onHit(hp.clone(), hitE, pr);
          if (pierce-- <= 0) { finish(); return false; }
        } else {
          let end: Vec3 | null = wh ? wh.point.clone() : null;
          if (!end) { const nx = pr.p.clone().add(step); const f = this.hub.floor(nx.x, nx.z, pr.p.y + 1); if (nx.y <= f) end = V(nx.x, f, nx.z); }
          if (end) { pr.p.copy(end); if (o.ab) this.fire('impact', { ab: o.ab, p: end.clone(), e: null }); o.onHit(end, null, pr); finish(); return false; }
        }
      }
      pr.p.add(step);
      if (pr.shape) pr.shape.mesh.position.copy(pr.p);
      if (pr.obj) { pr.obj.position.copy(pr.p); orient(pr.obj, pr.v); }
      trail?.push(pr.p);
      if (!o.quietTrail) trailFx(this.fx, pr.p, el, size * 1.4, dt, pr.v);
      if (t >= life) { if (o.noWorld || o.data?.expire) o.onHit(pr.p.clone(), null, pr); finish(); return false; }
      return true;
    });
    return pr;
  }
  /** Simple homing missile at an enemy. */
  seek(from: Vec3, e: Entity, base: number, o: DmgOpts & { el?: El; size?: number; speed?: number; then?: (e: Entity) => void; aoe?: number; dir?: Vec3 } = {}) {
    const el = o.el ?? this.el;
    return this.proj({ from, target: e, dir: o.dir ?? center(e).sub(from).normalize().add(V(rnd(-0.5, 0.5), rnd(0.2, 0.8), rnd(-0.5, 0.5))), home: 7, speed: o.speed ?? 40, el, size: o.size ?? 0.35, life: 3,
      onHit: (p, h) => { const t = h ?? e; if (o.aoe) this.aoe(p, o.aoe, base, { ...o, el, fx: o.aoe > 3 ? true : 'small' }); else { this.dmg(t, base, { ...o, type: o.type ?? PAL[el].type, tags: ['projectile'] }); hitFx(this.fx, p, el, 0.8); } o.then?.(t); } });
  }

  zone(p: Vec3, o: ZoneOpts): Zone {
    const el = o.el ?? this.el;
    const z: Zone & { acc: number; o: ZoneOpts; dec: number } = { p: p.clone(), r: o.r, t: 0, life: o.life, el, ab: o.ab ?? this.cur, dead: false, inside: [], data: o.data ?? {}, follow: o.follow, tick: o.tick, frame: o.frame, end: o.end, shapes: [], acc: 1, o, dec: -1 };
    (z as any).node = this.cur;
    if (o.decal !== false && !o.follow) z.dec = groundDecal(this.fx, z.p, el, o.r, o.life + 0.5);
    if (this.zones.length > 24) this.killZone(this.zones[0], false);
    this.zones.push(z);
    return z;
  }
  killZone(z: Zone, fire = true) {
    if (z.dead) return; z.dead = true;
    for (const s of z.shapes) s.kill();
    const dec = (z as any).dec; if (dec >= 0 && z.t < z.life - 0.5) this.fx.endDecal(dec);
    if (fire) this.guard((z as any).node, () => { z.end?.(z); this.fire('end', { ab: z.ab, p: z.p }); }, true);
  }
  private stepZones(dt: number) {
    if (!this.zones.length) return;
    for (const z of this.zones as (Zone & { acc: number; o: ZoneOpts; node: string })[]) {
      if (z.dead) continue;
      z.t += dt; z.acc += dt;
      if (z.follow) { if (!z.follow.alive) { this.killZone(z); continue; } z.p.copy(z.follow.position); }
      const prev = this.cur; this.cur = z.node;
      try {
        if (z.o.fx !== 0) groundFx(this.fx, z.p, z.el, z.r, dt, z.o.fx ?? 1);
        z.frame?.(z, dt);
        const ev = z.o.every ?? 0.5;
        if (z.acc >= ev) {
          z.acc = 0; z.inside = this.foes(z.p, z.r);
          for (const e of z.inside) {
            if (z.o.dps) this.dmg(e, z.o.dps * ev, { type: PAL[z.el].type, ab: z.ab, proc: true, tags: ['zone', 'aoe'] });
            if (z.o.status) this.status(e, z.o.status[0], Math.max(z.o.status[1], ev * 1.5), z.o.status[2]);
            if (z.o.pull) this.pull(e, z.p, z.o.pull);
            this.fire('zone', { z, e });
          }
          z.tick?.(z, z.inside);
        }
      } catch (err) { console.error('[powersC] zone', z.ab, err); procLog['!error:' + z.ab] = 1; z.dead = true; }
      this.cur = prev;
      if (z.t >= z.life) this.killZone(z);
    }
    this.zones = this.zones.filter((z) => !z.dead || (z.shapes.forEach((s) => s.kill()), false));
  }

  summon(p: Vec3, n: number, o: MinionOpts) {
    const out: Minion[] = [];
    for (let i = 0; i < n; i++) {
      const obj = o.make(i); this.fx.root.add(obj);
      const m: Minion & { o: MinionOpts; node: string } = { p: p.clone().add(V(rnd(-1.5, 1.5), 0, rnd(-1.5, 1.5))), obj, t: 0, life: o.life, target: null, cd: rnd(0.2, 1), dead: false, i: this.minions.length, data: {}, o, node: this.cur };
      obj.position.copy(m.p);
      this.minions.push(m); out.push(m);
      hitFx(this.fx, m.p, this.el, 1.2);
    }
    while (this.minions.length > 16) { const m = this.minions.shift()!; this.fx.root.remove(m.obj); }
    return out;
  }
  private stepMinions(dt: number) {
    if (!this.minions.length) return;
    for (const m of this.minions as (Minion & { o: MinionOpts; node: string })[]) {
      const o = m.o; m.t += dt; m.cd -= dt;
      const prev = this.cur; this.cur = m.node;
      try {
        if (!m.target?.alive || Math.random() < dt) m.target = this.nearest(this.pos, o.leash ?? 35);
        const goal = V();
        if (o.orbit) { const a = this.now * (o.speed ?? 2) + (m.i / Math.max(1, this.minions.length)) * 6.283; goal.set(this.pos.x + Math.cos(a) * o.orbit, this.pos.y + (o.hover ?? 1.5), this.pos.z + Math.sin(a) * o.orbit); m.p.lerp(goal, Math.min(1, dt * 10)); }
        else {
          if (m.target) { const d = flat(m.p.clone().sub(m.target.position)); goal.copy(m.target.position).addScaledVector(d, (o.range ?? 2) * 0.7 + m.target.radius); }
          else { const a = m.i * 2.4 + this.now * 0.3; goal.set(this.pos.x + Math.cos(a) * 3, this.pos.y, this.pos.z + Math.sin(a) * 3); }
          goal.y = (o.hover ? goal.y : this.hub.floor(goal.x, goal.z, goal.y + 3)) + (o.hover ?? 0);
          const d = goal.sub(m.p), l = d.length();
          if (l > 60) m.p.copy(this.pos);
          else if (l > 0.2) m.p.addScaledVector(d, Math.min(1, ((o.speed ?? 10) * dt) / l));
        }
        m.obj.position.copy(m.p);
        if (m.target) { const d = center(m.target).sub(m.p); if (!o.hover) d.y = 0; if (d.lengthSq() > 0.01) orient(m.obj, d); }
        if (m.target && m.cd <= 0 && m.target.position.distanceTo(m.p) < (o.range ?? 2) + m.target.radius + (o.hover ?? 0) + 1) { m.cd = (o.rate ?? 1) * rnd(0.85, 1.15); o.attack(m, m.target); }
        o.frame?.(m, dt);
      } catch (err) { console.error('[powersC] minion', err); procLog['!error:' + m.node] = 1; m.dead = true; }
      this.cur = prev;
      if (m.t >= m.life || m.dead) { m.dead = true; this.fx.root.remove(m.obj); this.guard(m.node, () => o.end?.(m), true); }
    }
    this.minions = this.minions.filter((m) => !m.dead);
  }

  // ---------- movement ----------
  /** Drive the player along a velocity for a duration via a locomotion override. */
  dash(vel: Vec3 | ((t: number) => Vec3), dur: number, o: { frame?: (t: number, dt: number) => void; end?: () => void; prio?: number } = {}) {
    let t = 0, over = false;
    const node = this.cur;
    const off = this.pl.addOverride({ id: `powersC.dash.${this.prefix}.${++dashN}`, priority: o.prio ?? 50, update: (dt, pl) => {
      if (over) return false;
      t += dt; pl.velocity.copy(typeof vel === 'function' ? vel(t) : vel); pl.moveAndCollide(dt);
      this.guard(node, () => o.frame?.(t, dt), true);
      if (t >= dur) stop(true);
      return true;
    } });
    const stop = (fire: boolean) => { if (over) return; over = true; off(); if (fire) { this.pl.velocity.multiplyScalar(0.2); this.guard(node, () => o.end?.(), true); } };
    this.after(dur + 0.5, () => stop(true));
    this.onDispose(() => stop(false));
  }
  override(id: string, priority: number, fn: (dt: number, pl: Player) => boolean) {
    const node = this.cur;
    this.onDispose(this.pl.addOverride({ id: `powersC.${id}`, priority, update: (dt, pl) => { const prev = this.cur; this.cur = node; try { return fn(dt, pl); } finally { this.cur = prev; } } }));
  }
  get air() { return this.pos.y - this.hub.floor(this.pos.x, this.pos.z, this.pos.y + 0.5); }
  play(a: HeroAnim, d = 0.5) { this.pl.avatar?.play(a, { duration: d }); }
  sound(n: string, at?: Vec3, v = 1, pitch = 1) { this.fx.sound(n, at ?? this.pos, v, pitch); }

  /** Follow a thrown prop/entity until it lands or hits. */
  follow(obj: Prop | Entity, frame: (p: Vec3, dt: number) => void, end: (p: Vec3) => void, max = 4) {
    let last = obj.position.clone(), still = 0; const p0 = last.clone(); let sp0 = 0, struck: Vec3 | null = null;
    const off = isProp(obj) ? null : this.ctx.events.onAny('kit:throwImpact', (e) => { if (e?.entity === obj) struck = (e.point ?? obj.position).clone(); });
    this.run((dt, t) => {
      if (struck) { off?.(); end(struck); return false; }
      const p = obj.position, sp = p.distanceTo(last) / Math.max(dt, 1e-3); last = p.clone();
      sp0 = Math.max(sp0, sp);
      frame(p, dt);
      const r = obj.radius;
      const landed = t > 0.15 && p.y - this.hub.floor(p.x, p.z, p.y + 1) < (isProp(obj) ? r + 0.3 : 0.3);
      const hit = t > 0.05 && this.foes(p, r + 0.8).some((e) => e !== obj);
      if (sp < 2) still += dt; else still = 0;
      if (landed || hit || (t > 0.2 && (still > 0.1 || sp < sp0 * 0.35)) || t > max || ('alive' in obj && !obj.alive)) { off?.(); if (p.distanceTo(p0) > 0.5 || t > 0.3) end(p.clone()); return false; }
    });
  }
  /** The thing a throw event launched. */
  thrown(e: BaseMoveEvent): Prop | Entity | null { return e.prop ?? e.targets[0] ?? this.st.held ?? null; }

  /** Temporarily change weather and restore. */
  weather(w: { fog?: number; overcast?: number; storm?: number; tint?: number }, dur: number) {
    const reset = this.hub.weather(w);
    this.after(dur, reset); this.onDispose(reset);
  }
  /** Hold an entity aloft and drive it. */
  hold(e: Entity, dur: number, path: (t: number, out: Vec3) => void, end?: () => void) {
    if (this.big(e) || !e.alive || e.tags.has('braced')) { end?.(); return; }
    e.setHeld(true, this.pl); let done = false;
    const rel = () => { if (!done) { done = true; e.setHeld(false); } };
    this.onDispose(rel);
    this.run((_, t) => { if (!e.alive) { rel(); return false; } path(Math.min(1, t / dur), e.position); if (t >= dur) { rel(); end?.(); return false; } });
  }
}

let dashN = 0;
function skyBoltFx(k: K, p: Vec3, r: number) { skyBolt(k.fx, p, 0.4 + r * 0.12); k.sound('thunder', p, 1); }

const kitMap = new WeakMap<GameContext, Set<K>>();
export function kits(ctx: GameContext) { let s = kitMap.get(ctx); if (!s) kitMap.set(ctx, (s = new Set())); return s; }
export function kitOf(ctx: GameContext, prefix: string) { for (const k of kits(ctx)) if (k.prefix === prefix) return k; return null; }

function worldHurt(ctx: GameContext, e: Entity, el: El, dps: number, c: Cell | null) {
  let k: K | undefined; for (const q of kits(ctx)) { if (q.el === el) { k = q; break; } k ??= q; }
  if (!k) return;
  const type = PAL[el].type;
  if (el === 'ice') { k.status(e, 'slow', 0.8, 0.4); if (k.el === 'ice') k.chill(e, 0.34); }
  else {
    ctx.combat.damage(e, { amount: k.rt.dmg(dps * 0.5), type, source: k.pl, powerId: k.pid, abilityId: 'powersC.world.' + el, tags: ['dot', 'world'] });
    if (el === 'fire' && !e.statuses.has('burn')) k.status(e, 'burn', 3, 2);
    if (el === 'elec') k.status(e, 'shock', 1, 0.3);
  }
  for (const q of kits(ctx)) q.fire('cell', { e, el, c });
}

// ---------- shared visuals bound to entities ----------
let lanceGeo: THREE.BufferGeometry | null = null;
export function iceLance(fx: Fx, s: number) {
  if (!lanceGeo) { lanceGeo = crystalGeo(3, 6, 0.8); lanceGeo.scale(0.22, 2.2, 0.22); lanceGeo.translate(0, -0.9, 0); lanceGeo.rotateX(-Math.PI / 2); }
  const m = new THREE.Mesh(lanceGeo, fx.clearIceMat); m.scale.setScalar(s * 1.3); return m;
}

const fxOn = new WeakMap<Entity, Set<string>>();
function statusFx(k: K, e: Entity, id: StatusId) {
  if (id !== 'burn' && id !== 'freeze' && id !== 'shock' && id !== 'chill') return;
  let set = fxOn.get(e); if (!set) fxOn.set(e, (set = new Set()));
  if (set.has(id)) return; set.add(id);
  const fx = k.fx, h = e.height, r = e.radius;
  let shellObj: THREE.Group | null = null;
  if (id === 'freeze') {
    shellObj = new THREE.Group();
    const n = 7;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.283, m = new THREE.Mesh(fx.solids.crystal.mesh.geometry, fx.iceMat);
      const hh = h * rnd(0.6, 1.15); m.scale.set(r * 0.55, hh, r * 0.55);
      m.position.set(Math.cos(a) * r * 0.6, -0.1, Math.sin(a) * r * 0.6);
      m.quaternion.setFromUnitVectors(UP, V(Math.cos(a) * 0.35 - Math.cos(a) * 0.5 * (i % 2), 1, Math.sin(a) * 0.35).normalize());
      shellObj.add(m);
    }
    shellObj.position.copy(e.position); fx.root.add(shellObj);
    flash(fx, center(e), PAL.ice.a, h, 0.3); fx.sound('ice.freeze', e.position, 0.6);
  }
  fx.run((dt, t) => {
    if (!e.alive || !e.statuses.has(id) || t > 30) {
      set!.delete(id);
      if (shellObj) { fx.root.remove(shellObj); shatterFx(fx, center(e), e); }
      return false;
    }
    const c = e.position;
    if (shellObj) { shellObj.position.copy(c); shellObj.scale.setScalar(Math.max(0.01, easeOut(t * 5))); return; }
    const rate = id === 'burn' ? 14 : id === 'chill' ? 4 : 10;
    for (let i = fx.n(rate * dt); i > 0; i--) {
      const x = c.x + rnd(-r, r) * 0.8, y = c.y + rnd(0.2, 1) * h, z = c.z + rnd(-r, r) * 0.8, s = Math.min(3, 0.5 + r);
      if (id === 'burn') fx.emit(P.flame, x, y, z, { vy: 1.5, s0: 0.45 * s, s1: 0.35 * s, life: 0.6 });
      else if (id === 'chill') fx.emit(P.smoke, x, y, z, { vy: -0.6, s0: 0.25 * s, s1: 0.7 * s, life: 1.2, col: VAPOR, a: 0.25 });
      else if (id === 'shock') { if (Math.random() < 0.5) fx.bolt(V(x, y, z), V(c.x + rnd(-r, r) * 1.5, c.y + rnd(0, 1) * h, c.z + rnd(-r, r) * 1.5), PAL.elec.a, { w: 0.07, life: 0.12, jag: 0.25, branches: 0 }); }
    }
  });
}
function shatterFx(fx: Fx, p: Vec3, e: Entity) { shatter(fx, p, 10, 6, 0.2 * Math.min(3, e.height / 1.8), e.position.y); }
