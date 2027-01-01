import * as THREE from 'three';
import { powerScale, type Entity, type GameContext, type PowerId, type Vec3 } from '@/contracts';
import { monsterHealth } from '@/core/balance';
import { CIVILIANS, makeMats, model } from './assets';
import { catalogFor, chooseFamily, costOf, publishesCost, unitCost, type Family, type FamilyId } from './families';
import { Fx, glowSprite, shared } from './fx';
import { NestView } from './nests';
import type { Mark, Overlay } from './overlay';
import { Dressing, Npc, Target } from './world';
import { V, rand, pick, clamp, dist2, groundAt, openPoint, ringPoint, isOpen, safe, sfx, yawTo } from './util';

export type ActKind = 'clear' | 'defend' | 'rampage' | 'nests' | 'holdout' | 'hunt' | 'race' | 'rescue' | 'recover' | 'purge';
export const ACT_KINDS: ActKind[] = ['clear', 'defend', 'rampage', 'nests', 'holdout', 'hunt', 'race', 'rescue', 'recover', 'purge'];

export interface Env {
  ctx: GameContext; fx: Fx; ui: Overlay;
  marks: Mark[];
  /** Offer an interaction this frame; the nearest one wins. Returns true when triggered. */
  interact(at: Vec3, range: number, text: string, sub?: string, hold?: number): boolean;
  meter(label: string, frac: number, right?: string, color?: string): void;
  notify(text: string, kind?: 'info' | 'warning' | 'reward' | 'boss'): void;
  city(delta: number): void;
}

export interface ActSpec { kind: ActKind; at: Vec3; level: number; family?: FamilyId; scale?: number; limit?: number; count?: number; text?: string; gentle?: boolean }

let uid = 0;
const cap = (s: string) => s[0].toUpperCase() + s.slice(1);

export abstract class Activity {
  id = `act${++uid}`;
  ctx: GameContext; fx: Fx; at: THREE.Vector3; level: number; family: Family; kinds?: string[];
  mobs: Entity[] = []; killed = 0; t = 0;
  state: 'run' | 'won' | 'lost' = 'run'; reason = '';
  desc = ''; progress?: number; total?: number; timeLeft?: number;
  /** Where guidance points. */
  focus: THREE.Vector3;
  /** Reward multiplier earned by performance. */
  bonus = 1;
  set: Dressing; npcs: Npc[] = []; targets: Target[] = [];
  leash = 260; away = 0; scale: number;
  abstract start(): void;
  abstract tick(dt: number): void;

  constructor(public env: Env, public spec: ActSpec) {
    this.ctx = env.ctx; this.fx = env.fx; this.at = spec.at.clone(); this.focus = this.at.clone(); this.level = Math.round(clamp(spec.level, 1, 60));
    this.scale = spec.scale ?? 1;
    const coastal = [0, 1, 2, 3, 4, 5].some((i) => this.ctx.world.isWater(this.at.x + Math.cos(i) * 150, this.at.z + Math.sin(i) * 150));
    ({ family: this.family, kinds: this.kinds } = chooseFamily(this.ctx, this.level, spec.family, coastal));
    this.cost = unitCost(this.ctx, this.level, this.kinds);
    this.costed = publishesCost(this.ctx);
    this.set = new Dressing(this.ctx, this.fx);
    if (spec.limit) this.timeLeft = spec.limit;
  }
  get player() { return this.ctx.player; }
  get tier() { return Math.ceil(this.level / 10); }
  cost = 1; costed = false;
  /** Spawn budget, in basic monsters, for an encounter authored as `base` early-game creatures. */
  budget(base: number) {
    // Tougher monsters: the opening gets a few more, other early encounters a few fewer.
    const early = this.spec.gentle ? (this.level <= 1 ? 0.85 : 0.6) : this.level < 30 ? 0.8 : 0.9;
    return base * this.scale * (1 + this.level / 60) * early;
  }
  /** Head count for `base` basic monsters; heavier late-game creatures come in smaller numbers. */
  n(base: number) { return this.costed ? this.budget(base) / this.cost : Math.max(1, Math.round(this.budget(base) / this.cost)); }
  /** Pressure exerted by `k` nearby monsters, relative to an early-game encounter. */
  weight(k: number) { return (k * this.cost) / (1 + this.level / 60); }
  private carry = 0;

