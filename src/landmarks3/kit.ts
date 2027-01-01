// Reusable architectural parts. Wall parts are built in a wall frame: x along the wall, y up, +z outward, wall plane at z = 0.
import { type Builder, type Surf, type P2, type V3, CUT, FACADE, type FacadeStyle, archPts, rect, offsetPoly, area } from './builder';
import { decalUV, type Decal } from './materials';

export const S = (tex: Surf['tex'], color: number, o: Partial<Surf> = {}): Surf => ({ tex, color, ...o });
export const shade = (c: number, k: number) => {
  const f = (v: number) => Math.max(0, Math.min(255, Math.round(v * k)));
  return (f((c >> 16) & 255) << 16) | (f((c >> 8) & 255) << 8) | f(c & 255);
};
export const mixc = (a: number, b: number, t: number) => {
  const f = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t) << s;
  return f(16) | f(8) | f(0);
};
export const facade = (tex: Surf['tex'], color: number, style: FacadeStyle, seed = 0, o: Partial<Surf> = {}): Surf => ({ tex, color, kind: 'facade', aux: FACADE[style] + ((seed & 15) << 4), ...o });
export const FACADE_BAY: Record<FacadeStyle, [number, number]> = { punched: [3.6, 4], tall: [4.5, 7], arched: [4, 5], ribbon: [3, 3.8], house: [3.2, 3.2], arcade: [7, 9], industrial: [5, 5], shop: [5, 4.5] };
export const metal = (color: number, m = 1, rough = 0.35, o: Partial<Surf> = {}): Surf => ({ kind: 'shiny', tex: 'metal', color, aux: m * 255, rough, ...o });
export const lamp = (color: number, i = 1, mode = 0): Surf => ({ kind: 'lamp', color, glow: i, aux: mode });
export const GOLD = metal(0xd8a848, 1, 0.3, { wear: 0.1 });
export const IRON = S('metal', 0x2a2c2e, { rough: 0.5 });

/** Window pane. style 0 home, 1 civic, 2 office, 3 shop. */
export function pane(b: Builder, x0: number, y0: number, x1: number, y1: number, z = 0, style = 0, ao = 0.8) {
  b.with({ kind: 'window', aux: (style << 6) | Math.floor(b.rand() * 64), ao }, () => b.panel(x0, y0, x1, y1, z, 'unit'));
}

export interface WinOpts { depth?: number; frame?: Surf; trim?: Surf; cols?: number; rows?: number; style?: number; sill?: boolean; head?: 'flat' | 'pediment' | 'cornice' | 'none'; arch?: boolean; fw?: number; wall?: Surf; transom?: number }

/** Recessed window occupying x0..x1, y0..y1 in a wall whose face is at z=0. The caller leaves a hole (see holedWall). */
export function windowIn(b: Builder, x0: number, y0: number, x1: number, y1: number, o: WinOpts = {}) {
  const d = o.depth ?? 0.25, fw = o.fw ?? 0.07, w = x1 - x0, h = y1 - y0;
  const frame = o.frame ?? S('paint', 0xd8d4c8), trim = o.trim ?? frame;
  if (b.lo) { pane(b, x0, y0, x1, y1, 0.03, o.style); return; }
  const reveal = o.wall;
  const rv = () => {
    b.quad([x0, y0, 0], [x0, y0, -d], [x0, y1, -d], [x0, y1, 0], undefined, [0.9, 0.6, 0.5, 0.8]);
    b.quad([x1, y0, -d], [x1, y0, 0], [x1, y1, 0], [x1, y1, -d], undefined, [0.6, 0.9, 0.8, 0.5]);
    b.quad([x0, y1, 0], [x0, y1, -d], [x1, y1, -d], [x1, y1, 0], undefined, [0.7, 0.45, 0.45, 0.7]);
    b.quad([x0, y0, -d], [x0, y0, 0], [x1, y0, 0], [x1, y0, -d], undefined, [0.7, 1, 1, 0.7]);
  };
  if (reveal) b.with(reveal, rv); else rv();
  pane(b, x0, y0, x1, y1, -d, o.style, 0.75);
  if (o.arch) {
    const r = w / 2, ys = y1 - r, seg = b.q(8, 5, 3);
    const spandrel = (side: number) => {
      const cx = x0 + r, pts: P2[] = [];
      for (let i = 0; i <= seg / 2; i++) { const a = (i / (seg / 2)) * Math.PI / 2; pts.push([cx + side * Math.cos(a) * r, ys + Math.sin(a) * r]); }
      pts.push([cx + side * r, y1]);
      b.extrude(pts, -d, 0);
    };
    if (reveal) b.with(reveal, () => { spandrel(1); spandrel(-1); }); else { spandrel(1); spandrel(-1); }
  }
  b.with(frame, () => {
    const z = -d;
    if (b.hi) {
      b.aabb(x0, y0, z, x1, y0 + fw, z + 0.06, 'kb'); b.aabb(x0, y1 - fw, z, x1, y1, z + 0.06, 'kt');
      b.aabb(x0, y0, z, x0 + fw, y1, z + 0.06, 'kl'); b.aabb(x1 - fw, y0, z, x1, y1, z + 0.06, 'kr');
      const cols = o.cols ?? 1, rows = o.rows ?? 2;
      for (let i = 1; i < cols; i++) { const x = x0 + w * i / cols; b.aabb(x - fw * 0.4, y0, z, x + fw * 0.4, y1, z + 0.05, 'kbt'); }
      for (let j = 1; j < rows; j++) { const y = y0 + h * j / rows; b.aabb(x0, y - fw * 0.4, z, x1, y + fw * 0.4, z + 0.05, 'klr'); }
    } else if ((o.rows ?? 2) > 1) b.panel(x0, y0 + h / 2 - fw / 2, x1, y0 + h / 2 + fw / 2, z + 0.03);
  });
  b.with(trim, () => {
    if (o.sill !== false) b.aabb(x0 - 0.1, y0 - 0.12, -0.02, x1 + 0.1, y0, 0.1, 'k');
    const head = o.head ?? 'none';
    if (head === 'flat') b.aabb(x0 - 0.12, y1, 0, x1 + 0.12, y1 + 0.25, 0.08, 'k');
    else if (head === 'cornice') { b.aabb(x0 - 0.12, y1, 0, x1 + 0.12, y1 + 0.22, 0.08, 'k'); b.aabb(x0 - 0.2, y1 + 0.22, 0, x1 + 0.2, y1 + 0.32, 0.2, 'k'); }
    else if (head === 'pediment') {
      b.aabb(x0 - 0.15, y1 + 0.05, 0, x1 + 0.15, y1 + 0.2, 0.18, 'k');
      b.extrude([[x0 - 0.18, y1 + 0.2], [x1 + 0.18, y1 + 0.2], [(x0 + x1) / 2, y1 + 0.2 + w * 0.3]], 0, 0.18);
    }
  });
}

