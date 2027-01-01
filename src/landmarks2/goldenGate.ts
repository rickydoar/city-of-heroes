import { L, Mat, ellipse, mat, rect } from './builder';
import { GEO } from './geo';
import { Chunk, Site, barrier, cablePts, cableY, lampPost, road, stations, strip, sweep, wall } from './kit';
import { bent, decoPylon, railing, slab, truss, xbrace } from './parts';
import { Frame, Path, V2, V3, lerp, polyLen, profile, smooth, unflat } from './path';
import { LIFT, apron, clearTower, pairAt, snapEnd } from './roads';

// International Orange, weathered. Albedo kept below the paint chip value.
const ORANGE = mat(L.Rivet, 0x96432f);
const ORANGE_P = mat(L.Paint, 0x96432f);
const ORANGE_D = mat(L.Rivet, 0x82392a);
const CABLE = mat(L.Cable, 0x92412e);
const ROPE = mat(L.Paint, 0x7c3a2b);
const CONC = mat(L.Concrete, 0x8c877e);
const CONC_D = mat(L.Concrete, 0x8a857b);
const WALK = mat(L.Walk, 0x8f8b84);
const ASPH = mat(L.Asphalt, 0x4a4a4a);
const ZINC = mat(L.Paint, 0x8d8f8c);

const HALF = 13.72; // 90 ft between cables
const ROAD = 9.45; // 62 ft between curbs
const DEPTH = 7.62; // 25 ft truss
const PANEL = 7.62;
const TOP = 227.4;

