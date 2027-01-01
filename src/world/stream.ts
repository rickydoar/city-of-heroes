import * as THREE from 'three';
import { WorldData, RF, RK } from './data';
import { Geo } from './mesh';
import { emitBuilding, emitBox, emitMass, farColors } from './buildings';
import { emitRoads, emitBridge } from './roads';
import { Gfx } from './gfx';
import { Collider } from './collide';

interface Range { s: number; e: number; geo: THREE.BufferGeometry; saved?: Uint32Array }
interface Chunk { key: number; lod: number; x: number; z: number; size: number; ids: number[]; meshes: THREE.Mesh[]; ranges: Map<number, Range>; ready: boolean; job?: Generator<void> }

/** Streams generated city geometry in three detail levels around the camera. */
export class Streamer {
  group = new THREE.Group();
  private cells = new Map<number, number[]>(); // 128 m cells -> buildings
  private live = new Map<string, Chunk>();
  private queue: Chunk[] = [];
  private where = new Map<number, Range[]>();
  hidden = new Set<number>();
  private last = new THREE.Vector3(1e9, 0, 0);
  private bridges = new Map<number, number[]>();

  constructor(private d: WorldData, private g: Gfx, private col: Collider, private mat: THREE.Material, private roadMat: THREE.Material) {
    const b = d.b;
    for (let i = 0; i < b.count; i++) {
      const k = this.ck((b.box[i * 4] + b.box[i * 4 + 2]) / 2, (b.box[i * 4 + 1] + b.box[i * 4 + 3]) / 2);
      const l = this.cells.get(k); if (l) l.push(i); else this.cells.set(k, [i]);
    }
    const r = d.r;
    for (let i = 0; i < r.count; i++) if (r.f[i] & RF.BRIDGE) {
      const o = r.vstart[i] * 2, k = this.gk(r.v[o], r.v[o + 1], 2048);
      const l = this.bridges.get(k); if (l) l.push(i); else this.bridges.set(k, [i]);
    }
  }
  private ck(x: number, z: number) { return Math.floor((x - this.d.m.bounds[0]) / 128) + Math.floor((z - this.d.m.bounds[1]) / 128) * 1024; }
  private gk(x: number, z: number, s: number) { return Math.floor((x - this.d.m.bounds[0]) / s) + Math.floor((z - this.d.m.bounds[1]) / s) * 1024; }
  private ids(x: number, z: number, s: number) {
    const out: number[] = [];
    for (let j = 0; j < s / 128; j++) for (let i = 0; i < s / 128; i++) { const l = this.cells.get(this.ck(x + i * 128 + 1, z + j * 128 + 1)); if (l) for (const q of l) out.push(q); }
    return out;
  }

  /** Partition space: quadtree 2048 (far) -> 512 (mid) -> 128 (near). */
  private select(cam: THREE.Vector3) {
    const [x0, z0, x1] = this.d.m.bounds, q = this.g.q;
    const alt = Math.max(0, cam.y - this.d.terrain.height(cam.x, cam.z) - 30);
    const want = new Map<string, { lod: number; x: number; z: number; s: number; dist: number }>();
    const dist = (x: number, z: number, s: number) => Math.hypot(Math.max(x - cam.x, 0, cam.x - x - s), Math.max(z - cam.z, 0, cam.z - z - s), alt);
    for (let gz = z0; gz < x1 - x0 + z0; gz += 2048) for (let gx = x0; gx < x1; gx += 2048) {
      const dg = dist(gx, gz, 2048);
      if (dg < q.far * 0.6 && this.bridges.has(this.gk(gx + 1, gz + 1, 2048))) want.set(`b${gx},${gz}`, { lod: 3, x: gx, z: gz, s: 2048, dist: dg });
      if (dg > q.mid) { if (dg < q.far) want.set(`2:${gx},${gz}`, { lod: 2, x: gx, z: gz, s: 2048, dist: dg }); else want.set(`4:${gx},${gz}`, { lod: 4, x: gx, z: gz, s: 2048, dist: dg + 5000 }); continue; }
      for (let tz = gz; tz < gz + 2048; tz += 512) for (let tx = gx; tx < gx + 2048; tx += 512) {
        const dt = dist(tx, tz, 512);
        if (dt < q.mid * 0.8) want.set(`r${tx},${tz}`, { lod: dt < 450 ? 5 : 6, x: tx, z: tz, s: 512, dist: dt - 200 });
        if (dt > q.mid) { want.set(`2:${tx},${tz}`, { lod: 2, x: tx, z: tz, s: 512, dist: dt }); continue; }
        if (dt > q.near) { want.set(`1:${tx},${tz}`, { lod: 1, x: tx, z: tz, s: 512, dist: dt }); continue; }
        for (let cz = tz; cz < tz + 512; cz += 128) for (let cx = tx; cx < tx + 512; cx += 128) {
          const dc = dist(cx, cz, 128), lod = dc < q.near ? 0 : 1;
          want.set(`${lod}:${cx},${cz}`, { lod, x: cx, z: cz, s: 128, dist: dc });
        }
      }
    }
    return want;
  }

