// Light standards, scoreboard, giant bottle and glove of Oracle Park.
import { type Builder, type P2, type V3, type Surf, CUT } from '../builder';
import { S, metal, lamp, clock, text3d, decal, flag } from '../kit';
import { STEEL, STEEL_LT, CONC, CONC_DK, PAD, ORANGE, lit, ad, adUV, loft, pipe, curve, q4, lerp, clamp } from './oracleParkKit';

const FLOOD = lamp(0xd8dce4, 1.6);

/** Braced steel mast in the XY plane. */
function mast(b: Builder, x: number, y0: number, y1: number, w: number, z = 0, dep = 1.2) {
  b.set(lit(STEEL, 0.12));
  const m = b.lo ? 0.6 : 0.4;
  for (const s of [-1, 1]) b.box(x + (s * w) / 2, y0, z, m, y1 - y0, dep, 'bt');
  const n = Math.max(1, Math.round((y1 - y0) / (w * 1.3))), h = (y1 - y0) / n;
  if (b.hi) {
    for (let i = 0; i < n; i++) {
      const y = y0 + i * h;
      b.beam([x - w / 2, y, z], [x + w / 2, y, z], 0.3, 0.3);
      b.beam([x - w / 2, y, z], [x, y + h, z], 0.25); b.beam([x + w / 2, y, z], [x, y + h, z], 0.25);
    }
  } else if (!b.lo) {
    b.set({ ...STEEL, kind: 'cutout', aux: CUT.xbrace });
    b.panel(x - w / 2, y0, x + w / 2, y1, z, [[0, 0], [1, 0], [1, n], [0, n]]);
  }
}

/** Bank of floodlights facing +z, centred at x, base y. */
function bank(b: Builder, x: number, y: number, z: number, w: number, h: number) {
  b.push(); b.move(x, y + h / 2, z); b.rotX(0.28);
  b.set(lit(STEEL, 0.1));
  b.aabb(-w / 2, -h / 2, -0.5, w / 2, h / 2, 0, 'f');
  b.set(S('metal', 0x1c2220)); b.panel(-w / 2, -h / 2, w / 2, h / 2, -0.2);
  if (b.lo) { b.set(FLOOD); b.panel(-w / 2 + 0.2, -h / 2 + 0.2, w / 2 - 0.2, h / 2 - 0.2, 0); b.pop(); return; }
  const rows = Math.max(2, Math.round(h / 1.1)), cols = Math.max(2, Math.round(w / (b.hi ? 0.95 : 3)));
  const cw = w / cols, rh = h / rows;
  b.set(FLOOD);
  for (let j = 0; j < rows; j++) for (let i = 0; i < cols; i++) {
    const cx = -w / 2 + (i + 0.5) * cw, cy = -h / 2 + (j + 0.5) * rh;
    b.panel(cx - cw * 0.36, cy - rh * 0.32, cx + cw * 0.36, cy + rh * 0.32, 0.15);
  }
  if (b.hi) {
    b.set(STEEL_LT);
    for (let j = 0; j <= rows; j++) { const cy = -h / 2 + j * rh; b.aabb(-w / 2, cy - 0.06, -0.2, w / 2, cy + 0.06, 0.2, 'k'); }
    for (let i = 0; i <= cols; i += 4) { const cx = -w / 2 + i * cw; b.aabb(cx - 0.08, -h / 2, -0.2, cx + 0.08, h / 2, 0.25, 'k'); }
    // catwalk
    b.aabb(-w / 2, -h / 2 - 0.3, -1.8, w / 2, -h / 2 - 0.15, 0.6, '');
  }
  b.pop();
}

