import * as THREE from 'three';

const base = () => (import.meta.env?.BASE_URL ?? './') + 'powers/f/';
const canLoad = typeof document !== 'undefined' && typeof (globalThis as any).Image !== 'undefined';

function solid(r: number, g: number, b: number, a: number) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
  t.needsUpdate = true; return t;
}
export const loading: Promise<unknown>[] = [];

/** Loads into a uniform, keeping a fallback until (or unless) the file arrives. */
export function loadInto(u: THREE.IUniform, file: string, fallback: [number, number, number, number], srgb = false) {
  u.value = solid(...fallback);
  if (!canLoad) return u;
  loading.push(new Promise<void>((res) => {
    new THREE.TextureLoader().load(base() + file, (t) => {
      t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.premultiplyAlpha = false; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
      u.value = t; res();
    }, undefined, () => res());
  }));
  return u;
}
export function loadTex(file: string, srgb = false): THREE.Texture | null {
  if (!canLoad) return null;
  let done!: () => void; loading.push(new Promise<void>((r) => (done = r)));
  const t = new THREE.TextureLoader().load(base() + file, () => done(), undefined, () => done());
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
