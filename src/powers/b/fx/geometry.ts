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

function place(g: THREE.BufferGeometry, x: number, y: number, z: number, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0) {
  g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz)));
  return g;
}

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

/** Jagged slab of asphalt, radius 1. */
export function slab(seed = 1): THREE.BufferGeometry {
  const s = new THREE.Shape();
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2, r = 0.7 + h3(i, seed, 5) * 0.35;
    i ? s.lineTo(Math.cos(a) * r, Math.sin(a) * r) : s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.22, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.05, bevelSegments: 1 });
  g.rotateX(-Math.PI / 2); g.translate(0, -0.11, 0);
  return clean(g);
}

/** Crystal spike from y=0 to y=1. */
export function spike(sides = 6, r = 0.16): THREE.BufferGeometry {
  const pts = [[0, -0.05], [r * 0.8, 0], [r, 0.25], [r * 0.75, 0.7], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, sides).toNonIndexed();
  g.computeVertexNormals();
  return clean(g);
}
export function shard(): THREE.BufferGeometry {
  const pts = [[0, -1], [0.22, -0.3], [0.18, 0.4], [0, 1]].map(([x, y]) => new THREE.Vector2(x, y));
  const g = new THREE.LatheGeometry(pts, 5).toNonIndexed(); g.computeVertexNormals();
  return clean(g);
}
export function cluster(seed = 3, n = 7): THREE.BufferGeometry {
  const gs: THREE.BufferGeometry[] = [];
  for (let i = 0; i < n; i++) {
    const a = i * 2.4, t = i ? 0.35 + h3(i, seed, 1) * 0.5 : 0, s = i ? 0.4 + h3(i, seed, 2) * 0.45 : 1.1;
    const g = spike(); g.scale(s * 1.3, s, s * 1.3); g.rotateZ(t); g.rotateY(a); g.translate(Math.cos(a) * -0.12 * (i ? 1 : 0), 0, Math.sin(a) * 0.12);
    gs.push(g);
  }
  return merge(gs);
}

const cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 4, 10);
const ball = (r = 1) => new THREE.SphereGeometry(r, 14, 10);

/** Giant fist, knuckles toward -Y, about 1 unit wide, wrist up. */
export function fist(): THREE.BufferGeometry {
  const gs: THREE.BufferGeometry[] = [];
  gs.push(place(ball(), 0, 0.1, 0, 0.52, 0.45, 0.34));
  for (let i = 0; i < 4; i++) {
    const x = -0.36 + i * 0.24, s = i === 0 || i === 3 ? 0.9 : 1;
    gs.push(place(cap(0.125, 0.3), x, -0.25, -0.16, 1, s, 1));
    gs.push(place(cap(0.12, 0.22), x, -0.42 * s - 0.02, 0.04, 1, 1, 1, Math.PI / 2));
    gs.push(place(cap(0.11, 0.16), x, -0.28, 0.22, 1, 1, 1));
    gs.push(place(ball(0.14), x, -0.42, -0.2));
  }
  gs.push(place(cap(0.14, 0.35), 0.5, -0.05, 0.12, 1, 1, 1, 0.3, 0, 0.5));
  gs.push(place(cap(0.13, 0.3), 0.25, -0.2, 0.36, 1, 1, 1, 0, 0, Math.PI / 2 - 0.2));
  const arm = new THREE.CylinderGeometry(0.42, 0.3, 1.6, 16, 4, true);
  gs.push(place(arm, 0, 1.2, 0, 1.1, 1, 0.8));
  return merge(gs);
}

/** Open hand, fingers toward +Y, palm facing +Z. */
export function hand(): THREE.BufferGeometry {
  const gs: THREE.BufferGeometry[] = [place(ball(), 0, 0, 0, 0.42, 0.48, 0.16)];
  const L = [0.5, 0.62, 0.58, 0.45];
  for (let i = 0; i < 4; i++) {
    const g = cap(0.085, L[i]); g.translate(0, L[i] / 2 + 0.05, 0);
    gs.push(place(g, -0.28 + i * 0.19, 0.32, 0, 1, 1, 1, 0.15, 0, 0.25 - i * 0.16));
  }
  const t = cap(0.1, 0.4); t.translate(0, 0.25, 0);
  gs.push(place(t, 0.32, -0.15, 0.05, 1, 1, 1, 0.3, 0, -0.9));
  gs.push(place(new THREE.CylinderGeometry(0.24, 0.3, 1.2, 14, 1, true), 0, -0.95, 0, 1.1, 1, 0.7));
  return merge(gs);
}

