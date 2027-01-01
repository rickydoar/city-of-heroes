import type { SurfaceKind } from '@/contracts';
import { Geo, L, MODE, SKIP, Surf, V3 } from './geo';

export interface Kind {
  name: string;
  build: (g: Geo) => void;
  /** Nominal size the geometry was authored at; instances scale relative to it. */
  size: V3;
  /** Multiplier on the streaming radius. */
  range: number;
  /** Distance within which the full mesh is used (0 = single LOD). */
  near: number;
  /** Impact power needed to tear it loose; 0 = fixed. */
  hold: number;
  surface: SurfaceKind;
  /** Pool capacity at high quality. */
  cap: number;
  shadow?: boolean;
  /** Wall-mounted pieces can be skipped when seen from behind. */
  wall?: boolean;
}

const A = (l: number = L.plaster, c = 0xffffff, o: Partial<Surf> = {}): Surf => ({ l, c, m: MODE.tintA, ...o });
const B = (l: number = L.plaster, c = 0xffffff, o: Partial<Surf> = {}): Surf => ({ l, c, m: MODE.tintB, ...o });
const WALL = (c = 0xffffff): Surf => ({ l: L.stucco, c, m: MODE.wall });
const F = (l: number, c = 0xffffff, o: Partial<Surf> = {}): Surf => ({ l, c, ...o });
const IRON = A(L.iron, 0xffffff, { metal: 0.55 });
const STEEL = F(L.iron, 0x3a3a3c, { metal: 0.5 });
const GALV = F(L.galv, 0xa4a8aa, { metal: 0.6 });
const BACK = SKIP.nz;

/** Ogee curve from (z0,y0) to (z1,y1). */
function ogee(z0: number, y0: number, z1: number, y1: number, n = 6) {
  const o: number[][] = [];
  for (let i = 0; i <= n; i++) { const t = i / n, s = t * t * (3 - 2 * t); o.push([z0 + (z1 - z0) * s, y0 + (y1 - y0) * t]); }
  return o;
}
const wallAO = (d: number, min = 0.55) => (_x: number, _y: number, z: number) => min + (1 - min) * Math.min(1, Math.max(0, z / d));
const groundAO = (h: number, min = 0.55) => (_x: number, y: number) => min + (1 - min) * Math.min(1, Math.max(0, y / h));

/** Scroll bracket hanging under a cornice, centred on x. */
function bracket(g: Geo, x: number, w: number, y0: number, y1: number, d: number) {
  const h = y1 - y0;
  if (g.lo) { g.box(x - w / 2, y0 + h * 0.3, 0, x + w / 2, y1, d * 0.8, BACK | SKIP.py); return; }
  const p: number[][] = [[0, y0], [d * 0.2, y0], [d * 0.28, y0 + h * 0.1]];
  for (let i = 1; i <= 5; i++) { const t = i / 5; p.push([d * (0.28 + 0.66 * t * t * (1.6 - 0.6 * t)), y0 + h * (0.14 + 0.7 * t)]); }
  p.push([d, y0 + h * 0.88], [d, y1, 1], [0, y1, 1]);
  g.extrude(p, x - w / 2, x + w / 2, true, true);
  g.box(x - w * 0.3, y0 - h * 0.12, 0, x + w * 0.3, y0, d * 0.14, BACK | SKIP.py);
}

// ------------------------------------------------------------------ linear trim. Modules span x in [-w/2, w/2].

function corniceClassic(g: Geo) {
  // 3 m module, 1.3 m tall from y=0, 0.75 deep, backing wall behind.
  const w = 1.5;
  g.aoFn = wallAO(0.5, 0.6);
  g.set(A(L.stone));
  if (g.lo) {
    g.extrude([[-0.3, 0], [0.08, 0], [0.12, 0.75], [0.62, 0.8], [0.75, 1.3], [-0.3, 1.3]], -w, w, false);
    return;
  }
  g.extrude([[-0.3, -0.05], [0.05, -0.05], [0.09, 0], [0.09, 0.08], [0.05, 0.12], [0.05, 0.62], [0.1, 0.66], [0.16, 0.72], [0.16, 0.8],
    [0.58, 0.8], [0.6, 0.82], [0.6, 0.98], [0.63, 1.0], ...ogee(0.63, 1.02, 0.76, 1.22), [0.78, 1.24], [0.78, 1.3], [-0.3, 1.34]], -w, w, true, true);
  for (let i = 0; i < 4; i++) bracket(g, -w + 0.375 + i * 0.75, 0.16, 0.5, 0.8, 0.54);
  for (let i = 0; i < 15; i++) { const x = -w + 0.1 + i * 0.2; g.box(x - 0.055, 0.5, 0.05, x + 0.055, 0.64, 0.13, BACK | SKIP.py); }
  // coffers under the soffit
  g.ao = 0.8;
  for (let i = 0; i < 3; i++) { const x = -0.75 + i * 0.75; g.box(x - 0.2, 0.77, 0.24, x + 0.2, 0.8, 0.5, SKIP.py); }
}

function corniceVictorian(g: Geo) {
  // 2.4 m module, 1.5 tall, bracketed Italianate.
  const w = 1.2;
  g.aoFn = wallAO(0.45, 0.6);
  g.set(A(L.paint));
  if (g.lo) {
    g.extrude([[-0.25, 0], [0.06, 0], [0.08, 0.95], [0.55, 1.0], [0.65, 1.4], [-0.25, 1.4]], -w, w, false);
    for (const x of [-0.6, 0.6]) bracket(g, x, 0.2, 0.3, 1.0, 0.5);
    return;
  }
  g.extrude([[-0.25, -0.05], [0.07, -0.05], [0.1, 0], [0.1, 0.1], [0.04, 0.14], [0.04, 0.9], [0.1, 0.96], [0.12, 1.02],
    [0.52, 1.02], [0.54, 1.05], [0.54, 1.2], ...ogee(0.55, 1.21, 0.66, 1.36, 5), [0.67, 1.42], [-0.25, 1.46]], -w, w, true, true);
  for (const x of [-0.6, 0.6]) { bracket(g, x - 0.1, 0.13, 0.4, 1.02, 0.48); bracket(g, x + 0.1, 0.13, 0.4, 1.02, 0.48); }
  g.set(A(L.paint, 0xd8d8d8));
  for (let i = 0; i < 12; i++) { const x = -w + 0.1 + i * 0.2; g.box(x - 0.05, 0.84, 0.04, x + 0.05, 0.96, 0.14, BACK | SKIP.py); }
  // recessed frieze panel
  g.set(B(L.paint));
  g.bevel(-0.3, 0.3, 0.03, 0.3, 0.72, 0.08, 0.02, BACK);
  for (const x of [-1.1, 1.1]) g.box(x - 0.1, 0.3, 0.03, x + 0.1, 0.72, 0.07, BACK | (x < 0 ? SKIP.nx : SKIP.px));
}

function corniceBrick(g: Geo) {
  // 3 m module, 1.1 tall, corbelled brick with a sheet-metal cap.
  const w = 1.5;
  g.aoFn = wallAO(0.35, 0.65);
  g.set(WALL());
  if (g.lo) { g.extrude([[-0.3, 0], [0.05, 0], [0.3, 0.8], [0.35, 1.1], [-0.3, 1.1]], -w, w, false); return; }
  g.extrude([[-0.3, -0.05], [0.03, -0.05], [0.03, 0.5], [0.1, 0.5], [0.1, 0.6], [0.17, 0.6], [0.17, 0.7], [0.24, 0.7], [0.24, 0.95], [-0.3, 0.95]], -w, w);
  for (let i = 0; i < 10; i++) { const x = -w + 0.15 + i * 0.3; g.box(x - 0.09, 0.3, 0.03, x + 0.09, 0.5, 0.1, BACK | SKIP.py); g.box(x - 0.09, 0.2, 0.03, x + 0.09, 0.3, 0.065, BACK | SKIP.py); }
  g.set(A(L.galv, 0xffffff, { metal: 0.3, rough: 1 }));
  g.extrude([[-0.34, 0.95], [0.27, 0.93], [0.36, 0.98], [0.38, 1.08], [0.42, 1.12], [0.42, 1.18], [-0.34, 1.22]], -w, w);
}

function corniceSimple(g: Geo) {
  // 4 m module, 0.6 tall.
  const w = 2;
  g.aoFn = wallAO(0.3, 0.65);
  g.set(A(L.plaster));
  if (g.lo) { g.extrude([[-0.25, 0], [0.05, 0], [0.3, 0.35], [0.35, 0.6], [-0.25, 0.6]], -w, w, false); return; }
  g.extrude([[-0.25, -0.03], [0.06, -0.03], [0.06, 0.1], [0.04, 0.12], [0.04, 0.25], ...ogee(0.06, 0.26, 0.2, 0.36, 4), [0.3, 0.37], [0.31, 0.5], [0.36, 0.53], [0.36, 0.6], [-0.25, 0.63]], -w, w, true, true);
}

function eaveTile(g: Geo) {
  // 3 m module of clay-tiled pent eave.
  const w = 1.5;
  g.set(F(L.clay));
  g.extrude([[-0.3, 0.55], [0, 0.02], [0.6, -0.08], [0.62, 0.02], [0.1, 0.62], [-0.3, 0.66]], -w, w, !g.lo);
  if (!g.lo) for (let i = 0; i < 12; i++) { const x = -w + 0.125 + i * 0.25; g.tube([x, 0.03, 0.62], [x, 0.63, 0.1], 0.07, 5); }
  g.set(B(L.paint));
  if (!g.lo) for (let i = 0; i < 5; i++) { const x = -1.2 + i * 0.6; g.box(x - 0.05, -0.2, 0, x + 0.05, -0.04, 0.5, BACK | SKIP.py); }
}

