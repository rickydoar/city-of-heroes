// Scripted shots and a live smoke test. Runs in this harness or on top of the real engine + game module.
import * as THREE from 'three';
import type { Entity, GameContext, PowerDef, PowerId } from '@/contracts';
import { pack } from '@/powers/g';
import { talentLog, type Kit } from '@/powers/g/core';
import type { Frost } from '@/powers/g/frost';
import { loading } from '@/powers/g/vfx/assets';
import { getFx } from '@/powers/g/vfx/fx';
import * as E from '@/powers/g/vfx/effects';

const g = (window as any).__game, ctx: GameContext = g.ctx, pl: any = ctx.player, pw: any = ctx.powers;
const engine = !g.stubs;
const fx = getFx(ctx), def = pack.powers[0];
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const errors: string[] = [];
const origErr = console.error; console.error = (...a: any[]) => { errors.push(a.map((x) => x?.stack ?? String(x)).join(' ').slice(0, 600)); origErr(...a); };

// stage frame: an open stretch with room ahead (local -Z)
const stubWorld = engine && g.loaded?.world !== 'module';
const UPV = V(0, 1, 0);
interface Stage { o: THREE.Vector3; yaw: number }
let home: Stage = { o: stubWorld ? V(0, 3, 20) : V(), yaw: 0 }, shore: Stage | null = null;
let O = home.o.clone(), YAW = 0;
const P = (x: number, y: number, z: number) => V(x, y, z).applyAxisAngle(UPV, YAW).add(O);
function stage(s: Stage) { O = s.o.clone(); YAW = s.yaw; if (engine && !stubWorld) { ctx.city.clear?.(O, 60); } }

/** Finds a long clear road and a nearby shoreline in the real world. */
function findStages() {
  const w = ctx.world, s = w.startPoint.clone(); let best = -1;
  for (const r of w.roadsNear(s, 400)) {
    if (r.width < 11 || r.kind === 'path') continue;
    for (let i = 0; i < r.points.length - 1; i += 2) {
      const a = r.points[i], d = r.points[i + 1].clone().sub(a).setY(0); if (d.length() < 4) continue; d.normalize();
      const y = w.floorHeight(a.x, a.z, a.y + 3), o = V(a.x, y + 2.5, a.z), sd = V(-d.z, 0, d.x);
      if ([-5, 0, 5].some((k) => w.raycast(o.clone().addScaledVector(sd, k), d, 110))) continue;
      const e = o.clone().addScaledVector(d, 80); if (w.isWater(e.x, e.z) || Math.abs(w.floorHeight(e.x, e.z, y + 6) - y) > 4) continue;
      const score = r.width - a.distanceTo(s) / 60; if (score > best) { best = score; home = { o: V(a.x, y, a.z), yaw: Math.atan2(-d.x, -d.z) }; }
    }
  }
  if (best < 0) home = { o: s, yaw: ctx.cam.yaw };
  for (let r = 10; r < 800 && !shore; r += 8) for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2, d = V(Math.cos(a), 0, Math.sin(a)), q = s.clone().addScaledVector(d, r), f = q.clone().addScaledVector(d, 25), b = q.clone().addScaledVector(d, -12);
    if (w.isWater(q.x, q.z) && w.isWater(f.x, f.z) && [-15, 15].every((k) => { const t = f.clone().add(V(-d.z * k, 0, d.x * k)); return w.isWater(t.x, t.z) && w.floorHeight(t.x, t.z, 40) < w.seaLevel; }) && !w.raycast(V(b.x, w.seaLevel + 6, b.z), d, 50) && w.groundHeight(f.x, f.z) < w.seaLevel - 2 && w.floorHeight(f.x, f.z, w.seaLevel + 20) < w.seaLevel && !w.isWater(b.x, b.z)) { b.y = w.floorHeight(b.x, b.z, w.seaLevel + 15); shore = { o: b, yaw: Math.atan2(-d.x, -d.z) }; break; }
  }
}
const kit = () => pw.runtime('ice')?.state.kit as Kit;
const frost = () => kit().s.frost as Frost;

