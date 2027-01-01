import { Calm } from '@/core/calm';
import { BURST, packBudget } from '@/core/balance';
import * as THREE from 'three';
import { type DamageInfo, type DamageType, type Entity, type GameContext, type GameModule, type MonsterInfo, type MonsterSystem, type PowerId, type SpawnOpts, type StatusEffect, type StatusId } from '@/contracts';
import { MonsterFx, STYLES, type Decal } from './fx';
import { assetUrl, sharedUniforms } from './material';
import { ORIGIN } from './creatures';
import { Monster, isLoaded, preload, type Running } from './monster';
import { AFFIXES, DEFS, ROSTER, type Affix, type Attack, type Def } from './roster';

const V = () => new THREE.Vector3();
const _a = V(), _b = V(), _c = V(), _d = V(), _n = V();
const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
const wrap = (a: number) => Math.atan2(Math.sin(a), Math.cos(a));
const yawTo = (dx: number, dz: number) => Math.atan2(-dx, -dz);
const flat = (a: THREE.Vector3, b: THREE.Vector3) => Math.hypot(a.x - b.x, a.z - b.z);
const GRAV = 24;
const DOTS = new Set<string>(['burn', 'irradiated', 'regen']);
const DEATH_COL: Partial<Record<DamageType, [number, number, number]>> = { fire: [4, 1.2, 0.2], energy: [1.2, 2.2, 5], radiation: [1, 4, 0.6], shadow: [1.6, 0.5, 3], electric: [1.5, 2.5, 5], cold: [1.5, 2.5, 3.5] };

interface Proj { m: Monster; a: Attack; p: THREE.Vector3; v: THREE.Vector3; t: number; life: number; grav: number; target: Entity; end?: THREE.Vector3; decal?: Decal; scale: number }
interface Zone { m: Monster; a: Attack; p: THREE.Vector3; t: number; tick: number; fxT: number; decal: Decal }

export function catalog(): MonsterInfo[] {
  return ROSTER.map((d) => {
    const r = Object.entries(d.resist) as [DamageType, number][];
    const tags = [...d.tags]; if (d.attacks.some((a) => a.air && a.range > 20) && !tags.includes('antiAir')) tags.push('antiAir');
    return { kind: d.kind, name: d.name, description: d.desc, tier: d.tier, minLevel: d.min, maxLevel: d.max,
      weaknesses: r.filter(([, v]) => v > 1.1).sort((x, y) => y[1] - x[1]).map(([k]) => k), resistances: r.filter(([, v]) => v < 0.9).sort((x, y) => x[1] - y[1]).map(([k]) => k),
      tags, xp: Math.round(10 + d.cost * 10), family: d.family, cost: d.cost, portrait: assetUrl(`portraits/${d.kind}.webp`), origin: ORIGIN[d.kind] } as MonsterInfo;
  });
}

export class Monsters implements MonsterSystem, GameModule {
  catalog = catalog();
  ambientSpawning: boolean;
  list: Monster[] = [];
  fx: MonsterFx; low: boolean;
  private projs: Proj[] = []; private zones: Zone[] = [];
  private tokens = new Map<Entity, number>();
  private spawnT = 4; private eliteT = 90; private groupN = 0; private time = 0;
  private frustum = new THREE.Frustum(); private pm = new THREE.Matrix4(); private sph = new THREE.Sphere();
  private off: (() => void)[] = [];
  private ownStatus: boolean; private tickT = 0; private ccLock = 0; private alarmT = 0; private lastRanged = -9; private preloadT = 0;
  passive = false;

  constructor(public ctx: GameContext) {
    this.low = ctx.quality === 'low';
    this.fx = new MonsterFx(this.low); this.fx.calm = new Calm(ctx.events); ctx.scene.add(this.fx.root);
    this.ambientSpawning = !ctx.params?.has('nomonsters') && ctx.params?.get('ambient') !== '0';
    this.passive = !!ctx.params?.has('passive');
    this.ownStatus = (ctx.combat as any)?.manageStatuses !== true;
    const ev = ctx.events;
    this.off.push(ev.on('player:died', () => { for (const m of this.list) if (m.target === ctx.player) { this.interrupt(m); m.target = null; m.alerted = false; } }));
    this.off.push(ev.on('ability:cast', (e) => this.onPlayerCast(e.powerId)));
    this.off.push(ev.onAny('monsters:passive', (e) => { this.passive = e?.on ?? !!e; }));
  }
  rand() { return this.ctx.rand ? this.ctx.rand() : Math.random(); }
  private range(a: number, b: number) { return a + (b - a) * this.rand(); }

  // ---------- spawning ----------
  spawn(kind: string, p: THREE.Vector3, opts: SpawnOpts): Monster {
    const level = clamp(Math.round(opts?.level || 1), 1, 60);
    const def = DEFS.get(kind) ?? this.pick(this.pool(level), level);
    const m = new Monster(this, def, p, { ...opts, level });
    const g = this.floor(p.x, p.z, p.y + 2); m.groundY = g;
    m.position.y = def.fly ? Math.max(p.y, g + def.fly) : g;
    m.object.position.copy(m.position); m.object.rotation.y = m.yaw;
    if (m.alerted && !m.goal && this.ctx.player?.alive) m.target = this.ctx.player;
    this.ctx.scene.add(m.object); this.list.push(m); this.ctx.entities.add(m);
    return m;
  }
  private pool(level: number) {
    const p = ROSTER.filter((d) => level >= d.min && level <= d.max);
    return p.length ? p : [ROSTER[0]];
  }
  private owned(): PowerId[] { try { return this.ctx.powers?.owned?.() ?? []; } catch { return []; } }
  private weight(d: Def, level: number, owned: PowerId[]) {
    const tier = clamp(Math.ceil(level / 10), 1, 6);
    let w = 1 / (1 + Math.max(0, tier - d.tier) * 0.8);
    for (const c of d.counters) if (owned.includes(c)) w *= 1.7; // lean toward answers to the player's kit
    return w;
  }
  private pick(list: Def[], level: number) {
    const owned = this.owned(); const ws = list.map((d) => this.weight(d, level, owned));
    let r = this.rand() * ws.reduce((a, b) => a + b, 0);
    for (let i = 0; i < list.length; i++) if ((r -= ws[i]) <= 0) return list[i];
    return list[list.length - 1];
  }
  pickAffix(d: Def): Affix {
    const owned = this.owned();
    const pref: Partial<Record<PowerId, string>> = { flight: 'snaring', speed: 'snaring', energy: 'warded', fire: 'searing', strength: 'regenerating', ice: 'frenzied', lightning: 'frenzied' };
    for (const o of owned) if (pref[o] && this.rand() < 0.5) return AFFIXES.find((a) => a.id === pref[o])!;
    const ok = AFFIXES.filter((a) => !(d.fly && (a.id === 'hulking' || a.id === 'frenzied')));
    return ok[Math.floor(this.rand() * ok.length)];
  }
  packBudget(level: number) { return packBudget(level); }
  spawnGroup(p: THREE.Vector3, level: number, budget: number, opts: { group?: string; kinds?: string[]; alert?: boolean } = {}): Monster[] {
    level = clamp(Math.round(level || 1), 1, 60);
    const group = opts.group ?? `g${++this.groupN}`;
    let pool = (opts.kinds || []).map((k) => DEFS.get(k)).filter((d): d is Def => !!d);
    const forced = pool.length > 0; if (!forced) pool = this.pool(level);
    // Boss adds should be minions: keep to the lighter creatures, reaching a little below the band if needed.
    if (!forced && opts.group?.startsWith('boss-')) {
      const light = ROSTER.filter((d) => d.cost <= 3 && level >= d.min && level <= d.max + 15);
      if (light.length) pool = light;
    }
    // `budget` counts basic monsters; heavier kinds cost more, so high tiers field fewer, tougher bodies.
    // Callers that name kinds size the budget from `cost` themselves.
    let left = Math.max(0.5, budget) * (forced ? 1 : 1 + Math.max(0, level - 8) * 0.035);
    const out: Monster[] = []; const cap = this.low ? 8 : 14;
    const place = (d: Def, elite = false) => {
      const i = out.length, a = i * 2.4 + this.rand(), r = i === 0 ? 0 : 2.5 + d.radius * 2 + Math.sqrt(i) * 2.2;
      const q = new THREE.Vector3(p.x + Math.cos(a) * r, p.y, p.z + Math.sin(a) * r);
      if (Math.abs(this.floor(q.x, q.z, p.y + 3) - this.floor(p.x, p.z, p.y + 3)) > 3 || this.ctx.world.isWater(q.x, q.z)) q.copy(p);
      out.push(this.spawn(d.kind, q, { level: clamp(level + Math.floor(this.range(-1, 2)), 1, 60), group, alert: opts.alert, elite }));
    };
    const cheapest = pool.reduce((a, b) => (a.cost < b.cost ? a : b));
    if (!forced && !opts.group && level >= 8 && budget >= 6 && this.rand() < 0.35) {
      const c = pool.filter((x) => x.cost * 2.5 <= left * 0.7); if (c.length) { const d = this.pick(c, level); place(d, true); left -= d.cost * 2.5; }
    }
    let guard = 0; const used = new Map<string, number>();
    while (left > 0.4 && out.length < cap && guard++ < 20) {
      const afford = pool.filter((d) => d.cost <= left + 0.3);
      let c = afford.filter((d) => (used.get(d.kind) ?? 0) < (d.pack?.[1] ?? 3));
      if (!c.length && forced) c = afford; // named kinds may repeat to fill the budget
      if (!c.length) { if (out.length) break; c = [cheapest]; }
      if (!out.length) { const lead = c.filter((d) => d.cost >= Math.min(left * 0.3, 4)); if (lead.length) c = lead; }
      const d = this.pick(c, level); const [lo, hi] = d.pack ?? [1, 2];
      const n = Math.max(1, Math.min(Math.round(this.range(lo, hi)), Math.floor((left + 0.3) / d.cost)));
      for (let i = 0; i < n && out.length < cap; i++) { place(d); left -= d.cost; }
      used.set(d.kind, (used.get(d.kind) ?? 0) + n);
    }
    return out;
  }
  /** Fallback when no boss module is installed: a champion with an escort. */
  spawnBoss(p: THREE.Vector3, level: number, kind?: string): Monster {
    const pool = this.pool(level); const d = (kind && DEFS.get(kind)) || pool.reduce((a, b) => (a.cost > b.cost ? a : b));
    const group = `boss${++this.groupN}`;
    const m = this.spawn(d.kind, p, { level, elite: true, group, alert: true });
    m.maxHealth = m.health = Math.round(m.maxHealth * 3); m.tags.add('boss'); (m as any).title = m.name;
    const k = 1.4; m.scale *= k; m.radius *= k; m.height *= k; m.model?.root.scale.setScalar(m.scale); m.inp.scale = m.scale;
    this.spawnGroup(p, level, 3, { group, alert: true });
    this.ctx.events.emit('boss:spawned', { entity: m });
    return m;
  }
  alive(group?: string): Entity[] { return this.list.filter((m) => m.alive && m.team === 'monster' && (!group || m.group === group)); }
  despawn(group?: string) {
    for (const m of [...this.list]) if (!group || m.group === group) this.remove(m);
    if (!group) { for (const p of this.projs) p.decal?.release(); for (const z of this.zones) z.decal.release(); this.projs = []; this.zones = []; this.fx.clear(); this.spawnT = 4; }
  }
  convert(e: Entity, duration: number) {
    const m = e as Monster; if (!(m instanceof Monster) || !m.alive || m.tags.has('boss')) return;
    this.interrupt(m); m.team = 'ally'; m.convertT = duration; m.target = null; m.thinkT = 0; m.tags.add('converted');
    for (const o of this.list) if (o.target === m) o.target = null;
    this.ctx.events.emitAny('monster:converted', { entity: m, duration });
  }
  /** Summons a temporary allied creature. */
  summonAlly(kind: string, p: THREE.Vector3, level: number, duration: number) {
    const m = this.spawn(kind, p, { level, alert: true }); m.tags.add('summoned'); m.lifeT = duration; this.convert(m, duration + 1); return m;
  }
  private remove(m: Monster) {
    this.interrupt(m); m.removed = true; m.alive = false;
    const i = this.list.indexOf(m); if (i >= 0) this.list.splice(i, 1);
    this.ctx.entities.remove(m); m.model?.dispose(); m.object.removeFromParent();
  }

