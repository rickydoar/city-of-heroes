import { type Builder, type Surf, type P2, type V3, CUT, rng } from '../builder';
import { S, metal, shade, pane, holedWall, decal, archPane, type Hole } from '../kit';

export const GRANITE = 0xb9b8b4;
export const PI = Math.PI;

export const stone = (glow = 0.35, o: Partial<Surf> = {}): Surf => S('ashlar', GRANITE, { glow, wear: 0.32, scale: 1.3, ...o });
export const trim = (glow = 0.35, o: Partial<Surf> = {}): Surf => S('concrete', shade(GRANITE, 1.04), { glow, wear: 0.3, ...o });
export const gilt = (glow = 0.8): Surf => metal(0xc99a45, 0.6, 0.42, { wear: 0.08, glow });
export const BRONZE: Surf = S('metal', 0x3b342c, { rough: 0.45 });

/** Box on a wall face, no back. */
export function slab(b: Builder, x0: number, y0: number, x1: number, y1: number, z0: number, z1: number, skip = 'k') {
  b.aabb(x0, y0, z0, x1, y1, z1, skip);
}

/** Bevelled panel on a wall. */
export function boss(b: Builder, x0: number, y0: number, x1: number, y1: number, z: number, d: number, c = 0.05) {
  if (b.lo) return;
  if (!b.hi) { b.aabb(x0, y0, z, x1, y1, z + d, 'k'); return; }
  const zm = z + d - c;
  b.aabb(x0, y0, z, x1, y1, zm, 'kf');
  const o: V3[] = [[x0, y0, zm], [x1, y0, zm], [x1, y1, zm], [x0, y1, zm]];
  const i: V3[] = [[x0 + c, y0 + c, z + d], [x1 - c, y0 + c, z + d], [x1 - c, y1 - c, z + d], [x0 + c, y1 - c, z + d]];
  for (let k = 0; k < 4; k++) b.quad(o[k], o[(k + 1) % 4], i[(k + 1) % 4], i[k]);
  b.quad(i[0], i[1], i[2], i[3]);
}

/** Straight moulding in the wall frame. */
export function mould(b: Builder, x0: number, x1: number, y: number, z: number, prof: P2[], ends = true) {
  b.sweep([[x0, z], [x1, z]], y, prof, false);
  if (ends && !b.lo) {
    const pts: P2[] = prof.map(([o, h]) => [-o, y + h] as P2);
    b.push(); b.move(x0, 0, z); b.rotY(-PI / 2);
    b.extrude(pts.map(([a, c]) => [-a, c] as P2), 0, 0);
    b.pop();
    b.push(); b.move(x1, 0, z); b.rotY(PI / 2);
    b.extrude(pts, 0, 0);
    b.pop();
  }
}

export function cornProf(b: Builder, p: number, h: number, back = 0): P2[] {
  if (b.lo) return [[0, 0], [p, h * 0.55], [p, h], [-back, h]];
  if (!b.hi) return [[0, 0], [p * 0.25, h * 0.12], [p * 0.3, h * 0.4], [p * 0.9, h * 0.5], [p, h], [-back, h]];
  return [[0, 0], [p * 0.12, 0], [p * 0.16, h * 0.1], [p * 0.26, h * 0.14], [p * 0.28, h * 0.36], [p * 0.4, h * 0.46], [p * 0.88, h * 0.5], [p * 0.9, h * 0.76], [p * 0.97, h * 0.84], [p, h], [-back, h]];
}

/** Disc facing +z. */
export function disc(b: Builder, x: number, y: number, z: number, rx: number, ry: number, seg: number, dome = 0) {
  const c = b.vert(x, y, z + dome, 0, 0, 1, x, y);
  const i0 = b.count;
  for (let i = 0; i < seg; i++) {
    const a = i / seg * PI * 2, cs = Math.cos(a), sn = Math.sin(a), k = dome > 0 ? Math.min(1.2, dome / rx * 1.5) : 0;
    b.vert(x + cs * rx, y + sn * ry, z, cs * k, sn * k, 1, x + cs * rx, y + sn * ry);
  }
  for (let i = 0; i < seg; i++) b.tri(c, i0 + i, i0 + (i + 1) % seg);
}
/** Raised elliptical ring facing +z. */
export function ring(b: Builder, x: number, y: number, z: number, rx: number, ry: number, w: number, d: number, seg: number, a0 = 0, a1 = PI * 2) {
  const P = (a: number, o: number, dz: number): V3 => [x + Math.cos(a) * (rx + o), y + Math.sin(a) * (ry + o), z + dz];
  for (let i = 0; i < seg; i++) {
    const A = a0 + (a1 - a0) * i / seg, B = a0 + (a1 - a0) * (i + 1) / seg;
    if (b.hi) {
      b.quad(P(A, 0, 0), P(A, w * 0.3, d), P(B, w * 0.3, d), P(B, 0, 0));
      b.quad(P(A, w * 0.3, d), P(A, w * 0.8, d), P(B, w * 0.8, d), P(B, w * 0.3, d));
      b.quad(P(A, w * 0.8, d), P(A, w, 0), P(B, w, 0), P(B, w * 0.8, d));
    } else b.quad(P(A, 0, d), P(A, w, d * 0.6), P(B, w, d * 0.6), P(B, 0, d));
  }
}

