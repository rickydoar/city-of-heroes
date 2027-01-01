import * as THREE from 'three';
import { ATLAS, getAtlas, type Rect } from './atlas';
import { layer } from './assets';

export const enum Kind { Plain = 0, Paint = 1, Glass = 2, Leaf = 3, Grime = 4, TexPaint = 5, Cutout = 6 }
export const enum Glow { None = 0, Head = 1, Tail = 2, Lamp = 3, On = 4, Red = 5, Amber = 6, Green = 7, PoliceR = 8, PoliceB = 9, Blink = 10, Cabin = 11 }

export interface Mat { c: number; r?: number; m?: number; k?: Kind; g?: Glow; t?: string }
type V = [number, number, number];

const col = new THREE.Color();
const _v = new THREE.Vector3(), _n = new THREE.Vector3();

/** Accumulates many primitives into one geometry for the shared city material. */
export class Geo {
  p: number[] = []; n: number[] = []; c: number[] = []; uv: number[] = []; m: number[] = []; aux: number[] = []; tl: number[] = []; idx: number[] = [];
  /** Active PBR layer and its world size in meters; -1 uses the canvas atlas. */
  lay = -1; layScale = 1;
  xf = new THREE.Matrix4();
  private nm = new THREE.Matrix3();
  private stack: THREE.Matrix4[] = [];
  cur: Mat = { c: 0xffffff };
  private rect: Rect;
  private rgb: V = [1, 1, 1];
  a: [number, number, number, number] = [0, 0, 0, 0];
  /** Ambient-occlusion darkening toward y=0 over this height. */
  ao = 0;
  aoMin = 0.55;
  /** Low detail: builders drop small parts and segments. */
  constructor(public lo = false) { getAtlas(); this.rect = ATLAS.white; }

  mat(c: number | Mat, r = 0.6, m = 0, k: Kind = Kind.Plain, g: Glow = Glow.None, t?: string) {
    this.cur = typeof c === 'number' ? { c, r, m, k, g, t } : c;
    col.setHex(this.cur.c); this.rgb = [col.r, col.g, col.b];
    this.rect = ATLAS[this.cur.t ?? 'white'] ?? ATLAS.white;
    this.lay = -1;
    return this;
  }
  /** Photo-scanned tiling material, box-projected in model space. Falls back to flat colour. */
  pbr(name: string, c = 0xffffff, scale = 1, o: { r?: number; m?: number; k?: Kind; fb?: number } = {}) {
    const l = layer(name);
    if (l < 0) return this.mat(o.fb ?? c, o.r ?? 0.7, 0, o.k ?? Kind.Grime);
    this.mat(c, o.r ?? 1, o.m ?? 1, o.k ?? Kind.Plain);
    this.lay = l; this.layScale = scale;
    return this;
  }
  paint(c = 0xffffff, r = 0.32, m = 0.45) { return this.mat(c, r, m, Kind.Paint); }
  glass() { return this.mat(0x0b1014, 0.06, 0.9, Kind.Glass); }
  chrome() { return this.mat(0xc8ccd0, 0.2, 1); }
  dark(r = 0.7) { return this.mat(0x1a1b1d, r, 0.1); }
  glow(c: number, g: Glow) { return this.mat(c, 0.25, 0, Kind.Plain, g); }
  tex(t: string, c = 0xffffff, r = 0.6, g: Glow = Glow.None, k: Kind = Kind.Plain) { return this.mat(c, r, 0, k, g, t); }

