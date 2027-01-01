import { M, T, type Builder, type V2 } from '../kit';
import type { LandmarkDef } from '../types';

const C = 0xb3ab9c;
// OSM parts: 22 m podium (5 m), 11.4 m square core (12 m), 11 m shaft, 9 m open crown to 64 m. Entrance faces NNW.
const PODIUM: V2[] = [[2.1, 10.9], [5.6, 10.9], [5.7, 8.4], [8.7, 8.4], [8.7, 5.8], [9.6, 5.7], [10.8, 2.9], [11.1, 0.3], [10.7, -2.9], [9.7, -5.7], [8.7, -5.7], [8.7, -8.7], [5.8, -8.6], [5.5, -10.0], [1.5, -11.2], [-2.7, -11.0], [-5.5, -10.2], [-5.5, -8.8], [-8.8, -8.8], [-8.8, -5.8], [-10.1, -5.9], [-11.1, -1.8], [-11.2, 2.4], [-10.2, 5.6], [-8.9, 5.5], [-8.9, 8.3], [-5.6, 8.3], [-5.6, 10.9], [-2.1, 10.9], [-2.1, 9.5], [2.1, 9.5]];
const S0 = 9, S1 = 30, S2 = 49.5, NFL = 24;
const rad = (y: number) => 5.75 - ((y - S0) / (S2 - S0)) * 0.45;

function flutes(b: Builder, ya: number, yb: number) {
  const sub = b.pick(6, 3, 1), rows = b.pick(4, 2, 1), dep = 0.16;
  for (let i = 0; i < NFL; i++) for (let r = 0; r < rows; r++) for (let k = 0; k < sub; k++) {
    const y0 = ya + ((yb - ya) * r) / rows, y1 = ya + ((yb - ya) * (r + 1)) / rows;
    const V = (kk: number, y: number) => {
      const t = kk / sub, a = ((i + t) / NFL) * Math.PI * 2, R = rad(y), rr = R - (sub > 1 ? Math.sin(t * Math.PI) * dep : 0);
      const dn = sub > 1 ? (Math.cos(t * Math.PI) * dep * Math.PI) / ((2 * Math.PI * R) / NFL) * 1.3 : 0;
      const s = Math.sin(a), c = Math.cos(a);
      b.vert(s * rr, y, c * rr, s + c * dn, 0.015, c - s * dn, (i + t) * 1.45, y);
    };
    V(k, y0); V(k + 1, y0); V(k + 1, y1); V(k, y0); V(k + 1, y1); V(k, y1);
  }
}

/** Height map of the low-relief phoenix rising from flames above the entrance. */
function drawPhoenix(g: CanvasRenderingContext2D, W: number) {
  const c = W / 2; g.translate(c, c); g.scale(c, c);
  g.fillStyle = '#202020'; g.beginPath(); g.arc(0, 0, 1, 0, 7); g.fill();
  g.save(); g.clip();
  const grey = (v: number) => { const k = Math.round(v * 255); return `rgb(${k},${k},${k})`; };
  const feather = (x: number, y: number, a: number, L: number, w: number, h: number) => {
    g.save(); g.translate(x, y); g.rotate(a);
    const gr = g.createLinearGradient(0, -w * 0.6, 0, w * 0.6); gr.addColorStop(0, grey(h * 0.6)); gr.addColorStop(0.5, grey(h)); gr.addColorStop(1, grey(h * 0.6));
    g.fillStyle = gr; g.beginPath(); g.moveTo(0, 0); g.quadraticCurveTo(L * 0.4, -w, L, 0); g.quadraticCurveTo(L * 0.4, w, 0, 0); g.fill();
    g.strokeStyle = grey(h * 0.4); g.lineWidth = 0.012; g.stroke(); g.restore();
  };
  for (const s of [-1, 1]) for (let row = 0; row < 3; row++) for (let i = 8; i >= 0; i--) {
    const a = -1.35 + i * 0.17 + row * 0.06, L = (0.95 - row * 0.27) * (1 - i * 0.045);
    feather(s * 0.1, 0.05 + i * 0.015, s > 0 ? a : Math.PI - a, L, 0.13, 0.5 + row * 0.1);
  }
  for (let i = -3; i <= 3; i++) feather(i * 0.04, 0.25, Math.PI / 2 + i * 0.2, 0.55, 0.12, 0.6);
  for (let i = -7; i <= 7; i++) feather(i * 0.12, 1.0 - Math.abs(i) * 0.04, -Math.PI / 2 + Math.sin(i * 2.1) * 0.4, 0.45 + 0.15 * Math.sin(i * 1.7), 0.14, 0.7);
  feather(0, 0.45, -Math.PI / 2, 0.8, 0.36, 0.95);
  for (let r = 0; r < 4; r++) for (let k = -1; k <= 1; k++) feather(k * 0.08, -0.15 + r * 0.11, Math.PI / 2, 0.14, 0.08, 1.0);
  feather(0, -0.2, -Math.PI / 2 + 0.15, 0.42, 0.16, 0.95);
  feather(-0.04, -0.62, 0.05, 0.28, 0.17, 1.0); feather(0.2, -0.6, 0.35, 0.12, 0.05, 0.9);
  for (let i = 0; i < 3; i++) feather(0.02, -0.66, -2.0 - i * 0.35, 0.22, 0.05, 0.85);
  g.restore();
}