/** Flattened ellipsoid relief blob. */
export function blob(b: Builder, x: number, y: number, z: number, rx: number, ry: number, rz: number, seg = 8, rot = 0) {
  const rings = Math.max(2, seg >> 2), cr = Math.cos(rot), sr = Math.sin(rot);
  const i0 = b.count;
  for (let j = 0; j <= rings; j++) {
    const e = j / rings * PI / 2, ce = Math.cos(e), se = Math.sin(e);
    for (let i = 0; i <= seg; i++) {
      const a = i / seg * PI * 2, u = Math.cos(a) * ce, v = Math.sin(a) * ce;
      const px = u * rx, py = v * ry;
      const nx = u / rx, ny = v / ry, nz = se / rz;
      const l = Math.hypot(nx, ny, nz) || 1;
      const X = x + px * cr - py * sr, Y = y + px * sr + py * cr;
      b.vert(X, Y, z + se * rz, (nx * cr - ny * sr) / l, (nx * sr + ny * cr) / l, nz / l, X, Y, 0.65 + 0.35 * se);
    }
  }
  for (let j = 0; j < rings; j++) for (let i = 0; i < seg; i++) {
    const a = i0 + j * (seg + 1) + i;
    if (j === rings - 1) b.tri(a, a + 1, a + seg + 1); else b.quadI(a, a + 1, a + seg + 2, a + seg + 1);
  }
}
/** Relief limb between two points. */
export function limb(b: Builder, x0: number, y0: number, x1: number, y1: number, w: number, z: number, d: number, seg = 8) {
  const l = Math.hypot(x1 - x0, y1 - y0);
  blob(b, (x0 + x1) / 2, (y0 + y1) / 2, z, l / 2 + w * 0.6, w, d, seg, Math.atan2(y1 - y0, x1 - x0));
}

/** Fluted or smooth shaft over an arc. */
function shaft(b: Builder, x: number, y: number, z: number, r: number, h: number, flutes: number, arc: P2) {
  const full = arc[1] - arc[0];
  if (!flutes) {
    const seg = b.q(14, 8, 5);
    const n = Math.max(3, Math.round(seg * full / (PI * 2)));
    b.lathe(x, y, z, b.lo ? [[r, 0], [r * 0.86, h]] : [[r, 0], [r * 0.98, h * 0.35], [r * 0.86, h]], n, { arc, smooth: true });
    return;
  }
  const nf = Math.max(3, Math.round(flutes * full / (PI * 2)));
  const rows: P2[] = [[1, 0], [0.985, 0.35], [0.86, 1]];
  const da = full / nf;
  for (let f = 0; f < nf; f++) {
    const a0 = arc[0] + f * da;
    // fillet + concave flute
    const prof: [number, number, number][] = [[0, 1, 0], [0.22, 1, 0], [0.22, 1, 0.75], [0.61, 0.93, 0], [1, 1, -0.75]];
    const i0 = b.count;
    for (const [k, t] of rows) for (const [u, rr, tw] of prof) {
      const a = a0 + u * da, R = r * k * rr, na = a + tw;
      b.vert(x + Math.cos(a) * R, y + t * h, z - Math.sin(a) * R, Math.cos(na), 0, -Math.sin(na), a * r, t * h, rr < 1 ? 0.82 : 1);
    }
    for (let j = 0; j < rows.length - 1; j++) for (const i of [0, 2, 3]) {
      const a = i0 + j * 5 + i; b.quadI(a, a + 1, a + 6, a + 5);
    }
  }
}

/** Roman Doric column. arc in lathe angles; default full. Engaged on a wall facing +z: arc around -PI/2. */
export function doric(b: Builder, x: number, y: number, z: number, r: number, h: number, o: { flutes?: number; arc?: P2; s: Surf; corinthian?: boolean }) {
  const arc: P2 = o.arc ?? [0, PI * 2];
  const frac = (arc[1] - arc[0]) / (PI * 2);
  const n = Math.max(3, Math.round(b.q(12, 7, 6) * frac));
  b.set(o.s);
  if (b.lo) { shaft(b, x, y, z, r, h, 0, arc); return; }
  const bh = r * 0.75, ch = o.corinthian ? r * 2.1 : r * 1.25, sh = h - bh - ch;
  const zc = frac < 0.9 ? z + r * 0.3 : z, zd = frac < 0.9 ? r * 2.1 : r * 2.6;
  b.box(x, y, zc, r * 2.6, bh * 0.45, zd, frac < 0.9 ? 'bk' : 'b');
  b.lathe(x, y + bh * 0.45, z, b.hi ? [[r * 1.28, 0], [r * 1.3, bh * 0.15], [r * 1.14, bh * 0.3], [r * 1.16, bh * 0.42], [r, bh * 0.55]] : [[r * 1.28, 0], [r, bh * 0.55]], n, { arc, smooth: true });
  shaft(b, x, y + bh, z, r, sh, b.hi ? o.flutes ?? 16 : 0, arc);
  const yc = y + bh + sh;
  if (o.corinthian) {
    b.lathe(x, yc, z, b.hi ? [[r * 0.86, 0], [r * 0.95, ch * 0.06], [r * 0.88, ch * 0.1], [r * 1.02, ch * 0.4], [r * 0.98, ch * 0.45], [r * 1.15, ch * 0.7], [r * 1.3, ch * 0.85]] : [[r * 0.88, 0], [r * 1.3, ch * 0.85]], n, { arc });
    b.taper(x, yc + ch * 0.82, z, r * 2.5, r * 2.5, r * 2.9, r * 2.9, ch * 0.18, 0, 0, false);
  } else {
    b.lathe(x, yc, z, b.hi ? [[r * 0.86, 0], [r * 0.95, ch * 0.05], [r * 0.88, ch * 0.1], [r * 0.88, ch * 0.3], [r * 1.0, ch * 0.36], [r * 1.2, ch * 0.55], [r * 1.24, ch * 0.7]] : [[r * 0.88, 0], [r * 0.92, ch * 0.3], [r * 1.24, ch * 0.7]], n, { arc });
    b.box(x, yc + ch * 0.7, zc, r * 2.6, ch * 0.3, zd, frac < 0.9 ? 'kt' : 't');
  }
}
export const FRONT_ARC: P2 = [-PI / 2 - 2.1, -PI / 2 + 2.1];

