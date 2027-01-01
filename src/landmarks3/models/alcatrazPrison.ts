// The summit complex: cellhouse, dining hall, administration block with its entrance, and the recreation yard.
import { type Builder, type Surf, type P2, rng } from '../builder';
import { S, shade, holedWall, lamp, metal, text3d, flag, type Hole } from '../kit';
import { C, DEEP, conc, smooth, STEEL, RUST, GLASS_DARK, glass, reveal, win, door, sample, rp, decompose, exposed, edges, onEdge, mould, corniceP, footing, fac, hip, rail, fence, balus, flood, vent, flight, cheek, type R4, type Edge } from './alcatrazKit';

const WALL = smooth(C.prison, { wear: 0.7, scale: 4 });
const TRIM = smooth(C.prisonTrim, { wear: 0.55 });
const BASE = S('rustic', C.base, { wear: 0.65, scale: 0.9 });
const ROOF = S('concrete', C.roof, { wear: 0.7, scale: 3 });
const SASH = S('metal', 0x6f7c78, { wear: 0.6, rough: 0.5 });
const lit = (s: Surf, g: number): Surf => (g ? { ...s, glow: g } : s);

/** One run of cellhouse wall: rusticated ground storey, pilastered upper storeys with tall barred windows. */
function prisonWall(b: Builder, len: number, H: number, o: { glow?: number; pair?: boolean; seed?: number; doorAt?: number; litAt?: number } = {}) {
  const g = o.glow ?? 0, wall = lit(WALL, g), trim = lit(TRIM, g), base = lit(BASE, g * 0.8);
  const B = 3.8, top = H - 2.3, R = rng(o.seed ?? 7);
  const n = Math.round(len / 4.6);
  b.set(base);
  if (n < 1 || len < 3.2) {
    b.panel(0, 0, len, B); b.set(wall); b.panel(0, B, len, H);
    return;
  }
  const m = 0.7, bay = (len - 2 * m) / n, cx = (i: number) => m + (i + 0.5) * bay;
  const ww = Math.min(o.pair ? 2.5 : 1.9, bay - 1.5);
  // ground storey
  const low: Hole[] = [], dr: Hole[] = [];
  const di = o.doorAt !== undefined ? Math.min(n - 1, Math.floor(o.doorAt * n)) : -1;
  for (let i = 0; i < n; i++) {
    if (i === di) dr.push([cx(i) - 0.8, 0, cx(i) + 0.8, 2.7]);
    else low.push([cx(i) - 0.65, 0.9, cx(i) + 0.65, 3.0]);
  }
  holedWall(b, 0, 0, len, B, [...low, ...dr]);
  for (const h of low) win(b, h, { wall: base, d: 0.5, cols: 3, rows: 5, bars: true, frame: SASH, sill: trim });
  for (const h of dr) b.with(base, () => door(b, h, 0x4f5a55, 0.5));

  // upper storeys: one tall barred opening per bay
  const y0 = B + 1.0, y1 = top - 0.7;
  const up: Hole[] = [];
  for (let i = 0; i < n; i++) up.push([cx(i) - ww / 2, y0, cx(i) + ww / 2, y1]);
  b.set(wall);
  holedWall(b, 0, B, len, H, up, 0, 0.8);
  up.forEach((h, i) => {
    const on = i === o.litAt;
    const milk = 0.1 + R() * 0.3;
    if (b.lo) { glass(b, h[0], h[1], h[2], h[3], 0.06, on); return; }
    const d = 0.7, mid = (y0 + y1) / 2;
    b.with(wall, () => reveal(b, h[0], h[1], h[2], h[3], d));
    const cols = o.pair ? 6 : 4;
    for (const [a, c] of [[y0, mid - 0.22], [mid + 0.22, y1]]) {
      glass(b, h[0], a, h[2], c, -d, on);
      const rows = 6, cw = ww / cols, ch = (c - a) / rows;
      if (b.hi) {
        if (!on) for (let u = 0; u < cols; u++) for (let v = 0; v < rows; v++) {
          const r = R();
          if (r < milk) b.with(S('paint', shade(0x7c8584, 0.75 + R() * 0.35), { rough: 0.3, wear: 0.5, ao: 0.85, glow: 0 }), () => b.panel(h[0] + u * cw, a + v * ch, h[0] + (u + 1) * cw, a + (v + 1) * ch, -d + 0.01));
          else if (r > 0.95) b.with(S('paint', 0x0a0a0a, { rough: 1, ao: 0.2, glow: 0 }), () => b.panel(h[0] + u * cw, a + v * ch, h[0] + (u + 1) * cw, a + (v + 1) * ch, -d + 0.01));
        }
        b.with(SASH, () => { for (let v = 1; v < rows; v++) b.aabb(h[0], a + v * ch - 0.02, -d, h[2], a + v * ch + 0.02, -d + 0.04, 'klr'); });
      } else b.with(SASH, () => b.panel(h[0], (a + c) / 2 - 0.05, h[2], (a + c) / 2 + 0.05, -d + 0.04));
    }
    // transom, mullion and bars
    b.with({ ...trim, ao: 0.85 }, () => b.aabb(h[0], mid - 0.22, -d, h[2], mid + 0.22, -d + 0.22, 'klr'));
    b.with(SASH, () => b.aabb(cx(i) - 0.07, y0, -d, cx(i) + 0.07, y1, -d + 0.12, 'kbt'));
    if (b.hi) b.with(STEEL, () => {
      const nb = Math.round(ww / 0.22);
      for (let k = 1; k < nb; k++) { const x = h[0] + ww * k / nb; b.aabb(x - 0.02, y0, -0.2, x + 0.02, y1, -0.16, 'bt'); }
      for (let k = 0; k < 7; k++) { const y = y0 + 0.3 + (y1 - y0 - 0.6) * k / 6; b.aabb(h[0], y - 0.035, -0.21, h[2], y + 0.035, -0.15, 'lr'); }
    });
    else b.with(STEEL, () => { for (const t of [0.25, 0.75]) { const x = h[0] + ww * t; b.panel(x - 0.05, y0, x + 0.05, y1, -0.18); } });
    b.with(trim, () => {
      b.aabb(h[0] - 0.15, y0 - 0.18, -0.02, h[2] + 0.15, y0, 0.16, 'k');
      if (b.hi) b.aabb(h[0] - 0.2, y1, 0, h[2] + 0.2, y1 + 0.3, 0.08, 'k');
    });
  });

  // pilasters, frieze, cornice
  b.with(trim, () => {
    if (b.lo) { b.aabb(0, top + 0.9, 0, len, top + 1.4, 0.4, 'k'); b.panel(0, B - 0.2, len, B + 0.2, 0.08); return; }
    b.aabb(-0.12, B - 0.15, 0, len + 0.12, B + 0.2, 0.16, 'k');
    b.aabb(0, top - 0.25, 0, len, top, 0.14, 'k');
    const pw = 0.75;
    for (let i = 0; i <= n; i++) {
      const x = Math.min(len - pw / 2, Math.max(pw / 2, m + i * bay));
      b.aabb(x - pw / 2, B + 0.2, 0, x + pw / 2, top - 0.25, 0.16, 'kbt');
      if (b.hi) {
        b.aabb(x - pw / 2 - 0.08, B + 0.2, 0, x + pw / 2 + 0.08, B + 0.6, 0.22, 'kb');
        b.aabb(x - pw / 2 - 0.1, top - 0.75, 0, x + pw / 2 + 0.1, top - 0.25, 0.24, 'kt');
        b.aabb(x - pw / 2 - 0.04, top - 0.95, 0, x + pw / 2 + 0.04, top - 0.85, 0.2, 'k');
        b.aabb(x - 0.45, H, -0.45, x + 0.45, H + 0.35, 0.1, 'b');
      }
    }
    b.sweep([[-0.3, 0], [len + 0.3, 0]], top + 0.85, corniceP(b, 0.5, 0.6), false);
    b.aabb(-0.08, H - 0.18, -0.5, len + 0.08, H + 0.02, 0.1, '');
    if (b.hi) for (let i = 0; i < n; i++) {
      // frieze roundel
      b.push(); b.move(cx(i), top + 0.42, 0); b.rotX(Math.PI / 2); b.cyl(0, 0, 0, 0.24, 0.07, 10); b.pop();
    }
  });
  // gooseneck light arms along the parapet
  if (b.hi) b.with(STEEL, () => {
    for (let i = 1; i < n; i += 2) {
      const x = m + i * bay;
      b.beam([x, H - 0.6, 0.05], [x, H + 1.0, 0.1], 0.07); b.beam([x, H + 1.0, 0.1], [x, H + 1.5, 1.6], 0.06);
      b.box(x, H + 1.35, 1.65, 0.3, 0.15, 0.4, '');
    }
  });
}

