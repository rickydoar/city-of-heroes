// Which recorded layers sit on top of each synthesized sound. `synth` is how much of the synthesis remains.
import { DEFS } from '../def';
import { Layer, Recipe } from '../samples';
import { perc, rise, swell, adsr } from '../dsp';

const R: Record<string, Recipe> = {};
const rec = (name: string, synth: number, layers: Layer[], dur?: number) => { R[name] = { synth, layers, dur }; };
const l = (g: string, v = 1, o: Omit<Layer, 'g' | 'v'> = {}): Layer => ({ g, v, ...o });
const dec = (k = 3) => perc(0.01, k);

// ---------- melee & movement ----------
rec('melee.punch', 0.35, [l('punch', 1), l('punchHeavy', 0.5)]);
rec('melee.punch.heavy', 0.45, [l('punch', 1, { r: 0.85 }), l('punchHeavy', 0.9, { r: 0.85 }), l('crunch', 0.35)]);
rec('melee.kick', 0.35, [l('swish', 0.3), l('punch', 0.9, { t: 0.05, r: 0.8 }), l('thud', 0.8, { t: 0.05 })]);
rec('melee.kick.heavy', 0.45, [l('swish', 0.3, { r: 0.8 }), l('punchHeavy', 1, { t: 0.07, r: 0.8 }), l('punch', 0.8, { t: 0.07, r: 0.75 }), l('crunch', 0.4, { t: 0.07 })]);
rec('melee.finisher', 0.5, [l('punchHeavy', 1, { r: 0.75 }), l('punch', 0.9, { r: 0.8 }), l('crunch', 0.6), l('boomSmall', 0.5, { r: 1.1 })]);
rec('melee.swing', 0.6, [l('swish', 0.8, { r: 0.8 })]);
rec('melee.swing.heavy', 0.7, [l('swish', 0.7, { r: 0.6 }), l('cloth', 0.3)]);
rec('melee.block', 0.4, [l('punch', 0.8, { r: 1.2 }), l('woodHit', 0.5)]);
rec('melee.grab', 0.3, [l('cloth', 1), l('thud', 0.4, { r: 1.3 })]);
rec('melee.throw', 0.6, [l('swishBig', 0.9, { r: 1.2 }), l('cloth', 0.3)]);
rec('melee.throw.heavy', 0.7, [l('swishBig', 0.9, { r: 0.75 })]);
rec('whoosh.small', 0.6, [l('swish', 0.8)]);
rec('whoosh.medium', 0.6, [l('swishBig', 0.9)]);
rec('whoosh.large', 0.8, [l('swishBig', 0.8, { r: 0.6 })]);
rec('move.jump', 0.4, [l('cloth', 1)]);
rec('move.dodge', 0.5, [l('cloth', 0.9), l('swishBig', 0.6, { r: 1.3 })]);
rec('move.land', 0.4, [l('stepStone', 1, { r: 0.85 }), l('thud', 0.6), l('cloth', 0.3)]);
rec('move.land.heavy', 0.6, [l('thud', 1), l('rockHit', 0.7, { r: 0.8 }), l('rubble', 0.4, { t: 0.05 })]);
rec('move.land.hero', 0.6, [l('boom', 1), l('rockBreak', 0.6, { r: 0.8 }), l('debris', 0.6, { t: 0.1 })]);
rec('step.concrete', 0.15, [l('stepStone', 1)], 0.3);
rec('step.grass', 0.4, [l('stepGrass', 1), l('stepDirt', 0.4, { hp: 1500 })]);
rec('step.dirt', 0.2, [l('stepDirt', 1)], 0.3);
rec('step.wood', 0.25, [l('stepWood', 1)]);
rec('step.metal', 0.3, [l('stepMetal', 0.8), l('stepStone', 0.5)]);
rec('step.water', 0.2, [l('stepWater', 1)]);
rec('step.giant', 0.7, [l('thud', 1, { r: 0.5 }), l('boomSmall', 0.6, { r: 0.6, lp: 900 }), l('rubble', 0.3, { t: 0.05, r: 0.7 })]);
rec('player.hurt', 0.4, [l('punch', 0.9, { r: 0.85 }), l('grunt', 0.6, { t: 0.03 })]);

