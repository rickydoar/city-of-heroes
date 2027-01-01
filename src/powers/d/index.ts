import type { PowerPack } from '@/contracts';
import { speed } from './speed';
import { earth } from './earth';
import { synergies } from './synergies';
import { preloadFx } from './fx';

export { updateFx } from './fx';

export const pack: PowerPack = { powers: [speed, earth], synergies };
// Warm textures and rock scans so the first cast and the selection preview are complete.
if (typeof document !== 'undefined') void preloadFx();
