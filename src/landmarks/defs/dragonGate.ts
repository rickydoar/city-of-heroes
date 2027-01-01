import * as THREE from 'three';
import { M, T, rng, type Builder, type V2, type V3 } from '../kit';
import type { LandmarkDef } from '../types';

// Layout measured from photographs of the gate. Local +z faces south onto Bush St, +x is east.
const INNER = 3.0, OUTER = 5.5, PW = 0.55, PLAT = 0.4, PTOP = PLAT + 3.2;
const SIDE_C = (INNER + OUTER) / 2;
const SIDE: Roof = { hx: 2.6, hz: 1.3, y: PTOP + 0.95, h: 1.22, wash: 'blue' };
const MAIN: Roof = { hx: 5.05, hz: 1.8, y: PTOP + 2.85, h: 1.7, wash: 'red' };

const GLAZE = 0x4c8076, GLAZE_D = 0x3e6a62, WOOD = 0x6e5640, STONE = 0xb0b3b8, LION = 0x7c7d82, RED = 0x8a2620;
const FONT = '"Kaiti TC","KaiTi","Noto Serif CJK TC","Noto Sans CJK TC",serif';

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
const sm = (a: number, b: number, v: number) => { const t = clamp((v - a) / (b - a)); return t * t * (3 - 2 * t); };

// ---------- materials ----------
const glaze = (b: Builder, c = GLAZE, f = 1, g = 0.4) => b.mat(c, M.glaze, { glow: g }).shade(f);
const wood = (b: Builder, f = 1, g = 0.2) => b.mat(WOOD, M.plain, { tex: T.plaster, glow: g }).shade(f);
const stone = (b: Builder, f = 1, g = 0.15) => b.mat(STONE, M.plain, { tex: T.plaster, glow: g }).shade(f);
const paint = (b: Builder, c: number, g = 0.3, f = 1) => b.mat(c, M.plain, { tex: T.plaster, glow: g }).shade(f);

// ---------- geometry helpers ----------
const V = (p: V3) => new THREE.Vector3(p[0], p[1], p[2]);
const A3 = (v: THREE.Vector3): V3 => [v.x, v.y, v.z];

function spline(pts: V3[], n: number): V3[] {
  return new THREE.CatmullRomCurve3(pts.map(V), false, 'centripetal').getSpacedPoints(n).map(A3);
}

/** Smooth tapered tube. r(t) radius; `flat` scales the cross-section along the binormal. */
function sweep(b: Builder, path: V3[], r: number | ((t: number) => number), seg = 8, o: { flat?: number; up?: V3; caps?: boolean; bump?: (t: number, a: number) => number } = {}) {
  const n = b.lod === 0 ? seg : Math.max(3, Math.min(seg, b.lod === 1 ? 5 : 4));
  const R = typeof r === 'number' ? () => r : r, fl = o.flat ?? 1;
  let side = V(o.up ?? [0, 0, 1]);
  const rings: { p: V3[]; n: V3[] }[] = [];
  let acc = 0; const accs: number[] = [];
  for (let i = 0; i < path.length; i++) {
    const p = V(path[i]), d = V(path[Math.min(path.length - 1, i + 1)]).sub(V(path[Math.max(0, i - 1)])).normalize();
    if (i) acc += p.distanceTo(V(path[i - 1])); accs.push(acc);
    if (d.lengthSq() < 0.5) d.set(0, 1, 0);
    if (Math.abs(d.dot(side)) > 0.97) side = Math.abs(d.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const s = new THREE.Vector3().crossVectors(d, side).normalize(), t = new THREE.Vector3().crossVectors(d, s);
    side = t.clone();
    const u = i / (path.length - 1), rr = Math.max(0.002, R(u)), ring = { p: [] as V3[], n: [] as V3[] };
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI * 2, c = Math.cos(a), sn = Math.sin(a), m = rr * (o.bump ? o.bump(u, a) : 1);
      ring.p.push([p.x + s.x * c * m + t.x * sn * m * fl, p.y + s.y * c * m + t.y * sn * m * fl, p.z + s.z * c * m + t.z * sn * m * fl]);
      const nn = new THREE.Vector3().addScaledVector(s, c * fl).addScaledVector(t, sn).normalize();
      ring.n.push(A3(nn));
    }
    rings.push(ring);
  }
  const circ = R(0.5) * 6.28;
  const put = (i: number, k: number) => { const q = rings[i]; b.vert(q.p[k][0], q.p[k][1], q.p[k][2], q.n[k][0], q.n[k][1], q.n[k][2], (k / n) * circ, accs[i]); };
  for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < n; k++) { put(i, k); put(i, k + 1); put(i + 1, k + 1); put(i, k); put(i + 1, k + 1); put(i + 1, k); }
  if (o.caps !== false) {
    const L = path.length - 1;
    for (let k = 0; k < n; k++) {
      if (R(0) > 0.012) b.tri(path[0], rings[0].p[k + 1], rings[0].p[k]);
      if (R(1) > 0.012) b.tri(path[L], rings[L].p[k], rings[L].p[k + 1]);
    }
  }
}

/** Ellipsoid with optional rotation. */
const spheres = new Map<number, THREE.BufferGeometry>();
function blob(b: Builder, c: V3, r: V3, seg = 10, rot?: V3) {
  const ws = b.hi ? seg : Math.max(5, seg >> 1), hs = Math.max(3, Math.round(ws * 0.65));
  let g = spheres.get(ws);
  if (!g) { g = new THREE.SphereGeometry(1, ws, hs).toNonIndexed(); spheres.set(ws, g); }
  const m = new THREE.Matrix4().compose(V(c), new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot ?? [0, 0, 0]))), V(r));
  b.pushM(m);
  const P = g.attributes.position, U = g.attributes.uv, k = Math.max(...r) * 6;
  for (let i = 0; i < P.count; i++) { const x = P.getX(i), y = P.getY(i), z = P.getZ(i); b.vert(x, y, z, x, y, z, U.getX(i) * k, U.getY(i) * k * 0.5); }
  b.pop();
}

/** Timber arm in the XY plane with the chamfered, upturned ends of a dougong bracket. */
function arm(b: Builder, x: number, y: number, z: number, len: number, h: number, w: number, rot = 0) {
  b.at(x, y, z, rot, () => {
    if (!b.hi) { b.box(0, 0, 0, len, h, w, { bottom: true }); return; }
    const l = len / 2, c = Math.min(h * 0.7, len * 0.16);
    const pts: V2[] = [[-l, h], [-l, h * 0.45], [-l + c * 0.3, h * 0.2], [-l + c * 0.65, h * 0.05], [-l + c, 0], [l - c, 0], [l - c * 0.65, h * 0.05], [l - c * 0.3, h * 0.2], [l, h * 0.45], [l, h]];
    b.extrude(pts, -w / 2, w / 2);
  });
}

// ---------- signed-distance sculpting ----------
type Prim = { f: (x: number, y: number, z: number) => number; lo: V3; hi: V3; k: number; sub: boolean };
class Sculpt {
  prims: Prim[] = [];
  ell(c: V3, r: V3, k = 0.05, sub = false, rx = 0) {
    const cs = Math.cos(rx), sn = Math.sin(rx), mr = Math.min(...r), R = Math.max(...r) + k;
    this.prims.push({ k, sub, lo: [c[0] - R, c[1] - R, c[2] - R], hi: [c[0] + R, c[1] + R, c[2] + R], f: (x, y, z) => {
      const px = x - c[0], py0 = y - c[1], pz0 = z - c[2], py = py0 * cs + pz0 * sn, pz = -py0 * sn + pz0 * cs;
      const ax = px / r[0], ay = py / r[1], az = pz / r[2], k0 = Math.sqrt(ax * ax + ay * ay + az * az);
      const bx = ax / r[0], by = ay / r[1], bz = az / r[2], k1 = Math.sqrt(bx * bx + by * by + bz * bz);
      return k1 < 1e-6 ? -mr : (k0 * (k0 - 1)) / k1;
    } });
    return this;
  }
  cap(a: V3, c: V3, r0: number, r1 = r0, k = 0.05, sub = false) {
    const dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2], L2 = dx * dx + dy * dy + dz * dz || 1e-6, R = Math.max(r0, r1) + k;
    this.prims.push({ k, sub, lo: [0, 1, 2].map(i => Math.min(a[i], c[i]) - R) as V3, hi: [0, 1, 2].map(i => Math.max(a[i], c[i]) + R) as V3, f: (x, y, z) => {
      const px = x - a[0], py = y - a[1], pz = z - a[2], t = clamp((px * dx + py * dy + pz * dz) / L2);
      const ex = px - dx * t, ey = py - dy * t, ez = pz - dz * t;
      return Math.sqrt(ex * ex + ey * ey + ez * ez) - (r0 + (r1 - r0) * t);
    } });
    return this;
  }
  box(c: V3, h: V3, round: number, k = 0.05, sub = false) {
    this.prims.push({ k, sub, lo: [0, 1, 2].map(i => c[i] - h[i] - k) as V3, hi: [0, 1, 2].map(i => c[i] + h[i] + k) as V3, f: (x, y, z) => {
      const qx = Math.abs(x - c[0]) - h[0] + round, qy = Math.abs(y - c[1]) - h[1] + round, qz = Math.abs(z - c[2]) - h[2] + round;
      return Math.hypot(Math.max(qx, 0), Math.max(qy, 0), Math.max(qz, 0)) + Math.min(Math.max(qx, qy, qz), 0) - round;
    } });
    return this;
  }
  private static mix(d: number, p: Prim, e: number) {
    const k = p.k;
    if (p.sub) { const h = clamp(0.5 - (0.5 * (d + e)) / k); return lerp(d, -e, h) + k * h * (1 - h); }
    const h = clamp(0.5 + (0.5 * (e - d)) / k); return lerp(e, d, h) - k * h * (1 - h);
  }
  dist(x: number, y: number, z: number) {
    let d = 1;
    for (const p of this.prims) if (x > p.lo[0] - 0.1 && x < p.hi[0] + 0.1 && y > p.lo[1] - 0.1 && y < p.hi[1] + 0.1 && z > p.lo[2] - 0.1 && z < p.hi[2] + 0.1) d = Sculpt.mix(d, p, p.f(x, y, z));
    return d;
  }
  /** March from outside toward `to` and return the surface point. */
  hit(from: V3, to: V3): V3 {
    const a = V(from), d = V(to).sub(a), L = d.length(); d.normalize(); let t = 0;
    while (t < L) { const e = this.dist(a.x + d.x * t, a.y + d.y * t, a.z + d.z * t); if (e < 0.002) break; t += clamp(e, 0.004, 0.06); }
    return A3(a.addScaledVector(d, Math.min(t, L)));
  }
  nrm(p: V3): V3 {
    const e = 0.01, [x, y, z] = p;
    return A3(new THREE.Vector3(this.dist(x + e, y, z) - this.dist(x - e, y, z), this.dist(x, y + e, z) - this.dist(x, y - e, z), this.dist(x, y, z + e) - this.dist(x, y, z - e)).normalize());
  }
  mesh(lo: V3, hi: V3, s: number): Mesh {
    const n = [0, 1, 2].map(i => Math.ceil((hi[i] - lo[i]) / s) + 1), [nx, ny, nz] = n;
    const F = new Float32Array(nx * ny * nz).fill(1), id = (i: number, j: number, k: number) => i + nx * (j + ny * k);
    for (const p of this.prims) {
      const a = [0, 1, 2].map(i => Math.max(0, Math.floor((p.lo[i] - 0.05 - lo[i]) / s))), c = [0, 1, 2].map(i => Math.min(n[i] - 1, Math.ceil((p.hi[i] + 0.05 - lo[i]) / s)));
      for (let k = a[2]; k <= c[2]; k++) for (let j = a[1]; j <= c[1]; j++) for (let i = a[0]; i <= c[0]; i++) { const q = id(i, j, k); F[q] = Sculpt.mix(F[q], p, p.f(lo[0] + i * s, lo[1] + j * s, lo[2] + k * s)); }
    }
    const vid = new Int32Array(nx * ny * nz).fill(-1), pos: number[] = [], nor: number[] = [], ao: number[] = [], idx: number[] = [];
    const O = [[0, 0, 0], [1, 0, 0], [0, 1, 0], [1, 1, 0], [0, 0, 1], [1, 0, 1], [0, 1, 1], [1, 1, 1]];
    const E = [[0, 1], [2, 3], [4, 5], [6, 7], [0, 2], [1, 3], [4, 6], [5, 7], [0, 4], [1, 5], [2, 6], [3, 7]];
    const cv = new Float32Array(8);
    for (let k = 0; k < nz - 1; k++) for (let j = 0; j < ny - 1; j++) for (let i = 0; i < nx - 1; i++) {
      let mask = 0;
      for (let c = 0; c < 8; c++) { cv[c] = F[id(i + O[c][0], j + O[c][1], k + O[c][2])]; if (cv[c] < 0) mask |= 1 << c; }
      if (mask === 0 || mask === 255) continue;
      let x = 0, y = 0, z = 0, m = 0;
      for (const [e0, e1] of E) {
        if ((cv[e0] < 0) === (cv[e1] < 0)) continue;
        const t = cv[e0] / (cv[e0] - cv[e1]);
        x += lerp(O[e0][0], O[e1][0], t); y += lerp(O[e0][1], O[e1][1], t); z += lerp(O[e0][2], O[e1][2], t); m++;
      }
      const p: V3 = [lo[0] + (i + x / m) * s, lo[1] + (j + y / m) * s, lo[2] + (k + z / m) * s], nn = this.nrm(p);
      vid[id(i, j, k)] = pos.length / 3; pos.push(...p); nor.push(...nn);
      let occ = 0; for (const r of [0.03, 0.07, 0.14]) occ += Math.max(0, r - this.dist(p[0] + nn[0] * r, p[1] + nn[1] * r, p[2] + nn[2] * r)) / r;
      ao.push(clamp(1 - occ * 0.4, 0.3, 1));
    }
    const quad = (a: number, b: number, c: number, d: number, flip: boolean) => {
      if (a < 0 || b < 0 || c < 0 || d < 0) return;
      if (flip) idx.push(a, c, b, a, d, c); else idx.push(a, b, c, a, c, d);
    };
    for (let k = 1; k < nz - 1; k++) for (let j = 1; j < ny - 1; j++) for (let i = 1; i < nx - 1; i++) {
      const q = id(i, j, k), inside = F[q] < 0;
      if (inside !== F[id(i + 1, j, k)] < 0) quad(vid[q], vid[id(i, j - 1, k)], vid[id(i, j - 1, k - 1)], vid[id(i, j, k - 1)], !inside);
      if (inside !== F[id(i, j + 1, k)] < 0) quad(vid[q], vid[id(i, j, k - 1)], vid[id(i - 1, j, k - 1)], vid[id(i - 1, j, k)], !inside);
      if (inside !== F[id(i, j, k + 1)] < 0) quad(vid[q], vid[id(i - 1, j, k)], vid[id(i - 1, j - 1, k)], vid[id(i, j - 1, k)], !inside);
    }
    return { pos, nor, ao, idx };
  }
}
interface Mesh { pos: number[]; nor: number[]; ao: number[]; idx: number[] }
const cache = new Map<string, { s: Sculpt; m: Mesh }>();
function sculpted(key: string, make: () => Sculpt, lo: V3, hi: V3, step: number) {
  const k = key + step; let c = cache.get(k);
  if (!c) { const s = make(); c = { s, m: s.mesh(lo, hi, step) }; cache.set(k, c); }
  return c;
}
const STRIDE = 18;
/** Emit a sculpted mesh with per-vertex shading. `mat` sets the base material. */
function emit(b: Builder, m: Mesh, mat: () => void, mirror = 1, tone: (f: number, p: V3) => number = f => f) {
  const { pos, nor, ao, idx } = m, nv = ao.length, sh = new Float32Array(nv);
  for (let i = 0; i < nv; i++) sh[i] = tone(ao[i], [pos[i * 3], pos[i * 3 + 1], pos[i * 3 + 2]]);
  mat();
  for (let t = 0; t < idx.length; t += 3) {
    const tri = mirror > 0 ? [idx[t], idx[t + 1], idx[t + 2]] : [idx[t], idx[t + 2], idx[t + 1]];
    for (const i of tri) {
      const o = i * 3;
      b.vert(pos[o] * mirror, pos[o + 1], pos[o + 2], nor[o] * mirror, nor[o + 1], nor[o + 2], (pos[o] + pos[o + 2] * 0.7) * 2.5, (pos[o + 1] + pos[o + 2] * 0.45 - pos[o] * 0.2) * 2.5);
      const a = b.buf.a, w = b.buf.n - STRIDE + 6;
      a[w] *= sh[i]; a[w + 1] *= sh[i]; a[w + 2] *= sh[i];
    }
  }
}

/** Repair collapsed UVs and normals, which would otherwise poison the tangent frame in the shader. */
function sanitize(b: Builder) {
  const a = b.buf.a, S = STRIDE;
  for (let i = 0; i < b.buf.n; i += S * 3) {
    const j = i + S, k = j + S;
    const ux = a[j] - a[i], uy = a[j + 1] - a[i + 1], uz = a[j + 2] - a[i + 2], vx = a[k] - a[i], vy = a[k + 1] - a[i + 1], vz = a[k + 2] - a[i + 2];
    let nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx; const l = Math.hypot(nx, ny, nz);
    if (l > 1e-12) { nx /= l; ny /= l; nz /= l; } else { nx = 0; ny = 1; nz = 0; }
    for (const o of [i, j, k]) if (Math.hypot(a[o + 3], a[o + 4], a[o + 5]) < 0.5) { a[o + 3] = nx; a[o + 4] = ny; a[o + 5] = nz; }
    if (a[i + 11] % 64 === M.sign) continue;
    const area = Math.abs((a[j + 9] - a[i + 9]) * (a[k + 10] - a[i + 10]) - (a[k + 9] - a[i + 9]) * (a[j + 10] - a[i + 10]));
    if (area > l * 0.02 && area > 1e-10) continue;
    const ax = Math.abs(nx), ay = Math.abs(ny), az = Math.abs(nz), [iu, iv] = ax > ay && ax > az ? [2, 1] : ay > az ? [0, 2] : [0, 1];
    for (const o of [i, j, k]) { a[o + 9] = a[o + iu]; a[o + 10] = a[o + iv]; }
  }
}