/** Long ridged skylight along z. */
function skylight(b: Builder, x: number, y: number, z0: number, z1: number, w = 2.6) {
  const L = z1 - z0, cz = (z0 + z1) / 2, c = 0.45, h = 0.9;
  b.with(S('concrete', 0x9c9a94, { wear: 0.7 }), () => b.box(x, y, cz, w + 0.3, c, L + 0.3));
  b.with({ kind: 'glazing', color: 0x6a6e70, aux: 70, glow: 0.06 }, () => {
    const yb = y + c, yt = yb + h;
    b.quad([x + w / 2, yb, z1], [x + w / 2, yb, z0], [x, yt, z0], [x, yt, z1], [[0, 0], [L, 0], [L, 1.6], [0, 1.6]]);
    b.quad([x - w / 2, yb, z0], [x - w / 2, yb, z1], [x, yt, z1], [x, yt, z0], [[0, 0], [L, 0], [L, 1.6], [0, 1.6]]);
    b.face([x - w / 2, yb, z1], [x + w / 2, yb, z1], [x, yt, z1]); b.face([x + w / 2, yb, z0], [x - w / 2, yb, z0], [x, yt, z0]);
  });
  if (!b.lo) b.with(S('metal', 0x77797a, { wear: 0.7 }), () => {
    b.beam([x, y + c + h, z0], [x, y + c + h, z1], 0.18, 0.12);
    if (b.hi) for (let z = z0; z <= z1 + 0.01; z += L / Math.round(L / 2.8)) for (const s of [-1, 1]) b.beam([x + s * w / 2, y + c, z], [x, y + c + h, z], 0.08);
  });
  b.solid(x, cz, w, L, y, y + c + h, { gable: h / (w / 2), surface: 'glass' });
}

function roofBits(b: Builder, r: R4, y: number, seed: number, n: number) {
  if (b.lo) return;
  const R = rng(seed);
  for (let i = 0; i < n; i++) {
    const x = r[0] + 2 + R() * (r[2] - r[0] - 4), z = r[1] + 2 + R() * (r[3] - r[1] - 4), k = R();
    if (k < 0.6) vent(b, x, y, z, 0.8 + R() * 0.8);
    else b.with(S('metal', 0x9a9892, { wear: 0.8 }), () => b.cbox(x, y, z, 1.2, 0.5, 1.2, 0.06));
  }
}

