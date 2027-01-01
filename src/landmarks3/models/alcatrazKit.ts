// Shared helpers for the Alcatraz model. Wall parts use the kit wall frame: x along the wall, y up, +z outward.
import { type Builder, type Surf, type P2, type V3, obb, area, inPoly, rng } from '../builder';
import { S, shade, holedWall, lamp, type Hole } from '../kit';

export const DEEP = 6; // foundation depth below the lowest sampled ground

export const C = {
  prison: 0xd8c2a2, prisonTrim: 0xdcc8aa, base: 0xc6b49a, found: 0x8a8276,
  roof: 0xc4c4c0, iron: 0x34322f, frame: 0x5d6a66, yard: 0xb0a48c,
};

export const conc = (color: number, o: Partial<Surf> = {}): Surf => S('worn', color, { wear: 0.6, scale: 1.6, ...o });
export const smooth = (color: number, o: Partial<Surf> = {}): Surf => S('paint', color, { wear: 0.55, scale: 2.5, ...o });
export const FOUND = S('worn', C.found, { wear: 0.75, scale: 2.2 });
export const STEEL = S('metal', C.iron, { wear: 0.6, rough: 0.6 });
export const RUST = S('rust', 0xd8c8c0, { wear: 0.6 });
export const GLASS_DARK = S('metal', 0x2c3134, { rough: 0.25, wear: 0.2, glow: 0 });

// Window seeds whose shader hash keeps the room dark (or lit) and free of blinds.
const DARK = [0, 1, 5, 6, 7, 8, 10, 11, 12, 13, 25, 30, 32, 42, 43, 54, 61];
const LIT = [15, 39, 53, 56];

export function glass(b: Builder, x0: number, y0: number, x1: number, y1: number, z = 0, lit = false, ao = 0.7) {
  const l = lit ? LIT : DARK;
  b.with({ kind: 'window', aux: (2 << 6) | l[Math.floor(b.rand() * l.length)], ao }, () => b.panel(x0, y0, x1, y1, z, 'unit'));
}

export function reveal(b: Builder, x0: number, y0: number, x1: number, y1: number, d: number, z = 0) {
  const k = z - d;
  b.quad([x0, y0, z], [x0, y0, k], [x0, y1, k], [x0, y1, z], undefined, [0.9, 0.6, 0.5, 0.8]);
  b.quad([x1, y0, k], [x1, y0, z], [x1, y1, z], [x1, y1, k], undefined, [0.6, 0.9, 0.8, 0.5]);
  b.quad([x0, y1, z], [x0, y1, k], [x1, y1, k], [x1, y1, z], undefined, [0.7, 0.45, 0.45, 0.7]);
  b.quad([x0, y0, k], [x0, y0, z], [x1, y0, z], [x1, y0, k], undefined, [0.7, 1, 1, 0.7]);
}

export interface Win { d?: number; cols?: number; rows?: number; frame?: Surf; bars?: boolean; lit?: boolean; sill?: Surf | null; wall?: Surf; broken?: number; milk?: number; z?: number; fw?: number; grid?: number }

