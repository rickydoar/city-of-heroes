import type { AbilityDef, BaseKitStats, LocomotionParams, PowerDef, PowerId, TalentNode } from '@/contracts';

export type EnhanceKind = 'melee' | 'throw' | 'jump' | 'dodge' | 'sprint' | 'defense' | 'ability' | 'active' | 'passive';

export const ENHANCE_INFO: Record<EnhanceKind, { label: string; short: string; key: string }> = {
  melee: { label: 'Enhances Melee', short: 'Melee', key: 'primary' },
  throw: { label: 'Enhances Grab & Throw', short: 'Throw', key: 'secondary' },
  jump: { label: 'Enhances Jump', short: 'Jump', key: 'Space' },
  dodge: { label: 'Enhances Dodge', short: 'Dodge', key: 'Ctrl' },
  sprint: { label: 'Enhances Sprint', short: 'Sprint', key: 'Shift' },
  defense: { label: 'Defense', short: 'Defense', key: '' },
  ability: { label: 'Enhances Ability', short: 'Upgrade', key: '' },
  active: { label: 'New Ability', short: 'Active', key: '' },
  passive: { label: 'Passive', short: 'Passive', key: '' },
};

export interface Enhancement { kind: EnhanceKind; ability?: AbilityDef; label: string }

const ALIASES: Record<string, EnhanceKind> = {
  'base.melee': 'melee', melee: 'melee', punch: 'melee', kick: 'melee', finisher: 'melee', airattack: 'melee', sprintattack: 'melee', combo: 'melee',
  'base.throw': 'throw', throw: 'throw', grab: 'throw', lift: 'throw', graborthrow: 'throw',
  jump: 'jump', land: 'jump', flight: 'jump', fly: 'jump', air: 'jump',
  dodge: 'dodge', dash: 'dodge', roll: 'dodge',
  sprint: 'sprint', run: 'sprint', move: 'sprint', movement: 'sprint', traversal: 'sprint',
  defense: 'defense', defence: 'defense', defensive: 'defense', passive: 'passive',
};

