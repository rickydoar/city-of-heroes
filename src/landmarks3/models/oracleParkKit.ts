// Shared helpers and palette for the Oracle Park model.
import * as THREE from 'three';
import { type Builder, type Surf, type P2, type V3, CUT } from '../builder';
import { S, metal, lamp } from '../kit';
import { decalUV } from '../materials';

export const add = (a: P2, b: P2, k = 1): P2 => [a[0] + b[0] * k, a[1] + b[1] * k];
export const sub = (a: P2, b: P2): P2 => [a[0] - b[0], a[1] - b[1]];
export const mul = (a: P2, k: number): P2 => [a[0] * k, a[1] * k];
export const dot = (a: P2, b: P2) => a[0] * b[0] + a[1] * b[1];
export const len = (a: P2) => Math.hypot(a[0], a[1]);
export const dist = (a: P2, b: P2) => Math.hypot(a[0] - b[0], a[1] - b[1]);
export const norm = (a: P2): P2 => { const l = len(a) || 1; return [a[0] / l, a[1] / l]; };
export const lerp2 = (a: P2, b: P2, t: number): P2 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t];
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
/** Right-hand perpendicular in xz (the +Z side of an edge frame running along d). */
export const perp = (d: P2): P2 => [-d[1], d[0]];
export const v3 = (p: P2, y: number): V3 => [p[0], y, p[1]];
/** rotY that makes local +Z face direction d. */
export const faceRot = (d: P2) => Math.atan2(d[0], d[1]);

// ---------- palette ----------
export const BRICK = S('brick', 0xd8c0b8, { wear: 0.62, glow: 0.16 });
export const BRICK_DK = S('brick', 0xa8948e, { wear: 0.68, glow: 0.14 });
export const STONE = S('concrete', 0xbfb6a6, { wear: 0.62, glow: 0.14 });
export const STEEL = S('metal', 0x2c3834, { wear: 0.55, rough: 0.6 });
export const STEEL_LT = S('metal', 0x46524e, { wear: 0.55, rough: 0.6 });
export const CONC = S('concrete', 0x928e86, { wear: 0.68 });
export const CONC_DK = S('concrete', 0x6a6864, { wear: 0.68 });
export const DARK = S('concrete', 0x24282a, { wear: 0.5, ao: 0.6 });
export const PAD = S('paint', 0x1f3a30, { wear: 0.5, rough: 0.75 });
export const ROOF = S('metal', 0x6a706c, { wear: 0.78, rough: 0.65 });
export const ORANGE = metal(0xc8582a, 0.1, 0.45, { glow: 0.9, wear: 0.35 });
export const YELLOW = S('paint', 0xd0aa34, { wear: 0.4, glow: 0.5 });
export const SEAT = 0x2c6448;
export const SEAT_BACK = 0x1a3a2e;
export const GLASS = metal(0x26323a, 0.7, 0.12, { wear: 0.2 });

export const lit = (s: Surf, glow: number, ao?: number): Surf => ({ ...s, glow, ...(ao !== undefined ? { ao } : {}) });
export const seats = (glow = 0.45, crowd = 0, color = SEAT): Surf => ({ kind: 'seats', color, glow, aux: crowd });

/** Quad whose winding is fixed so its face points along `hint`. */
export function q4(b: Builder, a: V3, c: V3, d: V3, e: V3, hint: V3, uv?: P2[], ao?: number[]) {
  const ux = d[0] - a[0], uy = d[1] - a[1], uz = d[2] - a[2], vx = e[0] - c[0], vy = e[1] - c[1], vz = e[2] - c[2];
  const n = (uy * vz - uz * vy) * hint[0] + (uz * vx - ux * vz) * hint[1] + (ux * vy - uy * vx) * hint[2];
  if (n >= 0) b.quad(a, c, d, e, uv, ao);
  else b.quad(c, a, e, d, uv && [uv[1], uv[0], uv[3], uv[2]], ao && [ao[1], ao[0], ao[3], ao[2]]);
}
export function q3(b: Builder, a: V3, c: V3, d: V3, hint: V3) {
  const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
  const n = (uy * vz - uz * vy) * hint[0] + (uz * vx - ux * vz) * hint[1] + (ux * vy - uy * vx) * hint[2];
  if (n >= 0) b.face(a, c, d); else b.face(c, a, d);
}
export const UP: V3 = [0, 1, 0], DOWN: V3 = [0, -1, 0];

