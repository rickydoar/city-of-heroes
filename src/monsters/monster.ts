import * as THREE from 'three';
import { powerScale, type DamageInfo, type DamageType, type Entity, type SpawnOpts, type StatusEffect, type StatusId, type Team } from '@/contracts';
import { BURST, monsterDamage, monsterHealth, softenBurst } from '@/core/balance';
import { Animator, type AnimInput, type Pose } from './anim';
import { CLIPS, ClipCreature, clipsLoaded, loadClips } from './clips';
import type { Decal } from './fx';
import { CREATURES, creatureLook } from './creatures';
import { LOOKS } from './looks';
import type { SkinUniforms } from './material';
import { CreatureModel, loadModel, loaded } from './model';
import type { Affix, Attack, Def, Variant } from './roster';
import type { Monsters } from './system';

const HARD_CC = new Set<string>(['stun', 'freeze', 'shock', 'lift', 'fear', 'confuse', 'root', 'knockdown']);
const _v = new THREE.Vector3(), _w = new THREE.Vector3();
let nextId = 5_000_000;
/** Elites of light creatures get a larger boost than elites of giants. */
const eliteHealth = (d: Def) => Math.max(2.8, 4.6 - d.cost * 0.3);
const frac = (m: number) => (m > 3 ? m / 100 : Math.max(0, m));

interface Body { root: THREE.Group; u: SkinUniforms; setLod(on: boolean): void; lodAt?(rel: number): void; socket(n: string, out: THREE.Vector3): THREE.Vector3; dispose(): void }
interface Driver { hit(x: number, z: number, s: number): void; die(kind: number): void; update(dt: number, I: AnimInput): void; onStep?: () => void; deathSide: number }
const clipped = (kind: string) => !!CLIPS[kind] && !CREATURES[kind];
export const preload = (kind: string): Promise<unknown> => (clipped(kind) ? loadClips(kind) : loadModel(kind));
export const isLoaded = (kind: string) => (clipped(kind) ? clipsLoaded.has(kind) : loaded.has(kind));

export interface Running { a: Attack; t: number; windup: number; total: number; fired: boolean; target: Entity; aim: THREE.Vector3; from: THREE.Vector3; dir: THREE.Vector3; decal?: Decal; tick: number; hitSet: Set<Entity>; travel: number }

export class Monster implements Entity {
  readonly id = nextId++;
  team: Team = 'monster';
  name: string; kind: string; level: number;
  position = new THREE.Vector3(); velocity = new THREE.Vector3();
  radius: number; height: number; mass: number;
  health: number; maxHealth: number; alive = true;
  object = new THREE.Group();
  tags: Set<string>;
  resist: Partial<Record<DamageType, number>>;
  statuses = new Map<StatusId, StatusEffect>();
  elite: boolean; group?: string; ambient = false;

  model?: Body; anim?: Driver;
  scale: number; ps: number; speed: number; attacks: Attack[]; variant?: Variant; affix?: Affix;
  yaw = Math.random() * 6.28; turn = 0;
  home = new THREE.Vector3(); goal: THREE.Vector3 | null = null; wander = new THREE.Vector3(); wanderT = 0;
  target: Entity | null = null; alerted = false; thinkT = Math.random() * 0.5;
  cds = new Map<string, number>(); gcd = 0.2 + Math.random() * 0.6; run: Running | null = null; hasToken = false; tokenOn?: Entity;
  held = false; heldBy?: Entity; airborne = false; launched = false; downT = 0; staggerT = 0; poise = 0;
  knock = new THREE.Vector3(); // external horizontal velocity
  ccImmune = 0; poiseLock = 0; burst = 0; launchLock = 0; shockLock = 0; convertT = 0; lifeT = Infinity; summoner?: Monster;
  slot = Math.random() * 6.28; strafe = Math.random() < 0.5 ? -1 : 1; strafeT = 0; dodgeT = 0;
  stuckT = 0; avoid = 0; avoidT = 0; lastPos = new THREE.Vector3();
  deadT = 0; removed = false; flash = 0; dotT = 0; fxT = 0; animAcc = 0; far = false; enraged = 0; lastHitBy?: Entity; wreckT = 3 + Math.random() * 5;
  fade = 0; groundY = 0; releasedT = 0; liftY = 0; deathFx = ''; corpseT = 6; strafeAmt = 0; wish = new THREE.Vector3();
  inp: AnimInput = { speed: 0, scale: 1, turn: 0, strafe: 0, lookYaw: 0, lookPitch: 0, act: 'none', actT: 0, windup: 0.5, pose: 'normal', vy: 0, enraged: 0 };