/** Recessed steel-sash window. The caller cuts the hole. */
export function win(b: Builder, [x0, y0, x1, y1]: Hole, o: Win = {}) {
  const z = o.z ?? 0, w = x1 - x0, h = y1 - y0;
  if (b.lo) { glass(b, x0, y0, x1, y1, z + 0.06, o.lit); return; }
  const d = o.d ?? 0.45, k = z - d, fw = o.fw ?? 0.06;
  const frame = o.frame ?? S('metal', C.frame, { wear: 0.6, rough: 0.55 });
  if (o.wall) b.with(o.wall, () => reveal(b, x0, y0, x1, y1, d, z)); else reveal(b, x0, y0, x1, y1, d, z);
  const cols = o.cols ?? 2, rows = o.rows ?? 3;
  glass(b, x0, y0, x1, y1, k, o.lit);
  if (b.hi) {
    if ((o.milk || o.broken) && !o.lit) {
      const cw = w / cols, ch = h / rows;
      for (let i = 0; i < cols; i++) for (let j = 0; j < rows; j++) {
        const r = b.rand();
        if (r < (o.milk ?? 0)) b.with(S('paint', shade(0x8f9896, 0.75 + b.rand() * 0.35), { rough: 0.3, wear: 0.4, ao: 0.8, glow: 0 }), () => b.panel(x0 + i * cw, y0 + j * ch, x0 + (i + 1) * cw, y0 + (j + 1) * ch, k + 0.01));
        else if (r > 1 - (o.broken ?? 0)) b.with(S('paint', 0x0c0c0c, { rough: 1, ao: 0.3, glow: 0 }), () => b.panel(x0 + i * cw, y0 + j * ch, x0 + (i + 1) * cw, y0 + (j + 1) * ch, k + 0.01));
      }
    }
    b.with(frame, () => {
      b.aabb(x0, y0, k, x1, y0 + fw, k + 0.07, 'kb'); b.aabb(x0, y1 - fw, k, x1, y1, k + 0.07, 'kt');
      b.aabb(x0, y0, k, x0 + fw, y1, k + 0.07, 'kl'); b.aabb(x1 - fw, y0, k, x1, y1, k + 0.07, 'kr');
      for (let i = 1; i < cols; i++) { const x = x0 + w * i / cols; b.aabb(x - fw * 0.35, y0, k, x + fw * 0.35, y1, k + 0.05, 'kbt'); }
      for (let j = 1; j < rows; j++) { const y = y0 + h * j / rows; b.aabb(x0, y - fw * 0.35, k, x1, y + fw * 0.35, k + 0.05, 'klr'); }
    });
    if (o.bars) b.with(STEEL, () => {
      const n = Math.max(2, Math.round(w / 0.2)), bz = k + Math.min(0.16, d * 0.6);
      for (let i = 1; i < n; i++) { const x = x0 + w * i / n; b.aabb(x - 0.018, y0, bz, x + 0.018, y1, bz + 0.036, 'bt'); }
      const m = Math.max(1, Math.round(h / 0.9));
      for (let j = 1; j <= m; j++) { const y = y0 + h * (j - 0.5) / m; b.aabb(x0, y - 0.03, bz - 0.01, x1, y + 0.03, bz + 0.05, 'lr'); }
    });
  } else {
    b.with(frame, () => {
      if (cols > 1) b.panel((x0 + x1) / 2 - 0.05, y0, (x0 + x1) / 2 + 0.05, y1, k + 0.04);
      const m = Math.min(rows, 4);
      for (let j = 1; j < m; j++) { const y = y0 + h * j / m; b.panel(x0, y - 0.04, x1, y + 0.04, k + 0.04); }
    });
  }
  if (o.sill) b.with(o.sill, () => b.aabb(x0 - 0.1, y0 - 0.14, z - 0.02, x1 + 0.1, y0, z + 0.12, 'k'));
}

/** Recessed door. */
export function door(b: Builder, [x0, y0, x1, y1]: Hole, color = 0x5a625c, d = 0.4, z = 0) {
  const s = S('paint', color, { wear: 0.8, ao: 0.75 });
  if (b.lo) { b.with(s, () => b.panel(x0, y0, x1, y1, z + 0.06)); return; }
  reveal(b, x0, y0, x1, y1, d, z);
  const k = z - d, cx = (x0 + x1) / 2, w = x1 - x0;
  b.with(s, () => {
    b.panel(x0, y0, x1, y1, k);
    if (b.hi) {
      const n = w > 1.5 ? 2 : 1, lw = w / n;
      for (let i = 0; i < n; i++) {
        const a = x0 + i * lw;
        b.aabb(a + 0.12, y0 + 0.2, k, a + lw - 0.12, y0 + (y1 - y0) * 0.42, k + 0.03, 'k');
        glass(b, a + 0.15, y0 + (y1 - y0) * 0.52, a + lw - 0.15, y1 - 0.18, k + 0.02);
      }
      if (n === 2) b.aabb(cx - 0.03, y0, k, cx + 0.03, y1, k + 0.05, 'k');
    }
  });
}

// ---------- frames and footprints ----------
export interface Frame { cx: number; cz: number; rot: number; w: number; d: number; p: P2[] }