/** Long light standard on the back of the upper deck, facing +z. */
export function lightStandard(b: Builder, w: number, y0: number, yBank: number) {
  const h = 4.6, n = Math.max(2, Math.round(w / 11));
  for (let i = 0; i < n; i++) {
    const x = -w / 2 + (w * (i + 0.5)) / n;
    mast(b, x, y0, yBank, 3.2, -0.8);
    b.solid(x, -0.8, 3.6, 1.4, y0, yBank, { walk: false });
  }
  b.set(lit(STEEL, 0.12));
  if (!b.lo) for (const s of [-1, 1]) b.box((s * w) / 2, y0, -0.8, 0.45, yBank - y0 + h, 0.6);
  bank(b, 0, yBank, 0, w, h);
  b.solid(0, -0.3, w, 1.2, yBank, yBank + h);
  const g = Math.max(2, Math.round(w / 12));
  for (let i = 0; i < g; i++) b.light(-w / 2 + (w * (i + 0.5)) / g, yBank + h / 2, 1.5, 0xe8f0ff, { glare: 4 });
}

/** Small flag without relying on kit limits. */
export function pennant(b: Builder, x: number, y: number, z: number, h: number, size = 2.2, kind = 1, rot = -0.4) {
  if (b.lo) return;
  flag(b, x, y, z, h, kind ? 'pennant' : 'flag', size, rot);
}

