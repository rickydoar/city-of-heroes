// Loading and decoding of the baked world data (see tools/world/bake.py).

export const LAT0 = 37.788, LON0 = -122.4075;
export const M_LAT = 110574, M_LON = 111320 * Math.cos((37.788 * Math.PI) / 180);

export const RF = { BRIDGE: 1, ONEWAY: 2, BRICK: 4, WALK: 8, DIRT: 16, RED: 32, LOMBARD: 64, BIKE: 128 } as const;
export const RK = { HIGHWAY: 0, MAJOR: 1, STREET: 2, PATH: 3, CABLE: 4, RAIL: 5, SERVICE: 6, STEPS: 7, CROSSING: 8 } as const;
export const BF = { SHOP: 1, PITCH: 2, HIP: 4, CROWN: 8, HERO: 16, CORE: 32 } as const;
export const EF = { PARTY: 1, STREET: 2, HIDDEN: 4 } as const;
export const CV = { WATER: 0, URBAN: 1, GRASS: 2, FOREST: 3, DRY: 4, SAND: 5, ROCK: 6, ASPHALT: 7, PLAZA: 8, DIRT: 9, PITCH: 10, YARD: 11, ROAD: 12, BLD: 13, WET: 14, FLOWER: 15 } as const;

type Arr = Float32Array | Int32Array | Uint32Array | Int16Array | Uint16Array | Int8Array | Uint8Array;
const CTORS: Record<string, any> = { f4: Float32Array, i4: Int32Array, u4: Uint32Array, i2: Int16Array, u2: Uint16Array, i1: Int8Array, u1: Uint8Array };

export const assetUrl = (p: string) => import.meta.env.BASE_URL + 'world/' + p;

export async function fetchGz(p: string): Promise<ArrayBuffer> {
  const res = await fetch(assetUrl(p));
  if (!res.ok) throw new Error(`world: failed to load ${p} (${res.status})`);
  const buf = await res.arrayBuffer();
  const b = new Uint8Array(buf, 0, 2);
  if (b[0] !== 0x1f || b[1] !== 0x8b) return buf; // already decoded by the server
  const s = new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(s).arrayBuffer();
}

export function unpack(buf: ArrayBuffer): { meta: any; s: Record<string, any> } {
  const hl = new DataView(buf).getUint32(4, true);
  const h = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, hl)));
  const s: Record<string, Arr> = {};
  for (const k in h.sections) {
    const [t, off, n] = h.sections[k];
    s[k] = new CTORS[t](buf, 8 + hl + off, n);
  }
  return { meta: h.meta, s };
}

export interface Manifest {
  bounds: [number, number, number, number];
  tile: number; nt: number;
  start: [number, number, number];
  origin_site: [number, number, number];
  districts: { id: string; name: string; x: number; z: number; r: number; min: number; max: number; style: string }[];
  places: { id: string; name: string; x: number; z: number; r: number }[];
  exclusions: { id: string; x: number; z: number; r: number }[];
  counts: Record<string, number>;
  sources: Record<string, { name: string; via: string; license: string; url: string; note?: string }>;
}

export interface Deck { k: number; y: number; v: number[]; r: number[]; t: number[]; minX: number; minZ: number; maxX: number; maxZ: number }

/** Finer heightfield laid over one rectangle of the terrain. */
export interface Detail { x0: number; z0: number; x1: number; z1: number; nx: number; nz: number; step: number; h: Float32Array; rock: Uint8Array }

