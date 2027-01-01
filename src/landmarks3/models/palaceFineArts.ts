import { type Builder, type Surf, type P2, toPts, centroid, ngon, rect, simplify, offsetPoly } from '../builder';
import { S, shade, column, cornice, band, decal, archRing, urn, statue, archPane, metal } from '../kit';
import type { LandmarkDef, Geo } from '../types';

const STONE = 0xa8916f, TRIM = 0xb09a7a, ROSE = 0x8c6a60, DOME = 0xb3a28a;
const stone: Surf = S('ashlar', STONE, { wear: 0.7, scale: 1.3 });
const trim: Surf = S('plaster', TRIM, { wear: 0.65 });
const dark: Surf = S('ashlar', shade(STONE, 0.82), { wear: 0.8 });
const rose: Surf = S('plaster', ROSE, { wear: 0.55 });
const inner: Surf = S('ashlar', shade(STONE, 0.85), { wear: 0.6, ao: 0.6 });

const rotTo = (a: number) => Math.atan2(Math.cos(a), Math.sin(a)); // frame whose +z points along angle a (x=cos, z=sin)

/** Entablature block over a rectangle: architrave, frieze, cornice. */
function entablature(b: Builder, p: P2[], y: number, h: number, o: { frieze?: boolean; proj?: number } = {}) {
  const proj = o.proj ?? h * 0.35;
  if (b.lo) { b.with(trim, () => b.prism(offsetPoly(p, proj * 0.5), y, y + h, { bottom: true })); return; }
  b.with(trim, () => {
    b.prism(p, y, y + h * 0.72, { top: false, bottom: true });
    if (!b.lo) { b.sweep(p, y + h * 0.12, band(0.08, h * 0.14)); b.sweep(p, y + h * 0.3, band(0.14, h * 0.06)); }
    b.sweep(p, y + h * 0.7, cornice(proj, h * 0.3, b.lod));
    b.cap(p, y + h);
  });
  if (b.hi) b.with(trim, () => b.walls(p, y + h * 0.74, (len) => { for (let x = 0.3; x < len - 0.2; x += 0.75) b.aabb(x, 0, 0, x + 0.3, h * 0.1, proj * 0.8, 'kt'); }));
  if (o.frieze && !b.lo) b.walls(p, y, (len) => { if (len > 3) decal(b, 'swag', 0.3, h * 0.38, len - 0.3, h * 0.68, 0.03, { color: TRIM, glow: b.glow, sub: [0, 0.55, 1, 1] }); });
}

function reliefPanel(b: Builder, x0: number, y0: number, x1: number, y1: number, d: 'frieze' | 'relief' | 'swag' | 'pediment', z = 0) {
  decal(b, d, x0, y0, x1, y1, z + 0.03, { color: STONE, glow: b.glow });
  if (b.lo) return;
  const t = Math.min(0.45, (y1 - y0) * 0.08);
  b.with(trim, () => {
    b.aabb(x0 - t, y1, z, x1 + t, y1 + t, z + t, 'k'); b.aabb(x0 - t, y0 - t, z, x1 + t, y0, z + t, 'k');
    b.aabb(x0 - t, y0, z, x0, y1, z + t, 'k'); b.aabb(x1, y0, z, x1 + t, y1, z + t, 'k');
  });
}

