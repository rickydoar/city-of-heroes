import type { Creature } from '../creatures';

export default {
  style: 'ossuary',
  variants: [{ look: { tint: 0xc0d8ff, sat: 0.5, gain: 1.3, coat: 0.8, coatCol: 0xc8dcf0, emitCol: 0x60c0ff, emit: 1.4, glow: 0x60b0ff, glowMode: 1, glowAmt: 1 } }],
} satisfies Creature;
