import { WorldData, RF, RK, CurbTile } from './data';
import { Geo } from './mesh';
import { emitRoads, solidRoad } from './roads';
import type { Collider } from './collide';

const CELL = 64, SUB = 8, NS = CELL / SUB;
const MAX_CELLS = 700, MAX_ROADS = 3000;
const key = (i: number, j: number) => i * 4096 + j;

/** True where a generated sidewalk must break off: buildings, water and crossing roads. */
export function walkBlocked(d: WorldData, col: Collider) {
  const R = d.r;
  return (x: number, z: number) => {
    if (col.buildingAt(x, z) >= 0 || col.surface(x, z) < 0.3) return true;
    for (const k of col.roadsNear(x, z, 12)) {
      if (R.kind[k] > RK.STREET && R.kind[k] !== RK.SERVICE || R.f[k] & RF.BRIDGE) continue;
      if (segDist(R.v, R.vstart[k], R.vstart[k + 1], x, z) < R.w[k] / 2 + 0.3) return true;
    }
    return false;
  };
}

interface Cell { x0: number; z0: number; tri: Float32Array; start: Uint32Array; items: Uint32Array; used: number }
interface CurbParts { c: CurbTile; cells: Map<number, { tris: number[]; segs: number[] }> }

/**
 * Height of the drawn roads, sidewalks and plazas. The world draws them above the terrain, so the
 * walkable floor has to follow the same triangles. Cells are built on first use from the generator
 * that makes the near meshes.
 */
export class Pavement {
  private roads = new Map<number, number[]>();
  private roadTile: Uint16Array;
  private roadTris = new Map<number, Float32Array>();
  private curbs = new Map<number, CurbParts>();
  private curbReach: { tile: number; x0: number; z0: number; x1: number; z1: number }[] = [];
  private cells = new Map<number, Cell | null>();
  private last: Cell | null = null;
  private lastKey = NaN;
  private clock = 0;
  private g = new Geo(4096);
  private out: number[] = [];
  private H: (x: number, z: number) => number;
  private blocked: (x: number, z: number) => boolean;

  constructor(private d: WorldData, col: Collider) {
    this.H = (x, z) => col.surface(x, z);
    this.blocked = walkBlocked(d, col);
    const r = d.r, V = r.v;
    this.roadTile = new Uint16Array(r.count);
    for (let t = 0; t < r.tstart.length - 1; t++) this.roadTile.fill(t, r.tstart[t], r.tstart[t + 1]);
    for (let i = 0; i < r.count; i++) {
      if (r.f[i] & RF.BRIDGE || !solidRoad(r.kind[i], r.f[i])) continue;
      const pad = r.w[i] / 2 + (r.f[i] & RF.WALK ? 4.5 : 1);
      for (let k = r.vstart[i]; k < r.vstart[i + 1] - 1; k++) {
        const ax = V[k * 2], az = V[k * 2 + 1], bx = V[k * 2 + 2], bz = V[k * 2 + 3];
        const i0 = Math.floor((Math.min(ax, bx) - pad) / CELL), i1 = Math.floor((Math.max(ax, bx) + pad) / CELL);
        const j0 = Math.floor((Math.min(az, bz) - pad) / CELL), j1 = Math.floor((Math.max(az, bz) + pad) / CELL);
        for (let a = i0; a <= i1; a++) for (let b = j0; b <= j1; b++) {
          const c = key(a, b), l = this.roads.get(c);
          if (!l) this.roads.set(c, [i]); else if (l[l.length - 1] !== i) l.push(i);
        }
      }
    }
    for (const [tile, c] of d.curbs) {
      const b = { tile, x0: Infinity, z0: Infinity, x1: -Infinity, z1: -Infinity };
      const grow = (P: Float32Array) => {
        for (let k = 0; k < P.length; k += 2) {
          if (P[k] < b.x0) b.x0 = P[k]; if (P[k] > b.x1) b.x1 = P[k];
          if (P[k + 1] < b.z0) b.z0 = P[k + 1]; if (P[k + 1] > b.z1) b.z1 = P[k + 1];
        }
      };
      grow(c.v); for (const L of c.lines) grow(L);
      if (b.x0 <= b.x1) this.curbReach.push({ tile, x0: b.x0 - 1, z0: b.z0 - 1, x1: b.x1 + 1, z1: b.z1 + 1 });
    }
  }

