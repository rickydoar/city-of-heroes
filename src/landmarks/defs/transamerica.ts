import { M, T, type Builder, type V3 } from '../kit';
import { FP, siteOf } from '../osm';
import type { LandmarkDef } from '../types';

const Q = 0xd4ccbe; // crushed-quartz precast
// 260 m overall. Published: 53 m at grade, 14 m at the 48th floor, 65 m spire.
// The plan is about 10% broader than published so the tower keeps its presence in the skyline. 43 office floors between the truss base and the aluminium spire.
const Y0 = 20, FL = 4.1, NF = 43, YTOP = Y0 + NF * FL, PITCH = 1.7;
const HW0 = 26.2, HW1 = 8.8, TAPER = (HW0 - HW1) / (YTOP - Y0);
const hw = (y: number) => HW0 - (y - Y0) * TAPER;
const WING_OUT = 15.8, WING_HW = 5, WING_TOP = YTOP + 4;
const quartz = (b: Builder, g = 0, p = 0.8, cell: [number, number] = [PITCH, FL]) => b.mat(Q, M.quartz, { glow: g, p, cell });

function cellAt(b: Builder, cx: number, y: number, id: number) {
  // Faceted precast surround: projecting hood over the glass, chamfered spandrel beneath.
  const z = (yy: number) => hw(yy);
  const h = PITCH / 2, o = 0.55, gw = 0.6, yb = y + 1.5, yt = y + FL - 0.45;
  const P = (x: number, yy: number, d: number): V3 => [cx + x, yy, z(yy) + d];
  const out: V3 = [0, 0.1, 1];
  // outer frame corners on the wall plane and the raised lip
  const A = P(-h, y + 0.5, 0), B = P(h, y + 0.5, 0), C = P(h, y + FL, 0), D = P(-h, y + FL, 0);
  const l = gw + 0.12;
  const a = P(-l, yb - 0.35, o), bb = P(l, yb - 0.35, o), c = P(l, yt + 0.18, o), d = P(-l, yt + 0.18, o);
  const a2 = P(-gw, yb, o), b2 = P(gw, yb, o), c2 = P(gw, yt, o), d2 = P(-gw, yt, o);
  b.face(A, B, bb, a, out); b.face(B, C, c, bb, out); b.face(C, D, d, c, out); b.face(D, A, a, d, out);
  b.face(a, bb, b2, a2, out); b.face(bb, c, c2, b2, out); b.face(c, d, d2, c2, out); b.face(d, a, a2, d2, out);
  b.keep(() => { b.shade(0.93); b.face(P(-h, y, 0), P(h, y, 0), B, A, out); });
  // reveal
  const g = -0.15;
  const ga = P(-gw, yb, g), gb = P(gw, yb, g), gc = P(gw, yt, g), gd = P(-gw, yt, g);
  b.keep(() => {
    b.shade(0.9);
    b.face(a2, b2, gb, ga, [0, 1, 0.3]); b.face(d2, c2, gc, gd, [0, -1, 0.2]);
    b.face(a2, d2, gd, ga, [1, 0, 0.2]); b.face(b2, c2, gc, gb, [-1, 0, 0.2]);
    b.mat(0x30383e, M.glass, { glow: 0.4, cell: [gw * 2, yt - yb], p: 0.45 });
    b.reseed(id); b.quad(ga, gb, gc, gd, [0, 0, 1, 1]);
  });
}

