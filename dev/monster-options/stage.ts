// Stages one design direction inside the running game with a fixed camera and 4 PM light.
// From the console of a `?manual&fixedres&freeze&nolock&ambient=0&time=16` session:
//   const S = await import('/dev/monster-options/stage.ts'); await S.setup(); await S.show('ossuary');
import * as THREE from 'three';
import { spawnOption, pose, type Kind } from './options';

const G = (window as any).__game, c = G.ctx, W = c.world;
export const SPOT = { x: 1110, z: -574, yaw: 0.79, hour: 16, lane: 3.2 };
export const CAM = { p: [0, 1.4, -5.7], t: [0, 1.35, 0], fov: 37 };
export const CAST: { kind: Kind; r: number; f: number; turn: number }[] = [
  { kind: 'hound', r: -1.2, f: -0.2, turn: 1.05 },
  { kind: 'stalker', r: 1.2, f: 0.5, turn: -0.45 },
];
const O = new THREE.Vector3();
let live: Awaited<ReturnType<typeof spawnOption>>[] = [];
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

export async function show(id: string, bust = '') {
  for (const { m } of live) m.dispose();
  live = await Promise.all(CAST.map((k) => spawnOption(id, k.kind, bust)));
  live.forEach(({ m, an }, i) => {
    const k = CAST[i]; m.root.position.copy(at(k.r, 0, k.f)); m.root.rotation.y = SPOT.yaw + Math.PI + k.turn;
    c.scene.add(m.root); pose(an, { lookYaw: -k.turn * 0.5 });
  });
  draw();
}

export function draw(n = 12) {
  G.render.pipeline.cut?.(); G.render.pipeline.snapExposure = true;
  for (let i = 0; i < n; i++) G.step(1, 1 / 60, true);
}