  // ---- spawning
  group(p: Vec3, count: number, target?: Vec3): Entity[] {
    let budget = Math.max(1, count * this.cost);
    if (this.costed && target) this.raid(p, target);
    if (this.costed) {
      // Small groups can't always afford one heavy creature, so unspent and overspent budget carries over.
      budget = count * this.cost + this.carry;
      if (budget < this.cost * 0.6 && this.mobs.length) { this.carry = clamp(budget, -this.cost, this.cost); return []; }
      budget = Math.max(0.5, budget);
      if (!this.kinds) budget /= 1 + Math.max(0, this.level - 8) * 0.035; // the spawner inflates unthemed budgets itself
    }
    const list = safe(() => this.ctx.monsters.spawnGroup(p.clone(), this.level, budget, { group: this.id, alert: true, kinds: this.kinds }), [] as Entity[]);
    let out = (list ?? []).filter(Boolean);
    if (!out.length && this.kinds) out = (safe(() => this.ctx.monsters.spawnGroup(p.clone(), this.level, budget, { group: this.id, alert: true }), []) ?? []).filter(Boolean);
    if (this.costed) {
      const spent = out.reduce((t, e) => { const m = this.ctx.monsters.catalog.find((c) => c.kind === e.kind); return t + (m ? costOf(this.ctx, m) : this.cost); }, 0);
      this.carry = clamp(count * this.cost + this.carry - spent, -this.cost, this.cost);
    }
    out.forEach((e, i) => { this.mobs.push(e); if (target) { this.lure.set(e, target); if (i % 3 === 0 && !this.costed) this.raiders.add(e); } });
    return out;
  }
  /** One creature per group marches on the objective under its own AI. Its own group id keeps the others' alarm from spreading to it. */
  private raid(p: Vec3, target: Vec3) {
    const cat = (this.ctx.monsters.catalog ?? []).filter((m) => !m.tags?.includes('flying'));
    const pool = this.kinds ? cat.filter((m) => this.kinds!.includes(m.kind)) : catalogFor(this.ctx, this.level).filter((m) => cat.includes(m));
    if (!pool.length) return;
    const m = pick(pool), c = costOf(this.ctx, m);
    if (c > this.budget(4) && this.mobs.length && Math.random() < 0.5) return;
    const e = safe(() => this.ctx.monsters.spawn(m.kind, p.clone().add(V(2, 0, 2)), { level: this.level, group: this.id + 'r', alert: false, target: target.clone() }), null as Entity | null);
    if (!e) return;
    this.carry -= c;
    this.mobs.push(e); this.lure.set(e, target); this.walkers.set(e, 0);
  }
  private walkers = new Map<Entity, number>();
  elite(p: Vec3, target?: Vec3, hpMul = 1): Entity | null {
    const cat = this.ctx.monsters.catalog ?? [];
    // champions are the heaviest ground creature available
    const pool = (this.kinds ? cat.filter((m) => this.kinds!.includes(m.kind)) : catalogFor(this.ctx, this.level, 2)).slice();
    const ground = pool.filter((m) => !m.tags?.includes('flying'));
    const ranked = (ground.length ? ground : pool).sort((a, b) => (b.tier - a.tier) || ((b.xp || 0) - (a.xp || 0)));
    const kind = ranked.length ? pick(ranked.slice(0, 2)).kind : undefined;
    let e: Entity | null = kind ? safe(() => this.ctx.monsters.spawn(kind, p.clone(), { level: this.level, elite: true, group: this.id, alert: true, target: target?.clone() }), null) : null;
    if (!e) e = this.group(p, 3, target)[0] ?? null; else { this.mobs.push(e); if (target) this.lure.set(e, target); }
    if (e) {
      const ps = powerScale(this.level) * monsterHealth(this.level), floor = 160 * Math.sqrt(this.cost) * ps * hpMul;
      // Elites of already-huge creatures are tough enough; taper the extra health so fights stay inside their timers.
      const want = Math.max(floor, Math.min(e.maxHealth * hpMul, Math.max(e.maxHealth, 300 * (1 + this.level / 40) * hpMul * ps)));
      e.maxHealth = e.health = want;
    }
    return e;
  }
  /** Monsters we steer toward an objective while the player keeps away. */
  lure = new Map<Entity, Vec3>();
  /** Raiders ignore the hero and go for the objective until the hero engages them up close. */
  raiders = new Set<Entity>();
  onHurt(e: Entity) { this.raiders.delete(e); }
  private steer(dt: number) {
    for (const [e, to] of this.lure) {
      if (!e.alive || e.team !== 'monster') { this.lure.delete(e); this.raiders.delete(e); this.walkers.delete(e); continue; }
      const walked = this.walkers.get(e);
      if (walked !== undefined) {
        // give the native approach time to work before falling back to nudging
        if (walked < 6) { this.walkers.set(e, walked + dt); continue; }
        this.walkers.delete(e);
      }
      if (e.statuses.has('held') || e.statuses.has('stun') || e.statuses.has('freeze') || e.statuses.has('root') || e.statuses.has('lift')) continue;
      const dp = dist2(e.position, this.player.position), d = dist2(e.position, to);
      if (this.raiders.has(e) && dp < 7) this.raiders.delete(e);
      const raid = this.raiders.has(e);
      if ((!raid && dp < 14) || d < 2.5 + e.radius) continue;
      if (raid) {
        const k = Math.min(d, (5 + this.tier * 0.4) * dt) / d, q = V(e.position.x + (to.x - e.position.x) * k, e.position.y + 0.5, e.position.z + (to.z - e.position.z) * k);
        if (!e.tags.has('flying') && safe(() => this.ctx.world.collide(q, Math.min(e.radius, 1.2), 1.5), false)) { this.raiders.delete(e); continue; }
        e.position.x = q.x; e.position.z = q.z;
        if (!e.tags.has('flying')) e.position.y = groundAt(this.ctx, q.x, q.z);
        continue;
      }
      // Only nudge monsters whose own AI is idling; never fight an active chase.
      const last = this.seen.get(e) ?? { x: e.position.x, z: e.position.z, idle: 0 };
      const moved = Math.hypot(e.position.x - last.x, e.position.z - last.z) / Math.max(dt, 1e-3);
      last.idle = moved < 1 ? last.idle + dt : Math.max(0, last.idle - dt * 2);
      last.x = e.position.x; last.z = e.position.z; this.seen.set(e, last);
      if (last.idle < 0.6) continue;
      const k = Math.min(d, (4.5 + this.tier * 0.4) * dt) / d;
      const nx = e.position.x + (to.x - e.position.x) * k, nz = e.position.z + (to.z - e.position.z) * k;
      const q = V(nx, e.position.y + 0.5, nz);
      if (!e.tags.has('flying') && safe(() => this.ctx.world.collide(q, Math.min(e.radius, 1.5), 1.5), false)) continue;
      e.position.x = nx; e.position.z = nz; last.x = nx; last.z = nz;
      if (!e.tags.has('flying')) e.position.y = groundAt(this.ctx, nx, nz);
      e.object.rotation.y = yawTo(to.x - nx, to.z - nz);
    }
  }
  private seen = new Map<Entity, { x: number; z: number; idle: number }>();
  near(p: Vec3, r: number) { let n = 0; for (const e of this.mobs) if (e.alive && dist2(e.position, p) < r + e.radius) n++; return n; }
  nearestMob(p: Vec3 = this.player.position) { let b: Entity | null = null, bd = 1e9; for (const e of this.mobs) { const d = dist2(e.position, p); if (e.alive && d < bd) { bd = d; b = e; } } return b; }
  markMobs(max = 6) { if (this.mobs.length <= max) for (const e of this.mobs) this.env.marks.push({ pos: V(e.position.x, e.position.y + e.height + 1.6, e.position.z), color: '#ff7a66', hideNear: 18 }); }
  around(d: number, a?: number) { return ringPoint(this.ctx, this.at, d, a); }
  npc(key: string, at: Vec3, anim?: string) { const n = new Npc(this.ctx, key, at, anim); this.npcs.push(n); return n; }
  target(o: ConstructorParameters<typeof Target>[1]) { const t = new Target(this.ctx, o); this.targets.push(t); return t; }

  win() { if (this.state === 'run') this.state = 'won'; }
  lose(r: string) { if (this.state === 'run') { this.state = 'lost'; this.reason = r; } }

  onKill(e: Entity) { const i = this.mobs.indexOf(e); if (i >= 0) { this.mobs.splice(i, 1); this.killed++; } }

  update(dt: number) {
    if (this.state !== 'run') return;
    this.t += dt;
    // converted, despawned or silently removed monsters count as dealt with
    for (let i = this.mobs.length - 1; i >= 0; i--) { const e = this.mobs[i]; if (!e.alive || e.team !== 'monster') { this.mobs.splice(i, 1); this.killed++; } }
    this.steer(dt);
    if (this.timeLeft !== undefined && (this.timeLeft -= dt) <= 0) { this.timeLeft = 0; this.timeout(); }
    if (dist2(this.player.position, this.focus) > this.leash) { this.away += dt; if (this.away > 12) this.lose('You left the area.'); else if (this.away > 2) this.env.meter('Return to the mission area', 1 - this.away / 12, `${Math.ceil(12 - this.away)}s`, '#ff6a50'); }
    else this.away = 0;
    if (this.state === 'run') this.tick(dt);
    this.set.update(dt);
    for (const n of this.npcs) n.update(dt);
  }
  timeout() { this.lose('Out of time.'); }
  /** Called once on success before cleanup. */
  celebrate() { for (const n of this.npcs) if (!n.down && !n.gone) { n.stop('cheer'); n.leave(this.at, rand(1.5, 3)); } }
  dispose(linger?: (n: Npc) => void) {
    safe(() => this.ctx.monsters.despawn(this.id), undefined);
    if (this.costed) safe(() => this.ctx.monsters.despawn(this.id + 'r'), undefined);
    for (const t of this.targets) t.remove();
    for (const n of this.npcs) { if (linger && n.leaving > 0 && !n.gone) linger(n); else n.dispose(); }
    this.set.dispose(); this.mobs = []; this.lure.clear();
  }
}

