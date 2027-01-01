import * as THREE from 'three';
import type { GameContext, SoundHandle } from '@/contracts';
import { BALL, BLAST, BLAZE, FLAME, Flames, Smoke, Sparks, type Env } from './particles';
import { Chunks, type FloorFn } from './chunks';
import type { Shared } from './materials';
import { clamp, R, rr, type Budget, type TypeLook } from './config';

type Light = { position: THREE.Vector3; intensity: number; release(): void };

export interface Fire {
  pos: THREE.Vector3; normal: THREE.Vector3; size: number; life: number; max: number; acc: number; smokeAcc: number;
  owner: number; light: Light | null; sound: SoundHandle | null; seed: number; floor: number;
}

const _c = new THREE.Color(), _c2 = new THREE.Color(), _v = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Vector3();
const FIRE = new THREE.Color(1.9, 1.15, 0.6), EMBER = new THREE.Color(6, 2.2, 0.5), SMOKE = new THREE.Color(0.03, 0.031, 0.034);

export class Fx {
  group = new THREE.Group();
  smoke: Smoke; flames: Flames; sparks: Sparks; chunks: Chunks;
  fires: Fire[] = [];
  camPos = new THREE.Vector3();
  private lastSound = new Map<string, number>();
  private shakeT = 0;
  trailColor = new THREE.Color(0.4, 0.37, 0.33);

  constructor(private ctx: GameContext, private sh: Shared, public env: Env, public B: Budget, private floorAt: FloorFn) {
    this.smoke = new Smoke(B.dust, sh, env);
    this.flames = new Flames(B.fire, sh, env);
    this.sparks = new Sparks(B.sparks, sh);
    this.chunks = new Chunks(sh, B.chunks, B.shards, B.shadows, floorAt);
    this.chunks.onTrail = (p, v, s) => {
      if (this.smoke.load > 0.6) return;
      this.smoke.add({ x: p.x, y: p.y, z: p.z, vx: v.x * 0.1, vy: v.y * 0.1, vz: v.z * 0.1, s0: s * 0.8, s1: s * 2.6, life: rr(1.2, 2.2), color: this.trailColor, alpha: 0.35, soft: true, drag: 2 });
    };
    this.chunks.onLand = (p, s, sp) => {
      if (this.smoke.load > 0.6 || R() < 0.5) return;
      this.smoke.add({ x: p.x, y: p.y + s * 0.3, z: p.z, vx: rr(-1, 1), vy: 0.6, vz: rr(-1, 1), s0: s, s1: s * 2 + Math.min(3, sp * 0.15), life: rr(1.5, 3), color: this.trailColor, alpha: 0.45, floor: p.y - s * 0.5 });
    };
    this.group.add(this.chunks.group, this.smoke.mesh, this.flames.mesh, this.sparks.mesh);
    this.group.name = 'destruction-fx';
  }

  /** Scale a count by quality, distance and current load. */
  n(count: number, p: THREE.Vector3) {
    const d = p.distanceTo(this.camPos);
    if (d > this.B.fxRange) return 0;
    const k = this.B.density * (d > 250 ? 0.6 : 1) * (this.smoke.load > 0.75 ? 0.5 : 1);
    const v = count * k;
    return Math.floor(v) + (R() < v % 1 ? 1 : 0);
  }

  /** 1 when the sun reaches p, lower in the shadow of buildings. */
  sunAt(p: THREE.Vector3) {
    const s = this.env.sunDir.value;
    if (s.y <= 0.02) return 1;
    try { return this.ctx.world.raycast(_v.copy(p), s, 250) ? 0.15 : 1; } catch { return 1; }
  }

  dustColor(base: THREE.ColorRepresentation, look: TypeLook | null, out = new THREE.Color()) {
    out.set(base);
    if (look && look.dustAmt > 0) out.lerp(_c2.set(look.dust), look.dustAmt);
    return out;
  }

  sound(name: string, at: THREE.Vector3, volume = 1, gap = 0.15) {
    const t = this.sh.time.value;
    if (t - (this.lastSound.get(name) ?? -9) < gap) return;
    this.lastSound.set(name, t);
    try { this.ctx.audio?.play(name, { at: at.clone(), volume }); } catch { /* optional */ }
  }

