import * as THREE from 'three';
import { Geo, Glow, Kind } from '../geo';
import type { VehicleModel } from './vehicles';

type V = [number, number, number];

/** Lofted hull, bow toward -Z, waterline at y=0. */
function hull(g: Geo, L: number, B: number, free: number, draft: number, sheer: number, paint: (j: number) => void, x0 = 0, transom = 0.8) {
  const N = g.lo ? 8 : 20;
  const sec: [number, number][] = [[0, -1], [0.55, -0.8], [0.85, -0.35], [0.95, 0], [0.97, 0.12], [1, 0.75], [1.01, 0.82], [1.02, 1]];
  const G: V[][] = [];
  for (let i = 0; i <= N; i++) {
    const t = i / N, z = (t - 0.5) * L;
    const w = (t < 0.45 ? Math.sin((t / 0.45) * Math.PI * 0.5) ** 0.75 : 1 - (1 - transom) * ((t - 0.45) / 0.55) ** 2) * B / 2;
    const top = free + sheer * (1 - t) ** 2, bot = draft * Math.min(1, 0.25 + t * 3) * (t > 0.8 ? 1 - (t - 0.8) * 2.5 : 1);
    G.push(sec.map(([sx, sy]) => [x0 + Math.max(0.01, sx * w), sy < 0 ? sy * bot : sy * top, z + (sy < 0 ? (1 - t) ** 6 * -sy * L * 0.06 : 0)] as V));
  }
  const deck: V[][] = G.map((r) => [r[7], [x0, r[7][1] + 0.05, r[7][2]]] as V[]);
  const build = (flip: boolean) => {
    g.grid(G, { flip, crease: 0.6, pick: (_i, j) => paint(j) });
    g.pbr('planks', 0xc0b0a0, 2, { fb: 0x9a8a78 }).grid(deck, { flip, crease: 0 });
    const r = G[N]; paint(5);
    g.grid([r, r.map((p) => [x0, p[1], p[2]] as V)], { flip: !flip, crease: 0 });
  };
  build(true);
  g.push(2 * x0, 0, 0, 0, 0, 0, [-1, 1, 1]); build(true); g.pop();
}
const hullPaint = (g: Geo, top: number, stripe: number) => (j: number) => {
  if (j < 3) g.mat(0x5a2420, 0.7); else if (j === 3 || j === 5) g.mat(stripe, 0.35); else g.mat(top, 0.3, 0.1);
};
function cabin(g: Geo, x: number, y: number, z: number, w: number, h: number, d: number, rake = 0.4, col = 0xdcdcd8) {
  g.mat(col, 0.35, 0.1).extrude([[z - d / 2, y], [z + d / 2, y], [z + d / 2, y + h], [z - d / 2 + rake, y + h]], w, 0.08, x);
  const n = Math.max(1, Math.floor((d - rake - 0.4) / 1.3));
  for (let i = 0; i < n; i++) for (const s of [-1, 1]) {
    const zz = z - d / 2 + rake + 0.2 + ((i + 0.5) * (d - rake - 0.4)) / n;
    g.glass().panel(x + s * (w / 2 + 0.01), y + h * 0.62, zz, ((d - rake - 0.4) / n) * 0.85, h * 0.42, (s * Math.PI) / 2);
  }
  const y0 = y + h * 0.42, y1 = y + h * 0.85, z0 = z - d / 2 + rake * 0.42 - 0.02, z1 = z - d / 2 + rake * 0.85 - 0.02;
  g.glass().quad([x + w * 0.45, y0, z0], [x - w * 0.45, y0, z0], [x - w * 0.45, y1, z1], [x + w * 0.45, y1, z1]);
  g.glass().panel(x, y + h * 0.62, z + d / 2 + 0.01, w * 0.8, h * 0.4, 0);
}
function rail(g: Geo, pts: V[], h = 1) {
  if (g.lo) return;
  g.pbr('steel', 0xbbbbbb, 1, { fb: 0xaaaaaa });
  g.tube(pts.map((p) => [p[0], p[1] + h, p[2]] as V), 0.025, 4);
  for (const p of pts) g.rod(p, [p[0], p[1] + h, p[2]], 0.02, 4);
}
function sail(g: Geo, a: V, b: V, c: V, belly: number, col: number) {
  const n = g.lo ? 3 : 8, G: V[][] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, row: V[] = [];
    const L = a.map((v, k) => v + (c[k] - v) * t), R = b.map((v, k) => v + (c[k] - v) * t);
    for (let j = 0; j <= n; j++) { const s = j / n; row.push([L[0] + (R[0] - L[0]) * s + Math.sin(s * Math.PI) * belly * (1 - t), L[1] + (R[1] - L[1]) * s, L[2] + (R[2] - L[2]) * s]); }
    G.push(row);
  }
  g.pbr('cloth', col, 3, { fb: col, k: Kind.Plain });
  g.grid(G, { crease: 0 }); g.grid(G, { flip: true, crease: 0 });
}

