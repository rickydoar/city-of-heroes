import * as THREE from 'three';
import type { BuildingAccess, WorldSystem } from '@/contracts';
import { L } from './geo';
import { K, KINDS, boundsOf } from './kit';
import { obstacleAt, Probe, RoofBox, roofBoxes } from './probe';
import { SHOPS } from './shops';
import { Family, familyOf, flavorOf, Flavor, Info, Recipe, RECIPES } from './styles';

/** Floats per placed piece: kind, x, y, z, yaw, sx, sy, sz, tintA(3), layer, tintB(3), variant, seed, wear, group. */
export const STRIDE = 19;
export const F_KIND = 0, F_X = 1, F_YAW = 4, F_S = 5, F_A = 8, F_B = 12, F_SEED = 16, F_WEAR = 17, F_GROUP = 18;

type Ring = [number, number][];
type EdgeKind = 'street' | 'shop' | 'side' | 'party';

export interface Env { world: WorldSystem; access: BuildingAccess; density: number; maxPerBuilding: number; signs: SignBook }

const range = (a: number, b: number) => Array.from({ length: b - a }, (_, i) => a + i);
// Indices into the sign atlas (dev/detail/tools/build_textures.py).
const CJK_SMALL = [...range(40, 46), ...range(96, 120)], CJK_TALL = [...range(10, 16), ...range(84, 96)];
const SMALL_BY_TRADE = [[16, 17, 28, 31, 47, 120], [18, 19, 26, 32, 35, 46, 125, 127], [20, 24, 25, 27, 30, 33, 120, 122, 123, 126], [21, 23, 34, 120, 121, 123], [22, 29, 124], [36, 37, 38, 39, 121]];
const TALL_BY_TRADE = [[2, 6], [6, 3, 9, 82], [4], [80], [1, 7, 83], []];
const HOTELS = [0, 8, 81, 7, 83];

/** Remembers which blade signs hang where, so the same one does not repeat along a street. */
export class SignBook {
  private by = new Map<number, { id: number; x: number; z: number }[]>();
  private own = new Map<number, number[]>();
  release(b: number) {
    for (const s of this.own.get(b) ?? []) { const l = this.by.get(s)!; this.by.set(s, l.filter((q) => q.id !== b)); }
    this.own.delete(b);
  }
  /** The preferred sign if no neighbour within `gap` shows it, else another free one, else -1. */
  claim(b: number, x: number, z: number, first: number, pool: number[], r: () => number, gap: number) {
    const free = (s: number) => !(this.by.get(s) ?? []).some((q) => Math.hypot(q.x - x, q.z - z) < gap);
    let s = first >= 0 && free(first) ? first : -1;
    const o = Math.floor(r() * pool.length);
    for (let i = 0; s < 0 && i < pool.length; i++) { const c = pool[(o + i) % pool.length]; if (free(c)) s = c; }
    if (s < 0) return -1;
    if (!this.by.has(s)) this.by.set(s, []);
    this.by.get(s)!.push({ id: b, x, z });
    if (!this.own.has(b)) this.own.set(b, []);
    this.own.get(b)!.push(s);
    return s;
  }
}

export function rng(seed: number) {
  let s = (Math.imul(seed | 0, 2654435761) ^ 0x9e3779b9) >>> 0 || 1;
  const f = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
  f(); f();
  return f;
}
const pick = <T>(r: () => number, a: T[]) => a[Math.floor(r() * a.length) % a.length];
function weighted(r: () => number, a: [string, number][]) { let t = r() * a.reduce((s, e) => s + e[1], 0); for (const [k, w] of a) if ((t -= w) <= 0) return k; return a[0][0]; }

const colCache = new Map<number, number[]>();
function lin(c: number) {
  let v = colCache.get(c);
  if (!v) { v = [((c >> 16) & 255) / 255, ((c >> 8) & 255) / 255, (c & 255) / 255].map((x) => x ** 2.2); if (colCache.size > 4000) colCache.clear(); colCache.set(c, v); }
  return v;
}
const BRICK_MEAN = [0.15, 0.085, 0.07], WOOD_MEAN = [0.13, 0.085, 0.055];
function mix(a: number, b: number, t: number) {
  const f = (s: number) => Math.round(((a >> s) & 255) * (1 - t) + ((b >> s) & 255) * t);
  return (f(16) << 16) | (f(8) << 8) | f(0);
}
function mute(c: number, k = 0.6, max = 190) {
  const r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255, l = r * 0.3 + g * 0.59 + b * 0.11;
  const f = (v: number) => Math.max(0, Math.min(max, Math.round((l + (v - l) * k) * 0.85 + 12)));
  return (f(r) << 16) | (f(g) << 8) | f(b);
}

export function area2(r: Ring) { let a = 0; for (let i = 0, j = r.length - 1; i < r.length; j = i++) a += r[j][0] * r[i][1] - r[i][0] * r[j][1]; return a / 2; }
export function inside(r: Ring, x: number, z: number) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const [xi, zi] = r[i], [xj, zj] = r[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) c = !c;
  }
  return c;
}
function edgeDist(r: Ring, x: number, z: number) {
  let best = Infinity;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const ax = r[j][0], az = r[j][1], dx = r[i][0] - ax, dz = r[i][1] - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)));
    best = Math.min(best, Math.hypot(ax + dx * t - x, az + dz * t - z));
  }
  return best;
}

interface Edge {
  i: number; x: number; z: number; tx: number; tz: number; nx: number; nz: number; len: number; yaw: number; kind: EdgeKind;
  /** World y below which a neighbour hides this wall. */
  cover: number;
  /** Turn at each end: >0 convex. */
  turn0: number; turn1: number;
  nb: number; bw: number;
  /** Occupied spans [u0, u1, y0, y1]. */
  used: number[][];
}

function edgesOf(ring: Ring, kinds: EdgeKind[] | undefined, bay: number): Edge[] {
  const n = ring.length, out: Edge[] = [];
  for (let i = 0; i < n; i++) {
    const [x, z] = ring[i], [x1, z1] = ring[(i + 1) % n];
    const len = Math.hypot(x1 - x, z1 - z) || 1e-4, tx = (x1 - x) / len, tz = (z1 - z) / len;
    const nb = Math.max(1, Math.floor(len / bay + 0.5));
    out.push({ i, x, z, tx, tz, nx: -tz, nz: tx, len, yaw: Math.atan2(-tz, tx), kind: kinds?.[i] ?? 'side', cover: -Infinity, turn0: 0, turn1: 0, nb, bw: len / nb, used: [] });
  }
  for (let i = 0; i < n; i++) {
    const a = out[i], b = out[(i + 1) % n];
    const t = Math.atan2(-(a.tx * b.tz - a.tz * b.tx), a.tx * b.tx + a.tz * b.tz);
    a.turn1 = b.turn0 = t;
  }
  return out;
}

/** Normalise to counter-clockwise seen from above. */
function orient(ring: Ring, kinds?: EdgeKind[]): [Ring, EdgeKind[] | undefined] {
  if (area2(ring) <= 0) return [ring, kinds];
  const n = ring.length, r = ring.slice().reverse();
  return [r, kinds && r.map((_, k) => kinds[(2 * n - 2 - k) % n])];
}

export interface Layout { spans: Span[]; data: Float32Array; count: number; cx: number; cz: number; rad: number; y0: number; y1: number }

const IRONS = [0x2a2a2c, 0x34302e, 0x3a3e40, 0x46382f, 0x2c3430, 0x5e5e5a];
const GLAZES = [0x4a6e56, 0x4c6a60, 0x9a8048, 0x4a6070, 0x5e6c4e];
const REDS = [0x7e3e34, 0x74443a, 0x84483a, 0x4e6250, 0x6a3c36];
const GILTS = [0x3a3836, 0x4e5e50, 0x8a7850, 0x6a4438, 0x34343a];
const ODDS = [0x6a4a44, 0x4a5668, 0x7a6e54, 0x56604e, 0x8a8478, 0x5e5262, 0x8a6a50];
const PIPES = [0x6a6a66, 0x4a4a48, 0x7a7058, 0x5a4a40, 0x8a867c];
const CLUTTER = ['clutterBoxes', 'clutterPlants', 'clutterLaundry', 'clutterUnit', 'clutterBike', 'clutterGarden', 'clutterBoxes'];
const TIDY = ['clutterPlants', 'clutterGarden', 'clutterUnit', 'clutterBike'];
const CASINGS = [0xa8a69e, 0x9c968a, 0x8a8c8c, 0xb0aa98, 0x7e7a72, 0x6e7072, 0xa09484];
const COVERS = [0x5a5e60, 0x6a6458, 0x4a5450, 0x7a7468];

/** A cable slung across a street, with alternative anchors [x, y, z, length, other building] to try. */
export interface Span { i: number; alts: number[][]; other: Layout | null | undefined; ok: boolean; to: number }

