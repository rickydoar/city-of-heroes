import * as THREE from 'three';
import { powerScale, type BaseMove, type BaseMoveEvent, type DamageInfo, type Entity, type GameContext, type HeroAnim, type HeroAvatar, type LocomotionOverride, type LocomotionParams, type Player, type StatusEffect, type Vec3 } from '@/contracts';
import { isDisabled, speedFactor } from '@/core/combat';
import { BaseEntity, isHostile } from '@/core/entities';
import type { Bus } from '@/core/events';
import { clamp, damp, dampAngle, reportError, yawOf } from '@/core/util';
import type { Rig } from './camera';

export const BASE_LOCOMOTION: Readonly<LocomotionParams> = {
  runSpeed: 7, sprintSpeed: 11.5, jumpSpeed: 10.5, airJumps: 0, gravity: 26, airControl: 0.6,
  acceleration: 60, maxFallSpeed: 60, noFallDamage: false, canHover: false,
};

export interface MoveHooks {
  before(move: BaseMove, step: number, dir: Vec3, extra?: Partial<BaseMoveEvent>): BaseMoveEvent;
  after(e: BaseMoveEvent): void;
  anim(move: BaseMove, step: number, fallback: HeroAnim): HeroAnim;
  dodge(): void;
}

/** Movement driven by the base kit (lunges, dodges, dives). */
export interface Drive {
  vel: THREE.Vector3;
  /** 0..1 how much player input still steers. */
  control: number;
  vertical: boolean;
  face?: number;
}

const _w = new THREE.Vector3(), _n = new THREE.Vector3(), _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0), UP = new THREE.Vector3(0, 1, 0);

export class PlayerController extends BaseEntity implements Player {
  avatar: HeroAvatar;
  yaw = 0;
  onGround = true;
  flying = false;
  energy = 100;
  maxEnergy = 100;
  energyRegen = 12;
  locomotion: LocomotionParams = { ...BASE_LOCOMOTION };
  invulnerable = false;
  controlEnabled = true;

  swimming = false;
  sprinting = false;
  hooks!: MoveHooks;
  drive: Drive | null = null;
  /** Multiplier on ground speed from the kit (carrying, attacking). */
  moveScale = 1;
  iframes = 0;
  activeOverride: LocomotionOverride | null = null;
  lockTarget: Entity | null = null;
  autoRespawn = 8;
  /** True when a game module owns death and respawn. */
  managed = false;

  private overrides: LocomotionOverride[] = [];
  private coyote = 0;
  private jumpBuf = 0;
  private airJumpsUsed = 0;
  private airTime = 0;
  private landLag = 0;
  private faceT = 0;
  private knockT = 0;
  private sinceHurt = 10;
  private sinceSpend = 10;
  private deadT = 0;
  private mantle: { from: THREE.Vector3; to: THREE.Vector3; t: number; dur: number } | null = null;
  private lastSafe = new THREE.Vector3();
  private safeT = 0;
  private stepT = 0;
  private sprintEnd = 0;
  private baseScale = 1;
  private wallNormal = new THREE.Vector3();
  touchingWall = false;
  /** Extra push-out for the player only, such as tree trunks. */
  extraCollide: ((pos: THREE.Vector3, radius: number) => boolean) | null = null;

  constructor(private ctx: GameContext, avatar: HeroAvatar, private rig: Rig) {
    super({ team: 'player', name: 'Hero', kind: 'player', object: new THREE.Group(), radius: 0.38, height: 1.8, mass: 80, health: 100, tags: ['player'] });
    this.avatar = avatar;
    this.object.name = 'player';
    this.object.add(avatar.object);
    ctx.scene.add(this.object);
    // Keep collision size and camera in step with giant forms.
    const setScale = avatar.setScale.bind(avatar);
    avatar.setScale = (s: number) => {
      setScale(s);
      const k = clamp(s || 1, 0.2, 30);
      this.radius = 0.38 * k;
      this.height = 1.8 * k;
      rig.setDistance((rig.baseDistance / this.baseScale) * k);
      rig.scale = this.baseScale = k;
    };
  }

