import { type Builder, type Surf, type P2, type V3, CUT, toPts, obb, rect, rng } from '../builder';
import { S, shade, metal, lamp, stairs, text3d, railing } from '../kit';
import type { LandmarkDef, Geo } from '../types';

const PI = Math.PI;
const WHITE = 0xe9e8e2;
const wood: Surf = S('paint', WHITE, { wear: 0.5, rough: 0.5, glow: 0.15 });
const woodDim: Surf = { ...wood, color: 0xd6d5cf, wear: 0.6 };
const brick: Surf = S('brick', 0xc8b0a8, { wear: 0.6 });
const coping: Surf = S('concrete', 0xb5b1a8, { wear: 0.7 });
const glass = (pw = 30, glow = 0.45): Surf => ({ kind: 'glazing', color: 0xf4f4f0, aux: pw, glow });
const WASH = 0xb9c2c4;
const wash: Surf = metal(WASH, 0.25, 0.22, { glow: 0.3, wear: 0.5 });
const clear: Surf = metal(0x4a5a52, 0.5, 0.1, { glow: 0.4, wear: 0.05 });
const JEWELS = [0x8a2622, 0x2c6a3c, 0x2a3f8c, 0xb07a2a];

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3, k = 1): V3 => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const dist = (a: V3, b: V3) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
type F = (u: number, v: number) => V3;
const nrm = (f: F, u: number, v: number): V3 => {
  const e = 2e-3;
  return norm(cross(sub(f(Math.min(1, u + e), v), f(Math.max(0, u - e), v)), sub(f(u, Math.min(1, v + e)), f(u, Math.max(0, v - e)))));
};

/** Raised bar along a polyline with given outward normals. */
function bar(b: Builder, pts: V3[], ns: V3[], w: number, d: number) {
  const n = pts.length;
  const ring: V3[][] = pts.map((p, i) => {
    const t = norm(sub(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]));
    const s = norm(cross(t, ns[i])), nn = ns[i];
    return [add(p, s, -w / 2), add(add(p, s, -w / 2), nn, d), add(add(p, s, w / 2), nn, d), add(p, s, w / 2)];
  });
  for (let i = 0; i < n - 1; i++) {
    const A = ring[i], B = ring[i + 1];
    // s = t x n ; going along t, left side is -s
    if (b.hi) { b.quad(A[0], A[1], B[1], B[0]); b.quad(A[2], A[3], B[3], B[2]); }
    b.quad(A[1], A[2], B[2], B[1]);
  }
}

/** Glazed parametric surface with real ribs. f must wind so u x v points outward. */
function glazed(b: Builder, f: F, o: { ribs: number; rows?: number; nv?: number; nu?: number; major?: number; pw?: number; glow?: number; washK?: number; seed?: number; w?: number; ends?: boolean }) {
  const nv = o.nv ?? b.q(10, 6, 3), nu = o.nu ?? 1;
  let lu = 0, lv = 0;
  for (let i = 0; i < 8; i++) { lu += dist(f(i / 8, 0.05), f((i + 1) / 8, 0.05)); lv += dist(f(0.5, i / 8), f(0.5, (i + 1) / 8)); }
  // One shader cell per real pane. A small aux widens the mullion share, which reads closer to this
  // heavily whitewashed house.
  const aux = o.pw ?? 24, pw = aux / 100;
  const rows = o.rows ?? Math.max(2, Math.round(lv / 0.7));
  const major = o.major ?? 4, w = o.w ?? 0.05;
  const g = glass(aux, o.glow ?? 0.45);
  b.set(g);
  b.grid(nu, nv, f, { su: o.ribs * pw, sv: rows * pw * 1.6 });
  // Whitewash over the upper part of each course; the glazing stays visible along the lap.
  if (o.washK) {
    const R = rng(o.seed ?? 1);
    const n = b.lo ? nv : rows;
    const groups = b.lo ? 1 : Math.max(1, Math.round(o.ribs / major));
    const off = b.q(0.02, 0.05, 0.06);
    const P = (u: number, v: number): V3 => add(f(u, v), nrm(f, u, v), off);
    const k = Math.min(0.8, o.washK + 0.12);
    for (let gi = 0; gi < groups; gi++) {
      const u0 = gi / groups, u1 = (gi + 1) / groups, tone = 0.97 + R() * 0.06;
      for (let j = 0; j < n; j++) {
        b.set({ ...wash, color: shade(WASH, tone * (0.96 + R() * 0.08)) });
        const v1 = (j + 0.97) / n, v0 = (j + 0.97 - k) / n;
        b.quad(P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1), undefined, [0.82, 0.82, 1, 1]);
      }
    }
  }
  b.set(wood);
  const step = b.q(1, 2, major);
  for (let i = 0; i <= o.ribs; i++) {
    if ((i === 0 || i === o.ribs) && !o.ends) continue;
    if (b.lo && i > 0 && i < o.ribs && o.ribs < 12) continue;
    const big = i % major === 0;
    if (!big && i % step) continue;
    const u = i / o.ribs, pts: V3[] = [], ns: V3[] = [];
    for (let j = 0; j <= nv; j++) { pts.push(f(u, j / nv)); ns.push(nrm(f, u, j / nv)); }
    bar(b, pts, ns, big ? w * 2.6 : b.hi ? w : w * 1.6, big ? w * 2.4 : w * 0.9);
  }
  if (o.rows && !b.lo) for (let j = 1; j < rows; j++) {
    if (!b.hi && j % 2) continue;
    const v = j / rows, pts: V3[] = [], ns: V3[] = [], m = Math.max(1, nu);
    for (let i = 0; i <= m; i++) { pts.push(f(i / m, v)); ns.push(nrm(f, i / m, v)); }
    bar(b, pts, ns, w * 0.6, w * 0.7);
  }
}

