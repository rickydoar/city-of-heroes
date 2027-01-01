import * as THREE from 'three';
import type { Rig } from './scene';

const qa = new THREE.Quaternion(), qb = new THREE.Quaternion(), qc = new THREE.Quaternion();
const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();
const DOWN = new THREE.Vector3(0, -1, 0);

/** Drives a Mixamo skeleton from the harness's hidden procedural rig. Build while the skeleton is in T-pose. */
export function makePoser(root: THREE.Object3D, bones: Record<string, THREE.Object3D>, rig: Rig) {
  root.updateMatrixWorld(true);
  const inv = root.getWorldQuaternion(new THREE.Quaternion()).invert();
  const rel = (o: THREE.Object3D, out: THREE.Quaternion) => o.getWorldQuaternion(out).premultiply(inv);
  const list = Object.values(bones);
  const rest = list.map((b) => ({ b, q: b.quaternion.clone(), p: b.position.clone() }));
  const restRel = new Map(list.map((b) => [b, rel(b, new THREE.Quaternion())]));
  const restDir = new Map<THREE.Object3D, THREE.Vector3>();
  const pairs: [string, string, THREE.Object3D][] = [
    ['LeftArm', 'LeftForeArm', rig.L.arm.a], ['LeftForeArm', 'LeftHand', rig.L.arm.b],
    ['RightArm', 'RightForeArm', rig.R.arm.a], ['RightForeArm', 'RightHand', rig.R.arm.b],
    ['LeftUpLeg', 'LeftLeg', rig.L.leg.a], ['LeftLeg', 'LeftFoot', rig.L.leg.b],
    ['RightUpLeg', 'RightLeg', rig.R.leg.a], ['RightLeg', 'RightFoot', rig.R.leg.b],
  ];
  for (const [a, b] of pairs) restDir.set(bones[a], bones[b].getWorldPosition(va).sub(bones[a].getWorldPosition(vb)).normalize().applyQuaternion(inv).clone());
  const rootQ = new THREE.Quaternion(), rootInv = new THREE.Quaternion();
  const setWorld = (b: THREE.Object3D, q: THREE.Quaternion) => { b.parent!.getWorldQuaternion(qc).invert(); b.quaternion.copy(qc.multiply(q)); b.updateMatrixWorld(true); };
  const local = (o: THREE.Object3D, out: THREE.Quaternion) => o.getWorldQuaternion(out).premultiply(rootInv);
  const follow = (n: string, src: THREE.Object3D, k = 1) => {
    const b = bones[n]; local(src, qa); if (k < 1) qa.slerp(local(rig.hips, qb), 1 - k);
    setWorld(b, qa.multiply(restRel.get(b)!).premultiply(rootQ));
  };
  const saved = list.map((b) => ({ b, q: b.quaternion.clone(), p: b.position.clone() }));
  let posed = false;
  return {
    /** Put back the mixer's pose before the mixer runs again. */
    restore() { if (!posed) return; posed = false; for (const r of saved) { r.b.quaternion.copy(r.q); r.b.position.copy(r.p); } },
    apply() {
      for (const r of saved) { r.q.copy(r.b.quaternion); r.p.copy(r.b.position); }
      posed = true;
      for (const r of rest) { r.b.quaternion.copy(r.q); r.b.position.copy(r.p); }
      root.updateMatrixWorld(true);
      root.getWorldQuaternion(rootQ); rootInv.copy(rootQ).invert();
      const hips = bones.Hips;
      rig.hips.getWorldPosition(va); va.y += 0.1 * root.scale.y;
      hips.position.copy(hips.parent!.worldToLocal(va));
      follow('Hips', rig.hips); follow('Spine', rig.torso, 0.4); follow('Spine1', rig.torso, 0.75); follow('Spine2', rig.torso); follow('Head', rig.head);
      for (const [a, , src] of pairs) {
        const b = bones[a];
        vc.copy(DOWN).applyQuaternion(local(src, qa));
        qb.setFromUnitVectors(restDir.get(b)!, vc).multiply(restRel.get(b)!).premultiply(rootQ);
        setWorld(b, qb);
      }
    },
  };
}