  // ---------- helpers ----------
  private floor(x: number, z: number, y: number) { const f = this.ctx.world.floorHeight(x, z, y); return Number.isFinite(f) ? f : 0; }
  private sound(n: string, at: THREE.Vector3, volume = 1, pitch = 1) { this.ctx.audio?.play(n, { at, volume, pitch }); }
  private voice(m: Monster, what: string, vol = 1) { this.sound(`monster.${m.def.voice}.${what}`, m.position, vol, this.range(0.9, 1.1)); }
  private status(t: Entity, s: StatusEffect) {
    if (!t.alive) return;
    const c = this.ctx.combat as any;
    if (c.applyStatus) c.applyStatus(t, s); else { t.addStatus({ ...s }); this.ctx.events.emit('status:applied', { target: t, status: s }); }
  }
  private hostile(m: Monster, e: Entity) {
    if (e === m || !e.alive) return false;
    if (m.has('confuse')) return e.team === 'monster' || e === m.target;
    if (m.team === 'ally') return e.team === 'monster';
    return e.team === 'player' || e.team === 'ally' || (e.team === 'civilian' && e === m.target);
  }
  private victims(m: Monster, p: THREE.Vector3, r: number) { return this.ctx.entities.query(p, r, (e) => this.hostile(m, e)); }
  private near(p: THREE.Vector3) { return this.ctx.player ? p.distanceTo(this.ctx.player.position) : 999; }
  private shake(p: THREE.Vector3, s: number, d = 0.4) { const k = 1 - this.near(p) / 60; if (k > 0) this.ctx.cam?.shake(s * k, d); }

  private hurt(m: Monster, t: Entity, a: Attack, mult = 1, dir?: THREE.Vector3, tag = 'melee', projectile = false) {
    if (!t.alive) return 0;
    if (m.has('blind') && this.rand() < 0.5) return 0;
    let amount = a.dmg * m.dmgMul * mult * (a.dmg > 8 ? 0.8 + 1.6 / a.dmg : 1);
    if (t.team === 'monster') amount *= 1.6; // keep converted allies and infighting relevant
    if (t.team === 'civilian') amount = Math.max(amount, t.maxHealth * 0.5);
    const info: DamageInfo = { amount, type: a.type ?? 'physical', source: m, abilityId: `monster.${m.kind}.${a.id}`, point: t.position.clone().setY(t.position.y + t.height * 0.55), tags: [tag, 'monster'] };
    if (projectile) info.tags!.push('projectile'); // powers catch and deflect on this tag
    if (a.air) info.tags!.push('antiAir');
    if (a.knock || a.lift) {
      const k = dir ? dir.clone().setY(0) : new THREE.Vector3(t.position.x - m.position.x, 0, t.position.z - m.position.z);
      if (k.lengthSq() < 1e-6) k.set(1, 0, 0);
      info.knockback = k.normalize().multiplyScalar(a.knock ?? 0).setY(a.lift ?? (a.knock ?? 0) * 0.25);
    }
    const dealt = amount > 0 ? this.ctx.combat.damage(t, info) : 0;
    if (a.status && t.alive && (dealt > 0 || amount === 0)) this.inflict(m, t, a.status);
    return dealt;
  }
  private inflict(m: Monster, t: Entity, [id, dur, mag]: [StatusId, number, number]) {
    if (t === this.ctx.player && (id === 'stun' || id === 'root' || id === 'freeze')) {
      if (this.time < this.ccLock) { id = 'slow'; mag = 0.4; dur = 1.5; } else { dur = Math.min(dur, 1.5); this.ccLock = this.time + dur + 4; }
    }
    if (t === this.ctx.player && id === 'shock') { id = 'slow'; mag = 0.5; dur = 1; }
    if (t === this.ctx.player && id === 'blind') this.ctx.render?.fx.tint(0x05050a, 0.45, dur);
    this.status(t, { id, duration: dur, magnitude: DOTS.has(id) ? mag * m.dmgMul : mag, source: m });
  }
  private blast(m: Monster, a: Attack, c: THREE.Vector3, r: number, ground = true, projectile = false) {
    for (const e of this.victims(m, c, r)) {
      const d = _a.subVectors(e.position, c); const f = 1 - 0.4 * clamp(d.length() / (r + e.radius), 0, 1);
      this.hurt(m, e, a, f, d.lengthSq() > 0.01 ? d : undefined, 'aoe', projectile);
    }
    const fx = a.fx ?? 'dust'; this.fx.burst(fx, c, r, 12, ground);
    if (a.wreck) this.ctx.destruction?.impact({ point: c.clone(), radius: r, power: a.wreck * (m.elite ? 1.3 : 1), type: a.type ?? 'physical', byPlayer: false });
    if (r >= 4) { if (ground && (fx === 'dust' || fx === 'rock')) this.ctx.destruction?.debris(c, 'concrete', Math.min(14, r * 1.5), 8); this.shake(c, clamp(r / 14, 0.15, 0.7)); }
    const st = STYLES[fx];
    if (st.glow > 1) this.ctx.render?.light(c.clone().setY(c.y + 1.5), new THREE.Color(...st.col), 3, Math.min(30, r * 3), 0.5);
    this.sound(fx === 'ember' ? 'explosion.small' : fx === 'dust' || fx === 'rock' ? 'impact.heavy' : 'monster.splat', c, clamp(r / 6, 0.5, 1.2));
  }

