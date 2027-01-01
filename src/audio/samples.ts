// Recorded CC0 layers, composited over the synthesized render of a sound.
import index from './samples.json';
import { Buf, Curve, Rendered, Rng, hashStr, filter, env, clamp, gain } from './dsp';
import type { SoundDef } from './def';

export type PackId = 'sfx' | 'beds' | 'orch';
export const PACK_IDS: PackId[] = ['sfx', 'orch', 'beds'];
export const PACK_RATE: Record<PackId, number> = { sfx: 32000, beds: 24000, orch: 32000 };
const INDEX = index as unknown as Record<PackId, Record<string, number[][]>>;

interface Pack { ch: Int16Array[]; sr: number }
const packs: Partial<Record<PackId, Pack>> = {};

export const toInt16 = (c: Float32Array) => { const o = new Int16Array(c.length); for (let i = 0; i < c.length; i++) o[i] = clamp(c[i], -1, 1) * 32767; return o; };
export function setPack(id: PackId, chans: (Float32Array | Int16Array)[], sr: number) {
  packs[id] = { sr, ch: chans.map((c) => (c instanceof Int16Array ? c : toInt16(c))) };
}
export const hasPack = (id: PackId) => !!packs[id];
export const packOf = (group: string): PackId => (INDEX.beds[group] ? 'beds' : INDEX.orch[group] ? 'orch' : 'sfx');
export const hasGroup = (group: string) => !!INDEX[packOf(group)][group];

/** A recorded orchestral note (or hit when `midi` is omitted), or null if unavailable. */
export function instrument(inst: string, sr: number, midi?: number, maxLen = 10, rate = 1): Buf | null {
  const g = `o_${inst}`, list = INDEX.orch[g];
  if (!packs.orch || !list) return null;
  let i = 0;
  if (midi !== undefined) {
    for (let k = 1; k < list.length; k++) if (Math.abs(list[k][2] - midi) < Math.abs(list[i][2] - midi)) i = k;
    rate *= Math.pow(2, (midi - list[i][2]) / 12);
  }
  const b = clip(g, i, sr, rate, maxLen)![0];
  if (b.length >= Math.floor(maxLen * sr)) { const fo = Math.floor(b.length * 0.35); for (let k = 0; k < fo; k++) b[b.length - 1 - k] *= k / fo; }
  return b;
}

export interface Layer {
  g: string;
  /** Level relative to full scale. */
  v?: number;
  t?: number;
  /** Playback rate. */
  r?: number;
  /** Max length in seconds. */
  len?: number;
  /** Fixed clip index. */
  i?: number;
  lp?: number; hp?: number;
  e?: Curve;
  /** Fade-in seconds. */
  fi?: number;
  rev?: boolean;
  pan?: number;
  /** Tile the clip to fill the whole sound (beds and loops). */
  fill?: boolean;
  /** Scatter n copies across this many seconds. */
  n?: number; spread?: number;
}
export interface Recipe { synth: number; layers: Layer[]; dur?: number }

function clip(group: string, i: number, sr: number, rate: number, maxLen: number, offset = 0, wrap = false): Buf[] | null {
  const id = packOf(group), p = packs[id], list = INDEX[id][group];
  if (!p || !list) return null;
  const [a, d] = list[((i % list.length) + list.length) % list.length];
  const s0 = Math.floor(a * p.sr) + 32, n = Math.floor(d * p.sr) - 64;
  const step = (p.sr / sr) * rate;
  const avail = Math.floor((n - 1) / step);
  const len = wrap ? Math.floor(maxLen * sr) : Math.min(avail, Math.floor(maxLen * sr));
  const xf = Math.min(Math.floor(0.4 * p.sr), n >> 2);
  return p.ch.map((c) => {
    const o = new Float32Array(Math.max(1, len));
    let pos = wrap ? (offset * (n - xf)) % (n - xf) : 0;
    const span = n - xf;
    for (let k = 0; k < len; k++) {
      const j = pos | 0, f = pos - j;
      let x = c[s0 + j] + (c[s0 + j + 1] - c[s0 + j]) * f;
      if (wrap && j < xf) { const w = j / xf; x = x * w + c[s0 + j + span] * (1 - w); }
      o[k] = x / 32767;
      pos += step;
      if (wrap && pos >= span) pos -= span;
    }
    return o;
  });
}

function loudness(b: Buf, sr: number) {
  const w = Math.max(1, Math.min(b.length, Math.floor(sr * 0.1)));
  let acc = 0, m = 0;
  for (let i = 0; i < b.length; i++) { acc += b[i] * b[i]; if (i >= w) acc -= b[i - w] * b[i - w]; if (acc > m) m = acc; }
  return Math.sqrt(m / w);
}

