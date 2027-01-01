// Plan layout of Oracle Park, derived from the OSM footprints in geo.json.
import { type P2, toPts, centroid, obb } from '../builder';
import type { Geo } from '../types';
import { add, sub, dot, dist, norm, lerp2, lerp, perp, cross2, station, type Station } from './oracleParkKit';

/** Nominal depth of the grandstand cross-section. */
export const D = 54;

export interface Layout {
  home: P2; fwd: P2; right: P2;
  F: (x: number, y: number) => P2;      // field -> plan
  toF: (p: P2) => P2;                   // plan -> field
  lfPole: P2; rfPole: P2; cf: P2; rcf: P2;
  lfDir: P2; lfOut: P2; lfLen: number;
  L: (s: number, d: number) => P2;      // left-field frame
  cfDir: P2; cfOut: P2; cfLen: number;
  C: (s: number, d: number) => P2;      // centre-field frame
  cove0: P2; coveDir: P2; coveIn: P2;
  K: (s: number, d: number) => P2;      // cove frame, d inland
  king0: P2; kingDir: P2; kingIn: P2; kingLen: number;
  G: (s: number, d: number) => P2;      // King Street frame, d inland
  stations: Station[];
  /** Index ranges of the station list. */
  idx: { firstBase: number; home0: number; home1: number; third: number; corner: number; end: number };
  towers: { c: P2; w: number; rot: number }[];
  lights: { a: P2; c: P2 }[];
}

const nearest = (pts: P2[], p: P2) => pts.reduce((a, c) => (dist(c, p) < dist(a, p) ? c : a));
const ang = (v: P2) => Math.atan2(v[1], v[0]);
const dirv = (a: number): P2 => [Math.cos(a), Math.sin(a)];

