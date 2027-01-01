// Masonry, shopfront and signage helpers for Ghirardelli Square. Wall parts use the wall frame (x along, y up, +z out).
import { type Builder, type Surf, type P2, type V3, type FacadeStyle, CUT, rect, rng } from '../builder';
import { S, shade, facade, FACADE_BAY, metal, lamp, pane, cornice, textWidth } from '../kit';
import { GLYPHS } from './ghirardelliGlyphs';

export const brick = (c = 0xf0d2c4, o: Partial<Surf> = {}): Surf => S('brick', c, { wear: 0.62, aux: 1, scale: 0.8, ...o });
export const STONE = S('plaster', 0xc4b9a4, { wear: 0.55 });
export const CONC = S('concrete', 0x948f86, { wear: 0.65 });
export const STEEL = S('metal', 0x2e3033, { rough: 0.55, wear: 0.45 });
export const FRAME = S('paint', 0x2c2a28, { rough: 0.45, wear: 0.2 });
export const TAR = S('tar', 0x77746f, { wear: 0.6, glow: 0 });
export const REDROOF = S('tar', 0x6e4038, { wear: 0.65, glow: 0 });
export const CLAY = S('clay', 0xd8c8c0, { wear: 0.7, glow: 0 });
export const SOIL = S('worn', 0x4a3a2c, { wear: 0.8, glow: 0 });
export const AWNINGS = [0x26304a, 0x2f4a3a, 0x6a2a26, 0x3a3634, 0x8a7a5e, 0x4a2c22];

