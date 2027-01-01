import type { Creature } from '../creatures';

export default {
  style: 'ossuary',
  variants: [{ look: { tint: 0xc0d8a0, bruise: 0x90a050, bruiseAmt: 1, wet: 0.5, emitCol: 0xa0ff40, emit: 1.5, glow: 0x90e040, glowMode: 1, glowAmt: 1 } }],
} satisfies Creature;