/** Smooth interpolation through profile control points. */
function curve(c: P2[]): (t: number) => P2 {
  return (t) => {
    const n = c.length - 1, x = Math.min(n - 1e-6, Math.max(0, t * n)), i = Math.floor(x), s = x - i;
    const p0 = c[Math.max(0, i - 1)], p1 = c[i], p2 = c[i + 1], p3 = c[Math.min(n, i + 2)];
    const k = (a: number, b: number, d: number, e: number) => 0.5 * (2 * b + (d - a) * s + (2 * a - 5 * b + 4 * d - e) * s * s + (3 * b - a - 3 * d + e) * s * s * s);
    return [k(p0[0], p1[0], p2[0], p3[0]), k(p0[1], p1[1], p2[1], p3[1])];
  };
}

function finial(b: Builder, x: number, y: number, z: number, s: number) {
  b.set(wood);
  if (b.lo) { b.cyl(x, y, z, 0.15 * s, 1.2 * s, 4, 0.02, false); return; }
  const p: P2[] = [[0.2, 0], [0.12, 0.15], [0.08, 0.3], [0.16, 0.45], [0.07, 0.6], [0.04, 1.0], [0.09, 1.08], [0.01, 1.25]];
  b.lathe(x, y, z, (b.hi ? p : [p[0], p[2], p[3], p[7]]).map(([r, h]) => [r * s, h * s] as P2), b.q(8, 5, 4), { smooth: true });
}

/** Pierced cresting along a line. */
function crest(b: Builder, a: V3, c: V3, h = 0.45) {
  const L = dist(a, c), d = norm(sub(c, a));
  b.set(wood);
  b.beam(add(a, [0, 0.05, 0]), add(c, [0, 0.05, 0]), 0.3, 0.14);
  if (b.lo) return;
  const up = (p: V3, k: number): V3 => [p[0], p[1] + k, p[2]];
  b.with({ ...wood, kind: 'cutout', aux: CUT.spindles }, () => b.quad(up(a, 0.1), up(c, 0.1), up(c, h * 0.75), up(a, h * 0.75), [[0, 0], [L * 0.5, 0], [L * 0.5, 0.3], [0, 0.3]]));
  b.beam(up(a, h * 0.7), up(c, h * 0.7), 0.06, 0.06);
  if (b.hi) {
    const n = Math.floor(L / 0.3);
    for (let i = 0; i <= n; i++) {
      const p = up(add(a, d, i * L / n), h * 0.7), t = up(p, h * (i % 2 ? 0.35 : 0.5)), l = add(p, d, -0.09), r = add(p, d, 0.09);
      b.face(l, r, t); b.face(r, l, t);
    }
  }
}

/** Coloured diamond transom band in the wall frame. */
function transom(b: Builder, x0: number, x1: number, y: number, h: number, z = 0, seed = 0) {
  b.set(wood);
  if (!b.lo) { b.aabb(x0, y - 0.06, z - 0.05, x1, y + 0.04, z + 0.08, 'k');
  b.aabb(x0, y + h - 0.04, z - 0.05, x1, y + h + 0.06, z + 0.08, 'k'); }
  if (b.lo) { b.set(metal(0x4a3a50, 0.3, 0.2, { glow: 0.6 })); b.panel(x0, y, x1, y + h, z); return; }
  const n = Math.max(1, Math.round((x1 - x0) / (h * 1.5))), w = (x1 - x0) / n, cy = y + h / 2;
  b.set(metal(0x2e2a2c, 0.3, 0.15, { glow: 0.5 })); b.panel(x0, y, x1, y + h, z);
  for (let i = 0; i < n; i++) {
    const cx = x0 + (i + 0.5) * w, zz = z + 0.01;
    b.set(metal(JEWELS[(i + seed) % 4], 0.3, 0.15, { glow: 1 }));
    b.quad([cx - w / 2, cy, zz], [cx, y, zz], [cx + w / 2, cy, zz], [cx, y + h, zz]);
    if (b.hi) {
      b.set(wood);
      const P: V3[] = [[cx - w / 2, cy, z + 0.02], [cx, y, z + 0.02], [cx + w / 2, cy, z + 0.02], [cx, y + h, z + 0.02]];
      for (let k = 0; k < 4; k++) {
        const A = P[k], B = P[(k + 1) % 4];
        b.quad([A[0], A[1] - 0.018, A[2]], [B[0], B[1] - 0.018, B[2]], [B[0], B[1] + 0.018, B[2]], [A[0], A[1] + 0.018, A[2]]);
      }
    }
  }
}

/** Row of round-headed lights in the wall frame. */
function lights(b: Builder, x0: number, x1: number, y0: number, y1: number, o: { pitch?: number; opaque?: (i: number, n: number) => boolean; z?: number; rails?: number; s?: Surf } = {}) {
  const z = o.z ?? 0, n = Math.max(1, Math.round((x1 - x0) / (o.pitch ?? 0.45))), w = (x1 - x0) / n;
  const g = o.s ?? glass(Math.round(w * 100), 0.5);
  b.set(g); b.panel(x0, y0, x1, y1, z, [[0, 0], [n * Math.round(w * 100) / 100, 0], [n * Math.round(w * 100) / 100, y1 - y0], [0, y1 - y0]]);
  if (o.opaque) { b.set(woodDim); for (let i = 0; i < n; i++) if (o.opaque(i, n)) b.panel(x0 + i * w, y0, x0 + (i + 1) * w, y1, z + 0.01); }
  b.set(wood);
  if (!b.lo) { b.aabb(x0, y0, z - 0.02, x1, y0 + 0.1, z + 0.12, 'kb');
  b.aabb(x0, y1 - 0.08, z - 0.02, x1, y1, z + 0.12, 'k'); }
  const step = b.q(1, 2, 8);
  for (let i = 0; i <= n; i += step) { const x = x0 + i * w; b.aabb(x - 0.03, y0, z, x + 0.03, y1, z + 0.09, b.hi ? 'kbt' : 'kbtlr'); }
  if (b.lo) return;
  const rails = o.rails ?? 2;
  for (let j = 1; j <= rails; j++) { const y = y0 + (y1 - y0) * j / (rails + 1); b.aabb(x0, y - 0.025, z, x1, y + 0.025, z + 0.06, b.hi ? 'klr' : 'kbtlr'); }
  if (b.hi) {
    const r = w / 2, ys = y1 - 0.08 - r;
    for (let i = 0; i < n; i++) {
      const cx = x0 + (i + 0.5) * w;
      for (const s of [-1, 1]) for (let k = 0; k < 3; k++) {
        const A = k / 3 * PI / 2, B = (k + 1) / 3 * PI / 2;
        const p: V3 = [cx + s * Math.cos(A) * r, ys + Math.sin(A) * r, z + 0.04], q: V3 = [cx + s * Math.cos(B) * r, ys + Math.sin(B) * r, z + 0.04], c: V3 = [cx + s * r, y1 - 0.08, z + 0.04];
        if (s > 0) b.face(p, c, q); else b.face(q, c, p);
      }
    }
  }
}

