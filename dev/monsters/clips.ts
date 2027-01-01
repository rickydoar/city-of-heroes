import * as THREE from 'three';
import { makeEnv } from './env';
import { initNoise, loadDetails } from '@/monsters/material';
import { CLIPS, ClipCreature, loadClips } from '@/monsters/clips';
import { LOOKS } from '@/monsters/looks';
import type { AnimInput } from '@/monsters/anim';

const q = new URLSearchParams(location.search);
const env = await makeEnv({ rot: 2, ground: 'shadow', extent: 6 });
initNoise(); await loadDetails();
const kinds = (q.get('k') || Object.keys(CLIPS).join(',')).split(',');
const shots = (q.get('shots') || '1.57').split(';');
const cols = +(q.get('cols') || 4), n = shots.length * kinds.length, rows = Math.ceil(n / cols);
const cw = Math.floor(innerWidth / cols), ch = Math.floor(innerHeight / rows);
const out = document.createElement('canvas'); out.width = innerWidth; out.height = innerHeight; const g = out.getContext('2d')!;
env.renderer.setSize(cw, ch); env.camera.aspect = cw / ch; env.camera.updateProjectionMatrix();
let i = 0; const info: any = {};
for (const k of kinds) {
  const a = await loadClips(k); const c = new ClipCreature(a, LOOKS[k] || {}); env.scene.add(c.root);
  info[k] = { size: a.size.toArray().map((v) => +v.toFixed(2)), head: (c as any).head?.name, hp: c.socket('head', new THREE.Vector3()).toArray().map((v) => +v.toFixed(2)) };
  if (q.has('scan')) {
    const mx: THREE.AnimationMixer = (c as any).mixer; mx.stopAllAction(); const rows: string[] = [];
    for (const clip of a.gltf.animations) {
      const act = mx.clipAction(clip); act.reset().play(); const r: string[] = [];
      for (let f = 0; f <= 16; f++) { mx.setTime((clip.duration * f) / 16.01); c.root.updateMatrixWorld(true); const b = new THREE.Box3().setFromObject(c.root, true); const h = c.socket('head', new THREE.Vector3()); r.push(`${act.time.toFixed(1)}:${h.y.toFixed(1)}/${h.z.toFixed(1)}|${b.min.z.toFixed(1)},${b.min.y.toFixed(1)},${b.max.y.toFixed(1)}`); }
      rows.push(clip.name + ' ' + r.join(' ')); act.stop();
    }
    info[k].scan = rows.join('\n');
  }
  for (const sh of shots) {
    const [ang, act, t, sp, ps] = sh.split(','); c.reset(); if (ps === 'dead') c.die(0);
    const I: AnimInput = { speed: +sp || 0, scale: 1, turn: 0, strafe: 0, lookYaw: 0, lookPitch: 0, act: (act || 'none') as any, actT: +t || 0, windup: 0.5, pose: 'normal', vy: 0, enraged: 0 };
    for (let f = 0; f < (ps ? 60 : 20); f++) c.update(1 / 30, I);
    const s = a.size, R = Math.max(s.x, s.y, s.z) * 1.7;
    env.camera.position.set(Math.sin(+ang) * R, R * 0.35, -Math.cos(+ang) * R); env.camera.lookAt(0, s.y * 0.45, 0);
    env.renderer.render(env.scene, env.camera);
    g.drawImage(env.renderer.domElement, (i % cols) * cw, Math.floor(i / cols) * ch); i++;
  }
  c.dispose();
}
env.renderer.domElement.replaceWith(out);
(window as any).__info = JSON.stringify(info); (window as any).__ready = true;