export function toLocal(p: P2[], cx: number, cz: number, rot: number): P2[] {
  const c = Math.cos(rot), s = Math.sin(rot);
  return p.map(([x, z]) => [(x - cx) * c - (z - cz) * s, (x - cx) * s + (z - cz) * c] as P2);
}
export function toWorld2(x: number, z: number, rot: number, cx = 0, cz = 0): P2 {
  const c = Math.cos(rot), s = Math.sin(rot);
  return [cx + x * c + z * s, cz - x * s + z * c];
}
/** Oriented frame of a footprint; with `long` the longer side runs along local x. */
export function frameOf(p: P2[], long = true, flip = false): Frame {
  const r = obb(p);
  let rot = r.rot, w = r.w, d = r.d;
  if (long && d > w) { rot += Math.PI / 2; [w, d] = [d, w]; }
  if (flip) rot += Math.PI;
  return { cx: r.cx, cz: r.cz, rot, w, d, p: toLocal(p, r.cx, r.cz, rot) };
}

/** Dense ground samples inside a polygon in the current frame. */
export function sample(b: Builder, p: P2[], step = 3) {
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
  for (const [x, z] of p) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
  const v: number[] = p.map(([x, z]) => b.groundAt(x, z));
  const st = Math.max(step, Math.max(x1 - x0, z1 - z0) / 24);
  for (let x = x0 + st / 2; x < x1; x += st) for (let z = z0 + st / 2; z < z1; z += st) if (inPoly(p, x, z)) v.push(b.groundAt(x, z));
  v.sort((a, c) => a - c);
  const at = (q: number) => v[Math.min(v.length - 1, Math.max(0, Math.round(q * (v.length - 1))))];
  return { min: v[0], max: v[v.length - 1], med: at(0.5), at };
}

export type R4 = [number, number, number, number]; // x0 z0 x1 z1
export const rp = ([x0, z0, x1, z1]: R4): P2[] => [[x0, z1], [x1, z1], [x1, z0], [x0, z0]];

/** Split a near-rectilinear polygon (in an axis-aligned frame) into rectangles. */
export function decompose(p: P2[], tol = 1.2): R4[] {
  const clus = (vals: number[]) => {
    const s = vals.slice().sort((a, c) => a - c), out: number[] = [];
    let acc = [s[0]];
    for (let i = 1; i <= s.length; i++) {
      if (i < s.length && s[i] - acc[acc.length - 1] < tol) acc.push(s[i]);
      else { out.push(acc.reduce((a, c) => a + c, 0) / acc.length); acc = [s[i]]; }
    }
    return out;
  };
  const xs = clus(p.map((q) => q[0])), zs = clus(p.map((q) => q[1]));
  const nx = xs.length - 1, nz = zs.length - 1;
  const on: boolean[][] = [];
  for (let i = 0; i < nx; i++) { on.push([]); for (let j = 0; j < nz; j++) on[i].push(inPoly(p, (xs[i] + xs[i + 1]) / 2, (zs[j] + zs[j + 1]) / 2)); }
  const out: R4[] = [];
  for (;;) {
    let best: R4 | null = null, ba = 0;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      if (!on[i][j]) continue;
      let lim = nz;
      for (let i2 = i; i2 < nx && on[i2][j]; i2++) {
        let j2 = j; while (j2 < lim && on[i2][j2]) j2++;
        lim = j2;
        const a = (xs[i2 + 1] - xs[i]) * (zs[j2] - zs[j]);
        if (a > ba) { ba = a; best = [i, j, i2 + 1, j2]; }
      }
    }
    if (!best) break;
    for (let i = best[0]; i < best[2]; i++) for (let j = best[1]; j < best[3]; j++) on[i][j] = false;
    out.push([xs[best[0]], zs[best[1]], xs[best[2]], zs[best[3]]]);
  }
  return out;
}

export interface Edge { a: P2; c: P2; len: number; nx: number; nz: number; mx: number; mz: number; i: number }
/** Edges of a polygon with outward normals. */
export function edges(p: P2[]): Edge[] {
  const q = area(p) > 0 ? p.slice().reverse() : p, out: Edge[] = [];
  for (let i = 0; i < q.length; i++) {
    const a = q[i], c = q[(i + 1) % q.length], dx = c[0] - a[0], dz = c[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 0.05) continue;
    out.push({ a, c, len, nx: -dz / len, nz: dx / len, mx: (a[0] + c[0]) / 2, mz: (a[1] + c[1]) / 2, i });
  }
  return out;
}
export const onEdge = (b: Builder, e: { a: P2; c: P2 }, y: number, fn: (len: number) => void) => b.edge(e.a, e.c, y, fn);

