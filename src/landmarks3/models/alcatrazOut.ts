// Secondary buildings of Alcatraz: barracks, workshops, ruins and outbuildings. Each is built in its own frame.
import { type Builder, type Surf, type P2, archPts, rng, centroid, offsetPoly, simplify, CUT } from '../builder';
import { S, shade, holedWall, text3d, archRing, arcade, type Hole } from '../kit';
import { DEEP, conc, smooth, FOUND, STEEL, RUST, glass, win, door, frameOf, sample, rp, decompose, exposed, edges, onEdge, mould, corniceP, bandP, footing, fac, flatRoof, hip, gable, flood, vent, shell, mission, debris, flight, type R4, type Edge, type Fac } from './alcatrazKit';

const chunk = (b: Builder, name: string, hp: number, color: number, surface: 'concrete' | 'brick' | 'wood' | 'metal' = 'concrete') => b.chunk(name, { hp, surface, color });

/** Lowest ground just outside an edge. */
function edgeGround(b: Builder, e: Edge) {
  let lo = Infinity, hi = -Infinity;
  for (let i = 0; i <= 4; i++) { const t = i / 4, g = b.groundAt(e.a[0] + (e.c[0] - e.a[0]) * t + e.nx, e.a[1] + (e.c[1] - e.a[1]) * t + e.nz); lo = Math.min(lo, g); hi = Math.max(hi, g); }
  return { lo, hi };
}

/** Storeys below the main floor on the downhill side, then a deep foundation. */
function under(b: Builder, e: Edge, F: number, bot: number, o: Fac, max = 2) {
  const g = edgeGround(b, e);
  const n = Math.max(0, Math.min(max, Math.floor((F - g.hi + 0.8) / o.fh)));
  const y = F - n * o.fh;
  if (n > 0) onEdge(b, e, y, (len) => fac(b, len, { ...o, floors: n, top: 0, door: undefined, far: false }));
  footing(b, e, y, bot);
}

// ---------------- Building 64 ----------------
export function building64(b: Builder, p: P2[]) {
  const f = frameOf(p);
  // make local -z the long straight dock side
  const es = edges(f.p).sort((a, c) => c.len - a.len);
  const front = es[0];
  let fr = f;
  if (front.nz > 0) fr = frameOf(p, true, true);
  const q = fr.p;
  const xs = q.map((v) => v[0]), zs = q.map((v) => v[1]);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs);
  // the main wing ends where the front edge ends; its depth comes from the opposite long edge
  const E = edges(q).sort((a, c) => c.len - a.len);
  const fe = E[0], be = E.find((e) => e.nz > 0.9) ?? E[1];
  const left = Math.min(fe.a[0], fe.c[0]) < x0 + 2;
  const z1 = be.mz;
  const main: R4 = left ? [x0, z0, Math.max(be.a[0], be.c[0]), z1] : [Math.min(be.a[0], be.c[0]), z0, x1, z1];
  // angled wing: the points beyond the main wing
  const tip = q.filter((v) => (left ? v[0] > main[2] - 0.5 : v[0] < main[0] + 0.5));
  const wing = tip.length >= 3 ? tip : null;

  const col = 0xcfc6ae, wall = S('rustic', col, { wear: 0.6, scale: 0.7 }), trim = S('paint', 0xcfcabb, { wear: 0.5 });
  const roof = S('metal', 0xa7a8a4, { wear: 0.6, scale: 2 }), base = S('concrete', 0xa8a294, { wear: 0.7, scale: 1.5 });
  const sash = S('paint', 0xb9b6aa, { wear: 0.5 });
  b.at(fr.cx, 0, fr.cz, fr.rot, () => {
    const g = sample(b, q), F = g.at(0.12) + 0.3, bot = g.min - DEEP;
    const G = 5.2, fh = 4.0, H = G + 3 * fh;
    const style: Fac = { wall, floors: 3, fh, bay: 3.3, ww: 1.15, wh: 2.3, sill: 0.9, y0: G, top: 0.3, belt: trim, win: { cols: 2, rows: 4, frame: sash, sill: trim, d: 0.45 }, lit: 0.04 };
    const low: Fac = { wall: base, floors: 1, fh: G, bay: 4.4, ww: 1.3, wh: 1.6, sill: 2.6, win: { cols: 3, rows: 3, bars: true, frame: STEEL }, door: 0.5 };
    const side = (e: Edge, gallery: boolean, glow: number) => {
      footing(b, e, F, bot);
      onEdge(b, e, F, (len) => {
        fac(b, len, { ...low, wall: { ...base, glow } });
        fac(b, len, { ...style, wall: { ...wall, glow } });
        if (!b.lo) b.with(trim, () => b.sweep([[-0.1, 0], [len + 0.1, 0]], H - 0.3, corniceP(b, 0.25, 0.4), false));
        if (gallery) veranda(b, len, G, fh, trim);
      });
    };
    // main wing in two chunks
    const xm = (main[0] + main[2]) / 2, halves: R4[] = [[main[0], z0, xm, z1], [xm, z0, main[2], z1]];
    const wingR: R4 = left ? [main[2], z0, main[2] + 10, z1] : [main[0] - 10, z0, main[0], z1];
    halves.forEach((r, i) => {
      chunk(b, 'building64' + (i ? 'B' : 'A'), 260, col);
      for (const e of exposed(r, [halves[1 - i], ...(wing ? [wingR] : [])])) side(e, e.nz < -0.7 || Math.abs(e.nx) > 0.7, e.nz < -0.7 ? 0.07 : 0.02);
      b.with(base, () => b.aabb(r[0] + 0.6, bot, r[1] + 0.6, r[2] - 0.6, F + H, r[3] - 0.6, 'bt'));
      b.solid((r[0] + r[2]) / 2, (r[1] + r[3]) / 2, r[2] - r[0], r[3] - r[1], bot, F + H + 1.5);
      // roof half belongs to this chunk; extend under the hip so the ridge is continuous
      const full: R4 = [main[0], z0, main[2], z1];
      halfHip(b, full, xm, i, F + H + 0.3, 4.2, 1.0, roof, trim);
      const fe2: Edge = { a: [r[2], z0], c: [r[0], z0], len: r[2] - r[0], nx: 0, nz: -1, mx: 0, mz: z0, i: 0 };
      onEdge(b, fe2, F, (len) => flood(b, len / 2, G - 0.8, { real: i ? 0 : 70, glare: 2.4 }));
      if (!b.lo) b.with(S('brick', 0xc0b0a8, { wear: 0.6 }), () => { for (const t of [0.3, 0.7]) b.box(r[0] + (r[2] - r[0]) * t, F + H + 2, (z0 + z1) / 2 + 1.5, 0.9, 3.6, 0.9); });
    });
    // penitentiary sign pier on the dock front
    chunk(b, 'building64B', 260, col);
    onEdge(b, { a: [main[2], z0], c: [main[0], z0] }, F, (len) => {
      const x = len * 0.22;
      b.with(smooth(0xcfcabd, { wear: 0.65, glow: 0.1 }), () => b.aabb(x - 2.4, bot - F, 0, x + 2.4, G + 0.6, 3.0, 'kb'));
      b.solid(x, 1.5, 4.8, 3, bot - F, G + 0.6);
      if (!b.lo) {
        b.with(S('paint', 0xe0ddd2, { glow: 0.15 }), () => b.panel(x - 1.3, 1.6, x + 1.3, 4.0, 3.03));
        if (b.hi) {
          b.with(S('paint', 0x222222), () => { text3d(b, 'UNITED STATES', x, 3.45, 3.03, 0.26, { depth: 0.02 }); text3d(b, 'PENITENTIARY', x, 3.05, 3.03, 0.26, { depth: 0.02 }); });
          b.with(S('paint', 0xc8a040), () => b.panel(x - 1.1, 1.9, x + 1.1, 2.8, 3.05));
          b.with(S('paint', 0x8c3a30, { wear: 0.8 }), () => text3d(b, 'INDIANS WELCOME', x, 4.5, 3.03, 0.32, { depth: 0.02 }));
        }
      }
    });
    if (wing) {
      chunk(b, 'building64C', 200, col);
      const jx = left ? main[2] : main[0];
      const poly: P2[] = [...wing.filter((v) => Math.abs(v[0] - jx) > 0.5), [jx, z1], [jx, z0]];
      const c = centroid(poly);
      poly.sort((u, v) => Math.atan2(u[1] - c[1], u[0] - c[0]) - Math.atan2(v[1] - c[1], v[0] - c[0]));
      for (const e of edges(poly)) if (Math.abs(e.mx - jx) > 0.5) side(e, true, 0.04);
      const y = F + H + 0.3, o = offsetPoly(poly, 1.0), inn = offsetPoly(poly, -7);
      const E1 = edges(o), E2 = edges(inn);
      b.with(roof, () => {
        E1.forEach((e, i) => { const k = E2[i]; b.quad([e.a[0], y + 0.15, e.a[1]], [e.c[0], y + 0.15, e.c[1]], [k.c[0], y + 4.2, k.c[1]], [k.a[0], y + 4.2, k.a[1]]); });
        b.cap(inn, y + 4.2);
      });
      if (!b.lo) { b.with(trim, () => b.prism(o, y - 0.12, y + 0.15, { top: false })); b.with({ ...trim, ao: 0.55 }, () => b.cap(o, y - 0.12, false)); }
      b.solidPoly(poly, bot, F + H + 1.5);
    }
  });
}