// ---------- roof ----------
interface Roof { hx: number; hz: number; y: number; h: number; wash: 'red' | 'blue' }
const roofProf = (t: number) => 0.82 * t + 0.18 * t * t;
const PITCH = 0.34;

/** Soffit boards under the crown, washed red by the uplights at night. */
function soffit(b: Builder) {
  const slot = b.sign('dg:soffit', 1, (g, W, H) => {
    g.fillStyle = '#5c4836'; g.fillRect(0, 0, W, H);
    g.fillStyle = 'rgba(20,14,10,0.4)'; for (let i = 0; i < 4; i++) g.fillRect((i * W) / 4, 0, 6, H);
  });
  b.mat(0xffffff, M.sign, { glow: 0.2, p: 1 });
  return slot;
}

function roof(b: Builder, R: Roof, seed: number, lift: number) {
  const { hx, hz, y, h } = R, rnd = rng(seed), ridge = hx - hz;
  const prof = (t: number) => h * roofProf(t);
  // corner lift field in roof space
  const corner = (x: number, z: number) => {
    const cx = sm(hx - 1.5, hx, Math.abs(x)), cz = sm(hz - 1.3, hz, Math.abs(z));
    return cx * cx * cz * cz;
  };
  const surf = (x: number, z: number): V3 => {
    const d = clamp(Math.min(hx - Math.abs(x), hz - Math.abs(z)), 0, hz), c = corner(x, z);
    return [x + Math.sign(x) * c * lift * 0.5, y + prof(d / hz) + c * lift, z + Math.sign(z) * c * lift * 0.5];
  };
  // faces: [rot, half eave length E, half depth D]
  const faces: [number, number, number][] = [[0, hx, hz], [Math.PI / 2, hz, hx], [Math.PI, hx, hz], [-Math.PI / 2, hz, hx]];
  const nv = b.pick(6, 5, 3), pitch = PITCH;
  for (const [rot, E, D] of faces) {
    const cs = Math.cos(rot), sn = Math.sin(rot);
    // face-space point (u along eave, d inward) -> roof space
    const P = (u: number, d: number, up = 0): V3 => {
      const lz = D - d, p = surf(u * cs + lz * sn, -u * sn + lz * cs); p[1] += up; return p;
    };
    const nu = b.pick(Math.round(E * 3), Math.round(E * 2.5), 4);
    const G = (i: number, j: number, up = 0) => { const d = (j / nv) * hz, e = E - d; return P(lerp(-e, e, i / nu), d, up); };
    glaze(b, GLAZE_D, b.hi ? 0.95 : 1.15);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) b.quad(G(i, j), G(i + 1, j), G(i + 1, j + 1), G(i, j + 1));
    wood(b, 1.0, 0.6);
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) b.quad(G(i + 1, j, -0.07), G(i, j, -0.07), G(i, j + 1, -0.07), G(i + 1, j + 1, -0.07));
    if (b.mid && R.wash === 'red') {
      const sl = soffit(b), reps = Math.max(1, Math.round((E * 2) / (pitch * 4))), rows = 3;
      for (let j = 0; j < rows; j++) for (let i = 0; i < reps; i++) {
        const Q = (ii: number, jj: number) => { const d = (jj / rows) * hz * 0.98, e = E - d - 0.01; return P(lerp(-e, e, ii / reps), d, -0.085); };
        const v0 = lerp(sl.v0, sl.v1, j / rows), v1 = lerp(sl.v0, sl.v1, (j + 1) / rows);
        b.quad(Q(i + 1, j), Q(i, j), Q(i, j + 1), Q(i + 1, j + 1), [sl.u0, v0, sl.u1, v1]);
        for (let k = 0; k < 6; k++) { const o = b.buf.n - (6 - k) * STRIDE + 12, top = k === 2 || k === 4 || k === 5; b.buf.a[o] = 0.22 * (1 - 0.75 * ((j + (top ? 1 : 0)) / rows)); }
      }
    }
    // fascia
    wood(b, 0.55);
    for (let i = 0; i < nu; i++) b.quad(G(i, 0, -0.09), G(i + 1, 0, -0.09), G(i + 1, 0, 0), G(i, 0, 0));
    if (!b.mid) continue;

    const nT = Math.floor((E * 2 - 0.2) / pitch), u0 = -((nT - 1) * pitch) / 2;
    const out = new THREE.Vector3(sn, 0, cs), across = new THREE.Vector3(cs, 0, -sn);
    for (let i = 0; i < nT; i++) {
      const u = u0 + i * pitch, dMax = Math.min(hz, E - Math.abs(u) - 0.04);
      if (dMax < 0.12) continue;
      // rafter
      if (b.hi) {
        wood(b, 1.1 + rnd() * 0.12, 0.35);
        const segs = 2;
        for (let s = 0; s < segs; s++) b.beam(P(u, 0.03 + ((dMax - 0.03) * s) / segs, -0.12), P(u, 0.03 + ((dMax - 0.03) * (s + 1)) / segs, -0.12), 0.085, 0.1, s === 0);
      }
      const f = 0.84 + rnd() * 0.3;
      if (!b.hi) {
        glaze(b, GLAZE, f * 1.05);
        const m = 3;
        for (let s = 0; s < m; s++) {
          const d0 = (dMax * s) / m, d1 = (dMax * (s + 1)) / m;
          b.quad(P(u - 0.09, d0), P(u, d0, 0.1), P(u, d1, 0.1), P(u - 0.09, d1));
          b.quad(P(u, d0, 0.1), P(u + 0.09, d0), P(u + 0.09, d1), P(u, d1, 0.1));
        }
        continue;
      }
      // barrel tiles: overlapping courses
      const r = 0.09, courses = Math.max(1, Math.round(dMax / 0.36)), K = 6;
      const ring = (d: number, rr: number) => {
        const c = V(P(u, d, 0.01)), dir = V(P(u, d + 0.05)).sub(V(P(u, d - 0.05 > 0 ? d - 0.05 : 0))).normalize(), upv = new THREE.Vector3().crossVectors(across, dir).normalize();
        if (upv.y < 0) upv.negate();
        return Array.from({ length: K + 1 }, (_, k) => { const a = (k / K) * Math.PI, n = across.clone().multiplyScalar(Math.cos(a)).addScaledVector(upv, Math.sin(a)); return { p: A3(c.clone().addScaledVector(n, rr)), n: A3(n) }; });
      };
      for (let s = 0; s < courses; s++) {
        const d0 = (dMax * s) / courses, d1 = (dMax * (s + 1)) / courses;
        glaze(b, GLAZE, f * (0.93 + rnd() * 0.14));
        const A = ring(d0, r * 1.1), B = ring(d1, r * 0.92);
        const put = (q: { p: V3; n: V3 }, uu: number, vv: number) => b.vert(q.p[0], q.p[1], q.p[2], q.n[0], q.n[1], q.n[2], uu, vv);
        for (let k = 0; k < K; k++) { put(A[k], k * 0.05, d0); put(B[k], k * 0.05, d1); put(B[k + 1], k * 0.05 + 0.05, d1); put(A[k], k * 0.05, d0); put(B[k + 1], k * 0.05 + 0.05, d1); put(A[k + 1], k * 0.05 + 0.05, d0); }
        if (s > 0) { const C = ring(d0, r * 0.92); b.keep(() => { b.shade(0.7); for (let k = 0; k < K; k++) b.quad(C[k].p, A[k].p, A[k + 1].p, C[k + 1].p); }); }
        // overlapping pan tile beside the roll
        if (i < nT - 1 && d1 < E - Math.abs(u + pitch) - 0.02) {
          glaze(b, GLAZE, f * (0.72 + rnd() * 0.14));
          const l = u + 0.07, rr = u + pitch - 0.07, mm = u + pitch / 2;
          b.quad(P(l, d0, 0.05), P(mm, d0, 0.03), P(mm, d1, 0.005), P(l, d1, 0.02));
          b.quad(P(mm, d0, 0.03), P(rr, d0, 0.05), P(rr, d1, 0.02), P(mm, d1, 0.005));
          if (s > 0) b.keep(() => { b.shade(0.6); b.quad(P(l, d0, 0.0), P(rr, d0, 0.0), P(rr, d0, 0.04), P(l, d0, 0.04)); });
        }
      }
      // round eave end cap with embossed medallion
      const c = V(P(u, 0, 0.035)).addScaledVector(out, 0.06);
      const mtx = new THREE.Matrix4().makeRotationY(rot).multiply(new THREE.Matrix4().makeRotationX(Math.PI / 2 + 0.12)).setPosition(c);
      glaze(b, GLAZE, f * 1.08);
      b.pushM(mtx);
      b.lathe(0, -0.08, 0, [[0.094, 0], [0.1, 0.075], [0.082, 0.085], [0.072, 0.07], [0.035, 0.072], [0, 0.088]], 10, { cap: false });
      b.pop();
      // scalloped drip tile between rolls
      if (i < nT - 1 && E - Math.abs(u + pitch / 2) > 0.2) {
        glaze(b, GLAZE, f * 0.95);
        const um = u + pitch / 2, c2 = P(um, 0);
        b.at(c2[0], c2[1], c2[2], rot, () => {
          const pts: V2[] = [[-0.12, 0.05], [-0.105, -0.02], [-0.06, -0.075], [0, -0.1], [0.06, -0.075], [0.105, -0.02], [0.12, 0.05], [0, 0.01]];
          b.extrude(pts, 0.0, 0.035, [], { back: false });
          glaze(b, GLAZE, f * 1.15); b.tri([-0.045, -0.005, 0.04], [0, -0.06, 0.04], [0.045, -0.005, 0.04]);
        });
      }
    }
    // eave batten under rafter ends
    if (b.hi) {
      wood(b, 0.85);
      const m = 6;
      for (let i = 0; i < m; i++) { const e = E - 0.12; b.beam(P(lerp(-e, e, i / m), 0.12, -0.19), P(lerp(-e, e, (i + 1) / m), 0.12, -0.19), 0.07, 0.07); }
    }
  }
  // purlins
  if (b.mid) {
    wood(b, 1.2);
    for (const d of [0.42, hz * 0.62, hz - 0.02]) {
      const py = y + prof(d / hz) - 0.25, ex = hx - d, ez = hz - d;
      for (const sd of d > hz - 0.1 ? [0] : [-1, 1]) {
        if (b.hi) sweep(b, [[-ex, py, sd * ez], [ex, py, sd * ez]], 0.12, 10, { up: [0, 1, 0] });
        else b.box(0, py - 0.09, sd * ez, ex * 2, 0.18, 0.18, { bottom: true });
      }
      if (b.hi && d < hz - 0.1) for (const sd of [-1, 1]) sweep(b, [[sd * ex, py, -ez], [sd * ex, py, ez]], 0.1, 10, { up: [0, 1, 0] });
    }
  }
  // hip ridges with guardian beasts
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const n = b.pick(8, 4, 2), path: V3[] = [];
    for (let i = 0; i <= n; i++) { const d = (i / n) * hz, p = surf(sx * (hx - d), sz * (hz - d)); p[1] += 0.1; path.push(p); }
    glaze(b, GLAZE, 1.0);
    sweep(b, path, 0.11, 8, { up: [0, 1, 0], flat: 0.9 });
    if (b.hi) {
      glaze(b, GLAZE_D, 1.1);
      for (let i = 0; i < n; i++) b.beam([path[i][0], path[i][1] - 0.08, path[i][2]], [path[i + 1][0], path[i + 1][1] - 0.08, path[i + 1][2]], 0.2, 0.14);
      wood(b, 0.9);
      for (let i = 1; i < n; i++) b.beam([path[i][0], path[i][1] - 0.3, path[i][2]], [path[i + 1][0], path[i + 1][1] - 0.3, path[i + 1][2]], 0.16, 0.16, i === 1);
      // upturned corner tip
      glaze(b, GLAZE, 1.05);
      const t0 = path[0];
      sweep(b, spline([path[1], t0, [t0[0] + sx * 0.08, t0[1] + 0.03, t0[2] + sz * 0.08], [t0[0] + sx * 0.13, t0[1] + 0.1, t0[2] + sz * 0.13]], 6), t => 0.11 * (1 - t * 0.6), 8, { up: [0, 1, 0] });
    }
    if (b.mid) {
      const yaw = Math.atan2(sx, sz);
      for (let i = 0; i < 3; i++) {
        const d = 0.22 + i * 0.24, p = surf(sx * (hx - d), sz * (hz - d));
        b.at(p[0], p[1] + 0.17, p[2], yaw, () => beast(b, i));
      }
    }
  }
  // main ridge
  const ry = y + h, rl = ridge + 0.12;
  glaze(b, GLAZE, 0.95);
  b.box(0, ry - 0.12, 0, rl * 2, 0.32, 0.28);
  if (b.mid) {
    sweep(b, [[-rl - 0.05, ry + 0.22, 0], [rl + 0.05, ry + 0.22, 0]], 0.17, 10, { up: [0, 1, 0], flat: 0.65 });
    if (b.hi) {
      for (const sd of [-1, 1]) { glaze(b, GLAZE, 1.08); sweep(b, [[-rl, ry + 0.02, sd * 0.15], [rl, ry + 0.02, sd * 0.15]], 0.06, 6, { up: [0, 1, 0] }); }
      glaze(b, GLAZE_D, 1.0);
      const n = Math.round((rl * 2) / 0.5);
      for (let i = 1; i < n; i++) b.box(-rl + (i * rl * 2) / n, ry - 0.1, 0, 0.025, 0.3, 0.3);
      // scalloped apron where the rolls meet the ridge
      glaze(b, GLAZE, 0.95);
      const nT = Math.floor((hx * 2 - 0.2) / pitch);
      for (let i = 0; i < nT - 1; i++) {
        const u = -((nT - 1) * pitch) / 2 + (i + 0.5) * pitch;
        if (Math.abs(u) > ridge - 0.1) continue;
        for (const r of [0, Math.PI]) b.at(u, ry - 0.16, 0, r, () => b.extrude([[-0.1, 0.06], [-0.06, -0.04], [0, -0.08], [0.06, -0.04], [0.1, 0.06]], 0.12, 0.2, [], { back: false }));
      }
    }
  }
  return ry + 0.3;
}

/** Small seated guardian figure on a hip ridge, facing +z. */
function beast(b: Builder, i: number) {
  glaze(b, GLAZE, 1.05 + i * 0.03);
  if (!b.hi) { b.frustum(0, 0, 0, 0.11, 0.15, 0.07, 0.08, 0.27); return; }
  b.box(0, -0.05, 0, 0.12, 0.07, 0.18);
  blob(b, [0, 0.09, -0.02], [0.06, 0.085, 0.08], 7);
  blob(b, [0, 0.16, 0.02], [0.05, 0.085, 0.055], 7, [0.2, 0, 0]);
  blob(b, [0, 0.26, 0.04], [0.05, 0.05, 0.055], 7);
  blob(b, [0, 0.25, 0.09], [0.032, 0.025, 0.035], 5);
  for (const s of [-1, 1]) { sweep(b, [[s * 0.032, 0.15, 0.04], [s * 0.032, 0.01, 0.065]], 0.018, 4, { caps: false }); sweep(b, [[s * 0.028, 0.29, 0.03], [s * 0.04, 0.34, 0.0]], t => 0.016 * (1 - t), 4, { caps: false }); }
  sweep(b, spline([[0, 0.05, -0.08], [0, 0.14, -0.12], [0, 0.21, -0.09]], 4), t => 0.028 * (1 - t * 0.7), 4);
}