/** Build one rectangular mass of the complex. */
function mass(b: Builder, r: R4, others: R4[], F: number, H: number, bot: number, wall: (e: Edge, k: number) => void) {
  const deck = F + H - 1.0;
  const es = exposed(r, others);
  es.forEach((e, k) => {
    const fs = smooth(shade(C.base, 0.82), { wear: 0.8, scale: 4 });
    let gmax = -Infinity;
    for (let t = 0; t <= 6; t++) gmax = Math.max(gmax, b.groundAt(e.a[0] + (e.c[0] - e.a[0]) * t / 6 + e.nx, e.a[1] + (e.c[1] - e.a[1]) * t / 6 + e.nz));
    const nb = Math.max(0, Math.min(1, Math.floor((F - gmax + 0.6) / 3.6))), yb = F - nb * 3.6;
    if (nb && e.len > 4) onEdge(b, e, yb, (len) => fac(b, len, { wall: fs, floors: nb, fh: 3.6, bay: 4.6, ww: 1.2, wh: 1.8, sill: 1.0, margin: 0.7, win: { d: 0.45, cols: 3, rows: 4, bars: true, frame: SASH }, far: false }));
    footing(b, e, nb && e.len > 4 ? yb : F, bot, fs);
    onEdge(b, e, F, () => wall(e, k));
    // inner parapet face
    b.with({ ...WALL, ao: 0.8 }, () => mould(b, e, deck, [[-0.4, 1.0], [-0.4, 0]]));
      });
  // party walls, hidden until a neighbour falls
  b.with(S('concrete', 0x8a847a, { wear: 0.8 }), () => b.aabb(r[0] + 0.8, bot, r[1] + 0.8, r[2] - 0.8, deck - 0.05, r[3] - 0.8, 'bt'));
  b.with(ROOF, () => b.floor(r[0], r[1], r[2], r[3], deck));
  b.solid((r[0] + r[2]) / 2, (r[1] + r[3]) / 2, r[2] - r[0], r[3] - r[1], bot, deck);
  return deck;
}

function eagle(b: Builder, x: number, y: number) {
  if (b.lo) return;
  const gold = metal(0xb08a3c, 0.7, 0.45, { wear: 0.4 }), bronze = metal(0x4a3a2c, 0.6, 0.5);
  b.with(gold, () => {
    b.extrude([[x - 1.3, y], [x + 1.3, y], [x + 1.0, y + 0.3], [x + 0.8, y + 0.95], [x - 0.8, y + 0.95], [x - 1.0, y + 0.3]], 0, 0.12);
  });
  b.with(S('paint', 0xd8d2c4), () => b.extrude([[x, y + 0.08], [x + 0.36, y + 0.4], [x + 0.36, y + 0.9], [x - 0.36, y + 0.9], [x - 0.36, y + 0.4]], 0.1, 0.18));
  if (b.hi) {
    b.with(S('paint', 0x8a3a30), () => { for (let i = -2; i <= 2; i += 2) b.panel(x + i * 0.12 - 0.05, y + 0.3, x + i * 0.12 + 0.05, y + 0.68, 0.19); });
    b.with(S('paint', 0x34466a), () => b.panel(x - 0.34, y + 0.68, x + 0.34, y + 0.88, 0.19));
  }
  b.with(bronze, () => {
    b.sphere(x, y + 1.2, 0.2, 0.22, 8, 1.3);
    b.sphere(x, y + 1.52, 0.24, 0.12, 6);
    for (const s of [-1, 1]) {
      const w: P2[] = [[0.1, 1.1], [0.6, 1.05], [1.25, 1.25], [1.1, 1.45], [0.6, 1.6], [0.15, 1.4]].map(([u, v]) => [x + s * u, y + v] as P2);
      b.extrude(w, 0.1, 0.24, { back: true });
    }
  });
}

export interface Prison { F: number; H: number; yard: number }

