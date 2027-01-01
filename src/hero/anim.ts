import * as THREE from 'three';
import { CI, NCH, S, ARM, FORE, HAND, CLAV, THIGH, SHIN, FOOT, IKO, HKO, FIST, D2R, newPose, mixPose, setQ, preRot, bend, bendTorso, bendLook, swing, type Pose } from './rig';

export type Limb = 'handL' | 'handR' | 'footL' | 'footR' | 'both';
export interface Clip {
  name: string;
  dur: number;
  loop?: boolean;
  /** 'auto' = full body when standing, upper body while moving or airborne. */
  mask?: 'full' | 'upper' | 'auto';
  hold?: boolean;
  holdAt?: number;
  fadeIn?: number; fadeOut?: number;
  hit?: number; limb?: Limb;
  /** Melee strike: keeps its full body through the controller's lunge. */
  strike?: boolean;
  speed?: number;
  fist?: number | [number, number];
  spread?: number;
  glow?: number;
  /** Hands track the held object. */
  carry?: boolean;
  /** Additive procedural layer. */
  mod?: (p: Pose, t: number, u: number) => void;
  sample(t: number, out: Pose): void;
}

// ---------- mocap ----------
interface MoMeta { o: number; n: number; loop?: boolean; speed?: number; hit?: number; limb?: Limb }
export async function loadMocap(url: string): Promise<Record<string, Clip>> {
  const r = await fetch(url); if (!r.ok) throw new Error('anims ' + r.status);
  const buf = await r.arrayBuffer();
  const hl = new DataView(buf).getUint32(0, true);
  const hdr: { fps: number; clips: Record<string, MoMeta> } = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, hl)));
  const out: Record<string, Clip> = {};
  const Q = NCH * 4;
  for (const [name, m] of Object.entries(hdr.clips)) {
    const raw = new Int16Array(buf, 4 + hl + m.o, m.n * (Q + 3));
    const q = new Float32Array(m.n * Q), root = new Float32Array(m.n * 3);
    for (let i = 0; i < q.length; i++) q[i] = raw[i] / 32767;
    for (let i = 0; i < root.length; i++) root[i] = raw[q.length + i] / 8000;
    const dur = (m.n - 1) / hdr.fps;
    const c: Clip = {
      name, dur, loop: m.loop, speed: m.speed, hit: m.hit, limb: m.limb,
      sample(t, o) {
        const f = Math.min(Math.max(t, 0), dur) * hdr.fps;
        const i0 = Math.min(Math.floor(f), m.n - 1), i1 = Math.min(i0 + 1, m.n - 1), k = f - i0;
        const a = i0 * Q, b = i1 * Q;
        for (let i = 0; i < Q; i += 4) {
          const x = q[a + i] + (q[b + i] - q[a + i]) * k, y = q[a + i + 1] + (q[b + i + 1] - q[a + i + 1]) * k;
          const z = q[a + i + 2] + (q[b + i + 2] - q[a + i + 2]) * k, w = q[a + i + 3] + (q[b + i + 3] - q[a + i + 3]) * k;
          const l = 1 / Math.sqrt(x * x + y * y + z * z + w * w);
          o[i] = x * l; o[i + 1] = y * l; o[i + 2] = z * l; o[i + 3] = w * l;
        }
        for (let i = 0; i < 3; i++) o[S.px + i] = root[i0 * 3 + i] + (root[i1 * 3 + i] - root[i0 * 3 + i]) * k;
        const fist = c.fist ?? 0.3;
        o[S.fistL] = typeof fist === 'number' ? fist : fist[0]; o[S.fistR] = typeof fist === 'number' ? fist : fist[1];
        o[S.spread] = c.spread ?? 0; o[S.glow] = c.glow ?? 0;
        o.fill(0, S.ikL);
      },
    };
    out[name] = c;
  }
  return out;
}

export function evalClip(c: Clip, t: number, out: Pose) {
  const tt = c.loop ? ((t % c.dur) + c.dur) % c.dur : Math.min(Math.max(t, 0), c.dur);
  c.sample(tt, out);
  c.mod?.(out, t, tt / c.dur);
  return out;
}

// ---------- authored poses ----------
type V3 = [number, number, number];
/**
 * Degrees and meters. Torso [lean fwd, turn left, tilt left]. Limbs mirrored [swing fwd, out, twist out].
 * pos [right, up, fwd]. step [out, fwd, lift, toesOut, heel]. at [right, up, fwd] hand target from the chest.
 */
