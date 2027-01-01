// Reusable sound-design building blocks.
import { instrument } from './samples';
import { Canvas, Buf, Curve, perc, swell, sweep, pts, rise, adsr, env, drive, am, lfo, norm, crush, val, SVF, TAU, expLerp, lerp, clamp, mtof } from './dsp';

/** Sub drop: the chest punch under every hit. */
export function thump(c: Canvas, t: number, f0: number, f1: number, d: number, g = 1, sat = 1.5) {
  const b = c.tone(d, 'sine', (u) => f1 + (f0 - f1) * Math.exp(-u * 9), perc(0.004, 4.5));
  // an upper partial keeps the punch audible on small speakers
  const h = c.tone(d, 'tri', (u) => 2 * (f1 + (f0 - f1) * Math.exp(-u * 9)) + 40, perc(0.004, 9));
  for (let i = 0; i < b.length; i++) b[i] += h[i] * 0.35;
  c.add(drive(b, sat), t, g * 0.85);
}
/** Short broadband transient. */
export function click(c: Canvas, t: number, f = 2500, d = 0.02, g = 0.6, pan = 0) {
  c.add(c.nz(d, 'bp', f, perc(0.02, 6), 0.8), t, g, pan);
}
/** Body of an impact: lowpassed noise burst. */
export function body(c: Canvas, t: number, f0: number, f1: number, d: number, g = 0.8, k = 5, pan = 0) {
  const b = c.nz(d, 'lp', sweep(f0, f1, 0.6), perc(0.003, k), 0.9, 'pink');
  c.add(drive(norm(b), 2), t, g, pan);
  c.add(c.nz(d, 'bp', sweep(Math.min(f0, 3000), Math.max(f1 * 2, 300), 0.6), perc(0.003, k * 1.2), 0.8), t, g * 0.45, pan);
}
export function whoosh(c: Canvas, t: number, d: number, f0: number, f1: number, f2: number, g = 0.7, peak = 0.45, q = 1.4, pan: Curve = 0) {
  const f = pts([[0, f0], [peak, f1], [1, f2]], true);
  c.add(c.nz(d, 'bp', f, swell(peak, 1.8), q, 'pink'), t, g, pan);
  c.add(c.nz(d, 'bp', (u) => val(f, u) * 2.3, swell(peak, 2.5), q * 1.5), t, g * 0.3, pan);
}
/** Rolling low rumble with irregular amplitude. */
export function rumble(c: Canvas, t: number, d: number, f: Curve, e: Curve, g = 0.8, rate = 7, pan = 0) {
  const b = c.f(c.noise(d, 'brown'), 'lp', f, 1.1);
  am(b, c.wander(d, rate), 0.7);
  am(b, c.wander(d, rate * 3.1), 0.4);
  c.add(env(drive(norm(b), 1.8), e), t, g, pan);
}
/** Scattered small debris hits. */
export function debris(c: Canvas, t: number, d: number, count: number, g = 0.4, fLo = 500, fHi = 4000, spread = 0.7) {
  for (let i = 0; i < count; i++) {
    const u = Math.pow(c.r(), 1.8);
    const f = expLerp(fLo, fHi, c.r());
    const len = c.r(0.015, 0.07);
    const amp = g * (1 - u * 0.85) * c.r(0.25, 1);
    const pan = c.r(-spread, spread);
    c.add(c.nz(len, 'bp', f, perc(0.03, 6), 2.5), t + u * d, amp, pan);
    if (c.r() < 0.3) c.add(c.modal(0.06, [[f * 0.7, 1, 0.05], [f * 1.31, 0.5, 0.03]]), t + u * d, amp * 0.5, pan);
  }
}
export function crackles(c: Canvas, t: number, d: number, rate: Curve, f: Curve, e: Curve, g = 0.4, pan = 0, decay = 0.0015) {
  c.add(env(c.f(c.crackle(d, rate, decay), 'bp', f, 0.7), e), t, g, pan);
}
/** Roaring fire texture. */
export function fireRoar(c: Canvas, t: number, d: number, f: Curve, e: Curve, g = 0.8, pan = 0) {
  const b = c.f(c.noise(d, 'pink'), 'lp', f, 1.2);
  am(b, c.wander(d, 11), 0.55);
  am(b, c.wander(d, 37), 0.35);
  c.add(env(drive(norm(b), 2.2), e), t, g, pan);
  const h = am(c.f(c.noise(d), 'bp', (u) => val(f, u) * 3, 0.8), c.wander(d, 17), 0.8);
  c.add(env(h, e), t, g * 0.22, pan);
}
/** Electrical arc: gated, jittering buzz plus crackle. */
export function zap(c: Canvas, t: number, d: number, f: Curve, e: Curve, g = 0.6, pan: Curve = 0, gate = 40) {
  const b = c.osc(d, 'saw', f, { jitter: 0.25, fmRatio: 1.51, fmIndex: 2.5 });
  const n = c.noise(d);
  const steps = Math.ceil(d * gate) + 1;
  const gates = Array.from({ length: steps }, () => (c.r() < 0.25 ? 0.1 : c.r(0.5, 1)));
  for (let i = 0; i < b.length; i++) {
    const gt = gates[Math.floor((i / c.sr) * gate)];
    b[i] = (b[i] * 0.6 + n[i] * 0.7 * (b[i] > 0.3 ? 1 : 0.3)) * gt;
  }
  c.f(b, 'hp', 200); c.f(b, 'lp', 7000);
  c.add(env(drive(norm(b), 3), e), t, g, pan);
  crackles(c, t, d, 900, 5000, e, g * 0.6, typeof pan === 'number' ? pan : 0, 0.0008);
}
/** Glassy / icy partial cluster. */
export function glass(c: Canvas, t: number, f: number, d: number, g = 0.4, pan = 0) {
  const ratios = [1, 2.32, 2.76, 4.25, 5.4, 6.63];
  c.add(c.modal(d, ratios.map((r, i) => [f * r * c.r(0.98, 1.02), 1 / (1 + i * 0.6), d * (1 - i * 0.12)] as [number, number, number])), t, g, pan);
}
export function shards(c: Canvas, t: number, d: number, count: number, g = 0.4, fLo = 2000, fHi = 7000, len = 0.25) {
  for (let i = 0; i < count; i++) {
    const u = Math.pow(c.r(), 2);
    const f = expLerp(fLo, fHi, c.r());
    const l = len * c.r(0.3, 1.2);
    c.add(c.modal(l, [[f, 1, l], [f * c.r(1.4, 1.7), 0.6, l * 0.7], [f * c.r(2.2, 2.9), 0.4, l * 0.5]]), t + u * d, g * (1 - u * 0.8) * c.r(0.3, 1), c.r(-0.8, 0.8));
  }
}
export function metal(c: Canvas, t: number, f: number, d: number, g = 0.5, pan = 0) {
  const ratios = [1, 1.59, 2.14, 2.83, 3.47, 4.1, 5.43, 6.8];
  c.add(c.modal(d, ratios.map((r, i) => [f * r * c.r(0.97, 1.03), c.r(0.4, 1) / (1 + i * 0.3), d * c.r(0.4, 1)] as [number, number, number])), t, g, pan);
}
export function wood(c: Canvas, t: number, f: number, g = 0.6, pan = 0) {
  c.add(c.modal(0.15, [[f, 1, 0.12], [f * 2.57, 0.6, 0.07], [f * 4.1, 0.3, 0.04]]), t, g, pan);
  click(c, t, f * 5, 0.015, g * 0.5, pan);
}
/** Detuned supersaw stack. */
export function supersaw(c: Canvas, d: number, f: Curve, voices = 5, detune = 0.012, wave: 'saw' | 'square' | 'tri' = 'saw'): Buf {
  const out = new Float32Array(Math.floor(d * c.sr));
  for (let v = 0; v < voices; v++) {
    const k = 1 + (voices === 1 ? 0 : (v / (voices - 1) - 0.5) * 2 * detune);
    const o = c.osc(d, wave, typeof f === 'number' ? f * k : (u) => f(u) * k, { phase: c.r() });
    for (let i = 0; i < out.length; i++) out[i] += o[i] / voices;
  }
  return out;
}
export function synth(c: Canvas, t: number, d: number, f: Curve, cut: Curve, e: Curve, g = 0.5, pan: Curve = 0, voices = 5, q = 1.5) {
  c.add(env(c.f(supersaw(c, d, f, voices), 'lp', cut, q), e), t, g, pan);
}
export function fm(c: Canvas, t: number, d: number, f: Curve, ratio: number, idx: Curve, e: Curve, g = 0.5, pan: Curve = 0) {
  c.add(c.tone(d, 'sine', f, e, { fmRatio: ratio, fmIndex: idx }), t, g, pan);
}
/** Sci-fi laser zap. */
export function laser(c: Canvas, t: number, d: number, f0: number, f1: number, g = 0.5, pan: Curve = 0) {
  const f = sweep(f0, f1, 0.5);
  fm(c, t, d, f, 2.01, (u) => 4 * (1 - u), perc(0.01, 4), g, pan);
  c.add(c.tone(d, 'square', (u) => val(f, u) * 0.5, perc(0.01, 5), { pw: 0.3 }), t, g * 0.25, pan);
}
/** Reversed swell into a hit at t+d. */
export function suck(c: Canvas, t: number, d: number, f0: number, f1: number, g = 0.6, pan: Curve = 0) {
  c.add(c.nz(d, 'bp', sweep(f0, f1), rise(2.5, 0.04), 1.2, 'pink'), t, g, pan);
}
/** Wobbling resonant drone for psychic / gravity. */
export function wobble(c: Canvas, t: number, d: number, f: Curve, cut: Curve, rate: Curve, e: Curve, g = 0.6, pan: Curve = 0) {
  const b = supersaw(c, d, f, 3, 0.02);
  let ph = 0;
  const s = new SVF(c.sr);
  for (let i = 0; i < b.length; i++) {
    const u = i / b.length;
    ph += val(rate, u) / c.sr;
    if ((i & 15) === 0) s.set(val(cut, u) * (0.35 + 1.3 * (0.5 + 0.5 * Math.sin(TAU * ph))), 4);
    b[i] = s.out('lp', b[i]);
  }
  c.add(env(drive(norm(b), 1.8), e), t, g, pan);
}
/** Breathy formant whisper. */
export function whisper(c: Canvas, t: number, d: number, e: Curve, g = 0.5, pan: Curve = 0, base = 1) {
  const src = c.noise(d);
  const out = new Float32Array(src.length);
  const fs = [new SVF(c.sr), new SVF(c.sr), new SVF(c.sr)];
  const w1 = c.wander(d, 5), w2 = c.wander(d, 4);
  for (let i = 0; i < src.length; i++) {
    if ((i & 31) === 0) { fs[0].set((400 + 500 * w1[i]) * base, 6); fs[1].set((1000 + 1400 * w2[i]) * base, 8); fs[2].set(2700 * base, 8); }
    out[i] = fs[0].out('bp', src[i]) + fs[1].out('bp', src[i]) * 0.8 + fs[2].out('bp', src[i]) * 0.4;
  }
  am(out, c.wander(d, 7), 0.85);
  c.add(env(out, e), t, g, pan);
}
/** Geiger counter ticks. */
export function geiger(c: Canvas, t: number, d: number, rate: Curve, g = 0.4) {
  const b = c.crackle(d, rate, 0.0012);
  for (let i = 0; i < b.length; i++) b[i] = Math.sign(b[i]) * Math.sqrt(Math.abs(b[i]));
  c.add(c.f(b, 'bp', 3200, 1.5), t, g);
}
/** Unstable, bit-crushed irradiated tone. */
export function radTone(c: Canvas, t: number, d: number, f: Curve, e: Curve, g = 0.5, pan: Curve = 0) {
  const b = c.osc(d, 'sine', f, { fmRatio: 1.414, fmIndex: (u) => 1.5 + 1.5 * Math.sin(u * 40), jitter: 0.04 });
  const s = c.osc(d, 'square', (u) => val(f, u) * 1.06, { pw: 0.2 });
  for (let i = 0; i < b.length; i++) b[i] = b[i] + s[i] * 0.25;
  crush(b, 5, 5);
  lfo(b, c.sr, 13, 0.5);
  c.add(env(c.f(b, 'lp', 5000), e), t, g, pan);
}
/** Cinematic "braam": detuned low brass. */
export function braam(c: Canvas, t: number, d: number, f: number, g = 0.6) {
  const b = supersaw(c, d, f, 5, 0.01);
  const o = supersaw(c, d, f * 1.5, 3, 0.008), o2 = supersaw(c, d, f * 2, 3, 0.01);
  for (let i = 0; i < b.length; i++) b[i] += o[i] * 0.6 + o2[i] * 0.5;
  drive(norm(b), 3);
  c.f(b, 'lp', pts([[0, 150], [0.12, 1800], [1, 120]], true), 1.2);
  const m = Math.max(36, Math.round(69 + 12 * Math.log2(f / 440)));
  const real = instrument('brass', c.sr, m, d);
  c.add(env(b, perc(0.04, 3.5)), t, real ? g * 0.6 : g);
  if (real) { c.add(drive(norm(real), 2), t, g); c.add(instrument('brass', c.sr, m + 12, d)!, t, g * 0.6); }
}
export function bell(c: Canvas, t: number, m: number, d: number, g = 0.4, pan = 0) {
  const f = mtof(m);
  const real = instrument(m >= 86 ? 'glock' : 'pluck', c.sr, m, d);
  if (real) c.add(real, t, g, pan);
  c.add(c.modal(d, [[f, 1, d], [f * 2, 0.45, d * 0.6], [f * 3.01, 0.2, d * 0.4], [f * 4.2, 0.12, d * 0.25], [f * 5.43, 0.06, d * 0.15]]), t, real ? g * 0.35 : g, pan);
}
/** Brass-like chord stab for stingers. */
export function brass(c: Canvas, t: number, m: number, d: number, g = 0.3, pan = 0, bright = 1) {
  const f = mtof(m);
  const real = instrument('brass', c.sr, m, d + 0.15);
  if (real) { c.add(real, t, g * 1.2, pan); g *= 0.25; }
  const b = supersaw(c, d, (u) => f * (u < 0.03 ? 0.97 + u : 1) * (1 + 0.003 * Math.sin(u * d * 33)), 3, 0.006);
  c.f(b, 'lp', pts([[0, f * 1.5], [0.1, Math.min(9000, f * 8 * bright)], [0.4, f * 4.5 * bright], [1, f * 2]], true), 0.9);
  c.add(env(b, adsr(Math.min(0.3, 0.05 / d), 0.35)), t, g, pan);
}
export function pad(c: Canvas, t: number, notes: number[], d: number, g = 0.3, cut = 1500) {
  notes.forEach((m, i) => {
    const pan = notes.length > 1 ? lerp(-0.7, 0.7, i / (notes.length - 1)) : 0;
    const real = instrument('strings', c.sr, m, d);
    if (real) { c.add(env(real, adsr(0.15, 0.3)), t, g * 1.2, pan); return; }
    const b = c.f(supersaw(c, d, mtof(m), 4, 0.008), 'lp', cut, 0.8);
    c.add(env(b, adsr(0.25, 0.5)), t, g, pan);
  });
}
export function shimmer(c: Canvas, t: number, d: number, notes: number[], count: number, g = 0.2) {
  for (let i = 0; i < count; i++) {
    const u = i / count;
    bell(c, t + u * d + c.r(0, 0.03), c.rng.pick(notes), 0.6, g * (1 - u * 0.7), c.r(-0.8, 0.8));
  }
}