function eavePagoda(g: Geo) {
  // 3 m module of glazed-tile eave with an upswept lip, on red brackets.
  const w = 1.5;
  g.set(A(L.glaze));
  const p = g.lo ? [[-0.3, 0.1], [0.8, 0.0], [1.0, 0.2], [0.0, 0.9], [-0.3, 0.9]]
    : [[-0.3, 0.1], [0.1, 0.1], [0.6, 0.0], [0.85, 0.04], [1.02, 0.2], [1.0, 0.27], [0.82, 0.17], [0.6, 0.2], [0.38, 0.38], [0.2, 0.65], [0.08, 0.95], [-0.3, 0.98]];
  g.extrude(p, -w, w, !g.lo, true);
  if (!g.lo) {
    for (let i = 0; i < 12; i++) { const x = -w + 0.125 + i * 0.25; g.tube([x, 0.2, 0.84], [x, 0.24, 0.6], 0.06, 5); g.tube([x, 0.24, 0.6], [x, 0.42, 0.38], 0.06, 5); g.tube([x, 0.42, 0.38], [x, 0.97, 0.1], 0.06, 5); }
    g.set(F(L.glaze, 0xb08a3a));
    g.tube([-w, 1.0, 0.0], [w, 1.0, 0.0], 0.09, 6);
  }
  g.set(B(L.paint));
  g.box(-w, -0.25, 0, w, 0.1, 0.14, BACK | SKIP.px | SKIP.nx);
  if (!g.lo) for (const x of [-1, 0, 1]) { g.box(x - 0.08, -0.55, 0, x + 0.08, -0.25, 0.2, BACK); g.box(x - 0.08, -0.3, 0, x + 0.08, -0.12, 0.42, BACK); g.box(x - 0.08, -0.14, 0, x + 0.08, 0.06, 0.62, BACK); }
}

function parapet(g: Geo) {
  // 4 m module, 0.9 tall, 0.3 thick, sitting inside the wall line.
  const w = 2;
  g.set(WALL());
  g.box(-w, -0.05, -0.3, w, 0.82, 0.0, SKIP.ny | SKIP.py | (g.lo ? SKIP.px | SKIP.nx : 0));
  g.set(A(L.concrete));
  if (g.lo) g.box(-w, 0.82, -0.34, w, 0.92, 0.05, SKIP.ny | SKIP.px | SKIP.nx);
  else g.extrude([[-0.34, 0.8], [0.05, 0.8], [0.06, 0.82], [0.06, 0.9], [0.04, 0.92], [-0.34, 0.95]], -w, w);
}

function parapetMetal(g: Geo) {
  const w = 2;
  g.set(A(L.galv, 0xffffff, { metal: 0.5 }));
  g.box(-w, -0.4, -0.35, w, 1.1, 0.12, SKIP.ny | SKIP.px | SKIP.nx);
  if (!g.lo) {
    g.set(A(L.galv, 0xc8c8c8, { metal: 0.5 }));
    g.box(-w, 1.1, -0.4, w, 1.18, 0.17, SKIP.px | SKIP.nx);
    for (const x of [-1, 1]) g.box(x - 0.03, -0.4, 0.12, x + 0.03, 1.1, 0.15, BACK);
  }
}

function pediment(g: Geo) {
  // Gable / false-front crest, 3 m wide, 1.6 tall.
  const tri = (hw: number, h: number, y: number, z0: number, z1: number) => {
    g.tri([-hw, y, z1], [hw, y, z1], [0, y + h, z1]); g.tri([hw, y, z0], [-hw, y, z0], [0, y + h, z0]);
    g.quad([hw, y, z1], [hw, y, z0], [0, y + h, z0], [0, y + h, z1]); g.quad([-hw, y, z0], [-hw, y, z1], [0, y + h, z1], [0, y + h, z0]);
  };
  g.set(WALL()); tri(1.4, 1.3, 0, -0.25, 0.05);
  g.set(A(L.paint));
  g.bar([-1.6, -0.05, 0.05], [0.05, 1.42, 0.05], 0.5, 0.16, true); g.bar([1.6, -0.05, 0.05], [-0.05, 1.42, 0.05], 0.5, 0.16, true);
  g.box(-1.5, -0.12, -0.25, 1.5, 0.04, 0.22);
  if (!g.lo) {
    g.set(B(L.paint));
    g.push(0, 0.5, 0.05, 0, Math.PI / 2); g.lathe([[0.3, 0], [0.3, 0.06], [0.22, 0.08], [0.2, 0.03], [0, 0.03]], 14); g.pop();
    g.set(A(L.paint)); g.lathe([[0.08, 1.35], [0.1, 1.5], [0.05, 1.6], [0.09, 1.7], [0, 2.0]], 8);
  }
}

function belt(g: Geo) {
  const w = 2;
  g.aoFn = wallAO(0.2, 0.7);
  g.set(A(L.stone));
  if (g.lo) g.box(-w, -0.15, 0, w, 0.15, 0.22, BACK | SKIP.px | SKIP.nx);
  else g.extrude([[-0.05, -0.2], [0.08, -0.2], [0.1, -0.14], [0.2, -0.06], [0.24, -0.04], [0.24, 0.12], [0.2, 0.16], [-0.05, 0.2, 1]], -w, w);
}

function pilaster(g: Geo) {
  // 0.6 wide shaft, 3.5 tall, with capital and base.
  g.aoFn = wallAO(0.25, 0.7);
  g.set(A(L.stone));
  g.box(-0.26, 0, 0, 0.26, 3.5, 0.24, BACK | SKIP.py | SKIP.ny);
  if (g.lo) return;
  g.bevel(-0.32, 0, 0, 0.32, 0.3, 0.3, 0.03, BACK);
  g.bevel(-0.3, 3.15, 0, 0.3, 3.3, 0.28, 0.03, BACK); g.bevel(-0.35, 3.3, 0, 0.35, 3.5, 0.33, 0.02, BACK);
  g.set(A(L.stone, 0xd0d0d0));
  for (const x of [-0.13, 0, 0.13]) g.box(x - 0.03, 0.5, 0.24, x + 0.03, 2.95, 0.255, BACK);
}

function sill(g: Geo) {
  g.set(A(L.stone));
  g.extrude(g.lo ? [[0, -0.14], [0.16, -0.14], [0.16, 0], [0, 0.02, 1]] : [[0, -0.2], [0.06, -0.2], [0.08, -0.13], [0.17, -0.12], [0.18, -0.03], [0, 0.02, 1]], -0.7, 0.7, !g.lo);
}

function hood(g: Geo) {
  // Victorian window hood, 1.5 wide, origin at the head of the window.
  g.set(A(L.paint));
  g.extrude(g.lo ? [[0, 0], [0.2, 0.05], [0.2, 0.2], [0, 0.25, 1]] : [[0, 0], [0.1, 0], [0.12, 0.12], [0.22, 0.16], [0.25, 0.26], [0, 0.32, 1]], -0.75, 0.75);
  if (g.lo) return;
  g.box(-0.72, -0.3, 0, -0.62, 0, 0.12, BACK | SKIP.py); g.box(0.62, -0.3, 0, 0.72, 0, 0.12, BACK | SKIP.py);
  g.box(-0.7, -0.42, 0, -0.64, -0.3, 0.07, BACK | SKIP.py); g.box(0.64, -0.42, 0, 0.7, -0.3, 0.07, BACK | SKIP.py);
  g.set(B(L.paint)); g.box(-0.1, 0.02, 0.08, 0.1, 0.2, 0.2, BACK);
}

function downpipe(g: Geo) {
  g.set(A(L.galv, 0xffffff, { metal: 0.4 }));
  g.cyl(0, 0.14, 0.06, 0, 4, 8, false);
  if (!g.lo) for (const y of [0.5, 2.5]) { g.cyl(0, 0.14, 0.075, y, y + 0.06, 8, false); g.box(-0.02, y, 0, 0.02, y + 0.05, 0.1, BACK); }
}

// ------------------------------------------------------------------ windows and bays

/** A recessed window on the current XY plane, wall face at z. */
function win(g: Geo, id: number, x0: number, y0: number, x1: number, y1: number, z: number, frame: Surf, wall: Surf, dep = 0.1) {
  const uv = [id * 2, 0, id * 2 + 1, 0, id * 2 + 1, 1, id * 2, 1];
  const gz = g.lo ? z + 0.02 : z - dep;
  g.set({ l: L.room, m: MODE.window }); g.rect(x0, y0, x1, y1, gz, uv);
  if (g.lo) return;
  g.set(wall); g.ao = 0.7;
  g.quad([x0, y0, z], [x0, y0, gz], [x0, y1, gz], [x0, y1, z]); g.quad([x1, y0, gz], [x1, y0, z], [x1, y1, z], [x1, y1, gz]);
  g.quad([x0, y0, z], [x1, y0, z], [x1, y0, gz], [x0, y0, gz]); g.quad([x0, y1, gz], [x1, y1, gz], [x1, y1, z], [x0, y1, z]);
  g.ao = 1; g.set(frame);
  const t = 0.05, f = gz + 0.04, my = (y0 + y1) / 2;
  g.rect(x0, my - 0.03, x1, my + 0.03, f);
  g.rect(x0, y0, x0 + t, y1, f); g.rect(x1 - t, y0, x1, y1, f); g.rect(x0, y0, x1, y0 + t, f); g.rect(x0, y1 - t, x1, y1, f);
}

