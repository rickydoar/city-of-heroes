import * as THREE from 'three';
import { Geo, Glow } from '../geo';
import type { PackModel } from '../assets';

type V = [number, number, number];

export interface VehicleModel {
  id: string;
  kind: 'car' | 'bus' | 'truck' | 'cablecar' | 'tram' | 'boat' | 'ferry';
  hi: THREE.BufferGeometry; lo: THREE.BufferGeometry;
  len: number; wid: number; hgt: number;
  mass: number; hp: number;
  colors: number[];
  weight: number;
  speed: number;
  wheelR: number;
  engine: number; // local z of engine bay
  park: boolean;
}

// Real-world paint mix: mostly white, black, grey and silver.
const PAINTS = [0xc9c9c6, 0xc9c9c6, 0xc9c9c6, 0x0e0f11, 0x0e0f11, 0x0e0f11, 0x7d8084, 0x7d8084, 0x45484d, 0x45484d, 0x1a2740, 0x1a2740, 0x5e1214, 0x2c4a6e, 0x8a8478, 0x26382f];

function wheel(g: Geo, x: number, z: number, r: number, w = 0.24, style = 0) {
  g.a = [r, z, 1, 0];
  g.push(x, r, z, 0, 0, -Math.PI / 2); // local +Y -> +X
  g.mat(0x161616, 0.9);
  const h = w / 2;
  g.lathe(0, 0, 0, [[r * 0.68, -h], [r * 0.93, -h], [r, -h * 0.7], [r, h * 0.7], [r * 0.93, h], [r * 0.68, h]], 20);
  if (g.lo) { g.mat(0x777a7e, 0.4, 0.8).lathe(0, 0, 0, [[r * 0.68, h], [0, h]], 10); }
  else {
    g.mat(0x2a2b2d, 0.5, 0.6).lathe(0, 0, 0, [[r * 0.68, h], [r * 0.64, h * 0.3], [0, h * 0.3]], 20);
    g.mat(0x8a1c14, 0.5).box(r * 0.42, h * 0.3, 0, r * 0.16, 0.03, r * 0.35);
    g.mat(style === 1 ? 0x2c2e31 : style === 2 ? 0xd0d3d6 : 0xa9adb2, 0.28, 0.9);
    g.lathe(0, 0, 0, [[r * 0.7, h * 0.95], [r * 0.66, h * 1.02], [r * 0.62, h * 0.8]], 20);
    const n = style === 2 ? 10 : 5;
    for (let i = 0; i < n; i++) {
      g.push(0, 0, 0, (i / n) * Math.PI * 2);
      g.box(r * 0.38, h * 0.55, 0, r * 0.56, h * 0.35, style === 2 ? r * 0.07 : r * 0.13);
      g.pop();
    }
    g.cyl(0, h * 0.5, 0, r * 0.17, r * 0.13, h * 0.5, 10);
  }
  g.pop();
  g.a = [0, 0, 0, 0];
}

