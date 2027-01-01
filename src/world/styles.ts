import type { SurfaceKind } from '@/contracts';

export const M = {
  asphalt: 0, asphaltWorn: 1, sidewalk: 2, concrete: 3, grass: 4, dryGrass: 5, rock: 6, sand: 7, dirt: 8, forest: 9,
  stucco: 10, plaster: 11, brick: 12, brick2: 13, brick3: 14, siding: 15, stone: 16, panel: 17, cladding: 18, granite: 19,
  roof: 20, gravel: 21, clay: 22, shingle: 23, rubble: 24, broken: 25, pavers: 26, corrugated: 27, metal: 28, fabric: 29, planks: 30, bark: 31,
} as const;

export const STYLE_NAMES = ['victorian', 'stucco', 'edwardian', 'brick', 'glass', 'stone', 'office', 'industrial', 'chinatown', 'modern', 'mediterranean', 'presidio', 'house', 'civic', 'garage', 'warehouse'];
export const ST = { VIC: 0, STUCCO: 1, EDW: 2, BRICK: 3, GLASS: 4, STONE: 5, CONC: 6, IND: 7, CHINA: 8, MODERN: 9, MEDIT: 10, PRESIDIO: 11, HOUSE: 12, CIVIC: 13, GARAGE: 14, SHED: 15 } as const;

export interface Style {
  mats: number[];
  /** sRGB tints. When `raw` the texture keeps its own colour, multiplied by the tint. */
  pal: number[]; raw?: boolean;
  trim: number[];
  floor: number; bay: number; winW: number; winH: number; sill: number;
  /** 0 residential, 1 office, 2 industrial, 3 curtain wall */
  room: number;
  orn?: number; // window surround: 0 none, 1 sill, 2 casing, 3 classical
  facades?: number[];
  bands?: boolean;
  roofMat: number; pitchMat: number;
  surface: SurfaceKind;
}

