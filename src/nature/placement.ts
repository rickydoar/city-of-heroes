import * as THREE from 'three';
import type { WorldSystem } from '@/contracts';
import type { TreeModel } from './geometry';
import { Sp, isPalm, type SpeciesInfo } from './species';
import { assetUrl, clamp, fetchGz, hash2, mulberry32, noise2 } from './util';

export const CELL = 128;
export const COVER = { none: 0, park: 1, wood: 2, open: 3, bare: 4, scrub: 5, lawn: 6, garden: 7, paved: 8, path: 9 };
const F_PURPLE = 16, F_PARK = 32;

export interface Tree {
  id: number; x: number; y: number; z: number; yaw: number; sx: number; sy: number; sz: number;
  sp: number; model: number; rnd: number; tint: [number, number, number];
  /** 0 standing, 1 taken over by destruction */
  state: number; damage: number; shake: number; shrub: boolean;
}
export interface Cell { key: number; cx: number; cz: number; trees: Tree[]; shrubs: Tree[] | null; minY: number; maxY: number }

// Cores of hand-built landmarks, kept free of generated fill. [lat, lon, radius]
const KEEP_CLEAR: [number, number, number][] = [
  [37.7952, -122.4028, 30], [37.7897, -122.3972, 35], [37.8024, -122.4058, 18], [37.7955, -122.3937, 40], [37.8029, -122.4484, 40],
  [37.7762, -122.4328, 25], [37.7552, -122.4528, 50], [37.7786, -122.3893, 120], [37.8267, -122.423, 50], [37.7793, -122.4193, 70],
  [37.7908, -122.4056, 8], [37.8059, -122.4229, 40], [37.7726, -122.4602, 40],
];

