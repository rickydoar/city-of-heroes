import * as THREE from 'three';
import type { GameContext, Vec3, District } from '@/contracts';

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
export const dist2 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

const warned = new Set<string>();
/** Isolate failures in other modules' callbacks so one broken ability cannot stop the game. */
export function safe<T>(label: string, fn: () => T, fallback?: T): T | undefined {
  try { return fn(); } catch (err) {
    if (!warned.has(label)) { warned.add(label); console.error(`[game] ${label} failed`, err); }
    return fallback;
  }
}

export function shuffle<T>(arr: T[], rand: () => number): T[] {
  const a = arr.slice();
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
export const pick = <T>(arr: readonly T[], rand: () => number): T => arr[Math.floor(rand() * arr.length) % arr.length];

export function inBounds(ctx: GameContext, p: Vec3, margin = 40): Vec3 {
  const b = ctx.world.bounds;
  p.x = clamp(p.x, b.minX + margin, b.maxX - margin);
  p.z = clamp(p.z, b.minZ + margin, b.maxZ - margin);
  return p;
}

/** A walkable land point near p. */
export function streetPoint(ctx: GameContext, p: Vec3, r: number): Vec3 {
  const w = ctx.world;
  let out = p.clone();
  for (let i = 0; i < 8; i++) {
    const q = safe('randomStreetPoint', () => w.randomStreetPoint(p, r * (1 + i * 0.5)));
    if (!q || !Number.isFinite(q.x)) continue;
    out = q.clone();
    if (!w.isWater(out.x, out.z)) break;
  }
  inBounds(ctx, out);
  const g = w.groundHeight(out.x, out.z);
  if (!Number.isFinite(out.y) || out.y < g) out.y = g;
  if (w.isWater(out.x, out.z)) out.y = Math.max(out.y, w.seaLevel);
  return out;
}

/** Land point roughly `d` meters from origin, preferring the given heading. */
export function pointAway(ctx: GameContext, from: Vec3, d: number, heading?: number, spread = Math.PI): Vec3 {
  let best: Vec3 | null = null;
  for (let i = 0; i < 10; i++) {
    const a = (heading ?? ctx.rand() * Math.PI * 2) + (ctx.rand() * 2 - 1) * Math.min(Math.PI, spread * (1 + i * 0.4));
    const c = inBounds(ctx, v3(from.x + Math.sin(a) * d, from.y, from.z - Math.cos(a) * d));
    const q = streetPoint(ctx, c, Math.min(60, d * 0.3));
    if (!ctx.world.isWater(q.x, q.z)) { if (dist2(q, from) > d * 0.5) return q; best ??= q; }
  }
  return best ?? streetPoint(ctx, from, d);
}

export function findDistrict(ctx: GameContext, names: string[], level: number): District | null {
  const ds = ctx.world.districts ?? [];
  for (const n of names) {
    const k = n.toLowerCase();
    const d = ds.find((d) => d.name.toLowerCase().includes(k) || d.id.toLowerCase().includes(k.replace(/\s+/g, '')));
    if (d) return d;
  }
  if (!ds.length) return null;
  return ds.slice().sort((a, b) => Math.abs((a.minLevel + a.maxLevel) / 2 - level) - Math.abs((b.minLevel + b.maxLevel) / 2 - level))[0];
}

export function store(key: string, val?: unknown): any {
  try {
    if (val === undefined) { const s = localStorage.getItem(key); return s ? JSON.parse(s) : null; }
    if (val === null) localStorage.removeItem(key); else localStorage.setItem(key, JSON.stringify(val));
  } catch { /* storage unavailable */ }
  return null;
}
