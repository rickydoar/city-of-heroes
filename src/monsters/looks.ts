import type { SkinLook } from './material';

// `gain`, `sat` and `hue` stay unset here: variants and affixes in roster.ts use them relative to this grade.
export const LOOKS: Record<string, SkinLook> = {
  stalker: { value: 0.2, pal: [0xa03a30, 0xe8bcac], palAmt: 0.65, wet: 0.6, wetPatch: 0.85, sssAmt: 0.9, bruise: 0xa86a90, bruiseAmt: 0.7, ext: 0x7a5650, extAmt: 0.8 },
  hound: { value: 0.19, marks: 1, pal: [0x643a26, 0xd4a47c], palAmt: 0.85, detail: 'fur', detailAmt: 0.6, detailScale: 7, wet: 0.35, wetPatch: 1, sssAmt: 0.3, bruise: 0xd08080, bruiseAmt: 0.7, ext: 0x806860, extAmt: 0.8 },
  crab: { value: 0.19, pal: [0xb03420, 0xe8a080], palAmt: 0.45, chroma: 0.9, detail: 'rock', detailAmt: 0.35, detailScale: 6, wet: 0.7, wetPatch: 0.4, sssAmt: 0.2, bruise: 0x9090b0, bruiseAmt: 0.6, ext: 0x8a7068, extAmt: 0.7, coat: 0.35, coatCol: 0x70704a, grime: 0.2 },
  rotstag: { value: 0.17, pal: [0x80542c, 0xdcc4a0], palAmt: 0.4, chroma: 0.9, detail: 'bark', detailAmt: 0.5, detailScale: 6, wet: 0.4, wetPatch: 0.9, sssAmt: 0.4, bruise: 0xb09080, bruiseAmt: 0.7, ext: 0x706860, extAmt: 0.8, coat: 0.6, coatCol: 0xb0a050 },
  kraken: { value: 0.18, pal: [0x80385a, 0xd0a8b4], palAmt: 0.55, chroma: 0.95, detail: 'skin', detailAmt: 0.5, detailScale: 5, wet: 0.9, wetPatch: 0.3, sssAmt: 0.9, sss: 0xff4060, bruise: 0x9080c0, bruiseAmt: 0.7, ext: 0x8070a0, extAmt: 0.6, grime: 0 },
  ursine: { value: 0.18, pal: [0x78482c, 0xcca888], palAmt: 0.4, detail: 'fur', detailAmt: 0.6, detailScale: 6, wet: 0.3, wetPatch: 0.9, sssAmt: 0.3, bruise: 0x90a0c0, bruiseAmt: 0.6, ext: 0x707078, extAmt: 0.8 },
  trike: { value: 0.18, pal: [0x8a4a2c, 0xd4b090], palAmt: 0.65, detail: 'scale', detailAmt: 0.6, detailScale: 10, wet: 0.25, wetPatch: 1, sssAmt: 0.4, bruise: 0xb09080, bruiseAmt: 0.7, ext: 0x807060, extAmt: 0.7, grime: 0.9 },
  golem: { value: 0.16, pal: [0x584c80, 0xbcb4cc], palAmt: 0.6, detail: 'rock', detailAmt: 0.8, detailScale: 4, wet: 0.2, wetPatch: 1, sssAmt: 0, bruise: 0x9090a0, bruiseAmt: 0.6, ext: 0x808080, extAmt: 0.6, glow: 0xb080ff, glowMode: 2, glowAmt: 0.25, edge: 0.6 },
  tarantula: { value: 0.18, pal: [0xa85c1c, 0xe0b060], palAmt: 0.8, detail: 'fur', detailAmt: 0.4, detailScale: 8, wet: 0.15, sssAmt: 0.4, extAmt: 0.5 },
  beetle: { value: 0.16, pal: [0x24586e, 0x78a8b4], palAmt: 0.85, chroma: 0.85, detail: 'skin', detailAmt: 0.2, detailScale: 8, wet: 0.6, wetPatch: 0.3, sssAmt: 0, bruise: 0x8060a0, bruiseAmt: 0.6, extAmt: 0.3, grime: 0.2 },
  werewolf: { value: 0.18, marks: 0.5, pal: [0x74482c, 0xd8b898], palAmt: 0.7, detail: 'fur', detailAmt: 0.4, detailScale: 6, wet: 0.2, wetPatch: 1, sssAmt: 0.3, extAmt: 0.4 },
  croc: { value: 0.17, pal: [0x6a6020, 0xd0b878], palAmt: 0.7, detail: 'scale', detailAmt: 0.4, detailScale: 10, wet: 0.6, wetPatch: 0.6, sssAmt: 0.3, extAmt: 0.3 },
  weaver: { value: 0.16, pal: [0x5a2c5c, 0xc4a4b8], palAmt: 0.8, chroma: 0.9, detail: 'skin', detailAmt: 0.3, detailScale: 8, wet: 0.6, wetPatch: 0.6, sssAmt: 0.5, extAmt: 0.4, grime: 0.2 },
  brute: { value: 0.18, pal: [0x84443a, 0xd8b4a6], palAmt: 0.55, chroma: 0.9, detail: 'skin', detailAmt: 0.4, detailScale: 6, wet: 0.5, wetPatch: 0.85, sssAmt: 0.8, bruise: 0xa07090, bruiseAmt: 0.6, extAmt: 0.6 },
  pteranodon: { value: 0.18, pal: [0x944c34, 0xdcc0a4], palAmt: 0.6, chroma: 0.95, detail: 'skin', detailAmt: 0.3, detailScale: 8, wet: 0.2, sssAmt: 0.9, extAmt: 0, grime: 0 },
  rex: { value: 0.18, pal: [0x7c4628, 0xd0ac84], palAmt: 0.65, detail: 'scale', detailAmt: 0.5, detailScale: 10, wet: 0.3, wetPatch: 0.9, sssAmt: 0.4, bruise: 0xa08080, bruiseAmt: 0.6, extAmt: 0.5 },
};