/** Stylised humanoid silhouette, 1.8 tall, facing -Z. Used for shades, echoes and afterimages. */
export function figure(heroic = false): THREE.BufferGeometry {
  const w = heroic ? 1.2 : 1;
  const torso = new THREE.LatheGeometry([[0, 0.88], [0.15, 0.9], [0.17, 1.0], [0.14, 1.12], [0.19, 1.3], [0.21, 1.42], [0.12, 1.52], [0.06, 1.55], [0, 1.56]].map(([x, y]) => new THREE.Vector2(x * w, y)), 14);
  const gs = [place(torso, 0, 0, 0, 1.15, 1, 0.68), place(ball(), 0, 1.67, 0, 0.1, 0.125, 0.115)];
  for (const s of [-1, 1]) {
    gs.push(place(ball(0.085 * w), s * 0.25 * w, 1.43, 0));
    gs.push(place(cap(0.058 * w, 0.24), s * 0.3 * w, 1.27, 0, 1, 1, 1, 0, 0, s * 0.25));
    gs.push(place(cap(0.05 * w, 0.24), s * 0.36 * w, 1.02, -0.08, 1, 1, 1, 0.6, 0, s * 0.15));
    gs.push(place(ball(0.055 * w), s * 0.38 * w, 0.9, -0.18));
    gs.push(place(cap(0.085, 0.36), s * 0.11, 0.7, 0, 1, 1, 1, 0, 0, s * 0.06));
    gs.push(place(cap(0.062, 0.38), s * 0.13, 0.28, 0.02, 1, 1, 1, 0, 0, s * 0.03));
    gs.push(place(ball(), s * 0.14, 0.05, -0.05, 0.06, 0.05, 0.13));
  }
  return merge(gs);
}

/** Wraith: hooded torso dissolving into a tail. */
export function wraith(): THREE.BufferGeometry {
  const body = new THREE.LatheGeometry([[0, 0], [0.06, 0.3], [0.16, 0.7], [0.24, 1.1], [0.3, 1.4], [0.2, 1.55], [0.17, 1.7], [0.12, 1.88], [0, 2.0]].map(([x, y]) => new THREE.Vector2(x, y)), 16);
  const p = body.attributes.position;
  for (let i = 0; i < p.count; i++) {
    const y = p.getY(i), a = Math.atan2(p.getZ(i), p.getX(i));
    const k = 1 + Math.sin(a * 7 + y * 3) * 0.12 * (1.5 - Math.min(1.5, y));
    p.setXYZ(i, p.getX(i) * k * 1.15, y, p.getZ(i) * k * 0.8 + Math.max(0, 1 - y) * 0.35);
  }
  body.computeVertexNormals();
  const gs: THREE.BufferGeometry[] = [body];
  for (const s of [-1, 1]) {
    gs.push(place(ball(), s * 0.33, 1.42, 0, 0.16, 0.1, 0.14, 0, 0, s * -0.4));
    gs.push(place(cap(0.06, 0.5), s * 0.48, 1.15, -0.15, 1, 1, 1, 0.6, 0, s * 0.4));
    for (let i = 0; i < 3; i++) gs.push(place(spike(4, 0.08), s * 0.6 + (i - 1) * 0.05, 0.95, -0.32, 0.4, 0.35, 0.4, Math.PI + 0.9, 0, (i - 1) * 0.3));
    gs.push(place(spike(5, 0.1), s * 0.1, 1.85, 0, 0.5, 0.4, 0.5, 0.5, 0, -s * 0.6));
  }
  return merge(gs);
}

/** Blade along +Y from 0 to 1. */
export function blade(): THREE.BufferGeometry {
  const s = new THREE.Shape();
  s.moveTo(0, 1); s.lineTo(0.07, 0.8); s.lineTo(0.055, 0.25); s.lineTo(0.16, 0.22); s.lineTo(0.03, 0.18); s.lineTo(0.025, 0); s.lineTo(-0.025, 0); s.lineTo(-0.03, 0.18); s.lineTo(-0.16, 0.22); s.lineTo(-0.055, 0.25); s.lineTo(-0.07, 0.8);
  const g = new THREE.ExtrudeGeometry(s, { depth: 0.01, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1 });
  return clean(g);
}