function bracket(b: Builder, x: number, y: number, z: number, s: number, rot = 0) {
  if (!b.hi) return;
  b.push(); b.move(x, y, z, rot - PI / 2);
  b.extrude([[0, 0], [0, -s * 1.6], [s * 0.25, -s * 1.6], [s * 0.3, -s], [s * 0.55, -s * 0.7], [s * 0.6, -s * 0.4], [s, -s * 0.3], [s, 0]], -0.035, 0.035, { back: true });
  b.pop();
}

function door(b: Builder, cx: number, y: number, w: number, h: number, z = 0) {
  b.set(clear); b.panel(cx - w / 2, y, cx + w / 2, y + h, z + 0.02);
  b.set(wood);
  const zz = z + 0.08;
  b.aabb(cx - w / 2 - 0.1, y, z, cx - w / 2 + 0.06, y + h + 0.1, zz, 'kb'); b.aabb(cx + w / 2 - 0.06, y, z, cx + w / 2 + 0.1, y + h + 0.1, zz, 'kb');
  b.aabb(cx - w / 2, y + h - 0.08, z, cx + w / 2, y + h + 0.1, zz, 'k');
  b.aabb(cx - w / 2, y, z, cx + w / 2, y + 0.5, zz, 'kb');
  b.aabb(cx - 0.06, y, z, cx + 0.06, y + h, zz, 'kbt');
  if (b.hi) {
    for (const s of [-1, 1]) for (const k of [1, 2]) { const x = cx + s * w / 6 * k; b.aabb(x - 0.02, y + 0.5, z, x + 0.02, y + h, zz - 0.02, 'kbt'); }
    for (const k of [0.45, 0.7]) b.aabb(cx - w / 2, y + h * k, z, cx + w / 2, y + h * k + 0.04, zz - 0.02, 'klr');
  }
}

/** Gabled Victorian hood / dormer front. Frame: centred on x, front at z=0, extending back by depth. */
function hood(b: Builder, w: number, y0: number, eave: number, rise: number, depth: number, o: { over?: number; opaque?: boolean; jewels?: boolean; roof?: boolean; n?: number } = {}) {
  const hw = w / 2, ov = o.over ?? 0.35, k = rise / hw;
  const n = o.n ?? Math.max(3, Math.round(w / 0.42));
  // front glazing following the gable
  b.set(o.opaque ? woodDim : glass(200, 0.5));
  const top = (x: number) => eave + rise * (1 - Math.abs(x) / hw) - 0.15;
  if (o.opaque) b.extrude([[-hw, y0], [hw, y0], [hw, eave], [0, eave + rise], [-hw, eave]], -0.05, 0, { sides: false });
  else {
    // one shader cell per light, stretched so the mullions stay thin
    const cw = w / n;
    for (let i = 0; i < n; i++) {
      const a = -hw + i * cw, c = a + cw, m = (a + c) / 2;
      const T = (x: number) => eave + rise * (1 - Math.abs(x) / hw);
      const V = (x: number, y: number) => b.vert(x, y, 0, 0, 0, 1, (i + (x - a) / cw) * 2, (y - y0) / 1.2 * 3.2);
      for (const [p, q] of [[a, m], [m, c]]) b.quadI(V(p, y0), V(q, y0), V(q, T(q)), V(p, T(p)));
    }
  }
  b.set(wood);
  for (const s of [-1, 1]) {
    b.aabb(s * hw - 0.1, y0, -depth, s * hw + 0.1, eave, 0.1, 'bt');
    bracket(b, s * hw, eave - 0.05, 0.1, ov + 0.15);
  }
  if (!b.lo) for (let i = 1; i < n; i++) { const x = -hw + w * i / n; b.aabb(x - 0.03, y0, 0, x + 0.03, top(x), 0.09, 'kbt'); }
  if (!b.lo && !o.opaque) {
    b.aabb(-hw, eave - 0.05, 0, hw, eave + 0.02, 0.05, 'klr');
    if (b.hi) { const r = w / n / 2; for (let i = 0; i < n; i++) { const cx = -hw + (i + 0.5) * 2 * r, ys = top(Math.abs(cx) + r) - r - 0.05; for (let k2 = 0; k2 < 6; k2++) { const A = k2 / 6 * PI, B = (k2 + 1) / 6 * PI; b.quad([cx + Math.cos(B) * r, ys + Math.sin(B) * r, 0.04], [cx + Math.cos(A) * r, ys + Math.sin(A) * r, 0.04], [cx + Math.cos(A) * r, top(cx + Math.cos(A) * r) + 0.1, 0.04], [cx + Math.cos(B) * r, top(cx + Math.cos(B) * r) + 0.1, 0.04]); } } }
  }
  // bargeboards
  const ex = hw + ov, ey = eave - ov * k, zf = ov;
  for (const s of [-1, 1]) {
    const A: P2 = [0, eave + rise], B: P2 = [s * ex, ey];
    const q: P2[] = [[A[0], A[1] - 0.2], [B[0], B[1] - 0.2], [B[0], B[1] + 0.08], [A[0], A[1] + 0.08]];
    b.extrude(q, zf - 0.06, zf, { back: true });
    // infill above glazing
    b.extrude([[0, eave + rise], [s * hw, eave], [s * hw, eave - 0.12], [0, eave + rise - 0.3]], 0, 0.05);
    if (b.hi) {
      const m = Math.floor(ex / 0.16);
      for (let i = 1; i < m; i++) { const x = s * i * ex / m, y = eave + rise - Math.abs(x) * k - 0.2; b.aabb(x - 0.03, y - 0.14, zf - 0.05, x + 0.03, y + 0.05, zf - 0.01, 'kt'); }
      // acroterion at the eave
      b.extrude([[s * ex, ey], [s * (ex + 0.12), ey + 0.35], [s * (ex - 0.05), ey + 0.5], [s * (ex - 0.3), ey + 0.25]], zf - 0.05, zf, { back: true });
    }
    if (o.jewels && !b.lo) for (let i = 0; i < 3; i++) {
      b.set(metal(JEWELS[i], 0.3, 0.15, { glow: 1 }));
      b.panel(s * (hw - 0.2) - 0.06, y0 + 0.3 + i * 0.45, s * (hw - 0.2) + 0.06, y0 + 0.65 + i * 0.45, 0.07);
      b.set(wood);
    }
  }
  if (o.roof !== false) {
    for (const s of [-1, 1]) {
      const f: F = (u, v) => { const t = s > 0 ? u : 1 - u; return [s * ex * (1 - v), ey + 0.06 + (rise + ov * k) * v, zf - t * (depth + zf)]; };
      glazed(b, f, { ribs: Math.max(2, Math.round((depth + zf) / 0.45)), nv: 1, rows: 3, major: 3, washK: 0.5, seed: 5 + s });
    }
    b.set(wood); b.aabb(-0.08, eave + rise, -depth, 0.08, eave + rise + 0.16, zf);
  }
  finial(b, 0, eave + rise, zf - 0.05, 0.8);
}

