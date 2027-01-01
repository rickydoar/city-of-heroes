// Brick exterior, gates and clock towers of Oracle Park.
import { type Builder, type Surf, type P2, type V3, CUT, rect } from '../builder';
import { S, metal, lamp, facade, pane, cornice, band, clock, text3d, textWidth, hipRoof, decal } from '../kit';
import { BRICK, BRICK_DK, STONE, STEEL, STEEL_LT, CONC, CONC_DK, ORANGE, GLASS, archHead, archFill, archBand, q4, q3, lit } from './oracleParkKit';

const FRAME = S('metal', 0x26332f, { rough: 0.55, wear: 0.5 });
const PLINTH = S('concrete', 0xa39b8c, { wear: 0.8, glow: 0.12 });
const win = (b: Builder, style = 2): Surf => ({ kind: 'window', aux: (style << 6) | Math.floor(b.rand() * 64), ao: 0.75 });

/** Mullion grid inside an opening in the wall frame. */
function mullions(b: Builder, x0: number, x1: number, y0: number, y1: number, z: number, cols: number, rows: number) {
  if (b.lo) return;
  b.set(FRAME);
  const w = 0.06;
  for (let i = 1; i < cols; i++) {
    const x = x0 + ((x1 - x0) * i) / cols;
    if (b.hi) b.aabb(x - w, y0, z, x + w, y1, z + 0.1, 'kbt'); else if (i === cols >> 1) b.panel(x - 0.1, y0, x + 0.1, y1, z + 0.05);
  }
  for (let j = 1; j < rows; j++) {
    const y = y0 + ((y1 - y0) * j) / rows;
    if (b.hi) b.aabb(x0, y - w, z, x1, y + w, z + 0.1, 'klr'); else if (j % 2 === 0) b.panel(x0, y - 0.1, x1, y + 0.1, z + 0.05);
  }
}

export interface FacadeOpts { h?: number; bay?: number; bot?: number; gate?: number; seed?: number; wallS?: Surf }

/**
 * Two-storey brick facade in the wall frame (x 0..len, +z out): tall arched ground openings,
 * a limestone belt, arched upper windows, pilasters and a cornice.
 */
