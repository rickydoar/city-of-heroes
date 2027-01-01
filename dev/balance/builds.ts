import { POWER_PICK_LEVELS, type AbilityDef, type PowerDef, type PowerId, type SlotId, type TalentNode } from '@/contracts';

/** The first talent a typical player takes, and the branch they push deepest. */
const PLAN: Record<PowerId, { first: string; focus: string }> = {
  strength: { first: 'haymaker', focus: 'brawler' },
  flight: { first: 'flyby', focus: 'striker' },
  speed: { first: 'gapClose', focus: 'blitz' },
  earth: { first: 'fissureT', focus: 'seismic' },
  telekinesis: { first: 'shove', focus: 'dominion' },
  gravity: { first: 'wellspring', focus: 'collapse' },
  shadow: { first: 'graspN', focus: 'hunger' },
  energy: { first: 'blastN', focus: 'bolts' },
  fire: { first: 'spatter', focus: 'pyro' },
  ice: { first: 'surge', focus: 'lance' },
  lightning: { first: 'chain', focus: 'arc' },
  radiation: { first: 'irradiate', focus: 'emission' },
};

/** Secondary powers for multi-power builds. */
export const PARTNERS: Record<PowerId, [PowerId, PowerId]> = {
  strength: ['fire', 'flight'], flight: ['lightning', 'ice'], speed: ['lightning', 'shadow'], earth: ['fire', 'gravity'],
  telekinesis: ['energy', 'ice'], gravity: ['energy', 'radiation'], shadow: ['gravity', 'ice'], energy: ['shadow', 'speed'],
  fire: ['ice', 'lightning'], ice: ['lightning', 'earth'], lightning: ['energy', 'earth'], radiation: ['fire', 'telekinesis'],
};

/** Ordered talents for `points` spent in one tree: chase actives, then deepen the focus branch. */
export function talentOrder(def: PowerDef, points: number): string[] {
  const plan = PLAN[def.id];
  const byId = new Map(def.talents.map((n) => [n.id, n]));
  const taken = new Set<string>();
  const out: string[] = [];
  const maxTier = Math.max(1, ...def.talents.map((n) => n.tier));
  const missing = (n: TalentNode, acc = new Set<string>()) => {
    for (const r of n.requires ?? []) { const q = byId.get(r); if (q && !taken.has(r) && !acc.has(r)) { missing(q, acc); acc.add(r); } }
    return acc;
  };
  const open = (n: TalentNode) => !taken.has(n.id) && (n.requiresPoints ?? 0) <= out.length && (n.requires ?? []).every((r) => !byId.has(r) || taken.has(r));
  const value = (n: TalentNode) => {
    let v = 0;
    if (n.id === `${def.id}.${plan.first}`) v += 100;
    if (n.grants) v += 8;
    if (n.capstone) v += 5;
    if (n.branch === plan.focus) v += 2.5 + (n.tier / maxTier) * 2;
    else v -= (n.tier / maxTier) * 2;
    const e = n.enhances ?? '';
    if (e === 'jump') v -= 2.5;
    else if (e === 'sprint' && def.id !== 'speed' && def.id !== 'flight') v -= 2;
    else if (e === 'throw' && !['telekinesis', 'earth'].includes(def.id)) v -= 1.5;
    else if (e === 'melee' && def.baseAbility) v -= 1.5;
    else if (e.includes('.')) v += 1;
    return v;
  };
  while (out.length < points) {
    // Credit prerequisites of reachable actives and capstones so the build walks toward them.
    const pull = new Map<string, number>();
    for (const n of def.talents) {
      if (taken.has(n.id) || !(n.grants || n.capstone)) continue;
      const path = [...missing(n)];
      if (!path.length || out.length + path.length + 1 > points || (n.requiresPoints ?? 0) >= points) continue;
      const w = (n.grants ? 7 : 3) - path.length * 0.4;
      for (const r of path) pull.set(r, Math.max(pull.get(r) ?? 0, w));
    }
    let best: TalentNode | null = null, bv = -Infinity;
    for (const n of def.talents) {
      if (!open(n)) continue;
      const v = value(n) + (pull.get(n.id) ?? 0);
      if (v > bv) { bv = v; best = n; }
    }
    if (!best) break;
    taken.add(best.id); out.push(best.id);
  }
  return out;
}

