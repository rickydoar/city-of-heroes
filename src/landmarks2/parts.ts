import { Geo, L, Mat, rect, v3 } from './builder';
import { Chunk, boxSec, stations, strip, sweep, wall } from './kit';
import { Frame, Path, V2, V3 } from './path';

export interface TrussOpts {
  half: number; top: number; bot: number | ((t: number) => number); panel: number; m: Mat;
  chord?: [number, number]; web?: number; verticals?: boolean; floor?: boolean; lateral?: boolean; sway?: boolean;
  /** K or X bracing instead of Warren */
  style?: 'warren' | 'pratt';
  glow?: number; glowId?: number;
}

/** Stiffening truss pair with floor beams and lateral bracing, at three LODs. */
export function truss(c: Chunk, P: Path, t0: number, t1: number, o: TrussOpts) {
  const bot = typeof o.bot === 'number' ? () => o.bot as number : o.bot;
  const [cw, ch] = o.chord ?? [0.9, 1.0];
  const web = o.web ?? 0.5;
  const ts = stations(t0, t1, o.panel);
  const coarse = stations(t0, t1, o.panel * 3);
  c.all((g, lod) => {
    g.glow = o.glow ?? 0; g.glowId = o.glowId ?? 0;
    const st = lod === 0 ? ts : coarse;
    for (const sd of [-1, 1]) {
      const s = sd * o.half;
      g.use(o.m, 0.95);
      if (lod < 2) {
        sweep(g, P, st, boxSec(s, o.top, cw, ch));
        g.use(o.m, 0.8);
        sweep(g, P, st, (t) => boxSec(s, bot(t), cw, ch));
      }
      if (lod === 0) {
        // cover plates
        g.use(o.m, 1);
        sweep(g, P, st, boxSec(s, o.top + ch / 2, cw + 0.16, 0.08), true);
        sweep(g, P, st, (t) => boxSec(s, bot(t) - ch / 2, cw + 0.16, 0.08), true);
      }
      if (lod === 2) {
        g.use({ layer: L.Grate, c: o.m.c }, 0.85); g.param = 2;
        const pl = (t1 - t0) / (ts.length - 1);
        const uv = (t: number, k: number): V2 => [(t - t0) / pl + Math.round(t0 / pl), k];
        wall(g, P, coarse, s, (t) => bot(t) - ch / 2, s, o.top + ch / 2, sd, uv);
        wall(g, P, coarse, s, (t) => bot(t) - ch / 2, s, o.top + ch / 2, -sd, uv);
        g.param = 0;
        continue;
      }
      for (let i = 0; i < ts.length - 1; i++) {
        const a = ts[i], b = ts[i + 1];
        const [ux, uz] = P.dir(a); const out: V3 = [-uz, 0, ux];
        const A0 = P.at(a, s, bot(a)), A1 = P.at(a, s, o.top), B0 = P.at(b, s, bot(b)), B1 = P.at(b, s, o.top);
        const flip = o.style === 'pratt' ? false : (i + Math.round(t0 / o.panel)) % 2 === 1;
        g.use(o.m, 0.85);
        const [d0, d1] = flip ? [A1, B0] : [A0, B1];
        if (lod === 0) {
          g.ibeam(d0, d1, web * 1.1, web * 1.3, out);
          if (o.verticals !== false) g.ibeam(A0, A1, web, web * 1.1, out);
          // gusset plates
          g.use(o.m, 0.9);
          for (const [p, k] of [[A0, 1], [A1, -1]] as [V3, number][]) {
            const q: V3 = [p[0] + out[0] * sd * (cw / 2 + 0.03), p[1] + k * 0.35, p[2] + out[2] * sd * (cw / 2 + 0.03)];
            g.obox(q, [ux * 1.0, 0, uz * 1.0], [0, 0.75, 0], [out[0] * 0.04, 0, out[2] * 0.04]);
          }
        } else {
          g.beam(d0, d1, web * 1.2, web * 1.2, out);
          if (o.verticals !== false) g.beam(A0, A1, web, web, out);
        }
      }
    }
    if (lod < 2) {
      for (let i = 0; i < ts.length - 1; i++) {
        const a = ts[i], b = ts[i + 1], h = o.half;
        if (o.floor !== false) {
          g.use(o.m, 0.55);
          if (lod === 0) {
            g.ibeam(P.at(a, -h, o.top - 0.9), P.at(a, h, o.top - 0.9), 0.5, 1.8);
            const m = (a + b) / 2;
            g.beam(P.at(m, -h, o.top - 0.5), P.at(m, h, o.top - 0.5), 0.3, 0.8);
          } else if (i % 2 === 0) g.beam(P.at(a, -h, o.top - 0.9), P.at(a, h, o.top - 0.9), 0.5, 1.6);
        }
        if (o.lateral !== false) {
          g.use(o.m, 0.7);
          if (lod === 0 || i % 2 === 0) {
            const bb = lod === 0 ? b : ts[Math.min(ts.length - 1, i + 2)];
            g.beam(P.at(a, -h, bot(a)), P.at(a, h, bot(a)), 0.45, 0.6);
            g.beam(P.at(a, -h, bot(a)), P.at(bb, h, bot(bb)), 0.35, 0.4);
            g.beam(P.at(a, h, bot(a)), P.at(bb, -h, bot(bb)), 0.35, 0.4);
          }
        }
        if (o.sway && lod === 0 && i % 2 === 0) {
          g.use(o.m, 0.6);
          for (const sd of [-1, 1]) g.beam(P.at(a, sd * h, bot(a) + 0.5), P.at(a, sd * (h - 5), o.top - 1.6), 0.35, 0.4);
        }
      }
      if (lod === 0 && o.floor !== false) {
        g.use(o.m, 0.5);
        for (let s = -o.half + 2.5; s < o.half - 1; s += 3) sweep(g, P, coarse, boxSec(s, o.top - 0.45, 0.25, 0.7), false);
      }
    } else if (o.lateral !== false) {
      g.use({ layer: L.Grate, c: o.m.c }, 0.6); g.param = 2;
      const pl = o.half;
      let prev = -1;
      for (const t of coarse) {
        const base = g.count;
        g.vert(P.at(t, -o.half, bot(t)), [0, -1, 0], t / pl, 0, true); g.vert(P.at(t, o.half, bot(t)), [0, -1, 0], t / pl, 1, true);
        if (prev >= 0) g.quadI(prev, base, base + 1, prev + 1);
        prev = base;
      }
      g.param = 0;
    }
    g.glow = 0;
  });
}