/** True when a span anchored through (x, y, z) along yaw would cut into any piece of `d`. */
export function spanHits(d: ArrayLike<number>, kind: number, x: number, y: number, z: number, yaw: number, len: number, skip = -1) {
  const lanterns = kind === K.lanternString, sag = lanterns ? 1.1 : 1.3, hang = lanterns ? 0.85 : 0.25, pad = lanterns ? 0.35 : 0.3;
  const ax = Math.cos(yaw), az = -Math.sin(yaw);
  for (let o = 0; o < d.length; o += STRIDE) {
    if (o === skip) continue;
    const k = d[o], bb = boundsOf(k);
    if (bb.max.z < 0.4 && k !== K.lanternString && k !== K.spanWire) continue; // hugs the wall
    const rx = d[o + 1] - x, rz = d[o + 3] - z, sx = d[o + 5], sy = d[o + 6], sz = d[o + 7];
    const reach = Math.max(Math.abs(bb.min.x), Math.abs(bb.max.x)) * sx + Math.max(Math.abs(bb.min.z), Math.abs(bb.max.z)) * sz;
    if (Math.abs(-rx * az + rz * ax) > reach + pad || Math.abs(rx * ax + rz * az) > len / 2 + reach) continue;
    const y0 = d[o + 2] + bb.min.y * sy - 0.15, y1 = d[o + 2] + bb.max.y * sy + 0.15;
    if (y0 > y || y1 < y - sag - hang) continue;
    const c = Math.cos(d[o + 4]), s = Math.sin(d[o + 4]);
    for (let t = -len / 2; t <= len / 2; t += 0.25) {
      const px = x + ax * t - d[o + 1], pz = z + az * t - d[o + 3];
      const lx = px * c - pz * s, lz = px * s + pz * c;
      if (lx < bb.min.x * sx - pad || lx > bb.max.x * sx + pad || lz < bb.min.z * sz - pad || lz > bb.max.z * sz + pad) continue;
      const q = t / len + 0.5, cy = y - sag * 4 * q * (1 - q);
      if (cy + 0.1 > y0 && cy - hang < y1) return true;
    }
  }
  return false;
}
const HVACS = [0xa8a69e, 0x9a9c9a, 0xb4ae9e, 0x8c8e8c, 0xa09a8c];
const ACCENTS = [0x5a3a34, 0x3a4a44, 0x6a5a3a, 0x3a4250, 0xc8b890, 0x7a6a5a, 0x4a5a5a];

class Builder {
  out: number[] = [];
  r: () => number;
  fam: Family; rec: Recipe; fl: Flavor;
  wall: number[]; trim: number[]; accent: number[]; iron: number[];
  layer: number; trimHex: number; wallHex: number;
  fh: number; gs: number; floors: number; bay: number; ww: number; wh: number; sill: number;
  h: number; minY: number; tower: boolean; worldTrim: boolean; grid: boolean; wear: number; group = 1;
  ring: Ring; edges: Edge[];
  cornice = ''; spans: Span[] = []; clutter: number; glaze: number[]; red: number[]; gilt: number[];

  constructor(public b: Info, public env: Env, public pr: Probe | null) {
    const r = (this.r = rng(b.id * 7919 + 13));
    this.fam = familyOf(b); const rec = (this.rec = RECIPES[this.fam]);
    let kinds = b.edges as EdgeKind[] | undefined;
    [this.ring, kinds] = orient(b.footprint, kinds);
    let cx = 0, cz = 0; for (const p of this.ring) { cx += p[0]; cz += p[1]; } cx /= this.ring.length; cz /= this.ring.length;
    const d = env.world.districtAt?.(cx, cz);
    this.fl = flavorOf(d ? `${d.id} ${d.name}` : '');
    if (this.fam === 'china') this.fl = flavorOf('chinatown');

    this.h = b.topY - b.baseY;
    this.minY = Math.max(b.baseY, b.minY ?? b.baseY);
    this.worldTrim = b.gridStart !== undefined;
    this.grid = !!b.bayWidth && !!b.floorHeight && !b.photoFacade;
    this.fh = b.floorHeight && b.floorHeight > 1.5 ? b.floorHeight : rec.floor;
    this.bay = b.bayWidth && b.bayWidth > 0.8 ? b.bayWidth : rec.bay;
    const hasShop = !!kinds?.includes('shop');
    this.gs = b.gridStart ?? (b.groundFloorHeight ?? (hasShop ? 4.4 : this.fh));
    this.floors = b.floors ?? Math.max(0, Math.floor((this.h - this.gs) / this.fh + 0.2));
    this.ww = b.windowWidth ?? rec.ww; this.wh = b.windowHeight ?? rec.wh; this.sill = b.windowSill ?? (1 - this.wh) * 0.55;
    this.tower = pr?.tower || !!b.tiers || this.fam === 'glass' || (this.worldTrim && b.windowSill !== undefined && Math.abs(this.sill - (1 - this.wh) / 2) < 1e-4);

    this.layer = pr && pr.layer >= 0 ? pr.layer : rec.layer;
    this.wallHex = pr && pr.wall >= 0 ? pr.wall : b.color ?? rec.color;
    if (this.fam === 'glass' && !(pr && pr.wall >= 0)) this.wallHex = 0x5a5e62;
    const w = lin(this.wallHex);
    this.wall = this.layer === L.brick ? w.map((v, i) => Math.min(2.6, v / BRICK_MEAN[i])) : this.layer === L.staves ? w.map((v, i) => Math.min(2.5, v / WOOD_MEAN[i])) : w;
    this.trimHex = b.trimColor ?? pick(r, rec.trim);
    this.trimHex = this.fam === 'china' ? mute(this.trimHex, 0.6, 180) : mute(this.trimHex, 0.75, 205);
    this.clutter = rec.clutter * this.fl.clutter * env.density;
    this.glaze = lin(pick(r, GLAZES)); this.red = lin(pick(r, REDS)); this.gilt = lin(pick(r, GILTS));
    this.trim = lin(this.trimHex);
    this.accent = lin(mute(r() < 0.6 ? mix(this.wallHex, pick(r, ACCENTS), 0.35) : mix(this.trimHex, this.wallHex, 0.4), 0.7, 200));
    this.iron = lin(pick(r, IRONS));
    this.wear = this.fam === 'glass' || this.fam === 'modern' ? 0.4 : this.fam === 'victorian' || this.fam === 'civic' ? 0.5 + r() * 0.4 : 0.7 + r() * 0.6;

    this.edges = edgesOf(this.ring, kinds, this.bay);
    this.survey(!!kinds, cx, cz);
  }

  survey(known: boolean, cx: number, cz: number) {
    const { access, world } = this.env;
    for (const e of this.edges) {
      if (e.len < 1) continue;
      let cov = Infinity;
      for (const t of [0.25, 0.5, 0.75]) {
        const o = access.at(e.x + e.tx * e.len * t + e.nx * 0.8, e.z + e.tz * e.len * t + e.nz * 0.8) as Info | null;
        let c = -Infinity;
        if (o && o.id !== this.b.id && (o.minY ?? o.baseY) < this.b.topY) {
          c = o.topY;
          if (o.tiers) { const px = e.x + e.tx * e.len * t + e.nx * 0.8, pz = e.z + e.tz * e.len * t + e.nz * 0.8; c = -Infinity; for (const tr of o.tiers) if (inside(tr.footprint, px, pz)) c = Math.max(c, tr.topY); }
        }
        cov = Math.min(cov, c);
      }
      e.cover = cov;
      if (!known && cov > this.b.baseY + 2) e.kind = 'party';
    }
    if (!known) {
      const roads = world.roadsNear?.(new THREE.Vector3(cx, this.b.baseY, cz), 60) ?? [];
      let best: Edge | null = null, bd = Infinity;
      for (const e of this.edges) {
        if (e.kind === 'party' || e.len < 3) continue;
        const mx = e.x + e.tx * e.len / 2, mz = e.z + e.tz * e.len / 2;
        let dist = Infinity;
        for (const rd of roads) for (let i = 0; i + 1 < rd.points.length; i++) {
          const a = rd.points[i], c = rd.points[i + 1], dx = c.x - a.x, dz = c.z - a.z;
          const t = Math.max(0, Math.min(1, ((mx - a.x) * dx + (mz - a.z) * dz) / (dx * dx + dz * dz || 1)));
          const qx = a.x + dx * t - mx, qz = a.z + dz * t - mz, q = Math.hypot(qx, qz);
          if (q < dist && qx * e.nx + qz * e.nz > 0) dist = q;
        }
        if (dist < 22) e.kind = 'street';
        const score = dist === Infinity ? 1000 - e.len : dist;
        if (score < bd) { bd = score; best = e; }
      }
      if (best) best.kind = 'street';
      if ((!this.rec.home && this.r() < 0.6) || this.fam === 'china') for (const e of this.edges) if (e.kind === 'street') e.kind = 'shop';
    }
  }

