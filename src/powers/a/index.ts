import type { PowerPack } from '@/contracts';
import { strength } from './strength';
import { flight } from './flight';
import { synergies } from './synergies';
import { flightPreview, strengthPreview } from './preview';

strength.preview = strengthPreview;
flight.preview = flightPreview;

export const pack: PowerPack = { powers: [strength, flight], synergies };
export default pack;