  /** Top of the pavement at (x,z), or -Infinity. Without `build`, only cells already built answer. */
  at(x: number, z: number, build = true): number {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), k = key(i, j);
    let c = this.last;
    if (k !== this.lastKey) {
      const hit = this.cells.get(k);
      if (hit === undefined) {
        if (!build || !Number.isFinite(k)) return -Infinity;
        c = this.make(i, j);
        if (this.cells.size >= MAX_CELLS) this.evict();
        this.cells.set(k, c);
      } else c = hit;
      this.last = c; this.lastKey = k;
      if (c) c.used = ++this.clock;
    }
    if (!c) return -Infinity;
    const s = Math.min(NS - 1, ((z - c.z0) / SUB) | 0) * NS + Math.min(NS - 1, ((x - c.x0) / SUB) | 0);
    const T = c.tri, I = c.items;
    let best = -Infinity;
    for (let q = c.start[s], e = c.start[s + 1]; q < e; q++) {
      const o = I[q], ax = T[o], az = T[o + 2];
      const ux = T[o + 3] - ax, uz = T[o + 5] - az, vx = T[o + 6] - ax, vz = T[o + 8] - az, px = x - ax, pz = z - az;
      const den = ux * vz - uz * vx;
      const u = (px * vz - pz * vx) / den, v = (ux * pz - uz * px) / den;
      if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue;
      const y = T[o + 1] + (T[o + 4] - T[o + 1]) * u + (T[o + 7] - T[o + 1]) * v;
      if (y > best) best = y;
    }
    return best;
  }

  private evict() {
    const live = [...this.cells].filter((e): e is [number, Cell] => !!e[1]).sort((a, b) => a[1].used - b[1].used);
    for (const [k, c] of this.cells) if (!c) this.cells.delete(k);
    for (let n = 0; n < live.length / 4; n++) this.cells.delete(live[n][0]);
  }

  /** Append the upward-facing triangles in the scratch builder. */
  private collect(out: number[], x0 = -Infinity, z0 = -Infinity, x1 = Infinity, z1 = Infinity) {
    const { pos: P, idx, b, ni } = this.g;
    for (let t = 0; t < ni; t += 3) {
      const a = idx[t] * 3, c = idx[t + 1] * 3, e = idx[t + 2] * 3;
      if (!solidRoad(b[idx[t] * 4], b[idx[t] * 4 + 1])) continue;
      if (Math.abs((P[c] - P[a]) * (P[e + 2] - P[a + 2]) - (P[c + 2] - P[a + 2]) * (P[e] - P[a])) < 1e-6) continue;
      if (Math.max(P[a], P[c], P[e]) < x0 || Math.min(P[a], P[c], P[e]) > x1 || Math.max(P[a + 2], P[c + 2], P[e + 2]) < z0 || Math.min(P[a + 2], P[c + 2], P[e + 2]) > z1) continue;
      out.push(P[a], P[a + 1], P[a + 2], P[c], P[c + 1], P[c + 2], P[e], P[e + 1], P[e + 2]);
    }
  }

  private road(i: number) {
    let t = this.roadTris.get(i);
    if (t) return t;
    const g = this.g, out: number[] = [];
    g.n = g.ni = 0;
    emitRoads(g, this.d, this.roadTile[i], this.H, true, this.blocked, { roads: [i] });
    this.collect(out);
    t = new Float32Array(out);
    if (this.roadTris.size >= MAX_ROADS) this.roadTris.clear();
    this.roadTris.set(i, t);
    return t;
  }

  private parts(tile: number) {
    let p = this.curbs.get(tile);
    if (p) return p;
    const c = this.d.curbs.get(tile)!, V = c.v, cells: CurbParts['cells'] = new Map();
    p = { c, cells };
    const each = (x0: number, z0: number, x1: number, z1: number, t: number, seg = -1) => {
      for (let a = Math.floor(x0 / CELL); a <= Math.floor(x1 / CELL); a++) for (let b = Math.floor(z0 / CELL); b <= Math.floor(z1 / CELL); b++) {
        const k = key(a, b); let e = cells.get(k);
        if (!e) cells.set(k, (e = { tris: [], segs: [] }));
        if (seg < 0) e.tris.push(t); else e.segs.push(t, seg);
      }
    };
    for (let t = 0; t < c.i.length; t += 3) {
      const a = c.i[t] * 2, b = c.i[t + 1] * 2, e = c.i[t + 2] * 2;
      each(Math.min(V[a], V[b], V[e]), Math.min(V[a + 1], V[b + 1], V[e + 1]), Math.max(V[a], V[b], V[e]), Math.max(V[a + 1], V[b + 1], V[e + 1]), t);
    }
    c.lines.forEach((L, n) => {
      for (let k = 0; k + 3 < L.length; k += 2) each(Math.min(L[k], L[k + 2]) - 0.6, Math.min(L[k + 1], L[k + 3]) - 0.6, Math.max(L[k], L[k + 2]) + 0.6, Math.max(L[k + 1], L[k + 3]) + 0.6, n, k);
    });
    this.curbs.set(tile, p);
    return p;
  }

  private make(i: number, j: number): Cell | null {
    const x0 = i * CELL, z0 = j * CELL, x1 = x0 + CELL, z1 = z0 + CELL, k = key(i, j), out = this.out;
    out.length = 0;
    for (const r of this.curbReach) {
      if (r.x0 > x1 || r.x1 < x0 || r.z0 > z1 || r.z1 < z0) continue;
      const { c, cells } = this.parts(r.tile), e = cells.get(k);
      if (!e) continue;
      const g = this.g; g.n = g.ni = 0;
      emitRoads(g, this.d, r.tile, this.H, true, this.blocked, { roads: [], curbs: subset(c, e.tris, e.segs) });
      this.collect(out, x0, z0, x1, z1);
    }
    for (const id of this.roads.get(k) ?? []) {
      const T = this.road(id);
      for (let o = 0; o < T.length; o += 9) {
        if (Math.max(T[o], T[o + 3], T[o + 6]) < x0 || Math.min(T[o], T[o + 3], T[o + 6]) > x1 || Math.max(T[o + 2], T[o + 5], T[o + 8]) < z0 || Math.min(T[o + 2], T[o + 5], T[o + 8]) > z1) continue;
        for (let n = 0; n < 9; n++) out.push(T[o + n]);
      }
    }
    if (!out.length) return null;
    const tri = new Float32Array(out), start = new Uint32Array(NS * NS + 1);
    const sub = (v: number) => Math.max(0, Math.min(NS - 1, Math.floor(v / SUB)));
    const each = (f: (s: number, o: number) => void) => {
      for (let o = 0; o < tri.length; o += 9) {
        const a0 = sub(Math.min(tri[o], tri[o + 3], tri[o + 6]) - x0), a1 = sub(Math.max(tri[o], tri[o + 3], tri[o + 6]) - x0);
        const b0 = sub(Math.min(tri[o + 2], tri[o + 5], tri[o + 8]) - z0), b1 = sub(Math.max(tri[o + 2], tri[o + 5], tri[o + 8]) - z0);
        for (let b = b0; b <= b1; b++) for (let a = a0; a <= a1; a++) f(b * NS + a, o);
      }
    };
    each((s) => start[s + 1]++);
    for (let s = 0; s < NS * NS; s++) start[s + 1] += start[s];
    const items = new Uint32Array(start[NS * NS]), fill = start.slice(0, NS * NS);
    each((s, o) => { items[fill[s]++] = o; });
    return { x0, z0, tri, start, items, used: 0 };
  }
}

