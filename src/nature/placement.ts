import * as THREE from 'three';
import type { RoadPath, WorldSystem } from '@/contracts';
import type { TreeModel } from './geometry';
import { LandmarkMask, type Footprint } from './landmarks';
import { Sp, isPalm, type SpeciesInfo } from './species';
import { assetUrl, clamp, fetchGz, hash2, mulberry32, noise2 } from './util';

export const CELL = 128;
export const COVER = { none: 0, park: 1, wood: 2, open: 3, bare: 4, scrub: 5, lawn: 6, garden: 7, paved: 8, path: 9 };
const F_PURPLE = 16, F_PARK = 32;

export interface Tree {
  id: number; x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number;
  sp: number; model: number; rnd: number; tint: [number, number, number];
  /** 0 standing, 1 taken over by destruction */
  state: number; damage: number; shake: number; shrub: boolean; pit?: number;
}
export interface Cell { key: number; cx: number; cz: number; trees: Tree[]; shrubs: Tree[] | null; roads: Roads | null; foot?: Footprint | null; minY: number; maxY: number }

// Cores of hand-built landmarks, kept free of generated fill. [lat, lon, radius]
const KEEP_CLEAR: [number, number, number][] = [
  [37.7952, -122.4028, 30], [37.7897, -122.3972, 35], [37.8024, -122.4058, 18], [37.7955, -122.3937, 40], [37.8029, -122.4484, 40],
  [37.7762, -122.4328, 25], [37.7552, -122.4528, 50], [37.7786, -122.3893, 120], [37.8267, -122.423, 50], [37.7793, -122.4193, 70],
  [37.7908, -122.4056, 8], [37.8059, -122.4229, 40], [37.7726, -122.4602, 40],
];

// Open ground in front of landmarks, as [lat, lon, x0, z0, x1, z1] in metres from the anchor.
const GARDEN = { lat: 37.7726, lon: -122.4602 };
const OPEN: [number, number, number, number, number, number][] = [
  [GARDEN.lat, GARDEN.lon, -44, 8, 44, 100], // the Conservatory's formal front garden
  [37.8029, -122.4484, 15, -28, 70, 28], // the view of the Palace of Fine Arts rotunda across its lagoon
];
// Palms flanking the Conservatory entrance.
const GARDEN_PALMS: [number, number, number][] = [[-13, 27, 17], [11, 25, 17], [-17, 33, 14], [15, 31, 14]];

export interface GeoData { trees: ArrayBuffer; cover: ArrayBuffer }
export async function loadGeo(): Promise<GeoData> {
  const [trees, cover] = await Promise.all([fetchGz(assetUrl('trees.bin')), fetchGz(assetUrl('cover.bin'))]);
  return { trees, cover };
}

