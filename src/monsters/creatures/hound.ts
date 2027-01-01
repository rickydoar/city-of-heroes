import type { Creature } from '../creatures';

export default {
  style: 'cinderborn',
  desc: 'A feral hound of cracked basalt with obsidian spines down its back. Circles in packs, runs down fleeing targets and drags them to a stop.',
  blood: 0x3a2a24,
  variants: [{ look: { gain: 1.5, sat: 0.6, coat: 0.6, coatCol: 0x9a948c, emit: 1.6, glow: 0xff5010, glowMode: 1, glowAmt: 1.2 } }],
} satisfies Creature;
