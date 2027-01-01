import glyphs from '../glyphs.json';
import { M, T, type Builder, type V2, type V3 } from '../kit';
import { FP, siteOf } from '../osm';
import type { LandmarkDef } from '../types';

// Warm buff sandstone.
const S = 0xc4b29a, S2 = 0xd0bfa8, S3 = 0xb5a38b, FRAME = 0x3c3a36, ROOF = 0x5a5856, BRONZE = 0x3a2f26;
// OSM footprint in local coords: x -100..100, Embarcadero front at z=19, bay side at z=-28, portico to z=28.
const ZF = 19, ZB = -28, ZM = -4.5, EAVE = 14.2, RIDGE = 19.5;
const TX = -0.6, TZ = 14.3; // clock tower centre from OSM parts

const stone = (b: Builder, g = 0.3, c = S) => b.mat(c, M.ashlar, { glow: g, p: 0.5 });
const trim = (b: Builder, g = 0.35, c = S2) => b.mat(c, M.dressed, { glow: g, p: 0.3 });
const frame = (b: Builder, c = FRAME) => b.mat(c, M.steel, { p: 0 });
const shop = (b: Builder, w: number, h: number) => b.mat(0xffffff, M.shop, { glow: 0.55, p: 0.55, cell: [w, h] });
const hall = (b: Builder, w: number, h: number, p = 0.5) => b.mat(0xffffff, M.hall, { glow: 0.55, p, cell: [w, h] });

/** Moulded profile running along x on the wall plane z=0. prof: [out, up]. */
function run(b: Builder, x0: number, x1: number, y: number, prof: V2[]) {
  const P = b.hi ? prof : [prof[0], [Math.max(...prof.map(p => p[0])), prof[Math.floor(prof.length / 2)][1]] as V2, prof[prof.length - 1]];
  for (let i = 0; i < P.length - 1; i++) b.keep(() => {
    if (P[i + 1][0] > P[i][0] + 0.1) b.shade(0.8); // soffits sit in shadow
    b.quad([x0, y + P[i][1], P[i][0]], [x1, y + P[i][1], P[i][0]], [x1, y + P[i + 1][1], P[i + 1][0]], [x0, y + P[i + 1][1], P[i + 1][0]]);
  });
}
const CORNICE: V2[] = [[0, 0], [0.18, 0.02], [0.2, 0.28], [0.32, 0.3], [0.34, 0.72], [1.15, 0.76], [1.18, 1.05], [1.28, 1.08], [1.45, 1.25], [1.48, 1.42], [0, 1.5]];
const BELT: V2[] = [[0, 0], [0.2, 0.03], [0.22, 0.2], [0.36, 0.24], [0.38, 0.48], [0.52, 0.52], [0.54, 0.68], [0, 0.75]];