/** Casing around an opening on the wall face. */
export function casing(b: Builder, x0: number, y0: number, x1: number, y1: number, w = 0.12, d = 0.05) {
  b.aabb(x0 - w, y0, 0, x0, y1, d, 'k'); b.aabb(x1, y0, 0, x1 + w, y1, d, 'k');
  b.aabb(x0 - w, y1, 0, x1 + w, y1 + w, d, 'k'); b.aabb(x0 - w, y0 - w, 0, x1 + w, y0, d, 'k');
}

export type Hole = [number, number, number, number];
/** Wall face x0..x1, y0..y1 at z with rectangular holes. At LOD 2 the wall is solid. */
export function holedWall(b: Builder, x0: number, y0: number, x1: number, y1: number, holes: Hole[], z = 0, aoTop = 1) {
  if (b.lo || !holes.length) { b.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], undefined, [1, 1, aoTop, aoTop]); return; }
  const ys = [...new Set([y0, y1, ...holes.flatMap((h) => [Math.max(y0, h[1]), Math.min(y1, h[3])])])].sort((a, c) => a - c);
  const ao = (y: number) => 1 + (aoTop - 1) * Math.max(0, (y - y0) / (y1 - y0) * 3 - 2);
  for (let j = 0; j < ys.length - 1; j++) {
    const ya = ys[j], yb = ys[j + 1], ym = (ya + yb) / 2;
    const row = holes.filter((h) => h[1] < ym && h[3] > ym).sort((a, c) => a[0] - c[0]);
    let x = x0;
    const seg = (a: number, c: number) => { if (c - a > 1e-3) b.quad([a, ya, z], [c, ya, z], [c, yb, z], [a, yb, z], undefined, [ao(ya), ao(ya), ao(yb), ao(yb)]); };
    for (const h of row) { seg(x, h[0]); x = Math.max(x, h[2]); }
    seg(x, x1);
  }
}

/** A full storey-grid facade with real recessed windows near, shader windows far. */
export function gridFacade(b: Builder, len: number, y0: number, floors: number, fh: number, bay: number, ww: number, wh: number, wall: Surf, o: WinOpts & { sillH?: number; far?: FacadeStyle; margin?: number; seed?: number } = {}) {
  const margin = o.margin ?? 0.6;
  const n = Math.floor((len - margin * 2) / bay);
  b.set(wall);
  if (n < 1) { b.panel(0, y0, len, y0 + floors * fh); return; }
  if (b.lo) {
    const st = o.far ?? 'punched', [bw, bh] = FACADE_BAY[st];
    b.with(facade(wall.tex, wall.color ?? 0xffffff, st, o.seed ?? 0, { glow: wall.glow, wear: wall.wear }), () => b.panel(0, y0, len, y0 + floors * fh, 0, [[0, 0], [n * bw, 0], [n * bw, floors * bh], [0, floors * bh]]));
    return;
  }
  const off = (len - n * bay) / 2, sh = o.sillH ?? (fh - wh) * 0.45;
  const holes: Hole[] = [];
  for (let f = 0; f < floors; f++) for (let i = 0; i < n; i++) { const cx = off + (i + 0.5) * bay, y = y0 + f * fh + sh; holes.push([cx - ww / 2, y, cx + ww / 2, y + wh]); }
  holedWall(b, 0, y0, len, y0 + floors * fh, holes);
  for (const h of holes) windowIn(b, h[0], h[1], h[2], h[3], { wall, ...o });
  b.set(wall);
}

/** Classical cornice profile of projection p and height h. */
export function cornice(p: number, h: number, lod = 0): P2[] {
  if (lod >= 2) return [[0, 0], [p, h * 0.6], [p, h], [0, h]];
  if (lod === 1) return [[0, 0], [p * 0.3, h * 0.1], [p * 0.4, h * 0.45], [p * 0.9, h * 0.6], [p, h], [0, h]];
  return [[0, 0], [p * 0.15, 0], [p * 0.2, h * 0.12], [p * 0.28, h * 0.15], [p * 0.3, h * 0.35], [p * 0.45, h * 0.45], [p * 0.85, h * 0.55], [p * 0.88, h * 0.78], [p, h * 0.9], [p, h], [-0.05, h]];
}
export function band(p: number, h: number): P2[] { return [[0, 0], [p, h * 0.15], [p, h * 0.85], [0, h]]; }

