import * as THREE from 'three';
import type { SurfaceKind } from '@/contracts';

/** Surface patterns understood by the shared landmark shader (material.ts). */
export const M = {
  plain: 0, stone: 1, brick: 2, steel: 3, glass: 4, facade: 5, curtain: 6, road: 7, lamp: 8, beacon: 9,
  led: 10, baylights: 11, greenhouse: 12, tile: 13, metal: 14, siding: 15, cloth: 16, pyramid: 17,
  clock: 18, sign: 19, foliage: 20, seats: 21, arcade: 22, water: 23, fluted: 24, rail: 25, roof: 26, dirt: 27, flag: 28, panel: 29, storefront: 30,
  louver: 31, interior: 32, screen: 33,
  /** Clear glazing over a lit lobby or shop; p controls daytime interior brightness. */
  lobby: 34,
  /** Standing-seam metal roofing. */
  seam: 35,
  /** Board-formed concrete with pour lines every cell.y. */
  formed: 36,
  /** Glazed ceramic. */
  glaze: 37,
  /** Coursed ashlar laid continuously in landmark space. p = relief strength. */
  ashlar: 38,
  /** Crushed-quartz precast with panel joints every `cell`. p = joint strength. */
  quartz: 39,
  /** Clear glazing over a photographed shop (unit uv, cell = opening size). p = daytime brightness. */
  shop: 40,
  /** Clear glazing over a photographed hall or lobby. */
  hall: 41,
  /** Dressed stone without joints, crisp relief. */
  dressed: 42,
  /** Channel letters: deep red by day, glowing red at night. */
  letters: 43,
} as const;

/** Photo-scanned PBR layers (order matches texlayers.json). */
export const T = {
  concrete: 0, weathered: 1, plaster: 2, ashlar: 3, brick: 4, steel: 5, metal: 6, asphalt: 7, gravel: 8, clay: 9, slate: 10, siding: 11,
  fabric: 12, paving: 13, rubble: 14, rust: 15, corrugated: 16, wood: 17, dirt: 18, rock: 19, granite: 20, block: 21, broken: 22, aggregate: 23,
} as const;
export type TexLayer = (typeof T)[keyof typeof T];
const DEFAULT_TEX: Record<number, number> = {
  [M.plain]: T.concrete, [M.stone]: T.ashlar, [M.brick]: T.brick, [M.steel]: T.steel, [M.facade]: T.concrete, [M.curtain]: T.metal, [M.road]: T.asphalt,
  [M.tile]: T.clay, [M.metal]: T.metal, [M.siding]: T.siding, [M.cloth]: T.fabric, [M.ashlar]: T.ashlar, [M.quartz]: T.aggregate, [M.dressed]: T.block, [M.pyramid]: T.concrete, [M.seats]: T.concrete, [M.arcade]: T.ashlar,
  [M.fluted]: T.concrete, [M.rail]: T.steel, [M.roof]: T.gravel, [M.dirt]: T.dirt, [M.panel]: T.concrete, [M.storefront]: T.concrete, [M.louver]: T.metal,
  [M.greenhouse]: T.steel, [M.interior]: T.concrete, [M.screen]: T.metal, [M.baylights]: T.steel, [M.seam]: T.metal, [M.formed]: T.concrete, [M.glaze]: T.plaster,
};
export type MatKind = (typeof M)[keyof typeof M];
export type V3 = [number, number, number];
export type V2 = [number, number];

export interface MatOpts {
  /** 0..1 night lighting. For facades: fraction of lit windows. For plain surfaces: floodlight strength. */
  glow?: number;
  /** Pattern cell size in meters (bay width, floor height). */
  cell?: V2;
  /** Extra per-pattern parameter (0..1). Facade: window width fraction. */
  p?: number;
  /** Override the photo-scanned surface. */
  tex?: TexLayer;
}

export interface Collider {
  /** Center in world space. */
  x: number; z: number;
  /** Half extents along local axes; for cylinders hx = radius. */
  hx: number; hz: number;
  cos: number; sin: number;
  /** Bottom and top heights. Top slopes by `slope` meters per meter along local x. */
  y0: number; y1: number; slope: number;
  /** Top scale for tapered shapes (1 = straight). */
  taper: number;
  round: boolean;
  /** false = walkable surface only (no side push). */
  solid: boolean;
  walk: boolean;
  surface: SurfaceKind;
  section: number;
  enabled: boolean;
}

export interface Section {
  name: string; id: number; hp: number; maxHp: number;
  /** Sections that fall when this one does. */
  children: number[];
  mode: 'crumble' | 'topple' | 'drop' | 'none';
  surface: SurfaceKind;
  min: THREE.Vector3; max: THREE.Vector3;
  state: 'intact' | 'falling' | 'gone';
  t: number;
}
export interface SectionOpts { hp?: number; mode?: Section['mode']; parent?: string; surface?: SurfaceKind }

export interface LightPoint { x: number; y: number; z: number; r: number; g: number; b: number; size: number; mode: number; phase: number; section: number }

export interface SignSlot { u0: number; v0: number; u1: number; v1: number }
export type SignFn = (key: string, aspect: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void) => SignSlot;

const tmpC = new THREE.Color();
const va = new THREE.Vector3(), vb = new THREE.Vector3(), vc = new THREE.Vector3();

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

/** Growable float buffer. */
class Buf {
  a = new Float32Array(1 << 14); n = 0;
  push(...v: number[]) { if (this.n + v.length > this.a.length) { const b = new Float32Array(this.a.length * 2); b.set(this.a); this.a = b; } for (let i = 0; i < v.length; i++) this.a[this.n++] = v[i]; }
  out() { return this.a.slice(0, this.n); }
}
const STRIDE = 18;

export interface ColliderOpts { slope?: number; taper?: number; solid?: boolean; walk?: boolean; surface?: SurfaceKind; rot?: number }

/**
 * Geometry + collision builder. All coordinates are meters in the landmark's local frame:
 * origin at the footprint center on the ground, +Y up, +Z is the "front" of the landmark.
 */
export class Builder {
  readonly buf = new Buf();
  readonly colliders: Collider[] = [];
  readonly lights: LightPoint[] = [];
  readonly sections: Section[] = [];
  rand: () => number;
  private m = new THREE.Matrix4();
  private nm = new THREE.Matrix3();
  private stack: THREE.Matrix4[] = [];
  private r = 1; private g = 1; private b = 1;
  private kind: number = 0; private tex = 0; private glow = 0; private cu = 3; private cv = 3.5; private p = 0.5; private seed = 0;
  private sec = 0;
  /** Ambient darkening applied near the ground (meters of falloff, 0 = off). */
  aoHeight = 6;
  /** Uniform scale baked into geometry and colliders. */
  scale = 1;
  setScale(s: number) { this.scale = s; this.m.makeScale(s, s, s); this.nm.getNormalMatrix(this.m); }

  constructor(
    /** 0 = full detail, 1 = medium, 2 = far silhouette. */
    readonly lod: number,
    /** Local -> world. */
    readonly frame: THREE.Matrix4,
    private groundFn: (x: number, z: number) => number,
    readonly sign: SignFn,
    seed = 1,
    shared?: Section[],
  ) {
    this.rand = rng(seed);
    if (shared) this.sections = shared;
    else this.sections.push(this.mkSection('root', { mode: 'none' }));
  }
  get hi() { return this.lod === 0; }
  get mid() { return this.lod <= 1; }
  /** Pick a value per LOD. */
  pick<T>(a: T, b: T, c: T): T { return this.lod === 0 ? a : this.lod === 1 ? b : c; }

  // ---------- state ----------
  mat(color: THREE.ColorRepresentation, kind: MatKind = M.plain, o: MatOpts = {}) {
    tmpC.set(color); this.r = tmpC.r; this.g = tmpC.g; this.b = tmpC.b;
    this.kind = kind; this.tex = o.tex ?? DEFAULT_TEX[kind] ?? 0; this.glow = o.glow ?? (kind === M.facade || kind === M.curtain || kind === M.pyramid || kind === M.arcade ? 0.45 : kind === M.lamp || kind === M.beacon || kind === M.led || kind === M.baylights || kind === M.clock || kind === M.storefront ? 1 : 0);
    const def: V2 = kind === M.brick ? [0.24, 0.08] : kind === M.stone ? [1.2, 0.6] : kind === M.tile ? [0.3, 0.4] : kind === M.siding ? [4, 0.18] : kind === M.steel ? [1.5, 3] : kind === M.curtain ? [1.6, 4] : kind === M.greenhouse ? [0.8, 1.4] : kind === M.rail ? [0.25, 1.2] : kind === M.seats ? [0.6, 0.85] : kind === M.panel ? [3, 3] : [3, 3.6];
    const c = o.cell ?? def; this.cu = c[0]; this.cv = c[1];
    this.p = o.p ?? 0.5; this.seed = Math.floor(this.rand() * 97);
    return this;
  }
  /** Multiply the current color. */
  shade(f: number) { this.r *= f; this.g *= f; this.b *= f; return this; }
  /** Save and restore the current material around a callback. */
  keep(fn: () => void) {
    const st = [this.r, this.g, this.b, this.kind, this.tex, this.glow, this.cu, this.cv, this.p, this.seed];
    fn();[this.r, this.g, this.b, this.kind, this.tex, this.glow, this.cu, this.cv, this.p, this.seed] = st; return this;
  }
  private roofCap(fn: () => void) {
    const k = this.kind;
    if (k === M.facade || k === M.curtain || k === M.arcade || k === M.pyramid || k === M.storefront || k === M.brick || k === M.siding || k === M.louver) this.keep(() => { this.mat(0x6e6b66, M.roof); fn(); });
    else fn();
  }
  push(x = 0, y = 0, z = 0, rotY = 0, s = 1) {
    this.stack.push(this.m.clone());
    const t = new THREE.Matrix4().makeRotationY(rotY); if (s !== 1) t.scale(new THREE.Vector3(s, s, s)); t.setPosition(x, y, z);
    this.m.multiply(t); this.nm.getNormalMatrix(this.m); return this;
  }
  /** Push an arbitrary local transform. */
  pushM(t: THREE.Matrix4) { this.stack.push(this.m.clone()); this.m.multiply(t); this.nm.getNormalMatrix(this.m); return this; }
  pop() { this.m = this.stack.pop()!; this.nm.getNormalMatrix(this.m); return this; }
  at(x: number, y: number, z: number, rotY: number, fn: () => void) { this.push(x, y, z, rotY); fn(); this.pop(); return this; }

