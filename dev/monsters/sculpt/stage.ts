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

/** Posed silhouette points in the stage frame (r, y, f). */
function silhouette(m: (typeof live)[number]['m']) {
  const fx = -Math.sin(SPOT.yaw), fz = -Math.cos(SPOT.yaw), pos = m.asset.geo.attributes.position, v = new THREE.Vector3(), out: THREE.Vector3[] = [];
  m.root.updateMatrixWorld(true); m.mesh.skeleton.update();
  for (let i = 0; i < pos.count; i += 23) {
    m.mesh.getVertexPosition(i, v).applyMatrix4(m.mesh.matrixWorld).sub(O);
    out.push(new THREE.Vector3(-v.x * fz + v.z * fx - SPOT.lane, v.y, v.x * fx + v.z * fz));
  }
  return out;
}

export async function show(kinds: string[], o: { draft?: boolean; variant?: boolean } = {}) {
  for (const { m } of live) m.dispose();
  live = await Promise.all(kinds.map((k) => spawn(k, o)));
  const tall = Math.max(...live.map(({ m, def }) => m.asset.size.y * def.scale));
  const spans = live.map(({ m, an, def }, i) => {
    const turn = live.length === 1 ? (m.asset.size.z > m.asset.size.y * 1.6 ? 1.0 : 0.7) : (i < live.length / 2 ? 1 : -1) * (m.asset.meta.rig === 'biped' && !m.asset.meta.thero ? 0.5 : 0.9);
    m.root.scale.setScalar(def.scale); m.root.position.copy(at(0, def.fly ? 0.6 * def.scale : 0, 0)); m.root.rotation.y = SPOT.yaw + Math.PI + turn;
    c.scene.add(m.root); pose(an, { lookYaw: -turn * 0.5 });
    return new THREE.Box3().setFromPoints(silhouette(m));
  });
  const gap = 0.3 + tall * 0.1, total = spans.reduce((a, b) => a + b.max.x - b.min.x, 0) + gap * (live.length - 1);
  let x = -total / 2 - Math.max(0, Math.min(SPOT.lane, total / 2 - 2.5));
  const pts: THREE.Vector3[] = [];
  live.forEach(({ m, def }, i) => {
    const b = spans[i]; m.root.position.copy(at(x - b.min.x, def.fly ? 0.6 * def.scale : 0, 0)); x += b.max.x - b.min.x + gap;
    pts.push(...silhouette(m));
  });
  // fit the camera to the posed silhouettes; low, long creatures are seen from a little higher
  const box = new THREE.Box3().setFromPoints(pts), mid = box.getCenter(new THREE.Vector3()), size = box.getSize(new THREE.Vector3());
  const tv = Math.tan((CAM.fov * Math.PI) / 360), th = tv * (innerWidth / innerHeight);
  const pitch = THREE.MathUtils.clamp(0.3 - (size.y / Math.max(size.x, size.z)) * 0.3, 0.04, 0.28) + (live.some(({ def }) => def.fly) ? 0.12 : 0);
  const sp = Math.sin(pitch), cp = Math.cos(pitch);
  let dist = 3;
  for (let k = 0; k < 3; k++) {
    dist = 3; let x0 = 9, x1 = -9, y0 = 9, y1 = -9;
    const proj = pts.map((p) => { const d = p.clone().sub(mid); return [d.x, d.y * cp + d.z * sp, d.z * cp - d.y * sp]; });
    for (const [px, py, pz] of proj) dist = Math.max(dist, Math.abs(px) / (th * 0.78) - pz, Math.abs(py) / (tv * 0.72) - pz);
    for (const [px, py, pz] of proj) { const u = px / (dist + pz), w = py / (dist + pz); x0 = Math.min(x0, u); x1 = Math.max(x1, u); y0 = Math.min(y0, w); y1 = Math.max(y1, w); }
    if (k < 2) { const up = ((y0 + y1) / 2) * dist; mid.x += ((x0 + x1) / 2) * dist; mid.y += up * cp; mid.z += up * sp; }
  }
  const gy = at(mid.x, 0, mid.z).y - O.y, gc = at(mid.x, 0, mid.z - dist * cp).y - O.y;
  CAM.t = [mid.x, mid.y - gy, mid.z]; CAM.p = [mid.x, Math.max(0.8, mid.y + dist * sp - gc), mid.z - dist * cp];
  draw();
}

export function draw(n = 6) {
  G.render.pipeline.cut?.(); G.render.pipeline.snapExposure = true;
  for (let i = 0; i < n; i++) G.step(1, 1 / 60, true);
}