// ---------- creature voice ----------
export interface VoiceOpts {
  d: number; f: Curve; e: Curve;
  /** Formant scale: <1 bigger throat. */
  size?: number;
  /** Vowel path: 0 = 'oo', 0.5 = 'ah', 1 = 'ee'. */
  vowel?: Curve;
  rough?: number; breath?: number; sub?: number; sat?: number; jitter?: number; growl?: number;
}
const VOWELS = [[320, 800, 2300], [500, 1000, 2400], [750, 1200, 2500], [550, 1800, 2600], [300, 2300, 3000]];
export function voice(c: Canvas, t: number, o: VoiceOpts, g = 0.8, pan: Curve = 0) {
  const { d, f, e } = o;
  const size = o.size ?? 1, rough = o.rough ?? 0.5, breath = o.breath ?? 0.3, sub = o.sub ?? 0.3, gr = o.growl ?? 35;
  const n = Math.floor(d * c.sr);
  const out = new Float32Array(n);
  const jit = c.wander(d, 18), jit2 = c.wander(d, 60), amp = c.wander(d, 25);
  const fs = [new SVF(c.sr), new SVF(c.sr), new SVF(c.sr), new SVF(c.sr)];
  let ph = 0, sph = 0, gph = 0, fr = val(f, 0), en = 0;
  const ja = o.jitter ?? 0.06;
  for (let i = 0; i < n; i++) {
    if ((i & 31) === 0) {
      const u = i / n;
      fr = val(f, u) * (1 + ja * (jit[i] - 0.5) * 2 + ja * 0.5 * (jit2[i] - 0.5));
      en = val(e, u);
      const v = clamp(val(o.vowel ?? 0.5, u)) * 4;
      const k = Math.min(3, Math.floor(v)), m = v - k;
      for (let j = 0; j < 3; j++) fs[j].set(lerp(VOWELS[k][j], VOWELS[k + 1][j], m) * size, 4 + j * 2);
      fs[3].set(3600 * size, 6);
    }
    ph += fr / c.sr; if (ph >= 1) ph -= 1;
    sph += (fr * 0.5) / c.sr; if (sph >= 1) sph -= 1;
    gph += (gr * (0.8 + 0.4 * jit[i])) / c.sr;
    // glottal-ish pulse
    let s = ph < 0.4 ? Math.sin((ph / 0.4) * Math.PI) : -0.3 * Math.exp(-(ph - 0.4) * 12);
    s += (2 * ph - 1) * 0.5 + (2 * sph - 1) * sub;
    const gm = 1 - rough * (0.5 + 0.5 * Math.sin(TAU * gph));
    s = s * gm * (0.7 + 0.5 * amp[i]) + c.rng.bi() * breath * 0.45 * (0.5 + gm);
    out[i] = (fs[0].out('bp', s) * 1.0 + fs[1].out('bp', s) * 0.8 + fs[2].out('bp', s) * 0.5 + fs[3].out('bp', s) * 0.25 + s * 0.12) * en;
  }
  drive(norm(out), o.sat ?? 2.5);
  c.f(out, 'lp', Math.min(9000, 3800 * size + 600), 0.7);
  c.add(out, t, g, pan);
}

export { perc, swell, sweep, pts, rise, adsr, env, drive, am, lfo, norm, crush };