function rotunda(b: Builder, cx: number, cz: number, y0: number, phase: number) {
  const A = 20.5; // apothem of the octagon
  const side = 2 * A * Math.tan(Math.PI / 8);
  const POD = 7, COL = 19.5, ENT = POD + COL, EH = 3.8, ATT = ENT + EH, AH = 7.6, TOP = ATT + AH;
  const openW = 12.4, spring = 19.4, T = 4;
  const step = Math.PI / 4;
  b.at(cx, y0, cz, 0, () => {
    // floor
    b.chunk('root');
    const fl = ngon(0, 0, 25, 8, -phase + step / 2);
    b.with(S('paving', 0x9a9084, { wear: 0.7, glow: 0.15 }), () => { b.prism(fl, -4, 0.6); });
    if (!b.lo) b.with(trim, () => { for (let i = 1; i <= 3; i++) b.prism(ngon(0, 0, 25 + i * 0.6, 8, -phase + step / 2), -4, 0.6 - i * 0.18); });
    b.solidCyl(0, 0, 25, -4, 0.6);

    for (let i = 0; i < 8; i++) {
      const pa = phase + i * step, fa = pa + step / 2;
      b.chunk('pier' + i, { hp: 420, surface: 'concrete', color: STONE });
      // ---- face with great arch
      b.at(Math.cos(fa) * A, 0, Math.sin(fa) * A, rotTo(fa), () => {
        const hw = side / 2 + 0.4, r = openW / 2, seg = b.q(18, 10, 6);
        const pts: P2[] = [[-hw, 0], [-r, 0]];
        for (let k = 0; k <= seg; k++) { const a = Math.PI - k / seg * Math.PI; pts.push([Math.cos(a) * r, spring + Math.sin(a) * r]); }
        pts.push([r, 0], [hw, 0], [hw, ENT], [-hw, ENT]);
        b.with(stone, () => b.extrude(pts, -T, 0, { back: true }));
        b.with(trim, () => {
          if (!b.lo) archRing(b, 0, spring, r, 0.9, 0.35);
          if (!b.lo) {
            archRing(b, 0, spring, r + 0.9, 0.35, 0.55);
            for (const s of [-1, 1]) {
              b.aabb(s > 0 ? r : -r - 0.9, 0, 0, s > 0 ? r + 0.9 : -r, spring, 0.35, 'k');
              b.aabb(s > 0 ? r - 0.4 : -r - 1.6, spring - 1.1, -T - 0.3, s > 0 ? r + 1.6 : -r + 0.4, spring, 0.8, '');
              b.aabb(s > 0 ? r - 0.2 : -r - 1.4, spring - 1.6, -T - 0.1, s > 0 ? r + 1.4 : -r + 0.2, spring - 1.1, 0.6, '');
            }
            b.taper(0, spring + r - 0.3, 0.3, 0.9, 0.8, 1.4, 1.1, 1.9);
          }
        });
        if (b.hi) {
          // coffers in the arch soffit
          b.with({ ...inner, ao: 0.5 }, () => { for (let k = 1; k < 12; k++) { const a = k / 12 * Math.PI; b.beam([Math.cos(a) * (r - 0.08), spring + Math.sin(a) * (r - 0.08), -0.3], [Math.cos(a) * (r - 0.08), spring + Math.sin(a) * (r - 0.08), -T + 0.3], 0.3, 0.2); } });
          for (const s of [-1, 1]) b.at(s * (r - 0.02), 0, -T / 2, -s * Math.PI / 2, () => decal(b, 'frieze', -1.7, spring - 5, 1.7, spring - 2, 0.02, { color: STONE, ao: 0.6, glow: 0.3 }));
        }
        // entablature + attic over the face
        const seg8: P2[] = [[-hw, 0.2], [hw, 0.2], [hw - 2.2, -T - 1], [-hw + 2.2, -T - 1]];
        entablature(b, seg8, ENT, EH, { proj: 1.3 });
        b.with(stone, () => b.prism([[-hw, -0.3], [hw, -0.3], [hw - 2.2, -T - 1], [-hw + 2.2, -T - 1]], ATT, TOP - 1));
        b.with(trim, () => { b.sweep([[-hw - 0.3, -0.3], [hw + 0.3, -0.3]], TOP - 1.2, cornice(0.9, 1.2, b.lod), false); b.aabb(-hw, TOP - 1, -T - 1, hw, TOP, -0.3, 'b'); });
        reliefPanel(b, -5.6, ATT + 1.1, 5.6, TOP - 2.0, 'frieze', -0.3);
        b.solid(0, -T / 2, side, T, spring + r * 0.7, TOP);
        for (const s of [-1, 1]) b.solid(s * (r + (hw - r) / 2), -T / 2, hw - r, T, 0, spring + r);
      });

      // ---- corner pier with paired rose columns
      const R = A / Math.cos(step / 2);
      b.at(Math.cos(pa) * R, 0, Math.sin(pa) * R, rotTo(pa), () => {
        const D = 4.4, W = 7.2;
        b.with(stone, () => {
          b.aabb(-W / 2, -3, -3, W / 2, POD, D);
          b.aabb(-2.6, POD, -4, 2.6, ENT, 0.8);
        });
        if (!b.lo) b.with(trim, () => {
          const pr = rect(0, (D - 3) / 2, W, D + 3);
          b.sweep(pr, POD - 0.8, cornice(0.5, 0.8, b.lod)); b.sweep(pr, 0, [[0.4, -1], [0.4, 1], [0, 1.3]]);
        });
        if (!b.lo) {
          b.with(dark, () => { b.panel(-2.4, 1.8, 2.4, POD - 1.6, D + 0.02); });
          b.with(trim, () => { b.aabb(-2.6, POD - 1.6, D, 2.6, POD - 1.35, D + 0.2, 'k'); b.aabb(-2.6, 1.55, D, 2.6, 1.8, D + 0.2, 'k'); });
        }
        for (const s of [-1, 1]) {
          column(b, s * 2.0, POD, D - 1.5, 1.2, COL, { order: 2, shaft: rose, cap: trim, fluted: true });
          if (!b.lo) column(b, s * 2.3, POD, 0.4, 1.05, COL, { order: 2, shaft: rose, cap: trim });
        }
        const er = rect(0, (D - 3) / 2, W - 0.4, D + 2.8);
        entablature(b, er, ENT, EH, { frieze: true, proj: 1.2 });
        // attic pier with figure
        b.with(stone, () => b.aabb(-2.6, ATT, -3, 2.6, TOP + 0.6, D - 1.6));
        b.with(trim, () => {
          b.sweep(rect(0, (D - 4.6) / 2, 5.2, D + 1.4), TOP, cornice(0.6, 0.9, b.lod)); b.aabb(-2.6, TOP, -3, 2.6, TOP + 0.9, D - 1.6);
          for (const s of [-1, 1]) b.aabb(s * 2.2 - 0.4, ATT, D - 1.6, s * 2.2 + 0.4, TOP, D - 1.2, 'k');
          statue(b, 0, ATT + 0.8, D - 1.0, 5.6, 0, 0.1);
          b.box(0, ATT, D - 1.0, 2.4, 0.8, 1.6);
          if (!b.lo) for (const s of [-1, 1]) b.box(s * 2.2, TOP + 0.9, D - 2.1, 1.1, 1.1, 1.1);
        });
        // curved exedra wall with garland relief and urns
        {
          const ex: P2[] = []; const ne = b.lo ? 3 : 8; for (let k = 0; k <= ne; k++) { const t = (k / ne - 0.5) * 2.2; ex.push([Math.sin(t) * 5.5, D - 1.5 + Math.cos(t) * 4.5]); }
          b.with(stone, () => b.prism(ex, -3, 3.4));
          if (!b.lo) b.with(trim, () => { b.sweep(ex, 3.0, cornice(0.3, 0.45, b.lod)); for (const s of [-1, 1]) { if (!b.lo) b.box(s * 3.6, 3.4, D + 0.9, 1.4, 1.0, 1.4); urn(b, s * 3.6, 4.4, D + 0.9, 2.2); } });
          if (!b.lo) b.walls(ex, 0, (len, _i, p, q) => { if (p[1] > D && q[1] > D) decal(b, 'swag', 0, 0.7, len, 2.9, 0.03, { color: STONE, glow: b.glow, sub: [(_i % 4) / 4, 0, (_i % 4 + 1) / 4, 1] }); });
        }
        b.solid(0, 1, W, D + 3, -3, ENT + EH);
        b.solid(0, D + 1, 9, 3.5, -3, 3.4);
      });
      b.light(Math.cos(fa) * 30, 14, Math.sin(fa) * 30, 0xffb870, { intensity: i % 2 ? 0 : 30, range: 45, glare: 0 });
    }

    // ---- drum and dome
    b.chunk('dome', { hp: 600, surface: 'concrete', color: DOME });
    const seg = b.q(64, 32, 16), DR = 18.4;
    b.with(stone, () => {
      b.lathe(0, ENT, 0, [[A + 0.5, 0], [A + 0.5, TOP - ENT - 0.5]], 8, { flat: true, rot: -phase });
      b.lathe(0, TOP - 0.5, 0, [[DR + 0.6, 0], [DR + 0.6, 1.2], [DR, 1.4], [DR, 3.2]], seg);
    });
    b.with(trim, () => {
      b.lathe(0, TOP + 2.7, 0, [[DR, 0], [DR + 0.7, 0.4], [DR + 0.8, 0.9], [DR - 0.4, 1.0]], seg);
      if (!b.lo) for (let i = 0; i < 48; i++) { const a = i / 48 * Math.PI * 2; b.at(Math.cos(a) * DR, TOP + 1.1, Math.sin(a) * DR, rotTo(a), () => b.aabb(-0.25, 0, -0.1, 0.25, 1.5, 0.18, 'kb')); }
    });
    const dy = TOP + 3.6, dh = 10.5;
    b.with(S('concrete', DOME, { wear: 0.6, scale: 2, glow: 0.3 }), () => b.dome(0, dy, 0, DR - 0.4, dh, seg, b.q(14, 8, 5)));
    if (b.hi) b.with(S('concrete', shade(DOME, 0.9), { wear: 0.8, glow: 0.2 }), () => {
      for (let i = 0; i < 16; i++) {
        const a = i / 16 * Math.PI * 2;
        b.grid(1, 10, (u, v) => { const e = v * 1.45, aa = a + (u - 0.5) * 0.025; const r = (DR - 0.3) * Math.cos(e); return [Math.cos(aa) * r, dy + (dh + 0.1) * Math.sin(e), -Math.sin(aa) * r]; }, { su: 0.5, sv: 20 });
      }
    });
    // coffered interior
    if (!b.lo) {
      const IR = 17.4;
      b.with(inner, () => { b.lathe(0, ENT - 0.6, 0, [[IR, 0], [IR, TOP - ENT - 1.4]], 32, { inside: true }); b.lathe(0, ENT - 0.6, 0, [[IR, 0], [A + 1, 0]], 16); });
      b.with(S('plaster', 0xa89a88, { ao: 0.55, glow: 0.5 }), () => b.dome(0, TOP - 2, 0, IR, 9, 32, 10, { inside: true }));
      b.with({ ...trim, ao: 0.55, glow: 0.5 }, () => {
        b.lathe(0, TOP - 3, 0, [[IR - 0.8, 1], [IR - 0.8, 0.3], [IR, 0]], 32, { inside: true });
        const n = b.hi ? 16 : 8;
        for (let i = 0; i < n; i++) {
          const a = i / n * Math.PI * 2;
          b.grid(1, 8, (u, v) => { const e = v * 1.25, aa = a + (0.5 - u) * 0.05; const r = (IR - 0.25) * Math.cos(e); return [Math.cos(aa) * r, TOP - 2 + 8.75 * Math.sin(e), -Math.sin(aa) * r]; }, { su: 1, sv: 16 });
        }
        for (const e of [0.35, 0.7, 1.05, 1.25]) { const r = (IR - 0.2) * Math.cos(e), y = TOP - 2 + 8.8 * Math.sin(e); b.lathe(0, y, 0, [[r - 0.1, 0.6], [r - 0.3, 0.3], [r + 0.2, 0]], 32, { inside: true }); }
      });
    }
    b.light(0, 12, 0, 0xffb060, { intensity: 80, range: 40, glare: 0 });
    b.solidCyl(0, 0, DR, ENT, dy + dh, { gable: dh / DR });
    b.solidCyl(0, 0, A, spring + 6, TOP);
  });
}

