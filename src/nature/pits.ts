import * as THREE from 'three';
import type { TreeModel } from './geometry';
import type { Tree } from './placement';
import { assetUrl } from './util';

/** Soil beds under kerbside trees and soft contact shade under every nearby crown. */
export class Grounding {
  group = new THREE.Group();
  private pits: THREE.InstancedMesh; private shade: THREE.InstancedMesh;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private p = new THREE.Vector3(); private s = new THREE.Vector3();
  constructor(private models: TreeModel[], cap = 600) {
    const soil = new THREE.TextureLoader().load(assetUrl('soil.webp'));
    soil.colorSpace = THREE.SRGBColorSpace;
    const g = new THREE.CylinderGeometry(1, 1.15, 0.4, 12).translate(0, -0.17, 0);
    const pos = g.attributes.position, uv = g.attributes.uv;
    for (let i = 0; i < pos.count; i++) uv.setXY(i, pos.getX(i) * 0.5 + 0.5, pos.getZ(i) * 0.5 + 0.5 + pos.getY(i));
    this.pits = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ map: soil, color: 0xb0a498, roughness: 1 }), cap);
    this.pits.receiveShadow = true;

    const S = 64, d = new Uint8Array(S * S * 4);
    for (let j = 0; j < S; j++) for (let i = 0; i < S; i++) {
      const r = Math.hypot((i + 0.5) / S * 2 - 1, (j + 0.5) / S * 2 - 1), a = Math.max(0, 1 - r);
      d[(j * S + i) * 4 + 3] = 255 * a * a * (3 - 2 * a);
    }
    const t = new THREE.DataTexture(d, S, S); t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true;
    const sm = new THREE.MeshBasicMaterial({ map: t, color: 0x000000, transparent: true, opacity: 0.4, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
    this.shade = new THREE.InstancedMesh(new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2), sm, cap);
    this.shade.userData.fogged = true; this.shade.renderOrder = 1;
    for (const o of [this.pits, this.shade]) { o.frustumCulled = false; o.count = 0; this.group.add(o); }
  }
  fill(list: { t: Tree }[]) {
    let a = 0, b = 0;
    const cap = this.pits.instanceMatrix.count;
    for (const { t } of list) {
      if (t.state) continue;
      const M = this.models[t.model];
      if (t.pit && a < cap) {
        const r = Math.max(0.6, M.trunkR * t.sx * 2.1);
        this.pits.setMatrixAt(a++, this.m.compose(this.p.set(t.x, t.y + (t.pit === 2 ? 0.16 : 0), t.z), this.q.setFromAxisAngle(UP, t.yaw), this.s.set(r, 1, r)));
      }
      if (b < cap) {
        const r = t.shrub ? M.radius * t.sx * 1.3 : Math.max(1.5, M.radius * t.sx * 0.9);
        this.shade.setMatrixAt(b++, this.m.compose(this.p.set(t.x, t.y + (t.pit ? 0.22 : 0.12), t.z), this.q.identity(), this.s.set(r, 1, r)));
      }
    }
    this.pits.count = a; this.shade.count = b;
    this.pits.instanceMatrix.needsUpdate = this.shade.instanceMatrix.needsUpdate = true;
  }
  dispose() { for (const o of [this.pits, this.shade]) { o.geometry.dispose(); const m = o.material as THREE.MeshBasicMaterial; m.map?.dispose(); m.dispose(); } }
}
const UP = new THREE.Vector3(0, 1, 0);
