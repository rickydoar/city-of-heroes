import type { HeroSocket, Player } from '@/contracts';
import type { K } from '../core';
import { v3, rnd, clamp, lerp, damp, smooth, yawOf, dirOf, angleDiff, flat, col, PAL, DUST, type V3, type Palette, type Trail } from '../fx';

export interface RunFlags { water?: boolean; wall?: boolean; wallSide?: boolean; airDash?: number; longJump?: boolean; instant?: boolean; brake?: boolean; topBonus?: number; drift?: boolean; glide?: boolean }

/** Super-speed sprint controller. Takes over only while sprinting. */
export class SpeedRun {
  active = false; speed = 0; heading = 0; charge = 0; // charge 0..1 momentum
  mode: 'ground' | 'air' | 'wall' | 'wallrun' | 'water' = 'ground';
  flags: RunFlags = {};
  pal: Palette = PAL.speed;
  boost = 1; // external multiplier
  wallN = v3(); airLeft = 0; airT = 0; wallT = 0; turn = 0;
  boomed = false; pivoted = false;
  onTick: ((dt: number, r: SpeedRun) => void)[] = [];
  onStart: ((r: SpeedRun) => void)[] = [];
  onStop: ((r: SpeedRun, speed: number) => void)[] = [];
  onLand: ((r: SpeedRun, impact: number) => void)[] = [];
  onBoom: ((r: SpeedRun) => void)[] = [];
  onJump: ((r: SpeedRun) => void)[] = [];
  private trails: Trail[] = [];
  private wish = v3(); private n = v3(); private ghostT = 0; private wasSprint = false; private grace = 0;
  private baseDist: number | null = null;
  forced = false; // harness/ability autopilot
  private resume = 0; private stopSpeed = 0;
  private yieldT = 0; private lastTick = 0;
  /** Engine extras, absent in stubs. */
  private get eng() { return this.k.p as Player & { sprinting?: boolean; drive?: unknown; canAct?: boolean }; }

  constructor(public k: K) {
    const count = Math.round(lerp(2, 6, k.m));
    const order: HeroSocket[] = ['footL', 'footR', 'handL', 'handR', 'chest', 'head'];
    for (let i = 0; i < count; i++) {
      const s = order[i], body = s === 'chest';
      const t = k.fx.trail({ follow: () => k.sock(s), width: body ? 0.5 : s === 'head' ? 0.06 : 0.05 + k.m * 0.03, life: lerp(0.12, 0.25, k.m) * (body ? 0.8 : 1), color: this.pal.mid, color2: this.pal.edge, hdr: body ? 0.35 : 1.1, style: body ? 'wind' : 'energy', minStep: 0.4 });
      t.intensity = 0; this.trails.push(t);
    }
    k.rt.onDispose(k.p.addOverride({ id: 'speed.run', priority: 10, update: (dt, p) => this.update(dt, p) }));
    k.rt.onDispose(() => { this.trails.forEach((t) => t.stop()); this.release(true); });
    // The engine clears `sprinting` while an override drives; restore it just before the kit picks a move.
    k.on('ability:cast', (e) => { if (e.abilityId === 'base.melee' && this.active) this.yieldT = 0.5; });
    k.run((dt) => {
      this.yieldT -= dt;
      if (!this.active) return;
      if (this.eng.sprinting !== undefined && (this.mode === 'ground')) this.eng.sprinting = true;
      if (k.now - this.lastTick > 0.25 || !this.k.p.alive) this.release(true); // preempted by another override
    });
  }
  setPalette(p: Palette) { this.pal = p; this.trails.forEach((t) => { t.c = col(p.mid); t.c2 = col(p.edge); }); }
  get top() { return (lerp(38, 95, this.k.m) + (this.flags.topBonus ?? 0)) * this.boost; }
  get frac() { return clamp(this.speed / this.top); }

  private floorAt(x: number, z: number, y: number) {
    const w = this.k.ctx.world; let f = this.k.fx.floor(x, z, y);
    if (this.flags.water && w.isWater(x, z) && f < w.seaLevel) f = w.seaLevel;
    return f;
  }
  overWater(p: V3) { const w = this.k.ctx.world; return w.isWater(p.x, p.z) && this.k.fx.floor(p.x, p.z, p.y + 1) < w.seaLevel - 0.2; }