export class Terrain {
  detail: Detail | null = null;
  n: number; step: number; h: Float32Array; maxH: Float32Array; cn: number;
  farN: number; farStep: number; farMinX: number; farMinZ: number; far: Float32Array;
  constructor(m: any, s: any, public minX: number, public minZ: number) {
    this.n = m.n; this.step = m.step;
    this.h = new Float32Array(this.n * this.n);
    for (let j = 0; j < this.n; j++) {
      let a = 0;
      for (let i = 0; i < this.n; i++) { a = (a + s.h[j * this.n + i]) << 16 >> 16; this.h[j * this.n + i] = a * m.scale; }
    }
    this.farN = m.farN; this.farStep = m.farStep; this.farMinX = m.farMinX; this.farMinZ = m.farMinZ;
    this.far = new Float32Array(this.farN * this.farN);
    for (let j = 0; j < this.farN; j++) {
      let a = 0;
      for (let i = 0; i < this.farN; i++) { a = (a + s.far[j * this.farN + i]) << 16 >> 16; this.far[j * this.farN + i] = a; }
    }
    // coarse max-height grid (64 m) for ray culling
    this.cn = (this.n - 1) / 8;
    this.maxH = new Float32Array(this.cn * this.cn).fill(-1e9);
    for (let j = 0; j < this.n; j++) for (let i = 0; i < this.n; i++) {
      const v = this.h[j * this.n + i];
      const ci = Math.min(this.cn - 1, i >> 3), cj = Math.min(this.cn - 1, j >> 3);
      for (let b = (j & 7) === 0 && cj > 0 ? cj - 1 : cj; b <= cj; b++)
        for (let a = (i & 7) === 0 && ci > 0 ? ci - 1 : ci; a <= ci; a++)
          if (v > this.maxH[b * this.cn + a]) this.maxH[b * this.cn + a] = v;
    }
  }
  setDetail(m: any, s: Record<string, any>) {
    const { x0, z0, nx, nz, step } = m, h = new Float32Array(nx * nz);
    for (let j = 0; j < nz; j++) {
      let a = 0;
      for (let i = 0; i < nx; i++) {
        a = (a + s.h[j * nx + i]) << 16 >> 16;
        const v = (h[j * nx + i] = a * m.scale);
        const c = Math.floor((z0 + j * step - this.minZ) / 64) * this.cn + Math.floor((x0 + i * step - this.minX) / 64);
        if (v > this.maxH[c]) this.maxH[c] = v;
      }
    }
    this.detail = { x0, z0, x1: x0 + (nx - 1) * step, z1: z0 + (nz - 1) * step, nx, nz, step, h, rock: s.rock };
  }
  /** Height matching the triangulation of the finest terrain mesh. */
  height(x: number, z: number): number {
    const D = this.detail;
    if (D && x >= D.x0 && z >= D.z0 && x < D.x1 && z < D.z1) {
      const fx = (x - D.x0) / D.step, fz = (z - D.z0) / D.step, i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, o = j * D.nx + i, h = D.h;
      const a = h[o], b = h[o + 1], c = h[o + D.nx], d = h[o + D.nx + 1];
      return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
    }
    const fx = (x - this.minX) / this.step, fz = (z - this.minZ) / this.step;
    if (fx < 0 || fz < 0 || fx >= this.n - 1 || fz >= this.n - 1) return this.farHeight(x, z);
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, o = j * this.n + i, h = this.h;
    const a = h[o], b = h[o + 1], c = h[o + this.n], d = h[o + this.n + 1];
    return u + v <= 1 ? a + (b - a) * u + (c - a) * v : d + (c - d) * (1 - u) + (b - d) * (1 - v);
  }
  farHeight(x: number, z: number): number {
    const fx = Math.min(this.farN - 1.001, Math.max(0, (x - this.farMinX) / this.farStep));
    const fz = Math.min(this.farN - 1.001, Math.max(0, (z - this.farMinZ) / this.farStep));
    const i = fx | 0, j = fz | 0, u = fx - i, v = fz - j, o = j * this.farN + i, h = this.far;
    return (h[o] * (1 - u) + h[o + 1] * u) * (1 - v) + (h[o + this.farN] * (1 - u) + h[o + this.farN + 1] * u) * v;
  }
  at(i: number, j: number) {
    i = i < 0 ? 0 : i >= this.n ? this.n - 1 : i; j = j < 0 ? 0 : j >= this.n ? this.n - 1 : j;
    return this.h[j * this.n + i];
  }
}

