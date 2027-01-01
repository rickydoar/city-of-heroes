import { L, ellipse, mat, rect, v3 } from './builder';
import { GEO } from './geo';
import { abutment } from './goldenGate';
import { Site, barrier, lampPost, road, stations, strip, sweep } from './kit';
import { railing } from './parts';
import { Frame, Path, V2, V3, clamp, lerp, profile, smooth, unflat } from './path';

const WHITE = mat(L.Paint, 0xc4c6c4);
const WHITE_D = mat(L.Paint, 0xa9acab);
const LINK = mat(L.Paint, 0x8d9294);
const CABLE = mat(L.Cable, 0xc0c2c0);
const ROPE = mat(L.Paint, 0xb4b6b4);
const CONC = mat(L.Concrete, 0xa29e96);
const CONC_D = mat(L.Concrete, 0x8e8a83);
const ASPH = mat(L.Asphalt, 0x55534f);
const WALK = mat(L.Walk, 0x9a968e);

const HALF = 12.6; // each box girder ~25 m
const TOP = 160;
const W2 = -180, E2 = 385;

export function buildBayEast(site: Site) {
  const G = GEO.bbe, sea = site.sea;
  const F = new Frame(G.tower[0], G.tower[1], G.dir[0], G.dir[1]);
  const decks = [{ P: new Path(unflat(G.eb), 5), side: 1 }, { P: new Path(unflat(G.wb), 5), side: -1 }];
  const out: { P: Path; tT: number }[] = [];
  const yT = sea + 58;

  for (const { P, side } of decks) {
    const tT = P.nearest(F.ox, F.oz);
    // start side by side on the island where the real stacked decks have parted
    P.shift((t) => side * 13.5 * (1 - smooth(60, 330, t)));
    const gA = site.ground(P.px[0], P.pz[0]), gB = site.ground(P.px[P.n - 1], P.pz[P.n - 1]);
    P.setHeights(profile([[0, gA], [tT + W2, yT + 1.5], [tT, yT], [tT + E2, yT - 9], [tT + 1500, sea + 27], [P.t1 - 500, sea + 12], [P.t1, gB]]));
    P.fitGround(site.ground, 11, 300, 400);
    out.push({ P, tT });

    const a = tT + W2, b = tT + E2 + 49;
    // skyway piers every 160 m, shorter bents on the island transition
    const piers: number[] = [];
    for (let t = a - 75; t > 60; t -= 75) piers.push(t);
    const nSky = Math.round((P.t1 - 120 - b) / 160);
    for (let i = 1; i <= nSky; i++) piers.push(lerp(b, P.t1 - 120, i / nSky));
    const all = [...piers, a, tT + E2, b].sort((x, y) => x - y);
    const depth = (t: number) => {
      if (t >= a && t <= b) return 5.5;
      if (t < a) return 3.2;
      let d = 1e9; for (const p of all) d = Math.min(d, Math.abs(p - t));
      const k = clamp(1 - d / 80, 0, 1);
      const taper = lerp(1, 0.55, smooth(P.t1 - 900, P.t1 - 100, t));
      return (5.2 + 4.3 * k * k) * taper;
    };
    const bike = side > 0 ? 5 : 0; // shared path on the south side of the eastbound deck

    const cuts = [0, ...all.filter((t) => t > 20), P.t1];
    const segAt: { t1: number; id: number }[] = [];
    let c = site.chunk(350, 1800), run = 0;
    for (let i = 0; i < cuts.length - 1; i++) {
      const n = Math.max(1, Math.round((cuts[i + 1] - cuts[i]) / 80));
      if (cuts[i + 1] - cuts[i] < 1) continue;
      for (let j = 0; j < n; j++) {
        const t0 = lerp(cuts[i], cuts[i + 1], j / n), t1 = lerp(cuts[i], cuts[i + 1], (j + 1) / n);
        if (run > 300) { c = site.chunk(350, 1800); run = 0; }
        run += t1 - t0;
        const sas = t0 >= a - 1 && t1 <= b + 1;
        const mid = P.at((t0 + t1) / 2, 0);
        const id = site.segment(P, t0, t1, HALF, sas ? WHITE : CONC, mid[1] - site.ground(mid[0], mid[2]) > 15 && Math.abs((t0 + t1) / 2 - tT) > 60);
        segAt.push({ t1, id }); c.setSeg(id);
        const fine = stations(t0, t1, 10), coarse = stations(t0, t1, 27);
        c.all((g, lod) => {
          const ts = lod === 0 ? fine : coarse;
          road(g, P, ts, 12.1, 2, ASPH, 0.9, 2);
          g.use(sas ? WHITE : CONC, 0.92); g.glowId = 2; g.glow = sas ? 0.12 : 0.02;
          sweep(g, P, ts, (t): V2[] => {
            const d = depth(t);
            return sas
              ? [[-HALF, -0.02], [-HALF, -1.6], [-HALF + 4.5, -d], [HALF - 4.5, -d], [HALF, -1.6], [HALF, -0.02]]
              : [[-HALF, -0.02], [-HALF, -0.45], [-6.5, -1.3], [-4.6, -d], [4.6, -d], [6.5, -1.3], [HALF, -0.45], [HALF, -0.02]];
          }, false);
          g.glow = 0;
          if (lod < 2) for (const sd of [-1, 1]) barrier(g, P, ts, sd * 12.3, CONC, lod, 0.95);
          if (bike) {
            g.use(WALK); strip(g, P, ts, HALF, HALF + bike, -0.3);
            g.use(sas ? WHITE_D : CONC_D, 0.7);
            sweep(g, P, ts, [[HALF - 0.5, -1.2], [HALF + bike, -0.7], [HALF + bike, -0.3], [HALF, -0.3]], false);
            if (lod === 0) for (const t of fine) g.beam(P.at(t, HALF - 3, -3.5), P.at(t, HALF + bike - 0.5, -0.8), 0.3, 0.4);
          }
          if (sas && side > 0 && lod < 2) {
            // cross beams tying the two girders
            g.use(WHITE_D, 0.8);
            for (let t = Math.ceil(t0 / 30) * 30; t < t1; t += 30) {
              if (Math.abs(t - tT) < 12) continue;
              g.beam(P.at(t, -HALF + 1, -3), P.at(t, -HALF - 17.5, -3), 4, 3.5);
            }
          }
        });
        if (bike) railing(c, P, t0, t1, HALF + bike - 0.1, -0.3, WHITE, 1, 1.4);
        for (let k = Math.ceil(t0 / 60); k * 60 < t1; k++)
          c.each([0, 1], (g, lod) => lampPost(g, lod === 0 ? site : null, P, k * 60, -side * 12.4, -side, 13, 2.2, WHITE_D, 2, lod));
      }
    }
    const segOf = (t: number) => { let lo = 0, hi = segAt.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (segAt[m].t1 < t) lo = m + 1; else hi = m; } return segAt[lo].id; };
    site.col.addDeck({ path: P, left: () => 12.1, right: () => 12.1 + bike, maxHalf: 18, depth, rail: 1.1, seg: segOf, open: (t) => t < 6 || t > P.t1 - 6, lift: bike ? (_t, s) => (s > HALF ? -0.3 : 0) : undefined });

    // piers
    let pc = site.chunk(500, 2600), cnt = 0;
    for (const t of piers) {
      if (++cnt % 6 === 0) pc = site.chunk(500, 2600);
      const B = P.frame(t), y1 = P.y(t) - depth(t) + 0.2, gy = site.ground(B.ox, B.oz), f = Math.max(gy, sea - 10) - 4;
      if (y1 - gy < 3) continue;
      const sky = t > b;
      pc.all((g, lod) => {
        g.solid = true; g.use(CONC, 0.95);
        if (sky) {
          const ch = lod === 2 ? 0 : 1.2;
          g.loft(B, [{ y: f, pts: rect(0, 0, 3.6, 4.6, ch) }, { y: y1 - 6, pts: rect(0, 0, 3.0, 4.0, ch) }, { y: y1, pts: rect(0, 0, 3.6, 4.8, ch) }], false);
          if (lod === 0) { g.use(CONC_D, 0.7); for (const sd of [-1, 1]) g.box(B, sd * 3.0, sd * 3.45, -0.8, 0.8, Math.max(f, sea + 4), y1 - 7); g.use(CONC); }
          if (gy < sea + 1) g.prism(B, lod === 2 ? rect(0, 0, 8, 10) : [[-9, 0], [-5, -11], [5, -11], [9, 0], [5, 11], [-5, 11]], sea - 6, sea + 3.5);
        } else {
          for (const sd of [-1, 1]) g.loft(B, [{ y: f, pts: rect(0, sd * 5.5, 1.5, 1.5, lod ? 0 : 0.4) }, { y: y1, pts: rect(0, sd * 5.5, 1.5, 2.2, lod ? 0 : 0.4) }], false);
          g.box(B, -1.7, 1.7, -9, 9, y1 - 2.2, y1);
        }
      });
      if (sky) { site.solid(B, -3.3, 3.3, -4.3, 4.3, f, y1, 'concrete', false); if (gy < sea + 1) site.solid(B, -7, 7, -10, 10, sea - 6, sea + 3.5, 'concrete'); }
      else for (const sd of [-1, 1]) site.solid(B, -1.5, 1.5, sd * 5.5 - 1.5, sd * 5.5 + 1.5, f, y1, 'concrete', false);
    }
    const ac = site.chunk(300, 1500);
    abutment(ac, P, 0, 1, HALF, CONC); abutment(ac, P, P.t1, -1, HALF, CONC);
  }

  const [E, Wb] = out;
  const deckY = (t: number) => E.P.y(E.tT + t);
  tower(site, F, deckY(0));

  // ---- single looped main cable ----
  const saddle = sea + TOP - 9, edge = 20.8 + HALF + 0.6;
  const cable = (t: number, sd: number): V3 => {
    const east = t >= 0, L1 = east ? E2 : -W2, u = clamp(Math.abs(t) / L1, 0, 1);
    const yEnd = deckY(east ? E2 : W2) + (east ? -1.5 : -2.5);
    const y = yEnd + (saddle - yEnd) * (1 - u) ** (east ? 1.75 : 1.45);
    const sEnd = east ? edge : edge - 1;
    const s = lerp(1.6, sEnd, east ? 1 - (1 - u) ** 1.5 : Math.sin(u * Math.PI / 2) ** 0.8);
    return F.at(t, sd * s, y);
  };
  const cc = site.chunk(600, 3000);
  for (const sd of [-1, 1]) {
    cc.all((g, lod) => {
      g.solid = true; g.use(CABLE); g.glow = 0.7; g.glowId = 2;
      const n = [60, 36, 18][lod];
      const pts: V3[] = [];
      for (let i = 0; i <= n; i++) pts.push(cable(lerp(W2, E2, i / n), sd));
      g.tube(pts, 0.39 + lod * 0.12, [10, 6, 4][lod]); g.glow = 0;
      // anchorage housings at E2
      g.use(WHITE); const e = cable(E2, sd);
      g.box(F, E2 - 6, E2 + 14, sd * (edge - 2), sd * (edge + 1.2), e[1] - 3, e[1] + 1.5);
    });
    const D = sd > 0 ? E : Wb;
    for (let t = W2 + 20; t <= E2 - 40; t += 10) {
      if (Math.abs(t) < 15) continue;
      const top = cable(t, sd), bot = D.P.at(D.tT + t, sd * (HALF + 0.3), -0.6);
      if (top[1] - bot[1] < 4) continue;
      const id = site.segs.find((s) => s.path === D.P && D.tT + t >= s.t0 && D.tT + t <= s.t1)?.id ?? 0;
      cc.w.segId = id;
      cc.w.add(bot, top, 0.09, ROPE, 1, 0.9);
      const g = cc.g[0]; g.segId = id; g.use(WHITE_D);
      const dir = v3.norm(v3.sub(top, bot));
      g.tube([bot, v3.mad(bot, dir, 2.2)], 0.2, 6, true);
      g.tube([v3.mad(top, dir, -0.6), v3.mad(top, dir, 0.3)], 0.55, 8, true);
      g.segId = 0;
    }
    for (let t = W2 + 15; t < E2 - 10; t += 22) { const p = cable(t, sd); site.lamp([p[0], p[1] + 0.8, p[2]], 2, 0.6, 0); }
  }
  cc.w.segId = 0;

  // ---- W2 counterweight pier and E2 bent ----
  const pc = site.chunk(600, 3000);
  {
    const y = deckY(W2), f = Math.min(site.foot(F, W2, 0, 30), y - 30);
    pc.all((g, lod) => {
      g.solid = true; g.use(CONC); g.glow = 0.08; g.glowId = 2;
      g.loft(F, [{ y: y - 16, pts: rect(W2, 0, 9, 30, 3) }, { y: y - 6, pts: rect(W2, 0, 12, 35, 3) }, { y: y - 1.2, pts: rect(W2, 0, 12, 35, 3) }], true, true);
      for (const s of [-26, -12, 12, 26]) g.loft(F, [{ y: f, pts: rect(W2, s, 4, 3.5, 1) }, { y: y - 14, pts: rect(W2, s, 3.5, 3, 1) }]);
      const y2 = deckY(E2) - 5.3;
      for (const sd of [-1, 1]) {
        g.loft(F, [{ y: sea - 8, pts: rect(E2, sd * 20.8, 4.5, 7, lod ? 0 : 1.5) }, { y: y2 - 5, pts: rect(E2, sd * 20.8, 3.8, 6, lod ? 0 : 1.2) }, { y: y2, pts: rect(E2, sd * 20.8, 4.5, 9, lod ? 0 : 1.2) }]);
        g.prism(F, rect(E2, sd * 20.8, 10, 13, 4), sea - 6, sea + 4);
      }
      g.box(F, E2 - 3, E2 + 3, -20, 20, y2 - 6, y2);
      g.glow = 0;
    });
    site.solid(F, W2 - 11, W2 + 11, -33, 33, y - 16, y - 1.2, 'concrete', false);
    for (const s of [-26, -12, 12, 26]) site.solid(F, W2 - 3.7, W2 + 3.7, s - 3.2, s + 3.2, f, y - 14, 'concrete', false);
    for (const sd of [-1, 1]) { site.solid(F, E2 - 4, E2 + 4, sd * 20.8 - 6.5, sd * 20.8 + 6.5, sea - 8, deckY(E2) - 5.3, 'concrete', false); site.solid(F, E2 - 10, E2 + 10, sd * 20.8 - 13, sd * 20.8 + 13, sea - 6, sea + 4, 'concrete'); }
  }
  return { eb: E.P, wb: Wb.P };
}

