import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import layout from './assets/layout.json';

const urls = import.meta.glob('./assets/*.{glb,hdr}', { query: '?url', import: 'default', eager: true }) as Record<string, string>;
const asset = (f: string) => urls[`./assets/${f}`];
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const load = (f: string) => loader.loadAsync(asset(f));

// Source layout is Z-up with the main street along +X. Map it so that street runs toward -Z.
const OFF = -35;
const toW = (x: number, y: number, z: number) => new THREE.Vector3(-y, z, -x + OFF);
const ROOT = new THREE.Matrix4().makeRotationY(Math.PI / 2).multiply(new THREE.Matrix4().makeRotationX(-Math.PI / 2)).setPosition(0, 0, OFF);

export interface Building { box: THREE.Box3; hp: number; maxHp: number; h: number; w: number; d: number; x: number; z: number; fall: number; parts: { m: THREE.InstancedMesh; i: number; base: THREE.Matrix4; y: number }[]; shell: THREE.Object3D }
export interface PropSpec { kind: string; mass: number; radius: number; half: number; surface: 'metal' | 'wood' | 'concrete'; make: () => THREE.Object3D }

export async function makeSky(renderer: THREE.WebGLRenderer, scene: THREE.Scene, low: boolean) {
  const hdr = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(asset('sky.hdr'));
  const { data, width, height } = hdr.image as unknown as { data: Float32Array; width: number; height: number };
  let best = 0, bi = 0;
  for (let i = 0; i < width * height; i++) { const l = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]; if (l > best) { best = l; bi = i; } }
  const u = ((bi % width) + 0.5) / width, v = 1 - (Math.floor(bi / width) + 0.5) / height;
  const phi = (u - 0.5) * Math.PI * 2, th = (v - 0.5) * Math.PI;
  const raw = new THREE.Vector3(Math.cos(phi) * Math.cos(th), Math.sin(th), Math.sin(phi) * Math.cos(th));
  // Clamp the sun out of the IBL; the directional light supplies it.
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i += 4) {
    const m = Math.max(data[i], data[i + 1], data[i + 2]), k = m > 6 ? 6 / m : 1, low = i / 4 > width * height * 0.5 ? 0.35 : 1;
    for (let c = 0; c < 3; c++) half[i + c] = THREE.DataUtils.toHalfFloat(data[i + c] * k * low);
    half[i + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const tex = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  tex.mapping = THREE.EquirectangularReflectionMapping; tex.colorSpace = THREE.LinearSRGBColorSpace; tex.flipY = hdr.flipY;
  tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.generateMipmaps = false; tex.needsUpdate = true;
  // Put the sun ahead-left of the default view.
  const want = Math.atan2(-0.9, 0.45), have = Math.atan2(raw.z, raw.x);
  const rotY = have - want;
  scene.background = tex; scene.environment = tex;
  scene.backgroundRotation.y = rotY; scene.environmentRotation.y = rotY;
  scene.environmentIntensity = 1.0; scene.backgroundIntensity = 1.0;
  const dir = raw.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  if (dir.y < 0.55) { dir.y = 0; dir.normalize().multiplyScalar(0.9); dir.y = 0.55; dir.normalize(); }
  const sun = new THREE.DirectionalLight(0xffdcb8, 3.4);
  sun.castShadow = !low; sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -60; sc.right = sc.top = 60; sc.near = 1; sc.far = 400;
  sun.shadow.normalBias = 0.04; sun.shadow.bias = -0.0003; sun.shadow.radius = 2;
  scene.add(sun, sun.target);
  scene.fog = new THREE.FogExp2(0xa8a49e, 0.0012);
  void renderer;
  return { sun, dir };
}

function fixMat(m: THREE.MeshStandardMaterial) {
  for (const t of [m.map, m.normalMap, m.roughnessMap]) if (t) t.anisotropy = 8;
  if (/glass/i.test(m.name) && /facade/.test(m.name)) { m.transparent = false; m.opacity = 1; m.color.set(0x30343a); m.metalness = 0.9; m.roughness = 0.12; m.metalnessMap = null; m.roughnessMap = null; m.map = null; m.envMapIntensity = 1.6; }
  if (m.name === 'road_paint') { m.color.set(0x6e6b64); m.roughness = 0.9; }
  if (m.name === 'asphalt') m.color.setScalar(0.75);
}

export async function makeCity(scene: THREE.Scene, low: boolean): Promise<Building[]> {
  const [streets, ...kits] = await Promise.all(['city_streets', 'apartments', 'factory'].map((f) => load(f + '.glb')));
  const root = new THREE.Group(); root.matrixAutoUpdate = false; root.matrix.copy(ROOT); scene.add(root);
  streets.scene.traverse((o: any) => { if (o.isMesh) { fixMat(o.material); o.receiveShadow = true; } });
  root.add(streets.scene);
  const bs: Building[] = layout.buildings.map(([x, y, , sx, sy, sz]) => {
    const c = toW(x, y, 0), w = sy, d = sx, h = sz;
    const shell = new THREE.Mesh(new THREE.BoxGeometry(w - 0.8, h - 0.6, d - 0.8), shellMat);
    shell.position.set(c.x, h / 2 + 0.1, c.z); shell.castShadow = true; scene.add(shell);
    return { box: new THREE.Box3(new THREE.Vector3(c.x - w / 2, 0, c.z - d / 2), new THREE.Vector3(c.x + w / 2, h, c.z + d / 2)), hp: h * 8, maxHp: h * 8, h, w, d, x: c.x, z: c.z, fall: -1, parts: [], shell };
  });
  const near = bs.filter((b) => Math.hypot(b.x, b.z + 20) < (low ? 50 : 95));
  const find = (p: THREE.Vector3) => near.find((b) => Math.abs(p.x - b.x) < b.w / 2 + 0.6 && Math.abs(p.z - b.z) < b.d / 2 + 0.6);
  const mods = new Map<string, THREE.Object3D>();
  kits.forEach((k, i) => { k.scene.updateMatrixWorld(true); for (const n of k.scene.children) mods.set(['apartments/', 'factory/'][i] + n.name, n); });
  const q = new THREE.Quaternion(), Z = new THREE.Vector3(0, 0, 1), one = new THREE.Vector3(1, 1, 1);
  for (const [key, arr] of Object.entries(layout.inst as Record<string, number[]>)) {
    const node = mods.get(key); if (!node) continue;
    const list: { m: THREE.Matrix4; b: Building; y: number }[] = [];
    for (let i = 0; i < arr.length; i += 4) {
      const m = new THREE.Matrix4().compose(new THREE.Vector3(arr[i], arr[i + 1], arr[i + 2]), q.setFromAxisAngle(Z, arr[i + 3]), one).premultiply(ROOT);
      const c = new THREE.Vector3(-1.5, 0, 0).applyMatrix4(m);
      const b = find(c); if (b) list.push({ m, b, y: arr[i + 2] });
    }
    if (!list.length) continue;
    node.traverse((o: any) => {
      if (!o.isMesh) return; fixMat(o.material);
      const im = new THREE.InstancedMesh(o.geometry, o.material, list.length);
      list.forEach((e, i) => { const base = e.m.clone().multiply(o.matrixWorld); im.setMatrixAt(i, base); e.b.parts.push({ m: im, i, base, y: e.y }); });
      im.castShadow = false; im.receiveShadow = true; im.computeBoundingSphere(); scene.add(im);
    });
  }
  for (const b of bs) if (!near.includes(b)) b.shell.visible = false;
  return near;
}
const shellMat = new THREE.MeshStandardMaterial({ color: 0x0c0b0a, roughness: 1 });
const _m = new THREE.Matrix4(), _r = new THREE.Matrix4();
export function poseBuilding(b: Building) {
  const t = Math.max(0, b.fall);
  b.shell.visible = t < 0.3;
  b.parts.forEach((p, i) => {
    if (b.fall < 0) { p.m.setMatrixAt(p.i, p.base); p.m.instanceMatrix.needsUpdate = true; return; }
    const k = Math.max(0, t - 0.1 - ((i * 7919) % 13) / 30);
    const dropY = Math.min(p.y + 4, 7 * k * k);
    const e = p.base.elements;
    _m.makeTranslation(-e[12], -e[13], -e[14]);
    _r.makeRotationFromEuler(new THREE.Euler(Math.sin(i) * 0.5 * k, 0, Math.cos(i * 3) * 0.5 * k));
    _m.premultiply(_r).premultiply(_r.makeTranslation(e[12] + (b.x - e[12]) * Math.min(0.3, k * 0.1), e[13] - dropY, e[14] + (b.z - e[14]) * Math.min(0.3, k * 0.1))).multiply(p.base);
    p.m.setMatrixAt(p.i, _m); p.m.instanceMatrix.needsUpdate = true;
  });
}

// ---------- props ----------
const SPECS: Record<string, [string, number, PropSpec['surface']]> = {
  concrete_road_barrier: ['barrier', 600, 'concrete'], fire_hydrant: ['hydrant', 150, 'metal'], metal_trash_can: ['bin', 30, 'metal'],
  street_lamp_01: ['lamppost', 250, 'metal'], utility_box_02: ['utility', 200, 'metal'], modular_street_seating: ['bench', 120, 'wood'], cone: ['cone', 5, 'wood'],
};
const models = new Map<string, { scene: THREE.Object3D; box: THREE.Box3 }>();
const CARS = ['canyon75_taxi', 'fairheaven_lt80', 'fairheaven_sw84', 'kiri86'];
export async function loadProps() {
  await Promise.all([...Object.keys(SPECS), ...CARS].map(async (n) => {
    const g = await load(n + '.glb');
    const s = new THREE.Group(); g.scene.rotation.x = -Math.PI / 2; s.add(g.scene); s.updateMatrixWorld(true);
    g.scene.traverse((o: any) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; if (/Bodymat/i.test(o.material.name)) { o.material.roughness = 0.35; o.material.metalness = 0.3; o.material.envMapIntensity = 1.3; } } });
    models.set(n, { scene: s, box: new THREE.Box3().setFromObject(s) });
  }));
}
const TINTS = [0xffffff, 0x8a9bb0, 0xb08a80];
export function propSpec(n: string, tint = 0, scale = 1): PropSpec {
  const m = models.get(n)!, car = CARS.includes(n), [kind, mass, surface] = SPECS[n] ?? ['car', 1500, 'metal'];
  const size = m.box.getSize(new THREE.Vector3()).multiplyScalar(scale), c = m.box.getCenter(new THREE.Vector3());
  return {
    kind: scale > 1 ? 'bus' : kind, mass: scale > 1 ? 12000 : mass, surface, half: size.y / 2, radius: Math.max(size.x, size.z, size.y * 0.6) / 2,
    make: () => {
      const g = new THREE.Group(), o = m.scene.clone(); o.scale.setScalar(scale); o.position.set(-c.x * scale, -c.y * scale, -c.z * scale); g.add(o);
      if (car && tint) o.traverse((x: any) => { if (x.isMesh && /Bodymat/i.test(x.material.name)) { x.material = x.material.clone(); x.material.color.set(TINTS[tint]); } });
      return g;
    },
  };
}
export function propLayout() {
  const out: { spec: PropSpec; p: THREE.Vector3; yaw: number }[] = [];
  for (const [n, x, y, z, yaw, tint] of layout.props as [string, number, number, number, number, number][]) {
    const p = toW(x, y, z); if (Math.hypot(p.x, p.z + 15) > 75) continue;
    out.push({ spec: propSpec(n, tint), p, yaw: yaw + Math.PI / 2 });
  }
  // Fill the empty stretch of the main street.
  [[-4.6, 2], [4.6, -4], [-4.6, -12], [4.6, -20], [-4.6, -24], [1.5, -16]].forEach(([x, z], i) => out.push({ spec: propSpec(CARS[(i + 1) % 4], i % 3), p: new THREE.Vector3(x, 0, z), yaw: Math.PI / 2 + (x > 0 ? Math.PI : 0) + (i === 5 ? 0.5 : 0) }));
  for (let i = 0; i < 6; i++) out.push({ spec: propSpec(i % 2 ? 'metal_trash_can' : 'concrete_road_barrier'), p: new THREE.Vector3(i % 2 ? 3 : -2.5, 0, 5 - i * 4.5), yaw: i });
  return out;
}
export const carSpec = () => propSpec(CARS[Math.floor(Math.random() * 4)]);
export const heavySpec = () => propSpec('fairheaven_sw84', 1, 1.8);

