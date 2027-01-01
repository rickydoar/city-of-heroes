import type { Builder } from './kit';
import type { Site } from './geo';
import type { MatSetup } from './material';

export interface LandmarkDef extends Site, MatSetup {
  id: string;
  /** Called once per LOD (0 high, 1 medium, 2 low). Declare the same sections at every LOD. */
  build(b: Builder): void;
  /** Half extents [x,z] of the footprint used to sample terrain for seating. */
  extent: [number, number];
  /** 0 = seat at lowest ground, 0.5 = median, 1 = highest. Default 0.6. */
  seat?: number;
  /** Radius in meters of baked ambient occlusion. */
  ao?: number;
  /** Strength multiplier of baked ambient occlusion. */
  aoStrength?: number;
  /** Distances at which LOD 1 and LOD 2 take over, and beyond which the landmark is hidden. */
  lod?: [number, number, number];
  /** Extra exclusion circles in local [x,z,r]. */
  clear?: [number, number, number][];
  /** Multiplier on impact damage. */
  fragility?: number;
  /** Half width of a structure spanning a street: it is centred and narrowed to fit between neighbouring world buildings. */
  fitGap?: number;
  /** Scale of impact holes and debris for small structures. */
  hitScale?: number;
  /** Suggested preview camera in local coords: [camX,camY,camZ, lookX,lookY,lookZ]. */
  view?: [number, number, number, number, number, number];
}
