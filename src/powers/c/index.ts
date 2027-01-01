import type { GameContext, PowerPack } from '@/contracts';
import { fire } from './fire';
import { synergies } from './synergies';
import { hub } from './core/world';
import { preloadModels } from './fx/models';
export { procLog } from './core/kit';
export { setLightUnit } from './fx/fx';

export const pack: PowerPack = { powers: [fire], synergies };
preloadModels();

/** Optional manual clock for hosts that step previews themselves. */
export function stepPackC(ctx: GameContext, dt: number) { const h = hub(ctx); h.manual = true; if (!h.drivers.length) h.step(dt); }