function step(dt: number, draw = false) { if (engine) { g.step(1, dt, draw); fx.sync(dt); } else g.step(dt, draw); }
const adv = (s: number, dt = 1 / 30) => { for (let i = 0; i < Math.round(s / dt); i++) step(dt); };

// stand-in partner powers so synergies unlock in the real power system
if (engine) for (const s of pack.synergies) {
  const id = s.powers[1]; if (pw.defs.has(id)) continue;
  const d: PowerDef = { ...def, id, name: id, abilities: [], baseAbility: '', install() {}, preview: undefined, talents: Array.from({ length: 20 }, (_, i) => ({ id: `${id}.t${i}`, name: 't', description: '', branch: 'x', tier: 0, col: i, maxRank: 1 })) };
  pw.defs.set(id, d); for (const n of d.talents) pw.nodes.set(n.id, { def: d, node: n });
}

function ranksFor(m: number, must: string[] = []) {
  const r: Record<string, number> = {};
  const add = (id: string) => { const t = def.talents.find((x) => x.id === id || x.id === 'ice.' + id)!; r[t.id] = 1; t.requires?.forEach(add); };
  must.forEach(add);
  const want = Math.round(m * 40);
  for (const t of [...def.talents].sort((a, b) => a.tier - b.tier)) { if (Object.keys(r).length >= want) break; add(t.id); }
  return r;
}
function loadout(ranks: Record<string, number>, level = 40, extra: PowerId[] = []) {
  const ids: PowerId[] = ['ice', ...extra];
  if (engine) {
    for (const e of extra) for (const t of [...(pw.defs.get(e) as PowerDef).talents].sort((a, b) => a.tier - b.tier).slice(0, 12)) ranks[t.id] = 1;
    ctx.game.state.level = level; pw.syncLevel();
    pw.restore({ owned: ids, ranks, slots: {} }, 200);
  } else { for (const e of extra) Object.assign(ranks, g.stubs.autoRanks([e], 20)); g.setLoadout(ids, ranks, level); }
}

let aimT: Entity | THREE.Vector3 | null = null;
function aim(t: Entity | THREE.Vector3) { aimT = t; if (!engine) g.setAim(t); }
if (engine) {
  const point = () => !aimT ? pl.position.clone().add(V(0, 0, -15)) : (aimT as any).isVector3 ? (aimT as THREE.Vector3).clone() : (aimT as Entity).position.clone().setY((aimT as Entity).position.y + (aimT as Entity).height * 0.55);
  pl.aimPoint = () => ({ point: point(), entity: aimT && !(aimT as any).isVector3 && (aimT as Entity).alive ? aimT : null, normal: V(0, 1, 0) });
  pl.aimRay = () => { const o = pl.position.clone().setY(pl.position.y + 1.4); return { origin: o, dir: point().sub(o).normalize() }; };
}
function cast(id: string, hold = 1.5) {
  if (!engine) return g.cast(id, hold);
  const a = pw.ability(id); pw.resetCooldowns(); pl.energy = pl.maxEnergy;
  const ok = pw.start(a, 'slot1');
  if (ok && a.kind !== 'instant') later(hold, () => pw.endAbility(id));
  return ok;
}
let timers: { t: number; fn: () => void }[] = [];
const later = (t: number, fn: () => void) => timers.push({ t: clock + t, fn });
let clock = 0;
function tick(dt: number, draw = false) { clock += dt; const due = timers.filter((x) => x.t <= clock); timers = timers.filter((x) => x.t > clock); due.forEach((x) => x.fn()); step(dt, draw); }
const run = (s: number, dt = 1 / 30) => { for (let i = 0; i < Math.round(s / dt); i++) tick(dt); };

