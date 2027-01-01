import { BARK, TILE, buildFanPalm, buildPalm, buildTree, type TreeModel, type TreeSpec } from './geometry';
import type { TileInfo } from './textures';

export const Sp = { Plane: 0, Ficus: 1, Palm: 2, Cypress: 3, Eucalyptus: 4, Broadleaf: 5, Pine: 6, FanPalm: 7, Shrub: 8, Scrub: 9 } as const;
export const isPalm = (sp: number) => sp === Sp.Palm || sp === Sp.FanPalm;

export interface SpeciesInfo {
  name: string;
  /** Typical mature height in metres. */
  height: number;
  /** Linear multipliers on the atlas colour. */
  tints: [number, number, number][];
  /** Impact power needed to fell a mature tree. */
  toughness: number;
  mass: number;
  gloss: number;
  translucency: number;
  models: number[];
  shrub?: boolean;
}

const noTwigs = { n: 0, t: [0, 1] as [number, number], angle: [0, 1] as [number, number], len: [0, 0] as [number, number], up: 0, out: 0, droop: 0, jitter: 0, segs: 1 };
const plane: TreeSpec = {
  name: 'plane', bark: BARK.plane, barkScale: 1.8, tiles: [TILE.plane, TILE.plane2, TILE.plane, TILE.plane3], wind: 1,
  trunk: { r: 0.32, top: 8.6, lean: 0.05, segs: 8, wobble: 0.07 },
  limbs: { n: 9, y: [3.0, 8.2], tilt: [1.25, 0.35], len: [5.0, 3.0], r: 0.62, up: 0.14, out: 0, droop: 0, jitter: 0.3, segs: 6, vary: 0.25 },
  branches: { n: 5, t: [0.42, 0.97], angle: [0.55, 1.0], len: [0.55, 0.4], up: 0.06, out: 0.02, droop: 0, jitter: 0.3, segs: 4 },
  twigs: { n: 4, t: [0.4, 1], angle: [0.5, 1.1], len: [1.1, 0.7], up: 0.03, out: 0.02, droop: 0.06, jitter: 0.18, segs: 1 },
  cards: { size: [1.15, 1.55], droop: 0.1, sprays: 3.6, cull: 0.12, ao: 0.08, puff: { r: 1, n: 0, sy: 1, skip: 0.18 } },
};
const ficus: TreeSpec = {
  name: 'ficus', bark: BARK.smooth, barkScale: 1.6, tiles: [TILE.ficus, TILE.ficus2], wind: 0.7,
  trunk: { r: 0.3, top: 3.6, lean: 0.03, segs: 6, taper: 0.7, flare: 0.9 },
  limbs: { n: 8, y: [2.3, 3.4], tilt: [1.35, 0.2], len: [4.0, 4.2], r: 0.65, up: 0.1, out: 0.08, droop: 0, jitter: 0.16, segs: 6, vary: 0.18 },
  branches: { n: 5, t: [0.45, 1], angle: [0.5, 1.0], len: [0.55, 0.42], up: 0.05, out: 0.04, droop: 0.03, jitter: 0.18, segs: 4 },
  twigs: { n: 4, t: [0.4, 1], angle: [0.5, 1.1], len: [1.1, 0.7], up: 0.03, out: 0.02, droop: 0.06, jitter: 0.18, segs: 1 },
  cards: { size: [1.2, 1.6], droop: 0.12, sprays: 4.3, cull: 0.15, ao: 0.08, puff: { r: 1, n: 0, sy: 1, skip: 0.15 } },
};
const cypress: TreeSpec = {
  name: 'cypress', bark: BARK.cypress, barkScale: 2.2, tiles: [TILE.cypress, TILE.cypress2], wind: 0.45,
  trunk: { r: 0.6, top: 8, lean: 0.12, segs: 9, wobble: 0.2, taper: 0.5, flare: 0.8 },
  limbs: { n: 10, y: [3.5, 7.8], tilt: [1.05, 0.35], len: [8, 7.5], r: 0.62, up: 0.06, out: 0.08, droop: 0, jitter: 0.32, segs: 9, vary: 0.35, ceiling: 13.5 },
  branches: { n: 4, t: [0.45, 1], angle: [0.6, 1.1], len: [0.42, 0.32], up: 0.15, out: 0.05, droop: 0, jitter: 0.3, segs: 4, flat: 0.6 },
  twigs: noTwigs,
  cards: { size: [1.8, 2.6], droop: -0.15, flat: 0.75, reach: 4.5, ao: 0.1, cull: 0.2, puff: { r: 2.1, n: 18, sy: 0.36, hang: -0.25, at: [0.6, 1] } },
};
const eucalyptus: TreeSpec = {
  name: 'eucalyptus', bark: BARK.euc, barkScale: 3.2, tiles: [TILE.euc, TILE.euc2], wind: 1.3,
  trunk: { r: 0.5, top: 21, lean: 0.06, segs: 12, wobble: 0.07, taper: 0.25, flare: 0.5 },
  limbs: { n: 13, y: [10, 20.5], tilt: [0.8, 0.25], len: [8, 5], r: 0.5, up: 0.04, out: 0.02, droop: 0.01, jitter: 0.16, segs: 7, vary: 0.3 },
  branches: { n: 4, t: [0.5, 1], angle: [0.45, 0.9], len: [0.45, 0.35], up: 0.03, out: 0.03, droop: 0.1, jitter: 0.2, segs: 4 },
  twigs: noTwigs,
  cards: { size: [2.0, 2.8], droop: 1.6, reach: 4.5, ao: 0.07, cull: 0.12, puff: { r: 1.7, n: 13, sy: 1.35, hang: 0.6, skip: 0.2, at: [0.6, 1] } },
};
const broadleaf: TreeSpec = {
  name: 'broadleaf', bark: BARK.furrowed, barkScale: 1.4, tiles: [TILE.broad], wind: 1.1,
  trunk: { r: 0.24, top: 5.5, lean: 0.05, segs: 6, taper: 0.4, wobble: 0.07 },
  limbs: { n: 9, y: [2.5, 5.3], tilt: [1.3, 0.35], len: [3.8, 3.2], r: 0.65, up: 0.12, out: 0.05, droop: 0, jitter: 0.3, segs: 6, vary: 0.25 },
  branches: { n: 5, t: [0.45, 1], angle: [0.5, 1.0], len: [0.5, 0.38], up: 0.02, out: 0.04, droop: 0.06, jitter: 0.3, segs: 4 },
  twigs: { n: 4, t: [0.4, 1], angle: [0.5, 1.1], len: [1.1, 0.7], up: 0.03, out: 0.02, droop: 0.06, jitter: 0.18, segs: 1 },
  cards: { size: [1.1, 1.5], droop: 0.2, sprays: 3.6, cull: 0.12, ao: 0.08, puff: { r: 1, n: 0, sy: 1, skip: 0.17 } },
};
const pine: TreeSpec = {
  name: 'pine', bark: BARK.pine, barkScale: 2.2, tiles: [TILE.pine], wind: 0.6,
  trunk: { r: 0.42, top: 17, lean: 0.05, segs: 10, wobble: 0.08, taper: 0.2 },
  limbs: { n: 18, y: [5.5, 16.5], tilt: [1.4, 0.6], len: [5.5, 2.4], r: 0.42, up: 0.08, out: 0, droop: 0, jitter: 0.2, segs: 6, vary: 0.3 },
  branches: { n: 3, t: [0.45, 1], angle: [0.6, 1.1], len: [0.5, 0.4], up: 0.1, out: 0.03, droop: 0, jitter: 0.2, segs: 3, flat: 0.5 },
  twigs: noTwigs,
  cards: { size: [1.7, 2.3], droop: -0.3, reach: 4, ao: 0.08, cull: 0.15, puff: { r: 1.5, n: 12, sy: 0.65, at: [0.6, 1] } },
};
const shrub: TreeSpec = {
  name: 'shrub', bark: BARK.furrowed, barkScale: 0.6, tiles: [TILE.shrub], wind: 1.5,
  trunk: { r: 0.04, top: 0.5, lean: 0.6, segs: 2, stems: 5, spread: 0.1, flare: 0 },
  limbs: { n: 10, y: [0.2, 0.5], tilt: [1.2, 0.3], len: [0.7, 0.8], r: 0.7, up: 0.3, out: 0.1, droop: 0, jitter: 0.2, segs: 3, vary: 0.25 },
  branches: { n: 1, t: [0.5, 1], angle: [0.5, 1.0], len: [0.5, 0.5], up: 0.2, out: 0.1, droop: 0, jitter: 0.2, segs: 2 },
  twigs: noTwigs,
  cards: { size: [0.6, 0.8], droop: 0.1, reach: 1.2, ao: 0.12, cull: 0.25, puff: { r: 0.45, n: 10, sy: 0.85 } },
};
const scrub: TreeSpec = {
  ...shrub, name: 'scrub', tiles: [TILE.scrub],
  limbs: { ...shrub.limbs, tilt: [1.35, 0.7], len: [0.9, 0.6], up: 0.15 },
  cards: { ...shrub.cards, size: [0.6, 0.85], flat: 0.4, puff: { r: 0.45, n: 9, sy: 0.6 } },
};

