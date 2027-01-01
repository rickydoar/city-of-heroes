import * as THREE from 'three';
import type { AbilityDef, BaseKitStats, DamageType, GameContext, LocomotionParams, PowerDef, PowerId, PowerPack, PowerRuntime, SynergyDef, TalentNode } from '@/contracts';
import { Fx } from '@/game/fx';
import { glyphFor, icon } from '@/ui/icons';
import { FLAVOR } from './flavor';

let fx: Fx | null = null;
export const stubFx = (ctx: GameContext) => (fx ??= new Fx(ctx));

type Row = [PowerId, string, string, string, DamageType, string, string, string, string[]];
// id, name, c1, c2, type, tagline, desc, actives (|), branches
const ROWS: Row[] = [
  ['strength', 'Super Strength', '#ff8a3d', '#ffd166', 'physical', 'Hit like a freight train.', 'Overwhelming physical power. Hit harder, leap over rooftops and throw whatever you can get your hands on.', '|Ground Slam|Thunderclap|Fault Line|Bull Rush', ['Brawler', 'Lifter', 'Leaper', 'Juggernaut']],
  ['flight', 'Flight', '#5ec8ff', '#e0f6ff', 'kinetic', 'Own the sky above the bay.', 'Leave the streets behind. Dive, strafe and turn open air into a weapon.', '|Sonic Dive|Gale Burst|Skyhammer|Vortex Wake', ['Aerialist', 'Raptor', 'Tempest', 'Stratosphere']],
  ['speed', 'Super Speed', '#ffd23d', '#ff5a36', 'kinetic', 'Be gone before they blink.', 'The world slows to a crawl around you. Chain strikes across a block in a heartbeat.', '|Flurry Rush|Cyclone|Time Skip|Sonic Boom', ['Blur', 'Velocity', 'Mirage', 'Overclock']],
  ['earth', 'Earth Mastery', '#d1a15c', '#8bd16a', 'physical', 'The fault lines obey you.', 'Raise stone, split streets and wear the bedrock of the peninsula as armor.', 'Stone Spike|Quake|Bulwark|Landslide|Petrify', ['Bedrock', 'Seismic', 'Quarry', 'Tectonic']],
  ['telekinesis', 'Telekinesis', '#c77dff', '#ff8fab', 'force', 'Move the world with a thought.', 'Seize cars, debris and enemies from across the street and turn them into projectiles.', '|Mind Crush|Repulse|Debris Halo|Psychic Storm', ['Grasp', 'Will', 'Maelstrom', 'Ascendant']],
  ['gravity', 'Gravity Control', '#8f7bff', '#38e0c8', 'force', 'Decide which way is down.', 'Bend weight itself. Pin armies to the asphalt or fold a city block into a singularity.', 'Grav Lance|Singularity|Crush Field|Inversion|Collapse', ['Mass', 'Orbit', 'Collapse', 'Horizon']],
  ['shadow', 'Dark Manipulation', '#9b6bff', '#2de2a6', 'shadow', 'Strike from where light ends.', 'Step between shadows, drink in darkness and leave your enemies fighting phantoms.', '|Umbral Grasp|Night Snare|Shade Twin|Black Sun', ['Veil', 'Dread', 'Umbral', 'Eclipse']],
  ['energy', 'Energy Blast', '#35e0ff', '#ff4fd8', 'energy', 'Pure power, weaponized.', 'Project focused energy in bolts, beams and blinding novas.', 'Photon Bolt|Lance Beam|Nova Burst|Prism Array|Orbital Ray', ['Focus', 'Radiance', 'Spectrum', 'Zenith']],
  ['fire', 'Fire Control', '#ff5a1f', '#ffc23d', 'fire', 'Burn bright. Burn everything.', 'Generate and direct fire from your own body. Burn single targets, sweep crowds and set the street ablaze.', 'Fireball|Flame Wave|Flamethrower|Heat Shroud|Firestorm', ['Kindling', 'Blaze', 'Wildfire', 'Pyre']],
  ['ice', 'Ice Control', '#8fe3ff', '#4a7dff', 'cold', 'Winter arrives all at once.', 'Freeze enemies solid, raise glaciers from the pavement and shatter both.', 'Frost Shard|Glacial Wall|Deep Freeze|Hailstorm|Absolute Zero', ['Rime', 'Glacier', 'Permafrost', 'Whiteout']],
  ['lightning', 'Electrical Blast', '#6fa8ff', '#f5f06a', 'electric', 'Call the storm down.', 'Arc between foes, overload the grid and bring the thunderhead to street level.', 'Arc Bolt|Chain Surge|Tesla Field|Thunderhead|Judgement', ['Static', 'Current', 'Dynamo', 'Tempest']],
  ['radiation', 'Radiation Emission', '#7dff5a', '#e6ff4a', 'radiation', 'Turn the curse outward.', 'Wield the same energy that made you. Weaken, mutate and irradiate anything in reach.', 'Isotope Ray|Contamination|Half-Life|Fallout|Critical Mass', ['Decay', 'Isotope', 'Fission', 'Meltdown']],
];