  push(x = 0, y = 0, z = 0, ry = 0, rx = 0, rz = 0, s: number | V = 1) {
    this.stack.push(this.xf.clone());
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'));
    const sc = typeof s === 'number' ? new THREE.Vector3(s, s, s) : new THREE.Vector3(...s);
    this.xf.multiply(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), q, sc));
    this.nm.getNormalMatrix(this.xf);
    return this;
  }
  pop() { this.xf = this.stack.pop()!; this.nm.getNormalMatrix(this.xf); return this; }
  /** Run fn for both sides; the second is mirrored in X. */
  mirror(fn: () => void) { fn(); this.push(0, 0, 0, 0, 0, 0, [-1, 1, 1]); fn(); this.pop(); return this; }

  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, v = 0, shade = 1) {
    _v.set(x, y, z).applyMatrix4(this.xf); _n.set(nx, ny, nz).applyMatrix3(this.nm).normalize();
    this.p.push(_v.x, _v.y, _v.z); this.n.push(_n.x, _n.y, _n.z);
    let s = shade;
    if (this.ao > 0) s *= this.aoMin + (1 - this.aoMin) * Math.min(1, Math.max(0, _v.y / this.ao));
    this.c.push(this.rgb[0] * s, this.rgb[1] * s, this.rgb[2] * s);
    if (this.lay >= 0) {
      const ax = Math.abs(_n.x), ay = Math.abs(_n.y), az = Math.abs(_n.z), k = 1 / this.layScale;
      if (ay > ax && ay > az) this.uv.push(_v.x * k, _v.z * k); else if (ax > az) this.uv.push(_v.z * k, -_v.y * k); else this.uv.push(_v.x * k, -_v.y * k);
    } else {
      const r = this.rect;
      this.uv.push(r[0] + (r[2] - r[0]) * u, r[1] + (r[3] - r[1]) * v);
    }
    this.tl.push(this.lay);
    this.m.push(this.cur.r ?? 0.6, this.cur.m ?? 0, this.cur.g ?? 0, this.cur.k ?? 0);
    this.aux.push(this.a[0], this.a[1], this.a[2], this.a[3]);
    return this.p.length / 3 - 1;
  }
  tri(a: number, b: number, c: number) {
    if (this.xf.determinant() < 0) this.idx.push(a, c, b); else this.idx.push(a, b, c);
  }
  /** Quad a(bl) b(br) c(tr) d(tl), counter-clockwise seen from the front. */
  quad(a: V, b: V, c: V, d: V, uv: Rect = [0, 0, 1, 1]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    let vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    if (Math.abs(vx) + Math.abs(vy) + Math.abs(vz) < 1e-6) { vx = c[0] - a[0]; vy = c[1] - a[1]; vz = c[2] - a[2]; }
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const i = this.vert(...a, nx, ny, nz, uv[0], uv[1]);
    this.vert(...b, nx, ny, nz, uv[2], uv[1]); this.vert(...c, nx, ny, nz, uv[2], uv[3]); this.vert(...d, nx, ny, nz, uv[0], uv[3]);
    this.tri(i, i + 1, i + 2); this.tri(i, i + 2, i + 3);
    return this;
  }
  tri3(a: V, b: V, c: V, both = false) {
    const u = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).cross(new THREE.Vector3(c[0] - a[0], c[1] - a[1], c[2] - a[2]));
    const i = this.vert(...a, u.x, u.y, u.z, 0, 0); this.vert(...b, u.x, u.y, u.z, 1, 0); this.vert(...c, u.x, u.y, u.z, 0, 1);
    this.tri(i, i + 1, i + 2);
    if (both) this.tri3(b, a, c);
    return this;
  }
  /** Flat panel centred at (x,y,z) facing direction yaw (0 faces +Z). */
  panel(x: number, y: number, z: number, w: number, h: number, yaw = 0, both = false) {
    const cx = (Math.cos(yaw) * w) / 2, cz = (-Math.sin(yaw) * w) / 2, hy = h / 2;
    this.quad([x - cx, y - hy, z - cz], [x + cx, y - hy, z + cz], [x + cx, y + hy, z + cz], [x - cx, y + hy, z - cz]);
    if (both) this.quad([x + cx, y - hy, z + cz], [x - cx, y - hy, z - cz], [x - cx, y + hy, z - cz], [x + cx, y + hy, z + cz]);
    return this;
  }
  /** Box centred at x,z with its base at y. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, bottom = false) {
    const a = x - w / 2, b = x + w / 2, c = z - d / 2, e = z + d / 2, t = y + h;
    this.quad([a, y, e], [b, y, e], [b, t, e], [a, t, e]);
    this.quad([b, y, c], [a, y, c], [a, t, c], [b, t, c]);
    this.quad([b, y, e], [b, y, c], [b, t, c], [b, t, e]);
    this.quad([a, y, c], [a, y, e], [a, t, e], [a, t, c]);
    this.quad([a, t, e], [b, t, e], [b, t, c], [a, t, c]);
    if (bottom) this.quad([a, y, c], [b, y, c], [b, y, e], [a, y, e]);
    return this;
  }
  /** Rounded box (same placement as box). */
  rbox(x: number, y: number, z: number, w: number, h: number, d: number, r: number, seg = 2) {
    if (this.lo || r <= 0.004) return this.box(x, y, z, w, h, d);
    r = Math.min(r, w / 2, h / 2, d / 2);
    const hx = w / 2 - r, hy = h / 2 - r, hz = d / 2 - r, cy = y + h / 2;
    const steps = (hh: number) => {
      const o: [number, number][] = [];
      for (let i = seg; i >= 0; i--) o.push([-hh, -Math.tan((i / seg) * Math.PI / 4)]);
      for (let i = 0; i <= seg; i++) o.push([hh, Math.tan((i / seg) * Math.PI / 4)]);
      return o;
    };
    const S = [steps(hx), steps(hy), steps(hz)];
    for (let ax = 0; ax < 3; ax++) for (const sg of [-1, 1]) {
      const ua = (ax + 1) % 3, va = (ax + 2) % 3, A = S[ua], B = S[va];
      const base = this.p.length / 3;
      for (let j = 0; j < B.length; j++) for (let i = 0; i < A.length; i++) {
        const cc = [0, 0, 0], nn = [0, 0, 0];
        cc[ax] = sg * [hx, hy, hz][ax]; nn[ax] = sg;
        cc[ua] = A[i][0]; nn[ua] = A[i][1]; cc[va] = B[j][0]; nn[va] = B[j][1];
        const l = Math.hypot(nn[0], nn[1], nn[2]);
        const px = cc[0] + (nn[0] / l) * r, py = cc[1] + (nn[1] / l) * r, pz = cc[2] + (nn[2] / l) * r;
        const P = [px / w + 0.5, py / h + 0.5, pz / d + 0.5];
        const u = ax === 0 ? P[2] : P[0], v = ax === 1 ? P[2] : P[1];
        this.vert(x + px, cy + py, z + pz, nn[0], nn[1], nn[2], u, v);
      }
      for (let j = 0; j < B.length - 1; j++) for (let i = 0; i < A.length - 1; i++) {
        const q = base + j * A.length + i, q2 = q + A.length;
        if (sg > 0) { this.tri(q, q + 1, q2 + 1); this.tri(q, q2 + 1, q2); } else { this.tri(q, q2 + 1, q + 1); this.tri(q, q2, q2 + 1); }
      }
    }
    return this;
  }
  /** Lathe around Y. Profile is [radius, y] bottom to top. */
  lathe(x: number, y: number, z: number, prof: [number, number][], seg = 12, arc = Math.PI * 2, smoothAll = false) {
    if (this.lo) seg = Math.max(5, Math.round(seg / 2));
    const y0 = prof[0][1], y1 = prof[prof.length - 1][1] || 1;
    const sn: [number, number][] = [];
    for (let i = 0; i < prof.length - 1; i++) {
      const dr = prof[i + 1][0] - prof[i][0], dy = prof[i + 1][1] - prof[i][1], l = Math.hypot(dr, dy) || 1;
      sn.push([dy / l, -dr / l]);
    }
    const blend = (i: number, j: number): [number, number] => {
      const a = sn[i], b = sn[j];
      if (!b) return a;
      if (!smoothAll && a[0] * b[0] + a[1] * b[1] < 0.75) return a;
      return [a[0] + b[0], a[1] + b[1]];
    };
    for (let i = 0; i < prof.length - 1; i++) {
      const n0 = blend(i, i - 1), n1 = blend(i, i + 1), base = this.p.length / 3;
      for (let s = 0; s <= seg; s++) {
        const t = (s / seg) * arc, cs = Math.cos(t), ss = Math.sin(t);
        this.vert(x + cs * prof[i][0], y + prof[i][1], z + ss * prof[i][0], cs * n0[0], n0[1], ss * n0[0], s / seg, (prof[i][1] - y0) / (y1 - y0 || 1));
        this.vert(x + cs * prof[i + 1][0], y + prof[i + 1][1], z + ss * prof[i + 1][0], cs * n1[0], n1[1], ss * n1[0], s / seg, (prof[i + 1][1] - y0) / (y1 - y0 || 1));
      }
      for (let s = 0; s < seg; s++) { const q = base + s * 2; this.tri(q, q + 1, q + 3); this.tri(q, q + 3, q + 2); }
    }
    return this;
  }
  cyl(x: number, y: number, z: number, r0: number, r1: number, h: number, seg = 10, cap = true) {
    const pr: [number, number][] = [[r0, 0], [r1, h]];
    if (cap && r1 > 0) pr.push([0, h]);
    return this.lathe(x, y, z, pr, seg);
  }
  ball(x: number, y: number, z: number, r: number, seg = 10, sy = 1) {
    const pr: [number, number][] = [], n = this.lo ? 4 : Math.max(4, seg >> 1);
    for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI; pr.push([Math.max(0, Math.cos(a) * r), Math.sin(a) * r * sy]); }
    return this.lathe(x, y, z, pr, seg, Math.PI * 2, true);
  }
  /** Tube through points. */
  tube(pts: V[], r: number | number[], seg = 6) {
    if (this.lo) seg = Math.max(3, seg >> 1);
    const P = pts.map((p) => new THREE.Vector3(...p));
    const t = new THREE.Vector3(), a = new THREE.Vector3(), b = new THREE.Vector3();
    const base = this.p.length / 3;
    for (let i = 0; i < P.length; i++) {
      t.subVectors(P[Math.min(i + 1, P.length - 1)], P[Math.max(i - 1, 0)]).normalize();
      if (i === 0) a.set(Math.abs(t.y) < 0.9 ? 0 : 1, Math.abs(t.y) < 0.9 ? 1 : 0, 0);
      a.addScaledVector(t, -a.dot(t)).normalize(); b.crossVectors(t, a);
      const rr = typeof r === 'number' ? r : r[i];
      for (let s = 0; s <= seg; s++) {
        const an = (s / seg) * Math.PI * 2, cs = Math.cos(an), ss = Math.sin(an);
        const nx = a.x * cs + b.x * ss, ny = a.y * cs + b.y * ss, nz = a.z * cs + b.z * ss;
        this.vert(P[i].x + nx * rr, P[i].y + ny * rr, P[i].z + nz * rr, nx, ny, nz, s / seg, i / (P.length - 1));
      }
    }
    for (let i = 0; i < P.length - 1; i++) for (let s = 0; s < seg; s++) {
      const q = base + i * (seg + 1) + s, q2 = q + seg + 1;
      this.tri(q, q + 1, q2 + 1); this.tri(q, q2 + 1, q2);
    }
    return this;
  }
  rod(a: V, b: V, r: number, seg = 6) { return this.tube([a, b], r, seg); }

  /**
   * Smooth grid surface. grid[i][j]. `pick(i,j)` may switch material per cell or return false to skip.
   * Winding: normal = d(i) x d(j) unless flipped.
   */
  grid(G: V[][], opts: { flip?: boolean; pick?: (i: number, j: number) => boolean | void; uv?: (i: number, j: number) => [number, number]; shade?: (i: number, j: number) => number; crease?: number } = {}) {
    const ni = G.length, nj = G[0].length;
    const P = G.map((r) => r.map((p) => new THREE.Vector3(...p)));
    const fn: THREE.Vector3[][] = [];
    for (let i = 0; i < ni - 1; i++) {
      fn.push([]);
      for (let j = 0; j < nj - 1; j++) {
        const n = new THREE.Vector3().subVectors(P[i + 1][j + 1], P[i][j]).cross(new THREE.Vector3().subVectors(P[i][j + 1], P[i + 1][j]));
        if (opts.flip) n.negate();
        fn[i].push(n.normalize());
      }
    }
    const cr = opts.crease ?? 0.6;
    const cache = new Map<string, number>();
    for (let i = 0; i < ni - 1; i++) for (let j = 0; j < nj - 1; j++) {
      if (opts.pick && opts.pick(i, j) === false) continue;
      const f = fn[i][j];
      const ids: number[] = [];
      for (const [di, dj] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
        const vi = i + di, vj = j + dj;
        const n = new THREE.Vector3();
        for (let a = vi - 1; a <= vi; a++) for (let b = vj - 1; b <= vj; b++) {
          const o = fn[a]?.[b];
          if (o && o.dot(f) > cr) n.add(o);
        }
        if (n.lengthSq() < 1e-8) n.copy(f);
        n.normalize();
        const uv = opts.uv ? opts.uv(vi, vj) : [i === vi ? 0 : 1, j === vj ? 0 : 1];
        const key = this.cur.t ? '' : `${vi},${vj},${this.cur.c},${this.cur.k},${this.cur.g},${this.cur.r},${Math.round(n.x * 20)},${Math.round(n.y * 20)},${Math.round(n.z * 20)}`;
        let id = key ? cache.get(key) : undefined;
        if (id === undefined) {
          const p = G[vi][vj];
          id = this.vert(p[0], p[1], p[2], n.x, n.y, n.z, uv[0], uv[1], opts.shade ? opts.shade(vi, vj) : 1);
          if (key) cache.set(key, id);
        }
        ids.push(id);
      }
      if (opts.flip) { this.tri(ids[0], ids[2], ids[1]); this.tri(ids[0], ids[3], ids[2]); }
      else { this.tri(ids[0], ids[1], ids[2]); this.tri(ids[0], ids[2], ids[3]); }
    }
    return this;
  }
  /** Extrude a side profile given as [z, y] points (counter-clockwise seen from +X) across width w. */
  extrude(prof: [number, number][], w: number, bevel = 0.03, x = 0) {
    const sh = new THREE.Shape(prof.map(([z, y]) => new THREE.Vector2(-z, y)));
    const b = this.lo ? 0 : bevel;
    const g = new THREE.ExtrudeGeometry(sh, { depth: Math.max(0.001, w - 2 * b), bevelEnabled: b > 0, bevelSize: b, bevelThickness: b, bevelOffset: -b, bevelSegments: 2, curveSegments: 6 });
    g.rotateY(Math.PI / 2); g.translate(x - w / 2 + b, 0, 0);
    this.add(g); g.dispose();
    return this;
  }
  add(g: THREE.BufferGeometry) {
    const P = g.attributes.position, N = g.attributes.normal, T = g.attributes.uv, base = this.p.length / 3;
    for (let i = 0; i < P.count; i++) this.vert(P.getX(i), P.getY(i), P.getZ(i), N.getX(i), N.getY(i), N.getZ(i), T ? T.getX(i) - Math.floor(T.getX(i)) : 0, T ? T.getY(i) - Math.floor(T.getY(i)) : 0);
    if (g.index) for (let i = 0; i < g.index.count; i += 3) this.tri(base + g.index.getX(i), base + g.index.getX(i + 1), base + g.index.getX(i + 2));
    else for (let i = 0; i < P.count; i += 3) this.tri(base + i, base + i + 1, base + i + 2);
    return this;
  }
  /** Append an already built geometry in the same layout. */
  append(g: THREE.BufferGeometry) {
    const A = g.attributes, base = this.p.length / 3;
    for (let i = 0; i < A.position.count; i++) {
      _v.fromBufferAttribute(A.position, i).applyMatrix4(this.xf); _n.fromBufferAttribute(A.normal, i).applyMatrix3(this.nm).normalize();
      this.p.push(_v.x, _v.y, _v.z); this.n.push(_n.x, _n.y, _n.z);
      this.c.push(A.color.getX(i), A.color.getY(i), A.color.getZ(i));
      this.uv.push(A.uv.getX(i), A.uv.getY(i));
      for (let k = 0; k < 4; k++) { this.m.push(A.aMat.getComponent(i, k)); this.aux.push(A.aAux.getComponent(i, k)); }
      this.tl.push(A.aTex.getX(i));
    }
    const I = g.index!;
    for (let i = 0; i < I.count; i += 3) this.tri(base + I.getX(i), base + I.getX(i + 1), base + I.getX(i + 2));
    return this;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.p, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.n, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.c, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aMat', new THREE.Float32BufferAttribute(this.m, 4));
    g.setAttribute('aAux', new THREE.Float32BufferAttribute(this.aux, 4));
    g.setAttribute('aTex', new THREE.Float32BufferAttribute(this.tl, 1));
    g.setIndex(this.idx);
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}

/** Monotone-ish Catmull-Rom through [x, y] keys. */
export function curve(k: [number, number][]) {
  return (x: number) => {
    if (x <= k[0][0]) return k[0][1];
    const n = k.length;
    if (x >= k[n - 1][0]) return k[n - 1][1];
    let i = 0;
    while (k[i + 1][0] < x) i++;
    const [x0, y0] = k[i], [x1, y1] = k[i + 1], h = x1 - x0, t = (x - x0) / h;
    const sl = (j: number) => {
      if (j <= 0 || j >= n - 1) return 0;
      const a = (k[j][1] - k[j - 1][1]) / (k[j][0] - k[j - 1][0]), b = (k[j + 1][1] - k[j][1]) / (k[j + 1][0] - k[j][0]);
      return a * b <= 0 ? 0 : (2 * a * b) / (a + b);
    };
    const m0 = sl(i) * h, m1 = sl(i + 1) * h, t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * y0 + (t3 - 2 * t2 + t) * m0 + (-2 * t3 + 3 * t2) * y1 + (t3 - t2) * m1;
  };
}