/** Portions of a rectangle's edges not covered by neighbouring rectangles. */
export function exposed(r: R4, others: R4[]): Edge[] {
  const out: Edge[] = [];
  for (const e of edges(rp(r))) {
    const ux = (e.c[0] - e.a[0]) / e.len, uz = (e.c[1] - e.a[1]) / e.len;
    const cuts = [0, e.len];
    for (const o of others) for (const [x, z] of rp(o)) {
      const t = (x - e.a[0]) * ux + (z - e.a[1]) * uz;
      if (t > 0.05 && t < e.len - 0.05) cuts.push(t);
    }
    cuts.sort((m, n) => m - n);
    let start = -1;
    const flush = (t0: number, t1: number) => {
      const a: P2 = [e.a[0] + ux * t0, e.a[1] + uz * t0], c: P2 = [e.a[0] + ux * t1, e.a[1] + uz * t1];
      out.push({ a, c, len: t1 - t0, nx: e.nx, nz: e.nz, mx: (a[0] + c[0]) / 2, mz: (a[1] + c[1]) / 2, i: e.i });
    };
    for (let k = 0; k < cuts.length - 1; k++) {
      const t = (cuts[k] + cuts[k + 1]) / 2, x = e.a[0] + ux * t + e.nx * 0.4, z = e.a[1] + uz * t + e.nz * 0.4;
      const hid = others.some((o) => x > o[0] && x < o[2] && z > o[1] && z < o[3]);
      if (!hid && start < 0) start = cuts[k];
      if (hid && start >= 0) { flush(start, cuts[k]); start = -1; }
    }
    if (start >= 0) flush(start, e.len);
  }
  return out;
}

/** Moulding along an open edge, extended a little at both ends to close corners. */
export function mould(b: Builder, e: { a: P2; c: P2 }, y: number, prof: P2[], ext = 0) {
  const dx = e.c[0] - e.a[0], dz = e.c[1] - e.a[1], l = Math.hypot(dx, dz) || 1;
  const ex = dx / l * ext, ez = dz / l * ext;
  b.sweep([[e.a[0] - ex, e.a[1] - ez], [e.c[0] + ex, e.c[1] + ez]], y, prof, false);
}
export function corniceP(b: Builder, p: number, h: number): P2[] {
  if (b.lo) return [[0, 0], [p, h * 0.6], [p, h]];
  if (!b.hi) return [[0, 0], [p * 0.35, h * 0.1], [p * 0.4, h * 0.5], [p, h * 0.65], [p, h], [0, h]];
  return [[0, 0], [p * 0.2, 0.02], [p * 0.25, h * 0.15], [p * 0.35, h * 0.2], [p * 0.38, h * 0.45], [p * 0.6, h * 0.55], [p * 0.92, h * 0.62], [p, h * 0.7], [p, h * 0.92], [p * 0.9, h], [-0.05, h]];
}
export const bandP = (p: number, h: number): P2[] => [[0, 0], [p, h * 0.2], [p, h * 0.8], [0, h]];

/** Foundation under one wall edge, with optional buttresses where it stands tall. */
export function footing(b: Builder, e: Edge, top: number, bot: number, s: Surf = FOUND, buttress = true) {
  onEdge(b, e, 0, (len) => {
    b.with(s, () => {
      if (b.lo) { b.panel(0, bot, len, top); return; }
      const n = Math.max(1, Math.round(len / 6));
      for (let i = 0; i < n; i++) {
        const x0 = len * i / n, x1 = len * (i + 1) / n;
        const g = Math.max(bot + 0.1, Math.min(top - 0.01, b.groundAt((x0 + x1) / 2, 1)));
        b.panel(x0, bot, x1, g);
        b.quad([x0, g, 0], [x1, g, 0], [x1, top, 0], [x0, top, 0], undefined, [0.65, 0.65, 1, 1]);
        if (buttress && !b.lo && top - g > 3.5 && i > 0) b.aabb(x0 - 0.35, bot, 0, x0 + 0.35, top - 0.3, 0.35, 'kb');
      }
    });
  });
}

