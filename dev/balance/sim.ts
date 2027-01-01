// In-page driver: stages fights in the running game and steps it without drawing.
import * as THREE from 'three';
import * as contracts from '@/contracts';
import { powerScale, type Entity, type GameContext, type PowerId } from '@/contracts';
import { makeRng } from '@/core/util';
import { preload } from '@/monsters/monster';
import { ROSTER } from '@/monsters/roster';
import { ACT_XP, createActivity, type ActKind, type Activity } from '@/missions/activities';
import { CHAPTERS } from '@/missions/story';
import * as progression from '@/game/progression';
import { killReward, killsPerLevel, xpToNext } from '@/game/progression';
import { Bot } from './bot';
import { barFor, isBasic, campaignBuild, evenBuild, payFor, ranksFor, soloBuild, type Build } from './builds';

const g = (window as any).__game;
const ctx: GameContext = g.ctx;
const pw: any = ctx.powers, game: any = ctx.game, p: any = ctx.player, mon: any = ctx.monsters;
const DT = 1 / 30;
// Older checkouts measured with this harness keep the budget inline.
const packBudget = (l: number): number => mon.packBudget?.(l) ?? 3 + Math.min(4, l / 10);
// Older checkouts measured with this harness unlock synergies for free.
const synCost: number = (contracts as any).SYNERGY_COST ?? 0;
const GROUND = 5;
const tick = () => new Promise((r) => setTimeout(r, 0));
// Nothing is drawn, so drop pending buffer uploads and age lights the way a drawn frame would.
for (const C of [THREE.BufferAttribute, THREE.InterleavedBuffer] as any[]) C.prototype.addUpdateRange = function () {};
// Sky reflections are rebaked on the GPU whenever the weather shifts, which stalls long runs.
if (g.render.envRT) { g.render.envCam.update = () => {}; g.render.pmrem.fromCubemap = () => g.render.envRT; }
const step = (n = 1) => { g.step(n, DT, false); g.render.lights?.update?.(DT * n, ctx.camera.position, 1); };

export interface Job {
  kind: 'group' | 'elite' | 'boss' | 'opening' | 'dummy' | 'synergy' | 'activity' | 'freeze' | 'pack' | 'hits' | 'growth';
  power: PowerId; level: number; seed: number;
  build?: 'solo' | 'campaign' | 'even'; powers?: PowerId[];
  boss?: string; syn?: string; off?: boolean; act?: ActKind; ch?: number; stepIdx?: number;
  limit?: number; spend?: boolean; talents?: string[];
}

function reseed(seed: number) {
  ctx.rand = makeRng(seed * 2654435761 >>> 0 || 1);
  Math.random = makeRng((seed * 40503 + 977) >>> 0);
}

/** Replace the stub world's geometry with an open, flat field so every fight starts alike. */
function flatten() {
  const w: any = ctx.world;
  w.bounds = { minX: -3000, maxX: 3000, minZ: -3000, maxZ: 3000 };
  w.groundHeight = () => GROUND; w.floorHeight = () => GROUND; w.isWater = () => false; w.surfaceAt = () => 'asphalt';
  w.collide = () => false;
  w.raycast = (o: THREE.Vector3, d: THREE.Vector3, max: number) => {
    if (d.y >= -1e-6) return null;
    const t = (GROUND - o.y) / d.y;
    return t >= 0 && t <= max ? { point: o.clone().addScaledVector(d, t), normal: new THREE.Vector3(0, 1, 0), dist: t, surface: 'asphalt' } : null;
  };
  w.buildings = undefined; w.districts = []; w.districtAt = () => null; w.roadsNear = () => [];
  w.randomStreetPoint = (c: THREE.Vector3, r: number) => { const a = ctx.rand() * 6.283, d = Math.sqrt(ctx.rand()) * r; return new THREE.Vector3(c.x + Math.cos(a) * d, GROUND, c.z + Math.sin(a) * d); };
  w.startPoint.set(0, GROUND, 0);
  ctx.city.density = 0;
  p.extraCollide = null;
}

