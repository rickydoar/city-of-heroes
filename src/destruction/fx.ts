import * as THREE from 'three';
import type { GameContext, SoundHandle } from '@/contracts';
import { Calm } from '@/core/calm';
import { BALL, BLAST, FLAME, Flames, LICK, Smoke, Sparks, TONGUE, type Env } from './particles';
import { Chunks, type FloorFn } from './chunks';
import type { Shared } from './materials';
import { clamp, R, rr, type Budget, type TypeLook } from './config';

type Light = { position: THREE.Vector3; intensity: number; release(): void };

export interface Fire {
  pos: THREE.Vector3; normal: THREE.Vector3; size: number; life: number; max: number; acc: number; smokeAcc: number;
  owner: number; light: Light | null; sound: SoundHandle | null; seed: number; floor: number;
  /** Height of the opening above pos for fires inside a wall breach. */
  gap: number;
  /** Roots of tongues along the top of the opening: offset along the wall and height above pos. */
  lips?: [number, number][];
}

const _c = new THREE.Color(), _c2 = new THREE.Color(), _v = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Vector3();
const FIRE = 1.15, EMBER = new THREE.Color(6, 2.2, 0.5), SMOKE = new THREE.Color(0.03, 0.031, 0.034);

export class Fx {
  group = new THREE.Group();
  smoke: Smoke; flames: Flames; sparks: Sparks; chunks: Chunks;
  fires: Fire[] = [];
  camPos = new THREE.Vector3();
  calm: Calm;
  private lastSound = new Map<string, number>();
  private shakeT = 0;
  trailColor = new THREE.Color(0.4, 0.37, 0.33);

  constructor(private ctx: GameContext, private sh: Shared, public env: Env, public B: Budget, private floorAt: FloorFn) {
    this.smoke = new Smoke(B.dust, sh, env);
    this.flames = new Flames(B.fire, sh, env);
    this.sparks = new Sparks(B.sparks, sh);
    this.chunks = new Chunks(sh, B.chunks, B.shards, B.shadows, floorAt);
    this.calm = this.smoke.calm = this.flames.calm = this.chunks.calm = new Calm(ctx.events);
    this.chunks.cam = this.camPos;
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
    const sp = o.speed ?? 3 + size * 2.5, life = o.life ?? Math.min(5, 2 + size * 0.5);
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
    const big = size > 5 && life > 6;
    const shade = Math.max(big ? 0.7 : 0.45, this.sunAt(_q.set(c.x, c.y + size * 2, c.z)));
    const cloud = big ? this.smoke.cloud(c.x, c.y, c.z, radius + speed * 1.2, size * 2.5).id : 0;
    const ph = R() * 6.28;
    for (let i = 0; i < k; i++) {
      const a = ((i + R()) / k) * 6.283;
      const lobe = 0.85 + 0.2 * Math.sin(a * 3 + ph) + 0.1 * Math.sin(a * 7 + ph * 2);
      let dx = Math.cos(a), dz = Math.sin(a);
      if (dir) { dx = dx * 0.7 + dir.x * 0.8; dz = dz * 0.7 + dir.z * 0.8; }
      const lift = R() ** 2;
      if (big) {
        // Three interleaved layers: a wide binding haze, rolling masses, and billows riding the front.
        const role = i % 5;
        const haze = role === 0, front = role >= 3;
        const s = speed * lobe * (haze ? rr(0.3, 0.6) : front ? rr(0.8, 1.1) : rr(0.55, 0.9));
        const sz = size * (haze ? rr(1.2, 1.5) : front ? rr(0.65, 1.0) : rr(0.95, 1.3));
        const r0 = radius * rr(0.6, 1.0);
        _c.copy(color).multiplyScalar(rr(0.94, 1.05));
        this.smoke.add({
          x: c.x + Math.cos(a) * r0, y: c.y + sz * (haze ? 0.4 : 0.4 + lift * 0.6), z: c.z + Math.sin(a) * r0,
          vx: dx * s, vy: rr(0.2, 1.5) * (size / 10), vz: dz * s,
          s0: sz * 0.55, s1: sz * rr(1.3, 1.65), life: life * rr(0.8, 1.25), color: _c, alpha: haze ? 0.6 : 0.95,
          drag: rr(0.45, 0.65), rise: rr(0.2, 0.9), floor: c.y - sz * 0.2, shade, cloud,
          mass: !front, soft: false, aspect: haze ? 1.8 : front ? 1 : 1.35, spin: rr(-0.4, 0.4), wind: 0.6, fadeIn: 0.06, delay: rr(0, 0.5),
        });
        continue;
      }
      const core = i % 4 === 0;
      const s = speed * lobe * (core ? rr(0.3, 0.6) : rr(0.55, 1.2)), r0 = radius * rr(0.5, 1.0);
      const sz = size * (core ? rr(1.3, 1.8) : rr(0.55, 1.25));
      _c.copy(color).multiplyScalar(rr(0.85, 1.1) * (0.75 + 0.3 * lift));
      this.smoke.add({
        x: c.x + Math.cos(a) * r0, y: c.y + sz * (0.35 + lift * 0.9), z: c.z + Math.sin(a) * r0,
        vx: dx * s, vy: rr(0.3, 2) * (size / 8) * (0.5 + lift), vz: dz * s,
        s0: sz * 0.4, s1: sz * rr(1.3, 1.9), life: life * rr(0.7, 1.3), color: _c, alpha: core ? 0.7 : rr(0.8, 1),
        drag: rr(0.5, 0.9), rise: rr(0.2, 1.2) * (0.5 + lift), floor: c.y - sz * 0.15, shade: shade * (0.55 + 0.45 * lift), mass: core,
        spin: rr(-0.3, 0.3), wind: 0.7, fadeIn: 0.05, delay: rr(0, 0.4),
      });
    }
  }