/** Everything is in the prison frame: +z toward the entrance (south-east), +x north-east. */
export function prison(b: Builder, main: P2[], hall: P2[], admin: P2[], court: P2[] | null): Prison {
  const H = 14.5;
  const all = decompose(main, 1.5);
  const hallR = decompose(hall, 1.5);
  const bb = (p: P2[]): R4 => [Math.min(...p.map((q) => q[0])), Math.min(...p.map((q) => q[1])), Math.max(...p.map((q) => q[0])), Math.max(...p.map((q) => q[1]))];
  const A = bb(admin), M = bb(main);
  const gs = sample(b, main), ga = sample(b, admin), gh = sample(b, hall);
  // shared floor of the attached complex, raised above the forecourt for the entrance stairs
  const F = Math.max(ga.med, gs.at(0.7)) + 1.0;
  const bot = Math.min(gs.min, ga.min, gh.min) - DEEP;

  // split the largest mass across its length so the cellhouse has four parts
  const parts: R4[] = [];
  for (const r of all) {
    if (parts.length + all.length - all.indexOf(r) < 4 && r[3] - r[1] > 30) { const zm = (r[1] + r[3]) / 2; parts.push([r[0], r[1], r[2], zm], [r[0], zm, r[2], r[3]]); }
    else parts.push(r);
  }
  const occ = [...parts, ...hallR, A];
  // the hall steps down toward the yard, as the ground does
  const HF = Math.max(F - 3, Math.min(F, gh.at(0.5) + 1.5));
  const names = ['cellhouseA', 'cellhouseB', 'cellhouseC', 'cellhouseD', 'cellhouseE'];
  b.glowTint = 0;
  parts.forEach((r, i) => {
    b.chunk(names[i] ?? 'cellhouse' + i, { hp: 320, surface: 'concrete', color: C.prison });
    const deck = mass(b, r, occ.filter((o) => o !== r), F, H, bot, (e, k) => {
      const front = e.nz > 0.7, west = e.nx < -0.7, east = e.nx > 0.7;
      const glow = front ? 0.16 : (west && i === 0) || (east && i === 3) ? 0.1 : 0.03;
      prisonWall(b, e.len, H, { glow, seed: i * 31 + k * 7 + 1, doorAt: e.len > 20 ? 0.5 : undefined, litAt: front ? 1 : undefined });
      if ((west && i === 0) || (east && i === 3)) flood(b, e.len / 2 + 2.3, H - 3.2, { real: west ? 60 : 0, glare: 2.6 });
      if (front) flood(b, e.len * 0.5, H - 3.2, { glare: 2.4 });
    });
    // wall left showing above the lower hall roof
    for (const e of edges(rp(r))) for (const h of hallR) {
      if (e.nz > -0.7 || Math.abs(h[3] - r[1]) > 0.5) continue;
      const a = Math.max(h[0], r[0]), c = Math.min(h[2], r[2]);
      if (c > a) onEdge(b, { a: [c, r[1]], c: [a, r[1]] }, HF + H - 2.5, (len) => b.with(WALL, () => b.panel(0, 0, len, F - HF + 2.5)));
    }
    // skylights over the cell blocks
    const w = r[2] - r[0], d = r[3] - r[1];
    const cols = w > 30 ? [0.3, 0.72] : w > 8 ? [0.5] : [];
    if (d > 14) for (const c of cols) skylight(b, r[0] + w * c, deck, r[1] + 3.5, r[3] - 3.5);
    roofBits(b, r, deck, 100 + i, Math.round(w * d / 90));
    if (i === 1) {
      // rooftop penthouse with a hipped roof, seen behind the administration block
      const cx = (A[0] + A[2]) / 2, cz = r[3] - 6;
      const pr: R4 = [cx - 7, cz - 3.5, cx + 7, cz + 3.5];
      b.with(lit(WALL, 0.06), () => b.aabb(pr[0], deck, pr[1], pr[2], deck + 3.2, pr[3], 'bt'));
      for (const e of edges(rp(pr))) onEdge(b, e, deck, (len) => { for (let x = 1.2; x < len - 1; x += 2.2) glass(b, x, 1.4, x + 1.2, 2.5, 0.04); });
      hip(b, pr, deck + 3.2, 2.4, 0.5, S('metal', 0xa9aaa6, { wear: 0.7 }), TRIM);
      b.solid(cx, cz, 14, 7, deck, deck + 4.4);
    }
  });

  // ---------- dining hall ----------
  b.chunk('diningHall', { hp: 260, surface: 'concrete', color: C.prison });
  const HH = H - 0.8;
  hallR.forEach((r, i) => {
    const deck = mass(b, r, occ.filter((o) => o !== r), HF, i === 0 ? HH : HH - 0.4, bot, (e, k) => {
      const west = e.nx < -0.7 && e.len > 20;
      prisonWall(b, e.len, i === 0 ? HH : HH - 0.4, { glow: west ? 0.12 : 0.03, pair: west, seed: 300 + i * 17 + k, doorAt: west ? 0.85 : undefined, litAt: west ? 3 : undefined });
      if (west) flood(b, e.len * 0.4, HH - 3.2, { real: 70, glare: 2.6, color: 0xffe2b8 });
    });
    const w = r[2] - r[0], d = r[3] - r[1];
    if (d > 20) {
      skylight(b, r[0] + w * 0.5, deck, r[1] + 8, r[1] + d * 0.55, 2.2);
      // kitchen stack
      b.with(S('metal', 0x6e6a64, { wear: 0.8 }), () => b.cyl(r[0] + 4, deck, r[1] + 4, 0.5, 3.5, b.q(12, 8, 5)));
      b.with(WALL, () => b.box(r[2] - 4, deck, r[3] - 6, 4, 2.6, 5));
      b.solid(r[2] - 4, r[3] - 6, 4, 5, deck, deck + 2.6);
    }
    roofBits(b, r, deck, 200 + i, Math.round(w * d / 80));
  });

  // ---------- administration block ----------
  b.chunk('adminBlock', { hp: 280, surface: 'concrete', color: C.prison });
  const AH = H - 0.6;
  const aw = lit(smooth(0xdcc6a6, { wear: 0.65, scale: 4 }), 0.2), at = lit(smooth(0xdfcaac, { wear: 0.55 }), 0.2);
  const adeck = mass(b, A, parts, F, AH, bot, (e) => {
    const front = e.nz > 0.7, len = e.len;
    const n = front ? 9 : Math.max(1, Math.round(len / 4.4)), m = 0.6, bay = (len - 2 * m) / n, cx = (i: number) => m + (i + 0.5) * bay;
    const mid = front ? 4 : -1, ww = Math.min(front ? 2.5 : 1.8, bay - 1.1);
    const lo: Hole[] = [], hi: Hole[] = [];
    for (let i = 0; i < n; i++) {
      hi.push([cx(i) - ww / 2, 6.3, cx(i) + ww / 2, 9.3]);
      if (i !== mid) lo.push([cx(i) - ww / 2, 1.0, cx(i) + ww / 2, 3.8]);
    }
    const dr: Hole = [cx(Math.max(mid, 0)) - 1.15, 0, cx(Math.max(mid, 0)) + 1.15, 3.3];
    b.set(aw);
    holedWall(b, 0, 0, len, AH, [...lo, ...hi, ...(front ? [dr] : [])], 0, 0.8);
    const teal = S('metal', 0x5f8a86, { wear: 0.5, rough: 0.5 });
    hi.forEach((h, i) => win(b, h, { wall: aw, d: 0.5, cols: 8, rows: 8, frame: teal, fw: 0.07, sill: at, lit: front && (i === 1 || i === 6) }));
    lo.forEach((h, i) => win(b, h, { wall: aw, d: 0.5, cols: 3, rows: 1, frame: S('paint', 0xd8d6cc), sill: at, lit: front && (i === 3 || i === 4) }));
    if (front) {
      const x = cx(mid);
      b.with(aw, () => {
        if (!b.lo) reveal(b, dr[0], 0, dr[2], 3.3, 0.9);
        door(b, [dr[0], 0, dr[2], 2.7], 0x7fae9c, 0.05, b.lo ? 0 : -0.85);
        if (!b.lo) { b.panel(dr[0], 2.7, dr[2], 3.3, -0.85); }
      });
      if (!b.lo) {
        b.with(at, () => {
          // arched name band
          const pts: P2[] = [], seg = 12;
          for (let k = 0; k <= seg; k++) { const t = k / seg * 2 - 1; pts.push([x + t * 1.9, 3.35 + 0.55 * (1 - t * t)]); }
          for (let k = seg; k >= 0; k--) { const t = k / seg * 2 - 1; pts.push([x + t * 1.9, 3.8 + 0.55 * (1 - t * t)]); }
          b.extrude(pts, 0, 0.2);
          b.aabb(x - 1.9, 0, 0, x - 1.2, 3.4, 0.2, 'kb'); b.aabb(x + 1.2, 0, 0, x + 1.9, 3.4, 0.2, 'kb');
        });
        if (b.hi) b.with(S('paint', 0x2a2a2a), () => text3d(b, 'ADMINISTRATION BUILDING', x, 3.5, 0.2, 0.17, { arc: 0.55, depth: 0.02, track: 0.98 }));
        eagle(b, x, 4.45);
      }
      flood(b, x - 2.6, 4.6, { real: 80, glare: 2.2 });
      flood(b, x + 2.6, 4.6, { glare: 2.2 });
    }
    b.with(at, () => {
      if (b.lo) { b.aabb(0, 11.3, 0, len, 11.9, 0.45, 'k'); return; }
      for (let i = 0; i <= n; i++) {
        const x = Math.min(len - 0.4, Math.max(0.4, m + i * bay));
        b.aabb(x - 0.4, 0, 0, x + 0.4, 10.3, 0.25, 'kb');
        b.aabb(x - 0.5, 9.9, 0, x + 0.5, 10.4, 0.34, 'k');
        if (b.hi) { b.push(); b.move(x, 10.9, 0); b.rotX(Math.PI / 2); b.cyl(0, 0, 0, 0.26, 0.1, 12); b.pop(); }
      }
      b.aabb(0, 10.3, 0, len, 10.55, 0.28, 'k');
      for (let i = 0; i < n; i++) {
        if (i !== mid) { b.aabb(cx(i) - ww / 2, 4.7, 0, cx(i) + ww / 2, 4.9, 0.08, 'k'); b.aabb(cx(i) - 0.2, 4.3, 0, cx(i) + 0.2, 4.9, 0.14, 'k'); }
        if (b.hi) for (const s of [-0.6, 0.6]) b.with(S('metal', 0x3a3630, { ao: 0.6 }), () => b.panel(cx(i) + s - 0.45, 10.75, cx(i) + s + 0.45, 11.1, 0.02));
      }
      b.sweep([[-0.4, 0], [len + 0.4, 0]], 11.3, corniceP(b, 0.55, 0.7), false);
      b.aabb(-0.1, AH - 0.2, -0.5, len + 0.1, AH + 0.03, 0.12, '');
      if (front) {
        // raised central parapet
        const x0 = m + 2 * bay, x1 = m + 7 * bay;
        b.aabb(x0, AH, -0.45, x1, AH + 0.9, 0.05);
        b.aabb(x0 - 0.1, AH + 0.9, -0.5, x1 + 0.1, AH + 1.1, 0.15, '');
        b.aabb(x0, 12.0, 0, x1, 12.8, 0.25, 'k');
      }
      for (let i = 0; i <= n; i += front ? 1 : 2) { const x = Math.min(len - 0.5, Math.max(0.5, m + i * bay)); b.aabb(x - 0.5, 12.0, 0, x + 0.5, AH + 0.3, 0.14, 'k'); }
    });
  });
  roofBits(b, A, adeck, 77, 5);
  if (b.lo) b.with(at, () => b.aabb(A[0] + 8, F + AH, A[3] - 0.5, A[2] - 8, F + AH + 1, A[3]));

  // ---------- entrance terrace and stairs ----------
  entrance(b, A, F, bot, court ? bb(court) : null);

  // ---------- recreation yard ----------
  const yard = recYard(b, hallR, M, HF);
  return { F, H, yard };
}

