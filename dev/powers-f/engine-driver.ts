// Drives pack F inside the real engine. Load from the page with import('/dev/powers-f/engine-driver.ts').
import * as THREE from 'three';
import type { AbilityDef, Entity, PowerDef, PowerId } from '@/contracts';
import { pack } from '@/powers/f';
import { talentLog } from '@/powers/f/core';
import { getFx } from '@/powers/f/vfx/fx';
import { loading } from '@/powers/f/vfx/assets';
import * as E from '@/powers/f/vfx/effects';

const g = (window as any).__game, ctx = g.ctx, pw = ctx.powers, pl = ctx.player;
const fx = getFx(ctx);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
let origin = ctx.world.startPoint.clone(), yaw = 0;
g.step(10, 1 / 30, false);
let aim: { e: Entity | null; p: THREE.Vector3 } | null = null;
let foes: Entity[] = [];
let dealt = 0, impacts = 0;
const realAim = pl.aimPoint.bind(pl);
pl.aimPoint = (d?: number) => {
  if (!aim) return realAim(d);
  const e = aim.e?.alive ? aim.e : null;
  const p = e ? e.position.clone().setY(e.position.y + e.height * 0.55) : aim.p.clone();
  return { point: p, entity: e, normal: V(0, 1, 0) };
};
ctx.events.on('entity:damaged', (ev: any) => { if (ev.target !== pl) dealt += ev.dealt; });
ctx.events.on('world:impact', () => impacts++);

// Stand-ins for powers from other packs so every synergy can activate.
for (const s of pack.synergies) for (const id of s.powers) if (!pw.defs.has(id)) {
  const node = { id: `${id}.stub`, name: 'stub', description: '', branch: 'x', tier: 0, col: 0, maxRank: 40 };
  const def = { id, name: id, tagline: '', description: '', color: '#888', color2: '#aaa', damageType: 'energy', icon: '', branches: [], baseAbility: '', abilities: [], talents: [node], install() {} } as PowerDef;
  pw.defs.set(id, def); pw.nodes.set(node.id, { def, node });
}

function loadout(ids: PowerId[], pts: number, capstones = true) {
  const ranks: Record<string, number> = {};
  for (const id of ids) {
    const def: PowerDef = pw.defs.get(id); let left = pts;
    const order = [...def.talents].sort((a, b) => (a.grants ? a.tier - 3 : a.tier) - (b.grants ? b.tier - 3 : b.tier));
    for (const t of order) { if (!capstones && t.capstone) continue; const n = Math.min(left, t.maxRank); if (n > 0) { ranks[t.id] = n; left -= n; } }
  }
  pw.silently(() => pw.restore({ owned: ids, ranks, slots: undefined }, 120));
}
const all = (): AbilityDef[] => [...pack.powers.flatMap((p) => p.abilities), ...pack.synergies.map((s) => s.ability!)];
const owners = (id: string): PowerId[] => pack.synergies.find((s) => s.ability?.id === id)?.powers ?? [id.split('.')[0] as PowerId];