const VERB: Record<string, [string, string][]> = {
  melee: [['Heavy Hands', 'Your punches release a shockwave that hits enemies behind the target.'], ['Rising Finisher', 'The last hit of your melee combo launches enemies skyward.'], ['Splitting Blows', 'Melee hits arc to two nearby enemies.'], ['Predator Rush', 'Your sprint attack carries you through the target and staggers a line.'], ['Crater Maker', 'Air attacks drive enemies into the ground, leaving a damaging crater.']],
  throw: [['Deadeye Toss', 'Thrown objects ricochet to a second enemy.'], ['Wrecking Grip', 'Grab stunned enemies and swing them as a club.'], ['Shrapnel', 'Thrown objects burst into damaging fragments on impact.'], ['Return Fire', 'Catch incoming projectiles and throw them back.']],
  jump: [['Skybound', 'Jump again in mid-air, riding a burst of force.'], ['Comet Landing', 'Landing from a height releases a ring that knocks enemies down.'], ['Updraft', 'Hold jump while airborne to glide over the rooftops.']],
  dodge: [['Slipstream', 'Dodging through an attack refunds energy and marks the attacker.'], ['Mirage', 'Dodging leaves a decoy that draws enemy fire.'], ['Counterstep', 'A perfectly timed dodge freezes nearby enemies for a moment.']],
  sprint: [['Wake Turbulence', 'Sprinting leaves a trail that damages pursuers.'], ['Wall Runner', 'Sprint straight up the sides of buildings.'], ['Battering Ram', 'Sprinting through props and weak enemies smashes them aside.']],
  defense: [['Reactive Ward', 'When struck hard, a barrier absorbs the next three hits.'], ['Second Wind', 'Dropping below a third of health releases a healing pulse.'], ['Thorned Guard', 'Attackers who hit you in close are afflicted in return.'], ['Last Bastion', 'Once per fight, survive a lethal blow inside a protective shell.']],
  passive: [['Hunter\'s Mark', 'Enemies you afflict are revealed and take extra harm from all sources.'], ['Overflow', 'Defeating an afflicted enemy spreads the affliction outward.'], ['Resonance', 'Every fifth affliction detonates in a pulse.'], ['Apex Form', 'After ten rapid hits you transform briefly, empowering everything you do.']],
};
const TWIST = ['splits into three on impact', 'leaves a lingering hazard zone', 'pulls enemies toward its center', 'chains to every afflicted enemy nearby', 'can be recast once for free', 'echoes a second time after a short delay', 'ends in a stunning detonation', 'follows your aim while active'];
const ADJ = ['Searing', 'Twin', 'Hungry', 'Volatile', 'Endless', 'Shattered', 'Sovereign', 'Feral'];