/** One half of a hipped roof running along x, so each chunk owns its share. */
function halfHip(b: Builder, [x0, z0, x1, z1]: R4, xm: number, i: number, y: number, h: number, o: number, roof: Surf, trim: Surf) {
  const a = x0 - o, c = x1 + o, f = z1 + o, k = z0 - o, zc = (z0 + z1) / 2, ins = (f - k) / 2, yt = y + h, ye = y + 0.15;
  b.with(roof, () => {
    if (i === 0) {
      b.quad([a, ye, f], [xm, ye, f], [xm, yt, zc], [a + ins, yt, zc]);
      b.quad([xm, ye, k], [a, ye, k], [a + ins, yt, zc], [xm, yt, zc]);
      b.face([a, ye, k], [a, ye, f], [a + ins, yt, zc]);
    } else {
      b.quad([xm, ye, f], [c, ye, f], [c - ins, yt, zc], [xm, yt, zc]);
      b.quad([c, ye, k], [xm, ye, k], [xm, yt, zc], [c - ins, yt, zc]);
      b.face([c, ye, f], [c, ye, k], [c - ins, yt, zc]);
    }
  });
  if (!b.lo) {
    const u = i ? xm : a, v = i ? c : xm;
    b.with(trim, () => b.aabb(u, y - 0.12, k, v, ye, f, i ? 'btl' : 'btr'));
    b.with({ ...trim, ao: 0.55 }, () => b.aabb(u, y - 0.12, k, v, ye, f, 'tfklr'));
  }
}

