import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const clamp = THREE.MathUtils.clamp;
export const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));

/** Collects transformed, vertex-colored parts and merges them into one geometry. */
export class Parts {
  list: THREE.BufferGeometry[] = [];
  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  add(geo: THREE.BufferGeometry, color: THREE.ColorRepresentation, x = 0, y = 0, z = 0, sx = 1, sy = 1, sz = 1, rx = 0, ry = 0, rz = 0, shade = 0) {
    const g = geo.index ? geo.toNonIndexed() : geo.clone();
    for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k);
    if (!g.attributes.uv) g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.clearGroups();
    this.m.compose(new THREE.Vector3(x, y, z), this.q.setFromEuler(this.e.set(rx, ry, rz, 'YXZ')), new THREE.Vector3(sx, sy, sz));
    g.applyMatrix4(this.m);
    const n = g.attributes.position.count, col = new Float32Array(n * 3), c = new THREE.Color(color);
    let y0 = 0, y1 = 1;
    if (shade) { g.computeBoundingBox(); y0 = g.boundingBox!.min.y; y1 = Math.max(y0 + 1e-3, g.boundingBox!.max.y); }
    for (let i = 0; i < n; i++) {
      const k = shade ? 1 - shade * (1 - (g.attributes.position.getY(i) - y0) / (y1 - y0)) : 1;
      col[i * 3] = c.r * k; col[i * 3 + 1] = c.g * k; col[i * 3 + 2] = c.b * k;
    }
    g.setAttribute('color', new THREE.BufferAttribute(col, 3));
    this.list.push(g);
    return this;
  }
  box(color: THREE.ColorRepresentation, w: number, h: number, d: number, x: number, y: number, z: number, ry = 0, shade = 0) {
    return this.add(UNIT_BOX, color, x, y, z, w, h, d, 0, ry, 0, shade);
  }
  build() {
    if (!this.list.length) return new THREE.BufferGeometry();
    const g = mergeGeometries(this.list)!;
    for (const p of this.list) p.dispose();
    this.list = [];
    return g;
  }
}
export const UNIT_BOX = new THREE.BoxGeometry(1, 1, 1);
