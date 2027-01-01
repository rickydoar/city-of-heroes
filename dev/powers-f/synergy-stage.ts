// Stages the synergies of packs F and G on a city street in the real game. Driven by synergy-shots.mjs.
import * as THREE from 'three';
import type { Entity, GameContext, SynergyDef } from '@/contracts';
import { makeRng } from '@/core/util';
import { preload } from '@/monsters/monster';
import { synergies as synF } from '@/powers/f/synergies';
import { synergies as synG } from '@/powers/g/synergies';
import { getFx as fxF } from '@/powers/f/vfx/fx';
import { getFx as fxG } from '@/powers/g/vfx/fx';
import { loading as loadF } from '@/powers/f/vfx/assets';
import { loading as loadG } from '@/powers/g/vfx/assets';

const g = (window as any).__game, ctx: GameContext = g.ctx, pl: any = ctx.player, pw: any = ctx.powers, mon: any = ctx.monsters, game: any = ctx.game;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const all: SynergyDef[] = [...synF, ...synG];
const KINDS = ['werewolf', 'rotstag', 'stalker', 'ursine', 'werewolf', 'hound', 'rotstag', 'werewolf'];

/** d: distance to the pack, spread, pitch of the camera, clip: [from, to] seconds kept for video, path: [right, forward] of each foe. */
interface Shot { d: number; path?: [number, number][]; kinds?: string[]; spread?: number; pitch?: number; stills: number[]; clip: [number, number][]; n?: number }
const SHOTS: Record<string, Shot> = {
  ionStorm: { d: 32, spread: 7, pitch: 0.12, stills: [0.4, 2.45, 5.95, 7.2], clip: [[0, 2.2], [5.3, 7.6]] },
  fulguriteField: { d: 24, spread: 6, pitch: 0.03, stills: [0.6, 2.15, 4.3, 5.4], clip: [[0, 2], [3.6, 5.6]] },
  meltdown: { d: 30, spread: 7, pitch: 0.08, stills: [0.5, 2.8, 4.6, 5.3], clip: [[0, 2.2], [3.8, 7]] },
  falloutShroud: { d: 9, spread: 5, pitch: -0.1, stills: [0.5, 2.5, 6.25, 7.4], clip: [[0, 2.4], [5.7, 7.6]] },
  isotopeSwarm: { d: 18, spread: 5, pitch: 0.02, stills: [1.3, 2.5, 4.6, 5.8], clip: [[0.3, 2.8], [4.2, 5.8]] },
  ballLightningWell: { d: 22, spread: 6, pitch: 0.12, stills: [0.7, 2.6, 5.7, 6.6], clip: [[0, 2.6], [4.9, 6.8]] },
  cherenkovCascade: { d: 16, path: [[-6, 16], [-1, 20], [5, 22], [8, 28], [3, 32], [-3, 34], [-7, 39], [-3, 44]], pitch: 0, stills: [0.6, 1.4, 3.3, 4.1], clip: [[0, 5]] },
  fusionIgnition: { d: 38, spread: 8, pitch: 0.14, stills: [1, 3.6, 5.4, 6.2], clip: [[1, 3], [4.6, 8]] },
  superconductor: { d: 24, spread: 6, pitch: 0.03, stills: [0.6, 2.45, 6.2, 7.2], clip: [[0, 2.4], [5.5, 7.4]] },
  permafrost: { d: 28, spread: 7, pitch: 0, stills: [0.6, 1.6, 3.5, 6.3], clip: [[0, 2.6], [5.8, 7.4]] },
  absoluteZeroDash: { d: 26, path: [[-6, 26], [-7, 33], [-3, 39], [3, 39], [7, 33], [6, 26], [0, 22]], kinds: ['werewolf', 'hound'], pitch: -0.14, stills: [1.15, 1.6, 2.05, 2.8], clip: [[0, 3.4]] },
  avalancheFist: { d: 24, spread: 6, pitch: -0.02, stills: [0.25, 0.9, 1.6, 3.2], clip: [[0, 3.8]] },
};

