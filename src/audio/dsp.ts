// Sample-level synthesis toolkit. Everything renders into Float32Arrays, so it runs in a worker or in Node.

export type Buf = Float32Array;
export type Curve = number | ((u: number) => number);

export const TAU = Math.PI * 2;
export const clamp = (v: number, a = 0, b = 1) => (v < a ? a : v > b ? b : v);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const expLerp = (a: number, b: number, t: number) => a * Math.pow(b / a, t);
export const mtof = (m: number) => 440 * Math.pow(2, (m - 69) / 12);
export const val = (c: Curve, u: number) => (typeof c === 'number' ? c : c(u));

export function hashStr(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619);
  return h >>> 0;
}

export class Rng {
  s: number;
  constructor(seed: number) { this.s = (seed >>> 0) || 0x9e3779b9; for (let i = 0; i < 4; i++) this.next(); }
  next(): number {
    let x = this.s;
    x ^= x << 13; x ^= x >>> 17; x ^= x << 5;
    this.s = x >>> 0;
    return this.s / 4294967296;
  }
  r(a = 0, b = 1) { return a + (b - a) * this.next(); }
  bi() { return this.next() * 2 - 1; }
  int(a: number, b: number) { return a + Math.floor(this.next() * (b - a + 1)); }
  pick<T>(arr: readonly T[]): T { return arr[Math.floor(this.next() * arr.length)]; }
}

// ---------- curves ----------
export const sweep = (a: number, b: number, k = 1): Curve => (u) => expLerp(a, b, k === 1 ? u : Math.pow(u, k));
export const lin = (a: number, b: number): Curve => (u) => a + (b - a) * u;
/** Piecewise curve through [u, v] points (exponential interpolation when all positive and `exp`). */
export function pts(p: [number, number][], exp = false): Curve {
  return (u) => {
    if (u <= p[0][0]) return p[0][1];
    for (let i = 1; i < p.length; i++) {
      if (u <= p[i][0]) {
        const [u0, v0] = p[i - 1], [u1, v1] = p[i];
        const t = (u - u0) / (u1 - u0 || 1);
        return exp ? expLerp(v0, v1, t) : lerp(v0, v1, t);
      }
    }
    return p[p.length - 1][1];
  };
}
/** Percussive envelope: attack fraction a, exponential-ish decay. */
export const perc = (a = 0.005, k = 5): Curve => (u) => (u < a ? u / a : Math.exp((-k * (u - a)) / (1 - a)) * (1 - Math.pow(u, 8)));
/** Bell-shaped swell peaking at `peak`. */
export const swell = (peak = 0.5, k = 2): Curve => (u) => (u < peak ? Math.pow(u / peak, k) : Math.pow(1 - (u - peak) / (1 - peak), k));
export const adsr = (a: number, r: number): Curve => (u) => (u < a ? u / a : u > 1 - r ? (1 - u) / r : 1);
export const rise = (k = 2, tail = 0.06): Curve => (u) => (u > 1 - tail ? (1 - u) / tail : Math.pow(u / (1 - tail), k));

// ---------- filters ----------
export type FType = 'lp' | 'hp' | 'bp' | 'peak';
/** Topology-preserving state variable filter, stable under fast modulation. */
export class SVF {
  ic1 = 0; ic2 = 0; a1 = 0; a2 = 0; a3 = 0; k = 1;
  lp = 0; bp = 0; hp = 0;
  constructor(public sr: number, f = 1000, q = 0.707) { this.set(f, q); }
  set(f: number, q = 0.707) {
    const g = Math.tan((Math.PI * clamp(f, 10, this.sr * 0.45)) / this.sr);
    this.k = 1 / q;
    this.a1 = 1 / (1 + g * (g + this.k));
    this.a2 = g * this.a1;
    this.a3 = g * this.a2;
    return this;
  }
  run(v0: number) {
    const v3 = v0 - this.ic2;
    const v1 = this.a1 * this.ic1 + this.a2 * v3;
    const v2 = this.ic2 + this.a2 * this.ic1 + this.a3 * v3;
    this.ic1 = 2 * v1 - this.ic1;
    this.ic2 = 2 * v2 - this.ic2;
    this.lp = v2; this.bp = v1; this.hp = v0 - this.k * v1 - v2;
  }
  out(t: FType, v: number) {
    this.run(v);
    return t === 'lp' ? this.lp : t === 'hp' ? this.hp : t === 'bp' ? this.bp * this.k : this.lp + this.bp;
  }
}