/** Deck slab edge and underside. */
export function slab(g: Geo, P: Path, ts: number[], l: number, r: number, top: number, th: number, m: Mat) {
  g.use(m, 0.5); strip(g, P, ts, -l, r, top - th, true);
  g.use(m, 0.85); wall(g, P, ts, r, top - th, r, top, 1); wall(g, P, ts, -l, top - th, -l, top, -1);
}

/** Railing: real posts and rails up close, balusters as a cut-out card. */
export function railing(c: Chunk, P: Path, t0: number, t1: number, sAt: number | ((t: number) => number), y: number, m: Mat, kind: 0 | 1 = 0, h = 1.25) {
  const s = typeof sAt === 'number' ? () => sAt : sAt;
  const ts = stations(t0, t1, 3.81), coarse = stations(t0, t1, 15);
  c.each([0, 1], (g, lod) => {
    g.use(m);
    sweep(g, P, coarse, (t) => boxSec(s(t), y + h, 0.16, 0.12));
    if (lod === 0) {
      sweep(g, P, coarse, (t) => boxSec(s(t), y + 0.12, 0.1, 0.1));
      for (const t of ts) g.beam(P.at(t, s(t), y), P.at(t, s(t), y + h + 0.05), 0.14, 0.14, [1, 0, 0], true);
    }
    g.use({ layer: L.Grate, c: m.c }, 0.9); g.param = kind;
    const uv = (t: number, k: number): V2 => [t, k * 1.2];
    wall(g, P, coarse, s, y, s, y + h, 1, uv); wall(g, P, coarse, s, y, s, y + h, -1, uv);
    g.param = 0;
  });
}

