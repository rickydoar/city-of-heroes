import * as THREE from 'three';
import type { GameContext, Player } from '@/contracts';
import type { PropSys, Thing } from './props';
import { clamp } from './util';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _q = new THREE.Vector3();
const OPEN = new Set(['shelter']); // walk-in structures whose box is mostly air

/** True for bodies a character should not walk through. */
export function solid(t: Thing) {
  if (t.held || t.mode === 'gone' || t.mode === 'held') return false;
  if (t.velocity.lengthSq() > 16) return false;
  if (t.mode === 'physics' && !t.asleep && (!t.grounded || t.armed > 0)) return false;
  const m = t.model;
  if (m.vehicle) return m.kind !== 'boat';
  if (t.mass < 150 || OPEN.has(m.id)) return false;
  const h = t.half, lo = Math.min(h.x, h.y, h.z), hi = Math.max(h.x, h.y, h.z), mid = h.x + h.y + h.z - lo - hi;
  return mid >= 0.4 && lo >= 0.2; // skips poles, girders and thin slabs
}

/** Whether the player is moving fast and hard enough to go through traffic. */
export function plowing(ctx: GameContext, pl: Player) {
  const v = pl.velocity, hs = Math.hypot(v.x, v.z);
  if (hs < 20) return false;
  if (hs > 32) return true;
  if ((pl as any).drive) return false; // base dodges and lunges
  return (ctx.kit?.stats?.meleeDestruction ?? 0) > 0 || pl.mass >= 400;
}

/** Knock a prop out of a plowing player's path. */
export function plow(ctx: GameContext, props: PropSys, pl: Player, t: Thing) {
  const v = pl.velocity, hs = Math.hypot(v.x, v.z) || 1, fx = v.x / hs, fz = v.z / hs;
  const side = (t.position.x - pl.position.x) * -fz + (t.position.z - pl.position.z) * fx >= 0 ? 1 : -1;
  const dir = new THREE.Vector3(fx - fz * side * 0.9, 0.25, fz + fx * side * 0.9).normalize();
  const power = clamp(Math.max(hs * 0.4, ctx.kit?.stats?.meleeDestruction ?? 0), 8, 40);
  t.lastHitByPlayer = true; t.by = pl;
  props.applyHit(t, t.position.clone(), power, power * 4, 'kinetic', dir, clamp(hs * 0.6, 10, 40), true);
  if (t.mode !== 'gone' && t.health < 1) t.health = 1;
  if (t.mode === 'physics' && t.velocity.lengthSq() < 25) { t.velocity.addScaledVector(dir, 6); t.grounded = false; }
}

/** Horizontal collision of a character cylinder against vehicles and large props. */
export class BodyCollider {
  private list: Thing[] = [];
  /** Props the body ended up inside (dropped in from above, teleported); ignored until it leaves. */
  private inside = new Set<Thing>();

  constructor(private ctx: GameContext, private props: PropSys) {}

  collide(pos: THREE.Vector3, radius: number): boolean {
    if (!pos || !(radius > 0)) return false;
    const pl = this.ctx.player;
    const mine = !!pl?.position && Math.abs(pl.position.x - pos.x) < 0.05 && Math.abs(pl.position.z - pos.z) < 0.05;
    const height = mine && pl.height > 0 ? Math.max(0.5, pl.height - (pos.y - pl.position.y)) : 1.3;
    const smash = mine && !!pl.velocity && plowing(this.ctx, pl);
    _q.set(pos.x, pos.y + height / 2, pos.z);
    const list = this.props.near(_q, Math.max(radius, height / 2) + 0.5, this.list);
    if (this.inside.size) for (const t of this.inside) if (!list.includes(t)) this.inside.delete(t);
    let hit = false;
    for (const t of list) {
      if (!solid(t)) continue;
      // Footprint aligned with the most horizontal long axis, so overturned bodies work too.
      const h = t.half;
      _a.set(1, 0, 0).applyQuaternion(t.quat); _b.set(0, 1, 0).applyQuaternion(t.quat); _c.set(0, 0, 1).applyQuaternion(t.quat);
      const ey = Math.abs(_a.y) * h.x + Math.abs(_b.y) * h.y + Math.abs(_c.y) * h.z;
      const top = t.position.y + ey, bottom = t.position.y - ey;
      if (pos.y >= top - 0.05 || pos.y + height <= bottom) continue;
      const ref = Math.abs(_c.y) < 0.7 ? _c : _a;
      const l = Math.hypot(ref.x, ref.z) || 1, ux = ref.x / l, uz = ref.z / l;
      let hu = Math.abs(_a.x * ux + _a.z * uz) * h.x + Math.abs(_b.x * ux + _b.z * uz) * h.y + Math.abs(_c.x * ux + _c.z * uz) * h.z;
      let hw = Math.abs(_a.z * ux - _a.x * uz) * h.x + Math.abs(_b.z * ux - _b.x * uz) * h.y + Math.abs(_c.z * ux - _c.x * uz) * h.z;
      if (t.model.vehicle) { hu *= 0.97; hw *= 0.94; } // mirrors and bumpers inflate the box
      const rx = pos.x - t.position.x, rz = pos.z - t.position.z;
      const u = rx * ux + rz * uz, w = rz * ux - rx * uz;
      let du = u - clamp(u, -hu, hu), dw = w - clamp(w, -hw, hw);
      const d = Math.hypot(du, dw);
      if (d >= radius) { this.inside.delete(t); continue; }
      if (smash) { plow(this.ctx, this.props, pl, t); continue; }
      if (this.inside.has(t)) continue;
      let push: number;
      if (d > 1e-4) { du /= d; dw /= d; push = radius - d; }
      else {
        const pu = hu - Math.abs(u), pw = hw - Math.abs(w);
        if (Math.min(pu, pw) > 0.6) { this.inside.add(t); continue; }
        if (pu < pw) { du = u < 0 ? -1 : 1; dw = 0; push = pu + radius; } else { du = 0; dw = w < 0 ? -1 : 1; push = pw + radius; }
      }
      pos.x += (du * ux - dw * uz) * push;
      pos.z += (du * uz + dw * ux) * push;
      hit = true;
    }
    return hit;
  }
}