export function recipeReady(r: Recipe) { return r.layers.every((l) => hasPack(packOf(l.g))); }

/** Mix recorded layers over a finished synth render. */
export function composite(d: SoundDef, r: Recipe, synth: Rendered, variant: number): Rendered {
  const sr = Math.max(synth.sr, d.cat === 'ambience' ? 24000 : 32000);
  const rng = new Rng(hashStr(d.name) * 31 + variant * 104729);
  const xf = d.loop ? Math.floor((d.fin.loop ?? 0.5) * sr) : 0;
  const baseLen = Math.floor((synth.ch[0].length / synth.sr) * sr);
  const len = d.loop ? Math.floor((r.dur ?? synth.ch[0].length / synth.sr) * sr) + xf : Math.max(baseLen, Math.floor((r.dur ?? 0) * sr));
  const nch = synth.ch.length;
  const out: Buf[] = Array.from({ length: nch }, () => new Float32Array(len));
  const target = (d.fin.loud ?? 0.3) * 0.9;

  if (r.synth > 0) {
    const ratio = synth.sr / sr;
    for (let c = 0; c < nch; c++) {
      const s = synth.ch[c], o = out[c];
      const lim = d.loop ? len : Math.min(len, baseLen - 1);
      for (let i = 0; i < lim; i++) {
        let p = i * ratio; if (d.loop) p %= s.length;
        const j = p | 0, f = p - j;
        o[i] = (s[j] + ((s[j + 1] ?? s[0]) - s[j]) * f) * r.synth;
      }
    }
  }

  for (const L of r.layers) {
    const count = (INDEX[packOf(L.g)][L.g] ?? []).length;
    if (!count) continue;
    const copies = L.n ?? 1;
    const first = L.i ?? (hashStr(d.name + L.g) + variant) % count;
    for (let k = 0; k < copies; k++) {
      const u = copies > 1 ? Math.pow(k / copies, 1.5) : 0;
      const t = (L.t ?? 0) + (copies > 1 ? u * (L.spread ?? 1) + (k ? rng.r(0, 0.08) : 0) : 0);
      const rate = (L.r ?? 1) * (L.fill ? 1 : 1 + rng.r(-0.04, 0.04) * (variant || k ? 1.5 : 0.5));
      const room = len / sr - t;
      if (room <= 0.01) continue;
      const maxLen = Math.min(L.len ?? Infinity, room);
      if (maxLen <= 0) continue;
      const chs = clip(L.g, first + k, sr, rate, maxLen, rng.next(), !!L.fill);
      if (!chs) continue;
      const n = chs[0].length;
      for (const b of chs) {
        if (L.rev) b.reverse();
        if (L.lp) filter(b, sr, 'lp', L.lp);
        if (L.hp) filter(b, sr, 'hp', L.hp);
      }
      const g = ((L.v ?? 1) * target * (1 - u * 0.6)) / Math.max(0.02, loudness(chs[0], sr));
      const o0 = Math.floor(t * sr);
      const pan = L.pan ?? (copies > 1 ? rng.r(-0.7, 0.7) : 0);
      for (let c = 0; c < nch; c++) {
        const src = chs[Math.min(c, chs.length - 1)];
        const b = nch > chs.length ? src.slice() : src;
        if (L.e) env(b, L.e);
        if (!L.fill) {
          const fi = Math.floor((L.fi ?? 0.002) * sr), fo = Math.min(n >> 1, Math.floor(Math.min(0.6, (n / sr) * 0.3) * sr));
          for (let i = 0; i < fi && i < n; i++) b[i] *= i / fi;
          for (let i = 0; i < fo; i++) b[n - 1 - i] *= i / fo;
        }
        const pg = nch === 2 && chs.length === 1 ? (c === 0 ? 1 - Math.max(0, pan) : 1 + Math.min(0, pan)) : 1;
        const o = out[c];
        for (let i = 0; i < n && o0 + i < len; i++) o[o0 + i] += b[i] * g * pg;
      }
    }
  }

  let res = out;
  if (d.loop) {
    res = out.map((b) => {
      const n = len - xf, o = b.slice(0, n);
      for (let i = 0; i < xf; i++) { const w = i / xf; o[i] = b[i] * Math.sqrt(w) + b[n + i] * Math.sqrt(1 - w); }
      return o;
    });
  }
  const k = clamp(target / Math.max(1e-4, Math.max(...res.map((b) => loudness(b, sr)))), 0.5, 2);
  for (const b of res) {
    gain(b, k);
    for (let i = 0; i < b.length; i++) { const a = Math.abs(b[i]); if (a > 0.65) b[i] = Math.sign(b[i]) * (0.65 + 0.33 * Math.tanh((a - 0.65) / 0.33)); }
  }
  return { ch: res, sr };
}