function entrance(b: Builder, A: R4, F: number, bot: number, court: R4 | null) {
  const cx = (A[0] + A[2]) / 2, z = A[3];
  const stone = S('concrete', 0xbdb3a2, { wear: 0.7, scale: 1.5 }), pave = S('paving', 0xa8a296, { wear: 0.8 });
  const bal = smooth(0xc4bcae, { wear: 0.7 });
  b.chunk('root');
  b.at(cx, 0, z, 0, () => {
    const half = (A[2] - A[0]) / 2, T = 3.2, sw = 4.5;
    const g = Math.min(F - 1.0, Math.max(F - 5, b.groundAt(0, T + 5)));
    const foot = Math.min(bot, g - DEEP);
    // landing along the facade
    b.with(stone, () => b.aabb(-half, foot, 0, half, F, T, 'bkt'));
    b.with(pave, () => b.floor(-half, 0, half, T, F));
    b.solid(0, T / 2, half * 2, T, foot, F);
    let end = T;
    b.with(stone, () => {
      end = flight(b, -sw, sw, F, g, T, 0.36, 0.16, foot);
      for (const s of [-1, 1]) cheek(b, s * (sw + 0.3), 0.6, [[T, foot], [end + 0.4, foot], [end + 0.4, g + 0.5], [T + 0.3, F + 0.5], [T, F + 0.5]]);
    });
    for (const s of [-1, 1]) {
      balus(b, [s * (sw + 0.3), F, T - 0.15], [s * (half - 0.15), F, T - 0.15], bal);
      balus(b, [s * (sw + 0.3), F + 0.5, T + 0.3], [s * (sw + 0.3), g + 0.5, end + 0.3], bal, 0.7);
      b.solid(s * (sw + half) / 2, T - 0.15, half - sw, 0.3, F, F + 1, { walk: false });
      // globe lamps on piers
      const x = s * (sw + 0.3), pz = end + 0.3;
      b.with(bal, () => b.cbox(x, foot, pz, 0.8, g + 1.4 - foot, 0.8, 0.05));
      if (!b.lo) {
        b.with(bal, () => b.cbox(x, g + 1.4, pz, 0.3, 2.2, 0.3, 0.04));
        b.with(lamp(0xffe0b0, 1.6), () => b.sphere(x, g + 3.9, pz, 0.3, b.q(12, 8, 6)));
      }
      b.light(x, g + 3.9, pz, 0xffd8a8, { glare: 1.8 });
    }
    // forecourt slab
    if (court) {
      const x0 = Math.min(court[0] - cx, -sw - 5), x1 = Math.max(court[2] - cx, sw + 5), z1 = Math.max(court[3] - z, end + 4);
      const gs = sample(b, rp([x0, T, x1, z1]));
      const y = Math.max(g, Math.min(gs.max, F - 0.6)) + 0.12, fb = gs.min - DEEP;
      b.with(stone, () => b.aabb(x0, fb, T, x1, y, z1, 'bkt'));
      b.with(pave, () => b.floor(x0, T, x1, z1, y));
      b.solid((x0 + x1) / 2, (T + z1) / 2, x1 - x0, z1 - T, fb, y);
      // lawn beds flanking the stair
      for (const s of [-1, 1]) {
        const a = s < 0 ? x0 + 1 : sw + 1.6, c = s < 0 ? -sw - 1.6 : x1 - 1;
        if (c - a < 2) continue;
        b.with(stone, () => b.aabb(a, y, T + 0.8, c, y + 0.35, T + 5));
        b.with(S('grass', 0xc8c0a0), () => b.floor(a + 0.25, T + 1.05, c - 0.25, T + 4.75, y + 0.37));
      }
      balus(b, [x0 + 0.15, y, z1 - 0.15], [-3, y, z1 - 0.15], bal);
      balus(b, [3, y, z1 - 0.15], [x1 - 0.15, y, z1 - 0.15], bal);
      flag(b, x1 + 1.5, b.groundAt(x1 + 1.5, T + 4) - 0.5, T + 4, 10, 'flag', 2.6, 0.4);
      const g2 = b.groundAt(0, z1 + 3);
      if (y - g2 > 0.3) b.with(stone, () => flight(b, -3, 3, y, Math.max(g2, y - 4), z1, 0.34, 0.17, Math.min(fb, g2 - DEEP)));
    }
  });
}