  /** Send rolling fronts of dust down the open directions around c. */
  channel(c: THREE.Vector3, radius: number, reach: number, size: number, color: THREE.Color, life = 16) {
    if (!this.n(4, c)) return;
    const cl = this.smoke.cloud(c.x, c.y, c.z, radius + reach * 0.5, size * 2.5);
    const N = 24, open: number[] = [];
    for (let i = 0; i < N; i++) {
      const a = (i / N) * 6.283, dx = Math.cos(a), dz = Math.sin(a);
      let d = radius * 0.8;
      // step out of the source footprint, then measure free run
      let free = false, run = 0;
      for (; d < radius + reach; d += 6) {
        const blocked = this.smoke.obstacle(c.x + dx * d, c.z + dz * d) > c.y + 6;
        if (!blocked) { free = true; run = d; } else if (free) break;
      }
      open.push(run);
    }
    const order = open.map((v, i) => i).sort((a, b) => open[b] - open[a]);
    const picked: number[] = [];
    for (const i of order) {
      if (picked.length >= 5 || open[i] < radius + 20) break;
      if (picked.every((j) => Math.min(Math.abs(i - j), N - Math.abs(i - j)) >= 3)) picked.push(i);
    }
    for (const i of picked) {
      const a = (i / N) * 6.283, dx = Math.cos(a), dz = Math.sin(a);
      const dist = Math.min(reach, open[i] - radius * 0.5), drag = 0.35;
      const k = this.n(18, c);
      for (let j = 0; j < k; j++) {
        const lead = j / k, sp = dist * drag * (1.1 - lead * 0.8) * rr(0.9, 1.1);
        const side = rr(-1, 1) * size * (0.7 + lead * 0.6), sz = size * rr(0.9, 1.35) * (1 + lead * 0.5);
        _c.copy(color).multiplyScalar(rr(0.95, 1.05));
        this.smoke.add({
          x: c.x + dx * radius * 0.7 - dz * side, y: c.y + sz * rr(0.4, 0.9), z: c.z + dz * radius * 0.7 + dx * side,
          vx: dx * sp, vy: rr(0, 1), vz: dz * sp, s0: sz * 0.55, s1: sz * 1.5, life: life * rr(0.8, 1.2), color: _c, alpha: 0.95,
          drag, rise: rr(0.2, 0.8), floor: c.y - sz * 0.3, mass: j % 3 !== 0, aspect: j % 3 ? 1.4 : 1, cloud: cl.id, wind: 0.5, delay: 0.8 + lead * 2.5, fadeIn: 0.05,
        });
      }
    }
  }