/** Cornice along a straight wall in the wall frame. */
export function ledge(b: Builder, x0: number, x1: number, y: number, p: number, h: number, z = 0) {
  b.sweep([[x0, z], [x1, z]], y, cornice(p, h, b.lod), false);
}

/** Classical column. order: 0 tuscan, 1 doric, 2 corinthian. */
export function column(b: Builder, x: number, y: number, z: number, r: number, h: number, o: { order?: number; cap?: Surf; shaft?: Surf; fluted?: boolean } = {}) {
  const seg = b.q(16, 10, 6), order = o.order ?? 1;
  const capH = order === 2 ? r * 2.3 : r * 0.9, baseH = r * 0.8;
  const shaftH = h - capH - baseH;
  if (b.lo) { b.cyl(x, y, z, r, h, seg, r * 0.85, false); return; }
  const capS = () => {
    b.box(x, y, z, r * 2.7, baseH * 0.45, r * 2.7);
    b.lathe(x, y + baseH * 0.45, z, [[r * 1.3, 0], [r * 1.32, baseH * 0.15], [r * 1.15, baseH * 0.3], [r * 1.12, baseH * 0.42], [r, baseH * 0.55]], seg);
    const yc = y + baseH + shaftH;
    if (order === 2) {
      b.lathe(x, yc, z, [[r * 0.86, 0], [r * 0.95, capH * 0.05], [r * 0.9, capH * 0.1], [r * 1.05, capH * 0.5], [r * 1.35, capH * 0.82]], seg, { flutes: b.hi ? 8 : 0, depth: 0.18 });
      if (b.hi) for (let i = 0; i < 8; i++) {
        const a = i / 8 * Math.PI * 2;
        b.at(x + Math.cos(a) * r * 0.95, yc + capH * (i % 2 ? 0.1 : 0.35), z + Math.sin(a) * r * 0.95, -a + Math.PI / 2, () => b.taper(0, 0, 0, r * 0.5, r * 0.15, r * 0.6, r * 0.3, capH * 0.35, 0, r * 0.2));
      }
      b.taper(x, yc + capH * 0.8, z, r * 2.5, r * 2.5, r * 3, r * 3, capH * 0.2);
    } else {
      b.lathe(x, yc, z, [[r * 0.86, 0], [r * 0.95, capH * 0.08], [r * 0.88, capH * 0.15], [r * 0.9, capH * 0.3], [r * 1.25, capH * 0.62]], seg);
      b.box(x, yc + capH * 0.6, z, r * 2.6, capH * 0.4, r * 2.6, '');
    }
  };
  if (o.cap) b.with(o.cap, capS); else capS();
  const sh = () => b.lathe(x, y + baseH, z, [[r, 0], [r * 0.98, shaftH * 0.35], [r * 0.86, shaftH]], seg, { smooth: true, flutes: o.fluted && b.hi ? 16 : 0, depth: 0.07 });
  if (o.shaft) b.with(o.shaft, sh); else sh();
}

/** Balustrade from x0 to x1 on the line z. */
export function balustrade(b: Builder, x0: number, x1: number, y: number, z: number, h = 1, s: Surf = S('plaster', 0xcfc8b8), post = 4) {
  b.with(s, () => {
    b.aabb(x0, y + h - 0.14, z - 0.16, x1, y + h, z + 0.16, '');
    if (b.lo) { b.aabb(x0, y, z - 0.08, x1, y + h - 0.14, z + 0.08); return; }
    b.aabb(x0, y, z - 0.14, x1, y + 0.12, z + 0.14);
    const n = Math.max(1, Math.round((x1 - x0) / post));
    for (let i = 0; i <= n; i++) { const x = x0 + (x1 - x0) * i / n; b.box(x, y, z, 0.36, h, 0.36); }
  });
  if (!b.lo) b.with({ ...s, kind: 'cutout', aux: CUT.baluster }, () => b.panel(x0, y + 0.1, x1, y + h - 0.12, z, [[0, 0.1], [x1 - x0, 0.1], [x1 - x0, 0.88], [0, 0.88]]));
}

/** Metal railing along a 3D polyline. */
export function railing(b: Builder, pts: V3[], h = 1.05, s: Surf = IRON, style: number = CUT.bars) {
  for (let i = 0; i < pts.length - 1; i++) {
    const a = pts[i], c = pts[i + 1], l = Math.hypot(c[0] - a[0], c[2] - a[2]);
    if (l < 0.01) continue;
    b.with(s, () => { b.beam([a[0], a[1] + h, a[2]], [c[0], c[1] + h, c[2]], 0.06); if (b.hi) { const n = Math.ceil(l / 2); for (let k = 0; k <= n; k++) { const t = k / n; b.box(a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t, a[2] + (c[2] - a[2]) * t, 0.05, h, 0.05); } } });
    if (!b.lo) b.with({ ...s, kind: 'cutout', aux: style }, () => b.quad(a, c, [c[0], c[1] + h, c[2]], [a[0], a[1] + h, a[2]], [[0, 0], [l, 0], [l, h], [0, h]]));
  }
}

