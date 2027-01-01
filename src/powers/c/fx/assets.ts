import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const url = (f: string) => import.meta.env.BASE_URL + 'powers/c/' + f;
const pending: Promise<unknown>[] = [];
const cache = new Map<string, THREE.IUniform<THREE.Texture>>();

function solid(r: number, g: number, b: number, a = 255) {
  const t = new THREE.DataTexture(new Uint8Array([r, g, b, a]), 1, 1);
  t.needsUpdate = true; return t;
}

/** Shared uniform holding a texture; starts as a flat placeholder and swaps in when loaded. */
export function tex(file: string, o: { srgb?: boolean; clamp?: boolean; fill?: [number, number, number, number?]; data?: boolean } = {}) {
  let u = cache.get(file);
  if (u) return u;
  const f = o.fill ?? [128, 128, 128];
  const holder: THREE.IUniform<THREE.Texture> = { value: solid(f[0], f[1], f[2], f[3] ?? 255) };
  cache.set(file, holder);
  const setup = (t: THREE.Texture) => {
    t.wrapS = t.wrapT = o.clamp ? THREE.ClampToEdgeWrapping : THREE.RepeatWrapping;
    t.colorSpace = o.srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
    t.anisotropy = 4; t.needsUpdate = true;
    holder.value.dispose(); holder.value = t;
    for (const fn of listeners.get(file) ?? []) fn(t);
  };
  if (typeof document !== 'undefined') {
    if (o.data) {
      // Premultiplied so filtering and mips stay fringe-free.
      pending.push(fetch(url(file)).then((r) => r.blob()).then((b) => createImageBitmap(b, { premultiplyAlpha: 'premultiply', colorSpaceConversion: 'none', imageOrientation: 'flipY' }))
        .then((bmp) => { const t = new THREE.Texture(bmp as any); t.flipY = false; t.premultiplyAlpha = true; t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; setup(t); }).catch((e) => console.warn('[powersC] asset', file, e)));
    } else pending.push(new THREE.TextureLoader().loadAsync(url(file)).then(setup).catch((e) => console.warn('[powersC] asset', file, e)));
  }
  return holder;
}
const listeners = new Map<string, ((t: THREE.Texture) => void)[]>();
export function onTex(file: string, fn: (t: THREE.Texture) => void, o?: Parameters<typeof tex>[1]) {
  const u = tex(file, o);
  if (!(u.value as THREE.DataTexture).isDataTexture) fn(u.value);
  else { let l = listeners.get(file); if (!l) listeners.set(file, (l = [])); l.push(fn); }
}

const models = new Map<string, Promise<THREE.Group | null>>();
export function model(file: string) {
  let p = models.get(file);
  if (!p) {
    p = typeof document === 'undefined' ? Promise.resolve(null) : new GLTFLoader().loadAsync(url(file)).then((g) => g.scene).catch((e) => { console.warn('[powersC] asset', file, e); return null; });
    models.set(file, p); pending.push(p);
  }
  return p;
}
export const assetsReady = () => Promise.all(pending).then(() => undefined);

export const T = {
  noise: () => tex('noise.png'),
  flip: () => tex('flipbook.webp', { clamp: true, data: true, fill: [0, 0, 0, 0] }),
  flames: () => tex('flames.webp', { clamp: true, fill: [0, 0, 0] }),
  iceMask: () => tex('ice_mask.jpg', { fill: [60, 60, 128] }),
  iceN: () => tex('ice_n.jpg', { fill: [128, 128, 255] }),
  snowN: () => tex('snow_n.jpg', { fill: [128, 128, 255] }),
  scorchC: () => tex('scorch_c.jpg', { srgb: true, fill: [30, 26, 22] }),
  scorchMask: () => tex('scorch_mask.jpg', { fill: [40, 128, 128] }),
};
