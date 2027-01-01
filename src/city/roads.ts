import * as THREE from 'three';
import type { RoadPath, WorldSystem } from '@/contracts';
import { Grid, clamp, hash2 } from './util';
import { RoadFacts, isDeck, toDeck, type RoadInfo, type Survey } from './survey';

export interface RNode { id: number; x: number; y: number; z: number; edges: Edge[]; trim: number; signal: boolean; phase: number; stop: boolean }
export interface Edge {
  id: number; key: number; a: RNode; b: RNode;
  pts: Float32Array; cum: Float32Array; len: number;
  width: number; kind: RoadPath['kind'];
  /** Lanes per direction and their centre offsets. */
  lanes: number; laneW: number; lane0: number; park: number;
  oneway: boolean; speed: number;
  /** Sidewalk walkable offset per side [right, left] of a->b; 0 = none. */
  walk: [number, number]; walkW: [number, number];
  trimA: number; trimB: number;
  cars: Set<any>;
  /** A drivable road shares this corridor with a track. */
  shared: boolean;
  info: RoadInfo | null;
  /** Offset of this edge's start along its source path, and that path's length. */
  s0: number; total: number;
  /** Footway running beside a street that already has a sidewalk. */
  dup: boolean;
  minX: number; maxX: number; minZ: number; maxZ: number;
}
export interface Sample { x: number; y: number; z: number; dx: number; dz: number; dy: number }
export const mkSample = (): Sample => ({ x: 0, y: 0, z: 0, dx: 0, dz: -1, dy: 0 });

interface Raw { key: number; kind: RoadPath['kind']; width: number; p: number[]; minX: number; maxX: number; minZ: number; maxZ: number; cuts: number[]; cum: number[]; len: number; info: RoadInfo | null }

const isRoad = (k: string) => k === 'street' || k === 'major' || k === 'highway';
export const isTrack = (k: string) => k === 'cablecar' || k === 'rail';
const group = (k: string) => (isRoad(k) ? 0 : k === 'path' ? 1 : k === 'cablecar' ? 2 : 3);

export function sample(e: Edge, s: number, o: Sample): Sample {
  s = clamp(s, 0, e.len);
  const c = e.cum; let lo = 0, hi = c.length - 1;
  while (hi - lo > 1) { const m = (lo + hi) >> 1; if (c[m] <= s) lo = m; else hi = m; }
  const P = e.pts, i = lo * 3, l = c[lo + 1] - c[lo] || 1, t = (s - c[lo]) / l;
  const dx = P[i + 3] - P[i], dy = P[i + 4] - P[i + 1], dz = P[i + 5] - P[i + 2];
  o.x = P[i] + dx * t; o.y = P[i + 1] + dy * t; o.z = P[i + 2] + dz * t;
  o.dx = dx / l; o.dz = dz / l; o.dy = dy / l;
  return o;
}
/** Sample travelling in dir (+1 a->b), offset to the right of travel. */
export function laneSample(e: Edge, dir: number, s: number, off: number, o: Sample) {
  sample(e, dir > 0 ? s : e.len - s, o);
  if (dir < 0) { o.dx = -o.dx; o.dz = -o.dz; o.dy = -o.dy; }
  o.x += -o.dz * off; o.z += o.dx * off;
  return o;
}
export function project(e: Edge, x: number, z: number) {
  let best = Infinity, bs = 0, side = 0;
  const P = e.pts;
  for (let i = 0; i < e.cum.length - 1; i++) {
    const ax = P[i * 3], az = P[i * 3 + 2], dx = P[i * 3 + 3] - ax, dz = P[i * 3 + 5] - az, l2 = dx * dx + dz * dz || 1;
    const t = clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1);
    const qx = ax + dx * t - x, qz = az + dz * t - z, d = qx * qx + qz * qz;
    if (d < best) { best = d; const l = Math.sqrt(l2); bs = e.cum[i] + t * l; side = ((x - ax) * -dz + (z - az) * dx) / l; }
  }
  return { d: Math.sqrt(best), s: bs, side };
}

/** Road graph assembled incrementally from world.roadsNear(). */
export class RoadNet {
  edges: Edge[] = [];
  nodes: RNode[] = [];
  private raws = new Map<number, Raw>();
  private grid = new Grid<Edge>(48);
  private byKey = new Map<number, Edge>();
  private center = new THREE.Vector3(1e9, 0, 0);
  version = 0;
  onRebuild: (map: (e: Edge) => Edge | null) => void = () => {};
  private tmp = new THREE.Vector3();
  private flatY: boolean | null = null;

