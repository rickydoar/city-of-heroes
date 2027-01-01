import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { geo, noise3 } from './geometry';

const base = () => (import.meta.env?.BASE_URL ?? './') + 'powers/b/';

/** Flipbook atlases. r = luminance, g = alpha, b = heat. */
export const FLIPS = { smoke: 8, wisp: 8, burst: 5, explosion: 5, plasma: 8, plasma2: 8 } as const;
export type FlipName = keyof typeof FLIPS;

function blank(r: number, g: number, b: number) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1); t.needsUpdate = true; return t;
}

class Assets {
  flips = Object.fromEntries(Object.keys(FLIPS).map((k) => [k, { value: blank(0, 0, 0) as THREE.Texture }])) as Record<FlipName, { value: THREE.Texture }>;
  rock = new THREE.MeshStandardMaterial({ color: 0x77726c, roughness: 1 });
  concrete = new THREE.MeshStandardMaterial({ color: 0xa8a49e, roughness: 1 });
  rubble = new THREE.MeshStandardMaterial({ color: 0xb0aca6, roughness: 1 });
  asphalt = new THREE.MeshStandardMaterial({ color: 0x9a9a9a, roughness: 0.95 });
  steel = new THREE.MeshStandardMaterial({ color: 0x4a3326, roughness: 0.7, metalness: 0.6 });
  ice = new THREE.MeshPhysicalMaterial({ color: 0xc4dcea, roughness: 0.35, metalness: 0, clearcoat: 1, clearcoatRoughness: 0.08, ior: 1.31, specularIntensity: 1, emissive: 0x1c3040, envMapIntensity: 1.8, transparent: true, opacity: 0.88 });
  /** Ground and wall damage decals, once loaded. */
  decals: { crack: THREE.MeshStandardMaterial[]; wall: THREE.MeshStandardMaterial; scorch: THREE.MeshStandardMaterial } | null = null;
  boulder: THREE.BufferGeometry = geo('rock');
  pebble: THREE.BufferGeometry = geo('pebble');
  boulderMat: THREE.Material = this.rock;
  pebbleMat: THREE.Material = this.rock;
  ready: Promise<void> | null = null;
  private subs: (() => void)[] = [];
  onRocks(f: () => void) { this.subs.push(f); }