  private engage(p: Player) {
    this.active = true; this.lastTick = this.k.now; this.charge = this.flags.instant ? 0.6 : 0; this.boomed = false;
    const hs = Math.hypot(p.velocity.x, p.velocity.z);
    this.speed = Math.max(hs, this.flags.instant ? this.top * 0.6 : 14);
    this.heading = hs > 3 ? yawOf(p.velocity) : yawOf(this.wish);
    this.mode = p.onGround ? 'ground' : 'air'; this.airLeft = this.flags.airDash ?? 0; this.airT = 0;
    if (this.baseDist === null && this.eng.sprinting === undefined) this.baseDist = this.k.ctx.cam.distance;
    const fx = this.k.fx;
    fx.dust(p.position, 6, 5, 0.7, { dir: dirOf(this.heading).negate(), spread: 0.6 });
    fx.fov(8, 0.5); fx.sound('speed.dash', p.position, 0.7);
    for (const f of this.onStart) f(this);
  }
  release(silent = false) {
    if (!this.active) return;
    const sp = this.speed; this.active = false;
    this.trails.forEach((t) => (t.intensity = 0));
    this.k.ctx.render?.fx.speedLines(0);
    if (this.baseDist !== null) { this.k.ctx.cam.setDistance(this.baseDist); this.baseDist = null; }
    if (this.eng.sprinting) this.eng.sprinting = false;
    if (this.mode === 'wall' || this.mode === 'wallrun') this.mode = 'air';
    if (!silent) for (const f of this.onStop) f(this, sp);
  }

