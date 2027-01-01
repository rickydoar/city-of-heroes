import * as THREE from 'three';
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';

const h3 = (x: number, y: number, z: number) => { const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453; return s - Math.floor(s); };
export function noise3(x: number, y: number, z: number) {
  const xi = Math.floor(x), yi = Math.floor(y), zi = Math.floor(z);
  let u = x - xi, v = y - yi, w = z - zi;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); w = w * w * (3 - 2 * w);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const c = (i: number, j: number, k: number) => h3(xi + i, yi + j, zi + k);
  return l(l(l(c(0, 0, 0), c(1, 0, 0), u), l(c(0, 1, 0), c(1, 1, 0), u), v), l(l(c(0, 0, 1), c(1, 0, 1), u), l(c(0, 1, 1), c(1, 1, 1), u), v), w);
}

function clean(g: THREE.BufferGeometry) {
  let o = g.index ? g.toNonIndexed() : g;
  for (const k of Object.keys(o.attributes)) if (!['position', 'normal', 'uv'].includes(k)) o.deleteAttribute(k);
  if (!o.attributes.uv) o.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(o.attributes.position.count * 2), 2));
  o.clearGroups();
  return o;
}
export const merge = (gs: THREE.BufferGeometry[]) => mergeGeometries(gs.map(clean))!;

export function rock(seed = 1, detail = 2, flat = 1): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.IcosahedronGeometry(1, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv');
  g = mergeVertices(g);
  const p = g.attributes.position, v = new THREE.Vector3();
  const cuts = Array.from({ length: 7 }, (_, i) => new THREE.Vector3(h3(i, seed, 1) - 0.5, h3(i, seed, 2) - 0.5, h3(i, seed, 3) - 0.5).normalize());
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    let r = 0.8 + noise3(v.x * 1.7 + seed * 9, v.y * 1.7, v.z * 1.7) * 0.45 + noise3(v.x * 5 + seed, v.y * 5, v.z * 5) * 0.12;
    v.multiplyScalar(r);
    for (const c of cuts) { const d = v.dot(c) - 0.72; if (d > 0) v.addScaledVector(c, -d * 0.9); }
    p.setXYZ(i, v.x, v.y * flat, v.z);
  }
  const o = g.toNonIndexed(); o.computeVertexNormals();
  return boxUv(clean(o));
}

export function boxUv(g: THREE.BufferGeometry, s = 0.7) {
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    if (ax > ay && ax > az) uv.setXY(i, p.getZ(i) * s, p.getY(i) * s); else if (ay > az) uv.setXY(i, p.getX(i) * s, p.getZ(i) * s); else uv.setXY(i, p.getX(i) * s, p.getY(i) * s);
  }
  return g;
}

/** Fractured concrete chunk: a box sheared by random planes. */
export function chunk(seed: number, detail = 6): THREE.BufferGeometry {
  let g: THREE.BufferGeometry = new THREE.BoxGeometry(2, 2, 2, detail, detail, detail);
  g.deleteAttribute('normal'); g.deleteAttribute('uv'); g = mergeVertices(g);
  const p = g.attributes.position, v = new THREE.Vector3();
  const cuts = Array.from({ length: 9 }, (_, i) => ({ n: new THREE.Vector3(h3(i, seed, 1) - 0.5, h3(i, seed, 2) - 0.5, h3(i, seed, 3) - 0.5).normalize(), d: 0.55 + h3(i, seed, 4) * 0.35 }));
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i).multiply(new THREE.Vector3(1, 0.6, 0.8));
    for (const c of cuts) { const d = v.dot(c.n) - c.d * 0.8; if (d > 0) v.addScaledVector(c.n, -d); }
    v.multiplyScalar(0.94 + noise3(v.x * 4 + seed, v.y * 4, v.z * 4) * 0.12);
    p.setXYZ(i, v.x, v.y, v.z);
  }
  const o = g.toNonIndexed(); o.computeVertexNormals();
  return boxUv(clean(o), 0.9);
}

