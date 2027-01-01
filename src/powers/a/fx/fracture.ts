import * as THREE from 'three';
import { mergeVertices, toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './textures';
import { n3 } from './geo';

type P2 = [number, number];

function clip(poly: P2[], nx: number, ny: number, d: number): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = a[0] * nx + a[1] * ny - d, db = b[0] * nx + b[1] * ny - d;
    if (da <= 0) out.push(a);
    if ((da < 0 && db > 0) || (da > 0 && db < 0)) { const t = da / (da - db); out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return out;
}

export interface Shard { pts: P2[]; c: P2; r: number; area: number }

/** Irregular outline shared by a crater's slabs and bed: a few long lobes and bites. */
export function outline(seed: number) {
  const r = rng(seed * 31 + 7), ph = [r() * 6.28, r() * 6.28, r() * 6.28, r() * 6.28];
  return (a: number) => 1 + 0.2 * Math.sin(a * 2 + ph[0]) + 0.14 * Math.sin(a * 3 + ph[1]) + 0.1 * Math.sin(a * 5 + ph[2]) + 0.06 * Math.sin(a * 9 + ph[3]);
}

/** Voronoi fracture of an irregular patch, denser toward the impact point. */
export function fractureDisc(R: number, rings: number, seed: number): Shard[] {
  const r = rng(seed), seeds: P2[] = [], edge = outline(seed);
  const total = Math.round(rings * 9 + R * 1.6);
  for (let i = 0; i < total; i++) {
    const a = r() * 6.283, q = R * Math.pow(r(), 0.75) * edge(a) * 0.95;
    seeds.push([Math.cos(a) * q, Math.sin(a) * q]);
  }
  // a sparse outer scatter gives the big plates that heave at the rim
  for (let i = 0; i < 7; i++) { const a = (i / 7) * 6.283 + r() * 0.7, q = R * (0.8 + r() * 0.3) * edge(a); seeds.push([Math.cos(a) * q, Math.sin(a) * q]); }
  const bound: P2[] = Array.from({ length: 40 }, (_, i) => { const a = (i / 40) * 6.283, q = R * edge(a) * (0.95 + r() * 0.12); return [Math.cos(a) * q, Math.sin(a) * q]; });
  const out: Shard[] = [];
  seeds.forEach((s, i) => {
    let poly = bound;
    for (let j = 0; j < seeds.length && poly.length; j++) {
      if (i === j) continue;
      const o = seeds[j], dx = o[0] - s[0], dy = o[1] - s[1];
      if (dx * dx + dy * dy > R * R * 2) continue;
      poly = clip(poly, dx, dy, (o[0] * o[0] + o[1] * o[1] - s[0] * s[0] - s[1] * s[1]) / 2);
    }
    if (poly.length < 3) return;
    let cx = 0, cy = 0, area = 0;
    poly.forEach((p, k) => { const q = poly[(k + 1) % poly.length]; area += p[0] * q[1] - q[0] * p[1]; cx += p[0]; cy += p[1]; });
    area = Math.abs(area) / 2; if (area < 0.01) return;
    cx /= poly.length; cy /= poly.length;
    out.push({ pts: poly, c: [cx, cy], r: Math.hypot(cx, cy), area });
  });
  return out;
}

class Buf {
  p: number[] = []; uv: number[] = []; c: number[] = [];
  v(x: number, y: number, z: number, u: number, w: number, s: number) { this.p.push(x, y, z); this.uv.push(u, w); this.c.push(s, s, s); }
}

/** Builds a chipped slab. Group 0 = top face, group 1 = broken sides and underside. Origin at the top-face centroid. */
export function slabGeometry(pts: P2[], c: P2, thick: number, seed: number, uvOff: P2 = [0, 0], uvS = 0.3) {
  const r = rng(seed);
  // roughen outline
  const ring: P2[] = [];
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]), n = Math.max(1, Math.min(8, Math.round(len / 0.2)));
    for (let k = 0; k < n; k++) {
      const t = k / n; let x = a[0] + (b[0] - a[0]) * t - c[0], y = a[1] + (b[1] - a[1]) * t - c[1];
      const d = Math.hypot(x, y) || 1, inset = 0.01 + r() * Math.min(0.09, d * 0.12) + (k === 0 ? r() * 0.15 * Math.min(1, d) : 0);
      x -= (x / d) * inset; y -= (y / d) * inset; ring.push([x, y]);
    }
  }
  // ensure consistent winding (counter-clockwise seen from +Y means clockwise in x,z)
  let s = 0; ring.forEach((p, i) => { const q = ring[(i + 1) % ring.length]; s += p[0] * q[1] - q[0] * p[1]; });
  if (s > 0) ring.reverse();
  const top = new Buf(), side = new Buf();
  const N = ring.length, bev = Math.min(0.06, thick * 0.2);
  const U = (x: number) => (x + c[0] + uvOff[0]) * uvS, W = (z: number) => -(z + c[1] + uvOff[1]) * uvS;
  const inner = ring.map(([x, z]) => { const d = Math.hypot(x, z) || 1, k = Math.max(0, d - bev * (0.5 + r())) / d; return [x * k, z * k] as P2; });
  const tone = 0.92 + r() * 0.16;
  for (let i = 0; i < N; i++) {
    const a = inner[i], b = inner[(i + 1) % N];
    top.v(0, 0, 0, U(0), W(0), tone); top.v(a[0], 0, a[1], U(a[0]), W(a[1]), tone * 0.92); top.v(b[0], 0, b[1], U(b[0]), W(b[1]), tone * 0.92);
  }
  const layers: { p: [number, number, number]; s: number }[][] = [[], [], [], [], []];
  const taper = 0.8 + r() * 0.12;
  for (let i = 0; i < N; i++) {
    const [x, z] = ring[i], [ix, iz] = inner[i], j = () => (r() - 0.5) * 0.14;
    const th = thick * (0.75 + 0.5 * n3(x * 2 + seed, 1, z * 2));
    layers[0].push({ p: [ix, 0, iz], s: 1 });
    layers[1].push({ p: [x, -bev, z], s: 1 });
    layers[2].push({ p: [x * (1.02 + j()), -th * 0.4, z * (1.02 + j())], s: 0.9 });
    layers[3].push({ p: [x * (0.94 + j()), -th * 0.75, z * (0.94 + j())], s: 0.8 });
    layers[4].push({ p: [x * taper, -th, z * taper], s: 0.7 });
  }
  let acc = 0; const us = ring.map((p, i) => { const q = ring[(i + N - 1) % N]; if (i) acc += Math.hypot(p[0] - q[0], p[1] - q[1]); return acc; });
  const S = 0.8;
  const put = (l: number, i: number, wrap = 0) => { const v = layers[l][i]; side.v(v.p[0], v.p[1], v.p[2], (us[i] + wrap) * S + seed, v.p[1] * S, v.s); };
  for (let l = 0; l < 4; l++) for (let i = 0; i < N; i++) {
    const j = (i + 1) % N, w = j === 0 ? acc + 0.2 : 0;
    put(l, i); put(l + 1, i); put(l + 1, j, w); put(l, i); put(l + 1, j, w); put(l, j, w);
  }
  for (let i = 0; i < N; i++) {
    const a = layers[4][i].p, b = layers[4][(i + 1) % N].p;
    side.v(0, -thick * 1.15, 0, 0, 0, 0.8); side.v(b[0], b[1], b[2], b[0] * S, b[2] * S, 0.82); side.v(a[0], a[1], a[2], a[0] * S, a[2] * S, 0.82);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([...top.p, ...side.p], 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute([...top.uv, ...side.uv], 2));
  g.setAttribute('color', new THREE.Float32BufferAttribute([...top.c, ...side.c], 3));
  g.addGroup(0, top.p.length / 3, 0); g.addGroup(top.p.length / 3, side.p.length / 3, 1);
  g.computeVertexNormals();
  return g;
}