const key = (a: string, on: boolean) => engine ? (on ? g.input.press(a) : g.input.release(a)) : g.stubs.input.set(a, on);
function foe(x: number, z: number, o: { hp?: number; still?: boolean; elite?: boolean } = {}): Entity {
  const p = P(x, 0, z); p.y = fx.floorAt(p.setY(p.y + 3));
  let e: Entity;
  if (engine) { e = ctx.monsters.spawn(ctx.monsters.catalog[0]?.kind ?? 'brute', p, { level: pl.level, elite: o.elite }); e.maxHealth = e.health = e.maxHealth * (o.hp ?? 50); if (o.still !== false) e.addStatus({ id: 'root', duration: 999, magnitude: 1 }); }
  else e = g.spawnMonster(p, { health: 40 * (o.hp ?? 50) * 20, immortal: !o.hp, elite: o.elite });
  return e;
}
function clear() { timers = []; if (engine) { pw.stopAll(); ctx.monsters.despawn(); g.input.clear(); pl.statuses.clear(); } else g.clear(); fx.clear(); ctx.render.setWeather({}, 0); ctx.render.fx.speedLines(0); }
function place(x = 0, z = 0) { const p = P(x, 0, z); if (engine && !stubWorld) p.y = fx.floorAt(p.setY(p.y + 3)); pl.teleport(p); pl.yaw = YAW; ctx.cam.yaw = YAW; ctx.cam.pitch = -0.1; }

const camPos = V(), camAt = V(); let fov = 55;
const cine = (_: number, c: THREE.PerspectiveCamera) => { c.position.copy(camPos); c.lookAt(camAt); if (c.fov !== fov) { c.fov = fov; c.updateProjectionMatrix(); } };
function cam(a: number[], b: number[], f = 55) { camPos.copy(P(a[0], a[1], a[2])); camAt.copy(P(b[0], b[1], b[2])); fov = f; ctx.cam.setCinematic(cine); if (engine) g.rig.blend = 1; else g.stubs.setBaseFov(f); }

// ------------------------------------------------------------------ shots
type Ev = [number, () => void];
interface Shot { title: string; dur: number; m: number; must?: string[]; with?: PowerId[]; cam: [number[], number[], number[]?]; fov?: number; skip?: number; at?: number[]; follow?: boolean; setup: () => Ev[] }
let foes: Entity[] = [];
const crowd = (cz = -14, n = 6, s = 4, o = {}) => { foes = []; for (let i = 0; i < n; i++) { const a = i * 2.4, d = i ? s * (0.5 + 0.5 * ((i * 0.37) % 1)) : 0; foes.push(foe(Math.cos(a) * d, cz + Math.sin(a) * d, o)); } aim(foes[0]); };
const C = (id: string, i = 0, hold?: number) => () => { if (foes[i]) aim(foes[i]); cast(id, hold); };
const quay = stubWorld ? [0, 3, -100] : [30, 0, 0];

const open = stubWorld ? [-70, 3, -95] : undefined;
/** On the engine's quay the action runs along -X. */
const side = (d: number, n = 6, s = 5) => { if (!stubWorld) return crowd(-d, n, s); place(d, 0); foes = []; for (let i = 0; i < n; i++) foes.push(foe(i ? Math.cos(i * 2.4) * s : 0, i ? Math.sin(i * 2.4) * s : 0)); aim(foes[0]); };
const wide = (a: number[], b: number[], c?: number[]): Shot['cam'] => stubWorld ? [a, b, c] : [[a[0] * 0.45, a[1] + 3, 22], [0, b[1], -26], [a[0] * 0.35, a[1] + 5, 16]];