/** Raised stone block with chamfered edges on the wall plane. */
function boss(b: Builder, x0: number, y0: number, x1: number, y1: number, d: number, c = 0.05) {
  const A: V3 = [x0, y0, 0], B: V3 = [x1, y0, 0], C: V3 = [x1, y1, 0], D: V3 = [x0, y1, 0];
  const a: V3 = [x0 + c, y0 + c, d], e: V3 = [x1 - c, y0 + c, d], f: V3 = [x1 - c, y1 - c, d], g: V3 = [x0 + c, y1 - c, d];
  b.quad(a, e, f, g); b.quad(A, B, e, a); b.quad(B, C, f, e); b.quad(C, D, g, f); b.quad(D, A, a, g);
}
/** Rusticated courses across a pier. */
function rusticate(b: Builder, x0: number, x1: number, y0: number, y1: number, d = 0.09) {
  const n = Math.max(1, Math.round((y1 - y0) / 0.5)), h = (y1 - y0) / n;
  for (let i = 0; i < n; i++) boss(b, x0, y0 + i * h + 0.02, x1, y0 + (i + 1) * h - 0.02, d, 0.06);
}
/** Ring of individual voussoirs with a projecting keystone. */
function voussoirs(b: Builder, cx: number, y: number, r: number, t: number, d: number, n: number) {
  for (let i = 0; i < n; i++) {
    const key = i === (n - 1) / 2, gap = 0.012 / (r / 2), a0 = (i / n) * Math.PI + gap, a1 = ((i + 1) / n) * Math.PI - gap;
    const ro = r + t * (key ? 1.3 : 1), dd = key ? d * 1.8 : d;
    const p = (a: number, rr: number): V2 => [cx + Math.cos(a) * rr, y + Math.sin(a) * rr];
    b.extrude([p(a0, r), p(a0, ro), p(a1, ro), p(a1, r)], 0, dd, [], { back: false });
  }
}
/** Stepped, moulded archivolt. */
function archRing(b: Builder, cx: number, y: number, r: number, t: number, d: number, seg = 14) {
  b.archivolt(cx, y, r, t * 0.45, d * 0.5, r, seg);
  b.archivolt(cx, y, r + t * 0.45, t * 0.35, d, r + t * 0.45, seg);
  b.archivolt(cx, y, r + t * 0.8, t * 0.2, d * 1.4, r + t * 0.8, seg);
  b.extrude([[cx - t * 0.45, y + r - 0.08], [cx + t * 0.45, y + r - 0.08], [cx + t * 0.7, y + r + t * 1.5], [cx - t * 0.7, y + r + t * 1.5]], 0, d * 1.8, [], { back: false });
}
/** Framed, recessed tablet. */
function tablet(b: Builder, cx: number, y: number, w: number, h: number, t = 0.12, d = 0.1) {
  boss(b, cx - w / 2, y, cx + w / 2, y + t, d, 0.03); boss(b, cx - w / 2, y + h - t, cx + w / 2, y + h, d, 0.03);
  boss(b, cx - w / 2, y + t, cx - w / 2 + t, y + h - t, d, 0.03); boss(b, cx + w / 2 - t, y + t, cx + w / 2, y + h - t, d, 0.03);
}
/** Bronze shopfront with doors, transom and kick plates. */
function shopfront(b: Builder, cx: number, w: number, h: number, z: number, cols: number, rise: number) {
  if (!b.hi) return;
  frame(b, BRONZE);
  const spring = h - rise, tr = Math.min(spring, 2.9), x0 = cx - w / 2, cw = w / cols;
  const bar = (x: number, y: number, bw: number, bh: number) => b.box(x, y, z + 0.06, bw, bh, 0.12, { bottom: true });
  for (let i = 0; i <= cols; i++) bar(x0 + i * cw, 0, 0.1, spring);
  bar(cx, tr, w, 0.16); bar(cx, 0, w, 0.12);
  if (spring - tr > 0.6) bar(cx, spring, w, 0.12);
  for (let i = 0; i < cols; i++) {
    const x = x0 + (i + 0.5) * cw;
    if (i === cols >> 1) { bar(x, 0, 0.08, tr); bar(x, 0.12, cw, 0.25); b.keep(() => { b.mat(0xb08d57, M.metal, { p: 1 }); for (const s of [-1, 1]) b.box(x + s * 0.14, 0.9, z + 0.16, 0.04, 0.6, 0.04); }); }
    else bar(x, 0.12, cw, 0.45);
  }
  if (rise > 0) b.muntins(cx, spring, w, rise, z + 0.06, cols, 1, rise, 0.08);
}
const SHOPS = ['COFFEE', 'BAKERY', 'OYSTERS', 'CHEESE', 'MARKET', 'FLOWERS', 'WINE', 'BOOKS'];
function shopSign(b: Builder, i: number, cx: number, y: number, z: number, w: number) {
  const name = SHOPS[i % SHOPS.length];
  b.text(name, cx, y, z, w, 0.42, '#e8d3a0', i % 2 ? '#23302c' : '#3a2620', 0.35, 'bold {s}px Georgia, "Liberation Serif", serif');
}
function lantern(b: Builder, x: number, y: number, z: number) {
  frame(b, BRONZE); b.beam([x, y, z], [x, y - 0.5, z], 0.04); b.cyl(x, y - 0.62, z, 0.24, 0.14, 8, 0.08);
  b.mat(0xffd7a0, M.lamp, { glow: 0.7, p: 1 }); b.sphere(x, y - 0.8, z, 0.2, 10, 1.2);
}

