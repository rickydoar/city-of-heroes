// Headless exercise of every ability, talent, synergy and preview in pack E.
// Run: node dev/powers-e/run-test.mjs [filter]
import * as THREE from 'three';
import type { Entity, PowerDef, TalentNode } from '@/contracts';
import { pack } from '@/powers/e';
import type { K } from '@/powers/e/kit';
import { getVfx } from '@/powers/e/vfx/core';
import { createStub, type Stub } from './stub';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const filter = (globalThis as any).process?.argv?.[2] ?? '';
let fails = 0;
const check = (ok: unknown, msg: string) => { if (!ok) { fails++; console.log('  FAIL', msg); } };
const adv = (s: Stub, t: number) => s.advance(t, 1 / 30);
const kit = (s: Stub, id: string) => s.runtime(id)!.state.k as K;

function home(s: Stub) { s.ctx.player.teleport(V(0, 0, 0)); s.ctx.player.velocity.set(0, 0, 0); s.look(0, -0.12); s.ctx.player.yaw = 0; adv(s, 0.1); }
function targets(s: Stub, n: number, d: number, hp = 400) { s.ctx.monsters.despawn(); const t = s.spawnTargets(n, { distance: d, healthMult: hp }); s.aimAt(t[0]); return t; }

function castAll(s: Stub, def: PowerDef, hold = 1.6) {
  for (const a of def.abilities) {
    if (!s.ctx.powers.unlockedAbilities().some((u) => u.id === a.id)) continue;
    s.resetCooldowns(); s.cast(a.id, hold); adv(s, a.kind === 'instant' ? 0.5 : hold + 0.2);
    if (a.kind === 'toggle' && s.isActive(a.id)) { adv(s, 1); s.endCast(a.id); }
  }
}

function scenario(s: Stub, def: PowerDef) {
  const p = s.ctx.player;
  s.cfg.godMode = true; s.cfg.infiniteEnergy = true;
  home(s);
  let t = targets(s, 6, 10);
  const base = def.abilities.find((a) => a.id === def.baseAbility);
  for (let i = 0; i < 12 && base; i++) { s.cast(base.id, 0.5); adv(s, 0.45); }
  // shot at empty ground near enemies
  if (base) { s.cfg.softLock = false; s.aimAt(V(8, 0, -10)); s.cast(base.id, 0.5); adv(s, 0.6); s.cfg.softLock = true; s.aimAt(t[0]); }
  // airborne target
  t[1].position.y = 4; t[1].applyImpulse(V(0, 12, 0)); s.aimAt(t[1]); if (base) { s.cast(base.id, 0.5); adv(s, 0.3); }
  s.aimAt(t[0]);
  castAll(s, def); adv(s, 6);
  // airborne casts
  home(s); targets(s, 4, 12);
  for (const a of def.abilities) {
    if (a.cooldown > 20 || !s.ctx.powers.unlockedAbilities().some((u) => u.id === a.id)) continue;
    p.teleport(V(0, 12, 0)); p.onGround = false; s.step(1 / 30);
    s.cast(a.id, 0.6); adv(s, 0.8); if (s.isActive(a.id)) s.endCast(a.id);
  }
  adv(s, 3);
  // melee
  home(s); t = targets(s, 4, 2);
  for (let r = 0; r < 3; r++) for (const m of ['punch', 'punch', 'kick', 'finisher', 'sprintAttack', 'airAttack'] as const) {
    for (const e of t) if (e.alive && !s.isHeld(e)) { e.position.set((t.indexOf(e) - 1.5) * 0.8, 0, -1.8); e.velocity.set(0, 0, 0); }
    if (r === 0 || m !== 'airAttack') { p.teleport(V(0, 0, 0)); }
    s.move(m); adv(s, 0.35);
  }
  adv(s, 1.5);
  // grab & throw
  home(s); targets(s, 3, 10); s.clearProps(); s.placeProp('crate', 0, -1.2);
  s.move('grab'); adv(s, 0.4); s.move('throw'); adv(s, 2.5);
  home(s); s.clearProps(); targets(s, 2, 1.8);
  s.move('grab'); adv(s, 0.4); s.move('throw'); adv(s, 2);
  // movement
  home(s); targets(s, 4, 3);
  s.move('jump'); adv(s, 0.3); s.move('jump'); adv(s, 1.5);
  s.move('land'); adv(s, 0.5);
  s.move('dodge'); adv(s, 1.2);
  s.press('sprint'); s.setMove(0, 1); for (let i = 0; i < 6; i++) { s.move('sprint'); adv(s, 0.4); } s.setMove(0, 0); s.release('sprint');
  // getting hurt
  home(s); t = targets(s, 4, 3);
  s.hurtPlayer(8, t[0]); adv(s, 0.5);
  const far = s.spawnTargets(1, { distance: 20, healthMult: 100 })[0];
  s.hurtPlayer(8, far); adv(s, 5);
  p.health = p.maxHealth * 0.25; s.hurtPlayer(8, t[0]); adv(s, 1);
  s.hurtPlayer(5, t[0]); adv(s, 1);
  // kills, day and night, lingering
  for (const h of [23, 12]) {
    s.ctx.render.setTimeOfDay(h); home(s);
    t = targets(s, 5, 6, 0.5);
    for (let i = 0; i < 8; i++) { const e = t.find((x) => x.alive); if (!e) break; s.aimAt(e); if (base) s.cast(base.id, 0.5); adv(s, 0.5); }
    for (const e of t) if (e.alive) { s.ctx.combat.damage(e, { amount: 1e9, type: def.damageType, source: p, powerId: def.id, tags: [] }); adv(s, 0.4); }
    castAll(s, def, 1.2);
    targets(s, 4, 5); adv(s, 6);
  }
}

