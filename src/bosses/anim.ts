import * as THREE from 'three';
import type { Rig } from './model';

export type Plan = 'biped' | 'beast' | 'theropod' | 'dragon' | 'spider' | 'kraken';
export type Act = 'none' | 'roar' | 'slam' | 'swipe' | 'swipeL' | 'bite' | 'breath' | 'cast' | 'throw' | 'stomp' | 'leap' | 'charge' | 'spin' | 'summon' | 'stagger' | 'dead' | 'burrow';

/** Pose channels. lean>0 forward, twist>0 to the left, arm*>0 raises forward, out*>0 raises sideways, jaw>0 opens, crouch in heights, head>0 looks up. */
const CH = ['lean', 'twist', 'roll', 'crouch', 'push', 'head', 'look', 'jaw', 'armR', 'armL', 'outR', 'outL', 'elbow', 'legR', 'legL', 'tail', 'wing', 'shake', 'reach'] as const;
type Ch = (typeof CH)[number];
type Pose = Partial<Record<Ch, number>>;

interface ActDef { wind: Pose; hit: Pose; clip?: string }
const ACTS: Record<Exclude<Act, 'none'>, ActDef> = {
  roar: { wind: { lean: 0.25, head: -0.3, crouch: 0.05, outR: 0.2, outL: 0.2 }, hit: { lean: -0.3, head: 0.45, jaw: 1, outR: 0.9, outL: 0.9, armR: 0.3, armL: 0.3, shake: 1, wing: 1, tail: 0.3 } },
  slam: { wind: { lean: -0.4, armR: 2.5, armL: 2.5, head: 0.3, jaw: 0.8, crouch: 0.02, elbow: 0.3 }, hit: { lean: 0.95, armR: 1.1, armL: 1.1, crouch: 0.2, head: 0.1, jaw: 0.6, push: 0.12 } },
  swipe: { wind: { twist: -0.7, outR: 1.2, armR: 0.5, lean: -0.1, jaw: 0.5 }, hit: { twist: 0.8, outR: 0.3, armR: 1.4, lean: 0.3, push: 0.06, jaw: 0.8 }, clip: 'attack' },
  swipeL: { wind: { twist: 0.7, outL: 1.2, armL: 0.5, lean: -0.1, jaw: 0.5 }, hit: { twist: -0.8, outL: 0.3, armL: 1.4, lean: 0.3, push: 0.06, jaw: 0.8 } },
  bite: { wind: { lean: -0.2, head: 0.35, jaw: 1, push: -0.08, crouch: 0.04 }, hit: { lean: 0.35, head: -0.35, jaw: 0.1, push: 0.16, crouch: 0.06 }, clip: 'attack' },
  breath: { wind: { lean: -0.3, head: 0.5, jaw: 0.4, crouch: -0.02, outR: 0.4, outL: 0.4, wing: 0.6 }, hit: { lean: 0.3, head: -0.05, jaw: 1, push: 0.06, shake: 0.6, outR: 0.6, outL: 0.6, armR: -0.3, armL: -0.3, wing: 0.8 } },
  cast: { wind: { lean: -0.15, armR: 0.4, outR: 0.6, twist: -0.4, jaw: 0.5, head: 0.2 }, hit: { lean: 0.25, armR: 1.5, armL: 1.2, twist: 0.3, jaw: 0.9, push: 0.05, reach: 1 } },
  throw: { wind: { lean: 0.5, crouch: 0.12, armR: 0.6, twist: -0.5 }, hit: { lean: 0.2, armR: 1.8, twist: 0.6, jaw: 0.6, reach: 1 } },
  stomp: { wind: { legR: 1, lean: -0.15, roll: 0.12, outR: 0.5, outL: 0.5, crouch: -0.03 }, hit: { legR: 0, lean: 0.25, crouch: 0.1, jaw: 0.6 } },
  leap: { wind: { crouch: 0.16, lean: 0.4, armR: -0.5, armL: -0.5 }, hit: { crouch: -0.04, lean: 0.1, armR: 1.8, armL: 1.8, jaw: 1, legR: 0.5, legL: 0.5, wing: 1 }, clip: 'leap' },
  charge: { wind: { crouch: 0.1, lean: 0.35, head: -0.3, push: -0.06, shake: 0.4 }, hit: { lean: 0.45, head: -0.25, jaw: 0.6, armR: 0.6, armL: 0.6 } },
  spin: { wind: { twist: -0.8, tail: -1, crouch: 0.06, outR: 1, outL: 1 }, hit: { twist: 0.8, tail: 1.2, outR: 1.3, outL: 1.3, lean: 0.15 } },
  summon: { wind: { crouch: 0.1, lean: 0.4, head: -0.3 }, hit: { lean: -0.25, head: 0.5, jaw: 1, armR: 2.2, armL: 2.2, outR: 0.6, outL: 0.6, shake: 0.7, wing: 1 } },
  stagger: { wind: { lean: -0.35, head: 0.4, roll: 0.15, jaw: 0.8 }, hit: { lean: 0.55, crouch: 0.18, head: -0.4, roll: 0.1, jaw: 0.4, armR: 0.3, armL: 0.3, outR: 0.3, outL: 0.3 } },
  dead: { wind: { lean: -0.3, head: 0.5, jaw: 1, shake: 1 }, hit: { lean: 0.5, crouch: 0.25, head: -0.5, jaw: 0.6, roll: 0.2 }, clip: 'death' },
  burrow: { wind: { lean: -0.3, crouch: -0.05, armR: 2, armL: 2 }, hit: { lean: 0.9, crouch: 0.3, head: -0.6 } },
};

