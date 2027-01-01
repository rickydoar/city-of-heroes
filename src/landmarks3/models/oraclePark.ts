// Oracle Park, San Francisco. Field, three-tier grandstand, outfield bleachers and the cove arcade.
import { type Builder, type P2, type V3, type Surf, CUT, inPoly, toPts, rng } from '../builder';
import { S, metal, lamp, facade, pane, decal, text3d, cornice, clock } from '../kit';
import type { LandmarkDef, Geo } from '../types';
import {
  add, sub, mul, dot, dist, norm, lerp2, lerp, clamp, perp, v3, faceRot, cross2,
  BRICK, BRICK_DK, STONE, STEEL, STEEL_LT, CONC, CONC_DK, DARK, PAD, ROOF, YELLOW, ORANGE,
  lit, seats, q4, q3, UP, DOWN, wall, edgeTo, polyUV, sidePoly, ramp, strip, subStrip, slab, riser, stripRamp, tier, vomitory, vomHole, rail, ad, adUV, archHead, archFill, archBand,
  type Strip, type Station,
} from './oracleParkKit';
import { layout, D, type Layout } from './oracleParkLayout';
import { brickFacade, maysGate, clockTower, stairTower } from './oracleParkFacade';
import { lightStandard, scoreboard, bottle, glove, pennant } from './oracleParkProps';

// grandstand cross-section: [depth, height]
const LOW = { d0: 0, y0: 1.3, d1: 27, y1: 9.6 };
const CLUB = { d0: 22, y0: 13.0, d1: 32.5, y1: 17.8 };
const UPPER = { d0: 31.5, y0: 24.2, d1: 52, y1: 37.8 };
const SUITE = 33, EXT = 20;
const CAN = { d0: 45.5, y0: 44.2, d1: 55.5, y1: 42.4 };
const yAt = (t: typeof LOW, d: number) => lerp(t.y0, t.y1, (d - t.d0) / (t.d1 - t.d0));

const RISER = S('concrete', 0x74726c, { glow: 0.14, wear: 0.7 });
const UNDER = S('concrete', 0x77756f, { glow: 0.18, ao: 0.55, wear: 0.7 });
const FASCIA = S('paint', 0x22302c, { glow: 0.4, rough: 0.55, wear: 0.5 });
const BACKWALL = S('brick', 0xc0a098, { glow: 0.3, ao: 0.7, wear: 0.7 });
const PAVE = S('paving', 0x8e887e, { wear: 0.75 });
const TAR = S('tar', 0x6e6c68, { wear: 0.8 });

interface Ctx { b: Builder; L: Layout; bot: number; g: (p: P2) => number }

// ---------------------------------------------------------------- field
const hex = (r: number, g: number, bl: number) => {
  const e = (v: number) => Math.round(255 * Math.min(1, v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055));
  return (e(r) << 16) | (e(g) << 8) | e(bl);
};
/** Clip a convex or concave polygon to one side of an axis-aligned line (Sutherland-Hodgman). */
function clip(p: P2[], ax: 0 | 1, v: number, keepAbove: boolean): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], c = p[(i + 1) % p.length];
    const ia = keepAbove ? a[ax] >= v : a[ax] <= v, ic = keepAbove ? c[ax] >= v : c[ax] <= v;
    if (ia) out.push(a);
    if (ia !== ic) out.push(lerp2(a, c, (v - a[ax]) / (c[ax] - a[ax])));
  }
  return out;
}
const rectClip = (p: P2[], x0: number, x1: number, y0: number, y1: number) => {
  let q = p;
  if (x0 > -1e3) q = clip(q, 0, x0, true);
  if (x1 < 1e3 && q.length) q = clip(q, 0, x1, false);
  if (y0 > -1e3 && q.length) q = clip(q, 1, y0, true);
  if (y1 < 1e3 && q.length) q = clip(q, 1, y1, false);
  return q;
};

/** Grass surface. The field shader's mowing checker is softened by counter-tinting each cell. */
function mownGrass(b: Builder, L: Layout, inner: P2[]) {
  const uv = (p: P2) => L.toF(p);
  const K = Math.SQRT1_2;
  const toR = ([x, y]: P2): P2 => [(x + y) * K, (y - x) * K];
  const fromR = ([r, s]: P2): P2 => L.F((r - s) * K, (r + s) * K);
  const base = 0.8, tone = (k: number, g = 1) => hex(base * k * 0.92, base * k * g, base * k * 0.95);
  const surf = (color: number): Surf => ({ kind: 'field', tex: 'grass', color, glow: 0.65 });
  if (b.lo) { b.set(surf(tone(1))); polyUV(b, inner, 0, uv); return; }
  const R = inner.map((p) => toR(L.toF(p)));
  const emit = (q: P2[], color: number) => { if (q.length < 3) return; b.set(surf(color)); polyUV(b, q.map(fromR), 0, uv); };
  const INF = 1e4, A = 48;
  const light = tone(0.97 / 1.1 * 1.05), dark = tone(0.97 / 0.85 * 0.95);
  // cells that hold infield dirt stay uniform; grass-only cells get the counter tint
  const mound = toR([0, 18]);
  const dirty = (i: number, j: number) => {
    const x0 = i * 6, y0 = j * 6;
    if (x0 < 0 || y0 < 0) return Math.hypot(Math.max(x0, Math.min(0, x0 + 6)), Math.max(y0, Math.min(0, y0 + 6))) < 4.2;
    if (x0 >= 6 && x0 + 6 <= 24 && y0 >= 6 && y0 + 6 <= 24) return false;
    const nx = clamp(mound[0], x0, x0 + 6), ny = clamp(mound[1], y0, y0 + 6);
    return Math.hypot(nx - mound[0], ny - mound[1]) < 29.2;
  };
  const cells = (x0: number, x1: number, y0: number, y1: number, infield = false) => {
    const region = rectClip(R, x0, x1, y0, y1);
    if (region.length < 3) return;
    const xs = region.map((p) => p[0]);
    for (let i = Math.floor(Math.min(...xs) / 6); i * 6 < Math.max(...xs); i++) {
      const col = rectClip(region, i * 6, i * 6 + 6, -INF, INF);
      if (col.length < 3) continue;
      const cy = col.map((p) => p[1]);
      for (let j = Math.floor(Math.min(...cy) / 6); j * 6 < Math.max(...cy); j++) emit(rectClip(col, -INF, INF, j * 6, j * 6 + 6), infield && dirty(i, j) ? tone(0.97) : (((i + j) % 2) + 2) % 2 ? light : dark);
    }
  };
  cells(-6, A, -6, A, true);
  cells(A, INF, -INF, INF);
  cells(-INF, -6, -INF, INF);
  cells(-6, A, A, INF);
  cells(-6, A, -INF, -6);
}

function field(c: Ctx, outline: P2[]) {
  const { b, L } = c;
  b.chunk('root');
  b.glowTint = 1;
  const uv = (p: P2) => L.toF(p);
  // inset outline for the grass
  const n = outline.length;
  let area = 0;
  for (let i = 0; i < n; i++) { const p = outline[i], q = outline[(i + 1) % n]; area += p[0] * q[1] - q[0] * p[1]; }
  const sg = area > 0 ? 1 : -1;
  const en = (i: number): P2 => { const d = norm(sub(outline[(i + 1) % n], outline[(i + n) % n])); return [-d[1] * sg, d[0] * sg]; };
  const inner = outline.map((p, i) => {
    const a = en(i - 1), e = en(i), m = norm(add(a, e));
    const [fx, fy] = L.toF(p);
    const fair = fy > Math.abs(fx) - 3;
    const w = fair ? 4.6 : 3.6;
    return add(p, m, w / Math.max(0.6, dot(m, a)));
  });
  mownGrass(b, L, inner);
  b.set({ kind: 'field', tex: 'grass', color: 0xd8ccc6, glow: 0.4, aux: 1 });
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n, q = [outline[i], outline[j], inner[j], inner[i]];
    q4(b, v3(q[0], 0), v3(q[1], 0), v3(q[2], 0), v3(q[3], 0), UP, q.map(uv));
  }
  // foul lines continue across the warning track
  const chalk = S('plaster', 0xe8e6e0, { glow: 0.7, wear: 0.1 });
  const stripe = (a: P2, e: P2, w = 0.12, y = 0.03) => {
    const A = L.F(a[0], a[1]), E = L.F(e[0], e[1]), s = mul(perp(norm(sub(E, A))), w / 2);
    q4(b, v3(add(A, s), y), v3(add(E, s), y), v3(sub(E, s), y), v3(sub(A, s), y), UP);
  };
  b.set(chalk);
  for (const [pole, s] of [[L.lfPole, -1], [L.rfPole, 1]] as [P2, number][]) {
    const d = dist(L.home, pole) * Math.SQRT1_2;
    stripe([s * (d - 6), d - 6], [s * d, d], 0.15);
  }
  b.at(L.home[0], 0, L.home[1], faceRot(L.fwd), () => {
    // local +z = toward centre field, local +x = toward left field
    b.set({ kind: 'field', tex: 'grass', color: 0xdcdcd8, glow: 0.45, aux: 1 });
    if (!b.lo) b.lathe(0, 0, 18, [[2.8, 0], [2.2, 0.08], [1.2, 0.22], [0.7, 0.26], [0.01, 0.26]], b.q(24, 12, 8), { smooth: true });
    if (b.lo) return;
    b.set(chalk);
    b.box(0, 0.26, 18.4, 0.6, 0.02, 0.15);
    const k = 27.43 * Math.SQRT1_2;
    for (const [x, z] of [[-k, k], [k, k], [0, 2 * k]]) b.at(x, 0, z, Math.PI / 4, () => b.box(0, 0, 0, 0.45, 0.1, 0.45));
    b.cap([[0, -0.2], [0.22, 0], [0.22, 0.22], [-0.22, 0.22], [-0.22, 0]], 0.03);
    // on-deck circles
    b.set({ kind: 'field', tex: 'grass', color: 0xdcdcd8, glow: 0.45, aux: 1 });
    for (const s of [-1, 1]) b.cyl(s * 13, 0, 1.5, 0.9, 0.02, 12);
  });
  if (!b.lo) {
    b.set(chalk);
    for (const s of [-1, 1]) {
      const x0 = s * 0.4, x1 = s * 1.6;
      stripe([x0, -0.9], [x0, 0.9], 0.08); stripe([x1, -0.9], [x1, 0.9], 0.08); stripe([x0, -0.9], [x1, -0.9], 0.08); stripe([x0, 0.9], [x1, 0.9], 0.08);
      // coach box
      stripe([s * 15.5, 12], [s * 19.5, 16], 0.08); stripe([s * 15.5, 12], [s * 17, 10.5], 0.08); stripe([s * 19.5, 16], [s * 21, 14.5], 0.08);
    }
  }
}

