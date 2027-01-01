import { L, mat, rect } from './builder';
import { GEO } from './geo';
import { abutment } from './goldenGate';
import { Chunk, Site, barrier, boxSec, cablePts, cableY, lampPost, road, stations, sweep, wall } from './kit';
import { railing, slab, truss, xbrace } from './parts';
import { Frame, Path, V2, clamp, curve, lerp, polyLen, profile, smooth } from './path';
import { LIFT, apron, clearTower, joinAt } from './roads';
import { Tunnel, buildPortal } from './tunnel';

const STEEL = mat(L.Rivet, 0x8e9498);
const STEEL_P = mat(L.Paint, 0x8e9498);
const STEEL_D = mat(L.Rivet, 0x73797d);
const CABLE = mat(L.Cable, 0x8a9094);
const ROPE = mat(L.Paint, 0x7c8286);
const CONC = mat(L.Concrete, 0x8f8b84);
const CONC_L = mat(L.Concrete, 0xa09c94);
const ASPH = mat(L.Asphalt, 0x4c4c4c);

const HALF = 10.06; // 66 ft between trusses and cables
const ROAD = 8.85;
export const GAP = 9.0; // upper deck above lower deck
const PANEL = 9.14; // 30 ft
const TOP = 160;

export function buildBayWest(site: Site, tunnel: Tunnel) {
  const G = GEO.bbw, F = Frame.between(G.a, G.b), sea = site.sea;
  const [W2, W3, W5, W6] = G.towers;
  const W1 = -356, W4 = 1080, A1 = -639, YB = 2535;
  const splitA = A1 - 25, END = tunnel.west.t;
  const ax: V2 = [F.ux, F.uz];
  const dirOf = (dt: number, ds: number): V2 => { const l = Math.hypot(dt, ds); return [(F.ux * dt - F.uz * ds) / l, (F.uz * dt + F.ux * ds) / l]; };

  // Rincon Hill: the upper deck continues onto the elevated I-80 viaduct, the lower deck lands on the highway below it.
  const jU = site.roads?.viaduct(F.xz(-789, -24), dirOf(1, 0.29), 17.2) ?? joinAt(site, F.xz(-789, -24), dirOf(1, 0.29), 17.2);
  const jL = joinAt(site, F.xz(-763.7, -14.6), dirOf(1, 0.21), 17.2, 20, 12);
  const yU = jU.y + (jU.raised ? 0.06 : LIFT), yL = jL.y + LIFT;

  const pts: V2[] = [];
  for (let t = splitA; t < END - 5; t += 20) pts.push(F.xz(t, 1.8 * smooth(YB - 40, YB + 40, t)));
  pts.push(F.xz(END, 1.8));
  const C = new Path(pts, 5, splitA);

  // Upper deck profile. The lower deck runs GAP below.
  const yT = sea + 71, yC = sea + 75.5;
  const yEnd = tunnel.west.y[1];
  const yA = Math.max(yL + GAP + 3, Math.min(yU + 4, yL + GAP + 6.5));
  C.setHeights(profile([[splitA, yA], [W1, Math.max(yA + 4, lerp(yA, yT, 0.5))], [W2, yT], [(W2 + W3) / 2, yC], [W3, yT], [W4, yT - 1], [W5, yT], [(W5 + W6) / 2, yC], [W6, yT], [YB - 20, yEnd + 2], [END, yEnd]]));
  C.clear(site.ground, ROAD, GAP + 0.4, splitA, END - 25, 0.07);
  C.pin(1, yEnd, 60);
  const Y = (t: number) => C.y(t);

  // West of the anchorage each deck curves onto its own road.
  const lead = (j: { x: number; z: number; dir: V2 }, y: number, y1: number, raised: boolean) => {
    const a: V2 = [j.x, j.z], q = curve(a, j.dir, F.xz(splitA), ax, 24);
    const P = new Path(q, 4, splitA - polyLen(q));
    const L0 = P.t1 - P.t0;
    P.setHeights((t) => { const u = (t - P.t0) / L0; return lerp(y, y1, raised ? u : u * (0.6 + 0.4 * u)); });
    if (!raised) { P.clear(site.ground, ROAD, 0.3, P.t0 + 12, P.t1, 0.1); P.pin(0, y, 20); P.pin(1, y1, 20); P.settle(0, site.ground, ROAD, 25); }
    return P;
  };
  const upA = lead(jU, yU, Y(splitA), jU.raised), loA = lead(jL, yL, Y(splitA) - GAP, jL.raised);
  const join = (A: Path, dy: number) => {
    const q: V2[] = [];
    for (let i = 0; i < A.n; i++) q.push([A.px[i], A.pz[i]]);
    for (let i = 1; i < C.n; i++) q.push([C.px[i], C.pz[i]]);
    const P = new Path(q, 5, A.t0);
    // keep stations aligned with the stacked centreline
    P.t0 = splitA - polyLen(q.slice(0, A.n)); P.t1 = P.t0 + (P.n - 1) * P.step;
    P.setHeights((t) => (t < splitA ? A.y(t) : C.y(t) + dy));
    if (A.bank) { P.bank = new Float64Array(P.n); for (let i = 0; i < P.n; i++) if (P.tAt(i) < splitA) P.bank[i] = A.sample(A.bank, P.tAt(i)); }
    return P;
  };
  const up = join(upA, 0), lo = join(loA, -GAP);

  // ---- towers ----
  for (const t of G.towers) { tower(site, F, t, Y(t)); clearTower(site, F, t); }

  // ---- cables ----
  const saddle = sea + TOP - 2.5, sag = 70.4, k = sag / (702 * 702);
  const spans: [number, number, (t: number) => number][] = [];
  const add = (a: number, ya: number, b: number, yb: number) => spans.push([a, b, cableY(a, ya, b, yb, k * (b - a) ** 2)]);
  const yW1 = Y(W1) + 6, yW4 = Y(W4) + 9, yYB = Y(YB) + 1.5;
  add(W1, yW1, W2, saddle); add(W2, saddle, W3, saddle); add(W3, saddle, W4 - 14, yW4);
  add(W4 + 14, yW4, W5, saddle); add(W5, saddle, W6, saddle); add(W6, saddle, YB - 6, yYB);
  const cy = (t: number) => { for (const [a, b, f] of spans) if (t >= a && t <= b) return f(t); return -1e9; };
  for (const [a, b, f] of spans) {
    const c = site.chunk(500, 2500), n = Math.round((b - a) / 14);
    for (const sd of [-1, 1]) {
      c.all((g, lod) => { g.solid = true; g.use(CABLE); g.glow = 0.25; g.glowId = 2; g.tube(cablePts(F, a, b, sd * HALF, f, Math.ceil(n / [1, 1.5, 3][lod])), 0.37 + lod * 0.1, [10, 6, 4][lod]); g.glow = 0; });
      for (let t = a + 12; t < b - 6; t += 15.2) site.lamp(F.at(t, sd * HALF, f(t) + 0.8), 1, 0.75, 0); // necklace lights
    }
  }
  // backstay from the cable bent W1 down to the Rincon anchorage
  {
    const c = site.chunk(500, 2500), yE = Y(A1) - GAP - 6;
    for (const sd of [-1, 1]) c.all((g, lod) => { g.solid = true; g.use(CABLE); g.tube([F.at(W1, sd * HALF, yW1), F.at(A1 + 10, sd * (HALF + 1), yE)], 0.37 + lod * 0.1, [10, 6, 4][lod]); });
  }

  // ---- double-deck truss ----
  const segAt: { t1: number; id: number }[] = [];
  const cuts = [splitA, W1, W2, W3, W4 - 16, W4 + 16, W5, W6, YB - 18, YB + 14, END];
  for (let ci = 0; ci < cuts.length - 1; ci++) {
    const a = cuts[ci], b = cuts[ci + 1];
    const nseg = Math.max(1, Math.round((b - a) / (PANEL * 8)));
    const inAnchor = a === W4 - 16 || a === YB - 18;
      const approach = a === YB + 14;
    let c = site.chunk(320, 1700);
    for (let i = 0; i < nseg; i++) {
      if (i && i % 3 === 0) c = site.chunk(320, 1700);
      const t0 = lerp(a, b, i / nseg), t1 = lerp(a, b, (i + 1) / nseg);
      const nearT = G.towers.some((t) => Math.abs(t - t0) < 1 || Math.abs(t - t1) < 1);
      if (approach) { viaduct(site, c, up, t0, t1, () => 9.8, 1, lo); viaduct(site, c, lo, t0, t1, () => 9.8, 0, null, false); continue; }
      const id = site.segment(C, t0, t1, HALF, STEEL, !inAnchor && !nearT && a >= W1);
      segAt.push({ t1, id }); c.setSeg(id);
      doubleDeck(site, c, C, t0, t1, inAnchor);
      if (inAnchor) continue;
      const n = Math.round((t1 - t0) / PANEL);
      for (let j = 0; j < n; j++) {
        const t = lerp(t0, t1, j / n), yc = cy(t), yd = Y(t) + 0.5;
        if (yc - yd < 1.5 || G.towers.some((q) => Math.abs(q - t) < 6)) continue;
        for (const sd of [-1, 1]) {
          c.w.add(F.at(t, sd * HALF, yd), F.at(t, sd * HALF, yc), 0.2, ROPE, 2, 0.12);
          const g = c.g[0]; g.use(STEEL_P);
          const sl = (cy(t + 1) - cy(t - 1)) / 2;
          if (Math.abs(sl) < 2) g.tube([F.at(t - 0.5, sd * HALF, yc - sl * 0.5), F.at(t + 0.5, sd * HALF, yc + sl * 0.5)], 0.48, 8, true);
          g.box(F, t - 0.4, t + 0.4, sd * HALF - 0.3, sd * HALF + 0.3, yd - 0.6, yd + 0.5);
        }
        // The Bay Lights on the north-facing suspenders
        if (site.detail > 0 || j % 2 === 0) for (let y = yd + 4; y < yc - 2; y += site.detail > 1 ? 6 : 10) site.lamp(F.at(t, -HALF - 0.3, y), 2, 0.32, 2, id, t);
      }
    }
  }
  const segOf = (t: number) => { if (t < splitA || t > YB + 14) return 0; for (const s of segAt) if (t <= s.t1) return s.id; return 0; };

  // ---- Rincon approaches ----
  const wU = (t: number) => lerp(clamp(jU.width / 2 + 0.4, 7, 10.5), 9.8, smooth(upA.t0, upA.t0 + 50, t));
  const wL = (t: number) => lerp(clamp(jL.width / 2 + 0.4, 7, 10.5), 9.8, smooth(loA.t0, loA.t0 + 50, t));
  {
    const c = site.chunk(320, 1700);
    viaduct(site, c, upA, upA.t0, splitA, wU, 1, loA);
    viaduct(site, c, loA, loA.t0, splitA, wL, -1, null);
    for (const [P, j, w] of [[upA, jU, wU], [loA, jL, wL]] as const) {
      if (j.raised) continue;
      abutment(c, P, P.t0, 1, w(P.t0), CONC);
      apron(site, c, P, 0, w(P.t0) - 0.3, j.width / 2, ASPH);
    }
  }
  const stacked = (t: number) => t > splitA;
  const openU = (t: number) => (t < up.t0 + (jU.raised ? 1 : 6)) || t > END - 3;
  const openL = (t: number) => (t < lo.t0 + (jL.raised ? 1 : 6)) || t > END - 3;
  const hu = (t: number) => (stacked(t) ? 9.3 : wU(t) - 0.5), hl = (t: number) => (stacked(t) ? 9.3 : wL(t) - 0.5);
  site.col.addDeck({ path: up, left: hu, right: hu, maxHalf: 11, depth: (t) => (stacked(t) ? 1.2 : 2), rail: 1.2, seg: segOf, open: openU });
  site.col.addDeck({ path: lo, left: hl, right: hl, maxHalf: 11, depth: () => 2, rail: 1.2, seg: segOf, open: openL });
  // the truss walls enclose the lower deck
  for (let t = splitA; t < YB + 14; t += 40) {
    const B = C.frame(t + 20), y = Y(t + 20);
    if (t > A1 && t < YB) continue; // over water the rails suffice; keeps holes and collapse passable
    for (const sd of [-1, 1]) site.solid(B, -20, 20, sd * HALF - 0.4, sd * HALF + 0.4, y - GAP - 1, y, 'metal', false);
  }

  // ---- supports ----
  const sub = site.chunk(600, 2800);
  // W1 cable bent
  sub.all((g, lod) => {
    g.solid = true; g.use(CONC);
    const f = sea - 6, y = Y(W1);
    g.prism(F, rect(W1, 0, 5.5, 16, 1), f, sea + 10);
    g.use(STEEL);
    for (const sd of [-1, 1]) {
      g.loft(F, [{ y: sea + 10, pts: rect(W1, sd * 12.5, 2.2, 1.6, 0.3) }, { y: yW1 + 1, pts: rect(W1, sd * 11.2, 1.6, 1.3, 0.3) }]);
      g.use(STEEL_P); g.box(F, W1 - 2, W1 + 2, sd * HALF - 1, sd * HALF + 1.5, yW1 - 1.2, yW1 + 1); g.use(STEEL);
    }
    const y1 = y - GAP - 3;
    g.box(F, W1 - 1, W1 + 1, -12, 12, y1 - 1.5, y1 + 1);
    xbrace(g, F, W1, -11.5, 11.5, -11, 11, sea + 12, (sea + 12 + y1) / 2, 1.2, 1.2, lod);
    xbrace(g, F, W1, -11.2, 11.2, -10.8, 10.8, (sea + 12 + y1) / 2, y1 - 1, 1.2, 1.2, lod);
  });
  site.solid(F, W1 - 5.5, W1 + 5.5, -16, 16, sea - 6, sea + 10, 'concrete');
  site.solid(F, W1 - 1.5, W1 + 1.5, -13, 13, sea + 10, Y(W1) - GAP - 2, 'metal', false);
  for (const sd of [-1, 1]) site.solid(F, W1 - 1.6, W1 + 1.6, sd * 11.5 - 1.3, sd * 11.5 + 1.3, sea + 10, yW1 + 1);
  // approach piers between the Rincon anchorage and W1
  for (const t of [lerp(A1, W1, 0.36), lerp(A1, W1, 0.68)]) {
    const y1 = Y(t) - GAP - 1.8, f = Math.min(sea, site.foot(F, t, 0)) - 4;
    sub.all((g, lod) => {
      g.solid = true; g.use(CONC);
      for (const sd of [-1, 1]) g.loft(F, [{ y: f, pts: rect(t, sd * 8, 3, 3, 0.5) }, { y: y1, pts: rect(t, sd * 8, 2.2, 2.2, 0.4) }]);
      g.box(F, t - 2.4, t + 2.4, -11, 11, y1 - 4, y1);
      if (lod < 2) g.box(F, t - 1.5, t + 1.5, -8, 8, lerp(f, y1, 0.5), lerp(f, y1, 0.5) + 3);
    });
    for (const sd of [-1, 1]) site.solid(F, t - 2.5, t + 2.5, sd * 8 - 2.5, sd * 8 + 2.5, f, y1, 'concrete');
  }
  // Rincon Hill anchorage
  {
    const y = Y(A1) - GAP - 1.5, f = sea - 6;
    sub.all((g, lod) => {
      g.solid = true; g.use(CONC);
      g.extrudeS(F, [[A1 - 25, f], [A1 + 25, f], [A1 + 25, y - 12], [A1 + 8, y], [A1 - 25, y]], -15, 15);
      if (lod < 2) for (const sd of [-1, 1]) for (let t = A1 - 22; t < A1 + 8; t += 7.5) g.box(F, t, t + 2.5, sd * 15, sd * 16, f, y - 1);
    });
    site.solid(F, A1 - 25, A1 + 8, -15, 15, f, y, 'concrete');
  }
  centerAnchorage(site, F, W4, Y(W4), yW4);
  yerbaBuena(site, F, YB, Y(YB), YB + 14);
  buildPortal(site, tunnel.west, GAP);
  return { up, lo };
}

