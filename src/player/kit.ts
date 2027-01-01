import * as THREE from 'three';
import { powerScale, type AbilityDef, type BaseKit, type BaseKitModifier, type BaseKitStats, type BaseMove, type BaseMoveEvent, type DamageInfo, type DamageType, type Entity, type GameContext, type HeroAnim, type Player, type Prop, type Vec3 } from '@/contracts';
import type { Sparks } from '@/core/sparks';
import { clamp, damp, reportError, yawOf } from '@/core/util';
import type { Drive, MoveHooks, PlayerController } from './player';

export const BASE_STATS: Readonly<BaseKitStats> = {
  meleeDamage: 1, meleeRange: 2.2, meleeArc: 1.0, meleeKnockback: 1, meleeSpeed: 1, meleeType: 'physical', meleeDestruction: 0,
  comboLength: 4, maxLiftMass: 60, grabRange: 2.5, throwSpeed: 1, throwDamage: 1, canGrabEnemies: false, maxGrabEnemyMass: 150,
};

export const TYPE_COLOR: Record<DamageType, number> = {
  physical: 0xffd9a0, kinetic: 0xfff0c0, force: 0xc080ff, fire: 0xff7020, cold: 0x80d0ff, electric: 0x80b0ff, energy: 0xffc040, shadow: 0x8040c0, radiation: 0x70ff40,
};

interface MoveDef { move: BaseMove; anim: HeroAnim; dmg: number; windup: number; recover: number; knock: number; lift: number; lunge: number; stop: number; shake: number; arc: number }

const CHAIN: MoveDef[] = [
  { move: 'punch', anim: 'punch', dmg: 9, windup: 0.08, recover: 0.24, knock: 2.5, lift: 0, lunge: 5, stop: 0.045, shake: 0.12, arc: 1 },
  { move: 'punch', anim: 'punchAlt', dmg: 9, windup: 0.08, recover: 0.24, knock: 2.5, lift: 0, lunge: 5, stop: 0.045, shake: 0.12, arc: 1 },
  { move: 'kick', anim: 'kick', dmg: 12, windup: 0.13, recover: 0.3, knock: 5, lift: 1, lunge: 6, stop: 0.06, shake: 0.2, arc: 1.2 },
  { move: 'punch', anim: 'uppercut', dmg: 11, windup: 0.11, recover: 0.28, knock: 2, lift: 7, lunge: 5, stop: 0.06, shake: 0.18, arc: 1 },
];
const FINISHER: MoveDef = { move: 'finisher', anim: 'kickSpin', dmg: 18, windup: 0.18, recover: 0.45, knock: 16, lift: 6, lunge: 8, stop: 0.11, shake: 0.4, arc: 1.8 };
const SPRINT: MoveDef = { move: 'sprintAttack', anim: 'kickFly', dmg: 15, windup: 0.12, recover: 0.38, knock: 14, lift: 5, lunge: 16, stop: 0.09, shake: 0.35, arc: 1.1 };
const AIR: MoveDef = { move: 'airAttack', anim: 'kickAir', dmg: 12, windup: 0.1, recover: 0.3, knock: 8, lift: 3, lunge: 10, stop: 0.07, shake: 0.25, arc: 1.3 };
const SLAM: MoveDef = { move: 'airAttack', anim: 'slam', dmg: 16, windup: 0.1, recover: 0.4, knock: 9, lift: 7, lunge: 0, stop: 0.1, shake: 0.5, arc: 4 };