export interface Build { level: number; powers: PowerId[]; split: number[] }

/** Default build for measuring one power: every point in that power, overflow into partners. */
export function soloBuild(p: PowerId, level: number): Build {
  if (level <= 40) return { level, powers: [p], split: [level] };
  return { level, powers: [p, PARTNERS[p][0]], split: [40, level - 40] };
}
/** A typical campaign build: one power per pick earned, weighted toward the first. */
export function campaignBuild(p: PowerId, level: number): Build {
  const [b, c] = PARTNERS[p], [, second, third] = POWER_PICK_LEVELS;
  // Each new power gets a few points at once, then a steady share.
  const share = (since: number, k: number) => Math.max(3, Math.round((level - since + 10) * k));
  if (level < second) return { level, powers: [p], split: [level] };
  if (level < third) { const s = share(second, 0.3); return { level, powers: [p, b], split: [level - s, s] }; }
  const t = share(third, 0.3), s = share(second, 0.3);
  return { level, powers: [p, b, c], split: [level - s - t, s, t] };
}
export function evenBuild(powers: PowerId[], level: number): Build {
  const each = Math.floor(level / powers.length);
  return { level, powers, split: powers.map((_, i) => each + (i < level % powers.length ? 1 : 0)) };
}

/** The same build after paying `cost` points for synergies, taken from whichever tree is deepest. */
export function payFor(b: Build, cost: number): Build {
  const split = b.split.slice();
  for (let i = 0; i < cost; i++) { const k = split.indexOf(Math.max(...split)); if (split[k] > 0) split[k]--; }
  return { ...b, split };
}

export function ranksFor(defs: Map<PowerId, PowerDef>, b: Build) {
  const ranks: Record<string, number> = {};
  b.powers.forEach((p, i) => { for (const id of talentOrder(defs.get(p)!, b.split[i])) ranks[id] = 1; });
  return ranks;
}

export const isBasic = (a: AbilityDef) => a.powerId !== 'base' && a.cooldown <= 1.2 && a.energy <= 0;

/** Lay out the bar the way a player would: basic attack on a mouse button, biggest cooldowns first. */
export function barFor(pw: any, b: Build): Partial<Record<SlotId, string>> {
  const all: AbilityDef[] = pw.unlockedAbilities();
  const bar: Partial<Record<SlotId, string>> = { primary: 'base.melee', secondary: 'base.throw' };
  const order = (a: AbilityDef) => b.powers.indexOf(a.powerId as PowerId);
  const basics = all.filter(isBasic).sort((x, y) => order(x) - order(y));
  const meleeMain = ['strength', 'speed', 'flight', 'gravity', 'earth', 'telekinesis'].includes(b.powers[0]);
  const rest: AbilityDef[] = [];
  basics.forEach((a, i) => {
    if (i === 0 && !meleeMain) bar.primary = a.id;
    else if (bar.secondary === 'base.throw') bar.secondary = a.id;
    else rest.push(a);
  });
  const syn = all.filter((a) => pw.synergyOf(a.id)).sort((x, y) => y.cooldown - x.cooldown);
  if (syn[0]) bar.synergy1 = syn[0].id;
  if (syn[1]) bar.synergy2 = syn[1].id;
  const acts = all.filter((a) => a.powerId !== 'base' && !isBasic(a) && !pw.synergyOf(a.id));
  // The main power keeps most of its kit; partners fill in with an ultimate and their cheapest actives.
  const queues = b.powers.map((p) => acts.filter((a) => a.powerId === p).sort((x, y) => y.cooldown - x.cooldown));
  for (const q of queues) if (q.length > 2) q.splice(1, 0, q.pop()!);
  const picked: AbilityDef[] = [...rest, ...queues[0].splice(0, 5)];
  for (let i = 0; i < 8; i++) for (const q of [...queues.slice(1), queues[0]]) if (q[i]) picked.push(q[i]);
  const slots: SlotId[] = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'utility'];
  if (bar.secondary === 'base.throw') slots.push('secondary');
  slots.forEach((s, i) => { if (picked[i]) bar[s] = picked[i].id; });
  return bar;
}
