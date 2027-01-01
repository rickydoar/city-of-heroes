import type { AbilityDef, BaseKitModifier, BaseMove, BaseMoveEvent, CombatSystem, DamageInfo, DamageType, Entity, GameContext, HeroAnim, HeroSocket, Player, PowerId, PowerRuntime, Prop, StatusEffect, StatusId, TalentNode, Vec3 } from '@/contracts';
import { getVfx, v3, clamp01, type Vfx } from './vfx/core';
import { floorAt, orb, type OrbHandle, type Palette } from './vfx/fx';

export const MELEE: BaseMove[] = ['punch', 'kick', 'finisher', 'airAttack', 'sprintAttack'];
export const isMelee = (e: BaseMoveEvent) => MELEE.includes(e.move);
export const center = (e: Entity, out = v3()) => out.copy(e.position).setY(e.position.y + e.height * 0.55);
export const flat = (v: Vec3) => { const o = v3(v.x, 0, v.z); return o.lengthSq() < 1e-6 ? o.set(0, 0, -1) : o.normalize(); };
export const isBig = (e: Entity) => e.tags.has('boss') || e.tags.has('huge');
export const isProp = (x: Prop | Entity): x is Prop => 'launch' in x;
export const svg = (body: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

export interface HitOpts { kb?: number | Vec3; up?: number; tags?: string[]; type?: DamageType; id?: string; from?: Vec3; status?: [StatusId, number, number?]; dest?: number; falloff?: number }

const skyHeld = new WeakSet<object>();

/** Per-runtime helper wrapping combat, props, movement and fx with automatic cleanup. */
export class K {
  ctx: GameContext; pl: Player; fx: Vfx; m: number;
  private cds = new Map<string, number>();
  private held = new Set<Entity | Prop>();
  private lastImpact = 0;
  private cleanups = new Set<(ab: boolean) => void>();
  disposed = false;
  constructor(public rt: PowerRuntime, public pal: Palette, public type: DamageType, public pid: PowerId) {
    this.ctx = rt.ctx; this.pl = rt.player; this.fx = getVfx(rt.ctx);
    this.m = clamp01(rt.mastery ?? 0);
    rt.run(() => { this.fx.sync(this.ctx.dt); });
    rt.onDispose(() => {
      this.disposed = true;
      for (const c of [...this.cleanups]) c(true);
      for (const h of [...this.held]) this.release(h);
      this.fx.clear(this);
    });
  }
  get now() { return this.ctx.time; }
  get pos() { return this.pl.position; }
  has(id: string) { return this.rt.has(id.includes('.') ? id : `${this.pid}.${id}`); }
  /** 1 + m*k */
  sc(k = 1) { return 1 + this.m * k; }

  // ---- lifecycle
  on(off: () => void) { this.rt.onDispose(off); }
  after(s: number, fn: () => void) { return this.rt.after(s, () => { if (!this.disposed) fn(); }); }
  /** Run fn every frame for dur seconds. fn may return false to stop. onEnd always runs once (also on dispose, with aborted=true). */
  loop(dur: number, fn: (t: number, dt: number) => unknown, onEnd?: (aborted: boolean) => void) {
    let t = 0, done = false;
    const end = (ab: boolean) => { if (done) return; done = true; onEnd?.(ab); };
    const wrapped = (ab: boolean) => { this.cleanups.delete(wrapped); stop(); end(ab); };
    const stop = this.rt.run((dt) => {
      if (done) return false;
      t += dt;
      if (fn(t, dt) === false || t >= dur) { this.cleanups.delete(wrapped); end(false); return false; }
    });
    this.cleanups.add(wrapped);
    return () => wrapped(false);
  }
  every(dur: number, iv: number, fn: (i: number) => void, onEnd?: (ab: boolean) => void) {
    let acc = iv, i = 0;
    return this.loop(dur, (_t, dt) => { acc += dt; while (acc >= iv) { acc -= iv; fn(i++); } }, onEnd);
  }
  /** Long-lived fx owned by this runtime. */
  own<T>(fn: () => T): T { return this.fx.withTag(this, fn); }
  /** Internal cooldown gate. */
  cd(key: string, s: number) {
    const t = this.cds.get(key) ?? -1e9;
    if (this.now - t < s) return false;
    this.cds.set(key, this.now); return true;
  }

  // ---- geometry
  sock(s: HeroSocket = 'handR') { return this.pl.avatar?.socketWorld(s, v3()) ?? center(this.pl); }
  chest() { return center(this.pl); }
  /** Emission point at arm's length in front of the chest; side -1 left, 1 right, 0 both hands. */
  muzzle(side = 0) {
    const h = side ? this.sock(side > 0 ? 'handR' : 'handL') : this.sock('handL').lerp(this.sock('handR'), 0.5);
    const f = this.fwd(), c = this.pos.clone(); c.y += this.pl.height * 0.72;
    const reach = h.clone().sub(c).dot(f);
    if (reach < 0.7) h.addScaledVector(f, 0.7 - reach);
    h.y += (c.y - h.y) * clamp01(1 - reach / 0.5);
    return h;
  }
  fwd() { return v3(-Math.sin(this.pl.yaw), 0, -Math.cos(this.pl.yaw)); }
  aim(range = 60) {
    const a = this.pl.aimPoint(range);
    let e = a.entity && a.entity.alive && a.entity.team === 'monster' ? a.entity : null;
    const p = a.point.clone();
    if (!e) e = this.nearest(p, 5);
    return { p: e ? center(e) : p, e, dir: (e ? center(e) : p).clone().sub(this.chest()).normalize() };
  }
  ground(p: Vec3) { return v3(p.x, floorAt(this.fx, p), p.z); }
  aimGround(range = 40) {
    const a = this.aim(range);
    const d = a.p.clone().sub(this.pos);
    if (d.length() > range) a.p.copy(this.pos).addScaledVector(d.normalize(), range);
    return this.ground(a.p);
  }
  anim(a: HeroAnim, duration = 0.5, hold = false) { this.pl.avatar?.play(a, { duration, hold }); }

  // ---- queries
  foes(p: Vec3, r: number) { return this.ctx.entities.hostiles('player', p, r).filter((e) => e.alive); }
  nearest(p: Vec3, r: number, not?: Entity | Set<Entity>) {
    let best: Entity | null = null, bd = Infinity;
    for (const e of this.foes(p, r)) {
      if (not && (not === e || (not instanceof Set && not.has(e)))) continue;
      const d = e.position.distanceToSquared(p);
      if (d < bd) { bd = d; best = e; }
    }
    return best;
  }
  sorted(p: Vec3, r: number) { return this.foes(p, r).sort((a, b) => a.position.distanceToSquared(p) - b.position.distanceToSquared(p)); }
  inLine(a: Vec3, b: Vec3, w: number) {
    const ab = b.clone().sub(a), L = ab.length(); if (L < 1e-3) return [];
    ab.divideScalar(L);
    return this.foes(a.clone().lerp(b, 0.5), L / 2 + w).filter((e) => {
      const c = center(e).sub(a), t = c.dot(ab);
      return t > -e.radius && t < L + e.radius && c.addScaledVector(ab, -t).length() < w + e.radius + e.height * 0.25;
    });
  }
  inCone(o: Vec3, dir: Vec3, r: number, half: number) {
    return this.foes(o, r).filter((e) => { const d = center(e).sub(o); const L = d.length(); return L < 1.5 || d.divideScalar(L).angleTo(dir) < half + Math.atan(e.radius / L); });
  }

  // ---- combat
  info(base: number, o: HitOpts = {}): DamageInfo {
    return { amount: this.rt.dmg(base), type: o.type ?? this.type, source: this.pl, powerId: this.pid, abilityId: o.id, tags: o.tags ?? [] };
  }
  st(id: StatusId, duration: number, magnitude = 1): StatusEffect {
    const scaled = id === 'burn' || id === 'regen' || id === 'irradiated' || id === 'shield';
    return { id, duration, magnitude: scaled ? this.rt.dmg(magnitude) : magnitude, source: this.pl, powerId: this.pid };
  }
  private apply(e: Entity, s: StatusEffect) {
    const c = this.ctx.combat as CombatSystem & { applyStatus?(t: Entity, s: StatusEffect): void };
    if (c.applyStatus) c.applyStatus(e, s); else e.addStatus(s);
  }
  status(e: Entity, id: StatusId, dur: number, mag = 1) {
    if (!e.alive) return;
    if (isBig(e) && (id === 'stun' || id === 'fear' || id === 'lift' || id === 'freeze' || id === 'root' || id === 'confuse')) { id = 'slow'; mag = 0.4; dur *= 0.6; }
    this.apply(e, this.st(id, dur, mag));
  }
  buff(id: StatusId, dur: number, mag = 1) { this.apply(this.pl, this.st(id, dur, mag)); }
  heal(base: number) { this.pl.heal(this.rt.dmg(base)); }
  energy(n: number) { this.pl.energy = Math.min(this.pl.maxEnergy, this.pl.energy + n); }
  hit(e: Entity, base: number, o: HitOpts = {}) {
    if (!e.alive) return 0;
    const i = this.info(base, o); i.point = center(e);
    if (o.kb || o.up) {
      const kb = typeof o.kb === 'object' ? o.kb.clone() : flat(e.position.clone().sub(o.from ?? this.pos)).multiplyScalar(o.kb ?? 0);
      kb.y += o.up ?? 0; i.knockback = kb;
    }
    const d = this.ctx.combat.damage(e, i);
    if (o.status) this.status(e, ...o.status);
    return d;
  }
  aoe(c: Vec3, r: number, base: number, o: HitOpts = {}) {
    const hit = this.ctx.combat.damageArea({
      ...this.info(base, { ...o, tags: o.tags ?? ['aoe'] }), center: c.clone(), radius: r,
      knockback: typeof o.kb === 'number' ? o.kb : 0, lift: o.up ?? 0, falloff: o.falloff ?? 0.3, destruction: o.dest,
    });
    if (o.status) for (const e of hit) this.status(e, ...o.status);
    return hit;
  }
  wreck(p: Vec3, r: number, power: number, dir?: Vec3) {
    this.ctx.destruction.impact({ point: p.clone(), radius: r, power: Math.min(100, power), type: this.type, dir: dir?.clone(), byPlayer: true });
  }
  /** Rate-limited destruction for continuous effects. */
  wreckSoft(p: Vec3, r: number, power: number, dir?: Vec3) {
    if (this.now - this.lastImpact < 0.2) return; this.lastImpact = this.now; this.wreck(p, r, power, dir);
  }

  // ---- hooks
  kit(m: Omit<BaseKitModifier, 'id'> & { id?: string }) { this.on(this.ctx.kit.addModifier({ id: `${this.pid}.${m.id ?? Math.random().toString(36).slice(2)}`, ...m })); }
  /** React after a base move. 'sprint' handlers repeat every 0.4 s for as long as the sprint lasts. */
  onMove(moves: BaseMove[] | 'melee', fn: (e: BaseMoveEvent) => void) {
    const set = moves === 'melee' ? MELEE : moves;
    let sprinting = false;
    this.kit({ after: (e) => {
      if (!set.includes(e.move) || e.cancelled) return;
      if (e.move !== 'sprint') { fn(e); return; }
      if (sprinting) return;
      sprinting = true;
      // the engine reports a sprint once, when it starts
      fn(e);
      let acc = 0;
      this.loop(Infinity, (_t, dt) => {
        const p = this.pl as Player & { sprinting?: boolean };
        const on = p.sprinting ?? (this.ctx.input.down('sprint') && Math.hypot(p.velocity.x, p.velocity.z) > 4);
        if (!on || !p.alive) return false;
        if ((acc += dt) >= 0.4) { acc = 0; fn(e); }
      }, () => { sprinting = false; });
    } });
  }
  /** React to damage dealt by the player. Tag follow-up damage 'proc' to avoid recursion. */
  onDealt(fn: (e: Entity, i: DamageInfo, dealt: number) => void, anyType = false) {
    this.on(this.ctx.events.on('entity:damaged', (ev) => {
      if (ev.info.source !== this.pl || ev.target === this.pl || ev.info.tags?.includes('proc')) return;
      if (!anyType && ev.info.powerId !== this.pid && ev.info.type !== this.type) return;
      fn(ev.target, ev.info, ev.dealt);
    }));
  }
  onHurt(fn: (src: Entity | undefined, i: DamageInfo, dealt: number) => void) {
    this.on(this.ctx.events.on('entity:damaged', (ev) => { if (ev.target === this.pl) fn(ev.info.source, ev.info, ev.dealt); }));
  }
  onKill(fn: (e: Entity, i: DamageInfo) => void) {
    this.on(this.ctx.events.on('entity:killed', (ev) => { if (ev.info.source === this.pl && ev.target !== this.pl) fn(ev.target, ev.info); }));
  }
  guard(fn: (i: DamageInfo) => DamageInfo | null) { this.on(this.ctx.combat.addModifier((t, i) => (t === this.pl ? fn(i) : i))); }
  amplify(fn: (t: Entity, i: DamageInfo) => DamageInfo | null) { this.on(this.ctx.combat.addModifier((t, i) => (i.source === this.pl && t !== this.pl ? fn(t, i) : i))); }

  // ---- holding & props
  canHold(e: Entity) { return e.alive && !isBig(e) && !e.tags.has('braced') && e.mass < 5000 && !e.statuses.has('held'); }
  hold(x: Entity | Prop) { x.setHeld(true, this.pl); this.held.add(x); }
  /** Move a held body, keeping its model in step. */
  place(x: Entity | Prop) { if (x.object && x.object.position !== x.position) x.object.position.copy(x.position); }
  release(x: Entity | Prop, v?: Vec3) {
    if (!this.held.delete(x)) return;
    x.setHeld(false);
    if (v) { if (isProp(x)) x.launch(v, this.pl, this.info(15, { tags: ['thrown'] })); else if (x.alive) x.applyImpulse(v); }
  }
  /** Lift an entity and drive it; returns false if too big. */
  carry(e: Entity, dur: number, path: (t: number, out: Vec3) => void, done?: (e: Entity) => void) {
    if (!this.canHold(e) || this.held.has(e)) { this.after(dur * 0.5, () => done?.(e)); return false; }
    this.hold(e); this.status(e, 'held', dur);
    this.loop(dur, (t) => { if (!e.alive) return false; path(Math.min(1, t / dur), e.position); this.place(e); }, (ab) => {
      this.release(e); e.removeStatus('held');
      if (!ab) done?.(e);
    });
    return true;
  }
  /** Free props nearby. Anchored ones (lampposts, trees) are included only when `uproot` is set. */
  props(p: Vec3, r: number, maxMass = 3000, uproot = false) { return (this.ctx.props?.query(p, r, maxMass) ?? []).filter((x) => !x.held && (uproot || !x.anchored)); }
  /** Fling nearby props outward. */
  shove(p: Vec3, r: number, speed: number, max = 6) {
    for (const x of this.props(p, r, 4000, speed >= 25).slice(0, max)) {
      const v = flat(x.position.clone().sub(p)).multiplyScalar(speed); v.y = speed * 0.6; x.launch(v, this.pl);
    }
  }
  pull(e: Entity, to: Vec3, speed: number) {
    if (isBig(e)) return;
    const d = to.clone().sub(e.position); const L = d.length(); if (L < 0.5) return;
    e.applyImpulse(d.multiplyScalar(Math.min(speed, L * 3) / L).sub(e.velocity.clone().multiplyScalar(0.5)));
  }
  /** Track a thrown prop until it lands or hits, then call fn at that point. */
  follow(x: Prop, fn: (p: Vec3) => void, tick?: (p: Vec3, dt: number) => void, max = 3) {
    const last = x.position.clone(); let slow = 0;
    this.loop(max, (t, dt) => {
      last.copy(x.position); tick?.(last, dt);
      if (t > 0.15) {
        if (x.velocity.length() < 3) slow += dt;
        if (slow > 0.05 || this.nearest(last, x.radius + 0.8) || (x.velocity.y <= 0 && last.y - floorAt(this.fx, last) < x.radius * 0.8)) return false;
      }
    }, (ab) => { if (!ab) fn(last); });
  }

  // ---- movement
  /** Drive the player with velocity for dur seconds. */
  dash(vel: Vec3 | ((t: number) => Vec3), dur: number, tick?: (t: number, dt: number) => void, done?: () => void) {
    let t = 0, fin = false;
    const off = this.pl.addOverride({
      id: `${this.pid}.dash${Math.random()}`, priority: 50,
      update: (dt, p) => {
        if (fin) return false;
        t += dt;
        p.velocity.copy(typeof vel === 'function' ? vel(t) : vel);
        p.moveAndCollide(dt);
        tick?.(t, dt);
        if (t >= dur) { fin = true; p.velocity.multiplyScalar(0.2); queueMicrotask(off); done?.(); }
        return true;
      },
    });
    this.on(() => { fin = true; off(); });
    return () => { fin = true; off(); };
  }
  blink(to: Vec3) {
    const p = to.clone();
    this.ctx.world.collide(p, this.pl.radius, this.pl.height);
    this.pl.teleport(p);
  }
  /** Safe point beside a target, on the side facing the player (or behind). */
  beside(e: Entity, behind = false, gap = 1.5) {
    const d = flat(e.position.clone().sub(this.pos)).multiplyScalar((e.radius + gap) * (behind ? 1 : -1));
    return this.ground(e.position.clone().add(d));
  }

  // ---- shared behaviours
  /** Dim the sky for a while, then restore whatever weather was there. */
  darken(dur: number, overcast = 0.8) {
    const r = this.ctx.render;
    if (!r?.weather || !r.setWeather || skyHeld.has(this.ctx)) return;
    const prev = { ...r.weather };
    skyHeld.add(this.ctx);
    r.setWeather({ overcast: Math.max(prev.overcast, overcast) }, 1);
    this.loop(dur, () => {}, () => { skyHeld.delete(this.ctx); r.setWeather(prev.fog || prev.overcast || prev.storm ? prev : {}, 2); });
  }
  /** Lingering ground zone. */
  zone(c: Vec3, r: number, dur: number, iv: number, tick: (foes: Entity[], i: number) => void, onEnd?: () => void) {
    const at = c.clone();
    return this.every(dur, iv, (i) => tick(this.foes(at, r), i), (ab) => { if (!ab) onEnd?.(); });
  }
  /** Expanding wave travelling along the ground or through the air; each foe is hit once. */
  wave(from: Vec3, dir: Vec3, speed: number, range: number, width: number | ((d: number) => number), onHit: (e: Entity, p: Vec3) => void, tick?: (p: Vec3, d: number, dt: number) => void, o: { ground?: boolean; end?: (p: Vec3) => void } = {}) {
    const p = from.clone(), d = dir.clone().normalize(), seen = new Set<Entity>();
    let dist = 0;
    return this.loop(range / speed, (_t, dt) => {
      const prev = p.clone();
      dist += speed * dt; p.addScaledVector(d, speed * dt);
      if (o.ground) p.y = floorAt(this.fx, p);
      const w = typeof width === 'number' ? width : width(dist);
      for (const e of this.inLine(prev, p, w)) if (!seen.has(e)) { seen.add(e); onHit(e, p.clone()); }
      tick?.(p, dist, dt);
    }, (ab) => { if (!ab) o.end?.(p); });
  }
  /** Records that a talent's effect fired (read by the test harness). */
  procs: Record<string, number> = {};
  proc(id: string) { this.procs[id] = (this.procs[id] ?? 0) + 1; return true; }
  /** has(id) and record the proc. */
  use(id: string) { return this.has(id) && this.proc(id); }

  // ---- projectiles
  shoot(o: Shot) {
    const pos = o.from.clone(), dir = o.dir.clone().normalize();
    const vis: OrbHandle | null = o.noOrb ? null : this.own(() => orb(this.fx, pos, o.size ?? 0.3, o.pal ?? this.pal, this.m, { light: o.light }));
    const hitSet = new Set<Entity>();
    const speed = o.speed ?? 60, range = o.range ?? 70;
    let travelled = 0, ended = false;
    const finish = (p: Vec3, e: Entity | null) => { if (ended) return; ended = true; o.onHit(p.clone(), e); };
    this.loop(range / speed + 1.5, (t, dt) => {
      if (o.target?.alive) {
        const want = center(o.target).sub(pos).normalize();
        dir.lerp(want, Math.min(1, dt * (o.homing ?? 8) * (t > (o.delayHome ?? 0) ? 1 : 0.05))).normalize();
      }
      const step = speed * dt;
      const wh = o.ghost ? null : this.ctx.world.raycast(pos, dir, step);
      const next = pos.clone().addScaledVector(dir, wh ? wh.dist : step);
      for (const e of this.inLine(pos, next, (o.size ?? 0.3) + 0.3)) {
        if (hitSet.has(e)) continue;
        hitSet.add(e);
        if (o.pierce) o.onHit(center(e), e); else { finish(center(e), e); return false; }
      }
      pos.copy(next); travelled += step;
      vis?.pos.copy(pos); o.tick?.(pos, dir, dt);
      if (wh) { finish(wh.point, null); return false; }
      if (travelled >= range) { if (o.expire !== false) finish(pos, null); ended = true; return false; }
    }, () => { vis?.kill(); o.onEnd?.(); });
  }
}
export interface Shot {
  from: Vec3; dir: Vec3; speed?: number; range?: number; size?: number; target?: Entity | null; homing?: number; delayHome?: number;
  pierce?: boolean; ghost?: boolean; pal?: Palette; light?: boolean; noOrb?: boolean; expire?: boolean;
  onHit: (p: Vec3, e: Entity | null) => void; tick?: (p: Vec3, dir: Vec3, dt: number) => void; onEnd?: () => void;
}

export function makeK(rt: PowerRuntime, pal: Palette, type: DamageType, pid: PowerId): K {
  const k = new K(rt, pal, type, pid);
  rt.state.k = k;
  return k;
}

// ---------- definitions ----------
export interface Talent { node: TalentNode; apply?: (k: K) => void }
type Row = [id: string, name: string, desc: string, apply?: ((k: K) => void) | null, extra?: Partial<TalentNode> & { req?: string[] }];

/** Build a branch from rows laid out top to bottom. Each entry: tier rows of 1-2 nodes. */
export function branch(pid: string, br: string, colBase: number, rows: Row[][]): Talent[] {
  const out: Talent[] = [];
  let prev: string[] = [];
  const gate = [0, 1, 4, 8, 13, 19, 26];
  rows.forEach((row, tier) => {
    const ids: string[] = [];
    row.forEach(([id, name, description, apply, extra], i) => {
      const { req, ...rest } = extra ?? {};
      const full = `${pid}.${id}`; ids.push(full);
      const requires = req ? req.map((r) => `${pid}.${r}`) : prev.length ? [prev[Math.min(i, prev.length - 1)]] : undefined;
      out.push({
        node: { id: full, name, description, branch: br, tier, col: colBase + i, maxRank: 1, requires, requiresPoints: gate[tier] || undefined, ...rest },
        apply: apply ?? undefined,
      });
    });
    prev = ids;
  });
  return out;
}

export function ability(d: Omit<AbilityDef, 'activate' | 'sustain' | 'release' | 'kind'> & {
  kind?: AbilityDef['kind']; cast: (k: K) => boolean | void; hold?: (k: K, dt: number, t: number) => void; end?: (k: K, t: number) => void;
}, get: (rt: PowerRuntime) => K = (rt) => rt.state.k): AbilityDef {
  const { cast, hold, end, ...rest } = d;
  return {
    kind: 'instant', ...rest,
    activate: (_c, rt) => { const k = get(rt); if (rest.anim) { k.pl.faceAim(); k.anim(rest.anim, 0.5); } return cast(k); },
    sustain: hold ? (_c, rt, dt, t) => hold(get(rt), dt, t) : undefined,
    release: end ? (_c, rt, t) => end(get(rt), t) : undefined,
  };
}

/** Assemble talents into a tree and an installer. Each talent's effect is wrapped so tests can observe it. */
export function tree(talents: Talent[], enhances: Record<string, string> = {}) {
  const map = new Map<string, string>();
  for (const [what, ids] of Object.entries(enhances)) for (const id of ids.split(/\s+/)) map.set(id, what);
  for (const { node } of talents) { const w = map.get(node.id.split('.')[1]); if (w) node.enhances = w; }
  return {
    talents: talents.map((t) => t.node),
    install(k: K) { for (const t of talents) if (t.apply && k.rt.has(t.node.id)) t.apply(k); },
  };
}

/** Maps preview-local offsets (x across the screen, z toward the viewer) to world space. */
export function stage(ctx: GameContext, at: Vec3) {
  const to = ctx.camera ? ctx.camera.position.clone().sub(at).setY(0) : v3(0, 0, 1);
  if (to.lengthSq() < 1e-4) to.set(0, 0, 1);
  to.normalize();
  const right = v3(to.z, 0, -to.x);
  return (x: number, y: number, z: number) => at.clone().addScaledVector(right, x).addScaledVector(to, z).setY(at.y + y);
}