/** Cheaper recessed window. */
export function win(b: Builder, x0: number, y0: number, x1: number, y1: number, wall: Surf, o: { d?: number; cols?: number; rows?: number; style?: number; surround?: Surf; head?: boolean; sill?: boolean; frame?: Surf } = {}) {
  const d = o.d ?? 0.4, st = o.style ?? 1;
  if (b.lo) { pane(b, x0, y0, x1, y1, 0.04, st); return; }
  b.with(wall, () => {
    b.quad([x0, y0, 0], [x0, y0, -d], [x0, y1, -d], [x0, y1, 0], undefined, [0.9, 0.6, 0.5, 0.8]);
    b.quad([x1, y0, -d], [x1, y0, 0], [x1, y1, 0], [x1, y1, -d], undefined, [0.6, 0.9, 0.8, 0.5]);
    b.quad([x0, y1, 0], [x0, y1, -d], [x1, y1, -d], [x1, y1, 0], undefined, [0.7, 0.45, 0.45, 0.7]);
    b.quad([x0, y0, -d], [x0, y0, 0], [x1, y0, 0], [x1, y0, -d], undefined, [0.7, 1, 1, 0.7]);
  });
  pane(b, x0, y0, x1, y1, -d, st, 0.8);
  const cols = o.cols ?? 2, rows = o.rows ?? 3, fw = 0.05, w = x1 - x0, h = y1 - y0;
  b.with(o.frame ?? BRONZE, () => {
    const z = -d + 0.04;
    if (b.hi) {
      for (let i = 1; i < cols; i++) { const x = x0 + w * i / cols; b.aabb(x - fw, y0, -d, x + fw, y1, z + 0.02, 'kbt'); }
      for (let j = 1; j < rows; j++) { const y = y0 + h * j / rows; b.aabb(x0, y - fw, -d, x1, y + fw, z + 0.02, 'klr'); }
      b.panel(x0, y1 - 0.1, x1, y1, z); b.panel(x0, y0, x1, y0 + 0.1, z);
      b.panel(x0, y0, x0 + 0.1, y1, z); b.panel(x1 - 0.1, y0, x1, y1, z);
    } else if (rows > 1) b.panel(x0, y0 + h * 0.6, x1, y0 + h * 0.6 + 0.1, z);
  });
  const s = o.surround;
  if (s) b.with(s, () => {
    const c = 0.28;
    if (b.hi) {
      slab(b, x0 - c, y0, x0, y1, 0, 0.1, 'kbt'); slab(b, x1, y0, x1 + c, y1, 0, 0.1, 'kbt');
      slab(b, x0 - c - 0.08, y1, x1 + c + 0.08, y1 + c, 0, 0.12);
    } else {
      b.panel(x0 - c, y0, x0, y1, 0.06); b.panel(x1, y0, x1 + c, y1, 0.06); b.panel(x0 - c, y1, x1 + c, y1 + c, 0.06);
    }
    if (o.sill !== false) slab(b, x0 - c - 0.1, y0 - 0.22, x1 + c + 0.1, y0, 0, 0.25);
    if (o.head) {
      slab(b, x0 - c - 0.1, y1 + c, x1 + c + 0.1, y1 + c + 0.35, 0, 0.16, 'kt');
      slab(b, x0 - c - 0.3, y1 + c + 0.35, x1 + c + 0.3, y1 + c + 0.55, 0, 0.42);
      if (b.hi) for (const sx of [x0 - c - 0.05, x1 + c + 0.05]) b.taper(sx, y1 - 0.3, 0.12, 0.2, 0.12, 0.24, 0.3, 0.93, 0, 0.09, false);
    }
  });
}

