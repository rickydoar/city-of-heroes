import { type Builder, type Surf, type P2, type V3, CUT, toPts, obb, rect, ngon } from '../builder';
import { S, metal, shade, lamp, facade, holedWall, decal, stairs, flag, type Hole } from '../kit';
import type { LandmarkDef, Geo } from '../types';
import { GRANITE, PI, stone, trim, gilt, slab, boss, mould, cornProf, disc, ring, blob, limb, doric, FRONT_ARC, win, archOpen, rusticate, entablature, balus, giltRail, pediment, finial, roundel, scrollBand, carve } from './cityHallKit';

// Vertical rhythm (m above the entrance grade).
const BASE = 10, COLTOP = 22, ENT = 26, ROOF = 30;
const PCOL = 26.5, PENT = 31.5, PAPEX = 38.3;
const HX = 43, HZ = 61, WX = 20, WZ0 = 20, WZ1 = 37.5, HZ_HALL = 15.5, CZ = 47.5;

const ROOFS = S('tar', 0x77756f, { wear: 0.8, glow: 0 });
const LEAD = S('metal', 0x6c747c, { wear: 0.7, rough: 0.55, glow: 0 });
const DOME_C = 0x66707c;

interface Ctx { b: Builder; bot: number; lit: number }
const baseS = (c: Ctx) => stone(0.12 * c.lit, { color: shade(GRANITE, 0.95), wear: 0.75 });
const wallS = (c: Ctx) => stone(1 * c.lit, { ao: 0.92 });
const colS = (c: Ctx) => trim(0.4 * c.lit);
const entS = (c: Ctx) => trim(0.4 * c.lit);
const attS = (c: Ctx) => stone(0.15 * c.lit);

/** Wall frame on the edge a->b with +z outward. */
function side(b: Builder, a: P2, c: P2, fn: (len: number) => void) { b.edge(a, c, 0, fn); }

function plinth(c: Ctx, x0: number, x1: number, z = 0.35) {
  const { b } = c;
  b.set(S('concrete', shade(GRANITE, 0.85), { glow: 0.06, wear: 0.6 }));
  b.aabb(x0, c.bot, z - 3, x1, 1.6, z, 'bk');
  if (b.hi) b.sweep([[x0, z], [x1, z]], 1.6, [[0, 0], [-0.2, 0.25]], false);
}

/** Rusticated ground storey with tall windows. */
function groundStorey(c: Ctx, len: number, bays: number[], ww = 2.1) {
  const { b } = c, s = baseS(c);
  plinth(c, 0, len);
  const holes: Hole[] = bays.map((x) => [x - ww / 2, 3, x + ww / 2, 7.6]);
  rusticate(b, 0, len, 1.6, BASE - 0.7, holes, s, 0.77);
  for (const h of holes) {
    win(b, h[0], h[1], h[2], h[3], s, { d: 0.5, cols: 2, rows: 3 });
    if (b.hi) b.with(trim(0.15 * c.lit), () => b.extrude([[(h[0] + h[2]) / 2 - 0.25, h[3]], [(h[0] + h[2]) / 2 + 0.25, h[3]], [(h[0] + h[2]) / 2 + 0.35, h[3] + 0.8], [(h[0] + h[2]) / 2 - 0.35, h[3] + 0.8]], 0, 0.22));
  }
  b.set(trim(0.15 * c.lit));
  b.aabb(0, BASE - 0.7, -3, len, BASE - 0.3, 0.15, 'ktb');
  mould(b, 0, len, BASE - 0.3, 0.15, [[0, 0], [0.3, 0.1], [0.3, 0.3], [-0.2, 0.3]], false);
  b.floor(0, -3, len, 0, BASE);
}

/** Two storeys of windows between columns. */
function orderWall(c: Ctx, len: number, bays: number[], z: number, top = COLTOP, ww = 2.1) {
  const { b } = c, w = wallS(c), t = trim(0.95 * c.lit);
  b.at(0, 0, z, 0, () => {
    const h1 = 4.6, y2 = BASE + 7.2;
    const holes: Hole[] = [];
    for (const x of bays) { holes.push([x - ww / 2, BASE + 0.5, x + ww / 2, BASE + 0.5 + h1]); holes.push([x - ww / 2, y2, x + ww / 2, y2 + 3.1]); }
    b.set(w); holedWall(b, 0, BASE, len, top, holes, 0, 0.7);
    holes.forEach((h, i) => win(b, h[0], h[1], h[2], h[3], w, i % 2 ? { d: 0.35, rows: 2, surround: t } : { d: 0.4, rows: 4, surround: t, head: true, sill: false }));
    if (b.hi) b.with(t, () => {
      for (const x of bays) {
        boss(b, x - ww / 2 - 0.2, BASE + 6.3, x + ww / 2 + 0.2, y2 - 0.3, 0, 0.08);
        carve(b, 'swag', x - ww / 2 - 0.3, y2 + 3.45, x + ww / 2 + 0.3, top - 0.1, 0.02, t, [0, 0.45, 1, 1]);
      }
    });
  });
}

/** Attic storey set back behind the balustrade. */
function attic(c: Ctx, len: number, bays: number[], z: number, posts?: number[]) {
  const { b } = c, s = attS(c), t = trim(0.2 * c.lit);
  balus(b, 0, len, ENT, -0.3, 1.25, trim(0.25 * c.lit), posts);
  b.set(ROOFS); b.floor(0, z, len, 0, ENT);
  b.at(0, 0, z, 0, () => {
    const holes: Hole[] = bays.map((x) => [x - 0.8, ENT + 1.1, x + 0.8, ENT + 2.6]);
    b.set(s); holedWall(b, 0, ENT, len, ROOF, holes);
    for (const h of holes) win(b, h[0], h[1], h[2], h[3], s, { d: 0.35, cols: 1, rows: 1, surround: b.hi ? t : undefined, sill: false });
    b.set(t);
    mould(b, 0, len, ROOF - 0.6, 0, cornProf(b, 0.45, 0.6), false);
    b.aabb(0, ROOF, -0.5, len, ROOF + 1.1, 0.05);
    scrollBand(b, 0, len, ROOF, 1.1, 0.05);
  });
}

function pedestal(c: Ctx, x: number, z: number, w = 1.9) {
  const { b } = c;
  b.set(trim(0.3 * c.lit));
  if (b.lo) return;
  b.box(x, BASE, z, w, 1.0, w);
  if (b.hi) b.box(x, BASE + 1.0, z, w + 0.15, 0.15, w + 0.15, '');
}

