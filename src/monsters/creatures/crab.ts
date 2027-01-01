import type { Creature } from '../creatures';

export default {
  style: 'carapace',
  variants: [{ look: { hue: 1.1, gain: 0.8, sat: 1.1, emitCol: 0x40c0ff, emit: 1.4 } }],
} satisfies Creature;
