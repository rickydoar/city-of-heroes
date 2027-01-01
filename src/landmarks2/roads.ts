import * as THREE from 'three';
import type { RoadPath, WorldSystem } from '@/contracts';
import { Geo, L, Mat, v3 } from './builder';
import type { Chunk, Site } from './kit';
import { Frame, Path, V2, V3, lerp, smooth } from './path';

/** Where a bridge deck hands over to a road of the world. */
export interface Join {
  x: number; y: number; z: number;
  /** Unit direction pointing from the road onto the bridge. */
  dir: V2;
  width: number;
  /** True when the world road is itself elevated. */
  raised: boolean;
  /** False when no world road was found and the mapped position was used. */
  found: boolean;
}

const _p = new THREE.Vector3();

/** Finds the loose ends of the world's highways around the real bridge abutments. */
export class Roads {
  constructor(private world: WorldSystem, private ground: (x: number, z: number) => number) {}

  get buildings() { return this.world.buildings; }

  private near(x: number, z: number, r: number): RoadPath[] {
    try { return (this.world.roadsNear?.(_p.set(x, 0, z), r) ?? []).filter((q) => q.points?.length > 1 && (q.kind === 'highway' || q.kind === 'major')); }
    catch { return []; }
  }

  /** Loose highway ends within r of (x, z) whose road leaves roughly along -dir. */
  ends(x: number, z: number, r: number, dir: V2, minWidth = 0): Join[] {
    const list = this.near(x, z, r + 60), out: Join[] = [];
    const shared = (q: RoadPath, p: THREE.Vector3) => list.some((o) => o !== q && o.points.some((k) => Math.abs(k.x - p.x) < 0.6 && Math.abs(k.z - p.z) < 0.6));
    for (const q of list) {
      if (q.width < minWidth) continue;
      for (const rev of [false, true]) {
        const P = rev ? [...q.points].reverse() : q.points, a = P[0];
        if (Math.hypot(a.x - x, a.z - z) > r) continue;
        let b = P[1];
        for (const k of P) { b = k; if (Math.hypot(k.x - a.x, k.z - a.z) > 12) break; }
        const l = Math.hypot(a.x - b.x, a.z - b.z) || 1, d: V2 = [(a.x - b.x) / l, (a.z - b.z) / l];
        if (d[0] * dir[0] + d[1] * dir[1] < 0.6) continue;
        if (shared(q, a)) continue;
        out.push({ x: a.x, y: a.y, z: a.z, dir: d, width: q.width, raised: a.y - this.ground(a.x, a.z) > 1.5, found: true });
      }
    }
    return out.sort((m, n) => Math.hypot(m.x - x, m.z - z) - Math.hypot(n.x - x, n.z - z));
  }

  /** Nearest loose end to the mapped point, or the mapped point on the ground. */
  join(at: V2, dir: V2, width: number, r = 30, minWidth = 10): Join {
    return this.ends(at[0], at[1], r, dir, minWidth)[0] ?? fallback(this.ground, at, dir, width);
  }

  /** Midpoint of a pair of carriageway ends, for two-way decks. */
  pair(at: V2, dir: V2, width: number, r = 30): Join {
    const e = this.ends(at[0], at[1], r, dir, 8);
    if (!e.length) return fallback(this.ground, at, dir, width);
    const F = new Frame(at[0], at[1], dir[0], dir[1]);
    const a = e[0], b = e.find((q) => q !== a && Math.abs(F.s(q.x, q.z) - F.s(a.x, a.z)) > 5);
    if (!b) return a;
    const x = (a.x + b.x) / 2, z = (a.z + b.z) / 2;
    let dx = a.dir[0] + b.dir[0], dz = a.dir[1] + b.dir[1]; const l = Math.hypot(dx, dz) || 1; dx /= l; dz /= l;
    return { x, z, y: this.ground(x, z), dir: [dx, dz], width: Math.abs(F.s(a.x, a.z) - F.s(b.x, b.z)) + (a.width + b.width) / 2, raised: false, found: true };
  }

  /**
   * An elevated world road that stops near `at`, even where several branches meet at that point.
   * `dir` points onto the bridge; the widest branch leaving backward gives the heading.
   */
  viaduct(at: V2, dir: V2, width: number, r = 25): Join | null {
    let best: Join | null = null, score = -Infinity;
    for (const q of this.near(at[0], at[1], r + 40)) {
      for (const rev of [false, true]) {
        const P = rev ? [...q.points].reverse() : q.points, a = P[0];
        const dist = Math.hypot(a.x - at[0], a.z - at[1]);
        if (dist > r || a.y - this.ground(a.x, a.z) < 3) continue;
        let b = P[P.length - 1];
        for (const k of P) if (Math.hypot(k.x - a.x, k.z - a.z) > 15) { b = k; break; }
        const l = Math.hypot(a.x - b.x, a.z - b.z);
        if (l < 10) continue;
        const d: V2 = [(a.x - b.x) / l, (a.z - b.z) / l], al = d[0] * dir[0] + d[1] * dir[1];
        if (al < 0.7) continue;
        const sc = q.width + al * 10 - dist * 0.3;
        if (sc > score) { score = sc; best = { x: a.x, y: a.y, z: a.z, dir: d, width: q.width, raised: true, found: true }; }
      }
    }
    return best;
  }
}

