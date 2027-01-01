// Scripted checks that run inside the full game. See live.mjs.
import * as THREE from 'three';
import type { GameContext, PowerId } from '@/contracts';
import { makeRng } from '@/core/util';
import { preload } from '@/monsters/monster';
import { Bot } from './bot';

const g = (window as any).__game, ctx: GameContext = g.ctx, game: any = ctx.game, m: any = ctx.missions, p: any = ctx.player;
const DT = 1 / 30;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (n = 1) => g.step(n, DT, false);
const seedAll = (s: number) => { ctx.rand = makeRng(s * 7919); Math.random = makeRng(s * 104729); };

async function begin(power: PowerId, seed: number) {
  for (let i = 0; !m.loaded && i < 300; i++) await wait(100);
  await Promise.all(['hound', 'stalker'].map((k) => preload(k)));
  seedAll(seed);
  ctx.params.set('offer', power);
  game.forcedUsed = false;
  game.startDebug({ level: 1, powers: [] });
  g.rig.yaw = p.yaw = (ctx.world as any).startYaw ?? 0; g.rig.pitch = -0.12;
  game.choosePower(power);
  step(10);
}

export async function freeze() {
  await begin('ice', 1);
  m.reset();
  const mon: any = ctx.monsters;
  mon.passive = true;
  const log = ['Level 1 hero with Ice Control fires Frost Lances at a level 1 Spineback Hound'];
  // Find a clear line from the start point.
  const o = p.position.clone().setY(p.position.y + 1);
  let yaw = g.rig.yaw;
  for (let i = 0; i < 16; i++) { const y = g.rig.yaw + i * 0.4; const d = new THREE.Vector3(-Math.sin(y), 0, -Math.cos(y)); const q = o.clone().addScaledVector(d, 10); if (!ctx.world.raycast(o, d, 14) && !ctx.world.isWater(q.x, q.z)) { yaw = y; break; } }
  g.rig.yaw = p.yaw = yaw;
  const h = mon.spawn('hound', p.position.clone().add(new THREE.Vector3(-Math.sin(yaw) * 10, 0, -Math.cos(yaw) * 10)), { level: 1 });
  log.push(`  ${h.name} spawned with ${h.maxHealth} health`);
  const aim = () => { const t = h.position.clone().setY(h.position.y + h.height * 0.55).sub(ctx.camera.position); g.rig.yaw = Math.atan2(-t.x, -t.z); g.rig.pitch = Math.atan2(t.y, Math.hypot(t.x, t.z)); };
  for (let i = 0; i < 10; i++) { aim(); step(); }
  const slot = ctx.powers.slots().find((s) => s.ability?.id === 'ice.lance')!.slot;
  for (let i = 1; i <= 2; i++) {
    aim(); step();
    g.input.press(slot); step(); g.input.release(slot);
    step(18);
    const state = !h.alive ? 'dead' : h.statuses.has('freeze') ? 'FROZEN' : h.statuses.has('chill') ? 'chilled' : 'unaffected';
    log.push(`  Frost Lance ${i}: ${h.name} has ${Math.round(h.health)}/${h.maxHealth} health and is ${state}`);
  }
  mon.passive = false;
  return log;
}

export async function opening(power: PowerId, seed: number) {
  await begin(power, seed);
  for (let i = 0; !m.main && i < 400; i++) step();
  const act = m.main;
  if (!act) throw new Error('opening fight did not start');
  const seen = new Set(act.mobs);
  let taken = 0, low = 100, t = 0;
  const off = ctx.events.on('entity:damaged', (e) => { if (e.target === p) taken += (e.dealt / p.maxHealth) * 100; });
  const bot = new Bot(g, seed);
  while (act.state === 'run' && p.alive && t < 150) {
    for (const e of act.mobs) seen.add(e);
    bot.update(DT); step(); t += DT;
    low = Math.min(low, (p.health / p.maxHealth) * 100);
    if (Math.round(t * 30) % 150 === 0) await wait(0);
  }
  bot.dispose(); off();
  return { won: act.state === 'won', dead: !p.alive, time: t, low: Math.round(low), taken: Math.round(taken), foes: seen.size };
}

const metalAt = (at: THREE.Vector3) => ctx.props.query(at, 16).filter((q) => q.surface === 'metal').length;
const settle = async () => { for (let i = 0; i < 12; i++) { step(6); await wait(40); } };
const chosen = new Map<number, { at: THREE.Vector3; from: THREE.Vector3; metal: number }>();