// ---------- characters ----------
const MAP: [string, string, string?][] = [
  ['pelvis', 'Bip01'], ['spine_01', 'Bip01_Spine'], ['spine_02', 'Bip01_Spine1'], ['spine_03', 'Bip01_Spine2'], ['neck_01', 'Bip01_Neck'], ['Head', 'Bip01_Head'],
  ...(['l', 'r'] as const).flatMap((s) => { const S = s.toUpperCase(); return [
    [`clavicle_${s}`, `Bip01_${S}_Clavicle`], [`upperarm_${s}`, `Bip01_${S}_UpperArm`, 'a'], [`lowerarm_${s}`, `Bip01_${S}_Forearm`, 'a'], [`hand_${s}`, `Bip01_${S}_Hand`, 'h'],
    [`thigh_${s}`, `Bip01_${S}_Thigh`, 'a'], [`calf_${s}`, `Bip01_${S}_Calf`, 'a'], [`foot_${s}`, `Bip01_${S}_Foot`],
    [`index_01_${s}`, `Bip01_${S}_Finger1`, 'f'], [`middle_01_${s}`, `Bip01_${S}_Finger2`, 'f'], [`ring_01_${s}`, `Bip01_${S}_Finger3`, 'f'], [`pinky_01_${s}`, `Bip01_${S}_Finger4`, 'f'],
  ] as [string, string, string?][]; }),
];
const chars: Record<string, GLTF> = {};
const clips = new Map<string, THREE.AnimationClip>();

