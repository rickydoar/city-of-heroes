// Stages remade creatures inside the running game with a fixed camera and 4 PM light.
import * as THREE from 'three';
import { pose, spawn } from './common';

const G = (window as any).__game, c = G.ctx, W = c.world;
export const SPOT = { x: 1110, z: -574, yaw: 0.79, hour: 16, lane: 3.2 };
export const CAM = { p: [0, 1.4, -5.7], t: [0, 1.35, 0], fov: 37 };
const O = new THREE.Vector3();
let live: Awaited<ReturnType<typeof spawn>>[] = [];
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Stage frame: +f away from the camera, +r to screen right. */
function at(r: number, y: number, f: number) {
  r += SPOT.lane;
  const fx = -Math.sin(SPOT.yaw), fz = -Math.cos(SPOT.yaw);
  const p = new THREE.Vector3(O.x + fx * f - fz * r, 0, O.z + fz * f + fx * r);
  p.y = W.floorHeight(p.x, p.z, O.y + 4) + y; return p;
}

export async function setup(spot: Partial<typeof SPOT> = {}) {
  Object.assign(SPOT, spot);
  document.getElementById('boot')?.remove();
  c.monsters.ambientSpawning = false; c.monsters.despawn(); c.monsters.passive = true;
  G.render.setTimeOfDay(SPOT.hour);
  O.set(SPOT.x, W.groundHeight(SPOT.x, SPOT.z), SPOT.z); O.y = W.floorHeight(O.x, O.z, O.y + 3);
  G.player.teleport(O.clone()); G.player.avatar.setVisible(false);
  c.uiRoot.style.display = 'none';
  c.city.density = 0; c.city.clear?.(O, 80);
  c.events.emitAny('stage:clear', { id: 'monster-options', areas: [{ x: O.x, z: O.z, r: 14 }] });
  c.events.emitAny('stage:quiet', { point: O.clone(), radius: 120 });
  c.cam.setCinematic((_: number, k: THREE.PerspectiveCamera) => {
    k.position.copy(at(...(CAM.p as [number, number, number]))); k.lookAt(at(...(CAM.t as [number, number, number])));
    if (k.fov !== CAM.fov) { k.fov = CAM.fov; k.updateProjectionMatrix(); }
  });
  G.step(10, 1 / 30, false); W.settle?.(c.camera.position);
  for (let i = 0; i < 8; i++) { G.step(10, 1 / 30, false); await wait(300); }
  c.city.clear?.(O, 80); G.step(30, 1 / 30, false);
  return { sun: G.render.sunDirection.toArray(), time: G.render.timeOfDay };
}

export async function show(kinds: string[], o: { draft?: boolean; variant?: boolean } = {}) {
  for (const { m } of live) m.dispose();
  live = await Promise.all(kinds.map((k) => spawn(k, o)));
  const ext = live.map(({ m, def }) => Math.max(m.asset.size.x, m.asset.size.z * 0.8) * def.scale);
  const tall = Math.max(...live.map(({ m, def }) => m.asset.size.y * def.scale));
  const total = ext.reduce((a, b) => a + b, 0) + 0.6 * (live.length - 1);
  const dist = Math.max(5, (total * 1.15) / (2 * Math.tan((CAM.fov * Math.PI) / 360) * 1.78), (tall * 1.7) / (2 * Math.tan((CAM.fov * Math.PI) / 360)));
  CAM.p = [0, tall * 0.65 + 0.3, -dist]; CAM.t = [0, tall * 0.55, 0];
  let x = -total / 2 - Math.max(0, Math.min(SPOT.lane, total / 2 - 2.5));
  live.forEach(({ m, an, def }, i) => {
    const turn = live.length === 1 ? 0.8 : (i < live.length / 2 ? 1 : -1) * (m.asset.meta.rig === 'biped' ? 0.5 : 1.0);
    m.root.scale.setScalar(def.scale); m.root.position.copy(at(x + ext[i] / 2, def.fly ? 0.5 : 0, 0)); m.root.rotation.y = SPOT.yaw + Math.PI + turn;
    x += ext[i] + 0.6; c.scene.add(m.root); pose(an, { lookYaw: -turn * 0.5 });
  });
  draw();
}

export function draw(n = 12) {
  G.render.pipeline.cut?.(); G.render.pipeline.snapExposure = true;
  for (let i = 0; i < n; i++) G.step(1, 1 / 60, true);
}