/** Giant colonnade run. */
function colonnade(c: Ctx, len: number, n: number) {
  const { b } = c, m = len / n;
  const bays = Array.from({ length: n }, (_, i) => (i + 0.5) * m);
  const posts = Array.from({ length: n + 1 }, (_, i) => Math.min(len - 0.9, Math.max(0.9, i * m)));
  groundStorey(c, len, bays);
  const D = 1.9;
  orderWall(c, len, bays, -D);
  for (let i = 0; i <= n; i++) {
    const x = posts[i];
    pedestal(c, x, -0.85);
    doric(b, x, BASE + 1.1, -0.85, 0.72, COLTOP - BASE - 1.1, { s: colS(c), arc: [-PI / 2 - 2.4, -PI / 2 + 2.4], flutes: 16 });
    if (i < n) giltRail(b, x + 0.95, posts[i + 1] - 0.95, BASE, -0.3);
  }
  entablature(b, 0, len, COLTOP, 0, ENT - COLTOP, entS(c), { depth: D + 0.2 });
  attic(c, len, bays, -2.6, posts);
}

/** End pavilion with paired columns and a small pediment. */
function pavilion(c: Ctx, len: number, seed: number) {
  const { b } = c, cx = len / 2, wide = len > 15;
  const bays = wide ? [cx - 3.6, cx + 3.6] : [cx];
  const inner = wide ? 5.9 : 2.6, outer = Math.min(len / 2 - 1, inner + 2.1);
  groundStorey(c, len, bays, wide ? 2.2 : 2.6);
  const D = 1.6;
  orderWall(c, len, bays, -D, COLTOP, wide ? 2.2 : 2.6);
  const xs = wide ? [cx - outer, cx - inner, cx, cx + inner, cx + outer] : [cx - outer, cx - inner, cx + inner, cx + outer];
  for (const x of xs) { pedestal(c, x, -0.8, 1.8); doric(b, x, BASE + 1.1, -0.8, 0.72, COLTOP - BASE - 1.1, { s: colS(c), arc: FRONT_ARC, flutes: 16 }); }
  for (const x of bays) giltRail(b, x - (wide ? 1.4 : 1.7), x + (wide ? 1.4 : 1.7), BASE, -0.3);
  b.set(stone(0.5 * c.lit));
  for (const [a, e] of [[0, cx - outer - 0.9], [cx + outer + 0.9, len]]) if (e - a > 0.2) b.aabb(a, BASE, -D, e, COLTOP, -0.2, 'bkt');
  entablature(b, 0, len, COLTOP, 0, ENT - COLTOP, entS(c), { depth: D + 0.4, ends: true });
  const pw = outer * 2 + 1.6;
  pediment(b, cx, pw, ENT, pw * 0.2, 0, 4.5, trim(0.35 * c.lit), LEAD, seed, false);
  b.set(ROOFS); b.floor(0, -8, len, 0, ENT);
}

/** Plain return wall filling a jog. */
function jog(c: Ctx, len: number, top = ENT) {
  const { b } = c;
  b.set(baseS(c)); b.panel(0, c.bot, len, BASE);
  b.set(stone(0.3 * c.lit)); b.panel(0, BASE, len, top);
}

/** Solid mass behind facades, inset on exposed sides. */
function mass(c: Ctx, x0: number, x1: number, z0: number, z1: number, inset: { e?: number; w?: number; n?: number; s?: number }, top = ROOF) {
  const { b } = c;
  const [a, e, n, s] = [Math.min(x0, x1), Math.max(x0, x1), Math.min(z0, z1), Math.max(z0, z1)];
  const ia = a + (inset.w ?? 0), ie = e - (inset.e ?? 0), inn = n + (inset.n ?? 0), is = s - (inset.s ?? 0);
  b.set(stone(0.1, { ao: 0.8 }));
  b.aabb(ia, c.bot, inn, ie, top, is, 'bt');
  b.set(ROOFS); b.floor(ia, inn, ie, is, top);
  b.solid((a + e) / 2, (n + s) / 2, e - a, s - n, c.bot, top);
}

/** Low hipped metal roof with skylight glazing over a wing. */
function wingRoof(b: Builder, cx: number, cz: number, w: number, d: number) {
  b.set(LEAD); b.taper(cx, ROOF, cz, w, d, Math.max(2, w - 8), Math.max(2, d - 8), 2.6);
  if (b.hi) { b.set(S('metal', 0x7d848a, { glow: 0, rough: 0.6 })); const along = w > d, L = along ? w : d; for (let t = -L / 2 + 4.5; t < L / 2 - 4; t += 3) for (const s of [-1, 1]) { const e = (along ? d : w) / 2; const P = (o: number, y: number): V3 => along ? [cx + t, y, cz + s * o] : [cx + s * o, y, cz + t]; b.beam(P(e, ROOF + 0.03), P(e - 4, ROOF + 2.63), 0.12, 0.08); } }
  if (!b.lo) {
    b.set(metal(0x4a5560, 0.4, 0.2, { glow: 0 }));
    const along = w > d;
    b.taper(cx, ROOF + 2.6, cz, along ? w - 12 : 5, along ? 5 : d - 12, along ? w - 13 : 0.4, along ? 0.4 : d - 13, 1.2);
  }
  b.solid(cx, cz, w - 4, d - 4, ROOF - 1, ROOF + 2.6);
}

function courtWall(b: Builder, a: P2, e: P2, top = ROOF) {
  side(b, a, e, (len) => {
    const n = Math.max(1, Math.round(len / 4.5)), f = Math.round(top / 5);
    b.set(facade('concrete', 0xa9a59c, 'punched', 3, { glow: 0, ao: 0.8 }));
    b.panel(0, 0, len, top, 0.02, [[0, 0], [n * 3.6, 0], [n * 3.6, f * 4], [0, f * 4]]);
    b.set(trim(0)); b.aabb(0, top, -0.4, len, top + 1, 0.05);
  });
}

