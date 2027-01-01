import * as THREE from 'three';
import type { Boss, BossDef } from './boss';
import { ambush, breath, cataclysm, charge, cleave, erupt, flak, leap, nova, quake, slam, strafe, summon, sweep, tether, volley } from './attacks';

const r = (a: number, b: number) => a + Math.random() * (b - a);
const jit = (s: number) => new THREE.Vector3(r(-s, s), r(-s, s), r(-s, s));
const every = (b: Boss, key: string, dt: number, rate: number) => { b.state2[key] = (b.state2[key] ?? 0) + dt * rate * b.fx.k; let n = 0; while (b.state2[key] > 1) { b.state2[key]--; n++; } return n; };

// Damage values are level-1 units against a 100-health player; hp is in the same units (a basic monster has 40).
export const ROSTER: BossDef[] = [
  {
    kind: 'boss.10', name: 'Mangy', title: 'the Embarcadero Mauler', level: 10, tier: 1, model: 'b10', mutation: 'Canid hyper-muscularity',
    habitat: 'Rincon Park and the Embarcadero promenade',
    description: 'An urban coyote whose muscle and bone grew out of control, leaving a patchy, scarred hide over a four-metre predator. Mangy runs down anything that flees, drags low fliers out of the air and calls in its pack. Fire and cold hurt it; blunt force barely slows it.',
    hp: 3200, might: 0.95, radius: 1.8, speed: 11, turn: 5, mass: 1800, xp: 1500, el: 'blood', color: 0xff4020, wreck: 14,
    resist: { physical: 0.75, kinetic: 0.8, fire: 1.5, cold: 1.3, shadow: 0.8 }, tags: ['beast', 'fast'], kin: /mammal|beast|hound|wolf|coyote|dog|canine/i,
    phases: [
      { at: 1, name: 'Prowling', text: '' },
      { at: 0.5, name: 'Feeding Frenzy', text: 'Mangy flies into a feeding frenzy!', speed: 1.3, adds: 3, resist: { physical: 0.9 } },
    ],
    attacks: [
      cleave({ id: 'rake', name: 'Claw Swipe', dmg: 9, reach: 4, hits: 2, wind: 0.55, status: ['bleed', 3, 1.5], el: 'dust' }),
      cleave({ id: 'maul', name: 'Maul', dmg: 14, reach: 4.5, arc: 0.5, act: 'bite', wind: 0.7, cd: 6, el: 'dust' }),
      leap({ id: 'pounce', name: 'Pounce', dmg: 14, r: 5, range: 60, wind: 0.6, el: 'dust' }),
      leap({ id: 'skyhunt', name: 'Leaping Snatch', dmg: 12, r: 5, range: 80, air: true, wind: 0.7, cd: 8, el: 'dust' }),
      charge({ id: 'rush', name: 'Headlong Rush', dmg: 12, len: 45, speed: 40, wind: 0.7, el: 'dust' }),
      volley({ id: 'hurl', name: 'Flung Pavement', dmg: 10, n: 2, kind: 'rock', r: 3.5, size: 0.7, arc: 0.15, speed: 45, el: 'dust', cd: 7 }),
      nova({ id: 'howl', name: 'Deafening Howl', dmg: 8, r: 14, type: 'kinetic', el: 'shock', status: ['slow', 3, 0.4], cd: 14 }),
      charge({ id: 'frenzy', name: 'Running Rampage', dmg: 11, len: 40, speed: 48, n: 3, wind: 0.7, phase: 1, cd: 14, el: 'dust' }),
      summon({ id: 'pack', name: 'Call the Pack', budget: 2, cd: 35 }),
    ],
    ambient: (b, dt) => { if (b.phase > 0 && every(b, 'breath', dt, 1.5)) b.fx.puff(b.sock('mouth'), b.fwd().multiplyScalar(2), 0.5, 1, 0xc8c8c8, 0.25); },
  },
  {
    kind: 'boss.20', name: 'The Gemini', title: 'Two Souls, One Flesh', level: 20, tier: 2, model: 'b20', mutation: 'Parasitic fusion',
    habitat: 'Yerba Buena Gardens, SoMa',
    description: 'Two strangers fused mid-argument into a single towering body that still fights itself. The dominant twin smashes with chained fists while the parasite on its back spits bile. Its soft tissue gives way to blows and flame, but it soaks up radiation and force.',
    hp: 7200, might: 0.7, radius: 3, speed: 9, turn: 3, mass: 30000, xp: 4000, el: 'acid', color: 0xffb020, wreck: 28,
    resist: { physical: 1.25, fire: 1.4, radiation: 0.6, force: 0.75, electric: 1.2, shadow: 0.8 }, tags: ['brute', 'parasite'], kin: /parasit|host|flesh|leech|husk/i,
    phases: [
      { at: 1, name: 'The Elder Twin', text: '' },
      { at: 0.6, name: 'The Parasite Wakes', text: 'The second head takes control!', speed: 1.15, adds: 4 },
      { at: 0.25, name: 'Schism', text: 'Both twins scream as one. The Gemini tears free of its chains!', speed: 1.35, resist: { physical: 1, cold: 1.4 } },
    ],
    attacks: [
      cleave({ id: 'haymaker', name: 'Chained Haymaker', dmg: 13, reach: 7, hits: 2, wind: 0.8, el: 'dust' }),
      slam({ id: 'crush', name: 'Double Hammer', dmg: 18, r: 7, wave: 26, wind: 1.1, el: 'dust' }),
      volley({ id: 'car', name: 'Concrete Toss', dmg: 14, n: 1, kind: 'car', r: 6, size: 2, arc: 0.2, speed: 50, el: 'dust', cd: 7 }),
      tether({ id: 'chain', name: 'Chain Snare', dmg: 8, range: 70, el: 'shock', type: 'physical' }),
      flak({ id: 'bileflak', name: 'Bile Barrage', dmg: 8, r: 7, n: 4, kind: 'glob', type: 'radiation' }),
      leap({ id: 'bellyflop', name: 'Crushing Leap', dmg: 16, r: 9, range: 80, wave: 24, el: 'dust', min: 20 }),
      breath({ id: 'bile', name: 'Bile Torrent', dmg: 12, len: 40, dur: 2.2, sweep: 0.45, type: 'radiation', status: ['vulnerable', 4, 0.2], phase: 1, pool: true }),
      volley({ id: 'spit', name: 'Caustic Rain', dmg: 9, n: 6, kind: 'glob', r: 5, arc: 0.3, speed: 40, spread: 14, pool: 5, type: 'radiation', phase: 1, cd: 10 }),
      quake({ id: 'tantrum', name: 'Twin Tantrum', dmg: 14, r: 45, n: 3, phase: 2, el: 'dust' }),
      summon({ id: 'brood', name: 'Shed Flesh', budget: 4, phase: 1 }),
    ],
  },
  {
    kind: 'boss.30', name: 'The Broodmother', title: 'Queen of the Muni Tunnels', level: 30, tier: 3, model: 'b30', mutation: 'Arachnid gigantism',
    habitat: 'Civic Center Plaza',
    description: 'A cellar spider swollen to the width of a city street, nesting in the Muni tunnels. She webs fliers out of the air, tunnels beneath distant prey and floods the plaza with hatchlings. Her chitin turns aside blows; fire and crushing force crack it.',
    hp: 11500, might: 0.85, radius: 6, speed: 14, turn: 3.5, mass: 60000, xp: 8000, el: 'web', color: 0xffc040, wreck: 35,
    resist: { physical: 0.7, fire: 1.6, force: 1.3, kinetic: 1.2, shadow: 0.65, cold: 0.8 }, tags: ['arachnid', 'insect', 'ranged'], kin: /arach|spider|insect|scorpion|beetle/i,
    phases: [
      { at: 1, name: 'Hunting Web', text: '' },
      { at: 0.65, name: 'The Brood Stirs', text: 'Hatchlings pour from the tunnels! Kill them while the Broodmother hides behind her guard.', adds: 6, shield: true },
      { at: 0.3, name: 'Last Molt', text: 'The Broodmother splits her own shell in a final molt!', speed: 1.35, adds: 4, weather: { overcast: 0.5 } },
    ],
    attacks: [
      cleave({ id: 'skewer', name: 'Skewer', dmg: 12, reach: 10, arc: 0.6, hits: 2, wind: 0.7, el: 'dust' }),
      cleave({ id: 'fangs', name: 'Venom Fangs', dmg: 15, reach: 8, arc: 0.4, act: 'bite', status: ['poison', 5, 2], cd: 6, el: 'acid' }),
      tether({ id: 'webline', name: 'Web Line', dmg: 6, range: 110, type: 'physical', status: ['root', 1.2, 1], role: 'antiAir', cd: 7 }),
      volley({ id: 'webs', name: 'Web Spray', dmg: 7, n: 5, kind: 'glob', r: 6, arc: 0.2, speed: 55, spread: 10, status: ['slow', 3, 0.5], pool: 5 }),
      flak({ id: 'spines', name: 'Urticating Spines', dmg: 8, r: 7, n: 6, kind: 'spike', el: 'dust' }),
      ambush({ id: 'burrow', name: 'Tunnel Ambush', dmg: 20, r: 11, el: 'dust' }),
      leap({ id: 'drop', name: 'Jumping Strike', dmg: 16, r: 11, range: 100, el: 'dust' }),
      erupt({ id: 'legs', name: 'Bristle Barrage', dmg: 14, n: 7, r: 5, pattern: 'line', gapT: 0.12, delay: 0.8, pillar: 'spike', el: 'dust', range: 60 }),
      summon({ id: 'hatch', name: 'Hatch Brood', budget: 5, text: 'Egg sacs burst open!' }),
      volley({ id: 'venom', name: 'Venom Spray', dmg: 8, n: 5, kind: 'glob', r: 5, speed: 60, gapT: 0.25, spread: 3, type: 'radiation', el: 'acid', status: ['poison', 4, 2], phase: 1, cd: 10 }),
      erupt({ id: 'collapse', name: 'Tunnel Collapse', dmg: 10, n: 10, r: 8, pattern: 'chase', gapT: 0.35, delay: 1, pillar: 'rock', el: 'dust', phase: 2, role: 'ultimate', cd: 25 }),
    ],
  },
  {
    kind: 'boss.40', name: 'Old Ironside', title: 'the Giant of the Farallones', level: 40, tier: 4, model: 'b40', mutation: 'Cephalopod gigantism',
    habitat: 'Aquatic Park',
    description: 'A giant Pacific octopus grown thirty metres tall, its mantle crusted with barnacles and old harpoons. It hauls itself ashore, crushes piers under its arms, reels in prey and blinds fliers with ink. Its waterlogged body conducts electricity and resists fire.',
    hp: 15500, might: 0.8, radius: 10, speed: 9, turn: 1.8, mass: 900000, xp: 14000, el: 'water', color: 0x40c8ff, wreck: 55, trample: true,
    resist: { fire: 0.6, electric: 1.5, cold: 1.3, physical: 0.8, force: 0.8, energy: 1.1 }, tags: ['aquatic', 'marine'], kin: /abyss|crust|crab|marine|aqua|squid|octo|isopod/i,
    phases: [
      { at: 1, name: 'High Tide', text: '' },
      { at: 0.65, name: 'Ink Cloud', text: 'Old Ironside floods the air with ink and spray!', adds: 5, weather: { overcast: 0.5, storm: 0.3 } },
      { at: 0.3, name: 'Feeding Frenzy', text: 'Old Ironside thrashes in a feeding frenzy!', speed: 1.3, adds: 5, resist: { cold: 0.8, radiation: 1.4 } },
    ],
    attacks: [
      cleave({ id: 'lash', name: 'Tentacle Lash', dmg: 13, reach: 22, arc: 0.9, hits: 2, wind: 0.9 }),
      slam({ id: 'hammer', name: 'Arm Hammer', dmg: 20, r: 12, at: 'target', max: 40, wave: 45, wind: 1.2 }),
      sweep({ id: 'whirl', name: 'Sweeping Arms', dmg: 15, r: 18 }),
      tether({ id: 'grasp', name: 'Sucker Grab', dmg: 10, range: 160, type: 'physical', hold: 1.5 }),
      flak({ id: 'inkflak', name: 'Ink Burst', dmg: 9, r: 10, n: 5, kind: 'glob', el: 'ink', type: 'physical', status: ['blind', 2.5, 1] }),
      breath({ id: 'jet', name: 'Pressure Jet', dmg: 10, len: 130, dur: 2.5, sweep: 0.1, width: 7, type: 'kinetic', knock: 14 }),
      erupt({ id: 'arms', name: 'Arms Through the Street', dmg: 13, n: 6, r: 9, pattern: 'chase', gapT: 0.4, delay: 1.1, range: 200 }),
      volley({ id: 'inkrain', name: 'Ink Spray', dmg: 10, n: 8, kind: 'glob', r: 8, arc: 0.35, speed: 60, spread: 25, pool: 6, el: 'ink', type: 'physical', status: ['slow', 2, 0.3], phase: 1, range: 220 }),
      quake({ id: 'thrash', name: 'Thrashing Arms', dmg: 16, r: 90, n: 3, phase: 1, type: 'physical' }),
      summon({ id: 'spawn', name: 'Disturbed Nest', budget: 5, phase: 1 }),
      cataclysm({ id: 'tsunami', name: 'Body Slam', dmg: 35, r: 110, type: 'physical', phase: 2 }),
    ],
    ambient: (b, dt) => { for (let i = every(b, 'mist', dt, 6); i--;) b.fx.puff(b.position.clone().add(jit(14).setY(2)), new THREE.Vector3(r(-2, 2), 1, r(-2, 2)), 8, 4, 0xa8b4b8, 0.25, { floor: b.position.y }); },
  },
  {
    kind: 'boss.50', name: 'Chimera 9', title: 'callsign Ashwing', level: 50, tier: 5, model: 'b50', mutation: 'Engineered reptile-bat chimera',
    habitat: 'Twin Peaks summit',
    description: 'A monitor lizard and fruit bat hybrid that escaped the Halcyon chimera program, still wearing its tracking collar. Bacteria in a second stomach ferment methane, which it sprays and ignites with a spark organ like a bombardier beetle. It roosts on Twin Peaks and hunts fliers. Cold stiffens it and fire does little. Wreck a wing joint to ground it.',
    hp: 16500, might: 0.75, radius: 11, speed: 16, turn: 2, mass: 2500000, xp: 22000, el: 'fire', color: 0xff6a18, wreck: 70, trample: true, flies: true,
    resist: { fire: 0.55, cold: 1.5, physical: 0.75, energy: 1.25, electric: 1.1, kinetic: 0.9 }, tags: ['chimera', 'reptile'], kin: /reptil|lizard|raptor|avian|ptero/i,
    phases: [
      { at: 1, name: 'Territorial Display', text: '' },
      { at: 0.7, name: 'Airborne Hunt', text: 'Chimera 9 takes to the air!', adds: 5, weather: { overcast: 0.4 } },
      { at: 0.35, name: 'Ruptured Gas Sac', text: 'Chimera 9\'s gas sac is rupturing!', speed: 1.3, adds: 6, shield: true },
    ],
    attacks: [
      cleave({ id: 'bite', name: 'Crushing Bite', dmg: 16, reach: 22, arc: 0.45, act: 'bite', wind: 0.8, el: 'dust' }),
      sweep({ id: 'tail', name: 'Tail Whip', dmg: 15, r: 24 }),
      nova({ id: 'gust', name: 'Downdraft', dmg: 10, r: 35, knock: 55, el: 'dust', type: 'kinetic' }),
      breath({ id: 'breath', name: 'Methane Jet', dmg: 14, len: 120, dur: 3, sweep: 0.6, width: 10, type: 'fire', status: ['burn', 3, 2], pool: true }),
      volley({ id: 'fireball', name: 'Burning Bile', dmg: 13, n: 4, kind: 'fire', r: 10, size: 3, speed: 90, arc: 0.12, type: 'fire', gapT: 0.3, range: 300, status: ['burn', 3, 3] }),
      flak({ id: 'flak', name: 'Flak Spittle', dmg: 8, r: 12, n: 6, type: 'fire', range: 350 }),
      charge({ id: 'trample', name: 'Bull Rush', dmg: 18, len: 140, speed: 60, min: 30, el: 'dust' }),
      strafe({ id: 'strafe', name: 'Strafing Run', dmg: 28, len: 260, width: 26, alt: 55, type: 'fire', status: ['burn', 5, 3], phase: 1 }),
      erupt({ id: 'gasmain', name: 'Ruptured Gas Mains', dmg: 15, n: 8, r: 11, pattern: 'chase', gapT: 0.35, delay: 1.2, type: 'fire', phase: 1, range: 200 }),
      leap({ id: 'dive', name: 'Diving Stoop', dmg: 20, r: 18, range: 250, min: 40, wind: 1, el: 'dust', phase: 1, cd: 12 }),
      volley({ id: 'napalm', name: 'Bile Carpet', dmg: 9, n: 8, kind: 'fire', r: 8, size: 2, arc: 0.3, spread: 30, pool: 5, speed: 70, gapT: 0.15, type: 'fire', phase: 1, range: 300, cd: 12 }),
      cataclysm({ id: 'inferno', name: 'Gas Sac Detonation', dmg: 50, r: 150, type: 'fire', phase: 2 }),
    ],
    ambient: (b, dt) => {
      for (let i = every(b, 'emb', dt, 5 + b.phase * 8); i--;) b.fx.sparks(b.sock('mouth'), 1, 8, 0xff8030, 0.25);
      if (every(b, 'smk', dt, 2)) b.fx.puff(b.sock('mouth'), new THREE.Vector3(0, 5, 0), 4, 3, 0x2a2624, 0.35);
    },
  },
  {
    kind: 'boss.60', name: 'Progenitor', title: 'Specimen Zero, Source of the Outbreak', level: 60, tier: 6, model: 'b60', mutation: 'Primordial mutagen (origin)',
    habitat: 'Crissy Field',
    description: 'The primordial organism the R/V Meridian dredged from the Pacific floor. Every mutation in the city descends from its blood, which fueled the Lantern reactor that ruptured. Freed and grown to the height of a skyscraper, Progenitor vents the same gamma fire that started it all. It absorbs radiation; cold and focused force disrupt its unstable cells.',
    hp: 23000, might: 0.9, radius: 18, speed: 18, turn: 1.5, mass: 40000000, xp: 50000, el: 'gamma', color: 0x70ff40, wreck: 90, trample: true,
    resist: { radiation: 0.5, cold: 1.4, force: 1.35, shadow: 1.25, physical: 0.7, fire: 0.8, energy: 0.8 }, tags: ['kaiju', 'reptile', 'origin'],
    phases: [
      { at: 1, name: 'Awakening', text: '' },
      { at: 0.75, name: 'Containment Failure', text: 'Progenitor\'s containment scars split open!', adds: 6, weather: { overcast: 0.4, storm: 0.2 } },
      { at: 0.5, name: 'Brood Sovereign', text: 'Progenitor summons its children. Destroy them to pierce its hide!', adds: 8, shield: true, speed: 1.15 },
      { at: 0.25, name: 'Meltdown', text: 'MELTDOWN. Progenitor is going critical!', speed: 1.35, resist: { energy: 1.3, cold: 1.6 }, weather: { storm: 0.6, overcast: 0.7, tint: 0xb0e0a0 } },
    ],
    attacks: [
      cleave({ id: 'jaws', name: 'Worldsplitter Jaws', dmg: 20, reach: 65, arc: 0.4, act: 'bite', wind: 1.0, el: 'dust' }),
      slam({ id: 'stomp', name: 'Titan Stomp', dmg: 20, r: 22, wave: 110, act: 'stomp', wind: 1.2, el: 'dust' }),
      sweep({ id: 'tail', name: 'Skyline Sweep', dmg: 18, r: 60, wind: 1.1 }),
      breath({ id: 'ray', name: 'Genesis Ray', dmg: 22, len: 320, dur: 3.5, sweep: 0.5, width: 12, beam: true, type: 'radiation', status: ['irradiated', 4, 3], wind: 1.8, wreck: 1.1, min: 70 }),
      breath({ id: 'lance', name: 'Sky Lance', dmg: 18, len: 400, dur: 2.5, sweep: 0, width: 10, beam: true, type: 'radiation', role: 'antiAir', cd: 8, wind: 1.2 }),
      flak({ id: 'flak', name: 'Isotope Flak', dmg: 10, r: 14, n: 7, kind: 'orb', type: 'radiation', range: 450 }),
      charge({ id: 'rampage', name: 'Continental Rampage', dmg: 22, len: 260, speed: 70, min: 50, wind: 1.3, el: 'dust', cd: 14 }),
      nova({ id: 'pulse', name: 'Reactor Pulse', dmg: 14, r: 60, type: 'radiation', status: ['weaken', 5, 0.25] }),
      erupt({ id: 'fissure', name: 'Fault Line', dmg: 18, n: 9, r: 14, pattern: 'line', gapT: 0.12, delay: 1, pillar: 'rock', el: 'dust', range: 220 }),
      erupt({ id: 'fallout', name: 'Fallout', dmg: 16, n: 12, r: 14, pattern: 'scatter', sky: true, gapT: 0.2, delay: 1.5, type: 'radiation', pool: 5, phase: 1, range: 350, act: 'roar' }),
      volley({ id: 'spores', name: 'Seeker Spores', dmg: 8, n: 6, kind: 'orb', r: 9, size: 2.5, home: 2, speed: 60, gapT: 0.2, type: 'radiation', from: 'top', phase: 1, range: 400, cd: 12 }),
      tether({ id: 'gravity', name: 'Tendril Snare', dmg: 10, range: 300, type: 'physical', phase: 1, hold: 1.6 }),
      quake({ id: 'quake', name: 'Extinction Quake', dmg: 18, r: 180, n: 4, phase: 2, el: 'dust' }),
      summon({ id: 'children', name: 'Children of Zero', budget: 6, phase: 1 }),
      cataclysm({ id: 'zero', name: 'Ground Zero', dmg: 60, r: 220, charge: 6, type: 'radiation', phase: 3, cd: 35 }),
    ],
    ambient: (b, dt) => {
      for (let i = every(b, 'mote', dt, 4 + b.phase * 6); i--;) b.fx.glowPuff(b.sock('top').add(jit(12)), new THREE.Vector3(0, 8, 0), 3, 1.5, 0x70ff40, { glow: 0.7, size1: 0.5 });
      if (b.phase >= 2 && every(b, 'arc', dt, 3)) { const a = b.sock('top'); b.fx.arc(a, a.clone().add(jit(30)), 0x90ff70, 0.12, 0.6, 0.12); }
    },
  },
];