function frontArcade(b: Builder, len: number, seed: number) {
  const n = Math.round(len / 4.75), w = len / n, x0 = -len / 2;
  if (!b.mid) { b.mat(S, M.arcade, { cell: [w, 6.4], glow: 0.8, p: 0.7, tex: T.block }); b.quad([x0, 0, 0], [-x0, 0, 0], [-x0, 12.8, 0], [x0, 12.8, 0], [0, 0, n * w, 12.8]); return; }
  for (let i = 0; i < n; i++) {
    const a = x0 + i * w, cx = a + w / 2;
    // ground storey: open arcade over shopfronts
    const gw = w * 0.74, gh = 5.2, gd = 1.5, gs = gh - gw / 2;
    b.mat(S3, M.ashlar, { glow: 0.25, p: 0.6 });
    b.panel(a, a + w, 0, 6.0, cx, gw, 0, gh, gw / 2, gd, { seg: b.pick(14, 6, 4) });
    shop(b, gw, gh); b.archGlass(cx, 0, gw, gh, -gd, gw / 2, 12);
    shopfront(b, cx, gw, gh, -gd, 3, gw / 2);
    // upper storey: tall round-headed windows
    const uw = w * 0.64, uy = 7.4, uh = 4.9, ud = 0.7, us = uy + uh - uw / 2;
    stone(b, 0.4); b.panel(a, a + w, 6.0, 12.8, cx, uw, uy, uh, uw / 2, ud, { seg: b.pick(14, 6, 4) });
    b.mat(0x3a4248, M.glass, { glow: 0.5, cell: [uw, uh], p: 0.35 }); b.archGlass(cx, uy, uw, uh, -ud, uw / 2, 12);
    frame(b, 0x4a4038); b.muntins(cx, uy, uw, uh, -ud + 0.06, 3, 3, uw / 2, 0.1);
    if (b.hi) {
      b.box(cx, uy + 1.9, -ud + 0.1, uw, 0.4, 0.2, { bottom: true });
      shopSign(b, seed + i, cx, 2.98, -gd + 0.14, gw * 0.8);
      // rusticated ground piers and voussoirs
      trim(b, 0.3, S);
      rusticate(b, a, cx - gw / 2, 0.7, gs - 0.25); rusticate(b, cx + gw / 2, a + w, 0.7, gs - 0.25);
      trim(b, 0.35); voussoirs(b, cx, gs, gw / 2, 0.42, 0.1, 15);
      for (const x of [a + (w - gw) / 4, a + w - (w - gw) / 4]) { b.box(x, gs - 0.25, 0.1, (w - gw) / 2 + 0.08, 0.25, 0.3, { bottom: true }); }
      b.mat(0x8d8274, M.dressed, { glow: 0.15 }); boss(b, a, 0, cx - gw / 2, 0.7, 0.16); boss(b, cx + gw / 2, 0, a + w, 0.7, 0.16);
      // upper surround
      trim(b, 0.45);
      archRing(b, cx, us, uw / 2, 0.36, 0.16);
      for (const s of [-1, 1]) boss(b, cx + s * (uw / 2 + 0.14) - 0.14, uy, cx + s * (uw / 2 + 0.14) + 0.14, us, 0.12, 0.04);
      b.box(cx, uy - 0.22, 0.14, uw + 0.7, 0.22, 0.4, { bottom: true });
      tablet(b, cx, 6.75, uw - 0.2, 0.4, 0.08, 0.08);
      // pilaster between windows
      const pw = Math.min(0.8, w - uw - 0.8);
      for (const [px, k] of [[a + pw / 4, 0.5], [a + w - pw / 4, 0.5]] as V2[]) {
        boss(b, px - (pw * k) / 2, 6.7, px + (pw * k) / 2, us - 0.3, 0.2, 0.04);
        b.box(px, us - 0.3, 0.18, pw * k + 0.1, 0.3, 0.4, { bottom: true });
        b.box(px, 6.7, 0.16, pw * k + 0.06, 0.4, 0.34);
      }
      lantern(b, cx, gh, -gd / 2);
      if ((i + seed) % 4 === 1) { // canvas awning
        b.mat([0x6a3a30, 0x3e4c42, 0x7a6444][(i + seed) % 3], M.cloth, { cell: [0.4, 1], p: 0.4 });
        b.quad2([cx - gw / 2, gs + 0.3, 0.1], [cx + gw / 2, gs + 0.3, 0.1], [cx + gw / 2, gs - 0.6, 1.9], [cx - gw / 2, gs - 0.6, 1.9]);
        b.quad2([cx - gw / 2, gs - 0.9, 1.9], [cx + gw / 2, gs - 0.9, 1.9], [cx + gw / 2, gs - 0.6, 1.9], [cx - gw / 2, gs - 0.6, 1.9]);
        frame(b, BRONZE); for (const s of [-1, 1]) b.beam([cx + (s * gw) / 2, gs - 1.4, 0.05], [cx + (s * gw) / 2, gs - 0.6, 1.9], 0.04);
      }
    }
  }
  trim(b); run(b, x0, -x0, 5.95, BELT);
  entablature(b, x0, -x0, 12.8, n);
}
function entablature(b: Builder, x0: number, x1: number, y: number, n: number, attic = 1.6) {
  trim(b, 0.45); run(b, x0, x1, y, CORNICE);
  if (b.hi) {
    for (let x = x0 + 0.25; x < x1; x += 0.5) b.box(x, y + 0.42, 0.45, 0.22, 0.32, 0.3, { bottom: true, top: false });
    for (let x = x0 + 0.6; x < x1; x += 1.2) b.box(x, y + 0.6, 0.8, 0.3, 0.16, 0.5, { bottom: true, top: false });
  }
  stone(b, 0.4); b.span(x0, y + 1.4, -0.6, x1, y + 1.4 + attic, 0);
  trim(b, 0.4); b.span(x0, y + 1.4 + attic, -0.7, x1, y + 1.65 + attic, 0.16, { bottom: true });
  if (b.hi) { const w = (x1 - x0) / n; for (let i = 0; i < n; i++) { tablet(b, x0 + (i + 0.5) * w, y + 1.75, w - 1.4, attic - 0.6); boss(b, x0 + i * w, y + 1.5, x0 + i * w + 0.4, y + 1.4 + attic, 0.14); boss(b, x0 + (i + 1) * w - 0.4, y + 1.5, x0 + (i + 1) * w, y + 1.4 + attic, 0.14); } }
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
    shop(b, w * 0.8, 4.2); b.pane(cx, 0, -0.8, w * 0.8, 4.2);
    shopfront(b, cx, w * 0.8, 4.2, -0.8, 5, 0);
    if (b.hi) { trim(b); archRing(b, cx, 13.6 - uw / 2, uw / 2, 0.4, 0.16, 14); b.box(cx, 6.35, 0.12, uw + 0.6, 0.25, 0.35, { bottom: true }); }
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
      hall(b, 7, 4); b.pane(cx, 0, -1.0, 7, 4.0);
      shopfront(b, cx, 7, 4.0, -1.0, 5, 0);
      if (b.hi) { trim(b); archRing(b, cx, 6 + h - w / 2, w / 2, 0.55, 0.22, 18); b.box(cx, 4.6, 0.15, w, 0.5, 0.35, { bottom: true }); b.box(cx, 5.75, 0.15, w + 0.8, 0.25, 0.4, { bottom: true }); }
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
    b.mat(0x9a9c9c, M.greenhouse, { cell: [1.2, 1.5], glow: 0.25 });
    b.box(cx, sy - 0.1, z, len - 6, 1.0, sw, { top: false }); b.gable(cx, sy + 0.9, z, len - 6, sw, 0.9, 0);
    if (b.hi) { frame(b, 0x6c6e70); for (let x = xa + 3; x <= xb - 3; x += 2.4) for (const s of [-1, 1]) b.beam([x, sy + 0.9, z + (s * sw) / 2], [x, sy + 1.83, z], 0.1); }
    b.solid(cx, z, len, seg * 0.5, EAVE, pk - 1);
  }
  b.mat(0x5a5a58, M.roof); b.quad([xa, EAVE, ZF], [xb, EAVE, ZF], [xb, EAVE, ZB], [xa, EAVE, ZB]);
  b.roofClutter(cx, 15.2, ZB + seg, len - 10, 1.5, 4);
}