/** Ceremonial portico. Frame: x centred, z=0 at the column front. */
function portico(c: Ctx, depth: number, arched: boolean, seed: number) {
  const { b } = c;
  const hw = 12.4, xs = [-10.6, -8.4, -2.8, 2.8, 8.4, 10.6], bays = [-5.6, 0, 5.6];
  const s = baseS(c), t = trim(0.3 * c.lit), back = -depth;
  const FL = 1.0;
  // base
  b.set(s);
  b.aabb(-hw, c.bot, back - 1, hw, FL, 0.3, 'k');
  b.at(0, 0, 0.3, 0, () => {
    const r = 1.9, ys = arched ? 5.6 : 6.4, top = arched ? ys + r : 7.2;
    const holes: Hole[] = bays.map((x) => [x - r, FL, x + r, top]);
    rusticate(b, -hw, hw, FL, BASE - 0.6, holes, s, 0.7);
    for (const x of bays) {
      if (arched) archOpen(b, x, FL, r, ys, 1.4, s, t, { door: true, ringW: 0.55 });
      else {
        b.set(s);
        b.quad([x - r, FL, 0], [x - r, FL, -1.2], [x - r, top, -1.2], [x - r, top, 0], undefined, [0.9, 0.5, 0.5, 0.8]);
        b.quad([x + r, FL, -1.2], [x + r, FL, 0], [x + r, top, 0], [x + r, top, -1.2], undefined, [0.5, 0.9, 0.8, 0.5]);
        b.quad([x - r, top, 0], [x - r, top, -1.2], [x + r, top, -1.2], [x + r, top, 0], undefined, [0.6, 0.4, 0.4, 0.6]);
        decal(b, 'bronzeDoor', x - r, FL, x + r, top, b.lo ? 0.04 : -1.2, { glow: 0.5 });
        if (!b.lo) b.with(t, () => { slab(b, x - r - 0.4, FL, x - r, top, 0, 0.25); slab(b, x + r, FL, x + r + 0.4, top, 0, 0.25); slab(b, x - r - 0.5, top, x + r + 0.5, top + 0.6, 0, 0.3); });
      }
      b.light(x, 5.5, 1.5, 0xffc080, { intensity: x === 0 ? 40 : 0, range: 25, glare: 0.6 });
    }
    // balcony with consoles
    b.set(t);
    b.aabb(-9, BASE - 0.6, -0.3, 9, BASE, 1.3, 'k');
    b.aabb(-hw, BASE - 0.6, -0.5, hw, BASE, 0.2, 'k');
    if (!b.lo) for (const x of [-8.4, -2.8, 2.8, 8.4]) {
      b.push(); b.move(x, BASE - 0.6, 0); b.rotY(-PI / 2);
      b.extrude([[0, 0], [0, -2.2], [0.3, -2.2], [0.45, -1.2], [0.9, -0.5], [1.2, -0.3], [1.2, 0]], -0.4, 0.4, { back: true });
      b.pop();
    }
    if (!arched) for (const x of bays) carve(b, 'frieze', x - 2, 7.9, x + 2, BASE - 0.7, 0.12, t, [0, 0.5, 1, 0.85]);
    giltRail(b, -8.8, 8.8, BASE, 1.15, 1.2);
    // steps
    const g = Math.min(b.groundAt(0, 3), FL - 0.3);
    b.set(S('concrete', 0xa29f98, { glow: 0.1, wear: 0.6 }));
    b.aabb(-9, c.bot, 0, 9, FL, 1.2, 'bk');
    b.solid(0, 0.6, 18, 1.2, c.bot, FL);
    const ze = stairs(b, -9, 9, FL, Math.max(g, FL - 3), 1.2, 0.36, 0.16, c.bot);
    for (const sd of [-1, 1]) {
      b.set(t);
      b.box(sd * 10.2, c.bot, (ze + 0.3) / 2, 2.4, FL + 0.9 - c.bot, ze + 0.3);
      b.solid(sd * 10.2, (ze + 0.3) / 2, 2.4, ze + 0.3, c.bot, FL + 0.9);
      lampStandard(b, sd * 10.2, FL + 0.9, ze - 0.9);
    }
  });
  b.set(s);
  b.aabb(-hw, FL, back - 1, hw, BASE, 0.3, 'fk');
  b.at(-hw, 0, back, PI / -2, () => rusticate(b, 0, depth + 0.3, FL, BASE - 0.6, [], s, 0.7));
  b.at(hw, 0, 0.3, PI / 2, () => rusticate(b, 0, depth + 0.3, FL, BASE - 0.6, [], s, 0.7));

  // colonnade
  const wz = back + 0.3;
  for (const x of xs) {
    b.set(trim(0.4)); b.box(x, BASE, -1.1, 2.1, 0.8, 2.1);
    doric(b, x, BASE + 0.8, -1.1, 0.85, PCOL - BASE - 0.8, { s: trim(0.75), flutes: 20 });
  }
  const w = stone(0.9, { ao: 0.9 }), tw = trim(0.85);
  b.at(0, 0, wz, 0, () => {
    const holes: Hole[] = [];
    for (const x of bays) {
      if (arched) { holes.push([x - 1.2, BASE + 0.4, x + 1.2, BASE + 5.4]); holes.push([x - 1.2, BASE + 7.2, x + 1.2, BASE + 10.4]); }
      else holes.push([x - 1.8, BASE + 0.4, x + 1.8, BASE + 9.6]);
    }
    b.set(w); holedWall(b, -hw, BASE, hw, PCOL, holes, 0, 0.7);
    holes.forEach((h, i) => {
      if (arched) win(b, h[0], h[1], h[2], h[3], w, { d: 0.5, rows: i % 2 ? 3 : 4, surround: tw, head: i % 2 === 0, sill: i % 2 === 1 });
      else archOpen(b, (h[0] + h[2]) / 2, h[1], 1.8, h[3] - 1.8, 0.6, w, tw);
    });
    b.set(tw);
    for (const x of xs) if (!b.lo) slab(b, x - 0.75, BASE, x + 0.75, PCOL, 0, 0.25, 'kbt');
    for (const x of bays) cartouche(b, x, PCOL - 2.9, 0, tw);
  });
  // side walls of the loggia
  b.set(stone(0.5));
  for (const sd of [-1, 1]) {
    const x0 = sd < 0 ? -hw : hw - 0.8;
    b.aabb(x0, BASE, back - 1, x0 + 0.8, PCOL, -2.3, 'bt');
  }
  entablature(b, -hw, hw, PCOL, 0, PENT - PCOL, trim(0.55), { depth: depth + 1, ends: true });
  b.set(trim(0.8, { ao: 0.7 }));
  b.quad([-hw, PCOL - 0.01, back], [hw, PCOL - 0.01, back], [hw, PCOL - 0.01, 0], [-hw, PCOL - 0.01, 0]);
  pediment(b, 0, hw * 2, PENT, PAPEX - PENT, 0, depth + 8, trim(0.5), LEAD, seed, true);
  for (const x of [-9, 0, 9]) flag(b, x, PAPEX - Math.abs(x) * (PAPEX - PENT) / hw - 0.5, -3, 11 + Math.abs(x) * 0.4, 'flag', 3, 0.5 + x * 0.02);
  b.light(0, BASE + 3, 4, 0xffc890, { intensity: 80, range: 35, glare: 0 });
  b.solid(0, back / 2, hw * 2, depth + 0.6, c.bot, PENT);
  b.solid(0, back / 2 - 4, hw * 2, depth + 8, PENT - 1, PAPEX, { gable: (PAPEX - PENT) / hw });
}

