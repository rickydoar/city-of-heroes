import * as THREE from 'three';
import { powerScale, type DamageInfo, type DamageType, type Entity, type GameContext, type StatusEffect, type StatusId, type Team } from '@/contracts';
import { Animator } from './anim';
import { ELEM, type Element, type Fx } from './fx';
import { loadModel, Rig } from './model';
import { MODELS, type BossModel } from './models';
import { dress } from './growths';

export interface Attack {
  id: string; name: string;
  /** Usable distance band, measured from the boss surface in meters. */
  min?: number; max: number; cd: number; weight?: number; phase?: number;
  role?: 'melee' | 'ranged' | 'antiAir' | 'gap' | 'aoe' | 'summon' | 'ultimate';
  run(b: Boss): Gen;
}
export type Gen = Generator<number | void | ((dt: number) => boolean), void, number>;

export interface PhaseDef { at: number; name: string; text: string; resist?: Partial<Record<DamageType, number>>; speed?: number; adds?: number; shield?: boolean; weather?: { fog?: number; overcast?: number; storm?: number; tint?: number }; onEnter?: (b: Boss) => void }

export interface BossDef {
  kind: string; name: string; title: string; level: number; tier: number; model: string; mutation: string; description: string; habitat: string;
  hp: number; // in level-1 units
  /** Multiplier on the damage this boss deals. */
  might?: number;
  radius: number; speed: number; turn: number; mass: number; xp: number;
  el: Element; color: number; resist: Partial<Record<DamageType, number>>;
  /** World destruction multiplier 0..100 for a standard heavy hit. */
  wreck: number;
  tags: string[]; phases: PhaseDef[]; attacks: Attack[];
  /** Matches monster kinds, names and tags preferred as adds. */
  kin?: RegExp;
  trample?: boolean; flies?: boolean; aggro?: number;
  ambient?: (b: Boss, dt: number) => void;
}

export interface Weak { i: number; label: string; r: number; mult: number; hp: number; max: number; broken: boolean; phase: number; pos: THREE.Vector3 }