const ease = (t: number) => t * t * (3 - 2 * t);
const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

export class Animator {
  plan: Plan;
  speed = 0; // 0..1+ locomotion
  lookYaw = 0; lookPitch = 0;
  flying = false;
  rage = 0;
  act: Act = 'none';
  private t = 0; private at = 0; private wind = 1; private hold = 0; private rec = 0.6;
  private pose = Object.fromEntries(CH.map((c) => [c, 0])) as Record<Ch, number>;
  private flinch = 0; private flinchDir = 1;
  private gait = 0; private loco = 0; private usingClip = false; private fall = 0;
  private yawS = 0; private pitchS = 0;
  onStep?: (side: number) => void;
  /** Scales procedural motion for this body. */
  amp = 1;

  constructor(public rig: Rig, plan: Plan = 'biped') { this.plan = plan; this.t = Math.random() * 10; }

  /** Start an action: anticipation for `wind` s, strike held `hold` s, recover over `rec` s. */
  start(act: Act, wind: number, hold = 0.15, rec = 0.6, clip?: string) {
    this.act = act; this.at = 0; this.wind = Math.max(0.05, wind); this.hold = hold; this.rec = rec;
    this.usingClip = false;
    if (act === 'none') return;
    const c = clip ?? ACTS[act].clip;
    if (c && this.rig.has(c)) {
      const total = act === 'dead' ? Math.max(this.rig.clipLength(c), wind + 1.5) : wind + hold + rec;
      this.rig.play(c, 0.15, { once: true, dur: total }); this.usingClip = true;
    }
  }
  stop() { this.act = 'none'; this.usingClip = false; }
  hit(strength = 1) { this.flinch = Math.min(1.5, this.flinch + strength); this.flinchDir = Math.random() < 0.5 ? -1 : 1; }
  get busy() { return this.act !== 'none'; }

