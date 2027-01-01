import type { GameContext, PowerPack } from '@/contracts';
import { ice } from './ice';
import { synergies } from './synergies';
import { getFx } from './vfx/fx';

export const pack: PowerPack = { powers: [ice], synergies };
export default pack;
/** Optional: advance effects when no runtime is installed. Runtimes and rendering drive this automatically. */
export function updateFx(ctx: GameContext, dt: number) { getFx(ctx).sync(dt); }