/** Straight stair in the wall frame descending toward +z from (y=top at z=0). Adds a ramp collider. */
export function stairs(b: Builder, x0: number, x1: number, top: number, bottom: number, z0 = 0, run = 0.3, rise = 0.17, solidTo = bottom - 1) {
  const H = top - bottom; if (H <= 0.01) return z0;
  const n = Math.max(1, Math.round(H / rise)), r = H / n, L = n * run;
  if (b.lo) b.quad([x0, bottom, z0 + L], [x1, bottom, z0 + L], [x1, top, z0], [x0, top, z0]);
  else for (let i = 0; i < n; i++) b.aabb(x0, solidTo, z0 + i * run, x1, top - (i + 1) * r + r * 0.5, z0 + (i + 1) * run, 'bk');
  if (b.lo) { b.face([x0, bottom, z0], [x0, bottom, z0 + L], [x0, top, z0]); b.face([x1, bottom, z0 + L], [x1, bottom, z0], [x1, top, z0]); }
  b.solid((x0 + x1) / 2, z0 + L / 2, x1 - x0, L, solidTo, (top + bottom) / 2, { sz: -H / L });
  return z0 + L;
}

/** Gable roof over w (x) by d (z), ridge along z, eaves at y. */
export function gableRoof(b: Builder, cx: number, y: number, cz: number, w: number, d: number, h: number, roof: Surf, wall: Surf, over = 0.3, o: { front?: boolean; back?: boolean; thick?: number; trim?: Surf } = {}) {
  const x0 = cx - w / 2, x1 = cx + w / 2, z0 = cz - d / 2, z1 = cz + d / 2, k = h / (w / 2), t = o.thick ?? 0.15;
  const ex = over, ey = y - over * k, za = z0 - over, zb = z1 + over;
  b.with(roof, () => {
    b.quad([x1 + ex, ey + t, zb], [x1 + ex, ey + t, za], [cx, y + h + t, za], [cx, y + h + t, zb]);
    b.quad([x0 - ex, ey + t, za], [x0 - ex, ey + t, zb], [cx, y + h + t, zb], [cx, y + h + t, za]);
  });
  if (!b.lo) b.with(o.trim ?? wall, () => {
    b.with({ ...(o.trim ?? wall), ao: 0.6 }, () => {
      b.quad([x1 + ex, ey, za], [x1 + ex, ey, zb], [cx, y + h, zb], [cx, y + h, za]);
      b.quad([x0 - ex, ey, zb], [x0 - ex, ey, za], [cx, y + h, za], [cx, y + h, zb]);
    });
    for (const [z, f] of [[zb, 1], [za, -1]] as const) {
      const q = (a: V3, c: V3, e: V3, g: V3) => (f > 0 ? b.quad(a, c, e, g) : b.quad(c, a, g, e));
      q([x0 - ex, ey, z], [cx, y + h, z], [cx, y + h + t, z], [x0 - ex, ey + t, z]);
      q([cx, y + h, z], [x1 + ex, ey, z], [x1 + ex, ey + t, z], [cx, y + h + t, z]);
    }
    b.quad([x1 + ex, ey, zb], [x1 + ex, ey, za], [x1 + ex, ey + t, za], [x1 + ex, ey + t, zb]);
    b.quad([x0 - ex, ey, za], [x0 - ex, ey, zb], [x0 - ex, ey + t, zb], [x0 - ex, ey + t, za]);
  });
  b.with(wall, () => {
    if (o.front !== false) b.face([x0, y, z1], [x1, y, z1], [cx, y + h, z1]);
    if (o.back !== false) b.face([x1, y, z0], [x0, y, z0], [cx, y + h, z0]);
  });
}
export function hipRoof(b: Builder, cx: number, y: number, cz: number, w: number, d: number, h: number, inset = Math.min(w, d) / 2) {
  b.taper(cx, y, cz, w, d, Math.max(0, w - 2 * inset), Math.max(0, d - 2 * inset), h);
}

export function decal(b: Builder, d: Decal, x0: number, y0: number, x1: number, y1: number, z = 0.02, o: Partial<Surf> & { sub?: [number, number, number, number] } = {}) {
  const relief = ['frieze', 'relief', 'coffer', 'rosette', 'swag', 'pediment'].includes(d);
  const { sub, ...s } = o;
  b.with({ kind: 'decal', color: 0xffffff, aux: relief ? 1 : d === 'scoreboard' ? 2 : 0, ...s }, () => b.panel(x0, y0, x1, y1, z, decalUV(d, ...(sub ?? [0, 0, 1, 1]))));
}
/** Round clock face with a rim. */
export function clock(b: Builder, x: number, y: number, z: number, r: number, dark = false, rim: Surf = S('metal', 0x3a3a38)) {
  const uv = decalUV(dark ? 'clockDark' : 'clock'), seg = b.q(32, 16, 10);
  b.with({ kind: 'decal', aux: 3, glow: 0.8 }, () => {
    const c = b.vert(x, y, z + 0.05, 0, 0, 1, (uv[0][0] + uv[2][0]) / 2, (uv[0][1] + uv[2][1]) / 2);
    const i0 = b.count;
    for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI * 2, cs = Math.cos(a), sn = Math.sin(a); b.vert(x + cs * r, y + sn * r, z + 0.05, 0, 0, 1, uv[0][0] + (cs * 0.49 + 0.5) * (uv[2][0] - uv[0][0]), uv[0][1] + (sn * 0.49 + 0.5) * (uv[2][1] - uv[0][1])); }
    for (let i = 0; i < seg; i++) b.tri(c, i0 + i, i0 + i + 1);
  });
  b.with(rim, () => { b.push(); b.move(x, y, z); b.rotX(Math.PI / 2); b.lathe(0, 0, 0, [[r * 1.12, 0], [r * 1.12, r * 0.1], [r, r * 0.12], [r, 0]], seg); b.pop(); });
}