function retarget(src: GLTF, dst: THREE.Object3D) {
  const S = src.scene; S.updateMatrixWorld(true); dst.updateMatrixWorld(true);
  const wq = (o: THREE.Object3D) => o.getWorldQuaternion(new THREE.Quaternion()), wp = (o: THREE.Object3D) => o.getWorldPosition(new THREE.Vector3());
  // face both the same way
  const side = (root: THREE.Object3D, l: string, r: string) => wp(root.getObjectByName(l)!).sub(wp(root.getObjectByName(r)!)).setY(0).normalize();
  const align = new THREE.Quaternion().setFromUnitVectors(side(S, 'upperarm_l', 'upperarm_r'), side(dst, 'Bip01_L_UpperArm', 'Bip01_R_UpperArm'));
  const pairs = MAP.map(([a, b, k]) => ({ s: S.getObjectByName(a)!, d: dst.getObjectByName(b)!, k })).filter((p) => p.s && p.d);
  const byD = new Map(pairs.map((p) => [p.d, p]));
  const info = new Map<THREE.Object3D, { sRest: THREE.Quaternion; dRest: THREE.Quaternion }>();
  const childOf = (o: THREE.Object3D, set: (c: THREE.Object3D) => boolean): THREE.Object3D | undefined => { for (const c of o.children) { if (set(c)) return c; const r = childOf(c, set); if (r) return r; } };
  const fixOf = new Map<THREE.Object3D, THREE.Quaternion>();
  for (const p of pairs) {
    const sRest = align.clone().multiply(wq(p.s)), dRest = wq(p.d);
    let fix = new THREE.Quaternion();
    if (p.k === 'a' || p.k === 'f') {
      const dc = p.k === 'f' ? p.d.children[0] : childOf(p.d, (c) => byD.has(c)), sc = p.k === 'f' ? p.s.children[0] : dc && byD.get(dc)!.s;
      if (dc && sc) fix.setFromUnitVectors(wp(dc).sub(wp(p.d)).normalize(), wp(sc).sub(wp(p.s)).normalize().applyQuaternion(align));
    } else if (p.k === 'h') fix = fixOf.get(p.d.parent!)!.clone();
    fixOf.set(p.d, fix);
    info.set(p.d, { sRest: sRest.invert(), dRest: fix.clone().multiply(dRest) });
  }
  const order: THREE.Object3D[] = []; dst.traverse((o) => { if (byD.has(o)) order.push(o); });
  const saved = new Map<THREE.Object3D, [THREE.Vector3, THREE.Quaternion]>(); S.traverse((o) => saved.set(o, [o.position.clone(), o.quaternion.clone()]));
  const mixer = new THREE.AnimationMixer(S);
  const hipS = pairs[0].s, hipD = pairs[0].d, hs0 = wp(hipS), hd0 = wp(hipD), ratio = hd0.y / hs0.y;
  for (const clip of src.animations) {
    const act = mixer.clipAction(clip); act.reset().play();
    const n = Math.max(2, Math.ceil(clip.duration * 20)), times: number[] = [], vals = new Map(order.map((o) => [o, [] as number[]])), pos: number[] = [];
    for (let i = 0; i <= n; i++) {
      const t = Math.min(clip.duration - 1e-3, (i / n) * clip.duration); times.push((i / n) * clip.duration);
      mixer.setTime(t); S.updateMatrixWorld(true);
      const world = new Map<THREE.Object3D, THREE.Quaternion>();
      const getW = (o: THREE.Object3D): THREE.Quaternion => world.get(o) ?? (o.parent && o !== dst ? getW(o.parent).clone().multiply(o.quaternion) : wq(o));
      for (const o of order) {
        const p = byD.get(o)!, f = info.get(o)!;
        const w = align.clone().multiply(wq(p.s)).multiply(f.sRest).multiply(f.dRest);
        world.set(o, w);
        const l = getW(o.parent!).clone().invert().multiply(w); vals.get(o)!.push(l.x, l.y, l.z, l.w);
      }
      const dp = wp(hipS).sub(hs0).applyQuaternion(align).multiplyScalar(ratio); dp.x *= 0.3; dp.z *= 0.3;
      const lp = hipD.parent!.worldToLocal(hd0.clone().add(dp)); pos.push(lp.x, lp.y, lp.z);
    }
    act.stop();
    const tracks: THREE.KeyframeTrack[] = order.map((o) => new THREE.QuaternionKeyframeTrack(o.name + '.quaternion', times, vals.get(o)!));
    tracks.push(new THREE.VectorKeyframeTrack(hipD.name + '.position', times, pos));
    clips.set(clip.name.replace('-loop', ''), new THREE.AnimationClip(clip.name, clip.duration, tracks));
  }
  saved.forEach(([p, q], o) => { o.position.copy(p); o.quaternion.copy(q); });
}