// ---------------- central pavilion ----------------
const AP = 8.6; // apothem
const EAVE = 5.6;
const octR = (ap: number) => ap / Math.cos(PI / 8);
/** Point on octagon face i (0 = south), u across 0..1, apothem ap. */
function octPt(i: number, u: number, ap: number, y: number, n = 8): V3 {
  const a = i / n * PI * 2, hw = ap * Math.tan(PI / n), t = (u * 2 - 1) * hw;
  const ca = Math.cos(a), sa = Math.sin(a);
  return [sa * ap + ca * t, y, ca * ap - sa * t];
}
const octPoly = (ap: number, n = 8): P2[] => Array.from({ length: n }, (_, i) => { const p = octPt(i, 0, ap, 0, n); return [p[0], p[2]] as P2; });
const onFace = (b: Builder, i: number, ap: number, fn: (w: number) => void, n = 8) => { const p = octPt(i, 0.5, ap, 0, n); b.at(p[0], 0, p[2], i / n * PI * 2, () => fn(2 * ap * Math.tan(PI / n))); };

function corniceRing(b: Builder, ap: number, y: number, p = 0.3, n = 8) {
  b.set(wood);
  b.sweep(octPoly(ap, n), y, b.lo ? [[0, 0], [p, 0.2], [p, 0.35], [-0.1, 0.35]] : [[0, 0], [p * 0.4, 0.05], [p * 0.5, 0.15], [p, 0.22], [p, 0.36], [-0.15, 0.4]]);
  if (b.hi) for (let i = 0; i < n; i++) onFace(b, i, ap, (w) => {
    const m = Math.round(w / 0.3);
    for (let k = 0; k < m; k++) { const x = -w / 2 + (k + 0.5) * w / m; b.aabb(x - 0.05, y + 0.04, 0, x + 0.05, y + 0.2, p * 0.8, 'kt'); }
  }, n);
}

function pavilion(b: Builder) {
  for (let i = 0; i < 8; i++) onFace(b, i, AP, (w) => {
    const R = rng(100 + i);
    const open = Array.from({ length: 20 }, (_, k) => k % 7 > 2 || R() < 0.1);
    lights(b, -w / 2, w / 2, 0, EAVE - 0.55, { pitch: 0.5, rails: 3, opaque: (k) => open[k % 20] || i === 4 });
    transom(b, -w / 2, w / 2, EAVE - 0.48, 0.36, 0, i);
    b.set(wood);
    for (const x of [-w / 2, 0, w / 2]) b.aabb(x - 0.13, 0, -0.1, x + 0.13, EAVE, 0.2, 'b');
  });
  corniceRing(b, AP, EAVE - 0.08, 0.3);
  b.solidCyl(0, 0, AP + 0.3, -1, EAVE + 0.3);
  b.light(0, 6, AP + 6, 0xffc890, { intensity: 25, range: 22, glare: 0 });
}

const CL = 4.8, CL0 = 9.2, CL1 = 11.0;
function lowerRoof(b: Builder) {
  const pr = curve([[AP + 0.15, EAVE + 0.28], [AP - 0.35, EAVE + 1.3], [AP - 1.2, EAVE + 2.3], [AP - 2.4, EAVE + 3.1], [CL + 0.1, CL0]]);
  for (let i = 0; i < 8; i++) {
    const f: F = (u, v) => { const [r, y] = pr(v); return octPt(i, u, r, y); };
    glazed(b, f, { ribs: 14, rows: 7, major: 7, ends: true, washK: 0.55, seed: 20 + i });
    if (i % 2 === 0) onFace(b, i, AP - 0.9, () => {
      b.set(wood); b.aabb(-1.2, EAVE + 0.2, -3.2, 1.2, EAVE + 2.5, -0.05, 'bf');
      hood(b, 2.4, EAVE + 0.3, EAVE + 2.5, 0.8, 3.2, { opaque: true, jewels: true, n: 6 });
      crest(b, [0, EAVE + 3.4, 0], [0, EAVE + 3.4, -3.2], 0.35);
    });
  }
  b.solidCyl(0, 0, octR(AP), EAVE, CL0 + 3.5, { gable: 0.8 });
  // clerestory
  for (let i = 0; i < 8; i++) onFace(b, i, CL, (w) => {
    b.set(woodDim); b.panel(-w / 2, CL0 - 0.4, w / 2, CL1, 0);
    b.set(glass(40, 0.6)); b.panel(-w / 2 + 0.2, CL0 + 0.5, w / 2 - 0.2, CL1 - 0.4, 0.01);
    b.set(wood);
    for (const x of [-w / 2, 0, w / 2]) b.aabb(x - 0.1, CL0 - 0.4, -0.05, x + 0.1, CL1, 0.12, 'b');
    for (const y of [CL0 + 0.4, CL1 - 0.45]) b.aabb(-w / 2, y, 0, w / 2, y + 0.12, 0.1, 'k');
    if (!b.lo) b.with({ ...wood, kind: 'cutout', aux: CUT.lattice }, () => b.panel(-w / 2, CL0 + 0.5, w / 2, CL1 - 0.4, 0.06, [[0, 0], [w * 0.6, 0], [w * 0.6, 0.7], [0, 0.7]]));
    // flying scroll buttress at the corner
    if (!b.lo) {
      b.push(); b.move(w / 2, CL0 - 0.3, 0, PI / 8 - PI / 2);
      b.extrude([[0, 0], [1.5, -0.3], [1.4, 0.15], [0.9, 0.3], [0.5, 0.7], [0.25, 1.3], [0, 1.5]], -0.06, 0.06, { back: true });
      b.pop();
      finial(b, w / 2 + 0.45, CL0 - 0.2, 1.1, 0.7);
    }
  });
  corniceRing(b, CL, CL1 - 0.1, 0.35);
  b.solidCyl(0, 0, CL + 0.2, CL0 - 1, CL1 + 0.3);
}