/** Two-tier braced gallery of the barracks. */
function veranda(b: Builder, len: number, G: number, fh: number, trim: Surf) {
  const D = 2.3, n = Math.max(1, Math.round(len / 3.3)), s = len / n;
  b.with(trim, () => {
    for (const y of [G, G + fh]) {
      b.aabb(-0.2, y - 0.3, 0, len + 0.2, y, D, 'k');
      if (b.lo) { b.panel(0, y, len, y + 0.9, D); continue; }
      b.aabb(0, y + 0.95, D - 0.12, len, y + 1.05, D, '');
      b.aabb(0, y + 0.1, D - 0.1, len, y + 0.18, D - 0.02, '');
    }
    if (b.lo) return;
    for (let i = 0; i <= n; i++) {
      const x = Math.min(len - 0.12, Math.max(0.12, i * s));
      b.box(x, G, D - 0.12, 0.22, fh + 1.1, 0.22);
      b.beam([x, G - 2.6, 0.05], [x, G - 0.3, D - 0.2], 0.2, 0.25);
      if (b.hi) b.box(x, G - 2.8, 0.1, 0.3, 2.6, 0.2);
    }
  });
  if (!b.lo) b.with(S('metal', 0x8a867c, { wear: 0.6 }), () => {
    for (const y of [G, G + fh]) {
      for (const k of [0.4, 0.68]) b.aabb(0, y + k, D - 0.08, len, y + k + 0.04, D - 0.04, 'lr');
      if (b.hi) for (let x = 0.3; x < len; x += 0.55) b.aabb(x, y + 0.15, D - 0.08, x + 0.03, y + 0.95, D - 0.05, 'bt');
    }
  });
  b.solid(len / 2, D / 2, len, D, G - 0.3, G, { surface: 'wood' });
  b.solid(len / 2, D / 2, len, D, G + fh - 0.3, G + fh, { surface: 'wood' });
}

// ---------------- industries ----------------
const IND = S('metal', 0x8d8a80, { wear: 0.7, rough: 0.6 });

export function newIndustries(b: Builder, p: P2[], h: number) {
  const f = frameOf(p), col = 0xb7a48c, wall = S('concrete', col, { wear: 0.7, scale: 2 }), trim = smooth(0xbcae98);
  const roof = S('tar', 0x8c8a82, { wear: 0.7, scale: 1.5 });
  b.at(f.cx, 0, f.cz, f.rot, () => {
    const r: R4 = [-f.w / 2, -f.d / 2, f.w / 2, f.d / 2];
    const g = sample(b, rp(r)), F = g.at(0.6) + 0.2, bot = g.min - DEEP, H = Math.max(h, 9.5), fh = (H - 0.8) / 2;
    const st: Fac = { wall, floors: 2, fh, bay: 6.2, ww: 5.0, wh: 2.7, sill: 1.1, top: 0.8, pier: 0.3, pierS: trim, belt: trim, win: { cols: 10, rows: 5, frame: IND, fw: 0.05, d: 0.5, milk: 0.3, broken: 0.06, sill: trim } };
    const halves: R4[] = [[r[0], r[1], 0, r[3]], [0, r[1], r[2], r[3]]];
    halves.forEach((q, i) => {
      chunk(b, 'newIndustries' + (i ? 'B' : 'A'), 240, col);
      for (const e of exposed(q, [halves[1 - i]])) {
        footing(b, e, F, bot);
        onEdge(b, e, F, (len) => {
          fac(b, len, { ...st, door: 0.5 });
          if (e.len > 30 && e.nz < 0) flood(b, len / 2 + 3.1, fh + 0.2, { glare: 2.2 });
        });
        b.with(trim, () => { mould(b, e, F + H, [[0, 0], [0.1, 0.05], [0.1, 0.8], [-0.4, 0.8], [-0.4, 0]], 0.1); });
      }
      b.with(FOUND, () => b.aabb(q[0] + 0.6, bot, q[1] + 0.6, q[2] - 0.6, F + H - 0.05, q[3] - 0.6, 'bt'));
      b.with(roof, () => b.floor(q[0], q[1], q[2], q[3], F + H));
      b.solid((q[0] + q[2]) / 2, 0, q[2] - q[0], f.d, bot, F + H);
      for (let x = q[0] + 6; x < q[2] - 4; x += 9) { vent(b, x, F + H, -4, 1.3); vent(b, x + 3, F + H, 4, 1.1); }
    });
  });
}

export function modelIndustries(b: Builder, p: P2[]) {
  const f = frameOf(p), col = 0xa99d8a, wall = conc(col, { wear: 0.8, scale: 1.8 }), trim = conc(0xa39784, { wear: 0.8 });
  const roof = S('tar', 0x77705f, { wear: 0.8 });
  const fr = S('rust', 0xb0a090, { wear: 0.6 });
  b.at(f.cx, 0, f.cz, f.rot, () => {
    const rs = decompose(f.p, 1.5), g = sample(b, f.p), F = g.at(0.8), bot = g.min - DEEP, fh = 4.2, H = 3 * fh + 0.6;
    const st: Fac = { wall, floors: 3, fh, bay: 4.6, ww: 4.0, wh: 2.3, sill: 1.0, margin: 0.4, top: 0.6, win: { cols: 8, rows: 4, frame: fr, fw: 0.05, d: 0.45, milk: 0.2, broken: 0.25 } };
    rs.forEach((r, i) => {
      chunk(b, i === 0 ? 'modelIndustries' : 'modelIndustriesB', 220, col);
      for (const e of exposed(r, rs.filter((o) => o !== r))) {
        under(b, e, F, bot, { ...st, win: { ...st.win, broken: 0.4 } }, 2);
        onEdge(b, e, F, (len) => fac(b, len, { ...st, door: i === 0 && len > 15 ? 0.4 : undefined }));
        b.with(trim, () => mould(b, e, F + H, [[0, 0], [0, 0.5], [-0.35, 0.5], [-0.35, 0]]));
      }
      b.with(FOUND, () => b.aabb(r[0] + 0.6, bot, r[1] + 0.6, r[2] - 0.6, F + H - 0.05, r[3] - 0.6, 'bt'));
      b.with(roof, () => b.floor(r[0], r[1], r[2], r[3], F + H));
      b.solid((r[0] + r[2]) / 2, (r[1] + r[3]) / 2, r[2] - r[0], r[3] - r[1], bot, F + H);
    });
    // stair penthouse
    chunk(b, 'modelIndustries', 220, col);
    const r = rs[0], cx = r[2] - 4, cz = (r[1] + r[3]) / 2, pr: R4 = [cx - 3, cz - 2.5, cx + 3, cz + 2.5];
    for (const e of edges(rp(pr))) onEdge(b, e, F + H, (len) => fac(b, len, { ...st, floors: 1, fh: 3.4, top: 0, bay: 4, ww: 3, wh: 1.6 }));
    flatRoof(b, rp(pr), F + H + 3.4, roof, trim, 0.3);
    b.solid(cx, cz, 6, 5, F + H, F + H + 3.4);
  });
}

