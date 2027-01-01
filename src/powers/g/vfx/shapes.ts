import * as THREE from 'three';

/**
 * Procedural fractured-ice geometry. Each piece is the intersection of many half-spaces
 * (a broken polytope), sampled on a dense sphere, then chipped, grooved and fused with
 * sibling pieces into one irregular mass. `aIce` stores (edge, thickness, ao).
 */
export type ShapeKind = 'spire' | 'blade' | 'block' | 'chunk' | 'shard' | 'floe' | 'icicle' | 'shell' | 'lance' | 'crag' | 'slab' | 'splinter' | 'plank';

function rng(seed: number) { let s = (seed * 2654435761) >>> 0 || 1; return (a = 0, b = 1) => { s ^= s << 13; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return a + (s / 4294967296) * (b - a); }; }

const PERM = new Uint8Array(512), VAL = new Float32Array(512);
{ const r = rng(77); for (let i = 0; i < 256; i++) { PERM[i] = i; VAL[i] = r(-1, 1); } for (let i = 255; i > 0; i--) { const j = Math.floor(r(0, i + 1)); [PERM[i], PERM[j]] = [PERM[j], PERM[i]]; } for (let i = 0; i < 256; i++) { PERM[i + 256] = PERM[i]; VAL[i + 256] = VAL[i]; } }
export function noise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let fx = x - xi, fy = y - yi, fz = z - zi; fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const X = xi & 255, Y = yi & 255, Z = zi & 255;
  const a = PERM[X] + Y, b = PERM[X + 1] + Y;
  const aa = PERM[a] + Z, ab = PERM[a + 1] + Z, ba = PERM[b] + Z, bb = PERM[b + 1] + Z;
  const l = (p: number, q: number, t: number) => p + (q - p) * t;
  return l(l(l(VAL[aa], VAL[ba], fx), l(VAL[ab], VAL[bb], fx), fy), l(l(VAL[aa + 1], VAL[ba + 1], fx), l(VAL[ab + 1], VAL[bb + 1], fx), fy), fz);
}
const fbm3 = (x: number, y: number, z: number, o = 3) => { let t = 0, a = 0.5; for (let i = 0; i < o; i++) { t += noise3(x, y, z) * a; x = x * 2.03 + 7.1; y = y * 2.03 + 3.3; z = z * 2.03 + 1.7; a *= 0.5; } return t; };

type P3 = [number, number, number];
const sub = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const cross = (a: P3, b: P3): P3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const nrm = (a: P3): P3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const lerp3 = (a: P3, b: P3, t: number): P3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

/** Clip a convex polyhedron (list of faces) by a half-space, keeping dot(n,p) <= d. */
function clip(faces: P3[][], n: P3, d: number): P3[][] {
  const out: P3[][] = []; const cap: P3[] = [];
  for (const f of faces) {
    const r: P3[] = [];
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length], da = dot(n, a) - d, db = dot(n, b) - d;
      if (da <= 0) r.push(a);
      if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const p = lerp3(a, b, da / (da - db)); r.push(p); cap.push(p); }
      else if (da === 0) cap.push(a);
    }
    if (r.length >= 3) out.push(r);
  }
  if (cap.length >= 3) {
    const c: P3 = [0, 0, 0]; for (const p of cap) { c[0] += p[0] / cap.length; c[1] += p[1] / cap.length; c[2] += p[2] / cap.length; }
    const u = nrm(sub(cap[0], c)), v = cross(n, u);
    const ang = (p: P3) => { const q = sub(p, c); return Math.atan2(dot(q, v), dot(q, u)); };
    const s = cap.map((p) => [ang(p), p] as const).sort((x, y) => x[0] - y[0]).map((x) => x[1]);
    const f: P3[] = []; for (const p of s) { const l = f[f.length - 1]; if (!l || Math.hypot(p[0] - l[0], p[1] - l[1], p[2] - l[2]) > 1e-4) f.push(p); }
    if (f.length > 2 && Math.hypot(...sub(f[0], f[f.length - 1])) < 1e-4) f.pop();
    if (f.length >= 3) out.push(f);
  }
  return out;
}
function cube(x: number, y: number, z: number): P3[][] {
  const c = (i: number, j: number, k: number): P3 => [i * x, j * y, k * z];
  return [[c(1, -1, -1), c(1, 1, -1), c(1, 1, 1), c(1, -1, 1)], [c(-1, -1, -1), c(-1, -1, 1), c(-1, 1, 1), c(-1, 1, -1)],
    [c(-1, 1, -1), c(-1, 1, 1), c(1, 1, 1), c(1, 1, -1)], [c(-1, -1, -1), c(1, -1, -1), c(1, -1, 1), c(-1, -1, 1)],
    [c(-1, -1, 1), c(1, -1, 1), c(1, 1, 1), c(-1, 1, 1)], [c(-1, -1, -1), c(-1, 1, -1), c(1, 1, -1), c(1, -1, -1)]];
}