export interface Spec {
  pos?: V3; hips?: V3; torso?: V3; look?: V3; spin?: number;
  armL?: V3; armR?: V3; arms?: V3; elbowL?: number; elbowR?: number; elbows?: number;
  twistL?: number; twistR?: number; twist?: number; handL?: V3; handR?: V3; hands?: V3;
  shrug?: number;
  legL?: V3; legR?: V3; legs?: V3; kneeL?: number; kneeR?: number; knees?: number; foot?: number; footL?: number; footR?: number;
  fist?: number; fistL?: number; fistR?: number; spread?: number; glow?: number;
  stepL?: number[]; stepR?: number[]; stance?: number[];
  atL?: V3 | null; atR?: V3 | null;
}
const _q = new THREE.Quaternion(), _e = new THREE.Euler();
const lq = (v: V3, sd: number) => _q.setFromEuler(_e.set(v[0] * D2R, -v[2] * D2R * sd, v[1] * D2R * sd, 'XZY'));
const X = new THREE.Vector3(1, 0, 0);

/** Build a pose. With `base`, only specified channels override it (torso/look/hips become additive). */
export function pose(s: Spec, base?: Pose): Pose {
  const p = newPose(); if (base) p.set(base);
  const a = s as any;
  if (s.pos) { p[S.px] = (base ? p[S.px] : 0) + s.pos[0]; p[S.py] = (base ? p[S.py] : 0) + s.pos[1]; p[S.pz] = (base ? p[S.pz] : 0) - s.pos[2]; }
  if (s.hips) bend(p, CI.hips, ...s.hips);
  if (s.spin) { bend(p, CI.hips, 0, s.spin); const r = s.spin * D2R, x = p[S.px], z = p[S.pz]; p[S.px] = x * Math.cos(r) + z * Math.sin(r); p[S.pz] = -x * Math.sin(r) + z * Math.cos(r); }
  if (s.torso) bendTorso(p, ...s.torso);
  if (s.look) bendLook(p, ...s.look);
  for (let i = 0; i < 2; i++) {
    const U = i ? 'R' : 'L', sd = i ? 1 : -1;
    const arm: V3 | undefined = a['arm' + U] ?? s.arms ?? (base ? undefined : [0, 6, 0]);
    if (arm) {
      setQ(p, ARM[i], lq(arm, sd));
      const raise = Math.min(1, Math.max(0, (Math.max(arm[0], arm[1]) - 60) / 110));
      const reach = Math.min(1, Math.max(0, arm[0] / 90)) * (1 - raise);
      setQ(p, CLAV[i], _q.setFromEuler(_e.set(0, reach * 10 * D2R * sd, ((s.shrug ?? 0) + raise * 16) * D2R * sd, 'YZX')));
      const el = a['elbow' + U] ?? s.elbows ?? 10, tw = a['twist' + U] ?? s.twist ?? 0;
      setQ(p, FORE[i], _q.setFromEuler(_e.set(el * D2R, -tw * D2R * sd, 0, 'XYZ')));
      const h: V3 = a['hand' + U] ?? s.hands ?? [0, 0, 0];
      setQ(p, HAND[i], _q.setFromEuler(_e.set(h[1] * D2R, -h[2] * D2R * sd, -h[0] * D2R * sd, 'ZXY')));
    }
    const leg: V3 | undefined = a['leg' + U] ?? s.legs;
    const st: number[] | undefined = a['step' + U] ?? (leg ? undefined : s.stance);
    if (leg || (!base && !st)) {
      setQ(p, THIGH[i], lq(leg ?? [0, 3, 0], sd));
      setQ(p, SHIN[i], _q.setFromAxisAngle(X, -(a['knee' + U] ?? s.knees ?? 4) * D2R));
      setQ(p, FOOT[i], _q.setFromAxisAngle(X, (a['foot' + U] ?? s.foot ?? 0) * D2R));
      p[IKO[i] + 5] = 0;
    }
    if (st) {
      const o = IKO[i], r = (s.spin ?? 0) * D2R, x = st[0] * sd, z = -st[1];
      p[o] = x * Math.cos(r) + z * Math.sin(r); p[o + 1] = st[2] ?? 0; p[o + 2] = -x * Math.sin(r) + z * Math.cos(r);
      p[o + 3] = -(st[3] ?? 10) * D2R * sd + r; p[o + 4] = (st[4] ?? 0) * D2R; p[o + 5] = 1;
    }
    const at = a['at' + U];
    if (at) { const o = HKO[i]; p[o] = at[0]; p[o + 1] = at[1]; p[o + 2] = -at[2]; p[o + 3] = 1; }
    else if (at === null || arm) p[HKO[i] + 3] = 0;
    const f = a['fist' + U] ?? s.fist; if (f !== undefined) p[FIST[i]] = f;
  }
  if (s.spread !== undefined) p[S.spread] = s.spread;
  if (s.glow !== undefined) p[S.glow] = s.glow;
  return p;
}