  facts: RoadFacts;
  survey: Survey | null = null;
  /** True once the loaded roads line up with surveyed San Francisco. */
  surveyed = false;
  /** Extra roads outside world.roadsNear, such as bridge decks. */
  extra: RoadPath[] = [];
  constructor(private world: WorldSystem, public radius: number) { this.facts = new RoadFacts(world); }

  floor(x: number, z: number, y: number) {
    const f = this.world.floorHeight(x, z, y + 2.5);
    return Number.isFinite(f) ? f : y;
  }

  update(p: THREE.Vector3, force = false) {
    if (!force && Math.hypot(p.x - this.center.x, p.z - this.center.z) < this.radius * 0.3) return false;
    this.center.copy(p);
    const R = this.radius * 1.5;
    let changed = false;
    for (const [k, r] of this.raws) if (r.maxX < p.x - R * 1.3 || r.minX > p.x + R * 1.3 || r.maxZ < p.z - R * 1.3 || r.minZ > p.z + R * 1.3) { this.raws.delete(k); changed = true; }
    let list = this.world.roadsNear(p, R) ?? [];
    // a host may also append decks to roadsNear
    const inline = list.some(isDeck) ? list.filter(isDeck) : [];
    if (inline.length) list = list.filter((d) => !isDeck(d));
    const info = this.facts.lookup(p.x, p.z, R, list);
    const more = [...this.extra, ...inline.map(toDeck)].filter((d) => d.points.some((q) => Math.abs(q.x - p.x) < R && Math.abs(q.z - p.z) < R));
    if (more.length) { list = [...list, ...more]; info.push(...this.facts.lookup(p.x, p.z, R, more)); }
    for (let i = 0; i < list.length; i++) {
      const rp = list[i];
      if (!rp?.points || rp.points.length < 2) continue;
      const a = rp.points[0], b = rp.points[rp.points.length - 1];
      const key = hash2(a.x * 2 + b.x * 7, a.z * 2 + b.z * 13, rp.points.length + group(rp.kind) * 1000);
      if (this.raws.has(key)) continue;
      const raw = this.makeRaw(rp, key, info[i]);
      if (raw) { this.raws.set(key, raw); changed = true; }
    }
    if (changed) this.build();
    return changed;
  }

  private makeRaw(rp: RoadPath, key: number, info: RoadInfo | null): Raw | null {
    const p: number[] = [];
    if (this.flatY === null || this.flatY) {
      // Some worlds may leave y at 0; detect that once roads on hills show up.
      const q = rp.points[0], g = this.world.groundHeight(q.x, q.z);
      if (Math.abs(g) > 3) this.flatY = rp.points.every((v) => v.y === 0);
    }
    for (const v of rp.points) {
      const n = p.length;
      if (n && Math.hypot(v.x - p[n - 3], v.z - p[n - 1]) < 0.5) continue;
      let y = v.y || 0;
      if (this.flatY || (y === 0 && Math.abs(this.world.groundHeight(v.x, v.z)) > 3)) y = this.world.groundHeight(v.x, v.z);
      p.push(v.x, y, v.z);
    }
    if (p.length < 6) return null;
    const r: Raw = { key, kind: rp.kind ?? 'street', width: rp.width > 0 ? rp.width : 10, p, minX: 1e9, maxX: -1e9, minZ: 1e9, maxZ: -1e9, cuts: [], cum: [0], len: 0, info };
    for (let i = 0; i < p.length; i += 3) {
      r.minX = Math.min(r.minX, p[i]); r.maxX = Math.max(r.maxX, p[i]); r.minZ = Math.min(r.minZ, p[i + 2]); r.maxZ = Math.max(r.maxZ, p[i + 2]);
      if (i) { r.len += Math.hypot(p[i] - p[i - 3], p[i + 2] - p[i - 1]); r.cum.push(r.len); }
    }
    return r.len > 2 ? r : null;
  }

