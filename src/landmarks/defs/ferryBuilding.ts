import { M, T, type Builder, type V2 } from '../kit';
import { FP, siteOf } from '../osm';
import type { LandmarkDef } from '../types';

// Colusa sandstone, a cool pale grey.
const S = 0xa9aaa6, S2 = 0xb4b5b0, S3 = 0x9a9b97, FRAME = 0x4a4c4c, ROOF = 0x55575a;
// OSM footprint in local coords: x -100..100, Embarcadero front at z=19, bay side at z=-28, portico to z=28.
const ZF = 19, ZB = -28, ZM = -4.5, EAVE = 14.2, RIDGE = 19.5;
const TX = -0.6, TZ = 14.3; // clock tower centre from OSM parts

const stone = (b: Builder, g = 0.3, c = S) => b.mat(c, M.panel, { tex: T.block, glow: g, cell: [1.5, 0.75], p: 0.15 });
const trim = (b: Builder, g = 0.35, c = S2) => b.mat(c, M.plain, { tex: T.plaster, glow: g });
const frame = (b: Builder, c = FRAME) => b.mat(c, M.steel, { p: 0 });

/** Moulded profile running along x on the wall plane z=0. prof: [out, up]. */
function run(b: Builder, x0: number, x1: number, y: number, prof: V2[]) {
  const P = b.hi ? prof : [prof[0], [Math.max(...prof.map(p => p[0])), prof[Math.floor(prof.length / 2)][1]] as V2, prof[prof.length - 1]];
  for (let i = 0; i < P.length - 1; i++) b.quad([x0, y + P[i][1], P[i][0]], [x1, y + P[i][1], P[i][0]], [x1, y + P[i + 1][1], P[i + 1][0]], [x0, y + P[i + 1][1], P[i][0]]);
}
const CORNICE: V2[] = [[0, 0], [0.15, 0.05], [0.18, 0.3], [0.3, 0.35], [0.35, 0.7], [0.95, 0.78], [1.0, 1.05], [1.2, 1.2], [1.25, 1.4], [0, 1.5]];
const BELT: V2[] = [[0, 0], [0.25, 0.1], [0.3, 0.45], [0.4, 0.5], [0.4, 0.65], [0, 0.75]];