/** A street spot near the start with a few metal objects around it, reused for every case. */
async function streetSpot(seed: number) {
  const had = chosen.get(seed); if (had) return had;
  const o = ctx.world.startPoint.clone();
  const r = makeRng(seed * 31 + 5);
  const spots: { at: THREE.Vector3; from: THREE.Vector3; metal: number }[] = [];
  for (let i = 0; i < 80 && spots.length < 12; i++) {
    const a = r() * 6.28, d = 30 + r() * 120;
    const at = ctx.world.randomStreetPoint(o.clone().add(new THREE.Vector3(Math.cos(a) * d, 0, Math.sin(a) * d)), 20);
    if (!at || ctx.world.isWater(at.x, at.z)) continue;
    for (let k = 0; k < 12; k++) {
      const y = k * 0.5236, dir = new THREE.Vector3(Math.cos(y), 0, Math.sin(y));
      const from = at.clone().addScaledVector(dir, 14); from.y = ctx.world.floorHeight(from.x, from.z, at.y + 2);
      if (Math.abs(from.y - at.y) > 2.5 || ctx.world.isWater(from.x, from.z)) continue;
      const eye = at.clone().setY(at.y + 1.5), to = from.clone().setY(from.y + 1.5).sub(eye), len = to.length();
      if (ctx.world.raycast(eye, to.normalize(), len + 4)) continue;
      spots.push({ at: at.clone(), from, metal: 0 });
      break;
    }
  }
  let best = spots[0] ?? { at: o.clone().add(new THREE.Vector3(0, 0, -14)), from: o, metal: 0 };
  for (const s of spots) {
    p.teleport(s.from.clone()); await settle();
    s.metal = metalAt(s.at);
    if (s.metal > best.metal) best = s;
    if (s.metal >= 4) { best = s; break; }
  }
  chosen.set(seed, best);
  return best;
}

/** Fire basic attacks at a pack of four Spineback Hounds on a city street until they are all down. */
export async function pack(level: number, talents: string[], seed: number) {
  for (let i = 0; !m.loaded && i < 300; i++) await wait(100);
  await preload('hound');
  seedAll(seed);
  ctx.params.set('spend', '0');
  game.startDebug({ level, powers: ['lightning'] });
  m.reset();
  const mon: any = ctx.monsters, pw: any = ctx.powers;
  mon.despawn(); mon.passive = true;
  game.addXp = () => {};
  const names = talents.map((t) => { const id = 'lightning.' + t; if (!pw.learn(id)) throw new Error('cannot learn ' + id); return pw.defs.get('lightning').talents.find((n: any) => n.id === id).name; });
  const s = await streetSpot(seed);
  p.teleport(s.from.clone()); game.graceT = 0; p.invulnerable = false;
  await settle();
  const fwd = s.at.clone().sub(s.from).setY(0).normalize(), side = new THREE.Vector3(-fwd.z, 0, fwd.x);
  const list: any[] = [[0, 0], [2.5, 1], [-2.5, 1.5], [0.5, 3.5]].map(([x, z]) => mon.spawn('hound', s.at.clone().addScaledVector(side, x).addScaledVector(fwd, z), { level, group: 'pack' }));
  const aim = (h: any) => { const t = h.position.clone().setY(h.position.y + h.height * 0.55).sub(ctx.camera.position); g.rig.yaw = Math.atan2(-t.x, -t.z); g.rig.pitch = Math.atan2(t.y, Math.hypot(t.x, t.z)); };
  for (let i = 0; i < 15; i++) { aim(list[0]); step(); }
  const slot = ctx.powers.slots().find((q) => q.ability?.id === 'lightning.bolt')!.slot;
  let shots = 0, first = 0;
  while (shots < 40 && list.some((h) => h.alive)) {
    const h = list.find((x) => x.alive);
    for (let i = 0; i < 4; i++) { aim(h); step(); }
    g.input.press(slot); step(); g.input.release(slot); shots++;
    step(14);
    if (!first && list.some((x) => !x.alive)) first = shots;
  }
  mon.passive = false; mon.despawn();
  return { names, shots, first, hp: list[0].maxHealth };
}

/** Start a hero with one power. `levelTo` then walks them up. */
export async function unlockStart() {
  await begin('strength', 3);
  m.reset();
  ctx.monsters.despawn();
}

/** Gain XP one level at a time until `level` or until a power is offered. */
export async function levelTo(level: number) {
  const name = (id: PowerId) => ctx.powers.defs.get(id)!.name;
  while (game.state.level < level && game.state.phase === 'playing') {
    game.addXp(game.state.xpToNext - game.state.xp, 'Test');
    for (let i = 0; i < (game.state.pendingPicks ? 300 : 3) && game.state.phase === 'playing'; i++) step();
  }
  if (game.state.phase !== 'powerSelect') return { offered: false, line: `Level ${game.state.level}: no new power offered (holding ${ctx.powers.owned().map(name).join(', ')})` };
  for (let i = 0; i < 45; i++) { step(); await wait(10); }
  const head = document.querySelector('.sel-head h1')?.textContent ?? '';
  const cards = [...document.querySelectorAll('.sel-cards .card-t b')].map((c) => c.textContent);
  return { offered: true, level: game.state.level, line: `Level ${game.state.level}: offered "${head}": ${cards.join(', ')}` };
}

