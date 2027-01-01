import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import type { HeroAnim, HeroAvatar, HeroSocket } from '@/contracts';
import type { StubEntity } from './stubs';

const urls = import.meta.glob('./assets/*.{glb,jpg,hdr}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
export const assetUrl = (name: string) => urls[`./assets/${name}`];

const MODELS = ['soldier', 'barrier', 'boulder', 'rock', 'car', 'lamp', 'can', 'crate'] as const;
type ModelName = (typeof MODELS)[number];
const models = {} as Record<ModelName, GLTF>;
const boxes = {} as Record<ModelName, THREE.Box3>;

export async function loadModels() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  await Promise.all(MODELS.map(async (n) => {
    const g = await loader.loadAsync(assetUrl(`${n}.glb`));
    g.scene.traverse((o) => {
      const m = o as THREE.Mesh; if (!m.isMesh) return;
      m.castShadow = m.receiveShadow = true;
      const mat = m.material as THREE.MeshPhysicalMaterial;
      if (mat.transmission) { mat.transmission = 0; mat.transparent = true; mat.opacity = 0.35; }
    });
    g.scene.updateMatrixWorld(true);
    models[n] = g; boxes[n] = new THREE.Box3().setFromObject(g.scene);
  }));
}

/** Instance of a static model, centered on X/Z with its base at y=0. */
export function model(n: ModelName, height?: number): THREE.Group {
  const b = boxes[n], c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
  const inner = models[n].scene.clone(); inner.position.set(-c.x, -b.min.y, -c.z);
  const g = new THREE.Group(); g.add(inner); g.name = n;
  if (height) g.scale.setScalar(height / s.y);
  g.userData.size = s.multiplyScalar(g.scale.x);
  return g;
}

const PROP_MODEL: Record<string, [ModelName, number]> = {
  car: ['car', 1.45], bus: ['car', 3], lamppost: ['lamp', 4.2], crate: ['crate', 0.6], bin: ['can', 0.95],
  barrier: ['barrier', 0.85], slab: ['barrier', 0.85], boulder: ['boulder', 1.6], rubble: ['boulder', 0.8],
};
export function createProp(kind: string, half: number, radius: number): THREE.Object3D {
  const [n, h] = PROP_MODEL[kind] ?? ['rock', half * 2];
  const fixed = kind in PROP_MODEL && !['slab', 'boulder', 'rubble'].includes(kind);
  const m = model(n, fixed ? h : half * 2);
  const size = m.userData.size as THREE.Vector3;
  if (!fixed && Math.max(size.x, size.z) > radius * 2.6) { const k = (radius * 2.6) / Math.max(size.x, size.z); m.scale.multiplyScalar(k); size.multiplyScalar(k); }
  m.position.y = -half;
  const g = new THREE.Group(); g.name = kind; g.add(m);
  return g;
}

// ---------------------------------------------------------------- characters
type V3 = [number, number, number];
/** Target directions in character space (+X right, +Y up, -Z forward) for [upper, fore] of each arm. */
interface Pose { r?: [V3, V3]; l?: [V3, V3]; lean?: number; legR?: V3; crouch?: number }
const mir = (v: V3): V3 => [-v[0], v[1], v[2]];
const both = (a: V3, b: V3, lean = 0): Pose => ({ r: [a, b], l: [mir(a), mir(b)], lean });
const FWD: [V3, V3] = [[-0.1, 0, -1], [-0.1, 0.05, -1]];
const GUARD: [V3, V3] = [[-0.3, -0.8, -0.5], [0.2, 0.8, -0.6]];
const POSES: Record<string, Pose> = {
  punch: { r: FWD, l: GUARD, lean: 0.15 }, punchAlt: { l: [mir(FWD[0]), mir(FWD[1])], r: [mir(GUARD[0]), mir(GUARD[1])], lean: 0.15 },
  uppercut: { r: [[0, 0.6, -0.8], [0, 1, -0.2]], l: GUARD },
  kick: { legR: [0, 0.1, -1], lean: -0.2 }, kickSpin: { legR: [0.5, 0.1, -1], lean: -0.2 },
  castOne: { r: [[0.05, 0.05, -1], [0, 0.1, -1]], lean: 0.05 },
  castTwo: both([-0.15, 0, -1], [-0.2, 0.05, -1], 0.1),
  castUp: both([0.5, 0.85, -0.1], [0.3, 1, -0.1], -0.12),
  castGround: { r: [[0.1, -0.7, -0.7], [0, -1, -0.4]], lean: 0.6, crouch: 0.25 },
  slam: { ...both([0, -0.6, -0.8], [0, -1, -0.4], 0.5), crouch: 0.25 },
  clap: both([0.2, 0, -1], [-0.7, 0.1, -0.7]),
  lift: both([0.5, 0.8, -0.2], [0.1, 1, -0.1]),
  throw: both([0, 0.4, -1], [0, 0.2, -1], 0.3),
  roar: both([0.8, -0.3, 0.1], [0.5, 0.6, -0.6], -0.15),
  hit: { lean: -0.25 }, dodge: { lean: 0.45, crouch: 0.2 }, land: { lean: 0.2, crouch: 0.12 }, stomp: { lean: 0.2, crouch: 0.1 },
};
const ALIAS: Record<string, string> = { castForward: 'castTwo', channel: 'castTwo', beam: 'castTwo', carry: 'lift', dash: 'dodge', powerUp: 'roar', landHard: 'slam', interact: 'castOne' };

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _d = new THREE.Vector3(), _q = new THREE.Quaternion(), _p = new THREE.Quaternion(), _w = new THREE.Quaternion(), _i = new THREE.Quaternion();

