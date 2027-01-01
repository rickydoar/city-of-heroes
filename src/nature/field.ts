import * as THREE from 'three';
import type { TreeModel } from './geometry';
import { IMP_STRIDE, type Impostors } from './impostors';
import type { SharedUniforms } from './materials';
import { CELL, type Cell, type Placement, type Tree } from './placement';
import { LOD_IMPOSTOR, LOD_MID, LOD_NEAR, UPDATE_STEP, lerp, smooth, type QualityPreset } from './util';

/** One growable instanced draw of a shared geometry. */
export class Batch {
  mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; buf!: THREE.InstancedInterleavedBuffer; data!: Float32Array; count = 0;
  constructor(src: THREE.BufferGeometry, mat: THREE.Material, depth: THREE.Material | null, public cap: number, private names = ['iPlace', 'iScale', 'iTint', 'iFx']) {
    this.geo = new THREE.InstancedBufferGeometry();
    for (const k in src.attributes) this.geo.setAttribute(k, src.attributes[k]);
    this.geo.setIndex(src.index);
    this.alloc(cap);
    this.mesh = new THREE.Mesh(this.geo, mat);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = !!depth; this.mesh.receiveShadow = true;
    if (depth) this.mesh.customDepthMaterial = depth;
    this.mesh.visible = false;
    this.mesh.matrixAutoUpdate = false;
  }
  get stride() { return this.names.length * 4; }
  private alloc(cap: number) {
    this.cap = cap;
    const d = new Float32Array(cap * this.stride);
    if (this.data) d.set(this.data);
    this.data = d;
    this.buf = new THREE.InstancedInterleavedBuffer(d, this.stride);
    this.names.forEach((n, k) => this.geo.setAttribute(n, new THREE.InterleavedBufferAttribute(this.buf, 4, k * 4)));
  }
  slot() {
    if (this.count >= this.cap) this.alloc(this.cap * 2);
    return this.count++ * this.stride;
  }
  commit() {
    this.geo.instanceCount = this.count;
    this.mesh.visible = this.count > 0;
    if (this.count) { this.buf.clearUpdateRanges(); this.buf.addUpdateRange(0, this.count * this.stride); this.buf.needsUpdate = true; }
  }
  dispose() { this.geo.dispose(); }
}

export class Field {
  group = new THREE.Group();
  batches: Batch[][];
  private last = new THREE.Vector3(Infinity, 0, 0);
  private lastDir = new THREE.Vector3();
  private queue: { cx: number; cz: number; d: number }[] = [];
  private queueAt = new THREE.Vector3(Infinity, 0, 0);
  dirty = true;
  shaking = new Set<Tree>();
  stats = { near: 0, mid: 0, far: 0, cells: 0, pending: 0 };
  private cand: { t: Tree; d: number }[] = [];
  private frustum = new THREE.Frustum();
  private pm = new THREE.Matrix4();
  private sphere = new THREE.Sphere();
  private sinceBuild = 0;

  constructor(private models: TreeModel[], private place: Placement, mats: { mat: THREE.Material; depth: THREE.Material }, private imp: Impostors, private u: SharedUniforms, private q: QualityPreset) {
    this.group.name = 'nature';
    this.batches = models.map((m) => m.lods.map((g, l) => {
      const b = new Batch(g, mats.mat, mats.depth, l ? 32 : 8);
      b.mesh.name = `nature-${m.name}-lod${l}`;
      this.group.add(b.mesh);
      return b;
    }));
    this.group.add(imp.mesh, imp.shadowMesh);
  }