function frontArcade(b: Builder, len: number) {
  const n = Math.round(len / 4.75), w = len / n, x0 = -len / 2;
  if (!b.mid) { b.mat(S, M.arcade, { cell: [w, 6.4], glow: 0.8, p: 0.7, tex: T.block }); b.quad([x0, 0, 0], [-x0, 0, 0], [-x0, 12.8, 0], [x0, 12.8, 0], [0, 0, n * w, 12.8]); return; }
  for (let i = 0; i < n; i++) {
    const a = x0 + i * w, cx = a + w / 2;
    // ground storey: open arcade over shopfronts
    const gw = w * 0.74, gh = 5.0;
    b.mat(S3, M.panel, { tex: T.block, glow: 0.25, cell: [1.4, 0.55], p: 0.3 });
    b.panel(a, a + w, 0, 6.0, cx, gw, 0, gh, gw / 2, 2.2);
    b.mat(0x505050, M.lobby, { glow: 1, p: 0.55, cell: [gw, gh] }); b.archGlass(cx, 0, gw, gh, -2.2);
    frame(b, 0x2f3233); b.muntins(cx, 0, gw, gh, -2.15, 3, 2, gw / 2, 0.09);
    // upper storey: tall round-headed windows
    const uw = w * 0.66, uy = 7.3, uh = 5.0;
    stone(b, 0.4); b.panel(a, a + w, 6.0, 12.8, cx, uw, uy, uh, uw / 2, 0.55);
    b.mat(0x2e3438, M.glass, { glow: 0.75, cell: [uw, uh], p: 0.3 }); b.archGlass(cx, uy, uw, uh, -0.55);
    frame(b, 0x8d8f8c); b.muntins(cx, uy, uw, uh, -0.5, 3, 3, uw / 2, 0.1);
    if (b.hi) {
      trim(b, 0.45);
      b.archivolt(cx, uy + uh - uw / 2, uw / 2, 0.28, 0.12, uw / 2, 12);
      b.box(cx, uy + uh - 0.1, 0.1, 0.4, 0.6, 0.25);
      b.box(cx, uy - 0.2, 0.08, uw + 0.5, 0.2, 0.3, { bottom: true });
      b.box(cx, 6.85, 0.03, uw, 0.2, 0.08);
      // engaged pier between windows with impost block
      b.box(a, 6.75, 0.1, 0.7, uy + uh - uw / 2 - 6.75, 0.2);
      b.box(a, uy + uh - uw / 2 - 0.3, 0.15, w - uw + 0.1, 0.3, 0.35, { bottom: true });
      b.box(a, 0, 0.08, w - gw + 0.05, 0.7, 0.16); b.box(a, gh - gw / 2 - 0.25, 0.1, w - gw + 0.1, 0.25, 0.25, { bottom: true });
      b.archivolt(cx, gh - gw / 2, gw / 2, 0.22, 0.08, gw / 2, 10);
      b.mat(0xffd7a0, M.lamp, { glow: 0.8 }); b.box(cx, gh - 0.5, -1.1, 0.25, 0.35, 0.25, { bottom: true });
      if (i % 4 === 1) { // canvas awning
        b.mat(i % 8 === 1 ? 0x6e6a60 : 0x8a8478, M.plain, { tex: T.plaster });
        b.quad2([cx - gw / 2, 3.9, 0.05], [cx + gw / 2, 3.9, 0.05], [cx + gw / 2, 3.0, 1.8], [cx - gw / 2, 3.0, 1.8]);
        b.quad2([cx - gw / 2, 2.7, 1.8], [cx + gw / 2, 2.7, 1.8], [cx + gw / 2, 3.0, 1.8], [cx - gw / 2, 3.0, 1.8]);
      }
    }
  }
  trim(b); run(b, x0, -x0, 5.95, BELT);
  entablature(b, x0, -x0, 12.8);
}
function entablature(b: Builder, x0: number, x1: number, y: number, attic = 1.6) {
  trim(b, 0.45); run(b, x0, x1, y, CORNICE);
  if (b.hi) for (let x = x0 + 0.3; x < x1; x += 0.6) b.box(x, y + 0.45, 0.5, 0.25, 0.3, 0.4, { bottom: true, top: false });
  stone(b, 0.4); b.span(x0, y + 1.4, -0.6, x1, y + 1.4 + attic, 0);
  trim(b, 0.4); b.span(x0, y + 1.4 + attic, -0.7, x1, y + 1.6 + attic, 0.12, { bottom: true });
}

function bayArcade(b: Builder, len: number) {
  const n = Math.max(1, Math.round(len / 9.5)), w = len / n, x0 = -len / 2;
  if (!b.mid) { b.mat(S, M.arcade, { cell: [w, 7], glow: 0.8, p: 0.75, tex: T.block }); b.quad([x0, 0, 0], [-x0, 0, 0], [-x0, 14, 0], [x0, 14, 0], [0, 0, n * w, 14]); return; }
  for (let i = 0; i < n; i++) {
    const a = x0 + i * w, cx = a + w / 2, uw = w * 0.72;
    stone(b, 0.3); b.panel(a, a + w, 5.6, 14.6, cx, uw, 6.6, 7.0, uw / 2, 0.6, { seg: 14 });
    b.mat(0x2e3438, M.glass, { glow: 0.8, cell: [uw, 7], p: 0.35 }); b.archGlass(cx, 6.6, uw, 7, -0.6, uw / 2, 12);
    frame(b, 0x6a5444); b.muntins(cx, 6.6, uw, 7, -0.55, 6, 3, uw / 2, 0.12);
    stone(b, 0.2, S3); b.panel(a, a + w, 0, 5.6, cx, w * 0.8, 0, 4.2, 0, 0.8);
    b.mat(0x505050, M.lobby, { glow: 1, p: 0.55, cell: [w * 0.8, 4.2] }); b.pane(cx, 0, -0.8, w * 0.8, 4.2);
    frame(b, 0x2f3233); b.muntins(cx, 0, w * 0.8, 4.2, -0.75, 5, 2, 0, 0.1);
    if (b.hi) { trim(b); b.archivolt(cx, 13.6 - uw / 2, uw / 2, 0.3, 0.1, uw / 2, 14); }
  }
  trim(b); run(b, x0, -x0, 14.4, BELT); stone(b); b.span(x0, 14.6, -0.5, -x0, 15.6, 0);
}