function cartouche(b: Builder, x: number, y: number, z: number, s: Surf) {
  if (b.lo) return;
  carve(b, 'swag', x - 1.95, y - 2.4, x + 1.95, y + 2.4, z + 0.02, s, [0.05, 0, 0.95, 1]);
  b.with(s, () => {
    const seg = b.q(16, 10, 6);
    disc(b, x, y, z + 0.03, 1.05, 1.5, seg, 0.15);
    ring(b, x, y, z + 0.03, 1.05, 1.5, 0.35, 0.3, seg);
    blob(b, x, y + 1.95, z, 0.45, 0.4, 0.4, 8);
    if (b.hi) for (const sd of [-1, 1]) {
      limb(b, x + sd * 1.5, y + 1.4, x + sd * 1.6, y - 1.2, 0.22, z, 0.3);
      limb(b, x + sd * 0.3, y + 1.9, x + sd * 1.5, y + 1.5, 0.2, z, 0.3);
      limb(b, x + sd * 1.5, y - 1.3, x + sd * 0.2, y - 2.05, 0.2, z, 0.3);
      blob(b, x + sd * 1.5, y + 1.6, z, 0.32, 0.32, 0.35, 6);
    }
  });
}

function lampStandard(b: Builder, x: number, y: number, z: number) {
  if (!b.lo) {
    b.set(S('metal', 0x2f3a36, { rough: 0.4 }));
    b.lathe(x, y, z, [[0.35, 0], [0.3, 0.5], [0.14, 0.9], [0.1, 3.6], [0.2, 3.8]], 8);
    b.beam([x - 0.7, y + 3.3, z], [x + 0.7, y + 3.3, z], 0.08);
    b.set(lamp(0xffd09a, 1.6));
    b.sphere(x, y + 4.1, z, 0.3, 8, 1.2);
    for (const s of [-1, 1]) b.sphere(x + s * 0.7, y + 3.6, z, 0.24, 8, 1.2);
  }
  b.light(x, y + 4, z, 0xffc890, { glare: 2.2 });
}

/** Transverse hall behind each portico. */
function hall(c: Ctx, sd: number) {
  const { b } = c;
  const rot = sd > 0 ? PI / 2 : -PI / 2;
  const len = HX - WX;
  mass(c, sd * WX, sd * HX, -HZ_HALL, HZ_HALL, sd > 0 ? { e: 0.8 } : { w: 0.8 }, 34);
  b.at(sd * HX, 0, 0, rot, () => {
    // front shoulders
    for (const [a, e] of [[-HZ_HALL, -12.4], [12.4, HZ_HALL]]) {
      b.at(a, 0, 1.4, 0, () => {
        const l = e - a;
        plinth(c, 0, l, 0.3);
        rusticate(b, 0, l, 1.6, BASE, [], baseS(c), 0.7);
        b.set(stone(0.35 * c.lit)); b.aabb(0, BASE, -1.6, l, PCOL, 0, 'bkt');
        b.set(baseS(c)); b.aabb(0, c.bot, -1.6, l, BASE, 0, 'bkt');
        entablature(b, 0, l, PCOL, 0, PENT - PCOL, entS(c), { depth: 1.6, ends: true });
        if (!b.lo) {
          b.set(trim(0.4)); ring(b, l / 2, PCOL - 2, 0, 0.7, 0.7, 0.25, 0.2, 12);
          for (const x of [0.45, l - 0.45]) slab(b, x - 0.4, BASE, x + 0.4, PCOL, 0, 0.2, 'kbt');
          carve(b, 'swag', 0.95, PCOL - 5, l - 0.95, PCOL - 3.3, 0.02, trim(0.35), [0.1, 0.45, 0.5, 1]);
        }
      });
    }
    b.solid(0, 0.7, HZ_HALL * 2, 1.4, c.bot, PENT);
    b.set(attS(c));
    b.panel(-HZ_HALL, PENT, HZ_HALL, 34, 0.01);
  });
  // exposed upper walls of the hall
  const p = rect(sd * (WX + len / 2), 0, len, HZ_HALL * 2);
  b.set(trim(0.25)); b.sweep(p, 33.2, cornProf(b, 0.6, 0.8));
  if (!b.lo) b.walls(p, 34, (l) => balus(b, 0.3, l - 0.3, 0, -0.3, 1.1, trim(0.25)));
  b.set(LEAD); b.taper(sd * (WX + len / 2), 34, 0, len - 3, 20, len - 5, 6, 3.5);
  b.solid(sd * (WX + len / 2), 0, 20, len - 3, 33, 37.5, { gable: 0.35, rot: PI / 2 });
  // side faces above the wings
  for (const zz of [-1, 1]) b.at(sd * (WX + len / 2), 0, zz * HZ_HALL, zz > 0 ? 0 : PI, () => {
    b.set(attS(c)); b.panel(-len / 2, ENT, len / 2, 34, 0.02);
    b.set(stone(0.3)); b.panel(-len / 2, BASE, len / 2, ENT, 0.02);
  });
}

// ---------------- dome ----------------
const NB = 16;
const bayA = (i: number) => i / NB * PI * 2; // angle of bay centre, 0 = east

function around(b: Builder, a: number, r: number, fn: () => void) {
  b.at(Math.cos(a) * r, 0, -Math.sin(a) * r, a + PI / 2, fn);
}

function podium(b: Builder) {
  const s = stone(0.3), t = trim(0.35);
  const sq = rect(0, 0, 39, 39);
  b.set(s); b.prism(sq, ROOF - 2, 32.5, { roof: ROOFS });
  b.set(t); b.sweep(sq, 31.8, cornProf(b, 0.6, 0.7));
  // octagonal stage
  const A = 19, B = 9.5;
  const oct: P2[] = [[A, -B], [A, B], [B, A], [-B, A], [-A, B], [-A, -B], [-B, -A], [B, -A]];
  b.set(s); b.prism(oct, 32.5, 40.5, { roof: ROOFS });
  b.set(t); b.sweep(oct, 39.4, cornProf(b, 0.8, 1.1));
  b.sweep(oct, 35, [[0, 0], [0.3, 0.1], [0.3, 0.5], [0, 0.6]]);
  if (!b.lo) b.walls(oct, 40.5, (l) => balus(b, 0.4, l - 0.4, 0, -0.4, 1.2, t));
  if (!b.lo) b.walls(oct, 0, (l) => {
    b.set(t);
    const n = Math.max(2, Math.round(l / 4.5));
    for (let i = 0; i < n; i++) {
      const x = (i + 0.5) * l / n;
      boss(b, x - 1.5, 36.3, x + 1.5, 38.7, 0, 0.15);
      carve(b, 'swag', x - 1.4, 36.4, x + 1.4, 38.6, 0.17, t, [0, 0.3, 1, 1]);
    }
  });
  // corner blocks
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    b.set(s); b.box(sx * 15.5, 32.5, sz * 15.5, 7.5, 3.5, 7.5);
    b.set(t); b.box(sx * 15.5, 36, sz * 15.5, 8, 0.4, 8, '');
    b.taper(sx * 15.5, 36.4, sz * 15.5, 6.5, 6.5, 3, 3, 1.2);
  }
  // round stylobate
  const seg = b.q(48, 32, 16);
  b.set(stone(0.35));
  b.lathe(0, 0, 0, b.lo ? [[17.2, 40.5], [17, 45.5]] : [[17.4, 40.5], [17.4, 42], [17.1, 42.3], [17.1, 44.8], [17.4, 45.1], [17.4, 45.5]], seg, { top: true });
  b.solid(0, 0, 39, 39, ROOF - 2, 32.5);
  b.solidCyl(0, 0, 19.5, 32, 40.5);
  b.solidCyl(0, 0, 17.2, 40, 45.5);
}

