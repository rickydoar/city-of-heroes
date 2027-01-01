import type { GameContext, PowerPack } from '@/contracts';
import { speed } from './speed';
import { earth } from './earth';
import { synergies } from './synergies';
import { preloadFx, updateFx as tickFx } from './fx';
import { tickKit } from './synfx/kit';

export const updateFx = (ctx: GameContext, dt: number) => { tickFx(ctx, dt); tickKit(ctx); };

export const pack: PowerPack = { powers: [speed, earth], synergies };
// Warm textures and rock scans so the first cast and the selection preview are complete.
if (typeof document !== 'undefined') void preloadFx();