export async function unlockChosen() {
  const had = ctx.powers.owned().length;
  for (let i = 0; i < 400 && (ctx.powers.owned().length === had || game.state.phase !== 'playing'); i++) { step(); await wait(50); }
  return `  Now holding: ${ctx.powers.owned().map((id) => ctx.powers.defs.get(id)!.name).join(', ')}`;
}

// ---------- buying a synergy ----------
const synDef = () => ctx.powers.synergies.find((s) => s.id === 'syn.thermalShock')!;
const txt = (sel: string) => [...(document.querySelector(sel)?.querySelectorAll('small,h1,h2,p') ?? [])].map((e) => e.textContent).join(' / ');

/** Level a Fire hero to 10 and bring up the second pick with Ice on offer. */
export async function synStart() {
  await begin('fire', 3);
  m.reset(); ctx.monsters.despawn();
  while (game.state.level < 10) { game.addXp(game.state.xpToNext - game.state.xp, 'Test'); game.offer = ['ice', 'flight', 'earth', 'speed']; }
  for (let i = 0; i < 300 && game.state.phase === 'playing'; i++) step();
  for (let i = 0; i < 45; i++) { step(); await wait(10); }
  return `Level ${game.state.level}: offered "${document.querySelector('.sel-head h1')?.textContent}"`;
}

/** Step until the HUD announces something about synergies. */
export async function synNotice() {
  for (let i = 0; i < 200; i++) { step(3); await wait(50); const t = txt('.banner'); if (/synerg/i.test(t)) return `HUD banner: ${t}`; }
  return 'HUD banner: nothing about synergies';
}

/** Describe the synergy and press its key at a passive monster. */
export async function synState() {
  const s = synDef(), pw: any = ctx.powers, mon: any = ctx.monsters;
  const on = pw.activeSynergies().some((a: any) => a.id === s.id);
  const slot = ctx.powers.slots().find((q) => q.slot === 'synergy1')!;
  game.graceT = 0; p.invulnerable = false;
  const yaw = g.rig.yaw;
  mon.passive = true;
  const h = mon.spawn('hound', p.position.clone().add(new THREE.Vector3(-Math.sin(yaw) * 10, 0, -Math.cos(yaw) * 10)), { level: 10 });
  h.maxHealth = h.health = 1e6;
  const aim = () => { const t = h.position.clone().setY(h.position.y + 0.5).sub(ctx.camera.position); g.rig.yaw = Math.atan2(-t.x, -t.z); g.rig.pitch = Math.atan2(t.y, Math.hypot(t.x, t.z)); };
  for (let i = 0; i < 10; i++) { aim(); step(); }
  let cast = false, dealt = 0;
  const offs = [ctx.events.on('ability:cast', (e) => { if (e.abilityId === s.ability?.id) cast = true; }), ctx.events.on('entity:damaged', (e) => { if (e.target === h) dealt += e.dealt; })];
  p.energy = p.maxEnergy;
  g.input.press('synergy1'); step(); g.input.release('synergy1');
  step(90);
  offs.forEach((o) => o());
  mon.despawn(); mon.passive = false;
  return [`  ${s.name}: ${on ? 'ACTIVE' : 'inactive'}   talent points left: ${game.state.talentPoints}   synergy slot ${pw.bindings.label('synergy1')}: ${slot.ability?.name ?? 'empty'}`,
    `  Pressing ${pw.bindings.label('synergy1')}: ${cast ? `${s.name} fired and dealt ${Math.round(dealt)} damage` : 'nothing happened'}`];
}

export function synInvest() {
  const pw: any = ctx.powers;
  for (const id of pw.owned()) for (let i = 0; i < 3; i++) pw.learn(pw.defs.get(id).talents.find((n: any) => pw.canLearn(n.id)).id);
  return 'Spent 3 talent points in each power\'s tree';
}

export async function synBoard() {
  step(3);
  const tab = document.querySelector<HTMLElement>('.t-tab.syn')!;
  if (!tab.classList.contains('on')) tab.click();
  step(3);
  const card = document.querySelector('.t-syn .syncard')!;
  const buy = card.querySelector<HTMLButtonElement>('[data-a=buysyn]');
  return { buy: !!buy, line: `Talent screen: ${card.querySelector('h3')?.textContent} is "${card.querySelector('.state')?.textContent}"${buy ? `, button "${[...buy.children].map((c) => c.textContent).join(', ')}"` : ', no way to spend a point on it'}` };
}
