import type { GameContext, MonsterInfo } from '@/contracts';

export type FamilyId = 'insect' | 'fungal' | 'marine' | 'reptile' | 'avian' | 'beast' | 'crystal' | 'parasite';

export interface Family {
  id: FamilyId;
  /** Plural noun for the creatures, e.g. "swarm insects". */
  brood: string;
  nest: string; nests: string;
  /** Verb phrase for clearing. */
  clear: string;
  blurb: string;
  match: RegExp;
  /** Colours for ichor, spores and UI accents. */
  ichor: number; haze: number; accent: string;
  coastal?: boolean; green?: boolean;
}

export const FAMILIES: Record<FamilyId, Family> = {
  insect: { id: 'insect', brood: 'swarm', nest: 'hive mound', nests: 'hive mounds', clear: 'Smash the hive mounds', blurb: 'Chitin-plated insects are breeding under the pavement.',
    match: /insect|bug|beetle|ant\b|ants|wasp|hornet|mantis|roach|spider|arach|scorpion|centipede|mite|locust|swarm|hive|chitin|termite|tick|skitter|brood/i, ichor: 0x8a6a1c, haze: 0x6e6250, accent: '#d9a441' },
  fungal: { id: 'fungal', brood: 'sporeborn', nest: 'spore bloom', nests: 'spore blooms', clear: 'Destroy the spore blooms', blurb: 'A fungal bloom is choking the block and walking hosts out of it.',
    match: /fung|spore|myco|mold|mould|plant|vine|root|thorn|bloom|tree|moss|flora|bramble|blossom|pollen|shambl|rot/i, ichor: 0x9a8458, haze: 0xa89878, accent: '#c9b48a', green: true },
  marine: { id: 'marine', brood: 'tide spawn', nest: 'tide clutch', nests: 'tide clutches', clear: 'Break open the tide clutches', blurb: 'Things from the bottom of the bay are laying eggs ashore.',
    match: /crab|crust|lobster|shrimp|isopod|barnacle|sea|deep|abyss|tide|brine|marine|aqua|fish|eel|shark|squid|octo|kraken|tentacle|jelly|coral|angler|amphib|frog|toad|leviathan|shell/i, ichor: 0x2e4a52, haze: 0x7d8a8c, accent: '#6fb3c0', coastal: true },
  reptile: { id: 'reptile', brood: 'scaled pack', nest: 'egg clutch', nests: 'egg clutches', clear: 'Crush the egg clutches', blurb: 'Cold-blooded hunters have nested in the rubble.',
    match: /reptil|lizard|saur|raptor|drake|dragon|wyvern|serpent|snake|viper|croc|gator|komodo|gecko|iguana|scal|basilisk|hydra|dino|rex|salamander/i, ichor: 0x6a4a20, haze: 0x7a6e5c, accent: '#b7a35a' },
  avian: { id: 'avian', brood: 'flock', nest: 'roost', nests: 'roosts', clear: 'Tear down the roosts', blurb: 'Winged hunters have built roosts out of wreckage.',
    match: /avian|bird|crow|raven|gull|hawk|eagle|vulture|owl|wing|shrike|harpy|bat\b|bats|ptero|raptor|feather|talon|flock|condor|pelican|pigeon|gryph|griff/i, ichor: 0x5a2a20, haze: 0x8a847a, accent: '#c8b8a8' },
  beast: { id: 'beast', brood: 'feral pack', nest: 'den', nests: 'dens', clear: 'Collapse the dens', blurb: 'Feral predators have dug dens into the street.',
    match: /beast|wolf|hound|dog|canine|bear|ursa|boar|rat\b|rats|rodent|cat\b|lion|tiger|panther|ape|gorilla|primate|mammal|feral|maul|stag|elk|bull|predator|were|lycan|hyena|badger|mole/i, ichor: 0x5a1e18, haze: 0x7a6a58, accent: '#d08a6a' },
  crystal: { id: 'crystal', brood: 'shardborn', nest: 'crystal growth', nests: 'crystal growths', clear: 'Shatter the crystal growths', blurb: 'Mineral growths are splitting the bedrock and birthing armored things.',
    match: /crystal|shard|golem|stone|rock|geode|mineral|obsidian|quartz|glass|prism|lith|gargoyle|construct|armor|armour|silicon|magma|lava/i, ichor: 0x6a5a8a, haze: 0x8a8690, accent: '#b3a2e0' },
  parasite: { id: 'parasite', brood: 'infestation', nest: 'host sac', nests: 'host sacs', clear: 'Burst the host sacs', blurb: 'A parasitic growth is spreading through the block.',
    match: /parasit|leech|worm|grub|larva|maggot|host|flesh|ooze|slime|blob|amalgam|abomin|horror|infect|husk|zombie|ghoul|leech|tumor|cyst|maw|crawler|lurker/i, ichor: 0x5e1414, haze: 0x6a5a55, accent: '#e07a6a' },
};
export const FAMILY_IDS = Object.keys(FAMILIES) as FamilyId[];