// ---------- generic facade ----------
export interface Fac {
  wall: Surf; floors: number; fh: number; bay: number; ww: number; wh: number; sill?: number; margin?: number;
  win?: Win; pier?: number; pierS?: Surf; belt?: Surf; y0?: number; top?: number; door?: number; doorC?: number; lit?: number; skip?: (f: number, i: number, n: number) => boolean;
  far?: boolean;
}
/** Grid of recessed windows on a wall from y0 to y0 + floors*fh (+ top). */
export function fac(b: Builder, len: number, o: Fac) {
  const y0 = o.y0 ?? 0, H = o.floors * o.fh + (o.top ?? 0), m = o.margin ?? 0.8;
  const n = Math.floor((len - 2 * m + o.bay * 0.25) / o.bay);
  b.set(o.wall);
  if (n < 1 || len < o.ww + 0.8) { b.panel(0, y0, len, y0 + H); return; }
  const bay = (len - 2 * m) / n, ww = Math.min(o.ww, bay - 0.5), sh = o.sill ?? (o.fh - o.wh) * 0.45;
  const holes: Hole[] = [], doors: Hole[] = [], lit: boolean[] = [];
  const di = o.door !== undefined ? Math.min(n - 1, Math.floor(o.door * n)) : -1;
  for (let f = 0; f < o.floors; f++) for (let i = 0; i < n; i++) {
    if (o.skip?.(f, i, n)) continue;
    const cx = m + (i + 0.5) * bay, y = y0 + f * o.fh;
    if (f === 0 && i === di) { const dw = Math.min(Math.max(ww, 1.3), 2.6, bay - 0.5); doors.push([cx - dw / 2, y, cx + dw / 2, y + Math.min(2.6, o.fh - 0.4)]); continue; }
    holes.push([cx - ww / 2, y + sh, cx + ww / 2, y + sh + o.wh]);
    lit.push(!!o.lit && ((i * 7 + f * 13 + Math.round(len)) % 100) / 100 < o.lit);
  }
  if (b.lo) {
    b.panel(0, y0, len, y0 + H);
    if (o.far === false) return;
    holes.forEach((h, i) => glass(b, h[0], h[1], h[2], h[3], 0.08, lit[i]));
    return;
  }
  holedWall(b, 0, y0, len, y0 + H, [...holes, ...doors], 0, 0.85);
  holes.forEach((h, i) => win(b, h, { wall: o.wall, ...o.win, lit: lit[i] }));
  for (const h of doors) b.with(o.wall, () => door(b, h, o.doorC));
  if (!b.lo && o.pier) b.with(o.pierS ?? o.wall, () => {
    const pw = Math.min(0.7, (bay - ww) * 0.7);
    for (let i = 0; i <= n; i++) { const x = m + i * bay; b.aabb(x - pw / 2, y0, 0, x + pw / 2, y0 + o.floors * o.fh, o.pier!, 'kb'); }
  });
  if (!b.lo && o.belt) b.with(o.belt, () => { for (let f = 1; f < o.floors; f++) b.aabb(0, y0 + f * o.fh - 0.12, 0, len, y0 + f * o.fh + 0.12, 0.08, 'k'); });
  b.set(o.wall);
}

/** Flat roof with parapet and coping. */
export function flatRoof(b: Builder, p: P2[], y: number, roof: Surf, wall: Surf, ph = 0.8, t = 0.35) {
  b.with(roof, () => b.cap(p, y));
  if (ph <= 0) return;
  b.with(wall, () => {
    if (b.lo) { b.sweep(p, y, [[0, 0], [0, ph], [-t, 0]]); return; }
    b.sweep(p, y, [[0, 0], [0, ph - 0.15], [0.08, ph - 0.12], [0.08, ph], [-t - 0.06, ph], [-t, ph - 0.12], [-t, 0]]);
  });
}