  get scale() { return this.baseScale; }
  private extraAnims: Set<string> | null = null;
  /** Use a more specific animation when the avatar lists it. */
  animOr(name: HeroAnim, fallback: HeroAnim): HeroAnim {
    this.extraAnims ??= new Set((this.avatar as { animations?: () => string[] }).animations?.() ?? []);
    return this.extraAnims.has(name) ? name : fallback;
  }
  get canAct() { return this.alive && this.controlEnabled && !this.held && !isDisabled(this); }
  get mantling() { return !!this.mantle; }

  // ---------- Entity ----------
  takeDamage(info: DamageInfo) {
    if (!this.alive || this.invulnerable) return 0;
    if (this.iframes > 0 && !info.tags?.includes('dot')) {
      this.ctx.events.emitAny('player:evaded', { info });
      return 0;
    }
    const dmg = super.takeDamage(info);
    if (dmg > 0) {
      this.sinceHurt = 0;
      const f = dmg / this.maxHealth;
      if (!info.tags?.includes('dot')) {
        this.avatar.flash(0xff3020, clamp(0.3 + f * 4, 0.3, 1));
        this.rig.shake(clamp(0.15 + f * 3, 0.15, 0.8), 0.3);
        const fx = this.ctx.render.fx as any;
        if ('hurt' in fx) fx.hurt = Math.min(1, fx.hurt + 0.25 + f * 4);
        if (f > 0.08) this.ctx.render.fx.chromatic(clamp(f * 5, 0.3, 1.2), 0.3);
        if (f > 0.05 && !this.drive && this.alive) this.avatar.play('hit', { duration: 0.3 });
      }
      if (!this.alive) this.die();
    }
    return dmg;
  }
  heal(amount: number) {
    super.heal(amount);
  }
  addStatus(s: StatusEffect) {
    if (this.invulnerable && s.source && s.source !== this) return;
    // Crowd control on the player is capped so fights stay playable.
    if (['stun', 'freeze', 'lift', 'held', 'root', 'fear'].includes(s.id) && s.source !== this) s = { ...s, duration: Math.min(s.duration, 2.5) };
    const had = s.id === 'shield' ? this.statuses.get('shield')?.magnitude ?? 0 : 0;
    super.addStatus(s);
    // Stacked shields top out at 60% of max health.
    if (s.id === 'shield') { const sh = this.statuses.get('shield')!; sh.magnitude = Math.min(sh.magnitude, Math.max(had, s.magnitude, this.maxHealth * 0.6)); }
  }
  applyImpulse(v: Vec3) {
    const k = clamp(Math.sqrt(80 / Math.max(this.mass, 1)), 0.1, 1.5);
    this.velocity.addScaledVector(v, k);
    const m = v.length() * k;
    if (m > 4) {
      this.knockT = clamp(m / 30, 0.15, 0.6);
      if (this.velocity.y > 1) this.onGround = false;
      this.mantle = null;
    }
  }
  setHeld(held: boolean, by?: Entity) {
    super.setHeld(held, by);
    this.mantle = null;
    if (!held) this.onGround = false;
  }

  private die() {
    this.alive = false;
    this.health = 0;
    this.deadT = 0;
    this.drive = null;
    this.mantle = null;
    this.statuses.clear();
    this.avatar.stop();
    this.avatar.play('dead', { hold: true });
    if (!this.managed) {
      this.ctx.render.fx.slowMo(0.3, 1.2);
      this.ctx.render.fx.desaturate(0.8, 3);
    }
    this.ctx.events.emit('player:died', {});
  }
  /** Bring the player back where they stand. */
  revive() {
    this.alive = true;
    this.health = Math.max(this.health, 1);
    this.held = false;
    this.deadT = 0;
    this.sinceHurt = 10;
    this.avatar.stop('dead');
    (this.ctx.events as Bus).revive?.(this);
  }
  respawn(p?: Vec3) {
    this.revive();
    this.health = this.maxHealth;
    this.energy = this.maxEnergy;
    this.statuses.clear();
    this.teleport(p ?? this.ctx.world.randomStreetPoint(this.lastSafe, 60) ?? this.ctx.world.startPoint);
    this.iframes = 2;
    this.ctx.events.emit('player:respawned', {});
  }
  setLevel(level: number) {
    const ratio = this.maxHealth > 0 ? this.health / this.maxHealth : 1;
    this.level = level;
    this.maxHealth = 100 * powerScale(level);
    if (this.alive) this.health = Math.max(1, this.maxHealth * ratio);
  }

