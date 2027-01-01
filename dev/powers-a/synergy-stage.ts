// Stages the synergies of packs A and B on a city street, seen through the normal gameplay camera. See synergy-capture.mjs.
import * as THREE from 'three';
import type { PowerDef, SynergyDef } from '@/contracts';
import { makeRng } from '@/core/util';
import { preload } from '@/monsters/monster';
import { pack as packA } from '@/powers/a';
import { pack as packB } from '@/powers/b';
import { shared } from '@/powers/a/core';
import { getFx as fxA } from '@/powers/a/fx/fx';
import { getFx as fxB } from '@/powers/b/fx/fx';
import { getFx as fxG } from '@/powers/g/vfx/fx';
import { assetsReady } from '@/powers/a/fx/assets';

const g = (window as any).__game, ctx = g.ctx, pw = ctx.powers, pl = ctx.player, W = ctx.world;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const DT = 1 / 30;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const step = (n = 1) => g.step(n, DT, false);
const defs: SynergyDef[] = [...packA.synergies, ...packB.synergies];
const KINDS = ['werewolf', 'stalker', 'crab', 'rotstag', 'hound', 'werewolf', 'beetle'];

let origin = V(), yaw = 0, foes: any[] = [], target = V(), aimFoe: any = null, t = 0, dealt = 0;
let scene: Scene, done = new Set<number>();
const floorAt = (p: THREE.Vector3) => p.setY(W.floorHeight(p.x, p.z, W.groundHeight(p.x, p.z) + 4));
/** x right, z forward. */
const at = (x: number, y: number, z: number) => V(x, y, -z).applyAxisAngle(V(0, 1, 0), yaw).add(origin);

/** Civic Center Plaza, where the widest blasts have room. */
const PLAZA = [-840, 935, -940, 950];
interface Scene { spot?: number[]; off?: number; d: number; spread?: number; look?: number; shots: number[]; len: number; fly?: number; melee?: number[]; line?: boolean; grab?: boolean; minPitch?: number; after?: number; n?: number }
const SCENES: Record<string, Scene> = {
  meteorDive: { spot: PLAZA, d: 30, minPitch: -0.6, shots: [0.5, 0.9, 1.6, 3.0], len: 3.6 },
  magmaFists: { d: 9, shots: [0.25, 1.2, 2.05, 2.9], len: 3.2, melee: [1.7, 2.5] },
  titanForm: { spot: PLAZA, d: 14, shots: [0.3, 1.5, 2.9, 3.4], len: 3.6, melee: [2.5] },
  stormRider: { d: 22, fly: 10, shots: [0.3, 0.95, 1.85, 2.8], len: 3, look: 8 },
  blizzardFront: { d: 20, line: true, shots: [0.25, 0.6, 1.0, 1.8], len: 2.4, after: 2.4 },
  gammaColossus: { spot: PLAZA, d: 14, shots: [0.25, 1.5, 2.85, 3.3], len: 3.6, melee: [2.5] },
  starfall: { d: 30, minPitch: -0.6, shots: [0.6, 1.0, 1.4, 2.2], len: 2.8 },
  supernova: { spot: PLAZA, d: 40, minPitch: -0.6, shots: [0.9, 1.65, 2.8, 5], len: 5.5 },
  orbitalBarrage: { d: 16, shots: [0.6, 1.2, 1.6, 2.3], len: 2.8, look: 2.5 },
  glacierLance: { d: 15, off: 3, shots: [0.45, 0.85, 1.15, 1.8], len: 2.2, look: 3 },
  teslaPuppets: { d: 12, off: 3, spread: 5, n: 8, shots: [0.35, 1.0, 2.2, 4.3], len: 4.6, look: 5 },
  boulderStorm: { d: 16, shots: [0.2, 0.9, 1.6, 2.1], len: 2.8, look: 2 },
  eventHorizon: { d: 24, shots: [0.6, 2.5, 4.7, 5.2], len: 5.8, look: 7 },
  gammaSingularity: { d: 22, shots: [0.8, 2.8, 5.25, 6.8], len: 7, look: 6 },
  orbitBreaker: { spot: PLAZA, d: 14, minPitch: -0.6, shots: [0.4, 1.1, 1.5, 2.2], len: 3 },
  cosmicCollapse: { spot: PLAZA, d: 55, spread: 10, shots: [2.5, 5.5, 7.6, 8.6], len: 9.5, look: 18 },
  tidalGrip: { d: 16, off: 3, shots: [0.15, 0.4, 0.7, 1.1], len: 2, grab: true },
};

