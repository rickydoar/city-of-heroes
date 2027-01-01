// Preview of one design direction: view.html?o=ossuary[&k=hound][&a=0.5][&act=swipe&t=0.6][&sp=4]
import * as THREE from 'three';
import { makeEnv } from '../monsters/env';
import { sharedUniforms } from '@/monsters/material';
import { OPTIONS, spawnOption, pose, type Kind } from './options';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? +q.get(k)! : d);
const env = await makeEnv({ rot: num('rot', 0), ground: 'asphalt', extent: 5 });
const id = q.get('o') || OPTIONS[0].id;
const kinds = (q.get('k') || 'hound,stalker').split(',') as Kind[];
const a = num('a', 0.5);
const right = new THREE.Vector3(-Math.cos(a), 0, -Math.sin(a));
const items = await Promise.all(kinds.map((k) => spawnOption(id, k)));
items.forEach(({ m, an }, i) => {
  const off = kinds.length > 1 ? (i ? 1.25 : -1.1) : 0;
  m.root.position.copy(right).multiplyScalar(off);
  m.root.rotation.y = kinds.length > 1 ? (kinds[i] === 'hound' ? a + 0.95 : a - 0.4) : 0;
  env.scene.add(m.root);
  pose(an, { act: (q.get('act') || 'none') as any, actT: num('t', 0), speed: num('sp', 0) });
  env.contact(m.root.position.x, m.root.position.z, 1.8, 1.8, 0.5);
});
const d = num('d', kinds.length > 1 ? 6.2 : 4.2);
env.camera.position.set(Math.sin(a) * d, num('h', 1.5), -Math.cos(a) * d);
env.camera.lookAt(0, num('l', 1.05), 0);
sharedUniforms.uTime.value = 1;
env.render();
if (!q.has('still')) {
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now; sharedUniforms.uTime.value += dt;
    for (const { an } of items) an.update(dt, { speed: num('sp', 0), scale: 1, turn: 0, strafe: 0, lookYaw: 0, lookPitch: 0, act: 'none', actT: 0, windup: 0.5, pose: 'normal', vy: 0, enraged: 0 });
    env.render(); requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
(window as any).__ready = true;