// ---------- ridge ornaments ----------
/** Chiwen: dragon-headed fish swallowing the end of the ridge. Mouth faces -x. */
function chiwen(b: Builder, s: number, tall: boolean) {
  const H = tall ? 1.15 : 0.7;
  b.push(0, 0, 0, 0, s);
  if (!b.hi) {
    glaze(b);
    b.extrude(tall ? [[-0.55, -0.32], [0.38, -0.32], [0.42, 0.3], [0.36, 0.65], [0.2, 0.95], [0.12, 1.15], [-0.05, 1.0], [-0.3, 0.95], [-0.05, 0.78], [0.0, 0.55], [-0.12, 0.35], [-0.55, 0.22]]
      : [[-0.5, -0.32], [0.35, -0.32], [0.38, 0.4], [0.25, 0.7], [0.05, 0.62], [-0.1, 0.35], [-0.5, 0.22]], -0.14, 0.14);
    b.pop(); return;
  }
  const spine: V3[] = tall ? [[0.05, -0.1, 0], [0.18, 0.22, 0], [0.2, 0.52, 0], [0.13, 0.76, 0], [0.05, 0.9, 0]] : [[0.05, -0.1, 0], [0.18, 0.2, 0], [0.2, 0.45, 0], [0.16, 0.62, 0]];
  const sp = spline(spine, 10), rr = (t: number) => lerp(0.28, tall ? 0.12 : 0.13, t);
  const { s: sc, m } = sculpted(tall ? 'chiT' : 'chiS', () => {
    const q = new Sculpt();
    q.box([-0.05, -0.14, 0], [0.4, 0.17, 0.17], 0.08, 0.06);
    q.ell([-0.12, 0.1, 0], [0.34, 0.26, 0.21], 0.08);
    q.cap([-0.2, 0.14, 0], [-0.48, 0.1, 0], 0.16, 0.12, 0.06);
    q.ell([-0.5, 0.19, 0], [0.08, 0.07, 0.12], 0.04);
    q.cap([-0.2, -0.22, 0], [-0.48, -0.24, 0], 0.1, 0.08, 0.05);
    for (let i = 0; i < 10; i++) q.cap(sp[i], sp[i + 1], rr(i / 10), rr((i + 1) / 10), 0.05);
    if (tall) {
      q.cap([0.06, 0.88, 0], [-0.12, 0.96, 0], 0.11, 0.08, 0.05); q.cap([-0.12, 0.96, 0], [-0.3, 0.93, 0], 0.08, 0.035, 0.04);
      q.cap([0.06, 0.88, 0], [0.1, 1.05, 0], 0.11, 0.07, 0.05); q.cap([0.1, 1.05, 0], [0.05, 1.18, 0], 0.07, 0.03, 0.04);
    } else q.cap([-0.05, 0.22, 0], [0.1, 0.58, 0], 0.14, 0.08, 0.06);
    q.ell([0.36, -0.2, 0], [0.16, 0.06, 0.12], 0.05);
    for (const z of [-1, 1]) q.ell([-0.24, 0.24, z * 0.14], [0.09, 0.05, 0.07], 0.03);
    q.box([-0.52, -0.08, 0], [0.26, 0.075, 0.3], 0.04, 0.03, true);
    return q;
  }, [-0.7, -0.42, -0.34], [0.65, H + 0.15, 0.34], 0.045);
  b.pushM(new THREE.Matrix4().makeScale(1, 1, 0.85));
  emit(b, m, () => glaze(b, GLAZE, 1.05));
  for (const z of [-1, 1]) {
    glaze(b, GLAZE_D, 0.8); blob(b, [-0.27, 0.18, z * 0.185], [0.035, 0.035, 0.025], 8);
    glaze(b, GLAZE, 1.12);
    // overlapping scale rows along the body
    for (let r = 1; r < 10; r++) for (let c = -1; c <= 1; c++) {
      const rad = rr(r / 10), xx = sp[r][0] + (c + (r % 2) * 0.4 - 0.2) * rad * 0.55, yy = sp[r][1];
      const p = sc.hit([xx, yy, z * 0.5], [xx, yy, 0]);
      if (Math.abs(p[2]) < 0.03) continue;
      blob(b, p, [rad * 0.32, rad * 0.27, 0.018], 5);
    }
    sweep(b, spline([[-0.55, 0.0, z * 0.08], [-0.4, 0.0, z * 0.15], [-0.24, -0.07, z * 0.2], [-0.3, -0.16, z * 0.19], [-0.5, -0.17, z * 0.12]], 10), 0.024, 5);
    sweep(b, spline([[-0.2, 0.28, z * 0.12], [-0.05, 0.36, z * 0.15], [0.06, 0.48, z * 0.14]], 5), t => 0.04 * (1 - t * 0.8), 5, { caps: false });
    blob(b, [0.02, -0.12, z * 0.2], [0.16, 0.08, 0.03], 8, [0, 0, -0.5]);
    if (tall) for (let i = 0; i < 3; i++) sweep(b, spline([[0.06, 0.86, z * 0.09], [-0.02 + i * 0.06, 0.96 + i * 0.02, z * 0.08], [-0.2 + i * 0.12, 0.95 + i * 0.08, z * 0.04]], 5), 0.015, 4, { caps: false });
  }
  // dorsal fin
  for (let i = 2; i < 9; i++) {
    const p = sp[i], rad = rr(i / 10);
    sweep(b, [[p[0] + rad * 0.8, p[1], 0], [p[0] + rad + 0.07, p[1] + 0.07, 0]], t => 0.045 * (1 - t), 4, { flat: 0.5, caps: false });
  }
  b.pop(); b.pop();
}

/** Gilded dragon crawling along the ridge toward +x. */
function dragon(b: Builder) {
  const gold = (f = 1) => b.mat(0xa67c4e, M.glaze, { glow: 0.45 }).shade(f);
  const dark = (f = 1) => b.mat(0x4a4236, M.glaze, { glow: 0.4 }).shade(f);
  const ctrl: V3[] = [[-1.12, 0.3, 0], [-0.98, 0.12, 0.02], [-0.78, 0.14, 0], [-0.6, 0.3, -0.03], [-0.4, 0.28, 0], [-0.22, 0.13, 0.03], [0.0, 0.2, 0], [0.18, 0.4, -0.02], [0.4, 0.38, 0.02], [0.58, 0.16, 0], [0.78, 0.16, 0], [0.9, 0.36, 0], [0.94, 0.54, 0]];
  const path = spline(ctrl, b.pick(72, 20, 8));
  const rad = (t: number) => 0.04 + 0.095 * sm(0, 0.65, t) - 0.025 * sm(0.85, 1, t);
  gold();
  sweep(b, path, rad, 12, { bump: b.hi ? (t, a) => 1 + 0.035 * Math.sin(t * 120 + Math.sin(a * 5) * 1.5) : undefined });
  const hd: V3 = [1.0, 0.6, 0], H = (x: number, y: number, z: number): V3 => [hd[0] + x * 1.1, hd[1] + y * 1.15, z * 1.15];
  dark(1.3);
  if (!b.hi) { b.box(hd[0] + 0.06, hd[1] - 0.1, 0, 0.34, 0.2, 0.18, { bottom: true }); return; }
  dark(1.6); blob(b, hd, [0.16, 0.15, 0.13], 12);
  sweep(b, [H(0.05, 0.03, 0), H(0.2, 0.04, 0), H(0.32, 0.09, 0)], t => 0.085 - t * 0.03, 8, { flat: 1.15 });
  blob(b, H(0.32, 0.11, 0), [0.05, 0.05, 0.07], 8);
  sweep(b, [H(0.04, -0.08, 0), H(0.17, -0.13, 0), H(0.27, -0.11, 0)], t => 0.055 - t * 0.025, 6, { flat: 1.2 });
  paint(b, 0x6a2a1c, 0.4); blob(b, H(0.17, -0.06, 0), [0.1, 0.035, 0.045], 6);
  for (const z of [-1, 1]) {
    gold(1.4); blob(b, H(0.1, 0.07, z * 0.085), [0.03, 0.03, 0.022], 6);
    dark(1.2);
    sweep(b, spline([H(-0.02, 0.1, z * 0.05), H(-0.14, 0.22, z * 0.08), H(-0.32, 0.27, z * 0.1)], 6), t => 0.028 * (1 - t * 0.85), 5, { caps: false });
    sweep(b, [H(-0.15, 0.22, z * 0.08), H(-0.12, 0.33, z * 0.09)], t => 0.017 * (1 - t * 0.8), 4, { caps: false });
    dark(1.6); sweep(b, spline([H(0.3, 0.06, z * 0.06), H(0.34, -0.02, z * 0.15), H(0.18, -0.1, z * 0.19), H(0.04, -0.04, z * 0.18)], 8), t => 0.013 * (1 - t * 0.6), 4, { caps: false });
  }
  dark();
  for (let i = 0; i < 9; i++) { const a = (i / 8 - 0.5) * 2.6, z = i % 2 ? 0.07 : -0.07; sweep(b, spline([H(-0.06, Math.sin(a) * 0.07, z * 0.7), H(-0.2, Math.sin(a) * 0.15, z * 1.2), H(-0.3, Math.sin(a) * 0.22 + 0.04, z)], 5), t => 0.045 * (1 - t * 0.9), 5, { caps: false }); }
  sweep(b, spline([H(0.15, -0.15, 0), H(0.14, -0.24, 0), H(0.08, -0.3, 0)], 4), t => 0.035 * (1 - t * 0.9), 5, { caps: false });
  dark(1.3);
  for (let i = 6; i < path.length - 4; i += 3) {
    const p = V(path[i]), d = V(path[i + 1]).sub(V(path[i - 1])).normalize(), up = new THREE.Vector3(-d.y, d.x, 0), r = rad(i / (path.length - 1));
    sweep(b, [A3(p.clone().addScaledVector(up, r * 0.8)), A3(p.clone().addScaledVector(up, r + 0.045).addScaledVector(d, -0.06))], t => 0.045 * (1 - t), 3, { flat: 0.4, caps: false });
  }
  for (let i = -2; i <= 2; i++) sweep(b, spline([[-1.1, 0.28, 0], [-1.2 + i * 0.03, 0.42, i * 0.01], [-1.28 + i * 0.07, 0.54 - Math.abs(i) * 0.04, 0]], 5), t => 0.045 * (1 - t * 0.9), 5, { flat: 0.5, caps: false });
  gold(0.95);
  for (const [i, dx] of [[60, 0.16], [34, -0.04]] as [number, number][]) for (const z of [-1, 1]) {
    const p = path[i], foot: V3 = [p[0] + dx + z * 0.06, 0.02, z * 0.1];
    sweep(b, spline([[p[0], p[1], z * 0.06], [p[0] + dx * 0.3 - 0.06, p[1] * 0.55 + 0.05, z * 0.16], foot], 6), t => 0.05 - t * 0.022, 6);
    for (let k = -1; k <= 1; k++) sweep(b, [foot, [foot[0] + 0.09, 0.0, foot[2] + k * 0.04]], t => 0.017 * (1 - t * 0.7), 4, { caps: false });
  }
}

/** Flaming pearl on a cloud pedestal between the dragons. */
function pearl(b: Builder) {
  const c = (f = 1) => b.mat(0x5e3a2c, M.glaze, { glow: 0.45 }).shade(f);
  c();
  b.lathe(0, 0, 0, [[0.17, 0], [0.13, 0.15], [0.11, 0.36], [0.15, 0.5], [0.08, 0.55]], 12);
  c(1.3); b.sphere(0, 0.7, 0, 0.18, 16);
  if (!b.hi) return;
  c(1.1);
  for (let r = 0; r < 5; r++) for (const s of [-1, 1]) for (const z of [-1, 1]) {
    const w = 0.13 - r * 0.008, yy = 0.07 + r * 0.1, pts: V3[] = [];
    for (let i = 0; i <= 10; i++) { const a = i * 0.7, rr = 0.075 * (1 - i / 13); pts.push([s * w + s * Math.cos(a) * rr, yy + Math.sin(a) * rr, z * 0.08]); }
    sweep(b, pts, 0.032, 5);
  }
}

// ---------- masonry ----------
/** Recessed panel with rounded corners on the plane z=0, centered at (cx, cy). */
function panelBlock(b: Builder, w: number, h: number, y: number, inset: number, dep: number) {
  const rr = (hw: number, hh: number, r: number): V2[] => {
    const pts: V2[] = [];
    for (let c = 0; c < 4; c++) {
      const cx = (c === 0 || c === 3 ? 1 : -1) * (hw - r), cy = (c < 2 ? 1 : -1) * (hh - r);
      for (let i = 0; i <= 2; i++) { const a = (c + i / 2) * Math.PI / 2; pts.push([cx + Math.cos(a) * r, cy + Math.sin(a) * r]); }
    }
    return pts;
  };
  const cy = y + h / 2, inner = rr(w / 2 - inset, h / 2 - inset, 0.035), lip = rr(w / 2 - inset + 0.015, h / 2 - inset + 0.015, 0.045);
  const outer: V2[] = lip.map(([x, yy], i) => {
    const c = Math.floor(i / 3), k = i % 3, ex = (c === 0 || c === 3 ? 1 : -1) * w / 2, ey = (c < 2 ? 1 : -1) * h / 2;
    if (k === 1) return [ex, ey];
    return (c % 2 === 0) === (k === 0) ? [ex, yy] : [x, ey];
  });
  const n = lip.length;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, Q = (p: V2, z: number): V3 => [p[0], cy + p[1], z];
    b.quad(Q(outer[i], 0), Q(outer[j], 0), Q(lip[j], 0), Q(lip[i], 0));
    b.keep(() => { b.shade(0.85); b.quad(Q(lip[i], 0), Q(lip[j], 0), Q(inner[j], -dep), Q(inner[i], -dep)); });
  }
  b.keep(() => { b.shade(0.93); for (let i = 1; i < n - 1; i++) b.tri([inner[0][0], cy + inner[0][1], -dep], [inner[i][0], cy + inner[i][1], -dep], [inner[i + 1][0], cy + inner[i + 1][1], -dep]); });
}

function pillar(b: Builder, x: number) {
  const base = 0.6, bw = PW + 0.16;
  b.solid(x, 0, PW + 0.1, PW + 0.1, PLAT - 1, PTOP);
  stone(b);
  if (!b.hi) {
    b.box(x, PLAT, 0, bw, base, bw); b.box(x, PLAT + base, 0, PW, PTOP - PLAT - base, PW);
    if (b.mid) { stone(b, 0.7); for (let i = 1; i < 7; i++) b.box(x, PLAT + base + i * ((PTOP - PLAT - base) / 7) - 0.01, 0, PW + 0.01, 0.02, PW + 0.01, { top: false }); }
    return;
  }
  const rnd = rng(Math.round(x * 100) + 999);
  // pedestal
  stone(b, 0.8); b.box(x, PLAT, 0, bw - 0.06, base, bw - 0.06);
  stone(b, 0.95); b.faces(x, 0, bw, bw, () => panelBlock(b, bw, base - 0.08, PLAT, 0.1, 0.03));
  b.frustum(x, PLAT + base - 0.08, 0, bw, bw, bw - 0.08, bw - 0.08, 0.05); b.box(x, PLAT + base - 0.03, 0, bw - 0.08, 0.03, bw - 0.08);
  // shaft courses
  const y0 = PLAT + base, n = 7, ch = (PTOP - y0) / n;
  stone(b, 0.55); b.box(x, y0, 0, PW - 0.05, PTOP - y0, PW - 0.05, { top: false });
  for (let i = 0; i < n; i++) {
    const y = y0 + i * ch + 0.008, hh = ch - 0.016;
    stone(b, 0.94 + rnd() * 0.1 - (i === 0 ? 0.06 : 0));
    b.faces(x, 0, PW, PW, () => panelBlock(b, PW, hh, y, 0.06, 0.02));
    b.box(x, y, 0, PW, hh, PW, { sides: false, bottom: true });
  }
}

function inscription(text: string) {
  return (g: CanvasRenderingContext2D, W: number, H: number) => {
    const chars = [...text].reverse(), s = H * 0.86;
    g.textAlign = 'center'; g.textBaseline = 'middle';
    chars.forEach((ch, i) => {
      const x = W * (0.17 + (0.7 * i) / 3) - s / 2, y = (H - s) / 2;
      brush(g, ch, x + 4, y + 5, s, '#35332e', 0.07);
      brush(g, ch, x, y, s, '#625f54', 0.05);
      brush(g, ch, x - 1, y - 1, s, '#747166', 0.02);
    });
    g.font = `bold ${s * 0.2}px ${FONT}`; g.fillStyle = '#5a5648';
    [...'中華民國'].forEach((ch, i) => g.fillText(ch, W * 0.045, H * (0.24 + i * 0.17)));
  };
}

function lintel(b: Builder, cx: number, text: string, stub: number) {
  const w = OUTER - INNER - PW, h = 0.48, y = PTOP - 0.56, d = 0.38;
  stone(b, 0.97);
  b.box(cx, y, 0, w + 0.04, h, d, { bottom: true });
  b.box(stub + Math.sign(stub) * (PW / 2 + 0.14), y + 0.04, 0, 0.3, h - 0.08, 0.3, { bottom: true });
  b.solid(cx, 0, w, d, y, y + h);
  if (!b.mid) return;
  for (const r of [0, Math.PI]) b.at(cx, y, 0, r, () => {
    if (b.hi) {
      const L = w / 2 - 0.2;
      stone(b, 0.86); b.extrude([[-L, h / 2], [-L + 0.1, 0.06], [L - 0.1, 0.06], [L, h / 2], [L - 0.1, h - 0.06], [-L + 0.1, h - 0.06]], d / 2, d / 2, [], { back: false });
      stone(b, 1.05);
      const hex = (l: number, e: number): V2[] => [[-l, h / 2], [-l + 0.11, e], [l - 0.11, e], [l, h / 2], [l - 0.11, h - e], [-l + 0.11, h - e]];
      b.extrude(hex(L + 0.05, 0.025), d / 2, d / 2 + 0.02, [hex(L, 0.065)], { back: false });
      for (const s of [-1, 1]) { const x = s * (L + 0.1); b.extrude([[x + s * 0.07, h / 2], [x - s * 0.03, 0.03], [x + s * 0.01, 0.03], [x + s * 0.11, h / 2], [x + s * 0.01, h - 0.03], [x - s * 0.03, h - 0.03]], d / 2, d / 2 + 0.02, [], { back: false }); }
    }
    if (r === 0) b.signboard('dg:' + text, 0, 0.08, d / 2 + 0.012, 1.36, 0.32, inscription(text), 0.25);
  });
}

/** Dougong cluster on top of a pillar: crossed arms with paired forward cantilevers. */
function dougong(b: Builder, x: number, y: number, H: number, k = 1) {
  wood(b, 1);
  const t = H / 4.4, w = 0.29 * k, o = 0.32 * k;
  if (b.lod === 2) { b.frustum(x, y, 0, 0.6, 0.6, 1.2 * k, 1.5 * k, H, { bottom: true }); return; }
  b.frustum(x, y, 0, 0.56 * k, 0.56 * k, 0.72 * k, 0.72 * k, t * 0.5, { bottom: true }); b.box(x, y + t * 0.5, 0, 0.72 * k, t * 0.4, 0.72 * k);
  wood(b, 1.08); arm(b, x, y + t * 0.9, 0, 1.25 * k, t, w); arm(b, x, y + t * 0.9, 0, 1.2 * k, t * 0.98, w, Math.PI / 2);
  wood(b, 0.9);
  for (const s of [-1, 1]) { b.box(x + s * o, y + t * 1.9, 0, w * 1.15, t * 0.5, w * 1.15, { bottom: true }); b.box(x, y + t * 1.88, s * 0.42 * k, w * 1.15, t * 0.52, w * 1.15, { bottom: true }); }
  b.box(x, y + t * 1.85, 0, w * 1.3, t * 2.6, w * 1.3);
  wood(b, 1.1);
  arm(b, x, y + t * 2.4, 0, 1.6 * k, t, w);
  for (const s of [-1, 1]) { arm(b, x + s * o, y + t * 2.4, 0, 1.75 * k, t * 0.98, w, Math.PI / 2); arm(b, x, y + t * 2.4, s * 0.42 * k, 1.3 * k, t * 0.95, w * 0.85); }
  if (b.hi) {
    wood(b, 0.88);
    for (const s of [-1, 1]) {
      for (const e of [-1, 1]) b.box(x + e * o, y + t * 3.35, s * 0.72 * k, w * 1.1, t * 0.45, w * 1.1, { bottom: true });
      b.box(x + s * 0.64 * k, y + t * 3.4, 0, w, t * 0.5, w, { bottom: true });
    }
  }
  wood(b, 1.0);
  for (const s of [-1, 1]) { arm(b, x, y + t * 3.72, s * 0.42 * k, 1.5 * k, t * 0.8, w * 0.8); arm(b, x + s * o, y + t * 3.75, 0, 2.05 * k, t * 0.9, w * 0.9, Math.PI / 2); }
  if (b.hi) for (const s of [-1, 1]) b.box(x, y + t * 3.2, s * 0.42 * k, 0.4, t * 0.55, w * 0.8);
}