export function brickFacade(b: Builder, len: number, o: FacadeOpts = {}) {
  const H = o.h ?? 19, bot = o.bot ?? -5, W = o.wallS ?? BRICK;
  const n = Math.max(1, Math.round(len / (o.bay ?? 8.5))), bw = len / n;
  const belt = H * 0.56;
  b.set(PLINTH);
  b.panel(0, bot, len, 0);
  if (len < 4) { b.set(W); b.panel(0, 0, len, H); return; }
  if (b.lo) {
    b.set(facade('brick', W.color ?? 0xffffff, 'arcade', o.seed ?? 0, { glow: W.glow, wear: 0.6 }));
    b.panel(0, 0, len, belt, 0, [[0, 0], [n * 7, 0], [n * 7, 9], [0, 9]]);
    b.set(facade('brick', W.color ?? 0xffffff, 'tall', (o.seed ?? 0) + 3, { glow: W.glow, wear: 0.6 }));
    b.panel(0, belt, len, H, 0, [[0, 0], [n * 4.5, 0], [n * 4.5, 7], [0, 7]]);
    b.set(STONE); b.panel(0, belt - 0.4, len, belt + 0.4, 0.15); b.panel(0, H - 0.8, len, H, 0.15);
    return;
  }
  const ow = bw * 0.58, dep = 1.25;
  const rise = ow * 0.32, spring = belt - 1.6 - rise;
  const uy0 = belt + 1.3, uw = bw * 0.5, urise = uw * 0.22, uspring = H - 2.0 - urise;
  for (let i = 0; i < n; i++) {
    const xa = i * bw, xb = xa + bw, cx = xa + bw / 2;
    const gate = o.gate === i || (o.gate === undefined && (i + (o.seed ?? 0)) % 6 === 3);
    // ground storey
    const x0 = cx - ow / 2, x1 = cx + ow / 2, y0 = gate ? 0 : 0.9, d = gate ? 3 : dep;
    b.set(W);
    b.panel(xa, 0, x0, belt); b.panel(x1, 0, xb, belt);
    if (y0 > 0) b.panel(x0, 0, x1, y0);
    archHead(b, x0, x1, spring, belt, rise, d);
    b.quad([x0, y0, 0], [x0, y0, -d], [x0, spring, -d], [x0, spring, 0], undefined, [0.9, 0.55, 0.5, 0.85]);
    b.quad([x1, y0, -d], [x1, y0, 0], [x1, spring, 0], [x1, spring, -d], undefined, [0.55, 0.9, 0.85, 0.5]);
    if (gate) {
      b.set(lit(CONC_DK, 0.2, 0.7)); b.floor(x0, -d, x1, 0, 0.02);
      b.set(win(b, 3)); archFill(b, x0, x1, y0, spring, rise, -d);
      b.set({ ...FRAME, kind: 'cutout', aux: CUT.bars });
      b.panel(x0, 0, x1, 3.4, -0.6, [[0, 0], [ow * 0.6, 0], [ow * 0.6, 3.4], [0, 3.4]]);
      b.set(FRAME); b.aabb(x0, 3.4, -0.7, x1, 3.6, -0.5, '');
      b.set(S('paint', 0x7a3a2a, { glow: 0.5 })); b.aabb(x0 + 0.3, 4.2, -0.5, x1 - 0.3, 5.3, -0.35, '');
      b.set(S('paint', 0xd8ccb0, { glow: 0.6 })); b.panel(x0 + 0.9, 4.6, x1 - 0.9, 4.9, -0.33);
      b.set(lamp(0xffc890, 1.2)); b.box(cx, spring - 1, -1.6, 0.5, 0.5, 0.5, '');
    } else {
      b.set(STONE); b.quad([x0, y0, -d], [x0, y0, 0.12], [x1, y0, 0.12], [x1, y0, -d]);
      b.aabb(x0 - 0.1, y0 - 0.2, 0, x1 + 0.1, y0, 0.12, 'kt');
      b.set(win(b, (i + (o.seed ?? 0)) % 3 === 0 ? 3 : 2)); archFill(b, x0, x1, y0, spring, rise, -d);
      mullions(b, x0, x1, y0, spring + rise * 0.6, -d, 4, 6);
      b.set(FRAME); b.aabb(x0, 4.0, -d, x1, 5.0, -d + 0.15, 'kb');
    }
    b.set(BRICK_DK); archBand(b, x0, x1, spring, rise, 0.45, 0.1);
    if (b.hi) { b.set(STONE); b.extrude([[cx - 0.25, spring + rise - 0.05], [cx + 0.25, spring + rise - 0.05], [cx + 0.35, spring + rise + 0.65], [cx - 0.35, spring + rise + 0.65]], 0, 0.18); }
    // upper storey
    const v0 = cx - uw / 2, v1 = cx + uw / 2, ud = 0.9;
    b.set(W);
    b.panel(xa, belt, v0, H); b.panel(v1, belt, xb, H); b.panel(v0, belt, v1, uy0);
    archHead(b, v0, v1, uspring, H, urise, ud);
    b.quad([v0, uy0, 0], [v0, uy0, -ud], [v0, uspring, -ud], [v0, uspring, 0], undefined, [0.9, 0.6, 0.55, 0.85]);
    b.quad([v1, uy0, -ud], [v1, uy0, 0], [v1, uspring, 0], [v1, uspring, -ud], undefined, [0.6, 0.9, 0.85, 0.55]);
    b.set(win(b, 2)); archFill(b, v0, v1, uy0, uspring, urise, -ud);
    mullions(b, v0, v1, uy0, uspring + urise * 0.6, -ud, 4, 4);
    b.set(STONE); b.aabb(v0 - 0.15, uy0 - 0.25, -ud, v1 + 0.15, uy0, 0.15, 'k');
    if (b.hi) {
      b.set(BRICK_DK); archBand(b, v0, v1, uspring, urise, 0.35, 0.08);
      // grime gathered under the sill and beneath the cornice
      b.set(W);
      b.quad([v0, belt + 0.45, 0.015], [v1, belt + 0.45, 0.015], [v1, uy0 - 0.25, 0.015], [v0, uy0 - 0.25, 0.015], undefined, [1, 1, 0.6, 0.6]);
      b.quad([xa, H - 2.2, 0.012], [v0, H - 2.2, 0.012], [v0, H - 1, 0.012], [xa, H - 1, 0.012], undefined, [1, 1, 0.7, 0.7]);
      b.quad([v1, H - 2.2, 0.012], [xb, H - 2.2, 0.012], [xb, H - 1, 0.012], [v1, H - 1, 0.012], undefined, [1, 1, 0.7, 0.7]);
      // inner stepped reveal on the ground arches
      if (!gate) {
        b.set(BRICK_DK);
        b.aabb(x0, y0, -0.45, x0 + 0.18, spring, -0.25, 'kbt'); b.aabb(x1 - 0.18, y0, -0.45, x1, spring, -0.25, 'kbt');
      }
    }
  }
  // pilasters
  for (let i = 0; i <= n; i++) {
    const x = i * bw, pw = Math.min(0.75, bw * 0.1);
    b.set(W); b.aabb(x - pw, 1.2, 0, x + pw, H - 0.9, 0.5, 'k');
    b.set(PLINTH); b.aabb(x - pw - 0.08, bot, 0, x + pw + 0.08, 1.3, 0.6, 'kb');
    b.set(STONE);
    if (b.hi) {
      b.aabb(x - pw - 0.06, belt - 0.5, 0, x + pw + 0.06, belt + 0.5, 0.58, 'k');
      if (i % 2 === 1 && i < n) {
        b.set(lamp(0xffc890, 1.3)); b.box(x, 3.6, 0.7, 0.25, 0.5, 0.25, '');
        b.set(FRAME); b.box(x, 4.1, 0.7, 0.35, 0.1, 0.35, '');
      }
      if ((i + (o.seed ?? 0)) % 3 === 1 && i < n) {
        // hanging banner
        b.set(FRAME); b.beam([x, belt + 5, 0.4], [x, belt + 5, 1.8], 0.06);
        b.set(S('paint', i % 2 ? 0x2a4a3c : 0xb85a2a, { glow: 0.3 }));
        b.aabb(x - 0.02, belt + 1.6, 0.7, x + 0.02, belt + 4.95, 1.75, 't');
        b.set(S('paint', 0xd8d0c0, { glow: 0.3 })); b.aabb(x - 0.03, belt + 3.6, 0.95, x + 0.03, belt + 4.3, 1.5, 'tb');
      }
    }
  }
  b.set(STONE);
  b.sweep([[0, 0], [len, 0]], belt - 0.45, b.hi ? band(0.2, 0.9) : [[0.2, 0], [0.2, 0.9]], false);
  b.sweep([[0, 0], [len, 0]], H - 1.0, cornice(0.75, 1.0, b.lod), false);
  if (b.hi) { b.set(PLINTH); b.sweep([[0, 0], [len, 0]], 0, [[0.1, 0], [0.1, 0.7], [0, 0.8]], false); }
}

