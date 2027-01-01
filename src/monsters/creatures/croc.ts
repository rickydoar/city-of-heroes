import type { Creature } from '../creatures';

export default {
  style: 'cinderborn',
  blood: 0x3a2a24,
  variants: [{ look: { gain: 3.2, sat: 0.2, tint: 0xfff0f0, emitCol: 0xff3050, emit: 1.2 } }],
} satisfies Creature;
