import type { Creature } from '../creatures';

export default {
  style: 'carapace',
  blood: 0x60704a,
  variants: [{ look: { gain: 0.55, sat: 0.35, wet: 0.8, wetPatch: 0.2, emitCol: 0xc070ff, emit: 1.3 } }],
} satisfies Creature;