function loadout(ids: string[], pts: number) {
  const ranks: Record<string, number> = {};
  for (const id of ids) {
    const def: PowerDef = pw.defs.get(id); let left = pts;
    for (const n of [...def.talents].sort((a, b) => a.tier - b.tier)) { if (left <= 0) break; ranks[n.id] = 1; left--; }
  }
  pw.silently(() => pw.restore({ owned: ids, ranks, slots: undefined }, 120));
}
function look(p: THREE.Vector3, k = 1) {
  const d = p.clone().sub(ctx.camera.position), h = Math.hypot(d.x, d.z);
  const y = scene.after && t > 1.05 ? Math.atan2(-d.x, -d.z) : yaw, pi = THREE.MathUtils.clamp(Math.atan2(d.y, Math.max(h, 6)), scene.minPitch ?? -0.4, 0.4);
  let dy = y - g.rig.yaw; dy = Math.atan2(Math.sin(dy), Math.cos(dy));
  g.rig.yaw += dy * k; g.rig.pitch += (pi - g.rig.pitch) * k;
}

/** A sunlit stretch of downtown street. */
export async function init(spot = [975.9, -657.7, 959.5, -756.4], sunRel?: number) {
  for (let i = 0; !ctx.missions.loaded && i < 200; i++) await wait(100);
  step(10); ctx.missions.reset?.(); document.getElementById('boot')?.remove();
  ctx.game.addXp = () => {}; ctx.monsters.passive = true;
  await Promise.all([...new Set(KINDS)].map((k) => preload(k)));
  fxA(ctx).phys.flip.warm(); fxB(ctx); await assetsReady();
  g.render.setTimeOfDay(16); step(2);
  const [x, z, tx, tz] = spot;
  origin = floorAt(V(x, 0, z)); yaw = Math.atan2(-(tx - x), -(tz - z));
  const d = V(tx - x, 0, tz - z);
  if (sunRel !== undefined) g.render.aimSun((Math.atan2(d.x, -d.z) * 180) / Math.PI + sunRel);
  const realAim = pl.aimPoint.bind(pl), realRay = pl.aimRay.bind(pl);
  let live = false; (window as any).__aimOn = (v: boolean) => (live = v);
  const aimPos = () => (aimFoe?.alive ? aimFoe.position.clone().setY(aimFoe.position.y + aimFoe.height * 0.55) : target.clone());
  pl.aimPoint = (r?: number) => (live ? { point: aimPos(), entity: aimFoe?.alive ? aimFoe : null, normal: V(0, 1, 0) } : realAim(r));
  pl.aimRay = () => { if (!live) return realRay(); const o = pl.position.clone().setY(pl.position.y + 1.2); return { origin: o, dir: aimPos().sub(o).normalize() }; };
  ctx.events.on('entity:damaged', (e: any) => { if (e.target !== pl) dealt += e.dealt; });
  home = spot;
  await go(spot);
  return { spot, origin: origin.toArray(), phase: ctx.game.state.phase, exp: g.render.lighting.exposure };
}

let home: number[] = [], here: number[] = [];
async function go(spot: number[]) {
  if (here === spot) return; here = spot;
  const [x, z, tx, tz] = spot;
  pl.teleport(V(x, W.groundHeight(x, z) + 1, z)); W.settle?.(pl.position);
  origin = floorAt(V(x, 0, z)); yaw = Math.atan2(-(tx - x), -(tz - z));
  pl.teleport(origin); W.settle?.(origin);
  for (let i = 0; i < 15; i++) { step(6); await wait(40); }
  floorAt(origin);
}
function reset() {
  g.input.clear?.(); pw.stopAll(); pw.silently(() => pw.restore({ owned: [], ranks: {}, slots: undefined }, 0));
  ctx.kit.drop?.(); ctx.monsters.despawn(); fxA(ctx).clear(); fxB(ctx).clear(); g.destruction?.reset?.();
  ctx.render.fx.speedLines(0); shared(ctx).flying = false; pl.flying = false;
  for (const o of ctx.props.query(at(0, 0, 25), 60)) if (o.mass > 500 || o.kind === 'hydrant' || o.model?.fx === 'explode' || o.position.distanceTo(origin) < 8) ctx.props.remove(o);
  ctx.city.debug?.crowd?.clear?.(origin, 60); ctx.city.debug?.fx?.clearEmitters?.(origin, 200);
  for (const o of [...(ctx.props.active ?? [])]) ctx.props.remove(o);
  pl.teleport(origin); pl.statuses.clear(); pl.velocity.set(0, 0, 0); pl.invulnerable = true;
  g.rig.yaw = pl.yaw = yaw; g.rig.pitch = -0.1; g.rig.snap(); g.render.pipeline.cut();
  foes = []; aimFoe = null; dealt = 0; step(3); fxA(ctx).clear(); fxB(ctx).clear(); fxG(ctx).clear(); g.destruction?.reset?.();
}
function spawn(x: number, z: number, i: number) {
  const e = ctx.monsters.spawn(KINDS[i % KINDS.length], floorAt(at(x, 0, z)), { level: 20 });
  e.maxHealth = e.health = 1e8; e.yaw = yaw + Math.PI + (i - 3) * 0.15; foes.push(e); return e;
}
function fire(id: string) {
  pw.resetCooldowns(); pl.energy = pl.maxEnergy;
  const slot = pw.slotOf(id) ?? 'slot6'; if (!pw.slotOf(id)) pw.equip(slot, id);
  return pw.trigger(slot);
}