/** Centre-field scoreboard facing +z. Origin on the ground under the screen centre. */
export function scoreboard(b: Builder, base: number) {
  const W = 40, y0 = base + 6, H = 19, y1 = y0 + H, dep = 4;
  // plinth / batter's eye support
  b.set(lit(PAD, 0.35)); b.aabb(-11, 0, -dep - 2, 11, y0, 1.5);
  b.set(lit(CONC_DK, 0.2)); b.aabb(-W / 2 + 4, 0, -dep - 1, W / 2 - 4, base + 1, -1);
  b.solid(0, -dep / 2, 22, dep + 3.5, -2, y0);
  // housing
  b.set(lit(STEEL, 0.15)); b.aabb(-W / 2 - 0.6, y0 - 0.6, -dep, W / 2 + 0.6, y1 + 0.6, 0, '');
  b.solid(0, -dep / 2, W + 1.2, dep, y0 - 0.6, y1 + 0.6, { surface: 'metal' });
  // main video board: picture on the left, line score on the right, both at their true aspect
  const z = 0.06, sy1 = y1 - 3.6;
  const vPic = 1 - 308 / 512;
  const sh = sy1 - y0 - 0.5, mainW = sh * (512 / 308);
  const mx0 = -W / 2 + 0.4;
  decal(b, 'scoreboard', mx0, y0 + 0.3, mx0 + mainW, y0 + 0.3 + sh, z, { sub: [0, vPic, 1, 1], glow: 0.7 });
  const rx0 = mx0 + mainW + 0.5, rx1 = W / 2 - 0.4, rw = rx1 - rx0;
  const lh = rw * (204 / 512);
  decal(b, 'scoreboard', rx0, sy1 - 0.2 - lh, rx1, sy1 - 0.2, z, { sub: [0, 0, 1, vPic], glow: 0.8 });
  const rest = sh - lh - 0.4, ah = Math.min(rw / 4, (rest - 0.5) / 2);
  for (let i = 0; i < 2; i++) { const y = y0 + 0.3 + (rest - 2 * ah - 0.5) / 2 + i * (ah + 0.5); ad(b, [2, 0][i], rx0, y, rx1, y + ah, z, 0.55, true); }
  for (let i = 0; i < 3; i++) ad(b, [1, 3, 2][i], -W / 2 + 0.3 + (i * W) / 3, sy1 + 0.1, -W / 2 + ((i + 1) * W) / 3 - 0.3, y1 - 0.2, z, 0.6, true);
  // rear truss and catwalks
  if (!b.lo) {
    b.set(lit(STEEL, 0.1));
    for (let x = -W / 2; x <= W / 2; x += 8) {
      b.box(x, 0, -dep - 3, 0.6, y1, 0.6);
      for (let y = y0; y < y1 - 3; y += 6) { b.beam([x, y, -dep], [x, y + 6, -dep - 3], 0.3); b.beam([x, y, -dep], [x, y, -dep - 3], 0.3); }
    }
    for (let y = y0; y <= y1; y += 6.3) b.aabb(-W / 2, y - 0.2, -dep - 3.2, W / 2, y, -dep, '');
    b.aabb(-W / 2, y0 - 1.2, 0, W / 2, y0 - 1.0, 1.4, '');
    b.set({ ...STEEL, kind: 'cutout', aux: CUT.bars }); b.panel(-W / 2, y0 - 1, W / 2, y0, 1.4, [[0, 0], [W, 0], [W, 1], [0, 1]]);
    // speakers
    b.set(S('paint', 0x1a1c1c, { glow: 0.2 }));
    for (const s of [-1, 1]) for (let k = 0; k < 4; k++) b.box(s * 9, y0 - 1.6 - k * 0.7, 2.2, 1.6, 0.6, 0.9, '');
  }
  // crown with clock
  const cw = 15, crown = (x: number) => y1 + 4 + 5 * (1 - (x / cw) ** 2);
  b.set(lit(STEEL, 0.2));
  const N = b.q(12, 8, 4);
  for (let k = 0; k < N; k++) {
    const xa = -cw + (2 * cw * k) / N, xb = -cw + (2 * cw * (k + 1)) / N;
    b.beam([xa, crown(xa), -1], [xb, crown(xb), -1], 0.5, 0.5);
    if (!b.lo || k % 2 === 0) b.beam([xa, y1, -1], [xa, crown(xa), -1], 0.35);
    if (k === N - 1) b.beam([xb, y1, -1], [xb, crown(xb), -1], 0.35);
    if (b.hi) b.beam([xa, y1 + 0.6, -1], [xb, crown(xb) - 0.3, -1], 0.2);
  }
  for (let k = 0; k <= 8; k++) { const x = -cw + (2 * cw * k) / 8; pennant(b, x, crown(x), -1, 3.2, 1.8, 1); }
  b.set(lit(STEEL, 0.2));
  b.push(); b.move(0, y1 + 4.6, -0.8); b.rotX(Math.PI / 2); b.cyl(0, 0, 0, 3.4, 0.8, b.q(32, 16, 10), 3.4, true, true); b.pop();
  clock(b, 0, y1 + 4.6, 0.02, 2.8, false, metal(0x8a8070, 0.8, 0.4));
  if (!b.lo) {
    b.set(metal(0x8a8070, 0.8, 0.4));
    const nr = b.hi ? 16 : 8;
    for (let k = 0; k < nr; k++) { const a = (k / nr) * Math.PI * 2, r = k % 2 ? 4.0 : 4.6; b.beam([Math.cos(a) * 3.3, y1 + 4.6 + Math.sin(a) * 3.3, -0.3], [Math.cos(a) * r, y1 + 4.6 + Math.sin(a) * r, -0.3], 0.3); }
  }
  b.set(ORANGE);
  if (b.lo) b.aabb(-12, y1 + 10, -1, 12, y1 + 12, -0.6, 'tb'); else text3d(b, 'ORACLE PARK', 0, y1 + 9.6, -1, 2.6, { weight: 0.18, depth: 0.5, arc: 0.6 });
  b.set(lit(STEEL, 0.2)); b.aabb(-12, y1 + 9.2, -1.2, 12, y1 + 9.5, -0.9, '');
  for (const x of b.lo ? [-10, 10] : [-10, -4, 4, 10]) b.beam([x, crown(x), -1], [x, y1 + 9.3, -1], 0.3);
  // flanking light towers
  for (const s of [-1, 1]) {
    const x = s * (W / 2 + 4.2), top = y1 + 12;
    mast(b, x, 0, top, 6, -1.5, 2.5);
    if (!b.lo) { b.set(lit(STEEL, 0.12)); for (const q of [-1, 1]) b.box(x + q * 3, 0, -5, 0.4, top, 0.4); for (let y = 8; y < top; y += 8) for (const q of [-1, 1]) b.beam([x + q * 3, y, -5], [x + q * 3, y + 8, -2], 0.25); }
    bank(b, x, top, -0.5, 7, 9);
    for (let k = 0; k < 3; k++) {
      const yy = y0 + k * 7;
      b.set(lit(STEEL, 0.1)); b.aabb(x - 3.2, yy - 0.2, -0.6, x + 3.2, yy + 5.6, -0.1, b.lo ? 'tblr' : '');
      const i = k + (s > 0 ? 1 : 0);
      for (let j = 0; j < (b.lo ? 1 : 3); j++) ad(b, i + j, x - 3, yy + 0.2 + j * 1.8, x + 3, b.lo ? yy + 5.3 : yy + 1.7 + j * 1.8, -0.05, 0.5, true);
    }
    b.solid(x, -3, 6.5, 5, -2, top + 9, { surface: 'metal' });
    b.light(x, top + 4.5, 1.5, 0xe8f0ff, { glare: 4.5 });
  }
}

