import type { PowerPack } from '@/contracts';
import { strength } from './strength';
import { flight } from './flight';
import { synergies } from './synergies';
import { flightPreview, strengthPreview } from './preview';

strength.preview = strengthPreview; strength.previewDistance = 18; strength.previewHeight = 2.5;
flight.preview = flightPreview; flight.previewDistance = 18; flight.previewHeight = 3;

export const pack: PowerPack = { powers: [strength, flight], synergies };
export default pack;