  private build() {
    const raws = [...this.raws.values()];
    const segGrid = new Grid<[Raw, number]>(40);
    for (const r of raws) {
      r.cuts = [];
      for (let i = 0; i < r.cum.length - 1; i++) {
        const P = r.p, j = i * 3;
        const x0 = Math.floor(Math.min(P[j], P[j + 3]) / 40), x1 = Math.floor(Math.max(P[j], P[j + 3]) / 40);
        const z0 = Math.floor(Math.min(P[j + 2], P[j + 5]) / 40), z1 = Math.floor(Math.max(P[j + 2], P[j + 5]) / 40);
        for (let x = x0; x <= x1; x++) for (let z = z0; z <= z1; z++) segGrid.insert(x * 40 + 1, z * 40 + 1, [r, i]);
      }
    }
    const SNAP = 3;
    // T junctions: an endpoint touching another path's interior
    const snapped = new Map<string, [number, number]>();
    for (const r of raws) for (const end of [0, 1]) {
      if (r.info?.deck) continue;
      const j = end ? r.p.length - 3 : 0, x = r.p[j], y = r.p[j + 1], z = r.p[j + 2];
      let best = SNAP + 3, hit: [Raw, number, number, number] | null = null;
      segGrid.each(x, z, 8, ([o, i]) => {
        if (o === r || o.info?.deck || group(o.kind) !== group(r.kind)) return;
        const P = o.p, k = i * 3, dx = P[k + 3] - P[k], dz = P[k + 5] - P[k + 2], l2 = dx * dx + dz * dz;
        const t = clamp(((x - P[k]) * dx + (z - P[k + 2]) * dz) / l2, 0, 1);
        const qx = P[k] + dx * t, qz = P[k + 2] + dz * t, d = Math.hypot(qx - x, qz - z);
        if (d < best && Math.abs(P[k + 1] + (P[k + 4] - P[k + 1]) * t - y) < 4) { best = d; hit = [o, o.cum[i] + t * Math.sqrt(l2), qx, qz]; }
      });
      if (hit) { const [o, s, qx, qz] = hit as [Raw, number, number, number]; o.cuts.push(s); snapped.set(r.key + ':' + end, [qx, qz]); }
    }
    // crossings
    const seen = new Set<string>();
    for (const cell of segGrid.cells.values()) {
      for (let m = 0; m < cell.length; m++) for (let n = m + 1; n < cell.length; n++) {
        const [A, i] = cell[m], [B, k] = cell[n];
        if (A === B || A.info?.deck || B.info?.deck || group(A.kind) !== group(B.kind)) continue;
        const a = A.p, b = B.p, ai = i * 3, bi = k * 3;
        const rx = a[ai + 3] - a[ai], rz = a[ai + 5] - a[ai + 2], sx = b[bi + 3] - b[bi], sz = b[bi + 5] - b[bi + 2];
        const den = rx * sz - rz * sx;
        if (Math.abs(den) < 1e-6) continue;
        const qx = b[bi] - a[ai], qz = b[bi + 2] - a[ai + 2];
        const t = (qx * sz - qz * sx) / den, u = (qx * rz - qz * rx) / den;
        if (t < -1e-4 || t > 1.0001 || u < -1e-4 || u > 1.0001) continue;
        if (Math.abs(a[ai + 1] + (a[ai + 4] - a[ai + 1]) * t - (b[bi + 1] + (b[bi + 4] - b[bi + 1]) * u)) > 4) continue;
        const id = `${A.key}.${i}.${B.key}.${k}`;
        if (seen.has(id)) continue; seen.add(id);
        A.cuts.push(A.cum[i] + t * (A.cum[i + 1] - A.cum[i])); B.cuts.push(B.cum[k] + u * (B.cum[k + 1] - B.cum[k]));
      }
    }

    const old = this.byKey;
    this.edges = []; this.nodes = []; this.grid.clear(); this.byKey = new Map();
    const ngrid = new Grid<RNode & { g: number }>(8);
    const node = (x: number, y: number, z: number, g: number) => {
      let f: RNode | null = null, bd = SNAP + 1;
      ngrid.each(x, z, SNAP + 1, (n) => { const d = Math.hypot(n.x - x, n.z - z); if (n.g === g && d < bd && Math.abs(n.y - y) < 5) { bd = d; f = n; } });
      if (f) return f as RNode;
      const n = { id: this.nodes.length, x, y, z, edges: [] as Edge[], trim: 0, signal: false, stop: false, phase: (hash2(x, z) % 1000) / 30, g };
      this.nodes.push(n); ngrid.insert(x, z, n);
      return n as RNode;
    };
    for (const r of raws) {
      const cuts = [0, ...r.cuts.filter((c) => c > SNAP && c < r.len - SNAP).sort((a, b) => a - b), r.len];
      const at = (s: number): [number, number, number] => {
        let i = 0; while (i < r.cum.length - 2 && r.cum[i + 1] < s) i++;
        const t = clamp((s - r.cum[i]) / (r.cum[i + 1] - r.cum[i]), 0, 1), j = i * 3, P = r.p;
        return [P[j] + (P[j + 3] - P[j]) * t, P[j + 1] + (P[j + 4] - P[j + 1]) * t, P[j + 2] + (P[j + 5] - P[j + 2]) * t];
      };
      let s0 = 0;
      for (let c = 1; c < cuts.length; c++) {
        const s1 = cuts[c], from = s0;
        if (s1 - s0 < SNAP && c < cuts.length - 1) continue;
        if (s1 - s0 < 1) continue;
        const pts: number[] = [...at(s0)];
        for (let i = 1; i < r.cum.length - 1; i++) if (r.cum[i] > s0 + 0.5 && r.cum[i] < s1 - 0.5) pts.push(r.p[i * 3], r.p[i * 3 + 1], r.p[i * 3 + 2]);
        pts.push(...at(s1));
        const sa = s0 === 0 ? snapped.get(r.key + ':0') : null, sb = s1 === r.len ? snapped.get(r.key + ':1') : null;
        const n = pts.length;
        const A = node(sa ? sa[0] : pts[0], pts[1], sa ? sa[1] : pts[2], group(r.kind));
        const B = node(sb ? sb[0] : pts[n - 3], pts[n - 2], sb ? sb[1] : pts[n - 1], group(r.kind));
        s0 = s1;
        if (A === B) continue;
        pts[0] = A.x; pts[2] = A.z; pts[n - 3] = B.x; pts[n - 1] = B.z;
        this.addEdge(r, A, B, pts, old, from);
      }
    }
    // Two-way decks land between a pair of carriageways: adopt those loose ends.
    for (const e of this.edges) if (e.info?.deck) for (const n of [e.a, e.b]) {
      if (n.edges.length > 1) continue;
      const cand = this.nodes.filter((o) => o !== n && o.edges.length && o.edges.some((q) => q.kind === 'highway' || q.kind === 'major') && !o.edges.some((q) => q.info?.deck) && Math.abs(o.y - n.y) < 6)
        .map((o) => ({ o, d: Math.hypot(o.x - n.x, o.z - n.z) })).filter((c) => c.d < (c.o.edges.length === 1 ? 16 : 8)).sort((a, b) => a.d - b.d);
      for (const { o } of cand) {
        if (n.edges.length > 1 && o.edges.length > 1) break;
        for (const q of o.edges) { if (q.a === o) q.a = n; else q.b = n; n.edges.push(q); }
        o.edges = [];
        if (e.oneway) break;
      }
    }
    // Use surveyed controls only where they agree with the world's roads.
    let hits = 0, tried = 0;
    if (this.survey) for (const n of this.nodes) {
      if (n.edges.length < 3 || !isRoad(n.edges[0].kind) || n.edges[0].kind === 'highway') continue;
      tried++; if (this.survey.control(n.x, n.z, 22)) hits++;
      if (tried > 60) break;
    }
    this.surveyed = !!this.survey && (this.facts.known || (tried > 8 && hits / tried > 0.25));
    for (const n of this.nodes) {
      const roads = n.edges.filter((e) => isRoad(e.kind));
      if (roads.length > 1 && roads.some((e) => e.info?.deck)) { n.trim = 10; continue; } // room to blend lanes across the join
      if (roads.length >= 3) {
        const real = roads.filter((e) => !e.info?.service);
        if (real.length < 3) { n.trim = 0; continue; } // driveway
        const wmax = Math.max(...real.map((e) => e.width));
        n.trim = wmax / 2 + 1.5;
        if (this.surveyed) {
          const c = this.survey!.control(n.x, n.z, Math.max(18, wmax + 8));
          n.signal = c === 2; n.stop = c === 1;
          // neighbouring nodes of one divided junction share a phase
          n.phase = ((n.x * 0.6 + n.z * 0.8) / 12) % 28;
        } else {
          n.signal = roads.some((e) => e.kind === 'major') || (roads.length >= 4 && roads.every((e) => e.width >= 11));
          n.stop = !n.signal;
        }
        if (roads.every((e) => e.kind === 'highway')) { n.signal = n.stop = false; n.trim = 2; }
        else if (real.length === 3 && real.every((e) => e.oneway) && !n.signal) n.trim = Math.min(n.trim, 4);
      }
    }
    const sm = mkSample();
    for (const e of this.edges) {
      const lim = e.len * 0.3;
      e.trimA = Math.min(e.a.trim, lim); e.trimB = Math.min(e.b.trim, lim);
      if (isTrack(e.kind)) {
        sample(e, e.len / 2, sm);
        const o = this.nearest(sm.x, sm.z, 14, (q) => isRoad(q.kind));
        if (o && o.d < o.e.width / 2 + 0.5) { o.e.shared = true; e.shared = true; }
      } else if (e.kind === 'path' && e.width < 3) {
        sample(e, e.len / 2, sm);
        const o = this.nearest(sm.x, sm.z, 22, (q) => isRoad(q.kind) && (q.walk[0] > 0 || q.walk[1] > 0));
        e.dup = !!o && o.d < o.e.width / 2 + 7;
      }
    }
    this.version++;
    this.onRebuild((e) => this.byKey.get(e.key) ?? null);
  }