// ---------- giant soda bottle ----------
const BOTTLE: P2[] = [[0, 3.3], [0.6, 3.9], [2, 4.1], [5, 3.95], [8, 3.8], [10.5, 4.05], [13, 4.35], [15, 4.2], [17, 3.5], [19, 2.6], [21, 1.9], [22.8, 1.6], [23.4, 1.8], [24, 1.7]];
function bottleR(t: number) {
  for (let i = 0; i < BOTTLE.length - 1; i++) if (t <= BOTTLE[i + 1][0]) {
    const [a, ra] = BOTTLE[i], [c, rc] = BOTTLE[i + 1];
    const u = (t - a) / (c - a), s = u * u * (3 - 2 * u);
    return lerp(ra, rc, s * 0.5 + u * 0.5);
  }
  return BOTTLE[BOTTLE.length - 1][1];
}

/** Tilted 24 m lattice bottle with slides. Origin on the deck; neck points toward +x. */
export function bottle(b: Builder) {
  const tilt = (28 * Math.PI) / 180, ox = -10.5, oy = 4.2;
  const green = S('paint', 0x3c6458, { rough: 0.5, wear: 0.55, glow: 0.45 });
  const ribs = b.q(14, 10, 8);
  const P = (t: number, a: number, k = 1): V3 => { const r = bottleR(t) * k; return [Math.cos(a) * r, t, Math.sin(a) * r]; };
  b.push(); b.move(ox, oy, 0); b.rotZ(tilt - Math.PI / 2);
  b.set(green);
  if (b.lo) {
    b.lathe(0, 0, 0, BOTTLE.filter((_, i) => i % 3 === 1 || i === BOTTLE.length - 1).map(([t, r]) => [r, t] as P2), 8, { smooth: true, bottom: true, top: true });
  } else {
    const steps = b.q(24, 10, 6);
    for (let i = 0; i < ribs; i++) {
      const a = (i / ribs) * Math.PI * 2;
      const rings: V3[][] = [];
      for (let k = 0; k <= steps; k++) {
        const t = (24 * k) / steps, r = bottleR(t), da = 0.36 / r;
        const Q = (rr: number, o: number): V3 => [Math.cos(a + o) * rr, t, Math.sin(a + o) * rr];
        rings.push([Q(r, -da), Q(r, da), Q(r - 0.8, da * 0.7), Q(r - 0.8, -da * 0.7)]);
      }
      loft(b, rings);
    }
    for (const t of b.hi ? [0.2, 2.4, 4.8, 7.2, 9.6, 16.2, 18.2, 20.2, 22, 23.8] : [0.2, 4, 8, 17, 20.5, 23.8]) {
      const r = bottleR(t);
      b.lathe(0, t - 0.25, 0, [[r - 0.6, 0], [r + 0.05, 0], [r + 0.05, 0.5], [r - 0.6, 0.5], [r - 0.6, 0]], b.q(24, 12, 8));
    }
    // inner slide tubes
    const slide = metal(0xb8bcc0, 0.7, 0.3, { glow: 0.3 });
    b.set(slide);
    for (let k = 0; k < 3; k++) {
      const path: V3[] = [];
      const ns = b.hi ? 16 : 8;
      for (let i = 0; i <= ns; i++) { const t = 1 + (i * 18.4) / ns, a = k * 2.1 + (i * 5.6) / ns; path.push(P(t, a, 0.45)); }
      pipe(b, path, 0.55, b.q(8, 5, 4));
    }
    b.set(S('paint', 0x2c4a42, { glow: 0.3 }));
    for (const t of [4, 8, 14, 18]) b.cyl(0, t, 0, bottleR(t) * 0.8, 0.15, 12, bottleR(t) * 0.8, true, true);
  }
  // cap
  b.set(metal(0x9a9c98, 0.6, 0.4, { glow: 0.4 })); b.cyl(0, 24, 0, 1.95, 0.8, b.q(20, 12, 8), 1.8, true, true);
  // label band
  const l0 = 9.6, l1 = 16;
  const prof: P2[] = []; const np = b.lo ? 2 : 6; for (let i = 0; i <= np; i++) { const t = lerp(l0, l1, i / np); prof.push([bottleR(t) + 0.15, t]); }
  b.set(S('paint', 0x9a2622, { rough: 0.5, glow: 0.6, wear: 0.5 }));
  b.lathe(0, 0, 0, prof, b.q(32, 16, 8), { smooth: true });
  if (!b.lo) b.lathe(0, 0, 0, prof.map(([r, t]) => [r - 0.1, t] as P2), b.q(24, 12, 8), { inside: true });
  // generic label lettering wrapped on both flanks
  b.with({ kind: 'decal', aux: 3, glow: 0.6 }, () => {
    const uv = adUV(0);
    for (const mid of [Math.PI / 2, -Math.PI / 2]) {
      const n = b.q(10, 6, 2), nj = b.q(3, 2, 1), span = 0.5;
      for (let i = 0; i < n; i++) for (let j = 0; j < nj; j++) {
        const V = (ii: number, jj: number) => {
          // text runs along the bottle axis
          const u = ii / n, v = jj / nj, t = lerp(l0 + 0.3, l1 - 0.3, u), a = mid + (v - 0.5) * span;
          const r = bottleR(t) + 0.2;
          return b.vert(Math.cos(a) * r, t, Math.sin(a) * r, Math.cos(a), 0, Math.sin(a), lerp(uv[0][0], uv[1][0], u), lerp(uv[0][1], uv[2][1], v));
        };
        const A = V(i, j), B = V(i + 1, j), C = V(i + 1, j + 1), E = V(i, j + 1);
        // (axis) x (increasing angle) points outward
        b.quadI(A, B, C, E);
      }
    }
  });
  b.pop();

  const axis = (t: number): V3 => [ox + Math.cos(tilt) * t, oy + Math.sin(tilt) * t, 0];
  // supports
  b.set(lit(STEEL, 0.2));
  for (const t of b.lo ? [9, 18] : [3, 9, 15, 20]) {
    const c = axis(t), r = bottleR(t);
    for (const s of [-1, 1]) {
      b.beam([c[0], 0, s * (r * 0.9)], [c[0], c[1] - r * 0.5, s * r * 0.75], 0.4);
      if (b.hi) b.beam([c[0], 0.5, s * r * 0.9], [c[0], c[1] - r * 0.6, -s * r * 0.75], 0.2);
    }
  }
  // stair tower and platform at the base end
  const sx = ox - 4.5;
  b.set(lit(CONC, 0.3)); b.aabb(sx - 3, 5.6, -3.5, sx + 3.5, 6, 3.5, '');
  b.set(lit(STEEL, 0.2));
  if (!b.lo) for (const x of [sx - 3, sx + 3]) for (const z of [-3.3, 3.3]) b.box(x, 0, z, 0.35, 6, 0.35);
  if (!b.lo) {
    b.set({ ...STEEL, kind: 'cutout', aux: CUT.bars });
    for (const z of [-3.5, 3.5]) b.panel(sx - 3, 6, sx + 3.5, 7.1, z, [[0, 0], [6.5, 0], [6.5, 1.1], [0, 1.1]]);
  }
  // stair run
  b.set(lit(CONC_DK, 0.3));
  const run = 11;
  if (b.lo) q4(b, [sx - 3, 6, -5.5], [sx - 3, 6, -3.5], [sx - 3 + run, 0, -3.5], [sx - 3 + run, 0, -5.5], [0, 1, 0]);
  else { const ns = b.hi ? 20 : 8; for (let i = 0; i < ns; i++) b.aabb(sx - 3 + (i * run) / ns, 6 - ((i + 1) * 6) / ns, -5.5, sx - 3 + ((i + 1) * run) / ns, 6 - (i * 6) / ns, -3.5, ''); }
  b.solid(sx + 0.25, 0, 6.5, 7, 5.4, 6);
  b.solid(sx - 3 + run / 2, -4.5, run, 2, 0, 3, { sx: -6 / run });
  // exterior spiral and straight slides
  const slideCols = [0xa8acb0, 0x8e3a30, 0xa88a48];
  const paths: V3[][] = [
    [axis(15), [axis(13)[0], axis(13)[1] - 3, 4.5], [2, 6, 7], [-4, 3.5, 7.5], [-9, 1.2, 7], [-12, 0.6, 6.5]],
    [axis(18), [axis(17)[0] + 2, axis(17)[1] - 4, -4], [8, 7, -6.5], [13, 4, -4], [14, 1.5, 1], [13, 0.6, 4]],
    [axis(8), [axis(6)[0], axis(6)[1] - 3, 4], [-6, 2.5, 5.5], [-2, 0.7, 5.5], [1, 0.5, 5]],
  ];
  paths.forEach((p, i) => {
    b.set(metal(slideCols[i], i ? 0.1 : 0.7, 0.3, { glow: 0.4, wear: 0.45 }));
    pipe(b, curve(p, b.q(28, 12, 5)), 0.75, b.q(10, 6, 4), !b.lo);
  });
  for (let t = 2; t < 24; t += 5) {
    const c = axis(t), r = bottleR(t);
    b.solid(c[0], 0, 5, r * 1.8, c[1] - r, c[1] + r * 0.8, { sx: Math.tan(tilt), surface: 'metal' });
  }
}