// ---------------------------------------------------------------- grandstand
const DUG = 5.4;
function dugout(b: Builder, st: Strip) {
  // low roof flush with the rows behind it, opening onto the field
  const dd = DUG, top = yAt(LOW, dd) - 0.25, roof = top + 0.25;
  b.set(lit(DARK, 0.25, 0.5));
  riser(b, st, dd - 1.2, -0.5, top);
  slab(b, st, 0, top, dd, top, DOWN);
  b.set(lit(CONC_DK, 0.3, 0.6)); slab(b, st, -0.5, 0.02, dd, 0.02);
  for (const k of [0, 1] as const) {
    const A = st.P(k, 0), B = st.P(k, dd), ac = sub(st.P(1, 0), st.P(0, 0)), l = dist(A, B);
    b.set(lit(PAD, 0.35));
    const pts: P2[] = [[0, -0.5], [l, -0.5], [l, roof + 0.5], [0, roof]];
    sidePoly(b, A, norm(sub(B, A)), pts, ac);
    sidePoly(b, A, norm(sub(B, A)), pts, mul(ac, -1));
  }
  b.set(S('paint', 0x26302c, { glow: 0.4, rough: 0.7, wear: 0.6 }));
  slab(b, st, 0, roof, dd, roof);
  riser(b, st, 0, top - 0.15, roof);
  b.set(lit(PAD, 0.4)); riser(b, st, -0.05, -0.5, 0.75); slab(b, st, -0.05, 0.75, 0.25, 0.75);
  const w = dist(st.P(0, 0), st.P(1, 0));
  if (!b.lo) {
    b.set(lit(S('wood', 0x6a5040), 0.4)); slab(b, st, dd - 2.1, 0.6, dd - 1.2, 0.6); riser(b, st, dd - 2.1, 0.4, 0.6);
    b.set(lit(STEEL, 0.3));
    const n = Math.round(w / 4);
    for (let i = 1; i < n; i++) { const p = lerp2(st.P(0, 0.1), st.P(1, 0.1), i / n); b.box(p[0], 0.7, p[1], 0.12, top - 0.7, 0.12); }
    b.set(lamp(0xfff0d8, 0.8)); slab(b, subStrip(st, 0.1, 0.9), 2, top - 0.03, 2.3, top - 0.03, DOWN);
    rail(b, v3(st.P(0, 0.2), roof), v3(st.P(1, 0.2), roof), 0.8);
  }
  stripRamp(b, st, 0, roof, dd, roof, -1);
}

function fascia(b: Builder, st: Strip, d: number, y0: number, y1: number, i: number, ribbon: boolean) {
  b.set(FASCIA);
  riser(b, st, d, y0, y1);
  if (!b.lo) { b.set(lit(STEEL_LT, 0.3)); slab(b, st, d - 0.05, y1, d + 0.3, y1); riser(b, st, d + 0.3, y1 - 0.9, y1, false); }
  if (!ribbon || (b.lo && i % 2)) return;
  const p = st.P(0, d - 0.06), q = st.P(1, d - 0.06);
  edgeTo(b, p, q, 0, mul(st.out, -1), (l) => {
    const h = Math.min(0.9, y1 - y0 - 0.5), y = y0 + 0.4;
    if (b.lo) { b.set(lamp(0xa85a30, 0.35, 3)); b.panel(0, y + 0.2, l, y + h - 0.2); return; }
    b.with({ kind: 'decal', aux: 2, glow: 0.3 }, () => b.panel(0, y, l, y + h, 0, adUV(1, 0.01, 0.05)));
    const n = Math.floor(l / (h * 4));
    for (let k = 0; k < n; k++) if ((k + i) % 3 === 0) {
      const x = (l - n * h * 4) / 2 + k * h * 4;
      ad(b, (i + k) % 2 ? 2 : 0, x, y, x + h * 4, y + h, 0.02, 0.35, true);
    }
  });
}

