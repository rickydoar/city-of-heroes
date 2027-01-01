// Sutro Tower: three splayed steel legs, five crossarm levels and three guyed antenna masts (298 m).
import { type Builder, type Surf, type P2, type V3, CUT, rng, toPts, centroid, simplify, obb, area } from '../builder';
import { S, shade, lamp, roofClutter, parapet, decal, holedWall, windowIn, type Hole } from '../kit';
import type { LandmarkDef, Geo } from '../types';

const RED = 0xa84a38, WHITE = 0xd2cfc6;
const R0 = 45.7 / Math.sqrt(3), RW = 18.3 / Math.sqrt(3), RT = 30.5 / Math.sqrt(3);
const WAIST = 167.75, TOP = 232.25, TIP = 298;
// crossarm levels [bottom, top, kind]
const LEVELS: [number, number, 'girder' | 'truss' | 'crown'][] = [[52.5, 57.5, 'girder'], [112, 117, 'girder'], [165, 170.5, 'girder'], [196, 200.5, 'truss'], [227.5, 232.25, 'crown']];
const BANDS: [number, boolean][] = [[0, false], [40, true], [72, false], [108, true], [137, false], [163, true], [190, false], [218, true], [TOP, true]];

const radius = (y: number) => y <= WAIST ? R0 + (RW - R0) * (y / WAIST) : RW + (RT - RW) * ((y - WAIST) / (TOP - 2 - WAIST));
const legR = (y: number) => 2.3 - 0.5 * (y / TOP);
const isRed = (y: number) => { let r = false; for (const [h, red] of BANDS) if (y >= h) r = red; return r; };
const paint = (red: boolean, o: Partial<Surf> = {}): Surf => S('paint', red ? RED : WHITE, { wear: red ? 0.5 : 0.6, rough: 0.55, scale: 3, ...o });
const GALV = S('metal', 0x8d8f8e, { wear: 0.6 });
const DARK = S('metal', 0x34363a, { wear: 0.5 });
const RADOME = S('paint', 0xc9c8c2, { wear: 0.4, rough: 0.5 });
const CONC = S('worn', 0x9a958c, { wear: 0.75 });


/** Cheap three-sided member for cables and bracing. */
function rod(b: Builder, a: V3, c: V3, r: number) {
  const dx = c[0] - a[0], dy = c[1] - a[1], dz = c[2] - a[2], l = Math.hypot(dx, dy, dz) || 1;
  const d: V3 = [dx / l, dy / l, dz / l];
  const up: V3 = Math.abs(d[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0];
  let s: V3 = [d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]];
  const sl = Math.hypot(...s); s = [s[0] / sl, s[1] / sl, s[2] / sl];
  const t: V3 = [d[1] * s[2] - d[2] * s[1], d[2] * s[0] - d[0] * s[2], d[0] * s[1] - d[1] * s[0]];
  const i0 = b.count;
  for (let k = 0; k < 3; k++) {
    const an = k * 2.0944, ca = Math.cos(an), sa = Math.sin(an);
    const n: V3 = [s[0] * ca + t[0] * sa, s[1] * ca + t[1] * sa, s[2] * ca + t[2] * sa];
    b.vert(a[0] + n[0] * r, a[1] + n[1] * r, a[2] + n[2] * r, n[0], n[1], n[2], k * r, 0);
    b.vert(c[0] + n[0] * r, c[1] + n[1] * r, c[2] + n[2] * r, n[0], n[1], n[2], k * r, l);
  }
  for (let k = 0; k < 3; k++) { const p = i0 + k * 2, q = i0 + ((k + 1) % 3) * 2; b.quadI(p, q, q + 1, p + 1); }
}