  // ---------- Player API ----------
  addOverride(o: LocomotionOverride) {
    this.overrides = [...this.overrides.filter((x) => x.id !== o.id), o].sort((a, b) => b.priority - a.priority);
    return () => { this.overrides = this.overrides.filter((x) => x !== o); };
  }
  resetLocomotion() { Object.assign(this.locomotion, BASE_LOCOMOTION); }

  wishDir(out: Vec3 = new THREE.Vector3()) {
    if (!this.controlEnabled || !this.alive) return out.set(0, 0, 0);
    const { x, y } = this.ctx.input.move;
    const s = Math.sin(this.rig.yaw), c = Math.cos(this.rig.yaw);
    return out.set(c * x - s * y, 0, -s * x - c * y);
  }
  forward(out: Vec3 = new THREE.Vector3()) { return out.set(-Math.sin(this.yaw), 0, -Math.cos(this.yaw)); }

  aimRay() {
    const cam = this.ctx.camera;
    const dir = cam.getWorldDirection(new THREE.Vector3());
    // Start level with the player so nothing behind the hero is targeted.
    const skip = Math.max(0, _a.subVectors(this.position, cam.position).setY(this.position.y + this.height * 0.7 - cam.position.y).dot(dir));
    return { origin: cam.position.clone().addScaledVector(dir, skip), dir };
  }

  aimPoint(maxDist = 150) {
    const { origin, dir } = this.aimRay();
    const hostile = (e: Entity) => e.alive && isHostile(this.team, e.team);
    const wh = this.ctx.world.raycast(origin, dir, maxDist);
    const eh = this.ctx.entities.raycast(origin, dir, wh ? wh.dist : maxDist, hostile);
    if (eh) {
      this.lockTarget = eh.entity;
      return { point: eh.point, entity: eh.entity, normal: dir.clone().negate() };
    }
    const soft = this.findTarget(origin, dir, maxDist, 0.11);
    this.lockTarget = soft;
    if (soft) {
      const point = soft.position.clone();
      point.y += soft.height * 0.55;
      return { point, entity: soft, normal: dir.clone().negate() };
    }
    if (wh) return { point: wh.point.clone(), entity: null, normal: wh.normal.clone() };
    return { point: origin.addScaledVector(dir, maxDist), entity: null, normal: dir.negate() };
  }

  /** Best hostile inside a cone around dir, preferring small angles, short range and the previous lock. */
  findTarget(origin: Vec3, dir: Vec3, maxDist: number, cone: number, flat = false): Entity | null {
    let best: Entity | null = null, bestScore = Infinity;
    for (const e of this.ctx.entities.all()) {
      if (!e.alive || !isHostile(this.team, e.team) || e.statuses?.has('stealth')) continue;
      _b.set(e.position.x - origin.x, flat ? 0 : e.position.y + e.height * 0.55 - origin.y, e.position.z - origin.z);
      const d = _b.length();
      if (d - e.radius > maxDist || d < 1e-3) continue;
      const ang = Math.acos(clamp(_b.dot(dir) / d, -1, 1)) - Math.atan(e.radius / d);
      if (ang > cone) continue;
      const score = Math.max(0, ang) / cone + (d / maxDist) * (flat ? 1.5 : 0.6) - (e === this.lockTarget ? 0.25 : 0);
      if (score < bestScore) { bestScore = score; best = e; }
    }
    if (best && !flat) {
      _b.copy(best.position).setY(best.position.y + best.height * 0.55).sub(origin);
      const d = _b.length();
      const hit = this.ctx.world.raycast(origin, _b.divideScalar(d), d);
      if (hit && hit.dist < d - best.radius - 0.5) return null;
    }
    return best;
  }

  faceAim() {
    this.faceT = 0.6;
    const { dir } = this.aimRay();
    this.yaw = yawOf(dir.x, dir.z);
    this.object.rotation.y = this.yaw;
  }
  spendEnergy(n: number) {
    if (n <= 0) return true;
    if (this.energy < n) {
      this.ctx.events.emitAny('player:noEnergy', { needed: n });
      return false;
    }
    this.energy -= n;
    this.sinceSpend = 0;
    return true;
  }
  teleport(p: Vec3) {
    this.position.copy(p);
    this.velocity.set(0, 0, 0);
    this.mantle = null;
    this.drive = null;
    this.knockT = 0;
    const f = this.floorAt(p.x, p.z, p.y + 1);
    this.onGround = Math.abs(f - p.y) < 0.3;
    this.airTime = 0;
    this.rig.snap();
  }