let xp = 0;
const realAddXp = game.addXp.bind(game);
let liveXp = false;
game.addXp = (n: number, why: string) => { xp += n; if (liveXp) realAddXp(n, why); };

let rec: any = null;
const hpBefore = new Map<Entity, number>();
ctx.combat.addModifier((t, info) => { if (rec) hpBefore.set(t, t.health); return info; });
ctx.events.on('entity:damaged', ({ target, info, dealt }) => {
  if (!rec || dealt <= 0 || info.tags?.includes('bossDeath')) return;
  if (target === p) {
    rec.taken += dealt / p.maxHealth;
    const k = (info.abilityId ?? info.tags?.[0] ?? '?').replace(/^monster\.[^.]+\./, '');
    rec.hurtBy[k] = (rec.hurtBy[k] ?? 0) + dealt / p.maxHealth;
  } else if (target.team === 'monster' && info.source?.team !== 'monster') {
    const k = info.abilityId ?? `${info.powerId ?? 'none'}:${info.tags?.[0] ?? '?'}`;
    const v = Math.min(dealt, hpBefore.get(target) ?? dealt) / powerScale(p.level);
    rec.dealt += v; rec.by[k] = (rec.by[k] ?? 0) + v;
    if (rec.first < 0) rec.first = rec.t;
  }
});
ctx.events.on('status:applied', ({ target, status }) => { if (rec && status.id === 'freeze' && target.statuses.has('freeze')) rec.frozen.add(target.id); });
ctx.events.on('entity:killed', ({ target }) => { if (rec && target !== p && target.team === 'monster') rec.kills++; });

export async function init() {
  flatten();
  await Promise.all(ROSTER.map((d) => preload(d.kind).catch(() => {})));
  const m: any = ctx.missions;
  for (let i = 0; m && !m.loaded && i < 300; i++) await new Promise((r) => setTimeout(r, 100));
  const talents: Record<string, any[]> = {};
  for (const d of pw.defs.values()) talents[d.id] = d.talents.map((n: any) => ({ id: n.id, name: n.name, req: n.requires ?? [], pts: n.requiresPoints ?? 0, grants: n.grants }));
  return { talents, powers: [...pw.defs.keys()], synergies: pw.synergies.map((s: any) => ({ id: s.id, name: s.name, powers: s.powers, cost: synCost, active: !!s.ability })) };
}

function clearArena() {
  g.input.clear();
  g.kit.drop();
  ctx.monsters.despawn();
  for (const e of [...ctx.entities.all()]) if (e !== p) { e.alive = false; ctx.entities.remove(e); e.object?.removeFromParent(); }
  for (const o of ctx.props.query(new THREE.Vector3(0, GROUND, 0), 5000)) ctx.props.remove(o);
  (ctx.missions as any)?.reset();
}

/** A modest scattering of street clutter: a few bins and crates and two parked cars. */
function clutter(seed: number) {
  const r = makeRng(seed + 101);
  const put = (kind: string, x: number, z: number) => ctx.props.spawn(kind, new THREE.Vector3(x, GROUND + 1, z), 1);
  for (let i = 0; i < 8; i++) { const a = r() * 6.283, d = 5 + r() * 18; put(i % 2 ? 'crate' : 'bin', Math.cos(a) * d, -10 + Math.sin(a) * d); }
  put('car', -14, -8); put('car', 15, -22);
}