// ---------- plaque ----------
// Brush-script outlines traced from the Yuji Boku typeface (SIL Open Font License), in a 100x100 box.
const GLYPHS: Record<string, string> = {
  '天': 'M94 85Q93 87 91 88Q89 89 86 89Q82 89 78 87Q73 86 71 84Q68 79 64 73Q60 67 56 61Q52 55 49 51Q46 56 43 62Q41 68 37 73Q34 78 29 82Q24 86 18 89Q17 88 15 88Q14 89 13 89Q12 89 11 90Q9 90 8 90Q7 89 7 89Q6 88 5 88Q5 88 6 87Q8 87 8 88Q11 86 14 84Q17 82 20 79Q24 77 25 75Q31 70 34 63Q38 56 40 48Q35 48 31 48Q26 49 22 50Q22 50 22 50Q21 50 21 51Q20 51 20 51Q19 51 18 51Q17 51 15 49Q14 47 13 46Q12 45 11 44Q11 42 9 41Q11 40 12 40Q14 40 16 41Q17 41 19 42Q24 41 30 40Q36 40 41 39Q42 37 42 33Q42 30 41 27Q40 23 39 21Q36 21 34 22Q31 22 29 22Q27 22 23 23Q21 20 19 17Q16 15 15 11Q18 11 20 11Q22 12 24 12Q26 13 28 14Q31 14 33 14Q37 14 43 13Q48 13 54 12Q59 11 64 11Q68 10 72 11Q76 12 79 15Q78 16 77 17Q76 17 75 18Q69 19 62 19Q55 20 48 20Q48 21 50 22Q51 23 52 25Q51 28 51 31Q51 35 50 38Q54 38 58 38Q61 38 65 37Q66 37 67 37Q67 36 68 36Q71 36 74 37Q77 39 78 40Q80 41 82 43Q78 44 73 45Q68 45 63 45Q58 45 53 46Q57 51 62 56Q67 61 72 65Q78 70 85 72Q86 73 87 74Q89 75 90 75Q91 77 92 79Q94 80 94 81Q95 82 95 83Q95 84 94 85Z',
  '下': 'M95 20Q93 20 92 20Q90 19 89 19Q86 19 84 19Q82 19 81 18Q81 18 80 18Q80 19 80 19Q76 18 73 18Q69 18 65 18Q63 18 61 18Q58 18 56 18Q56 19 56 20Q56 21 56 22Q55 23 55 25Q55 26 55 28Q59 29 62 31Q66 32 69 32Q72 35 75 39Q77 43 78 48Q75 49 72 48Q70 47 67 44Q64 42 62 39Q60 37 58 35Q57 33 55 32Q54 40 54 49Q55 58 55 67Q55 73 55 79Q55 85 55 90Q53 90 52 90Q50 89 48 87Q47 86 46 84Q45 82 45 81Q45 80 45 79Q46 79 46 78Q46 77 46 75Q47 73 47 69Q47 66 47 63Q47 60 47 58Q47 53 47 49Q47 46 47 42Q47 37 47 32Q47 28 47 24Q46 23 45 22Q44 20 44 19Q42 19 40 19Q38 19 36 20Q35 20 34 21Q33 21 32 21Q31 21 31 21Q30 21 30 21Q30 21 29 21Q27 21 26 22Q24 22 22 23Q20 24 18 25Q16 26 15 25Q13 25 11 23Q10 21 8 20Q7 18 5 17Q6 16 6 15Q6 15 7 13Q8 13 9 14Q9 14 10 14Q11 15 13 15Q14 15 16 14Q21 14 27 14Q32 13 38 13Q47 12 55 12Q63 11 70 11Q70 11 71 11Q71 11 72 11Q73 11 73 11Q75 11 76 11Q77 11 78 10Q78 10 79 10Q79 10 80 10Q82 10 85 10Q88 11 90 13Q93 14 94 16Q95 18 95 20Z',
  '為': 'M92 60Q91 61 88 61Q86 62 85 62Q84 64 84 66Q83 68 83 70Q83 71 83 72Q83 73 83 74Q83 80 80 85Q78 90 73 93Q71 95 69 95Q68 95 65 94Q65 94 65 94Q64 94 64 94Q61 93 58 92Q55 91 53 90Q52 89 49 88Q47 86 45 84Q43 83 42 82Q44 82 45 82Q46 82 47 83Q47 83 48 83Q48 83 49 83Q49 83 49 83Q49 82 49 82Q49 82 48 82H48Q48 82 48 82L49 82Q51 83 54 84Q57 85 60 85Q64 85 67 83Q70 80 72 76Q74 72 74 68Q74 63 73 58Q69 58 63 59Q58 59 52 60Q46 61 40 62Q40 62 39 62Q39 62 38 62Q38 62 38 62Q35 63 32 63Q30 63 27 60Q24 63 21 65Q19 67 15 69Q19 71 22 73Q24 76 26 80Q25 81 25 82Q25 82 26 83Q26 84 26 84Q26 84 26 84Q23 85 21 83Q18 82 17 80Q16 80 15 79Q15 79 14 79Q14 77 14 76Q14 75 13 74Q13 73 13 72Q13 71 13 70Q12 70 10 70Q9 69 8 69Q7 69 8 68Q9 68 9 68Q9 68 8 68Q12 67 14 65Q17 63 19 60Q21 58 23 55Q24 53 26 50H28Q30 45 34 41Q37 37 39 32Q37 32 34 32Q31 33 28 34Q26 34 25 36Q22 36 20 35Q18 34 16 32Q14 31 13 29Q15 29 15 29Q16 28 16 28Q16 28 16 28Q20 28 24 28Q27 27 31 27Q34 27 36 26Q39 26 42 26Q45 23 46 19Q48 15 50 11Q49 10 47 9Q45 8 44 7Q46 6 48 5Q50 5 52 5Q55 6 56 7Q57 7 57 7Q57 7 57 7Q58 7 58 7Q59 7 60 8Q61 9 62 10Q60 13 57 17Q55 20 53 24Q54 24 56 24Q58 24 59 23Q61 22 61 22Q67 22 70 24Q73 26 76 29Q76 30 75 31Q74 31 72 32Q71 32 70 33Q68 34 67 35Q66 37 65 39Q68 40 70 41Q73 43 74 46Q73 47 72 47Q70 47 69 47Q67 47 66 48Q65 49 64 50Q64 52 63 53Q64 53 66 53Q68 53 70 52Q72 51 73 51Q85 52 92 60ZM57 45Q54 45 52 45Q49 45 47 46Q45 46 43 47Q41 47 39 46Q37 49 35 51Q34 54 31 56Q35 56 39 56Q42 55 46 55Q50 54 53 54Q54 52 54 51Q55 50 56 48Q57 47 57 45ZM60 29Q58 29 57 29Q56 29 55 29Q54 29 53 29Q52 30 51 30Q48 32 46 35Q44 38 43 41Q44 40 46 40Q47 40 48 40Q50 40 52 40Q54 40 56 39Q57 37 58 34Q59 32 60 29ZM34 25Q31 26 28 25Q26 24 24 21Q22 19 21 16Q19 13 18 10Q25 11 29 15Q33 19 34 25ZM41 80Q37 81 34 79Q32 77 30 73Q29 70 28 66Q31 67 34 69Q37 71 39 74Q41 76 41 80ZM53 77Q51 77 49 75Q46 74 45 71Q43 68 43 65Q46 66 48 67Q51 68 53 70Q55 71 55 73Q56 75 53 77ZM66 77Q62 75 59 72Q56 69 55 64Q58 65 61 66Q64 67 65 70Q67 72 66 77Z',
  '公': 'M86 90Q86 91 86 92Q83 93 81 92Q79 91 77 89Q76 87 75 85Q74 84 74 84Q69 84 62 84Q55 85 48 85Q40 86 34 87Q27 89 23 91Q21 90 19 88Q18 86 16 85Q16 83 15 82Q14 81 13 80Q12 79 11 79Q11 78 10 76Q13 76 15 77Q18 78 19 79Q21 78 22 78Q23 77 24 77Q24 77 24 76Q24 76 25 75Q25 75 25 74Q26 73 26 74L27 73Q27 73 27 73Q27 73 27 74Q28 74 28 73Q28 73 28 73Q29 72 29 72Q30 71 29 70Q29 70 28 71Q28 71 27 72Q30 67 32 63Q35 59 38 55Q38 54 39 52Q40 50 41 48Q42 46 42 45Q43 44 43 43Q43 40 42 39Q40 37 40 35Q42 35 44 35Q47 36 49 36Q52 37 53 39Q55 41 55 43Q52 47 49 52Q47 56 44 61Q42 65 38 68Q38 69 37 70Q37 70 36 71L36 71Q36 73 34 75Q32 77 32 78Q34 79 37 78Q40 78 43 78Q44 78 45 78Q46 78 47 77Q51 77 55 77Q59 77 62 77Q66 77 68 76Q68 76 69 75Q69 75 70 74Q69 69 67 66Q64 63 62 60Q60 56 58 53Q62 54 66 57Q70 60 74 64Q78 68 82 71Q85 74 85 80Q86 85 86 90ZM94 49Q91 49 89 46Q86 44 84 41Q82 38 79 36Q80 36 79 35Q79 35 79 35Q79 34 79 34Q79 34 79 33Q74 27 69 21Q64 15 60 8Q59 7 61 8Q67 10 74 14Q80 19 86 23Q88 25 90 27Q92 29 93 31Q94 33 95 36Q95 40 95 43Q95 46 94 49ZM38 16Q39 17 37 19Q36 21 35 23Q34 23 34 24Q33 24 33 25Q30 29 27 33Q24 38 21 41Q18 45 14 47Q13 47 13 48Q13 48 12 49Q11 48 11 48Q10 48 9 48Q8 47 7 47Q6 46 5 48Q10 41 16 34Q21 27 26 19Q25 18 23 17Q22 15 21 14Q20 13 19 12Q21 11 24 11Q27 11 30 11Q33 12 36 13Q38 14 38 16Z',
  '孫': 'M90 59Q90 60 89 60Q89 61 88 61Q85 58 81 57Q77 56 72 58Q71 60 71 64Q72 67 72 71Q72 72 72 73Q73 74 73 75Q73 79 73 82Q73 85 71 87Q71 88 70 89Q69 89 67 89Q62 87 59 84Q55 81 52 78Q52 77 52 77Q52 77 52 77Q52 77 51 77Q51 76 51 76Q50 77 48 79Q47 80 47 81Q44 81 43 80Q42 79 42 77Q42 75 42 73Q42 73 42 72Q42 72 42 72Q44 71 46 68Q48 66 49 63Q49 63 49 63Q50 63 50 63Q53 64 53 66Q54 69 53 71Q53 74 51 76Q53 77 56 78Q59 79 63 78Q64 78 64 78Q64 77 65 77Q65 74 65 70Q65 67 65 64Q64 60 64 58Q60 59 56 59Q52 60 50 62Q48 61 45 59Q43 57 43 54Q44 55 45 54Q46 54 47 54Q49 54 50 54Q51 53 52 54Q55 52 57 50Q59 48 61 46L60 45Q59 44 57 44Q55 44 53 43Q51 42 49 40Q48 38 46 37L46 36Q47 36 48 36Q49 36 50 36Q51 36 52 36Q52 36 54 36Q55 33 57 31Q59 29 61 26Q61 26 59 27Q58 27 56 28Q54 29 53 29Q51 29 50 28Q49 27 48 25Q49 26 49 25Q49 25 50 25Q50 25 50 25Q50 25 51 25Q51 25 50 25Q50 25 50 25Q50 25 51 25Q51 25 52 24Q52 24 53 24Q54 23 54 24Q58 21 62 19Q67 17 72 15Q72 14 71 14Q70 13 70 13Q71 11 74 11Q76 11 78 12Q81 12 83 14Q85 15 86 17Q85 18 82 19Q80 20 77 20Q75 21 72 21Q69 22 67 23Q68 24 69 26Q70 27 69 29Q66 31 64 33Q61 36 59 38Q60 39 62 41Q64 42 65 42Q65 41 65 41Q65 41 64 41Q64 41 64 41Q64 41 65 41Q65 41 65 41Q66 41 66 41Q66 41 67 41Q67 40 66 40Q66 41 66 41Q66 40 66 40Q67 40 68 39Q69 39 69 39Q69 38 69 39Q68 39 68 39Q68 38 69 38Q70 37 71 37Q71 37 70 37Q70 37 70 37Q71 35 72 34Q74 33 75 32Q75 31 76 29Q76 28 75 27Q75 26 76 26Q77 26 77 26Q77 27 78 27Q79 28 79 28Q81 29 83 31Q84 32 84 33Q83 35 81 36Q79 37 77 39Q75 40 74 42Q78 43 82 45Q85 47 88 50Q90 54 90 59ZM53 21Q50 21 48 22Q47 23 45 25Q44 26 43 28Q42 29 40 31Q39 32 38 33Q38 33 37 34Q36 35 35 36Q36 38 39 40Q41 41 44 42L45 43Q45 44 43 45Q42 46 40 47Q40 47 39 47Q39 50 39 53Q39 57 40 60Q40 64 40 68Q40 72 39 76Q38 79 37 82Q36 85 33 86Q32 87 29 87Q27 86 25 85Q22 83 22 82Q22 82 22 82Q23 82 23 82Q23 82 22 81Q21 81 21 81Q21 81 21 80Q22 80 22 81Q22 81 23 81Q23 80 23 80Q22 80 21 80Q21 80 20 80Q19 77 17 76Q15 74 15 74Q16 74 16 75Q17 75 18 75Q20 76 22 76Q24 76 27 76Q29 75 30 72Q31 70 32 66Q32 62 32 58Q32 54 32 51Q32 50 32 50Q29 52 26 53Q24 54 21 55Q19 57 18 59Q14 60 12 58Q10 56 8 54Q7 53 7 52Q6 51 5 51Q6 50 7 50Q8 50 10 49Q13 51 16 49Q20 48 23 46Q25 45 27 45Q28 44 30 43Q28 39 26 35Q23 32 20 29Q22 28 23 29Q24 30 26 30Q27 31 27 31Q28 32 29 32Q32 30 34 27Q35 24 38 21Q33 21 28 21Q24 22 21 24Q21 23 20 23Q20 23 19 23Q19 23 19 23Q17 22 16 20Q14 19 13 18Q12 17 11 15Q14 14 16 14Q19 14 20 16Q25 15 30 15Q35 14 39 13L40 12Q46 11 49 14Q52 16 53 21ZM94 82Q94 83 93 83Q91 82 91 82Q88 80 87 78Q85 76 84 73Q82 70 81 67Q79 65 77 63Q77 62 77 62Q77 62 77 62Q80 62 83 63Q86 64 89 66Q92 68 93 70Q94 72 95 76Q95 79 94 82ZM79 50Q78 48 76 46Q74 45 72 43Q72 43 72 43Q72 43 72 44Q70 45 68 47Q66 48 65 50Q65 50 64 51Q63 51 63 51Q62 52 63 52Q64 52 66 52Q68 52 70 52Q72 52 75 52Q77 51 79 50Z',
  '文': 'M95 89Q94 90 93 90Q92 90 91 90V92Q90 92 89 92Q89 92 88 92Q87 92 86 92Q85 92 83 92Q78 92 74 91Q70 89 67 86Q64 83 62 80Q59 77 57 74Q54 71 52 69Q44 76 36 82Q28 88 17 92Q15 93 13 92Q12 92 11 92Q9 92 8 92Q7 91 5 91Q5 91 6 91Q8 90 9 91Q11 89 14 88Q17 87 20 85Q22 84 24 82Q24 82 24 82Q24 83 23 83Q22 84 22 84Q24 83 26 82Q28 80 29 79Q29 79 29 79Q28 79 28 80Q27 80 27 80Q27 79 29 79Q30 78 31 78Q31 78 31 78Q31 77 32 77Q33 76 34 75Q34 74 36 72Q36 72 36 73Q36 73 37 73Q39 70 41 67Q44 63 46 62Q42 55 38 49Q33 43 30 37Q29 36 28 35Q28 34 28 34Q33 37 39 42Q45 48 50 53Q51 54 52 53Q53 52 54 50Q55 48 55 46Q56 44 57 41Q58 39 58 37Q57 36 57 35Q57 34 56 32Q60 31 63 34Q66 36 68 38Q67 43 66 46Q64 50 62 53Q60 56 58 60Q60 63 63 65Q66 67 70 69Q73 71 77 72Q80 74 83 76Q85 77 87 78Q88 79 90 81Q92 82 93 83Q94 85 94 86Q95 88 95 89ZM92 28Q91 30 90 30Q89 29 87 30Q80 29 72 29Q63 29 55 30Q47 30 39 31Q31 32 25 34Q24 33 22 34Q21 34 19 35Q19 36 18 36Q17 37 16 37Q14 34 11 31Q8 29 6 25Q7 25 8 25Q9 25 9 25Q10 24 11 24Q12 24 12 24Q17 26 22 25Q27 25 33 24Q36 24 40 24Q43 23 47 23Q47 23 47 22Q47 21 47 21Q47 20 47 19Q47 19 47 18Q45 17 43 15Q41 14 38 13Q36 11 36 9Q38 8 41 8Q44 7 47 8Q50 8 52 10Q54 11 54 13Q54 14 54 15Q54 16 53 17Q53 18 53 20Q52 21 52 22Q55 22 58 22Q61 22 64 22Q67 22 69 21Q71 21 73 21Q74 22 74 21Q74 20 74 20Q78 20 82 21Q86 21 89 23Q91 25 92 28ZM22 85Q20 85 19 86Q17 87 17 87Q18 87 20 86Q21 85 22 85Z',
  '信': 'M95 27Q92 28 89 29Q85 29 81 29Q80 29 79 29Q78 29 77 29Q71 29 64 29Q58 30 52 31Q51 32 50 32Q50 32 49 32Q47 33 46 33Q45 34 43 33Q42 33 40 32Q39 31 38 30Q37 29 36 28Q34 31 32 33Q31 36 29 39Q30 45 31 51Q31 57 31 63Q31 65 31 67Q31 70 31 71Q31 73 31 75Q31 76 31 78Q32 81 32 84Q32 87 31 90Q30 91 28 90Q27 89 26 88Q25 86 25 84Q25 84 24 83Q24 82 24 82Q25 76 25 69Q25 62 25 56Q25 53 25 51Q25 48 25 46Q25 46 25 47Q24 48 23 49Q21 51 19 54Q17 56 15 59Q14 61 12 62Q11 64 9 65Q8 65 7 65Q6 64 5 62Q8 59 11 55Q13 52 16 48Q16 47 17 45Q18 44 19 43Q20 42 21 40Q21 38 22 36Q24 33 25 30Q26 30 26 28Q27 26 28 25Q29 23 29 21Q30 19 30 18Q30 17 29 16Q28 15 27 14Q26 13 26 11Q29 11 32 11Q34 12 37 13Q39 14 40 16Q41 19 40 20Q40 21 39 23Q39 23 39 24Q39 24 38 25Q42 26 47 26Q52 26 57 25Q59 25 60 25Q61 25 62 24Q63 24 63 23Q63 22 62 21Q62 20 62 19Q62 19 63 18Q61 17 59 15Q57 14 55 12Q55 11 56 11Q56 11 57 11Q58 11 58 11Q58 11 58 10Q58 10 59 10Q60 9 63 10Q65 10 67 12Q69 13 69 14Q70 16 69 17Q69 18 68 19Q68 20 67 21Q67 22 67 24Q68 24 69 24Q70 24 71 24Q74 23 77 23Q80 23 82 22Q90 23 95 27ZM90 66Q88 67 87 68Q86 69 85 69Q84 71 83 75Q82 78 82 81Q82 84 82 87Q81 87 79 87Q77 87 75 87Q70 87 63 87Q57 88 53 89Q51 88 49 86Q47 84 46 82Q47 81 47 79Q47 76 47 74Q47 71 47 69Q46 67 44 66Q45 66 45 65Q44 65 44 64Q44 63 44 63Q44 62 44 61Q49 62 56 62Q63 61 69 61Q70 61 71 60Q71 60 72 60Q73 60 73 60Q73 59 73 59Q78 59 82 60Q86 62 89 64Q89 64 89 65Q89 66 90 66ZM75 81Q76 80 75 80Q74 80 74 80Q75 77 75 73Q75 69 75 66Q70 65 65 66Q59 66 55 68Q54 71 54 75Q54 79 54 83Q57 83 60 83Q62 83 65 82Q67 82 70 82Q72 82 74 82Q74 82 74 82Q74 81 75 81Q75 81 75 81ZM83 51Q81 53 79 54Q76 54 73 54Q72 54 71 54Q70 54 68 54Q67 54 65 55Q64 55 62 55Q60 56 57 56Q55 57 52 56Q51 55 50 55Q49 54 48 53Q47 52 47 50Q51 51 55 51Q59 50 63 50Q65 50 67 50Q69 49 71 49Q73 48 76 49Q79 49 81 51Q81 51 82 51Q82 51 83 51ZM82 40Q78 41 73 42Q69 43 64 43Q59 44 54 45Q52 44 50 43Q48 42 48 39Q52 39 58 38Q63 38 69 37Q71 36 74 36Q76 36 78 38Q80 39 82 40Z',
  '義': 'M92 92Q92 93 91 94Q90 94 89 95Q83 94 79 92Q75 90 72 87Q69 84 67 81Q64 78 63 75Q61 76 58 78Q55 79 52 80Q49 81 47 81Q44 80 42 78Q47 77 51 74Q55 72 59 69Q58 68 57 65Q55 62 55 60Q51 60 47 60Q43 61 40 61Q40 62 40 63Q40 65 40 66Q41 66 42 65Q44 65 45 64Q47 65 49 65Q51 65 53 66Q51 69 47 70Q43 70 40 71Q40 72 40 73Q40 73 40 74Q40 76 40 79Q41 82 40 84Q40 87 40 89Q39 91 37 92Q36 92 33 91Q30 89 26 86Q23 83 20 81Q21 81 23 81Q25 81 26 82Q28 82 29 82Q31 83 32 82Q33 80 34 78Q34 75 34 73Q32 74 28 75Q25 77 22 78Q21 78 21 78Q21 79 21 79Q17 80 15 79Q12 77 10 75Q9 75 9 74Q8 74 8 74Q8 73 9 72Q10 72 11 72Q12 71 12 71Q15 72 18 72Q21 72 24 71Q27 70 30 69Q31 68 32 68Q33 68 34 67Q34 67 34 66Q34 66 34 65Q34 63 34 62Q31 63 29 63Q26 64 24 65Q20 66 18 65Q15 65 13 63Q12 62 10 61Q10 61 10 61Q15 60 22 59Q28 58 33 57Q34 57 34 56Q33 56 33 55Q33 55 33 55Q33 54 33 54Q33 54 32 55Q31 55 31 55Q28 56 26 56Q23 57 21 55Q23 54 26 52Q29 51 31 50Q34 48 36 47Q35 47 35 46Q35 46 34 46Q34 45 35 45Q35 45 36 45Q36 44 35 44Q34 44 33 44Q33 44 32 44Q32 44 32 45Q31 45 30 45Q29 45 29 45Q27 45 25 44Q22 42 21 41Q19 40 19 40Q23 40 27 40Q32 40 36 39Q41 39 45 38V34Q42 35 38 35Q34 35 31 36Q31 36 30 36Q29 35 29 35Q27 35 25 34Q23 33 24 31Q29 31 35 30Q40 30 45 29Q45 29 45 28Q45 27 45 26Q45 26 45 26Q41 26 38 26Q35 26 32 28Q29 28 27 26Q25 25 23 24Q22 22 20 21Q21 21 22 21Q23 20 23 20Q28 21 31 21Q34 21 39 21Q39 21 39 21Q40 21 40 21Q40 21 39 20Q39 20 39 20Q36 19 34 18Q31 16 30 14Q28 12 29 9Q31 10 34 11Q36 12 39 13Q41 15 42 17Q43 18 41 21Q46 20 49 20Q52 19 54 19Q56 17 58 15Q60 13 64 10Q63 9 62 8Q61 7 60 7Q62 5 64 5Q66 5 69 6Q71 7 73 9Q74 10 74 12Q72 14 69 15Q65 16 63 18Q65 18 68 18Q70 18 73 19Q75 20 76 22Q74 23 71 23Q68 23 64 23Q61 23 58 24Q54 24 52 25Q52 25 52 26Q52 27 52 27Q52 28 52 28Q54 29 56 28Q58 28 59 27Q60 27 60 27Q60 27 61 26Q63 27 65 28Q67 28 69 29Q71 30 72 31Q70 32 66 32Q62 33 58 33Q55 33 52 34Q52 34 52 36Q52 37 52 38Q54 38 57 38Q60 37 62 37Q63 36 65 36Q66 36 67 36Q68 37 70 37Q72 37 74 38Q76 39 77 40Q75 42 70 42Q66 42 62 42Q61 42 59 42Q57 42 56 42Q56 42 57 43Q58 44 59 45Q59 45 60 46Q60 46 60 46Q60 48 60 49Q60 51 60 52Q60 53 60 53Q60 53 60 54Q65 54 68 53Q72 52 75 52Q73 51 71 50Q68 50 66 49Q67 47 66 47Q65 46 65 46Q64 45 63 44Q63 44 63 43Q65 43 66 43Q68 43 69 44Q70 44 71 44Q72 44 73 44Q73 46 74 47Q75 48 76 49Q77 49 77 52Q77 52 77 52Q76 52 75 52Q75 52 75 52Q76 53 77 53Q79 53 81 54Q83 54 84 55Q85 56 85 57Q83 58 79 58Q76 58 73 58Q70 58 67 58Q64 58 61 59Q61 60 62 62Q63 64 64 66Q65 65 65 65Q66 64 66 63Q66 62 66 62Q66 61 65 60Q68 59 71 59Q73 59 75 61Q78 62 78 65Q74 66 72 68Q69 70 67 72Q69 75 72 78Q75 81 79 83Q81 83 81 82Q82 80 81 78Q81 78 81 76Q81 75 81 73Q81 71 81 71Q81 71 81 71Q81 72 82 72Q82 73 82 73Q82 74 82 74Q83 74 83 75Q83 75 83 75Q84 76 84 76Q84 76 84 74Q87 77 88 79Q89 81 89 82Q89 83 89 83Q89 84 90 85V85Q90 86 91 88Q92 91 92 92ZM53 55Q53 51 51 48Q50 45 47 43Q45 43 42 43Q40 43 37 44Q38 45 40 45Q41 45 43 45Q45 46 46 47Q46 49 46 49Q46 49 46 51Q44 51 42 51Q41 52 39 52Q39 53 40 54Q40 55 40 56Q43 56 46 55Q50 55 53 55Z',
  '和': 'M95 40Q93 41 91 43Q89 44 88 46Q87 49 86 54Q86 57 86 61Q86 64 85 66Q86 66 86 67Q85 68 84 67Q84 68 84 68Q85 68 85 69Q85 69 85 70Q85 70 85 70Q85 70 85 71Q86 71 86 72Q87 74 87 75Q85 75 83 75Q81 75 78 75Q74 76 69 76Q65 76 60 76Q60 76 60 76Q60 77 60 78Q60 79 60 79Q58 80 57 80Q56 79 55 78Q55 78 54 77Q54 75 53 74Q53 72 52 70Q52 69 52 68Q51 66 51 64Q51 62 51 60Q51 54 51 49Q51 43 49 41Q46 42 43 42Q41 43 38 43Q37 46 38 47Q40 48 41 50Q41 50 42 50Q42 51 42 51Q44 53 46 56Q47 59 49 61Q49 61 49 61Q48 61 48 61Q47 62 45 62Q44 62 42 61Q41 60 40 58Q39 57 37 57Q37 59 37 62Q38 65 38 69Q38 70 38 73Q38 75 38 76Q38 80 38 84Q37 87 35 90Q35 90 34 90Q34 90 34 90Q33 90 33 90Q32 89 31 90Q31 89 31 89Q31 88 30 88Q30 87 30 87Q24 83 20 78Q20 76 19 76Q19 75 19 74Q18 74 18 73Q18 73 18 72Q16 73 15 74Q15 76 13 76Q11 77 10 76Q8 76 7 75Q6 75 6 75Q6 75 5 74Q5 74 5 74Q5 73 5 73Q6 73 6 73Q6 72 6 72Q9 70 11 67Q14 64 16 61Q18 58 21 55Q21 55 22 53Q23 52 24 50Q25 49 26 47Q28 46 28 45Q26 45 24 45Q21 46 19 47Q18 47 17 47Q16 48 15 48Q12 46 10 43Q9 39 7 37Q9 37 11 38Q14 39 15 39Q19 39 23 39Q27 39 31 37Q31 37 31 36Q31 33 31 30Q31 26 30 24Q27 24 25 26Q22 27 19 28Q18 28 17 26Q16 25 15 24Q17 22 20 20Q24 18 27 17Q31 15 34 14Q34 13 33 12Q32 12 31 11Q33 10 35 10Q38 10 40 10Q43 11 45 12Q47 13 48 16Q45 17 42 18Q39 20 36 21Q39 23 39 27Q40 31 38 34Q40 35 41 35Q43 35 44 36Q46 36 47 37Q48 36 49 35Q50 34 51 35Q53 35 55 35Q57 35 60 35Q61 34 62 34Q63 34 64 34Q67 34 69 34Q72 33 74 33Q74 33 74 32Q75 32 75 32Q79 31 82 32Q85 33 88 34Q89 35 90 35Q91 36 92 36Q92 37 92 37Q91 37 91 37Q92 38 93 38Q94 39 95 40ZM76 40Q74 40 71 40Q68 40 65 41Q61 41 59 41Q59 42 59 43Q59 44 59 44Q59 47 60 52Q60 56 60 60Q60 65 60 69Q63 69 65 69Q67 69 69 68Q71 68 73 68Q74 68 76 68Q76 67 76 66Q76 64 76 63Q77 58 77 52Q77 46 76 40ZM31 75Q31 74 31 73Q31 72 31 71Q31 69 31 66Q31 62 31 60Q31 57 31 56Q27 59 23 64Q19 68 18 72Q20 72 22 74Q24 75 26 76Q27 76 29 76Q30 76 31 75Z',
  '平': 'M95 54Q96 56 94 56Q92 57 89 57Q88 57 87 57Q87 57 86 57Q81 56 76 56Q70 56 65 55Q59 55 54 56Q54 58 54 63Q54 68 54 72Q54 78 53 83Q52 88 50 92Q48 90 47 87Q46 84 46 80Q46 77 46 73Q46 69 46 64Q45 60 45 56Q40 56 33 57Q26 57 21 59Q21 59 20 60Q19 60 19 60Q18 61 17 61Q16 61 15 61Q14 61 13 60Q12 59 11 58Q10 57 9 56Q9 56 8 55Q7 54 6 53Q5 51 5 50Q7 50 9 50Q12 50 13 51Q14 50 15 50Q18 51 23 50Q28 50 33 49Q36 49 40 49Q43 48 45 48Q45 46 45 43Q45 39 45 34Q45 30 45 26Q45 22 44 19Q39 20 34 20Q29 20 25 22Q24 21 23 20Q23 20 22 19Q20 17 19 14Q17 12 18 9Q20 8 21 9Q22 10 24 10Q25 11 26 11Q27 12 29 12Q32 12 35 12Q39 12 43 11Q46 11 48 10Q50 10 53 10Q57 10 61 10Q65 10 68 9Q68 9 68 8Q68 8 69 8Q72 9 75 10Q78 12 80 14Q79 17 76 17Q73 18 70 18Q69 18 69 18Q68 18 68 18Q64 18 61 18Q57 18 53 18Q54 21 54 25Q55 28 55 32Q55 36 54 40Q54 43 54 46Q54 46 54 47Q54 48 54 48Q55 48 56 48Q57 48 59 48Q62 48 67 48Q71 48 74 48Q78 47 79 45Q81 46 83 47Q85 48 88 49Q90 50 92 51Q94 52 95 54ZM76 29Q75 32 73 35Q72 38 70 40Q68 43 65 44Q65 43 64 43Q64 43 63 44Q62 44 62 44Q61 44 61 44Q63 42 63 39Q64 36 65 32Q65 31 65 31Q65 30 66 30Q66 29 66 28Q66 27 66 27Q66 26 66 26Q66 25 65 23Q65 22 65 21Q68 21 70 22Q72 24 74 26Q75 27 75 28Q76 28 76 29ZM33 32Q33 32 33 33Q34 33 34 34Q35 36 35 39Q36 41 35 43Q35 45 32 47Q30 45 28 43Q27 41 26 38Q25 35 25 32Q24 29 23 26Q26 27 28 29Q31 30 33 32Z',
  '忠': 'M87 31Q85 33 83 33Q81 34 78 35Q77 38 75 42Q74 45 74 48Q74 50 74 51Q73 52 72 52Q68 52 64 52Q60 53 57 53Q53 53 48 53Q48 55 48 57Q48 59 48 61Q47 62 46 62Q46 62 45 62Q44 61 43 60Q43 60 42 59Q42 58 42 56Q42 54 42 53Q37 53 34 54Q30 54 27 54Q27 55 27 56Q27 57 26 58Q23 57 20 55Q18 53 16 50Q16 50 17 49Q17 49 17 49Q18 46 17 43Q17 39 16 37Q15 35 13 34Q12 33 12 31Q11 31 11 31Q11 31 10 31Q10 30 9 30Q9 30 9 29Q9 29 10 29Q11 29 11 29Q12 28 13 28Q14 27 16 28Q16 28 16 27Q16 27 16 27Q20 26 25 26Q29 26 33 26Q38 26 41 25Q41 19 40 14Q39 9 37 6Q38 5 39 5Q41 5 43 6Q44 7 45 7Q49 9 50 13Q51 16 50 20Q50 21 50 22Q50 23 50 24Q50 25 50 25Q52 25 54 25Q56 25 58 25Q60 24 63 24Q65 24 68 24Q69 23 71 23Q72 22 74 22Q76 22 79 24Q82 25 84 27Q84 28 85 28Q85 29 86 29Q86 29 86 30Q87 30 87 31ZM91 84Q87 90 81 93Q74 94 66 94Q58 93 51 92Q44 90 39 87Q35 82 31 75Q28 68 26 61Q27 60 28 61Q29 62 29 63Q30 64 30 64Q33 67 36 72Q39 76 42 81Q44 82 47 83Q50 85 54 85Q58 86 61 85Q62 85 64 84Q66 84 67 83Q67 83 68 83Q68 83 69 83Q70 83 71 83Q72 82 72 81Q72 78 70 76Q68 74 65 71Q63 69 61 68Q62 67 63 67Q65 68 66 68Q66 68 66 68Q69 69 72 70Q75 72 77 73Q80 74 82 74Q83 76 85 77Q87 78 89 80Q91 81 91 84ZM66 29Q62 29 59 29Q55 29 50 30Q50 30 49 30Q49 33 49 38Q49 43 49 48Q50 48 51 48Q52 47 54 47Q56 47 59 47Q62 46 65 46Q65 45 65 43Q65 41 66 39Q66 36 67 34Q67 31 66 29ZM42 48Q42 46 42 44Q42 42 42 39Q42 36 41 34Q41 31 41 30Q40 30 37 31Q33 31 30 31Q27 31 25 32Q25 34 25 37Q25 40 26 44Q26 45 26 46Q26 47 26 48Q30 48 34 48Q39 48 42 48ZM25 94Q25 94 24 94Q24 94 24 94Q23 94 23 95Q19 94 16 91Q13 88 12 84Q13 84 14 82Q15 81 15 79Q15 79 15 80Q15 80 15 80Q16 79 16 79Q16 78 15 77Q15 76 15 76Q16 75 16 73Q16 72 15 69Q15 67 15 65Q15 63 16 62Q18 64 20 65Q22 67 23 69Q23 73 23 76Q23 78 23 81Q24 84 24 86Q24 89 24 91Q24 92 24 92Q24 92 25 92Q25 92 25 93Q25 93 25 94ZM85 65Q84 67 82 67Q79 68 77 68Q72 66 68 62Q64 59 61 56Q67 55 72 56Q77 56 80 59Q82 60 83 61Q85 63 85 65ZM60 73Q60 75 59 76Q58 77 56 77Q54 77 52 75Q50 74 49 72Q47 70 46 69Q46 68 46 68Q45 67 45 66Q45 66 45 65Q44 65 44 64Q46 63 49 64Q52 65 54 66Q57 67 58 69Q60 71 60 73Z',
  '孝': 'M95 65Q92 67 88 67Q84 67 80 66Q80 66 79 66Q76 66 72 66Q68 66 65 67Q66 72 66 77Q66 82 65 86Q63 89 61 92Q59 94 56 95Q53 95 51 94Q50 94 48 92Q46 91 44 90Q42 88 40 88Q40 87 39 86Q39 85 38 85Q37 84 37 84Q36 83 36 81Q37 82 38 83Q39 83 40 84Q41 84 43 85Q45 85 47 86Q49 86 50 86Q53 86 54 84Q56 82 56 79Q58 76 58 73Q58 69 57 66Q53 67 50 67Q46 67 43 68Q41 68 39 69Q37 70 35 72Q33 71 32 71Q31 71 29 70Q28 70 27 68Q26 66 25 66Q24 66 24 67Q23 67 23 67Q22 68 22 68Q21 68 21 69Q21 69 20 69Q20 68 20 68Q20 68 19 68Q18 69 17 70Q16 71 15 71Q15 71 15 71Q15 70 15 70Q15 70 14 70Q14 70 14 70Q13 71 12 71Q12 71 11 70Q11 71 10 71Q9 72 8 72Q6 72 5 71Q8 70 10 69Q13 67 15 66Q16 66 17 66Q18 66 19 65Q20 64 21 63Q20 63 19 64Q19 64 19 64Q18 65 18 65Q17 65 16 65Q18 64 20 62Q22 61 24 59Q28 57 31 54Q31 54 31 54Q32 54 32 54Q32 54 33 54Q33 54 32 54Q32 54 32 53Q33 52 35 51Q37 50 38 48Q38 48 38 48Q38 47 37 47Q37 47 37 47Q39 46 41 46Q42 45 43 45Q45 43 46 42Q47 41 49 39Q45 38 42 39Q39 39 35 40Q34 40 34 40Q34 40 33 41Q31 41 29 42Q27 43 26 44Q24 45 23 45Q19 45 16 42Q13 40 11 37Q16 37 21 36Q26 36 32 35Q36 34 40 34Q45 33 49 33Q49 32 49 32Q49 31 49 30Q49 30 48 29Q48 29 48 28Q47 28 46 28Q45 28 43 28Q41 28 39 28Q37 29 35 30Q33 28 30 26Q28 24 26 21Q29 20 32 20Q34 20 37 21Q37 21 37 21Q40 22 42 22Q45 22 48 21Q48 21 48 20Q48 19 48 19Q49 18 49 16Q49 15 48 14Q48 13 46 11Q45 10 44 9Q43 7 43 6Q44 5 45 5Q46 5 47 6Q48 6 48 6Q49 6 50 6Q52 7 54 8Q56 10 57 13Q58 16 56 20Q57 20 60 20Q62 20 65 19Q67 18 69 18Q69 16 68 16Q68 15 67 13Q70 12 72 12Q75 13 78 14Q80 15 81 17Q81 18 80 19Q79 20 77 21Q77 22 77 23Q77 24 77 25Q73 25 70 27Q67 30 65 32Q66 32 68 32Q70 32 72 32Q73 32 74 32Q76 32 77 32Q79 30 80 30Q82 30 84 31Q86 31 88 32Q90 33 92 33Q92 34 93 34Q94 35 94 36Q93 38 92 38Q90 38 88 38Q87 38 87 38Q86 37 85 37Q81 37 76 37Q72 37 68 38Q66 38 63 38Q61 38 59 38Q58 39 56 41Q54 42 52 44Q54 43 56 43Q58 43 60 43Q61 43 63 43Q64 43 66 43Q67 43 68 42Q69 42 69 42Q72 41 74 42Q77 43 79 44Q80 45 81 45Q82 46 83 46Q83 48 82 49Q81 49 80 50Q79 50 79 50Q78 50 78 50Q74 52 71 55Q67 58 64 60Q64 60 65 60Q65 60 66 60Q69 61 73 61Q76 61 79 59Q84 59 88 60Q92 61 95 65ZM68 47Q60 47 54 48Q48 50 42 52Q40 55 36 58Q33 60 29 63Q31 63 33 63Q35 63 37 62Q41 62 46 62Q51 61 56 61Q56 60 55 60Q55 59 55 59Q54 58 54 58Q54 57 54 57Q53 55 51 54Q49 53 48 52Q48 52 48 52Q49 52 49 51Q49 51 49 51Q51 51 53 52Q54 53 56 54Q57 54 59 54Q60 54 62 53Q64 52 66 50Q68 48 68 47ZM61 26Q61 26 60 26Q59 26 58 26Q57 26 57 26Q56 26 56 26Q56 27 56 28Q56 28 56 29Q55 30 55 31Q55 31 55 33Q56 32 56 32Q57 32 58 30Q60 29 60 28Q61 27 61 26Z',
  '仁': 'M43 15Q44 17 43 18Q42 20 41 21Q40 22 40 22Q40 23 39 23Q39 24 39 25Q39 26 38 26Q37 29 34 32Q32 35 32 37Q32 39 32 41Q32 43 31 44Q32 52 32 60Q32 68 32 76Q31 84 30 91Q27 91 26 90Q24 88 23 86Q23 85 23 85Q22 84 22 84Q22 83 23 82Q23 80 24 80Q24 74 25 68Q25 63 25 58Q25 53 25 47Q23 50 22 53Q20 55 18 58Q16 61 14 63Q13 64 12 65Q10 66 9 66Q7 67 5 66Q5 63 5 62Q6 60 7 59Q8 58 9 57Q10 57 10 55Q11 55 12 54Q12 53 13 52Q13 52 14 51Q14 50 15 50Q15 48 16 47Q17 45 18 44Q19 44 19 45Q19 45 19 45Q20 44 20 44Q19 43 19 43Q23 36 26 30Q30 24 33 16Q32 15 31 13Q30 11 29 9Q33 8 37 10Q41 11 43 15ZM95 75Q93 76 90 75Q88 75 86 75Q85 75 84 74Q83 74 82 74Q77 74 71 74Q65 75 59 75Q56 76 52 76Q49 76 46 77Q44 78 41 77Q38 76 36 74Q34 72 33 70Q39 69 47 68Q55 67 63 67Q71 66 77 67Q78 66 78 65Q79 64 80 64Q83 65 86 66Q89 68 91 69Q93 71 95 75ZM87 32Q84 32 81 33Q77 34 73 34Q69 35 66 35Q66 35 65 34Q65 34 65 34Q63 34 62 34Q60 35 59 35Q56 35 53 36Q50 36 47 36Q45 35 42 33Q42 32 42 32Q41 31 41 31Q41 31 41 30Q40 30 40 29Q46 28 52 28Q58 28 64 27Q70 26 76 25L77 24Q80 25 83 27Q86 28 87 32Z',
  '愛': 'M93 43Q94 46 93 47Q92 48 91 49Q89 50 88 51Q86 51 85 52Q83 52 83 53Q81 52 79 51Q77 51 76 49Q75 48 74 46L80 40Q80 38 80 37Q79 36 78 35Q68 35 58 35Q49 35 40 36Q31 37 24 39Q21 44 19 49Q18 54 19 60Q16 61 13 59Q11 58 9 56Q8 53 6 51Q7 51 7 50Q7 50 7 50Q7 50 7 50H9Q11 47 12 44Q13 42 14 39Q13 38 12 37Q10 37 10 35Q15 34 20 33Q26 32 32 32Q29 30 27 28Q25 25 25 22Q25 23 25 22Q26 22 26 22Q26 21 26 21Q31 22 34 24Q37 27 38 31Q41 31 44 31Q47 31 49 30Q49 29 47 28Q45 26 44 25Q44 25 44 24Q44 23 44 22Q44 20 44 20Q40 21 37 21Q34 21 32 20Q30 20 29 20Q28 19 26 19Q28 18 32 17Q36 16 39 15Q43 13 47 12Q51 10 56 9Q55 8 55 7Q55 7 54 6Q55 6 55 6Q56 6 57 6Q58 6 58 6Q59 6 59 6Q60 5 61 5Q63 5 65 6Q67 7 68 8Q69 9 69 11Q68 12 66 13Q64 13 62 14Q60 14 59 15Q56 16 53 17Q50 18 47 19Q49 20 51 22Q53 24 53 26Q54 28 52 31Q53 30 54 30Q54 31 55 31Q56 31 56 31Q57 30 58 30Q59 30 60 30Q60 30 61 30Q61 29 61 29Q60 28 60 28Q62 26 63 24Q65 22 66 19Q65 18 64 17Q63 17 62 15Q64 14 67 15Q70 16 72 17Q74 19 75 22Q73 22 72 24Q71 25 70 27Q69 28 68 30Q69 30 70 30Q72 30 73 30Q74 30 74 30Q74 30 75 30Q75 30 75 30Q75 29 75 29Q79 29 82 30Q85 31 88 33Q88 33 88 34Q88 34 88 34Q88 34 88 35Q88 35 87 35Q89 37 91 39Q93 41 93 43ZM88 92Q87 92 86 93Q85 93 84 94Q84 94 83 94Q82 94 81 94Q79 94 79 95Q76 95 73 93Q70 92 68 92Q64 89 62 86Q59 84 56 82Q53 85 50 87Q46 89 43 91Q39 93 36 92Q33 92 30 92Q29 92 27 92Q26 92 25 92Q33 90 40 86Q46 82 50 76Q48 73 46 71Q43 69 42 66Q40 69 38 72Q36 76 34 79Q33 80 33 80Q33 80 33 81Q30 84 28 87Q25 90 22 92Q18 94 14 92Q21 86 26 79Q31 71 35 63Q34 62 33 61Q32 60 31 59Q32 58 33 58Q34 58 34 57Q36 57 38 58Q41 58 42 59Q45 59 48 58Q52 58 55 58Q55 57 55 57Q55 56 56 56Q58 56 61 57Q64 57 67 58Q70 59 72 60Q72 61 72 62Q72 62 71 63Q70 64 68 64Q66 64 65 65Q63 66 63 68Q62 69 62 71Q62 73 61 75Q64 77 67 78Q70 79 74 80Q77 81 80 83Q83 84 85 86Q88 88 88 92ZM72 50Q72 52 71 53Q70 53 69 54Q68 54 67 55Q67 55 66 55Q58 56 51 55Q44 54 40 50Q36 46 36 39Q36 39 36 39Q36 39 36 39Q38 39 39 40Q40 42 41 44Q42 45 43 46Q43 48 44 48Q47 50 51 50Q56 49 59 48Q58 47 56 45Q55 42 55 41Q57 42 59 43Q60 44 63 45Q64 45 65 45Q66 45 67 46Q68 46 69 47Q70 48 71 49Q72 50 72 50ZM33 56Q30 57 29 55Q28 53 28 50Q28 47 28 44Q29 42 30 41Q31 41 32 42Q33 44 34 46Q35 48 36 51Q36 53 35 54Q35 56 33 56ZM72 44Q67 44 63 42Q60 40 58 36Q60 36 63 36Q65 37 67 38Q69 39 71 40Q72 42 72 44ZM56 62Q52 63 49 63Q46 63 43 64Q46 65 48 67Q51 69 53 71Q54 70 54 69Q54 69 54 68Q55 67 56 65Q56 64 56 62ZM53 46Q52 46 52 46Q51 46 51 46Q49 46 48 45Q46 44 45 44Q45 42 44 41Q43 40 43 39Q44 39 44 38Q44 38 44 37Q46 38 48 39Q50 40 52 41Q53 43 53 46Z',
};
function brush(g: CanvasRenderingContext2D, ch: string, x: number, y: number, s: number, fill: string | CanvasGradient, weight = 0.05) {
  const path = new Path2D(GLYPHS[ch]);
  g.save(); g.translate(x, y); g.scale(s / 100, s / 100);
  g.fillStyle = fill; g.strokeStyle = fill; g.lineJoin = 'round'; g.lineWidth = weight * 100;
  g.fill(path); g.stroke(path); g.restore();
}
function drawPlaque(g: CanvasRenderingContext2D, W: number, H: number) {
  g.fillStyle = '#8a2a24'; g.fillRect(0, 0, W, H);
  const m = H * 0.14;
  const bg = g.createLinearGradient(0, m, 0, H - m); bg.addColorStop(0, '#161c48'); bg.addColorStop(1, '#1e2660');
  g.fillStyle = bg; g.fillRect(m, m, W - 2 * m, H - 2 * m);
  // gilt scroll border
  g.strokeStyle = '#a89a78'; g.fillStyle = '#a89a78'; g.lineWidth = H * 0.012;
  g.strokeRect(H * 0.02, H * 0.02, W - H * 0.04, H - H * 0.04); g.strokeRect(m, m, W - 2 * m, H - 2 * m);
  const scroll = (len: number) => {
    const n = Math.round(len / (m * 0.8)), st = len / n; g.lineWidth = H * 0.012;
    g.beginPath(); for (let i = 0; i <= n * 8; i++) { const t = i / 8; g.lineTo(t * st, Math.sin(t * Math.PI) * m * 0.22); } g.stroke();
    for (let i = 0; i < n; i++) {
      const cx = (i + 0.5) * st, sg = i % 2 ? -1 : 1;
      g.beginPath(); for (let a = 0; a < 9; a += 0.4) { const r = m * 0.2 * (1 - a / 11); g.lineTo(cx + Math.cos(a) * r, sg * (Math.sin(a) * r - m * 0.05)); } g.stroke();
      g.beginPath(); g.ellipse(cx + st * 0.38, sg * m * 0.12, m * 0.13, m * 0.05, sg * 0.7, 0, 7); g.fill();
    }
  };
  const c = m * 0.57;
  for (const [x, y, r, len] of [[c, c, 0, W - 2 * c], [c, H - c, 0, W - 2 * c], [c, c, Math.PI / 2, H - 2 * c], [W - c, c, Math.PI / 2, H - 2 * c]]) { g.save(); g.translate(x, y); g.rotate(r); scroll(len); g.restore(); }
  for (const [x, y] of [[c, c], [W - c, c], [c, H - c], [W - c, H - c], [W / 2, c], [W / 2, H - c]]) for (let i = 0; i < 6; i++) { g.beginPath(); g.arc(x + Math.cos(i) * m * 0.16, y + Math.sin(i * 1.047) * m * 0.16, m * 0.1, 0, 7); g.fill(); }
  // 天下為公, read right to left
  const s = (H - 2 * m) * 0.78, x0 = m + s * 0.4, span = W - m - x0 - s * 0.08, y0 = (H - s) / 2;
  [...'公為下天'].forEach((ch, i) => {
    const x = x0 + (span * (i + 0.5)) / 4 - s / 2;
    brush(g, ch, x + s * 0.025, y0 + s * 0.035, s, 'rgba(0,0,0,0.6)', 0.03);
    const gr = g.createLinearGradient(0, y0, 0, y0 + s); gr.addColorStop(0, '#d8bc78'); gr.addColorStop(1, '#a88a48');
    brush(g, ch, x, y0, s, gr, 0.025);
  });
  brush(g, '孫', m + s * 0.1, y0 + s * 0.06, s * 0.28, '#c8a454', 0.06);
  brush(g, '文', m + s * 0.14, y0 + s * 0.35, s * 0.2, '#c8a454', 0.06);
  g.fillStyle = '#c8a454';
  g.fillRect(m + s * 0.16, y0 + s * 0.6, s * 0.16, s * 0.16);
  g.strokeStyle = '#6a4a1a'; g.lineWidth = 1.5; g.strokeRect(m + s * 0.19, y0 + s * 0.63, s * 0.1, s * 0.1);
}