function doubleDeck(site: Site, c: Chunk, P: Path, t0: number, t1: number, enclosed: boolean) {
  const fine = stations(t0, t1, PANEL), coarse = stations(t0, t1, 24);
  if (!enclosed) truss(c, P, t0, t1, { half: HALF, top: -0.1, bot: -GAP - 1.0, panel: PANEL, m: STEEL, chord: [1.0, 1.3], web: 0.75, floor: true, lateral: false, glow: 0.06, glowId: 1 });
  c.all((g, lod) => {
    const ts = lod === 0 ? fine : coarse;
    road(g, P, ts, ROAD + 0.6, 1, ASPH, 0.9, 1);
    slab(g, P, ts, 9.6, 9.6, -0.02, 0.6, STEEL_D);
    g.ao = 0.45;
    road(g, P, ts, ROAD + 0.6, 1, ASPH, 0.8, 0, -GAP);
    slab(g, P, ts, 9.8, 9.8, -GAP - 0.02, 1.2, STEEL_D);
    if (lod < 2) for (const sd of [-1, 1]) {
      barrier(g, P, ts, sd * 9.3, CONC_L, lod, 0.85);
      g.use(CONC, 0.5); sweep(g, P, ts, boxSec(sd * 9.3, -GAP + 0.45, 0.4, 0.9));
    }
    if (lod === 0 && !enclosed) {
      // lower deck lamps under the upper slab
      g.use({ layer: L.Lamp, c: [0.5, 0.5, 0.5] }); g.glow = 1.2; g.glowId = 0;
      for (let i = 0; i < fine.length - 1; i += 2) for (const sd of [-1, 1]) { const B = P.frame(fine[i] + 4); g.box(B, -0.8, 0.8, sd * 8.6 - 0.15, sd * 8.6 + 0.15, P.y(fine[i] + 4) - 3.2, P.y(fine[i] + 4) - 3.0); }
      g.glow = 0;
    }
  });
  if (!enclosed) for (const sd of [-1, 1]) railing(c, P, t0, t1, sd * 9.5, 0.8, STEEL_P, 1, 0.6);
  for (let k = Math.ceil(t0 / 36.6); k * 36.6 < t1; k++) for (const sd of [-1, 1])
    c.each([0, 1], (g, lod) => lampPost(g, lod === 0 ? site : null, P, k * 36.6, sd * 9.7, sd, 10, 1.6, STEEL_P, 1, lod));
}

