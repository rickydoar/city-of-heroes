import * as THREE from 'three';
import type { RayHit, SurfaceKind } from '@/contracts';
import { WorldData, RF, RK, CV, deckContains, Deck } from './data';
import { inPoly, isTower } from './buildings';
import { STYLES } from './styles';
import { coverAt } from './terrain';
import { massingOf, Tier } from './tiers';
import { Pavement } from './pavement';

const CELL = 32;
/** Probes from further up than this only map the skyline, so they don't build pavement. */
const SKY = 400;

export class Collider {
  gn: number; minX: number; minZ: number;
  start: Uint32Array; items: Uint32Array; cellMax: Float32Array;
  gone = new Set<number>();
  segs: number[] = []; // ax ay az bx by bz hw road
  segGrid = new Map<number, number[]>();
  deckGrid = new Map<number, Deck[]>();
  private quayGrid = new Map<number, Deck[]>();
  roadGrid = new Map<number, number[]>();
  stamp: Uint32Array; sid = 1;
  pave: Pavement;

  constructor(public d: WorldData) {
    const b = d.b; [this.minX, this.minZ] = d.m.bounds;
    this.gn = Math.ceil((d.m.bounds[2] - this.minX) / CELL);
    const N = this.gn * this.gn, cnt = new Uint32Array(N + 1);
    this.cellMax = new Float32Array(N).fill(-1e9); this.stamp = new Uint32Array(b.count);
    const each = (i: number, f: (c: number) => void) => {
      const x0 = this.ci(b.box[i * 4] - this.minX), z0 = this.ci(b.box[i * 4 + 1] - this.minZ), x1 = this.ci(b.box[i * 4 + 2] - this.minX), z1 = this.ci(b.box[i * 4 + 3] - this.minZ);
      for (let z = z0; z <= z1; z++) for (let x = x0; x <= x1; x++) f(z * this.gn + x);
    };
    for (let i = 0; i < b.count; i++) each(i, (c) => cnt[c + 1]++);
    for (let c = 0; c < N; c++) cnt[c + 1] += cnt[c];
    this.start = cnt; this.items = new Uint32Array(cnt[N]);
    const fill = cnt.slice(0, N);
    for (let i = 0; i < b.count; i++) { const top = b.base[i] + b.h[i]; each(i, (c) => { this.items[fill[c]++] = i; if (top > this.cellMax[c]) this.cellMax[c] = top; }); }

    const r = d.r;
    for (let i = 0; i < r.count; i++) {
      const o = r.vstart[i], n = r.n[i], br = r.f[i] & RF.BRIDGE, hw = r.w[i] / 2;
      const seen = new Set<number>();
      for (let k = 0; k < n - 1; k++) {
        const ax = r.v[(o + k) * 2], az = r.v[(o + k) * 2 + 1], bx = r.v[(o + k + 1) * 2], bz = r.v[(o + k + 1) * 2 + 1];
        let si = -1;
        if (br) { si = this.segs.length / 8; this.segs.push(ax, r.y[o + k], az, bx, r.y[o + k + 1], bz, hw, i); }
        const pad = br ? hw : 0, G = br ? 64 : 128;
        for (let x = Math.floor((Math.min(ax, bx) - pad) / G); x <= Math.floor((Math.max(ax, bx) + pad) / G); x++)
          for (let z = Math.floor((Math.min(az, bz) - pad) / G); z <= Math.floor((Math.max(az, bz) + pad) / G); z++) {
            const key = x * 4096 + z;
            if (br) push(this.segGrid, key, si);
            if (!seen.has(key) && !br) { seen.add(key); push(this.roadGrid, key, i); }
            if (br) { const k2 = Math.floor(ax / 128) * 4096 + Math.floor(az / 128); if (!seen.has(k2)) { seen.add(k2); push(this.roadGrid, k2, i); } }
          }
      }
    }
    for (const k of d.decks) for (let x = Math.floor(k.minX / 128); x <= Math.floor(k.maxX / 128); x++) for (let z = Math.floor(k.minZ / 128); z <= Math.floor(k.maxZ / 128); z++) push(k.k === 3 ? this.quayGrid : this.deckGrid, x * 4096 + z, k);
    this.pave = new Pavement(d, this);
  }
  private ci(v: number) { const c = Math.floor(v / CELL); return c < 0 ? 0 : c >= this.gn ? this.gn - 1 : c; }

