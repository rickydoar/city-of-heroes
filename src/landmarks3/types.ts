import type { Builder } from './builder';
import geo from './geo.json';

export interface GeoPart { rings: number[][]; min?: number; h: number; colour?: string; roof?: string; roofH?: number; roofColour?: string; desc?: string }
export interface GeoBuilding { ring: number[]; h?: number; peak?: number; base?: number; colour?: string; roof?: string; roofH?: number; roofColour?: string; name?: string; kind?: string }
/** Footprints in metres relative to the landmark anchor (+x east, +z south). © OpenStreetMap contributors (ODbL); DataSF. */
export interface Geo { center: number[]; ground: number[]; ring: number[]; field?: number[]; colonnade?: number[][]; lagoon?: number[]; parts?: GeoPart[]; buildings?: GeoBuilding[] }

export type LandmarkId = 'palaceFineArts' | 'paintedLadies' | 'sutro' | 'oraclePark' | 'alcatraz' | 'cityHall' | 'conservatory' | 'ghirardelli';
export const GEO = geo as unknown as Record<LandmarkId, Geo>;

export interface LandmarkDef {
  id: LandmarkId;
  /** Build geometry for b.lod. Colliders, lights and the chunk list are taken from the LOD 2 pass, so declare them at every LOD in the same order. */
  build(b: Builder, geo: Geo): void;
  /** Distances (m, from the bounding sphere surface) at which LOD 0 and LOD 1 end. */
  lod?: [number, number];
  /** Extra exclusion circles [x, z, r] for footprints reaching outside the contract radius. */
  exclude?: [number, number, number][];
  /** Multiplier on incoming destruction power (lower = tougher). */
  fragility?: number;
  /** Collapsing sections topple rigidly about their base, carrying the sections they support. */
  topple?: boolean;
  /** Camera poses for the dev harness: [eye, target] in local coords. */
  views?: { name: string; eye: [number, number, number]; at: [number, number, number]; fov?: number }[];
}