/** Road and path ribbons of one cell, for keeping trunks off the carriageway. */
export class Roads {
  private segs: number[] = []; // ax, az, bx, bz, half width, kind (0 road, 1 path, 2 rail), pavement width (-1 unknown)
  readonly hit = { d: 1e9, nx: 0, nz: 0, hw: 0, kind: 0, px: 0, pz: 0 };
  constructor(list: RoadPath[], x0: number, z0: number, ground: (x: number, z: number) => number, walks?: number[]) {
    list.forEach((r, ri) => {
      if (!r?.points || r.points.length < 2) return;
      const kind = r.kind === 'path' ? 1 : r.kind === 'rail' || r.kind === 'cablecar' ? 2 : 0;
      const hw = Math.max(0.8, (r.width || 6) / 2), m = hw + 8;
      for (let i = 0; i < r.points.length - 1; i++) {
        const a = r.points[i], b = r.points[i + 1];
        if (Math.max(a.x, b.x) < x0 - m || Math.min(a.x, b.x) > x0 + CELL + m || Math.max(a.z, b.z) < z0 - m || Math.min(a.z, b.z) > z0 + CELL + m) continue;
        if (a.y - ground(a.x, a.z) > 4 && b.y - ground(b.x, b.z) > 4) continue; // elevated deck
        this.segs.push(a.x, a.z, b.x, b.z, hw, kind, walks?.[ri] ?? -1);
      }
    });
  }
  get empty() { return this.segs.length === 0; }
  /** Distance outside the nearest ribbon edge (negative inside). */
  edge(x: number, z: number, paths = false) {
    const S = this.segs, h = this.hit;
    h.d = 1e9;
    for (let i = 0; i < S.length; i += 7) {
      if (!paths && S[i + 5] === 1) continue;
      const ax = S[i], az = S[i + 1], dx = S[i + 2] - ax, dz = S[i + 3] - az, lim = S[i + 4] + Math.min(h.d, 12);
      if ((x < ax - lim && x < S[i + 2] - lim) || (x > ax + lim && x > S[i + 2] + lim) || (z < az - lim && z < S[i + 3] - lim) || (z > az + lim && z > S[i + 3] + lim)) continue;
      const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      const px = ax + dx * t, pz = az + dz * t, l = Math.hypot(x - px, z - pz), d = l - S[i + 4];
      if (d < h.d) {
        h.d = d; h.hw = S[i + 4]; h.kind = S[i + 5]; h.px = px; h.pz = pz;
        if (l > 1e-3) { h.nx = (x - px) / l; h.nz = (z - pz) / l; } else { const L = Math.hypot(dx, dz) || 1; h.nx = -dz / L; h.nz = dx / L; }
      }
    }
    return h.d;
  }
  /** True when grass at this spot would spill onto a road, its pavement or a path. */
  paved(x: number, z: number, unknown: number) {
    const S = this.segs;
    for (let i = 0; i < S.length; i += 7) {
      const walk = S[i + 6], lim = S[i + 4] + (S[i + 5] === 1 ? 0.5 : walk < 0 ? unknown : Math.max(1.8, walk + 0.8));
      const ax = S[i], az = S[i + 1], bx = S[i + 2], bz = S[i + 3];
      if ((x < ax - lim && x < bx - lim) || (x > ax + lim && x > bx + lim) || (z < az - lim && z < bz - lim) || (z > az + lim && z > bz + lim)) continue;
      const dx = bx - ax, dz = bz - az, t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1), 0, 1);
      if (Math.hypot(x - ax - dx * t, z - az - dz * t) < lim) return true;
    }
    return false;
  }
}

export const cellKey = (cx: number, cz: number) => (cx + 2048) * 4096 + (cz + 2048);
const STRIDE = 5; // x, z, code, height, crown radius

export class Placement {
  cells = new Map<number, Cell>();
  private raw = new Map<number, number[]>();
  private grid: Uint8Array; private g: { x0: number; z0: number; cell: number; w: number; h: number };
  private gx: number; private gz: number; private gox: number; private goz: number;
  private clear: { x: number; z: number; r: number }[];
  private nextId = 1;
  private v = new THREE.Vector3();
  private useCollide = true; private avoidAsphalt = true; private probed = false;
  inventory = 0;
  private mask: LandmarkMask; private garden: { x: number; z: number };
  private open: number[][];
  /** Harness hook: replaces generated content for a cell. */
  custom?: (cx: number, cz: number, add: (x: number, z: number, sp: number, h: number) => void) => void;

