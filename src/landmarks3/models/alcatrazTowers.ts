// Lighthouse, water tower, guard towers and the smokestack.
import { type Builder, type P2, type V3, CUT, ngon } from '../builder';
import { S, mixc, holedWall, lamp, text3d, type Hole } from '../kit';
import { DEEP, conc, smooth, FOUND, RUST, GLASS_DARK, win, door, edges, onEdge, rail, corniceP, bandP } from './alcatrazKit';
import { guardCab } from './alcatrazPrison';

const oct = (r: number) => ngon(0, 0, r, 8, Math.PI / 8);

/** 26 m lighthouse: square pedestal, tapered octagonal shaft, watch room, gallery and lantern. Origin at floor level. */
export function lighthouse(b: Builder, H: number, bot: number) {
  const k = H / 26;
  const wall = smooth(0xc4bdb1, { wear: 0.8, glow: 0.14, scale: 4 }), trim = smooth(0xc0b9ad, { wear: 0.75, glow: 0.14 });
  const iron = S('metal', 0x4a4a48, { wear: 0.7 });
  b.chunk('lighthouse', { hp: 300, surface: 'concrete', color: 0xb9b2a6, supports: ['lighthouseLantern'] });
  b.glowTint = 1;
  const P = 9 * k, hw = 2.15;
  b.with(FOUND, () => b.box(0, bot, 0, hw * 2 + 0.5, -bot + 0.3, hw * 2 + 0.5));
  const sq: P2[] = [[-hw, hw], [hw, hw], [hw, -hw], [-hw, -hw]];
  edges(sq).forEach((e, i) => onEdge(b, e, 0, (len) => {
    const c = len / 2, w: Hole = [c - 0.5, 4.6 * k, c + 0.5, 6.6 * k], v: Hole = [c - 0.45, P - 1.25, c + 0.45, P - 0.55];
    const d: Hole = [c - 0.6, 0.3, c + 0.6, 2.7];
    b.set(wall);
    holedWall(b, 0, 0.3, len, P, i === 2 ? [w, v, d] : [w, v]);
    win(b, w, { wall, d: 0.45, cols: 4, rows: 7, frame: iron, bars: true });
    win(b, v, { wall, d: 0.3, cols: 4, rows: 3, frame: iron });
    if (i === 2) b.with(wall, () => door(b, d, 0x4c504c, 0.4));
    if (!b.lo) b.with(trim, () => { b.aabb(0, 0.3, 0, 0.6, P - 1.6, 0.1, 'kb'); b.aabb(len - 0.6, 0.3, 0, len, P - 1.6, 0.1, 'kb'); });
  }));
  b.with(trim, () => {
    if (!b.lo) b.sweep(sq, P - 1.65, bandP(0.15, 0.3));
    b.sweep(sq, P - 0.4, corniceP(b, 0.25, 0.4));
    b.cap(sq, P);
  });
  b.solid(0, 0, hw * 2, hw * 2, bot, P);

  // tapered octagonal shaft with recessed panels
  const y0 = P, y1 = 19.2 * k, r0 = 2.05, r1 = 1.6, L = y1 - y0;
  const A = oct(r0), B = oct(r1);
  const lo = edges(A), hi = edges(B);
  lo.forEach((e, i) => {
    const t = hi[i];
    const at = (u: number, v: number, inset = 0): V3 => {
      const ax = e.a[0] + (t.a[0] - e.a[0]) * v, az = e.a[1] + (t.a[1] - e.a[1]) * v, cx = e.c[0] + (t.c[0] - e.c[0]) * v, cz = e.c[1] + (t.c[1] - e.c[1]) * v;
      return [ax + (cx - ax) * u - e.nx * inset, y0 + L * v, az + (cz - az) * u - e.nz * inset];
    };
    b.set(wall);
    if (b.lo) { b.quad(at(0, 0), at(1, 0), at(1, 1), at(0, 1)); return; }
    const u0 = 0.22, u1 = 0.78, v0 = 0.05, v1 = 0.95, ins = 0.1;
    b.quad(at(0, 0), at(u0, 0), at(u0, 1), at(0, 1)); b.quad(at(u1, 0), at(1, 0), at(1, 1), at(u1, 1));
    b.quad(at(u0, 0), at(u1, 0), at(u1, v0), at(u0, v0)); b.quad(at(u0, v1), at(u1, v1), at(u1, 1), at(u0, 1));
    b.with({ ...wall, ao: 0.85 }, () => {
      b.quad(at(u0, v0, ins), at(u1, v0, ins), at(u1, v1, ins), at(u0, v1, ins));
      b.quad(at(u0, v0), at(u0, v0, ins), at(u0, v1, ins), at(u0, v1));
      b.quad(at(u1, v0, ins), at(u1, v0), at(u1, v1), at(u1, v1, ins));
      b.quad(at(u0, v1), at(u0, v1, ins), at(u1, v1, ins), at(u1, v1));
      b.quad(at(u0, v0, ins), at(u0, v0), at(u1, v0), at(u1, v0, ins));
    });
    if (i % 2 === 0) {
      const v = i % 4 === 0 ? 0.55 : 0.3;
      b.with(GLASS_DARK, () => b.quad(at(0.36, v, ins - 0.02), at(0.64, v, ins - 0.02), at(0.64, v + 0.09, ins - 0.02), at(0.36, v + 0.09, ins - 0.02)));
      if (b.hi) b.with(iron, () => { for (let j = 1; j < 4; j++) b.beam(at(0.36, v + j * 0.0225, ins - 0.04), at(0.64, v + j * 0.0225, ins - 0.04), 0.03); });
    }
  });
  b.solidCyl(0, 0, 1.75, y0, y1);

  // watch room
  const y2 = 22.2 * k, W = oct(1.7);
  b.with(trim, () => { b.sweep(oct(r1), y1 - 0.3, corniceP(b, 0.25, 0.4)); b.cap(oct(1.9), y1 + 0.1); });
  edges(W).forEach((e, i) => onEdge(b, e, y1, (len) => {
    const h: Hole = [len / 2 - 0.32, 0.8, len / 2 + 0.32, y2 - y1 - 0.7];
    b.set(wall); holedWall(b, 0, 0, len, y2 - y1, i % 2 ? [h] : []);
    if (i % 2) win(b, h, { wall, d: 0.3, cols: 3, rows: 5, frame: iron });
  }));
  b.solidCyl(0, 0, 1.6, y1, y2);

  // gallery and lantern
  b.chunk('lighthouseLantern', { hp: 80, surface: 'metal', color: 0x8a8a86 });
  b.with(trim, () => {
    b.lathe(0, y2 - 0.5, 0, [[1.7, 0], [2.35, 0.5], [2.35, 0.75]], 8, { flat: true, rot: Math.PI / 8, top: true });
    if (b.hi) for (const [x, z] of oct(1.7)) b.beam([x, y2 - 1.1, z], [x * 1.3, y2, z * 1.3], 0.25, 0.25);
  });
  const gy = y2 + 0.75;
  b.solidCyl(0, 0, 2.2, y2, gy);
  const rp = oct(2.25).map(([x, z]) => [x, gy, z] as V3);
  rail(b, [...rp, rp[0]], 1.05, iron, 2);
  const white = S('paint', 0xc9c7c0, { wear: 0.6, glow: 0.2 });
  b.with(white, () => b.lathe(0, gy, 0, [[1.35, 0], [1.35, 0.7], [1.25, 0.75]], 8, { flat: true, rot: Math.PI / 8 }));
  const ly = gy + 0.75, lh = Math.max(1.2, H - ly - 1.5);
  // beacon: lamp mode 1 and glare blink 3 share the same phase
  b.with(lamp(0xd8ccb0, 3, 1), () => b.lathe(0, ly, 0, [[1.15, 0], [1.15, lh]], 8, { flat: true, rot: Math.PI / 8 }));
  // blinking glare also shows by day at 35%, so it is kept dim beside a steady night halo
  b.light(0, ly + lh / 2, 0, 0x8c826c, { glare: 10, blink: 3 });
  b.light(0, ly + lh / 2, 0, 0xc8b898, { glare: 6 });
  b.light(0, ly + 3, 0, 0xfff0d8, { intensity: 60, range: 30, glare: 0 });
  if (!b.lo) b.with(iron, () => {
    const q = oct(1.22);
    q.forEach(([x, z], i) => {
      b.beam([x, ly, z], [x, ly + lh, z], 0.08);
      const [x2, z2] = q[(i + 1) % 8];
      if (b.hi) b.beam([x, ly, z], [x2, ly + lh, z2], 0.04);
    });
  });
  b.with(white, () => {
    b.lathe(0, ly + lh, 0, [[1.2, 0], [1.5, 0.05], [1.5, 0.2], [0.3, 1.0]], 8, { flat: true, rot: Math.PI / 8, top: true });
  });
  if (!b.lo) b.with(iron, () => { b.sphere(0, ly + lh + 1.1, 0, 0.22, b.q(10, 6, 4)); b.cyl(0, ly + lh + 1.2, 0, 0.04, 0.6, 4); });
  if (!b.lo) b.with(iron, () => {
    // antenna mast beside the lantern
    b.beam([1.9, gy, 0.6], [1.9, gy + 3.6, 0.6], 0.07); b.beam([1.9, gy + 3.2, 0.1], [1.9, gy + 3.2, 1.1], 0.05);
  });
  b.solidCyl(0, 0, 1.3, gy, H);
  b.glowTint = 0;
}