  constructor(public sys: Monsters, public def: Def, p: THREE.Vector3, o: SpawnOpts) {
    const r = () => sys.rand();
    this.kind = def.kind; this.level = Math.max(1, Math.round(o.level || 1)); this.elite = !!o.elite; this.group = o.group;
    this.ps = powerScale(this.level);
    const vs = (def.variants || []).filter((v) => this.level >= v.from);
    if (vs.length && r() < 0.6) this.variant = vs[Math.floor(r() * vs.length)];
    if (this.elite) this.affix = sys.pickAffix(def);
    this.name = (this.affix ? this.affix.name + ' ' : '') + (this.variant?.name ?? def.name);
    const grow = 1 + Math.min(0.25, Math.max(0, this.level - def.min) * 0.008);
    const k = grow * (this.variant?.scale ?? 1) * (this.elite ? 1.3 : 1) * (0.94 + r() * 0.12);
    this.scale = def.scale * k; this.radius = def.radius * k; this.height = def.height * k; this.mass = def.mass * k * k * k;
    this.maxHealth = this.health = Math.round(def.hp * this.ps * this.tuned(monsterHealth(this.level)) * (this.variant?.hp ?? 1) * (this.elite ? eliteHealth(def) * (this.affix?.hp ?? 1) : 1));
    this.speed = def.speed * (this.affix?.speed ?? 1) * (0.95 + r() * 0.1);
    this.resist = { ...(this.variant?.resist ?? def.resist), ...(this.affix?.resist ?? {}) };
    this.attacks = [...def.attacks]; if (this.variant?.extra) this.attacks.push(this.variant.extra); if (this.affix?.extra) this.attacks.push(this.affix.extra);
    this.tags = new Set(def.tags); this.tags.add(`tier${def.tier}`);
    if (this.elite) { this.tags.add('elite'); this.tags.add(this.affix!.id); }
    if (!def.anchored) this.tags.add('grabbable'); else this.tags.add('immovable');
    if (this.attacks.some((a) => a.air && a.range > 20)) this.tags.add('antiAir');
    this.position.copy(p); this.home.copy(p); this.wander.copy(p); this.lastPos.copy(p); this.groundY = p.y;
    if (o.target) this.goal = o.target.clone();
    this.alerted = !!o.alert;
    this.object.position.copy(p); this.object.name = `monster:${def.kind}`; this.object.userData.entity = this;
    for (const a of this.attacks) if (a.cd > 4) this.cds.set(a.id, a.cd * r() * 0.35);
    if (this.affix?.shield) this.statuses.set('shield', { id: 'shield', duration: 9999, magnitude: this.maxHealth * this.affix.shield });
    if (isLoaded(def.kind)) this.attach(); else preload(def.kind).then(() => { if (!this.removed) this.attach(); }).catch((e) => console.warn(e));
  }

  private attach() {
    const look = CREATURES[this.kind] ? creatureLook(this.def, loaded.get(this.kind)!.meta.look, this.variant, this.affix) : { ...LOOKS[this.kind], ...this.variant?.look, ...this.affix?.look };
    look.gain = (look.gain ?? 1) * (0.92 + Math.random() * 0.16);
    const ca = clipped(this.kind) ? clipsLoaded.get(this.kind) : undefined;
    if (ca) { const c = new ClipCreature(ca, look, this.sys.low); this.model = this.anim = c; }
    else { const m = new CreatureModel(loaded.get(this.kind)!, look, this.sys.low); this.model = m; this.anim = new Animator(m); }
    this.model.root.scale.setScalar(this.scale); this.object.add(this.model.root); this.inp.scale = this.scale;
    if (this.mass > 1500) this.anim.onStep = () => this.sys.footfall(this);
    if (!this.alive) this.anim.die(0);
  }