function plaque(b: Builder, hang: number) {
  const w = 2.05, h = 0.72, y = hang - 2.2, d = 0.12;
  paint(b, RED, 0.4); b.box(0, y, 0, w, h, d, { bottom: true });
  b.solid(0, 0, w, 0.3, y, y + h);
  for (const r of [0, Math.PI]) b.at(0, 0, 0, r, () => {
    b.signboard('dg:plaque', 0, y + 0.02, d / 2 + 0.006, w - 0.04, h - 0.04, drawPlaque, 0.4);
    if (b.hi) { paint(b, RED, 0.4, 1.1); b.box(0, y + h - 0.03, d / 2, w, 0.03, 0.03, { bottom: true }); b.box(0, y, d / 2, w, 0.03, 0.03, { bottom: true }); for (const s of [-1, 1]) b.box(s * (w / 2 - 0.015), y, d / 2, 0.03, h, 0.03); }
  });
  paint(b, RED, 0.3);
  for (const s of [-1, 1]) {
    const x = s * 0.8, top = hang, bot = y + h;
    if (!b.hi) { if (b.mid) b.beam([x, bot, 0], [x, top, 0], 0.03); continue; }
    const n = Math.floor((top - bot) / 0.07);
    for (let i = 0; i < n; i++) {
      const yy = bot + 0.05 + i * 0.07, pts: V3[] = [];
      for (let k = 0; k <= 6; k++) { const a = (k / 6) * Math.PI * 2, o = Math.cos(a) * 0.02; pts.push([x + (i % 2 ? o : 0), yy + Math.sin(a) * 0.042, i % 2 ? 0 : o]); }
      sweep(b, pts, 0.008, 3, { caps: false, up: i % 2 ? [0, 0, 1] : [1, 0, 0] });
    }
    b.box(x, bot - 0.01, 0, 0.06, 0.04, 0.13);
  }
}

