import * as THREE from 'three';
import { makeEnv } from './env';
import { initNoise, loadDetails, sharedUniforms } from '@/monsters/material';
import { loadModel, CreatureModel } from '@/monsters/model';
import { LOOKS } from '@/monsters/looks';
import { Animator, type AnimInput } from '@/monsters/anim';

const q = new URLSearchParams(location.search);
const num = (k: string, d: number) => (q.has(k) ? +q.get(k)! : d);
const env = await makeEnv({ rot: num('rot', 0), ground: (q.get('g') as any) || 'shadow', extent: num('ext', 5) });
initNoise(); await loadDetails();
const looks = LOOKS;
const kinds = (q.get('k') || 'stalker').split(',');
const shots = (q.get('shots') || '').split(';').filter(Boolean);
const W = innerWidth, H = innerHeight;

function pose(an: Animator, o: Partial<AnimInput>, t = 1) {
  const I: AnimInput = { speed: 0, scale: 1, turn: 0, strafe: 0, lookYaw: 0, lookPitch: 0, act: 'none', actT: 0, windup: 0.5, pose: 'normal', vy: 0, enraged: 0, ...o };
  an.t = 2; an.phase = 0;
  for (let i = 0; i < t * 30; i++) an.update(1 / 30, I);
}
const models = await Promise.all(kinds.map(async (k) => { const m = new CreatureModel(await loadModel(k), looks[k] || {}); env.scene.add(m.root); return { m, an: new Animator(m) }; }));

function frame(m: CreatureModel, a: number, dist: number, hgt: number, look: number) {
  const s = m.asset.size; const R = Math.max(s.y, s.x * 0.8, s.z * 0.8);
  env.camera.position.set(Math.sin(a) * R * dist, Math.max(s.y, R * 0.5) * hgt, -Math.cos(a) * R * dist);
  env.camera.lookAt(0, s.y * look, 0);
}
if (shots.length) {
  // each shot: angle,act,actT,speed,pose
  const cols = num('cols', shots.length), n = shots.length * kinds.length, rows = Math.ceil(n / cols);
  const cw = Math.floor(W / cols), ch = Math.floor(H / rows);
  const out = document.createElement('canvas'); out.width = W; out.height = H; const g = out.getContext('2d')!;
  env.renderer.setSize(cw, ch); env.camera.aspect = cw / ch; env.camera.updateProjectionMatrix();
  let i = 0;
  for (const { m } of models) m.root.visible = false;
  for (const { m, an } of models) for (const sh of shots) {
    const [a, act, t, sp, ps] = sh.split(',');
    m.root.visible = true; an.reset();
    if (ps === 'dead') { an.die(0); }
    pose(an, { act: (act || 'none') as any, actT: +t || 0, speed: +sp || 0, pose: (ps && ps !== 'dead' ? ps : 'normal') as any }, ps === 'dead' ? 2 : 1.1);
    frame(m, +a, num('d', 2.0), num('h', 0.6), num('l', 0.5));
    env.renderer.render(env.scene, env.camera);
    g.drawImage(env.renderer.domElement, (i % cols) * cw, Math.floor(i / cols) * ch); i++; m.root.visible = false;
  }
  env.renderer.domElement.replaceWith(out);
} else {
  const { m, an } = models[0];
  pose(an, { act: (q.get('act') || 'none') as any, actT: num('t', 0), speed: num('sp', 0), lookYaw: num('ly', 0), lookPitch: num('lp', 0) }, num('pt', 1.1));
  env.contact(0, 0, m.asset.size.x * 1.5, Math.max(m.asset.size.z * 1.3, m.asset.size.x), 0.7);
  for (const b of ['footL', 'footR', 'handL', 'handR']) { const bn = m.map[b]; if (!bn) continue; const p = bn.getWorldPosition(new THREE.Vector3()); if (p.y < m.asset.size.y * 0.2) env.contact(p.x, p.z - 0.05, m.asset.size.y * 0.25, m.asset.size.y * 0.3, 0.9); }
  frame(m, num('a', 0.6), num('d', 1.7), num('h', 0.55), num('l', 0.5));
  sharedUniforms.uTime.value = 1; env.render();
}
(window as any).__sun = env.sunDir.toArray();
(window as any).__ready = true;
(window as any).__m = models[0]; (window as any).__env = env;
(window as any).__T = THREE;