function sailboat(g: Geo) {
  hull(g, 11, 3.5, 1.1, 0.7, 0.35, hullPaint(g, 0xe2e2de, 0x1d3550));
  g.mat(0x333333, 0.6).box(0, -2.2, 0, 0.15, 1.7, 1.4);
  cabin(g, 0, 1.1, 0.3, 2.0, 0.6, 4, 0.8);
  g.pbr('steel', 0xcccccc).cyl(0, 1.2, -1.2, 0.1, 0.06, 14, 8);
  g.rod([0, 2.6, -1.2], [0.5, 2.6, 3.6], 0.07);
  sail(g, [0, 2.7, -1.1], [0.5, 2.7, 3.5], [0, 14.8, -1.1], 0.45, 0xe8e4da);
  sail(g, [0, 1.6, -5.2], [0.9, 2.0, -1.4], [0, 13, -1.4], 0.5, 0xd8d4cc);
  if (!g.lo) { g.mat(0x777777, 0.4, 1); g.rod([0, 15, -1.2], [0, 1.4, -5.4], 0.012, 3); g.rod([0, 15, -1.2], [0, 1.2, 5.3], 0.012, 3); for (const s of [-1, 1]) g.rod([0, 12, -1.2], [s * 1.6, 1.2, -0.8], 0.012, 3); }
}
function motorboat(g: Geo) {
  hull(g, 9, 3.1, 1.1, 0.6, 0.4, (j) => (j === 4 ? g.paint(0xffffff, 0.3, 0.1) : hullPaint(g, 0xe0e0dc, 0x222222)(j)), 0, 0.9);
  cabin(g, 0, 1.15, -0.3, 2.3, 1.2, 3.2, 1.0);
  g.mat(0xe0e0dc, 0.3).rbox(0, 2.35, 0.6, 2.4, 0.1, 3.6, 0.04);
  g.mirror(() => { g.pbr('steel', 0xbbbbbb).rod([1.1, 1.1, 2.2], [1.1, 2.35, 2.2], 0.03); rail(g, [[1.4, 1.15, -1], [1.1, 1.3, -2.8], [0.4, 1.45, -4]], 0.6); });
  g.dark().rbox(0, 0.2, 4.7, 0.6, 1.0, 0.6, 0.1);
}
function fishing(g: Geo) {
  hull(g, 14, 4.6, 1.5, 1.2, 0.9, (j) => (j === 4 ? g.paint(0xffffff, 0.4, 0.1) : hullPaint(g, 0xd8d6d0, 0x1a1a1a)(j)), 0, 0.85);
  cabin(g, 0, 1.6, -2.2, 2.8, 2.3, 3.2, 0.3);
  g.pbr('paintmetal', 0xcccccc).cyl(0, 1.5, 0.5, 0.12, 0.08, 8, 8);
  g.rod([0, 4, 0.5], [0, 6.5, 6], 0.07);
  g.mirror(() => g.rod([0.2, 7, 0.5], [4, 9, 1.5], 0.05));
  g.pbr('wornmetal', 0x556655).rbox(0, 1.5, 3.5, 2, 1, 1.4, 0.1);
  g.glow(0xffffff, Glow.Lamp).ball(0, 9.6, 0.5, 0.15, 8);
}
function ferry(g: Geo) {
  const L = 40;
  for (const x of [-4.2, 4.2]) hull(g, L, 2.6, 2.2, 1.4, 0.6, hullPaint(g, 0x1d3f6e, 0xd8d8d8), x, 0.9);
  g.mat(0xdcdcd8, 0.35, 0.1).extrude([[-17, 1.8], [19, 1.8], [19.5, 2.8], [-18.5, 2.8]], 11, 0.15);
  cabin(g, 0, 2.8, 1, 10, 2.8, 28, 2.5);
  g.mat(0xdcdcd8, 0.35).rbox(0, 5.6, 2, 10.6, 0.3, 29, 0.1);
  cabin(g, 0, 5.9, 0, 8.4, 2.6, 18, 2);
  g.mat(0xdcdcd8, 0.35).rbox(0, 8.5, 0.5, 9, 0.3, 18, 0.1);
  cabin(g, 0, 8.8, -5, 5, 2.2, 4.5, 0.8);
  g.pbr('steel', 0xcccccc).cyl(0, 11, -4.5, 0.15, 0.1, 4, 8);
  g.a = [0, -4.5, 2, 0]; g.mat(0x222222, 0.5).box(0, 13.5, -4.5, 2.4, 0.25, 0.3); g.a = [0, 0, 0, 0];
  for (const s of [-1, 1]) {
    g.tex('ferry', 0xffffff, 0.4).panel(s * 5.02, 3.45, 2, 9, 1.0, (s * Math.PI) / 2);
    g.mat(0x1d3f6e, 0.4).box(s * 5.01, 5.3, 2.2, 0.04, 0.35, 25);
    rail(g, Array.from({ length: 8 }, (_, i) => [s * 5.1, 5.9, 9.5 + i] as V));
    g.mat(0xc85a1a, 0.5); for (let i = 0; i < 4; i++) { g.push(s * 3.5, 9.2, 2 + i * 1.8, 0, 0, Math.PI / 2); g.lathe(0, -0.6, 0, [[0, 0], [0.4, 0.05], [0.4, 1.15], [0, 1.2]], 10); g.pop(); }
  }
  g.glow(0xfff0d0, Glow.Cabin); for (const s of [-1, 1]) g.box(s * 5.03, 5.05, 2, 0.02, 0.08, 24);
}