export function fallback(ground: (x: number, z: number) => number, at: V2, dir: V2, width: number): Join {
  return { x: at[0], z: at[1], y: ground(at[0], at[1]), dir, width, raised: false, found: false };
}

export const joinAt = (site: Site, at: V2, dir: V2, width: number, r = 30, minWidth = 10) =>
  site.roads ? site.roads.join(at, dir, width, r, minWidth) : fallback(site.ground, at, dir, width);
export const pairAt = (site: Site, at: V2, dir: V2, width: number, r = 30) =>
  site.roads ? site.roads.pair(at, dir, width, r) : fallback(site.ground, at, dir, width);

/** Lift of deck surfaces over terrain at ground joins, just above the world's road ribbons. */
export const LIFT = 0.12;

/** Move the end of a polyline onto a join, blending the correction back along the line. */
export function snapEnd(pts: V2[], end: 0 | 1, j: Join, len = 80): V2[] {
  const P = end ? [...pts].reverse() : [...pts];
  const dx = j.x - P[0][0], dz = j.z - P[0][1];
  let acc = 0;
  const out = P.map((p, i): V2 => {
    if (i) acc += Math.hypot(p[0] - P[i - 1][0], p[1] - P[i - 1][1]);
    const k = 1 - smooth(0, len, acc);
    return [p[0] + dx * k, p[1] + dz * k];
  });
  return end ? out.reverse() : out;
}

/** Paved apron draped over the ground beyond a deck end, closing any seam with the road. */
export function apron(site: Site, c: Chunk, P: Path, end: 0 | 1, half: number, half2: number, m: Mat, len = 16) {
  const t = end ? P.t1 : P.t0, sg = end ? 1 : -1;
  const F = P.frame(t), rows = Math.ceil(len / 2), cols = 8;
  const width = (d: number) => lerp(half, half2, smooth(0, len, d));
  const h = (d: number, s: number) => {
    const g = site.ground(F.x(sg * d, s), F.z(sg * d, s)) + 0.1, y0 = P.y(t) + P.tilt(t, s);
    return Math.max(g - 0.02, lerp(y0, g, smooth(0, len * 0.8, d)));
  };
  const pt = (i: number, k: number): V3 => {
    const d = (i / rows) * len, w = width(d), s = lerp(-w, w, k / cols);
    return [F.x(sg * d, s), h(d, s), F.z(sg * d, s)];
  };
  c.each([0, 1], (g) => drape(g, rows, cols, pt, m));
  const A = new Path([F.xz(0), F.xz(sg * len)], 2);
  A.setHeights((d) => h(d, 0));
  site.col.addDeck({ path: A, left: width, right: width, maxHalf: Math.max(half, half2), depth: () => 0.5, rail: 0, seg: () => 0, lift: (d, s) => h(d, s * sg) - A.y(d) - 0.08 });
}

/** Grid surface from pt(row, col). */
export function drape(g: Geo, rows: number, cols: number, pt: (i: number, k: number) => V3, m: Mat) {
  g.use({ layer: L.Asphalt, c: m.c }); g.solid = true;
  for (let i = 0; i < rows; i++) for (let k = 0; k < cols; k++) {
    const a = pt(i, k), b = pt(i, k + 1), c = pt(i + 1, k + 1), d = pt(i + 1, k);
    let n = v3.norm(v3.cross(v3.sub(c, a), v3.sub(d, b)));
    const up = n[1] >= 0; if (!up) n = [-n[0], -n[1], -n[2]];
    const base = g.count;
    for (const p of [a, b, c, d]) g.vert(p, n, p[0], p[2]);
    if (up) g.quadI(base, base + 1, base + 2, base + 3); else g.quadI(base, base + 3, base + 2, base + 1);
  }
  g.solid = false;
}

/**
 * Hide leftover generic building slabs that the world still has inside a tower footprint
 * (mapped parts of the real bridge that survived its filter).
 */
export function clearTower(site: Site, F: Frame, t: number, r = 30) {
  const B = site.roads?.buildings;
  if (!B?.near || !B.setHidden) return;
  for (const b of B.near(_p.set(F.x(t, 0), 0, F.z(t, 0)), r)) {
    if (!b.footprint?.length) continue;
    if (b.footprint.every(([x, z]) => Math.abs(F.t(x, z) - t) < r && Math.abs(F.s(x, z)) < r + 10)) B.setHidden(b.id, true);
  }
}