// ---------------- powerhouse ----------------
export function powerhouse(b: Builder, p: P2[]) {
  const f = frameOf(p), col = 0xa39784, wall = conc(col, { wear: 0.75, scale: 1.8 }), trim = conc(0x978c7a, { wear: 0.75 });
  const roof = S('tar', 0x6c665e, { wear: 0.8 });
  b.at(f.cx, 0, f.cz, f.rot, () => {
    let rs = decompose(f.p, 1.8);
    // the long boiler hall steps down into a lower west wing
    if (rs[0][2] - rs[0][0] > 30) { const r = rs[0], xm = r[0] + (r[2] - r[0]) * 0.36; rs = [[xm, r[1], r[2], r[3]], [r[0], r[1], xm, r[3]], ...rs.slice(1)]; }
    const g = sample(b, rp(rs[0])), F = g.med + 0.2, bot = sample(b, f.p).min - DEEP;
    const hs = [9.5, 6, 7.5, 6, 6];
    const st: Fac = { wall, floors: 1, fh: 8, bay: 4.5, ww: 2.8, wh: 4.6, sill: 2.0, top: 1, pier: 0.35, pierS: trim, win: { cols: 5, rows: 8, frame: RUST, fw: 0.05, d: 0.45, milk: 0.35, broken: 0.15, sill: trim } };
    rs.forEach((r, i) => {
      chunk(b, i === 0 ? 'powerhouse' : 'powerhouseB', 220, col);
      const H = hs[i] ?? 6;
      const s: Fac = i === 0 ? st : { ...st, fh: H - 0.6, top: 0.6, wh: H * 0.45, sill: H * 0.3, win: { ...st.win, rows: 5 } };
      for (const e of edges(rp(r))) {
        const mx = e.mx + e.nx * 0.5, mz = e.mz + e.nz * 0.5;
        const nb = rs.findIndex((o, j) => j !== i && mx > o[0] && mx < o[2] && mz > o[1] && mz < o[3]);
        if (nb >= 0) {
          const nh = hs[nb] ?? 6;
          if (nh < H) onEdge(b, e, F, (len) => { b.set(wall); b.panel(0, nh, len, H); });
          continue;
        }
        under(b, e, F, bot, { ...st, fh: 4, wh: 2, sill: 1, win: { ...st.win, rows: 4 } }, 2);
        onEdge(b, e, F, (len) => {
          fac(b, len, { ...s, door: len > 12 ? 0.5 : undefined });
          if (i === 0 && len > 20) flood(b, len * 0.3, H - 1, { glare: 2.2, color: 0xffc890 });
        });
      }
      flatRoof(b, rp(r), F + H, roof, trim, 0.7);
      if (!b.lo) b.with(trim, () => b.sweep(rp(r), F + H - 0.5, bandP(0.15, 0.35)));
      b.solid((r[0] + r[2]) / 2, (r[1] + r[3]) / 2, r[2] - r[0], r[3] - r[1], bot, F + H);
      if (i === 0) {
        const cx = (r[0] + r[2]) / 2, cz = (r[1] + r[3]) / 2, w = r[2] - r[0], d = r[3] - r[1];
        // clerestory monitor
        const mr: R4 = [cx - w * 0.3, cz - d * 0.18, cx + w * 0.3, cz + d * 0.18];
        for (const e of edges(rp(mr))) onEdge(b, e, F + H, (len) => fac(b, len, { wall, floors: 1, fh: 2.4, bay: 3, ww: 2.2, wh: 1.3, sill: 0.6, win: { cols: 4, rows: 2, frame: RUST, broken: 0.3, d: 0.25 } }));
        gable(b, mr, F + H + 2.4, 1.0, 0.3, S('corrugated', 0x7d7468, { wear: 0.8 }), wall, trim, F + H);
        b.with(RUST, () => { b.box(r[2] - 3, F + H, cz, 3, 2.5, 3); if (!b.lo) b.tube([r[0] + 2, F + H + 0.6, r[1] + 1.2], [r[2] - 2, F + H + 0.6, r[1] + 1.2], 0.3, 8, 0.3, true); });
      }
    });
  });
}

// ---------------- ruins ----------------
function ruinWall(b: Builder, len: number, H: number, floors: number, top: P2[], extra: P2[][], s: Surf, inner: Surf, o: { bay?: number; ww?: number; wh?: number; t?: number; door?: boolean } = {}) {
  const t = o.t ?? 0.4, fh = H / floors, n = Math.max(1, Math.round((len - 1) / (o.bay ?? 3))), bay = (len - 1) / n;
  const ww = Math.min(o.ww ?? 1.2, bay - 0.8), wh = o.wh ?? fh * 0.55;
  const holes: (Hole | P2[])[] = [...extra];
  if (len > 2.4) for (let f = 0; f < floors; f++) for (let i = 0; i < n; i++) {
    if (b.lo && (i % 2 || f === 0 && floors > 1 && len > 20)) continue;
    const cx = 0.5 + (i + 0.5) * bay, y = f * fh;
    if (f === 0 && o.door && i === Math.floor(n / 2)) holes.push([cx - 0.7, 0.05, cx + 0.7, 2.6]);
    else holes.push([cx - ww / 2, y + fh * 0.25, cx + ww / 2, y + fh * 0.25 + wh]);
  }
  shell(b, len, -0.5, top, holes, t, s, inner);
  if (b.hi) b.with(s, () => { for (const h of holes) if (typeof h[0] === 'number') { const [a, y, c] = h as Hole; if (y > 0.5) b.aabb(a - 0.1, y - 0.12, -0.05, c + 0.1, y, 0.1, 'k'); } });
  b.solid(len / 2, -t / 2, len, t, -0.5, H);
}