export function segDist(v: Float32Array, a: number, b: number, x: number, z: number) {
  let best = 1e9;
  for (let q = a; q < b - 1; q++) {
    const ax = v[q * 2], az = v[q * 2 + 1], dx = v[q * 2 + 2] - ax, dz = v[q * 2 + 3] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}

/** The given triangles and curb segments as a tile of their own. */
function subset(c: CurbTile, tris: number[], segs: number[]): CurbTile {
  const n = tris.length * 3, v = new Float32Array(n * 2), k = new Uint8Array(n), i = new Uint32Array(n), map = new Map<number, number>();
  for (let q = 0; q < n; q++) {
    const o = c.i[tris[(q / 3) | 0] + (q % 3)];
    let m = map.get(o);
    if (m === undefined) { m = map.size; map.set(o, m); v[m * 2] = c.v[o * 2]; v[m * 2 + 1] = c.v[o * 2 + 1]; k[m] = c.k[o]; }
    i[q] = m;
  }
  const lines: Float32Array[] = [], walls = new Uint8Array(segs.length / 2);
  for (let q = 0; q < segs.length; q += 2) { lines.push(c.lines[segs[q]].subarray(segs[q + 1], segs[q + 1] + 4)); walls[q / 2] = c.walls[segs[q]]; }
  return { v: v.subarray(0, map.size * 2), k: k.subarray(0, map.size), i, lines, walls };
}