function bus(g: Geo) {
  const L = 12.2, W = 2.55, H = 3.25, f = -L / 2, r = L / 2;
  g.ao = 1.2;
  g.mat(0xd9dadb, 0.35, 0.3).rbox(0, 0.32, 0, W, H - 0.5, L, 0.18, 3);
  g.mat(0xb9bcbf, 0.4, 0.4).rbox(0, 0.3, 0, W + 0.02, 0.75, L - 0.3, 0.05);
  g.mat(0xb5121f, 0.35, 0.2).box(0, 1.02, 0, W + 0.03, 0.28, L - 0.36);
  g.mat(0xc9cbcd, 0.5, 0.2).rbox(0, H - 0.25, 1.5, 1.9, 0.32, 4.5, 0.12);
  g.rbox(0, H - 0.25, -3.2, 1.6, 0.22, 2.2, 0.1);
  g.ao = 0;
  // side glazing
  g.mat(0x0d0e10, 0.3, 0.3).box(0, 1.35, -0.1, W + 0.012, 1.35, L - 0.7);
  const n = 8;
  for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
    const zz = f + 1.15 + i * 1.4;
    g.glass().panel(s * (W / 2 + 0.012), 2.02, zz, 1.28, 1.15, (s * Math.PI) / 2);
  }
  // doors on the right
  for (const dz of [f + 1.2, 1.2]) {
    g.dark(0.4).panel(W / 2 + 0.02, 1.5, dz, 1.25, 2.25, Math.PI / 2);
    g.glass(); for (const o of [-0.3, 0.3]) g.panel(W / 2 + 0.026, 1.55, dz + o, 0.5, 2.0, Math.PI / 2);
  }
  g.tex('muni', 0xffffff, 0.4).panel(-W / 2 - 0.022, 0.72, -0.6, 3.6, 0.6, -Math.PI / 2);
  g.panel(W / 2 + 0.022, 0.72, -1.8, 3.0, 0.5, Math.PI / 2);
  g.tex('ad1', 0xffffff, 0.4).panel(-W / 2 - 0.022, 0.75, 4.6, 0.6, 0.9, -Math.PI / 2);
  // front
  g.dark(0.3).panel(0, 2.0, f - 0.006, W - 0.3, 1.75, Math.PI);
  g.glass().panel(0, 1.85, f - 0.012, W - 0.4, 1.35, Math.PI);
  g.tex('route0', 0xffffff, 0.4, Glow.On).panel(0, 2.72, f - 0.014, 1.9, 0.3, Math.PI);
  g.panel(W / 2 + 0.03, 2.5, f + 2.6, 1.3, 0.24, Math.PI / 2);
  g.mat(0xb5121f, 0.35).panel(0, 0.95, f - 0.01, W - 0.4, 0.3, Math.PI);
  g.dark().rbox(0, 0.3, f + 0.05, W - 0.05, 0.3, 0.3, 0.08); g.rbox(0, 0.3, r - 0.05, W - 0.05, 0.3, 0.3, 0.08);
  g.tex('grille').panel(0, 1.3, r + 0.01, 1.6, 0.8);
  g.glass().panel(0, 2.3, r + 0.01, 1.8, 0.6);
  g.mirror(() => {
    g.glow(0xfff4e0, Glow.Head).box(0.9, 0.68, f - 0.01, 0.4, 0.14, 0.04);
    g.glow(0xd01010, Glow.Tail).box(1.05, 0.9, r + 0.01, 0.16, 0.5, 0.04);
    g.glow(0xff8a10, Glow.On).box(1.0, 2.95, f + 0.02, 0.15, 0.06, 0.06);
    for (const wz of [f + 2.6, r - 3.0]) {
      g.mat(0x080808, 1); g.push(W / 2 + 0.016, 0.5, wz, 0, 0, -Math.PI / 2); g.lathe(0, 0, 0, [[0.6, 0], [0, 0]], 16); g.pop();
      wheel(g, W / 2 - 0.1, wz, 0.5, 0.3, 2);
    }
    if (!g.lo) { g.dark(); g.tube([[1.1, 2.6, f + 0.1], [1.45, 2.6, f - 0.3], [1.45, 2.4, f - 0.35]], 0.025); g.rbox(1.45, 2.0, f - 0.35, 0.08, 0.4, 0.2, 0.03); }
  });
  if (!g.lo) { // bike rack
    g.mat(0x333333, 0.5, 0.6); g.box(0, 0.45, f - 0.2, 1.6, 0.05, 0.05); g.box(0, 0.9, f - 0.2, 1.6, 0.05, 0.05);
    for (const x of [-0.8, 0, 0.8]) g.box(x, 0.45, f - 0.2, 0.05, 0.5, 0.05);
  }
}


const paintWood = (g: Geo, c: number) => g.pbr('wood', c, 1.2, { r: 0.55, fb: c });