/** 28.7 m riveted steel water tower on six braced legs. */
export function waterTower(b: Builder, R: number) {
  const H = 28.7, r = Math.min(R, 6.2), yb = 20.6, yt = 26.2, bowl = 4.6;
  const rust = S('rust', 0xfff0f0, { wear: 0.6, scale: 2.2 }), leg = S('rust', 0xfff4f0, { wear: 0.5 });
  const pale = S('metal', 0x9a8c80, { wear: 0.8, scale: 2 });
  const N = 6, seg = b.q(48, 24, 10);
  const ang = (i: number) => (i / N) * Math.PI * 2 + 0.3;
  const rb = r + 1.3;
  const P = (i: number, y: number): V3 => { const t = y / yb, rr = rb + (r - 0.1 - rb) * t, a = ang(i); return [Math.cos(a) * rr, y, Math.sin(a) * rr]; };
  b.chunk('waterTowerLegs', { hp: 220, surface: 'metal', color: 0x8a6a50, supports: ['waterTank'] });
  for (let i = 0; i < N; i++) {
    const f = P(i, 0), g = Math.min(0, b.groundAt(f[0], f[2]));
    if (!b.lo) b.with(conc(0x9a9286, { wear: 0.8 }), () => { b.box(f[0], g - DEEP, f[2], 1.6, -g + DEEP + 0.4, 1.6); b.taper(f[0], 0.4, f[2], 1.6, 1.6, 1.1, 1.1, 0.5); });
    b.solid(f[0], f[2], 1.2, 1.2, g - DEEP, yb);
    b.with(leg, () => {
      const a = P(i, b.lo ? g - 1 : 0.6), c = P(i, yb + 1.2);
      if (b.hi) {
        // laced built-up column
        const an = ang(i), tx = -Math.sin(an) * 0.3, tz = Math.cos(an) * 0.3;
        for (const s of [-1, 1]) b.beam([a[0] + tx * s, a[1], a[2] + tz * s], [c[0] + tx * s, c[1], c[2] + tz * s], 0.6, 0.16);
        b.with({ ...leg, kind: 'cutout', aux: CUT.xbrace }, () => {
          for (const o of [-0.22, 0.22]) {
            const ox = Math.cos(an) * o, oz = Math.sin(an) * o;
            b.quad([a[0] - tx + ox, a[1], a[2] - tz + oz], [a[0] + tx + ox, a[1], a[2] + tz + oz], [c[0] + tx + ox, c[1], c[2] + tz + oz], [c[0] - tx + ox, c[1], c[2] - tz + oz], [[0, 0], [1, 0], [1, 40], [0, 40]]);
          }
        });
        b.box(a[0], 0.9, a[2], 1.0, 0.15, 1.0);
      } else b.beam(a, c, 0.6, 0.6);
      const tiers = [1.2, 10.8, yb - 0.2];
      for (let t = 0; t < 2; t++) {
        const p0 = P(i, tiers[t]), p1 = P(i, tiers[t + 1]), q0 = P(i + 1, tiers[t]), q1 = P(i + 1, tiers[t + 1]);
        b.beam(p0, q1, b.lo ? 0.45 : 0.4, b.lo ? 0.45 : 0.2); b.beam(q0, p1, b.lo ? 0.45 : 0.4, b.lo ? 0.45 : 0.2);
        if (t === 0) b.beam(p1, q1, 0.35, 0.5);
        if (b.hi) b.box(p1[0], p1[1] - 0.6, p1[2], 0.9, 1.2, 0.9, '');
      }
      if (b.hi) b.beam(P(i, 10.8), P(i + 3, 10.8), 0.05);
    });
  }
  b.with(leg, () => b.cyl(0, -DEEP, 0, 0.22, yb - bowl + DEEP + 0.5, b.q(10, 6, 4), 0.22, false));

  b.chunk('waterTank', { hp: 160, surface: 'metal', color: 0x8a6a50 });
  const prof: P2[] = [];
  const rings = b.q(10, 6, 3);
  for (let i = 0; i <= rings; i++) { const a = -Math.PI / 2 + (i / rings) * Math.PI / 2; prof.push([Math.max(0.05, r * Math.cos(a)), bowl * Math.sin(a)]); }
  b.with({ ...rust, color: 0xe0d0c8 }, () => b.lathe(0, yb, 0, prof, seg, { smooth: true }));
  b.with(rust, () => b.lathe(0, yb, 0, [[r, 0], [r, yt - yb]], seg));
  b.with(pale, () => b.lathe(0, yt, 0, [[r + 0.15, -0.1], [r + 0.15, 0.05], [r * 0.55, (H - yt) * 0.5], [0.4, H - yt - 0.3]], seg, { top: true }));
  b.with(leg, () => {
    if (!b.lo) b.lathe(0, H - 0.4, 0, [[0.4, 0], [0.3, 0.2], [0.05, 0.4]], 8);
    // balcony
    b.lathe(0, yb + 0.6, 0, [[r, -0.1], [r + 1.0, -0.1], [r + 1.0, 0.05], [r, 0.05]], seg);
    if (!b.lo) {
      for (const y of [yb + 2.2, yb + 4.0]) b.lathe(0, y, 0, [[r, 0], [r + 0.05, 0.05], [r, 0.12]], seg);
      b.lathe(0, yb + 1.65, 0, [[r + 0.95, 0], [r + 0.95, 0.08], [r + 0.9, 0.08]], seg);
      // overflow pipe
      b.tube([r + 0.1, yt - 0.6, 0], [r + 0.5, yt - 0.8, 0], 0.15, 8); b.tube([r + 0.5, yt - 0.8, 0], [r + 0.5, yb + 0.7, 0], 0.15, 8);
    }
  });
  if (!b.lo) b.with({ ...pale, kind: 'cutout', aux: CUT.xbrace }, () => {
    const n = 32;
    for (let i = 0; i < n; i++) {
      const a0 = i / n * Math.PI * 2, a1 = (i + 1) / n * Math.PI * 2, rr = r + 0.93;
      b.quad([Math.cos(a0) * rr, yb + 0.65, Math.sin(a0) * rr], [Math.cos(a1) * rr, yb + 0.65, Math.sin(a1) * rr], [Math.cos(a1) * rr, yb + 1.65, Math.sin(a1) * rr], [Math.cos(a0) * rr, yb + 1.65, Math.sin(a0) * rr], [[0, 0], [1, 0], [1, 1], [0, 1]]);
    }
  });
  if (b.hi) {
    // ladder up one leg and the faded occupation-era lettering
    const a = P(1, 1), c = P(1, yb + 0.6), an = ang(1), ox = Math.cos(an) * 0.6, oz = Math.sin(an) * 0.6, tx = -Math.sin(an) * 0.25, tz = Math.cos(an) * 0.25;
    b.with(leg, () => {
      for (const s of [-1, 1]) b.beam([a[0] + ox + tx * s, a[1], a[2] + oz + tz * s], [c[0] + ox + tx * s, c[1], c[2] + oz + tz * s], 0.05);
      for (let y = 1.3; y < yb; y += 0.4) { const p = P(1, y); b.beam([p[0] + ox - tx, y, p[2] + oz - tz], [p[0] + ox + tx, y, p[2] + oz + tz], 0.03); }
    });
    b.with(S('paint', 0x8e4a3c, { wear: 0.8 }), () => {
      const word = 'PEACE AND FREEDOM', step = 1.05 / r;
      [...word].forEach((ch, i) => {
        const t = Math.PI * 0.75 - (i - word.length / 2) * step;
        b.at(Math.cos(t) * (r + 0.01), 0, Math.sin(t) * (r + 0.01), Math.PI / 2 - t, () => text3d(b, ch, 0, yb + 2.6, 0, 1.1, { depth: 0.02, weight: 0.14 }));
      });
    });
  }
  b.solidCyl(0, 0, r, yb - bowl * 0.6, H - 0.3, { gable: (H - yt) / r });
  b.solidCyl(0, 0, r + 1, yb + 0.4, yb + 0.65);
}