function mkAbility(pid: PowerId | 'synergy', id: string, name: string, i: number, color: string, type: DamageType, c2: string): AbilityDef {
  const kinds: AbilityDef['kind'][] = ['instant', 'instant', 'hold', 'toggle', 'charge'];
  const kind = kinds[i % 5];
  const cd = [0.5, 6, 8, 10, 30][i % 5], en = [0, 15, 20, 20, 60][i % 5], dmg = [12, 35, 8, 10, 120][i % 5];
  const boom = (ctx: GameContext, rt: PowerRuntime, at: THREE.Vector3, r: number, d: number) => {
    const f = stubFx(ctx);
    f.burst(at, 30 + r * 5, r * 2.2, c2, 0.05, 0.9); f.puff(at, 6 + r, r * 0.6, color, 0.9, { speed: r * 1.5 });
    if (r > 8) { f.groundDust(at, r); ctx.cam.shake(0.4, 0.4); }
    ctx.combat.damageArea({ center: at, radius: r, amount: rt.dmg(d), type, source: ctx.player, abilityId: id, knockback: 6 });
  };
  return {
    id, name, powerId: pid, kind, cooldown: cd, energy: en, range: 60, icon: icon(glyphFor(name + ' ', '', pid === 'synergy' ? 'energy' : pid)),
    description: [`Loose a quick bolt of ${name.toLowerCase()} energy.`, `Unleash ${name} in a wide blast ahead of you.`, `Hold to channel ${name} wherever you aim.`, `Toggle ${name}, pulsing damage around you.`, `Charge up and release ${name}, devastating the target area.`][i % 5],
    anim: 'castForward',
    activate(ctx, rt) {
      if (kind !== 'instant') return true;
      ctx.player.faceAim();
      const to = ctx.player.aimPoint(60).point.clone(), from = ctx.player.position.clone().setY(ctx.player.position.y + 1.4);
      for (let k = 0; k < 30; k++) stubFx(ctx).mote(from.clone().lerp(to, k / 30), to.clone().sub(from).normalize().multiplyScalar(8), color, 0.06, 0.3);
      boom(ctx, rt, to, i === 0 ? 3 : 7, dmg);
    },
    sustain(ctx, rt, _dt, t) {
      if (kind === 'charge') { if (Math.random() < 0.5) stubFx(ctx).burst(ctx.player.position.clone().setY(ctx.player.position.y + 1.2), 3, 3, color, 0.04, 0.5); return; }
      if (Math.floor(t * 3) !== Math.floor((t - _dt) * 3)) boom(ctx, rt, kind === 'hold' ? ctx.player.aimPoint(60).point.clone() : ctx.player.position.clone().setY(ctx.player.position.y + 1), 5, dmg);
    },
    release(ctx, rt, t) { if (kind === 'charge') boom(ctx, rt, ctx.player.aimPoint(80).point.clone(), 10 + Math.min(t, 2) * 6, dmg * (0.5 + Math.min(t, 2) / 2)); },
  };
}

const PERK: Partial<Record<PowerId, { kit?: (s: BaseKitStats) => void; loco?: (l: LocomotionParams) => void }>> = {
  strength: { kit: (s) => { s.meleeDamage *= 2.5; s.meleeKnockback *= 3; s.meleeDestruction = 8; } },
  flight: { loco: (l) => { l.canHover = true; l.noFallDamage = true; } },
  speed: { loco: (l) => { l.sprintSpeed = 45; l.runSpeed = 16; } },
  telekinesis: { kit: (s) => { s.grabRange = 40; s.maxLiftMass = 2000; } },
  fire: { kit: (s) => { s.meleeType = 'fire'; } },
  gravity: { loco: (l) => { l.gravity *= 0.5; } },
};