  floorAt(x: number, z: number, y: number) {
    const f = this.ctx.world.floorHeight(x, z, y);
    return Number.isFinite(f) ? f : this.ctx.world.groundHeight(x, z);
  }

  // ---------- Collision ----------
  moveAndCollide(dt: number) {
    const v = this.velocity, p = this.position, world = this.ctx.world;
    const dist = v.length() * dt;
    const steps = clamp(Math.ceil(dist / Math.max(0.25, this.radius * 0.8)), 1, 24);
    const h = dt / steps;
    const stepUp = 0.5 * Math.max(1, this.baseScale);
    this.touchingWall = false;
    for (let i = 0; i < steps; i++) {
      const wasGround = this.onGround;
      const prevY = p.y, prevX = p.x, prevZ = p.z;
      p.addScaledVector(v, h);
      // Piers and quays have no side collision; keep swimmers out from under them.
      if (this.swimming && this.deckAbove(p.x + Math.sign(v.x) * 0.3, p.z + Math.sign(v.z) * 0.3) && !this.deckAbove(prevX, prevZ)) {
        p.x = prevX; p.z = prevZ; v.x = v.z = 0;
      }

      // Probe slightly above the feet so curbs and stairs don't read as walls.
      _c.set(p.x, p.y + stepUp, p.z);
      _n.set(0, 0, 0);
      const trunk = this.extraCollide?.(_c, this.radius) ?? false;
      if (world.collide(_c, this.radius, Math.max(0.2, this.height - stepUp), _n) || trunk) {
        if (_n.lengthSq() < 1e-6) _n.set(_c.x - p.x, 0, _c.z - p.z).normalize();
        p.x = _c.x; p.z = _c.z;
        if (_n.y < -0.5) { p.y = _c.y - stepUp; if (v.y > 0) v.y = 0; }
        else if (_n.y < 0.7) {
          this.touchingWall = true;
          this.wallNormal.set(_n.x, 0, _n.z).normalize();
          const into = v.x * this.wallNormal.x + v.z * this.wallNormal.z;
          if (into < 0) { v.x -= this.wallNormal.x * into; v.z -= this.wallNormal.z * into; }
        }
      }
      if (v.y > 0) {
        _c.set(p.x, prevY + this.height * 0.5, p.z);
        const up = world.raycast(_c, UP, this.height * 0.5 + v.y * h);
        if (up && up.surface !== 'water') { p.y = Math.min(p.y, up.point.y - this.height); v.y = 0; }
      }

      const floor = this.floorAt(p.x, p.z, Math.max(prevY, p.y) + stepUp);
      if (p.y <= floor) {
        p.y = floor;
        if (v.y <= 0) { this.landImpact = Math.max(this.landImpact, -v.y); v.y = 0; this.onGround = true; }
      } else if (wasGround && v.y <= 0.01 && p.y - floor < stepUp + Math.hypot(v.x, v.z) * h) {
        p.y = floor; // stick to downslopes and stairs
        v.y = 0;
      } else if (p.y - floor > 0.05) this.onGround = false;
    }
    const b = world.bounds;
    if (b) {
      p.x = clamp(p.x, b.minX + 1, b.maxX - 1);
      p.z = clamp(p.z, b.minZ + 1, b.maxZ - 1);
    }
  }
  private landImpact = 0;

  private separate() {
    for (const e of this.ctx.entities.query(this.position, this.radius + 0.5)) {
      if (e === this || !e.alive || e.team === 'civilian' || e.statuses?.has('held')) continue;
      if (e.position.y > this.position.y + this.height || e.position.y + e.height < this.position.y) continue;
      const dx = this.position.x - e.position.x, dz = this.position.z - e.position.z;
      const d = Math.hypot(dx, dz), min = (this.radius + e.radius) * 0.9;
      if (d >= min || d < 1e-4) continue;
      const push = (min - d) * clamp(e.mass / (e.mass + this.mass), 0.3, 1);
      this.position.x += (dx / d) * push;
      this.position.z += (dz / d) * push;
    }
  }

