import type { SkinLook } from './material';
import { DEFS, type Affix, type Def, type Variant } from './roster';

export type CreatureStyle = 'ossuary' | 'carapace' | 'wildgrowth' | 'cinderborn';

/** Presentation of one remade creature. Gameplay values stay in roster.ts. */
export interface Creature {
  style: CreatureStyle;
  /** Replaces the roster name or description when the old one no longer fits the model. */
  name?: string;
  desc?: string;
  /** Overrides on top of the look baked into the model. */
  look?: SkinLook;
  /** One entry per roster variant, in the same order. */
  variants?: { name?: string; look: SkinLook }[];
  /** Color of blood and ichor effects. */
  blood?: number;
}

const files = import.meta.glob<{ default: Creature }>('./creatures/*.ts', { eager: true });
export const CREATURES: Record<string, Creature> = {};
/** Roster name and description from before any rename, so text-matched encounters pick the same creatures. */
export const ORIGIN: Record<string, { name: string; desc: string }> = {};
for (const f in files) {
  const kind = f.slice(f.lastIndexOf('/') + 1, -3); const c = files[f].default; CREATURES[kind] = c;
  const d = DEFS.get(kind); if (!d) continue;
  if (c.name || c.desc) ORIGIN[kind] = { name: d.name, desc: d.desc };
  if (c.name) d.name = c.name;
  if (c.desc) d.desc = c.desc;
  if (c.blood !== undefined) d.blood = c.blood;
  c.variants?.forEach((v, i) => { const t = d.variants?.[i]; if (t && v.name) t.name = v.name; });
}

/** Affix looks tuned for the baked materials, which already carry their own color and glow. */
const AFFIX_LOOKS: Record<string, SkinLook> = {
  hulking: { gain: 0.9 },
  frenzied: { bruise: 0xe07060, bruiseAmt: 0.6, emit: 1.3 },
  venomous: { emitCol: 0x80ff40, bruise: 0x90c070, bruiseAmt: 0.7 },
  warded: { rim: 0x8090ff, rimAmt: 0.3 },
  searing: { emitCol: 0xff5a18, glow: 0xff5a18, glowMode: 1, glowAmt: 1.5 },
  regenerating: { wet: 0.5, bruise: 0xc07080, bruiseAmt: 0.6 },
  snaring: { sat: 0.7, coat: 0.4, coatCol: 0xb0b0a0 },
};

/** Combines the baked look with the creature, variant and affix layers. In the layers `emit` is a multiplier. */
export function creatureLook(def: Def, baked: SkinLook, variant?: Variant, affix?: Affix): SkinLook {
  const c = CREATURES[def.kind];
  const look: SkinLook = { ...baked, ...c.look, baked: true };
  const v = variant && c.variants?.[def.variants!.indexOf(variant)]?.look;
  for (const layer of [v, affix && AFFIX_LOOKS[affix.id]]) {
    if (!layer) continue;
    const emit = (look.emit ?? 2) * (layer.emit ?? 1);
    Object.assign(look, layer, { emit });
  }
  return look;
}
