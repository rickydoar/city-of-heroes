import './sounds/powers';
import './sounds/combat';
import './sounds/creatures';
import './sounds/ui';
import './sounds/ambience';
import './sounds/instruments';
import { synergyRecipe } from './sounds/recorded';
import { DEFS, render, SoundDef } from './def';
import { defineSynergy } from './sounds/powers';
import { Rendered } from './dsp';
import { composite, recipeReady, hasPack } from './samples';

export { DEFS, render };
export type { SoundDef };

export function getDef(name: string): SoundDef | undefined {
  const d = DEFS.get(name);
  if (d) return d;
  if (name.startsWith('synergy.')) {
    const ids = name.slice(8).split('+');
    const s = DEFS.get(defineSynergy(ids))!;
    s.rec = synergyRecipe(ids);
    return s;
  }
  return undefined;
}
/** Pure synthesis; this is what runs in the worker. */
export function renderName(name: string, variant: number): Rendered | null {
  const d = getDef(name);
  return d ? render(d, variant) : null;
}
/** Synthesis plus recorded layers when available. */
export const sampled = (d: SoundDef) => !!d.rec || !!d.usesOrch;
export function renderFull(d: SoundDef, variant: number): { r: Rendered; mixed: boolean } {
  if (d.usesOrch && !d.rec) return { r: render(d, variant), mixed: hasPack('orch') };
  if (!d.rec || !recipeReady(d.rec)) return { r: render(d, variant), mixed: false };
  const n = Math.ceil((d.dur - (d.fin.loop ?? 0)) * d.sr);
  const base: Rendered = d.rec.synth > 0 ? render(d, variant) : { sr: d.sr, ch: Array.from({ length: d.stereo ? 2 : 1 }, () => new Float32Array(n)) };
  return { r: composite(d, d.rec, base, variant), mixed: true };
}
