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
  if (/glass/i.test(m.name) && /facade/.test(m.name)) { m.transparent = false; m.opacity = 1; m.color.set(0x30343a); m.metalness = 0.6; m.roughness = 0.3; m.metalnessMap = null; m.roughnessMap = null; m.map = null; m.envMapIntensity = 1; }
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
    return { box: new THREE.Box3(new THREE.Vector3(c.x - w / 2, 0, c.z - d / 2), new THREE.Vector3(c.x + w / 2, h, c.z + d / 2)), hp: h * 40, maxHp: h * 40, h, w, d, x: c.x, z: c.z, fall: -1, parts: [], shell };
  });
  const near = bs.filter((b) => Math.abs(b.x) < 30 && b.z < 50 && b.z > (low ? -60 : -130));
  // Only facades that can be seen from the main street are built.
  const seen = (b: Building, c: THREE.Vector3) => {
    const dx = (c.x - b.x) / (b.w / 2), dz = (c.z - b.z) / (b.d / 2);
    const nx = Math.abs(dx) > Math.abs(dz) ? Math.sign(dx) : 0, nz = nx ? 0 : Math.sign(dz);
    if (nx) return nx * b.x < 0;
    return !bs.some((o) => o !== b && Math.abs(o.x - b.x) < 4 && Math.abs(o.z - (b.z + nz * (b.d / 2 + 1))) < o.d / 2 + 0.5);
  };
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
      const b = find(c); if (b && seen(b, c)) list.push({ m, b, y: arr[i + 2] });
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
  // Pancake collapse: the whole block drops into its own footprint.
  const drop = Math.min(b.h + 3, 5.5 * t * t);
  b.shell.position.y = b.h / 2 + 0.1 - drop; b.shell.visible = drop < b.h;
  b.parts.forEach((p, i) => {
    if (b.fall < 0) { p.m.setMatrixAt(p.i, p.base); p.m.instanceMatrix.needsUpdate = true; return; }
    const e = p.base.elements, k = Math.min(1, t) * 0.12;
    _m.makeTranslation(-e[12], -e[13], -e[14]);
    _r.makeRotationFromEuler(new THREE.Euler(Math.sin(i) * k, 0, Math.cos(i * 3) * k));
    _m.premultiply(_r).premultiply(_r.makeTranslation(e[12], e[13] - drop, e[14])).multiply(p.base);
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
    const p = toW(x, y, z); if (Math.abs(p.x) > 14 || p.z > 30 || p.z < -80) continue;
    out.push({ spec: propSpec(n, tint), p, yaw: yaw + Math.PI / 2 });
  }
  // Fill the empty stretch of the main street.
  [[-4.6, 2], [4.6, -4], [-4.6, -12], [4.6, -20], [-4.6, -24], [1.5, -16]].forEach(([x, z], i) => out.push({ spec: propSpec(CARS[(i + 1) % 4], i % 3), p: new THREE.Vector3(x, 0, z), yaw: Math.PI / 2 + (x > 0 ? Math.PI : 0) + (i === 5 ? 0.5 : 0) }));
  for (let i = 0; i < 6; i++) out.push({ spec: propSpec(i % 2 ? 'metal_trash_can' : 'modular_street_seating'), p: new THREE.Vector3(i % 2 ? 3 : -2.5, 0, 5 - i * 4.5), yaw: i });
  return out;
}
export const carSpec = () => propSpec(CARS[Math.floor(Math.random() * 4)]);
export const heavySpec = () => propSpec('fairheaven_sw84', 1, 1.8);

// ---------- characters ----------
const chars: Record<string, GLTF> = {};
const heroClips = new Map<string, THREE.AnimationClip>();
const inPlace = (c: THREE.AnimationClip) => { c.tracks = c.tracks.filter((t) => !t.name.endsWith('.scale')); return c; };
export async function loadChars() {
  const [hero, mob1, mob2, anim] = await Promise.all(['hero', 'mob1', 'mob2', 'anim'].map((f) => load(f + '.glb')));
  Object.assign(chars, { hero, mob1, mob2 });
  for (const c of [...hero.animations, ...anim.animations]) heroClips.set(c.name, inPlace(c));
}
const MOB: Record<string, Record<string, [string, number]>> = {
  mob1: { idle: ['idle', 1], run: ['gallop', 1], air: ['leap', 0.8], hit: ['idle', 2], dead: ['idle', 0] },
  mob2: { idle: ['idle', 1], run: ['walk', 1.8], air: ['hit', 0.6], hit: ['hit', 1], dead: ['death', 1] },
};

export class Rig {
  root = new THREE.Group(); body = new THREE.Group(); mixer: THREE.AnimationMixer; mats: THREE.MeshStandardMaterial[] = [];
  head: THREE.Object3D; handR: THREE.Object3D; handL: THREE.Object3D; chest: THREE.Object3D;
  private cur?: THREE.AnimationAction; private name = ''; private clips: Map<string, THREE.AnimationClip>; mob: boolean; kind: string;
  constructor(kind: string) {
    const src = chars[kind], model = cloneSkinned(src.scene);
    this.mob = kind !== 'hero'; this.kind = kind;
    this.clips = this.mob ? new Map(src.animations.map((c) => [c.name, c])) : heroClips;
    model.rotation.y = Math.PI; this.body.add(model); this.root.add(this.body);
    const bone = (n: string) => model.getObjectByName(n) ?? model;
    this.head = bone('Bip01_Head'); this.handR = bone('Bip01_R_Hand'); this.handL = bone('Bip01_L_Hand'); this.chest = bone('Bip01_Spine2');
    model.traverse((o: any) => { if (!o.isMesh) return; o.castShadow = true; o.receiveShadow = true; o.frustumCulled = false; o.material = o.material.clone(); this.mats.push(o.material); });
    this.mixer = new THREE.AnimationMixer(model);
    this.play('idle'); this.mixer.update(Math.random());
    if (this.mob) {
      model.updateMatrixWorld(true);
      const b = new THREE.Box3().setFromObject(model, true), k = 2.2 / (b.max.y - b.min.y), c = b.getCenter(new THREE.Vector3());
      model.scale.multiplyScalar(k); model.position.set(-c.x * k, -b.min.y * k, -c.z * k);
    }
  }
  play(n: string, once = false, speed = 1, restart = false) {
    if (n === this.name && !restart) return;
    let key = n; if (this.mob) { [key, speed] = MOB[this.kind][n] ?? MOB[this.kind].idle; once = key === 'death'; }
    const c = this.clips.get(key); if (!c) return;
    const a = this.mixer.clipAction(c);
    if (a !== this.cur || restart) { a.reset(); a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = true; if (this.cur && this.cur !== a) a.crossFadeFrom(this.cur, 0.12, false); a.play(); }
    a.timeScale = speed; this.cur = a; this.name = n;
  }
  glow(c: THREE.ColorRepresentation, i: number) { for (const m of this.mats) { m.emissive.set(c); m.emissiveIntensity = i; } }
}