// ------------------------------------------------------------------ clear a pack
class Clear extends Activity {
  wave = 0; waves = 1; wait = 0;
  start() {
    this.waves = this.spec.count ?? (this.level > 5 ? 2 : 1);
    this.spawnWave(); this.total = this.mobs.length; this.progress = 0;
    this.desc = this.spec.text ?? `Drive off the ${this.family.brood}`;
    this.set.smoke(this.around(8), 0x4a4540, 2, 1.2);
  }
  spawnWave() {
    this.wave++;
    const a = rand(0, 6.28);
    this.group(this.around(this.wave > 1 ? 22 : 6, a), this.n(3));
    this.group(this.around(this.wave > 1 ? 22 : 12, a + 2.5), this.n(2));
    if (this.wave === this.waves && this.level >= 6) this.elite(this.around(15, a + 1));
  }
  tick(dt: number) {
    this.progress = this.killed; this.total = this.killed + this.mobs.length;
    const m = this.nearestMob(); if (m) this.focus.copy(m.position);
    this.markMobs();
    if (this.mobs.length) return;
    if (this.wave >= this.waves) return this.win();
    if ((this.wait += dt) > 1.5) { this.wait = 0; this.spawnWave(); this.env.notify('More of them incoming!', 'warning'); }
  }
}

// ------------------------------------------------------------------ defend civilians until evacuation
class Defend extends Activity {
  civs: Npc[] = []; evac = 0; need = 50; waveT = 0; lost = 0; champ = false;
  start() {
    this.need = this.spec.gentle ? 35 : 45 + this.tier * 3;
    const n = this.spec.count ?? 5;
    for (let i = 0; i < n; i++) this.civs.push(this.npc(pick(CIVILIANS), this.around(rand(2, 4.5), i * 1.3), pick(['crouch', 'crouch', 'nervous', 'panic'])));
    this.npc('firefighter', this.around(4.5, 0.4), 'wave');
    for (let i = 0; i < 6; i++) { const a = i * 1.047 + 0.3, p = V(this.at.x + Math.cos(a) * 7, 0, this.at.z + Math.sin(a) * 7); if (isOpen(this.ctx, p, 0.8)) { p.y = groundAt(this.ctx, p.x, p.z); this.set.prop('barrier2', p, 1, -a + Math.PI / 2); } }
    this.set.flare(this.around(5.5, 2)); this.set.flare(this.around(5.5, 5));
    this.set.prop('crate', this.around(5, 3.4));
    this.desc = this.spec.text ?? 'Protect the civilians until evacuation arrives';
    this.total = n; this.progress = n;
  }
  tick(dt: number) {
    const alive = this.civs.filter((c) => !c.down);
    this.progress = alive.length;
    if (alive.length < Math.ceil(this.civs.length / 2)) return this.lose('Too many civilians were lost.');
    const pressure = this.weight(this.near(this.at, 12));
    this.evac += dt * (pressure > 2 ? 0.5 : 1);
    this.env.meter(pressure > 2 ? 'Evacuation stalled · clear the zone' : 'Evacuation arriving', this.evac / this.need, `${Math.round((this.evac / this.need) * 100)}%`, pressure > 2 ? '#ff8a50' : '#7fc8e8');
    if (this.evac >= this.need) { this.bonus = 0.7 + 0.5 * (alive.length / this.civs.length); return this.win(); }
    if ((this.waveT -= dt) <= 0 || (this.mobs.length < Math.max(1, Math.min(2, Math.round(this.n(2)))) && this.waveT < 9)) {
      this.waveT = 13;
      if (this.mobs.length * this.cost < this.budget(8)) {
        const a = rand(0, 6.28);
        this.group(this.around(40, a), this.n(3), pick(alive).pos);
        if (this.evac > this.need * 0.5 && !this.spec.gentle && !this.champ) { this.champ = true; this.elite(this.around(36, a + 3), this.at); }
        else this.group(this.around(40, a + 3), this.n(2), pick(alive).pos);
      }
    }
    for (const c of alive) {
      const k = this.near(c.pos, 3.5);
      if (k) {
        c.health -= dt * 0.035 * Math.min(1 + Math.max(0, this.weight(k) - 1) * 0.4, 2) * (this.spec.gentle ? 0.6 : 1);
        c.p.play('panic', 0.2);
        this.env.marks.push({ pos: V(c.pos.x, c.pos.y + 2.4, c.pos.z), label: 'Under attack', color: '#ff6a50' });
        if (c.hurtT <= 0) { c.hurtT = rand(4, 8); sfx(this.ctx, 'civilian.scream', { at: c.pos, volume: 0.6 }); }
        if (c.health <= 0) { c.down = true; c.p.play('crouch'); c.p.object.rotation.x = -1.4; c.pos.y += 0.2; this.lost++; this.env.city(-0.01); this.env.notify('A civilian is down!', 'warning'); }
      } else { c.p.play('crouch', 0.5); c.health = Math.min(1, c.health + dt * 0.02); }
    }
  }
}