  /** Tall billowing column. */
  plume(c: THREE.Vector3, radius: number, height: number, count: number, size: number, color: THREE.Color, life = 10) {
    const k = this.n(count, c);
    if (!k) return;
    const cl = this.smoke.cloud(c.x, c.y, c.z, radius + size, height + size);
    for (let i = 0; i < k; i++) {
      const u = Math.pow(R(), 1.3), a = R() * 6.283;
      const core = i % 2 === 0;
      const r = (core ? Math.sqrt(R()) * 0.7 : rr(0.6, 1.05)) * radius * (1.15 - u * 0.45), h = u * height;
      _c.copy(color).multiplyScalar(rr(0.94, 1.05));
      const sz = size * (core ? rr(1.1, 1.5) : rr(0.65, 1.05));
      this.smoke.add({
        x: c.x + Math.cos(a) * r, y: c.y + h + sz * 0.4, z: c.z + Math.sin(a) * r,
        vx: Math.cos(a) * rr(1, 3) * (size / 8), vy: rr(2, 5) * (0.6 + size / 12), vz: Math.sin(a) * rr(1, 3) * (size / 8),
        s0: sz * 0.55, s1: sz * rr(1.3, 1.7), life: life * rr(0.8, 1.25), color: _c, alpha: 1,
        drag: 0.6, rise: rr(0.8, 2.2), floor: c.y - sz * 0.2, mass: core, cloud: cl.id, delay: rr(0, 0.6) + u * 0.6, wind: 1.0,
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
      this.flames.add(BLAST, _v.x + rr(-o, o), _v.y + rr(-o, o) * 0.6, _v.z + rr(-o, o), size * (i ? 0.7 : 1), 0, rr(1.6, 2.2) + size * 0.05, 2.6, { grow: 0.5, vy: size * 0.4, delay: i * 0.12 });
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
  ignite(p: THREE.Vector3, n: THREE.Vector3, size: number, life: number, owner = -1, gap = 0) {
    size = clamp(size, 0.6, 7);
    for (const f of this.fires) if (f.pos.distanceTo(p) < Math.max(f.size, size) * (gap ? 0.8 : 1.2)) {
      f.life = Math.max(f.life, life); f.max = Math.max(f.max, f.life); f.size = Math.min(7, Math.max(f.size, size) * 1.1); return f;
    }
    if (this.fires.length >= this.B.fires) {
      let w = 0;
      for (let i = 1; i < this.fires.length; i++) if (this.fires[i].life * this.fires[i].size < this.fires[w].life * this.fires[w].size) w = i;
      this.extinguish(this.fires[w]);
    }
    const f: Fire = { pos: p.clone(), normal: n.clone(), size, life, max: life, acc: 0, smokeAcc: R(), owner, light: null, sound: null, seed: R() * 100, floor: this.floorAt(p.x, p.z, p.y + 0.5), gap };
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
        if (i === 0) try { f.sound = this.ctx.audio?.play('fire.loop', { at: f.pos.clone(), volume: 0.5, loop: true }) ?? null; } catch { /* optional */ }
      } else if (!want && f.light) { f.light.release(); f.light = null; f.sound?.stop(1); f.sound = null; }
      if (i < 4) { this.smoke.glowPos[i].set(f.pos.x, f.pos.y + f.size * 0.5, f.pos.z, f.size * 2.5 + 2); this.smoke.glowCol[i].set(0.5, 0.17, 0.04).multiplyScalar(Math.min(1, f.life / 5)); }
    });
    for (const f of [...this.fires]) {
      f.life -= dt;
      if (f.life <= 0) { this.extinguish(f); continue; }
      const age = f.max - f.life;
      const k = Math.min(1, age / 1.2 + 0.2) * Math.min(1, f.life / 6);
      if (f.light) f.light.intensity = (1.1 + f.size * 0.2) * k * (0.8 + 0.2 * Math.sin(t * 13 + f.seed) * Math.sin(t * 7.3 + f.seed * 2));
      const dist = f.pos.distanceTo(this.camPos);
      if (dist > this.B.fxRange) continue;
      const wall = Math.abs(f.normal.y) < 0.5;
      const s = f.size * (0.4 + 0.6 * k);
      f.acc += dt * (3 + f.size * 1.5 + (f.lips?.length ?? 0) * 1.1) * Math.max(0.5, this.B.density) * (this.flames.load > 0.8 ? 0.4 : 1);
      const nx = f.normal.x, nz = f.normal.z;
      while (f.acc >= 1) {
        f.acc -= 1;
        const a = rr(-1, 1) * f.size * 0.9, b = rr(-1, 1) * f.size * 0.7;
        const kind = R() < 0.7 ? TONGUE : FLAME;
        const heat = rr(0.82, 1.0), gain = FIRE * rr(0.9, 1.2);
        let x: number, y: number, z: number, h: number;
        if (wall) {
          const gap = f.gap || 2.5;
          const tx = -nz * a, tz = nx * a;
          const roll = R();
          if (roll < (f.lips ? 0.8 : 0.65) && f.lips?.length !== 0) {
            // Tongues curl out under the lintel and up the facade, each from one of a few roots so they stay distinct.
            const roots = f.lips?.length || Math.max(2, Math.round(f.size * 1.3)), ri = (R() * roots) | 0;
            const jit = Math.sin(ri * 12.9 + f.seed) * 0.5;
            const lip = f.lips?.[ri];
            const u = (lip ? lip[0] : ((ri + 0.5) / roots - 0.5) * f.size * 2) + jit * 0.3;
            const inset = rr(0.2, 0.6), reach = inset + rr(0.8, 1.3);
            x = f.pos.x - nz * u - nx * inset; z = f.pos.z + nx * u - nz * inset; y = f.pos.y + (lip ? lip[1] - rr(1.2, 1.9) : gap * (0.45 + jit * 0.4));
            h = (2.8 + (0.5 + Math.sin(ri * 7.1 + f.seed) * 0.5) * 3.2) * rr(0.85, 1.15) * (0.55 + k * 0.45);
            this.flames.add(kind, x, y, z, h * rr(0.19, 0.25), h, rr(1.2, 1.9), gain, { bx: nx * reach, bz: nz * reach, heat, a: 0.95 });
          } else if (roll < 0.93) {
            // burning contents deeper in the room
            const inset = rr(0.8, 3);
            x = f.pos.x + tx - nx * inset; z = f.pos.z + tz - nz * inset; y = f.pos.y - 0.1;
            h = Math.min(gap * 1.05, rr(1.4, 3));
            this.flames.add(kind, x, y, z, h * rr(0.22, 0.3), h, rr(1.0, 1.7), gain * 0.8, { heat: heat * 0.9, a: 0.85 });
          } else {
            x = f.pos.x + tx - nx * 1.5; z = f.pos.z + tz - nz * 1.5; y = f.pos.y + gap * 0.6; h = gap;
            this.flames.add(LICK, x, y, z, gap * rr(0.45, 0.7), 0, rr(0.8, 1.4), gain * 0.6, { vx: nx * 2, vy: 1, vz: nz * 2, heat: 0.7, a: 0.6, grow: 0.4 });
          }
        } else {
          x = f.pos.x + a; z = f.pos.z + b; y = f.pos.y - 0.15;
          const mid = 1 - Math.min(1, Math.hypot(a, b) / (f.size + 0.1)) * 0.5;
          h = (s * rr(1.0, 2.2) + 0.7) * mid;
          if (R() < 0.12) this.flames.add(LICK, x, y + h * 0.4, z, h * 0.5, 0, rr(0.8, 1.3), gain * 0.6, { vy: 1.5, heat: 0.7, a: 0.6, grow: 0.4 });
          else this.flames.add(kind, x, y, z, h * rr(0.24, 0.34), h * 1.2, rr(1.0, 1.7), gain, { vy: 0.4, heat, a: 0.9 });
        }
        if (R() < 0.35) this.sparks.add(x, y + h * 0.6, z, rr(-1, 1) + nx, rr(2, 5), rr(-1, 1) + nz, EMBER, rr(0.015, 0.03), rr(1.5, 3.5), -0.8);
      }
      f.smokeAcc += dt * (0.9 + f.size * 0.35) * Math.max(0.45, this.B.density);
      while (f.smokeAcc >= 1) {
        f.smokeAcc -= 1;
        const big = f.size;
        this.smoke.add({
          x: f.pos.x + f.normal.x * (wall ? 1.5 : 0) + rr(-0.4, 0.4) * big, y: f.pos.y + (wall ? (f.lips?.[0]?.[1] ?? (f.gap || 2.5)) + 2.5 : s * 2.2 + 1), z: f.pos.z + f.normal.z * (wall ? 1.5 : 0) + rr(-0.4, 0.4) * big,
          vx: f.normal.x * 2.2 + rr(-0.5, 0.5), vy: rr(3, 5) + big * 0.6, vz: f.normal.z * 2.2 + rr(-0.5, 0.5),
          s0: big * 0.5 + 0.4, s1: big * rr(2, 3.2) + 2.5, life: rr(6, 10) + big, color: _c.copy(SMOKE).multiplyScalar(rr(0.7, 1.8)), alpha: 0.65 * (0.4 + 0.6 * k),
          drag: 0.5, rise: 3 + big * 0.5, soft: R() < 0.4, wind: 1.2, fadeIn: 0.15, heat: 0.1, shade: 0.8,
        });
      }
    }
    this.calm.update(dt);
    this.chunks.update(dt);
    this.smoke.update(dt, cam);
    this.flames.update(dt);
    this.sparks.update(dt, t);
  }

  clear() {
    for (const f of [...this.fires]) this.extinguish(f);
    this.calm.clear(); this.smoke.clear(); this.flames.clear(); this.sparks.clear(); this.chunks.clear();
  }
  dispose() { this.clear(); this.calm.dispose(); this.smoke.dispose(); this.flames.dispose(); this.sparks.dispose(); this.chunks.dispose(); this.group.removeFromParent(); }
}