/** Brick pylon with limestone bands. */
function pylon(b: Builder, x: number, z: number, w: number, d: number, h: number, bot: number) {
  b.set(BRICK);
  if (b.lo) b.box(x, bot, z, w, h - bot, d); else b.cbox(x, bot, z, w, h - bot, d, 0.12);
  b.set(PLINTH);
  if (b.lo) b.box(x, bot, z, w + 0.2, 1.6 - bot, d + 0.2); else b.cbox(x, bot, z, w + 0.2, 1.6 - bot, d + 0.2, 0.08);
  b.set(STONE);
  b.box(x, h * 0.56 - 0.6, z, w + 0.16, 1.3, d + 0.16, '');
  if (b.lo) b.box(x, h - 1.4, z, w + 0.3, 1.6, d + 0.3, ''); else b.cbox(x, h - 1.4, z, w + 0.3, 1.6, d + 0.3, 0.1, true);
  if (b.hi) { b.set(BRICK_DK); b.panel(x - w * 0.22, 2.4, x + w * 0.22, h * 0.56 - 1.4, z + d / 2 + 0.02); }
}

/** Pleated half-round bunting hanging from (x, y). */
function bunting(b: Builder, x: number, y: number, z: number, r: number) {
  const cols = [0x2a3a6a, 0xd8d4cc, 0xa83228, 0xd8d4cc, 0xa83228];
  const n = b.q(10, 6, 4), rings = b.hi ? 5 : 3;
  for (let j = 0; j < rings; j++) {
    b.set(S('paint', cols[j], { glow: 0.35, rough: 0.9 }));
    const r0 = (r * j) / rings, r1 = (r * (j + 1)) / rings;
    for (let i = 0; i < n; i++) {
      const P = (k: number, rr: number): V3 => { const a = Math.PI + (k / n) * Math.PI; return [x + Math.cos(a) * rr, y + Math.sin(a) * rr, z + (k % 2 ? 0.08 : 0) * (rr / r)]; };
      if (j === 0) q3(b, P(i, 0), P(i, r1), P(i + 1, r1), [0, 0, 1]);
      else q4(b, P(i, r0), P(i, r1), P(i + 1, r1), P(i + 1, r0), [0, 0, 1]);
    }
  }
}