// ---------- giant glove ----------
/** Vintage four-fingered glove, 8 m tall and 10 m wide, palm facing +z. */
export function glove(b: Builder) {
  const leather: Surf = S('plaster', 0x86502e, { rough: 0.6, wear: 0.7, glow: 0.45, scale: 0.6 });
  const lace = S('paint', 0x3a2014, { glow: 0.3 });
  const seg = b.q(16, 8, 5), nr = b.q(14, 7, 3);
  b.push(); b.move(0, 0.6, 0); b.rotX(-0.18);
  b.set(leather);
  // palm: a cupped, rounded slab
  const rings: V3[][] = [];
  for (let i = 0; i <= nr; i++) {
    const v = i / nr, y = v * 5.2;
    const w = 2.3 + 1.5 * Math.sin(Math.min(1, v * 1.3) * Math.PI * 0.5) - (v > 0.85 ? (v - 0.85) * 4 : 0) - (v < 0.08 ? (0.08 - v) * 8 : 0);
    const th = 0.9 + 0.5 * Math.sin(v * Math.PI) - (v > 0.9 ? (v - 0.9) * 5 : 0);
    const ring: V3[] = [];
    for (let k = 0; k < seg * 2; k++) {
      const a = (k / (seg * 2)) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a);
      const x = Math.sign(c) * Math.abs(c) ** 0.7 * w;
      let z = Math.sign(s) * Math.abs(s) ** 0.8 * th;
      const cup = 1.1 * (x / w) ** 2 + 0.5 * (v - 0.45) ** 2 * 4;
      z += cup - (s > 0 ? 0.45 * Math.exp(-((x / 2) ** 2) - ((v - 0.5) / 0.3) ** 2) : 0);
      ring.push([x, y, z]);
    }
    rings.push(ring);
  }
  loft(b, rings, { capA: !b.lo, capB: true, su: 8, sv: 4 });
  const finger = (pts: V3[], r: number) => {
    const path = curve(pts, b.q(14, 7, 4));
    pipe(b, path, (t) => r * (t > 0.8 ? Math.sqrt(Math.max(0.02, 1 - ((t - 0.8) / 0.2) ** 2)) : 1 - t * 0.08), seg, !b.lo, 0.72);
    return path;
  };
  const f1 = finger([[-0.9, 4.2, 0.1], [-1.0, 6.0, 0.3], [-1.1, 7.4, 0.9], [-1.2, 8.1, 1.7]], 1.15);
  const f2 = finger([[1.3, 4.2, 0.2], [1.5, 6.0, 0.4], [1.6, 7.3, 1.0], [1.6, 7.9, 1.8]], 1.15);
  const f3 = finger([[2.6, 2.2, 0.6], [3.9, 3.6, 1.0], [4.3, 5.4, 1.5], [4.0, 6.9, 2.3]], 1.2);
  const f4 = finger([[-2.4, 1.6, 0.6], [-3.8, 2.6, 1.2], [-4.5, 4.0, 1.9], [-4.4, 5.2, 2.7]], 1.05);
  // heel roll
  pipe(b, curve([[-3.2, 2.0, 1.3], [-1.8, 0.9, 1.3], [0, 0.7, 1.2], [1.8, 0.9, 1.3], [3.2, 2.2, 1.3]], b.q(14, 7, 3)), (t) => 0.75 * (0.5 + 0.5 * Math.sin(t * Math.PI)), seg, !b.lo);
  // webbing between thumb and index
  const at = (p: V3[], t: number) => p[Math.round(clamp(t, 0, 1) * (p.length - 1))];
  b.set({ ...leather, color: 0x74401f });
  const web = (A: V3[], B: V3[], t0: number, t1: number, s0: number, s1: number) => {
    const n = b.q(6, 4, 2);
    for (let i = 0; i < n; i++) {
      const p = (k: number, side: number): V3 => { const q = side ? at(B, lerp(s0, s1, k / n)) : at(A, lerp(t0, t1, k / n)); return [q[0], q[1], q[2] - 0.3]; };
      q4(b, p(i, 0), p(i, 1), p(i + 1, 1), p(i + 1, 0), [0, 0, 1]);
      q4(b, p(i, 0), p(i, 1), p(i + 1, 1), p(i + 1, 0), [0, 0, -1]);
    }
  };
  web(f4, f1, 0.2, 0.85, 0.0, 0.7);
  if (!b.lo) {
    b.set(lace);
    const tie = (p: V3, q: V3) => pipe(b, curve([p, [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2 + 0.15, (p[2] + q[2]) / 2], q], b.hi ? 4 : 2), 0.13, b.hi ? 5 : 3, false);
    tie(at(f1, 0.85), at(f2, 0.85)); tie(at(f2, 0.85), at(f3, 0.88)); tie(at(f4, 0.88), at(f1, 0.75));
    if (b.hi) {
      for (let i = 0; i < 6; i++) { const t = i / 5; tie(at(f4, lerp(0.3, 0.85, t)), at(f1, lerp(0.1, 0.7, 1 - t * 0.6))); }
      for (const [f, r] of [[f1, 1.15], [f2, 1.15], [f3, 1.2], [f4, 1.05]] as [V3[], number][]) {
        for (const s of [-1, 1]) pipe(b, f.slice(1, -2).map((p) => [p[0] + s * r * 0.6, p[1], p[2] + r * 0.6] as V3), 0.06, 4, false);
      }
      for (let i = 0; i < 9; i++) { const x = -2.4 + i * 0.6; b.box(x, 0.5 + Math.abs(x) * 0.25, 1.95, 0.12, 0.7, 0.15, ''); }
    }
  }
  b.pop();
  // stand
  b.set(lit(STEEL, 0.2));
  for (const s of [-1, 1]) { b.beam([s * 2, -1, -1.5], [s * 1.5, 4.5, -1.2], 0.4); b.beam([s * 2.5, -1, -4], [s * 1.5, 4.5, -1.2], 0.3); }
  b.set(lit(CONC, 0.3)); b.box(0, -1, -1, 7, 1.8, 5);
  b.solid(0, -0.3, 9, 3.5, -1, 8.5, { surface: 'wood' });
}