function drum(b: Builder) {
  const R = 14.6, y0 = 45.5, y1 = 54, y2 = 56.6;
  const w = stone(0.9, { ao: 0.95 }), t = trim(0.8), cs = trim(0.65);
  const bw = 2 * R * Math.tan(PI / NB);
  for (let i = 0; i < NB; i++) {
    const a = bayA(i);
    around(b, a, R, () => {
      const h: Hole = [-1.15, y0 + 1.2, 1.15, y0 + 6.2];
      b.set(w); holedWall(b, -bw / 2 - 0.02, y0, bw / 2 + 0.02, y1, [h], 0, 0.75);
      win(b, h[0], h[1], h[2], h[3], w, { d: 0.6, cols: 3, rows: 5, surround: t, sill: false, frame: metal(0x7a5a34, 0.4, 0.4, { glow: 0.3 }) });
      b.set(t);
      if (!b.lo) {
        slab(b, -1.7, h[3] + 0.28, 1.7, h[3] + 0.55, 0, 0.4);
        b.extrude([[-1.75, h[3] + 0.55], [1.75, h[3] + 0.55], [0, h[3] + 1.5]], 0, 0.4);
        if (b.hi) b.with({ ...t, ao: 0.7 }, () => b.face([-1.2, h[3] + 0.7, 0.41], [1.2, h[3] + 0.7, 0.41], [0, h[3] + 1.3, 0.41]));
      }
      // entablature
      b.set(trim(0.6));
      b.panel(-bw / 2 - 0.05, y1, bw / 2 + 0.05, y2, 0.3);
      b.quad([-bw / 2, y1, 0], [bw / 2, y1, 0], [bw / 2, y1, 0.3], [-bw / 2, y1, 0.3]);
      if (!b.lo) {
        b.aabb(-bw / 2, y1 + 0.5, 0.3, bw / 2, y1 + 0.7, 0.42, 'klr');
        for (const x of [-1.1, 0, 1.1]) roundel(b, x, y1 + 1.3, 0.3, 0.42, true, trim(0.6));
      }
      b.sweep([[-bw / 2 - 0.1, 0.3], [bw / 2 + 0.1, 0.3]], y2 - 0.7, cornProf(b, 0.7, 0.7, 1), false);
      balus(b, -bw / 2 + 1.2, bw / 2 - 1.2, y0, 1.6, 1.1, trim(0.4), []);
    });
    // pier between bays
    const pa = a + PI / NB;
    const diag = i % 2 === 1;
    around(b, pa, R, () => {
      const pw = diag ? 2.5 : 1.5, out = diag ? 2.0 : 1.5;
      b.set(trim(0.45)); b.aabb(-pw / 2 - 0.1, y0, -0.3, pw / 2 + 0.1, y0 + 1.2, out + 0.2, b.lo ? 'bklr' : 'bk');
      b.set(w); if (!b.lo) b.aabb(-pw / 2 + 0.1, y0 + 1.2, -0.3, pw / 2 - 0.1, y1, 0.7, 'bkt');
      const cols = diag && !b.lo ? [-0.62, 0.62] : [0];
      for (const x of cols) doric(b, x, y0 + 1.2, out - 0.55, diag ? 0.5 : 0.58, y1 - y0 - 1.2, { s: cs, corinthian: true, flutes: 0, arc: [-PI / 2 - 2.3, -PI / 2 + 2.3] });
      b.set(trim(0.6)); b.aabb(-pw / 2, y1, -0.3, pw / 2, y2 - 0.7, out, b.lo ? 'ktb' : 'kt');
      if (b.lo) b.aabb(-pw / 2 - 0.3, y2 - 0.7, 0.3, pw / 2 + 0.3, y2, out + 0.3, 'k'); else b.sweep([[-pw / 2, 0.3], [-pw / 2, out], [pw / 2, out], [pw / 2, 0.3]], y2 - 0.7, cornProf(b, 0.5, 0.7), false);
      b.floor(-pw / 2, -0.5, pw / 2, out, y2);
      b.set(trim(0.5)); if (!b.lo) b.box(0, y2, out - 0.6, 1.1, 0.9, 1.1);
      if (!b.lo || diag) finial(b, 0, y2 + (b.lo ? 0 : 0.9), out - 0.6, diag ? 1.35 : 1.05);
    });
  }
  b.set(ROOFS); b.cap(ngon(0, 0, R + 0.5, NB), y2 - 0.02);
  b.solidCyl(0, 0, 16, 45, y2);

  // attic with swags
  const RA = 14.0, ya = 60.4, aw = 2 * RA * Math.tan(PI / NB);
  for (let i = 0; i < NB; i++) {
    around(b, bayA(i), RA, () => {
      b.set(stone(0.55)); b.panel(-aw / 2 - 0.05, y2 - 0.1, aw / 2 + 0.05, ya, 0);
      b.set(trim(0.6));
      if (!b.lo) {
        boss(b, -aw / 2 + 0.8, y2 + 0.7, aw / 2 - 0.8, ya - 0.9, 0, 0.1);
        carve(b, 'swag', -aw / 2 + 0.9, y2 + 0.8, aw / 2 - 0.9, ya - 1.0, 0.12, trim(0.6), [0, 0.4, 1, 1]);
        b.aabb(aw / 2 - 0.5, y2, -0.2, aw / 2 + 0.5, ya - 0.5, 0.45, 'bkt');
      }
    });
  }
  const seg = b.q(48, 32, 16);
  b.set(trim(0.5));
  b.lathe(0, 0, 0, b.lo ? [[14.3, 59.9], [14.8, 60.6], [13.6, 60.6]] : [[14.2, 59.8], [14.5, 60], [14.9, 60.3], [14.9, 60.6], [13.5, 60.6]], seg);
  b.solidCyl(0, 0, 14.3, y2 - 0.5, 60.6);
}

