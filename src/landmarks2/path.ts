export type V3 = [number, number, number];
export type V2 = [number, number];

export const clamp = (x: number, a: number, b: number) => (x < a ? a : x > b ? b : x);
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
export const smooth = (a: number, b: number, x: number) => {
  const t = clamp((x - a) / (b - a), 0, 1);
  return t * t * (3 - 2 * t);
};

export function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export const unflat = (f: number[]): V2[] => {
  const o: V2[] = [];
  for (let i = 0; i < f.length; i += 2) o.push([f[i], f[i + 1]]);
  return o;
};

/** Rigid frame: t along the axis, s to the right of travel. */
export class Frame {
  ux: number; uz: number; len: number;
  constructor(public ox: number, public oz: number, ux: number, uz: number) {
    this.len = Math.hypot(ux, uz);
    this.ux = ux / this.len; this.uz = uz / this.len;
  }
  static between(a: number[], b: number[]) { return new Frame(a[0], a[1], b[0] - a[0], b[1] - a[1]); }
  x(t: number, s: number) { return this.ox + this.ux * t - this.uz * s; }
  z(t: number, s: number) { return this.oz + this.uz * t + this.ux * s; }
  at(t: number, s: number, y: number): V3 { return [this.x(t, s), y, this.z(t, s)]; }
  xz(t: number, s = 0): V2 { return [this.x(t, s), this.z(t, s)]; }
  t(x: number, z: number) { return (x - this.ox) * this.ux + (z - this.oz) * this.uz; }
  s(x: number, z: number) { return -(x - this.ox) * this.uz + (z - this.oz) * this.ux; }
}

/** Monotone cubic interpolation through knots [x, y]. */
export function profile(k: [number, number][]) {
  const n = k.length, d: number[] = [], m: number[] = [];
  for (let i = 0; i < n - 1; i++) d.push((k[i + 1][1] - k[i][1]) / (k[i + 1][0] - k[i][0]));
  m[0] = d[0]; m[n - 1] = d[n - 2];
  for (let i = 1; i < n - 1; i++) m[i] = d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2;
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) { m[i] = m[i + 1] = 0; continue; }
    const a = m[i] / d[i], b = m[i + 1] / d[i], h = Math.hypot(a, b);
    if (h > 3) { m[i] = (3 / h) * a * d[i]; m[i + 1] = (3 / h) * b * d[i]; }
  }
  return (x: number) => {
    if (x <= k[0][0]) return k[0][1];
    if (x >= k[n - 1][0]) return k[n - 1][1];
    let i = 0;
    while (k[i + 1][0] < x) i++;
    const h = k[i + 1][0] - k[i][0], u = (x - k[i][0]) / h, u2 = u * u, u3 = u2 * u;
    return (2 * u3 - 3 * u2 + 1) * k[i][1] + (u3 - 2 * u2 + u) * h * m[i] + (-2 * u3 + 3 * u2) * k[i + 1][1] + (u3 - u2) * h * m[i + 1];
  };
}

