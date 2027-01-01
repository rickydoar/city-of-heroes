import { Buildings, BF, EF, Terrain } from './data';
import { Geo, MODE, rng } from './mesh';
import { STYLES, ST, M, Style, TOWER_LOOKS, TowerLook } from './styles';
import { massingOf, insetRing, Massing } from './tiers';

export interface Shop { trade: number; bg: number; fg: number; awning: number }
export let SHOPS: Shop[] = [];
export function setShops(s: Shop[]) { SHOPS = s; }

const GENERIC_TOWERS: TowerLook[] = [
  { wall: 0x8a9096, glass: 0x6c8294, pattern: 0, bay: 1.5, ww: 0.94, wh: 0.82, mat: M.metal },
  { wall: 0x5a6066, glass: 0x58707e, pattern: 0, bay: 1.6, ww: 0.92, wh: 0.78, mat: M.metal },
  { wall: 0xb0aca4, glass: 0x4c5860, pattern: 1, bay: 1.8, ww: 0.55, wh: 0.75, mat: M.panel },
  { wall: 0x9a948a, glass: 0x46505a, pattern: 2, bay: 2.6, ww: 0.66, wh: 0.56, mat: M.panel },
  { wall: 0x7c746c, glass: 0x5a6064, pattern: 3, bay: 1.8, ww: 0.95, wh: 0.55, mat: M.granite },
  { wall: 0xa4a8a4, glass: 0x6a8a84, pattern: 0, bay: 1.8, ww: 0.95, wh: 0.9, mat: M.metal },
  { wall: 0x6a5c50, glass: 0x84725c, pattern: 0, bay: 1.5, ww: 0.9, wh: 0.72, mat: M.metal },
  { wall: 0xc4c2bc, glass: 0x587088, pattern: 5, bay: 3.0, ww: 0.9, wh: 0.7, mat: M.panel },
  { wall: 0x8e6e5e, glass: 0x40484e, pattern: 2, bay: 3.0, ww: 0.6, wh: 0.6, mat: M.granite },
  { wall: 0x5e5a58, glass: 0x4a5660, pattern: 1, bay: 2.2, ww: 0.62, wh: 0.82, mat: M.granite },
  { wall: 0xb8a890, glass: 0x44484c, pattern: 4, bay: 2.8, ww: 0.52, wh: 0.64, mat: M.stone },
  { wall: 0xc8c0b0, glass: 0x40464c, pattern: 2, bay: 2.4, ww: 0.5, wh: 0.6, mat: M.stone },
  { wall: 0xa8a8a4, glass: 0x50606c, pattern: 3, bay: 1.5, ww: 0.96, wh: 0.62, mat: M.concrete },
  { wall: 0x707478, glass: 0x68809a, pattern: 5, bay: 2.4, ww: 0.88, wh: 0.78, mat: M.metal },
  { wall: 0x9a8a78, glass: 0x4a5054, pattern: 1, bay: 2.0, ww: 0.6, wh: 0.7, mat: M.stone },
  { wall: 0xb4b0a8, glass: 0x5c7080, pattern: 5, bay: 3.2, ww: 0.8, wh: 0.72, mat: M.concrete },
];
export const GLASS_TINTS = [...TOWER_LOOKS.map((t) => t?.glass ?? 0x607080), ...GENERIC_TOWERS.map((t) => t.glass)];

export interface Look {
  st: Style; si: number; mat: number; col: number; trim: number; raw: boolean; photo: number; shop: boolean;
  fh: number; bay: number; ww: number; wh: number; frame: number; orn: number; seed: number; roof: number; roofCol: number;
  tower: TowerLook | null; gi: number; core: boolean;
  /** Height of the ground storey, where the window grid starts. */
  gh: number; floors: number; relief: number;
}

const ROOFS = [0x8a8782, 0x9c9890, 0x6e6c6a, 0x7a7672, 0xa8a49c, 0x5e5c5a, 0x8c847a];
const isRaw = (m: number) => m === M.brick || m === M.brick2 || m === M.brick3 || m === M.clay || m === M.planks;

export function lookOf(b: Buildings, i: number): Look {
  const si = b.style[i], st = STYLES[si], seed = b.seed[i], h = b.h[i];
  const r = rng(i * 7 + seed);
  let mat: number = st.mats[Math.floor(r() * st.mats.length)];
  let col = st.pal[b.color[i] % st.pal.length];
  const raw = isRaw(mat);
  if (raw && !st.raw) col = 0xe8e0d8;
  const trim = st.trim[Math.floor(r() * st.trim.length)];
  let photo = -1, tower: TowerLook | null = TOWER_LOOKS[b.look[i]] ?? null, gi = b.look[i];
  const pick = r();
  if (!tower) {
    let k = -1;
    if (si === ST.GLASS) k = [0, 1, 5, 6, 7, 13][Math.floor(pick * 6)];
    else if (si === ST.CONC && h > 36) k = [2, 3, 4, 8, 9, 12, 14, 15][Math.floor(pick * 8)];
    else if (si === ST.STONE && h > 45) k = [10, 11, 10, 14][Math.floor(pick * 4)];
    else if (si === ST.MODERN && h > 40) k = [7, 15, 12, 13][Math.floor(pick * 4)];
    if (k >= 0) { tower = GENERIC_TOWERS[k]; gi = TOWER_LOOKS.length + k; }
    else if (st.facades && ((si === ST.CONC && h > 20) || (si === ST.MODERN && h > 28)) && r() < 0.5)
      photo = st.facades[Math.floor(r() * st.facades.length)];
  }
  if (tower) { col = tower.wall; mat = tower.mat; }
  const shop = (b.flags[i] & BF.SHOP) !== 0 && h > 6.5 && b.minh[i] === 0 && (si === ST.CHINA || !!tower || photo >= 0 || r() < 0.7);
  let fh = st.floor;
  const gh = shop ? 4.4 : 0;
  const avail = h - gh;
  const nf = Math.max(1, Math.round(avail / fh));
  fh = Math.min(12, Math.max(2.6, avail / nf));
  if (avail < 2.6) fh = 2.6;
  if (tower) fh = Math.max(3.6, Math.min(4.2, fh));
  fh = Math.round(fh * 20) / 20;
  const frame = st.room === 0 ? (si === ST.MODERN ? 2 : 1) : st.room === 1 ? 2 : st.room === 2 ? 3 : 0;
  const orn = st.orn ?? 1;
  const q8 = (x: number) => Math.round(x * 255) / 255;
  let ww = q8(st.winW * (0.85 + r() * 0.3)), wh = q8(st.winH * (0.92 + r() * 0.14)), bay = Math.round(st.bay * (0.85 + r() * 0.35) * 20) / 20;
  if (tower) { ww = q8(tower.ww); wh = q8(tower.wh); bay = Math.round(tower.bay * 20) / 20; }
  const floors = Math.max(1, Math.floor((h - gh) / fh + 0.25));
  const relief = Math.floor(r() * 4);
  const roof = st.roofMat === M.roof && r() < 0.4 ? M.gravel : st.roofMat;
  return { st, si, mat, col, trim, raw: raw && !tower, photo, tower, gi, core: (b.flags[i] & BF.CORE) !== 0, shop, fh, bay, ww, wh, gh, floors, relief, frame, orn, seed, roof, roofCol: ROOFS[Math.floor(r() * ROOFS.length)] };
}