const DY = 60.6, DR = 13.6, DH = 15.8, DTOP = 1.16; // radians of the ellipse
function domePt(a: number, t: number, off = 0): V3 {
  const e = t * DTOP, ce = Math.cos(e), se = Math.sin(e);
  // slightly stilted Baroque profile
  const r = DR * Math.pow(ce, 0.92) + off * ce;
  return [Math.cos(a) * r, DY + DH * se + off * se, -Math.sin(a) * r];
}

function dome(b: Builder) {
  const shell = metal(DOME_C, 0.2, 0.55, { glow: 0.45, wear: 0.6 });
  const rib = metal(shade(DOME_C, 1.1), 0.2, 0.55, { glow: 0.5, wear: 0.3 });
  const g = gilt(1);
  const nv = b.q(14, 8, 5), nu = b.q(4, 2, 1);
  const da = PI * 2 / NB;
  b.set(shell);
  b.grid(NB * nu, nv, (u, v) => domePt(u * PI * 2, v), { su: 85, sv: 18 });
  if (b.hi) {
    b.set(metal(shade(DOME_C, 0.9), 0.2, 0.55, { glow: 0.4, wear: 0.4 }));
    for (let i = 0; i < NB * 4; i++) { const a = (i + 0.5) / (NB * 4) * PI * 2; b.grid(1, nv, (u, v) => domePt(a + (u - 0.5) * 0.006, v, 0.03)); }
  }
  const strip = (a0: number, a1: number, t0: number, t1: number, off: number, n = nv) =>
    b.grid(1, n, (u, v) => domePt(a0 + (a1 - a0) * u, t0 + (t1 - t0) * v, off), { su: 1, sv: 10 });
  for (let i = 0; i < NB; i++) {
    const a = bayA(i), ra = a + da / 2;
    // raised rib
    const rw = 0.045;
    b.set(rib);
    if (!b.lo) strip(ra - rw, ra + rw, 0, 1, 0.3);
    if (!b.lo) for (const s of [-1, 1]) b.grid(1, nv, (u, v) => domePt(ra + s * rw, v, s > 0 ? 0.3 * (1 - u) : 0.3 * u));
    b.set(g);
    if (b.lo) strip(ra - 0.02, ra + 0.02, 0, 1, 0.36, 3);
    else {
      strip(ra - 0.012, ra + 0.012, 0.02, 0.98, 0.34);
      // gilded panel frame
      const f = da / 2 - rw - 0.022, fw = 0.016;
      strip(a - f, a - f + fw, 0.06, 0.93, 0.08);
      strip(a + f - fw, a + f, 0.06, 0.93, 0.08);
      b.grid(nu, 1, (u, v) => domePt(a - f + 2 * f * u, 0.06 + v * 0.016, 0.08));
      b.grid(nu, 1, (u, v) => domePt(a - f + 2 * f * u, 0.915 + v * 0.016, 0.08));
    }
    // lucarne
    const t = 0.66, p = domePt(a, t, 0.05), e = t * DTOP;
    b.push(); b.move(p[0], p[1], p[2], a + PI / 2); b.rotX(-e * 0.85);
    b.set(S('metal', 0x15171a, { glow: 0 }));
    if (!b.lo) disc(b, 0, 0, 0.25, 0.45, 0.55, b.q(12, 8, 5));
    b.set(g);
    if (b.lo) disc(b, 0, -0.3, 0.15, 0.9, 1.4, 4);
    else {
      ring(b, 0, 0, 0.1, 0.45, 0.55, 0.3, 0.4, b.q(14, 8, 5));
      blob(b, 0, 0.95, 0.1, 0.35, 0.3, 0.35, 6);
      limb(b, 0, -0.8, 0, -2.3, 0.22, 0.05, 0.3, 6);
      for (const s of [-1, 1]) {
        limb(b, s * 0.6, 0.6, s * 1.35, 0.2, 0.2, 0.05, 0.3, 6);
        limb(b, s * 0.75, -0.3, s * 0.35, -1.6, 0.16, 0.05, 0.28, 6);
        if (b.hi) blob(b, s * 1.3, 0.45, 0.05, 0.25, 0.3, 0.3, 6);
      }
    }
    b.pop();
    // finial at rib foot
    if (!b.lo) { const q = domePt(ra, 0, 0.5); b.set(trim(0.5)); b.at(q[0], DY, q[2], ra, () => b.box(0, 0, 0, 0.7, 0.6, 0.7)); finial(b, q[0], DY + 0.6, q[2], 0.7); }
  }
  // gilded crown band
  b.set(g);
  b.grid(NB * 2, 1, (u, v) => domePt(u * PI * 2, 0.955 + v * 0.045, 0.1));
  b.grid(NB * 2, 1, (u, v) => domePt(u * PI * 2, v * 0.02, 0.12));
  const top = domePt(0, 1), tr = top[0], ty = top[1];
  b.set(rib); b.lathe(0, 0, 0, [[tr + 0.1, ty - 0.2], [tr + 0.2, ty + 0.3], [tr - 0.2, ty + 0.5]], b.q(32, 16, 12), { top: true });
  if (!b.lo) b.with({ kind: 'cutout', aux: CUT.baluster, color: 0x4a5058, tex: 'metal', glow: 0.4 }, () => {
    const n = 24, r = tr - 0.1, w = 2 * PI * r / n;
    for (let i = 0; i < n; i++) around(b, i / n * PI * 2, r, () => b.panel(-w / 2, ty + 0.5, w / 2, ty + 1.6, 0, [[0, 0], [w, 0], [w, 1], [0, 1]]));
  });
  b.solidCyl(0, 0, DR, DY - 0.5, DY + 9, { gable: 0.25 });
  b.solidCyl(0, 0, DR * 0.8, DY + 5, ty + 0.5, { gable: 0.55 });
  for (let i = 0; i < 4; i++) { const a = i * PI / 2; b.light(Math.cos(a) * 20, 62, Math.sin(a) * 20, 0xffd0a0, { intensity: i % 2 ? 0 : 120, range: 40, glare: 0 }); }
}