/** A deck centreline resampled at a fixed step. Station `t` = t0 + distance along the path. */
export class Path {
  n: number; step: number; t0: number; t1: number;
  px: Float64Array; pz: Float64Array; dx: Float64Array; dz: Float64Array; py: Float64Array;
  /** Cross slope (rise per metre of +s), used where a deck settles onto sloping ground. */
  bank: Float64Array | null = null;
  constructor(pts: V2[], step: number, t0 = 0) {
    const cum = [0];
    for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));
    const L = cum[cum.length - 1];
    this.n = Math.max(2, Math.round(L / step) + 1);
    this.step = L / (this.n - 1);
    this.t0 = t0; this.t1 = t0 + L;
    const A = () => new Float64Array(this.n);
    this.px = A(); this.pz = A(); this.dx = A(); this.dz = A(); this.py = A();
    let j = 0;
    for (let i = 0; i < this.n; i++) {
      const c = i * this.step;
      while (j < pts.length - 2 && cum[j + 1] < c) j++;
      const u = clamp((c - cum[j]) / Math.max(1e-9, cum[j + 1] - cum[j]), 0, 1);
      this.px[i] = lerp(pts[j][0], pts[j + 1][0], u);
      this.pz[i] = lerp(pts[j][1], pts[j + 1][1], u);
    }
    this.tangents();
  }
  tangents() {
    for (let i = 0; i < this.n; i++) {
      const a = Math.max(0, i - 1), b = Math.min(this.n - 1, i + 1);
      const x = this.px[b] - this.px[a], z = this.pz[b] - this.pz[a], l = Math.hypot(x, z) || 1;
      this.dx[i] = x / l; this.dz[i] = z / l;
    }
  }
  tAt(i: number) { return this.t0 + i * this.step; }
  private idx(t: number) { return clamp((t - this.t0) / this.step, 0, this.n - 1); }
  sample(arr: ArrayLike<number>, t: number) {
    const f = this.idx(t), i = Math.min(this.n - 2, Math.floor(f));
    return arr[i] + (arr[i + 1] - arr[i]) * (f - i);
  }
  y(t: number) { return this.sample(this.py, t); }
  dir(t: number): V2 {
    const x = this.sample(this.dx, t), z = this.sample(this.dz, t), l = Math.hypot(x, z) || 1;
    return [x / l, z / l];
  }
  /** World point at station t, lateral offset s (right +), height dy above the deck. */
  at(t: number, s: number, dy = 0): V3 {
    const [ux, uz] = this.dir(t);
    return [this.sample(this.px, t) - uz * s, this.y(t) + dy + (this.bank ? this.sample(this.bank, t) * s : 0), this.sample(this.pz, t) + ux * s];
  }
  /** Height offset of the surface at (t, s) from cross slope. */
  tilt(t: number, s: number) { return this.bank ? this.sample(this.bank, t) * s : 0; }
  abs(t: number, s: number, y: number): V3 { const p = this.at(t, s); p[1] = y; return p; }
  frame(t: number) { const [ux, uz] = this.dir(t); return new Frame(this.sample(this.px, t), this.sample(this.pz, t), ux, uz); }
  setHeights(f: (t: number) => number) { for (let i = 0; i < this.n; i++) this.py[i] = f(this.tAt(i)); }
  /** Closest station to a point (brute force, build time only). */
  nearest(x: number, z: number) {
    let best = 0, bd = Infinity;
    for (let i = 0; i < this.n; i++) {
      const d = (this.px[i] - x) ** 2 + (this.pz[i] - z) ** 2;
      if (d < bd) { bd = d; best = i; }
    }
    const i = best;
    return this.tAt(i) + (x - this.px[i]) * this.dx[i] + (z - this.pz[i]) * this.dz[i];
  }
  /** Keep the deck above terrain in the interior, then pin both ends exactly to the ground. */
  fitGround(ground: (x: number, z: number) => number, half: number, rampA: number, rampB: number, clearance = 0.6, raise = 0) {
    const n = this.n;
    const g = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const t = this.tAt(i);
      let m = -Infinity;
      for (const s of [-half, 0, half]) { const p = this.at(t, s); m = Math.max(m, ground(p[0], p[2])); }
      g[i] = m;
    }
    const ga = ground(this.px[0], this.pz[0]) + raise, gb = ground(this.px[n - 1], this.pz[n - 1]) + raise;
    const da = ga - this.py[0], db = gb - this.py[n - 1];
    for (let i = 0; i < n; i++) {
      const a = i * this.step, b = (n - 1 - i) * this.step;
      this.py[i] += da * (1 - smooth(0, rampA, a)) + db * (1 - smooth(0, rampB, b));
    }
    // lift over terrain bumps, fading out at the pinned ends
    const lift = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      const e = Math.min(i, n - 1 - i) * this.step;
      lift[i] = Math.max(0, g[i] + clearance - this.py[i]) * smooth(0, 60, e);
    }
    const w = Math.max(1, Math.round(80 / this.step));
    const dil = new Float64Array(n);
    for (let i = 0; i < n; i++) {
      let m = 0;
      for (let k = -w; k <= w; k++) { const j = i + k; if (j >= 0 && j < n) m = Math.max(m, lift[j] * (1 - Math.abs(k) / (w + 1)) ); }
      dil[i] = m;
    }
    for (let i = 0; i < n; i++) {
      const e = Math.min(i, n - 1 - i) * this.step;
      this.py[i] += dil[i] * smooth(0, 50, e);
    }
    this.py[0] = ga; this.py[n - 1] = gb;
  }
  /** Highest terrain across the deck at station t. */
  groundMax(ground: (x: number, z: number) => number, t: number, half: number) {
    let m = -Infinity;
    for (let k = -2; k <= 2; k++) { const p = this.at(t, (k / 2) * half); m = Math.max(m, ground(p[0], p[2])); }
    return m;
  }
  /** Raise the deck over terrain between stations ta and tb, keeping grades gentle. */
  clear(ground: (x: number, z: number) => number, half: number, clearance: number, ta: number, tb: number, grade = 0.06) {
    const n = this.n, need = new Float64Array(n).fill(-Infinity);
    for (let i = 0; i < n; i++) { const t = this.tAt(i); if (t >= ta && t <= tb) need[i] = this.groundMax(ground, t, half) + clearance; }
    const d = grade * this.step;
    for (let i = 1; i < n; i++) need[i] = Math.max(need[i], need[i - 1] - d);
    for (let i = n - 2; i >= 0; i--) need[i] = Math.max(need[i], need[i + 1] - d);
    for (let i = 0; i < n; i++) if (need[i] > this.py[i]) this.py[i] = need[i];
  }
  /** Ease one end of the deck onto height y over `len` metres. end 0 = start, 1 = finish. */
  pin(end: 0 | 1, y: number, len: number) {
    const i0 = end ? this.n - 1 : 0, d = y - this.py[i0];
    for (let i = 0; i < this.n; i++) this.py[i] += d * (1 - smooth(0, len, Math.abs(i - i0) * this.step));
    this.py[i0] = y;
  }
  /** Tilt the deck sideways near one end to follow the ground it lands on. */
  settle(end: 0 | 1, ground: (x: number, z: number) => number, half: number, len = 30) {
    const i0 = end ? this.n - 1 : 0, t = this.tAt(i0);
    const a = this.at(t, -half), b = this.at(t, half);
    const k = clamp((ground(b[0], b[2]) - ground(a[0], a[2])) / (2 * half), -0.12, 0.12);
    this.bank ??= new Float64Array(this.n);
    for (let i = 0; i < this.n; i++) this.bank[i] += k * (1 - smooth(0, len, Math.abs(i - i0) * this.step));
  }
  clone() {
    const p = Object.create(Path.prototype) as Path;
    Object.assign(p, this);
    p.bank = this.bank ? this.bank.slice() : null;
    p.px = this.px.slice(); p.pz = this.pz.slice(); p.dx = this.dx.slice(); p.dz = this.dz.slice(); p.py = this.py.slice();
    return p;
  }
  slice(ta: number, tb: number) {
    const i0 = Math.max(0, Math.round((ta - this.t0) / this.step)), i1 = Math.min(this.n - 1, Math.round((tb - this.t0) / this.step));
    const p = Object.create(Path.prototype) as Path;
    p.n = i1 - i0 + 1; p.step = this.step; p.t0 = this.tAt(i0); p.t1 = this.tAt(i1);
    for (const k of ['px', 'pz', 'dx', 'dz', 'py'] as const) p[k] = this[k].slice(i0, i1 + 1);
    p.bank = this.bank ? this.bank.slice(i0, i1 + 1) : null;
    return p;
  }
  /** Shift samples sideways by off(t). */
  shift(off: (t: number) => number) {
    for (let i = 0; i < this.n; i++) {
      const o = off(this.tAt(i));
      this.px[i] -= this.dz[i] * o; this.pz[i] += this.dx[i] * o;
    }
    this.tangents();
  }
}

/** Cubic Hermite curve from a (heading da) to b (heading db). */
export function curve(a: V2, da: V2, b: V2, db: V2, n = 16): V2[] {
  const L = Math.hypot(b[0] - a[0], b[1] - a[1]);
  const o: V2[] = [];
  for (let i = 0; i <= n; i++) {
    const u = i / n, u2 = u * u, u3 = u2 * u;
    const h0 = 2 * u3 - 3 * u2 + 1, h1 = (u3 - 2 * u2 + u) * L, h2 = -2 * u3 + 3 * u2, h3 = (u3 - u2) * L;
    o.push([h0 * a[0] + h1 * da[0] + h2 * b[0] + h3 * db[0], h0 * a[1] + h1 * da[1] + h2 * b[1] + h3 * db[1]]);
  }
  return o;
}
export const polyLen = (p: V2[]) => { let l = 0; for (let i = 1; i < p.length; i++) l += Math.hypot(p[i][0] - p[i - 1][0], p[i][1] - p[i - 1][1]); return l; };
