import * as THREE from 'three';
import type { CreatureModel } from './model';

export type Act = 'none' | 'swipe' | 'swipe2' | 'slam' | 'bite' | 'cast' | 'breath' | 'roar' | 'leap' | 'charge' | 'throw' | 'stomp' | 'summon' | 'grab' | 'spin' | 'thrust' | 'channel' | 'nova';
export type Pose = 'normal' | 'stun' | 'frozen' | 'held' | 'air' | 'down' | 'fear' | 'shock' | 'cower' | 'rooted';

export interface AnimInput {
  speed: number; // m/s in model-independent world units
  scale: number;
  turn: number; // yaw rate
  strafe: number; // -1..1
  lookYaw: number; lookPitch: number;
  act: Act; actT: number; // 0..1 across whole action
  windup: number; // fraction of action spent winding up
  pose: Pose;
  vy: number;
  enraged: number;
}

const { sin, cos, PI, abs, max, min } = Math;
const clamp = (x: number, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
const sm = (a: number, b: number, x: number) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const damp = (a: number, b: number, k: number, dt: number) => a + (b - a) * (1 - Math.exp(-k * dt));

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _c = new THREE.Vector3(), _t = new THREE.Vector3(), _k = new THREE.Vector3(), _n = new THREE.Vector3(), _p = new THREE.Vector3(), _d = new THREE.Vector3();
const _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _qp = new THREE.Quaternion();
interface Leg { up: THREE.Bone; lo: THREE.Bone; end: THREE.Bone; l1: number; l2: number; rest: THREE.Vector3; pole: THREE.Vector3; d1: THREE.Vector3; d2: THREE.Vector3; off: number; sx: number; front: boolean }

interface Chain { bones: THREE.Bone[]; kind: string; ph: number; arm?: Arm }
/** Frame of one tentacle: `lift` raises its tip, `fore` is 1 when it points forward, `low` is how far it may dip. */
interface Arm { lift: THREE.Vector3; fore: number; low: number; root: number }
const UP = new THREE.Vector3(0, 1, 0);

function armFrame(bones: THREE.Bone[], hipY: number): Arm | undefined {
  if (bones.length < 2) return;
  const a: THREE.Vector3 = bones[0].userData.bind, e: THREE.Vector3 = bones[bones.length - 1].userData.bind;
  const out = new THREE.Vector3(e.x - a.x, 0, e.z - a.z); const len = out.length();
  if (len < a.distanceTo(e) * 0.4) return; // hanging tendrils swing freely
  out.divideScalar(len);
  const low = clamp(Math.asin(clamp(e.y / len)) * 0.6, 0, 0.6);
  return { lift: out.clone().cross(UP), fore: clamp(-out.z, -1, 1), low, root: bones[0].parent?.name === 'hips' && e.y < hipY ? 0.4 : 1 };
}

export class Animator {
  t = Math.random() * 10;
  phase = Math.random() * 6;
  move = 0;
  private b: Record<string, THREE.Bone>;
  private rig: string;
  private hipY: number;
  private chains: Chain[] = [];
  private legs: { a: THREE.Bone; b: THREE.Bone; c: THREE.Bone; i: number; sx: number }[] = [];
  private jaws: THREE.Bone[] = [];
  private extraArms: { a: THREE.Bone; f: THREE.Bone; sx: number; k: number }[] = [];
  private claws: THREE.Bone[] = [];
  private spinners: THREE.Bone[] = [];
  private sacs: THREE.Bone[] = [];
  // springs
  hitX = 0; hitZ = 0; private hvx = 0; private hvz = 0;
  private lookY = 0; private lookP = 0;
  private w: Record<string, number> = { stun: 0, held: 0, air: 0, down: 0, fear: 0, shock: 0, cower: 0 };
  dead = -1; deathKind = 0; deathSide = 1;
  private twitch = 0; private twitchT = 0;
  onStep?: () => void;
  private lastStep = 0;
  stride: number;
  jawOpen = 0;
  private ik: Leg[] = [];
  private st: Record<string, number>;

  constructor(public m: CreatureModel) {
    this.b = m.map; this.rig = m.asset.meta.rig; this.hipY = m.asset.meta.hipY ?? 1;
    this.stride = m.asset.meta.stride ?? this.hipY * 1.6;
    const groups: Record<string, THREE.Bone[]> = {};
    for (const bone of m.bones) {
      const n = bone.name;
      let r: RegExpMatchArray | null;
      if ((r = n.match(/^(tail|tent|ant|neckx|hair|cape)([A-Za-z]*?)(\d+)$/))) (groups[r[1] + r[2]] ||= []).push(bone);
      else if (n.startsWith('jaw')) this.jaws.push(bone);
      else if (n.startsWith('claw')) this.claws.push(bone);
      else if (/^spin\d/.test(n)) this.spinners.push(bone);
      else if (n.startsWith('sac')) this.sacs.push(bone);
      else if ((r = n.match(/^xarm(\d)([LR])$/))) this.extraArms.push({ a: bone, f: m.map[`xfore${r[1]}${r[2]}`], sx: r[2] === 'L' ? -1 : 1, k: +r[1] });
    }
    let i = 0;
    for (const k in groups) { const kind = k.replace(/[A-Z].*$/, ''); this.chains.push({ bones: groups[k], kind, ph: i++ * 1.7, arm: kind === 'tent' ? armFrame(groups[k], this.hipY) : undefined }); }
    for (const l of m.asset.meta.legs || []) this.legs.push({ a: m.map[l.n + 'a'], b: m.map[l.n + 'b'], c: m.map[l.n + 'c'], i: l.i, sx: l.sd });
    for (const bone of m.bones) bone.rotation.order = 'YXZ';
    const meta = m.asset.meta; this.st = meta.stance || {};
    const addLeg = (a: string, b: string, c: string, off: number, front: boolean) => {
      const up = m.map[a], lo = m.map[b], end = m.map[c]; if (!up || !lo || !end) return;
      const A: THREE.Vector3 = up.userData.bind, B: THREE.Vector3 = lo.userData.bind, C: THREE.Vector3 = end.userData.bind;
      const ax = C.clone().sub(A).normalize(); const pole = B.clone().sub(A); pole.addScaledVector(ax, -pole.dot(ax));
      if (pole.length() < 0.02 * this.hipY) pole.set(0, 0, front ? 1 : -1); pole.normalize();
      if (!front && this.rig === 'biped' && !meta.thero) pole.set((A.x < 0 ? -1 : 1) * 0.25, 0, -1).normalize();
      this.ik.push({ up, lo, end, l1: A.distanceTo(B), l2: B.distanceTo(C), rest: C.clone(), pole, d1: B.clone().sub(A).normalize(), d2: C.clone().sub(B).normalize(), off, sx: A.x < 0 ? -1 : 1, front });
    };
    if (this.rig === 'biped') { addLeg('thighL', 'shinL', 'footL', 0, false); addLeg('thighR', 'shinR', 'footR', 0.5, false); }
    if (this.rig === 'quad') { addLeg('thighL', 'shinL', 'footL', 0, false); addLeg('thighR', 'shinR', 'footR', 0.5, false); addLeg('armL', 'foreL', 'handL', 0.75, true); addLeg('armR', 'foreR', 'handR', 0.25, true); }
    // sculpts posed mid-stride: give each leg pair a shared neutral stance
    for (let i = 0; i + 1 < this.ik.length; i += 2) {
      const a = this.ik[i], b = this.ik[i + 1]; const z = (a.rest.z + b.rest.z) / 2, y = (a.rest.y + b.rest.y) / 2;
      a.rest.z = b.rest.z = z; a.rest.y = b.rest.y = y;
    }
  }

  hit(x: number, z: number, s: number) { this.hvx += z * s * 9; this.hvz += -x * s * 9; }
  die(kind: number) { this.dead = 0; this.deathKind = kind; this.deathSide = Math.random() < 0.5 ? -1 : 1; }
  reset() { this.dead = -1; this.hitX = this.hitZ = this.hvx = this.hvz = 0; for (const k in this.w) this.w[k] = 0; this.m.body.position.set(0, 0, 0); this.m.body.rotation.set(0, 0, 0); this.m.body.scale.setScalar(1); }

  private R(n: string | THREE.Bone | undefined, x: number, y = 0, z = 0) { const b = typeof n === 'string' ? this.b[n] : n; if (b) { b.rotation.x += x; b.rotation.y += y; b.rotation.z += z; } }

  update(dt: number, I: AnimInput) {
    const m = this.m;
    if (I.pose === 'frozen' && this.dead < 0) { // tremble only
      m.body.position.x = (Math.random() - 0.5) * 0.004; return;
    }
    this.t += dt; const t = this.t;
    for (let i = 0; i < m.bones.length; i++) { const b = m.bones[i]; b.rotation.set(0, 0, 0); b.position.copy(m.rest[i]); }
    for (const s of this.sacs) s.scale.setScalar(1);
    const body = m.body; body.position.set(0, 0, 0); body.rotation.set(0, 0, 0);

    // springs
    const sdt = min(dt, 0.033);
    this.hvx += (-this.hitX * 160 - this.hvx * 14) * sdt; this.hitX += this.hvx * sdt;
    this.hvz += (-this.hitZ * 160 - this.hvz * 14) * sdt; this.hitZ += this.hvz * sdt;

    const sp = I.speed / I.scale; // model units / s
    this.move = damp(this.move, clamp(sp / (this.stride * 0.8)), 8, dt);
    const mv = this.move; const run = clamp(sp / (this.stride * 3));
    this.phase += (dt * sp * 2 * PI) / (this.stride * (1 + run * 0.6) * 0.8);
    const ph = this.phase;
    const stepI = Math.floor(ph / PI); if (stepI !== this.lastStep) { this.lastStep = stepI; if (mv > 0.3) this.onStep?.(); }

    for (const k in this.w) this.w[k] = damp(this.w[k], I.pose === k ? 1 : 0, k === 'down' ? 7 : 10, dt);
    const W = this.w;
    this.lookY = damp(this.lookY, clamp(I.lookYaw, -1.1, 1.1), 6, dt); this.lookP = damp(this.lookP, clamp(I.lookPitch, -0.7, 0.9), 6, dt);

    // action envelopes: wind (anticipation 0..1), strike (0..1 snapped), rec
    let wind = 0, hit = 0, hold = 0;
    const A = I.act;
    if (A !== 'none') {
      const u = I.actT, wu = I.windup;
      wind = sm(0, wu, u) * (1 - sm(wu, wu + 0.07, u));
      hit = sm(wu - 0.02, wu + 0.08, u) * (1 - sm(max(wu + 0.15, 0.7), 1, u));
      hold = sm(0, wu * 0.6, u) * (1 - sm(0.85, 1, u));
      if (A === 'breath' || A === 'channel' || A === 'charge' || A === 'spin') hit = sm(wu - 0.02, wu + 0.06, u) * (1 - sm(0.88, 1, u));
    }
    // idle twitch
    this.twitchT -= dt; if (this.twitchT < 0) { this.twitchT = 1 + Math.random() * 3; this.twitch = 1; }
    this.twitch = max(0, this.twitch - dt * 3);
    const tw = sin(this.twitch * 18) * this.twitch * 0.08;

    const breath = sin(t * 2.2);
    let jaw = 0.08 + 0.06 * sin(t * 1.7) + I.enraged * 0.15 + this.jawOpen;
    if (A === 'roar' || A === 'breath' || A === 'cast' || A === 'summon' || A === 'nova') jaw += hold * 0.35 + hit * 0.25;
    if (A === 'roar' && m.asset.meta.thero) jaw += hit * 0.3;
    if (A === 'charge') jaw *= m.asset.meta.leanAmt ?? 1;
    if (A === 'bite' || A === 'leap' || A === 'grab') jaw += wind * 0.7 - hit * 0.15;
    if (A === 'slam' || A === 'swipe' || A === 'swipe2' || A === 'charge') jaw += hit * 0.4 + wind * 0.2;
    jaw += W.stun * 0.3 + W.held * 0.5 + W.fear * 0.4 + abs(this.hitX) * 1.5;

    const D = this.dead; if (D >= 0) this.dead += dt;
    const hips = this.b.hips; const H = this.hipY;

    // generic torso drive: lean>0 forward, twist, crouch
    let lean = 0, twist = 0, crouch = 0, lunge = 0, rise = 0;
    switch (A) {
      case 'swipe': lean = -0.15 * wind + 0.25 * hit; twist = -0.45 * wind + 0.5 * hit; lunge = 0.15 * hit; break;
      case 'swipe2': lean = -0.15 * wind + 0.25 * hit; twist = 0.45 * wind - 0.5 * hit; lunge = 0.15 * hit; break;
      case 'slam': lean = -0.4 * wind + 0.65 * hit; crouch = 0.25 * hit; rise = 0.08 * wind; lunge = 0.15 * hit; break;
      case 'bite': case 'thrust': lean = -0.3 * wind + 0.45 * hit; crouch = 0.15 * wind; lunge = 0.5 * hit - 0.15 * wind; break;
      case 'cast': lean = -0.3 * wind + 0.3 * hit; crouch = 0.08 * wind; break;
      case 'breath': lean = -0.35 * wind + 0.2 * hit; twist = sin(t * 3) * 0.25 * hit; crouch = 0.1 * hold; break;
      case 'roar': case 'summon': lean = 0.3 * wind - 0.12 * hit; crouch = 0.15 * wind; break;
      case 'nova': lean = 0.45 * wind - 0.45 * hit; crouch = 0.3 * wind; rise = 0.1 * hit; break;
      case 'leap': lean = 0.3 * wind + 0.2 * hit; crouch = 0.35 * wind; break;
      case 'charge': lean = 0.35 * hold + 0.15 * hit; crouch = 0.2 * wind; break;
      case 'throw': lean = 0.4 * wind * (1 - sm(I.windup * 0.4, I.windup, I.actT)) - 0.35 * sm(I.windup * 0.4, I.windup, I.actT) * (1 - hit) * hold + 0.5 * hit; twist = -0.4 * wind + 0.4 * hit; break;
      case 'stomp': lean = -0.2 * wind + 0.3 * hit; crouch = 0.2 * hit; rise = 0.06 * wind; break;
      case 'grab': lean = -0.2 * wind + 0.4 * hit; lunge = 0.4 * hit; break;
      case 'spin': {
        const a = sm(I.windup, 0.9, I.actT) * PI * 4; crouch = 0.15 * hold;
        if (m.asset.meta.roll) { body.rotation.z = a; body.position.set(sin(a) * this.hipY, this.hipY * (1 - cos(a)) + hold * this.hipY * 0.3, 0); }
        else body.rotation.y = a;
        break;
      }
      case 'channel': lean = -0.15 * hold; rise = 0.04 * hold + sin(t * 30) * 0.005 * hold; break;
    }
    const leanAmt = m.asset.meta.leanAmt ?? 1; lean *= leanAmt; crouch *= 0.5 + 0.5 * leanAmt; // long, low bodies would drive their heads into the ground
    const S = this.st; const alive = 1 - W.down; const thero = !!m.asset.meta.thero;
    lean += (S.lean ?? 0) * alive; crouch += (S.crouch ?? 0) * alive;
    lean += W.stun * 0.25 + W.fear * -0.2 + W.cower * 0.4 + W.held * -0.2;
    crouch += W.stun * 0.12 + W.cower * 0.3 + W.fear * 0.1;
    const flail = W.held + W.air * 0.7;
    const shake = W.shock + (A === 'roar' || A === 'nova' ? hit * 0.4 : 0) + (A === 'channel' ? hold * 0.3 : 0);

    if (this.rig === 'biped' || this.rig === 'quad') {
      const quad = this.rig === 'quad';
      const amp = (0.45 + run * 0.35) * mv;
      if (hips) {
        hips.position.y += -abs(cos(ph)) * 0.05 * H * mv + breath * 0.006 * H - crouch * H * 0.6 + rise * H;
        hips.position.z -= lunge * H * 0.5;
        hips.position.x += sin(ph) * 0.03 * H * mv;
      }
      const hx = this.hitX, hz = this.hitZ;
      if (thero) {
        this.R('hips', -lean * 0.25 - mv * 0.08 - run * 0.08, sin(ph) * 0.08 * mv + twist * 0.3, cos(ph) * 0.04 * mv);
        this.R('spine', -lean * 0.2 + hx * 0.4 + breath * 0.01, twist * 0.35 + this.lookY * 0.15, hz * 0.4);
        this.R('chest', -lean * 0.25 + hx * 0.4 + breath * 0.02, twist * 0.4 + this.lookY * 0.2, hz * 0.4);
        if (A === 'roar') { this.R('hips', hit * 0.06); this.R('spine', hit * 0.06); this.R('chest', hit * 0.08); }
      } else if (!quad) {
        this.R('hips', -lean * 0.3 - mv * 0.12 - run * 0.1, sin(ph) * 0.12 * mv + twist * 0.3, cos(ph) * 0.05 * mv);
        this.R('spine', -lean * 0.4 + hx * 0.6 + breath * 0.015, twist * 0.35 + this.lookY * 0.15, hz * 0.5 + W.stun * sin(t * 2) * 0.12);
        this.R('chest', -lean * 0.4 + hx * 0.6 + breath * 0.025, twist * 0.4 + this.lookY * 0.2 - sin(ph) * 0.15 * mv, hz * 0.5);
      } else {
        this.R('hips', -lean * 0.35 + sin(ph) * 0.06 * run + hx * 0.3 + (A === 'roar' || A === 'slam' || A === 'summon' ? (A === 'slam' ? wind : hit) * (S.rear ?? 0.3) : 0), twist * 0.3, hz * 0.3);
        this.R('spine', -lean * 0.2 + sin(ph + 1) * 0.07 * run + breath * 0.01, twist * 0.3 + sin(ph) * 0.06 * mv + I.turn * 0.05, 0);
        this.R('chest', -lean * 0.3 + hx * 0.4 + breath * 0.02, twist * 0.4 + this.lookY * 0.2, hz * 0.4);
      }
      const nk = this.b.neck2 ? 0.5 : 1;
      const headDown = W.stun * 0.5 + W.cower * 0.4;
      for (const n of ['neck', 'neck2']) this.R(n, (this.lookP * 0.4 - headDown * 0.5 + (quad || thero ? lean * 0.3 : lean * 0.55) + hx * 0.5 + (A === 'roar' ? hit * 0.1 : 0)) * nk, (this.lookY * 0.3 + (S.headYaw ?? 0) * 0.4) * nk + tw, 0);
      this.R('head', this.lookP * 0.5 + (quad || thero ? 0 : lean * 0.3) - headDown * 0.5 + hx * 0.6 + (A === 'cast' || A === 'breath' ? wind * 0.3 : 0) + sin(ph * 2) * 0.03 * mv, this.lookY * 0.35 + (S.headYaw ?? 0) * 0.6 + sin(t * 0.7) * 0.12 * (1 - mv) + (A === 'roar' ? sin(t * 25) * 0.06 * hit : 0), W.stun * sin(t * 3) * 0.3 + tw);

      if (leanAmt < 1) { const up = max(0, lean - (S.lean ?? 0)) * (1 - leanAmt); this.R('neck', up * 0.6); this.R('head', up * 0.6); }
      if (thero && A === 'roar') { this.R('neck', hit * 0.25 - wind * 0.1); this.R('head', hit * 0.2, sin(t * 9) * 0.12 * hit); }
      if (this.b.head2) {
        this.R('neckB', (this.lookP * 0.4 - headDown * 0.5 + lean * 0.5 + hx * 0.5), this.lookY * 0.3 - tw, 0);
        this.R('head2', this.lookP * 0.5 + lean * 0.3 - headDown * 0.5 + hx * 0.6, this.lookY * 0.35 + sin(t * 0.9 + 2) * 0.2 * (1 - mv), W.stun * sin(t * 3 + 1) * 0.3 - tw);
      }

      for (let s = 0; s < 2; s++) {
        const N = s ? 'R' : 'L', sx = s ? 1 : -1; // sx: outward x sign
        const p = ph + (s ? PI : 0);
        const sw = sin(p), lift = max(0, cos(p));
        const fl = sin(t * 14 + s * 2) * flail;
        // legs
        let th = sw * amp + crouch * 0.9 + fl * 0.5, sh = -lift * amp * 1.3 - crouch * 1.5 - flail * 0.4 + fl * 0.3, ft = lift * 0.3 * mv + crouch * 0.6;
        if (A === 'stomp' && s === 1) { th += wind * 1.0; sh -= wind * 0.9; }
        if (A === 'leap') { th += hit * (quad ? -0.7 : 0.6 * (s ? 1 : -0.5)); sh -= hit * 0.5; }
        this.R('thigh' + N, th - (quad ? 0 : -lean * 0.3 - mv * 0.12), 0, sx * (0.05 * crouch + flail * 0.2));
        this.R('shin' + N, sh); this.R('foot' + N, ft + (this.m.asset.meta.digit || quad ? -lift * 0.4 * mv : 0));
        // arms
        if (thero) { this.R('arm' + N, -sw * 0.15 * mv + hit * 0.4 + wind * 0.2 + fl * 0.4, 0, sx * hold * 0.15); this.R('fore' + N, 0.1 * sin(t * 2 + s) + wind * 0.2); }
        else if (quad) {
          const q = ph + (s ? PI : 0) + mixq(run); const fs = sin(q), fl2 = max(0, cos(q));
          let ar = fs * amp + fl * 0.6, fo = fl2 * amp * 1.1 + crouch * 0.8;
          ar += crouch * -0.4;
          if (A === 'swipe' && s === 1 || A === 'swipe2' && s === 0) { ar += wind * 1.3 + hit * 0.5; fo += wind * 0.6; }
          if (A === 'slam' || A === 'roar' || A === 'summon') { const up = A === 'slam' ? wind : hit; ar += up * 0.7; fo += up * 0.8; }
          if (A === 'leap' || A === 'grab') { ar += hit * 1.1; fo += hit * 0.3; }
          this.R('arm' + N, ar, 0, sx * flail * 0.3); this.R('fore' + N, fo * 0.8 - fl2 * 0.2); this.R('hand' + N, -fl2 * 0.7 * mv);
        } else {
          let ax = -sw * amp * 0.6 + breath * 0.03 + (S.armFwd ?? 0) + lean * 0.5, az = sx * (0.04 + (S.armOut ?? 0) + breath * 0.02), ay = 0, fx = 0.08 + (S.elbow ?? 0) + mv * 0.15 + run * 0.3, hxw = 0;
          const main = (A === 'swipe' && s === 1) || (A === 'swipe2' && s === 0) || (A === 'throw' && s === 1);
          if (main && A !== 'throw') { ax += wind * 1.3 + hit * 1.2; az += sx * (wind * 0.8 - hit * 0.3); ay = sx * hit * 0.5; fx += wind * 0.8 - hit * 0.2; }
          else if (A === 'swipe' || A === 'swipe2') { ax += -hit * 0.5 + wind * 0.4; fx += 0.4 * hold; }
          if (A === 'throw') { if (main) { ax += wind * 2.6 + hit * 1.2; fx += wind * 0.8; } else ax += wind * 0.8; }
          if (A === 'slam') { ax += wind * 2.7 + hit * 1.0; az -= sx * 0.15 * hold; fx += wind * 0.5; }
          if (A === 'cast') { ax += wind * 0.4 + hit * 1.4; az += sx * wind * 0.6; fx += wind * 1.0; hxw = -hit * 0.6; }
          if (A === 'roar' || A === 'nova' || A === 'breath') { ax += hit * 0.25 + wind * 0.5; az += sx * (hit * (A === 'nova' ? 0.9 : 0.5) + 0.05); fx += hit * 0.6 + wind * 0.8; }
          if (A === 'summon' || A === 'channel') { ax += hold * 1.8 + sin(t * 9 + s) * 0.08; az += sx * hold * 0.6; fx += hold * 0.3; }
          if (A === 'grab' || A === 'thrust' || A === 'leap') { ax += wind * 0.6 + hit * 1.5; az += sx * (wind * 0.7 + hit * 0.1); fx += wind * 0.8; }
          if (A === 'charge' || A === 'spin') { az += sx * hold * (A === 'spin' ? 1.2 : 0.3); ax -= hold * 0.4; }
          if (A === 'bite' || A === 'stomp') { az += sx * hold * 0.4; ax += hit * 0.3; }
          ax += fl * 0.8 + flail * 0.8 + W.cower * 1.2 + W.fear * 0.6; az += sx * (flail * 0.8 + W.fear * 0.4); fx += flail * 0.5 + W.cower * 1.2 + W.fear * 0.8 - W.stun * 0.1;
          ax += W.stun * 0.2 + hx * 0.8;
          this.R('arm' + N, ax, ay, az); this.R('fore' + N, fx); this.R('hand' + N, hxw + sin(t * 3 + s) * 0.08);
        }
      }
    } else if (this.rig === 'crawler') {
      if (hips) { hips.position.y += sin(ph * 2) * 0.02 * H * mv + breath * 0.015 * H - crouch * H * 0.5 + rise * H * 2; hips.position.z -= lunge * H * 0.6; }
      const rear = ((A === 'roar' || A === 'cast' || A === 'summon' || A === 'nova' ? hold * 0.25 : 0) + wind * 0.25) * (this.legs.length ? 1 : 0.35);
      if (this.air > 0.001 && hips) { hips.position.y += this.air * (m.asset.meta.lift ?? H); this.R('hips', -0.15 * this.air); }
      this.R('hips', rear - hit * lean * 0.5 + this.hitX * 0.5, twist * 0.4, this.hitZ * 0.5 + sin(ph) * 0.04 * mv);
      this.R('chest', this.hitX * 0.4 - lean * 0.3, twist * 0.4 + this.lookY * 0.3, 0);
      this.R('head', this.lookP * 0.5 + wind * 0.3, this.lookY * 0.4 + tw, 0);
      this.R('abdomen', sin(t * 2.2) * 0.04 + sin(ph * 2) * 0.05 * mv + -(A === 'cast' || A === 'summon' ? hold * 0.3 : 0) - rear * 0.8, sin(t * 1.3) * 0.06, 0);
      for (let s = 0; s < 2; s++) {
        const N = s ? 'R' : 'L', sx = s ? 1 : -1; const main = !((A === 'swipe' && s === 0) || (A === 'swipe2' && s === 1));
        const k = main ? 1 : 0.3; const fl = sin(t * 14 + s * 2) * flail;
        this.R('arm' + N, (wind * 0.5 + hit * 0.1) * k + sin(t * 2 + s) * 0.05 + fl * 0.3 + W.held * 0.3, sx * (-(wind * 0.4) + hit * 0.3) * k, 0);
        this.R('fore' + N, wind * 0.2 * k - hit * 0.1 * k, -sx * (0.2 * wind - 0.2 * hit) * k, 0);
      }
    } else if (this.rig === 'flyer' || this.rig === 'floater') {
      const fly = this.rig === 'flyer';
      if (hips) hips.position.y += sin(t * (fly ? this.flapRate() : 1.8)) * (fly ? -0.06 : 0.08) * H + rise * H;
      body.rotation.x = -(clamp(sp / 8, 0, 1) * (fly ? 0.35 : 0.3)) - lean * 0.6 + this.hitX * 0.6 + clamp(I.vy * 0.03, -0.3, 0.3) * (fly ? 1 : 0);
      body.rotation.z = clamp(I.turn * 0.25, -0.6, 0.6) + this.hitZ * 0.6 - I.strafe * 0.3;
      body.position.z -= lunge * 0.5;
      this.R('chest', breath * 0.04 - lean * 0.3, twist * 0.4, 0); this.R('spine', -lean * 0.3, twist * 0.3, 0);
      this.R('neck', this.lookP * 0.4 + lean * 0.3, this.lookY * 0.4, 0); this.R('neck2', this.lookP * 0.2, this.lookY * 0.2, 0);
      this.R('head', this.lookP * 0.4 + this.hitX * 0.5, this.lookY * 0.4 + tw, W.stun * 0.3);
      for (let s = 0; s < 2; s++) {
        const N = s ? 'R' : 'L', sx = s ? 1 : -1; const fl = sin(t * 14 + s * 2) * flail;
        const reach = A === 'grab' || A === 'leap' || A === 'bite' || A === 'thrust' ? hit : 0;
        this.R('thigh' + N, reach * 1.3 + wind * 0.3 + sin(t * 2 + s) * 0.05 + fl * 0.5, 0, sx * 0.1); this.R('shin' + N, reach * 0.5); this.R('foot' + N, reach * 0.4);
        const main = !((A === 'swipe' && s === 0) || (A === 'swipe2' && s === 1)); const k = main ? 1 : 0.3;
        const up = A === 'summon' || A === 'channel' || A === 'nova' || A === 'roar' ? hold : 0;
        this.R('arm' + N, (wind * 0.8 + hit * 1.3) * k * (1 - up) + up * 1.2 + sin(t * 1.8 + s) * 0.08 + fl * 0.6 - mv * 0.3, 0, sx * (0.1 + wind * 0.6 + up * 0.8 + flail * 0.6));
        this.R('fore' + N, 0.3 + wind * 0.7 - hit * 0.2);
      }
    } else if (this.rig === 'serpent' || this.rig === 'turret') {
      const segs = this.segCache ||= m.bones.filter((b) => /^seg\d+$/.test(b.name));
      const n = segs.length || 1;
      segs.forEach((b, i) => {
        const f = (i + 1) / n;
        const sway = sin(t * 1.6 - i * 0.7) * 0.07 + sin(ph * 0.5 - i) * 0.08 * mv;
        this.R(b, (-lean * 1.6 + this.hitX * 1.2 + (i < n / 2 ? wind * 0.5 : -wind * 0.3)) / n * 1.5 - (W.stun * 0.6) / n, (sway + (twist + this.lookY) / n) * (0.5 + f), (this.hitZ + sin(t * 1.1 - i * 0.5) * 0.05 * n * 0.5) / n);
      });
      this.R('head', this.lookP * 0.6 + lean * 0.6 + wind * 0.2, this.lookY * 0.3 + tw, 0);
      if (hips && this.rig === 'serpent') hips.position.z -= lunge * 0.3;
    }

    // multi legs
    for (const l of this.legs) {
      const p = ph * 1.3 + l.i * 2.4 + (l.sx > 0 ? PI : 0);
      const gait = m.asset.meta.gait ?? 1;
      const sw = sin(p) * 0.22 * mv * gait, lf = max(0, cos(p)) * 0.2 * mv * gait - this.air * 0.3;
      const fl = sin(t * 16 + l.i * 1.3 + l.sx) * (flail + W.stun * 0.15);
      const front = l.i === 0 ? (A === 'roar' || A === 'grab' || A === 'leap' || A === 'summon' ? hold : wind * 0.5) : 0;
      const dd = D >= 0 ? sm(0, 0.8, D) : 0;
      // rotation about Y: for a leg pointing +x, +y rotation moves tip toward -z (forward)
      this.R(l.a, 0, l.sx * (sw + front * 0.2), l.sx * (lf + fl * 0.25 + front * 0.35 + crouch * 0.3 + dd * 0.3));
      this.R(l.b, 0, 0, l.sx * (-lf * 0.5 + fl * 0.3 - dd * 0.8 + front * 0.2));
      this.R(l.c, 0, 0, l.sx * (-dd * 0.6 + fl * 0.2));
    }
    // wing cases of ground insects open when they take off
    if (this.b.shellL || (this.b.wingL && this.rig !== 'flyer')) {
      this.air = damp(this.air, D < 0 && (A === 'leap' || A === 'charge') ? (I.actT > I.windup * 0.6 && I.actT < 0.85 ? 1 : 0) : 0, 12, dt);
      for (let s = 0; s < 2; s++) { const sx = s ? 1 : -1; this.R(s ? 'shellR' : 'shellL', -0.4 * this.air, sx * 0.45 * this.air, sx * 0.25 * this.air); }
    }
    // wings
    if (this.b.wingL && m.asset.meta.tuck) {
      const f = t * this.flapRate(); const amp = (m.asset.meta.flap ?? 0.6) * this.air;
      for (let s = 0; s < 2; s++) {
        const N = s ? 'R' : 'L', sx = s ? 1 : -1;
        for (const w of ['wing', 'wfore', 'whand']) this.b[w + N]?.scale.setScalar(w === 'wing' ? max(0.05, this.air) : 1);
        this.R('wing' + N, 0, 0, sx * sin(f) * amp); this.R('wfore' + N, 0, 0, sx * sin(f - 0.9) * amp * 0.5);
      }
    } else if (this.b.wingL) {
      const rate = this.flapRate(); const f = t * rate; const glide = this.rig === 'flyer' ? 1 : 0.25 + hold * 0.75;
      const amp = (this.m.asset.meta.flap ?? 0.7) * glide * (D >= 0 ? 0 : 1);
      for (let s = 0; s < 2; s++) {
        const N = s ? 'R' : 'L', sx = s ? 1 : -1; const a = sin(f) * amp + wind * 0.4 + (this.rig === 'flyer' ? 0 : -0.2);
        const fold = this.rig === 'flyer' ? (A === 'charge' || A === 'leap' ? hit * 0.6 : 0) : 0.5 * (1 - hold);
        this.R('wing' + N, 0, -sx * fold * 0.8 + sx * sin(f + 1) * 0.1, sx * a);
        this.R('wfore' + N, 0, sx * fold * 1.2, sx * sin(f - 0.9) * amp * 0.6);
        this.R('whand' + N, 0, -sx * fold * 1.4, sx * sin(f - 1.8) * amp * 0.6);
      }
    }
    for (const e of this.extraArms) {
      const o = sin(t * 2.5 + e.k * 2 + e.sx); const k = (e.k % 2 ? -1 : 1);
      this.R(e.a, o * 0.12 + wind * 0.9 + hit * (1.0 + 0.3 * k) + sin(ph + e.k) * 0.3 * mv + sin(t * 14 + e.k) * flail * 0.6, -e.sx * hit * 0.4, e.sx * (0.1 + wind * 0.5 + o * 0.05));
      this.R(e.f, 0.3 + wind * 0.6 + o * 0.1);
    }
    for (const c of this.chains) {
      const n = c.bones.length;
      c.bones.forEach((b, i) => {
        const f = (i + 1) / n;
        if (c.kind === 'tail') this.R(b, sin(t * 1.5 - i * 0.6) * 0.03 + (wind * 0.08 - hit * 0.05) * leanAmt + (this.rig === 'flyer' ? -0.05 : 0), sin(t * 1.8 - i * 0.7 + c.ph) * (0.08 + 0.08 * f) * (1 + mv * 0.5) - clamp(I.turn, -3, 3) * 0.06 + twist * 0.3, 0);
        else if (c.arm) {
          const { lift, fore, low, root } = c.arm; const amp = m.asset.meta.tentAmp ?? 1;
          const k = amp * (1 + (wind + hit) * 0.8 + mv * 0.6) * (D >= 0 ? 0.2 : 1) * (i ? 1 : root);
          // arms draw up while winding up; on the strike the front ones lash forward and down, the rest brace outward
          const front = max(0, fore);
          let up = (0.5 + 0.5 * sin(t * 2.2 + c.ph - i * 0.8)) * 0.22 * k - 0.06 * k + max(0, sin(ph - i + c.ph)) * 0.15 * mv * amp;
          up += (wind * 0.22 + hit * (0.12 - 0.4 * front)) * amp * (i ? 1 : root) * (D >= 0 ? 0 : 1);
          up = max(up, -low / n) + flail * sin(t * 12 + i) * 0.2;
          const side = (sin(t * 1.7 + c.ph * 2 - i * 0.7) * 0.16 + sin(ph - i + c.ph) * 0.12 * mv) * k;
          b.quaternion.setFromAxisAngle(UP, side).multiply(_q.setFromAxisAngle(lift, up));
        }
        else if (c.kind === 'ant') this.R(b, sin(t * 5 + c.ph - i) * 0.08 + wind * 0.2, sin(t * 3.3 + c.ph) * 0.1, 0);
        else {
          const k = (m.asset.meta.tentAmp ?? 1) * (1 + (wind + hit) * 0.8 + mv * 0.6) * (D >= 0 ? 0.2 : 1);
          const reach = c.kind === 'tent' ? (hit * 0.25 - wind * 0.2) * (m.asset.meta.tentAmp ?? 1) : 0;
          this.R(b, sin(t * 2.2 + c.ph - i * 0.8) * 0.16 * k + sin(ph - i + c.ph) * 0.08 * mv + reach + flail * sin(t * 12 + i) * 0.2, sin(t * 1.7 + c.ph * 2 - i * 0.7) * 0.16 * k, cos(t * 1.9 + c.ph - i * 0.9) * 0.14 * k);
        }
      });
    }
    for (const j of this.jaws) {
      const side = j.userData.side ?? (j.userData.side = j.name.includes('L') && j.name !== 'jaw' ? -1 : j.name.endsWith('R') ? 1 : 0);
      const o = (clamp(jaw, -0.1, 0.9) * (D >= 0 ? 0.5 : 1) + (D >= 0 ? 0.3 : 0)) * ((m.asset.meta.jawMax ?? 0.6) / 0.6);
      if (side) this.R(j, 0, -side * (o + sin(t * 8) * 0.05), 0); else if (j.name === 'jawU') this.R(j, o * 0.6); else this.R(j, -o * 0.7);
    }
    for (const c of this.claws) this.R(c, -(0.1 + sin(t * 3) * 0.1 + wind * 0.5 - hit * 0.2));
    this.spinners.forEach((b, i) => { const d = i % 2 ? -1 : 1; this.R(b, i % 2 ? t * 0.7 : 0, t * (0.8 + i * 0.3) * d + hold * I.actT * 6 * d, i % 2 ? 0.3 : sin(t + i) * 0.2); });
    for (const s of this.sacs) s.scale.setScalar(1 + sin(t * 3) * 0.05 + wind * 0.35 + (A === 'nova' || A === 'summon' ? hold * 0.2 : 0));

    if (shake > 0.01) { body.position.x += (Math.random() - 0.5) * 0.04 * shake * H; this.R('chest', (Math.random() - 0.5) * 0.2 * shake, (Math.random() - 0.5) * 0.2 * shake, 0); this.R('head', 0, (Math.random() - 0.5) * 0.4 * shake, 0); }
    if (W.held > 0.01) { body.rotation.x += sin(t * 3) * 0.3 * W.held; body.rotation.z += sin(t * 2.3) * 0.3 * W.held; }
    if (W.air > 0.01 && this.rig !== 'flyer' && this.rig !== 'floater') body.rotation.x += W.air * 0.5;

    if (this.ik.length && D < 0) {
      let w = 1 - clamp(W.held + W.air + W.down);
      if (A === 'leap') w *= 1 - hit;
      const quad = this.rig === 'quad';
      const cyc = (ph / (2 * PI));
      const strideLen = this.stride * (1 + run * 0.6) * 0.5;
      const duty = 0.62 - run * 0.2;
      for (const l of this.ik) {
        let lw = w;
        if (l.front && (A === 'slam' || A === 'roar' || A === 'summon')) lw *= 1 - (A === 'slam' ? wind : hit); // planted until the body rears
        else if (l.front && (A === 'grab' || (A === 'swipe' && l.sx > 0) || (A === 'swipe2' && l.sx < 0))) lw *= 1 - hold;
        const off = quad && l.front ? l.off + (l.sx < 0 ? -0.2 : 0.1) * run : quad && l.sx > 0 ? 0.5 - 0.3 * run : l.off;
        const u = (((cyc + off) % 1) + 1) % 1; let z: number, y = 0, pitch = 0;
        if (u < duty) { z = (u / duty - 0.5) * 2; }
        else { const v = (u - duty) / (1 - duty); const e = v * v * (3 - 2 * v); z = 1 - 2 * e; y = sin(v * PI); pitch = -sin(v * PI) * 0.5 + (v > 0.6 ? (v - 0.6) * 0.6 : 0); }
        const len = strideLen * duty * mv * 1.6;
        _t.copy(l.rest);
        _t.x += l.sx * (S.wide ?? 0) * H;
        _t.z += z * len * 0.5 * (1 - abs(I.strafe) * 0.7) + (S.stagger ?? 0) * H * l.sx * (1 - mv);
        _t.x += z * len * 0.3 * I.strafe;
        _t.y += y * H * (0.12 + run * 0.12) * mv;
        if (A === 'stomp' && l.sx > 0 && !l.front) { _t.y += wind * 0.4 * H; _t.z -= wind * 0.15 * H; }
        this.solve(l, _t, lw, pitch * mv);
      }
    }
    // knockdown / death fall
    const fall = D >= 0 ? this.deathFall(D) : W.down;
    if (fall > 0.001) this.applyFall(fall, D);
  }
  /** model-space transform of a bone (relative to mesh) */
  private fk(b: THREE.Object3D, pos: THREE.Vector3, q: THREE.Quaternion) {
    pos.set(0, 0, 0); q.identity();
    const chain = this.fkc; chain.length = 0; let o: THREE.Object3D | null = b; while (o && o !== this.m.mesh) { chain.push(o); o = o.parent; }
    for (let i = chain.length - 1; i >= 0; i--) { pos.add(_d.copy(chain[i].position).applyQuaternion(q)); q.multiply(chain[i].quaternion); }
  }
  private fkc: THREE.Object3D[] = [];
  private solve(l: Leg, target: THREE.Vector3, w: number, pitch: number) {
    if (w <= 0.001) return;
    this.fk(l.up.parent!, _a, _qp); _a.add(_d.copy(l.up.position).applyQuaternion(_qp));
    _n.subVectors(target, _a); let dist = _n.length(); _n.divideScalar(dist || 1);
    const mx = (l.l1 + l.l2) * 0.999; dist = clamp(dist, abs(l.l1 - l.l2) + 1e-3, mx);
    const along = (l.l1 * l.l1 - l.l2 * l.l2 + dist * dist) / (2 * dist); const h = Math.sqrt(max(0, l.l1 * l.l1 - along * along));
    _p.copy(l.pole).applyQuaternion(_qp); _p.addScaledVector(_n, -_p.dot(_n)).normalize();
    _k.copy(_a).addScaledVector(_n, along).addScaledVector(_p, h);
    _c.copy(_a).addScaledVector(_n, dist);
    _q.setFromUnitVectors(l.d1, _b.subVectors(_k, _a).normalize()); // model space
    _q2.copy(_qp).invert().multiply(_q); l.up.quaternion.slerp(_q2, w);
    _qp.copy(_q);
    _q.setFromUnitVectors(l.d2, _b.subVectors(_c, _k).normalize());
    _q2.copy(_qp).invert().multiply(_q); l.lo.quaternion.slerp(_q2, w);
    _q2.setFromAxisAngle(_b.set(1, 0, 0), pitch); _q.invert().multiply(_q2); l.end.quaternion.slerp(_q, w);
  }
  private segCache?: THREE.Bone[];
  private air = 0;
  private flapRate() { return this.m.asset.meta.flapRate ?? 9; }

  private deathFall(d: number) {
    const x = clamp((d - 0.15) / 0.6); // accelerate then small bounce
    const b = d > 0.75 ? abs(sin((d - 0.75) * 12)) * 0.06 * Math.exp(-(d - 0.75) * 6) : 0;
    return x * x - b;
  }
  private applyFall(f: number, D: number) {
    const body = this.m.body, H = this.hipY, side = this.deathSide; const meta = this.m.asset.meta;
    const thick = meta.thick ?? H * 0.25;
    if (this.rig === 'biped' && !meta.thero) {
      const back = this.deathKind !== 1;
      const buckle = D >= 0 ? sm(0, 0.3, D) * (1 - f * 0.7) : 0;
      if (this.b.hips) this.b.hips.position.y -= buckle * 0.3 * H;
      for (const N of ['L', 'R']) { const s = N === 'L' ? -1 : 1; this.R('thigh' + N, buckle * 0.9 + f * (N === 'L' ? 0.12 : 0.0), 0, s * f * 0.2); this.R('shin' + N, -buckle * 1.5 - f * (N === 'L' ? 0.25 : 0.05)); this.R('arm' + N, f * (back ? -0.1 : 2.4), 0, s * f * 0.9); this.R('fore' + N, -f * 0.2); }
      this.R('head', (back ? 0.3 : -0.2) * f, side * 0.8 * f, 0); this.R('spine', -buckle * 0.4);
      body.rotation.x = (back ? 1 : -1) * f * 1.45; body.rotation.z = side * f * 0.15; body.position.y = f * thick;
    } else if (this.rig === 'quad' && meta.roll) {
      body.rotation.z = side * f * PI * 0.95; body.position.y = f * H * 2.4 + sin(clamp(f) * PI) * H * 0.5; body.position.x = side * f * H * 0.3;
      this.R('thighL', 0.3 * f, 0, 0.5 * f); this.R('thighR', -0.3 * f, 0, -0.5 * f); this.R('armL', -0.3 * f, 0, 0.5 * f); this.R('armR', 0.3 * f, 0, -0.5 * f);
    } else if (this.rig === 'quad' || meta.thero) {
      body.rotation.z = side * f * 1.45; body.position.y = f * thick; body.position.x = side * f * H * 0.8;
      const kick = D >= 0 ? Math.exp(-D * 1.5) * sin(D * 20) * 0.3 : 0;
      this.R('thighL', 0.4 * f + kick); this.R('thighR', -0.3 * f - kick); this.R('armL', 0.5 * f - kick); this.R('armR', -0.2 * f + kick); this.R('neck', -0.3 * f, 0, 0); this.R('head', 0, 0, 0);
    } else if (this.rig === 'crawler') {
      if (!this.legs.length) { body.position.y = -f * H * 0.2; body.rotation.z = side * f * 0.1; }
      else if (D >= 0 && this.deathKind === 1) { body.rotation.z = f * PI * 0.95; body.position.y = f * (H + thick) + sin(clamp(f) * PI) * H; }
      else { body.position.y = -f * H * 0.55; body.rotation.z = side * f * 0.15; }
    } else if (this.rig === 'flyer') {
      // sprawls on its belly with the wings spread on the ground
      const roll = side * f * 0.12;
      body.rotation.z = roll; body.rotation.x = 0; body.position.y = f * ((meta.rest ?? 0) - H * 0.3);
      this.R('neck', 0.05 * f, side * 0.3 * f); this.R('head', 0.05 * f, side * 0.3 * f); this.R('jaw', 0.2 * f);
      this.R('thighL', -0.3 * f); this.R('thighR', -0.3 * f);
      for (let s = 0; s < 2; s++) {
        const N = s ? 'R' : 'L', sx = s ? 1 : -1;
        this.R('wing' + N, 0, sx * 0.15 * f, -sx * 0.4 * f - roll); this.R('wfore' + N, 0, -sx * 0.2 * f, sx * 0.05 * f); this.R('whand' + N, 0, sx * 0.3 * f, sx * 0.2 * f);
      }
    } else if (this.rig === 'floater') {
      body.rotation.x = -f * 1.3; body.rotation.z = side * f * 0.3;
      body.position.y = f * (meta.rest ?? 0) + f * 0.3;
      this.R('wingL', 0, 0, -0.3 * f); this.R('wingR', 0, 0, 0.3 * f);
    } else {
      const segs = this.segCache || []; for (const b of segs) this.R(b, (-f * 1.5) / max(1, segs.length) * 1.2, 0, (side * f * 0.8) / max(1, segs.length));
      if (this.rig === 'turret') body.position.y = -f * H * 0.3;
    }
  }
}
const mixq = (run: number) => PI * 0.5 + (1 - run) * PI * 0.5 + run * 0.6;
