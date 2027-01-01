import type { Creature } from '../creatures';

export default {
  style: 'cinderborn',
  desc: 'Living basalt split by molten seams and studded with crystal. Immovable, shrugs off energy and elements, and hurls boulders at anything airborne. Raw force cracks it.',
  variants: [{ look: { tint: 0xa0c8ff, gain: 1.5, coat: 0.6, coatCol: 0xc8dcf0, emitCol: 0x50b0ff, wet: 0.4, wetPatch: 0.5 } }],
} satisfies Creature;
