import * as THREE from 'three';
import type { SurfaceKind } from '@/contracts';
import { Geo, L, Mat, Wires } from './builder';
import { Collision } from './collision';
import { MAX_SEG, Materials } from './materials';
import { Frame, Path, V2, V3 } from './path';
import type { Roads } from './roads';

export interface Segment { id: number; pivot: THREE.Vector3; axis: THREE.Vector3; along: THREE.Vector3; half: number; width: number; path: Path; t0: number; t1: number; hp: number; state: 0 | 1 | 2; time: number; vel: number; drop: number; ang: number; spin: number; breakable: boolean; color: Mat }
export interface Lamp { p: V3; c: number; size: number; kind: number; seg: number; phase: number }

/** One LOD-switched piece of a bridge. Levels: 0 near, 1 mid, 2 far. */
export class Chunk {
  g = [new Geo(), new Geo(), new Geo()];
  w = new Wires();
  meshes: (THREE.Mesh | null)[] = [];
  wire: THREE.Mesh | null = null;
  box = new THREE.Box3();
  level = -1;
  constructor(public near = 350, public far = 1800) {}
  /** Run fn for each listed level with that level's builder. */
  each(levels: number[], fn: (g: Geo, lod: number) => void) { for (const l of levels) fn(this.g[l], l); }
  all(fn: (g: Geo, lod: number) => void) { for (let l = 0; l < 3; l++) fn(this.g[l], l); }
  setSeg(id: number) { for (const g of this.g) g.segId = id; this.w.segId = id; }
  set(fn: (g: Geo) => void) { for (const g of this.g) fn(g); }
}

export class Site {
  chunks: Chunk[] = [];
  lamps: Lamp[] = [];
  segs: Segment[] = [];
  group = new THREE.Group();
  roads: Roads | null = null;
  constructor(public id: string, public col: Collision, public ground: (x: number, z: number) => number, public sea: number, public segPool: Segment[], public wireGlow: number, public detail: number) {
    this.group.name = id;
  }
  chunk(near?: number, far?: number) { const c = new Chunk(near, far); this.chunks.push(c); return c; }
  solid(F: Frame, t0: number, t1: number, s0: number, s1: number, y0: number, y1: number, surf: SurfaceKind = 'metal', walk = true) {
    const t = (t0 + t1) / 2, s = (s0 + s1) / 2;
    this.col.addSolid({ cx: F.x(t, s), cz: F.z(t, s), ux: F.ux, uz: F.uz, ht: Math.abs(t1 - t0) / 2, hs: Math.abs(s1 - s0) / 2, y0, y1, surf, walk });
  }
  lamp(p: V3, c: number, size = 1, kind = 0, seg = 0, phase = 0) { this.lamps.push({ p, c, size, kind, seg, phase }); }
  segment(path: Path, t0: number, t1: number, width: number, color: Mat, breakable = true) {
    const id = this.segPool.length + 1;
    if (id >= MAX_SEG) return 0;
    const tm = (t0 + t1) / 2, [ux, uz] = path.dir(tm);
    const s: Segment = { id, pivot: new THREE.Vector3(...path.at(tm, 0, -3)), axis: new THREE.Vector3(-uz, 0, ux), along: new THREE.Vector3(ux, 0, uz), half: (t1 - t0) / 2, width, path, t0, t1, hp: 1, state: 0, time: 0, vel: 0, drop: 0, ang: 0, spin: 0, breakable, color };
    this.segPool.push(s); this.segs.push(s);
    return id;
  }
  /** Lowest ground under a footprint, never above the sea floor margin. */
  foot(F: Frame, t: number, s: number, r = 5) {
    let m = Infinity;
    for (const [a, b] of [[0, 0], [r, r], [-r, r], [r, -r], [-r, -r]]) m = Math.min(m, this.ground(F.x(t + a, s + b), F.z(t + a, s + b)));
    return Math.max(Math.min(m, this.sea + 400), this.sea - 12) - 3;
  }