  shake(p: THREE.Vector3, amount: number, dur: number, range: number) {
    const d = p.distanceTo(this.camPos);
    const k = amount * clamp(1 - d / range, 0, 1);
    if (k < 0.03) return;
    const t = this.sh.time.value;
    if (t - this.shakeT < 0.25 && k < 0.5) return;
    this.shakeT = t;
    this.ctx.cam?.shake?.(Math.min(1, k), dur);
  }

  light(p: THREE.Vector3, color: THREE.ColorRepresentation, i: number, range: number, dur: number): Light | null {
    try { return this.ctx.render?.light?.(p, color, Math.min(4, i), Math.min(45, range), dur) ?? null; } catch { return null; }
  }

  /** Dust thrown off a surface. */
  burst(p: THREE.Vector3, n: THREE.Vector3, size: number, count: number, color: THREE.Color, o: { speed?: number; life?: number; alpha?: number; floor?: number; heat?: number } = {}) {
    const k = this.n(count, p);
    if (!k) return;
    const shade = this.sunAt(_q.copy(p).addScaledVector(n, 1.5));
    const sp = o.speed ?? 3 + size * 2.5, life = o.life ?? 2.5 + size * 0.8;
    for (let i = 0; i < k; i++) {
      const s = sp * rr(0.3, 1.3);
      _c.copy(color).multiplyScalar(rr(0.8, 1.15));
      this.smoke.add({
        x: p.x + n.x * size * 0.3 + rr(-0.5, 0.5) * size, y: p.y + n.y * size * 0.3 + rr(-0.5, 0.5) * size, z: p.z + n.z * size * 0.3 + rr(-0.5, 0.5) * size,
        vx: (n.x + rr(-0.7, 0.7)) * s, vy: (n.y + rr(-0.4, 0.6)) * s, vz: (n.z + rr(-0.7, 0.7)) * s,
        s0: size * rr(0.4, 0.7), s1: size * rr(1.1, 2.0), life: life * rr(0.7, 1.4), color: _c, alpha: (o.alpha ?? 0.75) * rr(0.7, 1),
        drag: rr(1.6, 2.6), rise: rr(0.1, 0.8), soft: i % 3 === 2, floor: o.floor, shade, heat: o.heat, delay: i * 0.012,
      });
    }
  }

  /** Low ring of dust racing outward over the ground. */
  surge(c: THREE.Vector3, radius: number, count: number, speed: number, size: number, color: THREE.Color, life = 8, dir?: THREE.Vector3) {
    const k = this.n(count, c);
    if (!k) return;
    const shade = Math.max(0.45, this.sunAt(_q.set(c.x, c.y + size * 2, c.z)));
    const lobes = 5 + ((R() * 4) | 0), ph = R() * 6.28;
    for (let i = 0; i < k; i++) {
      const a = R() * 6.283;
      // uneven front, as dust channels between obstacles
      const lobe = 0.75 + 0.35 * Math.sin(a * lobes * 0.5 + ph) + 0.15 * Math.sin(a * 3 + ph * 2);
      let dx = Math.cos(a), dz = Math.sin(a);
      if (dir) { dx = dx * 0.7 + dir.x * 0.8; dz = dz * 0.7 + dir.z * 0.8; }
      const layer = R();
      const core = i % 4 === 0;
      const s = speed * lobe * (core ? rr(0.3, 0.6) : rr(0.55, 1.2)), r0 = radius * rr(0.5, 1.0);
      const sz = size * (core ? rr(1.3, 1.8) : rr(0.55, 1.25));
      const lift = layer * layer;
      _c.copy(color).multiplyScalar(rr(0.85, 1.1) * (0.72 + 0.35 * lift));
      this.smoke.add({
        x: c.x + Math.cos(a) * r0, y: c.y + sz * (0.35 + lift * 0.9), z: c.z + Math.sin(a) * r0,
        vx: dx * s, vy: rr(0.3, 2) * (size / 8) * (0.5 + lift), vz: dz * s,
        s0: sz * 0.4, s1: sz * rr(1.3, 1.9), life: life * rr(0.7, 1.3), color: _c, alpha: core ? 0.7 : rr(0.8, 1),
        drag: rr(0.5, 0.9), rise: rr(0.2, 1.2) * (0.5 + lift), floor: c.y - sz * 0.15, shade: shade * (0.55 + 0.45 * lift), soft: core,
        spin: rr(-0.3, 0.3), wind: 0.7, fadeIn: 0.05, delay: rr(0, 0.4),
      });
    }
  }