/** Stepped art-deco concrete pylon. */
export function decoPylon(g: Geo, F: Frame, t: number, s: number, ht: number, hs: number, y0: number, y1: number, m: Mat, lod: number, side: number) {
  g.use(m);
  const ch = lod === 0 ? 0.25 : 0;
  g.prism(F, rect(t, s, ht, hs, ch), y0, y1 - 6);
  g.prism(F, rect(t, s, ht * 0.72, hs * 0.9, ch), y1 - 6, y1 - 2.5);
  g.prism(F, rect(t, s, ht * 0.42, hs * 0.8, ch), y1 - 2.5, y1);
  if (lod < 2) {
    // raised central pier on the outer face and a recessed slot
    g.prism(F, rect(t, s + side * hs, ht * 0.45, 0.5, ch), y0, y1 - 4);
    if (lod === 0) {
      g.use({ layer: m.layer, c: [m.c[0] * 0.55, m.c[1] * 0.55, m.c[2] * 0.55] }, 0.6);
      g.box(F, t - 0.5, t + 0.5, s + side * (hs + 0.5), s + side * (hs + 0.53), y1 - 26, y1 - 8);
      g.use(m);
      for (const k of [-1, 1]) g.box(F, t + k * 0.5, t + k * 0.9, s + side * hs, s + side * (hs + 0.75), y1 - 27, y1 - 7);
      for (const k of [-1, 1]) g.box(F, t + k * ht, t + k * (ht + 0.35), s - hs * 0.5, s + hs * 0.5, y0, y1 - 8);
    }
  }
}

/** Braced steel bent tower supporting an approach viaduct. */
export function bent(g: Geo, F: Frame, half: number, len: number, y0: number, y1: number, m: Mat, conc: Mat, lod: number) {
  const H = y1 - y0; if (H < 3) return;
  const cs: V2[] = [[-len / 2, -half], [len / 2, -half], [len / 2, half], [-len / 2, half]];
  g.use(conc);
  for (const [a, b] of cs) g.prism(F, rect(a, b, 2, 2, lod ? 0 : 0.3), y0 - 6, y0 + 2);
  g.use(m, 0.9);
  for (const [a, b] of cs) lod === 0 ? g.ibeam(F.at(a, b, y0 + 2), F.at(a, b, y1), 1.3, 1.3, [F.ux, 0, F.uz]) : g.beam(F.at(a, b, y0 + 2), F.at(a, b, y1), 1.4, 1.4, [F.ux, 0, F.uz]);
  const n = Math.max(1, Math.round((H - 2) / 11));
  for (let i = 0; i < n; i++) {
    const ya = y0 + 2 + ((H - 2) * i) / n, yb = y0 + 2 + ((H - 2) * (i + 1)) / n;
    for (let k = 0; k < 4; k++) {
      const p = cs[k], q = cs[(k + 1) % 4], w = lod === 0 ? 0.5 : 0.7;
      g.beam(F.at(p[0], p[1], yb), F.at(q[0], q[1], yb), w, w * 1.3);
      if (lod < 2 || k % 2 === 0) {
        g.beam(F.at(p[0], p[1], ya), F.at(q[0], q[1], yb), w * 0.8, w * 0.8);
        g.beam(F.at(q[0], q[1], ya), F.at(p[0], p[1], yb), w * 0.8, w * 0.8);
      }
    }
  }
}

/** X-braced panel between two points columns in the (s,y) plane. */
export function xbrace(g: Geo, F: Frame, t: number, s0a: number, s1a: number, s0b: number, s1b: number, ya: number, yb: number, w: number, d: number, lod: number) {
  const up: V3 = [F.ux, 0, F.uz];
  const A = F.at(t, s0a, ya), B = F.at(t, s1b, yb), C = F.at(t, s1a, ya), D = F.at(t, s0b, yb);
  if (lod === 0) { g.ibeam(A, B, w, d, up, 0.12); g.ibeam(C, D, w, d, up, 0.12); }
  else { g.beam(A, B, w, d, up); g.beam(C, D, w, d, up); }
  if (lod < 2) {
    const M = v3.mix(A, B, 0.5);
    g.obox(M, [F.ux * (d / 2 + 0.1), 0, F.uz * (d / 2 + 0.1)], [0, w * 1.3, 0], [-F.uz * w * 1.3, 0, F.ux * w * 1.3]);
  }
}
