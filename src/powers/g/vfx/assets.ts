import * as THREE from 'three';

const base = () => (import.meta.env?.BASE_URL ?? './') + 'powers/g/';
export const canLoad = typeof document !== 'undefined' && typeof (globalThis as any).Image !== 'undefined';
export const loading: Promise<unknown>[] = [];

export function solid(r: number, g: number, b: number, a = 255) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
  t.needsUpdate = true; return t;
}

/** Loads into a uniform, keeping a fallback until (or unless) the file arrives. */
export function loadInto(file: string, fallback: [number, number, number], o: { srgb?: boolean; clamp?: boolean; alpha?: number } = {}): THREE.IUniform<THREE.Texture> {
  const u = { value: solid(...fallback, o.alpha ?? 255) as THREE.Texture };
  if (!canLoad) return u;
  loading.push(new Promise<void>((res) => {
    new THREE.TextureLoader().load(base() + file, (t) => {
      t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
      t.wrapS = t.wrapT = o.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
      t.anisotropy = 4; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter;
      u.value = t; res();
    }, undefined, () => res());
  }));
  return u;
}