  constructor(private world: WorldSystem, private models: TreeModel[], private species: SpeciesInfo[], geo: GeoData, private density: number, scene?: THREE.Object3D) {
    this.mask = new LandmarkMask(scene, CELL);
    this.garden = world.geoToWorld(GARDEN.lat, GARDEN.lon).clone();
    this.open = OPEN.map(([la, lo, x0, z0, x1, z1]) => { const p = world.geoToWorld(la, lo); return [p.x + x0, p.z + z0, p.x + x1, p.z + z1]; });
    const dv = new DataView(geo.trees);
    const n = dv.getUint32(4, true);
    // The projection is affine; sample geoToWorld once instead of allocating per tree.
    const LAT0 = 37.69, LON0 = -122.54;
    const o = world.geoToWorld(LAT0, LON0).clone(), e = world.geoToWorld(LAT0, LON0 + 0.2).clone(), nn = world.geoToWorld(LAT0 + 0.2, LON0).clone();
    const ax = (e.x - o.x) / 0.2, az = (e.z - o.z) / 0.2, bx = (nn.x - o.x) / 0.2, bz = (nn.z - o.z) / 0.2;
    let off = 8 + n * 8;
    for (let c = 0; c < n; c++) {
      const k = dv.getUint32(8 + c * 8, true), cnt = dv.getUint32(12 + c * 8, true);
      const ci = k % 48, cj = Math.floor(k / 48);
      for (let i = 0; i < cnt; i++, off += 7) {
        const dlon = (ci + dv.getUint16(off, true) / 65535) * 0.005, dlat = (cj + dv.getUint16(off + 2, true) / 65535) * 0.005;
        const x = o.x + ax * dlon + bx * dlat, z = o.z + az * dlon + bz * dlat;
        const key = cellKey(Math.floor(x / CELL), Math.floor(z / CELL));
        let l = this.raw.get(key);
        if (!l) this.raw.set(key, (l = []));
        l.push(x, z, dv.getUint8(off + 4), dv.getUint8(off + 5) / 4, dv.getUint8(off + 6) / 10);
        this.inventory++;
      }
    }
    this.g = JSON.parse(new TextDecoder().decode(new Uint8Array(geo.cover, 0, 128)));
    this.grid = new Uint8Array(geo.cover, 128);
    const KX = 111320 * Math.cos((37.788 * Math.PI) / 180);
    const a = world.geoToWorld(37.788, -122.4075).clone(), b = world.geoToWorld(37.788 - 1000 / 110574, -122.4075 + 1000 / KX);
    this.gox = a.x; this.goz = a.z; this.gx = (b.x - a.x) / 1000; this.gz = (b.z - a.z) / 1000;
    this.clear = KEEP_CLEAR.map(([la, lo, r]) => { const p = world.geoToWorld(la, lo); return { x: p.x, z: p.z, r }; });
    const ex = (world as WorldSystem & { exclusions?: { x: number; z: number; radius: number }[] }).exclusions;
    if (Array.isArray(ex)) for (const q of ex) if (q && q.radius > 0) this.clear.push({ x: q.x, z: q.z, r: q.radius });
  }

  coverAt(x: number, z: number) {
    const g = this.g;
    const i = Math.floor(((x - this.gox) / this.gx - g.x0) / g.cell), j = Math.floor(((z - this.goz) / this.gz - g.z0) / g.cell);
    return i < 0 || j < 0 || i >= g.w || j >= g.h ? 0 : this.grid[j * g.w + i];
  }

  /** True when a building or other structure occupies the spot. */
  blocked(x: number, y: number, z: number, r = 0.4) {
    const w = this.world;
    if (w.buildings?.at(x, z)) return true;
    if (w.floorHeight(x, z, y + 600) > y + 2.2) return true;
    if (!this.useCollide) return false;
    this.v.set(x, y + 0.6, z);
    return w.collide(this.v, r, 2) && Math.hypot(this.v.x - x, this.v.z - z) > 0.05;
  }

  /** Learns how this world answers, so an unusual surface or collision convention can't erase every tree. */
  private probe() {
    this.probed = true;
    let n = 0, asph = 0, hit = 0, k = 0;
    const stride = Math.max(1, Math.floor(this.raw.size / 80));
    for (const l of this.raw.values()) {
      if (k++ % stride) continue;
      for (let i = 0; i < Math.min(l.length, STRIDE * 4); i += STRIDE) {
        if (l[i + 2] & F_PARK) continue;
        const x = l[i], z = l[i + 1], y = this.world.groundHeight(x, z);
        n++;
        if (this.world.surfaceAt(x, z) === 'asphalt') asph++;
        this.v.set(x, y + 0.6, z);
        if (this.world.collide(this.v, 0.3, 2) && Math.hypot(this.v.x - x, this.v.z - z) > 0.05) hit++;
      }
    }
    if (n > 20) { this.avoidAsphalt = asph / n < 0.5; this.useCollide = hit / n < 0.5; }
  }