  // ---------- reactions ----------
  aggro(m: Monster, src: Entity) {
    if (!src.alive || src === m || src.team === m.team || this.passive) return;
    if (!m.target || m.target.team === 'civilian' || (!m.run && this.rand() < 0.3 && !m.has('taunt'))) m.target = src;
    if (!m.alerted) this.alert(m, src);
  }
  private alert(m: Monster, src: Entity) {
    m.alerted = true; m.target = src; m.gcd = Math.max(m.gcd, this.range(0.1, 0.6));
    if (this.rand() < 0.5 || m.elite) this.voice(m, m.def.voice === 'large' ? 'roar' : 'growl');
    this.ctx.events.emitAny('monster:alerted', { entity: m, target: src });
    for (const o of this.list) if (o !== m && o.alive && !o.alerted && o.team === m.team && ((m.group && o.group === m.group) || flat(o.position, m.position) < 25)) { o.alerted = true; o.target = src; o.gcd = this.range(0.3, 1.2); }
  }
  onHurt(m: Monster, info: DamageInfo, dir: THREE.Vector3, frac: number) {
    if (m.far) return;
    const p = info.point ?? m.center(_b);
    if (info.type === 'physical' || info.type === 'kinetic' || info.type === 'force') this.fx.hit(p, dir, m.def.blood ?? 0x4a0806, 4 + Math.min(10, frac * 30), clamp(m.height / 2, 0.7, 2));
  }
  onBlocked(m: Monster, info: DamageInfo) {
    const p = info.point ?? m.center(_b).addScaledVector(m.forward(_c), m.radius);
    this.fx.sparks(p, 8); this.ctx.events.emitAny('monster:blocked', { entity: m, info });
  }
  thorns(m: Monster, src: Entity, n: number) {
    this.ctx.combat.damage(src, { amount: n * m.ps, type: 'physical', source: m, abilityId: `monster.${m.kind}.thorns`, tags: ['thorns', 'monster'] });
  }
  footfall(m: Monster) {
    if (m.far || !m.alive) return;
    this.fx.puff(m.position, m.radius * 0.8, 'dust', 0.3);
    if (m.def.mass > 5000) { this.sound('step.giant', m.position, 0.6); this.shake(m.position, 0.12, 0.2); }
  }
  private onPlayerCast(power: string) {
    const pl = this.ctx.player; if (!pl || power === 'base') return;
    for (const m of this.list) {
      if (!m.alive || m.target !== pl || !m.def.dodge || m.run || m.disabled || m.airborne || m.dodgeT > 0) continue;
      const d = flat(m.position, pl.position);
      if (d > 6 && d < 60 && this.rand() < m.def.dodge) {
        m.dodgeT = 3; _a.subVectors(m.position, pl.position).setY(0).normalize(); const s = this.rand() < 0.5 ? 1 : -1;
        m.knock.set(-_a.z * s * 14, 0, _a.x * s * 14); if (!m.def.fly) { m.velocity.y = 5; m.airborne = true; }
      }
    }
  }
  kill(m: Monster, info: DamageInfo) {
    if (!m.alive) return;
    m.alive = false; m.health = 0; this.interrupt(m); m.statuses.clear(); m.held = false; m.deadT = 0;
    const src = info.source ?? m.lastHitBy;
    let back = true;
    if (src) { _a.subVectors(src.position, m.position); back = m.forward(_b).dot(_a) > 0; }
    m.anim?.die(back ? 0 : 1);
    const col = DEATH_COL[info.type];
    const big = info.amount > m.maxHealth * 0.6 || info.tags?.includes('ultimate');
    m.deathFx = col && info.type !== 'cold' ? 'dissolve' : info.type === 'cold' ? 'shatter' : 'fall';
    if (m.deathFx === 'dissolve' && m.model) { m.model.u.uDissolveCol.value.setRGB(col![0] * 0.5, col![1] * 0.5, col![2] * 0.5); m.corpseT = 2.6; }
    else if (m.deathFx === 'shatter') m.corpseT = 1.6;
    else m.corpseT = m.def.mass > 3000 ? 8 : 5;
    if (m.deathFx === 'fall' && m.model) m.model.u.uDissolveCol.value.setRGB(0.05, 0.04, 0.03);
    const c = m.center(V());
    if (!m.far) {
      this.fx.hit(c, src ? _a.subVectors(m.position, src.position).setY(0).normalize() : _a.set(0, 0, 1), m.def.blood ?? 0x4a0806, big ? 24 : 12, clamp(m.height / 1.6, 1, 2.5));
      if (big && m.def.mass < 2000 && src && !m.def.anchored) { m.knock.addScaledVector(_a, 10); m.velocity.y = Math.max(m.velocity.y, 7); m.airborne = true; }
    }
    if (m.elite || m.def.mass > 5000) {
      if (this.near(c) < 50) { this.ctx.render?.fx.hitStop(0.08); this.shake(c, 0.5, 0.6); }
      if (m.tags.has('boss') || (m.elite && m.def.cost >= 3)) this.ctx.render?.fx.slowMo(0.35, 0.6);
    }
    if (m.def.deathBurst) this.blast(m, m.def.deathBurst, m.position.clone(), m.def.deathBurst.radius!);
    this.ctx.events.emit('entity:killed', { target: m, info: info.source || !src ? info : { ...info, source: src } });
  }
  interrupt(m: Monster) {
    const r = m.run; if (!r) return;
    r.decal?.release(); m.run = null; this.release(m);
    if (r.fired && (r.a.kind === 'leap')) { m.airborne = true; }
    m.gcd = Math.max(m.gcd, 0.35);
  }
  private release(m: Monster) { if (m.hasToken) { m.hasToken = false; const t = m.tokenOn!; this.tokens.set(t, Math.max(0, (this.tokens.get(t) ?? 1) - 1)); } }
  private maxTokens(m: Monster) { return m.level < 3 ? 2 : m.level < 25 ? 3 : 4; }

  // ---------- frame ----------
  /**
   * Powers skip monsters tagged 'braced' when seizing them: those just released, and everyone else
   * once half of a pack is already held, so some of the pack always keeps fighting.
   */
  brace() {
    let held = 0, near = 0;
    for (const m of this.list) if (m.alive && m.team === 'monster') { if (m.held) held++; else if (m.alerted || this.near(m.position) < 60) near++; }
    const full = held >= Math.max(1, Math.round((held + near) * 0.5));
    for (const m of this.list) {
      if (!m.held && (full || m.gripLock > 0)) m.tags.add('braced'); else m.tags.delete('braced');
    }
  }