  private addEdge(r: Raw, a: RNode, b: RNode, pts: number[], old: Map<number, Edge>, s0: number) {
    // resample long spans so heights follow terrain
    const out: number[] = [pts[0], pts[1], pts[2]];
    for (let i = 3; i < pts.length; i += 3) {
      const l = Math.hypot(pts[i] - pts[i - 3], pts[i + 2] - pts[i - 1]), n = Math.ceil(l / 12);
      for (let k = 1; k <= n; k++) {
        const t = k / n, x = pts[i - 3] + (pts[i] - pts[i - 3]) * t, z = pts[i - 1] + (pts[i + 2] - pts[i - 1]) * t;
        let y = pts[i - 2] + (pts[i + 1] - pts[i - 2]) * t;
        if (k < n) { const f = this.floor(x, z, y); if (Math.abs(f - y) < 2.5) y = f; }
        out.push(x, y, z);
      }
    }
    const cnt = out.length / 3, cum = new Float32Array(cnt);
    let minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
    for (let i = 0; i < cnt; i++) {
      if (i) cum[i] = cum[i - 1] + Math.hypot(out[i * 3] - out[i * 3 - 3], out[i * 3 + 2] - out[i * 3 - 1]);
      minX = Math.min(minX, out[i * 3]); maxX = Math.max(maxX, out[i * 3]); minZ = Math.min(minZ, out[i * 3 + 2]); maxZ = Math.max(maxZ, out[i * 3 + 2]);
    }
    const key = hash2(a.x + b.x * 3, a.z + b.z * 5, group(r.kind));
    if (this.byKey.has(key)) return;
    const w = r.width, half = w / 2;
    let lanes = 1, laneW = 3.3, lane0 = 0, park = 0, oneway = false, speed = 10;
    const I = r.info;
    if (I && isRoad(r.kind) && I.lanes > 0) {
      const span = w - 2 * I.shoulder;
      speed = r.kind === 'highway' ? 24 : r.kind === 'major' ? 13 : 10;
      laneW = span / I.lanes;
      if (I.oneway || I.lanes === 1) { oneway = true; lanes = Math.min(I.lanes, 5); lane0 = -half + I.shoulder; }
      else { lanes = Math.max(1, Math.floor(I.lanes / 2)); lane0 = I.lanes % 2 ? laneW / 2 : 0; }
      if (I.bike && half > 5 && lanes > 1 && !I.transit) lanes--;
      if (r.kind !== 'highway' && !I.bridge && !I.service && I.shoulder >= 2) park = half - 1.2;
      else if (r.kind === 'street' && I.oneway && !I.bridge && !I.service && I.lanes >= 2 && laneW > 3) { lanes--; park = half - 1.3; }
      if (r.kind === 'street' && I.oneway && I.lanes === 1 && !I.bridge && !I.service && w >= 7) { laneW = 3.4; lane0 = -half + 0.8; park = half - 1.3; }
      if (I.service) speed = 5;
    } else if (r.kind === 'highway') { lanes = clamp(Math.floor((half - 1) / 3.6), 1, 4); laneW = 3.6; lane0 = 0.8; speed = 24; if (w < 9) { oneway = true; lanes = Math.max(1, Math.floor(w / 3.6)); lane0 = -half + (w - lanes * 3.6) / 2; } }
    else if (r.kind === 'major') { speed = 13; lanes = clamp(Math.floor((half - 0.3) / 3.3), 1, 3); if (half - lanes * 3.3 < 2.3 && lanes > 1 && half > 8) lanes--; lane0 = 0.2; }
    else if (r.kind === 'street') {
      speed = 9;
      if (w < 6.5) { oneway = true; laneW = Math.min(3.3, w); lane0 = -laneW / 2; }
      else { laneW = clamp(half, 2.8, 3.4); lanes = half > 9.5 ? 2 : 1; }
    } else { laneW = isTrack(r.kind) ? clamp(w / 2, 2.6, 3.6) : 1; speed = r.kind === 'cablecar' ? 4.5 : 9; if (isTrack(r.kind) && w < 4.5) { oneway = true; lane0 = -laneW / 2; } }
    if (!(I && I.lanes > 0) && (r.kind === 'street' || r.kind === 'major') && !oneway && half - (lane0 + lanes * laneW) >= 2.1) park = half - 1.15;
    const prev = old.get(key);
    const e: Edge = { id: this.edges.length, key, a, b, pts: new Float32Array(out), cum, len: cum[cnt - 1], width: w, kind: r.kind, lanes, laneW, lane0, park, oneway, speed,
      walk: prev?.walk ?? [0, 0], walkW: prev?.walkW ?? [0, 0], trimA: 0, trimB: 0, cars: prev?.cars ?? new Set(), shared: false, info: I, s0, total: r.len, dup: false, minX, maxX, minZ, maxZ };
    if (!prev) this.probeWalk(e);
    else if (!I && r.kind === 'street' && ((e.walk[0] < half && e.walk[0] > 0) || (e.walk[1] < half && e.walk[1] > 0))) { e.park = 0; e.lanes = 1; e.laneW = Math.min(e.laneW, half - 2.8); }
    a.edges.push(e); b.edges.push(e);
    this.edges.push(e); this.byKey.set(key, e);
    const done = new Set<number>();
    for (let i = 0; i < cnt - 1; i++) {
      const l = cum[i + 1] - cum[i], n = Math.ceil(l / 20);
      for (let k = 0; k <= n; k++) {
        const t = k / Math.max(1, n), x = out[i * 3] + (out[i * 3 + 3] - out[i * 3]) * t, z = out[i * 3 + 2] + (out[i * 3 + 5] - out[i * 3 + 2]) * t;
        const ck = this.grid.key(Math.floor(x / 48), Math.floor(z / 48));
        if (!done.has(ck)) { done.add(ck); this.grid.insert(x, z, e); }
      }
    }
  }