  private stale: Chunk[] = [];
  update(cam: THREE.Vector3, budgetMs = this.g.q.budget, maxDist = Infinity) {
    if (cam.distanceToSquared(this.last) > 400 || budgetMs === Infinity) {
      this.last.copy(cam);
      const want = this.select(cam);
      for (const [k, c] of this.live) {
        const w = want.get(k);
        if (!w || w.lod !== c.lod) { this.live.delete(k); if (c.ready) this.stale.push(c); else this.drop(c); }
      }
      for (const [k, w] of want) if (!this.live.has(k)) {
        const c: Chunk = { key: w.dist, lod: w.lod, x: w.x, z: w.z, size: w.s, ids: [], meshes: [], ranges: new Map(), ready: false };
        this.live.set(k, c);
      } else this.live.get(k)!.key = w.dist;
      this.queue = [...this.live.values()].filter((c) => !c.ready).sort((a, b) => a.key - b.key);
    }
    const t0 = performance.now();
    while (this.queue.length && this.queue[0].key < maxDist && performance.now() - t0 < budgetMs) {
      const c = this.queue[0];
      c.job ??= this.build(c);
      while (!c.job.next().done) if (performance.now() - t0 > budgetMs) break;
      if (c.ready) { this.queue.shift(); c.job = undefined; }
    }
    // retire replaced chunks once their replacements exist
    if (this.stale.length) this.stale = this.stale.filter((s) => {
      const isRoad = s.lod >= 5, isB = s.lod === 3;
      for (const c of this.queue) if ((c.lod >= 5) === isRoad && (c.lod === 3) === isB && c.x < s.x + s.size && s.x < c.x + c.size && c.z < s.z + s.size && s.z < c.z + c.size) return true;
      this.drop(s); return false;
    });
    return this.queue.length;
  }

  private drop(c: Chunk) {
    for (const m of c.meshes) { this.group.remove(m); m.geometry.dispose(); }
    for (const [i, r] of c.ranges) {
      const l = this.where.get(i); if (!l) continue;
      const k = l.indexOf(r); if (k >= 0) l.splice(k, 1);
      if (!l.length) this.where.delete(i);
    }
    c.meshes = [];
  }
  private add(c: Chunk, g: Geo, mat: THREE.Material, cast: boolean) {
    if (!g.n) return null;
    const m = new THREE.Mesh(g.build(true), mat);
    m.castShadow = cast && this.g.q.shadows; m.receiveShadow = true; m.matrixAutoUpdate = false;
    this.group.add(m); c.meshes.push(m); return m;
  }

  private *build(c: Chunk): Generator<void> {
    const b = this.d.b, T = this.d.terrain;
    if (c.lod === 3) {
      const l = this.bridges.get(this.gk(c.x + 1, c.z + 1, 2048));
      if (l) { const g = new Geo(), r = new Geo(); for (const i of l) { emitBridge(g, r, this.d, i); yield; } this.add(c, g, this.mat, true); this.add(c, r, this.roadMat, false); }
    } else if (c.lod >= 5) {
      const tile = Math.floor((c.z - this.d.m.bounds[1]) / 512) * this.d.m.nt + Math.floor((c.x - this.d.m.bounds[0]) / 512);
      const g = new Geo(8192);
      const H = (x: number, z: number) => this.col.surface(x, z);
      const R = this.d.r;
      const blocked = (x: number, z: number) => {
        if (this.col.buildingAt(x, z) >= 0 || H(x, z) < 0.3) return true;
        for (const k of this.col.roadsNear(x, z, 12)) {
          if (R.kind[k] > RK.STREET && R.kind[k] !== RK.SERVICE || R.f[k] & RF.BRIDGE) continue;
          if (segDist(R.v, R.vstart[k], R.vstart[k + 1], x, z) < R.w[k] / 2 + 0.3) return true;
        }
        return false;
      };
      emitRoads(g, this.d, tile, H, c.lod === 5, blocked);
      yield;
      this.add(c, g, this.roadMat, false);
    } else {
      const lod = (c.lod === 4 ? 2 : c.lod) as 0 | 1 | 2;
      c.ids = this.ids(c.x, c.z, c.size);
      let g = new Geo(lod === 0 ? 16384 : 8192);
      let pend: [number, number, number][] = [];
      const flush = () => {
        const m = this.add(c, g, this.mat, lod < 2);
        if (m) for (const [i, s, e] of pend) {
          const r: Range = { s, e, geo: m.geometry }; c.ranges.set(i, r);
          const l = this.where.get(i); if (l) l.push(r); else this.where.set(i, [r]);
          if (this.hidden.has(i)) toggle(r, true);
        }
        pend = []; g = new Geo(8192);
      };
      let n = 0;
      const merged = lod === 2 && (c.lod === 4 || c.key > this.g.q.mid + 600);
      if (merged) this.masses(g, c.ids, c.lod === 4 ? 96 : c.key > this.g.q.mid + 2000 ? 48 : 28);
      for (const i of c.ids) {
        const h = b.h[i];
        if (merged && h < 16) continue;
        const s = g.ni;
        if (lod === 2 && h < 16) {
          const area = (b.box[i * 4 + 2] - b.box[i * 4]) * (b.box[i * 4 + 3] - b.box[i * 4 + 1]);
          if (area < 40) continue;
          emitBox(g, b, i);
        } else emitBuilding(g, b, T, i, { lod, maxDetailH: this.g.q.near < 200 ? 45 : undefined });
        pend.push([i, s, g.ni]);
        if (g.n > 200000) flush();
        if (++n % (lod === 0 ? 2 : 40) === 0) yield;
      }
      flush();
    }
    c.ready = true;
  }

