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
  avian: { id: 'avian', brood: 'flock', nest: 'roost', nests: 'roosts', clear: 'Tear down the roosts', blurb: 'Mutated birds have built roosts out of wreckage.',
    match: /avian|bird|crow|raven|gull|hawk|eagle|vulture|owl|wing|shrike|harpy|bat\b|bats|ptero|raptor|feather|talon|flock|condor|pelican|pigeon|gryph|griff/i, ichor: 0x5a2a20, haze: 0x8a847a, accent: '#c8b8a8' },
  beast: { id: 'beast', brood: 'feral pack', nest: 'den', nests: 'dens', clear: 'Collapse the dens', blurb: 'Feral predators have dug dens into the street.',
    match: /beast|wolf|hound|dog|canine|bear|ursa|boar|rat\b|rats|rodent|cat\b|lion|tiger|panther|ape|gorilla|primate|mammal|feral|maul|stag|elk|bull|predator|were|lycan|hyena|badger|mole/i, ichor: 0x5a1e18, haze: 0x7a6a58, accent: '#d08a6a' },
  crystal: { id: 'crystal', brood: 'shardborn', nest: 'crystal growth', nests: 'crystal growths', clear: 'Shatter the crystal growths', blurb: 'Mineral growths are splitting the bedrock and birthing armored things.',
    match: /crystal|shard|golem|stone|rock|geode|mineral|obsidian|quartz|glass|prism|lith|gargoyle|construct|armor|armour|silicon|magma|lava/i, ichor: 0x6a5a8a, haze: 0x8a8690, accent: '#b3a2e0' },
  parasite: { id: 'parasite', brood: 'infestation', nest: 'host sac', nests: 'host sacs', clear: 'Burst the host sacs', blurb: 'A parasitic growth is spreading through the block.',
    match: /parasit|leech|worm|grub|larva|maggot|host|flesh|ooze|slime|blob|amalgam|abomin|horror|infect|husk|zombie|ghoul|leech|tumor|cyst|maw|crawler|lurker/i, ichor: 0x5e1414, haze: 0x6a5a55, accent: '#e07a6a' },
};
export const FAMILY_IDS = Object.keys(FAMILIES) as FamilyId[];

const cache = new WeakMap<MonsterInfo, FamilyId | null>();
export function familyOf(m: MonsterInfo): FamilyId | null {
  if (cache.has(m)) return cache.get(m)!;
  let f: FamilyId | null = null;
  for (const text of [`${m.kind} ${m.name}`, (m.tags ?? []).join(' '), m.description ?? '']) {
    f = FAMILY_IDS.find((id) => FAMILIES[id].match.test(text)) ?? null;
    if (f) break;
  }
  cache.set(m, f);
  return f;
}

export function catalogFor(ctx: GameContext, level: number): MonsterInfo[] {
  const all = (ctx.monsters?.catalog ?? []).filter((m) => !m.kind.startsWith('boss') && !m.tags?.includes('boss'));
  const fit = all.filter((m) => level >= m.minLevel - 1 && level <= m.maxLevel + 1);
  if (fit.length) return fit;
  const tier = Math.min(6, Math.max(1, Math.ceil(level / 10)));
  return all.filter((m) => m.tier === tier);
}

/** Pick a family that the bestiary actually has at this level, preferring `want`. */
export function chooseFamily(ctx: GameContext, level: number, want?: FamilyId, coastal = false): { family: Family; kinds?: string[] } {
  const cat = catalogFor(ctx, level);
  const have = new Map<FamilyId, string[]>();
  for (const m of cat) { const f = familyOf(m); if (f) have.set(f, [...(have.get(f) ?? []), m.kind]); }
  let id = want;
  if (!id || (have.size && !have.has(id))) {
    let pool = have.size ? [...have.keys()] : FAMILY_IDS.filter((f) => coastal || f !== 'marine');
    if (coastal && pool.includes('marine') && Math.random() < 0.6) pool = ['marine'];
    id = pool[Math.floor(Math.random() * pool.length)];
  }
  return { family: FAMILIES[id], kinds: have.get(id) };
}