  load() {
    if (this.ready) return this.ready;
    if (typeof document === 'undefined') return (this.ready = Promise.resolve());
    const tl = new THREE.TextureLoader();
    const tex = (f: string, srgb = false, rep = true) => tl.loadAsync(base() + f).then((t) => {
      if (srgb) t.colorSpace = THREE.SRGBColorSpace;
      if (rep) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
      return t;
    });
    const jobs: Promise<unknown>[] = [];
    for (const k of Object.keys(FLIPS) as FlipName[]) jobs.push(tex(k + '.webp', false, false).then((t) => { t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; this.flips[k].value = t; }));
    const skin = (m: THREE.MeshStandardMaterial, n: string, rough = true) => {
      jobs.push(tex(n + '_c.jpg', true).then((t) => { m.map = t; m.needsUpdate = true; }));
      jobs.push(tex(n + '_n.jpg').then((t) => { m.normalMap = t; m.normalScale.set(1.4, 1.4); m.needsUpdate = true; }));
      if (rough) jobs.push(tex(n + '_r.jpg').then((t) => { m.roughnessMap = t; m.needsUpdate = true; }));
    };
    skin(this.rock, 'rock'); skin(this.concrete, 'concrete'); skin(this.rubble, 'rubble'); skin(this.asphalt, 'asphalt', false); skin(this.ice, 'ice');
    const decal = (map: THREE.Texture, normalMap: THREE.Texture | null = null) => new THREE.MeshStandardMaterial({ map, normalMap, roughness: 1, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    const cr = (n: string) => Promise.all([tex(n + '_c.webp', true, false), tex(n + '_n.jpg', false, false)]).then(([m, nm]) => decal(m, nm));
    jobs.push(Promise.all([cr('crack'), cr('crack2'), cr('crackw'), tex('scorch.webp', true, false)]).then(([a, b, wall, s]) => { this.decals = { crack: [a, b], wall, scorch: decal(s) }; }));
    const gl = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
    const model = (f: string) => gl.loadAsync(base() + f).then((g) => {
      let mesh: THREE.Mesh | null = null; g.scene.updateMatrixWorld(true);
      g.scene.traverse((o) => { if ((o as THREE.Mesh).isMesh && !mesh) mesh = o as THREE.Mesh; });
      const m = mesh as unknown as THREE.Mesh;
      const src = m.geometry, out = new THREE.BufferGeometry();
      for (const k of ['position', 'normal', 'uv']) {
        const a = src.attributes[k], arr = new Float32Array(a.count * a.itemSize);
        for (let i = 0; i < a.count; i++) for (let j = 0; j < a.itemSize; j++) arr[i * a.itemSize + j] = a.getComponent(i, j);
        out.setAttribute(k, new THREE.BufferAttribute(arr, a.itemSize));
      }
      out.setIndex(src.index);
      out.applyMatrix4(m.matrixWorld); out.computeBoundingBox();
      const bb = out.boundingBox!, c = bb.getCenter(new THREE.Vector3()), s = bb.getSize(new THREE.Vector3());
      const k = 2 / Math.max(s.x, s.y, s.z);
      out.translate(-c.x, -c.y, -c.z); out.scale(k, k, k); out.computeBoundingSphere();
      return { g: out, m: m.material as THREE.Material };
    });
    jobs.push(Promise.all([model('boulder.glb'), model('rock.glb')]).then(([b, r]) => {
      this.boulder = b.g; this.boulderMat = b.m; this.pebble = r.g; this.pebbleMat = r.m;
      this.subs.forEach((f) => f());
    }));
    return (this.ready = Promise.allSettled(jobs).then(() => {}));
  }
}
export const assets = new Assets();

/** Broken slab: irregular fractured outline, asphalt top, rough concrete sides. Radius ~1. */
const slabs: THREE.BufferGeometry[][] = [];
function slabGeo(seed: number) {
  if (slabs[seed]) return slabs[seed];
  const n = 22, ring: THREE.Vector2[] = [];
  const corners = Array.from({ length: 6 }, (_, i) => { const a = (i / 6) * 6.283 + noise3(i, seed, 1) * 0.7, r = 0.7 + noise3(i * 3.1, seed, 7) * 0.5; return new THREE.Vector2(Math.cos(a) * r, Math.sin(a) * r * 0.8); });
  for (let i = 0; i < n; i++) {
    const f = (i / n) * 6, k = Math.floor(f), p = corners[k].clone().lerp(corners[(k + 1) % 6], f - k);
    ring.push(p.multiplyScalar(0.93 + noise3(i * 1.7, seed * 5, 3) * 0.14));
  }
  const th = 0.28;
  const top: number[] = [], tuv: number[] = [], side: number[] = [], suv: number[] = [];
  const push = (P: number[], U: number[], x: number, y: number, z: number, u: number, v: number) => { P.push(x, y, z); U.push(u, v); };
  for (let i = 0; i < n; i++) {
    const a = ring[i], b = ring[(i + 1) % n];
    for (const [x, z] of [[0, 0], [b.x, b.y], [a.x, a.y]]) push(top, tuv, x, th / 2, z, x * 0.8 + seed, z * 0.8);
    const ia = 0.8 + noise3(i, seed, 9) * 0.2, ib = 0.8 + noise3((i + 1) % n, seed, 9) * 0.2;
    const A = [a.x, th / 2, a.y], B = [b.x, th / 2, b.y], Am = [a.x * 1.04, 0, a.y * 1.04], Bm = [b.x * 1.04, 0, b.y * 1.04], C = [a.x * ia, -th / 2, a.y * ia], D = [b.x * ib, -th / 2, b.y * ib];
    const quad = (p: number[], q: number[], r: number[], s: number[]) => { for (const v of [p, q, r, p, r, s]) push(side, suv, v[0], v[1], v[2], (v[0] + v[2]) * 1.2, v[1] * 1.5 + v[0] * 0.3); };
    quad(A, B, Bm, Am); quad(Am, Bm, D, C);
    for (const v of [[0, -th / 2 - 0.05, 0], C, D]) push(side, suv, v[0], v[1], v[2], v[0], v[2]);
  }
  const mk = (P: number[], U: number[]) => { const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(U, 2)); g.computeVertexNormals(); return g; };
  return (slabs[seed] = [mk(top, tuv), mk(side, suv)]);
}

/** A physical-looking chunk of the world, radius r. */
export function rubbleMesh(kind: string, r: number): THREE.Group {
  const g = new THREE.Group();
  const add = (geom: THREE.BufferGeometry, m: THREE.Material, s = r) => { const me = new THREE.Mesh(geom, m); me.scale.setScalar(s); me.castShadow = me.receiveShadow = true; g.add(me); return me; };
  if (kind === 'slab') { const [t, s] = slabGeo(Math.floor(Math.random() * 5)); add(t, assets.asphalt, r * 1.3); add(s, assets.rubble, r * 1.3); if (r > 0.7) add(geo(Math.random() < 0.5 ? 'rebar' : 'rebar2'), assets.steel, r * 1.3); }
  else if (kind === 'ice') add(geo('cluster'), assets.ice, r * 1.6).position.y = -r * 0.7;
  else if (kind === 'rubble') {
    const m = add(geo(Math.random() < 0.5 ? 'chunk' : 'chunk2'), Math.random() < 0.5 ? assets.concrete : assets.rubble); m.rotation.set(Math.random() * 3, Math.random() * 3, 0);
    if (r > 0.7) add(geo('rebar2'), assets.steel, r * 1.05).rotation.copy(m.rotation);
  }
  else add(assets.boulder, assets.boulderMat);
  return g;
}