/** One face of a bay between plan points a and b. */
function bayFace(g: Geo, id: number, a: number[], b: number[], h: number, ornate: boolean) {
  const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
  g.push(a[0], 0, a[1], Math.atan2(-dz, dx));
  const wall = WALL(), trim = A(ornate ? L.paint : L.plaster);
  const m = ornate ? Math.min(0.2, len * 0.16) : Math.min(0.16, len * 0.12), y0 = h * 0.24, y1 = h * 0.8;
  g.set(wall);
  if (g.lo) g.rect(0, 0, len, h, 0);
  else { g.rect(0, 0, len, y0, 0); g.rect(0, y1, len, h, 0); g.rect(0, y0, m, y1, 0); g.rect(len - m, y0, len, y1, 0); }
  win(g, id, m, y0, len - m, y1, 0, F(L.paint, ornate ? 0xd8d4ca : 0x8a8a88), wall);
  if (!g.lo) {
    g.set(trim);
    g.extrude([[0, y0 - 0.1], [0.1, y0 - 0.08], [0.11, y0 - 0.01], [0, y0 + 0.01, 1]], m - 0.08, len - m + 0.08);
    if (ornate) {
      g.box(m - 0.1, y0, 0, m, y1, 0.04, BACK | SKIP.ny | SKIP.py); g.box(len - m, y0, 0, len - m + 0.1, y1, 0.04, BACK | SKIP.ny | SKIP.py);
      g.extrude([[0, y1], [0.06, y1], [0.07, y1 + 0.14], [0.14, y1 + 0.18], [0.15, y1 + 0.26], [0, y1 + 0.3, 1]], m - 0.14, len - m + 0.14);
      g.set(A(L.paint, 0xe4e4e4));
      g.bevel(m, 0.25, 0, len - m, y0 - 0.22, 0.04, 0.015, BACK);
      g.set(trim); g.box(-0.02, 0, -0.02, 0.08, h, 0.05, BACK | SKIP.py | SKIP.ny); g.box(len - 0.08, 0, -0.02, len + 0.02, h, 0.05, BACK | SKIP.py | SKIP.ny);
    } else {
      g.box(len / 2 - 0.03, y0, -0.1, len / 2 + 0.03, y1, -0.05, BACK);
    }
  }
  g.pop();
}

const grow = (o: number[][], d: number) => {
  const cx = 0, cz = -0.6;
  return o.map(([x, z]) => { if (z <= 0.001) return [x + Math.sign(x) * d, z]; const l = Math.hypot(x - cx, z - cz); return [x + ((x - cx) / l) * d * 1.3, z + ((z - cz) / l) * d * 1.3]; });
};
const BAY_ANGLED = [[-1.6, 0], [-0.85, 0.8], [0.85, 0.8], [1.6, 0]];
const BAY_SQUARE = [[-1.5, 0], [-1.5, 0.7], [1.5, 0.7], [1.5, 0]];
const BAY_ROUND = [[-1.6, 0], [-1.5, 0.35], [-1.05, 0.72], [-0.4, 0.9], [0.4, 0.9], [1.05, 0.72], [1.5, 0.35], [1.6, 0]];

function bay(o: number[][], ornate: boolean) {
  return (g: Geo) => {
    const h = 3.4;
    for (let i = 0; i < o.length - 1; i++) {
      const a = o[i], b = o[i + 1];
      if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 0.5) { g.set(A(L.paint)); g.quad([a[0], 0, a[1]], [b[0], 0, b[1]], [b[0], h, b[1]], [a[0], h, a[1]]); }
      else bayFace(g, i, a, b, h, ornate);
    }
    g.set(A(ornate ? L.paint : L.plaster));
    g.prism(grow(o, 0.08), -0.12, 0.1, true, true, o.length - 1);
    if (ornate && !g.lo) g.prism(grow(o, 0.04), h - 0.22, h - 0.12, true, true, o.length - 1);
  };
}
function bayCap(o: number[][], ornate: boolean) {
  return (g: Geo) => {
    g.set(A(ornate ? L.paint : L.plaster));
    const n = o.length - 1;
    if (ornate) {
      g.prism(grow(o, 0.06), -0.1, 0.3, false, true, n);
      g.prism(grow(o, 0.16), 0.3, 0.42, false, true, n);
      g.prism(grow(o, 0.28), 0.42, 0.62, false, true, n);
      if (!g.lo) { g.set(B(L.paint)); for (const [x, z] of o.slice(1, -1)) g.cbox(x * 1.02, -0.05, z + 0.06, 0.12, 0.47, 0.14, SKIP.py); }
    } else g.prism(grow(o, 0.1), -0.1, 0.3, false, true, n);
    g.set(F(L.bitumen, 0x6a6866));
    g.prism(grow(o, ornate ? 0.28 : 0.1), 0, ornate ? 0.62 : 0.3, true, false, -2);
  };
}
function bayFoot(o: number[][], ornate: boolean) {
  return (g: Geo) => {
    g.set(A(ornate ? L.paint : L.plaster));
    const n = o.length - 1;
    g.prism(grow(o, 0.1), -0.25, 0, true, true, n);
    g.prism(o.map(([x, z]) => [x * 0.9, z * 0.75]), -0.45, -0.25, false, true, n);
    if (ornate) { for (const [x, z] of o.slice(1, -1)) { if (o.length > 4 && Math.abs(x) > 1.2) continue; g.push(x * 0.95, 0, 0); bracket(g, 0, 0.14, -1.0, -0.45, Math.max(0.3, z * 0.75)); g.pop(); } }
  };
}

// ------------------------------------------------------------------ ironwork

function railing(g: Geo, x0: number, z0: number, x1: number, z1: number, y: number, h: number, gap = 0.13) {
  const len = Math.hypot(x1 - x0, z1 - z0);
  g.bar([x0, y + h, z0], [x1, y + h, z1], 0.06, 0.05);
  g.bar([x0, y + 0.1, z0], [x1, y + 0.1, z1], 0.035, 0.04);
  if (g.lo) { g.bar([x0, y + h * 0.55, z0], [x1, y + h * 0.55, z1], 0.03, 0.12); return; }
  const n = Math.max(1, Math.round(len / gap));
  for (let i = 0; i <= n; i++) {
    const t = i / n, x = x0 + (x1 - x0) * t, z = z0 + (z1 - z0) * t;
    if (i === 0 || i === n) g.cbox(x, y, z, 0.05, h, 0.05, SKIP.py | SKIP.ny); else g.picket(x, z, y + 0.1, y + h, 0.022);
  }
}

function escapeDeck(g: Geo, w: number, d: number, hole: boolean) {
  g.set(IRON);
  g.box(-w, -0.12, d - 0.05, w, 0, d); g.box(-w, -0.12, 0.05, w, 0, 0.1, BACK);
  g.box(-w, -0.12, 0.05, -w + 0.05, 0, d); g.box(w - 0.05, -0.12, 0.05, w, 0, d);
  if (g.lo) g.set(A(L.grate, 0xffffff, { metal: 0.5 }));
  const deck = (x0: number, x1: number, z0: number, z1: number) => {
    if (g.lo) { g.top(x0, z0, x1, z1, 0); g.quad([x0, -0.04, z0], [x1, -0.04, z0], [x1, -0.04, z1], [x0, -0.04, z1]); return; }
    for (let x = x0 + 0.04; x < x1; x += 0.09) g.box(x - 0.012, -0.05, z0, x + 0.012, 0, z1, SKIP.pz | SKIP.nz);
  };
  if (hole) { deck(-w, -1.5, 0.1, d - 0.05); deck(1.5, w, 0.1, d - 0.05); deck(-1.5, 1.5, 0.72, d - 0.05); }
  else deck(-w, w, 0.1, d - 0.05);
  g.set(IRON);
  railing(g, -w, d, w, d, 0, 1.0); railing(g, -w, 0.08, -w, d, 0, 1.0); railing(g, w, 0.08, w, d, 0, 1.0);
  for (const x of [-w + 0.3, 0, w - 0.3]) g.bar([x, -1.0, 0.02], [x, -0.1, d - 0.1], 0.05, 0.06);
}

function fireEscape(g: Geo) {
  // 4.8 wide, 1.3 deep, stair rising 3.4 to the deck above.
  const H = 3.4;
  escapeDeck(g, 2.4, 1.3, true);
  g.set(IRON);
  for (const z of [0.14, 0.68]) {
    g.bar([-1.5, 0, z], [1.5, H, z], 0.04, 0.18);
    g.bar([-1.5, 0.9, z], [1.5, H + 0.9, z], 0.035);
  }
  const n = g.lo ? 6 : 15;
  for (let i = 1; i < n; i++) { const t = i / n, x = -1.5 + 3 * t, y = H * t; g.box(x - 0.1, y - 0.03, 0.14, x + 0.1, y, 0.68, g.lo ? 3 | 48 : 48); }
  if (!g.lo) for (const t of [0.25, 0.5, 0.75]) g.bar([-1.5 + 3 * t, H * t, 0.68], [-1.5 + 3 * t, H * t + 0.9, 0.68], 0.03);
}
function fireEscapeAlt(g: Geo) { fireEscape(g); g.mirrorX(); }
function fireEscapeTop(g: Geo) {
  escapeDeck(g, 2.4, 1.3, true);
  g.set(IRON);
  // gooseneck ladder to the roof
  for (const x of [1.8, 2.25]) { g.bar([x, 0, 0.2], [x, 4.6, 0.2], 0.04); g.bar([x, 4.6, 0.2], [x, 4.8, -0.5], 0.04); }
  for (let y = 0.3; y < 4.6; y += g.lo ? 0.9 : 0.3) g.bar([1.8, y, 0.2], [2.25, y, 0.2], 0.025);
}
function dropLadder(g: Geo) {
  g.set(IRON);
  for (const x of [-0.25, 0.25]) g.bar([x, -2.2, 0.9], [x, 1.6, 0.9], 0.04);
  for (let y = -2.1; y < 1.6; y += g.lo ? 0.6 : 0.3) g.bar([-0.25, y, 0.9], [0.25, y, 0.9], 0.025);
}

