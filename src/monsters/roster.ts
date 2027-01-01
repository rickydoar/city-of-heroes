import type { DamageType, PowerId, StatusId } from '@/contracts';
import type { Act } from './anim';
import type { SkinLook } from './material';

export type FxKind = 'acid' | 'ink' | 'spore' | 'quill' | 'shard' | 'rock' | 'ember' | 'bile' | 'web' | 'dust' | 'blood';
export type AtkKind = 'melee' | 'slam' | 'leap' | 'charge' | 'spit' | 'volley' | 'lob' | 'breath' | 'grapple' | 'nova' | 'roar' | 'summon' | 'zone' | 'dive';

export interface Attack {
  id: string;
  kind: AtkKind;
  act: Act;
  min?: number; // min distance (edge to edge)
  range: number;
  windup: number;
  recover?: number;
  dur?: number; // active duration for charge / breath
  cd: number;
  dmg: number; // level-1 damage (player has 100 hp)
  type?: DamageType;
  radius?: number;
  arc?: number;
  knock?: number;
  lift?: number;
  speed?: number;
  count?: number;
  fx?: FxKind;
  status?: [StatusId, number, number]; // id, duration, magnitude (dot magnitudes are level-1)
  air?: boolean; // can reach airborne targets
  airOnly?: boolean;
  wreck?: number; // destruction power
  weight?: number;
  lead?: number; // 0..1 prediction
  summon?: string;
  buff?: [StatusId, number, number];
  token?: boolean;
}

export interface Variant { name: string; from: number; look: SkinLook; resist?: Partial<Record<DamageType, number>>; hp?: number; scale?: number; extra?: Attack }

export interface Def {
  kind: string;
  name: string;
  desc: string;
  family: string;
  tier: number;
  min: number; max: number;
  scale: number; // world scale of the authored model
  radius: number; height: number; mass: number;
  hp: number; // level-1 health (basic = 40)
  speed: number;
  cost: number; // spawn budget
  resist: Partial<Record<DamageType, number>>;
  tags: string[];
  counters: PowerId[];
  attacks: Attack[];
  variants?: Variant[];
  fly?: number; // cruise altitude
  keep?: number; // preferred range for kiters
  flank?: number; // 0..1
  armor?: number; // frontal damage multiplier
  thorns?: number; // melee reflect (level-1)
  anchored?: boolean;
  pack?: [number, number];
  regen?: number; // fraction per second
  deathBurst?: Attack;
  voice: 'small' | 'medium' | 'large' | 'flyer';
  blood?: number;
  dodge?: number;
}