// ---------- impacts ----------
rec('impact.light', 0.35, [l('punch', 0.8, { r: 1.15 }), l('rockHit', 0.4, { r: 1.2 })]);
rec('impact.medium', 0.45, [l('punchHeavy', 0.8), l('rockHit', 0.8), l('crunch', 0.3)]);
rec('impact.heavy', 0.55, [l('punchHeavy', 0.8, { r: 0.75 }), l('boomSmall', 0.8), l('rockBreak', 0.5, { r: 0.8 }), l('rubble', 0.4, { t: 0.08 })]);
rec('impact.huge', 0.6, [l('boomBig', 1), l('crash', 0.5, { r: 0.8 }), l('debris', 0.5, { t: 0.2 })]);
rec('impact.shockwave', 0.8, [l('boom', 0.6, { r: 0.8, lp: 1500 })]);
rec('impact.concrete', 0.35, [l('rockHit', 1), l('rockBreak', 0.5), l('rubble', 0.35, { t: 0.05 })]);
rec('impact.metal', 0.3, [l('metalHit', 1), l('carCrash', 0.4, { len: 0.6, i: 2 })]);
rec('impact.wood', 0.25, [l('woodHit', 1)]);
rec('impact.glass', 0.3, [l('glassHit', 1)]);
rec('impact.dirt', 0.4, [l('thud', 1), l('stepDirt', 0.7, { r: 0.7 })]);
rec('impact.flesh', 0.35, [l('punch', 1, { r: 0.9 })]);
rec('impact.water', 0.25, [l('splash', 1)]);

// ---------- explosions & destruction ----------
rec('explosion.small', 0.5, [l('boomSmall', 1)], 1.5);
rec('explosion.medium', 0.5, [l('boom', 1), l('boomSmall', 0.5, { hp: 800 })], 2.8);
rec('explosion.large', 0.55, [l('boomBig', 1), l('boom', 0.6, { r: 0.85 }), l('debris', 0.3, { t: 0.4 })], 4.2);
rec('explosion.huge', 0.6, [l('boomHuge', 1), l('boomBig', 0.8, { r: 0.8 }), l('avalanche', 0.35, { t: 0.6, e: dec(2.5) })], 6.5);
rec('explosion.distant', 0.5, [l('boomFar', 1)]);
rec('explosion.debris', 0.45, [l('boomMetal', 1), l('boom', 0.6), l('rubble', 0.4, { t: 0.4, n: 4, spread: 1.5 })], 3.4);
rec('destruction.collapse', 0.5, [l('collapse', 1, { i: 1 }), l('collapse', 0.7, { i: 2, t: 0.3, e: adsr(0.1, 0.5) }), l('collapse', 0.7, { i: 0 }), l('avalanche', 0.6, { i: 1, t: 0.5 }), l('creak', 0.3), l('boomBig', 0.5, { r: 0.7, lp: 1200 })], 6.5);
rec('destruction.collapse.small', 0.45, [l('collapse', 1, { i: 0 }), l('crash', 0.6), l('debris', 0.5, { t: 0.3 })]);
rec('destruction.crumble', 0.4, [l('crash', 0.9), l('rockBreak', 0.7, { r: 0.8 }), l('debris', 0.6, { t: 0.1 })], 2);
rec('destruction.debris', 0.3, [l('debris', 0.8, { i: 2 }), l('rubble', 0.7, { n: 3, spread: 0.8 })]);
rec('destruction.debris.light', 0.25, [l('rubble', 1)]);
rec('destruction.crack', 0.3, [l('rockBreak', 1), l('crunch', 0.5)]);
rec('destruction.glass', 0.25, [l('glassBreak', 1), l('glassBreak', 0.5, { t: 0.12, i: 5 }), l('glassHit', 0.4, { t: 0.4, n: 3, spread: 0.6 })]);
rec('destruction.glass.large', 0.25, [l('glassBig', 1), l('glassBreak', 0.6, { n: 5, spread: 1.6 })]);
rec('destruction.metal', 0.3, [l('carCrash', 1), l('metalCrash', 0.6)], 1.8);
rec('destruction.wood', 0.25, [l('woodBreak', 1), l('woodHit', 0.7), l('woodBreak', 0.5, { t: 0.15, i: 3 })]);
rec('destruction.tree', 0.4, [l('woodBreak', 1, { r: 0.7, n: 3, spread: 0.4 }), l('woodCrash', 0.9, { t: 1.1, r: 0.9 })], 3);
rec('destruction.vehicle', 0.5, [l('boom', 1), l('carCrash', 0.7, { i: 0 }), l('glassBreak', 0.3, { t: 0.1 }), l('metalCrash', 0.3, { t: 0.6 })]);
rec('destruction.prop', 0.3, [l('metalCrash', 0.8, { i: 2 }), l('metalHit', 0.7), l('crunch', 0.4)]);
rec('destruction.ground', 0.55, [l('boom', 0.8, { r: 0.8 }), l('rockBreak', 0.7, { r: 0.7 }), l('debris', 0.6, { t: 0.15 })]);