/** Vertical wall between two plan points facing `hint`. */
export function wall(b: Builder, p: P2, q: P2, y0: number, y1: number, hint: P2, uv?: P2[], ao?: number[]) {
  q4(b, v3(p, y0), v3(q, y0), v3(q, y1), v3(p, y1), [hint[0], 0, hint[1]], uv, ao);
}

/** Run fn in an edge frame on p->q whose +Z faces `hint`. */
export function edgeTo(b: Builder, p: P2, q: P2, y: number, hint: P2, fn: (l: number) => void) {
  if (dot(perp(sub(q, p)), hint) >= 0) b.edge(p, q, y, fn); else b.edge(q, p, y, fn);
}

/** Flat polygon with custom UVs. */
export function polyUV(b: Builder, p: P2[], y: number, uv: (q: P2) => P2) {
  const c = p.map((q) => new THREE.Vector2(q[0], q[1]));
  const tris = THREE.ShapeUtils.triangulateShape(c, []);
  const i0 = b.count;
  for (const q of c) { const t = uv([q.x, q.y]); b.vert(q.x, y, q.y, 0, 1, 0, t[0], t[1]); }
  for (const t of tris) {
    const A = c[t[0]], B = c[t[1]], C = c[t[2]];
    const cr = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
    if (cr < 0) b.tri(i0 + t[0], i0 + t[1], i0 + t[2]); else b.tri(i0 + t[0], i0 + t[2], i0 + t[1]);
  }
}

/** Vertical polygon given as [s, y] along the plan line from p in direction d. */
export function sidePoly(b: Builder, p: P2, d: P2, pts: P2[], hint: P2) {
  const c = pts.map((q) => new THREE.Vector2(q[0], q[1]));
  const tris = THREE.ShapeUtils.triangulateShape(c, []);
  let n = perp(d); if (dot(n, hint) < 0) n = mul(n, -1);
  const i0 = b.count;
  for (const q of c) b.vert(p[0] + d[0] * q.x, q.y, p[1] + d[1] * q.x, n[0], 0, n[1], q.x, q.y);
  const flip = dot(perp(d), n) < 0;
  for (const t of tris) {
    const A = c[t[0]], B = c[t[1]], C = c[t[2]];
    const cr = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
    if ((cr > 0) !== flip) b.tri(i0 + t[0], i0 + t[1], i0 + t[2]); else b.tri(i0 + t[0], i0 + t[2], i0 + t[1]);
  }
}

/** Walkable ramp collider spanning the quad a0-a1 (front, height y0) to c0-c1 (back, height y1). */
export function ramp(b: Builder, a0: P2, a1: P2, c0: P2, c1: P2, y0: number, y1: number, bottom: number, surface?: Parameters<Builder['solid']>[6]) {
  if (!b.lo) return;
  const fa = lerp2(a0, a1, 0.5), fc = lerp2(c0, c1, 0.5);
  const L = dist(fa, fc); if (L < 0.2) return;
  const d = norm(sub(fc, fa)), s = perp(d);
  const wa = Math.abs(dot(sub(a1, a0), s)), wc = Math.abs(dot(sub(c1, c0), s));
  const n = Math.abs(wa - wc) > 3 ? Math.min(4, Math.ceil(Math.abs(wa - wc) / 3)) : 1;
  for (let i = 0; i < n; i++) {
    const t = (i + 0.5) / n, m = lerp2(fa, fc, t);
    const w = lerp(wa, wc, (i + (wc > wa ? 0.8 : 0.2)) / n) + 0.6;
    b.solid(m[0], m[1], w, L / n + 0.1, Math.min(bottom, Math.min(y0, y1) - 0.3), lerp(y0, y1, t), { ...surface, rot: faceRot(d), sz: (y1 - y0) / L });
  }
}

