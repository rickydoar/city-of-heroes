import * as THREE from 'three';

/** Layers of public/detail/albedo.jpg and data.jpg (order set by dev/detail/tools/build_textures.py). */
export const L = {
  plaster: 0, stone: 1, concrete: 2, stucco: 3, siding: 4, paint: 5, brick: 6, staves: 7, iron: 8, galv: 9, rust: 10,
  canvas: 11, clay: 12, glaze: 13, corrugated: 14, shingle: 15, louver: 16, fan: 17, room: 18, acFront: 19, acRusty: 20,
  acSide: 21, grime: 22, granite: 23, ashlar: 24, bitumen: 25, grate: 26, foliage: 27, solar: 28, worn: 29, clutter: 30, weather: 31,
} as const;
export const LAYER_COUNT = 32;
/** Metres covered by one repeat of each layer. */
export const LAYER_SCALE = [2.4, 1.8, 3, 2.2, 1.5, 1.6, 1.6, 2.2, 1.6, 2, 1.5, 1.4, 2.6, 2.2, 2.2, 2.4, 1.2, 1, 1, 1, 1, 1, 8, 1.5, 3.2, 4, 1, 0.8, 1, 1.8, 1, 6];
/** Layers stored in natural colour; the rest are neutral and expect a tint. */
export const NATURAL = new Set<number>([6, 7, 10, 12, 18, 19, 20, 21, 27, 28, 30]);

export const MODE = {
  fixed: 0, tintA: 1, tintB: 2, wall: 3, map: 4, mapA: 5, window: 6, sign: 7, lamp: 8, beacon: 9, glass: 10,
  awning: 11, ac: 12, paper: 13, mapB: 14, leaf: 15, clothA: 16, clothB: 17, cloth: 18,
} as const;

export type V3 = [number, number, number];
export interface Surf { l: number; c?: number; m?: number; metal?: number; rough?: number }

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Face skip bits for box(). */
export const SKIP = { px: 1, nx: 2, py: 4, ny: 8, pz: 16, nz: 32 } as const;

/**
 * Small mesh builder. Wall pieces use +X along the wall (left to right seen from outside), +Y up, +Z out of the wall.
 */
export class Geo {
  p: number[] = []; n: number[] = []; uv: number[] = []; c: number[] = []; m: number[] = []; idx: number[] = [];
  private s: Required<Surf> = { l: 0, c: 0xffffff, m: 0, metal: 0, rough: 1 };
  ao = 1;
  /** Optional per-vertex occlusion. */
  aoFn: ((x: number, y: number, z: number) => number) | null = null;
  private xf: THREE.Matrix4 | null = null;
  private stack: (THREE.Matrix4 | null)[] = [];
  private t = new THREE.Vector3();

  constructor(public lo = false) {}

  set(s: Surf) { this.s = { l: s.l, c: s.c ?? 0xffffff, m: s.m ?? MODE.fixed, metal: s.metal ?? 0, rough: s.rough ?? 1 }; return this; }
  get count() { return this.p.length / 3; }

  push(x: number, y: number, z: number, ry = 0, rx = 0, rz = 0) {
    this.stack.push(this.xf);
    const m = new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ')).setPosition(x, y, z);
    this.xf = this.xf ? this.xf.clone().multiply(m) : m;
    return this;
  }
  pop() { this.xf = this.stack.pop() ?? null; return this; }

  v(p: V3, n: V3, u = 0, v = 0, ao = 1) {
    let [x, y, z] = p, [nx, ny, nz] = n;
    if (this.xf) {
      this.t.set(x, y, z).applyMatrix4(this.xf); x = this.t.x; y = this.t.y; z = this.t.z;
      this.t.set(nx, ny, nz).transformDirection(this.xf); nx = this.t.x; ny = this.t.y; nz = this.t.z;
    }
    const i = this.count, s = this.s;
    this.p.push(x, y, z); this.n.push(nx, ny, nz); this.uv.push(u, v);
    const a = Math.max(0, Math.min(1, this.ao * ao * (this.aoFn ? this.aoFn(x, y, z) : 1)));
    this.c.push((s.c >> 16) & 255, (s.c >> 8) & 255, s.c & 255, Math.round(a * 255));
    this.m.push(s.l, s.m, Math.round(s.metal * 255), Math.round(s.rough * 255));
    return i;
  }