export function wardensHouse(b: Builder, p: P2[]) {
  const f = frameOf(p, false), col = 0xa89a88, s = conc(col, { wear: 0.8, scale: 1.5 }), inner = conc(0x8c8072, { wear: 0.8, ao: 0.85 });
  chunk(b, 'wardensHouse', 160, col);
  b.at(f.cx, 0, f.cz, f.rot, () => {
    const q = simplify(f.p, 0.5), g = sample(b, q), F = g.at(0.6) + 0.2, bot = g.min - DEEP, H = 8.2;
    b.with(FOUND, () => b.prism(q, bot, F, { roof: S('rubble', 0x8a8276, { wear: 0.8 }) }));
    b.solidPoly(q, bot, F);
    const es = edges(q);
    const west = es.filter((e) => e.nx < -0.7).sort((a, c) => c.len - a.len)[0];
    const south = es.filter((e) => e.nz > 0.7).sort((a, c) => c.len - a.len)[0];
    const seg = b.q(6, 4, 1);
    for (const e of es) onEdge(b, e, F, (len) => {
      let top: P2[] = [[0, H], [len, H]];
      const extra: P2[][] = [];
      if (e === west) {
        const gw = Math.min(6.5, len * 0.4), gh = 3.4;
        const c1 = gw / 2 + 0.3, c2 = len - gw / 2 - 0.3;
        top = [[0, H], ...mission(c1 - gw / 2, c1 + gw / 2, H, gh, seg), ...mission(c2 - gw / 2, c2 + gw / 2, H, gh, seg), [len, H]];
        for (const c of [c1, c2]) extra.push(archPts(c - 0.4, c + 0.4, H + 0.5, H + 1.7, b.q(8, 6, 3)));
      } else if (e === south) {
        top = [[0, H], [len / 2, H + 3.2], [len, H]];
        extra.push(archPts(len / 2 - 0.4, len / 2 + 0.4, H + 0.4, H + 1.5, b.q(8, 6, 3)));
      }
      ruinWall(b, len, H, 2, top, extra, s, inner, { door: e === west, ww: 1.25, wh: 2.3 });
      if (e === west) {
        // porch
        const n = Math.round((len - 1) / 3), x = 0.5 + (Math.floor(n / 2) + 0.5) * (len - 1) / n;
        const gb = Math.min(0, b.groundAt(x, 3));
        b.with(s, () => {
          b.aabb(x - 2, gb - DEEP, 0, x + 2, 0.05, 2.6, 'kb');
          for (const k of [-1.7, 1.7]) b.box(x + k, 0, 2.3, 0.5, 3.2, 0.5);
          b.aabb(x - 2.1, 3.2, 0, x + 2.1, 3.7, 2.7, 'k');
          b.extrude([[x - 2.1, 3.7], [x + 2.1, 3.7], [x, 4.8]], 0, 2.7);
          flight(b, x - 1.2, x + 1.2, 0.05, Math.min(-0.3, gb), 2.6, 0.32, 0.17, gb - DEEP);
        });
        b.solid(x, 1.3, 4, 2.6, gb - DEEP, 0.05);
      }
    });
    // chimney and broken interior walls
    b.with(conc(0x8e7c68, { wear: 0.8 }), () => { b.box(1.5, F, -1, 1.3, H + 4, 1.0); b.box(1.5, F + H + 4, -1, 1.5, 0.3, 1.2); });
    b.solid(1.5, -1, 1.3, 1, F, F + H + 4);
    b.at(-f.w / 2 + 0.4, F, 2, 0, () => shell(b, 6, 0, [[0, 4.5], [2, 4.2], [3, 3], [4.5, 3.4], [6, 1.2]], [[2, 0.05, 3.2, 2.4]], 0.3, inner));
    b.at(1, F, -f.d / 2 + 0.4, -Math.PI / 2, () => shell(b, 6, 0, [[0, 6], [2.5, 5], [4, 5.5], [6, 2]], [], 0.3, inner));
    debris(b, [-f.w / 2 + 1.5, -f.d / 2 + 1.5, f.w / 2 - 2.5, f.d / 2 - 3], F, 30, 11, S('rubble', 0x9a9084));
  });
}

