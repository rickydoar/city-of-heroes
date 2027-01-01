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

// Talents multiply a hero's output on top of powerScale. Monsters grow more slowly than that, so each level still feels stronger.
const MONSTER_HP = [[1, 1.8], [6, 2], [10, 2.25], [15, 2.5], [20, 3.1], [30, 3.1], [40, 3.1], [60, 2.95]] as const;
const MONSTER_DMG = [[1, 1.1], [5, 1.35], [10, 1.6], [15, 1.7], [20, 1.45], [40, 1.6], [60, 1.55]] as const;
/** `cost` is the creature's spawn cost: giants already carry large health pools, so they get less of the extra. */
export const monsterHealth = (level: number, cost = 1) => 1 + (curve(MONSTER_HP, level) - 1) * (cost > 2 ? Math.max(0.55, 1 - (cost - 2) * 0.1) : 1);
export const monsterDamage = (level: number) => curve(MONSTER_DMG, level);
/** Size of a roaming pack, in basic monsters. Packs grow as each member gets quicker to kill. */
export const packBudget = (level: number) => 3 + Math.min(2, (level - 1) * 0.22) + Math.min(2, Math.max(0, level - 10) / 15);

/** Area, proc and lingering damage grows fastest as talents stack, so it is scaled down with total investment. */
const SPLASH = [[0, 1], [5, 0.8], [10, 0.7], [30, 0.6]] as const;
const SPLASH_TAGS = new Set(['aoe', 'proc', 'dot', 'zone', 'thrown']);

type Row = [number, number, number, number, number];
/** Per-power output multiplier against monsters at 0, 5, 10, 22 and 40 invested points. Applied when damage lands, so world destruction is unaffected. */
const POWER_OUTPUT: Partial<Record<PowerId, Row>> = {
  strength: [0.8, 1, 1.2, 1.35, 1.65],
  earth: [1.15, 0.85, 0.75, 0.85, 0.8],
  fire: [1.45, 1.1, 1.05, 1.0, 0.9],
  speed: [0.8, 0.85, 1.05, 0.95, 1.45],
  shadow: [1.6, 1.5, 1.35, 1.5, 1.4],
  telekinesis: [0.9, 0.7, 0.65, 0.7, 0.95],
  lightning: [1.25, 0.95, 0.95, 1.1, 1.0],
  gravity: [1, 1, 0.9, 1, 1.1],
  energy: [1.65, 1.85, 1.9, 1.45, 1.1],
  ice: [1.35, 1.45, 1.2, 1, 0.95],
  radiation: [1.6, 1.55, 1.65, 1.4, 1.45],
  flight: [0.75, 1.1, 1.4, 1.7, 2.2],
};

/** Per-power output multiplier against bosses at 10, 20 and 30 invested points, evening out crowd kits and single-target kits. */
const BOSS_OUTPUT: Partial<Record<PowerId, [number, number, number]>> = {
  lightning: [1.3, 1.35, 1.5],
  shadow: [2.3, 2.8, 2.8],
  gravity: [0.6, 0.7, 1.15],
  ice: [1.25, 1.8, 1.15],
  earth: [0.75, 1.15, 1.8],
  strength: [0.85, 0.75, 1],
  fire: [0.7, 0.9, 1.25],
  speed: [1.1, 0.75, 0.7],
  flight: [1.05, 0.75, 0.7],
  telekinesis: [0.9, 0.95, 0.65],
  energy: [1.8, 1.6, 1],
  radiation: [1.4, 1.2, 1.45],
};

/** Synergies have fixed numbers while the kits around them keep growing, so their output climbs with level. Each costs a talent point and should be worth more than one. */
const SYNERGY_OUTPUT = [[10, 0.8], [20, 1.15], [30, 1.6], [40, 2], [60, 2.4]] as const;
/** Share of that output kept against elites, which take the full weight of every burst. */
const SYNERGY_VS_ELITE = 0.75;
/** Heroes holding several powers bring more area attacks to each fight. Scales splash damage by the number of powers owned. */
const KIT_OUTPUT = [1, 1, 0.85, 0.75] as const;

