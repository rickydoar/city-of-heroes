import type { Creature } from '../creatures';

export default {
  style: 'wildgrowth',
  name: 'Bramble Tarantula',
  desc: 'A dog-sized spider of woven root that hangs back and spits sticky silk. Its webs pin fast movers in place and drag fliers down. The dry bramble catches fire at once.',
  blood: 0x6a4a30,
  variants: [{ look: { gain: 0.6, sat: 0.6, tint: 0xd0b0b0, emitCol: 0xff2010, emit: 1.5 } }],
} satisfies Creature;