export function buildGoldenGate(site: Site) {
  const G = GEO.gg, F = Frame.between(G.a, G.b), Lm = F.len, sea = site.sea;
  const S1 = -340, S2 = -452, N1 = Lm + 341, N2 = Lm + 442;
  // Both ends stop between the two carriageways of the approach highway.
  let south = unflat(G.south), north = unflat(G.north).filter((p) => F.t(p[0], p[1]) < 2045);
  const head = (a: V2, b: V2): V2 => { const f = Frame.between(a, b); return [f.ux, f.uz]; };
  const jA = pairAt(site, south[0], head(south[0], south[3]), 25), jB = pairAt(site, north[north.length - 1], head(north[north.length - 1], north[north.length - 4]), 27);
  south = snapEnd(south, 0, jA); north = snapEnd(north, 1, jB);
  const pts: V2[] = [...south];
  for (let t = -455 + 20; t < 1790; t += 20) pts.push(F.xz(t));
  pts.push(...north);
  const P = new Path(pts, 5, -455 - polyLen(south));
  const gA = jA.y + LIFT, gB = jB.y + LIFT;
  const yT = sea + 72.5, yC = sea + 76.5;
  P.setHeights(profile([[P.t0, gA], [S1, sea + 66], [0, yT], [Lm / 2, yC], [Lm, yT], [N1, sea + 68], [P.t1, gB]]));
  P.fitGround(site.ground, ROAD, 300, 300, 0.6, LIFT);
  P.settle(0, site.ground, ROAD); P.settle(1, site.ground, ROAD);
  const Y = (t: number) => P.y(t);

  // ---- towers ----
  for (const t of [0, Lm]) { tower(site, F, t, Y(t), t === 0); clearTower(site, F, t); }

  // ---- cables ----
  const saddle = sea + TOP - 3.2, low = Y(Lm / 2) + 3.4;
  const main = cableY(0, saddle, Lm, saddle, saddle - low);
  const k = (saddle - low) / (Lm * Lm); // same curvature in the side spans
  const yS = Y(S1) + 9, yN = Y(N1) + 9;
  const cs = cableY(S1, yS, 0, saddle, k * S1 * S1), cn = cableY(Lm, saddle, N1, yN, k * 341 * 341);
  const cy = (t: number) => (t < 0 ? cs(t) : t > Lm ? cn(t) : main(t));
  const spans: [number, number, number][] = [[S1, 0, 24], [0, Lm, 84], [Lm, N1, 24]];
  for (const [a, b, n] of spans) {
    const c = site.chunk(500, 2500);
    for (const sd of [-1, 1]) c.all((g, lod) => { g.solid = true; g.use(CABLE); g.glow = 0.12; g.glowId = 5; g.tube(cablePts(F, a, b, sd * HALF, cy, lod === 2 ? n / 3 : lod ? n / 1.5 : n), 0.46 + lod * 0.12, [12, 8, 5][lod]); g.glow = 0; });
    if (site.detail > 0) for (const sd of [-1, 1]) for (let i = 0; i < n; i++) {
      const ta = lerp(a, b, i / n), tb = lerp(a, b, (i + 1) / n);
      for (const o of [-0.55, 0.55]) c.w.add(F.at(ta, sd * HALF + o, cy(ta) + 1.05), F.at(tb, sd * HALF + o, cy(tb) + 1.05), 0.02, ROPE);
    }
  }
  // backstays into the anchorages
  const back = site.chunk(500, 2500);
  for (const sd of [-1, 1]) back.all((g, lod) => {
    g.solid = true; g.use(CABLE);
    g.tube([F.at(S1, sd * HALF, yS), F.at(S2 - 12, sd * (HALF + 1.5), Y(S2) - 18)], 0.46 + lod * 0.12, [12, 8, 5][lod]);
    g.tube([F.at(N1, sd * HALF, yN), F.at(N1 + 70, sd * (HALF + 2), Y(N1) - 16)], 0.46 + lod * 0.12, [12, 8, 5][lod]);
  });

  // ---- deck ----
  const segLen = PANEL * 8;
  const cuts = [P.t0, S2, S1, 0, Lm, N1, N2, P.t1];
  const segAt: { t1: number; id: number }[] = [];
  for (let ci = 0; ci < cuts.length - 1; ci++) {
    const a = cuts[ci], b = cuts[ci + 1];
    const suspended = a >= S1 && b <= N1, arch = a === S2;
    const nseg = Math.max(1, Math.round((b - a) / segLen));
    let c = site.chunk(320, 1600);
    for (let i = 0; i < nseg; i++) {
      if (i && i % 4 === 0) c = site.chunk(320, 1600);
      const t0 = lerp(a, b, i / nseg), t1 = lerp(a, b, (i + 1) / nseg);
      const clearance = Y((t0 + t1) / 2) - site.ground(...P.frame((t0 + t1) / 2).xz(0));
      const id = site.segment(P, t0, t1, HALF, ORANGE, clearance > 14 && !(suspended && (Math.abs(t0) < 1 || Math.abs(t1) < 1 || Math.abs(t0 - Lm) < 1 || Math.abs(t1 - Lm) < 1)));
      segAt.push({ t1, id });
      c.setSeg(id);
      deck(site, c, P, t0, t1, suspended || arch ? DEPTH : 6.5);
      if (suspended) {
        const n = Math.round((t1 - t0) / 15.24);
        for (let j = 0; j < n; j++) {
          const t = lerp(t0, t1, (j + 0.5) / n), yc = cy(t), yd = Y(t) + 0.6;
          if (yc - yd < 1.2) continue;
          for (const sd of [-1, 1]) {
            const s = sd * HALF;
            c.w.add(F.at(t, s, yd), F.at(t, s, yc), 0.42, ROPE, 4, 0.1 * (1 - smooth(0, 60, yc - yd)) + 0.03);
            const g = c.g[0];
            g.use(ORANGE_P);
            const sl = (cy(t + 1) - cy(t - 1)) / 2;
            g.tube([F.at(t - 0.7, s, yc - sl * 0.7), F.at(t + 0.7, s, yc + sl * 0.7)], 0.6, 10, true); // cable band
            for (const o of [-0.3, -0.1, 0.1, 0.3]) g.tube([F.at(t + o, s, yd - 0.2), F.at(t + o, s, yd + 0.9)], (q) => (q ? 0.08 : 0.13), 6, true); // sockets
            g.box(F, t - 0.6, t + 0.6, s - 0.5, s + 0.5, yd - 0.5, yd);
            if (site.detail > 0) for (const o of [-0.55, 0.55]) g.beam(F.at(t, s, yc), F.at(t, s + o, yc + 1.05), 0.05, 0.05);
          }
        }
      }
    }
  }
  const segOf = (t: number) => { for (const s of segAt) if (t <= s.t1) return s.id; return 0; };
  // sidewalk bypasses around the tower legs
  const nearTower = (t: number) => Math.min(Math.abs(t), Math.abs(t - Lm));
  site.col.addDeck({
    path: P, left: (t) => (nearTower(t) < 11 ? 21.5 : 13.1), right: (t) => (nearTower(t) < 11 ? 21.5 : 13.1), maxHalf: 22,
    depth: () => DEPTH, rail: 1.3, seg: segOf, lift: (t, s) => (Math.abs(s) > ROAD ? curb(P, t) : 0),
    open: (t) => t < P.t0 + 6 || t > P.t1 - 6,
  });

  // ---- pylons, arch, anchorages, viaduct bents ----
  const sub = site.chunk(600, 2600);
  for (const t of [S1, S2]) {
    const y = Y(t), f = Math.min(site.foot(F, t, 0, 10), sea - 4), top = y + (t === S1 ? 14 : 11);
    sub.all((g, lod) => {
      g.solid = true; g.glowId = 1; g.glowFn = (p) => 0.22 * (1 - smooth(0, y + 10, p[1])) + 0.04;
      for (const sd of [-1, 1]) decoPylon(g, F, t, sd * 17.2, 5.5, 3.0, f, top, CONC, lod, sd);
      g.glowFn = null; g.use(CONC_D);
      g.prism(F, rect(t, 0, 4.5, 15, 0.4), f, y - DEPTH - 0.5);
      if (lod < 2) { g.use(CONC); g.prism(F, rect(t, 0, 5, 15, 0.4), y - DEPTH - 3, y - DEPTH - 0.5, true, true); }
      if (t === S1) for (const sd of [-1, 1]) { g.use(ORANGE_P); g.box(F, t - 2, t + 2, sd * HALF - 0.8, sd * HALF + 0.8, yS - 1.5, yS + 0.8); }
    });
    for (const sd of [-1, 1]) site.solid(F, t - 5.5, t + 5.5, sd * 17.2 - 3, sd * 17.2 + 3, f, top - 6, 'concrete');
    site.solid(F, t - 4.5, t + 4.5, -15, 15, f, y - DEPTH, 'concrete');
  }
  // Fort Point arch
  sub.all((g, lod) => {
    g.solid = true;
    const a = S2 + 5, b = S1 - 5, spring = sea + 14, crown = Y((a + b) / 2) - DEPTH - 9;
    const n = 12, lo = (u: number) => spring + (crown - spring) * (1 - (2 * u - 1) ** 2), hi = (u: number) => lo(u) + lerp(11, 7, 1 - (2 * u - 1) ** 2);
    const T = (i: number) => lerp(a, b, i / n);
    for (const sd of [-1, 1]) {
      const s = sd * (HALF - 0.5);
      for (let i = 0; i < n; i++) {
        const A0 = F.at(T(i), s, lo(i / n)), B0 = F.at(T(i + 1), s, lo((i + 1) / n)), A1 = F.at(T(i), s, hi(i / n)), B1 = F.at(T(i + 1), s, hi((i + 1) / n));
        const out: V3 = [-F.uz, 0, F.ux];
        g.use(ORANGE, 0.9);
        g.beam(A0, B0, 1.8, 2.0); g.beam(A1, B1, 1.6, 1.8);
        const mem = (p: V3, q: V3, w: number) => (lod === 0 ? g.ibeam(p, q, w, w, out) : g.beam(p, q, w, w, out));
        mem(A0, B1, 0.9); if (i > 0) mem(A0, A1, 0.9);
        mem(B1, F.at(T(i + 1), s, Y(T(i + 1)) - DEPTH), 1.1);
        if (lod < 2 && i < n - 1) mem(B1, F.at(T(i), s, Y(T(i)) - DEPTH), 0.6);
        if (sd === 1 && lod < 2) {
          g.use(ORANGE_D, 0.7);
          g.beam(B0, F.at(T(i + 1), -s, lo((i + 1) / n)), 0.7, 0.8);
          g.beam(A0, F.at(T(i + 1), -s, lo((i + 1) / n)), 0.5, 0.5);
          if (lod === 0) g.beam(B1, F.at(T(i + 1), -s, hi((i + 1) / n)), 0.6, 0.6);
        }
      }
    }
  });
  // south anchorage housing
  {
    const t0 = S2 - 60, t1 = S2 - 5, y = Y(S2) - 16, f = sea - 4;
    sub.all((g, lod) => {
      g.solid = true; g.use(CONC);
      g.extrudeS(F, [[t0, f], [t1, f], [t1, y], [t1 - 22, y], [t0, y - 30]], -18, 18);
      if (lod < 2) for (const sd of [-1, 1]) for (let t = t1 - 21; t < t1; t += 7) g.box(F, t, t + 2, sd * 18, sd * 18.8, f, y);
    });
    site.solid(F, t1 - 22, t1, -18, 18, f, y, 'concrete');
  }
  // north anchorage and pylons
  {
    const y = Y(N1), f = Math.min(site.foot(F, N1 + 50, 0, 40), y - 40);
    sub.all((g, lod) => {
      g.solid = true; g.glowId = 1; g.glowFn = (p) => 0.2 * (1 - smooth(y - 30, y + 10, p[1])) + 0.04;
      for (const sd of [-1, 1]) { decoPylon(g, F, N1, sd * 16.4, 4.6, 2.3, f, y + 16, CONC, lod, sd); decoPylon(g, F, N2, sd * 18, 4.6, 2.4, f, Y(N2) + 10, CONC, lod, sd); }
      g.glowFn = null; g.use(CONC);
      g.extrudeS(F, [[N1 - 4, f], [N2 + 4, f], [N2 + 4, Y(N2) - 7], [N1 + 75, y - 12], [N1 + 30, y - 10], [N1 - 4, y - 8.2]], -18, 18);
      for (const sd of [-1, 1]) {
        g.use(CONC); g.extrudeS(F, [[N1 + 55, f], [N2, f], [N2, Y(N2) - 2], [N1 + 68, y - 8], [N1 + 55, y - 18]], sd * 14, sd * 21);
        g.use(ORANGE_P); g.box(F, N1 - 2, N1 + 2, sd * HALF - 0.8, sd * HALF + 0.8, yN - 1.5, yN + 0.8);
        if (lod < 2) { g.use(CONC_D); for (let t = N1 + 8; t < N1 + 55; t += 8) g.box(F, t, t + 2.2, sd * 18, sd * 18.8, f, y - 11); }
      }
    });
    for (const sd of [-1, 1]) { site.solid(F, N1 - 4.6, N1 + 4.6, sd * 16.4 - 2.3, sd * 16.4 + 2.3, f, y + 10, 'concrete'); site.solid(F, N2 - 4.6, N2 + 4.6, sd * 18 - 2.4, sd * 18 + 2.4, f, Y(N2) + 4, 'concrete'); }
    site.solid(F, N1 - 4, N2 + 4, -18, 18, f, y - 12, 'concrete');
  }
  // approach bents and abutments
  const app = site.chunk(500, 2200);
  const bents: number[] = [];
  for (let t = S2 - 50; t > P.t0 + 25; t -= 52) bents.push(t);
  for (let t = N2 + 52; t < P.t1 - 30; t += 54) bents.push(t);
  for (const t of bents) {
    const B = P.frame(t), y1 = Y(t) - 7, y0 = site.ground(B.ox, B.oz);
    if (y1 - y0 < 6) continue;
    app.all((g, lod) => { g.solid = true; bent(g, B, HALF - 1.5, 14, y0, y1, ORANGE, CONC, lod); });
    for (const sd of [-1, 1]) site.solid(B, -8, 8, sd * (HALF - 1.5) - 1, sd * (HALF - 1.5) + 1, y0 - 5, y1);
  }
  for (const [t, d] of [[P.t0, 1], [P.t1, -1]] as V2[]) abutment(app, P, t, d, 14, CONC);
  apron(site, app, P, 0, ROAD + 1, Math.max(ROAD, jA.width / 2), ASPH, 18);
  apron(site, app, P, 1, ROAD + 1, Math.max(ROAD, jB.width / 2), ASPH, 18);
  return P;
}

