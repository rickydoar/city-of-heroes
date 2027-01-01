import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';

const BASE = (import.meta.env?.BASE_URL ?? './') + 'missions/';
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
const texLoader = new THREE.TextureLoader();
const gltfs = new Map<string, Promise<GLTF | null>>();
const ready = new Map<string, GLTF>();
const texs = new Map<string, THREE.Texture>();

export function tex(path: string, srgb = false, repeat = true): THREE.Texture {
  let t = texs.get(path);
  if (t) return t;
  t = texLoader.load(BASE + path);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  texs.set(path, t);
  return t;
}

export function loadGLTF(path: string): Promise<GLTF | null> {
  let p = gltfs.get(path);
  if (!p) {
    p = loader.loadAsync(BASE + path).then(
      (g) => (ready.set(path, g), g),
      (e) => (console.warn('[missions] failed to load', path, e), null),
    );
    gltfs.set(path, p);
  }
  return p;
}
export const getGLTF = (path: string) => ready.get(path) ?? null;

// ------------------------------------------------------------------ PBR sets for the authored models
interface MatDef { set: string; tint?: number; desat?: number; gain?: number; rough?: number; metal?: number; grime?: number; nrm?: number; seams?: number }
const MATS: Record<string, MatDef> = {
  hull: { set: 'paint', tint: 0x34465a, grime: 1.0, seams: 1 },
  white: { set: 'paint', tint: 0xc4c0b6, grime: 0.8, seams: 0.5 },
  red: { set: 'grey', tint: 0x7a2e24, grime: 0.6 },
  dark: { set: 'steel', tint: 0x4a4c50, grime: 0.3, metal: 0.7 },
  deck: { set: 'grey', tint: 0x77736c, grime: 0.8 },
  steel: { set: 'steel', tint: 0xc8ccd0, grime: 0.3, rough: 0.7 },
  panels: { set: 'panels', tint: 0xa8acae, grime: 0.9, metal: 0.7, rough: 1.5 },
  yellow: { set: 'paint', tint: 0xb08a3a, grime: 0.8 },
  hazard: { set: 'hazard', tint: 0xcfc4a8, desat: 0.35, grime: 0.4 },
  tread: { set: 'tread', tint: 0xb0b0b0, grime: 0.3 },
  container: { set: 'corrugated', tint: 0x7a4a3c, grime: 1.1 },
  container2: { set: 'corrugated', tint: 0x4a6070, grime: 0.9 },
  concrete: { set: 'wall', tint: 0xb0aca4, desat: 0.5, grime: 0.6 },
  weathered: { set: 'weathered', tint: 0xb8b4ac, desat: 0.5, grime: 0.4 },
  orange: { set: 'paint', tint: 0xa85a2c, grime: 0.9 },
  copper: { set: 'steel', tint: 0xe09a68, grime: 0.2, rough: 0.6 },
};

/** Per-instance weathering controls shared by every material of one model. */
export interface Weathering { scorch: { value: number }; heat: { value: number }; center: { value: THREE.Vector3 }; radius: { value: number } }
export const makeWeathering = (): Weathering => ({
  scorch: { value: 0 }, heat: { value: 0 }, center: { value: new THREE.Vector3() }, radius: { value: 14 },
});