function dome(b: Builder) {
  const y0 = CL1 + 0.28, R0 = CL + 0.2;
  const lower = curve([[R0, y0], [R0 - 0.08, y0 + 1.1], [R0 - 0.5, y0 + 2.1], [R0 - 1.3, y0 + 2.9]]);
  const y1 = y0 + 2.9, R1 = R0 - 1.3;
  const upper = curve([[R1 - 0.05, y1 + 0.15], [R1 - 1.1, y1 + 0.8], [R1 - 2.2, y1 + 1.25], [0.7, y1 + 1.9]]);
  for (let i = 0; i < 8; i++) {
    glazed(b, (u, v) => { const [r, y] = lower(v); return octPt(i, u, r, y); }, { ribs: 10, rows: 6, major: 5, ends: true, washK: 0.55, seed: 40 + i, glow: 0.55 });
    glazed(b, (u, v) => { const [r, y] = upper(v); return octPt(i, u, r, y); }, { ribs: 6, rows: 4, major: 3, ends: true, nv: b.q(8, 5, 3), washK: 0.55, seed: 60 + i, glow: 0.55 });
  }
  b.set(wood); b.sweep(octPoly(R1), y1 - 0.08, [[0, 0], [0.12, 0.05], [0.12, 0.2], [-0.15, 0.28]]);
  if (!b.lo) {
    const ring = octPoly(R1 + 0.05);
    railing(b, [...ring, ring[0]].map(([x, z]) => [x, y1 + 0.15, z] as V3), 0.5, wood, CUT.bars);
  }
  b.solidCyl(0, 0, R0 + 0.2, y0 - 0.5, y1 + 2.2, { gable: 0.75 });
}

function cupola(b: Builder) {
  const y = CL1 + 0.28 + 2.9 + 1.75;
  b.set(wood);
  b.lathe(0, y, 0, [[1.0, 0], [0.95, 0.3], [0.6, 0.55], [0.55, 0.8], [0.7, 0.9], [0.7, 1.0], [0.5, 1.05]], 8, { flat: true, rot: PI / 8 });
  b.set(lamp(0xc8b090, 0.8)); b.cyl(0, y + 1.05, 0, 0.36, 0.8, 8, 0.36, false);
  b.set(wood);
  if (!b.lo) for (let i = 0; i < 8; i++) { const a = i / 8 * PI * 2; b.box(Math.cos(a) * 0.48, y + 1.0, Math.sin(a) * 0.48, 0.09, 0.9, 0.09, 'bt'); }
  b.lathe(0, y + 1.85, 0, [[0.65, 0], [0.65, 0.12], [0.45, 0.2], [0.42, 0.5], [0.2, 0.85], [0.1, 1.1], [0.16, 1.2], [0.06, 1.35], [0.05, 1.8]], b.q(12, 8, 6), { bottom: true });
  b.sphere(0, y + 3.75, 0, 0.14, b.q(10, 6, 4));
  b.solidCyl(0, 0, 0.7, y - 0.5, y + 3);
}

