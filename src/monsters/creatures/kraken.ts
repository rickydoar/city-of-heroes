import type { Creature } from '../creatures';

export default {
  style: 'carapace',
  look: { gain: 1.3 },
  desc: 'A deep-sea cephalopod hauled onto land beneath a spiked, armored mantle. Anchors itself with its arms so it cannot be lifted, reels in fliers and blinds with ink.',
  variants: [{ look: { sat: 0.25, gain: 2.0, tint: 0xc0d0e0, emitCol: 0x40c0ff, emit: 1.4 } }],
} satisfies Creature;