  /** Buildings whose box is within r of (x,z). */
  near(x: number, z: number, r: number, out: number[] = []) {
    out.length = 0; const s = ++this.sid, b = this.d.b;
    const x0 = this.ci(x - r - this.minX), x1 = this.ci(x + r - this.minX), z0 = this.ci(z - r - this.minZ), z1 = this.ci(z + r - this.minZ);
    for (let j = z0; j <= z1; j++) for (let i = x0; i <= x1; i++) {
      const c = j * this.gn + i;
      for (let q = this.start[c]; q < this.start[c + 1]; q++) {
        const k = this.items[q]; if (this.stamp[k] === s) continue; this.stamp[k] = s;
        if (b.box[k * 4] > x + r || b.box[k * 4 + 2] < x - r || b.box[k * 4 + 1] > z + r || b.box[k * 4 + 3] < z - r) continue;
        out.push(k);
      }
    }
    return out;
  }
  inside(i: number, x: number, z: number) { const b = this.d.b; return inPoly(b.v, b.vstart[i], b.nv[i], x, z); }
  private tmp: number[] = [];
  buildingAt(x: number, z: number) {
    for (const i of this.near(x, z, 0, this.tmp)) if (!this.gone.has(i) && this.inside(i, x, z)) return i;
    return -1;
  }

  ground(x: number, z: number) {
    const h = this.d.terrain.height(x, z);
    if (h < 4) { // the quay edge overhangs sunken terrain
      const l = this.quayGrid.get(Math.floor(x / 128) * 4096 + Math.floor(z / 128));
      if (l) for (const k of l) if (k.y > h && deckContains(k, x, z)) return k.y;
    }
    return h;
  }
  /** Stacked masses of a stepped tower, or null for a plain prism. */
  tiers(i: number): Tier[] | null {
    if (this.d.b.h[i] < 48) return null;
    const m = massingOf(this.d.b, i);
    return m && m.tiers.length > 1 && isTower(this.d.b, i) ? m.tiers : null;
  }
  deck(x: number, z: number, lake = false): Deck | null {
    const l = this.deckGrid.get(Math.floor(x / 128) * 4096 + Math.floor(z / 128));
    if (l) for (const k of l) if ((k.k === 2) === lake && deckContains(k, x, z)) return k;
    return null;
  }
  /** Ground or pier surface. */
  surface(x: number, z: number) { const g = this.ground(x, z), k = this.deck(x, z); return k && k.y > g ? k.y : g; }
  /** Terrain raised to the pavement drawn over it. */
  paved(x: number, z: number) { const g = this.ground(x, z), k = this.deck(x, z); return k && k.y > g ? g : Math.max(g, this.pave.at(x, z)); }

