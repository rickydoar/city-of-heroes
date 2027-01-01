import type { GameContext, PowerPack } from '@/contracts';
import { lightning } from './lightning';
import { radiation } from './radiation';
import { synergies } from './synergies';
import { getFx } from './vfx/fx';
import { syncSynFx } from './syn/kit';

export const pack: PowerPack = { powers: [lightning, radiation], synergies };
export default pack;
/** Optional: advance effects when no runtime is installed. Runtimes and rendering drive this automatically. */
export function updateFx(ctx: GameContext, dt: number) { getFx(ctx).sync(dt); syncSynFx(ctx, dt); }