// ---------- weather & world ----------
rec('weather.thunder', 0.55, [l('thunder', 1.2), l('boomSmall', 0.4, { hp: 600 })], 5.2);
rec('weather.thunder.distant', 0.4, [l('thunderFar', 1, { fi: 0.3 })]);
rec('world.splash', 0.3, [l('splashBig', 1), l('splash', 0.5, { r: 0.8 })]);
rec('world.steam', 0.3, [l('steam', 1)]);
rec('world.sparks', 0.4, [l('arc', 1, { e: dec(3) })]);
rec('world.door', 0.3, [l('woodHit', 1, { r: 0.8 })]);

// ---------- powers ----------
type Fam = { cast?: [number, Layer[]]; impact?: [number, Layer[]]; tex: (t: number, d: number, e: Layer['e'], g: number) => Layer[]; hit: (t: number, g: number) => Layer[]; synth?: number };
const F: Record<string, Fam> = {
  strength: {
    cast: [0.6, [l('swishBig', 0.9, { r: 0.8 }), l('cloth', 0.3)]],
    impact: [0.5, [l('punchHeavy', 1, { r: 0.75 }), l('punch', 0.7, { r: 0.8 }), l('crunch', 0.5), l('rubble', 0.3, { t: 0.06 })]],
    tex: (t, d, e, g) => [l('rumble', g * 0.6, { t, len: d, e, fill: true, i: 0 })],
    hit: (t, g) => [l('boomBig', g, { t }), l('crash', g * 0.5, { t, r: 0.8 }), l('debris', g * 0.5, { t: t + 0.15 })],
  },
  flight: {
    cast: [0.7, [l('swishBig', 0.8, { r: 0.85 })]],
    impact: [0.6, [l('punchHeavy', 0.8), l('boomSmall', 0.5)]],
    tex: (t, d, e, g) => [l('wind', g * 0.8, { t, len: d, e, fill: true, r: 1.3 })],
    hit: (t, g) => [l('boom', g, { t }), l('swishBig', g * 0.6, { t, r: 0.6 })], synth: 0.8,
  },
  speed: {
    cast: [0.7, [l('swish', 0.7, { r: 1.1 }), l('swishBig', 0.5, { r: 1.5 })]],
    impact: [0.55, [l('punch', 1, { r: 1.1 })]],
    tex: (t, d, e, g) => [l('wind', g * 0.6, { t, len: d, e, fill: true, r: 1.8 })],
    hit: (t, g) => [l('boom', g * 0.8, { t }), l('swish', g * 0.5, { t, n: 6, spread: 0.7 })], synth: 0.85,
  },
  earth: {
    cast: [0.5, [l('debris', 0.9, { r: 0.8, e: swell(0.4, 1) }), l('rubble', 0.5, { r: 0.7 })]],
    impact: [0.45, [l('rockHit', 1, { r: 0.75 }), l('rockBreak', 0.8, { r: 0.75 }), l('rubble', 0.6, { t: 0.08, r: 0.8 })]],
    tex: (t, d, e, g) => [l('rumble', g * 0.8, { t, len: d, e, fill: true, i: 1 }), l('avalanche', g * 0.7, { t, len: d, e, fill: true, i: 1 })],
    hit: (t, g) => [l('boomBig', g, { t, r: 0.85 }), l('collapse', g * 0.6, { t, i: 0 }), l('debris', g * 0.6, { t: t + 0.1 })],
  },
  fire: {
    cast: [0.5, [l('fireWhoosh', 1, { len: 0.9 })]],
    impact: [0.5, [l('fireWhoosh', 0.9, { i: 0 }), l('boomSmall', 0.6), l('fireCrackle', 0.4, { fill: true, len: 1, e: dec(3) })]],
    tex: (t, d, e, g) => [l('fireRoar', g, { t, len: d, e, fill: true, i: 0 }), l('fireCrackle', g * 0.6, { t, len: d, e, fill: true, i: 0 })],
    hit: (t, g) => [l('boomFire', g, { t }), l('boom', g * 0.7, { t }), l('fireRoar', g * 0.6, { t, len: 3, fill: true, e: dec(3), i: 1 })],
  },
  ice: {
    cast: [0.6, [l('iceSpell', 0.9), l('iceBreak', 0.4, { t: 0.05 })]],
    impact: [0.5, [l('iceBreak', 1), l('glassHit', 0.4)]],
    tex: (t, d, e, g) => [l('wind', g * 0.5, { t, len: d, e, fill: true, r: 1.6, hp: 800 })],
    hit: (t, g) => [l('iceBig', g, { t }), l('glassBig', g * 0.6, { t, r: 0.85 }), l('iceBreak', g * 0.5, { t: t + 0.1, n: 5, spread: 1.2 })], synth: 0.75,
  },
  lightning: {
    cast: [0.6, [l('arc', 1, { e: dec(3) })]],
    impact: [0.6, [l('arc', 0.9, { e: dec(3) }), l('arcBig', 0.5, { i: 2, e: dec(3) })]],
    tex: (t, d, e, g) => [l('arcLoop', g * 0.7, { t, len: d, e, fill: true }), l('arcBig', g * 0.6, { t, len: d, e, fill: true, i: 2 })],
    hit: (t, g) => [l('thunder', g * 1.1, { t }), l('arcBig', g * 0.6, { t, i: 2 })], synth: 0.7,
  },
  shadow: {
    cast: [0.7, [l('dark', 0.7, { i: 1 })]],
    impact: [0.7, [l('dark', 0.6, { i: 1, r: 0.8 }), l('thud', 0.6)]],
    tex: (t, d, e, g) => [l('whisper', g * 0.7, { t, len: d, e, fill: true })],
    hit: (t, g) => [l('dark', g * 0.8, { t, i: 0, r: 0.8 }), l('kaijuGrowl', g * 0.5, { t, r: 0.8 })], synth: 0.8,
  },
  gravity: {
    impact: [0.8, [l('boomSmall', 0.6, { r: 0.6, lp: 1500 })]],
    tex: (t, d, e, g) => [l('rumble', g * 0.5, { t, len: d, e, fill: true, i: 0 })],
    hit: (t, g) => [l('boomHuge', g * 0.8, { t, r: 0.8, lp: 2000 })], synth: 0.9,
  },
  telekinesis: {
    impact: [0.8, [l('punchHeavy', 0.6)]],
    tex: () => [], hit: (t, g) => [l('boom', g * 0.6, { t, lp: 3000 })], synth: 0.9,
  },
  energy: {
    impact: [0.8, [l('boomSmall', 0.5, { r: 1.2 })]],
    tex: () => [], hit: (t, g) => [l('boomBig', g * 0.7, { t })], synth: 0.9,
  },
  radiation: {
    impact: [0.8, [l('boomSmall', 0.5)]],
    tex: () => [], hit: (t, g) => [l('boomHuge', g * 0.9, { t, i: 0 })], synth: 0.85,
  },
};
F.physical = { ...F.strength, cast: [0.6, [l('swish', 0.8, { r: 0.8 })]], impact: [0.4, [l('punch', 1), l('punchHeavy', 0.6)]] };
F.kinetic = F.flight;
F.force = F.telekinesis;