/** Arched opening in a wall with face at z=0; caller cuts hole [cx-r, y0, cx+r, ys+r]. */
export function archOpen(b: Builder, cx: number, y0: number, r: number, ys: number, d: number, wall: Surf, s: Surf, o: { door?: boolean; style?: number; ringW?: number } = {}) {
  const seg = b.q(12, 8, 4);
  if (b.lo) {
    if (o.door) { b.with(S('metal', 0x2a2622, { glow: 0.1 }), () => b.panel(cx - r, y0, cx + r, ys, 0.04)); }
    else archPane(b, cx - r, cx + r, y0, ys, 0.04, o.style ?? 1);
    return;
  }
  b.with(wall, () => {
    b.quad([cx - r, y0, 0], [cx - r, y0, -d], [cx - r, ys, -d], [cx - r, ys, 0], undefined, [0.9, 0.55, 0.5, 0.8]);
    b.quad([cx + r, y0, -d], [cx + r, y0, 0], [cx + r, ys, 0], [cx + r, ys, -d], undefined, [0.55, 0.9, 0.8, 0.5]);
    b.quad([cx - r, y0, -d], [cx - r, y0, 0], [cx + r, y0, 0], [cx + r, y0, -d], undefined, [0.7, 1, 1, 0.7]);
    for (let i = 0; i < seg; i++) {
      const A = i / seg * PI, B = (i + 1) / seg * PI;
      const ax = cx + Math.cos(A) * r, ay = ys + Math.sin(A) * r, bx = cx + Math.cos(B) * r, by = ys + Math.sin(B) * r;
      b.quad([bx, by, 0], [ax, ay, 0], [ax, ay, -d], [bx, by, -d], undefined, [0.75, 0.75, 0.45, 0.45]);
      const kx = i < seg / 2 ? cx + r : cx - r;
      b.face([ax, ay, 0], [kx, ys + r, 0], [bx, by, 0]);
    }
  });
  if (o.door) {
    decal(b, 'bronzeDoor', cx - r, y0, cx + r, ys, -d, { glow: 0.5, color: 0xd8c8b0 });
    archPane(b, cx - r, cx + r, ys - 0.01, ys, -d, 3);
  } else archPane(b, cx - r, cx + r, y0, ys, -d, o.style ?? 1);
  const fr = o.door ? gilt(0.5) : metal(0x8a6c3c, 0.5, 0.4, { glow: 0.3 });
  b.with(fr, () => {
    const z = -d + 0.05;
    b.aabb(cx - r, ys - 0.1, -d, cx + r, ys + 0.1, z + 0.05, 'klr');
    if (b.hi) {
      if (!o.door) {
        for (let i = 1; i < 4; i++) { const x = cx - r + r * i / 2; b.aabb(x - 0.05, y0, -d, x + 0.05, ys, z, 'kbt'); }
        const n = Math.round((ys - y0) / 1.3);
        for (let j = 1; j < n; j++) { const y = y0 + (ys - y0) * j / n; b.aabb(cx - r, y - 0.05, -d, cx + r, y + 0.05, z, 'klr'); }
      }
      ring(b, cx, ys, z, r * 0.45, r * 0.45, 0.1, 0.04, 6, 0, PI);
      for (let i = 1; i < 6; i++) { const a = i / 6 * PI; b.beam([cx + Math.cos(a) * r * 0.45, ys + Math.sin(a) * r * 0.45, z], [cx + Math.cos(a) * r, ys + Math.sin(a) * r, z], 0.06, 0.08); }
    }
  });
  const w = o.ringW ?? 0.4;
  if (w > 0) b.with(s, () => {
    ring(b, cx, ys, 0, r, r, w, 0.16, seg, 0, PI);
    slab(b, cx - r - w, y0, cx - r, ys, 0, 0.14, 'kbt'); slab(b, cx + r, y0, cx + r + w, ys, 0, 0.14, 'kbt');
    if (b.hi) { slab(b, cx - r - w - 0.1, ys - 0.15, cx - r + 0.05, ys + 0.12, 0, 0.24); slab(b, cx + r - 0.05, ys - 0.15, cx + r + w + 0.1, ys + 0.12, 0, 0.24); }
    b.extrude([[cx - 0.22, ys + r - 0.1], [cx + 0.22, ys + r - 0.1], [cx + 0.35, ys + r + w + 0.35], [cx - 0.35, ys + r + w + 0.35]], 0, 0.35);
  });
}

/** Channelled rustication over a wall with holes. */
export function rusticate(b: Builder, x0: number, x1: number, y0: number, y1: number, holes: Hole[], s: Surf, course = 0.75) {
  b.set({ ...s, ao: b.hi ? 0.7 : 1 });
  holedWall(b, x0, y0, x1, y1, holes);
  b.set(s);
  if (!b.hi) return;
  const n = Math.max(1, Math.round((y1 - y0) / course)), ch = (y1 - y0) / n, g = 0.07, d = 0.1;
  for (let i = 0; i < n; i++) {
    const ya = y0 + i * ch, yb = ya + ch;
    const row = holes.filter((h) => h[1] < yb - 0.05 && h[3] > ya + 0.05).sort((a, c) => a[0] - c[0]);
    let x = x0;
    const run = (a: number, c: number) => {
      if (c - a < 0.05) return;
      b.quad([a, ya, 0], [c, ya, 0], [c, ya + g, d], [a, ya + g, d], undefined, [0.6, 0.6, 0.9, 0.9]);
      b.panel(a, ya + g, c, yb - g, d);
      b.quad([a, yb - g, d], [c, yb - g, d], [c, yb, 0], [a, yb, 0]);
      if (a > x0) b.quad([a, ya, 0], [a, ya + g, d], [a, yb - g, d], [a, yb, 0]);
      if (c < x1) b.quad([c, ya + g, d], [c, ya, 0], [c, yb, 0], [c, yb - g, d]);
    };
    for (const h of row) { run(x, h[0]); x = Math.max(x, h[2]); }
    run(x, x1);
  }
}