/**
 * Single concrete box-girder deck. `under` is a deck passing beneath, which columns must straddle.
 * `lamp` picks the side for lamp posts; 0 leaves them out.
 */
function viaduct(site: Site, c: Chunk, P: Path, t0: number, t1: number, w: (t: number) => number, lamp: number, under: Path | null, cols = true) {
  const ts = stations(t0, t1, 5), coarse = stations(t0, t1, 15);
  const piers: { B: Frame; y: number; f: number; straddle: boolean }[] = [];
  if (cols) for (let t = t0 + 18; t < t1 - 8; t += 32) {
    const B = P.frame(t), y = P.y(t) - 2, f = site.ground(B.ox, B.oz);
    if (y - f < 2.5) continue;
    let straddle = false;
    if (under) { const q = under.nearest(B.ox, B.oz); if (q > under.t0 - 10 && q < under.t1 + 10) { const m = under.at(q, 0); straddle = Math.hypot(m[0] - B.ox, m[2] - B.oz) < 16; } }
    piers.push({ B, y, f, straddle });
    if (straddle) for (const sd of [-1, 1]) site.solid(B, -1.2, 1.2, sd * 11.4 - 1, sd * 11.4 + 1, f - 4, y, 'concrete', false);
    else site.solid(B, -1.6, 1.6, -4, 4, f - 4, y, 'concrete', false);
  }
  c.all((g, lod) => {
    const st = lod === 0 ? ts : coarse;
    if (!lamp) g.ao = 0.6;
    road(g, P, st, (t) => w(t) - 0.35, 1, ASPH, 0.8, lamp ? 1 : 0);
    g.use(CONC, 0.85);
    sweep(g, P, st, (t): V2[] => { const h = w(t); return [[-h, -0.02], [-h, -0.5], [-h * 0.66, -2.2], [h * 0.66, -2.2], [h, -0.5], [h, -0.02]]; }, false);
    if (lod < 2) for (const sd of [-1, 1]) barrier(g, P, st, (t) => sd * (w(t) - 0.3), CONC_L, lod, 0.9);
    if (!lamp) { g.use(CONC, 0.9); for (const sd of [-1, 1]) wall(g, P, st, sd * 9.8, -14, sd * 9.8, -0.4, sd); }
    g.use(CONC); g.solid = true;
    for (const { B, y, f, straddle } of piers) {
      if (straddle) {
        for (const sd of [-1, 1]) g.prism(B, rect(0, sd * 11.4, 1.2, 1, 0.3), f - 6, y + 1.5);
        g.box(B, -1.2, 1.2, -12.4, 12.4, y - 1.6, y + 0.2);
      } else g.prism(B, rect(0, 0, 1.6, 4, 0.5), f - 4, y);
    }
    g.solid = false;
  });
  if (lamp) for (let k = Math.ceil(t0 / 36.6); k * 36.6 < t1; k++) c.each([0, 1], (g, lod) => lampPost(g, lod === 0 ? site : null, P, k * 36.6, -lamp * (w(k * 36.6) - 0.2), -lamp, 10, 1.6, STEEL_P, 1, lod));
}

