// City height map sampled from ctx.world.floorHeight, and the shade sweep ported from
// slop-newyork js/city-light.js (MIT, (c) 2026 Mr.doob; see LICENSE-slop-newyork).
import type { WorldSystem } from '@/contracts';

export interface Bounds { minX: number; maxX: number; minZ: number; maxZ: number }

const PROBE_Y = 4000;
const MIN_Y = -60;
const MAX_Y = 1500;
/** Surfaces this far above water are bridge decks: a height field would turn them into dams. */
const DECK_CLEARANCE = 14;

const f32 = new Float32Array(1);
const u32 = new Uint32Array(f32.buffer);
/** Fast float -> half conversion for the finite, moderate values stored here. */
export function toHalf(v: number): number {
  f32[0] = v;
  const x = u32[0];
  const sign = (x >>> 16) & 0x8000;
  const e = ((x >>> 23) & 0xff) - 112;
  if (e <= 0) return sign;
  if (e >= 31) return sign | 0x7bff;
  return (sign | (e << 10) | ((x >>> 13) & 0x3ff)) + ((x >>> 12) & 1);
}

/** Wraps the world's queries so that bad values and exceptions never reach the map. */
export class WorldSampler {
  readonly bounds: Bounds;
  readonly sea: number;
  private useY = true;
  failures = 0;
  samples = 0;

  private col: any = null;

  constructor(private world: WorldSystem) {
    const col = (world as any).col;
    if (typeof col?.bridge === 'function' && typeof col?.surface === 'function') this.col = col;
    const b = world.bounds;
    const ok = b && [b.minX, b.maxX, b.minZ, b.maxZ].every(Number.isFinite) && b.maxX - b.minX > 50 && b.maxZ - b.minZ > 50;
    const s = world.startPoint;
    const cx = Number.isFinite(s?.x) ? s.x : 0, cz = Number.isFinite(s?.z) ? s.z : 0;
    this.bounds = ok ? { minX: b.minX, maxX: b.maxX, minZ: b.minZ, maxZ: b.maxZ } : { minX: cx - 4000, maxX: cx + 4000, minZ: cz - 4000, maxZ: cz + 4000 };
    this.sea = Number.isFinite(world.seaLevel) ? world.seaLevel : 0;
    // Some worlds may only answer sensibly when y is omitted.
    try {
      const withY = world.floorHeight(cx, cz, PROBE_Y);
      if (!Number.isFinite(withY) || withY > MAX_Y) {
        const without = world.floorHeight(cx, cz);
        if (Number.isFinite(without) && without <= MAX_Y) this.useY = false;
      }
    } catch {
      this.useY = false;
    }
  }

  ground(x: number, z: number): number {
    const b = this.bounds;
    x = Math.min(b.maxX, Math.max(b.minX, x));
    z = Math.min(b.maxZ, Math.max(b.minZ, z));
    try {
      const g = this.world.groundHeight(x, z);
      return Number.isFinite(g) ? Math.min(MAX_Y, Math.max(this.sea, g)) : this.sea;
    } catch {
      return this.sea;
    }
  }

  private waterCache = new Map<number, boolean>();
  private water(x: number, z: number) {
    const i = Math.floor(x / 16), j = Math.floor(z / 16);
    const key = (i + 32768) * 65536 + (j + 32768);
    let w = this.waterCache.get(key);
    if (w === undefined) {
      w = !!this.world.isWater?.(i * 16 + 8, j * 16 + 8);
      if (this.waterCache.size > 200000) this.waterCache.clear();
      this.waterCache.set(key, w);
    }
    return w;
  }

  top(x: number, z: number): number {
    const b = this.bounds;
    if (x < b.minX || x > b.maxX || z < b.minZ || z > b.maxZ) return this.ground(x, z);
    this.samples++;
    try {
      let h = this.useY ? this.world.floorHeight(x, z, PROBE_Y) : this.world.floorHeight(x, z);
      if (!Number.isFinite(h) || h > MAX_Y || h < MIN_Y) {
        this.failures++;
        return this.ground(x, z);
      }
      if (h < this.sea) h = this.sea;
      if (h > this.sea + DECK_CLEARANCE && this.water(x, z)) return this.sea;
      if (this.col) {
        // Elevated roads of the SF world: keep the ground beneath them.
        const br = this.col.bridge(x, z, PROBE_Y);
        if (br > -Infinity && br >= h - 0.01) return Math.max(this.sea, this.col.surface(x, z));
      }
      return h;
    } catch {
      this.failures++;
      return this.ground(x, z);
    }
  }
}

