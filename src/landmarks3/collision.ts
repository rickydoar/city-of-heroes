import type { Collider } from './builder';

export interface Col extends Collider { c: number; s: number; r: number; top: number; on: boolean; rubble?: boolean }

export function prep(c: Collider): Col {
  const ext = Math.abs(c.sx) * c.hx + Math.abs(c.sz) * c.hz;
  return { ...c, c: Math.cos(c.rot), s: Math.sin(c.rot), r: c.shape === 'cyl' ? c.hx : Math.hypot(c.hx, c.hz), top: c.y1 + ext, on: true };
}
export function topAt(c: Col, lx: number, lz: number) {
  let y = c.y1 + c.sx * lx + c.sz * lz;
  if (c.gable) y -= c.gable * (c.shape === 'cyl' ? Math.hypot(lx, lz) : Math.abs(lx));
  return y;
}

const CELL = 16;
/** Static collider set in landmark-local space with a uniform grid. */
export class ColliderSet {
  cols: Col[] = [];
  grid = new Map<number, Col[]>();
  minX = Infinity; maxX = -Infinity; minZ = Infinity; maxZ = -Infinity; maxY = -Infinity; minY = Infinity;
  private stamp = 0; private seen = new Map<Col, number>();

  constructor(list: Collider[]) { for (const c of list) this.add(c); }
  private key(i: number, j: number) { return (i + 2048) * 4096 + (j + 2048); }
  add(c: Collider, rubble = false) {
    const k = prep(c); k.rubble = rubble; this.cols.push(k);
    for (let i = Math.floor((k.cx - k.r) / CELL); i <= Math.floor((k.cx + k.r) / CELL); i++)
      for (let j = Math.floor((k.cz - k.r) / CELL); j <= Math.floor((k.cz + k.r) / CELL); j++) {
        const key = this.key(i, j); let a = this.grid.get(key); if (!a) this.grid.set(key, (a = [])); a.push(k);
      }
    this.minX = Math.min(this.minX, k.cx - k.r); this.maxX = Math.max(this.maxX, k.cx + k.r);
    this.minZ = Math.min(this.minZ, k.cz - k.r); this.maxZ = Math.max(this.maxZ, k.cz + k.r);
    this.maxY = Math.max(this.maxY, k.top); this.minY = Math.min(this.minY, k.y0);
    return k;
  }
  clearRubble() {
    if (!this.cols.some((c) => c.rubble)) return;
    this.cols = this.cols.filter((c) => !c.rubble);
    for (const [k, a] of this.grid) this.grid.set(k, a.filter((c) => !c.rubble));
  }
  cell(x: number, z: number) { return this.grid.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL))); }

  floor(x: number, z: number, y: number): number | null {
    const a = this.cell(x, z); if (!a) return null;
    let best: number | null = null;
    for (const c of a) {
      if (!c.on || !c.walk) continue;
      const dx = x - c.cx, dz = z - c.cz, lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
      if (c.shape === 'cyl' ? lx * lx + lz * lz > c.hx * c.hx : Math.abs(lx) > c.hx || Math.abs(lz) > c.hz) continue;
      const t = topAt(c, lx, lz);
      if (t <= y && (best === null || t > best)) best = t;
    }
    return best;
  }

  /** p is mutated (local coords). */
  collide(p: { x: number; y: number; z: number }, rad: number, h: number, n: { x: number; y: number; z: number } | null) {
    let hit = false;
    const STEP = 0.5;
    const i0 = Math.floor((p.x - rad) / CELL), i1 = Math.floor((p.x + rad) / CELL), j0 = Math.floor((p.z - rad) / CELL), j1 = Math.floor((p.z + rad) / CELL);
    const multi = i0 !== i1 || j0 !== j1; if (multi) this.stamp++;
    for (let i = i0; i <= i1; i++) for (let j = j0; j <= j1; j++) {
      const a = this.grid.get(this.key(i, j)); if (!a) continue;
      for (const c of a) {
        if (!c.on || !c.solid) continue;
        if (multi) { if (this.seen.get(c) === this.stamp) continue; this.seen.set(c, this.stamp); }
        if (p.y >= c.top || p.y + h <= c.y0) continue;
        const dx = p.x - c.cx, dz = p.z - c.cz;
        if (Math.abs(dx) > c.r + rad || Math.abs(dz) > c.r + rad) continue;
        const lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
        let nx = 0, nz = 0, pen = 0, qx = lx, qz = lz;
        if (c.shape === 'cyl') {
          const d = Math.hypot(lx, lz); if (d >= c.hx + rad) continue;
          nx = d > 1e-5 ? lx / d : 1; nz = d > 1e-5 ? lz / d : 0; pen = c.hx + rad - d;
          if (d > c.hx) { qx = nx * c.hx; qz = nz * c.hx; }
        } else {
          qx = Math.max(-c.hx, Math.min(c.hx, lx)); qz = Math.max(-c.hz, Math.min(c.hz, lz));
          const ox = lx - qx, oz = lz - qz, d2 = ox * ox + oz * oz;
          if (d2 >= rad * rad) continue;
          if (d2 > 1e-10) { const d = Math.sqrt(d2); nx = ox / d; nz = oz / d; pen = rad - d; }
          else {
            const px = c.hx - Math.abs(lx), pz = c.hz - Math.abs(lz);
            if (px < pz) { nx = lx < 0 ? -1 : 1; pen = px + rad; } else { nz = lz < 0 ? -1 : 1; pen = pz + rad; }
          }
        }
        const top = topAt(c, qx, qz);
        if (p.y >= top) continue;
        if (c.walk && top - p.y <= STEP) { p.y = top; if (n) { n.x = 0; n.y = 1; n.z = 0; } hit = true; continue; }
        if (p.y + h - c.y0 < 0.4 && p.y < c.y0) { p.y = c.y0 - h; if (n) { n.x = 0; n.y = -1; n.z = 0; } hit = true; continue; }
        const wx = nx * c.c + nz * c.s, wz = -nx * c.s + nz * c.c;
        p.x += wx * pen; p.z += wz * pen;
        if (n) { n.x = wx; n.y = 0; n.z = wz; }
        hit = true;
      }
    }
    return hit;
  }

  /** Distance from a point to the nearest enabled collider of interest; calls fn per collider within r. */
  near(x: number, y: number, z: number, r: number, fn: (c: Col, d: number) => void) {
    this.stamp++;
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++) for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
      const a = this.grid.get(this.key(i, j)); if (!a) continue;
      for (const c of a) {
        if (!c.on || this.seen.get(c) === this.stamp) continue; this.seen.set(c, this.stamp);
        const dx = x - c.cx, dz = z - c.cz, lx = dx * c.c - dz * c.s, lz = dx * c.s + dz * c.c;
        let dh: number;
        if (c.shape === 'cyl') dh = Math.max(0, Math.hypot(lx, lz) - c.hx);
        else dh = Math.hypot(Math.max(0, Math.abs(lx) - c.hx), Math.max(0, Math.abs(lz) - c.hz));
        const top = topAt(c, Math.max(-c.hx, Math.min(c.hx, lx)), Math.max(-c.hz, Math.min(c.hz, lz)));
        const dv = Math.max(0, y - top, c.y0 - y);
        const d = Math.hypot(dh, dv);
        if (d <= r) fn(c, d);
      }
    }
  }

  raycast(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxD: number, out: { t: number; nx: number; ny: number; nz: number; c: Col | null }) {
    // clip to bounds
    let t0 = 0, t1 = maxD;
    const clip = (o: number, d: number, a: number, b: number) => {
      if (Math.abs(d) < 1e-9) return o >= a && o <= b;
      let ta = (a - o) / d, tb = (b - o) / d; if (ta > tb) [ta, tb] = [tb, ta];
      t0 = Math.max(t0, ta); t1 = Math.min(t1, tb); return t0 <= t1;
    };
    if (!this.cols.length || !clip(ox, dx, this.minX, this.maxX) || !clip(oy, dy, this.minY, this.maxY) || !clip(oz, dz, this.minZ, this.maxZ)) return false;
    this.stamp++;
    let found = false, best = maxD;
    const hl = Math.hypot(dx, dz), step = CELL * 0.5;
    const span = (t1 - t0) * hl, n = Math.ceil(span / step);
    let lastI = NaN, lastJ = NaN;
    for (let k = 0; k <= n; k++) {
      const t = Math.min(t1, t0 + (hl > 1e-6 ? (k * step) / hl : 0));
      if (found && t > best + CELL * 1.5 / Math.max(hl, 1e-3)) break;
      const ci = Math.floor((ox + dx * t) / CELL), cj = Math.floor((oz + dz * t) / CELL);
      if (ci === lastI && cj === lastJ) continue; lastI = ci; lastJ = cj;
      for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
        const a = this.grid.get(this.key(i, j)); if (!a) continue;
        for (const c of a) {
          if (!c.on || this.seen.get(c) === this.stamp) continue; this.seen.set(c, this.stamp);
          if (rayCol(c, ox, oy, oz, dx, dy, dz, best, out)) { best = out.t; found = true; }
        }
      }
    }
    return found;
  }
}