/** Gabled end wall with three great arches. Local x spans the 47 m depth. */
function endWall(b: Builder) {
  const D = (ZF - ZB) / 2, seg = (D * 2) / 3;
  for (let i = 0; i < 3; i++) {
    const a = -D + i * seg, cx = a + seg / 2, top = i === 1 ? 15.5 : 14.6, peak = i === 1 ? RIDGE : 18.2;
    if (b.mid) {
      stone(b, 0.35);
      const w = i === 1 ? 10 : 9, h = 8.6;
      b.panel(a, a + seg, 5.2, top, cx, w, 6.0, h, w / 2, 0.7, { seg: 16 });
      b.mat(0x2e3438, M.glass, { glow: 0.85, cell: [w, h], p: 0.35 }); b.archGlass(cx, 6.0, w, h, -0.7, w / 2, 14);
      frame(b, 0x7a6a5c); b.muntins(cx, 6.0, w, h, -0.65, 6, 3, w / 2, 0.16);
      stone(b, 0.3, S3); b.panel(a, a + seg, 0, 5.2, cx, 7, 0, 4.0, 0, 1.0);
      b.mat(0x505050, M.lobby, { glow: 1, p: 0.6, cell: [7, 4] }); b.pane(cx, 0, -1.0, 7, 4.0);
      frame(b, 0x2f3233); b.muntins(cx, 0, 7, 4.0, -0.95, 5, 2, 0, 0.12);
      if (b.hi) { trim(b); b.archivolt(cx, 6 + h - w / 2, w / 2, 0.4, 0.15, w / 2, 16); b.box(cx, 4.6, 0.1, w, 0.5, 0.2); }
    } else { b.mat(S, M.arcade, { cell: [seg, top], glow: 0.8, p: 0.6, tex: T.block }); b.quad([a, 0, 0], [a + seg, 0, 0], [a + seg, top, 0], [a, top, 0]); }
    stone(b, 0.35); b.extrude([[a, top], [a + seg, top], [cx, peak + 0.6]], -0.6, 0);
    if (b.mid) { trim(b); b.beam([a, top + 0.1, 0], [cx, peak + 0.7, 0], 0.5, 0.35); b.beam([cx, peak + 0.7, 0], [a + seg, top + 0.1, 0], 0.5, 0.35); }
  }
}

function roofRun(b: Builder, xa: number, xb: number) {
  const D = ZF - ZB, seg = D / 3, len = xb - xa, cx = (xa + xb) / 2;
  for (let i = 0; i < 3; i++) {
    const z = ZB + seg * (i + 0.5), e = i === 1 ? 15.5 : 14.6, pk = i === 1 ? RIDGE : 18.2;
    b.mat(ROOF, M.seam, { cell: [0.6, 4] }); b.gable(cx, e, z, len, seg, pk - e, 0, false);
    stone(b, 0.2); b.rect(xa, EAVE - 0.5, xb, e, z + seg / 2); b.quad([xb, EAVE - 0.5, z - seg / 2], [xa, EAVE - 0.5, z - seg / 2], [xa, e, z - seg / 2], [xb, e, z - seg / 2]);
    // clerestory skylight along each ridge
    const sw = i === 1 ? 5 : 3.2, sy = pk - ((pk - e) * sw) / seg;
    b.mat(0x9a9c9c, M.greenhouse, { cell: [1.2, 1.5], glow: 0.7 });
    b.box(cx, sy - 0.1, z, len - 6, 1.0, sw, { top: false }); b.gable(cx, sy + 0.9, z, len - 6, sw, 0.9, 0);
    if (b.hi) { frame(b, 0x6c6e70); for (let x = xa + 3; x <= xb - 3; x += 2.4) for (const s of [-1, 1]) b.beam([x, sy + 0.9, z + (s * sw) / 2], [x, sy + 1.83, z], 0.1); }
    b.solid(cx, z, len, seg * 0.5, EAVE, pk - 1);
  }
  b.mat(0x5a5a58, M.roof); b.quad([xa, EAVE, ZF], [xb, EAVE, ZF], [xb, EAVE, ZB], [xa, EAVE, ZB]);
  b.roofClutter(cx, 15.2, ZB + seg, len - 10, 1.5, 4);
}

