import * as THREE from 'three';
import { surfaceMaterial, type Shared } from './materials';
import { beamShape, fragment, type Shape } from './geo';
import { L } from './assets';
import { calmKeep, calmSize, type Calm } from '@/core/calm';
import { R, rng, rr, type Fabric } from './config';

export type ChunkKind = 'rock' | 'slab' | 'brick' | 'plank' | 'beam';

interface Body {
  p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; s: THREE.Vector3;
  life: number; floor: number; rest: boolean; r: number; trail: number; bounces: number; check: number;
}

export type FloorFn = (x: number, z: number, y: number) => number;

class Pool {
  mesh: THREE.InstancedMesh;
  bodies: Body[] = [];
  next = 0;
  live = 0;
  aS: THREE.InstancedBufferAttribute; aT: THREE.InstancedBufferAttribute; aC: THREE.InstancedBufferAttribute;
  constructor(shape: Shape, mat: THREE.Material, public cap: number, shadows: boolean) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(shape.pos, 3));
    g.setAttribute('normal', new THREE.BufferAttribute(shape.nrm, 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array((shape.pos.length / 3) * 2), 2));
    const mk = (k: number) => new THREE.InstancedBufferAttribute(new Float32Array(cap * k), k).setUsage(THREE.DynamicDrawUsage);
    this.aS = mk(4); this.aT = mk(4); this.aC = mk(3);
    g.setAttribute('aS', this.aS); g.setAttribute('aT', this.aT); g.setAttribute('aCol', this.aC);
    this.mesh = new THREE.InstancedMesh(g, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.castShadow = shadows; this.mesh.receiveShadow = true;
    this.mesh.count = 0; this.mesh.visible = false;
    const zero = new THREE.Matrix4().makeScale(0, 0, 0);
    for (let i = 0; i < cap; i++) {
      this.mesh.setMatrixAt(i, zero);
      this.bodies.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), s: new THREE.Vector3(), life: 0, floor: 0, rest: false, r: 0, trail: 0, bounces: 0, check: 0 });
    }
  }
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _e = new THREE.Euler(), _c = new THREE.Color();

export class Chunks {
  group = new THREE.Group();
  private pools: Record<ChunkKind, Pool[]>;
  private all: Pool[] = [];
  private mat: THREE.Material;
  private glass: THREE.InstancedMesh;
  private shards: Body[] = [];
  private gNext = 0;
  calm: Calm | null = null;
  cam: THREE.Vector3 | null = null;
  onTrail?: (p: THREE.Vector3, v: THREE.Vector3, size: number) => void;
  onLand?: (p: THREE.Vector3, size: number, speed: number) => void;