/** Palettes for recolored variants, by variant name. These replace the variant's own grade in roster.ts. */
export const VARIANT_LOOKS: Record<string, SkinLook> = {
  'Bile Stalker': { hue: 0, sat: 1, pal: [0x6a6a28, 0xd8cc98] },
  'Ashen Hound': { gain: 0.75, edge: 1.4, pal: [0x3a3432, 0x8a7a70] },
  'Widow Tarantula': { gain: 0.7, pal: [0x4a3c40, 0x9a645c], palAmt: 0.9, bruise: 0xff3020, edge: 1.6 },
  'Abyssal Crusher': { hue: 0, sat: 1, gain: 0.9, pal: [0x2a4a80, 0x90a8c8], palAmt: 0.9 },
  'Cobalt Scarab': { hue: 0, sat: 1, pal: [0x2c3c78, 0x8090c0], palAmt: 0.95, chroma: 0.8 },
  'Rime Lycan': { gain: 1.6, tint: 0xffffff, pal: [0x8090a8, 0xd8e0e8], palAmt: 0.85 },
  'Cinder Stag': { gain: 0.7, edge: 1.4, pal: [0x3a302c, 0x8a7468], palAmt: 0.8 },
  'Albino Crocodile': { sat: 1, gain: 1.6, pal: [0xb09a94, 0xe8dcd4], palAmt: 0.95 },
  'Plague Brute': { hue: 0, sat: 1, pal: [0x5a6034, 0xc4c09c], palAmt: 0.8 },
  'Pale Horror': { sat: 1, tint: 0xffffff, pal: [0x8494a8, 0xd4dce4], palAmt: 0.9 },
  'Storm Pteranodon': { tint: 0xffffff, pal: [0x3c4c70, 0xa8b4cc], palAmt: 0.9 },
  'Magma Bear': { hue: 0, pal: [0x6a2418, 0xc08060], palAmt: 0.8 },
  'Obsidian Hornback': { gain: 0.7, sat: 1, pal: [0x2c2c34, 0x70707c], palAmt: 0.9, edge: 1.8 },
  'Glacial Colossus': { tint: 0xffffff, gain: 1.5, pal: [0x6088b0, 0xc8dcec], palAmt: 0.9 },
};