// ---------- seating strip ----------
/** One strip of a stand between two stations. P(k, d) gives the plan point on side k at depth d. */
export interface Strip { P: (k: 0 | 1, d: number) => P2; out: P2; width: number }

export type Station = (d: number) => P2;
export const station = (i: P2, o: P2, D: number): Station => (d) => lerp2(i, o, d / D);
export function strip(a: Station, c: Station, D: number, out?: P2): Strip {
  return {
    P: (k, d) => (k ? c(d) : a(d)),
    out: out ?? norm(sub(lerp2(a(D), c(D), 0.5), lerp2(a(0), c(0), 0.5))),
    width: dist(a(D / 2), c(D / 2)),
  };
}
/** Intersection of lines p+d*t and q+e*s. */
export function cross2(p: P2, d: P2, q: P2, e: P2): P2 {
  const den = d[0] * e[1] - d[1] * e[0];
  if (Math.abs(den) < 1e-9) return p;
  const t = ((q[0] - p[0]) * e[1] - (q[1] - p[1]) * e[0]) / den;
  return add(p, d, t);
}
/** Sub-strip between fractions s0..s1 across. */
export function subStrip(st: Strip, s0: number, s1: number): Strip {
  return { P: (k, d) => lerp2(st.P(0, d), st.P(1, d), k ? s1 : s0), out: st.out, width: st.width * (s1 - s0) };
}
export function slab(b: Builder, st: Strip, d0: number, y0: number, d1: number, y1: number, hint: V3 = UP, uv?: P2[], ao?: number[]) {
  q4(b, v3(st.P(0, d0), y0), v3(st.P(1, d0), y0), v3(st.P(1, d1), y1), v3(st.P(0, d1), y1), hint, uv, ao);
}
/** Vertical face across a strip at depth d; inward = facing the field. */
export function riser(b: Builder, st: Strip, d: number, y0: number, y1: number, inward = true, uv?: P2[], ao?: number[]) {
  wall(b, st.P(0, d), st.P(1, d), y0, y1, inward ? mul(st.out, -1) : st.out, uv, ao);
}
export function stripRamp(b: Builder, st: Strip, d0: number, y0: number, d1: number, y1: number, bottom: number) {
  if (!b.lo) return;
  const a0 = st.P(0, d0), a1 = st.P(1, d0), c0 = st.P(0, d1), c1 = st.P(1, d1);
  const skew = Math.abs(dot(sub(c0, a0), perp(st.out))) + Math.abs(dot(sub(c1, a1), perp(st.out)));
  const L = dot(sub(c0, a0), st.out);
  if (skew > L * 0.8) {
    // oblique strip: slice across rows so each box stays square to the slope
    const s = perp(st.out), o = a0;
    const S = (p: P2) => dot(sub(p, o), s);
    const sa = [S(a0), S(c0)], sb = [S(a1), S(c1)];
    const lo = Math.min(...sa, ...sb), hi = Math.max(...sa, ...sb);
    const n = Math.max(1, Math.ceil((hi - lo) / 5));
    for (let i = 0; i < n; i++) {
      const x = lo + ((i + 0.5) / n) * (hi - lo);
      // find the depth interval covered at this lateral offset
      let t0 = -1, t1 = -1;
      for (let k = 0; k <= 20; k++) {
        const t = k / 20, l = lerp(sa[0], sa[1], t), r = lerp(sb[0], sb[1], t);
        if (x >= Math.min(l, r) - 0.5 && x <= Math.max(l, r) + 0.5) { if (t0 < 0) t0 = t; t1 = t; }
      }
      if (t0 < 0 || t1 - t0 < 0.05) continue;
      const tm = (t0 + t1) / 2, m = add(add(o, s, x), st.out, tm * L);
      b.solid(m[0], m[1], (hi - lo) / n + 0.4, (t1 - t0) * L + 0.5, Math.min(bottom, Math.min(y0, y1) - 0.3), lerp(y0, y1, tm), { rot: faceRot(st.out), sz: (y1 - y0) / L });
    }
    return;
  }
  ramp(b, a0, a1, c0, c1, y0, y1, bottom);
}

