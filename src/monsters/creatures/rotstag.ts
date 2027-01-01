import type { Creature } from '../creatures';

export default {
  style: 'wildgrowth',
  variants: [{ look: { gain: 0.55, sat: 0.4, tint: 0xffc0a0, emitCol: 0xff6010, emit: 1.6, glow: 0xff6010, glowMode: 1, glowAmt: 1.8 } }],
} satisfies Creature;