/** Hipped roof over a rectangle with fascia and soffit. */
export function hip(b: Builder, [x0, z0, x1, z1]: R4, y: number, h: number, over: number, roof: Surf, trim: Surf) {
  const w = x1 - x0 + 2 * over, d = z1 - z0 + 2 * over, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, ins = Math.min(w, d) / 2;
  b.with(roof, () => {
    b.taper(cx, y + 0.15, cz, w, d, w - 2 * ins, d - 2 * ins, h);
    if (b.hi) {
      const rx = (w - 2 * ins) / 2, rz = (d - 2 * ins) / 2;
      b.beam([cx - rx, y + 0.17 + h, cz - rz], [cx + rx, y + 0.17 + h, cz + rz], 0.25, 0.12);
      for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.beam([cx + sx * w / 2, y + 0.18, cz + sz * d / 2], [cx + sx * rx, y + 0.17 + h, cz + sz * rz], 0.2, 0.1);
    }
  });
  if (!b.lo) {
    b.with(trim, () => b.box(cx, y - 0.1, cz, w, 0.25, d, 'bt'));
    b.with({ ...trim, ao: 0.55 }, () => b.box(cx, y - 0.1, cz, w, 0.25, d, 'tfklr'));
  }
}

/** Gable roof over a rectangle, ridge along the long side, with collider. */
export function gable(b: Builder, r: R4, y: number, h: number, over: number, roof: Surf, wall: Surf, trim: Surf, bot: number, alongX?: boolean) {
  const [x0, z0, x1, z1] = r, W = x1 - x0, D = z1 - z0, ax = alongX ?? W > D;
  const w = ax ? D : W, d = ax ? W : D;
  b.at((x0 + x1) / 2, 0, (z0 + z1) / 2, ax ? Math.PI / 2 : 0, () => {
    const k = h / (w / 2), ex = w / 2 + over, ey = y - over * k, ez = d / 2 + over, t = 0.18;
    b.with(roof, () => {
      b.quad([ex, ey + t, ez], [ex, ey + t, -ez], [0, y + h + t, -ez], [0, y + h + t, ez]);
      b.quad([-ex, ey + t, -ez], [-ex, ey + t, ez], [0, y + h + t, ez], [0, y + h + t, -ez]);
      if (!b.lo) b.beam([0, y + h + t, -ez], [0, y + h + t, ez], 0.35, 0.14, true);
    });
    if (!b.lo) {
      b.with({ ...trim, ao: 0.55 }, () => {
        b.quad([ex, ey, -ez], [ex, ey, ez], [0, y + h, ez], [0, y + h, -ez]);
        b.quad([-ex, ey, ez], [-ex, ey, -ez], [0, y + h, -ez], [0, y + h, ez]);
      });
      b.with(trim, () => {
        for (const s of [-1, 1]) {
          b.box(s * ex, ey - 0.05, 0, 0.08, t + 0.08, ez * 2, '');
          for (const q of [-1, 1]) b.beam([s * ex, ey + 0.06, q * ez], [0, y + h + 0.06, q * ez], 0.08, 0.3);
        }
      });
    }
    b.with(wall, () => { b.face([-w / 2, y, d / 2], [w / 2, y, d / 2], [0, y + h, d / 2]); b.face([w / 2, y, -d / 2], [-w / 2, y, -d / 2], [0, y + h, -d / 2]); });
    b.solid(0, 0, w, d, bot, y + h, { gable: k });
  });
}

// ---------- small parts ----------
export function rail(b: Builder, pts: V3[], h = 1.05, s: Surf = STEEL, mid = 1) {
  if (b.lo) return;
  b.with(s, () => {
    for (let i = 0; i < pts.length - 1; i++) {
      const a = pts[i], c = pts[i + 1], l = Math.hypot(c[0] - a[0], c[2] - a[2]);
      for (let k = 0; k <= mid; k++) { const y = h - k * h / (mid + 1); b.beam([a[0], a[1] + y, a[2]], [c[0], c[1] + y, c[2]], 0.05); }
      if (b.hi) { const n = Math.max(1, Math.ceil(l / 2.2)); for (let k = 0; k <= n; k++) { const t = k / n, x = a[0] + (c[0] - a[0]) * t, y = a[1] + (c[1] - a[1]) * t, z = a[2] + (c[2] - a[2]) * t; b.beam([x, y, z], [x, y + h, z], 0.05); } }
    }
  });
}
/** Chain-link fence along a polyline. */
export function fence(b: Builder, pts: V3[], h = 2.4, s: Surf = S('metal', 0x8a8884, { wear: 0.6 })) {
  if (b.lo) return;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], c = pts[i + 1], l = Math.hypot(c[0] - a[0], c[2] - a[2]);
    b.with(s, () => {
      b.beam([a[0], a[1] + h, a[2]], [c[0], c[1] + h, c[2]], 0.06);
      const n = Math.max(1, Math.ceil(l / (b.hi ? 3 : 8)));
      for (let k = 0; k <= n; k++) { const t = k / n; b.box(a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t, 0.08, h + 0.1, 0.08); }
    });
    // open wire strands; a cutout mesh turns into noise at range
    if (b.hi) b.with(s, () => { for (let k = 1; k < 8; k++) { const y = h * k / 8; b.beam([a[0], a[1] + y, a[2]], [c[0], c[1] + y, c[2]], 0.02); } });
  }
}