// ---------------- vestibule ----------------
function vestibule(b: Builder) {
  const hw = 3.95, z0 = AP - 0.2, z1 = 15.6, E = 3.1, rise = 1.5;
  // walls
  b.at(0, 0, z1, 0, () => {
    for (const s of [-1, 1]) {
      const [a, c] = s < 0 ? [-hw, -1.6] : [1.6, hw];
      lights(b, a, c, 0, E - 0.45, { pitch: 0.47, rails: 2, opaque: (i, n) => (s < 0 ? i < 2 : i >= n - 2) });
      transom(b, a, c, E - 0.4, 0.3, 0, s + 1);
      b.set(wood); b.aabb(s * hw - 0.12, 0, -0.12, s * hw + 0.12, E, 0.12, 'b');
      bracket(b, s * hw, E, 0.1, 0.35);
    }
    door(b, 0, 0, 2.0, 2.5, -0.6);
    b.set(woodDim); b.panel(-1.6, 0, 1.6, E, -0.62);
    for (const s of [-1, 1]) b.aabb(s * 1.6 - 0.06, 0, -0.65, s * 1.6 + 0.06, E, 0, 'b');
  });
  for (const s of [-1, 1]) b.at(s * hw, 0, (z0 + z1) / 2, s * PI / 2, () => {
    const l = (z1 - z0) / 2;
    lights(b, -l, l, 0, E - 0.45, { pitch: 0.47, rails: 2, opaque: (i) => i % 5 < 2 });
    transom(b, -l, l, E - 0.4, 0.3, 0, 2);
    b.set(wood); b.aabb(-0.1, 0, -0.1, 0.1, E, 0.12, 'b');
  });
  b.set(wood); b.sweep([[-hw, z0], [-hw, z1], [hw, z1], [hw, z0]], E - 0.05, [[0, 0], [0.3, 0.1], [0.32, 0.22], [0, 0.25]], false);
  // hipped curved roof
  const ov = 0.3, W = hw + ov, Z = z1 + ov, yb = E + 0.18, ins = W - 1.2;
  const prof = (v: number): P2 => [ins * v, yb + rise * (1 - Math.pow(1 - v, 1.5))];
  glazed(b, (u, v) => { const [d, y] = prof(v); return [(u * 2 - 1) * (W - d), y, Z - d]; }, { ribs: 16, nv: b.q(6, 4, 2), rows: 4, major: 4, ends: true, washK: 0.5, seed: 3 });
  glazed(b, (u, v) => { const [d, y] = prof(v); return [W - d, y, Z - d + (z0 - 1 - (Z - d)) * u]; }, { ribs: 16, nv: b.q(6, 4, 2), rows: 4, major: 4, washK: 0.5, seed: 4 });
  glazed(b, (u, v) => { const [d, y] = prof(v); return [-W + d, y, z0 - 1 + (Z - d - (z0 - 1)) * u]; }, { ribs: 16, nv: b.q(6, 4, 2), rows: 4, major: 4, washK: 0.5, seed: 6 });
  b.set(wood); b.floor(-1.2, z0 - 1, 1.2, Z - ins, yb + rise);

  // projecting porch with sign and gable
  const pz = 17.0, pw = 3.2;
  b.at(0, 0, pz, 0, () => {
    b.set(wood);
    b.aabb(-pw / 2 - 0.1, 2.75, -1.6, pw / 2 + 0.1, 2.95, 0.15, '');
    b.set({ ...woodDim, color: 0xd4d6d2, wear: 0.3, glow: 0.4 }); b.aabb(-pw / 2, 2.95, -1.5, pw / 2, 3.5, 0.08, 'bt');
    b.set(wood); b.aabb(-pw / 2 - 0.12, 3.5, -1.6, pw / 2 + 0.12, 3.62, 0.18, '');
    b.set(S('paint', 0x15181a, { glow: 0, wear: 0 }));
    if (!b.lo) { b.push(); b.move(0, 3.1, 0.08); b.scale(0.62, 1, 1); text3d(b, 'CONSERVATORY OF FLOWERS', 0, 0, 0, 0.24, { weight: 0.15, depth: 0.02, track: 0.95 }); b.pop(); }
    for (const s of [-1, 1]) {
      b.at(s * pw / 2, 0, -0.7, s * PI / 2, () => transom(b, -0.65, 0.65, 3.08, 0.3, 0.01, 1));
      b.set(wood);
      b.box(s * pw / 2, 0, 0, 0.16, 2.75, 0.16);
      bracket(b, s * pw / 2, 2.75, -0.05, 0.5, s > 0 ? -PI / 2 : PI / 2);
      bracket(b, s * pw / 2, 2.75, -1.3, 0.5);
      b.aabb(s * pw / 2 - 0.05, 0, -1.45, s * pw / 2 + 0.05, 2.75, -0.9, 'b');
      // side wall of the gable
      b.at(s * pw / 2, 0, -3.2, s * PI / 2, () => lights(b, -3.2, 3.2, 3.6, 5.1, { pitch: 0.45, rails: 1, opaque: (i) => i > 3 }));
    }
    hood(b, pw, 3.62, 5.1, 1.05, 7.5, { over: 0.5, n: 7 });
  });
  b.light(0, 2.6, pz - 0.5, 0xffd0a0, { intensity: 10, range: 12, glare: 0.4 });
  b.solid(0, (z0 + z1) / 2, hw * 2, z1 - z0, -1, E + 0.2);
  b.solid(0, (z0 + z1) / 2 - 1, hw * 2, z1 - z0, E, E + rise + 0.2, { gable: rise / hw });
  b.solid(0, pz - 3.7, pw, 7.5, 2.75, 6.15, { gable: 0.65 });
}

// ---------------- wings ----------------
const WH = 5.5, KNEE = 0.9, RISE = 3.9;
const vprof = (t: number): P2 => { // t 0 eave .. 1 ridge -> [inset fraction, height]
  const a = t * PI / 2;
  return [1 - Math.cos(a), RISE * Math.pow(Math.sin(a), 0.95)];
};

function knee(b: Builder, len: number) {
  b.set(woodDim); b.panel(0, 0, len, KNEE);
  b.set(wood);
  if (!b.lo) b.aabb(0, KNEE - 0.08, -0.05, len, KNEE + 0.04, 0.1, 'k');
  if (!b.lo) {
    const n = Math.max(1, Math.round(len / 1.1)), w = len / n;
    for (let i = 0; i < n; i++) {
      const x = i * w;
      if (b.hi) { b.aabb(x - 0.05, 0, 0, x + 0.05, KNEE, 0.06, 'kbt'); b.aabb(x + 0.18, 0.2, 0, x + w - 0.18, KNEE - 0.25, 0.03, 'k'); }
      else b.panel(x - 0.05, 0, x + 0.05, KNEE, 0.03);
    }
  }
}

function wing(b: Builder, x0: number, x1: number, seed: number) {
  const L = x1 - x0, ribs = Math.round(L / 0.55);
  for (const s of [1, -1]) {
    glazed(b, (u, v) => { const [d, y] = vprof(v); return [s > 0 ? x0 + L * u : x1 - L * u, KNEE + y, s * WH * (1 - d)]; }, { ribs, rows: 10, major: 5, nv: b.q(10, 6, 4), washK: 0.55, seed: seed + s, ends: true });
    b.at(s > 0 ? x0 : x1, 0, s * WH, s > 0 ? 0 : PI, () => knee(b, L));
  }
  // end caps (hidden unless a neighbour falls)
  b.set(woodDim);
  const cap: P2[] = [];
  for (let i = 0; i <= 8; i++) { const [d, y] = vprof(i / 8); cap.push([WH * (1 - d), KNEE + y]); }
  const shape: P2[] = [[-WH, 0], [WH, 0], ...cap, ...cap.slice(0, 8).reverse().map(([x, y]) => [-x, y] as P2)];
  b.at(x1 - 0.05, 0, 0, PI / 2, () => b.extrude(shape, 0, 0));
  b.at(x0 + 0.05, 0, 0, -PI / 2, () => b.extrude(shape, 0, 0));
  crest(b, [x0, KNEE + RISE, 0], [x1, KNEE + RISE, 0]);
  b.solid((x0 + x1) / 2, 0, WH * 2, L, -1, KNEE + RISE + 0.8, { gable: (RISE + 0.8) / WH, rot: PI / 2 });
}