  finish(M: Materials, shadows: boolean) {
    const wm = M.wire(this.wireGlow);
    for (const c of this.chunks) {
      c.meshes = c.g.map((g, i) => {
        const geo = g.build();
        if (!geo) return null;
        const m = new THREE.Mesh(geo, M.surf);
        m.customDepthMaterial = M.depth;
        m.castShadow = shadows && i < 2; m.receiveShadow = shadows;
        m.matrixAutoUpdate = false; m.visible = false;
        m.name = `${this.id}:lod${i}`;
        c.box.union(geo.boundingBox!);
        this.group.add(m);
        return m;
      });
      const wg = c.w.build();
      if (wg) {
        c.wire = new THREE.Mesh(wg, wm); c.wire.matrixAutoUpdate = false; c.wire.renderOrder = 2; c.wire.name = `${this.id}:wires`;
        c.box.union(wg.boundingBox!);
        this.group.add(c.wire);
      }
      c.g = []; (c as any).w = null;
    }
    this.group.matrixAutoUpdate = false;
  }
  lod(cam: THREE.Vector3, k: number) {
    for (const c of this.chunks) {
      const d = c.box.distanceToPoint(cam) / k;
      const h = 1.08;
      let l = d < c.near ? 0 : d < c.far ? 1 : 2;
      if (c.level >= 0 && l > c.level) { const lim = c.level === 0 ? c.near : c.far; if (d < lim * h) l = c.level; }
      if (l !== c.level) { c.level = l; c.meshes.forEach((m, i) => { if (m) m.visible = i === l; }); }
    }
  }
}

// ---------- shared deck helpers ----------

/** Stations covering [t0,t1] at roughly `step`. */
export function stations(t0: number, t1: number, step: number) {
  const n = Math.max(1, Math.round((t1 - t0) / step));
  return Array.from({ length: n + 1 }, (_, i) => t0 + ((t1 - t0) * i) / n);
}

type Off = number | ((t: number) => number);
const val = (o: Off, t: number) => (typeof o === 'number' ? o : o(t));

