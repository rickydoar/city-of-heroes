import { clamp, R, rr } from './config';
import { baseSdf, type Wound } from './field';
import { inRing, nearest, ringArea, type Ring } from './geo';
import { edgesOf, type Edge, type Massing, type Tier } from './shape';

/**
 * Placement and limits for holes in buildings that always stay standing.
 * Holes keep clear of corners and the roofline, never pass through the far wall,
 * and stop growing once a floor or the building has lost its share.
 */

/** Limits on how much of a building holes may open. */
export const HOLE_LIMITS = {
  /** Most holes in one building; the remaining wound slots hold surface marks. */
  count: 12,
  /** Largest nominal radius from one blow, and after repeated blows. */
  single: 5.5, grown: 7,
  /** Share of one floor's wall length and floor area that may be opened. */
  floorWall: 0.4, floorArea: 0.3,
  /** Share of the whole facade that may be opened. */
  facade: 0.3,
  /** Share of the wall around a hole that may be opened. */
  local: 0.5,
  /** Least intact wall between two holes, metres. */
  gap: 1.2,
};

/** A straight run of wall, joining nearly collinear edges. */
interface Run { ax: number; az: number; tx: number; tz: number; nx: number; nz: number; len: number; tier: Tier }

export interface Hole {
  w: Wound;
  /** Nominal radius. */
  size: number;
  roof: boolean;
  run: Run | null;
  /** Centre along the run and height, or roof position in (u, v). */
  u: number; v: number;
  /** Half extents on the surface and depth into the building. */
  hw: number; hh: number; depth: number;
  top: number;
  along?: number; deep?: number; inset?: number;
  /** Random proportions in 0..1. */
  k: [number, number, number, number];
  look: { type: number; halo: number; glass: number; born: number };
}

export type Shape = (r: number, y: number, roof: boolean, k: [number, number, number, number]) => { along: number; tall: number; cy: number; rad: number; deep: number };
type Look = Hole['look'];
type Seed = Pick<Hole, 'k' | 'look'>;

/** Nominal radius for a blow, compressed at the top so the heaviest blows still read as holes. */
export function holeRadius(r: number) {
  return r <= 3 ? r : Math.min(HOLE_LIMITS.single, 3 + (r - 3) * 0.25);
}

export class Holes {
  list: Hole[] = [];
  private runs = new Map<Tier, { runs: Run[]; of: Run[]; off: number[]; per: number; area: number }>();
  private facade = 0;
  private width: number;

  constructor(private m: Massing, private shape: Shape) {
    this.width = Math.min(m.maxX - m.minX, m.maxZ - m.minZ);
    for (const t of m.tiers) {
      const E = edgesOf(t.ring), n = E.length;
      const same = (a: Edge, b: Edge) => a.tx * b.tx + a.tz * b.tz > 0.94;
      let s = 0;
      while (s < n && same(E[(s + n - 1) % n], E[s])) s++;
      if (s === n) s = 0;
      const runs: Run[] = [], of: Run[] = new Array(n), off: number[] = new Array(n);
      let cur: Run | null = null, per = 0;
      for (let k = 0; k < n; k++) {
        const i = (s + k) % n, e = E[i], prev = E[(i + n - 1) % n];
        if (!cur || !same(prev, e) || cur.tx * e.tx + cur.tz * e.tz < 0.9) {
          cur = { ax: e.ax, az: e.az, tx: e.tx, tz: e.tz, nx: e.nx, nz: e.nz, len: 0, tier: t };
          runs.push(cur);
        }
        off[i] = cur.len; of[i] = cur; cur.len += e.len; per += e.len;
      }
      this.runs.set(t, { runs, of, off, per, area: Math.max(4, -ringArea(t.ring)) });
      this.facade += per * Math.max(1, t.y1 - t.y0);
    }
  }

  private tier(y: number) { return this.m.tierAt(clamp(y, this.m.bottom, this.m.height - 0.01)); }

