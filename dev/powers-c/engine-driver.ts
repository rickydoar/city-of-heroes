// Drives pack C inside the real engine. Load from the page with import('/dev/powers-c/engine-driver.ts').
import * as THREE from 'three';
import type { Entity, PowerDef, PowerId } from '@/contracts';
import { pack, procLog } from '@/powers/c';
import { kitOf } from '@/powers/c/core/kit';
import { hub } from '@/powers/c/core/world';
import { assetsReady } from '@/powers/c/fx/assets';

const g = (window as any).__game, ctx = g.ctx, pw = ctx.powers, pl = ctx.player, h = hub(ctx);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
g.step(10, 1 / 30, false);
const origin = pl.position.clone(); let yaw = pl.yaw;
let aim: { e: Entity | null; p: THREE.Vector3 } | null = null, foes: Entity[] = [];
const byType: Record<string, number> = {};
const realAim = pl.aimPoint.bind(pl), realRay = pl.aimRay.bind(pl);
pl.aimPoint = (d?: number) => {
  if (!aim) return realAim(d);
  const e = aim.e?.alive ? aim.e : null;
  return { point: e ? e.position.clone().setY(e.position.y + e.height * 0.55) : aim.p.clone(), entity: e, normal: V(0, 1, 0) };
};
pl.aimRay = () => (aim ? { origin: ctx.camera.position.clone(), dir: aim.p.clone().sub(ctx.camera.position).normalize() } : realRay());
ctx.events.on('entity:damaged', (ev: any) => { if (ev.target !== pl) byType[ev.info.type] = (byType[ev.info.type] ?? 0) + ev.dealt; });

// Stand-ins for partner powers that are not in this build.
for (const s of pack.synergies) for (const id of s.powers) if (!pw.defs.has(id)) {
  const node = { id: `${id}.stub`, name: 'stub', description: '', branch: 'x', tier: 0, col: 0, maxRank: 40 };
  const def = { id, name: id, tagline: '', description: '', color: '#888', color2: '#aaa', damageType: 'energy', icon: '', branches: [], baseAbility: '', abilities: [], talents: [node], install() {} } as PowerDef;
  pw.defs.set(id, def); pw.nodes.set(node.id, { def, node });
}

// Face down the most open direction.
let best = -1;
for (let i = 0; i < 32; i++) {
  const a = (i / 32) * Math.PI * 2, d = V(-Math.sin(a), 0, -Math.cos(a)), hit = ctx.world.raycast(origin.clone().setY(origin.y + 3), d, 150);
  const free = hit ? hit.dist : 150;
  if (free > best) { best = free; yaw = a; }
}
const at = (x: number, y: number, z: number) => V(x, y, z).applyAxisAngle(V(0, 1, 0), yaw).add(origin);
const ground = (x: number, z: number) => { const p = at(x, 0, z); p.y = h.floor(p.x, p.z, origin.y + 6); return p; };

function loadout(ids: PowerId[], pts: number) {
  const ranks: Record<string, number> = {};
  for (const id of ids) {
    const def: PowerDef = pw.defs.get(id); let left = pts;
    for (const t of [...def.talents].sort((a, b) => (a.grants ? a.tier - 3 : a.tier) - (b.grants ? b.tier - 3 : b.tier))) { const n = Math.min(left, t.maxRank); if (n > 0) { ranks[t.id] = n; left -= n; } }
  }
  pw.silently(() => pw.restore({ owned: ids, ranks, slots: undefined }, 120));
}
function reset() {
  g.input.clear(); pw.stopAll(); pw.silently(() => pw.restore({ owned: [], ranks: {}, slots: undefined }, 0));
  ctx.monsters.despawn(); h.reset(); ctx.render.setWeather({}, 0); ctx.cam.setCinematic(null);
  pl.teleport(origin); pl.statuses.clear(); ctx.cam.yaw = pl.yaw = yaw; ctx.cam.pitch = -0.1; g.rig.snap(); g.render.pipeline.cut();
  foes = []; aim = null; for (const k in byType) delete byType[k]; for (const k in procLog) delete procLog[k];
}
function crowd(d = 16, n = 5, spread = 4) {
  const kind = ctx.monsters.catalog[0]?.kind ?? 'brute';
  for (let i = 0; i < n; i++) {
    const a = i * 2.4, r = i ? spread : 0, e = ctx.monsters.spawn(kind, ground(Math.cos(a) * r, -d + Math.sin(a) * r), { level: ctx.game.state.level });
    e.maxHealth = e.health = 1e9; foes.push(e);
  }
  aim = { e: foes[0], p: foes[0].position.clone().setY(foes[0].position.y + 1) };
}
function cam(p: number[], t: number[]) {
  const P = at(p[0], p[1], p[2]), T = at(t[0], t[1], t[2]);
  ctx.cam.setCinematic((_: number, c: THREE.PerspectiveCamera) => { c.position.copy(P); c.lookAt(T); });
}
function cast(id: string) {
  pw.resetCooldowns(); pl.energy = pl.maxEnergy;
  const slot = pw.slotOf(id) ?? 'slot6'; if (!pw.slotOf(id)) pw.equip(slot, id);
  g.input.press(slot); g.step(1, 1 / 30, false);
  return slot;
}
const release = (slot: string) => g.input.release(slot);
const step = (n = 1) => g.step(n, 1 / 30, false);
const grab = () => { for (let i = 0; i < 3; i++) g.step(1, 1 / 60, true); return g.render.renderer.domElement.toDataURL('image/jpeg', 0.9); };
const depthOn = () => (h.fx as any).alpha.mesh.material.uniforms.uDepthP.value.z > 0;

(window as any).__c = { g, ctx, h, procLog, byType, ready: assetsReady, loadout, reset, crowd, cam, cast, release, step, grab, at, ground, depthOn, free: best,
  kit: (id: string) => kitOf(ctx, id), foes: () => foes, setAim: (e: Entity | null, p?: THREE.Vector3) => { aim = { e, p: p ?? e!.position.clone() }; } };