/** Walled yard north-west of the cellhouse, beside the dining hall. */
function recYard(b: Builder, hallR: R4[], M: R4, F: number) {
  const hx = Math.min(...hallR.map((r) => r[0])), hz = Math.min(...hallR.map((r) => r[1]));
  const main = hallR[0], kz = main[1];
  const x0 = hx - 19.5, x1 = hx, x2 = hx + 16, z0 = hz - 36, z1 = M[1] - 12;
  const poly: P2[] = [[x0, z1], [x1, z1], [x1, kz], [hx + 3.6, kz], [hx + 3.6, hz], [x2, hz], [x2, z0], [x0, z0]];
  const gs = sample(b, poly);
  const Y = Math.min(F - 2.5, gs.at(0.85) + 0.3);
  const bot = gs.min - DEEP;
  const wallS = conc(C.yard, { wear: 0.75, scale: 1.4 }), WH = 4.6, T = 0.6;

  // floor slab
  b.chunk('root');
  b.with(S('concrete', 0x8e8476, { wear: 0.8, scale: 1.6 }), () => b.cap(poly, Y));
  b.with(S('concrete', 0x857c6e, { wear: 0.8, scale: 2 }), () => b.prism(poly, bot, Y, { top: false }));
  b.solid((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, bot, Y);
  b.solid((x1 + x2) / 2, (z0 + hz) / 2, x2 - x1, hz - z0, bot, Y);
  b.solid(x1 + 1.8, (hz + kz) / 2, 3.6, kz - hz, bot, Y);
  if (!b.lo) {
    // infield dirt and faded court lines
    const R = rng(5);
    b.with(S('paint', 0x7a6450, { wear: 0.8, scale: 5 }), () => {
      const cx = x0 + 1, cz = z0 + 1, pts: P2[] = [[cx, cz]];
      for (let i = 0; i <= 10; i++) { const a = i / 10 * Math.PI / 2, r = 20 + R() * 1.5; pts.push([cx + Math.cos(a) * r * 1.1, cz + Math.sin(a) * r]); }
      b.cap(pts, Y + 0.03);
    });
    if (b.hi) b.with(S('paint', 0xb8b2a0, { wear: 0.8 }), () => {
      const a = x0 + 3, c = x0 + 12, p = z1 - 22, q = z1 - 4, w = 0.12, y = Y + 0.04;
      b.floor(a, p, c, p + w, y); b.floor(a, q, c, q + w, y); b.floor(a, p, a + w, q, y); b.floor(c, p, c + w, q, y); b.floor(a, (p + q) / 2, c, (p + q) / 2 + w, y);
    });
  }

  // perimeter walls
  const runs: [string, P2, P2][] = [['yardWallW', [x0, z0], [x0, z1]], ['yardWallN', [x2, z0], [x0, z0]], ['yardWallE', [x2, hz], [x2, z0]], ['yardWallS', [x0, z1], [x1, z1]]];
  for (const [name, a, c] of runs) {
    b.chunk(name, { hp: 220, surface: 'concrete', color: C.yard, supports: name === 'yardWallN' ? ['yardTower'] : [] });
    // edge frame: +z outward
    b.edge(a, c, Y, (len) => {
      const n = Math.max(1, Math.round(len / 6)), seg = len / n;
      b.with(wallS, () => {
        if (b.lo) { b.panel(0, bot - Y, len, WH); b.quad([len, 0, -T], [0, 0, -T], [0, WH, -T], [len, WH, -T]); }
        else for (let i = 0; i < n; i++) {
          const u = i * seg, v = u + seg, g = Math.min(0, b.groundAt(u + seg / 2, 1.5));
          b.quad([u, g - 1, 0], [v, g - 1, 0], [v, WH, 0], [u, WH, 0], undefined, [0.7, 0.7, 1, 1]);
          b.quad([v, 0, -T], [u, 0, -T], [u, WH, -T], [v, WH, -T], undefined, [0.7, 0.7, 1, 1]);
          if (!b.lo) b.aabb(u - 0.3, g - 1, 0, u + 0.3, WH - 0.2, 0.25, 'kb');
        }
        b.aabb(0, 0, -T, len, WH, 0, 'bfk');
        b.aabb(-0.05, WH, -T - 0.08, len + 0.05, WH + 0.2, 0.1, '');
      });
      // guard walkway on the inside of the west and north walls
      if (name === 'yardWallW' || name === 'yardWallN') {
        b.with(S('wood', 0x7a6a58, { wear: 0.8 }), () => b.aabb(0.6, WH - 1.3, -T - 1.3, len - 0.6, WH - 1.15, -T, ''));
        if (b.hi) b.with(STEEL, () => { for (let u = 2; u < len - 1; u += 4) b.beam([u, WH - 2.6, -T], [u, WH - 1.3, -T - 1.2], 0.08); });
        rail(b, [[0.6, WH - 1.15, -T - 1.25], [len - 0.6, WH - 1.15, -T - 1.25]], 1, RUST);
        b.solid(len / 2, -T - 0.65, len - 1.2, 1.3, WH - 1.4, WH - 1.15, { surface: 'wood' });
      }
      fence(b, [[0, WH + 0.2, -0.2], [len, WH + 0.2, -0.2]], 2.2);
      b.solid(len / 2, -T / 2, len, T, bot - Y, WH + 0.2);
      if (name === 'yardWallW') b.at(len * 0.45, 0, -T, Math.PI, () => flood(b, 0, WH - 0.4, { glare: 2.4, color: 0xe8eeff }));
    });
  }

  // bleachers against the dining hall
  b.chunk('root');
  const top = Math.min(F, Y + 5.6), rise = top - Y, steps = Math.max(4, Math.round(rise / 0.42)), sh = rise / steps, run = 0.62, land = 2.2;
  const bz0 = Math.max(kz + 1, hz + steps * run * 0.7 + 3) + 3, bz1 = Math.min(z1 - 6, bz0 + 12);
  const conc2 = S('concrete', 0xb8b2a6, { wear: 0.75, scale: 1.5 });
  // frame: origin on the hall wall at the north end, +x runs south along the wall, +z points west into the yard
  const e = land + steps * run, wrap = steps * run * 0.7, L = bz1 - bz0;
  b.at(x1, 0, bz0, -Math.PI / 2, () => {
    b.with(conc2, () => {
      b.aabb(0, Y - 1, 0, L, top, land, 'bk');
      b.solid(L / 2, land / 2, L, land, Y - 1, top);
      if (b.lo) {
        b.quad([0, Y, e], [L, Y, e], [L, top, land], [0, top, land]);
        b.quad([0, Y, land], [0, Y, e], [0, Y + 0.01, e], [0, top, land]);
      } else for (let i = 0; i < steps; i++) {
        const y = top - (i + 0.5) * sh, z = land + i * run, xs = -(i + 1) * run * 0.7;
        // tiers wrap around the north end
        b.aabb(xs, Y - 0.5, z, L, y, z + run, 'bkt');
        b.quad([xs, y, z + run], [L, y, z + run], [L, y, z], [xs, y, z], undefined, [1, 1, 0.65, 0.65]);
        b.aabb(xs, Y - 0.5, 0, xs + run * 0.7, y, z, 'bkf');
      }
      b.solid(L / 2, (land + e) / 2, L, e - land, Y - 1, (top + Y) / 2, { sz: -rise / (e - land) });
      // link from the landing back to the cellhouse
      const back = M[1] - bz1;
      b.aabb(L, Math.min(Y - 1, b.groundAt(L + back, land) - DEEP), 0, L + back, top, land, 'bk');
      b.solid(L + back / 2, land / 2, back, land, Y - 1, top);
    });
    rail(b, [[L + 0.6, top, land - 0.1], [L + (M[1] - bz1), top, land - 0.1]], 1.05);
  });
  // sloped cheek walls, the northern one rising into the tall fin
  b.chunk('yardWallS');
  b.at(x1, 0, bz0, -Math.PI / 2, () => b.with(wallS, () => {
    cheek(b, L + 0.3, 0.6, [[0, Y - 1], [e + 1, Y - 1], [e + 1, Y + 1.2], [land + 1, top + 2.2], [0, top + 2.6]]);
    b.solid(L + 0.3, (e + 1) / 2, 0.6, e + 1, Y - 1, (top + 2.6 + Y + 1.2) / 2, { sz: -(rise + 1.4) / (e + 1) });
  }));
  b.chunk('yardWallE');
  b.at(x1, 0, bz0, -Math.PI / 2, () => b.with(wallS, () => {
    const fx = -wrap - 0.3;
    const fe = land + (e - land) * 0.6;
    cheek(b, fx, 0.6, [[-3.6, Y - 1], [fe, Y - 1], [fe, Y + 1.6], [land, top + 3.4], [-3.6, top + 3.6]]);
    b.solid(fx, (fe - 3.6) / 2, 0.6, fe + 3.6, Y - 1, (top + 3.6 + Y + 1.6) / 2, { sz: -(rise + 2) / (fe + 3.6) });
    // return wall closing the notch beside the kitchen
    b.aabb(hz - bz0, Y - 1, -3.6, fx, Y + WH, -3.0);
    b.aabb(hz - bz0, Y - 1, x1 - x2, hz - bz0 + 0.6, Y + WH, -3.0);
    b.solid((hz - bz0 + fx) / 2, -3.3, fx - (hz - bz0), 0.6, Y - 1, Y + WH);
    b.solid(hz - bz0 + 0.3, (x1 - x2 - 3) / 2, 0.6, x2 - x1 - 3, Y - 1, Y + WH);
  }));

  // wall-mounted guard post at the north-west corner
  b.chunk('yardTower', { hp: 60, surface: 'metal', color: 0x6a6660 });
  b.at(x0 + 1.2, Y + WH, z0 + 1.2, 0, () => guardCab(b, 0, 3.4, S('metal', 0x77736c, { wear: 0.8 })));
  return Y;
}

/** Octagonal guard cab with catwalk, deck at y. */
export function guardCab(b: Builder, y: number, s: number, roof: Surf, lights = true) {
  const h = s / 2;
  b.with(STEEL, () => {
    b.box(0, y - 0.25, 0, s + 1.2, 0.25, s + 1.2, '');
    if (!b.lo) for (const i of [-1, 1]) for (const j of [-1, 1]) b.beam([i * h * 0.6, y - 1.6, j * h * 0.6], [i * (h + 0.5), y - 0.25, j * (h + 0.5)], 0.12);
  });
  const e = h + 0.55;
  rail(b, [[-e, y, -e], [e, y, -e], [e, y, e], [-e, y, e], [-e, y, -e]], 1.05, STEEL, 2);
  const r = h * 0.85, rot = Math.PI / 8;
  const cab = S('paint', 0xa9a69c, { wear: 0.8 });
  b.with(cab, () => b.lathe(0, y, 0, [[r, 0], [r, 1.0]], 8, { flat: true, rot }));
  b.with(GLASS_DARK, () => b.lathe(0, y + 1.0, 0, [[r * 0.97, 0], [r * 0.97, 1.3]], 8, { flat: true, rot }));
  if (!b.lo) b.with(STEEL, () => {
    for (let i = 0; i < 8; i++) { const a = rot + i / 8 * Math.PI * 2; b.box(Math.cos(a) * r, y + 1, -Math.sin(a) * r, 0.1, 1.3, 0.1); }
    b.lathe(0, y + 2.2, 0, [[r * 1.03, 0], [r * 1.03, 0.2]], 8, { flat: true, rot });
  });
  b.with(roof, () => b.lathe(0, y + 2.35, 0, [[r * 1.35, 0], [r * 1.35, 0.12], [0.15, 1.3]], 8, { flat: true, rot, bottom: !b.lo }));
  if (lights && !b.lo) {
    b.with(STEEL, () => b.cyl(0, y + 3.6, 0, 0.05, 0.5, 6));
    b.with(lamp(0xfff0d8, 1.5), () => b.sphere(0, y + 4.25, 0, 0.25, 8));
  }
  if (lights) b.light(0, y + 4.3, 0, 0xfff0d8, { glare: 2.4 });
  b.solid(0, 0, s + 1.2, s + 1.2, y - 0.4, y);
  b.solidCyl(0, 0, r, y, y + 3.2);
}
