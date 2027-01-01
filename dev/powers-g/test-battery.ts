import * as THREE from 'three';
import { powerScale, type BaseMove, type PowerDef, type PowerPack, type SynergyDef } from '@/contracts';
import { talentLog } from '@/powers/g/core';
import { getFx } from '@/powers/g/vfx/fx';
import { syncSynFx } from '@/powers/f/syn/kit';
import { createStubs, type Stubs } from './stubs';

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const MOVES: BaseMove[] = ['punch', 'punch', 'kick', 'finisher', 'sprintAttack', 'airAttack'];

export function makeStubs(pack: PowerPack) {
  const s = createStubs({ pack, quality: 'low', updateFx: (ctx, dt) => { getFx(ctx).sync(dt); syncSynFx(ctx, dt); } });
  s.config.freeCasts = true;
  return s;
}
const adv = (s: Stubs, t: number) => s.advance(t, 1 / 20);

function arena(s: Stubs, ox = 0) {
  s.clear();
  const pl = s.ctx.player; pl.teleport(V(ox, 0, 0));
  const hp = 400 * powerScale(pl.level);
  const tank = s.spawnMonster(V(ox, 0, -8), { health: hp });
  const near = s.spawnMonster(V(ox + 0.5, 0, -1.8), { health: hp });
  const group = [tank, near];
  for (let i = 0; i < 6; i++) group.push(s.spawnMonster(V(ox + Math.cos(i) * 4, 0, -9 + Math.sin(i) * 4), { health: hp }));
  group.push(s.spawnMonster(V(ox + 3, 6, -10), { health: hp, flying: true }));
  group.push(s.spawnMonster(V(ox - 3, 0, -12), { health: hp, elite: true }));
  s.spawnProp('car', V(ox + 5, 0.75, -6)); s.spawnProp('lamppost', V(ox - 5, 3, -7)); s.spawnProp('car', V(ox - 2, 0.75, -14));
  s.spawnProp('crate', V(ox + 1.2, 0.45, -0.5)); s.spawnProp('bin', V(ox - 1.2, 0.5, 0.5));
  s.setAim(tank);
  return { tank, near, group };
}