export function filter(b: Buf, sr: number, t: FType, f: Curve, q = 0.707): Buf {
  const s = new SVF(sr, val(f, 0), q);
  const n = b.length;
  const dyn = typeof f !== 'number';
  for (let i = 0; i < n; i++) {
    if (dyn && (i & 15) === 0) s.set(val(f, i / n), q);
    b[i] = s.out(t, b[i]);
  }
  return b;
}
export function env(b: Buf, e: Curve): Buf {
  const n = b.length;
  for (let i = 0; i < n; i++) b[i] *= val(e, i / n);
  return b;
}
export function gain(b: Buf, g: number): Buf { for (let i = 0; i < b.length; i++) b[i] *= g; return b; }
export function drive(b: Buf, d: number, asym = 0): Buf {
  const norm = 1 / Math.tanh(d);
  for (let i = 0; i < b.length; i++) {
    const x = b[i] * d;
    b[i] = Math.tanh(x + asym * x * x * 0.1) * norm;
  }
  return b;
}
export function crush(b: Buf, hold: number, bits = 8): Buf {
  const q = Math.pow(2, bits);
  let h = 0;
  for (let i = 0; i < b.length; i++) { if (i % hold === 0) h = Math.round(b[i] * q) / q; b[i] = h; }
  return b;
}
export function peakOf(b: Buf) { let p = 0; for (let i = 0; i < b.length; i++) { const a = Math.abs(b[i]); if (a > p) p = a; } return p; }
export function norm(b: Buf, to = 1): Buf { const p = peakOf(b); return p > 1e-9 ? gain(b, to / p) : b; }
export function reverse(b: Buf): Buf { return b.reverse(); }

// ---------- generators ----------
export type Color = 'white' | 'pink' | 'brown';
export function noise(sr: number, dur: number, rng: Rng, color: Color = 'white'): Buf {
  const n = Math.max(1, Math.floor(dur * sr));
  const b = new Float32Array(n);
  let s = (rng.next() * 4294967295) >>> 0 || 1;
  let b0 = 0, b1 = 0, b2 = 0, br = 0;
  for (let i = 0; i < n; i++) {
    s ^= s << 13; s ^= s >>> 17; s ^= s << 5;
    const w = (s >>> 0) / 2147483648 - 1;
    if (color === 'white') b[i] = w;
    else if (color === 'pink') {
      b0 = 0.99765 * b0 + w * 0.099046; b1 = 0.963 * b1 + w * 0.2965164; b2 = 0.57 * b2 + w * 1.0526913;
      b[i] = (b0 + b1 + b2 + w * 0.1848) * 0.2;
    } else { br = (br + 0.02 * w) / 1.02; b[i] = br * 3.5; }
  }
  return b;
}