  /** Minions called by a boss get half the extra toughness, to keep boss fights near their old pace. */
  private tuned(x: number) { return this.group?.startsWith('boss-') ? 1 + (x - 1) * 0.5 : x; }
  get dmgMul() { return this.ps * this.tuned(monsterDamage(this.level)) * (this.elite ? (this.level < 25 ? 1.3 : 1.5) : 1) * (1 + this.enraged * 0.2); }
  center(out: THREE.Vector3) { return out.set(this.position.x, this.position.y + this.height * 0.55, this.position.z); }
  socket(n: string, out: THREE.Vector3) { return this.model ? this.model.socket(n, out) : this.center(out); }
  has(s: StatusId) { return this.statuses.has(s); }
  mag(s: StatusId) { return frac(this.statuses.get(s)?.magnitude ?? 0); }

  // ---------- Entity ----------
  takeDamage(info: DamageInfo): number {
    if (!this.alive || this.has('invulnerable')) return 0;
    const tags = info.tags || []; const dot = tags.includes('dot');
    let mult = this.resist[info.type] ?? 1;
    if (this.def.armor && !dot && info.source && !tags.includes('ultimate') && (info.type === 'physical' || info.type === 'kinetic' || info.type === 'energy')) {
      _v.subVectors(info.source.position, this.position).setY(0).normalize();
      const facing = -Math.sin(this.yaw) * _v.x - Math.cos(this.yaw) * _v.z;
      if (facing > 0.5 && this.downT <= 0 && !this.has('stun') && !this.has('freeze')) { mult *= this.def.armor; this.sys.onBlocked(this, info); }
      else if (facing < -0.3) mult *= 1.25;
    }
    if (this.downT > 0) mult *= 1.2;
    if (this.has('freeze') && (info.type === 'physical' || info.type === 'kinetic') && !dot) mult *= 1.3;
    let dealt = Math.max(0, info.amount * mult);
    if (info.source?.team === 'player' && this.team === 'monster' && !tags.includes('ultimate') && !tags.includes('execute') && !tags.includes('bossDeath')) {
      dealt = softenBurst(dealt, this.maxHealth, this.burst);
      this.burst = Math.min(BURST.free, this.burst + dealt / this.maxHealth);
    }
    this.health -= dealt;
    if (info.source && info.source !== this) { this.lastHitBy = info.source; this.sys.aggro(this, info.source); }
    const frac = dealt / this.maxHealth;
    if (!dot) {
      this.flash = Math.min(1, 0.4 + frac * 3);
      if (info.source) _v.subVectors(this.position, info.source.position).setY(0).normalize(); else _v.set(0, 0, 0);
      const c = Math.cos(this.yaw), s = Math.sin(this.yaw);
      this.anim?.hit(_v.x * c - _v.z * s, _v.x * s + _v.z * c, Math.min(1.2, 0.3 + frac * 4) * (this.mass > 2000 ? 0.5 : 1));
      this.sys.onHurt(this, info, _v, frac);
      const th = (this.def.thorns ?? 0) + (this.affix?.thorns ?? 0);
      if (th && info.source && tags.includes('melee') && !tags.includes('thorns')) this.sys.thorns(this, info.source, th);
      // poise: heavy hits interrupt
      this.poise += frac;
      const lim = this.elite || this.mass > 2000 ? 0.2 : 0.25;
      if (this.poise > lim && this.health > 0 && this.poiseLock <= 0) {
        this.poise = 0; this.staggerT = 0.4; this.poiseLock = this.elite ? 5 : 2.5;
        if (!this.elite || frac > 0.08) this.sys.interrupt(this);
      }
    }
    if (this.health <= 0) { this.health = 0; this.sys.kill(this, info); }
    return dealt;
  }
  heal(n: number) { if (this.alive) this.health = Math.min(this.maxHealth, this.health + n); }