  // ---------- Frame ----------
  update(dt: number) {
    if (dt <= 0) { this.avatar.update(0); return; }
    const input = this.ctx.input;
    this.iframes -= dt;
    this.sinceHurt += dt;
    this.sinceSpend += dt;
    this.faceT -= dt;
    this.knockT -= dt;
    this.landLag -= dt;

    if (this.alive) {
      this.energy = Math.min(this.maxEnergy, this.energy + this.energyRegen * (this.sinceSpend > 0.6 ? 1 : 0.4) * dt);
      if (this.sinceHurt > 6 && this.health < this.maxHealth) super.heal(this.maxHealth * 0.025 * dt);
    } else {
      this.deadT += dt;
      if (this.health > 0 && this.deadT > 0.1) { this.revive(); this.ctx.events.emit('player:respawned', {}); }
      else if (this.autoRespawn > 0 && this.deadT > this.autoRespawn) this.respawn();
    }
    if (this.alive && this.deadT > 0) this.revive();

    const wasGround = this.onGround;
    const fallSpeed = -this.velocity.y;
    this.landImpact = 0;

    if (this.held) {
      this.avatar.setLocomotion('fall', 0);
    } else {
      let driven: LocomotionOverride | null = null;
      if (this.alive) {
        for (const o of this.overrides) {
          try { if (o.update(dt, this)) { driven = o; break; } } catch (err) { reportError(`override ${o.id}`, err); }
        }
      }
      if (driven) {
        this.mantle = null;
        this.swimming = false;
        this.jumpBuf = 0;
        if (this.sprinting) this.sprinting = false;
      } else {
        if (this.activeOverride && !this.onGround) this.airTime = 0.2;
        this.locomote(dt);
      }
      this.activeOverride = driven;
    }

    if (!wasGround && this.onGround && !this.held) this.land(Math.max(this.landImpact, fallSpeed));
    if (this.onGround) { this.airTime = 0; this.airJumpsUsed = 0; } else this.airTime += dt;

    if (!Number.isFinite(this.position.x + this.position.y + this.position.z) || this.position.y < this.ctx.world.seaLevel - 300) {
      this.teleport(this.lastSafe);
    }
    this.safeT -= dt;
    if (this.onGround && this.alive && this.safeT <= 0 && !this.ctx.world.isWater(this.position.x, this.position.z)) {
      this.lastSafe.copy(this.position);
      this.safeT = 1;
    }
    if (input.enabled && this.unstuck) { this.unstuck = false; this.teleport(this.ctx.world.randomStreetPoint(this.position, 30)); }

    this.object.rotation.y = this.yaw;
    this.object.updateMatrixWorld();
    this.avatar.update(dt);
  }
  unstuck = false;
  get airborneTime() { return this.airTime; }