function lantern(b: Builder) {
  const y0 = domePt(0, 1)[1] + 0.4;
  const body = metal(0x7a8088, 0.2, 0.55, { glow: 0.7, wear: 0.2 });
  const g = gilt(1), dark = S('metal', 0x1c1e22, { glow: 0 });
  // pedestal stage
  b.set(body); b.lathe(0, y0 - 0.3, 0, [[4.3, 0], [4.3, 2.4], [3.6, 2.8]], 8, { flat: true, rot: PI / 8, top: true });
  const yA = y0 + 2.5;
  for (let i = 0; i < 4; i++) {
    const a = i * PI / 2;
    around(b, a, 3.95, () => {
      b.set(dark); b.panel(-0.6, y0 + 0.2, 0.6, y0 + 1.7, 0.05);
      b.set(g);
      if (!b.lo) { ring(b, 0, y0 + 1.4, 0, 1.3, 0.9, 0.3, 0.4, 8, 0, PI); slab(b, -1.6, y0 + 1.9, 1.6, y0 + 2.2, 0, 0.4); }
    });
    // diagonal buttress with paired gilded columns
    around(b, a + PI / 4, 2.6, () => {
      b.set(body); b.aabb(-0.9, y0, -0.8, 0.9, yA, 1.3, 'bk');
      b.aabb(-0.6, yA, -1, 0.6, yA + 4.6, 0.5, 'bkt');
      b.aabb(-1, yA + 4.6, -1, 1, yA + 5.3, 1.3, 'k');
      b.set(g);
      for (const x of [-0.45, 0.45]) b.cyl(x, yA, 0.85, 0.24, 4.6, b.q(10, 6, 4), 0.2, false);
      b.aabb(-1.1, yA + 5.1, -1, 1.1, yA + 5.35, 1.4, 'k');
      finial(b, 0, yA + 5.3, 0.6, 0.65);
    });
  }
  // open lantern core
  b.set(body);
  b.lathe(0, yA, 0, [[2.5, 0], [2.5, 4.6]], 8, { flat: true, rot: PI / 8 });
  for (let i = 0; i < 4; i++) around(b, i * PI / 2, 2.32, () => {
    b.set(lamp(0x5a4a3a, 0.25)); b.panel(-0.75, yA + 0.6, 0.75, yA + 3.2, 0.03); disc(b, 0, yA + 3.2, 0.03, 0.75, 0.75, 10);
    b.set(g);
    if (!b.lo) { ring(b, 0, yA + 3.2, 0, 0.75, 0.75, 0.25, 0.25, 8, 0, PI); slab(b, -1, yA + 0.4, 1, yA + 0.65, 0, 0.3); blob(b, 0, yA + 1.6, 0.05, 0.3, 0.8, 0.3, 6); }
  });
  b.set(g); b.lathe(0, yA + 4.6, 0, [[2.6, 0], [2.9, 0.4], [2.9, 0.7], [2.3, 0.7]], 8, { flat: true, rot: PI / 8 });
  // upper stage
  const yB = yA + 5.3;
  b.set(body); b.lathe(0, yB, 0, [[2.3, 0], [2.0, 1.0], [1.6, 1.4], [1.5, 3.2], [1.2, 3.6]], b.q(16, 8, 8));
  b.set(g);
  for (let i = 0; i < 8; i++) around(b, i * PI / 4, 1.6, () => {
    if (b.lo) { b.panel(-0.2, yB + 1, 0.2, yB + 3.4, 0.1); return; }
    b.cyl(0, yB + 1.1, 0.1, 0.16, 2.2, 6, 0.14, false);
    b.sphere(0, yB + 3.5, 0.1, 0.22, 6);
    if (b.hi) limb(b, 0, yB + 0.1, 0, yB + 1.1, 0.25, 0.5, 0.3, 6);
  });
  b.lathe(0, yB + 1.0, 0, [[2.15, 0], [2.15, 0.25], [1.6, 0.3]], b.q(16, 8, 8));
  // spire
  const yC = yB + 3.5, yD = 89.8;
  b.set(metal(DOME_C, 0.2, 0.55, { glow: 0.5 }));
  b.lathe(0, yC, 0, [[1.2, 0], [1.05, (yD - yC) * 0.5], [0.55, yD - yC]], 8, { flat: true, rot: PI / 8 });
  if (!b.lo) { b.set(g); for (let i = 0; i < 8; i++) { const a = PI / 8 + i * PI / 4; b.beam([Math.cos(a) * 1.2, yC, -Math.sin(a) * 1.2], [Math.cos(a) * 1.05, yC + (yD - yC) * 0.5, -Math.sin(a) * 1.05], 0.1); b.beam([Math.cos(a) * 1.05, yC + (yD - yC) * 0.5, -Math.sin(a) * 1.05], [Math.cos(a) * 0.56, yD, -Math.sin(a) * 0.56], 0.1); } }
  // gold torch finial
  b.set(g);
  const fh = 93.7 - yD;
  b.lathe(0, yD - 0.1, 0, ([[0.6, 0], [0.35, 0.12], [0.22, 0.25], [0.3, 0.45], [0.5, 0.62], [0.3, 0.7], [0.32, 0.8], [0.02, 1.02]] as P2[]).map(([r, h]) => [r, h * fh] as P2), b.q(12, 8, 4));
  b.solidCyl(0, 0, 3.6, y0 - 1, yB);
  b.solidCyl(0, 0, 1.4, yB, 93.7, { gable: 4 });
  b.light(0, yA + 2.5, 0, 0xffc070, { glare: 1.5 });
}

