import * as THREE from 'three';
import type { HeroModel } from './model';

/** Animated channels; order matches dev/hero/tools/skel.py. */
export const CH = [
  'hips', 'spine', 'chest', 'upper', 'neck', 'head',
  'clavL', 'armL', 'foreL', 'handL', 'clavR', 'armR', 'foreR', 'handR',
  'thighL', 'shinL', 'footL', 'toeL', 'thighR', 'shinR', 'footR', 'toeR',
] as const;
export type Ch = (typeof CH)[number];
export const CI = Object.fromEntries(CH.map((c, i) => [c, i])) as Record<Ch, number>;
const BONE: Record<Ch, string> = {
  hips: 'pelvis', spine: 'spine_01', chest: 'spine_02', upper: 'spine_03', neck: 'neck_01', head: 'head',
  clavL: 'clavicle_l', armL: 'upperarm_l', foreL: 'lowerarm_l', handL: 'hand_l',
  clavR: 'clavicle_r', armR: 'upperarm_r', foreR: 'lowerarm_r', handR: 'hand_r',
  thighL: 'thigh_l', shinL: 'calf_l', footL: 'foot_l', toeL: 'ball_l',
  thighR: 'thigh_r', shinR: 'calf_r', footR: 'foot_r', toeR: 'ball_r',
};
export const NCH: number = CH.length;
export const ARM = [CI.armL, CI.armR], FORE = [CI.foreL, CI.foreR], HAND = [CI.handL, CI.handR], CLAV = [CI.clavL, CI.clavR];
export const THIGH = [CI.thighL, CI.thighR], SHIN = [CI.shinL, CI.shinR], FOOT = [CI.footL, CI.footR], TOE = [CI.toeL, CI.toeR];
export const SPINE = [CI.spine, CI.chest, CI.upper];
export const IS_LOWER = CH.map((_, i) => i === 0 || i >= CI.thighL);

/** Scalar layout. */
const B = NCH * 4;
export const S = { px: B, py: B + 1, pz: B + 2, fistL: B + 3, fistR: B + 4, spread: B + 5, glow: B + 6, ikL: B + 7, ikR: B + 13, hkL: B + 19, hkR: B + 23 };
export const POSE_N = B + 27;
export const IKO = [S.ikL, S.ikR], HKO = [S.hkL, S.hkR], FIST = [S.fistL, S.fistR];
/** Pose: 22 local canonical quaternions, hip offset, scalars, foot IK [x,y,z,yaw,heel,w], hand IK [x,y,z,w] in chest space. */
export type Pose = Float32Array;
export function newPose(): Pose { const p = new Float32Array(POSE_N); for (let i = 0; i < NCH; i++) p[i * 4 + 3] = 1; p[S.fistL] = p[S.fistR] = 0.3; return p; }