export function officersClub(b: Builder, p: P2[]) {
  const f = frameOf(p), col = 0xb3ab9c, s = conc(col, { wear: 0.8, scale: 1.6 }), inner = conc(0x857c70, { wear: 0.8, ao: 0.8 });
  chunk(b, 'officersClub', 180, col);
  b.at(f.cx, 0, f.cz, f.rot, () => {
    const r: R4 = [-f.w / 2, -f.d / 2, f.w / 2, f.d / 2], g = sample(b, rp(r)), F = g.med + 0.3, bot = g.min - DEEP, H = 7.6, fh = 3.8;
    b.with(FOUND, () => b.prism(rp(r), bot, F, { roof: S('concrete', 0x8a847a, { wear: 0.8 }) }));
    b.solid(0, 0, f.w, f.d, bot, F);
    const R = rng(21);
    for (const e of edges(rp(r))) onEdge(b, e, F, (len) => {
      if (len < 16) {
        const end = e.nx < 0;
        const top: P2[] = end ? [[0, H], ...mission(0.3, len - 0.3, H, 4.6, b.q(6, 4, 1), true), [len, H]] : [[0, H], [len * 0.2, H + 1.6], [len * 0.3, H + 2.1], [len / 2, H + 4], [len * 0.75, H + 2], [len * 0.8, H + 1.2], [len, H]];
        const arch = archPts(len / 2 - 0.7, len / 2 + 0.7, H + 0.5, H + 1.9, b.q(8, 6, 3));
        // open colonnade
        const n = 3, bay = len / n, holes: (Hole | P2[])[] = [arch];
        for (let i = 0; i < n; i++) for (let k = 0; k < 2; k++) {
          const a = i * bay + 0.45, c = (i + 1) * bay - 0.45, y0 = k * fh + 0.5, y1 = k * fh + fh - 0.5, ch = k ? 0.15 : 0.6;
          holes.push(b.lo ? [a, y0, c, y1] : [[a, y0], [c, y0], [c, y1 - ch], [c - ch, y1], [a + ch, y1], [a, y1 - ch]]);
        }
        shell(b, len, -0.5, top, holes, 0.45, s, inner);
        b.solid(len / 2, -0.22, len, 0.45, -0.5, H);
      } else {
        // long wall with a broken, uneven crest
        const top: P2[] = [[0, H]];
        for (let x = 3; x < len - 2; x += b.lo ? 9 : 3) top.push([x, H + (R() < 0.3 ? 0.8 + R() : R() * 0.25)]);
        top.push([len, H]);
        ruinWall(b, len, H, 2, top, [], s, inner, { bay: 3.6, ww: 1.5, wh: 2.2, t: 0.45, door: true });
        if (!b.lo) b.with(s, () => b.aabb(0, fh - 0.15, 0, len, fh + 0.1, 0.1, 'k'));
      }
    });
    // surviving floor slab at the ends and cross walls
    b.with(S('concrete', 0x958e82, { wear: 0.8 }), () => {
      b.aabb(r[0] + 0.4, F + fh - 0.25, r[1] + 0.4, r[0] + 5, F + fh, r[3] - 0.4, '');
      b.aabb(r[2] - 4, F + fh - 0.25, r[1] + 0.4, r[2] - 0.4, F + fh, r[3] - 0.4, '');
    });
    b.solid(r[0] + 2.7, 0, 4.6, f.d - 0.8, F + fh - 0.3, F + fh);
    for (const x of [r[0] + 5, 2, r[2] - 4]) b.at(x, F, r[1] + 0.45, -Math.PI / 2, () => {
      const L = f.d - 0.9;
      shell(b, L, 0, [[0, H], [L * 0.4, H - 1 - R() * 2], [L * 0.7, H - 0.5 - R() * 2], [L, H]], [[L / 2 - 0.8, 0.05, L / 2 + 0.8, 2.6]], 0.35, inner);
      b.solid(L / 2, -0.17, L, 0.35, 0, H - 2);
    });
    b.with(conc(0x8a7a6a, { wear: 0.8 }), () => b.box(-3, F, r[3] - 1.2, 1.4, H + 4.5, 1.2));
    if (!b.lo) b.with(RUST, () => { for (let i = 0; i < 4; i++) { const x = r[0] + 8 + i * 4; b.beam([x, F + H - 0.5, r[1] + 0.4], [x + 1, F + (i % 2 ? 0.3 : H - 1), i % 2 ? 0 : r[3] - 0.4], 0.15, 0.3); } });
    debris(b, [r[0] + 6, r[1] + 1, r[2] - 5, r[3] - 1], F, 40, 4, S('rubble', 0x9a9084));
  });
}

