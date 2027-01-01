import * as THREE from 'three';
import { env, keepAlpha } from './env';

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

export type Surface = 'asphalt' | 'gravel' | 'dirt' | 'concrete' | 'rust' | 'debris' | 'rock' | 'ice' | 'agg' | 'cracked' | 'brick' | 'tar';
const mats = new Map<string, THREE.MeshStandardMaterial>();

/** Bounce from the dust cloud and the street, so the shaded side of a tumbling chunk still shows its texture. */
const fill = { value: new THREE.Color(0.1, 0.1, 0.1) };
export function syncFill() { // mostly neutral, so shade doesn't turn blue
  const l = (env.uSky.value.r + env.uSky.value.g + env.uSky.value.b) / 3;
  fill.value.setScalar(l).lerp(env.uSky.value, 0.3).multiplyScalar(0.22).add(tmp.copy(env.uSunC.value).multiplyScalar(0.035)); }
const tmp = new THREE.Color();
function addFill(m: THREE.MeshStandardMaterial) {
  m.onBeforeCompile = (sh) => {
    sh.uniforms.paFill = fill;
    sh.fragmentShader = 'uniform vec3 paFill;\n' + sh.fragmentShader.replace('#include <emissivemap_fragment>', '#include <emissivemap_fragment>\ntotalEmissiveRadiance += diffuseColor.rgb * paFill;');
  };
  m.customProgramCacheKey = () => 'powersA.fill';
}

export function surfaceMat(s: Surface, tint = 0xffffff, o: { vc?: boolean } = {}) {
  const key = `${s}|${tint}|${!!o.vc}`;
  let m = mats.get(key);
  if (m) return m;
  const f = s === 'concrete' ? 'cracked' : s;
  const orm = tex(`${f}_rough.jpg`);
  m = new THREE.MeshStandardMaterial({
    map: tex(`${f}_diff.jpg`, true), normalMap: tex(`${f}_nor.jpg`), roughnessMap: orm, roughness: 1, metalness: s === 'rust' ? 0.4 : 0,
    color: tint, vertexColors: !!o.vc,
  });
  if (s !== 'rust') { m.aoMap = orm; m.aoMapIntensity = 0.5; }
  m.normalScale.set(1.2, 1.2);
  if (s !== 'ice' && s !== 'rust') addFill(m);
  mats.set(key, m);
  return m;
}

export function crackMat(i: number) {
  const n = (i % 3) + 1;
  return keepAlpha(new THREE.MeshStandardMaterial({
    map: tex(`crack${n}.webp`, true, false), normalMap: tex(`crack${n}_nor.jpg`, false, false), roughness: 0.95, metalness: 0,
    transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4, normalScale: new THREE.Vector2(1.5, 1.5),
  }));
}
