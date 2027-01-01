// Global combat tuning. Measured with the harness in dev/balance.
import type { DamageInfo, PowerId, PowerSystem } from '@/contracts';

/** Piecewise-linear curve through [x, y] points, flat outside them. */
export function curve(pts: readonly (readonly [number, number])[], x: number) {
  if (x <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    if (x <= x1) { const [x0, y0] = pts[i - 1]; return y0 + ((y1 - y0) * (x - x0)) / (x1 - x0); }
  }
  return pts[pts.length - 1][1];
}

// Talents multiply a hero's output several times over on top of powerScale, so monsters grow with it.
const MONSTER_HP = [[1, 1.6], [3, 2.1], [6, 2.5], [10, 2.9], [20, 3.1], [40, 3.5]] as const;
const MONSTER_DMG = [[1, 1.15], [5, 1.25], [10, 1.4], [20, 1.5], [40, 1.8]] as const;
export const monsterHealth = (level: number) => curve(MONSTER_HP, level);
export const monsterDamage = (level: number) => curve(MONSTER_DMG, level);

/** Area, proc and lingering damage grows fastest as talents stack, so it is scaled down with investment. */
const SPLASH = [[0, 1], [5, 0.8], [10, 0.7], [30, 0.65]] as const;
const SPLASH_TAGS = new Set(['aoe', 'proc', 'dot', 'zone', 'thrown']);

/** Per-power output multiplier against monsters at 0, 5, 10 and 25 invested points. Applied when damage lands, so world destruction is unaffected. */
const POWER_OUTPUT: Partial<Record<PowerId, [number, number, number, number]>> = {
  strength: [0.85, 0.8, 1.45, 1],
  earth: [1.05, 0.7, 1, 1],
  fire: [1.3, 0.8, 0.95, 1.1],
  speed: [1, 0.75, 1, 0.85],
  shadow: [1.55, 1.25, 1.2, 1.4],
  telekinesis: [0.95, 0.65, 0.5, 0.8],
  lightning: [1.2, 0.55, 0.45, 0.9],
  gravity: [1.1, 0.85, 0.8, 1.1],
  energy: [1.35, 1.3, 1.7, 0.9],
  ice: [1.3, 1.2, 1.05, 1.2],
  radiation: [1.6, 1.05, 1.2, 1],
  flight: [0.95, 0.95, 1.2, 1.5],
};

/** Multiplier for one ability id. */
const ABILITY_OUTPUT: Record<string, number> = {
  'powersC.propExplode': 0.6,
  'lightning.proc': 0.7,
  'lightning.coil': 0.7,
  'lightning.bolt': 1.15,
  'lightning.ball': 0.8,
};

export function outputScale(pw: PowerSystem | undefined, info: DamageInfo): number {
  if (!pw?.invested) return 1;
  const id = info.abilityId ?? '';
  if (id.startsWith('syn.')) return 1;
  // Plain punches and throws follow the hero's first power.
  const owner = info.powerId ?? pw.owned()[0];
  if (!owner) return 1;
  const pts = pw.invested(owner), v = POWER_OUTPUT[owner];
  let k = v ? curve([[0, v[0]], [5, v[1]], [10, v[2]], [25, v[3]]], pts) : 1;
  if (info.powerId && info.tags?.some((t) => SPLASH_TAGS.has(t))) k *= curve(SPLASH, pts);
  else if (k < 1) k = 1 - (1 - k) * (pts > 2 ? 0.4 : 1); // reductions fall mostly on splash, keeping direct hits solid
  return k * (ABILITY_OUTPUT[id] ?? 1);
}

/**
 * Soft limit on burst damage to one monster, so stacked area effects can't erase a pack in an instant.
 * The first 60% of max health lands in full and that allowance refills at 40% a second; damage beyond it counts for half.
 */
export const BURST = { free: 0.6, refill: 0.4, excess: 0.5 };
export function softenBurst(dealt: number, max: number, used: number) {
  const free = Math.max(0, (BURST.free - used) * max);
  return dealt <= free ? dealt : free + (dealt - free) * BURST.excess;
}