function setup(b: Build, seed: number, opts: { spend?: boolean; noSyn?: boolean; onlySyn?: string; talents?: string[] } = {}) {
  rec = null; liveXp = false;
  clearArena();
  reseed(seed);
  const m: any = ctx.missions;
  const start = m?.start;
  if (m) m.start = () => {};
  ctx.params.set('spend', '0');
  game.startDebug({ level: b.level, powers: b.powers });
  if (m) m.start = start;
  game.graceT = 0; p.invulnerable = false; p.iframes = 0; p.flying = false;
  p.teleport(new THREE.Vector3(0, GROUND, 0));
  g.rig.yaw = p.yaw = 0; g.rig.pitch = -0.12;
  const all = pw.synergies;
  if (opts.noSyn) pw.synergies = [];
  else if (opts.onlySyn) pw.synergies = all.filter((s: any) => s.id === opts.onlySyn);
  const planned = !opts.talents && opts.spend !== false;
  // A typical player buys every synergy on offer and pays for it out of the trees.
  const synergies: string[] = planned ? pw.synergies.filter((s: any) => s.powers.every((q: PowerId) => b.powers.includes(q))).map((s: any) => s.id) : [];
  const ranks = opts.talents ? Object.fromEntries(opts.talents.map((t) => [t, 1])) : planned ? ranksFor(pw.defs, payFor(b, synergies.length * synCost)) : {};
  pw.silently(() => {
    pw.restore({ owned: b.powers, ranks, synergies }, b.level);
    pw.restore({ owned: b.powers, ranks, synergies, slots: barFor(pw, b) }, b.level);
  });
  pw.synergies = all;
  pw.resetCooldowns();
  p.health = p.maxHealth; p.energy = p.maxEnergy; p.statuses.clear();
  mon.ambientSpawning = false; mon.passive = false;
  (ctx.render as any).setTimeOfDay?.(16); // the game holds at 4 PM
  clutter(seed);
  step(15);
  reseed(seed + 5000);
  xp = 0;
  rec = { t: 0, taken: 0, dealt: 0, by: {}, hurtBy: {}, first: -1, kills: 0, frozen: new Set(), low: 1, deaths: 0 };
}

/** Ordinary fights rarely start with every cooldown ready, so stagger them as in the middle of a session. */
function warmUp(seed: number) {
  const r = makeRng(seed * 31 + 7);
  for (const s of pw.slots()) {
    const a = s.ability; if (!a || a.cooldown < 3) continue;
    const left = a.cooldown * (a.cooldown >= 20 ? 0.5 + r() * 0.5 : r() * 0.8);
    pw.cds.set(a.id, { left, max: a.cooldown });
  }
}

/** Spawn as the game would, but with the same mix for every power so results compare fairly. */
function neutral<T>(fn: () => T): T {
  pw.owned = () => [];
  try { return fn(); } finally { delete pw.owned; }
}

const buildOf = (j: Job): Build => j.build === 'even' ? evenBuild(j.powers!, j.level) : j.build === 'campaign' ? campaignBuild(j.power, j.level) : soloBuild(j.power, j.level);
const foes = () => ctx.entities.all().filter((e) => e.alive && e.team === 'monster');
const round = (o: Record<string, number>, k = 1) => Object.fromEntries(Object.entries(o).sort((a, b) => b[1] - a[1]).slice(0, 12).map(([n, v]) => [n, +(v * k).toFixed(1)]));

/** Run the bot until `done`. With `sustain`, a lethal blow is counted as a death and the hero carries on at full health. */
async function fight(seed: number, limit: number, done: () => boolean, o: { sustain?: boolean; each?: (b: Bot) => void } = {}) {
  const bot = new Bot(g, seed);
  let off = () => {};
  if (o.sustain) {
    const take = p.takeDamage;
    p.takeDamage = (info: any) => {
      if (p.invulnerable || p.iframes > 0) return take.call(p, info);
      const hp = p.health;
      p.health = hp + 1e9;
      const d = take.call(p, info);
      p.health = hp - d;
      if (p.health <= 0) { rec.deaths++; p.health = p.maxHealth; rec.low = 0; }
      return d;
    };
    off = () => { delete p.takeDamage; };
  }
  let n = 0, dead = false;
  while (rec.t < limit && !done()) {
    o.each?.(bot);
    bot.update(DT);
    step();
    rec.t += DT;
    rec.low = Math.min(rec.low, p.health / p.maxHealth);
    if (!p.alive || game.state.phase === 'dead') { dead = true; rec.deaths++; rec.low = 0; break; }
    if (++n % 300 === 0) await tick();
  }
  off();
  bot.dispose();
  return { dead, casts: bot.casts };
}