function tower(site: Site, F: Frame, t: number, deckY: number) {
  const sea = site.sea, c = site.chunk(700, 3200), base = sea + 12, top = sea + TOP;
  // legs batter inward from the pier to the saddles
  const legS = (y: number) => lerp(13.6, HALF + 0.6, (y - base) / (top - base));
  const legT = (y: number) => lerp(4.6, 2.3, (y - base) / (top - base));
  const legW = (y: number) => lerp(2.6, 1.9, (y - base) / (top - base));
  const sec = (y: number, sd: number, lod: number): V2[] => {
    const s = sd * legS(y), a = legT(y), b = legW(y);
    if (lod) return rect(t, s, a, b, lod === 1 ? 0.6 : 0);
    const n = 0.7;
    return [[t + a, s - b + n], [t + a, s + b - n], [t + a - n, s + b - n], [t + a - n, s + b], [t - a + n, s + b], [t - a + n, s + b - n], [t - a, s + b - n], [t - a, s - b + n], [t - a + n, s - b + n], [t - a + n, s - b], [t + a - n, s - b], [t + a - n, s - b + n]];
  };
  const above = [deckY + 9, deckY + 9 + (top - 6 - deckY - 9) / 3, deckY + 9 + ((top - 6 - deckY - 9) * 2) / 3, top - 6];
  const below = [base + 3, lerp(base + 3, deckY - GAP - 4, 0.5), deckY - GAP - 4];
  c.all((g, lod) => {
    g.solid = true; g.glowId = 2;
    g.use(CONC);
    g.loft(F, [{ y: sea - 8, pts: rect(t, 0, 9, 21, 3) }, { y: base - 2, pts: rect(t, 0, 8, 19.5, 2.5) }, { y: base, pts: rect(t, 0, 7, 18.5, 2.5) }]);
    g.use(mat(L.Paint, 0x3a3530), 0.8);
    if (lod < 2) g.prism(F, rect(t, 0, 11, 23, 4), sea - 3, sea + 3.5); // timber fender
    g.glowFn = (p) => 0.18 + 0.5 * Math.exp(-Math.max(0, p[1] - deckY) / 45) * (p[1] > deckY - 12 ? 1 : 0.3);
    g.use(STEEL); g.param = 1;
    for (const sd of [-1, 1]) {
      const n = lod === 0 ? 10 : 3;
      g.loft(F, Array.from({ length: n + 1 }, (_, i) => { const y = lerp(base, top - 3, i / n); return { y, pts: sec(y, sd, lod) }; }));
      const s = sd * legS(top);
      g.loft(F, [{ y: top - 3, pts: rect(t, s, 2.3, 1.9, 0.4) }, { y: top - 1, pts: rect(t, s, 1.8, 1.4, 0.4) }, { y: top, pts: rect(t, s, 0.8, 0.8, 0.2) }]);
    }
    const inner = (y: number) => legS(y) - legW(y) + 0.3;
    for (let i = 0; i < 3; i++) xbrace(g, F, t, -inner(above[i]), inner(above[i]), -inner(above[i + 1]), inner(above[i + 1]), above[i], above[i + 1], 1.9, 1.6, lod);
    for (let i = 0; i < 2; i++) xbrace(g, F, t, -inner(below[i]), inner(below[i]), -inner(below[i + 1]), inner(below[i + 1]), below[i], below[i + 1], 1.9, 1.8, lod);
    // portal struts with knee braces
    const strut = (y: number, h: number, d: number) => g.box(F, t - d, t + d, -inner(y) - 0.5, inner(y) + 0.5, y - h / 2, y + h / 2);
    strut(top - 5, 4, 1.6); strut(below[2], 3.5, 1.8); strut(below[0], 2.5, 1.5); strut(below[1], 1.6, 1);
    if (lod < 2) {
      g.box(F, t - 1.9, t + 1.9, -inner(top - 5), inner(top - 5), top - 3.2, top - 2.6);
      for (const sd of [-1, 1]) {
        const e = sd * inner(deckY + 9);
        g.extrudeT(F, [[e + sd * 0.5, deckY + 4], [e + sd * 0.5, deckY + 11], [e - sd * 3.5, deckY + 11.5]], t - 0.6, t + 0.6);
      }
      // aircraft warning mast
      g.beam(F.at(t, 0, top - 3), F.at(t, 0, top + 5), 0.4, 0.4, [1, 0, 0]);
    }
    g.param = 0; g.glowFn = null;
  });
  for (const sd of [-1, 1]) for (let i = 0; i < 4; i++) {
    const a = lerp(base, top, i / 4), b = lerp(base, top, (i + 1) / 4), m = (a + b) / 2, s = sd * legS(m);
    site.solid(F, t - legT(m), t + legT(m), s - legW(m), s + legW(m), a, b);
  }
  site.solid(F, t - 1, t + 1, -10, 10, above[0], top - 3);
  site.solid(F, t - 1, t + 1, -12, 12, base, below[2] + 1.5, 'metal', false);
  site.solid(F, t - 8, t + 8, -20, 20, sea - 8, base, 'concrete');
  site.lamp(F.at(t, 0, top + 5.5), 3, 2.2, 1, 0, t);
  for (const sd of [-1, 1]) site.lamp(F.at(t, sd * 22, sea + 5), 4, 0.8, 0);
}