/** Powell-style single-ended cable car: open grip section in front, closed saloon behind. */
function cableCar(g: Geo) {
  const L = 8.4, W = 2.44, maroon = 0x6e1c1a, cream = 0xd9d2c0, ochre = 0xb98a3e, skirt = 0x9fb0b4, gold = 0xc7a04a;
  const hw = W / 2, F = 0.72; // floor height
  // underframe and trucks
  g.pbr('paintmetal', 0x3a2a24, 1.5).box(0, 0.42, 0, W - 0.1, 0.3, L - 0.5, true);
  g.pbr('wornmetal', 0x2a2a2a, 1);
  for (const tz of [-2.2, 2.2]) {
    g.box(0, 0.28, tz, 1.3, 0.16, 1.7, true);
    g.mirror(() => {
      g.box(0.68, 0.22, tz, 0.08, 0.22, 1.8);
      for (const o of [-0.55, 0.55]) {
        g.a = [0.3, tz + o, 1, 0]; g.push(0.56, 0.3, tz + o, 0, 0, -Math.PI / 2);
        g.mat(0x3b3a38, 0.45, 0.8).lathe(0, 0, 0, [[0, -0.06], [0.33, -0.06], [0.3, -0.03], [0.3, 0.05], [0.12, 0.05], [0.08, 0.1], [0, 0.1]], 16);
        g.pop(); g.a = [0, 0, 0, 0]; g.pbr('wornmetal', 0x2a2a2a, 1);
      }
    });
  }
  g.pbr('planks', 0xb8a898, 1.5).box(0, F, 0, W, 0.06, L - 0.4);
  const y0 = F + 0.06, top = 2.72;
  // running boards
  g.mirror(() => {
    g.pbr('planks', 0xc8b8a8, 1.2).box(hw + 0.16, 0.4, -1.75, 0.32, 0.05, 4.3, true);
    g.box(hw + 0.16, 0.4, 3.65, 0.32, 0.05, 0.9, true);
    if (!g.lo) { g.pbr('wornmetal', 0x333333); for (let z = -3.7; z < 0.4; z += 1.0) g.rod([hw - 0.05, 0.6, z], [hw + 0.28, 0.4, z], 0.02, 4); }
  });

  // closed saloon z 0.35 .. 3.2
  const s0 = 0.35, s1 = 3.2, sc = (s0 + s1) / 2, sl = s1 - s0;
  g.mirror(() => {
    const x = hw - 0.04;
    paintWood(g, skirt).box(x, y0, sc, 0.08, 0.3, sl);
    paintWood(g, maroon).box(x, y0 + 0.3, sc, 0.08, 0.62, sl);
    paintWood(g, cream).box(x + 0.01, y0 + 0.92, sc, 0.1, 0.06, sl + 0.02);
    paintWood(g, cream).box(x, top - 0.16, sc, 0.1, 0.16, sl);
    for (let i = 0; i <= 4; i++) {
      const z = s0 + 0.05 + (i * (sl - 0.1)) / 4;
      paintWood(g, cream).box(x, y0 + 0.95, z, 0.09, top - 0.16 - y0 - 0.95, 0.1);
      if (i < 4) {
        const zc = z + (sl - 0.1) / 8, ww = (sl - 0.1) / 4 - 0.1, wy = y0 + 0.98, wh = top - 0.16 - wy;
        g.glass().box(x - 0.01, wy, zc, 0.02, wh, ww);
        if (!g.lo) {
          paintWood(g, ochre);
          g.box(x + 0.01, wy, zc, 0.05, 0.07, ww); g.box(x + 0.01, wy + wh - 0.07, zc, 0.05, 0.07, ww);
          g.box(x + 0.01, wy, zc - ww / 2 + 0.035, 0.05, wh, 0.07); g.box(x + 0.01, wy, zc + ww / 2 - 0.035, 0.05, wh, 0.07);
          g.mat(gold, 0.35, 0.8);
          g.box(x + 0.042, y0 + 0.38, zc, 0.005, 0.015, ww - 0.1); g.box(x + 0.042, y0 + 0.84, zc, 0.005, 0.015, ww - 0.1);
          g.box(x + 0.042, y0 + 0.38, zc - ww / 2 + 0.05, 0.005, 0.47, 0.015); g.box(x + 0.042, y0 + 0.38, zc + ww / 2 - 0.05, 0.005, 0.47, 0.015);
        }
      }
    }
  });
  for (const s of [-1, 1]) g.tex('cable2', 0xffffff, 0.45).panel(s * (hw + 0.008), y0 + 0.15, sc, 2.6, 0.26, (s * Math.PI) / 2);
  for (const z of [s0, s1]) {
    paintWood(g, maroon).box(0, y0, z, W - 0.1, 0.92, 0.08);
    paintWood(g, cream).box(0, top - 0.16, z, W - 0.1, 0.16, 0.1);
    g.glass().box(0, y0 + 0.95, z, W - 0.2, top - 1.1 - y0, 0.03);
    for (const x of [-0.45, 0.45]) paintWood(g, ochre).box(x, y0, z, 0.1, top - y0, 0.12);
  }

  // open grip section
  const o0 = -3.85, o1 = s0, oc = (o0 + o1) / 2, ol = o1 - o0;
  paintWood(g, maroon).box(0, y0, oc, 0.7, 0.42, ol - 0.5);
  g.mirror(() => {
    for (let i = 0; i < 4; i++) g.pbr('wood', 0x9a6a40, 1, { r: 0.6 }).box(0.42 + i * 0.11, y0 + 0.42, oc, 0.1, 0.04, ol - 0.5, true);
    g.push(0.36, y0 + 0.46, oc, 0, 0, 0.12);
    for (let i = 0; i < 4; i++) g.pbr('wood', 0x9a6a40, 1, { r: 0.6 }).box(0, 0.06 + i * 0.12, 0, 0.035, 0.1, ol - 0.5);
    g.pop();
    const n = 5;
    for (let i = 0; i <= n; i++) {
      const z = o0 + (i * ol) / n, x = hw - 0.06;
      paintWood(g, ochre).lathe(x, y0, z, [[0.055, 0], [0.055, 0.5], [0.04, 0.56], [0.04, 1.5], [0.055, 1.56], [0.055, top - y0]], 8);
      if (!g.lo) {
        g.mat(gold, 0.25, 1).rod([x + 0.1, y0 + 0.45, z], [x + 0.1, y0 + 1.5, z], 0.016, 6);
        g.rod([x, y0 + 0.5, z], [x + 0.1, y0 + 0.5, z], 0.012, 4); g.rod([x, y0 + 1.45, z], [x + 0.1, y0 + 1.45, z], 0.012, 4);
        if (i < n) { // arched valance
          const zm = z + ol / n / 2, h = ol / n / 2;
          g.pbr('paintmetal', 0x2a2420).tube([[x, top - 0.4, z], [x, top - 0.2, z + h * 0.3], [x, top - 0.13, zm], [x, top - 0.2, z + h * 1.7], [x, top - 0.4, z + 2 * h]], 0.018, 4);
        }
      }
    }
    paintWood(g, cream).box(hw - 0.06, top - 0.14, oc, 0.1, 0.14, ol, true);
  });
  if (!g.lo) { // grip levers
    g.pbr('steel', 0x777777).rod([0, y0, -1.6], [0, y0 + 1.35, -1.85], 0.025); g.rod([0.12, y0, -1.3], [0.12, y0 + 1.2, -1.4], 0.02);
    g.mat(0x8a1a14, 0.5).rod([0, y0 + 1.2, -1.82], [0, y0 + 1.4, -1.86], 0.035);
  }
  // rear platform
  g.mirror(() => {
    paintWood(g, ochre).cyl(hw - 0.1, y0, 3.95, 0.05, 0.05, top - y0, 8);
    paintWood(g, cream).box(hw - 0.06, top - 0.14, 3.6, 0.1, 0.14, 0.8, true);
    if (!g.lo) { g.pbr('paintmetal', 0x222222); for (let i = 0; i < 6; i++) { const z = 3.28 + i * 0.11; g.rod([hw - 0.08, y0 + 0.05, z], [hw - 0.08, y0 + 1.1, z + 0.1], 0.01, 3); g.rod([hw - 0.08, y0 + 0.05, z + 0.1], [hw - 0.08, y0 + 1.1, z], 0.01, 3); } }
  });
  // curved end dashes
  for (const e of [-1, 1]) {
    const zc = e * (L / 2 - 0.55);
    const arc = (r: number, ya: number, yb: number, inset = 0) => {
      const G: V[][] = [];
      for (let i = 0; i <= 12; i++) { const a = -1.25 + (i / 12) * 2.5; const x = Math.sin(a) * (hw - 0.05 - inset) * 1.05, z = zc + e * Math.cos(a) * r; G.push([[x, ya, z], [x, yb, z]]); }
      g.grid(G, { flip: e < 0, crease: 0 }); g.grid(G, { flip: e > 0, crease: 0 });
    };
    paintWood(g, skirt); arc(0.5, y0, y0 + 0.3);
    paintWood(g, maroon); arc(0.5, y0 + 0.3, y0 + 0.95);
    g.mat(gold, 0.3, 0.9); arc(0.52, y0 + 0.95, y0 + 1.0);
    g.pbr('wornmetal', 0x3a3a3a); arc(0.62, 0.45, 0.7);
    g.tex('cablenum', 0xffffff, 0.45).panel(0, y0 + 0.62, zc + e * 0.515, 0.46, 0.46, e > 0 ? 0 : Math.PI);
    g.mat(gold, 0.3, 0.9).push(0, y0 + 0.15, zc + e * 0.5, 0, (e * Math.PI) / 2).cyl(0, 0, 0, 0.13, 0.13, 0.1, 14, false);
    g.glow(e < 0 ? 0xfff0d0 : 0xc01010, e < 0 ? Glow.Head : Glow.Tail).lathe(0, 0.1, 0, [[0.12, 0], [0, 0.03]], 14); g.pop();
  }
  // roof
  const roof = (w: number, y: number, rise: number, z0: number, z1: number, n = 10): V[][] => {
    const G: V[][] = [];
    for (let i = 0; i <= n; i++) {
      const t = i / n, z = z0 + (z1 - z0) * t, end = Math.min(t, 1 - t) * (z1 - z0), k = end < 0.6 ? Math.sqrt(Math.max(0.05, 1 - (1 - end / 0.6) ** 2)) : 1;
      const row: V[] = [];
      for (let j = 0; j <= 10; j++) { const a = (j / 10) * Math.PI; row.push([Math.cos(a) * w * (0.55 + 0.45 * k), y + Math.sin(a) ** 0.7 * rise * (0.6 + 0.4 * k), z]); }
      G.push(row);
    }
    return G;
  };
  const R1 = roof(hw + 0.1, top, 0.22, -L / 2 - 0.05, L / 2 + 0.05, g.lo ? 6 : 16);
  g.pbr('cloth', 0x8d8a84, 2).grid(R1, { flip: true, crease: 0 });
  paintWood(g, 0xcfc6b0).grid(R1, { crease: 0 });
  // clerestory
  paintWood(g, ochre).box(0, top + 0.15, -0.2, 1.2, 0.36, 5.6);
  for (let i = 0; i < 10; i++) g.glow(0x8a6a40, Glow.Cabin).box(0, top + 0.27, -2.7 + i * 0.555, 1.22, 0.17, 0.42);
  g.pbr('cloth', 0x8d8a84, 2).grid(roof(0.7, top + 0.5, 0.14, -3.1, 2.7, 8), { flip: true, crease: 0 });
  for (const s of [-1, 1]) {
    paintWood(g, 0x2a1a14).box(s * 0.78, top + 0.16, -0.2, 0.04, 0.3, 3.4);
    g.tex('cable', 0xffffff, 0.45).panel(s * 0.805, top + 0.31, -0.2, 3.3, 0.27, (s * Math.PI) / 2);
  }
  if (!g.lo) g.mat(gold, 0.25, 1).lathe(0, top - 0.3, -3.7, [[0.13, 0], [0.1, 0.05], [0.07, 0.16], [0.03, 0.2], [0, 0.21]], 12);
}