export interface TierOpts { seat: Surf; riser: Surf; row?: number; bench?: boolean; aoBack?: number; back?: Surf; aisle?: boolean; rails?: boolean; hole?: Hole }
/** Rectangular gap in a tier (fractions across, depths along) left open for a vomitory. */
export interface Hole { s0: number; s1: number; d0: number; d1: number }

/** UVs held inside a single seat cell of the seats shader, so rows keep their colour at any distance. */
const seatUV = (k: number, v0: number): P2[] => {
  const u = (3 + (k % 20)) * 0.52;
  return [[u + 0.16, v0 + 0.42], [u + 0.36, v0 + 0.42], [u + 0.36, v0 + 0.68], [u + 0.16, v0 + 0.68]];
};

/** Stepped seating from (d0,y0) to (d1,y1). */
export function tier(b: Builder, st: Strip, d0: number, y0: number, d1: number, y1: number, o: TierOpts) {
  const run = d1 - d0, rows = Math.max(1, Math.round(run / (o.row ?? 0.9)));
  const mid = dist(st.P(0, (d0 + d1) / 2), st.P(1, (d0 + d1) / 2));
  const secs = Math.max(1, Math.round(mid / 13));
  const noAisle = o.aisle === false;
  const aoB = o.aoBack ?? 1;
  const aoAt = (t: number) => lerp(1, aoB, clamp((t - 0.45) / 0.55, 0, 1));
  const hint: V3 = [-st.out[0], 1, -st.out[1]];
  const face: V3 = [-st.out[0], 0.3, -st.out[1]], rear: V3 = [st.out[0], 0, st.out[1]];
  const bk = o.back ?? S('paint', SEAT_BACK, { glow: o.seat.glow, rough: 0.6, wear: 0.5 });
  const gap = noAisle ? 0 : 0.09 / secs;
  const seed = Math.abs(Math.round(st.P(0, d0)[0] * 7 + st.P(1, d1)[1] * 3));
  if (b.lo) {
    for (let s = 0; s < secs; s++) {
      const a = s / secs, e = (s + 1) / secs;
      b.set(o.seat);
      slab(b, subStrip(st, a + gap, e), d0, y0 + 0.3, d1, y1 + 0.3, hint, seatUV(seed + s, 0), [0.8, 0.8, aoB * 0.8, aoB * 0.8]);
      if (gap > 0) { b.set(o.riser); slab(b, subStrip(st, a, a + gap), d0, y0 + 0.1, d1, y1 + 0.1, hint, undefined, [1, 1, aoB, aoB]); }
    }
    return;
  }
  const n = b.hi ? rows : Math.max(1, Math.round(rows / 2.5));
  const dr = run / n, dy = (y1 - y0) / n;
  const hgt = o.bench ? 0.78 : 0.85;
  const hole = o.hole;
  for (let i = 0; i < n; i++) {
    const da = d0 + dr * i, db = da + dr, ya = y0 + dy * i, yb = ya + dy, a = aoAt(i / n);
    const v0 = i * 0.85;
    const cut = hole && b.hi && da >= hole.d0 - 0.01 && da < hole.d1 - 0.01;
    const spans: [number, number][] = cut ? [[0, hole.s0], [hole.s1, 1]] : [[0, 1]];
    b.set(o.riser);
    for (const [p, q] of spans) {
      const sp = cut ? subStrip(st, p, q) : st;
      if (b.hi) {
        slab(b, sp, da, ya, db, ya, UP, undefined, [a * 0.85, a * 0.85, a * 0.6, a * 0.6]);
        riser(b, sp, db, ya, yb, true, undefined, [a * 0.55, a * 0.55, a * 0.9, a * 0.9]);
      } else slab(b, sp, da, ya, db, yb, hint, undefined, [a * 0.8, a * 0.8, a * 0.7, a * 0.7]);
    }
    const w = dist(st.P(0, da), st.P(1, da));
    for (let s = 0; s < secs; s++) for (const [p, q] of spans) {
      const f0 = Math.max(p, s / secs + gap), f1 = Math.min(q, (s + 1) / secs - 0.004);
      const sw = (f1 - f0) * w;
      if (sw < 0.6) continue;
      const ss = subStrip(st, f0, f1);
      if (b.hi) {
        const dd = da + dr * 0.6, top = dd + dr * 0.16;
        const A0 = ss.P(0, dd), A1 = ss.P(1, dd), B0 = ss.P(0, top), B1 = ss.P(1, top);
        b.set(bk);
        slab(b, ss, dd - dr * 0.36, ya + 0.42, dd, ya + 0.42, UP, undefined, [a, a, a * 0.6, a * 0.6]);
        slab(b, ss, top + 0.03, ya + 0.2, top + 0.03, ya + hgt - 0.04, rear, undefined, [a * 0.5, a * 0.5, a * 0.85, a * 0.85]);
        if (o.bench) riser(b, ss, dd - dr * 0.36, ya + 0.3, ya + 0.42, true, undefined, [a * 0.7, a * 0.7, a, a]);
        else riser(b, ss, top + 0.01, ya + 0.4, ya + hgt - 0.06, true, undefined, [a * 0.4, a * 0.4, a * 0.5, a * 0.5]);
        // individual seat backs (or bench planks) with small gaps between them
        const pitch = o.bench ? 3 : 0.56;
        const cnt = Math.max(1, Math.round(sw / pitch)), g = (o.bench ? 0.04 : 0.05) / sw;
        b.set(o.seat);
        for (let k = 0; k < cnt; k++) {
          const t0 = k / cnt + g, t1 = (k + 1) / cnt - g;
          q4(b, v3(lerp2(A0, A1, t0), ya + 0.4), v3(lerp2(A0, A1, t1), ya + 0.4), v3(lerp2(B0, B1, t1), ya + hgt), v3(lerp2(B0, B1, t0), ya + hgt), face, seatUV(seed + k * 7 + i * 3, v0), [a * 0.7, a * 0.7, a, a]);
        }
      } else {
        b.set(o.seat);
        slab(b, ss, da + dr * 0.2, ya + dy * 0.2, da + dr * 0.55, ya + dy * 0.55 + hgt, face, seatUV(seed + s + i, v0), [a * 0.65, a * 0.65, a, a]);
        b.set(bk);
        slab(b, ss, da + dr * 0.55, ya + dy * 0.55 + hgt, db, yb, UP, undefined, [a, a, a * 0.55, a * 0.55]);
      }
    }
  }
  if (b.hi && o.rails !== false && !noAisle) {
    b.set(lit(STEEL_LT, 0.3));
    for (let s = 0; s < secs; s++) {
      const f = (s + 0.045) / secs;
      const A = lerp2(st.P(0, d0 + 1), st.P(1, d0 + 1), f), B = lerp2(st.P(0, d1 - 0.5), st.P(1, d1 - 0.5), f);
      b.beam(v3(A, y0 + 1.1), v3(B, y1 + 0.9), 0.05);
      const np = Math.max(2, Math.round(run / 4));
      for (let k = 0; k <= np; k++) { const t = k / np, p = lerp2(A, B, t), y = lerp(y0 + 0.3, y1, t); b.box(p[0], y - 0.3, p[1], 0.05, 1.15, 0.05, 'bt'); }
    }
  }
}