export const transamerica: LandmarkDef = {
  id: 'transamerica', ...siteOf(FP.transamerica, 171), extent: [28, 28], lod: [450, 1500, 30000], flood: 0xffe6c8, wear: 0.3, fragility: 0.8, ao: 3, aoStrength: 0.8,
  city: [110, 110, -0.6, 3], wash: [YTOP, 22, 0, 0], wash2: [0, 0, 0.25],
  view: [-120, 190, -320, 0, 140, 0],
  build(b) {
    const qz = (g = 0) => quartz(b, g, 0.8, [3.4, 2.05]);
    b.plinth(0, 0, 64, 64, 0.3, 0x8c6f62);

    // ---- truss base ----
    b.section('base', { hp: 600, mode: 'crumble' });
    const yT = 13.5, wT = hw(yT), wG = 29.2, inner = 19;
    b.solid(0, 0, inner * 2, inner * 2, 0, yT, { surface: 'glass' });
    for (let i = 0; i < 4; i++) b.at(0, 0, 0, (i * Math.PI) / 2, () => {
      // recessed glazed lobby
      const nb = b.pick(14, 7, 1);
      for (let k = 0; k < nb; k++) { const w = (inner * 2) / nb; b.mat(0xd0d0d0, M.hall, { glow: 0.8, p: 0.25, cell: [w, 6.5] }); b.pane(-inner + (k + 0.5) * w, 0.3, inner, w, 6.5); b.mat(0x30383e, M.glass, { glow: 0.5, cell: [w, 6] }); b.pane(-inner + (k + 0.5) * w, 7.4, inner, w, yT - 7.4); }
      qz(); b.rect(-inner, 6.8, inner, 7.4, inner + 0.05);
      if (b.hi) { b.mat(0x3a3836, M.metal); for (let k = 0; k <= nb; k++) b.box(-inner + (k * inner * 2) / nb, 0.3, inner, 0.12, yT, 0.2); b.box(0, 3.2, inner, inner * 2, 0.1, 0.15); }
      // soffit
      qz(0.5); b.face([-inner, yT, inner], [inner, yT, inner], [wT, yT, wT], [-wT, yT, wT], [0, -1, 0]);
      // A-frame trusses: five bays, apexes up
      qz(0.25);
      const n = 5;
      for (let k = 0; k < n; k++) {
        const u0 = -1 + (2 * k) / n, u1 = -1 + (2 * (k + 1)) / n, um = (u0 + u1) / 2;
        const apex: V3 = [um * wT, yT - 0.6, wT - 0.9];
        for (const u of [u0, u1]) {
          const foot: V3 = [u * (wG - 1.2) + (u === u0 ? 0.5 : -0.5), 0.3, wG - 1.2];
          b.beam(foot, apex, 2.0, 2.4, true);
          if (b.hi) b.beam([foot[0], foot[1], foot[2] + 1.15], [apex[0], apex[1], apex[2] + 1.15], 1.2, 0.4);
        }
        b.box(apex[0], yT - 2.2, wT - 0.9, 2.6, 2.2, 2.4, { bottom: true });
        b.solid(u0 * (wG - 1.2), wG - 1.2, 3, 2.6, 0, 5);
        b.solid(um * wT, wT - 0.6, 4, 2.4, yT - 6, yT);
      }
      // transfer girder and the slotted mechanical band
      const y1 = yT + 1.6, y2 = Y0 - 1.4;
      b.face([-wT, yT, wT], [wT, yT, wT], [hw(y1), y1, hw(y1)], [-hw(y1), y1, hw(y1)], [0, 0, 1]);
      b.face([-hw(y2), y2, hw(y2)], [hw(y2), y2, hw(y2)], [hw(Y0), Y0, hw(Y0)], [-hw(Y0), Y0, hw(Y0)], [0, 0, 1]);
      const s = (hw(y1) * 2) / n;
      for (let k = 0; k < n; k++) {
        const cx = -hw(y1) + (k + 0.5) * s;
        b.at(0, 0, hw(y2), 0, () => {
          qz(); b.panel(cx - s / 2, cx + s / 2, y1, y2, cx, s - 1.8, y1 + 0.5, y2 - y1 - 1.0, 0, 1.0);
          b.mat(0x2c3236, M.glass, { glow: 0.4, cell: [s - 1.8, 2.5] }); b.pane(cx, y1 + 0.5, -1.0, s - 1.8, y2 - y1 - 1.0);
          b.mat(0x3a3836, M.metal); b.muntins(cx, y1 + 0.5, s - 1.8, y2 - y1 - 1.0, -0.95, 5, 1, 0, 0.1);
        });
      }
    });
    b.solid(0, 0, wT * 2, wT * 2, yT, Y0);

    // ---- shaft ----
    const tiers = [0, 11, 22, 33, NF];
    for (let t = 0; t < 4; t++) {
      const f0 = tiers[t], f1 = tiers[t + 1], y0 = Y0 + f0 * FL, y1 = Y0 + f1 * FL;
      b.section('tier' + t, { hp: 280 - t * 30, mode: t < 2 ? 'crumble' : 'topple', parent: t ? 'tier' + (t - 1) : 'base' });
      b.solid(0, 0, hw(y0) * 2, hw(y0) * 2, y0, y1, { taper: hw(y1) / hw(y0) });
      for (let i = 0; i < 4; i++) b.at(0, 0, 0, (i * Math.PI) / 2, () => {
        const winged = i % 2 === 1;
        if (b.hi) {
          quartz(b, 0, 0.7);
          for (let f = f0; f < f1; f++) {
            const y = Y0 + f * FL, a = hw(y), c = hw(y + FL), n = Math.floor((c - 0.5) / PITCH), e = n * PITCH;
            const hidden = winged && a < WING_OUT - 0.3;
            for (let k = -n; k < n; k++) { const cx = (k + 0.5) * PITCH; if (hidden && Math.abs(cx) < WING_HW) continue; cellAt(b, cx, y, f * 64 + k + 32 + i * 4096); }
            for (const sd of [-1, 1]) b.face([sd * e, y, a], [sd * a, y, a], [sd * c, y + FL, c], [sd * e, y + FL, c], [0, 0, 1]);
          }
        } else {
          b.mat(Q, M.pyramid, { cell: [PITCH, FL], glow: 0.4, tex: T.aggregate });
          const a = hw(y0), c = hw(y1);
          b.quad([-a, y0, a], [a, y0, a], [c, y1, c], [-c, y1, c], [-a, y0 - Y0, a, y1 - Y0]);
        }
        // corner pier
        if (b.mid) { qz(); b.beam([hw(y0) - 0.2, y0, hw(y0) - 0.2], [hw(y1) - 0.2, y1, hw(y1) - 0.2], 0.9, 0.9); }
        if (winged) {
          const wa = Math.max(y0, Y0 + (HW0 - WING_OUT) / TAPER - 2), wb = t === 3 ? WING_TOP : y1;
          if (wb > wa) {
            quartz(b, 0, 1, [WING_HW / 2, FL]);
            const zi = hw(Math.min(wb, YTOP)) - 0.5, ztop = t === 3 ? 7.2 : zi;
            const drop = t === 3 ? 3 : 0;
            const L = (x: number, y: number, z: number): V3 => [x, y, z];
            const W = WING_HW;
            b.quad(L(-W, wa, WING_OUT), L(W, wa, WING_OUT), L(W, wb - drop, WING_OUT), L(-W, wb - drop, WING_OUT), [0, wa - Y0, W * 2, wb - drop - Y0]);
            for (const sd of [-1, 1]) b.face(L(sd * W, wa, ztop), L(sd * W, wa, WING_OUT), L(sd * W, wb - drop, WING_OUT), L(sd * W, wb, ztop), [sd, 0, 0], [0, wa - Y0, WING_OUT - ztop, wb - Y0]);
            if (t === 3) b.face(L(-W, wb - drop, WING_OUT), L(W, wb - drop, WING_OUT), L(W, wb, ztop), L(-W, wb, ztop), [0, 1, 0]);
            if (b.hi) { qz(); for (const sd of [-1, 1]) b.box(sd * W, wa, WING_OUT, 0.35, wb - drop - wa, 0.35); }
            b.solid(0, (zi + WING_OUT) / 2, W * 2, WING_OUT - zi, wa, wb - drop);
          }
        }
      });
    }

    // ---- spire ----
    b.section('spire', { hp: 120, mode: 'topple', parent: 'tier3', surface: 'metal' });
    const s0 = YTOP, s1 = YTOP + 4, s2 = 253, r0 = hw(YTOP), r1 = 1.7;
    qz(0.2); b.frustum(0, s0, 0, r0 * 2, r0 * 2, (r0 - 0.4) * 2, (r0 - 0.4) * 2, 4, { top: false });
    const R = (y: number) => r0 - 0.4 + ((r1 - (r0 - 0.4)) * (y - s1)) / (s2 - s1);
    for (let i = 0; i < 4; i++) b.at(0, 0, 0, (i * Math.PI) / 2, () => {
      const a = R(s1), c = R(s2), e = 0.7;
      b.mat(0xb4b8bc, M.seam, { cell: [0.8, 3], glow: 0.3 });
      b.quad([-a + e, s1, a - 0.25], [a - e, s1, a - 0.25], [c - 0.4, s2, c - 0.25], [-c + 0.4, s2, c - 0.25]);
      if (b.mid) { b.mat(0xc8ccd0, M.metal); const st = b.pick(2.4, 4.8, 9); for (let y = s1 + st; y < s2 - 2; y += st) { const r = R(y) - 0.5; b.box(0, y, r + 0.3, (r - 0.1) * 2, 0.18, 0.3, { bottom: true }); } }
      b.mat(0xc8ccd0, M.metal, { glow: 0.35 });
      b.beam([a - 0.35, s1, a - 0.35], [c - 0.2, s2, c - 0.2], 0.9, 0.9);
    });
    b.solid(0, 0, r0 * 2, r0 * 2, s0, s2, { taper: r1 / r0, surface: 'metal' });
    // the "crown jewel" beacon
    b.mat(0xfff1dc, M.lamp, { glow: 1.3 }); b.frustum(0, s2, 0, r1 * 2, r1 * 2, 0.6, 0.6, 5.5);
    b.mat(0xc8ccd0, M.metal); b.frustum(0, s2 + 5.5, 0, 0.6, 0.6, 0.05, 0.05, 1.5);
    b.light(0, s2 + 3, 0, 0xfff0d8, 16); b.light(0, 260, 0, 0xff2010, 6, 1);
  },
};