for (const [id, f] of Object.entries(F)) {
  const s = f.synth ?? 0.55;
  if (f.cast) rec(`${id}.cast`, f.cast[0], f.cast[1]);
  if (f.impact) rec(`${id}.impact`, f.impact[0], f.impact[1]);
  const tex = f.tex(0, 4, undefined, 1);
  if (tex.length) {
    rec(`${id}.loop`, s, f.tex(0, 4.5, undefined, 1), 4);
    rec(`${id}.charge`, s + 0.15, f.tex(0, 1.6, rise(1.8, 0.08), 0.9));
  }
  rec(`${id}.burst`, s, f.hit(0, 1), 2.8);
  rec(`${id}.ultimate`, s + 0.1, [...f.tex(0, 0.7, rise(2, 0.05), 0.6), ...f.hit(0.7, 1), ...f.tex(0.7, 4, dec(3), 0.5)]);
}

rec('strength.slam', 0.55, [l('boom', 1, { r: 0.85 }), l('rockBreak', 0.6, { r: 0.7 }), l('debris', 0.6, { t: 0.1 })]);
rec('strength.clap', 0.7, [l('thunder', 0.7, { i: 1 }), l('crunch', 0.4)]);
rec('strength.leap', 0.6, [l('boomSmall', 0.6), l('swishBig', 0.8, { r: 0.7 }), l('rubble', 0.3)]);
rec('strength.lift', 0.5, [l('creak', 0.8, { len: 1 }), l('metalHit', 0.5, { r: 0.7 })], 1);
rec('strength.throw', 0.7, [l('swishBig', 0.9, { r: 0.7 })]);
rec('strength.rip', 0.5, [l('debris', 0.8, { e: swell(0.6, 1) }), l('rockBreak', 1, { t: 0.65, r: 0.7 })]);
rec('flight.takeoff', 0.7, [l('swishBig', 0.8, { r: 0.6 }), l('boomSmall', 0.4, { lp: 800 })]);
rec('flight.sonicboom', 0.7, [l('thunder', 0.9, { i: 1 }), l('boom', 0.6)]);
rec('flight.gust', 0.7, [l('swishBig', 0.8, { r: 0.6 }), l('wind', 0.6, { fill: true, len: 1.2, e: swell(0.25, 1.5), r: 1.5 })]);
rec('speed.dash', 0.7, [l('swishBig', 0.8, { r: 1.4 })]);
rec('speed.flurry', 0.5, [l('punch', 0.8, { n: 12, spread: 0.7, len: 0.15 })]);
rec('earth.quake', 0.55, [l('rumble', 0.9, { i: 1 }), l('avalanche', 0.8, { i: 1, e: adsr(0.15, 0.5) }), l('rubble', 0.3, { t: 0.5, n: 6, spread: 2.5 })]);
rec('earth.spike', 0.45, [l('rockBreak', 1, { t: 0.1, r: 0.75 }), l('rockHit', 0.9, { t: 0.12, r: 0.7 })]);
rec('earth.wall', 0.5, [l('avalanche', 1, { i: 1, len: 1.2, e: adsr(0.1, 0.3) }), l('rockHit', 0.9, { t: 1, r: 0.6 })]);
rec('earth.crumble', 0.35, [l('debris', 1, { i: 2 }), l('rubble', 0.6, { n: 3, spread: 0.7 })]);
rec('gravity.implode', 0.8, [l('boom', 0.5, { rev: true, len: 0.7 }), l('boomBig', 0.7, { t: 0.7, r: 0.8, lp: 2000 })]);
rec('gravity.crush', 0.8, [l('carCrash', 0.4, { r: 0.6, lp: 2500 }), l('creak', 0.4)]);
rec('shadow.fear', 0.7, [l('screech', 0.5, { r: 0.7, i: 2 })]);
rec('shadow.teleport', 0.7, [l('dark', 0.6, { i: 1 })]);
rec('energy.blast', 0.8, [l('boom', 0.7)]);
rec('fire.ignite', 0.5, [l('fireWhoosh', 1, { i: 0, t: 0.05 })], 1.2);
rec('fire.burn', 0.3, [l('fireCrackle', 1, { fill: true, i: 0 }), l('fireRoar', 0.6, { fill: true, i: 1 })], 4);
rec('fire.explode', 0.5, F.fire.hit(0, 1), 3.2);
rec('ice.shatter', 0.4, [l('iceBreak', 1, { i: 2 }), l('iceBig', 0.6), l('glassBreak', 0.5)]);
rec('ice.freeze', 0.6, [l('iceSpell', 0.7, { rev: true, r: 0.7 }), l('iceBreak', 0.4, { n: 5, spread: 0.8, r: 1.3 })]);
rec('ice.spike', 0.5, [l('iceBreak', 0.9, { t: 0.1 }), l('iceSpell', 0.5, { i: 0 })]);
rec('lightning.zap', 0.6, [l('arc', 1, { e: dec(3) })]);
rec('lightning.strike', 0.6, [l('thunder', 1.1, { t: 0.15, i: 1 }), l('arcBig', 0.7, { t: 0.15, i: 2 })], 4);
rec('lightning.chain', 0.6, [l('arc', 0.8, { n: 5, spread: 0.6, len: 0.3 })]);
rec('lightning.shock', 0.6, [l('arcLoop', 0.8, { fill: true, len: 0.6, e: dec(2.5) })]);
rec('radiation.meltdown', 0.75, [l('boomHuge', 1, { t: 0.5, i: 0 })], 5);