/** Runs a broad sequence of player actions. Stops early when done() is true. */
export function battery(s: Stubs, abilities: string[], done: () => boolean = () => false) {
  const { ctx } = s; const pl = ctx.player;
  const hurt = (src: any, frac: number, tags = ['melee']) => ctx.combat.damage(pl, { amount: pl.maxHealth * frac, type: 'physical', source: src, tags });
  const phases: (() => void)[] = [];
  for (const id of abilities) phases.push(() => {
    const a = arena(s);
    for (let i = 0; i < 6; i++) { s.cast(id, 2.5); adv(s, i < 4 ? 0.7 : 3); if (done()) return; }
    s.setAim(a.group[8]); s.cast(id, 1.5); adv(s, 2); s.stop(id);
    s.setAim(V(6, 0, -15)); s.cast(id, 2.5); adv(s, 3);
    s.setAim(a.tank); for (const e of a.group) e.health = 1; s.cast(id, 1); adv(s, 4);
    s.stop(id); adv(s, 6);
  });
  phases.push(() => {
    const a = arena(s); s.setAim(a.near);
    for (let r = 0; r < 3; r++) for (const [i, m] of MOVES.entries()) { s.move(m, { step: i, target: a.near }); adv(s, 0.35); }
    a.near.health = 1; s.move('finisher', { target: a.near }); adv(s, 2);
  });
  phases.push(() => {
    arena(s);
    for (let i = 0; i < 2; i++) { s.move('grab'); adv(s, 1.5); s.move('throw'); adv(s, 3); }
    const e = s.spawnMonster(V(0, 0, -1.5), { health: 400 * powerScale(pl.level) });
    s.move('grab', { target: e }); adv(s, 1); s.move('throw'); adv(s, 3);
  });
  phases.push(() => {
    arena(s);
    s.move('dodge'); adv(s, 1); s.move('jump'); adv(s, 0.3);
    s.input.set('jump', true); adv(s, 0.1); s.input.set('jump', false); adv(s, 0.2);
    s.input.set('jump', true); adv(s, 1.5); s.input.set('jump', false); adv(s, 2);
    pl.teleport(V(0, 30, 0)); adv(s, 3);
    s.input.set('forward', true); s.input.set('sprint', true); adv(s, 4);
    s.input.clear(); adv(s, 1);
  });
  phases.push(() => {
    const a = arena(s);
    for (const id of abilities) { s.cast(id, 2); adv(s, 0.5); hurt(a.near, 0.05); hurt(a.tank, 0.05, ['projectile']); adv(s, 2); }
    for (let i = 0; i < 8; i++) { hurt(a.near, 0.08); adv(s, 0.6); hurt(a.tank, 0.04, ['projectile']); adv(s, 0.4); if (pl.health < pl.maxHealth * 0.3) break; }
    pl.health = pl.maxHealth * 0.2; hurt(a.near, 0.05); adv(s, 2);
    pl.health = pl.maxHealth * 0.1; for (let i = 0; i < 3; i++) { hurt(a.near, 0.5); adv(s, 0.5); } adv(s, 3);
    if (!pl.alive) s.respawn();
    adv(s, 8);
  });
  phases.push(() => {
    const a = arena(s);
    for (const e of a.group) { e.health = 1; }
    for (const id of abilities) { s.cast(id, 1); adv(s, 1.5); }
    for (let i = 0; i < 6; i++) { const e = s.spawnMonster(V(i - 3, 0, -6)); s.setAim(e); for (const id of abilities) s.cast(id, 0.5); adv(s, 1); if (e.alive) ctx.combat.damage(e, { amount: 1e9, type: 'physical', source: pl }); }
    adv(s, 5);
  });
  phases.push(() => { // water
    const a = arena(s, 50);
    for (const id of abilities) { s.cast(id, 1.5); adv(s, 2); }
    s.move('finisher', { target: a.near }); s.move('dodge'); adv(s, 1);
    s.input.set('forward', true); s.input.set('sprint', true); adv(s, 2); s.input.clear(); adv(s, 3);
  });
  phases.push(() => { // lone flyer
    s.clear(); pl.teleport(V(0, 0, 0)); const e = s.spawnMonster(V(0, 8, -12), { health: 400 * powerScale(pl.level), flying: true }); s.setAim(e);
    for (const id of abilities) { s.cast(id, 1); adv(s, 1.5); }
  });
  phases.push(() => { // empty-handed grab
    arena(s); pl.teleport(V(0, 0, 6));
    s.move('grab'); adv(s, 0.5); s.move('throw'); adv(s, 3);
  });
  phases.push(() => { // skate into the air
    arena(s); s.input.set('forward', true); s.input.set('sprint', true); adv(s, 1);
    s.input.set('jump', true); adv(s, 2.5); s.input.set('jump', false); adv(s, 0.3); s.move('airAttack'); adv(s, 2); s.input.clear(); adv(s, 1);
  });
  phases.push(() => { // freeze then strike
    const a = arena(s); s.setAim(a.near);
    for (let r = 0; r < 8; r++) { for (const id of abilities.slice(-1)) s.cast(id, 1); adv(s, 0.5); s.move('punch', { target: a.near }); adv(s, 0.3); }
    for (const id of abilities) { s.cast(id, 2); adv(s, 12); }
  });
  phases.push(() => { arena(s); ctx.destruction.impact({ point: V(5, 1, -6), radius: 4, power: 60, type: 'electric', byPlayer: true }); adv(s, 15); });
  for (const p of phases) { p(); if (done()) return; }
}

function closure(def: PowerDef, id: string, out: Record<string, number> = {}) {
  out[id] = 1;
  for (const r of def.talents.find((t) => t.id === id)?.requires ?? []) closure(def, r, out);
  return out;
}

export function checkTree(def: PowerDef): string[] {
  const errs: string[] = [];
  const cost = def.talents.reduce((a, t) => a + t.maxRank, 0);
  if (cost !== 40) errs.push(`${def.id}: tree costs ${cost}`);
  if (def.abilities.length < 3 || def.abilities.length > 5) errs.push(`${def.id}: ${def.abilities.length} actives`);
  const ids = new Set(def.talents.map((t) => t.id));
  if (ids.size !== def.talents.length) errs.push('duplicate talent ids');
  const cells = new Set<string>();
  for (const t of def.talents) {
    for (const r of t.requires ?? []) if (!ids.has(r)) errs.push(`${t.id} requires missing ${r}`);
    const c = `${t.branch}/${t.tier}/${t.col}`; if (cells.has(c)) errs.push(`cell clash ${c}`); cells.add(c);
  }
  for (const t of def.talents) {
    if (!t.grants && !t.enhances) errs.push(`${t.id} has no enhances`);
    if (t.enhances?.includes('.') && !def.abilities.some((a) => a.id === t.enhances)) errs.push(`${t.id} enhances unknown ${t.enhances}`);
  }
  for (const a of def.abilities) if ((a.kind === 'hold' || a.kind === 'charge') && !a.maxDuration) errs.push(`${a.id} has no maxDuration`);
  for (const a of def.abilities) if (a.id !== def.baseAbility && !def.talents.some((t) => t.grants === a.id)) errs.push(`${a.id} never granted`);
  return errs;
}