function centerAnchorage(site: Site, F: Frame, t: number, deckY: number, cableTop: number) {
  const sea = site.sea, c = site.chunk(700, 3200), under = deckY - GAP - 1.4;
  c.all((g, lod) => {
    g.solid = true; g.glowId = 1; g.glowFn = (p) => 0.05 + 0.3 * Math.exp(-Math.max(0, p[1] - sea) / 30);
    g.use(CONC);
    // caisson plinth, battered shaft, upper block
    g.loft(F, [{ y: sea - 8, pts: rect(t, 0, 31, 15.5, 2) }, { y: sea + 14, pts: rect(t, 0, 30, 14.5, 2) }, { y: sea + 16, pts: rect(t, 0, 27, 13.5, 1.5) }, { y: under, pts: rect(t, 0, 24, 13, 1.5) }]);
    if (lod < 2) {
      for (const sd of [-1, 1]) for (let i = -3; i <= 3; i++) {
        const x = t + i * 6.5;
        g.loft(F, [{ y: sea + 16, pts: rect(x, sd * 13.6, 1.3, 0.8) }, { y: under - 4, pts: rect(t + i * 6, sd * 13.1, 1.1, 0.7) }]);
      }
      g.prism(F, rect(t, 0, 25, 14, 1.5), under - 4, under, true, true);
      g.use(mat(L.Paint, 0x3a3530), 0.8); g.prism(F, rect(t, 0, 34, 19.5, 5), sea - 3, sea + 3.5); g.use(CONC);
    }
    // side walls carrying the A-frame housing past the decks
    for (const sd of [-1, 1]) {
      const s0 = sd * 10.4, s1 = sd * 13.2;
      g.use(CONC_L);
      g.extrudeS(F, [[t - 22, under - 1], [t + 22, under - 1], [t + 20, deckY + 3], [t + 15, cableTop + 1], [t - 15, cableTop + 1], [t - 20, deckY + 3]], Math.min(s0, s1), Math.max(s0, s1));
      if (lod < 2) { g.use(CONC); for (let i = -2; i <= 2; i++) g.box(F, t + i * 7 - 0.8, t + i * 7 + 0.8, sd * 13.2, sd * 13.8, under, deckY + 4); }
      g.use(STEEL_P); g.param = 1;
      g.box(F, t - 15.5, t + 15.5, sd * 9.6, sd * 13.6, cableTop + 1, cableTop + 2);
      for (const e of [-1, 1]) g.box(F, t + e * 13, t + e * 17, sd * HALF - 1, sd * HALF + 1.2, cableTop - 1.5, cableTop + 1);
      g.param = 0;
    }
    // roof over the upper deck
    g.use(STEEL_P, 0.9); g.param = 1;
    g.extrudeS(F, [[t - 14, deckY + 7], [t + 14, deckY + 7], [t + 14, cableTop + 1.5], [t + 6, cableTop + 5], [t - 6, cableTop + 5], [t - 14, cableTop + 1.5]], -10.5, 10.5);
    g.param = 0; g.glowFn = null;
  });
  site.solid(F, t - 26, t + 26, -13.5, 13.5, sea - 8, under, 'concrete');
  for (const sd of [-1, 1]) site.solid(F, t - 20, t + 20, sd * 11.8 - 1.4, sd * 11.8 + 1.4, under, cableTop + 2, 'concrete');
  site.solid(F, t - 14, t + 14, -10.5, 10.5, deckY + 7, cableTop + 3);
}

