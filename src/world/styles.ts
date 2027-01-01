import type { SurfaceKind } from '@/contracts';

export const M = {
  asphalt: 0, asphaltWorn: 1, sidewalk: 2, concrete: 3, grass: 4, dryGrass: 5, rock: 6, sand: 7, dirt: 8, forest: 9,
  stucco: 10, plaster: 11, brick: 12, brick2: 13, brick3: 14, siding: 15, stone: 16, panel: 17, cladding: 18, granite: 19,
  roof: 20, gravel: 21, clay: 22, shingle: 23, rubble: 24, broken: 25, pavers: 26, corrugated: 27, metal: 28, fabric: 29, planks: 30, glazed: 31,
  brick4: 32, brick5: 33, brickPaint: 34, limestone: 35, precast: 36, slab: 37, tiles: 38, plasterWorn: 39, granite2: 40, plaza: 41, shutter: 42, siding2: 43,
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
  bands?: boolean;
  roofMat: number; pitchMat: number;
  surface: SurfaceKind;
}

const W = [0xd8d2c4, 0xcfc8b8, 0xe2ddd2, 0xbdb5a5];
export const STYLES: Style[] = [
  /* VIC */ { mats: [M.siding, M.siding2], pal: [0x8d9aa3, 0xa8a184, 0x7f8f7c, 0xb49a86, 0x9a8a94, 0xc2b79a, 0x6f7f8c, 0xa88f6a, 0x8a6f68, 0xb8b4a8, 0x7c8a86, 0xa9a9b4],
    trim: [0xd9d4c8, 0xcfc6b0, 0x5a4a40, 0xe0ddd5], floor: 3.5, bay: 2.4, winW: 0.36, winH: 0.56, sill: 0.24, room: 0, orn: 2,
    roofMat: M.roof, pitchMat: M.shingle, surface: 'wood' },
  /* STUCCO */ { mats: [M.stucco, M.plaster, M.plasterWorn], pal: [0xc9bfa8, 0xb7b9ad, 0xc4b0a0, 0xa9b3b5, 0xd0c8b4, 0xb5a58c, 0xa7ad98, 0xc8b8b0, 0x9fa6a8, 0xd2c3a0, 0xb0a89c, 0xbfc2b8],
    trim: W, floor: 3.1, bay: 3.0, winW: 0.5, winH: 0.46, sill: 0.3, room: 0, orn: 1,
    roofMat: M.roof, pitchMat: M.shingle, surface: 'concrete' },
  /* EDW */ { mats: [M.plaster, M.stucco, M.siding2, M.brickPaint, M.plasterWorn], pal: [0xb4b2aa, 0x9a9ea0, 0xa89a88, 0x8e9890, 0xc0bcb2, 0x8a8e96, 0xa8948c, 0x7e8284, 0xb0a690, 0x96a0a4],
    trim: W, floor: 3.3, bay: 2.9, winW: 0.42, winH: 0.52, sill: 0.26, room: 0, orn: 2, bands: true,
    roofMat: M.roof, pitchMat: M.shingle, surface: 'concrete' },
  /* BRICK */ { mats: [M.brick, M.brick2, M.brick3, M.brick4, M.brick5, M.brick4], pal: [0xffffff, 0xe0d0c8, 0xc8b8b0, 0xf0e0d0, 0xd8c0b0, 0xb8a8a0, 0xa89c98, 0xe8c8b0], raw: true,
    trim: [0xb8ae9c, 0x8c8478, 0x3c3a38, 0xa89c88], floor: 3.7, bay: 3.0, winW: 0.44, winH: 0.54, sill: 0.24, room: 0, orn: 3, bands: true,
    roofMat: M.roof, pitchMat: M.shingle, surface: 'brick' },
  /* GLASS */ { mats: [M.metal], pal: [0x6f8494, 0x7c8c90, 0x5f7080, 0x8a9498, 0x6a7f86, 0x8c8478, 0x58707c, 0x9aa4aa],
    trim: [0x8a8e92, 0x4a4e52, 0xa8acae], floor: 4.0, bay: 1.6, winW: 0.94, winH: 0.8, sill: 0.12, room: 3,
    roofMat: M.gravel, pitchMat: M.metal, surface: 'glass' },
  /* STONE */ { mats: [M.stone, M.limestone, M.granite2, M.limestone, M.slab, M.brickPaint], pal: [0xa8a8a4, 0x8a8c8e, 0xb8b6b0, 0x74767a, 0xa09888, 0x9a9c9e, 0x6a6c70, 0xb0a898, 0x8e8478, 0x9aa0a6],
    trim: [0xb8b8b4, 0x8e8e8c, 0x5e6064], floor: 3.8, bay: 3.0, winW: 0.46, winH: 0.56, sill: 0.22, room: 1, orn: 3, bands: true,
    roofMat: M.gravel, pitchMat: M.clay, surface: 'concrete' },
  /* CONC */ { mats: [M.panel, M.precast, M.slab, M.concrete], pal: [0x9a9c9e, 0x6e7074, 0xb0b2b2, 0x55585c, 0x8a8680, 0x7a8088, 0x6e5a54],
    trim: [0x5a5856, 0x8a8680], floor: 3.8, bay: 3.2, winW: 0.8, winH: 0.5, sill: 0.28, room: 1,
    roofMat: M.gravel, pitchMat: M.metal, surface: 'concrete' },
  /* IND */ { mats: [M.concrete, M.corrugated, M.slab, M.precast], pal: [0x9a968e, 0x8a8c8a, 0xa89c88, 0x7e8488, 0xb0a898, 0x8c7c70, 0x989c90, 0xa0a0a0],
    trim: [0x5c5c5a, 0x6e4a3c], floor: 4.5, bay: 4.5, winW: 0.6, winH: 0.3, sill: 0.5, room: 2,
    roofMat: M.corrugated, pitchMat: M.corrugated, surface: 'concrete' },
  /* CHINA */ { mats: [M.plaster, M.stucco, M.brick4, M.brickPaint, M.tiles, M.plasterWorn], pal: [0xaaa494, 0x9a8074, 0x8e9a8c, 0xb4b0a4, 0x9c9484, 0x86949a, 0xa89490, 0xb8b4aa],
    trim: [0x7a2e26, 0x2f5a48, 0x8a6a30, 0x6a2a24], floor: 3.3, bay: 2.8, winW: 0.46, winH: 0.5, sill: 0.28, room: 0, orn: 1, bands: true,
    roofMat: M.roof, pitchMat: M.clay, surface: 'brick' },
  /* MODERN */ { mats: [M.panel, M.tiles, M.slab, M.brick4, M.plaster, M.siding2], pal: [0xb4b6b6, 0x7e8286, 0x9a948a, 0x55595e, 0xc0c0bc, 0x8a7a6c, 0x6c7884, 0xa0a09c],
    trim: [0x3e4246, 0x8a8c8e], floor: 3.3, bay: 3.4, winW: 0.62, winH: 0.62, sill: 0.2, room: 0, orn: 0,
    roofMat: M.gravel, pitchMat: M.metal, surface: 'concrete' },
  /* MEDIT */ { mats: [M.stucco, M.plaster, M.plasterWorn], pal: [0xd4c8b0, 0xcbb89c, 0xd8d0c0, 0xc4b4a4, 0xcfc0a0, 0xbfb8a8, 0xd0b8a4, 0xc8c4b4],
    trim: [0xe0d8c8, 0x6a4a38, 0x4a5a50], floor: 3.2, bay: 3.0, winW: 0.42, winH: 0.5, sill: 0.28, room: 0, orn: 2,
    roofMat: M.roof, pitchMat: M.clay, surface: 'concrete' },
  /* PRESIDIO */ { mats: [M.siding, M.brick, M.stucco], pal: [0xdcd8cc, 0xd4ccb8, 0xe0dcd4, 0xcfc4a8],
    trim: [0xe4e0d6, 0x4c5a48], floor: 3.4, bay: 3.0, winW: 0.34, winH: 0.52, sill: 0.26, room: 0, orn: 2,
    roofMat: M.clay, pitchMat: M.clay, surface: 'wood' },
  /* HOUSE */ { mats: [M.siding, M.siding2, M.stucco, M.planks], pal: [0xa89c88, 0x8c9488, 0xb8b0a0, 0x8a7c6c, 0x9aa0a4, 0xc0b49c, 0x7c7468, 0xa8a090, 0x94887c, 0xb0a8a0],
    trim: W, floor: 3.0, bay: 3.4, winW: 0.42, winH: 0.46, sill: 0.3, room: 0, orn: 2,
    roofMat: M.shingle, pitchMat: M.shingle, surface: 'wood' },
  /* CIVIC */ { mats: [M.limestone, M.stone, M.granite2], pal: [0xb4b2ac, 0xa0a09c, 0xbab4a8, 0x94969a],
    trim: [0xd4ccbc], floor: 5.0, bay: 4.0, winW: 0.4, winH: 0.6, sill: 0.2, room: 1, orn: 3, bands: true,
    roofMat: M.gravel, pitchMat: M.clay, surface: 'concrete' },
  /* GARAGE */ { mats: [M.concrete], pal: [0x9c9890, 0x8e8a84, 0xa8a296],
    trim: [0x8a8680], floor: 3.0, bay: 6, winW: 0.9, winH: 0.5, sill: 0.35, room: 2,
    roofMat: M.asphalt, pitchMat: M.concrete, surface: 'concrete' },
  /* SHED */ { mats: [M.plaster, M.slab, M.corrugated, M.precast], pal: [0xc4bcaa, 0xb4ac9c, 0xa8a498, 0xcac2b0],
    trim: [0x8a8478, 0x5a6a6a], floor: 5, bay: 5, winW: 0.6, winH: 0.4, sill: 0.4, room: 2,
    roofMat: M.corrugated, pitchMat: M.corrugated, surface: 'concrete' },
];