  constructor(sh: Shared, cap: number, shardCap: number, shadows: boolean, private floorAt: FloorFn) {
    this.mat = surfaceMaterial(sh, { instanced: true });
    const r = rng(7);
    const mk = (s: Shape, f: number) => { const p = new Pool(s, this.mat, Math.max(8, Math.floor(cap * f)), shadows); this.all.push(p); this.group.add(p.mesh); return p; };
    this.pools = {
      rock: [0, 1, 2].map(() => mk(fragment(r, 1, 0.7, 0.8, 10, 0.45, 0.12), 0.16)),
      slab: [0, 1].map(() => mk(fragment(r, 1, 0.14, 0.75, 7, 0.4, 0.25), 0.1)),
      brick: [mk(fragment(r, 1, 0.3, 0.48, 3, 0.35, 0.1), 0.14)],
      plank: [mk(fragment(r, 1, 0.05, 0.13, 3, 0.3, 0.1), 0.12)],
      beam: [mk(beamShape(), 0.06)],
    };
    // glass shard: thin irregular triangle
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([0, 1, 0, -0.6, -0.5, 0, 0.7, -0.8, 0, 0, 1, 0, 0.7, -0.8, 0, 0.5, 0.3, 0.05], 3));
    g.computeVertexNormals();
    const gm = new THREE.MeshStandardMaterial({ color: 0x9fb4bc, roughness: 0.08, metalness: 0.9, side: THREE.DoubleSide, envMapIntensity: 2.5 });
    this.glass = new THREE.InstancedMesh(g, gm, shardCap);
    this.glass.frustumCulled = false; this.glass.count = 0; this.glass.visible = false;
    this.glass.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    for (let i = 0; i < shardCap; i++) {
      this.shards.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), q: new THREE.Quaternion(), w: new THREE.Vector3(), s: new THREE.Vector3(), life: 0, floor: 0, rest: false, r: 0, trail: 0, bounces: 0, check: 0 });
      this.glass.setMatrixAt(i, _m.makeScale(0, 0, 0));
    }
    this.group.add(this.glass);
    this.group.name = 'destruction-chunks';
  }

  spawn(kind: ChunkKind, p: THREE.Vector3, v: THREE.Vector3, size: number, layer: number, color: THREE.Color, o: { tint?: number; char?: number; glow?: THREE.Color; life?: number; trail?: boolean } = {}) {
    const thin = this.calm?.active ? this.calm.at('debris', p.x, p.z) : 1;
    if (thin < 1) { if (!calmKeep(thin)) return; size *= calmSize(thin); }
    const list = this.pools[kind], pool = list[(R() * list.length) | 0];
    const i = pool.next; pool.next = (i + 1) % pool.cap;
    pool.mesh.count = Math.max(pool.mesh.count, i + 1);
    const b = pool.bodies[i];
    b.p.copy(p); b.v.copy(v);
    b.q.setFromEuler(_e.set(R() * 6.3, R() * 6.3, R() * 6.3));
    const spin = 8 / (1 + size * 2);
    b.w.set(rr(-1, 1), rr(-1, 1), rr(-1, 1)).multiplyScalar(spin);
    b.s.set(size * rr(0.7, 1.3), size * rr(0.7, 1.3), size * rr(0.7, 1.3));
    if (kind === 'slab') b.s.y = Math.min(size, 1.4) * rr(0.8, 1.3);
    b.r = kind === 'rock' ? size * 0.55 : kind === 'brick' ? size * 0.3 : size * 0.12;
    b.life = o.life ?? rr(14, 26) + Math.min(20, size * 10);
    b.floor = this.floorAt(p.x, p.z, p.y + 0.5);
    b.rest = false; b.bounces = 0; b.check = rr(0.1, 0.4); b.trail = o.trail ? rr(0.8, 2) : 0;
    pool.aS.setXYZW(i, layer, 1, o.char ?? 0, o.glow ? 1 : 0);
    pool.aT.setXYZW(i, o.tint ?? 0.6, o.glow?.r ?? 0, o.glow?.g ?? 0, o.glow?.b ?? 0);
    const k = rr(0.75, 1.15);
    pool.aC.setXYZ(i, color.r * k, color.g * k, color.b * k);
    pool.aS.needsUpdate = pool.aT.needsUpdate = pool.aC.needsUpdate = true;
    pool.live = 1;
  }

  /** A burst of fragments typical of a building fabric. */
  burst(fabric: Fabric, p: THREE.Vector3, n: number, spread: number, dir: THREE.Vector3, speed: number, size: number, face: THREE.Color, core: THREE.Color, o: { char?: number; glow?: THREE.Color; jitter?: number } = {}) {
    const jit = o.jitter ?? 0.8;
    for (let i = 0; i < n; i++) {
      const big = R() ** 3;
      const s = size * (0.25 + big * 1.5);
      _p.set(p.x + rr(-1, 1) * spread, p.y + rr(-1, 1) * spread, p.z + rr(-1, 1) * spread);
      const sp = speed * rr(0.35, 1.2) * (1.15 - big * 0.5);
      _v.set(dir.x + rr(-jit, jit), dir.y + rr(-jit, jit) * 0.7 + 0.25, dir.z + rr(-jit, jit)).multiplyScalar(sp);
      const outer = R() < 0.4;
      const opt = { char: o.char, glow: o.glow && R() < 0.3 ? o.glow : undefined, trail: s > 0.5 && R() < Math.min(0.4, 4 / n), tint: 0.7 };
      switch (fabric) {
        case 'wood':
          if (R() < 0.65) this.spawn('plank', _p, _v, s * 2.2, L.wood, outer ? face : _c.set(0x8a7058), { ...opt, tint: outer ? 0.8 : 0.5 });
          else this.spawn('slab', _p, _v, s, L.plaster, face, opt);
          break;
        case 'brick':
          if (R() < 0.6) this.spawn('brick', _p, _v, Math.min(0.3, 0.1 + s * 0.4), L.brick, core, { ...opt, tint: 0.3 });
          else this.spawn(big > 0.4 ? 'slab' : 'rock', _p, _v, s, L.brick, core, { ...opt, tint: 0.3 });
          break;
        case 'glass': case 'metal':
          if (R() < 0.12) this.spawn('beam', _p, _v, s * 2.5, L.rust, _c.set(0x4a4644), { ...opt, tint: 0.8 });
          else this.spawn(big > 0.35 || R() < 0.3 ? 'slab' : 'rock', _p, _v, s * (big > 0.35 ? 1.4 : 1), L.broken, core, opt);
          break;
        case 'concrete': case 'stone':
          this.spawn(big > 0.4 ? 'slab' : 'rock', _p, _v, s * (big > 0.4 ? 1.4 : 1), outer ? L.concrete : L.broken, outer ? face : core, opt);
          break;
        default: { const never: never = fabric; void never; }
      }
    }
  }

  shatter(p: THREE.Vector3, n: number, spread: number, dir: THREE.Vector3, speed: number, size = 0.12) {
    const floor = this.floorAt(p.x + dir.x, p.z + dir.z, p.y);
    for (let i = 0; i < n; i++) {
      const k = this.gNext; this.gNext = (k + 1) % this.shards.length;
      this.glass.count = Math.max(this.glass.count, k + 1);
      const b = this.shards[k];
      b.p.set(p.x + rr(-1, 1) * spread * (1 - Math.abs(dir.x)), p.y + rr(-1, 1) * spread, p.z + rr(-1, 1) * spread * (1 - Math.abs(dir.z)));
      const sp = speed * rr(0.2, 1.2);
      b.v.set((dir.x + rr(-0.5, 0.5)) * sp, (dir.y + rr(-0.3, 0.6)) * sp, (dir.z + rr(-0.5, 0.5)) * sp);
      b.q.setFromEuler(_e.set(R() * 6, R() * 6, R() * 6));
      b.w.set(rr(-15, 15), rr(-15, 15), rr(-15, 15));
      const s = size * (0.3 + R() ** 2 * 1.6);
      b.s.set(s * rr(0.5, 1.2), s * rr(0.8, 1.8), s);
      b.life = rr(5, 10); b.floor = floor; b.rest = false; b.bounces = 0;
    }
  }

  clear() {
    for (const p of this.all) { for (const b of p.bodies) b.life = 0; p.mesh.count = 0; p.next = 0; p.mesh.visible = false; }
    for (const b of this.shards) b.life = 0;
    this.glass.count = 0; this.gNext = 0; this.glass.visible = false;
  }

  /** Wake resting debris, e.g. when the floor under it goes. */
  wake(c: THREE.Vector3, r: number) {
    for (const p of this.all) for (const b of p.bodies) if (b.life > 0 && b.rest && b.p.distanceToSquared(c) < r * r) { b.rest = false; b.floor = this.floorAt(b.p.x, b.p.z, b.p.y + 0.5); b.bounces = 0; }
  }

  update(dt: number) {
    for (const pool of this.all) {
      if (!pool.live) continue;
      let any = 0;
      for (let i = 0; i < pool.mesh.count; i++) {
        const b = pool.bodies[i];
        if (b.life <= 0) continue;
        any++;
        b.life -= dt;
        if (!b.rest) {
          b.v.y -= 13 * dt;
          b.p.addScaledVector(b.v, dt);
          const w = b.w.length();
          if (w > 1e-3) b.q.premultiply(_q.setFromAxisAngle(_s.copy(b.w).divideScalar(w), w * dt));
          if ((b.check -= dt) <= 0) { b.check = 0.25; b.floor = this.floorAt(b.p.x, b.p.z, b.p.y + 0.3); }
          if (b.trail > 0) { b.trail -= dt; if (R() < dt * 7) this.onTrail?.(b.p, b.v, b.s.x); }
          if (b.p.y - b.r < b.floor) {
            const sp = -b.v.y;
            b.p.y = b.floor + b.r;
            if (sp > 6 && b.s.x > 0.35 && b.bounces === 0) this.onLand?.(b.p, b.s.x, sp);
            b.bounces++;
            b.v.y = sp * 0.28; b.v.x *= 0.55; b.v.z *= 0.55; b.w.multiplyScalar(0.5);
            b.trail = 0;
            if (sp < 2.5 || b.bounces > 4) {
              b.rest = true;
              if (b.r < b.s.x * 0.2) { _e.setFromQuaternion(b.q, 'YXZ'); b.q.setFromEuler(_e.set(rr(-0.25, 0.25), _e.y, rr(-0.25, 0.25), 'YXZ')); }
            }
          }
        } else if (b.life > 1.5) continue;
        let k = b.life <= 0 ? 0 : Math.min(1, b.life / 1.5);
        // While an effect has asked for a clear view, debris flying past the lens shrinks away.
        if (this.calm?.active && this.cam && !b.rest) k *= Math.min(1, Math.max(0, (b.p.distanceTo(this.cam) - 2 - b.s.x) / (4 + b.s.x * 3)));
        pool.mesh.setMatrixAt(i, _m.compose(b.p, b.q, _s.copy(b.s).multiplyScalar(k)));
      }
      pool.mesh.instanceMatrix.needsUpdate = true;
      pool.mesh.visible = any > 0;
      pool.live = any;
    }
    if (this.glass.count) {
      let any = 0;
      for (let i = 0; i < this.glass.count; i++) {
        const b = this.shards[i];
        if (b.life <= 0) continue;
        any++;
        b.life -= dt;
        if (!b.rest) {
          b.v.y -= 12 * dt; b.v.multiplyScalar(Math.exp(-0.6 * dt));
          b.p.addScaledVector(b.v, dt);
          const w = b.w.length();
          b.q.premultiply(_q.setFromAxisAngle(_s.copy(b.w).divideScalar(w || 1), w * dt));
          if (b.p.y < b.floor + 0.02) {
            b.p.y = b.floor + 0.02;
            if (b.bounces++ < 1 && b.v.y < -4) { b.v.y *= -0.25; b.v.x *= 0.5; b.v.z *= 0.5; }
            else { b.rest = true; b.q.setFromEuler(_e.set(-Math.PI / 2 + rr(-0.2, 0.2), 0, R() * 6.3)); }
          }
        } else if (b.life > 1) continue;
        this.glass.setMatrixAt(i, _m.compose(b.p, b.q, _s.copy(b.s).multiplyScalar(Math.max(0, Math.min(1, b.life)))));
      }
      this.glass.instanceMatrix.needsUpdate = true;
      this.glass.visible = any > 0;
      if (!any) { this.glass.count = 0; this.gNext = 0; }
    }
  }

  dispose() {
    for (const p of this.all) { p.mesh.geometry.dispose(); p.mesh.dispose(); }
    this.mat.dispose(); this.glass.geometry.dispose(); (this.glass.material as THREE.Material).dispose();
  }
}
const _p = new THREE.Vector3(), _v = new THREE.Vector3();