const svg = (d: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;

const isEntity = (o: Prop | Entity): o is Entity => 'team' in o && 'takeDamage' in o;

interface Swing { def: MoveDef; step: number; t: number; hit: boolean; target: Entity | null; dir: THREE.Vector3; speed: number; ext: number }
interface Thrown { e: Entity; vel: THREE.Vector3; dmg: DamageInfo; t: number; power: number }

export class Kit implements BaseKit, MoveHooks {
  stats: BaseKitStats = { ...BASE_STATS };
  abilities: AbilityDef[];
  private mods: BaseKitModifier[] = [];
  private swing: Swing | null = null;
  private combo = 0;
  private comboT = 0;
  private buffer = 0;
  private holdMelee = 0;
  private combatT = 0;
  private dodgeT = 0;
  private dodgeCd = 0;
  private airDodges = 0;
  private airHits = 0;
  private drive: Drive = { vel: new THREE.Vector3(), control: 0, vertical: false };
  private holding: Prop | Entity | null = null;
  private holdT = 0;
  private thrown: Thrown[] = [];
  private lastGrabFrame = -1;
  private throwCd = 0;
  private carryPos = new THREE.Vector3();
  /** Repeat melee while its slot is held. Off when the power system does that itself. */
  holdRepeat = true;
  private prompt = false;

  constructor(private ctx: GameContext, private p: PlayerController, private sparks: Sparks) {
    p.hooks = this;
    this.abilities = [
      {
        id: 'base.melee', name: 'Brawl', powerId: 'base', kind: 'instant', cooldown: 0.1, energy: 0, range: 3, preferredSlot: 'primary',
        description: 'Chain punches and kicks into a spinning finisher. Attack while sprinting to charge, or in the air to strike from above.',
        icon: svg('<path d="M7 11V7a1.5 1.5 0 0 1 3 0v3M10 10V6a1.5 1.5 0 0 1 3 0v4M13 10V6.5a1.5 1.5 0 0 1 3 0V10M16 10V8a1.5 1.5 0 0 1 3 0v5a7 7 0 0 1-7 7h-1a6 6 0 0 1-6-6v-2a2 2 0 0 1 4 0v1"/>'),
        activate: () => this.melee(),
      },
      {
        id: 'base.throw', name: 'Grab & Throw', powerId: 'base', kind: 'instant', cooldown: 0.25, energy: 0, range: 30, preferredSlot: 'secondary',
        description: 'Pick up a nearby object, then hurl it at your target.',
        icon: svg('<path d="M4 20c2-8 7-12 13-12"/><path d="M14 4l5 4-5 4"/><rect x="3" y="15" width="5" height="5" rx="1" transform="rotate(-15 5 17)"/>'),
        activate: () => this.grabOrThrow(),
      },
    ];
    ctx.events.on('player:died', () => this.reset());
    for (const k of ['ui:prompt', 'interact:prompt', 'interaction:prompt', 'prompt']) ctx.events.onAny(k, (e) => { this.prompt = !!e && (typeof e === 'string' || !!(e.text || e.label)); });
  }

  // ---------- Modifiers ----------
  addModifier(m: BaseKitModifier) {
    this.mods = [...this.mods.filter((x) => x.id !== m.id), m].sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
    this.recompute();
    return () => { this.mods = this.mods.filter((x) => x !== m); this.recompute(); };
  }
  /** Re-run stat hooks; call if a modifier's stats depend on changing state. */
  recompute() {
    const s = { ...BASE_STATS };
    for (let i = this.mods.length - 1; i >= 0; i--) {
      try { this.mods[i].stats?.(s); } catch (err) { reportError(`kit ${this.mods[i].id}`, err); }
    }
    s.comboLength = Math.max(1, Math.round(s.comboLength));
    s.meleeSpeed = clamp(s.meleeSpeed, 0.2, 8);
    if (s.meleeArc > Math.PI * 2) s.meleeArc = THREE.MathUtils.degToRad(s.meleeArc);
    Object.assign(this.stats, s);
    this.abilities[0].range = s.meleeRange;
  }
  private scaled(base: number) { return base * powerScale(this.p.level); }

  before(move: BaseMove, step: number, dir: Vec3, extra: Partial<BaseMoveEvent> = {}): BaseMoveEvent {
    const origin = extra.origin ?? this.p.position.clone();
    const damage: DamageInfo = extra.damage ?? { amount: this.scaled(10 * this.stats.meleeDamage), type: this.stats.meleeType, source: this.p, abilityId: `base.${move}`, tags: [move] };
    const e: BaseMoveEvent = { move, step, targets: [], prop: undefined, cancelled: false, ...extra, origin, dir: dir.clone(), damage };
    for (const m of this.mods) {
      if (!m.before) continue;
      try { m.before(e); } catch (err) { reportError(`kit ${m.id}.before`, err); }
    }
    return e;
  }
  after(e: BaseMoveEvent) {
    for (const m of this.mods) {
      if (!m.after) continue;
      try { m.after(e); } catch (err) { reportError(`kit ${m.id}.after`, err); }
    }
    this.ctx.events.emitAny('kit:move', e);
  }
  anim(move: BaseMove, step: number, fallback: HeroAnim): HeroAnim {
    for (const m of this.mods) {
      if (!m.anim) continue;
      try { const a = m.anim(move, step); if (a) return a; } catch (err) { reportError(`kit ${m.id}.anim`, err); }
    }
    return fallback;
  }

  held() { return this.holding; }
  perform(move: 'melee' | 'grabOrThrow' | 'dodge') {
    switch (move) {
      case 'melee': this.melee(); break;
      case 'grabOrThrow': this.grabOrThrow(); break;
      case 'dodge': this.dodge(); break;
      default: { const never: never = move; return never; }
    }
  }

  private reset() {
    this.drop();
    this.endDrive();
    this.swing = null; this.dodgeT = 0; this.buffer = 0; this.combo = 0;
  }
  private endDrive() {
    if (this.p.drive === this.drive) this.p.drive = null;
    this.drive.vertical = false; this.drive.face = undefined; this.drive.control = 0;
  }

  // ---------- Dodge ----------
  dodge() {
    const p = this.p;
    if (!p.canAct || this.dodgeCd > 0 || p.mantling || p.statuses.has('root')) return;
    const air = !p.onGround && !p.swimming;
    if (air && this.airDodges >= 1 && !p.flying) return;
    const dir = p.wishDir(new THREE.Vector3());
    const back = dir.lengthSq() < 0.01;
    if (back) p.forward(dir).negate();
    dir.normalize();
    const e = this.before('dodge', air ? 1 : 0, dir);
    this.swing = null; this.buffer = 0;
    this.endDrive();
    this.dodgeCd = 0.45;
    if (air) this.airDodges++;
    if (!e.cancelled) {
      this.dodgeT = 0.32;
      p.iframes = Math.max(p.iframes, 0.3);
      const sp = Math.max(17, p.locomotion.sprintSpeed * 1.45);
      this.drive.vel.copy(e.dir).setY(0).normalize().multiplyScalar(sp);
      this.drive.vertical = air;
      this.drive.face = back ? p.yaw : yawOf(e.dir.x, e.dir.z);
      p.drive = this.drive;
      p.avatar.play(this.anim('dodge', e.step, 'dodge'), { duration: 0.36 });
      this.ctx.cam.fovKick(4, 0.35);
      if (!air) this.sparks.puff(p.position, 5, 3, 0x8c847a, 0.35, 0.5);
    }
    this.after(e);
  }

  // ---------- Melee ----------
  private melee(): boolean {
    const p = this.p;
    if (!p.canAct || p.swimming || p.mantling) return false;
    if (this.holding) return this.grabOrThrow();
    if (this.swing || this.dodgeT > 0) { this.buffer = 0.3; return true; }
    this.startSwing();
    return true;
  }

  private startSwing() {
    const p = this.p, s = this.stats;
    const wish = p.wishDir(new THREE.Vector3());
    const camF = new THREE.Vector3(-Math.sin(this.ctx.cam.yaw), 0, -Math.cos(this.ctx.cam.yaw));
    const seek = wish.lengthSq() > 0.05 ? wish.clone().normalize() : camF;
    const height = p.position.y - p.floorAt(p.position.x, p.position.z, p.position.y + 0.5);
    const air = !p.onGround && (p.flying || height > 0.8);

    let def: MoveDef, step = this.combo;
    const reach = (s.meleeRange + 5) * p.scale;
    let target = p.findTarget(p.position, seek, reach * (p.sprinting ? 1.8 : 1), 1.1, true) ?? p.findTarget(p.position, seek, 2.5 * p.scale, Math.PI, true);
    if (target && Math.abs(target.position.y - p.position.y) > Math.max(4, target.height) + (air ? 6 : 0)) target = null;

    if (air) {
      const near = target && Math.abs(target.position.y - p.position.y) < 3.5;
      def = near || p.flying || height < 3 ? AIR : SLAM;
      if (def === AIR && this.airHits >= 3 && !p.flying) def = SLAM;
      step = def === SLAM ? 1 : 0;
      this.airHits++;
    } else if (p.sprinting && Math.hypot(p.velocity.x, p.velocity.z) > p.locomotion.runSpeed * 1.1) {
      def = SPRINT; step = 0; this.combo = 1;
    } else {
      const n = s.comboLength;
      step = this.combo % n;
      def = n > 1 && step === n - 1 ? FINISHER : CHAIN[step % CHAIN.length];
      this.combo = (step + 1) % n;
    }
    const dir = seek.clone();
    if (target && def !== SLAM) dir.set(target.position.x - p.position.x, 0, target.position.z - p.position.z).normalize();
    if (def === SLAM) target = null;
    const speed = s.meleeSpeed;
    this.swing = { def, step, t: 0, hit: false, target, dir, speed, ext: 0 };
    this.comboT = 0.9;
    this.drive.vel.set(0, 0, 0);
    this.drive.face = yawOf(dir.x, dir.z);
    this.drive.control = 0.1;
    this.drive.vertical = def === AIR || def === SLAM;
    p.drive = this.drive;
    // Stretch the clip so its strike (about a third in) meets the end of the windup.
    const anim = this.anim(def.move, step, def === SPRINT || def === AIR ? p.animOr(def.anim, 'kick') : def.anim);
    p.avatar.play(anim, { duration: Math.max(def.windup + def.recover, def.windup * 3) / speed, speed });
    this.ctx.events.emit('ability:cast', { abilityId: 'base.melee', powerId: 'base', point: p.position.clone() });
  }

  private stepSwing(dt: number) {
    const sw = this.swing!, p = this.p, d = sw.def;
    sw.t += dt * sw.speed;
    const windup = d.windup;
    let gap = Infinity;
    if (sw.target?.alive) {
      const dx = sw.target.position.x - p.position.x, dz = sw.target.position.z - p.position.z;
      const dist = Math.hypot(dx, dz);
      gap = dist - sw.target.radius - p.radius;
      if (!sw.hit && dist > 0.01) { sw.dir.set(dx / dist, 0, dz / dist); this.drive.face = yawOf(dx, dz); }
    }

    if (d === SLAM && !sw.hit) {
      if (sw.t < windup) { this.drive.vel.set(0, 3, 0); return; }
      this.drive.vel.set(sw.dir.x * 4, -45, sw.dir.z * 4);
      if (p.onGround || p.swimming || sw.t > 3 || p.activeOverride) { this.drive.vertical = false; this.drive.vel.set(0, 0, 0); sw.t = windup; this.resolve(sw); }
      return;
    }

    if (!sw.hit) {
      // Magnetism: close the gap during the windup.
      const left = Math.max(0.03, (windup - sw.t) / sw.speed);
      let v = d.lunge * p.scale;
      if (sw.target) v = clamp((gap - 0.5 * p.scale) / left, 0, (d === SPRINT ? 40 : 28) * p.scale);
      this.drive.vel.set(sw.dir.x * v, 0, sw.dir.z * v);
      if (d === AIR) this.drive.vel.y = sw.target ? clamp((sw.target.position.y - p.position.y) * 8, -15, 15) : 0.5;
      // Extend the lunge a little if the target is still out of reach.
      if (sw.t >= windup && sw.target && !p.activeOverride && gap > this.stats.meleeRange * 0.6 * p.scale && sw.ext < 0.15) {
        sw.ext += dt; sw.t = windup - 1e-3; return;
      }
      if (sw.t >= windup) this.resolve(sw);
    } else {
      const k = Math.exp(-14 * dt);
      this.drive.vel.multiplyScalar(k);
      if (d === AIR) { this.drive.vel.y = 0; if (sw.t > windup + 0.15) this.drive.vertical = false; }
      const rec = sw.t - windup;
      if (this.buffer > 0 && rec > d.recover * 0.55 && d !== FINISHER && d !== SLAM) {
        this.buffer = 0; this.swing = null; this.endDrive(); this.startSwing(); return;
      }
      if (rec > d.recover) {
        this.swing = null; this.endDrive();
        if (this.buffer > 0) { this.buffer = 0; this.startSwing(); }
      }
    }
  }

  private resolve(sw: Swing) {
    sw.hit = true;
    const p = this.p, s = this.stats, d = sw.def, ctx = this.ctx;
    const range = s.meleeRange * p.scale * (d === SLAM ? 2 : 1);
    const arc = Math.min(Math.PI, s.meleeArc * d.arc);
    const origin = p.position.clone(); origin.y += p.height * 0.6;
    const heavy = d === FINISHER || d === SPRINT || d === SLAM;
    const targets = ctx.entities.hostiles(p.team, origin, range).filter((e) => {
      if (e === sw.target) return true;
      const dx = e.position.x - p.position.x, dz = e.position.z - p.position.z, dist = Math.hypot(dx, dz);
      if (dist < e.radius + p.radius + 0.3) return true;
      return Math.acos(clamp((dx * sw.dir.x + dz * sw.dir.z) / dist, -1, 1)) <= arc + Math.atan(e.radius / dist);
    });
    const knock = new THREE.Vector3(sw.dir.x * d.knock, d.lift, sw.dir.z * d.knock).multiplyScalar(s.meleeKnockback);
    const damage: DamageInfo = { amount: this.scaled(d.dmg * s.meleeDamage), type: s.meleeType, source: p, abilityId: 'base.melee', knockback: knock, tags: ['melee', d.move] };
    const e = this.before(d.move, sw.step, sw.dir, { origin, targets, damage });
    const power = s.meleeDestruction * (heavy ? 1.5 : 1);
    // Ordinary blows stay readable; dust grows toward full size as melee becomes superhuman.
    const might = clamp(Math.max(power / 25, Math.log2(Math.max(1, s.meleeDamage)) / 3), 0, 1);

    if (!e.cancelled) {
      const kb = e.damage.knockback;
      e.targets.forEach((t, i) => {
        const point = t.position.clone(); point.y += Math.min(t.height * 0.6, p.height * 0.7);
        let k: Vec3 | undefined;
        if (kb) {
          const mag = Math.hypot(kb.x, kb.z);
          k = new THREE.Vector3(t.position.x - p.position.x, 0, t.position.z - p.position.z).normalize().lerp(e.dir, d === SLAM ? 0 : 0.5).normalize().multiplyScalar(mag);
          k.y = kb.y;
        }
        ctx.combat.damage(t, { ...e.damage, point, knockback: k });
        const dust = i < 2 ? (heavy ? 0.6 : 0.5) + might * (heavy ? 0.4 : 0.3) : 0;
        this.sparks.hit(point, e.dir, TYPE_COLOR[e.damage.type] ?? 0xffffff, heavy ? 1.6 : 0.9, e.damage.type !== 'physical', dust);
      });
      // Props in the arc get knocked around too.
      const hitAt = d === SLAM ? p.position.clone() : origin.clone().addScaledVector(e.dir, Math.min(range, 1.5 * p.scale) * 0.7);
      for (const pr of ctx.props.query(hitAt, d === SLAM ? range : range * 0.6)) {
        if (pr.held) continue;
        if (power <= 0) {
          // An ordinary blow shoves loose props aside. Launching them would arm them as projectiles.
          const shove = new THREE.Vector3(pr.position.x - p.position.x, 0, pr.position.z - p.position.z).normalize()
            .multiplyScalar(clamp(d.knock * 0.5, 2, 3.5) * clamp(s.meleeKnockback, 0.5, 1.5));
          pr.damage({ ...e.damage, amount: Math.min(e.damage.amount * 0.4, this.scaled(5)), point: pr.position.clone(), knockback: shove });
          continue;
        }
        pr.damage({ ...e.damage, point: pr.position.clone() });
        if (pr.mass <= s.maxLiftMass * 3 && pr.health > 0 && (!pr.anchored || power > 0)) {
          const v = new THREE.Vector3(pr.position.x - p.position.x, 0, pr.position.z - p.position.z).normalize().multiplyScalar(Math.max(6, d.knock) * s.meleeKnockback);
          v.y = 4;
          pr.launch(v, p, { ...e.damage, tags: ['thrown'] });
        }
      }
      if (power > 0) {
        const wall = d === SLAM ? null : ctx.world.raycast(origin, e.dir, range + 0.5);
        if (wall || d === SLAM || e.targets.length || power >= 20) {
          ctx.destruction.impact({ point: wall ? wall.point : hitAt, radius: Math.max(1.5, range * (heavy ? 1.2 : 0.7)) + power * 0.08, power: Math.min(100, power), type: e.damage.type, dir: e.dir.clone(), byPlayer: true });
        }
      }
      if (d === SLAM) {
        if (power > 0) {
          this.sparks.puff(p.position, 18, 9, 0x9a9088, 1);
          ctx.destruction.debris(p.position.clone(), ctx.world.surfaceAt(p.position.x, p.position.z), 16, 8);
        } else this.sparks.puff(p.position, 14, 8, 0x9a9088, 0.55, 0.6);
        ctx.render.fx.shockwave(p.position, 0.6, 0.4, range * 1.5);
      }
      if (e.targets.length || d === SLAM) {
        const weight = clamp(0.8 + Math.log2(Math.max(1, s.meleeDamage)) * 0.25, 0.8, 1.8);
        ctx.render.fx.hitStop(d.stop * weight);
        ctx.cam.shake(d.shake * weight, heavy ? 0.35 : 0.18);
        if (heavy) {
          ctx.cam.fovKick(-3, 0.3);
          ctx.render.fx.chromatic(0.4 * weight, 0.25);
          if (s.meleeDamage > 2 || power > 10) ctx.render.fx.shockwave(hitAt, 0.5 * weight, 0.35, 4 + power * 0.2);
        }
        if (e.damage.type !== 'physical') ctx.render.light(hitAt, TYPE_COLOR[e.damage.type], 3, 6, 0.2);
        if (heavy && e.targets.some((t) => !t.alive)) ctx.render.fx.slowMo(0.35, 0.25);
      }
    }
    this.after(e);
  }

  // ---------- Grab & throw ----------
  private findGrabbable(): Prop | Entity | null {
    const p = this.p, s = this.stats;
    const range = s.grabRange * p.scale;
    const c = p.position.clone(); c.y += p.height * 0.5;
    const { origin, dir } = p.aimRay();
    let best: Prop | Entity | null = null, bestScore = Infinity;
    const consider = (o: Prop | Entity, pos: Vec3, r: number, bias: number) => {
      const d = Math.max(0, pos.distanceTo(c) - r);
      if (d > range) return;
      const to = pos.clone().sub(origin).normalize();
      const score = d / range + (1 - to.dot(dir)) * 2 + bias;
      if (score < bestScore) { bestScore = score; best = o; }
    };
    for (const pr of this.ctx.props.query(c, range + 2, s.maxLiftMass)) if (!pr.held && pr.mass <= s.maxLiftMass && (!pr.anchored || s.maxLiftMass > BASE_STATS.maxLiftMass)) consider(pr, pr.position, pr.radius, 0);
    if (s.canGrabEnemies) {
      for (const e of this.ctx.entities.hostiles(p.team, c, range)) {
        if (e.mass > s.maxGrabEnemyMass || e.tags.has('boss') || e.tags.has('immovable') || e.statuses.has('held')) continue;
        consider(e, e.position.clone().setY(e.position.y + e.height / 2), e.radius, -0.5);
      }
    }
    return best;
  }

  private grabOrThrow(): boolean {
    const p = this.p;
    if (!p.canAct || this.throwCd > 0 || this.lastGrabFrame === this.ctx.time) return false;
    this.lastGrabFrame = this.ctx.time;
    return this.holding ? this.throwHeld() : this.grab();
  }

  private grab(): boolean {
    const p = this.p, s = this.stats;
    const o = this.findGrabbable();
    const { dir } = p.aimRay();
    const damage: DamageInfo = { amount: this.scaled(5 * s.throwDamage), type: 'physical', source: p, abilityId: 'base.throw', tags: ['grab'] };
    // Hooks run even with nothing in reach, so powers can supply something (rip up a slab, form ice).
    const e = this.before('grab', 0, dir, { prop: o && !isEntity(o) ? o : undefined, targets: o && isEntity(o) ? [o] : [], damage });
    const obj: Prop | Entity | null = e.prop ?? e.targets[0] ?? null;
    if (e.cancelled) { this.after(e); return true; }
    if (!obj) {
      this.ctx.events.emitAny('kit:grabFailed', {});
      return false;
    }
    this.swing = null; this.endDrive();
    this.holding = obj;
    this.holdT = 0;
    obj.setHeld(true, p);
    if (isEntity(obj)) obj.addStatus({ id: 'held', duration: Infinity, magnitude: 1, source: p });
    this.throwCd = 0.2;
    p.avatar.play(this.anim('grab', 0, 'lift'), { duration: 0.3 });
    p.avatar.play('carry', { hold: true });
    this.ctx.events.emit('ability:cast', { abilityId: 'base.throw', powerId: 'base', point: obj.position.clone() });
    this.after(e);
    return true;
  }

  private carryTarget(o: Prop | Entity, out: THREE.Vector3) {
    const p = this.p;
    const far = this.stats.grabRange > 8; // telekinetic hold floats ahead
    const big = o.radius > 0.9 * p.scale;
    if (far) {
      const yaw = this.ctx.cam.yaw;
      const dist = 3 * p.scale + o.radius * 1.5;
      out.set(p.position.x - Math.sin(yaw) * dist + Math.cos(yaw) * 1.2, p.position.y + p.height + o.radius * 0.5 + Math.sin(this.holdT * 2) * 0.1, p.position.z - Math.cos(yaw) * dist - Math.sin(yaw) * 1.2);
    } else if (big || isEntity(o)) {
      out.copy(p.position); out.y += p.height + (isEntity(o) ? 0.3 : o.radius * 0.8);
    } else {
      p.forward(out).multiplyScalar(p.radius + o.radius + 0.1).add(p.position);
      out.y += p.height * 0.7;
    }
    return out;
  }

  private release(): Prop | Entity | null {
    const o = this.holding;
    if (!o) return null;
    this.holding = null;
    this.p.moveScale = 1;
    this.p.avatar.stop('carry');
    if (isEntity(o)) o.removeStatus('held');
    return o;
  }
  drop() {
    const o = this.release();
    if (!o) return;
    o.setHeld(false);
    if (!isEntity(o)) o.launch(this.p.forward(new THREE.Vector3()).multiplyScalar(2), this.p);
  }

  private throwHeld(): boolean {
    const p = this.p, s = this.stats;
    const o = this.holding!;
    const aim: ReturnType<Player["aimPoint"]> = p.aimPoint(120);
    if (isEntity(o) && aim.entity === o) {
      // Aiming through the enemy being carried: throw it at someone else, or down into the street ahead.
      const flat = p.aimRay().dir.setY(0).normalize();
      aim.entity = this.ctx.entities.hostiles(p.team, p.position, 40).filter((e) => e !== o && e.position.clone().sub(p.position).setY(0).normalize().dot(flat) > 0.7)
        .sort((a, b) => a.position.distanceToSquared(p.position) - b.position.distanceToSquared(p.position))[0] ?? null;
      aim.point = aim.entity ? aim.entity.position.clone().setY(aim.entity.position.y + aim.entity.height * 0.55) : p.position.clone().addScaledVector(flat, 12);
      if (!aim.entity) aim.point.y = p.floorAt(aim.point.x, aim.point.z, p.position.y + 2);
    } else if (!aim.entity) {
      // Throws get wider assist, since the default camera pitch often passes over nearby enemies.
      const flat = p.aimRay().dir.setY(0).normalize();
      const t = p.findTarget(p.position, flat, 45, 0.3, true);
      if (t && t !== o && Math.abs(t.position.y - p.position.y) < 15) { aim.entity = t; aim.point = t.position.clone().setY(t.position.y + t.height * 0.55); }
    }
    const from = o.position.clone();
    if (isEntity(o)) from.y += o.height / 2;
    const speed = 30 * s.throwSpeed * clamp(1.15 - Math.log10(Math.max(10, o.mass)) * 0.06, 0.8, 1.1);
    const to = aim.point.clone().sub(from);
    const dist = Math.max(1, to.length());
    const dir = to.divideScalar(dist);
    const massF = clamp(0.8 + Math.log10(Math.max(10, o.mass) / 10) * 0.6, 0.8, 3);
    const damage: DamageInfo = { amount: this.scaled(16 * massF * s.throwDamage), type: 'physical', source: p, abilityId: 'base.throw', knockback: dir.clone().multiplyScalar(8 * massF).setY(4), tags: ['thrown', 'projectile'] };
    const e = this.before('throw', 0, dir, { origin: from, prop: isEntity(o) ? undefined : o, targets: isEntity(o) ? [o] : aim.entity ? [aim.entity] : [], damage });
    this.throwCd = 0.3;
    this.release();
    if (!e.cancelled) {
      const t = dist / speed;
      const vel = e.dir.clone().normalize().multiplyScalar(speed);
      vel.y += 0.5 * 9.81 * Math.min(t, 1.5); // lead the arc
      p.faceAim();
      p.avatar.play(this.anim('throw', 0, 'throw'), { duration: 0.4 });
      if (isEntity(o)) {
        this.thrown.push({ e: o, vel, dmg: e.damage, t: 0, power: Math.max(s.meleeDestruction, 4 * massF * s.throwDamage) });
      } else {
        o.setHeld(false);
        o.launch(vel, p, e.damage);
      }
      this.ctx.cam.fovKick(2 + massF * 2, 0.3);
      if (o.mass > 500) this.ctx.cam.shake(0.25, 0.25);
      this.ctx.events.emit('ability:cast', { abilityId: 'base.throw', powerId: 'base', point: from });
    } else if (isEntity(o) && !o.statuses.has('held')) {
      o.setHeld(false); // don't leave an enemy frozen unless the replacing hook re-held it
    }
    this.after(e);
    return true;
  }

  private stepThrown(dt: number) {
    for (let i = this.thrown.length - 1; i >= 0; i--) {
      const th = this.thrown[i], e = th.e, ctx = this.ctx;
      th.t += dt;
      th.vel.y -= 9.81 * dt;
      const c = e.position.clone(); c.y += e.height / 2;
      const len = th.vel.length() * dt;
      const dir = th.vel.clone().normalize();
      const wall = ctx.world.raycast(c, dir, len + e.radius);
      const other = ctx.entities.hostiles('player', c, e.radius + 0.4).filter((x) => x !== e);
      e.position.addScaledVector(th.vel, dt);
      const floor = this.p.floorAt(e.position.x, e.position.z, c.y);
      if (wall || other.length || e.position.y <= floor || th.t > 4 || !e.alive) {
        this.thrown.splice(i, 1);
        if (wall) e.position.copy(wall.point).addScaledVector(dir, -e.radius).setY(Math.max(floor, wall.point.y - e.height / 2));
        e.position.y = Math.max(e.position.y, this.p.floorAt(e.position.x, e.position.z, e.position.y + 1));
        e.setHeld(false);
        if (th.t > 4) continue;
        const at = e.position.clone(); at.y += e.height / 2;
        ctx.combat.damage(e, { ...th.dmg, point: at, knockback: undefined });
        for (const x of other) ctx.combat.damage(x, { ...th.dmg, point: at });
        ctx.destruction.impact({ point: at, radius: 2.5 + e.radius, power: Math.min(100, th.power), type: th.dmg.type, dir, byPlayer: true });
        this.sparks.hit(at, dir, TYPE_COLOR[th.dmg.type] ?? 0xffffff, 1.5, th.dmg.type !== 'physical', 0.6);
        this.sparks.puff(e.position, 10, 6, 0x8c847a, 0.5, 0.7);
        ctx.events.emitAny('kit:throwImpact', { entity: e, point: at, targets: other, damage: th.dmg });
      }
    }
  }

  private prompted() {
    const m = this.ctx.missions as any, g = this.ctx.game as any;
    if (this.prompt || g?.prompt) return true;
    const v = m && (typeof m.prompt === 'function' ? m.prompt() : m.prompt ?? m.interaction);
    return !!v && (typeof v === 'string' || !!v.text);
  }

  update(dt: number) {
    const p = this.p;
    if (dt <= 0) return;
    this.dodgeCd -= dt; this.throwCd -= dt; this.buffer -= dt;
    if (p.onGround) this.airDodges = this.airHits = 0;
    if (!this.swing && (this.comboT -= dt) <= 0) this.combo = 0;

    // F also grabs, unless a mission is offering an interaction on that key.
    if (this.ctx.input.pressed('interact') && p.canAct && (this.holding || !this.prompted())) this.grabOrThrow();

    // Holding the melee button keeps the chain going.
    if (this.holdRepeat && this.ctx.input.enabled && p.canAct && !this.holding) {
      const slot = this.ctx.powers?.slots?.().find((s) => s.ability?.id === 'base.melee');
      this.holdMelee = slot && this.ctx.input.down(slot.slot) ? this.holdMelee + dt : 0;
      if (this.holdMelee > 0.25) this.melee();
    }

    if (this.dodgeT > 0) {
      this.dodgeT -= dt;
      const k = Math.exp(-5 * dt);
      this.drive.vel.multiplyScalar(k);
      if (this.dodgeT <= 0) {
        this.endDrive();
        if (this.buffer > 0 && p.canAct) { this.buffer = 0; this.startSwing(); }
      }
    } else if (this.swing) {
      if (!p.canAct || p.drive !== this.drive) { this.swing = null; this.endDrive(); }
      else this.stepSwing(dt);
    }

    const o = this.holding;
    if (o) {
      const lost = isEntity(o) ? !o.alive : !o.held || o.health <= 0;
      if (lost || !p.alive || (isEntity(o) && this.holdT > 8)) {
        if (lost && !isEntity(o)) this.release(); else this.drop();
      } else {
        this.holdT += dt;
        this.carryTarget(o, this.carryPos);
        const k = 1 - Math.exp(-(this.holdT < 0.4 ? 14 : 30) * dt);
        o.position.lerp(this.carryPos, k);
        o.velocity.set(0, 0, 0);
        if (o.object && o.object.position !== o.position) o.object.position.copy(o.position);
        p.moveScale = this.stats.grabRange > 8 ? 1 : damp(p.moveScale, o.mass > this.stats.maxLiftMass * 0.5 ? 0.75 : 0.9, 10, dt);
      }
    }
    if (this.thrown.length) this.stepThrown(dt);
    this.combatT = this.swing?.target || this.holding ? 3 : this.combatT - dt;
    (this.ctx.cam as { combat?: number }).combat = this.combatT > 0 ? 1 : 0;
  }
}