export async function stage(name: string) {
  const def = defs.find((s) => s.id === 'syn.' + name)!; scene = SCENES[name];
  (window as any).__aimOn(false);
  if (here !== (scene.spot ?? home)) { reset(); await go(scene.spot ?? home); }
  reset();
  ctx.rand = makeRng(7); Math.random = makeRng(11);
  loadout(def.powers, def.powers.length > 2 ? 12 : 8); step(3);
  await assetsReady(); await wait(300);
  const n = scene.n ?? 6, sp = scene.spread ?? 5;
  for (let i = 0; i < n; i++) {
    const a = i * 2.4, r = i ? sp * (0.6 + 0.4 * ((i * 0.37) % 1)) : 0;
    if (scene.line) spawn((i % 2 ? 1 : -1) * (2 + (i % 3) * 2), scene.d + i * 9, i); else spawn((scene.off ?? 0) + Math.cos(a) * r, scene.d + Math.sin(a) * r, i);
  }
  target = floorAt(at(0, 0, scene.d)); aimFoe = scene.line ? null : foes[0];
  if (scene.line) target = at(0, 1.2, 80);
  if (scene.fly) { pw.runtime('flight').state.powersA.s.flight.takeoff(); step(10); pl.position.y = origin.y + scene.fly; pl.velocity.set(0, 0, 0); }
  (window as any).__aimOn(true);
  let held: any = null;
  if (scene.grab) {
    held = spawn(0, 7, 1); foes.pop(); const keep = aimFoe; aimFoe = held; step(5);
    ctx.kit.perform('grabOrThrow'); step(30); aimFoe = keep;
  }
  step(10);
  const focus = scene.line ? at(0, 2, 60) : target.clone().setY(target.y + (scene.look ?? 1.2));
  for (let i = 0; i < 12; i++) { look(focus); step(); }
  g.rig.snap(); g.render.pipeline.cut();
  t = 0; done = new Set();
  const ok = scene.grab ? (ctx.kit.perform('grabOrThrow'), !!ctx.kit.held() || 'thrown') : fire(def.ability!.id);
  g.draw(DT);
  return { ok, shots: scene.shots, len: scene.len };
}

function tick(dt: number) {
  t += dt;
  for (const m of scene.melee ?? []) if (t >= m && !done.has(m)) {
    done.add(m); const f = foes[0];
    f.position.copy(floorAt(pl.position.clone().addScaledVector(V(-Math.sin(yaw), 0, -Math.cos(yaw)), 2.2 + f.radius))); f.velocity.set(0, 0, 0); pl.yaw = yaw;
    ctx.kit.perform('melee');
  }
  if (scene.after && t > 1.05) look(floorAt(at(0, 0, 40)).setY(origin.y + 1), 1 - Math.exp(-dt * 5));
  else if (!scene.line && !scene.melee) look(target.clone().setY(target.y + (scene.look ?? 1.2)), 1 - Math.exp(-dt * 6));
  g.step(1, dt, false);
}
const grab = () => { g.draw(DT); return g.render.renderer.domElement.toDataURL('image/jpeg', 0.9); };
export function advance(to: number, draw = true) {
  while (t < to - DT * 0.5) tick(DT);
  if (!draw) return '';
  tick(DT); return grab();
}
export function frame(dt: number) { const n = Math.max(1, Math.round(dt / DT)); for (let i = 0; i < n; i++) tick(dt / n); return grab(); }
export const info = () => ({ dealt: Math.round(dealt), t, pos: pl.position.toArray().map(Math.round), errors: g.errors() });
export const names = () => Object.keys(SCENES);
