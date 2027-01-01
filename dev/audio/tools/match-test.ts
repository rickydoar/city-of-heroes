// Checks tolerant name matching. Usage: node dev/audio/tools/run.mjs match-test [names...]
import { resolve } from '../../../src/audio/match';
import { node } from './node';

const CASES: Record<string, string> = {
  'fire.cast': 'fire.cast', 'explosion.large': 'explosion.large', 'impact.heavy': 'impact.heavy', thunder: 'weather.thunder', collapse: 'destruction.collapse',
  'monster.roar': 'monster.medium.roar', 'ui.levelup': 'ui.levelup', 'ui.level_up': 'ui.levelup', levelUp: 'ui.levelup', 'ice.shatter': 'ice.shatter',
  whoosh: 'whoosh.medium', charge: 'power.charge', 'beam.loop': 'power.beam', 'fire.fireball': 'fire.cast', 'fire.fireball.explode': 'fire.explode',
  'fireball_hit': 'fire.impact', 'cold.impact': 'ice.impact', 'electric.cast': 'lightning.cast', 'frost_nova': 'ice.burst', 'lightning.bolt.strike': 'lightning.strike',
  'strength.superJump': 'strength.leap', 'strength.groundSlam': 'strength.slam', 'strength.thunderclap': 'strength.clap', 'explosion_big': 'explosion.large',
  'explosion.tiny': 'explosion.small', 'nuke': 'radiation.meltdown', 'building.collapse': 'destruction.collapse', 'glass.break': 'destruction.glass',
  'window_shatter': 'destruction.glass', 'car.explode': 'destruction.vehicle', 'punch_heavy': 'melee.punch.heavy', 'melee.hit': 'melee.punch', 'kick': 'melee.kick',
  'sfx/throw_object': 'melee.throw', 'footstep.grass': 'step.grass', 'step': 'step.concrete', 'land.hard': 'move.land.heavy', 'hero.landing': 'move.land.hero',
  'enemy.death': 'monster.medium.death', 'monster.brute.attack': 'monster.large.attack', 'boss.spawn': 'boss.warning', 'kaiju.roar': 'boss.roar',
  'ui.button.click': 'ui.click', 'ui.talent.learn': 'ui.talent', 'mission.complete': 'ui.quest.complete', 'challenge.failed': 'ui.quest.fail', 'ui.notEnoughEnergy': 'ui.error',
  'syn.meteorDive': 'synergy.strength+flight', 'synergy.fire+ice': 'synergy.fire+ice', 'fire+ice': 'synergy.fire+ice', 'gravity.singularity': 'gravity.well',
  'tk.grab': 'telekinesis.grab', 'shadow.step': 'shadow.teleport', 'energy.beam.start': 'energy.beam', 'sonic_boom': 'flight.sonicboom', 'earthquake': 'earth.quake',
  'radiation.ult': 'radiation.ultimate', 'speed.timeSlow': 'speed.slowmo', 'debris.fall': 'destruction.debris', 'tree.break': 'destruction.tree', 'metal.hit': 'impact.metal',
  'origin.explosion': 'origin.blast', 'ambience.ocean': 'amb.bay', 'seagull': 'amb.gull', 'player.damage': 'player.hurt', 'asdfgh': 'impact.medium', 'fire.whatever': 'fire.cast',
  'ground_slam': 'strength.slam', 'dark.blast': 'shadow.burst', 'psychic.wave': 'telekinesis.push', 'swing': 'melee.swing', 'dodge.roll': 'move.dodge',
};
const args = node.args;
if (args.length) { for (const a of args) console.log(a, '->', resolve(a)); }
else {
  let fail = 0;
  for (const [k, v] of Object.entries(CASES)) { const m = resolve(k); if (m.name !== v) { fail++; console.log(`FAIL ${k} -> ${m.name} (want ${v})`); } }
  console.log(`${Object.keys(CASES).length - fail}/${Object.keys(CASES).length} passed`);
  if (fail) node.fail();
}
