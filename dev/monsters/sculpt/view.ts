// view.html?k=hound[,stalker][&draft][&v][&lod=1][&low][&act=bite&t=0.6][&sp=4][&sheet][&portrait]
import * as THREE from 'three';
import { makeEnv } from '../env';
import { sharedUniforms } from '@/monsters/material';
import { CREATURES } from '@/monsters/creatures';
import { input, pose, spawn } from './common';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? +q.get(k)! : d);
const portrait = q.has('portrait');
const env = await makeEnv({ rot: num('rot', 0.6), ground: portrait ? 'shadow' : 'asphalt', extent: 6 });
const kinds = (q.get('k') || Object.keys(CREATURES).join(',')).split(',');
const items = await Promise.all(kinds.map((k) => spawn(k, { draft: q.has('draft'), variant: q.has('v'), low: q.has('low') })));
for (const { m } of items) { env.scene.add(m.root); m.setLevel(num('lod', 0)); }
sharedUniforms.uTime.value = 1;

function frame(it: (typeof items)[number], a: number, dist = 1.75, lift = 0.25) {
  const b = it.m.asset.geo.boundingBox!, s = it.m.asset.size, c = b.getCenter(new THREE.Vector3());
  const R = Math.max(s.x, s.y, s.z) * dist;
  env.camera.position.set(c.x + Math.sin(a) * R, c.y + R * lift, c.z - Math.cos(a) * R); env.camera.lookAt(c);
  env.follow(new THREE.Vector3(), Math.max(4, R));
}

const W = innerWidth, H = innerHeight;
if (portrait) {
  const it = items[0]; for (const o of env.backdrop) o.visible = false;
  env.renderer.setClearColor(0x000000, 0);
  pose(it.an, { lookYaw: 0.3 });
  const a = num('a', 0.7); frame(it, a, 3, 0.15);
  // fit the projected silhouette
  const cam = env.camera; cam.updateMatrixWorld(true);
  const pos = it.m.asset.geo.attributes.position, v = new THREE.Vector3(); let ext = 0, x0 = 9, x1 = -9, y0 = 9, y1 = -9;
  it.m.root.updateMatrixWorld(true); it.m.mesh.skeleton.update();
  for (let i = 0; i < pos.count; i += 7) { it.m.mesh.getVertexPosition(i, v); v.project(cam); x0 = Math.min(x0, v.x); x1 = Math.max(x1, v.x); y0 = Math.min(y0, v.y); y1 = Math.max(y1, v.y); }
  ext = Math.max(x1 - x0, y1 - y0) * 1.06;
  cam.setViewOffset(W, H, ((x0 + x1) / 2 + 1 - ext / 2) / 2 * W, (1 - (y0 + y1) / 2 - ext / 2) / 2 * H, ext / 2 * W, ext / 2 * H);
  env.renderer.render(env.scene, cam);
  (window as any).__png = env.renderer.domElement.toDataURL('image/webp', 0.9);
} else if (q.has('sheet')) {
  const cols = 4, rows = 2 * items.length, cw = Math.floor(W / cols), ch = Math.floor(H / rows);
  const out = document.createElement('canvas'); out.width = W; out.height = H; const g = out.getContext('2d')!;
  env.renderer.setSize(cw, ch); env.camera.aspect = cw / ch; env.camera.updateProjectionMatrix();
  for (const { m } of items) m.root.visible = false;
  let i = 0;
  for (const it of items) {
    const acts = [...new Set(it.def.attacks.map((a) => (a.kind === 'leap' || a.kind === 'dive' ? 'leap' : a.act)))];
    const sp = it.def.speed / it.def.scale;
    const shots: [number, any, string?][] = [[0.7, {}], [1.57, {}], [2.6, {}], [1.1, { speed: sp * 0.7 }],
      [0.9, { act: acts[0], actT: 0.45 }], [0.9, { act: acts[0], actT: 0.62 }], [0.9, { act: acts[1] ?? acts[0], actT: 0.62 }], [0.9, {}, 'dead']];
    for (const [a, o, dead] of shots) {
      it.m.root.visible = true; it.an.reset(); if (dead) it.an.die(0);
      pose(it.an, o, dead ? 2 : 1.1); frame(it, a, num("d", 1.45));
      env.renderer.render(env.scene, env.camera);
      g.drawImage(env.renderer.domElement, (i % cols) * cw, Math.floor(i / cols) * ch); i++;
    }
    it.m.root.visible = false;
  }
  env.renderer.domElement.replaceWith(out);
} else {
  const it = items[0]; const o = { act: (q.get('act') || 'none') as any, actT: num('t', 0), speed: num('sp', 0) };
  pose(it.an, o); frame(it, num('a', 0.7), num('d', 1.75)); env.render();
  if (!q.has('still')) {
    let last = performance.now(), clock = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.05, (now - last) / 1000); last = now; clock += dt; sharedUniforms.uTime.value += dt;
      it.an.update(dt, input({ ...o, actT: q.has('t') ? o.actT : (clock / 1.6) % 1 }));
      frame(it, num('a', 0.7) + clock * 0.2, num('d', 1.75)); env.render(); requestAnimationFrame(loop);
    };
    requestAnimationFrame(loop);
  }
}
(window as any).__items = items; (window as any).__ready = true;