/** Triangular pediment in the wall frame. */
export function pediment(b: Builder, x0: number, x1: number, y: number, h: number, depth: number, s: Surf, o: { relief?: boolean; z?: number; roof?: Surf } = {}) {
  const z = o.z ?? 0, cx = (x0 + x1) / 2, t = Math.max(0.25, h * 0.12);
  b.with(s, () => {
    b.extrude([[x0, y], [x1, y], [cx, y + h]], z - depth, z - (b.lo ? 0 : 0.3), { back: true });
    if (!b.lo) {
      b.beam([x0 - t * 0.5, y, z], [cx, y + h + t * 0.3, z], t * 1.6, t, true);
      b.beam([cx, y + h + t * 0.3, z], [x1 + t * 0.5, y, z], t * 1.6, t, true);
      b.aabb(x0 - t * 0.6, y - t * 0.6, z - depth, x1 + t * 0.6, y + t * 0.3, z + t * 0.8, '');
    }
  });
  if (o.roof) b.with(o.roof, () => {
    b.quad([x1, y, z], [x1, y, z - depth], [cx, y + h + 0.02, z - depth], [cx, y + h + 0.02, z]);
    b.quad([x0, y, z - depth], [x0, y, z], [cx, y + h + 0.02, z], [cx, y + h + 0.02, z - depth]);
  });
  if (o.relief && !b.lo) {
    const uv = decalUV('pediment');
    b.with({ kind: 'decal', aux: 1, color: s.color ?? 0xffffff, glow: s.glow ?? b.glow }, () =>
      b.face([x0 + t * 2, y + t * 0.3, z - 0.28], [x1 - t * 2, y + t * 0.3, z - 0.28], [cx, y + h - t * 0.5, z - 0.28], [uv[0], uv[1], [(uv[0][0] + uv[1][0]) / 2, uv[2][1]]]));
  }
}

/** Wall slab with arched openings, from x=0..len, thickness t (extending to -z). */
export function arcade(b: Builder, len: number, h: number, t: number, n: number, openW: number, spring: number, o: { y0?: number; rise?: number; back?: boolean } = {}) {
  const y0 = o.y0 ?? 0, bay = len / n, seg = b.q(12, 8, 4), rise = o.rise ?? openW / 2;
  for (let i = 0; i < n; i++) {
    const cx = (i + 0.5) * bay, a = cx - openW / 2, c = cx + openW / 2, xa = i * bay, xb = xa + bay;
    const pts: P2[] = [[xa, y0], [a, y0]];
    for (let k = 0; k <= seg; k++) { const an = Math.PI - k / seg * Math.PI; pts.push([cx + Math.cos(an) * openW / 2, spring + Math.sin(an) * rise]); }
    pts.push([c, y0], [xb, y0], [xb, h], [xa, h]);
    b.extrude(pts, -t, 0, { back: o.back ?? true });
  }
}
export function archRing(b: Builder, cx: number, spring: number, r: number, w: number, d: number, z = 0, rise = r) {
  const seg = b.q(14, 8, 5), pts: P2[] = [];
  for (let k = 0; k <= seg; k++) { const a = k / seg * Math.PI; pts.push([cx + Math.cos(a) * (r + w), spring + Math.sin(a) * (rise + w)]); }
  for (let k = seg; k >= 0; k--) { const a = k / seg * Math.PI; pts.push([cx + Math.cos(a) * r, spring + Math.sin(a) * rise]); }
  b.extrude(pts, z, z + d);
}
export function archPane(b: Builder, x0: number, x1: number, y0: number, spring: number, z: number, style = 1) {
  const pts = archPts(x0, x1, y0, spring, b.q(10, 6, 4)), top = spring + (x1 - x0) / 2;
  b.with({ kind: 'window', aux: (style << 6) | Math.floor(b.rand() * 64), ao: 0.75 }, () => {
    const c = b.vert((x0 + x1) / 2, spring, z, 0, 0, 1, 0.5, (spring - y0) / (top - y0));
    const i0 = b.count;
    for (const p of pts) b.vert(p[0], p[1], z, 0, 0, 1, (p[0] - x0) / (x1 - x0), (p[1] - y0) / (top - y0));
    for (let i = 0; i < pts.length; i++) b.tri(c, i0 + i, i0 + (i + 1) % pts.length);
  });
}

/** Foundation plinth under a polygon reaching below the lowest ground. Returns the chosen floor level. */
export function plinth(b: Builder, p: P2[], s: Surf, o: { level?: number; lift?: number; out?: number } = {}) {
  const g = b.groundRangePoly(p);
  const top = o.level ?? g.mean + (o.lift ?? 0.3);
  const q = o.out ? offsetPoly(p, o.out) : p;
  b.with(s, () => b.prism(q, Math.min(g.min, top) - 3, top));
  return top;
}

/** Rooftop clutter inside a rectangle. */
export function roofClutter(b: Builder, cx: number, y: number, cz: number, w: number, d: number, n = 4) {
  if (b.lo) return;
  for (let i = 0; i < n; i++) {
    const x = cx + (b.rand() - 0.5) * w * 0.8, z = cz + (b.rand() - 0.5) * d * 0.8, k = b.rand();
    if (k < 0.5) {
      const s = 1.2 + b.rand() * 1.8;
      b.with(S('metal', 0x9a9c9a, { wear: 0.6 }), () => { b.cbox(x, y, z, s * 1.4, s * 0.8, s, 0.05); });
      b.with(S('metal', 0x303234), () => b.cyl(x, y + s * 0.8, z, s * 0.35, 0.08, 10));
      if (b.hi) b.with(S('metal', 0x8a8c8a), () => b.box(x + s, y + 0.1, z, s, 0.5, 0.6));
    } else if (k < 0.75) {
      b.with(S('concrete', 0x8a8884), () => b.box(x, y, z, 3, 0.4, 2));
      b.with(metal(0x40505a, 0.6, 0.15), () => b.taper(x, y + 0.4, z, 2.8, 1.8, 2.2, 0.4, 0.6));
    } else {
      b.with(S('metal', 0x77736c, { wear: 0.7 }), () => { b.cyl(x, y, z, 0.2, 1.2, 8); b.cyl(x, y + 1.2, z, 0.35, 0.2, 8, 0.05); });
    }
  }
}