/** Horizontal box truss in the current frame along +X, centred on z=0. */
function boxTruss(b: Builder, x0: number, x1: number, y0: number, y1: number, w: number, s: Surf, o: { m?: number; taperEnd?: number; deck?: boolean } = {}) {
  const L = x1 - x0, H = y1 - y0, m = o.m ?? 0.16, hw = w / 2;
  const n = Math.max(1, Math.round(L / (H * 0.95)));
  const bot = (x: number) => o.taperEnd ? y0 + (o.taperEnd) * Math.max(0, (x - x0) / L) : y0;
  const X = (k: number) => x0 + L * k / n;
  b.set(s);
  if (b.lo) {
    // thick chords and a few diagonals keep the silhouette at skyline distances
    b.beam([x0, y1 - 0.3, 0], [x1, y1 - 0.3, 0], w * 0.8, 0.7);
    b.beam([x0, bot(x0) + 0.3, 0], [x1, bot(x1) + 0.3, 0], w * 0.6, 0.6);
    const k = Math.max(2, Math.round(n / 1.5));
    for (let i = 0; i < k; i++) { const a = x0 + L * i / k, c = x0 + L * (i + 1) / k; b.beam([a, i % 2 ? y1 : bot(a), 0], [c, i % 2 ? bot(c) : y1, 0], 0.45); }
    return;
  }
  const cm = b.hi ? m * 1.7 : m * 2.4;
  for (const z of [-hw, hw]) {
    b.beam([x0, y1, z], [x1, y1, z], cm);
    b.beam([x0, bot(x0), z], [x1, bot(x1), z], cm);
    if (b.hi) for (let k = 0; k < n; k++) {
      const a = X(k), c = X(k + 1);
      b.beam([a, bot(a), z], [a, y1, z], m);
      b.beam([a, bot(a), z], [c, y1, z], m * 0.85);
      b.beam([a, y1, z], [c, bot(c), z], m * 0.85);
      if (k % 2 === 0) b.box(a, y1 - 0.45, z, 0.7, 0.6, cm + 0.04, '');
    } else b.with({ ...s, kind: 'cutout', aux: CUT.xbrace }, () => b.quad([x0, bot(x0), z], [x1, bot(x1), z], [x1, y1, z], [x0, y1, z], [[0, 0], [n, 0], [n, 1], [0, 1]]));
    if (b.hi) b.beam([x1, bot(x1), z], [x1, y1, z], m);
  }
  if (b.hi) for (let k = 0; k <= n; k++) {
    const a = X(k);
    b.beam([a, y1, -hw], [a, y1, hw], m); b.beam([a, bot(a), -hw], [a, bot(a), hw], m);
    if (k < n) { const c = X(k + 1); b.beam([a, bot(a), k % 2 ? hw : -hw], [c, bot(c), k % 2 ? -hw : hw], m * 0.7); }
  }
  if (o.deck) {
    b.with(GALV, () => b.aabb(x0, y1 + 0.1, -hw * 0.8, x1, y1 + 0.18, hw * 0.8, ''));
    for (const z of [-hw, hw]) {
      if (b.hi) {
        b.beam([x0, y1 + 1.2, z], [x1, y1 + 1.2, z], 0.06); b.beam([x0, y1 + 0.7, z], [x1, y1 + 0.7, z], 0.05);
        for (let k = 0; k <= n * 2; k++) b.box(x0 + L * k / (n * 2), y1, z, 0.06, 1.2, 0.06, 'bt');
      } else b.beam([x0, y1 + 1.2, z], [x1, y1 + 1.2, z], 0.1);
    }
  }
}

/** Solid plate girder with haunched ends, along +X. */
function girder(b: Builder, L: number, y0: number, y1: number, w: number, s: Surf) {
  const h = 2.2, hl = Math.min(5, L * 0.22);
  b.set(s);
  const prof: P2[] = [[-0.5, y0 - h], [hl, y0], [L - hl, y0], [L + 0.5, y0 - h], [L + 0.5, y1], [-0.5, y1]];
  b.extrude(prof, -w / 2, w / 2, { back: true });
  if (b.lo) return;
  b.with({ ...s, color: shade(s.color!, 0.92) }, () => {
    b.aabb(0, y1 - 0.15, -w / 2 - 0.25, L, y1 + 0.05, w / 2 + 0.25, '');
    b.aabb(hl, y0 - 0.08, -w / 2 - 0.2, L - hl, y0 + 0.12, w / 2 + 0.2, '');
    if (b.hi) {
      const n = Math.round(L / 2.2);
      for (let k = 1; k < n; k++) {
        const x = L * k / n, e = Math.min(x, L - x), yb = e < hl ? y0 - h * (1 - e / hl) : y0;
        b.aabb(x - 0.06, yb, -w / 2 - 0.14, x + 0.06, y1 - 0.15, w / 2 + 0.14, 'bt');
      }
      b.aabb(hl, (y0 + y1) / 2, -w / 2 - 0.08, L - hl, (y0 + y1) / 2 + 0.1, w / 2 + 0.08, '');
      for (const z of [-w / 2 - 0.2, w / 2 + 0.2]) {
        b.beam([1, y1 + 1.1, z], [L - 1, y1 + 1.1, z], 0.06); b.beam([1, y1 + 0.6, z], [L - 1, y1 + 0.6, z], 0.05);
        for (let x = 1.5; x < L - 1; x += 2.5) b.box(x, y1, z, 0.06, 1.1, 0.06, 'bt');
      }
    }
  });
}

