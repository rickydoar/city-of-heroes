import * as THREE from 'three';

const base = () => `${import.meta.env.BASE_URL}powers/a/`;
const loader = new THREE.TextureLoader();
const cache = new Map<string, THREE.Texture>();
const pending: Promise<unknown>[] = [];

export function tex(name: string, srgb = false, repeat = true): THREE.Texture {
  let t = cache.get(name);
  if (t) return t;
  let done!: () => void;
  pending.push(new Promise<void>((r) => (done = r)));
  t = loader.load(base() + name, () => done(), undefined, () => done());
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  cache.set(name, t);
  return t;
}
/** Resolves once every texture requested so far has loaded. */
export const assetsReady = () => Promise.all(pending);

export type Surface = 'asphalt' | 'gravel' | 'dirt' | 'concrete' | 'rubble' | 'rust' | 'debris' | 'rock' | 'chipped' | 'ice';
const mats = new Map<string, THREE.MeshStandardMaterial>();

export function surfaceMat(s: Surface, tint = 0xffffff, o: { vc?: boolean } = {}) {
  const key = `${s}|${tint}|${!!o.vc}`;
  let m = mats.get(key);
  if (m) return m;
  const orm = tex(`${s}_rough.jpg`);
  m = new THREE.MeshStandardMaterial({
    map: tex(`${s}_diff.jpg`, true), normalMap: tex(`${s}_nor.jpg`), roughnessMap: orm, roughness: 1, metalness: s === 'rust' ? 0.4 : 0,
    color: tint, vertexColors: !!o.vc,
  });
  if (s !== 'rubble' && s !== 'rust') { m.aoMap = orm; m.aoMapIntensity = 0.8; }
  m.normalScale.set(1.3, 1.3);
  mats.set(key, m);
  return m;
}

export function crackMat(i: number) {
  const n = (i % 2) + 1;
  return new THREE.MeshStandardMaterial({
    map: tex(`crack${n}.webp`, true, false), normalMap: tex(`crack${n}_nor.jpg`, false, false), roughness: 0.95, metalness: 0,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, normalScale: new THREE.Vector2(1.5, 1.5),
  });
}
