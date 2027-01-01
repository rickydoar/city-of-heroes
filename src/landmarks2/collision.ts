import * as THREE from 'three';
import type { RayHit, SurfaceKind } from '@/contracts';
import { Path, clamp } from './path';

/** Oriented box. */
export interface Solid { cx: number; cz: number; ux: number; uz: number; ht: number; hs: number; y0: number; y1: number; surf: SurfaceKind; walk: boolean }

export interface Deck {
  path: Path;
  /** walkable half width at station t (left = negative s side, right = positive) */
  left: (t: number) => number;
  right: (t: number) => number;
  /** structural depth below the surface */
  depth: (t: number) => number;
  /** extra height of raised sidewalks */
  lift?: (t: number, s: number) => number;
  rail: number;
  /** segment id per path sample, for collapse */
  seg: (t: number) => number;
  /** true where side rails are absent (open joins) */
  open?: (t: number, side: number) => boolean;
  maxHalf: number;
}

export interface Hole { x: number; y: number; z: number; r: number }

const CELL = 32;
const key = (i: number, j: number) => (i + 4096) * 8192 + (j + 4096);

export class Collision {
  decks: Deck[] = [];
  solids: Solid[] = [];
  holes: Hole[] = [];
  gone = new Set<number>();
  private grid = new Map<number, number[]>(); // encoded: deck<<16 | i
  private sgrid = new Map<number, number[]>();
  bounds = new THREE.Box3();

  private insert(g: Map<number, number[]>, x0: number, z0: number, x1: number, z1: number, v: number) {
    for (let i = Math.floor(x0 / CELL); i <= Math.floor(x1 / CELL); i++)
      for (let j = Math.floor(z0 / CELL); j <= Math.floor(z1 / CELL); j++) {
        const k = key(i, j); let a = g.get(k); if (!a) g.set(k, (a = [])); a.push(v);
      }
  }
  addDeck(d: Deck) {
    const di = this.decks.push(d) - 1, P = d.path, m = d.maxHalf + 2;
    for (let i = 0; i < P.n - 1; i++) {
      const x0 = Math.min(P.px[i], P.px[i + 1]) - m, x1 = Math.max(P.px[i], P.px[i + 1]) + m;
      const z0 = Math.min(P.pz[i], P.pz[i + 1]) - m, z1 = Math.max(P.pz[i], P.pz[i + 1]) + m;
      this.insert(this.grid, x0, z0, x1, z1, di * 65536 + i);
      this.bounds.expandByPoint(new THREE.Vector3(x0, P.py[i] - 15, z0)); this.bounds.expandByPoint(new THREE.Vector3(x1, P.py[i] + 5, z1));
    }
  }
  addSolid(s: Solid) {
    const i = this.solids.push(s) - 1;
    const ex = Math.abs(s.ux) * s.ht + Math.abs(s.uz) * s.hs, ez = Math.abs(s.uz) * s.ht + Math.abs(s.ux) * s.hs;
    this.insert(this.sgrid, s.cx - ex - 3, s.cz - ez - 3, s.cx + ex + 3, s.cz + ez + 3, i);
    this.bounds.expandByPoint(new THREE.Vector3(s.cx - ex, s.y0, s.cz - ez)); this.bounds.expandByPoint(new THREE.Vector3(s.cx + ex, s.y1, s.cz + ez));
  }

  /** For each deck near (x,z) find the closest station. Calls fn(deck, t, s, y). */
  each(x: number, z: number, fn: (d: Deck, t: number, s: number, y: number) => void) {
    const a = this.grid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (!a) return;
    let cur = -1, best = Infinity, bt = 0, bs = 0, beyond = false;
    const flush = () => { if (cur >= 0 && best < Infinity && !beyond) { const d = this.decks[cur]; fn(d, bt, bs, d.path.y(bt) + d.path.tilt(bt, bs)); } };
    for (let n = 0; n < a.length; n++) {
      const di = a[n] >>> 16, i = a[n] & 65535;
      if (di !== cur) { flush(); cur = di; best = Infinity; }
      const P = this.decks[di].path;
      const ax = P.px[i], az = P.pz[i], ex = P.px[i + 1] - ax, ez = P.pz[i + 1] - az, l2 = ex * ex + ez * ez;
      let u = ((x - ax) * ex + (z - az) * ez) / l2;
      const past = (u < -0.01 && i === 0) || (u > 1.01 && i === P.n - 2);
      u = clamp(u, 0, 1);
      const qx = x - ax - ex * u, qz = z - az - ez * u, d2 = qx * qx + qz * qz;
      if (d2 < best || (d2 === best && beyond)) { best = d2; beyond = past; bt = P.t0 + (i + u) * P.step; const l = Math.sqrt(l2); bs = (-qx * ez + qz * ex) / l; }
    }
    flush();
  }
  locate(x: number, z: number, y: number, slack = 0) {
    let out: { d: Deck; t: number; s: number; y: number } | null = null, bd = Infinity;
    this.each(x, z, (d, t, s, h) => {
      if (s < -d.left(t) - slack || s > d.right(t) + slack) return;
      const dy = Math.abs(y - h);
      if (dy < bd) { bd = dy; out = { d, t, s, y: h }; }
    });
    return out as { d: Deck; t: number; s: number; y: number } | null;
  }
  private intact(d: Deck, t: number, x: number, y: number, z: number) {
    if (this.gone.size && this.gone.has(d.seg(t))) return false;
    for (const h of this.holes) {
      const dx = x - h.x, dz = z - h.z, dy = (y - h.y) * 0.6;
      if (dx * dx + dy * dy + dz * dz < h.r * h.r) return false;
    }
    return true;
  }
  private inside(d: Deck, t: number, s: number) { return s >= -d.left(t) && s <= d.right(t); }