/** Yerba Buena anchorage: concrete housings flanking the decks where the cables enter the rock. */
function yerbaBuena(site: Site, F: Frame, t: number, deckY: number, end: number) {
  const c = site.chunk(600, 2800), f = Math.min(site.foot(F, t - 15, 0, 15), deckY - 40), under = deckY - GAP - 1.4;
  c.all((g, lod) => {
    g.solid = true; g.glowId = 1; g.glowFn = () => 0.12;
    g.use(CONC);
    g.prism(F, rect((t - 20 + end) / 2, 0, (end - t + 20) / 2, 12, 1), f, under);
    for (const sd of [-1, 1]) {
      const a = Math.min(sd * 10.3, sd * 17), b = Math.max(sd * 10.3, sd * 17);
      g.use(CONC);
      g.extrudeS(F, [[t - 22, f], [end, f], [end, deckY + 1.2], [t + 12, deckY + 1.2], [t + 6, deckY + 5], [t - 8, deckY + 5], [t - 16, deckY - 2], [t - 22, deckY - 14]], a, b);
      if (lod < 2) {
        g.use(CONC_L);
        for (let x = t - 12; x < end - 2; x += 6) g.box(F, x, x + 1.6, sd * 17, sd * 17.7, f, deckY - 1);
        g.box(F, t - 8.5, t + 6.5, a - 0.4, b + 0.4, deckY + 5, deckY + 5.8);
      }
      g.use(STEEL_P);
      g.tube([F.at(t - 13, sd * HALF, deckY + 3.6), F.at(t - 7, sd * (HALF + 0.6), deckY + 1.2)], 0.9, lod ? 6 : 10, true);
    }
    g.glowFn = null;
  });
  site.solid(F, t - 20, end, -12, 12, f, under, 'concrete');
  for (const sd of [-1, 1]) site.solid(F, t - 14, end, sd * 13.65 - 3.35, sd * 13.65 + 3.35, f, deckY + 1.2, 'concrete');
}