export function buildBoats(): Record<string, VehicleModel> {
  const mk = (id: string, fn: (g: Geo) => void, o: Partial<VehicleModel>): VehicleModel => {
    const a = new Geo(false), b = new Geo(true); fn(a); fn(b);
    return { id, kind: 'boat', hi: a.build(), lo: b.build(), len: 10, wid: 3, hgt: 3, mass: 4000, hp: 150, colors: [0xffffff], weight: 1, speed: 1, wheelR: 1, engine: 3, park: false, ...o };
  };
  return {
    sailboat: mk('sailboat', sailboat, { len: 11, wid: 3.5, hgt: 3, mass: 5000, speed: 4 }),
    motorboat: mk('motorboat', motorboat, { len: 9, wid: 3.1, hgt: 2.6, mass: 3500, speed: 11, colors: [0x1d3550, 0xd8d8d4, 0x6a1c1c, 0x2a2c30] }),
    fishing: mk('fishing', fishing, { len: 14, wid: 4.6, hgt: 4, mass: 15000, hp: 250, speed: 5, colors: [0x2c4a3a, 0x7a2a20, 0x24406a] }),
    ferry: mk('ferry', ferry, { kind: 'ferry', len: 40, wid: 11, hgt: 9, mass: 120000, hp: 1500, speed: 13, engine: 14 }),
  };
}

export function birdGeo(gull: boolean) {
  const g = new Geo(false), s = gull ? 0.7 : 0.33;
  const body = gull ? 0xe6e6e2 : 0x6c6e74, wing = gull ? 0x9a9ea4 : 0x7a7c84;
  g.push(0, 0, 0, 0, Math.PI / 2, 0);
  g.mat(body, 0.8).lathe(0, -0.45 * s, 0, [[0, 0], [0.07 * s, 0.12 * s], [0.13 * s, 0.4 * s], [0.11 * s, 0.65 * s], [0.05 * s, 0.85 * s], [0, 0.95 * s]], 8, Math.PI * 2, true);
  g.pop();
  g.mat(gull ? 0xd8b040 : 0x333333, 0.6).push(0, 0, -0.44 * s, 0, -Math.PI / 2).cyl(0, 0, 0, 0.025 * s, 0, 0.12 * s, 5); g.pop();
  g.mirror(() => {
    const st = [[0.08, -0.15, 0.18], [0.45, -0.2, 0.16], [0.75, -0.08, 0.14], [1.0, 0.12, 0.18]];
    for (let i = 0; i < 3; i++) {
      const [x0, a0, b0] = st[i], [x1, a1, b1] = st[i + 1];
      g.mat(i === 2 ? 0x2a2a2c : wing, 0.8);
      const P = (x: number, z: number): V => [x * s, 0.04 * s, z * s];
      const base = g.p.length / 3;
      g.quad(P(x0, b0), P(x1, b1), P(x1, a1), P(x0, a0)); g.quad(P(x1, b1), P(x0, b0), P(x0, a0), P(x1, a1));
      for (let v = base; v < g.p.length / 3; v++) { g.aux[v * 4 + 2] = 3; g.aux[v * 4 + 3] = 1; }
    }
  });
  g.mat(wing, 0.8).tri3([0, 0, 0.3 * s], [0.15 * s, 0, 0.62 * s], [-0.15 * s, 0, 0.62 * s], true);
  return g.build();
}
