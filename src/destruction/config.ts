import * as THREE from 'three';
import type { DamageType, Quality, SurfaceKind } from '@/contracts';

/**
 * Master switch for structural failure: building collapses, corners, roof sections and overhangs
 * breaking off, and landmark sections falling. Off, buildings only take holes and surface damage.
 * `?collapse` turns it on for one session. Bridge collapses ignore it.
 */
export const BUILDING_COLLAPSE = false;
export const collapseEnabled = (params?: URLSearchParams) => (params?.has?.('collapse') ? params.get('collapse') !== '0' : BUILDING_COLLAPSE);

export interface Budget {
  dust: number; fire: number; sparks: number; chunks: number; shards: number;
  decals: number; buildings: number; pieces: number; fires: number; lights: number;
  piles: number; craters: number; props: number; collapses: number;
  /** Multiplier on emitted particle counts. */
  density: number;
  /** Multiplier on generated interior and rim detail. */
  detail: number;
  tex: number;
  shadows: boolean;
  /** Impacts farther than this from the camera skip particles. */
  fxRange: number;
}

export const BUDGETS: Record<Quality, Budget> = {
  low: { dust: 260, fire: 90, sparks: 160, chunks: 220, shards: 160, decals: 48, buildings: 8, pieces: 5, fires: 5, lights: 1, piles: 10, craters: 8, props: 2, collapses: 2, density: 0.4, detail: 0.5, tex: 512, shadows: false, fxRange: 350 },
  medium: { dust: 520, fire: 160, sparks: 320, chunks: 480, shards: 360, decals: 80, buildings: 14, pieces: 8, fires: 9, lights: 2, piles: 16, craters: 12, props: 4, collapses: 3, density: 0.65, detail: 0.75, tex: 512, shadows: true, fxRange: 500 },
  high: { dust: 900, fire: 260, sparks: 520, chunks: 900, shards: 700, decals: 128, buildings: 22, pieces: 12, fires: 14, lights: 3, piles: 24, craters: 16, props: 6, collapses: 4, density: 1, detail: 1, tex: 1024, shadows: true, fxRange: 700 },
  ultra: { dust: 1400, fire: 380, sparks: 800, chunks: 1400, shards: 1100, decals: 160, buildings: 30, pieces: 16, fires: 20, lights: 4, piles: 32, craters: 20, props: 8, collapses: 5, density: 1.3, detail: 1.25, tex: 1024, shadows: true, fxRange: 900 },
};

/** Cells of the 4x2 decal mask atlas. */
export const MASK = { crater: 0, crack: 1, crack2: 2, scorch: 3, soot: 4, blast: 5, lichtenberg: 6, frost: 7 } as const;

export interface TypeLook {
  index: number;
  /** Colour left on surfaces (linear-ish sRGB hex). */
  stain: number;
  /** How strongly the stain covers. */
  stainAmt: number;
  /** Glow in fresh cracks; 0 for none. */
  glow: number;
  glowAmt: number;
  /** Seconds for the glow to fade. */
  cool: number;
  /** Dust tint and how much of it mixes in. */
  dust: number;
  dustAmt: number;
  /** 0..1 amount of cracking and of soot. */
  crack: number;
  soot: number;
  mask: number;
  /** Structural effectiveness. */
  force: number;
  /** Chance-like weight for lingering fire. */
  ignite: number;
  /** Multiplier on hole size. */
  hole: number;
  spark: number;
}

const look = (index: number, o: Partial<TypeLook>): TypeLook => ({
  index, stain: 0x2a2622, stainAmt: 0.5, glow: 0x000000, glowAmt: 0, cool: 1, dust: 0xa39a8e, dustAmt: 0,
  crack: 1, soot: 0.15, mask: MASK.crack, force: 1, ignite: 0, hole: 1, spark: 0, ...o,
});