export async function loadChars() {
  const [hero, mob1, mob2, rb, ual] = await Promise.all(['hero', 'mob1', 'mob2', 'rb_m', 'ual'].map((f) => load(f + '.glb')));
  Object.assign(chars, { hero, mob1, mob2 });
  for (const c of rb.animations) {
    c.tracks = c.tracks.filter((t) => t.name.endsWith('.quaternion') || t.name === 'Bip01.position');
    clips.set(c.name.replace('-loop', ''), c);
  }
  retarget(ual, cloneSkinned(hero.scene));
}

export class Rig {
  root = new THREE.Group(); body: THREE.Object3D; mixer: THREE.AnimationMixer; mats: THREE.MeshStandardMaterial[] = [];
  head: THREE.Object3D; handR: THREE.Object3D; handL: THREE.Object3D; chest: THREE.Object3D;
  private cur?: THREE.AnimationAction; private name = '';
  constructor(kind: string, corrupt = false) {
    this.body = cloneSkinned(chars[kind].scene);
    this.body.updateMatrixWorld(true);
    const b = (n: string) => this.body.getObjectByName(n)!;
    // glTF characters face +Z; the game faces -Z.
    const l = b('Bip01_L_UpperArm').getWorldPosition(new THREE.Vector3()), r = b('Bip01_R_UpperArm').getWorldPosition(new THREE.Vector3());
    const right = r.sub(l); const fwd = new THREE.Vector3(0, 1, 0).cross(right);
    const holder = new THREE.Group(); holder.rotation.y = Math.atan2(fwd.x, fwd.z) * -1 + Math.PI; holder.add(this.body); this.root.add(holder);
    this.body.traverse((o: any) => {
      if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false;
      o.material = o.material.clone(); this.mats.push(o.material);
      if (corrupt) { o.material.color.set(0x6d7566); o.material.roughness = 0.55; }
    });
    this.head = b('Bip01_Head'); this.handR = b('Bip01_R_Hand'); this.handL = b('Bip01_L_Hand'); this.chest = b('Bip01_Spine2');
    this.mixer = new THREE.AnimationMixer(this.body);
    this.play('idle'); this.mixer.update(Math.random());
  }
  play(n: string, once = false, speed = 1, restart = false) {
    if (n === this.name && !restart) return;
    const c = clips.get(n); if (!c) return;
    const a = this.mixer.clipAction(c); a.reset(); a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = true; a.timeScale = speed;
    if (this.cur && this.cur !== a) a.crossFadeFrom(this.cur, 0.12, false);
    a.play(); this.cur = a; this.name = n;
  }
  glow(c: THREE.ColorRepresentation, i: number) { for (const m of this.mats) { m.emissive.set(c); m.emissiveIntensity = i; } }
}