function wing(b: Builder, xa: number, xb: number, name: string, end: number) {
  b.section(name, { hp: 200, mode: 'crumble' });
  const cx = (xa + xb) / 2, len = xb - xa, d = ZF - ZB;
  b.solid(cx, ZM - 1, len, d - 2, -2, EAVE + 0.6);
  b.at(cx, 0, ZF, 0, () => frontArcade(b, len));
  b.at(cx, 0, ZB, Math.PI, () => bayArcade(b, len));
  if (end) b.at(end > 0 ? xb : xa, 0, ZM, (end * Math.PI) / 2, () => endWall(b));
  b.mat(0x77736c, M.plain); for (const x of [xa + 1, xb - 1]) if (!end || (end > 0) === (x < cx)) b.box(x, 0, ZM - 1, 0.3, EAVE, d - 4);
  roofRun(b, xa, xb);
  if (b.mid) for (let x = xa + 12; x < xb - 5; x += 24) b.flagOn(x, EAVE + 1.6, ZF - 0.4, 8, Math.round(x) % 3 === 0 ? 'ca' : Math.round(x) % 2 ? 0x2c3e66 : 0x3d5c55, 1.3);
}

function portico(b: Builder) {
  const W = 43, z = 28;
  b.solid(TX, 0, W, 50, -2, 17.5);
  b.at(TX, 0, z - 1.2, 0, () => {
    // three great arches between paired giant columns, flanked by narrower bays
    const big = 9.6, side = (W - big * 3) / 2, H = 14.6;
    for (let i = -1; i <= 1; i++) {
      const cx = i * big, w = 7.4, h = 12.6;
      stone(b, 0.5); b.panel(cx - big / 2, cx + big / 2, 0, H, cx, w, 0, h, w / 2, 3.5, { seg: 18 });
      b.mat(0x505050, M.lobby, { glow: 1, p: 0.6, cell: [w, 4.4] }); b.pane(cx, 0, -3.5, w, 4.4);
      b.mat(0x30363a, M.glass, { glow: 0.9, cell: [w, h - 5.4], p: 0.35 }); b.archGlass(cx, 5.4, w, h - 5.4, -1.2, w / 2, 16);
      frame(b, 0x8a8c8a); b.muntins(cx, 5.4, w, h - 5.4, -1.15, 7, 4, w / 2, 0.12);
      frame(b, 0x2f3233); b.muntins(cx, 0, w, 4.4, -3.45, 6, 2, 0, 0.12);
      trim(b, 0.5); b.box(cx, 4.4, -1.1, w, 1.0, 0.5, { bottom: true });
      if (b.hi) { b.archivolt(cx, h - w / 2, w / 2, 0.45, 0.18, w / 2, 18); b.box(cx, h - 0.2, 0.15, 0.7, 1.1, 0.4); b.mat(0xffd7a0, M.lamp); b.box(cx, 4.2, -2.4, 3, 0.15, 0.4, { bottom: true }); }
    }
    for (const s of [-1, 1]) {
      const cx = s * (big * 1.5 + side / 2);
      stone(b, 0.5); b.panel(cx - side / 2, cx + side / 2, 0, 9.4, cx, 4.2, 0, 8.2, 2.1, 2.0, { seg: 12 });
      b.mat(0x505050, M.lobby, { glow: 1, p: 0.5, cell: [4.2, 8.2] }); b.archGlass(cx, 0, 4.2, 8.2, -2.0);
      frame(b, 0x2f3233); b.muntins(cx, 0, 4.2, 8.2, -1.95, 3, 3, 2.1, 0.1);
      stone(b, 0.5); b.rect(cx - side / 2, 9.4, cx - 2.4, H); b.rect(cx + 2.4, 9.4, cx + side / 2, H);
      for (let k = -1; k <= 1; k++) { const x = cx + k * 1.6; stone(b, 0.5); b.panel(x - 0.8, x + 0.8, 9.4, H, x, 1.15, 10.4, 2.8, 0, 0.4); b.mat(0x30363a, M.glass, { glow: 0.8, cell: [1.15, 2.8] }); b.pane(x, 10.4, -0.4, 1.15, 2.8); frame(b); b.muntins(x, 10.4, 1.15, 2.8, -0.36, 1, 3, 0); }
      trim(b, 0.5); b.box(cx, 10.15, 0.1, 5.2, 0.25, 0.3, { bottom: true }); b.box(cx, 13.2, 0.1, 5.2, 0.3, 0.3, { bottom: true });
      if (b.hi) { trim(b, 0.5); b.archivolt(cx, 6.1, 2.1, 0.35, 0.15); }
    }
    // giant paired columns
    for (const x of [-big * 1.5, -big / 2, big / 2, big * 1.5, -W / 2 + 1.1, W / 2 - 1.1]) {
      stone(b, 0.6, S3); b.bbox(x, 0, 0.6, 2.5, 3.2, 1.6, 0.06);
      trim(b, 0.9); b.box(x, 3.2, 0.6, 2.7, 0.3, 1.8);
      for (const o of [-0.6, 0.6]) b.column(x + o, 3.5, 0.75, 0.45, 10.0);
      b.box(x, 13.5, 0.6, 2.6, 1.1, 1.7, { bottom: true });
      b.solid(x, 0.6, 2.5, 1.6, 0, 14);
    }
  });
  for (const s of [-1, 1]) b.at(TX + (s * W) / 2, 0, (ZF + z - 1.2) / 2, (s * Math.PI) / 2, () => {
    const w = z - 1.2 - ZF; stone(b, 0.4); b.panel(-w / 2, w / 2, 0, 14.6, 0, 4.4, 0, 10, 2.2, 1.0);
    b.mat(0x30363a, M.glass, { glow: 0.8, cell: [4.4, 10] }); b.archGlass(0, 0, 4.4, 10, -1.0); frame(b); b.muntins(0, 0, 4.4, 10, -0.95, 4, 5, 2.2, 0.1);
  });
  // entablature and attic over the portico
  const pz = (ZF - 12 + z) / 2, pd = z - (ZF - 12);
  trim(b, 0.55); b.cornice(TX, 14.6, pz, W, pd, 1.5);
  stone(b, 0.5); b.box(TX, 16.1, pz, W, 2.6, pd);
  trim(b, 0.5); b.band(TX, 18.7, pz, W, pd, 0.4, 0.2); b.box(TX, 18.7, pz, W, 0.4, pd);
  b.solid(TX, pz, W, pd, 17.5, 19.1);
  for (const x of [-14.4, -4.8, 4.8, 14.4]) { stone(b, 0.5); b.box(TX + x, 16.1, z + 0.3, 2.6, 3.0, 0.8); }
  b.flagOn(TX - 14.4, 19.1, z - 1, 10, 'ca', 1.8); b.flagOn(TX + 14.4, 19.1, z - 1, 10, 'us', 1.8); b.flagOn(TX, 19.1, z - 1, 8, 'ca', 1.5);
}