export const D2R = Math.PI / 180;
const X = new THREE.Vector3(1, 0, 0), Y = new THREE.Vector3(0, 1, 0);
const _e = new THREE.Euler(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion();

// ---------- pose math ----------
export function nlerp(out: Pose, a: Pose, b: Pose, i: number, t: number) {
  const o = i * 4;
  const ax = a[o], ay = a[o + 1], az = a[o + 2], aw = a[o + 3];
  let bx = b[o], by = b[o + 1], bz = b[o + 2], bw = b[o + 3];
  if (ax * bx + ay * by + az * bz + aw * bw < 0) { bx = -bx; by = -by; bz = -bz; bw = -bw; }
  const x = ax + (bx - ax) * t, y = ay + (by - ay) * t, z = az + (bz - az) * t, w = aw + (bw - aw) * t;
  const l = 1 / (Math.hypot(x, y, z, w) || 1);
  out[o] = x * l; out[o + 1] = y * l; out[o + 2] = z * l; out[o + 3] = w * l;
}
function mixIK(out: Pose, a: Pose, b: Pose, o: number, n: number, t: number) {
  const wa = a[o + n], wb = b[o + n];
  const k = wa > 0.001 && wb > 0.001 ? t : wa > 0.001 ? 0 : 1;
  for (let i = 0; i < n; i++) out[o + i] = a[o + i] + (b[o + i] - a[o + i]) * k;
  out[o + n] = wa + (wb - wa) * t;
}
/** Layer b over a with weight w; `lower` scales b's influence on hips and legs. */
export function mixPose(out: Pose, a: Pose, b: Pose, w: number, lower = 1) {
  if (w <= 0) { if (out !== a) out.set(a); return out; }
  const kl = w * lower;
  let carryYaw = 0;
  if (lower < 1) { // fold some of the action's hip twist into the spine
    _q.fromArray(b, 0); _e.setFromQuaternion(_q, 'YXZ'); carryYaw = _e.y * (1 - lower) * w * 0.5;
  }
  for (let i = 0; i < NCH; i++) nlerp(out, a, b, i, IS_LOWER[i] ? kl : i === CI.spine ? w * (0.6 + 0.4 * lower) : w);
  for (let i = S.px; i < S.ikL; i++) out[i] = a[i] + (b[i] - a[i]) * (i <= S.pz ? kl : w);
  mixIK(out, a, b, S.ikL, 5, kl); mixIK(out, a, b, S.ikR, 5, kl);
  mixIK(out, a, b, S.hkL, 3, w); mixIK(out, a, b, S.hkR, 3, w);
  if (carryYaw) { _q2.setFromAxisAngle(Y, carryYaw * 0.5); preRot(out, CI.chest, _q2); preRot(out, CI.upper, _q2); }
  return out;
}
export function getQ(p: Pose, i: number, q: THREE.Quaternion) { return q.fromArray(p, i * 4); }
export function setQ(p: Pose, i: number, q: THREE.Quaternion) { q.toArray(p, i * 4); }
/** Rotate channel in its parent frame. */
export function preRot(p: Pose, i: number, r: THREE.Quaternion) { _q.fromArray(p, i * 4).premultiply(r).toArray(p, i * 4); }
/** Rotate channel in its own frame. */
export function postRot(p: Pose, i: number, r: THREE.Quaternion) { _q.fromArray(p, i * 4).multiply(r).toArray(p, i * 4); }
const _r = new THREE.Quaternion();
/** Additive torso-style rotation in degrees: lean forward, turn left, tilt left. */
export function bend(p: Pose, i: number, lean: number, turn = 0, tilt = 0) {
  preRot(p, i, _r.setFromEuler(_e.set(-lean * D2R, turn * D2R, tilt * D2R, 'YXZ')));
}
export function bendTorso(p: Pose, lean: number, turn = 0, tilt = 0) { for (const c of SPINE) bend(p, c, lean / 3, turn / 3, tilt / 3); }
export function bendLook(p: Pose, down: number, turn = 0, tilt = 0) { bend(p, CI.neck, down * 0.4, turn * 0.4, tilt * 0.4); bend(p, CI.head, down * 0.6, turn * 0.6, tilt * 0.6); }
/** Additive limb rotation in degrees: swing forward, out to the side. side 0 left, 1 right. */
export function swing(p: Pose, i: number, side: number, fwd: number, out = 0, twist = 0) {
  const sd = side ? 1 : -1;
  preRot(p, i, _r.setFromEuler(_e.set(fwd * D2R, 0, out * D2R * sd, 'XZY')));
  if (twist) postRot(p, i, _r.setFromAxisAngle(Y, -twist * D2R * sd));
}
export function flex(p: Pose, i: number, deg: number) { postRot(p, i, _r.setFromAxisAngle(X, deg * D2R)); }

// ---------- rig ----------
interface Finger { bone: THREE.Bone; axis: THREE.Vector3; spreadAxis: THREE.Vector3; max: number; rest: number; side: number; spread: number }

export class Rig {
  readonly bones: THREE.Bone[];
  readonly canon: THREE.Quaternion[];
  readonly canonInv: THREE.Quaternion[];
  readonly parent: number[] = [];
  readonly hipRest: THREE.Vector3;
  readonly ankle: number;
  readonly legLen: number;
  private fingers: Finger[] = [];
  private offs: THREE.Vector3[] = [];
  readonly wq = CH.map(() => new THREE.Quaternion());
  readonly wp = CH.map(() => new THREE.Vector3());
  readonly local = CH.map(() => new THREE.Quaternion());

  constructor(readonly model: HeroModel) {
    const def = (n: string) => model.defs.find((d) => d.name === n)!;
    const H = (n: string) => new THREE.Vector3().fromArray(def(n).head);
    const T = (n: string) => new THREE.Vector3().fromArray(def(n).tail);
    this.bones = CH.map((c) => model.bone[BONE[c]]);
    const byBone = new Map(this.bones.map((b, i) => [b as THREE.Object3D, i]));
    this.bones.forEach((b) => this.parent.push(byBone.get(b.parent!) ?? -1));
    this.hipRest = H('pelvis');
    this.canon = model.canon; this.canonInv = this.canon.map((q) => q.clone().invert());
    this.bones.forEach((b, i) => this.offs.push(this.parent[i] < 0 ? new THREE.Vector3() : b.position.clone().applyQuaternion(this.canon[this.parent[i]])));
    this.ankle = H('foot_l').y;
    this.legLen = H('thigh_l').distanceTo(H('calf_l')) + H('calf_l').distanceTo(H('foot_l'));
    (['l', 'r'] as const).forEach((s, side) => {
      const inv = this.canonInv[HAND[side]];
      const palm = new THREE.Vector3(side ? -1 : 1, 0, 0).applyQuaternion(inv);
      const across = new THREE.Vector3(0, 0, 1).applyQuaternion(inv);
      const hd = H('middle_01_' + s).sub(H('hand_' + s)).normalize();
      ['index', 'middle', 'ring', 'pinky'].forEach((n, fi) => {
        for (let j = 1; j <= 3; j++) {
          const bn = `${n}_0${j}_${s}`;
          const d = T(bn).sub(H(bn)).normalize();
          const axis = new THREE.Vector3().crossVectors(d, palm).normalize();
          // close the gaps between fingers as the hand curls
          const flat = d.clone().addScaledVector(palm, -d.dot(palm)).normalize();
          const conv = flat.dot(across);
          this.fingers.push({
            bone: model.bone[bn], axis, spreadAxis: new THREE.Vector3().crossVectors(d, across).normalize(),
            max: [1.45, 1.65, 1.05][j - 1], rest: 0.12 + fi * 0.07 + (j === 2 ? 0.08 : 0), side,
            spread: j === 1 ? conv : 0,
          });
        }
      });
      for (let j = 1; j <= 3; j++) {
        const bn = `thumb_0${j}_${s}`;
        const d = T(bn).sub(H(bn)).normalize();
        const toward = j === 1 ? palm.clone().multiplyScalar(0.6).addScaledVector(across, 1).normalize() : across.clone().addScaledVector(palm, 0.5).normalize();
        this.fingers.push({ bone: model.bone[bn], axis: new THREE.Vector3().crossVectors(d, toward).normalize(), spreadAxis: palm, max: [0.8, 0.7, 0.8][j - 1], rest: 0.1, side, spread: 0 });
      }
    });
  }

  fk(from = 0, to = NCH) {
    for (let i = from; i < to; i++) {
      const pa = this.parent[i];
      if (pa < 0) { this.wq[i].copy(this.local[i]); continue; }
      this.wp[i].copy(this.offs[i]).applyQuaternion(this.wq[pa]).add(this.wp[pa]);
      this.wq[i].multiplyQuaternions(this.wq[pa], this.local[i]);
    }
  }

  /** Load a pose into locals and run FK (no IK). */
  load(p: Pose) {
    for (let i = 0; i < NCH; i++) this.local[i].fromArray(p, i * 4);
    this.wp[0].set(this.hipRest.x + p[S.px], this.hipRest.y + p[S.py], this.hipRest.z + p[S.pz]);
    this.fk();
  }

  solve(p: Pose, post?: (rig: Rig) => void) {
    this.load(p);
    const L = this.local;
    for (let s = 0; s < 2; s++) {
      const o = IKO[s], w = p[o + 5], sd = s ? 1 : -1;
      if (w > 0.001) {
        const th = THIGH[s], yaw = p[o + 3], heel = p[o + 4];
        const hp = Math.max(heel, 0);
        _t.set(p[o] - Math.sin(yaw) * (1 - Math.cos(hp)) * 0.13, this.ankle + p[o + 1] + Math.sin(hp) * 0.13, p[o + 2] - Math.cos(yaw) * (1 - Math.cos(hp)) * 0.13);
        _pole.set(-Math.sin(yaw) + sd * 0.08 * Math.cos(yaw), 0.1, -Math.cos(yaw) - sd * 0.08 * Math.sin(yaw));
        this.ik(th, _t, _pole, w);
        _want.setFromEuler(_e.set(-heel, yaw, 0, 'YXZ'));
        L[th + 2].slerp(_q.copy(this.wq[th + 1]).invert().multiply(_want), w);
        if (hp > 0) L[th + 3].slerp(_q.setFromAxisAngle(X, hp), w);
        this.fk(th, th + 4);
      }
      const h = HKO[s], hw = p[h + 3];
      if (hw > 0.001) {
        _t.set(p[h], p[h + 1], p[h + 2]).applyQuaternion(this.wq[CI.upper]).add(this.wp[CI.upper]);
        _pole.set(sd * 0.8, -1, 0.35).applyQuaternion(this.wq[CI.upper]);
        this.ik(ARM[s], _t, _pole, hw);
      }
    }
    post?.(this);
    for (let i = 0; i < NCH; i++) {
      const pa = this.parent[i], q = this.bones[i].quaternion;
      if (pa < 0) q.copy(L[i]).multiply(this.canon[i]);
      else q.copy(this.canonInv[pa]).multiply(L[i]).multiply(this.canon[i]);
    }
    this.bones[0].position.copy(this.wp[0]);
    for (const f of this.fingers) {
      const c = p[FIST[f.side]];
      const k = f.rest * (1 - c) * (1 - p[S.spread]) + c;
      f.bone.quaternion.setFromAxisAngle(f.axis, Math.min(k, 1.05) * f.max);
      if (f.spread) f.bone.quaternion.premultiply(_q.setFromAxisAngle(f.spreadAxis, -f.spread * (0.6 + 0.4 * c) + f.spread * 1.2 * p[S.spread]));
    }
  }

  /** Two-bone IK in model space. `a` is the upper arm or thigh channel. */
  ik(a: number, target: THREE.Vector3, pole: THREE.Vector3 | null, w: number) {
    const leg = a >= CI.thighL;
    const L = this.local, b = a + 1, c = a + 2;
    const l1 = this.offs[b].length(), l2 = this.offs[c].length();
    _d.subVectors(target, this.wp[a]);
    const d = THREE.MathUtils.clamp(_d.length(), 0.1, (l1 + l2) * 0.999);
    _d.normalize();
    if (pole) _b.copy(pole); else _b.subVectors(this.wp[b], this.wp[a]);
    _b.addScaledVector(_d, -_b.dot(_d));
    if (_b.lengthSq() < 1e-6) _b.set(0, 0, leg ? -1 : 1).addScaledVector(_d, -_b.dot(_d));
    _b.normalize();
    const cosA = THREE.MathUtils.clamp((l1 * l1 + d * d - l2 * l2) / (2 * l1 * d), -1, 1);
    _d1.copy(_d).multiplyScalar(cosA).addScaledVector(_b, Math.sqrt(1 - cosA * cosA));
    _d2.copy(_d).multiplyScalar(d).addScaledVector(_d1, -l1).normalize();
    _y.copy(_d1).negate();
    _z.copy(_b); if (leg) _z.negate();
    _z.addScaledVector(_y, -_z.dot(_y)).normalize();
    _x.crossVectors(_y, _z);
    _w1.setFromRotationMatrix(_m.makeBasis(_x, _y, _z));
    const ang = Math.acos(THREE.MathUtils.clamp(_d1.dot(_d2), -1, 1));
    L[a].slerp(_q.copy(this.wq[this.parent[a]]).invert().multiply(_w1), w);
    _q.setFromAxisAngle(X, leg ? -ang : ang);
    L[b].slerp(_q, w);
    this.fk(a, a + 3);
  }

  /** Set a channel's model-space rotation. */
  orient(i: number, want: THREE.Quaternion, w = 1) {
    this.local[i].slerp(_q.copy(this.wq[this.parent[i]]).invert().multiply(want), w);
    this.fk(i, Math.min(NCH, i + 2));
  }
}
const _t = new THREE.Vector3(), _pole = new THREE.Vector3(), _d = new THREE.Vector3(), _b = new THREE.Vector3(), _d1 = new THREE.Vector3(), _d2 = new THREE.Vector3();
const _x = new THREE.Vector3(), _y = new THREE.Vector3(), _z = new THREE.Vector3();
const _want = new THREE.Quaternion(), _w1 = new THREE.Quaternion(), _m = new THREE.Matrix4();
