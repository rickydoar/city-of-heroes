import { Buildings, EF } from './data';
import { rng } from './mesh';
import { ST } from './styles';

/** One stacked mass of a tower. y0/y1 are metres above the building base; ring keeps the base ring's vertex order. */
export interface Tier { v: Float32Array; y0: number; y1: number; inset: number }
export interface Massing { tiers: Tier[]; crown: number; crownH: number }

const cache = new Map<number, Massing | null>();

export function polyArea(v: ArrayLike<number>, o: number, n: number) {
  let a = 0;
  for (let i = 0, j = n - 1; i < n; j = i++) a += v[(o + j) * 2] * v[(o + i) * 2 + 1] - v[(o + i) * 2] * v[(o + j) * 2 + 1];
  return a / 2;
}

/** Inset a ring (positive shoelace area in x/z) by d metres, keeping vertex count. Null when it would fold. */
export function insetRing(v: ArrayLike<number>, o: number, n: number, d: number, dx = 0, dz = 0): Float32Array | null {
  const out = new Float32Array(n * 2);
  for (let i = 0; i < n; i++) {
    const p = (o + ((i + n - 1) % n)) * 2, c = (o + i) * 2, q = (o + ((i + 1) % n)) * 2;
    let ax = v[c] - v[p], az = v[c + 1] - v[p + 1], bx = v[q] - v[c], bz = v[q + 1] - v[c + 1];
    const la = Math.hypot(ax, az) || 1, lb = Math.hypot(bx, bz) || 1;
    ax /= la; az /= la; bx /= lb; bz /= lb;
    // inward normal = (-dz, dx)
    let mx = -az - bz, mz = ax + bx;
    const k = 1 + (ax * bx + az * bz);
    if (k < 0.25) return null;
    mx /= k; mz /= k;
    out[i * 2] = v[c] + mx * d + dx; out[i * 2 + 1] = v[c + 1] + mz * d + dz;
  }
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, a = (o + i) * 2, c = (o + j) * 2;
    if ((v[c] - v[a]) * (out[j * 2] - out[i * 2]) + (v[c + 1] - v[a + 1]) * (out[j * 2 + 1] - out[i * 2 + 1]) <= 0.5) return null;
  }
  return polyArea(out, 0, n) > 60 ? out : null;
}

/** Setbacks and crown for tall, simply extruded towers. */
export function massingOf(b: Buildings, i: number): Massing | null {
  const h = b.h[i];
  if (h < 48) return null;
  let m = cache.get(i);
  if (m !== undefined) return m;
  m = compute(b, i, h);
  cache.set(i, m);
  return m;
}

function compute(b: Buildings, i: number, h: number): Massing | null {
  const o = b.vstart[i], n = b.nv[i], V = b.v, st = b.style[i];
  if (st === ST.GARAGE || n > 24) return null;
  const area = polyArea(V, o, n);
  if (area < 350) return null;
  let per = 0, party = 0;
  for (let e = 0; e < n; e++) {
    const a = (o + e) * 2, c = (o + ((e + 1) % n)) * 2, l = Math.hypot(V[c] - V[a], V[c + 1] - V[a + 1]);
    per += l; if (b.ef[o + e] & EF.PARTY) party += l;
  }
  const half = (2 * area) / per; // ~ half the short side
  if (half < 9) return null;
  const r = rng(i * 13 + 5);
  const base = V.slice(o * 2, (o + n) * 2);
  const tiers: Tier[] = [];
  const snap = (y: number) => Math.round(y / 4) * 4;
  const old = st === ST.STONE || b.look[i] === 7;
  const simple = b.minh[i] === 0 && n <= 12;
  const kind = r();
  const add = (d: number, y0: number, y1: number) => {
    const v = d === 0 ? base : insetRing(V, o, n, d);
    if (!v) return false;
    tiers.push({ v, y0, y1, inset: d });
    return true;
  };
  if (simple && party < per * 0.6) {
    if (old && h > 55) { // wedding-cake setbacks
      const a = snap(h * (0.55 + r() * 0.15)), c = snap(h * (0.8 + r() * 0.06)), s = Math.min(4, half * 0.2);
      add(0, 0, a);
      if (!add(s, a, c) || !add(s * 2, c, h)) tiers.length = 0;
    } else if (kind < 0.35 && half > 14) { // podium and shaft
      const a = snap(12 + r() * 12), s = Math.min(6, half * (0.18 + r() * 0.12));
      add(0, 0, a);
      if (!add(s, a, h)) tiers.length = 0;
    } else if (kind < 0.7 && h > 70) { // stepped top
      const a = snap(h * (0.72 + r() * 0.15)), s = Math.min(5, half * (0.15 + r() * 0.1));
      add(0, 0, a);
      if (!add(s, a, h)) tiers.length = 0;
    } else if (kind < 0.85 && h > 90 && half > 14) {
      const a = snap(16), c = snap(h * 0.8), s = Math.min(4, half * 0.16);
      add(0, 0, a);
      if (!add(s, a, c) || !add(s * 1.9, c, h)) tiers.length = 0;
    }
  }
  if (!tiers.length) add(0, b.minh[i], h);
  const crown = h < 60 ? 0 : old ? 3 : 1 + Math.floor(r() * 4);
  return { tiers, crown, crownH: Math.min(22, 5 + h * (0.04 + r() * 0.05)) };
}