/** Feathered wing extending +X, about 1.6 wide. */
export function wing(bat = false): THREE.BufferGeometry {
  const gs: THREE.BufferGeometry[] = [];
  if (bat) {
    const s = new THREE.Shape();
    s.moveTo(0, 0); s.quadraticCurveTo(0.5, 0.9, 1.0, 0.9); s.lineTo(2.0, 0.5);
    s.quadraticCurveTo(1.6, 0.3, 1.6, -0.2); s.quadraticCurveTo(1.25, 0.05, 1.1, -0.45); s.quadraticCurveTo(0.8, -0.15, 0.55, -0.5); s.quadraticCurveTo(0.35, -0.2, 0, -0.25);
    const g = new THREE.ShapeGeometry(s, 8);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) p.setZ(i, Math.sin(p.getX(i) * 1.6) * 0.2);
    g.computeVertexNormals(); gs.push(g);
    for (const [x, y] of [[2, 0.5], [1.6, -0.2], [1.1, -0.45], [0.55, -0.5]]) gs.push(new THREE.TubeGeometry(new THREE.LineCurve3(new THREE.Vector3(1, 0.9, 0.2), new THREE.Vector3(x, y, Math.sin(x * 1.6) * 0.2)), 3, 0.02, 5));
    gs.push(new THREE.TubeGeometry(new THREE.QuadraticBezierCurve3(new THREE.Vector3(), new THREE.Vector3(0.5, 0.9, 0.15), new THREE.Vector3(1, 0.9, 0.2)), 6, 0.04, 6));
    return merge(gs);
  }
  for (let i = 0; i < 11; i++) {
    const t = i / 10;
    const g = shard(); const len = 0.45 + t * 0.55;
    g.scale(0.45, len, 0.12); g.translate(0, len, 0);
    g.rotateZ(-2.6 + t * 2.0 + 0.0);
    g.rotateZ(0);
    const bx = 0.1 + t * 0.8, by = Math.sin(t * 2.2) * 0.55;
    g.translate(bx, by, t * 0.03);
    gs.push(g);
  }
  return merge(gs);
}

/** Curved horn / fang along +Y. */
export function fang(): THREE.BufferGeometry {
  const g = new THREE.ConeGeometry(0.18, 1, 8, 6); g.translate(0, 0.5, 0);
  const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = p.getY(i); p.setZ(i, p.getZ(i) + y * y * 0.35); }
  g.computeVertexNormals();
  return clean(g);
}

const cache = new Map<string, THREE.BufferGeometry>();
const builders = {
  rock: () => rock(1, 4), chunk: () => chunk(1), chunk2: () => chunk(4), chip: () => chunk(8, 2), rock2: () => rock(7, 1, 0.55), pebble: () => rock(3, 1, 0.6), slab: () => slab(2), slab2: () => slab(5),
  spike: () => spike(), shard, cluster: () => cluster(), fist, hand, figure: () => figure(), titan: () => figure(true), wraith,
  blade, wing: () => wing(), batwing: () => wing(true), fang,
  sphere: () => new THREE.SphereGeometry(1, 40, 24),
  plane: () => new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
  quad: () => new THREE.PlaneGeometry(2, 2),
  tube: () => new THREE.CylinderGeometry(1, 1, 1, 24, 1, true).translate(0, 0.5, 0),
  wall: () => new THREE.CylinderGeometry(1.08, 1, 1, 64, 1, true).translate(0, 0.5, 0),
  cone: () => new THREE.LatheGeometry(Array.from({ length: 13 }, (_, i) => new THREE.Vector2(0.25 + Math.pow(i / 12, 1.6) * 0.75, i / 12)), 48),
  torus: () => new THREE.TorusGeometry(1, 0.03, 8, 72).rotateX(Math.PI / 2),
  disc: () => new THREE.CylinderGeometry(1, 0.8, 0.12, 6),
};
export type GeoName = keyof typeof builders;
export function geo(n: GeoName): THREE.BufferGeometry {
  let g = cache.get(n);
  if (!g) { g = builders[n](); cache.set(n, g); }
  return g;
}