export const shots: Record<string, Shot> = {
  lance1: { title: 'Frost Lance · level 1', dur: 2.6, m: 0, cam: [[2.6, 1.7, 2.6], [-0.3, 1.2, -8], [2.2, 1.6, 1.4]], setup: () => { crowd(-8, 3, 2.5); return [0.1, 0.6, 1.1, 1.6].map((t) => [t, C('ice.lance')] as Ev); } },
  lance: { title: 'Frost Lance · full mastery', dur: 3, m: 1, cam: [[3.6, 2.2, 4.2], [0, 1.6, -10], [3.2, 2.3, 2.8]], setup: () => { crowd(-12, 7, 4); return [0.15, 0.75, 1.35, 1.95].map((t, i) => [t, C('ice.lance', i)] as Ev); } },
  frozen: { title: 'Frozen solid, then shattered', dur: 3, m: 0.3, must: ['breaker'], cam: [[3, 1.7, 0], [0, 1.2, -4], [2.4, 1.5, -0.8]], setup: () => { crowd(-4, 1); place(-6, 6); return [[0.2, () => frost().freeze(foes[0], 5)], [1.7, () => frost().shatter(foes[0])]]; } },
  gale: { title: 'Arctic Gale', dur: 3, m: 0.5, must: ['gale'], cam: [[5, 2.2, 2], [0, 1.2, -8], [5.5, 2.6, -1]], setup: () => { crowd(-10, 5, 3); return [[0.1, C('ice.gale', 0, 2.8)]]; } },
  surge: { title: 'Glacial Surge', dur: 3, m: 0.6, must: ['fork'], cam: [[4.5, 1.8, 5], [0, 3, -16], [5, 2.6, 2]], fov: 60, setup: () => { crowd(-18, 6, 4); return [[0.2, C('ice.surge')]]; } },
  rampart: { title: 'Ice Rampart', dur: 2.5, m: 0.6, must: ['rampart'], cam: [[-5, 2.2, 6], [0, 3, -10], [-4, 2.6, 4]], setup: () => { crowd(-11, 4, 4); return [[0.2, C('ice.rampart')]]; } },
  skate: { title: 'Ice Slide and Skyway', dur: 3.5, m: 0.5, must: ['skyway'], follow: true, at: stubWorld ? [0, 3, 100] : undefined, cam: [[3.5, 1.2, 5.5], [0, 0.6, -6]], fov: 60, setup: () => { foes = []; return [[0, () => { key('forward', true); key('sprint', true); }], [0.9, () => { ctx.cam.pitch = 0.1; key('jump', true); }]]; } },
  water: { title: 'Freezing the bay', dur: 3, m: 0.6, must: ['floe'], at: quay, cam: engine ? [[6, 3, -8], [0, -2, -34], [5, 3.5, -10]] : [[-4, 6, 8], [24, 0, 0]], setup: () => {
    const t = engine ? P(0, 0, -32) : P(28, 0, 0); t.y = ctx.world.seaLevel; aim(t); if (engine) place(0, -6); return [[0.1, () => cast('ice.lance')], [0.4, () => { frost().surface(t, 14, 10); }], [1.0, () => frost().erupt(t, 7, 10, { n: 6 })]]; } },
  whiteout: { title: 'Whiteout', dur: 3.5, m: 0.75, must: ['whiteout'], skip: 1, cam: [[5, 3, 6], [0, 4, -20], [4, 4, 2]], fov: 65, setup: () => { crowd(-20, 8, 6); return [[0.05, C('ice.whiteout')]]; } },
  iceage: { title: 'Ice Age', dur: 4, m: 1, at: open, cam: wide([34, 5, -12], [-4, 13, 0], [30, 7, -13]), fov: 68, setup: () => { side(18); return [[0.1, C('ice.surge')]]; } },
  super: { title: 'Superconductor · ice + lightning', dur: 3, m: 0.5, with: ['lightning'], at: open, cam: engine && !stubWorld ? [[8, 9, 12], [0, 2, -20], [6, 10, 7]] : wide([24, 9, -10], [0, 2, 0], [22, 10, -6]), fov: 62, setup: () => { side(20); return [[0.1, C('syn.superconductor')]]; } },
  perma: { title: 'Permafrost · ice + earth', dur: 3, m: 0.5, with: ['earth'], at: open, cam: engine && !stubWorld ? [[8, 10, 12], [0, 2, -24], [6, 11, 8]] : wide([30, 10, -10], [0, 2, 0], [28, 11, -6]), fov: 65, setup: () => { side(24); return [[0.1, C('syn.permafrost')]]; } },
  zero: { title: 'Absolute Zero Dash · ice + speed', dur: 3, m: 0.5, with: ['speed'], cam: [[5, 5, 5], [0, 1, -13]], fov: 62, setup: () => { crowd(-13, 7, 6); return [[0.2, C('syn.absoluteZeroDash')]]; } },
  avalanche: { title: 'Avalanche Fist · ice + strength', dur: 3, m: 0.5, with: ['strength'], cam: [[5, 4, 9], [0, 2, -20], [4, 6, 2]], fov: 62, setup: () => { crowd(-22, 6, 5); return [[0.1, C('syn.avalancheFist')]]; } },
  thermal: { title: 'Thermal Shock · fire + ice', dur: 3, m: 0.5, with: ['fire'], cam: [[5, 3, 5], [0, 2, -16]], fov: 60, setup: () => { crowd(-16, 6, 4); frost().surface(foes[0].position, 6, 10); frost().freeze(foes[1]); return [[0.3, C('syn.thermalShock')]]; } },
  preview: { title: 'Preview', dur: 8, m: 0, cam: [[0, 4.5, 17], [0, 3, 0]], setup: () => { place(0, 30); stopPrev = def.preview!(ctx, P(0, 0, 0)); return []; } },
};
let stopPrev: (() => void) | null = null;