  /** Tall billowing column. */
  plume(c: THREE.Vector3, radius: number, height: number, count: number, size: number, color: THREE.Color, life = 10) {
    const k = this.n(count, c);
    if (!k) return;
    for (let i = 0; i < k; i++) {
      const u = Math.pow(R(), 1.4), a = R() * 6.283, r = Math.sqrt(R()) * radius * (1.1 - u * 0.5), h = u * height;
      const core = i % 3 === 0;
      _c.copy(color).multiplyScalar(rr(0.85, 1.08) * (0.7 + 0.4 * u));
      const sz = size * (core ? rr(1.2, 1.7) : rr(0.6, 1.2));
      this.smoke.add({
        x: c.x + Math.cos(a) * r, y: c.y + h + sz * 0.4, z: c.z + Math.sin(a) * r,
        vx: Math.cos(a) * rr(1, 4) * (size / 8), vy: rr(2, 6) * (0.6 + size / 12), vz: Math.sin(a) * rr(1, 4) * (size / 8),
        s0: sz * 0.5, s1: sz * rr(1.3, 1.9), life: life * rr(0.7, 1.3), color: _c, alpha: core ? 0.65 : rr(0.75, 0.95),
        drag: 0.6, rise: rr(0.8, 2.5), floor: c.y - sz * 0.2, soft: core, shade: 0.4 + 0.6 * u, delay: rr(0, 0.8) + u * 0.6, wind: 1.1,
      });
    }
  }

  sparkBurst(p: THREE.Vector3, n: THREE.Vector3, count: number, speed: number, color: THREE.ColorRepresentation, floor = -1e4, gain = 5) {
    const k = this.n(count, p);
    _c.set(color).multiplyScalar(gain);
    for (let i = 0; i < k; i++) {
      const s = speed * rr(0.3, 1.3);
      this.sparks.add(p.x, p.y, p.z, (n.x + rr(-0.9, 0.9)) * s, (n.y + rr(-0.5, 1)) * s, (n.z + rr(-0.9, 0.9)) * s, _c, rr(0.012, 0.03) * (1 + speed * 0.03), rr(0.4, 1.4), 9.8, floor);
    }
  }

  explosion(p: THREE.Vector3, size: number, n?: THREE.Vector3) {
    if (p.distanceTo(this.camPos) > this.B.fxRange * 1.5) return;
    const k = size > 8 ? 3 : 1;
    for (let i = 0; i < k; i++) {
      const o = i ? size * 0.5 : 0;
      _v.copy(p); if (n) _v.addScaledVector(n, size * 0.4);
      this.flames.add(BLAST, _v.x + rr(-o, o), _v.y + rr(-o, o) * 0.6, _v.z + rr(-o, o), size * (i ? 0.7 : 1), 0, rr(1.6, 2.2) + size * 0.05, _c.setRGB(3.2, 2.4, 1.8), { grow: 0.5, vy: size * 0.4, delay: i * 0.12 });
    }
    this.light(_v.copy(p).addScaledVector(n ?? _d.set(0, 1, 0), 2), 0xff8a3a, 4, Math.min(45, size * 4 + 10), 0.9);
  }