let nextId = 9_000_000;
const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _d = new THREE.Vector3();
const HARD_CC = new Set(['stun', 'freeze', 'root', 'lift', 'held', 'fear', 'confuse', 'sleep', 'knockdown', 'petrify']);
const angDiff = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export class Boss implements Entity {
  readonly id = nextId++;
  team: Team = 'monster';
  name: string; kind: string; level: number;
  position = new THREE.Vector3(); velocity = new THREE.Vector3();
  radius: number; height: number; mass: number;
  health: number; maxHealth: number; alive = true;
  object = new THREE.Group();
  tags: Set<string>; resist: Partial<Record<DamageType, number>>; statuses = new Map<StatusId, StatusEffect>();

  // duck-typed extras for UI and missions
  readonly isBoss = true; title: string; epithet: string; phase = 0; phaseCount: number; phaseName: string; xp: number; mutation: string;
  stagger = 0; staggered = 0; shielded = false; currentAttack = ''; weakPoints: Weak[] = [];

  rig: Rig | null = null; anim: Animator | null = null; mdef: BossModel;
  yaw = 0; scale: number; home: THREE.Vector3; target: Entity | null = null;
  state: 'intro' | 'idle' | 'fight' | 'transition' | 'dead' = 'intro';
  cds = new Map<string, number>(); gap = 1.5; speedMul = 1; group: string; adds: Entity[] = [];
  air = 0; // extra altitude
  moveLock = false; noCollide = false; removed = false; engaged = false;
  /** Debug: stand still and never pick attacks. */
  hold = false;
  private gen: Gen | null = null; private wait = 0; private until: ((dt: number) => boolean) | null = null;
  cleanups: (() => void)[] = [];
  private ccImmune = 0; private ccFeed = 0; private staggerLock = 0; private held = false; private flash = 0; private deadT = 0; private dotT = 0; private trampleT = 0; private kiteT = 0; private airT = 0;
  private footShadows: THREE.Mesh[] = []; private lastHitBy: Entity | undefined; private shadow: THREE.Mesh; private lastAttack = ''; private shieldT = 0;
  private dmgWindow = 0; private strafe = 1; private strafeT = 0; private farT = 0;
  state2: Record<string, any> = {};

  constructor(public ctx: GameContext, public fx: Fx, public def: BossDef, p: THREE.Vector3, level: number) {
    this.mdef = MODELS[def.model]; this.name = this.title = def.name; this.epithet = def.title; this.kind = def.kind; this.level = level; this.mutation = def.mutation;
    this.scale = powerScale(level); this.maxHealth = this.health = Math.round(def.hp * this.scale);
    this.height = this.mdef.height; this.radius = def.radius; this.mass = def.mass; this.xp = def.xp;
    this.tags = new Set(['boss', 'huge', def.flies ? 'flying' : 'ground', ...def.tags]);
    this.resist = { ...def.resist }; this.phaseCount = def.phases.length; this.phaseName = def.phases[0].name;
    this.position.copy(p); this.position.y = this.stand(p.x, p.z); this.home = this.position.clone();
    this.object.name = def.kind; this.object.rotation.order = 'YXZ'; this.object.position.copy(this.position); this.group = `boss-${this.id}`;
    this.weakPoints = this.mdef.weak.map((w, i) => { const hp = (w.hp ?? 0.07) * this.maxHealth; return { i, label: w.label, r: Math.max(0.6, w.r * this.height), mult: w.mult ?? 2, hp, max: hp, broken: false, phase: w.phase ?? 0, pos: new THREE.Vector3() }; });
    this.shadow = fx.blobShadow(this.radius * 1.5);
    ctx.scene.add(this.object);
    const pl = ctx.player; if (pl) this.yaw = this.yawTo(pl.position);
    for (const a of def.attacks) this.cds.set(a.id, a.role === 'ultimate' ? 12 : a.role === 'summon' ? 8 : ctx.rand() * 2);
    loadModel(this.mdef).then((d) => {
      if (this.removed) return;
      this.rig = new Rig(d, def.color, ctx.quality); this.anim = new Animator(this.rig, this.mdef.plan); this.anim.amp = this.mdef.amp ?? 1;
      this.anim.onStep = (s) => this.footstep(s);
      this.object.add(this.rig.root); dress(this.rig, this.mdef);
      for (const f of this.rig.feet) this.footShadows.push(this.fx.blobShadow(f.r)); this.syncWeak(); this.anim.update(0.016); this.sync();
    }).catch((e) => console.error('boss model failed', def.kind, e));
  }

  // ---------- helpers ----------
  get H() { return this.height; }
  rand(a = 0, b = 1) { return a + this.ctx.rand() * (b - a); }
  floor(x: number, z: number) { return this.fx.ground(x, z); }
  /** Height the body stands at: kaiju wade below the waterline. */
  stand(x: number, z: number) { const w = this.ctx.world; const g = w.groundHeight(x, z), s = w.seaLevel ?? 0; return g >= s ? g : Math.max(g, s - this.height * (this.mdef.wade ?? 0.2)); }
  onGround(p: THREE.Vector3) { const g = this.floor(p.x, p.z); return new THREE.Vector3(p.x, p !== this.position && p.y > g + 0.5 && p.y < g + 12 ? this.fx.surface(p.x, p.z, p.y) : g, p.z); }
  yawTo(p: THREE.Vector3) { return Math.atan2(-(p.x - this.position.x), -(p.z - this.position.z)); }
  fwd(out = new THREE.Vector3()) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
  ahead(d: number, side = 0) { const f = this.fwd(); return this.onGround(_v.set(this.position.x + f.x * d - f.z * side, 0, this.position.z + f.z * d + f.x * side)); }
  sock(n: string) { if (this.rig) return this.rig.world(n); return this.position.clone().setY(this.position.y + this.height * 0.6); }
  tpos(lead = 0) { const t = this.target ?? this.ctx.player; const p = t.position.clone(); if (lead) { p.x += t.velocity.x * lead; p.z += t.velocity.z * lead; } return p; }
  tcenter(lead = 0) { const p = this.tpos(lead); p.y += 1; return p; }
  distTo(p: THREE.Vector3) { return Math.hypot(p.x - this.position.x, p.z - this.position.z); }
  get surfDist() { return this.target ? Math.max(0, this.distTo(this.target.position) - this.radius) : 1e9; }
  get targetAlt() { const t = this.target; return t ? t.position.y - this.floor(t.position.x, t.position.z) : 0; }
  get airborne() { const t = this.target as any; return !!t && (this.targetAlt > Math.max(6, this.height * 0.5) || (t.flying && this.targetAlt > 5)); }
  face(p: THREE.Vector3, dt: number, mul = 1) { const d = angDiff(this.yawTo(p), this.yaw); const m = this.def.turn * mul * dt; this.yaw += THREE.MathUtils.clamp(d, -m, m); return Math.abs(d); }
  dmg(base: number) { return base * this.scale * (this.def.might ?? 1); }
  sound(n: string, at = this.position, volume = 1, pitch = 1) { try { this.ctx.audio?.play(n, { at, volume, pitch: pitch * THREE.MathUtils.clamp(1.15 - this.height / 150, 0.75, 1.15) }); } catch { /* optional */ } }
  loop(n: string, at: THREE.Vector3, duration: number) { try { const h = this.ctx.audio?.play(n, { at, loop: true, duration }); if (h) this.cleanups.push(() => h.stop(0.3)); } catch { /* optional */ } }
  say(text: string, kind: 'boss' | 'warning' | 'info' | 'reward' = 'boss') { this.ctx.events.emit('notify', { text, kind }); }
  act(a: Parameters<Animator['start']>[0], wind: number, hold = 0.15, rec = 0.6, clip?: string) { this.anim?.start(a, wind, hold, rec, clip); }
  get tele() { return ELEM[this.def.el].tele; }

  /** Damage one target. base is in level-1 units (player has 100). */
  hurt(t: Entity, base: number, type: DamageType, o: { knock?: number; lift?: number; from?: THREE.Vector3; status?: [StatusId, number, number]; tags?: string[]; pull?: number } = {}) {
    if (!t.alive) return 0;
    const from = o.from ?? this.position; const kb = new THREE.Vector3(t.position.x - from.x, 0, t.position.z - from.z);
    if (kb.lengthSq() < 1e-4) this.fwd(kb); kb.normalize().multiplyScalar((o.knock ?? 0) - (o.pull ?? 0)); kb.y = o.lift ?? 0;
    const dealt = this.ctx.combat.damage(t, { amount: this.dmg(base), type, source: this, abilityId: `${this.kind}.${this.currentAttack || 'passive'}`, point: t.position.clone().setY(t.position.y + 1), knockback: kb.lengthSq() > 0 ? kb : undefined, tags: ['boss', ...(o.tags ?? [])] });
    if (o.status && dealt > 0) this.afflict(t, ...o.status);
    return dealt;
  }
  afflict(t: Entity, id: StatusId, duration: number, m: number) {
    if (id === 'blind' && t === this.ctx.player) { this.ctx.render.fx.tint(0x050408, 0.75, duration); this.ctx.render.fx.desaturate(0.8, duration); }
    // combat only ticks burn and irradiated, so venom and bleeding run on their own clock
    if (id === 'poison' || id === 'bleed') {
      const key = id + t.id; const live = this.dots.get(key); if (live) { live.t = 0; return; }
      let acc = 0; const d = this.fx.run(duration, (_k, dt) => { if (!t.alive || this.removed) return false; acc += dt; if (acc >= 0.5) { acc -= 0.5; this.ctx.combat.damage(t, { amount: this.dmg(m) * 0.5, type: 'physical', source: this, abilityId: `${this.kind}.${id}`, tags: ['boss', 'dot', id] }); } }, () => this.dots.delete(key));
      this.dots.set(key, d); return;
    }
    const st: StatusEffect = { id, duration, magnitude: id === 'burn' || id === 'irradiated' ? this.dmg(m) : m, source: this };
    const c = this.ctx.combat as GameContext['combat'] & { applyStatus?: (t: Entity, s: StatusEffect) => void };
    if (c.applyStatus) c.applyStatus(t, st); else t.addStatus(st);
  }
  private dots = new Map<string, { t: number }>();
  hostiles(c: THREE.Vector3, r: number) { return this.ctx.entities.hostiles(this.team, c, r); }
  /** Cylindrical blast. Hits anything whose feet are within `h` above c. */
  blast(c: THREE.Vector3, r: number, base: number, type: DamageType, o: Parameters<Boss['hurt']>[3] & { h?: number; wreck?: number; sphere?: boolean } = {}) {
    const hit: Entity[] = []; const h = o.h ?? Math.max(4, r * 0.6);
    for (const t of this.hostiles(c, Math.max(r, h) + 2)) {
      const dx = Math.hypot(t.position.x - c.x, t.position.z - c.z) - t.radius; const dy = t.position.y - c.y;
      if (o.sphere ? t.position.distanceTo(c) - t.radius > r : dx > r || dy > h || dy < -4) continue;
      this.hurt(t, base, type, { from: c, tags: ['aoe'], ...o }); hit.push(t);
    }
    if (o.wreck !== 0) this.wreck(c, r, o.wreck ?? 1, type);
    return hit;
  }
  wreck(c: THREE.Vector3, r: number, mul = 1, type: DamageType = 'physical', dir?: THREE.Vector3) {
    const power = Math.min(100, this.def.wreck * mul); if (power < 3) return;
    this.ctx.destruction.impact({ point: c.clone(), radius: r, power, type, dir, byPlayer: false });
  }
  summon(budget: number, at?: THREE.Vector3, kinds?: string[]) {
    const live = this.adds.filter((a) => a.alive).length; if (live > 10) return [];
    const p = at ?? this.ahead(this.radius + 6, this.rand(-1, 1) * this.radius);
    let out: Entity[] = []; const lvl = Math.max(1, this.level - 3);
    if (!kinds && this.def.kin) {
      const fit = (this.ctx.monsters?.catalog ?? []).filter((m) => !m.tags?.includes('boss') && !m.tags?.includes('elite') && lvl >= m.minLevel - 5 && lvl <= m.maxLevel + 8 && this.def.kin!.test(`${m.kind} ${(m as any).origin?.name ?? m.name} ${(m.tags ?? []).join(' ')}`));
      if (fit.length) kinds = fit.map((m) => m.kind);
    }
    try { out = this.ctx.monsters?.spawnGroup(p, lvl, budget, { group: this.group, alert: true, kinds }) ?? []; } catch (e) { console.warn('boss adds failed', e); }
    if (!out.length && kinds) try { out = this.ctx.monsters?.spawnGroup(p, lvl, budget, { group: this.group, alert: true }) ?? []; } catch { /* none available */ }
    out = out.filter((e) => e && !e.tags?.has('boss'));
    for (const e of out) e.tags?.add('summoned');
    this.adds.push(...out);
    for (const e of out.slice(0, 8)) this.fx.dust(e.position, 2.5, 6, ELEM[this.def.el].hot ? undefined : ELEM[this.def.el].smoke);
    this.ctx.events.emitAny('boss:adds', { entity: this, adds: out });
    return out;
  }

  // ---------- script runner ----------
  exec(g: Gen, id = '') { this.cancel(); this.gen = g; this.currentAttack = id; this.wait = 0; this.until = null; this.stepGen(0); }
  cancel() {
    const g = this.gen; this.gen = null; this.until = null; this.wait = 0;
    // a script cancelled from inside its own step (thorns, parries) is closed once that step returns
    if (g && g === this.running) this.dropped = g; else try { g?.return(); } catch (e) { console.error(e); }
    for (const c of this.cleanups.splice(0)) c();
    this.currentAttack = ''; this.moveLock = false; this.noCollide = false;
  }
  /** Register cleanup tied to the running attack. */
  own<T extends { end(): void }>(x: T): T { this.cleanups.push(() => x.end()); return x; }
  private running: Gen | null = null; private dropped: Gen | null = null;
  private inside<T>(g: Gen, fn: () => T): T {
    const outer = this.running; this.running = g;
    try { return fn(); } finally { this.running = outer; if (this.dropped === g) { this.dropped = null; try { g.return(); } catch (e) { console.error(e); } } }
  }
  private stepGen(dt: number) {
    let guard = 0;
    while (this.gen && guard++ < 20) {
      if (this.wait > 0) { this.wait -= dt; if (this.wait > 0) return; dt = 0; }
      if (this.until) { const u = this.until, g0 = this.gen, t0 = dt; let fin = true; try { fin = this.inside(g0, () => u(t0)); } catch (e) { console.error('boss attack failed', this.currentAttack, e); } if (this.gen !== g0) return; if (!fin) return; this.until = null; dt = 0; }
      const g = this.gen; let r: IteratorResult<any, void>;
      const t1 = dt; try { r = this.inside(g, () => g.next(t1)); } catch (e) { console.error('boss attack failed', this.currentAttack, e); r = { done: true, value: undefined }; }
      if (this.gen !== g) return;
      if (r.done) { this.cancel(); this.gap = this.rand(0.8, 1.6) / this.speedMul; return; }
      if (typeof r.value === 'function') this.until = r.value; else { this.wait = r.value ?? 0.0001; if (this.wait <= 0) this.wait = 0.0001; }
    }
  }
  /** Run fn every frame for `dur` seconds. */
  over(dur: number, fn: (k: number, dt: number, t: number) => void | boolean) { let t = 0; return (dt: number) => { t += dt; const r = fn(Math.min(1, t / dur), dt, t); return r === false || t >= dur; }; }

  // ---------- Entity ----------
  private weakAt(info: DamageInfo): Weak | null {
    if (!this.rig) return null; const tags = info.tags ?? []; if (tags.includes('dot') || tags.includes('aoe')) return null;
    let best: Weak | null = null, bd = 1; const src = info.source;
    // the engine reports melee and cone hits on the body axis
    const melee = tags.includes('melee') || !info.point || this.distTo(info.point) < 0.05;
    for (const w of this.weakPoints) {
      if (w.broken || w.phase > this.phase) continue;
      let d = 1e9; const reach = w.r * 1.6 + 0.8;
      if (!melee && info.point) {
        d = info.point.distanceTo(w.pos) / reach;
        if (d > 1 && src) {
          // ranged hits land on the collision cylinder: test the firing line against the weak point
          const o = _w.copy(src.position); o.y += src.height * 0.8; const dir = _d.subVectors(info.point, o).normalize();
          const along = _v.subVectors(w.pos, o).dot(dir); const off = _v.addScaledVector(dir, -along).length();
          if (along > 0 && along < o.distanceTo(info.point) + this.radius * 1.3 + w.r) d = off / (reach * 1.3 + along * 0.01);
        }
      } else if (src) {
        const s = _w.copy(src.position); s.y += 1.2; const hd = Math.hypot(s.x - w.pos.x, s.z - w.pos.z);
        const a1 = Math.atan2(s.x - this.position.x, s.z - this.position.z), a2 = Math.atan2(w.pos.x - this.position.x, w.pos.z - this.position.z);
        const near = hd < 3 + w.r * 1.5 || Math.abs(angDiff(a1, a2)) < 0.6;
        const dy = Math.abs(s.y - w.pos.y), tolY = Math.max(3, this.height * 0.22) + w.r;
        if (near && dy < tolY) d = 0.4 + 0.5 * (dy / tolY);
        else if (this.staggered > 0 && tags.includes('melee')) d = 0.99; // a downed boss exposes a weak point to anyone in reach
      }
      if (d <= bd) { bd = d; best = w; }
    }
    return best;
  }

  takeDamage(info: DamageInfo): number {
    if (!this.alive || info.amount <= 0) return 0;
    if (this.statuses.has('invulnerable')) return 0;
    if (info.source && info.source.team !== this.team) { this.lastHitBy = info.source; if (!this.engaged) this.engage(info.source); }
    let mult = this.resist[info.type] ?? 1;
    const w = this.weakAt(info);
    if (w) mult = Math.max(mult, 1) * w.mult;
    if (this.staggered > 0) mult *= 1.4;
    if (this.state === 'transition') mult *= 0.25;
    if (this.shielded) mult *= w ? 0.5 : 0.15;
    let dmg = info.amount * mult;
    // never skip a phase in one blow
    const next = this.def.phases[this.phase + 1]; const floorHp = next ? next.at * this.maxHealth - 1 : 0;
    dmg = Math.max(0, Math.min(dmg, this.health - floorHp));
    this.health -= dmg; this.dmgWindow += dmg;
    if (!info.tags?.includes('dot')) {
      this.flash = Math.min(1, this.flash + (w ? 0.8 : 0.25));
      if (dmg > this.maxHealth * 0.01) this.anim?.hit(Math.min(1, (dmg / this.maxHealth) * 25));
    }
    if (w) {
      w.hp -= dmg; this.fx.sparks(w.pos, 10, 8 + this.height * 0.4, this.mdef.look.weakColor ?? this.def.color, Math.max(0.06, this.height * 0.008));
      this.fx.puff(w.pos, _d.set(0, 1, 0), w.r * 1.2, 0.6, 0x4a0c08, 0.6);
      this.ctx.events.emitAny('boss:weakpoint', { entity: this, index: w.i, label: w.label, point: w.pos.clone(), broken: w.hp <= 0 });
      this.addStagger((dmg / this.maxHealth) * 4);
      if (w.hp <= 0) this.breakWeak(w);
    } else if (info.tags?.includes('ultimate') || info.tags?.includes('thrown') || info.tags?.includes('heavy') || info.tags?.includes('finisher')) this.addStagger((dmg / this.maxHealth) * 3);
    if (this.health <= 0) this.die(info);
    else if (next && this.health <= next.at * this.maxHealth) this.enterPhase(this.phase + 1);
    return dmg;
  }
  addStagger(x: number) {
    if (this.staggered > 0 || this.staggerLock > 0 || this.state !== 'fight') return;
    this.stagger += x; if (this.stagger >= 1) this.doStagger(3.5);
  }
  /** Control and knockback feed the meter at a limited rate, so rapid ticks can't lock a boss down. */
  private pressure(x: number) {
    const v = Math.min(x, this.ccFeed); if (v <= 0) return;
    this.ccFeed -= v; this.addStagger(v);
  }
  doStagger(t: number) {
    if (this.state !== 'fight' || !this.alive) return;
    this.cancel(); this.stagger = 0; this.staggered = t; this.staggerLock = t + 12; this.air = 0; if (this.anim) this.anim.flying = false;
    this.act('stagger', 0.3, t - 0.8, 0.5); this.sound('boss.hurt');
    this.fx.dust(this.ahead(this.radius), this.radius, 14);
    this.ctx.events.emitAny('boss:staggered', { entity: this, duration: t });
    this.say(`${this.name} is staggered!`, 'info');
  }
  private breakWeak(w: Weak) {
    w.broken = true; this.syncWeak();
    this.fx.sparks(w.pos, 40, 14 + this.height * 0.5, this.mdef.look.weakColor ?? this.def.color, Math.max(0.08, this.height * 0.01));
    for (let i = 0; i < 8; i++) this.fx.puff(w.pos, _d.set(this.rand(-1, 1), this.rand(0, 1), this.rand(-1, 1)).multiplyScalar(w.r * 4), w.r * 1.5, 1.2, 0x3a0806, 0.7, { grav: 6 });
    this.ctx.render.fx.hitStop(0.08); this.sound('impact.flesh', w.pos, 1.5);
    this.say(this.mdef.weak[w.i].disables ? `${w.label} destroyed! ${this.name} is grounded.` : `${w.label} destroyed!`, 'reward');
    if (this.shielded) this.dropShield();
    this.doStagger(4.5);
  }
  private syncWeak() { if (this.rig) this.weakPoints.forEach((w, i) => (this.rig!.u.uWeakAmt.value[i] = w.broken || w.phase > this.phase ? 0 : 1)); }
  dropShield() { if (!this.shielded) return; this.shielded = false; this.say(`${this.name}'s guard is broken!`, 'info'); this.ctx.events.emitAny('boss:shield', { entity: this, up: false }); }

  heal(n: number) { if (this.alive) this.health = Math.min(this.maxHealth, this.health + n); }
  addStatus(s: StatusEffect) {
    if (!this.alive) return;
    let st = { ...s };
    if (HARD_CC.has(s.id)) {
      // bosses shrug off hard control: it feeds the stagger meter, and rarely lands in full
      this.pressure(Math.min(0.2, 0.05 + s.duration * 0.04));
      if (this.ccImmune > 0 || this.state !== 'fight') return;
      this.ccImmune = 12; st = { ...s, duration: Math.min(1.2, s.duration * 0.3) };
      if (s.id !== 'root') { this.cancel(); this.act('stagger', 0.2, st.duration, 0.4); }
    }
    else if (s.id === 'slow' || s.id === 'chill') st.magnitude = Math.min(0.4, s.magnitude > 3 ? s.magnitude / 100 : s.magnitude);
    else if (s.id === 'burn' || s.id === 'irradiated' || s.id === 'poison' || s.id === 'bleed') st.magnitude = Math.min(s.magnitude, this.maxHealth * 0.01);
    else if (s.id === 'vulnerable' || s.id === 'weaken') st.magnitude = Math.min(s.id === 'weaken' ? 0.3 : 0.4, s.magnitude > 3 ? s.magnitude / 100 : s.magnitude);
    const old = this.statuses.get(s.id);
    if (old) { old.duration = Math.max(old.duration, st.duration); old.magnitude = Math.max(old.magnitude, st.magnitude); } else this.statuses.set(s.id, st);
    if (!this.engineTicks) this.ctx.events.emit('status:applied', { target: this, status: st });
  }
  removeStatus(id: StatusId) { this.statuses.delete(id); }
  applyImpulse(v: THREE.Vector3) {
    const m = v.length(); if (m < 1) return;
    this.pressure(Math.min(0.08, m / 600));
    if (this.height < 8) this.velocity.addScaledVector(v, Math.min(0.15, 2000 / this.mass)).clampLength(0, 6);
  }
  setHeld(held: boolean, by?: Entity) {
    // Too massive to carry. A grab attempt strains the boss and is punished.
    if (held && !this.held) {
      this.held = true; this.pressure(0.1);
      if (by && this.state === 'fight' && !this.gen && this.staggered <= 0) { this.target = by; this.gap = 0; }
      this.ctx.events.emitAny('boss:grabResisted', { entity: this, by });
    } else if (!held) this.held = false;
  }

  // ---------- lifecycle ----------
  engage(t: Entity) {
    this.target = t; if (this.engaged) return; this.engaged = true; this.clearFog(true);
    this.ctx.events.emitAny('boss:engaged', { entity: this });
    if (this.state === 'idle') this.state = 'fight';
  }
  /** Push the renderer's marine fog bank off the arena so a kaiju stays visible. */
  private fogSaved: number | null = null; private fogGoal = 0;
  private get fogLayout() { return (this.ctx.render as { fogLayout?: { frontX: number; tongueZ?: number; tongueWidth?: number; tongueReach?: number } }).fogLayout; }
  private clearFog(on: boolean) {
    const F = this.fogLayout; if (!F || typeof F.frontX !== 'number') return;
    if (on) {
      if (this.fogSaved !== null) return;
      const inTongue = F.tongueZ !== undefined && Math.abs(this.position.z - F.tongueZ) < (F.tongueWidth ?? 0) * 1.3 + 500;
      const goal = this.position.x - 1800 - (inTongue ? (F.tongueReach ?? 0) * 0.8 : 0);
      if (goal < F.frontX) { this.fogSaved = F.frontX; this.fogGoal = goal; }
    } else if (this.fogSaved !== null) { F.frontX = this.fogSaved; this.fogSaved = null; }
  }
  private skySaved: Parameters<GameContext['render']['setWeather']>[0] | null = null;
  private setSky(w: Parameters<GameContext['render']['setWeather']>[0]) { this.skySaved ??= { ...(this.ctx.render.weather ?? {}) }; this.ctx.render.setWeather(w, 4); }
  private restoreSky(t: number) { if (this.skySaved) { this.ctx.render.setWeather(this.skySaved, t); this.skySaved = null; } }
  private *intro(): Gen {
    this.act('roar', 0.6, 1.6, 0.6); yield 0.6;
    this.roarFx(1); yield 1.8;
    this.state = this.engaged ? 'fight' : 'idle';
  }
  roarFx(p: number) {
    const m = this.sock('mouth'); this.sound('boss.roar', m, 1.5);
    this.fx.shake(this.position, 0.5 * p, 1.4, 100 + this.height * 6); this.ctx.render.fx.shockwave(m, 0.5 * p, 1, this.height * 1.5);
    this.fx.ringWave(this.onGround(this.position), this.radius, this.radius + this.height * 1.2, 1.0, 'dust');
    try { this.ctx.city?.alarm(this.position, 150 + this.height * 8); } catch { /* optional */ }
  }
  enterPhase(i: number) {
    const ph = this.def.phases[i]; this.phase = i; this.phaseName = ph.name; this.state = 'transition'; this.staggered = 0; this.stagger = 0;
    if (this.anim) this.anim.flying = false;
    this.exec(this.transition(ph), 'transition');
  }
  private *transition(ph: PhaseDef): Gen {
    this.air = 0; this.say(ph.text); this.ctx.events.emitAny('boss:phase', { entity: this, phase: this.phase, count: this.phaseCount, name: ph.name });
    if (ph.resist) Object.assign(this.resist, ph.resist);
    this.speedMul = ph.speed ?? 1 + this.phase * 0.15;
    if (ph.weather) this.setSky(ph.weather);
    this.act('roar', 0.7, 1.8, 0.6); yield 0.7;
    this.roarFx(1.5); this.syncWeak();
    this.blast(this.onGround(this.position), this.radius + this.height * 0.8, 8, 'force', { knock: 30, lift: 10, wreck: 1.2, h: this.height });
    this.fx.impact(this.onGround(this.position), this.radius * 1.3, this.def.el, 1.3);
    if (ph.adds) this.summon(ph.adds);
    if (ph.shield) { this.shielded = true; this.shieldT = 25; this.ctx.events.emitAny('boss:shield', { entity: this, up: true }); }
    ph.onEnter?.(this);
    yield 2;
    this.state = 'fight';
  }
  private die(info: DamageInfo) {
    this.cancel(); this.alive = false; this.health = 0; this.state = 'dead'; this.statuses.clear(); this.shielded = false;
    if (this.anim) { this.anim.flying = false; this.anim.speed = 0; }
    this.act('dead', 0.8, 99, 1); this.sound('boss.death', this.position, 1.5);
    this.ctx.render.fx.slowMo(0.3, 1.2); this.ctx.render.fx.flash(0xffffff, 0.25, 0.5);
    this.say(`${this.name} has fallen`, 'reward');
    for (const a of this.adds) if (a.alive) this.ctx.combat.damage(a, { amount: a.maxHealth * 10 + 1, type: 'force', source: info.source ?? this.lastHitBy, tags: ['bossDeath'] });
    this.restoreSky(6);
    this.ctx.events.emitAny('boss:defeated', { entity: this, kind: this.kind, level: this.level, xp: this.xp, position: this.position.clone() });
  }
  remove() {
    if (this.removed) return; this.cancel(); this.removed = true; this.alive = false; this.clearFog(false);
    this.restoreSky(4);
    for (const f of this.footShadows) { f.removeFromParent(); (f.material as THREE.Material).dispose(); }
    try { if (this.adds.some((a) => a.alive)) this.ctx.monsters?.despawn(this.group); } catch { /* optional */ }
    this.rig?.dispose(); this.object.removeFromParent(); this.shadow.removeFromParent(); (this.shadow.material as THREE.Material).dispose();
    this.ctx.entities.remove(this);
  }

  private footstep(side: number) {
    if (this.height < 8 || this.air > 1) return;
    const p = this.ahead(this.radius * 0.3, side * this.radius * 0.5);
    this.fx.dust(p, this.radius * 0.5, 5); this.fx.shake(p, Math.min(0.5, this.height / 120), 0.3, this.height * 5); this.sound('step.giant', p, 0.7);
  }

  // ---------- per frame ----------
  update(dt: number) {
    if (this.removed) return;
    if (this.fogSaved !== null) { const F = this.fogLayout!; F.frontX += (this.fogGoal - F.frontX) * Math.min(1, dt * 1.5); }
    if (this.state === 'dead') return this.updateDead(dt);
    if (!this.rig) { this.deadT += dt; if (this.deadT < 8) return; } // wait briefly for the model
    if (this.state === 'intro' && !this.gen && !this.state2.introDone && (this.engaged || (this.ctx.player && this.distTo(this.ctx.player.position) < (this.def.aggro ?? 120 + this.height * 6)))) { this.state2.introDone = true; this.deadT = 0; this.exec(this.intro(), 'intro'); }
    this.tickStatus(dt);
    if (!this.alive) return;
    this.ccImmune -= dt; this.staggerLock -= dt; this.ccFeed = Math.min(0.25, this.ccFeed + dt * 0.035); this.stagger = Math.max(0, this.stagger - dt * 0.02); this.dmgWindow *= Math.exp(-dt / 1.5);
    for (const [k, v] of this.cds) this.cds.set(k, v - dt * this.speedMul);

    const pl = this.ctx.player; const aggro = this.def.aggro ?? 120 + this.height * 6;
    if (!this.engaged && pl?.alive && this.distTo(pl.position) < aggro) this.engage(pl);
    if (this.engaged && (!this.target || !this.target.alive || (this.target as any).statuses?.has('stealth'))) {
      const alt = this.hostiles(this.position, aggro * 1.5).find((e) => e.alive && !e.statuses.has('stealth'));
      this.target = alt ?? null;
      if (!alt && this.state === 'fight') { this.farT += dt; if (this.farT > 12) this.reset(); }
    } else if (this.target && this.distTo(this.target.position) > aggro * 3) { this.farT += dt; if (this.farT > 10) this.reset(); } else this.farT = 0;

    if (this.shielded) { this.shieldT -= dt; if (this.shieldT <= 0 || (this.shieldT < 22 && !this.adds.some((a) => a.alive))) this.dropShield(); }

    const stunned = [...HARD_CC].some((s) => s !== 'root' && this.statuses.has(s));
    let moving = 0;
    const bx = this.position.x, bz = this.position.z;
    if (this.staggered > 0) { this.staggered -= dt; if (this.staggered <= 0) { this.staggered = 0; this.gap = 0.5; } }
    else if (!stunned) {
      if (this.gen) this.stepGen(dt);
      else if (this.state === 'fight' && this.target) moving = this.think(dt);
      else if (this.state === 'transition') this.state = 'fight';
      else if (this.state === 'intro' && this.state2.introDone) this.state = this.engaged ? 'fight' : 'idle';
    }
    if (!this.alive) return;
    // knockback drift
    if (!this.moveLock) {
      if (!moving) { this.position.x += this.velocity.x * dt; this.position.z += this.velocity.z * dt; this.velocity.multiplyScalar(Math.exp(-5 * dt)); }
      const g = this.stand(this.position.x, this.position.z) + this.air;
      this.position.y += (g - this.position.y) * (1 - Math.exp(-(this.air > 0 ? 2 : 8) * dt));
    }
    const sp = Math.hypot(this.position.x - bx, this.position.z - bz) / Math.max(dt, 1e-4);
    if (this.anim) {
      this.anim.speed = this.air > 2 ? 0 : sp / this.def.speed; this.anim.rage = this.phase / Math.max(1, this.phaseCount - 1);
      if (this.target) { this.anim.lookYaw = angDiff(this.yawTo(this.target.position), this.yaw); this.anim.lookPitch = Math.atan2(this.target.position.y - (this.position.y + this.height * 0.7), Math.max(5, this.distTo(this.target.position))); }
    }
    this.collide(dt, sp);
    this.def.ambient?.(this, dt);
    this.animate(dt);
  }
  private reset() {
    this.cancel(); this.clearFog(false); this.engaged = false; this.target = null; this.state = 'idle'; this.farT = 0; this.air = 0; this.phase = 0; this.phaseName = this.def.phases[0].name;
    this.health = this.maxHealth; this.resist = { ...this.def.resist }; this.speedMul = 1; this.shielded = false;
    for (const w of this.weakPoints) { w.hp = w.max; w.broken = false; } this.syncWeak();
    if (this.anim) this.anim.flying = false;
    try { this.ctx.monsters?.despawn(this.group); } catch { /* optional */ } this.adds = [];
    this.restoreSky(5);
    this.ctx.events.emitAny('boss:reset', { entity: this });
  }
  private think(dt: number): number {
    const t = this.target!; const d = this.surfDist; const air = this.airborne;
    this.gap -= dt; this.kiteT = d > this.height * 1.5 + 25 ? this.kiteT + dt : Math.max(0, this.kiteT - dt); this.airT = air ? this.airT + dt : 0;
    const off = this.face(t.position, dt);
    if (this.gap <= 0 && off < 0.9 && !this.hold) {
      const a = this.choose(d, air);
      if (a) { this.use(a); return 0; }
    }
    if (this.statuses.has('root') || this.hold) return 0;
    const want = this.radius * 0.3 + 2 + this.height * (this.mdef.plan === 'theropod' ? 0.6 : 0.15);
    let slow = 1; for (const s of ['slow', 'chill']) slow -= this.statuses.get(s)?.magnitude ?? 0;
    const haste = 1 + (this.statuses.get('haste')?.magnitude ?? 0);
    let sp = this.def.speed * this.speedMul * Math.max(0.4, slow) * haste;
    if (this.kiteT > 3) sp *= 1.6; // run down kiters
    this.strafeT -= dt; if (this.strafeT <= 0) { this.strafeT = this.rand(2, 4); this.strafe = this.rand() < 0.5 ? -1 : 1; }
    const f = this.fwd(_d);
    if (d > want) { const k = off > 1.2 ? 0.3 : 1; this.position.addScaledVector(f, sp * k * dt); this.velocity.copy(f).multiplyScalar(sp * k); return 1; }
    if (this.height < 15 && this.gap > 0.3) { this.position.x += -f.z * this.strafe * sp * 0.35 * dt; this.position.z += f.x * this.strafe * sp * 0.35 * dt; }
    this.velocity.set(0, 0, 0); return 0;
  }
  use(a: Attack) {
    this.cds.set(a.id, a.cd); this.lastAttack = a.id; this.velocity.set(0, 0, 0);
    this.ctx.events.emitAny('boss:attack', { entity: this, id: a.id, name: a.name, role: a.role ?? 'melee' });
    if (a.role === 'ultimate') this.say(`${this.name}: ${a.name}!`, 'warning');
    this.exec(a.run(this), a.id);
  }
  private choose(d: number, air: boolean): Attack | null {
    let tot = 0; const opts: [Attack, number][] = [];
    const tspeed = this.target ? Math.hypot(this.target.velocity.x, this.target.velocity.z) : 0;
    for (const a of this.def.attacks) {
      if ((a.phase ?? 0) > this.phase || (this.cds.get(a.id) ?? 0) > 0 || d < (a.min ?? 0) || d > a.max) continue;
      if (this.weakPoints.some((k) => k.broken && this.mdef.weak[k.i].disables?.includes(a.id))) continue;
      let w = a.weight ?? 1;
      if (air) { if (a.role === 'antiAir') w *= 8; else if (a.role === 'melee' || a.role === 'gap' || !a.role) { if (this.targetAlt > this.height * 0.8) continue; w *= 0.3; } }
      else if (a.role === 'antiAir') w *= 0.12;
      if (a.role === 'gap' && this.kiteT > 2) w *= 4;
      if (a.role === 'aoe' && (tspeed > 25 || this.dmgWindow > this.maxHealth * 0.04)) w *= 3; // punish speedsters and burst
      if (a.role === 'summon' && this.adds.filter((e) => e.alive).length > 3) continue;
      if (a.role === 'ultimate') w *= 3;
      if (a.id === this.lastAttack) w *= 0.3;
      opts.push([a, w]); tot += w;
    }
    let r = this.rand() * tot; for (const [a, w] of opts) { r -= w; if (r <= 0) return a; }
    return opts[0]?.[0] ?? null;
  }
  private collide(dt: number, sp: number) {
    // keep the player out of the body
    const pl = this.ctx.player;
    if (pl?.alive && !this.noCollide) {
      const dx = pl.position.x - this.position.x, dz = pl.position.z - this.position.z, d = Math.hypot(dx, dz), r = this.radius * 0.8 + pl.radius;
      if (d < r && d > 1e-3 && pl.position.y < this.position.y + this.height * 0.8 && pl.position.y > this.position.y - 2) { pl.position.x = this.position.x + (dx / d) * r; pl.position.z = this.position.z + (dz / d) * r; }
    }
    this.trampleT -= dt;
    if (sp > 0.5 && this.trampleT <= 0 && this.air < this.height * 0.3) {
      this.trampleT = 0.35;
      const p = this.ahead(this.radius * 0.9); p.y += Math.min(this.height * 0.3, 20);
      if (this.def.trample) { this.wreck(p, this.radius * 1.1, 0.9, 'physical', this.fwd()); this.ctx.destruction.debris(p, 'concrete', 6, 12, this.fwd()); }
      else {
        const n = _w.set(0, 0, 0); const probe = this.position.clone();
        if (this.ctx.world.collide(probe, Math.min(this.radius, 3), Math.min(this.height, 8), n)) { this.wreck(p, this.radius + 2, 0.8); if (!this.moveLock) this.position.lerp(probe, 0.5); }
      }
    }
  }
  private get engineTicks() { return (this.ctx.combat as { manageStatuses?: boolean }).manageStatuses === true; }
  private tickStatus(dt: number) {
    if (this.engineTicks) return;
    this.dotT += dt; const tick = this.dotT >= 0.5; if (tick) this.dotT = 0;
    for (const [id, s] of this.statuses) {
      s.duration -= dt;
      if (tick) {
        const type: DamageType | null = id === 'burn' ? 'fire' : id === 'irradiated' ? 'radiation' : id === 'poison' || id === 'bleed' ? 'physical' : null;
        if (type) this.ctx.combat.damage(this, { amount: s.magnitude * 0.5, type, source: s.source, powerId: s.powerId, tags: ['dot'] });
        else if (id === 'regen') this.heal(s.magnitude * 0.5);
        if (!this.alive) return;
      }
      if (s.duration <= 0) this.statuses.delete(id);
    }
  }
  private sync() {
    this.object.position.copy(this.position); this.object.rotation.y = this.yaw;
    // lean long bodies into the slope
    const tilt = this.mdef.tilt ?? 0;
    if (tilt && this.alive) {
      const f = this.fwd(_d), L = this.radius * 1.3, W = this.radius, x = this.position.x, z = this.position.z, grounded = this.position.y - this.stand(x, z) < 2 ? tilt : 0;
      const pitch = Math.atan2(this.stand(x + f.x * L, z + f.z * L) - this.stand(x - f.x * L, z - f.z * L), 2 * L) * grounded;
      const roll = Math.atan2(this.stand(x - f.z * W, z + f.x * W) - this.stand(x + f.z * W, z - f.x * W), 2 * W) * grounded;
      this.object.rotation.x += (THREE.MathUtils.clamp(pitch, -0.4, 0.4) - this.object.rotation.x) * 0.1; this.object.rotation.z += (THREE.MathUtils.clamp(roll, -0.3, 0.3) - this.object.rotation.z) * 0.1;
    }
    this.object.updateMatrixWorld(true);
    if (this.rig) for (const w of this.weakPoints) this.rig.world('weak' + w.i, w.pos);
    const g = this.floor(this.position.x, this.position.z); this.shadow.position.set(this.position.x, g + 0.08 + this.radius * 0.02, this.position.z); this.fx.conform(this.shadow, this.position, this.radius);
    const wet = this.fx.wet(this.position.x, this.position.z); this.shadow.visible = !wet; for (const f of this.footShadows) f.visible = !wet;
    (this.shadow.material as THREE.ShaderMaterial).uniforms.alpha.value = 0.4 * Math.max(0, 1 - (this.position.y - g) / (this.height * 1.5));
    this.rig?.feet.forEach((f, i) => {
      const m = this.footShadows[i]; f.o.getWorldPosition(_v); const fy = this.floor(_v.x, _v.z);
      m.position.set(_v.x, fy + 0.04 + this.height * 0.003, _v.z); (m.material as THREE.ShaderMaterial).uniforms.alpha.value = this.alive ? 0.85 * Math.max(0, 1 - (_v.y - fy) / (this.height * 0.12)) : 0;
    });
  }
  private animate(dt: number) {
    if (this.rig && this.anim) {
      const u = this.rig.u; this.flash *= Math.exp(-10 * dt);
      u.uFlash.value.setRGB(1, 0.85, 0.75).multiplyScalar(this.flash * 0.5);
      const night = this.ctx.render.uniforms?.night?.value ?? 0; (u.uFill.value as THREE.Color).setRGB(0.55, 0.6, 0.7).multiplyScalar(1 - night * 0.6);
      u.uRage.value = this.phase / Math.max(1, this.phaseCount - 1); u.uWound.value = (1 - this.health / this.maxHealth) * 0.8;
      u.uAura.value += ((this.shielded ? 0.8 : this.state2.aura ?? 0) - u.uAura.value) * Math.min(1, dt * 5);
      const st = u.uStatus.value as THREE.Vector3; const S = this.statuses;
      st.set(S.has('burn') ? 1 : 0, S.has('freeze') ? 1 : S.has('chill') ? 0.5 : 0, S.has('shock') ? 1 : 0);
      for (const w of this.weakPoints) if (!w.broken && w.phase <= this.phase) u.uWeakAmt.value[w.i] = this.staggered > 0 ? 1.8 : 1;
      // fade when the camera is inside the body
      const c = this.ctx.camera.position; const inside = this.distTo(c) < this.radius * 0.9 && c.y < this.position.y + this.height && c.y > this.position.y;
      u.uOpacity.value += ((inside ? 0.35 : this.state2.opacity ?? 1) - u.uOpacity.value) * Math.min(1, dt * 8);
      this.anim.update(dt);
    }
    this.sync();
  }
  private updateDead(dt: number) {
    const t0 = this.deadT; this.deadT += dt; const g = this.stand(this.position.x, this.position.z);
    this.position.y = Math.max(g, this.position.y - 30 * dt - (this.position.y - g) * dt);
    const fall = 1.6 + this.height / 50;
    if (t0 < fall && this.deadT >= fall) { const c = this.onGround(this.position); this.fx.impact(c, this.radius * 1.6, 'dust', 1.4); this.wreck(c, this.radius * 1.5, 1); this.sound('impact.huge', c, 1.5); }
    if (this.def.el === 'gamma' || this.def.el === 'fire') if (this.deadT < 3 && Math.random() < dt * 4) this.fx.explode(this.sock('core').add(_d.set(this.rand(-1, 1), this.rand(-1, 1), this.rand(-1, 1)).multiplyScalar(this.radius)), this.radius * 0.5, this.def.el === 'gamma' ? this.def.color : undefined, true);
    this.animate(dt);
    const end = 7 + this.height / 20;
    if (this.deadT > end && this.rig) { this.rig.u.uDissolve.value = (this.deadT - end) / 2.5; this.rig.body.traverse((o) => { if (o.userData.growth) o.visible = this.deadT - end < 1; }); }
    if (this.deadT > end + 2.5) this.remove();
  }
}