const W = [0xd8d2c4, 0xcfc8b8, 0xe2ddd2, 0xbdb5a5];
export const STYLES: Style[] = [
  /* VIC */ { mats: [M.siding], pal: [0x8d9aa3, 0xa8a184, 0x7f8f7c, 0xb49a86, 0x9a8a94, 0xc2b79a, 0x6f7f8c, 0xa88f6a, 0x8a6f68, 0xb8b4a8, 0x7c8a86, 0xa9a9b4],
    trim: [0xd9d4c8, 0xcfc6b0, 0x5a4a40, 0xe0ddd5], floor: 3.5, bay: 2.4, winW: 0.36, winH: 0.56, sill: 0.24, room: 0, orn: 2,
    roofMat: M.roof, pitchMat: M.shingle, surface: 'wood' },
  /* STUCCO */ { mats: [M.stucco, M.plaster], pal: [0xc9bfa8, 0xb7b9ad, 0xc4b0a0, 0xa9b3b5, 0xd0c8b4, 0xb5a58c, 0xa7ad98, 0xc8b8b0, 0x9fa6a8, 0xd2c3a0, 0xb0a89c, 0xbfc2b8],
    trim: W, floor: 3.1, bay: 3.0, winW: 0.5, winH: 0.46, sill: 0.3, room: 0, orn: 1,
    roofMat: M.roof, pitchMat: M.shingle, surface: 'concrete' },
  /* EDW */ { mats: [M.plaster, M.stucco, M.siding], pal: [0xc8bca4, 0xb3ab9c, 0xa89a88, 0xc2b6a8, 0x9c9a90, 0xbfae90, 0xa7a79c, 0xb8a090, 0xcfc6b2, 0x8f8a80],
    trim: W, floor: 3.3, bay: 2.9, winW: 0.42, winH: 0.52, sill: 0.26, room: 0, orn: 2, bands: true,
    roofMat: M.roof, pitchMat: M.shingle, surface: 'concrete' },
  /* BRICK */ { mats: [M.brick, M.brick2, M.brick3], pal: [0xffffff, 0xe0d0c8, 0xc8b8b0, 0xf0e0d0, 0xd8c0b0, 0xb8a8a0], raw: true,
    trim: [0xb8ae9c, 0x8c8478, 0x3c3a38, 0xa89c88], floor: 3.7, bay: 3.0, winW: 0.44, winH: 0.54, sill: 0.24, room: 0, orn: 3, bands: true,
    roofMat: M.roof, pitchMat: M.shingle, surface: 'brick' },
  /* GLASS */ { mats: [M.metal], pal: [0x6f8494, 0x7c8c90, 0x5f7080, 0x8a9498, 0x6a7f86, 0x8c8478, 0x58707c, 0x9aa4aa],
    trim: [0x8a8e92, 0x4a4e52, 0xa8acae], floor: 4.0, bay: 1.6, winW: 0.94, winH: 0.8, sill: 0.12, room: 3, facades: [0, 1, 8, 11, 0, 2],
    roofMat: M.gravel, pitchMat: M.metal, surface: 'glass' },
  /* STONE */ { mats: [M.stone, M.plaster, M.stone], pal: [0xc4b8a0, 0xb5ab98, 0xa89e8c, 0xcfc4ac, 0x9e9484, 0xbcae98, 0xaaa69c, 0xc0b09a],
    trim: [0xcfc6b2, 0xb0a690, 0x8a8070], floor: 3.8, bay: 3.0, winW: 0.46, winH: 0.56, sill: 0.22, room: 1, facades: [3, 6, 10], orn: 3, bands: true,
    roofMat: M.gravel, pitchMat: M.clay, surface: 'concrete' },
  /* CONC */ { mats: [M.panel, M.concrete], pal: [0xa8a49c, 0x9a968e, 0xb4aea2, 0x8c8884, 0xa09688, 0x7a6a62],
    trim: [0x5a5856, 0x8a8680], floor: 3.8, bay: 3.2, winW: 0.8, winH: 0.5, sill: 0.28, room: 1, facades: [4, 6, 7, 9, 2],
    roofMat: M.gravel, pitchMat: M.metal, surface: 'concrete' },
  /* IND */ { mats: [M.concrete, M.corrugated, M.panel], pal: [0x9a968e, 0x8a8c8a, 0xa89c88, 0x7e8488, 0xb0a898, 0x8c7c70, 0x989c90, 0xa0a0a0],
    trim: [0x5c5c5a, 0x6e4a3c], floor: 4.5, bay: 4.5, winW: 0.6, winH: 0.3, sill: 0.5, room: 2,
    roofMat: M.corrugated, pitchMat: M.corrugated, surface: 'concrete' },
  /* CHINA */ { mats: [M.plaster, M.stucco, M.brick2], pal: [0xb8a888, 0xa88a78, 0x9aa490, 0xc0b49c, 0xa89880, 0x8e9a9c, 0xb49c90, 0xc4b8a0],
    trim: [0x7a2e26, 0x2f5a48, 0x8a6a30, 0x6a2a24], floor: 3.3, bay: 2.8, winW: 0.46, winH: 0.5, sill: 0.28, room: 0, orn: 1, bands: true,
    roofMat: M.roof, pitchMat: M.clay, surface: 'brick' },
  /* MODERN */ { mats: [M.panel, M.cladding, M.plaster, M.brick], pal: [0xb8b6b0, 0x8e9092, 0xa89c8c, 0x6e7276, 0xc4c0b6, 0x9a8a7c, 0x7c868c, 0xaaa49a],
    trim: [0x3e4246, 0x8a8c8e], floor: 3.3, bay: 3.4, winW: 0.62, winH: 0.62, sill: 0.2, room: 0, facades: [5, 7, 9, 10], orn: 0,
    roofMat: M.gravel, pitchMat: M.metal, surface: 'concrete' },
  /* MEDIT */ { mats: [M.stucco, M.plaster], pal: [0xd4c8b0, 0xcbb89c, 0xd8d0c0, 0xc4b4a4, 0xcfc0a0, 0xbfb8a8, 0xd0b8a4, 0xc8c4b4],
    trim: [0xe0d8c8, 0x6a4a38, 0x4a5a50], floor: 3.2, bay: 3.0, winW: 0.42, winH: 0.5, sill: 0.28, room: 0, orn: 2,
    roofMat: M.roof, pitchMat: M.clay, surface: 'concrete' },
  /* PRESIDIO */ { mats: [M.siding, M.brick, M.stucco], pal: [0xdcd8cc, 0xd4ccb8, 0xe0dcd4, 0xcfc4a8],
    trim: [0xe4e0d6, 0x4c5a48], floor: 3.4, bay: 3.0, winW: 0.34, winH: 0.52, sill: 0.26, room: 0, orn: 2,
    roofMat: M.clay, pitchMat: M.clay, surface: 'wood' },
  /* HOUSE */ { mats: [M.siding, M.stucco, M.planks], pal: [0xa89c88, 0x8c9488, 0xb8b0a0, 0x8a7c6c, 0x9aa0a4, 0xc0b49c, 0x7c7468, 0xa8a090, 0x94887c, 0xb0a8a0],
    trim: W, floor: 3.0, bay: 3.4, winW: 0.42, winH: 0.46, sill: 0.3, room: 0, orn: 2,
    roofMat: M.shingle, pitchMat: M.shingle, surface: 'wood' },
  /* CIVIC */ { mats: [M.stone, M.granite], pal: [0xc8c0b0, 0xb8b2a6, 0xcfc6b4, 0xaaa69e],
    trim: [0xd4ccbc], floor: 5.0, bay: 4.0, winW: 0.4, winH: 0.6, sill: 0.2, room: 1, orn: 3, bands: true,
    roofMat: M.gravel, pitchMat: M.clay, surface: 'concrete' },
  /* GARAGE */ { mats: [M.concrete], pal: [0x9c9890, 0x8e8a84, 0xa8a296],
    trim: [0x8a8680], floor: 3.0, bay: 6, winW: 0.9, winH: 0.5, sill: 0.35, room: 2,
    roofMat: M.asphalt, pitchMat: M.concrete, surface: 'concrete' },
  /* SHED */ { mats: [M.plaster, M.concrete, M.corrugated], pal: [0xc4bcaa, 0xb4ac9c, 0xa8a498, 0xcac2b0],
    trim: [0x8a8478, 0x5a6a6a], floor: 5, bay: 5, winW: 0.6, winH: 0.4, sill: 0.4, room: 2,
    roofMat: M.corrugated, pitchMat: M.corrugated, surface: 'concrete' },
];