  private mkSection(name: string, o: SectionOpts): Section {
    return { name, id: this.sections.length, hp: o.hp ?? 100, maxHp: o.hp ?? 100, children: [], mode: o.mode ?? 'crumble', surface: o.surface ?? 'concrete', min: new THREE.Vector3(1e9, 1e9, 1e9), max: new THREE.Vector3(-1e9, -1e9, -1e9), state: 'intact', t: 0 };
  }
  /**
   * Select the destructible section subsequent geometry and colliders belong to.
   * Call with the same names at every LOD. hp is in impact-power units (40 levels a house, 80 topples a tower).
   * 'root' is indestructible (foundations, piers). Max 64 sections per landmark.
   */
  section(name: string, o: SectionOpts = {}) {
    let s = this.sections.find(q => q.name === name);
    if (!s) {
      if (this.sections.length >= 64) { this.sec = 0; return this; }
      s = this.mkSection(name, o); this.sections.push(s);
      if (o.parent) this.sections.find(q => q.name === o.parent)?.children.push(s.id);
    }
    this.sec = s.id; return this;
  }

  /** Terrain height in current local coordinates. */
  ground(x: number, z: number) {
    va.set(x, 0, z).applyMatrix4(this.m); const ly = va.y; va.applyMatrix4(this.frame);
    return (this.groundFn(va.x, va.z) - this.frame.elements[13] - ly) / this.scale;
  }
  /** Lowest terrain under a local rectangle, minus a margin: where foundations should start. */
  footing(x: number, z: number, w: number, d: number) {
    let lo = 0;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) lo = Math.min(lo, this.ground(x + i * w / 2, z + j * d / 2));
    return lo - 3;
  }
  toWorld(x: number, y: number, z: number) { return new THREE.Vector3(x, y, z).applyMatrix4(this.m).applyMatrix4(this.frame); }

  // ---------- collision ----------
  private yaw() { const e = this.m.elements, f = this.frame.elements; return Math.atan2(-e[2], e[0]) + Math.atan2(-f[2], f[0]); }
  /** Solid box with walkable top. (x,z) center, y0..y1. `slope` = rise per meter along local +x. */
  solid(x: number, z: number, w: number, d: number, y0: number, y1: number, o: ColliderOpts = {}) { return this.addCol(x, z, w / 2, d / 2, y0, y1, false, o); }
  solidCyl(x: number, z: number, r: number, y0: number, y1: number, o: ColliderOpts = {}) { return this.addCol(x, z, r, r, y0, y1, true, o); }
  /** Walkable-only surface (thin decks, ramps, fields). */
  floor(x: number, z: number, w: number, d: number, y: number, o: ColliderOpts = {}) { return this.addCol(x, z, w / 2, d / 2, y - 1, y, false, { solid: false, ...o }); }
  /** Ramp/deck segment between two points. */
  deck(a: V3, b: V3, width: number, o: ColliderOpts & { thick?: number } = {}) {
    const dx = b[0] - a[0], dz = b[2] - a[2], L = Math.hypot(dx, dz) || 0.01, y = (a[1] + b[1]) / 2;
    return this.addCol((a[0] + b[0]) / 2, (a[2] + b[2]) / 2, L / 2 + 0.3, width / 2, y - (o.thick ?? 1.5), y, false, { slope: (b[1] - a[1]) / L, rot: Math.atan2(-dz, dx), surface: 'asphalt', ...o });
  }
  private addCol(x: number, z: number, hx: number, hz: number, y0: number, y1: number, round: boolean, o: ColliderOpts) {
    if (this.lod !== 0) return this;
    const c = this.toWorld(x, 0, z), a = this.yaw() + (o.rot ?? 0);
    const k = this.scale; hx *= k; hz *= k; y0 *= k; y1 *= k;
    const col: Collider = { x: c.x, z: c.z, hx, hz, cos: Math.cos(a), sin: Math.sin(a), y0: c.y + y0, y1: c.y + y1, slope: o.slope ?? 0, taper: o.taper ?? 1, round, solid: o.solid ?? true, walk: o.walk ?? true, surface: o.surface ?? this.sections[this.sec].surface, section: this.sec, enabled: true };
    this.colliders.push(col);
    const s = this.sections[this.sec]; const r = Math.max(hx, hz);
    s.min.min(va.set(c.x - r, col.y0, c.z - r)); s.max.max(va.set(c.x + r, col.y1, c.z + r));
    return this;
  }

  /** Night glow sprite. mode 0 steady, 1 blink, 2 shimmer (Bay Lights). */
  light(x: number, y: number, z: number, color: THREE.ColorRepresentation = 0xffc890, size = 3, mode = 0, phase = 0) {
    if (this.lod !== 0) return this;
    const w = this.toWorld(x, y, z); tmpC.set(color);
    this.lights.push({ x: w.x, y: w.y, z: w.z, r: tmpC.r, g: tmpC.g, b: tmpC.b, size, mode, phase, section: this.sec });
    return this;
  }

  // ---------- raw ----------
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number) {
    va.set(x, y, z).applyMatrix4(this.m); vb.set(nx, ny, nz).applyMatrix3(this.nm).normalize();
    let ao = 1;
    if (this.aoHeight > 0 && vb.y < 0.5) ao = 0.8 + 0.2 * Math.min(1, Math.max(0, va.y / this.aoHeight));
    if (vb.y < -0.5) ao *= 0.85;
    this.buf.push(va.x, va.y, va.z, vb.x, vb.y, vb.z, this.r * ao, this.g * ao, this.b * ao, u, v, this.kind + this.tex * 64, this.glow, this.p, this.seed, this.cu, this.cv, this.sec);
  }
  /** Flat triangle with auto UVs. Counter-clockwise seen from outside. */
  tri(a: V3, b: V3, c: V3) {
    const n = this.normal(a, b, c); if (!n) return;
    const [t, bt] = this.basis(n);
    for (const q of [a, b, c]) this.vert(q[0], q[1], q[2], n[0], n[1], n[2], q[0] * t[0] + q[1] * t[1] + q[2] * t[2], q[0] * bt[0] + q[1] * bt[1] + q[2] * bt[2]);
  }
  /** Flat quad a-b-c-d, counter-clockwise seen from outside. UV u runs a->b, v runs a->d, in meters. */
  quad(a: V3, b: V3, c: V3, d: V3, uv?: [number, number, number, number]) {
    const n = this.normal(a, b, c) ?? this.normal(a, c, d); if (!n) return;
    let u0 = 0, v0 = 0, u1: number, v1: number, uc: number, ud = 0;
    if (uv) { [u0, v0, u1, v1] = uv; uc = u1; ud = u0; }
    else {
      u1 = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]); v1 = Math.hypot(d[0] - a[0], d[1] - a[1], d[2] - a[2]);
      const top = Math.hypot(c[0] - d[0], c[1] - d[1], c[2] - d[2]);
      ud = (u1 - top) / 2; uc = ud + top;
      if (this.kind === M.facade || this.kind === M.curtain || this.kind === M.arcade || this.kind === M.pyramid || this.kind === M.storefront || this.kind === M.panel) {
        // snap whole bays to the face
        const k = Math.max(1, Math.round(u1 / this.cu)); const s = (k * this.cu) / (u1 || 1);
        u1 *= s; uc *= s; ud *= s;
        if (this.kind !== M.pyramid) { const kf = Math.max(1, Math.round(v1 / this.cv)); v1 = kf * this.cv; }
      }
    }
    this.vert(a[0], a[1], a[2], n[0], n[1], n[2], u0, v0); this.vert(b[0], b[1], b[2], n[0], n[1], n[2], u1, v0); this.vert(c[0], c[1], c[2], n[0], n[1], n[2], uc, v1);
    this.vert(a[0], a[1], a[2], n[0], n[1], n[2], u0, v0); this.vert(c[0], c[1], c[2], n[0], n[1], n[2], uc, v1); this.vert(d[0], d[1], d[2], n[0], n[1], n[2], ud, v1);
  }
  /** Make the sign just emitted glow neon red at night. */
  neon() { for (let i = 1; i <= 6; i++) this.buf.a[this.buf.n - i * STRIDE + 13] = 1; return this; }
  /** Treat the sign just emitted as a carved height map (p 0) or a centre-lit clock dial (p 0.25). */
  signMode(p: number) {
    const a = this.buf.a, o = this.buf.n - 6 * STRIDE, u0 = Math.round(a[o + 9] * 2048), v0 = Math.round(a[o + 10] * 2048), w = Math.round(a[o + 2 * STRIDE + 9] * 2048) - u0, h = Math.round(a[o + 2 * STRIDE + 10] * 2048) - v0;
    for (let i = 0; i < 6; i++) { const k = o + i * STRIDE; a[k + 13] = p; a[k + 14] = u0 + v0 * 2048; a[k + 15] = w; a[k + 16] = h; }
    return this;
  }
  /** New random seed for the next pane. */
  reseed(s = Math.floor(this.rand() * 997)) { this.seed = s; return this; }
  /** Quad visible from both sides. */
  quad2(a: V3, b: V3, c: V3, d: V3, uv?: [number, number, number, number]) { this.quad(a, b, c, d, uv); this.quad(b, a, d, c, uv); }
  private normal(a: V3, b: V3, c: V3): V3 | null {
    va.set(b[0] - a[0], b[1] - a[1], b[2] - a[2]); vc.set(c[0] - a[0], c[1] - a[1], c[2] - a[2]); va.cross(vc);
    const l = va.length(); if (l < 1e-10) return null; return [va.x / l, va.y / l, va.z / l];
  }
  private basis(n: V3): [V3, V3] {
    if (Math.abs(n[1]) > 0.9) return [[1, 0, 0], [0, 0, -1]];
    const l = Math.hypot(n[0], n[2]); const t: V3 = [n[2] / l, 0, -n[0] / l];
    return [t, [n[1] * t[2] - n[2] * t[1], n[2] * t[0] - n[0] * t[2], n[0] * t[1] - n[1] * t[0]]];
  }

  // ---------- primitives ----------
  /** Box centered at (x,z), from y to y+h. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, o: { top?: boolean; bottom?: boolean; sides?: boolean } = {}) {
    return this.frustum(x, y, z, w, d, w, d, h, o);
  }
  /** Tapered box. (ox,oz) offsets the top. */
  frustum(x: number, y: number, z: number, w0: number, d0: number, w1: number, d1: number, h: number, o: { top?: boolean; bottom?: boolean; sides?: boolean; ox?: number; oz?: number } = {}) {
    const tx = x + (o.ox ?? 0), tz = z + (o.oz ?? 0), y1 = y + h;
    const A: V3 = [x - w0 / 2, y, z + d0 / 2], B: V3 = [x + w0 / 2, y, z + d0 / 2], C: V3 = [x + w0 / 2, y, z - d0 / 2], D: V3 = [x - w0 / 2, y, z - d0 / 2];
    const E: V3 = [tx - w1 / 2, y1, tz + d1 / 2], F: V3 = [tx + w1 / 2, y1, tz + d1 / 2], G: V3 = [tx + w1 / 2, y1, tz - d1 / 2], H: V3 = [tx - w1 / 2, y1, tz - d1 / 2];
    if (o.sides !== false) { this.quad(A, B, F, E); this.quad(B, C, G, F); this.quad(C, D, H, G); this.quad(D, A, E, H); }
    if (o.top !== false && w1 > 0 && d1 > 0) this.roofCap(() => this.quad(E, F, G, H));
    if (o.bottom) this.quad(D, C, B, A);
    return this;
  }
  /** Box from min/max corners. */
  span(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, o: { top?: boolean; bottom?: boolean } = {}) {
    return this.box((x0 + x1) / 2, Math.min(y0, y1), (z0 + z1) / 2, Math.abs(x1 - x0), Math.abs(y1 - y0), Math.abs(z1 - z0), o);
  }
  /** Foundation plinth under a footprint, reaching below the terrain. Adds collision. */
  plinth(x: number, z: number, w: number, d: number, top = 0.3, color: THREE.ColorRepresentation = 0x8a857c) {
    const f = this.footing(x, z, w, d); const prev = this.sec; this.sec = 0;
    this.mat(color, M.plain, { tex: T.weathered }); this.box(x, f, z, w, top - f, d); this.solid(x, z, w, d, f, top);
    this.sec = prev; return this;
  }

  /** Surface of revolution. profile = [radius, y][] bottom to top. */
  lathe(x: number, y: number, z: number, profile: V2[], seg = 16, o: { a0?: number; a1?: number; flat?: boolean; sz?: number; cap?: boolean } = {}) {
    const n = Math.max(3, Math.round(seg * this.pick(1, 0.6, 0.35)));
    const segs = o.flat || seg <= 8 ? seg : Math.max(6, n);
    const a0 = o.a0 ?? 0, a1 = o.a1 ?? Math.PI * 2, sz = o.sz ?? 1;
    const rMax = Math.max(...profile.map(p => p[0]));
    let circ = rMax * (a1 - a0);
    if (this.kind === M.facade || this.kind === M.curtain || this.kind === M.arcade || this.kind === M.fluted || this.kind === M.led) circ = Math.max(1, Math.round(circ / this.cu)) * this.cu;
    let vacc = 0;
    for (let i = 0; i < profile.length - 1; i++) {
      const [r0, h0] = profile[i], [r1, h1] = profile[i + 1];
      const len = Math.hypot(r1 - r0, h1 - h0); if (len < 1e-6) continue;
      const nr = (h1 - h0) / len, ny = -(r1 - r0) / len;
      let n0 = [nr, ny], n1 = [nr, ny];
      if (!o.flat) {
        const avg = (j: number, cur: number[]) => {
          if (j < 0 || j >= profile.length - 1) return cur;
          const dr = profile[j + 1][0] - profile[j][0], dh = profile[j + 1][1] - profile[j][1], l = Math.hypot(dr, dh) || 1;
          const m = [dh / l, -dr / l]; if (m[0] * cur[0] + m[1] * cur[1] < 0.8) return cur;
          const s = [m[0] + cur[0], m[1] + cur[1]], sl = Math.hypot(s[0], s[1]); return [s[0] / sl, s[1] / sl];
        };
        n0 = avg(i - 1, [nr, ny]); n1 = avg(i + 1, [nr, ny]);
      }
      for (let s = 0; s < segs; s++) {
        const t0 = a0 + (a1 - a0) * s / segs, t1 = a0 + (a1 - a0) * (s + 1) / segs;
        const c0 = Math.cos(t0), s0 = Math.sin(t0), c1 = Math.cos(t1), s1 = Math.sin(t1);
        const P = (c: number, sn: number, r: number, h: number): V3 => [x + c * r, y + h, z - sn * r * sz];
        const u0 = circ * s / segs, u1 = circ * (s + 1) / segs;
        if (o.flat) { this.quad(P(c0, s0, r0, h0), P(c1, s1, r0, h0), P(c1, s1, r1, h1), P(c0, s0, r1, h1), [u0, vacc, u1, vacc + len]); continue; }
        const V = (c: number, sn: number, r: number, h: number, nn: number[], u: number, v: number) => this.vert(x + c * r, y + h, z - sn * r * sz, c * nn[0], nn[1], -sn * nn[0] / sz, u, v);
        if (r0 > 0) { V(c0, s0, r0, h0, n0, u0, vacc); V(c1, s1, r0, h0, n0, u1, vacc); V(c1, s1, r1, h1, n1, u1, vacc + len); }
        if (r1 > 0) { V(c0, s0, r0, h0, n0, u0, vacc); V(c1, s1, r1, h1, n1, u1, vacc + len); V(c0, s0, r1, h1, n1, u0, vacc + len); }
      }
      vacc += len;
    }
    const last = profile[profile.length - 1];
    if (o.cap !== false && last[0] > 0) {
      this.roofCap(() => { for (let s = 0; s < segs; s++) {
        const t0 = a0 + (a1 - a0) * s / segs, t1 = a0 + (a1 - a0) * (s + 1) / segs;
        this.tri([x, y + last[1], z], [x + Math.cos(t0) * last[0], y + last[1], z - Math.sin(t0) * last[0] * sz], [x + Math.cos(t1) * last[0], y + last[1], z - Math.sin(t1) * last[0] * sz]);
      } });
    }
    return this;
  }
  cyl(x: number, y: number, z: number, r: number, h: number, seg = 12, r1 = r, o: { flat?: boolean; a0?: number; cap?: boolean } = {}) {
    return this.lathe(x, y, z, [[r, 0], [r1, h]], seg, { ...o, a1: (o.a0 ?? 0) + Math.PI * 2 });
  }
  dome(x: number, y: number, z: number, r: number, h = r, seg = 24, o: { flat?: boolean; rings?: number; a0?: number; sz?: number; point?: number } = {}) {
    const rings = o.rings ?? this.pick(10, 6, 3), pr: V2[] = [];
    for (let i = 0; i <= rings; i++) { const t = (i / rings) * Math.PI / 2; pr.push([i === rings ? 0 : r * Math.cos(t), h * Math.sin(t)]); }
    return this.lathe(x, y, z, pr, seg, { flat: o.flat, a0: o.a0, a1: (o.a0 ?? 0) + Math.PI * 2, sz: o.sz });
  }
  sphere(x: number, y: number, z: number, r: number, seg = 10, sy = 1) {
    const rings = Math.max(4, Math.round(seg * this.pick(0.6, 0.4, 0.3))), pr: V2[] = [];
    for (let i = 0; i <= rings; i++) { const t = -Math.PI / 2 + (i / rings) * Math.PI; pr.push([i === 0 || i === rings ? 0 : r * Math.cos(t), r * sy * Math.sin(t)]); }
    return this.lathe(x, y, z, pr, seg);
  }
  /** Rectangular beam between two points (w across, d thick). */
  beam(a: V3, b: V3, w: number, d = w, caps = false) {
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const L = dir.length(); if (L < 1e-5) return this; dir.divideScalar(L);
    const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(dir, up).normalize().multiplyScalar(w / 2);
    const t = new THREE.Vector3().crossVectors(s, dir).normalize().multiplyScalar(d / 2);
    const P = (p: V3, i: number, j: number): V3 => [p[0] + s.x * i + t.x * j, p[1] + s.y * i + t.y * j, p[2] + s.z * i + t.z * j];
    const c: [number, number][] = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    for (let i = 0; i < 4; i++) { const [i0, j0] = c[i], [i1, j1] = c[(i + 1) % 4]; this.quad(P(a, i1, j1), P(a, i0, j0), P(b, i0, j0), P(b, i1, j1)); }
    if (caps) { this.quad(P(a, 1, 1), P(a, -1, 1), P(a, -1, -1), P(a, 1, -1)); this.quad(P(b, 1, -1), P(b, -1, -1), P(b, -1, 1), P(b, 1, 1)); }
    return this;
  }
  /** Round tube along a polyline. */
  tube(path: V3[], r: number, seg = 6) {
    const n = this.lod === 0 ? seg : Math.max(3, Math.min(seg, this.lod === 1 ? 4 : 3));
    let prev: { p: V3[]; n: V3[] } | null = null, acc = 0;
    let side = new THREE.Vector3(1, 0, 0);
    for (let i = 0; i < path.length; i++) {
      const p0 = path[Math.max(0, i - 1)], p1 = path[Math.min(path.length - 1, i + 1)];
      const dir = new THREE.Vector3(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]).normalize();
      if (i === 0) side = Math.abs(dir.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
      const s = new THREE.Vector3().crossVectors(dir, side).normalize(); const t = new THREE.Vector3().crossVectors(dir, s);
      const ring = { p: [] as V3[], n: [] as V3[] };
      for (let k = 0; k <= n; k++) {
        const a = (k / n) * Math.PI * 2, nx = s.x * Math.cos(a) + t.x * Math.sin(a), ny = s.y * Math.cos(a) + t.y * Math.sin(a), nz = s.z * Math.cos(a) + t.z * Math.sin(a);
        ring.n.push([nx, ny, nz]); ring.p.push([path[i][0] + nx * r, path[i][1] + ny * r, path[i][2] + nz * r]);
      }
      if (prev) {
        const L = Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1], path[i][2] - path[i - 1][2]);
        const V = (R: { p: V3[]; n: V3[] }, k: number, v: number) => this.vert(R.p[k][0], R.p[k][1], R.p[k][2], R.n[k][0], R.n[k][1], R.n[k][2], k / n * r * 6.28, v);
        for (let k = 0; k < n; k++) { V(prev, k, acc); V(prev, k + 1, acc); V(ring, k + 1, acc + L); V(prev, k, acc); V(ring, k + 1, acc + L); V(ring, k, acc + L); }
        acc += L;
      }
      prev = ring;
    }
    return this;
  }
  /** Extrude a polygon given in [x,z] (any winding) from y to y+h. */
  prism(poly: V2[], y: number, h: number, o: { top?: boolean; bottom?: boolean; sides?: boolean } = {}) {
    let pts = poly.slice();
    if (pts.length > 1 && pts[0][0] === pts[pts.length - 1][0] && pts[0][1] === pts[pts.length - 1][1]) pts.pop();
    let area = 0; for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; area += a[0] * b[1] - b[0] * a[1]; }
    if (area > 0) pts.reverse(); // want clockwise in x,z (counter-clockwise seen from above with -z up)
    if (o.sides !== false) for (let i = 0; i < pts.length; i++) { const a = pts[i], b = pts[(i + 1) % pts.length]; this.quad([a[0], y, a[1]], [b[0], y, b[1]], [b[0], y + h, b[1]], [a[0], y + h, a[1]]); }
    if (o.top !== false || o.bottom) {
      const tris = THREE.ShapeUtils.triangulateShape(pts.map(p => new THREE.Vector2(p[0], p[1])), []);
      this.roofCap(() => { for (const [i, j, l] of tris) {
        const a = pts[i], b = pts[j], c = pts[l]; const cr = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
        const [B, C] = cr < 0 ? [b, c] : [c, b];
        if (o.top !== false) this.tri([a[0], y + h, a[1]], [B[0], y + h, B[1]], [C[0], y + h, C[1]]);
        if (o.bottom) this.tri([a[0], y, a[1]], [C[0], y, C[1]], [B[0], y, B[1]]);
      } });
    }
    return this;
  }
  /** Extrude a vertical 2D outline [x,y] (with optional holes) through z0..z1. Front faces +z. */
  extrude(outline: V2[], z0: number, z1: number, holes: V2[][] = [], o: { back?: boolean; front?: boolean } = {}) {
    const fix = (r: V2[], ccw: boolean) => { const v = r.map(p => new THREE.Vector2(p[0], p[1])); if (v.length > 1 && v[0].equals(v[v.length - 1])) v.pop(); if (THREE.ShapeUtils.isClockWise(v) === ccw) v.reverse(); return v; };
    const out = fix(outline, true), hs = holes.map(h => fix(h, false));
    const tris = THREE.ShapeUtils.triangulateShape(out, hs); const all = out.concat(...hs);
    for (const [i, j, k] of tris) {
      let a = all[i], b = all[j], c = all[k];
      if ((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x) < 0) [b, c] = [c, b];
      if (o.front !== false) this.tri([a.x, a.y, z1], [b.x, b.y, z1], [c.x, c.y, z1]);
      if (o.back !== false) this.tri([a.x, a.y, z0], [c.x, c.y, z0], [b.x, b.y, z0]);
    }
    if (z1 !== z0) for (const r of [out, ...hs]) for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; this.quad([a.x, a.y, z1], [a.x, a.y, z0], [b.x, b.y, z0], [b.x, b.y, z1]); }
    return this;
  }
  /** Outline of a round-topped opening centered at x, from y to y+h (h includes the arch). */
  archPts(x: number, y: number, w: number, h: number, seg = 8, rise = w / 2): V2[] {
    const n = this.lod === 0 ? seg : Math.max(3, seg >> 1), pts: V2[] = [[x - w / 2, y], [x + w / 2, y]];
    for (let i = 0; i <= n; i++) { const t = (i / n) * Math.PI; pts.push([x + Math.cos(t) * w / 2, y + h - rise + Math.sin(t) * rise]); }
    return pts;
  }
  /** Wall in the XY plane from x0..x1, y0..y1, thickness z0..z1, pierced by `n` arches. */
  arcade(x0: number, x1: number, y0: number, y1: number, z0: number, z1: number, n: number, openW: number, openH: number, sill = 0, rise = openW / 2) {
    const bay = (x1 - x0) / n, holes: V2[][] = [];
    for (let i = 0; i < n; i++) holes.push(this.archPts(x0 + bay * (i + 0.5), y0 + Math.max(sill, 0.02), openW, openH, 8, rise));
    return this.extrude([[x0, y0], [x1, y0], [x1, y1], [x0, y1]], z0, z1, holes);
  }
  /** Gable roof, ridge along local x. */
  gable(x: number, y: number, z: number, w: number, d: number, h: number, over = 0.3, ends = true) {
    const x0 = x - w / 2 - over, x1 = x + w / 2 + over, e = d / 2 + over, ye = y - over * h / (d / 2);
    this.quad([x0, ye, z + e], [x1, ye, z + e], [x1, y + h, z], [x0, y + h, z]);
    this.quad([x1, ye, z - e], [x0, ye, z - e], [x0, y + h, z], [x1, y + h, z]);
    if (over > 0 && this.hi) { this.quad([x1, ye, z + e], [x0, ye, z + e], [x0, y + h, z], [x1, y + h, z]); this.quad([x0, ye, z - e], [x1, ye, z - e], [x1, y + h, z], [x0, y + h, z]); }
    if (ends) this.gableEnds(x, y, z, w, d, h);
    return this;
  }
  gableEnds(x: number, y: number, z: number, w: number, d: number, h: number) {
    this.tri([x + w / 2, y, z + d / 2], [x + w / 2, y, z - d / 2], [x + w / 2, y + h, z]);
    this.tri([x - w / 2, y, z - d / 2], [x - w / 2, y, z + d / 2], [x - w / 2, y + h, z]);
    return this;
  }
  /** Hip roof. */
  hip(x: number, y: number, z: number, w: number, d: number, h: number, inset = Math.min(w, d) / 2) {
    return this.frustum(x, y, z, w, d, Math.max(0.01, w - inset * 2), Math.max(0.01, d - inset * 2), h);
  }
  /** Barrel vault along local x, springing at y. */
  vault(x: number, y: number, z: number, len: number, w: number, h: number, seg = 10, ends = true) {
    const n = this.pick(seg, Math.max(4, seg >> 1), 4);
    const P = (i: number, xx: number): V3 => { const t = (i / n) * Math.PI; return [xx, y + Math.sin(t) * h, z + Math.cos(t) * w / 2]; };
    let acc = 0;
    for (let i = 0; i < n; i++) {
      const a = P(i, x - len / 2), b = P(i, x + len / 2), c = P(i + 1, x + len / 2), d = P(i + 1, x - len / 2);
      const l = Math.hypot(c[1] - b[1], c[2] - b[2]);
      this.quad(a, b, c, d, [0, acc, len, acc + l]); acc += l;
      if (ends) { this.tri([x + len / 2, y, z], c, b); this.tri([x - len / 2, y, z], a, d); }
    }
    return this;
  }
  /** Classical column. */
  column(x: number, y: number, z: number, r: number, h: number) {
    if (this.lod === 2) return this.cyl(x, y, z, r, h, 4, r, { cap: false });
    if (this.lod === 1) return this.cyl(x, y, z, r, h, 6, r * 0.85, { cap: false });
    this.bbox(x, y, z, r * 2.7, r * 0.6, r * 2.7, r * 0.08);
    this.lathe(x, y + r * 0.6, z, [[r * 1.3, 0], [r * 1.32, r * 0.2], [r * 1.15, r * 0.35], [r * 1.18, r * 0.5], [r, r * 0.65]], 16, { cap: false });
    const sh = h - r * 3.6;
    this.keep(() => { this.kind = M.fluted; this.cu = (r * 6.28) / 20; this.lathe(x, y + r * 1.25, z, [[r, 0], [r * 0.98, sh * 0.35], [r * 0.85, sh]], 16, { cap: false }); });
    this.lathe(x, y + r * 1.25 + sh, z, [[r * 0.85, 0], [r * 0.95, r * 0.1], [r * 0.88, r * 0.2], [r * 1.05, r * 0.7], [r * 1.0, r * 0.8], [r * 1.25, r * 1.4], [r * 1.45, sh > 0 ? h - r * 1.75 - sh : 1]], 12, { cap: false });
    for (let i = 0; i < 4; i++) { const a = Math.PI / 4 + i * Math.PI / 2; this.sphere(x + Math.cos(a) * r * 1.3, y + h - r * 0.85, z + Math.sin(a) * r * 1.3, r * 0.3, 6); }
    this.box(x, y + h - r * 0.5, z, r * 2.9, r * 0.5, r * 2.9, { bottom: true });
    return this;
  }
  /** Flat window pane on a wall facing +z at depth z. */
  pane(x: number, y: number, z: number, w: number, h: number) {
    return this.quadUV(x - w / 2, y, x + w / 2, y + h, z, 0, 0, 1, 1);
  }
  quadUV(x0: number, y0: number, x1: number, y1: number, z: number, u0 = 0, v0 = 0, u1 = 1, v1 = 1) {
    this.seed = Math.floor(this.rand() * 997);
    return this.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [u0, v0, u1, v1]);
  }
  /** Clock face centered at (x,y) facing +z. */
  clock(x: number, y: number, z: number, r: number, color: THREE.ColorRepresentation = 0xf2ead8) {
    this.mat(color, M.clock); return this.quadUV(x - r, y - r, x + r, y + r, z);
  }
  /** Canvas-drawn sign facing +z, centered at x, bottom at y. glow lights it at night. */
  signboard(key: string, x: number, y: number, z: number, w: number, h: number, draw: (g: CanvasRenderingContext2D, w: number, h: number) => void, glow = 0.8, color: THREE.ColorRepresentation = 0xffffff) {
    const s = this.sign(key, w / h, draw); this.mat(color, M.sign, { glow });
    return this.quad([x - w / 2, y, z], [x + w / 2, y, z], [x + w / 2, y + h, z], [x - w / 2, y + h, z], [s.u0, s.v0, s.u1, s.v1]);
  }
  /** Convenience text sign. */
  text(str: string, x: number, y: number, z: number, w: number, h: number, fg = '#ffffff', bg: string | null = null, glow = 0.8, font = 'bold {s}px Georgia, serif') {
    return this.signboard(`t:${str}:${fg}:${bg}:${font}`, x, y, z, w, h, (g, W, H) => {
      if (bg) { g.fillStyle = bg; g.fillRect(0, 0, W, H); }
      let s = H * 0.8; g.font = font.replace('{s}', String(s)); const mw = g.measureText(str).width; if (mw > W * 0.96) { s *= (W * 0.96) / mw; g.font = font.replace('{s}', String(s)); }
      g.fillStyle = fg; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(str, W / 2, H / 2 + s * 0.05);
    }, glow);
  }
  /** Flag on a pole. */
  flag(x: number, y: number, z: number, h: number, color: THREE.ColorRepresentation = 0xc8402a) {
    if (!this.mid) return this;
    this.mat(0xd8d8d8, M.metal); this.cyl(x, y, z, Math.max(0.05, h * 0.012), h, 5);
    const fw = h * 0.3, fh = h * 0.18; this.mat(color, M.flag, { cell: [fw, fh] });
    const n = this.hi ? 8 : 2;
    for (let i = 0; i < n; i++) { const a = i / n, b = (i + 1) / n; this.quad2([x + a * fw, y + h - fh, z], [x + b * fw, y + h - fh, z], [x + b * fw, y + h, z], [x + a * fw, y + h, z], [a, 0, b, 1]); }
    return this;
  }
  /** Railing between two ground points. */
  railing(a: V3, b: V3, h = 1.1, color: THREE.ColorRepresentation = 0x333333) {
    if (!this.mid) return this;
    this.mat(color, M.rail, { cell: [0.3, h] });
    this.quad2(a, b, [b[0], b[1] + h, b[2]], [a[0], a[1] + h, a[2]]);
    return this;
  }
  // ---------- architectural detail ----------
  /** Box with chamfered vertical and top edges at high LOD. */
  bbox(x: number, y: number, z: number, w: number, h: number, d: number, bev = 0.08) {
    if (!this.hi || Math.min(w, d, h) < bev * 4) return this.box(x, y, z, w, h, d);
    const ring = (e: number): V2[] => { const a = w / 2 - e, b = d / 2 - e, c = bev; return [[-a + c, b], [a - c, b], [a, b - c], [a, -b + c], [a - c, -b], [-a + c, -b], [-a, -b + c], [-a, b - c]].map(([i, j]) => [x + i, z + j] as V2); };
    const r0 = ring(0), r1 = ring(bev), yt = y + h - bev;
    for (let i = 0; i < 8; i++) {
      const a = r0[i], b = r0[(i + 1) % 8], c = r1[(i + 1) % 8], e = r1[i];
      this.quad([a[0], y, a[1]], [b[0], y, b[1]], [b[0], yt, b[1]], [a[0], yt, a[1]]);
      this.quad([a[0], yt, a[1]], [b[0], yt, b[1]], [c[0], y + h, c[1]], [e[0], y + h, e[1]]);
    }
    this.roofCap(() => { for (let i = 1; i < 7; i++) this.tri([r1[0][0], y + h, r1[0][1]], [r1[i][0], y + h, r1[i][1]], [r1[i + 1][0], y + h, r1[i + 1][1]]); });
    return this;
  }
  /** Sweep a moulding profile [out, up][] around a rectangle. Profile runs bottom to top; `out` is outward from the rectangle. */
  moulding(x: number, y: number, z: number, w: number, d: number, prof: V2[], cap = false) {
    const P = (i: number, o: number, u: number): V3 => { const sx = i === 0 || i === 3 || i === 4 ? -1 : 1, sz = i % 4 < 2 ? 1 : -1; return [x + sx * (w / 2 + o), y + u, z + sz * (d / 2 + o)]; };
    const pr = this.hi ? prof : [prof[0], [Math.max(...prof.map(p => p[0])), prof[prof.length - 1][1]] as V2];
    if (!this.hi) { const o = pr[1][0]; return this.box(x, y + prof[0][1], z, w + o * 2, prof[prof.length - 1][1] - prof[0][1], d + o * 2, { top: true, bottom: true }); }
    for (let k = 0; k < pr.length - 1; k++) for (let i = 0; i < 4; i++) this.quad(P(i, pr[k][0], pr[k][1]), P(i + 1, pr[k][0], pr[k][1]), P(i + 1, pr[k + 1][0], pr[k + 1][1]), P(i, pr[k + 1][0], pr[k + 1][1]));
    if (cap) { const l = pr[pr.length - 1]; this.quad(P(0, l[0], l[1]), P(1, l[0], l[1]), P(2, l[0], l[1]), P(3, l[0], l[1])); }
    return this;
  }
  /** Classical cornice of height h around a rectangle, with optional dentils. */
  cornice(x: number, y: number, z: number, w: number, d: number, h = 1, dentils = true) {
    const k = h;
    this.moulding(x, y, z, w, d, [[0, 0], [0.12 * k, 0.05 * k], [0.15 * k, 0.2 * k], [0.25 * k, 0.25 * k], [0.3 * k, 0.5 * k], [0.75 * k, 0.55 * k], [0.78 * k, 0.75 * k], [0.95 * k, 0.85 * k], [1.0 * k, 1.0 * k], [0, 1.05 * k]]);
    if (dentils && this.hi) this.faces(x, z, w, d, (len) => {
      const n = Math.floor(len / (0.45 * k));
      for (let i = 0; i < n; i++) { const cx = -len / 2 + (i + 0.5) * len / n; this.box(cx, y + 0.25 * k, 0.3 * k, 0.22 * k, 0.28 * k, 0.3 * k, { bottom: true, top: false }); }
    });
    return this;
  }
  /** Simple projecting band around a rectangle. */
  band(x: number, y: number, z: number, w: number, d: number, h = 0.4, out = 0.2) {
    return this.moulding(x, y, z, w, d, [[0, 0], [out, h * 0.2], [out, h * 0.85], [0, h]]);
  }
  /** Visit the four faces of a rectangle. Inside fn, the face lies in the plane z=0 spanning x in [-len/2, len/2], outward is +z. i: 0 front(+z), 1 right(+x), 2 back, 3 left. */
  faces(x: number, z: number, w: number, d: number, fn: (len: number, i: number) => void) {
    for (let i = 0; i < 4; i++) {
      const a = i * Math.PI / 2, off = (i % 2 ? w : d) / 2;
      this.at(x + Math.sin(a) * off, 0, z + Math.cos(a) * off, a, () => fn(i % 2 ? d : w, i));
    }
    return this;
  }
  /** Parapet wall around a roof rectangle. */
  parapet(x: number, y: number, z: number, w: number, d: number, h = 1, t = 0.35) {
    this.box(x, y, z + d / 2 - t / 2, w, h, t); this.box(x, y, z - d / 2 + t / 2, w, h, t);
    this.box(x + w / 2 - t / 2, y, z, t, h, d - 2 * t); this.box(x - w / 2 + t / 2, y, z, t, h, d - 2 * t);
    if (this.hi) this.keep(() => { this.shade(1.1); this.moulding(x, y + h, z, w, d, [[-t - 0.05, 0], [0.06, 0], [0.06, 0.12], [-t - 0.05, 0.12], [-t - 0.05, 0]]); });
    return this;
  }
  /**
   * Wall with real recessed windows, in the plane z=0 facing +z, spanning x in [-len/2,len/2] and y..y+h.
   * Uses the current material for the wall. Falls back to a shader facade at lower LODs.
   */
  windowWall(len: number, y: number, h: number, o: { bays?: number; floors?: number; bay?: number; floor?: number; ww?: number; wh?: number; depth?: number; lit?: number; glass?: THREE.ColorRepresentation; frame?: THREE.ColorRepresentation; sill?: boolean; mullions?: number; arch?: boolean; trim?: THREE.ColorRepresentation; margin?: number } = {}) {
    const m = o.margin ?? 0, L = len - 2 * m;
    const nb = o.bays ?? Math.max(1, Math.round(L / (o.bay ?? 3.5))), nf = o.floors ?? Math.max(1, Math.round(h / (o.floor ?? 3.8)));
    const bw = L / nb, fh = h / nf, ww = bw * (o.ww ?? 0.5), wh = fh * (o.wh ?? 0.58), dep = o.depth ?? 0.3, lit = o.lit ?? 0.45;
    const x0 = -len / 2;
    if (!this.hi) {
      const r = this.r, g = this.g, b = this.b, tex = this.tex;
      this.keep(() => { this.mat(0xffffff, o.arch ? M.arcade : M.facade, { cell: [bw, fh], glow: lit, p: o.ww ?? 0.5, tex: tex as TexLayer }); this.r = r; this.g = g; this.b = b; this.quad([x0, y, 0], [-x0, y, 0], [-x0, y + h, 0], [x0, y + h, 0], [0, 0, nb * bw, nf * fh]); });
      return this;
    }
    const W = (a: number, b: number, c: number, d: number) => { if (c - a > 1e-3 && d - b > 1e-3) this.quad([a, b, 0], [c, b, 0], [c, d, 0], [a, d, 0], [a, b, c, d]); };
    W(x0, y, x0 + m, y + h); W(-x0 - m, y, -x0, y + h);
    const sy = (fh - wh) * 0.55;
    for (let f = 0; f < nf; f++) {
      const fy = y + f * fh, wy = fy + sy;
      W(x0 + m, fy, -x0 - m, wy); W(x0 + m, wy + wh, -x0 - m, fy + fh);
      let px = x0 + m;
      for (let i = 0; i < nb; i++) {
        const cx = x0 + m + (i + 0.5) * bw, a = cx - ww / 2, c = cx + ww / 2, t = wy + wh;
        W(px, wy, a, t); px = c;
        this.window(cx, wy, ww, wh, dep, { ...o, lit });
      }
      W(px, wy, -x0 - m, wy + wh);
    }
    return this;
  }
  /** One recessed window occupying the hole [cx±w/2, y..y+h] in the plane z=0. */
  window(cx: number, y: number, w: number, h: number, dep = 0.3, o: { lit?: number; glass?: THREE.ColorRepresentation; frame?: THREE.ColorRepresentation; sill?: boolean; mullions?: number; arch?: boolean; trim?: THREE.ColorRepresentation } = {}) {
    const a = cx - w / 2, c = cx + w / 2, t = y + h;
    this.keep(() => {
      this.shade(0.8);
      this.quad([a, y, 0], [a, y, -dep], [a, t, -dep], [a, t, 0]); this.quad([c, y, -dep], [c, y, 0], [c, t, 0], [c, t, -dep]);
      this.quad([a, t, 0], [a, t, -dep], [c, t, -dep], [c, t, 0]); this.quad([a, y, -dep], [a, y, 0], [c, y, 0], [c, y, -dep]);
    });
    this.keep(() => {
      if (o.arch) {
        const r = w / 2, n = 5;
        for (let i = 0; i < n; i++) for (const sd of [-1, 1]) {
          const t0 = (i / n) * Math.PI / 2, t1 = ((i + 1) / n) * Math.PI / 2, K: V3 = [cx + sd * r, t, -0.02];
          const p0: V3 = [cx + sd * Math.cos(t0) * r, t - r + Math.sin(t0) * r, -0.02], p1: V3 = [cx + sd * Math.cos(t1) * r, t - r + Math.sin(t1) * r, -0.02];
          if (sd > 0) this.tri(K, p1, p0); else this.tri(K, p0, p1);
        }
      }
      if (o.sill !== false) {
        if (o.trim !== undefined) this.mat(o.trim, M.plain, { tex: T.plaster, glow: this.glow });
        this.box(cx, y - 0.12, 0.04, w + 0.24, 0.12, 0.2, { bottom: true });
        if (o.trim !== undefined) { this.box(cx, t, 0.05, w + 0.3, 0.22, 0.16, { bottom: true }); this.box(a - 0.07, y, 0.02, 0.14, h, 0.08); this.box(c + 0.07, y, 0.02, 0.14, h, 0.08); }
      }
      this.mat(o.glass ?? 0x2a3238, M.glass, { glow: o.lit ?? 0.45, cell: [w, h] }); this.pane(cx, y, -dep, w, h);
      this.mat(o.frame ?? 0x3a3a38, M.steel);
      const fz = -dep + 0.03, fw = 0.06, nm = o.mullions ?? (w > 1.1 ? 1 : 0);
      const F = (p: number, q: number, r: number, s: number) => this.quad([p, q, fz], [r, q, fz], [r, s, fz], [p, s, fz]);
      F(a, y, a + fw, t); F(c - fw, y, c, t); F(a, y, c, y + fw); F(a, t - fw, c, t); F(a, y + h * 0.62, c, y + h * 0.62 + fw);
      for (let i = 1; i <= nm; i++) { const mx = a + (w * i) / (nm + 1); F(mx - fw / 2, y, mx + fw / 2, t); }
    });
    return this;
  }
  /** Building block with recessed windows on all sides, roof and collision. Current material = wall. */
  block(x: number, y: number, z: number, w: number, h: number, d: number, o: Parameters<Builder['windowWall']>[3] & { skip?: number[]; collide?: boolean } = {}) {
    this.faces(x, z, w, d, (len, i) => {
      if (o.skip?.includes(i)) this.quad([-len / 2, y, 0], [len / 2, y, 0], [len / 2, y + h, 0], [-len / 2, y + h, 0]);
      else this.windowWall(len, y, h, { margin: 0.6, ...o, bays: undefined });
    });
    this.keep(() => { this.mat(0x6e6b66, M.roof); this.quad([x - w / 2, y + h, z + d / 2], [x + w / 2, y + h, z + d / 2], [x + w / 2, y + h, z - d / 2], [x - w / 2, y + h, z - d / 2]); });
    if (o.collide !== false) this.solid(x, z, w, d, y - 2, y + h);
    return this;
  }
  /** Rooftop mechanical clutter. */
  roofClutter(x: number, y: number, z: number, w: number, d: number, n = 6) {
    if (!this.mid) return this;
    this.keep(() => {
      for (let i = 0; i < n; i++) {
        const px = x + (this.rand() - 0.5) * w * 0.8, pz = z + (this.rand() - 0.5) * d * 0.8, s = 1 + this.rand() * 2;
        if (i % 3 === 0) { this.mat(0x8c8c88, M.louver, { cell: [1, 0.15] }); this.box(px, y, pz, s * 1.6, s * 0.8, s); this.mat(0x777777, M.metal); this.cyl(px, y + s * 0.8, pz, s * 0.35, 0.2, 10); }
        else if (i % 3 === 1) { this.mat(0x9a9a96, M.metal, { tex: T.corrugated }); this.box(px, y + 0.2, pz, s * 3, 0.7, 0.9); }
        else { this.mat(0x8a8780, M.plain); this.box(px, y, pz, s * 1.5, s * 1.3, s * 1.5); this.mat(0x555555, M.metal); this.cyl(px + s, y, pz, 0.15, 1.5, 6); }
      }
    });
    return this;
  }
  /** Stairs rising toward -z, starting at (x,y,z). Adds a walkable ramp. */
  stairs(x: number, y: number, z: number, w: number, h: number, run: number) {
    const n = this.hi ? Math.max(2, Math.round(h / 0.17)) : 1;
    if (n === 1) this.quad([x - w / 2, y, z], [x + w / 2, y, z], [x + w / 2, y + h, z - run], [x - w / 2, y + h, z - run]);
    else for (let i = 0; i < n; i++) this.box(x, y - 0.5, z - run * (i + 0.5) / n, w, 0.5 + h * (i + 1) / n, run / n);
    this.deck([x, y, z], [x, y + h, z - run], w, { solid: false, surface: 'concrete' });
    return this;
  }
  /** Balustrade along a line. */
  balustrade(a: V3, b: V3, h = 1) {
    const L = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (!this.hi) return this.beam([a[0], a[1] + h / 2, a[2]], [b[0], b[1] + h / 2, b[2]], 0.25, h);
    this.beam([a[0], a[1] + h - 0.08, a[2]], [b[0], b[1] + h - 0.08, b[2]], 0.35, 0.16); this.beam([a[0], a[1] + 0.08, a[2]], [b[0], b[1] + 0.08, b[2]], 0.32, 0.16);
    const n = Math.floor(L / 0.4);
    for (let i = 0; i <= n; i++) { const t = i / n; this.lathe(a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + 0.16, a[2] + (b[2] - a[2]) * t, [[0.09, 0], [0.13, h * 0.25], [0.06, h * 0.55], [0.09, h - 0.32]], 5, { cap: false }); }
    return this;
  }
  /** I-beam between two points. */
  ibeam(a: V3, b: V3, w: number, d = w) {
    if (!this.hi) return this.beam(a, b, w, d);
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]).normalize();
    const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(dir, up).normalize(), t = new THREE.Vector3().crossVectors(s, dir).normalize();
    const o = (p: V3, k: number): V3 => [p[0] + t.x * k, p[1] + t.y * k, p[2] + t.z * k];
    this.beam(o(a, d * 0.45), o(b, d * 0.45), w, d * 0.1); this.beam(o(a, -d * 0.45), o(b, -d * 0.45), w, d * 0.1); this.beam(a, b, w * 0.15, d * 0.85);
    return this;
  }
  /** Triangulated truss between two points (vertical plane). */
  truss(a: V3, b: V3, h: number, panels: number, th = 0.4) {
    const P = (t: number, u: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t + u, a[2] + (b[2] - a[2]) * t];
    this.beam(P(0, 0), P(1, 0), th * 1.3); this.beam(P(0, -h), P(1, -h), th * 1.3);
    if (this.lod === 2) return this;
    for (let i = 0; i < panels; i++) {
      const t0 = i / panels, t1 = (i + 1) / panels;
      this.beam(P(t0, i % 2 ? 0 : -h), P(t1, i % 2 ? -h : 0), th);
      if (this.hi) this.beam(P(t0, 0), P(t0, -h), th * 0.8);
    }
    return this;
  }
  /** Street lamp post with a night light. */
  lampPost(x: number, z: number, h = 5, y0?: number) {
    const y = y0 ?? this.ground(x, z);
    this.light(x, y + h, z, 0xffc890, 4);
    if (!this.mid) return this;
    this.keep(() => {
      this.mat(0x2c302e, M.steel); this.lathe(x, y, z, [[0.2, 0], [0.16, 0.6], [0.08, 0.9], [0.06, h - 0.3]], 8);
      this.mat(0xffd9a8, M.lamp); this.sphere(x, y + h, z, 0.28, 8, 1.2);
    });
    return this;
  }
  // ---------- finer detail ----------
  /** Quad whose winding is fixed so that it faces along `hint`. */
  face(a: V3, b: V3, c: V3, d: V3, hint: V3, uv?: [number, number, number, number]) {
    const n = this.normal(a, b, c) ?? this.normal(a, c, d); if (!n) return this;
    return n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] >= 0 ? this.quad(a, b, c, d, uv) : this.quad(b, a, d, c, uv && [uv[2], uv[1], uv[0], uv[3]]);
  }
  /** Triangle facing along `hint`. */
  face3(a: V3, b: V3, c: V3, hint: V3) { const n = this.normal(a, b, c); if (!n) return this; if (n[0] * hint[0] + n[1] * hint[1] + n[2] * hint[2] >= 0) this.tri(a, b, c); else this.tri(a, c, b); return this; }
  /** Flat rectangle in the plane z facing +z with world-continuous UVs. */
  rect(x0: number, y0: number, x1: number, y1: number, z = 0) { if (x1 - x0 > 1e-4 && y1 - y0 > 1e-4) this.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], [x0, y0, x1, y1]); return this; }
  /** Run fn with everything it emits bent around the Y axis: x becomes arc length at radius r, z adds to r. */
  bend(r: number, a0: number, fn: () => void) {
    const start = this.buf.n, saved = this.m, savedN = this.nm, ao = this.aoHeight;
    this.m = new THREE.Matrix4(); this.nm = new THREE.Matrix3(); this.aoHeight = 0;
    fn();
    this.m = saved; this.nm = savedN; this.aoHeight = ao;
    const A = this.buf.a;
    for (let o = start; o < this.buf.n; o += STRIDE) {
      const t = a0 + A[o] / r, rr = r + A[o + 2], s = Math.sin(t), c = Math.cos(t);
      va.set(s * rr, A[o + 1], c * rr).applyMatrix4(this.m);
      vb.set(A[o + 3] * c + A[o + 5] * s, A[o + 4], -A[o + 3] * s + A[o + 5] * c).applyMatrix3(this.nm).normalize();
      A[o] = va.x; A[o + 1] = va.y; A[o + 2] = va.z; A[o + 3] = vb.x; A[o + 4] = vb.y; A[o + 5] = vb.z;
    }
    return this;
  }
  /**
   * Wall panel in the plane z=0 (x0..x1, y0..y1) with one opening, built from strips so it can be bent.
   * Opening: centered cx, width w, from oy to oy+oh; rise>0 gives an arched head. Emits reveals of depth `dep` and optionally a back face.
   */
  panel(x0: number, x1: number, y0: number, y1: number, cx: number, w: number, oy: number, oh: number, rise: number, dep: number, o: { back?: boolean; seg?: number; strip?: number } = {}) {
    const seg = o.seg ?? this.pick(10, 6, 4), strip = o.strip ?? 1e9, a = cx - w / 2, c = cx + w / 2, spring = oy + oh - rise;
    const R = (p: number, q: number, r: number, s: number) => {
      if (r - p < 1e-4 || s - q < 1e-4) return; const n = Math.max(1, Math.ceil((r - p) / strip));
      for (let i = 0; i < n; i++) { const u = p + ((r - p) * i) / n, v = p + ((r - p) * (i + 1)) / n; this.rect(u, q, v, s, 0); if (o.back) this.quad([v, q, -dep], [u, q, -dep], [u, s, -dep], [v, s, -dep], [v, q, u, s]); }
    };
    if (w <= 0) { R(x0, y0, x1, y1); return this; }
    R(x0, y0, a, y1); R(c, y0, x1, y1); R(a, y0, c, oy);
    const head = (i: number): V2 => { if (rise <= 0) return [a + (w * i) / seg, oy + oh]; const t = Math.PI - (i / seg) * Math.PI; return [cx + (Math.cos(t) * w) / 2, spring + Math.sin(t) * rise]; };
    const hs = rise > 0 ? seg : Math.max(1, Math.ceil(w / strip));
    const H = (i: number): V2 => (rise > 0 ? head(i) : [a + (w * i) / hs, oy + oh]);
    for (let i = 0; i < hs; i++) {
      const p = H(i), q = H(i + 1);
      this.quad([p[0], p[1], 0], [q[0], q[1], 0], [q[0], y1, 0], [p[0], y1, 0], [p[0], p[1], q[0], y1]);
      if (p[1] !== q[1]) { const A = this.buf.a, o = this.buf.n - 6 * STRIDE; A[o + STRIDE + 10] = A[o + 4 * STRIDE + 10] = q[1]; }
      if (o.back) this.quad([q[0], q[1], -dep], [p[0], p[1], -dep], [p[0], y1, -dep], [q[0], y1, -dep]);
    }
    if (dep > 0) this.keep(() => {
      this.shade(0.85);
      for (let i = 0; i < hs; i++) { const p = H(i), q = H(i + 1); this.quad([p[0], p[1], 0], [p[0], p[1], -dep], [q[0], q[1], -dep], [q[0], q[1], 0]); }
      this.quad([a, oy, 0], [a, oy, -dep], [a, spring, -dep], [a, spring, 0]); this.quad([c, oy, -dep], [c, oy, 0], [c, spring, 0], [c, spring, -dep]);
      if (oy > y0 + 1e-3) for (let i = 0; i < hs; i++) { const u = a + (w * i) / hs, v = a + (w * (i + 1)) / hs; this.quad([u, oy, -dep], [u, oy, 0], [v, oy, 0], [v, oy, -dep]); }
    });
    return this;
  }
  /** Arched (or flat) glazing filling an opening in plane z. */
  archGlass(cx: number, y: number, w: number, h: number, z: number, rise = w / 2, seg = 8) {
    this.seed = Math.floor(this.rand() * 997);
    const pts = rise > 0 ? this.archPts(cx, y, w, h, seg, rise) : ([[cx - w / 2, y], [cx + w / 2, y], [cx + w / 2, y + h], [cx - w / 2, y + h]] as V2[]);
    const V = (p: V2) => this.vert(p[0], p[1], z, 0, 0, 1, (p[0] - cx) / w + 0.5, (p[1] - y) / h);
    const m: V2 = [cx, y + h * 0.5];
    for (let i = 0; i < pts.length; i++) { V(m); V(pts[i]); V(pts[(i + 1) % pts.length]); }
    return this;
  }
  /** Moulded archivolt around an arch springing at (cx, y). */
  archivolt(cx: number, y: number, r: number, t: number, dep: number, rise = r, seg = 12) {
    const n = this.pick(seg, 6, 4);
    const P = (i: number, e: number, z: number): V3 => { const a = (i / n) * Math.PI; return [cx + Math.cos(a) * (r + e), y + Math.sin(a) * (rise + e), z]; };
    for (let i = 0; i < n; i++) {
      const am = ((i + 0.5) / n) * Math.PI, out: V3 = [Math.cos(am), Math.sin(am), 0];
      this.face(P(i, 0, dep), P(i, t, dep), P(i + 1, t, dep), P(i + 1, 0, dep), [0, 0, 1]);
      this.face(P(i, t, 0), P(i + 1, t, 0), P(i + 1, t, dep), P(i, t, dep), out);
      this.face(P(i, 0, 0), P(i + 1, 0, 0), P(i + 1, 0, dep), P(i, 0, dep), [-out[0], -out[1], 0]);
    }
    return this;
  }
  /** Ring (annulus) in the XY plane. */
  ring(cx: number, cy: number, r0: number, r1: number, z0: number, z1: number, seg = 32) {
    const n = this.pick(seg, Math.max(12, seg >> 1), 10);
    const P = (i: number, r: number, z: number): V3 => { const a = (i / n) * Math.PI * 2; return [cx + Math.cos(a) * r, cy + Math.sin(a) * r, z]; };
    for (let i = 0; i < n; i++) {
      const am = ((i + 0.5) / n) * Math.PI * 2, o: V3 = [Math.cos(am), Math.sin(am), 0];
      this.face(P(i, r0, z1), P(i, r1, z1), P(i + 1, r1, z1), P(i + 1, r0, z1), [0, 0, 1]);
      this.face(P(i, r1, z0), P(i + 1, r1, z0), P(i + 1, r1, z1), P(i, r1, z1), o);
      if (r0 > 0) this.face(P(i, r0, z0), P(i + 1, r0, z0), P(i + 1, r0, z1), P(i, r0, z1), [-o[0], -o[1], 0]);
    }
    return this;
  }
  /** Mullion grid inside an arched opening. */
  muntins(cx: number, y: number, w: number, h: number, z: number, cols: number, rows: number, rise = w / 2, t = 0.08, fan = true) {
    if (!this.hi) return this;
    const spring = y + h - rise, bar = (a: V2, b: V2) => { const dx = b[0] - a[0], dy = b[1] - a[1], l = Math.hypot(dx, dy) || 1, nx = (-dy / l) * t / 2, ny = (dx / l) * t / 2; this.quad([a[0] + nx, a[1] + ny, z], [a[0] - nx, a[1] - ny, z], [b[0] - nx, b[1] - ny, z], [b[0] + nx, b[1] + ny, z]); };
    for (let i = 1; i < cols; i++) { const x = cx - w / 2 + (w * i) / cols; bar([x, y], [x, spring]); }
    for (let j = 1; j <= rows; j++) { const yy = y + ((spring - y) * j) / rows; if (yy < y + h - 0.05) bar([cx - w / 2, yy], [cx + w / 2, yy]); }
    if (rise > 0 && fan) {
      const k = Math.max(3, cols);
      for (let i = 1; i < k; i++) { const a = (i / k) * Math.PI; bar([cx + Math.cos(a) * w * 0.2, spring + Math.sin(a) * rise * 0.4], [cx + (Math.cos(a) * w) / 2, spring + Math.sin(a) * rise]); }
      this.at(0, 0, z - 0.02, 0, () => this.archivolt(cx, spring, w * 0.2, t, 0.03, rise * 0.4, 8));
    }
    return this;
  }
  /** Flag on a pole. kind: 'us' | 'ca' | a plain color. */
  flagOn(x: number, y: number, z: number, h: number, kind: 'us' | 'ca' | number = 'us', size = h * 0.22) {
    if (!this.mid) return this;
    this.keep(() => {
      this.mat(0xc8c8c4, M.steel, { p: 0 }); this.cyl(x, y, z, Math.max(0.04, h * 0.008), h, 8, Math.max(0.025, h * 0.005));
      this.mat(0xb89a50, M.metal); this.sphere(x, y + h, z, Math.max(0.08, h * 0.012), 8);
      const fw = size * 1.7, fh = size;
      if (typeof kind === 'number') this.mat(kind, M.flag, { cell: [fw, fh] });
      else {
        const s = this.sign('flag' + kind, 1.7, (g, W, H) => {
          if (kind === 'us') { for (let i = 0; i < 13; i++) { g.fillStyle = i % 2 ? '#e8e4dc' : '#9e2a2b'; g.fillRect(0, (i * H) / 13, W, H / 13 + 1); } g.fillStyle = '#27304f'; g.fillRect(0, 0, W * 0.42, (H * 7) / 13); g.fillStyle = '#eee'; for (let i = 0; i < 9; i++) for (let j = 0; j < (i % 2 ? 5 : 6); j++) g.fillRect(((j + (i % 2 ? 1 : 0.5)) * W * 0.42) / 6, ((i + 0.5) * H * 7) / 130, 3, 3); }
          else { g.fillStyle = '#e9e5da'; g.fillRect(0, 0, W, H); g.fillStyle = '#9e2a2b'; g.fillRect(0, H * 0.84, W, H * 0.16); g.fillRect(W * 0.1, H * 0.1, W * 0.07, H * 0.1); g.fillStyle = '#6b4a2e'; g.beginPath(); g.ellipse(W * 0.5, H * 0.5, W * 0.2, H * 0.14, 0, 0, 7); g.fill(); g.fillRect(W * 0.36, H * 0.5, W * 0.06, H * 0.2); g.fillRect(W * 0.58, H * 0.5, W * 0.06, H * 0.2); g.fillStyle = '#4d6b3a'; g.fillRect(W * 0.28, H * 0.7, W * 0.44, H * 0.04); }
        });
        this.mat(0xffffff, M.flag, { cell: [fw, fh], p: 1 });
        this.flagSlot = s;
      }
      const n = this.hi ? 10 : 3, sl = typeof kind === 'number' ? null : this.flagSlot!;
      for (let i = 0; i < n; i++) {
        const a = i / n, b = (i + 1) / n, ya = y + h - fh - 0.1, yb = y + h - 0.1;
        // flag uv: u in 0..1 drives the wave; the atlas rect is recovered in the shader from aMat for textured flags
        const q: V3[] = [[x + a * fw, ya, z], [x + b * fw, ya, z], [x + b * fw, yb, z], [x + a * fw, yb, z]];
        if (sl) { this.p = sl.u0; this.glow = sl.v0; this.seed = Math.round((sl.u1 - sl.u0) * 2048) + Math.round((sl.v1 - sl.v0) * 2048) * 2048; }
        this.quad(q[0], q[1], q[2], q[3], [a, 0, b, 1]); this.quad(q[1], q[0], q[3], q[2], [b, 0, a, 1]);
      }
    });
    return this;
  }
  private flagSlot: SignSlot | null = null;
  /** Append an arbitrary three.js geometry with the current material. */
  geo(g: THREE.BufferGeometry, t?: THREE.Matrix4) {
    const gg = g.index ? g.toNonIndexed() : g; if (!gg.attributes.normal) gg.computeVertexNormals();
    if (t) this.pushM(t);
    const P = gg.attributes.position, N = gg.attributes.normal;
    for (let i = 0; i < P.count; i++) {
      const x = P.getX(i), y = P.getY(i), z = P.getZ(i), nx = N.getX(i), ny = N.getY(i), nz = N.getZ(i);
      const [tt, bt] = this.basis([nx, ny, nz]);
      this.vert(x, y, z, nx, ny, nz, x * tt[0] + y * tt[1] + z * tt[2], x * bt[0] + y * bt[1] + z * bt[2]);
    }
    if (t) this.pop();
    return this;
  }

  /** Texture layers referenced by this geometry. */
  usedLayers(out: Set<number>) { const a = this.buf.a; for (let i = 11; i < this.buf.n; i += STRIDE) out.add(Math.floor(a[i] / 64)); }

  /** Bake ambient occlusion into vertex colors by voxelizing the mesh and marching short rays. */
  bakeAO(radius = 6, strength = 0.75) {
    const a = this.buf.a, n = this.buf.n / STRIDE; if (!n) return;
    let x0 = 1e9, y0 = 1e9, z0 = 1e9, x1 = -1e9, y1 = -1e9, z1 = -1e9;
    for (let i = 0; i < n; i++) { const o = i * STRIDE; x0 = Math.min(x0, a[o]); x1 = Math.max(x1, a[o]); y0 = Math.min(y0, a[o + 1]); y1 = Math.max(y1, a[o + 1]); z0 = Math.min(z0, a[o + 2]); z1 = Math.max(z1, a[o + 2]); }
    y0 = Math.max(y0, -2);
    const vs = Math.max(radius / 8, Math.cbrt(((x1 - x0) * (y1 - y0) * (z1 - z0)) / 6e6));
    const nx = Math.ceil((x1 - x0) / vs) + 3, ny = Math.ceil((y1 - y0) / vs) + 3, nz = Math.ceil((z1 - z0) / vs) + 3;
    const grid = new Uint8Array(nx * ny * nz);
    const idx = (x: number, y: number, z: number) => { const i = ((x - x0) / vs + 1) | 0, j = ((y - y0) / vs + 1) | 0, k = ((z - z0) / vs + 1) | 0; return i < 0 || j < 0 || k < 0 || i >= nx || j >= ny || k >= nz ? -1 : (j * nz + k) * nx + i; };
    for (let t = 0; t < n; t += 3) {
      const o = t * STRIDE, kind = a[o + 11] % 64; if (kind === M.rail || kind === M.foliage || kind === M.flag || kind === M.sign) continue;
      const ax = a[o], ay = a[o + 1], az = a[o + 2], ux = a[o + 18] - ax, uy = a[o + 19] - ay, uz = a[o + 20] - az, wx = a[o + 36] - ax, wy = a[o + 37] - ay, wz = a[o + 38] - az;
      const m = Math.min(400, Math.ceil(Math.max(Math.hypot(ux, uy, uz), Math.hypot(wx, wy, wz)) / (vs * 0.7)) || 1);
      for (let i = 0; i <= m; i++) for (let j = 0; j <= m - i; j++) { const q = idx(ax + (ux * i + wx * j) / m, ay + (uy * i + wy * j) / m, az + (uz * i + wz * j) / m); if (q >= 0) grid[q] = 1; }
    }
    const D = 14, dirs: number[] = [];
    for (let i = 0; i < D; i++) { const y = 1 - (2 * (i + 0.5)) / D, r = Math.sqrt(1 - y * y), th = i * 2.39996; dirs.push(Math.cos(th) * r, y, Math.sin(th) * r); }
    const cache = new Map<number, number>(), steps = 6;
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE, kind = a[o + 11] % 64; if (kind === M.lamp || kind === M.led || kind === M.beacon) continue;
      const Nx = a[o + 3], Ny = a[o + 4], Nz = a[o + 5];
      const px = a[o] + Nx * vs * 1.6, py = a[o + 1] + Ny * vs * 1.6, pz = a[o + 2] + Nz * vs * 1.6;
      const key = idx(px, py, pz) * 8 + (Nx > 0.3 ? 1 : Nx < -0.3 ? 2 : 0) + (Ny > 0.5 ? 3 : Ny < -0.5 ? 6 : 0) + (Nz > 0.3 ? 0.25 : Nz < -0.3 ? 0.5 : 0);
      let occ = cache.get(key);
      if (occ === undefined) {
        let sum = 0, wsum = 0;
        for (let d = 0; d < D; d++) {
          const dx = dirs[d * 3], dy = dirs[d * 3 + 1], dz = dirs[d * 3 + 2], w = dx * Nx + dy * Ny + dz * Nz; if (w < 0.15) continue;
          wsum += w; let dist = vs;
          for (let s = 0; s < steps; s++) {
            const qy = py + dy * dist; let hit = qy < 0;
            if (!hit) { const q = idx(px + dx * dist, qy, pz + dz * dist); hit = q >= 0 && grid[q] === 1; }
            if (hit) { sum += w * (1 - s / steps); break; }
            dist += (radius / steps) * (0.5 + s * 0.25);
          }
        }
        occ = wsum ? sum / wsum : 0; cache.set(key, occ);
      }
      const f = 1 - strength * Math.min(1, occ * 1.3);
      a[o + 6] *= f; a[o + 7] *= f; a[o + 8] *= f;
    }
  }

  /** `remap` maps texture layer ids to slots in the loaded array. */
  build(remap?: Map<number, number>): THREE.BufferGeometry {
    const a = this.buf.a, n = this.buf.n / STRIDE;
    const pos = new Float32Array(n * 3), nor = new Int16Array(n * 3), col = new Uint16Array(n * 3), uv = new Float32Array(n * 2), mat = new Float32Array(n * 4), cell = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE;
      for (let k = 0; k < 3; k++) { pos[i * 3 + k] = a[o + k]; nor[i * 3 + k] = Math.round(a[o + 3 + k] * 32767); col[i * 3 + k] = Math.round(Math.min(1, Math.max(0, a[o + 6 + k])) * 65535); }
      uv[i * 2] = a[o + 9]; uv[i * 2 + 1] = a[o + 10];
      const m = a[o + 11], L = Math.floor(m / 64);
      mat[i * 4] = (m % 64) + (remap ? remap.get(L) ?? 0 : L) * 64; mat[i * 4 + 1] = a[o + 12]; mat[i * 4 + 2] = a[o + 13]; mat[i * 4 + 3] = a[o + 14];
      cell[i * 3] = a[o + 15]; cell[i * 3 + 1] = a[o + 16]; cell[i * 3 + 2] = a[o + 17];
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.BufferAttribute(nor, 3, true));
    g.setAttribute('color', new THREE.BufferAttribute(col, 3, true)); g.setAttribute('aUv', new THREE.BufferAttribute(uv, 2));
    g.setAttribute('aMat', new THREE.BufferAttribute(mat, 4)); g.setAttribute('aCell', new THREE.BufferAttribute(cell, 3));
    g.computeBoundingSphere(); g.computeBoundingBox();
    this.buf.a = new Float32Array(0); this.buf.n = 0;
    return g;
  }
}