// ---------- guardian lion ----------
// Sculpted facing +z with the +x forepaw raised. Proportions taken from frontal photographs.
function lionSculpt() {
  const q = new Sculpt();
  // torso: upright, barrel chested
  q.ell([0, 0.3, -0.2], [0.3, 0.3, 0.3], 0.08);
  q.cap([0, 0.4, -0.16], [0, 0.78, 0.02], 0.28, 0.28, 0.1);
  q.ell([0, 0.56, 0.12], [0.29, 0.32, 0.27], 0.1);
  q.ell([0, 0.42, 0.14], [0.26, 0.22, 0.25], 0.08);
  for (const s of [-1, 1]) {
    q.ell([s * 0.25, 0.25, -0.16], [0.13, 0.23, 0.26], 0.06);
    q.cap([s * 0.28, 0.08, -0.2], [s * 0.29, 0.07, 0.06], 0.085, 0.08, 0.04);
    for (let i = -1; i <= 1; i++) q.ell([s * 0.29 + i * 0.05, 0.055, 0.12], [0.033, 0.055, 0.065], 0.015);
    q.ell([s * 0.23, 0.66, 0.12], [0.13, 0.17, 0.16], 0.07);
  }
  // planted foreleg
  q.cap([-0.22, 0.64, 0.15], [-0.235, 0.16, 0.27], 0.13, 0.108, 0.06);
  q.ell([-0.235, 0.085, 0.32], [0.135, 0.09, 0.14], 0.04);
  for (let i = 0; i < 4; i++) q.ell([-0.335 + i * 0.067, 0.065, 0.43 - Math.abs(i - 1.5) * 0.012], [0.039, 0.065, 0.075], 0.012);
  // raised foreleg
  q.cap([0.22, 0.64, 0.15], [0.25, 0.43, 0.25], 0.13, 0.112, 0.06);
  q.ell([0.23, 0.36, 0.33], [0.14, 0.085, 0.14], 0.04, false, 0.45);
  for (let i = 0; i < 4; i++) q.cap([0.13 + i * 0.067, 0.36, 0.39], [0.12 + i * 0.073, 0.27 + Math.abs(i - 1.5) * 0.01, 0.47], 0.037, 0.032, 0.012);
  // mane mass and squared skull
  q.ell([0, 1.02, -0.04], [0.35, 0.35, 0.29], 0.1);
  q.box([0, 1.1, 0.1], [0.32, 0.25, 0.23], 0.17, 0.08);
  q.ell([0, 1.27, 0.12], [0.27, 0.13, 0.23], 0.07);
  for (const s of [-1, 1]) {
    q.ell([s * 0.27, 1.0, 0.12], [0.11, 0.2, 0.17], 0.06);
    q.ell([s * 0.2, 1.04, 0.31], [0.09, 0.08, 0.09], 0.05);
    q.cap([s * 0.05, 1.165, 0.37], [s * 0.25, 1.22, 0.31], 0.045, 0.05, 0.04);
    // ears
    q.cap([s * 0.26, 1.27, 0.16], [s * 0.33, 1.35, 0.13], 0.07, 0.045, 0.04);
  }
  // muzzle and jaw as one mass
  q.ell([0, 0.92, 0.27], [0.27, 0.15, 0.17], 0.06);
  q.box([0, 0.92, 0.31], [0.2, 0.13, 0.14], 0.07, 0.05);
  q.box([0, 1.02, 0.36], [0.2, 0.05, 0.11], 0.045, 0.04);
  q.box([0, 0.81, 0.33], [0.16, 0.042, 0.12], 0.04, 0.04);
  q.cap([0, 1.17, 0.33], [0, 1.08, 0.44], 0.04, 0.055, 0.04);
  q.ell([0, 1.065, 0.47], [0.062, 0.058, 0.058], 0.025);
  for (const s of [-1, 1]) q.ell([s * 0.072, 1.045, 0.46], [0.048, 0.04, 0.045], 0.025);
  // tail
  q.cap([0, 0.15, -0.46], [0, 0.48, -0.47], 0.09, 0.11, 0.05); q.ell([0, 0.56, -0.43], [0.15, 0.14, 0.1], 0.05);
  // mouth, eye sockets, nostrils
  q.box([0, 0.905, 0.44], [0.17, 0.07, 0.15], 0.035, 0.015, true);
  for (const s of [-1, 1]) {
    q.cap([s * 0.13, 0.905, 0.42], [s * 0.195, 0.93, 0.4], 0.062, 0.045, 0.015, true);
    q.ell([s * 0.135, 1.125, 0.385], [0.058, 0.052, 0.06], 0.02, true);
    q.ell([s * 0.068, 1.035, 0.505], [0.02, 0.018, 0.03], 0.01, true);
  }
  return q;
}