  floor(x: number, z: number, y: number): number | null {
    let best = -Infinity;
    const lim = y + 0.6;
    this.each(x, z, (d, t, s, h) => {
      if (!this.inside(d, t, s)) return;
      const f = h + (d.lift ? d.lift(t, s) : 0);
      if (f <= lim && f > best && this.intact(d, t, x, h, z)) best = f;
    });
    const a = this.sgrid.get(key(Math.floor(x / CELL), Math.floor(z / CELL)));
    if (a) for (const i of a) {
      const b = this.solids[i];
      if (!b.walk || b.y1 > lim || b.y1 <= best) continue;
      const dx = x - b.cx, dz = z - b.cz;
      if (Math.abs(dx * b.ux + dz * b.uz) <= b.ht && Math.abs(-dx * b.uz + dz * b.ux) <= b.hs) best = b.y1;
    }
    return best === -Infinity ? null : best;
  }

  collide(p: THREE.Vector3, r: number, h: number, out?: THREE.Vector3): boolean {
    let hitAny = false;
    const a = this.sgrid.get(key(Math.floor(p.x / CELL), Math.floor(p.z / CELL)));
    if (a) for (const i of a) {
      const b = this.solids[i];
      if (p.y >= b.y1 - 0.5 || p.y + h <= b.y0) continue;
      const dx = p.x - b.cx, dz = p.z - b.cz;
      const lt = dx * b.ux + dz * b.uz, ls = -dx * b.uz + dz * b.ux;
      const qt = clamp(lt, -b.ht, b.ht), qs = clamp(ls, -b.hs, b.hs);
      let nt = lt - qt, ns = ls - qs, push: number;
      const d = Math.hypot(nt, ns);
      if (d > r) continue;
      if (d > 1e-5) { nt /= d; ns /= d; push = r - d; }
      else {
        const pt = b.ht - Math.abs(lt), ps = b.hs - Math.abs(ls);
        if (pt < ps) { nt = Math.sign(lt) || 1; ns = 0; push = pt + r; } else { nt = 0; ns = Math.sign(ls) || 1; push = ps + r; }
      }
      const nx = nt * b.ux - ns * b.uz, nz = nt * b.uz + ns * b.ux;
      p.x += nx * push; p.z += nz * push; out?.set(nx, 0, nz); hitAny = true;
    }
    this.each(p.x, p.z, (d, t, s, y) => {
      const L = d.left(t), R = d.right(t), dep = d.depth(t);
      if (s < -L - r || s > R + r) return;
      if (p.y > y + d.rail || p.y + h < y - dep) return;
      if (!this.intact(d, t, p.x, y, p.z)) return;
      const [ux, uz] = d.path.dir(t);
      const side = s < (R - L) / 2 ? -1 : 1, edge = side < 0 ? L : R, o = s * side;
      const move = (k: number) => { p.x += -uz * k; p.z += ux * k; out?.set(-uz * Math.sign(k), 0, ux * Math.sign(k)); hitAny = true; };
      if (p.y >= y - 0.8) {
        // standing on the deck: rails keep you in; from outside they keep you out
        if (d.rail <= 0 || d.open?.(t, side)) return;
        if (o <= edge + 0.15) { if (o > edge - r) move(-side * (o - (edge - r))); }
        else move(side * (edge + 0.3 + r - o));
      } else if (p.y + h > y - dep) {
        // beside or under the structure
        if (o > edge - Math.min(3, edge * 0.5)) move(side * (edge + r - o));
        else if (p.y + h > y - dep && p.y < y - dep) { p.y = y - dep - h; out?.set(0, -1, 0); hitAny = true; }
      }
    });
    return hitAny;
  }