/** Willie Mays gate, centred on x=0 in the wall frame. Total width 2*hw. */
export function maysGate(b: Builder, hw: number, bot: number) {
  const H = 22, open = hw - 2.6;
  for (const s of [-1, 1]) pylon(b, s * (hw - 1.3), 0.4, 2.6, 3.2, H + 1.5, bot);
  // recessed entrance hall
  const R = -9;
  b.set(lit(CONC, 0.3)); b.floor(-open, R, open, 2, 0.03);
  b.set(lit(BRICK, 0.3, 0.7));
  b.quad([-open, 0, 0], [-open, 0, R], [-open, 8, R], [-open, 8, 0], undefined, [0.9, 0.6, 0.5, 0.8]);
  b.quad([open, 0, R], [open, 0, 0], [open, 8, 0], [open, 8, R], undefined, [0.6, 0.9, 0.8, 0.5]);
  b.set(lit(CONC_DK, 0.4, 0.6)); b.quad([-open, 8, R], [open, 8, R], [open, 8, 0], [-open, 8, 0]);
  b.set(facade('metal', 0x3a4440, 'shop', 5, { glow: 0.4 }));
  b.panel(-open, 0, open, 8, R, [[0, 0], [30, 0], [30, 9], [0, 9]]);
  if (b.hi) {
    // turnstiles
    for (let x = -open + 1.5; x < open - 1; x += 1.3) {
      b.set(lit(STEEL_LT, 0.4)); b.box(x, 0, -5.5, 0.25, 1.0, 1.0);
      b.set(metal(0xa0a4a4, 0.8, 0.4, { glow: 0.3 })); b.beam([x, 0.9, -5.5], [x + 0.8, 0.9, -5.5], 0.05);
    }
  }
  // upper back wall of the gate
  b.set(facade('metal', 0x3c4844, 'industrial', 2, { glow: 0.25 }));
  b.panel(-open, 8, open, H - 1, R + 3, [[0, 0], [25, 0], [25, 15], [0, 15]]);
  b.set(lit(BRICK, 0.2, 0.8));
  b.quad([-open, 8, 0], [-open, 8, R + 3], [-open, H - 1, R + 3], [-open, H - 1, 0]);
  b.quad([open, 8, R + 3], [open, 8, 0], [open, H - 1, 0], [open, H - 1, R + 3]);
  b.set(S('tar', 0x5a5854)); b.floor(-open, R - 4, open, R + 3, H - 1);
  // inner piers
  for (const s of [-1, 1]) { if (b.lo) { b.set(BRICK); b.box(s * open * 0.42, 0, -0.6, 1.6, 8, 1.8); } else pylon(b, s * open * 0.42, -0.6, 1.6, 1.8, 8, bot); }
  // gate banner
  const bw = open * 0.42 - 0.8;
  b.set(S('paint', 0x6e3428, { glow: 0.6 }));
  const arcPts: P2[] = [];
  const NA = b.q(10, 6, 2);
  for (let k = 0; k <= NA; k++) { const x = -bw + (2 * bw * k) / NA; arcPts.push([x, 5.6 + 0.6 * (1 - (x / bw) ** 2)]); }
  for (let k = NA; k >= 0; k--) { const x = -bw + (2 * bw * k) / NA; arcPts.push([x, 6.9 + 0.6 * (1 - (x / bw) ** 2)]); }
  b.extrude(arcPts, -1.2, -1.0, { back: true });
  if (b.hi) { b.set(S('paint', 0xe0d4b8, { glow: 0.7 })); text3d(b, 'WILLIE MAYS GATE', 0, 5.95, -1.0, Math.min(0.6, (bw * 1.8) / textWidth('WILLIE MAYS GATE', 1, 0.95)), { arc: 0.6, depth: 0.05, weight: 0.16, track: 0.95 }); }
  if (!b.lo) {
    b.set({ ...FRAME, kind: 'cutout', aux: CUT.bars });
    for (const [a, c] of [[-open, -open * 0.42 - 0.8], [open * 0.42 + 0.8, open]]) b.panel(a, 0, c, 3.2, -1.2, [[0, 0], [(c - a) * 0.6, 0], [(c - a) * 0.6, 3.2], [0, 3.2]]);
    b.set(lamp(0xffd0a0, 1.2));
    for (let k = -2; k <= 2; k++) b.box(k * open * 0.35, 7.6, -4.5, 0.6, 0.4, 0.6, 't');
  }
  // steel sign frame
  b.set(lit(STEEL, 0.15));
  b.aabb(-open, 8, -1.2, open, 9.2, 0.6, '');
  b.aabb(-open, 11.2, -1, open, 12.2, 0.4, '');
  b.aabb(-open, H - 1.2, -0.8, open, H, 0.4, '');
  const archY = (x: number) => 14.2 + 1.8 * (1 - (x / open) ** 2);
  const N = b.q(12, 8, 4);
  for (let k = 0; k < N; k++) {
    const xa = -open + (2 * open * k) / N, xb = -open + (2 * open * (k + 1)) / N;
    b.beam([xa, archY(xa), 0], [xb, archY(xb), 0], 0.7, 0.6);
    if (!b.lo && k > 0) b.beam([xa, 12.2, -0.4], [xa, H - 1.2, -0.4], 0.25, 0.4);
    
  }
  if (!b.lo) { b.beam([-open, 12.2, -0.4], [-open * 0.4, H - 1.2, -0.4], 0.3); b.beam([open, 12.2, -0.4], [open * 0.4, H - 1.2, -0.4], 0.3); }
  // backing panels so the lettering reads cleanly
  b.set(S('metal', 0x3a4644, { glow: 0.2, wear: 0.6 }));
  b.aabb(-open, 9.2, -0.4, open, 11.2, 0.3, 'tb');
  const back: P2[] = [[-open * 0.94, 12.2], [open * 0.94, 12.2]];
  for (let k = N; k >= 0; k--) { const x = (-open + (2 * open * k) / N) * 0.94; back.push([x, archY(x)]); }
  b.extrude(back, -0.3, -0.1, { back: true });
  b.set(ORANGE);
  text3d(b, 'ORACLE PARK', 0, 15.8, 0.3, Math.min(2.8, (open * 1.8) / 10.3), { arc: 1.4, weight: 0.17, depth: 0.45 });
  if (b.hi) text3d(b, 'HOME OF THE SAN FRANCISCO GIANTS', 0, 9.75, 0.4, Math.min(1, (open * 1.85) / textWidth('HOME OF THE SAN FRANCISCO GIANTS', 1, 1.02)), { weight: 0.18, depth: 0.12, track: 1.02 });
  else { b.panel(-open * 0.9, 9.9, open * 0.9, 10.4, 0.45); }
  // roundel
  b.push(); b.move(0, 14.0, 0.0); b.rotX(Math.PI / 2);
  b.set(lit(S('paint', 0x1c1c1e), 0.4)); b.cyl(0, 0, 0, 1.6, 0.6, b.q(28, 16, 8));
  if (!b.lo) { b.set(ORANGE); b.lathe(0, 0.6, 0, [[1.65, 0], [1.65, 0.08], [1.4, 0.08], [1.4, 0]], b.q(28, 16, 8)); }
  b.pop();
  if (!b.lo) { b.set(ORANGE); text3d(b, 'SF', 0, 13.35, 0.6, 1.3, { weight: 0.18, depth: 0.1, track: 0.95 }); }
  // cantilevered canopy
  const cy = 7.6, cd = 6;
  b.set(lit(STEEL, 0.2));
  b.aabb(-open - 1, cy, cd - 0.3, open + 1, cy + 0.5, cd, '');
  const nb = b.q(8, 4, 2);
  for (let k = 0; k <= nb; k++) {
    const x = -open - 1 + ((2 * open + 2) * k) / nb;
    b.beam([x, cy + 0.25, 0], [x, cy + 0.25, cd], 0.25, 0.45);
    if (!b.lo && k % 2 === 0) b.beam([x, cy + 0.4, cd - 0.5], [x, 11.5, 0.3], 0.1);
  }
  if (b.hi) for (let z = 1.5; z < cd; z += 1.5) b.aabb(-open - 1, cy + 0.1, z - 0.08, open + 1, cy + 0.4, z + 0.08, '');
  b.set({ kind: 'glazing', color: 0x3a4440, aux: 150, glow: 0.2 });
  b.quad([-open - 1, cy + 0.5, cd], [open + 1, cy + 0.5, cd], [open + 1, cy + 0.5, 0], [-open - 1, cy + 0.5, 0], [[0, 0], [open * 2, 0], [open * 2, cd], [0, cd]]);
  b.set(lit(GLASS, 0.1, 0.6)); b.quad([-open - 1, cy + 0.48, 0], [open + 1, cy + 0.48, 0], [open + 1, cy + 0.48, cd], [-open - 1, cy + 0.48, cd]);
  if (!b.lo) for (let k = 0; k < 4; k++) bunting(b, -open + 2.5 + (k * (2 * open - 5)) / 3, cy + 0.35, cd + 0.08, 1.35);
  b.light(0, 6.5, 4, 0xffc890, { intensity: 50, range: 30, glare: 0 });
  // colliders
  for (const s of [-1, 1]) b.solid(s * (hw - 1.3), 0.4, 2.6, 3.2, bot, H + 1.5);
  b.solid(0, R - 2, open * 2, 4, bot, H - 1);
  b.solid(0, -4.5, open * 2, 9, 8, H - 1);
  b.solid(0, cd / 2, open * 2, cd, cy, cy + 0.5);
}