const RULES: [EnhanceKind, RegExp, number][] = [
  ['melee', /\b(punch\w*|kick\w*|melee|combo\w*|finisher\w*|fist\w*|jab\w*|uppercut\w*|haymaker|brawl|pummel|unarmed|knuckle\w*|melee strikes?|your strikes?|strikes? with|blows|air attack|sprint attack)\b/g, 3],
  ['throw', /\b(pick up|throw\w*|thrown|(you|can|to) (hurl|lift|toss|fling)\w*|hurl(ing)? (cars|them|it)|lift(ing)? (and|cars|heavier|up to|buses)|grab\w*|toss\w*|carrying|you carry|held (object|enem|prop)\w*|catch (objects|incoming|projectiles|thrown)|seize\w*|hoist\w*|wield\w*|grip)\b/g, 3],
  ['jump', /\b(jump\w*|(you|can|to|super|charge[d]?|your|each|every|a|chain) leap\w*|leaping|^leap|(hard|heavy|your|on|upon|when you|after) land(s|ing)?|landing|airborne|mid-?air|while in the air|glide\w*|gliding|hover\w*|flight|you fly|while flying|flying (speed|faster)|take ?off|you soar|double[- ]jump|wall[- ]run\w*|fall(ing)? damage)\b/g, 3],
  ['dodge', /\b(dodg\w*|evad\w*|evasion|blink\w*|sidestep\w*|dash\w*|phase[s]? through|afterimage\w*)\b/g, 3],
  ['sprint', /\b(sprint\w*|running|you run|while you run|skat\w*|surf\w*|slid(e|es|ing)|on foot|move faster|movement speed|footstep\w*|in your wake|trail behind)\b/g, 2.5],
  ['defense', /\b(shield\w*|armou?r\w*|block(s|ing)? (attacks?|damage|hits?|projectiles|incoming)|parr\w*|when (you are |you're )?(hit|struck|damaged|attacked)|attackers?|absorb\w*|regenerat\w*|heal\w*|reflect\w*|thorns|damage taken|resist\w*|barrier|retaliat\w*|lethal|second wind|your skin|stagger you|less damage|damage from|knock(ed)? (you )?back|knock you|break free|deflect\w*|take less|ignore all)\b/g, 2.5],
];

function explicit(v: unknown, def?: PowerDef): Enhancement | null {
  const raw = Array.isArray(v) ? v[0] : v;
  if (typeof raw !== 'string' || !raw) return null;
  const k = ALIASES[raw.toLowerCase()];
  if (k) return make(k);
  const ab = def?.abilities.find((a) => a.id === raw);
  return ab ? make('ability', ab) : null;
}
function make(kind: EnhanceKind, ability?: AbilityDef): Enhancement {
  return { kind, ability, label: kind === 'ability' && ability ? `Enhances ${ability.name}` : ENHANCE_INFO[kind].label };
}

const STOP = new Set(['with', 'from', 'super', 'field', 'wave', 'blast', 'strike', 'form', 'call', 'charged', 'power', 'force']);
export function inferKind(name: string, text: string, def?: PowerDef): Enhancement {
  const n = name.toLowerCase();
  // Chain effects 'jump' between targets; that is not the hero jumping.
  const t = /\b(chain\w*|arc\w*|current|lightning|bolt\w*|electric\w*|spark\w*|flame\w*|fire)\b/.test(text.toLowerCase()) && !/\b(you|your) (jump|leap)/i.test(text)
    ? text.toLowerCase().replace(/\b(each|every|per|additional|extra|more|\d+|two|three|four|five) (jump|leap)s?\b/g, '').replace(/\b(jump|leap)(s|ing)? (to|between|from)\b/g, '')
    : text.toLowerCase();
  if (/\b(air attack|attack(ing)? (in|while in) (mid-?air|the air)|aerial attack|diving attack)\b/.test(t)) return make('melee');
  let best: Enhancement = make('passive'), score = 0;
  for (const a of def?.abilities ?? []) {
    const an = a.name.toLowerCase();
    if (an.length < 3) continue;
    let s = (t.includes(an) ? 9 : 0) + (n.includes(an) ? 6 : 0);
    if (!s) for (const w of an.split(/[^a-z]+/)) if (w.length > 3 && !STOP.has(w) && new RegExp('\\b' + w.replace(/s$/, '')).test(t)) s = Math.max(s, a.id === def!.baseAbility ? 4 : 5);
    if (s > score) { score = s; best = make('ability', a); }
  }
  // An explicit mention of a base action outranks a loose ability-name match.
  for (const [k, re, w] of RULES) {
    const s = ((t.match(re)?.length ?? 0) + 1.5 * (n.match(re)?.length ?? 0)) * w;
    if (s > score) { score = s; best = make(k); }
  }
  return best;
}

const cache = new WeakMap<TalentNode, Enhancement>();
export function nodeEnhancement(def: PowerDef, node: TalentNode): Enhancement {
  let e = cache.get(node);
  if (e) return e;
  const any = node as any;
  const granted = node.grants ? def.abilities.find((a) => a.id === node.grants) : undefined;
  e = granted ? make('active', granted)
    : explicit(any.enhances ?? any.modifies ?? any.affects ?? any.enhancement ?? any.baseMove, def)
      ?? inferKind(node.name, node.description + ' ' + (node.rankDescriptions ?? []).join(' '), def);
  cache.set(node, e);
  return e;
}

export interface Perk { name: string; description: string; kind: EnhanceKind; ability?: AbilityDef }

// Used only when a power ships no perk text. Limited to the perks the design fixes; others fall back to neutral copy.
const PERKS: Partial<Record<PowerId, [string, string, EnhanceKind]>> = {
  strength: ['Empowered Melee', 'Your punches and kicks hit far harder.', 'melee'],
  flight: ['Take Flight', 'Double-tap jump to take off and fly.', 'jump'],
  speed: ['Super Sprint', 'Your sprint and dodge move at superhuman speed.', 'sprint'],
  telekinesis: ['Distant Grip', 'Grab and throw objects from far away.', 'throw'],
};

/** The free thing a power gives on pick: an ability, or an enhancement of a base action. */
export function freePerk(def: PowerDef, measured?: Measured): Perk {
  const any = def as any;
  const p = any.perk ?? any.basePerk ?? any.freePerk ?? any.baseEnhancement ?? any.innate ?? any.passive ?? any.basePassive;
  const ab = def.baseAbility ? def.abilities.find((a) => a.id === def.baseAbility) : undefined;
  const known = PERKS[def.id];
  const fb = known ?? [`${def.name}`, def.tagline || def.description, 'passive' as EnhanceKind];
  if (p && typeof p === 'object' && (p.description || p.name)) {
    const name = p.name ?? fb[0], description = p.description ?? fb[1];
    return { name, description, kind: (explicit(p.enhances ?? p.kind, def) ?? inferKind(name, description)).kind, ability: ab };
  }
  if (typeof p === 'string' && p) return { name: fb[0], description: p, kind: inferKind('', p).kind, ability: ab };
  if (ab) return { name: ab.name, description: ab.description, kind: 'active', ability: ab };
  if (measured && measured.kinds.length && (!known || !measured.kinds.includes(fb[2]))) {
    const k = measured.kinds[0];
    return { name: `${def.name}: ${ENHANCE_INFO[k].short}`, description: measured.lines.slice(0, 3).join('. ') + '.', kind: k };
  }
  return { name: fb[0], description: fb[1], kind: fb[2] };
}

export interface Measured { kinds: EnhanceKind[]; lines: string[]; byKind: Partial<Record<EnhanceKind, string[]>> }
export interface Snapshot { kit: Partial<BaseKitStats>; loco: Partial<LocomotionParams>; hp: number; en: number }

const fmt = (n: number) => (Math.abs(n) >= 100 ? Math.round(n).toLocaleString() : (Math.round(n * 10) / 10).toString());
const mass = (kg: number) => (kg >= 1000 ? `${fmt(kg / 1000)} t` : `${Math.round(kg)} kg`);

type StatRow = [keyof BaseKitStats, EnhanceKind, (a: any, b: any) => string];
const KIT_ROWS: StatRow[] = [
  ['meleeDamage', 'melee', (a, b) => `Melee damage ×${fmt(b / (a || 1))}`],
  ['meleeType', 'melee', (_a, b) => `Melee deals ${b} damage`],
  ['meleeKnockback', 'melee', (a, b) => `Knockback ×${fmt(b / (a || 1))}`],
  ['meleeSpeed', 'melee', (a, b) => `Attack speed ×${fmt(b / (a || 1))}`],
  ['meleeRange', 'melee', (_a, b) => `Reach ${fmt(b)} m`],
  ['meleeArc', 'melee', () => 'Wider melee arc'],
  ['meleeDestruction', 'melee', () => 'Melee smashes walls and cars'],
  ['comboLength', 'melee', (_a, b) => `${b}-hit combo`],
  ['maxLiftMass', 'throw', (_a, b) => `Lift up to ${mass(b)}${b >= 10000 ? ' (buses)' : b >= 1200 ? ' (cars)' : ''}`],
  ['grabRange', 'throw', (_a, b) => `Grab range ${fmt(b)} m`],
  ['throwSpeed', 'throw', (a, b) => `Throw speed ×${fmt(b / (a || 1))}`],
  ['throwDamage', 'throw', (a, b) => `Throw damage ×${fmt(b / (a || 1))}`],
  ['canGrabEnemies', 'throw', (_a, b) => (b ? 'Grab and throw enemies' : 'Cannot grab enemies')],
];
type LocoRow = [keyof LocomotionParams, EnhanceKind, (a: any, b: any) => string];
const LOCO_ROWS: LocoRow[] = [
  ['canHover', 'jump', (_a, b) => (b ? 'Hover in mid-air' : 'Hover disabled')],
  ['jumpSpeed', 'jump', (a, b) => `Jump power ×${fmt(b / (a || 1))}`],
  ['airJumps', 'jump', (_a, b) => `${b} extra mid-air jump${b === 1 ? '' : 's'}`],
  ['gravity', 'jump', (a, b) => (b < a ? 'Lighter gravity' : 'Heavier gravity')],
  ['noFallDamage', 'jump', () => 'No fall damage'],
  ['airControl', 'jump', () => 'Improved air control'],
  ['sprintSpeed', 'sprint', (_a, b) => `Sprint ${Math.round(b * 3.6)} km/h`],
  ['runSpeed', 'sprint', (_a, b) => `Run ${Math.round(b * 3.6)} km/h`],
];

export function measure(a: Snapshot, b: Snapshot): Measured {
  const m: Measured = { kinds: [], lines: [], byKind: {} };
  const add = (k: EnhanceKind, s: string) => {
    if (!m.byKind[k]) { m.byKind[k] = []; m.kinds.push(k); }
    m.byKind[k]!.push(s); m.lines.push(s);
  };
  for (const [k, kind, f] of KIT_ROWS) if (a.kit[k] !== undefined && b.kit[k] !== undefined && a.kit[k] !== b.kit[k]) add(kind, f(a.kit[k], b.kit[k]));
  for (const [k, kind, f] of LOCO_ROWS) if (a.loco[k] !== undefined && b.loco[k] !== undefined && a.loco[k] !== b.loco[k]) add(kind, f(a.loco[k], b.loco[k]));
  if (b.hp > a.hp * 1.01) add('defense', `Max health ×${fmt(b.hp / a.hp)}`);
  if (b.en > a.en * 1.01) add('passive', `Max energy ${Math.round(b.en)}`);
  return m;
}