function pbr(def: MatDef, w: Weathering): THREE.MeshStandardMaterial {
  const arm = tex(`tex/${def.set}_arm.jpg`);
  const m = new THREE.MeshStandardMaterial({
    map: tex(`tex/${def.set}_c.jpg`, true),
    normalMap: tex(`tex/${def.set}_n.jpg`),
    roughnessMap: arm, metalnessMap: arm, aoMap: arm,
    color: def.tint ?? 0xffffff,
    roughness: Math.min(1, def.rough ?? 1),
    metalness: def.metal ?? 1,
    side: THREE.DoubleSide,
  });
  m.normalScale.setScalar(def.nrm ?? 1);
  const noise = tex('fx/noise.webp');
  const f = (n: number) => n.toFixed(3);
  m.onBeforeCompile = (sh) => {
    sh.uniforms.mNoise = { value: noise };
    sh.uniforms.mScorch = w.scorch; sh.uniforms.mHeat = w.heat; sh.uniforms.mCenter = w.center; sh.uniforms.mRadius = w.radius;
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vMW; varying vec3 vML;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvML = position; vMW = (modelMatrix * vec4(position,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>
varying vec3 vMW; varying vec3 vML; uniform sampler2D mNoise; uniform float mScorch, mHeat, mRadius; uniform vec3 mCenter;`)
      .replace('#include <map_fragment>', `#include <map_fragment>
float mL = dot(diffuseColor.rgb, vec3(0.299,0.587,0.114));
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(mL), ${f(def.desat ?? 0)}) * ${f(def.gain ?? 1)};`)
      .replace('#include <color_fragment>', `#include <color_fragment>
vec2 mUv = vec2(vML.x + vML.z, vML.y + vML.z * 0.37 * step(0.7, abs(normalize(cross(dFdx(vML), dFdy(vML))).y)));
float mGr = ${f(def.grime ?? 0.5)};
float mMacro = texture2D(mNoise, mUv * 0.09).r;
float mFine = texture2D(mNoise, mUv * 1.7).r;
float mStreak = texture2D(mNoise, vec2(mUv.x * 1.3, mUv.y * 0.06)).a * 0.6 + texture2D(mNoise, vec2(mUv.x * 3.1, mUv.y * 0.11)).r * 0.4;
float mG = clamp((mMacro - 0.35) * 1.5, 0.0, 1.0) * mGr;
float mS = clamp(smoothstep(0.52, 0.78, mStreak) * smoothstep(0.35, 0.65, mMacro) * mGr, 0.0, 1.0);
diffuseColor.rgb *= 1.0 - 0.18 * mG - (mFine - 0.5) * 0.08;
${def.seams ? `vec2 sg = mUv / vec2(2.4, 1.2); sg.x += mod(floor(sg.y), 2.0) * 0.5; vec2 sf = abs(fract(sg) - 0.5) * vec2(2.4, 1.2);
float sd = min(1.2 - sf.x, 0.6 - sf.y); float fw = fwidth(sd) + 0.004;
float seam = (1.0 - smoothstep(0.006, 0.006 + fw * 1.5, sd)) * ${f(def.seams)} * clamp(0.02 / fw, 0.0, 1.0);
float plate = fract(sin(dot(floor(sg), vec2(12.9898, 78.233))) * 43758.5453);
diffuseColor.rgb *= (1.0 - seam * 0.3) * (0.97 + plate * 0.06);` : ''}
diffuseColor.rgb = mix(diffuseColor.rgb, diffuseColor.rgb * vec3(0.62,0.5,0.42) + vec3(0.02,0.008,0.0), mS * 0.6);
float mWear = texture2D(mNoise, mUv * 2.3 + 0.3).g * 0.5 + texture2D(mNoise, mUv * 0.8).a * 0.5;
float mChip = smoothstep(0.70, 0.76, mWear + (mMacro - 0.5) * 0.25) * min(1.0, mGr);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.17,0.09,0.055) * (0.6 + mFine * 0.8), mChip * 0.5);
float mD = length(vMW - mCenter) / mRadius;
float mBurn = clamp(mScorch * (1.5 - mD + (mMacro - 0.5) * 1.2 + (mFine - 0.5) * 0.6), 0.0, 1.0);
mBurn = smoothstep(0.15, 0.7, mBurn);
diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.035,0.032,0.03) * (0.6 + mFine), mBurn * 0.92);`)
      .replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
roughnessFactor = clamp(roughnessFactor * ${f(Math.max(1, def.rough ?? 1))} + mG * 0.15 + (mFine-0.5)*0.15, 0.08, 1.0);
roughnessFactor = mix(roughnessFactor, 0.95, mBurn);`)
      .replace('#include <metalnessmap_fragment>', `#include <metalnessmap_fragment>
metalnessFactor *= 1.0 - mBurn * 0.8;`)
      .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