export class HeightLevel {
  readonly top: Float32Array;
  readonly shade: Float32Array;
  readonly base: Float32Array;
  readonly open: Float32Array;
  minX = 0;
  minZ = 0;
  constructor(readonly size: number, public cell: number) {
    const n = size * size;
    this.top = new Float32Array(n);
    this.shade = new Float32Array(n).fill(MIN_Y);
    this.base = new Float32Array(n);
    this.open = new Float32Array(n).fill(1);
  }
  get extent() { return this.size * this.cell; }
  index(x: number, z: number) {
    const i = Math.floor((x - this.minX) / this.cell), j = Math.floor((z - this.minZ) / this.cell);
    return i < 0 || j < 0 || i >= this.size || j >= this.size ? -1 : j * this.size + i;
  }
  copyFrom(o: HeightLevel) {
    this.minX = o.minX; this.minZ = o.minZ; this.cell = o.cell;
    this.top.set(o.top); this.shade.set(o.shade); this.base.set(o.base); this.open.set(o.open);
  }
}

/**
 * Fills a level progressively. Pass 0 samples every `stride`-th cell and fills blocks;
 * later passes fill the rest. Cells already known from `reuse` are copied.
 */
export function* sampleLevel(level: HeightLevel, s: WorldSampler, stride: number, reuse?: HeightLevel, onCoarse?: () => void): Generator<void> {
  const n = level.size, c = level.cell, top = level.top;
  const known = new Uint8Array(n * n);
  if (reuse && reuse.cell === c) {
    const di = Math.round((level.minX - reuse.minX) / c), dj = Math.round((level.minZ - reuse.minZ) / c);
    for (let j = 0; j < n; j++) {
      const oj = j + dj;
      if (oj < 0 || oj >= n) continue;
      for (let i = Math.max(0, -di); i < Math.min(n, n - di); i++) {
        top[j * n + i] = reuse.top[oj * n + i + di];
        known[j * n + i] = 1;
      }
    }
  }
  const at = (i: number, j: number) => s.top(level.minX + (i + 0.5) * c, level.minZ + (j + 0.5) * c);
  if (stride > 1) {
    for (let j = 0; j < n; j += stride) {
      for (let i = 0; i < n; i += stride) {
        const k = j * n + i;
        const h = known[k] ? top[k] : at(i, j);
        known[k] = 1;
        top[k] = h;
        for (let b = j; b < Math.min(n, j + stride); b++) for (let a = i; a < Math.min(n, i + stride); a++) if (!known[b * n + a]) top[b * n + a] = h;
        if ((i & 63) === 0) yield;
      }
    }
    onCoarse?.();
  }
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const k = j * n + i;
      if (!known[k]) top[k] = at(i, j);
      if ((i & 31) === 31) yield;
    }
  }
}

/** Removes isolated one-cell spikes (masts, poles, lamp posts) that would cast oversized shadows. */
export function* despeckle(level: HeightLevel): Generator<void> {
  const n = level.size, t = level.top;
  for (let j = 1; j < n - 1; j++) {
    for (let i = 1; i < n - 1; i++) {
      const k = j * n + i, h = t[k] - 6;
      if (t[k - 1] < h && t[k + 1] < h && t[k - n] < h && t[k + n] < h) t[k] = Math.max(t[k - 1], t[k + 1], t[k - n], t[k + n]);
    }
    if ((j & 31) === 0) yield;
  }
}

/**
 * Derives a smooth terrain base (the datum for the light volume and street haze) and a
 * coarse sky openness at street level, used beyond the reach of the volume.
 */