/** Footprint of a vomitory portal, to pass to tier() so the rows stop around it. */
export function vomHole(st: Strip, s: number, d: number, slope: number, w = 3, snap?: [number, number, number]): Hole {
  const mid = dist(st.P(0, d), st.P(1, d)), h = w / mid / 2;
  let a = d, c = d + Math.min(2.4 / slope, 4.5);
  if (snap) {
    // align with the rows tier() will build
    const [t0, t1, row] = snap, dr = (t1 - t0) / Math.max(1, Math.round((t1 - t0) / row));
    a = t0 + Math.round((a - t0) / dr) * dr; c = t0 + Math.round((c - t0) / dr) * dr;
  }
  return { s0: s - h, s1: s + h, d0: a, d1: c };
}

/** Vomitory: a sunken passage running into a dark portal under the rows behind. */
export function vomitory(b: Builder, st: Strip, h: Hole, y: number, slope: number) {
  if (b.lo) return;
  const ss = subStrip(st, h.s0, h.s1);
  const L = h.d1 - h.d0, top = y + L * slope + 0.5, floor = top - 2.5;
  const wallS = S('concrete', 0x5e5c58, { glow: 0.18, wear: 0.75 });
  if (!b.hi) {
    b.set(lit(DARK, 0.1, 0.5)); slab(b, ss, h.d0 + L * 0.3, y + L * 0.3 * slope + 0.9, h.d1, top + 0.9);
    return;
  }
  b.set(lit(CONC_DK, 0.3, 0.55)); slab(b, ss, h.d0, floor, h.d1 + 1, floor);
  b.set(lit(DARK, 0.08, 0.35)); riser(b, ss, h.d1 + 0.9, floor, top + 0.6);
  b.set(lit(DARK, 0.1, 0.4)); slab(b, ss, h.d1, top + 0.1, h.d1 + 1, top + 0.1, DOWN);
  b.set(wallS);
  riser(b, ss, h.d0, floor, y, false);
  riser(b, ss, h.d1 - 0.02, top - 0.25, top + 0.5);
  slab(b, ss, h.d1 - 0.02, top + 0.5, h.d1 + 1.2, top + 0.5);
  for (const k of [0, 1] as const) {
    const A = ss.P(k, h.d0), B = ss.P(k, h.d1), dir = norm(sub(B, A)), l = dist(A, B);
    const across = sub(ss.P(1, h.d0), ss.P(0, h.d0)), inn = k ? mul(across, -1) : across;
    const pts: P2[] = [[0, floor], [l + 1.2, floor], [l + 1.2, top + 0.5], [l, top + 0.5], [0, y + 0.6]];
    b.set(lit(wallS, 0.18, 0.75)); sidePoly(b, A, dir, pts, inn);
    b.set(wallS); sidePoly(b, A, dir, pts, mul(inn, -1));
    rail(b, v3(A, y + 0.6), v3(B, top + 0.5), 0.7, lit(STEEL, 0.3));
  }
  rail(b, v3(ss.P(0, h.d1), top + 0.5), v3(ss.P(1, h.d1), top + 0.5), 0.7, lit(STEEL, 0.3));
  b.set(lamp(0xffe0b0, 0.7)); riser(b, subStrip(ss, 0.35, 0.65), h.d1 + 0.85, top - 0.7, top - 0.55);
}