/** 37 m brick clock tower centred at the origin. */
export function clockTower(b: Builder, w: number, bot: number) {
  const hw = w / 2, shaft = 28.5, top = 37;
  const inset = b.lo ? 0.5 : 1.1;
  b.set(BRICK); b.aabb(-hw + inset, bot, -hw + inset, hw - inset, shaft, hw - inset, 'bt');
  // corner piers
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const px = sx * (hw - 1.1), pz = sz * (hw - 1.1);
    b.set(BRICK); if (b.lo) b.box(px, bot, pz, 2.2, shaft - bot, 2.2); else b.cbox(px, bot, pz, 2.2, shaft - bot, 2.2, 0.1);
    b.set(PLINTH); if (b.lo) b.box(px, bot, pz, 2.4, 1.8 - bot, 2.4); else b.cbox(px, bot, pz, 2.4, 1.8 - bot, 2.4, 0.08);
  }
  for (let f = 0; f < 4; f++) b.at(0, 0, 0, (f * Math.PI) / 2, () => {
    b.move(0, 0, hw - inset);
    const fz = inset - 0.2;
    const iw = hw - 2.2;
    // tall arched window
    const x0 = -iw + 0.8, x1 = iw - 0.8, rise = (x1 - x0) * 0.3, ys = 13.5;
    if (b.lo) { pane(b, x0, 3, x1, ys + rise * 0.5, 0.05, 2); }
    else {
      b.set(BRICK);
      b.aabb(-iw, 0, 0, x0, 17, fz, 'kb'); b.aabb(x1, 0, 0, iw, 17, fz, 'kb'); b.aabb(x0, 0, 0, x1, 3, fz, 'kb');
      archHead(b, x0, x1, ys, 17, rise, fz, fz);
      b.set(win(b, 2)); archFill(b, x0, x1, 3, ys, rise, 0.03);
      mullions(b, x0, x1, 3, ys + rise * 0.6, 0.03, 4, 8);
      b.set(FRAME); b.aabb(x0, 8.6, 0, x1, 9.8, 0.25, 'k');
      b.set(STONE); b.aabb(x0 - 0.2, 2.7, 0, x1 + 0.2, 3, fz + 0.15, 'k');
      b.push(); b.move(0, 0, fz); archBand(b, x0, x1, ys, rise, 0.4, 0.12); b.pop();
    }
    // clock stage
    b.set(BRICK);
    if (b.lo) {
      b.panel(-iw, 17, iw, shaft, fz);
      const r = Math.min(2.3, iw * 0.72) * 0.85;
      decal(b, 'clock', -r, 23.6 - r, r, 23.6 + r, fz + 0.1, { aux: 3, glow: 0.8 });
    } else {
      b.aabb(-iw, 17, 0, iw, shaft, fz, 'k');
      clock(b, 0, 23.6, fz + 0.02, Math.min(2.3, iw * 0.72), false, STONE);
    }
    if (!b.lo) {
      b.set(STONE); b.aabb(-iw + 0.3, 26.6, fz, iw - 0.3, 27.0, fz + 0.12, 'k');
      b.aabb(-iw + 0.3, 20.2, fz, iw - 0.3, 20.6, fz + 0.12, 'k');
    }
    b.light(0, 23.6, 1.5, 0xffe8c8, { glare: 1.2 });
  });
  b.set(STONE);
  const rr = rect(0, 0, w, w);
  b.sweep(rr, 16.8, b.lo ? [[0.25, 0], [0.25, 1.1]] : band(0.3, 1.1));
  b.sweep(rr, shaft - 0.6, cornice(0.9, 1.6, b.lod));
  b.box(0, shaft + 0.9, 0, w + 1.2, 0.5, w + 1.2, '');
  // pyramidal standing-seam roof
  const roof = S('metal', 0x4a5552, { rough: 0.55, wear: 0.7, glow: 0.1 });
  const ry = shaft + 1.4, rh = top - ry - 1.2, rw = w - 0.6;
  b.set(roof);
  hipRoof(b, 0, ry, 0, rw, rw, rh, rw / 2 - 0.5);
  if (!b.lo) {
    b.set(STEEL_LT);
    for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.beam([sx * rw / 2, ry, sz * rw / 2], [sx * 0.5, ry + rh, sz * 0.5], 0.2);
    if (b.hi) for (let f = 0; f < 4; f++) b.at(0, 0, 0, (f * Math.PI) / 2, () => {
      for (let k = -5; k <= 5; k++) {
        const x = (k / 6) * rw / 2, t = 1 - Math.abs(x) / (rw / 2);
        b.beam([x, ry + 0.05, rw / 2], [x * 0.98, ry + rh * t * 0.95, rw / 2 - (rw / 2 - 0.5) * t * 0.95], 0.07);
      }
    });
  }
  b.set(STEEL); b.box(0, ry + rh - 0.2, 0, 1.2, 1.0, 1.2);
  b.set(metal(0xb0a890, 0.8, 0.4)); if (!b.lo) b.cyl(0, ry + rh + 0.8, 0, 0.12, 5, 6, 0.04);
  b.solid(0, 0, w, w, bot, ry);
  b.solid(0, 0, rw, rw, ry, ry + rh, { gable: rh / (rw / 2) });
}

