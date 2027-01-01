import * as THREE from 'three';
import type { AbilityDef, AreaDamage, BaseKitModifier, BaseMove, BaseMoveEvent, DamageInfo, DamageType, Entity, GameContext, GameEvents, HeroAnim, HeroSocket, Player, PowerDef, PowerId, PowerRuntime, Prop, SlotId, StatusEffect, StatusId, SurfaceKind, TalentNode } from '@/contracts';
import { getFx, v3, flat, yawOf, dirOf, clamp, lerp, rockMesh, type Fx, type V3, type RockShape } from './fx';

// ---------- icons ----------
const ICONS: Record<string, string> = {
  bolt: 'M13 2 4 14h7l-1 8 9-12h-7z',
  run: 'M14 5a2 2 0 1 0 0-.1M6 21l4-7 3 2v6M8 11l3-4 4 2 3 3M10 14l2-6M2 9h4M1 13h5',
  fist: 'M7 11V7a2 2 0 0 1 4 0v3M11 9V6a2 2 0 0 1 4 0v4M15 9a2 2 0 0 1 4 0v5a7 7 0 0 1-7 7h-1a6 6 0 0 1-6-6v-3a2 2 0 0 1 4 0v2',
  wind: 'M3 8h11a3 3 0 1 0-3-3M3 12h16a3 3 0 1 1-3 3M3 16h8',
  tornado: 'M3 4h18M5 8h14M7 12h10M9 16h6M11 20h3',
  eye: 'M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 1 0 0 6 3 3 0 0 0 0-6z',
  clock: 'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18zM12 7v5l3 3',
  boom: 'M12 2v5M12 17v5M2 12h5M17 12h5M5 5l3 3M16 16l3 3M19 5l-3 3M8 16l-3 3',
  shield: 'M12 3l8 3v6c0 5-4 8-8 9-4-1-8-4-8-9V6z',
  heart: 'M12 20s-8-5-8-11a4 4 0 0 1 8-1 4 4 0 0 1 8 1c0 6-8 11-8 11z',
  up: 'M12 20V4M5 11l7-7 7 7',
  down: 'M12 4v16M5 13l7 7 7-7',
  dash: 'M4 6l6 6-6 6M12 6l6 6-6 6',
  wave: 'M2 12c3-6 5-6 7 0s4 6 7 0 4-6 6 0M2 18c3-4 5-4 7 0s4 4 7 0',
  wall: 'M3 5h18v14H3zM3 10h18M3 15h18M9 5v5M15 5v5M6 10v5M12 10v5M18 10v5M9 15v4M15 15v4',
  rock: 'M4 17l2-8 6-5 7 4 2 9-8 3zM6 9l6 3 7-4M12 12l1 8',
  mountain: 'M2 20 9 6l4 7 3-4 6 11zM7 10l2 2 2-2',
  crack: 'M3 20h18M12 20l-2-5 4-3-3-4 2-5M10 15l-5-2M14 12l5 1',
  spike: 'M3 21h18M6 21l3-12 3 12M11 21l4-18 4 18',
  swirl: 'M12 12a2 2 0 1 0 2 2 4 4 0 1 0-4-4 7 7 0 1 0 7 7',
  target: 'M12 4a8 8 0 1 0 0 16 8 8 0 0 0 0-16zM12 10a2 2 0 1 0 0 4 2 2 0 0 0 0-4zM12 1v4M12 19v4M1 12h4M19 12h4',
  throw: 'M4 20c2-10 8-14 16-14M15 3l5 3-3 5M5 14a2 2 0 1 0 0 .1',
  chain: 'M5 7a2 2 0 1 0 0 .1M19 7a2 2 0 1 0 0 .1M12 18a2 2 0 1 0 0 .1M7 7h10M6 9l5 7M18 9l-5 7',
  fire: 'M12 2c1 5 6 7 6 13a6 6 0 0 1-12 0c0-3 2-5 3-6 0 2 1 3 2 3 1-3 1-6 1-10z',
  ghost: 'M5 21V10a7 7 0 0 1 14 0v11l-3-2-2 2-2-2-2 2-2-2zM9 10v1M15 10v1',
  drop: 'M12 3s6 7 6 11a6 6 0 0 1-12 0c0-4 6-11 6-11z',
  foot: 'M8 3c3 0 4 4 3 8l-1 4H6l-1-5c0-4 1-7 3-7zM6 18h4v1a2 2 0 0 1-4 0zM17 8c2 0 3 3 2 6l-1 3h-3l-1-4c0-3 1-5 3-5z',
  hand: 'M8 13V5a1.5 1.5 0 0 1 3 0v6M11 11V4a1.5 1.5 0 0 1 3 0v7M14 11V6a1.5 1.5 0 0 1 3 0v8c0 4-3 7-6 7s-5-2-6-5l-2-4a1.5 1.5 0 0 1 3-1l2 2',
};
export const icon = (k: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${ICONS[k] ?? ICONS.boom}"/></svg>`;

// ---------- shared per-player blackboard (cross-power hooks for synergies) ----------
export interface Board { speed?: any; earth?: any; cds: Map<string, number>; wrecks: { p: V3; t: number; r: number; power: number }[]; mods: Record<string, any>; hooks: Map<string, Set<(...a: any[]) => void>> }
const boards = new WeakMap<GameContext, Board>();
export function board(ctx: GameContext): Board {
  let b = boards.get(ctx); if (!b) boards.set(ctx, (b = { hooks: new Map(), mods: {}, cds: new Map(), wrecks: [] })); return b;
}

export interface HitOpts { type?: DamageType; kb?: number | V3; up?: number; tags?: string[]; status?: [StatusId, number, number?] | [StatusId, number, number?][]; from?: V3; id?: string }
export interface AoeOpts extends HitOpts { falloff?: number; destr?: number }

const isMelee = (m: BaseMove) => m === 'punch' || m === 'kick' || m === 'finisher' || m === 'airAttack' || m === 'sprintAttack';
export { isMelee };

/** Per-runtime helper handed to every talent and ability. */
export class K {
  ctx: GameContext; p: Player; fx: Fx; b: Board;
  /** mastery 0..1 */ m: number;
  s: Record<string, any> = {};
  ability = '';
  private before: { moves: BaseMove[] | null; fn: (e: BaseMoveEvent) => void }[] = [];
  private after_: { moves: BaseMove[] | null; fn: (e: BaseMoveEvent) => void }[] = [];
  private statFns: NonNullable<BaseKitModifier['stats']>[] = [];
  private animFns: NonNullable<BaseKitModifier['anim']>[] = [];
  private hurtFns: ((info: DamageInfo) => DamageInfo | null | void)[] = [];
  private dealFns: ((t: Entity, info: DamageInfo) => DamageInfo | null | void)[] = [];
  private moveCancel: (() => void) | null = null;
  disposed = false; private uid: string;
  private temp = new Set<() => void>();
  /** Cleanup for short-lived state; call the returned function when done. */
  guard(fn: () => void) { let live = true; const f = () => { if (live) { live = false; this.temp.delete(f); fn(); } }; this.temp.add(f); return f; }

  constructor(public rt: PowerRuntime, public type: DamageType, public pid: PowerId) {
    this.ctx = rt.ctx; this.p = rt.player ?? rt.ctx.player; this.fx = getFx(this.ctx); this.b = board(this.ctx); this.uid = `${this.pid}.${++uidSeq}`;
    this.m = clamp(rt.mastery ?? 0);
    rt.state.k = this;
    rt.run(() => { this.fx.sync(); });
    rt.onDispose(() => { this.disposed = true; this.moveCancel?.(); for (const f of this.temp) f(); this.temp.clear(); });
  }
  /** Install aggregated kit and combat modifiers once all talents registered. */
  commit() {
    const match = (mv: BaseMove[] | null, m: BaseMove) => (mv ? mv.includes(m) : isMelee(m));
    if (this.before.length || this.after_.length || this.statFns.length || this.animFns.length)
      this.rt.onDispose(this.ctx.kit.addModifier({
        id: `d.${this.uid}`, priority: 10,
        stats: (s) => { for (const f of this.statFns) f(s); },
        before: (e) => { for (const h of this.before) if (!e.cancelled && match(h.moves, e.move)) { h.fn(e); this.trace(h.fn); } },
        after: (e) => { if (e.cancelled && isMelee(e.move)) return; for (const h of this.after_) if (match(h.moves, e.move)) { h.fn(e); this.trace(h.fn); } },
        anim: (m, st) => { for (const f of this.animFns) { const a = f(m, st); if (a) return a; } return null; },
      }));
    if (this.hurtFns.length || this.dealFns.length)
      this.rt.onDispose(this.ctx.combat.addModifier((t, info) => {
        let cur = info;
        if (t === this.p) {
          // Modifiers run before the engine's own invulnerability checks.
          if (this.p.invulnerable || this.p.statuses.has('invulnerable') || (((this.p as Player & { iframes?: number }).iframes ?? 0) > 0 && !cur.tags?.includes('dot'))) return cur;
          for (const f of this.hurtFns) { this.trace(f); const r = f(cur); if (r === null) return null; if (r) cur = r; } }
        else if (cur.source === this.p) { for (const f of this.dealFns) { this.trace(f); const r = f(t, cur); if (r === null) return null; if (r) cur = r; } }
        return cur;
      }));
  }
  /** Debug hook used by the harness to confirm each talent executed. */
  static tracer: ((id: string) => void) | null = null;
  cur = '';
  private owner = new Map<Function, string>();
  private own<T extends Function>(f: T): T { if (K.tracer && this.cur) this.owner.set(f, this.cur); return f; }
  private trace(f: Function) { if (K.tracer) { const id = this.owner.get(f); if (id) K.tracer(id); } }
  /** Mark the current talent as exercised (for talents that act through shared state). */
  mark(id: string) { K.tracer?.(id.includes('.') ? id : `${this.pid}.${id}`); }

  // ----- queries -----
  has(id: string) { return this.rt.has(id.includes('.') ? id : `${this.pid}.${id}`); }
  /** Mark and return whether a talent is owned. */
  use(id: string) { const h = this.has(id); if (h) this.mark(id); return h; }
  lv(a: number, b: number) { return lerp(a, b, this.m); }
  get pos() { return this.p.position; }
  get now() { return this.ctx.time; }
  chest(e: Entity = this.p) { return v3(e.position.x, e.position.y + e.height * 0.6, e.position.z); }
  sock(s: HeroSocket) { return this.p.avatar.socketWorld(s, v3()); }
  fwd() { return dirOf(this.p.yaw); }
  aimDir() { const a = this.ctx.player.aimPoint(80); const d = v3().subVectors(a.point, this.pos); return d.lengthSq() < 1 ? flat(this.p.aimRay().dir) : flat(d); }
  aim(range = 40) {
    const a = this.p.aimPoint(range); const pt = a.point.clone();
    const d = v3().subVectors(pt, this.pos);
    if (d.length() > range) pt.copy(this.pos).addScaledVector(d.normalize(), range);
    // Aiming at the sky or high up a facade: drop to the street below.
    const w = this.ctx.world; let g = this.fx.ground(pt);
    if (g.y - pt.y < -6 || g.y - this.pos.y > 8) { const y = this.fx.floor(pt.x, pt.z, this.pos.y + 6); g = v3(pt.x, Math.max(y, w.isWater?.(pt.x, pt.z) ? w.seaLevel : -1e9), pt.z); }
    return { point: pt, ground: g, entity: a.entity };
  }
  foes(at: V3, r: number) { return this.ctx.entities.hostiles('player', at, r).filter((e) => e.alive); }
  nearest(at: V3, r: number, skip?: Set<Entity> | Entity) {
    let best: Entity | null = null, bd = Infinity;
    for (const e of this.foes(at, r)) {
      if (skip && (skip instanceof Set ? skip.has(e) : skip === e)) continue;
      const d = e.position.distanceToSquared(at); if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  /** Best target near the crosshair. */
  target(range = 30, cone = 0.6): Entity | null {
    const a = this.p.aimPoint(range);
    if (a.entity && a.entity.alive && a.entity.team === 'monster') return a.entity;
    const dir = flat(this.p.aimRay().dir); let best: Entity | null = null, bs = Infinity;
    for (const e of this.foes(this.pos, range)) {
      const d = v3().subVectors(e.position, this.pos); const l = d.length() || 1; const c = (d.x * dir.x + d.z * dir.z) / (Math.hypot(d.x, d.z) || 1);
      if (c < Math.cos(cone) && l > 4) continue;
      const sc = l * (2 - c); if (sc < bs) { bs = sc; best = e; }
    }
    return best;
  }
  heavy(e: Entity) { return e.tags.has('boss') || e.tags.has('huge') || e.mass > 3000; }
  props(at: V3, r: number, maxMass = 5000, loose = maxMass >= 3000) { return (this.ctx.props?.query(at, r, maxMass) ?? []).filter((p) => !p.held && (!p.anchored || loose)); }

  // ----- combat -----
  dmg(n: number) { return this.rt.dmg(n); }
  private info(base: number, o: HitOpts): DamageInfo { return { amount: this.rt.dmg(base), type: o.type ?? this.type, source: this.p, powerId: this.pid, abilityId: o.id ?? (this.ability || `${this.pid}.talent`), tags: ['proc', ...(o.tags ?? [])] }; }
  status(e: Entity, id: StatusId, duration: number, magnitude = 1) {
    if (!e.alive) return;
    if ((id === 'stun' || id === 'root' || id === 'lift' || id === 'freeze') && e.tags.has('boss')) duration *= 0.25;
    const mag = id === 'burn' || id === 'regen' || id === 'irradiated' || id === 'bleed' ? this.rt.dmg(magnitude) : magnitude;
    const st: StatusEffect = { id, duration, magnitude: mag, source: this.p, powerId: this.pid };
    const c = this.ctx.combat as GameContext['combat'] & { applyStatus?: (t: Entity, s: StatusEffect) => void };
    if (c.applyStatus) c.applyStatus(e, st); else e.addStatus(st);
    // `shock` has no built-in effect in the engine.
    if (id === 'shock') { this.status(e, 'slow', duration, 0.5); this.status(e, 'stun', Math.min(0.4, duration)); }
  }
  private statuses(e: Entity, s?: HitOpts['status']) {
    if (!s) return;
    if (typeof s[0] === 'string') { const [i, d, m] = s as [StatusId, number, number?]; this.status(e, i, d, m); }
    else for (const [i, d, m] of s as [StatusId, number, number?][]) this.status(e, i, d, m);
  }
  hit(e: Entity, base: number, o: HitOpts = {}) {
    if (!e.alive) return 0;
    const info = this.info(base, o); info.point = this.chest(e);
    if (o.kb instanceof THREE.Vector3) info.knockback = o.kb.clone();
    else if (o.kb || o.up) { info.knockback = flat(v3().subVectors(e.position, o.from ?? this.pos)).multiplyScalar(o.kb ?? 0); info.knockback.y = o.up ?? 0; }
    const r = this.ctx.combat.damage(e, info);
    this.statuses(e, o.status);
    return r;
  }
  aoe(at: V3, r: number, base: number, o: AoeOpts = {}) {
    const a: AreaDamage = { ...this.info(base, { ...o, tags: ['aoe', ...(o.tags ?? [])] }), center: at.clone(), radius: r, knockback: typeof o.kb === 'number' ? o.kb : 0, lift: o.up ?? 0, falloff: o.falloff ?? 0.3 };
    if (o.destr !== undefined) a.destruction = o.destr > 0 && this.wreckOk(at, r, o.destr) ? o.destr : 0;
    else if (o.tags?.includes('dot') || base < 8) a.destruction = 0;
    const hit = this.ctx.combat.damageArea(a) ?? [];
    if (o.status) for (const e of hit) this.statuses(e, o.status);
    return hit;
  }
  /** Damage everything along a segment once. */
  lineHit(a: V3, b: V3, width: number, base: number, o: HitOpts = {}, seen = new Set<Entity>()) {
    const mid = v3().lerpVectors(a, b, 0.5), len = a.distanceTo(b); const seg = new THREE.Line3(a, b); const out: Entity[] = []; const c = v3();
    for (const e of this.foes(mid, len / 2 + width + 2)) {
      if (seen.has(e)) continue;
      const ch = this.chest(e); seg.closestPointToPoint(ch, true, c);
      if (c.distanceTo(ch) <= width + e.radius + e.height * 0.3) { seen.add(e); this.hit(e, base, o); out.push(e); }
    }
    return out;
  }
  coneHit(range: number, half: number, base: number, o: HitOpts = {}, dir = this.aimDir(), from = this.pos) {
    const out: Entity[] = []; const cs = Math.cos(half);
    for (const e of this.foes(from, range)) {
      const d = flat(v3().subVectors(e.position, from));
      if (d.dot(dir) >= cs || e.position.distanceTo(from) < 2.5) { this.hit(e, base, { from, ...o }); out.push(e); }
    }
    return out;
  }
  /** Merge overlapping destruction calls; each one spawns its own debris in the world. */
  private wreckOk(at: V3, r: number, power: number) {
    const w = this.b.wrecks; while (w.length && (this.now - w[0].t > 0.4 || w[0].t > this.now)) w.shift();
    if (w.some((o) => o.power >= power * 0.7 && o.p.distanceTo(at) < Math.max(o.r, r) * 0.8)) return false;
    if (w.length > 10 && power < 60) return false;
    w.push({ p: at.clone(), t: this.now, r, power }); return true;
  }
  wreck(at: V3, r: number, power: number, dir?: V3, type = this.type) { if (!this.wreckOk(at, r, power)) return; this.ctx.destruction.impact({ point: at.clone(), radius: r, power: clamp(power, 0, 100), type, dir: dir?.clone(), byPlayer: true }); }
  rubble(at: V3, kind: SurfaceKind = 'concrete', amount = 10, speed = 8, dir?: V3) { this.ctx.destruction.debris?.(at.clone(), kind, amount, speed, dir); }
  push(e: Entity, v: V3) { if (e.alive && !e.tags.has('boss')) e.applyImpulse(v); }
  heal(frac: number) { this.p.heal(this.p.maxHealth * frac); }
  shield(frac: number, dur = 8) { const cur = this.p.statuses.get('shield'); const total = Math.max(cur?.magnitude ?? 0, Math.min(this.p.maxHealth * 0.6, (cur?.magnitude ?? 0) + this.p.maxHealth * frac)); if (cur) { cur.magnitude = total; cur.duration = Math.max(cur.duration, dur); } else this.p.addStatus({ id: 'shield', duration: dur, magnitude: total, source: this.p, powerId: this.pid }); }
  buff(id: StatusId, dur: number, mag = 1) { this.p.addStatus({ id, duration: dur, magnitude: mag, source: this.p, powerId: this.pid } as StatusEffect); }
  energy(n: number) { this.p.energy = Math.min(this.p.maxEnergy, this.p.energy + n); }
  /** Fling a world prop. */
  fling(pr: Prop, vel: V3, base = 15) { pr.launch(vel, this.p, this.info(base, { tags: ['thrown'] })); }
  /** Tear a physics boulder/slab out of the ground. */
  spawnRock(at: V3, size: number, shape: RockShape = 'boulder') {
    const mesh = rockMesh(shape, size); const g = new THREE.Group(); g.add(mesh); g.position.copy(at);
    return this.ctx.props.spawn(shape === 'boulder' ? 'boulder' : shape === 'chunk' || shape === 'block' ? 'rubble' : 'slab', at.clone(), size * 2, g);
  }

  // ----- timing -----
  /** Internal cooldown. Long ones survive the reinstall that follows a talent purchase. */
  cd(key: string, sec: number) {
    const m = sec >= 5 ? this.b.cds : this.cds; const k = sec >= 5 ? `${this.pid}:${key}` : key; const t = m.get(k) ?? -1e9;
    if (this.now >= t && this.now - t < sec) return false; m.set(k, this.now); return true;
  }
  private cds = new Map<string, number>();
  after(sec: number, fn: () => void) { const ab = this.ability; return this.rt.after(sec, () => { this.ability = ab; fn(); }); }
  run(fn: (dt: number, t: number) => boolean | void) { const f = this.own(fn); const ab = this.ability; return this.rt.run((dt, t) => { this.ability = ab; this.trace(f); return f(dt, t); }); }
  during(dur: number, fn: (dt: number, f: number, t: number) => void | false, done?: () => void) {
    return this.run((dt, t) => { const r = fn(dt, Math.min(1, t / dur), t); if (r === false || t >= dur) { done?.(); return false; } });
  }
  every(sec: number, fn: () => void, count = Infinity) { let acc = 0, n = 0; return this.run((dt) => { acc += dt; while (acc >= sec) { acc -= sec; fn(); if (++n >= count) return false; } }); }
  /** Persistent cleanup tied to this runtime. */
  keep<T>(x: T, end: (x: T) => void): T { this.rt.onDispose(() => end(x)); return x; }
  /** Set a cross-power modifier for the lifetime of this runtime. */
  mod(key: string, v: unknown) { this.b.mods[key] = v; this.rt.onDispose(() => { if (this.b.mods[key] === v) delete this.b.mods[key]; }); }
  on<E extends keyof GameEvents>(ev: E, fn: (e: GameEvents[E]) => void) { const f = this.own(fn); this.rt.onDispose(this.ctx.events.on(ev, (e) => { this.trace(f); f(e); })); }
  onKill(fn: (e: Entity, info: DamageInfo) => void) { this.on('entity:killed', (e) => { if (e.info.source === this.p && e.target !== this.p) fn(e.target, e.info); }); }
  hook(name: string, fn: (...a: any[]) => void) {
    const f = this.own(fn); const w = (...a: any[]) => { this.trace(f); f(...a); };
    let s = this.b.hooks.get(name); if (!s) this.b.hooks.set(name, (s = new Set())); s.add(w); this.rt.onDispose(() => s!.delete(w));
  }
  emit(name: string, ...a: any[]) { const s = this.b.hooks.get(name); if (s) for (const f of s) f(...a); }

  // ----- kit & combat hooks -----
  stats(fn: NonNullable<BaseKitModifier['stats']>) { this.statFns.push(fn); if (this.cur) this.mark(this.cur); }
  /** null moves = any melee move. */
  pre(moves: BaseMove[] | null, fn: (e: BaseMoveEvent) => void) { this.before.push({ moves, fn: this.own(fn) }); }
  post(moves: BaseMove[] | null, fn: (e: BaseMoveEvent) => void) { this.after_.push({ moves, fn: this.own(fn) }); }
  animFor(fn: NonNullable<BaseKitModifier['anim']>) { this.animFns.push(fn); }
  hurt(fn: (info: DamageInfo) => DamageInfo | null | void) { this.hurtFns.push(this.own(fn)); }
  deal(fn: (t: Entity, info: DamageInfo) => DamageInfo | null | void) { this.dealFns.push(this.own(fn)); }
  anim(a: HeroAnim, duration = 0.5, speed = 1) { this.p.avatar.play(a, { duration, speed }); }

  // ----- scripted movement -----
  /** Take over movement until fn returns false. */
  drive(fn: (dt: number, t: number) => boolean | void, done?: () => void, priority = 50) {
    this.moveCancel?.();
    let t = 0, over = false; const ab = this.ability;
    const stop = (fire: boolean) => { if (over) return; over = true; off(); if (this.moveCancel === cancel) this.moveCancel = null; if (fire && !this.disposed) { this.ability = ab; done?.(); } };
    const cancel = () => stop(true);
    const off = this.p.addOverride({ id: `d.drive.${this.uid}`, priority, update: (dt) => { if (over) return false; t += dt; this.ability = ab; if (fn(dt, t) === false) stop(true); return true; } });
    this.moveCancel = cancel;
    return cancel;
  }
  get driving() { return !!this.moveCancel; }
  /** Move the player by delta with collision; returns false if blocked. */
  stepMove(delta: V3, dt: number) {
    const before = this.pos.clone(); const n = Math.max(1, Math.ceil(delta.length() / 1.5));
    for (let i = 0; i < n; i++) { this.pos.addScaledVector(delta, 1 / n); tmpC.copy(this.pos); tmpC.y += 0.5; if (this.ctx.world.collide(tmpC, this.p.radius, Math.max(0.5, this.p.height - 0.5))) { this.pos.x = tmpC.x; this.pos.z = tmpC.z; } }
    const fl = this.fx.floor(this.pos.x, this.pos.z, this.pos.y + 1); if (this.pos.y < fl) this.pos.y = fl;
    if (dt > 0) this.p.velocity.subVectors(this.pos, before).divideScalar(dt);
    return this.pos.distanceTo(before) > delta.length() * 0.3;
  }
  dash(to: V3, speed: number, o: { tick?: (from: V3, to: V3, dt: number) => void; done?: () => void; anim?: HeroAnim; keepY?: boolean } = {}) {
    const start = this.pos.clone(); const dest = to.clone(); const dist = start.distanceTo(dest); const dur = Math.max(0.05, dist / speed);
    const dir = v3().subVectors(dest, start).normalize();
    if (dist > 0.1) this.p.yaw = yawOf(dir);
    this.anim(o.anim ?? 'dash', Math.max(0.2, dur + 0.1));
    const prev = v3(), next = v3();
    return this.drive((dt, t) => {
      prev.copy(this.pos); next.lerpVectors(start, dest, Math.min(1, t / dur));
      if (!o.keepY) { const fl = this.fx.floor(next.x, next.z, next.y + 1.5); if (next.y - fl < 2.5) next.y = fl; }
      const ok = this.stepMove(next.sub(prev), dt);
      o.tick?.(prev, this.pos, dt);
      return ok && t < dur;
    }, () => { this.p.velocity.multiplyScalar(0.1); o.done?.(); });
  }
  /** Point in front of an entity, on the near side. */
  beside(e: Entity, gap = 1.2, from = this.pos) { const d = flat(v3().subVectors(from, e.position)); return e.position.clone().addScaledVector(d, e.radius + gap); }
  face(at: V3) { this.p.yaw = yawOf(v3().subVectors(at, this.pos)); }

  /** Hold an entity and drive its position; always releases. */
  hold(e: Entity, dur: number, fn: (f: number, t: number, dt: number) => void, done?: () => void) {
    if (this.heavy(e) || !e.alive || e.tags.has('braced')) { done?.(); return; }
    e.setHeld(true, this.p); let held = true;
    const rel = this.guard(() => { if (held) { held = false; e.setHeld(false); } });
    this.during(dur, (dt, f, t) => { if (!e.alive) return false; fn(f, t, dt); }, () => { rel(); if (e.alive) done?.(); });
  }

  /** Simple swept projectile. */
  shoot(from: V3, vel: V3, o: { life?: number; radius?: number; grav?: number; pierce?: boolean; tick?: (p: V3, v: V3, dt: number) => void; hit: (e: Entity, p: V3) => void; end?: (p: V3, ground: boolean) => void; home?: Entity | null; turn?: number }) {
    const p = from.clone(), v = vel.clone(), seen = new Set<Entity>(), prev = v3(); let ended = false; const r = o.radius ?? 0.8;
    this.during(o.life ?? 2, (dt) => {
      if (o.home?.alive) { const sp = v.length(); const want = this.chest(o.home).sub(p).normalize().multiplyScalar(sp); v.lerp(want, Math.min(1, (o.turn ?? 5) * dt)).setLength(sp); }
      v.y -= (o.grav ?? 0) * dt; prev.copy(p); p.addScaledVector(v, dt);
      o.tick?.(p, v, dt);
      for (const e of this.foes(p, r + v.length() * dt * 0.5)) {
        if (seen.has(e)) continue; seen.add(e); o.hit(e, p);
        if (!o.pierce) { o.end?.(p, false); ended = true; return false; }
      }
      const fl = this.fx.floor(p.x, p.z, prev.y + 0.5);
      const step = p.distanceTo(prev);
      if (p.y <= fl || (step > 0 && this.ctx.world.raycast(prev, tmpD.subVectors(p, prev).normalize(), step))) { if (p.y < fl) p.y = fl; o.end?.(p, true); ended = true; return false; }
    }, () => { if (!ended) o.end?.(p, false); ended = false; });
    return p;
  }
}
const tmpD = v3(), tmpC = v3(); let uidSeq = 0;
export const kOf = (rt: PowerRuntime) => rt.state.k as K;

// ---------- authoring ----------
export interface TalentSpec { id: string; name: string; desc: string; icon?: string; req?: string[]; pts?: number; grants?: string; cap?: boolean; enh?: string; on?: (k: K) => void }
export interface BranchSpec { id: string; name: string; desc: string; icon: string; talents: TalentSpec[] }
export interface AbilitySpec { id: string; name: string; desc: string; icon: string; cd: number; cost: number; range?: number; slot?: SlotId; anim?: HeroAnim; kind?: AbilityDef['kind']; max?: number; drain?: number;
  cast: (k: K) => boolean | void; sustain?: (k: K, dt: number, held: number) => void; release?: (k: K, held: number) => void }

export function ability(pid: PowerId | 'synergy', a: AbilitySpec): AbilityDef {
  const id = a.id.includes('.') ? a.id : `${pid}.${a.id}`;
  const enter = (rt: PowerRuntime) => { const k = kOf(rt); k.ability = id; return k; };
  return {
    id, name: a.name, description: a.desc, powerId: pid, icon: icon(a.icon), kind: a.kind ?? 'instant', cooldown: a.cd, energy: a.cost, range: a.range, preferredSlot: a.slot, anim: a.anim,
    ...(a.max ? { maxDuration: a.max } : {}), ...(a.drain ? { energyPerSecond: a.drain } : {}),
    activate: (_c, rt) => { const k = enter(rt); if (!k) return false; return a.cast(k); },
    sustain: a.sustain && ((_c, rt, dt, h) => a.sustain!(enter(rt), dt, h)),
    release: a.release && ((_c, rt, h) => a.release!(enter(rt), h)),
  };
}

const KINDS = ['melee', 'throw', 'jump', 'dodge', 'sprint', 'defense', 'passive'];
export function tree(pid: PowerId, branches: BranchSpec[], enh: Record<string, string> = {}): TalentNode[] {
  const enhOf = new Map<string, string>();
  for (const [key, ids] of Object.entries(enh)) for (const id of ids.split(' ')) enhOf.set(id, KINDS.includes(key) ? key : `${pid}.${key}`);
  const out: TalentNode[] = []; const gate = [0, 0, 2, 4, 6, 9, 12, 16, 20, 26];
  branches.forEach((b, col) => b.talents.forEach((t, i) => {
    const prev = i > 0 ? [`${pid}.${b.talents[i - 1].id}`] : undefined;
    out.push({ id: `${pid}.${t.id}`, name: t.name, description: t.desc, branch: b.id, tier: i, col, maxRank: 1,
      requires: t.req ? t.req.map((r) => `${pid}.${r}`) : i % 3 === 0 && !t.cap ? undefined : prev,
      requiresPoints: (t.pts ?? (t.cap ? 28 : gate[Math.min(i, 9)])) || undefined,
      grants: t.grants ? `${pid}.${t.grants}` : undefined, icon: icon(t.icon ?? b.icon), capstone: t.cap || undefined, enhances: t.enh ?? enhOf.get(t.id) });
  }));
  return out;
}

export function definePower(d: Omit<PowerDef, 'branches' | 'talents' | 'abilities' | 'install' | 'icon'> & { icon: string; branches: BranchSpec[]; abilities: AbilitySpec[]; base: (k: K) => void; enhances: Record<string, string> }): PowerDef {
  const { branches, abilities, base, enhances, ...rest } = d;
  return {
    ...rest, icon: icon(d.icon),
    branches: branches.map((b) => ({ id: b.id, name: b.name, description: b.desc })),
    abilities: abilities.map((a) => ability(d.id, a)), talents: tree(d.id, branches, enhances),
    install(rt) {
      const k = new K(rt, d.damageType, d.id);
      k.cur = `${d.id}.base`; base(k);
      for (const b of branches) for (const t of b.talents) if (rt.has(`${d.id}.${t.id}`)) { k.cur = `${d.id}.${t.id}`; t.on?.(k); }
      k.cur = ''; k.commit();
    },
  };
}