/** End pavilion: cross vault running south, hipped at both ends. */
const EZ0 = -5.5, EZ1 = 14.8;
function endPavilion(b: Builder, cx: number, seed: number) {
  const H = WH, zc0 = 0, zc1 = EZ1 - H, ribs = Math.round((zc1 - zc0) / 0.55);
  for (const s of [1, -1]) {
    glazed(b, (u, v) => { const [d, y] = vprof(v); return [cx + s * H * (1 - d), KNEE + y, s > 0 ? zc1 - (zc1 - zc0) * u : zc0 + (zc1 - zc0) * u]; }, { ribs, rows: 10, major: 5, washK: 0.55, seed: seed + s });
    b.at(cx + s * H, 0, s > 0 ? zc1 : zc0, s * PI / 2, () => knee(b, zc1 - zc0));
  }
  // hipped ends with chamfered corners
  for (const [zc, a0] of [[zc1, 0], [zc0, PI]] as P2[]) {
    b.at(cx, 0, zc, a0, () => {
      const ring = (r: number): P2[] => { const c = Math.min(r * 0.6, 1.8 * r / H + 0.01); return [[-r, 0], [-r, r - c], [-r + c, r], [r - c, r], [r, r - c], [r, 0]]; };
      const base = ring(H);
      for (let i = 0; i < 5; i++) {
        const L = Math.hypot(base[i + 1][0] - base[i][0], base[i + 1][1] - base[i][1]);
        glazed(b, (u, v) => {
          const [d, y] = vprof(v), q = ring(Math.max(0.05, H * (1 - d)));
          return [q[i][0] + (q[i + 1][0] - q[i][0]) * u, KNEE + y, q[i][1] + (q[i + 1][1] - q[i][1]) * u];
        }, { ribs: Math.max(3, Math.round(L / 0.55)), rows: 10, major: 5, ends: true, washK: 0.55, seed: seed + 10 + i });
        b.edge(base[i], base[i + 1], 0, (l) => knee(b, l));
      }
    });
  }
  crest(b, [cx, KNEE + RISE, zc0], [cx, KNEE + RISE, zc1]);
  // entrance porch
  b.at(cx, 0, EZ1 + 0.6, 0, () => {
    b.set(woodDim); b.aabb(-1.4, 0, -3.5, 1.4, 2.6, -0.05, 'bf');
    b.panel(-1.4, 0, 1.4, 2.6, -0.04);
    door(b, 0, 0, 1.7, 2.3, -0.04);
    b.at(0, 0, 0, 0, () => {
      b.set(wood); b.aabb(-1.5, 2.5, -0.2, 1.5, 2.7, 0.5, '');
      for (const s of [-1, 1]) { b.box(s * 1.35, 0, 0.4, 0.14, 2.5, 0.14); bracket(b, s * 1.35, 2.5, 0.4, 0.4, s > 0 ? -PI / 2 : PI / 2); }
    });
    b.at(0, 0, 0.3, 0, () => hood(b, 2.8, 2.7, 2.95, 1.0, 4.5, { opaque: true, n: 6 }));
  });
  b.light(cx, 2.4, EZ1 + 1.2, 0xffd0a0, { glare: 0.4 });
  b.solid(cx, (zc0 + zc1) / 2, H * 2, zc1 - zc0, -1, KNEE + RISE + 0.8, { gable: (RISE + 0.8) / H });
  for (const zc of [zc0, zc1]) b.solidCyl(cx, zc, H + 0.4, -1, KNEE + RISE + 0.8, { gable: (RISE + 0.8) / H });
  b.solid(cx, EZ1 - 1, 2.8, 3.2, -1, 3.2);
}

function endCupola(b: Builder, cx: number) {
  b.at(cx, 0, 0.6, 0, () => {
    const y = KNEE + RISE - 0.6, ap = 1.5;
    b.set(wood); b.prism(octPoly(ap), y, y + 1.3);
    for (let i = 0; i < 8; i++) onFace(b, i, ap, (w) => { b.set(glass(30, 0.7)); b.panel(-w / 2 + 0.1, y + 0.7, w / 2 - 0.1, y + 1.2, 0.02); });
    corniceRing(b, ap, y + 1.2, 0.18);
    const pr = curve([[ap + 0.1, y + 1.55], [ap - 0.05, y + 2.1], [ap * 0.55, y + 2.7], [0.25, y + 3.3], [0.08, y + 3.8]]);
    for (let i = 0; i < 8; i++) glazed(b, (u, v) => { const [r, yy] = pr(v); return octPt(i, u, r, yy); }, { ribs: 3, major: 3, ends: true, nv: b.q(8, 5, 3), washK: 0.6, seed: i });
    finial(b, 0, y + 3.7, 0, 1.3);
    b.solidCyl(0, 0, ap, y, y + 3.5, { gable: 1.2 });
  });
}

/** Low service glasshouses behind the wings. */
function annex(b: Builder, x0: number, x1: number, z0: number, z1: number, h: number, seed: number) {
  const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, rise = Math.min(1.8, d * 0.3);
  b.walls(rect(cx, cz, w, d), 0, (l, i) => lights(b, 0, l, 0, h, { pitch: 0.6, rails: 1, opaque: (k) => (k + i) % 6 === 0 }));
  const n = Math.max(2, Math.round(w / 0.7));
  glazed(b, (u, v) => [x0 + w * u, h + rise * v, z1 - d / 2 * v], { ribs: n, nv: 1, rows: 3, major: 4, washK: 0.5, seed });
  glazed(b, (u, v) => [x1 - w * u, h + rise * v, z0 + d / 2 * v], { ribs: n, nv: 1, rows: 3, major: 4, washK: 0.5, seed: seed + 1 });
  b.set(woodDim);
  b.face([x1, h, z1], [x1, h, z0], [x1, h + rise, cz]); b.face([x0, h, z0], [x0, h, z1], [x0, h + rise, cz]);
  b.set(wood); b.aabb(x0, h + rise - 0.05, cz - 0.1, x1, h + rise + 0.1, cz + 0.1);
  b.solid(cx, cz, d, w, -1, h + rise, { gable: rise / (d / 2), rot: PI / 2 });
}