function drawClock(g: CanvasRenderingContext2D, W: number) {
  const c = W / 2, R = W / 2;
  g.translate(c, c);
  g.fillStyle = '#2a2a2a'; g.beginPath(); g.arc(0, 0, R, 0, 7); g.fill();
  g.fillStyle = '#d9d6cc'; g.beginPath(); g.arc(0, 0, R * 0.97, 0, 7); g.fill();
  g.fillStyle = '#1e1e1e';
  for (let i = 0; i < 60; i++) { g.save(); g.rotate((i / 60) * Math.PI * 2); g.fillRect(-R * 0.012, -R * 0.99, R * 0.024, R * (i % 5 ? 0.05 : 0.08)); g.restore(); }
  const num = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  g.font = `bold ${R * 0.24}px "Times New Roman", serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
  num.forEach((t, i) => { g.save(); g.rotate((i / 12) * Math.PI * 2); g.translate(0, -R * 0.79); g.scale(0.8, 1.15); g.fillText(t, 0, 0); g.restore(); });
  g.fillStyle = '#3a3c3c'; g.beginPath(); g.arc(0, 0, R * 0.66, 0, 7); g.fill();
  g.fillStyle = '#8f9a98'; g.beginPath(); g.arc(0, 0, R * 0.6, 0, 7); g.fill();
  g.strokeStyle = '#d8d4c4'; g.lineWidth = R * 0.025;
  for (const r of [0.58, 0.42, 0.25]) { g.beginPath(); g.arc(0, 0, R * r, 0, 7); g.stroke(); }
  for (let i = 0; i < 8; i++) { g.rotate(Math.PI / 4); g.beginPath(); g.moveTo(R * 0.25, 0); g.lineTo(R * 0.58, 0); g.stroke(); }
}

function belfry(b: Builder, y: number, w: number, h: number, cols: number) {
  // open colonnade between solid corner piers
  const pier = w * 0.17, open = w - pier * 2, base = 0.9, ent = h * 0.2, ch = h - base - ent;
  stone(b, 0.8); b.box(TX, y, TZ, w, base, w);
  for (const i of [-1, 1]) for (const j of [-1, 1]) b.bbox(TX + i * (w - pier) / 2, y + base, TZ + j * (w - pier) / 2, pier, ch, pier, 0.05);
  b.mat(0x8a847a, M.interior, { glow: 1.3 }); b.box(TX, y + base, TZ, w * 0.5, ch, w * 0.5);
  b.faces(TX, TZ, w, w, () => {
    trim(b, 0.9);
    for (let k = 0; k < cols; k++) b.column(-open / 2 + (open * (k + 1)) / (cols + 1), y + base, -0.45, Math.min(0.36, ch * 0.075), ch);
    if (b.hi) { frame(b, 0x555555); b.railing([-open / 2, y + base, -0.2], [open / 2, y + base, -0.2], 1.0, 0x777777); }
  });
  stone(b, 0.9); b.box(TX, y + base + ch, TZ, w, ent * 0.5, w, { bottom: true });
  trim(b, 0.9); b.cornice(TX, y + base + ch + ent * 0.5, TZ, w, w, ent * 0.5, w > 8); b.box(TX, y + h - 0.05, TZ, w, 0.1, w);
  b.solid(TX, TZ, w, w, y, y + h);
}
function urns(b: Builder, y: number, w: number, s: number) {
  if (!b.mid) return;
  trim(b, 0.8);
  for (const i of [-1, 1]) for (const j of [-1, 1]) { const x = TX + i * w / 2, z = TZ + j * w / 2; b.box(x, y, z, s * 1.2, s * 0.8, s * 1.2); b.sphere(x, y + s * 1.25, z, s * 0.5, 10); }
}

function clockTower(b: Builder) {
  const W = 11.2;
  // ---- shaft ----
  b.section('tower', { hp: 260, mode: 'topple', parent: 'center' });
  stone(b, 0.7); b.box(TX, 14, TZ, W - 0.3, 26.5, W - 0.3); b.solid(TX, TZ, W, W, 14, 40.5);
  b.faces(TX, TZ, W - 0.3, W - 0.3, (len) => {
    stone(b, 0.7);
    for (const s of [-1, 1]) b.box(s * (len / 2 - 0.7), 14, 0.1, 1.4, 26.5, 0.2);
    b.box(0, 40.1, 0.1, len, 0.4, 0.2, { bottom: true });
    if (b.mid) {
      for (const x of [-1.5, 1.5]) b.box(x, 19, 0.06, 0.5, 20.6, 0.12);
      for (const [x, y] of [[0, 31.6], [-2.9, 27.5], [2.9, 27.5], [0, 23.0]]) {
        b.mat(0x25282a, M.glass, { glow: 0.5, cell: [0.6, 1.8] }); b.pane(x, y, 0.02, 0.6, 1.8);
        if (b.hi) { trim(b, 0.7); b.box(x, y - 0.12, 0.06, 0.9, 0.12, 0.14); for (const s of [-1, 1]) b.box(x + s * 0.36, y, 0.04, 0.12, 1.8, 0.1); b.box(x, y + 1.8, 0.04, 0.84, 0.12, 0.1); }
      }
    }
    // 6.7 m dial
    const cy = 36.6, r = 3.35;
    frame(b, 0x2a2a2a); b.ring(0, cy, 0, r, 0, 0.35, 48);
    b.signboard('ferryClock@2x', 0, cy - r, 0.37, r * 2, r * 2, drawClock, 0.8); b.signMode(0.25);
    frame(b, 0x151515);
    const hand = (a: number, L: number, t: number) => { const dx = Math.sin(a), dy = Math.cos(a); b.beam([-dx * 0.5, cy - dy * 0.5, 0.5], [dx * L, cy + dy * L, 0.5], 0.08, t); };
    hand(-0.75, 2.9, 0.22); hand(3.75, 2.0, 0.3);
  });
  // frieze of seven openings
  trim(b, 0.8); b.band(TX, 40.3, TZ, W, W, 0.5, 0.25);
  stone(b, 0.8); b.box(TX, 40.5, TZ, W - 1, 2.6, W - 1);
  b.faces(TX, TZ, W, W, (len) => {
    const n = 7, m = 1.3, w = (len - 2 * m) / n;
    stone(b, 0.8); b.rect(-len / 2, 40.5, -len / 2 + m, 43.1); b.rect(len / 2 - m, 40.5, len / 2, 43.1);
    for (let k = 0; k < n; k++) { const a = -len / 2 + m + k * w; stone(b, 0.8); if (b.mid) b.panel(a, a + w, 40.5, 43.1, a + w / 2, w * 0.7, 41.3, 1.1, 0, 0.4); else b.rect(a, 40.5, a + w, 43.1); b.mat(0x2a2622, M.interior, { glow: 0.8 }); b.rect(a + w * 0.15, 41.3, a + w * 0.85, 42.4, b.mid ? -0.4 : 0.03); }
  });
  trim(b, 0.9); b.cornice(TX, 43.0, TZ, W, W, 1.1); b.box(TX, 44.0, TZ, W, 0.15, W);
  b.solid(TX, TZ, W, W, 40.5, 44.1);

  // ---- belfry stages ----
  b.section('belfry', { hp: 130, mode: 'topple', parent: 'tower' });
  belfry(b, 44.1, 10.0, 6.6, 4);
  stone(b, 0.9); b.box(TX, 50.7, TZ, 9.2, 1.2, 9.2); trim(b, 0.9); b.band(TX, 51.7, TZ, 9.2, 9.2, 0.35, 0.2); urns(b, 51.9, 8.4, 0.7);
  stone(b, 0.9); b.box(TX, 51.9, TZ, 7.6, 1.6, 7.6); trim(b, 0.9); b.band(TX, 53.3, TZ, 7.6, 7.6, 0.35, 0.2);
  b.solid(TX, TZ, 8, 8, 50.7, 53.5);
  belfry(b, 53.5, 6.2, 5.2, 2); urns(b, 58.7, 5.6, 0.5);

  // ---- cupolas ----
  b.section('cupola', { hp: 70, mode: 'topple', parent: 'belfry' });
  const tholos = (y: number, r: number, h: number, n: number) => {
    stone(b, 1.0); b.cyl(TX, y, TZ, r + 0.2, 0.6, 24);
    b.mat(0x8a847a, M.interior, { glow: 1.4 }); b.cyl(TX, y + 0.6, TZ, r * 0.6, h - 1.4, 16);
    trim(b, 1.0);
    if (b.mid) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; b.cyl(TX + Math.cos(a) * r * 0.92, y + 0.6, TZ + Math.sin(a) * r * 0.92, r * 0.09, h - 1.4, 8, r * 0.08, { cap: false }); }
    else b.cyl(TX, y + 0.6, TZ, r * 0.8, h - 1.4, 10);
    b.lathe(TX, y + h - 0.8, TZ, [[r * 0.5, 0], [r * 1.05, 0.01], [r * 1.08, 0.4], [r * 1.25, 0.55], [r * 1.25, 0.8], [r * 0.9, 0.85]], 24, { cap: true });
    if (b.hi) for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2; b.cyl(TX + Math.cos(a) * r * 1.15, y + h, TZ + Math.sin(a) * r * 1.15, 0.12, 0.5, 6, 0.02); }
  };
  tholos(58.7, 2.2, 5.4, 12); tholos(64.1, 1.4, 3.6, 10);
  b.mat(0x6f6a60, M.metal, { glow: 0.8 }); b.lathe(TX, 67.7, TZ, [[1.5, 0], [1.45, 0.5], [1.15, 1.2], [0.7, 1.8], [0.35, 2.2], [0.3, 2.8], [0, 3.3]], 20);
  b.solidCyl(TX, TZ, 2.3, 58.7, 64.1); b.solidCyl(TX, TZ, 1.5, 64.1, 70);
  b.flagOn(TX, 70.5, TZ, 11, 'us', 2.2);
}

/** Rooftop letters facing the bay. */
function roofSign(b: Builder, text: string, cx: number) {
  const w = text.length * 2.5, h = 3.6, y = RIDGE + 1.2;
  b.at(cx, 0, ZM - 1, Math.PI, () => {
    b.signboard('sign:' + text, 0, y, 0, w, h, (g, W, H) => { g.font = `bold ${H * 0.92}px "Arial Narrow", Arial, Helvetica, sans-serif`; const m = g.measureText(text).width; g.translate(W / 2, H / 2); g.scale((W * 0.98) / m, 1); g.fillStyle = '#e6e2d8'; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(text, 0, H * 0.05); }, 1);
    b.neon();
    if (b.mid) { frame(b, 0x3a3a3a); for (let x = -w / 2; x <= w / 2; x += b.pick(3, 9, 9)) { b.beam([x, RIDGE - 1, -0.3], [x, y + h, -0.3], 0.15); if (b.hi) b.beam([x, y + h * 0.7, -0.3], [x, RIDGE - 1.5, 3.5], 0.12); } for (const k of [0.15, 0.85]) b.beam([-w / 2, y + h * k, -0.3], [w / 2, y + h * k, -0.3], 0.12); }
  });
}

export const ferryBuilding: LandmarkDef = {
  id: 'ferryBuilding', ...siteOf(FP.ferry, 233.6), extent: [95, 22], seat: 0.9, lod: [350, 1400, 16000], flood: 0xffcf98, wear: 0.45, ao: 5,
  city: [150, 120, -Math.PI / 2, 5], wash: [0, 9, 9.6, 0.6], wash2: [19, 16, 0.22],
  clear: [[-75, -4, 30], [75, -4, 30], [-45, -4, 30], [45, -4, 30]],
  view: [-70, 45, 190, 0, 28, 5],
  build(b) {
    b.section('root');
    const f = b.footing(0, 0, 200, 56);
    b.mat(0x8a8680, M.plain, { tex: T.weathered }); b.span(-101, f, ZB - 3, 101, 0.3, ZF + 1.5); b.span(TX - 23, f, ZF, TX + 23, 0.3, 30);
    b.mat(0x8f8a84, M.plain, { tex: T.granite }); b.quad([-101, 0.31, ZF + 1.5], [101, 0.31, ZF + 1.5], [101, 0.31, ZB - 3], [-101, 0.31, ZB - 3]); b.quad([TX - 23, 0.31, 30], [TX + 23, 0.31, 30], [TX + 23, 0.31, ZF + 1.5], [TX - 23, 0.31, ZF + 1.5]);
    b.solid(0, -5.25, 202, 51.5, f, 0.3); b.solid(TX, 24, 46, 12, f, 0.3);
    b.push(0, 0.3, 0);
    const L = TX - 21.5, Rr = TX + 21.5, ml = (-100 + L) / 2, mr = (100 + Rr) / 2;
    wing(b, -100, ml, 'north1', -1); wing(b, ml, L, 'north2', 0); roofSign(b, 'SAN FRANCISCO', (ml + L) / 2 - 8);
    wing(b, Rr, mr, 'south1', 0); roofSign(b, 'PORT OF', (Rr + mr) / 2);
    wing(b, mr, 100, 'south2', 1);
    b.section('center', { hp: 320, mode: 'crumble' });
    b.at(TX, 0, ZB, Math.PI, () => bayArcade(b, 43));
    roofRun(b, L, Rr);
    b.mat(0x77736c, M.plain); for (const x of [L + 1, Rr - 1]) b.box(x, 0, ZM, 0.3, EAVE, 44);
    portico(b);
    clockTower(b);
    b.pop();
  },
};