  update(dt: number) {
    const r = this.rig; const H = r.def.height; this.t += dt; const t = this.t;
    // locomotion clip
    this.loco += (clamp01(this.speed) - this.loco) * (1 - Math.exp(-6 * dt));
    if (!this.usingClip) {
      if (this.flying && r.has('fly')) r.play('fly', 0.5);
      else if (this.speed > 1.15 && r.has('run')) r.play('run', 0.3, { speed: Math.min(1.5, this.speed / 1.6) });
      else if (this.speed > 0.12 && r.has('walk')) r.play('walk', 0.3, { speed: THREE.MathUtils.clamp(this.speed, 0.5, 1.8) });
      else r.play('idle', 0.35);
    }
    // action envelope
    let target: Pose = {}; let k = 10;
    if (this.act !== 'none') {
      const d = ACTS[this.act]; this.at += dt; const a = this.at;
      if (a < this.wind) { target = d.wind; k = 5 / this.wind + 2; }
      else if (a < this.wind + this.hold + 0.12) { target = d.hit; k = 40; }
      else if (this.act === 'dead') { target = d.hit; k = 4; }
      else if (a < this.wind + this.hold + 0.12 + this.rec) k = 5 / this.rec;
      else { this.act = 'none'; this.usingClip = false; }
    }
    const clipK = this.usingClip ? (this.act === 'dead' ? 0 : 0.35) : 1;
    const f = 1 - Math.exp(-k * dt);
    for (const c of CH) this.pose[c] += ((target[c] ?? 0) * clipK - this.pose[c]) * f;
    const p = this.pose;
    this.flinch *= Math.exp(-7 * dt);
    this.yawS += (this.lookYaw - this.yawS) * (1 - Math.exp(-4 * dt)); this.pitchS += (this.lookPitch - this.pitchS) * (1 - Math.exp(-4 * dt));

    const rate = 1.6 / Math.sqrt(Math.max(1, H / 4)) + 0.5;
    const prev = Math.sin(this.gait); this.gait += dt * rate * 2.2 * (0.4 + this.speed); const g = Math.sin(this.gait);
    if (this.loco > 0.3 && Math.sign(prev) !== Math.sign(g)) this.onStep?.(g > 0 ? 1 : -1);

    const A = this.amp; const br = Math.sin(t * (1.2 + rate * 0.5)) * (1 + this.rage);
    const sh = p.shake * (Math.sin(t * 38) * 0.5 + Math.sin(t * 23) * 0.5) * 0.05;
    const fl = this.flinch * 0.12;
    const lean = (p.lean - fl) * A + br * 0.015, twist = (p.twist + fl * this.flinchDir) * A + sh, roll = p.roll * A;
    const look = THREE.MathUtils.clamp(this.yawS, -1, 1) * (this.act === 'dead' ? 0 : 1), headUp = p.head * A + THREE.MathUtils.clamp(this.pitchS, -0.5, 0.6) * 0.6;
    const jaw = Math.max(p.jaw, 0.08 + 0.06 * br + this.rage * 0.1);
    const sway = Math.sin(t * 0.9) * 0.25 + g * 0.3 * this.loco;

    r.move(0, -p.crouch * H * A + (r.has('walk') ? 0 : Math.abs(g) * 0.02 * H * this.loco), -p.push * H * A);
    const spine = (s: number) => {
      if (r.chains.has('spine')) r.rotChain('spine', -lean * s, twist * s, roll * s);
      else { r.rot('spine', -lean * s * 0.5, twist * s * 0.5, roll * s * 0.5); r.rot('chest', -lean * s * 0.5, twist * s * 0.5, roll * s * 0.5); }
    };
    const neck = (s: number) => {
      if (r.chains.has('neck')) { r.rotChain('neck', headUp * s * 0.6, look * 0.6, sh); r.rot('head', headUp * s * 0.4, look * 0.4, 0); }
      else { r.rot('neck', headUp * s * 0.4, look * 0.4, 0); r.rot('head', headUp * s * 0.6, look * 0.6, sh); }
      r.rot('jaw', -jaw * 0.45, 0, 0);
      r.rot('head2', headUp * 0.5 + Math.sin(t * 1.7) * 0.08, look * 0.7 + Math.sin(t * 1.1) * 0.25, Math.sin(t * 2.3) * 0.08);
    };
    const tail = (s: number) => {
      const c = r.chains.get('tail'); if (!c) return;
      c.forEach((b, i) => r.rot(b, (p.lean * 0.3) / c.length, ((sway + p.tail * 1.5) * s * 1.6) / c.length * (0.6 + (i / c.length)) + Math.sin(t * 1.3 - i * 0.5) * 0.02, 0));
    };
    const arms = (s: number) => {
      const [gr, gl] = r.def.armGain ?? [1, 1];
      r.rot('armR', p.armR * s * gr, 0, (p.outR * gr + br * 0.02) * s); r.rot('armL', p.armL * s * gl, 0, -(p.outL * gl + br * 0.02) * s);
      r.rot('foreR', (p.elbow + p.armR * 0.15) * s, 0, 0); r.rot('foreL', (p.elbow + p.armL * 0.15) * s, 0, 0);
    };
    const legs = (s: number) => {
      const c = p.crouch * 3 * s;
      r.rot('thighR', c + p.legR * 0.9 * s, 0, 0); r.rot('shinR', -c * 1.6 - p.legR * 0.9 * s, 0, 0); r.rot('footR', c * 0.6, 0, 0);
      r.rot('thighL', c + p.legL * 0.9 * s, 0, 0); r.rot('shinL', -c * 1.6 - p.legL * 0.9 * s, 0, 0); r.rot('footL', c * 0.6, 0, 0);
    };

    switch (this.plan) {
      case 'biped': spine(1); neck(1); arms(1); legs(1); tail(1); break;
      case 'beast': spine(0.8); neck(1); arms(0.6); legs(0.8); tail(1); r.rot('hips', -lean * 0.3, 0, 0); break;
      case 'theropod':
        r.rot('hips', -(lean - p.armR * 0.12 - p.legR * 0.15) * 0.45, twist * 0.3, roll);
        spine(0.5); neck(1.1); arms(0.5); tail(1); r.rot('thighR', p.legR * 0.6, 0, 0); r.rot('shinR', -p.legR * 0.6, 0, 0); break;
      case 'dragon':
        r.rot('hips', -(lean - p.armR * 0.1) * 0.3, twist * 0.3, roll); spine(0.5); neck(1.3); tail(0.8);
        r.rot('wingR', 0, -p.wing * 0.3, p.wing * 0.35 + br * 0.03); r.rot('wingL', 0, p.wing * 0.3, -p.wing * 0.35 - br * 0.03);
        r.rot('armR', p.armR * 0.4 + p.legR * 0.5, 0, 0); r.rot('armL', p.armL * 0.4, 0, 0); break;
      case 'spider':
        r.rot('hips', -(lean - p.armR * 0.15 - p.legR * 0.2) * 0.5, twist * 0.4, roll); neck(0.8); tail(0.6);
        r.rot('armR', p.armR * 0.35 + p.legR * 0.4, twist * 0.3, p.outR * 0.3); r.rot('armL', p.armL * 0.35, twist * 0.3, -p.outL * 0.3);
        r.rot('tailBase', br * 0.03 + p.head * 0.2, 0, 0); break;
      case 'kraken': {
        r.rot('hips', -lean * 0.5, twist * 0.5, roll); r.rot('chest', br * 0.05 - lean * 0.3, 0, Math.sin(t * 0.7) * 0.04); r.rot('head', br * 0.05 + headUp * 0.4, look * 0.4, 0);
        let i = 0;
        for (const [name, c] of r.chains) {
          if (!name.startsWith('tent')) continue; i++;
          const ang = (r.def.tentAngles?.[i - 1] ?? i); const cx = Math.cos(ang), cz = Math.sin(ang);
          const front = clamp01(-cz * 1.5 + 0.3); const sideK = cx > 0 ? p.armR + p.outR : p.armL + p.outL;
          const lift = (sideK * 0.5 + p.reach * 0.8 + p.wing * 0.6 + Math.max(0, -p.lean)) * (0.35 + front * 0.65) - Math.max(0, p.lean) * 0.5 * front;
          c.forEach((b, j) => {
            const w = Math.sin(t * 1.6 - j * 0.8 + i * 1.7) * (0.07 + this.loco * 0.08 + this.rage * 0.04);
            const up = (lift * 1.3) / c.length * (j < 2 ? 1.6 : 0.6) + w * 0.6 + (this.act === 'dead' ? -0.05 : 0);
            // lift around the horizontal axis perpendicular to the tentacle direction
            r.rot(b, -cz * up, w + p.tail * 0.15, cx * up);
          });
        }
        break;
      }
      default: { const never: never = this.plan; void never; }
    }

    // procedural collapse when there is no death clip
    if (this.act === 'dead' && !this.usingClip) {
      this.fall = Math.min(1, this.fall + dt / (1.2 + H / 40));
      const e = this.at < this.wind ? 0 : ease(this.fall) * this.fall;
      if (this.at < this.wind) this.fall = 0;
      if (this.plan === 'spider' || this.plan === 'kraken') { r.body.position.y = -e * H * 0.25; r.body.rotation.z = e * 0.15; }
      else { r.body.rotation.z = e * 1.35; r.body.position.y = e * H * 0.12; }
    }
    r.update(dt);
  }
}
