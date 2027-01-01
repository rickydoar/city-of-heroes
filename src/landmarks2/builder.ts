import * as THREE from 'three';
import { Frame, V2, V3, rng } from './path';

export const L = { Rivet: 0, Paint: 1, Concrete: 2, Asphalt: 3, Walk: 4, Cable: 5, Lamp: 6, Grate: 7, Rubble: 8, Road: 9 } as const;
export type L = (typeof L)[keyof typeof L];
/** Metres covered by one texture tile, per layer. */
const TILE = [4.27, 3, 6, 4, 3, 1, 1, 1, 2, 1];

export interface Mat { layer: L; c: [number, number, number] }
export function mat(layer: L, hex: number, k = 1): Mat {
  const c = new THREE.Color(hex);
  return { layer, c: [c.r * k, c.g * k, c.b * k] };
}

class Buf<T extends Float32Array | Uint8Array | Int8Array | Uint16Array | Uint32Array> {
  a: T; n = 0;
  constructor(private C: new (n: number) => T, cap = 4096) { this.a = new C(cap); }
  need(k: number) {
    if (this.n + k <= this.a.length) return;
    const b = new this.C(Math.max(this.a.length * 2, this.n + k));
    b.set(this.a as any); this.a = b;
  }
  out() { return this.a.slice(0, this.n) as T; }
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const mad = (a: V3, b: V3, k: number): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
export const v3 = { sub, cross, dot, len, norm, mad, add: (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]], mix: (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t] };

/** Accumulates merged geometry in world space. */
export class Geo {
  pos = new Buf(Float32Array); nor = new Buf(Int8Array); uv = new Buf(Float32Array);
  col = new Buf(Uint8Array); aux = new Buf(Uint8Array); seg = new Buf(Uint16Array); idx = new Buf(Uint32Array);
  count = 0;
  m: Mat = mat(L.Paint, 0x808080);
  ao = 1; glow = 0; glowId = 0; segId = 0; param = 0;
  /** Solid structure (towers, piers) takes surface damage but is never holed. */
  solid = false;
  /** Optional per-vertex overrides evaluated while emitting. */
  glowFn: ((p: V3, n: V3) => number) | null = null;
  aoFn: ((p: V3, n: V3) => number) | null = null;
  jitter = 0.07;
  private r = rng(11);
  private k = 1; private ou = 0; private ov = 0;

  use(m: Mat, ao = 1) { this.m = m; this.ao = ao; return this; }
  vary() { this.k = 1 + (this.r() - 0.5) * 2 * this.jitter; this.ou = this.r() * 7; this.ov = this.r() * 7; }

  vert(p: V3, n: V3, u: number, v: number, raw = false) {
    const tile = raw ? 1 : TILE[this.m.layer];
    this.pos.need(3); this.nor.need(4); this.uv.need(2); this.col.need(4); this.aux.need(4); this.seg.need(1);
    let a = this.pos.a, i = this.pos.n; a[i] = p[0]; a[i + 1] = p[1]; a[i + 2] = p[2]; this.pos.n += 3;
    const b = this.nor.a; i = this.nor.n; b[i] = Math.round(n[0] * 127); b[i + 1] = Math.round(n[1] * 127); b[i + 2] = Math.round(n[2] * 127); this.nor.n += 4;
    a = this.uv.a; i = this.uv.n; a[i] = u / tile; a[i + 1] = v / tile; this.uv.n += 2;
    const c = this.col.a; i = this.col.n;
    const ao = this.aoFn ? this.ao * this.aoFn(p, n) : this.ao;
    // colour stored with sqrt encoding for precision in the darks
    c[i] = Math.min(255, Math.sqrt(this.m.c[0] * this.k) * 255); c[i + 1] = Math.min(255, Math.sqrt(this.m.c[1] * this.k) * 255);
    c[i + 2] = Math.min(255, Math.sqrt(this.m.c[2] * this.k) * 255); c[i + 3] = Math.max(0, Math.min(255, ao * 255)); this.col.n += 4;
    const x = this.aux.a; i = this.aux.n;
    const g = this.glowFn ? this.glowFn(p, n) : this.glow;
    x[i] = this.m.layer + (this.solid ? 16 : 0); x[i + 1] = Math.max(0, Math.min(255, g * 127)); x[i + 2] = this.glowId; x[i + 3] = this.param; this.aux.n += 4;
    this.seg.a[this.seg.n++] = this.segId;
    return this.count++;
  }
  tri(a: number, b: number, c: number) { this.idx.need(3); const q = this.idx.a, i = this.idx.n; q[i] = a; q[i + 1] = b; q[i + 2] = c; this.idx.n += 3; }
  quadI(a: number, b: number, c: number, d: number) { this.tri(a, b, c); this.tri(a, c, d); }