// ---------------- sally port and chapel ----------------
export function sallyPort(b: Builder, p: P2[]) {
  let f = frameOf(p);
  // local +z faces uphill (inland)
  const gi = (s: number) => { const c = Math.cos(f.rot), n = Math.sin(f.rot); return b.ground(f.cx + s * 8 * n, f.cz + s * 8 * c); };
  if (gi(1) < gi(-1)) f = frameOf(p, true, true);
  const col = 0xbdb5a4, wall = conc(col, { wear: 0.7 }), stone = S('ashlar', 0xa89c88, { wear: 0.8, scale: 0.6 }), trim = smooth(0xc4bdb0);
  const roof = S('corrugated', 0x9a8a68, { wear: 0.8 });
  chunk(b, 'sallyPort', 220, col);
  b.at(f.cx, 0, f.cz, f.rot, () => {
    const r: R4 = [-f.w / 2, -f.d / 2 + 1, f.w / 2, f.d / 2 - 1];
    const g = sample(b, rp(r)), F = g.med, bot = g.min - DEEP, G = 5.5, U = 4.2, W = 4.4, sp = 3.0;
    const L = r[2] - r[0], D = r[3] - r[1];
    // gate passage runs along x through the middle
    const zc = (r[1] + r[3]) / 2, side = (D - W) / 2;
    for (const s of [-1, 1]) {
      const z0 = s < 0 ? r[1] : zc + W / 2, z1 = z0 + side;
      b.with(stone, () => b.aabb(r[0], bot, z0, r[2], F, z1, 'bt'));
      b.solid(0, (z0 + z1) / 2, L, side, bot, F + G);
      for (const e of edges(rp([r[0], z0, r[2], z1]))) onEdge(b, e, F, (len) => {
        if (e.nz * s < -0.7) { b.with({ ...stone, ao: 0.7 }, () => b.panel(0, 0, len, G)); return; }
        fac(b, len, { wall: stone, floors: 1, fh: G, bay: len > 8 ? 5 : 3, ww: 1.0, wh: 1.7, sill: 1.85, margin: 0.6, far: false, win: { d: 0.5, cols: 2, rows: 3, bars: true, frame: STEEL, sill: trim } });
      });
    }
    b.with({ ...stone, ao: 0.6 }, () => b.aabb(r[0], F + G - 0.3, zc - W / 2, r[2], F + G, zc + W / 2, 'tfk'));
    b.with(S('paving', 0x8a857c, { wear: 0.8 }), () => b.aabb(r[0] - 1, bot, zc - W / 2, r[2] + 1, F, zc + W / 2));
    b.solid(0, zc, L + 2, W, bot, F);
    for (const s of [-1, 1]) b.at(s * L / 2, F, zc - s * (W / 2), s * Math.PI / 2, () => {
      b.with(stone, () => arcade(b, W, G, 1.2, 1, W - 0.02, sp, { rise: 1.8 }));
      if (!b.lo) b.with(trim, () => archRing(b, W / 2, sp, W / 2 - 0.05, 0.45, 0.15, 0, 1.8));
      if (s > 0 && !b.lo) b.with({ ...STEEL, kind: 'cutout', aux: CUT.bars }, () => b.panel(0.1, 3.6, W - 0.1, 4.9, -1.3));
      flood(b, W / 2, G + 0.2, { glare: 2, real: s > 0 ? 50 : 0 });
    });
    b.solid(0, zc, L, W, F + G - 1, F + G);
    // guardhouse above
    const u: R4 = [r[0] + 0.3, r[1] + 0.8, r[2] - 0.3, r[3] - 0.8];
    b.with(trim, () => { b.aabb(r[0] - 0.2, F + G - 0.1, r[1] - 0.2, r[2] + 0.2, F + G + 0.3, r[3] + 0.2, ''); });
    for (const e of edges(rp(u))) onEdge(b, e, F + G + 0.3, (len) => fac(b, len, { wall, floors: 1, fh: U, bay: 3.4, ww: 1.2, wh: 2.0, sill: 1.0, win: { cols: 2, rows: 4, frame: S('paint', 0xd0ccc0), sill: trim } }));
    const y = F + G + 0.3 + U, rh = 4.2;
    gable(b, u, y, rh, 0.5, roof, wall, trim, F + G);
    // dormers
    if (!b.lo) for (const s of [-1, 1]) for (let i = -2; i <= 2; i++) {
      const x = i * (L / 6), z = zc + s * ((u[3] - u[1]) / 2 - 1.6);
      b.at(x, y + 1.2, z, s > 0 ? 0 : Math.PI, () => {
        const ds = S('siding', 0xc8c4b8, { wear: 0.6 }), dh: Hole = [-0.55, 0.1, 0.55, 1.35];
        b.with(ds, () => { b.aabb(-0.9, -1, -3, 0.9, 1.6, 0, 'bkf'); holedWall(b, -0.9, -1, 0.9, 1.6, [dh]); });
        win(b, dh, { wall: ds, d: 0.25, cols: 2, rows: 3, frame: trim, sill: trim });
        b.with(roof, () => { b.quad([1.15, 1.5, 0.25], [1.15, 1.5, -3.5], [0, 2.5, -3.5], [0, 2.5, 0.25]); b.quad([-1.15, 1.5, -3.5], [-1.15, 1.5, 0.25], [0, 2.5, 0.25], [0, 2.5, -3.5]); });
        b.with(trim, () => b.face([-0.9, 1.6, 0], [0.9, 1.6, 0], [0, 2.4, 0]));
      });
    }
    // crenellated end parapets
    if (!b.lo) b.with(stone, () => { for (const s of [-1, 1]) for (let z = r[1] + 0.4; z < r[3]; z += 1.6) if (Math.abs(z - zc) > W / 2) b.box(s * (L / 2 - 0.2), F + G + 0.3, z, 0.4, 0.8, 0.8); });
  });
}

export function chapel(b: Builder, p: P2[]) {
  const f = frameOf(p, false), col = 0xd2ccbc, wall = smooth(col, { wear: 0.6, scale: 3 }), trim = smooth(0xd8d2c4);
  const long = f.d >= f.w;
  chunk(b, 'chapel', 120, col);
  b.at(f.cx, 0, f.cz, f.rot + (long ? 0 : Math.PI / 2), () => {
    const w = long ? f.w : f.d, d = long ? f.d : f.w, r: R4 = [-w / 2, -d / 2, w / 2, d / 2];
    const g = sample(b, rp(r)), F = g.at(0.7), bot = g.min - DEEP, H = 5.5;
    const st: Fac = { wall, floors: 1, fh: H, bay: 3.2, ww: 1.1, wh: 2.4, sill: 1.6, win: { cols: 3, rows: 5, frame: S('paint', 0x5a5048), sill: trim } };
    for (const e of edges(rp(r))) {
      under(b, e, F, bot, { ...st, fh: 3.6, wh: 1.6, sill: 1.0 }, 2);
      onEdge(b, e, F, (len) => {
        if (Math.abs(e.nz) > 0.7) {
          const top: P2[] = [[0, H + 0.8], [0.8, H + 0.8], ...mission(0.8, len - 0.8, H, 4.4, b.q(6, 4, 1), true), [len - 0.8, H + 0.8], [len, H + 0.8]];
          const c = len / 2, holes: Hole[] = [[c - 0.9, 0.05, c + 0.9, 3.0], [c - 3.2, 1.8, c - 2.1, 3.8], [c + 2.1, 1.8, c + 3.2, 3.8]];
          const arch = archPts(c - 0.55, c + 0.55, H + 0.6, H + 1.8, b.q(8, 6, 3));
          shell(b, len, 0, top, b.lo ? [] : [...holes, arch], 0.4, wall);
          door(b, holes[0], 0xc8b890, 0.35);
          for (const h of holes.slice(1)) win(b, h, { cols: 3, rows: 4, frame: S('paint', 0x5a5048), sill: trim, d: 0.35 });
          b.with(S('metal', 0x3a3632, { ao: 0.6 }), () => b.extrude(arch, b.lo ? 0.05 : -0.3, b.lo ? 0.05 : -0.3));
          if (!b.lo) b.with(trim, () => { for (const x of [0.4, len - 0.4]) b.box(x, H + 0.8, -0.2, 1.0, 0.25, 0.7, ''); });
        } else fac(b, len, st);
      });
    }
    gable(b, [r[0], r[1] + 0.4, r[2], r[3] - 0.4], F + H, 3.2, 0.2, S('clay', 0xd8c8c0, { wear: 0.6 }), wall, trim, bot, false);
  });
}