// ---------- colonnade ----------
function bez(a: P2, c: P2, d: P2, n: number): P2[] {
  return Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [u * u * a[0] + 2 * u * t * c[0] + t * t * d[0], u * u * a[1] + 2 * u * t * c[1] + t * t * d[1]] as P2; });
}
const CH = 14.5, CW = 4.2, CE = 2.6;

/** Four-column pavilion carrying a planter box with weeping figures at its corners. */
function pavilion(b: Builder, x: number, y: number, z: number, rot: number) {
  b.at(x, y, z, rot, () => {
    const h = 2.6;
    for (const i of [-1, 1]) for (const j of [-1, 1]) {
      column(b, i * h, 0, j * h, 0.85, CH, { order: 2, shaft: trim, cap: trim, fluted: true });
      if (!b.lo) b.with(trim, () => b.box(i * h, -3, j * h, 2.4, 3.4, 2.4));
      b.solidCyl(i * h, j * h, 1, -3, CH);
    }
    entablature(b, rect(0, 0, 7.4, 7.4), CH, CE, { proj: 0.8 });
    const y1 = CH + CE;
    b.with(stone, () => b.box(0, y1, 0, 5.6, 4.6, 5.6));
    if (!b.lo) b.with(trim, () => { b.sweep(rect(0, 0, 5.6, 5.6), y1 + 4.1, cornice(0.45, 0.6, b.lod)); b.sweep(rect(0, 0, 5.6, 5.6), y1, band(0.3, 0.5)); });
    for (let k = 0; k < 4; k++) b.at(0, y1, 0, k * Math.PI / 2, () => {
      if (!b.lo) reliefPanel(b, -1.6, 1.1, 1.6, 3.6, 'relief', 2.8);
      if (!b.lo) b.with(trim, () => { b.box(3.0, 0, 3.0, 1.3, 0.7, 1.3); statue(b, 3.05, 0.7, 3.05, 3.6, Math.PI * 1.25, 0.6); });
    });
    b.solid(0, 0, 7.4, 7.4, CH, y1 + 4.6);
  });
}