function standStrip(c: Ctx, st: Strip, i: number, o: { dugout?: boolean; home?: boolean; ext: boolean; open?: boolean }) {
  const { b, bot } = c;
  const down: V3 = DOWN;
  // ---- lower bowl
  let d0 = LOW.d0;
  if (o.dugout) { dugout(b, st); d0 = DUG; }
  else {
    b.set(o.home ? lit(BRICK, 0.45) : lit(PAD, 0.4));
    riser(b, st, 0, -1, LOW.y0 + 0.5);
    if (!b.lo) { b.set(lit(PAD, 0.4)); slab(b, st, -0.1, LOW.y0 + 0.5, 0.35, LOW.y0 + 0.5); riser(b, st, 0.35, LOW.y0, LOW.y0 + 0.5, false); riser(b, st, -0.1, LOW.y0 + 0.2, LOW.y0 + 0.5); }
  }
  const lowS = (LOW.y1 - LOW.y0) / LOW.d1;
  const vh = i % 2 === 1 && st.width > 6 ? vomHole(st, 0.5, 14, lowS, 2.8, [d0, LOW.d1, 0.95]) : undefined;
  tier(b, st, d0, yAt(LOW, d0), LOW.d1, LOW.y1, { seat: seats(0.5), riser: RISER, row: 0.95, aoBack: 0.55, hole: vh });
  stripRamp(b, st, d0, yAt(LOW, d0), LOW.d1, LOW.y1, bot);
  if (vh) vomitory(b, st, vh, yAt(LOW, vh.d0), lowS);
  // concourse behind the lower bowl
  if (!b.lo) { b.set(lit(CONC, 0.3, 0.5)); slab(b, st, LOW.d1, LOW.y1, 30, LOW.y1); }
  b.set(BACKWALL); riser(b, st, 30, LOW.y1, yAt(CLUB, 30) - 1);
  stripRamp(b, st, LOW.d1, LOW.y1, D, LOW.y1, bot);
  if (!b.lo) {
    b.set(lit(DARK, 0.1, 0.4)); riser(b, subStrip(st, 0.3, 0.7), 29.9, LOW.y1, LOW.y1 + 3);
    b.set(lamp(0xffe2b8, 0.9)); slab(b, subStrip(st, 0.2, 0.8), 28.3, yAt(CLUB, 28.4) - 1.25, 28.6, yAt(CLUB, 28.4) - 1.25, DOWN);
  }
  // ---- club level
  fascia(b, st, CLUB.d0, CLUB.y0 - 1.3, CLUB.y0 + 0.7, i, true);
  tier(b, st, CLUB.d0, CLUB.y0, CLUB.d1, CLUB.y1, { seat: seats(0.45, 0, 0x285c48), riser: RISER, row: 1.0, aoBack: 0.75 });
  stripRamp(b, st, CLUB.d0, CLUB.y0, CLUB.d1, CLUB.y1, CLUB.y0 - 1.3);
  b.set(UNDER); slab(b, st, CLUB.d0, CLUB.y0 - 1.3, 30, yAt(CLUB, 30) - 1.1, down);
  // ---- suites
  if (!b.lo) { b.set(lit(CONC, 0.15, 0.8)); slab(b, st, CLUB.d1, CLUB.y1, SUITE + 1, CLUB.y1); }
  const sw = dist(st.P(0, SUITE), st.P(1, SUITE)), sTop = yAt(UPPER, SUITE + 1) - 1.2;
  b.set(facade('concrete', 0x8a8680, 'ribbon', i, { glow: 0.3, ao: 0.8 }));
  const nb = Math.max(1, Math.round(sw / 4));
  edgeTo(b, st.P(0, SUITE + 1), st.P(1, SUITE + 1), 0, mul(st.out, -1), (l) => {
    if (b.hi) {
      b.set(lit(CONC, 0.15, 0.8)); b.panel(0, CLUB.y1, l, CLUB.y1 + 0.9); b.panel(0, CLUB.y1 + 3.4, l, sTop + 0.5);
      for (let k = 0; k < nb; k++) {
        const x0 = (k * l) / nb, x1 = ((k + 1) * l) / nb;
        pane(b, x0, CLUB.y1 + 0.9, x1, CLUB.y1 + 3.4, -0.7, k % 3 ? 3 : 2, 0.65);
        b.set(lit(CONC, 0.15, 0.8)); b.aabb(x0 - 0.15, CLUB.y1, -0.7, x0 + 0.15, sTop, 0.1, 'kb');
        b.aabb(x0, CLUB.y1 + 3.3, -0.7, x1, CLUB.y1 + 3.4, 0, 'kt');
        b.aabb(x0, CLUB.y1 + 0.85, -0.7, x1, CLUB.y1 + 0.95, 0.05, 'kb');
      }
    } else b.panel(0, CLUB.y1, l, sTop + 0.5, 0, [[0, 0.6], [nb * 3, 0.6], [nb * 3, 3.8], [0, 3.8]]);
  });
  // ---- upper deck
  fascia(b, st, UPPER.d0, UPPER.y0 - 1.4, UPPER.y0 + 0.8, i + 3, i % 3 === 0);
  const split = 37;
  tier(b, st, UPPER.d0, UPPER.y0, split, yAt(UPPER, split), { seat: seats(0.42), riser: RISER, row: 0.9, rails: false });
  b.set(lit(CONC, 0.15)); slab(b, st, split, yAt(UPPER, split), split + 1.6, yAt(UPPER, split));
  b.set(lit(CONC_DK, 0.2)); riser(b, st, split + 1.6, yAt(UPPER, split), yAt(UPPER, split + 1.6) + 0.6);
  const upS = (UPPER.y1 - UPPER.y0) / (UPPER.d1 - UPPER.d0);
  const uh = i % 2 === 0 && st.width > 6 ? vomHole(st, 0.5, split + 1.6, upS, 2.6, [split + 1.6, UPPER.d1, 0.9]) : undefined;
  tier(b, st, split + 1.6, yAt(UPPER, split + 1.6), UPPER.d1, UPPER.y1, { seat: seats(0.4), riser: RISER, row: 0.9, aoBack: 0.7, hole: uh });
  if (uh) vomitory(b, st, uh, yAt(UPPER, uh.d0), upS);
  stripRamp(b, st, UPPER.d0, UPPER.y0, UPPER.d1, UPPER.y1, UPPER.y0 - 1.4);
  b.set(lit(CONC, 0.15, 0.8)); slab(b, st, UPPER.d1, UPPER.y1, D + 0.5, UPPER.y1);
  stripRamp(b, st, UPPER.d1, UPPER.y1, D + 0.5, UPPER.y1, UPPER.y1 - 1);
  stripRamp(b, st, CLUB.d1, CLUB.y1, SUITE + 1, CLUB.y1, LOW.y1);
  // core between concourse and upper deck
  stripRamp(b, st, SUITE + 1, EXT, D, EXT, LOW.y1);
  // underside
  if (!b.lo) { b.set(UNDER); slab(b, st, UPPER.d0, UPPER.y0 - 1.4, SUITE + 1, sTop, down); }
  b.set(S('concrete', 0x8a8882, { glow: 0.12, ao: 0.7, wear: 0.75 }));
  slab(b, st, 38, yAt(UPPER, 38) - 1.0, D + 0.5, UPPER.y1 - 0.6, down);
  b.set(lit(CONC_DK, 0.1, 0.7)); riser(b, st, 38, EXT, yAt(UPPER, 38) - 1.0, false);
  b.set(TAR); slab(b, st, 38, EXT, D, EXT);
  // back parapet and steel frame
  b.set(lit(STEEL, 0.2)); riser(b, st, D + 0.5, UPPER.y1 - 1.6, UPPER.y1 + 1.2, false); if (!b.lo) riser(b, st, D + 0.5, UPPER.y1, UPPER.y1 + 1.2, true);
  if (!b.lo) {
    const w = dist(st.P(0, D), st.P(1, D)), n = Math.max(1, Math.round(w / 9));
    b.set(lit(STEEL, 0.12));
    for (let k = 0; k < n; k++) {
      const s0 = k / n, s1 = (k + 1) / n, at = (s: number, d: number, y: number) => v3(lerp2(st.P(0, d), st.P(1, d), s), y);
      b.beam(at(s0, D - 0.3, EXT), at(s0, D - 0.3, CAN.y1), 0.6, 0.6);
      b.beam(at(s0, 38, yAt(UPPER, 38) - 1.5), at(s0, D, UPPER.y1 - 1.2), 0.5, 1.2);
      b.beam(at(s0, D - 0.3, 28), at(s1, D - 0.3, 28), 0.4, 0.6);
      b.beam(at(s0, 46, EXT), at(s0, 46, yAt(UPPER, 46) - 1.5), 0.5);
      if (b.hi) {
        b.beam(at(s0, D - 0.3, EXT), at(s1, D - 0.3, 28), 0.25); b.beam(at(s1, D - 0.3, 28), at(s0, D - 0.3, UPPER.y1 - 1.5), 0.25);
        b.beam(at(s0, CLUB.d0 + 0.5, CLUB.y0 - 1.5), at(s0, 30, yAt(CLUB, 30) - 1.4), 0.4, 0.6);
        b.beam(at(s0, UPPER.d0 + 0.5, UPPER.y0 - 1.6), at(s0, SUITE + 1, sTop - 0.2), 0.4, 0.5);
      } else {
        b.with({ ...STEEL, kind: 'cutout', aux: CUT.xbrace }, () => b.quad(at(s0, D - 0.3, EXT), at(s1, D - 0.3, EXT), at(s1, D - 0.3, UPPER.y1 - 1.6), at(s0, D - 0.3, UPPER.y1 - 1.6), [[0, 0], [1, 0], [1, 2], [0, 2]]));
      }
      // canopy cantilever
      b.beam(at(s0, CAN.d1, CAN.y1 - 0.5), at(s0, CAN.d0, CAN.y0 - 0.3), 0.35, 0.6);
      if (b.hi) b.beam(at(s0, D - 0.3, CAN.y1 - 3.5), at(s0, CAN.d0 + 4, lerp(CAN.y0, CAN.y1, 0.4) - 0.6), 0.25);
    }
    if (b.hi) { b.set(lamp(0xfff0dc, 1.0)); slab(b, subStrip(st, 0.3, 0.7), CAN.d0 + 1, CAN.y0 - 0.6, CAN.d0 + 1.4, CAN.y0 - 0.67, DOWN); }
  }
  // ---- canopy
  b.set(ROOF); slab(b, st, CAN.d0, CAN.y0, CAN.d1, CAN.y1);
  b.set(S('metal', 0x5a625e, { glow: 0.15, ao: 0.6 })); slab(b, st, CAN.d0, CAN.y0 - 0.35, CAN.d1, CAN.y1 - 0.35, DOWN);
  b.set(lit(STEEL, 0.25)); riser(b, st, CAN.d0, CAN.y0 - 0.6, CAN.y0 + 0.1); riser(b, st, CAN.d1, CAN.y1 - 1.0, CAN.y1 + 0.1, false);
  stripRamp(b, st, CAN.d0, CAN.y0, CAN.d1, CAN.y1, CAN.y1 - 0.8);
  if (b.hi) {
    b.set(S('metal', 0x565c58, { wear: 0.7 }));
    const w = dist(st.P(0, 50), st.P(1, 50)), n = Math.round(w / 2.5);
    for (let k = 0; k < n; k++) { const s = k / n; b.beam(v3(lerp2(st.P(0, CAN.d0), st.P(1, CAN.d0), s), CAN.y0 + 0.03), v3(lerp2(st.P(0, CAN.d1), st.P(1, CAN.d1), s), CAN.y1 + 0.03), 0.08); }
  }
  if (o.ext) edgeTo(b, st.P(0, D), st.P(1, D), 0, st.out, (l) => brickFacade(b, l, { h: EXT, bot, seed: i }));
  else if (!o.open) { b.set(BRICK); riser(b, st, D, bot, EXT, false); }
}

/** Close the cut end of the grandstand along a station. */
function standEnd(c: Ctx, s: Station, hint: P2, big: boolean) {
  const { b, bot } = c;
  const seg = (d0: number, d1: number, pts: (t: number) => P2[], surf: Surf) => {
    const A = s(d0), B = s(d1), l = dist(A, B);
    b.set(surf); sidePoly(b, A, norm(sub(B, A)), pts(l), hint);
  };
  // lower mass with a glazed clubhouse face
  const B = s(D);
  seg(0, 28, (l) => [[0, bot], [l, bot], [l, LOW.y1 + 1], [l * (27 / 28), LOW.y1 + 1], [0, LOW.y0 + 1]], lit(CONC_DK, 0.2));
  seg(CLUB.d0, 28, (l) => [[0, CLUB.y0 - 1.3], [l, yAt(CLUB, 28) - 1.2], [l, yAt(CLUB, 28) + 1], [0, CLUB.y0 + 0.8]], lit(STEEL, 0.2));
  seg(28, D, (l) => [[0, bot], [l, bot], [l, EXT], [0, EXT]], lit(CONC_DK, 0.15));
  seg(28, D, (l) => { const f = (d: number) => ((d - 28) / (D - 28)) * l; return [[0, EXT], [l, EXT], [l, UPPER.y1 + 1.2], [f(52), UPPER.y1 + 1.2], [f(UPPER.d0), UPPER.y0 + 0.8], [f(UPPER.d0), UPPER.y0 - 1.4], [f(SUITE + 1), yAt(UPPER, SUITE + 1) - 1.2], [f(SUITE + 1), EXT]]; }, S('metal', 0x3a4442, { glow: 0.15, wear: 0.7 }));
  edgeTo(b, s(34), B, 0, hint, (l) => {
    b.set(facade('metal', 0x3a4442, 'industrial', 7, { glow: 0.15 }));
    const n = Math.max(1, Math.floor(l / 5));
    b.panel(0.5, 9, l - 0.5, EXT - 0.5, 0.08, [[0, 0], [n * 5, 0], [n * 5, 10], [0, 10]]);
    if (big && !b.lo) {
      // billboard on the end wall
      const x = l / 2;
      b.set(lit(STEEL, 0.2)); b.aabb(x - 6, 10, 0.1, x + 6, 24, 0.6, 'k');
      decal(b, 'pennant', x - 5.6, 12.5, x + 5.6, 23.6, 0.65, { glow: 0.6 });
      ad(b, 2, x - 5.6, 10.3, x + 5.6, 12.4, 0.65, 0.6);
    }
  });
  if (!b.lo) {
    rail(b, v3(s(0), LOW.y0 + 1), v3(s(27), LOW.y1 + 1), 1);
    rail(b, v3(s(UPPER.d0), UPPER.y0 + 0.8), v3(s(52), UPPER.y1 + 1.2), 1);
    b.set(lit(STEEL, 0.15));
    for (let d = 36; d <= 52; d += 4) b.beam(v3(s(d), EXT), v3(s(d), yAt(UPPER, d) + 1), 0.45);
    for (let d = 36; d < 52; d += 4) {
      b.beam(v3(s(d), EXT + 0.5), v3(s(d + 4), yAt(UPPER, d + 4) - 0.5), 0.25);
      b.beam(v3(s(d), 24), v3(s(d + 4), 24), 0.3);
    }
    b.beam(v3(s(D - 0.3), UPPER.y1), v3(s(D - 0.3), CAN.y1), 0.6);
  }
  seg(CAN.d0, CAN.d1, (l) => [[0, CAN.y0 - 0.5], [l, CAN.y1 - 0.5], [l, CAN.y1 + 0.1], [0, CAN.y0 + 0.1]], STEEL);
}

