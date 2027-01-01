import * as THREE from 'three';

export const LAYERS = ['rubble', 'broken', 'concrete', 'debris', 'cracked', 'brick', 'wood', 'rust', 'asphalt', 'dirt', 'burned', 'plaster', 'gravel', 'ice'] as const;
export type LayerName = (typeof LAYERS)[number];
export const L = Object.fromEntries(LAYERS.map((n, i) => [n, i])) as Record<LayerName, number>;
/** Metres covered by one tile of each layer. */
const SCALE: Record<LayerName, number> = { rubble: 3.2, broken: 1.6, concrete: 3, debris: 2.5, cracked: 3, brick: 2.2, wood: 2.2, rust: 1.5, asphalt: 3.5, dirt: 3.5, burned: 3, plaster: 3, gravel: 2.5, ice: 3 };

export interface Assets {
  albedo: THREE.DataArrayTexture;
  /** rg normal, b roughness, a height */
  normal: THREE.DataArrayTexture;
  /** mean linear colour and 1/scale per layer */
  meta: THREE.Vector4[];
  rooms: THREE.Texture;
  noise: THREE.Texture;
  masks: THREE.Texture;
  glass: THREE.Texture;
  smokePos: THREE.Texture;
  smokeNeg: THREE.Texture;
  fire: THREE.Texture;
  explosion: THREE.Texture;
  dispose(): void;
}

const url = (p: string) => import.meta.env.BASE_URL + 'destruction/' + p;

async function bitmap(p: string): Promise<ImageBitmap | null> {
  try {
    const r = await fetch(url(p));
    if (!r.ok) throw new Error(String(r.status));
    return await createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  } catch (e) {
    console.warn('[destruction] missing texture', p, e);
    return null;
  }
}

async function tex(p: string, srgb: boolean, repeat = false, mips = true): Promise<THREE.Texture> {
  const bm = await bitmap(p);
  let t: THREE.Texture;
  if (bm) t = new THREE.Texture(bm);
  else t = new THREE.DataTexture(new Uint8Array([128, 128, 128, 0]), 1, 1);
  t.flipY = false;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = mips && !!bm;
  t.minFilter = t.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

function arrayTex(data: Uint8Array, size: number, n: number, srgb: boolean) {
  const t = new THREE.DataArrayTexture(data, size, size, n);
  t.format = THREE.RGBAFormat;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  t.onUpdate = () => { (t.image as any).data = null; };
  return t;
}

export async function loadAssets(size: number): Promise<Assets> {
  const n = LAYERS.length, px = size * size * 4;
  const alb = new Uint8Array(px * n), nrm = new Uint8Array(px * n);
  const cv = new OffscreenCanvas(size, size);
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  const read = (bm: ImageBitmap | null, fill: number[]) => {
    if (!bm) { const d = new Uint8ClampedArray(px); for (let i = 0; i < px; i += 4) d.set(fill, i); return d; }
    g.drawImage(bm, 0, 0, size, size); bm.close();
    return g.getImageData(0, 0, size, size).data;
  };
  const meta: THREE.Vector4[] = [];
  const sets = LAYERS.map(async (name, i) => {
    const [c, nm, a] = await Promise.all([bitmap(`tex/${name}_c.jpg`), bitmap(`tex/${name}_n.jpg`), bitmap(`tex/${name}_a.jpg`)]);
    const C = read(c, [120, 115, 110, 255]), N = read(nm, [128, 128, 255, 255]), A = read(a, [255, 220, 128, 255]);
    let r = 0, gg = 0, b = 0;
    const o = i * px;
    for (let k = 0; k < px; k += 4) {
      const ao = 0.55 + 0.45 * (A[k] / 255);
      alb[o + k] = C[k] * ao; alb[o + k + 1] = C[k + 1] * ao; alb[o + k + 2] = C[k + 2] * ao; alb[o + k + 3] = 255;
      nrm[o + k] = N[k]; nrm[o + k + 1] = N[k + 1]; nrm[o + k + 2] = A[k + 1]; nrm[o + k + 3] = A[k + 2];
      if ((k & 63) === 0) { r += C[k]; gg += C[k + 1]; b += C[k + 2]; }
    }
    const cnt = px / 256;
    const m = new THREE.Color().setRGB(r / cnt / 255, gg / cnt / 255, b / cnt / 255, THREE.SRGBColorSpace);
    meta[i] = new THREE.Vector4(m.r, m.g, m.b, 1 / SCALE[name]);
  });
  const [rooms, noise, masks, glass, smokePos, smokeNeg, fire, explosion] = await Promise.all([
    tex('tex/rooms_c.jpg', true), tex('tex/noise.png', false, true), tex('decal/masks.jpg', false), tex('decal/glass.jpg', false),
    tex('fx/smoke_pos.webp', false), tex('fx/smoke_neg.webp', false), tex('fx/fire.webp', false), tex('fx/explosion.webp', true),
    ...sets,
  ]);
  const albedo = arrayTex(alb, size, n, true), normal = arrayTex(nrm, size, n, false);
  const all = [albedo, normal, rooms, noise, masks, glass, smokePos, smokeNeg, fire, explosion];
  return { albedo, normal, meta, rooms, noise, masks, glass, smokePos, smokeNeg, fire, explosion, dispose: () => all.forEach((t) => t.dispose()) };
}