export interface Buildings {
  count: number; tstart: Uint32Array; vstart: Uint32Array; istart: Uint32Array;
  nv: Uint8Array; ntri: Uint8Array; style: Uint8Array; color: Uint8Array; flags: Uint8Array; front: Uint8Array; seed: Uint8Array; look: Uint8Array;
  ef: Uint8Array; tri: Uint8Array;
  v: Float32Array; // x,z
  base: Float32Array; drop: Float32Array; h: Float32Array; minh: Float32Array;
  box: Float32Array; // minX minZ maxX maxZ
}

export interface Roads {
  count: number; tstart: Uint32Array; vstart: Uint32Array; n: Uint16Array;
  kind: Uint8Array; w: Float32Array; f: Uint8Array; lanes: Uint8Array;
  v: Float32Array; y: Float32Array; // y only meaningful for bridges
  wear: Uint8Array; curb: Uint8Array;
}

/** Draped sidewalk (k&3 = 1) and carriageway (k&3 = 0) meshes plus curb lines for one tile. */
export interface CurbTile { v: Float32Array; k: Uint8Array; i: Uint32Array; lines: Float32Array[]; walls: Uint8Array }


export interface WorldData {
  m: Manifest; terrain: Terrain; b: Buildings; r: Roads; decks: Deck[];
  cover: Uint8Array; coverN: number; coverStep: number; curbs: Map<number, CurbTile>;
}