function balconyIron(g: Geo) {
  // 2.6 x 0.9
  g.set(B(L.stone));
  g.bevel(-1.3, -0.16, 0, 1.3, 0, 0.95, 0.03, BACK);
  bracket(g, -0.9, 0.2, -0.55, -0.16, 0.6); bracket(g, 0.9, 0.2, -0.55, -0.16, 0.6);
  g.set(IRON);
  railing(g, -1.25, 0.9, 1.25, 0.9, 0, 1.0, 0.12); railing(g, -1.25, 0.05, -1.25, 0.9, 0, 1.0, 0.12); railing(g, 1.25, 0.05, 1.25, 0.9, 0, 1.0, 0.12);
  if (!g.lo) g.bar([-1.25, 0.82, 0.9], [1.25, 0.82, 0.9], 0.03);
}
function juliet(g: Geo) {
  g.set(IRON);
  railing(g, -0.8, 0.3, 0.8, 0.3, 0, 0.85, 0.12);
  g.bar([-0.8, 0.85, 0], [-0.8, 0.85, 0.3], 0.05); g.bar([0.8, 0.85, 0], [0.8, 0.85, 0.3], 0.05);
  g.bar([-0.8, 0.1, 0], [-0.8, 0.1, 0.3], 0.04); g.bar([0.8, 0.1, 0], [0.8, 0.1, 0.3], 0.04);
}
function balconyModern(g: Geo) {
  // 3.2 x 1.4 with glass balustrade
  g.set(B(L.concrete));
  g.bevel(-1.6, -0.22, 0, 1.6, 0, 1.45, 0.03, BACK);
  g.set({ l: L.galv, c: 0x6a8088, m: MODE.glass });
  g.box(-1.55, 0.08, 1.38, 1.55, 1.02, 1.41, 15);
  g.box(-1.56, 0.08, 0.05, -1.53, 1.02, 1.38, 60); g.box(1.53, 0.08, 0.05, 1.56, 1.02, 1.38, 60);
  g.set(IRON);
  g.bar([-1.55, 1.05, 1.4], [1.55, 1.05, 1.4], 0.06, 0.05); g.bar([-1.55, 1.05, 0], [-1.55, 1.05, 1.4], 0.06, 0.05); g.bar([1.55, 1.05, 0], [1.55, 1.05, 1.4], 0.06, 0.05);
  if (!g.lo) {
    for (const x of [-1.55, -0.52, 0.52, 1.55]) g.cbox(x, 0, 1.4, 0.04, 1.05, 0.05, 12);
    g.set(F(L.concrete, 0x55524e)); g.box(0.7, 0, 0.9, 1.35, 0.4, 1.25, SKIP.ny);
    g.set(F(L.foliage)); g.push(1.02, 0, 1.07); g.lathe([[0.25, 0.38], [0.36, 0.6], [0.25, 0.85], [0, 0.95]], 7); g.pop();
  }
}
function balconyChina(g: Geo) {
  // 3 m gallery module with painted posts and fretwork.
  const w = 1.5, d = 1.0;
  g.set(F(L.concrete, 0x8e887e));
  g.box(-w, -0.18, 0, w, 0, d, BACK | 3);
  g.set(A(L.paint));
  g.box(-w, -0.22, d - 0.02, w, 0.02, d + 0.04, 3);
  g.cbox(-w + 0.07, -0.5, d - 0.08, 0.13, 1.55, 0.13, SKIP.ny);
  g.bar([-w + 0.07, -0.9, 0], [-w + 0.07, -0.2, d - 0.15], 0.1);
  g.box(-w, 0.92, d - 0.12, w, 1.0, d - 0.04, 3); g.box(-w, 0.12, d - 0.11, w, 0.18, d - 0.05, 3);
  for (const x of [-w + 0.07, w - 0.07]) { g.box(x - 0.03, 0.92, 0, x + 0.03, 1.0, d - 0.1, BACK); g.box(x - 0.02, 0.12, 0, x + 0.02, 0.18, d - 0.1, BACK); }
  g.set(B(L.paint));
  if (g.lo) { g.box(-w, 0.4, d - 0.09, w, 0.7, d - 0.07, 3); return; }
  for (const x of [-w + 0.07, w - 0.07]) for (let z = 0.2; z < d - 0.15; z += 0.22) g.cbox(x, 0.18, z, 0.03, 0.74, 0.03, 12);
  for (let i = 0; i < 8; i++) {
    const x = -w + 0.19 + i * 0.375;
    g.box(x - 0.19, 0.18, d - 0.1, x - 0.16, 0.92, d - 0.06, 12);
    g.box(x - 0.1, 0.38, d - 0.1, x + 0.1, 0.41, d - 0.06); g.box(x - 0.1, 0.7, d - 0.1, x + 0.1, 0.73, d - 0.06);
    g.box(x - 0.1, 0.38, d - 0.1, x - 0.07, 0.73, d - 0.06, 12); g.box(x + 0.07, 0.38, d - 0.1, x + 0.1, 0.73, d - 0.06, 12);
  }
}
function lantern(g: Geo) {
  g.set(STEEL); g.bar([0, 0, 0], [0, -0.3, 0], 0.02); g.bar([0, 0, -0.9], [0, 0, 0.05], 0.03);
  g.set({ l: L.canvas, c: 0x9a2418, m: MODE.lamp });
  g.lathe([[0.1, -0.78], [0.24, -0.7], [0.3, -0.55], [0.24, -0.4], [0.1, -0.32]], 12);
  if (!g.lo) { g.set(F(L.paint, 0xc09a40)); g.cyl(0, 0, 0.12, -0.82, -0.77, 8); g.cyl(0, 0, 0.12, -0.33, -0.28, 8); g.cyl(0, 0, 0.03, -1.1, -0.82, 5, false); }
}

function roofRail(g: Geo) {
  // 3 m guard rail
  g.set(IRON);
  g.bar([-1.5, 1.07, 0], [1.5, 1.07, 0], 0.05); g.bar([-1.5, 0.55, 0], [1.5, 0.55, 0], 0.04);
  if (!g.lo) g.bar([-1.5, 0.8, 0], [1.5, 0.8, 0], 0.025), g.bar([-1.5, 0.3, 0], [1.5, 0.3, 0], 0.025);
  for (const x of [-1.48, 0]) g.cbox(x, 0, 0, 0.05, 1.07, 0.05, 12);
}
function balustrade(g: Geo) {
  g.set(A(L.stone));
  g.box(-1.5, 0, -0.18, 1.5, 0.15, 0.18, SKIP.ny | 3); g.bevel(-1.5, 0.8, -0.2, 1.5, 0.95, 0.2, 0.03, 3);
  g.box(-1.5, 0.15, -0.17, -1.2, 0.8, 0.17, 12);
  if (g.lo) { g.box(-1.2, 0.15, -0.06, 1.5, 0.8, 0.06, 15); return; }
  for (let i = 0; i < 9; i++) g.lathe([[0.07, 0.15], [0.1, 0.35], [0.05, 0.62], [0.07, 0.8]], 6, -1.05 + i * 0.3, 0);
}

// ------------------------------------------------------------------ AC units

function acWindow(g: Geo) {
  // window unit, origin at the sill centre on the wall plane
  g.set(F(L.galv, 0xb4b0a6, { metal: 0.2, rough: 1 }));
  g.bevel(-0.33, 0, -0.2, 0.33, 0.42, 0.38, 0.015, BACK);
  g.set({ l: L.louver, c: 0xa8a49a, m: MODE.map });
  g.rect(-0.3, 0.04, 0.12, 0.38, 0.385);
  if (!g.lo) {
    g.quad([0.335, 0.08, 0.3], [0.335, 0.08, 0.02], [0.335, 0.34, 0.02], [0.335, 0.34, 0.3]);
    g.quad([-0.335, 0.08, 0.02], [-0.335, 0.08, 0.3], [-0.335, 0.34, 0.3], [-0.335, 0.34, 0.02]);
    g.set(F(L.paint, 0x4a4a48)); g.rect(0.16, 0.08, 0.29, 0.34, 0.385);
    g.set(STEEL); for (const x of [-0.25, 0.25]) g.bar([x, -0.35, 0], [x, 0, 0.35], 0.03);
  }
}
function acSplit(g: Geo) {
  // condenser on wall brackets, faces baked from a scanned unit
  const x = 0.4, y0 = 0, y1 = 0.52, z0 = 0.12, z1 = 0.36;
  g.set({ l: L.acFront, m: MODE.ac }); g.rect(-x, y0, x, y1, z1);
  g.set({ l: L.acSide, m: MODE.map });
  g.quad([x, y0, z1], [x, y0, z0], [x, y1, z0], [x, y1, z1]); g.quad([-x, y0, z0], [-x, y0, z1], [-x, y1, z1], [-x, y1, z0]);
  g.set(F(L.galv, 0xa8a8a4, { metal: 0.2 }));
  g.box(-x, y0, z0, x, y1, z1, 1 | 2 | 16 | (g.lo ? 32 : 0));
  if (g.lo) return;
  g.set(STEEL);
  for (const s of [-0.27, 0.27]) { g.box(s - 0.02, -0.04, 0, s + 0.02, 0, 0.4, BACK); g.bar([s, -0.3, 0.02], [s, -0.03, 0.32], 0.03); g.box(s - 0.02, -0.32, 0, s + 0.02, 0, 0.03, BACK); }
  g.set(F(L.paint, 0x8a867c)); g.tube([0.4, 0.15, 0.2], [0.55, 0.1, 0.15], 0.025, 5); g.tube([0.55, 0.1, 0.15], [0.58, -0.6, 0.05], 0.025, 5);
}