function grandstand(c: Ctx) {
  const { b, L } = c, S0 = L.stations, n = S0.length - 1;
  const NC = 10;
  // chunk boundaries by accumulated length
  const acc = [0];
  for (let i = 0; i < n; i++) acc.push(acc[i] + dist(S0[i](40), S0[i + 1](40)));
  const chunkOf = (i: number) => Math.min(NC - 1, Math.floor(((acc[i] + acc[i + 1]) / 2 / acc[n]) * NC));
  // light standards
  const stands: { m: P2; dir: P2; w: number; i: number }[] = [];
  const nearestI = (p: P2) => { let bi = 0, bd = 1e9; for (let i = 1; i < n; i++) { const d = dist(lerp2(S0[i](D), S0[i + 1](D), 0.5), p); if (d < bd) { bd = d; bi = i; } } return bi; };
  const addStand = (p: P2, w: number) => {
    const i = nearestI(p), a = S0[i](D), e = S0[i + 1](D), t = norm(sub(e, a));
    const inward = norm(sub(S0[i](0), a));
    const m = add(add(a, t, dot(sub(p, a), t)), inward, 1.5);
    stands.push({ m, dir: inward, w, i });
  };
  for (const l of L.lights) addStand(lerp2(l.a, l.c, 0.5), dist(l.a, l.c));
  addStand(lerp2(S0[1](D), S0[L.idx.home0](D), 0.35), 30);
  addStand(S0[L.idx.home0 + 6](D), 22);
  addStand(S0[L.idx.corner + 1](D), 20);

  const dug = new Set([L.idx.home0 - 2, L.idx.home1 + 1]);
  for (let k = 0; k < NC; k++) b.chunk('stand' + k, { hp: 320, surface: 'concrete', color: 0x7a6a60, supports: stands.map((s, j) => (chunkOf(s.i) === k ? 'lights' + j : '')).filter(Boolean) });
  for (let i = 0; i < n; i++) {
    b.chunk('stand' + chunkOf(i));
    b.glowTint = 1;
    const out = i === 0 ? norm(sub(S0[1](D), S0[1](0))) : undefined;
    const st = strip(S0[i], S0[i + 1], D, out);
    const home = i >= L.idx.home0 && i < L.idx.home1;
    standStrip(c, st, i, { dugout: dug.has(i), home, ext: i > 0 && i < L.idx.home0 + 1, open: Math.abs(i + 0.5 - (L.idx.home0 + 3)) < 1 });
    if (i === 0) standEnd(c, S0[0], mul(L.coveIn, -1), true);
    if (i === n - 1) standEnd(c, S0[n], L.lfDir, false);
    if (i % 3 === 0) { const p = S0[i](D); pennant(b, p[0], CAN.y1 + 0.2, p[1], 5, 2.6, i % 6 === 0 ? 0 : 1); }
  }
  stands.forEach((s, j) => {
    b.chunk('lights' + j, { hp: 120, surface: 'metal', color: 0x3a4440 });
    b.at(s.m[0], 0, s.m[1], faceRot(s.dir), () => lightStandard(b, s.w, EXT, 51));
  });
  // floodlight fill over the field
  b.chunk('root');
  for (const [x, y] of [[0, 22], [-35, 70], [35, 70], [0, 95]]) { const p = L.F(x, y); b.light(p[0], 48, p[1], 0xf0f4ff, { intensity: 60, range: 110, glare: 0 }); }
}

// ---------------------------------------------------------------- exterior
function exterior(c: Ctx) {
  const { b, L, bot } = c, S0 = L.stations;
  b.glowTint = 0;
  // Willie Mays gate behind home plate
  const gi = L.idx.home0 + 3;
  const gc = S0[gi](D), gOut = norm(sub(gc, S0[gi](0)));
  const gRot = faceRot(gOut), gx: P2 = [Math.cos(gRot), -Math.sin(gRot)];
  const hw = 14, gO = add(gc, gOut, 9.5);
  const G = (x: number, z: number) => add(add(gO, gx, x), gOut, z);
  b.chunk('maysGate', { hp: 250, surface: 'brick', color: 0x8a4a3a });
  b.at(gO[0], 0, gO[1], gRot, () => maysGate(b, hw, bot));

  // brick wings wrapping from the gate to the King Street front and to the south-west front
  const wing = (name: string, path: P2[], inner: P2[], seed: number) => {
    b.chunk(name, { hp: 250, surface: 'brick', color: 0x8a4a3a });
    const poly = [...path, ...inner];
    const cen = poly.reduce((a, p) => add(a, p, 1 / poly.length), [0, 0] as P2);
    for (let i = 0; i < path.length - 1; i++) {
      const p = path[i], q = path[i + 1], m = lerp2(p, q, 0.5);
      let o = perp(norm(sub(q, p)));
      if (inPoly(poly, m[0] + o[0], m[1] + o[1])) o = mul(o, -1);
      edgeTo(b, p, q, 0, o, (l) => {
        brickFacade(b, l, { h: EXT, bot, seed: seed + i * 3 });
        b.set(BRICK); b.aabb(0, EXT, -0.4, l, EXT + 1, 0, 'b');
        b.set(STONE); b.aabb(-0.05, EXT + 1, -0.5, l + 0.05, EXT + 1.2, 0.1, 'b');
      });
    }
    for (let i = 0; i < inner.length; i++) {
      const p = i === 0 ? path[path.length - 1] : inner[i - 1], q = inner[i];
      b.set(BRICK); wall(b, p, q, bot, EXT, sub(lerp2(p, q, 0.5), cen));
    }
    b.set(BRICK); wall(b, inner[inner.length - 1], path[0], bot, EXT, sub(lerp2(inner[inner.length - 1], path[0], 0.5), cen));
    b.set(TAR); b.cap(poly, EXT);
    b.solidPoly(poly, bot, EXT);
    return poly;
  };
  const back = (i0: number, i1: number, d = D - 1) => { const r: P2[] = []; const s = i1 > i0 ? 1 : -1; for (let i = i0; i !== i1 + s; i += s) r.push(S0[i](d)); return r; };

  // south-west wing: from the gate's right side round to the first-base front
  const sw0 = L.idx.home0 + 1;
  const swPath: P2[] = [G(hw, 0), S0[sw0](D + 3)];
  wing('wingSW', swPath, [S0[sw0](D - 1), S0[sw0 + 1](D - 1), G(hw - 1.5, -10), G(hw - 1.5, -1.5)], 1);
  // fill behind the gate
  b.chunk('maysGate');
  const fill: P2[] = [G(-hw, -9.2), G(hw, -9.2), ...back(gi - 1, gi + 1, D - 6)];
  b.set(TAR); b.cap(fill, EXT - 0.05);
  b.solidPoly(fill, bot, EXT - 0.1);

  // King Street front, in three pieces
  const kEnd = L.kingLen - 1.5, kIn = 1.5;
  const idxAt = (s: number) => { let bi = gi; for (let i = gi; i <= L.idx.end; i++) if (dot(sub(S0[i](D), L.king0), L.kingDir) < s) bi = i; return bi; };
  const cuts = [70, 140];
  const i1 = idxAt(cuts[0]), i2 = idxAt(cuts[1]);
  const nwPath: P2[] = [G(-hw, 0), G(-hw - 7, -1), L.G(18, 14), L.G(14, 8), L.G(16, kIn), L.G(cuts[0], kIn)];
  wing('wingNW', nwPath, [...back(i1, gi + 1), G(-hw + 1.5, -10), G(-hw + 1.5, -1.5)], 4);
  wing('kingA', [L.G(cuts[0], kIn), L.G(cuts[1], kIn)], back(i2, i1), 2);
  // north end: wraps round the 2nd Street corner to the end of the grandstand
  const endO = S0[L.idx.end](D);
  const neCorner = add(L.G(kEnd, 0), L.kingIn, 48);
  wing('kingB', [L.G(cuts[1], kIn), L.G(kEnd, kIn), neCorner, endO], back(L.idx.end, i2), 5);

  // rooftop plant, skylights and ducts on the King Street roof
  if (!b.lo) {
    const r = rng(7);
    const plant = S('metal', 0x868884, { wear: 0.75 }), duct = S('metal', 0x74787a, { wear: 0.75 });
    for (let s = 40; s < kEnd - 14; s += 9 + r() * 6) {
      b.chunk(s < cuts[0] ? 'wingNW' : s < cuts[1] ? 'kingA' : 'kingB');
      const kind = r(), p = L.G(s, 6 + r() * 4), sz = 0.8 + r() * 0.6;
      b.at(p[0], EXT, p[1], faceRot(L.kingIn), () => {
        if (kind < 0.45) {
          b.set(plant); b.box(0, 0, 0, 3.5 * sz, 1.8, 2.2, 'b');
          b.set(STEEL); b.cyl(-0.8 * sz, 1.8, 0, 0.7, 0.1, 10); b.cyl(0.8 * sz, 1.8, 0, 0.7, 0.1, 10);
          b.set(duct); b.box(0, 0.2, 3, 0.9, 0.8, 4);
        } else if (kind < 0.8) {
          b.set(CONC_DK); b.box(0, 0, 0, 6 * sz, 0.5, 3);
          b.set({ kind: 'glazing', color: 0x5a6468, aux: 120 }); b.taper(0, 0.5, 0, 6 * sz, 3, 5 * sz, 0.4, 1.0);
        } else {
          b.set(BRICK); b.box(0, 0, 0, 4, 3, 3.5);
          b.set(STONE); b.box(0, 3, 0, 4.3, 0.25, 3.8, '');
          b.set(STEEL); b.panel(-0.6, 0, 0.6, 2.2, 1.77);
        }
      });
    }
  }
  // sign over the 2nd Street corner
  b.chunk('kingB');
  edgeTo(b, L.G(kEnd, 16), L.G(kEnd, 40), EXT + 1.2, L.kingDir, (l) => {
    b.set(STEEL);
    b.aabb(0, 0.5, -0.6, l, 0.8, -0.3, ''); b.aabb(0, 3.2, -0.6, l, 3.5, -0.3, '');
    for (let x = 0; x <= l; x += b.lo ? 12 : 4) b.box(x, -1.2, -0.5, 0.3, 5, 0.3);
    b.set(ORANGE);
    if (b.lo) b.panel(1, 1.2, l - 1, 2.8, -0.2); else text3d(b, 'ORACLE PARK', l / 2, 0.8, -0.3, 2.2, { weight: 0.17, depth: 0.35 });
  });

  L.towers.forEach((t, i) => {
    b.chunk('clockTower' + i, { hp: 300, surface: 'brick', color: 0x8a4a3a });
    const g = c.g(t.c);
    b.at(t.c[0], 0, t.c[1], t.rot, () => clockTower(b, t.w, Math.min(bot, g - 4)));
  });

  // stair towers on the south-west side
  b.chunk('stairsSW', { hp: 100, surface: 'metal', color: 0x3a4440 });
  for (const i of [2, 4]) {
    const o = norm(sub(S0[i](D), S0[i](0))), p = add(S0[i](D), o, 3.2);
    b.at(p[0], 0, p[1], faceRot(o), () => stairTower(b, 9, 5, 28));
  }

  // plaza in front of the gate
  b.chunk('root');
  const plaza: P2[] = [];
  for (let k = 0; k <= 12; k++) { const a = (k / 12) * Math.PI; plaza.push(G(Math.cos(a) * 26, Math.sin(a) * 24 - 2)); }
  drape(c, plaza, S('paving', 0x9a8c80, { wear: 0.7 }), 0.12);
  // statue plinth
  const sp = G(0, 15), sy = c.g(sp);
  b.at(sp[0], sy, sp[1], gRot, () => {
    b.set(STONE); b.cyl(0, -1, 0, 3, 1.5, b.q(16, 12, 8)); b.box(0, 0.5, 0, 1.6, 1.6, 1.6);
    if (!b.lo) {
      b.set(metal(0x5a4a36, 0.8, 0.45));
      b.tube([-0.3, 2.1, 0], [-0.1, 3.3, 0], 0.14, 6); b.tube([0.4, 2.1, 0.2], [0.1, 3.3, 0], 0.14, 6);
      b.tube([0, 3.2, 0], [0, 4.1, 0.05], 0.28, 8, 0.32, true); b.sphere(0, 4.4, 0.05, 0.18, 8);
      b.tube([0.3, 4.0, 0], [0.5, 3.9, 0.5], 0.1, 6); b.tube([-0.3, 4.0, 0], [0.4, 3.85, 0.5], 0.1, 6);
      b.tube([0.45, 3.9, 0.5], [0.2, 4.9, -0.5], 0.05, 6, 0.08);
    }
    b.solid(0, 0, 1.6, 1.6, -1, 2.1);
  });
}