let O = V(), YAW = 0;
const at = (x: number, f: number) => {
  const fx = -Math.sin(YAW), fz = -Math.cos(YAW);
  const p = V(O.x + fx * f - fz * x, 0, O.z + fz * f + fx * x);
  p.y = ctx.world.floorHeight(p.x, p.z, O.y + 6);
  return p;
};
const step = (n = 1, dt = 1 / 30) => { for (let i = 0; i < n; i++) g.step(1, dt, false); };
const tick = (dt: number, draw: boolean) => { g.step(1, dt, draw); t += dt; };

/** Candidate streets: long, flat, sunlit, with buildings on both sides. */
function scout(cx?: number, cz?: number, r = 500) {
  const w = ctx.world, s = cx === undefined ? w.startPoint.clone() : V(cx, 0, cz), sun = ctx.render.uniforms.sunDir.value.clone().normalize();
  const out: any[] = [];
  for (const rd of w.roadsNear(s, r)) {
    if (rd.width < 12 || rd.kind === 'path' || rd.kind === 'highway' || rd.kind === 'rail') continue;
    for (let i = 0; i < rd.points.length - 1; i += 3) for (const sg of [1, -1]) {
      const a = rd.points[i], d = rd.points[i + 1].clone().sub(a).setY(0); if (d.length() < 3) continue; d.normalize().multiplyScalar(sg);
      const y = w.groundHeight(a.x, a.z); if (Math.abs(w.floorHeight(a.x, a.z, y + 200) - y) > 1) continue;
      const o = V(a.x, y + 2, a.z), sd = V(-d.z, 0, d.x);
      if ([-6, 0, 6].some((k) => w.raycast(o.clone().addScaledVector(sd, k), d, 110)) || w.raycast(o, d.clone().negate(), 14)) continue;
      let ok = true, lit = 0, walls = 0;
      for (let f = 0; f <= 80; f += 10) {
        const q = o.clone().addScaledVector(d, f);
        if (w.isWater(q.x, q.z) || Math.abs(w.groundHeight(q.x, q.z) - y) > 2.5) { ok = false; break; }
        if (!w.raycast(q, sun, 200)) lit++;
        for (const k of [1, -1]) if (w.raycast(q, sd.clone().multiplyScalar(k), 40)) walls++;
      }
      if (!ok) continue;
      const back = -(sun.x * d.x + sun.z * d.z);
      out.push({ x: +a.x.toFixed(1), y: +y.toFixed(2), z: +a.z.toFixed(1), yaw: +Math.atan2(-d.x, -d.z).toFixed(3), w: rd.width, lit, walls, back: +back.toFixed(2), score: lit * 2 + walls + rd.width * 0.5 + back * 4 });
    }
  }
  out.sort((a, b) => b.score - a.score);
  const pick: any[] = [];
  for (const c of out) if (pick.length < 12 && pick.every((p) => Math.hypot(p.x - c.x, p.z - c.z) > 60)) pick.push(c);
  return pick;
}

async function settle(n = 10) { for (let i = 0; i < n; i++) { step(4); await wait(60); } }
function place() { pl.teleport(O.clone()); pl.statuses.clear(); g.rig.yaw = pl.yaw = YAW; g.rig.pitch = -0.06; g.rig.snap(); g.render.pipeline.cut(); }
async function go(x: number, y: number, z: number, yaw: number) { O = V(x, y, z); YAW = yaw; place(); await settle(15); }

let clearExtra: (() => void) | undefined;
let target: Entity | null = null, aimAt = V(), foes: Entity[] = [], t = 0, dealt = 0;
ctx.events.on('entity:damaged', (ev: any) => { if (ev.target !== pl) dealt += ev.dealt; });

async function init() {
  const m: any = ctx.missions;
  for (let i = 0; m && !m.loaded && i < 200; i++) await wait(100);
  fxF(ctx); fxG(ctx);
  const extra = Object.values(import.meta.glob<{ synFx(c: GameContext): { clear(): void } }>('/src/powers/f/syn/kit.ts'));
  for (const load of extra) { const f = (await load()).synFx(ctx); clearExtra = () => f.clear(); }
  await Promise.all([...loadF, ...loadG, ...KINDS.map((k) => preload(k))]);
  pl.aimPoint = () => {
    const e = target?.alive ? target : null;
    return { point: e ? e.position.clone().setY(e.position.y + e.height * 0.55) : aimAt.clone(), entity: e, normal: V(0, 1, 0) };
  };
  pl.aimRay = () => { const o = pl.position.clone().setY(pl.position.y + 1.4); return { origin: o, dir: aimAt.clone().setY(aimAt.y + 1).sub(o).normalize() }; };
  return all.map((s) => s.id.slice(4));
}