export function* deriveLevel(level: HeightLevel, s: WorldSampler): Generator<void> {
  const n = level.size, c = level.cell;
  const step = Math.max(1, Math.round(48 / c));
  const m = Math.ceil(n / step) + 1;
  let g = new Float32Array(m * m);
  for (let j = 0; j < m; j++) {
    for (let i = 0; i < m; i++) g[j * m + i] = s.ground(level.minX + i * step * c, level.minZ + j * step * c);
    yield;
  }
  for (let pass = 0; pass < 2; pass++) {
    const o = new Float32Array(m * m);
    for (let j = 0; j < m; j++) for (let i = 0; i < m; i++) {
      let sum = 0, w = 0;
      for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
        const x = Math.min(m - 1, Math.max(0, i + a)), y = Math.min(m - 1, Math.max(0, j + b));
        sum += g[y * m + x]; w++;
      }
      o[j * m + i] = sum / w;
    }
    g = o;
  }
  for (let j = 0; j < n; j++) {
    const fj = (j + 0.5) / step, j0 = Math.min(m - 2, Math.floor(fj)), v = fj - j0;
    for (let i = 0; i < n; i++) {
      const fi = (i + 0.5) / step, i0 = Math.min(m - 2, Math.floor(fi)), u = fi - i0;
      const k = j0 * m + i0;
      const a = g[k] + (g[k + 1] - g[k]) * u, b = g[k + m] + (g[k + m + 1] - g[k + m]) * u;
      level.base[j * n + i] = a + (b - a) * v;
    }
    if ((j & 31) === 0) yield;
  }

  // Horizon openness on a grid of about 8-16 m.
  const os = Math.max(1, Math.round(8 / c));
  const q = Math.ceil(n / os);
  const coarse = new Float32Array(q * q);
  const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1], [0.7, 0.7], [-0.7, 0.7], [0.7, -0.7], [-0.7, -0.7]];
  const dists = [10, 22, 45, 90].map((d) => Math.max(1, d / c));
  for (let j = 0; j < q; j++) {
    for (let i = 0; i < q; i++) {
      // The lowest cell of the block stands for the street.
      let bi = i * os, bj = j * os, h = Infinity;
      for (let b = 0; b < os && j * os + b < n; b++) for (let a = 0; a < os && i * os + a < n; a++) {
        const v = level.top[(j * os + b) * n + i * os + a];
        if (v < h) { h = v; bi = i * os + a; bj = j * os + b; }
      }
      let sum = 0;
      for (const [dx, dz] of dirs) {
        let slope = 0;
        for (const d of dists) {
          const x = Math.round(bi + dx * d), y = Math.round(bj + dz * d);
          if (x < 0 || y < 0 || x >= n || y >= n) break;
          const sl = (level.top[y * n + x] - h) / (d * c);
          if (sl > slope) slope = sl;
        }
        sum += 1 / (1 + slope * slope); // cos^2 of the horizon elevation
      }
      coarse[j * q + i] = sum / dirs.length;
    }
    if ((j & 3) === 0) yield;
  }
  for (let j = 0; j < n; j++) {
    const fj = Math.max(0, (j + 0.5) / os - 0.5), j0 = Math.min(q - 1, Math.floor(fj)), j1 = Math.min(q - 1, j0 + 1), v = fj - j0;
    for (let i = 0; i < n; i++) {
      const fi = Math.max(0, (i + 0.5) / os - 0.5), i0 = Math.min(q - 1, Math.floor(fi)), i1 = Math.min(q - 1, i0 + 1), u = fi - i0;
      const a = coarse[j0 * q + i0] + (coarse[j0 * q + i1] - coarse[j0 * q + i0]) * u;
      const b = coarse[j1 * q + i0] + (coarse[j1 * q + i1] - coarse[j1 * q + i0]) * u;
      level.open[j * n + i] = a + (b - a) * v;
    }
    if ((j & 31) === 0) yield;
  }
}

/**
 * Up to what height every cell is in the shade of what stands towards `sun`, swept from cell
 * to cell away from it. `outer` seeds the upwind edges so that hills outside the window still cast.
 */
export function* sweepShade(level: HeightLevel, sun: { x: number; y: number; z: number }, outer?: HeightLevel): Generator<void> {
  const n = level.size, data = level.top, out = level.shade, cell = level.cell;
  const alongX = Math.abs(sun.x) > Math.abs(sun.z);
  const major = alongX ? sun.x : sun.z, minor = alongX ? sun.z : sun.x;
  const am = Math.max(Math.abs(major), 1e-4);
  const rowStep = alongX ? 1 : n, colStep = alongX ? n : 1;
  const towards = major > 0 ? 1 : -1;
  const shift = minor / am;
  const drop = (Math.max(sun.y, 0.02) * cell) / am;
  const seed = (row: number, col: number) => {
    if (!outer) return MIN_Y;
    const i = alongX ? row : col, j = alongX ? col : row;
    const k = outer.index(level.minX + (i + 0.5) * cell, level.minZ + (j + 0.5) * cell);
    return k < 0 ? MIN_Y : outer.shade[k] - outer.cell * 0.5;
  };
  let above = new Float32Array(n), current = new Float32Array(n);
  const first = towards > 0 ? n - 1 : 0;
  for (let c = 0; c < n; c++) above[c] = seed(first + towards, c);
  for (let r = 0; r < n; r++) {
    const row = towards > 0 ? n - 1 - r : r;
    const edge = shift > 0 ? seed(row, n) : seed(row, -1);
    for (let c = 0; c < n; c++) {
      const at = c + shift;
      const i = Math.floor(at), f = at - i;
      const a = i >= 0 && i < n ? above[i] : edge, b = i + 1 >= 0 && i + 1 < n ? above[i + 1] : edge;
      const shade = a + (b - a) * f - drop;
      const k = row * rowStep + c * colStep;
      const h = data[k];
      // Clamped just under the surface so bilinear filtering stays local.
      out[k] = Math.max(shade, h - 12);
      current[c] = Math.max(shade, h);
    }
    const t = above; above = current; current = t;
    if ((r & 7) === 7) yield;
  }
}

/** Packs a level into one half of the shared RGBA16F atlas. */
export function* packLevel(level: HeightLevel, atlas: Uint16Array, slot: number, shadeOnly = false): Generator<void> {
  const n = level.size;
  for (let j = 0; j < n; j++) {
    let o = (j * n * 2 + slot * n) * 4;
    for (let i = 0; i < n; i++, o += 4) {
      const k = j * n + i;
      atlas[o + 1] = toHalf(level.shade[k]);
      if (!shadeOnly) {
        atlas[o] = toHalf(level.top[k]);
        atlas[o + 2] = toHalf(level.base[k]);
        atlas[o + 3] = toHalf(level.open[k]);
      }
    }
    if ((j & 31) === 31) yield;
  }
}
