import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { pbr, TEX } from './fx';
import { surface, type Rig, type V3 } from './model';

/** A mutated outgrowth seated on the body. Sizes are fractions of model height. */
export interface Growth { bone: string; dir: V3; off?: V3; kind: 'horn' | 'plate' | 'sac' | 'quills' | 'shard' | 'collar' | 'crust'; len: number; r: number; lean?: V3; bend?: number; n?: number; mat?: string; spread?: number }

let seed = 1; const R = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const nz = (x: number, y: number, z: number) => Math.sin(x * 1.7 + y * 2.3) * Math.sin(y * 1.3 + z * 2.9 + 1) * Math.sin(z * 2.1 + x * 0.7 + 2);

/** Curved, ridged horn along +Y bending to +Z. */
function horn(len: number, r: number, bend: number, flat = 1, jag = 0.1, s = 0) {
  const seg = 14, sides = 12, pos: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  for (let i = 0; i <= seg; i++) {
    const t = i / seg; const cy = t * len - len * 0.12, cz = bend * len * t * t; const dz = 2 * bend * t, n = Math.hypot(1, dz);
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
      let rr = r * Math.pow(1 - t, 0.8) * (1 + 0.5 * Math.exp(-t * 7)) + r * 0.01;
      rr *= 1 + jag * 2 * nz(ca * 2 + s, t * 6, sa * 2) + 0.06 * Math.sin(t * 45 + s);
      const o = sa * rr; pos.push(ca * rr * flat, cy - (o * dz) / n, cz + o / n); uv.push(j / sides, t * 1.5);
      const c = 0.35 + 0.75 * Math.pow(t, 0.8); col.push(c, c * 0.95, c * 0.9);
    }
  }
  for (let i = 0; i < seg; i++) for (let j = 0; j < sides; j++) { const a = i * (sides + 1) + j, b = a + sides + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
  return geo(pos, uv, col, idx);
}
/** Thick keeled scute, long axis along Z. */
function plate(len: number, r: number, s: number) {
  const g = horn(len, r, 0.35, 0.45, 0.22, s); const p = g.attributes.position;
  for (let i = 0; i < p.count; i++) { const y = Math.max(0, p.getY(i) / len); p.setZ(i, p.getZ(i) * (1.5 - y * 0.5) + 0.08 * r * Math.sin(y * 20 + s)); }
  g.computeVertexNormals(); return g;
}
function sac(r: number, s: number) {
  const g = new THREE.SphereGeometry(r, 16, 12); const p = g.attributes.position; const v = new THREE.Vector3(); const col: number[] = [];
  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const n = v.clone().normalize(); v.multiplyScalar(1 + 0.3 * nz(n.x * 3 + s, n.y * 3, n.z * 3)); v.y *= 0.8; p.setXYZ(i, v.x, v.y, v.z); const c = 0.5 + 0.5 * (n.y * 0.5 + 0.5); col.push(c, c, c); }
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.computeVertexNormals(); return g;
}
function geo(pos: number[], uv: number[], col: number[], idx: number[]) {
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx); g.computeVertexNormals(); return g;
}
/** Riveted tracking collar around the Y axis. */
function collar(r: number, w: number) {
  const parts: THREE.BufferGeometry[] = [new THREE.CylinderGeometry(r, r, w, 28, 1, true)];
  for (const y of [-0.5, 0.5]) parts.push(new THREE.TorusGeometry(r, w * 0.1, 6, 28).rotateX(Math.PI / 2).translate(0, y * w, 0));
  parts.push(new THREE.BoxGeometry(w * 0.6, w * 1.4, w * 1.8).translate(r * 1.02, 0, 0), new THREE.CylinderGeometry(w * 0.06, w * 0.06, w * 3, 5).rotateZ(Math.PI / 2).translate(r + w * 1.5, 0, w * 0.5));
  return mergeGeometries(parts.map((q) => { const n = q.toNonIndexed(); n.setAttribute('color', new THREE.Float32BufferAttribute(new Array(n.attributes.position.count * 3).fill(1), 3)); return n; }));
}

