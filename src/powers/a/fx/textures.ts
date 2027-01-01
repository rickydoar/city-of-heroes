import * as THREE from 'three';

// Procedural tileable textures, generated once per session.

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function valueNoise(period: number, seed: number) {
  const r = rng(seed);
  const g = new Float32Array(period * period).map(() => r());
  return (x: number, y: number) => {
    const fx = x * period, fy = y * period;
    const ix = Math.floor(fx), iy = Math.floor(fy);
    let tx = fx - ix, ty = fy - iy;
    tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
    const x0 = ((ix % period) + period) % period, y0 = ((iy % period) + period) % period;
    const x1 = (x0 + 1) % period, y1 = (y0 + 1) % period;
    const a = g[y0 * period + x0], b = g[y0 * period + x1], c = g[y1 * period + x0], d = g[y1 * period + x1];
    return a + (b - a) * tx + (c - a) * ty + (a - b - c + d) * tx * ty;
  };
}

export function fbm(period: number, oct: number, seed: number) {
  const n = Array.from({ length: oct }, (_, i) => valueNoise(period << i, seed + i * 17));
  return (x: number, y: number) => {
    let s = 0, a = 0.5, t = 0;
    for (const f of n) { s += f(x, y) * a; t += a; a *= 0.5; }
    return s / t;
  };
}

function worley(cells: number, seed: number) {
  const r = rng(seed);
  const pts = new Float32Array(cells * cells * 2).map(() => r());
  const out = { d1: 0, d2: 0, id: 0 };
  return (x: number, y: number) => {
    const fx = x * cells, fy = y * cells, ix = Math.floor(fx), iy = Math.floor(fy);
    let d1 = 9, d2 = 9, id = 0;
    for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
      const cx = ix + i, cy = iy + j;
      const k = (((cy % cells) + cells) % cells) * cells + (((cx % cells) + cells) % cells);
      const dx = cx + pts[k * 2] - fx, dy = cy + pts[k * 2 + 1] - fy;
      const d = Math.sqrt(dx * dx + dy * dy);
      if (d < d1) { d2 = d1; d1 = d; id = k; } else if (d < d2) d2 = d;
    }
    out.d1 = d1; out.d2 = d2; out.id = (id * 0.61803) % 1;
    return out;
  };
}

function dataTex(n: number, fn: (u: number, v: number, o: number[]) => void, srgb = false, repeat = true) {
  const data = new Uint8Array(n * n * 4), o = [0, 0, 0, 1];
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    o[3] = 1; fn(x / n, y / n, o);
    const i = (y * n + x) * 4;
    for (let c = 0; c < 4; c++) data[i + c] = Math.max(0, Math.min(255, o[c] * 255));
  }
  const t = new THREE.DataTexture(data, n, n, THREE.RGBAFormat);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.needsUpdate = true;
  return t;
}

const stretch = (v: number, k = 2) => Math.max(0, Math.min(1, (v - 0.5) * k + 0.5));

export interface Textures { noise: THREE.Texture }
let cache: Textures | null = null;

export function textures(): Textures {
  if (cache) return cache;
  const a = fbm(4, 5, 11), b = fbm(8, 4, 23), w = worley(6, 5), w2 = worley(12, 9);
  // R fbm, G finer fbm, B billowy cells, A cell edges
  const noise = dataTex(256, (u, v, o) => {
    o[0] = stretch(a(u, v), 2.2); o[1] = stretch(b(u, v), 2.4);
    const c = w(u, v); o[2] = 1 - Math.min(1, c.d1);
    const e = w2(u, v); o[3] = Math.max(0, 1 - (e.d2 - e.d1) * 6);
  });
  cache = { noise };
  return cache;
}