function clean() {
  pw.stopAll(); pw.silently(() => pw.restore({ owned: [], ranks: {}, slots: undefined }, 0));
  mon.despawn(); fxF(ctx).clear(); fxG(ctx).clear(); clearExtra?.();
  g.destruction?.reset?.();
  (ctx.city as any).debug?.fx.clearEmitters?.();
  step(120, 0.1); // let smoke from the previous shot disperse
  g.destruction?.reset?.();
  const c: any = (ctx.city as any).debug;
  if (c) { c.traffic.reset(); c.crowd?.reset(); c.street.reset(); c.fx.clearEmitters?.(); for (const p of [...c.props.active]) c.props.destroy(p); }
  ctx.city.density = 0.6;
  ctx.events.emitAny('stage:quiet', { point: at(0, 20), radius: 45 });
}

async function begin(id: string, o: { level?: number; active?: boolean; hp?: number } = {}) {
  const s = all.find((q) => q.id === 'syn.' + id)!, sh = SHOTS[id];
  clean();
  const seed = 11 + all.indexOf(s);
  ctx.rand = makeRng(seed); Math.random = makeRng(seed * 977); mon.rand = makeRng(seed * 31);
  const level = o.level ?? 50;
  game.startDebug({ level, powers: s.powers });
  (ctx.missions as any)?.reset?.();
  game.addXp = () => {};
  mon.ambientSpawning = false; mon.despawn(); mon.passive = !o.active;
  place(); const yaw = YAW + 0.16; g.rig.yaw = yaw; g.rig.pitch = sh.pitch ?? 0; g.rig.snap();
  await settle(8);
  g.rig.yaw = yaw; pl.yaw = YAW; g.rig.pitch = sh.pitch ?? 0;
  foes = [];
  const n = sh.path?.length ?? sh.n ?? 8, sp = sh.spread ?? 6;
  for (let i = 0; i < n; i++) {
    const a = i * 2.4, r = i ? sp * (0.55 + 0.45 * ((i * 0.37) % 1)) : 0;
    const spot = sh.path ? at(...sh.path[i]) : at(Math.cos(a) * r, sh.d + Math.sin(a) * r);
    const e = mon.spawn(sh.kinds ? sh.kinds[i % sh.kinds.length] : KINDS[i % KINDS.length], spot, { level, alert: !!o.active });
    e.yaw = Math.atan2(-(O.x - e.position.x), -(O.z - e.position.z));
    e.maxHealth = e.health = e.maxHealth * (o.hp ?? 6);
    foes.push(e);
  }
  target = foes[0]; aimAt = at(0, sh.d);
  step(20);
  g.render.pipeline.cut();
  for (let i = 0; i < 2; i++) g.step(1, 1 / 30, true);
  const ab = s.ability!.id;
  pw.resetCooldowns(); pl.energy = pl.maxEnergy;
  let slot = pw.slotOf(ab); if (!slot) { slot = 'synergy1'; pw.equip(slot, ab); }
  dealt = 0; t = 0;
  g.input.press(slot); g.step(1, 1 / 60, false); g.input.release(slot); g.step(1, 1 / 60, false);
  t = 1 / 30;
  return { name: s.name, powers: s.powers, active: pw.activeSynergies().some((q: SynergyDef) => q.id === s.id), ...sh };
}

const grab = (q = 0.9) => g.render.renderer.domElement.toDataURL('image/jpeg', q);
function advance(to: number) { while (t < to - 1e-4) tick(Math.min(1 / 30, to - t), false); }
function still(to: number) { advance(to - 0.05); for (let i = 0; i < 2; i++) tick(1 / 40, true); return grab(); }
function frame(dt: number) { tick(dt, true); return grab(0.92); }
function look() { for (let i = 0; i < 4; i++) g.step(1, 1 / 30, true); return grab(); }

(window as any).__syn = { g, ctx, init, scout, go, begin, still, frame, advance, look, grab, SHOTS, stats: () => ({ dealt: Math.round(dealt), t, errors: g.errors() }) };