export function testPower(def: PowerDef, log: (m: string) => void = console.log, only?: string) {
  const errs = checkTree(def);
  const s = makeStubs({ powers: [def], synergies: [] });
  const base = s.hooks();
  const granted = (r: Record<string, number>) => def.abilities.filter((a) => a.id === def.baseAbility || def.talents.some((t) => t.grants === a.id && r[t.id])).map((a) => a.id);
  for (const a of def.abilities) {
    s.setLoadout([def.id], {}, 10); const ar = arena(s); s.resetStats();
    const fx0 = getFx(s.ctx).spawned;
    if (!s.cast(a.id, 2)) errs.push(`${a.id} refused`);
    adv(s, 8); s.stop(a.id); adv(s, 2);
    const dealt = ar.group.reduce((x, e) => x + e.damageTaken, 0) / powerScale(10);
    log(`ability ${a.id}: dmg=${dealt.toFixed(0)} impacts=${s.stats.impact} fx=${getFx(s.ctx).spawned - fx0}`);
    if (getFx(s.ctx).spawned === fx0) errs.push(`${a.id} no fx`);
  }
  for (const t of def.talents) {
    if (only && !t.id.includes(only)) continue;
    const r = closure(def, t.id);
    delete talentLog[t.id];
    try {
      s.clear(); s.setLoadout([def.id], r, 30);
      const g = t.grants; const order = granted(r).sort((a, b) => (a === g ? -1 : b === g ? 1 : 0));
      // try the most recently granted first
      battery(s, g ? order : [...order].reverse(), () => (talentLog[t.id] ?? 0) > 0);
      if (!talentLog[t.id]) errs.push(`${t.id} never fired`);
    } catch (e: any) { errs.push(`${t.id} threw ${e?.stack ?? e}`); }
  }
  try {
    const all = Object.fromEntries(def.talents.map((t) => [t.id, 1]));
    s.clear(); s.setLoadout([def.id], all, 60); s.resetStats();
    battery(s, def.abilities.map((a) => a.id));
    log(`${def.id} full tree: impacts=${s.stats.impact} kills=${s.stats.kills}`);
    if (!s.stats.impact) errs.push('no destruction');
  } catch (e: any) { errs.push(`full tree threw ${e?.stack ?? e}`); }
  s.clear(); s.setLoadout([], {}, 1); adv(s, 30);
  const h = s.hooks();
  for (const k of ['modifiers', 'kitModifiers', 'overrides', 'listeners', 'lights', 'destructionHandlers'] as const) if (h[k] > base[k]) errs.push(`leak ${k}: ${h[k] - base[k]}`);
  if (def.preview) { const stop = def.preview(s.ctx, V(0, 0, 0)); adv(s, 12); stop(); adv(s, 1); } else errs.push('no preview');
  return errs;
}

export function testSynergy(syn: SynergyDef, powers: PowerDef[], log: (m: string) => void = console.log) {
  const errs: string[] = [];
  const s = makeStubs({ powers, synergies: [syn] });
  const base = s.hooks();
  try {
    s.setLoadout(syn.powers, s.autoRanks(syn.powers, 20), 40);
    if (!s.ctx.powers.activeSynergies().length) errs.push(`${syn.id} inactive`);
    const a = arena(s); s.resetStats(); const fx0 = getFx(s.ctx).spawned;
    if (syn.ability) { if (!s.cast(syn.ability.id, 2.5)) errs.push(`${syn.id} refused`); adv(s, 12); s.stop(syn.ability.id); adv(s, 3); }
    else battery(s, powers.filter((p) => syn.powers.includes(p.id)).map((p) => p.baseAbility).filter(Boolean));
    const dealt = a.group.reduce((x, e) => x + e.damageTaken, 0) / powerScale(40);
    log(`synergy ${syn.id}: dmg=${dealt.toFixed(0)} impacts=${s.stats.impact} fx=${getFx(s.ctx).spawned - fx0}`);
    if (syn.ability && dealt <= 0) errs.push(`${syn.id} dealt no damage`);
    if (syn.ability && !s.stats.impact) errs.push(`${syn.id} no destruction`);
    s.clear(); s.setAim(V(0, 0, -20)); if (syn.ability) { s.cast(syn.ability.id, 1); adv(s, 0.5); }
  } catch (e: any) { errs.push(`${syn.id} threw ${e?.stack ?? e}`); }
  s.setLoadout([], {}, 1); s.clear(); adv(s, 30);
  const h = s.hooks();
  for (const k of ['modifiers', 'kitModifiers', 'overrides', 'listeners', 'lights'] as const) if (h[k] > base[k]) errs.push(`${syn.id} leak ${k}`);
  return errs;
}