/** Doric entablature: architrave, triglyph frieze, mutule cornice. Face at z, returns top. */
export function entablature(b: Builder, x0: number, x1: number, y: number, z: number, H: number, s: Surf, o: { depth?: number; e0?: number; e1?: number; ends?: boolean; back?: number } = {}) {
  const ah = H * 0.26, fh = H * 0.4, ch = H * 0.34, p = H * 0.42;
  const depth = o.depth ?? 2;
  b.set(s);
  b.aabb(x0, y, z - depth, x1, y + ah + fh, z, 'kt');
  const e0 = o.e0 ?? 0, e1 = o.e1 ?? 0;
  const prof = cornProf(b, p, ch, depth);
  const path: P2[] = [];
  if (o.ends) path.push([x0 - e0, z - depth]);
  path.push([x0 - e0, z], [x1 + e1, z]);
  if (o.ends) path.push([x1 + e1, z - depth]);
  b.sweep(path, y + ah + fh, prof, false);
  if (o.ends) b.floor(x0 - e0, z - depth, x1 + e1, z, y + H);
  if (b.lo) return;
  const fy = y + ah;
  b.aabb(x0, fy - 0.2, z, x1, fy, z + 0.14, 'k');
  if (b.hi) b.aabb(x0, y + ah * 0.45, z, x1, fy - 0.2, z + 0.06, 'kt');
  const L = x1 - x0, n = Math.max(1, Math.round(L / (fh * 1.55))), m = L / n, tw = fh * 0.55;
  for (let i = 0; i <= n; i++) {
    const x = Math.min(x1 - tw / 2, Math.max(x0 + tw / 2, x0 + i * m));
    if (b.hi) {
      b.aabb(x - tw / 2, fy, z, x + tw / 2, fy + fh, z + 0.06, 'kbt');
      for (let k = -1; k <= 1; k++) { const m2 = x + k * tw * 0.33, q = tw * 0.14; b.quad([m2 - q, fy + 0.05, z + 0.06], [m2, fy + 0.05, z + 0.13], [m2, fy + fh - 0.1, z + 0.13], [m2 - q, fy + fh - 0.1, z + 0.06]); b.quad([m2, fy + 0.05, z + 0.13], [m2 + q, fy + 0.05, z + 0.06], [m2 + q, fy + fh - 0.1, z + 0.06], [m2, fy + fh - 0.1, z + 0.13]); }
      b.aabb(x - tw / 2, fy - 0.36, z, x + tw / 2, fy - 0.2, z + 0.13, 'kt');
    } else b.panel(x - tw / 2, fy, x + tw / 2, fy + fh, z + 0.08);
    // mutule
    if (b.hi || i % 2 === 0) b.aabb(x - tw * 0.55, fy + fh + ch * 0.3, z + p * 0.2, x + tw * 0.55, fy + fh + ch * 0.52, z + p * 0.82, 'kt');
    if (i < n) {
      const cx = x0 + (i + 0.5) * m, q = Math.min(fh, m - tw) * 0.36;
      roundel(b, cx, fy + fh / 2, z, q, i % 2 === 0);
    }
  }
}

/** Stone balustrade with dies. */
export function balus(b: Builder, x0: number, x1: number, y: number, z: number, h: number, s: Surf, posts?: number[]) {
  b.with(s, () => {
    if (b.lo) { b.aabb(x0, y, z - 0.15, x1, y + h, z + 0.15); return; }
    b.aabb(x0, y + h - 0.2, z - 0.22, x1, y + h, z + 0.22, '');
    b.aabb(x0, y, z - 0.2, x1, y + 0.16, z + 0.2);
    const n = Math.max(1, Math.round((x1 - x0) / 4.5));
    const ps = posts ?? Array.from({ length: n + 1 }, (_, i) => x0 + 0.3 + (x1 - x0 - 0.6) * i / n);
    for (const x of ps) b.box(x, y, z, 0.7, h + 0.05, 0.55);
  });
  if (!b.lo) {
    const k = 1 / h;
    b.with({ ...s, kind: 'cutout', aux: CUT.baluster }, () => b.panel(x0, y + 0.14, x1, y + h - 0.18, z, [[0, 0.12], [(x1 - x0) * k, 0.12], [(x1 - x0) * k, 0.86], [0, 0.86]]));
  }
}

/** Gilded bronze balcony railing. */
export function giltRail(b: Builder, x0: number, x1: number, y: number, z: number, h = 1.1) {
  if (b.lo) { b.with(gilt(0.5), () => b.panel(x0, y + h * 0.5, x1, y + h, z)); return; }
  const g = gilt(0.6);
  b.with(g, () => {
    b.aabb(x0, y + h - 0.1, z - 0.07, x1, y + h, z + 0.07, '');
    b.aabb(x0, y + 0.05, z - 0.05, x1, y + 0.13, z + 0.05, 'b');
    if (b.hi) {
      const n = Math.max(1, Math.round((x1 - x0) / 0.8)), w = (x1 - x0) / n;
      for (let i = 0; i < n; i++) {
        const cx = x0 + (i + 0.5) * w;
        for (let k = 0; k < 6; k++) { const A = k / 6 * PI * 2, B = (k + 1) / 6 * PI * 2, P = (a: number, r: number): V3 => [cx + Math.cos(a) * r, y + h / 2 + Math.sin(a) * r * 1.2, z + (r < 0.3 ? 0.04 : 0)]; b.quad(P(A, 0.24), P(A, 0.34), P(B, 0.34), P(B, 0.24)); }
        b.panel(cx + w / 2 - 0.04, y + 0.1, cx + w / 2 + 0.04, y + h - 0.1, z);
        b.panel(cx + w / 2 + 0.04, y + 0.1, cx + w / 2 - 0.04, y + h - 0.1, z - 0.01);
      }
    }
  });
  if (!b.hi) b.with({ kind: 'cutout', aux: CUT.xbrace, color: 0xc89a48, glow: 0.6, tex: 'metal' }, () => b.panel(x0, y + 0.1, x1, y + h - 0.1, z, [[0, 0], [Math.round(x1 - x0), 0], [Math.round(x1 - x0), 1], [0, 1]]));
  else b.with({ kind: 'cutout', aux: CUT.lattice, color: 0xa88040, glow: 0.5, tex: 'metal' }, () => b.panel(x0, y + 0.1, x1, y + h - 0.1, z - 0.03, [[0, 0], [(x1 - x0) * 0.6, 0], [(x1 - x0) * 0.6, h * 0.6], [0, h * 0.6]]));
}