/** Steel lattice guard tower with spiral stair. */
export function guardTower(b: Builder, name: string, H: number, s = 4.4) {
  b.chunk(name, { hp: 90, surface: 'metal', color: 0x3a3a3a });
  const st = S('metal', 0x2f3031, { wear: 0.6, rough: 0.55 });
  const w0 = s / 2 + 0.6, w1 = s / 2 - 0.9;
  const C4 = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  const P = (i: number, y: number): V3 => { const w = w0 + (w1 - w0) * (y / H), c = C4[i % 4]; return [c[0] * w, y, c[1] * w]; };
  for (let i = 0; i < 4; i++) {
    const f = P(i, 0), g = Math.min(0, b.groundAt(f[0], f[2]));
    if (!b.lo) b.with(FOUND, () => b.box(f[0], g - DEEP, f[2], 0.9, -g + DEEP + 0.4, 0.9));
    b.with(st, () => b.beam([f[0], b.lo ? g - 1 : 0.3, f[2]], P(i, H), b.lo ? 0.4 : 0.26));
  }
  const tiers = b.lo ? 2 : Math.max(2, Math.round(H / 4.5));
  b.with(st, () => {
    for (let t = 0; t < tiers; t++) {
      const y0 = 0.8 + (H - 1) * t / tiers, y1 = 0.8 + (H - 1) * (t + 1) / tiers;
      for (let i = 0; i < 4; i++) {
        if (!b.lo) b.beam(P(i, y1), P(i + 1, y1), 0.16);
        b.beam(P(i, y0), P(i + 1, y1), b.lo ? 0.25 : 0.09);
        if (!b.lo) b.beam(P(i + 1, y0), P(i, y1), 0.09);
      }
    }
    if (!b.lo) b.cyl(0, -DEEP, 0, 0.12, H + DEEP, 6, 0.12, false);
    if (b.hi) {
      const n = Math.floor(H / 0.22);
      let prev: V3 | null = null;
      for (let i = 0; i < n; i++) {
        const a = i * 0.42, y = 0.3 + i * 0.22;
        b.at(0, y, 0, a, () => b.aabb(0.1, 0, -0.15, 0.95, 0.04, 0.15, ''));
        const p: V3 = [Math.cos(a) * 0.95, y + 0.95, -Math.sin(a) * 0.95];
        if (i % 3 === 0) { b.beam([p[0], y, p[2]], p, 0.03); if (prev) b.beam(prev, p, 0.04); prev = p; }
      }
    }
  });
  b.solid(0, 0, w0 * 1.6, w0 * 1.6, -DEEP, H - 0.4, { walk: false });
  guardCab(b, H, s * 0.8, S('metal', 0x7a4a38, { wear: 0.8 }));
}