/** Microwave drum antenna facing +Z. */
function drum(b: Builder, x: number, y: number, z: number, r: number) {
  if (b.lo) return;
  const seg = b.q(16, 8, 6);
  b.with(GALV, () => b.tube([x, y, z - r * 0.6], [x, y, z + r * 0.5], r, seg, r, true));
  b.with(RADOME, () => b.tube([x, y, z + r * 0.5], [x, y, z + r * 0.62], r * 0.97, seg, r * 0.9, true));
  if (b.hi) b.with(DARK, () => b.beam([x, y, z - 1.6], [x, y, z - r * 0.5], 0.15));
}

/** Open parabolic dish facing +Z. */
function dish(b: Builder, x: number, y: number, z: number, r: number, yaw = 0) {
  if (b.lo) return;
  b.at(x, y, z, yaw, () => {
    b.push(); b.rotX(Math.PI / 2);
    const prof: P2[] = [[0.05, -r * 0.35], [r * 0.5, -r * 0.26], [r, 0]];
    b.with(RADOME, () => { b.lathe(0, 0, 0, prof, b.q(16, 8, 6), { smooth: true }); b.lathe(0, 0.03, 0, prof, b.q(16, 8, 6), { smooth: true, inside: true }); });
    if (b.hi) b.with(DARK, () => { b.cyl(0, -r * 0.3, 0, 0.05, r * 0.9, 4); b.cyl(0, r * 0.55, 0, r * 0.12, r * 0.15, 6, r * 0.12, true, true); });
    b.pop();
    b.with(GALV, () => b.box(0, -r * 1.1, -r * 0.45, 0.2, r * 1.3, 0.2));
  });
}

function beacon(b: Builder, x: number, y: number, z: number, blink = true, size = 5) {
  b.with(lamp(0xff2010, 3, blink ? 1 : 0), () => b.box(x, y, z, b.q(0.4, 0.6, 1.2), b.q(0.5, 0.7, 1.2), b.q(0.4, 0.6, 1.2), ''));
  b.light(x, y + 0.3, z, 0xff1808, { glare: size, blink: blink ? 3 : 0 });
}