const melee = (act: Act, range: number, dmg: number, o: Partial<Attack> = {}): Attack => ({ id: act, kind: 'melee', act, range, windup: 0.5, cd: 1.6, dmg, arc: 1.1, knock: 4, token: true, ...o });
const slam = (radius: number, dmg: number, o: Partial<Attack> = {}): Attack => ({ id: 'slam', kind: 'slam', act: 'slam', range: radius * 0.8, radius, windup: 0.9, recover: 0.8, cd: 6, dmg, knock: 10, lift: 6, wreck: 8, fx: 'dust', token: true, ...o });
const leap = (min: number, range: number, dmg: number, o: Partial<Attack> = {}): Attack => ({ id: 'leap', kind: 'leap', act: 'leap', min, range, radius: 2.5, windup: 0.55, recover: 0.6, cd: 6, dmg, knock: 7, lead: 0.6, ...o });
const charge = (min: number, range: number, dmg: number, speed: number, o: Partial<Attack> = {}): Attack => ({ id: 'charge', kind: 'charge', act: 'charge', min, range, windup: 0.8, dur: 1.4, recover: 0.9, cd: 7, dmg, speed, knock: 14, lift: 5, wreck: 10, ...o });
const spit = (fx: FxKind, range: number, dmg: number, o: Partial<Attack> = {}): Attack => ({ id: 'spit', kind: 'spit', act: 'cast', min: 4, range, windup: 0.6, cd: 3, dmg, speed: 32, fx, air: true, lead: 0.7, ...o });
const volley = (fx: FxKind, range: number, dmg: number, count: number, o: Partial<Attack> = {}): Attack => ({ id: 'volley', kind: 'volley', act: 'cast', min: 5, range, windup: 0.8, cd: 6, dmg, speed: 36, count, fx, air: true, lead: 0.8, ...o });
const lob = (fx: FxKind, range: number, dmg: number, o: Partial<Attack> = {}): Attack => ({ id: 'lob', kind: 'lob', act: 'throw', min: 8, range, radius: 4, windup: 0.8, cd: 6, dmg, speed: 24, fx, knock: 8, lead: 0.8, wreck: 5, ...o });
const breath = (fx: FxKind, range: number, dmg: number, type: DamageType, o: Partial<Attack> = {}): Attack => ({ id: 'breath', kind: 'breath', act: 'breath', range, windup: 0.8, dur: 1.6, recover: 0.6, cd: 8, dmg, type, arc: 0.4, fx, air: true, ...o });
const grapple = (fx: FxKind, range: number, dmg: number, o: Partial<Attack> = {}): Attack => ({ id: 'grapple', kind: 'grapple', act: 'grab', min: 6, range, windup: 0.7, cd: 8, dmg, speed: 55, fx, air: true, lead: 0.9, status: ['slow', 2, 0.5], ...o });
const nova = (fx: FxKind, radius: number, dmg: number, type: DamageType, o: Partial<Attack> = {}): Attack => ({ id: 'nova', kind: 'nova', act: 'nova', range: radius * 0.9, radius, windup: 1.0, recover: 0.7, cd: 9, dmg, type, fx, knock: 12, air: true, ...o });
const zone = (fx: FxKind, range: number, dmg: number, type: DamageType, o: Partial<Attack> = {}): Attack => ({ id: 'zone', kind: 'zone', act: 'cast', min: 3, range, radius: 5, windup: 0.7, dur: 6, cd: 10, dmg, type, fx, lead: 1, status: ['slow', 1, 0.45], ...o });
const roar = (buff: [StatusId, number, number], o: Partial<Attack> = {}): Attack => ({ id: 'roar', kind: 'roar', act: 'roar', range: 25, radius: 18, windup: 0.6, recover: 1.0, cd: 18, dmg: 0, buff, ...o });