/** Explicit family tags win over name matching. */
const TAGS: [RegExp, FamilyId][] = [[/^(insect|insectoid|arachnid|arthropod|bug)$/i, 'insect'], [/^(fungal|fungus|plant|flora)$/i, 'fungal'], [/^(crustacean|abyssal|marine|aquatic|deepsea|deep-sea)$/i, 'marine'],
  [/^(reptile|reptilian|dinosaur|saurian)$/i, 'reptile'], [/^(avian|bird)$/i, 'avian'], [/^(mammal|mammalian|beast|canine)$/i, 'beast'], [/^(crystal|crystalline|mineral|construct)$/i, 'crystal'], [/^(parasite|parasitic|aberration)$/i, 'parasite']];

const cache = new WeakMap<MonsterInfo, FamilyId | null>();
export function familyOf(m: MonsterInfo): FamilyId | null {
  if (cache.has(m)) return cache.get(m)!;
  const tags = [...(((m as any).family as string | undefined) ? [(m as any).family as string] : []), ...(m.tags ?? [])];
  let f: FamilyId | null = null;
  for (const t of tags) { f = TAGS.find(([re]) => re.test(t))?.[1] ?? null; if (f) break; }
  if (!f) for (const text of [`${m.kind} ${m.name}`, tags.join(' '), m.description ?? '']) {
    f = FAMILY_IDS.find((id) => FAMILIES[id].match.test(text)) ?? null;
    if (f) break;
  }
  cache.set(m, f);
  return f;
}
/** Secondary affinities so themed encounters find bodies: winged reptiles roost, crystal-backed beasts guard geodes. */
function fits(m: MonsterInfo, f: FamilyId) {
  if (familyOf(m) === f) return true;
  const o = (m as any).origin as { name: string; desc: string } | undefined;
  const t = `${m.kind} ${o?.name ?? m.name} ${o?.desc ?? m.description ?? ''}`;
  if (f === 'avian') return !!m.tags?.includes('flying');
  if (f === 'crystal') return /crystal|shard|geode/i.test(t);
  return false;
}

const isBoss = (m: MonsterInfo) => m.kind.startsWith('boss') || !!m.tags?.includes('boss');
export function catalogFor(ctx: GameContext, level: number, slack = 1): MonsterInfo[] {
  const all = (ctx.monsters?.catalog ?? []).filter((m) => !isBoss(m));
  const fit = all.filter((m) => level >= m.minLevel - slack && level <= m.maxLevel + slack);
  if (fit.length) return fit;
  const tier = Math.min(6, Math.max(1, Math.ceil(level / 10)));
  return all.filter((m) => m.tier === tier);
}

/** Spawn cost of one monster. Bestiaries that publish `cost` expect callers naming kinds to size budgets with it. */
export function costOf(ctx: GameContext, m: MonsterInfo): number {
  const c = (m as any).cost;
  if (typeof c === 'number' && c > 0) return c;
  const all = (ctx.monsters?.catalog ?? []).filter((x) => !isBoss(x));
  const base = Math.min(...all.map((x) => x.xp || 1));
  const w = (m.xp || base) / base;
  if (w > 1.05) return Math.min(8, w);
  return m.tags?.includes('apex') ? 6 : m.tags?.includes('huge') ? 4.5 : 1 + Math.max(0, (m.tier || 1) - 1) * 0.5;
}
export const publishesCost = (ctx: GameContext) => (ctx.monsters?.catalog ?? []).some((m) => typeof (m as any).cost === 'number');

/** Typical spawn cost of one monster at this level. */
export function unitCost(ctx: GameContext, level: number, kinds?: string[]): number {
  const all = (ctx.monsters?.catalog ?? []).filter((m) => !isBoss(m));
  const set = kinds?.length ? all.filter((m) => kinds.includes(m.kind)) : catalogFor(ctx, level);
  if (!set.length) return 1;
  // the spawner leans toward creatures of the current tier
  const tier = Math.ceil(level / 10);
  let sum = 0, wsum = 0;
  for (const m of set) { const w = 1 / (1 + Math.max(0, tier - (m.tier || 1)) * 0.8); sum += costOf(ctx, m) * w; wsum += w; }
  return Math.max(1, sum / wsum);
}

/** Pick a family that the bestiary actually has near this level, preferring `want`. */
export function chooseFamily(ctx: GameContext, level: number, want?: FamilyId, coastal = false): { family: Family; kinds?: string[] } {
  if (want) {
    for (const slack of [1, 5, 10]) {
      const k = catalogFor(ctx, level, slack).filter((m) => fits(m, want)).map((m) => m.kind);
      if (k.length) return { family: FAMILIES[want], kinds: k };
    }
    // keep the authored theme for the set dressing; let the spawner choose the bodies
    return { family: FAMILIES[want] };
  }
  const have = new Map<FamilyId, string[]>();
  for (const m of catalogFor(ctx, level)) { const f = familyOf(m); if (f) have.set(f, [...(have.get(f) ?? []), m.kind]); }
  let pool = have.size ? [...have.keys()] : FAMILY_IDS.filter((f) => coastal || f !== 'marine');
  if (coastal && pool.includes('marine') && Math.random() < 0.6) pool = ['marine'];
  const id = pool[Math.floor(Math.random() * pool.length)];
  return { family: FAMILIES[id], kinds: have.get(id) };
}
