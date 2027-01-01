import * as THREE from 'three';
import type { SurfaceKind } from '@/contracts';
import { Geo, Glow, Kind } from '../geo';
import type { PackModel } from '../assets';
import { Rng } from '../util';

type V = [number, number, number];

export interface PropModel {
  id: string;
  kind: string;
  hi: THREE.BufferGeometry; lo: THREE.BufferGeometry;
  /** Collision half extents and centre offset in model space. */
  half: THREE.Vector3; center: THREE.Vector3;
  mass: number; hp: number; surface: SurfaceKind;
  /** Impact power needed to knock it loose. 0 = loose. */
  anchor: number;
  brittle?: boolean;
  colors?: number[];
  fx?: 'hydrant' | 'sparks' | 'explode' | 'leaves' | 'paper' | 'trash';
  far?: number;
  /** Light position for night pools, model space. */
  light?: V;
}

const pm = (g: Geo, c: number, s = 1.2) => g.pbr('paintmetal', c, s, { fb: c });
const galv = (g: Geo) => g.pbr('steel', 0x9a9da0, 1, { fb: 0x80848a });
const conc = (g: Geo, c = 0xb0aca4) => g.pbr('concrete', c, 1.5, { fb: 0x8a867e });

function pole(g: Geo, h: number, r: number, c: number) {
  pm(g, c);
  g.lathe(0, 0, 0, [[r * 2.1, 0], [r * 2.1, 0.05], [r * 1.7, 0.08], [r * 1.5, 0.6], [r * 1.15, 0.75], [r, 0.8], [r * 0.62, h], [0, h + 0.04]], 14);
  if (!g.lo) { g.box(0, 0.9, r * 0.95, 0.08, 0.22, 0.03); for (let i = 0; i < 4; i++) g.cyl(Math.cos(i * 1.57 + 0.78) * r * 1.85, 0.05, Math.sin(i * 1.57 + 0.78) * r * 1.85, 0.02, 0.02, 0.05, 6); }
}

function signalHead(g: Geo, x: number, y: number, z: number) {
  pm(g, 0x2c3a30, 0.8).rbox(x, y, z, 0.34, 1.02, 0.24, 0.04, 2);
  g.mat(0x141414, 0.6).rbox(x, y - 0.12, z + 0.1, 0.6, 1.26, 0.025, 0.01, 1);
  if (!g.lo) { g.mat(0xb8a020, 0.5); g.box(x, y - 0.1, z + 0.085, 0.56, 0.03, 0.005); g.box(x, y + 1.09, z + 0.085, 0.56, 0.03, 0.005); g.box(x - 0.265, y - 0.1, z + 0.085, 0.03, 1.22, 0.005); g.box(x + 0.265, y - 0.1, z + 0.085, 0.03, 1.22, 0.005); }
  const L: [number, Glow][] = [[0xff2a14, Glow.Red], [0xffa21a, Glow.Amber], [0x2affb0, Glow.Green]];
  L.forEach(([c, gl], i) => {
    g.push(x, y + 0.84 - i * 0.33, z - 0.12, 0, -Math.PI / 2, 0);
    g.glow(c, gl).lathe(0, 0, 0, [[0.13, 0.005], [0.08, 0.02], [0, 0.025]], 16);
    if (!g.lo) { g.push(0, 0, 0, -Math.PI * 0.15); pm(g, 0x1c1c1c).lathe(0, 0, 0, [[0.155, 0], [0.16, 0.22], [0.15, 0.22], [0.145, 0]], 12, Math.PI * 1.3); g.pop(); }
    g.pop();
  });
}

function signPost(g: Geo, tex: string, w: number, h: number, y = 2.3, shape: 'rect' | 'oct' | 'diamond' = 'rect') {
  galv(g).box(0, 0, 0.03, 0.055, y + h * 0.4, 0.045);
  const pts: [number, number][] = shape === 'rect' ? [[-1, -1], [1, -1], [1, 1], [-1, 1]] : shape === 'diamond' ? [[0, -1], [1, 0], [0, 1], [-1, 0]]
    : Array.from({ length: 8 }, (_, i) => { const a = Math.PI / 8 + (i * Math.PI) / 4; return [Math.cos(a) * 0.98, Math.sin(a) * 0.98] as [number, number]; });
  const face = (front: boolean) => {
    const z = front ? -0.005 : 0.008, nz = front ? -1 : 1;
    const c = g.vert(0, y, z, 0, 0, nz, 0.5, 0.5);
    for (const [px, py] of pts) g.vert((px * w) / 2, y + (py * h) / 2, z, 0, 0, nz, 0.5 - px / 2, 0.5 + py / 2);
    for (let i = 0; i < pts.length; i++) { const a = c + 1 + i, b = c + 1 + ((i + 1) % pts.length); if (front) g.tri(c, b, a); else g.tri(c, a, b); }
  };
  g.tex(tex, 0xd8d8d8, 0.45); face(true);
  galv(g); face(false);
}