/** Parapet ring around a flat roof. */
export function parapet(b: Builder, p: P2[], y: number, h = 0.9, t = 0.3) {
  b.sweep(p, y, [[0, 0], [0, h], [-t, h], [-t, 0]], true);
}

/** Leafy shrub made of clustered leaf cards around a dark core. */
export function shrub(b: Builder, x: number, y: number, z: number, r: number, sy = 0.8, color = 0x9aa888) {
  if (b.lo) return;
  const seed = b.rand() * 10, cy = y + r * sy * 0.75;
  b.with({ kind: 'foliage', color, ao: 0.6 }, () => b.lathe(x, cy, z, [[0.01, -r * sy * 0.7], [r * 0.7, -r * sy * 0.3], [r * 0.72, r * sy * 0.2], [r * 0.4, r * sy * 0.6], [0.01, r * sy * 0.72]], 7, { smooth: true }));
  const n = b.hi ? Math.min(60, 16 + Math.floor(r * 22)) : 10;
  b.with({ kind: 'cutout', aux: CUT.leaves, color }, () => {
    for (let i = 0; i < n; i++) {
      const v = (i + 0.5) / n, e = Math.asin(-0.5 + 1.5 * v), a = i * 2.39996 + seed;
      const nx = Math.cos(a) * Math.cos(e), ny = Math.sin(e), nz = Math.sin(a) * Math.cos(e);
      const k = r * (0.7 + b.rand() * 0.25), s = r * (b.hi ? 0.42 : 0.7) * (0.8 + b.rand() * 0.4);
      const c: V3 = [x + nx * k, cy + ny * k * sy, z + nz * k];
      const roll = b.rand() * 6.28, tilt = (b.rand() - 0.5) * 1.2;
      // card basis, roughly tangent to the blob
      let tx = -Math.sin(a), tz = Math.cos(a);
      const ux = -Math.cos(a) * ny, uy = Math.cos(e), uz = -Math.sin(a) * ny;
      const cr = Math.cos(roll), sr = Math.sin(roll);
      const T: V3 = [(tx * cr + ux * sr + nx * tilt) * s, uy * sr * s, (tz * cr + uz * sr + nz * tilt) * s];
      const U: V3 = [(-tx * sr + ux * cr) * s, uy * cr * s, (-tz * sr + uz * cr) * s];
      const i0 = b.count;
      for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
        const px = c[0] + T[0] * p + U[0] * q, py = c[1] + T[1] * p + U[1] * q, pz = c[2] + T[2] * p + U[2] * q;
        let mx = px - x, my = (py - cy) / sy + r * 0.3, mz = pz - z; const l = Math.hypot(mx, my, mz) || 1;
        b.vert(px, py, pz, mx / l, my / l, mz / l, p * 0.5 + 0.5, q * 0.5 + 0.5, 0.45 + 0.55 * Math.min(1, Math.max(0, (py - y) / (r * sy * 1.6))));
      }
      b.quadI(i0, i0 + 1, i0 + 2, i0 + 3); b.quadI(i0 + 1, i0, i0 + 3, i0 + 2);
    }
  });
}

/** Flag on a pole. */
export function flag(b: Builder, x: number, y: number, z: number, h: number, d: Decal = 'flag', size = 2.4, rot = 0.3) {
  b.with(metal(0xc8c8c8, 0.8, 0.4), () => { b.cyl(x, y, z, 0.07 * Math.max(1, h / 10), h, 6, 0.04); if (b.hi) b.sphere(x, y + h, z, 0.12, 6); });
  if (b.lo) return;
  const uv = decalUV(d), fh = size * 0.6, n = b.q(8, 4, 1);
  b.at(x, y + h - fh - 0.1, z, rot, () => b.with({ kind: 'cloth', color: 0xffffff }, () => {
    for (const side of [1, -1]) {
      const i0 = b.count;
      for (let j = 0; j <= 1; j++) for (let i = 0; i <= n; i++) {
        const u = i / n; b.wind(u);
        b.vert(u * size, j * fh, 0, 0, 0, 1, uv[0][0] + u * (uv[1][0] - uv[0][0]), uv[0][1] + j * (uv[2][1] - uv[0][1]));
      }
      for (let i = 0; i < n; i++) { const a = i0 + i; if (side > 0) b.quadI(a, a + 1, a + n + 2, a + n + 1); else b.quadI(a + 1, a, a + n + 1, a + n + 2); }
    }
  }));
}

/** Street / plaza lamp post with a night light. */
export function lampPost(b: Builder, x: number, y: number, z: number, h = 4, real = false) {
  if (!b.lo) {
    b.with(IRON, () => { b.lathe(x, y, z, [[0.18, 0], [0.14, 0.6], [0.07, 0.8], [0.05, h]], 8); });
    b.with(lamp(0xffd09a, 1.5), () => b.sphere(x, y + h + 0.2, z, 0.22, 8, 1.3));
  }
  b.light(x, y + h + 0.2, z, 0xffc890, { intensity: real ? 30 : 0, range: 18, glare: 1.6 });
}