let cur: Shot, evs: Ev[], t = 0;
export async function ready() { await Promise.all(loading); if (engine) { ctx.monsters.ambientSpawning = false; adv(0.3); if (!stubWorld) findStages(); } return home; }
export function begin(name: string) {
  stopPrev?.(); stopPrev = null;
  cur = shots[name]; clear();
  stage(name === 'water' && shore ? shore : cur.at && (stubWorld || !engine) ? { o: V(cur.at[0], cur.at[1], cur.at[2]), yaw: 0 } : home);
  loadout(ranksFor(cur.m, cur.must), cur.m ? 20 + Math.round(cur.m * 40) : 1, cur.with);
  place(); aimT = null; cam(cur.cam[0], cur.cam[1], cur.fov ?? 55); if (engine) g.render.pipeline.cut();
  adv(0.3); evs = cur.setup().sort((a, b) => a[0] - b[0]); t = 0;
  for (let i = 0; i < Math.round((cur.skip ?? 0) * 30); i++) frame(1 / 30, false);
  return cur.dur;
}
export function frame(dt: number, draw = true) {
  t += dt;
  while (evs.length && evs[0][0] <= t) evs.shift()![1]();
  const [a, b, c] = cur.cam, k = c ? Math.min(1, Math.max(0, t - (cur.skip ?? 0)) / cur.dur) : 0;
  const base = cur.follow ? pl.position : O;
  camPos.set(a[0] + ((c?.[0] ?? a[0]) - a[0]) * k, a[1] + ((c?.[1] ?? a[1]) - a[1]) * k, a[2] + ((c?.[2] ?? a[2]) - a[2]) * k).applyAxisAngle(UPV, YAW).add(base);
  camAt.set(b[0], b[1], b[2]).applyAxisAngle(UPV, YAW).add(base);
  tick(dt, draw);
  if (draw) return ctx.render.renderer.domElement.toDataURL('image/jpeg', 0.9);
}