function rayCol(c: Col, ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, maxD: number, out: { t: number; nx: number; ny: number; nz: number; c: Col | null }) {
  const rx = ox - c.cx, rz = oz - c.cz;
  const lx = rx * c.c - rz * c.s, lz = rx * c.s + rz * c.c, vx = dx * c.c - dz * c.s, vz = dx * c.s + dz * c.c;
  let t0 = -Infinity, t1 = maxD, nx = 0, ny = 0, nz = 0;
  // plane: inside when n.p <= d
  const plane = (a: number, b: number, e: number, d: number) => {
    const num = d - (a * lx + b * oy + e * lz), den = a * vx + b * dy + e * vz;
    if (Math.abs(den) < 1e-9) return num >= 0;
    const t = num / den;
    if (den < 0) { if (t > t0) { t0 = t; nx = a; ny = b; nz = e; } } else if (t < t1) t1 = t;
    return t0 <= t1;
  };
  if (c.shape === 'cyl') {
    const A = vx * vx + vz * vz, B = lx * vx + lz * vz, C = lx * lx + lz * lz - c.hx * c.hx;
    if (A < 1e-12) { if (C > 0) return false; }
    else {
      const disc = B * B - A * C; if (disc < 0) return false;
      const sq = Math.sqrt(disc); t0 = (-B - sq) / A; t1 = Math.min(t1, (-B + sq) / A);
      if (t0 > t1) return false;
      nx = (lx + vx * t0) / c.hx; nz = (lz + vz * t0) / c.hx;
    }
    if (c.gable) {
      // cone approximated by sampling the entry against the dome profile
      if (!plane(0, -1, 0, -c.y0) || !plane(0, 1, 0, c.y1)) return false;
      let t = Math.max(t0, 0); const st = Math.max(0.25, (t1 - t) / 24); let hitT = -1;
      for (; t <= t1 + 1e-6; t += st) { if (oy + dy * t <= topAt(c, lx + vx * t, lz + vz * t)) { hitT = t; break; } }
      if (hitT < 0) return false;
      if (hitT > t0) { const px = lx + vx * hitT, pz = lz + vz * hitT, l = Math.hypot(px, pz) || 1; nx = px / l * c.gable; ny = 1; nz = pz / l * c.gable; }
      t0 = hitT;
    } else if (!plane(0, -1, 0, -c.y0) || !plane(-c.sx, 1, -c.sz, c.y1)) return false;
  } else {
    if (!plane(1, 0, 0, c.hx) || !plane(-1, 0, 0, c.hx) || !plane(0, 0, 1, c.hz) || !plane(0, 0, -1, c.hz) || !plane(0, -1, 0, -c.y0)) return false;
    if (c.gable) { if (!plane(c.gable - c.sx, 1, -c.sz, c.y1) || !plane(-c.gable - c.sx, 1, -c.sz, c.y1)) return false; }
    else if (!plane(-c.sx, 1, -c.sz, c.y1)) return false;
  }
  if (t0 < 0 || t0 >= maxD) return false;
  const l = Math.hypot(nx, ny, nz) || 1; nx /= l; ny /= l; nz /= l;
  out.t = t0; out.nx = nx * c.c + nz * c.s; out.ny = ny; out.nz = -nx * c.s + nz * c.c; out.c = c;
  return true;
}
