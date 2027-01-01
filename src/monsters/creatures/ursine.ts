import type { Creature } from '../creatures';

export default {
  style: 'wildgrowth',
  desc: 'A hulking bear of twisted root with hardened resin shards bursting from its back. Punching it hurts you back, and it sheds volleys of shards. Blunt force shatters the growths.',
  blood: 0x6a5030,
  variants: [{ look: { gain: 0.5, sat: 0.4, tint: 0xffc0a0, emitCol: 0xff5010, emit: 1.5, glow: 0xff5010, glowMode: 1, glowAmt: 1.2 } }],
} satisfies Creature;