  /** Distance from a wall point inward to the far side. */
  private thickness(ring: Ring, x: number, z: number, dx: number, dz: number) {
    let best = Infinity;
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i], b = ring[(i + 1) % ring.length], ex = b[0] - a[0], ez = b[1] - a[1];
      const den = dx * ez - dz * ex; if (Math.abs(den) < 1e-9) continue;
      const rx = a[0] - x, rz = a[1] - z, t = (rx * ez - rz * ex) / den, u = (rx * dz - rz * dx) / den;
      if (t > 0.5 && u >= 0 && u <= 1 && t < best) best = t;
    }
    return Number.isFinite(best) ? best : this.width;
  }

  /** Point on the surface at the centre of a hole, and the outward normal. */
  anchor(h: Hole): [number, number, number, number, number, number] {
    if (!h.run) return [h.u, h.top, h.v, 0, 1, 0];
    const r = h.run;
    return [r.ax + r.tx * h.u, h.v, r.az + r.tz * h.u, r.nx, 0, r.nz];
  }

  /** Build a hole of nominal size `size` near a surface point, fitted inside its wall. */
  private make(x: number, y: number, z: number, roof: boolean, size: number, seed: Seed): Hole | null {
    const m = this.m;
    size = Math.min(size, HOLE_LIMITS.single);
    if (roof) {
      const top = m.roofAt(x, z);
      if (top === -Infinity) return null;
      const t = this.tier(top - 0.1), span = Math.sqrt(this.runs.get(t)!.area);
      size = Math.min(size, Math.max(1, span * 0.2));
      const S = this.shape(size, top, true, seed.k);
      return this.fitRoof({ ...seed, size, roof, run: null, u: x, v: z, top, hw: 0, hh: 0, depth: 0, w: this.wound(seed.look) }, S.rad, S.along, size * 0.35 + S.rad);
    }
    const t = this.tier(y), info = this.runs.get(t)!;
    const nr = nearest(t.ring, x, z), run = info.of[nr.e], H = t.y1 - t.y0;
    size = Math.min(size, Math.max(0.9, Math.max(run.len, H) * 0.22));
    const S = this.shape(size, y, false, seed.k);
    const u = info.off[nr.e] + nr.t * edgeLen(t.ring, nr.e);
    return this.fitWall({ ...seed, size, roof, run, u, v: S.cy, top: t.y1, hw: 0, hh: 0, depth: 0, w: this.wound(seed.look) }, S.rad, S.along, S.tall, S.deep, size * 0.35, 1);
  }

  private wound(L: Look): Wound {
    return { x: 0, y: 0, z: 0, r: 1, ex: 0, ey: 0, ez: 0, amp: 0.5, type: L.type, born: L.born, halo: L.halo, cut: true, glass: L.glass };
  }
  private amp(size: number, rad: number) { return clamp(Math.min(size * 0.4, rad * 0.75), 0.35, 2.2); }

  private fitRoof(h: Hole, rad: number, along: number, depth: number): Hole {
    const t = this.tier(h.top - 0.1), span = Math.sqrt(this.runs.get(t)!.area);
    const lim = Math.max(1, span * 0.28);
    rad = Math.min(rad, lim); along = Math.min(along, lim - rad);
    const amp = this.amp(h.size, rad), hw = rad + along, margin = clamp(span * 0.08, 0.8, 2.5) + amp * 0.6;
    // Slide inward off the parapet.
    let px = h.u, pz = h.v;
    for (let i = 0; i < 4; i++) {
      const nr = nearest(t.ring, px, pz), need = Math.abs(nr.nx) * hw + Math.abs(nr.nz) * rad + margin;
      if (nr.d >= need) break;
      const qx = px - nr.nx * (need - nr.d), qz = pz - nr.nz * (need - nr.d);
      if (!inRing(t.ring, qx, qz)) break;
      px = qx; pz = qz;
    }
    depth = Math.min(depth, Math.max(1.5, (h.top - t.y0) * 0.35));
    Object.assign(h.w, { x: px, y: h.top - depth + rad, z: pz, r: rad, ex: along, ey: 0, ez: 0, amp });
    return Object.assign(h, { u: px, v: pz, hw, hh: rad, depth });
  }

  private fitWall(h: Hole, rad: number, along: number, tall: number, deep: number, inset: number, share: number): Hole {
    const m = this.m, run = h.run!, t = run.tier, H = t.y1 - t.y0;
    const maxW = Math.max(0.7, Math.min(run.len * 0.2 * share, 7.5));
    const maxH = Math.max(0.7, Math.min(H * 0.2 * share, 5.5));
    rad = Math.min(rad, maxW, maxH);
    along = clamp(along, 0, maxW - rad); tall = clamp(tall, 0, maxH - rad);
    const amp = this.amp(h.size, rad);
    const ax = Math.abs(run.nx), az = Math.abs(run.nz);
    // On diagonal walls an axis-aligned box would dig too deep, so keep it rounder.
    const skew = Math.min(ax, az) > 0.25 ? 0.6 : 1;
    const hw = rad + along * skew, hh = rad + tall;
    const margin = clamp(run.len * 0.08, 0.8, 2.5) + amp * 0.7, lip = clamp(H * 0.1, 1, 2.2) + amp * 0.8;
    const lo = Math.min(run.len / 2, hw + margin), u = clamp(h.u, lo, run.len - lo);
    let cy = Math.max(h.v, t.y0 + hh * 0.6);
    const hi = t.y1 - lip - hh;
    if (cy > hi) cy = Math.max(hi, t.y0 + Math.min(hh, H * 0.4));
    if (t !== m.tiers[0] || m.bottom > 0) cy = Math.max(cy, Math.min(t.y0 + lip + hh, (t.y0 + t.y1) / 2));

    const px = run.ax + run.tx * u, pz = run.az + run.tz * u;
    const thick = this.thickness(t.ring, px, pz, -run.nx, -run.nz);
    const maxD = Math.max(1.2, Math.min(thick * 0.4, 6));
    if (inset + rad + deep > maxD) {
      deep = Math.max(0, maxD - inset - rad);
      inset = Math.max(0, maxD - rad - deep);
    }
    Object.assign(h.w, { x: px - run.nx * inset, y: cy, z: pz - run.nz * inset, r: rad, ex: (az * along + ax * deep) * skew, ey: tall, ez: (ax * along + az * deep) * skew, amp });
    return Object.assign(h, { u, v: cy, hw, hh, depth: inset + rad + deep * skew, along, deep, inset });
  }

  private area(h: Hole) { return h.roof ? 0 : 4 * h.hw * h.hh * 0.9; }

  /** Clear distance between two holes. */
  private gap(a: Hole, b: Hole) {
    if (a.run && a.run === b.run) {
      const du = Math.abs(a.u - b.u) - a.hw - b.hw, dv = Math.abs(a.v - b.v) - a.hh - b.hh;
      return du > 0 && dv > 0 ? Math.hypot(du, dv) : Math.max(du, dv);
    }
    if (a.roof && b.roof && Math.abs(a.top - b.top) < 1) {
      const du = Math.abs(a.u - b.u) - a.hw - b.hw, dv = Math.abs(a.v - b.v) - a.hh - b.hh;
      return du > 0 && dv > 0 ? Math.hypot(du, dv) : Math.max(du, dv);
    }
    return baseSdf(a.w, b.w.x, b.w.y, b.w.z) - (b.w.r + (b.w.ex + b.w.ey + b.w.ez) / 3);
  }

  /** Intact wall to leave between two holes, allowing for their jagged edges. */
  private room(a: Hole, b: Hole) { return HOLE_LIMITS.gap + (a.w.amp + b.w.amp) * 0.5; }

  private clear(h: Hole, skip?: Hole, extra = 0) {
    return this.list.every((o) => o === skip || this.gap(h, o) >= this.room(h, o) + extra);
  }

  /** Whether the building can take this hole and still look sound. */
  private fits(h: Hole, skip?: Hole) {
    const others = skip ? this.list.filter((o) => o !== skip) : this.list;
    if (!others.length) return true;
    if (others.length >= HOLE_LIMITS.count) return false;
    const m = this.m, all = [...others, h];
    let open = 0;
    for (const o of all) open += this.area(o);
    if (!h.roof && open > this.facade * HOLE_LIMITS.facade) return false;

    const y0 = h.w.y - h.w.ey - h.w.r, y1 = h.w.y + h.w.ey + h.w.r;
    for (let f = m.floorAt(y0); f <= m.floorAt(y1); f++) {
      const y = (m.levels[f] + m.levels[f + 1]) / 2, t = this.tier(y), info = this.runs.get(t)!;
      let wall = 0, floor = 0;
      for (const o of all) {
        const dy = Math.abs(y - o.w.y) - o.w.ey;
        if (dy >= o.w.r) continue;
        const k = dy <= 0 ? 1 : Math.sqrt(1 - (dy / o.w.r) ** 2);
        if (o.roof) floor += 4 * o.hw * o.hh * k * 0.85;
        else { wall += 2 * o.hw * k; floor += 2 * o.hw * o.depth * k * 0.85; }
      }
      if ((!h.roof && wall > info.per * HOLE_LIMITS.floorWall) || floor > info.area * HOLE_LIMITS.floorArea) return false;
    }

    if (h.run) {
      // Keep any one stretch of wall mostly intact.
      const R2 = Math.max(12, h.hw * 2.5), V2 = Math.max(8, h.hh * 2.5);
      const u0 = Math.max(0, h.u - R2), u1 = Math.min(h.run.len, h.u + R2);
      const v0 = Math.max(h.run.tier.y0, h.v - V2), v1 = Math.min(h.run.tier.y1, h.v + V2);
      let a = 0;
      for (const o of all) {
        if (o.run !== h.run) continue;
        const du = Math.min(u1, o.u + o.hw) - Math.max(u0, o.u - o.hw), dv = Math.min(v1, o.v + o.hh) - Math.max(v0, o.v - o.hh);
        if (du > 0 && dv > 0) a += du * dv * 0.9;
      }
      if (a > (u1 - u0) * (v1 - v0) * HOLE_LIMITS.local) return false;
    }
    return true;
  }

  private fresh(look: Look): Seed { return { k: [R(), R(), R(), R()], look }; }

  /** The hole a surface point falls in or beside. */
  near(x: number, y: number, z: number, reach = 0.8) {
    let best: Hole | null = null, bd = reach;
    for (const h of this.list) {
      const d = baseSdf(h.w, x, y, z);
      if (d < bd) { bd = d; best = h; }
    }
    return best;
  }

  /** Try a new hole at a point, shrinking it a little if the budget is tight. */
  private place(x: number, y: number, z: number, roof: boolean, size: number, look: Look, minScale = 0.6, extra = 0): Hole | null {
    const like = this.fresh(look);
    for (let s = 1; s >= minScale - 1e-6; s -= 0.2) {
      const h = this.make(x, y, z, roof, Math.max(0.9, size * s), like);
      if (!h) return null;
      if (this.clear(h, undefined, extra) && this.fits(h)) { this.list.push(h); return h; }
    }
    return null;
  }

  /** Enlarge a hole in place, keeping its shape. Returns false when it is at its limit. */
  grow(h: Hole, size: number, look: Look) {
    const target = Math.min(HOLE_LIMITS.grown, Math.max(size, h.size * 1.25 + 0.3));
    const L = { ...look, halo: Math.max(look.halo, h.look.halo), glass: Math.max(look.glass, h.look.glass) };
    for (const f of [1, 0.5]) {
      const t = h.size + (target - h.size) * f, k = t / h.size;
      if (k < 1.06) break;
      const c: Hole = { ...h, size: t, look: L, w: this.wound(L) };
      const rad = h.w.r * Math.min(k, 1.15);
      const g = h.roof ? this.fitRoof(c, rad, h.hw * k - rad, h.depth * k)
        : this.fitWall(c, rad, h.hw * k - rad, h.hh * k - rad, h.deep ?? 0, (h.inset ?? 0) * k, 1.3);
      if (g.hw * g.hh < h.hw * h.hh * 1.08 || !this.clear(g, h) || !this.fits(g, h)) continue;
      Object.assign(h.w, g.w);
      Object.assign(h, { ...g, w: h.w });
      return true;
    }
    return false;
  }

  /** Open another hole beside an existing one, leaving wall between them. */
  beside(h: Hole, size: number, look: Look, extra = 0): Hole | null {
    if (this.list.length >= HOLE_LIMITS.count) return null;
    const [x, y, z] = this.anchor(h);
    const probe = this.make(x, y, z, h.roof, size, this.fresh(look));
    if (!probe) return null;
    const start = R() * 6.283;
    const room = this.room(h, probe) + extra;
    for (const [ring, scale] of [[1, 1], [1.6, 1], [1, 0.65], [2.2, 0.8]]) {
      for (let i = 0; i < 8; i++) {
        const a = start + i * 2.4 + ring;
        const du = Math.cos(a) * (h.hw + probe.hw * scale + room + rr(0.5, 2)) * ring * 1.15;
        const dv = Math.sin(a) * (h.hh + probe.hh * scale + room + rr(0.5, 2)) * ring * 1.15;
        let c: Hole | null;
        if (!h.run) c = this.place(x + du, y, z + dv, true, size * scale, look, 1, extra);
        else {
          const r = h.run, u = h.u + du, v = h.v + dv;
          if (u < probe.hw * 0.5 || u > r.len - probe.hw * 0.5 || v < r.tier.y0 + 0.5 || v > r.tier.y1 - probe.hh * scale) continue;
          c = this.place(r.ax + r.tx * u, v, r.az + r.tz * u, false, size * scale, look, 1, extra);
        }
        if (c) return c;
      }
    }
    return null;
  }

  /**
   * Apply a blow at a surface point. `grow` is false for blows that come too soon after the last.
   * Returns the hole opened or enlarged, and whether it was enlarged.
   */
  strike(x: number, y: number, z: number, roof: boolean, size: number, look: Look, mayGrow = true): { hole: Hole; grew: boolean } | null {
    const like = this.fresh(look);
    const probe = this.make(x, y, z, roof, size, like);
    if (!probe) return null;
    let hit = this.near(x, y, z);
    if (!hit) {
      let bd = 0;
      for (const o of this.list) { const d = this.gap(probe, o) - this.room(probe, o); if (d < bd) { bd = d; hit = o; } }
    }
    if (hit) {
      if (!mayGrow) return null;
      if (this.grow(hit, size, look)) return { hole: hit, grew: true };
      const b = this.beside(hit, size * rr(0.75, 0.95), look);
      return b ? { hole: b, grew: false } : null;
    }
    if (this.fits(probe)) { this.list.push(probe); return { hole: probe, grew: false }; }
    const p = this.place(x, y, z, roof, size * 0.8, look, 0.6);
    return p ? { hole: p, grew: false } : null;
  }
}

function edgeLen(r: Ring, i: number) {
  const a = r[i], b = r[(i + 1) % r.length];
  return Math.hypot(b[0] - a[0], b[1] - a[1]);
}