/** Cheap railing between two points. */
export function rail(b: Builder, p: V3, q: V3, h = 1.05, s: Surf = STEEL, style: number = CUT.bars) {
  if (b.lo) return;
  const l = Math.hypot(q[0] - p[0], q[2] - p[2]);
  b.with(s, () => {
    if (b.hi) {
      b.beam([p[0], p[1] + h, p[2]], [q[0], q[1] + h, q[2]], 0.07);
      const n = Math.max(1, Math.round(l / 3));
      for (let k = 0; k < n; k++) { const t = k / n; b.box(lerp(p[0], q[0], t), lerp(p[1], q[1], t), lerp(p[2], q[2], t), 0.06, h, 0.06, 'bt'); }
    }
  });
  b.with({ ...s, kind: 'cutout', aux: style }, () => b.quad(p, q, [q[0], q[1] + h, q[2]], [p[0], p[1] + h, p[2]], [[0, 0], [l, 0], [l, h], [0, h]]));
}

/** One of the four generic adverts in the atlas (0 red, 1 blue, 2 orange, 3 white). */
export function adUV(i: number, u0 = 0.02, u1 = 0.98): P2[] {
  const k = ((i % 4) + 4) % 4, v1 = 1 - k * 0.25 - 0.01, v0 = 1 - (k + 1) * 0.25 + 0.015;
  return decalUV('ad', u0, v0, u1, v1);
}
export function ad(b: Builder, i: number, x0: number, y0: number, x1: number, y1: number, z = 0.03, glow = 0.35, screen = false) {
  b.with(screen ? { kind: 'decal', aux: 2, glow } : { kind: 'decal', aux: 0, glow, color: 0xc4c0b8 }, () => b.panel(x0, y0, x1, y1, z, adUV(i)));
}

