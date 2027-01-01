// Instrument samples for the adaptive score. Pitched instruments are rendered at a few roots and resampled.
import { def } from '../def';
import { instrument } from '../samples';
import { Canvas, mtof, pluck, Buf } from '../dsp';
import * as L from '../layers';
import { perc, sweep, adsr, env, drive, norm, swell } from '../layers';

export const ROOTS: Record<string, number[]> = {
  strings: [38, 50, 55, 62, 69, 76, 83], stacc: [40, 47, 53, 60, 66, 72, 79], brass: [41, 46, 50, 57, 60, 65, 74], choir: [55, 67],
  piano: [48, 55, 60, 67, 72, 79, 84], pluck: [55, 62, 69, 76, 83], bass: [36], pad: [48, 60],
};

function strings(c: Canvas, f: number, d: number, att: number, rel: number, cut: number) {
  for (let i = 0; i < 5; i++) {
    const k = 1 + (i - 2) * 0.004;
    const b = c.osc(d, 'saw', f * k, { vib: 0.004, vibRate: 4.8 + i * 0.3, phase: c.r() });
    c.add(env(c.f(b, 'lp', cut, 0.6), adsr(att, rel)), 0, 0.3, (i - 2) * 0.35);
  }
}
function choir(c: Canvas, f: number, d: number) {
  for (let i = 0; i < 4; i++) {
    const src = c.osc(d, 'saw', f * (1 + (i - 1.5) * 0.005), { vib: 0.006, vibRate: 5 + i * 0.4, phase: c.r() });
    const out = new Float32Array(src.length);
    for (const [ff, g] of [[700, 1], [1150, 0.6], [2800, 0.25]]) { const b = c.f(src.slice() as Buf, 'bp', ff, 5); for (let j = 0; j < b.length; j++) out[j] += b[j] * g; }
    c.add(env(out, adsr(0.25, 0.35)), 0, 0.4, (i - 1.5) * 0.4);
  }
}

const gens: Record<string, [number, boolean, (c: Canvas, f: number) => void]> = {
  strings: [4, true, (c, f) => strings(c, f, 4, 0.15, 0.3, Math.min(5000, f * 7))],
  stacc: [0.35, false, (c, f) => { const b = L.supersaw(c, 0.35, f, 4, 0.008); c.add(env(c.f(b, 'lp', sweep(f * 10, f * 2), 1), perc(0.04, 5)), 0, 1); }],
  brass: [2.5, false, (c, f) => {
    const b = L.supersaw(c, 2.5, (u) => f * (1 + 0.003 * Math.sin(u * 80) * Math.min(1, u * 3)), 4, 0.006);
    c.f(drive(norm(b), 1.5), 'lp', (u) => f * (1.5 + 6 * Math.min(1, u * 12) * (1 - 0.5 * u)), 0.8);
    c.add(env(b, adsr(0.04, 0.3)), 0, 1);
  }],
  choir: [4, true, (c, f) => choir(c, f, 4)],
  piano: [3, false, (c, f) => {
    const parts: [number, number, number][] = [];
    for (let h = 1; h <= 8; h++) parts.push([f * h * (1 + 0.0004 * h * h), 1 / Math.pow(h, 1.4), 3 / (1 + h * 0.5)]);
    parts.push([f * 1.002, 0.5, 2.5]);
    c.add(c.modal(3, parts), 0, 1); L.click(c, 0, 1500, 0.02, 0.05);
  }],
  pluck: [1.5, false, (c, f) => c.add(env(pluck(c.sr, 1.5, f, c.rng, 0.997, 0.6), perc(0.005, 3)), 0, 1)],
  bass: [1, false, (c, f) => { c.add(c.tone(1, 'sine', f, perc(0.01, 3)), 0, 1); c.add(c.f(c.tone(1, 'saw', f, perc(0.01, 4)), 'lp', sweep(900, 120)), 0, 0.5); }],
  pad: [5, true, (c, f) => { for (let i = 0; i < 4; i++) c.add(env(c.f(c.osc(5, i % 2 ? 'tri' : 'saw', f * (1 + (i - 1.5) * 0.006), { phase: c.r() }), 'lp', f * 3), swell(0.4, 0.8)), 0, 0.4, (i - 1.5) * 0.5); }],
};
const REAL_LEN: Record<string, number> = { strings: 4, stacc: 0.6, brass: 3, piano: 3, pluck: 1.8 };
for (const [inst, roots] of Object.entries(ROOTS)) {
  const [d0, st, g] = gens[inst];
  const d = Math.max(d0, REAL_LEN[inst] ?? 0);
  for (const r of roots) def(`mus.${inst}.${r}`, 'music', d, `Score instrument ${inst}`, (c) => {
    const real = REAL_LEN[inst] ? instrument(inst, c.sr, r, d) : null;
    if (!real) { g(c, mtof(r)); return; }
    if (inst === 'strings') env(real, adsr(0.06, 0.05));
    c.add(real, 0, 1);
  }, { stereo: st && !REAL_LEN[inst], sr: REAL_LEN[inst] ? 32000 : 24000, usesOrch: !!REAL_LEN[inst] });
}