function wing(b: Builder, xa: number, xb: number, name: string, end: number, seed: number) {
  b.section(name, { hp: 200, mode: 'crumble' });
  const cx = (xa + xb) / 2, len = xb - xa, d = ZF - ZB;
  b.solid(cx, ZM - 1, len, d - 2, -2, EAVE + 0.6);
  b.at(cx, 0, ZF, 0, () => frontArcade(b, len, seed));
  b.at(cx, 0, ZB, Math.PI, () => bayArcade(b, len));
  if (end) b.at(end > 0 ? xb : xa, 0, ZM, (end * Math.PI) / 2, () => endWall(b));
  b.mat(0x77736c, M.plain); for (const x of [xa + 1, xb - 1]) if (!end || (end > 0) === (x < cx)) b.box(x, 0, ZM - 1, 0.3, EAVE, d - 4);
  roofRun(b, xa, xb);
  if (b.mid && end) for (let x = end < 0 ? xa + 8 : xb - 12, k = 0; k < 2; x += 16 * -end, k++) b.flagOn(x, EAVE + 1.6, ZF - 0.4, 8, Math.round(x) % 3 === 0 ? 'ca' : Math.round(x) % 2 ? 0x2c3e66 : 0x3d5c55, 1.3);
}

function inscription(text: string, spacing = 1.25) {
  return (g: CanvasRenderingContext2D, W: number, H: number) => {
    g.fillStyle = '#c8c8c8'; g.fillRect(0, 0, W, H);
    g.font = `bold ${H * 0.72}px "Trajan Pro", "Times New Roman", "Liberation Serif", serif`; g.textAlign = 'center'; g.textBaseline = 'middle';
    const ws = [...text].map(c => g.measureText(c).width * spacing), tot = ws.reduce((p, q) => p + q, 0), k = Math.min(1.6, (W * 0.94) / tot);
    g.fillStyle = '#101010'; let x = W / 2 - (tot * k) / 2;
    [...text].forEach((c, i) => { g.fillText(c, x + (ws[i] * k) / 2, H * 0.54); x += ws[i] * k; });
  };
}

