import { Canvas, Finish, Rendered, finish, hashStr } from './dsp';
import type { Recipe } from './samples';

/** Category drives dedup between auto and explicit sounds, voice limits and mixing. */
export type Cat = 'cast' | 'impact' | 'loop' | 'charge' | 'ultimate' | 'explosion' | 'destruction' | 'melee' | 'whoosh' | 'step' | 'land' | 'move'
  | 'voice' | 'ui' | 'stinger' | 'ambience' | 'ambient' | 'world' | 'music';

export interface SoundDef {
  name: string;
  cat: Cat;
  desc: string;
  dur: number;
  gen: (c: Canvas) => void;
  vol: number;
  /** Reference distance in meters (full volume inside). */
  ref: number;
  /** Max audible distance. */
  range: number;
  priority: number;
  variants: number;
  /** Max simultaneous voices of this sound. */
  max: number;
  /** Minimum seconds between retriggers. */
  gap: number;
  verb: number;
  /** How much this ducks music/ambience, 0..1. */
  duck: number;
  jitter: number;
  stereo: boolean;
  loop: boolean;
  sr: number;
  fin: Finish;
  /** Power family for this sound, if any. */
  family?: string;
  /** Recorded layers mixed over the synthesis when the sample packs are loaded. */
  rec?: Recipe;
  /** The generator itself draws on recorded orchestral samples. */
  usesOrch?: boolean;
}

type Defaults = Omit<SoundDef, 'name' | 'cat' | 'desc' | 'dur' | 'gen'>;
const base: Defaults = { vol: 0.7, ref: 12, range: 220, priority: 5, variants: 2, max: 4, gap: 0.04, verb: 0.15, duck: 0, jitter: 0.05, stereo: false, loop: false, sr: 32000, fin: {} };
const CATS: Record<Cat, Partial<Defaults>> = {
  cast: { vol: 0.55, variants: 3, max: 4, gap: 0.05, priority: 6 },
  impact: { vol: 0.6, variants: 3, max: 5, gap: 0.04, priority: 5 },
  loop: { vol: 0.4, variants: 1, max: 3, loop: true, jitter: 0, priority: 7, fin: { loop: 0.5 } },
  charge: { vol: 0.5, variants: 1, max: 2, priority: 6 },
  ultimate: { vol: 0.95, ref: 40, range: 900, variants: 1, max: 2, gap: 0.3, priority: 10, duck: 0.6, verb: 0.3, stereo: true, jitter: 0.01, fin: { sat: 1.6, verb: 0.5, verbSize: 0.88, loud: 0.36 } },
  explosion: { vol: 0.85, ref: 25, range: 600, variants: 2, max: 4, gap: 0.06, priority: 8, duck: 0.35, verb: 0.3, fin: { sat: 2, loud: 0.36 } },
  destruction: { vol: 0.65, ref: 18, range: 400, variants: 2, max: 4, gap: 0.08, priority: 6, verb: 0.25, fin: { sat: 1.5 } },
  melee: { vol: 0.65, ref: 10, range: 120, variants: 4, max: 4, gap: 0.03, priority: 7, verb: 0.08, jitter: 0.07, fin: { sat: 1.8 } },
  whoosh: { vol: 0.4, ref: 10, range: 100, variants: 3, max: 4, priority: 4, verb: 0.05, jitter: 0.08 },
  step: { vol: 0.14, ref: 8, range: 50, variants: 5, max: 3, gap: 0.08, priority: 1, verb: 0.04, jitter: 0.08, sr: 24000 },
  land: { vol: 0.5, ref: 10, range: 150, variants: 2, max: 2, gap: 0.1, priority: 6, fin: { sat: 1.5 } },
  move: { vol: 0.4, ref: 10, range: 100, variants: 2, max: 2, gap: 0.08, priority: 5 },
  voice: { vol: 0.5, ref: 12, range: 160, variants: 3, max: 2, gap: 0.25, priority: 4, verb: 0.15, jitter: 0.1, sr: 24000 },
  ui: { vol: 0.35, variants: 1, max: 3, gap: 0.03, priority: 9, verb: 0, jitter: 0, sr: 44100 },
  stinger: { vol: 0.6, variants: 1, max: 1, gap: 0.5, priority: 10, verb: 0, jitter: 0, stereo: true, duck: 0.5, sr: 32000, fin: { verb: 0.6, verbSize: 0.86, loud: 0.3 } },
  ambience: { vol: 0.32, variants: 1, max: 1, loop: true, jitter: 0, stereo: true, verb: 0, priority: 10, sr: 22050, fin: { loop: 1.5 } },
  ambient: { vol: 0.3, variants: 2, max: 2, gap: 1, priority: 0, verb: 0.4, ref: 40, range: 600, sr: 22050, jitter: 0.08 },
  world: { vol: 0.5, ref: 12, range: 250, variants: 2, max: 3, gap: 0.1, priority: 4 },
  music: { vol: 1, variants: 1, max: 99, gap: 0, priority: 0, verb: 0, jitter: 0, sr: 32000 },
};

export const DEFS = new Map<string, SoundDef>();

export function def(name: string, cat: Cat, dur: number, desc: string, gen: (c: Canvas) => void, o: Partial<SoundDef> = {}) {
  const d: SoundDef = { ...base, ...CATS[cat], name, cat, dur, desc, gen, ...o };
  d.fin = { ...CATS[cat].fin, ...o.fin };
  if (cat === 'stinger' || cat === 'ultimate') d.usesOrch = true;
  DEFS.set(name, d);
  return d;
}

export function render(d: SoundDef, variant = 0): Rendered {
  const c = new Canvas(d.sr, d.dur, hashStr(d.name) + variant * 7919, d.stereo);
  d.gen(c);
  return finish(c, d.fin);
}