/** Ground-hugging paved patch (fan from the centroid, subdivided). */
function drape(c: Ctx, poly: P2[], s: Surf, lift: number) {
  const { b } = c;
  const cen = poly.reduce((a, p) => add(a, p, 1 / poly.length), [0, 0] as P2);
  b.set(s);
  const rings = b.q(4, 2, 1);
  const P = (p: P2, t: number): V3 => { const q = lerp2(cen, p, t); return [q[0], c.g(q) + lift, q[1]]; };
  for (let i = 0; i < poly.length; i++) {
    const p = poly[i], q = poly[(i + 1) % poly.length];
    q3(b, P(p, 0), P(p, 1 / rings), P(q, 1 / rings), UP);
    for (let r = 1; r < rings; r++) q4(b, P(p, r / rings), P(p, (r + 1) / rings), P(q, (r + 1) / rings), P(q, r / rings), UP);
  }
}

// ---------------------------------------------------------------- outfield
const BL = { d0: 0.5, y0: 2.6, d1: 22, y1: 10.2 };
const BENCH = { seat: seats(0.45, 0, 0x2a5a46), riser: RISER, row: 0.85, bench: true, back: S('paint', 0x22463a, { glow: 0.4, rough: 0.6, wear: 0.55 }) };
const LOT = 10.2;

function outfieldWall(b: Builder, p: P2, q: P2, h: number, inward: P2, seed: number) {
  edgeTo(b, p, q, 0, inward, (l) => {
    b.set(lit(PAD, 0.5)); b.aabb(0, -1, -0.5, l, h, 0, 'bk');
    if (!b.lo) { b.set(YELLOW); b.panel(0, h - 0.15, l, h, 0.02); }
    if (b.lo) return;
    const n = Math.floor(l / 8);
    for (let i = 0; i < n; i++) {
      const x = (l - n * 8) / 2 + i * 8;
      if ((i + seed) % 3 !== 2) ad(b, i + seed, x + 1, 0.7, x + 6.6, 2.1, 0.03, 0.5);
    }
    if (b.hi) { b.set(lit(S('paint', 0x162a22), 0.3)); for (let x = 2; x < l; x += 2) b.panel(x, 0, x + 0.05, h - 0.15, 0.01); }
  });
}

function bleacher(c: Ctx, st: Strip, i: number, depth = BL.d1) {
  const { b, bot } = c;
  const y1 = lerp(BL.y0, BL.y1, (depth - BL.d0) / (BL.d1 - BL.d0));
  const sl = (BL.y1 - BL.y0) / (BL.d1 - BL.d0);
  const hole = i % 2 === 1 ? vomHole(st, 0.5, 11, sl, 2.6, [BL.d0, depth, 0.85]) : undefined;
  tier(b, st, BL.d0, BL.y0, depth, y1, { ...BENCH, hole });
  stripRamp(b, st, BL.d0, BL.y0, depth, y1, bot);
  if (hole) vomitory(b, st, hole, BL.y0 + (hole.d0 - BL.d0) * sl, sl);
  return y1;
}
function bleacherSide(c: Ctx, s: Station, d0: number, d1: number, hint: P2, surf: Surf = lit(CONC_DK, 0.2)) {
  const A = s(d0), B = s(d1), l = dist(A, B), y = (d: number) => lerp(BL.y0, BL.y1, (d - BL.d0) / (BL.d1 - BL.d0));
  c.b.set(surf); sidePoly(c.b, A, norm(sub(B, A)), [[0, c.bot], [l, c.bot], [l, y(d1) + 0.8], [0, y(d0) + 0.8]], hint);
}