  /** Type-specific flourish on impact. */
  typed(look: TypeLook, p: THREE.Vector3, n: THREE.Vector3, size: number, power: number, floor: number) {
    if (look.spark) this.sparkBurst(p, n, 10 + power, 6 + power * 0.25, look.spark, floor, look.index === 4 ? 1.5 : 5);
    if (look.index === 3) {
      const k = this.n(3 + power * 0.15, p);
      for (let i = 0; i < Math.min(k, 10); i++)
        this.flames.add(BALL, p.x + n.x * size * 0.4 + rr(-1, 1) * size * 0.5, p.y + n.y * size * 0.4 + rr(-1, 1) * size * 0.5, p.z + n.z * size * 0.4 + rr(-1, 1) * size * 0.5,
          size * rr(0.5, 0.9), 0, rr(0.5, 1.0), FIRE, { vx: n.x * 4, vy: n.y * 4 + 2, vz: n.z * 4, grow: 0.8 });
      this.light(_v.copy(p).addScaledVector(n, 1.5), 0xff7a2a, 3, 8 + size * 4, 0.6);
    } else if (look.glowAmt > 0.5 && power > 8) {
      this.light(_v.copy(p).addScaledVector(n, 1.5), look.glow, 2.5, 6 + size * 3, 0.5);
    }
  }

  // ------------------------------------------------------------ lingering fire
  ignite(p: THREE.Vector3, n: THREE.Vector3, size: number, life: number, owner = -1) {
    size = clamp(size, 0.6, 7);
    for (const f of this.fires) if (f.pos.distanceTo(p) < Math.max(f.size, size) * 1.2) {
      f.life = Math.max(f.life, life); f.max = Math.max(f.max, f.life); f.size = Math.min(7, Math.max(f.size, size) * 1.1); return f;
    }
    if (this.fires.length >= this.B.fires) {
      let w = 0;
      for (let i = 1; i < this.fires.length; i++) if (this.fires[i].life * this.fires[i].size < this.fires[w].life * this.fires[w].size) w = i;
      this.extinguish(this.fires[w]);
    }
    const f: Fire = { pos: p.clone(), normal: n.clone(), size, life, max: life, acc: 0, smokeAcc: R(), owner, light: null, sound: null, seed: R() * 100, floor: this.floorAt(p.x, p.z, p.y + 0.5) };
    this.fires.push(f);
    this.sound('fire.ignite', p, 0.6, 0.5);
    return f;
  }
  extinguish(f: Fire) {
    f.light?.release(); f.sound?.stop(1.5);
    const i = this.fires.indexOf(f); if (i >= 0) this.fires.splice(i, 1);
  }
  douse(p: THREE.Vector3, r: number) {
    for (const f of [...this.fires]) if (f.pos.distanceTo(p) < r + f.size) {
      this.burst(f.pos, _d.set(0, 1, 0), f.size, 6, _c.setRGB(0.7, 0.72, 0.75), { speed: 3 });
      this.extinguish(f);
    }
  }
  dropOwner(owner: number, test?: (f: Fire) => boolean) {
    for (const f of [...this.fires]) if (f.owner === owner && (!test || test(f))) this.extinguish(f);
  }