/** Irregular rock / chunk. */
export function chunk(g: Geo, seed: number, sx: number, sy: number, sz: number, detail = 1, jag = 0.3, boxy = 0) {
  const rng = new Rng(seed);
  const geo = new THREE.IcosahedronGeometry(1, detail);
  const P = geo.attributes.position;
  const off = [rng.range(0, 9), rng.range(0, 9), rng.range(0, 9)];
  const cuts = Array.from({ length: 5 }, () => ({ n: new THREE.Vector3(rng.sym(), rng.sym(), rng.sym()).normalize(), d: rng.range(0.6, 0.85) }));
  const v = new THREE.Vector3();
  for (let i = 0; i < P.count; i++) {
    v.fromBufferAttribute(P, i).normalize();
    const m = Math.max(Math.abs(v.x), Math.abs(v.y), Math.abs(v.z));
    v.multiplyScalar(1 + (1 / m - 1) * boxy);
    const k = 1 + jag * (Math.sin(v.x * 3.1 + off[0]) * Math.sin(v.y * 2.7 + off[1]) * Math.sin(v.z * 3.3 + off[2]) + 0.4 * Math.sin(v.x * 7 + v.y * 6 + off[2]));
    v.multiplyScalar(k);
    for (const c of cuts) { const d = v.dot(c.n) - c.d * (1 + boxy * 0.4); if (d > 0) v.addScaledVector(c.n, -d); }
    P.setXYZ(i, v.x * sx, v.y * sy, v.z * sz);
  }
  geo.computeVertexNormals();
  g.add(geo); geo.dispose();
}


type Def = Omit<PropModel, 'id' | 'hi' | 'lo' | 'half' | 'center'> & { build?: (g: Geo) => void; half?: V; src?: string };

function newsbox(i: number) {
  const col = [0x27406e, 0x7e2a24, 0xa8842a, 0x2f5a40][i];
  return (g: Geo) => {
    pm(g, col, 0.8);
    g.rbox(0, 0, 0, 0.42, 0.04, 0.4, 0.01, 1);
    g.box(0, 0.04, 0, 0.14, 0.42, 0.14);
    g.rbox(0, 0.44, 0, 0.5, 0.66, 0.44, 0.025, 2);
    g.rbox(0, 1.09, -0.01, 0.53, 0.04, 0.48, 0.015, 1);
    g.tex('news' + i, 0xcfcfcf, 0.35).panel(0, 0.77, -0.223, 0.45, 0.58, Math.PI);
    galv(g).rbox(0.13, 1.13, -0.1, 0.14, 0.1, 0.14, 0.01, 1);
    g.box(0, 0.52, -0.24, 0.16, 0.025, 0.03);
  };
}