if (mHeat > 0.001) {
  float cr = texture2D(mNoise, mUv * 0.22).b;
  float hot = smoothstep(0.6, 1.0, cr * 0.6 + mFine * 0.6 + (mMacro-0.5)*0.5) * clamp(1.0 - mD*1.8, 0.0, 1.0);
  totalEmissiveRadiance += vec3(1.0, 0.28, 0.05) * hot * mHeat * 1.5;
}`);
  };
  m.customProgramCacheKey = () => 'm' + JSON.stringify(def);
  return m;
}

export interface ModelMats { weathering: Weathering; glow: THREE.MeshStandardMaterial; lamp: THREE.MeshStandardMaterial; lampR: THREE.MeshStandardMaterial; mats: Map<string, THREE.Material> }

export function makeMats(glow = 0x9dffb0): ModelMats {
  const em = (c: number, i: number) => new THREE.MeshStandardMaterial({ color: 0x111111, emissive: c, emissiveIntensity: i, roughness: 0.4 });
  return { weathering: makeWeathering(), glow: em(glow, 2), lamp: em(0xffd9a8, 2.5), lampR: em(0xff3020, 5), mats: new Map() };
}

function matFor(name: string, mm: ModelMats): THREE.Material {
  let m = mm.mats.get(name);
  if (m) return m;
  if (name === 'glow') m = mm.glow;
  else if (name === 'lamp') m = mm.lamp;
  else if (name === 'lampR') m = mm.lampR;
  else if (name === 'glass') m = new THREE.MeshStandardMaterial({ color: 0x0c1216, roughness: 0.06, metalness: 0.9, envMapIntensity: 1.6 });
  else if (name === 'rubber') m = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.85, normalMap: tex('tex/concrete_n.jpg') });
  else m = pbr(MATS[name] ?? MATS.steel, mm.weathering);
  mm.mats.set(name, m);
  return m;
}

/** Instance an authored model with PBR materials. */
export function model(name: string, mm: ModelMats = sharedMats(), remap?: Record<string, string>): THREE.Group {
  const g = getGLTF(`props/${name}.glb`);
  const root = new THREE.Group();
  if (!g) return root;
  const c = g.scene.clone(true);
  c.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh) return;
    const n = (mesh.material as THREE.Material).name;
    mesh.material = matFor(remap?.[n] ?? n, mm);
    mesh.castShadow = mesh.receiveShadow = true;
  });
  root.add(c);
  return root;
}
let shared: ModelMats | null = null;
export const sharedMats = () => (shared ??= makeMats(0xffb060));

/** Instance a scanned prop, normalized so its base sits at y=0 and centered in xz. */
export function prop(name: string, scale = 1): THREE.Group {
  const root = new THREE.Group();
  const g = getGLTF(`props/${name}.glb`);
  if (!g) return root;
  let box = g.userData.box as THREE.Box3 | undefined;
  if (!box) {
    g.scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      mesh.castShadow = mesh.receiveShadow = true;
      // A single transmissive material makes three.js render the whole opaque scene twice.
      const m = mesh.material as THREE.MeshPhysicalMaterial;
      if (m.transmission > 0) { m.opacity = Math.min(m.opacity, 1 - m.transmission * 0.6); m.transmission = 0; m.transmissionMap = null; m.transparent = true; m.depthWrite = false; mesh.castShadow = false; }
    });
    box = g.userData.box = new THREE.Box3().setFromObject(g.scene);
  }
  const c = g.scene.clone(true);
  const ctr = box.getCenter(new THREE.Vector3());
  c.position.set(-ctr.x, -box.min.y, -ctr.z);
  const inner = new THREE.Group();
  inner.add(c);
  inner.scale.setScalar(scale);
  root.add(inner);
  root.userData.size = box.getSize(new THREE.Vector3()).multiplyScalar(scale);
  return root;
}

/** Geometry + material of the first mesh in a scanned prop, normalized to ~1m, for instancing. */
export function propMesh(name: string): { geometry: THREE.BufferGeometry; material: THREE.Material } | null {
  const g = getGLTF(`props/${name}.glb`);
  if (!g) return null;
  if (g.userData.pm) return g.userData.pm;
  let found: THREE.Mesh | null = null;
  g.scene.updateMatrixWorld(true);
  g.scene.traverse((o) => { if (!found && (o as THREE.Mesh).isMesh) found = o as THREE.Mesh; });
  if (!found) return null;
  const mesh = found as THREE.Mesh;
  const src = mesh.geometry;
  const geometry = new THREE.BufferGeometry();
  for (const k of ['position', 'normal', 'uv']) {
    const a = src.getAttribute(k);
    if (!a) continue;
    const arr = new Float32Array(a.count * a.itemSize);
    for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) arr[i * a.itemSize + j] = a.getComponent(i, j);
    geometry.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
  }
  geometry.setIndex(src.index);
  geometry.applyMatrix4(mesh.matrixWorld);
  geometry.computeBoundingBox();
  const b = geometry.boundingBox!, c = b.getCenter(new THREE.Vector3()), s = b.getSize(new THREE.Vector3());
  const k = 1 / Math.max(s.x, s.y, s.z);
  geometry.translate(-c.x, -c.y, -c.z).scale(k, k, k);
  geometry.computeBoundingSphere();
  const pm = { geometry, material: mesh.material as THREE.Material };
  g.userData.pm = pm;
  return pm;
}

export const CIVILIANS = ['civ1', 'civ2', 'civ3', 'civ4', 'civ5', 'civ6'];
export const PEOPLE = [...CIVILIANS, 'scientist', 'hazmat', 'worker', 'firefighter'];
export const PROPS = ['ship', 'reactor', 'container', 'lab', 'pylon', 'canister', 'drone', 'bollard', 'barrier', 'barrier2', 'generator', 'utility', 'utility2',
  'powerbox', 'floodlights', 'barrel', 'barrel2', 'crate', 'compressor', 'welder', 'toolchest', 'cart', 'lifebuoy', 'aircon', 'radio', 'storage', 'rock2', 'rock3', 'seclight', 'propane', 'shell', 'boulder', 'boulder2', 'slab', 'coastrocks', 'stump', 'trunk', 'fern', 'rockface'];

let loading: Promise<void> | null = null;
export function preload(): Promise<void> {
  loading ??= Promise.all([
    ...PROPS.map((p) => loadGLTF(`props/${p}.glb`)),
    ...PEOPLE.map((p) => loadGLTF(`people/${p}.glb`)),
    loadGLTF('people/anims.glb'),
  ]).then(() => undefined);
  tex('fx/noise.webp');
  return loading;
}

// ------------------------------------------------------------------ people
const ANIM_SPEED: Record<string, number> = { walk: 1.4, run: 3.07, sprint: 5.84 };
const clipCache = new Map<string, THREE.AnimationClip[]>();

function clipsFor(key: string, scene: THREE.Object3D): THREE.AnimationClip[] {
  let c = clipCache.get(key);
  if (c) return c;
  const src = getGLTF('people/anims.glb');
  const ref = getGLTF('people/civ1.glb');
  if (!src) return [];
  const hip = scene.getObjectByName('Bip01')?.position.y ?? 0.9;
  const refHip = ref?.scene.getObjectByName('Bip01')?.position.y ?? hip;
  const k = hip / refHip;
  c = src.animations.map((clip) => {
    const tracks = clip.tracks
      .filter((t) => t.name.endsWith('.quaternion') || t.name === 'Bip01.position')
      .map((t) => {
        if (t.name !== 'Bip01.position') return t;
        const n = t.clone();
        for (let i = 0; i < n.values.length; i++) n.values[i] *= k;
        return n;
      });
    return new THREE.AnimationClip(clip.name, clip.duration, tracks);
  });
  clipCache.set(key, c);
  return c;
}

export class Person {
  object = new THREE.Group();
  mixer: THREE.AnimationMixer | null = null;
  actions = new Map<string, THREE.AnimationAction>();
  current = '';
  body: THREE.Object3D | null = null;

  constructor(public key: string, anim = 'idle') {
    const g = getGLTF(`people/${key}.glb`);
    if (!g) return;
    const body = SkeletonUtils.clone(g.scene);
    body.rotation.y = Math.PI; // glTF faces +Z
    body.traverse((o) => {
      const m = o as THREE.SkinnedMesh;
      if (!m.isMesh) return;
      m.castShadow = true;
      m.receiveShadow = true;
      m.frustumCulled = false;
      const mat = m.material as THREE.MeshStandardMaterial;
      mat.metalness = 0;
      if (mat.userData.tuned) return;
      mat.userData.tuned = true;
      mat.envMapIntensity = 0.7;
      mat.color.setScalar(0.8);
      if (mat.name.includes('head')) mat.roughness = 0.6;
      if (key === 'hazmat' && mat.name.includes('body')) { mat.color.set(0xc8a868); mat.roughness = 0.55; }
    });
    this.body = body;
    this.object.add(body);
    this.mixer = new THREE.AnimationMixer(body);
    for (const c of clipsFor(key, body)) this.actions.set(c.name, this.mixer.clipAction(c));
    this.play(anim, 0);
    this.mixer.update(Math.random() * 3);
  }

  play(anim: string, fade = 0.3, once = false) {
    if (anim === this.current) return;
    const next = this.actions.get(anim);
    if (!next) return;
    const prev = this.actions.get(this.current);
    next.reset();
    next.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    next.clampWhenFinished = once;
    next.enabled = true;
    next.setEffectiveWeight(1);
    next.play();
    if (prev && fade > 0) next.crossFadeFrom(prev, fade, false);
    else prev?.stop();
    this.current = anim;
  }

  /** Match locomotion clip to ground speed. */
  move(speed: number) {
    if (speed < 0.2) return this.play('idle');
    const a = speed < 2.2 ? 'walk' : speed < 4.6 ? 'run' : 'sprint';
    this.play(a, 0.2);
    this.actions.get(a)?.setEffectiveTimeScale(speed / ANIM_SPEED[a]);
  }

  update(dt: number) { this.mixer?.update(dt); }
  dispose() {
    this.mixer?.stopAllAction();
    this.object.removeFromParent();
  }
}