let towers = new Uint8Array(0);
export function isTower(b: Buildings, i: number) {
  if (towers.length !== b.count) towers = new Uint8Array(b.count);
  if (!towers[i]) towers[i] = lookOf(b, i).tower ? 2 : 1;
  return towers[i] === 2;
}

export function inPoly(v: ArrayLike<number>, o: number, n: number, x: number, z: number) {
  let c = false;
  for (let i = 0, j = n - 1; i < n; j = i++) {
    const xi = v[(o + i) * 2], zi = v[(o + i) * 2 + 1], xj = v[(o + j) * 2], zj = v[(o + j) * 2 + 1];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}

/** A wall frame: origin at the left end seen from outside, t along the wall, n outward. */
export class Wall {
  constructor(public x: number, public z: number, public tx: number, public tz: number, public len: number, public y0: number) {}
  get nx() { return -this.tz; }
  get nz() { return this.tx; }
  X(u: number, d = 0) { return this.x + this.tx * u - this.tz * d; }
  Z(u: number, d = 0) { return this.z + this.tz * u + this.tx * d; }
  /** Front-facing rect at depth d (positive outward). */
  rect(g: Geo, u0: number, v0: number, u1: number, v1: number, d = 0, ao0 = 255, ao1 = ao0, unit = false) {
    g.N(this.nx, 0, this.nz);
    const y = this.y0;
    const a = unit ? 0 : u0, b = unit ? 1 : u1, c = unit ? 0 : v0, e = unit ? 1 : v1;
    const i = g.v(this.X(u0, d), y + v0, this.Z(u0, d), a, c, ao0);
    g.v(this.X(u1, d), y + v0, this.Z(u1, d), b, c, ao0);
    g.v(this.X(u1, d), y + v1, this.Z(u1, d), b, e, ao1);
    g.v(this.X(u0, d), y + v1, this.Z(u0, d), a, e, ao1);
    g.quad(i);
  }
  P(u: number, v: number, d: number) { return [this.X(u, d), this.y0 + v, this.Z(u, d)]; }
  /** Box protruding from the wall. */
  slab(g: Geo, u0: number, u1: number, v0: number, v1: number, d0: number, d1: number, bottom = true) {
    const um = (u0 + u1) / 2, dm = (d0 + d1) / 2;
    g.box(this.X(um, dm), this.Z(um, dm), this.tx, this.tz, (u1 - u0) / 2, (d1 - d0) / 2, this.y0 + v0, this.y0 + v1, (bottom ? 0 : 1) | (d0 <= 0.01 ? 4 : 0));
  }
  /** Cheaper protrusion: front, top, bottom and optionally ends. */
  ledge(g: Geo, u0: number, u1: number, v0: number, v1: number, d: number, ends = true) {
    this.rect(g, u0, v0, u1, v1, d);
    g.face([...this.P(u0, v1, d), ...this.P(u1, v1, d), ...this.P(u1, v1, 0), ...this.P(u0, v1, 0)]);
    g.face([...this.P(u0, v0, 0), ...this.P(u1, v0, 0), ...this.P(u1, v0, d), ...this.P(u0, v0, d)], 120);
    if (ends) {
      g.face([...this.P(u0, v0, 0), ...this.P(u0, v0, d), ...this.P(u0, v1, d), ...this.P(u0, v1, 0)], 200);
      g.face([...this.P(u1, v0, d), ...this.P(u1, v0, 0), ...this.P(u1, v1, 0), ...this.P(u1, v1, d)], 200);
    }
  }
  reveal(g: Geo, u0: number, v0: number, u1: number, v1: number, dep: number, ao = 90) {
    g.face([...this.P(u0, v0, 0), ...this.P(u0, v0, -dep), ...this.P(u0, v1, -dep), ...this.P(u0, v1, 0)], ao);
    g.face([...this.P(u1, v0, -dep), ...this.P(u1, v0, 0), ...this.P(u1, v1, 0), ...this.P(u1, v1, -dep)], ao);
    g.face([...this.P(u0, v0, 0), ...this.P(u1, v0, 0), ...this.P(u1, v0, -dep), ...this.P(u0, v0, -dep)], 220);
    g.face([...this.P(u0, v1, -dep), ...this.P(u1, v1, -dep), ...this.P(u1, v1, 0), ...this.P(u0, v1, 0)], 110);
  }
}

export interface MeshOpts { lod: 0 | 1 | 2; maxDetailH?: number }

export type EdgeKind = 'street' | 'shop' | 'side' | 'party';
/** Classification of internal edge e (vertex e -> e+1). */
export function edgeKind(b: Buildings, i: number, e: number, L: Look, len: number): EdgeKind {
  const ef = b.ef[b.vstart[i] + e];
  const street = e === b.front[i] || (ef & EF.STREET) !== 0;
  if (street) return L.shop && len >= 2.2 && (!(L.tower || L.photo >= 0) || len > 6) ? 'shop' : 'street';
  return ef & EF.PARTY ? 'party' : 'side';
}

function wallsOf(V: ArrayLike<number>, vo: number, n: number, base: number) {
  const walls: Wall[] = [];
  for (let e = 0; e < n; e++) {
    // ring is CCW in (x,z); outward is (dz,-dx). Seen from outside, left->right runs from e+1 to e.
    const a = (vo + e) * 2, c = (vo + ((e + 1) % n)) * 2;
    const dx = V[a] - V[c], dz = V[a + 1] - V[c + 1], len = Math.hypot(dx, dz) || 1e-3;
    walls.push(new Wall(V[c], V[c + 1], dx / len, dz / len, len, base));
  }
  return walls;
}

function cap(g: Geo, b: Buildings, i: number, V: ArrayLike<number>, vo: number, y: number, down = false) {
  g.N(0, down ? -1 : 1, 0);
  const s0 = g.n, n = b.nv[i];
  for (let k = 0; k < n; k++) { const x = V[(vo + k) * 2], z = V[(vo + k) * 2 + 1]; g.v(x, y, z, x, -z); }
  for (let t = b.istart[i]; t < b.istart[i + 1]; t += 3) {
    const A = b.tri[t], B = b.tri[t + 1], C = b.tri[t + 2];
    const ax = V[(vo + A) * 2], az = V[(vo + A) * 2 + 1];
    const cr = (V[(vo + B) * 2] - ax) * (V[(vo + C) * 2 + 1] - az) - (V[(vo + B) * 2 + 1] - az) * (V[(vo + C) * 2] - ax);
    if (cr < 0 !== down) g.tri(s0 + A, s0 + B, s0 + C); else g.tri(s0 + A, s0 + C, s0 + B);
  }
}

export function emitBuilding(g: Geo, b: Buildings, T: Terrain, i: number, o: MeshOpts) {
  const L = lookOf(b, i), st = L.st;
  const vo = b.vstart[i], n = b.nv[i], V = b.v;
  const base = b.base[i], h = b.h[i], minh = b.minh[i], top = base + h;
  const bot = minh > 0 ? base + minh : base - b.drop[i] - 1.5;
  const flags = b.flags[i], front = b.front[i];
  const r = rng(i * 31 + 7);
  const lod = o.lod;
  g.seed = L.seed; g.ao = 255;

  const wallMat = (aux = 0) => g.set(L.raw ? MODE.RAW : MODE.MAT, L.mat, L.col, aux);
  const trimMat = () => g.set(MODE.MAT, L.si === ST.GLASS || L.si === ST.MODERN ? M.metal : M.plaster, L.trim);
  const facade = (w: Wall, blank: boolean, shop: boolean, hTop = h) => {
    g.w = w.len; g.top = hTop;
    if (L.tower && !blank) {
      const t = L.tower; g.top = hTop + L.gi * 1000;
      g.set(MODE.TOWER, t.mat, t.wall, t.pattern | (L.gh > 0 ? 8 : 0)).grid(Math.round(L.bay * 20), Math.round(L.fh * 20), Math.round(L.ww * 255), Math.round(L.wh * 255));
    } else if (L.photo >= 0 && !blank) g.set(MODE.PHOTO, L.photo, L.col, (L.si === ST.GLASS ? 1 : 0) | (shop ? 8 : 0));
    else if (L.si === ST.GARAGE && !blank) g.set(MODE.GARAGE, 0, L.col);
    else {
      g.set(MODE.FACADE, L.mat, L.col, st.room | (L.raw ? 4 : 0) | (shop ? 8 : 0) | (L.frame << 4) | (st.bands ? 64 : 0) | (blank ? 128 : 0));
      g.grid(Math.round(L.bay * 20), Math.round(L.fh * 20), Math.round(L.ww * 255), Math.round(L.wh * 255));
    }
  };
  const roofMat = () => {
    const raw = L.roof === M.clay || L.roof === M.corrugated;
    g.w = 0; g.top = 0; g.grid(0, 0, 0, 0);
    g.set(raw ? MODE.RAW : MODE.MAT, L.roof, raw ? 0xb0b0b0 : L.roofCol);
  };
  const pitched = (flags & BF.PITCH) !== 0 && n === 4;
  const walls = wallsOf(V, vo, n, base);
  const gh = L.gh, nf = L.floors;
  const detail = lod === 0;
  const maxDetail = o.maxDetailH ?? (L.core ? 80 : 48);
  const tall = L.photo >= 0 || !!L.tower;
  const mass = massingOf(b, i);

  if (mass && L.tower) {
    mass.tiers.forEach((t, ti) => {
      const tw = ti === 0 ? walls : wallsOf(t.v, 0, n, base);
      const y0 = ti === 0 ? bot - base : t.y0;
      for (let e = 0; e < n; e++) {
        const w = tw[e], ef = ti === 0 ? b.ef[vo + e] : 0;
        if (ef & EF.HIDDEN && lod > 0) continue;
        const kind = edgeKind(b, i, e, L, walls[e].len), shop = ti === 0 && kind === 'shop';
        const blank = (ef & EF.HIDDEN) !== 0 || w.len < 2.2;
        let from = y0;
        if (shop && detail) { storefront(g, w, L, y0, r, true, T); from = 4.4; }
        else if (shop && lod < 2) {
          g.w = w.len; g.top = h; g.set(MODE.FACADE, M.granite, 0x55565a, 1 | 8).grid(60, 80, 128, 128);
          w.rect(g, 0, y0, w.len, 4.4, 0, 160, 230); from = 4.4;
        }
        facade(w, blank, false, t.y1);
        w.rect(g, 0, from, w.len, t.y1, 0, ti === 0 && !shop ? 190 : 255, 255);
        if (detail && !blank && w.len > 4) towerDetail(g, w, L, t.y1, Math.max(from, 0));
        else if (lod === 1 && mass.tiers.length > 1 && w.len > 4 && ti < mass.tiers.length - 1) {
          g.set(MODE.MAT, L.tower!.mat, L.tower!.wall); w.ledge(g, 0, w.len, t.y1 - 1, t.y1 + 0.8, 0.4, false);
        }
      }
      roofMat(); cap(g, b, i, t.v, 0, base + t.y1);
    });
    if (minh > 0 && lod < 2) { g.set(MODE.MAT, M.concrete, 0x777777); cap(g, b, i, V, vo, bot, true); }
    crown(g, b, i, L, mass, lod, r);
    return;
  }

  for (let e = 0; e < n; e++) {
    const w = walls[e], ef = b.ef[vo + e];
    if (ef & EF.HIDDEN && lod > 0) continue;
    const party = (ef & EF.PARTY) !== 0;
    const isFront = e === front, street = isFront || (ef & EF.STREET) !== 0;
    const shop = L.shop && street;
    const v0 = bot - base;
    const blank = (party && (h < 14 || (ef & EF.HIDDEN) !== 0)) || w.len < 2.2;

    const geometric = detail && !blank && !tall && L.si !== ST.GARAGE && minh === 0 && (street || (L.core && w.len > 5)) && h <= maxDetail;
    if (!geometric) {
      if (detail && tall && shop && w.len > 6) {
        storefront(g, w, L, v0, r, true, T);
        facade(w, blank, false); w.rect(g, 0, 4.4, w.len, h);
      } else if (L.tower && shop && !blank && lod < 2) {
        facade(w, blank, false); w.rect(g, 0, 4.4, w.len, h);
        g.w = w.len; g.top = h; g.set(MODE.FACADE, M.granite, 0x55565a, 1 | 8).grid(60, 80, 128, 128);
        w.rect(g, 0, v0, w.len, 4.4, 0, 160, 230);
      } else if (gh > 0 && !shop && !blank && !tall && L.si !== ST.GARAGE) {
        facade(w, true, false); w.rect(g, 0, v0, w.len, gh, 0, 160, 240);
        facade(w, false, true); w.rect(g, 0, gh, w.len, h);
      } else {
        facade(w, blank, shop);
        if (lod < 2 && h > 8 && v0 < 0) { w.rect(g, 0, v0, w.len, 6, 0, 150, 255); w.rect(g, 0, 6, w.len, h); }
        else w.rect(g, 0, v0, w.len, h, 0, lod < 2 ? 170 : 200, 255);
      }
      if (detail && tall && !blank && w.len > 4) towerDetail(g, w, L, h, shop && w.len > 6 ? 4.4 : Math.max(0, minh));
      continue;
    }

    // ---------- geometric facade
    const nb = Math.max(1, Math.floor(w.len / L.bay + 0.5)), bw = w.len / nb;
    const ww = L.ww * bw, wh = L.wh * L.fh, sill = (1 - L.wh) * 0.55 * L.fh;
    const dep = L.orn >= 2 ? 0.3 : 0.24;
    const fine = L.core || isFront;
    const house = (L.si === ST.VIC || L.si === ST.STUCCO || L.si === ST.MEDIT || L.si === ST.HOUSE) && !shop;
    if (shop) storefront(g, w, L, v0, r, false, T);
    else { wallMat(); g.w = w.len; g.top = h; w.rect(g, 0, v0, w.len, 0, 0, 140, 190); }

    // ground-floor door / garage for houses
    let doorAt = -1;
    if (!shop && isFront && w.len > 4) {
      doorAt = bw * (Math.floor(nb / 2) + 0.5);
      if (house && L.si !== ST.VIC && w.len > 6.5) {
        const gu = w.len * 0.3;
        const ggy = T.height(w.X(gu, 0.5), w.Z(gu, 0.5)) - base;
        g.set(MODE.MAT, M.metal, 0x9a968e, 3); w.rect(g, gu - 1.25, ggy - 0.2, gu + 1.25, ggy + 2.2, 0.03);
        trimMat(); w.slab(g, gu - 1.4, gu + 1.4, ggy + 2.2, ggy + 2.35, 0, 0.1);
        doorAt = w.len * 0.75;
      }
      const dy = T.height(w.X(doorAt, 0.5), w.Z(doorAt, 0.5)) - base;
      const lift = L.si === ST.VIC ? Math.max(dy + 0.3, Math.min(1.2, dy + 1.2)) : dy;
      const dw = house ? 0.55 : 0.9, dh = house ? 2.3 : 2.8;
      g.set(MODE.MAT, M.planks, [0x4a2e24, 0x24382e, 0x2a3040, 0x5a2020, 0x3a3a3a][L.seed % 5]); w.rect(g, doorAt - dw, lift, doorAt + dw, lift + dh, 0.03);
      g.set(MODE.GLASS, st.room, L.col, 2).grid(17, 3, 0, 120); g.w = dw * 2; g.top = 0.5; w.rect(g, doorAt - dw, lift + dh, doorAt + dw, lift + dh + 0.5, 0.03, 255, 255, true);
      trimMat(); w.slab(g, doorAt - dw - 0.18, doorAt - dw, lift, lift + dh + 0.5, 0, 0.2, false); w.slab(g, doorAt + dw, doorAt + dw + 0.18, lift, lift + dh + 0.5, 0, 0.2, false);
      w.slab(g, doorAt - dw - 0.3, doorAt + dw + 0.3, lift + dh + 0.5, lift + dh + 0.75, 0, 0.35);
      if (lift - dy > 0.25) { // stoop
        g.set(MODE.MAT, M.concrete, 0x9a958c);
        const steps = Math.ceil((lift - dy) / 0.2);
        for (let s = 0; s < steps; s++) w.slab(g, doorAt - 0.75, doorAt + 0.75, dy - 1, lift - s * 0.2, 0, 0.6 + s * 0.28, false);
      }
    }

    let yEnd = gh;
    for (let f = 0; f < nf; f++) {
      const fy = gh + f * L.fh;
      if (fy + L.fh > h + 0.8) break;
      const fy1 = (yEnd = Math.min(h, fy + L.fh));
      const wy0 = fy + sill, wy1 = Math.min(fy1 - 0.1, wy0 + wh);
      const floorLit = 40 + ((r() * 130) | 0);
      wallMat();
      const ao = f === 0 && !shop ? 190 : 255;
      w.rect(g, 0, fy, w.len, wy0, 0, ao, 255);
      w.rect(g, 0, wy1, w.len, fy1);
      let u = 0;
      for (let k = 0; k < nb; k++) {
        const c = (k + 0.5) * bw, a0 = c - ww / 2, a1 = c + ww / 2;
        const blocked = f === 0 && !shop && doorAt >= 0 && (Math.abs(c - doorAt) < 1.6 || (house && L.si !== ST.VIC && isFront));
        if (blocked) continue;
        wallMat();
        if (a0 > u) w.rect(g, u, wy0, a0, wy1);
        u = a1;
        w.reveal(g, a0, wy0, a1, wy1, dep, 150);
        g.set(MODE.GLASS, st.room, L.col, L.frame).grid((r() * 255) | 0, (f * 7 + k) & 255, 0, floorLit);
        g.w = ww; g.top = wy1 - wy0;
        w.rect(g, a0, wy0, a1, wy1, -dep, 255, 255, true);
        if (f < 8 && fine) { // sash rail in front of the glass
          g.set(MODE.MAT, M.plaster, L.frame === 1 ? 0xc8c4ba : 0x2c2e30);
          const ry = wy0 + (wy1 - wy0) * (L.frame === 1 ? 0.5 : 0.72);
          w.rect(g, a0, ry - 0.04, a1, ry + 0.04, -dep + 0.05);
          g.face([...w.P(a0, ry - 0.04, -dep), ...w.P(a1, ry - 0.04, -dep), ...w.P(a1, ry - 0.04, -dep + 0.05), ...w.P(a0, ry - 0.04, -dep + 0.05)], 120);
        }
        surround(g, w, L, a0, wy0, a1, wy1, fine && f < 10, f);
      }
      wallMat();
      if (u < w.len) w.rect(g, u, wy0, w.len, wy1);
      if (f > 0 && ((st.bands && (f === 1 || f === nf - 1 || L.si === ST.STONE || L.si === ST.CIVIC)) || (L.relief === 2 && L.core))) {
        trimMat(); w.ledge(g, 0, w.len, fy - 0.1, fy + 0.14, L.relief === 2 ? 0.22 : 0.14, false);
      }
    }
    if (yEnd < h) { wallMat(); w.rect(g, 0, yEnd, w.len, h); }

    // pilasters between bays
    if (street && nb >= 2 && h > 9 && !house && (L.relief === 1 || (L.relief === 3 && L.core) || L.si === ST.CIVIC)) {
      const pw = Math.min(0.45, ((bw - ww) / 2) * 0.8), every = L.relief === 3 ? 2 : 1, d = L.si === ST.CIVIC ? 0.45 : 0.2;
      if (L.relief === 3) trimMat(); else wallMat();
      for (let k = 0; k <= nb; k += every) w.ledge(g, Math.max(0, k * bw - pw), Math.min(w.len, k * bw + pw), Math.max(gh, L.fh), yEnd, d);
    }
    if (L.si === ST.VIC && isFront) { trimMat(); w.slab(g, 0, 0.22, 0, h - 0.6, 0, 0.08); w.slab(g, w.len - 0.22, w.len, 0, h - 0.6, 0, 0.08); }
  }

  // ---------- roof
  g.w = 0; g.top = 0; g.grid(0, 0, 0, 0);
  if (pitched) pitchedRoof(g, walls, L, h, (flags & BF.HIP) !== 0, lod);
  else {
    roofMat(); cap(g, b, i, V, vo, top);
    if (minh > 0 && lod < 2) { g.set(MODE.MAT, M.concrete, 0x777777); cap(g, b, i, V, vo, bot, true); }
    if (lod < 2 || h > 60) roofBoxes(g, b, i, walls, L, top, r);
  }
}

function surround(g: Geo, w: Wall, L: Look, a0: number, y0: number, a1: number, y1: number, fine: boolean, f: number) {
  if (L.orn === 0) return;
  g.set(MODE.MAT, L.orn === 3 ? M.stone : M.plaster, L.trim);
  w.ledge(g, a0 - 0.1, a1 + 0.1, y0 - 0.12, y0, 0.12, fine);
  if (!fine || L.orn < 2) return;
  const m = (a0 + a1) / 2;
  if (L.orn === 2 || L.si !== ST.BRICK) { w.rect(g, a0 - 0.14, y0, a0, y1, 0.04); w.rect(g, a1, y0, a1 + 0.14, y1, 0.04); }
  if (L.orn === 2) { w.rect(g, a0 - 0.14, y1, a1 + 0.14, y1 + 0.2, 0.04); w.ledge(g, a0 - 0.24, a1 + 0.24, y1 + 0.2, y1 + 0.3, 0.16, false); }
  else {
    w.ledge(g, a0 - 0.15, a1 + 0.15, y1, y1 + 0.28, 0.07, false);
    if (f < 6) w.ledge(g, m - 0.13, m + 0.13, y1 - 0.04, y1 + 0.36, 0.13);
    if (f === 0 || (L.si === ST.STONE && f % 4 === 1)) w.ledge(g, a0 - 0.25, a1 + 0.25, y1 + 0.28, y1 + 0.4, 0.22, false);
  }
}

const mute = (c: number) => { const r = c >> 16, g = (c >> 8) & 255, b = c & 255, l = (r + g + b) / 3, f = (v: number) => Math.round(Math.min(150, (l + (v - l) * 0.55) * 0.7 + 14)); return (f(r) << 16) | (f(g) << 8) | f(b); };

function pickShop(L: Look, r: () => number, lobby: boolean) {
  if (lobby) return 20 + ((r() * 4) | 0);
  if (L.si === ST.CHINA && r() < 0.85) return 24 + ((r() * 6) | 0);
  const k = (r() * 22) | 0; return k < 20 ? k : k + 10;
}

function storefront(g: Geo, W0: Wall, L: Look, V0: number, r: () => number, tower: boolean, T: Terrain) {
  let w = W0, v0 = V0;
  const gh = 4.4, cnt = Math.max(1, Math.floor(w.len / (tower ? 9 : 7.5) + 0.5)), sw = w.len / cnt;
  const dep = tower ? 0.6 : 0.35;
  const base = () => tower ? g.set(MODE.MAT, M.granite, L.tower && L.tower.pattern ? L.col : 0x4a4a4c) : g.set(L.raw ? MODE.RAW : MODE.MAT, L.mat, L.col);
  g.w = w.len; g.top = gh;
  const head = tower ? 3.9 : 3.25;
  const lobbyAt = tower ? (cnt >> 1) : -1;
  for (let k = 0; k < cnt; k++) {
    const pier = tower ? 0.45 : 0.45 + r() * 0.5;
    const a0 = k * sw + pier, a1 = (k + 1) * sw - pier, u0 = k * sw, u1 = u0 + sw;
    // each shop steps with the hill
    const gl = Math.max(T.height(W0.X(a0, 1), W0.Z(a0, 1)), T.height(W0.X(a1, 1), W0.Z(a1, 1))) - W0.y0;
    const off = Math.min(gl, 0.25) - 0.15;
    w = new Wall(W0.x, W0.z, W0.tx, W0.tz, W0.len, W0.y0 + off); v0 = V0 - off;
    base(); w.rect(g, u0, v0, u1, 0, 0, 140, 180);
    if (off < 0) w.rect(g, u0, head, u1, gh - off); else w.rect(g, u0, head, u1, gh);
    const id = pickShop(L, r, k === lobbyAt), S = SHOPS[id] ?? { trade: 0, bg: 0x333333, fg: 0xffffff, awning: 0 };
    const s0 = tower || S.trade === 5 ? 0.05 : 0.5 + r() * 0.25;
    base(); w.rect(g, u0, 0, a0, head, 0, 180, 255); w.rect(g, a1, 0, u1, head, 0, 180, 255);
    const frameCol = tower ? 0x2a2c2e : mute(S.bg);
    g.set(MODE.MAT, tower ? M.granite : M.plaster, tower ? 0x3a3a3c : frameCol); w.rect(g, a0, 0, a1, s0, -0.05, 170, 220);
    g.set(MODE.MAT, M.plaster, tower ? 0x555555 : frameCol); w.reveal(g, a0, s0, a1, head, dep);
    const closed = !tower && r() < 0.12;
    if (closed) { g.set(MODE.RAW, M.corrugated, 0x8a8a88); w.rect(g, a0, s0, a1, head, -dep * 0.6); }
    else {
      g.set(MODE.SHOP, S.trade * 2 + ((r() * 2) | 0), L.col, 4).grid((r() * 255) | 0, k, 0, 0); g.w = a1 - a0; g.top = head - s0;
      w.rect(g, a0, s0, a1, head, -dep, 255, 255, true);
    }
    if (!tower) { // pilaster and stall riser cap
      g.set(MODE.MAT, M.stone, L.trim); w.slab(g, u0, u0 + 0.3, 0, gh, 0, 0.12, false); w.slab(g, u1 - 0.3, u1, 0, gh, 0, 0.12, false);
      w.slab(g, a0 - 0.05, a1 + 0.05, s0 - 0.06, s0, -dep, 0.06);
    }
    // door
    const du = r() < 0.5 ? a0 + 0.9 : a1 - 0.9;
    if (a1 - a0 > 3 && !closed) {
      g.set(MODE.MAT, M.metal, 0x1e1e20);
      w.slab(g, du - 0.62, du - 0.55, 0, 2.4, -dep, -dep + 0.06, false); w.slab(g, du + 0.55, du + 0.62, 0, 2.4, -dep, -dep + 0.06, false);
      w.slab(g, du - 0.62, du + 0.62, 2.35, 2.45, -dep, -dep + 0.06); w.slab(g, du - 0.6, du + 0.6, 0, s0 + 0.25, -dep, 0.02, false);
      g.set(MODE.MAT, M.metal, 0xb0a890); w.slab(g, du + 0.38, du + 0.42, 0.9, 1.5, -dep, -dep + 0.1);
    }
    if (!tower) {
      g.set(MODE.MAT, M.metal, 0x262626); w.slab(g, a0 - 0.1, a1 + 0.1, 3.38, 4.22, 0, 0.14);
      const swd = Math.min(a1 - a0, 7.6), sm = (a0 + a1) / 2, sh = Math.min(0.72, swd / 9);
      g.set(MODE.SIGN, id, 0xffffff, 0); w.rect(g, sm - swd / 2, 3.8 - sh / 2, sm + swd / 2, 3.8 + sh / 2, 0.15, 255, 255, true);
    } else if (k === lobbyAt) {
      g.set(MODE.MAT, M.metal, 0x2c2e30); w.slab(g, a0, a1, 3.9, 4.3, 0, 2.4);
      g.set(MODE.SIGN, id, 0xffffff, 0); w.rect(g, (a0 + a1) / 2 - 2.2, 3.92, (a0 + a1) / 2 + 2.2, 4.28, 2.41, 255, 255, true);
      g.set(MODE.EMIT, 0, 0xffd8a0, 0); g.face([...w.P(a0 + 0.5, 3.89, 0.6), ...w.P(a0 + 0.5, 3.89, 1.8), ...w.P(a1 - 0.5, 3.89, 1.8), ...w.P(a1 - 0.5, 3.89, 0.6)]);
    }
    g.set(MODE.MAT, tower ? M.metal : M.plaster, tower ? 0x3a3c3e : L.trim);
    w.slab(g, u0, u1, gh - 0.12, gh + (tower ? 0.5 : 0.14), 0, tower ? 0.5 : 0.25);
  }
}

function towerDetail(g: Geo, w: Wall, L: Look, h: number, y0: number) {
  const t = L.tower, cap = Math.min(h - 3, L.core ? 260 : 100);
  if (!t) {
    g.set(MODE.MAT, L.si === ST.STONE ? M.stone : M.concrete, L.col);
    if (L.seed % 2) for (let y = y0 + 3.8; y < Math.min(h, 60); y += 3.8) w.ledge(g, 0, w.len, y - 0.25, y + 0.25, 0.3, false);
    else { const n = Math.max(1, Math.round(w.len / 6)); for (let k = 0; k <= n; k++) { const u = (k / n) * (w.len - 0.5); w.slab(g, u, u + 0.5, y0, Math.min(h, 60), 0, 0.4, false); } }
    return;
  }
  const nb = Math.max(1, Math.floor(w.len / L.bay + 0.5)), bw = w.len / nb, fh = L.fh;
  const pw = ((1 - L.ww) * bw) / 2, s = ((1 - L.wh) * fh) / 2, f0 = Math.ceil((y0 - L.gh) / fh - 0.01);
  g.set(MODE.MAT, t.mat, t.pattern === 0 ? 0x4c5054 : t.wall);
  const piers = (d: number, every = 1, hw = pw) => { for (let k = 0; k <= nb; k += every) { const u = k * bw; w.slab(g, Math.max(0, u - hw), Math.min(w.len, u + hw), y0, cap, 0, d, false); } };
  const bands = (d: number, lim: number, every = 1) => { for (let f = Math.max(f0, 1); f * fh + L.gh < Math.min(cap, lim); f += every) { const y = L.gh + f * fh; w.ledge(g, 0, w.len, y - s, y + s, d, false); } };
  if (t.pattern === 0) { piers(0.28, nb > 24 ? 2 : 1, 0.06); bands(0.12, 80); }
  else if (t.pattern === 1) { piers(0.6); bands(0.15, 60); }
  else if (t.pattern === 4) { piers(0.4); }
  else if (t.pattern === 5) { bands(0.55, 140); piers(0.45, 2, Math.max(pw, 0.15)); }
  else if (t.pattern === 3) bands(0.4, 140);
  else { bands(0.35, 140); piers(0.35); }
  if (h - 3 > y0) w.slab(g, -0.2, w.len + 0.2, h - 3, h - 2.3, 0, 0.5);
}

/** Rooftop massing above the top tier of a tower. */
function crown(g: Geo, b: Buildings, i: number, L: Look, m: Massing, lod: number, r: () => number) {
  const t = m.tiers[m.tiers.length - 1], n = b.nv[i], base = b.base[i], T = L.tower!;
  let per = 0, area = 0;
  for (let e = 0; e < n; e++) { const a = e * 2, c = ((e + 1) % n) * 2; per += Math.hypot(t.v[c] - t.v[a], t.v[c + 1] - t.v[a + 1]); area += t.v[a] * t.v[c + 1] - t.v[c] * t.v[a + 1]; }
  const half = area / per, y = t.y1, H = m.crownH;
  const ring = (k: number) => insetRing(t.v, 0, n, half * k) ?? insetRing(t.v, 0, n, half * k * 0.5);
  const prism = (v: Float32Array, y0: number, y1: number) => {
    for (const w of wallsOf(v, 0, n, base)) w.rect(g, 0, y0, w.len, y1, 0, 210, 255);
    cap(g, b, i, v, 0, base + y1);
  };
  const frustum = (a: Float32Array, c: Float32Array, y0: number, y1: number) => {
    for (let e = 0; e < n; e++) {
      const p = e * 2, q = ((e + 1) % n) * 2;
      g.face([a[q], base + y0, a[q + 1], a[p], base + y0, a[p + 1], c[p], base + y1, c[p + 1], c[q], base + y1, c[q + 1]]);
    }
    cap(g, b, i, c, 0, base + y1);
  };
  const v1 = ring(0.3);
  if (!v1) return;
  const wall = () => g.set(MODE.MAT, T.mat, T.pattern === 0 ? 0x6a7076 : T.wall);
  if (m.crown === 0) { wall(); prism(ring(0.55) ?? v1, y, y + 5); return; }
  if (m.crown === 1) { // louvred mechanical screen
    wall(); prism(v1, y, y + 1.2);
    g.set(MODE.RAW, M.corrugated, 0x8a8c8e); prism(ring(0.32) ?? v1, y + 1.2, y + H * 0.7);
    wall(); prism(v1, y + H * 0.7, y + H * 0.7 + 0.8);
    if (lod < 2) { g.set(MODE.EMIT, 0, 0xffe0b0); prism(ring(0.31) ?? v1, y + H * 0.7 - 0.5, y + H * 0.7 - 0.2); }
  } else if (m.crown === 2) { // sloped glass cap
    const v2 = ring(0.75) ?? ring(0.5);
    wall(); prism(v1, y, y + 3);
    if (v2) { g.set(MODE.MAT, M.metal, T.glass); frustum(v1, v2, y + 3, y + 3 + H); }
  } else if (m.crown === 3) { // stepped lantern
    const v2 = ring(0.55), v3 = ring(0.75);
    wall(); prism(v1, y, y + H * 0.45);
    if (v2) prism(v2, y + H * 0.45, y + H * 0.8);
    if (v3) { prism(v3, y + H * 0.8, y + H); }
    if (lod < 2) { g.set(MODE.EMIT, 0, 0xffd8a0); prism(ring(0.29) ?? v1, y + H * 0.3, y + H * 0.36); }
  } else { // open frame of fins around a penthouse
    g.set(MODE.RAW, M.corrugated, 0x707274); prism(ring(0.5) ?? v1, y, y + H * 0.6);
    wall();
    for (const w of wallsOf(t.v, 0, n, base)) {
      if (w.len < 3) continue;
      const k = Math.max(1, Math.round(w.len / (lod === 2 ? 6 : 3)));
      for (let q = 0; q < k; q++) { const u = (q / k) * w.len; w.slab(g, u, u + 0.5, y, y + H * 0.8, -0.8, 0, false); }
      w.slab(g, 0, w.len, y + H * 0.8, y + H * 0.8 + 0.8, -0.8, 0);
    }
  }
  if (b.h[i] > 120 && lod < 2) {
    let cx = 0, cz = 0; for (let e = 0; e < n; e++) { cx += v1[e * 2] / n; cz += v1[e * 2 + 1] / n; }
    const yy = base + y + (m.crown === 2 ? H + 3 : m.crown === 3 ? H : H * 0.7);
    const mast = r() < 0.4 ? 16 : 0.5;
    if (mast > 1) { g.set(MODE.MAT, M.metal, 0x888888); g.cyl(cx, cz, 0.5, 0.15, yy - 2, yy + mast, 6); }
    g.set(MODE.EMIT, 0, 0xff0000, 3); g.box(cx, cz, 1, 0, 0.4, 0.4, yy + mast, yy + mast + 0.8);
  }
}

function pitchedRoof(g: Geo, walls: Wall[], L: Look, h: number, hip: boolean, lod: number) {
  // walls run around the ring; pick the long axis
  const k = walls[0].len >= walls[1].len ? 0 : 1;
  const A = walls[k], B = walls[(k + 2) % 4];
  const span = walls[(k + 1) % 4].len, rise = Math.min(4, span * (L.si === ST.VIC ? 0.45 : 0.28));
  const ov = lod === 0 ? 0.35 : 0.1;
  const y = A.y0 + h;
  const P = (w: Wall, u: number, d: number, yy: number) => [w.X(u, d), yy, w.Z(u, d)];
  const mid = (s: number) => { const a = P(A, s * A.len, 0, 0), b = P(B, (1 - s) * B.len, 0, 0); return [(a[0] + b[0]) / 2, y + rise, (a[2] + b[2]) / 2]; };
  const inset = hip ? Math.min(0.45, (span * 0.5) / A.len) : 0;
  const r0 = mid(inset), r1 = mid(1 - inset);
  const raw = L.st.pitchMat === M.clay;
  const roof = () => g.set(raw ? MODE.RAW : MODE.MAT, L.st.pitchMat, raw ? 0xd8c8c0 : [0x55524f, 0x6a5e55, 0x4a4c50][L.seed % 3]);
  const e = y - ov * 0.5;
  const a0 = P(A, -ov, ov, e), a1 = P(A, A.len + ov, ov, e), b0 = P(B, -ov, ov, e), b1 = P(B, B.len + ov, ov, e);
  roof();
  g.face([...a0, ...a1, ...r1, ...r0]);
  g.face([...b0, ...b1, ...r0, ...r1]);
  if (hip) { g.tri3([...a1, ...b0, ...r1]); g.tri3([...b1, ...a0, ...r0]); }
  else {
    g.set(L.raw ? MODE.RAW : MODE.MAT, L.mat, L.col);
    g.tri3([...P(A, A.len, 0, y), ...P(B, 0, 0, y), ...r1]);
    g.tri3([...P(B, B.len, 0, y), ...P(A, 0, 0, y), ...r0]);
  }
  if (lod === 0) { g.set(MODE.MAT, M.plaster, L.trim); g.face([...a1, ...a0, ...b1, ...b0], 100); }
}

/** Basic rooftop masses; finer clutter belongs to the detail module. */
function roofBoxes(g: Geo, b: Buildings, i: number, walls: Wall[], L: Look, top: number, r: () => number) {
  const x0 = b.box[i * 4], z0 = b.box[i * 4 + 1], x1 = b.box[i * 4 + 2], z1 = b.box[i * 4 + 3];
  let area = 0;
  for (const w of walls) area += w.x * (w.z + w.tz * w.len) - (w.x + w.tx * w.len) * w.z;
  area = Math.abs(area) / 2;
  if (area < 120) return;
  let lw = walls[0]; for (const w of walls) if (w.len > lw.len) lw = w;
  const ax = lw.tx, az = lw.tz, vo = b.vstart[i], n = b.nv[i];
  const fits = (x: number, z: number, hx: number, hz: number) => {
    for (const [s, t] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const px = x + ax * hx * s - az * hz * t, pz = z + az * hx * s + ax * hz * t;
      if (!inPoly(b.v, vo, n, px, pz)) return false;
    }
    return true;
  };
  const h = b.h[i];
  if (h > 30 && area > 400) {
    let cx = 0, cz = 0; for (const w of walls) { cx += w.x; cz += w.z; } cx /= walls.length; cz /= walls.length;
    const s = Math.sqrt(area) * 0.18;
    if (fits(cx, cz, s, s * 0.8)) { g.set(MODE.MAT, M.concrete, L.col); g.box(cx, cz, ax, az, s, s * 0.8, top, top + 4 + r() * 3); }
    return;
  }
  if (r() < 0.45) return;
  for (let t = 0; t < 6; t++) {
    const x = x0 + (x1 - x0) * (0.2 + r() * 0.6), z = z0 + (z1 - z0) * (0.2 + r() * 0.6);
    if (!fits(x, z, 2.6, 3)) continue;
    g.set(L.raw ? MODE.RAW : MODE.MAT, L.photo >= 0 ? M.concrete : L.mat, L.col); g.box(x, z, ax, az, 1.6, 2, top, top + 2.8);
    return;
  }
}

/** Cheapest stand-in for distant houses: an oriented box without party walls. */
export function emitBox(g: Geo, b: Buildings, i: number) {
  const vo = b.vstart[i], n = b.nv[i], V = b.v, st = STYLES[b.style[i]];
  let ax = 1, az = 0, best = 0;
  for (let e = 0; e < n; e++) {
    const a = (vo + e) * 2, c = (vo + ((e + 1) % n)) * 2, dx = V[c] - V[a], dz = V[c + 1] - V[a + 1], l = dx * dx + dz * dz;
    if (l > best) { best = l; const q = Math.sqrt(l); ax = dx / q; az = dz / q; }
  }
  let u0 = 1e9, u1 = -1e9, v0 = 1e9, v1 = -1e9;
  for (let e = 0; e < n; e++) { const x = V[(vo + e) * 2], z = V[(vo + e) * 2 + 1], u = x * ax + z * az, v = -x * az + z * ax; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
  const P = (u: number, v: number) => [u * ax - v * az, u * az + v * ax];
  const C = [P(u0, v0), P(u1, v0), P(u1, v1), P(u0, v1)];
  const y0 = b.base[i], h = b.h[i], yb = y0 - b.drop[i] - 2;
  const col = st.pal[b.color[i] % st.pal.length], raw = !!st.raw;
  g.seed = b.seed[i]; g.top = h;
  g.set(MODE.FACADE, st.mats[0], col, st.room | (raw ? 4 : 0) | 16).grid(60, 64, 110, 120);
  for (let e = 0; e < 4; e++) {
    const A = C[(e + 1) & 3], B = C[e], dx = B[0] - A[0], dz = B[1] - A[1], l = Math.hypot(dx, dz) || 1;
    g.w = l; g.N(-dz / l, 0, dx / l);
    const k = g.v(A[0], yb, A[1], 0, yb - y0, 170); g.v(B[0], yb, B[1], l, yb - y0, 170); g.v(B[0], y0 + h, B[1], l, h, 255); g.v(A[0], y0 + h, A[1], 0, h, 255); g.quad(k);
  }
  const pitched = b.flags[i] & BF.PITCH;
  g.set(MODE.MAT, M.roof, pitched ? (st.pitchMat === M.clay ? 0x8a5440 : 0x55524f) : ROOFS[b.seed[i] % ROOFS.length]); g.N(0, 1, 0); g.w = g.top = 0;
  const y = y0 + h, k = g.v(C[0][0], y, C[0][1], C[0][0], -C[0][1]);
  for (const q of [3, 2, 1]) g.v(C[q][0], y, C[q][1], C[q][0], -C[q][1]);
  g.quad(k);
}
