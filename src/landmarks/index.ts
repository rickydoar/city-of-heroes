import type { GameContext } from '@/contracts';
import { DEFS } from './defs';
import { buildLandmarks, type LandmarkRuntime } from './system';

export type { LandmarkRuntime };
/** Builds every hand-made San Francisco landmark. Call right after the world is created. */
export function createLandmarks(ctx: GameContext): Promise<LandmarkRuntime> { return buildLandmarks(ctx, DEFS); }