export type Wave = 'sine' | 'tri' | 'saw' | 'square';
function blep(t: number, dt: number) {
  if (t < dt) { t /= dt; return t + t - t * t - 1; }
  if (t > 1 - dt) { t = (t - 1) / dt; return t * t + t + t + 1; }
  return 0;
}
export interface OscOpts { fm?: number; fmRatio?: number; fmIndex?: Curve; vib?: number; vibRate?: number; phase?: number; jitter?: number; pw?: number }
export function osc(sr: number, dur: number, wave: Wave, f: Curve, o: OscOpts = {}): Buf {
  const n = Math.max(1, Math.floor(dur * sr));
  const b = new Float32Array(n);
  let ph = o.phase ?? 0, mph = 0, fr = val(f, 0), idx = 0;
  const dyn = typeof f !== 'number';
  const pw = o.pw ?? 0.5;
  let jit = 0, jt = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 15) === 0) {
      if (dyn) fr = val(f, i / n);
      if (o.fmIndex !== undefined) idx = val(o.fmIndex, i / n);
      if (o.jitter && (i & 255) === 0) jt = (Math.sin(i * 12.9898) * 43758.5453) % 1;
    }
    let ff = fr;
    if (o.vib) ff *= 1 + o.vib * Math.sin((TAU * (o.vibRate ?? 6) * i) / sr);
    if (o.jitter) { jit += (jt - jit) * 0.002; ff *= 1 + o.jitter * jit; }
    const dt = ff / sr;
    let p = ph;
    if (idx) { mph += dt * (o.fmRatio ?? 1); p = ph + (idx * Math.sin(TAU * mph)) / TAU; p -= Math.floor(p); }
    let v: number;
    switch (wave) {
      case 'sine': v = Math.sin(TAU * p); break;
      case 'tri': v = 4 * Math.abs(p - 0.5) - 1; break;
      case 'saw': v = 2 * p - 1 - blep(p, dt); break;
      default: v = (p < pw ? 1 : -1) + blep(p, dt) - blep((p + 1 - pw) % 1, dt);
    }
    b[i] = v;
    ph += dt; if (ph >= 1) ph -= Math.floor(ph);
  }
  return b;
}

/** Smooth random modulation in 0..1 at roughly `rate` Hz. */
export function wander(sr: number, dur: number, rng: Rng, rate: number): Buf {
  const n = Math.max(1, Math.floor(dur * sr));
  const b = new Float32Array(n);
  const step = Math.max(1, Math.floor(sr / rate));
  let a = rng.next(), c = rng.next();
  for (let i = 0; i < n; i++) {
    const k = i % step;
    if (k === 0 && i) { a = c; c = rng.next(); }
    const t = k / step;
    b[i] = a + (c - a) * (t * t * (3 - 2 * t));
  }
  return b;
}
export function am(b: Buf, m: Buf, depth: number): Buf {
  for (let i = 0; i < b.length; i++) b[i] *= 1 - depth + depth * m[i % m.length];
  return b;
}
export function lfo(b: Buf, sr: number, rate: Curve, depth: number, shape = 1): Buf {
  let ph = 0, r = val(rate, 0);
  for (let i = 0; i < b.length; i++) {
    if ((i & 31) === 0) r = val(rate, i / b.length);
    ph += r / sr;
    const m = Math.pow(0.5 + 0.5 * Math.sin(TAU * ph), shape);
    b[i] *= 1 - depth + depth * m;
  }
  return b;
}

/** Sparse impulses (crackle, gravel, geiger). `rate` is events per second. */
export function crackle(sr: number, dur: number, rng: Rng, rate: Curve, decay = 0.002): Buf {
  const n = Math.max(1, Math.floor(dur * sr));
  const b = new Float32Array(n);
  const d = Math.exp(-1 / (decay * sr));
  let e = 0, p = 0;
  for (let i = 0; i < n; i++) {
    if ((i & 63) === 0) p = val(rate, i / n) / sr;
    if (rng.next() < p) e = Math.max(e, Math.pow(rng.next(), 2.5));
    b[i] = e * rng.bi();
    e *= d;
  }
  return b;
}

/** Modal synthesis: sum of decaying partials [freq, amp, decaySeconds]. */
export function modal(sr: number, dur: number, parts: [number, number, number][], rng?: Rng): Buf {
  const n = Math.max(1, Math.floor(dur * sr));
  const b = new Float32Array(n);
  for (const [f, a, dec] of parts) {
    if (f >= sr * 0.45) continue;
    const w = (TAU * f) / sr;
    const c = Math.cos(w), s = Math.sin(w);
    const ph = rng ? rng.r(0, TAU) : 0;
    let x = Math.cos(ph) * a, y = Math.sin(ph) * a;
    const d = Math.exp(-6.9 / (dec * sr));
    const len = Math.min(n, Math.floor(dec * sr * 1.1));
    for (let i = 0; i < len; i++) {
      b[i] += y;
      const nx = (x * c - y * s) * d; y = (x * s + y * c) * d; x = nx;
    }
  }
  const att = Math.min(n, Math.floor(sr * 0.0015));
  for (let i = 0; i < att; i++) b[i] *= i / att;
  return b;
}