// ---------- creatures ----------
const V: Record<string, Record<string, Layer[]>> = {
  small: { growl: [l('small', 1, { r: 0.9 }), l('monGrowl', 0.4, { r: 1.6 })], roar: [l('monRoar', 1, { r: 1.5 }), l('small', 0.5)], attack: [l('monAttack', 1, { r: 1.5 })], hurt: [l('monHurt', 1, { r: 1.3 })], death: [l('smallDie', 1)] },
  medium: { growl: [l('monGrowl', 1)], roar: [l('monRoar', 1), l('lion', 0.5, { r: 1.15 })], attack: [l('monAttack', 1, { r: 1.1 })], hurt: [l('monHurt', 1), l('lionShort', 0.5, { r: 1.3, len: 0.4 })], death: [l('beastDie', 1, { r: 1.1 }), l('thud', 0.4, { t: 0.9 })] },
  large: { growl: [l('lionShort', 1, { r: 0.8 }), l('kaijuGrowl', 0.5)], roar: [l('lion', 1, { r: 0.85 }), l('beast', 0.6, { r: 0.85 })], attack: [l('lionShort', 1, { r: 0.85 })], hurt: [l('monAttack', 1, { r: 0.8 })], death: [l('beastDie', 1, { r: 0.75 }), l('thud', 0.7, { t: 1.3, r: 0.7 })] },
  flyer: { growl: [l('screech', 0.8, { r: 0.8, len: 1 }), l('wings', 0.4)], roar: [l('screech', 1)], attack: [l('screech', 1, { r: 1.15, len: 0.6 })], hurt: [l('monHurt', 1, { r: 1.4 })], death: [l('screech', 1, { r: 0.85 }), l('smallDie', 0.5)] },
};
for (const [b, m] of Object.entries(V)) for (const [k, ls] of Object.entries(m)) rec(`monster.${b}.${k}`, 0.25, ls);
rec('monster.spawn', 0.6, [l('slime', 0.8, { t: 0.5, r: 0.7 }), l('monGrowl', 0.6, { t: 0.5 })]);
rec('monster.spit', 0.4, [l('slime', 1, { r: 1.2 })]);
rec('monster.splat', 0.3, [l('slime', 1, { r: 0.85 })]);
rec('monster.claw', 0.5, [l('swish', 0.8, { n: 3, spread: 0.08 }), l('crunch', 0.4, { t: 0.05 })]);
rec('monster.bite', 0.4, [l('crunch', 1, { len: 0.3 }), l('monAttack', 0.4, { len: 0.3 })]);
rec('monster.wings', 0.4, [l('wings', 1)], 0.8);
rec('monster.screech', 0.3, [l('screech', 1)]);