export function randomSlab(seed: number, size = 1, thick = 0.22) {
  const r = rng(seed), n = 5 + ((r() * 3) | 0), el = 0.6 + r() * 0.4;
  const pts: P2[] = Array.from({ length: n }, (_, i) => { const a = ((i + r() * 0.6) / n) * 6.283, q = size * (0.7 + r() * 0.4); return [Math.cos(a) * q, Math.sin(a) * q * el]; });
  return slabGeometry(pts, [0, 0], thick * size, seed, [r() * 10, r() * 10], 0.35);
}

/** Broken lump of concrete: a block cut by fracture planes, with chipped edges and pitted faces. Radius about 0.8. */
export function chunkGeometry(seed: number, detail = 3, sx = 1, sy = 0.7, sz = 0.85) {
  const r = rng(seed);
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const planes: { n: THREE.Vector3; d: number }[] = [];
  for (const [x, y, z] of [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]]) planes.push({ n: new THREE.Vector3(x + (r() - 0.5) * 0.7, y + (r() - 0.5) * 0.7, z + (r() - 0.5) * 0.7).normalize(), d: 0.62 + r() * 0.2 });
  for (let i = 0; i < 6; i++) planes.push({ n: new THREE.Vector3(r() - 0.5, r() - 0.5, r() - 0.5).normalize(), d: 0.6 + r() * 0.25 });
  const p = g.attributes.position, v = new THREE.Vector3(), o = (seed % 97) * 1.37;
  const cav = new Map<string, number>(), key = (x: number, y: number, z: number) => `${x.toFixed(4)},${y.toFixed(4)},${z.toFixed(4)}`;
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).multiplyScalar(1.5);
    for (const pl of planes) { const d = v.dot(pl.n) - pl.d; if (d > 0) v.addScaledVector(pl.n, -d); }
    const bump = (n3(v.x * 2.2 + o, v.y * 2.2, v.z * 2.2) - 0.5) * 0.16 + (n3(v.x * 5.5, v.y * 5.5 + o, v.z * 5.5) - 0.5) * 0.12 + (n3(v.x * 11, v.y * 11, v.z * 11 + o) - 0.5) * 0.08;
    const k = 1 + bump;
    p.setXYZ(i, v.x * k * sx, v.y * k * sy, v.z * k * sz);
    cav.set(key(p.getX(i), p.getY(i), p.getZ(i)), bump);
  }
  const out = toCreasedNormals(g.index ? g.toNonIndexed() : g, 0.65);
  const q = out.attributes.position, uv = new Float32Array(q.count * 2), col = new Float32Array(q.count * 3);
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  for (let i = 0; i < q.count; i += 3) {
    A.fromBufferAttribute(q, i); B.fromBufferAttribute(q, i + 1); C.fromBufferAttribute(q, i + 2);
    const fn = B.sub(A).cross(C.sub(A)), ax = Math.abs(fn.x), ay = Math.abs(fn.y), az = Math.abs(fn.z);
    for (let k = i; k < i + 3; k++) {
      const x = q.getX(k), y = q.getY(k), z = q.getZ(k);
      const [a, b] = ay >= ax && ay >= az ? [x, z] : ax >= az ? [z, y] : [x, y];
      uv[k * 2] = a * 0.3 + o; uv[k * 2 + 1] = b * 0.3 + o * 0.3;
      col[k * 3] = col[k * 3 + 1] = col[k * 3 + 2] = THREE.MathUtils.clamp(0.95 + (cav.get(key(x, y, z)) ?? 0) * 3, 0.65, 1.15);
    }
  }
  out.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); out.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return out;
}

