import { keyed, layered, pose, mirror, tremble, breathe, evalClip, type Clip, type Spec, type Key } from './anim';
import { S, ARM, FORE, THIGH, SHIN, CI, newPose, bend, bendTorso, bendLook, swing, flex, type Pose } from './rig';

const sin = Math.sin;
type V3 = [number, number, number];

/** Fighting stance used as the base of authored ground moves. */
const STANCE: Spec = { pos: [0, -0.07, 0], hips: [4, -18, 0], torso: [8, 10, 0], look: [-8, 8, 0], stepL: [0.17, 0.2, 0, 5], stepR: [0.2, -0.18, 0, 35, 8], armL: [45, 12, -20], elbowL: 110, armR: [30, 14, -20], elbowR: 120, fist: 1 };
const WIDE: Spec = { pos: [0, -0.1, 0], hips: [6, 0, 0], torso: [8, 0, 0], look: [-10, 0, 0], stepL: [0.26, 0.08, 0, 18], stepR: [0.26, -0.08, 0, 18], arms: [20, 18, 0], elbows: 60, fist: 1 };
const PALM: V3 = [-70, 0, 0]; // palm pushed forward

export function buildClips(mo: Record<string, Clip>): Record<string, Clip> {
  const C: Record<string, Clip> = {};
  const use = (name: string, src: string, o: Partial<Clip> = {}) => {
    const m = mo[src]; if (!m) return;
    // sample() reads fist/spread/glow from the source object, so apply them in a wrapper
    const c: Clip = { ...m, name, mask: 'auto', ...o };
    const fist = o.fist ?? 0.3;
    c.sample = (t, out) => {
      m.sample(t, out);
      out[S.fistL] = typeof fist === 'number' ? fist : fist[0]; out[S.fistR] = typeof fist === 'number' ? fist : fist[1];
      out[S.spread] = o.spread ?? 0; out[S.glow] = o.glow ?? 0;
    };
    C[name] = c; return c;
  };
  const K = (name: string, dur: number, keys: Key[], o: Parameters<typeof keyed>[3] = {}) => (C[name] = keyed(name, dur, keys, { mask: 'auto', ...o }));
  const frame = (src: string, u = 0): Pose => evalClip(mo[src], mo[src].dur * u, newPose());

  // ---------- locomotion ----------
  use('idle', 'idle', { fist: 0.25 });
  // planted, chest-out heroic stance carrying the sway of the captured idle
  const heroic = pose({
    pos: [0.01, -0.012, 0], hips: [0, -6, -1.5], torso: [-6, 5, 2], look: [4, 3, -1], shrug: -2,
    stepL: [0.185, 0.06, 0, 10], stepR: [0.19, -0.05, 0, 16],
    armL: [0, 14, -10], elbowL: 20, armR: [-3, 14, -12], elbowR: 26, twist: -10, hands: [4, 0, 0], fist: 1,
  });
  C.idleHero = layered('idleHero', heroic, mo.idle, 0.6, (p, t) => {
    breathe(p, t, 1.1);
    bendLook(p, 0, sin(t * 0.45) * 6);
    for (let s = 0; s < 2; s++) flex(p, FORE[s], sin(t * 0.9 + s * 2) * 3);
  });
  use('guard', 'guard', { fist: 1, mod: (p, t) => breathe(p, t * 2, 1.2) });
  for (const n of ['walk', 'jog', 'run', 'sprint']) use(n, n, { fist: n === 'walk' ? 0.25 : 0.7 });
  use('crouch', 'crouch');
  use('jump', 'jump', { mask: 'full', mod: (p, t, u) => { swing(p, THIGH[0], 0, 45 * u); flex(p, SHIN[0], -70 * u); flex(p, SHIN[1], -25 * u); } });
  K('fall', 1.2, [[0, { hips: [8, 0, 0], torso: [-4, 0, 0], look: [10, 0, 0], arms: [25, 55, 0], elbows: 35, legL: [35, 6, 0], kneeL: 60, legR: [-5, 6, 0], kneeR: 35, foot: -20, fist: 0.2, spread: 0.5 }]], {
    loop: true, mask: 'full',
    mod: (p, t) => {
      for (let s = 0; s < 2; s++) { const w = sin(t * 7 + s * 2); swing(p, ARM[s], s, w * 8, sin(t * 5.3 + s) * 7); swing(p, THIGH[s], s, sin(t * 4 + s * 3) * 8); }
      tremble(p, t * 0.5, 1.2);
    },
  });
  use('land', 'land', { mask: 'auto', fadeIn: 0.05, fadeOut: 0.2 });
  use('dodge', 'dodge', { mask: 'full', fadeIn: 0.06, fadeOut: 0.15, fist: 0.6 });
  use('dodgeSide', 'dodgeSide', { mask: 'full', fadeIn: 0.06, fadeOut: 0.15 });
  use('dead', 'dead', { mask: 'full', hold: true, holdAt: 1, fadeIn: 0.1, fist: 0.3 });
  use('getUp', 'getUp', { mask: 'full', fadeIn: 0.25 });
  use('swim', 'swim', { fist: 0.05 });

  // superhero three-point landing
  const kneel: Spec = { pos: [0, -0.58, 0.02], hips: [38, -10, 0], torso: [22, 8, 0], look: [-45, 4, 0], stepL: [0.24, 0.32, 0, 10], stepR: [0.2, -0.42, 0.02, 10, 60], armR: [62, 8, 0], elbowR: 8, fistR: 1, armL: [-35, 55, 0], elbowL: 20, fistL: 0.3, glow: 1 };
  K('landHard', 1.1, [
    [0, { ...kneel, pos: [0, -0.4, 0.02] }], [0.1, kneel, 'snap'], [0.5, { ...kneel, pos: [0, -0.55, 0.02], look: [-55, 4, 0], glow: 0.4 }],
    [1, { ...WIDE, pos: [0, -0.06, 0], arms: [5, 14, 0], elbows: 25, fist: 0.7, glow: 0, torso: [0, 0, 0], look: [0, 0, 0], hips: [0, 0, 0] }],
  ], { mask: 'full', fadeIn: 0.04, fadeOut: 0.25, hit: 0.08, holdAt: 0.4, limb: 'handR', mod: (p, t, u) => tremble(p, t, 2 * Math.max(0, 1 - u * 4)) });

  // ---------- flight ----------
  K('hover', 4, [[0, { hips: [4, 0, 0], torso: [-4, 0, 0], look: [2, 0, 0], arms: [8, 20, 10], elbows: 22, legL: [14, 4, 0], kneeL: 32, legR: [2, 4, 0], kneeR: 14, foot: -38, fist: 0.45 }]], {
    loop: true, mask: 'full',
    mod: (p, t) => {
      p[S.py] += sin(t * 1.6) * 0.05;
      bend(p, CI.hips, sin(t * 1.6 + 1) * 2, 0, sin(t * 0.9) * 2);
      for (let s = 0; s < 2; s++) { swing(p, ARM[s], s, sin(t * 1.6 + s) * 4, sin(t * 1.6 + 0.5) * 4); swing(p, THIGH[s], s, sin(t * 1.3 + s * 2) * 5); flex(p, SHIN[s], -sin(t * 1.3 + s * 2 + 1) * 6); }
      breathe(p, t);
    },
  });
  const flyMod = (a: number) => (p: Pose, t: number) => {
    for (let s = 0; s < 2; s++) { swing(p, THIGH[s], s, sin(t * 3 + s * 2.5) * 4 * a); flex(p, SHIN[s], -(4 + sin(t * 3.4 + s) * 4) * a); swing(p, ARM[s], s, 0, sin(t * 2.3 + s) * 2.5 * a); }
    bend(p, CI.hips, sin(t * 2) * 1.5, 0, sin(t * 1.3) * 3);
    tremble(p, t * 0.6, 0.5 * a);
  };
  K('fly', 3, [[0, { hips: [62, 0, 0], torso: [-14, 0, 0], look: [-48, 0, 0], arms: [-12, 16, 0], elbows: 12, legL: [-4, 3, 0], kneeL: 22, legR: [4, 3, 0], kneeR: 8, foot: -50, fist: 0.8 }]], { loop: true, mask: 'full', mod: flyMod(1) });
  K('flyFast', 3, [[0, { hips: [82, 0, -6], torso: [-10, -8, 0], look: [-62, 6, 0], armR: [172, 8, 0], elbowR: 4, fistR: 1, armL: [-8, 10, 0], elbowL: 8, fistL: 0.9, legL: [-2, 2, 0], kneeL: 10, legR: [0, 2, 0], kneeR: 3, foot: -60, glow: 0.5 }]], { loop: true, mask: 'full', mod: flyMod(1.6) });

  // ---------- melee (captured) ----------
  const melee = { fist: 1, fadeIn: 0.05, fadeOut: 0.16, glow: 0.25, strike: true };
  // rises into the impact, holds through the follow-through, then eases out
  const drive = (u: number, h: number) => { const k = u < h ? u / h : Math.max(0, 1 - Math.max(0, u - h - 0.2) / (0.8 - h)); return k * k * (3 - 2 * k); };
  const punchy = (h: number, amt: number, turn: number) => (p: Pose, _t: number, u: number) => { // extra drive through the strike
    const k = drive(u, h);
    bendTorso(p, 10 * k * amt, turn * k); bendLook(p, -8 * k * amt, -turn * k * 0.8);
    p[S.pz] -= 0.07 * k * amt; p[S.glow] = 0.2 + 0.6 * k;
  };
  for (const n of ['punch', 'punchAlt', 'punch3', 'punch4', 'hook', 'uppercut']) {
    use(n, n, { ...melee, mod: punchy(mo[n].hit ?? 0.3, n === 'uppercut' ? 0.3 : n === 'punchAlt' ? 0.7 : 1, n === 'punch' ? 8 : 0) });
  }
  for (const n of ['kick', 'kick2', 'kickRound', 'kickSide', 'kickSpin', 'kickTornado', 'kickAir', 'kickFly']) {
    const h = mo[n].hit ?? 0.35;
    use(n, n, { ...melee, mask: 'full', fadeIn: 0.06, mod: (p, _t, u) => { p[S.glow] = 0.2 + 0.7 * drive(u, h); } });
  }

  // ---------- strength moves ----------
  K('slam', 0.95, [
    [0, { ...WIDE }],
    [0.32, { pos: [0, 0.02, -0.04], hips: [-6, 0, 0], torso: [-22, 0, 0], look: [-10, 0, 0], arms: [165, 14, 0], elbows: 45, atL: [-0.1, 0.62, 0.05], atR: [0.1, 0.62, 0.05], stepL: [0.26, 0.08, 0, 18, 25], stepR: [0.26, -0.08, 0, 18, 25], glow: 0.6 }, 'out'],
    [0.46, { pos: [0, -0.56, 0.08], hips: [50, 0, 0], torso: [30, 0, 0], look: [-40, 0, 0], arms: [80, 12, 0], elbows: 5, stepL: [0.3, 0.12, 0, 20], stepR: [0.3, -0.12, 0, 20], glow: 1 }, 'in'],
    [0.68, { pos: [0, -0.52, 0.08], glow: 0.5 }, 'out'],
    [1, { ...WIDE, atL: null, atR: null, glow: 0 }],
  ], { mask: 'full', hit: 0.46, limb: 'both', fadeIn: 0.08, mod: (p, t, u) => { if (u > 0.46) tremble(p, t, 3 * Math.max(0, 1 - (u - 0.46) * 4)); } });
  K('stomp', 0.8, [
    [0, { ...WIDE }],
    [0.35, { pos: [-0.08, 0.0, 0], hips: [-8, 0, -6], torso: [-10, 0, -6], look: [15, 0, 0], legR: [95, 12, 0], kneeR: 105, footR: 10, arms: [30, 45, 0], elbows: 70, glow: 0.5 }, 'out'],
    [0.5, { pos: [0.04, -0.2, 0.06], hips: [14, 0, 4], torso: [24, 0, 4], look: [0, 0, 0], stepR: [0.24, 0.22, 0, 15], arms: [10, 40, 0], elbows: 40, glow: 1 }, 'in'],
    [0.7, { pos: [0.03, -0.17, 0.05], glow: 0.4 }, 'out'],
    [1, { ...WIDE, glow: 0 }],
  ], { mask: 'full', hit: 0.5, limb: 'footR', fadeIn: 0.08 });
  K('clap', 0.8, [
    [0, { ...WIDE }],
    [0.35, { pos: [0, -0.08, -0.05], torso: [-16, 0, 0], look: [5, 0, 0], arms: [80, 85, 0], elbows: 15, twist: 0, fist: 0.1, spread: 0.3, glow: 0.6 }, 'out'],
    [0.5, { pos: [0, -0.16, 0.1], torso: [18, 0, 0], look: [-15, 0, 0], arms: [90, 0, 0], elbows: 10, atL: [-0.03, 0.12, 0.55], atR: [0.03, 0.12, 0.55], hands: [0, 0, 0], glow: 1 }, 'in'],
    [0.72, { pos: [0, -0.14, 0.08], glow: 0.4 }],
    [1, { ...WIDE, atL: null, atR: null, glow: 0, spread: 0 }],
  ], { hit: 0.5, limb: 'both', fadeIn: 0.08, mod: (p, t, u) => { if (u > 0.5) tremble(p, t, 2.5 * Math.max(0, 1 - (u - 0.5) * 4)); } });

  // ---------- casting ----------
  const cast1: Key[] = [
    [0, { ...STANCE }],
    [0.22, { hips: [4, -32, 0], torso: [4, -18, 0], look: [-6, 45, 0], armR: [10, 30, -30], elbowR: 110, fistR: 0.2, glow: 0.5 }, 'out'],
    [0.4, { pos: [0, -0.1, 0.08], hips: [8, 10, 0], torso: [12, 28, 0], look: [-14, -36, 0], armR: [88, 22, 0], elbowR: 5, twistR: -80, handR: PALM, fistR: 0, spread: 1, armL: [-10, 25, 0], elbowL: 80, glow: 1 }, 'snap'],
    [0.62, { armR: [96, 22, 0], elbowR: 18, torso: [8, 24, 0], glow: 0.6 }, 'out'],
    [1, { ...STANCE, twist: 0, hands: [0, 0, 0], spread: 0, glow: 0 }],
  ];
  K('castOne', 0.6, cast1, { hit: 0.4, limb: 'handR', fadeIn: 0.06 });
  K('castOneL', 0.6, cast1.map(([t, s, e]) => [t, mirror(s), e]), { hit: 0.4, limb: 'handL', fadeIn: 0.06 });
  const two: Spec = { ...WIDE, stepL: [0.2, 0.25, 0, 8], stepR: [0.22, -0.25, 0, 30, 15] };
  const thrust: Spec = { pos: [0, -0.14, 0.1], hips: [10, 0, 0], torso: [10, 0, 0], look: [-18, 0, 0], arms: [85, 5, 0], elbows: 8, twist: -80, hands: PALM, atL: [-0.13, 0.1, 0.55], atR: [0.13, 0.1, 0.55], fist: 0, spread: 1, glow: 1 };
  const gather: Spec = { pos: [0, -0.12, -0.06], hips: [0, 0, 0], torso: [-8, 0, 0], look: [5, 0, 0], arms: [10, 25, 0], elbows: 100, twist: 60, atL: [-0.24, -0.12, 0.12], atR: [0.24, -0.12, 0.12], fist: 0.3, spread: 0.6, glow: 0.6 };
  K('castTwo', 0.75, [[0, two], [0.28, gather, 'out'], [0.42, thrust, 'snap'], [0.7, { ...thrust, pos: [0, -0.13, 0.07], atL: [-0.14, 0.13, 0.5], atR: [0.14, 0.13, 0.5], glow: 0.6 }, 'out'], [1, { ...two, twist: 0, hands: [0, 0, 0], spread: 0, glow: 0 }]], { hit: 0.42, limb: 'both', fadeIn: 0.07 });
  K('castForward', 0.7, [
    [0, two],
    [0.3, { pos: [0.03, -0.14, -0.05], hips: [6, -35, 0], torso: [10, -30, 0], look: [-10, 60, 0], atL: [0.18, -0.15, 0.15], atR: [0.3, -0.2, 0.0], fist: 0.4, glow: 0.7 }, 'out'],
    [0.45, { ...thrust, atL: [-0.06, 0.1, 0.56], atR: [0.06, 0.06, 0.56], twist: 0, hands: [-50, 0, 0] }, 'snap'],
    [0.7, { glow: 0.6, pos: [0, -0.13, 0.08] }],
    [1, { ...two, twist: 0, hands: [0, 0, 0], spread: 0, glow: 0 }],
  ], { hit: 0.45, limb: 'both', fadeIn: 0.07 });
  K('castUp', 0.9, [
    [0, WIDE],
    [0.3, { pos: [0, -0.3, 0], hips: [20, 0, 0], torso: [25, 0, 0], look: [-20, 0, 0], arms: [50, 15, 0], elbows: 30, twist: 80, fist: 0.3, glow: 0.5 }, 'out'],
    [0.48, { pos: [0, 0.0, 0], hips: [-4, 0, 0], torso: [-16, 0, 0], look: [-30, 0, 0], arms: [160, 30, 0], elbows: 12, twist: 60, fist: 0, spread: 1, glow: 1, stepL: [0.22, 0.06, 0, 15, 20], stepR: [0.22, -0.06, 0, 15, 20] }, 'snap'],
    [0.75, { arms: [155, 34, 0], glow: 0.7 }],
    [1, { ...WIDE, twist: 0, spread: 0, glow: 0 }],
  ], { hit: 0.48, limb: 'both' });
  K('castGround', 0.95, [
    [0, WIDE],
    [0.28, { pos: [0, -0.02, 0], torso: [-12, -15, 0], armR: [150, 20, 0], elbowR: 40, armL: [30, 30, 0], glow: 0.6 }, 'out'],
    [0.42, { pos: [0, -0.52, 0.05], hips: [35, 10, 0], torso: [30, 10, 0], look: [-30, -15, 0], stepL: [0.25, 0.3, 0, 10], stepR: [0.22, -0.38, 0.02, 10, 55], armR: [68, 5, 0], elbowR: 5, twistR: -80, handR: PALM, fistR: 0, spread: 1, armL: [-20, 40, 0], elbowL: 40, glow: 1 }, 'in'],
    [0.72, { pos: [0, -0.5, 0.05], glow: 0.6 }],
    [1, { ...WIDE, twist: 0, hands: [0, 0, 0], spread: 0, glow: 0 }],
  ], { mask: 'full', hit: 0.42, limb: 'handR' });
  const chan: Spec = { ...WIDE, pos: [0, -0.08, 0], torso: [-4, 0, 0], look: [0, 0, 0], arms: [50, 35, 0], elbows: 60, twist: 70, hands: [-10, 0, 0], atL: [-0.3, 0.05, 0.38], atR: [0.3, 0.05, 0.38], fist: 0.15, spread: 1, glow: 0.8 };
  K('channel', 0.6, [[0, WIDE], [0.5, chan, 'out'], [1, chan]], {
    hold: true, holdAt: 1, limb: 'both', fadeOut: 0.25,
    mod: (p, t) => { tremble(p, t, 0.8); breathe(p, t * 1.5, 1.5); p[S.hkL + 1] += sin(t * 3) * 0.03; p[S.hkR + 1] += sin(t * 3 + 2) * 0.03; p[S.glow] *= 0.8 + 0.2 * sin(t * 6); },
  });
  const beam: Spec = { ...thrust, atL: [-0.07, 0.1, 0.55], atR: [0.07, 0.07, 0.55], twist: -40, hands: [-55, 0, 0], pos: [0, -0.16, 0.04] };
  K('beam', 0.5, [[0, two], [0.35, gather, 'out'], [0.6, beam, 'snap'], [1, beam]], {
    hold: true, holdAt: 1, hit: 0.6, limb: 'both', fadeOut: 0.25,
    mod: (p, t, u) => { if (u > 0.6) { tremble(p, t, 1.6); p[S.pz] += 0.02 * sin(t * 23); } },
  });

  // ---------- grab, carry, throw ----------
  use('lift', 'lift', { fist: 0.5, fadeIn: 0.08, carry: true, limb: 'both' });
  use('liftHeavy', 'liftHeavy', { fist: 0.6, fadeIn: 0.1, carry: true, mask: 'full', limb: 'both', mod: (p, t, u) => tremble(p, t, u > 0.25 && u < 0.7 ? 1.5 : 0) });
  use('carry', 'carry', { fist: 0.45, mask: 'upper', hold: true, carry: true, fadeIn: 0.15, fadeOut: 0.2, mod: (p, t) => { bendTorso(p, -6); breathe(p, t * 1.4, 1.2); } });
  const high: Spec = { torso: [-6, 0, 0], look: [-8, 0, 0], arms: [160, 25, 0], elbows: 30, twist: -80, hands: [-60, 0, 0], atL: [-0.3, 0.62, 0.05], atR: [0.3, 0.62, 0.05], fist: 0.3, spread: 0.6 };
  K('carryHigh', 2, [[0, high], [1, high]], { base: frame('carryHigh'), loop: true, mask: 'upper', hold: true, carry: true, fadeIn: 0.2, fadeOut: 0.2, mod: (p, t) => { breathe(p, t * 1.6, 1.5); tremble(p, t * 0.5, 0.6); } });
  use('press', 'press', { fist: 0.4, carry: true });
  use('throw', 'throw', { fist: [0.3, 0.5], fadeIn: 0.06, fadeOut: 0.2, mod: (p, _t, u) => { p[S.fistR] = u < 0.31 ? 0.6 : 0; p[S.spread] = u < 0.31 ? 0 : 0.8; } });
  use('throw2', 'throw2', { fist: [0.3, 0.5], fadeIn: 0.06, fadeOut: 0.2 });
  // two-handed heave for carried objects
  const held: Spec = { ...two, arms: [50, 15, 0], elbows: 70, atL: [-0.22, -0.05, 0.38], atR: [0.22, -0.05, 0.38], fist: 0.45 };
  K('throwHeavy', 0.75, [
    [0, held],
    [0.25, { pos: [0, -0.14, -0.08], hips: [-4, -15, 0], torso: [-18, -15, 0], look: [10, 25, 0], atL: [-0.2, 0.5, 0.0], atR: [0.24, 0.5, -0.02], glow: 0.5 }, 'out'],
    [0.4, { pos: [0, -0.16, 0.14], hips: [16, 5, 0], torso: [26, 8, 0], look: [-30, -10, 0], atL: [-0.16, 0.2, 0.6], atR: [0.16, 0.2, 0.6], fist: 0, spread: 1, stepR: [0.22, -0.3, 0, 30, 40], glow: 1 }, 'in'],
    [0.65, { torso: [32, 10, 0], atL: [-0.14, -0.05, 0.55], atR: [0.12, -0.05, 0.55], glow: 0.3 }, 'out'],
    [1, { ...two, spread: 0, glow: 0 }],
  ], { hit: 0.4, limb: 'both', fadeIn: 0.08 });
  K('grab', 0.45, [
    [0, WIDE],
    [0.45, { pos: [0, -0.12, 0.12], hips: [14, 0, 0], torso: [16, 0, 0], look: [-25, 0, 0], atL: [-0.2, 0.05, 0.58], atR: [0.2, 0.05, 0.58], fist: 0.1, spread: 1 }, 'out'],
    [1, { ...held, spread: 0, fist: 0.6 }],
  ], { hit: 0.45, limb: 'both', carry: true, fadeIn: 0.06 });

  // ---------- movement & emotes ----------
  const dash: Spec = { pos: [0, -0.2, 0.1], hips: [40, 0, 0], torso: [5, 0, 0], look: [-40, 0, 0], arms: [-55, 18, 0], elbows: 15, legL: [70, 4, 0], kneeL: 80, legR: [0, 4, 0], kneeR: 30, foot: -30, fist: 0.6, glow: 0.8 };
  K('dash', 0.4, [[0, { ...dash, hips: [20, 0, 0] }], [0.25, dash, 'snap'], [0.75, { ...dash, legL: [55, 4, 0], legR: [10, 4, 0] }], [1, { ...dash, hips: [15, 0, 0], pos: [0, -0.1, 0], glow: 0 }]], { mask: 'full', fadeIn: 0.05, fadeOut: 0.15, holdAt: 0.5 });
  const roar: Spec = { ...WIDE, pos: [0, -0.14, 0], hips: [8, 0, 0], torso: [-18, 0, 0], look: [-22, 0, 0], stepL: [0.32, 0.1, 0, 25], stepR: [0.32, -0.05, 0, 25], arms: [10, 45, -30], elbows: 95, twist: 0, fist: 1, shrug: 10, glow: 1 };
  K('roar', 1.5, [
    [0, WIDE], [0.2, { pos: [0, -0.2, 0], torso: [30, 0, 0], look: [10, 0, 0], arms: [50, -10, 0], elbows: 110, glow: 0.4 }, 'out'],
    [0.32, roar, 'back'], [0.8, { ...roar, torso: [-12, 0, 0], arms: [15, 50, -30] }], [1, { ...WIDE, twist: 0, shrug: 0, glow: 0 }],
  ], { hit: 0.32, mask: 'full', holdAt: 0.6, mod: (p, t, u) => { if (u > 0.3 && u < 0.85) tremble(p, t, 2.2); } });
  const charge: Spec = { ...WIDE, pos: [0, -0.16, 0], hips: [10, 0, 0], torso: [18, 0, 0], look: [5, 0, 0], arms: [15, 28, 20], elbows: 95, fist: 1, shrug: 8, glow: 0.7 };
  const burst: Spec = { ...WIDE, pos: [0, -0.04, 0], hips: [-4, 0, 0], torso: [-16, 0, 0], look: [-25, 0, 0], arms: [-10, 48, 20], elbows: 18, fist: 1, shrug: 4, glow: 1 };
  K('powerUp', 1.6, [[0, WIDE], [0.25, charge, 'out'], [0.6, { ...charge, pos: [0, -0.2, 0], glow: 1 }], [0.7, burst, 'back'], [0.85, burst], [1, { ...WIDE, glow: 0.2, shrug: 0 }]], {
    hit: 0.7, mask: 'full', holdAt: 0.55, mod: (p, t, u) => tremble(p, t, u < 0.7 ? 0.5 + 3 * u : 1),
  });
  K('interact', 0.8, [
    [0, { arms: [5, 8, 0], elbows: 15, fist: 0.3 }],
    [0.4, { torso: [12, 12, 0], look: [15, -8, 0], armR: [70, 5, 0], elbowR: 20, twistR: -60, fistR: 0.1 }, 'out'],
    [0.6, { armR: [66, 5, 0], elbowR: 28, fistR: 0.7 }],
    [1, { torso: [0, 0, 0], look: [0, 0, 0], armR: [5, 8, 0], elbowR: 15, twistR: 0, fistR: 0.3 }],
  ], { base: frame('idle'), hit: 0.5, limb: 'handR', mask: 'upper' });

  const g0 = frame('guard'); g0[S.fistL] = g0[S.fistR] = 1;
  for (const [n, d] of [['hit', 1], ['hit2', -1]] as const) {
    K(n, 0.5, [[0, {}], [1, {}]], {
      base: g0, fadeIn: 0.02, fadeOut: 0.1,
      mod: (p, _t, u) => {
        const k = u < 0.15 ? 1 - (1 - u / 0.15) ** 3 : Math.exp(-(u - 0.15) * 5) * Math.cos((u - 0.15) * 7);
        bendTorso(p, -24 * k, 20 * k * d, 6 * k * d); bendLook(p, -25 * k, 22 * k * d, 8 * d * k);
        for (let s = 0; s < 2; s++) { swing(p, ARM[s], s, -15 * k, 25 * Math.max(k, 0)); flex(p, FORE[s], -30 * Math.max(k, 0)); }
        p[S.pz] += 0.08 * k; p[S.py] -= 0.04 * Math.abs(k);
      },
    });
  }
  use('duck', 'duck', { mask: 'full' });
  use('push', 'push', { hold: true, mask: 'full' });
  use('flex', 'flex', { fist: 1, mask: 'full' });
  use('chop', 'chop', { fist: 1 });
  K('block', 0.3, [[0, STANCE], [1, { ...STANCE, pos: [0, -0.12, -0.03], torso: [14, 15, 0], look: [5, 5, 0], atL: [-0.08, 0.25, 0.3], atR: [0.08, 0.22, 0.32] }, 'out']], { hold: true, holdAt: 1, fadeIn: 0.06 });
  K('mantle', 0.6, [
    [0, { arms: [160, 20, 0], elbows: 20, legL: [40, 5, 0], kneeL: 70, legR: [0, 5, 0], kneeR: 30, fist: 0.7 }],
    [0.5, { pos: [0, -0.3, 0], hips: [30, 0, 0], torso: [20, 0, 0], look: [-30, 0, 0], arms: [30, 20, 0], elbows: 30, legL: [100, 8, 0], kneeL: 110, legR: [10, 5, 0], kneeR: 60 }],
    [1, { pos: [0, -0.1, 0], hips: [10, 0, 0], torso: [10, 0, 0], look: [-10, 0, 0], arms: [10, 15, 0], elbows: 30, legL: [30, 5, 0], kneeL: 40, legR: [0, 5, 0], kneeR: 20 }],
  ], { mask: 'full', fadeIn: 0.08 });

  // transformation: double over, rise off the ground, burst open
  const curl: Spec = { pos: [0, -0.25, 0], hips: [20, 0, 0], torso: [35, 0, 0], look: [25, 0, 0], stance: [0.18, 0, 0, 12], arms: [45, -15, 0], elbows: 120, fist: 1, shrug: 10, glow: 0.3 };
  const rise: Spec = { pos: [0, 0.35, 0], hips: [-6, 0, 0], torso: [-14, 0, 0], look: [-25, 0, 0], legs: [4, 6, 0], knees: 12, foot: -45, arms: [10, 55, 20], elbows: 15, fist: 0.1, spread: 1, shrug: 0, glow: 1 };
  K('transform', 3.2, [
    [0, { ...WIDE, fist: 0.4 }], [0.15, curl, 'out'], [0.3, { ...curl, pos: [0, -0.3, 0], glow: 0.6 }],
    [0.42, rise, 'out'], [0.72, { ...rise, pos: [0, 0.45, 0], arms: [5, 70, 20], torso: [-20, 0, 0] }],
    [0.8, { ...kneel, pos: [0, -0.5, 0], spread: 0 }], [0.88, { ...kneel, pos: [0, -0.48, 0] }],
    [1, { ...WIDE, pos: [0, -0.03, 0], hips: [0, 0, 0], torso: [-5, 0, 0], look: [0, 0, 0], stance: [0.18, 0, 0, 12], arms: [4, 16, 0], elbows: 25, fist: 0.8, glow: 0.3 }],
  ], { mask: 'full', fadeIn: 0.2, fadeOut: 0.4, hit: 0.8, mod: (p, t, u) => tremble(p, t, u < 0.42 ? 1 + u * 6 : u < 0.75 ? 1 : 0) });
  return C;
}
