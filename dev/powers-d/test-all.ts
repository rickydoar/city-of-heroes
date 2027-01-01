import * as THREE from 'three';
import { TREE_COST, type AbilityDef, type BaseMove, type PowerDef, type PowerId, type SynergyDef, type TalentNode } from '@/contracts';
import { pack } from '@/powers/d';
import { K, board } from '@/powers/d/core';
import { getFx } from '@/powers/d/fx';
import type { PreviewStop } from '@/powers/d/preview';
import { createStubs, ARENA, type Stubs } from './stubs';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DT = 1 / 30;

function world() {
  const s = createStubs({ pack, quality: 'low', seed: 7, updateFx: (ctx) => getFx(ctx).sync() });
  s.config.freeCasts = true; s.config.catchErrors = true; s.config.maxLog = 50;
  return s;
}
const adv = (s: Stubs, t: number) => s.advance(t, DT);
const foe = (s: Stubs, x: number, z: number, o = {}) => s.spawnMonster([x, 0, z], { immortal: true, ...o });
const hurt = (s: Stubs, src: any, frac = 0.05, tags = ['melee']) => s.ctx.combat.damage(s.ctx.player, { amount: s.ctx.player.maxHealth * frac, type: 'physical', source: src, tags });
const sprint = (s: Stubs, on: boolean) => { s.input.set('forward', on); s.input.set('sprint', on); };
const home = (s: Stubs) => { s.input.clear(); s.ctx.player.teleport(V()); s.ctx.player.yaw = 0; s.ctx.cam.yaw = 0; s.ctx.player.statuses.clear(); adv(s, 0.4); s.ctx.player.teleport(V()); s.setAim(null); };

function arena(s: Stubs) {
  const near = foe(s, 0, -2.2);
  for (let i = 0; i < 8; i++) foe(s, Math.sin(i * 2.4) * 7, -8 - i * 3);
  foe(s, 3, -14, { flying: true });
  for (let i = 0; i < 5; i++) s.spawnProp(i % 2 ? 'car' : 'crate', [Math.cos(i) * 5, 0, -10 - i * 3]);
  return near;
}

/** A scripted bout that touches every trigger the trees use. */
function bout(s: Stubs, abilities: string[]) {
  const p = s.ctx.player;
  const near = arena(s);
  adv(s, 1.5);
  for (let i = 0; i < 6; i++) hurt(s, near, 0.01);
  hurt(s, near, 0.01, ['projectile']);
  p.addStatus({ id: 'slow', duration: 3, magnitude: 0.3, source: near });
  for (const m of ['punch', 'punch', 'kick', 'punch', 'finisher', 'airAttack'] as BaseMove[]) { s.move(m, { target: near }); adv(s, 0.5); }
  for (let i = 0; i < 4; i++) { s.move('finisher', { target: near }); adv(s, 0.2); }
  adv(s, 1.5);
  home(s);
  s.move('grab'); adv(s, 0.3); s.setAim(near); s.move('throw'); adv(s, 2);
  s.input.tap('jump'); adv(s, 0.25); s.input.tap('jump'); adv(s, 2.5);
  p.teleport(V(0, 12, 0)); adv(s, 1.5);
  home(s);
  s.move('dodge'); hurt(s, near); adv(s, 0.8);
  home(s);
  s.move('punch', { targets: [] }); adv(s, 0.3);
  home(s);
  const victim = s.spawnMonster([2, 0, -3]); s.ctx.combat.damage(victim, { amount: 1e9, type: 'physical', source: p });
  for (const a of abilities) {
    home(s);
    const t = foe(s, 0, a.includes('barrage') ? -3 : -12); foe(s, 1, -6); foe(s, -1, -10); foe(s, 0, -12, { flying: true });
    s.spawnProp('crate', [2, 0, -12]); s.spawnProp('car', [-2, 0, -13]);
    s.setAim(t); s.cast(a, 2); adv(s, 0.5); s.move('punch', { target: t }); adv(s, 8);
  }
  // sprint
  home(s); p.health = p.maxHealth * 0.6;
  for (let i = 0; i < 12; i++) foe(s, (i % 3) - 1, -40 - i * 30);
  sprint(s, true); adv(s, 6.5);
  s.input.set('right', true); adv(s, 0.3); s.input.set('right', false);
  s.input.set('forward', false); s.input.set('back', true); adv(s, 0.1); s.input.set('back', false); s.input.set('forward', true); adv(s, 1.5);
  s.input.set('jump', true); adv(s, 0.2); s.input.set('jump', false); adv(s, 0.05); s.input.set('jump', true); adv(s, 1.2); s.input.set('jump', false); adv(s, 2);
  sprint(s, false); adv(s, 0.5);
  s.move('sprintAttack', { target: foe(s, p.position.x, p.position.z - 2) }); adv(s, 1);
  // lethal
  home(s); hurt(s, near, 2); adv(s, 3.5);
}