/** Classical urn. */
export function urn(b: Builder, x: number, y: number, z: number, s = 1) {
  if (b.lo) return;
  const p: P2[] = [[0.3, 0], [0.3, 0.1], [0.12, 0.2], [0.12, 0.3], [0.35, 0.5], [0.42, 0.75], [0.3, 0.95], [0.36, 1.05], [0.15, 1.15], [0.05, 1.35]];
  b.lathe(x, y, z, p.map(([r, h]) => [r * s, h * s] as P2), b.q(12, 6, 4), { smooth: true });
}

/** Draped standing figure for roofline sculpture. `bow` tilts the head forward (the Palace's weeping women). */
export function statue(b: Builder, x: number, y: number, z: number, h: number, rot = 0, bow = 0.15) {
  if (b.lo) return;
  const s = h / 1.8, nu = b.q(20, 8, 4), nv = b.q(12, 5, 3);
  // radius profile of a robed body: [height, half width, half depth]
  const prof: V3[] = [[0, 0.3, 0.24], [0.15, 0.27, 0.21], [0.5, 0.22, 0.17], [0.9, 0.2, 0.15], [1.1, 0.16, 0.12], [1.3, 0.2, 0.14], [1.42, 0.23, 0.12], [1.5, 0.1, 0.08], [1.56, 0.06, 0.06]];
  const at = (t: number): V3 => { const f = t * (prof.length - 1), i = Math.min(prof.length - 2, Math.floor(f)), k = f - i, A = prof[i], B = prof[i + 1]; return [A[0] + (B[0] - A[0]) * k, A[1] + (B[1] - A[1]) * k, A[2] + (B[2] - A[2]) * k]; };
  b.at(x, y, z, rot, () => {
    b.scale(s);
    b.grid(nu, nv, (u, v) => {
      const [py, w, d] = at(v), a = u * Math.PI * 2;
      const fold = b.hi ? 1 + (0.16 * (1 - v) + 0.03) * Math.sin(a * 7 + py * 2.5) + 0.05 * Math.sin(a * 3 - py * 5) : 1;
      const lean = Math.max(0, py - 1.0) * bow;
      return [Math.cos(a) * w * fold + 0.03 * Math.sin(py * 3), py, -Math.sin(a) * d * fold + lean];
    }, { su: 1.5, sv: 1.6, ao: (_u, v) => 0.7 + 0.3 * v });
    const hz = 0.56 * bow;
    b.sphere(0, 1.66 - bow * 0.08, hz + 0.03 + bow * 0.1, 0.115, b.q(10, 6, 4), 1.2);
    if (b.hi) b.lathe(0, 1.5, hz, [[0.2, -0.1], [0.15, 0.12], [0.13, 0.22], [0.02, 0.3 - bow * 0.08]], 10, { smooth: true, arc: [0.1, Math.PI - 0.1] });
    for (const sg of [-1, 1]) {
      const sh: V3 = [sg * 0.21, 1.4, hz * 0.7], el: V3 = [sg * 0.27, 1.12, hz * 0.7 + 0.08], hd: V3 = bow > 0.3 ? [sg * 0.08, 1.5, hz + 0.2] : [sg * 0.1, 1.05 + (sg > 0 ? 0.15 : 0), 0.24];
      b.tube(sh, el, 0.065, 6, 0.055); b.tube(el, hd, 0.055, 6, 0.04);
    }
  });
}

/** Lattice truss between a and c with square section w. */
export function truss(b: Builder, a: V3, c: V3, w: number, h: number, s: Surf, member = 0.15) {
  const dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2], L = Math.hypot(dx, dy, dz), hl = Math.hypot(dx, dz) || 1;
  const sx = -dz / hl * w / 2, sz = dx / hl * w / 2;
  const P = (t: number, i: number, j: number): V3 => [a[0] + dx * t + sx * i, a[1] + dy * t + j * h, a[2] + dz * t + sz * i];
  b.with(s, () => {
    if (b.lo) { b.beam([a[0], a[1] + h / 2, a[2]], [c[0], c[1] + h / 2, c[2]], w * 0.6, h * 0.7); return; }
    for (const i of [-1, 1]) for (const j of [0, 1]) b.beam(P(0, i, j), P(1, i, j), member * 1.5);
    const n = Math.max(1, Math.round(L / Math.max(h, w)));
    if (b.hi) for (let k = 0; k < n; k++) {
      const t0 = k / n, t1 = (k + 1) / n;
      for (const i of [-1, 1]) { b.beam(P(t0, i, k % 2), P(t1, i, 1 - (k % 2)), member); b.beam(P(t0, i, 0), P(t0, i, 1), member); }
      b.beam(P(t0, -1, 1), P(t0, 1, 1), member); b.beam(P(t0, -1, 0), P(t1, 1, 0), member);
    }
  });
  if (b.lod === 1) {
    const n = Math.max(1, Math.round(L / Math.max(h, w)));
    b.with({ ...s, kind: 'cutout', aux: CUT.xbrace }, () => { for (const i of [-1, 1]) b.quad(P(0, i, 0), P(1, i, 0), P(1, i, 1), P(0, i, 1), [[0, 0], [n, 0], [n, 1], [0, 1]]); });
  }
}