function closure(def: PowerDef, n: TalentNode, out = new Set<string>()) {
  if (out.has(n.id)) return out;
  for (const r of n.requires ?? []) { const d = def.talents.find((x) => x.id === r); check(d, `${n.id} requires missing ${r}`); if (d) closure(def, d, out); }
  out.add(n.id); return out;
}
function leakCheck(s: Stub, label: string, before: ReturnType<Stub['live']>) {
  s.setLoadout(null); adv(s, 0.2);
  const l = s.live();
  check(l.overrides.length === before.overrides.length, `${label} leaked overrides ${l.overrides}`);
  check(l.kitModifiers.length === before.kitModifiers.length, `${label} leaked kit modifiers`);
  check(l.combatModifiers === before.combatModifiers, `${label} leaked combat modifiers`);
  check(l.listeners === before.listeners, `${label} leaked listeners ${l.listeners - before.listeners}`);
  check(l.lights === 0, `${label} leaked ${l.lights} lights`);
  check(l.loops === 0, `${label} leaked loops`);
  check(s.ctx.entities.all().every((e: Entity) => e === s.ctx.player || !s.isHeld(e)), `${label} left entities held`);
}
const guard = (label: string, fn: () => void) => { try { fn(); } catch (e) { fails++; console.log('  FAIL', label, (e as Error).stack); } };

