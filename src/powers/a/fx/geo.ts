import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { rng } from './textures';

function h3(x: number, y: number, z: number) {
  const s = Math.sin(x * 127.1 + y * 311.7 + z * 74.7) * 43758.5453;
  return s - Math.floor(s);
}
export function n3(x: number, y: number, z: number) {
  const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
  let fx = x - ix, fy = y - iy, fz = z - iz;
  fx = fx * fx * (3 - 2 * fx); fy = fy * fy * (3 - 2 * fy); fz = fz * fz * (3 - 2 * fz);
  const l = (a: number, b: number, t: number) => a + (b - a) * t;
  const q = (j: number, k: number) => l(h3(ix, iy + j, iz + k), h3(ix + 1, iy + j, iz + k), fx);
  return l(l(q(0, 0), q(1, 0), fy), l(q(0, 1), q(1, 1), fy), fz);
}

/** Box-projected UVs and cavity-ish vertex shading. */
function finish(g: THREE.BufferGeometry, uvScale = 0.6, ao?: (y: number) => number) {
  const ng = g.index ? g.toNonIndexed() : g;
  ng.deleteAttribute('uv'); ng.deleteAttribute('normal');
  ng.computeVertexNormals();
  const p = ng.attributes.position, n = ng.attributes.normal;
  const uv = new Float32Array(p.count * 2), col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const ax = Math.abs(n.getX(i)), ay = Math.abs(n.getY(i)), az = Math.abs(n.getZ(i));
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i);
    if (ay >= ax && ay >= az) { uv[i * 2] = x * uvScale; uv[i * 2 + 1] = z * uvScale; }
    else if (ax >= az) { uv[i * 2] = z * uvScale; uv[i * 2 + 1] = y * uvScale; }
    else { uv[i * 2] = x * uvScale; uv[i * 2 + 1] = y * uvScale; }
    const s = (ao ? ao(y) : 1) * (0.8 + 0.35 * n3(x * 2.1 + 5, y * 2.1, z * 2.1));
    col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = s;
  }
  ng.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return ng;
}

/** Fractured boulder of radius ~1, carved by random cleavage planes. */
function spire(seed: number, sides = 6, rings = 6, taper = 1) {
  const r = rng(seed);
  const g = new THREE.CylinderGeometry(0.5, 0.5, 1, sides, rings, false).toNonIndexed();
  const p = g.attributes.position;
  const sideR = Array.from({ length: sides }, () => 0.75 + r() * 0.45);
  const lean = [(r() - 0.5) * 0.25, (r() - 0.5) * 0.25];
  const ledge = Array.from({ length: rings + 1 }, () => 0.9 + r() * 0.16);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i) + 0.5, z = p.getZ(i);
    const rad = Math.hypot(x, z);
    const a = (Math.atan2(z, x) / (Math.PI * 2) + 1) % 1;
    const si = Math.round(a * sides) % sides, ri = Math.round(y * rings);
    const prof = (1 - Math.pow(y, 1.1) * 0.98 * taper) * ledge[ri] * sideR[si];
    const j = (h3(si, ri, seed) - 0.5) * 0.12;
    const k = rad > 0.01 ? prof + j : 0;
    p.setXYZ(i, x * k + lean[0] * y * y, y + (ri > 0 && ri < rings ? (h3(ri, si, seed + 3) - 0.5) * 0.06 : 0), z * k + lean[1] * y * y);
  }
  return g;
}

export function spikeGeo(seed: number) {
  const r = rng(seed);
  const parts = [spire(seed)];
  for (let i = 0; i < 4; i++) {
    const s = spire(seed * 7 + i, 6, 5);
    const h = 0.3 + r() * 0.35, a = (i / 4) * Math.PI * 2 + r();
    s.scale(0.55, h, 0.55); s.rotateZ(-0.35 - r() * 0.2); s.rotateY(a); s.translate(Math.cos(a) * 0.28, -0.02, -Math.sin(a) * 0.28);
    parts.push(s);
  }
  const g = mergeGeometries(parts)!;
  g.scale(1, 2.4, 1);
  const f = finish(g, 0.7, (y) => 0.45 + 0.6 * Math.min(1, y / 1.6));
  f.scale(1, 1 / 2.4, 1);
  return f;
}

export function crystalGeo(seed: number) {
  const r = rng(seed);
  const parts: THREE.BufferGeometry[] = [];
  for (let i = 0; i < 6; i++) {
    const h = i ? 0.35 + r() * 0.4 : 1, rad = i ? 0.1 + r() * 0.06 : 0.18;
    const prof = [new THREE.Vector2(rad, 0), new THREE.Vector2(rad, h * 0.72), new THREE.Vector2(0, h)];
    const c = new THREE.LatheGeometry(prof, 6).toNonIndexed();
    if (i) { const a = i * 1.3; c.rotateZ(0.4 + r() * 0.4); c.rotateY(a); c.translate(-Math.cos(a) * 0.1, 0, Math.sin(a) * 0.1); }
    parts.push(c);
  }
  return finish(mergeGeometries(parts)!, 1, (y) => 0.6 + 0.6 * y);
}

let shared: ReturnType<typeof build> | null = null;
function build() {
  return {
    flat: new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
    sphere: new THREE.SphereGeometry(1, 40, 24),
    dome: new THREE.SphereGeometry(1, 40, 16, 0, Math.PI * 2, 0, Math.PI / 2),
    spikes: [spikeGeo(4), spikeGeo(7)],
    crystal: crystalGeo(3),
    bell: (() => { const pts = Array.from({ length: 13 }, (_, i) => { const y = i / 12; return new THREE.Vector2(Math.sqrt(Math.max(0, 1 - y * y)) * (1 - y * 0.15) + 0.001, y); }); const g = new THREE.LatheGeometry(pts, 40); return g; })(),
  };
}
export const geos = () => (shared ??= build());