function foundation(b: Builder, p: P2[], bot: number) {
  b.set(brick); b.prism(p, bot, -0.1, { top: false });
  if (!b.lo) { b.set(coping); b.sweep(p, -0.12, [[0.04, 0], [0.06, 0.1], [0, 0.12]]); }
  b.set(S('concrete', 0x8a857c, { wear: 0.6 })); b.cap(p, 0);
}

function steps(b: Builder, x: number, z: number, w: number, bot: number) {
  b.at(x, 0, z, 0, () => {
    b.set(S('paving', 0xa8a49c, { wear: 0.5 }));
    b.aabb(-w / 2, bot, -1.5, w / 2, 0, 1.2, 'bk');
    b.solid(0, -0.15, w, 2.7, bot, 0);
    const g = Math.min(-0.3, Math.max(-3, b.groundAt(0, 2.5)));
    b.set(coping);
    stairs(b, -w / 2, w / 2, 0, g, 1.2, 0.34, 0.15, bot);
  });
}

export const conservatory: LandmarkDef = {
  id: 'conservatory', lod: [200, 800], fragility: 1.5,
  views: [
    { name: 'garden', eye: [10, 3, 70], at: [-1, 10, 0], fov: 42 },
    { name: 'entrance', eye: [8, 2.5, 31], at: [-1, 6.5, 6], fov: 55 },
    { name: 'wing', eye: [50, 6, 38], at: [18, 6, 4], fov: 45 },
    { name: 'air', eye: [45, 40, 50], at: [-2, 2, -2], fov: 45 },
  ],
  build(b: Builder, geo: Geo) {
    const pts = toPts(geo.ring);
    const rot = obb(pts).rot;
    // centre on the vestibule axis and the wing axis
    const cs = Math.cos(rot), sn = Math.sin(rot);
    const loc = pts.map(([x, z]) => [x * cs - z * sn, x * sn + z * cs] as P2);
    const xs = loc.map((p) => p[0]), zs = loc.map((p) => p[1]);
    const mx = (Math.min(...xs) + Math.max(...xs)) / 2, front = Math.max(...zs);
    const lx = mx - 0.25, lz = front - 17.2;
    const cx = lx * cs + lz * sn, cz = -lx * sn + lz * cs;
    b.push(); b.move(cx, 0, cz, rot);
    const g = b.groundRange(0, 4, 72, 20);
    const y = Math.max(g.mean, g.max - 0.6) + 0.4;
    b.move(0, y, 0);
    const bot = g.min - y - 4;
    b.aoBase = y - 0.6; b.aoRange = 2; b.aoMin = 0.72; b.glowTint = 0; b.wear = 0.55;

    const EX = 31.3;
    b.chunk('root');
    foundation(b, octPoly(AP + 0.05), bot);
    foundation(b, rect(0, (AP + 15.6) / 2 - 0.5, 8, 15.6 - AP + 1.1), bot);
    foundation(b, rect(0, 0, EX * 2, WH * 2 + 0.1), bot);
    b.solidCyl(0, 0, AP, bot, 0); b.solid(0, 12, 8, 7.2, bot, 0); b.solid(0, 0, EX * 2, WH * 2, bot, 0);
    for (const s of [-1, 1]) {
      const h = WH + 0.05, c = 1.8, x = s * EX, z0 = EZ0 - 0.05, z1 = EZ1 + 0.05;
      const p: P2[] = [[x - h + c, z1], [x + h - c, z1], [x + h, z1 - c], [x + h, z0 + c], [x + h - c, z0], [x - h + c, z0], [x - h, z0 + c], [x - h, z1 - c]];
      foundation(b, p, bot);
      b.solid(s * EX, 4.6, WH * 2, 18, bot, 0);
      steps(b, s * EX, EZ1 + 0.6, 3.2, bot);
    }
    steps(b, 0, 17.2, 5, bot);
    const annexes: [string, number, number, number, number, number][] = [
      ['annexWest', -31.5, -8, -14.3, -8.4, 2.6], ['annexNorthWest', -25.5, -4, -17.2, -14.3, 2.8],
      ['annexNorth', -4, 19.5, -17.6, -8.6, 3.2], ['annexEast', 19.5, 34.5, -12.4, -8.5, 2.4],
    ];
    for (const [, x0, x1, z0, z1] of annexes) { foundation(b, rect((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0), bot); b.solid((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, bot, 0); }

    const chunk = (name: string, hp: number, supports: string[] = []) => b.chunk(name, { hp, surface: 'glass', color: WHITE, supports });
    chunk('pavilion', 120, ['lowerRoof', 'vestibule']); pavilion(b);
    chunk('vestibule', 50); vestibule(b);
    for (const s of [-1, 1]) {
      const E = s > 0 ? 'east' : 'west';
      const seg = (a: number, c: number): [number, number] => (s > 0 ? [a, c] : [-c, -a]);
      chunk(E + 'WingInner', 60); wing(b, ...seg(7.5, 17.5), 70 + s * 5);
      chunk(E + 'WingOuter', 60); wing(b, ...seg(17.5, EX), 80 + s * 5);
      chunk(E + 'End', 70, [E + 'Cupola']); endPavilion(b, s * EX, 90 + s * 20);
      chunk(E + 'Cupola', 30); endCupola(b, s * EX);
      b.light(s * 18, 6, WH + 8, 0xffc890, { intensity: 20, range: 24, glare: 0 });
    }
    annexes.forEach(([n, x0, x1, z0, z1, h], i) => { chunk(n, 40); annex(b, x0, x1, z0, z1, h, 200 + i * 3); });
    b.aoRange = 0;
    chunk('lowerRoof', 90, ['dome']); lowerRoof(b);
    chunk('dome', 70, ['cupola']); dome(b);
    chunk('cupola', 25); cupola(b);
    b.pop();
  },
};
