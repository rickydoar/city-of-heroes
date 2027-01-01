import type { GameContext, PowerPack } from '@/contracts';
import { strength } from './strength';
import { flight } from './flight';
import { synergies } from './synergies';
import { tickFx } from './fx/fx';
import { flightPreview, strengthPreview } from './preview';

strength.preview = strengthPreview; strength.previewDistance = 18; strength.previewHeight = 2.5;
flight.preview = flightPreview; flight.previewDistance = 18; flight.previewHeight = 3;

export const pack: PowerPack = { powers: [strength, flight], synergies };
export default pack;

/** Keeps effects running when no runtime of this pack is installed. */
export function updateFx(ctx: GameContext, _dt: number) { tickFx(ctx); }