  update(dt: number, p: Player): boolean {
    const k = this.k, inp = k.ctx.input;
    if (dt <= 0) return this.active;
    if (p.flying || !p.alive || p.controlEnabled === false || this.eng.canAct === false) { this.release(true); return false; }
    // Let the base kit perform attacks and dodges started mid-run.
    if (this.active && inp.pressed('dodge')) { k.ctx.kit.perform('dodge'); if (k.driving) return false; this.yieldT = 0.35; }
    if ((this.yieldT > 0 && (this.eng.drive || this.eng.sprinting === undefined)) || this.eng.drive) { if (this.active) { this.release(true); this.resume = 1; } return false; }
    this.lastTick = k.now; this.resume -= dt;
    p.wishDir(this.wish); this.wish.y = 0;
    const moving = this.wish.lengthSq() > 0.04;
    const sprint = (inp.enabled !== false && inp.down('sprint')) || this.forced;
    if (this.forced && !moving) dirOf(p.yaw, this.wish);
    const go = sprint && (moving || this.forced);
    if (!this.active) {
      const swimOut = this.flags.water && this.overWater(p.position) && p.position.y > k.ctx.world.seaLevel - 3;
      if (!go || (!p.onGround && !this.wasSprint && !swimOut && this.resume <= 0 && Math.hypot(p.velocity.x, p.velocity.z) < 12)) { this.wasSprint = sprint; return false; }
      if (!this.flags.water && this.overWater(p.position)) return false;
      this.engage(p);
      if (swimOut) { p.position.y = Math.max(p.position.y, k.ctx.world.seaLevel); this.mode = 'ground'; p.onGround = true; }
    }
    this.wasSprint = sprint;
    if (!go) {
      if (this.grace === 0) this.stopSpeed = this.speed;
      this.grace += dt;
      if (this.mode === 'air' && this.grace < 3 && this.speed > 15) { /* carry momentum through the air */ }
      else if (this.grace > 0.12) {
        const sp = (this.speed = Math.max(this.speed, this.stopSpeed)); this.release();
        p.velocity.multiplyScalar(this.flags.brake ? 0 : 0.35);
        if (sp > 25) { k.fx.dust(p.position, 8, 6, 0.8, { dir: dirOf(this.heading), spread: 0.7 }); k.fx.sparks(v3(p.position.x, p.position.y + 0.1, p.position.z), this.pal, 10, 8, { dir: dirOf(this.heading), spread: 0.5 }); }
        return false;
      }
    } else this.grace = 0;

    // momentum
    const top = this.top;
    if (go) {
      this.charge = Math.min(1, this.charge + dt / lerp(2.6, 1.8, k.m) * (this.flags.instant ? 2 : 1));
      const target = lerp(Math.min(22, top), top, smooth(0, 1, this.charge));
      this.speed = damp(this.speed, target, this.speed < target ? 3.5 : 1.5, dt);
    } else this.speed = damp(this.speed, 0, this.mode === 'air' ? 0.15 : 4, dt);

    // steering: tight at low speed, sweeping at top speed
    if (moving || this.forced) {
      const want = yawOf(this.wish); const d = angleDiff(this.heading, want);
      const rate = lerp(11, this.flags.drift ? 7 : 4.2, this.frac);
      if (Math.abs(d) > 2.4 && this.mode === 'ground') { // pivot
        if (this.speed > 30) { k.fx.dust(p.position, 8, 7, 0.8); k.fx.sparks(p.position, this.pal, 12, 10); }
        this.heading = want; this.pivoted = true; if (!this.flags.drift) { this.speed *= 0.45; this.charge *= 0.4; }
      } else {
        const st = clamp(d, -rate * dt, rate * dt);
        this.heading += Math.abs(d) < 0.02 ? d : st * clamp(Math.abs(d) * 4, 0.25, 1);
        this.turn = damp(this.turn, clamp(d * 2, -1, 1), 8, dt);
      }
    }
    const dir = dirOf(this.heading);
    const jump = inp.pressed('jump');
    const pos = p.position, vel = p.velocity;

    if (this.mode === 'wall') this.climb(dt, p, jump);
    else {
      if (jump) {
        if (this.mode === 'ground' || this.mode === 'water') {
          vel.y = (p.locomotion.jumpSpeed || 9) * (this.flags.longJump ? 1.5 : 1.15) + this.speed * 0.06;
          this.mode = 'air'; this.airT = 0; p.onGround = false; k.anim('jump', 0.4);
          k.fx.dustRing(pos, 3, 8, 0.6);
          for (const f of this.onJump) f(this);
        } else if (this.mode === 'wallrun') {
          this.heading = yawOf(dir.clone().addScaledVector(this.wallN, 0.9)); vel.y = 11; this.mode = 'air'; this.airT = 0; this.wallT = -0.4;
        } else if (this.airLeft > 0) {
          this.airLeft--; vel.y = 7; this.speed = Math.max(this.speed, top * 0.8); this.airT = 0;
          if (moving) this.heading = yawOf(this.wish);
          k.fx.wave(k.chest(), 4, 0.35); k.fx.ring(k.chest(), 3, this.pal, 0.3, { dir }); k.fx.fov(6, 0.3); k.fx.sound('whoosh', pos, 0.8, 1.4);
          k.mark('airStep'); k.anim('dash', 0.3);
        }
      }
      const d2 = dirOf(this.heading);
      if (this.mode === 'air') {
        this.airT += dt;
        const g = (p.locomotion.gravity || 22) * (this.flags.glide && inp.down('jump') && vel.y < 2 ? 0.25 : 1);
        if (this.flags.glide && inp.down('jump') && vel.y < 2) k.mark('glide');
        vel.y = Math.max(vel.y - Math.abs(g) * dt, -(p.locomotion.maxFallSpeed || 60));
      } else if (this.mode === 'wallrun') {
        this.wallT += dt; vel.y = damp(vel.y, this.wallT < 1.2 ? 1.5 : -6, 3, dt);
      } else { vel.y = 0; if (this.wallT < 0) this.wallT += dt; }
      if (this.mode === 'air' && this.wallT < 0) this.wallT += dt;

      // substepped collide-and-slide
      const dist = this.speed * dt; const steps = clamp(Math.ceil(dist / 0.8), 1, 12); const h = dt / steps;
      let hitWall = false;
      for (let i = 0; i < steps; i++) {
        pos.x += d2.x * this.speed * h; pos.z += d2.z * this.speed * h; pos.y += vel.y * h;
        this.n.set(0, 0, 0);
        const probe = v3(pos.x, pos.y + 0.5, pos.z);
        if (k.ctx.world.collide(probe, p.radius, Math.max(0.5, p.height - 0.5), this.n)) {
          pos.x = probe.x; pos.z = probe.z;
          if (this.n.lengthSq() < 1e-6) this.n.set(probe.x - pos.x, 0, probe.z - pos.z).normalize();
          if (this.n.lengthSq() > 0.1 && Math.abs(this.n.y) < 0.6) { hitWall = true; this.wallN.copy(flat(this.n)); }
        }
        const fl = this.floorAt(pos.x, pos.z, pos.y + 1.2);
        if (this.mode === 'ground' || this.mode === 'water') {
          if (fl < pos.y - 1.6 - this.speed * 0.02) { this.mode = 'air'; this.airT = 0; vel.y = Math.max(vel.y, 2); p.onGround = false; }
          else pos.y = fl > pos.y ? fl : damp(pos.y, fl, 30, h * 2);
        } else if (pos.y <= fl && vel.y <= 0) {
          const imp = -vel.y; pos.y = fl; vel.y = 0; this.mode = 'ground'; p.onGround = true; this.airLeft = this.flags.airDash ?? 0; this.wallT = 0;
          if (imp > 8) { k.fx.dustRing(pos, 3 + imp * 0.15, 10, 0.8); k.fx.shake(Math.min(0.4, imp / 60), 0.25); }
          if (this.eng.sprinting === undefined) k.ctx.events.emit('player:landed', { speed: imp, point: pos.clone() });
          for (const f of this.onLand) f(this, imp);
        }
        if (hitWall) break;
      }
      if (hitWall) {
        const into = -d2.dot(this.wallN);
        if (this.flags.wall && into > 0.6 && this.speed > 12) { this.mode = 'wall'; this.wallT = 0; p.onGround = false; k.mark('wallRun'); k.fx.dust(pos, 6, 5, 0.7); }
        else if (this.flags.wallSide && into > 0.05 && into <= 0.75 && this.wallT >= 0 && this.speed > 15) {
          if (this.mode !== 'wallrun') { this.mode = 'wallrun'; this.wallT = 0; vel.y = 6; p.onGround = false; k.mark('wallSide'); }
          const t = d2.clone().addScaledVector(this.wallN, into); this.heading = yawOf(t);
        } else {
          k.emit('speed.wallHit', pos.clone(), this.wallN.clone(), this.speed);
          const t = d2.clone().addScaledVector(this.wallN, Math.max(0, into));
          if (into > 0.85) { if (this.speed > 30) { k.fx.impact(k.chest(), this.pal, 1.5); k.wreck(k.chest().addScaledVector(d2, 1), 3, this.speed * 0.3, d2); } this.speed *= 0.2; this.charge = 0; }
          else { this.heading = yawOf(t); this.speed *= 1 - into * 0.5; }
        }
      } else if (this.mode === 'wallrun') {
        const probe = k.ctx.world.raycast(k.chest(), this.wallN.clone().negate(), p.radius + 1.2);
        if (!probe || this.wallT > 2.5) { this.mode = 'air'; this.wallT = -0.5; vel.y = 5; }
        else pos.addScaledVector(this.wallN, -(probe.dist - p.radius - 0.05) * 0.5);
      }
      if (this.mode === 'ground' || this.mode === 'water') {
        const wet = this.overWater(pos);
        if (wet && !this.flags.water) { this.release(); return false; }
        if (wet && this.mode !== 'water') k.mark('waterRun');
        this.mode = wet ? 'water' : 'ground'; p.onGround = true;
      }
      const d3 = dirOf(this.heading);
      vel.x = d3.x * this.speed; vel.z = d3.z * this.speed;
      p.yaw = this.heading;
    }

    p.avatar.setLocomotion(this.mode === 'air' ? (vel.y > 0 ? 'jump' : 'fall') : 'sprint', this.speed);
    this.feedback(dt, p);
    for (const f of this.onTick) f(dt, this);
    k.emit('speed.tick', dt, this);
    return true;
  }