export function abutment(c: Chunk, P: Path, t: number, d: number, half: number, m: Mat) {
  const ts = stations(Math.min(t, t + d * 40), Math.max(t, t + d * 40), 8);
  c.all((g, lod) => {
    if (lod === 2) return;
    g.solid = true; g.use(m, 0.9);
    wall(g, P, ts, half, -9, half, -0.05, 1); wall(g, P, ts, -half, -9, -half, -0.05, -1);
  });
}

/** Sidewalk curb height, ramping down to the road at both abutments. */
const curb = (P: Path, t: number) => 0.25 * smooth(0, 12, Math.min(t - P.t0, P.t1 - t)) + 0.01;

function deck(site: Site, c: Chunk, P: Path, t0: number, t1: number, depth: number) {
  const fine = stations(t0, t1, 7.62), coarse = stations(t0, t1, 20);
  const h = (t: number) => curb(P, t);
  const endD = (t: number) => Math.min(t - P.t0, P.t1 - t);
  const bot = endD(t0) < 60 || endD(t1) < 60 ? (t: number) => -lerp(1.5, depth, smooth(0, 50, endD(t))) : -depth;
  truss(c, P, t0, t1, { half: HALF, top: -0.55, bot, panel: PANEL, m: ORANGE, chord: [1.2, 1.4], web: 0.8, sway: true, glow: 0.05, glowId: 5 });
  c.all((g, lod) => {
    const ts = lod === 0 ? fine : coarse;
    road(g, P, ts, ROAD, 0, ASPH, 1.0, 0);
    slab(g, P, ts, 13.3, 13.3, -0.02, 0.5, ORANGE_D);
    for (const sd of [-1, 1]) {
      const a = sd < 0 ? -13.3 : ROAD, b = sd < 0 ? -ROAD : 13.3;
      g.use(WALK); g.glow = 0.35; g.glowId = 0; strip(g, P, ts, a, b, h); g.glow = 0;
      if (lod < 2) { g.use(CONC_D); wall(g, P, ts, sd * ROAD, 0, sd * ROAD, h, -sd); g.use(ORANGE); wall(g, P, ts, sd * 13.3, -0.05, sd * 13.3, h, sd); }
    }
    if (lod < 2) barrier(g, P, ts, 0, ZINC, lod, 0.8);
  });
  const r0 = Math.max(t0, P.t0 + 8), r1 = Math.min(t1, P.t1 - 8);
  for (const sd of [-1, 1]) {
    railing(c, P, t0, t1, sd * 13.2, 0.25, ORANGE_P, 0, 1.3);
    if (r1 > r0 + 4) railing(c, P, r0, r1, sd * (ROAD + 0.25), 0.25, ORANGE_P, 1, 1.15);
  }
  // suicide-deterrent net on outriggers
  if (depth === DEPTH) {
    const g = c.g[0]; g.use(ZINC, 0.9);
    for (const sd of [-1, 1]) {
      for (const t of fine.slice(0, -1)) g.beam(P.at(t, sd * 14.2, -5.6), P.at(t, sd * 20, -5.2), 0.18, 0.3);
      sweep(g, P, coarse, [[sd * 19.9, -5.3], [sd * 20.1, -5.3], [sd * 20.1, -5.1], [sd * 19.9, -5.1]]);
      for (let o = 15; o < 20; o += 1.2) c.w.add(P.at(t0, sd * o, -5.5 + (o - 14) * 0.07), P.at(t1, sd * o, -5.5 + (o - 14) * 0.07), 0.025, ZINC);
    }
  }
  // lamps every 150 ft, matching the pools in the road shader
  for (let k = Math.ceil(t0 / 45.72); k * 45.72 < t1; k++) {
    const t = k * 45.72;
    for (const sd of [-1, 1]) c.each([0, 1], (g, lod) => lampPost(g, lod === 0 ? site : null, P, t, sd * 12.9, sd, 9, 3.6, ORANGE_P, 0, lod, 0.25));
  }
}