export const coit: LandmarkDef = {
  id: 'coit', lat: 37.802374, lon: -122.405835, face: 345, extent: [10, 10], seat: 0.7, lod: [300, 1200, 20000], flood: 0xffe4c4, wear: 0.4, ao: 3,
  wash: [12, 30, 4.4, 0.7], wash2: [0, 0, 0.45], city: [200, 20, 0, 2],
  view: [30, 14, 78, 0, 33, 0],
  build(b) {
    const con = (g = 0.5, c = C) => b.mat(c, M.formed, { tex: T.concrete, glow: g, cell: [3, 1.3] });
    const f = b.footing(0, 0, 22, 22);
    b.section('root'); b.mat(0x8d877c, M.plain, { tex: T.weathered }); b.prism(PODIUM, f, 0.3 - f);
    b.solidCyl(0, 0, 10.5, f, 0.3); b.solid(0, 0, 17.4, 17, f, 0.3);

    // ---- podium ----
    b.section('podium', { hp: 300, mode: 'crumble' });
    con(0.3);
    const ph = 5.6;
    b.prism(PODIUM, 0.3, ph - 0.3, { top: false });
    b.mat(0x7a6a62, M.roof); b.prism(PODIUM, ph - 0.4, 0.01, { sides: false });
    b.solidCyl(0, 0, 10.6, 0, ph - 0.4); b.solid(0, 0, 17.4, 17, 0, ph - 0.4); b.solid(0, 9.5, 11.2, 2.8, 0, ph);
    con(0.3);
    // parapet lip and tall windows around the curved bays
    for (let i = 0; i < PODIUM.length; i++) {
      const p = PODIUM[i], q = PODIUM[(i + 1) % PODIUM.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]);
      const mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2; let nx = (q[1] - p[1]) / L, nz = -(q[0] - p[0]) / L; if (nx * mx + nz * mz < 0) { nx = -nx; nz = -nz; }
      b.at(mx, 0, mz, Math.atan2(nx, nz), () => {
        con(0.3); b.box(0, ph - 0.4, -0.2, L + 0.05, 0.9, 0.4);
        if (b.hi) { b.box(0, ph + 0.5, -0.2, L + 0.1, 0.12, 0.55, { bottom: true }); b.box(0, 0.3, 0.05, L, 0.6, 0.12); }
        if (b.mid && L > 2.4 && mz < 9) {
          const n = L > 5 ? 2 : 1;
          for (let k = 0; k < n; k++) {
            const x = (k - (n - 1) / 2) * 2.2;
            b.mat(0x2a2e30, M.glass, { glow: 0.8, cell: [1.1, 2.8], p: 0.3 }); b.pane(x, 1.5, 0.03, 1.1, 2.8);
            if (b.hi) { con(0.3); for (const s of [-1, 1]) b.box(x + s * 0.65, 1.4, 0.1, 0.2, 3.0, 0.2); b.box(x, 4.3, 0.1, 1.5, 0.2, 0.2, { bottom: true }); b.box(x, 1.35, 0.12, 1.5, 0.15, 0.25); b.mat(0x2e2a26, M.steel, { p: 0 }); b.muntins(x, 1.5, 1.1, 2.8, 0.06, 2, 4, 0, 0.05); }
          }
        }
      });
    }
    // square core
    con(0.45); b.bbox(0, ph - 0.5, 0, 11.6, 12 - ph + 0.5, 11.6, 0.08); b.solid(0, 0, 11.6, 11.6, ph - 0.5, 12);
    if (b.hi) b.band(0, 11.6, 0, 11.6, 11.6, 0.4, 0.12);
    // entrance block
    con(0.5);
    b.box(0, 0.3, 7.6, 6.4, 9.9, 4.0);
    b.solid(0, 8.3, 6.4, 5.4, 0, 10.2);
    b.at(0, 0, 11.0, 0, () => {
      con(0.5);
      b.panel(-3.2, 3.2, 0.3, 10.2, 0, 4.2, 0.3, 3.4, 0, 1.4);
      for (const s of [-1, 1]) b.face([s * 3.2, 0.3, 0], [s * 3.2, 0.3, -1.5], [s * 3.2, 10.2, -1.5], [s * 3.2, 10.2, 0], [s, 0, 0]);
      b.face([-3.2, 10.2, 0], [3.2, 10.2, 0], [3.2, 10.2, -1.5], [-3.2, 10.2, -1.5], [0, 1, 0]);
      for (const s of [-1, 1]) b.cyl(s * 1.55, 0.3, -0.5, 0.42, 3.4, 12, 0.42, { flat: true, cap: false });
      b.mat(0x50463a, M.lobby, { glow: 1, p: 0.4, cell: [4.2, 3.4] }); b.pane(0, 0.3, -1.38, 4.2, 3.4);
      if (b.mid) {
        b.mat(0x3a3028, M.metal); b.muntins(0, 0.3, 2.2, 2.6, -1.33, 2, 1, 0, 0.1); b.box(0, 2.9, -1.3, 4.2, 0.12, 0.1);
        b.mat(0xffc070, M.lamp); b.cyl(0, 3.25, -0.7, 0.12, 0.3, 8);
        // medallion and fasces
        b.signboard('phoenix@2x', 0, 5.85, 0.03, 2.1, 2.1, drawPhoenix, 0.5, C); b.signMode(0);
        con(0.5, 0xbcb4a5); b.ring(0, 6.9, 1.02, 1.14, 0, 0.1, 32);
        if (b.hi) {
          for (const s of [-1, 1]) { for (let k = -1; k <= 1; k++) b.cyl(s * 1.75 + k * 0.13, 5.9, 0.04, 0.07, 2.0, 6); for (const y of [6.2, 7.5]) { b.beam([s * 1.75 - 0.22, y - 0.1, 0.1], [s * 1.75 + 0.22, y + 0.1, 0.1], 0.06); b.beam([s * 1.75 - 0.22, y + 0.1, 0.1], [s * 1.75 + 0.22, y - 0.1, 0.1], 0.06); } }
        }
      }
    });
    b.flagOn(0, 10.2, 10.3, 9, 'us', 1.5);
    con(0.4); b.box(0, 10.2, 7.4, 4.4, 1.0, 3.6);
    for (const s of [-1, 1]) { con(0.4); b.box(s * 4.4, ph - 0.5, 9.6, 2.4, 3.4, 2.6); b.solid(s * 4.4, 9.6, 2.4, 2.6, 5, 8.5); }

    // ---- shaft ----
    b.section('shaft', { hp: 240, mode: 'topple', parent: 'podium' });
    con(0.8); flutes(b, S0, S1); b.solidCyl(0, 0, rad(S0), 12, S1);
    b.section('upper', { hp: 170, mode: 'topple', parent: 'shaft' });
    con(0.8); flutes(b, S1, S2); b.solidCyl(0, 0, rad(S1), S1, S2);
    if (b.mid) for (let i = 0; i < 9; i++) {
      const y = 31 + (i % 5) * 3.6 + (i > 4 ? 1.5 : 0), a = ((Math.floor(i / 5) * 9 + 3.5) / NFL) * Math.PI * 2, r = rad(y) - 0.14;
      b.at(Math.sin(a) * r, 0, Math.cos(a) * r, a, () => { b.mat(0x1c1c1c, M.glass, { glow: 0.3, cell: [0.3, 1.1] }); b.pane(0, y, 0.04, 0.28, 1.1); });
    }

    // ---- observation gallery: eight tall arches, three small lights above each ----
    b.section('gallery', { hp: 110, mode: 'topple', parent: 'upper' });
    const R = rad(S2), bay = (2 * Math.PI * R) / 8, g0 = S2, g1 = 60.6, strip = b.pick(0.6, 1.2, 3);
    con(0.8);
    b.lathe(0, g0 - 0.1, 0, [[R - 0.2, 0], [R + 0.06, 0.05], [R + 0.06, 0.5], [R, 0.55]], 48, { cap: false });
    for (let i = 0; i < 8; i++) b.bend(R, (i / 8) * Math.PI * 2, () => {
      con(0.8);
      const ow = 2.3, oy = g0 + 1.3, oh = 6.0;
      b.panel(-bay / 2, bay / 2, g0 + 0.4, oy + oh + 0.7, 0, ow, oy, oh, ow / 2, 1.0, { back: true, strip, seg: 12 });
      const ty = oy + oh + 0.7;
      if (b.mid) {
        b.panel(-bay / 2, -1.05, ty, g1, 0, 0, 0, 0, 0, 0, { strip });
        for (let k = -1; k <= 1; k++) b.panel(k * 0.7 - 0.35, k * 0.7 + 0.35, ty, g1, k * 0.7, 0.42, ty + 0.2, 1.25, 0.21, 0.5, { seg: 6 });
        b.panel(1.05, bay / 2, ty, g1, 0, 0, 0, 0, 0, 0, { strip });
        b.mat(0x1a1816, M.interior, { glow: 0.8 }); for (let k = -1; k <= 1; k++) b.rect(k * 0.7 - 0.25, ty + 0.2, k * 0.7 + 0.25, ty + 1.5, -0.5);
      } else b.panel(-bay / 2, bay / 2, ty, g1, 0, 1.8, ty + 0.2, 1.2, 0, 0.3, { strip });
      if (b.hi) {
        con(0.8);
        // balustrade in the opening
        b.box(0, oy + 0.85, -0.35, ow, 0.14, 0.3, { bottom: true });
        for (let k = 0; k < 9; k++) b.box(-ow / 2 + 0.2 + (k * (ow - 0.4)) / 8, oy, -0.35, 0.12, 0.85, 0.16);
        b.archivolt(0, oy + oh - ow / 2, ow / 2, 0.18, 0.06, ow / 2, 12);
        for (const s of [-1, 1]) b.box(s * (ow / 2 + 0.09), oy, 0.03, 0.18, oh - ow / 2, 0.06);
      }
    });
    // floor, inner stair drum, ceiling
    con(0.2, 0x9a9386); b.cyl(0, g0 + 1.0, 0, R - 0.9, 0.3, 32);
    b.mat(0x8a8276, M.interior, { glow: 0.7 }); b.cyl(0, g0, 0, 2.6, 10, 24);
    if (b.mid) for (let i = 0; i < 8; i += 2) { const a = (i / 8) * Math.PI * 2; b.at(Math.sin(a) * 2.62, 0, Math.cos(a) * 2.62, a, () => { b.mat(0x15130f, M.plain); b.archGlass(0, g0 + 1.3, 1.0, 2.6, 0.02); }); }
    con(0.6); b.lathe(0, g1 - 0.3, 0, [[R, 0], [R + 0.08, 0.1], [R + 0.08, 0.3], [R - 1.1, 0.3], [R - 1.1, -1.5]], 48, { cap: false });
    b.lathe(0, g0, 0, [[R - 1.0, 10.8], [R - 1.0, 8.4]], 32, { cap: false });
    b.solidCyl(0, 0, R, g0, g1);

    // ---- open crown ----
    const R2 = 4.45, bay2 = (2 * Math.PI * R2) / 8;
    for (let i = 0; i < 8; i++) b.bend(R2, (i / 8) * Math.PI * 2, () => {
      con(0.9); b.panel(-bay2 / 2, bay2 / 2, g1, 64, 0, 1.7, g1 + 0.7, 2.2, 0.85, 0.6, { back: true, strip, seg: 10 });
      if (b.hi) for (const s of [-1, 1]) b.box(s * 1.25, g1 + 0.3, 0.04, 0.22, 2.9, 0.08);
    });
    b.solidCyl(0, 0, R2, g1, 64);
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2 + 0.39; b.light(Math.sin(a) * 6.0, 12.3, Math.cos(a) * 6.0, 0xffd8b0, 0.8); }
  },
};