function build(b: Builder, geo: Geo) {
  // orientation from the OSM mast positions
  const masts = (geo.parts ?? []).filter((p) => p.desc?.startsWith('top_mast')).map((p) => centroid(toPts(p.rings[0])));
  const C: P2 = masts.length === 3 ? centroid(masts) : [-4.6, -4.6];
  const dirs: P2[] = (masts.length === 3 ? masts : [[-22.3, -4.6], [4.2, 10.6], [4.2, -19.8]] as P2[]).map((m) => { const dx = m[0] - C[0], dz = m[1] - C[1], l = Math.hypot(dx, dz); return [dx / l, dz / l]; });
  const gs = dirs.map((d) => b.ground(C[0] + d[0] * R0, C[1] + d[1] * R0));
  const Y = gs.reduce((a, c) => a + c, 0) / 3;
  const P = (i: number, y: number, dr = 0): V3 => { const r = radius(y) + dr; return [C[0] + dirs[i][0] * r, Y + y, C[1] + dirs[i][1] * r]; };
  const yaw = (i: number) => Math.atan2(dirs[i][0], dirs[i][1]); // +Z outward
  const rnd = rng(1973);
  b.wear = 0.5;

  // sections between crossarms; each carries everything above it
  const cuts = [0, 57.5, 117, 170.5, 200.5, TOP];
  const sec = (k: number) => `tower${k + 1}`;
  const sectionOf = (y: number) => { for (let k = 0; k < 5; k++) if (y < cuts[k + 1] - 0.01) return k; return 4; };
  const useSec = (k: number) => b.chunk(sec(k), { hp: [900, 700, 600, 500, 450][k], surface: 'metal', color: RED, supports: k < 4 ? [sec(k + 1)] : ['mast1', 'mast2', 'mast3'] });

  // ---------- footings ----------
  b.chunk('root');
  for (let i = 0; i < 3; i++) {
    const p = P(i, 0), g = b.groundRange(p[0], p[2], 9, 9);
    const top = Math.max(Y + 1.2, g.max + 0.8);
    b.at(p[0], 0, p[2], yaw(i), () => {
      b.with(CONC, () => { b.cyl(0, g.min - 6, 0, 5, top - g.min + 6, b.q(6, 6, 6), 4.6, true, false, Math.PI / 6); b.cyl(0, top, 0, 3.6, 1.6, 6, 3.1, true, false, Math.PI / 6); });
      b.with(DARK, () => {
        b.cyl(0, top + 1.6, 0, 2.9, 0.3, 6, 2.9, true, false, Math.PI / 6);
        if (b.hi) for (let k = 0; k < 12; k++) { const a = k / 12 * 6.283; b.cyl(Math.cos(a) * 2.5, top + 1.9, Math.sin(a) * 2.5, 0.12, 0.35, 6); }
      });
      b.solidCyl(0, 0, 4.6, g.min - 6, top, { surface: 'concrete' });
      b.solidCyl(0, 0, 3.2, top, top + 1.9, { surface: 'concrete' });
    });
  }

  // ---------- legs ----------
  const legRing = (i: number, y: number, grow = 0): V3[] => {
    const c = P(i, y), r = legR(y) * b.q(1, 1.05, 1.25) + grow, [dx, dz] = dirs[i];
    const out: V3[] = [];
    // chamfered triangle, apex outward
    const ch = b.hi ? 0.12 : 0;
    for (let k = 0; k < 3; k++) {
      const a = k * 2.0944;
      const v = (an: number): P2 => { const u = Math.cos(an) * r, w = Math.sin(an) * r; return [c[0] + dx * u - dz * w, c[2] + dz * u + dx * w]; };
      const A = v(a);
      if (!ch) { out.push([A[0], c[1], A[1]]); continue; }
      for (const o of [-2.0944, 2.0944]) { const B = v(a + o); out.push([A[0] + (B[0] - A[0]) * ch, c[1], A[1] + (B[1] - A[1]) * ch]); }
    }
    return area(out.map((q) => [q[0], q[2]] as P2)) > 0 ? out.reverse() : out;
  };
  const legSeg = (i: number, y0: number, y1: number, grow = 0, cap = false) => {
    const A = legRing(i, y0, grow), B = legRing(i, y1, grow);
    let acc = 0;
    for (let k = 0; k < A.length; k++) {
      const j = (k + 1) % A.length, l = Math.hypot(A[j][0] - A[k][0], A[j][2] - A[k][2]);
      b.quad(A[k], A[j], B[j], B[k], [[acc, y0], [acc + l, y0], [acc + l, y1], [acc, y1]]);
      acc += l;
    }
    if (cap) b.cap(B.map((q) => [q[0], q[2]] as P2), B[0][1]);
  };
  const stops = [...new Set([...BANDS.map((q) => q[0]), ...cuts, WAIST])].sort((a, c) => a - c);
  for (let s = 0; s < stops.length - 1; s++) {
    const y0 = stops[s], y1 = stops[s + 1];
    useSec(sectionOf(y0));
    for (let i = 0; i < 3; i++) {
      const red = isRed(y0 + 0.1);
      b.set(paint(red));
      legSeg(i, y0, y1, 0, y1 >= TOP);
      if (b.hi) {
        b.set(paint(red, { color: shade(red ? RED : WHITE, 0.85) }));
        for (let y = Math.ceil(y0 / 6) * 6; y < y1; y += 6) legSeg(i, y, y + 0.25, 0.05);
        // cable tray on the inner face
        const off = -legR(y0) * 0.5 - 0.25, off1 = -legR(y1) * 0.5 - 0.25;
        b.set(DARK);
        const [dx, dz] = dirs[i];
        for (const o of [-0.5, -0.2, 0.15, 0.45]) {
          const a = P(i, y0, off), c = P(i, y1, off1);
          rod(b, [a[0] - dz * o, a[1], a[2] + dx * o], [c[0] - dz * o, c[1], c[2] + dx * o], 0.09);
        }
        b.set(GALV);
        for (let y = Math.ceil(y0 / 3) * 3; y < y1; y += 3) { const a = P(i, y, -legR(y) * 0.5 - 0.2); b.at(a[0], a[1], a[2], yaw(i), () => b.box(0, 0, 0, 1.4, 0.1, 0.4, '')); }
      }
      const n = Math.max(1, Math.ceil((y1 - y0) / 8));
      for (let k = 0; k < n; k++) { const a = y0 + (y1 - y0) * k / n, c = y0 + (y1 - y0) * (k + 1) / n, m = P(i, (a + c) / 2); b.solidCyl(m[0], m[2], legR(a) * 0.8, Y + a, Y + c, { walk: false }); }
    }
  }

  // ---------- crossarms ----------
  LEVELS.forEach(([y0, y1, kind], k) => {
    useSec(k);
    const ym = (y0 + y1) / 2;
    for (let i = 0; i < 3; i++) {
      const A = P(i, ym), B = P((i + 1) % 3, ym);
      const s = paint(isRed(ym));
      b.edge([A[0], A[2]], [B[0], B[2]], Y, (L) => {
        const mid = b.toWorld(L / 2, 0, 1), out = Math.hypot(mid[0] - C[0], mid[2] - C[1]) > Math.hypot((A[0] + B[0]) / 2 - C[0], (A[2] + B[2]) / 2 - C[1]) ? 1 : -1;
        const w = kind === 'girder' ? 2.2 : 2.6;
        if (kind === 'girder') girder(b, L, y0, y1, w, s);
        else boxTruss(b, 0, L, y0, y1, w, s, { m: 0.2, deck: true });
        b.solid(L / 2, 0, L, w + 0.4, y0, y1 + (kind === 'girder' ? 0.05 : 0.18));
        if (kind === 'crown') {
          for (const end of [0, 1]) b.at(end ? L : 0, 0, 0, end ? 0 : Math.PI, () => {
            boxTruss(b, 0, 10.5, y0, y1, 2.2, s, { m: 0.18, deck: true });
            boxTruss(b, 10.5, 14, y0, y1, 1.6, s, { m: 0.14, taperEnd: 3.6 });
            b.solid(5.5, 0, 11, 2.4, y0, y1 + 0.18);
            // auxiliary antenna stack at the tip
            const stack = rnd() < 0.6, hh = 6 + rnd() * 5;
            if (stack) {
              b.set(s); b.cyl(13.6, y1, 0, b.q(0.15, 0.25, 0.4), hh, 6);
              if (!b.lo) b.with(RADOME, () => { for (let q = 0; q < 4; q++) b.box(13.6, y1 + 1.5 + q * (hh - 2) / 4, 0.4, 0.5, 1.1, 0.25, ''); });
            }
            beacon(b, 13.8, y1 + 0.2, 0, false, 3.5);
          });
        }
        // antennas along the crossarm
        const count = kind === 'crown' ? 5 : 3;
        for (let q = 0; q < count; q++) {
          const x = L * (0.2 + 0.6 * rnd()), t = rnd(), r = 0.6 + rnd() * 0.8, a = (rnd() - 0.5) * 1.2;
          if (b.lo) continue;
          b.at(x, y1 + 0.1, out * (w / 2 + 0.3), out > 0 ? 0 : Math.PI, () => {
            if (t < 0.35) drum(b, 0, -1.2 - r, 1.4, r);
            else if (t < 0.6) dish(b, 0, 2 + r, 0.3, r * 1.2, a);
            else {
              b.with(GALV, () => b.cyl(0, -1, 0.3, 0.08, 5, 5));
              b.with(RADOME, () => { for (const o of [-0.5, 0.5]) b.box(o, 1.6, 0.5, 0.35, 2, 0.18, ''); });
            }
          });
        }
      });
      // leg node collars and beacons
      const c = P(i, y1, legR(y1) + 0.3);
      if (!b.lo) { b.set(paint(isRed(ym), { color: shade(isRed(ym) ? RED : WHITE, 0.9) })); legSeg(i, y0 - (kind === 'girder' ? 2.4 : 0.6), y1 + 0.6, 0.18, true); }
      if (kind !== 'crown') beacon(b, c[0], c[1] + 0.6, c[2], k % 2 === 0, k % 2 === 0 ? 5 : 3.5);
    }
  });

  // diagonal tension bracing between levels
  if (!b.lo) {
    const spans: [number, number][] = [[4, 52.5], [57.5, 112], [117, 165], [170.5, 196], [200.5, 227.5]];
    spans.forEach(([a, c], k) => {
      useSec(k); b.set(S('metal', 0x55585c));
      for (let i = 0; i < 3; i++) {
        const j = (i + 1) % 3, r = b.hi ? 0.07 : 0.14;
        rod(b, P(i, a), P(j, c), r); rod(b, P(j, a), P(i, c), r);
      }
    });
  }

  // antenna clusters on the legs
  for (let i = 0; i < 3; i++) {
    const stackY = [178, 120, 205][i];
    for (let q = 0; q < 6; q++) {
      const y = stackY + q * 3.1; useSec(sectionOf(y));
      const p = P(i, y, legR(y) * 0.6);
      b.at(p[0], p[1], p[2], yaw(i) + (i % 2 ? 1.2 : -1.2), () => {
        if (b.lo) { if (q % 2 === 0) b.with(RADOME, () => b.box(0, -0.8, 1.6, 1.8, 1.8, 1, '')); }
        else drum(b, 0, 0, 1.8, 0.85);
      });
    }
    // FM panel arrays under the crown
    useSec(4);
    for (let q = 0; q < 4; q++) {
      const y = 206 + q * 4.5, p = P(i, y, legR(y));
      if (b.lo) continue;
      b.at(p[0], p[1], p[2], yaw(i), () => {
        b.with(paint(isRed(y)), () => { b.beam([0, 0, -0.3], [0, 0, 1.2], 0.15); b.box(0, -1.6, 1.2, 0.2, 3.2, 0.2, ''); b.box(0, -0.1, 1.2, 1.3, 0.2, 0.2, ''); });
        b.with(RADOME, () => { for (const o of [-0.45, 0.45]) b.cyl(o, -1.4, 1.45, 0.18, 2.8, b.q(8, 4, 4)); });
      });
    }
    for (let q = 0; q < 8; q++) {
      const y = 20 + rnd() * 200, a = (rnd() - 0.5) * 3, r = 0.5 + rnd() * 0.7;
      useSec(sectionOf(y));
      const p = P(i, y);
      b.at(p[0], p[1], p[2], yaw(i) + a, () => drum(b, 0, 0, legR(y) + 1.2, r));
    }
  }

  // ---------- masts ----------
  for (let i = 0; i < 3; i++) {
    b.chunk(`mast${i + 1}`, { hp: 120, surface: 'metal', color: WHITE });
    const c = P(i, TOP - 2), tip = i === 0 ? TIP : TIP - 4;
    const y0 = Y + TOP, H = tip - TOP;
    b.at(c[0], y0, c[2], yaw(i), () => {
      b.with(paint(true), () => b.cyl(0, -0.5, 0, 2.4, 1.2, 8, 2.0));
      b.solidCyl(0, 0, 2.2, -5, 0.7);
      b.solidCyl(0, 0, 1.2, 0, H * 0.45, { walk: false });
      b.solidCyl(0, 0, 0.6, H * 0.45, H, { walk: false });
      // [fraction of height, radius, red, lattice]
      const stages: [number, number, boolean, boolean][] = i === 0
        ? [[0.12, 0.75, true, false], [0.6, 0.6, false, false], [0.85, 0.45, true, false], [1, 0.3, true, false]]
        : [[0.16, 1.3, true, true], [0.3, 1.1, false, true], [0.58, 0.75, false, false], [0.66, 0.6, true, false], [0.86, 0.42, false, false], [1, 0.28, true, false]];
      let f0 = 0;
      for (const [f1, r, red, lat] of stages) {
        const a = f0 * H, e = f1 * H; f0 = f1;
        const s = paint(red); b.set(s);
        if (lat && !b.lo) {
          const corner = (k: number, y: number): V3 => { const an = k * 2.0944; return [Math.sin(an) * r, y, Math.cos(an) * r]; };
          for (let k = 0; k < 3; k++) b.beam(corner(k, a), corner(k, e), 0.22);
          const n = Math.round((e - a) / 2);
          for (let k = 0; k < 3; k++) {
            if (b.hi) for (let q = 0; q < n; q++) { const u = a + (e - a) * q / n, v = a + (e - a) * (q + 1) / n; b.beam(corner(k, v), corner(k + 1, v), 0.1); b.beam(corner(k, u), corner(k + 1, v), 0.1); b.beam(corner(k + 1, u), corner(k, v), 0.1); }
            else b.with({ ...s, kind: 'cutout', aux: CUT.xbrace }, () => b.quad(corner(k, a), corner(k + 1, a), corner(k + 1, e), corner(k, e), [[0, 0], [1, 0], [1, n], [0, n]]));
          }
          b.with(DARK, () => b.cyl(0, a, 0, 0.3, e - a, 5));
        } else {
          const rr = r * b.q(1, 1.15, 1.7) * (lat ? 0.7 : 1);
          b.cyl(0, a, 0, rr, e - a, b.q(12, 6, 4), rr * 0.95, true);
          if (b.hi && r > 0.5) b.with(RADOME, () => {
            // wrap-around panel antennas
            for (let y = a + 1; y < e - 3; y += 4.2) for (let k = 0; k < 4; k++) b.at(0, y, 0, k * 1.5708 + y, () => b.box(0, 0, r + 0.15, 0.4, 2.6, 0.2, ''));
          });
        }
        if (!b.lo && f1 < 1) b.with(s, () => b.cyl(0, e - 0.2, 0, r + 0.5, 0.3, 8, r + 0.5, true, true));
      }
      beacon(b, 0, H, 0, true, 7);
      beacon(b, 0, H * 0.58, 0.9, false, 3);
    });
    // guy wires to the crossarm tips and the midpoints of the crown
    if (!b.lo) {
      b.set(S('metal', 0x4a4c50));
      const anchors: V3[] = [];
      for (const j of [(i + 1) % 3, (i + 2) % 3]) {
        const o = P(j, TOP - 2), l = Math.hypot(o[0] - c[0], o[2] - c[2]), ux = (o[0] - c[0]) / l, uz = (o[2] - c[2]) / l;
        anchors.push([c[0] - ux * 13.5, y0, c[2] - uz * 13.5], [c[0] + ux * l * 0.5, y0, c[2] + uz * l * 0.5]);
              }
      for (const f of b.hi ? [0.55, 0.85] : [0.8]) for (const an of anchors) rod(b, [c[0], y0 + H * f, c[2]], an, b.hi ? 0.035 : 0.08);
    }
  }

  // ---------- transmitter building and sheds ----------
  (geo.buildings ?? []).forEach((g, n) => {
    const p = simplify(toPts(g.ring), 0.6);
    const big = Math.abs(area(p)) > 300, h = big ? 7.5 : Math.max(3, g.h ?? 4);
    const gr = b.groundRangePoly(p), base = gr.mean + 0.2;
    const wall = S(big ? 'concrete' : 'corrugated', big ? 0xa8a294 : 0x8e8a80, { wear: 0.7 });
    b.chunk(big ? 'transmitter' : `shed${n}`, { hp: big ? 200 : 50, surface: big ? 'concrete' : 'metal', color: wall.color });
    b.aoBase = base; b.aoRange = 3; b.aoMin = 0.7;
    b.with(CONC, () => b.prism(p, gr.min - 5, base, { top: false }));
    b.with(S('tar', 0x77756f, { wear: 0.7 }), () => b.cap(p, base + h));
    b.walls(p, base, (len, e) => {
      const holes: Hole[] = [];
      const kinds: number[] = [];
      if (b.hi && len > 5) {
        const m = Math.floor(len / 6);
        for (let q = 0; q < m; q++) {
          const x = len * (q + 0.5) / m, t = (q + e) % 4;
          if (t === 0) holes.push([x - 0.6, 0, x + 0.6, 2.3]);
          else if (t === 1 && big) holes.push([x - 1.6, 0, x + 1.6, 3.6]);
          else if (t === 2) holes.push([x - 1.5, 1.2, x + 1.5, 3.0]);
          else holes.push([x - 1.2, Math.min(h - 1.6, 4.2), x + 1.2, Math.min(h - 0.6, 5.4)]);
          kinds.push(t);
        }
      }
      b.set(wall);
      if (!holes.length) { b.panel(0, 0, len, h); return; }
      holedWall(b, 0, 0, len, h, holes);
      holes.forEach(([x0, ya, x1, yb], q) => {
        const t = kinds[q];
        if (t === 3) { windowIn(b, x0, ya, x1, yb, { style: 2, cols: 2, rows: 1, head: 'none', wall, frame: DARK }); return; }
        b.with({ ...wall, ao: 0.7 }, () => {
          b.quad([x0, ya, 0], [x0, ya, -0.25], [x0, yb, -0.25], [x0, yb, 0]);
          b.quad([x1, ya, -0.25], [x1, ya, 0], [x1, yb, 0], [x1, yb, -0.25]);
          b.quad([x0, yb, 0], [x0, yb, -0.25], [x1, yb, -0.25], [x1, yb, 0]);
          b.quad([x0, ya, -0.25], [x0, ya, 0], [x1, ya, 0], [x1, ya, -0.25]);
        });
        if (t === 1) decal(b, 'garage', x0, ya, x1, yb, -0.25, { color: 0xb0aca4 });
        else if (t === 0) {
          b.with(S('metal', 0x5a6066, { wear: 0.6 }), () => b.panel(x0, ya, x1, yb, -0.25));
          b.with(lamp(0xffd8a0, 1.5), () => b.box((x0 + x1) / 2, yb + 0.4, 0.12, 0.4, 0.2, 0.24, ''));
        } else b.with(S('metal', 0x55585a, { ao: 0.8 }), () => {
          b.panel(x0, ya, x1, yb, -0.25);
          for (let y = ya + 0.1; y < yb - 0.05; y += 0.2) b.quad([x0, y, -0.05], [x1, y, -0.05], [x1, y + 0.15, -0.2], [x0, y + 0.15, -0.2]);
        });
      });
    });
    b.aoRange = 0;
    b.with(S('concrete', 0x8f8a80), () => { if (!b.lo) parapet(b, p, base + h, 0.7); if (b.hi) b.sweep(p, base + h - 0.4, [[0, 0], [0.15, 0.05], [0.15, 0.35], [0, 0.4]]); });
    b.solidPoly(p, gr.min - 5, base + h);
    if (big) {
      roofClutter(b, 36, base + h, 4, 10, 14, 6);
      roofClutter(b, 30, base + h, 25, 12, 4, 3);
      dish(b, 50, base + h + 3.2, 15, 2.6, 2.6);
      dish(b, 23, base + h + 2.6, -12, 2, 2.2);
      b.light(16, base + 5, 4, 0xffd0a0, { intensity: 60, range: 35, glare: 1.2 });
      // ice bridge carrying feed lines to the nearest leg
      const f = P(1, 0), a: V3 = [17, base + 4.5, 4], c: V3 = [f[0] + 1.5, Y + 5, f[2] - 1];
      b.edge([a[0], a[2]], [c[0], c[2]], Math.min(a[1], c[1]), (L) => {
        boxTruss(b, 0, L, 0, 1, 1.6, GALV, { m: 0.08 });
        b.with(GALV, () => b.aabb(0, 1.2, -1.2, L, 1.3, 1.2, ''));
        if (!b.lo) b.with(GALV, () => { for (const z of [-0.7, 0.7]) b.box(L * 0.6, -10, z, 0.25, 10, 0.25); });
      });
    } else if (Math.abs(area(p)) > 50) {
      const r = obb(p);
      b.at(r.cx, base + h, r.cz, r.rot, () => roofClutter(b, 0, 0, 0, r.w * 0.7, r.d * 0.5, 3));
    }
  });
}

export const sutro: LandmarkDef = {
  id: 'sutro',
  build,
  lod: [500, 2500],
  topple: true,
  exclude: [[-4.6, -4.6, 30]],
  views: [
    { name: 'hero', eye: [420, 20, 330], at: [-5, 145, -5], fov: 36 },
    { name: 'crown', eye: [85, 205, 80], at: [-5, 245, -5], fov: 50 },
    { name: 'base', eye: [-20, 5, 40], at: [-8, 30, -8], fov: 65 },
    { name: 'skyline', eye: [1600, 60, -900], at: [-5, 140, -5], fov: 14 },
  ],
};