/** F-line style PCC streetcar. */
function tram(g: Geo) {
  const L = 14, W = 2.6, hw = W / 2;
  const plan = (t: number) => { const d = Math.min(t, 1 - t) * L; return d > 2.2 ? 1 : 0.55 + 0.45 * Math.sqrt(1 - (1 - d / 2.2) ** 2); };
  const N = g.lo ? 14 : 40, G: V[][] = [], rows = [0.35, 0.55, 1.25, 1.35, 1.55, 2.45, 2.6, 2.85, 3.1, 3.2];
  const inset = [0.12, 0.02, 0, 0, 0.01, 0.08, 0.1, 0.25, 0.6, 1.3];
  for (let i = 0; i <= N; i++) {
    const t = 0.5 - 0.5 * Math.cos((i / N) * Math.PI), k = plan(t), z = (t - 0.5) * L;
    G.push(rows.map((y, j) => [Math.max(0, (hw - inset[j]) * k), y - (j > 6 ? (1 - k) * 0.3 : 0), z] as V));
  }
  const band = (j: number, i: number) => {
    if (j === 0) g.pbr('wornmetal', 0x333333);
    else if (j === 1 || j === 3) g.paint();
    else if (j === 4) { if (i % (g.lo ? 2 : 3) === 0) g.mat(0xd8cfb4, 0.35, 0.2); else g.glass(); }
    else if (j >= 7) g.pbr('paintmetal', 0x77756f, 2);
    else g.mat(0xd8cfb4, 0.35, 0.2);
  };
  g.mirror(() => {
    g.grid(G, { flip: true, crease: 0.5, pick: (i, j) => band(j, i) });
    for (const e of [0, 1]) {
      const r = G[e ? N : 0], z = r[0][2] + (e ? 0.12 : -0.12);
      g.grid([r, r.map((p) => [0, p[1], z] as V)], { flip: !e, crease: 0, pick: (_i, j) => band(j, 1) });
    }
    for (const wz of [-4.6, -2.9, 2.9, 4.6]) { g.a = [0.33, wz, 1, 0]; g.push(0.75, 0.33, wz, 0, 0, -Math.PI / 2); g.mat(0x333333, 0.5, 0.8).lathe(0, 0, 0, [[0.33, -0.06], [0.33, 0.06], [0, 0.06]], 14); g.pop(); g.a = [0, 0, 0, 0]; }
    g.glow(0xd01010, Glow.Tail).box(0.55, 1.0, L / 2 + 0.02, 0.16, 0.16, 0.1);
  });
  g.pbr('wornmetal', 0x222222).box(0, 0.25, 0, 1.8, 0.3, L - 3, true);
  g.glow(0xfff0d0, Glow.Head).ball(0, 1.05, -L / 2 - 0.12, 0.15, 12);
  g.tex('route2', 0xffffff, 0.4, Glow.On).panel(0, 2.62, -L / 2 - 0.06, 1.2, 0.2, Math.PI);
  g.pbr('paintmetal', 0x666666, 2).rbox(0, 3.1, 0, 1.2, 0.25, 5, 0.1);
  g.mat(0x222222, 0.5, 0.7).rod([0, 3.3, 1], [0, 5.4, 5.5], 0.03);
}