function outfield(c: Ctx) {
  const { b, L, bot } = c;
  b.glowTint = 1;
  const inward = mul(L.lfOut, -1);
  // ---- left-field bleachers
  const s0 = 3, s1 = L.lfLen, N = 5;
  const lst = (s: number): Station => (d) => L.L(s, d);
  for (let k = 0; k < 3; k++) b.chunk('bleachers' + k, { hp: 200, surface: 'concrete', color: 0x6a706a });
  for (let i = 0; i < N; i++) {
    b.chunk('bleachers' + Math.min(2, Math.floor((i * 3) / N)));
    const a = lerp(s0, s1, i / N), e = lerp(s0, s1, (i + 1) / N);
    const st = strip(lst(a), lst(e), BL.d1, L.lfOut);
    outfieldWall(b, L.L(a, 0), L.L(e, 0), BL.y0, inward, i * 2);
    bleacher(c, st, i);
    if (i === 0) bleacherSide(c, lst(a), 0, BL.d1, mul(L.lfDir, -1));
  }
  // gap filler between grandstand end and bleachers
  b.chunk('bleachers0');
  outfieldWall(b, L.stations[L.idx.end](0), L.L(s0, 0), BL.y0, inward, 1);

  // ---- fan lot deck behind the bleachers
  b.chunk('fanLot', { hp: 300, surface: 'concrete', color: 0x8a5a4a, supports: ['bottle', 'glove'] });
  const lotBack = 48, lotA = 2, lotB = L.lfLen + 16;
  const lot: P2[] = [L.L(lotA, BL.d1), L.L(L.lfLen, BL.d1), L.C(0, 24), L.L(lotB, 30), L.L(lotB, lotBack), L.L(lotA, lotBack)];
  b.set(S('paving', 0x94705e, { glow: 0.35, wear: 0.7 })); b.cap(lot, LOT);
  b.solidPoly(lot, bot, LOT);
  const lotC = L.L(30, 35);
  const outer: P2[] = [L.L(lotB, 30), L.L(lotB, lotBack), L.L(lotA, lotBack), L.L(lotA, BL.d1)];
  for (let i = 0; i < outer.length - 1; i++) {
    const p = outer[i], q = outer[i + 1];
    edgeTo(b, p, q, 0, sub(lerp2(p, q, 0.5), lotC), (l) => {
      lowArcade(b, l, LOT, bot, i);
      rail(b, [0, LOT, -0.2], [l, LOT, -0.2], 1.1);
    });
  }
  b.set(lit(CONC_DK, 0.2)); wall(b, L.C(0, 24), L.L(lotB, 30), bot, LOT, L.cfDir);
  rail(b, v3(L.L(s0, BL.d1 + 0.2), LOT), v3(L.L(L.lfLen, BL.d1 + 0.2), LOT), 1.0);
  // miniature diamond on the lot
  const mini = L.L(12, 38);
  b.at(mini[0], LOT, mini[1], faceRot(L.lfOut), () => {
    b.set(lit(CONC, 0.3)); b.box(0, 0, 0, 15, 0.3, 15);
    b.push(); b.move(0, 0.32, -5.5);
    b.set({ kind: 'field', tex: 'grass', color: 0xd8e0d8, glow: 0.5 });
    const k = 5.5;
    b.quad([-7, 0, 12.5], [7, 0, 12.5], [7, 0, -1.5], [-7, 0, -1.5], [[7 * k, 12.5 * k], [-7 * k, 12.5 * k], [-7 * k, -1.5 * k], [7 * k, -1.5 * k]]);
    b.pop();
    if (!b.lo) { rail(b, [-7.5, 0.3, 7.5], [7.5, 0.3, 7.5], 1.2, STEEL, CUT.mesh); rail(b, [-7.5, 0.3, -7.5], [-7.5, 0.3, 7.5], 1.2, STEEL, CUT.mesh); }
  });
  // concession kiosks
  for (let k = 0; k < 4; k++) {
    const p = L.L(26 + k * 13, lotBack - 3);
    b.at(p[0], LOT, p[1], faceRot(inward), () => kiosk(b, k));
  }
  for (let k = 0; k < 6; k++) { const p = L.L(6 + k * 13, lotBack - 0.5); pennant(b, p[0], LOT, p[1], 9, 3, k % 3 === 0 ? 0 : 1); }

  // bottle and glove
  const bp = L.L(42, 34);
  b.chunk('bottle', { hp: 120, surface: 'metal', color: 0x3f6e62 });
  b.at(bp[0], LOT, bp[1], faceRot(inward) + 0.12, () => bottle(b));
  const gp = L.L(66, 34);
  b.chunk('glove', { hp: 100, surface: 'wood', color: 0x8a4a26 });
  b.at(gp[0], LOT + 2.5, gp[1], faceRot(norm(sub(L.home, gp))), () => glove(b));
  b.chunk('fanLot');
  b.at(gp[0], LOT, gp[1], faceRot(norm(sub(L.home, gp))), () => { b.set(lit(BRICK, 0.4)); b.box(0, 0, -1, 10, 2.6, 7); b.set(lit(STONE, 0.4)); b.box(0, 2.4, -1, 10.4, 0.3, 7.4); b.solid(0, -1, 10, 7, 0, 2.6); });

  // ---- centre field
  const cfIn = mul(L.cfOut, -1), CD = 24;
  const cst = (s: number): Station => (d) => L.C(s, d);
  const bis = norm(add(L.lfOut, L.cfOut));
  const cornerSt: Station = (d) => add(L.cf, bis, d / dot(bis, L.cfOut));
  const e0 = 19, e1 = 39;
  b.chunk('cfLeft', { hp: 200, surface: 'concrete', color: 0x6a706a });
  {
    // wedge between the two bleacher runs
    const w0 = strip(lst(L.lfLen), cornerSt, BL.d1, bis);
    tier(b, w0, 1.5, BL.y0 + 0.35, BL.d1, BL.y1, { ...BENCH, rails: false, aisle: false });
    stripRamp(b, w0, 2, BL.y0 + 0.5, BL.d1, BL.y1, bot);
    const w1 = strip(cornerSt, cst(9), BL.d1, L.cfOut), w2 = strip(cst(9), cst(e0), BL.d1, L.cfOut);
    bleacher(c, w1, 0); bleacher(c, w2, 1);
    outfieldWall(b, L.C(0, 0), L.C(e0, 0), BL.y0, cfIn, 3);
    b.set(lit(CONC, 0.3)); b.cap([L.L(L.lfLen, BL.d1), cornerSt(BL.d1), L.C(e0, BL.d1), L.C(e0, CD + 6), L.C(0, 24)], LOT);
    b.solidPoly([cornerSt(BL.d1), L.C(e0, BL.d1), L.C(e0, CD + 6), L.C(0, 24)], bot, LOT);
    bleacherSide(c, cst(e0), 0, BL.d1, L.cfDir);
    edgeTo(b, L.C(0, 24), L.C(e0, CD + 6), 0, L.cfOut, (l) => lowArcade(b, l, LOT, bot, 2));
  }
  // batter's eye
  b.chunk('battersEye', { hp: 200, surface: 'concrete', color: 0x2a3a32, supports: ['scoreboard'] });
  {
    const eye = S('paint', 0x22302a, { glow: 0.25, rough: 0.9, wear: 0.65 });
    const m = L.C((e0 + e1) / 2, 0);
    b.at(m[0], 0, m[1], faceRot(cfIn), () => {
      const w = (e1 - e0) / 2;
      b.set(lit(PAD, 0.5)); b.aabb(-w, -1, -0.6, w, 3.2, 0, 'b');
      if (!b.lo) { b.set(S('paint', 0xe0e0d8, { glow: 0.6 })); text3d(b, '391', 0, 1.2, 0, 0.9, { depth: 0.04 }); }
      b.set(eye);
      b.aabb(-w, bot, -30, w, 4.5, -0.6, 'b');
      b.aabb(-w + 1, 4.5, -30, w - 1, 9, -7, 'b');
      b.aabb(-w + 2, 9, -30, w - 2, 13, -13, 'b');
      if (!b.lo) {
        // louvred screen panels
        b.set(S('paint', 0x18221e, { glow: 0.2, rough: 0.9 }));
        const st = b.hi ? 0.6 : 1.2;
        for (const [hw2, ya, yb, z] of [[w, 0, 4.5, -0.6], [w - 1, 4.5, 9, -7], [w - 2, 9, 13, -13]]) {
          for (let y = Math.max(ya, 3.2) + 0.3; y < yb - 0.2; y += st) b.quad([-hw2, y, z + 0.15], [hw2, y, z + 0.15], [hw2, y + st * 0.6, z], [-hw2, y + st * 0.6, z]);
          b.set(lit(STEEL, 0.2)); b.aabb(-hw2, yb - 0.1, z - 0.2, hw2, yb + 0.1, z + 0.2, 'kb');
          b.set(S('paint', 0x18221e, { glow: 0.2, rough: 0.9 }));
        }
      }
      b.solid(0, -15, w * 2, 30, bot, 4.5); b.solid(0, -18.5, w * 2 - 2, 23, 4.5, 9); b.solid(0, -21.5, w * 2 - 4, 17, 9, 13);
    });
  }
  b.chunk('cfRight', { hp: 200, surface: 'concrete', color: 0x6a706a });
  {
    const cut = (d: number) => cross2(L.C(0, d), L.cfDir, L.K(0, 8.6), L.coveDir);
    const cutSt: Station = (d) => cut(d);
    const sm = (e1 + L.cfLen) / 2;
    bleacher(c, strip(cst(e1), cst(sm), BL.d1, L.cfOut), 1);
    bleacher(c, strip(cst(sm), cutSt, BL.d1, L.cfOut), 2);
    outfieldWall(b, L.C(e1, 0), L.C(L.cfLen, 0), BL.y0, cfIn, 1);
    bleacherSide(c, cst(e1), 0, BL.d1, mul(L.cfDir, -1));
    bleacherSide(c, cutSt, 0, BL.d1, mul(L.coveIn, -1), lit(BRICK, 0.3));
    const deck = [L.C(e1, BL.d1), cut(BL.d1), cut(CD + 6), L.C(e1, CD + 6)];
    b.set(lit(CONC, 0.3)); b.cap(deck, LOT); b.solidPoly(deck, bot, LOT);
    edgeTo(b, L.C(e1, CD + 6), cut(CD + 6), 0, L.cfOut, (l) => { lowArcade(b, l, LOT, bot, 4); rail(b, [0, LOT, -0.2], [l, LOT, -0.2]); });
    b.set(lit(BRICK, 0.3)); wall(b, cut(BL.d1), cut(CD + 6), bot, LOT, mul(L.coveIn, -1));
  }
  b.chunk('scoreboard', { hp: 180, surface: 'metal', color: 0x2c3834 });
  const sb = L.C((e0 + e1) / 2 - 2, 27);
  b.at(sb[0], 0, sb[1], faceRot(norm(sub(L.home, sb))), () => scoreboard(b, 10));
}

function kiosk(b: Builder, k: number) {
  b.set(lit(S('paint', 0x2e4a3e), 0.35)); b.box(0, 0, 0, 6, 3, 3.5);
  b.set(lit(S('paint', [0xa84a2a, 0x2a3a5a, 0x8a7a5a, 0x6a2a2a][k % 4]), 0.4));
  b.taper(0, 3, 0.3, 7, 4.8, 5, 2.5, 1.2);
  if (!b.lo) { pane(b, -2.4, 1.1, 2.4, 2.6, 1.77, 3); b.set(lit(CONC, 0.3)); b.box(0, 1.0, 1.9, 5.2, 0.1, 0.4, ''); ad(b, k, -2, 3.05, 2, 4.05, 2.75, 0.5); }
  b.solid(0, 0, 6, 3.5, 0, 3.6);
}

/** Single-storey brick arcade wall under the outfield decks. */
function lowArcade(b: Builder, len: number, h: number, bot: number, seed: number) {
  const W = { ...BRICK, glow: 0.2 };
  b.set(STONE); b.panel(0, bot, len, 0);
  const n = Math.max(1, Math.round(len / 7)), bw = len / n;
  if (b.lo || len < 5) {
    if (len < 5) { b.set(W); b.panel(0, 0, len, h); return; }
    b.set(facade('brick', W.color!, 'arcade', seed, { glow: 0.2 })); b.panel(0, 0, len, h, 0, [[0, 0], [n * 7, 0], [n * 7, 9], [0, 9]]);
    return;
  }
  const ow = bw * 0.62, rise = ow * 0.35, ys = h - 2.2 - rise;
  for (let i = 0; i < n; i++) {
    const xa = i * bw, cx = xa + bw / 2, x0 = cx - ow / 2, x1 = cx + ow / 2, d = 1.2;
    b.set(W);
    b.panel(xa, 0, x0, h); b.panel(x1, 0, xa + bw, h);
    archHead(b, x0, x1, ys, h, rise, d);
    b.quad([x0, 0, 0], [x0, 0, -d], [x0, ys, -d], [x0, ys, 0], undefined, [0.9, 0.55, 0.5, 0.85]);
    b.quad([x1, 0, -d], [x1, 0, 0], [x1, ys, 0], [x1, ys, -d], undefined, [0.55, 0.9, 0.85, 0.5]);
    b.set({ kind: 'window', aux: (3 << 6) | ((i * 7 + seed * 13) & 63), ao: 0.7 }); archFill(b, x0, x1, 0, ys, rise, -d);
    b.set(STEEL);
    b.aabb(x0, 3.2, -d, x1, 3.6, -d + 0.12, 'k');
    if (b.hi) for (let k = 1; k < 4; k++) { const x = x0 + (ow * k) / 4; b.aabb(x - 0.06, 0, -d, x + 0.06, ys + rise * 0.7, -d + 0.1, 'kbt'); }
    b.set(BRICK_DK); archBand(b, x0, x1, ys, rise, 0.4, 0.1);
  }
  b.set(STONE); b.sweep([[0, 0], [len, 0]], h - 0.7, cornice(0.4, 0.7, b.lod), false);
}

