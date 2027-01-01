import type { SkinLook } from './material';

export const LOOKS: Record<string, SkinLook> = {
  stalker: { wet: 0.6, wetPatch: 0.85, sssAmt: 0.9, bruise: 0xa86a90, bruiseAmt: 0.85, ext: 0x7a5650, extAmt: 0.9 },
  hound: { detail: 'fur', detailAmt: 0.6, detailScale: 7, wet: 0.35, wetPatch: 1, sssAmt: 0.3, bruise: 0xd08080, bruiseAmt: 0.7, ext: 0x806860, extAmt: 0.8 },
  crab: { detail: 'rock', detailAmt: 0.35, detailScale: 6, wet: 0.7, wetPatch: 0.4, sssAmt: 0.2, bruise: 0x9090b0, bruiseAmt: 0.6, ext: 0x8a7068, extAmt: 0.7, coat: 0.5, coatCol: 0x70704a, grime: 0.2 },
  rotstag: { detail: 'bark', detailAmt: 0.5, detailScale: 6, wet: 0.4, wetPatch: 0.9, sssAmt: 0.4, bruise: 0xb09080, bruiseAmt: 0.7, ext: 0x706860, extAmt: 0.8, coat: 0.7, coatCol: 0x8a9060 },
  kraken: { detail: 'skin', detailAmt: 0.5, detailScale: 5, wet: 0.9, wetPatch: 0.3, sssAmt: 0.9, sss: 0xff4060, bruise: 0x9080c0, bruiseAmt: 0.7, ext: 0x8070a0, extAmt: 0.6, grime: 0 },
  ursine: { detail: 'fur', detailAmt: 0.6, detailScale: 6, wet: 0.3, wetPatch: 0.9, sssAmt: 0.3, bruise: 0x90a0c0, bruiseAmt: 0.6, ext: 0x707078, extAmt: 0.8 },
  trike: { detail: 'scale', detailAmt: 0.6, detailScale: 10, wet: 0.25, wetPatch: 1, sssAmt: 0.4, bruise: 0xb09080, bruiseAmt: 0.7, ext: 0x807060, extAmt: 0.7, grime: 0.9 },
  golem: { detail: 'rock', detailAmt: 0.8, detailScale: 4, wet: 0.2, wetPatch: 1, sssAmt: 0, bruise: 0x9090a0, bruiseAmt: 0.6, ext: 0x808080, extAmt: 0.6, glow: 0xb080ff, glowMode: 2, glowAmt: 0.25 },
  tarantula: { detail: 'fur', detailAmt: 0.4, detailScale: 8, wet: 0.15, sssAmt: 0.4, gain: 0.85, sat: 0.85, extAmt: 0.5 },
  beetle: { detail: 'skin', detailAmt: 0.2, detailScale: 8, wet: 0.6, wetPatch: 0.3, sssAmt: 0, hue: -1.9, sat: 0.75, gain: 0.6, bruise: 0x8060a0, bruiseAmt: 0.6, extAmt: 0.3, grime: 0.2 },
  werewolf: { detail: 'fur', detailAmt: 0.4, detailScale: 6, wet: 0.2, wetPatch: 1, sssAmt: 0.3, gain: 1.3, extAmt: 0.4, rim: 0x8090a0, rimAmt: 0.1 },
  croc: { detail: 'scale', detailAmt: 0.4, detailScale: 10, wet: 0.6, wetPatch: 0.6, sssAmt: 0.3, sat: 0.75, gain: 0.8, extAmt: 0.3 },
  weaver: { detail: 'skin', detailAmt: 0.3, detailScale: 8, wet: 0.6, wetPatch: 0.6, sssAmt: 0.5, gain: 1.2, extAmt: 0.4, grime: 0.2 },
  brute: { detail: 'skin', detailAmt: 0.4, detailScale: 6, wet: 0.5, wetPatch: 0.85, sssAmt: 0.8, sat: 0.8, gain: 0.85, bruise: 0xa07090, bruiseAmt: 0.6, extAmt: 0.6 },
  pteranodon: { detail: 'skin', detailAmt: 0.3, detailScale: 8, wet: 0.2, sssAmt: 0.9, sat: 0.7, gain: 0.85, extAmt: 0, grime: 0 },
  tyrant: { detail: 'scale', detailAmt: 0.5, detailScale: 10, wet: 0.3, wetPatch: 0.9, sssAmt: 0.4, sat: 0.8, gain: 0.8, bruise: 0xa08080, bruiseAmt: 0.6, extAmt: 0.5 },
};
