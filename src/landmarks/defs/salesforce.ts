import { M, T, type Builder, type V2, type V3 } from '../kit';
import type { LandmarkDef } from '../types';

const H = 326, FL = 4.5, BASE = 13.5, CROWN = BASE + 59 * FL; // 279
const ALU = 0xd2d5d8, GLASS = 0x7d9cc0;
/** Half width: 53 m at the base (OSM outline) easing to 27 m at the top of the crown (OSM core part). */
const R = (y: number) => { const t = Math.min(1, Math.max(0, y / H)); return 26.5 - 13.1 * (0.18 * t + 0.82 * Math.pow(t, 2.3)); };
const EXP = 3.4;

/** Point on the superellipse plan; s in [0,1) around the perimeter, counter-clockwise from above. */
function pt(s: number, r: number, notch = 0): V2 {
  const a = s * Math.PI * 2, c = Math.cos(a), n = Math.sin(a);
  let x = Math.sign(c) * Math.pow(Math.abs(c), 2 / EXP) * r, z = -Math.sign(n) * Math.pow(Math.abs(n), 2 / EXP) * r;
  if (notch) { const k = 1 - notch / r; x *= k; z *= k; }
  return [x, z];
}
/** Perimeter samples evenly spaced by arc length, with a recessed slot at the middle of each face. */
function samples(n: number, slot: boolean) {
  const dense: V2[] = [], acc = [0], M_ = 720;
  for (let i = 0; i <= M_; i++) { dense.push(pt(i / M_, 26.5)); if (i) acc.push(acc[i - 1] + Math.hypot(dense[i][0] - dense[i - 1][0], dense[i][1] - dense[i - 1][1])); }
  const out: { s: number; d: number; u: number }[] = []; const per = acc[M_];
  let j = 0;
  for (let i = 0; i <= n; i++) {
    const u = (per * i) / n; while (j < M_ - 1 && acc[j + 1] < u) j++;
    const s = (j + (u - acc[j]) / (acc[j + 1] - acc[j])) / M_;
    if (slot && i % (n / 4) === 0) {
      const e = 1.3 / per;
      if (i > 0) { out.push({ s: s - e, d: 0, u: u - 1.3 }, { s: s - e * 0.8, d: 1.1, u: u - 1.0 }); }
      else out.push({ s: 0, d: 1.1, u: 0 });
      if (i < n) out.push({ s: s + e * 0.8, d: 1.1, u: u + 1.0 }, { s: s + e, d: 0, u: u + 1.3 }); else out.push({ s: 1, d: 1.1, u });
    } else out.push({ s, d: 0, u });
  }
  return { out, per };
}
type Smp = ReturnType<typeof samples>;

function skin(b: Builder, S: Smp, y0: number, y1: number, rows: number, grow: number, unit: number, v0 = 0) {
  const k = (Math.round(S.per / unit) * unit) / S.per, o = S.out;
  for (let j = 0; j < rows; j++) {
    const ya = y0 + ((y1 - y0) * j) / rows, yb = y0 + ((y1 - y0) * (j + 1)) / rows, ra = R(ya) + grow, rb = R(yb) + grow, sl = (ra - rb) / (yb - ya);
    const N = (s: number): V3 => { const p = pt(s - 0.002, ra), q = pt(s + 0.002, ra), dx = q[0] - p[0], dz = q[1] - p[1], l = Math.hypot(dx, dz); return [-dz / l, sl, dx / l]; };
    for (let i = 0; i < o.length - 1; i++) {
      const A = o[i], B = o[i + 1];
      const p0 = pt(A.s, ra, A.d), p1 = pt(B.s, ra, B.d), p2 = pt(B.s, rb, B.d), p3 = pt(A.s, rb, A.d);
      let n0 = N(A.s), n1 = N(B.s);
      if (A.d !== B.d) { const dx = p1[0] - p0[0], dz = p1[1] - p0[1], l = Math.hypot(dx, dz) || 1; n0 = n1 = [-dz / l, 0, dx / l]; }
      const V = (p: V2, y: number, n: V3, u: number) => b.vert(p[0], y, p[1], n[0], n[1], n[2], u * k, y - v0);
      V(p0, ya, n0, A.u); V(p1, ya, n1, B.u); V(p2, yb, n1, B.u); V(p0, ya, n0, A.u); V(p2, yb, n1, B.u); V(p3, yb, n0, A.u);
    }
  }
}
function shade(b: Builder, S: Smp, y: number, out: number, th: number) {
  const r = R(y), o = S.out;
  for (let i = 0; i < o.length - 1; i++) {
    if (o[i].d || o[i + 1].d) continue;
    const a = pt(o[i].s, r - 0.05), c = pt(o[i + 1].s, r - 0.05), A = pt(o[i].s, r + out), C = pt(o[i + 1].s, r + out);
    b.quad([A[0], y, A[1]], [C[0], y, C[1]], [C[0], y + th, C[1]], [A[0], y + th, A[1]]);
    b.quad([A[0], y + th, A[1]], [C[0], y + th, C[1]], [c[0], y + th, c[1]], [a[0], y + th, a[1]]);
    b.quad([a[0], y, a[1]], [c[0], y, c[1]], [C[0], y, C[1]], [A[0], y, A[1]]);
  }
}
const cap = (S: Smp, r: number): V2[] => S.out.slice(0, -1).map(q => pt(q.s, r));