function reset() {
  pw.stopAll(); pw.silently(() => pw.restore({ owned: [], ranks: {}, slots: undefined }, 0));
  ctx.monsters.despawn(); fx.clear(); ctx.render.setWeather({}, 0); ctx.cam.setCinematic(null);
  pl.teleport(origin); pl.statuses.clear(); ctx.cam.yaw = pl.yaw = yaw; ctx.cam.pitch = -0.1; g.rig.snap();
  g.render.pipeline.cut(); foes = []; aim = null; dealt = impacts = 0;
}
const at = (x: number, y: number, z: number) => V(x, y, z).applyAxisAngle(V(0, 1, 0), yaw).add(origin);
function crowd(d = 16, n = 6, spread = 5, hp = 1e9) {
  for (let i = 0; i < n; i++) {
    const a = i * 2.4, r = i ? spread * (0.5 + 0.5 * ((i * 0.37) % 1)) : 0;
    const e = ctx.monsters.spawn('brute', at(Math.cos(a) * r, 0, -d + Math.sin(a) * r), { level: ctx.game.state.level });
    e.maxHealth = e.health = hp; foes.push(e);
  }
  aim = { e: foes[0], p: foes[0].position.clone() };
}
function cam(p: number[], t: number[], fov = 58) {
  const P = at(p[0], p[1], p[2]), T = at(t[0], t[1], t[2]);
  ctx.cam.setCinematic((_: number, c: THREE.PerspectiveCamera) => { c.position.copy(P); c.lookAt(T); if (c.fov !== fov) { c.fov = fov; c.updateProjectionMatrix(); } });
}
function cast(id: string) {
  pw.resetCooldowns(); pl.energy = pl.maxEnergy;
  const slot = pw.slotOf(id) ?? 'slot6'; if (!pw.slotOf(id)) pw.equip(slot, id);
  g.input.press(slot); g.step(1, 1 / 30, false);
  return slot;
}
const release = (slot: string) => g.input.release(slot);
const step = (n = 1, draw = false) => { for (let i = 0; i < n; i++) { g.step(1, 1 / 30, draw); fx.sync(); } };
const grab = (dt = 1 / 30) => { g.step(1, dt, true); return g.render.renderer.domElement.toDataURL('image/jpeg', 0.9); };

const WIDE = new Set(['lightning.storm', 'radiation.atomicBlast', 'syn.ionStorm', 'syn.meltdown', 'syn.fusionIgnition']);
const WHEN: Record<string, number> = { 'lightning.bolt': 0.07, 'lightning.ball': 1.3, 'lightning.coil': 1.25, 'lightning.lance': 1.3, 'lightning.storm': 3.5, 'radiation.neutrinoBolt': 0.3, 'syn.meltdown': 5.5, 'syn.fusionIgnition': 3.5, 'radiation.irradiate': 0.7, 'radiation.metabolism': 0.3, 'radiation.gammaBeam': 1, 'radiation.atomicBlast': 4.5, 'syn.cherenkovCascade': 0.8 };
function stage(id: string, pts = 20) {
  reset(); const o = owners(id); loadout(o, o.length > 1 ? Math.min(pts, 20) : pts);
  const wide = WIDE.has(id), syn = id.startsWith('syn.');
  if (id === 'radiation.atomicBlast') { crowd(70, 6, 8); cam([-6, 6, 30], [0, 24, -70], 62); }
  else if (wide) { crowd(35, 7, 8); cam([-6, 5, 20], [0, 16, -35], 68); }
  else { crowd(id === 'radiation.metabolism' || id === 'syn.falloutShroud' ? 6 : 15); cam(syn ? [-9, 7, 8] : [-6, 3, 5], [0, syn ? 3 : 1.5, syn ? -13 : -10]); }
  step(5);
  const slot = cast(id);
  return { slot, when: WHEN[id] ?? 2.5 };
}
function shoot(id: string, when?: number) {
  const s = stage(id); const n = Math.round((when ?? s.when) * 30);
  for (let i = 0; i < n; i++) { if (i === 36 && id === 'lightning.lance') release(s.slot); if (i === 2 && !/lance|Beam/.test(id)) release(s.slot); step(1); }
  const img = grab(); release(s.slot); return img;
}
/** Run one ability to completion without drawing. */
function exercise(id: string) {
  const s = stage(id, 40); const f0 = fx.spawned;
  step(45); release(s.slot); step(300);
  return { id, dealt: Math.round(dealt), impacts, fx: fx.spawned - f0, weather: ctx.render.weather?.storm };
}

(window as any).__f = { g, ctx, fx, E, pack, talentLog, ready: () => Promise.all(loading), loadout, reset, crowd, cam, cast, release, step, grab, stage, shoot, exercise, at, ids: () => all().map((a) => a.id),
  setOrigin: (x: number, y: number, z: number, heading = 0) => { origin = V(x, y, z); yaw = heading; },
  /** The open promenade of the engine's stub world, facing east. */ quay: () => { origin = V(-60, 3, -95); yaw = -Math.PI / 2; }, setAim: (e: Entity | null, p?: THREE.Vector3) => { aim = e || p ? { e, p: p ?? e!.position.clone() } : null; }, foes: () => foes, stats: () => ({ dealt, impacts }) };