  bridge(x: number, z: number, y: number) {
    const l = this.segGrid.get(Math.floor(x / 64) * 4096 + Math.floor(z / 64));
    let best = -Infinity;
    if (!l) return best;
    const S = this.segs;
    for (const s of l) {
      const o = s * 8, ax = S[o], az = S[o + 2], dx = S[o + 3] - ax, dz = S[o + 5] - az;
      let t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1);
      if (t < -0.02 || t > 1.02) continue;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const px = ax + dx * t - x, pz = az + dz * t - z;
      if (px * px + pz * pz > S[o + 6] * S[o + 6]) continue;
      const h = S[o + 1] + (S[o + 4] - S[o + 1]) * t;
      if (h <= y && h > best) best = h;
    }
    return best;
  }

  floor(x: number, z: number, y = Infinity, paved = true) {
    let h = this.ground(x, z);
    const k = this.deck(x, z), under = !!k && k.y > h && k.y > y;
    if (k && k.y > h && !under) h = k.y;
    if (paved && !under) { const p = this.pave.at(x, z, y - h < SKY); if (p > h) h = p; }
    const br = this.bridge(x, z, y); if (br > h) h = br;
    const b = this.d.b;
    for (const i of this.near(x, z, 0, this.tmp)) {
      if (this.gone.has(i) || !this.inside(i, x, z)) continue;
      let t = b.base[i] + b.h[i];
      const ts = this.tiers(i);
      if (ts) { t = -Infinity; for (const k of ts) { const ty = b.base[i] + k.y1; if (ty <= y && inPoly(k.v, 0, b.nv[i], x, z)) t = ty; } }
      if (t <= y && t > h) h = t;
    }
    return h;
  }

  isWater(x: number, z: number) {
    if (this.deck(x, z)) return false;
    return this.ground(x, z) < 0 || !!this.deck(x, z, true);
  }

  private inDetail(x: number, z: number) { const D = this.d.terrain.detail; return !!D && x > D.x0 && x < D.x1 && z > D.z0 && z < D.z1; }
  surfaceKind(x: number, z: number): SurfaceKind {
    if (this.deck(x, z)) return this.deck(x, z)!.k === 1 ? 'wood' : 'concrete';
    if (this.isWater(x, z)) return 'water';
    const i = this.buildingAt(x, z); if (i >= 0) return 'concrete';
    switch (coverAt(this.d, x, z)) {
      case CV.ROAD: case CV.ASPHALT: return 'asphalt';
      case CV.GRASS: case CV.PITCH: case CV.DRY: case CV.FLOWER: case CV.WET: case CV.FOREST: return 'grass';
      case CV.SAND: case CV.DIRT: case CV.YARD: return 'dirt';
      case CV.WATER: return this.inDetail(x, z) ? 'dirt' : 'water';
      default: return 'concrete';
    }
  }

  collide(p: THREE.Vector3, rad: number, height: number, outN?: THREE.Vector3): boolean {
    const b = this.d.b; let hit = false, nx = 0, ny = 0, nz = 0;
    const step = Math.min(0.6, height * 0.35);
    const list = this.near(p.x, p.z, rad, this.tmp);
    for (let li = 0; li < list.length; li++) {
      const i = list[li];
      if (this.gone.has(i)) continue;
      const bot = b.minh[i] > 0 ? b.base[i] + b.minh[i] : -1e9;
      if (p.y >= b.base[i] + b.h[i] - 0.01 || p.y + height <= bot) continue;
      const ts = this.tiers(i), nt = ts ? ts.length : 1;
      for (let ti = 0; ti < nt; ti++) {
      const top = b.base[i] + (ts ? ts[ti].y1 : b.h[i]);
      if (p.y >= top - 0.01 || (ts && ti > 0 && p.y + height <= b.base[i] + ts[ti].y0)) continue;
      const o = ts ? 0 : b.vstart[i], n = b.nv[i], V = ts ? ts[ti].v : b.v;
      let best = 1e9, bx = 0, bz = 0, ex = 0, ez = 0;
      for (let e = 0, f = n - 1; e < n; f = e++) {
        const ax = V[(o + f) * 2], az = V[(o + f) * 2 + 1], dx = V[(o + e) * 2] - ax, dz = V[(o + e) * 2 + 1] - az;
        const l2 = dx * dx + dz * dz || 1e-9;
        let t = ((p.x - ax) * dx + (p.z - az) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
        const qx = ax + dx * t, qz = az + dz * t, dd = (p.x - qx) ** 2 + (p.z - qz) ** 2;
        if (dd < best) { best = dd; bx = qx; bz = qz; const l = Math.sqrt(l2); ex = dz / l; ez = -dx / l; }
      }
      const ins = inPoly(V, o, n, p.x, p.z);
      if (!ins && best >= rad * rad) continue;
      if (ins && p.y > top - step) { p.y = top; ny += 1; hit = true; continue; }
      if (ins && bot > -1e8 && p.y + height < bot + step) { p.y = bot - height; ny -= 1; hit = true; continue; }
      const dd = Math.sqrt(best);
      let mx: number, mz: number;
      if (dd < 1e-5) { mx = ex; mz = ez; } else if (ins) { mx = (bx - p.x) / dd; mz = (bz - p.z) / dd; } else { mx = (p.x - bx) / dd; mz = (p.z - bz) / dd; }
      p.x = bx + mx * rad; p.z = bz + mz * rad; nx += mx; nz += mz; hit = true;
      }
    }
    // bridge decks from below / side
    const br = this.bridge(p.x, p.z, p.y + height);
    if (br > p.y + step && br - 1.5 < p.y + height) { p.y = br - 1.5 - height; ny -= 1; hit = true; }
    // Bare terrain only: callers probe here for walls, some while standing at groundHeight.
    const fl = this.floor(p.x, p.z, p.y + step, false);
    if (p.y < fl) { p.y = fl; ny += 1; hit = true; }
    if (hit && outN) outN.set(nx, ny, nz).normalize();
    return hit;
  }

  raycast(o: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RayHit | null {
    const l = dir.length(); if (l < 1e-9) return null;
    const dx = dir.x / l, dy = dir.y / l, dz = dir.z / l;
    let best = maxDist, kind = 0, bnx = 0, bny = 1, bnz = 0, obj = -1;
    const b = this.d.b, T = this.d.terrain;
    // DDA over the building grid
    const s = ++this.sid;
    let cx = Math.floor((o.x - this.minX) / CELL), cz = Math.floor((o.z - this.minZ) / CELL);
    const sx = dx > 0 ? 1 : -1, sz = dz > 0 ? 1 : -1;
    const tdx = Math.abs(dx) > 1e-9 ? CELL / Math.abs(dx) : Infinity, tdz = Math.abs(dz) > 1e-9 ? CELL / Math.abs(dz) : Infinity;
    let tmx = Math.abs(dx) > 1e-9 ? ((cx + (sx > 0 ? 1 : 0)) * CELL + this.minX - o.x) / dx : Infinity;
    let tmz = Math.abs(dz) > 1e-9 ? ((cz + (sz > 0 ? 1 : 0)) * CELL + this.minZ - o.z) / dz : Infinity;
    let t = 0;
    for (let it = 0; it < 4096 && t < best; it++) {
      const tn = Math.min(tmx, tmz, best);
      if (cx >= 0 && cz >= 0 && cx < this.gn && cz < this.gn) {
        const c = cz * this.gn + cx;
        const ylo = Math.min(o.y + dy * t, o.y + dy * tn);
        if (ylo <= this.cellMax[c]) for (let q = this.start[c]; q < this.start[c + 1]; q++) {
          const i = this.items[q]; if (this.stamp[i] === s) continue; this.stamp[i] = s;
          if (this.gone.has(i)) continue;
          const top0 = b.base[i] + b.h[i], bot0 = b.minh[i] > 0 ? b.base[i] + b.minh[i] : b.base[i] - b.drop[i] - 2;
          // slab test
          let t0 = 0, t1 = best;
          const sl = (oo: number, dd: number, lo: number, hi: number) => {
            if (Math.abs(dd) < 1e-9) { if (oo < lo || oo > hi) t1 = -1; return; }
            let a = (lo - oo) / dd, c2 = (hi - oo) / dd; if (a > c2) { const m = a; a = c2; c2 = m; }
            if (a > t0) t0 = a; if (c2 < t1) t1 = c2;
          };
          sl(o.x, dx, b.box[i * 4], b.box[i * 4 + 2]); sl(o.y, dy, bot0, top0); sl(o.z, dz, b.box[i * 4 + 1], b.box[i * 4 + 3]);
          if (t0 > t1) continue;
          const ts = this.tiers(i), nt = ts ? ts.length : 1;
          for (let ti = 0; ti < nt; ti++) {
          const vo = ts ? 0 : b.vstart[i], n = b.nv[i], V = ts ? ts[ti].v : b.v;
          const top = ts ? b.base[i] + ts[ti].y1 : top0, bot = ts && ti > 0 ? b.base[i] + ts[ti].y0 : bot0;
          if (dy < 0 && o.y >= top) {
            const tt = (top - o.y) / dy;
            if (tt < best && inPoly(V, vo, n, o.x + dx * tt, o.z + dz * tt)) { best = tt; kind = 1; obj = i; bnx = 0; bny = 1; bnz = 0; }
          } else if (dy > 0 && o.y <= bot && b.minh[i] > 0) {
            const tt = (bot - o.y) / dy;
            if (tt < best && inPoly(V, vo, n, o.x + dx * tt, o.z + dz * tt)) { best = tt; kind = 1; obj = i; bnx = 0; bny = -1; bnz = 0; }
          }
          for (let e = 0, f = n - 1; e < n; f = e++) {
            const ax = V[(vo + f) * 2], az = V[(vo + f) * 2 + 1], ex = V[(vo + e) * 2] - ax, ez = V[(vo + e) * 2 + 1] - az;
            const den = dx * ez - dz * ex; if (Math.abs(den) < 1e-12) continue;
            const rx = ax - o.x, rz = az - o.z;
            const tt = (rx * ez - rz * ex) / den; if (tt < 0 || tt >= best) continue;
            const u = (rx * dz - rz * dx) / den; if (u < 0 || u > 1) continue;
            const y = o.y + dy * tt; if (y < bot || y > top) continue;
            const el = Math.hypot(ex, ez);
            best = tt; kind = 1; obj = i; bnx = ez / el; bny = 0; bnz = -ex / el;
            if (bnx * dx + bnz * dz > 0) { bnx = -bnx; bnz = -bnz; }
          }
          }
        }
      } else if ((cx < 0 && sx < 0) || (cz < 0 && sz < 0) || (cx >= this.gn && sx > 0) || (cz >= this.gn && sz > 0)) break;
      if (dy > 0 && o.y + dy * t > 800) break;
      if (tmx < tmz) { t = tmx; tmx += tdx; cx += sx; } else { t = tmz; tmz += tdz; cz += sz; }
    }

    // terrain, decks, bridges: adaptive march
    const hs = (x: number, z: number, y: number) => {
      let h = this.ground(x, z);
      const k = this.deck(x, z); if (k && k.y > h) h = k.y;
      if (y - h < 3) { const p = this.pave.at(x, z, false); if (p > h) h = p; }
      if (this.segGrid.size) { const br = this.bridge(x, z, y + 1.5); if (br > h) h = br; }
      return h;
    };
    t = 0; let prev = 0;
    const lim = Math.min(best, 20000);
    while (t <= lim) {
      const x = o.x + dx * t, y = o.y + dy * t, z = o.z + dz * t;
      const ci = Math.floor((x - T.minX) / 64), cj = Math.floor((z - T.minZ) / 64);
      const inb = ci >= 0 && cj >= 0 && ci < T.cn && cj < T.cn;
      const cmax = inb ? T.maxH[cj * T.cn + ci] : 0;
      const special = this.segGrid.has(Math.floor(x / 64) * 4096 + Math.floor(z / 64)) || this.deckGrid.has(Math.floor(x / 128) * 4096 + Math.floor(z / 128));
      if (!special && y > cmax + 1 && (dy >= 0 || y + dy * 16 > cmax + 1)) {
        if (dy >= 0 && y > 400) break;
        prev = t; t += 16; continue;
      }
      const h = hs(x, z, y);
      const gap = y - h;
      if (gap <= 0) {
        let a = prev, c = t;
        for (let k = 0; k < 10; k++) { const m = (a + c) / 2, my = o.y + dy * m; if (my - hs(o.x + dx * m, o.z + dz * m, my) <= 0) c = m; else a = m; }
        if (c < best) { best = c; kind = 2; }
        break;
      }
      prev = t;
      if (t >= lim) break;
      t = Math.min(lim, t + Math.max(0.5, Math.min(special ? 2 : 8, gap * 0.7)));
    }
    // sea
    if (dy < 0 && o.y > 0) { const tt = -o.y / dy; if (tt < best) { best = tt; kind = 3; } }
    if (!kind) return null;
    const point = new THREE.Vector3(o.x + dx * best, o.y + dy * best, o.z + dz * best);
    const normal = new THREE.Vector3(0, 1, 0);
    let surface: SurfaceKind = 'water';
    if (kind === 1) { normal.set(bnx, bny, bnz); surface = bny > 0.5 ? 'concrete' : STYLES[b.style[obj]].surface; return { point, normal, dist: best, surface, object: { type: 'building', id: obj, buildingId: obj } }; }
    if (kind === 2) {
      const g = this.ground(point.x, point.z);
      if (Math.abs(point.y - g) < 0.3 || Math.abs(point.y - this.pave.at(point.x, point.z, false)) < 0.1) {
        const e = 1;
        normal.set(this.ground(point.x - e, point.z) - this.ground(point.x + e, point.z), 2 * e, this.ground(point.x, point.z - e) - this.ground(point.x, point.z + e)).normalize();
        surface = this.surfaceKind(point.x, point.z);
      } else surface = 'concrete';
    }
    return { point, normal, dist: best, surface };
  }

  roadsNear(x: number, z: number, r: number): number[] {
    const out = new Set<number>(), R = this.d.r;
    for (let i = Math.floor((x - r) / 128); i <= Math.floor((x + r) / 128); i++) for (let j = Math.floor((z - r) / 128); j <= Math.floor((z + r) / 128); j++) {
      const l = this.roadGrid.get(i * 4096 + j); if (!l) continue;
      for (const k of l) {
        if (out.has(k) || R.kind[k] === RK.CROSSING) continue;
        for (let q = R.vstart[k]; q < R.vstart[k + 1] - 1; q++) {
          const ax = R.v[q * 2], az = R.v[q * 2 + 1], dx = R.v[q * 2 + 2] - ax, dz = R.v[q * 2 + 3] - az;
          const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
          if (Math.hypot(ax + dx * t - x, az + dz * t - z) <= r) { out.add(k); break; }
        }
      }
    }
    return [...out];
  }
}

function push<T>(m: Map<number, T[]>, k: number, v: T) { const l = m.get(k); if (l) l.push(v); else m.set(k, [v]); }
