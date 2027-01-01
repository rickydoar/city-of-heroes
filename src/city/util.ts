import * as THREE from 'three';
import type { GameContext, Quality, SoundHandle } from '@/contracts';

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));
export const wrapAngle = (a: number) => { a = (a + Math.PI) % (Math.PI * 2); if (a < 0) a += Math.PI * 2; return a - Math.PI; };
/** Yaw for a direction, with -Z forward. */
export const yawOf = (x: number, z: number) => Math.atan2(-x, -z);
export const dist2 = (ax: number, az: number, bx: number, bz: number) => (ax - bx) ** 2 + (az - bz) ** 2;

export class Rng {
  constructor(public s = 1) { this.s = (s >>> 0) || 1; }
  next() {
    let t = (this.s = (this.s + 0x6d2b79f5) >>> 0);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  range(a: number, b: number) { return a + (b - a) * this.next(); }
  int(n: number) { return Math.floor(this.next() * n); }
  pick<T>(a: readonly T[]): T { return a[Math.floor(this.next() * a.length)]; }
  chance(p: number) { return this.next() < p; }
  sym(a = 1) { return (this.next() * 2 - 1) * a; }
}
export const R = new Rng(20270101);

export function hash2(x: number, z: number, s = 0) {
  let h = Math.imul(Math.round(x) | 0, 374761393) ^ Math.imul(Math.round(z) | 0, 668265263) ^ Math.imul(s, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return (h ^ (h >>> 16)) >>> 0;
}

export interface Budget {
  traffic: number; parked: number; peds: number; trafficR: number; pedR: number; propR: number;
  bodies: number; debris: number; particles: number; fx: number; lod: number; shadows: boolean;
  boats: number; birds: number; lights: number; propDensity: number; registered: number; decals: number;
}
export const BUDGETS: Record<Quality, Budget> = {
  low: { traffic: 22, parked: 40, peds: 50, trafficR: 170, pedR: 80, propR: 110, bodies: 24, debris: 500, particles: 1500, fx: 0.4, lod: 0.6, shadows: false, boats: 5, birds: 16, lights: 2, propDensity: 0.7, registered: 16, decals: 24 },
  medium: { traffic: 40, parked: 80, peds: 110, trafficR: 220, pedR: 110, propR: 150, bodies: 48, debris: 1200, particles: 3000, fx: 0.7, lod: 0.85, shadows: true, boats: 8, birds: 30, lights: 3, propDensity: 0.9, registered: 24, decals: 48 },
  high: { traffic: 64, parked: 130, peds: 180, trafficR: 260, pedR: 130, propR: 190, bodies: 80, debris: 2400, particles: 5000, fx: 1, lod: 1, shadows: true, boats: 12, birds: 48, lights: 4, propDensity: 1, registered: 32, decals: 80 },
  ultra: { traffic: 90, parked: 180, peds: 260, trafficR: 320, pedR: 160, propR: 230, bodies: 120, debris: 4000, particles: 8000, fx: 1.4, lod: 1.3, shadows: true, boats: 16, birds: 70, lights: 6, propDensity: 1.15, registered: 40, decals: 120 },
};

/** Shared uniforms every city shader reads. */
export const U = {
  uTime: { value: 0 },
  uNight: { value: 0 },
  uSunDir: { value: new THREE.Vector3(0.5, 0.4, 0.5).normalize() },
  uSunCol: { value: new THREE.Color(1, 0.9, 0.8) },
  uAmb: { value: new THREE.Color(0.5, 0.55, 0.65) },
  uWind: { value: new THREE.Vector2(1.2, 0.4) },
};

let soundBudget = 8;
const lastSound = new Map<string, number>();
export function tickSound(dt: number) { soundBudget = Math.min(8, soundBudget + dt * 10); }
export function sfx(ctx: GameContext, name: string, at: THREE.Vector3, volume = 1, pitch = 1, gap = 0.08): SoundHandle | null {
  if (!ctx.audio || soundBudget < 1) return null;
  const t = U.uTime.value;
  if (t - (lastSound.get(name) ?? -9) < gap) return null;
  if (at.distanceToSquared(ctx.camera.position) > 250 * 250) return null;
  lastSound.set(name, t);
  soundBudget--;
  try { return ctx.audio.play(name, { at: at.clone(), volume, pitch }); } catch { return null; }
}
export function loopSfx(ctx: GameContext, name: string, at: THREE.Vector3, volume = 1): SoundHandle | null {
  try { return ctx.audio?.play(name, { at: at.clone(), volume, loop: true }) ?? null; } catch { return null; }
}

/** Spatial hash over XZ. */
export class Grid<T> {
  cells = new Map<number, T[]>();
  constructor(public size = 16) {}
  key(ix: number, iz: number) { return (ix + 32768) * 65536 + (iz + 32768); }
  insert(x: number, z: number, v: T) {
    const k = this.key(Math.floor(x / this.size), Math.floor(z / this.size));
    let c = this.cells.get(k);
    if (!c) this.cells.set(k, (c = []));
    c.push(v);
    return k;
  }
  remove(k: number, v: T) {
    const c = this.cells.get(k);
    if (!c) return;
    const i = c.indexOf(v);
    if (i >= 0) { c[i] = c[c.length - 1]; c.pop(); }
    if (!c.length) this.cells.delete(k);
  }
  each(x: number, z: number, r: number, fn: (v: T) => void) {
    const s = this.size;
    const x0 = Math.floor((x - r) / s), x1 = Math.floor((x + r) / s), z0 = Math.floor((z - r) / s), z1 = Math.floor((z + r) / s);
    if ((x1 - x0 + 1) * (z1 - z0 + 1) > this.cells.size) {
      for (const c of this.cells.values()) for (let i = c.length - 1; i >= 0; i--) if (c[i] !== undefined) fn(c[i]);
      return;
    }
    for (let i = x0; i <= x1; i++) for (let j = z0; j <= z1; j++) {
      const c = this.cells.get(this.key(i, j));
      if (c) for (let n = c.length - 1; n >= 0; n--) if (c[n] !== undefined) fn(c[n]);
    }
  }
  clear() { this.cells.clear(); }
}