function result(j: Job, extra: any = {}) {
  const r = rec; rec = null;
  return { ...j, time: +r.t.toFixed(1), taken: +(r.taken * 100).toFixed(1), low: +(r.low * 100).toFixed(0), deaths: r.deaths, dps: +(r.dealt / Math.max(1, r.t)).toFixed(1), kills: r.kills, frozen: r.frozen.size, xp: +(xp / Math.max(1, xpToNext(Math.min(59, j.level)))).toFixed(3), by: round(r.by), hurtBy: round(r.hurtBy, 100), ...extra };
}
const left = (list: Entity[]) => { const tot = list.reduce((s, e) => s + e.maxHealth, 0); return tot ? +(list.reduce((s, e) => s + (e.alive && e.team === 'monster' ? e.health : 0), 0) / tot).toFixed(3) : 0; };

export async function run(j: Job) {
  const b = buildOf(j);
  const at = new THREE.Vector3(0, GROUND, -22);
  switch (j.kind) {
    case 'group': case 'elite': {
      setup(b, j.seed, { spend: j.spend, noSyn: j.off });
      if (j.kind === 'group') warmUp(j.seed);
      let list: Entity[];
      if (j.kind === 'group') list = neutral(() => mon.spawnGroup(at, j.level, 3 + Math.min(4, j.level / 10), { group: 'sim', alert: true }));
      else {
        // Same creature for every power on a given seed.
        const pool = ROSTER.filter((d) => j.level >= d.min && j.level <= d.max && !d.fly).sort((x, y) => y.cost - x.cost).slice(0, 3);
        list = neutral(() => [mon.spawn(pool[j.seed % pool.length].kind, at, { level: j.level, elite: true, group: 'sim', alert: true }), ...mon.spawnGroup(at, j.level, 2, { group: 'sim', alert: true })]);
      }
      const kinds = list.map((e) => e.kind).join(',');
      const f = await fight(j.seed, j.limit ?? (j.kind === 'group' ? 90 : 120), () => !foes().length);
      return result(j, { won: !f.dead && !foes().length, left: left(list), kinds, casts: f.casts });
    }
    case 'pack': {
      // A roaming pack met on a furnished street with every cooldown ready.
      setup(b, j.seed, { spend: j.spend, talents: j.talents, noSyn: j.off });
      for (let i = 0; i < 6; i++) ctx.props.spawn(i % 2 ? 'car' : 'bin', new THREE.Vector3(i % 2 ? 7 : -7, GROUND + 1, -12 - i * 3), 1);
      const list: Entity[] = neutral(() => mon.spawnGroup(at, j.level, packBudget(j.level) + 0.5, { group: 'sim', alert: true }));
      const f = await fight(j.seed, j.limit ?? 60, () => !foes().length);
      return result(j, { won: !f.dead && !foes().length, left: left(list), kinds: list.map((e) => e.kind).join(','), casts: f.casts });
    }
    case 'growth': {
      // The same four monsters, with doubled health to steady the timing, at every level to check that leveling up makes the hero feel stronger.
      setup(b, j.seed, { spend: j.spend, talents: j.talents });
      const kinds = j.seed % 2 ? ['hound', 'hound', 'stalker', 'stalker'] : ['stalker', 'stalker', 'stalker', 'hound'];
      const list: Entity[] = kinds.map((k, i) => mon.spawn(k, new THREE.Vector3((i % 2) * 4 - 2, GROUND, -18 - (i >> 1) * 4), { level: j.level, group: 'sim', alert: true }));
      for (const e of list) { e.resist = {}; e.maxHealth = e.health = e.maxHealth * 2; }
      const f = await fight(j.seed, j.limit ?? 60, () => !foes().length, { sustain: true });
      return result(j, { won: !foes().length, left: left(list), kinds: kinds.join(','), casts: f.casts });
    }
    case 'hits': {
      // Basic attacks needed to drop one passive monster.
      setup(b, j.seed, { spend: j.spend, talents: j.talents });
      mon.passive = true;
      const kind = ['hound', 'stalker', 'tarantula', 'crab', 'werewolf', 'brute', 'ursine'].filter((k) => { const d = ROSTER.find((x) => x.kind === k)!; return j.level >= d.min && j.level <= d.max; });
      const e: any = mon.spawn(kind[j.seed % kind.length], new THREE.Vector3(0, GROUND, -10), { level: j.level });
      e.resist = {};
      const slot = pw.slots().find((s: any) => s.ability && isBasic(s.ability)) ?? pw.slots().find((s: any) => s.ability?.id === 'base.melee');
      const near = slot.ability.id === 'base.melee';
      let hits = 0, t = 0, first = -1;
      const aim = () => { const c = ctx.camera.position, d = e.position.clone().setY(e.position.y + e.height * 0.55).sub(c); g.rig.yaw = Math.atan2(-d.x, -d.z); g.rig.pitch = Math.atan2(d.y, Math.hypot(d.x, d.z)); };
      if (near) p.teleport(new THREE.Vector3(0, GROUND, -10 + e.radius + 1.3));
      for (let i = 0; i < 10; i++) { aim(); step(); }
      let wait = 0;
      while (e.alive && t < 20) {
        aim();
        if (near && e.position.distanceTo(p.position) > e.radius + 2.2) p.teleport(e.position.clone().setY(GROUND).add(new THREE.Vector3(0, 0, e.radius + 1.3)));
        if ((wait -= DT) <= 0) {
          const s = pw.slots().find((x: any) => x.slot === slot.slot);
          if (near) { g.input.press(slot.slot); step(); g.input.release(slot.slot); hits++; wait = 0.3; }
          else if (s.usable && pw.trigger(slot.slot)) { hits++; wait = 0.1; }
          if (first < 0 && hits) first = t;
        }
        step(); t += DT;
      }
      return result(j, { won: !e.alive, time: +t.toFixed(1), hits, kinds: e.kind, hp: Math.round(e.maxHealth / powerScale(j.level)) });
    }
    case 'boss': {
      const kind = j.boss ?? `boss.${j.level}`;
      await ctx.bosses!.preload!(kind);
      setup(b, j.seed, { noSyn: j.off });
      const def = (ctx.bosses as any).defs.find((d: any) => d.kind === kind);
      const boss: any = ctx.bosses!.spawnBoss(new THREE.Vector3(0, GROUND, -(25 + def.radius * 1.5)), j.level, kind);
      for (let i = 0; !boss.rig && i < 100; i++) await new Promise((r) => setTimeout(r, 20));
      let stag = 0; const off = ctx.events.onAny('boss:staggered', () => stag++);
      const f = await fight(j.seed, j.limit ?? 420, () => !boss.alive, { sustain: true });
      off();
      return result(j, { won: !boss.alive, left: +(boss.health / boss.maxHealth).toFixed(3), stagger: stag, casts: f.casts });
    }
    case 'opening': {
      setup(b, j.seed, { spend: j.spend ?? false });
      const m: any = ctx.missions;
      liveXp = true;
      m.start(false);
      for (let i = 0; !m.main && i < 300; i++) step();
      const act: Activity = m.main;
      const kinds = act.mobs.map((e) => e.kind).join(',');
      const f = await fight(j.seed, j.limit ?? 120, () => act.state !== 'run');
      return result(j, { won: act.state === 'won', kinds, casts: f.casts });
    }
    case 'activity': {
      setup(b, j.seed);
      const m: any = ctx.missions;
      m.start(false); m.mainDelay = 1e9; m.offerT = 1e9;
      const s = j.ch !== undefined ? CHAPTERS[j.ch].steps[j.stepIdx!] : null;
      const kind = s?.kind ?? j.act!;
      const act = createActivity(m, { kind, at: at.clone(), level: j.level, family: s?.family, count: s?.count, scale: s?.scale, limit: s?.limit, gentle: !!s && s.level < 5 });
      m.side = { offer: { id: 'sim', kind, title: 'sim', obj: { id: 'sim', title: 'sim', description: '', kind: 'challenge' } }, act };
      const seek = kind === 'rescue' || kind === 'recover' || kind === 'hunt';
      await fight(j.seed, j.limit ?? 300, () => act.state !== 'run', { sustain: true, each: (bot) => {
        bot.goal = act.focus; bot.use = kind === 'rescue';
        bot.engage = seek && act.mobs.length ? (kind === 'recover' ? 12 : 30) : 400;
      } });
      // The side slot pays out on completion, including the first-clear bonus; keep kill XP and the repeat reward apart.
      const reward = act.state === 'won' ? ACT_XP[kind] * act.bonus : 0;
      const paid = act.state === 'won' ? reward * 1.25 * ((game.state.cityHealth ?? 0.8) > 0.75 ? 1.1 : 1) : 0;
      xp = Math.max(0, xp - paid * xpToNext(Math.min(59, j.level)));
      return result(j, { act: kind, won: act.state === 'won', reason: act.reason, reward });
    }
    case 'dummy': case 'synergy': {
      // Sustained output against a passive, unkillable target (or a cluster for synergies).
      setup(b, j.seed, { noSyn: j.off, onlySyn: j.syn });
      mon.passive = true;
      const n = j.kind === 'synergy' ? 5 : 1;
      const list: any[] = [];
      for (let i = 0; i < n; i++) {
        const e = mon.spawn('werewolf', new THREE.Vector3((i % 3) * 3 - (n > 1 ? 3 : 0), GROUND, -18 - Math.floor(i / 3) * 3), { level: j.level, group: 'sim' });
        e.resist = {}; e.maxHealth = e.health = 1e12; e.home0 = e.position.clone();
        e.applyImpulse = () => {}; list.push(e);
      }
      const f = await fight(j.seed, j.limit ?? 30, () => false, { each: (bot) => { bot.allOut = true; for (const e of list) { e.health = 1e12; e.alerted = false; if (!e.held && e.position.distanceTo(e.home0) > 6) { e.position.copy(e.home0); e.knock.set(0, 0, 0); } } } });
      return result(j, { casts: f.casts });
    }
    case 'freeze': {
      setup(b, j.seed, { spend: false });
      mon.passive = true;
      const out: any[] = [];
      for (const d of ROSTER.filter((d) => j.level >= d.min && j.level <= d.max && !d.fly)) {
        const e: any = mon.spawn(d.kind, new THREE.Vector3(0, GROUND, -12), { level: j.level });
        e.resist = { ...d.resist };
        let shots = 0, froze = 0;
        const slot = pw.slotOf('ice.lance');
        for (let i = 0; i < 8 && e.alive; i++) {
          const c = ctx.camera.position, t = e.position.clone().setY(e.position.y + e.height * 0.55).sub(c);
          g.rig.yaw = Math.atan2(-t.x, -t.z); g.rig.pitch = Math.atan2(t.y, Math.hypot(t.x, t.z)); step(2);
          if (pw.trigger(slot)) shots++;
          step(20);
          if (e.statuses.has('freeze')) { froze = shots; break; }
        }
        out.push({ kind: d.kind, froze, shots, alive: e.alive, hp: +(e.health / e.maxHealth).toFixed(2) });
        mon.despawn(); step(10);
      }
      rec = null;
      return { ...j, out };
    }
  }
}

export function tables() {
  return {
    chapters: CHAPTERS.map((c) => ({ title: c.title, boss: c.boss.level, at: c.boss.at, steps: c.steps.map((s) => ({ id: s.id, kind: s.kind, level: s.level, at: s.at })) })),
    curve: Array.from({ length: 60 }, (_, i) => ({ level: i + 1, kills: killsPerLevel(i + 1), bossKill: killReward(i + 1, i + 1, 15) / xpToNext(Math.min(59, i + 1)) })),
    actXp: ACT_XP,
    // Absent in older checkouts measured with this harness.
    storyPay: (progression as any).storyPay && Array.from({ length: 151 }, (_, i) => (progression as any).storyPay(i / 10 - 5)),
  };
}
export const errors = () => g.errors();
export const debug = { g, ctx, setup, fight, get rec() { return rec; } };
