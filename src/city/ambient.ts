import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import type { PropSys, Thing } from './props';
import type { VehicleModel } from './models/vehicles';
import { birdGeo } from './models/boats';
import { Batch, Look } from './material';
import { P } from './fx/particles';
import type { Fx } from './fx';
import { R, U, clamp, damp, yawOf, wrapAngle, type Budget } from './util';

interface Boat { t: Thing; m: VehicleModel; x: number; z: number; yaw: number; v: number; tx: number; tz: number; home: [number, number]; wake: number; ph: number; check: number; turn: number; avoid: boolean }
interface Bird { x: number; y: number; z: number; vx: number; vy: number; vz: number; look: Look; ph: number; a: number; r: number; h: number; state: 0 | 1 | 2; t: number; ox: number; oz: number }
interface Flock { gull: boolean; cx: number; cy: number; cz: number; birds: Bird[]; air: number }
interface Plane { look: Look; b: number; x: number; y: number; z: number; yaw: number; v: number }

const _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(1, 1, 1), _e = new THREE.Euler(0, 0, 0, 'YXZ');

export class Ambient {
  private started = false;
  boats: Boat[] = []; flocks: Flock[] = []; planes: Plane[] = [];
  private gulls: Batch; private pigeons: Batch; private planeB: Batch[] = [];
  private scanT = 0; private water: [number, number][] = []; private scanned = new THREE.Vector3(1e9, 0, 0);
  groundAt: (x: number, z: number, r: number) => THREE.Vector3 | null = () => null;

  constructor(private ctx: GameContext, root: THREE.Object3D, private props: PropSys, private models: Record<string, VehicleModel>, planes: THREE.BufferGeometry[], private fx: Fx, private B: Budget) {
    this.gulls = new Batch(root, birdGeo(true), 32, false);
    this.pigeons = new Batch(root, birdGeo(false), 32, false);
    for (const g of planes) this.planeB.push(new Batch(root, g, 4, false));
  }
  private get sea() { return this.ctx.world.seaLevel ?? 0; }
  private wet(x: number, z: number, r = 0) {
    const w = this.ctx.world;
    const ok = (a: number, b: number) => w.isWater(a, b) && !(w.floorHeight(a, b, this.sea + 30) > this.sea + 0.5);
    return ok(x, z) && (!r || (ok(x + r, z) && ok(x - r, z) && ok(x, z + r) && ok(x, z - r)));
  }

  reset() { for (const b of this.boats) { b.t.onDetach = null; this.props.destroy(b.t); } this.boats = []; this.flocks = []; this.scanned.x = 1e9; this.scanT = 0; }

  private scan(f: THREE.Vector3) {
    this.scanned.copy(f); this.water = [];
    const b = this.ctx.world.bounds;
    for (let i = 0; i < 160; i++) {
      const a = R.range(0, 6.283), d = 60 + Math.sqrt(R.next()) * 1300, x = f.x + Math.cos(a) * d, z = f.z + Math.sin(a) * d;
      if (b && (x < b.minX - 1500 || x > b.maxX + 1500 || z < b.minZ - 1500 || z > b.maxZ + 1500)) continue;
      if (this.wet(x, z, 25)) this.water.push([x, z]);
    }
  }
  private pickWater(minR: number): [number, number] | null {
    for (let i = 0; i < 8 && this.water.length; i++) { const w = R.pick(this.water); if (this.wet(w[0], w[1], minR)) return w; }
    return null;
  }