const DEFS: Record<string, Def> = {
  // ---- scanned models ----
  hydrant: { kind: 'hydrant', mass: 120, hp: 30, surface: 'metal', anchor: 5, fx: 'hydrant', far: 110 },
  lamp2: { kind: 'lamppost', mass: 220, hp: 60, surface: 'metal', anchor: 8, fx: 'sparks', far: 220, half: [0.18, 2.4, 0.18], light: [0, 4.4, 0] },
  bin: { kind: 'bin', mass: 12, hp: 20, surface: 'metal', anchor: 0, fx: 'trash', far: 90 },
  bin2: { kind: 'bin', mass: 12, hp: 20, surface: 'metal', anchor: 0, fx: 'trash', far: 90 },
  bag: { kind: 'bag', mass: 7, hp: 5, surface: 'dirt', anchor: 0, brittle: true, fx: 'trash', far: 80 },
  boxes: { kind: 'box', mass: 8, hp: 6, surface: 'wood', anchor: 0, brittle: true, fx: 'paper', far: 80 },
  crate: { kind: 'crate', mass: 25, hp: 12, surface: 'wood', anchor: 0, brittle: true, far: 90 },
  crate2: { kind: 'crate', mass: 30, hp: 14, surface: 'wood', anchor: 0, brittle: true, far: 90 },
  crate3: { kind: 'crate', mass: 6, hp: 10, surface: 'wood', anchor: 0, brittle: true, far: 80 },
  crate4: { kind: 'crate', mass: 6, hp: 10, surface: 'wood', anchor: 0, brittle: true, far: 80 },
  tote: { kind: 'crate', mass: 10, hp: 10, surface: 'wood', anchor: 0, brittle: true, far: 80 },
  keg: { kind: 'barrel', mass: 40, hp: 14, surface: 'wood', anchor: 0, brittle: true, far: 90 },
  barrel: { kind: 'barrel', mass: 50, hp: 15, surface: 'metal', anchor: 0, fx: 'explode', far: 100 },
  barrel2: { kind: 'barrel', mass: 20, hp: 15, surface: 'metal', anchor: 0, far: 90 },
  propane: { kind: 'propane', mass: 18, hp: 10, surface: 'metal', anchor: 0, fx: 'explode', far: 80 },
  jerrycan: { kind: 'jerrycan', mass: 15, hp: 8, surface: 'metal', anchor: 0, fx: 'explode', far: 70 },
  barrier: { kind: 'barrier', mass: 900, hp: 80, surface: 'concrete', anchor: 6, brittle: true, far: 150 },
  barrier2: { kind: 'barrier', mass: 700, hp: 70, surface: 'concrete', anchor: 6, brittle: true, far: 150 },
  bench: { kind: 'bench', mass: 55, hp: 25, surface: 'wood', anchor: 0, brittle: true, far: 100 },
  table: { kind: 'table', mass: 12, hp: 12, surface: 'wood', anchor: 0, far: 80 },
  chair: { kind: 'chair', mass: 5, hp: 10, surface: 'wood', anchor: 0, far: 80 },
  chair2: { kind: 'chair', mass: 3, hp: 8, surface: 'wood', anchor: 0, brittle: true, far: 80 },
  stool: { kind: 'chair', mass: 5, hp: 10, surface: 'metal', anchor: 0, far: 70 },
  pot: { kind: 'planter', mass: 35, hp: 10, surface: 'brick', anchor: 0, brittle: true, fx: 'leaves', far: 80, half: [0.35, 0.4, 0.35] },
  utility: { kind: 'utilitybox', mass: 150, hp: 40, surface: 'metal', anchor: 6, fx: 'sparks', far: 110 },
  utility2: { kind: 'utilitybox', mass: 250, hp: 50, surface: 'metal', anchor: 8, fx: 'sparks', far: 120 },
  tyre: { kind: 'tyre', mass: 10, hp: 30, surface: 'asphalt', anchor: 0, far: 70 },
  cement: { kind: 'bag', mass: 40, hp: 6, surface: 'concrete', anchor: 0, brittle: true, far: 70 },
  wetsign: { kind: 'sign', mass: 2, hp: 8, surface: 'wood', anchor: 0, far: 70 },
  cart: { kind: 'cart', mass: 150, hp: 40, surface: 'metal', anchor: 0, far: 120 },
  handtruck: { kind: 'handtruck', mass: 15, hp: 20, surface: 'metal', anchor: 0, far: 80 },
  generator: { kind: 'generator', mass: 55, hp: 20, surface: 'metal', anchor: 0, fx: 'explode', far: 90 },
  coveredcar: { kind: 'car', mass: 1400, hp: 100, surface: 'metal', anchor: 4, far: 200 },
  boulder: { kind: 'boulder', mass: 2000, hp: 150, surface: 'concrete', anchor: 0, brittle: true, far: 300, build: (g) => { g.pbr('rock', 0xa09890, 1); chunk(g, 5, 0.5, 0.42, 0.5, 2, 0.3, 0.2); } },

  // ---- built from scanned materials ----
  lamp: { kind: 'lamppost', mass: 250, hp: 60, surface: 'metal', anchor: 8, fx: 'sparks', far: 260, half: [0.15, 4, 0.15], light: [0, 8.3, -2.6], build: (g) => {
    pole(g, 8, 0.11, 0x6d7275);
    pm(g, 0x6d7275).tube([[0, 7.5, 0], [0, 8.0, -0.25], [0, 8.3, -0.8], [0, 8.42, -1.6], [0, 8.45, -2.3]], [0.06, 0.055, 0.05, 0.045, 0.04], 8);
    g.push(0, 8.42, -2.6, 0, 0, 0, [1, 1, 2.1]);
    pm(g, 0x80858a).lathe(0, 0, 0, [[0.2, 0], [0.21, 0.04], [0.17, 0.11], [0.08, 0.15], [0, 0.16]], 14, Math.PI * 2, true);
    g.glow(0xd8d0c0, Glow.Lamp).lathe(0, 0, 0, [[0, -0.05], [0.1, -0.04], [0.16, 0]], 12);
    g.pop();
  } },
  signal: { kind: 'trafficlight', mass: 450, hp: 80, surface: 'metal', anchor: 10, fx: 'sparks', far: 260, half: [0.2, 3.2, 0.2], build: (g) => {
    pole(g, 6.6, 0.15, 0x4a504c);
    pm(g, 0x4a504c).tube([[0, 6.0, 0], [0, 6.2, -2.5], [0, 6.4, -5.8]], [0.11, 0.085, 0.05], 10);
    g.rod([0, 6.55, 0], [0, 6.25, -2.2], 0.025, 5);
    // heads face -X: toward traffic arriving when the arm reaches over the road from the right kerb
    for (const zz of [-2.8, -5.3]) { g.push(0, 0, zz, Math.PI / 2); pm(g, 0x333333).rod([0, 6.2, 0], [0, 6.0, -0.25], 0.03); signalHead(g, 0, 5.5, -0.28); g.pop(); }
    g.push(0, 0, 0, Math.PI / 2); signalHead(g, 0, 2.7, -0.36); g.pop();
    g.push(-0.12, 0, -4.05, -Math.PI / 2); g.tex('st0', 0xd0d0d0, 0.45).panel(0, 6.62, 0, 1.7, 0.36, 0, true); g.pop();
    pm(g, 0x222222).rbox(0, 2.5, 0.3, 0.38, 0.38, 0.22, 0.03, 1);
    g.glow(0xff7020, Glow.Red).panel(0, 2.69, 0.415, 0.28, 0.28, 0);
    g.glow(0xe8ecff, Glow.Green).panel(0.195, 2.69, 0.3, 0.16, 0.28, Math.PI / 2);
    g.mat(0xb8962a, 0.5).rbox(-0.16, 1.0, 0, 0.08, 0.16, 0.12, 0.02, 1);
  } },
  newsbox: { kind: 'newsbox', mass: 35, hp: 20, surface: 'metal', anchor: 0, fx: 'paper', far: 90, build: newsbox(0) },
  newsbox1: { kind: 'newsbox', mass: 35, hp: 20, surface: 'metal', anchor: 0, fx: 'paper', far: 90, build: newsbox(1) },
  newsbox2: { kind: 'newsbox', mass: 35, hp: 20, surface: 'metal', anchor: 0, fx: 'paper', far: 90, build: newsbox(2) },
  newsbox3: { kind: 'newsbox', mass: 35, hp: 20, surface: 'metal', anchor: 0, fx: 'paper', far: 90, build: newsbox(3) },
  mailbox: { kind: 'mailbox', mass: 70, hp: 30, surface: 'metal', anchor: 4, fx: 'paper', far: 90, build: (g) => {
    pm(g, 0x24407a, 0.8);
    for (const x of [-0.22, 0.22]) for (const z of [-0.22, 0.22]) g.box(x, 0, z, 0.06, 0.25, 0.06);
    const prof: [number, number][] = [[-0.26, 0.2], [0.26, 0.2], [0.26, 1.0]];
    for (let i = 1; i < 10; i++) { const a = (i / 10) * Math.PI; prof.push([Math.cos(a) * 0.26, 1.0 + Math.sin(a) * 0.26]); }
    prof.push([-0.26, 1.0]);
    g.extrude(prof, 0.52, 0.015);
    g.tex('mail', 0xc8c8c8, 0.5).panel(0, 0.62, -0.264, 0.46, 0.66, Math.PI);
    galv(g).box(0, 1.08, -0.27, 0.2, 0.03, 0.05);
  } },
  litterbin: { kind: 'bin', mass: 40, hp: 25, surface: 'metal', anchor: 0, fx: 'trash', far: 100, build: (g) => {
    // SF "Renaissance" style three-stream can
    pm(g, 0x2e3d33, 1).lathe(0, 0, 0, [[0.3, 0], [0.31, 0.08], [0.29, 0.1], [0.3, 0.85], [0.33, 0.87], [0.33, 0.95], [0.3, 1.0]], 20);
    g.lathe(0, 1.0, 0, [[0.3, 0], [0.27, 0.1], [0.18, 0.17], [0, 0.2]], 20, Math.PI * 2, true);
    if (!g.lo) for (let i = 0; i < 20; i++) { g.push(0, 0, 0, (i / 20) * Math.PI * 2); g.box(0.3, 0.12, 0, 0.02, 0.72, 0.05); g.pop(); }
    g.mat(0x050505, 1).panel(0, 0.93, -0.335, 0.3, 0.1, Math.PI);
    g.mat(0x2a4a8a, 0.5).cyl(0, 0.7, 0, 0.325, 0.325, 0.08, 20, false);
  } },
  wheelie: { kind: 'bin', mass: 15, hp: 15, surface: 'wood', anchor: 0, fx: 'trash', far: 90, colors: [0x2c4c80, 0x355e3a, 0x2e2e30], build: (g) => {
    g.pbr('paintmetal', 0xffffff, 1, { k: Kind.Paint, m: 0, r: 1 });
    const G: V[][] = [];
    const ring = (y: number, w: number, d: number): V[] => [[-w, y, -d], [w, y, -d], [w, y, d], [-w, y, d], [-w, y, -d]];
    G.push(ring(0.06, 0.24, 0.28), ring(0.95, 0.29, 0.34));
    g.grid(G, { crease: 0.5 });
    g.box(0, 0.05, 0, 0.48, 0.02, 0.56, true);
    g.rbox(0, 0.95, -0.01, 0.63, 0.07, 0.75, 0.03, 2);
    g.box(0, 0.88, 0, 0.61, 0.05, 0.71);
    g.dark().rod([-0.25, 0.93, 0.4], [0.25, 0.93, 0.4], 0.02);
    g.mirror(() => { g.push(0.27, 0.12, 0.28, 0, 0, -Math.PI / 2); g.dark().lathe(0, -0.03, 0, [[0, 0], [0.12, 0], [0.12, 0.06], [0, 0.06]], 12); g.pop(); });
  } },
  aframe: { kind: 'sign', mass: 8, hp: 8, surface: 'wood', anchor: 0, brittle: true, far: 80, build: (g) => {
    for (const s of [-1, 1]) {
      g.push(0, 0, s * 0.26, s < 0 ? Math.PI : 0, -0.25);
      g.pbr('wood', 0x8a6444, 1).box(0, 0, 0, 0.62, 1.02, 0.03, true);
      g.tex('aframe', 0xd0d0d0, 0.8).panel(0, 0.55, 0.018, 0.58, 0.88, 0);
      g.pop();
    }
  } },
  cone: { kind: 'cone', mass: 4, hp: 10, surface: 'asphalt', anchor: 0, far: 70, build: (g) => {
    g.mat(0x1c1c1c, 0.85, 0, Kind.Grime).rbox(0, 0, 0, 0.36, 0.035, 0.36, 0.015, 1);
    const o = () => g.mat(0xc4501c, 0.55, 0, Kind.Grime);
    o().lathe(0, 0.035, 0, [[0.14, 0], [0.098, 0.3]], 16);
    g.mat(0xcfcfcf, 0.35).lathe(0, 0.335, 0, [[0.098, 0], [0.078, 0.14]], 16);
    o().lathe(0, 0.475, 0, [[0.078, 0], [0.07, 0.06]], 16);
    g.mat(0xcfcfcf, 0.35).lathe(0, 0.535, 0, [[0.07, 0], [0.058, 0.09]], 16);
    o().lathe(0, 0.625, 0, [[0.058, 0], [0.03, 0.1], [0, 0.1]], 16);
  } },
  stopsign: { kind: 'sign', mass: 20, hp: 15, surface: 'metal', anchor: 2, far: 110, half: [0.3, 1.3, 0.05], build: (g) => signPost(g, 'stop', 0.8, 0.8, 2.3, 'oct') },
  parksign: { kind: 'sign', mass: 15, hp: 12, surface: 'metal', anchor: 2, far: 90, half: [0.15, 1.3, 0.05], build: (g) => signPost(g, 'nopark', 0.32, 0.46, 2.4) },
  speedsign: { kind: 'sign', mass: 18, hp: 12, surface: 'metal', anchor: 2, far: 90, half: [0.25, 1.3, 0.05], build: (g) => signPost(g, 'speed', 0.6, 0.76) },
  crosssign: { kind: 'sign', mass: 18, hp: 12, surface: 'metal', anchor: 2, far: 90, half: [0.3, 1.3, 0.05], build: (g) => signPost(g, 'crossing', 0.85, 0.85, 2.3, 'diamond') },
  bussign: { kind: 'sign', mass: 18, hp: 12, surface: 'metal', anchor: 2, far: 90, half: [0.2, 1.4, 0.05], build: (g) => {
    // double-sided flag hung off the pole, readable from both directions
    galv(g).cyl(0, 0, 0, 0.035, 0.035, 2.95, 10);
    g.box(0.24, 2.2, 0, 0.44, 0.7, 0.015, true);
    g.tex('busstop', 0xc8c8c8, 0.5).panel(0.24, 2.55, -0.01, 0.42, 0.7, Math.PI).panel(0.24, 2.55, 0.01, 0.42, 0.7, 0);
    pm(g, 0xb8962e).cyl(0, 1.2, 0, 0.045, 0.045, 0.8, 10);
  } },
  meter: { kind: 'meter', mass: 30, hp: 15, surface: 'metal', anchor: 3, far: 80, half: [0.1, 0.7, 0.1], build: (g) => {
    pm(g, 0x3c4044).lathe(0, 0, 0, [[0.07, 0], [0.07, 0.03], [0.035, 0.05], [0.035, 1.1]], 10);
    pm(g, 0x55595e).rbox(0, 1.08, 0, 0.2, 0.36, 0.16, 0.06, 3);
    g.tex('meter', 0xffffff, 0.4).panel(0, 1.25, 0.083, 0.14, 0.22, 0);
  } },
  bollard: { kind: 'bollard', mass: 80, hp: 40, surface: 'metal', anchor: 8, far: 80, build: (g) => {
    pm(g, 0x30363a).lathe(0, 0, 0, [[0.14, 0], [0.14, 0.04], [0.11, 0.1], [0.1, 0.78], [0.12, 0.8], [0.12, 0.84], [0.1, 0.86], [0.09, 0.92], [0.04, 0.97], [0, 0.98]], 16);
  } },
  bikerack: { kind: 'bikerack', mass: 25, hp: 20, surface: 'metal', anchor: 4, far: 70, build: (g) => {
    galv(g);
    for (const x of [-0.5, 0.5]) g.tube([[x, 0, -0.35], [x, 0.65, -0.35], [x, 0.8, -0.3], [x, 0.86, -0.18], [x, 0.86, 0.18], [x, 0.8, 0.3], [x, 0.65, 0.35], [x, 0, 0.35]], 0.025, 8);
  } },
  planter: { kind: 'planter', mass: 600, hp: 60, surface: 'concrete', anchor: 10, brittle: true, far: 130, build: (g) => {
    conc(g).lathe(0, 0, 0, [[0.55, 0], [0.7, 0.5], [0.72, 0.52], [0.72, 0.62], [0.6, 0.62], [0.58, 0.52]], 24);
    g.pbr('burnt', 0xffffff, 1).lathe(0, 0.54, 0, [[0.6, 0], [0, 0.04]], 16);
  } },
  shelter: { kind: 'shelter', mass: 500, hp: 50, surface: 'glass', anchor: 10, brittle: true, far: 180, light: [0, 2.5, 0], build: (g) => {
    galv(g);
    for (const x of [-1.9, 0, 1.9]) g.cyl(x, 0, 0.65, 0.05, 0.05, 2.62, 10);
    const G: V[][] = [-2.2, 2.2].map((x) => Array.from({ length: 9 }, (_, j) => { const t = j / 8; return [x, 2.55 + Math.sin(t * Math.PI) * 0.22 - t * 0.05, 0.95 - t * 2.0] as V; }));
    g.mat(0x7a1e1c, 0.35, 0.1).grid(G, { crease: 0 });
    g.pbr('steel', 0x8a8a8a).grid(G, { flip: true, crease: 0 });
    for (const x of [-2.2, 0, 2.2]) galv(g).tube(G[0].map((p) => [x, p[1] - 0.02, p[2]] as V), 0.035, 6);
    g.rod([-2.2, 2.5, -1.05], [2.2, 2.5, -1.05], 0.04); g.rod([-2.2, 2.55, 0.95], [2.2, 2.55, 0.95], 0.04);
    g.rod([-1.9, 0.35, 0.65], [1.9, 0.35, 0.65], 0.025); g.rod([-1.9, 2.3, 0.65], [1.9, 2.3, 0.65], 0.025);
    g.mat(0x1a2226, 0.08, 0.85).box(0, 0.37, 0.65, 3.75, 1.9, 0.02);
    // advertising case across the end, facing along the sidewalk
    pm(g, 0x3a3e42).rbox(2.0, 0.2, -0.1, 0.18, 2.1, 1.3, 0.03, 1);
    g.tex('ad0', 0xc0c0c0, 0.3, Glow.On).panel(1.905, 1.25, -0.1, 1.12, 1.68, -Math.PI / 2);
    g.tex('ad2', 0xc0c0c0, 0.3, Glow.On).panel(2.095, 1.25, -0.1, 1.12, 1.68, Math.PI / 2);
    galv(g).rbox(-0.3, 0.45, 0.38, 2.4, 0.05, 0.38, 0.02, 1);
    for (const x of [-1.2, 0.6]) g.box(x, 0, 0.38, 0.05, 0.45, 0.3);
    for (const x of [2.0]) for (const z of [-0.5, 0.3]) g.box(x, 0, z, 0.08, 0.2, 0.08);
    g.glow(0xfff0d8, Glow.Lamp).box(0, 2.66, 0, 3, 0.03, 0.08, true);
  } },
  barricade: { kind: 'barricade', mass: 15, hp: 8, surface: 'wood', anchor: 0, brittle: true, far: 90, build: (g) => {
    g.tex('hazard', 0xd8d8d8, 0.5).box(0, 0.75, 0, 2.0, 0.22, 0.03, true); g.box(0, 0.42, 0, 2.0, 0.2, 0.03, true);
    galv(g); for (const x of [-0.8, 0.8]) { g.rod([x, 0, -0.3], [x, 1.05, 0], 0.022); g.rod([x, 0, 0.3], [x, 1.05, 0], 0.022); }
    g.glow(0xff9010, Glow.Blink).ball(0.8, 1.12, 0, 0.08, 10);
  } },
  dumpster: { kind: 'dumpster', mass: 350, hp: 80, surface: 'metal', anchor: 2, fx: 'trash', far: 140, colors: [0x3a5a44, 0x34486a, 0x6a4434], build: (g) => {
    g.pbr('wornmetal', 0xffffff, 1.5, { k: Kind.Paint });
    g.extrude([[-0.55, 0.15], [0.65, 0.15], [0.65, 1.4], [-0.7, 1.2], [-0.7, 0.45]], 1.9, 0.02);
    for (const x of [-0.6, 0, 0.6]) g.box(x, 0.45, -0.72, 0.06, 0.72, 0.05);
    g.box(0, 0.85, 0, 2.1, 0.16, 0.9);
    g.push(0, 1.3, -0.02, 0, -0.147); g.mat(0x1e1e1e, 0.7, 0, Kind.Grime); g.rbox(-0.48, 0, 0, 0.95, 0.06, 1.42, 0.02, 1); g.rbox(0.48, 0, 0, 0.95, 0.06, 1.42, 0.02, 1); g.pop();
    for (const x of [-0.8, 0.8]) for (const z of [-0.45, 0.5]) g.dark().ball(x, 0.08, z, 0.08, 8);
  } },
  container: { kind: 'container', mass: 4000, hp: 250, surface: 'metal', anchor: 25, far: 260, colors: [0x8a4434, 0x3a5674, 0x4a6450, 0x9a7a44, 0x8a8a88], build: (g) => {
    g.pbr('corrugated', 0xffffff, 2.6, { k: Kind.Paint }).box(0, 0.1, 0, 2.4, 2.4, 6.0, true);
    g.pbr('wornmetal', 0xbbbbbb, 1.5, { k: Kind.Paint });
    for (const x of [-1.17, 1.17]) { for (const z of [-3.0, 3.0]) g.box(x, 0, z, 0.14, 2.6, 0.14); g.box(x, 0, 0, 0.12, 0.14, 6.1, true); g.box(x, 2.48, 0, 0.12, 0.12, 6.1); }
    for (const z of [-3.0, 3.0]) { g.box(0, 0, z, 2.44, 0.14, 0.12); g.box(0, 2.48, z, 2.44, 0.12, 0.12); }
    if (!g.lo) for (const x of [-0.8, -0.3, 0.3, 0.8]) { galv(g).rod([x, 0.15, -3.04], [x, 2.45, -3.04], 0.02, 6); g.box(x + 0.1, 1.1, -3.06, 0.25, 0.04, 0.03); }
  } },
  // spawnable, unit sized
  rubble: { kind: 'rubble', mass: 800, hp: 80, surface: 'concrete', anchor: 0, brittle: true, far: 300, build: (g) => {
    g.pbr('rubble', 0xc8c4bc, 0.8, { fb: 0x8e8a82 }); chunk(g, 8, 0.5, 0.36, 0.45, g.lo ? 1 : 3, 0.25, 0.75);
    if (!g.lo) { g.pbr('rust', 0x886655, 0.5); g.tube([[0.2, 0.1, 0.1], [0.6, 0.15, 0.12], [0.75, 0.3, 0.1]], 0.015, 4); g.tube([[-0.2, 0, -0.1], [-0.65, -0.05, -0.2]], 0.015, 4); g.tube([[0, 0.2, 0.2], [0.05, 0.5, 0.3]], 0.015, 4); }
  } },
  slab: { kind: 'slab', mass: 1500, hp: 100, surface: 'asphalt', anchor: 0, brittle: true, far: 300, build: (g) => {
    const rng = new Rng(12), n = 18, ring: [number, number][] = [];
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 2, r = rng.range(0.4, 0.52); ring.push([Math.cos(a) * r, Math.sin(a) * r]); }
    const T = 0.07;
    g.pbr('asphalt', 0xffffff, 0.7, { fb: 0x3c3c3e });
    let c = g.vert(0, T, 0, 0, 1, 0, 0.5, 0.5);
    ring.forEach(([x, z]) => g.vert(x, T, z, 0, 1, 0, x + 0.5, z + 0.5));
    for (let i = 0; i < n; i++) g.tri(c, c + 1 + ((i + 1) % n), c + 1 + i);
    g.pbr('rubble', 0x9a9088, 0.6, { fb: 0x5a5048 });
    c = g.vert(0, -T * 1.6, 0, 0, -1, 0);
    ring.forEach(([x, z]) => g.vert(x * 0.85, -T, z * 0.85, x, -1, z));
    for (let i = 0; i < n; i++) g.tri(c, c + 1 + i, c + 1 + ((i + 1) % n));
    for (let i = 0; i < n; i++) { const [x0, z0] = ring[i], [x1, z1] = ring[(i + 1) % n]; g.quad([x0 * 0.85, -T, z0 * 0.85], [x0, T, z0], [x1, T, z1], [x1 * 0.85, -T, z1 * 0.85]); }
  } },
  ice: { kind: 'ice', mass: 700, hp: 40, surface: 'glass', anchor: 0, brittle: true, far: 300, build: (g) => {
    g.pbr('ice', 0xc8e0f0, 0.8, { fb: 0x9cc8e8 }); chunk(g, 21, 0.45, 0.55, 0.45, g.lo ? 1 : 2, 0.35, 0.3);
    const rng = new Rng(2);
    for (let i = 0; i < 6; i++) { g.push(0, 0, 0, i, rng.range(0.6, 2.4)); g.cyl(0, 0.2, 0, 0.14, 0, 0.5, 5); g.pop(); }
  } },
  girder: { kind: 'girder', mass: 600, hp: 200, surface: 'metal', anchor: 0, far: 300, build: (g) => {
    g.pbr('rust', 0xa08070, 0.3, { fb: 0x7a3a24 }); g.box(0, -0.05, 0, 0.08, 0.01, 1, true); g.box(0, 0.04, 0, 0.08, 0.01, 1, true); g.box(0, -0.04, 0, 0.012, 0.08, 1);
  } },
};

export function buildProps(packs: Record<string, PackModel>): Record<string, PropModel> {
  const out: Record<string, PropModel> = {};
  for (const id in DEFS) {
    const { build, half, src, ...rest } = DEFS[id];
    let hi: THREE.BufferGeometry, lo: THREE.BufferGeometry;
    const p = packs[src ?? id];
    if (p) ({ hi, lo } = p);
    else if (build) { const a = new Geo(false), b = new Geo(true); build(a); build(b); hi = a.build(); lo = b.build(); }
    else continue;
    const bb = hi.boundingBox!;
    const h = half ? new THREE.Vector3(...half) : bb.getSize(new THREE.Vector3()).multiplyScalar(0.5);
    const c = half ? new THREE.Vector3(0, half[1], 0) : bb.getCenter(new THREE.Vector3());
    if (id === 'rubble' || id === 'ice') { h.set(0.42, id === 'ice' ? 0.45 : 0.32, 0.4); c.set(0, 0, 0); }
    h.max(new THREE.Vector3(0.08, 0.06, 0.08));
    out[id] = { id, hi, lo, half: h, center: c, ...rest };
  }
  return out;
}