  private locomote(dt: number) {
    const L = this.locomotion, input = this.ctx.input, v = this.velocity, p = this.position, world = this.ctx.world;
    const act = this.canAct;
    const wish = act && !this.statuses.has('root') ? this.wishDir(_w) : _w.set(0, 0, 0);
    const wishLen = wish.length();

    if (this.mantle) { this.stepMantle(dt); return; }

    // Water.
    const inWater = world.isWater(p.x, p.z);
    const swimY = world.seaLevel - 1.35 * this.baseScale;
    const deep = inWater && this.floorAt(p.x, p.z, p.y + 0.5) < swimY + 0.1;
    if (!this.swimming && deep && p.y < swimY + 0.15 && v.y <= 2) {
      this.swimming = true;
      this.onGround = false;
      if (v.y < -6) {
        this.ctx.destruction.debris(_a.set(p.x, world.seaLevel, p.z), 'water', 20, 6);
        this.ctx.audio.play('world.splash', { at: p });
      }
      this.ctx.events.emitAny('player:swim', { swimming: true });
    } else if (this.swimming && (!deep || p.y > swimY + 0.6)) {
      this.swimming = false;
      this.ctx.events.emitAny('player:swim', { swimming: false });
    }

    // Sprint.
    const wantSprint = act && input.down('sprint') && wishLen > 0.2 && !this.drive;
    if (!input.down('sprint') || (wishLen < 0.2 && this.onGround && !this.drive && !this.sprinting)) this.sprintResumable = false;
    if (!input.down('sprint')) this.sprintHooked = false;
    if (wantSprint && !this.sprinting && !this.sprintHooked && (this.onGround || this.swimming)) {
      if (this.sprintResumable) this.sprinting = true;
      else {
        const e = this.hooks.before('sprint', 0, wish);
        if (!e.cancelled) this.sprinting = this.sprintResumable = true;
        else this.sprintHooked = true; // replaced by a power; don't re-fire every frame
        this.hooks.after(e);
      }
    } else if (!wantSprint) {
      if (this.sprinting && (this.onGround || !act)) {
        this.sprintEnd += dt;
        if (this.sprintEnd > 0.12 || this.drive) this.sprinting = false;
      }
    }
    if (wantSprint) this.sprintEnd = 0;

    if (act && input.pressed('jump')) this.jumpBuf = 0.2; else this.jumpBuf -= dt;
    if (act && input.pressed('dodge')) this.hooks.dodge();

    const sf = speedFactor(this) * this.moveScale * (this.landLag > 0 ? 0.35 : 1);
    let speed = (this.sprinting ? L.sprintSpeed : L.runSpeed) * sf;
    if (this.swimming) speed *= 0.5;

    // Horizontal.
    const drive = this.drive;
    if (drive) {
      v.x = drive.vel.x + wish.x * speed * drive.control;
      v.z = drive.vel.z + wish.z * speed * drive.control;
      if (drive.vertical) v.y = drive.vel.y;
    } else {
      const tx = wish.x * speed, tz = wish.z * speed;
      let acc = L.acceleration * Math.max(1, speed / 12);
      if (this.onGround) {
        if (wishLen < 0.05) acc *= 0.9;
        else if (v.x * tx + v.z * tz < 0) acc *= 1.6; // snappy reversals
      } else if (this.swimming) acc *= 0.3;
      else {
        acc *= L.airControl;
        // Preserve momentum from launches and super jumps.
        const hs = Math.hypot(v.x, v.z);
        if (hs > speed && (wishLen < 0.05 || (v.x * wish.x + v.z * wish.z) / hs > 0.3)) acc *= wishLen < 0.05 ? 0.03 : 0.15;
      }
      if (this.knockT > 0) acc *= 0.1;
      const dx = tx - v.x, dz = tz - v.z, dl = Math.hypot(dx, dz), mx = acc * dt;
      if (dl <= mx) { v.x = tx; v.z = tz; } else { v.x += (dx / dl) * mx; v.z += (dz / dl) * mx; }
    }

    // Vertical.
    this.coyote = this.onGround ? 0.12 : this.coyote - dt;
    if (this.jumpBuf > 0 && act && !this.statuses.has('root')) {
      this.tryJump(this.coyote > 0 || this.swimming);
    }
    if (!(drive && drive.vertical)) {
      if (this.swimming) {
        v.y = damp(v.y, clamp((swimY - p.y) * 5, -4, 8), 10, dt);
        if (v.y > 0) this.onGround = false;
      } else if (this.statuses.has('lift')) {
        v.y = damp(v.y, p.y - this.floorAt(p.x, p.z, p.y) < 3 ? 4 : 0, 5, dt);
        this.onGround = false;
      } else if (L.canHover && !this.onGround && act && input.down('jump') && v.y < 1) {
        v.y = damp(v.y, input.down('descend') ? -6 : 0, 8, dt);
      } else if (!this.onGround || v.y > 0) {
        // Slightly heavier on the way down, lighter at the apex.
        const g = L.gravity * (v.y < -2 ? 1.25 : Math.abs(v.y) < 2 && input.down('jump') ? 0.7 : 1);
        v.y = Math.max(v.y - g * dt, -L.maxFallSpeed);
        if (this.cutJump && v.y > 0 && !input.down('jump') && L.jumpSpeed < 16) { v.y *= 0.6; this.cutJump = false; }
      }
    }
    if (v.y <= 0) this.cutJump = false;

    this.moveAndCollide(dt);
    this.separate();

    if (this.swimming) this.sinceSwim = 0; else this.sinceSwim += dt;
    if (this.sinceSwim < 0.8 && !this.onGround && !drive && act && wishLen > 0.3) this.tryClimbOut(wish);
    if (this.mantle) return;
    if (!this.onGround && !drive && act && wishLen > 0.3 && (this.touchingWall || this.swimming) && v.y < 8) this.tryMantle(wish);
    else if (this.onGround && this.sprinting && this.touchingWall && wishLen > 0.5) this.tryMantle(wish, 1.6);

    // Facing.
    const hs = Math.hypot(v.x, v.z);
    if (drive?.face !== undefined) this.yaw = dampAngle(this.yaw, drive.face, 30, dt);
    else if (this.faceT > 0) this.yaw = dampAngle(this.yaw, this.rig.yaw, 20, dt);
    else if (wishLen > 0.1 && this.knockT <= 0) this.yaw = dampAngle(this.yaw, yawOf(wish.x, wish.z), this.onGround ? 14 : 7, dt);

    // Animation.
    let anim: HeroAnim;
    if (!this.alive) anim = 'dead';
    else if (this.swimming) anim = 'swim';
    else if (!this.onGround && (this.airTime > 0.15 || v.y > 0)) anim = L.canHover && Math.abs(v.y) < 1 && input.down('jump') ? 'hover' : v.y > 0 ? this.hooks.anim('jump', this.airJumpsUsed, 'jump') : 'fall';
    else if (hs < 0.4) anim = 'idle';
    else if (hs < 3.2) anim = 'walk';
    else if (this.sprinting && hs > L.runSpeed * 1.05) anim = this.hooks.anim('sprint', 0, 'sprint');
    else anim = 'run';
    this.avatar.setLocomotion(anim, hs);

    if (this.onGround && hs > 2) {
      this.stepT -= dt * hs;
      if (this.stepT <= 0) {
        this.stepT = this.sprinting ? 2.6 : 2.1;
        this.ctx.events.emitAny('player:step', { point: p, surface: world.surfaceAt(p.x, p.z), speed: hs });
      }
    }
  }
  private cutJump = false;
  private sprintHooked = false;
  private sprintResumable = false;