/** Curated tower looks (ids from tools/world/districts.py). pattern: 0 curtain, 1 vertical fins, 2 punched grid, 3 ribbon, 4 deco piers, 5 deep frame. */
export interface TowerLook { wall: number; glass: number; pattern: number; bay: number; ww: number; wh: number; mat: number }
export const TOWER_LOOKS: (TowerLook | null)[] = [null,
  { wall: 0x4a3530, glass: 0x3e3a3c, pattern: 1, bay: 1.8, ww: 0.68, wh: 0.78, mat: M.granite },
  { wall: 0xb8b8b4, glass: 0x4a5660, pattern: 1, bay: 1.6, ww: 0.68, wh: 0.82, mat: M.slab },
  { wall: 0x9aa2a8, glass: 0x7d93a8, pattern: 0, bay: 1.5, ww: 0.95, wh: 0.88, mat: M.metal },
  { wall: 0x8a949c, glass: 0x5f7a94, pattern: 0, bay: 1.6, ww: 0.94, wh: 0.82, mat: M.metal },
  { wall: 0x6e7072, glass: 0x56626c, pattern: 3, bay: 1.6, ww: 0.97, wh: 0.68, mat: M.granite2 },
  { wall: 0x8e9092, glass: 0x42505a, pattern: 2, bay: 2.4, ww: 0.72, wh: 0.64, mat: M.granite2 },
  { wall: 0xa8a49a, glass: 0x3e444a, pattern: 4, bay: 2.6, ww: 0.64, wh: 0.7, mat: M.limestone },
  { wall: 0x7a6e6a, glass: 0x48525c, pattern: 2, bay: 3.0, ww: 0.76, wh: 0.62, mat: M.granite2 },
  { wall: 0x3a4042, glass: 0x5a7a7c, pattern: 0, bay: 1.5, ww: 0.92, wh: 0.78, mat: M.metal },
  { wall: 0x8a5e4c, glass: 0x3a3e44, pattern: 2, bay: 3.0, ww: 0.62, wh: 0.64, mat: M.brickPaint },
  { wall: 0x8c8c8a, glass: 0x444c54, pattern: 3, bay: 2.0, ww: 0.96, wh: 0.6, mat: M.slab },
];