  /** Planar quad, counter-clockwise seen from outside. UVs from the edges in metres. */
  quad(a: V3, b: V3, c: V3, d: V3, u0 = this.ou, v0 = this.ov, swap = false) {
    const e1 = sub(b, a), e2 = sub(d, a);
    let n = cross(e1, e2);
    if (len(n) < 1e-8) n = cross(sub(c, b), sub(d, b));
    n = norm(n);
    const w = len(e1), h = len(e2), w2 = len(sub(c, d));
    const V = (p: V3, u: number, v: number) => (swap ? this.vert(p, n, u0 + v, v0 + u) : this.vert(p, n, u0 + u, v0 + v));
    this.quadI(V(a, 0, 0), V(b, w, 0), V(c, (w + w2) / 2, h), V(d, (w - w2) / 2, h));
  }
  /** Quad whose facing is forced toward `out`. */
  quadO(a: V3, b: V3, c: V3, d: V3, out: V3, swap = false) {
    const n = cross(sub(c, a), sub(d, b));
    if (dot(n, out) < 0) this.quad(b, a, d, c, this.ou, this.ov, swap); else this.quad(a, b, c, d, this.ou, this.ov, swap);
  }
  triO(a: V3, b: V3, c: V3, out: V3) {
    let n = norm(cross(sub(b, a), sub(c, a)));
    if (dot(n, out) < 0) { [b, c] = [c, b]; n = [-n[0], -n[1], -n[2]]; }
    const e = norm(sub(b, a)), f = cross(n, e), q = sub(c, a);
    this.tri(this.vert(a, n, 0, 0), this.vert(b, n, len(sub(b, a)), 0), this.vert(c, n, dot(q, e), dot(q, f)));
  }

  /** Oriented box from centre and three half-extent axes. */
  obox(c: V3, X: V3, Y: V3, Z: V3, skip = 0) {
    this.vary();
    const P = (i: number, j: number, k: number): V3 => [c[0] + X[0] * i + Y[0] * j + Z[0] * k, c[1] + X[1] * i + Y[1] * j + Z[1] * k, c[2] + X[2] * i + Y[2] * j + Z[2] * k];
    const neg = (a: V3): V3 => [-a[0], -a[1], -a[2]];
    const long = len(X) > len(Y) * 1.5;
    // faces: 1 +X, 2 -X, 4 +Y, 8 -Y, 16 +Z, 32 -Z
    if (!(skip & 1)) this.quadO(P(1, -1, -1), P(1, -1, 1), P(1, 1, 1), P(1, 1, -1), X);
    if (!(skip & 2)) this.quadO(P(-1, -1, -1), P(-1, -1, 1), P(-1, 1, 1), P(-1, 1, -1), neg(X));
    if (!(skip & 4)) this.quadO(P(-1, 1, -1), P(1, 1, -1), P(1, 1, 1), P(-1, 1, 1), Y, long);
    if (!(skip & 8)) this.quadO(P(-1, -1, -1), P(1, -1, -1), P(1, -1, 1), P(-1, -1, 1), neg(Y), long);
    if (!(skip & 16)) this.quadO(P(-1, -1, 1), P(1, -1, 1), P(1, 1, 1), P(-1, 1, 1), Z, long);
    if (!(skip & 32)) this.quadO(P(-1, -1, -1), P(1, -1, -1), P(1, 1, -1), P(-1, 1, -1), neg(Z), long);
  }
  /** Box in a frame: t0..t1 along, s0..s1 across, y0..y1. */
  box(F: Frame, t0: number, t1: number, s0: number, s1: number, y0: number, y1: number, skip = 0) {
    const ht = Math.abs(t1 - t0) / 2, hs = Math.abs(s1 - s0) / 2, hy = Math.abs(y1 - y0) / 2;
    this.obox(F.at((t0 + t1) / 2, (s0 + s1) / 2, (y0 + y1) / 2), [F.ux * ht, 0, F.uz * ht], [0, hy, 0], [-F.uz * hs, 0, F.ux * hs], skip);
  }