function rig(height: number) {
  const src = models.soldier;
  const root = new THREE.Group(), body = new THREE.Group(); root.add(body);
  const m = cloneSkinned(src.scene); body.add(m);
  const b = boxes.soldier; const s = height / (b.max.y - b.min.y); m.scale.setScalar(s);
  const mats: THREE.MeshStandardMaterial[] = []; const meshes: THREE.Mesh[] = [];
  m.traverse((o) => {
    const sm = o as THREE.SkinnedMesh; if (!sm.isMesh) return;
    sm.material = (sm.material as THREE.MeshStandardMaterial).clone(); sm.frustumCulled = false;
    mats.push(sm.material as THREE.MeshStandardMaterial); meshes.push(sm);
  });
  const bone = (n: string) => m.getObjectByName(`mixamorig${n}`) ?? m;
  const mixer = new THREE.AnimationMixer(m);
  const acts: Record<string, THREE.AnimationAction> = {};
  for (const c of src.animations) acts[c.name] = mixer.clipAction(c);
  let cur = acts.Idle; cur.play(); mixer.update(0);
  const touched = ['Spine1', 'RightArm', 'RightForeArm', 'LeftArm', 'LeftForeArm', 'RightUpLeg'].map(bone);
  const saved = touched.map((t) => t.quaternion.clone());
  const rotateWorld = (bn: THREE.Object3D, q: THREE.Quaternion) => {
    bn.parent!.getWorldQuaternion(_p); bn.getWorldQuaternion(_w);
    bn.quaternion.copy(_p.invert().multiply(_w.premultiply(q)));
    bn.updateMatrixWorld(true);
  };
  const aimBone = (bn: THREE.Object3D, child: THREE.Object3D, dir: V3, w: number) => {
    bn.getWorldPosition(_a); child.getWorldPosition(_b); _b.sub(_a).normalize();
    _d.set(...dir).normalize().applyQuaternion(root.getWorldQuaternion(_i));
    _q.setFromUnitVectors(_b, _d); _q.slerp(_i.identity(), 1 - w); rotateWorld(bn, _q);
  };
  return {
    root, body, mats, meshes, bone,
    play(name: string, speed = 1) {
      const a = acts[name]; a.timeScale = speed;
      if (a !== cur) { a.reset().play(); cur.crossFadeTo(a, 0.2, false); cur = a; }
    },
    update(dt: number, pose?: Pose, w = 0) {
      touched.forEach((t, i) => t.quaternion.copy(saved[i]));
      mixer.update(dt);
      touched.forEach((t, i) => saved[i].copy(t.quaternion));
      body.position.y = -(pose?.crouch ?? 0) * w;
      if (!pose || w <= 0.001) return;
      root.updateMatrixWorld(true);
      if (pose.lean) { _d.set(1, 0, 0).applyQuaternion(root.getWorldQuaternion(_i)); rotateWorld(touched[0], _q.setFromAxisAngle(_d, -pose.lean * w)); }
      if (pose.r) { aimBone(touched[1], touched[2], pose.r[0], w); aimBone(touched[2], bone('RightHand'), pose.r[1], w); }
      if (pose.l) { aimBone(touched[3], touched[4], pose.l[0], w); aimBone(touched[4], bone('LeftHand'), pose.l[1], w); }
      if (pose.legR) aimBone(touched[5], bone('RightLeg'), pose.legR, w);
    },
  };
}

/** Global visibility switch for character meshes (sockets keep working). */
export const actorView = { hero: true, targets: true };