export function layout(geo: Geo): Layout {
  const field = toPts(geo.field ?? []), ring = toPts(geo.ring), parts = (geo.parts ?? []).map((p) => toPts(p.rings[0]));
  const arc = parts[0];
  const f = (x: number, z: number) => nearest(field, [x, z]);
  const r = (x: number, z: number) => nearest(ring, [x, z]);
  const a = (x: number, z: number) => nearest(arc, [x, z]);

  const home: P2 = [-49.5, 27];
  const fwd = dirv((-5 * Math.PI) / 180), right = perp(fwd);
  const F = (x: number, y: number): P2 => add(add(home, right, x), fwd, y);
  const toF = (p: P2): P2 => { const w = sub(p, home); return [dot(w, right), dot(w, fwd)]; };

  const lf0 = f(16.6, -45.3), cf = f(57.3, -4.9), rcf = f(62.6, 55.2), rf0 = f(16.9, 78.7);
  const lfDir = norm(sub(cf, lf0)), lfOut: P2 = [lfDir[1], -lfDir[0]];
  const lfPole = cross2(home, norm(sub(fwd, right)), lf0, lfDir);
  const rfPole = cross2(home, norm(add(fwd, right)), rcf, norm(sub(rf0, rcf)));
  const L = (s: number, d: number) => add(add(lfPole, lfDir, s), lfOut, d);
  const cfDir = norm(sub(rcf, cf)), cfOut: P2 = [cfDir[1], -cfDir[0]];
  const C = (s: number, d: number) => add(add(cf, cfDir, s), cfOut, d);

  const cove0 = r(-38.1, 117.1), coveDir = norm(sub(r(97.9, 46.4), cove0)), coveIn: P2 = [coveDir[1], -coveDir[0]];
  const K = (s: number, d: number) => add(add(cove0, coveDir, s), coveIn, d);
  const king0 = r(-147.3, 22.7), king1 = r(1, -127.2), kingDir = norm(sub(king1, king0)), kingIn = perp(kingDir);
  const G = (s: number, d: number) => add(add(king0, kingDir, s), kingIn, d);

  // ---- grandstand spine: the back edge of the upper deck ----
  const o1 = a(-98.6, 71.3), d1 = norm(sub(a(-38.1, 117.1), o1)), out1 = perp(d1);
  const t1 = a(-89.3, -26.1), d3 = norm(sub(a(-59.6, -57.2), t1)), out3: P2 = [d3[1], -d3[0]];
  const u1 = a(-52, -64), d4 = norm(sub(a(-2.5, -101.9), u1)), out4: P2 = [d4[1], -d4[0]];
  const tangentCentre = (p: P2, n: P2, dp: P2, q: P2, m: P2, dq: P2, R: number) => cross2(add(p, n, -R), dp, add(q, m, -R), dq);

  const st: Station[] = [];
  const R1 = 62, c1 = tangentCentre(o1, out1, d1, t1, out3, d3, R1);
  const a1 = ang(out1), a3 = ang(out3) + (ang(out3) < a1 ? Math.PI * 2 : 0), a4 = ang(out4) + (ang(out4) < a1 ? Math.PI * 2 : 0);
  const along1 = (p: P2) => dot(sub(p, o1), d1);
  const tStart = along1(add(c1, out1, R1));
  const line1 = (t: number): Station => station(add(add(o1, d1, t), out1, -D), add(o1, d1, t), D);
  // oblique end cut along the cove
  const cutPt = (d: number) => {
    const inset = d > 28 ? 1.5 : lerp(9, 1.5, d / 28);
    return cross2(add(o1, out1, d - D), d1, K(0, inset), coveDir);
  };
  st.push(cutPt);
  const tCut = along1(cutPt(D));
  const tMid = tCut - 4;
  const nFirst = Math.max(2, Math.round((tMid - tStart) / 12));
  for (let i = 0; i < nFirst; i++) st.push(line1(lerp(tMid, tStart, i / nFirst)));
  const home0 = st.length;
  const nHome = 8;
  for (let i = 0; i <= nHome; i++) { const v = dirv(lerp(a1, a3, i / nHome)); st.push(station(add(c1, v, R1 - D), add(c1, v, R1), D)); }
  const home1 = st.length - 1;
  const R2 = 80, c2 = tangentCentre(t1, out3, d3, u1, out4, d4, R2);
  const s0 = add(c1, out3, R1), s1 = add(c2, out3, R2);
  const n3 = Math.max(1, Math.round(dist(s0, s1) / 13));
  for (let i = 1; i <= n3; i++) { const o = lerp2(s0, s1, i / n3); st.push(station(add(o, out3, -D), o, D)); }
  const third = st.length;
  for (let i = 1; i <= 2; i++) { const v = dirv(lerp(a3, a4, i / 2)); st.push(station(add(c2, v, R2 - D), add(c2, v, R2), D)); }
  // left-field corner pivots just outside the foul pole and tapers
  const piv = L(1.5, -0.5), ri = 5.5;
  const R3 = dot(sub(u1, piv), out4);
  const s2 = add(c2, out4, R2), s3 = add(piv, out4, R3);
  const n4 = Math.max(1, Math.round(dist(s2, s3) / 13));
  for (let i = 1; i <= n4; i++) { const t = i / n4, o = lerp2(s2, s3, t); st.push(station(add(o, out4, -lerp(D, R3 - ri, t)), o, D)); }
  const corner = st.length - 1;
  let a5 = ang(lfOut); while (a5 < a4) a5 += Math.PI * 2;
  const nC = 6;
  for (let i = 1; i <= nC; i++) {
    const t = i / nC, v = dirv(lerp(a4, a5, t)), ro = lerp(R3, 38, t * t * (1.6 - 0.6 * t));
    st.push(station(add(piv, v, ri), add(piv, v, ro), D));
  }

  const towers = parts.slice(1).map((p) => ({ p, o: obb(p) })).filter((t) => Math.max(t.o.w, t.o.d) < 20)
    .map((t) => ({ c: centroid(t.p), w: Math.min(11.5, Math.min(t.o.w, t.o.d) - 1), rot: t.o.rot }));
  const lights = parts.slice(1).map((p) => ({ p, o: obb(p) })).filter((t) => Math.max(t.o.w, t.o.d) >= 20).map(({ o }) => {
    const ax: P2 = o.w > o.d ? [Math.cos(o.rot), -Math.sin(o.rot)] : [Math.sin(o.rot), Math.cos(o.rot)];
    const h = Math.max(o.w, o.d) / 2, c: P2 = [o.cx, o.cz];
    return { a: add(c, ax, -h), c: add(c, ax, h) };
  });

  return {
    home, fwd, right, F, toF, lfPole, rfPole, cf, rcf,
    lfDir, lfOut, lfLen: dist(lfPole, cf), L, cfDir, cfOut, cfLen: dist(cf, rcf), C,
    cove0, coveDir, coveIn, K, king0, kingDir, kingIn, kingLen: dist(king0, king1), G,
    stations: st, idx: { firstBase: 0, home0, home1, third, corner, end: st.length - 1 }, towers, lights,
  };
}