// ---------------- storehouse and small buildings ----------------
export function storehouse(b: Builder, p: P2[]) {
  const f = frameOf(p), col = 0xd6d3ca, wall = smooth(col, { wear: 0.55 }), trim = smooth(0xc8c5bc);
  chunk(b, 'quartermaster', 200, col);
  b.at(f.cx, 0, f.cz, f.rot, () => {
    const r: R4 = [-f.w / 2, -f.d / 2, f.w / 2, f.d / 2], g = sample(b, rp(r)), F = g.med + 0.2, bot = g.min - DEEP, H = 11.4;
    const st: Fac = { wall, floors: 3, fh: 3.8, bay: 3.6, ww: 1.1, wh: 1.9, sill: 1.0, win: { cols: 2, rows: 3, frame: S('paint', 0x6a6a66), sill: trim, d: 0.45 } };
    for (const e of edges(rp(r))) {
      under(b, e, F, bot, st, 1);
      onEdge(b, e, F, (len) => {
        fac(b, len, { ...st, door: 0.5 });
        if (Math.abs(e.nx) > 0.7) glass(b, len / 2 - 0.5, H + 1.2, len / 2 + 0.5, H + 2.4, 0.05);
      });
    }
    gable(b, r, F + H, 4.5, 0.5, S('metal', 0x8e8c86, { wear: 0.7, scale: 2 }), wall, trim, bot);
  });
}

export function electricShop(b: Builder, p: P2[]) {
  const f = frameOf(p), col = 0xcfc8b8, white = S('rustic', 0xc4bdb0, { wear: 0.8, scale: 0.3 });
  chunk(b, 'electricShop', 100, col, 'brick');
  b.at(f.cx, 0, f.cz, f.rot, () => {
    const r: R4 = [-f.w / 2, -f.d / 2, f.w / 2, f.d / 2], g = sample(b, rp(r)), F = g.med + 0.2, bot = g.min - DEEP, H = 4.2;
    for (const e of edges(rp(r))) {
      footing(b, e, F, bot);
      onEdge(b, e, F, (len) => {
        fac(b, len, { wall: white, floors: 1, fh: H, bay: 3.4, ww: 1.3, wh: 1.9, sill: 1.1, door: 0.5, doorC: 0xc8c2b4, win: { cols: 3, rows: 4, frame: S('paint', 0xd8d4c8), sill: white } });
        if (b.hi && e.nz > 0.7) b.with(S('paint', 0x2a2a2a), () => text3d(b, 'ELECTRIC SHOP', len / 2, 3.4, 0.01, 0.35, { depth: 0.02 }));
      });
    }
    gable(b, r, F + H, 2.0, 0.4, S('corrugated', 0x8f8a80, { wear: 0.8 }), white, smooth(0xcfcabd), bot);
  });
}

export function small(b: Builder, name: string, p: P2[], o: { h?: number; col?: number; roof?: 'flat' | 'gable' | 'hip'; roofS?: Surf; tex?: Surf['tex']; lit?: boolean } = {}) {
  const f = frameOf(p), col = o.col ?? 0xb8b0a0, wall = S(o.tex ?? 'paint', col, { wear: 0.65, scale: o.tex ? 1 : 3 }), H = o.h ?? 3.4;
  const roof = o.roofS ?? S('tar', 0x77736c, { wear: 0.7 });
  chunk(b, name, 60, col, o.tex === 'siding' ? 'wood' : 'concrete');
  b.at(f.cx, 0, f.cz, f.rot, () => {
    const r: R4 = [-f.w / 2, -f.d / 2, f.w / 2, f.d / 2], g = sample(b, rp(r), 2), F = g.med + 0.15, bot = g.min - DEEP;
    for (const e of edges(rp(r))) {
      footing(b, e, F, bot, FOUND, false);
      onEdge(b, e, F, (len) => fac(b, len, { wall, floors: 1, fh: H, bay: 3, ww: 1.0, wh: 1.2, sill: 1.3, margin: 0.5, door: e.nz > 0.7 ? 0.5 : undefined, far: false, lit: o.lit ? 0.3 : 0, win: { cols: 2, rows: 2, d: 0.4 } }));
    }
    if (o.roof === 'gable') gable(b, r, F + H, Math.min(2.2, f.d * 0.3), 0.35, roof, wall, smooth(shade(col, 0.95)), bot);
    else if (o.roof === 'hip') { hip(b, r, F + H, Math.min(2.2, f.d * 0.28), 0.5, roof, smooth(shade(col, 0.95))); b.solid(0, 0, f.w, f.d, bot, F + H + 0.6); }
    else { flatRoof(b, rp(r), F + H, roof, wall, 0.4, 0.25); b.solid(0, 0, f.w, f.d, bot, F + H); }
  });
}

export function smallRuin(b: Builder, name: string, p: P2[]) {
  const f = frameOf(p), s = conc(0x9a9082, { wear: 0.8 });
  chunk(b, name, 50, 0x9a9082);
  b.at(f.cx, 0, f.cz, f.rot, () => {
    const r: R4 = [-f.w / 2, -f.d / 2, f.w / 2, f.d / 2], g = sample(b, rp(r), 2), F = g.med, bot = g.min - DEEP, R = rng(Math.round(f.cx * 10) + 999);
    b.with(FOUND, () => b.prism(rp(r), bot, F + 0.1));
    b.solid(0, 0, f.w, f.d, bot, F + 0.1);
    for (const e of edges(rp(r))) onEdge(b, e, F, (len) => {
      const h = 1.5 + R() * 2;
      const mid = h * (0.5 + R() * 0.5);
      shell(b, len, 0, b.lo ? [[0, h], [len, h * 0.4]] : [[0, h], [len * 0.4, mid], [len * 0.7, h * 0.8], [len, h * 0.4]], [], 0.4, s);
      b.solid(len / 2, -0.2, len, 0.4, 0, h * 0.7);
    });
  });
}