export function createHero(): HeroAvatar {
  const R = rig(1.82);
  for (const m of R.mats) m.color.setScalar(0.55);
  R.root.name = 'hero'; R.update(0.01); R.root.updateMatrixWorld(true);
  const sock = (name: string, bn: string | null, off: V3 = [0, 0, 0]) => {
    const o = new THREE.Object3D(); o.name = name;
    if (!bn) { R.root.add(o); return o; }
    const b = R.bone(bn); b.getWorldPosition(o.position).add(new THREE.Vector3(...off)); R.root.add(o); o.updateMatrixWorld(); b.attach(o); return o;
  };
  const socks: Record<HeroSocket, THREE.Object3D> = {
    handL: sock('handL', 'LeftHand', [0, -0.08, 0]), handR: sock('handR', 'RightHand', [0, -0.08, 0]), head: sock('head', 'Head', [0, 0.1, 0]),
    chest: sock('chest', 'Spine2', [0, 0, -0.15]), back: sock('back', 'Spine2', [0, 0, 0.15]),
    footL: sock('footL', 'LeftFoot'), footR: sock('footR', 'RightFoot'), root: sock('root', null),
  };
  let loco = 'idle', speed = 0, flashV = 0, w = 0;
  let act: { name: string; pose: Pose; t: number; dur: number; hold: boolean } | null = null, last: Pose | undefined;
  const flashC = new THREE.Color();
  return {
    object: R.root,
    setLocomotion(a, s) { loco = a; speed = s; },
    play(a, o) { const pose = a === 'dead' ? {} : POSES[ALIAS[a] ?? a]; if (pose) { act = { name: a, pose, t: 0, dur: (o?.duration ?? 0.6) / (o?.speed ?? 1), hold: !!o?.hold }; last = pose; } },
    stop(a) { if (!a || act?.name === a) act = null; },
    socket: (s) => socks[s] ?? socks.root,
    socketWorld(s, out = new THREE.Vector3()) { return (socks[s] ?? socks.root).getWorldPosition(out); },
    setForm() {},
    setAura(id, c, i) { const v = R.mats.find((m) => /visor/i.test(m.name)); if (v) { v.emissive.set(c); v.emissiveIntensity = id ? 0.3 + i : 0; } },
    setScale(s) { R.root.scale.setScalar(s); },
    setVisible(v) { R.root.visible = v; },
    setOpacity(o) { for (const m of R.mats) { if (m.transparent !== o < 1) { m.transparent = o < 1; m.needsUpdate = true; } m.opacity = o; } },
    flash(c, s = 1) { flashC.set(c); flashV = Math.min(1, s); },
    update(dt) {
      for (const m of R.meshes) m.visible = actorView.hero;
      const moving = speed > 0.6 && loco !== 'idle';
      if (!moving) R.play('Idle'); else if (speed < 3) R.play('Walk', speed / 1.6); else R.play('Run', THREE.MathUtils.clamp(speed / 5.5, 0.8, 1.8));
      let target = 0;
      if (act) { act.t += dt; if (!act.hold && act.t > act.dur) act = null; else target = act.hold || act.t < act.dur * 0.75 ? 1 : 0; }
      w += (target - w) * (1 - Math.exp(-18 * dt));
      R.update(dt, last, w);
      R.body.rotation.x = act?.name === 'dead' ? 1.5 : 0;
      flashV = Math.max(0, flashV - dt * 5);
      for (const m of R.mats) if (!/visor/i.test(m.name)) { m.emissive.copy(flashC); m.emissiveIntensity = flashV * 0.4; }
    },
  };
}

const TINT: Record<string, number> = { shock: 0x5577aa, stun: 0x887744, irradiated: 0x446633, freeze: 0x557788, burn: 0x884422 };

/** Target dummy: a heavier, desaturated variant of the same rig. */
export function createMonster(e: StubEntity): THREE.Object3D {
  const R = rig(e.height);
  R.body.scale.set(1.25, 1, 1.25);
  for (const m of R.mats) m.color.set(e.tags.has('elite') ? 0x6a5040 : 0x55463f);
  R.update((e.id * 0.37) % 1.5);
  let fall = 0;
  e.animate = (dt, t) => {
    for (const m of R.meshes) m.visible = actorView.targets;
    const sp = Math.hypot(e.velocity.x, e.velocity.z);
    const frozen = e.statuses.has('freeze') || !e.alive, shocked = e.statuses.has('shock') || e.statuses.has('stun');
    if (sp > 0.8 && e.onGround) R.play(sp > 3 ? 'Run' : 'Walk', THREE.MathUtils.clamp(sp / (sp > 3 ? 6 : 2), 0.6, 1.6)); else R.play('Idle');
    R.update(frozen ? 0 : dt, shocked ? POSES.roar : POSES.hit, shocked ? 0.5 + 0.2 * Math.sin(t * 40) : e.hitFlash);
    if (!e.alive) { fall = Math.min(1, fall + dt * 2.5); R.body.rotation.x = fall * fall * 1.5; R.root.position.y = fall * 0.2 - Math.max(0, e.deadFor - 1.6) * 0.8; }
    let tint = 0; for (const k of e.statuses.keys()) if (TINT[k]) { tint = TINT[k]; break; }
    for (const m of R.mats) {
      if (e.hitFlash > 0) { m.emissive.setRGB(1, 0.85, 0.7); m.emissiveIntensity = e.hitFlash * 0.5; }
      else { m.emissive.set(tint); m.emissiveIntensity = tint ? 0.05 : 0; }
    }
  };
  e.animate(0, 0);
  return R.root;
}