for (const def of pack.powers) {
  if (filter && !filter.startsWith(def.id) && !def.id.startsWith(filter)) continue;
  console.log(`== ${def.name}: ${def.abilities.length} actives, ${def.talents.length} talents`);
  const cost = def.talents.reduce((a, t) => a + t.maxRank, 0);
  check(cost === 40, `tree cost ${cost}`);
  check(def.abilities.length >= 3 && def.abilities.length <= 5, 'active count');
  check(new Set(def.talents.map((t) => t.id)).size === def.talents.length, 'duplicate ids');
  for (const t of def.talents) if (!t.grants) check(t.enhances && (['melee', 'throw', 'jump', 'dodge', 'sprint', 'defense', 'passive'].includes(t.enhances) || def.abilities.some((a) => a.id === t.enhances)), `${t.id} enhances=${t.enhances}`);
  for (const a of def.abilities) if (a.kind !== 'instant') check(a.maxDuration, `${a.id} lacks maxDuration`);
  for (const a of def.abilities) if (a.id !== def.baseAbility) check(def.talents.some((t) => t.grants === a.id), `${a.id} not granted`);
  const s = createStub({ pack, quality: 'low' });
  s.setLoadout(null); const before = s.live();

  // learn the whole tree legally
  s.setLoadout(def.id, [], 60); s.ctx.game.state.talentPoints = 60;
  for (let i = 0; i < 45; i++) for (const t of def.talents) if (s.ctx.powers.canLearn(t.id)) s.ctx.powers.learn(t.id);
  check(s.ctx.powers.invested(def.id) === 40, `only ${s.ctx.powers.invested(def.id)} learnable`);

  for (const a of def.abilities) guard(a.id, () => {
    s.reset(); s.maxOut(def.id, 40); s.cfg.godMode = true; home(s); targets(s, 5, 10); s.clearLog();
    check(s.cast(a.id, 1.5), `${a.id} refused`); adv(s, 2); if (s.isActive(a.id)) s.endCast(a.id); adv(s, 8);
    const dmg = s.total('damage');
    console.log(`  ${a.id.padEnd(24)} damage=${dmg.toFixed(0)} impacts=${s.count('impact')} statuses=${s.count('status')}`);
    check(dmg > 0 || s.count('status') > 0, `${a.id} did nothing`);
  });

  const missing: string[] = [];
  for (const t of def.talents) {
    if (filter.includes('.') && t.id !== filter) continue;
    guard(t.id, () => {
      s.reset(); s.setLoadout(def.id, [...closure(def, t)], 30);
      const k = kit(s, def.id), id = t.id.split('.')[1];
      scenario(s, def);
      if (!k.procs[id]) missing.push(t.id);
      leakCheck(s, t.id, before);
    });
  }
  check(!missing.length, `never triggered: ${missing.join(', ')}`);
  console.log(`  talents triggered: ${def.talents.length - missing.length}/${def.talents.length}`);

  guard('max', () => {
    s.reset(); s.maxOut(def.id, 60); scenario(s, def);
    // dispose mid-cast
    for (const a of def.abilities) { s.maxOut(def.id, 60); targets(s, 4, 8); s.cast(a.id, 3); adv(s, 0.7); leakCheck(s, `${a.id} (interrupted)`, before); }
  });
  guard('preview', () => {
    s.reset(); const f = getVfx(s.ctx); f.clear(); f.update(0.03);
    const n0 = f.stats.emitted + f.stats.shells;
    check(s.startPreview(def.id), 'no preview');
    for (let i = 0; i < 400; i++) { s.step(1 / 30); f.sync(1 / 30); }
    check(f.stats.emitted + f.stats.shells > n0, 'preview drew nothing');
    s.stopPreview(); f.update(0.03);
    check(f.active === 0 && f.freeRun === 0, `preview leaked ${f.active} fx`);
  });
}
if (!filter || filter.startsWith('syn')) for (const sy of pack.synergies) guard(sy.id, () => {
  const s = createStub({ pack, quality: 'low' }); s.setLoadout(null); const before = s.live();
  s.preset(sy.powers[0], 20, 40); s.forceSynergy(sy.id); s.cfg.godMode = true;
  home(s); targets(s, 6, 12); s.clearLog();
  check(s.cast(sy.ability!.id), `${sy.id} refused`); adv(s, 10);
  console.log(`  ${sy.id.padEnd(24)} damage=${s.total('damage').toFixed(0)} impacts=${s.count('impact')}`);
  check(s.total('damage') > 0, `${sy.id} did nothing`);
  s.cast(sy.ability!.id); adv(s, 1); leakCheck(s, sy.id, before);
});
console.log(fails ? `${fails} FAILED` : 'ALL PASSED');
(globalThis as any).process.exitCode = fails ? 1 : 0;