/** Roof lidar and fender sensors that turn a white crossover into a robotaxi. */
function sensors(g: Geo, src: THREE.BufferGeometry) {
  const P = src.attributes.position, bb = src.boundingBox!;
  let roof = 0, zc = 0, n = 0;
  for (let i = 0; i < P.count; i++) if (Math.abs(P.getX(i)) < 0.3) roof = Math.max(roof, P.getY(i));
  for (let i = 0; i < P.count; i++) if (Math.abs(P.getX(i)) < 0.4 && P.getY(i) > roof - 0.06) { zc += P.getZ(i); n++; }
  zc = n ? zc / n - 0.15 : 0;
  const hw = bb.max.x * 0.86, L = bb.max.z - bb.min.z;
  const white = () => g.mat(0xd6d7d8, 0.3, 0.1), black = () => g.mat(0x111214, 0.25, 0.3);
  black().rbox(0, roof - 0.04, zc, 1.0, 0.1, 1.1, 0.04);
  white().rbox(0, roof + 0.04, zc, 0.95, 0.12, 1.0, 0.06);
  black().box(0, roof + 0.07, zc - 0.5, 0.7, 0.06, 0.02);
  white().lathe(0, roof + 0.14, zc, [[0.26, 0], [0.2, 0.08], [0.17, 0.12]], 20);
  g.a = [0, zc, 2, 0];
  g.mat(0x0c1014, 0.08, 0.6).cyl(0, roof + 0.26, zc, 0.16, 0.16, 0.15, 20, false);
  g.mat(0x555a60, 0.3, 0.8).box(0.155, roof + 0.27, zc, 0.02, 0.13, 0.05);
  g.a = [0, 0, 0, 0];
  white().lathe(0, roof + 0.41, zc, [[0.17, 0], [0.16, 0.05], [0.1, 0.1], [0, 0.11]], 20, Math.PI * 2, true);
  g.mirror(() => {
    const fz = bb.min.z + L * 0.24;
    black().rbox(hw + 0.03, 0.98, fz, 0.14, 0.12, 0.22, 0.04);
    white().cyl(hw + 0.06, 1.1, fz, 0.06, 0.06, 0.08, 12);
    black().cyl(0.42, roof + 0.14, zc + 0.4, 0.06, 0.06, 0.1, 12);
    black().cyl(0.42, roof + 0.14, zc - 0.4, 0.06, 0.06, 0.1, 12);
  });
  black().rbox(0, 0.62, bb.min.z + 0.02, 0.34, 0.14, 0.12, 0.04);
  g.glow(0x60d0ff, Glow.On).box(0, roof + 0.085, zc - 0.512, 0.3, 0.025, 0.01);
}