/** Fluted, stepped cross-section of one tower leg. `out` is the outward sign in s. */
function legSection(ct: number, cs: number, ht: number, hs: number, lod: number): V2[] {
  if (lod === 2) return rect(ct, cs, ht, hs);
  const q: V2[] = [];
  // one quadrant from the +t face centre to the +s face centre, stepped like the cellular shaft
  const st = Math.min(1.07, hs / 4), st2 = Math.min(1.07, ht / 5);
  const a = hs * 0.42, b = hs * 0.42 + st;
  if (lod === 0) {
    const r = 0.4, w = a * 0.4;
    q.push([ht, 0], [ht, w], [ht - r, w], [ht - r, a], [ht - st2, a], [ht - st2, b], [ht - 2 * st2, b], [ht - 2 * st2, hs]);
    const m = (ht - 2 * st2) * 0.5;
    q.push([m + 0.5, hs], [m + 0.5, hs - r], [m - 0.5, hs - r], [m - 0.5, hs]);
  } else q.push([ht, 0], [ht, a], [ht - st2, a], [ht - st2, b], [ht - 2 * st2, b], [ht - 2 * st2, hs]);
  const quad = (sx: number, sy: number, rev: boolean) => { const r = q.map(([x, y]) => [ct + x * sx, cs + y * sy] as V2); return rev ? r.reverse() : r; };
  const o = [...quad(1, 1, false), ...quad(-1, 1, true), ...quad(-1, -1, false), ...quad(1, -1, true)];
  return o.filter((p, i) => { const n = o[(i + 1) % o.length]; return Math.hypot(p[0] - n[0], p[1] - n[1]) > 1e-3; });
}