// ------------------------------------------------------------------ street level

function awning(g: Geo) {
  // 5 m wide, origin at the top fixing. Projects 1.4, drops 0.75.
  const w = 2.5, d = 1.4, drop = 0.72, val = 0.26;
  g.set(A(L.canvas, 0xffffff, { m: MODE.awning }));
  const nx = g.lo ? 1 : 10, nz = g.lo ? 1 : 3;
  const P = (i: number, j: number): V3 => {
    const u = i / nx, v = j / nz, sag = g.lo ? 0 : Math.sin(Math.PI * ((u * 5) % 1)) * Math.sin(Math.PI * v) * 0.035;
    return [-w + 2 * w * u, -drop * v - sag, 0.05 + (d - 0.05) * v];
  };
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) g.sheet(P(i, j + 1), P(i + 1, j + 1), P(i + 1, j), P(i, j), undefined, 0.75);
  g.sheet([-w, -drop - val, d], [w, -drop - val, d], [w, -drop, d], [-w, -drop, d], undefined, 0.75);
  for (const s of [-1, 1]) {
    const x = s * w, a: V3 = [x, -drop - val, 0.05], b: V3 = [x, -drop - val, d], c: V3 = [x, -drop, d], e: V3 = [x, 0, 0.05];
    if (s < 0) g.sheet(a, b, c, e); else g.sheet(b, a, e, c);
  }
  if (g.lo) return;
  g.set(STEEL);
  g.bar([-w, -drop, d - 0.02], [w, -drop, d - 0.02], 0.03); g.bar([-w, 0, 0.04], [w, 0, 0.04], 0.05);
  for (const x of [-w + 0.05, 0, w - 0.05]) g.bar([x, -drop - 0.02, d - 0.03], [x, -drop - 0.25, 0], 0.025);
}
function awningDome(g: Geo) {
  const w = 2.5, d = 1.2, h = 0.95, n = g.lo ? 3 : 8;
  g.set(A(L.canvas, 0xffffff, { m: MODE.awning }));
  const P = (x: number, i: number): V3 => { const t = (i / n) * Math.PI / 2; return [x, -h + h * Math.cos(t), 0.05 + d * Math.sin(t)]; };
  for (let i = 0; i < n; i++) {
    g.sheet(P(-w, i + 1), P(w, i + 1), P(w, i), P(-w, i), undefined, 0.75);
    const l: V3 = [-w, -h, 0.05], rr: V3 = [w, -h, 0.05], li: V3 = [-w + 0.01, -h, 0.05], ri: V3 = [w - 0.01, -h, 0.05];
    g.tri(l, P(-w, i + 1), P(-w, i)); g.tri(rr, P(w, i), P(w, i + 1));
    g.ao = 0.7; g.tri(li, P(-w + 0.01, i), P(-w + 0.01, i + 1)); g.tri(ri, P(w - 0.01, i + 1), P(w - 0.01, i)); g.ao = 1;
  }
  g.sheet([-w, -h - 0.2, d + 0.05], [w, -h - 0.2, d + 0.05], [w, -h, d + 0.05], [-w, -h, d + 0.05]);
  if (!g.lo) { g.set(STEEL); g.bar([-w, -h, d + 0.03], [w, -h, d + 0.03], 0.03); }
}
function canopy(g: Geo) {
  // flat steel canopy on tie rods, 5 x 1.8
  const w = 2.5, d = 1.8;
  g.set(A(L.galv, 0xffffff, { metal: 0.5 }));
  g.bevel(-w, -0.1, 0, w, 0.12, d, 0.02, BACK);
  g.set({ l: L.galv, c: 0x708088, m: MODE.glass }); g.top(-w + 0.12, 0.12, w - 0.12, d - 0.12, 0.125);
  g.set({ l: L.paint, c: 0xffd8a0, m: MODE.lamp });
  for (const x of [-1.5, 0, 1.5]) g.quad([x - 0.12, -0.105, 0.8], [x + 0.12, -0.105, 0.8], [x + 0.12, -0.105, 1.04], [x - 0.12, -0.105, 1.04]);
  g.set(STEEL);
  for (const x of [-2, 2]) { g.bar([x, 0.1, d - 0.15], [x, 1.3, 0], 0.03); if (!g.lo) g.box(x - 0.08, 1.2, 0, x + 0.08, 1.4, 0.05, BACK); }
}
function marquee(g: Geo) {
  // hotel entrance canopy, 3 x 3.2, on brass posts
  const w = 1.5, d = 3.2;
  g.set(A(L.canvas, 0xffffff, { m: MODE.awning }));
  const n = g.lo ? 4 : 10;
  const P = (i: number, z: number): V3 => { const t = (i / n) * Math.PI; return [w * Math.cos(t), 0.7 * Math.sin(t), z]; };
  for (let i = 0; i < n; i++) {
    g.sheet(P(i, d), P(i, 0), P(i + 1, 0), P(i + 1, d));
    g.tri([0, 0, d], P(i, d), P(i + 1, d)); g.tri([0, 0, d - 0.02], P(i + 1, d - 0.02), P(i, d - 0.02));
  }
  g.sheet([-w, -0.35, d], [w, -0.35, d], [w, 0, d], [-w, 0, d]);
  g.sheet([w, -0.35, d], [w, -0.35, 0], [w, 0, 0], [w, 0, d]); g.sheet([-w, -0.35, 0], [-w, -0.35, d], [-w, 0, d], [-w, 0, 0]);
  g.set(F(L.galv, 0xb09050, { metal: 0.9, rough: 0.7 }));
  for (const x of [-w + 0.05, w - 0.05]) g.cyl(x, d - 0.08, 0.04, -3.2, -0.3, 8, false);
}

function blade(g: Geo, h: number, w: number) {
  const z0 = 0.35, z1 = z0 + w, t = 0.09;
  g.set(F(L.iron, 0x2a2a2c, { metal: 0.5 }));
  g.bevel(-t, 0, z0, t, h, z1, 0.02);
  g.set({ l: L.paint, m: MODE.sign });
  const e = 0.05;
  g.quad([t + 0.005, e, z1 - e], [t + 0.005, e, z0 + e], [t + 0.005, h - e, z0 + e], [t + 0.005, h - e, z1 - e]);
  g.quad([-t - 0.005, e, z0 + e], [-t - 0.005, e, z1 - e], [-t - 0.005, h - e, z1 - e], [-t - 0.005, h - e, z0 + e]);
  g.set(STEEL);
  for (const y of [h * 0.15, h * 0.85]) { g.box(-0.03, y - 0.03, 0, 0.03, y + 0.03, z0, BACK | 16); if (!g.lo) g.box(-0.08, y - 0.12, 0, 0.08, y + 0.12, 0.04, BACK); }
  if (!g.lo && h > 2) g.bar([0, h, z1 - 0.1], [0, h + 0.8, 0], 0.02);
}
function fascia(g: Geo) {
  // 4 x 1 sign board, used where the world has none
  g.set(F(L.iron, 0x2a2a2c, { metal: 0.5 })); g.box(-2, 0, 0, 2, 1, 0.14, BACK);
  g.set({ l: L.paint, m: MODE.sign }); g.rect(-1.95, 0.04, 1.95, 0.96, 0.145);
}

// ------------------------------------------------------------------ rooftop