/** Half-round carved ridge lying along a surface path. */
function ridgeLine(b: Builder, path: V3[], nrm: (i: number) => V3, r: number | ((t: number) => number), K = 3, lift = 0.8) {
  const R = typeof r === 'number' ? () => r : r;
  const rings = path.map((p, i) => {
    const c = V(p), d = V(path[Math.min(path.length - 1, i + 1)]).sub(V(path[Math.max(0, i - 1)])).normalize(), n = V(nrm(i));
    const s = new THREE.Vector3().crossVectors(d, n).normalize(), u = new THREE.Vector3().crossVectors(s, d).normalize(), rr = Math.max(0.003, R(i / (path.length - 1)));
    return Array.from({ length: K + 1 }, (_, k) => {
      const a = (k / K) * Math.PI, cs = Math.cos(a), sn = Math.sin(a);
      return { p: A3(c.clone().addScaledVector(s, cs * rr).addScaledVector(u, (sn * lift - 0.2) * rr)), n: A3(s.clone().multiplyScalar(cs).addScaledVector(u, sn + 0.15).normalize()) };
    });
  });
  const put = (i: number, k: number) => { const q = rings[i][k]; b.vert(q.p[0], q.p[1], q.p[2], q.n[0], q.n[1], q.n[2], k * 0.02, i * 0.03); };
  for (let i = 0; i < path.length - 1; i++) for (let k = 0; k < K; k++) { put(i, k); put(i + 1, k); put(i + 1, k + 1); put(i, k); put(i + 1, k + 1); put(i, k + 1); }
}

/** Carved spiral curl of the mane. */
function curl(b: Builder, p: V3, n: V3, r: number, dir = 1) {
  const N = V(n).normalize(), t1 = new THREE.Vector3().crossVectors(N, Math.abs(N.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0)).normalize(), t2 = new THREE.Vector3().crossVectors(N, t1);
  b.pushM(new THREE.Matrix4().makeBasis(t1, N, t2.clone().negate()).setPosition(V(p)));
  b.keep(() => { b.shade(0.86); b.lathe(0, -r * 0.35, 0, [[r * 1.02, 0], [r * 0.9, r * 0.45], [0, r * 0.68]], 9); });
  b.pop();
  const pts: V3[] = [], m = 12;
  for (let i = 0; i <= m; i++) {
    const u = i / m, a = u * 12.5 * dir, rr = r * (0.86 - u * 0.78);
    pts.push(A3(V(p).addScaledVector(t1, Math.cos(a) * rr).addScaledVector(t2, Math.sin(a) * rr).addScaledVector(N, r * (0.14 + 0.2 * Math.sqrt(u)))));
  }
  b.keep(() => { b.shade(1.12); ridgeLine(b, pts, () => n, t => r * (0.2 - t * 0.07), 3, 0.9); });
}

function bell(b: Builder, x: number, y: number, z: number, s: number) {
  const prof: V2[] = [[0, 0], [0.045, 0.01], [0.072, 0.035], [0.084, 0.07], [0.09, 0.076], [0.09, 0.09], [0.084, 0.096], [0.084, 0.108], [0.088, 0.112], [0.082, 0.122], [0.066, 0.15], [0.035, 0.168], [0.02, 0.172], [0.02, 0.23]];
  b.lathe(x, y, z, prof.map(([r, h]) => [r * s, h * s] as V2), 12, { sz: 0.8 });
  for (let i = 0; i < 6; i++) { const a = (i / 5 - 0.5) * 2.6; blob(b, [x + Math.sin(a) * 0.078 * s, y + 0.048 * s, z + Math.cos(a) * 0.062 * s], [0.017 * s, 0.017 * s, 0.012 * s], 5, [0, a, 0]); }
}

function lion(b: Builder, mirror: number, cub: boolean) {
  const mat = (f = 1) => b.mat(LION, M.plain, { tex: T.concrete, glow: 0.25 }).shade(f);
  if (b.lod === 2) { mat(); b.frustum(0, 0, -0.05, 0.66, 0.9, 0.56, 0.6, 0.85, { oz: 0.1 }); b.box(0, 0.85, 0.1, 0.7, 0.5, 0.66); return; }
  const { s, m } = sculpted('lion', lionSculpt, [-0.5, -0.06, -0.66], [0.5, 1.5, 0.62], b.hi ? 0.031 : 0.075);
  emit(b, m, () => mat(), mirror, (f, p) => {
    const mouth = Math.abs(p[0]) < 0.25 && p[1] > 0.835 && p[1] < 0.975 && p[2] > 0.28 && p[2] < 0.44 - Math.max(0, Math.abs(p[0]) - 0.14) * 0.8;
    return mouth ? f * 0.22 : f * (0.94 + 0.07 * Math.sin(p[0] * 9 + p[1] * 7 + p[2] * 5));
  });
  const X = (p: V3): V3 => [p[0] * mirror, p[1], p[2]];
  mat(0.95);
  if (cub) {
    blob(b, X([0.22, 0.15, 0.3]), [0.15, 0.16, 0.18], 12); blob(b, X([0.22, 0.15, 0.44]), [0.145, 0.13, 0.1], 12);
    if (b.hi) {
      blob(b, X([0.22, 0.15, 0.53]), [0.08, 0.035, 0.035], 8);
      blob(b, X([0.22, 0.18, 0.55]), [0.03, 0.024, 0.02], 6);
      for (const e of [-1, 1]) { mat(1.1); blob(b, X([0.22 + e * 0.052, 0.205, 0.525]), [0.02, 0.018, 0.014], 6); mat(0.6); blob(b, X([0.22 + e * 0.052, 0.205, 0.538]), [0.007, 0.007, 0.004], 5); }
      mat(0.5); blob(b, X([0.22, 0.105, 0.535]), [0.06, 0.014, 0.02], 8);
      mat(1.1); sweep(b, spline([X([0.14, 0.125, 0.5]), X([0.17, 0.082, 0.545]), X([0.27, 0.082, 0.545]), X([0.3, 0.125, 0.5])], 8), 0.011, 5);
      mat();
      for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2 + 0.3, rr = 0.115 + (i % 2) * 0.012; if (Math.sin(a) > 0.7) continue; curl(b, X([0.22 + Math.cos(a) * rr, 0.15 + Math.sin(a) * rr * 0.9, 0.48 + (i % 2) * 0.01]), X([Math.cos(a) * 0.7, Math.sin(a) * 0.7, 0.7]), 0.04); }
    }
  } else {
    blob(b, X([0.22, 0.16, 0.36]), [0.16, 0.16, 0.16], 16);
    if (b.hi) {
      mat(1.12);
      for (let k = 0; k < 4; k++) {
        const pts: V3[] = [], ns: V3[] = [];
        for (let i = 0; i <= 20; i++) { const a = (i / 20) * Math.PI * 2, v = new THREE.Vector3(Math.cos(a), Math.sin(a), 0).applyEuler(new THREE.Euler(k * 0.8, k * 1.1, 0.5)); ns.push(X(A3(v))); pts.push(X([0.22 + v.x * 0.158, 0.16 + v.y * 0.158, 0.36 + v.z * 0.158])); }
        ridgeLine(b, pts, i => ns[i], 0.02);
      }
    }
  }
  if (!b.hi) return;
  const front = (x: number, y: number) => s.hit([x, y, 0.9], [x, y, -0.2]);
  const side = (e: number, y: number, z: number) => s.hit([e * 0.9, y, z], [0, y, z]);
  /** Carved strand projected onto the body along -from. */
  const strand = (pts: V3[], from: V3, r: number | ((t: number) => number), n = 10) => {
    const hits = spline(pts, n).map(p => s.hit([p[0] + from[0], p[1] + from[1], p[2] + from[2]], p));
    const sm2 = hits.map((h, i) => { if (i === 0 || i === hits.length - 1) return h; const a = hits[i - 1], c = hits[i + 1]; return [0, 1, 2].map(k => (a[k] + 2 * h[k] + c[k]) / 4) as V3; });
    const ns = sm2.map(h => s.nrm(h));
    ridgeLine(b, sm2, i => ns[i], r);
  };
  const F: V3 = [0, 0, 0.8];

  // eyes
  for (const e of [-1, 1]) {
    b.mat(0x80847a, M.plain, { tex: T.concrete, glow: 0.25 }); blob(b, [e * 0.135, 1.125, 0.365], [0.046, 0.045, 0.042], 12);
    mat(0.75); blob(b, [e * 0.14, 1.125, 0.405], [0.012, 0.012, 0.005], 6);
    mat(1.05); const lid: V3[] = [];
    for (let i = 0; i <= 14; i++) { const a = (i / 14) * Math.PI * 2; lid.push([e * 0.135 + Math.cos(a) * 0.052, 1.125 + Math.sin(a) * 0.048, 0.372 - e * Math.cos(a) * 0.012]); }
    sweep(b, lid, 0.011, 4, { caps: false });
    mat(0.3); blob(b, [e * 0.068, 1.035, 0.484], [0.017, 0.015, 0.012], 6);
  }
  // lips
  const lip = spline([[0, 0.982, 0.468], [0.1, 0.98, 0.462], [0.17, 0.982, 0.44], [0.225, 0.975, 0.4], [0.248, 0.935, 0.37], [0.23, 0.89, 0.385], [0.18, 0.845, 0.425], [0.1, 0.828, 0.448], [0, 0.826, 0.452]], 24);
  mat(1.08);
  for (const e of [-1, 1]) sweep(b, lip.map(p => [p[0] * e, p[1], p[2]] as V3), 0.018, 6, { up: [0, 0, 1], caps: false });
  b.mat(0x8c8c7a, M.plain, { tex: T.concrete, glow: 0.25 });
  for (let i = -5; i <= 5; i++) {
    const x = i * 0.027, z = 0.45 - i * i * 0.0016, h = 0.045 + ((i * 7 + 40) % 3) * 0.004;
    b.frustum(x, 0.98 - h, z, 0.023, 0.02, 0.026, 0.025, h, { bottom: true, top: false });
    if (Math.abs(i) < 5) b.box(x, 0.835, z - 0.02, 0.024, 0.024, 0.022);
  }
  for (const e of [-1, 1]) { sweep(b, [[e * 0.155, 0.975, 0.405], [e * 0.155, 0.9, 0.41]], t => 0.022 * (1 - t * 0.8), 6, { caps: false }); sweep(b, [[e * 0.135, 0.84, 0.405], [e * 0.135, 0.895, 0.41]], t => 0.018 * (1 - t * 0.8), 6, { caps: false }); }
  mat(0.6); blob(b, [0, 0.87, 0.37], [0.075, 0.03, 0.06], 10);

  // mane curls
  mat(1.0);
  const C: V3 = [0, 1.05, 0.02];
  const rows: [number, number, number][] = [[0.95, 6, 1.4], [0.6, 10, 1.2], [0.27, 12, 1.25], [-0.06, 12, 1.35], [-0.4, 10, 1.4]];
  rows.forEach(([el, n, a0], r) => {
    for (let i = 0; i < n; i++) {
      const a = a0 + ((Math.PI * 2 - 2 * a0) * (i + 0.25 + (r % 2) * 0.5)) / n;
      const d: V3 = [Math.sin(a) * Math.cos(el), Math.sin(el), Math.cos(a) * Math.cos(el)];
      const p = s.hit([C[0] + d[0] * 0.9, C[1] + d[1] * 0.9, C[2] + d[2] * 0.9], C);
      curl(b, p, s.nrm(p), 0.072, a < Math.PI ? 1 : -1);
    }
  });
  for (const e of [-1, 1]) {
    const S: V3 = [e * 0.6, 0, 0.1];
    for (let i = 0; i < 5; i++) { const p = front(e * (0.09 + i * 0.042), 1.19 + i * 0.014 + (i % 2) * 0.012); curl(b, p, s.nrm(p), 0.03, e); }
    for (const [x, y, r] of [[0.29, 1.17, 0.05], [0.31, 1.08, 0.048], [0.29, 0.85, 0.048]]) { const p = front(e * x, y); curl(b, p, s.nrm(p), r, e); }
    mat(1.08);
    // brow and ear tufts
    for (let i = 0; i < 3; i++) strand([[e * 0.2, 1.24 + i * 0.025, 0.1], [e * 0.26, 1.27 + i * 0.025, 0.1], [e * (0.31 - i * 0.01), 1.3 + i * 0.02, 0.05]], [e * 0.3, 0.1, 0.6], t => 0.016 * (1 - t * 0.5), 6);
    // whisker folds
    for (let i = 0; i < 2; i++) strand([[e * (0.12 + i * 0.035), 1.0, 0.1], [e * (0.14 + i * 0.035), 1.03, 0.1], [e * (0.135 + i * 0.04), 1.065, 0.1]], F, 0.01, 5);
    // cheek strands sweeping back
    for (let i = 0; i < 6; i++) strand([[e * 0.1, 1.03 - i * 0.035, 0.3], [e * 0.1, 1.0 - i * 0.037, 0.22], [e * 0.1, 1.02 - i * 0.04, 0.1]], [e * 0.7, 0, 0.05], t => 0.022 * (1 - t * 0.5), 6);
    // beard strands falling onto the chest
    for (let i = 0; i < 4; i++) strand([[e * (0.12 + i * 0.028), 0.8, 0], [e * (0.14 + i * 0.03), 0.72, 0], [e * (0.2 + i * 0.022), 0.66 - (3 - i) * 0.012, 0]], [e * 0.15, 0, 0.8], t => 0.02 * (1 - t * 0.3), 7);
    strand([[e * 0.15, 0.76, 0], [e * 0.2, 0.64, 0], [e * 0.27, 0.55, 0], [e * 0.27, 0.47, 0]], [e * 0.2, 0, 0.8], 0.018, 12);
    const bp = front(e * 0.25, 0.67); curl(b, bp, s.nrm(bp), 0.04, e);
    const bp2 = s.hit([e * 0.45, 0.46, 1], [e * 0.25, 0.46, 0.1]); curl(b, bp2, s.nrm(bp2), 0.036, e);
    // flame tufts on the elbow
    for (let i = 0; i < 3; i++) { const p = side(e, 0.4 + i * 0.075, 0.06 - i * 0.03); curl(b, p, s.nrm(p), 0.04, e); strand([[0, 0.4 + i * 0.075, 0.08 - i * 0.03], [0, 0.36 + i * 0.07, 0.14 - i * 0.02], [0, 0.3 + i * 0.06, 0.18]], S, t => 0.02 * (1 - t * 0.7), 5); }
    const sp = s.hit([e * 0.9, 0.6, 0.3], [0, 0.6, 0.1]);
    mat(1.05); bell(b, sp[0] - e * 0.005, sp[1] - 0.16, sp[2], 0.8);
    mat(1.0);
  }
  // collar band
  mat(1.08);
  const col: V3[] = [], cn: V3[] = [];
  for (let i = 0; i <= 32; i++) {
    const a = (i / 32) * Math.PI * 2, yy = 0.68 - Math.cos(a) * 0.1, dx = Math.sin(a), dz = Math.cos(a), h = s.hit([dx * 0.9, yy, 0.05 + dz * 0.9], [0, yy, 0.05]);
    col.push(h); cn.push([dx, 0, dz]);
  }
  for (const o of [-0.035, 0, 0.035]) ridgeLine(b, col.map((p, i) => { const h = s.hit([cn[i][0] * 0.9, p[1] + o, 0.05 + cn[i][2] * 0.9], [0, p[1] + o, 0.05]); return h; }), i => cn[i], o ? 0.012 : 0.03, o ? 2 : 3, o ? 1 : 0.3);
  const fp = front(0, 0.585), bp = front(0, 0.42);
  blob(b, [0, 0.585, fp[2] + 0.015], [0.08, 0.068, 0.04], 12);
  blob(b, [0, 0.565, fp[2] + 0.05], [0.04, 0.025, 0.02], 8);
  for (const e of [-1, 1]) blob(b, [e * 0.03, 0.605, fp[2] + 0.05], [0.015, 0.014, 0.012], 6);
  mat(0.4); blob(b, [0, 0.545, fp[2] + 0.05], [0.03, 0.008, 0.01], 6); mat(1.08);
  bell(b, 0, 0.32, bp[2] - 0.005, 1.05);
  for (let i = 0; i < 5; i++) { const a = (i / 5) * 6.28, p = s.hit([Math.cos(a) * 0.09, 0.57 + Math.sin(a) * 0.08, -1], [Math.cos(a) * 0.09, 0.57 + Math.sin(a) * 0.08, -0.3]); curl(b, p, s.nrm(p), 0.055); }
}