  /** Is (x,z) an open standing spot near height y? Returns floor height or NaN. */
  open(x: number, y: number, z: number, r = 0.4) {
    const w = this.world;
    const f = this.floor(x, z, y);
    if (Math.abs(f - y) > 1.6) return NaN;
    if (w.isWater(x, z) && f <= (w.seaLevel ?? 0) + 0.3) return NaN;
    this.tmp.set(x, f + 0.3, z);
    if (w.collide(this.tmp, r, 1.6) && Math.abs(this.tmp.x - x) + Math.abs(this.tmp.z - z) > 1e-3) return NaN;
    return f;
  }

  private probeWalk(e: Edge) {
    if (e.kind === 'path') { const h = Math.max(0.3, e.width / 2 - 0.5); e.walk = [0.01, 0.01]; e.walkW = [h, h]; return; }
    if (e.kind !== 'street' && e.kind !== 'major') return;
    const sm = mkSample(), half = e.width / 2;
    if (e.info) {
      if (!e.info.walk || e.info.bridge) return;
      for (const side of [0, 1]) {
        let votes = 0, best = 0;
        for (const f of [0.25, 0.5, 0.75]) {
          sample(e, e.len * f, sm);
          const sg = side ? -1 : 1; let free = 0;
          for (let o = 1; o <= e.info.walkW + 0.01; o += 0.65) {
            const d = (half + o) * sg;
            if (Number.isNaN(this.open(sm.x - sm.dz * d, sm.y, sm.z + sm.dx * d, 0.3))) break;
            free = o;
          }
          if (free >= 1.5) { votes++; best += Math.min(e.info.walkW, free + 0.6); }
        }
        if (votes >= 2) { e.walk[side] = half; e.walkW[side] = best / votes; }
      }
      return;
    }
    for (const side of [0, 1]) {
      let best = 0, votes = 0;
      for (const f of [0.3, 0.5, 0.7]) {
        sample(e, e.len * f, sm);
        const sg = side ? -1 : 1;
        let free = 0;
        for (let o = 0.6; o <= 5; o += 0.6) {
          const d = (half + o) * sg;
          if (Number.isNaN(this.open(sm.x - sm.dz * d, sm.y, sm.z + sm.dx * d, 0.3))) break;
          free = o;
        }
        if (free >= 1.2) { votes++; best += free; }
      }
      if (votes >= 2) { e.walk[side] = half; e.walkW[side] = best / votes; }
      else if (e.width >= 12 && e.kind === 'street') {
        // width probably includes the sidewalk: walk along its inner edge
        e.walk[side] = half - 2.6; e.walkW[side] = 2.4; e.park = 0;
        e.lanes = 1; e.laneW = Math.min(e.laneW, half - 2.8);
      }
    }
  }

