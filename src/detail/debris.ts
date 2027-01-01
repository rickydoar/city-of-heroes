import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { KINDS } from './kit';
import { LOOK, Pool } from './pool';

interface Piece {
  kind: number; p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; s: THREE.Vector3;
  off: THREE.Vector3; look: Float32Array; life: number; rest: number; r: number; floor: number; bounces: number;
}

const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), T = new THREE.Vector3(), S = new THREE.Vector3(), UP = new THREE.Vector3(0, 1, 0);

/** Pieces knocked off buildings, simulated as tumbling bodies and drawn from small per-kind pools. */
export class Debris {
  private live: Piece[] = [];
  constructor(private ctx: GameContext, private pool: Pool, private geos: THREE.BufferGeometry[], private max: number) {}
  get count() { return this.live.length; }

  spawn(kind: number, d: Float32Array, o: number, v: THREE.Vector3, spin: number) {
    if (this.live.length >= this.max) this.live.shift();
    const box = this.geos[kind].boundingBox!;
    const s = new THREE.Vector3(d[o + 5], d[o + 6], d[o + 7]);
    // Long trim breaks into a shorter chunk.
    if (KINDS[kind].size[0] * s.x > 5) s.x *= 4 / (KINDS[kind].size[0] * s.x);
    const off = box.getCenter(new THREE.Vector3()).multiply(s);
    const q = new THREE.Quaternion().setFromAxisAngle(UP, d[o + 4]);
    const p = off.clone().applyQuaternion(q).add(T.set(d[o + 1], d[o + 2], d[o + 3]));
    const size = box.getSize(T).multiply(s);
    const look = new Float32Array(LOOK);
    look.set(d.subarray(o + 8, o + 17)); look[9] = 0; look[10] = d[o + 17]; look[11] = -10;
    this.live.push({
      kind, p, q, s, off, look, v: v.clone(), life: 7 + Math.random() * 3, rest: 0, bounces: 0,
      w: new THREE.Vector3(Math.random() - 0.5, Math.random() - 0.5, Math.random() - 0.5).multiplyScalar(spin * 2),
      r: Math.max(0.1, Math.min(size.x, size.y, size.z) * 0.5 + 0.05), floor: this.floorAt(p),
    });
  }

  private floorAt(p: THREE.Vector3) {
    const f = this.ctx.world.floorHeight?.(p.x, p.z, p.y + 0.5);
    return Number.isFinite(f) ? f : this.ctx.world.groundHeight?.(p.x, p.z) ?? 0;
  }

  update(dt: number) {
    if (!this.live.length && !this.pool.n) return;
    this.pool.reset();
    let keep = 0;
    for (const b of this.live) {
      b.life -= dt;
      if (b.life <= 0) continue;
      this.live[keep++] = b;
      if (b.rest < 1) {
        b.v.y -= 16 * dt;
        b.p.addScaledVector(b.v, dt);
        const a = b.w.length();
        if (a > 1e-3) b.q.premultiply(Q.setFromAxisAngle(T.copy(b.w).divideScalar(a), a * dt));
        const hit = this.ctx.world.buildings?.at(b.p.x, b.p.z);
        if (hit && b.p.y < hit.topY - 1 && b.floor < hit.topY - 1) { b.p.addScaledVector(b.v, -dt); b.v.x *= -0.3; b.v.z *= -0.3; }
        if (b.p.y - b.r < b.floor) {
          b.p.y = b.floor + b.r;
          if (b.bounces++ === 0 && b.v.y < -6) this.ctx.destruction?.debris?.(b.p, KINDS[b.kind].surface, 3, 3);
          b.v.y *= -0.28; b.v.x *= 0.6; b.v.z *= 0.6; b.w.multiplyScalar(0.5);
          if (Math.abs(b.v.y) < 1.2) { b.v.set(0, 0, 0); b.rest = 1; }
          b.floor = this.floorAt(b.p);
        } else if (b.p.y - b.floor > 0.5 && ((b.life * 10) | 0) % 3 === 0) b.floor = this.floorAt(b.p);
      }
      const k = Math.min(1, b.life / 0.8);
      S.copy(b.s).multiplyScalar(k);
      T.copy(b.off).multiplyScalar(k).applyQuaternion(b.q).negate().add(b.p);
      this.pool.add(b.kind, M.compose(T, b.q, S).elements, b.look, 0);
    }
    this.live.length = keep;
    this.pool.commit();
  }

  dispose() { this.pool.dispose(); this.live.length = 0; }
}
