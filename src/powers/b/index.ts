import type { PowerPack } from '@/contracts';
import { gravity } from './gravity';
import { synergies } from './synergies';
import { telekinesis } from './telekinesis';
export const pack: PowerPack = { powers: [telekinesis, gravity], synergies };
export { procs } from './core/kit';
export { updateFx } from './fx/fx';