export const cityHall: LandmarkDef = {
  id: 'cityHall', lod: [350, 1400], fragility: 0.7,
  views: [
    { name: 'plaza', eye: [190, 14, 40], at: [6, 40, 0], fov: 40 },
    { name: 'dome', eye: [120, 30, 30], at: [6, 64, 3], fov: 34 },
    { name: 'portico', eye: [98, 9, 20], at: [50, 21, -4], fov: 50 },
    { name: 'vanness', eye: [-120, 60, -90], at: [0, 30, 0], fov: 50 },
  ],
  build(b: Builder, geo: Geo) {
    const domePart = geo.parts?.find((p) => p.roof === 'dome' && p.min === 60);
    let cx = 5.85, cz = 3.1;
    if (domePart) {
      const p = toPts(domePart.rings[0]);
      const xs = p.map((q) => q[0]), zs = p.map((q) => q[1]);
      cx = (Math.min(...xs) + Math.max(...xs)) / 2; cz = (Math.min(...zs) + Math.max(...zs)) / 2;
    }
    const rot = obb(toPts(geo.ring)).rot;
    b.push(); b.move(cx, 0, cz, rot);
    // grade from the ground around the perimeter
    let sum = 0, n = 0, mn = Infinity, mx = -Infinity;
    for (let i = -4; i <= 4; i++) for (const [x, z] of [[HX + 6, i * 15], [-HX - 10, i * 15], [i * 10, HZ + 6], [i * 10, -HZ - 6]]) {
      const g = b.groundAt(x, z); sum += g; n++; mn = Math.min(mn, g); mx = Math.max(mx, g);
    }
    const inner = b.groundRange(0, 0, HX * 2, HZ * 2);
    mn = Math.min(mn, inner.min);
    const y = Math.max(sum / n, mx - 1.5);
    b.move(0, y, 0);
    b.aoBase = y; b.aoRange = 5; b.aoMin = 0.65; b.glowTint = 0; b.wear = 0.6;
    const c: Ctx = { b, bot: mn - y - 4, lit: 1 };
    const chunk = (name: string, hp: number, supports: string[] = []) => b.chunk(name, { hp, surface: 'concrete', color: GRANITE, supports });

    // ground slab and light-well floors
    b.chunk('root');
    b.set(S('paving', 0x8c8983, { glow: 0 }));
    b.aabb(-HX + 1, c.bot, -HZ + 1, HX - 1, 0.3, HZ - 1);
    b.solid(0, 0, HX * 2 - 2, HZ * 2 - 2, c.bot, 0.3);

    chunk('core', 500, ['podium']);
    mass(c, -WX, WX, -WZ0, WZ0, {}, ROOF);
    for (const s of [-1, 1]) courtWall(b, [s * WX, s * WZ0], [-s * WX, s * WZ0]);

    for (const sd of [1, -1]) {
      const E = sd > 0 ? 'east' : 'west';
      c.lit = sd > 0 ? 1 : 0.9;
      chunk(E + 'Hall', 350, [E + 'Portico']);
      hall(c, sd);
      chunk(E + 'Portico', 250);
      const depth = sd > 0 ? 4.2 : 7.6;
      b.at(sd * (HX + depth), 0, 0, sd * PI / 2, () => portico(c, depth, sd > 0, sd > 0 ? 11 : 23));

      for (const ns of [-1, 1]) {
        const N = ns > 0 ? 'south' : 'north';
        // wing
        chunk(N + E + 'Wing', 280);
        mass(c, sd * WX, sd * HX, ns * HZ_HALL, ns * CZ, sd > 0 ? { e: 3 } : { w: 3 });
        const fx = sd * HX;
        const zA = ns * HZ_HALL, zB = ns * CZ;
        const [p0, p1]: [P2, P2] = (sd * ns > 0) ? [[fx, zB], [fx, zA]] : [[fx, zA], [fx, zB]];
        side(b, p0, p1, (l) => colonnade(c, l, 7));
        courtWall(b, [sd * WX, ns > 0 === sd > 0 ? ns * WZ0 : ns * WZ1], [sd * WX, ns > 0 === sd > 0 ? ns * WZ1 : ns * WZ0]);
        wingRoof(b, sd * 30, ns * 32, 14, 26);

        // corner pavilion
        chunk(N + E + 'Corner', 250);
        const ins = { [sd > 0 ? 'e' : 'w']: 3.2, [ns > 0 ? 's' : 'n']: 3.2 };
        mass(c, sd * WX, sd * HX, ns * CZ, ns * HZ, ins);
        const ox = sd * (HX + 1.2), oz = ns * (HZ + 2.2), ix = sd * 22;
        // long-side face
        const za = ns * CZ, zb = ns * (HZ - 1);
        const F = (a: P2, e: P2, flip: boolean, fn: (l: number) => void) => (flip ? side(b, e, a, fn) : side(b, a, e, fn));
        F([ox, za], [ox, zb], sd * ns > 0, (l) => pavilion(c, l, 5 + sd + ns * 3));
        F([ix, oz], [sd * 40.5, oz], sd * ns < 0, (l) => pavilion(c, l, 9 + sd + ns * 3));
        // chamfered corner pier
        const q: P2[] = [[ox, zb], [sd * 40.5, oz]];
        const pier: P2[] = [[sd * 38, ns * (HZ - 5)], [ox - sd * 0.05, ns * (HZ - 5)], [ox - sd * 0.05, zb], [sd * 40.5, oz - ns * 0.05], [sd * 38, oz - ns * 0.05]];
        b.set(baseS(c)); b.prism(pier, c.bot, BASE, { top: true });
        F(q[0], q[1], sd * ns > 0, (l) => {
          rusticate(b, 0, l, 1.6, BASE - 0.7, [], baseS(c), 0.77);
          b.set(stone(0.5 * c.lit)); b.aabb(-0.3, BASE, -4, l + 0.3, COLTOP, 0, 'bt');
          if (!b.lo) { b.set(colS(c)); for (const x of [0.7, l - 0.7]) slab(b, x - 0.6, BASE, x + 0.6, COLTOP, 0, 0.25, 'kbt'); }
          entablature(b, -0.3, l + 0.3, COLTOP, 0, ENT - COLTOP, entS(c), { depth: 6 });
        });
        F([fx - sd * 3, za], [ox, za], sd * ns > 0, (l) => jog(c, l, ENT));
        F([ix, oz], [ix, ns * (HZ - 3)], sd * ns > 0, (l) => jog(c, l, ENT));
        // continuous attic wrapping the corner
        const ax = sd * (HX - 2.6), az = ns * (HZ - 2.6), ch = 2.5;
        const ap: P2[] = [[ax, za], [ax, az - ns * ch], [ax - sd * ch, az], [sd * WX, az]];
        const path = sd * ns > 0 ? ap.slice().reverse() : ap;
        b.set(attS(c)); b.sweep(path, ENT, [[0, 0], [0, ROOF - ENT + 1.1], [-0.5, ROOF - ENT + 1.1], [-0.5, ROOF - ENT]], false);
        b.set(trim(0.2 * c.lit)); b.sweep(path, ROOF - 0.6, cornProf(b, 0.45, 0.6), false);
        for (let i = 0; i < 3; i++) side(b, path[i], path[i + 1], (l) => {
          scrollBand(b, 0, l, ROOF, 1.1, 0);
          if (l > 6 && !b.lo) for (let x = 3; x < l - 2; x += 4.5) { b.set(attS(c)); boss(b, x - 0.9, ENT + 1.2, x + 0.9, ENT + 2.8, 0, 0.12); }
        });
        b.set(ROOFS); b.cap([...ap, [sd * WX, za]], ROOF + 0.01);
        b.solid(sd * (HX + 0.6), ns * (CZ + 6), 1.2, 12, c.bot, ENT);
        b.solid(sd * 31, ns * (HZ + 1.1), 18, 2.2, c.bot, ENT);
      }
    }

    c.lit = 0.8;
    for (const ns of [-1, 1]) {
      chunk(ns > 0 ? 'southWing' : 'northWing', 300);
      mass(c, -WX, WX, ns * WZ1, ns * HZ, ns > 0 ? { s: 3 } : { n: 3 });
      side(b, [-ns * 22, ns * HZ], [ns * 22, ns * HZ], (l) => colonnade(c, l, 9));
      courtWall(b, [-ns * WX, ns * WZ1], [ns * WX, ns * WZ1]);
      wingRoof(b, 0, ns * 47.5, 34, 14);
    }

    b.aoRange = 0;
    chunk('podium', 450, ['drum']); podium(b);
    chunk('drum', 400, ['dome']); drum(b);
    b.chunk('dome', { hp: 350, surface: 'metal', color: DOME_C, supports: ['lantern'] }); dome(b);
    b.chunk('lantern', { hp: 120, surface: 'metal', color: 0x8a7a5a }); lantern(b);
    b.pop();
  },
};
