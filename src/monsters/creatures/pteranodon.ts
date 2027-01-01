import type { Creature } from '../creatures';

export default {
  style: 'carapace',
  desc: 'A chitin-plated hunter that circles above the rooftops and dives on prey. Meets fliers in their own element. Its thin wing membranes tear under lightning and cold.',
  blood: 0x40505a,
  variants: [{ look: { tint: 0xa0b0e0, sat: 0.7, gain: 0.9, emitCol: 0x80b0ff, emit: 1.8, glow: 0x60a0ff, glowMode: 1, glowAmt: 1.5, rim: 0x80a0ff, rimAmt: 0.2 } }],
} satisfies Creature;