// ------------------------------------------------------------------ stop a rampaging brute
class Rampage extends Activity {
  brute: Entity | null = null; path: THREE.Vector3[] = []; leg = 0; smashT = 3; wreck = 0; adds = 0; fires = 0;
  start() {
    let a = rand(0, 6.28), p = this.at.clone();
    for (let i = 0; i < 8; i++) { a += rand(-0.7, 0.7); p = ringPoint(this.ctx, p, 45, a, 2); this.path.push(p); }
    this.brute = this.elite(this.at, this.path[0], 1.6 + this.scale * 0.4);
    if (!this.brute) return this.win();
    this.group(this.around(8), this.n(2));
    this.timeLeft ??= 150 + this.level * 1.5;
    this.desc = this.spec.text ?? `Stop the rampaging ${this.brute.name}`;
    this.leash = 400;
    sfx(this.ctx, 'monster.large.roar', { at: this.at });
  }
  tick(dt: number) {
    const b = this.brute!;
    if (!b.alive || b.team !== 'monster') { this.bonus = 1.25 - this.wreck * 0.5; return this.win(); }
    this.focus.copy(b.position);
    this.progress = Math.round((1 - b.health / b.maxHealth) * 100); this.total = 100;
    const engaged = dist2(b.position, this.player.position) < 22;
    const to = this.path[this.leg % this.path.length];
    this.lure.set(b, to);
    if (dist2(b.position, to) < 8) this.leg++;
    this.wreck = Math.min(1, this.wreck + dt / ((engaged ? 400 : 110) * (1 + this.level / 100)));
    this.env.meter('District damage', this.wreck, `${Math.round(this.wreck * 100)}%`, '#ff7a50');
    if (this.wreck >= 1) return this.lose('The rampage wrecked the district.');
    if ((this.smashT -= dt) <= 0) {
      this.smashT = rand(3, 5);
      const p = b.position.clone();
      if (!engaged) {
        safe(() => this.ctx.destruction.impact({ point: p.clone().add(V(rand(-4, 4), 1, rand(-4, 4))), radius: 7, power: 18 + this.tier * 5, type: 'physical' }), undefined);
        safe(() => this.ctx.city.alarm(p, 60), undefined);
        this.env.city(-0.002);
      }
      this.fx.dust(p, 5, 10); sfx(this.ctx, 'destruction.crumble', { at: p, volume: 0.8 });
      if (this.fires < 6 && Math.random() < 0.3 && ++this.fires) this.set.fire(p.clone().add(V(rand(-3, 3), 0, rand(-3, 3))), 1.2);
    }
    const f = b.health / b.maxHealth;
    if ((this.adds === 0 && f < 0.66) || (this.adds === 1 && f < 0.33)) { this.adds++; this.group(ringPoint(this.ctx, b.position, 20), this.n(3)); this.env.notify(`${b.name} calls for its pack!`, 'warning'); }
  }
  timeout() { this.lose('The beast escaped into the city.'); }
}

// ------------------------------------------------------------------ destroy nests
class Nests extends Activity {
  nests: { v: NestView; t: Target; cd: number; hitT: number; brood: number }[] = [];
  start() {
    const n = this.spec.count ?? 3, a0 = rand(0, 6.28);
    for (let i = 0; i < n; i++) {
      const p = n === 1 ? this.at : this.around(rand(16, 30), a0 + (i / n) * 6.28);
      const v = this.set.own(new NestView(this.ctx, this.fx, this.family, p, rand(0.95, 1.2)));
      const rec = { v, t: null as unknown as Target, cd: rand(8, 14), hitT: 0, brood: n > 3 ? 2 : 3 };
      rec.t = this.target({
        name: cap(this.family.nest), kind: `nest.${this.family.id}`, level: this.level, hp: 160 * (this.spec.gentle ? 0.7 : 1), radius: 2.6, height: 3.6, at: p,
        onHit: (d) => { if (rec.hitT <= 0) { rec.hitT = 0.15; v.hit(clamp(d / rec.t.maxHealth * 8, 0.4, 2)); } },
        onDie: () => {
          v.destroy(); this.ctx.cam.shake(0.35, 0.4);
          sfx(this.ctx, this.family.id === 'crystal' ? 'ice.shatter' : this.family.id === 'beast' || this.family.id === 'avian' ? 'destruction.collapse.small' : 'monster.splat', { at: p, pitch: 0.6, volume: 1 });
          safe(() => this.ctx.destruction.debris(p.clone().setY(p.y + 1), 'dirt', 20, 10), undefined);
          queueMicrotask(() => rec.t.remove());
        },
      });
      this.nests.push(rec);
      this.group(ringPoint(this.ctx, p, 7), this.n(n > 3 ? 1.6 : 2));
    }
    this.total = n; this.progress = 0;
    this.desc = this.spec.text ?? this.family.clear;
  }
  tick(dt: number) {
    let best: (typeof this.nests)[0] | null = null, bd = 1e9, dead = 0;
    for (const r of this.nests) {
      if (!r.t.alive) { dead++; continue; }
      const d = dist2(r.t.position, this.player.position);
      r.v.update(dt, d < 120); r.hitT -= dt;
      if (d < bd) { bd = d; best = r; }
      if ((r.cd -= dt) <= 0) {
        r.cd = rand(16, 24);
        // each nest hatches a limited brood, so clearing the guards first always works
        if (d < 70 && r.brood > 0 && this.mobs.length < Math.max(2, this.n(6)) && this.group(ringPoint(this.ctx, r.t.position, 5), this.n(1.5)).length) { r.brood--; r.v.hit(0.5); sfx(this.ctx, 'monster.spawn', { at: r.t.position }); }
      }
    }
    this.progress = dead;
    if (!best) return this.win();
    this.focus.copy(best.t.position);
    for (const r of this.nests) if (r.t.alive && r !== best) this.env.marks.push({ pos: V(r.t.position.x, r.t.position.y + 5.5, r.t.position.z), label: cap(this.family.nest), color: this.family.accent });
  }
}

// ------------------------------------------------------------------ holdout waves around a relay
class Holdout extends Activity {
  wave = 0; waves = 3; gap = 3; waveClock = 0; relay!: { health: number; maxHealth: number }; obj!: THREE.Object3D;
  start() {
    this.waves = this.spec.count ?? 3;
    this.obj = this.set.model('pylon', this.at, 1.3, 0, 0x60c0ff);
    this.set.prop('generator', this.around(3, 1), 1.4); this.set.prop('crate', this.around(3.2, 3)); this.set.prop('radio', this.around(2.6, 4.5), 1.3);
    this.npc('hazmat', this.around(2.2, 2), 'work').face(this.at);
    // not registered as an entity: pressure from nearby monsters is applied here, so balance doesn't hinge on monster AI
    this.relay = { health: 100, maxHealth: 100 };
    this.total = this.waves; this.progress = 0; this.leash = 160;
    this.desc = this.spec.text ?? 'Hold the relay through every wave';
    this.set.beacon(this.at, 0x60b0ff, 40, 0.8);
  }
  tick(dt: number) {
    const r = this.relay;
    const k = this.near(this.at, 7);
    if (k) r.health -= r.maxHealth * (this.spec.gentle ? 0.005 : 0.006) * Math.min(3, this.weight(k)) * dt;
    if (r.health <= 0) { this.fx.explosion(this.at.clone().setY(this.at.y + 2), 3, { floor: this.at.y }); return this.lose('The relay was destroyed.'); }
    this.env.meter('Relay integrity', r.health / r.maxHealth, `Wave ${Math.max(1, this.wave)}/${this.waves}`, r.health / r.maxHealth < 0.35 ? '#ff6a50' : '#7fc8e8');
    (this.obj.userData.mats.glow as THREE.MeshStandardMaterial).emissiveIntensity = 1.5 + Math.sin(this.t * 4);
    if (this.mobs.length) {
      this.markMobs(4); this.waveClock += dt;
      // stragglers that wandered off or got stuck are brought back so a wave can't stall
      if (this.waveClock > 45) for (const e of this.mobs) if (dist2(e.position, this.at) > 60) { e.position.copy(this.around(25)); this.raiders.add(e); this.lure.set(e, this.at); }
      return;
    }
    this.waveClock = 0;
    if (this.wave >= this.waves) { this.progress = this.waves; this.bonus = 0.8 + 0.4 * (r.health / r.maxHealth); return this.win(); }
    this.progress = this.wave;
    const before = Math.ceil(this.gap); this.gap -= dt;
    if (Math.ceil(this.gap) !== before && this.gap > 0) { this.env.ui.countdown(String(Math.ceil(this.gap))); sfx(this.ctx, 'ui.countdown'); }
    if (this.gap > 0) return;
    this.wave++; this.gap = 5;
    r.health = Math.min(r.maxHealth, r.health + 15);
    const fronts = Math.min(3, 1 + this.wave), a = rand(0, 6.28);
    for (let i = 0; i < fronts; i++) this.group(this.around(42, a + (i / fronts) * 6.28), this.n((4 + this.wave) / fronts), this.at);
    if (this.wave === this.waves) this.elite(this.around(45, a + 1), this.at);
    this.env.ui.countdown(this.wave === this.waves ? 'Final wave' : `Wave ${this.wave}`, 1.4);
  }
}