export interface GeoData { trees: ArrayBuffer; cover: ArrayBuffer }
export async function loadGeo(): Promise<GeoData> {
  const [trees, cover] = await Promise.all([fetchGz(assetUrl('trees.bin')), fetchGz(assetUrl('cover.bin'))]);
  return { trees, cover };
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
  /** Harness hook: replaces generated content for a cell. */
  custom?: (cx: number, cz: number, add: (x: number, z: number, sp: number, h: number) => void) => void;

  constructor(private world: WorldSystem, private models: TreeModel[], private species: SpeciesInfo[], geo: GeoData, private density: number) {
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

  make(x: number, y: number, z: number, sp: number, h: number, crownR = 0, purple = false): Tree {
    const S = this.species[sp];
    const ix = Math.floor(x * 8), iz = Math.floor(z * 8);
    const r1 = hash2(ix, iz, 1), r2 = hash2(ix, iz, 2), r3 = hash2(ix, iz, 3);
    const model = S.models[Math.floor(r1 * S.models.length)];
    const M = this.models[model];
    const s = (h / M.height) * (0.95 + r2 * 0.1);
    let wide = 0.9 + r3 * 0.2;
    if (crownR > 0 && !isPalm(sp)) wide = clamp((crownR * 1.1) / (M.radius * s), 0.7, 1.35);
    if (isPalm(sp)) wide = clamp(1 / Math.sqrt(s), 0.85, 1.3) * (0.95 + r3 * 0.1);
    const t = purple ? [1.5, 0.42, 1.5] : S.tints[Math.floor(hash2(ix, iz, 4) * S.tints.length)];
    const k = 0.86 + hash2(ix, iz, 5) * 0.28;
    // Monterey cypress lean away from the onshore westerly.
    const yaw = sp === Sp.Cypress ? (r2 - 0.5) * 2.4 : r2 * Math.PI * 2;
    return { id: this.nextId++, x, y, z, yaw, sx: s * wide, sy: s, sz: s * wide * (0.94 + r1 * 0.12), sp, model, rnd: hash2(ix, iz, 6), tint: [t[0] * k, t[1] * k, t[2] * k], state: 0, damage: 0, shake: 0, shrub: !!S.shrub };
  }

  get(cx: number, cz: number) { return this.cells.get(cellKey(cx, cz)); }

  build(cx: number, cz: number): Cell {
    const key = cellKey(cx, cz);
    const cell: Cell = { key, cx, cz, trees: [], shrubs: null, minY: Infinity, maxY: -Infinity };
    this.cells.set(key, cell);
    const w = this.world;
    const push = (t: Tree) => { cell.trees.push(t); cell.minY = Math.min(cell.minY, t.y); cell.maxY = Math.max(cell.maxY, t.y + 40); };
    if (this.custom) { this.custom(cx, cz, (x, z, sp, h) => push(this.make(x, w.groundHeight(x, z), z, sp, h))); return cell; }
    if (!this.probed) this.probe();
    const b = w.bounds;
    const x0 = cx * CELL, z0 = cz * CELL;
    if (b && (x0 > b.maxX || x0 + CELL < b.minX || z0 > b.maxZ || z0 + CELL < b.minZ)) return cell;

    const raw = this.raw.get(key);
    let measured = 0;
    if (raw) for (let i = 0; i < raw.length; i += STRIDE) {
      let x = raw[i], z = raw[i + 1];
      const code = raw[i + 2], sp = code & 15, h = raw[i + 3], cr = raw[i + 4], park = (code & F_PARK) !== 0;
      if (park) { measured++; if (this.density < 1 && h < 12 && hash2(x * 4, z * 4, 9) > this.density) continue; }
      if (w.isWater(x, z)) continue;
      let y = w.groundHeight(x, z);
      if (!Number.isFinite(y)) continue;
      // Nudge surveyed trees that land just inside a kerb or wall.
      const bad = (px: number, pz: number, py: number) => {
        const s = w.surfaceAt(px, pz);
        return (s === 'asphalt' && this.avoidAsphalt && !park) || s === 'water' || this.blocked(px, py, pz, 0.3);
      };
      if (bad(x, z, y)) {
        let found = false;
        for (const r of [1.2, 2.4, 3.6]) {
          for (let k = 0; k < 8 && !found; k++) {
            const px = x + Math.cos(k * 0.785) * r, pz = z + Math.sin(k * 0.785) * r, py = w.groundHeight(px, pz);
            if (!w.isWater(px, pz) && !bad(px, pz, py)) { x = px; z = pz; y = py; found = true; }
          }
          if (found) break;
        }
        if (!found) continue;
      }
      push(this.make(x, y, z, sp, h, cr, (code & F_PURPLE) !== 0));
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
      if (r > p || this.kept(x, z)) continue;
      const s = w.surfaceAt(x, z);
      if (s !== 'grass' && s !== 'foliage' && !(s === 'dirt' && c === COVER.wood)) continue;
      if (w.isWater(x, z)) continue;
      const e = w.surfaceAt(x + 3, z), e2 = w.surfaceAt(x - 3, z + 2.5);
      if (e === 'asphalt' || e === 'concrete' || e2 === 'asphalt' || e2 === 'concrete') continue;
      if (cell.trees.some((t) => Math.abs(t.x - x) < 6 && Math.abs(t.z - z) < 6)) continue;
      const y = w.groundHeight(x, z);
      if (!Number.isFinite(y) || this.blocked(x, y, z, 1)) continue;
      const q = r2 < 0.65 ? (noise2(x / 160, z / 160, 21) * 3.7) % 1 : r2;
      const sp = c === COVER.wood || s === 'foliage'
        ? (q < 0.35 ? Sp.Eucalyptus : q < 0.65 ? Sp.Cypress : q < 0.9 ? Sp.Pine : Sp.Ficus)
        : (q < 0.25 ? Sp.Cypress : q < 0.4 ? Sp.Eucalyptus : q < 0.55 ? Sp.Pine : q < 0.72 ? Sp.Plane : q < 0.86 ? Sp.Broadleaf : Sp.Ficus);
      push(this.make(x, y, z, sp, this.species[sp].height * (0.75 + r3 * 0.5)));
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
      if (r > p || this.kept(x, z)) continue;
      const s = w.surfaceAt(x, z);
      if (s !== 'grass' && s !== 'foliage' && !(s === 'dirt' && c !== COVER.none)) continue;
      if (w.isWater(x, z)) continue;
      const y = w.groundHeight(x, z);
      if (!Number.isFinite(y) || this.blocked(x, y, z, 0.6)) continue;
      const sp = hash2(x * 4, z * 4, 8) < wild ? Sp.Scrub : Sp.Shrub;
      out.push(this.make(x, y, z, sp, (sp === Sp.Scrub ? 0.7 : 0.9) + r2 * 1.2));
    }
    return out;
  }
}