function hvac(g: Geo) {
  // packaged rooftop unit 3.2 x 1.6 x 1.7
  g.aoFn = groundAO(0.8);
  g.set(F(L.galv, 0x6a6c6c, { metal: 0.5 })); g.box(-1.5, 0, -0.75, 1.5, 0.3, 0.75, SKIP.ny);
  g.set(A(L.galv, 0xffffff, { metal: 0.35 }));
  g.bevel(-1.6, 0.3, -0.85, 1.6, 1.6, 0.85, 0.04, SKIP.ny);
  g.set({ l: L.louver, c: 0xffffff, m: MODE.mapA, metal: 0.3 });
  g.rect(-1.45, 0.5, -0.1, 1.4, 0.855); g.push(0, 0, 0, Math.PI); g.rect(-1.45, 0.5, 1.45, 1.4, 0.855); g.pop();
  g.set({ l: L.fan, c: 0xffffff, m: MODE.mapA });
  for (const x of [0.1, 1.05]) g.disc(x, 1.72, 0, 0.44);
  g.set(A(L.galv, 0xd0d0d0, { metal: 0.4 }));
  for (const x of [0.1, 1.05]) g.lathe([[0.46, 1.6], [0.44, 1.73]], g.lo ? 20 : 16, x, 0);
  if (g.lo) return;
  g.set(A(L.galv, 0xe8e8e8, { metal: 0.35 }));
  for (const x of [0.1, 0.85]) { g.box(x, 0.45, 0.85, x + 0.65, 1.45, 0.87, BACK); g.set(STEEL); g.box(x + 0.55, 0.9, 0.87, x + 0.58, 1.05, 0.9, BACK); g.set(A(L.galv, 0xe8e8e8, { metal: 0.35 })); }
  g.box(-1.65, 1.58, -0.9, 1.65, 1.63, 0.9);
  g.set(F(L.galv, 0x808488, { metal: 0.4 })); g.box(1.6, 0.7, -0.3, 1.75, 1.2, 0.1);
  g.set(STEEL); g.tube([1.68, 0.7, -0.1], [1.68, 0, -0.1], 0.03, 5);
}
function condenser(g: Geo) {
  g.aoFn = groundAO(0.5);
  g.set(A(L.galv, 0xffffff, { metal: 0.35 })); g.bevel(-0.5, 0.1, -0.5, 0.5, 1.0, 0.5, 0.03, SKIP.ny);
  g.set({ l: L.fan, m: MODE.mapA }); g.top(-0.45, -0.45, 0.45, 0.45, 1.005);
  g.set({ l: L.louver, c: 0x909090, m: MODE.mapA });
  for (let i = 0; i < 4; i++) { g.push(0, 0, 0, (i * Math.PI) / 2); g.rect(-0.42, 0.2, 0.42, 0.9, 0.505); g.pop(); }
  g.set(F(L.staves)); g.box(-0.55, 0, -0.4, 0.55, 0.1, -0.25, SKIP.ny); g.box(-0.55, 0, 0.25, 0.55, 0.1, 0.4, SKIP.ny);
}
function chiller(g: Geo) {
  // large air-cooled chiller 7 x 2.4 x 2.6
  g.aoFn = groundAO(1.2);
  g.set(STEEL); for (const z of [-1, 1]) g.box(-3.6, 0, z - 0.1, 3.6, 0.4, z + 0.1, SKIP.ny);
  g.set(A(L.galv, 0xffffff, { metal: 0.4 })); g.bevel(-3.5, 0.4, -1.2, 3.5, 2.4, 1.2, 0.05, SKIP.ny);
  g.set({ l: L.louver, c: 0xb0b0b0, m: MODE.mapA, metal: 0.3 });
  for (let s = 0; s < 2; s++) { g.push(0, 0, 0, s * Math.PI); for (let i = 0; i < 4; i++) g.rect(-3.35 + i * 1.7, 1.0, -1.75 + i * 1.7, 2.25, 1.205); g.pop(); }
  for (let i = 0; i < 4; i++) {
    const x = -2.55 + i * 1.7;
    g.set({ l: L.fan, m: MODE.mapA }); g.disc(x, 2.62, 0, 0.72, 18);
    g.set(A(L.galv, 0xc8c8c8, { metal: 0.4 }));
    g.lathe(g.lo ? [[0.75, 2.4], [0.72, 2.64]] : [[0.78, 2.4], [0.72, 2.5], [0.72, 2.64]], g.lo ? 20 : 18, x, 0);
  }
  if (!g.lo) { g.set(GALV); g.tube([3.5, 0.8, 0.5], [4.3, 0.8, 0.5], 0.12); g.tube([4.3, 0.85, 0.5], [4.3, 0, 0.5], 0.12); g.tube([3.5, 0.8, -0.3], [4.3, 0.8, -0.3], 0.12); g.tube([4.3, 0.85, -0.3], [4.3, 0, -0.3], 0.12); }
}
function coolingTower(g: Geo) {
  g.aoFn = groundAO(1.5);
  g.set(A(L.galv, 0xffffff, { metal: 0.3 })); g.bevel(-2, 0, -2, 2, 3.4, 2, 0.06, SKIP.ny);
  g.set({ l: L.louver, c: 0xa0a0a0, m: MODE.mapA });
  for (let i = 0; i < 4; i++) { g.push(0, 0, 0, (i * Math.PI) / 2); g.rect(-1.8, 0.4, 1.8, 2.2, 2.005); g.pop(); }
  g.set(A(L.galv, 0xd8d8d8, { metal: 0.3 })); g.lathe([[1.7, 3.4], [1.45, 3.8], [1.45, 4.4], [1.35, 4.4], [1.35, 4.1]], 24);
  g.set({ l: L.fan, m: MODE.mapA }); g.disc(0, 4.15, 0, 1.38, 24);
  if (!g.lo) { g.set(STEEL); for (const x of [-0.25, 0.25]) g.bar([x, 0, 2.15], [x, 4.2, 2.15], 0.04); for (let y = 0.3; y < 4.2; y += 0.35) g.bar([-0.25, y, 2.15], [0.25, y, 2.15], 0.03); }
}
function duct(g: Geo) {
  // 4 m run along x
  g.set(GALV); g.box(-2, 0.4, -0.4, 2, 1.0, 0.4, 3);
  if (g.lo) return;
  g.set(F(L.galv, 0x8a8e90, { metal: 0.6 }));
  for (const x of [-1.98, -0.66, 0.66]) g.box(x - 0.03, 0.37, -0.43, x + 0.03, 1.03, 0.43, 3);
  g.set(STEEL); for (const x of [-1.3, 1.3]) { g.box(x - 0.04, 0.32, -0.5, x + 0.04, 0.4, 0.5); for (const z of [-0.45, 0.45]) g.cbox(x, 0, z, 0.06, 0.35, 0.06, 12); }
}
function ductEnd(g: Geo) {
  g.set(GALV); g.box(0, 0, -0.4, 0.7, 1.0, 0.4, SKIP.ny | 2); g.box(-0.05, 0, -0.48, 0.78, 0.2, 0.48, SKIP.ny);
}
function vent(g: Geo) {
  g.set(GALV);
  g.lathe([[0.35, 0], [0.3, 0.15], [0.18, 0.25], [0.18, 0.8], [0.42, 0.85], [0.42, 0.95], [0.3, 1.1], [0, 1.18]], 12, 0, 0, false);
}
function stack(g: Geo) {
  // exhaust stack
  g.set(A(L.galv, 0xffffff, { metal: 0.5 }));
  g.lathe([[0.5, 0], [0.5, 0.6], [0.3, 0.7], [0.3, 4.5], [0.34, 4.5], [0.34, 4.6], [0.26, 4.6]], 14, 0, 0, false);
  if (!g.lo) { g.set(STEEL); for (let i = 0; i < 3; i++) { const t = i * 2.094; g.bar([Math.cos(t) * 0.3, 3.2, Math.sin(t) * 0.3], [Math.cos(t) * 1.8, 0, Math.sin(t) * 1.8], 0.02); } }
}
function chimney(g: Geo) {
  g.set(F(L.brick)); g.box(-0.4, -2, -0.3, 0.4, 1.6, 0.3, SKIP.ny);
  g.set(F(L.concrete, 0x8a8680)); g.bevel(-0.46, 1.6, -0.36, 0.46, 1.72, 0.36, 0.02);
  if (!g.lo) { g.set(F(L.clay)); g.cyl(-0.17, 0, 0.11, 1.72, 2.05, 8); g.cyl(0.17, 0, 0.11, 1.72, 1.98, 8); }
}
function waterTank(g: Geo) {
  // redwood tank on a steel stand
  const y = 3.2, r = 2.1, h = 3.8;
  g.set(F(L.iron, 0x4a4440, { metal: 0.5 }));
  const legs = [[-1.4, -1.4], [1.4, -1.4], [1.4, 1.4], [-1.4, 1.4]];
  legs.forEach(([x, z], i) => {
    g.cbox(x, 0, z, 0.2, y, 0.2, 12);
    const [x2, z2] = legs[(i + 1) % 4];
    g.bar([x, 0.3, z], [x2, y - 0.3, z2], 0.06); if (!g.lo) g.bar([x2, 0.3, z2], [x, y - 0.3, z], 0.06);
    g.bar([x, 1.6, z], [x2, 1.6, z2], 0.1);
  });
  g.set(F(L.staves, 0xb0a8a0)); g.box(-2.3, y - 0.25, -2.3, 2.3, y, 2.3);
  g.cyl(0, 0, 0.18, 0, y, 8, false);
  g.set(F(L.staves));
  g.lathe(g.lo ? [[r, y], [r * 0.93, y + h]] : [[r, y], [r * 0.985, y + 1], [r * 0.93, y + h]], 28);
  g.set(F(L.iron, 0x3a3634, { metal: 0.6 }));
  if (!g.lo) for (let i = 0; i < 9; i++) { const t = Math.pow(i / 9, 1.4) * 0.95 + 0.04, rr = r * (1 - 0.07 * t) + 0.02; g.cyl(0, 0, rr, y + h * t, y + h * t + 0.05, 28, false); }
  g.set(F(L.shingle, 0x5a5652));
  g.lathe([[r * 0.9, y + h], [r * 1.04, y + h - 0.05], [r * 1.04, y + h + 0.03], [0.15, y + h + 1.5], [0, y + h + 1.55]], 28, 0, 0, false);
  if (!g.lo) {
    g.set(STEEL); g.lathe([[0.12, y + h + 1.45], [0.16, y + h + 1.6], [0, y + h + 2.0]], 8);
    for (const x of [-0.22, 0.22]) g.bar([x, y, r + 0.12], [x, y + h + 0.2, r * 0.93 + 0.2], 0.04);
    for (let k = 0.3; k < h; k += 0.35) { const z = r + 0.12 + (r * -0.07 + 0.08) * (k / h); g.bar([-0.22, y + k, z], [0.22, y + k, z], 0.03); }
  }
}
function mast(g: Geo) {
  // lattice mast 12 m
  const H = 12, n = g.lo ? 3 : 8;
  const P = (i: number, k: number): V3 => { const t = k / n, r = 0.9 - 0.65 * t, a = i * 2.0944; return [Math.cos(a) * r, t * H, Math.sin(a) * r]; };
  for (let k = 0; k < n; k++) {
    g.set(F(L.paint, k % 2 ? 0xc8c4bc : 0xa8402c, { metal: 0.2 }));
    for (let i = 0; i < 3; i++) {
      g.bar(P(i, k), P(i, k + 1), 0.09);
      g.bar(P(i, k + 1), P(i + 1, k + 1), 0.05);
      if (!g.lo) g.bar(P(i, k), P(i + 1, k + 1), 0.04);
    }
  }
  g.set(F(L.paint, 0xc4c4c0));
  for (let i = 0; i < 3; i++) { g.push(0, H - 2.2, 0, i * 2.0944); g.bevel(-0.16, 0, 0.55, 0.16, 1.5, 0.7, 0.03); g.pop(); }
  g.set(STEEL); g.bar([0, H, 0], [0, H + 3, 0], 0.06);
  g.set({ l: L.paint, m: MODE.beacon }); g.cbox(0, H + 3, 0, 0.3, 0.35, 0.3);
}
function antenna(g: Geo) {
  // whip / yagi on a pole
  g.set(GALV); g.bar([0, 0, 0], [0, 4, 0], 0.06);
  g.bar([-1, 3.6, 0], [1, 3.6, 0], 0.04);
  if (!g.lo) {
    for (let i = 0; i < 7; i++) { const x = -0.9 + i * 0.3, l = 0.6 - i * 0.05; g.bar([x, 3.6, -l], [x, 3.6, l], 0.02); }
    g.bar([-0.6, 2.8, 0], [0.6, 2.8, 0], 0.03); g.bar([0.6, 2.4, 0], [0.6, 3.3, 0], 0.03); g.bar([-0.6, 2.4, 0], [-0.6, 3.3, 0], 0.03);
  }
  for (let i = 0; i < 3; i++) { const t = i * 2.094; g.bar([0, 1, 0], [Math.cos(t) * 0.8, 0, Math.sin(t) * 0.8], 0.04); }
}
function cellSite(g: Geo) {
  g.set(STEEL); g.box(-1.2, 0, -0.6, 1.2, 0.15, 0.6, SKIP.ny);
  for (const x of [-1, 0, 1]) { g.bar([x, 0, 0], [x, 3.2, 0], 0.08); g.bar([x, 1.5, 0], [x, 0.1, -0.6], 0.05); }
  g.set(F(L.paint, 0xc0c0bc));
  for (const x of [-1, 0, 1]) g.bevel(x - 0.18, 1.6, 0.08, x + 0.18, 3.3, 0.24, 0.03);
  g.set(F(L.galv, 0x9a9c9c, { metal: 0.3 })); g.box(-0.9, 0.15, -0.55, -0.2, 1.2, -0.1, SKIP.ny);
}
function dish(g: Geo) {
  g.set(STEEL); g.bar([0, 0, 0], [0, 1.1, 0], 0.08); g.box(-0.4, 0, -0.4, 0.4, 0.1, 0.4, SKIP.ny);
  g.push(0, 1.2, 0, 0, 1.0);
  g.set(F(L.paint, 0xc8c8c4));
  g.lathe([[0, -0.02], [0.35, 0.04], [0.65, 0.2], [0.66, 0.23], [0.35, 0.08], [0, 0.02]], 16);
  if (!g.lo) { g.set(STEEL); g.bar([0, 0.2, 0.6], [0, 0.6, 0.05], 0.03); g.cbox(0, 0.55, 0.03, 0.08, 0.12, 0.08); }
  g.pop();
}
function skylight(g: Geo) {
  g.set(F(L.galv, 0x7a7c7c, { metal: 0.4 })); g.box(-1, 0, -0.7, 1, 0.3, 0.7, 12);
  g.set({ l: L.galv, c: 0x8090a0, m: MODE.glass });
  g.quad([-1, 0.3, 0.7], [1, 0.3, 0.7], [0.8, 0.6, 0.5], [-0.8, 0.6, 0.5]); g.quad([1, 0.3, -0.7], [-1, 0.3, -0.7], [-0.8, 0.6, -0.5], [0.8, 0.6, -0.5]);
  g.quad([1, 0.3, 0.7], [1, 0.3, -0.7], [0.8, 0.6, -0.5], [0.8, 0.6, 0.5]); g.quad([-1, 0.3, -0.7], [-1, 0.3, 0.7], [-0.8, 0.6, 0.5], [-0.8, 0.6, -0.5]);
  g.top(-0.8, -0.5, 0.8, 0.5, 0.6);
}
function solar(g: Geo) {
  // row of four tilted panels
  g.push(0, 0.55, 0, 0, 0.3);
  g.set(GALV); g.box(-2.1, -0.05, -0.85, 2.1, 0, 0.85, 4);
  g.set({ l: L.solar, m: MODE.map });
  for (let i = 0; i < 4; i++) g.top(-2.08 + i * 1.045, -0.83, -1.06 + i * 1.045, 0.83, 0.005);
  g.pop();
  g.set(STEEL); for (const x of [-1.8, 1.8]) { g.bar([x, 0, -0.7], [x, 0.75, -0.7], 0.05); g.bar([x, 0, 0.7], [x, 0.32, 0.7], 0.05); }
}
function bulkhead(g: Geo) {
  // stair penthouse
  g.aoFn = groundAO(1);
  g.set(WALL()); g.box(-1.4, 0, -1.8, 1.4, 2.7, 1.8, 12);
  g.set(A(L.concrete)); g.bevel(-1.5, 2.7, -1.9, 1.5, 2.9, 1.9, 0.03);
  g.set(F(L.galv, 0x5a4a44, { metal: 0.3 })); g.rect(-0.5, 0, 0.5, 2.1, 1.81);
  if (!g.lo) { g.set(STEEL); g.box(-0.58, 2.1, 1.8, 0.58, 2.18, 1.86, BACK); g.box(-0.58, 0, 1.8, -0.5, 2.1, 1.86, BACK); g.box(0.5, 0, 1.8, 0.58, 2.1, 1.86, BACK); g.set({ l: L.paint, c: 0xffd8a0, m: MODE.lamp }); g.box(-0.1, 2.3, 1.8, 0.1, 2.45, 1.92, BACK); }
}
function screen(g: Geo) {
  // 4 m louvred equipment screen
  g.set({ l: L.louver, m: MODE.tintA, metal: 0.4 });
  g.box(-2, 0.2, -0.06, 2, 3, 0.06, 3 | 12);
  g.set(A(L.galv, 0xc0c0c0, { metal: 0.5 })); g.box(-2, 3, -0.1, 2, 3.12, 0.1, 3); g.cbox(-1.95, 0, 0, 0.12, 3, 0.18, 12);
}
function deck(g: Geo) {
  // roof terrace 5 x 4 with planters and a pergola
  g.set(F(L.staves, 0xd0c0b0)); g.box(-2.5, 0, -2, 2.5, 0.15, 2, SKIP.ny);
  g.set(F(L.staves, 0xa89888));
  for (const [x, z] of [[-2.3, -1.8], [0.3, -1.8], [-2.3, 0.6], [0.3, 0.6]]) g.cbox(x, 0.15, z, 0.14, 2.4, 0.14, 12);
  g.box(-2.5, 2.5, -1.86, 0.5, 2.7, -1.74); g.box(-2.5, 2.5, 0.54, 0.5, 2.7, 0.66);
  for (let i = 0; i < (g.lo ? 3 : 8); i++) { const x = -2.4 + i * (g.lo ? 1.4 : 0.4); g.box(x - 0.04, 2.7, -2.1, x + 0.04, 2.85, 0.9); }
  g.set(F(L.concrete, 0x6e6a64)); g.box(1.9, 0.15, -1.9, 2.45, 0.65, 1.9, SKIP.ny);
  g.set(F(L.foliage));
  for (let i = 0; i < 5; i++) g.lathe([[0.25, 0.6], [0.42, 0.9], [0.3, 1.25 + (i % 2) * 0.2], [0, 1.4 + (i % 2) * 0.2]], 7, 2.17, -1.5 + i * 0.75);
  if (!g.lo) { g.set(F(L.canvas, 0xb8b0a0)); g.bevel(-1.9, 0.15, -1.5, -0.1, 0.6, -0.8, 0.05); g.bevel(-1.9, 0.6, -1.5, -0.1, 0.95, -1.3, 0.05); g.set(F(L.staves)); g.box(-1.4, 0.15, -0.4, -0.6, 0.5, 0.2, SKIP.ny); }
}
function louverPanel(g: Geo) {
  // 3 x 1.6 louvred panel dressing a plain penthouse wall
  g.set({ l: L.louver, m: MODE.tintA, metal: 0.4 }); g.box(-1.5, 0, 0, 1.5, 1.6, 0.08, BACK);
  g.set(A(L.galv, 0xb0b0b0, { metal: 0.5 }));
  g.box(-1.58, 1.6, 0, 1.58, 1.7, 0.14, BACK); g.box(-1.58, -0.1, 0, 1.58, 0, 0.14, BACK);
  g.box(-1.58, 0, 0, -1.5, 1.6, 0.12, BACK | 12); g.box(1.5, 0, 0, 1.58, 1.6, 0.12, BACK | 12);
}
function capSlab(g: Geo) { g.set(A(L.concrete)); g.box(-1, -0.15, -1, 1, 0.12, 1); }
function walkway(g: Geo) { g.set(F(L.concrete, 0x8e8a84)); g.box(-2, 0, -0.45, 2, 0.05, 0.45, SKIP.ny); }
function pipeRun(g: Geo) {
  g.set(GALV); g.tube([-2, 0.45, -0.15], [2, 0.45, -0.15], 0.1); g.set(F(L.paint, 0x8a7a50)); g.tube([-2, 0.4, 0.15], [2, 0.4, 0.15], 0.07);
  g.set(STEEL); for (const x of [-1.5, 1.5]) g.box(x - 0.05, 0, -0.3, x + 0.05, 0.35, 0.3, SKIP.ny);
}
function condenserBank(g: Geo) {
  for (let i = 0; i < 4; i++) { g.push(-2.1 + i * 1.4, 0, 0); condenser(g); g.pop(); }
}