  add(kind: string, x: number, y: number, z: number, yaw: number, sx = 1, sy = 1, sz = 1, a = this.trim, b = this.accent, variant = 0, group = 0) {
    if (this.out.length >= this.env.maxPerBuilding * STRIDE) return;
    this.out.push(K[kind], x, y, z, yaw, sx, sy, sz, a[0], a[1], a[2], this.layer, b[0], b[1], b[2], variant, this.r(), this.wear, group);
  }
  on(e: Edge, kind: string, u: number, y: number, d = 0, sx = 1, sy = 1, sz = 1, a = this.trim, b = this.accent, variant = 0, group = 0) {
    this.add(kind, e.x + e.tx * u + e.nx * d, y, e.z + e.tz * u + e.nz * d, e.yaw, sx, sy, sz, a, b, variant, group);
  }
  /** Repeat a linear module along an edge. */
  run(e: Edge, kind: string, y: number, s = 1, a = this.trim, b = this.accent, d = 0, u0 = 0, u1 = e.len, wrap = true) {
    const k = KINDS[K[kind]];
    if (wrap) {
      const ext = (t: number) => (t > 0.2 ? Math.min(1.2, Math.tan(Math.min(t, 1.8) / 2)) * k.size[2] * s * 0.75 : 0);
      if (u0 === 0) u0 -= ext(e.turn0);
      if (u1 === e.len) u1 += ext(e.turn1);
    }
    const len = u1 - u0; if (len < 0.3) return;
    const mod = k.size[0] * (kind === 'parapet' || kind === 'parapetMetal' || kind === 'belt' ? 2 : s);
    const n = Math.max(1, Math.round(len / mod)), w = len / n;
    for (let i = 0; i < n; i++) this.on(e, kind, u0 + (i + 0.5) * w, y, d, w / k.size[0], s, s, a, b);
  }
  free(e: Edge, u0: number, u1: number, y0: number, y1: number) {
    if (y0 < e.cover) return false;
    for (const q of e.used) if (u0 < q[1] && u1 > q[0] && y0 < q[3] && y1 > q[2]) return false;
    return true;
  }
  take(e: Edge, u0: number, u1: number, y0: number, y1: number) { e.used.push([u0, u1, y0, y1]); }
  clear(e: Edge, u: number, d: number, y: number) {
    const o = this.env.access.at(e.x + e.tx * u + e.nx * d, e.z + e.tz * u + e.nz * d);
    return !o || o.id === this.b.id || o.topY < y;
  }
  fy(f: number) { return this.b.baseY + this.gs + f * this.fh; }
  ground(e: Edge, u: number, d = 1) { const g = this.env.world.groundHeight?.(e.x + e.tx * u + e.nx * d, e.z + e.tz * u + e.nz * d); return Number.isFinite(g) ? g : this.b.baseY; }
  /** First storey fully above the street. */
  get f0() { let f = this.gs > 1 ? 0 : 1; while (f < this.floors && this.fy(f) < this.minY - 0.1) f++; return f; }

