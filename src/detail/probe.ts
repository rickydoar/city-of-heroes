import * as THREE from 'three';
import type { BuildingAccess, BuildingInfo } from '@/contracts';
import { L } from './geo';

/** What the world's own mesh reveals beyond BuildingInfo. Every field is optional knowledge. */
export interface Probe {
  /** Upward-facing triangles above the roof, 9 floats each. */
  roof: Float32Array;
  roofTop: number;
  shops: { x: number; y: number; z: number; id: number; w: number }[];
  layer: number;
  /** Wall tint when the probe knows it. */
  wall: number;
  tower: boolean;
  crown: boolean;
  /** Points on door surrounds. */
  doors: number[];
}

// Material table of the San Francisco world's shared city shader (attributes aA..aD).
const WORLD_LAYER: Record<number, number> = { 3: L.concrete, 10: L.stucco, 11: L.plaster, 12: L.brick, 13: L.brick, 14: L.brick, 15: L.siding, 16: L.ashlar, 17: L.concrete, 18: L.concrete, 19: L.granite, 27: L.corrugated, 28: L.galv, 30: L.staves,
  31: L.plaster, 32: L.brick, 33: L.brick, 34: L.stone, 35: L.stone, 36: L.concrete, 37: L.concrete, 38: L.granite, 39: L.plaster, 40: L.granite, 43: L.siding };
const WORLD_MEAN: Record<number, number[]> = { 12: [0.1109, 0.0665, 0.0543], 13: [0.2219, 0.1429, 0.0877], 14: [0.2203, 0.1372, 0.0849], 30: [0.0699, 0.0482, 0.0354], 32: [0.2732, 0.1705, 0.122], 33: [0.3216, 0.2506, 0.1696] };

const IDENT = new THREE.Matrix4();
const m4 = new THREE.Matrix4(), va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();

export function probe(access: BuildingAccess, b: BuildingInfo): Probe | null {
  let obj: THREE.Object3D | null = null;
  try { obj = access.extract?.(b.id) ?? null; } catch { return null; }
  if (!obj) return null;
  const out: Probe = { roof: new Float32Array(0), roofTop: b.topY, shops: [], layer: -1, wall: -1, tower: false, crown: false, doors: [] };
  const roof: number[] = [];
  obj.updateMatrixWorld(true);
  obj.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    const g = mesh.geometry as THREE.BufferGeometry, pos = g.attributes.position;
    if (!pos?.array) return;
    m4.copy(mesh.matrixWorld);
    const aA = g.attributes.aA, aB = g.attributes.aB, aC = g.attributes.aC, aD = g.attributes.aD;
    const known = aA?.itemSize === 4 && aB?.itemSize === 4 && aC?.itemSize === 4 && aD?.itemSize === 4 && aB.array instanceof Uint8Array;
    const P = pos.array as ArrayLike<number>, ps = (pos as THREE.InterleavedBufferAttribute).isInterleavedBufferAttribute ? 0 : pos.itemSize;
    const ident = m4.equals(IDENT) && ps === 3;
    const top = b.topY + 0.4;

    if (known) {
      const A = aA.array as Float32Array, Bm = aB.array as Uint8Array, C = aC.array as Uint8Array, D = aD.array as Uint8Array;
      let wallSeen = false;
      for (let i = 0; i < pos.count; i++) {
        const mode = Bm[i * 4], layer = Bm[i * 4 + 1], aux = Bm[i * 4 + 3];
        if (mode === 10 && A[i * 4] === 0 && A[i * 4 + 1] === 0 && i + 2 < pos.count && aux === 0) {
          const j = i + 2;
          out.shops.push({ x: (P[i * 3] + P[j * 3]) / 2, y: (P[i * 3 + 1] + P[j * 3 + 1]) / 2, z: (P[i * 3 + 2] + P[j * 3 + 2]) / 2, id: layer, w: Math.hypot(P[j * 3] - P[i * 3], P[j * 3 + 2] - P[i * 3 + 2]) });
        } else if (mode === 3 && D[i * 4] === 17 && D[i * 4 + 1] === 3 && A[i * 4 + 3] === 0.5 && A[i * 4] === 0 && A[i * 4 + 1] === 0 && i + 1 < pos.count) {
          out.doors.push((P[i * 3] + P[i * 3 + 3]) / 2, P[i * 3 + 1], (P[i * 3 + 2] + P[i * 3 + 5]) / 2);
        } else if (!wallSeen && (mode === 9 || (mode === 1 && !(layer === 19 && aux === 9))) && WORLD_LAYER[layer] !== undefined) {
          wallSeen = true; out.layer = WORLD_LAYER[layer];
          const r = C[i * 4], gg = C[i * 4 + 1], bb = C[i * 4 + 2], mean = WORLD_MEAN[layer];
          if (mode === 1 && (aux & 4) !== 0 && mean) {
            // Same normalisation the world's shader applies to scanned masonry.
            const l = mean[0] * 0.2126 + mean[1] * 0.7152 + mean[2] * 0.0722, k = THREE.MathUtils.clamp(0.16 / l, 0.8, 1.5);
            const ch = (i: number, t: number) => (l + (mean[i] - l) * 0.8) * k * (t / 255) ** 2.2;
            out.wall = new THREE.Color(ch(0, r), ch(1, gg), ch(2, bb)).getHex();
          }
          else out.wall = (r << 16) | (gg << 8) | bb;
          if (mode === 9) { out.tower = true; if ((aux & 7) === 0) out.wall = 0x4c5054; }
        } else if (mode === 9) out.tower = true;
      }
    }

    const idx = g.index?.array, n = idx ? idx.length : pos.count;
    for (let t = 0; t + 2 < n; t += 3) {
      const i0 = idx ? idx[t] : t, i1 = idx ? idx[t + 1] : t + 1, i2 = idx ? idx[t + 2] : t + 2;
      if (ident) {
        if (P[i0 * 3 + 1] < top) continue;
        va.fromArray(P, i0 * 3); vb.fromArray(P, i1 * 3); vc.fromArray(P, i2 * 3);
      } else {
        va.fromBufferAttribute(pos, i0).applyMatrix4(m4);
        if (va.y < top) continue;
        vb.fromBufferAttribute(pos, i1).applyMatrix4(m4); vc.fromBufferAttribute(pos, i2).applyMatrix4(m4);
      }
      const ux = vb.x - va.x, uy = vb.y - va.y, uz = vb.z - va.z, wx = vc.x - va.x, wy = vc.y - va.y, wz = vc.z - va.z;
      const nx = uy * wz - uz * wy, ny = uz * wx - ux * wz, nz = ux * wy - uy * wx;
      const l = Math.hypot(nx, ny, nz);
      if (l < 1e-4 || Math.abs(ny) / l < 0.3) continue;
      roof.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, vc.x, vc.y, vc.z);
      out.roofTop = Math.max(out.roofTop, va.y, vb.y, vc.y);
    }
    g.dispose();
  });
  out.roof = new Float32Array(roof);
  out.crown = out.tower && out.roofTop > b.topY + 4;
  return out;
}