/** Multiplier for one ability id. For a synergy id this replaces the default at level 30 and follows the same curve. */
const ABILITY_OUTPUT: Record<string, number> = {
  'lightning.ball': 0.75,
  'lightning.bolt': 1.2,
  'lightning.coil': 0.65,
  'lightning.proc': 0.65,
  'powersC.propExplode': 0.6,
  'syn.absoluteZeroDash': 2.9,
  'syn.avalancheFist': 3.2,
  'syn.blizzardFront': 3.2,
  'syn.boulderStorm': 3.2,
  'syn.cherenkovCascade': 5.6,
  'syn.cosmicCollapse': 1.05,
  'syn.eclipse': 1.0,
  'syn.falloutShroud': 3.2,
  'syn.falloutStorm': 1.2,
  'syn.faultRunner': 3.2,
  'syn.fireTornado': 1.78,
  'syn.fulguriteField': 5.46,
  'syn.fusionIgnition': 1.74,
  'syn.gammaColossus': 0.6,
  'syn.infernoOrbit': 2.2,
  'syn.lightspeedLance': 5.0,
  'syn.livingLightning': 0.9,
  'syn.magmaFists': 1.82,
  'syn.meteorDive': 2.2,
  'syn.nightfall': 3.0,
  'syn.orbitBreaker': 3.2,
  'syn.orbitalBarrage': 3.2,
  'syn.phantomRush': 3.2,
  'syn.phoenixWings': 1.32,
  'syn.primalCataclysm': 0.53,
  'syn.pyroclasticStorm': 0.65,
  'syn.starfall': 0.75,
  'syn.stormRider': 0.9,
  'syn.superconductor': 4.27,
  'syn.teslaPuppets': 5.55,
  'syn.thermalShock': 1.4,
  'syn.titanForm': 0.7,
  'syn.voidMaw': 1.4,
  'syn.volcano': 2.4,
  'syn.supernova': 1.25,
  'syn.glacierLance': 3.6,
  'syn.gammaSingularity': 1.08,
  'syn.tidalGrip': 3.6,
  'syn.tectonicUpheaval': 4.32,
  'syn.frozenNight': 3.6,
  'syn.ionStorm': 3.6,
  'syn.ballLightningWell': 3.51,
  'syn.permafrost': 3.6,
};

export function outputScale(pw: PowerSystem | undefined, info: DamageInfo, boss = false, elite = false): number {
  if (!pw?.invested) return 1;
  const id = info.abilityId ?? '';
  if (id.startsWith('syn.')) return curve(SYNERGY_OUTPUT, info.source?.level ?? 1) * ((ABILITY_OUTPUT[id.split('.').slice(0, 2).join('.')] ?? 1.8) / 1.8) * (elite && !boss ? SYNERGY_VS_ELITE : 1);
  // Plain punches and throws follow the hero's first power.
  const owned = pw.owned(), owner = info.powerId ?? owned[0];
  if (!owner) return 1;
  const pts = pw.invested(owner);
  if (boss) {
    const b = BOSS_OUTPUT[owner];
    // A lightly invested second power shares the main power's footing.
    const at = owner === owned[0] ? pts : Math.max(pts, pw.invested(owned[0]));
    return (b ? curve([[10, b[0]], [20, b[1]], [30, b[2]]], at) : 1) * (owned.length > 2 ? 1.1 : 1);
  }
  let total = 0;
  for (const p of owned) total += pw.invested(p);
  total += pw.activeSynergies?.().length ?? 0; // points spent on synergies count too
  const v = POWER_OUTPUT[owner];
  let k = v ? curve([[0, v[0]], [5, v[1]], [10, v[2]], [22, v[3]], [40, v[4]]], pts) : 1;
  // Starter boosts are for a hero's opening kit, so later powers get less of them.
  if (k > 1 && owner !== owned[0]) k = 1 + (k - 1) * Math.max(0.3, 1 - (total - pts) / 10);
  if (info.powerId && info.tags?.some((t) => SPLASH_TAGS.has(t))) k *= curve(SPLASH, Math.max(total, pts)) * KIT_OUTPUT[Math.min(3, owned.length)];
  else if (k < 1) k = 1 - (1 - k) * 0.4; // reductions fall mostly on splash, keeping direct hits solid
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

/**
 * Defensive talents from several trees stack freely. This budget lets them absorb a burst in full,
 * then passes on part of whatever they would keep absorbing, so no build becomes untouchable.
 */
export class GuardBudget {
  private left = 1;
  private t = 0;
  /** Returns the damage that gets through. `max` is the hero's max health. */
  settle(raw: number, kept: number, max: number, now: number) {
    const cap = 0.25;
    this.left = Math.min(cap, this.left + Math.max(0, now - this.t) * 0.02);
    this.t = now;
    if (kept >= raw || max <= 0) return kept;
    const want = (raw - kept) / max;
    const free = Math.min(want, this.left);
    this.left -= free;
    return raw - (free + (want - free) * 0.5) * max;
  }
}