/** Icicle-like spike from y=0 to y=1: rippled, slightly bent, with lengthwise flutes. */
export function spike(seed = 1, r = 0.13, double = false): THREE.BufferGeometry {
  const rings = 28, sides = 14;
  const pts = Array.from({ length: rings + 1 }, (_, i) => {
    const t = i / rings;
    const prof = double ? Math.pow(Math.sin(Math.PI * Math.pow(t, 0.75)), 0.8) : Math.pow(1 - t, 0.85) * (t < 0.05 ? 0.9 + t * 2 : 1);
    return new THREE.Vector2(Math.max(0.0005, r * prof * (1 + 0.07 * Math.sin(t * 38 + seed))), double ? t * 2 - 1 : t);
  });
  const g = new THREE.LatheGeometry(pts, sides);
  const p = g.attributes.position, uv = g.attributes.uv;
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), a = Math.atan2(z, x), ca = Math.cos(a), sa = Math.sin(a);
    const k = 0.75 + noise3(ca * 1.6 + seed * 7, y * 1.5, sa * 1.6) * 0.5 + noise3(ca * 3 + seed, y * 9, sa * 3) * 0.15;
    p.setXYZ(i, x * k * 1.15 + Math.sin(y * 2 + seed) * r * 0.25, y, z * k * 0.85);
    uv.setXY(i, uv.getX(i) * 1, y * 1.5);
  }
  g.computeVertexNormals();
  return g;
}
export function shard(): THREE.BufferGeometry {
  const gs = [spike(2, 0.16, true)];
  for (let i = 0; i < 4; i++) { const g = spike(i + 5, 0.2, true); g.scale(0.45, 0.35 + i * 0.06, 0.45); g.rotateZ(0.12); g.translate(0.1, -0.45 + i * 0.12, 0); g.rotateY(i * 1.7); gs.push(g); }
  return merge(gs);
}
export function cluster(seed = 3, n = 9): THREE.BufferGeometry {
  const gs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const a = i * 2.4, t = i ? 0.2 + h3(i, seed, 1) * 0.6 : 0.05, s = i ? 0.35 + h3(i, seed, 2) * 0.55 : 1.1;
    const g = spike(i + seed); g.scale(s * 1.4, s, s * 1.4); g.rotateZ(t); g.translate(-0.08 * (i ? 1 : 0), -0.05, 0); g.rotateY(a);
    gs.push(g);
  }
  return merge(gs);
}

/** Bent reinforcing bars sticking out of a broken slab. */
export function rebar(seed: number): THREE.BufferGeometry {
  const gs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * 6.283 + h3(i, seed, 1) * 0.8, L = 0.3 + h3(i, seed, 2) * 0.45, bend = (h3(i, seed, 3) - 0.5) * 0.7;
    const d = new THREE.Vector3(Math.cos(a), 0, Math.sin(a) * 0.8);
    const c = new THREE.QuadraticBezierCurve3(d.clone().multiplyScalar(0.5), d.clone().multiplyScalar(0.75 + L * 0.6), d.clone().multiplyScalar(0.75 + L).setY(bend));
    gs.push(new THREE.TubeGeometry(c, 6, 0.014, 5));
  }
  return merge(gs);
}

const cache = new Map<string, THREE.BufferGeometry>();
const builders = {
  rock: () => rock(1, 4), chunk: () => chunk(1, 10), chunk2: () => chunk(4, 10), chip: () => chunk(8, 2), pebble: () => rock(3, 1, 0.6),
  spike: () => spike(4, 0.14), shard, cluster: () => cluster(), rebar: () => rebar(1), rebar2: () => rebar(6),
  sphere: () => new THREE.SphereGeometry(1, 40, 24),
  plane: () => new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
  quad: () => new THREE.PlaneGeometry(2, 2),
  tube: () => new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0),
  cone: () => new THREE.LatheGeometry(Array.from({ length: 13 }, (_, i) => new THREE.Vector2(0.3 + Math.pow(i / 12, 1.4) * 0.7, i / 12)), 48),
};
export type GeoName = keyof typeof builders;
export function geo(n: GeoName): THREE.BufferGeometry {
  let g = cache.get(n);
  if (!g) { g = builders[n](); cache.set(n, g); }
  return g;
}