  private enqueue(cam: THREE.Vector3) {
    this.queue = [];
    const R = this.q.far, n = Math.ceil(R / CELL);
    const cx = Math.floor(cam.x / CELL), cz = Math.floor(cam.z / CELL);
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      if (this.place.get(cx + i, cz + j)) continue;
      const d = Math.hypot((cx + i + 0.5) * CELL - cam.x, (cz + j + 0.5) * CELL - cam.z);
      if (d < R + CELL) this.queue.push({ cx: cx + i, cz: cz + j, d });
    }
    this.queue.sort((a, b) => b.d - a.d);
    this.queueAt.copy(cam);
  }

  /** Builds cells around `p` synchronously. */
  warm(p: THREE.Vector3, r: number) {
    this.enqueue(p);
    while (this.queue.length && this.queue[this.queue.length - 1].d < r) { const c = this.queue.pop()!; this.place.build(c.cx, c.cz); }
    this.dirty = true;
  }

  private cp = new THREE.Vector3();
  update(dt: number, camera: THREE.Camera, ground: number, budgetMs = 2.5) {
    const cam = camera.getWorldPosition(this.cp);
    this.u.uView.value.copy(cam);
    if (Math.hypot(cam.x - this.queueAt.x, cam.z - this.queueAt.z) > CELL * 1.5) this.enqueue(cam);
    this.sinceBuild += dt;
    if (this.queue.length) {
      const t0 = performance.now();
      let urgent = false;
      while (this.queue.length && performance.now() - t0 < budgetMs) {
        const c = this.queue.pop()!;
        this.place.build(c.cx, c.cz);
        if (c.d < 400) urgent = true;
      }
      if (urgent || !this.queue.length || this.sinceBuild > 0.4) this.dirty = true;
    }
    const alt = cam.y - ground;
    const cut = lerp(this.q.farLow, this.q.far, smooth(40, 160, alt));
    this.u.uCutoff.value.x = cut;

    let shakeDirty = false;
    for (const t of this.shaking) { t.shake = Math.max(0, t.shake - dt * 0.8); if (t.shake === 0) this.shaking.delete(t); shakeDirty = true; }

    const dir = camera.getWorldDirection(this.dir);
    const moved = cam.distanceTo(this.last) > UPDATE_STEP * this.q.lodScale;
    if (this.dirty || moved || dir.dot(this.lastDir) < 0.97) {
      this.last.copy(cam); this.lastDir.copy(dir); this.dirty = false; this.sinceBuild = 0;
      this.rebuild(camera, cut);
    } else if (shakeDirty) this.rebuildNear();
  }
  private dir = new THREE.Vector3();
  nearList: { t: Tree; l: number }[] = [];
  onRebuild?: () => void;

  private write(a: Float32Array, o: number, t: Tree) {
    a[o] = t.x; a[o + 1] = t.y; a[o + 2] = t.z; a[o + 3] = t.yaw;
    a[o + 4] = t.sx; a[o + 5] = t.sy; a[o + 6] = t.sz; a[o + 7] = t.rnd;
    a[o + 8] = t.tint[0]; a[o + 9] = t.tint[1]; a[o + 10] = t.tint[2]; a[o + 11] = t.model;
  }
  private rebuildNear() {
    for (const b of this.batches) { b[0].count = 0; b[1].count = 0; }
    for (const { t, l } of this.nearList) {
      if (t.state) continue;
      const b = this.batches[t.model][l], o = b.slot();
      this.write(b.data, o, t);
      b.data[o + 12] = t.shake; b.data[o + 13] = b.data[o + 14] = b.data[o + 15] = 0;
    }
    for (const b of this.batches) { b[0].commit(); b[1].commit(); }
  }

  private rebuild(camera: THREE.Camera, cut: number) {
    const cam = this.cp, q = this.q, ls = q.lodScale;
    camera.updateMatrixWorld();
    this.pm.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
    this.frustum.setFromProjectionMatrix(this.pm);
    const ia = this.imp.buffer.array as Float32Array, sa = this.imp.shadowBuffer.array as Float32Array;
    const scap = sa.length / IMP_STRIDE;
    let ni = 0, ns = 0;
    const midR = LOD_MID * ls, impR = LOD_IMPOSTOR * ls, nearR = LOD_NEAR * ls;
    this.cand.length = 0;
    const n = Math.ceil(cut / CELL) + 1, ccx = Math.floor(cam.x / CELL), ccz = Math.floor(cam.z / CELL);
    const cells: { c: Cell; d: number }[] = [];
    for (let j = -n; j <= n; j++) for (let i = -n; i <= n; i++) {
      const c = this.place.get(ccx + i, ccz + j);
      if (!c) continue;
      const d = Math.hypot((c.cx + 0.5) * CELL - cam.x, (c.cz + 0.5) * CELL - cam.z);
      if (d < cut + CELL) cells.push({ c, d });
    }
    cells.sort((a, b) => a.d - b.d);
    let shrubBudget = 2;
    for (const { c, d } of cells) {
      if (d < q.shrubRadius + CELL && (c.shrubs || shrubBudget-- > 0 || this.forceShrubs)) {
        for (const t of this.place.buildShrubs(c)) {
          if (t.state) continue;
          const dist = Math.hypot(t.x - cam.x, t.y - cam.y, t.z - cam.z);
          if (dist < q.shrubRadius) this.cand.push({ t, d: dist });
        }
      } else if (d < q.shrubRadius + CELL) this.dirty = true;
      if (!c.trees.length) continue;
      this.sphere.center.set((c.cx + 0.5) * CELL, (c.minY + c.maxY) / 2, (c.cz + 0.5) * CELL);
      this.sphere.radius = CELL * 0.75 + (c.maxY - c.minY) / 2 + 60;
      const vis = this.frustum.intersectsSphere(this.sphere);
      if (!vis && d > Math.max(q.impostorShadows, midR) + CELL) continue;
      for (const t of c.trees) {
        if (t.state || t.shrub) continue;
        const M = this.models[t.model];
        const dx = t.x - cam.x, dy = t.y + M.height * t.sy * 0.5 - cam.y, dz = t.z - cam.z;
        const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
        if (dist < midR) this.cand.push({ t, d: dist });
        if (dist >= impR && dist < cut) {
          if (vis && ni < q.maxImpostors) this.write(ia, ni++ * IMP_STRIDE, t);
          if (dist < q.impostorShadows && ns < scap) this.write(sa, ns++ * IMP_STRIDE, t);
        }
      }
    }
    this.forceShrubs = false;
    this.cand.sort((a, b) => a.d - b.d);
    this.nearList.length = 0;
    let nn = 0, nm = 0, nsh = 0;
    for (const { t, d } of this.cand) {
      if (t.shrub) {
        if (nsh++ > q.maxMid * 1.5) continue;
        this.nearList.push({ t, l: d < nearR * this.u.uModelLod.value[t.model] ? 0 : 1 });
      } else if (d < nearR && nn < q.maxNear) { nn++; this.nearList.push({ t, l: 0 }); }
      else if (nm < q.maxMid) { nm++; this.nearList.push({ t, l: 1 }); }
    }
    this.rebuildNear();
    this.onRebuild?.();
    this.imp.setCount(ni, ns);
    this.stats = { near: nn, mid: nm, far: ni, cells: this.place.cells.size, pending: this.queue.length };
  }
  forceShrubs = true;

  /** Trees and shrubs within r of p. */
  query(p: THREE.Vector3, r: number, out: Tree[] = []) {
    const e = r + 12;
    for (let cz = Math.floor((p.z - e) / CELL); cz <= Math.floor((p.z + e) / CELL); cz++)
      for (let cx = Math.floor((p.x - e) / CELL); cx <= Math.floor((p.x + e) / CELL); cx++) {
        const c = this.place.get(cx, cz);
        if (!c) continue;
        for (const t of c.trees) if (!t.shrub && Math.hypot(t.x - p.x, t.z - p.z) < e) out.push(t);
        if (c.shrubs) for (const t of c.shrubs) if (Math.hypot(t.x - p.x, t.z - p.z) < e) out.push(t);
      }
    return out;
  }

  dispose() { for (const b of this.batches) for (const x of b) x.dispose(); }
}