  private tryJump(grounded: boolean) {
    const L = this.locomotion;
    const canAir = this.airJumpsUsed < L.airJumps;
    const step = grounded ? 0 : this.airJumpsUsed + 1;
    this.jumpBuf = 0;
    const dir = this.wishDir(new THREE.Vector3());
    if (dir.lengthSq() < 0.01) this.forward(dir);
    // Air presses without air jumps still reach hooks so flight can claim a double tap.
    const e = this.hooks.before('jump', step, dir.normalize(), { available: grounded || canAir } as any);
    if (!e.cancelled && (grounded || canAir)) {
      this.drive = null;
      this.velocity.y = L.jumpSpeed * (this.swimming ? 0.9 : 1);
      if (!grounded) {
        this.airJumpsUsed++;
        this.wishDir(_a);
        const hs = Math.max(Math.hypot(this.velocity.x, this.velocity.z), L.runSpeed);
        if (_a.lengthSq() > 0.01) { this.velocity.x = _a.x * hs; this.velocity.z = _a.z * hs; }
        this.avatar.play(this.hooks.anim('jump', step, 'jump'), { duration: 0.35 });
      }
      this.onGround = false;
      this.swimming = false;
      this.coyote = 0;
      this.landLag = 0;
      this.cutJump = true;
      this.ctx.events.emitAny('player:jumped', { step, point: this.position.clone() });
    }
    if (!grounded && !canAir && !e.cancelled) return;
    this.hooks.after(e);
  }

  private land(speed: number) {
    if (this.swimming || speed < 3 || this.drive?.vertical) return;
    const point = this.position.clone();
    this.ctx.events.emit('player:landed', { speed, point });
    if (!this.alive) return;
    const hard = speed > 24;
    const e = this.hooks.before('land', hard ? 1 : 0, DOWN, { speed } as any);
    if (!e.cancelled) {
      this.rig.landDip(clamp(speed * 0.18, 0.5, 6));
      if (hard) {
        this.avatar.play(this.hooks.anim('land', 1, 'landHard'), { duration: 0.55 });
        this.landLag = 0.4;
        this.rig.shake(clamp(speed / 60, 0.3, 0.8), 0.4);
        this.ctx.destruction.debris(point, this.ctx.world.surfaceAt(point.x, point.z), 14, 6);
        if (!this.locomotion.noFallDamage && speed > 34) {
          const f = clamp((speed - 34) / 60, 0, 0.6);
          this.ctx.combat.damage(this, { amount: f * this.maxHealth, type: 'physical', tags: ['fall'] });
        }
      } else if (speed > 9) {
        this.avatar.play(this.hooks.anim('land', 0, 'land'), { duration: 0.25 });
      }
    }
    this.hooks.after(e);
  }