  raycast(o: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RayHit | null {
    const ray = this.ray.set(o, dir);
    if (!this.bounds.containsPoint(o) && !ray.intersectsBox(this.bounds)) return null;
    let best = maxDist, hit: RayHit | null = null;
    // march the grid, testing solids per cell and decks by sampling
    const seen = new Set<number>();
    let tStart = 0;
    if (!this.bounds.containsPoint(o)) { const e = ray.intersectBox(this.bounds, this.tmp); if (e) tStart = e.distanceTo(o); }
    const stepLen = 2;
    let prevT = tStart;
    for (let t = tStart; t <= best + CELL; t += CELL / 2) {
      const tt = Math.min(t, best);
      const cx = Math.floor((o.x + dir.x * tt) / CELL), cz = Math.floor((o.z + dir.z * tt) / CELL);
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const k = key(cx + i, cz + j);
        if (seen.has(k)) continue; seen.add(k);
        const a = this.sgrid.get(k);
        if (a) for (const si of a) {
          const b = this.solids[si];
          const r = this.rayBox(b, o, dir, best);
          if (r) { best = r.dist; hit = r; }
        }
      }
      // deck sampling over this interval
      const tEnd = Math.min(best, t + CELL / 2);
      const near = this.grid.has(key(cx, cz)) || this.grid.has(key(Math.floor((o.x + dir.x * tEnd) / CELL), Math.floor((o.z + dir.z * tEnd) / CELL)));
      if (near) {
        for (let u = prevT; u <= tEnd + stepLen; u += stepLen) {
          const uu = Math.min(u, best);
          const x = o.x + dir.x * uu, y = o.y + dir.y * uu, z = o.z + dir.z * uu;
          let found = false;
          this.each(x, z, (d, s_t, s, h) => {
            if (found || !this.inside(d, s_t, s)) return;
            const top = h + (d.lift ? d.lift(s_t, s) : 0), bot = h - Math.min(d.depth(s_t), 1.2);
            const y0 = o.y + dir.y * Math.max(0, uu - stepLen);
            const crossed = (y0 >= top && y <= top) || (y0 <= bot && y >= bot) || (y <= top && y >= bot);
            if (!crossed || !this.intact(d, s_t, x, h, z)) return;
            found = true;
            const above = y0 >= top - 0.01;
            let dist = uu;
            if (above && dir.y < -1e-4) dist = clamp((top - o.y) / dir.y, Math.max(0, uu - stepLen), uu);
            else if (y0 <= bot && dir.y > 1e-4) dist = clamp((bot - o.y) / dir.y, Math.max(0, uu - stepLen), uu);
            if (dist <= best) {
              best = dist;
              hit = { point: o.clone().addScaledVector(dir, dist), normal: new THREE.Vector3(0, above || y > h - 0.3 ? 1 : -1, 0), dist, surface: above ? 'asphalt' : 'metal' };
            }
          });
          if (found || uu >= best) break;
        }
      }
      prevT = tEnd;
      if (t >= best) break;
      if (t > tStart + 50 && !this.bounds.containsPoint(this.tmp.copy(o).addScaledVector(dir, t))) break;
    }
    return hit;
  }
  private ray = new THREE.Ray(); private tmp = new THREE.Vector3();

  private rayBox(b: Solid, o: THREE.Vector3, d: THREE.Vector3, max: number): RayHit | null {
    const dx = o.x - b.cx, dz = o.z - b.cz;
    const O = [dx * b.ux + dz * b.uz, o.y - (b.y0 + b.y1) / 2, -dx * b.uz + dz * b.ux];
    const D = [d.x * b.ux + d.z * b.uz, d.y, -d.x * b.uz + d.z * b.ux];
    const H = [b.ht, (b.y1 - b.y0) / 2, b.hs];
    let t0 = 0, t1 = max, ax = -1, sg = 0;
    for (let i = 0; i < 3; i++) {
      if (Math.abs(D[i]) < 1e-9) { if (Math.abs(O[i]) > H[i]) return null; continue; }
      let a = (-H[i] - O[i]) / D[i], c = (H[i] - O[i]) / D[i], s = -1;
      if (a > c) { [a, c] = [c, a]; s = 1; }
      if (a > t0) { t0 = a; ax = i; sg = s; }
      if (c < t1) t1 = c;
      if (t0 > t1) return null;
    }
    if (ax < 0) return null;
    const n = ax === 0 ? new THREE.Vector3(b.ux * sg, 0, b.uz * sg) : ax === 1 ? new THREE.Vector3(0, sg, 0) : new THREE.Vector3(-b.uz * sg, 0, b.ux * sg);
    return { point: o.clone().addScaledVector(d, t0), normal: n, dist: t0, surface: b.surf };
  }
}
