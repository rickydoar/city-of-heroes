import * as THREE from 'three';

export type V3 = [number, number, number];

/** Growable triangle soup for the generated-surface material. */
export class Builder {
  pos: number[] = []; nrm: number[] = []; uv: number[] = []; s: number[] = []; t: number[] = []; c: number[] = [];
  layer = 0; ao = 1; char = 0; glow = 0;
  cr = 1; cg = 1; cb = 1; tint = 0;
  gr = 0; gg = 0; gb = 0;

  get count() { return this.pos.length / 3; }

  /** tint 0 multiplies the texture by the colour; tint 1 recolours it to that colour. */
  mat(layer: number, color: THREE.ColorRepresentation = 0xffffff, tint = 0, ao = 1) {
    this.layer = layer; this.tint = tint; this.ao = ao;
    _c.set(color); this.cr = _c.r; this.cg = _c.g; this.cb = _c.b;
    return this;
  }
  rgb(r: number, g: number, b: number, tint = this.tint) { this.cr = r; this.cg = g; this.cb = b; this.tint = tint; return this; }
  glowCol(c: THREE.Color) { this.gr = c.r; this.gg = c.g; this.gb = c.b; return this; }

  v(x: number, y: number, z: number, nx: number, ny: number, nz: number, u = 0, w = 0, ao = this.ao) {
    this.pos.push(x, y, z); this.nrm.push(nx, ny, nz); this.uv.push(u, w);
    this.s.push(this.layer, ao, this.char, this.glow); this.t.push(this.tint, this.gr, this.gg, this.gb); this.c.push(this.cr, this.cg, this.cb);
  }

  tri(a: V3, b: V3, c: V3, ao?: [number, number, number]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const l = Math.hypot(nx, ny, nz);
    if (l < 1e-10) return;
    nx /= l; ny /= l; nz /= l;
    this.v(a[0], a[1], a[2], nx, ny, nz, 0, 0, ao?.[0]);
    this.v(b[0], b[1], b[2], nx, ny, nz, 1, 0, ao?.[1]);
    this.v(c[0], c[1], c[2], nx, ny, nz, 1, 1, ao?.[2]);
  }
  /** CCW seen from the front: a b along the bottom, c d back along the top. */
  quad(a: V3, b: V3, c: V3, d: V3, ao?: [number, number, number, number], uvs?: number[]) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = d[0] - a[0], vy = d[1] - a[1], vz = d[2] - a[2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    let l = Math.hypot(nx, ny, nz);
    if (l < 1e-10) {
      const wx = c[0] - a[0], wy = c[1] - a[1], wz = c[2] - a[2];
      nx = uy * wz - uz * wy; ny = uz * wx - ux * wz; nz = ux * wy - uy * wx; l = Math.hypot(nx, ny, nz);
      if (l < 1e-10) return;
    }
    nx /= l; ny /= l; nz /= l;
    const P = [a, b, c, d], U = uvs ?? [0, 0, 1, 0, 1, 1, 0, 1];
    for (const i of QUAD) this.v(P[i][0], P[i][1], P[i][2], nx, ny, nz, U[i * 2], U[i * 2 + 1], ao?.[i]);
  }