function preview(color: string, c2: string, style: number) {
  return (ctx: GameContext, at: THREE.Vector3) => {
    const f = stubFx(ctx); let t = 0, acc = 1.2, alive = true;
    const tick = (dt: number) => {
      t += dt; acc += dt;
      const mid = at.clone().setY(at.y + 2.6);
      for (let i = 0; i < 4; i++) {
        const a = Math.random() * 6.28, r = Math.random() * 1.6;
        f.mote(at.clone().add(new THREE.Vector3(Math.cos(a) * r, 0.5 + Math.random() * 3, Math.sin(a) * r)), new THREE.Vector3((Math.random() - 0.5) * 2 - Math.sin(a) * 2, 3 + Math.random() * 5, (Math.random() - 0.5) * 2 + Math.cos(a) * 2), c2, 0.015 + Math.random() * 0.025, 1.6);
      }
      for (let i = 0; i < 3; i++) {
        const a = t * 3 + i * 1.6, y = Math.random() * 1.5, r = 0.7 * Math.random();
        f.puff(at.clone().add(new THREE.Vector3(Math.cos(a) * r, 0.8 + y, Math.sin(a) * r)), 1, 2.6, i ? color : c2, 1.2, { speed: 0.8, up: 5, alpha: 0.16, gain: 1.1, grow: -0.4, drag: 0.6 });
      }
      if (acc > 2.6) { acc = 0; f.burst(mid, 120, 9, c2, 0.03, 1.6, { grav: 2, up: 3 }); f.puff(mid, 14, 2.4, color, 1.2, { speed: 6, alpha: 0.25 }); ctx.render.light(mid, color, 60, 30, 1); }
    };
    (window as any).__previewTick = (dt: number) => alive && tick(dt);
    return () => { alive = false; };
  };
}

const DESC: Record<string, string> = { Fireball: 'Throw a ball of fire that bursts on impact.', 'Flame Wave': 'Sweep a wide wave of flame across the ground ahead.', Flamethrower: 'Hold to pour a continuous stream of fire.', 'Heat Shroud': 'Wrap yourself in heat that burns anyone who comes close.', Firestorm: 'Build up heat, then release a towering blaze on the target area.' };

function build(r: Row, n: number): PowerDef {
  const [id, name, color, color2, damageType, tagline, description, acts, br] = r;
  const names = acts.split('|'), fl = FLAVOR[id];
  const abilities = names.map((a, i) => (a ? mkAbility(id, `${id}.a${i}`, a, i, color, damageType, color2) : null));
  const list = abilities.filter(Boolean) as AbilityDef[];
  for (const a of list) { const d = fl?.acts[a.name] ?? DESC[a.name]; if (d) a.description = d; }
  const branches = br.map((b, i) => ({ id: 'b' + i, name: b, description: FLAVOR[id]?.branches[i][1] ?? '' }));
  const talents: TalentNode[] = [];
  const themes = [['melee', 'passive', 'defense'], ['jump', 'throw', 'sprint'], ['dodge', 'throw', 'melee'], ['defense', 'sprint', 'passive']];
  const used: Record<string, number> = {};
  // 4 branches x 10 nodes
  const layout = [[0, 1], [1, 0], [1, 2], [2, 1], [3, 0], [3, 2], [4, 1], [5, 0], [5, 2], [6, 1]];
  br.forEach((b, bi) => {
    const ids: string[] = [];
    layout.forEach(([tier, col], k) => {
      const nid = `${id}.n${bi}_${k}`; ids.push(nid);
      const req = k === 0 ? [] : k <= 2 ? [ids[0]] : k === 3 ? [ids[1]] : k <= 5 ? [ids[3]] : k === 6 ? [ids[4]] : k <= 8 ? [ids[6]] : [ids[7], ids[8]];
      const node: TalentNode = { id: nid, name: '', description: '', branch: 'b' + bi, tier, col, maxRank: 1, requires: req, requiresPoints: [0, 0, 0, 4, 8, 8, 12, 16, 16, 24][k] };
      const grant = k === 0 && bi < 2 ? abilities[bi + 1] : k === 3 && bi >= 2 ? abilities[bi + 1] : null;
      if (grant) Object.assign(node, { name: grant.name, description: grant.description, grants: grant.id, icon: grant.icon });
      else if (k === 9) Object.assign(node, { name: `${b} Ascendant`, capstone: true, description: `Transform in battle: ${list[list.length - 1].name} ${TWIST[(bi + n) % 8]} and the battlefield bends to you.` });
      else if ((k + bi) % 3 === 1) { const a = list[(k + bi) % list.length]; Object.assign(node, { name: `${ADJ[(k + bi * 3) % 8]} ${a.name.split(' ').pop()}`, description: `${a.name} now ${TWIST[(k + bi + n) % 8]}.` }); }
      else { const th = themes[bi][k % 3]; const arr = VERB[th]; const u = (used[th] = (used[th] ?? -1) + 1); const [nm, ds] = arr[(u + n) % arr.length]; Object.assign(node, { name: u >= arr.length ? `${b} ${nm}` : nm, description: ds }); }
      if (fl) {
        const [nm, ds] = fl.branches[bi][2][k].split('|'); const g = list.find((a) => a.name === nm);
        delete node.grants; delete node.icon; node.name = nm; node.description = g ? g.description : ds;
        if (g) { node.grants = g.id; node.icon = g.icon; }
      }
      talents.push(node);
    });
  });
  return {
    id, name, tagline, description, color, color2, damageType, icon: icon(id), branches, baseAbility: abilities[0]?.id ?? '', abilities: list, talents,
    install(rt) {
      const p = PERK[id];
      if (p?.kit) rt.onDispose(rt.ctx.kit.addModifier({ id, stats: p.kit }));
      p?.loco?.(rt.player.locomotion);
    },
    preview: n === 3 ? undefined : preview(color, color2, n),
  };
}