const MATS: Record<string, () => THREE.MeshStandardMaterial> = {
  bone: () => pbr('keratin', { color: 0xb0a898, roughness: 0.55, vertexColors: true }),
  dark: () => pbr('keratin', { color: 0x4a4440, roughness: 0.5, vertexColors: true }),
  hide: () => pbr('hide', { color: 0xb8b0a4, roughness: 0.7, vertexColors: true }),
  flesh: () => pbr('flesh', { color: 0x8a6a64, roughness: 0.3, vertexColors: true }),
  chitin: () => pbr('keratin', { color: 0x2a2624, roughness: 0.35, vertexColors: true }),
  steel: () => pbr('keratin', { color: 0x55585c, roughness: 0.45, metalness: 0.7, vertexColors: true, side: THREE.DoubleSide }),
  shell: () => pbr('stone', { color: 0xc8c0b0, roughness: 0.8, vertexColors: true }),
  crystal: () => new THREE.MeshStandardMaterial({ color: 0x1c2a1e, roughness: 0.25, metalness: 0.3, emissive: 0x50ff40, emissiveMap: TEX.ice_a, emissiveIntensity: 0.7, normalMap: TEX.ice_n, flatShading: true, vertexColors: true }),
};
const matCache = new Map<string, THREE.Material>();
const built = new Map<string, { bone: string; mat: string; g: THREE.BufferGeometry }[]>();

function build(rig: Rig, list: Growth[]) {
  const H = rig.def.height; const groups = new Map<string, { bone: string; mat: string; gs: THREE.BufferGeometry[] }>(); seed = 7;
  for (const G of list) {
    const bn = THREE.PropertyBinding.sanitizeNodeName(rig.def.bones[G.bone] ?? G.bone); const f = rig.data.frames.get(bn); if (!f) { console.warn('growth bone', G.bone); continue; }
    const base = new THREE.Vector3().setFromMatrixPosition(f).divideScalar(H); if (G.off) base.add(new THREE.Vector3(...G.off));
    const dir = new THREE.Vector3(...G.dir).normalize(); const mat = G.mat ?? ({ horn: 'bone', plate: 'hide', sac: 'flesh', quills: 'dark', shard: 'crystal', collar: 'steel', crust: 'shell' } as const)[G.kind];
    const key = bn + '|' + mat; if (!groups.has(key)) groups.set(key, { bone: bn, mat, gs: [] });
    const n = G.n ?? (G.kind === 'quills' ? 7 : G.kind === 'crust' ? 14 : G.kind === 'sac' || G.kind === 'shard' ? 4 : 1);
    for (let i = 0; i < n; i++) {
      const sp = G.spread ?? G.r * 2.5; const jit = i === 0 ? new THREE.Vector3() : new THREE.Vector3(R() - 0.5, R() - 0.5, R() - 0.5).multiplyScalar(sp * 2);
      const k = i === 0 ? 1 : 0.45 + R() * 0.45; const len = G.len * H * k, r = G.r * H * k, s = R() * 10;
      let g: THREE.BufferGeometry; let at: THREE.Vector3;
      const up = dir.clone().add(new THREE.Vector3(...(G.lean ?? [0, 0, 0]))).add(jit.clone().multiplyScalar(G.kind === 'quills' || G.kind === 'shard' ? 6 : 1)).normalize();
      if (G.kind === 'collar') { g = collar(r, len); at = base.clone(); }
      else {
        at = surface(rig.data.cloud, base.clone().add(jit), dir);
        g = G.kind === 'crust' ? horn(len, r, 0, 1, 0.3, s).scale(1, 0.6, 1) : G.kind === 'horn' || G.kind === 'quills' ? horn(len, r, G.bend ?? 0.3, 1, 0.12, s) : G.kind === 'plate' ? plate(len, r, s) : G.kind === 'sac' ? sac(r, s) : horn(len, r, 0.05, 0.8, 0.3, s);
      }
      // orient +Y along `up`, +Z toward the back
      const back = new THREE.Vector3(0, 0, 1); if (Math.abs(up.z) > 0.9) back.set(0, -1, 0);
      const x = new THREE.Vector3().crossVectors(up, back).normalize(), z = new THREE.Vector3().crossVectors(x, up);
      const m = new THREE.Matrix4().makeBasis(x, up, z).setPosition(at.multiplyScalar(H));
      if (g.index) g = g.toNonIndexed();
      groups.get(key)!.gs.push(g.applyMatrix4(m));
    }
  }
  return [...groups.values()].map((q) => ({ bone: q.bone, mat: q.mat, g: mergeGeometries(q.gs) }));
}

export function dress(rig: Rig, def: { file: string; growths?: Growth[] }) {
  if (!def.growths?.length || !TEX.keratin_a) return;
  let b = built.get(def.file); if (!b) built.set(def.file, (b = build(rig, def.growths)));
  for (const q of b) {
    let m = matCache.get(q.mat); if (!m) matCache.set(q.mat, (m = MATS[q.mat]()));
    const mesh = new THREE.Mesh(q.g, m); mesh.castShadow = true; mesh.receiveShadow = true; mesh.userData.growth = true; mesh.frustumCulled = false;
    rig.attach(q.bone, mesh);
  }
}
