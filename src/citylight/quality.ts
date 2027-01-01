import type { Quality } from '@/contracts';

export interface CityLightSettings {
  /** Texels across each of the two height-map levels (near window and whole city). */
  mapSize: number;
  /** Metres per texel of the near window. */
  nearCell: number;
  /** Main-thread milliseconds per frame spent sampling the world and sweeping shade. */
  budgetMs: number;
  /** Street-light volume: cells across, levels up, metres per cell. */
  volSize: number;
  volLevels: number;
  volCell: number;
  rays: number;
  steps: number;
  /** Frames over which one volume bake is spread. */
  bakeFrames: number;
  /** Sun shafts. 0 steps disables them. */
  shaftSteps: number;
  shaftScale: number;
  /** Scene-graph nodes inspected per frame for late meshes. */
  scanPerFrame: number;
}

export function settingsFor(q: Quality): CityLightSettings {
  switch (q) {
    case 'low':
      return { mapSize: 512, nearCell: 6, budgetMs: 1.5, volSize: 48, volLevels: 8, volCell: 12, rays: 16, steps: 8, bakeFrames: 24, shaftSteps: 0, shaftScale: 0.25, scanPerFrame: 150 };
    case 'medium':
      return { mapSize: 768, nearCell: 5, budgetMs: 2, volSize: 80, volLevels: 12, volCell: 10, rays: 24, steps: 10, bakeFrames: 32, shaftSteps: 12, shaftScale: 0.25, scanPerFrame: 250 };
    case 'high':
      return { mapSize: 1024, nearCell: 4, budgetMs: 2, volSize: 128, volLevels: 16, volCell: 8, rays: 32, steps: 12, bakeFrames: 48, shaftSteps: 20, shaftScale: 0.375, scanPerFrame: 400 };
    case 'ultra':
      return { mapSize: 1024, nearCell: 4, budgetMs: 2.5, volSize: 128, volLevels: 16, volCell: 8, rays: 48, steps: 14, bakeFrames: 48, shaftSteps: 28, shaftScale: 0.5, scanPerFrame: 500 };
    default: {
      const unknown: never = q;
      void unknown;
      return settingsFor('medium');
    }
  }
}
