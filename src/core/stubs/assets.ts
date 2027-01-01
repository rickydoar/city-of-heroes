import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const base = import.meta.env.BASE_URL + 'engine/';
const gltf = new GLTFLoader();
const texLoader = new THREE.TextureLoader();
const models = new Map<string, Promise<THREE.Group>>();

export function loadModel(name: string) {
  let p = models.get(name);
  if (!p) {
    p = gltf.loadAsync(`${base}models/${name}/m.gltf`).then((g) => {
      g.scene.traverse((o: any) => {
        if (!o.isMesh) return;
        o.castShadow = o.receiveShadow = true;
        const m = o.material as THREE.MeshStandardMaterial;
        if (m.map) m.map.anisotropy = 8;
      });
      return g.scene;
    });
    models.set(name, p);
  }
  return p;
}

export async function loadTex(name: string, srgb = false) {
  const t = await texLoader.loadAsync(`${base}tex/${name}.jpg`);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export async function loadPBR(name: string, extra: THREE.MeshStandardMaterialParameters = {}) {
  const [map, normalMap, orm] = await Promise.all([loadTex(`${name}_c`, true), loadTex(`${name}_n`), loadTex(`${name}_orm`)]);
  return new THREE.MeshStandardMaterial({ map, normalMap, aoMap: orm, roughnessMap: orm, metalnessMap: orm, metalness: 1, roughness: 1, ...extra });
}

/** Alpha-tested ground decal. Stays in the opaque pass so AO, SSR and fog apply. */
export async function loadDecal(name: string, tint: number) {
  const [map, normalMap, orm] = await Promise.all([texLoader.loadAsync(`${base}tex/${name}_c.webp`), loadTex(`${name}_n`), loadTex(`${name}_orm`)]);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;
  const m = new THREE.MeshStandardMaterial({ map, normalMap, aoMap: orm, roughnessMap: orm, metalnessMap: orm, metalness: 1, roughness: 1, color: new THREE.Color(tint, tint, tint), alphaTest: 0.5, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  m.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = max(roughnessFactor, 0.75);'); };
  return m;
}
