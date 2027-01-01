import type { Creature } from '../creatures';

export default {
  style: 'ossuary',
  variants: [{ look: { tint: 0xc8e0a0, bruise: 0x90b050, bruiseAmt: 0.9, wet: 0.6, emitCol: 0xa0ff40, emit: 1.5, glow: 0x90e040, glowMode: 1, glowAmt: 1 } }],
} satisfies Creature;