  update(dt: number, cam: THREE.Camera) {
    cam.getWorldPosition(this.camPos);
    const t = this.sh.time.value;
    // nearest fires get lights
    const sorted = this.fires.length > 1 ? [...this.fires].sort((a, b) => a.pos.distanceToSquared(this.camPos) - b.pos.distanceToSquared(this.camPos)) : this.fires;
    for (let i = 0; i < 4; i++) this.smoke.glowPos[i].y = -1e4;
    sorted.forEach((f, i) => {
      const want = i < this.B.lights && f.pos.distanceTo(this.camPos) < 200;
      if (want && !f.light) {
        f.light = this.light(_v.copy(f.pos).addScaledVector(f.normal, 1.2).setY(f.pos.y + f.size * 0.8), 0xff7a30, 2, Math.min(30, 8 + f.size * 4), Infinity);
        if (i === 0) try { f.sound = this.ctx.audio?.play('fire.burn', { at: f.pos.clone(), volume: 0.5, loop: true }) ?? null; } catch { /* optional */ }
      } else if (!want && f.light) { f.light.release(); f.light = null; f.sound?.stop(1); f.sound = null; }
      if (i < 4) { this.smoke.glowPos[i].set(f.pos.x, f.pos.y + f.size * 0.5, f.pos.z, f.size * 2.5 + 2); this.smoke.glowCol[i].set(0.5, 0.17, 0.04).multiplyScalar(Math.min(1, f.life / 5)); }
    });
    for (const f of [...this.fires]) {
      f.life -= dt;
      if (f.life <= 0) { this.extinguish(f); continue; }
      const age = f.max - f.life;
      const k = Math.min(1, age / 1.2 + 0.2) * Math.min(1, f.life / 6);
      if (f.light) f.light.intensity = (1.6 + f.size * 0.3) * k * (0.8 + 0.2 * Math.sin(t * 13 + f.seed) * Math.sin(t * 7.3 + f.seed * 2));
      const dist = f.pos.distanceTo(this.camPos);
      if (dist > this.B.fxRange) continue;
      const wall = Math.abs(f.normal.y) < 0.5;
      const s = f.size * (0.4 + 0.6 * k);
      f.acc += dt * (4 + f.size * 2.5) * Math.max(0.5, this.B.density) * (this.flames.load > 0.8 ? 0.4 : 1);
      while (f.acc >= 1) {
        f.acc -= 1;
        const a = rr(-1, 1) * f.size * 0.8, b = rr(-1, 1) * f.size * 0.8;
        const x = wall ? f.pos.x - f.normal.z * a + f.normal.x * rr(-0.6, 0.8) : f.pos.x + a;
        const z = wall ? f.pos.z + f.normal.x * a + f.normal.z * rr(-0.6, 0.8) : f.pos.z + b;
        const y = wall ? f.pos.y - 0.2 + Math.abs(b) * 0.3 : f.pos.y - 0.15;
        const h = Math.min(s * rr(1.4, 2.6) + 0.8, wall ? 5.5 : 12);
        if (R() < 0.25 && f.size > 1.5) this.flames.add(BLAZE, x, y, z, h * 0.6, h * 1.2, rr(0.9, 1.4), FIRE, { a: 0.8 * k + 0.2 });
        else this.flames.add(FLAME, x, y, z, h * 0.5, h * 1.7, rr(0.8, 1.5), FIRE, { vy: 0.6, vx: wall ? f.normal.x * 0.8 : 0, vz: wall ? f.normal.z * 0.8 : 0, a: 0.9 });
        if (R() < 0.5) this.sparks.add(x, y + h * 0.5, z, rr(-1, 1), rr(2, 5), rr(-1, 1), EMBER, rr(0.015, 0.035), rr(1.5, 3.5), -0.8);
      }
      f.smokeAcc += dt * (1.2 + f.size * 0.5) * Math.max(0.45, this.B.density);
      while (f.smokeAcc >= 1) {
        f.smokeAcc -= 1;
        const big = f.size;
        this.smoke.add({
          x: f.pos.x + f.normal.x * (wall ? 1.2 : 0) + rr(-0.4, 0.4) * big, y: f.pos.y + s * 2.2 + 1, z: f.pos.z + f.normal.z * (wall ? 1.2 : 0) + rr(-0.4, 0.4) * big,
          vx: f.normal.x * 1.2 + rr(-0.5, 0.5), vy: rr(3, 5) + big * 0.6, vz: f.normal.z * 1.2 + rr(-0.5, 0.5),
          s0: big * 0.5 + 0.4, s1: big * rr(2, 3.2) + 2.5, life: rr(6, 10) + big, color: _c.copy(SMOKE).multiplyScalar(rr(0.7, 1.8)), alpha: 0.75 * (0.4 + 0.6 * k),
          drag: 0.5, rise: 3 + big * 0.5, soft: R() < 0.4, wind: 1.2, fadeIn: 0.15, heat: 0.1, shade: 0.8,
        });
      }
    }
    this.chunks.update(dt);
    this.smoke.update(dt, cam);
    this.flames.update(dt);
    this.sparks.update(dt, t);
  }

  clear() {
    for (const f of [...this.fires]) this.extinguish(f);
    this.smoke.clear(); this.flames.clear(); this.sparks.clear(); this.chunks.clear();
  }
  dispose() { this.clear(); this.smoke.dispose(); this.flames.dispose(); this.sparks.dispose(); this.chunks.dispose(); this.group.removeFromParent(); }
}