  private kept(x: number, z: number) {
    for (const c of this.clear) { const dx = x - c.x, dz = z - c.z; if (dx * dx + dz * dz < c.r * c.r) return true; }
    return false;
  }

  private inOpen(x: number, z: number) {
    for (const o of this.open) if (x > o[0] && x < o[2] && z > o[1] && z < o[3]) return true;
    return false;
  }

  /** Landmark footprint under a point's cell. */
  footprint(x: number, z: number) { return this.custom ? null : this.mask.at(Math.floor(x / CELL), Math.floor(z / CELL)); }

  /** Fits a tree beside landmark structure. Returns false when there is no room. */
  private fit(t: Tree, f: Footprint, roads: Roads | null): boolean {
    const M = this.models[t.model];
    const H = M.height * t.sy;
    const R = Math.max(M.crownR.x, M.crownR.z) * t.sx, base = Math.max(2, (M.crown.y - M.crownR.y * 0.8) * t.sy);
    let h = f.probe(t.x, t.y, t.z, Math.max(R, 6), base, H);
    if (h.ceiling < H + 2) {
      const k = (h.ceiling - 2) / H;
      if (k < 0.6) return false;
      t.sx *= k; t.sy *= k; t.sz *= k;
      return h.dist >= 1e9;
    }
    if (h.dist >= 1e9) return true;
    const rule = h.rule;
    // Kerbside trees squeezed against a facade step out toward the kerb.
    if (roads && h.dist < R * rule.crown && roads.edge(t.x, t.z) < 4.5 && roads.hit.kind === 0) {
      const move = Math.min(roads.hit.d - 0.9, R * rule.crown - h.dist);
      if (move > 0.2) {
        const x = t.x - roads.hit.nx * move, z = t.z - roads.hit.nz * move, y = this.world.groundHeight(x, z);
        if (roads.edge(x, z) > 0.7 && !this.blocked(x, y, z, 0.4)) { t.x = x; t.y = y; t.z = z; h = f.probe(x, y, z, Math.max(R, 6), base, H); }
      }
    }
    if (h.dist >= 1e9) return true;
    if (h.dist < rule.trunk) return false;
    const k = h.dist / (R * rule.crown);
    if (k < rule.squeeze) return false;
    if (k < 1) { t.sx *= k; t.sz *= k; }
    return true;
  }

  make(x: number, y: number, z: number, sp: number, h: number, crownR = 0, purple = false): Tree {
    const S = this.species[sp];
    const ix = Math.floor(x * 8), iz = Math.floor(z * 8);
    const r1 = hash2(ix, iz, 1), r2 = hash2(ix, iz, 2), r3 = hash2(ix, iz, 3);
    const model = S.models[Math.floor(r1 * S.models.length)];
    const M = this.models[model];
    let s = (h / M.height) * (0.95 + r2 * 0.1);
    // Past this the leaves and trunks of the smaller broadleaf models look oversized.
    if ((sp === Sp.Plane || sp === Sp.Ficus || sp === Sp.Broadleaf) && s > 1.2) s = 1.2 + (s - 1.2) * 0.3;
    let wide = 0.9 + r3 * 0.2;
    if (crownR > 0 && !isPalm(sp)) wide = clamp((crownR * 1.25) / (M.radius * s), 0.8, 1.25);
    if (isPalm(sp)) wide = clamp(1 / Math.sqrt(s), 0.85, 1.3) * (0.95 + r3 * 0.1);
    const t = purple ? [1.5, 0.42, 1.5] : S.tints[Math.floor(hash2(ix, iz, 4) * S.tints.length)];
    const k = 0.86 + hash2(ix, iz, 5) * 0.28;
    // Monterey cypress lean away from the onshore westerly.
    const yaw = sp === Sp.Cypress ? (r2 - 0.5) * 2.4 : r2 * Math.PI * 2;
    return { id: this.nextId++, x, y, z, yaw, sx: s * wide, sy: s, sz: s * wide * (0.94 + r1 * 0.12), sp, model, rnd: hash2(ix, iz, 6), tint: [t[0] * k, t[1] * k, t[2] * k], state: 0, damage: 0, shake: 0, shrub: !!S.shrub };
  }

