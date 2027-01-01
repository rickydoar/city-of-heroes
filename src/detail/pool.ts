import * as THREE from 'three';
import type { DetailMaterial } from './material';

/** A fixed pool of instances drawn from a shared set of geometries. */
export interface Pool {
  n: number; readonly cap: number; readonly draws: number;
  reset(): void;
  /** Append an instance; `d` holds 12 floats of per-instance look at `o`. Returns false when full. */
  add(geo: number, m: ArrayLike<number>, d: Float32Array, o: number): boolean;
  commit(): void;
  dispose(): void;
}

export const LOOK = 12;

/** Every geometry in one multi-draw call. Per-instance look data lives in a float texture, three texels each. */
class BatchPool implements Pool {
  n = 0;
  private mesh: THREE.BatchedMesh;
  private ids: number[];
  private mat: Float32Array; private matTex: THREE.DataTexture;
  private look: Float32Array; private tex: THREE.DataTexture;
  private material: THREE.Material;
  private used = 0; private made = 0;
  private cur: Int32Array;

  constructor(geos: THREE.BufferGeometry[], M: DetailMaterial, public cap: number, shadow: boolean, name: string) {
    const w = 1023, rows = Math.ceil((cap * 3) / w);
    this.look = new Float32Array(w * rows * 4);
    this.tex = new THREE.DataTexture(this.look, w, rows, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true;
    this.material = M.make(this.tex);
    let nv = 0, ni = 0;
    for (const g of geos) { nv += g.attributes.position.count; ni += g.index!.count; }
    const mesh = (this.mesh = new THREE.BatchedMesh(cap, nv, ni, this.material));
    this.ids = geos.map((g) => mesh.addGeometry(g));
    mesh.perObjectFrustumCulled = false; mesh.sortObjects = false; mesh.frustumCulled = false;
    mesh.matrixAutoUpdate = false; mesh.castShadow = shadow; mesh.receiveShadow = true; mesh.name = 'detail:' + name;
    mesh.raycast = () => {};
    mesh.visible = false;
    this.matTex = (mesh as any)._matricesTexture; this.mat = this.matTex.image.data as Float32Array;
    this.cur = new Int32Array(cap).fill(-1);
  }
  get object() { return this.mesh; }
  get draws() { return this.n ? 1 : 0; }
  reset() { this.n = 0; }
  add(geo: number, m: ArrayLike<number>, d: Float32Array, o: number) {
    if (this.n >= this.cap) return false;
    const i = this.n++;
    if (i >= this.made) { this.mesh.addInstance(this.ids[geo]); this.made++; this.cur[i] = geo; }
    else {
      if (this.cur[i] !== geo) { this.mesh.setGeometryIdAt(i, this.ids[geo]); this.cur[i] = geo; }
      if (i >= this.used) this.mesh.setVisibleAt(i, true);
    }
    const M = this.mat, b = i * 16;
    for (let k = 0; k < 16; k++) M[b + k] = m[k];
    const L = this.look, c = i * LOOK;
    for (let k = 0; k < LOOK; k++) L[c + k] = d[o + k];
    return true;
  }
  commit() {
    for (let i = this.n; i < this.used; i++) this.mesh.setVisibleAt(i, false);
    this.used = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) { this.matTex.needsUpdate = true; this.tex.needsUpdate = true; }
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.dispose(); this.tex.dispose(); this.material.dispose(); }
}

/** Fallback without multi-draw: one InstancedMesh per geometry. */
class InstPool implements Pool {
  n = 0;
  group = new THREE.Group();
  private subs: ({ mesh: THREE.InstancedMesh; attrs: THREE.InstancedBufferAttribute[]; n: number } | undefined)[] = [];
  private material: THREE.Material;
  constructor(private geos: THREE.BufferGeometry[], M: DetailMaterial, public cap: number, private shadow: boolean, name: string) {
    this.material = M.make(null); this.group.name = 'detail:' + name;
  }
  get object() { return this.group; }
  get draws() { return this.subs.reduce((s, p) => s + (p && p.n ? 1 : 0), 0); }
  reset() { this.n = 0; for (const p of this.subs) if (p) p.n = 0; }
  private sub(geo: number, cap: number) {
    const src = this.geos[geo], g = new THREE.BufferGeometry();
    g.index = src.index;
    for (const k in src.attributes) g.setAttribute(k, src.attributes[k]);
    const mesh = new THREE.InstancedMesh(g, this.material, cap);
    const attrs = ['iA', 'iB', 'iC'].map((k) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4); g.setAttribute(k, a); return a; });
    mesh.frustumCulled = false; mesh.castShadow = this.shadow; mesh.receiveShadow = true; mesh.raycast = () => {};
    this.group.add(mesh);
    const old = this.subs[geo];
    const s = { mesh, attrs: [mesh.instanceMatrix, ...attrs], n: 0 };
    if (old) { s.attrs.forEach((a, i) => (a.array as Float32Array).set(old.attrs[i].array as Float32Array)); s.n = old.n; old.mesh.removeFromParent(); old.mesh.dispose(); }
    return (this.subs[geo] = s);
  }
  add(geo: number, m: ArrayLike<number>, d: Float32Array, o: number) {
    if (this.n >= this.cap) return false;
    let s = this.subs[geo] ?? this.sub(geo, 64);
    if (s.n >= s.attrs[0].count) s = this.sub(geo, s.n * 2);
    const i = s.n++; this.n++;
    (s.attrs[0].array as Float32Array).set(m, i * 16);
    for (let k = 0; k < 3; k++) (s.attrs[k + 1].array as Float32Array).set(d.subarray(o + k * 4, o + k * 4 + 4), i * 4);
    return true;
  }
  commit() {
    for (const s of this.subs) if (s) {
      s.mesh.count = s.n; s.mesh.visible = s.n > 0;
      if (s.n) for (const a of s.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, s.n * a.itemSize); a.needsUpdate = true; }
    }
  }
  dispose() { for (const s of this.subs) s?.mesh.dispose(); this.group.removeFromParent(); this.material.dispose(); }
}

export function makePool(root: THREE.Object3D, batched: boolean, geos: THREE.BufferGeometry[], M: DetailMaterial, cap: number, shadow: boolean, name: string): Pool {
  const p = batched ? new BatchPool(geos, M, cap, shadow, name) : new InstPool(geos, M, cap, shadow, name);
  root.add(p.object);
  return p;
}
