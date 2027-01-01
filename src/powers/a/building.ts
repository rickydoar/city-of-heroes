import * as THREE from 'three';
import type { BuildingInfo, GameContext, Vec3 } from '@/contracts';

type P2 = [number, number];
type Info = BuildingInfo & { tiers?: { footprint: P2[]; minY: number; topY: number }[] };
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

function inside(r: P2[], x: number, z: number) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
}
function nearest(r: P2[], x: number, z: number) {
  let best = { d: Infinity, x, z, nx: 0, nz: 1, e: 0, t: 0, len: 1 };
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)), px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(px - x, pz - z);
    if (d < best.d) { const l = Math.sqrt(l2); best = { d, x: px, z: pz, nx: -dz / l, nz: dx / l, e: i, t: t * l, len: l }; }
  }
  return best;
}

/** True when the destruction module is loaded; it is the only listener for ground cuts. */
export function hasDestruction(ctx: GameContext) {
  return !!ctx.world?.buildings && !!(ctx.events as { hasListeners?: (k: string) => boolean } | undefined)?.hasListeners?.('ground:cut');
}

/**
 * Where a blow at `at` lands on each building in reach, with the falloff the destruction module
 * would apply. Lets buildings take full strength through tight impacts that spare street props.
 */
export function wallHits(ctx: GameContext, at: Vec3, r: number, power: number) {
  const reach = Math.max(r, 1) + 0.75, out: { p: THREE.Vector3; d: number; power: number }[] = [];
  for (const b of ctx.world.buildings!.near(at, reach) as Info[]) {
    if (b.footprint.length < 3) continue;
    const tier = b.tiers?.find((t) => at.y < t.topY) ?? b.tiers?.[b.tiers.length - 1], ring = tier?.footprint ?? b.footprint, top = tier?.topY ?? b.topY;
    const y = Math.min(Math.max(at.y, b.baseY + 1.2), top);
    if (inside(ring, at.x, at.z)) { out.push({ p: V(at.x, at.y >= top - 0.6 ? top : y, at.z), d: Math.max(0, at.y - top), power: 0 }); continue; }
    const q = nearest(ring, at.x, at.z), d = Math.hypot(q.d, Math.max(0, at.y - top));
    if (d <= reach) out.push({ p: V(q.x - q.nx * 0.3, y, q.z - q.nz * 0.3), d, power: 0 });
  }
  out.sort((a, b) => a.d - b.d);
  return out.slice(0, power >= 30 ? 4 : 3).map((h, i) => {
    const f = h.d < 1.5 || (i === 0 && h.d < Math.min(reach, 4)) ? 1 : 1 - 0.55 * Math.min(1, h.d / reach);
    h.power = power * (i === 0 ? f : f * 0.85); return h;
  }).filter((h) => h.power >= 4);
}