/** Carved swag. */
export function swag(b: Builder, cx: number, y: number, w: number, sag: number, z: number, t = 0.18) {
  const n = b.q(6, 3, 0);
  for (let i = 0; i < n; i++) {
    const u0 = i / n * 2 - 1, u1 = (i + 1) / n * 2 - 1, um = (u0 + u1) / 2;
    const f = (u: number) => y - sag * (1 - u * u);
    limb(b, cx + u0 * w / 2, f(u0), cx + u1 * w / 2, f(u1), t * (1.25 - 0.6 * um * um), z, t * 0.9, 6);
  }
  if (b.hi) for (const s of [-1, 1]) {
    blob(b, cx + s * w / 2, y, z, t * 1.2, t * 1.2, t, 6);
    limb(b, cx + s * w / 2, y, cx + s * w / 2, y - sag * 0.9, t * 0.6, z, t * 0.7, 6);
  }
}

type Cap = [number, number, number, number, number, number, number]; // x0 y0 x1 y1 r0 r1 depth

/** Relief figure as a list of capsules in tympanum space. */
function figure(out: Cap[], x: number, y: number, h: number, dir: number, pose: number, R: () => number) {
  const d = Math.min(0.75, h * 0.24);
  const L = (a: number, c: number, e: number, f: number, r0: number, r1 = r0, k = 1) =>
    out.push([x + a * h * dir, y + c * h, x + e * h * dir, y + f * h, r0 * h, r1 * h, d * k]);
  const j = R() * 0.15;
  if (pose === 0) {
    L(0, 0.05, 0, 0.5, 0.16, 0.11, 0.9);
    L(-0.07, 0.05, -0.04, 0.48, 0.06, 0.07, 1.15); L(0.08, 0.05, 0.05, 0.48, 0.06, 0.07, 1.2);
    L(0, 0.52, 0.01, 0.74, 0.1, 0.13, 1.05);
    L(0.01, 0.78, 0.02, 0.84, 0.04, 0.04, 0.9);
    L(0.02, 0.88, 0.02, 0.93, 0.07, 0.065, 1.25);
    L(0.12, 0.76, 0.24, 0.66, 0.045, 0.04, 1.1); L(0.24, 0.66, 0.36, 0.72 + j, 0.04, 0.03, 1.25);
    L(-0.12, 0.76, -0.2, 0.6, 0.045, 0.04, 1.1); L(-0.2, 0.6, -0.3, 0.52, 0.04, 0.03, 1.2);
    L(-0.1, 0.74, 0.1, 0.5, 0.05, 0.06, 1.3);
    L(-0.14, 0.7, -0.22, 0.1, 0.06, 0.1, 0.6); L(0.14, 0.7, 0.24, 0.1, 0.06, 0.1, 0.6);
  } else if (pose === 1) {
    L(-0.15, 0.08, 0.3, 0.1, 0.12, 0.1, 0.7);
    L(-0.08, 0.25, 0.28, 0.36, 0.11, 0.08, 1.1); L(0.28, 0.36, 0.34, 0.05, 0.075, 0.05, 1.15);
    L(-0.1, 0.28, -0.03, 0.6, 0.12, 0.13, 1);
    L(0.0, 0.76, 0.01, 0.82, 0.085, 0.08, 1.2);
    L(0.02, 0.6, 0.18, 0.46, 0.05, 0.045, 1.3); L(0.18, 0.46, 0.36, 0.5 + j, 0.045, 0.035, 1.35);
    L(-0.12, 0.6, 0.15, 0.3, 0.06, 0.07, 1.25);
    L(-0.2, 0.55, -0.3, 0.1, 0.07, 0.1, 0.6);
  } else {
    L(-0.5, 0.15, 0.1, 0.18, 0.15, 0.12, 1);
    L(0.1, 0.18, 0.6, 0.1, 0.11, 0.07, 1.05); L(0.05, 0.22, 0.3, 0.38, 0.1, 0.08, 1.25); L(0.3, 0.38, 0.5, 0.12, 0.08, 0.06, 1.2);
    L(-0.45, 0.2, -0.62, 0.45, 0.15, 0.14, 1.05);
    L(-0.66, 0.66, -0.66, 0.72, 0.1, 0.1, 1.2);
    L(-0.55, 0.45, -0.3, 0.36, 0.06, 0.05, 1.35);
    L(-0.7, 0.4, -0.85, 0.1, 0.07, 0.06, 1);
  }
}