  box(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip = 0) {
    if (!(skip & 1)) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1]);
    if (!(skip & 2)) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0]);
    if (!(skip & 4)) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1]);
    if (!(skip & 8)) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0]);
    if (!(skip & 16)) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    if (!(skip & 32)) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
  }

  /** Square-section bar through a polyline. */
  tube(pts: V3[], r: number, sides = 3) {
    let prev: V3[] | null = null;
    for (let i = 0; i < pts.length; i++) {
      const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
      _d.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
      _u.set(0, 1, 0); if (Math.abs(_d.y) > 0.9) _u.set(1, 0, 0);
      _u.cross(_d).normalize(); _w.crossVectors(_d, _u);
      const ring: V3[] = [];
      for (let k = 0; k < sides; k++) {
        const t = (k / sides) * Math.PI * 2 + 0.4, cs = Math.cos(t) * r, sn = Math.sin(t) * r;
        ring.push([pts[i][0] + _u.x * cs + _w.x * sn, pts[i][1] + _u.y * cs + _w.y * sn, pts[i][2] + _u.z * cs + _w.z * sn]);
      }
      if (prev) for (let k = 0; k < sides; k++) { const j = (k + 1) % sides; this.quad(prev[k], prev[j], ring[j], ring[k]); }
      prev = ring;
    }
  }

  /** Append a template shape transformed by m. */
  stamp(shape: Shape, m: THREE.Matrix4) {
    _nm.getNormalMatrix(m);
    const p = shape.pos, n = shape.nrm;
    for (let i = 0; i < p.length; i += 3) {
      _p.set(p[i], p[i + 1], p[i + 2]).applyMatrix4(m);
      _n.set(n[i], n[i + 1], n[i + 2]).applyMatrix3(_nm).normalize();
      this.v(_p.x, _p.y, _p.z, _n.x, _n.y, _n.z);
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aS', new THREE.Float32BufferAttribute(this.s, 4));
    g.setAttribute('aT', new THREE.Float32BufferAttribute(this.t, 4));
    g.setAttribute('aCol', new THREE.Float32BufferAttribute(this.c, 3));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}
const QUAD = [0, 1, 2, 0, 2, 3];
const _c = new THREE.Color(), _d = new THREE.Vector3(), _u = new THREE.Vector3(), _w = new THREE.Vector3(), _p = new THREE.Vector3(), _n = new THREE.Vector3();
const _nm = new THREE.Matrix3();

// ---------------------------------------------------------------- fractured shapes

export interface Shape { pos: Float32Array; nrm: Float32Array }

function clipPoly(poly: THREE.Vector3[], n: THREE.Vector3, d: number, out: THREE.Vector3[]) {
  const res: THREE.Vector3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = a.dot(n) - d, db = b.dot(n) - d;
    if (da <= 0) res.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) {
      const p = a.clone().lerp(b, da / (da - db));
      res.push(p); out.push(p);
    }
  }
  return res;
}

/** A convex fragment: a box of half extents (sx,sy,sz) chipped by random planes. */
export function fragment(rand: () => number, sx: number, sy: number, sz: number, cuts: number, depth = 0.35, rough = 0.06): Shape {
  const c = (x: number, y: number, z: number) => new THREE.Vector3(x * sx, y * sy, z * sz);
  let faces: THREE.Vector3[][] = [
    [c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)], [c(1, -1, -1), c(-1, -1, -1), c(-1, 1, -1), c(1, 1, -1)],
    [c(1, -1, 1), c(1, -1, -1), c(1, 1, -1), c(1, 1, 1)], [c(-1, -1, -1), c(-1, -1, 1), c(-1, 1, 1), c(-1, 1, -1)],
    [c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1), c(-1, 1, -1)], [c(-1, -1, -1), c(1, -1, -1), c(1, -1, 1), c(-1, -1, 1)],
  ];
  for (let k = 0; k < cuts; k++) {
    const n = new THREE.Vector3(rand() * 2 - 1, (rand() * 2 - 1) * (sy < sx * 0.5 ? 0.35 : 1), rand() * 2 - 1).normalize();
    const ext = Math.abs(n.x) * sx + Math.abs(n.y) * sy + Math.abs(n.z) * sz;
    const inner = Math.sqrt((n.x * sx) ** 2 + (n.y * sy) ** 2 + (n.z * sz) ** 2);
    const d = Math.min(ext, inner * 1.25) * (1 - depth * rand() - 0.08);
    const cap: THREE.Vector3[] = [];
    const next = faces.map((f) => clipPoly(f, n, d, cap)).filter((f) => f.length >= 3);
    if (cap.length >= 3 && next.length >= 3) {
      const ctr = cap.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / cap.length);
      const u = cap[0].clone().sub(ctr).normalize(), w = new THREE.Vector3().crossVectors(n, u);
      const uniq: THREE.Vector3[] = [];
      for (const p of cap) if (!uniq.some((q) => q.distanceToSquared(p) < 1e-8)) uniq.push(p);
      const ang = (p: THREE.Vector3) => { const r = p.clone().sub(ctr); return Math.atan2(r.dot(w), r.dot(u)); };
      uniq.sort((a, b) => ang(a) - ang(b));
      if (uniq.length >= 3) { next.push(uniq); faces = next; }
    }
  }
  const pos: number[] = [], nrm: number[] = [];
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3(), fn = new THREE.Vector3();
  const push = (a: THREE.Vector3, b: THREE.Vector3, d: THREE.Vector3, flat?: THREE.Vector3) => {
    const nn = flat ?? fn.crossVectors(e1.subVectors(b, a), e2.subVectors(d, a)).normalize();
    for (const p of [a, b, d]) { pos.push(p.x, p.y, p.z); nrm.push(nn.x, nn.y, nn.z); }
  };
  for (const f of faces) {
    const n = new THREE.Vector3().crossVectors(e1.subVectors(f[1], f[0]), e2.subVectors(f[2], f[0])).normalize();
    const axial = Math.max(Math.abs(n.x), Math.abs(n.y), Math.abs(n.z)) > 0.999;
    if (axial || rough <= 0) { for (let i = 1; i < f.length - 1; i++) push(f[0], f[i], f[i + 1], n); continue; }
    // Broken faces bulge unevenly.
    const ctr = f.reduce((s, p) => s.add(p), new THREE.Vector3()).multiplyScalar(1 / f.length);
    const size = Math.min(sx, sy, sz) + 0.2 * Math.max(sx, sz);
    ctr.addScaledVector(n, (rand() - 0.3) * rough * size * 2);
    for (let i = 0; i < f.length; i++) push(f[i], f[(i + 1) % f.length], ctr);
  }
  return { pos: new Float32Array(pos), nrm: new Float32Array(nrm) };
}