/** Karplus-Strong plucked string. */
export function pluck(sr: number, dur: number, f: number, rng: Rng, damp = 0.996, bright = 0.5): Buf {
  const n = Math.floor(dur * sr);
  const b = new Float32Array(n);
  const L = Math.max(2, Math.round(sr / f));
  const line = new Float32Array(L);
  let lp = 0;
  for (let i = 0; i < L; i++) { lp += (rng.bi() - lp) * bright; line[i] = lp; }
  let idx = 0, prev = 0;
  for (let i = 0; i < n; i++) {
    const v = line[idx];
    b[i] = v;
    const o = (v + prev) * 0.5 * damp;
    prev = v; line[idx] = o;
    idx = (idx + 1) % L;
  }
  return b;
}

export function echo(b: Buf, sr: number, time: number, fb: number, mix: number, damp = 3000): Buf {
  const d = Math.max(1, Math.floor(time * sr));
  const line = new Float32Array(d);
  const a = 1 - Math.exp((-TAU * damp) / sr);
  let idx = 0, lp = 0;
  for (let i = 0; i < b.length; i++) {
    const o = line[idx];
    lp += (o - lp) * a;
    line[idx] = b[i] + lp * fb;
    b[i] += o * mix;
    idx = (idx + 1) % d;
  }
  return b;
}

/** Compact Schroeder/Freeverb-style reverb, returns wet only. */
export function reverbWet(b: Buf, sr: number, size = 0.8, damp = 0.4, spread = 0): Buf {
  const sc = sr / 44100;
  const combs = [1116, 1188, 1277, 1356, 1422, 1491, 1557, 1617].map((l) => new Float32Array(Math.floor((l + spread) * sc)));
  const ci = new Int32Array(8), cl = new Float32Array(8);
  const aps = [556, 441, 341, 225].map((l) => new Float32Array(Math.floor((l + spread) * sc)));
  const ai = new Int32Array(4);
  const out = new Float32Array(b.length);
  for (let i = 0; i < b.length; i++) {
    const x = b[i] * 0.06;
    let acc = 0;
    for (let c = 0; c < 8; c++) {
      const cb = combs[c], j = ci[c], o = cb[j];
      cl[c] = o * (1 - damp) + cl[c] * damp;
      cb[j] = x + cl[c] * size;
      ci[c] = j + 1 === cb.length ? 0 : j + 1;
      acc += o;
    }
    for (let a = 0; a < 4; a++) {
      const ab = aps[a], j = ai[a], o = ab[j];
      ab[j] = acc + o * 0.5;
      acc = o - acc;
      ai[a] = j + 1 === ab.length ? 0 : j + 1;
    }
    out[i] = acc;
  }
  return out;
}

// ---------- mixing canvas ----------
export interface Rendered { ch: Buf[]; sr: number }