function livery(g: Geo, src: THREE.BufferGeometry) {
  // Muni side boards on the bus
  const P = src.attributes.position; let x = 0;
  for (let i = 0; i < P.count; i++) if (Math.abs(P.getZ(i)) < 1 && P.getY(i) > 0.6 && P.getY(i) < 1.2) x = Math.max(x, P.getX(i));
  if (x < 1) x = 1.27;
  for (const s of [-1, 1]) g.tex('muni', 0xffffff, 0.4).panel(s * (x + 0.015), 0.95, s * 0.6, 3.0, 0.42, (s * Math.PI) / 2);
}

const both = (fn: (g: Geo) => void) => { const a = new Geo(false), b = new Geo(true); fn(a); fn(b); return { hi: a.build(), lo: b.build() }; };
const plus = (m: PackModel, fn: (g: Geo, src: THREE.BufferGeometry) => void) => {
  const a = new Geo(false).append(m.hi), b = new Geo(true).append(m.lo); fn(a, m.hi); fn(b, m.hi);
  return { hi: a.build(), lo: b.build() };
};

type Spec = [id: string, src: string, weight: number, mass: number, o?: Partial<VehicleModel>];
const ROSTER: Spec[] = [
  ['sedan', 'sedan', 8, 1600], ['sedan2', 'sedan2', 5, 1800], ['wagon', 'wagon', 4, 1650],
  ['suv', 'suv', 9, 1700], ['suv2', 'suv2', 6, 1900], ['suv3', 'suv3', 4, 2300], ['crossover', 'crossover2', 6, 1800],
  ['pickup', 'pickup', 2.5, 3200, { hp: 150 }], ['pickup2', 'pickup2', 3, 2300, { hp: 130 }],
  ['gsedan', 'gsedan', 5, 1450], ['ghatch', 'ghatch', 5, 1250], ['gwagon', 'gwagon', 3, 1500], ['gsuv', 'gsuv', 3, 2200],
  ['minivan', 'minivan', 3, 2000], ['coupe', 'coupe', 2, 1350, { speed: 1.12 }],
  ['taxi', 'taxi', 3, 1600, { colors: [0xffffff] }],
  ['police', 'police', 0.8, 1800, { colors: [0xffffff], hp: 140, park: false }],
  ['postvan', 'postvan', 1, 1800, { colors: [0xffffff], speed: 0.85 }],
  ['ambulance', 'ambulance', 0.4, 4500, { kind: 'truck', colors: [0xffffff], hp: 180, park: false }],
  ['firetruck', 'firetruck', 0.3, 16000, { kind: 'truck', colors: [0xffffff], hp: 350, speed: 0.85, park: false }],
  ['truck', 'truck', 1.6, 7000, { kind: 'truck', colors: [0xd0d0cc, 0xd0d0cc, 0x8a8d90, 0x6a2a22], hp: 220, speed: 0.85 }],
  ['bus', 'bus', 2.4, 12000, { kind: 'bus', colors: [0xffffff], hp: 320, speed: 0.8, park: false }],
];