const special: Record<string, (s: Stubs) => void> = {
  'speed.waterRun': (s) => { s.ctx.player.teleport(V(ARENA.waterX - 20, 0, 0)); s.ctx.cam.yaw = -Math.PI / 2; sprint(s, true); adv(s, 2); sprint(s, false); },
  'speed.wallRun': (s) => { s.addCollider([-20, 0, -60], [20, 30, -40]); sprint(s, true); adv(s, 4); sprint(s, false); },
  'speed.wallSide': (s) => { s.addCollider([4, 0, -300], [20, 40, 10]); s.ctx.cam.yaw = -0.3; sprint(s, true); adv(s, 3); sprint(s, false); },
  'speed.infiniteMass': (s) => { sprint(s, true); adv(s, 3); sprint(s, false); const p = s.ctx.player.position; s.move('sprintAttack', { target: foe(s, p.x, p.z - 2) }); adv(s, 1); },
  'earth.cage': (s) => { s.setAim(foe(s, 0, -15)); s.move('grab'); adv(s, 1); },
  'earth.burrow': (s) => { s.setAim(foe(s, 0, -15)); s.move('sprintAttack', { targets: [] }); adv(s, 1.5); },
  'earth.gauntlet': (s) => { s.move('grab'); adv(s, 0.3); s.setAim(foe(s, 0, -10)); s.move('throw'); adv(s, 3); },
  'earth.thorns': (s) => { foe(s, 0, -10); s.setAim([0, 0, -10]); s.cast('earth.rampart'); adv(s, 2); },
};

function withReqs(d: PowerDef, n: TalentNode, out: Record<string, number> = {}) { out[n.id] = 1; for (const r of n.requires ?? []) withReqs(d, d.talents.find((t) => t.id === r)!, out); return out; }
const errsOf = (s: Stubs, tag: string) => s.errors.slice(0, 2).map((e) => `${tag}: ${e.where}: ${e.error?.stack ?? e.error}`);
function leaks(s: Stubs, tag: string) {
  s.dispose(); getFx(s.ctx).clear(); adv(s, 3); const h = s.hooks(); const out: string[] = [];
  if (h.modifiers || h.kitModifiers || h.overrides || h.tasks || h.lights) out.push(`${tag}: leaked ${JSON.stringify(h)}`);
  if (s.monsters().some((m) => m.held) || s.props().some((p) => p.held)) out.push(`${tag}: left something held`);
  if (!s.ctx.player.avatar.object.visible) out.push(`${tag}: avatar left hidden`);
  if (Object.keys(board(s.ctx).mods).length) out.push(`${tag}: leaked mods`);
  return out;
}