  addStatus(s: StatusEffect) {
    if (!this.alive) return;
    let dur = s.duration, id = s.id;
    if (HARD_CC.has(id)) {
      if (id === 'lift' && this.def.anchored) { id = 'slow'; s = { ...s, id, magnitude: 0.4 }; }
      else {
        if (this.ccImmune > 0 && s.source?.team !== 'monster') return;
        if (id === 'shock') { if (this.shockLock > 0 || this.def.mass > 5000) return; dur = Math.min(dur, 0.6); this.shockLock = dur + 3; }
        else if (s.source?.team !== 'monster' && Number.isFinite(dur)) {
          if (this.statuses.has(id) && id !== 'lift') return; // control can't be refreshed while it lasts
          if (id === 'stun' || id === 'knockdown') dur = Math.min(dur, 2);
        }
        if (this.elite) dur *= 0.6; if (this.mass > 5000) dur *= 0.6;
        if (id === 'freeze' && (this.resist.cold ?? 1) < 0.7) dur *= 0.5;
      }
    }
    const cur = this.statuses.get(id);
    if (cur) { cur.duration = Math.max(cur.duration, dur); cur.magnitude = Math.max(cur.magnitude, s.magnitude); cur.source = s.source ?? cur.source; }
    else this.statuses.set(id, { ...s, duration: dur });
    if (id === 'stun' || id === 'freeze' || id === 'shock' || id === 'lift' || id === 'fear' || id === 'knockdown') this.sys.interrupt(this);
    if (id === 'knockdown') this.downT = Math.max(this.downT, dur);
    if (id === 'taunt' && s.source) { this.target = s.source; this.alerted = true; }
    if (id === 'confuse') this.target = null;
  }
  removeStatus(id: StatusId) {
    if (!this.statuses.delete(id)) return;
    if (HARD_CC.has(id) && id !== 'shock') {
      // After breaking free a monster gets a moment to act before it can be locked down again.
      this.ccImmune = this.elite || this.mass > 2000 ? 4 : id === 'root' ? 1.5 : 2.5;
    }
    if (id === 'lift') this.launched = true;
  }
  applyImpulse(v: THREE.Vector3) {
    if (this.held) return;
    if (this.releasedT > 0) { this.knock.set(v.x, 0, v.z); this.velocity.y = this.alive ? Math.min(v.y, 24) : v.y; this.releasedT = 0; return; } // thrown: honor the throw velocity
    let k = this.def.anchored && this.alive ? 0.05 : Math.min(1.3, Math.pow(100 / this.mass, 0.35));
    if (this.elite) k *= 0.7;
    // A monster committed to a swing holds its ground against light shoves.
    if (this.alive && this.run && !this.run.fired && this.poiseLock > 0) k *= 0.4;
    this.knock.x += v.x * k; this.knock.z += v.z * k;
    // Survivors stay in the fight; only killing blows send bodies flying down the block.
    if (this.alive) this.knock.clampLength(0, 26);
    const up = this.alive && v.y > 0 ? Math.min(v.y * k, Math.max(0, 18 - Math.max(0, this.velocity.y))) : v.y * k;
    if (this.alive && this.launchLock > 0 && !this.launched) return;
    if (up > (this.alive ? 6.5 : 2.5) || (this.airborne && this.launched && up !== 0)) {
      this.velocity.y = Math.max(this.velocity.y, 0) + up; this.airborne = true; this.launched = true; this.launchLock = 3.5; this.sys.interrupt(this);
    } else if (Math.hypot(v.x, v.z) * k > 14 && this.mass < 2000) { this.velocity.y = 4; this.airborne = true; this.launched = true; this.launchLock = 3.5; this.sys.interrupt(this); }
  }
  setHeld(held: boolean, by?: Entity) {
    if (held === this.held) return;
    this.held = held; this.heldBy = held ? by : undefined;
    if (held) {
      this.sys.interrupt(this); this.statuses.set('held', { id: 'held', duration: Infinity, magnitude: 1, source: by });
      this.velocity.set(0, 0, 0); this.knock.set(0, 0, 0); if (by) { this.lastHitBy = by; this.sys.aggro(this, by); }
    } else {
      this.statuses.delete('held'); this.airborne = true; this.launched = true; this.lastHitBy = by ?? this.lastHitBy;
      this.knock.set(this.velocity.x, 0, this.velocity.z); this.velocity.y = Math.min(this.velocity.y, 24); this.releasedT = 0.05;
    }
  }

  get disabled() { return this.held || this.downT > 0 || this.has('stun') || this.has('freeze') || this.has('shock') || this.has('lift'); }
  get moveMul() {
    if (this.has('root')) return 0;
    return Math.max(0.3, 1 - Math.min(0.7, Math.max(this.mag('slow'), this.mag('chill')))) * (1 + Math.min(2, this.mag('haste')));
  }
  pose(): Pose {
    if (this.has('freeze')) return 'frozen';
    if (this.held || this.has('lift')) return 'held';
    if (this.downT > 0) return 'down';
    if (this.launched && this.airborne) return 'air';
    if (this.has('shock')) return 'shock';
    if (this.has('stun') || this.staggerT > 0 || this.has('confuse') && !this.target) return 'stun';
    if (this.has('fear')) return 'fear';
    return 'normal';
  }
  forward(out = _w) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }
}