// ------------------------------------------------------------------ hunt: track and kill marked prey
class Hunt extends Activity {
  prey: Entity[] = []; trail: THREE.Vector3[] = []; stage: 'track' | 'kill' = 'track'; lair!: THREE.Vector3; fled = new Set<Entity>(); step = 0;
  start() {
    let a = rand(0, 6.28), p = this.at.clone();
    const legs = this.spec.gentle ? 2 : 3;
    for (let i = 0; i < legs; i++) { a += rand(-0.8, 0.8); p = ringPoint(this.ctx, p, rand(55, 80), a, 1.5); this.trail.push(p); }
    this.lair = p;
    for (const q of this.trail.slice(0, -1)) this.clue(q);
    this.clue(this.at);
    this.desc = 'Follow the trail'; this.focus.copy(this.trail[0]); this.leash = 450;
    this.total = this.trail.length; this.progress = 0;
  }
  clue(p: Vec3) {
    const v = this.set.own(new NestView(this.ctx, this.fx, this.family, p, 0.35)); v.grow = 1; v.body.scale.setScalar(0.35);
  }
  tick(dt: number) {
    if (this.stage === 'track') {
      const q = this.trail[this.step];
      if (dist2(this.player.position, q) > 16) return;
      this.step++; this.progress = this.step; sfx(this.ctx, 'ui.objective');
      if (this.step < this.trail.length) {
        this.focus.copy(this.trail[this.step]);
        this.desc = this.step === this.trail.length - 1 ? 'The trail is fresh. Close in on the lair' : 'Follow the trail';
        if (this.step === 2 || Math.random() < 0.5) this.group(ringPoint(this.ctx, q, 25), this.n(2.5));
        return;
      }
      this.stage = 'kill';
      const n = this.spec.count ?? (this.level >= 25 ? 2 : 1);
      for (let i = 0; i < n; i++) { const e = this.elite(ringPoint(this.ctx, this.lair, 6 + i * 6), undefined, n > 1 ? 1.1 : 1.5); if (e) this.prey.push(e); }
      this.group(ringPoint(this.ctx, this.lair, 12), this.n(3));
      this.total = this.prey.length; this.progress = 0;
      this.desc = this.spec.text ?? (this.prey[0] ? `Bring down the alpha ${this.prey[0].name}` : 'Bring down the alpha');
      sfx(this.ctx, 'monster.large.roar', { at: this.lair });
      return;
    }
    const live = this.prey.filter((e) => e.alive && e.team === 'monster');
    this.progress = this.prey.length - live.length;
    if (!live.length) return this.win();
    live.sort((a, b) => dist2(a.position, this.player.position) - dist2(b.position, this.player.position));
    this.focus.copy(live[0].position);
    for (const e of live.slice(1)) this.env.marks.push({ pos: V(e.position.x, e.position.y + e.height + 2, e.position.z), label: 'Prey', color: '#ff7a66' });
    for (const e of live) if (!this.fled.has(e) && e.health < e.maxHealth * 0.4) {
      // wounded prey bolts once and regroups with reinforcements
      this.fled.add(e);
      const a = Math.atan2(e.position.z - this.player.position.z, e.position.x - this.player.position.x);
      const to = ringPoint(this.ctx, e.position, 70, a);
      this.bolt.set(e, { to, t: 7 });
      const fear = { id: 'fear' as const, duration: 9, magnitude: 1, source: this.player as Entity };
      safe(() => { const c = this.ctx.combat as GameContext['combat'] & { applyStatus?: (t: Entity, s: typeof fear) => void }; if (c.applyStatus) c.applyStatus(e, fear); else e.addStatus(fear); }, undefined);
      this.group(to, this.n(2.5));
      this.env.notify(`${e.name} is bolting! Run it down!`, 'warning');
    }
    for (const [e, b] of this.bolt) {
      b.t -= dt;
      const d = dist2(e.position, b.to);
      if (!e.alive || b.t <= 0 || d < 4 || dist2(e.position, this.player.position) > 75) { this.bolt.delete(e); e.removeStatus('fear'); continue; }
      if (e.statuses.has('held') || e.statuses.has('stun') || e.statuses.has('freeze') || e.statuses.has('root') || e.statuses.has('fear')) continue;
      const k = Math.min(1, (11 * dt) / d);
      const q = V(e.position.x + (b.to.x - e.position.x) * k, e.position.y + 0.5, e.position.z + (b.to.z - e.position.z) * k);
      if (safe(() => this.ctx.world.collide(q, 1, 1.5), false)) { this.bolt.delete(e); continue; }
      e.position.x = q.x; e.position.z = q.z; if (!e.tags.has('flying')) e.position.y = groundAt(this.ctx, q.x, q.z);
    }
  }
  bolt = new Map<Entity, { to: THREE.Vector3; t: number }>();
}

// ------------------------------------------------------------------ traversal race adapted to owned powers
export interface RaceStyle { id: string; name: string; verb: string; mode: 'air' | 'ground' | 'roofs' | 'hops'; speed: number; spacing: number; gates: number; radius: number; alt: [number, number]; color: number }
/** Fastest sustained ground speed seen this session; lets par follow movement that bypasses locomotion params. */
export const pace = { top: 0 };