function colonnadeRun(b: Builder, path: P2[], y: number) {
  // resample
  const L = [0]; for (let i = 1; i < path.length; i++) L.push(L[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const total = L[L.length - 1], n = Math.max(1, Math.round(total / 6));
  const at = (s: number): [P2, P2] => {
    let i = 1; while (i < L.length - 1 && L[i] < s) i++;
    const a = path[i - 1], c = path[i], l = L[i] - L[i - 1] || 1, t = (s - L[i - 1]) / l;
    return [[a[0] + (c[0] - a[0]) * t, a[1] + (c[1] - a[1]) * t], [(c[0] - a[0]) / l, (c[1] - a[1]) / l]];
  };
  const samples: P2[] = [];
  for (let k = 0; k <= n; k++) {
    const [p, d] = at(total * k / n); samples.push(p);
    if (k === 0 || k === n) continue;
    for (const s of [-1, 1]) {
      const x = p[0] - d[1] * s * CW / 2, z = p[1] + d[0] * s * CW / 2;
      column(b, x, 0.3 + y, z, 0.72, CH - 0.3, { order: 2, shaft: trim, cap: trim, fluted: true });
      if (!b.lo) b.with(trim, () => b.box(x, y - 3, z, 2, 3.3, 2));
      b.solidCyl(x, z, 0.8, y - 3, y + CH);
    }
  }
  for (let k = 0; k < n; k++) {
    const a = samples[k], c = samples[k + 1];
    b.edge(a, c, y, (len) => {
      const w = CW / 2 + 0.95;
      b.with(trim, () => {
        // open pergola: one beam over each row of columns, tied by cross beams
        for (const s of [-1, 1]) b.aabb(-0.15, CH, s * CW / 2 - 0.95, len + 0.15, CH + CE, s * CW / 2 + 0.95, '');
        b.aabb(-0.6, CH + 0.2, -CW / 2, 0.6, CH + CE - 0.6, CW / 2, 'fk');
        if (b.hi) b.aabb(len / 2 - 0.3, CH + 0.8, -CW / 2, len / 2 + 0.3, CH + CE - 0.8, CW / 2, 'fk');
        if (!b.lo) for (const s of [1, -1]) {
          const path2: P2[] = s > 0 ? [[-0.15, w], [len + 0.15, w]] : [[len + 0.15, -w], [-0.15, -w]];
          b.sweep(path2, CH + CE - 0.8, cornice(0.7, 0.8, b.lod), false);
          if (!b.lo) b.sweep(path2, CH + 0.5, band(0.1, 0.4), false);
          if (b.hi) for (let x = 0.2; x < len; x += 0.8) b.aabb(x, CH + CE - 0.75, s > 0 ? w : -w - 0.55, x + 0.3, CH + CE - 0.45, s > 0 ? w + 0.55 : -w, '');
        }
        for (const s of [-1, 1]) b.aabb(-0.15, CH + CE, s * CW / 2 - 0.7, len + 0.15, CH + CE + 0.9, s * CW / 2 + 0.7);
      });
      b.solid(len / 2, 0, len + 0.3, w * 2, CH, CH + CE + 0.9);
    });
  }
}

// ---------- exhibition hall ----------
function hall(b: Builder, geo: Geo) {
  const C: P2 = [59.2, -10.7], a0 = 114 * Math.PI / 180, a1 = 228.5 * Math.PI / 180;
  const P = (r: number, a: number): P2 => [C[0] + Math.cos(a) * r, C[1] + Math.sin(a) * r];
  const wall = S('plaster', 0xa89478, { wear: 0.75, glow: 0.08 }), roof = S('tar', 0x77736c, { wear: 0.8, glow: 0 }), htrim = S('plaster', 0xb4a084, { wear: 0.7, glow: 0.1 });
  const N = 8, sub = b.q(6, 4, 2);
  const arc = (r: number, s0: number, s1: number, n = sub): P2[] => Array.from({ length: n + 1 }, (_, i) => P(r, s0 + (s1 - s0) * i / n));
  const mid = P(134, (a0 + a1) / 2), y = b.ground(mid[0], mid[1]);
  for (let i = 0; i < N; i++) {
    const s0 = a0 + (a1 - a0) * i / N, s1 = a0 + (a1 - a0) * (i + 1) / N;
    b.chunk('hall' + i, { hp: 500, surface: 'concrete', color: 0xa89478 });
    const ring = (r0: number, r1: number) => [...arc(r0, s0, s1), ...arc(r1, s1, s0)];
    b.with(wall, () => b.prism(ring(112.5, 155), y - 4, y + 15, { roof }));
    b.with(wall, () => b.prism(ring(130.5, 138.5), y + 15, y + 19.5, { roof }));
    if (!b.lo) b.with(htrim, () => {
      b.sweep(arc(112.5, s0, s1), y + 14, cornice(0.8, 1.1, b.lod), false);
      b.sweep(arc(155, s1, s0), y + 14, cornice(0.8, 1.1, b.lod), false);
      b.sweep(arc(112.5, s0, s1), y + 15, [[0, 0], [0, 1], [-0.5, 1], [-0.5, 0]], false);
      b.sweep(arc(155, s1, s0), y + 15, [[0, 0], [0, 1], [-0.5, 1], [-0.5, 0]], false);
    });
    const bays = 4;
    for (let k = 0; k < bays; k++) {
      const a = s0 + (s1 - s0) * (k + 0.5) / bays;
      for (const [r, f] of [[112.5, -1], [155, 1]] as const) {
        const p = P(r, a);
        b.at(p[0], y, p[1], rotTo(f > 0 ? a : a + Math.PI), () => {
          if (!b.lo) {
            b.with({ ...wall, color: 0x8e7c64, ao: 0.8 }, () => b.panel(-3, 2, 3, 11.5, 0.06));
            b.with(htrim, () => { b.aabb(-3.4, 11.5, 0, 3.4, 12, 0.4, 'k'); b.aabb(-3.4, 1.6, 0, 3.4, 2, 0.4, 'k'); b.aabb(-5.2, -2, -0.3, -4.2, 14, 0.6, 'k'); });
            if (f < 0 && k % 2 === 0) archPane(b, -1.3, 1.3, 0, 3.2, 0.1, 1);
          }
        });
      }
      // clerestory glazing
      if (!b.lo) for (const [r, f] of [[130.5, -1], [138.5, 1]] as const) {
        const p = P(r, a);
        b.at(p[0], y, p[1], rotTo(f > 0 ? a : a + Math.PI), () => b.with({ kind: 'window', aux: (2 << 6) | ((i * 4 + k) & 63) }, () => b.panel(-4, 16.2, 4, 18.6, 0.12, 'unit')));
      }
    }
    if (!b.lo) b.with(metal(0x6a6c6a, 0.3, 0.5, { glow: 0 }), () => {
      for (const r of [121, 147]) for (let k = 0; k < 3; k++) { const p = P(r, s0 + (s1 - s0) * (k + 0.5) / 3); b.at(p[0], y + 15, p[1], rotTo((s0 + s1) / 2), () => b.taper(0, 0, 0, 8, 5, 6, 1, 1.2)); }
    });
    for (let k = 0; k < 2; k++) {
      const a = s0 + (s1 - s0) * (k + 0.5) / 2, p = P(133.75, a), w = (s1 - s0) / 2 * 134;
      b.at(p[0], y, p[1], rotTo(a), () => { b.solid(0, 0, w, 42.5, -4, 15); b.solid(0, 0.75, w, 8, 15, 19.5); });
    }
  }
  // end pavilions
  for (const part of geo.parts ?? []) {
    if (part.h !== 17 || part.rings[0].length > 50) continue;
    const p = simplify(toPts(part.rings[0]), 0.8), c = centroid(p);
    b.chunk('hallEnd' + (c[1] > 0 ? 'S' : 'N'), { hp: 350, surface: 'concrete', color: 0xa89478 });
    b.with(wall, () => b.prism(p, y - 4, y + 19, { roof }));
    b.with(htrim, () => b.sweep(p, y + 17.8, cornice(0.9, 1.2, b.lod)));
    b.solidPoly(p, y - 4, y + 19);
  }
}

export const palaceFineArts: LandmarkDef = {
  id: 'palaceFineArts', lod: [350, 1600], fragility: 0.9,
  exclude: [[10, 112, 14], [-30, -118, 14], [46, 96, 10], [12, -110, 10]],
  views: [
    { name: 'lagoon', eye: [128, 9, 18], at: [0, 21, -2], fov: 40 },
    { name: 'wide', eye: [190, 30, 60], at: [-10, 14, -8], fov: 50 },
    { name: 'close', eye: [48, 6, 30], at: [10, 20, 4], fov: 60 },
    { name: 'air', eye: [150, 150, 170], at: [-20, 0, -5], fov: 50 },
  ],
  build(b, geo) {
    b.wear = 0.7; b.glow = 0.55; b.glowTint = 3;
    const parts = geo.parts ?? [];
    const dome = parts.find((p) => p.roof === 'dome');
    const [cx, cz] = dome ? centroid(toPts(dome.rings[0])) : [0, -2];
    let sx = 0, sz = 0;
    for (const p of parts) if (p.h === 36) { const c = centroid(toPts(p.rings[0])); const a = Math.atan2(c[1] - cz, c[0] - cx) * 8; sx += Math.cos(a); sz += Math.sin(a); }
    const phase = Math.atan2(sz, sx) / 8;
    const g = b.groundRange(cx, cz, 50, 50);
    const y0 = g.mean;
    b.aoBase = y0; b.aoRange = 6; b.aoMin = 0.7;
    rotunda(b, cx, cz, y0, phase);

    // Colonnade centrelines traced from the OSM footprints: [start, control, end] runs joined by pavilions.
    const wings: { name: string; nodes: P2[]; ctrl: (P2 | null)[] }[] = [
      { name: 'S', nodes: [[-25.5, 30], [-10, 53.5], [4.5, 65.5], [26, 73], [43, 71], [47.5, 97]], ctrl: [[-20, 43], [-3, 60.5], [14, 71.5], null, null] },
      { name: 'N', nodes: [[-33.5, -25], [-27, -47], [-15.5, -68], [1, -82.5], [17.5, -83], [12.5, -111]], ctrl: [[-31.5, -36], [-23.5, -59], [-8.5, -77], null, null] },
    ];
    for (const w of wings) {
      w.nodes.forEach((n, i) => {
        const nx = w.nodes[Math.min(i + 1, w.nodes.length - 1)], pv = w.nodes[Math.max(i - 1, 0)];
        const y = b.ground(n[0], n[1]);
        b.chunk(`col${w.name}${i}`, { hp: 220, surface: 'concrete', color: STONE });
        pavilion(b, n[0], y, n[1], Math.atan2(nx[0] - pv[0], nx[1] - pv[1]));
        if (i < w.ctrl.length) {
          const c = w.ctrl[i] ?? [(n[0] + nx[0]) / 2, (n[1] + nx[1]) / 2];
          colonnadeRun(b, bez(n, c, nx, 8), (y + b.ground(nx[0], nx[1])) / 2);
        }
        if (i % 2 === 1) b.light(n[0] + 8, y + 10, n[1], 0xffb870, { intensity: 20, range: 35, glare: 0 });
      });
    }
    b.aoRange = 0; b.glow = 0;
    hall(b, geo);
  },
};
