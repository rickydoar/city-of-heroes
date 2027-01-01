import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { HeroAvatar, HeroSocket } from '@/contracts';
import { rockMesh } from '@/powers/d/fx';
import type { StubEntity } from './stubs';

const urls = import.meta.glob('./assets/*.glb', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const MODELS = ['hero', 'anims', 'tarantula', 'covered_car', 'wooden_crate_01', 'barrel_01', 'concrete_road_barrier'] as const;
type Name = (typeof MODELS)[number];
const models = {} as Record<Name, GLTF>;
const boxes = {} as Record<Name, THREE.Box3>;

export async function loadModels() {
  const L = new GLTFLoader();
  await Promise.all(MODELS.map(async (n) => {
    const g = await L.loadAsync(urls[`./assets/${n}.glb`]);
    g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh) { o.castShadow = o.receiveShadow = true; if ((o as THREE.SkinnedMesh).isSkinnedMesh) o.frustumCulled = false; } });
    g.scene.updateMatrixWorld(true); models[n] = g; boxes[n] = new THREE.Box3().setFromObject(g.scene);
  }));
}

const PROPS: Record<string, [Name, number]> = { car: ['covered_car', 1.45], crate: ['wooden_crate_01', 0.8], bin: ['barrel_01', 0.95], barrier: ['concrete_road_barrier', 0.85] };
export function createProp(kind: string, half: number, radius: number) {
  const g = new THREE.Group(); const spec = PROPS[kind];
  if (!spec) { g.add(rockMesh('boulder', radius)); return g; }
  const [n, h] = spec; const b = boxes[n], c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
  const m = models[n].scene.clone(); m.position.set(-c.x, -b.min.y, -c.z);
  const w = new THREE.Group(); w.add(m); w.scale.setScalar(h / s.y); w.position.y = -half; g.add(w); return g;
}

const CLIP: Record<string, string> = {
  idle: 'idle', walk: 'walk', run: 'run', sprint: 'sprint', jump: 'jump_loop', fall: 'jump_loop',
  punch: 'punch_cross', punchAlt: 'punch_jab', uppercut: 'punch_hook', kick: 'kick_front', kickSpin: 'kick_roundhouse', stomp: 'super_jump_land', slam: 'super_jump_land',
  castUp: 'cast_enter', castGround: 'cast_shoot', castOne: 'cast_shoot', castTwo: 'cast_shoot', powerUp: 'cast_enter', roar: 'cast_enter', lift: 'interact', throw: 'throw',
  dash: 'sprint', dodge: 'roll', land: 'jump_land', landHard: 'super_jump_land', hit: 'hit_chest', dead: 'death',
};

