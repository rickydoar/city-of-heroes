// Ghirardelli Square, San Francisco. Built in a frame aligned with the street grid (+x toward Larkin St, -z toward the bay).
import { type Builder, type Surf, type P2, type V3, CUT, toPts, obb, centroid, rect, ngon, inPoly, rng } from '../builder';
import { S, metal, lamp, pane, cornice, stairs, gableRoof, flag, roofClutter, decal, balustrade } from '../kit';
import type { LandmarkDef, Geo } from '../types';
import {
  brick, agedWall, STONE, CONC, STEEL, FRAME, TAR, REDROOF, CLAY, box2, win, winRow, shopRow, flatText, farWall, corbel, dentils,
  quoins, stringCourse, masonry, hip, gableX, gableColX, wordmark, globeLamp, pot, bed, bench, cafeTable, rail, festoon, type BlockSpec,
} from './ghirardelliKit';

const ROT = Math.atan2(20.7, 125.1);
const C = Math.cos(ROT), SN = Math.sin(ROT);
const toSite = (p: P2): P2 => [p[0] * C - p[1] * SN, p[0] * SN + p[1] * C];
const toWorld = (x: number, y: number, z: number): V3 => [+(x * C + z * SN).toFixed(1), y, +(-x * SN + z * C).toFixed(1)];

type R4 = [number, number, number, number];
interface Terr { id: string; r: R4; y: number; lo: number; above?: [string, number][]; below?: [string, number] }

// Plaza terraces, lowest first. `above` keeps a minimum step over another terrace; `below` caps a terrace under another.
const TERRACES: Omit<Terr, 'y' | 'lo'>[] = [
  { id: 'main', r: [-24.5, -8, 41, 9] },
  { id: 'court', r: [-15.5, -21.5, 20.5, -8], above: [['main', 0]] },
  { id: 'west', r: [-52.5, -8, -24.5, 24], above: [['main', 0]] },
  { id: 'mid', r: [-24.5, 9, 38, 16], above: [['main', 0.9]] },
  { id: 'up', r: [-24.5, 16, 38, 28.5], above: [['mid', 0.9]] },
  { id: 'east', r: [38, 9, 58.5, 20], above: [['main', 0]] },
  { id: 'east2', r: [41, 6.5, 58.5, 9], above: [['east', 0]] },
  { id: 'ne4', r: [20.5, -21, 42, -8], below: ['main', 0.6] },
  { id: 'ne3', r: [39, -28, 49, -21], below: ['ne4', 0.3] },
  { id: 'ne2', r: [40, -34, 58.5, -28], below: ['ne3', 0.3] },
  { id: 'ne1', r: [40, -39.6, 58.5, -34], below: ['ne2', 0.3] },
  { id: 'nw5', r: [-28, -13.5, -15.5, -8], below: ['main', 0.3] },
  { id: 'nw4', r: [-32, -19.5, -15.5, -13.5], below: ['nw5', 0.3] },
  { id: 'nw3', r: [-40, -26, -15.5, -19.5], below: ['nw4', 0.3] },
  { id: 'nw2', r: [-40, -32.5, -22, -26], below: ['nw3', 0.3] },
  { id: 'nw1', r: [-40, -39.6, -22, -32.5], below: ['nw2', 0.3] },
];

// Stairs: [high, low, x, z, dir, width]. dir is the descent direction in the site frame.
const STAIRS: [string, string, number, number, 'n' | 's' | 'e' | 'w', number][] = [
  ['mid', 'main', 12, 9, 'n', 9], ['mid', 'main', 31, 9, 'n', 5],
  ['up', 'mid', 10, 16, 'n', 10], ['up', 'mid', 20.5, 16, 'n', 4],
  ['mid', 'west', -24.5, 12.5, 'w', 4], ['up', 'west', -24.5, 19.5, 'w', 3.5],
  ['mid', 'east', 38, 12.5, 'e', 4],
  ['main', 'ne4', 30, -8, 'n', 8], ['ne4', 'ne3', 40.9, -21, 'n', 2],
  ['ne3', 'ne2', 44.5, -28, 'n', 5], ['ne2', 'ne1', 50, -34, 'n', 8],
  ['main', 'nw5', -20, -8, 'n', 5], ['nw5', 'nw4', -19, -13.5, 'n', 4.5], ['nw4', 'nw3', -26, -19.5, 'n', 4.5],
  ['nw3', 'nw2', -27, -26, 'n', 5], ['nw2', 'nw1', -27, -32.5, 'n', 5],
];
const DIR: Record<string, number> = { s: 0, e: Math.PI / 2, n: Math.PI, w: -Math.PI / 2 };

const PAVE = S('brick', 0xc8b4ac, { wear: 0.7, scale: 1.1 });
const PAVE2 = S('paving', 0x8c8078, { wear: 0.7, scale: 0.5 });
const STEP = S('concrete', 0x948e84, { wear: 0.7 });
const LIME = S('plaster', 0xcfc5b0, { wear: 0.55 });
const SLATE = S('slate', 0x565c62, { wear: 0.55, glow: 0.08, scale: 0.7 });
const COPPER = S('metal', 0x66736c, { wear: 0.6, rough: 0.6 });
const BRONZE = metal(0x6a5a44, 0.7, 0.45, { wear: 0.5 });
const GLASS = S('paint', 0x5a6066, { rough: 0.3, wear: 0.3 });

interface Foot { p: P2[]; r: R4; c: P2 }

function feet(geo: Geo) {
  const m = new Map<string, Foot>();
  for (const g of geo.buildings ?? []) {
    const p = toPts(g.ring).map(toSite), c = centroid(p);
    const xs = p.map((q) => q[0]), zs = p.map((q) => q[1]);
    const key = g.name ? g.name.split(' ')[0].toLowerCase() : c[0] > 20 && c[1] < 22 ? 'gazebo' : c[0] < 0 ? 'annex' : 'link';
    m.set(key, { p, c, r: [Math.min(...xs), Math.min(...zs), Math.max(...xs), Math.max(...zs)] });
  }
  return m;
}

function layout(b: Builder, F: Map<string, Foot>) {
  const all = [...F.values()].map((f) => f.p);
  const covered = (x: number, z: number) => all.some((p) => inPoly(p, x, z));
  const T = new Map<string, Terr>();
  for (const t of TERRACES) {
    const [x0, z0, x1, z1] = t.r;
    let hi = -Infinity, lo = Infinity, any = -Infinity;
    const nx = Math.max(2, Math.ceil((x1 - x0) / 3)), nz = Math.max(2, Math.ceil((z1 - z0) / 3));
    for (let i = 0; i <= nx; i++) for (let j = 0; j <= nz; j++) {
      const x = x0 + ((x1 - x0) * i) / nx, z = z0 + ((z1 - z0) * j) / nz, g = b.groundAt(x, z);
      lo = Math.min(lo, g); any = Math.max(any, g);
      if (!covered(x, z)) hi = Math.max(hi, g);
    }
    if (hi === -Infinity) hi = any;
    let y = hi + 0.25;
    for (const [o, d] of t.above ?? []) y = Math.max(y, T.get(o)!.y + d);
    if (t.below) y = Math.min(y, T.get(t.below[0])!.y - t.below[1]);
    T.set(t.id, { ...t, y, lo });
  }
  // merged pairs share one level
  const share = (a: string, c: string) => { const A = T.get(a)!, B = T.get(c)!; A.y = B.y = Math.max(A.y, B.y); };
  share('main', 'court'); share('east', 'east2');
  const L = (id: string) => T.get(id)!.y;
  const at = (x: number, z: number): number => {
    for (const t of T.values()) if (x >= t.r[0] && x <= t.r[2] && z >= t.r[1] && z <= t.r[3]) return t.y;
    return b.groundAt(x, z);
  };
  return { T, L, at, covered };
}
type Site = ReturnType<typeof layout>;