  private basis(a: V3, b: V3, up: V3): [V3, V3, V3, number] {
    const d = sub(b, a), l = len(d), D = norm(d);
    let S = cross(D, up);
    if (len(S) < 1e-4) S = cross(D, [1, 0, 0.01]);
    S = norm(S);
    return [D, S, cross(S, D), l];
  }
  /** Rectangular member from a to b: w across, h in the `up` direction. */
  beam(a: V3, b: V3, w: number, h: number, up: V3 = [0, 1, 0], caps = false) {
    const [, S, U, l] = this.basis(a, b, up);
    if (l < 1e-4) return;
    this.vary();
    const C = (p: V3, i: number, j: number) => mad(mad(p, S, i * w / 2), U, j * h / 2);
    const ring: V2[] = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let i = 0; i < 4; i++) {
      const p = ring[i], q = ring[(i + 1) % 4];
      const out = mad(mad([0, 0, 0], S, p[0] + q[0]), U, p[1] + q[1]);
      const fw = i % 2 ? h : w;
      // centre the member on a rivet seam so edges carry rivet rows
      const u0 = this.m.layer === L.Rivet ? 1.0675 * (1 + (i & 1)) - fw / 2 : this.ou;
      let A = C(a, p[0], p[1]), B = C(a, q[0], q[1]), Cc = C(b, q[0], q[1]), Dd = C(b, p[0], p[1]);
      if (dot(cross(sub(B, A), sub(Dd, A)), out) < 0) { [A, B] = [B, A]; [Cc, Dd] = [Dd, Cc]; }
      this.quad(A, B, Cc, Dd, u0, this.ov);
    }
    if (caps) {
      const D = norm(sub(b, a));
      this.quadO(C(a, -1, -1), C(a, 1, -1), C(a, 1, 1), C(a, -1, 1), [-D[0], -D[1], -D[2]]);
      this.quadO(C(b, -1, -1), C(b, 1, -1), C(b, 1, 1), C(b, -1, 1), D);
    }
  }
  /** I-section member. */
  ibeam(a: V3, b: V3, w: number, h: number, up: V3 = [0, 1, 0], f = 0.16) {
    const [, , U] = this.basis(a, b, up);
    const t = h * f;
    const ao = this.ao;
    this.ao = ao * 0.72;
    this.beam(a, b, w * 0.28, h - t * 2, up);
    this.ao = ao;
    for (const k of [-1, 1]) this.beam(mad(a, U, k * (h - t) / 2), mad(b, U, k * (h - t) / 2), w, t, up);
  }

  /** Loft between horizontal rings given in frame coords [t, s]. Rings must share vertex count. */
  loft(F: Frame, rings: { y: number; pts: V2[] }[], capTop = true, capBot = false, smoothN = false) {
    this.vary();
    const n = rings[0].pts.length;
    let area = 0;
    const r0 = rings[0].pts;
    for (let i = 0; i < n; i++) { const p = r0[i], q = r0[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
    const sg = area > 0 ? 1 : -1;
    let u = this.ou;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const w = Math.hypot(r0[j][0] - r0[i][0], r0[j][1] - r0[i][1]);
      for (let k = 0; k < rings.length - 1; k++) {
        const A = rings[k], B = rings[k + 1];
        let p = A.pts[i], q = A.pts[j];
        if (Math.hypot(q[0] - p[0], q[1] - p[1]) < 1e-4) { p = B.pts[i]; q = B.pts[j]; }
        const et = (q[1] - p[1]) * sg, es = -(q[0] - p[0]) * sg;
        const out: V3 = [F.ux * et - F.uz * es, 0, F.uz * et + F.ux * es];
        let a = F.at(A.pts[i][0], A.pts[i][1], A.y), b = F.at(A.pts[j][0], A.pts[j][1], A.y);
        let c = F.at(B.pts[j][0], B.pts[j][1], B.y), d = F.at(B.pts[i][0], B.pts[i][1], B.y);
        let nn = cross(sub(c, a), sub(d, b));
        if (len(nn) < 1e-7) continue;
        if (dot(nn, out) < 0) { [a, b] = [b, a]; [c, d] = [d, c]; nn = [-nn[0], -nn[1], -nn[2]]; }
        nn = norm(nn);
        const ww = Math.max(w, 0.01);
        if (smoothN) {
          const cen = (r: V2[]) => r.reduce((s, v) => [s[0] + v[0] / n, s[1] + v[1] / n], [0, 0]);
          const ca = cen(A.pts), cA = F.at(ca[0], ca[1], A.y);
          const rn = (v: V3): V3 => norm([v[0] - cA[0], nn[1] * Math.hypot(v[0] - cA[0], v[2] - cA[2]) / Math.max(0.2, Math.hypot(nn[0], nn[2])), v[2] - cA[2]]);
          this.quadI(this.vert(a, rn(a), u, A.y), this.vert(b, rn(b), u + ww, A.y), this.vert(c, rn(c), u + ww, B.y), this.vert(d, rn(d), u, B.y));
        } else this.quadI(this.vert(a, nn, u, A.y), this.vert(b, nn, u + ww, A.y), this.vert(c, nn, u + ww, B.y), this.vert(d, nn, u, B.y));
      }
      u += w;
    }
    if (capTop) this.cap(F, rings[rings.length - 1].pts, rings[rings.length - 1].y, 1);
    if (capBot) this.cap(F, rings[0].pts, rings[0].y, -1);
  }
  cap(F: Frame, pts: V2[], y: number, dir: number) {
    const tris = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p[0], p[1])), []);
    const n: V3 = [0, dir, 0];
    const base = this.count;
    for (const p of pts) this.vert(F.at(p[0], p[1], y), n, p[0], p[1]);
    for (const [a, b, c] of tris) {
      const cr = (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);
      // (t, s) -> (x, z): positive cross in (t, s) faces down
      if ((cr > 0) === (dir > 0)) this.tri(base + a, base + c, base + b); else this.tri(base + a, base + b, base + c);
    }
  }
  prism(F: Frame, pts: V2[], y0: number, y1: number, capTop = true, capBot = false) { this.loft(F, [{ y: y0, pts }, { y: y1, pts }], capTop, capBot); }

  /** Extrude a 2D outline in the (s, y) plane along t. */
  extrudeT(F: Frame, pts: V2[], t0: number, t1: number) {
    this.vary();
    const n = pts.length;
    let area = 0;
    for (let i = 0; i < n; i++) { const p = pts[i], q = pts[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
    const sg = area > 0 ? 1 : -1;
    for (let i = 0; i < n; i++) {
      const p = pts[i], q = pts[(i + 1) % n];
      const os = (q[1] - p[1]) * sg, oy = -(q[0] - p[0]) * sg;
      this.quadO(F.at(t0, p[0], p[1]), F.at(t1, p[0], p[1]), F.at(t1, q[0], q[1]), F.at(t0, q[0], q[1]), [-F.uz * os, oy, F.ux * os]);
    }
    const tris = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p[0], p[1])), []);
    for (const [t, d] of [[t0, -1], [t1, 1]]) {
      const nn: V3 = [F.ux * d, 0, F.uz * d], base = this.count;
      for (const p of pts) this.vert(F.at(t, p[0], p[1]), nn, p[0], p[1]);
      for (const [a, b, c] of tris) {
        const cr = (pts[b][0] - pts[a][0]) * (pts[c][1] - pts[a][1]) - (pts[b][1] - pts[a][1]) * (pts[c][0] - pts[a][0]);
        // s x y = -t
        if ((cr > 0) === (d > 0)) this.tri(base + a, base + c, base + b); else this.tri(base + a, base + b, base + c);
      }
    }
  }
  /** Extrude a 2D outline in the (t, y) plane along s. */
  extrudeS(F: Frame, pts: V2[], s0: number, s1: number) {
    // rotated frame: new t = old s, new s = -old t
    const G = new Frame(F.ox, F.oz, -F.uz, F.ux);
    this.extrudeT(G, pts.map((p) => [-p[0], p[1]] as V2), s0, s1);
  }

  /** Smooth tube along a polyline. */
  tube(pts: V3[], r: number | ((i: number) => number), sides = 8, caps = false) {
    this.vary();
    const R = typeof r === 'number' ? () => r : r;
    let S: V3 | null = null, acc = 0, prev = -1;
    for (let i = 0; i < pts.length; i++) {
      const D = norm(sub(pts[Math.min(pts.length - 1, i + 1)], pts[Math.max(0, i - 1)]));
      if (!S) { S = cross(D, Math.abs(D[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]); }
      S = norm(mad(S, D, -dot(S, D)));
      const U = cross(S, D);
      if (i) acc += len(sub(pts[i], pts[i - 1]));
      const base = this.count, rr = R(i);
      for (let k = 0; k <= sides; k++) {
        const a = (k / sides) * Math.PI * 2;
        const n = mad(mad([0, 0, 0], S, Math.cos(a)), U, Math.sin(a));
        this.vert(mad(pts[i], n, rr), n, (k / sides) * rr * 6.283, acc);
      }
      if (prev >= 0) for (let k = 0; k < sides; k++) this.quadI(prev + k, base + k, base + k + 1, prev + k + 1);
      prev = base;
      if (caps && (i === 0 || i === pts.length - 1)) {
        const nn: V3 = i === 0 ? [-D[0], -D[1], -D[2]] : D;
        const c = this.vert(pts[i], nn, 0, 0), b0 = this.count;
        for (let k = 0; k <= sides; k++) { const a = (k / sides) * Math.PI * 2; this.vert(mad(mad(pts[i], S, Math.cos(a) * rr), U, Math.sin(a) * rr), nn, Math.cos(a) * rr, Math.sin(a) * rr); }
        for (let k = 0; k < sides; k++) i === 0 ? this.tri(c, b0 + k, b0 + k + 1) : this.tri(c, b0 + k + 1, b0 + k);
      }
    }
  }

  build(): THREE.BufferGeometry | null {
    if (!this.idx.n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.out(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.out(), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv.out(), 2));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col.out(), 4, true));
    g.setAttribute('aAux', new THREE.BufferAttribute(this.aux.out(), 4, false));
    g.setAttribute('aSeg', new THREE.BufferAttribute(this.seg.out(), 1));
    const idx = this.idx.out();
    g.setIndex(new THREE.BufferAttribute(this.count < 65535 ? Uint16Array.from(idx) : idx, 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

/** Chamfered rectangle in (t, s). */
export function rect(ct: number, cs: number, ht: number, hs: number, ch = 0): V2[] {
  if (ch <= 0) return [[ct - ht, cs - hs], [ct + ht, cs - hs], [ct + ht, cs + hs], [ct - ht, cs + hs]];
  return [[ct - ht + ch, cs - hs], [ct + ht - ch, cs - hs], [ct + ht, cs - hs + ch], [ct + ht, cs + hs - ch], [ct + ht - ch, cs + hs], [ct - ht + ch, cs + hs], [ct - ht, cs + hs - ch], [ct - ht, cs - hs + ch]];
}
export function ellipse(ct: number, cs: number, rt: number, rs: number, n = 24, e = 2): V2[] {
  const o: V2[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
    o.push([ct + rt * Math.sign(c) * Math.abs(c) ** (2 / e), cs + rs * Math.sign(s) * Math.abs(s) ** (2 / e)]);
  }
  return o;
}

/** Camera-facing thin members (suspenders, wires, balusters) with a minimum pixel width. */
export class Wires {
  pos = new Buf(Float32Array); dir = new Buf(Float32Array); par = new Buf(Float32Array); col = new Buf(Uint8Array); seg = new Buf(Uint16Array); idx = new Buf(Uint32Array);
  count = 0; segId = 0;
  /** r: radius in metres. strands: number of ropes drawn across the ribbon when close. */
  add(a: V3, b: V3, r: number, m: Mat, strands = 1, glow = 0, pieces = 0) {
    const D = sub(b, a);
    if (!pieces) pieces = Math.max(1, Math.min(6, Math.ceil(len(D) / 30)));
    const base = this.count;
    for (let i = 0; i <= pieces; i++) {
      const p = v3.mix(a, b, i / pieces);
      for (const side of [-1, 1]) {
        this.pos.need(3); this.dir.need(3); this.par.need(4); this.col.need(4); this.seg.need(1);
        this.pos.a.set(p, this.pos.n); this.pos.n += 3;
        this.dir.a.set(D, this.dir.n); this.dir.n += 3;
        this.par.a.set([side, r, strands, i / pieces], this.par.n); this.par.n += 4;
        this.col.a.set([Math.sqrt(m.c[0]) * 255, Math.sqrt(m.c[1]) * 255, Math.sqrt(m.c[2]) * 255, Math.min(255, glow * 255)], this.col.n); this.col.n += 4;
        this.seg.a[this.seg.n++] = this.segId;
        this.count++;
      }
      if (i) { const k = base + (i - 1) * 2; this.idx.need(6); this.idx.a.set([k, k + 1, k + 3, k, k + 3, k + 2], this.idx.n); this.idx.n += 6; }
    }
  }
  build() {
    if (!this.idx.n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.out(), 3));
    g.setAttribute('aDir', new THREE.BufferAttribute(this.dir.out(), 3));
    g.setAttribute('aPar', new THREE.BufferAttribute(this.par.out(), 4));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col.out(), 4, true));
    g.setAttribute('aSeg', new THREE.BufferAttribute(this.seg.out(), 1));
    g.setIndex(new THREE.BufferAttribute(this.idx.out(), 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    g.boundingSphere!.radius += 5;
    return g;
  }
}