/** Heightfield relief carved over the tympanum triangle. */
function relief(b: Builder, cx: number, y: number, iw: number, ih: number, z: number, caps: Cap[], nu: number, nv: number, seed: number) {
  const H = (px: number, py: number) => {
    let h = 0;
    for (const c of caps) {
      const dx = c[2] - c[0], dy = c[3] - c[1], l2 = dx * dx + dy * dy || 1e-6;
      const t = Math.max(0, Math.min(1, ((px - c[0]) * dx + (py - c[1]) * dy) / l2));
      const r = c[4] + (c[5] - c[4]) * t, qx = px - c[0] - dx * t, qy = py - c[1] - dy * t, q = (qx * qx + qy * qy) / (r * r);
      if (q < 1) {
        const v = c[6] * Math.sqrt(1 - q) * (0.92 + 0.08 * Math.sin((qx * dy - qy * dx) / Math.sqrt(l2) / r * 7 + seed));
        h = Math.max(h, v) + Math.min(h, v) * 0.12;
      }
    }
    return h;
  };
  const i0 = b.count, W = nu + 1, e = iw * 2 / nu;
  const hs: number[] = [], ps: P2[] = [];
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const v = j / nv, u = i / nu * 2 - 1, hw = iw * (1 - v);
    const px = cx + u * hw, py = y + v * ih;
    const edge = Math.min(1, (1 - Math.abs(u)) * hw / 0.4);
    ps.push([px, py]); hs.push(H(px, py) * Math.max(0, edge));
  }
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
    const k = j * W + i, [px, py] = ps[k];
    const gx = (H(px + e * 0.5, py) - H(px - e * 0.5, py)) / e, gy = (H(px, py + e * 0.5) - H(px, py - e * 0.5)) / e;
    const l = Math.hypot(gx, gy, 1);
    b.vert(px, py, z + hs[k], -gx / l, -gy / l, 1 / l, px, py, 0.5 + 0.5 * Math.min(1, hs[k] / 0.6));
  }
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) { const a = i0 + j * W + i; b.quadI(a, a + 1, a + W + 1, a + W); }
}

/** Triangular pediment with raking mutule cornice and sculpted tympanum. */
export function pediment(b: Builder, cx: number, w: number, y: number, h: number, z: number, depth: number, s: Surf, roof: Surf, seed: number, rich: boolean) {
  const hw = w / 2, x0 = cx - hw, x1 = cx + hw, t = Math.max(0.55, h * 0.2), rec = b.lo ? 0 : rich ? 0.8 : 0.5;
  const k = h / hw, ov = 0.8;
  b.set(s);
  b.extrude([[x0, y], [x1, y], [cx, y + h]], z - depth, z - rec, { back: true, sides: false });
  b.with(roof, () => {
    const ex = hw + ov, ey = y - ov * k + 0.02;
    b.quad([cx + ex, ey, z], [cx + ex, ey, z - depth], [cx, y + h + 0.02, z - depth], [cx, y + h + 0.02, z]);
    b.quad([cx - ex, ey, z - depth], [cx - ex, ey, z], [cx, y + h + 0.02, z], [cx, y + h + 0.02, z - depth]);
  });
  // raking cornice, mitred at the apex and cut level at the eaves
  const pr = rich ? 1.1 : 0.8;
  const prof: P2[] = b.lo ? [[-rec, -t], [pr, -t * 0.6], [pr, 0.02], [-rec - 0.3, 0.02]]
    : [[-rec, -t], [0.05, -t], [0.15, -t * 0.85], [0.2, -t * 0.6], [pr * 0.85, -t * 0.55], [pr * 0.9, -t * 0.25], [pr, -t * 0.1], [pr, 0.02], [-0.05, 0.02]];
  const floorY = y - 0.15;
  for (const sd of [-1, 1]) {
    const P = (j: number, end: number): V3 => {
      const [o, dy] = prof[j];
      if (!end) return [cx, y + h + dy, z + o];
      const ex = Math.min(hw + ov, (h + dy + 0.15) / k);
      return [cx + sd * ex, Math.max(floorY, y + h + dy - ex * k), z + o];
    };
    for (let j = 0; j < prof.length - 1; j++) {
      const A = P(j, 0), B = P(j, 1), C = P(j + 1, 1), D = P(j + 1, 0);
      if (sd > 0) b.quad(A, B, C, D); else b.quad(B, A, D, C);
    }
    // end block
    const ea = cx + sd * (hw - 0.6), eb = cx + sd * (hw + ov);
    b.aabb(Math.min(ea, eb), y - 0.2, z - rec - 0.2, Math.max(ea, eb), y + 0.12, z + pr * 0.9, 't');
    if (b.hi) {
      const n = Math.floor(hw / (rich ? 1.5 : 1.2));
      for (let i = 0; i < n; i++) {
        const m = (i + 0.7) * (hw - 0.5) / n, yy = y + h - m * k - t * 0.55;
        b.aabb(cx + sd * m - 0.32, yy - 0.22, z + 0.1, cx + sd * m + 0.32, yy + 0.1, z + pr * 0.78, 'kt');
      }
    }
  }
  if (b.lo) return;
  const R = rng(seed), zb = z - rec, ih = h - t, iw = ih / k;
  const avail = (dx: number) => ih * (1 - Math.abs(dx) / iw);
  const caps: Cap[] = [];
  const yb = y;
  figure(caps, cx, yb, ih * 0.95, 1, 0, R);
  for (const sd of [-1, 1]) {
    // shields
    caps.push([cx + sd * ih * 0.36, yb + ih * 0.25, cx + sd * ih * 0.36, yb + ih * 0.42, ih * 0.15, ih * 0.15, 0.45]);
    let dx = ih * 0.66;
    while (dx < iw * 0.85) {
      const a = avail(dx + 0.2);
      if (a > ih * 0.36) { figure(caps, cx + sd * dx, yb, a, R() < 0.7 ? -sd : sd, 1, R); dx += a * 0.6; }
      else if (a > 0.5) { figure(caps, cx + sd * (dx + a * 0.8), yb, a * 1.15, sd, 2, R); dx += a * 1.7; }
      else break;
    }
    for (let j = 0; j < 16; j++) {
      const q = iw * (0.05 + R() * 0.85), a = avail(q), r = Math.min(0.6, a * 0.35) * (0.5 + R() * 0.6);
      const px = cx + sd * q, py = yb + R() * Math.max(0, a - r) * 0.6;
      caps.push([px, py, px + sd * r * 1.5, py + r * 0.5 * R(), r, r * 0.6, 0.25 + R() * 0.15]);
    }
  }
  const nu = rich ? b.q(110, 40, 0) : b.q(44, 20, 0), nv = rich ? b.q(26, 10, 0) : b.q(10, 5, 0);
  relief(b, cx, yb, iw, ih, zb + 0.01, caps, nu, nv, seed);
}