interface Piece {
  /** half extents */ ext: [number, number, number];
  sides: number; taper: number; chips: number;
  /** 0 blunt .. 1 pointed */ point?: number;
  rough?: number; groove?: number; bend?: number;
  level: number; at?: THREE.Matrix4; bevel?: number; topCut?: number;
}

class Builder {
  pos: number[] = []; nor: number[] = []; ice: number[] = []; idx: number[] = [];
  constructor(public r: (a?: number, b?: number) => number, public grounded: boolean) {}

  add(p: Piece) {
    const r = this.r, [ex, ey, ez] = p.ext;
    let F = cube(ex * 1.3, ey, ez * 1.3);
    // cut in a space where the piece is roughly isotropic in xz
    const cut = (nx: number, ny: number, nz: number, d: number) => {
      // plane in normalized coordinates, mapped to real space
      const n = nrm([nx, ny, nz]); const m: P3 = [n[0] / ex, n[1] / ey, n[2] / ez]; const l = Math.hypot(...m);
      F = clip(F, [m[0] / l, m[1] / l, m[2] / l], d / l);
    };
    const a0 = r(0, 6.28), pt = p.point ?? 0.5;
    for (let i = 0; i < p.sides; i++) {
      const a = a0 + ((i + r(-0.3, 0.3)) / p.sides) * 6.2832;
      const lean = p.taper * r(0.5, 1.5);
      cut(Math.cos(a), lean, Math.sin(a), r(0.8, 1.05) / Math.hypot(1, lean) * (1 - lean * 0.35));
    }
    // apex: a few steep oblique cuts meeting off-centre
    const apex = pt > 0.2 ? 2 + Math.floor(r(0, 2.5)) : 1;
    for (let i = 0; i < apex; i++) {
      const a = a0 + (i / apex) * 6.28 + r(-0.6, 0.6), k = 0.4 + pt * r(1.0, 2.2);
      cut(Math.cos(a) * k, 1, Math.sin(a) * k, (p.topCut ?? 1) * r(0.75, 1.0) / Math.hypot(1, k) * (1 + k * 0.25 * (1 - pt * 0.6)));
    }
    for (let i = 0; i < p.chips; i++) {
      const a = r(0, 6.28), y = r(-0.6, 1.2); const n = nrm([Math.cos(a), y, Math.sin(a)]);
      // shave a corner: find the extreme vertex in that direction
      const m: P3 = [n[0] / ex, n[1] / ey, n[2] / ez]; let mx = -9;
      for (const f of F) for (const q of f) mx = Math.max(mx, dot(m, q));
      cut(n[0], n[1], n[2], mx - r(0.06, p.point !== undefined && p.point < 0.3 ? 0.2 : 0.3));
    }
    const off = r(0, 100), rough = p.rough ?? 0.1, groove = p.groove ?? 0.03, bend = p.bend ?? 0, ba = r(0, 6.28);
    const sc = Math.min(ex, ez, ey * 1.5), seg = [0, 1, 2, 3, 5][Math.min(4, p.level)];
    const M = p.at ?? new THREE.Matrix4(), NM = new THREE.Matrix3().getNormalMatrix(M);
    const v = new THREE.Vector3(), w = new THREE.Vector3();
    const warp = (q: P3): P3 => {
      let [x, y, z] = q;
      const k = 1.4 / sc;
      const dx = fbm3(x * k + off, y * k * 0.8, z * k, 2), dy = fbm3(x * k, y * k + off, z * k, 2), dz = fbm3(x * k, y * k, z * k + off, 2);
      const g = noise3(x * 6 / sc + off, y * 0.8 / sc, z * 6 / sc) + (Math.abs(noise3(x * 3 / sc, y * 3 / sc + off, z * 3 / sc)) - 0.3) * 1.5;
      const A = rough * sc * 2.2;
      x += dx * A + g * groove * sc * (x / sc); y += dy * A * 0.6; z += dz * A + g * groove * sc * (z / sc);
      if (bend) { const h = Math.max(0, y / ey + 0.7); x += Math.cos(ba) * bend * h * h * ey * 0.25; z += Math.sin(ba) * bend * h * h * ey * 0.25; }
      return [x, y, z];
    };
    for (const f of F) {
      const c: P3 = [0, 0, 0]; for (const q of f) { c[0] += q[0] / f.length; c[1] += q[1] / f.length; c[2] += q[2] / f.length; }
      let fn: P3 = [0, 0, 0];
      for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length]; fn[0] += (a[1] - b[1]) * (a[2] + b[2]); fn[1] += (a[2] - b[2]) * (a[0] + b[0]); fn[2] += (a[0] - b[0]) * (a[1] + b[1]); }
      const area = Math.hypot(...fn) / 2; fn = nrm(fn);
      if (this.grounded && fn[1] < -0.9 && !p.bend && area > 0 && c[1] < -ey * 0.9) continue;
      const n = Math.max(1, Math.min(seg, Math.round(Math.sqrt(area) / sc * seg * 0.8)));
      const base = this.pos.length / 3; const loc: P3[] = []; const tri: number[] = [];
      const vert = (q: P3, e: number) => {
        const wq = warp(q); loc.push(wq);
        v.set(...wq).applyMatrix4(M); this.pos.push(v.x, v.y, v.z);
        const th = Math.min(1, Math.hypot(q[0] / ex, q[2] / ez) * 0.4 + (1 - e) * 0.6) * Math.min(1, 0.4 + (1 - Math.max(0, q[1] / ey)) * 0.9 + (1 - pt));
        this.ice.push(e, th, this.grounded ? 0.45 + 0.55 * THREE.MathUtils.smoothstep(v.y, -0.1, 0.7) : 1);
        return loc.length - 1;
      };
      // concentric rings from the rim to the centre
      const rim: P3[] = [];
      for (let i = 0; i < f.length; i++) { const a = f[i], b = f[(i + 1) % f.length]; const k = Math.max(1, Math.min(seg * 2, Math.round(Math.hypot(...sub(a, b)) / sc * seg * 0.7))); for (let j = 0; j < k; j++) rim.push(lerp3(a, b, j / k)); }
      const R = rim.length; const rings = n <= 1 ? [0] : n === 2 ? [0, 0.5] : [0, 0.12, ...Array.from({ length: n - 2 }, (_, i) => 0.12 + ((i + 1) / (n - 1)) * 0.88)];
      for (const t of rings) for (const q of rim) vert(lerp3(q, c, t), Math.max(0, 1 - t * 5));
      const ci = vert(c, 0);
      for (let k = 0; k < rings.length; k++) for (let i = 0; i < R; i++) {
        const a = k * R + i, b = k * R + ((i + 1) % R);
        if (k < rings.length - 1) tri.push(a, b, b + R, a, b + R, a + R); else tri.push(a, b, ci);
      }
      const acc: P3[] = loc.map(() => [0, 0, 0]);
      for (let i = 0; i < tri.length; i += 3) {
        const A = loc[tri[i]], nn = cross(sub(loc[tri[i + 1]], A), sub(loc[tri[i + 2]], A));
        for (let j = 0; j < 3; j++) { const o = acc[tri[i + j]]; o[0] += nn[0]; o[1] += nn[1]; o[2] += nn[2]; }
        this.idx.push(base + tri[i], base + tri[i + 1], base + tri[i + 2]);
      }
      for (let i = 0; i < loc.length; i++) {
        let nn = nrm(acc[i]); if (dot(nn, fn) < 0.5) nn = fn;
        // slight rounding at the rim catches highlights
        if (i < R && (p.bevel ?? 1) > 0) { const o = nrm(sub(loc[i], c)); nn = nrm([nn[0] + o[0] * 0.35, nn[1] + o[1] * 0.35, nn[2] + o[2] * 0.35]); }
        w.set(...nn).applyMatrix3(NM).normalize(); this.nor.push(w.x, w.y, w.z);
      }
    }
  }
  build(norm: 'ground' | 'center') {
    const g = new THREE.BufferGeometry();
    const pos = new Float32Array(this.pos);
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.computeBoundingBox();
    const b = g.boundingBox!;
    if (norm === 'ground') {
      const s = 1 / b.max.y;
      for (let i = 0; i < pos.length; i += 3) { pos[i] *= s; pos[i + 1] = pos[i + 1] * s - 0.04; pos[i + 2] *= s; }
    } else {
      const c = b.getCenter(new THREE.Vector3()); let m = 0;
      for (let i = 0; i < pos.length; i += 3) m = Math.max(m, Math.hypot(pos[i] - c.x, pos[i + 1] - c.y, pos[i + 2] - c.z));
      for (let i = 0; i < pos.length; i += 3) { pos[i] = (pos[i] - c.x) / m; pos[i + 1] = (pos[i + 1] - c.y) / m; pos[i + 2] = (pos[i + 2] - c.z) / m; }
    }
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aIce', new THREE.Float32BufferAttribute(this.ice, 3));
    g.setIndex(this.idx);
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}