export const ROSTER: Def[] = [
  {
    kind: 'stalker', name: 'Flayed Stalker', family: 'parasitic', tier: 1, min: 1, max: 22, voice: 'small',
    desc: 'A gaunt, skinless humanoid hollowed out by parasites. Hunts in loose packs and pounces from the flanks. Burns easily.',
    scale: 1.0, radius: 0.45, height: 1.9, mass: 70, hp: 40, speed: 6.5, cost: 1, pack: [2, 4], flank: 0.7,
    resist: { fire: 1.5, radiation: 1.3, shadow: 0.6 }, tags: ['ground', 'melee', 'parasitic'], counters: ['shadow'],
    attacks: [melee('swipe', 1.6, 6), melee('swipe2', 1.6, 6), leap(6, 14, 8, { cd: 8 })],
    variants: [{ name: 'Bile Stalker', from: 8, look: { hue: 0.5, sat: 1.1, bruise: 0xa0a060, wet: 0.8 }, resist: { fire: 1.3, cold: 1.4, shadow: 0.6 }, extra: spit('bile', 30, 6, { type: 'radiation' }) }],
  },
  {
    kind: 'hound', name: 'Spineback Hound', family: 'mammal', tier: 1, min: 1, max: 25, voice: 'small',
    desc: 'A feral dog with bone spurs through its hide. Circles in packs, runs down fleeing targets and drags them to a stop.',
    scale: 0.85, radius: 0.5, height: 1.15, mass: 55, hp: 34, speed: 10, cost: 0.8, pack: [3, 5], flank: 1,
    resist: { cold: 1.3, electric: 1.3, kinetic: 0.75 }, tags: ['ground', 'melee', 'fast', 'antiRanged', 'mammal'], counters: ['speed', 'energy', 'fire'],
    attacks: [melee('bite', 1.3, 5, { windup: 0.4, cd: 1.4 }), leap(4, 16, 7, { cd: 5, lead: 0.9, status: ['slow', 2, 0.4] })],
    variants: [{ name: 'Ashen Hound', from: 12, look: { gain: 0.6, bruise: 0xff9060, glow: 0xff5010, glowMode: 1, glowAmt: 1.5 }, resist: { fire: 0.5, cold: 1.6 }, extra: spit('ember', 26, 6, { type: 'fire', status: ['burn', 3, 2] }) }],
  },
  {
    kind: 'tarantula', name: 'Sewer Tarantula', family: 'arachnid', tier: 1, min: 3, max: 28, voice: 'small', blood: 0x6a7060,
    desc: 'A dog-sized tarantula that hangs back and spits webbing. Its webs pin fast movers in place and drag fliers down. The bristling hair catches fire at once.',
    scale: 1.0, radius: 0.7, height: 0.85, mass: 60, hp: 32, speed: 8, cost: 1.1, pack: [1, 3], keep: 12, dodge: 0.25,
    resist: { fire: 1.6, physical: 1.2, radiation: 0.6 }, tags: ['ground', 'ranged', 'antiAir', 'antiSpeed', 'arachnid'], counters: ['speed', 'flight'],
    attacks: [spit('web', 40, 5, { speed: 38, cd: 3, status: ['slow', 2.5, 0.45] }), grapple('web', 40, 4, { cd: 9, status: ['root', 1.2, 1] }), melee('bite', 1.4, 6, { status: ['irradiated', 3, 1.5] })],
    variants: [{ name: 'Widow Tarantula', from: 14, look: { gain: 0.45, bruise: 0xff5040, bruiseAmt: 1, wet: 0.6 }, resist: { fire: 1.4, cold: 1.4, shadow: 0.5 }, extra: zone('web', 30, 2, 'physical', { status: ['slow', 1, 0.6] }) }],
  },
  {
    kind: 'crab', name: 'Wharf Crusher', family: 'crustacean', tier: 2, min: 8, max: 35, voice: 'medium', blood: 0x8a9098,
    desc: 'A car-sized shore crab. Its shell turns aside blows from the front, so strike from behind or shock it. Clamps onto anything that gets close.',
    scale: 1.0, radius: 0.9, height: 1.1, mass: 300, hp: 60, speed: 5, cost: 1.6, pack: [1, 2], armor: 0.5,
    resist: { physical: 0.6, kinetic: 0.7, electric: 1.6, force: 1.3 }, tags: ['ground', 'melee', 'armored', 'crustacean'], counters: ['strength', 'speed'],
    attacks: [melee('swipe', 1.8, 8, { windup: 0.6 }), melee('grab', 2, 7, { id: 'clamp', windup: 0.7, cd: 6, status: ['root', 1.2, 1] }), spit('acid', 35, 6, { type: 'physical', cd: 5 })],
    variants: [{ name: 'Abyssal Crusher', from: 22, look: { hue: 3.4, sat: 0.8, gain: 0.8 }, scale: 1.25, hp: 1.3, resist: { physical: 0.6, cold: 0.5, fire: 1.5, electric: 1.3 } }],
  },
  {
    kind: 'beetle', name: 'Bombardier Scarab', family: 'insect', tier: 2, min: 9, max: 36, voice: 'small', blood: 0x8a8030,
    desc: 'An armored beetle whose iridescent shell scatters energy blasts. Takes wing to ram distant targets and sprays scalding chemicals. Heavy blows crack the shell.',
    scale: 1.1, radius: 0.8, height: 0.95, mass: 150, hp: 50, speed: 7, cost: 1.5, pack: [1, 3], armor: 0.7,
    resist: { energy: 0.5, fire: 0.6, force: 1.4, kinetic: 1.4, cold: 1.3 }, tags: ['ground', 'armored', 'antiRanged', 'insect'], counters: ['energy', 'fire', 'ice'],
    attacks: [charge(7, 35, 10, 24, { wreck: 4 }), breath('acid', 8, 2.4, 'fire', { status: ['burn', 2, 1.5] }), leap(8, 30, 8, { air: true, cd: 8 }), melee('bite', 1.4, 7)],
    variants: [{ name: 'Cobalt Scarab', from: 22, look: { hue: 2.2, sat: 0.8 }, resist: { electric: 0.5, energy: 0.7, fire: 1.4, force: 1.3 }, extra: spit('shard', 40, 7, { type: 'electric' }) }],
  },
  {
    kind: 'werewolf', name: 'Lycan Alpha', family: 'mammal', tier: 3, min: 16, max: 45, voice: 'medium',
    desc: 'A towering wolf-man that leads the pack. Its howl drives nearby beasts into a frenzy, and it can leap high enough to swat fliers out of the air.',
    scale: 1.3, radius: 0.7, height: 2.6, mass: 250, hp: 110, speed: 9.5, cost: 3, pack: [1, 1], flank: 0.5, dodge: 0.35, regen: 0.01,
    resist: { fire: 1.4, energy: 1.3, physical: 0.8, shadow: 0.7 }, tags: ['ground', 'melee', 'leader', 'antiAir', 'mammal'], counters: ['flight', 'shadow', 'strength'],
    attacks: [melee('swipe', 2.2, 9, { windup: 0.45 }), melee('swipe2', 2.2, 9, { windup: 0.4 }), leap(6, 30, 12, { air: true, radius: 3.5, wreck: 6, lead: 0.9 }), roar(['haste', 6, 0.3])],
    variants: [{ name: 'Rime Lycan', from: 30, look: { gain: 2.2, tint: 0xc0d0e8, coat: 0.8, coatCol: 0xc8d8e8 }, resist: { cold: 0.4, fire: 1.6, physical: 0.8 }, extra: breath('shard', 10, 4, 'cold', { status: ['chill', 2, 0.4] }) }],
  },
  {
    kind: 'rotstag', name: 'Blight Stag', family: 'fungal', tier: 3, min: 18, max: 48, voice: 'medium', blood: 0x8a7040,
    desc: 'A stag overtaken by fungus. Lays choking spore fields that snare fast movers, mends its allies and bursts into spores when killed. Fire cleanses it.',
    scale: 1.5, radius: 0.8, height: 2.6, mass: 300, hp: 70, speed: 7, cost: 2.2, pack: [1, 1], keep: 16,
    resist: { fire: 1.7, cold: 1.2, radiation: 0.4, shadow: 0.7 }, tags: ['ground', 'ranged', 'support', 'antiSpeed', 'fungal'], counters: ['speed', 'radiation'],
    attacks: [zone('spore', 35, 3, 'radiation', { radius: 6, status: ['slow', 1.2, 0.55] }), spit('spore', 45, 7, { type: 'radiation', status: ['root', 1, 1], cd: 5 }),
      roar(['regen', 5, 3], { id: 'mend', act: 'summon', cd: 14 }), melee('bite', 1.8, 8, { knock: 10 })],
    deathBurst: nova('spore', 6, 8, 'radiation', { status: ['slow', 3, 0.4] }),
    variants: [{ name: 'Cinder Stag', from: 32, look: { gain: 0.5, coat: 0, glow: 0xff6010, glowMode: 1, glowAmt: 2 }, resist: { fire: 0.4, cold: 1.6, radiation: 0.6 }, extra: zone('ember', 35, 4, 'fire', { id: 'cinders', status: ['burn', 2, 2] }) }],
  },
  {
    kind: 'croc', name: 'Culvert Crocodile', family: 'reptile', tier: 3, min: 18, max: 46, voice: 'medium',
    desc: 'A crocodile grown monstrous in the storm drains. Lunges from ambush, locks its jaws and death-rolls. Its scutes shed blades and bullets of force, but cold stiffens it.',
    scale: 1.8, radius: 1.1, height: 1.0, mass: 900, hp: 100, speed: 7, cost: 2.6, pack: [1, 2], armor: 0.7,
    resist: { cold: 1.6, electric: 1.3, physical: 0.7, fire: 0.8 }, tags: ['ground', 'melee', 'armored', 'antiSpeed', 'reptile'], counters: ['speed', 'strength'],
    attacks: [melee('bite', 2.5, 10, { windup: 0.5 }), melee('spin', 2.5, 14, { id: 'deathroll', windup: 0.7, recover: 1, cd: 8, status: ['root', 1.5, 1] }), charge(5, 22, 11, 26, { dur: 0.8, windup: 0.6, status: ['slow', 2, 0.5], wreck: 6 })],
    variants: [{ name: 'Albino Crocodile', from: 32, look: { sat: 0.15, gain: 1.5 }, hp: 1.2, resist: { energy: 1.5, shadow: 0.5, cold: 1.4, physical: 0.7 } }],
  },
  {
    kind: 'weaver', name: 'Gloom Weaver', family: 'arachnid', tier: 4, min: 26, max: 55, voice: 'medium', blood: 0x303848,
    desc: 'A many-legged horror that carpets streets in webbing, hatches broods of spiders and reels fliers out of the sky. Thrives in darkness; energy and fire burn it away.',
    scale: 1.8, radius: 1.3, height: 1.7, mass: 500, hp: 120, speed: 9, cost: 4, pack: [1, 1], keep: 12, dodge: 0.3,
    resist: { shadow: 0.4, radiation: 0.6, fire: 1.5, energy: 1.4 }, tags: ['ground', 'ranged', 'summoner', 'antiAir', 'antiSpeed', 'arachnid'], counters: ['speed', 'flight', 'shadow'],
    attacks: [grapple('web', 55, 8, { status: ['root', 1.5, 1] }), zone('web', 40, 2, 'physical', { radius: 7, status: ['slow', 1, 0.6] }),
      { id: 'brood', kind: 'summon', act: 'summon', range: 50, windup: 1, recover: 0.6, cd: 20, dmg: 0, summon: 'tarantula', count: 2, fx: 'web' },
      volley('acid', 50, 5, 4, { type: 'radiation' }), leap(6, 25, 11, { lead: 1 })],
  },
  {
    kind: 'brute', name: 'Twin-Skull Brute', family: 'parasitic', tier: 4, min: 28, max: 58, voice: 'large',
    desc: 'Two bodies fused into one hulking mass. Tears up the street and hurls it, and its overhead smash breaks through any guard. The exposed flesh is easy to burn and shock.',
    scale: 1.9, radius: 1.2, height: 4.1, mass: 1800, hp: 180, speed: 7, cost: 4.5, pack: [1, 1],
    resist: { physical: 0.7, kinetic: 0.8, fire: 1.3, electric: 1.4, shadow: 1.3 }, tags: ['ground', 'melee', 'antiTank', 'huge', 'parasitic'], counters: ['strength', 'earth', 'energy'],
    attacks: [melee('swipe', 2.8, 12, { knock: 14, windup: 0.7 }), slam(8, 18, { wreck: 20, windup: 1.1, status: ['vulnerable', 5, 0.25] }), lob('rock', 60, 12, { air: true, speed: 32, wreck: 12 }), charge(10, 40, 13, 20, { wreck: 15 })],
    variants: [{ name: 'Plague Brute', from: 42, look: { hue: 1.0, sat: 0.7, bruise: 0x90a050, bruiseAmt: 1 }, resist: { radiation: 0.4, fire: 1.6, physical: 0.7 }, extra: nova('bile', 9, 10, 'radiation', { status: ['weaken', 5, 0.25] }) }],
  },
  {
    kind: 'kraken', name: 'Tide Horror', family: 'abyssal', tier: 4, min: 26, max: 55, voice: 'large', blood: 0x202838,
    desc: 'A deep-sea cephalopod hauled onto land. Anchors itself with its arms so it cannot be lifted, reels in fliers and blinds with ink.',
    scale: 2.0, radius: 1.5, height: 3.5, mass: 2500, hp: 150, speed: 4.5, cost: 4, pack: [1, 1], anchored: true, keep: 10,
    resist: { electric: 1.6, cold: 1.3, fire: 0.6, force: 0.5, physical: 0.8 }, tags: ['ground', 'ranged', 'antiAir', 'anchored', 'antiTelekinesis', 'abyssal'], counters: ['flight', 'telekinesis', 'gravity'],
    attacks: [grapple('ink', 50, 8, { status: ['root', 1, 1] }), spit('ink', 50, 8, { type: 'shadow', status: ['blind', 2.5, 0.5] }),
      melee('swipe', 3.5, 11, { arc: 1.6, knock: 12 }), nova('ink', 8, 10, 'shadow', { status: ['slow', 3, 0.5] })],
    variants: [{ name: 'Pale Horror', from: 40, look: { sat: 0.25, gain: 1.6, tint: 0xb0c0d0, glow: 0x40c0ff, glowMode: 1, glowAmt: 1.5 }, hp: 1.2, resist: { electric: 0.6, fire: 1.4, energy: 1.3, force: 0.5 } }],
  },
  {
    kind: 'pteranodon', name: 'Dusk Pteranodon', family: 'reptile', tier: 3, min: 20, max: 60, voice: 'flyer',
    desc: 'A leathery-winged hunter that circles above the rooftops and dives on prey. Meets fliers in their own element. Its thin wing membranes tear under lightning and cold.',
    scale: 2.2, radius: 1.2, height: 1.4, mass: 200, hp: 60, speed: 16, cost: 2, pack: [1, 2], fly: 12,
    resist: { electric: 1.5, cold: 1.4, energy: 1.2, physical: 0.8 }, tags: ['flying', 'antiAir', 'reptile'], counters: ['flight', 'earth'],
    attacks: [{ id: 'dive', kind: 'dive', act: 'grab', range: 40, windup: 0.7, recover: 0.8, cd: 4.5, dmg: 11, speed: 32, knock: 10, air: true, lead: 0.8, radius: 3 },
      volley('acid', 50, 5, 3, { cd: 7, act: 'roar' })],
    variants: [{ name: 'Storm Pteranodon', from: 36, look: { tint: 0x90a8d0, glow: 0x60a0ff, glowMode: 1, glowAmt: 1.2 }, resist: { electric: 0.4, fire: 1.4, energy: 1.3 }, extra: spit('shard', 40, 8, { type: 'electric', status: ['shock', 0.6, 1] }) }],
  },
  {
    kind: 'ursine', name: 'Shardback Bear', family: 'mammal', tier: 5, min: 36, max: 60, voice: 'large',
    desc: 'A grizzly with crystal shards bursting from its back. Punching it hurts you back, and it sheds volleys of shards. Blunt force shatters the growths.',
    scale: 2.2, radius: 1.3, height: 2.7, mass: 1500, hp: 160, speed: 8, cost: 4, pack: [1, 1], thorns: 3,
    resist: { energy: 0.5, cold: 0.5, force: 1.5, kinetic: 1.3, fire: 1.2 }, tags: ['ground', 'melee', 'thorns', 'antiTank', 'mammal'], counters: ['strength', 'energy', 'ice'],
    attacks: [melee('swipe', 2.5, 11, { knock: 12 }), slam(7, 14, { wreck: 14 }), volley('shard', 50, 5, 5, { act: 'roar', type: 'cold', status: ['chill', 2, 0.3] }), charge(10, 35, 13, 22, { wreck: 14 })],
    variants: [{ name: 'Magma Bear', from: 42, look: { hue: 3.6, gain: 0.8, glow: 0xff5010, glowMode: 2, glowAmt: 1.5 }, resist: { fire: 0.4, cold: 1.6, force: 1.3 }, extra: breath('ember', 14, 5, 'fire', { status: ['burn', 3, 3] }) }],
  },
  {
    kind: 'trike', name: 'Siege Hornback', family: 'reptile', tier: 5, min: 38, max: 60, voice: 'large',
    desc: 'A horned, frilled juggernaut. Nearly impervious head-on and far too heavy to lift. Its charge flattens cars and breaks walls; bait it aside and hit the flank.',
    scale: 3.4, radius: 1.8, height: 3.2, mass: 9000, hp: 200, speed: 7, cost: 5, pack: [1, 1], armor: 0.35, anchored: true,
    resist: { physical: 0.6, kinetic: 0.5, force: 0.6, radiation: 1.5, shadow: 1.4, electric: 1.2 }, tags: ['ground', 'melee', 'armored', 'charger', 'anchored', 'antiTelekinesis', 'antiRanged', 'huge', 'reptile'], counters: ['telekinesis', 'gravity', 'strength', 'energy'],
    attacks: [charge(8, 50, 18, 26, { wreck: 30, windup: 1.0, dur: 1.8 }), melee('bite', 2.5, 12, { knock: 16, lift: 8 }), slam(8, 12, { act: 'stomp', wreck: 18 })],
    variants: [{ name: 'Obsidian Hornback', from: 45, look: { gain: 0.45, sat: 0.4, wet: 0.6, wetPatch: 0.3 }, hp: 1.25, resist: { physical: 0.5, energy: 0.6, force: 1.4, cold: 1.3 } }],
  },
  {
    kind: 'golem', name: 'Geode Colossus', family: 'crystalline', tier: 6, min: 46, max: 60, voice: 'large', blood: 0x77777c,
    desc: 'Living stone veined with amethyst. Immovable, shrugs off energy and elements, and hurls boulders at anything airborne. Raw force cracks it.',
    scale: 2.6, radius: 1.6, height: 5.2, mass: 20000, hp: 260, speed: 5, cost: 6, pack: [1, 1], anchored: true, armor: 0.8,
    resist: { energy: 0.4, electric: 0.4, fire: 0.6, radiation: 0.5, force: 1.5, kinetic: 1.4, physical: 1.1 }, tags: ['ground', 'melee', 'armored', 'anchored', 'antiTelekinesis', 'huge', 'crystalline'], counters: ['telekinesis', 'gravity', 'lightning', 'energy', 'radiation'],
    attacks: [melee('swipe', 3, 14, { knock: 16, windup: 0.7 }), slam(10, 18, { wreck: 30, windup: 1.1 }), lob('rock', 80, 14, { radius: 5, wreck: 20, air: true, speed: 34 }), nova('shard', 12, 12, 'energy', { status: ['stun', 0.8, 1] })],
    variants: [{ name: 'Glacial Colossus', from: 52, look: { tint: 0xb0d0ff, gain: 1.3, glow: 0x60c0ff, wet: 0.6 }, resist: { cold: 0.3, fire: 1.6, force: 1.4, energy: 0.6 }, extra: breath('shard', 18, 5, 'cold', { status: ['chill', 3, 0.5] }) }],
  },
  {
    kind: 'rex', name: 'Apex Rex', family: 'reptile', tier: 6, min: 48, max: 60, voice: 'large',
    desc: 'The top predator of the outbreak. Its roar staggers heroes, its charge smashes through storefronts, and it leaps to snatch fliers from the sky.',
    scale: 3.4, radius: 2.4, height: 5.4, mass: 12000, hp: 340, speed: 11, cost: 8, pack: [1, 1],
    resist: { physical: 0.75, fire: 0.75, kinetic: 0.8, cold: 1.4, electric: 1.3, shadow: 1.3 }, tags: ['ground', 'melee', 'huge', 'apex', 'reptile'], counters: ['flight', 'strength', 'fire', 'speed'],
    attacks: [melee('bite', 3.5, 16, { knock: 14, windup: 0.6, wreck: 15 }), charge(12, 60, 18, 30, { wreck: 40, dur: 1.8 }), leap(10, 50, 16, { air: true, radius: 7, wreck: 30, lead: 1 }),
      roar(['empower', 8, 0.3], { dmg: 5, radius: 20, status: ['stun', 1, 1], knock: 14, type: 'kinetic', air: true }), melee('spin', 5, 12, { arc: 3.2, knock: 18, windup: 0.7 }),
      lob('rock', 80, 12, { act: 'bite', air: true, radius: 4, wreck: 15, speed: 38 })],
  },
];