rec('boss.roar', 0.35, [l('kaiju', 1, { i: 0 }), l('kaiju', 0.8, { i: 2, r: 0.8 }), l('lion', 0.8, { r: 0.6, t: 0.1 }), l('kaiju', 0.6, { i: 1, t: 0.2 })]);
rec('boss.growl', 0.35, [l('kaijuGrowl', 1), l('lionShort', 0.6, { r: 0.6 })]);
rec('boss.attack', 0.35, [l('lion', 1, { r: 0.7 }), l('kaiju', 0.7, { i: 3 })], 1.8);
rec('boss.hurt', 0.35, [l('kaiju', 0.9, { i: 2, r: 1.1 }), l('lionShort', 0.8, { r: 0.75 })]);
rec('boss.death', 0.45, [l('kaiju', 1, { i: 1, r: 0.85 }), l('beastDie', 0.8, { r: 0.55, t: 0.8 }), l('boomBig', 1, { t: 3.8, r: 0.8 }), l('collapse', 0.6, { t: 3.9, i: 0 })]);
rec('boss.slam', 0.6, [l('boomBig', 1, { r: 0.8 }), l('collapse', 0.5, { i: 0 }), l('debris', 0.5, { t: 0.2 })]);
rec('boss.beam', 0.7, [l('fireRoar', 0.9, { fill: true, i: 0, r: 0.8 })]);
rec('civilian.scream', 0, [l('scream', 1)], 2);
rec('civilian.cheer', 0, [l('cheer', 1, { fi: 0.2 })], 3.5);