// ---------------------------------------------------------------- right-field arcade and cove
function arcadeWall(c: Ctx) {
  const { b, L, bot } = c;
  const H = 7.3;
  const kS = (p: P2) => dot(sub(p, L.cove0), L.coveDir);
  const sPole = kS(L.rfPole), sEnd = kS(L.rcf), sFar = sEnd + 36;
  const front = 8.6, backD = 0.5;
  const sea = mul(L.coveIn, -1);
  const stone = S('concrete', 0xb0a898, { wear: 0.7, glow: 0.18 });

  // field-facing brick wall
  b.glowTint = 1;
  const A = L.rfPole, B = L.rcf, dir = norm(sub(B, A)), len = dist(A, B);
  const toField: P2 = perp(dir)[1] < 0 ? perp(dir) : mul(perp(dir), -1);
  const segs: [number, number, string][] = [[0, len / 2, 'arcade0'], [len / 2, len, 'arcade1']];
  const wallS = lit(BRICK, 0.35);
  segs.forEach(([t0, t1, name], si) => {
    b.chunk(name, { hp: 220, surface: 'brick', color: 0x8a4a3a });
    b.glowTint = 1;
    const p = add(A, dir, t0), q = add(A, dir, t1);
    edgeTo(b, p, q, 0, toField, (l) => {
      const n = Math.round(l / 6.4), bw = l / n, ow = bw * 0.66, rise = ow * 0.3, ys = 4.6;
      for (let i = 0; i < n; i++) {
        const xa = i * bw, cx = xa + bw / 2, x0 = cx - ow / 2, x1 = cx + ow / 2, d = b.lo ? 0 : 1.6;
        b.set(wallS);
        if (b.lo) { b.panel(xa, -1, xa + bw, H); b.set(lit(DARK, 0.3)); archFill(b, x0, x1, 0, ys, rise, 0.05, false); continue; }
        b.panel(xa, -1, x0, H); b.panel(x1, -1, xa + bw, H);
        archHead(b, x0, x1, ys, H, rise, d);
        b.quad([x0, 0, 0], [x0, 0, -d], [x0, ys, -d], [x0, ys, 0], undefined, [0.9, 0.5, 0.45, 0.85]);
        b.quad([x1, 0, -d], [x1, 0, 0], [x1, ys, 0], [x1, ys, -d], undefined, [0.5, 0.9, 0.85, 0.45]);
        b.set(lit(S('concrete', 0x4a4a46), 0.5, 0.6)); archFill(b, x0, x1, 0, ys, rise, -d, false);
        b.set(lit(CONC_DK, 0.4, 0.6)); b.floor(x0, -d, x1, 0, 0.03);
        b.set({ ...STEEL, kind: 'cutout', aux: CUT.grid, glow: 0.4 }); b.panel(x0, 0, x1, ys + rise * 0.8, -0.5, [[0, 0], [ow, 0], [ow, ys + rise], [0, ys + rise]]);
        b.set(lit(PAD, 0.45)); b.aabb(x0, 0, -0.6, x1, 1.0, -0.4, 'b');
        b.set(lit(STONE, 0.25)); archBand(b, x0, x1, ys, rise, 0.35, 0.1);
        if (b.hi) { b.set(lamp(0xffd8a8, 1)); b.box(cx, ys + 0.3, -1.1, 0.8, 0.15, 0.3, ''); }
        if ((i + si) % 3 === 1) ad(b, i + si, cx - 1.8, 6.05, cx + 1.8, 6.95, 0.04, 0.6);
      }
      b.set(lit(STONE, 0.25)); b.aabb(0, H - 0.25, -0.4, l, H + 0.05, 0.15, 'k');
      if (si === 0 && !b.lo) { b.set(S('paint', 0xe8e4d8, { glow: 0.6 })); text3d(b, '309', l - 0.9, 2.5, 0, 0.6, { depth: 0.03 }); }
    });
    // deck on top
    const k0 = kS(p), k1 = kS(q);
    const deck = [p, q, L.K(k1, backD), L.K(k0, backD)];
    b.set(lit(CONC, 0.35)); b.cap(deck, H);
    ramp(b, p, q, L.K(k0, backD), L.K(k1, backD), H, H, bot);
    // a few rows of seats on the deck
    const st = strip((d) => L.K(k0 + 1, front - 1 - d), (d) => L.K(k1 - 1, front - 1 - d), 5, sea);
    tier(b, st, 0, H + 0.2, 3.6, H + 1.4, { seat: seats(0.45), riser: RISER, row: 0.9, rails: false });
    b.set(lit(CONC_DK, 0.3)); riser(b, st, 3.6, H, H + 1.4, false); riser(b, st, 0, H, H + 0.2);
    stripRamp(b, st, 0, H + 0.2, 3.6, H + 1.4, H - 0.5);
    rail(b, v3(add(p, toField, -0.3), H), v3(add(q, toField, -0.3), H), 1.0);
    for (let k = 0; k < 2; k++) { const f = L.K(lerp(k0, k1, (k + 0.5) / 2), backD + 0.6); pennant(b, f[0], H, f[1], 10, 3, k === 1 ? 0 : 1); }
  });
  // close the gap between the grandstand end and the pole
  b.chunk('arcade0');
  const g0 = L.stations[0](0);
  b.set(wallS); wall(b, g0, A, -1, H, toField); wall(b, g0, A, -1, H, mul(toField, -1));
  b.set(lit(CONC, 0.35)); b.cap([g0, A, L.K(sPole, backD), L.K(kS(g0), backD), L.stations[0](6)], H);

  // cove-facing arcade, running the length of the waterfront
  b.glowTint = 0;
  const runs: [number, number, string, number][] = [[-6, 30, 'portwalk0', 0], [30, sPole, 'portwalk1', 0], [sPole, (sPole + sEnd) / 2, 'arcade0', 1], [(sPole + sEnd) / 2, sEnd, 'arcade1', 1], [sEnd, sFar, 'portwalk2', 0]];
  runs.forEach(([k0, k1, name, shared], ri) => {
    b.chunk(name, { hp: 200, surface: 'concrete', color: 0xa89e8c });
    edgeTo(b, L.K(k0, backD), L.K(k1, backD), 0, sea, (l) => {
      const n = Math.max(1, Math.round(l / 7.5)), bw = l / n, ow = bw * 0.74, rise = 1.3, ys = 4.4;
      b.set(stone); b.panel(0, bot, l, 0);
      if (b.lo) { b.set(facade('concrete', 0xb8ae9c, 'arcade', ri, { glow: 0.18 })); b.panel(0, 0, l, H, 0, [[0, 0], [n * 7, 0], [n * 7, 9], [0, 9]]); }
      else for (let i = 0; i < n; i++) {
        const xa = i * bw, cx = xa + bw / 2, x0 = cx - ow / 2, x1 = cx + ow / 2, d = 1.4;
        b.set(stone);
        b.panel(xa, 0, x0, H); b.panel(x1, 0, xa + bw, H);
        archHead(b, x0, x1, ys, H, rise, d);
        b.quad([x0, 0, 0], [x0, 0, -d], [x0, ys, -d], [x0, ys, 0], undefined, [0.9, 0.55, 0.5, 0.85]);
        b.quad([x1, 0, -d], [x1, 0, 0], [x1, ys, 0], [x1, ys, -d], undefined, [0.55, 0.9, 0.85, 0.5]);
        b.set({ kind: 'window', aux: ((i % 2 ? 3 : 2) << 6) | ((i * 11 + ri * 5) & 63), ao: 0.7 }); archFill(b, x0, x1, 0, ys, rise, -d);
        b.set(STEEL);
        b.aabb(x0, 3.0, -d, x1, 3.3, -d + 0.12, 'k');
        if (b.hi) {
          for (let k = 1; k < 4; k++) { const x = x0 + (ow * k) / 4; b.aabb(x - 0.06, 0, -d, x + 0.06, ys + rise * 0.7, -d + 0.1, 'kbt'); }
          // awning
          b.set(S('paint', 0x2c3a36, { wear: 0.6 }));
          b.quad([x0, ys - 0.6, 1.3], [x1, ys - 0.6, 1.3], [x1, ys + 0.2, 0], [x0, ys + 0.2, 0]);
          b.quad([x1, ys - 0.6, 1.3], [x0, ys - 0.6, 1.3], [x0, ys + 0.2, 0], [x1, ys + 0.2, 0]);
          b.set(lamp(0xffc890, 1.2)); b.box(xa + 0.05, 3.4, 0.15, 0.25, 0.6, 0.25, 'k');
        }
        b.set(S('concrete', 0x9c9484, { wear: 0.7, glow: 0.18 })); archBand(b, x0, x1, ys, rise, 0.4, 0.12);
      }
      b.set(stone); b.aabb(0, H - 0.4, -0.3, l, H + 0.1, 0.25, 'k');
      rail(b, [0, H, -0.2], [l, H, -0.2], 1.1);
      if (ri % 2 === 0) b.light(l / 2, 4, 2, 0xffc890, { glare: 2 });
    });
    if (!shared) {
      const dep = ri === 4 ? front : ri === 0 ? 5 : 6;
      const deck = [L.K(k0, backD), L.K(k1, backD), L.K(k1, dep), L.K(k0, dep)];
      b.set(CONC); b.cap(deck, H);
      b.set(stone);
      wall(b, deck[2], deck[3], bot, H, L.coveIn); wall(b, deck[0], deck[3], bot, H, mul(L.coveDir, -1)); wall(b, deck[1], deck[2], bot, H, L.coveDir);
      ramp(b, deck[0], deck[1], deck[3], deck[2], H, H, bot);
      rail(b, v3(deck[3], H), v3(deck[2], H), 1.1);
      if (ri === 4) for (let k = 0; k < 3; k++) { const f = L.K(lerp(k0, k1, (k + 0.5) / 3), 2); pennant(b, f[0], H, f[1], 10, 3, k % 2); }
    }
  });
  // short bay-side clock tower at the far end
  b.chunk('bayTower', { hp: 120, surface: 'brick', color: 0x8a4a3a });
  const tp = L.K(sFar + 3, 5);
  b.at(tp[0], 0, tp[1], faceRot(sea), () => {
    b.set(BRICK); b.box(0, bot, 0, 6, 11 - bot, 6);
    b.set(STONE); b.box(0, 10.6, 0, 6.6, 0.6, 6.6, '');
    b.set(S('metal', 0x3e4a48, { glow: 0.1 })); b.taper(0, 11.2, 0, 6.4, 6.4, 0.3, 0.3, 3.1);
    for (let f = 0; f < 4; f++) b.at(0, 0, 0, (f * Math.PI) / 2, () => {
      if (b.lo) decal(b, 'clock', -1.3, 7.6, 1.3, 10.2, 3.05, { aux: 3, glow: 0.8 });
      else {
        clock(b, 0, 8.9, 3.02, 1.3, false, STONE);
        // recessed window framed by projecting brick
        pane(b, -1.2, 1, 1.2, 5.5, 3.03, 2, 0.65);
        b.set(BRICK);
        b.aabb(-3, 0, 3, -1.2, 6.6, 3.5, 'kb'); b.aabb(1.2, 0, 3, 3, 6.6, 3.5, 'kb');
        b.aabb(-1.2, 0, 3, 1.2, 1, 3.5, 'kb'); b.aabb(-1.2, 5.5, 3, 1.2, 6.6, 3.5, 'k');
        b.set(STONE); b.aabb(-3, 6.6, 3, 3, 7, 3.6, 'k');
      }
    });
    b.solid(0, 0, 6, 6, bot, 11.2);
  });

  // promenade and seawall, carried out to where the ground drops into the cove
  b.chunk('root');
  const p0 = -14, p1 = sFar + 10;
  const shore = (s: number) => {
    for (let k = 6; k <= 28; k += 1) if (c.g(L.K(s, -k)) < -3.6) return k + 1.5;
    return 9;
  };
  const NS = 12, edge: number[] = [];
  for (let i = 0; i <= NS; i++) edge.push(shore(lerp(p0, p1, i / NS)));
  const found = edge.filter((k) => k !== 9);
  const mean = found.length ? found.reduce((a, k) => a + k, 0) / found.length : 9;
  const E = edge.map((_, i) => {
    let t = 0, n = 0;
    for (let j = Math.max(0, i - 2); j <= Math.min(NS, i + 2); j++) { t += edge[j] === 9 ? mean : edge[j]; n++; }
    return clamp(Math.max(lerp(t / n, mean, 0.6), edge[i] === 9 ? 0 : edge[i] - 1), 7, 30);
  });
  const eAt = (s: number) => { const f = clamp(((s - p0) / (p1 - p0)) * NS, 0, NS - 1e-6), i = Math.floor(f); return lerp(E[i], E[i + 1], f - i); };
  const py = -0.05;
  const seawall = S('worn', 0x6e6a62, { wear: 0.8 });
  const railS = S('metal', 0x9a9c96, { wear: 0.6 });
  for (let i = 0; i < NS; i++) {
    const sa = lerp(p0, p1, i / NS), sb = lerp(p0, p1, (i + 1) / NS);
    const A = L.K(sa, backD + 1), B = L.K(sb, backD + 1), C = L.K(sb, -E[i + 1]), Dd = L.K(sa, -E[i]);
    b.set(PAVE); q4(b, v3(A, py), v3(B, py), v3(C, py), v3(Dd, py), UP);
    b.set(seawall); wall(b, Dd, C, bot - 4, py, sea, undefined, [0.5, 0.5, 1, 1]);
    if (i === 0) wall(b, A, Dd, bot - 4, py, mul(L.coveDir, -1));
    if (i === NS - 1) wall(b, B, C, bot - 4, py, L.coveDir);
    ramp(b, A, B, Dd, C, py, py, bot - 4);
    if (!b.lo) {
      b.set(lit(CONC, 0.1)); wall(b, Dd, C, py, py + 0.3, sea);
      const a2 = L.K(sa, -E[i] + 0.4), b2 = L.K(sb, -E[i + 1] + 0.4);
      q4(b, v3(Dd, py + 0.3), v3(C, py + 0.3), v3(b2, py + 0.3), v3(a2, py + 0.3), UP);
      wall(b, a2, b2, py, py + 0.3, L.coveIn);
      rail(b, v3(L.K(sa, -E[i] + 0.2), py + 0.3), v3(L.K(sb, -E[i + 1] + 0.2), py + 0.3), 0.9, railS);
    }
  }
  if (b.hi) {
    // brick banding across the paving and benches facing the water
    b.set(S('paving', 0x8a7064, { wear: 0.75 }));
    for (let i = 0; i < NS; i++) {
      const sa = lerp(p0, p1, i / NS), sb = lerp(p0, p1, (i + 1) / NS), y = py + 0.02;
      q4(b, v3(L.K(sa, -E[i] + 3.5), y), v3(L.K(sb, -E[i + 1] + 3.5), y), v3(L.K(sb, -E[i + 1] + 0.4), y), v3(L.K(sa, -E[i] + 0.4), y), UP);
    }
    for (let s = p0 + 12; s < p1 - 4; s += 16) {
      const q = L.K(s, -eAt(s) + 2.2);
      b.at(q[0], py, q[1], faceRot(sea), () => {
        b.set(S('wood', 0x7a5c44, { wear: 0.7 })); b.box(0, 0.42, 0, 2.2, 0.08, 0.5, ''); b.box(0, 0.6, -0.25, 2.2, 0.35, 0.06, '');
        b.set(STEEL); for (const x of [-0.9, 0.9]) b.box(x, 0, 0, 0.08, 0.45, 0.5);
      });
    }
  }
  if (!b.lo) for (let s = -10; s < sFar + 8; s += 16) {
    const p = L.K(s, -eAt(s) + 1.2);
    b.set(STEEL); b.cyl(p[0], 0, p[1], 0.1, 4.5, 6, 0.07);
    b.set(lamp(0xffd0a0, 1.4)); b.sphere(p[0], 4.7, p[1], 0.28, 8);
  }
  for (let s = -10; s < sFar + 8; s += 32) { const p = L.K(s, -eAt(s) + 1.2); b.light(p[0], 4.7, p[1], 0xffc890, { glare: 1.8, intensity: s === 86 ? 25 : 0, range: 25 }); }
}