export const box2 = (x0: number, z0: number, x1: number, z1: number): P2[] => rect((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0);

/** Thin flat bar on a plane. */
const bar = (b: Builder, x0: number, y0: number, x1: number, y1: number, z: number) => b.panel(x0, y0, x1, y1, z);
/** Flat mullion and a transom with a little depth. */
function vbar(b: Builder, x: number, y0: number, y1: number, w: number, z: number) { bar(b, x - w / 2, y0, x + w / 2, y1, z + 0.04); }
function hbar(b: Builder, x0: number, x1: number, y: number, w: number, z: number) { b.aabb(x0, y - w / 2, z, x1, y + w / 2, z + 0.05, 'klrb'); }

export interface Win {
  wall: Surf; frame?: Surf; trim?: Surf; ring?: Surf;
  /** Arch rise as a fraction of the half width (0 flat, 1 semicircle). */
  arch?: number; depth?: number; cols?: number; rows?: number; style?: number;
  key?: boolean; sill?: boolean; ringW?: number; casing?: number; cheap?: boolean;
}

function archCurve(x0: number, x1: number, ys: number, rise: number, seg: number, grow = 0): P2[] {
  const cx = (x0 + x1) / 2, r = (x1 - x0) / 2 + grow, out: P2[] = [];
  for (let i = 0; i <= seg; i++) { const a = Math.PI - (i / seg) * Math.PI; out.push([cx + Math.cos(a) * r, ys + Math.sin(a) * (rise + grow)]); }
  return out;
}

/** Glass filling an arched outline. */
function glass(b: Builder, x0: number, y0: number, x1: number, y1: number, curve: P2[] | null, z: number, style: number, ao: number) {
  if (!curve) { pane(b, x0, y0, x1, y1, z, style, ao); return; }
  b.with({ kind: 'window', aux: (style << 6) | Math.floor(b.rand() * 64), ao }, () => {
    const V = (x: number, y: number) => b.vert(x, y, z, 0, 0, 1, (x - x0) / (x1 - x0), (y - y0) / (y1 - y0));
    const ys = curve[0][1];
    const a = V(x0, y0), c = V(x1, y0);
    const ids = curve.map((p) => V(p[0], p[1]));
    const n = ids.length - 1;
    b.quadI(a, c, ids[n], ids[0]);
    const m = V((x0 + x1) / 2, ys);
    for (let i = 0; i < n; i++) b.tri(m, ids[i + 1], ids[i]);
  });
}

/** Window in a rectangular hole x0..x1, y0..y1 of a wall at z=0. */
export function win(b: Builder, x0: number, y0: number, x1: number, y1: number, o: Win) {
  const w = x1 - x0, rise = (o.arch ?? 0) * w / 2, ys = y1 - rise, cx = (x0 + x1) / 2;
  const frame = o.frame ?? FRAME, trim = o.trim ?? STONE, style = o.style ?? 1;
  const cols = o.cols ?? (w > 1.6 ? 2 : 1), rows = o.rows ?? 2;
  const ringW = o.ringW ?? 0.24;
  if (b.lod === 1 || o.cheap) {
    const curve = rise > 0.05 ? archCurve(x0, x1, ys, rise, rise > 0.4 ? 6 : 4) : null;
    glass(b, x0, y0, x1, y1, curve, 0.04, style, 0.75);
    if (o.ring) {
      b.set(o.ring);
      if (curve) {
        const out = archCurve(x0, x1, ys, rise, curve.length - 1, ringW);
        for (let i = 0; i < curve.length - 1; i++) b.quad([curve[i][0], curve[i][1], 0.06], [curve[i + 1][0], curve[i + 1][1], 0.06], [out[i + 1][0], out[i + 1][1], 0.06], [out[i][0], out[i][1], 0.06]);
      } else bar(b, x0 - 0.12, y1, x1 + 0.12, y1 + ringW, 0.05);
    }
    if (o.casing) { b.set(trim); const c = o.casing; bar(b, x0 - c, y0, x0, ys, 0.05); bar(b, x1, y0, x1 + c, ys, 0.05); if (!curve && !o.ring) bar(b, x0 - c, y1, x1 + c, y1 + c, 0.05); }
    if (o.sill !== false) { b.set(trim); bar(b, x0 - 0.1, y0 - 0.14, x1 + 0.1, y0, 0.06); }
    b.set(frame);
    bar(b, x0, y0 + (ys - y0) * 0.55 - 0.04, x1, y0 + (ys - y0) * 0.55 + 0.04, 0.07);
    if (cols > 1) bar(b, cx - 0.04, y0, cx + 0.04, y1, 0.07);
    b.set(o.wall);
    return;
  }
  const d = o.depth ?? 0.42;
  const seg = rise > 0.05 ? (rise > 1.1 ? 12 : rise > 0.7 ? 10 : rise > 0.45 ? 8 : 4) : 0;
  const curve = seg ? archCurve(x0, x1, ys, rise, seg) : null;
  b.set(o.wall);
  b.quad([x0, y0, 0], [x0, y0, -d], [x0, ys, -d], [x0, ys, 0], undefined, [0.9, 0.6, 0.55, 0.85]);
  b.quad([x1, y0, -d], [x1, y0, 0], [x1, ys, 0], [x1, ys, -d], undefined, [0.6, 0.9, 0.85, 0.55]);
  if (curve) {
    for (let i = 0; i < seg; i++) {
      const p = curve[i], q = curve[i + 1];
      b.quad([p[0], p[1], 0], [q[0], q[1], 0], [q[0], y1, 0], [p[0], y1, 0]);
      b.quad([p[0], p[1], 0], [p[0], p[1], -d], [q[0], q[1], -d], [q[0], q[1], 0], undefined, [0.75, 0.5, 0.5, 0.75]);
    }
  } else b.quad([x0, y1, 0], [x0, y1, -d], [x1, y1, -d], [x1, y1, 0], undefined, [0.7, 0.45, 0.45, 0.7]);
  b.quad([x0, y0, -d], [x0, y0, 0], [x1, y0, 0], [x1, y0, -d], undefined, [0.7, 1, 1, 0.7]);
  glass(b, x0, y0, x1, y1, curve, -d, style, 0.75);

  // joinery
  b.set(frame);
  const z = -d + 0.01, fw = Math.min(0.09, w * 0.06);
  bar(b, x0, y0, x0 + fw, ys, z + 0.02); bar(b, x1 - fw, y0, x1, ys, z + 0.02); bar(b, x0, y0, x1, y0 + fw, z + 0.02);
  if (curve) {
    const inn = archCurve(x0, x1, ys, rise, seg, -fw);
    for (let i = 0; i < seg; i++) b.quad([inn[i][0], inn[i][1], z + 0.02], [inn[i + 1][0], inn[i + 1][1], z + 0.02], [curve[i + 1][0], curve[i + 1][1], z + 0.02], [curve[i][0], curve[i][1], z + 0.02]);
  } else bar(b, x0, y1 - fw, x1, y1, z + 0.02);
  const topAt = (x: number) => { const t = (x - cx) / (w / 2); return ys + rise * Math.sqrt(Math.max(0, 1 - t * t)); };
  for (let i = 1; i < cols; i++) { const x = x0 + (w * i) / cols; vbar(b, x, y0, topAt(x), fw * 0.8, z); }
  for (let j = 1; j < rows; j++) hbar(b, x0, x1, y0 + ((ys - y0) * j) / rows, fw * 0.8, z);
  if (rise > 0.45) hbar(b, x0, x1, ys, fw, z);

  // surround
  if (o.ring) {
    b.set(o.ring);
    if (curve) {
      const out = archCurve(x0, x1, ys, rise, seg, ringW), p = 0.06;
      for (let i = 0; i < seg; i++) {
        const a = curve[i], c = curve[i + 1], e = out[i + 1], f = out[i];
        b.quad([a[0], a[1], p], [c[0], c[1], p], [e[0], e[1], p], [f[0], f[1], p], [[i * 0.3, 0], [i * 0.3 + 0.3, 0], [i * 0.3 + 0.3, ringW], [i * 0.3, ringW]]);
        b.quad([f[0], f[1], p], [e[0], e[1], p], [e[0], e[1], 0], [f[0], f[1], 0]);
      }
    } else b.aabb(x0 - 0.15, y1, 0, x1 + 0.15, y1 + ringW, 0.07, 'k');
  }
  b.set(trim);
  if (o.key) {
    b.extrude([[cx - 0.11, y1 - 0.06], [cx + 0.11, y1 - 0.06], [cx + 0.17, y1 + ringW + 0.1], [cx - 0.17, y1 + ringW + 0.1]], 0, 0.1);
    if (rise > 0.4) { b.aabb(x0 - ringW - 0.08, ys - 0.1, 0, x0 + 0.02, ys + 0.08, 0.1, 'k'); b.aabb(x1 - 0.02, ys - 0.1, 0, x1 + ringW + 0.08, ys + 0.08, 0.1, 'k'); }
  }
  if (o.casing) {
    const c = o.casing;
    b.aabb(x0 - c, y0, 0, x0, ys, 0.06, 'kb'); b.aabb(x1, y0, 0, x1 + c, ys, 0.06, 'kb');
    if (!curve && !o.ring) b.aabb(x0 - c - 0.04, y1, 0, x1 + c + 0.04, y1 + c * 1.2, 0.09, 'k');
  }
  if (o.sill !== false) b.aabb(x0 - 0.12, y0 - 0.14, -0.02, x1 + 0.12, y0 + 0.01, 0.12, 'k');
  b.set(o.wall);
}

/** One storey strip of wall with evenly spaced openings. */
export function winRow(b: Builder, x0: number, x1: number, y0: number, y1: number, n: number, ww: number, sy0: number, sy1: number, o: Win, skip?: (i: number) => boolean) {
  const bay = (x1 - x0) / n;
  b.set(o.wall);
  if (b.lod === 1 || o.cheap) {
    b.panel(x0, y0, x1, y1);
    for (let i = 0; i < n; i++) if (!skip?.(i)) { const cx = x0 + (i + 0.5) * bay; win(b, cx - ww / 2, sy0, cx + ww / 2, sy1, o); }
    return;
  }
  if (sy0 > y0 + 1e-3) b.panel(x0, y0, x1, sy0);
  if (y1 > sy1 + 1e-3) b.panel(x0, sy1, x1, y1);
  let x = x0;
  for (let i = 0; i < n; i++) {
    if (skip?.(i)) continue;
    const cx = x0 + (i + 0.5) * bay;
    b.set(o.wall); b.panel(x, sy0, cx - ww / 2, sy1);
    win(b, cx - ww / 2, sy0, cx + ww / 2, sy1, o);
    x = cx + ww / 2;
  }
  b.set(o.wall); b.panel(x, sy0, x1, sy1);
}

/** Sloped canvas awning. */
export function awning(b: Builder, x0: number, x1: number, y: number, col: number, out = 1.3, drop = 0.75) {
  if (b.lo) return;
  const s = S('paint', col, { rough: 0.9, wear: 0.25, glow: 0.12 });
  const v = 0.28;
  b.set(s);
  b.quad([x0, y - drop, out], [x1, y - drop, out], [x1, y, 0], [x0, y, 0]);
  b.panel(x0, y - drop - v, x1, y - drop, out);
  b.face([x1, y - drop, out], [x1, y - drop, 0], [x1, y, 0]);
  b.face([x0, y - drop, 0], [x0, y - drop, out], [x0, y, 0]);
  b.set({ ...s, ao: 0.55, glow: 0.3 });
  b.quad([x1, y - drop, out], [x0, y - drop, out], [x0, y, 0], [x1, y, 0]);
  b.quad([x1, y - drop - v, out], [x0, y - drop - v, out], [x0, y - drop, out], [x1, y - drop, out]);
  b.face([x1, y - drop, 0], [x1, y - drop, out], [x1, y, 0]);
  b.face([x0, y - drop, out], [x0, y - drop, 0], [x0, y, 0]);
  if (b.hi) {
    b.set(S('paint', 0xb8b2a4, { rough: 0.9 }));
    b.panel(x0, y - drop - v + 0.05, x1, y - drop - v + 0.09, out + 0.01);
    b.set(STEEL);
    for (const x of [x0 + 0.05, x1 - 0.05]) b.beam([x, y - drop - 0.5, 0], [x, y - drop, out - 0.03], 0.03);
  }
}

const SHOPS = ['CHOCOLATE', 'CAFE', 'GELATO', 'GIFTS', 'GALLERY', 'BAKERY', 'OYSTERS', 'BOOKS', 'TEA', 'WINE', 'CANDY', 'KITES'];

export interface Shop { wall: Surf; arch?: number; seed?: number; awning?: number | null; label?: string; frame?: Surf; ring?: Surf; trim?: Surf; fascia?: boolean; depth?: number }

/** Ground-floor row of shopfronts. */
export function shopRow(b: Builder, x0: number, x1: number, y0: number, y1: number, n: number, o: Shop) {
  const bay = (x1 - x0) / n, H = y1 - y0;
  const ww = Math.max(1.2, Math.min(bay - 0.9, 5.2));
  const top = y0 + Math.min(H - (o.fascia === false ? 0.45 : 1.05), 3.6);
  const r = rng((o.seed ?? 1) * 7919 + 17);
  const frame = o.frame ?? FRAME;
  const arch = o.arch ?? 0;
  const wo: Win = { wall: o.wall, frame, ring: o.ring, trim: o.trim, arch, depth: o.depth ?? 0.6, cols: ww > 3 ? 3 : 2, rows: 1, style: 3, sill: false, key: arch > 0.5, ringW: 0.3 };
  const sy0 = y0 + 0.05;
  winRow(b, x0, x1, y0, y1, n, ww, sy0, top, wo);
  for (let i = 0; i < n; i++) {
    const cx = x0 + (i + 0.5) * bay, a = cx - ww / 2, c = cx + ww / 2;
    const k = Math.floor(r() * 1000);
    const col = o.awning === undefined ? AWNINGS[k % AWNINGS.length] : o.awning;
    const z = b.hi ? -(o.depth ?? 0.6) : 0.05;
    const ys = top - arch * ww / 2;
    const tr = Math.min(y0 + 2.5, ys - 0.05);
    b.set(frame);
    if (b.hi) {
      hbar(b, a, c, tr, 0.1, z);
      // stall risers either side of the door
      const dw = 0.6;
      if (ww > 2.4) {
        b.aabb(a, sy0, z, cx - dw, y0 + 0.55, z + 0.1, 'kb'); b.aabb(cx + dw, sy0, z, c, y0 + 0.55, z + 0.1, 'kb');
        vbar(b, cx - dw, sy0, tr, 0.1, z); vbar(b, cx + dw, sy0, tr, 0.1, z);
        b.with(metal(0xb89a60, 0.9, 0.35), () => b.aabb(cx + dw - 0.2, y0 + 0.9, z + 0.05, cx + dw - 0.16, y0 + 1.4, z + 0.1, 'k'));
      }
      b.with(CONC, () => b.aabb(a - 0.05, y0 - 0.3, z, c + 0.05, y0 + 0.08, 0.25, 'kb'));
    } else bar(b, a, tr - 0.05, c, tr + 0.05, z + 0.03);
    if (o.fascia !== false && y1 - top > 0.8) {
      const fy = top + (arch > 0 ? 0.38 : 0.15), fh = Math.min(0.6, y1 - fy - 0.12);
      if (fh > 0.3) {
        b.set(S('paint', shade(col ?? 0x2c2a28, 0.8), { rough: 0.5 }));
        b.aabb(a, fy, 0, c, fy + fh, 0.1, 'k');
        if (b.hi) {
          const t = o.label ?? SHOPS[k % SHOPS.length];
          const th = Math.min(fh * 0.55, (ww - 0.5) / textWidth(t, 1));
          b.set(S('paint', 0xd8c8a0, { glow: 0.5 }));
          flatText(b, t, cx, fy + (fh - th) / 2, 0.11, th);
        }
      }
    }
    if (col !== null && col !== undefined && (o.awning !== undefined || k % 4 !== 0)) {
      const ay = arch > 0.3 ? Math.min(ys + 0.25, y0 + 3.3) : top + 0.05;
      awning(b, a - 0.1, c + 0.1, ay, col, 1.2, 0.7);
    }
  }
  b.set(o.wall);
}

const STROKES: Record<string, string> = {
  A: '0004264440|1333', B: '00063645443303|3342413000', C: '4536160501103041', D: '00062644422000', E: '46060040|0333', F: '460600|0333',
  G: '45361605011030414323', H: '0006|4046|0343', I: '1636|2620|1030', K: '0006|4603|1340', L: '060040', M: '0006234640', N: '00064046',
  O: '100105163645413010', P: '00063645443303', R: '00063645443303|2340', S: '453616050413334241301001', T: '0646|2620',
  U: '060110304146', V: '062046', W: '0610233046', Y: '062346|2320', '.': '2021',
};
/** Flat painted lettering for small signs. */
export function flatText(b: Builder, t: string, cx: number, y: number, z: number, h: number) {
  const u = h / 6, adv = 5.6 * u, hw = h * 0.08, W = t.length * adv;
  [...t].forEach((ch, i) => {
    const g = STROKES[ch]; if (!g) return;
    const ox = cx - W / 2 + i * adv + 0.8 * u;
    for (const st of g.split('|')) for (let k = 0; k + 3 < st.length; k += 2) {
      let ax = ox + +st[k] * u, ay = y + +st[k + 1] * u, bx = ox + +st[k + 2] * u, by = y + +st[k + 3] * u;
      const l = Math.hypot(bx - ax, by - ay) || 1, dx = (bx - ax) / l * hw, dy = (by - ay) / l * hw;
      ax -= dx; ay -= dy; bx += dx; by += dy;
      b.quad([ax + dy, ay - dx, z], [bx + dy, by - dx, z], [bx - dy, by + dx, z], [ax - dy, ay + dx, z]);
    }
  });
}

export function farWall(b: Builder, x0: number, x1: number, y0: number, y1: number, wall: Surf, st: FacadeStyle, bays: number, floors: number, seed = 0) {
  const [bw, bh] = FACADE_BAY[st];
  b.with(facade(wall.tex, wall.color ?? 0xffffff, st, seed, { glow: wall.glow, wear: wall.wear }), () =>
    b.panel(x0, y0, x1, y1, 0, [[0, 0], [bays * bw, 0], [bays * bw, floors * bh], [0, floors * bh]]));
}

/** Stepped brick corbel table with dentils, topping out at y. */
export function corbel(b: Builder, path: P2[], y: number, wall: Surf, cap: Surf = STONE, p = 0.35, closed = true) {
  b.set(wall);
  if (b.lo) { b.with(cap, () => b.sweep(path, y - 0.6, [[0, 0], [p, 0.3], [p, 0.6], [-0.3, 0.6]], closed)); return; }
  const prof: P2[] = b.hi
    ? [[0, -1.0], [0.06, -1.0], [0.06, -0.85], [0.12, -0.85], [0.12, -0.5], [p * 0.6, -0.5], [p * 0.6, -0.38], [p * 0.8, -0.38], [p * 0.8, -0.25]]
    : [[0, -1.0], [0.1, -0.9], [0.12, -0.5], [p * 0.8, -0.4], [p * 0.8, -0.25]];
  b.sweep(path, y, prof, closed);
  b.set(cap);
  b.sweep(path, y, [[p * 0.8, -0.25], [p, -0.2], [p, 0], [-0.35, 0]], closed);
}

/** Dentil course under a corbel, in the wall frame. */
export function dentils(b: Builder, len: number, y: number, s: Surf, step = 0.6) {
  if (!b.hi) return;
  b.set(s);
  const n = Math.floor(len / step);
  for (let i = 0; i < n; i++) { const x = (i + 0.5) * (len / n); b.aabb(x - 0.1, y - 0.8, 0.1, x + 0.1, y - 0.5, 0.24, 'kt'); }
}

/** Crenellated parapet along a wall. */
export function crenels(b: Builder, len: number, y: number, wall: Surf, cap: Surf = STONE) {
  b.set(wall);
  b.aabb(0, y, -0.35, len, y + 0.55, 0, 'b');
  if (b.lo) return;
  b.set(cap); b.aabb(0, y + 0.55, -0.4, len, y + 0.65, 0.05, 'b');
  if (!b.hi) return;
  const n = Math.floor(len / 1.1), st = len / n;
  for (let i = 0; i < n; i++) {
    const x = (i + 0.5) * st;
    b.set(wall); b.aabb(x - 0.28, y + 0.65, -0.35, x + 0.28, y + 1.1, 0, 'bt');
    b.set(cap); b.aabb(x - 0.33, y + 1.1, -0.4, x + 0.33, y + 1.22, 0.05, '');
  }
}

export function quoins(b: Builder, len: number, y0: number, y1: number, s: Surf) {
  if (b.lo) return;
  b.set(s);
  if (!b.hi) { bar(b, 0, y0, 0.5, y1, 0.04); bar(b, len - 0.5, y0, len, y1, 0.04); return; }
  let i = 0;
  for (let y = y0; y < y1 - 0.3; y += 0.42, i++) {
    const w = i % 2 ? 0.4 : 0.7;
    b.aabb(-0.04, y, -0.04, w, y + 0.38, 0.05, 'kl'); b.aabb(len - w, y, -0.04, len + 0.04, y + 0.38, 0.05, 'kr');
  }
}

export function stringCourse(b: Builder, len: number, y: number, s: Surf, h = 0.22, p = 0.08) {
  if (b.lo) return;
  b.set(s);
  if (b.hi) b.aabb(0, y, 0, len, y + h, p, 'k'); else bar(b, 0, y, len, y + h, 0.06);
}

export interface Face { len: number; i: number; /** outward normal in the parent frame */ nx: number; nz: number; mx: number; mz: number; g: number; gMin: number; gMax: number; side: 'n' | 's' | 'e' | 'w' }

export interface BlockSpec {
  h: number; floors: number; wall: Surf; trim?: Surf; roof?: Surf;
  bay?: number; ww?: number; wh?: number; win?: Partial<Win>; topWin?: Partial<Win>;
  /** Ground floor height. */
  g0?: number;
  shop?: (f: Face) => Partial<Shop> | null;
  /** Height (relative to floor) hidden by a neighbour on this face. */
  hide?: (f: Face) => number;
  cheap?: (f: Face) => boolean;
  far?: FacadeStyle; seed?: number;
  top?: 'corbel' | 'crenel' | 'cornice' | 'none' | 'parapet';
  quoin?: boolean; courses?: boolean; piers?: boolean;
  /** Ground level outside a point in the parent frame. */
  ground: (x: number, z: number) => number;
  bottom: number;
  /** Skip windows on a face. */
  blank?: (f: Face) => boolean;
  extra?: (f: Face) => void;
  lowerShops?: boolean;
  noCollide?: boolean;
}

/** Plain brick wall in the wall frame with rising damp, runoff under the top edge and patched repairs. */
export function agedWall(b: Builder, x0: number, y0: number, x1: number, y1: number, wall: Surf, ground = y0, seed = 1) {
  b.set(wall);
  if (b.lo || y1 - y0 < 1.5) { b.panel(x0, y0, x1, y1); return; }
  const r = rng(seed * 131 + Math.round(x1 * 7));
  const g = Math.max(y0, Math.min(ground, y1 - 1.5));
  const ys = [y0, g, g + Math.min(2.2, (y1 - g) * 0.4), Math.max(g + Math.min(2.2, (y1 - g) * 0.4), y1 - 2.5), y1];
  const aos = [0.55, 0.6, 1, 1, 0.72];
  const n = Math.max(1, Math.round((x1 - x0) / 3));
  for (let i = 0; i < n; i++) {
    const a = x0 + (x1 - x0) * i / n, c = x0 + (x1 - x0) * (i + 1) / n;
    for (let k = 0; k < 4; k++) if (ys[k + 1] - ys[k] > 0.01) b.quad([a, ys[k], 0], [c, ys[k], 0], [c, ys[k + 1], 0], [a, ys[k + 1], 0], undefined, [aos[k], aos[k], aos[k + 1], aos[k + 1]]);
  }
  if (!b.hi || wall.tex !== 'brick') return;
  const W = x1 - x0, H = y1 - g, base = wall.color ?? 0xffffff;
  // repointed and infilled patches, snapped to brick courses
  const patches = Math.min(8, Math.floor(W * H / 25));
  for (let i = 0; i < patches; i++) {
    const pw = 0.8 + r() * 2.4, ph = 0.4 + r() * 1.8;
    if (pw > W - 0.4 || ph > H - 0.4) continue;
    const px = x0 + 0.2 + r() * (W - pw - 0.4), py = Math.round((g + 0.2 + r() * (H - ph - 0.4)) / 0.08) * 0.08;
    b.set({ ...wall, color: r() < 0.5 ? shade(base, 0.8) : shade(base, 1.12) });
    b.panel(px, py, px + pw, py + ph * 0.6, 0.008); b.panel(px + pw * 0.15, py + ph * 0.6, px + pw * 0.8, py + ph, 0.008);
  }
}

/** Rectangular or polygonal masonry block whose floor is y=0 in the current frame. */
export function masonry(b: Builder, p: P2[], s: BlockSpec) {
  const trim = s.trim ?? STONE, wall = s.wall;
  const g0 = s.g0 ?? Math.min(4.4, s.h);
  const upper = s.floors - 1, fh = upper > 0 ? (s.h - g0) / upper : 0;
  const bay = s.bay ?? 3.6;
  b.walls(p, 0, (len, i, a, c) => {
    const dx = (c[0] - a[0]) / len, dz = (c[1] - a[1]) / len, nx = -dz, nz = dx;
    const mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2;
    const gs = [0.1, 0.5, 0.9].map((t) => s.ground(a[0] + dx * len * t + nx * 1.5, a[1] + dz * len * t + nz * 1.5));
    const side = Math.abs(nx) > Math.abs(nz) ? (nx > 0 ? 'e' : 'w') : nz > 0 ? 's' : 'n';
    const f: Face = { len, i, nx, nz, mx, mz, g: gs[1], gMin: Math.min(...gs), gMax: Math.max(...gs), side };
    const hide = s.hide?.(f) ?? -99;
    if (hide >= s.h) { b.set(wall); b.panel(0, s.bottom, len, s.h); return; }
    const n = Math.floor((len - 0.8) / bay);
    const margin = Math.min(0.8, len * 0.1);
    const blank = n < 1 || s.blank?.(f);
    const cheap = s.cheap?.(f) ?? false;
    const wo: Win = { wall, trim, arch: 0.35, ring: { ...wall, color: shade(wall.color ?? 0xffffff, 0.82) }, cheap, ...s.win };
    const ww = s.ww ?? Math.min(1.5, bay * 0.42), wh = Math.min(s.wh ?? fh * 0.6, fh - 0.9);
    const shop = !blank && hide < 1 ? s.shop?.(f) ?? null : null;

    // below floor
    let low = 0;
    if (!blank && f.gMax < -3.4 && hide < -3) {
      const nl = Math.min(2, Math.floor(-f.gMax / 3.6));
      const lh = Math.min(4.2, -f.gMax / nl);
      low = -nl * lh;
      if (b.lo) farWall(b, 0, len, low, 0, wall, s.far ?? 'arched', n, nl, s.seed);
      else {
        b.set(wall); b.panel(0, low, margin, 0); b.panel(len - margin, low, len, 0);
        for (let k = 0; k < nl; k++) {
          const y = low + k * lh;
          if (k === 0 && s.lowerShops) shopRow(b, margin, len - margin, y, y + lh, Math.max(1, Math.round((len - 2 * margin) / 5)), { wall, seed: (s.seed ?? 0) + i, trim });
          else winRow(b, margin, len - margin, y, y + lh, n, ww, y + 0.9, y + lh - 0.6, wo);
        }
      }
    }
    if (f.gMin < low - 0.8 && low === 0) agedWall(b, 0, s.bottom, len, low, wall, f.gMin, (s.seed ?? 0) + i);
    else { b.set({ ...CONC, color: 0x6e6a64 }); b.panel(0, s.bottom, len, low); }
    if (!b.lo && hide < 0) { b.set({ ...CONC, color: 0x77736c }); b.aabb(0, Math.max(s.bottom, f.gMin - 0.5), 0, len, low + 0.02, 0.08, 'kb'); }

    if (blank) agedWall(b, 0, 0, len, s.h, wall, Math.max(0, f.gMin), (s.seed ?? 0) + i + 50);
    else if (b.lo) {
      if (shop) farWall(b, 0, len, 0, g0, wall, 'shop', Math.max(1, Math.round(len / 5)), 1, s.seed);
      else farWall(b, 0, len, 0, g0, wall, s.far ?? 'arched', n, 1, s.seed);
      if (upper > 0) farWall(b, 0, len, g0, s.h, wall, s.far ?? 'arched', n, upper, (s.seed ?? 0) + 3);
    } else {
      b.set(wall); b.panel(0, 0, margin, s.h); b.panel(len - margin, 0, len, s.h);
      if (hide >= g0 - 0.5) b.panel(margin, 0, len - margin, g0);
      else if (shop) shopRow(b, margin, len - margin, 0, g0, Math.max(1, Math.round((len - 2 * margin) / 5.2)), { wall, trim, seed: (s.seed ?? 0) * 13 + i, ...shop });
      else winRow(b, margin, len - margin, 0, g0, n, ww, 0.9, Math.min(g0 - 0.6, 0.9 + Math.max(wh, 2.2)), wo);
      for (let k = 0; k < upper; k++) {
        const y = g0 + k * fh;
        if (hide > y + 1) { b.set(wall); b.panel(margin, y, len - margin, y + fh); continue; }
        const o = k === upper - 1 && s.topWin ? { ...wo, ...s.topWin } : wo;
        const sy = y + Math.min(0.9, (fh - wh) * 0.45);
        winRow(b, margin, len - margin, y, y + fh, n, ww, sy, sy + wh, o);
      }
      if (s.courses !== false) for (let k = 0; k < upper; k++) if (k === 0 || k === upper - 1) stringCourse(b, len, g0 + k * fh - 0.1, trim);
      if (s.piers && b.hi && upper > 0) {
        const bw = (len - 2 * margin) / n;
        b.set(wall);
        for (let k = 0; k <= n; k += 2) { const x = Math.max(0.3, Math.min(len - 0.3, margin + k * bw)); b.aabb(x - 0.3, Math.max(g0, hide), 0, x + 0.3, s.h - 1, 0.14, 'k'); }
      }
      if (s.quoin) quoins(b, len, Math.max(0, hide), s.h - 1, trim);
    }
    const top = s.top ?? 'corbel';
    if (top === 'corbel' || top === 'crenel') { if (!cheap) dentils(b, len, s.h, wall); }
    if (top === 'crenel') crenels(b, len, s.h, wall, trim);
    else if (top === 'corbel' || top === 'cornice' || top === 'parapet') {
      b.set(wall); b.aabb(0, s.h, -0.3, len, s.h + 0.7, 0, 'b');
      if (!b.lo) { b.set(trim); b.aabb(-0.04, s.h + 0.7, -0.36, len + 0.04, s.h + 0.82, 0.06, 'b'); }
    }
    s.extra?.(f);
  });
  const top = s.top ?? 'corbel';
  if (top === 'corbel' || top === 'crenel') corbel(b, p, s.h, wall, trim);
  else if (top === 'cornice') { b.set(trim); b.sweep(p, s.h - 0.8, cornice(0.5, 0.8, b.lod)); }
  b.set(s.roof ?? TAR); b.cap(p, s.h);
  if (!s.noCollide) b.solidPoly(p, s.bottom, s.h);
}

/** Pitched roof slab: u along the eave, v up the slope, so tile channels run downhill. */
export function slope(b: Builder, a: V3, c: V3, d: V3, e: V3) {
  const L = Math.hypot(c[0] - a[0], c[2] - a[2]);
  const ux = (c[0] - a[0]) / L, uz = (c[2] - a[2]) / L;
  const uv = (p: V3): P2 => {
    const along = (p[0] - a[0]) * ux + (p[2] - a[2]) * uz;
    const across = Math.hypot((p[0] - a[0]) * -uz + (p[2] - a[2]) * ux, p[1] - a[1]);
    return [along, across];
  };
  if (Math.hypot(d[0] - e[0], d[2] - e[2]) < 1e-3) b.face(a, c, d, [uv(a), uv(c), uv(d)]);
  else b.quad(a, c, d, e, [uv(a), uv(c), uv(d), uv(e)]);
}

/** Hipped or mansard roof over a rectangle. */
export function hip(b: Builder, cx: number, y: number, cz: number, w: number, d: number, h: number, s: Surf, inset = Math.min(w, d) / 2, deck?: Surf) {
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2;
  const ix = Math.min(inset, w / 2), iz = Math.min(inset, d / 2), t = y + h;
  const B: V3[] = [[x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]];
  const T: V3[] = [[x0 + ix, t, z1 - iz], [x1 - ix, t, z1 - iz], [x1 - ix, t, z0 + iz], [x0 + ix, t, z0 + iz]];
  b.set(s);
  for (let i = 0; i < 4; i++) slope(b, B[i], B[(i + 1) % 4], T[(i + 1) % 4], T[i]);
  if (w - 2 * ix > 0.01 && d - 2 * iz > 0.01) { b.set(deck ?? s); b.floor(x0 + ix, z0 + iz, x1 - ix, z1 - iz, t); }
  if (!b.lo) {
    b.set(S('wood', 0x5a4a3e, { ao: 0.5, glow: 0 })); b.quad(B[3], B[2], B[1], B[0]);
    b.set(s.tex === 'clay' ? S('concrete', 0x7a4a38, { glow: 0, wear: 0.7 }) : S('metal', 0x55585c, { glow: 0 }));
    if (b.hi) for (let i = 0; i < 4; i++) { b.tube(B[i], T[i], 0.13, 6); if (s.tex === 'clay') b.tube(T[i], T[(i + 1) % 4], 0.12, 6); }
  }
}

/** Gable roof with ridge along x. */
export function gableX(b: Builder, cx: number, y: number, cz: number, w: number, d: number, h: number, roof: Surf, wall: Surf, over = 0.3) {
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, k = h / (d / 2), e = y - over * k;
  b.set(roof);
  slope(b, [x0 - over, e, z1 + over], [x1 + over, e, z1 + over], [x1 + over, y + h, cz], [x0 - over, y + h, cz]);
  slope(b, [x1 + over, e, z0 - over], [x0 - over, e, z0 - over], [x0 - over, y + h, cz], [x1 + over, y + h, cz]);
  if (!b.lo) {
    b.set({ ...roof, ao: 0.5 });
    b.quad([x1 + over, e - 0.05, z1 + over], [x0 - over, e - 0.05, z1 + over], [x0 - over, y + h - 0.05, cz], [x1 + over, y + h - 0.05, cz]);
    b.quad([x0 - over, e - 0.05, z0 - over], [x1 + over, e - 0.05, z0 - over], [x1 + over, y + h - 0.05, cz], [x0 - over, y + h - 0.05, cz]);
  }
  b.set(wall);
  b.face([x1, y, z1], [x1, y, z0], [x1, y + h, cz]);
  b.face([x0, y, z0], [x0, y, z1], [x0, y + h, cz]);
}

/** Collider for a gable with ridge along x. */
export function gableColX(b: Builder, cx: number, cz: number, w: number, d: number, y0: number, y: number, h: number) {
  b.solid(cx, cz, d, w, y0, y + h, { rot: Math.PI / 2, gable: h / (d / 2) });
}

/** Serif "Ghirardelli" lettering centred on cx, fitted to width W and height H. */
export function wordmark(b: Builder, cx: number, y: number, z: number, W: number, H: number, depth: number, face: Surf, side: Surf, back: Surf = side) {
  const word = 'Ghirardelli';
  let total = 0; for (const ch of word) total += GLYPHS[ch].a;
  const sx = W / total, sy = H / 1000;
  let ox = cx - W / 2;
  const lod = Math.min(2, b.lod);
  for (const ch of word) {
    const g = GLYPHS[ch];
    for (const sh of g.l[lod]) {
      const rings = sh.map((r) => { const o: P2[] = []; for (let i = 0; i < r.length; i += 2) o.push([ox + r[i] * sx, y + r[i + 1] * sy]); return o; });
      const holes = rings.slice(1);
      b.set(face); b.extrude(rings[0], z + depth, z + depth, { holes, sides: false });
      b.set(back); b.extrude(rings[0], z, z, { holes, sides: false, front: false, back: true });
      if (lod < 2 && depth > 0) { b.set(side); b.extrude(rings[0], z, z + depth, { holes, front: false }); }
    }
    ox += g.a * sx;
  }
}

/** Ghirardelli's caged-globe lamp post. */
export function globeLamp(b: Builder, x: number, y: number, z: number, real = 0, banner = 0) {
  const h = 4.2;
  if (!b.lo) {
    b.set(STEEL);
    b.lathe(x, y, z, [[0.2, 0], [0.17, 0.5], [0.09, 0.7], [0.07, h], [0.14, h + 0.1]], b.q(8, 5, 4));
    b.set(lamp(0xfff0dc, 0.7));
    b.sphere(x, y + h + 0.4, z, 0.26, b.q(10, 6, 4));
    if (b.hi) {
      b.set(STEEL);
      for (let i = 0; i < 3; i++) {
        const a = (i / 3) * Math.PI, ca = Math.cos(a), sa = Math.sin(a);
        for (const sg of [-1, 1]) {
          const P = (t: number): V3 => { const r = 0.32 * Math.sin(t) * sg; return [x + ca * r, y + h + 0.4 - 0.36 * Math.cos(t), z + sa * r]; };
          for (let k = 0; k < 3; k++) b.beam(P(0.3 + k * 0.87), P(0.3 + (k + 1) * 0.87), 0.03);
        }
      }
      b.cyl(x, y + h + 0.74, z, 0.06, 0.25, 6, 0.01);
      if (banner) {
        b.beam([x, y + 3.6, z], [x + 0.75, y + 3.6, z], 0.03);
        b.set(S('paint', banner, { rough: 0.9 }));
        b.aabb(x + 0.15, y + 2.0, z - 0.01, x + 0.7, y + 3.58, z + 0.01, '');
        b.set(S('paint', 0xd8d0c0));
        b.aabb(x + 0.3, y + 2.4, z - 0.015, x + 0.55, y + 3.2, z + 0.015, '');
      }
    }
  }
  b.light(x, y + h + 0.45, z, 0xffdcb0, { intensity: real, range: 22, glare: 0.8 });
}

export function pot(b: Builder, x: number, y: number, z: number, r = 0.6) {
  if (b.lo) return;
  b.set(S('concrete', 0xb8b2a8, { wear: 0.4 }));
  b.lathe(x, y, z, [[r * 0.7, 0], [r, r * 1.1], [r * 1.04, r * 1.2], [r * 0.9, r * 1.2], [r * 0.88, r * 1.05]], b.q(12, 7, 5));
  b.set(SOIL); b.lathe(x, y + r * 1.05, z, [[r * 0.88, 0], [r * 0.5, 0.06], [0.01, 0.08]], b.q(12, 7, 5));
}

/** Raised planter bed; planting is left to the nature module. */
export function bed(b: Builder, x0: number, z0: number, x1: number, z1: number, y: number, h = 0.6, wall: Surf = CONC) {
  b.solid((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, y - 1, y + h);
  b.set(wall); b.aabb(x0, y - 0.5, z0, x1, y + h, z1, 'bt');
  b.set(SOIL); b.floor(x0, z0, x1, z1, y + h - 0.05);
  if (b.lo) return;
  b.set({ ...CONC, color: 0xb0aa9e });
  b.sweep(box2(x0, z0, x1, z1), y + h - 0.1, [[0, 0], [0.06, 0], [0.06, 0.14], [-0.25, 0.14], [-0.25, 0]]);
}

export function bench(b: Builder, x: number, y: number, z: number, rot: number) {
  if (!b.hi) return;
  b.at(x, y, z, rot, () => {
    b.set(S('wood', 0x7a3a2c));
    for (let i = 0; i < 3; i++) b.aabb(-0.9, 0.42, -0.22 + i * 0.16, 0.9, 0.47, -0.1 + i * 0.16, '');
    for (let i = 0; i < 3; i++) b.aabb(-0.9, 0.58 + i * 0.14, -0.28, 0.9, 0.69 + i * 0.14, -0.24, '');
    b.set(STEEL);
    for (const s of [-0.75, 0.75]) { b.box(s, 0, 0, 0.06, 0.42, 0.45); b.box(s, 0.42, -0.3, 0.06, 0.55, 0.05); }
  });
}

export function cafeTable(b: Builder, x: number, y: number, z: number, col: number) {
  if (b.lo) return;
  b.set(STEEL); b.cyl(x, y, z, 0.04, 2.5, 5, 0.04, false);
  if (b.hi) {
    b.cyl(x, y + 0.72, z, 0.45, 0.04, 10, 0.45, true, true);
    for (let i = 0; i < 3; i++) b.at(x, y, z, i * 2.1, () => { b.box(0, 0.42, 0.75, 0.4, 0.04, 0.4, ''); b.box(0, 0.46, 0.95, 0.4, 0.4, 0.03, ''); b.box(0, 0, 0.75, 0.05, 0.42, 0.05); });
  }
  b.set(S('paint', col, { rough: 0.9 }));
  b.lathe(x, y + 2.1, z, [[1.4, 0], [1.4, 0.12], [0.05, 0.6]], 8, { flat: true });
  b.set(S('paint', col, { rough: 0.9, ao: 0.6 }));
  b.lathe(x, y + 2.22, z, [[1.4, 0], [0.05, 0.47]], 8, { flat: true, inside: true });
}

export function rail(b: Builder, pts: V3[], h = 1.05) {
  if (b.lo) return;
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], c = pts[i + 1], l = Math.hypot(c[0] - a[0], c[2] - a[2]);
    if (l < 0.01) continue;
    b.set(STEEL); b.beam([a[0], a[1] + h, a[2]], [c[0], c[1] + h, c[2]], 0.06);
    if (b.hi) { const n = Math.ceil(l / 3); for (let k = i ? 1 : 0; k <= n; k++) { const t = k / n; b.box(a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t, 0.05, h, 0.05, 'bt'); } }
    b.set({ ...STEEL, kind: 'cutout', aux: CUT.bars });
    b.quad(a, c, [c[0], c[1] + h, c[2]], [a[0], a[1] + h, a[2]], [[0, 0], [l, 0], [l, h], [0, h]]);
  }
}

/** String of festoon lights between two points. */
export function festoon(b: Builder, a: V3, c: V3, sag = 1) {
  if (b.lo) return;
  const L = Math.hypot(c[0] - a[0], c[2] - a[2]), n = Math.max(4, Math.round(L / 1.2));
  const P = (t: number): V3 => [a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t - sag * 4 * t * (1 - t), a[2] + (c[2] - a[2]) * t];
  b.set(STEEL);
  for (let i = 0; i < 6; i++) b.beam(P(i / 6), P((i + 1) / 6), 0.02);
  b.set(lamp(0xffc880, 0.9));
  for (let i = 1; i < n; i += b.hi ? 1 : 2) { const p = P(i / n); b.box(p[0], p[1] - 0.14, p[2], 0.1, 0.12, 0.1, 't'); }
}