  private climb(dt: number, p: Player, jump: boolean) {
    const k = this.k, pos = p.position; this.wallT += dt;
    const into = this.wallN.clone().negate();
    p.yaw = this.heading = yawOf(into);
    if (jump && this.wallT > 0.15) { this.heading = yawOf(this.wallN); this.mode = 'air'; p.velocity.set(this.wallN.x * 20, 14, this.wallN.z * 20); this.speed = 24; this.airT = 0; return; }
    const up = Math.max(18, this.speed * 0.7);
    // lateral steering along the wall
    const sideV = v3(-into.z, 0, into.x); const lat = k.ctx.input.move.x * 10;
    pos.y += up * dt; pos.addScaledVector(sideV, lat * dt);
    p.velocity.set(sideV.x * lat, up, sideV.z * lat);
    const hit = k.ctx.world.raycast(v3(pos.x, pos.y + 0.3, pos.z), into, p.radius + 2);
    if (hit) { this.wallN.copy(flat(hit.normal)); pos.addScaledVector(into, hit.dist - p.radius - 0.05); }
    else { // vault over the roof edge
      pos.addScaledVector(into, 1.5); const fl = k.fx.floor(pos.x, pos.z, pos.y + 3);
      if (fl > pos.y - 3) pos.y = Math.max(pos.y, fl);
      this.mode = 'air'; this.airT = 0; p.velocity.y = 9; this.speed = Math.max(16, this.speed * 0.6); k.anim('jump', 0.4);
    }
    if (this.wallT > 8) { this.mode = 'air'; }
    if (Math.random() < 0.5) k.fx.dust(pos, 0.6, 2, 0.5);
  }