function foulPoles(c: Ctx) {
  const { b, L } = c;
  b.glowTint = 1;
  for (const [name, p, s, h] of [['poleL', L.lfPole, -1, 26], ['poleR', L.rfPole, 1, 28]] as [string, P2, number, number][]) {
    b.chunk(name, { hp: 40, surface: 'metal', color: 0xd8b030 });
    const d = norm(sub(p, L.home)), fair = mul(perp(d), -s);
    const q = add(p, d, 0.4);
    b.set(YELLOW); b.cyl(q[0], -0.5, q[1], 0.22, h, b.q(10, 6, 4), 0.16);
    const e = add(q, fair, 1.1);
    if (b.lo) { wall(b, q, e, 4, h - 1, d); wall(b, q, e, 4, h - 1, mul(d, -1)); }
    else {
      b.beam(v3(e, 4), v3(e, h - 1), 0.08);
      for (let y = 4; y <= h - 1; y += 3) b.beam(v3(q, y), v3(e, y), 0.06);
      b.set({ ...YELLOW, kind: 'cutout', aux: CUT.grid });
      b.quad(v3(q, 4), v3(e, 4), v3(e, h - 1), v3(q, h - 1), [[0, 0], [3, 0], [3, (h - 5) * 3], [0, (h - 5) * 3]]);
    }
    b.solidCyl(q[0], q[1], 0.4, -0.5, h, { walk: false });
  }
}

export const oraclePark: LandmarkDef = {
  id: 'oraclePark', lod: [350, 1600], fragility: 0.8,
  exclude: [[-20, 10, 60]],
  views: [
    { name: 'cove', eye: [120, 80, 165], at: [-15, 10, 5], fov: 52 },
    { name: 'home', eye: [-92, 30, 31], at: [40, 8, 18], fov: 62 },
    { name: 'gate', eye: [-176, 8, 66], at: [-123, 15, 46], fov: 60 },
    { name: 'outfield', eye: [-15, 24, 40], at: [65, 16, -25], fov: 62 },
  ],
  build(b: Builder, geo: Geo) {
    const L = layout(geo);
    // seat the park on the terrain
    const samples: number[] = [];
    for (let x = -60; x <= 60; x += 15) for (let y = -10; y <= 110; y += 15) { const p = L.F(x, y); if (Math.abs(x) <= y + 15) samples.push(b.ground(p[0], p[1])); }
    const Y = Math.max(...samples) + 0.2;
    let lo = Math.min(...samples);
    for (const p of toPts(geo.ring)) lo = Math.min(lo, b.ground(p[0], p[1]));
    const bot = Math.max(lo - Y, -12) - 5;
    b.push(); b.move(0, Y, 0);
    b.wear = 0.6;
    const c: Ctx = { b, L, bot, g: (p) => b.ground(p[0], p[1]) - Y };

    // field outline: along the grandstand front, then round the outfield walls
    const outline: P2[] = [];
    for (let i = 0; i <= L.idx.end; i++) {
      const p = L.stations[i](0);
      if (!outline.length || dist(outline[outline.length - 1], p) > 1.5) outline.push(p);
    }
    outline.push(L.L(3, 0), L.cf, L.rcf, L.rfPole);
    // foundation slab under the whole site
    b.chunk('root');
    b.set(S('concrete', 0x7c7870, { wear: 0.6 }));
    b.prism(outline, bot, -0.02, { top: false });
    field(c, outline);
    b.aoBase = Y;
    grandstand(c);
    b.aoRange = 6; b.aoMin = 0.68;
    exterior(c);
    b.aoRange = 0;
    outfield(c);
    arcadeWall(c);
    foulPoles(c);
    b.chunk('root');
    b.pop();
  },
};