export function buildModels(tiles: TileInfo[]) {
  const models: TreeModel[] = [];
  const add = (...m: TreeModel[]) => m.map((x) => models.push(x) - 1);
  const T: [number, number, number][] = [[1, 1, 1], [1.12, 1.06, 0.9], [0.88, 0.95, 1.0]];
  const species: SpeciesInfo[] = [
    { name: 'plane', height: 11, tints: T, toughness: 14, mass: 2500, gloss: 0.6, translucency: 1, models: add(buildTree(plane, 11, tiles), buildTree(plane, 97, tiles)) },
    { name: 'ficus', height: 9, tints: [[1.15, 1.15, 1.1], [1.3, 1.25, 1.1], [1.05, 1.1, 1.15]], toughness: 16, mass: 3000, gloss: 0.4, translucency: 0.7, models: add(buildTree(ficus, 23, tiles), buildTree(ficus, 71, tiles)) },
    { name: 'palm', height: 13, tints: [[1, 1, 1], [1.1, 1.05, 0.9], [0.92, 0.98, 1]], toughness: 20, mass: 4000, gloss: 0.5, translucency: 1, models: add(buildPalm(5, tiles, 10, 130), buildPalm(31, tiles, 12, 140)) },
    { name: 'cypress', height: 15, tints: [[1.15, 1.15, 1.1], [1.25, 1.2, 1.05], [1.05, 1.12, 1.15]], toughness: 24, mass: 8000, gloss: 0.75, translucency: 0.5, models: add(buildTree(cypress, 41, tiles), buildTree({ ...cypress, trunk: { ...cypress.trunk, lean: 0.2 }, limbs: { ...cypress.limbs, ceiling: 12 } }, 58, tiles)) },
    { name: 'eucalyptus', height: 28, tints: [[1, 1, 0.95], [1.1, 1.08, 0.9], [0.9, 0.97, 1.02]], toughness: 22, mass: 9000, gloss: 0.55, translucency: 0.8, models: add(buildTree(eucalyptus, 13, tiles), buildTree({ ...eucalyptus, trunk: { ...eucalyptus.trunk, stems: 2, lean: 0.13, r: 0.4 }, limbs: { ...eucalyptus.limbs, n: 14 } }, 77, tiles)) },
    { name: 'broadleaf', height: 9, tints: [[1, 1, 1], [1.15, 1.1, 0.85], [0.95, 1.0, 1.1]], toughness: 12, mass: 1500, gloss: 0.6, translucency: 1, models: add(buildTree(broadleaf, 3, tiles)) },
    { name: 'pine', height: 20, tints: [[1.1, 1.1, 1.05], [1.2, 1.15, 1], [1, 1.05, 1.1]], toughness: 20, mass: 6000, gloss: 0.7, translucency: 0.6, models: add(buildTree(pine, 19, tiles)) },
    { name: 'fanpalm', height: 16, tints: T, toughness: 16, mass: 2500, gloss: 0.6, translucency: 0.9, models: add(buildFanPalm(7, tiles, 15)) },
    { name: 'shrub', height: 1.5, tints: [[1, 1, 1], [1.15, 1.1, 0.9], [0.9, 1, 1.05]], toughness: 4, mass: 40, gloss: 0.5, translucency: 0.9, shrub: true, models: add(buildTree(shrub, 8, tiles, { shrub: true })) },
    { name: 'scrub', height: 1.2, tints: [[1.2, 1.15, 1.0], [1.35, 1.2, 0.95], [1.1, 1.1, 1.1]], toughness: 4, mass: 30, gloss: 0.7, translucency: 0.7, shrub: true, models: add(buildTree(scrub, 29, tiles, { shrub: true })) },
  ];
  return { models, species };
}