type Def = [string, (g: Geo) => void, V3, number, number, number, SurfaceKind, number, string?];
// name, build, size, range, near, hold, surface, cap, flags (w wall, n no shadow)
const DEFS: Def[] = [
  ['corniceClassic', corniceClassic, [3, 1.3, 0.78], 1, 90, 22, 'concrete', 3000, 'w'],
  ['corniceVictorian', corniceVictorian, [2.4, 1.45, 0.67], 1, 80, 14, 'wood', 3000, 'w'],
  ['corniceBrick', corniceBrick, [3, 1.2, 0.42], 1, 80, 20, 'brick', 2500, 'w'],
  ['corniceSimple', corniceSimple, [4, 0.62, 0.36], 0.9, 80, 18, 'concrete', 3000, 'w'],
  ['eaveTile', eaveTile, [3, 0.66, 0.62], 0.9, 70, 12, 'concrete', 2000, 'w'],
  ['eavePagoda', eavePagoda, [3, 1.0, 1.0], 1, 90, 12, 'concrete', 1500, 'w'],
  ['parapet', parapet, [4, 0.92, 0.3], 1, 90, 20, 'concrete', 8000],
  ['parapetMetal', parapetMetal, [4, 1.18, 0.4], 1.2, 100, 25, 'metal', 5000],
  ['pediment', pediment, [3.2, 1.5, 0.5], 0.9, 80, 14, 'wood', 600, 'w'],
  ['belt', belt, [4, 0.4, 0.24], 0.7, 70, 0, 'concrete', 4000, 'w'],
  ['pilaster', pilaster, [0.6, 3.5, 0.3], 0.6, 60, 0, 'concrete', 3000, 'w'],
  ['sill', sill, [1.4, 0.2, 0.18], 0.4, 50, 0, 'concrete', 6000, 'wn'],
  ['hood', hood, [1.5, 0.6, 0.26], 0.45, 60, 8, 'wood', 2500, 'w'],
  ['downpipe', downpipe, [0.15, 4, 0.2], 0.4, 50, 6, 'metal', 2500, 'wn'],
  ['bayAngled', bay(BAY_ANGLED, true), [3.2, 3.4, 0.8], 0.9, 80, 30, 'wood', 2500, 'w'],
  ['bayAngledCap', bayCap(BAY_ANGLED, true), [3.2, 0.6, 0.8], 0.9, 80, 30, 'wood', 1200, 'w'],
  ['bayAngledFoot', bayFoot(BAY_ANGLED, true), [3.2, 1, 0.8], 0.7, 80, 30, 'wood', 1200, 'w'],
  ['bayRound', bay(BAY_ROUND, true), [3.2, 3.4, 0.95], 0.9, 80, 30, 'wood', 1200, 'w'],
  ['bayRoundCap', bayCap(BAY_ROUND, true), [3.2, 0.6, 0.95], 0.9, 80, 30, 'wood', 600, 'w'],
  ['bayRoundFoot', bayFoot(BAY_ROUND, true), [3.2, 1, 0.95], 0.7, 80, 30, 'wood', 600, 'w'],
  ['baySquare', bay(BAY_SQUARE, false), [3, 3.4, 0.7], 0.9, 70, 30, 'concrete', 2500, 'w'],
  ['baySquareCap', bayCap(BAY_SQUARE, false), [3, 0.3, 0.7], 0.9, 0, 30, 'concrete', 1200, 'w'],
  ['baySquareFoot', bayFoot(BAY_SQUARE, false), [3, 0.45, 0.7], 0.7, 0, 30, 'concrete', 1200, 'w'],
  ['fireEscape', fireEscape, [4.8, 3.4, 1.3], 0.8, 70, 12, 'metal', 1500, 'w'],
  ['fireEscapeAlt', fireEscapeAlt, [4.8, 3.4, 1.3], 0.8, 70, 12, 'metal', 1500, 'w'],
  ['fireEscapeTop', fireEscapeTop, [4.8, 3.4, 1.3], 0.8, 70, 12, 'metal', 500, 'w'],
  ['dropLadder', dropLadder, [0.5, 3.8, 0.9], 0.5, 60, 6, 'metal', 500, 'w'],
  ['balconyIron', balconyIron, [2.6, 1, 0.95], 0.7, 60, 12, 'metal', 1500, 'w'],
  ['juliet', juliet, [1.6, 0.85, 0.3], 0.4, 50, 6, 'metal', 2000, 'wn'],
  ['balconyModern', balconyModern, [3.2, 1.05, 1.45], 0.8, 70, 16, 'glass', 2500, 'w'],
  ['balconyChina', balconyChina, [3, 1.05, 1.0], 0.8, 70, 12, 'wood', 1500, 'w'],
  ['lantern', lantern, [0.6, 1, 0.6], 0.5, 60, 2, 'wood', 800, 'n'],
  ['roofRail', roofRail, [3, 1.07, 0.05], 0.6, 70, 6, 'metal', 3000, 'n'],
  ['balustrade', balustrade, [3, 0.95, 0.4], 0.8, 70, 12, 'concrete', 1500],
  ['acWindow', acWindow, [0.66, 0.42, 0.4], 0.45, 55, 3, 'metal', 2000, 'w'],
  ['acSplit', acSplit, [0.8, 0.52, 0.36], 0.45, 55, 3, 'metal', 1500, 'w'],
  ['awning', awning, [5, 1, 1.4], 0.7, 70, 4, 'wood', 1200, 'w'],
  ['awningDome', awningDome, [5, 1.15, 1.25], 0.7, 70, 4, 'wood', 600, 'w'],
  ['canopy', canopy, [5, 1.3, 1.8], 0.7, 70, 10, 'metal', 800, 'w'],
  ['marquee', marquee, [3, 3.9, 3.2], 0.7, 70, 8, 'wood', 150, 'w'],
  ['bladeTall', (g) => blade(g, 3.6, 0.95), [0.2, 3.6, 1.3], 0.8, 70, 6, 'metal', 400],
  ['bladeSmall', (g) => blade(g, 1.3, 0.7), [0.2, 1.3, 1.05], 0.55, 60, 4, 'metal', 800],
  ['fascia', fascia, [4, 1, 0.15], 0.6, 0, 6, 'metal', 1000, 'wn'],
  ['hvac', hvac, [3.2, 1.7, 1.7], 1, 90, 14, 'metal', 1500],
  ['condenser', condenser, [1, 1, 1], 0.6, 60, 6, 'metal', 2000],
  ['chiller', chiller, [7, 2.6, 2.4], 1.2, 120, 25, 'metal', 600],
  ['coolingTower', coolingTower, [4, 4.4, 4], 1.2, 120, 25, 'metal', 400],
  ['duct', duct, [4, 1, 0.8], 0.7, 70, 8, 'metal', 2000],
  ['ductEnd', ductEnd, [0.7, 1, 0.8], 0.7, 0, 8, 'metal', 1000],
  ['vent', vent, [0.8, 1.2, 0.8], 0.5, 60, 5, 'metal', 2500],
  ['stack', stack, [1, 4.6, 1], 0.9, 80, 10, 'metal', 500],
  ['chimney', chimney, [0.9, 2, 0.7], 0.7, 70, 10, 'brick', 1200],
  ['waterTank', waterTank, [4.6, 8.5, 4.6], 1.3, 130, 25, 'wood', 300],
  ['mast', mast, [1.8, 15, 1.8], 1.3, 130, 18, 'metal', 250],
  ['antenna', antenna, [2, 4, 1.6], 0.6, 70, 4, 'metal', 800, 'n'],
  ['cellSite', cellSite, [2.4, 3.3, 1.2], 0.8, 80, 10, 'metal', 500],
  ['dish', dish, [1.3, 1.8, 1.3], 0.6, 70, 5, 'metal', 800],
  ['skylight', skylight, [2, 0.6, 1.4], 0.6, 0, 8, 'glass', 1500],
  ['solar', solar, [4.2, 0.8, 1.7], 0.8, 80, 6, 'glass', 2000],
  ['bulkhead', bulkhead, [3, 2.9, 3.8], 1, 90, 0, 'concrete', 800],
  ['screen', screen, [4, 3.1, 0.2], 1, 0, 12, 'metal', 2000],
  ['deck', deck, [5, 2.8, 4], 0.8, 80, 12, 'wood', 400],
  ['louverPanel', louverPanel, [3.2, 1.8, 0.14], 0.9, 0, 10, 'metal', 2000, 'n'],
  ['capSlab', capSlab, [2, 0.27, 2], 1, 0, 0, 'concrete', 1500, 'n'],
  ['walkway', walkway, [4, 0.05, 0.9], 0.7, 0, 0, 'concrete', 2000, 'n'],
  ['pipeRun', pipeRun, [4, 0.55, 0.6], 0.6, 60, 8, 'metal', 2000, 'n'],
  ['condenserBank', condenserBank, [5.4, 1, 1], 0.9, 60, 10, 'metal', 1000],
];

export const KINDS: Kind[] = DEFS.map(([name, build, size, range, near, hold, surface, cap, f = '']) => ({
  name, build, size, range, near, hold, surface, cap, wall: f.includes('w'), shadow: !f.includes('n'),
}));
export const K: Record<string, number> = Object.fromEntries(KINDS.map((k, i) => [k.name, i]));

export function buildKind(k: Kind, lo: boolean) {
  const g = new Geo(lo);
  k.build(g);
  return g.build();
}