/** Flat-shaded or smooth loft through rings of points (closed rings). */
export function loft(b: Builder, rings: V3[][], o: { closed?: boolean; capA?: boolean; capB?: boolean; su?: number; sv?: number; flip?: boolean } = {}) {
  const closed = o.closed ?? true, n = rings[0].length, m = rings.length;
  const P = (i: number, j: number) => rings[clamp(i, 0, m - 1)][closed ? (j + n) % n : clamp(j, 0, n - 1)];
  const cen = (i: number): V3 => { const r = rings[i]; const c: V3 = [0, 0, 0]; for (const p of r) { c[0] += p[0] / n; c[1] += p[1] / n; c[2] += p[2] / n; } return c; };
  const N = (i: number, j: number): V3 => {
    const a = P(i, j - 1), c = P(i, j + 1), d = P(i - 1, j), e = P(i + 1, j);
    const ux = c[0] - a[0], uy = c[1] - a[1], uz = c[2] - a[2], vx = e[0] - d[0], vy = e[1] - d[1], vz = e[2] - d[2];
    const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
    return [x / l, y / l, z / l];
  };
  // decide orientation from the middle ring
  const mi = m >> 1, mc = cen(mi), mp = P(mi, 0), mn = N(mi, 0);
  let flip = (mp[0] - mc[0]) * mn[0] + (mp[1] - mc[1]) * mn[1] + (mp[2] - mc[2]) * mn[2] < 0;
  if (o.flip) flip = !flip;
  const sg = flip ? -1 : 1, i0 = b.count, W = closed ? n + 1 : n;
  for (let i = 0; i < m; i++) for (let j = 0; j < W; j++) {
    const p = P(i, j), q = N(i, j);
    b.vert(p[0], p[1], p[2], q[0] * sg, q[1] * sg, q[2] * sg, (j / n) * (o.su ?? 4), (i / (m - 1)) * (o.sv ?? 4));
  }
  for (let i = 0; i < m - 1; i++) for (let j = 0; j < W - 1; j++) {
    const a = i0 + i * W + j, c = a + 1, d = a + W + 1, e = a + W;
    if (!flip) b.quadI(a, c, d, e); else b.quadI(c, a, e, d);
  }
  const cap = (i: number, other: number) => {
    const c = cen(i), oc = cen(other), h: V3 = [c[0] - oc[0], c[1] - oc[1], c[2] - oc[2]];
    for (let j = 0; j < n; j++) q3(b, c, rings[i][j], rings[i][(j + 1) % n], h);
  };
  if (o.capA) cap(0, 1);
  if (o.capB) cap(m - 1, m - 2);
}