  spawnBoat(id: string, x: number, z: number, yaw = R.range(0, 6.28)) {
    const m = this.models[id], t = this.props.create(id);
    t.look.tint.setHex(R.pick(m.colors)); t.look.state = 1;
    const b: Boat = { t, m, x, z, yaw, v: m.speed * R.range(0.8, 1.1), tx: x, tz: z, home: [x, z], wake: 0, ph: R.range(0, 10), check: 0, turn: 0, avoid: false };
    this.retarget(b);
    t.onDetach = () => { this.boats.splice(this.boats.indexOf(b), 1); };
    this.props.drive(t); this.boats.push(b); this.poseBoat(b);
    return b;
  }
  private retarget(b: Boat) {
    const r = b.m.len * 0.8 + 10;
    for (let i = 0; i < 12; i++) {
      const w = this.water.length ? R.pick(this.water) : null; if (!w) break;
      const d = Math.hypot(w[0] - b.x, w[1] - b.z);
      if (d < 150) continue;
      let clear = true;
      for (let k = 1; k <= 8 && clear; k++) clear = this.wet(b.x + ((w[0] - b.x) * k) / 8, b.z + ((w[1] - b.z) * k) / 8, r * 0.6);
      if (clear) { b.tx = w[0]; b.tz = w[1]; return; }
    }
    [b.tx, b.tz] = b.home; b.home = [b.x, b.z];
  }
  private poseBoat(b: Boat) {
    const t = U.uTime.value + b.ph, k = clamp(8 / b.m.len, 0.15, 1);
    const roll = Math.sin(t * 1.1) * 0.04 * k + (b.m.id === 'sailboat' ? 0.16 : b.turn * 0.3), pitch = Math.sin(t * 0.8 + 1) * 0.02 * k + (b.m.id === 'motorboat' ? 0.06 : 0);
    b.t.place(b.x, this.sea + Math.sin(t * 1.3) * 0.08 * k, b.z, b.yaw, pitch, roll);
    b.t.velocity.set(-Math.sin(b.yaw) * b.v, 0, -Math.cos(b.yaw) * b.v);
  }