  private feedback(dt: number, p: Player) {
    const k = this.k, fx = k.fx, f = this.frac, pos = p.position, dir = dirOf(this.heading);
    const vis = smooth(12, 40, this.speed);
    for (const t of this.trails) { t.intensity = vis; }
    fx.screen?.speedLines(smooth(20, 90, this.speed) * 0.9);
    if (this.baseDist !== null) k.ctx.cam.setDistance(this.baseDist + f * 1.8);
    if (this.eng.sprinting === undefined && k.cd('fovhold', 0.25)) fx.fov(4 + f * 12, 0.45); // the engine widens FOV with speed itself
    if (!this.boomed && this.speed > Math.min(60, this.top * 0.92) && this.top > 45) {
      this.boomed = true; sonicBoom(k, k.chest(), dir, 1 + k.m, this.pal);
      for (const b of this.onBoom) b(this);
      k.emit('speed.boom', this);
    }
    if (this.speed < this.top * 0.6) this.boomed = false;
    // ground interaction
    if (this.mode === 'ground') {
      const back = v3(-dir.x, 0.25, -dir.z);
      fx.dust(pos, dt * (10 + 25 * f), 3 + this.speed * 0.12, 0.35 + f * 0.5, { dir: back, spread: 0.6, life: [0.8, 1.8], alpha: 0.35, color: DUST });
      if (f > 0.5) fx.burst(pos, { n: dt * 30 * f, speed: [4, 10], dir: back, spread: 0.8, up: 0.6, size: [0.02, 0.05], spr: 'chip', smoke: true, color: 0x4a443e, grav: 18, drag: 0.5, grow: 1, alpha: 1, life: [0.5, 0.9] });
      if (f > 0.7 && k.m > 0.3) fx.sparks(v3(pos.x, pos.y + 0.05, pos.z), this.pal, dt * 40 * k.m, 10, { dir: back, spread: 0.5, up: 0.3 });
    } else if (this.mode === 'water') {
      for (const s of [-1, 1]) fx.burst(pos, { n: dt * 45, speed: [6, 14], dir: v3(-dir.x * 0.6 - dir.z * s, 0.9, -dir.z * 0.6 + dir.x * s).normalize(), spread: 0.3, size: [0.3, 0.7], grow: 3, smoke: true, spr: 'wisp', color: 0xe8eef2, alpha: 0.6, grav: 12, drag: 1, life: [0.6, 1.2] });
    }
    // air streaks rushing past
    const n = fx.n(dt * 50 * f);
    for (let i = 0; i < n; i++) {
      const a = rnd(0, 6.283), r = rnd(1.5, 7);
      fx.p({ x: pos.x + dir.x * 25 - dir.z * Math.cos(a) * r, y: pos.y + 1 + Math.abs(Math.sin(a)) * r * 0.7, z: pos.z + dir.z * 25 + dir.x * Math.cos(a) * r, vx: -dir.x * 30, vz: -dir.z * 30, life: 0.5, size: 0.012, size1: 0.012, stretch: 0.08, spr: 'streak', color: 0xfff4e6, hdr: 0.5, alpha: 0.35 });
    }
    this.ghostT -= dt;
    if (this.ghostT <= 0 && f > 0.55 && k.m > 0.15) { this.ghostT = lerp(0.16, 0.07, k.m); fx.ghost(p.avatar.object, { color: this.pal.mid, life: 0.22 + k.m * 0.15, alpha: 0.35, hdr: 1.4 }); }
  }
}

export function sonicBoom(k: K, at: V3, dir: V3, s: number, pal: Palette = PAL.speed) {
  const fx = k.fx;
  fx.wave(at, 7 * s, 0.6, 1.3);
  fx.shell('cone', at.clone().addScaledVector(dir, 2), { dir: dir.clone().negate(), size: [2 * s, 3 * s], size1: [6 * s, 7 * s], life: 0.45, smoke: true, color: 0xf0f0f0, color2: 0xb8bcc0, alpha: 0.7 });
  for (let i = 0; i < 3; i++) fx.ring(at.clone().addScaledVector(dir, -i * 2.5), (4 + i * 2) * s, pal, 0.4 + i * 0.1, { dir, hdr: 1.2, delay: i * 0.04 });
  fx.vapor(at, 24 * s, 16 * s, 1.2 * s, { life: [0.5, 1] });
  const g = fx.ground(at); if (at.y - g.y < 6) fx.dustRing(g, 8 * s, 24, 1.3 * s);
  fx.shake(0.35 * s, 0.4); fx.fov(14, 0.6); fx.screen?.shockwave(at, 0.8, 0.6, 12 * s); fx.screen?.chromatic(0.5, 0.4);
  fx.sound('flight.sonicboom', at, 0.8); fx.sound('explosion.large', at, 0.5, 1.4);
}