/** [synth mix, real mix, rate] for percussion that blends a recording. */
const REAL_DRUM: Record<string, [number, number, number]> = { kick: [0.6, 0.8, 1], taiko: [0.5, 1, 0.9], taikoHi: [0.3, 1, 1], snare: [0.4, 1, 1], crash: [0, 1, 1], timp: [0, 1, 1], anvil: [0, 1, 1], boom: [0.8, 0.7, 0.7] };
const drum = (n: string, d: number, g: (c: Canvas) => void) => def(`mus.${n}`, 'music', d, `Score percussion ${n}`, (c) => {
  const mix = REAL_DRUM[n];
  const real = mix ? instrument(n === 'boom' ? 'kick' : n, c.sr, undefined, d, mix[2]) : null;
  if (!real) { g(c); return; }
  if (mix[0] > 0) { g(c); norm(c.L, mix[0]); }
  c.add(real, 0, mix[1]);
}, { fin: { sat: 1.3 }, usesOrch: !!REAL_DRUM[n] });
drum('kick', 0.5, (c) => { L.thump(c, 0, 150, 45, 0.45, 1, 2); L.click(c, 0, 3000, 0.01, 0.3); });
drum('taiko', 1.4, (c) => { L.thump(c, 0, 130, 58, 1.2, 1, 2); c.add(c.modal(0.8, [[95, 1, 0.7], [152, 0.6, 0.5], [210, 0.4, 0.3]]), 0, 0.6); L.body(c, 0, 1800, 200, 0.3, 0.6); });
drum('taikoHi', 0.6, (c) => { L.thump(c, 0, 240, 130, 0.5, 1, 1.5); c.add(c.modal(0.4, [[190, 1, 0.35], [300, 0.5, 0.25]]), 0, 0.6); L.body(c, 0, 3000, 500, 0.15, 0.6); });
drum('snare', 0.5, (c) => { c.add(c.nz(0.4, 'bp', 2500, perc(0.01, 6), 0.6), 0, 1); L.thump(c, 0, 260, 180, 0.15, 0.7); c.add(c.nz(0.45, 'hp', 5000, perc(0.01, 7)), 0, 0.3); });
drum('hat', 0.1, (c) => c.add(c.nz(0.08, 'hp', 7000, perc(0.02, 6)), 0, 1));
drum('shaker', 0.15, (c) => c.add(c.nz(0.12, 'bp', 6000, swell(0.4), 1.5), 0, 1));
drum('crash', 3, (c) => { c.add(c.nz(3, 'hp', 4000, perc(0.005, 4)), 0, 1); L.shards(c, 0, 0.05, 20, 0.3, 3000, 8000, 1.5); });
drum('boom', 3, (c) => { L.thump(c, 0, 100, 30, 2.5, 1, 2.5); L.rumble(c, 0, 3, sweep(600, 60), perc(0.01, 4), 0.6); });
drum('anvil', 1, (c) => { L.metal(c, 0, 520, 0.9, 1); L.click(c, 0, 3000, 0.02, 0.5); });
drum('timp', 2, (c) => { c.add(c.modal(2, [[73.4, 1, 1.8], [110, 0.6, 1.2], [146.8, 0.3, 0.8]]), 0, 1); L.thump(c, 0, 110, 70, 0.4, 0.6); });
drum('swell', 2, (c) => c.add(c.nz(2, 'hp', sweep(1000, 6000), (u) => (u > 0.97 ? (1 - u) / 0.03 : u * u * u)), 0, 1));
