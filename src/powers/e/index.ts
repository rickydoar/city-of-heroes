import type { PowerPack } from '@/contracts';
import { energy } from './energy';
import { shadow } from './shadow';
import { synergies } from './synergies';

/** Power pack E: Dark Manipulation, Energy Blast and the synergies they lead. */
export const pack: PowerPack = { powers: [shadow, energy], synergies };