/** Horizontal strip along a path. */
export function strip(g: Geo, P: Path, ts: number[], s0: Off, s1: Off, dy: Off = 0, down = false, raw = false, cols = 1) {
  const n: V3 = [0, down ? -1 : 1, 0];
  let prev = -1;
  for (const t of ts) {
    const a = val(s0, t), b = val(s1, t), y = val(dy, t), base = g.count;
    for (let i = 0; i <= cols; i++) { const s = a + ((b - a) * i) / cols; g.vert(P.at(t, s, y), n, s, t, raw); }
    if (prev >= 0) for (let i = 0; i < cols; i++) {
      // t forward, s right: (prev, prev+1, base+1) faces up
      if (down) g.quadI(prev + i, base + i, base + i + 1, prev + i + 1); else g.quadI(prev + i, prev + i + 1, base + i + 1, base + i);
    }
    prev = base;
  }
}
/** Vertical (or sloped) wall along a path from (sA,yA) to (sB,yB); side=+1 faces right. */
export function wall(g: Geo, P: Path, ts: number[], sA: Off, yA: Off, sB: Off, yB: Off, side: number, uvf?: (t: number, k: number) => V2) {
  let prev = -1;
  for (const t of ts) {
    const a = P.at(t, val(sA, t), val(yA, t)), b = P.at(t, val(sB, t), val(yB, t));
    const [ux, uz] = P.dir(t);
    const ds = val(sB, t) - val(sA, t), dy = val(yB, t) - val(yA, t), l = Math.hypot(ds, dy) || 1;
    const ns = (dy / l) * side, ny = (-ds / l) * side;
    const n: V3 = [-uz * ns, ny, ux * ns];
    const base = g.count;
    const ua = uvf ? uvf(t, 0) : [t, val(yA, t)], ub = uvf ? uvf(t, 1) : [t, val(yA, t) + l];
    g.vert(a, n, ua[0], ua[1], !!uvf); g.vert(b, n, ub[0], ub[1], !!uvf);
    if (prev >= 0) { if (side > 0) g.quadI(prev, base, base + 1, prev + 1); else g.quadI(prev, prev + 1, base + 1, base); }
    prev = base;
  }
}
/** Sweep a cross-section [s, dy][] along the path; faces point outward. */
export function sweep(g: Geo, P: Path, ts: number[], sec: V2[] | ((t: number) => V2[]), closed = true, skip: number[] = []) {
  const S = typeof sec === 'function' ? sec : () => sec;
  const s0 = S(ts[0]), n = s0.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const p = s0[i], q = s0[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
  const sg = area > 0 ? 1 : -1;
  for (let i = 0; i < (closed ? n : n - 1); i++) {
    if (skip.includes(i)) continue;
    const j = (i + 1) % n;
    let prev = -1;
    for (const t of ts) {
      const c = S(t), p = c[i], q = c[j];
      const [ux, uz] = P.dir(t);
      const es = q[0] - p[0], ey = q[1] - p[1], l = Math.hypot(es, ey) || 1;
      const ns = (ey / l) * sg, ny = (-es / l) * sg;
      const nn: V3 = [-uz * ns, ny, ux * ns];
      const base = g.count;
      g.vert(P.at(t, p[0], p[1]), nn, t, p[1] + p[0] * 0.5);
      g.vert(P.at(t, q[0], q[1]), nn, t, p[1] + p[0] * 0.5 + l);
      if (prev >= 0) {
        // outward for ccw section: (es,ey)->(ey,-es). For es=0, ey>0 => +s
        if (sg > 0) g.quadI(prev, base, base + 1, prev + 1); else g.quadI(prev, prev + 1, base + 1, base);
      }
      prev = base;
    }
  }
}
export const boxSec = (s: number, y: number, w: number, h: number): V2[] => [[s - w / 2, y - h / 2], [s + w / 2, y - h / 2], [s + w / 2, y + h / 2], [s - w / 2, y + h / 2]];

export function road(g: Geo, P: Path, ts: number[], half: Off, layout: number, m: Mat, glow = 1, glowId = 0, dy = 0) {
  g.use({ layer: L.Road, c: m.c }); g.param = layout; g.glow = glow; g.glowId = glowId;
  strip(g, P, ts, (t) => -val(half, t), half, dy, false, true);
  g.param = 0; g.glow = 0;
}

/** Jersey barrier along the path. */
export function barrier(g: Geo, P: Path, ts: number[], s: Off, m: Mat, lod: number, h = 0.9) {
  g.use(m);
  const sec = (t: number): V2[] => {
    const c = val(s, t);
    return lod === 0 ? [[c - 0.3, 0], [c + 0.3, 0], [c + 0.3, 0.08], [c + 0.16, 0.33], [c + 0.1, h], [c - 0.1, h], [c - 0.16, 0.33], [c - 0.3, 0.08]] : [[c - 0.25, 0], [c + 0.25, 0], [c + 0.12, h], [c - 0.12, h]];
  };
  sweep(g, P, ts, sec, false);
}

/** Catenary-like parabola between two supports. */
export function cableY(ta: number, ya: number, tb: number, yb: number, sag: number) {
  return (t: number) => { const u = (t - ta) / (tb - ta); return ya + (yb - ya) * u - 4 * sag * u * (1 - u); };
}

export function cablePts(F: Frame, t0: number, t1: number, s: number, y: (t: number) => number, n: number): V3[] {
  return Array.from({ length: n + 1 }, (_, i) => { const t = t0 + ((t1 - t0) * i) / n; return F.at(t, s, y(t)); });
}

/** Lamp post with a curved arm reaching toward the road (inward = -side). */
export function lampPost(g: Geo, site: Site | null, P: Path, t: number, s: number, side: number, h: number, reach: number, m: Mat, glowId: number, lod: number, y0 = 0, double = false) {
  const F = P.frame(t), y = P.y(t) + y0;
  const A = (o: number, up: number, dt = 0) => F.at(dt, s - side * o, y + up);
  g.use(m);
  if (lod === 0) {
    g.tube([A(0, 0), A(0, 1.0)], (i) => (i ? 0.16 : 0.22), 8);
    const pts: V3[] = [A(0, 0.9), A(0, h - reach * 0.6)];
    for (let i = 1; i <= 6; i++) { const a = (i / 6) * Math.PI / 2; pts.push(A(reach * (1 - Math.cos(a)) , h - reach * 0.6 + reach * 0.6 * Math.sin(a))); }
    pts.push(A(reach + 0.5, h));
    g.tube(pts, (i) => 0.13 - i * 0.008, 6);
    if (double) { const q = pts.slice(1).map((p, i) => { const o = i === 0 ? 0 : i <= 6 ? reach * (1 - Math.cos((i / 6) * Math.PI / 2)) : reach + 0.5; return A(-o, p[1] - y); }); g.tube(q, 0.08, 6); }
  } else {
    g.beam(A(0, 0), A(0, h), 0.22, 0.22, [F.ux, 0, F.uz]);
    g.beam(A(0, h), A(reach + 0.4, h), 0.15, 0.15);
  }
  for (const k of double ? [1, -1] : [1]) {
    const c = A(k * (reach + 0.7), h - 0.08);
    g.use(m); g.obox(c, [F.ux * 0.22, 0, F.uz * 0.22], [0, 0.1, 0], [-F.uz * 0.45, 0, F.ux * 0.45]);
    const gl = g.glow, gi = g.glowId;
    g.use({ layer: L.Lamp, c: [0.6, 0.6, 0.6] }); g.glow = 1.5; g.glowId = glowId;
    g.obox([c[0], c[1] - 0.12, c[2]], [F.ux * 0.17, 0, F.uz * 0.17], [0, 0.03, 0], [-F.uz * 0.38, 0, F.ux * 0.38], 4);
    g.glow = gl; g.glowId = gi;
    if (site) site.lamp([c[0], c[1] - 0.3, c[2]], glowId, 1.0, 0, g.segId);
  }
}