  build(): Layout {
    const b = this.b;
    const pitched = b.roof === 'gabled' || b.roof === 'hipped';
    const tiers = b.tiers?.length ? b.tiers : null;
    const front = this.edges.filter((e) => (e.kind === 'street' || e.kind === 'shop') && e.len > 3).sort((p, q) => q.len - p.len);
    const top0 = tiers ? tiers[0].topY : b.topY;

    if (!pitched) this.roofline(this.edges, top0, !!tiers);
    if (tiers) for (let i = 1; i < tiers.length; i++) {
      const [r] = orient(tiers[i].footprint);
      this.roofline(edgesOf(r, undefined, this.bay).map((e) => ({ ...e, kind: 'street' as EdgeKind })), tiers[i].topY, true);
    }
    if (this.h > 4) {
      for (const e of this.edges) if (e.kind === 'shop' && e.len > 3.5 && this.minY <= b.baseY + 0.5) this.shops(e, e === front[0]);
      if (!this.tower && !b.photoFacade) this.facades(front, pitched);
      else if (this.tower && this.fam === 'stone') this.hotelSign(front);
      if (this.fam === 'garage') this.hotelSign(front, 5);
    }
    if (pitched) this.pitched();
    else this.roof(tiers ? orient(tiers[tiers.length - 1].footprint)[0] : this.ring, b.topY);

    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of this.ring) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    return { spans: this.spans, data: new Float32Array(this.out), count: this.out.length / STRIDE, cx: (x0 + x1) / 2, cz: (z0 + z1) / 2, rad: Math.hypot(x1 - x0, z1 - z0) / 2, y0: b.baseY, y1: b.topY + 10 };
  }

  // ---------------------------------------------------------------- cornices and parapets
  roofline(edges: Edge[], top: number, tiered: boolean) {
    const r = this.r, rec = this.rec;
    if (this.h < 3) return;
    let cornice = weighted(r, rec.cornice);
    if (this.tower) cornice = this.fam === 'stone' ? 'corniceClassic' : '';

    if (this.b.photoFacade && this.fam !== 'stone') cornice = '';
    this.cornice = cornice;
    const modern = this.fam === 'glass' || this.fam === 'modern' || (this.tower && this.fam !== 'stone');
    const hasParapet = r() < rec.parapet || !!cornice;
    const s = THREE.MathUtils.clamp(0.8 + this.h / 32, 0.85, this.tower ? 2.4 : 1.8) * (this.fam === 'civic' ? 1.25 : 1) * (0.9 + r() * 0.2);
    const ps = THREE.MathUtils.clamp(0.7 + this.h / 50, 0.7, 1.6) * (0.8 + r() * 0.5);
    // Keep the cornice above the highest window heads.
    const lastHead = this.floors > 0 ? this.fy(this.floors - 1) + (this.sill + this.wh) * this.fh + 0.3 : top - 1;
    const room = this.tower ? 2.2 : Math.max(0.15, Math.min(1.2, top - lastHead));
    let col = this.trim;
    if (cornice === 'corniceClassic' && this.fam !== 'edwardian') col = lin(mix(this.layer === L.brick ? this.trimHex : this.wallHex, this.trimHex, 0.5));
    if (cornice === 'corniceBrick') col = lin(pick(r, [0x4a5a50, 0x5a4a40, 0x6a6a66, 0x3a3a3a, 0x8a8070]));
    if (cornice === 'eavePagoda') col = this.glaze;
    if (this.fam === 'china' && (cornice === 'corniceSimple' || cornice === 'corniceVictorian')) col = lin(mix(this.layer === L.brick ? 0x9a9080 : mute(this.wallHex, 0.6), this.trimHex, 0.25 + r() * 0.4));
    const colB = cornice === 'eavePagoda' ? this.red : cornice === 'eaveTile' ? lin(0x5a4030) : this.accent;
    // Some pagoda eaves crown only the middle of the front.
    const partial = cornice === 'eavePagoda' && r() < 0.45;
    const coping = modern ? lin(this.fam === 'glass' ? 0x6a6e72 : mix(this.wallHex, this.trimHex, 0.5)) : lin(mix(this.layer === L.brick ? 0x8a847a : this.wallHex, 0x9a968e, 0.6));
    const balus = (this.fam === 'civic' || (this.fam === 'stone' && !this.tower)) && r() < 0.6;
    const rail = !balus && (this.fam === 'modern' || this.fam === 'stucco' || this.fam === 'garage') && r() < 0.3;
    const wrapAll = this.fam === 'stone' || this.fam === 'civic' || this.fam === 'office' || r() < 0.25;

    for (const e of edges) {
      if (e.len < 0.8 || e.cover > top + 0.5) continue;
      const front = e.kind === 'street' || e.kind === 'shop';
      const ornate = cornice && e.kind !== 'party' && (front || wrapAll || (e.kind === 'side' && e.len < 4));
      if (ornate) {
        const k = KINDS[K[cornice]], H = k.size[1] * s;
        const eave = cornice === 'eaveTile' || cornice === 'eavePagoda';
        const y = eave ? top - Math.min(room, 0.3) : top - Math.min(room, H * (this.tower ? 0.8 : 0.45));
        if (cornice === 'eavePagoda') {
          const es = Math.min(s, 1.25), inset = partial && e.len > 9 ? e.len * (0.15 + r() * 0.15) : e.turn0 > 0.5 ? 0.2 : 0.7;
          if (partial && e.len > 9) this.run(e, 'parapet', top, ps, coping, coping);
          this.eave(e, y, es, inset, e.len - inset);
        } else this.run(e, cornice, y, s, col, colB, this.tower ? 0.2 : 0);
        if (balus && e.len > 4) this.run(e, 'balustrade', y + H - 0.05, s, col, col, -0.05, 0, e.len, false);
        if (this.fam === 'victorian' && front && e.len > 5 && e.len < 14 && r() < 0.45) {
          const w = Math.min(e.len * 0.6, 4.5) / 3.2;
          this.on(e, 'pediment', e.len / 2, y + H - 0.05, 0.1, w, w * 0.9, 1, col, colB);
        }
      } else if (hasParapet || tiered) {
        if (modern) this.run(e, 'parapetMetal', top, this.tower ? 1.3 : 0.8, coping, coping, this.tower ? 0.1 : 0);
        else this.run(e, 'parapet', top, ps, coping, coping);
        if (rail && e.kind !== 'party' && e.len > 3) this.run(e, 'roofRail', top + (modern ? 0.9 : 0.9 * ps) - 0.3, 1, this.iron, this.iron, -0.15, 0, e.len, false);
      }
    }
  }

  eave(e: Edge, y: number, s: number, u0: number, u1: number) {
    if (u1 - u0 < 1.5) return;
    this.run(e, 'eavePagoda', y, s, this.glaze, this.red, 0, u0, u1, false);
    this.on(e, 'eaveEndL', u0, y, 0, s, s, s, this.glaze, this.red);
    this.on(e, 'eaveEnd', u1, y, 0, s, s, s, this.glaze, this.red);
  }

  sign(e: Edge, u: number, first: number, pool: number[], gap: number) {
    return this.env.signs.claim(this.b.id, e.x + e.tx * u, e.z + e.tz * u, first, pool, this.r, gap);
  }

  // ---------------------------------------------------------------- storefronts
  shops(e: Edge, main: boolean) {
    const r = this.r, rec = this.rec, fl = this.fl;
    const tall = this.tower || !!this.b.photoFacade;
    const gh = this.b.groundFloorHeight ?? 4.4;
    const cnt = Math.max(1, Math.floor(e.len / (tall ? 9 : 7.5) + 0.5)), sw = e.len / cnt;
    const k = gh / 4.4;
    const cjk = fl.cjk;
    const lamps = this.fam === 'china' && r() < 0.4;
    const pent = this.fam === 'china' && main && this.cornice !== 'eavePagoda' && this.floors > 1 && r() < 0.3;
    if (pent) { this.eave(e, this.fy(0) + 0.15, 0.85, 0.8, e.len - 0.8); this.take(e, 0, e.len, this.fy(0) - 0.5, this.fy(0) + 0.9); }
    for (let i = 0; i < cnt; i++) {
      const u = (i + 0.5) * sw;
      let id = -1, y0 = this.b.baseY, width = sw - 1.5;
      if (this.pr) {
        for (const s of this.pr.shops) {
          const dx = s.x - e.x, dz = s.z - e.z, su = dx * e.tx + dz * e.tz, sd = dx * e.nx + dz * e.nz;
          if (Math.abs(su - u) < sw * 0.3 && sd > -0.5 && sd < 3.5) { id = s.id; y0 = s.y - (sd > 1 ? 4.1 : sd < -0.3 ? 3.59 : 3.8); if (sd < 1 && s.w < 7.5) width = s.w; break; }
        }
      }
      const probed = id >= 0 && id < SHOPS.length;
      if (!probed) {
        id = fl.cjk && r() < 0.85 ? 24 + Math.floor(r() * 6) : Math.floor(r() * 22);
        if (!fl.cjk && id >= 20) id += 10;
        if (tall && id < 24) id = Math.floor(r() * 20);
        if (this.worldTrim) y0 = this.b.baseY + Math.min(this.ground(e, u) - this.b.baseY, 0.25) - 0.15;
      }
      const S = SHOPS[id];
      if (tall && this.worldTrim && i === cnt >> 1) continue; // the world covers the lobby
      if (!this.clear(e, u, 1.8, y0 + 2) || y0 + 3.3 - this.ground(e, u) < 2.9) continue;
      const w = Math.max(2, Math.min(width, sw - 1.0));
      const bg = S.bg, light = ((bg >> 16) & 255) + ((bg >> 8) & 255) > 330;
      const cloth = lin(mute(r() < (cjk ? 0.4 : 0.75) ? (light ? S.fg : bg) : pick(r, fl.awningCols), 0.72, 175));
      const cream = lin(light ? 0xa8a294 : mix(mute(S.fg, 0.5), 0x8a8478, 0.45));
      const head = y0 + (tall ? 3.9 : 3.3) * k;

      if (!this.worldTrim && !tall) this.on(e, 'fascia', u, y0 + 3.4 * k, 0, Math.min(w, 4.4) / 4, 0.85 * k, 1, this.trim, this.trim, 48 + id);
      const wantAwning = (S.awning ? rec.awning : rec.awning * 0.15) * fl.awnings;
      const roll = r();
      if (roll < wantAwning) {
        const kind = weighted(r, [['awning', 0.4], ['awningOpen', 0.3], ['awningFlat', S.trade === 4 ? 0.6 : 0.2], ['awningShed', tall ? 0 : 0.07 * this.clutter]]);
        const stripes = (kind === 'awning' || kind === 'awningOpen') && r() < 0.25 ? 1 : 0;
        const depth = 0.8 + r() * 0.35, drop = 0.8 + r() * 0.15;
        if (kind === 'awningShed') this.on(e, kind, u, head - 0.05, 0.02, w / 5, 0.9, depth, cloth, lin(pick(r, [0x6e706e, 0x5e6a62, 0x6e5a50, 0x5a6068])));
        else this.on(e, kind, u, head, 0.02, (w * (kind === 'awningOpen' ? 0.92 : 1)) / 5, drop, depth, cloth, cream, stripes);
      } else if (r() < rec.canopy * (tall ? 1 : this.worldTrim ? 0 : 0.6)) {
        const c = lin(pick(r, [0x2c2e30, 0x4a4c4e, 0x5a5048]));
        this.on(e, 'canopy', u, head + 0.02, 0, w / 5, tall ? 1 : 0.6, tall ? 1.1 : 0.75, c, c);
      }
      if (lamps && !pent) { const c = lin(0x9a3428); for (const q of [-1, 1]) this.on(e, 'lantern', u + q * (w / 2 - 0.3), y0 + 4.9, 0.9, 1, 1, 1, c, c); }
      else if (!tall && this.clutter > 0.3 && r() < 0.25) this.on(e, 'wallLamp', u + w * 0.3, y0 + 4.75 * k, 0.1);
      // blade sign on the pier between units
      if (!pent && r() < rec.blade * fl.signs * 0.7) {
        const bu = i * sw + (i === 0 ? 0.35 : 0);
        if (this.clear(e, bu, 1.2, y0 + 3)) {
          const s = 0.85 + r() * 0.35, by = y0 + (tall ? 4.6 : 4.75) * k + (cjk ? r() * 0.5 : 0);
          if (by + 1.4 * s < this.b.topY) {
            const own = cjk && id < 24 ? -1 : 16 + id;
            const sid = this.sign(e, bu, cjk && r() < 0.5 ? -1 : own, cjk ? CJK_SMALL : SMALL_BY_TRADE[S.trade], cjk ? 90 : 70);
            if (sid >= 0) { this.on(e, 'bladeSmall', bu, by, 0.1, 1, s, s * (0.9 + r() * 0.2), this.trim, this.trim, sid); this.take(e, bu - 0.5, bu + 0.5, by, by + 1.4 * s); }
          }
        }
      }
      if (main && (S.tall >= 0 || cjk) && this.floors >= 2 && this.h > 11 && r() < 0.25 * rec.blade * fl.signs * 2) this.tallSign(e, i === 0 ? 0.5 : i * sw, cjk && S.tall < 10 ? -1 : S.tall, cjk ? CJK_TALL : TALL_BY_TRADE[S.trade]);
    }
  }

  tallSign(e: Edge, u: number, first: number, pool: number[]) {
    const y = this.fy(this.f0) + 0.9, s = this.floors - this.f0 >= 3 ? 1.25 : 0.95, H = 3.6 * s;
    if (y + H > this.b.topY - 0.5 || !this.free(e, u - 0.6, u + 0.6, y, y + H) || !this.clear(e, u, 2, y)) return;
    if (e.used.some((q) => q[4] === 1)) return;
    const id = this.sign(e, u, first, pool, 160);
    if (id < 0) return;
    this.on(e, 'bladeTall', u, y, 0.1, 1.2, s, s, this.trim, this.trim, id);
    e.used.push([u - 0.8, u + 0.8, y, y + H, 1]);
  }
  hotelSign(e: Edge[], id = -1) {
    const f = e[0]; if (!f || this.floors < 3) return;
    if (id < 0 && this.r() > 0.12 * this.fl.hotels) return;
    const pool = id >= 0 ? [] : this.fl.cjk ? CJK_TALL : HOTELS;
    this.tallSign(f, Math.min(f.len - 1, Math.max(1, Math.round(f.nb * (this.r() < 0.5 ? 0.15 : 0.85)) * f.bw)), id >= 0 ? id : this.fl.cjk ? -1 : 0, pool);
  }

  // ---------------------------------------------------------------- upper facades
  facades(front: Edge[], pitched: boolean) {
    const r = this.r, rec = this.rec, fl = this.fl, f0 = this.f0;
    if (this.fam === 'garage') return;
    const nf = this.floors - f0;
    this.hotelSign(front);

    // entrance canopy or marquee
    if (front[0] && front[0].kind === 'street' && this.minY <= this.b.baseY + 0.5 && !rec.home) {
      const d = this.pr?.doors;
      let e = front[0], u = (Math.floor(e.nb / 2) + 0.5) * e.bw, y = this.ground(e, u) + 3.6, ok = !this.worldTrim;
      if (d && d.length >= 3) for (const c of front) {
        const dx = d[0] - c.x, dz = d[2] - c.z, cu = dx * c.tx + dz * c.tz, cd = dx * c.nx + dz * c.nz;
        if (Math.abs(cd) < 0.5 && cu > 0 && cu < c.len) { e = c; u = cu; y = d[1] + 0.95; ok = true; }
      }
      if (ok && e.len > 6 && this.clear(e, u, 3.5, y)) {
        const g = this.ground(e, u, 3);
        if ((this.fam === 'stone' || this.fam === 'edwardian' || this.fam === 'brick') && this.h > 14 && r() < 0.3 * fl.hotels && y - g > 2.8) {
          const c = lin(pick(r, [0x34443a, 0x5a3432, 0x30384a, 0x2e2e30]));
          this.on(e, 'marquee', u, g + 3.1, 0, 0.85, 3.1 / 3.2, 0.85, c, c);
          this.take(e, u - 1.6, u + 1.6, y - 1, y + 1);
        } else if (r() < rec.canopy + 0.15) {
          const c = lin(0x34363a); this.on(e, 'canopy', u, y, 0, 0.6, 0.6, 0.8, c, c);
          this.take(e, u - 1.5, u + 1.5, y - 0.5, y + 1);
        }
      }
    }

    // trim the world does not provide
    if (!this.worldTrim) {
      const belts = r() < rec.belt, pils = r() < rec.pilaster;
      for (const e of front) {
        if (belts) for (let f = 0; f < this.floors; f++) if (this.fy(f) > this.b.baseY + 1 && (f === f0 || f === this.floors - 1 || this.fam === 'civic')) this.run(e, 'belt', this.fy(f), 1);
        if (pils && e.nb > 1) for (let k = 1; k < e.nb; k++) for (let f = f0; f < this.floors; f++) this.on(e, 'pilaster', k * e.bw, this.fy(f), 0, Math.min(1.2, (e.bw * (1 - this.ww)) / 0.8), this.fh / 3.5, 1);
      }
    } else if ((this.fam === 'stone' || this.fam === 'civic' || this.fam === 'brick') && r() < 0.5) {
      // a heavier moulded course over the base storey
      const f = this.gs > 1 ? (nf > 5 ? 1 : 0) : 1;
      if (f < this.floors - 1) for (const e of front) this.run(e, 'belt', this.fy(f) + 0.12, 1.25, this.trim, this.trim, 0.06);
    }
    if (nf < 1) { this.pipes(); this.hangSpans(); return; }

    // bay windows
    const bayKind = pick(r, rec.bayKinds);
    if (r() < rec.bays * fl.bays && this.h < 40) {
      const maxF = Math.min(this.floors, f0 + 6);
      for (const e of front.slice(0, this.fam === 'victorian' ? 1 : 2)) {
        if (e.len < 5) continue;
        const span = e.bw < 3.1 && e.nb >= 2 && (e.nb >= 4 || this.fam !== 'victorian') ? 2 : 1;
        let W = span * e.bw;
        const slots: number[] = [];
        if (this.fam === 'victorian' || e.len < 9) {
          W = THREE.MathUtils.clamp(e.bw * (e.bw < 2.8 && e.nb >= 3 ? 1.6 : 1.15), 2.8, 4.2);
          W = Math.min(W, e.len - 1.6);
          const door = (Math.floor(e.nb / 2) + 0.5) * e.bw;
          if (e.len > 11) slots.push(W / 2 + 0.6, e.len - W / 2 - 0.6);
          else if (e.nb % 2 === 1 && e.len > 6.5) slots.push(r() < 0.5 ? W / 2 + 0.35 : e.len - W / 2 - 0.35);
          else slots.push(door < e.len / 2 + 0.01 && e.nb % 2 === 0 ? W / 2 + 0.4 : e.len / 2);
        } else {
          const every = span + (e.nb > 6 ? 1 : 0);
          const n = Math.floor((e.nb + (every - span)) / every), start = (e.nb - (n * every - (every - span))) / 2;
          for (let i = 0; i < n; i++) slots.push((Math.floor(start) + i * every + span / 2) * e.bw);
          W = Math.min(W * 0.95, 5);
        }
        const kw = KINDS[K[bayKind]].size[0], sx = W / kw, sy = this.fh / 3.4;
        const top = pitched ? this.floors : maxF;
        for (const u of slots) {
          const y0 = this.fy(f0), y1 = Math.min(this.fy(top), this.b.topY);
          if (!this.free(e, u - W / 2, u + W / 2, y0, y1) || !this.clear(e, u, 1.5, y0)) continue;
          this.take(e, u - W / 2 - 0.2, u + W / 2 + 0.2, y0 - 1, y1 + 1);
          const g = this.group++;
          const last = Math.min(this.fh, y1 - this.fy(top - 1));
          for (let f = f0; f < top; f++) this.on(e, bayKind, u, this.fy(f), 0, sx, f === top - 1 ? last / 3.4 : sy, 1, this.trim, this.accent, 0, g);
          this.on(e, bayKind + 'Cap', u, y1, 0, sx, 1, 1, this.trim, this.accent, 0, g);
          this.on(e, bayKind + 'Foot', u, y0, 0, sx, 1, 1, this.trim, this.accent, 0, g);
        }
      }
    }

    // fire escapes
    if (nf >= 2 && this.h > 9 && this.h < 45 && r() < rec.escape * fl.escapes) {
      const cands = this.edges.filter((e) => e.kind !== 'party' && e.len > 7 && (e.kind !== 'side' || r() < 0.5));
      const count = cands.length > 1 && r() < 0.4 ? 2 : 1;
      let placed = 0;
      for (const e of cands.sort(() => r() - 0.5)) {
        if (placed >= count) break;
        const span = Math.max(1, Math.round(5 / e.bw)), W = Math.max(4, Math.min(6.5, span * e.bw * 0.92));
        if (W > e.len - 1) continue;
        const top = Math.min(this.floors, f0 + 8);
        for (let t = 0; t < 4; t++) {
          const k = Math.floor(r() * Math.max(1, e.nb - span + 1));
          const u = THREE.MathUtils.clamp((k + span / 2) * e.bw, W / 2 + 0.3, e.len - W / 2 - 0.3);
          const lift = Math.max(0.1, this.sill * this.fh - 0.55);
          if (!this.free(e, u - W / 2, u + W / 2, this.fy(f0), this.fy(top)) || !this.clear(e, u, 2, this.fy(f0)) || !this.clear(e, u - W / 2, 1.5, this.fy(f0)) || !this.clear(e, u + W / 2, 1.5, this.fy(f0))) continue;
          this.take(e, u - W / 2, u + W / 2, this.fy(f0) - 1, this.fy(top));
          for (let f = f0; f < top; f++) {
            const lastOne = f === top - 1;
            const g = this.group++, alt = !lastOne && (f - f0) % 2 === 1;
            this.on(e, lastOne ? 'fireEscapeTop' : alt ? 'fireEscapeAlt' : 'fireEscape', u, this.fy(f) + lift, 0.08, W / 4.8, lastOne ? Math.max(0.4, (this.b.topY + 0.6 - this.fy(f) - lift) / 4.7) : this.fh / 3.4, 1, this.iron, this.iron, 0, g);
            if (!lastOne && r() < 0.4 * this.clutter) {
              // Odds and ends on the landing beside the stair.
              const side = r() < 0.5 ? 1 : -1;
              this.on(e, 'clutterLanding', u + side * 1.95 * (W / 4.8), this.fy(f) + lift, 0.15, 1, 1, 1, lin(pick(r, ODDS)), lin(pick(r, ODDS)), 0, g);
            }
          }
          this.on(e, 'dropLadder', u - W * 0.38, this.fy(f0) + lift, 0.08, 1, 0.7, 1, this.iron, this.iron);
          placed++; break;
        }
      }
    }

    // balconies
    const china = this.fam === 'china';
    if (r() < rec.balcony) {
      let kind = rec.balconyKind;
      if (china) kind = weighted(r, [['balconyChina', this.cornice === 'eavePagoda' ? 0.8 : 0.4], ['balconyPlain', 0.45], ['balconyIron', 0.15]]);
      else if (kind === 'balconyIron' && (this.fam === 'stucco' || this.fam === 'house' || this.fam === 'brick' || r() < 0.3)) kind = 'balconyPlain';
      const ks = KINDS[K[kind]].size;
      const every = kind === 'balconyModern' ? pick(r, [1, 2, 2, 3]) : pick(r, [2, 3]);
      const phase = Math.floor(r() * every), stagger = kind === 'balconyModern' && r() < 0.3;
      const only = (kind === 'balconyIron' && r() < 0.6) || (kind === 'balconyPlain' && r() < 0.3) ? f0 + Math.floor(r() * Math.min(2, nf)) : -1;
      const top = Math.min(this.floors, f0 + (kind === 'balconyModern' ? 14 : 6));
      const slab = lin(kind === 'balconyModern' ? mix(this.wallHex, 0xc8c4bc, 0.5) : kind === 'balconyPlain' ? 0x8a857c : this.trimHex);
      // Gallery layout: which storeys carry one and how much of the front it spans.
      const gFrom = f0 + (nf > 2 && r() < 0.3 ? 1 : 0), gTo = Math.min(top, gFrom + 1 + Math.floor(r() * 3.5));
      const gSpan = r() < 0.5 ? 1 : 0.4 + r() * 0.3, gAt = pick(r, [0, 0.5, 0.5, 1]);
      for (const e of this.edges) {
        if (e.kind === 'party' || e.len < 5) continue;
        if (e.kind === 'side' && !(kind === 'balconyModern' && e.len > 10) && !(kind === 'balconyPlain' && e.len > 8 && r() < 0.5)) continue;
        if (kind === 'balconyChina') {
          if (e !== front[0]) continue;
          const span = (e.len - 1) * gSpan, u0 = 0.5 + (e.len - 1 - span) * gAt;
          const n = Math.max(1, Math.round(span / 3)), w = span / n;
          if (!this.clear(e, u0 + span / 2, 1.5, this.fy(f0))) continue;
          for (let f = gFrom; f < gTo; f++) {
            const y = this.fy(f) + 0.1;
            if (!this.free(e, u0, u0 + span, this.fy(f), this.fy(f + 1) - 0.6)) continue;
            const g = this.group++;
            for (let i = 0; i < n; i++) {
              const u = u0 + (i + 0.5) * w;
              this.on(e, kind, u, y, 0, w / 3, 1, 1, this.red, this.gilt, 0, g);
              this.furnish(e, u, y, w, 0.94, g);
            }
            this.on(e, 'galleryEnd', u0 + 0.02, y, 0, 1, 1, 1, this.gilt, this.gilt, 0, g);
            this.on(e, 'galleryEnd', u0 + span - 0.02, y, 0, 1, 1, 1, this.gilt, this.gilt, 0, g);
            this.take(e, u0, u0 + span, this.fy(f) - 0.5, this.fy(f + 1) - 0.5);
          }
          continue;
        }
        for (let f = f0; f < top; f++) {
          if (only >= 0 && f !== only) continue;
          for (let k = 0; k < e.nb; k++) {
            if ((k + phase + (stagger ? f : 0)) % every) continue;
            const u = (k + 0.5) * e.bw, winW = e.bw * this.ww;
            const W = kind === 'juliet' ? winW + 0.3 : Math.min(every > 1 ? e.bw * 1.3 : e.bw * 0.92, Math.max(winW + 0.6, ks[0] * 0.8));
            const y = kind === 'juliet' ? this.fy(f) + this.sill * this.fh - 0.05 : this.fy(f) + Math.max(0.05, this.sill * this.fh - (kind === 'balconyIron' ? 0.35 : 0.5));
            if (u - W / 2 < 0.1 || u + W / 2 > e.len - 0.1 || !this.free(e, u - W / 2, u + W / 2, y, y + 1) || !this.clear(e, u, 1.8, y)) continue;
            this.take(e, u - W / 2, u + W / 2, y - 0.5, y + 1.5);
            const sz = kind === 'balconyIron' ? 0.85 : 1, g = this.group++;
            this.on(e, kind, u, y, kind === 'juliet' ? 0.05 : 0, W / ks[0], 1, sz, this.iron, slab, 0, g);
            if (kind !== 'juliet') this.furnish(e, u, y, W, (ks[2] - 0.05) * sz, g);
          }
        }
      }
    }

    // per-window pieces
    this.pipes();
    const hoods = r() < rec.hood, sills = !this.worldTrim && this.grid;
    // Some buildings bristle with AC units, others have hardly any.
    const ac = rec.ac * this.env.density * (0.3 + r() * 0.9);
    let acLeft = 3 + Math.floor(r() * 10 * this.env.density), lastAc = -9;
    const split = 0.15 + r() * 0.5, cl = this.clutter;
    const boxes = r() < 0.35 * cl ? 0.12 : 0, bars = r() < 0.25 * cl ? 0.3 : 0, vents = 0.04 * cl, dishes = 0.015 * cl, wash = cl > 0.8 && r() < 0.5 * cl ? 0.06 : 0;
    if (!hoods && !sills && ac <= 0 && cl <= 0) { this.hangSpans(); return; }
    for (const e of this.edges) {
      if (e.kind === 'party' || e.len < 2.4) continue;
      const front = e.kind !== 'side', winW = e.bw * this.ww;
      const acHere = this.grid ? ac * (front ? 1 : 1.5) : 0;
      for (let f = f0; f < Math.min(this.floors, f0 + 12); f++) {
        const y = this.fy(f) + this.sill * this.fh, head = y + this.wh * this.fh;
        for (let k = 0; k < e.nb; k++) {
          const u = (k + 0.5) * e.bw;
          const slot = e.i * 4096 + f * 256 + k;
          const wantAc = r() < acHere && acLeft > 0 && slot - lastAc > 1 && slot - lastAc !== 256, wantHood = hoods && front && this.grid && f < f0 + 4;
          const extra = this.grid && cl > 0 && !wantAc && f < f0 + 6 ? r() : 1;
          if (!wantAc && !wantHood && !(sills && front) && extra > 0.65) continue;
          if (!this.free(e, u - winW / 2, u + winW / 2, y, head)) continue;
          if (extra < 0.65 && winW > 0.7) {
            const gap = e.bw - winW, pier = u + e.bw / 2, hasPier = gap > 0.9 && k < e.nb - 1 && this.free(e, pier - 0.3, pier + 0.3, y, head);
            const t = extra - vents - dishes;
            if (extra < vents) { if (hasPier) this.on(e, 'wallVent', pier, head - 0.2, 0.02, 1 + r() * 0.5, 1 + r() * 0.4); }
            else if (t < 0) { if (hasPier) this.on(e, 'wallDish', pier, y + 0.6, 0.05); }
            else if (t < boxes) { if (front) this.on(e, 'windowBox', u, y - 0.02, 0.12, Math.min(1.6, winW), 1, 1, lin(pick(r, ODDS))); }
            else if (t < boxes + bars && f === f0) this.on(e, 'windowBars', u, y, 0.02, winW / 1.2, (head - y) / 1.6, 1, this.iron, this.iron);
            else if (t > 0.45 && t < 0.45 + wash && f > f0 && this.clear(e, u, 2.2, y)) this.on(e, 'dryingPole', u, head - 0.3, 0, 1, 1, 0.8 + r() * 0.3, lin(pick(r, ODDS)), lin(pick(r, ODDS)));
          }
          if (sills && front) this.on(e, 'sill', u, y, 0, (winW + 0.2) / 1.4);
          if (wantHood && head + 0.6 < this.b.topY) this.on(e, 'hood', u, head + (this.worldTrim ? 0.1 : 0), 0.02, (winW + 0.5) / 1.5, 0.8, 1);
          if (wantAc && winW > 0.75) {
            const gap = e.bw - winW, sc = 0.85 + r() * 0.25, a = lin(pick(r, CASINGS)), b = lin(pick(r, COVERS));
            const unit = r() < 0.3 ? 'acSplitB' : 'acSplit', off = (r() - 0.5) * Math.max(0, winW - 0.65);
            const pier = u + e.bw / 2;
            if (r() < split && gap > 1.2 && k < e.nb - 1 && this.free(e, pier - 0.45, pier + 0.45, y - 0.4, head)) {
              const py = y - 0.3 + r() * 0.9;
              this.on(e, r() < 0.08 ? 'acPair' : unit, pier + (r() - 0.5) * (gap - 1.1), py, 0.02, sc, sc, sc, a, b);
            } else if (r() < split * 0.6 && this.sill * this.fh > 0.75) this.on(e, 'acSplit', u + off, y - 0.62, 0.02, sc, sc, sc, a, b);
            else {
              const kind = weighted(r, [['acWindow', 0.35], ['acWindowB', 0.3], ['acWindowC', 0.22], ['acCovered', 0.13]]);
              this.on(e, kind, u + off, y, 0.02, sc, sc * (0.95 + r() * 0.1), 0.8 + r() * 0.4, a, b);
            }
            acLeft--; lastAc = slot;
          }
        }
      }
    }
    this.hangSpans();
  }

  /** Household odds and ends on a balcony floor. */
  furnish(e: Edge, u: number, y: number, w: number, d: number, g: number) {
    const r = this.r, tidy = this.fam === 'modern';
    if (r() > (tidy ? 0.45 : Math.min(0.9, 0.45 + 0.4 * this.clutter))) return;
    const kind = pick(r, tidy ? TIDY : CLUTTER), a = lin(pick(r, ODDS)), b = lin(pick(r, ODDS));
    this.on(e, kind, u + (r() - 0.5) * 0.2, y, 0.05, Math.min(1.2, (w - 0.3) / 2.1), 1, Math.min(1.2, (d - 0.12) / 0.85), a, b, 0, g);
    if (!tidy && kind !== 'clutterLaundry' && r() < 0.22) this.on(e, 'railDrape', u + (r() - 0.5) * w * 0.3, y, d, 1, 1, 1, b, a, 0, g);
  }

  /** Downpipes, conduit, cables and other services run over the walls. */
  pipes() {
    const r = this.r, cl = this.clutter, f0 = this.f0;
    if (this.h > 40 || this.minY > this.b.baseY + 0.5) return;
    const open = this.edges.filter((e) => e.kind !== 'party' && e.len > 4 && e.cover < this.b.baseY + 1);
    if (!open.length) return;
    const riser = (e: Edge, kind: string, u: number, y0: number, y1: number, c: number[], d = 0.03) => {
      const n = Math.max(1, Math.round((y1 - y0) / 4.5)), h = (y1 - y0) / n;
      for (let i = 0; i < n; i++) this.on(e, kind, u, y0 + i * h, d, 1, h / 4, 1, c, c);
      this.take(e, u - 0.3, u + 0.3, y0, y1);
    };
    const along = (e: Edge, kind: string, y: number, c: number[], d: number) => {
      const n = Math.max(1, Math.round(e.len / 6)), w = e.len / n;
      for (let i = 0; i < n; i++) if (this.free(e, i * w + 0.5, (i + 1) * w - 0.5, y - 0.3, y)) this.on(e, kind, (i + 0.5) * w, y, d, w / 6, 0.7 + r() * 0.8, 1, c, c);
    };
    const top = this.b.topY - 0.3;
    if (this.h < 30 && r() < 0.4 + 0.4 * cl) {
      const e = pick(r, open), u = r() < 0.5 ? 0.3 : e.len - 0.3, g = this.ground(e, u);
      if (this.free(e, u - 0.1, u + 0.1, g, top)) riser(e, 'downpipe', u, g, top, lin(r() < 0.3 ? this.trimHex : pick(r, PIPES)));
    }
    if (cl <= 0) return;
    for (const e of open) {
      const side = e.kind === 'side', p = cl * (side ? 1 : 0.7);
      const c = lin(pick(r, PIPES));
      const pier = e.nb > 1 ? (1 + Math.floor(r() * (e.nb - 1))) * e.bw : 0.5;
      const y1 = this.fy(f0), gap = e.bw * (1 - this.ww);
      // Services along the band between storeys.
      if (this.floors > f0) {
        const band = y1 + Math.min(0.35, this.sill * this.fh * 0.5);
        if (r() < 0.6 * p) along(e, 'cables', band + 0.15, c, 0.05);
        if (this.floors > f0 + 2 && r() < 0.25 * p) along(e, 'cables', this.fy(f0 + 2) + 0.4, c, 0.05);
        if (r() < 0.3 * p) along(e, 'conduitRun', (this.floors > f0 + 1 ? this.fy(f0 + 1) : y1) + 0.3, c, 0.06);
      }
      if (e.kind !== 'shop' && r() < 0.4 * p) {
        const u = e.nb > 1 ? pier - 0.3 : 1, g = this.ground(e, u);
        if (u + 1 < e.len && (this.gs < 1 || gap > 1.3) && this.free(e, u - 0.4, u + 1, g + 0.5, g + 2)) { this.on(e, 'meters', u, g, 0.02); this.take(e, u - 0.4, u + 1, g, g + 2); }
      }
      if (side && this.gs > 1 && r() < 0.25 * p && gap > 1.1 && this.free(e, pier - 0.4, pier + 0.4, y1, top)) riser(e, 'wallDuct', pier, y1 - 1, this.b.topY + 1.2, lin(pick(r, [0x8e9090, 0x7a7670, 0x6a6a68])));
      else if (r() < 0.45 * p && gap > 0.8 && top - y1 > 2 && this.free(e, pier - 0.25, pier + 0.25, y1 + 1, top)) riser(e, 'conduit', pier, e.kind === 'shop' ? y1 : this.ground(e, pier), top, c, 0.04);
      if (!side && e.len > 6 && e.nx + e.nz * 0.5 > 0 && r() < (this.fl.cjk ? 0.75 : 0.3 * p)) this.spanEdges.push(e);
    }
  }

  spanEdges: Edge[] = [];
  /**
   * Wires, or a string of lanterns, slung across the street. Only one side of the street hangs them. Anchors clear of
   * this building's own pieces are kept; the streamer picks one that also clears the building opposite.
   */
  hangSpans() {
    const r = this.r;
    for (const e of this.spanEdges) {
      const kind = this.fl.cjk && r() < 0.55 ? 'lanternString' : 'spanWire', yaw = e.yaw - Math.PI / 2;
      const alts: number[][] = [];
      for (let t = 0; t < 14 && alts.length < 6; t++) {
        // Anchor on a pier between windows.
        const u = e.nb > 1 ? (1 + Math.floor(r() * (e.nb - 1))) * e.bw : e.len / 2;
        const x = e.x + e.tx * u, z = e.z + e.tz * u;
        const y = Math.max(this.ground(e, u) + 7, this.fy(this.f0) + 2.2) + r() * 3.5;
        if (y > this.b.topY - 0.8) continue;
        for (let d = 6; d <= 26; d += 0.5) {
          const o = this.env.access.at(x + e.nx * d, z + e.nz * d);
          if (!o || o.id === this.b.id) continue;
          if (d < 8 || o.topY < y + 0.8) break;
          const cx = x + (e.nx * d) / 2, cz = z + (e.nz * d) / 2;
          if (!spanHits(this.out, K[kind], cx, y, cz, yaw, d)) alts.push([cx, y, cz, d, o.id]);
          break;
        }
      }
      if (!alts.length || this.out.length >= this.env.maxPerBuilding * STRIDE) continue;
      const [cx, y, cz, d, to] = alts[0], c = lin(0xa03a2c);
      this.spans.push({ i: this.out.length / STRIDE, alts, other: undefined, ok: false, to });
      this.add(kind, cx, y, cz, yaw, d / 16, 1, 1, c, c);
    }
  }

  // ---------------------------------------------------------------- roofs
  pitched() {
    if (this.ring.length !== 4 || this.r() > 0.6) return;
    const [a, b, c] = this.ring;
    const t = 0.2 + this.r() * 0.6, s = 0.35 + this.r() * 0.3;
    const x = a[0] + (b[0] - a[0]) * t + (c[0] - b[0]) * s, z = a[1] + (b[1] - a[1]) * t + (c[1] - b[1]) * s;
    const top = this.pr && this.pr.roof.length ? obstacleAt(this.pr.roof, x, z) : this.b.topY + 1.5;
    if (!Number.isFinite(top)) return;
    this.add('chimney', x, top - 0.6, z, this.edges[0].yaw, 1, 1, 1);
  }

  roof(ring: Ring, y: number) {
    const r = this.r, rec = this.rec, fl = this.fl, area = Math.abs(area2(ring));
    if (area < 30 || this.h < 3) return;
    let ax = 1, az = 0, best = 0;
    for (let i = 0; i < ring.length; i++) { const p = ring[i], q = ring[(i + 1) % ring.length], l = Math.hypot(q[0] - p[0], q[1] - p[1]); if (l > best) { best = l; ax = (q[0] - p[0]) / l; az = (q[1] - p[1]) / l; } }
    const yaw = Math.atan2(-az, ax);
    let u0 = Infinity, u1 = -Infinity, v0 = Infinity, v1 = -Infinity;
    for (const [x, z] of ring) { const u = x * ax + z * az, v = -x * az + z * ax; u0 = Math.min(u0, u); u1 = Math.max(u1, u); v0 = Math.min(v0, v); v1 = Math.max(v1, v); }
    const W = (u: number, v: number) => [u * ax - v * az, u * az + v * ax];
    const obst = this.pr?.roof;
    const taken: number[][] = [];
    if (!this.pr && this.worldTrim && this.h > 30 && area > 400) { // assume the world's central penthouse
      let cx = 0, cz = 0; for (const p of ring) { cx += p[0] / ring.length; cz += p[1] / ring.length; }
      const s = Math.sqrt(area) * 0.2, u = cx * ax + cz * az, v = -cx * az + cz * ax; taken.push([u - s, u + s, v - s, v + s]);
    }
    const fits = (u: number, v: number, hu: number, hv: number, m = 1) => {
      for (const t of taken) if (u - hu < t[1] + 0.6 && u + hu > t[0] - 0.6 && v - hv < t[3] + 0.6 && v + hv > t[2] - 0.6) return false;
      for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
        const [x, z] = W(u + i * hu, v + j * hv);
        if (!inside(ring, x, z)) return false;
        if (i && j && edgeDist(ring, x, z) < m) return false;
        if (obst && obst.length && obstacleAt(obst, x, z) > y + 0.3) return false;
      }
      const [x, z] = W(u, v), o = this.env.access.at(x, z);
      return !o || o.id === this.b.id || o.topY <= y + 0.5;
    };
    const spot = (hu: number, hv: number, m = 1.2, tries = 10): number[] | null => {
      if (u1 - u0 < 2 * (hu + m) || v1 - v0 < 2 * (hv + m)) return null;
      for (let t = 0; t < tries; t++) {
        const u = u0 + hu + m + r() * (u1 - u0 - 2 * (hu + m)), v = v0 + hv + m + r() * (v1 - v0 - 2 * (hv + m));
        if (fits(u, v, hu, hv, m)) { taken.push([u - hu, u + hu, v - hv, v + hv]); return [u, v]; }
      }
      return null;
    };
    const put = (kind: string, u: number, v: number, turn = 0, s = 1, a = this.trim, yy = y) => { const [x, z] = W(u, v); this.add(kind, x, yy, z, yaw + turn, s, s, s, a, a); };
    const place = (kind: string, s = 1, a = this.trim, m = 1.2) => {
      const k = KINDS[K[kind]].size, q = r() < 0.5, hu = (q ? k[2] : k[0]) * s / 2, hv = (q ? k[0] : k[2]) * s / 2;
      const p = spot(hu, hv, m); if (p) put(kind, p[0], p[1], q ? Math.PI / 2 : 0, s, a); return p;
    };
    const dens = this.env.density, tint = lin(pick(r, HVACS));
    const n = (per: number, max: number) => Math.min(max, Math.floor((area / per) * dens + r()));

    if (this.fam === 'garage') { for (let i = 0; i < n(600, 3); i++) place('bulkhead'); return; }

    // crowned towers: a mast or plant on top of the crown and a little on the rim
    if (this.tower && this.h >= 48) {
      const cu = (u0 + u1) / 2, cv = (v0 + v1) / 2, [cx, cz] = W(cu, cv);
      const ct = obst && obst.length ? obstacleAt(obst, cx, cz) : -Infinity;
      if (Number.isFinite(ct) && ct > y + 3) {
        const flat = [[3, 0], [-3, 0], [0, 3], [0, -3]].every(([a, b]) => Math.abs(obstacleAt(obst!, cx + a, cz + b) - ct) < 0.3);
        if (flat) {
          if (r() < 0.5) put('mast', cu, cv, r() * 3, 1 + r() * 0.8, tint, ct);
          else { put('condenser', cu - 1.5, cv, 0, 1.6, tint, ct); put('condenser', cu + 1.5, cv, 0, 1.6, tint, ct); }
        }
      }
      for (let i = 0; i < n(500, 4); i++) place(r() < 0.5 ? 'hvac' : 'cellSite', 1.2, tint, 1.5);
      return;
    }

    if (obst && obst.length) for (const bx of roofBoxes(obst)) this.dress(bx, y, tint);
    if (this.h > 12 && area > 150 && r() < rec.tank * fl.tanks) place('waterTank', 0.8 + r() * 0.35, tint, 1.5);
    if (!rec.home && area > 140 && this.h > 8 && !(obst && obst.length) && r() < 0.5) place('bulkhead', 1, this.trim, 1.5);

    if (r() < rec.hvac || (area > 600 && !rec.home)) {
      const big = area > 600 && this.h > 16;
      if (big) {
        // plant enclosure
        const cnt = 1 + Math.floor(r() * 3), hu = 4.6, hv = cnt * 2 + 0.8;
        const p = spot(hu, hv, 2.5);
        if (p) {
          const tower = r() < 0.35;
          for (let i = 0; i < cnt; i++) put(tower ? 'coolingTower' : 'chiller', p[0] + (tower ? (i % 2 ? 2.2 : -2.2) : 0), p[1] - hv + 2.8 + i * 4, 0, tower ? 0.9 : 1, tint);
          if (r() < 0.6) {
            const sc = lin(pick(r, [0x8a8c8c, 0x6e7072, 0x9a948a]));
            const nu = Math.round((hu * 2) / 4), nv = Math.round((hv * 2) / 4);
            for (let i = 0; i < nu; i++) for (const s of [-1, 1]) { const [x, z] = W(p[0] - hu + ((i + 0.5) * 2 * hu) / nu, p[1] + s * hv); this.add('screen', x, y, z, yaw, (2 * hu) / nu / 4, 1.1, 1, sc, sc); }
            for (let i = 0; i < nv; i++) for (const s of [-1, 1]) { const [x, z] = W(p[0] + s * hu, p[1] - hv + ((i + 0.5) * 2 * hv) / nv); this.add('screen', x, y, z, yaw + Math.PI / 2, (2 * hv) / nv / 4, 1.1, 1, sc, sc); }
          }
        }
      }
      if (area > 400) {
        for (let i = 0, c = n(500, 4); i < c; i++) place('condenserBank', 1 + r() * 0.3, tint);
        for (let i = 0, c = n(600, 3); i < c; i++) {
          const len = 2 + Math.floor(r() * 3), kind = r() < 0.5 ? 'walkway' : 'pipeRun', p = spot(len * 2, 0.5, 1);
          if (p) for (let k = 0; k < len; k++) put(kind, p[0] - len * 2 + 2 + k * 4, p[1]);
        }
      }
      for (let i = 0, c = Math.max(1, n(170, 14)); i < c; i++) {
        const len = 1 + Math.floor(r() * 3), s = (big ? 1.1 : 0.85) + r() * 0.6;
        const p = r() < 0.45 ? spot(1.8 * s + len * 2 + 0.5, 1.1 * s) : null;
        if (p) {
          const a = p[0] - (1.8 * s + len * 2 + 0.5);
          put('hvac', a + 1.6 * s, p[1], Math.PI, s, tint);
          for (let k = 0; k < len; k++) put('duct', a + 3.2 * s + 2 + k * 4, p[1]);
          put('ductEnd', a + 3.2 * s + len * 4, p[1]);
        } else place('hvac', s, tint);
      }
      for (let i = 0, c = n(110, 8); i < c; i++) place('condenser', 1 + r() * 0.5, tint);
    }
    if (this.fam === 'industrial') {
      for (let i = 0, c = n(500, 3); i < c; i++) place('stack', 0.8 + r() * 0.8, lin(pick(r, [0x8a8c8c, 0x6a5a50, 0x9a9a94])));
      if (r() < 0.5) this.rows(spot, put, 'skylight', 3.5, 5, 12);
    }
    if (this.h > 20 && r() < 0.18) place('mast', 0.6 + r() * 0.6);
    if (this.h > 14 && r() < 0.2) for (let i = 0; i < 2; i++) place('cellSite', 1, tint, 0.8);

    if ((rec.home || this.fam === 'modern' || this.fam === 'edwardian' || this.fam === 'brick') && area > 70 && r() < 0.16 * fl.decks) place('deck', 1, tint, 0.8);
    if (area > 80 && this.h < 60 && r() < 0.16 * fl.solar) this.rows(spot, put, 'solar', 4.4, 2.6, rec.home ? 4 : 36);
    if (rec.home) {
      if (r() < 0.5) place('chimney', 1, tint, 0.6);
      if (r() < 0.4) place('skylight', 0.8);
      if (r() < 0.25) place('antenna');
      if (r() < 0.2) place('dish', 0.7);
    } else {
      for (let i = 0, c = n(400, 3); i < c; i++) if (r() < 0.5) place('dish', 1 + r());
      if (r() < 0.3) place('antenna', 1.3);
      if (r() < 0.3) for (let i = 0, c = n(150, 4); i < c; i++) place('skylight', 1.2);
    }
    for (let i = 0, c = n(90, 8); i < c; i++) place('vent', 0.7 + r() * 0.8, tint, 0.8);
    if (this.clutter > 0) {
      for (let i = 0, c = n(120 / this.clutter, 4); i < c; i++) place('flues', 1 + r() * 0.5, tint, 0.8);
      if (r() < 0.35 * this.clutter) place('roofJunk', 1, tint, 1);
      if (area <= 400 && r() < 0.4 * this.clutter) { const p = spot(4, 0.4, 1); if (p) for (const o of [-2, 2]) put('pipeRun', p[0] + o, p[1], 0, 1); }
    }
  }

  /** Clad one of the world's plain roof boxes. */
  dress(bx: RoofBox, y: number, tint: number[]) {
    const H = bx.top - y, r = this.r;
    if (H < 2 || H > 12) return;
    const c = Math.cos(bx.yaw), s = Math.sin(bx.yaw);
    const cap = lin(0x7e7c78);
    this.add('capSlab', bx.x, bx.top, bx.z, bx.yaw, bx.hu + 0.15, 1, bx.hv + 0.15, cap, cap);
    if (bx.hu * bx.hv < 12) return;
    const sc = lin(pick(r, [0x7a7c7c, 0x8e8a82, 0x5e6062]));
    for (let i = 0; i < 4; i++) {
      const yaw = bx.yaw + (i * Math.PI) / 2, half = i % 2 ? bx.hv : bx.hu, off = i % 2 ? bx.hu : bx.hv;
      const nx = Math.sin(yaw), nz = Math.cos(yaw), n = Math.max(1, Math.floor((half * 2 - 1) / 4));
      for (let k = 0; k < n; k++) {
        const u = (k - (n - 1) / 2) * ((half * 2 - 1) / n);
        this.add('louverPanel', bx.x + nx * off + nz * u, y + H * 0.3, bx.z + nz * off - nx * u, yaw, Math.min(1.2, ((half * 2 - 1) / n - 0.5) / 3.2), (H * 0.5) / 1.6, 1, sc, sc);
      }
    }
    const at = (kind: string, u: number, v: number, k: number) => this.add(kind, bx.x + c * u + s * v, bx.top + 0.1, bx.z - s * u + c * v, bx.yaw, k, k, k, tint, tint);
    if (r() < 0.35) at('mast', 0, 0, 0.6 + r() * 0.5);
    else if (Math.min(bx.hu, bx.hv) > 3) { at('hvac', 0, -bx.hv * 0.4, 1.2); at('hvac', 0, bx.hv * 0.4, 1.2); }
    else at('condenser', 0, 0, 1.4);
  }

  rows(spot: (a: number, b: number, m?: number) => number[] | null, put: (k: string, u: number, v: number) => void, kind: string, du: number, dv: number, max: number) {
    for (const [nu, nv] of [[6, 6], [4, 4], [3, 3], [2, 2], [1, 2], [1, 1]]) {
      if (nu * nv > max) continue;
      const p = spot((nu * du) / 2, (nv * dv) / 2, 1.2);
      if (!p) continue;
      for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) put(kind, p[0] + (i - (nu - 1) / 2) * du, p[1] + (j - (nv - 1) / 2) * dv);
      return;
    }
  }
}

export function layout(b: Info, env: Env, pr: Probe | null): Layout | null {
  if (!b.footprint || b.footprint.length < 3 || !(b.topY - b.baseY > 2)) return null;
  env.signs.release(b.id);
  return new Builder(b, env, pr).build();
}