export function createHero(): HeroAvatar {
  const root = new THREE.Group(); root.name = 'hero';
  const m = cloneSkinned(models.hero.scene); m.rotation.y = Math.PI; root.add(m);
  const mats: THREE.MeshStandardMaterial[] = [];
  m.traverse((o) => { const s = o as THREE.Mesh; if (s.isMesh) { s.material = (s.material as THREE.Material).clone(); mats.push(s.material as THREE.MeshStandardMaterial); } });
  const mixer = new THREE.AnimationMixer(m); const acts: Record<string, THREE.AnimationAction> = {};
  for (const c of [...models.hero.animations, ...models.anims.animations]) {
    for (const t of c.tracks) if (/Pelvis\.position$/.test(t.name)) { const v = t.values; for (let i = 0; i < v.length; i += 3) { v[i] = v[0]; v[i + 2] = v[2]; } }
    acts[c.name] = mixer.clipAction(c);
  }
  let cur = acts.idle; cur.play(); mixer.update(0.01); root.updateMatrixWorld(true);
  const go = (a: THREE.AnimationAction, fade = 0.12) => { if (a === cur) { a.reset().play(); return; } a.reset().play(); cur.crossFadeTo(a, fade, false); cur = a; };
  const sock = (bn: string, off = [0, 0, 0]) => { const o = new THREE.Object3D(); const b = m.getObjectByName(bn); if (!b) { root.add(o); return o; } b.getWorldPosition(o.position).add(new THREE.Vector3(off[0], off[1], off[2])); root.add(o); o.updateMatrixWorld(); b.attach(o); return o; };
  const socks: Record<HeroSocket, THREE.Object3D> = { handL: sock('Bip01_L_Hand'), handR: sock('Bip01_R_Hand'), head: sock('Bip01_Head', [0, 0.1, 0]), chest: sock('Bip01_Spine2', [0, 0, -0.12]), back: sock('Bip01_Spine2', [0, 0, 0.14]), footL: sock('Bip01_L_Foot'), footR: sock('Bip01_R_Foot'), root: sock('') };
  let loco = 'idle', speed = 0, left = 0, name = '';
  return {
    object: root,
    setLocomotion(a, s) { loco = a; speed = s; },
    play(a, o) {
      if (a === 'jump') return;
      const act = acts[CLIP[a] ?? 'cast_shoot']; if (!act) return;
      const dur = Math.max(0.25, o?.duration ?? 0.6); const len = act.getClip().duration;
      go(act, 0.08); act.setLoop(THREE.LoopOnce, 1); act.clampWhenFinished = true;
      act.timeScale = THREE.MathUtils.clamp(len / (dur * 1.3), 0.8, 4);
      if (a === 'stomp' || a === 'slam') act.time = len * 0.1;
      left = o?.hold ? Infinity : Math.max(dur, (len / act.timeScale) * 0.8); name = a;
    },
    stop(a) { if (!a || a === name) left = 0; },
    socket: (s) => socks[s] ?? socks.root,
    socketWorld: (s, out = new THREE.Vector3()) => (socks[s] ?? socks.root).getWorldPosition(out),
    setForm() {}, setAura() {}, setScale(s) { root.scale.setScalar(s); }, setVisible(v) { root.visible = v; },
    setOpacity(o) { for (const mt of mats) { if (mt.transparent !== o < 1) { mt.transparent = o < 1; mt.needsUpdate = true; } mt.opacity = o; } },
    flash() {},
    update(dt) {
      left -= dt;
      if (left <= 0 || (loco === 'sprint' && speed > 20 && name !== 'dash')) {
        left = 0; const a = acts[CLIP[loco] ?? 'idle'];
        if (a !== cur) { go(a, 0.15); a.setLoop(THREE.LoopRepeat, Infinity); }
        a.timeScale = loco === 'sprint' ? THREE.MathUtils.clamp(speed / 9, 1, 2.4) : loco === 'run' ? THREE.MathUtils.clamp(speed / 5, 0.8, 1.6) : 1;
      }
      mixer.update(dt);
    },
  };
}

export function createMonster(e: StubEntity) {
  const root = new THREE.Group(); const src = models.tarantula; const m = cloneSkinned(src.scene);
  const b = boxes.tarantula, s = b.getSize(new THREE.Vector3()), c = b.getCenter(new THREE.Vector3());
  const k = (e.radius * 3.4) / Math.max(s.x, s.z);
  const w = new THREE.Group(); m.position.set(-c.x, -b.min.y, -c.z); w.add(m); w.scale.setScalar(k); w.rotation.y = Math.PI; root.add(w);
  const mixer = new THREE.AnimationMixer(m); const acts: Record<string, THREE.AnimationAction> = {};
  for (const cl of src.animations) acts[cl.name] = mixer.clipAction(cl);
  let cur = acts.idle; cur.play(); mixer.update((e.id * 0.3) % 1);
  e.animate = (dt) => {
    const sp = Math.hypot(e.velocity.x, e.velocity.z);
    const want = !e.alive ? acts.death : e.held || !e.onGround ? acts.hit : sp > 1 ? acts.run : e.opts.aggro ? acts.attack : acts.idle;
    if (want && want !== cur) { want.reset().play(); if (!e.alive) { want.setLoop(THREE.LoopOnce, 1); want.clampWhenFinished = true; } cur.crossFadeTo(want, 0.15, false); cur = want; }
    if (e.held) root.rotation.x += dt * 3; else root.rotation.x *= 0.8;
    mixer.update(dt);
  };
  return root;
}
