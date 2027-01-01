import * as THREE from 'three';
import { FieldUniforms } from './field';
import { depthMaterial, facadeMaterial, surfaceMaterial, type Shared } from './materials';

interface Src { geo: THREE.BufferGeometry; mat: THREE.Material | THREE.Material[]; local: THREE.Matrix4; cast: boolean; recv: boolean }

/** The extracted meshes of one building, re-expressed in the building frame. */
export class ShellSource {
  parts: Src[] = [];
  top = 0;
  constructor(root: THREE.Object3D, toLocal: THREE.Matrix4) {
    root.updateMatrixWorld(true);
    const box = new THREE.Box3();
    root.traverse((o) => {
      const m = o as THREE.Mesh;
      if (!m.isMesh || !m.geometry?.attributes.position) return;
      if ((m as THREE.InstancedMesh).isInstancedMesh || (m as any).isBatchedMesh || (m as THREE.SkinnedMesh).isSkinnedMesh) return;
      const local = new THREE.Matrix4().multiplyMatrices(toLocal, m.matrixWorld);
      this.parts.push({ geo: m.geometry, mat: m.material, local, cast: m.castShadow, recv: m.receiveShadow });
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(local));
    });
    this.top = box.isEmpty() ? 0 : box.max.y;
  }
  get empty() { return this.parts.length === 0; }
  dispose() { for (const p of this.parts) p.geo.dispose(); this.parts = []; }
}

const I = new THREE.Matrix4();

/** One drawn copy of a building (or a piece of it) with its own cut uniforms. */
export class Shell {
  /** Children live in the building frame. */
  group = new THREE.Group();
  core: FieldUniforms;
  private mats: THREE.Material[] = [];
  innerMat: THREE.Material;
  innerDepth: THREE.Material;
  breachMat: THREE.Material;
  breachDepth: THREE.Material;
  private breachU: FieldUniforms;

  constructor(src: ShellSource, public u: FieldUniforms, sh: Shared, private shadows: boolean) {
    this.core = u.derive(1);
    // Breach geometry is already trimmed on the CPU; only the piece clip planes apply.
    this.breachU = u.derive(0);
    this.breachU.u = { ...this.breachU.u, dxN: { value: 0 }, dxBound: { value: new THREE.Vector4(0, 0, 0, -1) }, dxClip: { value: new THREE.Vector4(-1e5, 1e5, 1, 0) }, dxKeepB: { value: new THREE.Vector4(0, 0, 0, -1) } };
    const cache = new Map<string, { m: THREE.Material | THREE.Material[]; d: THREE.Material }>();
    for (const p of src.parts) {
      const key = (Array.isArray(p.mat) ? p.mat.map((m) => m.uuid).join() : p.mat.uuid) + p.local.elements.map((e) => e.toFixed(3)).join();
      let c = cache.get(key);
      if (!c) {
        const one = (m: THREE.Material) => { const f = facadeMaterial(m, u, p.local, sh); this.mats.push(f); return f; };
        const d = depthMaterial(u, p.local); this.mats.push(d);
        c = { m: Array.isArray(p.mat) ? p.mat.map(one) : one(p.mat), d };
        cache.set(key, c);
      }
      const mesh = new THREE.Mesh(p.geo, c.m);
      mesh.matrixAutoUpdate = false; mesh.matrix.copy(p.local);
      mesh.castShadow = p.cast && shadows; mesh.receiveShadow = p.recv;
      mesh.customDepthMaterial = c.d;
      this.group.add(mesh);
    }
    this.innerMat = surfaceMaterial(sh, { field: this.core, toLocal: I, interior: true });
    this.innerDepth = depthMaterial(this.core, I);
    this.breachMat = surfaceMaterial(sh, { field: this.breachU, toLocal: I, side: THREE.DoubleSide, fill: 0.55 });
    this.breachDepth = depthMaterial(this.breachU, I);
    this.mats.push(this.innerMat, this.innerDepth, this.breachMat, this.breachDepth);
  }

  addInner(g: THREE.BufferGeometry) {
    const m = new THREE.Mesh(g, this.innerMat);
    m.castShadow = this.shadows; m.receiveShadow = true; m.customDepthMaterial = this.innerDepth;
    this.group.add(m); return m;
  }
  addBreach(g: THREE.BufferGeometry) {
    const m = new THREE.Mesh(g, this.breachMat);
    m.castShadow = false; m.receiveShadow = true; m.customDepthMaterial = this.breachDepth;
    this.group.add(m); return m;
  }
  setClip(lo: number, hi: number, breach = true) {
    this.u.u.dxClip.value.x = lo; this.u.u.dxClip.value.y = hi;
    if (breach) { this.breachU.u.dxClip.value.set(lo, hi, this.u.u.dxClip.value.z, 0); }
  }
  sync(time: number, crush = this.u.u.dxMisc.value.x, char = this.u.u.dxMisc.value.w) {
    for (const f of [this.u, this.core, this.breachU]) { const v = f.u.dxMisc.value; v.x = crush; v.y = time; v.w = char; }
  }
  dispose() { this.group.removeFromParent(); for (const m of this.mats) m.dispose(); }
}