export function mirror(s: Spec): Spec {
  const o: any = {};
  for (const [k, v] of Object.entries(s) as [string, any][]) {
    let nk = k, nv = v;
    if (/[a-z]L$/.test(k)) nk = k.slice(0, -1) + 'R'; else if (/[a-z]R$/.test(k)) nk = k.slice(0, -1) + 'L';
    if (v && (k === 'hips' || k === 'torso' || k === 'look')) nv = [v[0], -v[1], -v[2]];
    if (v && (k === 'pos' || k === 'atL' || k === 'atR')) nv = [-v[0], v[1], v[2]];
    if (k === 'spin') nv = -v;
    o[nk] = nv;
  }
  return o;
}

export type Ease = 'lin' | 'io' | 'out' | 'in' | 'snap' | 'back';
const EASE: Record<Ease, (t: number) => number> = {
  lin: (t) => t, io: (t) => t * t * (3 - 2 * t), out: (t) => 1 - (1 - t) ** 3, in: (t) => t * t * t, snap: (t) => 1 - (1 - t) ** 5,
  back: (t) => 1 + 2.7 * (t - 1) ** 3 + 1.7 * (t - 1) ** 2,
};
export type Key = [number, Spec, Ease?];
const GROUP: Record<string, string[]> = { arms: ['armL', 'armR', 'atL', 'atR'], elbows: ['elbowL', 'elbowR'], legs: ['legL', 'legR', 'stepL', 'stepR', 'stance'], knees: ['kneeL', 'kneeR'], hands: ['handL', 'handR'], twist: ['twistL', 'twistR'], fist: ['fistL', 'fistR'], stance: ['stepL', 'stepR', 'legL', 'legR', 'legs'], foot: ['footL', 'footR'], legL: ['stepL'], legR: ['stepR'], stepL: ['legL'], stepR: ['legR'], armL: ['atL'], armR: ['atR'] };

/** Keyframed clip. Keys inherit from the previous key. */
export function keyed(name: string, dur: number, keys: Key[], o: Partial<Clip> & { base?: Pose; init?: Spec } = {}): Clip {
  let cur: any = { ...(o.init ?? {}) };
  const poses = keys.map(([, s]) => {
    cur = { ...cur };
    for (const k of Object.keys(s)) for (const g of GROUP[k] ?? []) if (!(g in s)) delete cur[g];
    Object.assign(cur, s);
    return pose(cur, o.base);
  });
  const T = keys.map((k) => k[0] * dur), E = keys.map((k) => EASE[k[2] ?? 'io']);
  const { base: _b, init: _i, ...rest } = o;
  return {
    name, dur, ...rest,
    sample(t, out) {
      if (t <= T[0] || T.length === 1) { out.set(poses[0]); return; }
      let i = 1; while (i < T.length - 1 && T[i] < t) i++;
      const k = Math.min(1, (t - T[i - 1]) / Math.max(1e-6, T[i] - T[i - 1]));
      const e = E[i](k);
      mixPose(out, poses[i - 1], poses[i], Math.max(e, 1e-4));
    },
  };
}

// ---------- procedural layers ----------
export function tremble(p: Pose, t: number, a: number) {
  const n1 = Math.sin(t * 43) * 0.6 + Math.sin(t * 29.3) * 0.4, n2 = Math.sin(t * 37.1 + 1) * 0.6 + Math.sin(t * 21.7) * 0.4;
  bendTorso(p, n1 * a, n2 * a, n1 * n2 * a);
  swing(p, ARM[0], 0, n2 * a * 1.5, n1 * a); swing(p, ARM[1], 1, n1 * a * 1.5, n2 * a);
  for (const h of HKO) { p[h] += n1 * a * 0.004; p[h + 1] += n2 * a * 0.004; }
}
export function breathe(p: Pose, t: number, a = 1) {
  const b = Math.sin(t * 1.8);
  bendTorso(p, -1.5 * b * a); bendLook(p, b * a);
  swing(p, ARM[0], 0, 0, b * a); swing(p, ARM[1], 1, 0, b * a);
}

/** Layer the captured motion of `src` (relative to its first frame) over an authored pose. */
export function layered(name: string, base: Pose, src: Clip, amount: number, mod?: Clip['mod']): Clip {
  const ref = newPose(), cur = newPose(); src.sample(0, ref);
  const inv = Array.from({ length: NCH }, (_, i) => new THREE.Quaternion().fromArray(ref, i * 4).invert());
  const d = new THREE.Quaternion(), id = new THREE.Quaternion();
  return {
    name, dur: src.dur, loop: true, mask: 'auto', mod,
    sample(t, out) {
      src.sample(t, cur); out.set(base);
      for (let i = 0; i < CI.thighL; i++) {
        d.fromArray(cur, i * 4).multiply(inv[i]);
        _q.copy(id).slerp(d, amount);
        preRot(out, i, _q);
      }
      out[S.px] += (cur[S.px] - ref[S.px]) * amount; out[S.pz] += (cur[S.pz] - ref[S.pz]) * amount;
    },
  };
}