/** Open steel stair tower. */
export function stairTower(b: Builder, w: number, d: number, h: number) {
  const fl = 4.5, n = Math.floor(h / fl);
  b.set(lit(STEEL, 0.15));
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) b.box(sx * w / 2, 0, sz * d / 2, 0.4, h, 0.4);
  for (let i = 1; i <= n; i++) {
    const y = i * fl;
    if (!b.lo || i % 2 === 0) { b.set(lit(CONC, 0.2)); b.box(0, y - 0.3, 0, w, 0.3, d, ''); }
    b.solid(0, 0, w, d, y - 0.4, y);
    if (!b.lo) {
      b.set({ ...STEEL, kind: 'cutout', aux: CUT.bars });
      b.prism(rect(0, 0, w, d), y, y + 1.1, { top: false });
      b.set(lit(CONC_DK, 0.2));
      const s = i % 2 ? 1 : -1;
      q4(b, [-w / 2 + 0.3, y - fl, s * d * 0.25 - 1], [-w / 2 + 0.3, y - fl, s * d * 0.25 + 1], [w / 2 - 0.3, y, s * d * 0.25 + 1], [w / 2 - 0.3, y, s * d * 0.25 - 1], [0, 1, 0]);
      q4(b, [-w / 2 + 0.3, y - fl - 0.2, s * d * 0.25 - 1], [-w / 2 + 0.3, y - fl - 0.2, s * d * 0.25 + 1], [w / 2 - 0.3, y - 0.2, s * d * 0.25 + 1], [w / 2 - 0.3, y - 0.2, s * d * 0.25 - 1], [0, -1, 0]);
    }
  }
}