  /** Quad, counter-clockwise seen from the front. */
  quad(a: V3, b: V3, c: V3, d: V3, uvs?: number[], ao?: number[]) {
    const n = norm(cross(sub(b, a), sub(d, a)));
    const q = uvs ?? [0, 0, 1, 0, 1, 1, 0, 1];
    const i = this.v(a, n, q[0], q[1], ao?.[0]);
    this.v(b, n, q[2], q[3], ao?.[1]); this.v(c, n, q[4], q[5], ao?.[2]); this.v(d, n, q[6], q[7], ao?.[3]);
    this.idx.push(i, i + 1, i + 2, i, i + 2, i + 3);
    return this;
  }
  tri(a: V3, b: V3, c: V3) {
    const n = norm(cross(sub(b, a), sub(c, a)));
    const i = this.v(a, n, 0, 0); this.v(b, n, 1, 0); this.v(c, n, 0, 1);
    this.idx.push(i, i + 1, i + 2);
    return this;
  }
  /** Double-sided quad. */
  sheet(a: V3, b: V3, c: V3, d: V3, uvs?: number[], back = 0.7) {
    this.quad(a, b, c, d, uvs);
    const k = this.ao; this.ao = k * back;
    const q = uvs ?? [0, 0, 1, 0, 1, 1, 0, 1];
    this.quad(b, a, d, c, [q[2], q[3], q[0], q[1], q[6], q[7], q[4], q[5]]);
    this.ao = k;
    return this;
  }
  /** Front-facing rectangle in the XY plane. */
  rect(x0: number, y0: number, x1: number, y1: number, z: number, uvs?: number[]) {
    return this.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], uvs);
  }
  top(x0: number, z0: number, x1: number, z1: number, y: number, uvs?: number[]) {
    return this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0], uvs);
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip = 0) {
    if (!(skip & 16)) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    if (!(skip & 32)) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    if (!(skip & 1)) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    if (!(skip & 2)) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    if (!(skip & 4)) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    if (!(skip & 8)) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], undefined, [0.7, 0.7, 0.7, 0.7]);
    return this;
  }
  /** Box centred on x/z. */
  cbox(cx: number, y0: number, cz: number, w: number, h: number, d: number, skip = 0) {
    return this.box(cx - w / 2, y0, cz - d / 2, cx + w / 2, y0 + h, cz + d / 2, skip);
  }

  /** Box with chamfered edges (plain box in the low LOD). */
  bevel(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, b = 0.02, skip = 0) {
    if (this.lo) return this.box(x0, y0, z0, x1, y1, z1, skip);
    b = Math.min(b, (x1 - x0) / 3, (y1 - y0) / 3, (z1 - z0) / 3);
    const lo = [x0, y0, z0], hi = [x1, y1, z1];
    const bits = [[1, 2], [4, 8], [16, 32]];
    const P = (a: number[]): V3 => a as V3;
    // main faces
    for (let ax = 0; ax < 3; ax++) for (let s = 0; s < 2; s++) {
      if (skip & bits[ax][s]) continue;
      const u = (ax + 1) % 3, w = (ax + 2) % 3, f = s ? lo[ax] : hi[ax];
      const pt = (i: number, j: number) => { const r = [0, 0, 0]; r[ax] = f; r[u] = i ? hi[u] - b : lo[u] + b; r[w] = j ? hi[w] - b : lo[w] + b; return P(r); };
      const ao = ax === 1 && s ? [0.7, 0.7, 0.7, 0.7] : undefined;
      if (s) this.quad(pt(0, 0), pt(0, 1), pt(1, 1), pt(1, 0), undefined, ao); else this.quad(pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1));
    }
    // edges
    for (let ax = 0; ax < 3; ax++) {
      const u = (ax + 1) % 3, w = (ax + 2) % 3;
      for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) {
        if ((skip & bits[u][i]) && (skip & bits[w][j])) continue;
        const fu = i ? lo[u] : hi[u], fw = j ? lo[w] : hi[w], su = i ? b : -b, sw = j ? b : -b;
        const pt = (e: number, k: number) => { const r = [0, 0, 0]; r[ax] = e ? hi[ax] - b : lo[ax] + b; r[u] = k ? fu + su : fu; r[w] = k ? fw : fw + sw; return P(r); };
        if (i === j) this.quad(pt(0, 0), pt(0, 1), pt(1, 1), pt(1, 0)); else this.quad(pt(0, 0), pt(1, 0), pt(1, 1), pt(0, 1));
      }
    }
    // corners
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++) {
      const s = [i, j, k], f = s.map((q, a) => (q ? lo[a] : hi[a])), g = s.map((q, a) => f[a] + (q ? b : -b));
      const A: V3 = [f[0], g[1], g[2]], B: V3 = [g[0], f[1], g[2]], C: V3 = [g[0], g[1], f[2]];
      if ((i + j + k) % 2) this.tri(A, C, B); else this.tri(A, B, C);
    }
    return this;
  }

  /**
   * Extrude a profile of [z, y] points along X. Points run counter-clockwise in (z, y), i.e. from the bottom of the
   * wall outward and up over the top.
   */
  extrude(prof: number[][], x0: number, x1: number, caps = true, smooth = false) {
    const n = prof.length;
    let acc = 0;
    const segN = (i: number): V3 => { const a = prof[i], b = prof[(i + 1) % n]; return norm([0, -(b[0] - a[0]), b[1] - a[1]]); };
    for (let i = 0; i < n; i++) {
      const a = prof[i], b = prof[(i + 1) % n], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-5) continue;
      if (a[2] === 1) { acc += len; continue; } // hidden segment
      const sn = segN(i);
      let na = sn, nb = sn;
      if (smooth) {
        const p = segN((i + n - 1) % n), q = segN((i + 1) % n);
        if (p[1] * sn[1] + p[2] * sn[2] > 0.6) na = norm([0, p[1] + sn[1], p[2] + sn[2]]);
        if (q[1] * sn[1] + q[2] * sn[2] > 0.6) nb = norm([0, q[1] + sn[1], q[2] + sn[2]]);
      }
      const k = sn[1] < -0.3 ? 0.72 : 1;
      const v = this.v([x0, a[1], a[0]], na, x0, acc, k);
      this.v([x1, a[1], a[0]], na, x1, acc, k); this.v([x1, b[1], b[0]], nb, x1, acc + len, k); this.v([x0, b[1], b[0]], nb, x0, acc + len, k);
      this.idx.push(v, v + 1, v + 2, v, v + 2, v + 3);
      acc += len;
    }
    if (caps) {
      const tris = THREE.ShapeUtils.triangulateShape(prof.map((q) => new THREE.Vector2(q[0], q[1])), []);
      for (const [x, s] of [[x0, -1], [x1, 1]]) {
        const base = this.count;
        for (const q of prof) this.v([x, q[1], q[0]], [s, 0, 0], q[0], q[1], 0.9);
        for (const t of tris) {
          const A = prof[t[0]], B = prof[t[1]], C = prof[t[2]];
          const cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]); // ccw in (z,y) faces -x
          if ((cr > 0) === (s < 0)) this.idx.push(base + t[0], base + t[1], base + t[2]); else this.idx.push(base + t[0], base + t[2], base + t[1]);
        }
      }
    }
    return this;
  }

  /** Vertical prism from an [x, z] outline, counter-clockwise seen from above (x right, -z up). skipEdge -2 draws caps only. */
  prism(out: number[][], y0: number, y1: number, capTop = true, capBot = false, skipEdge = -1) {
    const n = out.length;
    for (let i = 0; i < (skipEdge === -2 ? 0 : n); i++) {
      if (i === skipEdge) continue;
      const a = out[i], b = out[(i + 1) % n];
      this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]);
    }
    if (capTop || capBot) {
      const tris = THREE.ShapeUtils.triangulateShape(out.map((q) => new THREE.Vector2(q[0], q[1])), []);
      for (const up of [true, false]) {
        if (up ? !capTop : !capBot) continue;
        const base = this.count;
        for (const q of out) this.v([q[0], up ? y1 : y0, q[1]], [0, up ? 1 : -1, 0], q[0], q[1], up ? 1 : 0.6);
        for (const t of tris) {
          const A = out[t[0]], B = out[t[1]], C = out[t[2]];
          const cr = (B[0] - A[0]) * (C[1] - A[1]) - (B[1] - A[1]) * (C[0] - A[0]);
          if ((cr < 0) === up) this.idx.push(base + t[0], base + t[1], base + t[2]); else this.idx.push(base + t[0], base + t[2], base + t[1]);
        }
      }
    }
    return this;
  }

  /** Lathe around Y. Profile [r, y] from bottom to top. */
  lathe(prof: number[][], seg: number, cx = 0, cz = 0, smooth = true) {
    if (this.lo) seg = Math.max(4, Math.round(seg / 2.5));
    let acc = 0;
    const sn = (i: number) => { const a = prof[i], b = prof[i + 1], dr = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dr, dy) || 1; return [dy / l, -dr / l]; };
    for (let i = 0; i < prof.length - 1; i++) {
      const a = prof[i], b = prof[i + 1], len = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (len < 1e-5) continue;
      const s = sn(i);
      let na = s, nb = s;
      if (smooth) {
        if (i > 0) { const p = sn(i - 1); if (p[0] * s[0] + p[1] * s[1] > 0.7) na = [(p[0] + s[0]) / 2, (p[1] + s[1]) / 2]; }
        if (i < prof.length - 2) { const q = sn(i + 1); if (q[0] * s[0] + q[1] * s[1] > 0.7) nb = [(q[0] + s[0]) / 2, (q[1] + s[1]) / 2]; }
      }
      const base = this.count, R = Math.max(a[0], b[0]);
      for (let k = 0; k <= seg; k++) {
        const t = (k / seg) * Math.PI * 2, c = Math.cos(t), z = -Math.sin(t);
        this.v([cx + c * a[0], a[1], cz + z * a[0]], norm([c * na[0], na[1], z * na[0]]), t * R, acc);
        this.v([cx + c * b[0], b[1], cz + z * b[0]], norm([c * nb[0], nb[1], z * nb[0]]), t * R, acc + len);
        if (k < seg) { const j = base + k * 2; this.idx.push(j, j + 2, j + 3, j, j + 3, j + 1); }
      }
      acc += len;
    }
    return this;
  }
  /** Upward disc with planar 0..1 UVs. */
  disc(cx: number, y: number, cz: number, r: number, seg = 16) {
    if (this.lo) seg = 8;
    const c = this.v([cx, y, cz], [0, 1, 0], 0.5, 0.5);
    for (let k = 0; k <= seg; k++) {
      const t = (k / seg) * Math.PI * 2, a = Math.cos(t), b = Math.sin(t);
      this.v([cx + a * r, y, cz - b * r], [0, 1, 0], 0.5 + a * 0.46, 0.5 + b * 0.46);
      if (k < seg) this.idx.push(c, c + 1 + k, c + 2 + k);
    }
    return this;
  }
  /** Mirror everything built so far across X. */
  mirrorX() {
    for (let i = 0; i < this.p.length; i += 3) { this.p[i] = -this.p[i]; this.n[i] = -this.n[i]; }
    for (let i = 0; i < this.idx.length; i += 3) { const t = this.idx[i + 1]; this.idx[i + 1] = this.idx[i + 2]; this.idx[i + 2] = t; }
    return this;
  }
  cyl(cx: number, cz: number, r: number, y0: number, y1: number, seg = 10, cap = true, r1 = r) {
    return this.lathe(cap && r1 > 0 ? [[r, y0], [r1, y1], [0, y1]] : [[r, y0], [r1, y1]], seg, cx, cz, false);
  }

  /** Square bar between two points. */
  bar(a: V3, b: V3, w: number, d = w, caps = false) {
    const dir = norm(sub(b, a));
    const ref: V3 = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(dir, ref)), v = cross(dir, u);
    const o = (p: V3, i: number, j: number): V3 => [p[0] + (u[0] * i * w + v[0] * j * d) / 2, p[1] + (u[1] * i * w + v[1] * j * d) / 2, p[2] + (u[2] * i * w + v[2] * j * d) / 2];
    const c = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
    for (let k = 0; k < 4; k++) {
      const [i0, j0] = c[k], [i1, j1] = c[(k + 1) % 4];
      this.quad(o(a, i0, j0), o(a, i1, j1), o(b, i1, j1), o(b, i0, j0));
    }
    if (caps) { this.quad(o(b, -1, -1), o(b, 1, -1), o(b, 1, 1), o(b, -1, 1)); this.quad(o(a, 1, -1), o(a, -1, -1), o(a, -1, 1), o(a, 1, 1)); }
    return this;
  }
  /** Round tube between two points. */
  tube(a: V3, b: V3, r: number, seg = 8) {
    if (this.lo) return this.bar(a, b, r * 1.8);
    const dir = norm(sub(b, a));
    const ref: V3 = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
    const u = norm(cross(dir, ref)), v = cross(dir, u), base = this.count, len = Math.hypot(...sub(b, a));
    for (let k = 0; k <= seg; k++) {
      const t = (k / seg) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
      const n: V3 = [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s];
      this.v([a[0] + n[0] * r, a[1] + n[1] * r, a[2] + n[2] * r], n, t * r, 0);
      this.v([b[0] + n[0] * r, b[1] + n[1] * r, b[2] + n[2] * r], n, t * r, len);
      if (k < seg) { const j = base + k * 2; this.idx.push(j, j + 2, j + 3, j, j + 3, j + 1); }
    }
    return this;
  }
  /** Cheap three-sided strand through a polyline, for wires and thin rods. */
  strand(pts: V3[], w: number, sides = 3) {
    for (let i = 0; i + 1 < pts.length; i++) {
      const a = pts[i], b = pts[i + 1], dir = norm(sub(b, a));
      const ref: V3 = Math.abs(dir[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
      const u = norm(cross(dir, ref)), v = cross(dir, u), r = w * 0.6, base = this.count;
      for (let k = 0; k <= sides; k++) {
        const t = (k / sides) * Math.PI * 2, c = Math.cos(t), s = Math.sin(t);
        const n: V3 = [u[0] * c + v[0] * s, u[1] * c + v[1] * s, u[2] * c + v[2] * s];
        this.v([a[0] + n[0] * r, a[1] + n[1] * r, a[2] + n[2] * r], n);
        this.v([b[0] + n[0] * r, b[1] + n[1] * r, b[2] + n[2] * r], n);
        if (k < sides) { const j = base + k * 2; this.idx.push(j, j + 2, j + 3, j, j + 3, j + 1); }
      }
    }
    return this;
  }
  /**
   * Smooth double-sided patch over f(u, v). The front faces along dP/du x dP/dv. `shade` gives per-vertex occlusion.
   */
  patch(nu: number, nv: number, f: (u: number, v: number) => V3, shade?: (u: number, v: number) => number, uvScale = 1) {
    const P: V3[] = [], N: V3[] = [], W = nu + 1;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) P.push(f(i / nu, j / nv));
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const a = P[j * W + Math.max(0, i - 1)], b = P[j * W + Math.min(nu, i + 1)], c = P[Math.max(0, j - 1) * W + i], d = P[Math.min(nv, j + 1) * W + i];
      N.push(norm(cross(sub(b, a), sub(d, c))));
    }
    for (const s of [1, -1]) {
      const base = this.count;
      for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
        const k = j * W + i, n = N[k], u = i / nu, v = j / nv;
        this.v(P[k], [n[0] * s, n[1] * s, n[2] * s], u * uvScale, v * uvScale, shade ? shade(u, v) : 1);
        if (i < nu && j < nv) { const q = base + k; if (s > 0) this.idx.push(q, q + 1, q + W + 1, q, q + W + 1, q + W); else this.idx.push(q, q + W + 1, q + 1, q, q + W, q + W + 1); }
      }
    }
    return this;
  }
  /** Cut-out sprig card rooted at o, growing along `up`, lit with a shared soft normal. */
  card(cell: number, o: V3, up: V3, side: V3, n: V3, bend = 0) {
    const u0 = (cell % 2) * 0.5, v0 = cell < 2 ? 0.5 : 0;
    const rows = bend ? 2 : 1;
    for (const s of [1, -1]) {
      const base = this.count;
      for (let j = 0; j <= rows; j++) for (let i = 0; i < 2; i++) {
        const t = j / rows, w = i - 0.5, dr = bend * t * t;
        this.v([o[0] + up[0] * t + side[0] * w, o[1] + up[1] * t + side[1] * w - dr, o[2] + up[2] * t + side[2] * w], n, u0 + i * 0.5, v0 + t * 0.5, 0.55 + 0.45 * t);
      }
      for (let j = 0; j < rows; j++) { const q = base + j * 2; if (s > 0) this.idx.push(q, q + 1, q + 3, q, q + 3, q + 2); else this.idx.push(q, q + 3, q + 1, q, q + 2, q + 3); }
    }
    return this;
  }
  /** Thin vertical picket: two crossed or a triangular prism. */
  picket(x: number, z: number, y0: number, y1: number, w: number) {
    const h = w / 2;
    this.quad([x - h, y0, z + h], [x + h, y0, z + h], [x + h, y1, z + h], [x - h, y1, z + h]);
    this.quad([x + h, y0, z + h], [x, y0, z - h], [x, y1, z - h], [x + h, y1, z + h]);
    this.quad([x, y0, z - h], [x - h, y0, z + h], [x - h, y1, z + h], [x, y1, z - h]);
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aCol', new THREE.Uint8BufferAttribute(this.c, 4, true));
    g.setAttribute('aMat', new THREE.Uint8BufferAttribute(this.m, 4, false));
    g.setIndex(this.idx);
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}