/** Four tapering pentagonal shafts joined by shear links. */
function tower(site: Site, F: Frame, deckY: number) {
  const sea = site.sea, c = site.chunk(800, 3500), base = sea + 6, top = sea + TOP;
  const R = (y: number) => { const u = (y - base) / (top - base); return lerp(6.6, 3.9, u) + 2.2 * (1 - u) ** 6; };
  const gap = (y: number) => lerp(1.5, 0.9, (y - base) / (top - base));
  const shaft = (y: number, i: number, j: number): V2[] => {
    const r = R(y), g = gap(y), k = r * 0.55;
    return ([[g, g], [r, g], [r, k], [k, r], [g, r]] as V2[]).map(([a, b]) => [a * i, b * j]);
  };
  c.all((g, lod) => {
    g.solid = true;
    g.use(CONC); g.loft(F, [{ y: sea - 8, pts: ellipse(0, 0, 13, 13, lod ? 8 : 16) }, { y: base, pts: ellipse(0, 0, 12, 12, lod ? 8 : 16) }], true, false, lod < 2);
    g.glowId = 2; g.glowFn = (p) => 0.35 + 0.9 * Math.exp(-Math.max(0, p[1] - base) / 50) + 0.6 * Math.exp(-Math.abs(p[1] - deckY) / 30);
    g.use(WHITE);
    const n = lod === 0 ? 14 : 6;
    for (const i of [-1, 1]) for (const j of [-1, 1])
      g.loft(F, Array.from({ length: n + 1 }, (_, q) => { const y = lerp(base, top - 4, (q / n) ** 1.3); return { y, pts: shaft(y, i, j) }; }));
    // shear links
    g.use(LINK, 0.75);
    for (let y = base + 10; y < top - 22; y += lod === 2 ? 20 : 10) {
      const r = R(y) * 0.8, gp = gap(y) + 0.2;
      g.box(F, -r, r, -gp, gp, y, y + 3.2); g.box(F, -gp, gp, -r, r, y, y + 3.2);
    }
    // grillage and saddle head
    g.use(WHITE);
    g.loft(F, [{ y: top - 20, pts: rect(0, 0, 3.6, 3.6, 1.5) }, { y: top - 6, pts: rect(0, 0, 3.8, 3.8, 1.5) }, { y: top - 1.5, pts: rect(0, 0, 2.6, 2.6, 1) }, { y: top, pts: rect(0, 0, 1.2, 1.2, 0.4) }], true, true);
    g.glowFn = null;
  });
  for (let i = 0; i < 4; i++) { const a = lerp(base, top, i / 4), b = lerp(base, top, (i + 1) / 4), r = R((a + b) / 2) * 0.9; site.solid(F, -r, r, -r, r, a, b); }
  site.solid(F, -11, 11, -11, 11, sea - 8, base, 'concrete');
  site.lamp(F.at(0, 0, top + 1.5), 3, 2.4, 1);
}
