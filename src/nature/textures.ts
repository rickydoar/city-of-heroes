import * as THREE from 'three';
import { assetUrl } from './util';

export interface AtlasMeta { cols: number; rows: number; tiles: { mean: number[]; coverage: number }[]; barkLayers: number }
export interface TileInfo { u0: number; v0: number; u1: number; v1: number; foot: number; top: number; height: number }
export interface NatureTextures { leaves: THREE.DataTexture; leafNormals: THREE.Texture; bark: THREE.DataArrayTexture; barkNormals: THREE.DataArrayTexture; tiles: TileInfo[]; meta: AtlasMeta }

async function pixels(name: string, scale = 1) {
  const res = await fetch(assetUrl(name));
  if (!res.ok) throw new Error(`nature: ${name} ${res.status}`);
  const bmp = await createImageBitmap(await res.blob(), { colorSpaceConversion: 'none', premultiplyAlpha: 'none' });
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = new OffscreenCanvas(w, h);
  const g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return { data: new Uint8Array(g.getImageData(0, 0, w, h).data.buffer), w, h };
}

/** Mip chain whose alpha keeps each tile's coverage, so distant crowns stay full (after slop-newyork). */
function coverageMips(level0: Uint8Array, W: number, H: number, cols: number, rows: number) {
  const levels = [{ data: level0, width: W, height: H }];
  const target: number[] = [];
  const ts = W / cols;
  for (let ty = 0; ty < rows; ty++) for (let tx = 0; tx < cols; tx++) {
    let n = 0;
    for (let y = 0; y < ts; y++) for (let x = 0; x < ts; x++) if (level0[((ty * ts + y) * W + tx * ts + x) * 4 + 3] >= 128) n++;
    target.push(n / (ts * ts));
  }
  const mean = target.reduce((a, b) => a + b, 0) / target.length;
  let src = level0, w = W, h = H;
  const hist = new Uint32Array(256);
  while (w > 1 || h > 1) {
    const nw = Math.max(1, w >> 1), nh = Math.max(1, h >> 1);
    const raw = new Uint8Array(nw * nh * 4);
    for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
      const i0 = (Math.min(h - 1, y * 2) * w + Math.min(w - 1, x * 2)) * 4;
      const i1 = i0 + (x * 2 + 1 < w ? 4 : 0);
      const d = y * 2 + 1 < h ? w * 4 : 0;
      const o = (y * nw + x) * 4;
      for (let c = 0; c < 4; c++) raw[o + c] = (src[i0 + c] + src[i1 + c] + src[i0 + d + c] + src[i1 + d + c] + 2) >> 2;
    }
    const dst = raw.slice();
    const per = nw >= cols * 4;
    const cx = per ? cols : 1, cy = per ? rows : 1, tw = nw / cx, th = nh / cy;
    for (let ty = 0; ty < cy; ty++) for (let tx = 0; tx < cx; tx++) {
      const want = (per ? target[ty * cx + tx] : mean) * tw * th;
      hist.fill(0);
      for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) hist[raw[((ty * th + y) * nw + tx * tw + x) * 4 + 3]]++;
      let acc = 0, star = 255;
      for (let a = 255; a >= 1; a--) { acc += hist[a]; if (acc >= want) { star = a; break; } }
      const s = Math.min(4, 128 / star);
      for (let y = 0; y < th; y++) for (let x = 0; x < tw; x++) {
        const i = ((ty * th + y) * nw + tx * tw + x) * 4 + 3;
        dst[i] = Math.min(255, Math.round(raw[i] * s));
      }
    }
    levels.push({ data: dst, width: nw, height: nh });
    src = raw; w = nw; h = nh;
  }
  return levels;
}

function outline(data: Uint8Array, W: number, ox: number, oy: number, ts: number) {
  const reach: number[] = [];
  for (let r = 0; r < ts; r++) {
    const y = oy + ts - 1 - r;
    let far = 0;
    for (let x = 0; x < ts; x++) if (data[(y * W + ox + x) * 4 + 3] > 40) far = Math.max(far, Math.abs(x + 0.5 - ts / 2) + 2);
    reach.push(Math.min(0.5, far / ts));
  }
  let rows = ts;
  while (rows > 0 && reach[rows - 1] <= 0) rows--;
  const height = Math.min(1, (rows + 1) / ts);
  let best = { foot: 0.5, top: 0.5, height }, least = 1;
  for (let foot = 0.5; foot > 0.04; foot -= 0.02) {
    if (foot < reach[0]) break;
    let top = 0.04;
    for (let r = 1; r < rows; r++) top = Math.max(top, foot + ((reach[r] - foot) * rows) / r);
    if (top <= 0.5 && foot + top < least) { least = foot + top; best = { foot, top, height }; }
  }
  return best;
}

function arrayTex(p: { data: Uint8Array; w: number; h: number }, layers: number, srgb: boolean) {
  const t = new THREE.DataArrayTexture(p.data, p.w, p.w, layers);
  t.format = THREE.RGBAFormat;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.anisotropy = 4;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.needsUpdate = true;
  return t;
}

export async function loadTextures(low: boolean): Promise<NatureTextures> {
  const bs = low ? 0.5 : 1;
  const [meta, c, a, n, bc, bn] = await Promise.all([
    fetch(assetUrl('atlas.json')).then((r) => r.json() as Promise<AtlasMeta>),
    pixels('leaves_c.webp'), pixels('leaves_a.webp'), pixels('leaves_n.webp', bs), pixels('bark_c.webp', bs), pixels('bark_n.webp', bs),
  ]);
  for (let i = 0; i < c.data.length; i += 4) c.data[i + 3] = a.data[i];
  const leaves = new THREE.DataTexture(c.data, c.w, c.h, THREE.RGBAFormat, THREE.UnsignedByteType);
  leaves.mipmaps = coverageMips(c.data, c.w, c.h, meta.cols, meta.rows) as unknown as typeof leaves.mipmaps;
  leaves.generateMipmaps = false;
  leaves.minFilter = THREE.LinearMipmapLinearFilter;
  leaves.magFilter = THREE.LinearFilter;
  leaves.anisotropy = 4;
  leaves.colorSpace = THREE.SRGBColorSpace;
  leaves.needsUpdate = true;
  const leafNormals = new THREE.DataTexture(n.data, n.w, n.h, THREE.RGBAFormat, THREE.UnsignedByteType);
  leafNormals.generateMipmaps = true;
  leafNormals.minFilter = THREE.LinearMipmapLinearFilter;
  leafNormals.magFilter = THREE.LinearFilter;
  leafNormals.needsUpdate = true;
  const ts = c.w / meta.cols;
  const tiles = meta.tiles.map((_, k) => {
    const ox = (k % meta.cols) * ts, oy = Math.floor(k / meta.cols) * ts;
    return { u0: ox / c.w, u1: (ox + ts) / c.w, v0: (oy + ts) / c.h, v1: oy / c.h, ...outline(c.data, c.w, ox, oy, ts) };
  });
  return { leaves, leafNormals, bark: arrayTex(bc, meta.barkLayers, true), barkNormals: arrayTex(bn, meta.barkLayers, false), tiles, meta };
}
