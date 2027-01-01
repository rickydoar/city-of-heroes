import * as THREE from 'three';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';

interface MeshMeta { n: number; m: number; min: number[]; ext: number[]; v: [number, number]; i: [number, number] }
interface TexMeta { size: number; count: number; sheets: string[]; keys: string[] }
export interface PackModel { hi: THREE.BufferGeometry; lo: THREE.BufferGeometry; meta: any }

const base = () => import.meta.env.BASE_URL + 'city/';

/** All PBR layers from every pack share one pair of texture arrays. */
export const texArrays = {
  albedo: { value: null as THREE.DataArrayTexture | null },
  data: { value: null as THREE.DataArrayTexture | null },
  keys: new Map<string, number>(),
};
export const layer = (k: string) => texArrays.keys.get(k) ?? -1;

export async function fetchBin(name: string) {
  const r = await fetch(base() + name);
  if (!r.ok) throw new Error(`${name}: ${r.status}`);
  let buf = await r.arrayBuffer();
  const h = new Uint8Array(buf, 0, 2);
  if (h[0] === 0x1f && h[1] === 0x8b) buf = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();
  const jl = new DataView(buf).getUint32(0, true);
  return { meta: JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, jl))), body: new Uint8Array(buf, 4 + jl) };
}

const LUT = new Float32Array(256).map((_, i) => { const c = i / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; });

function decode(m: MeshMeta, body: Uint8Array, layerOff: number) {
  const S = 28, vb = new Uint8Array(m.n * S), ib = new Uint32Array(m.m);
  MeshoptDecoder.decodeVertexBuffer(vb, m.n, S, body.subarray(m.v[0], m.v[0] + m.v[1]));
  MeshoptDecoder.decodeIndexBuffer(new Uint8Array(ib.buffer), m.m, 4, body.subarray(m.i[0], m.i[0] + m.i[1]));
  const dv = new DataView(vb.buffer), n = m.n;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3), col = new Float32Array(n * 3), uv = new Float32Array(n * 2);
  const mat = new Float32Array(n * 4), aux = new Float32Array(n * 4), tex = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * S;
    for (let k = 0; k < 3; k++) {
      pos[i * 3 + k] = m.min[k] + (dv.getUint16(o + k * 2, true) / 65535) * m.ext[k];
      nor[i * 3 + k] = dv.getInt8(o + 8 + k) / 127;
      col[i * 3 + k] = LUT[vb[o + 16 + k]];
    }
    const l = dv.getInt16(o + 6, true);
    tex[i] = l < 0 ? -2 : l + layerOff;
    if (l >= 0) { uv[i * 2] = dv.getInt16(o + 12, true) / 4096; uv[i * 2 + 1] = dv.getInt16(o + 14, true) / 4096; }
    mat[i * 4] = vb[o + 20] / 255; mat[i * 4 + 1] = vb[o + 21] / 255; mat[i * 4 + 2] = vb[o + 19]; mat[i * 4 + 3] = vb[o + 11];
    aux[i * 4] = dv.getInt16(o + 24, true) / 500; aux[i * 4 + 1] = dv.getInt16(o + 26, true) / 500; aux[i * 4 + 2] = vb[o + 22]; aux[i * 4 + 3] = vb[o + 23] / 255;
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  g.setAttribute('aMat', new THREE.BufferAttribute(mat, 4));
  g.setAttribute('aAux', new THREE.BufferAttribute(aux, 4));
  g.setAttribute('aTex', new THREE.BufferAttribute(tex, 1));
  g.setIndex(new THREE.BufferAttribute(n < 65536 ? Uint16Array.from(ib) : ib, 1));
  g.computeBoundingBox(); g.computeBoundingSphere();
  return g;
}

async function pixels(url: string, scale: number) {
  const blob = await (await fetch(url)).blob();
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const w = Math.round(bmp.width * scale), h = Math.round(bmp.height * scale);
  const c = new OffscreenCanvas(w, h), g = c.getContext('2d', { willReadFrequently: true })!;
  g.drawImage(bmp, 0, 0, w, h); bmp.close();
  return { w, h, d: g.getImageData(0, 0, w, h).data };
}

function arrTex(d: Uint8Array, s: number, n: number, srgb: boolean) {
  const t = new THREE.DataArrayTexture(d, s, s, n);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = 4; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.needsUpdate = true;
  return t;
}

export function ensureTexArrays() {
  if (texArrays.albedo.value) return;
  texArrays.albedo.value = arrTex(new Uint8Array([255, 255, 255, 255]), 1, 1, true);
  texArrays.data.value = arrTex(new Uint8Array([128, 128, 200, 0]), 1, 1, false);
}

/** Loads packs; a missing pack yields an empty map so procedural fallbacks take over. */
export async function loadPacks(names: string[], half = false): Promise<Record<string, PackModel>> {
  await MeshoptDecoder.ready;
  const packs = (await Promise.all(names.map((n) => fetchBin(n + '.bin').catch((e) => { console.warn('[city] pack unavailable', n, e); return null; })))).filter((p) => !!p);
  const total = packs.reduce((a, p) => a + (p.meta.tex?.count ?? 0), 0);
  const size0 = packs.find((p) => p.meta.tex)?.meta.tex.size ?? 512, scale = half ? 0.5 : 1, S = size0 * scale;
  const out: Record<string, PackModel> = {};
  if (total) {
    const A = new Uint8Array(S * S * 4 * total), D = new Uint8Array(S * S * 4 * total);
    let off = 0; const jobs: Promise<void>[] = [];
    for (const p of packs) {
      const t: TexMeta | undefined = p.meta.tex; (p as any).off = off;
      if (!t) continue;
      t.keys.forEach((k, i) => texArrays.keys.set(k, off + i));
      t.sheets.forEach((sh, si) => {
        const o0 = off + si * 16, cnt = Math.min(16, t.count - si * 16);
        jobs.push(Promise.all(['a', 'n', 'm'].map((s) => pixels(`${base()}${sh}_${s}.webp`, scale))).then(([a, n, m]) => {
          for (let j = 0; j < cnt; j++) {
            const ox = (j % 4) * S, oy = Math.floor(j / 4) * S, dst = (o0 + j) * S * S * 4;
            for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
              const i = ((oy + y) * a.w + ox + x) * 4, o = dst + (y * S + x) * 4;
              A[o] = a.d[i]; A[o + 1] = a.d[i + 1]; A[o + 2] = a.d[i + 2]; A[o + 3] = m.d[i];
              D[o] = n.d[i]; D[o + 1] = n.d[i + 1]; D[o + 2] = n.d[i + 2]; D[o + 3] = m.d[i + 1];
            }
          }
        }));
      });
      off += t.count;
    }
    await Promise.all(jobs);
    texArrays.albedo.value = arrTex(A, S, total, true);
    texArrays.data.value = arrTex(D, S, total, false);
  }
  ensureTexArrays();
  for (const p of packs) for (const id in p.meta.models) {
    const m = p.meta.models[id];
    out[id] = { hi: decode(m.hi, p.body, (p as any).off ?? 0), lo: decode(m.lo, p.body, (p as any).off ?? 0), meta: m };
  }
  return out;
}