  private sinceSwim = 9;
  private deckAbove(x: number, z: number) {
    const sea = this.ctx.world.seaLevel;
    return this.floorAt(x, z, sea + 8) > sea + 0.6 && this.ctx.world.groundHeight(x, z) < sea;
  }
  /** Haul out of the water onto a quay, pier or bank ahead. */
  private tryClimbOut(wish: Vec3) {
    const s = this.baseScale, p = this.position, world = this.ctx.world, sea = world.seaLevel;
    _a.set(wish.x, 0, wish.z).normalize();
    for (let d = 0.4; d <= 1.8 * s; d += 0.35) {
      const ex = p.x + _a.x * d, ez = p.z + _a.z * d;
      const edge = this.floorAt(ex, ez, sea + 8);
      if (edge < sea + 0.1) continue;
      if (edge - p.y < 0.5) return; // a gentle bank: walk out
      const tx = ex + _a.x * (this.radius + 0.4), tz = ez + _a.z * (this.radius + 0.4);
      const fy = this.floorAt(tx, tz, edge + 1);
      if (fy < sea) return;
      _c.set(tx, fy + 0.3, tz);
      if (world.collide(_c, this.radius * 0.8, this.height - 0.3)) return;
      this.startMantle(tx, fy, tz);
      return;
    }
  }
  private startMantle(tx: number, fy: number, tz: number) {
    const p = this.position;
    this.mantle = { from: p.clone(), to: new THREE.Vector3(tx, fy, tz), t: 0, dur: clamp(0.22 + (fy - p.y) * 0.08, 0.25, 0.6) };
    this.yaw = yawOf(_a.x, _a.z);
    this.swimming = false;
    this.sinceSwim = 9;
    this.avatar.play(this.animOr('mantle', 'jump'), { duration: this.mantle.dur });
    this.ctx.events.emitAny('player:mantled', { point: this.mantle.to.clone() });
  }

  private tryMantle(wish: Vec3, maxUp = 2.4) {
    const s = this.baseScale, p = this.position, world = this.ctx.world;
    _a.set(wish.x, 0, wish.z).normalize();
    if (this.touchingWall && _a.dot(this.wallNormal) > -0.4) return;
    const reach = this.radius + 0.6 * s;
    _c.set(p.x, p.y + 1.0 * s, p.z);
    const wall = world.raycast(_c, _a, reach + 0.4);
    if (!wall) return;
    const tx = wall.point.x + _a.x * (this.radius + 0.25), tz = wall.point.z + _a.z * (this.radius + 0.25);
    const top = p.y + maxUp * s + (this.swimming ? 1.5 : 0);
    const fy = this.floorAt(tx, tz, top);
    if (fy < p.y + 0.4 || fy > top - 0.01) return;
    _c.set(tx, fy + 0.3, tz);
    if (world.collide(_c, this.radius * 0.8, this.height - 0.3)) return;
    _c.set(p.x, p.y + this.height, p.z);
    if (world.raycast(_c, UP, fy - p.y + 0.2)) return;
    this.startMantle(tx, fy, tz);
  }
  private stepMantle(dt: number) {
    const m = this.mantle!;
    m.t += dt / m.dur;
    const t = Math.min(1, m.t);
    const up = 1 - Math.pow(1 - Math.min(1, t / 0.65), 2);
    const fw = clamp((t - 0.3) / 0.7, 0, 1);
    this.position.set(m.from.x + (m.to.x - m.from.x) * fw, m.from.y + (m.to.y - m.from.y + 0.05) * up, m.from.z + (m.to.z - m.from.z) * fw);
    this.avatar.setLocomotion('jump', 2);
    if (t >= 1) {
      this.position.copy(m.to);
      this.forward(this.velocity).multiplyScalar(this.locomotion.runSpeed * 0.6);
      this.mantle = null;
      this.onGround = true;
      this.landImpact = 0;
    }
  }
}