/** I-beam along x, unit length 2. */
export function beamShape(): Shape {
  const b = new Builder();
  b.box(-1, -0.08, -0.012, 1, 0.08, 0.012, 16 | 32);
  b.box(-1, 0.08, -0.07, 1, 0.1, 0.07);
  b.box(-1, -0.1, -0.07, 1, -0.08, 0.07);
  return { pos: new Float32Array(b.pos), nrm: new Float32Array(b.nrm) };
}

// ---------------------------------------------------------------- polygons

export type Ring = [number, number][];

export function ringArea(r: Ring) {
  let a = 0;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1];
  return a / 2;
}
export function inRing(r: Ring, x: number, z: number) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
export interface Near { d: number; x: number; z: number; nx: number; nz: number; e: number; t: number }
/** Closest boundary point. Rings are clockwise in x/z (negative area), outward normal (-dz, dx). */
export function nearest(r: Ring, x: number, z: number, out: Near = { d: 0, x: 0, z: 0, nx: 0, nz: 0, e: 0, t: 0 }) {
  let best = Infinity;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    const dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
    let t = ((x - a[0]) * dx + (z - a[1]) * dz) / l2; t = t < 0 ? 0 : t > 1 ? 1 : t;
    const qx = a[0] + dx * t, qz = a[1] + dz * t, d = (x - qx) ** 2 + (z - qz) ** 2;
    if (d < best) { best = d; const l = Math.sqrt(l2); out.x = qx; out.z = qz; out.nx = -dz / l; out.nz = dx / l; out.e = i; out.t = t; }
  }
  out.d = Math.sqrt(best);
  return out;
}
export function cleanRing(src: ArrayLike<number>[]): Ring {
  const r: Ring = [];
  for (const p of src) {
    const q = r[r.length - 1];
    if (!q || Math.hypot(q[0] - p[0], q[1] - p[1]) > 0.05) r.push([p[0], p[1]]);
  }
  if (r.length > 1 && Math.hypot(r[0][0] - r[r.length - 1][0], r[0][1] - r[r.length - 1][1]) < 0.05) r.pop();
  return r;
}
/** Move every edge inward by d. */
export function inset(r: Ring, d: number): Ring {
  const n = r.length, out: Ring = [];
  for (let i = 0; i < n; i++) {
    const p = r[(i + n - 1) % n], c = r[i], q = r[(i + 1) % n];
    let ax = c[0] - p[0], az = c[1] - p[1], bx = q[0] - c[0], bz = q[1] - c[1];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    ax /= la; az /= la; bx /= lb; bz /= lb;
    const k = Math.max(0.3, 1 + ax * bx + az * bz);
    out.push([c[0] + ((az + bz) / k) * d, c[1] + ((-ax - bx) / k) * d]);
  }
  return out;
}
export function triangulate(r: Ring): number[][] {
  return THREE.ShapeUtils.triangulateShape(r.map((p) => new THREE.Vector2(p[0], p[1])), []);
}