/** Height map of the cloud scrolls carved into the lion plinths. */
function drawPlinth(g: CanvasRenderingContext2D, W: number, H: number) {
  g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, W, H);
  g.filter = 'blur(4px)'; g.strokeStyle = '#f0f0f0'; g.lineCap = 'round'; g.lineWidth = H * 0.05;
  g.strokeRect(H * 0.08, H * 0.08, W - H * 0.16, H * 0.84);
  const n = Math.round(W / (H * 0.65)), st = (W - H * 0.3) / n;
  for (let i = 0; i < n; i++) {
    const cx = H * 0.15 + st * (i + 0.5), cy = H * (i % 2 ? 0.45 : 0.55), sg = i % 2 ? -1 : 1;
    g.beginPath();
    for (let a = 0; a < 10; a += 0.3) { const r = H * 0.22 * (1 - a / 12); g.lineTo(cx + Math.cos(a) * r * sg, cy + Math.sin(a) * r); }
    g.stroke();
    g.beginPath(); g.moveTo(cx + sg * H * 0.22, cy); g.quadraticCurveTo(cx + sg * st * 0.6, cy + sg * H * 0.3, cx + sg * st * 0.9, cy + sg * H * 0.1); g.stroke();
  }
  g.filter = 'none';
}

// ---------- ground works ----------
function platform(b: Builder, sd: number) {
  const x0 = INNER - 0.5, x1 = OUTER + 1.6, cx = sd * (x0 + x1) / 2, w = x1 - x0, zf = 1.25, zb = -2.4;
  const f = b.footing(cx, 0, w, 5);
  b.mat(0x8e8c88, M.plain, { tex: T.concrete });
  b.box(cx, f, (zf + zb) / 2, w, PLAT - f, zf - zb);
  b.solid(cx, (zf + zb) / 2, w, zf - zb, f, PLAT);
  // front steps
  const g = Math.min(b.ground(cx, zf + 1), PLAT - 0.2), n = 3, run = 0.38;
  for (let i = 0; i < n; i++) { const top = PLAT - ((PLAT - g) * (i + 1)) / (n + 1); b.box(cx, f, zf + run * (i + 0.5), w, top - f, run); }
  b.deck([cx, g, zf + run * n], [cx, PLAT, zf], w, { solid: false, surface: 'concrete' });
  // rear ramp back to grade
  const gr = b.ground(cx, zb - 4), xa = cx - w / 2, xb = cx + w / 2, zr = zb - 4;
  b.quad([xb, gr, zr], [xa, gr, zr], [xa, PLAT, zb], [xb, PLAT, zb]);
  b.quad([xa, f, zr], [xa, f, zb], [xa, PLAT, zb], [xa, gr, zr]); b.quad([xb, f, zb], [xb, f, zr], [xb, gr, zr], [xb, PLAT, zb]);
  b.deck([cx, gr, zr], [cx, PLAT, zb], w, { solid: false, surface: 'concrete' });
  if (b.hi) { b.mat(0x6e6b66, M.plain); for (let z = zb + 0.5; z < zf; z += 1.2) b.box(cx, PLAT, z, w, 0.004, 0.015); }
  // cheek wall on the outer side of the steps
  b.mat(0x9a968e, M.plain, { tex: T.concrete });
  const cw = sd * (x1 - 0.5);
  b.at(cw, 0, 0, -Math.PI / 2, () => b.extrude([[zf - 0.1, f], [zf + run * n, f], [zf + run * n, g + 0.15], [zf + 0.6, PLAT + 0.1], [zf - 0.1, PLAT + 0.1]], -0.5, 0.5));
  b.solid(cw, zf + 0.25, 1.0, 0.7, f, PLAT + 0.1);;
  // red pipe railing along the curb and a yellow bollard
  if (b.mid) {
    const rx = sd * (x0 + 0.12);
    paint(b, 0x9a2e26, 0.2);
    const top: V3[] = [[rx, g + 0.85, zf + run * n - 0.1], [rx, PLAT + 0.9, zf], [rx, PLAT + 0.9, zb + 0.4]];
    sweep(b, top, 0.03, 8); sweep(b, top.map(p => [p[0], p[1] - 0.45, p[2]] as V3), 0.022, 6);
    for (const [z, y0, y1] of [[zf + run * n - 0.1, g, g + 0.85], [zf, PLAT, PLAT + 0.9], [-0.4, PLAT, PLAT + 0.9], [zb + 0.4, PLAT, PLAT + 0.9]]) sweep(b, [[rx, y0 - 0.1, z], [rx, y1, z]], 0.03, 8);
    b.solid(rx, (zf + zb) / 2 + 0.6, 0.1, zf - zb + 0.8, g, PLAT + 0.9, { walk: false });
    paint(b, 0xb89a48, 0.2);
    const bz = zf + run * n + 0.25, gb = b.ground(rx, bz);
    b.lathe(rx, gb - 0.3, bz, [[0.08, 0], [0.08, 1.25], [0.06, 1.3], [0, 1.31]], 12);
    b.solidCyl(rx, bz, 0.1, gb - 0.3, gb + 1);
  }
}

/** Chinatown lantern post behind the inner pillar. */
function lantern(b: Builder, x: number, z: number) {
  const y = PLAT, H = 4.6;
  b.light(x, y + H + 0.5, z, 0xffa850, 1.8);
  b.solidCyl(x, z, 0.25, y, y + H);
  if (!b.mid) return;
  paint(b, 0x7a2a22, 0.2); b.lathe(x, y, z, [[0.3, 0], [0.3, 0.3], [0.24, 0.36], [0.22, 0.7], [0.16, 0.78], [0.16, 1.0], [0.1, 1.05]], 8, { flat: true });
  if (b.hi) { paint(b, 0xcfc4a8, 0.2); b.cyl(x, y + 0.42, z, 0.245, 0.2, 8, 0.235, { flat: true, cap: false }); b.cyl(x, y + 0.82, z, 0.17, 0.1, 8, 0.17, { flat: true, cap: false }); }
  paint(b, 0x3f8a78, 0.25); b.cyl(x, y + 1, z, 0.075, H - 1, 10, 0.06);
  if (b.hi) for (let i = 1; i < 6; i++) b.cyl(x, y + 1 + i * 0.55, z, 0.09, 0.05, 10);
  const ly = y + H;
  b.mat(0xffb060, M.lamp, { glow: 0.45 }); b.cyl(x, ly + 0.1, z, 0.17, 0.75, 6, 0.2, { flat: true });
  paint(b, 0x7a2a22, 0.3);
  b.cyl(x, ly, z, 0.12, 0.12, 6, 0.22, { flat: true });
  b.lathe(x, ly + 0.85, z, [[0.2, 0], [0.36, 0.02], [0.2, 0.12], [0.06, 0.3], [0.03, 0.5], [0, 0.6]], 6, { flat: true });
  if (b.hi) for (let i = 0; i < 6; i++) { const a = (i / 6) * Math.PI * 2; b.beam([x + Math.cos(a) * 0.18, ly + 0.1, z - Math.sin(a) * 0.18], [x + Math.cos(a) * 0.21, ly + 0.86, z - Math.sin(a) * 0.21], 0.035); }
}

function underglow(b: Builder, R: Roof, cx: number) {
  const red = R.wash === 'red', py = R.y + R.h * roofProf(0.42 / R.hz) - 0.25, n = Math.round(R.hx * 3);
  for (let i = 0; i < n; i++) {
    const x = cx + lerp(-R.hx * 0.8, R.hx * 0.8, i / (n - 1));
    for (const s of [-1, 1]) {
      b.light(x, py - 0.18, s * (R.hz - 0.55), red ? 0x802018 : 0x2840e0, red ? 0.7 : 0.75);
    }
  }
  if (!b.mid) return;
  // LED strip tucked behind the outer purlin
  b.mat(red ? 0x501810 : 0x1c2858, M.lamp, { glow: 7 });
  for (const s of [-1, 1]) b.box(cx, py - 0.13, s * (R.hz - 0.5), (R.hx - 0.6) * 2, 0.02, 0.05, { bottom: true, top: false });
}

export const dragonGate: LandmarkDef = {
  id: 'dragonGate', lat: 37.790688, lon: -122.405594, face: 171,
  extent: [7, 2], seat: 0.5, lod: [120, 450, 3000], flood: 0xffe0c0, wear: 0.3, ao: 1.6, hitScale: 0.25, fitGap: 6.9,
  clear: [[0, 0, 9]],
  view: [-7.5, 2.6, 15.5, 0, 4.6, 0],
  build(b) {
    b.aoHeight = 2.5;
    b.section('root');
    for (const sd of [-1, 1]) platform(b, sd);

    for (const sd of [-1, 1]) {
      const nm = sd < 0 ? 'west' : 'east', cx = sd * SIDE_C;
      b.section(`${nm}.pillars`, { hp: 70, mode: 'crumble', surface: 'concrete' });
      pillar(b, sd * INNER); pillar(b, sd * OUTER);
      lintel(b, cx, sd < 0 ? '信義和平' : '忠孝仁愛', sd * OUTER);

      b.section(`${nm}.roof`, { hp: 40, mode: 'drop', parent: `${nm}.pillars`, surface: 'wood' });
      dougong(b, sd * INNER, PTOP, 0.95); dougong(b, sd * OUTER, PTOP, 0.95);
      wood(b, 0.95);
      for (const z of [-0.42, 0.42]) b.box(cx, PTOP + 0.82, z, OUTER - INNER + 1.3, 0.2, 0.22, { bottom: true });
      b.at(cx, 0, 0, 0, () => {
        const ry = roof(b, SIDE, sd < 0 ? 11 : 23, 0.1);
        b.at(sd * (SIDE.hx - SIDE.hz - 0.15), ry + 0.02, 0, sd < 0 ? Math.PI : 0, () => chiwen(b, 0.8, false));
      });
      b.solid(cx, 0, SIDE.hx * 2 - 0.4, SIDE.hz * 2 - 0.3, PTOP + 0.6, SIDE.y + 0.5);
      b.solid(cx, 0, SIDE.hx * 2 - 1.8, 1.0, SIDE.y + 0.5, SIDE.y + SIDE.h + 0.2);
      underglow(b, SIDE, cx);

      b.section(`${nm}.lion`, { hp: 35, mode: 'topple', surface: 'concrete' });
      const lx = sd * (OUTER + 1.1), lz = 1.2;
      b.at(lx, PLAT, lz, -sd * 0.08, () => {
        b.mat(LION, M.plain, { tex: T.concrete, glow: 0.2 });
        b.bbox(0, 0, 0, 0.98, 0.2, 1.3, 0.02); b.bbox(0, 0.2, 0, 0.86, 0.36, 1.18, 0.015);
        if (b.hi) b.faces(0, 0, 0.86, 1.18, len => { b.signboard('dg:plinth' + (len > 1 ? 'L' : 'S'), 0, 0.23, 0.004, len - 0.08, 0.3, drawPlinth, 0.2, 0x88898e); b.signMode(0); });
        b.at(0, 0.56, 0, 0, () => lion(b, sd, sd > 0));
      });
      b.solid(lx, lz, 0.98, 1.3, PLAT, PLAT + 0.56); b.solid(lx, lz, 0.72, 1.05, PLAT + 0.56, PLAT + 1.95);

      b.section(`${nm}.lantern`, { hp: 15, mode: 'topple', surface: 'metal' });
      lantern(b, sd * (INNER - 0.05), -2.05);
    }

    b.section('crown', { hp: 60, mode: 'drop', parent: 'west.roof', surface: 'wood' });
    const base = SIDE.y + SIDE.h + 0.2;
    for (const sd of [-1, 1]) {
      const x = sd * (INNER + 0.15);
      wood(b, 0.9); b.box(x, base - 0.4, 0, 0.56, 0.45, 0.5);
      dougong(b, x, base, MAIN.y - base + 0.12, 1.15);
    }
    if (b.mid) {
      wood(b, 1);
      const y1 = MAIN.y + MAIN.h * roofProf(0.42 / MAIN.hz) - 0.3, y2 = MAIN.y + MAIN.h * roofProf(0.62) - 0.3;
      for (const x of [-1.5, 1.5]) {
        b.beam([x, y1, -MAIN.hz + 0.42], [x, y1, MAIN.hz - 0.42], 0.14, 0.16, true);
        for (const s of [-1, 1]) b.beam([x, y1, s * (MAIN.hz - 0.5)], [x, y2, s * MAIN.hz * 0.38], 0.12, 0.12, true);
      }
    }
    const ry = roof(b, MAIN, 5, 0.12);
    b.solid(0, 0, MAIN.hx * 2 - 0.4, MAIN.hz * 2 - 0.3, MAIN.y - 0.3, MAIN.y + 0.6);
    b.solid(0, 0, MAIN.hx * 2 - 2.6, 1.3, MAIN.y + 0.6, ry);
    underglow(b, MAIN, 0);

    b.section('ridge', { hp: 20, mode: 'drop', parent: 'crown', surface: 'concrete' });
    const rl = MAIN.hx - MAIN.hz;
    for (const sd of [-1, 1]) {
      b.at(sd * (rl - 0.05), ry + 0.05, 0, sd < 0 ? Math.PI : 0, () => chiwen(b, 1.0, true));
      b.at(sd * 1.62, ry - 0.03, 0, sd < 0 ? 0 : Math.PI, () => dragon(b));
    }
    b.at(0, ry - 0.03, 0, 0, () => pearl(b));
    b.solid(0, 0, rl * 2 + 0.6, 0.5, ry, ry + 0.9);

    b.section('plaque', { hp: 15, mode: 'drop', parent: 'crown', surface: 'wood' });
    const d = MAIN.hz * 0.62, t = d / MAIN.hz;
    b.at(0, 0, MAIN.hz - d, 0, () => plaque(b, MAIN.y + MAIN.h * roofProf(t) - 0.3));
    sanitize(b);
  },
};