// ---------- ambience ----------
rec('amb.city', 0.12, [l('city', 1, { fill: true, i: 0 }), l('city', 0.6, { fill: true, i: 1 })], 20);
rec('amb.night', 0.2, [l('night', 1, { fill: true, i: 0, lp: 3000 }), l('night', 0.12, { fill: true, i: 1 })], 13);
rec('amb.bay', 0.15, [l('bay', 1, { fill: true, i: 0 }), l('bay', 0.6, { fill: true, i: 1 })], 20);
rec('amb.wind', 0.3, [l('wind', 1, { fill: true })], 18);
rec('amb.park', 0.1, [l('park', 1, { fill: true })], 20);
rec('amb.rain', 0.15, [l('rain', 1, { fill: true })], 14);
rec('amb.crowd', 0, [l('crowd', 1, { fill: true })], 14);
rec('amb.gull', 0, [l('gull', 1)], 2.2);
rec('amb.bird', 0, [l('bird', 1)], 2);
rec('amb.foghorn', 0.2, [l('foghorn', 1)], 7);
rec('amb.shiphorn', 0.3, [l('foghorn', 1, { r: 0.75, len: 4 })]);
rec('amb.sealion', 0, [l('seal', 1)], 2.5);
rec('amb.buoy', 0.2, [l('buoy', 1)], 3.5);
rec('amb.siren', 0, [l('siren', 1, { e: adsr(0.25, 0.35), lp: 2500 })]);
rec('amb.carpass', 0.1, [l('carBy', 1)], 4);
rec('amb.dog', 0, [l('dog', 1)], 1.5);
rec('amb.horn', 0.1, [l('horn', 1, { lp: 4000 })], 1);

rec('origin.blast', 0.7, [l('boomHuge', 1, { i: 0 }), l('boomBig', 0.7, { r: 0.8 })]);
rec('origin.meltdown', 0.85, [l('arcLoop', 0.5, { fill: true, len: 6, e: rise(2, 0.03) }), l('rumble', 0.6, { fill: true, len: 6, e: rise(1.5, 0.03), i: 0 })]);

export const RECORDED = R;
for (const [n, r] of Object.entries(R)) { const d = DEFS.get(n); if (d) d.rec = r; }

export function synergyRecipe(ids: string[]): Recipe {
  const layers: Layer[] = [];
  ids.forEach((id, i) => { const f = F[id]; if (f) layers.push(...f.hit(0.8 + i * 0.12, 0.8).map((x) => ({ ...x, pan: ids.length > 1 ? (i / (ids.length - 1)) - 0.5 : 0 }))); });
  return { synth: 0.7, layers };
}
