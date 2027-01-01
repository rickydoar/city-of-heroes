import * as THREE from 'three';
import type { AbilityDef, BaseKitModifier, BaseMove, BaseMoveEvent, DamageInfo, DamageType, Entity, GameContext, GameEvents, HeroAnim, HeroSocket, LocomotionOverride, PowerId, PowerRuntime, Prop, SlotId, StatusEffect, StatusId, TalentNode, Vec3 } from '@/contracts';
import { tagEnhancements } from './enhances';
import { getFx, V, type Fx } from './vfx/fx';
import type { Palette } from './vfx/effects';

/** Counts how often each talent's behavior actually fired. Read by the test harness. */
export const talentLog: Record<string, number> = {};

export const icon = (d: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="${d}"/></svg>`;

export interface HitOpts { kb?: number; up?: number; from?: Vec3; tags?: string[]; type?: DamageType; id?: string; status?: [StatusId, number, number?] }
export interface AoeOpts extends HitOpts { destr?: number; falloff?: number }

type Weather = Parameters<GameContext['render']['setWeather']>[0];
/** One shared record so overlapping weather effects restore what was there before the first. */
const weatherHold = new WeakMap<GameContext, { prior: Weather; n: number }>();
type KitEvent = BaseMoveEvent & { available?: boolean; speed?: number };
type EnginePlayer = PowerRuntime['player'] & { iframes?: number; sprinting?: boolean; drive?: unknown; activeOverride?: unknown };

const DOT = new Set<StatusId>(['burn', 'irradiated', 'regen', 'shield']);

export class Kit {
  ctx: GameContext; p: PowerRuntime['player']; fx: Fx; m: number;
  s: Record<string, any> = {};
  private cds: Record<string, number> = {};
  private hooks: Record<string, ((...a: any[]) => void)[]> = {};
  now = 0;
  constructor(public rt: PowerRuntime, public pid: PowerId, public type: DamageType, public pal: Palette) {
    this.ctx = rt.ctx; this.p = rt.player; this.fx = getFx(rt.ctx); this.m = rt.mastery;
    rt.state.kit = this;
    rt.run((dt) => { this.now += dt; this.fx.sync(dt); });
    rt.onDispose(() => { for (const o of this.owned) o.stop(); this.owned.clear(); });
  }
  /** id without prefix */
  has(id: string) { return this.rt.has(`${this.pid}.${id}`); }
  /** Mark a talent as having fired. Always returns true. */
  log(id: string) { const k = `${this.pid}.${id}`; talentLog[k] = (talentLog[k] ?? 0) + 1; return true; }
  /** has() + log() */
  use(id: string) { return this.has(id) && this.log(id); }
  /** Per-key internal cooldown. */
  cd(key: string, sec: number) { if ((this.cds[key] ?? -1) > this.now) return false; this.cds[key] = this.now + sec; return true; }
  chance(p: number) { return this.ctx.rand() < p; }
  /** mastery lerp */
  L(a: number, b: number) { return a + (b - a) * this.m; }
  dmg(b: number) { return this.rt.dmg(b); }

  // internal event hooks between talents
  hook(name: string, fn: (...a: any[]) => void) { (this.hooks[name] ??= []).push(fn); }
  fire(name: string, ...a: any[]) { this.hooks[name]?.forEach((f) => f(...a)); }

  run(fn: (dt: number, t: number) => boolean | void) { return this.rt.run(fn); }
  after(s: number, fn: () => void) { return this.rt.after(s, fn); }
  every(iv: number, dur: number, fn: (i: number, t: number) => boolean | void, immediate = true) {
    let next = immediate ? 0 : iv, i = 0;
    return this.rt.run((_, t) => {
      if (t > dur) return false;
      while (t >= next) { next += iv; if (fn(i++, t) === false) return false; }
    });
  }
  on<K extends keyof GameEvents>(k: K, fn: (e: GameEvents[K]) => void) { this.rt.onDispose(this.ctx.events.on(k, fn)); }
  cleanup(fn: () => void) { this.rt.onDispose(fn); }
  private owned = new Set<{ stop: (...a: any[]) => void; alive?: boolean }>();
  /** Tie an fx handle with stop() to the runtime lifetime. */
  own<T extends { stop: (...a: any[]) => void; alive?: boolean }>(h: T): T {
    if (this.owned.size > 200) for (const o of this.owned) { if (o.alive === false) this.owned.delete(o); }
    if (this.owned.size > 400) { const first = this.owned.values().next().value!; first.stop(); this.owned.delete(first); }
    this.owned.add(h); return h;
  }
  /** Override the weather for `dur` seconds, then put back what was there. */
  weather(w: Weather, dur: number) {
    const r = this.ctx.render;
    let hold = weatherHold.get(this.ctx);
    if (!hold) {
      const cur = r.weather;
      const prior: Weather = cur ? { fog: cur.fog, overcast: cur.overcast, storm: cur.storm } : {};
      if (cur) prior.tint = cur.tint !== undefined ? new THREE.Color(cur.tint) : (null as unknown as undefined);
      weatherHold.set(this.ctx, (hold = { prior, n: 0 }));
    }
    const h = hold; h.n++;
    r.setWeather(w, 1.5);
    let done = false;
    const reset = () => { if (done) return; done = true; if (--h.n === 0) { weatherHold.delete(this.ctx); r.setWeather(h.prior, 3); } };
    this.cleanup(reset); this.after(dur, reset);
  }

  // ---------- geometry
  get pos() { return this.p.position; }
  sock(s: HeroSocket = 'handR') { return this.p.avatar.socketWorld(s, V()); }
  chest(e: Entity = this.p) { return V(e.position.x, e.position.y + e.height * 0.6, e.position.z); }
  floor(x: number, z: number, y = this.pos.y + 2) {
    const w = this.ctx.world; let f = w.floorHeight(x, z, y); if (!Number.isFinite(f)) f = w.groundHeight(x, z);
    return w.isWater(x, z) ? Math.max(f, w.seaLevel) : f;
  }
  ground(p: Vec3) { return V(p.x, this.floor(p.x, p.z, p.y + 2), p.z); }
  fwd() { return V(-Math.sin(this.p.yaw), 0, -Math.cos(this.p.yaw)); }
  aim(range = 60) {
    const a = this.ctx.player.aimPoint(range);
    let point = a.point.clone();
    const from = this.chest();
    if (point.distanceTo(from) > range) point = from.add(point.sub(from).setLength(range));
    return { point, entity: a.entity && a.entity.alive ? a.entity : null, normal: a.normal };
  }
  /** Ground target under the crosshair. */
  aimGround(range = 60) { const a = this.aim(range); return this.ground(a.entity ? a.entity.position : a.point); }
  aimDir(from = this.chest(), range = 80) { return this.aim(range).point.sub(from).normalize(); }
  /** Best target: aimed entity or nearest to aim point. */
  target(range = 60): Entity | null {
    const a = this.aim(range);
    if (a.entity) return a.entity;
    return this.nearest(a.point, 12) ?? null;
  }
  foes(p: Vec3, r: number) { return this.ctx.entities.hostiles('player', p, r).filter((e) => e.alive); }
  nearest(p: Vec3, r: number, skip?: Set<Entity> | Entity) {
    let best: Entity | null = null, bd = Infinity;
    for (const e of this.foes(p, r)) {
      if (skip === e || (skip instanceof Set && skip.has(e))) continue;
      const d = e.position.distanceToSquared(p); if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  near(p: Vec3, r: number, n: number) { return this.foes(p, r).sort((a, b) => a.position.distanceToSquared(p) - b.position.distanceToSquared(p)).slice(0, n); }
  /** Enemies within `w` of segment a-b. */
  line(a: Vec3, b: Vec3, w: number) {
    const seg = new THREE.Line3(a, b), mid = seg.getCenter(V()), out = V();
    return this.foes(mid, a.distanceTo(b) / 2 + w).filter((e) => { const c = this.chest(e); return seg.closestPointToPoint(c, true, out).distanceTo(c) <= w + e.radius; });
  }
  heavy(e: Entity) { return e.tags.has('boss') || e.tags.has('huge'); }

  // ---------- combat
  st(id: StatusId, duration: number, mag = 1): StatusEffect { return { id, duration, magnitude: DOT.has(id) ? this.dmg(mag) : mag, source: this.p, powerId: this.pid }; }
  status(e: Entity, id: StatusId, dur: number, mag = 1) {
    if (!e.alive) return;
    // The engine adds shields together, so top up instead of stacking.
    if (id === 'shield') { const cur = e.statuses.get('shield'); if (cur) { const s = this.st(id, dur, mag); cur.magnitude = Math.max(cur.magnitude, s.magnitude); cur.duration = Math.max(cur.duration, dur); return; } }
    this.apply(e, this.st(id, dur, mag));
    if (id === 'shock') this.jolt(e, dur);
  }
  private apply(e: Entity, s: StatusEffect) {
    const c = this.ctx.combat as GameContext['combat'] & { applyStatus?: (t: Entity, s: StatusEffect) => void };
    if (c.applyStatus) c.applyStatus(e, s); else e.addStatus(s);
  }
  /** The engine gives 'shock' no effect of its own: short jolts slow, long ones lock muscles. */
  private jolt(e: Entity, dur: number) {
    if (!e.alive || e === this.p) return;
    if (dur >= 0.8 && !this.heavy(e)) this.apply(e, this.st('stun', dur * 0.7));
    else this.apply(e, this.st('slow', dur + 0.3, 0.5));
  }
  info(base: number, o: HitOpts = {}): DamageInfo { return { amount: this.dmg(base), type: o.type ?? this.type, source: this.p, powerId: this.pid, abilityId: o.id ?? `${this.pid}.proc`, tags: o.tags ?? ['proc'] }; }
  hit(e: Entity, base: number, o: HitOpts = {}) {
    if (!e.alive) return 0;
    const i = this.info(base, o); i.point = this.chest(e);
    if (o.kb || o.up) { const d = V().subVectors(e.position, o.from ?? this.pos).setY(0); if (d.lengthSq() < 1e-4) d.copy(this.fwd()); i.knockback = d.normalize().multiplyScalar(o.kb ?? 0).setY(o.up ?? 0); }
    if (o.status) this.status(e, ...o.status);
    return this.ctx.combat.damage(e, i);
  }
  aoe(c: Vec3, r: number, base: number, o: AoeOpts = {}) {
    const hits = this.ctx.combat.damageArea({ ...this.info(base, { tags: ['aoe'], ...o }), center: c.clone(), radius: r, knockback: o.kb, lift: o.up, falloff: o.falloff ?? 0.3, destruction: o.destr, status: o.status ? this.st(...o.status) : undefined });
    if (o.status?.[0] === 'shock') for (const e of hits) this.jolt(e, o.status[1]);
    return hits;
  }
  /** Damage over time tick without destruction or procs. */
  dot(c: Vec3, r: number, base: number, o: AoeOpts = {}) { return this.aoe(c, r, base, { destr: 0, falloff: 0, tags: ['dot', 'aoe'], ...o }); }
  impact(p: Vec3, r: number, power: number, dir?: Vec3) { this.ctx.destruction.impact({ point: p.clone(), radius: r, power: Math.min(100, power), type: this.type, dir, byPlayer: true }); }
  heal(frac: number) { this.p.heal(this.p.maxHealth * frac); }
  energy(n: number) { this.p.energy = Math.min(this.p.maxEnergy, this.p.energy + n); }
  isProc(i: DamageInfo) { return !!i.tags?.some((t) => t === 'proc' || t === 'dot'); }
  /** Called for direct (non-proc) damage this power deals. */
  onHit(fn: (e: Entity, i: DamageInfo, dealt: number) => void, anyType = false) {
    this.on('entity:damaged', (ev) => { const i = ev.info; if (i.source === this.p && ev.target !== this.p && !this.isProc(i) && (anyType || i.powerId === this.pid)) fn(ev.target, i, ev.dealt); });
  }
  onKill(fn: (e: Entity, i: DamageInfo) => void) { this.on('entity:killed', (ev) => { if (ev.target.team === 'monster' && (ev.info.source === this.p || ev.target.position.distanceTo(this.pos) < 40)) fn(ev.target, ev.info); }); }
  onHurt(fn: (src: Entity | undefined, i: DamageInfo, dealt: number) => void) { this.on('entity:damaged', (ev) => { if (ev.target === this.p && ev.dealt > 0) fn(ev.info.source, ev.info, ev.dealt); }); }
  /** Modify incoming damage before it lands. */
  guard(fn: (i: DamageInfo) => DamageInfo | null) {
    // Modifiers run before the player's own invulnerability, so skip hits that would be ignored anyway.
    const pl = this.p as EnginePlayer;
    this.rt.onDispose(this.ctx.combat.addModifier((t, i) => (t === this.p && !pl.invulnerable && !pl.statuses.has('invulnerable') && !((pl.iframes ?? 0) > 0 && !i.tags?.includes('dot')) ? fn(i) : i)));
  }
  /** Modify outgoing damage. */
  amp(fn: (t: Entity, i: DamageInfo) => DamageInfo | null) { this.rt.onDispose(this.ctx.combat.addModifier((t, i) => (i.source === this.p && t !== this.p ? fn(t, i) : i))); }

  // ---------- base kit
  private modN = 0;
  /** The engine replaces modifiers that share an id. */
  mod(id: string, m: Omit<BaseKitModifier, 'id'>) { this.rt.onDispose(this.ctx.kit.addModifier({ id: `${this.pid}.${id}.${this.modN++}`, ...m })); }
  move(id: string, moves: BaseMove | BaseMove[], fn: (e: KitEvent) => void, phase: 'after' | 'before' = 'after') {
    const set = new Set(Array.isArray(moves) ? moves : [moves]);
    // `after` also runs for moves another power replaced; leave those alone.
    this.mod(id, { [phase]: (e: KitEvent) => { if (set.has(e.move) && !e.cancelled && e.available !== false) fn(e); } });
  }
  melee(id: string, fn: (e: BaseMoveEvent) => void, phase: 'after' | 'before' = 'after') { this.move(id, MELEE, fn, phase); }
  override(o: LocomotionOverride) { this.rt.onDispose(this.p.addOverride(o)); }
  anim(a: HeroAnim, duration = 0.5) { this.p.avatar.play(a, { duration }); }
  get sprinting() { const pl = this.p as EnginePlayer; return pl.sprinting ?? (this.ctx.input.down('sprint') && (pl.wishDir().lengthSq() > 0.01 || Math.hypot(pl.velocity.x, pl.velocity.z) > 6)); }
  /** True while the base kit or another power is driving the player (dives, dashes). */
  get driven() { const pl = this.p as EnginePlayer; return !!(pl.drive || pl.activeOverride); }
  /** Call fn where a thrown enemy lands. */
  trackThrown(e: Entity, fn: (p: Vec3) => void) {
    let done = false;
    const fire = (p: Vec3) => { if (done) return; done = true; off(); fn(p.clone()); };
    const off = this.ctx.events.onAny('kit:throwImpact', (ev: { entity?: Entity; point?: Vec3 }) => { if (ev?.entity === e) fire(ev.point ?? this.chest(e)); });
    this.cleanup(() => { done = true; off(); });
    this.after((this.p as EnginePlayer).iframes === undefined ? 0.7 : 4.1, () => fire(this.chest(e)));
  }
  /** Follow a thrown prop until it lands or hits, then call fn. */
  trackProp(prop: Prop, fn: (p: Vec3) => void, tick?: (p: Vec3, dt: number) => void, maxT = 4) {
    const last = prop.position.clone(); let peak = 0; const attached = !!prop.object?.parent;
    this.run((dt, t) => {
      const p = prop.position; last.copy(p);
      tick?.(p, dt);
      const sp = prop.velocity.length(); peak = Math.max(peak, sp);
      const gone = prop.health <= 0 || (attached && !prop.object.parent);
      const landed = gone || t > 0.1 && (p.y - this.floor(p.x, p.z, p.y + 1) < Math.min(prop.radius, 0.6) + 0.3 || sp < Math.max(2, peak * 0.45) || this.foes(p, prop.radius + 0.8).length > 0);
      if (landed || t > maxT) { fn(last.clone()); return false; }
    });
  }
  /** Simple projectile mover. */
  projectile(from: Vec3, to: Vec3, speed: number, vis: { pos: Vec3; stop(): void }, onEnd: (p: Vec3, e: Entity | null) => void, o: { homing?: Entity | null; arc?: number; pierce?: (e: Entity) => void; hitR?: number } = {}) {
    const start = from.clone(), end = to.clone(); const dist = Math.max(0.1, start.distanceTo(end)); const dur = dist / speed;
    const seen = new Set<Entity>(); let done = false;
    const guard = this.own({ stop: () => vis.stop(), alive: true as boolean });
    this.run((_, t) => {
      if (o.homing?.alive) end.copy(this.chest(o.homing));
      const k = Math.min(1, t / dur);
      vis.pos.lerpVectors(start, end, k); if (o.arc) vis.pos.y += Math.sin(k * Math.PI) * o.arc;
      const hits = this.foes(vis.pos, o.hitR ?? 0.8);
      if (o.pierce) for (const e of hits) if (!seen.has(e)) { seen.add(e); o.pierce(e); }
      if (k >= 1 || (!o.pierce && hits.length && t > 0.03)) { done = true; guard.alive = false; vis.stop(); onEnd(vis.pos.clone(), hits[0] ?? (o.homing?.alive ? o.homing : null)); return false; }
    });
  }
  /** Pull entities toward c. */
  pull(c: Vec3, r: number, strength: number, dt: number) {
    for (const e of this.foes(c, r)) {
      if (this.heavy(e)) continue;
      const d = V().subVectors(c, e.position); const l = d.length(); if (l < 1) continue;
      e.applyImpulse(d.multiplyScalar((strength * dt) / l));
    }
  }
  /** Short invulnerable dash driven through a locomotion override. */
  dash(to: Vec3, dur: number, onEnd?: () => void, tick?: (p: Vec3) => void) {
    const from = this.pos.clone(); let t = 0; let fin = false;
    const dest = to.clone();
    const end = () => { if (fin) return; fin = true; off(); this.p.velocity.set(0, 0, 0); };
    const off = this.p.addOverride({ id: `${this.pid}.dash`, priority: 50, update: (dt, pl) => {
      t += dt; const k = Math.min(1, t / dur);
      const target = V().lerpVectors(from, dest, k);
      pl.velocity.subVectors(target, pl.position).divideScalar(Math.max(dt, 1e-3));
      if (k >= 1 && Math.abs(dest.y - this.floor(dest.x, dest.z, dest.y + 1)) < 0.1) pl.velocity.y -= 1;
      pl.moveAndCollide(dt); tick?.(pl.position);
      if (k >= 1) { end(); onEnd?.(); }
      return true;
    } });
    this.cleanup(end);
    this.after(dur + 0.5, () => { if (!fin) { end(); onEnd?.(); } });
  }
}
export const MELEE: BaseMove[] = ['punch', 'kick', 'finisher', 'airAttack', 'sprintAttack'];

// ---------- definition helpers
const granters = new Map<string, string>();
export function kitOf(rt: PowerRuntime): Kit { return rt.state.kit as Kit; }

export interface Ab { id: string; name: string; desc: string; icon: string; cd: number; cost: number; range?: number; slot?: SlotId; anim?: HeroAnim; kind?: AbilityDef['kind']; maxDur?: number; maxCharge?: number;
  cast: (k: Kit) => boolean | void; hold?: (k: Kit, dt: number, t: number) => void; end?: (k: Kit, t: number) => void; ensure?: (rt: PowerRuntime) => Kit }
export function ability(pid: PowerId | 'synergy', a: Ab): AbilityDef {
  const K = (rt: PowerRuntime) => (rt.state.kit as Kit) ?? a.ensure!(rt);
  return {
    id: `${pid === 'synergy' ? 'syn' : pid}.${a.id}`, name: a.name, description: a.desc, powerId: pid, icon: icon(a.icon), kind: a.kind ?? 'instant',
    cooldown: a.cd, energy: a.cost, maxDuration: a.maxDur, maxCharge: a.maxCharge, range: a.range, preferredSlot: a.slot, anim: a.anim,
    activate: (_, rt) => { const k = K(rt); k.p.faceAim(); if (a.anim) k.p.avatar.play(a.anim, a.kind === 'hold' || a.kind === 'charge' ? { hold: true } : { duration: 0.6 });
      const bump = (key: string) => { talentLog[key] = (talentLog[key] ?? 0) + 1; };
      bump(`cast:${a.id}`); const g = granters.get(`${pid}.${a.id}`); if (g) bump(g);
      return a.cast(k); },
    sustain: a.hold ? (_, rt, dt, t) => a.hold!(K(rt), dt, t) : undefined,
    release: a.end ? (_, rt, t) => { const k = K(rt); if (a.anim) k.p.avatar.stop(a.anim); a.end!(k, t); } : undefined,
  };
}

export interface Tal { id: string; name: string; desc: string; tier: number; col?: number; req?: string[]; grants?: string; cap?: boolean; icon?: string; on?: (k: Kit) => void }
const TIER_PTS = [0, 2, 5, 9, 14, 20, 26];

export function buildTree(pid: PowerId, branches: { id: string; icon: string; talents: Tal[] }[]) {
  const nodes: TalentNode[] = []; const all: Tal[] = [];
  for (const b of branches) {
    const perTier: Record<number, number> = {};
    for (const t of b.talents) {
      const c = t.col ?? (perTier[t.tier] = (perTier[t.tier] ?? -1) + 1);
      nodes.push({ id: `${pid}.${t.id}`, name: t.name, description: t.desc, branch: b.id, tier: t.tier, col: c, maxRank: 1,
        requires: t.req?.map((r) => `${pid}.${r}`), requiresPoints: TIER_PTS[t.tier] || undefined,
        grants: t.grants ? `${pid}.${t.grants}` : undefined, icon: icon(t.icon ?? b.icon), capstone: t.cap });
      if (t.grants) granters.set(`${pid}.${t.grants}`, `${pid}.${t.id}`);
      all.push(t);
    }
  }
  return { nodes: tagEnhancements(pid, nodes), install: (k: Kit) => { for (const t of all) if (t.on && k.has(t.id)) t.on(k); } };
}