/** Rubble bed filling a crater: churned sub-base, darker toward the middle. Lies just above ground. */
export function bedGeometry(R: number, seed: number) {
  const seg = 64, rings = 12, edgeAt = outline(seed), pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  for (let j = 0; j <= rings; j++) for (let i = 0; i <= seg; i++) {
    const a = (i / seg) * Math.PI * 2, f = j / rings;
    const edge = edgeAt(a) * (0.85 + 0.3 * n3(Math.cos(a) * 4 + (seed % 90), 3.3, Math.sin(a) * 4));
    const rad = R * f * edge, x = Math.cos(a) * rad, z = Math.sin(a) * rad;
    const bump = n3(x * 1.3 + (seed % 90), 0, z * 1.3) * 0.6 + n3(x * 3.1, seed % 90, z * 3.1) * 0.4;
    const h = 0.03 + Math.sin(Math.min(1, f) * Math.PI) * R * 0.05 * (0.4 + bump) * (f > 0.95 ? 0 : 1);
    pos.push(x, j === rings ? -0.02 : h, z); uv.push(x * 0.4, z * 0.4);
    const s = (0.5 + 0.5 * Math.pow(f, 0.8)) * (0.8 + bump * 0.35); col.push(s, s * 0.97, s * 0.94);
  }
  for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + seg + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx); g.computeVertexNormals();
  return g;
}