/** Carved roundel for metopes. */
export function roundel(b: Builder, x: number, y: number, z: number, r: number, alt: boolean) {
  if (!b.hi) return;
  const seg = 8;
  if (alt) {
    for (let i = 0; i < seg; i++) {
      const A = i / seg * PI * 2, B = (i + 1) / seg * PI * 2;
      const p = (a: number, k: number, d: number): V3 => [x + Math.cos(a) * r * k, y + Math.sin(a) * r * k, z + d];
      b.quad(p(A, 0.7, 0.08), p(A, 1, 0), p(B, 1, 0), p(B, 0.7, 0.08));
    }
    disc(b, x, y, z, r * 0.45, r * 0.45, 6, 0.12);
  } else {
    // crossed wreath motif
    for (const s of [-1, 1]) {
      const w = r * 0.22;
      b.quad([x - r, y - s * r * 0.8 + w, z], [x, y - s * 0, z + 0.1], [x + r, y + s * r * 0.8 + w, z], [x, y + w * 1.5, z + 0.02]);
      b.quad([x - r, y - s * r * 0.8 - w, z], [x, y - w * 1.5, z + 0.02], [x + r, y + s * r * 0.8 - w, z], [x, y, z + 0.1]);
    }
    disc(b, x, y, z + 0.02, r * 0.4, r * 0.4, 6, 0.14);
  }
}

/** Running Vitruvian scroll band. */
export function scrollBand(b: Builder, x0: number, x1: number, y: number, h: number, z: number) {
  if (b.lo) return;
  b.aabb(x0, y + h - 0.12, z - 0.1, x1, y + h, z + 0.1, 'k');
  b.aabb(x0, y, z - 0.1, x1, y + 0.1, z + 0.08, 'kb');
  if (!b.hi) return;
  const n = Math.max(1, Math.round((x1 - x0) / (h * 1.3))), w = (x1 - x0) / n, r = h * 0.36, cy = y + h / 2;
  for (let i = 0; i < n; i++) {
    const cx = x0 + (i + 0.5) * w;
    const seg = 7;
    for (let k = 0; k < seg; k++) {
      const f = (m: number, o: number): V3 => { const a = -PI / 2 + m / seg * PI * 1.7, rr = r * (1 - m / seg * 0.55) + o; return [cx + Math.cos(a) * rr, cy + Math.sin(a) * rr, z + (o > 0 ? 0.01 : 0.09)]; };
      b.quad(f(k, -0.08), f(k, 0.08), f(k + 1, 0.08), f(k + 1, -0.08));
    }
    b.quad([cx - w / 2, cy - r - 0.06, z + 0.01], [cx, cy - r - 0.06, z + 0.01], [cx, cy - r + 0.08, z + 0.09], [cx - w / 2, cy - r + 0.08, z + 0.09]);
  }
}

/** Finial / urn for the drum. */
export function finial(b: Builder, x: number, y: number, z: number, s: number) {
  if (b.lo) { b.cyl(x, y, z, 0.4 * s, 2.6 * s, 3, 0.05, false); return; }
  const p: P2[] = b.hi
    ? [[0.42, 0], [0.42, 0.25], [0.22, 0.4], [0.2, 0.6], [0.42, 0.95], [0.48, 1.35], [0.36, 1.7], [0.44, 1.8], [0.22, 2.0], [0.14, 2.2], [0.24, 2.4], [0.12, 2.65], [0.02, 3.0]]
    : [[0.4, 0], [0.22, 0.5], [0.48, 1.3], [0.2, 2.1], [0.02, 3.0]];
  b.lathe(x, y, z, p.map(([r, h]) => [r * s, h * s] as P2), b.q(8, 6, 4), { smooth: true });
}