/** Tall tapered concrete smokestack. */
export function smokestack(b: Builder, H: number, bot: number) {
  b.chunk('smokestack', { hp: 260, surface: 'concrete', color: 0x9a8672 });
  const r0 = 2.3, r1 = 1.35, seg = b.q(32, 16, 8);
  const R = (y: number) => r0 + (r1 - r0) * (y / H);
  b.with(conc(0x8a7e70, { wear: 0.8 }), () => b.cyl(0, bot, 0, r0 + 0.6, -bot + 2, seg, r0 + 0.5));
  const n = b.q(14, 7, 3);
  for (let i = 0; i < n; i++) {
    const y0 = 2 + (H - 2) * i / n, y1 = 2 + (H - 2) * (i + 1) / n, t = i / n;
    const col = mixc(mixc(0xa08a74, 0x8c7a6a, (i * 7 % 5) / 5), 0x4a4440, Math.max(0, t - 0.75) * 3);
    b.with(conc(col, { wear: 0.8, scale: 1.3 }), () => b.cyl(0, y0, 0, R(y0), y1 - y0, seg, R(y1), false));
    if (b.hi && i % 2 === 1) b.with(S('rust', 0x9a8a80), () => b.cyl(0, y0, 0, R(y0) + 0.04, 0.15, seg, R(y0) + 0.04, false));
  }
  b.with(conc(0x5a544e, { wear: 0.8 }), () => b.lathe(0, H - 1.2, 0, [[R(H - 1.2), 0], [r1 + 0.2, 0.5], [r1 + 0.2, 1.0], [r1 + 0.05, 1.2], [r1 - 0.3, 1.2]], seg));
  if (b.lo) b.with(S('concrete', 0x151515, { ao: 0.3 }), () => b.cyl(0, H - 0.1, 0, r1 - 0.3, 0.05, seg));
  else b.with(S('concrete', 0x151515, { ao: 0.3 }), () => { b.lathe(0, H - 4, 0, [[r1 - 0.3, 0], [r1 - 0.3, 4]], seg, { inside: true }); b.cyl(0, H - 4, 0, r1 - 0.3, 0.01, seg); });
  if (b.hi) b.with(RUST, () => {
    for (let y = 4; y < H - 1.5; y += 0.45) { const r = R(y); b.beam([r + 0.2, y, -0.25], [r + 0.2, y, 0.25], 0.04); }
    for (const z of [-0.27, 0.27]) b.beam([R(4) + 0.2, 4, z], [R(H - 1.5) + 0.2, H - 1.5, z], 0.05);
  });
  b.solidCyl(0, 0, r0, bot, H * 0.5); b.solidCyl(0, 0, (r0 + r1) / 2 - 0.2, H * 0.5, H);
}