const place = (x: number, y: number, z: number, tiltX: number, tiltZ: number, spin: number) =>
  new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(tiltX, spin, tiltZ, 'XZY')), new THREE.Vector3(1, 1, 1));

/** Grounded kinds (spire, blade, block, shell, crag) are 1 unit tall; the rest fit a unit sphere. lance and icicle point along +Y. */
export function makeShape(kind: ShapeKind, seed: number, lod = 0): THREE.BufferGeometry {
  const r = rng(seed * 31 + kind.length * 977 + kind.charCodeAt(1));
  const L = (n: number) => Math.max(1, n - lod);
  const grounded = kind === 'spire' || kind === 'blade' || kind === 'block' || kind === 'shell' || kind === 'crag' || kind === 'slab' || kind === 'splinter';
  const B = new Builder(r, grounded);
  const around = (n: number, rad: number, h: [number, number], w: [number, number], tilt: number, lvl: number, flat = 1, point = 0.6) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * 6.28 + r(-0.5, 0.5), d = rad * r(0.7, 1.2), hh = r(...h), ww = r(...w), t = tilt * r(0.6, 1.4);
      B.add({ ext: [ww, hh, ww * flat * r(0.6, 1)], sides: 5 + Math.floor(r(0, 3)), taper: r(0.15, 0.5), point: point * r(0.6, 1.3), chips: 5, level: L(lvl), at: place(Math.cos(a) * d, hh * 0.6, Math.sin(a) * d, Math.sin(a) * t, -Math.cos(a) * t, r(0, 6.28)), bend: 0.12 });
    }
  };
  const slivers = (n: number, rad: number, y0: number, y1: number, w: number) => {
    for (let i = 0; i < n; i++) { const a = r(0, 6.28), t = r(0.1, 0.45);
      B.add({ ext: [w * r(0.7, 1.4), r(0.4, 0.8) * (w / 0.25), w * 0.4], sides: 4, taper: 0.35, point: 1, chips: 4, level: L(2), at: place(Math.cos(a) * rad, r(y0, y1) * 0.8, Math.sin(a) * rad * 0.7, Math.sin(a) * t, -Math.cos(a) * t, r(0, 6)) }); }
  };
  switch (kind) {
    case 'spire':
      B.add({ ext: [0.6, 1.7, 0.32], sides: 5, taper: 0.3, point: 1, chips: 9, level: L(4), at: place(0, 1.3, 0, r(-0.12, 0.12), r(-0.12, 0.12), r(0, 6)), bend: 0.15, rough: 0.08 });
      slivers(4, 0.3, 0.6, 2.6, 0.22);
      around(4, 0.45, [0.5, 1.15], [0.3, 0.45], 0.4, 3, 0.45, 0.9);
      around(5, 0.8, [0.18, 0.38], [0.25, 0.4], 0.8, 2, 0.35, 0.4);
      break;
    case 'blade':
      B.add({ ext: [1.0, 1.5, 0.16], sides: 5, taper: 0.2, point: 0.8, chips: 10, level: L(4), at: place(0, 1.1, 0, r(-0.15, 0.15), r(-0.2, 0.2), 0), bend: 0.1, groove: 0.02, rough: 0.07 });
      for (let i = 0; i < 4; i++) B.add({ ext: [r(0.2, 0.4), r(0.5, 0.9), 0.1], sides: 4, taper: 0.3, point: 1, chips: 4, level: L(2), at: place(r(-0.7, 0.7), r(1.2, 2.0), r(-0.08, 0.08), 0, r(-0.5, 0.5), r(-0.2, 0.2)) });
      around(3, 0.6, [0.4, 0.85], [0.45, 0.65], 0.55, 3, 0.25, 0.8);
      break;
    case 'slab':
      // a heaved plate of sheet ice with a broken, stepped rim
      B.add({ ext: [1.1, 1.1, 0.2], sides: 6, taper: 0.05, point: 0.3, chips: 10, level: L(4), at: place(0, 0.8, 0, 0.35, r(-0.3, 0.3), 0), rough: 0.06, groove: 0.01 });
      for (let i = 0; i < 5; i++) B.add({ ext: [r(0.25, 0.5), r(0.3, 0.6), r(0.1, 0.16)], sides: 5, taper: 0.1, point: r(0.3, 0.9), chips: 5, level: L(2), at: place(r(-1, 1), r(0.9, 1.7), 0.25 + r(-0.1, 0.1), 0.35 + r(-0.2, 0.2), r(-0.6, 0.6), r(-0.3, 0.3)) });
      around(4, 0.9, [0.35, 0.6], [0.5, 0.7], 0.9, 2, 0.25, 0.4);
      break;
    case 'splinter':
      for (let i = 0; i < 7; i++) { const a = r(0, 6.28), d = i ? r(0.15, 0.5) : 0, h = i ? r(0.6, 1.4) : 1.8, t = i ? r(0.15, 0.5) : 0.08;
        B.add({ ext: [r(0.24, 0.4), h, r(0.1, 0.17)], sides: 4, taper: 0.35, point: 1, chips: 5, level: L(i ? 2 : 3), at: place(Math.cos(a) * d, h * 0.75, Math.sin(a) * d, Math.sin(a) * t, -Math.cos(a) * t, r(0, 6)), rough: 0.06 }); }
      around(4, 0.6, [0.2, 0.35], [0.3, 0.4], 0.9, 2, 0.3, 0.5);
      break;
    case 'block':
      B.add({ ext: [0.95, 1, 0.75], sides: 6, taper: 0.1, point: 0.25, chips: 12, level: L(4), at: place(0, 0.85, 0, r(-0.1, 0.1), r(-0.1, 0.1), 0), rough: 0.08 });
      for (let i = 0; i < 3; i++) B.add({ ext: [r(0.4, 0.6), r(0.5, 0.8), 0.18], sides: 5, taper: 0.1, point: 0.5, chips: 5, level: L(2), at: place(r(-0.6, 0.6), r(0.8, 1.3), r(-0.6, 0.6), r(-0.3, 0.3), r(-0.3, 0.3), r(0, 6)) });
      around(4, 0.9, [0.3, 0.55], [0.4, 0.55], 0.6, 2, 0.35, 0.4);
      break;
    case 'crag':
      B.add({ ext: [0.9, 1.6, 0.6], sides: 7, taper: 0.2, point: 0.6, chips: 12, level: L(4), at: place(0, 1.3, 0, 0.1, -0.08, 0), rough: 0.12, groove: 0.06, bend: 0.1 });
      around(6, 0.7, [0.7, 1.4], [0.5, 0.75], 0.28, 3, 0.35, 0.8);
      slivers(7, 0.6, 0.8, 2.8, 0.35);
      around(6, 1.3, [0.35, 0.6], [0.5, 0.7], 0.7, 2, 0.3, 0.5);
      break;
    case 'shell':
      B.add({ ext: [0.74, 1.05, 0.7], sides: 7, taper: 0.1, point: 0.4, chips: 12, level: L(4), at: place(0, 0.95, 0, 0.05, 0.04, 0), rough: 0.1 });
      around(7, 0.7, [0.3, 0.6], [0.28, 0.4], 0.5, 2, 0.35, 0.8);
      break;
    case 'chunk':
      B.add({ ext: [1, 0.85, 0.9], sides: 7, taper: 0.1, point: 0.3, chips: 16, level: L(3), rough: 0.1 });
      B.add({ ext: [0.6, 0.5, 0.55], sides: 6, taper: 0.2, point: 0.4, chips: 8, level: L(2), at: place(0.55, 0.3, 0.2, 0.5, 0.3, 1) });
      break;
    case 'shard':
      B.add({ ext: [0.55, 1, 0.14], sides: 4, taper: 0.4, point: 1, chips: 4, level: 1, rough: 0.05, groove: 0, bevel: 0 });
      break;
    case 'floe':
      B.add({ ext: [1, 0.14, 0.85], sides: 7, taper: 0.02, point: 0, chips: 6, level: L(3), rough: 0.25, groove: 0 });
      break;
    case 'plank':
      B.add({ ext: [0.5, 0.06, 1], sides: 8, taper: 0.0, point: 0, chips: 3, level: 2, rough: 0.15, groove: 0, topCut: 3 });
      break;
    case 'icicle':
      B.add({ ext: [0.14, 1, 0.14], sides: 7, taper: 0.8, point: 1, chips: 3, level: L(3), rough: 0.15, groove: 0.02 });
      break;
    case 'lance':
      B.add({ ext: [0.2, 1, 0.16], sides: 6, taper: 0.5, point: 1, chips: 7, level: L(3), rough: 0.1 });
      B.add({ ext: [0.12, 0.6, 0.1], sides: 5, taper: 0.5, point: 1, chips: 4, level: L(2), at: place(0.13, -0.25, 0.03, 0, -0.15, 0) });
      B.add({ ext: [0.1, 0.5, 0.1], sides: 5, taper: 0.5, point: 1, chips: 4, level: L(2), at: place(-0.1, -0.35, -0.08, -0.15, 0.12, 0) });
      break;
    default: { const never: never = kind; throw new Error(never); }
  }
  return B.build(grounded ? 'ground' : 'center');
}