export const DEFS = new Map(ROSTER.map((d) => [d.kind, d]));

export interface Affix { id: string; name: string; look: SkinLook; hp?: number; speed?: number; extra?: Attack; resist?: Partial<Record<DamageType, number>>; regen?: number; thorns?: number; shield?: number }
export const AFFIXES: Affix[] = [
  { id: 'hulking', name: 'Hulking', look: { gain: 0.85 }, hp: 1.5, extra: slam(7, 12, { id: 'quake', act: 'stomp', wreck: 12 }) },
  { id: 'frenzied', name: 'Frenzied', look: { bruise: 0xd06060, bruiseAmt: 1 }, speed: 1.35, extra: leap(6, 35, 10, { id: 'pounce', air: true, lead: 1, cd: 5 }) },
  { id: 'venomous', name: 'Venomous', look: { hue: 0.9, wet: 0.7 }, extra: volley('acid', 55, 4, 4, { id: 'venom', cd: 8, type: 'radiation', status: ['slow', 2, 0.4] }) },
  { id: 'warded', name: 'Warded', look: { rim: 0x8090ff, rimAmt: 0.3 }, shield: 0.4, resist: { energy: 0.6, force: 0.7 } },
  { id: 'searing', name: 'Searing', look: { glow: 0xff5a18, glowMode: 1, glowAmt: 2 }, resist: { fire: 0.4 }, extra: nova('ember', 9, 12, 'fire', { id: 'flare', status: ['burn', 3, 3] }) },
  { id: 'regenerating', name: 'Regenerating', look: { wet: 0.8, bruise: 0xc07080, bruiseAmt: 1 }, regen: 0.02, thorns: 2 },
  { id: 'snaring', name: 'Snaring', look: { sat: 0.6, coat: 0.5, coatCol: 0xb0b0a0 }, extra: grapple('web', 50, 6, { id: 'snare', status: ['root', 1.5, 1] }) },
];