export function raceStyle(ctx: GameContext): RaceStyle {
  const owned = safe(() => ctx.powers.owned(), [] as PowerId[]);
  const inv = (p: PowerId) => safe(() => ctx.powers.invested(p), 0);
  const L = ctx.player.locomotion, run = clamp(L.sprintSpeed || 11, 8, 80);
  const m = (p: PowerId) => clamp(inv(p) / 40);
  const S = (id: string, name: string, verb: string, mode: RaceStyle['mode'], speed: number, spacing: number, gates: number, radius: number, alt: [number, number], color: number): RaceStyle => ({ id, name, verb, mode, speed, spacing, gates, radius, alt, color });
  if (owned.includes('flight')) { const k = m('flight'); return S('flight', 'Skyline Slalom', 'Fly', 'air', 24 + 36 * k, 100 + 100 * k, 10, 12 + 4 * k, [25, 80 + 80 * k], 0x8fd0ff); }
  if (owned.includes('speed')) { const k = m('speed'); return S('speed', 'Redline Sprint', 'Sprint', 'ground', 26 + 34 * k, 110 + 110 * k, 10, 9 + 4 * k, [0, 0], 0xffc860); }
  const top = owned.slice().sort((a, b) => inv(b) - inv(a))[0];
  // Everything else is paced from what the hero can really do right now.
  const sp = clamp(Math.max(run, Math.min(pace.top * 0.8, run * 1.6)), 8, 60);
  const lift = clamp(((L.jumpSpeed || 10) ** 2) / (2 * (L.gravity || 26)) * (1 + Math.min(2, L.airJumps || 0)) - 3, 0, 30);
  const gap = 45 + sp * 1.5;
  const T: Partial<Record<PowerId, [string, string, string, number, RaceStyle['mode']]>> = {
    lightning: ['Live Wire Circuit', 'Surge', 'Stormfront Run', 0x9fc0ff, 'hops'], gravity: ['Freefall Steps', 'Bound', 'Low Orbit Run', 0xb8a0ff, 'hops'],
    shadow: ['Night Courier', 'Slip', 'Night Courier', 0xa890d0, 'hops'], strength: ['Fault Line Leap', 'Leap', 'Fault Line Leap', 0xff9a60, 'hops'],
    fire: ['Flashover Dash', 'Blaze', 'Afterburner Run', 0xff8a40, 'ground'], ice: ['Glacier Run', 'Glide', 'Whiteout Run', 0xa0e4ff, 'ground'],
    telekinesis: ['Crosstown Relay', 'Race', 'Mind over Matter', 0xe0a0ff, 'roofs'], energy: ['Photon Dash', 'Boost', 'Photon Lane', 0xfff0a0, 'ground'],
    earth: ['Seismic Survey', 'Charge', 'Seismic Survey', 0xd0a070, 'ground'], radiation: ['Half-Life Run', 'Race', 'Half-Life Run', 0xd8d070, 'ground'],
  };
  const t = top && T[top];
  if (!t) return S('foot', 'Street Sprint', 'Run', 'ground', sp, gap, 8, 7, [0, 0], 0xffd890);
  if (L.canHover) return S(top, t[2], 'Fly', 'air', 15, 70, 8, 10, [12, 45], t[3]);
  const big = top === 'strength' && inv(top) >= 2;
  const hi = big ? Math.max(lift, 12 + 25 * m(top)) : lift;
  const mode = t[4] === 'hops' && hi < 3 ? 'ground' : t[4] === 'roofs' && hi < 8 ? 'ground' : t[4];
  return S(top, t[0], t[1], mode, big ? Math.max(sp, 14 + 10 * m(top)) : sp, big ? gap * 1.4 : gap, 8, mode === 'ground' ? 7 : 9, [0, mode === 'hops' ? hi * 0.7 : 0], t[3]);
}