export const salesforce: LandmarkDef = {
  id: 'salesforce', lat: 37.789779, lon: -122.396936, face: 139.7, extent: [26, 26], lod: [450, 1800, 30000], flood: 0xdfe8ff, wear: 0.12, fragility: 0.8, ao: 4,
  city: [130, 150, -1.2, 7],
  view: [-250, 220, -380, 0, 190, 0],
  build(b) {
    const S = samples(b.pick(96, 48, 24), b.mid), S2 = samples(b.pick(64, 32, 16), false);
    b.section('root');
    const f = b.footing(0, 0, 54, 54);
    b.mat(0x8a8782, M.plain, { tex: T.granite }); b.prism(cap(S2, 29), f, 0.25 - f); b.solid(0, 0, 50, 50, f, 0.25);
    // walkable strips fill out the rounded plinth beyond that square
    for (let z = -28.5; z < 29; z++) {
      const w = 29 * Math.pow(1 - Math.pow(Math.abs(z) / 29, EXP), 1 / EXP);
      b.floor(0, z, w * 2, 1, 0.25);
    }

    // ---- lobby ----
    b.section('lobby', { hp: 700, mode: 'crumble', surface: 'glass' });
    const L = samples(b.pick(40, 24, 12), false);
    for (let i = 0; i < L.out.length - 1; i++) {
      const p = pt(L.out[i].s, 24.5), q = pt(L.out[i + 1].s, 24.5), w = Math.hypot(q[0] - p[0], q[1] - p[1]);
      b.mat(0x607080, M.lobby, { glow: 0.9, p: 0.5, cell: [w, BASE] });
      b.quad([p[0], 0.25, p[1]], [q[0], 0.25, q[1]], [q[0], BASE, q[1]], [p[0], BASE, p[1]], [0, 0, 1, 1]);
      if (b.mid) { b.mat(ALU, M.metal); b.beam([p[0], 0.25, p[1]], [p[0], BASE, p[1]], 0.18, 0.5); if (b.hi) for (const y of [4.5, 9]) b.beam([p[0], y, p[1]], [q[0], y, q[1]], 0.12, 0.12); }
    }
    b.mat(0xb0b0ac, M.plain, { glow: 0.6 }); b.prism(cap(S2, R(BASE)), BASE, 0.1, { sides: false, bottom: true, top: false });
    b.solid(0, 0, 46, 46, 0, BASE, { surface: 'glass' });
    b.mat(ALU, M.metal); shade(b, S2, BASE - 0.4, 0.8, 0.6);

    // ---- shaft ----
    const cuts = [0, 15, 30, 45, 59];
    for (let t = 0; t < 4; t++) {
      const y0 = BASE + cuts[t] * FL, y1 = BASE + cuts[t + 1] * FL;
      b.section('tier' + t, { hp: 320 - t * 30, mode: t < 2 ? 'crumble' : 'topple', parent: t ? 'tier' + (t - 1) : 'lobby', surface: 'glass' });
      b.mat(GLASS, M.curtain, { cell: [1.5, FL], glow: 0.45, p: 0.6 }); b.reseed(0);
      skin(b, S, y0, y1, b.pick(6, 4, 2), 0, 1.5, BASE);
      b.solid(0, 0, R(y0) * 1.85, R(y0) * 1.85, y0, y1, { taper: R(y1) / R(y0), surface: 'glass' });
      b.mat(ALU, M.metal, { p: 0.2 });
      if (b.hi) {
        for (let y = y0; y < y1 - 1; y += FL) shade(b, S, y + 0.8, 0.6, 0.22);
        // aluminium fins every 3 m
        const F = samples(64, false).out;
        for (let i = 0; i < 64; i++) {
          if (i % 16 === 0) continue;
          for (let s = 0; s < 3; s++) { const ya = y0 + ((y1 - y0) * s) / 3, yb = y0 + ((y1 - y0) * (s + 1)) / 3, p = pt(F[i].s, R(ya) + 0.2), q = pt(F[i].s, R(yb) + 0.2); b.beam([p[0], ya, p[1]], [q[0], yb, q[1]], 0.1, 0.45); }
        }
      } else if (b.mid) for (let y = y0; y < y1 - 1; y += FL * 2) shade(b, S2, y + 0.8, 0.4, 0.3);
      // pale spine in each mid-face slot
      if (b.mid) for (let q = 0; q < 4; q++) b.at(0, 0, 0, (q * Math.PI) / 2, () => {
        b.mat(0xd0d4d8, M.metal, { glow: 0.25 });
        for (let s = 0; s < 4; s++) { const ya = y0 + ((y1 - y0) * s) / 4, yb = y0 + ((y1 - y0) * (s + 1)) / 4; b.quad([-0.5, ya, R(ya) - 1.0], [0.5, ya, R(ya) - 1.0], [0.5, yb, R(yb) - 1.0], [-0.5, yb, R(yb) - 1.0]); }
      });
    }

    // ---- crown ----
    b.section('crown', { hp: 150, mode: 'topple', parent: 'tier3', surface: 'metal' });
    b.mat(0x8fa4bc, M.led, { cell: [0.6, 0.6] });
    skin(b, S, CROWN, H, b.pick(8, 5, 3), -0.15, 0.6, CROWN);
    b.solid(0, 0, R(CROWN) * 1.85, R(CROWN) * 1.85, CROWN, H, { taper: R(H) / R(CROWN), surface: 'metal' });
    b.mat(ALU, M.metal, { p: 0.2 });
    if (b.mid) for (let y = CROWN; y < H - 1; y += FL) shade(b, b.hi ? S : S2, y + 0.3, 0.45, 0.3);
    if (b.hi) { const F = samples(96, false).out; for (let i = 0; i < 96; i++) { if (i % 24 === 0) continue; for (let s = 0; s < 4; s++) { const ya = CROWN + ((H - CROWN) * s) / 4, yb = CROWN + ((H - CROWN) * (s + 1)) / 4, p = pt(F[i].s, R(ya) + 0.1), q = pt(F[i].s, R(yb) + 0.1); b.beam([p[0], ya, p[1]], [q[0], yb, q[1]], 0.1, 0.5); } } }
    if (b.mid) for (let q = 0; q < 4; q++) b.at(0, 0, 0, (q * Math.PI) / 2, () => { b.mat(0xd0d4d8, M.metal, { glow: 0.4 }); b.quad([-0.6, CROWN, R(CROWN) - 1.0], [0.6, CROWN, R(CROWN) - 1.0], [0.6, H, R(H) - 1.0], [-0.6, H, R(H) - 1.0]); });
    b.mat(ALU, M.metal); shade(b, S2, H - 0.5, 0.3, 0.5);
    const rim = cap(S2, R(H) - 0.3);
    b.mat(0x6a6e72, M.metal, { glow: 0.3 });
    for (let i = 0; i < rim.length; i++) { const a = rim[i], c = rim[(i + 1) % rim.length]; b.quad([c[0], H - 8, c[1]], [a[0], H - 8, a[1]], [a[0], H, a[1]], [c[0], H, c[1]]); }
    b.mat(0x55585c, M.roof); b.prism(rim, H - 8, 0.1, { sides: false });
    b.roofClutter(0, H - 8, 0, 14, 14, 6);
    for (let q = 0; q < 4; q++) { const p = pt(q / 4 + 0.125, R(H)); b.light(p[0], H + 1, p[1], 0xff2010, 7, 1, 0); }
  },
};