function portico(b: Builder) {
  const W = 43, z = 28;
  b.solid(TX, 0, W, 50, -2, 17.5);
  b.at(TX, 0, z - 1.2, 0, () => {
    // three great arches between paired giant columns, flanked by narrower bays
    const big = 9.6, side = (W - big * 3) / 2, H = 14.6;
    for (let i = -1; i <= 1; i++) {
      const cx = i * big, w = 7.4, h = 12.6, d = 2.4;
      stone(b, 0.5); b.panel(cx - big / 2, cx + big / 2, 0, H, cx, w, 0, h, w / 2, d, { seg: 20 });
      hall(b, w, 4.4, 0.6); b.pane(cx, 0, -d, w, 4.4);
      hall(b, w, h - 5.4, 0.2); b.archGlass(cx, 5.4, w, h - 5.4, -1.1, w / 2, 18);
      frame(b, 0x5a4a3a); b.muntins(cx, 5.4, w, h - 5.4, -1.05, 7, 3, w / 2, 0.14);
      if (b.hi) { b.box(cx, 7.6, -1.0, w, 0.5, 0.25, { bottom: true }); b.box(cx, h - w / 2 - 0.1, -1.0, w, 0.25, 0.25, { bottom: true }); }
      shopfront(b, cx, w, 4.4, -d, 5, 0);
      trim(b, 0.5); b.box(cx, 4.4, -1.6, w, 1.0, 1.6, { bottom: true });
      b.box(cx, 5.25, -0.75, w, 0.2, 0.3, { bottom: true }); b.box(cx, 4.4, -0.75, w, 0.15, 0.2, { bottom: true });
      if (b.hi) {
        archRing(b, cx, h - w / 2, w / 2, 0.6, 0.24, 22);
        for (const s of [-1, 1]) lantern(b, cx + s * 1.8, 4.45, -1.8);
        // coffers in the vault
        b.at(0, 0, -0.5, 0, () => { trim(b, 0.5, S3); b.archivolt(cx, h - w / 2, w / 2 - 0.15, 0.15, 0.3, w / 2 - 0.15, 18); });
      }
      b.text(['FERRY', 'BUILDING', 'MARKETPLACE'][i + 1], cx, 4.62, -0.78, 5.6, 0.58, '#f0dcae', '#2c2620', 0.5, 'bold {s}px Georgia, "Liberation Serif", serif');
    }
    for (const s of [-1, 1]) {
      const cx = s * (big * 1.5 + side / 2);
      stone(b, 0.5); b.panel(cx - side / 2, cx + side / 2, 0, 9.4, cx, 4.2, 0, 8.2, 2.1, 1.6, { seg: 14 });
      hall(b, 4.2, 8.2, 0.5); b.archGlass(cx, 0, 4.2, 8.2, -1.6, 2.1, 12);
      shopfront(b, cx, 4.2, 8.2, -1.6, 3, 2.1);
      if (b.hi) { frame(b, BRONZE); b.box(cx, 4.3, -1.5, 4.2, 0.5, 0.2, { bottom: true }); }
      stone(b, 0.5); b.rect(cx - side / 2, 9.4, cx - 2.4, H); b.rect(cx + 2.4, 9.4, cx + side / 2, H);
      for (let k = -1; k <= 1; k++) { const x = cx + k * 1.6; stone(b, 0.5); b.panel(x - 0.8, x + 0.8, 9.4, H, x, 1.15, 10.4, 2.8, 0, 0.5); b.mat(0x3a4248, M.glass, { glow: 0.7, cell: [1.15, 2.8] }); b.pane(x, 10.4, -0.5, 1.15, 2.8); frame(b); b.muntins(x, 10.4, 1.15, 2.8, -0.46, 1, 3, 0); }
      trim(b, 0.5); b.box(cx, 10.15, 0.15, 5.2, 0.25, 0.4, { bottom: true }); b.box(cx, 13.2, 0.15, 5.2, 0.3, 0.4, { bottom: true }); b.box(cx, 13.5, 0.22, 5.5, 0.18, 0.5, { bottom: true });
      if (b.hi) { archRing(b, cx, 6.1, 2.1, 0.45, 0.2); tablet(b, cx, 9.0, 3.6, 0.9); lantern(b, cx, 8.2, -0.8); }
    }
    // giant paired columns
    for (const x of [-big * 1.5, -big / 2, big / 2, big * 1.5, -W / 2 + 1.1, W / 2 - 1.1]) {
      stone(b, 0.6, S3); b.bbox(x, 0, 0.6, 2.5, 3.2, 1.6, 0.06);
      trim(b, 0.8); b.box(x, 3.2, 0.6, 2.7, 0.3, 1.8, { bottom: true }); b.box(x, 3.05, 0.6, 2.6, 0.15, 1.7, { bottom: true });
      if (b.hi) {
        b.at(x, 0, 1.4, 0, () => { trim(b, 0.5, S); rusticate(b, -1.2, 1.2, 0.6, 3.0, 0.07); b.mat(0x8d8274, M.dressed, { glow: 0.2 }); boss(b, -1.25, 0, 1.25, 0.6, 0.14); });
      }
      trim(b, 0.8);
      for (const o of [-0.6, 0.6]) b.column(x + o, 3.5, 0.75, 0.45, 10.0);
      b.box(x, 13.5, 0.6, 2.6, 1.1, 1.7, { bottom: true });
      if (b.hi) { b.box(x, 13.5, 0.6, 2.7, 0.2, 1.8, { bottom: true }); b.box(x, 14.0, 0.6, 2.68, 0.12, 1.78, { bottom: true }); }
      b.solid(x, 0.6, 2.5, 1.6, 0, 14);
    }
  });
  for (const s of [-1, 1]) b.at(TX + (s * W) / 2, 0, (ZF + z - 1.2) / 2, (s * Math.PI) / 2, () => {
    const w = z - 1.2 - ZF; stone(b, 0.4); b.panel(-w / 2, w / 2, 0, 14.6, 0, 4.4, 0, 10, 2.2, 1.0);
    hall(b, 4.4, 10, 0.4); b.archGlass(0, 0, 4.4, 10, -1.0); frame(b); b.muntins(0, 0, 4.4, 10, -0.95, 4, 5, 2.2, 0.1);
    if (b.hi) { trim(b, 0.4); archRing(b, 0, 7.8, 2.2, 0.4, 0.18); }
  });
  // entablature and attic over the portico
  const pz = (ZF - 12 + z) / 2, pd = z - (ZF - 12);
  trim(b, 0.55); b.box(TX, 14.5, pz, W, 1.6, pd, { bottom: true }); b.cornice(TX, 14.6, pz, W, pd, 1.5);
  stone(b, 0.5); b.box(TX, 16.1, pz, W, 2.6, pd);
  trim(b, 0.5); b.band(TX, 18.7, pz, W, pd, 0.4, 0.25); b.mat(0x77736c, M.roof); b.box(TX, 18.7, pz, W, 0.4, pd);
  b.solid(TX, pz, W, pd, 17.5, 19.1);
  for (const x of [-14.4, -4.8, 4.8, 14.4]) {
    stone(b, 0.5); b.box(TX + x, 16.1, z + 0.3, 2.6, 3.0, 0.8);
    if (b.hi) b.at(TX + x, 0, z + 0.7, 0, () => { trim(b, 0.5); tablet(b, 0, 16.6, 1.9, 2.1, 0.16, 0.12); b.box(0, 19.1, -0.4, 2.8, 0.2, 1.0, { bottom: true }); });
  }
  // carved dedication across the attic
  if (b.mid) b.at(TX, 0, z, 0, () => {
    ([['PORT OF', -9.6], ['SAN', 0], ['FRANCISCO', 9.6]] as [string, number][]).forEach(([t, x]) => {
      b.signboard('carve:' + t, x, 16.75, 0.03, 6.6, 1.5, inscription(t), 0.5, S); b.signMode(0);
      if (b.hi) { trim(b, 0.5); tablet(b, x, 16.55, 7.0, 1.9, 0.16, 0.14); }
    });
    if (b.hi) { trim(b, 0.5); for (const s of [-1, 1]) tablet(b, s * 18.5, 16.6, 4.6, 1.8, 0.16, 0.12); }
  });
  b.flagOn(TX - 9, 19.1, z - 1, 9, 'ca', 1.6); b.flagOn(TX + 9, 19.1, z - 1, 9, 'us', 1.6);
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
  b.mat(0xa08c70, M.interior, { glow: 1.3 }); b.box(TX, y + base, TZ, w * 0.5, ch, w * 0.5);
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
  const core = W - 0.8;
  stone(b, 0.7); b.box(TX, 14, TZ, core, 26.5, core); b.solid(TX, TZ, W, W, 14, 40.5);
  b.faces(TX, TZ, core, core, (len) => {
    // corner piers stand proud of a recessed field
    stone(b, 0.7);
    for (const s of [-1, 1]) b.box(s * (len / 2 - 0.5), 14, 0.2, 1.8, 26.5, 0.4, { top: false });
    b.box(0, 39.9, 0.2, len, 0.6, 0.4, { bottom: true, top: false });
    if (b.mid) {
      trim(b, 0.7);
      for (const x of [-1.45, 1.45]) { b.box(x, 19, 0.12, 0.45, 13.8, 0.24, { top: false }); if (b.hi) b.box(x, 19, 0.26, 0.2, 13.8, 0.06, { top: false }); }
      for (const s of [-1, 1]) b.box(s * (len / 2 - 1.5), 19, 0.1, 0.2, 20.9, 0.2, { top: false });
      b.box(0, 32.6, 0.15, 7.6, 0.3, 0.3, { bottom: true });
      for (const [x, y] of [[0, 30.2], [-2.6, 26.5], [2.6, 26.5], [0, 22.4]]) {
        b.mat(0x25282a, M.glass, { glow: 0.5, cell: [0.6, 1.8] }); b.pane(x, y, 0.02, 0.6, 1.8);
        if (b.hi) { trim(b, 0.7); b.box(x, y - 0.16, 0.12, 1.1, 0.16, 0.26, { bottom: true }); for (const s of [-1, 1]) b.box(x + s * 0.38, y, 0.08, 0.16, 1.8, 0.16); b.box(x, y + 1.8, 0.1, 1.0, 0.2, 0.22, { bottom: true }); }
      }
    }
    if (b.hi) {
      // quoins on the corner piers
      trim(b, 0.7);
      for (const s of [-1, 1]) b.at(0, 0, 0.4, 0, () => { for (let y = 19.2, k = 0; y < 39.5; y += 0.9, k++) { const o = s * (len / 2 + 0.4), q = o - s * (k % 2 ? 0.9 : 1.4); boss(b, Math.min(o, q), y, Math.max(o, q), y + 0.8, 0.08, 0.05); } });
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

const GLYPHS = glyphs as unknown as Record<string, { w: number; o: V2[][]; h: V2[][] }>;
const TRACK = 0.22, SPACE = 0.6;
const textWidth = (t: string) => [...t].reduce((w, c) => w + (c === ' ' ? SPACE : GLYPHS[c].w + TRACK), -TRACK);

/** Extruded channel letters on a steel gantry, lit red at night. Faces +z of the current frame. */
function roofSign(b: Builder, text: string, H: number, y: number, foot: number) {
  const w = textWidth(text) * H;
  let x = -w / 2;
  for (const c of text) {
    if (c === ' ') { x += SPACE * H; continue; }
    const g = GLYPHS[c], T2 = (r: V2[]) => r.map(([u, v]): V2 => [x + u * H, y + v * H]);
    const o = T2(g.o[0]), hs = g.h.map(T2);
    b.mat(0x2a2a2c, M.steel, { p: 0 }); b.extrude(o, -0.5, 0, hs, { front: false });
    b.mat(0xff3a1c, M.letters, { glow: 1 }); b.extrude(o, 0, 0, hs, { back: false });
    x += (g.w + TRACK) * H;
  }
  if (!b.mid) return;
  frame(b, 0x34363a);
  const n = Math.max(2, Math.round(w / b.pick(3.2, 8, 8)));
  for (let i = 0; i <= n; i++) {
    const px = -w / 2 + (w * i) / n;
    b.beam([px, foot, -0.65], [px, y + H, -0.65], 0.16);
    if (b.hi) { b.beam([px, y + H * 0.8, -0.65], [px, foot, -4], 0.12); if (i < n) b.beam([px, y, -0.7], [px + w / n, y + H, -0.7], 0.08); }
  }
  for (const k of [0.12, 0.88]) b.beam([-w / 2, y + H * k, -0.62], [w / 2, y + H * k, -0.62], 0.14);
  b.box(0, y - 0.35, -0.5, w, 0.12, 1.2, { bottom: true });
}

/** Paved forecourt bridging the gap between the pier deck and the Embarcadero. */
function forecourt(b: Builder, f: number) {
  const z0 = ZF + 1.5, z1 = 31, z2 = 39, n = 20, X = (i: number) => -104 + (208 * i) / n;
  const end = (i: number) => Math.max(-1.5, Math.min(1.5, b.ground(X(i), z2))) + 0.04;
  const pave = () => b.mat(0x9a9084, M.plain, { tex: T.granite });
  for (let i = 0; i < n; i++) {
    const a = X(i), c = X(i + 1), ya = end(i), yc = end(i + 1);
    pave();
    b.quad([a, 0.3, z1], [c, 0.3, z1], [c, 0.3, z0], [a, 0.3, z0], [a, -z1, c, -z0]);
    b.quad([a, ya, z2], [c, yc, z2], [c, 0.3, z1], [a, 0.3, z1], [a, -z2, c, -z1]);
    b.deck([(a + c) / 2, 0.3, z1], [(a + c) / 2, (ya + yc) / 2, z2], c - a, { solid: false, surface: 'concrete' });
    b.mat(0x8a8278, M.plain, { tex: T.weathered }); b.quad([a, f, z2], [c, f, z2], [c, yc, z2], [a, ya, z2]);
  }
  b.solid(0, (z0 + z1) / 2, 208, z1 - z0, f, 0.3);
  for (const [i, s] of [[0, -1], [n, 1]]) { const x = X(i); b.face([x, f, z0], [x, f, z2], [x, end(i), z2], [x, 0.3, z1], [s, 0, 0]); b.face([x, f, z0], [x, 0.3, z1], [x, 0.3, z0], [x, 0.3, z0], [s, 0, 0]); }
  if (b.hi) {
    // granite bollards along the promenade
    for (let x = -100; x <= 100; x += 4) { if (Math.abs(x - TX) < 12) continue; b.mat(0x6e6a64, M.dressed, { glow: 0.1 }); b.lathe(x, 0.3, z1 - 0.6, [[0.2, 0], [0.18, 0.7], [0.12, 0.82], [0, 0.85]], 8); }
  }
}

export const ferryBuilding: LandmarkDef = {
  id: 'ferryBuilding', ...siteOf(FP.ferry, 233.6), extent: [95, 22], seat: 0.9, lod: [350, 1400, 16000], flood: 0xffd8b0, wear: 0.4, ao: 4, aoStrength: 0.55,
  city: [150, 120, -Math.PI / 2, 5], wash: [0, 6, 9.6, 0.75], wash2: [19, 12, 0.1],
  clear: [[-75, -4, 30], [75, -4, 30], [-45, -4, 30], [45, -4, 30]],
  view: [-30, 24, 112, 12, 32, 10],
  build(b) {
    b.section('root'); b.aoHeight = 0;
    const f = b.footing(0, 0, 200, 56);
    b.mat(0x8a8680, M.plain, { tex: T.weathered }); b.span(-104, f, ZB - 3, 104, 0.3, ZF + 1.5, { top: false });
    b.mat(0x9a9084, M.plain, { tex: T.granite }); b.quad([-104, 0.3, ZF + 1.5], [104, 0.3, ZF + 1.5], [104, 0.3, ZB - 3], [-104, 0.3, ZB - 3], [-104, -ZF - 1.5, 104, -ZB + 3]);
    b.solid(0, -5.25, 208, 51.5, f, 0.3);
    forecourt(b, f);
    b.push(0, 0.3, 0);
    const L = TX - 21.5, Rr = TX + 21.5, ml = (-100 + L) / 2, mr = (100 + Rr) / 2;
    // Roof lettering faces the Embarcadero, where the player starts.
    const H = 4.2, sign = (t: string, dir: number) => { const w = textWidth(t) * H; b.at(TX + dir * (24 + w / 2), 0, 8, 0, () => roofSign(b, t, H, 22.2, 16)); };
    wing(b, -100, ml, 'north1', -1, 0); wing(b, ml, L, 'north2', 0, 3); sign('PORT OF', -1);
    wing(b, Rr, mr, 'south1', 0, 5); sign('SAN FRANCISCO', 1);
    wing(b, mr, 100, 'south2', 1, 6);
    b.section('center', { hp: 320, mode: 'crumble' });
    b.at(TX, 0, ZB, Math.PI, () => bayArcade(b, 43));
    roofRun(b, L, Rr);
    b.mat(0x77736c, M.plain); for (const x of [L + 1, Rr - 1]) b.box(x, 0, ZM, 0.3, EAVE, 44);
    portico(b);
    clockTower(b);
    b.pop();
  },
};