  update(dt: number, f: THREE.Vector3) {
    if ((this.scanT -= dt) <= 0) {
      this.scanT = 2;
      if (Math.hypot(f.x - this.scanned.x, f.z - this.scanned.z) > 500) this.scan(f);
      this.boats = this.boats.filter((b) => { if (Math.hypot(b.x - f.x, b.z - f.z) > 2200) { b.t.onDetach = null; this.props.destroy(b.t); return false; } return true; });
      const want = Math.min(this.B.boats, Math.floor(this.water.length / 4));
      for (let i = 0; i < 12 && this.boats.length < want; i++) {
        const ferries = this.boats.filter((b) => b.m.kind === 'ferry').length;
        const id = ferries < 2 && this.water.length > 20 ? 'ferry' : R.pick(['sailboat', 'sailboat', 'sailboat', 'motorboat', 'motorboat', 'fishing']);
        const w = this.pickWater(id === 'ferry' ? 60 : 20);
        if (w && !this.boats.some((b) => Math.hypot(b.x - w[0], b.z - w[1]) < 60)) this.spawnBoat(id, w[0], w[1]);
        else if (id === 'ferry') { const w2 = this.pickWater(20); if (w2) this.spawnBoat('sailboat', w2[0], w2[1]); }
      }
      this.manageFlocks(f);
      while (this.planeB.length && this.planes.length < 3) this.spawnPlane(f, !this.started);
      this.started = true;
    }
    const cam = this.ctx.camera.position;
    for (const b of this.boats) {
      const dx = b.tx - b.x, dz = b.tz - b.z;
      if (dx * dx + dz * dz < 50 * 50) this.retarget(b);
      let want = wrapAngle(yawOf(dx, dz) - b.yaw);
      if ((b.check -= dt) <= 0) {
        b.check = 1;
        const look = b.m.len + b.v * 5;
        b.avoid = !this.wet(b.x - Math.sin(b.yaw) * look, b.z - Math.cos(b.yaw) * look, b.m.wid);
        if (b.avoid) this.retarget(b);
      }
      if (b.avoid) want = 1.5;
      const rate = b.m.kind === 'ferry' ? 0.08 : 0.25;
      b.turn = damp(b.turn, clamp(want, -rate, rate), 1.5, dt);
      b.yaw += b.turn * dt;
      const sp = b.v * (b.avoid ? 0.4 : 1), fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw);
      b.x += fx * sp * dt; b.z += fz * sp * dt;
      this.poseBoat(b);
      if ((b.wake -= dt) <= 0 && Math.hypot(b.x - cam.x, b.z - cam.z) < 700) {
        b.wake = 0.25 / Math.max(0.5, this.B.fx);
        const S = this.fx.smoke, k = b.m.wid;
        for (const s of [-1, 1]) {
          const o = S.at(P.Mist, b.x - fx * b.m.len * 0.45 - fz * s * k * 0.3, this.sea + 0.1, b.z - fz * b.m.len * 0.45 + fx * s * k * 0.3, 5, k * 0.35, k * 1.3);
          o.vx = -fz * s * sp * 0.25; o.vz = fx * s * sp * 0.25; o.drag = 0.4; o.a = 0.22 * clamp(sp / 8, 0.3, 1.2); o.r = o.g = o.b = 0.9;
          S.emit();
        }
      }
    }
    this.updateBirds(dt);
    for (let i = this.planes.length - 1; i >= 0; i--) {
      const p = this.planes[i], fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
      p.x += fx * p.v * dt; p.z += fz * p.v * dt;
      if (Math.hypot(p.x - f.x, p.z - f.z) > 4200) { this.planes.splice(i, 1); continue; }
      p.look.m.compose(_p.set(p.x, p.y, p.z), _q.setFromEuler(_e.set(0.03, p.yaw, 0)), _s);
      this.planeB[p.b].add(p.look);
    }
    for (const b of this.planeB) b.flush();
  }
  private spawnPlane(f: THREE.Vector3, anywhere: boolean) {
    const yaw = R.range(0, 6.28), fx = -Math.sin(yaw), fz = -Math.cos(yaw), along = anywhere ? R.range(-2500, 2500) : -3500, off = R.sym(1800);
    this.planes.push({ look: new Look(), b: R.int(this.planeB.length), x: f.x + fx * along - fz * off, y: R.range(700, 1500), z: f.z + fz * along + fx * off, yaw, v: R.range(90, 140) });
  }

  // ---------- birds ----------
  private manageFlocks(f: THREE.Vector3) {
    this.flocks = this.flocks.filter((k) => Math.hypot(k.cx - f.x, k.cz - f.z) < (k.gull ? 500 : 160));
    if (U.uNight.value > 0.7) { this.flocks = []; return; }
    const per = Math.max(5, Math.round(this.B.birds / 4));
    const mk = (gull: boolean, c: THREE.Vector3): Flock => ({ gull, cx: c.x, cy: c.y, cz: c.z, air: 0, birds: Array.from({ length: per }, () => {
      const ox = R.sym(3), oz = R.sym(3);
      return { x: c.x + ox, y: c.y + (gull ? 30 : 0), z: c.z + oz, vx: 0, vy: 0, vz: 0, look: new Look(), ph: R.range(0, 6), a: R.range(0, 6.28), r: R.range(12, 40), h: R.range(18, 50), state: (gull ? 1 : 0) as 0 | 1, t: R.range(0, 3), ox, oz };
    }) });
    const nearWater = this.water.find((w) => Math.hypot(w[0] - f.x, w[1] - f.z) < 350);
    if (this.flocks.filter((k) => k.gull).length < (nearWater ? 2 : 1)) {
      const c = nearWater ? new THREE.Vector3((nearWater[0] + f.x) / 2 + R.sym(60), this.sea, (nearWater[1] + f.z) / 2 + R.sym(60)) : new THREE.Vector3(f.x + R.sym(150), f.y + 20, f.z + R.sym(150));
      const k = mk(true, c); for (const b of k.birds) { b.x = c.x + Math.cos(b.a) * b.r; b.z = c.z + Math.sin(b.a) * b.r; b.y = c.y + b.h; }
      this.flocks.push(k);
    }
    if (this.flocks.filter((k) => !k.gull).length < 2) { const c = this.groundAt(f.x, f.z, 70); if (c) this.flocks.push(mk(false, c)); }
  }
  startle(p: THREE.Vector3, r: number) {
    for (const k of this.flocks) if (!k.gull && k.air <= 0 && Math.hypot(k.cx - p.x, k.cz - p.z) < r) this.flush(k);
  }
  private flush(k: Flock) {
    k.air = R.range(10, 18);
    for (const b of k.birds) { b.state = 1; b.vy = R.range(3, 6); b.vx = R.sym(4); b.vz = R.sym(4); b.r = R.range(10, 22); b.h = R.range(10, 20); b.a = Math.atan2(b.z - k.cz, b.x - k.cx); }
  }
  private updateBirds(dt: number) {
    const now = U.uTime.value, pl = this.ctx.player;
    for (const k of this.flocks) {
      if (!k.gull) {
        if (k.air > 0) { k.air -= dt; if (k.air <= 0) for (const b of k.birds) b.state = 2; }
        else if (pl && Math.hypot(pl.position.x - k.cx, pl.position.z - k.cz) < 5 && Math.abs(pl.position.y - k.cy) < 4 && pl.velocity.lengthSq() > 9) this.flush(k);
      }
      for (const b of k.birds) {
        let yaw: number, pitch = 0, roll = 0;
        if (b.state === 0) {
          b.t -= dt;
          if (b.t < 0) { b.t = R.range(1, 4); b.a = R.range(0, 6.28); b.vx = R.chance(0.6) ? 0.5 : 0; }
          if (Math.hypot(b.x - k.cx, b.z - k.cz) > 4) b.a = yawOf(k.cx - b.x, k.cz - b.z);
          b.x -= Math.sin(b.a) * b.vx * dt; b.z -= Math.cos(b.a) * b.vx * dt; b.y = k.cy + 0.1;
          yaw = b.a; pitch = b.vx ? Math.sin(now * 12 + b.ph) * 0.1 : -Math.max(0, Math.sin(now * 3 + b.ph)) * 0.6;
          b.look.anim = -100; // folded
        } else {
          let tx: number, ty: number, tz: number; const sp = k.gull ? 9 : 10;
          if (b.state === 2) {
            tx = k.cx + b.ox; ty = k.cy + 0.1; tz = k.cz + b.oz;
            if (Math.hypot(tx - b.x, ty - b.y, tz - b.z) < 0.8) { b.state = 0; b.vx = 0; b.a = R.range(0, 6); continue; }
          } else { b.a += (sp / b.r) * dt; tx = k.cx + Math.cos(b.a) * b.r; tz = k.cz + Math.sin(b.a) * b.r; ty = k.cy + b.h + Math.sin(now * 0.3 + b.ph) * 4; }
          const dx = tx - b.x, dy = ty - b.y, dz = tz - b.z, d = Math.hypot(dx, dy, dz) || 1, s = b.state === 2 ? Math.min(sp, d * 1.5 + 1) : sp;
          b.vx = damp(b.vx, (dx / d) * s, 2, dt); b.vy = damp(b.vy, (dy / d) * s, 2, dt); b.vz = damp(b.vz, (dz / d) * s, 2, dt);
          b.x += b.vx * dt; b.y += b.vy * dt; b.z += b.vz * dt;
          yaw = yawOf(b.vx, b.vz); pitch = clamp(b.vy * 0.06, -0.5, 0.5); roll = b.state === 1 ? -0.35 : 0;
          const glide = k.gull && Math.sin(now * 0.5 + b.ph) > -0.2;
          b.look.anim = glide ? 0.15 : now * (k.gull ? 14 : 38) + b.ph;
        }
        b.look.m.compose(_p.set(b.x, b.y, b.z), _q.setFromEuler(_e.set(pitch, yaw, roll)), _s);
        (k.gull ? this.gulls : this.pigeons).add(b.look);
      }
    }
    this.gulls.flush(); this.pigeons.flush();
  }
}