/** Concrete balustrade with pointed openings, as on the island's stairs. */
export function balus(b: Builder, a: V3, c: V3, s: Surf, h = 1) {
  const l = Math.hypot(c[0] - a[0], c[2] - a[2]); if (l < 0.2) return;
  const P = (t: number, y: number): V3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t + y, a[2] + (c[2] - a[2]) * t];
  b.with(s, () => {
    if (b.lo) { b.beam(P(0, h / 2), P(1, h / 2), 0.2, h); return; }
    b.beam(P(0, h - 0.08), P(1, h - 0.08), 0.26, 0.16, true);
    b.beam(P(0, 0.06), P(1, 0.06), 0.22, 0.14);
    const n = Math.max(1, Math.round(l / (b.hi ? 0.55 : 1.6)));
    for (let i = 0; i <= n; i++) {
      const big = i === 0 || i === n || i % 8 === 0, p = P(i / n, 0);
      b.box(p[0], p[1] - 0.2, p[2], big ? 0.32 : 0.13, h + (big ? 0.28 : 0.1), big ? 0.32 : 0.16);
      if (b.hi && i < n) b.beam(P((i + 0.5) / n - 0.2 / l, h - 0.24), P((i + 0.5) / n + 0.2 / l, h - 0.24), 0.14, 0.14);
    }
  });
}

/** Wall-mounted security floodlight in the wall frame. */
export function flood(b: Builder, x: number, y: number, o: { real?: number; color?: number; glare?: number; out?: number } = {}) {
  const col = o.color ?? 0xffd7a0, out = o.out ?? 0.5;
  if (!b.lo) {
    b.with(STEEL, () => { b.beam([x, y, 0], [x, y + 0.1, out], 0.06); b.box(x, y - 0.05, out, 0.5, 0.32, 0.25, ''); });
    b.with(lamp(col, 2.2), () => b.panel(x - 0.2, y, x + 0.2, y + 0.22, out + 0.14));
  }
  b.light(x, y + 0.1, out + 0.5, col, { glare: o.glare ?? 2.2 });
  if (o.real) b.light(x, y - 1, out + 5, col, { intensity: o.real, range: 32, glare: 0 });
}

/** Roof vent. */
export function vent(b: Builder, x: number, y: number, z: number, s = 1) {
  if (b.lo) return;
  b.with(S('metal', 0x8a8780, { wear: 0.8 }), () => {
    b.cyl(x, y, z, 0.22 * s, 0.8 * s, b.q(10, 6, 4), 0.22 * s, false);
    b.lathe(x, y + 0.8 * s, z, [[0.22 * s, 0], [0.42 * s, 0.05], [0.42 * s, 0.15], [0.05, 0.4 * s]], b.q(10, 6, 4));
  });
}

/** Free-standing wall slab in the wall frame with through openings; top edge given by `top` (x ascending). */
export function shell(b: Builder, len: number, y0: number, top: P2[], holes: (Hole | P2[])[], t: number, s: Surf, inner: Surf = s) {
  const outline: P2[] = [[0, y0], [len, y0], ...top.slice().reverse()];
  const hs: P2[][] = holes.map((h) => (typeof h[0] === 'number' ? (([a, c, d, e]: Hole) => [[a, c], [d, c], [d, e], [a, e]] as P2[])(h as Hole) : h as P2[]));
  if (b.lo) {
    // far: front and back faces plus the crest only
    b.with(s, () => {
      b.extrude(outline, 0, 0, { holes: hs });
      if (top.length < 4) for (let i = 0; i < top.length - 1; i++) { const [a, c] = [top[i], top[i + 1]]; b.quad([a[0], a[1], 0], [c[0], c[1], 0], [c[0], c[1], -t], [a[0], a[1], -t]); }
    });
    b.with(inner, () => b.extrude(outline, -t, -t, { holes: hs, back: true, front: false }));
    return;
  }
  b.with(s, () => b.extrude(outline, -t, 0, { holes: hs }));
  b.with(inner, () => b.extrude(outline, -t, -t, { holes: hs, back: true, front: false }));
}