const SYN = 'strength+flight Meteor Dive;strength+fire Magma Fists;strength+earth Titan Form;flight+lightning Storm Rider;flight+ice Blizzard Front;speed+lightning Living Lightning;speed+fire Fire Tornado;speed+shadow Phantom Rush;earth+fire Volcano;earth+gravity Tectonic Upheaval;strength+radiation Gamma Colossus;flight+energy Starfall;telekinesis+energy Orbital Barrage;telekinesis+ice Glacier Lance Volley;gravity+energy Event Horizon;gravity+fire Gravity Forge;fire+ice Thermal Shock;fire+flight Phoenix Wings;fire+telekinesis Inferno Orbit;ice+lightning Superconductor;lightning+energy Ion Storm;radiation+fire Meltdown;lightning+gravity Ball Lightning Well;strength+flight+fire Supernova Impact;fire+ice+lightning Primal Cataclysm';

export function stubPack(): PowerPack {
  const powers = ROWS.map(build);
  const synergies: SynergyDef[] = SYN.split(';').map((s, i) => {
    const [ps, ...nm] = s.split(' '); const ids = ps.split('+') as PowerId[]; const name = nm.join(' ');
    const a = powers.find((p) => p.id === ids[0])!, b = powers.find((p) => p.id === ids[1])!;
    const id = 'syn.' + name.replace(/\W/g, '');
    const description = `Fuse ${ids.map((x) => powers.find((p) => p.id === x)!.name).join(' and ')} into ${name}, a devastating combined assault.`;
    const passive = i % 6 === 1;
    return { id, name, description: passive ? `Your melee hits and ${b.name} abilities feed each other, detonating afflicted enemies.` : description, powers: ids, icon: icon(glyphFor(name, '', ids[0])), ability: passive ? undefined : { ...mkAbility('synergy', id, name, 4, a.color, a.damageType, b.color), kind: 'instant', description, activate(ctx, rt) { const at = ctx.player.aimPoint(80).point.clone(); const f = stubFx(ctx); f.celebrate(at, a.color, true, b.color); ctx.combat.damageArea({ center: at, radius: 18, amount: rt.dmg(150), type: a.damageType, source: ctx.player }); } } };
  });
  return { powers, synergies };
}