function checkTree(d: PowerDef) {
  const out: string[] = []; const cost = d.talents.reduce((a, t) => a + t.maxRank, 0);
  if (cost !== TREE_COST) out.push(`${d.id}: tree costs ${cost}`);
  if (d.abilities.length < 3 || d.abilities.length > 5) out.push(`${d.id}: ${d.abilities.length} actives`);
  if (!d.baseAbility && !d.perk) out.push(`${d.id}: no perk`);
  const kinds = ['melee', 'throw', 'jump', 'dodge', 'sprint', 'defense', 'passive', ...d.abilities.map((a) => a.id)];
  for (const t of d.talents) {
    if (!t.grants && !kinds.includes(t.enhances ?? '')) out.push(`${t.id}: bad enhances ${t.enhances}`);
    if (t.grants && !d.abilities.some((a) => a.id === t.grants)) out.push(`${t.id}: grants unknown`);
  }
  const s = world(); const all = Object.values(s.autoRanks([d.id], 40)).reduce((a, b) => a + b, 0);
  if (all !== 40) out.push(`${d.id}: only ${all} points learnable`);
  const stop = d.preview!(s.ctx, V()) as PreviewStop; for (let i = 0; i < 300; i++) stop.step!(DT); stop();
  if (s.ctx.scene.getObjectByName('powersD.preview')) out.push(`${d.id}: preview leaked`);
  return out;
}

function testAbility(ids: PowerId[], a: AbilityDef, pts: number) {
  const s = world(); s.setLoadout(ids, s.autoRanks(ids, pts), 40); arena(s);
  const t = foe(s, 0, a.id.includes('barrage') ? -3 : -16); foe(s, 1, -22); foe(s, 0, -30);
  s.setAim(t); const out: string[] = [];
  if (!s.cast(a.id, 3)) out.push(`${a.id}: refused`);
  adv(s, 12);
  if (!(s.stats.damageDealt > 0) && !(a.id === 'speed.overclock' && s.stats['status:slow'])) out.push(`${a.id}@${pts}: dealt no damage`);
  console.log(`  ${a.id} pts=${pts} dmg=${Math.round(s.stats.damageDealt)} impacts=${s.stats.impact} cuts=${s.stats['event:ground:cut'] ?? 0}`);
  s.resetCooldowns(); s.cast(a.id, 3); adv(s, 1);
  return [...out, ...errsOf(s, a.id), ...leaks(s, a.id)];
}

function testSyn(y: SynergyDef) {
  const out = testAbility(y.powers, y.ability!, 20);
  const s = world(); s.setLoadout(y.powers, s.autoRanks(y.powers, 12), 40);
  bout(s, s.ctx.powers.unlockedAbilities().filter((a) => a.powerId !== 'base').map((a) => a.id));
  return [...out, ...errsOf(s, y.id), ...leaks(s, y.id)];
}

export default (filter?: string) => {
  const out: string[] = []; const seen = new Set<string>(); K.tracer = (id) => seen.add(id);
  const want = (id: string) => !filter || id.includes(filter);
  for (const d of pack.powers) {
    if (!filter) out.push(...checkTree(d));
    if (want(d.id + '.abilities')) for (const a of d.abilities) for (const pts of [8, 40]) out.push(...testAbility([d.id], a, pts));
    if (want(d.id + '.full')) { const s = world(); s.setLoadout([d.id], s.autoRanks([d.id], 40), 40); bout(s, d.abilities.map((a) => a.id)); out.push(...errsOf(s, d.id), ...leaks(s, d.id)); }
    for (const t of d.talents) {
      if (!want(t.id)) continue;
      seen.delete(t.id);
      const s = world(); const r = withReqs(d, t); s.setLoadout([d.id], r, 20);
      const abs = s.ctx.powers.unlockedAbilities().filter((a) => a.powerId === d.id).map((a) => a.id);
      if (special[t.id]) special[t.id](s); else bout(s, abs);
      if (t.grants) { if (!s.stats[`cast:${t.grants}`]) out.push(`${t.id}: granted ability never cast`); }
      else if (!seen.has(t.id)) out.push(`${t.id}: never triggered`);
      out.push(...errsOf(s, t.id), ...leaks(s, t.id));
    }
    console.log(`${d.id}: checked`);
  }
  for (const y of pack.synergies) if (want(y.id)) out.push(...testSyn(y));
  return out;
};