function gateMesh(color: number, r: number) {
  const m = new THREE.Mesh(new THREE.PlaneGeometry(r * 2.6, r * 2.6), new THREE.ShaderMaterial({
    uniforms: { uTime: shared.uTime, uNoise: shared.uNoise, uCol: { value: new THREE.Color(color) }, uI: { value: 1 } },
    transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform float uTime,uI; uniform sampler2D uNoise; uniform vec3 uCol; varying vec2 vUv;
    void main(){ vec2 q=(vUv*2.-1.)*1.3; float r=length(q), a=atan(q.y,q.x);
      float n=texture2D(uNoise,vec2(a*0.5+uTime*0.08,r*0.4-uTime*0.3)).r;
      float seg=smoothstep(0.25,0.4,abs(fract(a*1.2732+uTime*0.15)-0.5)*2.); // eight soft arcs
      float ring=exp(-(r-1.)*(r-1.)*480.)*(0.35+0.65*seg);
      float haze=exp(-(r-0.95)*(r-0.95)*25.)*n*0.35*smoothstep(1.3,1.0,r);
      gl_FragColor=vec4(uCol*(ring*1.6+haze)*uI,1.);
      #include <tonemapping_fragment>
      #include <colorspace_fragment>
      }`,
  }));
  m.renderOrder = 9;
  return m;
}

class Race extends Activity {
  style!: RaceStyle; gates: { p: THREE.Vector3; m: ReturnType<typeof gateMesh>; d: THREE.Object3D }[] = []; i = 0; count = 3.5; par = 0; clock = 0; prev = V();
  start() {
    const s = (this.style = raceStyle(this.ctx)), w = this.ctx.world;
    // head inland, toward the middle of the map, with some wander
    const b = w.bounds, mid = V(clamp(0, b.minX, b.maxX), 0, clamp(0, b.minZ, b.maxZ));
    let a = dist2(mid, this.at) > 600 ? Math.atan2(mid.z - this.at.z, mid.x - this.at.x) + rand(-0.9, 0.9) : rand(0, 6.28);
    let p = this.at.clone(), len = 0, alt = s.alt[0];
    const n = this.spec.count ?? s.gates;
    for (let i = 0; i < n; i++) {
      a += rand(-0.55, 0.55) * (s.mode === 'ground' ? 0.8 : 1);
      let q = V(p.x + Math.cos(a) * s.spacing, 0, p.z + Math.sin(a) * s.spacing);
      if (q.x < b.minX + 100 || q.x > b.maxX - 100 || q.z < b.minZ + 100 || q.z > b.maxZ - 100) { a += Math.PI * 0.7; q = V(p.x + Math.cos(a) * s.spacing, 0, p.z + Math.sin(a) * s.spacing); }
      const g = Math.max(w.groundHeight(q.x, q.z), w.seaLevel);
      const top = Math.max(g, safe(() => w.floorHeight(q.x, q.z, g + 600), g));
      if (s.mode === 'air') {
        alt = clamp(alt + rand(-25, 30), s.alt[0], s.alt[1]);
        let clear = top;
        for (let k = 1; k < 6; k++) { const x = p.x + ((q.x - p.x) * k) / 6, z = p.z + ((q.z - p.z) * k) / 6; clear = Math.max(clear, safe(() => w.floorHeight(x, z, g + 600), g)); }
        q.y = Math.max(g + alt, Math.min(clear, g + 320) + s.radius + 6);
      } else if (s.mode === 'roofs' && top - g > 5 && top - g < 14 && i % 2) q.y = top + 3;
      else {
        q = this.streetAhead(i ? V(p.x, groundAt(this.ctx, p.x, p.z), p.z) : p, a, s.spacing) ?? this.clearAhead(p, a, s.spacing) ?? openPoint(this.ctx, q, 40, 2);
        a = Math.atan2(q.z - p.z, q.x - p.x);
        q.y += s.mode === 'hops' ? 2.5 + (i % 3 === 2 ? rand(s.alt[0], s.alt[1]) : 0) : 2.5;
      }
      len += q.distanceTo(i ? p : this.at);
      const m = gateMesh(s.color, s.radius); m.position.copy(q); m.lookAt(p.x, s.mode === 'air' ? p.y : q.y, p.z);
      this.set.root.add(m); this.set.own({ dispose: () => { m.geometry.dispose(); m.material.dispose(); } });
      const d = model('drone', makeMats(s.color)); d.scale.setScalar(s.mode === 'air' ? 1.6 : 0.8); d.position.copy(q).y += s.radius + 1; this.set.root.add(d);
      this.gates.push({ p: q, m, d }); p = q;
    }
    this.par = (len / s.speed) * (s.mode === 'air' ? 1.3 : 1.5) + 4;
    this.timeLeft = undefined; this.total = n; this.progress = 0; this.leash = 1e9;
    this.desc = `${s.verb} through the checkpoints`; this.focus.copy(this.gates[0].p);
    this.prev.copy(this.player.position);
    this.show();
  }
  /** Prefer following a real road so ground courses stay runnable. */
  streetAhead(p: Vec3, a: number, d: number): THREE.Vector3 | null {
    const roads = safe(() => this.ctx.world.roadsNear(V(p.x + Math.cos(a) * d * 0.5, p.y, p.z + Math.sin(a) * d * 0.5), d * 0.8), []);
    const c: { q: Vec3; sc: number }[] = [];
    for (const r of roads) {
      if (r.kind === 'rail') continue;
      if (r.kind === 'highway') continue;
      for (let i = 0; i < r.points.length; i++) {
        const q = r.points[i], L = dist2(p, q); if (L < d * 0.55 || L > d * 1.5) continue;
        let da = Math.abs(Math.atan2(q.z - p.z, q.x - p.x) - a) % (Math.PI * 2); if (da > Math.PI) da = Math.PI * 2 - da;
        if (da < 1.9) c.push({ q, sc: -da * 2 - Math.abs(L - d) / d + (r.kind === 'major' ? 0.5 : 0) });
      }
    }
    c.sort((x, y) => y.sc - x.sc);
    for (const { q } of c.slice(0, 40)) if (Math.abs(q.y - groundAt(this.ctx, q.x, q.z)) < 2 && this.sight(p, q)) return q.clone();
    return null;
  }
  private sight(a: Vec3, b: Vec3) {
    const o = V(a.x, a.y + 1.5, a.z), d = V(b.x - a.x, b.y - a.y, b.z - a.z), L = d.length();
    return L < 1 || !safe(() => this.ctx.world.raycast(o, d.divideScalar(L), L), null);
  }
  private clearAhead(p: Vec3, a: number, d: number) {
    const o = V(p.x, groundAt(this.ctx, p.x, p.z), p.z);
    for (let i = 0; i < 16; i++) {
      const b = a + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.35, q = V(p.x + Math.cos(b) * d, 0, p.z + Math.sin(b) * d);
      if (!isOpen(this.ctx, q, 2)) continue;
      q.y = groundAt(this.ctx, q.x, q.z);
      if (this.sight(o, q)) return q;
    }
    return null;
  }
  show() { this.gates.forEach((g, i) => { const k = i - this.i; g.m.visible = g.d.visible = k >= 0 && k < 3; g.m.material.uniforms.uI.value = k === 0 ? 1.3 : 0.35 / k; }); }
  tick(dt: number) {
    for (const g of this.gates) if (g.d.visible) { g.d.rotation.y += dt; g.d.position.y = g.p.y + this.style.radius + 1 + Math.sin(this.t * 2 + g.p.x) * 0.3; }
    if (this.count > 0) {
      const b = Math.ceil(this.count); this.count -= dt; const c = Math.ceil(this.count);
      if (c !== b || this.t <= dt) { if (c > 0 && c <= 3) { this.env.ui.countdown(String(c)); sfx(this.ctx, 'ui.countdown'); } }
      if (this.count <= 0) { this.env.ui.countdown('Go!'); sfx(this.ctx, 'ui.confirm'); this.timeLeft = Math.ceil(this.par * 1.5); }
      this.prev.copy(this.player.position);
      return;
    }
    this.clock += dt;
    const g = this.gates[this.i], cur = this.player.position.clone(); cur.y += 1;
    // swept test so fast movers can't tunnel through a gate
    const seg = new THREE.Line3(this.prev, cur), hit = seg.closestPointToPoint(g.p, true, V());
    const r = this.style.radius + 1.5;
    const ok = this.style.mode === 'air' ? hit.distanceTo(g.p) < r : dist2(hit, g.p) < r && Math.abs(hit.y - g.p.y) < r + 6;
    this.prev.copy(cur);
    const gold = this.clock <= this.par;
    this.env.meter(this.style.name, 1 - this.clock / (this.par * 1.5), gold ? `Gold pace ${(this.par - this.clock).toFixed(1)}s` : 'Finish!', gold ? '#f0c060' : '#b0b8c0');
    if (!ok) return;
    this.i++; this.progress = this.i;
    sfx(this.ctx, 'ui.objective', { pitch: 1 + this.i * 0.04 });
    this.fx.sparkBurst(g.p, 30, 10, new THREE.Color(this.style.color).multiplyScalar(3), { g: 2, life: 0.7 });
    if (this.i >= this.gates.length) {
      this.bonus = gold ? 1.5 : this.clock < this.par * 1.2 ? 1.2 : 1;
      this.reason = `${gold ? 'Gold' : this.bonus > 1 ? 'Silver' : 'Bronze'} · ${this.clock.toFixed(1)}s`;
      return this.win();
    }
    this.focus.copy(this.gates[this.i].p); this.show();
  }
}

// ------------------------------------------------------------------ rescue trapped people
class Rescue extends Activity {
  spots: { n: Npc; rubble: THREE.Group; freed: boolean; guard: boolean }[] = [];
  start() {
    const n = this.spec.count ?? 4, a0 = rand(0, 6.28);
    for (let i = 0; i < n; i++) {
      const p = this.around(rand(25, 70), a0 + (i / n) * 6.28 + rand(-0.3, 0.3));
      const c = this.npc(i === 0 ? 'worker' : pick(CIVILIANS), p, 'crouch');
      const g = new THREE.Group(); this.set.add(g, p);
      for (let k = 0; k < 6; k++) {
        const o = this.set.prop(k % 2 ? 'slab' : 'boulder2', V(), 1); g.add(o);
        const sz = (o.userData.size as THREE.Vector3 | undefined) ?? V(1, 1, 1), s = rand(1.2, 2.2) / Math.max(sz.x, sz.z, 0.1);
        o.scale.setScalar(s); const a = k * 1.05; o.position.set(Math.cos(a) * 1.5, k === 0 ? 0.9 : -0.1, Math.sin(a) * 1.5); o.rotation.set(rand(-0.4, 0.4), a, k === 0 ? 0.5 : 0);
      }
      if (i % 2 === 0) this.set.smoke(p, 0x55504a, 1.5, 1);
      this.spots.push({ n: c, rubble: g, freed: false, guard: false });
    }
    this.total = n; this.progress = 0; this.timeLeft ??= 60 + n * 30 + this.level;
    this.desc = this.spec.text ?? 'Free the trapped survivors';
  }
  tick() {
    let best: (typeof this.spots)[0] | null = null, bd = 1e9;
    for (const s of this.spots) {
      if (s.freed) continue;
      const d = dist2(s.n.pos, this.player.position);
      if (d < bd) { bd = d; best = s; }
      if (!s.guard && d < 40) { s.guard = true; this.group(ringPoint(this.ctx, s.n.pos, 14), this.n(2)); }
    }
    if (!best) return this.win();
    this.focus.copy(best.n.pos);
    for (const s of this.spots) if (!s.freed && s !== best) this.env.marks.push({ pos: V(s.n.pos.x, s.n.pos.y + 3, s.n.pos.z), label: 'Survivor', color: '#7fc8e8' });
    const s = best, threat = this.near(s.n.pos, 10);
    if (bd < 12) s.n.face(this.player.position, 0.05);
    if (threat && bd < 6) this.env.meter('Clear the area to free the survivor', 1, `${threat} nearby`, '#ff8a50');
    else if (this.env.interact(s.n.pos, 5, 'Lift the rubble', '', 1.0)) {
      s.freed = true; this.progress!++;
      s.rubble.visible = false; this.fx.dust(s.n.pos, 3, 10);
      for (let i = 0; i < 8; i++) this.fx.chunk(s.n.pos.clone().setY(s.n.pos.y + 1), V(rand(-5, 5), rand(4, 8), rand(-5, 5)), rand(0.3, 0.6), s.n.pos.y, 3);
      sfx(this.ctx, 'destruction.debris', { at: s.n.pos });
      this.player.avatar.play('lift', { duration: 0.7 });
      s.n.stop('wave'); s.n.leave(this.player.position, 1.5);
      this.env.city(0.004);
    }
  }
  celebrate() {}
}

// ------------------------------------------------------------------ recover sample canisters
class Recover extends Activity {
  items: { o: THREE.Object3D; g: ReturnType<typeof glowSprite>; got: boolean; p: THREE.Vector3 }[] = [];
  start() {
    const n = this.spec.count ?? 5, a0 = rand(0, 6.28), w = this.ctx.world;
    const vertical = safe(() => this.ctx.powers.owned(), [] as PowerId[]).some((p) => p === 'flight' || p === 'gravity') || this.ctx.player.locomotion.canHover;
    for (let i = 0; i < n; i++) {
      const a = a0 + (i / n) * 6.28, d = rand(40, 110);
      let p = V(this.at.x + Math.cos(a) * d, 0, this.at.z + Math.sin(a) * d);
      const g = groundAt(this.ctx, p.x, p.z), top = safe(() => w.floorHeight(p.x, p.z, g + 500), g);
      if (vertical && i % 2 && top - g > 8 && top - g < 150) p.y = top; else p = openPoint(this.ctx, p, 40);
      const o = this.set.model('canister', p, 1.5, undefined, 0xffa040);
      const gl = glowSprite(new THREE.Color(1, 0.6, 0.25), 0.2); gl.material.uniforms.uSize.value = 3; gl.position.copy(p).y += 1; this.set.root.add(gl);
      this.set.prop('crate', p.clone().add(V(1.6, 0, 0.5)));
      this.items.push({ o, g: gl, got: false, p });
    }
    this.group(this.around(20), this.n(3));
    this.total = n; this.progress = 0; this.timeLeft ??= 50 + n * 22; this.leash = 350;
    this.desc = this.spec.text ?? 'Recover the scattered sample canisters';
  }
  tick(dt: number) {
    let best: (typeof this.items)[0] | null = null, bd = 1e9;
    for (const it of this.items) {
      if (it.got) continue;
      it.o.rotation.y += dt; it.g.material.uniforms.uI.value = 0.5 + 0.3 * Math.sin(this.t * 5);
      const d = it.p.distanceTo(this.player.position);
      if (d < 4.5) {
        it.got = true; it.o.visible = it.g.visible = false; this.progress!++;
        sfx(this.ctx, 'ui.reward'); this.fx.sparkBurst(it.p.clone().setY(it.p.y + 1), 20, 5, new THREE.Color(3, 1.8, 0.6), { life: 0.6 });
        if (this.progress! % 2 === 0 && this.progress! < this.total!) { this.group(ringPoint(this.ctx, this.player.position, 22), this.n(2.5)); this.env.notify('Ambush! They were guarding the samples.', 'warning'); }
        continue;
      }
      if (d < bd) { bd = d; best = it; }
    }
    if (!best) { this.bonus = 1 + clamp((this.timeLeft ?? 0) / 120, 0, 0.4); return this.win(); }
    this.focus.copy(best.p);
    for (const it of this.items) if (!it.got && it !== best) this.env.marks.push({ pos: V(it.p.x, it.p.y + 2.5, it.p.z), label: 'Sample', color: '#ffb060' });
  }
}

// ------------------------------------------------------------------ timed cull
class Purge extends Activity {
  goal = 12; cd = 0; dry = 0;
  start() {
    this.goal = Math.max(3, this.spec.count ?? Math.round(this.n(12)));
    this.total = this.goal; this.progress = 0; this.timeLeft ??= 50 + this.goal * 5 * this.cost;
    this.desc = this.spec.text ?? `Cull ${this.goal} of the ${this.family.brood} before time runs out`;
    this.set.flare(this.at, 0xffa040);
  }
  tick(dt: number) {
    this.progress = Math.min(this.goal, this.killed);
    if (this.killed >= this.goal) { this.bonus = 1 + clamp((this.timeLeft ?? 0) / 60, 0, 0.5); return this.win(); }
    if ((this.cd -= dt) <= 0 && this.mobs.length < Math.max(2, Math.round(this.n(5)))) {
      this.cd = 2;
      const left = this.goal - this.killed - this.mobs.length;
      if (left > 0 && !this.group(this.around(rand(22, 35)), Math.min(left, this.n(4))).length && ++this.dry > 3) this.win();
    }
    const m = this.nearestMob(); this.focus.copy(m && this.mobs.length < 4 ? m.position : this.at);
    this.markMobs(4);
  }
}

const CTOR: Record<ActKind, new (e: Env, s: ActSpec) => Activity> = { clear: Clear, defend: Defend, rampage: Rampage, nests: Nests, holdout: Holdout, hunt: Hunt, race: Race, rescue: Rescue, recover: Recover, purge: Purge };
export function createActivity(env: Env, spec: ActSpec): Activity {
  const a = new CTOR[spec.kind](env, spec);
  a.start();
  return a;
}

/** Fraction of a level each activity pays. */
export const ACT_XP: Record<ActKind, number> = { clear: 0.3, defend: 0.45, rampage: 0.5, nests: 0.45, holdout: 0.55, hunt: 0.5, race: 0.4, rescue: 0.45, recover: 0.4, purge: 0.4 };