  /** Cluster low buildings into oriented block masses so the far city keeps its volume. */
  private masses(g: Geo, ids: number[], cell: number) {
    const b = this.d.b, T = this.d.terrain;
    const acc = new Map<number, { n: number; area: number; h: number; x: number; z: number; ax: number; az: number; u0: number; u1: number; v0: number; v1: number; id: number }>();
    for (const i of ids) {
      if (b.h[i] >= 16) continue;
      const x = (b.box[i * 4] + b.box[i * 4 + 2]) / 2, z = (b.box[i * 4 + 1] + b.box[i * 4 + 3]) / 2;
      const key = Math.floor(x / cell) * 8192 + Math.floor(z / cell);
      const o = b.vstart[i] * 2, V = b.v;
      let a = acc.get(key);
      if (!a) {
        let dx = V[o + 2] - V[o], dz = V[o + 3] - V[o + 1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
        acc.set(key, (a = { n: 0, area: 0, h: 0, x, z, ax: dx, az: dz, u0: 1e9, u1: -1e9, v0: 1e9, v1: -1e9, id: i }));
      }
      let area = 0; const n = b.nv[i];
      for (let k = 0, j = n - 1; k < n; j = k++) {
        const px = V[o + k * 2] - a.x, pz = V[o + k * 2 + 1] - a.z, u = px * a.ax + pz * a.az, v = -px * a.az + pz * a.ax;
        if (u < a.u0) a.u0 = u; if (u > a.u1) a.u1 = u; if (v < a.v0) a.v0 = v; if (v > a.v1) a.v1 = v;
        area += V[o + j * 2] * V[o + k * 2 + 1] - V[o + k * 2] * V[o + j * 2 + 1];
      }
      area = Math.abs(area) / 2; a.area += area; a.h += area * b.h[i]; a.n++;
    }
    for (const a of acc.values()) {
      if (a.area < 30) continue;
      const w = a.u1 - a.u0, d = a.v1 - a.v0, k = Math.min(1, Math.sqrt(a.area / Math.max(1, w * d)) * 1.1);
      const u = (a.u0 + a.u1) / 2, v = (a.v0 + a.v1) / 2, x = a.x + u * a.ax - v * a.az, z = a.z + u * a.az + v * a.ax;
      const y = T.height(x, z), [wall, roof] = farColors(b, a.id);
      emitMass(g, x, z, a.ax, a.az, Math.max(2, (w * k) / 2), Math.max(2, (d * k) / 2), y, y + a.h / a.area, wall, roof, b.seed[a.id]);
    }
  }

  setHidden(i: number, on: boolean) {
    if (on === this.hidden.has(i)) return;
    if (on) this.hidden.add(i); else this.hidden.delete(i);
    for (const r of this.where.get(i) ?? []) toggle(r, on);
  }
  lodOf(i: number) { for (const c of this.live.values()) if (c.ranges.has(i)) return c.lod; return -1; }
}

function toggle(r: Range, hide: boolean) {
  const idx = r.geo.index!, a = idx.array as Uint16Array | Uint32Array;
  if (hide) { r.saved ??= new Uint32Array(a.subarray(r.s, r.e)); a.fill(0, r.s, r.e); }
  else if (r.saved) { a.set(r.saved, r.s); r.saved = undefined; }
  idx.addUpdateRange(r.s, r.e - r.s); idx.needsUpdate = true;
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