/** Seat a building: its own sampled ground, lifted to meet the terrace it opens onto. */
function seat(b: Builder, r: R4, name: string, hp: number, fn: (bottom: number, g: (x: number, z: number) => number) => void, site: Site, terrace?: string, bias = 0.5) {
  const [x0, z0, x1, z1] = r;
  const gr = b.groundRange((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0);
  let y = gr.min + (gr.max - gr.min) * bias;
  if (terrace) y = Math.max(site.L(terrace), Math.min(y, site.L(terrace) + 0.4));
  b.chunk(name, { hp, surface: 'brick', color: 0x8a4a3a });
  b.aoBase = y - 0.5; b.aoRange = 3; b.aoMin = 0.72;
  b.at(0, y, 0, 0, () => fn(Math.min(gr.min, y) - y - 6, (x, z) => site.at(x, z) - y));
  b.aoRange = 0;
  return y;
}

function build(b: Builder, geo: Geo) {
  const F = feet(geo);
  const R = (k: string, d: R4): R4 => F.get(k)?.r ?? d;
  b.wear = 0.5;
  b.at(0, 0, 0, ROT, () => {
    const site = layout(b, F);
    plaza(b, site);

    const cocoa = R('cocoa', [-51.6, 14.8, -5.5, 44.6]), choc = R('chocolate', [-67.4, 10.6, -51.5, 44.5]);
    const must = R('mustard', [-5.6, 24.5, 34.5, 44.6]), clk = R('clock', [37, 19, 54.3, 45]);
    const apt = R('apartment', [40.3, -6.2, 57.8, 7.5]), car = R('carousel', [40.4, -27.9, 57.9, -6.1]);
    const wur = R('wurster', [-23.2, -40.3, 42.8, -16]), pow = R('power', [-68.1, -39, -30.5, -6.4]);
    const plz = R('plaza', [-16.1, -19.4, 21.2, -2.1]), inf = R('infill', [-23.7, 6.8, 3.8, 16.9]);
    const anx = R('annex', [-67.8, -6.3, -51.7, 10.7]), lnk = R('link', [34.3, 28.5, 37.1, 42.6]);

    const COCOA_H = 18, MUST_H = 12, CHOC_H = 20.5;
    const xSplit = cocoa[2], xChoc = cocoa[0], zS = 44.4;

    // ---- Cocoa Building + sign
    const cz0 = cocoa[1] + 8;
    let mustY = 0;
    {
      const r: R4 = [xSplit, must[1] + 2.6, must[2], zS];
      mustY = seat(b, r, 'mustard', 300, (bot, g) => mustard(b, r, MUST_H, bot, g), site, 'up');
    }
    {
      const r: R4 = [xChoc, cz0, xSplit, zS];
      seat(b, r, 'cocoa', 450, (bot, g) => {
        const y = b.toWorld(0, 0, 0)[1];
        cocoaB(b, r, cocoa[1], COCOA_H, bot, g, mustY - y + MUST_H);
        sign(b, xSplit - 12, zS - 12.5, COCOA_H, xSplit, mustY - y + MUST_H);
      }, site, 'west');
    }
    seat(b, [choc[0], choc[1], xChoc, zS], 'chocolate', 400, (bot, g) => chocolate(b, [choc[0], choc[1], xChoc, zS], CHOC_H, bot, g), site, 'west');
    {
      const r: R4 = [clk[0], clk[1], clk[2] - 0.3, zS];
      seat(b, r, 'clockTower', 450, (bot, g) => clockTower(b, r, bot, g), site, 'up');
    }
    seat(b, [must[2], lnk[1], clk[0], lnk[3]], 'link', 80, (bot) => link(b, [must[2], lnk[1], clk[0], lnk[3]], bot), site, 'up');
    {
      const r: R4 = [choc[0], -1.5, xChoc, choc[1]];
      seat(b, r, 'annex', 200, (bot, g) => annex(b, r, bot, g), site, 'west');
    }
    const mill = F.get('woolen');
    if (mill) woolenMill(b, mill.p, site);
    seat(b, [pow[0] + 1, pow[1], pow[2], -21], 'powerHouse', 300, (bot, g) => powerHouse(b, [pow[0] + 1, pow[1], pow[2], -21], bot, g), site, undefined, 0.25);
    {
      const r: R4 = [wur[0], -39.5, wur[2] - 1.5, -20];
      seat(b, r, 'wurster', 350, (bot, g) => wurster(b, r, bot, g), site, undefined, 0.05);
    }
    {
      const r: R4 = [plz[0], -18.5, plz[2] - 1, plz[3]];
      seat(b, r, 'plazaBuilding', 200, (bot, g) => plazaB(b, r, bot, g), site, 'main');
    }
    {
      const r: R4 = [inf[0], inf[1] + 0.6, inf[2] - 1.2, inf[3]];
      seat(b, r, 'infill', 150, (bot, g) => infill(b, r, bot, g), site, 'main');
    }
    seat(b, apt, 'apartmentHouse', 220, (bot, g) => apartment(b, apt, bot, g), site, 'main');
    seat(b, [car[0], car[1], car[2], apt[1]], 'carousel', 180, (bot, g) => carousel(b, [car[0], car[1], car[2], apt[1]], bot, g), site, undefined, 0.6);
    const gz = F.get('gazebo')?.c ?? [29.2, 17.1];
    b.chunk('gazebo', { hp: 80, surface: 'metal', color: 0x4a4c4e });
    b.at(gz[0], site.L('up'), gz[1] + 1.5, 0, () => gazebo(b, site.L('up') - site.L('mid')));
    b.chunk('root');
  });
}

// ---------------------------------------------------------------- plaza
function plaza(b: Builder, s: Site) {
  b.chunk('root');
  const gaps: { x: number; z: number; r: number }[] = [];
  for (const [hi, lo, x, z, dir, w] of STAIRS) {
    let A = s.T.get(hi)!, B = s.T.get(lo)!, rot = DIR[dir];
    if (B.y > A.y) { [A, B] = [B, A]; rot += Math.PI; }
    const H = A.y - B.y;
    if (H < 0.08) continue;
    const depth = dir === 'n' || dir === 's' ? B.r[3] - B.r[1] : B.r[2] - B.r[0];
    const n = Math.max(1, Math.round(H / 0.17));
    const run = Math.max(0.22, Math.min(0.36, (depth - 1.2) / n));
    gaps.push({ x, z, r: w / 2 });
    b.at(x, 0, z, rot, () => {
      b.set(STEP);
      const end = stairs(b, -w / 2, w / 2, A.y, B.y, 0, run, 0.17, B.y - 1);
      if (H > 0.5 && !b.lo) {
        for (const sx of [-w / 2 - 0.2, w / 2 + 0.2]) {
          b.set(CONC);
          b.push(); b.move(sx, 0, 0); b.rotY(-Math.PI / 2);
          b.extrude([[0, B.y - 1], [end, B.y - 1], [end, B.y + 0.5], [0, A.y + 0.5]], -0.2, 0.2, { back: true });
          b.pop();
          rail(b, [[sx, A.y + 0.5, 0], [sx, B.y + 0.5, end]], 0.5);
        }
        if (w > 7) rail(b, [[0, A.y, 0], [0, B.y, end]], 0.95);
      }
    });
  }

  for (const t of s.T.values()) {
    const [x0, z0, x1, z1] = t.r, bot = Math.min(t.lo, t.y) - 5;
    b.set(PAVE); b.floor(x0, z0, x1, z1, t.y);
    b.set(brick(0xc8b0a4, { wear: 0.65 })); b.aabb(x0, bot, z0, x1, t.y, z1, 'bt');
    b.solid((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, bot, t.y, { surface: 'brick' });
    if (b.lo) continue;
    // darker border courses
    if (b.hi && x1 - x0 > 8 && z1 - z0 > 6) {
      b.set(PAVE2);
      for (let x = Math.ceil(x0 / 9) * 9; x < x1 - 0.5; x += 9) b.floor(x, z0, x + 0.35, z1, t.y + 0.012);
      for (let z = Math.ceil(z0 / 9) * 9; z < z1 - 0.5; z += 9) b.floor(x0, z, x1, z + 0.35, t.y + 0.015);
    }
    // coping and railings where the edge drops away
    b.walls(box2(x0, z0, x1, z1), t.y, (len, _i, a, c) => {
      const dx = (c[0] - a[0]) / len, dz = (c[1] - a[1]) / len;
      const n = Math.ceil(len / 1.5), st = len / n;
      let start = -1;
      const flush = (e: number) => {
        if (start < 0) return;
        b.set(STEP); b.aabb(start, -0.25, -0.4, e, 0.08, 0.08, '');
        rail(b, [[start + 0.1, 0.08, -0.15], [e - 0.1, 0.08, -0.15]]);
        start = -1;
      };
      for (let i = 0; i < n; i++) {
        const m = (i + 0.5) * st, px = a[0] + dx * m, pz = a[1] + dz * m;
        const ox = px - dz * 0.6, oz = pz + dx * 0.6;
        const open = !s.covered(ox, oz) && !s.covered(px + dz * 0.5, pz - dx * 0.5) && t.y - s.at(ox, oz) > 0.6 && !gaps.some((g) => Math.hypot(g.x - px, g.z - pz) < g.r + 0.6);
        if (open && start < 0) start = i * st;
        if (!open) flush(i * st);
      }
      flush(len);
    });
  }

  const M = s.L('main'), W = s.L('west'), D = s.L('mid'), U = s.L('up'), E = s.L('east'), N4 = s.L('ne4');
  fountain(b, 21, 1.2, M);

  // planters
  bed(b, 17.5, 9.4, 27.5, 10.8, D, 0.6);
  bed(b, 3.2, 9.4, 7, 10.8, D, 0.6);
  bed(b, -4.5, 17.4, 4, 18.6, U, 0.6);
  bed(b, 15.5, 16.4, 18, 17.8, U, 0.6);
  bed(b, 35.6, -7, 39.5, -3, M, 0.7);
  bed(b, 21.5, -14, 25.5, -9.5, N4, 0.7);
  bed(b, 34.5, -15, 39, -9.5, N4, 0.7);
  bed(b, -44, 6, -40, 14, W, 0.6);
  bed(b, -36, 4, -32, 7, W, 0.6);
  bed(b, 52, -33.5, 58, -29, s.L('ne2'), 0.8);
  bed(b, 54.5, -39, 58, -35, s.L('ne1'), 0.8);
  bed(b, 44, 17.3, 53, 18.6, E, 0.5);

  const lamps: [number, number, number, number][] = [
    [6.8, 7.8, 40, 0x3a4a7a], [17.2, 8, 0, 0x7a8a3a], [28, 8, 0, 0x3a4a7a], [34, 8, 35, 0x7a8a3a],
    [25.5, -7, 0, 0x2a3a5a], [35, -7.6, 30, 0x2a3a5a], [-23.5, 3, 30, 0x6a2a2a], [-8, 2.5, 0, 0],
    [-30, 12, 0, 0x6a2a2a], [-46, 3, 0, 0], [4.5, 17.8, 0, 0x7a8a3a], [15.5, 18.5, 0, 0x3a4a7a],
    [40, 9, 0, 0x2a3a5a], [52, 9, 0, 0x2a3a5a], [-24, -27, 0, 0], [42.5, -27, 0, 0], [46, -34.5, 0, 0],
  ];
  for (const [x, z, real, ban] of lamps) globeLamp(b, x, s.at(x, z), z, real, ban);
  for (const [x, z] of [[5, 0], [5, 5.5], [37, 1], [37, 5], [-22.5, -1], [-27, 8], [23, 18.5], [3.8, 21]] as P2[]) pot(b, x, s.at(x, z), z, 0.65);
  bench(b, 22, D, 11.6, 0); bench(b, 25, D, 11.6, 0); bench(b, 34.3, M, -5, -Math.PI / 2); bench(b, -39.3, W, 10, Math.PI / 2); bench(b, 12, M, -1.2, 0);
  for (const [x, z, c] of [[-34, 12, 0xcfc6b0], [-34, 17, 0xcfc6b0], [-40, 18, 0x8a3a30], [10, 22, 0xcfc6b0], [14, 22.5, 0xcfc6b0], [20, 22, 0x3a4a3a], [-12, 2.4, 0xcfc6b0], [-3, 2.4, 0xcfc6b0]] as V3[]) cafeTable(b, x, s.at(x, z), z, c);

  // festoon lights across the west court
  for (let i = 0; i < 5; i++) festoon(b, [-47 + i * 5, W + 7, 22.6], [-42 + i * 4.2, W + 6, 0.5 + i * 0.9], 1.2);

  // Larkin Street arch
  b.at(57.5, E, 13.2, Math.PI / 2, () => entryArch(b, 8.4));
  // Beach Street sign
  b.at(43.6, s.L('ne1'), -39.1, Math.PI, () => {
    b.set(brick(0xd8c0b4)); b.aabb(-2.2, -3, -0.4, 2.2, 1.4, 0.3);
    b.set(STEP); b.aabb(-2.3, 1.4, -0.5, 2.3, 1.55, 0.4, '');
    b.solid(0, -0.05, 4.4, 0.7, -3, 1.55);
    if (!b.lo) wordmark(b, 0, 0.55, 0.3, 3.9, 0.55, 0.08, S('paint', 0xe8e4dc, { glow: 1 }), STEEL);
  });
}

function fountain(b: Builder, x: number, z: number, y: number) {
  const seg = b.q(40, 20, 10);
  const stone = S('concrete', 0x8f8a82, { wear: 0.7 });
  b.solidCyl(x, z, 4.6, y - 1, y + 0.2); b.solidCyl(x, z, 3.4, y - 1, y + 0.65);
  b.set(S('rustic', 0x6e6a66, { wear: 0.7, scale: 0.4 }));
  b.lathe(x, y, z, [[4.7, -0.2], [4.7, 0.18], [4.0, 0.18], [4.0, 0.36], [3.4, 0.36]], seg);
  b.set(stone);
  b.lathe(x, y, z, [[3.45, 0.3], [3.45, 0.68], [3.4, 0.72], [3.0, 0.72], [2.95, 0.68], [2.95, 0.4]], seg);
  b.set(metal(0x3c4a3a, 0.3, 0.08, { wear: 0.2 }));
  b.cyl(x, y + 0.5, z, 2.97, 0.05, seg);
  if (b.lo) return;
  // Ruth Asawa's mermaids on a rock among lily pads
  b.set(S('rock', 0x6a665e, { wear: 0.7 }));
  b.lathe(x, y + 0.5, z, [[1.1, 0], [1.0, 0.3], [0.7, 0.55], [0.3, 0.7], [0.01, 0.72]], 9, { flat: true });
  b.set(BRONZE);
  const r = rng(7);
  for (let i = 0; i < 9; i++) {
    const a = i * 0.7 + r(), d = 1.3 + r() * 0.9;
    b.cyl(x + Math.cos(a) * d, y + 0.5, z + Math.sin(a) * d, 0.25 + r() * 0.2, 0.08 + r() * 0.08, 9);
  }
  for (const k of [0.4, 3.3]) b.at(x, y + 0.95, z, k, () => {
    // reclining mermaid, propped on one arm
    b.tube([0, 0.05, 0.35], [0.35, 0.4, 0.4], 0.19, 8, 0.14);
    b.tube([0.35, 0.4, 0.4], [0.55, 0.68, 0.42], 0.14, 8, 0.16);
    b.sphere(0.56, 0.7, 0.42, 0.16, 8, 0.7);
    b.sphere(0.66, 0.92, 0.44, 0.12, 8, 1.15);
    b.tube([0.62, 1.0, 0.4], [0.45, 0.55, 0.3], 0.12, 6, 0.1);
    b.tube([0, 0.05, 0.35], [-0.6, -0.12, 0.75], 0.19, 8, 0.13);
    b.tube([-0.6, -0.12, 0.75], [-0.95, -0.4, 1.3], 0.13, 8, 0.06);
    b.tube([-0.95, -0.4, 1.3], [-1.1, -0.3, 1.65], 0.06, 6, 0.2);
    b.tube([0.6, 0.68, 0.3], [0.7, 0.0, 0.25], 0.05, 6, 0.04); b.tube([0.5, 0.68, 0.55], [0.3, 0.4, 0.75], 0.05, 6, 0.04);
  });
}

function entryArch(b: Builder, w: number) {
  const hw = w / 2, ph = 3.2;
  for (const s of [-1, 1]) {
    b.set(brick()); b.box(s * hw, -3, 0, 1.0, ph + 3, 1.0);
    b.set(STONE); b.box(s * hw, ph, 0, 1.2, 0.25, 1.2, '');
    b.solid(s * hw, 0, 1, 1, -3, ph);
  }
  const n = b.q(20, 12, 8), P = (t: number, o = 0): V3 => { const a = Math.PI * t; return [-Math.cos(a) * (hw + o), ph + 0.25 + Math.sin(a) * (hw * 0.8 + o), 0]; };
  b.set(S('metal', 0x4a2a24, { rough: 0.5 }));
  for (let i = 0; i < n; i++) {
    b.beam(P(i / n), P((i + 1) / n), 0.18, 0.14);
    b.beam(P(i / n, -0.5), P((i + 1) / n, -0.5), 0.14, 0.1);
    if (b.hi) b.beam(P(i / n, i % 2 ? 0 : -0.5), P((i + 1) / n, i % 2 ? -0.5 : 0), 0.06);
  }
  if (b.lo) return;
  const word = 'GHIRARDELLI SQUARE';
  b.set(S('paint', 0xe0d6c0, { glow: 0.8 }));
  [...word].forEach((ch, i) => {
    if (ch === ' ') return;
    const t = 0.12 + (0.76 * i) / (word.length - 1), p = P(t, 0.08), q = P(t + 0.01, 0.08);
    b.push(); b.move(p[0], p[1], 0); b.rotZ(Math.atan2(q[1] - p[1], q[0] - p[0]));
    flatText(b, ch, 0, 0, 0.1, 0.62);
    b.rotY(Math.PI); flatText(b, ch, 0, 0, 0.1, 0.62);
    b.pop();
  });
}

// ---------------------------------------------------------------- south row
const base = (bot: number, g: (x: number, z: number) => number, o: Omit<BlockSpec, 'bottom' | 'ground'>): BlockSpec => ({ bottom: bot, ground: g, ...o });

function plaque(b: Builder, cx: number, y: number, t: string, w: number) {
  if (b.lo) return;
  b.set(S('plaster', 0xd8ccb0, { glow: 0.4 })); b.aabb(cx - w / 2, y, 0, cx + w / 2, y + 1.1, 0.12, 'k');
  b.set(S('paint', 0x2a2420));
  if (b.hi) flatText(b, t, cx, y + 0.3, 0.13, Math.min(0.55, (w - 0.4) / (t.length * 0.94)));
}

/** Projecting brick pier carrying the building's name. */
function namePier(b: Builder, x0: number, z0: number, x1: number, z1: number, h: number, bot: number, wall: Surf, name: string) {
  b.set(wall); b.aabb(x0, bot, z0, x1, h, z1, 'bkt');
  const p = box2(x0, z0, x1, z1);
  b.set(STONE); b.sweep(p, h - 0.5, [[0, 0], [0.2, 0.1], [0.25, 0.5], [0, 0.5]]);
  b.set(TAR); b.cap(p, h);
  b.at(x1, 0, z0, Math.PI, () => {
    const w = x1 - x0;
    plaque(b, w / 2, h - 2.2, name, w - 0.4);
    if (!b.lo) {
      b.set(STONE);
      b.aabb(0.5, 5, 0, 0.75, h - 3, 0.08, 'k'); b.aabb(w - 0.75, 5, 0, w - 0.5, h - 3, 0.08, 'k');
      b.aabb(0.5, h - 3.2, 0, w - 0.5, h - 2.9, 0.08, 'k');
      for (let y = 6; y < h - 6; y += 4) win(b, w / 2 - 0.55, y, w / 2 + 0.55, y + 2.2, { wall, arch: 1, ring: STONE, cheap: true });
    }
  });
  b.solid((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, bot, h);
}

/** Glazed steel stair tower. */
function stairTower(b: Builder, x0: number, z0: number, x1: number, z1: number, h: number, bot: number) {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
  b.solid(cx, cz, w, d, bot, h, { surface: 'metal' });
  b.set(STEEL);
  b.aabb(x0, bot, z0, x1, 0.3, z1);
  b.aabb(x0 - 0.5, h, z0 - 0.5, x1 + 0.5, h + 0.35, z1 + 0.3, '');
  if (b.lo) { b.set(GLASS); b.aabb(x0, 0.3, z0, x1, h, z1, 'bt'); return; }
  for (const x of [x0, x1]) for (const z of [z0, z1]) b.box(x, 0, z, 0.22, h, 0.22);
  const fl = Math.round(h / 4), fh = h / fl;
  for (let i = 1; i < fl; i++) {
    const y = i * fh;
    b.set(STEEL); b.aabb(x0, y - 0.2, z0, x1, y, z1, '');
    rail(b, [[x1, y, z1], [x1, y, z0], [x0, y, z0], [x0, y, z1]]);
    if (b.hi) {
      b.set(STEEL);
      const sx = i % 2 ? x0 + 0.9 : x1 - 0.9, za = i % 2 ? z0 + 1 : z1 - 1, zb = i % 2 ? z1 - 1 : z0 + 1;
      b.beam([sx, y - fh, za], [sx, y, zb], 1.2, 0.2);
      b.beam([sx + 0.6, y - fh + 1, za], [sx + 0.6, y + 1, zb], 0.05);
    }
  }
  // glass screen on the outer half
  b.walls(box2(x0, z0, x1, z1), 0, (len, i) => {
    const a = i % 2 ? 0 : len * 0.45, c = i % 2 ? len * 0.55 : len;
    for (let k = 0; k < fl; k++) pane(b, a, k * fh + 0.3, c, (k + 1) * fh - 0.2, 0.05, 2, 0.9);
    b.set(STEEL);
    if (b.hi) for (let x = a; x <= c + 0.01; x += (c - a) / 3) b.aabb(x - 0.04, 0, 0, x + 0.04, h, 0.12, 'kbt');
  });
}

function balcony(b: Builder, x0: number, x1: number, y: number, d: number, drop: number) {
  b.solid((x0 + x1) / 2, d / 2, x1 - x0, d, y - 0.4, y, { surface: 'metal' });
  b.set(STEEL); b.aabb(x0, y - 0.4, 0, x1, y, d, 'k');
  b.set(S('wood', 0x6e5a48, { wear: 0.6 })); b.floor(x0 + 0.1, 0, x1 - 0.1, d - 0.1, y + 0.02);
  rail(b, [[x0, y, 0], [x0, y, d - 0.05], [x1, y, d - 0.05], [x1, y, 0]]);
  if (b.lo) return;
  b.set(STEEL);
  const n = Math.round((x1 - x0) / 5);
  for (let i = 0; i <= n; i++) b.box(x0 + 0.2 + ((x1 - x0 - 0.4) * i) / n, -drop, d - 0.2, 0.18, y + drop - 0.4, 0.18);
  if (b.hi) for (let x = x0 + 0.5; x < x1; x += 1.2) b.aabb(x, y - 0.55, 0, x + 0.12, y - 0.4, d, 'kt');
}

function cocoaB(b: Builder, r: R4, zN: number, H: number, bot: number, g: (x: number, z: number) => number, mustTop: number) {
  const [x0, z0, x1, z1] = r, wall = brick(0xf2cdbd);
  b.glow = 0.18;
  const pierX = x0 + 25.5;
  const spec = base(bot, g, {
    h: H, floors: 4, g0: 4.6, wall, bay: 3.4, ww: 1.5, wh: 2.6, seed: 3, top: 'crenel', piers: true,
    win: { arch: 0.4, ring: STONE, ringW: 0.3, cols: 2, rows: 3 },
    topWin: { arch: 1, key: true },
    shop: (f) => (f.side === 'n' ? { arch: 0.5, ring: STONE, awning: 0x4a2c22 } : f.side === 's' ? { arch: 0.4, awning: null } : null),
    hide: (f) => (f.side === 'w' ? 99 : f.side === 'e' ? 99 : -99),
    extra: (f) => { if (f.side === 'n') { stringCourse(b, f.len, H - 1.5, STONE, 0.4, 0.1); } },
  });
  masonry(b, box2(x0, z0, pierX + 4.3, z1), spec);
  // taller eastern bay
  const H2 = H + 2.6;
  masonry(b, box2(pierX + 4.3, z0 - 1, x1, z1), { ...spec, h: H2, floors: 5, g0: 4.6, wh: 2.5, seed: 2, hide: (f) => (f.side === 'w' ? H : f.side === 'e' ? mustTop : -99), extra: (f) => { if (f.side === 'n') stringCourse(b, f.len, H2 - 1.5, STONE, 0.4, 0.1); } });
  namePier(b, pierX, z0 - 2.7, pierX + 4.3, z0, H2 + 1.2, bot, wall, 'COCOA');
  stairTower(b, x0 + 0.2, Math.max(zN, z0 - 5), x0 + 3.6, z0, H - 3, bot);
  stairTower(b, x1 - 4.6, z0 - 4, x1 - 0.3, z0 - 1, H - 2, bot);
  // pergola over the north terrace
  if (!b.lo) b.at(pierX - 1, 0, z0, Math.PI, () => {
    const L = pierX - x0 - 6;
    b.set(STEEL);
    b.aabb(0, 4.2, 4.6, L, 4.5, 4.8, '');
    for (let x = 0; x <= L + 0.1; x += L / 5) b.box(x, -1, 4.7, 0.16, 5.3, 0.16);
    for (let x = 0; x <= L; x += b.hi ? 0.8 : 2.4) b.aabb(x, 4.5, 0, x + 0.1, 4.7, 5.1, 'k');
  });
  b.glow = 0;
  roofClutter(b, x0 + 12, H, z1 - 5, 16, 5, 4);
  // roof penthouse
  b.set(wall); b.box(x0 + 8, H, z0 + 5, 6, 3, 5);
  b.set(STONE); b.box(x0 + 8, H + 3, z0 + 5, 6.4, 0.25, 5.4, '');
  b.solid(x0 + 8, z0 + 5, 6, 5, H, H + 3.2);
  if (!b.lo) { flag(b, pierX + 2, H2 + 1.2, z0 - 1.3, 4, 'flag', 2); }
}

/** The rooftop sign: 46 x 5.8 m letters on an open steel truss, facing north. */
function sign(b: Builder, cx: number, z: number, roof: number, xSplit: number, lowRoof: number) {
  const W = 46, H = 5.8, lift = 6.2, depth = 6;
  const prev = b.glowTint;
  b.at(cx, roof, z, Math.PI, () => {
    // local +x points west; the lower Mustard roof lies at local x < cx - xSplit
    const edge = cx - xSplit;
    const foot = (x: number) => (x < edge - 0.3 ? lowRoof : roof) - roof;
    const steel = S('metal', 0x8a8c8e, { rough: 0.6, wear: 0.5, glow: 0.04 });
    const top = lift + H * 0.62;
    const nb = 15, bw = (W + 1) / nb, X = (i: number) => -W / 2 - 0.5 + i * bw;
    b.set(steel);
    const rows = [0.3, lift * 0.5, lift - 0.1, lift + H * 0.3, top];
    const m = b.q(0.08, 0.11, 0.16);
    for (let i = 0; i <= nb; i++) {
      const x = X(i), f = foot(x);
      if (b.lo && i % 3) continue;
      b.beam([x, f, -0.1], [x, top, -0.1], m * 1.3);
      if (i % 3 === 0) {
        b.beam([x, f, -depth], [x, top, -0.3], m * 1.4);
        if (!b.lo) for (let k = 1; k < rows.length - 1; k++) {
          const y = rows[k], zb = -depth + (depth - 0.3) * ((y - f) / (top - f));
          b.beam([x, y, -0.1], [x, y, zb], m);
          if (b.hi) { const y0 = rows[k - 1]; b.beam([x, y0, -0.1], [x, y, zb], m * 0.7); }
        }
        if (b.hi) { b.box(x, f, -0.1, 0.5, 0.3, 0.5); b.box(x, f, -depth, 0.5, 0.3, 0.5); }
      }
      if (f < -1 && !b.lo && i % 3 === 0) for (let y = f + 3; y < 0; y += 3) b.beam([x, y, -0.1], [x, y, -depth + (depth - 0.3) * ((y - f) / (top - f))], m);
    }
    for (const y of rows) if (!b.lo || y === rows[2]) b.beam([X(0), y, -0.1], [X(nb), y, -0.1], m * 1.2);
    if (!b.lo) for (let i = 0; i <= nb; i += 5) b.beam([X(i), top, -0.1], [X(i), lift + H, -0.1], m);
    // legs over the lower roof
    if (edge > X(0) && lowRoof < roof - 1) for (let y = lowRoof - roof + 3; y < 0; y += 3) b.beam([X(0), y, -0.1], [edge, y, -0.1], m);
    if (b.hi) {
      for (let i = 0; i < nb; i++) for (let k = 0; k < 3; k++) {
        b.beam([X(i), rows[k], -0.15], [X(i + 1), rows[k + 1], -0.15], 0.05);
        if (k < 2) b.beam([X(i + 1), rows[k], -0.15], [X(i), rows[k + 1], -0.15], 0.05);
      }
      // catwalk
      b.aabb(X(0), lift - 0.45, -1.4, X(nb), lift - 0.35, -0.2, '');
      b.beam([X(0), 0.3, -depth * 0.95], [X(nb), 0.3, -depth * 0.95], 0.14);
    } else if (!b.lo) {
      b.with({ ...steel, kind: 'cutout', aux: CUT.xbrace }, () => b.panel(X(0), rows[0], X(nb), rows[2], -0.15, [[0, 0], [nb, 0], [nb, 2], [0, 2]]));
    }
    b.glowTint = 1;
    wordmark(b, 0, lift, 0.05, W, H, 0.45, lamp(0xe8e4dc, 0.55, 5), S('metal', 0x6a6660, { rough: 0.5, glow: 0.2 }), S('metal', 0x8a8680, { glow: 0.15 }));
    b.glowTint = prev;
    b.solid(0, -0.5, W, 1.5, 0, lift + H, { surface: 'metal', walk: false });
    b.light(0, lift + 2, 6, 0xfff4e8, { intensity: 60, range: 40, glare: 0 });
  });
}

function mustard(b: Builder, r: R4, H: number, bot: number, g: (x: number, z: number) => number) {
  const [x0, z0, x1, z1] = r, wall = brick(0xe8c4b4);
  b.glow = 0.15;
  masonry(b, box2(x0, z0, x1, z1), base(bot, g, {
    h: H, floors: 3, g0: 4.2, wall, bay: 3.3, ww: 1.45, wh: 2.4, seed: 5, top: 'crenel',
    win: { arch: 0.35, ring: STONE, ringW: 0.32, cols: 2, rows: 2 },
    topWin: { arch: 1, key: true },
    shop: (f) => (f.side === 'n' ? { arch: 0.4, ring: STONE, awning: null } : f.side === 's' ? { awning: 0x3a3634 } : null),
    hide: (f) => (f.side === 'w' ? 99 : -99),
    extra: (f) => {
      if (f.side === 'n') { stringCourse(b, f.len, H - 1.4, STONE, 0.35, 0.1); balcony(b, 0.5, f.len - 20.8, 4.2, 3.6, 1); balcony(b, f.len - 16, f.len - 0.5, 4.2, 3.6, 1); }
    },
  }));
  namePier(b, x0 + 16.1, z0 - 2.6, x0 + 20.7, z0, H + 1.8, bot, wall, 'MUSTARD');
  b.glow = 0;
  roofClutter(b, x1 - 9, H, z1 - 6, 12, 7, 4);
  flag(b, x0 + 18.4, H + 1.8, z0 - 1.3, 5, 'flag', 2.2);
}

function chocolate(b: Builder, r: R4, H: number, bot: number, g: (x: number, z: number) => number) {
  const [x0, z0, x1, z1] = r, wall = brick(0xe6c2b4), w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  b.glow = 0.15;
  masonry(b, box2(x0, z0, x1, z1), base(bot, g, {
    h: H, floors: 5, g0: 4.1, wall, bay: 4.6, ww: 2.6, wh: 2.7, seed: 7, top: 'none', piers: true, far: 'industrial', noCollide: true,
    win: { arch: 0.3, ring: STONE, ringW: 0.25, cols: 3, rows: 3, style: 2 },
    cheap: (f) => f.side === 's',
    topWin: { arch: 0.6, key: true },
    shop: (f) => (f.side === 's' || f.side === 'e' ? { arch: 0.4, awning: 0x2f4a3a } : null),
    hide: (f) => (f.side === 'n' ? 7 : f.side === 'e' ? 0 : -99),
    extra: (f) => {
      if (f.side === 'n' || f.side === 's') {
        stringCourse(b, f.len, H - 0.3, STONE, 0.4, 0.2);
        // raking parapet and oculus
        b.set(wall);
        const rise = 3.6;
        b.extrude([[0, H], [f.len, H], [f.len, H + 0.6], [f.len / 2, H + rise + 0.6], [0, H + 0.6]], -0.4, 0, { back: true });
        b.set(STONE);
        b.beam([0, H + 0.65, -0.2], [f.len / 2, H + rise + 0.65, -0.2], 0.6, 0.2, true);
        b.beam([f.len / 2, H + rise + 0.65, -0.2], [f.len, H + 0.65, -0.2], 0.6, 0.2, true);
        if (!b.lo) oculus(b, f.len / 2, H + 1.5, 0.8);
      } else dentils(b, f.len, H, wall);
    },
  }));
  corbel(b, [[x0, z0], [x0, z1]], H, wall, STONE, 0.35, false);
  corbel(b, [[x1, z1], [x1, z0]], H, wall, STONE, 0.35, false);
  b.glow = 0;
  gableRoof(b, cx, H, cz, w, d - 0.8, 3.6, S('tar', 0x6a6662, { wear: 0.6 }), wall, 0, { front: false, back: false });
  b.solid(cx, cz, w, d, bot, H + 3.6, { gable: 3.6 / (w / 2) });
  // rooftop monitor
  b.set(S('metal', 0x5a5c5e, { wear: 0.6 })); b.box(cx, H + 2.5, cz, 4, 2.4, 12);
  gableRoof(b, cx, H + 4.9, cz, 4, 12, 1, S('metal', 0x4a4c4e), S('metal', 0x5a5c5e), 0.2);
  b.solid(cx, cz, 4, 12, H, H + 5.5);
}

function oculus(b: Builder, x: number, y: number, r: number) {
  const seg = b.q(20, 10, 8);
  b.push(); b.move(x, y, 0); b.rotX(Math.PI / 2);
  b.set(STONE); b.lathe(0, 0, 0, [[r * 1.35, 0], [r * 1.35, 0.12], [r, 0.15], [r, 0]], seg);
  b.pop();
  b.with({ kind: 'window', aux: 64 + 11, ao: 0.7 }, () => {
    const c = b.vert(x, y, 0.04, 0, 0, 1, 0.5, 0.5), i0 = b.count;
    for (let i = 0; i <= seg; i++) { const a = (i / seg) * Math.PI * 2; b.vert(x + Math.cos(a) * r, y + Math.sin(a) * r, 0.04, 0, 0, 1, 0.5 + Math.cos(a) / 2, 0.5 + Math.sin(a) / 2); }
    for (let i = 0; i < seg; i++) b.tri(c, i0 + i, i0 + i + 1);
  });
  b.set(FRAME); b.aabb(x - 0.04, y - r, 0.04, x + 0.04, y + r, 0.08, 'k'); b.aabb(x - r, y - 0.04, 0.04, x + r, y + 0.04, 0.08, 'k');
}

function link(b: Builder, r: R4, bot: number) {
  const [x0, z0, x1, z1] = r;
  b.walls(box2(x0, z0, x1, z1), 0, (len, i) => agedWall(b, 0, bot, len, 9, brick(0xc8b0a4, { ao: 0.85 }), 0, 30 + i));
  b.set(TAR); b.floor(x0, z0, x1, z1, 9.02);
  b.solid((x0 + x1) / 2, (z0 + z1) / 2, x1 - x0, z1 - z0, bot, 9);
  if (!b.lo) b.at(x1, 0, z0, Math.PI, () => {
    for (const y of [4.2, 8]) { b.set(STEEL); b.aabb(0, y - 0.25, 0, x1 - x0, y, 3, 'k'); rail(b, [[0, y, 3], [x1 - x0, y, 3]]); }
    pane(b, 0.6, 0.1, x1 - x0 - 0.6, 2.6, 0.04, 3);
  });
}

function annex(b: Builder, r: R4, bot: number, g: (x: number, z: number) => number) {
  const [x0, z0, x1, z1] = r;
  masonry(b, box2(x0, z0, x1, z1), base(bot, g, {
    h: 8, floors: 2, g0: 4.2, wall: brick(0xd8c0b8), bay: 3.8, ww: 1.7, wh: 2.3, seed: 9, top: 'corbel',
    win: { arch: 0.5 }, shop: (f) => (f.side === 'e' ? { arch: 0.5 } : null),
    hide: (f) => (f.side === 's' ? 99 : -99), lowerShops: true,
  }));
  roofClutter(b, (x0 + x1) / 2, 8, (z0 + z1) / 2, 10, 8, 3);
}

// ---------------------------------------------------------------- Clock Tower
/** Open dial: raised numerals and hands set straight on the brickwork. */
function dial(b: Builder, x: number, y: number, r: number) {
  const prev = b.glowTint; b.glowTint = 1;
  const num = S('paint', 0xe6e0d2, { glow: 1, wear: 0.2 });
  const stroke = (ax: number, ay: number, bx: number, by: number, w: number, z: number) => {
    const l = Math.hypot(bx - ax, by - ay), nx = (-(by - ay) / l) * w / 2, ny = ((bx - ax) / l) * w / 2;
    b.quad([ax - nx, ay - ny, z], [bx - nx, by - ny, z], [bx + nx, by + ny, z], [ax + nx, ay + ny, z]);
  };
  b.set(num);
  const RN = ['XII', 'I', 'II', 'III', 'IIII', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI'];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    b.push(); b.move(x + Math.sin(a) * r, y + Math.cos(a) * r, 0); b.rotZ(-a);
    const h = r * 0.3;
    if (b.lo) { b.panel(-0.1, -h / 2, 0.1, h / 2, 0.06); b.pop(); continue; }
    const t = RN[i], cw = h * 0.42;
    let ox = -((t.length - 1) * cw) / 2;
    for (const ch of t) {
      const u = cw * 0.45, w = h * 0.13;
      if (ch === 'I') stroke(ox, -h / 2, ox, h / 2, w, 0.06);
      else if (ch === 'V') { stroke(ox - u, h / 2, ox, -h / 2, w, 0.06); stroke(ox, -h / 2, ox + u, h / 2, w, 0.06); }
      else { stroke(ox - u, -h / 2, ox + u, h / 2, w, 0.06); stroke(ox - u, h / 2, ox + u, -h / 2, w, 0.06); }
      ox += cw;
    }
    b.pop();
  }
  const hand = (a: number, L: number, w: number) => {
    b.push(); b.move(x, y, 0); b.rotZ(-a);
    b.extrude([[-w * 0.5, -L * 0.2], [w * 0.5, -L * 0.2], [w * 0.4, L * 0.7], [w, L * 0.75], [0, L], [-w, L * 0.75], [-w * 0.4, L * 0.7]], 0.1, 0.16);
    b.pop();
  };
  hand(-1.05, r * 0.62, r * 0.07); hand(1.05, r * 0.95, r * 0.055);
  b.push(); b.move(x, y, 0); b.rotX(Math.PI / 2); b.cyl(0, 0, 0, r * 0.09, 0.22, 10); b.pop();
  b.glowTint = prev;
}

/** François I style dormer rising through the eaves. */
function dormer(b: Builder, w: number, h: number, d: number) {
  const hw = w / 2;
  b.set(LIME);
  b.aabb(-hw, -0.5, -d, hw, h, 0, 'bkt');
  b.extrude([[-hw - 0.1, h], [hw + 0.1, h], [hw * 0.55, h + 0.7], [0, h + 1.7], [-hw * 0.55, h + 0.7]], -0.35, 0.08, { back: true });
  b.set(SLATE);
  b.quad([hw + 0.1, h, -0.3], [hw + 0.1, h, -d - 1], [0, h + 1.5, -d - 1], [0, h + 1.5, -0.3]);
  b.quad([-hw - 0.1, h, -d - 1], [-hw - 0.1, h, -0.3], [0, h + 1.5, -0.3], [0, h + 1.5, -d - 1]);
  pane(b, -hw * 0.55, 0.3, hw * 0.55, h - 0.3, 0.03, 1);
  if (b.lo) return;
  b.set(LIME);
  b.aabb(-0.06, 0.3, 0, 0.06, h - 0.3, 0.12, 'k'); b.aabb(-hw * 0.55, h * 0.62, 0, hw * 0.55, h * 0.62 + 0.1, 0.12, 'k');
  for (const s of [-1, 1]) {
    b.aabb(s * hw - 0.15, -0.5, -0.1, s * hw + 0.15, h + 0.5, 0.18, 'k');
    b.taper(s * hw, h + 0.5, 0.04, 0.3, 0.3, 0.02, 0.02, 0.9);
  }
  b.aabb(-hw - 0.2, h - 0.1, -0.3, hw + 0.2, h + 0.1, 0.22, 'k');
  b.taper(0, h + 1.5, -0.12, 0.25, 0.25, 0.02, 0.02, 1.1);
  if (b.hi) decal(b, 'rosette', -0.3, h + 0.2, 0.3, h + 0.8, 0.1, { color: 0xe8e0d0, glow: b.glow });
}

function clockTower(b: Builder, r: R4, bot: number, g: (x: number, z: number) => number) {
  const [x0, z0, x1, z1] = r, H = 11.2;
  const wall = brick(0xffd8c4);
  b.glow = 0.3;
  const TW = 6.8, tx = x1 - TW / 2 - 0.2, tz = z1 - TW / 2 - 0.2;
  masonry(b, box2(x0, z0, x1, z1), base(bot, g, {
    h: H, floors: 3, g0: 4.2, wall, trim: LIME, bay: 3.6, ww: 1.7, wh: 2.3, seed: 11, top: 'cornice', quoin: true, far: 'punched',
    win: { arch: 0, casing: 0.28, ring: LIME, ringW: 0.4, cols: 2, rows: 2, frame: S('paint', 0x4a4038), style: 0 },
    shop: (f) => (f.side === 'n' || f.side === 'e' ? { awning: 0x1e2a4a, label: 'CHOCOLATE', fascia: false } : f.side === 's' ? { awning: 0x1e2a4a, fascia: false } : null),
    hide: (f) => (f.side === 'w' ? 0 : -99),
    extra: (f) => {
      if (f.side === 'n' && !b.lo) wordmark(b, f.len / 2, 4.35, 0.15, 8, 1.05, 0.12, lamp(0xfff2e0, 0.5), STEEL);
      if (!b.lo) { stringCourse(b, f.len, H - 1.25, LIME, 0.3, 0.12); if (b.hi) dentils(b, f.len, H - 0.2, LIME, 0.5); }
    },
  }));
  // tourelle on the north-east corner, kept below the clock dials
  tourelle(b, x1 - 0.7, z0 + 0.7, 4.2, H + 1.2, 1.8, wall);

  // tower shaft
  const sh = 15.2, st = 20.4, hw = TW / 2;
  b.at(tx, 0, tz, 0, () => {
    const sq = rect(0, 0, TW, TW);
    b.walls(sq, 0, (len) => {
      b.set(wall);
      if (b.lo) { farWall(b, 0, len, H, sh, wall, 'tall', 1, 1, 2); return; }
      b.panel(0, H, 2.2, sh); b.panel(len - 2.2, H, len, sh);
      winRow(b, 2.2, len - 2.2, H, sh, 1, 1.3, H + 1.2, sh - 0.8, { wall, trim: LIME, arch: 1, ring: LIME, casing: 0.25, cols: 2, rows: 2, key: true });
      quoins(b, len, H + 0.8, sh - 0.4, LIME);
    });
    // clock stage, slightly oversailing
    const cw = TW + 0.4, cs = rect(0, 0, cw, cw);
    b.set(LIME);
    b.sweep(sq, sh - 0.5, [[0, 0], [0.15, 0.1], [0.4, 0.4], [0.45, 0.6], [0.2, 0.7]]);
    b.walls(cs, sh, (len) => {
      b.set(wall); b.panel(0, 0, len, st - sh);
      dial(b, len / 2, 2.45, 1.6);
      b.set(LIME);
      for (const x of [0.45, len - 0.45]) {
        b.aabb(x - 0.45, 0, -0.9, x + 0.45, st - sh, 0.15, 'kb');
        if (b.hi) { b.aabb(x - 0.2, 0.6, 0.15, x + 0.2, st - sh - 0.6, 0.25, 'k'); b.aabb(x - 0.52, 0.1, 0, x + 0.52, 0.5, 0.3, 'k'); b.aabb(x - 0.52, st - sh - 0.5, 0, x + 0.52, st - sh - 0.1, 0.3, 'k'); }
      }
      if (b.hi) {
        // machicolation arcade
        const n = 8, s = len / n;
        for (let i = 0; i < n; i++) {
          const cx = (i + 0.5) * s, rr = s * 0.32, y = st - sh;
          const pts: P2[] = [[cx - s / 2, y - 0.2], [cx - rr, y - 0.2]];
          for (let k = 0; k <= 6; k++) { const a = Math.PI - (k / 6) * Math.PI; pts.push([cx + Math.cos(a) * rr, y + 0.35 + Math.sin(a) * rr]); }
          pts.push([cx + rr, y - 0.2], [cx + s / 2, y - 0.2], [cx + s / 2, y + 0.9], [cx - s / 2, y + 0.9]);
          b.extrude(pts, 0, 0.4);
          b.taper(cx - s / 2 + 0.1, y - 0.7, 0.15, 0.16, 0.2, 0.22, 0.4, 0.5, 0, 0.05, false);
        }
      }
    });
    b.set(LIME);
    if (!b.hi) b.sweep(cs, st - 0.4, [[0, 0], [0.4, 0.5], [0.4, 1.3]]);
    else b.sweep(cs, st - 0.2, [[0.05, 0], [0.05, 1.1]]);
    b.sweep(cs, st + 0.9, cornice(0.6, 0.5, b.lod));
    const eave = st + 1.4;
    b.cap(rect(0, 0, cw + 1.1, cw + 1.1), eave);
    b.walls(rect(0, 0, cw + 0.8, cw + 0.8), eave, (len) => balustrade(b, 0.2, len - 0.2, 0, -0.15, 0.7, LIME, 2.6));

    // steep slate pavilion roof to ~30 m
    const rw = cw - 0.9, rh = 30 - eave - 0.6, tw = 1.2;
    b.set(SLATE);
    b.taper(0, eave, 0, rw + 0.3, rw + 0.3, rw - 0.5, rw - 0.5, 0.6, 0, 0, false);
    b.taper(0, eave + 0.6, 0, rw - 0.5, rw - 0.5, tw, tw, rh - 0.6, 0, 0, false);
    const ya = eave + 0.6, yb = eave + rh, ra = (rw - 0.5) / 2, rb = tw / 2;
    b.set(LIME);
    for (const [sx, sz] of [[1, 1], [1, -1], [-1, 1], [-1, -1]]) {
      b.beam([sx * ra, ya, sz * ra], [sx * rb, yb, sz * rb], 0.16);
      // corner pinnacles
      const px = sx * (cw / 2 + 0.3), pz = sz * (cw / 2 + 0.3);
      b.box(px, eave, pz, 0.5, 1.0, 0.5);
      if (!b.lo) { b.box(px, eave + 1.0, pz, 0.62, 0.12, 0.62, ''); b.taper(px, eave + 1.12, pz, 0.4, 0.4, 0.03, 0.03, 1.3); }
      b.set(STEEL); b.cyl(sx * rb, yb + 0.6, sz * rb, 0.06, 2.2, 5, 0.02); if (b.hi) b.sphere(sx * rb, yb + 1.4, sz * rb, 0.13, 6);
      b.set(LIME);
    }
    b.box(0, yb - 0.1, 0, tw + 0.3, 0.6, tw + 0.3, '');
    b.box(0, yb + 0.5, 0, tw + 0.5, 0.15, tw + 0.5, '');
    for (let i = 0; i < 4; i++) b.at(0, eave + 0.4, 0, (i * Math.PI) / 2, () => b.at(0, 0, ra - 0.2, 0, () => { b.scale(0.85); dormer(b, 1.9, 2.1, 1.8); }));
    b.solid(0, 0, TW, TW, bot, eave);
    b.solidCyl(0, 0, hw, eave, yb, { gable: rh / hw });
  });
  b.glow = 0;
  roofClutter(b, (x0 + x1) / 2 - 2, H, z0 + 8, 8, 8, 2);
}

function tourelle(b: Builder, x: number, z: number, y0: number, y1: number, r: number, wall: Surf) {
  const seg = b.q(20, 12, 8);
  b.set(LIME);
  b.lathe(x, y0 - 2.4, z, b.lo ? [[0.3, 0], [r, 2.4]] : [[0.25, -0.3], [0.4, 0], [0.7, 0.5], [0.75, 0.7], [r * 0.7, 1.3], [r * 0.72, 1.5], [r, 2.1], [r + 0.1, 2.2], [r + 0.1, 2.45], [r, 2.45]], seg);
  b.set(wall); b.cyl(x, y0, z, r, y1 - y0, seg, r, false);
  b.set(LIME);
  if (!b.lo) for (let y = y0 + 3.6; y < y1 - 1; y += 3.5) b.lathe(x, y, z, [[r, 0], [r + 0.1, 0.05], [r + 0.1, 0.25], [r, 0.3]], seg);
  b.lathe(x, y1 - 0.6, z, [[r, 0], [r + 0.2, 0.3], [r + 0.3, 0.6], [r + 0.3, 0.75]], seg);
  // windows facing out over the corner
  for (let k = 0; k < 3; k++) {
    const a = Math.PI * 0.75 + (k - 1) * 0.95;
    b.at(x + Math.sin(a) * (r - 0.02), 0, z + Math.cos(a) * (r - 0.02), a, () => {
      for (let y = y0 + 1; y < y1 - 2.5; y += 3.5) {
        if (b.lo) pane(b, -0.4, y, 0.4, y + 1.8, 0.05, 0);
        else win(b, -0.4, y, 0.4, y + 1.9, { wall, trim: LIME, ring: LIME, arch: 1, casing: 0.15, cheap: true, style: 0 });
      }
    });
  }
  b.set(SLATE);
  b.lathe(x, y1 + 0.15, z, [[r + 0.35, 0], [r * 0.85, 0.7], [r * 0.4, 2.6], [0.05, 4.4]], seg);
  if (!b.lo) { b.set(STEEL); b.lathe(x, y1 + 4.3, z, [[0.08, 0], [0.16, 0.4], [0.05, 0.6], [0.02, 1.8]], 6); }
  b.solidCyl(x, z, r, y0, y1 + 4.4, { gable: 4.4 / r });
}

// ---------------------------------------------------------------- west side
function woolenMill(b: Builder, p: P2[], site: Site) {
  const o = obb(p);
  // obb() folds rotation into +-45 degrees; the long axis runs roughly east-west
  const w = o.w, d = Math.min(o.d, 16.8);
  const cz = (o.d - d) / 2; // keep the south wall on the footprint edge
  const cx = o.cx + cz * Math.sin(o.rot), wz = o.cz + cz * Math.cos(o.rot);
  b.chunk('woolenMill', { hp: 350, surface: 'brick', color: 0x7a5a50 });
  const c = Math.cos(o.rot), s = Math.sin(o.rot);
  const out = (x: number, z: number): P2 => [cx + x * c + z * s, wz - x * s + z * c];
  b.at(cx, 0, wz, o.rot, () => {
    const gr = b.groundRange(0, 0, w, d);
    const y = Math.max(gr.mean, site.L('west') - 0.3);
    const bot = gr.min - y - 6, H = 10.8, rise = 3.2;
    const wall = brick(0xc4b4b0, { wear: 0.7 });
    const dark = brick(0xa89890, { wear: 0.7 });
    const trim = S('concrete', 0x8e867c, { wear: 0.7 });
    b.aoBase = y - 4; b.aoRange = 5; b.aoMin = 0.7;
    b.at(0, y, 0, 0, () => {
      const g = (x: number, z: number) => { const q = out(x, z); return site.at(q[0], q[1]) - y; };
      b.glow = 0.1;
      masonry(b, rect(0, 0, w, d), base(bot, g, {
        h: H, floors: 3, g0: 4.0, wall, trim, bay: 3.1, ww: 1.25, wh: 2.1, seed: 4, top: 'none', noCollide: true, courses: false,
        win: { arch: 0.35, ring: dark, ringW: 0.25, cols: 2, rows: 2, style: 0 },
        topWin: { arch: 1 }, cheap: (f) => f.side === 'w',
        shop: (f) => (f.side === 's' ? { arch: 0.6, ring: dark, awning: 0x3a3634, fascia: false } : null),
        extra: (f) => {
          if (f.side === 'n' || f.side === 's') {
            dentils(b, f.len, H, dark, 0.5);
            b.set(dark); b.sweep([[0, 0], [f.len, 0]], H - 0.5, [[0, 0], [0.12, 0], [0.12, 0.25], [0.3, 0.3], [0.3, 0.5], [0, 0.5]], false);
            if (b.hi) { b.set(STEEL); for (let x = 3; x < f.len - 2; x += 6.2) for (let k = 0; k < 2; k++) b.aabb(x - 0.15, 4.0 + k * 3.4 - 0.15, 0, x + 0.15, 4.0 + k * 3.4 + 0.15, 0.06, 'k'); }
          } else if (!b.lo) {
            win(b, f.len / 2 - 0.5, H + 0.5, f.len / 2 + 0.5, H + 1.9, { wall, trim, arch: 1, ring: dark, cheap: true });
          }
        },
      }));
      // projecting stair bay on the north side
      const bx = w / 2 - 13;
      masonry(b, box2(bx - 4.5, -d / 2 - 3.4, bx + 4.5, -d / 2), base(bot, g, {
        h: H - 0.5, floors: 3, g0: 4.0, wall, trim, bay: 2.8, ww: 1.1, wh: 2.0, seed: 6, top: 'parapet', courses: false, roof: REDROOF,
        win: { arch: 0.35, ring: dark, style: 0 }, hide: (f) => (f.side === 's' ? 99 : -99),
      }));
      b.glow = 0;
      gableX(b, 0, H, 0, w, d, rise, S('tar', 0x6a4c44, { wear: 0.7 }), wall, 0.35);
      gableColX(b, 0, 0, w, d, bot, H, rise);
      for (const x of [-w / 2 + 1, -6, 10]) {
        b.set(dark); b.box(x, H + 1, -1.5, 1.4, rise + 0.6, 1.0);
        b.set(trim); b.box(x, H + rise + 1.6, -1.5, 1.6, 0.25, 1.2, '');
      }
    });
    b.aoRange = 0;
  });
}

function powerHouse(b: Builder, r: R4, bot: number, g: (x: number, z: number) => number) {
  const [x0, z0, xe, z1] = r, x1 = xe - 8.8, H = 10.2, rise = 3.8;
  const w = x1 - x0, d = z1 - z0, cx = (x0 + x1) / 2, cz = (z0 + z1) / 2;
  const wall = brick(0xf0c4b0), plinthS = S('concrete', 0x55524c, { wear: 0.6 });
  b.glow = 0.15;
  const p = box2(x0, z0, x1, z1);
  b.walls(p, 0, (len) => {
    const end = len < 20;
    b.set(plinthS); b.panel(0, bot, len, 1.6);
    if (!b.lo) b.aabb(0, bot, 0, len, 1.6, 0.1, 'kb');
    const n = end ? 4 : 8, m = 1.4, ww = end ? 2.5 : 2.3;
    if (b.lo) farWall(b, 0, len, 1.6, H, wall, 'tall', n, 1, 3);
    else {
      b.set(wall); b.panel(0, 1.6, m, H); b.panel(len - m, 1.6, len, H);
      winRow(b, m, len - m, 1.6, H, n, ww, 2.0, 8.0, { wall, arch: 1, ring: brick(0xc8a090), ringW: 0.4, key: true, cols: 4, rows: 6, depth: 0.5, style: 2 });
      if (b.hi) { // rusticated corner piers
        b.set(wall);
        for (let y = 1.8; y < H - 1.2; y += 0.6) { b.aabb(0, y, 0, 1.1, y + 0.45, 0.12, 'k'); b.aabb(len - 1.1, y, 0, len, y + 0.45, 0.12, 'k'); }
      }
    }
    if (end) {
      b.set(wall);
      b.extrude([[0, H], [len, H], [len, H + 0.8], [len - 1.5, H + 0.8], [len / 2 + 0.8, H + rise + 0.5], [len / 2 - 0.8, H + rise + 0.5], [1.5, H + 0.8], [0, H + 0.8]], -0.45, 0, { back: true });
      b.set(STONE);
      const cap: P2[] = [[0, H + 0.85], [1.5, H + 0.85], [len / 2 - 0.8, H + rise + 0.55], [len / 2 + 0.8, H + rise + 0.55], [len - 1.5, H + 0.85], [len, H + 0.85]];
      for (let k = 0; k < cap.length - 1; k++) b.beam([cap[k][0], cap[k][1], -0.22], [cap[k + 1][0], cap[k + 1][1], -0.22], 0.65, 0.18, true);
      if (!b.lo) {
        oculus(b, len / 2, H + 1.3, 0.75);
        if (b.hi) { b.set(STONE); flatText(b, 'D. GHIRARDELLI CO', len / 2, 9.0, 0.03, 0.6); }
      }
    } else {
      b.set(STONE); b.sweep([[-0.1, 0], [len + 0.1, 0]], H - 1.1, cornice(0.6, 1.0, b.lod), false);
      b.set(wall); b.aabb(0, H - 0.1, -0.4, len, H + 0.8, 0.05, 'b');
      b.set(STONE); b.aabb(0, H + 0.8, -0.45, len, H + 0.95, 0.12, 'b');
      if (b.hi) { b.set(STONE); flatText(b, 'D. GHIRARDELLI CO', len / 2, H + 0.12, 0.07, 0.55); }
    }
  });
  b.glow = 0;
  gableX(b, cx, H + 0.4, cz, w - 0.9, d - 0.6, rise, REDROOF, wall, 0);
  gableColX(b, cx, cz, w, d, bot, H + 0.4, rise);
  // low link toward the Woolen Mill
  b.walls(box2(x0, z1, x0 + 6, z1 + 8), 0, (len, i) => agedWall(b, 0, bot, len, 6, wall, 0, 40 + i));
  b.set(REDROOF); b.floor(x0, z1, x0 + 6, z1 + 8, 6.02);
  b.solid(x0 + 3, z1 + 4, 6, 8, bot, 6);
  // lower east wing
  masonry(b, box2(x1, z0, xe, z0 + 8.2), base(bot, g, {
    h: 7, floors: 1, g0: 7, wall, bay: 3.6, ww: 2, wh: 4.2, seed: 8, top: 'corbel', roof: REDROOF, far: 'tall',
    win: { arch: 1, key: true, cols: 3, rows: 4, style: 2 }, hide: (f) => (f.side === 'w' ? 99 : -99),
  }));
}

// ---------------------------------------------------------------- north side
/** Curtain-glazed storey with deep mullions. */
function glazed(b: Builder, len: number, y0: number, y1: number, bay: number, style = 3) {
  const n = Math.max(1, Math.round(len / bay)), bw = len / n;
  if (b.lo) { farWall(b, 0, len, y0, y1, S('metal', 0x3a3a3a), 'ribbon', n, 1, 4); return; }
  for (let i = 0; i < n; i++) pane(b, i * bw, y0, (i + 1) * bw, y1, -0.25, style, 0.85);
  b.set(STEEL);
  b.aabb(0, y0, -0.3, len, y0 + 0.5, 0.05, 'k'); b.aabb(0, y1 - 0.3, -0.3, len, y1, 0.1, 'k');
  for (let i = 0; i <= n; i++) {
    b.aabb(i * bw - 0.08, y0, -0.3, i * bw + 0.08, y1, 0.15, 'kbt');
    if (b.hi && i < n) b.aabb((i + 0.5) * bw - 0.03, y0, -0.3, (i + 0.5) * bw + 0.03, y1, -0.18, 'kbt');
  }
  if (b.hi) b.aabb(0, y1 - 1.1, -0.3, len, y1 - 1.02, -0.15, 'k');
}

function wurster(b: Builder, r: R4, bot: number, g: (x: number, z: number) => number) {
  const [xa, z0, x1, z1] = r, x0 = xa + 18.8;
  const A = 5.2, H = 9.6, rise = 2.6;
  const wall = brick(0xe0c0b0);
  b.glow = 0.12;
  const p = box2(x0, z0, x1, z1);
  b.walls(p, 0, (len, i, a, c) => {
    const north = c[0] < a[0] - 1, west = c[1] > a[1] + 1;
    b.set(wall); b.panel(0, bot, len, 0);
    const n = Math.round(len / 6.4);
    if (west) { agedWall(b, 0, 0, len, H, wall, 0, 7); return; }
    if (b.lo) farWall(b, 0, len, 0, A, wall, 'arcade', n, 1, 5);
    else shopRow(b, 0, len, 0, A, n, { wall, arch: 0.55, ring: brick(0xb89c90), awning: north ? 0x26304a : null, fascia: false, depth: 0.9, seed: 20 + i });
    glazed(b, len, A, H, 3.2, 3);
    if (!b.lo) { b.set(CONC); b.aabb(-0.3, A - 0.1, -0.3, len + 0.3, A + 0.15, 0.6, ''); rail(b, [[0, A + 0.15, 0.55], [len, A + 0.15, 0.55]], 0.9); }
  });
  b.glow = 0;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
  b.set(STEEL); b.box(cx, H, cz, w + 2.2, 0.3, d + 2.2, '');
  hip(b, cx, H + 0.3, cz, w + 2.4, d + 2.4, rise, CLAY, 4.2, REDROOF);
  b.solid(cx, cz, w, d, bot, H + 0.3 + rise * 0.8);
  roofClutter(b, cx, H + 0.3 + rise, cz, w - 12, d - 10, 7);

  // west annex
  const h2 = 8.4, q = box2(xa, z0 + 1.2, x0, z1 - 1.2);
  b.glow = 0.1;
  masonry(b, q, base(bot, g, {
    h: h2, floors: 2, g0: 4.6, wall, bay: 3.6, ww: 2.2, wh: 2.2, seed: 12, top: 'none', noCollide: true,
    win: { arch: 0.6, cols: 3, rows: 2 }, shop: () => ({ arch: 0.6, awning: 0x2f4a3a }),
    hide: (f) => (f.side === 'e' ? 99 : -99),
  }));
  b.glow = 0;
  hip(b, (xa + x0) / 2, h2, cz, x0 - xa + 1, d - 1.4, 2.2, CLAY, 3.5, REDROOF);
  b.solid((xa + x0) / 2, cz, x0 - xa, d - 2.4, bot, h2 + 1.8);
  // domed canopy at the north-east corner
  const dx = x1 + 1.5, dz = z0 + 6;
  b.set(STEEL); b.cyl(dx, -2, dz, 0.15, 6.5, 8);
  b.lathe(dx, 4.2, dz, [[3, 0], [3, 0.3]], b.q(16, 10, 6));
  b.set(S('metal', 0x6a6c6e, { wear: 0.5 })); b.dome(dx, 4.5, dz, 3, 1.8, b.q(16, 10, 6), b.q(5, 3, 2));
  b.set({ ...STEEL, ao: 0.6 }); b.cap(ngon(dx, dz, 3, 12), 4.2, false);
}

function plazaB(b: Builder, r: R4, bot: number, g: (x: number, z: number) => number) {
  const [x0, z0, x1, z1] = r, H = 4.4, wall = brick(0xdcc0b0);
  b.glow = 0.12;
  masonry(b, box2(x0, z0, x1, z1), base(bot, g, {
    h: H, floors: 1, g0: H, wall, seed: 14, top: 'none', noCollide: true, roof: REDROOF,
    shop: () => ({ awning: 0x2f4a3a }), lowerShops: true,
  }));
  b.glow = 0;
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, w = x1 - x0, d = z1 - z0;
  b.set(S('wood', 0x5a4636)); b.box(cx, H, cz, w + 1.6, 0.25, d + 1.6, '');
  hip(b, cx, H + 0.25, cz, w + 1.8, d + 1.8, 1.0, CLAY, 1.8, REDROOF);
  b.solid(cx, cz, w, d, bot, H + 1.25);
  roofClutter(b, cx, H + 1.25, cz, w - 8, d - 6, 5);
}

function infill(b: Builder, r: R4, bot: number, g: (x: number, z: number) => number) {
  const [x0, z0, x1, z1] = r, H = 4.8, wall = brick(0xd8bcae);
  masonry(b, box2(x0, z0, x1, z1), base(bot, g, {
    h: H, floors: 1, g0: H, wall, seed: 15, top: 'parapet', roof: REDROOF,
    shop: (f) => (f.side === 's' ? null : { arch: 0.3, awning: 0x6a2a26 }),
  }));
  // upper-level kiosk on the roof
  const kx = x0 + 9, kz = (z0 + z1) / 2;
  b.walls(rect(kx, kz, 8, 5), H, (len) => glazed(b, len, 0, 3, 2, 3));
  b.set(STEEL); b.box(kx, H + 3, kz, 9, 0.3, 6, '');
  b.solid(kx, kz, 8, 5, H, H + 3.3);
  b.set(S('metal', 0x6a6c6e, { wear: 0.5 })); b.dome(x1 - 6, H, kz, 2.2, 1.6, b.q(16, 10, 6), b.q(5, 3, 2));
}

function apartment(b: Builder, r: R4, bot: number, g: (x: number, z: number) => number) {
  const [x0, z0, x1, z1] = r, H = 9.4, wall = brick(0xe8c8b8);
  b.glow = 0.12;
  masonry(b, box2(x0, z0, x1, z1), base(bot, g, {
    h: H, floors: 2, g0: 4.6, wall, bay: 3.2, ww: 1.5, wh: 2.6, seed: 16, top: 'corbel', quoin: true,
    win: { arch: 0.4, ring: STONE, ringW: 0.35, cols: 2, rows: 2, style: 0 },
    shop: (f) => (f.side === 'w' || f.side === 's' ? { arch: 0.3, awning: 0x3a3634 } : null),
    hide: (f) => (f.side === 'n' ? 4 : -99), lowerShops: true,
  }));
  b.glow = 0;
  if (!b.lo) for (let i = 0; i < 4; i++) flag(b, x0 + 0.3, H + 0.8, z0 + 1.5 + i * 3.5, 3, i % 2 ? 'pennant' : 'flag', 1.5);
  roofClutter(b, (x0 + x1) / 2, H, (z0 + z1) / 2, 10, 8, 3);
}

function carousel(b: Builder, r: R4, bot: number, g: (x: number, z: number) => number) {
  const [, z0, x1, z1] = r, x0 = x1 - 10.2, wall = brick(0xe0c0b0);
  const A = 3.6, H = 7.2, zc = z0 + 5.5;
  b.glow = 0.12;
  masonry(b, box2(x0, zc, x1, z1), base(bot, g, {
    h: A, floors: 1, g0: A, wall, seed: 17, top: 'none', noCollide: true, bay: 3.4,
    win: { arch: 1, key: true }, lowerShops: true, hide: (f) => (f.side === 's' ? 99 : f.side === 'n' ? 99 : -99),
  }));
  b.walls(box2(x0, zc, x1, z1), A, (len) => glazed(b, len, 0, H - A, 2.5, 3));
  hip(b, (x0 + x1) / 2, H, (zc + z1) / 2 + 0.5, x1 - x0 + 1.4, z1 - zc + 1, 2.2, S('metal', 0x5c6266, { wear: 0.5, glow: 0 }), 4, TAR);
  b.solid((x0 + x1) / 2, (zc + z1) / 2, x1 - x0, z1 - zc, bot, H + 1.5);
  // round carousel pavilion
  const cx = (x0 + x1) / 2, R = 5.6, oct = ngon(cx, zc, R, 12, Math.PI / 12);
  b.set(wall); b.prism(oct, bot, A, { top: false });
  b.set(CONC); b.prism(ngon(cx, zc, R + 0.9, 12, Math.PI / 12), A - 0.3, A, { bottom: true });
  b.walls(oct, A, (len) => { glazed(b, len, 0, H - A + 0.4, 3, 3); });
  if (!b.lo) { const rr = ngon(cx, zc, R + 0.8, 12, Math.PI / 12); rail(b, [...rr, rr[0]].map((q) => [q[0], A, q[1]] as V3)); }
  b.glow = 0;
  const roofS = S('metal', 0x5c6266, { wear: 0.5, glow: 0 });
  b.set(roofS);
  b.lathe(cx, H + 0.4, zc, [[R + 0.9, 0], [R + 0.9, 0.25], [2.4, 2.4]], 12, { flat: true, rot: Math.PI / 12, bottom: true });
  b.with({ kind: 'window', aux: 200, ao: 0.9 }, () => b.lathe(cx, H + 2.8, zc, [[2.3, 0], [2.3, 0.7]], 12, { flat: true, rot: Math.PI / 12 }));
  b.lathe(cx, H + 3.5, zc, [[2.8, 0], [0.05, 1.3]], 12, { flat: true, rot: Math.PI / 12, bottom: true });
  b.solidCyl(cx, zc, R, bot, H + 3, { gable: 0.4 });
}

function gazebo(b: Builder, drop: number) {
  const R = 4.4, rot = Math.PI / 8, y = 4.2, oct = ngon(0, 0, R, 8, rot);
  b.set(brick(0xd0b4a8)); b.prism(ngon(0, 0, R - 0.6, 8, rot), -drop - 5, 0.05, { roof: PAVE });
  b.set(STEEL);
  b.prism(ngon(0, 0, R + 0.2, 8, rot), y - 0.4, y, { bottom: true, roof: S('wood', 0x6e5a48, { wear: 0.6 }) });
  const inner = ngon(0, 0, R - 1, 8, rot);
  for (let i = 0; i < 8; i++) {
    const [x, z] = inner[i], [x2, z2] = inner[(i + 1) % 8];
    b.box(x, 0, z, 0.2, y, 0.2);
    if (b.hi) { b.beam([x, 0.3, z], [x2, y - 0.4, z2], 0.04); b.beam([x2, 0.3, z2], [x, y - 0.4, z], 0.04); }
    b.box(oct[i][0] * 0.96, y, oct[i][1] * 0.96, 0.16, 3.2, 0.16);
  }
  const rr = ngon(0, 0, R + 0.1, 8, rot);
  rail(b, [...rr.slice(1), rr[0]].map((q) => [q[0], y, q[1]] as V3));
  b.set(STEEL); b.prism(ngon(0, 0, R + 0.1, 8, rot), y + 3.1, y + 3.4, { top: false });
  b.set(COPPER);
  b.lathe(0, y + 3.3, 0, [[R + 0.8, 0], [R + 0.8, 0.15], [1.6, 2.3]], 8, { flat: true, rot });
  b.lathe(0, y + 5.6, 0, [[1.5, 0], [1.5, 0.4], [1.8, 0.4], [0.05, 1.5]], 8, { flat: true, rot });
  b.set(S('wood', 0x8a7058, { ao: 0.7, glow: 0.3 }));
  b.lathe(0, y + 3.3, 0, [[R + 0.8, 0], [0.05, 2.8]], 8, { flat: true, rot, inside: true });
  if (!b.lo) {
    b.set(STEEL); b.cyl(0, y + 7, 0, 0.04, 2.4, 5);
    b.extrude([[0, y + 8.6], [1.3, y + 8.6], [1.0, y + 8.9], [1.3, y + 9.2], [0, y + 9.2]], -0.02, 0.02, { back: true });
    b.set(lamp(0xffc890, 1.2));
    for (let i = 0; i < 8; i += 2) b.box(oct[i][0] * 0.6, y + 3.0, oct[i][1] * 0.6, 0.2, 0.25, 0.2, '');
  }
  b.solidCyl(0, 0, R, -drop - 5, y, { surface: 'metal' });
  b.solidCyl(0, 0, R, y + 3.1, y + 6.5, { gable: 0.6, surface: 'metal' });
}

export const ghirardelli: LandmarkDef = {
  id: 'ghirardelli', lod: [260, 1100], fragility: 1,
  exclude: [[-53, 34, 12]],
  views: [
    { name: 'hero', eye: toWorld(22, 20, -108), at: toWorld(8, 11, 24), fov: 40 },
    { name: 'plaza', eye: toWorld(32, 5, -7.5), at: toWorld(17, 9, 24), fov: 66 },
    { name: 'clockTower', eye: toWorld(88, 22, 72), at: toWorld(47, 17, 36), fov: 45 },
    { name: 'air', eye: toWorld(-10, 85, -120), at: toWorld(-4, 0, 5), fov: 50 },
  ],
  build,
};