/** Mission-style curved gable top from x0 to x1 (x ascending). */
export function mission(x0: number, x1: number, y: number, h: number, seg = 6, flatTop = false): P2[] {
  const w = x1 - x0, cx = (x0 + x1) / 2, half: P2[] = [];
  // right half from the outer edge inward, as offsets from centre
  const r0 = w / 2, r1 = w * 0.36, r2 = w * 0.2;
  half.push([r0, 0], [r0, h * 0.12], [r1 + w * 0.06, h * 0.12]);
  for (let i = 0; i <= seg; i++) { const t = i / seg, e = t * t * (3 - 2 * t); half.push([r1 + w * 0.06 - (r1 + w * 0.06 - r2) * t, h * (0.18 + 0.5 * e)]); }
  if (flatTop) half.push([r2, h], [r2 * 0.7, h], [r2 * 0.7, h * 0.9], [0, h * 0.9]);
  else for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI / 2; half.push([r2 * Math.cos(a), h * 0.72 + h * 0.28 * Math.sin(a)]); }
  const right = half.map(([dx, dy]) => [cx + dx, y + dy] as P2).reverse();
  const left = half.slice(0, -1).map(([dx, dy]) => [cx - dx, y + dy] as P2);
  return [...left, ...right];
}

export function debris(b: Builder, r: R4, y: number, n: number, seed: number, s: Surf) {
  if (b.lo) return;
  const R = rng(seed);
  b.with(s, () => {
    for (let i = 0; i < (b.hi ? n : n / 4); i++) {
      const x = r[0] + R() * (r[2] - r[0]), z = r[1] + R() * (r[3] - r[1]), k = 0.3 + R() * 0.9;
      b.push(); b.move(x, y, z, R() * 6.3); b.rotX((R() - 0.5) * 0.6);
      b.taper(0, -0.1, 0, k * 1.5, k, k, k * 0.6, k * 0.5, k * 0.2);
      b.pop();
    }
  });
}

/** Stair flight in the wall frame descending toward +z, with a ramp collider. */
export function flight(b: Builder, x0: number, x1: number, top: number, bot: number, z0: number, run = 0.32, rise = 0.17, foot = bot - DEEP) {
  const H = top - bot; if (H < 0.05) return z0;
  const n = Math.max(1, Math.round(H / rise)), r = H / n, L = n * run;
  if (b.lo) {
    b.quad([x0, bot, z0 + L], [x1, bot, z0 + L], [x1, top, z0], [x0, top, z0]);
    b.quad([x0, foot, z0], [x0, foot, z0 + L], [x0, bot, z0 + L], [x0, top, z0]);
    b.quad([x1, foot, z0 + L], [x1, foot, z0], [x1, top, z0], [x1, bot, z0 + L]);
  } else for (let i = 0; i < n; i++) {
    const y = top - (i + 0.5) * r, z = z0 + i * run;
    b.aabb(x0, foot, z, x1, y, z + run, 'bkt');
    b.quad([x0, y, z + run], [x1, y, z + run], [x1, y, z], [x0, y, z], undefined, [1, 1, 0.7, 0.7]);
  }
  b.solid((x0 + x1) / 2, z0 + L / 2, x1 - x0, L, foot, (top + bot) / 2, { sz: -H / L, surface: 'concrete' });
  return z0 + L;
}

/** Solid slab with a sloped cheek wall in the wall frame (profile in z,y). */
export function cheek(b: Builder, x: number, t: number, prof: P2[]) {
  b.push(); b.move(x, 0, 0); b.rotY(-Math.PI / 2);
  b.extrude(prof, -t / 2, t / 2, { back: true });
  b.pop();
}