// ---- 3D lettering (stroke font on a 4x6 grid) ----
const FONT: Record<string, string> = {
  A: '0004264440|1333', B: '00063645443303|3342413000', C: '4536160501103041', D: '00062644422000', E: '46060040|0333', F: '460600|0333',
  G: '45361605011030414323', H: '0006|4046|0343', I: '1636|2620|1030', J: '4641301001', K: '0006|4603|1340', L: '060040', M: '0006234640', N: '00064046',
  O: '100105163645413010', P: '00063645443303', Q: '100105163645413010|2240', R: '00063645443303|2340', S: '453616050413334241301001', T: '0646|2620',
  U: '060110304146', V: '062046', W: '0610233046', X: '0046|0640', Y: '062346|2320', Z: '06460040',
  '0': '100105163645413010', '1': '152620|1030', '2': '05163645440040', '3': '0646224140301001', '4': '30360242', '5': '460604344241301001',
  '6': '36160501103041423303', '7': '064610', '8': '1304051636454433130201103041423313', '9': '10304145361605041343', '&': '40041625340001103042', "'": '2624', '-': '1333', '.': '2021',
};
export function textWidth(t: string, h: number, track = 1) { return t.length * h * (5.6 / 6) * track; }
/** Extruded capital letters centred at cx, baseline y, in the wall frame. */
export function text3d(b: Builder, t: string, cx: number, y: number, z: number, h: number, o: { weight?: number; depth?: number; track?: number; arc?: number } = {}) {
  const u = h / 6, wgt = (o.weight ?? 0.16) * h, dep = o.depth ?? h * 0.12, adv = 5.6 * u * (o.track ?? 1);
  const W = t.length * adv;
  [...t.toUpperCase()].forEach((ch, i) => {
    const g = FONT[ch]; if (!g) return;
    const ox = cx - W / 2 + i * adv + (adv - 4 * u) / 2;
    const oy = y + (o.arc ? o.arc * (1 - Math.pow(((i + 0.5) / t.length) * 2 - 1, 2)) : 0);
    for (const stroke of g.split('|')) {
      for (let k = 0; k + 3 < stroke.length; k += 2) {
        const ax = ox + +stroke[k] * u, ay = oy + +stroke[k + 1] * u, bx = ox + +stroke[k + 2] * u, by = oy + +stroke[k + 3] * u;
        const l = Math.hypot(bx - ax, by - ay) || 1, ex = (bx - ax) / l * wgt * 0.4, ey = (by - ay) / l * wgt * 0.4;
        if (b.lo) {
          const nx = -(by - ay) / l * wgt / 2, ny = (bx - ax) / l * wgt / 2;
          b.quad([ax - nx, ay - ny, z + dep], [bx - nx, by - ny, z + dep], [bx + nx, by + ny, z + dep], [ax + nx, ay + ny, z + dep]);
          b.quad([bx - nx, by - ny, z], [ax - nx, ay - ny, z], [ax + nx, ay + ny, z], [bx + nx, by + ny, z]);
        } else b.beam([ax - ex, ay - ey, z + dep / 2], [bx + ex, by + ey, z + dep / 2], dep, wgt, true);
      }
    }
  });
}

/** Generic solid block with facade, plinth, cornice, parapet and collider. Good for secondary buildings. */
export function block(b: Builder, p: P2[], h: number, o: { wall: Surf; style?: FacadeStyle; roof?: Surf; trim?: Surf; base?: number; seed?: number; cornice?: number; parapet?: number; floorH?: number; bay?: number; win?: [number, number]; real?: boolean; winOpts?: WinOpts }) {
  const g = b.groundRangePoly(p);
  const base = o.base ?? g.mean;
  const st = o.style ?? 'punched', [bw, bh] = FACADE_BAY[st];
  const trim = o.trim ?? S('concrete', shade(o.wall.color ?? 0xaaaaaa, 0.9));
  const roof = o.roof ?? S('tar', 0x6a6864, { wear: 0.6 });
  b.with(S(o.wall.tex === 'brick' ? 'concrete' : o.wall.tex, o.wall.tex === 'brick' ? 0x8a857c : shade(o.wall.color ?? 0xaaaaaa, 0.8), { ao: 0.85 }), () => b.prism(p, g.min - 3, base + 0.01, { top: false }));
  const fh = o.floorH ?? bh, floors = Math.max(1, Math.round(h / fh));
  if (o.real && !b.lo) {
    b.walls(p, base, (len) => gridFacade(b, len, 0, floors, h / floors, o.bay ?? bw, o.win?.[0] ?? bw * 0.45, o.win?.[1] ?? fh * 0.55, o.wall, { style: 1, ...o.winOpts }));
    b.with(roof, () => b.cap(p, base + h));
  } else {
    b.with(facade(o.wall.tex, o.wall.color ?? 0xffffff, st, o.seed ?? 0, { glow: o.wall.glow, wear: o.wall.wear }), () => {
      const q = area(p) > 0 ? p.slice().reverse() : p;
      for (let i = 0; i < q.length; i++) {
        const a = q[i], c = q[(i + 1) % q.length], l = Math.hypot(c[0] - a[0], c[1] - a[1]);
        const n = Math.round(l / (o.bay ?? bw));
        const pts: [V3, V3, V3, V3] = [[a[0], base, a[1]], [c[0], base, c[1]], [c[0], base + h, c[1]], [a[0], base + h, a[1]]];
        if (n < 1) b.with(o.wall, () => b.quad(...pts));
        else b.quad(...pts, [[0, 0], [n * bw, 0], [n * bw, floors * bh], [0, floors * bh]]);
      }
    });
    b.with(roof, () => b.cap(p, base + h));
  }
  b.with(trim, () => {
    if (o.cornice !== 0) b.sweep(p, base + h - (o.cornice ?? 0.6), cornice((o.cornice ?? 0.6) * 0.7, o.cornice ?? 0.6, b.lod));
    if (o.parapet !== 0) parapet(b, p, base + h, o.parapet ?? 0.8);
  });
  b.solidPoly(p, g.min - 3, base + h);
  return base;
}

export { rect };
