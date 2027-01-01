import type { Creature } from '../creatures';

export default {
  style: 'cinderborn',
  desc: 'A beetle armored in volcanic glass that scatters energy blasts. Takes wing to ram distant targets and sprays scalding chemicals. Heavy blows crack the shell.',
  blood: 0x3a2a24,
  variants: [{ look: { tint: 0xb0c4ff, gain: 1.1, emitCol: 0x3080ff, emit: 1.3 } }],
} satisfies Creature;