/** Height of the highest probed roof obstacle over (x, z), or -Infinity. */
export function obstacleAt(r: Float32Array, x: number, z: number) {
  let best = -Infinity;
  for (let i = 0; i < r.length; i += 9) {
    const ax = r[i], az = r[i + 2], bx = r[i + 3], bz = r[i + 5], cx = r[i + 6], cz = r[i + 8];
    const d = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
    if (Math.abs(d) < 1e-9) continue;
    const u = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / d, v = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / d, w = 1 - u - v;
    if (u < 0 || v < 0 || w < 0) continue;
    best = Math.max(best, u * r[i + 1] + v * r[i + 4] + w * r[i + 7]);
  }
  return best;
}

export interface RoofBox { x: number; z: number; top: number; hu: number; hv: number; yaw: number }

/** Recover rectangular roof masses (pairs of coplanar triangles) from probed geometry. */
export function roofBoxes(r: Float32Array): RoofBox[] {
  const out: RoofBox[] = [];
  for (let i = 0; i + 17 < r.length; i += 9) {
    const y = r[i + 1];
    let flat = true;
    for (let k = 1; k < 18; k += 3) if (Math.abs(r[i + k] - y) > 0.02) flat = false;
    if (!flat) continue;
    // longest edge of the first triangle is the diagonal
    const P = [0, 3, 6].map((k) => [r[i + k], r[i + k + 2]]);
    let best = 0, d = 0;
    for (let k = 0; k < 3; k++) { const a = P[k], b = P[(k + 1) % 3], l = Math.hypot(b[0] - a[0], b[1] - a[1]); if (l > d) { d = l; best = k; } }
    const a = P[best], b = P[(best + 1) % 3], c = P[(best + 2) % 3];
    let shared = 0;
    for (let k = 9; k < 18; k += 3) for (const q of [a, b]) if (Math.hypot(r[i + k] - q[0], r[i + k + 2] - q[1]) < 0.02) shared++;
    if (shared < 2) continue;
    const ux = c[0] - a[0], uz = c[1] - a[1], vx = b[0] - c[0], vz = b[1] - c[1], lu = Math.hypot(ux, uz), lv = Math.hypot(vx, vz);
    if (lu < 1.5 || lv < 1.5 || Math.abs(ux * vx + uz * vz) / (lu * lv) > 0.05) continue;
    out.push({ x: (a[0] + b[0]) / 2, z: (a[1] + b[1]) / 2, top: y, hu: lu / 2, hv: lv / 2, yaw: Math.atan2(-uz, ux) });
    i += 9;
  }
  return out;
}