  roadsFor(cx: number, cz: number) {
    let list: RoadPath[] = [], walks: number[] | undefined;
    const mx = (cx + 0.5) * CELL, mz = (cz + 0.5) * CELL, R = CELL * 0.75 + 40;
    try {
      list = this.world.roadsNear?.(new THREE.Vector3(mx, 0, mz), R) ?? [];
      // The San Francisco world flags which roads it lines with pavement (3.6 m on major roads, 3 m elsewhere).
      const w = this.world as any, r = w.data?.r;
      if (r?.f && r.kind && typeof w.col?.roadsNear === 'function') {
        const ids: number[] = w.col.roadsNear(mx, mz, R);
        if (ids.length === list.length) walks = ids.map((i) => (r.f[i] & 8 ? (r.kind[i] === 1 ? 3.6 : 3) : 0));
      }
    } catch { /* optional */ }
    return new Roads(list, cx * CELL, cz * CELL, (x, z) => this.world.groundHeight(x, z), walks);
  }

  get(cx: number, cz: number) { return this.cells.get(cellKey(cx, cz)); }

  build(cx: number, cz: number): Cell {
    const key = cellKey(cx, cz);
    const cell: Cell = { key, cx, cz, trees: [], shrubs: null, roads: null, minY: Infinity, maxY: -Infinity };
    this.cells.set(key, cell);
    const w = this.world;
    const push = (t: Tree) => { cell.trees.push(t); cell.minY = Math.min(cell.minY, t.y); cell.maxY = Math.max(cell.maxY, t.y + 40); };
    if (this.custom) { this.custom(cx, cz, (x, z, sp, h) => push(this.make(x, w.groundHeight(x, z), z, sp, h))); return cell; }
    if (!this.probed) this.probe();
    const b = w.bounds;
    const x0 = cx * CELL, z0 = cz * CELL;
    if (b && (x0 > b.maxX || x0 + CELL < b.minX || z0 > b.maxZ || z0 + CELL < b.minZ)) return cell;

    let raw = this.raw.get(key);
    const foot = (cell.foot = this.mask.at(cx, cz));
    if (raw && this.open.some((o) => o[2] > x0 && o[0] < x0 + CELL && o[3] > z0 && o[1] < z0 + CELL)) {
      const kept: number[] = [];
      for (let i = 0; i < raw.length; i += STRIDE) if (!this.inOpen(raw[i], raw[i + 1])) kept.push(...raw.slice(i, i + STRIDE));
      raw = kept;
    }
    for (const [dx, dz, ph] of GARDEN_PALMS) {
      const x = this.garden.x + dx, z = this.garden.z + dz;
      if (Math.floor(x / CELL) !== cx || Math.floor(z / CELL) !== cz) continue;
      const y = w.groundHeight(x, z);
      if (!w.isWater(x, z) && !this.blocked(x, y, z, 0.5)) push(this.make(x, y, z, Sp.FanPalm, ph));
    }
    let measured = 0;
    const roads = (cell.roads = this.roadsFor(cx, cz));
    const useRoads = !roads.empty;
    const sp0 = w.startPoint;
    if (raw) for (let i = 0; i < raw.length; i += STRIDE) {
      let x = raw[i], z = raw[i + 1];
      const code = raw[i + 2], sp = code & 15, h = raw[i + 3], cr = raw[i + 4], park = (code & F_PARK) !== 0;
      if (park) { measured++; if (this.density < 1 && h < 12 && hash2(x * 4, z * 4, 9) > this.density) continue; }
      const kerb = isPalm(sp) ? 1.0 : 0.8;
      let onKerb = false;
      if (useRoads) {
        // The world's carriageways are often wider than the surveyed ones: move such trees onto the kerb.
        let e = roads.edge(x, z);
        if (e < kerb) {
          if (e < -6) continue;
          const H = roads.hit;
          let ok = false;
          for (const side of [1, -1]) {
            const px = H.px + H.nx * side * (H.hw + kerb + 0.1), pz = H.pz + H.nz * side * (H.hw + kerb + 0.1);
            const save = { ...H };
            if (roads.edge(px, pz) > kerb * 0.7 && !w.isWater(px, pz) && !this.blocked(px, w.groundHeight(px, pz), pz, 0.5)) { x = px; z = pz; ok = true; break; }
            Object.assign(H, save);
          }
          if (!ok) continue;
          e = kerb;
        }
        onKerb = e < 3.5 && roads.hit.kind === 0 && !park;
      }
      if (w.isWater(x, z)) continue;
      let y = w.groundHeight(x, z);
      if (!Number.isFinite(y)) continue;
      const bad = (px: number, pz: number, py: number) => {
        const s = w.surfaceAt(px, pz);
        return (s === 'asphalt' && this.avoidAsphalt && !park && !useRoads) || s === 'water' || this.blocked(px, py, pz, 0.5);
      };
      if (bad(x, z, y)) {
        let found = false;
        for (const r of [1, 2, 3.2]) {
          for (let k = 0; k < 8 && !found; k++) {
            const px = x + Math.cos(k * 0.785) * r, pz = z + Math.sin(k * 0.785) * r, py = w.groundHeight(px, pz);
            if (!w.isWater(px, pz) && !bad(px, pz, py) && (!useRoads || roads.edge(px, pz) > 0.5)) { x = px; z = pz; y = py; found = true; }
          }
          if (found) break;
        }
        if (!found) continue;
      }
      if (sp0 && Math.hypot(x - sp0.x, z - sp0.z) < 4) continue;
      const t = this.make(x, y, z, sp, h, cr, (code & F_PURPLE) !== 0);
      const sf = w.surfaceAt(x, z);
      t.pit = onKerb && sf !== 'grass' ? 2 : sf === 'concrete' ? 1 : 0;
      // Keep crowns from swallowing the facade behind them.
      if (!park && !isPalm(sp)) {
        const M = this.models[t.model], R = M.radius * t.sx;
        let room = R;
        for (const f of [0.35, 0.6]) {
          for (let k = 0; k < 6; k++) {
            const a = k * 1.0472;
            if (w.floorHeight(x + Math.cos(a) * R * f, z + Math.sin(a) * R * f, y + 600) > y + 4) { room = Math.min(room, R * f); break; }
          }
          if (room < R) break;
        }
        if (room < R) { const k = clamp((room / R) * 1.6, 0.75, 1); t.sx *= k; t.sz *= k; }
      }
      if (foot && !this.fit(t, foot, useRoads && !park ? roads : null)) continue;
      push(t);
    }

    // Lidar covers the city's parks. Fill only green ground it left empty.
    if (measured > 3) return cell;
    const rng = mulberry32(key * 7919 + 17);
    const step = 10 / Math.sqrt(this.density);
    const n = Math.floor(CELL / step);
    const surveyed = (z0 - this.goz) / this.gz > -2600;
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = x0 + (i + rng()) * step, z = z0 + (j + rng()) * step;
      const r = rng(), r2 = rng(), r3 = rng();
      const c = this.coverAt(x, z);
      const grove = noise2(x / 70, z / 70, 11) * 0.65 + noise2(x / 23, z / 23, 12) * 0.35;
      let p = 0;
      if (c === COVER.wood) p = surveyed ? 0.35 : 0.7;
      else if (c === COVER.park) p = grove > 0.55 ? 0.4 : 0.03;
      else if (c === COVER.garden) p = 0.08;
      else if (c === COVER.open || c === COVER.scrub) p = grove > 0.72 ? 0.15 : 0;
      else if (c === COVER.none) p = grove > 0.55 ? 0.25 : 0.02;
      if (r > p || this.kept(x, z) || this.inOpen(x, z)) continue;
      const s = w.surfaceAt(x, z);
      if (s !== 'grass' && s !== 'foliage' && !(s === 'dirt' && c === COVER.wood)) continue;
      if (w.isWater(x, z)) continue;
      if (useRoads) { if (roads.edge(x, z, true) < 2.5) continue; }
      else {
        const e = w.surfaceAt(x + 3, z), e2 = w.surfaceAt(x - 3, z + 2.5);
        if (e === 'asphalt' || e === 'concrete' || e2 === 'asphalt' || e2 === 'concrete') continue;
      }
      if (cell.trees.some((t) => Math.abs(t.x - x) < 6 && Math.abs(t.z - z) < 6)) continue;
      const y = w.groundHeight(x, z);
      if (!Number.isFinite(y) || this.blocked(x, y, z, 1)) continue;
      const q = r2 < 0.65 ? (noise2(x / 160, z / 160, 21) * 3.7) % 1 : r2;
      const sp = c === COVER.wood || s === 'foliage'
        ? (q < 0.35 ? Sp.Eucalyptus : q < 0.65 ? Sp.Cypress : q < 0.9 ? Sp.Pine : Sp.Ficus)
        : (q < 0.25 ? Sp.Cypress : q < 0.4 ? Sp.Eucalyptus : q < 0.55 ? Sp.Pine : q < 0.72 ? Sp.Plane : q < 0.86 ? Sp.Broadleaf : Sp.Ficus);
      const t = this.make(x, y, z, sp, this.species[sp].height * (0.75 + r3 * 0.5));
      if (foot && (foot.covered(x, y, z) || !this.fit(t, foot, null))) continue;
      push(t);
    }
    return cell;
  }

  buildShrubs(cell: Cell): Tree[] {
    if (cell.shrubs) return cell.shrubs;
    const out: Tree[] = (cell.shrubs = []);
    if (this.custom) { for (const t of cell.trees) if (t.shrub) out.push(t); return out; }
    const w = this.world, rng = mulberry32(cell.key * 104729 + 3);
    const step = 4 / Math.sqrt(this.density), n = Math.floor(CELL / step);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) {
      const x = cell.cx * CELL + (i + rng()) * step, z = cell.cz * CELL + (j + rng()) * step, r = rng(), r2 = rng();
      const c = this.coverAt(x, z);
      if (c === COVER.bare || c === COVER.paved || c === COVER.path || c === COVER.lawn) continue;
      const cl = noise2(x / 16, z / 16, 31);
      let p: number, wild = 0.3;
      switch (c) {
        case COVER.scrub: p = 0.55 + cl * 0.4; wild = 0.85; break;
        case COVER.open: p = cl > 0.55 ? 0.35 : 0.03; wild = 0.9; break;
        case COVER.wood: p = 0.08 + cl * 0.25; wild = 0.5; break;
        case COVER.garden: p = cl > 0.45 ? 0.5 : 0.08; wild = 0.1; break;
        case COVER.park: p = cl > 0.64 ? 0.45 : 0.01; break;
        default: p = cl > 0.72 ? 0.2 : 0;
      }
      if (r > p || this.kept(x, z) || this.inOpen(x, z)) continue;
      const s = w.surfaceAt(x, z);
      if (s !== 'grass' && s !== 'foliage' && !(s === 'dirt' && c !== COVER.none)) continue;
      if (w.isWater(x, z) || (cell.roads && cell.roads.edge(x, z, true) < 1.2)) continue;
      const y = w.groundHeight(x, z);
      if (!Number.isFinite(y) || this.blocked(x, y, z, 0.6)) continue;
      if (cell.foot && (cell.foot.covered(x, y, z) || cell.foot.probe(x, y, z, 6, 1.5, 2).dist < 2.5)) continue;
      const sp = hash2(x * 4, z * 4, 8) < wild ? Sp.Scrub : Sp.Shrub;
      out.push(this.make(x, y, z, sp, (sp === Sp.Scrub ? 0.7 : 0.9) + r2 * 1.2));
    }
    return out;
  }
}