export class Canvas {
  L: Buf; R: Buf;
  rng: Rng;
  constructor(public sr: number, public dur: number, seed: number, public stereo = false) {
    const n = Math.ceil(dur * sr);
    this.L = new Float32Array(n);
    this.R = stereo ? new Float32Array(n) : this.L;
    this.rng = new Rng(seed);
  }
  r(a = 0, b = 1) { return this.rng.r(a, b); }
  /** Mix a layer in at time t. Layers are peak-normalized first so `g` is a reliable mix level. */
  add(b: Buf, t = 0, g = 1, pan: Curve = 0, raw = false): this {
    const p = raw ? 1 : peakOf(b);
    if (p < 1e-9) return this;
    const k = g / p;
    const o = Math.floor(t * this.sr);
    const n = Math.min(b.length, this.L.length - o);
    if (!this.stereo) { for (let i = 0; i < n; i++) if (o + i >= 0) this.L[o + i] += b[i] * k; return this; }
    let gl = 0, gr = 0;
    const dyn = typeof pan !== 'number';
    const setp = (u: number) => { const a = ((clamp(val(pan, u), -1, 1) + 1) * Math.PI) / 4; gl = Math.cos(a) * 1.414 * k; gr = Math.sin(a) * 1.414 * k; };
    setp(0);
    for (let i = 0; i < n; i++) {
      if (dyn && (i & 63) === 0) setp(i / n);
      if (o + i < 0) continue;
      this.L[o + i] += b[i] * gl; this.R[o + i] += b[i] * gr;
    }
    return this;
  }
  // shorthand generators bound to this canvas
  noise(d: number, c: Color = 'white') { return noise(this.sr, d, this.rng, c); }
  osc(d: number, w: Wave, f: Curve, o?: OscOpts) { return osc(this.sr, d, w, f, o); }
  f(b: Buf, t: FType, f: Curve, q = 0.707) { return filter(b, this.sr, t, f, q); }
  /** Filtered, enveloped noise. */
  nz(d: number, t: FType, f: Curve, e: Curve, q = 0.707, c: Color = 'white') { return env(filter(noise(this.sr, d, this.rng, c), this.sr, t, f, q), e); }
  tone(d: number, w: Wave, f: Curve, e: Curve, o?: OscOpts) { return env(osc(this.sr, d, w, f, o), e); }
  crackle(d: number, rate: Curve, decay = 0.002) { return crackle(this.sr, d, this.rng, rate, decay); }
  wander(d: number, rate: number) { return wander(this.sr, d, this.rng, rate); }
  modal(d: number, parts: [number, number, number][]) { return modal(this.sr, d, parts, this.rng); }
  channels() { return this.stereo ? [this.L, this.R] : [this.L]; }
}

export interface Finish { loud?: number; peak?: number; sat?: number; verb?: number; verbSize?: number; loop?: number; hp?: number }

export function finish(c: Canvas, o: Finish = {}): Rendered {
  let chs = c.channels();
  const sr = c.sr;
  for (const b of chs) filter(b, sr, 'hp', o.hp ?? 24, 0.6);
  let p = Math.max(...chs.map(peakOf)) || 1;
  for (const b of chs) gain(b, 1 / p);
  if (o.sat) for (const b of chs) drive(b, o.sat);
  if (o.verb) {
    chs.forEach((b, i) => {
      const w = reverbWet(b, sr, o.verbSize ?? 0.82, 0.35, i * 23);
      for (let j = 0; j < b.length; j++) b[j] += w[j] * o.verb!;
    });
  }
  if (o.loop) {
    // equal-power crossfade of the tail into the head
    const x = Math.floor(o.loop * sr);
    chs = chs.map((b) => {
      const n = b.length - x;
      const out = b.slice(0, n);
      for (let i = 0; i < x; i++) {
        const t = i / x;
        out[i] = b[i] * Math.sqrt(t) + b[n + i] * Math.sqrt(1 - t);
      }
      return out;
    });
  } else {
    const fo = Math.min(Math.floor(sr * 0.03), chs[0].length >> 2);
    const fi = Math.min(16, chs[0].length);
    for (const b of chs) {
      for (let i = 0; i < fo; i++) b[b.length - 1 - i] *= i / fo;
      for (let i = 0; i < fi; i++) b[i] *= i / fi;
    }
  }
  p = Math.max(...chs.map(peakOf)) || 1;
  const top = o.peak ?? 0.9;
  // Loudness matching: bring the loudest 100 ms window toward a target, soft-limiting peaks when boosting.
  const w = Math.max(1, Math.min(chs[0].length, Math.floor(sr * 0.1)));
  let loud = 0;
  for (const b of chs) {
    let acc = 0;
    for (let i = 0; i < b.length; i++) {
      acc += b[i] * b[i];
      if (i >= w) acc -= b[i - w] * b[i - w];
      if (acc > loud) loud = acc;
    }
  }
  loud = Math.sqrt(loud / w) / p || 1;
  const k = clamp((o.loud ?? 0.3) / loud, 0.4, 2.5);
  for (const b of chs) {
    for (let i = 0; i < b.length; i++) {
      let v = (b[i] / p) * k;
      const a = Math.abs(v);
      if (k > 1 && a > 0.6) v = Math.sign(v) * (0.6 + 0.4 * Math.tanh((a - 0.6) / 0.4));
      b[i] = v * top;
    }
  }
  return { ch: chs, sr };
}