/** Curated tower looks (ids from tools/world/districts.py). pattern: 0 curtain, 1 vertical fins, 2 punched grid, 3 ribbon, 4 deco piers, 5 deep frame. */
export interface TowerLook { wall: number; glass: number; pattern: number; bay: number; ww: number; wh: number; mat: number }
export const TOWER_LOOKS: (TowerLook | null)[] = [null,
  { wall: 0x4a3530, glass: 0x3a3434, pattern: 1, bay: 1.8, ww: 0.55, wh: 0.72, mat: M.granite },
  { wall: 0xcfcac0, glass: 0x4a5258, pattern: 1, bay: 1.6, ww: 0.5, wh: 0.8, mat: M.panel },
  { wall: 0x9aa2a8, glass: 0x7d93a3, pattern: 0, bay: 1.5, ww: 0.95, wh: 0.86, mat: M.metal },
  { wall: 0x8a949c, glass: 0x5f7a90, pattern: 0, bay: 1.6, ww: 0.93, wh: 0.8, mat: M.metal },
  { wall: 0x8c8478, glass: 0x6a6a66, pattern: 3, bay: 1.6, ww: 0.96, wh: 0.6, mat: M.granite },
  { wall: 0xa8a296, glass: 0x3e464c, pattern: 2, bay: 2.4, ww: 0.62, wh: 0.58, mat: M.panel },
  { wall: 0xc2ae90, glass: 0x3a3c40, pattern: 4, bay: 2.6, ww: 0.5, wh: 0.62, mat: M.stone },
  { wall: 0xa88a7c, glass: 0x48525a, pattern: 2, bay: 3.0, ww: 0.7, wh: 0.55, mat: M.granite },
  { wall: 0x6e7a78, glass: 0x5a7a78, pattern: 0, bay: 1.5, ww: 0.9, wh: 0.75, mat: M.metal },
  { wall: 0xb8a48c, glass: 0x3a3c40, pattern: 2, bay: 3.0, ww: 0.5, wh: 0.58, mat: M.stone },
  { wall: 0x9c968c, glass: 0x40464a, pattern: 3, bay: 2.0, ww: 0.95, wh: 0.5, mat: M.concrete },
];