function tower(site: Site, F: Frame, t: number, deckY: number, south: boolean) {
  const sea = site.sea, c = site.chunk(700, 3200);
  const base = sea + 13.4;
  // stages: [top, half along, half across]
  const struts: V2[] = [[106, 119], [146, 158], [180, 191], [209, 220]].map(([a, b]) => [sea + a, sea + b]);
  const stages: [number, number, number][] = [[sea + 22, 8.2, 5.0], [deckY - 2, 7.6, 4.6], [struts[0][1] + 3, 7.0, 4.4], [struts[1][1] + 3, 6.2, 4.0], [struts[2][1] + 3, 5.4, 3.6], [sea + TOP - 5, 4.6, 3.2]];
  const glow = (p: V3, n: V3) => {
    const h = p[1] - deckY;
    if (h < -2) return 0.12;
    // floodlights at deck level and on each strut wash upward
    let v = 1.3 * Math.exp(-Math.max(0, h) / 60);
    for (const [, b] of struts) if (p[1] > b - 1) v = Math.max(v, 0.8 * Math.exp(-(p[1] - b) / 18));
    return v * (n[1] < -0.5 ? 1.5 : 1) + 0.12;
  };
  c.all((g, lod) => {
    g.solid = true; g.glowId = 5;
    // concrete pier and fender
    g.use(CONC);
    g.loft(F, [{ y: sea - 8, pts: rect(t, 0, 12, 24, 3) }, { y: base - 1, pts: rect(t, 0, 10.5, 22, 2.5) }, { y: base, pts: rect(t, 0, 10, 21.5, 2.5) }]);
    for (const sd of [-1, 1]) g.loft(F, [{ y: base, pts: rect(t, sd * HALF, 9, 5.8, 1) }, { y: base + 1.2, pts: rect(t, sd * HALF, 8.6, 5.4, 1) }]);
    if (south) {
      const n = lod === 2 ? 16 : 40;
      const outer = ellipse(t, 0, 23.5, 46, n, 2.6), inner = ellipse(t, 0, 19.5, 42, n, 2.6);
      g.use(CONC_D);
      g.loft(F, [{ y: sea - 8, pts: outer }, { y: sea + 4.5, pts: outer }], false, false, true);
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n, A = (p: V2, y: number) => F.at(p[0], p[1], y);
        g.quadO(A(outer[i], sea + 4.5), A(outer[j], sea + 4.5), A(inner[j], sea + 4.5), A(inner[i], sea + 4.5), [0, 1, 0]);
        const ctr = F.at(t, 0, 0), m = A(inner[i], 0);
        g.quadO(A(inner[i], sea - 5), A(inner[j], sea - 5), A(inner[j], sea + 4.5), A(inner[i], sea + 4.5), [ctr[0] - m[0], 0, ctr[2] - m[2]]);
      }
    }
    g.glowFn = glow;
    for (const sd of [-1, 1]) {
      const s = sd * HALF;
      g.use(ORANGE);
      let y = base + 1.2;
      const rings: { y: number; pts: V2[] }[] = [];
      for (let i = 0; i < stages.length; i++) {
        const [top, ht, hs] = stages[i], sec = legSection(t, s, ht, hs, lod);
        rings.push({ y, pts: sec });
        const div = lod === 0 ? Math.ceil((top - y) / 12) : lod === 1 ? 2 : 1;
        for (let k = 1; k <= div; k++) rings.push({ y: lerp(y, top, k / div), pts: sec });
        y = top + 1.6;
      }
      g.loft(F, rings);
      // saddle housing and deco cap
      const yt = sea + TOP - 5;
      g.loft(F, [{ y: yt, pts: rect(t, s, 3.6, 2.2, 0.4) }, { y: yt + 2.5, pts: rect(t, s, 3.0, 1.8, 0.4) }, { y: yt + 4, pts: rect(t, s, 1.6, 1.2, 0.3) }, { y: yt + 5, pts: rect(t, s, 0.6, 0.6, 0.1) }]);
      if (lod < 2) for (let i = 2; i < 5; i++) {
        // maintenance gallery at each setback
        const [top, ht, hs] = stages[i];
        g.use(ORANGE_P, 0.8);
        g.prism(F, rect(t, s, ht + 0.7, hs + 0.7, 1.5), top - 9, top - 8.7, true, true);
        if (lod === 0) {
          const r = rect(t, s, ht + 0.65, hs + 0.65, 1.5);
          for (let k = 0; k < r.length; k++) {
            const p = r[k], q = r[(k + 1) % r.length];
            g.beam(F.at(p[0], p[1], top - 7.6), F.at(q[0], q[1], top - 7.6), 0.06, 0.06);
            g.beam(F.at(p[0], p[1], top - 8.7), F.at(p[0], p[1], top - 7.6), 0.06, 0.06, [1, 0, 0]);
          }
        }
        g.use(ORANGE);
      }
    }
    // portal struts
    struts.forEach(([a, b], i) => {
      const hs = stages[i + 2][2], w = HALF - hs + 1.2, d = 2.3 - i * 0.2;
      g.use(ORANGE);
      g.box(F, t - d, t + d, -w, w, a + 0.8, b - 0.8);
      g.box(F, t - d - 0.35, t + d + 0.35, -w, w, b - 0.9, b);
      g.box(F, t - d - 0.25, t + d + 0.25, -w, w, a, a + 0.9);
      const inner = HALF - hs;
      if (lod < 2) {
        const nf = 9 - i, span = inner * 2 - 3;
        for (let k = 0; k < nf; k++) {
          const s = -span / 2 + (span * (k + 0.5)) / nf;
          for (const f of [-1, 1]) {
            // chevron flutes
            const fw = (span / nf) * 0.32, x = t + f * d;
            g.use(ORANGE, 1);
            if (lod === 0) g.prism(F, [[x, s - fw], [x + f * 0.55, s], [x, s + fw]], a + 2, b - 2, true, true);
            else g.box(F, x, x + f * 0.4, s - fw * 0.7, s + fw * 0.7, a + 2, b - 2);
          }
        }
      }
      // stepped knee brackets
      for (const sd of [-1, 1]) {
        const e = sd * inner, kk = 1 - i * 0.12;
        const poly: V2[] = [[e + sd, a + 0.5], [e - sd * 5 * kk, a + 0.5], [e - sd * 5 * kk, a - 0.6], [e - sd * 3.6 * kk, a - 0.6], [e - sd * 3.6 * kk, a - 1.5], [e - sd * 2.4 * kk, a - 1.5], [e - sd * 1.6 * kk, a - 3.5 * kk], [e - sd * 1.0 * kk, a - 3.5 * kk], [e - sd * 1.0 * kk, a - 7 * kk], [e - sd * 0.5, a - 9 * kk], [e + sd, a - 9 * kk]];
        g.use(ORANGE, 0.9);
        if (lod < 2) g.extrudeT(F, poly, t - d * 0.7, t + d * 0.7);
        else g.extrudeT(F, [[e + sd, a + 0.5], [e - sd * 4, a + 0.5], [e + sd * 0.5, a - 6]], t - d * 0.7, t + d * 0.7);
        if (lod < 2) g.extrudeT(F, [[e + sd, b - 0.5], [e - sd * 2.5, b - 0.5], [e - sd * 2.5, b + 0.5], [e - sd * 1.2, b + 0.5], [e - sd * 1.2, b + 1.4], [e + sd, b + 1.4]], t - d * 0.7, t + d * 0.7);
      }
    });
    // X bracing below the deck
    const lv = [base + 8, lerp(base + 8, deckY - DEPTH - 2, 0.5), deckY - DEPTH - 2];
    const e = HALF - 3.5;
    g.use(ORANGE, 0.85);
    for (const y of lv) g.box(F, t - 1.6, t + 1.6, -e - 1, e + 1, y - 1.4, y + 1.4);
    for (let i = 0; i < 2; i++) xbrace(g, F, t, -e, e, -e, e, lv[i] + 1, lv[i + 1] - 1, 2.2, 2.0, lod);
    g.glowFn = null;
    // pedestrian bypass around each leg
    for (const sd of [-1, 1]) {
      const o = (k: number) => sd * k;
      const ring: V2[] = [[t - 16, o(13)], [t - 11, o(21.8)], [t + 11, o(21.8)], [t + 16, o(13)]];
      g.use(ORANGE_D, 0.8); g.prism(F, ring, deckY - 0.6, deckY + 0.2, false, true);
      g.use(WALK); g.cap(F, ring, deckY + 0.25, 1);
      g.use(ORANGE);
      for (let k = 0; k < 3; k++) {
        const p = ring[k], q = ring[k + 1];
        g.beam(F.at(p[0], p[1], deckY), F.at(q[0], q[1], deckY), 0.4, 0.7);
        if (lod < 2) g.beam(F.at(p[0], p[1], deckY + 1.5), F.at(q[0], q[1], deckY + 1.5), 0.14, 0.12);
        if (lod === 0) for (let j = 0; j <= 8; j++) { const u = j / 8; g.beam(F.at(lerp(p[0], q[0], u), lerp(p[1], q[1], u), deckY), F.at(lerp(p[0], q[0], u), lerp(p[1], q[1], u), deckY + 1.5), 0.08, 0.08, [1, 0, 0]); }
      }
      if (lod < 2) for (const k of [-9, 0, 9]) g.beam(F.at(t + k, o(13.5), deckY - 6), F.at(t + k, o(21), deckY - 0.6), 0.4, 0.5);
    }
  });
  for (const sd of [-1, 1]) {
    let y = base;
    for (const [top, ht, hs] of stages) { site.solid(F, t - ht, t + ht, sd * HALF - hs, sd * HALF + hs, y, top); y = top; }
    site.lamp(F.at(t, sd * HALF, sea + TOP + 1.2), 3, 2.2, 1, 0, sd);
  }
  for (const [a, b] of struts) site.solid(F, t - 2.2, t + 2.2, -HALF, HALF, a, b);
  site.solid(F, t - 1.5, t + 1.5, -HALF, HALF, base, deckY - DEPTH, 'metal', false);
  site.solid(F, t - 11, t + 11, -23, 23, sea - 8, base, 'concrete');
}