export const LOOKS: Record<DamageType, TypeLook> = {
  physical: look(0, { stain: 0x3a352f, stainAmt: 0.35 }),
  kinetic: look(1, { stain: 0x4a4540, stainAmt: 0.3, dust: 0xb0aaa2, dustAmt: 0.25, crack: 1.3, soot: 0.05, mask: MASK.crater, hole: 1.1 }),
  force: look(2, { stain: 0x2e2838, stainAmt: 0.5, glow: 0x9a70ff, glowAmt: 0.8, cool: 2.5, dust: 0x8f88a0, dustAmt: 0.35, crack: 1.2, soot: 0.2, mask: MASK.crater, hole: 1.15 }),
  fire: look(3, { stain: 0x0c0a09, stainAmt: 0.95, glow: 0xff5a14, glowAmt: 2.2, cool: 14, dust: 0x3a3633, dustAmt: 0.6, crack: 0.45, soot: 1, mask: MASK.soot, force: 0.8, ignite: 1, hole: 0.8, spark: 0xff7a2a }),
  cold: look(4, { stain: 0xb4c8d6, stainAmt: 0.8, glow: 0x7cc8ff, glowAmt: 0.2, cool: 6, dust: 0xd4e2ec, dustAmt: 0.75, crack: 1, soot: 0, mask: MASK.frost, force: 0.75, hole: 0.8, spark: 0xa8dcff }),
  electric: look(5, { stain: 0x14161c, stainAmt: 0.9, glow: 0x8cc4ff, glowAmt: 2.5, cool: 2.2, dust: 0x6c7078, dustAmt: 0.35, crack: 0.6, soot: 0.6, mask: MASK.lichtenberg, force: 0.75, ignite: 0.25, hole: 0.75, spark: 0xa8d0ff }),
  energy: look(6, { stain: 0x1c1410, stainAmt: 0.9, glow: 0xffa040, glowAmt: 3, cool: 7, dust: 0x6a625c, dustAmt: 0.4, crack: 0.7, soot: 0.85, mask: MASK.blast, force: 1.05, ignite: 0.6, hole: 1.05, spark: 0xffb060 }),
  shadow: look(7, { stain: 0x0a0810, stainAmt: 0.95, glow: 0x6a30c0, glowAmt: 0.7, cool: 8, dust: 0x1c1824, dustAmt: 0.85, crack: 0.6, soot: 0.9, mask: MASK.scorch, force: 0.8, hole: 0.85, spark: 0x9060ff }),
  radiation: look(8, { stain: 0x2a3018, stainAmt: 0.8, glow: 0x60e020, glowAmt: 1.2, cool: 16, dust: 0x7c8a60, dustAmt: 0.5, crack: 0.6, soot: 0.6, mask: MASK.scorch, force: 0.9, ignite: 0.3, hole: 0.95, spark: 0x90ff50 }),
};
export const LOOK_LIST = Object.values(LOOKS).sort((a, b) => a.index - b.index);
export const lookOf = (t: DamageType | string | undefined): TypeLook => LOOKS[t as DamageType] ?? LOOKS.physical;

export type Fabric = 'concrete' | 'brick' | 'wood' | 'glass' | 'metal' | 'stone';

export function fabricOf(surface: SurfaceKind, style = ''): Fabric {
  if (surface === 'wood' || /victorian|house/.test(style)) return surface === 'brick' ? 'brick' : 'wood';
  if (surface === 'brick' || style === 'brick') return 'brick';
  if (surface === 'glass' || style === 'glass') return 'glass';
  if (surface === 'metal') return 'metal';
  if (/stone|civic/.test(style)) return 'stone';
  return 'concrete';
}

export const FABRIC: Record<Fabric, { dust: number; core: number; tough: number; burn: number; debris: SurfaceKind }> = {
  concrete: { dust: 0xa8a49e, core: 0xa39d93, tough: 1, burn: 0.6, debris: 'concrete' },
  brick: { dust: 0xa69a90, core: 0x9c7462, tough: 0.92, burn: 0.8, debris: 'brick' },
  wood: { dust: 0xaaa296, core: 0x9a7c5c, tough: 0.85, burn: 1.4, debris: 'wood' },
  glass: { dust: 0xa3a3a1, core: 0x9c9892, tough: 1, burn: 0.5, debris: 'glass' },
  metal: { dust: 0x8e8a84, core: 0x8a8680, tough: 1, burn: 0.5, debris: 'metal' },
  stone: { dust: 0xb0aca4, core: 0xaaa294, tough: 1.08, burn: 0.5, debris: 'concrete' },
};

export const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

export function rng(seed: number) {
  let s = (Math.imul(seed | 0, 2654435761) ^ 0x9e3779b9) >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const R = Math.random;
export const rr = (a: number, b: number) => a + (b - a) * Math.random();

export function col(hex: number, k = 1) { return new THREE.Color(hex).multiplyScalar(k); }

/** Power of a single direct hit that brings down a building of this volume. */
export function lethalPower(volume: number) {
  // ~800 m3 house: 38. ~15000 m3 mid-rise: 62. ~150000 m3 tower: 82.
  return clamp(38 + (Math.log(Math.max(volume, 100) / 800) * 8.4), 26, 90);
}