export async function loadWorld(progress: (f: number, l: string) => void): Promise<WorldData> {
  const m: Manifest = await (await fetch(assetUrl('manifest.json'))).json();
  const [minX, minZ] = m.bounds, T = m.tile, NT = m.nt;
  let done = 0;
  const files = ['terrain.bin', 'cover.bin', 'buildings.bin', 'roads.bin', 'decks.json.gz', 'curbs.bin', 'island.bin'];
  const bufs = await Promise.all(files.map((f) => fetchGz(f).then((b) => { progress(0.1 + 0.5 * (++done / files.length), 'Loading San Francisco'); return b; })));
  const [tr, cv, bd, rd] = bufs.slice(0, 4).map(unpack);
  const terrain = new Terrain(tr.meta, tr.s, minX, minZ);
  const isl = unpack(bufs[6]); terrain.setDetail(isl.meta, isl.s);

  const s = bd.s, n = s.nv.length;
  const b: Buildings = {
    count: n, tstart: s.tstart, vstart: new Uint32Array(n + 1), istart: new Uint32Array(n + 1),
    nv: s.nv, ntri: s.ntri, style: s.style, color: s.color, flags: s.flags, front: s.front, seed: s.seed, look: s.look, ef: s.ef, tri: s.tri,
    v: new Float32Array(s.vx.length * 2), base: new Float32Array(n), drop: new Float32Array(n), h: new Float32Array(n), minh: new Float32Array(n),
    box: new Float32Array(n * 4),
  };
  for (let t = 0; t < NT * NT; t++) {
    const ox = minX + (t % NT) * T, oz = minZ + ((t / NT) | 0) * T;
    for (let i = b.tstart[t]; i < b.tstart[t + 1]; i++) {
      const o = b.vstart[i];
      b.vstart[i + 1] = o + b.nv[i]; b.istart[i + 1] = b.istart[i] + b.ntri[i] * 3;
      b.base[i] = s.base[i] / 10; b.drop[i] = s.drop[i] / 10; b.h[i] = s.h[i] / 10; b.minh[i] = s.minh[i] / 10;
      let x = 0, z = 0, x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
      for (let k = 0; k < b.nv[i]; k++) {
        x += s.vx[o + k]; z += s.vz[o + k];
        const wx = ox + x / 10, wz = oz + z / 10;
        b.v[(o + k) * 2] = wx; b.v[(o + k) * 2 + 1] = wz;
        if (wx < x0) x0 = wx; if (wx > x1) x1 = wx; if (wz < z0) z0 = wz; if (wz > z1) z1 = wz;
      }
      b.box.set([x0, z0, x1, z1], i * 4);
    }
  }

  const q = rd.s, rn = q.n.length;
  const r: Roads = { count: rn, tstart: q.tstart, vstart: new Uint32Array(rn + 1), n: q.n, kind: q.kind, f: q.f, lanes: q.lanes,
    wear: q.wear, curb: q.curb, w: new Float32Array(rn), v: new Float32Array(q.x.length * 2), y: new Float32Array(q.x.length) };
  let yi = 0;
  for (let t = 0; t < NT * NT; t++) {
    const ox = minX + (t % NT) * T, oz = minZ + ((t / NT) | 0) * T;
    for (let i = r.tstart[t]; i < r.tstart[t + 1]; i++) {
      const o = r.vstart[i];
      r.vstart[i + 1] = o + r.n[i]; r.w[i] = q.w[i] / 5;
      let x = 0, z = 0;
      for (let k = 0; k < r.n[i]; k++) {
        x += q.x[o + k]; z += q.z[o + k];
        r.v[(o + k) * 2] = ox + x / 10; r.v[(o + k) * 2 + 1] = oz + z / 10;
        if (r.f[i] & RF.BRIDGE) r.y[o + k] = q.y[yi++] / 10;
      }
    }
  }

  const decks: Deck[] = JSON.parse(new TextDecoder().decode(bufs[4]));
  for (const d of decks) {
    d.minX = d.minZ = 1e9; d.maxX = d.maxZ = -1e9;
    for (let i = 0; i < d.v.length; i += 2) {
      d.minX = Math.min(d.minX, d.v[i]); d.maxX = Math.max(d.maxX, d.v[i]);
      d.minZ = Math.min(d.minZ, d.v[i + 1]); d.maxZ = Math.max(d.maxZ, d.v[i + 1]);
    }
  }
  const cb = unpack(bufs[5]).s, curbs = new Map<number, CurbTile>();
  let ax = 0, az = 0, cx = 0, cz = 0, vi = 0, ii = 0, li = 0, ci = 0;
  for (let q = 0; q < cb.tile.length; q++) {
    const t = cb.tile[q], ox = minX + (t % NT) * T, oz = minZ + ((t / NT) | 0) * T, nv = cb.nv[q], ni = cb.ni[q];
    const v = new Float32Array(nv * 2);
    for (let k = 0; k < nv; k++) { ax += cb.x[vi + k]; az += cb.z[vi + k]; v[k * 2] = ox + ax / 50; v[k * 2 + 1] = oz + az / 50; }
    const lines: Float32Array[] = [], walls = cb.ck.subarray(li, li + cb.nc[q]);
    for (let l = 0; l < cb.nc[q]; l++, li++) {
      const n = cb.cn[li], p = new Float32Array(n * 2);
      for (let k = 0; k < n; k++, ci++) { cx += cb.cx[ci]; cz += cb.cz[ci]; p[k * 2] = ox + cx / 50; p[k * 2 + 1] = oz + cz / 50; }
      lines.push(p);
    }
    curbs.set(t, { v, k: cb.k.subarray(vi, vi + nv), i: cb.i.subarray(ii, ii + ni), lines, walls });
    vi += nv; ii += ni;
  }
  return { m, terrain, b, r, decks, curbs, cover: cv.s.c, coverN: cv.meta.n, coverStep: cv.meta.step };
}

export function deckContains(d: Deck, x: number, z: number): boolean {
  if (x < d.minX || x > d.maxX || z < d.minZ || z > d.maxZ) return false;
  let inside = false, s = 0;
  for (const e of d.r) {
    for (let i = s, j = e - 1; i < e; j = i++) {
      const xi = d.v[i * 2], zi = d.v[i * 2 + 1], xj = d.v[j * 2], zj = d.v[j * 2 + 1];
      if ((zi > z) !== (zj > z) && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
    }
    s = e;
  }
  return inside;
}
