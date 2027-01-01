import type { ModelDef } from './model';
import type { Plan } from './anim';
import type { Growth } from './growths';

export interface BossModel extends ModelDef { plan: Plan; amp?: number; growths?: Growth[] }
const range = (n: number, f: (i: number) => string, from = 0) => Array.from({ length: n }, (_, i) => f(i + from));
const pad = (n: number) => String(n).padStart(2, '0');

export const MODELS: Record<string, BossModel> = {
  b10: {
    file: 'b10', height: 4.5, plan: 'beast', tilt: 0.7,
    bones: { hips: 'hips', spine: 'spine', chest: 'chest', neck: 'neck', head: 'head', jaw: 'jaw', armR: 'upper_arm_R', foreR: 'forearm_R', handR: 'hand_R', armL: 'upper_arm_L', foreL: 'forearm_L', handL: 'hand_L', thighR: 'thigh_R', shinR: 'shin_R', footR: 'foot_R', thighL: 'thigh_L', shinL: 'shin_L', footL: 'foot_L' },
    sockets: { mouth: { bone: 'head', off: [0, -0.06, -0.16] }, core: { bone: 'chest' }, chest: { bone: 'chest', dir: [0, -0.5, -1] }, handR: { bone: 'handR', off: [0, -0.15, -0.05] }, handL: { bone: 'handL', off: [0, -0.15, -0.05] }, top: { bone: 'chest', dir: [0, 1, 0] } },
    weak: [
      { bone: 'neck', dir: [0, -1, -0.4], r: 0.11, label: 'Exposed throat' },
      { bone: 'spine', dir: [1, 0.1, 0], r: 0.12, label: 'Torn flank' },
      { bone: 'chest', dir: [0, 1, 0.2], r: 0.11, label: 'Split hide on the spine', phase: 1 },
    ],
    look: { gain: 2.0, sat: 1.0, tint: [1.3, 1.08, 0.85], dorsal: [0.7, 0.68, 0.66], mange: 0.5, grime: 0.8, weakColor: 0xff5020, weakGlow: 0.9, detail: 0.4 },
    mats: { eye_in_MAT: { plain: true, emissive: 0xc08030, emissiveIntensity: 0.6 }, fur_MAT: { plain: true, color: 0x3a2c20 } },
  },
  b20: {
    file: 'b20', height: 10, plan: 'biped', amp: 0.8, armGain: [-0.45, 1],
    bones: { hips: 'Racine', spine: 'ventre', chest: 'torse', head: 'tete', head2: 'autre', armR: 'bras_d', foreR: 'avant_d', handR: 'main_d', armL: 'bras_g', foreL: 'avant_g', handL: 'main_g', thighR: 'cuisse_d', shinR: 'jambe_d', footR: 'pied_d', thighL: 'cuisse_g', shinL: 'jambe_g', footL: 'pied_g' },
    sockets: { mouth: { bone: 'head', off: [0, 0.03, -0.1] }, core: { bone: 'chest' }, chest: { bone: 'chest', dir: [0, 0, -1] }, handR: { bone: 'handR' }, handL: { bone: 'handL' }, top: { bone: 'head', off: [0, 0.12, 0] } },
    weak: [
      { bone: 'shinR', dir: [0.2, 0, -1], r: 0.07, label: 'Ruptured knee' },
      { bone: 'chest', off: [0, 0.04, 0], dir: [0.2, 0, -1], r: 0.07, label: 'Fused heart' },
      { bone: 'head2', dir: [-0.3, 0.3, 1], r: 0.08, label: 'Parasitic twin', phase: 1 },
    ],
    look: { sat: 0.62, gain: 1.2, contrast: 1.05, tint: [1.0, 1.0, 0.98], roughMin: 0.55, metal: 0.1, weakColor: 0xff7a20, weakGlow: 1.5, sssAmt: 0.5, sss: [1, 0.5, 0.4], detail: 0.5 },
    clipSpeed: { walk: 0.7 },
    growths: [
      { bone: 'chest', dir: [0.3, 0.5, 1], kind: 'sac', len: 0.05, r: 0.045, n: 5, spread: 0.06 },
      { bone: 'chest', off: [0.05, 0.05, 0], dir: [0.2, 1, 0.8], kind: 'quills', len: 0.14, r: 0.016, n: 6, mat: 'bone', spread: 0.07 },
    ],
  },
  b30: {
    file: 'b30', height: 11, plan: 'spider', tilt: 1, shift: [0, 0, 0.2],
    bones: { hips: 'Racine', head: 'Bone_020', armR: 'Bone_040', armL: 'Bone_030', tailBase: 'Bone_002' },
    chains: { neck: ['Bone_017', 'Bone_018', 'Bone_019'], tail: ['Bone_004', 'Bone_003'] },
    sockets: { mouth: { bone: 'head', off: [0, -0.1, -0.1] }, core: { bone: 'Bone' }, chest: { bone: 'Bone_018', dir: [0, 0, -1] }, handR: { bone: 'Bone_046' }, handL: { bone: 'Bone_041' }, top: { bone: 'Bone_003', dir: [0, 1, 0] }, back: { bone: 'Bone_005' } },
    weak: [
      { bone: 'Bone_019', dir: [0, -0.6, -1], r: 0.13, label: 'Soft underjaw' },
      { bone: 'Bone_002', dir: [0, -1, 0], r: 0.16, label: 'Egg sac' },
      { bone: 'Bone_003', dir: [0, 1, 0.3], r: 0.16, label: 'Cracked carapace', phase: 1 },
    ],
    look: { gain: 1.3, sat: 0.9, tint: [1.05, 0.95, 0.9], wet: 0.4, weakColor: 0xffc040, weakGlow: 1.8, detail: 0.4 },
    mats: { material: { emissive: 0xffc060, emissiveIntensity: 4 } },
    clipSpeed: { walk: 0.8 },
    growths: [
      { bone: 'Bone_003', dir: [0.5, 0.6, 0.5], kind: 'sac', len: 0.1, r: 0.07, n: 6, spread: 0.1 }, { bone: 'Bone_003', dir: [-0.5, 0.6, 0.6], kind: 'sac', len: 0.1, r: 0.07, n: 6, spread: 0.1 },
      { bone: 'Bone_004', dir: [0, 1, 0.2], kind: 'quills', len: 0.25, r: 0.025, n: 7, mat: 'chitin', spread: 0.1 },
    ],
  },
  b40: {
    file: 'b40', height: 32, plan: 'kraken', tilt: 0.6, wade: 0.3,
    bones: { hips: 'hips', chest: 'chest', head: 'head' },
    chains: Object.fromEntries(range(8, (i) => `tent${i}`).map((t) => [t, range(5, (j) => `${t}_${j}`)])),
    tentAngles: [-1.4967, -0.8565, -0.463, 1.0049, 1.9699, 2.4123, 2.5881, -2.7102],
    sockets: { mouth: { bone: 'hips', at: [0.04, 0.5, -0.25] }, core: { bone: 'chest', at: [0.04, 0.6, -0.04] }, chest: { bone: 'chest', at: [0.04, 0.6, -0.2] }, handR: { bone: 'tent1_4' }, handL: { bone: 'tent7_4' }, top: { bone: 'head', at: [0, 1, 0.1] } },
    weak: [
      { bone: 'tent0_4', at: [0.1597, 0.1712, -0.5282], r: 0.08, label: 'Torn tentacle' },
      { bone: 'chest', at: [0.1774, 0.7281, -0.0923], r: 0.07, label: 'Ruptured brow' },
      { bone: 'head', at: [-0.0926, 0.8694, 0.1476], r: 0.1, label: 'Split mantle', phase: 1 },
    ],
    look: { sat: 0.7, gain: 0.95, tint: [1.0, 0.95, 0.9], dorsal: [0.62, 0.6, 0.58], wet: 0.6, sssAmt: 0.8, grime: 0.2, weakColor: 0xffa040, weakGlow: 1.6 },
    growths: [
      { bone: 'head', off: [0, 0.05, 0.05], dir: [0.3, 1, 0.4], kind: 'crust', len: 0.05, r: 0.03, n: 22, spread: 0.14 },
      { bone: 'head', off: [0, 0.05, 0.05], dir: [-0.8, 0.5, 0.3], kind: 'crust', len: 0.04, r: 0.025, n: 14, spread: 0.1 },
      { bone: 'head', off: [0.05, 0.08, 0], dir: [0.7, 0.7, 0], lean: [0.3, 0, -0.3], kind: 'horn', len: 0.2, r: 0.012, bend: 0, mat: 'steel' },
      { bone: 'head', off: [0, 0.1, 0.1], dir: [-0.3, 1, 0.3], lean: [-0.3, 0, 0.2], kind: 'horn', len: 0.16, r: 0.012, bend: 0, mat: 'steel' },
    ],
  },
  b50: {
    file: 'b50', height: 60, plan: 'dragon', tilt: 0.9, wade: 0.1, shift: [-0.07, 0, 0.15],
    bones: { hips: 'DEF-Spine_02', head: 'DEF-neck.004_012', jaw: 'DEF-Bone_014', armR: 'DEF-upper_arm.R_061', armL: 'DEF-upper_arm.L_040', wingR: 'DEF-Wing_Base.R_097', wingL: 'DEF-Wing_Base.L_081' },
    chains: { spine: ['DEF-Spine.002_04', 'DEF-Spine.003_05', 'DEF-Spine.004_06'], neck: ['DEF-neck_08', 'DEF-neck.001_09', 'DEF-neck.002_010', 'DEF-neck.003_011'], tail: range(10, (i) => `DEF-tail.${String(i).padStart(3, '0')}_0${151 + i}`, 1) },
    sockets: { mouth: { bone: 'DEF-Teeth_Top_013', off: [0, -0.03, -0.04] }, core: { bone: 'DEF-Spine.003_05' }, chest: { bone: 'DEF-Spine.005_07', dir: [0, -0.3, -1] }, handR: { bone: 'DEF-forearm.R.002_065' }, handL: { bone: 'DEF-forearm.L.002_044' }, top: { bone: 'DEF-Spine.003_05', dir: [0, 1, 0] } },
    weak: [
      { bone: 'DEF-shin.R_0134', dir: [0.5, 0, -1], r: 0.035, label: 'Hamstring' },
      { bone: 'DEF-neck_08', dir: [0, -0.2, -1], r: 0.06, label: 'Gas gland' },
      { bone: 'DEF-Wing_Base.L_081', dir: [-0.5, 0.5, 0.5], r: 0.06, label: 'Wing joint', phase: 1, disables: ['strafe', 'dive'] },
    ],
    look: { gain: 1.5, sat: 0.5, roughMin: 0.6, normal: 0.9, hue: 0.5, tint: [0.95, 1.02, 0.9], dorsal: [0.65, 0.68, 0.58], mange: 0.3, weakColor: 0xff7a20, weakGlow: 1.2, detail: 0.6, sss: [1, 0.5, 0.35], sssAmt: 0.6 },
    growths: [
      { bone: 'DEF-neck.001_09', off: [0, 0.02, 0], dir: [0, 1, 0.1], kind: 'collar', len: 0.025, r: 0.052 },
    ],
    mats: { 'Material.002': { plain: true, rough: 0.2 }, 'Material.003': { plain: true, rough: 0.2 }, 'Material.001': { plain: true, rough: 0.2 } },
    clipSpeed: { walk: 0.45, run: 0.6, fly: 0.8 },
  },
  b60: {
    file: 'b60', height: 70, plan: 'theropod', tilt: 0.6, wade: 0.25,
    bones: { hips: 'DEF-pelvis', head: 'DEF-head', jaw: 'DEF-jaw', armR: 'DEF-upperarm.R', armL: 'DEF-upperarm.L', foreR: 'DEF-forearm.R', foreL: 'DEF-forearm.L', thighR: 'DEF-thigh.R', shinR: 'DEF-shin.R' },
    chains: { spine: range(3, (i) => `DEF-spine.${pad(i)}`, 2), neck: range(4, (i) => `DEF-neck.${pad(i)}`, 1), tail: range(12, (i) => `DEF-tail.${pad(i)}`, 1) },
    sockets: { mouth: { bone: 'head', at: [0.14, 0.72, -1.2] }, core: { bone: 'DEF-spine.03' }, chest: { bone: 'DEF-spine.04', dir: [0, -0.6, -1] }, handR: { bone: 'DEF-metatarsus.R', off: [0, -0.2, -0.1] }, handL: { bone: 'DEF-metatarsus.L', off: [0, -0.2, -0.1] }, top: { bone: 'DEF-spine.02', dir: [0, 1, 0] } },
    weak: [
      { bone: 'DEF-shin.L', dir: [-1, 0, -0.3], r: 0.08, label: 'Severed tendon' },
      { bone: 'DEF-neck.02', dir: [0, -1, -0.2], r: 0.1, label: 'Reactor gland' },
      { bone: 'DEF-spine.03', dir: [1, 0, 0], r: 0.1, label: 'Containment breach', phase: 1 },
      { bone: 'DEF-tail.02', dir: [0, 1, 0], r: 0.09, label: 'Spinal node', phase: 2 },
    ],
    look: { gain: 1.1, sat: 0.55, contrast: 1.12, tint: [0.92, 0.96, 1.0], dorsal: [0.5, 0.52, 0.55], weakColor: 0x70ff40, weakGlow: 1.6, fissure: 0.7, fissureMask: 'back', detail: 0.8 },
    growths: [
      ...([['DEF-neck.03', 0.07], ['DEF-neck.02', 0.09], ['DEF-neck.01', 0.11], ['DEF-spine.04', 0.14], ['DEF-spine.03', 0.17], ['DEF-spine.02', 0.19], ['DEF-pelvis', 0.2], ['DEF-tail.01', 0.18], ['DEF-tail.02', 0.16], ['DEF-tail.03', 0.14], ['DEF-tail.04', 0.12], ['DEF-tail.05', 0.1], ['DEF-tail.06', 0.085], ['DEF-tail.07', 0.07], ['DEF-tail.08', 0.055]] as [string, number][]).flatMap(([bone, l], i): Growth[] => [
        { bone, dir: [0, 1, 0], lean: [0, 0, 0.3], kind: 'plate', len: l * 1.25, r: l * 0.5, mat: 'hide' },
        ...(i > 2 && i < 12 ? [1, -1].map((s): Growth => ({ bone, off: [0, 0, 0.04], dir: [0.5 * s, 1, 0], lean: [0.25 * s, 0, 0.5], kind: 'horn', len: l * 0.75, r: l * 0.2, mat: 'dark' })) : []),
      ]),
      { bone: 'DEF-spine.03', dir: [1, 0.6, 0], kind: 'shard', len: 0.1, r: 0.028, n: 6, spread: 0.05 },
      { bone: 'DEF-tail.01', dir: [-1, 0.7, 0], kind: 'shard', len: 0.09, r: 0.025, n: 5, spread: 0.05 },
    ],
    mats: { Eye_Baked: { plain: true, emissive: 0x60ff30, emissiveIntensity: 1.5 }, TRex_Tongue_v3: { plain: true } },
    clipSpeed: { walk: 0.8, run: 0.6 },
  },
};