  near(x: number, z: number, r: number, out: Edge[] = []) {
    out.length = 0;
    const seen = new Set<Edge>();
    this.grid.each(x, z, r + 24, (e) => {
      if (seen.has(e) || e.maxX < x - r || e.minX > x + r || e.maxZ < z - r || e.minZ > z + r) return;
      seen.add(e); out.push(e);
    });
    return out;
  }
  nearest(x: number, z: number, r: number, filter?: (e: Edge) => boolean) {
    let best: { e: Edge; d: number; s: number; side: number } | null = null;
    for (const e of this.near(x, z, r)) {
      if (filter && !filter(e)) continue;
      const p = project(e, x, z);
      if (p.d <= r && (!best || p.d < best.d)) best = { e, ...p };
    }
    return best;
  }
  /** Lift of the drawn surface above the collision floor at (x,z). */
  lift(x: number, z: number) {
    const F = this.facts; if (!F.roadLift) return 0;
    let l = 0;
    for (const e of this.near(x, z, 20, this.scratch)) {
      if (e.kind === 'path' || isTrack(e.kind) || e.info?.bridge) continue;
      const d = project(e, x, z).d, h = e.width / 2;
      if (d < h) return F.roadLift;
      if (e.info?.walk && d < h + e.info.walkW) l = F.walkLift;
    }
    return l;
  }
  private scratch: Edge[] = [];
  /** True when (x,z) lies on the carriageway of any road other than `skip`. */
  onRoad(x: number, z: number, margin = 0, skip?: Edge) {
    for (const e of this.near(x, z, 20, this.scratch)) {
      if (e === skip || e.kind === 'path' || e.info?.bridge) continue;
      if (project(e, x, z).d < e.width / 2 + margin) return true;
    }
    return false;
  }
}

export const laneOff = (e: Edge, lane: number) => e.lane0 + (lane + 0.5) * e.laneW;
export const drivable = (e: Edge) => isRoad(e.kind) && !e.info?.service;

/** 1 red, 2 amber, 3 green for traffic arriving along e at node n. */
export function signalState(n: RNode, e: Edge, t: number) {
  const ref = n.edges[0];
  const dirOf = (q: Edge) => { const P = q.pts, m = P.length; return q.a === n ? [P[3] - P[0], P[5] - P[2]] : [P[m - 6] - P[m - 3], P[m - 4] - P[m - 1]]; };
  const [ax, az] = dirOf(ref), [bx, bz] = dirOf(e);
  const axis = Math.abs(ax * bx + az * bz) / (Math.hypot(ax, az) * Math.hypot(bx, bz) || 1) > 0.7 ? 0 : 1;
  const C = 28, ph = (((t + n.phase + axis * C / 2) % C) + C) % C;
  return ph < 11 ? 3 : ph < 13.5 ? 2 : 1;
}