export function buildVehicles(packs: Record<string, PackModel>): Record<string, VehicleModel> {
  const out: Record<string, VehicleModel> = {};
  const add = (id: string, geo: { hi: THREE.BufferGeometry; lo: THREE.BufferGeometry }, o: Partial<VehicleModel>) => {
    const s = geo.hi.boundingBox!.getSize(new THREE.Vector3());
    const m: VehicleModel = { id, kind: 'car', hi: geo.hi, lo: geo.lo, len: s.z, wid: Math.min(s.x * 0.9, s.z > 6 ? 2.6 : 2.05), hgt: s.y, mass: 1500, hp: 100, colors: PAINTS, weight: 1, speed: 1, wheelR: 0.34, engine: -s.z * 0.33, park: true, ...o };
    out[id] = m; return m;
  };
  for (const [id, src, weight, mass, o] of ROSTER) {
    const p = packs[src]; if (!p) continue;
    const m = add(id, id === 'bus' ? plus(p, livery) : p, { weight, mass, wheelR: p.meta.wheelR, ...o });
    if (id === 'bus') m.engine = m.len * 0.42;
  }
  const rt = packs.crossover2 ?? packs.suv;
  if (rt) add('robotaxi', plus(rt, sensors), { weight: 6, mass: 2300, colors: [0xd8d9da], speed: 0.9, park: false, wheelR: rt.meta.wheelR, hgt: rt.meta.size[1] });
  if (!out.sedan) add('sedan', both(fallbackCar), { weight: 5 });
  if (!out.bus) add('bus', both(bus), { kind: 'bus', weight: 2, mass: 12000, hp: 320, speed: 0.8, wheelR: 0.5, engine: 5, park: false, colors: [0xffffff] });
  add('cablecar', both(cableCar), { kind: 'cablecar', wid: 2.5, hgt: 3.2, wheelR: 0.3, weight: 0, mass: 7000, hp: 260, engine: 0, colors: [0xffffff], park: false });
  add('tram', both(tram), { kind: 'tram', wid: 2.6, hgt: 3.2, wheelR: 0.33, weight: 0, mass: 16000, hp: 360, engine: 0, colors: [0x2e5a40, 0xa8541e, 0x7a1f22, 0x24456e], park: false });
  return out;
}

/** Only used if the vehicle pack fails to load. */
function fallbackCar(g: Geo) {
  g.paint().rbox(0, 0.25, 0, 1.8, 0.7, 4.6, 0.2);
  g.glass().rbox(0, 0.85, 0.2, 1.5, 0.55, 2.4, 0.2);
  g.mirror(() => { wheel(g, 0.8, -1.4, 0.33); wheel(g, 0.8, 1.4, 0.33); });
}