  update(dt: number) {
    if (dt <= 0) return;
    dt = Math.min(dt, 0.1); this.time += dt; sharedUniforms.uTime.value = this.time;
    const U = this.ctx.render?.uniforms; this.fx.setLighting(U?.sunColor?.value, U?.fogColor?.value, U?.night?.value ?? 0);
    const cam = this.ctx.camera; cam.updateMatrixWorld(); this.frustum.setFromProjectionMatrix(this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    this.director(dt);
    this.tickT += dt; const tick = this.tickT >= 0.5; if (tick) { this.tickT = 0; this.brace(); }
    for (let i = this.list.length - 1; i >= 0; i--) {
      const m = this.list[i]; if (!m) continue;
      if (m.alive) this.step(m, dt, tick); else this.corpse(m, dt);
    }
    this.separate();
    this.stepProjs(dt); this.stepZones(dt);
    this.fx.update(dt);
  }

  private director(dt: number) {
    const pl = this.ctx.player; if (!pl) return;
    if ((this.preloadT -= dt) <= 0) { this.preloadT = 5; const d = this.pool(pl.level || 1).find((x) => !isLoaded(x.kind)); if (d) preload(d.kind).catch(() => {}); }
    const phase = this.ctx.game?.state?.phase ?? 'playing';
    if (!this.ambientSpawning || phase !== 'playing' || !pl.alive) return;
    this.eliteT -= dt;
    if ((this.spawnT -= dt) > 0) return;
    this.spawnT = this.range(5, 9);
    let count = 0, engaged = 0; const groups = new Set<string>();
    for (const m of this.list) if (m.alive && m.team === 'monster') { if (m.ambient) { count++; groups.add(m.group!); } if (m.alerted && m.target === pl) engaged++; }
    const cap = this.low ? 8 : this.ctx.quality === 'medium' ? 12 : 16;
    if (count >= cap || groups.size >= 3 || engaged > 3) return;
    const w = this.ctx.world;
    for (let tries = 0; tries < 6; tries++) {
      // prefer spawning ahead of the player's travel
      const sp = Math.hypot(pl.velocity.x, pl.velocity.z);
      const base = sp > 5 ? Math.atan2(pl.velocity.z, pl.velocity.x) : Math.atan2(-Math.cos(this.ctx.cam?.yaw ?? 0), -Math.sin(this.ctx.cam?.yaw ?? 0));
      const a = base + this.range(-1.3, 1.3), r = this.range(70, 120) + Math.min(60, sp * 2);
      _a.set(pl.position.x + Math.cos(a) * r, pl.position.y, pl.position.z + Math.sin(a) * r);
      const p = w.randomStreetPoint(_a, 30); if (!p || w.isWater(p.x, p.z) || flat(p, pl.position) < 45) continue;
      if (this.list.some((m) => m.alive && flat(m.position, p) < 50)) continue;
      const d = w.districtAt(p.x, p.z);
      const level = d ? clamp(pl.level, d.minLevel, d.maxLevel) : pl.level;
      const budget = this.packBudget(level) + this.rand() * 1.5;
      let g: Monster[];
      if (this.eliteT <= 0 && level >= 5) {
        this.eliteT = this.range(120, 200);
        const e = this.spawn(this.pick(this.pool(level), level).kind, p, { level: Math.min(60, level + 2), elite: true, group: `g${++this.groupN}` });
        g = [e, ...this.spawnGroup(p, level, 2, { group: e.group })];
        this.ctx.events.emit('notify', { text: `${e.name} prowls nearby`, kind: 'warning' });
        this.ctx.events.emitAny('monster:elite', { entity: e });
      } else g = this.spawnGroup(p, level, budget);
      for (const m of g) m.ambient = true;
      return;
    }
  }

  private step(m: Monster, dt: number, tick: boolean) {
    const camD = m.position.distanceTo(this.ctx.camera.position);
    m.far = camD > 160;
    if (m.ambient && !m.held && this.near(m.position) > (m.alerted ? 320 : 240)) { this.remove(m); return; }
    if ((m.lifeT -= dt) <= 0) { this.fx.burst('dust', m.position, 2); this.remove(m); return; }
    if (m.team === 'ally' && (m.convertT -= dt) <= 0) { this.interrupt(m); m.team = 'monster'; m.tags.delete('converted'); m.target = null; m.thinkT = 0; m.alerted = true; }
    // statuses
    if (this.ownStatus && m.statuses.size) for (const s of [...m.statuses.values()]) {
      if (tick) {
        if (s.id === 'regen') m.heal(s.magnitude * 0.5);
        else if ((s.id === 'burn' || s.id === 'irradiated') && s.magnitude > 0) { this.ctx.combat.damage(m, { amount: s.magnitude * 0.5, type: s.id === 'burn' ? 'fire' : 'radiation', source: s.source, powerId: s.powerId, tags: ['dot', s.id] }); if (!m.alive) return; }
      }
      if (Number.isFinite(s.duration) && (s.duration -= dt) <= 0) m.removeStatus(s.id);
    }
    const regen = (m.def.regen ?? 0) + (m.affix?.regen ?? 0);
    if (regen && !m.has('burn')) m.heal(m.maxHealth * regen * dt);
    if ((m.elite || m.def.tier >= 5) && !m.enraged && m.health < m.maxHealth * 0.4) { m.enraged = 1; this.voice(m, 'roar'); m.tags.add('enraged'); }
    m.burst = Math.max(0, m.burst - dt * BURST.refill); m.launchLock -= dt;
    if (m.gripLock > 0 && (m.gripLock -= dt) <= 0) this.brace();
    m.ccImmune -= dt; m.poiseLock -= dt; m.shockLock -= dt; m.staggerT -= dt; m.downT -= dt; m.dodgeT -= dt; m.poise = Math.max(0, m.poise - dt * 0.08);
    m.gcd -= dt * (m.enraged ? 1.4 : 1);
    for (const [k, v] of m.cds) if (v > 0) m.cds.set(k, v - dt);

    m.wish.set(0, 0, 0); m.strafeAmt = 0; let face: number | null = null;
    if (m.releasedT > 0) { m.releasedT -= dt; if (Math.hypot(m.velocity.x, m.velocity.z) > 0.1) m.knock.set(m.velocity.x, 0, m.velocity.z); }

    if (!m.held) {
      if ((m.thinkT -= dt) <= 0) { m.thinkT = m.far ? 1 : this.range(0.25, 0.45); this.think(m); }
      if (m.target && !m.target.alive) { m.target = null; this.interrupt(m); }
      if (m.run) this.runAttack(m, dt);
      else if (!m.disabled && !m.launched && m.staggerT <= 0 && !this.passive) face = this.behave(m, dt);
      if (!m.alive || m.removed) return;
      this.physics(m, dt);
      if (!m.alive) return;
    }
    // turning
    let want = face; const hs = Math.hypot(m.wish.x, m.wish.z);
    if (want === null && hs > 0.5 && !m.run) want = yawTo(m.wish.x, m.wish.z);
    let tr = 0;
    if (want !== null && !m.has('freeze')) {
      const rate = (m.def.mass > 5000 ? 2.6 : m.def.mass > 800 ? 4.5 : 9) * (m.run ? 0.7 : 1);
      tr = clamp(wrap(want - m.yaw) * 8, -rate, rate); m.yaw = wrap(m.yaw + tr * dt);
    }
    m.turn += (tr - m.turn) * Math.min(1, dt * 6);
    this.present(m, dt, camD);
  }

  private think(m: Monster) {
    const pl = this.ctx.player; if (this.passive) return;
    const taunt = m.statuses.get('taunt')?.source; if (taunt?.alive) { m.target = taunt; return; }
    if (m.has('confuse')) {
      if (!m.target || m.target.team !== 'monster' || !m.target.alive) { m.target = null; let bd = 40; for (const o of this.list) if (o !== m && o.alive && o.team === 'monster') { const d = flat(o.position, m.position); if (d < bd) { bd = d; m.target = o; } } }
      return;
    }
    if (m.target && m.target.team === m.team) m.target = null;
    if (m.team === 'ally') {
      let best: Entity | null = null, bd = 60;
      for (const e of this.ctx.entities.hostiles('ally', m.position, 60)) { const d = flat(e.position, m.position); if (e.alive && d < bd) { bd = d; best = e; } }
      m.target = best; return;
    }
    const sight = (m.goal ? 30 : m.alerted ? 160 : 38 + m.def.tier * 6) * (m.has('blind') ? 0.3 : 1);
    let best: Entity | null = null, bd = Infinity;
    const consider = (e: Entity) => {
      if (!e.alive || e.statuses?.has('stealth')) return;
      const d = Math.hypot(flat(e.position, m.position), (e.position.y - m.position.y) * 0.5);
      if (d > sight) return;
      const score = d * (e === m.target ? 0.7 : 1);
      if (score < bd) { bd = score; best = e; }
    };
    if (pl) consider(pl);
    for (const e of this.ctx.entities.hostiles('monster', m.position, Math.min(sight, 80))) if (e !== pl) consider(e);
    if (best) { if (!m.alerted) this.alert(m, best); else if (!m.run) m.target = best; return; }
    if (m.target && m.target.team !== 'civilian') { m.target = null; if (!m.group || m.ambient) { m.alerted = false; m.home.copy(m.position); } }
    // prey on civilians while idle
    if (!m.target && m.ambient && this.rand() < 0.15) {
      const civ = this.ctx.city?.civiliansNear?.(m.position, 30)?.filter((c) => c.alive);
      if (civ?.length) m.target = civ[0];
    }
  }

  private isAir(m: Monster, t: Entity) { return t.position.y - m.position.y > Math.max(3.5, m.height * 1.1); }

  private behave(m: Monster, dt: number): number | null {
    const t = m.target; const sp = m.speed * m.moveMul * (m.enraged ? 1.15 : 1);
    const fear = m.statuses.get('fear');
    if (fear) {
      const src = fear.source ?? this.ctx.player; _a.subVectors(m.position, src.position).setY(0).normalize(); m.wish.copy(_a).multiplyScalar(sp); return null;
    }
    if (!t) {
      const pl = this.ctx.player;
      if (m.team === 'ally' && pl) { const d = flat(m.position, pl.position); if (d > 8) this.steer(m, pl.position, sp * (d > 30 ? 1.6 : 1)); return null; }
      if (m.goal) { if (flat(m.position, m.goal) > 4) this.steer(m, m.goal, sp * 0.8); else m.goal = null; return null; }
      if (m.alerted && pl?.alive && !m.ambient) { this.steer(m, pl.position, sp); return null; }
      // idle wandering and vandalism
      if ((m.wanderT -= dt) <= 0) {
        m.wanderT = this.range(3, 8); const a = this.rand() * 6.28, r = this.range(2, 12);
        m.wander.set(m.home.x + Math.cos(a) * r, m.home.y, m.home.z + Math.sin(a) * r);
        if (this.ctx.world.isWater(m.wander.x, m.wander.z)) m.wander.copy(m.home);
      }
      if (flat(m.position, m.wander) > 1.5) this.steer(m, m.wander, sp * 0.3);
      if (m.ambient && !m.far && (m.wreckT -= dt) <= 0) {
        m.wreckT = this.range(6, 12);
        const prop = this.ctx.props?.query(m.position, 6 + m.radius)?.find((p) => !p.held && p.health > 0);
        if (prop) {
          this.ctx.destruction?.impact({ point: prop.position.clone(), radius: 2 + m.radius, power: 4 + m.def.tier * 3, type: 'physical', byPlayer: false });
          this.voice(m, 'attack', 0.7); m.yaw = yawTo(prop.position.x - m.position.x, prop.position.z - m.position.z);
        }
        if (this.time > this.alarmT) { this.alarmT = this.time + 2; this.ctx.city?.alarm?.(m.position, 35); }
      }
      return null;
    }
    const dx = t.position.x - m.position.x, dz = t.position.z - m.position.z, d = Math.hypot(dx, dz) || 0.01;
    const gap = d - m.radius - t.radius; const air = !m.def.fly && this.isAir(m, t); const toYaw = yawTo(dx, dz);

    if (m.gcd <= 0 && (!m.airborne || m.def.fly)) {
      const a = this.choose(m, t, gap, air);
      if (a && (Math.abs(wrap(toYaw - m.yaw)) < 0.6 || a.kind === 'nova' || a.kind === 'roar' || a.kind === 'summon' || gap < 1)) { this.begin(m, a, t); return toYaw; }
    }
    if ((m.strafeT -= dt) <= 0) { m.strafeT = this.range(1.5, 4); m.strafe = this.rand() < 0.5 ? -1 : 1; }

    if (m.def.fly) {
      m.slot += dt * 0.5 * m.strafe; const R = 14;
      _b.set(t.position.x + Math.cos(m.slot) * R, 0, t.position.z + Math.sin(m.slot) * R);
      this.steer(m, _b, sp); m.wish.y = t.position.y + (this.isAir(m, t) || (t as any).flying ? 3 : m.def.fly * 0.8);
      return gap < 20 && m.gcd <= 0 ? toYaw : null;
    }
    const keep = m.def.keep ?? 0;
    const melee = m.attacks.find((a) => a.kind === 'melee');
    const reach = (melee?.range ?? 1.5) * 0.7;
    const busy = (this.tokens.get(t) ?? 0) >= this.maxTokens(m);
    if (air) {
      const R = 10 + m.radius; // circle beneath, waiting for an opening
      if (gap > R + 6) { this.steer(m, t.position, sp); return null; }
      this.orbit(m, t, d, R, sp * 0.5); return toYaw;
    }
    if (keep && t.team !== 'civilian') {
      if (gap > keep * 1.5) { this.steer(m, t.position, sp); return null; }
      if (gap < keep * 0.55 && gap > 2.5) { _b.set(m.position.x - dx / d * 6 - dz / d * 3 * m.strafe, 0, m.position.z - dz / d * 6 + dx / d * 3 * m.strafe); this.steer(m, _b, sp * 0.8); return toYaw; }
      if (gap >= keep * 0.55) { this.orbit(m, t, d, d, sp * 0.35); return toYaw; }
    }
    if ((busy || (m.gcd > 0.7 && gap < 6)) && !m.elite && m.def.mass < 3000 && t.team !== 'civilian') {
      if (gap > 9) { this.steer(m, t.position, sp); return null; }
      this.orbit(m, t, d, m.radius + t.radius + (busy ? 4.5 : reach + 1), sp * 0.4); return toYaw;
    }
    if (gap > reach) {
      // flankers swing wide before closing in
      const fl = (m.def.flank ?? 0) * clamp((gap - 3) / 12, 0, 1);
      _b.copy(t.position);
      if (fl > 0) { const s = (m.id % 2 ? 1 : -1) * fl * 9; _b.x += (-dz / d) * s; _b.z += (dx / d) * s; }
      if (m.def.tier >= 3) _b.addScaledVector(_c.set(t.velocity.x, 0, t.velocity.z), Math.min(0.8, gap / 20));
      this.steer(m, _b, sp * (gap > 30 ? 1.4 : gap > 8 && t.team !== 'civilian' ? 1.2 : 1)); return gap < 3 ? toYaw : null;
    }
    return toYaw;
  }
  private orbit(m: Monster, t: Entity, d: number, R: number, sp: number) {
    const ux = (m.position.x - t.position.x) / d, uz = (m.position.z - t.position.z) / d; const rad = clamp((R - d) * 0.5, -1, 1);
    m.wish.set((-uz * m.strafe + ux * rad) * sp, 0, (ux * m.strafe + uz * rad) * sp); m.strafeAmt = m.strafe;
  }
  private steer(m: Monster, to: THREE.Vector3, sp: number) {
    let x = to.x - m.position.x, z = to.z - m.position.z; const l = Math.hypot(x, z); if (l < 0.01) return; x /= l; z /= l;
    if (m.avoidT > 0) { const c = Math.cos(m.avoid), s = Math.sin(m.avoid); const nx = x * c - z * s; z = x * s + z * c; x = nx; }
    const k = Math.min(sp, l * 4 + 1); m.wish.set(x * k, 0, z * k);
  }

  private choose(m: Monster, t: Entity, gap: number, air: boolean): Attack | null {
    let total = 0; const opts: [Attack, number][] = [];
    const tSpeed = Math.hypot(t.velocity.x, t.velocity.z);
    for (const a of m.attacks) {
      if ((m.cds.get(a.id) ?? 0) > 0) continue;
      const dist = air ? Math.hypot(Math.max(gap, 0), t.position.y - m.position.y) : gap;
      if (air && !a.air && a.kind !== 'roar' && a.kind !== 'summon') continue;
      if (a.airOnly && !air && tSpeed < 16) continue;
      if (dist > a.range || dist < (a.min ?? -99)) continue;
      if (a.token && t === this.ctx.player && !m.elite && (this.tokens.get(t) ?? 0) >= this.maxTokens(m)) continue;
      if ((a.kind === 'leap' || a.kind === 'charge') && m.has('root')) continue;
      if (t.team === 'civilian' && a.kind !== 'melee') continue;
      if (a.kind === 'summon' && this.list.filter((o) => o.alive && o.summoner === m).length >= 3) continue;
      const ranged = a.kind === 'spit' || a.kind === 'volley' || a.kind === 'lob' || a.kind === 'grapple';
      if (ranged && t === this.ctx.player && this.time - this.lastRanged < (air || tSpeed > 16 ? 0.5 : m.level < 15 ? 1 : 0.5)) continue;
      let w = a.weight ?? (a.kind === 'melee' ? 1 : 1.6);
      if (tSpeed > 14 && (a.kind === 'zone' || a.kind === 'grapple' || a.kind === 'nova' || a.status)) w *= 2.5;
      if (air && a.kind === 'grapple') w *= 3;
      if (a.kind === 'roar' && a.buff?.[0] === 'regen' && !this.list.some((o) => o.alive && o.team === m.team && o.health < o.maxHealth * 0.8 && flat(o.position, m.position) < 20)) continue;
      opts.push([a, w]); total += w;
    }
    if (!opts.length) return null;
    let r = this.rand() * total;
    for (const [a, w] of opts) { if ((r -= w) <= 0) { if (this.needsLos(a) && !this.los(m, t)) { m.cds.set(a.id, 1); return null; } return a; } }
    return null;
  }
  private needsLos(a: Attack) { return a.kind === 'spit' || a.kind === 'volley' || a.kind === 'grapple' || a.kind === 'charge' || a.kind === 'dive'; }
  private los(m: Monster, t: Entity) {
    m.center(_c); _d.set(t.position.x, t.position.y + t.height * 0.6, t.position.z).sub(_c); const l = _d.length(); if (l < 2) return true;
    return !this.ctx.world.raycast(_c, _d.divideScalar(l), l - 1);
  }

  private predict(m: Monster, a: Attack, t: Entity, time: number, out: THREE.Vector3) {
    const lead = Math.min(1.1, (a.lead ?? 0.3) * clamp(0.9 + m.def.tier * 0.08 + (m.elite ? 0.15 : 0), 0, 1.25));
    out.copy(t.position); out.x += t.velocity.x * time * lead; out.z += t.velocity.z * time * lead;
    if ((t as any).flying) out.y += t.velocity.y * time * lead * 0.5;
    return out;
  }

  private begin(m: Monster, a: Attack, t: Entity) {
    const windup = a.windup * (m.level < 5 ? 1.1 : 1) * (m.enraged ? 0.85 : 1);
    const r: Running = { a, t: 0, windup, total: 0, fired: false, target: t, aim: V(), from: m.position.clone(), dir: V(), tick: 0, hitSet: new Set(), travel: 0 };
    const d = m.position.distanceTo(t.position);
    if (a.kind === 'leap') r.travel = clamp(d / 28, 0.45, 1.1);
    else if (a.kind === 'dive') r.travel = clamp(d / (a.speed ?? 28), 0.3, 1.4);
    else if (a.kind === 'charge') r.travel = Math.min(a.dur ?? 1.4, (d + 8) / (a.speed ?? 20));
    else if (a.kind === 'breath') r.travel = a.dur ?? 1.5;
    r.total = windup + r.travel + (a.recover ?? 0.45);
    this.predict(m, a, t, windup + r.travel, r.aim);
    r.dir.subVectors(r.aim, m.position).setY(0).normalize();
    m.run = r; m.cds.set(a.id, a.cd * this.range(0.85, 1.2));
    if (a.token) { m.hasToken = true; m.tokenOn = t; this.tokens.set(t, (this.tokens.get(t) ?? 0) + 1); }
    if (a.kind === 'spit' || a.kind === 'volley' || a.kind === 'lob' || a.kind === 'grapple') this.lastRanged = this.time;
    const show = t === this.ctx.player && !m.far;
    const g = (p: THREE.Vector3) => p.clone().setY(this.floor(p.x, p.z, p.y + 2));
    switch (a.kind) {
      case 'slam': r.aim.copy(m.position).addScaledVector(r.dir, a.act === 'stomp' ? 0 : m.radius + 0.5); if (show) r.decal = this.fx.telegraph(g(r.aim), a.radius!); break;
      case 'nova': r.aim.copy(m.position); if (show) r.decal = this.fx.telegraph(g(r.aim), a.radius!); break;
      case 'leap': if (!this.isAir(m, t)) { r.aim.y = this.floor(r.aim.x, r.aim.z, r.aim.y + 3); if (show) r.decal = this.fx.telegraph(r.aim, a.radius!); } break;
      case 'zone': r.aim.y = this.floor(r.aim.x, r.aim.z, r.aim.y + 3); if (show) r.decal = this.fx.telegraph(r.aim, a.radius!); break;
      case 'charge': if (show) r.decal = this.fx.telegraph(g(m.position), m.radius + 0.8, r.travel * (a.speed ?? 20), yawTo(r.dir.x, r.dir.z)); break;
      case 'melee': if (show && (a.dmg >= 10 || m.def.mass > 1000)) r.decal = this.fx.telegraph(g(m.position), m.radius + a.range + 0.5); break;
      default: break;
    }
    if (a.kind === 'roar' || a.kind === 'summon') this.voice(m, 'roar', 1.2); else if (this.rand() < 0.6 || a.kind !== 'melee') this.voice(m, 'attack', 0.8);
    this.ctx.events.emitAny('monster:attack', { entity: m, attack: a.id, kind: a.kind, target: t, windup });
  }

  private runAttack(m: Monster, dt: number) {
    const r = m.run!, a = r.a, t = r.target; r.t += dt;
    const tracking = a.kind === 'melee' || a.kind === 'spit' || a.kind === 'volley' || a.kind === 'grapple' || a.kind === 'lob' || a.kind === 'breath' || a.kind === 'dive';
    if (!r.fired) {
      if (r.decal) r.decal.u.uT.value = r.t / (r.windup + (a.kind === 'leap' ? r.travel : 0));
      if ((tracking && r.t < r.windup * 0.85) || !tracking) {
        const want = tracking ? yawTo(t.position.x - m.position.x, t.position.z - m.position.z) : yawTo(r.dir.x, r.dir.z);
        m.yaw = wrap(m.yaw + clamp(wrap(want - m.yaw), -8 * dt, 8 * dt));
        if (tracking) r.dir.subVectors(t.position, m.position).setY(0).normalize();
      }
      if (a.kind === 'leap' && r.t < r.windup * 0.75) {
        // Keep tracking through the first part of the crouch, then commit.
        const air = this.isAir(m, t);
        this.predict(m, a, t, r.windup - r.t + r.travel, r.aim);
        if (!air) { r.aim.y = this.floor(r.aim.x, r.aim.z, r.aim.y + 3); r.decal?.mesh.position.set(r.aim.x, r.aim.y + 0.08, r.aim.z); }
        r.dir.subVectors(r.aim, m.position).setY(0).normalize();
      }
      if (a.kind === 'melee' && !m.airborne && flat(m.position, t.position) - m.radius - t.radius > a.range * 0.6) m.wish.copy(r.dir).multiplyScalar(m.speed * m.moveMul * 0.5);
      if (a.fx && STYLES[a.fx].glow > 1 && Math.random() < 0.5) { const c = STYLES[a.fx].col; this.fx.embers(m.socket('mouth', _a), c[0] * 4, c[1] * 4, c[2] * 4, 0.4); }
      if (r.t >= r.windup) { r.fired = true; r.from.copy(m.position); if (a.kind !== 'leap' && a.kind !== 'charge') { r.decal?.release(); r.decal = undefined; } this.fire(m, r); if (!m.run) return; }
    }
    if (r.fired) {
      const u = r.t - r.windup;
      if (r.decal) r.decal.u.uT.value = Math.min(1, r.t / (r.windup + r.travel));
      if (u <= r.travel + dt && r.travel > 0 && !r.hitSet.has(m)) this.active(m, r, u, dt);
    }
    if (m.run && r.t >= r.total) { r.decal?.release(); m.run = null; this.release(m); m.gcd = this.range(0.3, 0.9) * (m.level < 10 ? 1.2 : 1) * (m.def.cost >= 4 ? 1.2 : 1); }
  }

  private active(m: Monster, r: Running, u: number, dt: number) {
    const a = r.a, f = clamp(u / r.travel, 0, 1);
    const done = () => { r.hitSet.add(m); r.decal?.release(); r.decal = undefined; r.total = Math.min(r.total, r.t + (a.recover ?? 0.5)); };
    switch (a.kind) {
      case 'leap': {
        const h = 1 + m.height * 0.4 + r.from.distanceTo(r.aim) * 0.14;
        _a.lerpVectors(r.from, r.aim, f); _a.y += Math.sin(f * Math.PI) * h;
        m.velocity.subVectors(_a, m.position).divideScalar(dt); m.position.copy(_a);
        if (f >= 1) {
          done(); m.velocity.set(0, 0, 0); const g = this.floor(m.position.x, m.position.z, m.position.y + 1.5); const grounded = m.position.y - g < 1;
          if (!grounded) m.airborne = true;
          this.blast(m, a, m.position.clone(), (a.radius ?? 2.5) + (grounded ? 0.5 : 1.5), grounded);
        }
        break;
      }
      case 'dive': {
        if (f < 0.6) this.predict(m, a, r.target, (1 - f) * r.travel, r.aim);
        _a.copy(r.aim); _a.y += r.target.height * 0.3; _b.subVectors(_a, m.position); const l = _b.length(); const s = (a.speed ?? 28) * 1.2;
        m.velocity.copy(_b).multiplyScalar(Math.min(s, l / dt) / Math.max(l, 1e-3)); m.position.addScaledVector(m.velocity, dt);
        m.yaw = yawTo(_b.x, _b.z);
        if (l < (a.radius ?? 2) + r.target.radius || f >= 1) {
          done(); for (const e of this.victims(m, m.center(_c), (a.radius ?? 2) + 0.5)) this.hurt(m, e, a, 1, r.dir);
          this.sound('monster.claw', m.position); m.velocity.multiplyScalar(0.3); m.velocity.y = 8;
        }
        break;
      }
      case 'charge': {
        const s = (a.speed ?? 20) * Math.max(0.5, m.moveMul);
        if (m.def.tier >= 4 && f < 0.5) { _a.subVectors(r.target.position, m.position).setY(0).normalize(); r.dir.lerp(_a, dt * 1.2).normalize(); }
        m.yaw = yawTo(r.dir.x, r.dir.z); m.velocity.set(r.dir.x * s, 0, r.dir.z * s);
        m.position.addScaledVector(m.velocity, dt); m.position.y = this.floor(m.position.x, m.position.z, m.position.y + 1.5);
        if (Math.random() < dt * 14) this.fx.puff(m.position, Math.min(m.radius, 2), 'dust', 0.22);
        for (const e of this.victims(m, m.center(_c), 0.8 + m.radius * 0.5)) if (!r.hitSet.has(e)) { r.hitSet.add(e); this.hurt(m, e, a, 1, r.dir, 'charge'); this.sound('impact.heavy', e.position); }
        if ((r.tick -= dt) <= 0 && a.wreck) { r.tick = 0.25; _c.copy(m.position).addScaledVector(r.dir, m.radius + 1); _c.y += 1; this.ctx.destruction?.impact({ point: _c.clone(), radius: m.radius + 1.5, power: a.wreck, type: 'physical', dir: r.dir.clone(), byPlayer: false }); }
        _c.copy(m.position); _c.y += 0.6;
        if (this.ctx.world.collide(_c, Math.min(m.radius, 2.5), Math.max(1, m.height - 0.6), _n)) {
          m.position.x = _c.x; m.position.z = _c.z;
          if (_n.x * r.dir.x + _n.z * r.dir.z < -0.5 && u > 0.15) { // slammed into a wall: dazed
            done(); m.velocity.set(0, 0, 0); this.fx.burst('dust', m.position, 3); this.shake(m.position, 0.4);
            this.interrupt(m); m.statuses.set('stun', { id: 'stun', duration: 1.6, magnitude: 1 }); return;
          }
        }
        if (f >= 1) { done(); m.velocity.multiplyScalar(0.2); }
        break;
      }
      case 'breath': {
        const want = yawTo(r.target.position.x - m.position.x, r.target.position.z - m.position.z); m.yaw = wrap(m.yaw + clamp(wrap(want - m.yaw), -1.2 * dt, 1.2 * dt));
        const o = m.socket('mouth', V()); const pitch = clamp((r.target.position.y + 1 - o.y) / Math.max(3, flat(o, r.target.position)), -0.8, 1.2);
        const dir = m.forward(V()); dir.y = pitch; dir.normalize();
        this.fx.spray(a.fx ?? 'ember', o, dir, a.range);
        if ((r.tick -= dt) <= 0) {
          r.tick = 0.3;
          for (const e of this.victims(m, o, a.range + 1)) { _a.subVectors(e.position, o); _a.y += e.height * 0.5; const l = _a.length(); if (l < 2.5 || _a.divideScalar(l).dot(dir) > Math.cos((a.arc ?? 0.4) + 0.1)) this.hurt(m, e, a, 1, undefined, 'aoe'); }
        }
        if (f >= 1) done();
        break;
      }
      default: break;
    }
  }

  private shoot(m: Monster, a: Attack, t: Entity, spread = 0, i = 0) {
    const p = m.socket(a.act === 'throw' ? 'handR' : a.act === 'roar' || a.act === 'stomp' ? 'back' : 'mouth', V());
    const speed = (a.speed ?? 30) * (1.1 + Math.min(0.3, m.def.tier * 0.05)); const d = p.distanceTo(t.position);
    const lobbed = (a.kind === 'lob') && !this.isAir(m, t);
    const T = lobbed ? clamp(d / speed, 0.7, 1.8) : d / speed;
    const aim = this.predict(m, a, t, T, V());
    const pr: Proj = { m, a, p, v: V(), t: 0, life: T + 1.5, grav: 0, target: t, scale: clamp(0.8 + m.height * 0.15, 0.8, 1.8) };
    if (lobbed) {
      if (i > 0) { const an = this.rand() * 6.28, rr = (a.radius ?? 4) * 1.6; aim.x += Math.cos(an) * rr; aim.z += Math.sin(an) * rr; }
      aim.y = this.floor(aim.x, aim.z, aim.y + 3); pr.grav = GRAV; pr.end = aim; pr.life = T;
      pr.v.subVectors(aim, p).divideScalar(T); pr.v.y += 0.5 * GRAV * T;
      if (t === this.ctx.player) pr.decal = this.fx.telegraph(aim, a.radius ?? 4);
    } else {
      aim.y += t.height * 0.55; pr.v.subVectors(aim, p).normalize();
      if (spread) { pr.v.applyAxisAngle(_n.set(0, 1, 0), spread); pr.v.y += this.range(-0.03, 0.03); pr.v.normalize(); }
      pr.v.multiplyScalar(speed * (a.kind === 'lob' ? 1.3 : 1));
    }
    this.projs.push(pr);
  }

  private fire(m: Monster, r: Running) {
    const a = r.a, t = r.target;
    switch (a.kind) {
      case 'melee': {
        const f = m.forward(V()); const reach = m.radius + a.range + 1.1;
        for (const e of this.victims(m, m.center(_c), a.range + m.radius + 1.1)) {
          _a.subVectors(e.position, m.position); if (_a.y > m.height + 1 || _a.y < -e.height - 1) continue; _a.y = 0; const l = _a.length();
          if (l - e.radius > reach) continue;
          if (l > 0.5 && _a.divideScalar(l).dot(f) < Math.cos(Math.min(Math.PI, (a.arc ?? 1.1) + 0.3))) continue;
          this.hurt(m, e, a, 1, _a);
        }
        this.sound(a.act === 'bite' ? 'monster.bite' : 'monster.claw', m.position);
        if (a.wreck) this.ctx.destruction?.impact({ point: m.position.clone().addScaledVector(f, m.radius + 1.5).setY(m.position.y + 1), radius: 3, power: a.wreck, type: 'physical', byPlayer: false });
        break;
      }
      case 'slam': this.blast(m, a, r.aim.clone(), a.radius!); break;
      case 'nova': this.blast(m, a, m.center(V()).setY(m.position.y + (m.def.fly ? m.height / 2 : 0.2)), a.radius!, !m.def.fly); break;
      case 'spit': case 'grapple': this.shoot(m, a, t); this.sound('monster.spit', m.position); break;
      case 'volley': { const n = a.count ?? 3; for (let i = 0; i < n; i++) this.shoot(m, a, t, (i - (n - 1) / 2) * 0.07, i); this.sound('monster.spit', m.position, 1, 0.85); break; }
      case 'lob': for (let i = 0; i < (a.count ?? 1); i++) this.shoot(m, a, t, i ? (i % 2 ? 0.08 : -0.08) : 0, i); this.sound('whoosh', m.position, 1, 0.7); break;
      case 'zone': this.zones.push({ m, a, p: r.aim.clone(), t: a.dur ?? 6, tick: 0, fxT: 0, decal: this.fx.zone(a.fx ?? 'acid', r.aim, a.radius!) }); this.fx.burst(a.fx ?? 'acid', r.aim, a.radius! * 0.6, 8, false); break;
      case 'roar': {
        const [id, dur, mag] = a.buff!;
        for (const o of this.list) if (o.alive && o.team === m.team && flat(o.position, m.position) < (a.radius ?? 18)) this.status(o, { id, duration: dur, magnitude: id === 'regen' ? (o.maxHealth * mag) / 100 : mag, source: m });
        if (a.dmg > 0) { for (const e of this.victims(m, m.center(_c), a.radius!)) this.hurt(m, e, a, 1, undefined, 'aoe'); this.ctx.render?.fx.shockwave(m.socket('mouth', V()), 0.4, 0.6, a.radius); this.shake(m.position, 0.6, 0.8); }
        if (id === 'regen') this.fx.burst('spore', m.position, 4, 8, false); else for (let i = 0; i < 6; i++) this.fx.puff(m.position, 2 + m.radius, 'dust', 0.25);
        break;
      }
      case 'summon':
        for (let i = 0; i < (a.count ?? 2); i++) {
          const an = this.rand() * 6.28; const s = this.spawn(a.summon!, _a.set(m.position.x + Math.cos(an) * 3, m.position.y, m.position.z + Math.sin(an) * 3).clone(), { level: m.level, group: m.group, alert: true });
          s.summoner = m; s.tags.add('summoned'); s.team = m.team; s.target = t; s.ambient = m.ambient; if (m.team === 'ally') { s.convertT = m.convertT; s.lifeT = m.convertT; }
          s.maxHealth = s.health = Math.round(s.maxHealth * 0.6);
        }
        this.fx.burst(a.fx ?? 'dust', m.position, 3, 8, false); break;
      case 'leap': case 'charge': case 'dive': this.sound('whoosh', m.position, 0.8, 0.8); if (a.kind !== 'dive') this.fx.puff(m.position, m.radius * 1.5); break;
      case 'breath': this.sound(a.type === 'fire' ? 'fire.cast' : 'monster.spit', m.position); break;
      default: { const never: never = a.kind; void never; }
    }
  }

  private stepProjs(dt: number) {
    for (let i = this.projs.length - 1; i >= 0; i--) {
      const p = this.projs[i], a = p.a, fx = a.fx ?? 'acid'; p.t += dt;
      p.v.y -= p.grav * dt;
      // Shots curve slightly after their target, harder after fliers. A dodge still shakes them off.
      if (!p.grav && a.kind !== 'volley' && p.t < 1.5 && !(((p.target as any).iframes ?? 0) > 0)) {
        const s = p.v.length(); _a.set(p.target.position.x, p.target.position.y + p.target.height * 0.55, p.target.position.z).sub(p.p).normalize();
        const turn = (p.target as any).flying ? 2.2 + p.m.def.tier * 0.2 : 0.4 + p.m.def.tier * 0.1;
        if (_a.dot(p.v) > 0) p.v.normalize().lerp(_a, Math.min(1, dt * turn)).normalize().multiplyScalar(s);
      }
      const stepLen = p.v.length() * dt; _b.copy(p.p); p.p.addScaledVector(p.v, dt);
      if (p.decal) p.decal.u.uT.value = p.t / p.life;
      let hit: Entity | null = null, end = p.t >= p.life, ground = false;
      if (!p.grav) {
        _c.copy(p.v).normalize();
        const res = this.ctx.entities.raycast(_b, _c, stepLen + 0.3, (e) => this.hostile(p.m, e));
        if (res) { hit = res.entity; p.p.copy(res.point); end = true; }
        else { const near = this.victims(p.m, p.p, (p.target as any).flying ? 1.4 : 0.5); if (near.length) { hit = near[0]; end = true; } }
        if (!end) { const w = this.ctx.world.raycast(_b, _c.copy(p.v).normalize(), stepLen); if (w) { p.p.copy(w.point); end = true; ground = w.normal.y > 0.6; } }
      } else if (end) { p.p.copy(p.end!); ground = true; }
      if (!end) { this.fx.body(fx, p.p, p.v, p.scale); this.fx.trail(fx, p.p, p.scale); continue; }
      p.decal?.release(); this.projs.splice(i, 1);
      if (a.kind === 'lob') { if (hit || ground || p.end || p.t < p.life) this.blast(p.m, a, p.p.clone(), a.radius ?? 4, ground, true); continue; }
      if (hit) {
        const dealt = this.hurt(p.m, hit, a, 1, p.v, 'projectile');
        if (a.kind === 'grapple' && dealt > 0 && p.m.alive) {
          const from = p.m.socket('mouth', V()); this.fx.tether(fx, from, p.p, 0.6, 0.06 + p.m.radius * 0.05);
          const pull = _d.subVectors(p.m.position, hit.position); const l = pull.length(); pull.divideScalar(l || 1).multiplyScalar(clamp(l * 1.1, 10, 38));
          pull.y = (hit as any).flying ? Math.min(pull.y, -12) : Math.max(pull.y, 6);
          hit.applyImpulse(pull); this.ctx.events.emitAny('monster:grappled', { entity: p.m, target: hit });
        }
      }
      if (hit || p.t < p.life) { this.fx.burst(fx, p.p, 1.2, 5, false); this.sound('monster.splat', p.p, 0.6); }
    }
  }
  private stepZones(dt: number) {
    for (let i = this.zones.length - 1; i >= 0; i--) {
      const z = this.zones[i], a = z.a; z.t -= dt;
      z.decal.u.uA.value = clamp(Math.min(z.t, (a.dur ?? 6) - z.t) * 2, 0, 1);
      if (z.t <= 0) { z.decal.release(); this.zones.splice(i, 1); continue; }
      if ((z.fxT -= dt) <= 0) { z.fxT = 0.12 / this.fx.density; this.fx.motes(a.fx ?? 'acid', z.p, a.radius!); }
      if ((z.tick -= dt) <= 0) { z.tick = 0.5; for (const e of this.victims(z.m, z.p, a.radius!)) if (e.position.y - z.p.y < 3) this.hurt(z.m, e, a, 0.5, undefined, 'dot'); }
    }
  }

  private physics(m: Monster, dt: number) {
    const r = m.run; const w = this.ctx.world;
    if (r && r.fired && r.travel > 0 && r.a.kind !== 'breath' && !r.hitSet.has(m)) return; // driven by the attack
    const pos = m.position, vel = m.velocity;
    const g = (m.groundY = this.floor(pos.x, pos.z, pos.y + 1.2));
    const flying = !!m.def.fly && !m.disabled && !m.launched;
    if (m.has('lift')) {
      m.liftY = Math.min(3 + m.height * 0.5, m.liftY + dt * 5); vel.set(0, 0, 0); m.knock.set(0, 0, 0);
      pos.y += (g + m.liftY - pos.y) * Math.min(1, dt * 6); m.airborne = true; return;
    }
    m.liftY = 0;
    if (flying) {
      let ty = m.wish.y || g + m.def.fly!; if (r) ty = pos.y; ty = Math.max(ty, g + 2.5);
      const k = 1 - Math.exp(-3 * dt);
      vel.x += (m.wish.x - vel.x) * k; vel.z += (m.wish.z - vel.z) * k; vel.y += (clamp((ty - pos.y) * 1.5, -8, 10) - vel.y) * k;
      m.airborne = true;
    } else {
      if (!m.airborne) { const k = 1 - Math.exp(-(m.def.mass > 3000 ? 4 : 8) * dt); vel.x += (m.wish.x - vel.x) * k; vel.z += (m.wish.z - vel.z) * k; vel.y = 0; }
      else { vel.y -= GRAV * dt; if (m.launched || !m.alive) { vel.x = 0; vel.z = 0; } }
    }
    const kx = m.knock.x, kz = m.knock.z;
    pos.x += (vel.x + kx) * dt; pos.z += (vel.z + kz) * dt; pos.y += vel.y * dt;
    const decay = Math.exp(-(m.airborne && !flying ? (m.alive ? 1.4 : 0.6) : 7) * dt); m.knock.x *= decay; m.knock.z *= decay;
    m.avoidT -= dt;
    if (!m.far || m.launched) {
      _c.set(pos.x, pos.y + 0.5, pos.z);
      if (w.collide(_c, Math.min(m.radius, 3), Math.max(0.8, m.height - 0.5), _n)) {
        pos.x = _c.x; pos.z = _c.z;
        const ks = Math.hypot(kx, kz);
        if (m.launched && ks > 14 && m.alive) { // wall splat
          m.knock.set(0, 0, 0); const at = m.center(V());
          this.ctx.destruction?.impact({ point: at, radius: 2 + m.radius, power: clamp(ks * 0.4 * Math.sqrt(m.mass / 100), 2, 40), type: 'kinetic', byPlayer: true });
          this.ctx.combat.damage(m, { amount: m.maxHealth * 0.08 + ks * 0.5 * m.ps, type: 'kinetic', source: m.lastHitBy, point: at, tags: ['impact'] });
        }
        if (m.avoidT <= 0 && Math.hypot(m.wish.x, m.wish.z) > 1) { m.stuckT += dt * 2; if (m.stuckT > 0.4) { m.avoid = (m.avoid || (m.id % 2 ? 1.2 : -1.2)); m.avoidT = 1.2; m.stuckT = 0; } }
      } else if (m.avoidT < -2) m.avoid = 0;
    }
    if (flying) { if (pos.y < g) pos.y = g; return; }
    if (!m.airborne) {
      if (g < pos.y - 1.5) { m.airborne = true; vel.y = 0; } else pos.y += (g - pos.y) * Math.min(1, dt * 20);
      if (Math.abs(g - pos.y) < 0.05) pos.y = g;
    } else if (pos.y <= g && vel.y <= 0) {
      const impact = -vel.y; pos.y = g; vel.y = 0; m.airborne = false;
      if (m.launched || m.def.fly) {
        m.launched = false; m.knock.multiplyScalar(0.3);
        if (impact > 12) {
          this.fx.burst('dust', pos, 1.5 + m.radius);
          if (m.alive) { m.downT = m.def.fly ? 2 : 0.7; if (impact > 20) this.ctx.combat.damage(m, { amount: (impact - 16) * 0.8 * m.ps, type: 'kinetic', source: m.lastHitBy, tags: ['impact', 'fall'] }); }
        }
      }
    }
  }

  private separate() {
    const L = this.list;
    for (let i = 0; i < L.length; i++) {
      const a = L[i]; if (!a.alive || a.held || a.far) continue;
      for (let j = i + 1; j < L.length; j++) {
        const b = L[j]; if (!b.alive || b.held) continue;
        const dx = b.position.x - a.position.x, dz = b.position.z - a.position.z, R = (a.radius + b.radius) * 1.05;
        if (Math.abs(dx) > R || Math.abs(dz) > R || Math.abs(a.position.y - b.position.y) > Math.max(a.height, b.height)) continue;
        const d = Math.hypot(dx, dz) || 0.01; if (d >= R) continue;
        const push = (R - d) * 0.5, wa = b.mass / (a.mass + b.mass);
        a.position.x -= (dx / d) * push * wa; a.position.z -= (dz / d) * push * wa; b.position.x += (dx / d) * push * (1 - wa); b.position.z += (dz / d) * push * (1 - wa);
      }
      const pl = this.ctx.player;
      if (pl && !a.run?.travel) { // don't stand inside the player
        const dx = a.position.x - pl.position.x, dz = a.position.z - pl.position.z, R = a.radius + pl.radius, d = Math.hypot(dx, dz);
        if (d < R && d > 0.01 && Math.abs(a.position.y - pl.position.y) < a.height) { a.position.x += (dx / d) * (R - d) * 0.5; a.position.z += (dz / d) * (R - d) * 0.5; }
      }
    }
  }

  private present(m: Monster, dt: number, camD: number) {
    m.object.position.copy(m.position); m.object.rotation.y = m.yaw;
    const body = m.model, an = m.anim; if (!body || !an) return;
    const size = Math.max(m.height, m.radius * 2);
    this.sph.center.set(m.position.x, m.position.y + m.height / 2, m.position.z); this.sph.radius = size * 1.6 + 1;
    const vis = camD < 400 + size * 30 && this.frustum.intersectsSphere(this.sph);
    body.root.visible = vis;
    const rel = camD / Math.max(1, size * 0.6);
    body.lodAt(rel);
    const u = body.u;
    m.fade = Math.min(1, m.fade + dt * 3); u.uFade.value = m.fade;
    m.flash = Math.max(0, m.flash - dt * 6); u.uFlash.value.set(1, 0.85, 0.75, m.flash * 0.5);
    if (!vis) return;
    const st = u.uStatus.value, k = Math.min(1, dt * 6);
    st.x += ((m.has('burn') ? 0.8 : 0) - st.x) * k; st.y += ((m.has('freeze') ? 1 : m.has('chill') ? 0.4 : 0) - st.y) * k; st.z = m.has('shock') ? 1 : 0;
    const au = u.uAura.value; const r = m.run;
    if (m.team === 'ally') au.set(0.2, 0.6, 1.4, 0.5);
    else if (r && !r.fired && r.target === this.ctx.player) au.set(1.6, 0.35, 0.1, 0.15 + 0.5 * (r.t / r.windup));
    else if (m.has('shield')) au.set(0.5, 0.6, 1.6, 0.5);
    else if (m.has('irradiated')) au.set(0.3, 1.4, 0.2, 0.4);
    else if (m.has('confuse') || m.has('fear')) au.set(0.9, 0.3, 1.4, 0.4);
    else if (m.enraged) au.set(1.2, 0.15, 0.05, 0.25 + 0.1 * Math.sin(this.time * 6));
    else if (m.elite) au.set(1.0, 0.65, 0.25, 0.18);
    else au.w = 0;
    if ((m.fxT -= dt) <= 0 && camD < 70) {
      m.fxT = 0.15;
      if (st.x > 0.3) this.fx.flame(m.center(_a), clamp(m.height * 0.45, 0.6, 2.5));
      if (st.z > 0) this.fx.sparks(m.center(_a), 3, 1.5, 2.5, 5);
      if (m.has('freeze') && Math.random() < 0.3) this.fx.puff(m.center(_a), m.radius, 'shard', 0.25);
    }
    // animation LOD
    m.animAcc += dt; const every = rel > 60 ? 0.1 : rel > 30 ? 0.05 : 0; if (m.animAcc < every) return;
    const I = m.inp; I.speed = m.launched ? 0 : Math.hypot(m.velocity.x, m.velocity.z); I.turn = m.turn; I.strafe = m.strafeAmt; I.vy = m.velocity.y; I.pose = m.pose(); I.enraged = m.enraged;
    if (r) {
      I.act = r.a.act;
      // map windup -> [0, .5], travel+recover -> [.5, 1]
      I.windup = 0.5; I.actT = r.t < r.windup ? (r.t / r.windup) * 0.5 : 0.5 + 0.5 * clamp((r.t - r.windup) / Math.max(0.01, r.total - r.windup), 0, 1);
      if (r.a.kind === 'leap' || r.a.kind === 'dive') I.act = 'leap';
    } else { I.act = 'none'; I.actT = 0; }
    const t = m.target;
    if (t) { I.lookYaw = wrap(yawTo(t.position.x - m.position.x, t.position.z - m.position.z) - m.yaw) * 0.8; I.lookPitch = Math.atan2(t.position.y + 1 - (m.position.y + m.height * 0.8), Math.max(2, flat(t.position, m.position))); }
    else { I.lookYaw = 0; I.lookPitch = 0; }
    an.update(m.animAcc, I); m.animAcc = 0;
  }

  private corpse(m: Monster, dt: number) {
    if (m.deadT === 0) this.ctx.entities.remove(m); // deferred so kill listeners still find it
    m.deadT += dt;
    const wasAir = m.airborne;
    if (m.airborne || m.knock.lengthSq() > 0.1 || m.position.y > m.groundY + 0.1) { m.wish.set(0, 0, 0); if (m.position.y > m.groundY + 0.1) m.airborne = true; m.launched = m.airborne; this.physics(m, dt); if (wasAir && !m.airborne) this.fx.burst('dust', m.position, 1.5 + m.radius); }
    if (!m.removed && m.deadT - dt < 0.7 && m.deadT >= 0.7 && m.def.mass > 1000) { this.fx.impact(m.position, m.radius * 2); this.sound('impact.heavy', m.position); this.shake(m.position, 0.4); }
    m.object.position.copy(m.position);
    const u = m.model?.u;
    if (u && m.anim) {
      m.flash = Math.max(0, m.flash - dt * 5); u.uFlash.value.w = m.flash * 0.5; u.uAura.value.w = 0; u.uFade.value = 1; u.uStatus.value.z = 0;
      const I = m.inp; I.speed = 0; I.act = 'none'; I.pose = 'normal'; I.turn = 0; I.vy = 0;
      if (m.deadT < 3) m.anim.update(dt, I);
      const left = m.corpseT - m.deadT;
      if (m.deathFx === 'shatter') {
        u.uStatus.value.y = 1;
        if (left <= 0) { const c = m.center(V()); this.fx.burst('shard', c, 2 + m.radius, 20, false); this.ctx.destruction?.debris(c, 'glass', 16, 8); this.sound('ice.shatter', c); }
      } else {
        const span = m.deathFx === 'dissolve' ? 1.8 : 1.2;
        if (left < span) {
          u.uStatus.value.w = clamp(1 - left / span, 0.001, 1);
          if (m.deathFx === 'dissolve' && Math.random() < 0.7) { const c = u.uDissolveCol.value; this.fx.embers(m.center(_a).setY(m.position.y + m.height * 0.3), c.r * 2, c.g * 2, c.b * 2, m.radius * 1.2); }
        }
      }
    }
    if (m.deadT >= m.corpseT) this.remove(m);
  }

  dispose() { this.despawn(); for (const o of this.off) o(); this.fx.dispose(); }
}
