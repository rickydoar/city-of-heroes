import * as THREE from 'three';
import type { GameContext, Quality, Vec3 } from '@/contracts';
import { DAY_NIGHT } from '@/render/daytime';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a));
  return t * t * (3 - 2 * t);
};
export const ease = (t: number) => {
  t = clamp(t);
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
};
export const damp = (a: number, b: number, k: number, dt: number) => lerp(a, b, 1 - Math.exp(-k * dt));
export const dist2 = (a: Vec3, b: Vec3) => Math.hypot(a.x - b.x, a.z - b.z);
/** Yaw that faces direction (dx, dz); characters face -Z at yaw 0. */
export const yawTo = (dx: number, dz: number) => Math.atan2(-dx, -dz);
export const rand = (a = 0, b = 1) => a + Math.random() * (b - a);
export const pick = <T>(arr: readonly T[]): T => arr[Math.floor(Math.random() * arr.length)];
export const angleLerp = (a: number, b: number, t: number) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

export const qualityScale = (q: Quality) => ({ low: 0.4, medium: 0.7, high: 1, ultra: 1.3 })[q] ?? 0.7;

/** Shared projection from the project brief, used when the world gives nothing usable. */
export function geo(lat: number, lon: number): Vec3 {
  return V((lon + 122.4075) * 111320 * Math.cos((37.788 * Math.PI) / 180), 0, -(lat - 37.788) * 110574);
}

export function safe<T>(fn: () => T, fallback: T): T {
  try {
    const r = fn();
    return r === undefined || r === null ? fallback : r;
  } catch (e) {
    console.warn('[missions]', e);
    return fallback;
  }
}

export function sfx(ctx: GameContext, name: string, opts?: Parameters<GameContext['audio']['play']>[1]) {
  return safe(() => ctx.audio.play(name, opts), null);
}

/** Ground-level walkable height, including pier decks that stand over the sea bed. */
export function groundAt(ctx: GameContext, x: number, z: number): number {
  const w = ctx.world, g = w.groundHeight(x, z), sea = w.seaLevel ?? 0;
  const f = safe(() => w.floorHeight(x, z, g < sea + 1 ? Math.max(g + 2.5, sea + 8) : g + 2.5), g);
  return Number.isFinite(f) ? Math.max(f, g) : g;
}

export function isOpen(ctx: GameContext, p: Vec3, r = 1.5): boolean {
  const w = ctx.world;
  if (w.isWater(p.x, p.z)) return false;
  if (w.buildings?.at(p.x, p.z)) return false;
  const g = groundAt(ctx, p.x, p.z);
  if (g < (w.seaLevel ?? 0) - 0.5) return false;
  const top = safe(() => w.floorHeight(p.x, p.z, g + 500), g);
  if (top - g > 3) return false;
  const q = V(p.x, g + 0.3, p.z);
  return !safe(() => w.collide(q, r, 2), false);
}

/** True when a straight walk between two points stays on open ground. */
export function clearWalk(ctx: GameContext, a: Vec3, b: Vec3, r = 0.6): boolean {
  const n = Math.max(1, Math.ceil(dist2(a, b) / 3));
  let prev = groundAt(ctx, a.x, a.z);
  for (let i = 1; i <= n; i++) {
    const q = V(lerp(a.x, b.x, i / n), 0, lerp(a.z, b.z, i / n));
    if (!isOpen(ctx, q, r)) return false;
    const g = groundAt(ctx, q.x, q.z);
    if (Math.abs(g - prev) > 1.5) return false;
    prev = g;
  }
  return true;
}

/** Find an open street-level point near p. */
export function openPoint(ctx: GameContext, p: Vec3, r = 40, clearance = 1.5): Vec3 {
  const fix = (q: Vec3) => V(q.x, groundAt(ctx, q.x, q.z), q.z);
  if (isOpen(ctx, p, clearance)) return fix(p);
  for (let i = 0; i < 14; i++) {
    const q = safe(() => ctx.world.randomStreetPoint(p, r * (1 + i * 0.4)), null as Vec3 | null);
    if (q && Number.isFinite(q.x) && isOpen(ctx, q, clearance)) return fix(q);
  }
  for (let i = 1; i < 200; i++) {
    const a = i * 2.39996, d = 6 * Math.sqrt(i) * 2;
    const q = V(p.x + Math.cos(a) * d, 0, p.z + Math.sin(a) * d);
    if (isOpen(ctx, q, clearance)) return fix(q);
  }
  const q = safe(() => ctx.world.randomStreetPoint(p, r * 4), p);
  return fix(q);
}

/** Open point at roughly `d` meters from center. */
export function ringPoint(ctx: GameContext, c: Vec3, d: number, angle = rand(0, Math.PI * 2), clearance = 1.2): Vec3 {
  for (let i = 0; i < 10; i++) {
    const a = angle + i * 0.7;
    const q = V(c.x + Math.cos(a) * d, 0, c.z + Math.sin(a) * d);
    if (isOpen(ctx, q, clearance)) return V(q.x, groundAt(ctx, q.x, q.z), q.z);
  }
  const q = V(c.x + Math.cos(angle) * d, c.y, c.z + Math.sin(angle) * d);
  return openPoint(ctx, q, d * 0.6, clearance);
}

/** How far the local district's floor exceeds `level`. Bridge districts can spill onto low-level shoreline. */
export function overLevel(ctx: GameContext, x: number, z: number, level: number): number {
  const d = safe(() => ctx.world.districtAt(x, z), null);
  return d ? d.minLevel - level : 0;
}
/** True when p and its surroundings stay out of districts far above `level`. */
export function safeZone(ctx: GameContext, p: Vec3, level: number, r = 60, margin = 12): boolean {
  if (overLevel(ctx, p.x, p.z, level) > margin) return false;
  for (let i = 0; i < 8; i++) {
    const x = p.x + Math.cos(i * 0.785) * r, z = p.z + Math.sin(i * 0.785) * r;
    if (!ctx.world.isWater(x, z) && overLevel(ctx, x, z, level) > margin) return false;
  }
  return true;
}

type Weather = Parameters<GameContext['render']['setWeather']>[0];
const layers = new WeakMap<object, (back?: number) => void>();
/** Set or clear (null) the one weather change owned by missions, leaving other modules' weather alone. */
export function setWeather(ctx: GameContext, w: Weather | null, t: number) {
  const r = ctx.render as GameContext['render'] & { pushWeather?: (w: Weather, t: number) => (back?: number) => void };
  if (w && !DAY_NIGHT) return; // Fixed daylight keeps the sky clear.
  safe(() => {
    if (!r.pushWeather) { r.setWeather(w ?? {}, t); return; }
    const prev = layers.get(r);
    if (w) layers.set(r, r.pushWeather(w, t)); else layers.delete(r);
    prev?.(t);
  }, undefined);
}
