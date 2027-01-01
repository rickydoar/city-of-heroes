import type { Quality } from '@/contracts';

export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const smooth = (e0: number, e1: number, x: number) => {
  const t = clamp((x - e0) / (e1 - e0), 0, 1);
  return t * t * (3 - 2 * t);
};

export function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x: number, y: number, s = 0) {
  let h = Math.imul(x | 0, 374761393) ^ Math.imul(y | 0, 668265263) ^ Math.imul(s | 0, 1442695041);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

export function noise2(x: number, y: number, s = 0) {
  const i = Math.floor(x), j = Math.floor(y);
  const u = x - i, v = y - j;
  const a = u * u * (3 - 2 * u), b = v * v * (3 - 2 * v);
  return lerp(lerp(hash2(i, j, s), hash2(i + 1, j, s), a), lerp(hash2(i, j + 1, s), hash2(i + 1, j + 1, s), a), b);
}

export const assetUrl = (f: string) => `${import.meta.env.BASE_URL}nature/${f}`;

/** Fetches a gzip file; tolerates servers that already decoded it. */
export async function fetchGz(url: string): Promise<ArrayBuffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`nature: ${url} ${res.status}`);
  const buf = await res.arrayBuffer();
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf;
  const stream = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(stream).arrayBuffer();
}

// Nominal LOD distances (m), after slop-newyork. Quality scales them through uLodScale.
export const LOD_NEAR = 26;
export const LOD_MID = 72;
export const UPDATE_STEP = 4;
export const NEAR_MORPH: [number, number] = [8, LOD_NEAR - UPDATE_STEP];
export const IMPOSTOR_FADE: [number, number] = [52, 60];
export const WOOD_FADE: [number, number] = [60, LOD_MID - UPDATE_STEP];
export const LEAF_FADE: [number, number] = [55, WOOD_FADE[1] - 6];
export const LOD_IMPOSTOR = IMPOSTOR_FADE[0] - UPDATE_STEP;

export interface QualityPreset {
  lodScale: number; far: number; farLow: number; maxImpostors: number; maxNear: number; maxMid: number;
  az: number; el: number; tile: number; grassRadius: number; grassDensity: number; shrubRadius: number;
  maxDynamic: number; particles: number; impostorShadows: number; density: number;
}
export const QUALITY: Record<Quality, QualityPreset> = {
  low: { lodScale: 0.6, far: 900, farLow: 550, maxImpostors: 8000, maxNear: 16, maxMid: 100, az: 8, el: 3, tile: 64, grassRadius: 16, grassDensity: 0.5, shrubRadius: 70, maxDynamic: 12, particles: 600, impostorShadows: 0, density: 0.6 },
  medium: { lodScale: 0.8, far: 1400, farLow: 800, maxImpostors: 16000, maxNear: 28, maxMid: 180, az: 12, el: 4, tile: 64, grassRadius: 24, grassDensity: 0.75, shrubRadius: 100, maxDynamic: 24, particles: 1200, impostorShadows: 160, density: 0.8 },
  high: { lodScale: 1, far: 2000, farLow: 1100, maxImpostors: 28000, maxNear: 40, maxMid: 280, az: 12, el: 4, tile: 96, grassRadius: 32, grassDensity: 1, shrubRadius: 130, maxDynamic: 40, particles: 2000, impostorShadows: 260, density: 1 },
  ultra: { lodScale: 1.3, far: 2800, farLow: 1400, maxImpostors: 40000, maxNear: 60, maxMid: 400, az: 12, el: 4, tile: 112, grassRadius: 42, grassDensity: 1.3, shrubRadius: 160, maxDynamic: 60, particles: 3000, impostorShadows: 360, density: 1.15 },
};