/** Exercises abilities, base moves and synergies against whatever runtime is hosting. */
export function smoke() {
  const out: string[] = []; const dt = 1 / 20; stage(home); if (engine) pl.invulnerable = false;
  const hp = () => foes.reduce((s, e) => s + Math.max(0, e.health), 0);
  const trial = (label: string, fn: () => void, wait = 4) => { const h0 = hp(), f0 = fx.spawned; fn(); run(wait, dt); out.push(`${label}: dmg=${(h0 - hp()).toFixed(0)} fx=${fx.spawned - f0}`); };
  for (const m of [0, 0.5, 1]) {
    clear(); loadout(ranksFor(m, ['surge', 'gale', 'rampart', 'whiteout']), 40); place();
    for (const a of def.abilities) { ctx.monsters.despawn?.(); if (!engine) g.clear(); place(); crowd(-8, 5, 3, { hp: 30 }); trial(`${m} ${a.id}`, () => { if (!cast(a.id, 2)) out.push(`REFUSED ${a.id}`); }, a.id === 'ice.whiteout' ? 10 : 3); }
  }
  clear(); loadout(ranksFor(1), 60); place(); crowd(-2, 4, 1.5, { hp: 30 });
  trial('melee', () => { for (let i = 0; i < 8; i++) later(i * 0.45, () => ctx.kit.perform('melee')); }, 4);
  trial('shatter melee', () => { foes.forEach((e) => frost().freeze(e)); ctx.kit.perform('melee'); }, 1);
  clear(); place(); crowd(-10, 4, 2, { hp: 30 });
  trial('lance volley', () => { for (let i = 0; i < 6; i++) later(i * 0.5, () => { foes.forEach((e) => frost().freeze(e, 3)); aim(foes[0]); cast('ice.lance'); }); }, 4);
  clear(); place(); crowd(-1.8, 1, 0, { hp: 30 }); for (const p of ctx.props.query(pl.position, 6)) ctx.props.remove(p);
  trial('grab+throw enemy', () => { frost().freeze(foes[0], 4); ctx.kit.perform('grabOrThrow'); later(0.8, () => { aim(P(0, 0, -15)); ctx.kit.perform('grabOrThrow'); }); }, 4);
  clear(); place(0, 0); aim(P(0, 0, -20)); for (const p of ctx.props.query(pl.position, 6)) ctx.props.remove(p);
  foes = []; trial('grab+throw', () => { ctx.kit.perform('grabOrThrow'); later(0.6, () => { out.push('held: ' + ((ctx.kit.held() as any)?.kind ?? 'none')); ctx.kit.perform('grabOrThrow'); }); }, 3);
  clear(); place(0, 0);
  const z0 = pl.position.clone(); key('forward', true); key('sprint', true); run(1.5, dt); out.push(`skate dist=${z0.distanceTo(pl.position).toFixed(1)}`);
  key('jump', true); run(2, dt); out.push(`skyway height=${(pl.position.y - O.y).toFixed(1)}`); key('jump', false); key('forward', false); key('sprint', false); run(0.2, dt);
  ctx.kit.perform('melee'); run(3, dt); out.push(`landed y=${(pl.position.y - fx.floorAt(pl.position)).toFixed(1)}`);
  ctx.kit.perform('dodge'); run(1, dt);
  key('jump', true); run(0.1, dt); key('jump', false); run(0.2, dt); key('jump', true); run(0.1, dt); key('jump', false); run(2, dt);
  if (shore) stage(shore); const w = shore ? P(0, 0, -30).setY(ctx.world.seaLevel + 1) : stubWorld ? V(0, 1, -125) : V(50, 0, 0); pl.teleport(w); ctx.cam.yaw = YAW; run(1, dt); key('forward', true); run(1.5, dt); key('forward', false); out.push(`water walk y=${pl.position.y.toFixed(2)}`); stage(home);
  clear(); place(); crowd(-3, 2, 1, { hp: 30 });
  pl.iframes = 0; for (let i = 0; i < 6; i++) { ctx.combat.damage(pl, { amount: pl.maxHealth * 0.2, type: 'physical', source: foes[0], tags: ['melee'] }); run(0.5, dt); }
  run(4, dt); out.push(`hp after beating=${(pl.health / pl.maxHealth).toFixed(2)}`);
  for (const s of pack.synergies) { clear(); loadout(ranksFor(0.5), 50, [s.powers[1]]); place(); crowd(-12, 6, 4, { hp: 30 }); trial(s.id, () => { if (!cast(s.ability!.id)) out.push(`REFUSED ${s.id}`); }, 8); }
  if (engine && pw.defs.has('fire')) { clear(); loadout(ranksFor(0.5), 50, ['fire']); place(); crowd(-14, 5, 4, { hp: 30 });
    const patch = frost().surface(foes[0].position, 5, 10); frost().freeze(foes[1]);
    trial('syn.thermalShock', () => { if (!cast('syn.thermalShock')) out.push('REFUSED thermal'); }, 4);
    ctx.events.emitAny('powersC:ignite', { point: patch.c, data: 5 }); out.push(`fire melts ice: ${patch.until === 0}`); }
  if (engine && typeof g.errors === 'function') out.push('engine errors: ' + JSON.stringify(g.errors()));
  clear(); const stop = def.preview!(ctx, P(0, 0, -5)); run(9, dt); stop(); run(1, dt);
  out.push(`talents fired: ${def.talents.filter((x) => talentLog[x.id]).length}/40; missing: ${def.talents.filter((x) => !talentLog[x.id]).map((x) => x.id).join(' ')}`);
  return out.concat(errors.slice(0, 10)).join('\n');
}
(window as any).__cap = { shots, ready, begin, frame, smoke, errors: () => errors.concat(engine ? [] : g.stubs.errors.map((e: any) => `${e.where}: ${e.error?.stack ?? e.error}`)), fx, E, title: () => cur.title };
