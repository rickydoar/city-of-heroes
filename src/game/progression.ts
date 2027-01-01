import { MAX_LEVEL, POWER_IDS, POWER_PICK_LEVELS, type PowerId } from '@/contracts';

/** XP needed to go from `level` to the next. */
export function xpToNext(level: number): number {
  if (level >= MAX_LEVEL) return 0;
  return Math.round((100 + 45 * (level - 1) + 6 * (level - 1) ** 2) / 5) * 5;
}
/** On-level basic kills per level if the player only fought: 6 at the start, 24 at level 10 and 84 at level 60. */
export const killsPerLevel = (level: number) => 6 + Math.min(level - 1, 9) * 2 + Math.max(0, level - 10) * 1.2;
/** Share of a level paid for a story step, given how far the hero is behind the next one. */
export const storyPay = (behind: number) => Math.min(1, Math.max(0.3, 0.4 + behind * 0.15));
export const killXp = (level: number) => xpToNext(Math.min(level, MAX_LEVEL - 1)) / killsPerLevel(level);

/** Reward for a kill. `weight` is the monster's relative worth (1 = basic). */
export function killReward(playerLevel: number, monsterLevel: number, weight: number): number {
  const diff = monsterLevel - playerLevel;
  const mod = diff >= 0 ? 1 + Math.min(diff, 8) * 0.08 : Math.max(0.1, 1 + diff * 0.12);
  // Cap the reference level so one lucky high-level kill cannot skip many levels.
  const ref = Math.min(monsterLevel, playerLevel + 5);
  if (weight >= 15) return Math.round(xpToNext(Math.min(Math.max(1, ref), MAX_LEVEL - 1)) * 0.6 * mod); // bosses
  return Math.max(1, Math.round(killXp(Math.max(1, ref)) * weight * mod));
}
/** Fraction of a level, as XP. */
export const levelXp = (level: number, frac: number) => Math.round(xpToNext(Math.min(Math.max(1, level), MAX_LEVEL - 1)) * frac);

export const picksEarned = (level: number) => POWER_PICK_LEVELS.filter((l) => level >= l).length;
export const nextPickLevel = (level: number) => POWER_PICK_LEVELS.find((l) => l > level) ?? null;

const FAMILIES: PowerId[][] = [['strength', 'flight', 'speed', 'earth'], ['telekinesis', 'gravity', 'shadow', 'energy'], ['fire', 'ice', 'lightning', 'radiation']];

/** Four random unowned powers. Each family contributes one so every offer has range; the fourth is free. */
export function rollOffer(available: PowerId[], owned: PowerId[], rand: () => number, n = 4): PowerId[] {
  const pool = available.filter((p) => !owned.includes(p));
  const out: PowerId[] = [];
  const take = (from: PowerId[]) => { const c = from.filter((p) => pool.includes(p) && !out.includes(p)); if (c.length && out.length < n) out.push(c[Math.floor(rand() * c.length)]); };
  for (const f of FAMILIES) take(f);
  while (out.length < n && out.length < pool.length) { const before = out.length; take(pool); if (out.length === before) out.push(pool.find((p) => !out.includes(p))!); }
  for (let i = out.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [out[i], out[j]] = [out[j], out[i]]; }
  return out;
}
export const isPowerId = (s: string): s is PowerId => (POWER_IDS as readonly string[]).includes(s);