/** Swept round tube along a 3D path with per-point radius. */
export function pipe(b: Builder, path: V3[], r: number | ((t: number) => number), seg = 8, caps = true, flat = 1) {
  const pts = path.map((p) => new THREE.Vector3(...p));
  const rings: V3[][] = [];
  let nrm = new THREE.Vector3(0, 0, 1);
  pts.forEach((p, i) => {
    const t = new THREE.Vector3().subVectors(pts[Math.min(i + 1, pts.length - 1)], pts[Math.max(i - 1, 0)]).normalize();
    if (i === 0 && Math.abs(t.dot(nrm)) > 0.9) nrm.set(1, 0, 0);
    nrm = nrm.clone().addScaledVector(t, -nrm.dot(t)).normalize();
    const bn = new THREE.Vector3().crossVectors(t, nrm);
    const rr = typeof r === 'number' ? r : r(i / (pts.length - 1));
    const ring: V3[] = [];
    for (let k = 0; k < seg; k++) {
      const a = (k / seg) * Math.PI * 2, c = Math.cos(a) * rr * flat, s = Math.sin(a) * rr;
      ring.push([p.x + nrm.x * c + bn.x * s, p.y + nrm.y * c + bn.y * s, p.z + nrm.z * c + bn.z * s]);
    }
    rings.push(ring);
  });
  loft(b, rings, { capA: caps, capB: caps });
}
export function curve(pts: V3[], n: number): V3[] {
  return new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))).getPoints(n).map((p) => [p.x, p.y, p.z] as V3);
}

/** Arched opening spandrel: fills the wall above an arch from x0..x1, spring ys, up to top, with reveal depth. */
export function archHead(b: Builder, x0: number, x1: number, ys: number, top: number, rise: number, depth: number, z = 0) {
  const seg = b.q(10, 6, 3), cx = (x0 + x1) / 2, r = (x1 - x0) / 2;
  for (let k = 0; k < seg; k++) {
    const a0 = Math.PI - (k / seg) * Math.PI, a1 = Math.PI - ((k + 1) / seg) * Math.PI;
    const ax = cx + Math.cos(a0) * r, ay = ys + Math.sin(a0) * rise, bx = cx + Math.cos(a1) * r, by = ys + Math.sin(a1) * rise;
    b.quad([ax, ay, z], [bx, by, z], [bx, top, z], [ax, top, z]);
    if (depth > 0) b.quad([ax, ay, z], [ax, ay, z - depth], [bx, by, z - depth], [bx, by, z], undefined, [0.8, 0.5, 0.5, 0.8]);
  }
}
/** Arch ring (voussoirs) on the wall face. */
export function archBand(b: Builder, x0: number, x1: number, ys: number, rise: number, w: number, d: number) {
  const seg = b.q(10, 6, 3), cx = (x0 + x1) / 2, r = (x1 - x0) / 2;
  for (let k = 0; k < seg; k++) {
    const a0 = Math.PI - (k / seg) * Math.PI, a1 = Math.PI - ((k + 1) / seg) * Math.PI;
    const I = (a: number, e: number, z: number): V3 => [cx + Math.cos(a) * (r + e), ys + Math.sin(a) * (rise + e), z];
    b.quad(I(a0, 0, d), I(a1, 0, d), I(a1, w, d), I(a0, w, d));
    if (b.hi) {
      b.quad(I(a0, w, d), I(a1, w, d), I(a1, w, 0), I(a0, w, 0));
      b.quad(I(a0, 0, 0), I(a1, 0, 0), I(a1, 0, d), I(a0, 0, d));
    }
  }
}
/** Fill an arched opening with the current surface (uv 0..1 when unit). */
export function archFill(b: Builder, x0: number, x1: number, y0: number, ys: number, rise: number, z: number, unit = true) {
  const seg = b.q(10, 6, 3), cx = (x0 + x1) / 2, r = (x1 - x0) / 2, H = ys + rise - y0;
  const V = (x: number, y: number) => b.vert(x, y, z, 0, 0, 1, unit ? (x - x0) / (x1 - x0) : x, unit ? (y - y0) / H : y);
  const c = V(cx, ys), i0 = b.count;
  V(x0, y0); V(x1, y0);
  for (let k = 0; k <= seg; k++) { const a = (k / seg) * Math.PI; V(cx + Math.cos(a) * r, ys + Math.sin(a) * rise); }
  for (let k = 0; k < seg + 2; k++) b.tri(c, i0 + k, i0 + ((k + 1) % (seg + 3)));
}
