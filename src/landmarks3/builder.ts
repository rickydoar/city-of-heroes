import * as THREE from 'three';
import type { SurfaceKind } from '@/contracts';

/** Texture-array layers, in the order packed by dev/landmarks3/tools/pack_textures.py. */
export const LAYERS = ['plaster', 'ashlar', 'concrete', 'worn', 'brick', 'siding', 'paint', 'shingle', 'slate', 'clay',
  'metal', 'rust', 'grass', 'paving', 'rubble', 'rock', 'wood', 'tar', 'corrugated', 'rustic'] as const;
export type Layer = typeof LAYERS[number];

export const KIND = {
  solid: 0,    // textured PBR
  window: 1,   // interior-mapped pane, uv 0..1 across the opening
  facade: 2,   // procedural window grid over a wall, uv in metres
  lamp: 3,     // emissive fixture
  shiny: 4,    // bare metal / gilt / gloss paint (aux = metalness)
  glazing: 5,  // greenhouse glazing with mullions, uv in metres
  seats: 6,    // stadium seating rows, uv in metres (v across rows)
  decal: 7,    // atlas decal (clocks, reliefs, scoreboard), uv in atlas space
  foliage: 8,  // dense foliage
  cutout: 9,   // alpha-tested lattice / railing / chain link, uv in metres
  field: 10,   // baseball field, uv in metres from home plate
  cloth: 11,   // wind-animated flag, uv 0..1 (u = 0 at the pole)
} as const;
export type Kind = keyof typeof KIND;

/** Facade styles for KIND.facade. */
export const FACADE = { punched: 0, tall: 1, arched: 2, ribbon: 3, house: 4, arcade: 5, industrial: 6, shop: 7 } as const;
export type FacadeStyle = keyof typeof FACADE;
/** Cutout patterns for KIND.cutout. */
export const CUT = { bars: 0, lattice: 1, mesh: 2, baluster: 3, leaves: 4, spindles: 5, xbrace: 6, grid: 7 } as const;
export type CutStyle = keyof typeof CUT;

export interface Surf {
  tex?: Layer;
  /** sRGB hex. Tint for neutral layers; multiplier (0xffffff = unchanged) for brick, clay, rust, grass. */
  color?: number;
  kind?: Kind;
  /** Night floodlighting 0..1 (or lamp intensity 0..4 for lamps). */
  glow?: number;
  /** Meaning depends on kind: window seed/style, facade style, metalness, cutout style, lamp mode. */
  aux?: number;
  /** Weathering 0..1. */
  wear?: number;
  /** Roughness override 0..1 (0 = from texture). */
  rough?: number;
  /** Texture scale multiplier. */
  scale?: number;
  ao?: number;
}

export type V3 = [number, number, number];
export type P2 = [number, number];

export interface Collider {
  shape: 'box' | 'cyl';
  cx: number; cz: number; hx: number; hz: number; rot: number; // rot = rotation about +Y (three.js convention)
  y0: number; y1: number;
  /** Top slope: top height = y1 + sx*lx + sz*lz (local coords). */
  sx: number; sz: number;
  /** Gable: top drops by `gable` per metre of |lx| (box) or radius (cyl, dome-ish). */
  gable: number;
  chunk: number;
  surface: SurfaceKind;
  walk: boolean;
  solid: boolean;
}

export interface ChunkDef {
  name: string; id: number; hp: number; surface: SurfaceKind; color: number;
  /** Chunks that also fall when this one does. */
  supports: string[];
  indestructible: boolean;
  min: V3; max: V3;
}

export interface LightDef { p: V3; color: number; intensity: number; range: number; chunk: number; glare: number; blink: number }

class Buf<T extends Float32Array | Uint8Array | Int8Array | Uint32Array> {
  a: T; n = 0;
  constructor(private make: (n: number) => T, cap = 4096) { this.a = make(cap); }
  need(k: number) {
    if (this.n + k <= this.a.length) return;
    const b = this.make(Math.max(this.a.length * 2, this.n + k));
    b.set(this.a as never); this.a = b;
  }
  out() { return this.a.slice(0, this.n) as T; }
}

const LAYER_INDEX = Object.fromEntries(LAYERS.map((l, i) => [l, i])) as Record<Layer, number>;
const LAYER_SURFACE: Partial<Record<Layer, SurfaceKind>> = { brick: 'brick', siding: 'wood', paint: 'wood', wood: 'wood', metal: 'metal', rust: 'metal', corrugated: 'metal', grass: 'grass' };

export function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => { s = (s + 0x6d2b79f5) >>> 0; let t = s; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

export const toPts = (flat: number[]): P2[] => { const o: P2[] = []; for (let i = 0; i + 1 < flat.length; i += 2) o.push([flat[i], flat[i + 1]]); if (o.length > 1) { const a = o[0], b = o[o.length - 1]; if (Math.hypot(a[0] - b[0], a[1] - b[1]) < 0.01) o.pop(); } return o; };
export function area(p: P2[]) { let a = 0; for (let i = 0, j = p.length - 1; i < p.length; j = i++) a += p[j][0] * p[i][1] - p[i][0] * p[j][1]; return a / 2; }
export function centroid(p: P2[]): P2 { let x = 0, z = 0; for (const q of p) { x += q[0]; z += q[1]; } return [x / p.length, z / p.length]; }
/** Minimum-area oriented rectangle. rot is three.js rotation.y; w along local x, d along local z. */
export function obb(p: P2[]) {
  let best = { cx: 0, cz: 0, w: 0, d: 0, rot: 0, a: Infinity };
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]); if (len < 0.5) continue;
    const ux = (b[0] - a[0]) / len, uz = (b[1] - a[1]) / len;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const q of p) { const u = q[0] * ux + q[1] * uz, v = -q[0] * uz + q[1] * ux; x0 = Math.min(x0, u); x1 = Math.max(x1, u); z0 = Math.min(z0, v); z1 = Math.max(z1, v); }
    const ar = (x1 - x0) * (z1 - z0);
    if (ar < best.a - 1e-6) {
      const mu = (x0 + x1) / 2, mv = (z0 + z1) / 2;
      let rot = -Math.atan2(uz, ux), w = x1 - x0, d = z1 - z0;
      while (rot > Math.PI / 4) { rot -= Math.PI / 2; [w, d] = [d, w]; }
      while (rot <= -Math.PI / 4) { rot += Math.PI / 2; [w, d] = [d, w]; }
      best = { cx: mu * ux - mv * uz, cz: mu * uz + mv * ux, w, d, rot, a: ar };
    }
  }
  return best;
}
export function simplify(p: P2[], eps = 0.4): P2[] {
  const o = p.slice();
  let changed = true;
  while (changed && o.length > 3) {
    changed = false;
    for (let i = 0; i < o.length && o.length > 3; i++) {
      const a = o[(i + o.length - 1) % o.length], b = o[i], c = o[(i + 1) % o.length];
      const dx = c[0] - a[0], dz = c[1] - a[1], l = Math.hypot(dx, dz) || 1;
      if (Math.abs((b[0] - a[0]) * dz - (b[1] - a[1]) * dx) / l < eps) { o.splice(i, 1); changed = true; }
    }
  }
  return o;
}
/** Offset a polygon outward by d. */
export function offsetPoly(p: P2[], d: number): P2[] {
  const s = area(p) > 0 ? 1 : -1, n = p.length;
  return p.map((b, i) => {
    const a = p[(i + n - 1) % n], c = p[(i + 1) % n];
    let e1x = b[0] - a[0], e1z = b[1] - a[1], e2x = c[0] - b[0], e2z = c[1] - b[1];
    const l1 = Math.hypot(e1x, e1z) || 1, l2 = Math.hypot(e2x, e2z) || 1;
    e1x /= l1; e1z /= l1; e2x /= l2; e2z /= l2;
    const n1x = e1z * s, n1z = -e1x * s, n2x = e2z * s, n2z = -e2x * s;
    let mx = n1x + n2x, mz = n1z + n2z; const ml = Math.hypot(mx, mz) || 1; mx /= ml; mz /= ml;
    const k = d / Math.max(0.4, mx * n1x + mz * n1z);
    return [b[0] + mx * k, b[1] + mz * k] as P2;
  });
}
export function inPoly(p: P2[], x: number, z: number) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++) {
    if ((p[i][1] > z) !== (p[j][1] > z) && x < (p[j][0] - p[i][0]) * (z - p[i][1]) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  }
  return c;
}

const _v = new THREE.Vector3(), _n = new THREE.Vector3(), _nm = new THREE.Matrix3();
const b8 = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

/**
 * Geometry + collision builder for one landmark at one LOD.
 * Coordinates are metres relative to the landmark anchor; y = 0 is the anchor's ground height.
 */
export class Builder {
  readonly pos = new Buf((n) => new Float32Array(n), 1 << 16);
  readonly nor = new Buf((n) => new Int8Array(n), 1 << 16);
  readonly uv = new Buf((n) => new Float32Array(n), 1 << 16);
  readonly col = new Buf((n) => new Uint8Array(n), 1 << 16);
  readonly srf = new Buf((n) => new Uint8Array(n), 1 << 16);
  readonly msc = new Buf((n) => new Uint8Array(n), 1 << 16);
  readonly idx = new Buf((n) => new Uint32Array(n), 1 << 16);
  count = 0;
  colliders: Collider[] = [];
  chunks: ChunkDef[] = [];
  lights: LightDef[] = [];
  rand = rng(1234);
  m = new THREE.Matrix4();
  private stack: THREE.Matrix4[] = [];
  private ident = true;
  private s = { layer: 0, kind: 0, glow: 0, aux: 0, wear: 90, rough: 0, r: 200, g: 200, b: 200, ao: 255, scale: 1 };
  private sStack: (typeof this.s)[] = [];
  private chunkId = 0;
  /** Default weathering for surfaces that don't set one. */
  wear = 0.35;
  /** Default night floodlight for surfaces that don't set glow. */
  glow = 0;
  /** Floodlight colour index 0 warm, 1 white, 2 cool, 3 amber. */
  glowTint = 0;
  /** Ground-contact darkening: height in metres over which walls darken toward `aoBase`. */
  aoBase = 0; aoRange = 0; aoMin = 0.6;

  /** True when the surrounding world has its own building at (x, z). */
  occupied: (x: number, z: number) => boolean = (x, z) => Math.hypot(x, z) > 35;

  constructor(readonly lod: number, readonly ground: (x: number, z: number) => number) {
    this.chunks.push({ name: 'root', id: 0, hp: 1e9, surface: 'concrete', color: 0x888888, supports: [], indestructible: true, min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] });
  }

  get hi() { return this.lod === 0; }
  get mid() { return this.lod <= 1; }
  get lo() { return this.lod >= 2; }
  /** Pick a value per LOD. */
  q<T>(hi: T, mid: T, lo: T): T { return this.lod === 0 ? hi : this.lod === 1 ? mid : lo; }

  // ---------- state ----------
  set(s: Surf) {
    const c = s.color ?? 0xffffff, k = s.kind ?? 'solid';
    const glow = s.glow ?? (k === 'solid' || k === 'shiny' || k === 'facade' ? this.glow : 0);
    this.s = {
      layer: LAYER_INDEX[s.tex ?? 'plaster'], kind: KIND[k],
      glow: b8(k === 'lamp' ? glow * 60 : glow * 255), aux: b8(s.aux ?? 0),
      wear: b8((s.wear ?? this.wear) * 255), rough: b8((s.rough ?? 0) * 255),
      r: (c >> 16) & 255, g: (c >> 8) & 255, b: c & 255, ao: b8((s.ao ?? 1) * 255), scale: s.scale ?? 1,
    };
    return this;
  }
  /** Temporarily change surface properties. */
  with(s: Surf, fn: () => void) { this.sStack.push(this.s); this.set(s); fn(); this.s = this.sStack.pop()!; return this; }
  ao(v: number) { this.s = { ...this.s, ao: b8(v * 255) }; return this; }
  tint(c: number) { this.s = { ...this.s, r: (c >> 16) & 255, g: (c >> 8) & 255, b: c & 255 }; return this; }
  /** Per-vertex wind weight for KIND.cloth. */
  wind(v: number) { this.s = { ...this.s, wear: b8(v * 255) }; return this; }
  aux(v: number) { this.s = { ...this.s, aux: b8(v) }; return this; }

  /** Begin a destructible chunk. hp is in impact-power units (a house ~60, a stone tower ~400). */
  chunk(name: string, o: { hp?: number; surface?: SurfaceKind; color?: number; supports?: string[]; indestructible?: boolean } = {}) {
    let c = this.chunks.find((c) => c.name === name);
    if (!c) {
      c = { name, id: Math.min(255, this.chunks.length), hp: o.hp ?? 150, surface: o.surface ?? 'concrete', color: o.color ?? 0x8a847a, supports: o.supports ?? [], indestructible: o.indestructible ?? false, min: [1e9, 1e9, 1e9], max: [-1e9, -1e9, -1e9] };
      if (this.chunks.length < 256) this.chunks.push(c);
    }
    this.chunkId = c.id;
    return this;
  }
  get currentChunk() { return this.chunkId; }

  // ---------- transforms ----------
  private sync() { _nm.getNormalMatrix(this.m); this.ident = false; }
  push() { this.stack.push(this.m.clone()); return this; }
  pop() { this.m = this.stack.pop()!; this.sync(); return this; }
  move(x: number, y: number, z: number, rotY = 0) { this.m.multiply(new THREE.Matrix4().makeRotationY(rotY).setPosition(x, y, z)); this.sync(); return this; }
  rotX(a: number) { this.m.multiply(new THREE.Matrix4().makeRotationX(a)); this.sync(); return this; }
  rotY(a: number) { this.m.multiply(new THREE.Matrix4().makeRotationY(a)); this.sync(); return this; }
  rotZ(a: number) { this.m.multiply(new THREE.Matrix4().makeRotationZ(a)); this.sync(); return this; }
  scale(x: number, y = x, z = x) { this.m.multiply(new THREE.Matrix4().makeScale(x, y, z)); this.sync(); return this; }
  /** Run fn in a frame at (x,y,z) rotated by rotY. In that frame, +Z is "outward/front" and +X is to the viewer's right. */
  at(x: number, y: number, z: number, rotY: number, fn: () => void) { this.push(); this.move(x, y, z, rotY); fn(); this.pop(); return this; }
  /** Frame on the edge a->b: origin at a, +X along the edge, +Z to the right-hand outward side for CCW-in-xz? Use `edge` via walls(). */
  edge(a: P2, b: P2, y: number, fn: (len: number) => void) {
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz);
    if (len < 1e-4) return this;
    // local +X = (dx,dz); local +Z = (-dz, dx)
    return this.at(a[0], y, a[1], Math.atan2(-dz, dx), () => fn(len));
  }
  /** Calls fn for each edge of a polygon in an edge frame where +Z points outward. */
  walls(p: P2[], y: number, fn: (len: number, i: number, a: P2, b: P2) => void) {
    const q = area(p) > 0 ? p.slice().reverse() : p;
    for (let i = 0; i < q.length; i++) { const a = q[i], b = q[(i + 1) % q.length]; this.edge(a, b, y, (l) => fn(l, i, a, b)); }
    return this;
  }
  toWorld(x: number, y: number, z: number): V3 { _v.set(x, y, z).applyMatrix4(this.m); return [_v.x, _v.y, _v.z]; }
  /** Ground height under a point given in the current frame, expressed in the current frame's y. */
  groundAt(x: number, z: number) { const w = this.toWorld(x, 0, z); return this.ground(w[0], w[2]) - w[1]; }
  /** Min/max/mean ground under a rectangle in the current frame. */
  groundRange(cx: number, cz: number, w: number, d: number) {
    let min = Infinity, max = -Infinity, sum = 0, n = 0;
    const k = 5;
    for (let i = 0; i < k; i++) for (let j = 0; j < k; j++) {
      const g = this.groundAt(cx + (i / (k - 1) - 0.5) * w, cz + (j / (k - 1) - 0.5) * d);
      min = Math.min(min, g); max = Math.max(max, g); sum += g; n++;
    }
    return { min, max, mean: sum / n };
  }
  groundRangePoly(p: P2[]) {
    let min = Infinity, max = -Infinity, sum = 0;
    const pts = [...p, centroid(p)];
    for (const q of pts) { const g = this.groundAt(q[0], q[1]); min = Math.min(min, g); max = Math.max(max, g); sum += g; }
    return { min, max, mean: sum / pts.length };
  }

  // ---------- raw ----------
  vert(x: number, y: number, z: number, nx: number, ny: number, nz: number, u: number, v: number, ao = 1) {
    if (!this.ident) { _v.set(x, y, z).applyMatrix4(this.m); _n.set(nx, ny, nz).applyMatrix3(_nm).normalize(); x = _v.x; y = _v.y; z = _v.z; nx = _n.x; ny = _n.y; nz = _n.z; }
    const P = this.pos, N = this.nor, U = this.uv, C = this.col, S = this.srf, M = this.msc, s = this.s;
    P.need(3); N.need(4); U.need(2); C.need(4); S.need(4); M.need(4);
    P.a[P.n++] = x; P.a[P.n++] = y; P.a[P.n++] = z;
    N.a[N.n++] = nx * 127; N.a[N.n++] = ny * 127; N.a[N.n++] = nz * 127; N.a[N.n++] = 0;
    const sc = s.kind === 0 || s.kind === 4 ? 1 / s.scale : 1;
    U.a[U.n++] = u * sc; U.a[U.n++] = v * sc;
    let o = s.ao * ao;
    if (this.aoRange > 0) { const t = Math.max(0, Math.min(1, (y - this.aoBase) / this.aoRange)); o *= this.aoMin + (1 - this.aoMin) * t; }
    C.a[C.n++] = s.r; C.a[C.n++] = s.g; C.a[C.n++] = s.b; C.a[C.n++] = o;
    S.a[S.n++] = s.layer; S.a[S.n++] = s.kind; S.a[S.n++] = s.glow; S.a[S.n++] = s.aux;
    M.a[M.n++] = this.chunkId; M.a[M.n++] = s.wear; M.a[M.n++] = s.rough; M.a[M.n++] = this.glowTint;
    const ch = this.chunks[this.chunkId];
    if (x < ch.min[0]) ch.min[0] = x; if (y < ch.min[1]) ch.min[1] = y; if (z < ch.min[2]) ch.min[2] = z;
    if (x > ch.max[0]) ch.max[0] = x; if (y > ch.max[1]) ch.max[1] = y; if (z > ch.max[2]) ch.max[2] = z;
    return this.count++;
  }
  tri(a: number, b: number, c: number) { const I = this.idx; I.need(3); I.a[I.n++] = a; I.a[I.n++] = b; I.a[I.n++] = c; }
  quadI(a: number, b: number, c: number, d: number) { this.tri(a, b, c); this.tri(a, c, d); }

  /** Auto UVs in metres: u horizontal along the face, v up the face. */
  private autoUV(p: V3, n: V3): P2 {
    if (Math.abs(n[1]) > 0.95) return [p[0], -p[2]];
    const l = Math.hypot(n[0], n[2]) || 1;
    const tx = n[2] / l, tz = -n[0] / l;
    // bitangent = n x t
    const bx = n[1] * tz, by = n[2] * tx - n[0] * tz, bz = -n[1] * tx;
    return [p[0] * tx + p[2] * tz, p[0] * bx + p[1] * by + p[2] * bz];
  }
  /** Flat quad, counter-clockwise seen from the front. */
  quad(a: V3, b: V3, c: V3, d: V3, uvs?: P2[], aos?: number[]) {
    const n = faceN(a, b, c, d);
    const pts = [a, b, c, d];
    const i0 = this.count;
    for (let i = 0; i < 4; i++) { const t = uvs ? uvs[i] : this.autoUV(pts[i], n); this.vert(pts[i][0], pts[i][1], pts[i][2], n[0], n[1], n[2], t[0], t[1], aos ? aos[i] : 1); }
    this.quadI(i0, i0 + 1, i0 + 2, i0 + 3);
    if (this.s.kind === KIND.cutout) {
      for (let i = 0; i < 4; i++) { const t = uvs ? uvs[i] : this.autoUV(pts[i], n); this.vert(pts[i][0], pts[i][1], pts[i][2], -n[0], -n[1], -n[2], t[0], t[1], aos ? aos[i] : 1); }
      this.quadI(i0 + 5, i0 + 4, i0 + 7, i0 + 6);
    }
    return this;
  }
  face(a: V3, b: V3, c: V3, uvs?: P2[]) {
    const n = faceN(a, b, c);
    const pts = [a, b, c], i0 = this.count;
    for (let i = 0; i < 3; i++) { const t = uvs ? uvs[i] : this.autoUV(pts[i], n); this.vert(pts[i][0], pts[i][1], pts[i][2], n[0], n[1], n[2], t[0], t[1]); }
    this.tri(i0, i0 + 1, i0 + 2);
    return this;
  }
  /** Vertical rectangle in the XY plane at z, facing +Z. uvs default to metres; pass unit=true for 0..1. */
  panel(x0: number, y0: number, x1: number, y1: number, z = 0, uvs?: P2[] | 'unit') {
    const t: P2[] | undefined = uvs === 'unit' ? [[0, 0], [1, 0], [1, 1], [0, 1]] : uvs;
    return this.quad([x0, y0, z], [x1, y0, z], [x1, y1, z], [x0, y1, z], t);
  }
  /** Horizontal rectangle facing up. */
  floor(x0: number, z0: number, x1: number, z1: number, y: number) { return this.quad([x0, y, z1], [x1, y, z1], [x1, y, z0], [x0, y, z0]); }

  // ---------- primitives ----------
  /** Box centred at (x,z), base at y. skip: string of faces to omit: 'b' bottom,'t' top,'f' +z,'k' -z,'l' -x,'r' +x. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, skip = 'b') {
    return this.aabb(x - w / 2, y, z - d / 2, x + w / 2, y + h, z + d / 2, skip);
  }
  aabb(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number, skip = 'b') {
    const has = (c: string) => skip.indexOf(c) < 0;
    const fac = this.s.kind === KIND.facade || this.s.kind === KIND.cutout || this.s.kind === KIND.glazing || this.s.kind === KIND.seats;
    const uvq = (w: number, h: number): P2[] | undefined => fac ? [[0, 0], [w, 0], [w, h], [0, h]] : undefined;
    const w = x1 - x0, h = y1 - y0, d = z1 - z0;
    if (has('f')) this.quad([x0, y0, z1], [x1, y0, z1], [x1, y1, z1], [x0, y1, z1], uvq(w, h));
    if (has('k')) this.quad([x1, y0, z0], [x0, y0, z0], [x0, y1, z0], [x1, y1, z0], uvq(w, h));
    if (has('r')) this.quad([x1, y0, z1], [x1, y0, z0], [x1, y1, z0], [x1, y1, z1], uvq(d, h));
    if (has('l')) this.quad([x0, y0, z0], [x0, y0, z1], [x0, y1, z1], [x0, y1, z0], uvq(d, h));
    if (has('t')) this.quad([x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]);
    if (has('b')) this.quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1]);
    return this;
  }
  /** Chamfered box (vertical edges and top bevelled) at LOD 0, plain box otherwise. */
  cbox(x: number, y: number, z: number, w: number, h: number, d: number, c = 0.04, bottom = false) {
    if (this.lod > 0 || c <= 0) return this.box(x, y, z, w, h, d, bottom ? '' : 'b');
    c = Math.min(c, w / 3, d / 3, h / 3);
    const hx = w / 2, hz = d / 2;
    const ring = (i: number): P2[] => [[x - hx + c, z + hz - i], [x + hx - c, z + hz - i], [x + hx - i, z + hz - c], [x + hx - i, z - hz + c], [x + hx - c, z - hz + i], [x - hx + c, z - hz + i], [x - hx + i, z - hz + c], [x - hx + i, z + hz - c]];
    const r0 = ring(0), r1 = ring(c);
    const yb = bottom ? y + c : y, yt = y + h - c;
    for (let i = 0; i < 8; i++) {
      const j = (i + 1) % 8;
      this.quad([r0[i][0], yb, r0[i][1]], [r0[j][0], yb, r0[j][1]], [r0[j][0], yt, r0[j][1]], [r0[i][0], yt, r0[i][1]]);
      this.quad([r0[i][0], yt, r0[i][1]], [r0[j][0], yt, r0[j][1]], [r1[j][0], y + h, r1[j][1]], [r1[i][0], y + h, r1[i][1]]);
      if (bottom) this.quad([r1[i][0], y, r1[i][1]], [r1[j][0], y, r1[j][1]], [r0[j][0], yb, r0[j][1]], [r0[i][0], yb, r0[i][1]]);
    }
    this.cap(r1, y + h, true);
    if (bottom) this.cap(r1, y, false);
    return this;
  }
  /** Frustum box: bottom w x d at y, top w2 x d2 at y+h, optional top offset. */
  taper(x: number, y: number, z: number, w: number, d: number, w2: number, d2: number, h: number, ox = 0, oz = 0, top = true) {
    const B: V3[] = [[x - w / 2, y, z + d / 2], [x + w / 2, y, z + d / 2], [x + w / 2, y, z - d / 2], [x - w / 2, y, z - d / 2]];
    const T: V3[] = [[x + ox - w2 / 2, y + h, z + oz + d2 / 2], [x + ox + w2 / 2, y + h, z + oz + d2 / 2], [x + ox + w2 / 2, y + h, z + oz - d2 / 2], [x + ox - w2 / 2, y + h, z + oz - d2 / 2]];
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      const flat = Math.hypot(T[i][0] - T[j][0], T[i][2] - T[j][2]) < 1e-4;
      if (flat) this.face(B[i], B[j], T[i]); else this.quad(B[i], B[j], T[j], T[i]);
    }
    if (top && w2 > 1e-3 && d2 > 1e-3) this.quad(T[0], T[1], T[2], T[3]);
    return this;
  }
  /** Beam of square section between two points. */
  beam(a: V3, b: V3, w: number, d = w, caps = false) {
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const len = dir.length(); if (len < 1e-5) return this;
    dir.divideScalar(len);
    const up = Math.abs(dir.y) > 0.95 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    const s = new THREE.Vector3().crossVectors(dir, up).normalize().multiplyScalar(w / 2);
    const t = new THREE.Vector3().crossVectors(s, dir).normalize().multiplyScalar(d / 2);
    const c = (p: V3, i: number, j: number): V3 => [p[0] + s.x * i + t.x * j, p[1] + s.y * i + t.y * j, p[2] + s.z * i + t.z * j];
    const k = [[1, 1], [-1, 1], [-1, -1], [1, -1]];
    for (let i = 0; i < 4; i++) {
      const [i0, j0] = k[i], [i1, j1] = k[(i + 1) % 4];
      const ww = i % 2 ? d : w;
      this.quad(c(a, i1, j1), c(a, i0, j0), c(b, i0, j0), c(b, i1, j1), [[0, 0], [ww, 0], [ww, len], [0, len]]);
    }
    if (caps) { this.quad(c(a, 1, 1), c(a, -1, 1), c(a, -1, -1), c(a, 1, -1)); this.quad(c(b, 1, -1), c(b, -1, -1), c(b, -1, 1), c(b, 1, 1)); }
    return this;
  }
  /** Round tube between two points. */
  tube(a: V3, b: V3, r: number, seg = 8, r2 = r, caps = false) {
    const dir = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]); const len = dir.length(); if (len < 1e-5) return this;
    dir.divideScalar(len);
    const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
    this.push(); this.m.multiply(new THREE.Matrix4().compose(new THREE.Vector3(...a), q, new THREE.Vector3(1, 1, 1))); this.sync();
    this.cyl(0, 0, 0, r, len, seg, r2, caps, caps);
    return this.pop();
  }
  /** Cylinder / cone with smooth sides. */
  cyl(x: number, y: number, z: number, r: number, h: number, seg = 12, r2 = r, top = true, bottom = false, rot = 0) {
    return this.lathe(x, y, z, [[r, 0], [r2, h]], seg, { top, bottom, rot });
  }
  /**
   * Surface of revolution. prof = [[radius, y], ...] bottom to top. Smooth around, hard between profile segments unless smooth.
   * flutes: number of flutes with depth. arc: [a0, a1] radians (angle 0 = +X, increasing toward -Z).
   */
  lathe(x: number, y: number, z: number, prof: P2[], seg = 16, o: { top?: boolean; bottom?: boolean; rot?: number; smooth?: boolean; flat?: boolean; flutes?: number; depth?: number; arc?: P2; inside?: boolean; sz?: number; unit?: boolean } = {}) {
    const rot = o.rot ?? 0, a0 = (o.arc?.[0] ?? 0) + rot, a1 = (o.arc?.[1] ?? Math.PI * 2) + rot;
    const sz = o.sz ?? 1, flip = o.inside ? -1 : 1;
    const n = o.flutes ? o.flutes * 4 : seg;
    const rmax = Math.max(...prof.map((p) => p[0]));
    const circ = (a1 - a0) * rmax;
    const vacc = [0];
    for (let i = 1; i < prof.length; i++) vacc.push(vacc[i - 1] + Math.hypot(prof[i][0] - prof[i - 1][0], prof[i][1] - prof[i - 1][1]));
    const segN = (i: number): P2 => { const dr = prof[i + 1][0] - prof[i][0], dy = prof[i + 1][1] - prof[i][1], l = Math.hypot(dr, dy) || 1; return [dy / l, -dr / l]; };
    const vN = (i: number): P2 => {
      const a = i > 0 ? segN(i - 1) : segN(i), b = i < prof.length - 1 ? segN(i) : a;
      const nx = a[0] + b[0], ny = a[1] + b[1], l = Math.hypot(nx, ny) || 1; return [nx / l, ny / l];
    };
    const ring = (i: number, nn: P2) => {
      const i0 = this.count;
      for (let k = 0; k <= n; k++) {
        const t = k / n, a = a0 + (a1 - a0) * t;
        let r = prof[i][0], tw = 0;
        if (o.flutes) { const f = k % 4; const dep = (o.depth ?? 0.06) * r; if (f === 2) r -= dep; else if (f === 1) { r -= dep * 0.5; tw = 0.5; } else if (f === 3) { r -= dep * 0.5; tw = -0.5; } }
        const ca = Math.cos(a), sa = -Math.sin(a);
        const na = a + tw;
        const u = o.unit ? t : t * circ, v = o.unit ? vacc[i] / (vacc[vacc.length - 1] || 1) : vacc[i];
        this.vert(x + ca * r, y + prof[i][1], z + sa * r * sz, Math.cos(na) * nn[0] * flip, nn[1] * flip, -Math.sin(na) * nn[0] * flip, u, v);
      }
      return i0;
    };
    const strip = (p: number, q: number) => { for (let k = 0; k < n; k++) { if (flip > 0) this.quadI(p + k, p + k + 1, q + k + 1, q + k); else this.quadI(p + k + 1, p + k, q + k, q + k + 1); } };
    if (o.flat) {
      for (let i = 0; i < prof.length - 1; i++) for (let k = 0; k < n; k++) {
        const A = a0 + (a1 - a0) * k / n, B = a0 + (a1 - a0) * (k + 1) / n;
        const P = (a: number, j: number): V3 => [x + Math.cos(a) * prof[j][0], y + prof[j][1], z - Math.sin(a) * prof[j][0] * sz];
        if (flip > 0) this.quad(P(A, i), P(B, i), P(B, i + 1), P(A, i + 1)); else this.quad(P(B, i), P(A, i), P(A, i + 1), P(B, i + 1));
      }
    } else if (o.smooth) {
      let prev = ring(0, vN(0));
      for (let i = 1; i < prof.length; i++) { const cur = ring(i, vN(i)); strip(prev, cur); prev = cur; }
    } else {
      for (let i = 0; i < prof.length - 1; i++) { const nn = segN(i); strip(ring(i, nn), ring(i + 1, nn)); }
    }
    const disc = (i: number, up: boolean) => {
      const r = prof[i][0]; if (r < 1e-4) return;
      const c = this.vert(x, y + prof[i][1], z, 0, up ? 1 : -1, 0, 0, 0);
      const i0 = this.count;
      for (let k = 0; k <= n; k++) { const a = a0 + (a1 - a0) * k / n; const px = Math.cos(a) * r, pz = -Math.sin(a) * r * sz; this.vert(x + px, y + prof[i][1], z + pz, 0, up ? 1 : -1, 0, px, -pz); }
      for (let k = 0; k < n; k++) { if (up) this.tri(c, i0 + k, i0 + k + 1); else this.tri(c, i0 + k + 1, i0 + k); }
    };
    if (o.top) disc(prof.length - 1, true);
    if (o.bottom) disc(0, false);
    return this;
  }
  dome(x: number, y: number, z: number, r: number, h: number, seg = 24, rings = 8, o: { inside?: boolean; flat?: boolean; rot?: number; cut?: number } = {}) {
    const prof: P2[] = [];
    const end = o.cut ?? 1;
    for (let i = 0; i <= rings; i++) { const a = (i / rings) * end * Math.PI / 2; prof.push([Math.max(0.001, r * Math.cos(a)), h * Math.sin(a)]); }
    return this.lathe(x, y, z, prof, seg, { smooth: true, ...o });
  }
  sphere(x: number, y: number, z: number, r: number, seg = 10, sy = 1) {
    const prof: P2[] = [], rings = Math.max(4, seg >> 1);
    for (let i = 0; i <= rings; i++) { const a = -Math.PI / 2 + Math.PI * i / rings; prof.push([Math.max(0.001, r * Math.cos(a)), r * sy * Math.sin(a)]); }
    return this.lathe(x, y, z, prof, seg, { smooth: true });
  }

  /** Horizontal polygon cap. */
  cap(p: P2[], y: number, up = true, holes: P2[][] = []) {
    const contour = p.map((q) => new THREE.Vector2(q[0], q[1]));
    const hs = holes.map((h) => h.map((q) => new THREE.Vector2(q[0], q[1])));
    const tris = THREE.ShapeUtils.triangulateShape(contour, hs);
    const all = contour.concat(...hs);
    const i0 = this.count;
    for (const q of all) this.vert(q.x, y, q.y, 0, up ? 1 : -1, 0, q.x, -q.y);
    for (const t of tris) {
      const a = all[t[0]], b = all[t[1]], c = all[t[2]];
      const cr = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x); // >0 faces down
      if ((cr < 0) === up) this.tri(i0 + t[0], i0 + t[1], i0 + t[2]); else this.tri(i0 + t[0], i0 + t[2], i0 + t[1]);
    }
    return this;
  }
  /** Extruded polygon. For facade/cutout/glazing kinds UVs start at 0 per edge. */
  prism(p: P2[], y0: number, y1: number, o: { top?: boolean; bottom?: boolean; holes?: P2[][]; roof?: Surf; bay?: number } = {}) {
    const local = this.s.kind !== KIND.solid && this.s.kind !== KIND.shiny;
    let acc = 0;
    const side = (ring: P2[], inward: boolean) => {
      const q = (area(ring) > 0) !== inward ? ring.slice().reverse() : ring;
      for (let i = 0; i < q.length; i++) {
        const a = q[i], b = q[(i + 1) % q.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
        if (l < 1e-3) continue;
        let u0 = acc, u1 = acc + l, v0 = y0, v1 = y1;
        if (local) {
          u0 = 0; u1 = l; v0 = 0; v1 = y1 - y0;
          if (o.bay) { const nb = Math.max(1, Math.round(l / o.bay)); u1 = l < o.bay * 0.6 ? 0.01 : nb * o.bay; }
        }
        this.quad([a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]], [[u0, v0], [u1, v0], [u1, v1], [u0, v1]]);
        acc += l;
      }
    };
    side(p, false);
    for (const h of o.holes ?? []) side(h, true);
    if (o.top !== false) { if (o.roof) this.with(o.roof, () => this.cap(p, y1, true, o.holes)); else this.cap(p, y1, true, o.holes); }
    if (o.bottom) this.cap(p, y0, false, o.holes);
    return this;
  }
  /** Sweep a moulding profile [[out, y], ...] (bottom to top) around a closed polygon or open path. */
  sweep(path: P2[], y: number, prof: P2[], closed = true) {
    let q = path;
    if (closed && area(q) > 0) q = q.slice().reverse();
    const n = q.length;
    // outward normal for edge a->b is (-dz, dx)
    const en = (i: number): P2 => { const a = q[i % n], b = q[(i + 1) % n]; const dx = b[0] - a[0], dz = b[1] - a[1], l = Math.hypot(dx, dz) || 1; return [-dz / l, dx / l]; };
    const mit: P2[] = q.map((_, i) => {
      const e0 = closed || i > 0 ? en((i + n - 1) % n) : en(0), e1 = closed || i < n - 1 ? en(i) : en(n - 2);
      let mx = e0[0] + e1[0], mz = e0[1] + e1[1]; const l = Math.hypot(mx, mz) || 1; mx /= l; mz /= l;
      const k = 1 / Math.max(0.5, mx * e1[0] + mz * e1[1]); return [mx * k, mz * k];
    });
    const P = (i: number, j: number): V3 => { const k = i % n; return [q[k][0] + mit[k][0] * prof[j][0], y + prof[j][1], q[k][1] + mit[k][1] * prof[j][0]]; };
    let acc = 0;
    const segs = closed ? n : n - 1;
    for (let i = 0; i < segs; i++) {
      const a = q[i], b = q[(i + 1) % n], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
      let v = 0;
      for (let j = 0; j < prof.length - 1; j++) {
        const dv = Math.hypot(prof[j + 1][0] - prof[j][0], prof[j + 1][1] - prof[j][1]);
        this.quad(P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1), [[acc, v], [acc + l, v], [acc + l, v + dv], [acc, v + dv]]);
        v += dv;
      }
      acc += l;
    }
    return this;
  }
  /** Extrude a 2D shape in the XY plane (facing +Z) from z0 to z1. */
  extrude(shape: P2[], z0: number, z1: number, o: { holes?: P2[][]; back?: boolean; front?: boolean; sides?: boolean } = {}) {
    const contour = shape.map((q) => new THREE.Vector2(q[0], q[1]));
    const hs = (o.holes ?? []).map((h) => h.map((q) => new THREE.Vector2(q[0], q[1])));
    const tris = THREE.ShapeUtils.triangulateShape(contour, hs);
    const all = contour.concat(...hs);
    const capAt = (z: number, f: number) => {
      const i0 = this.count;
      for (const q of all) this.vert(q.x, q.y, z, 0, 0, f, q.x * f, q.y);
      for (const t of tris) {
        const a = all[t[0]], b = all[t[1]], c = all[t[2]];
        const cr = (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
        if ((cr > 0) === (f > 0)) this.tri(i0 + t[0], i0 + t[1], i0 + t[2]); else this.tri(i0 + t[0], i0 + t[2], i0 + t[1]);
      }
    };
    if (o.front !== false) capAt(z1, 1);
    if (o.back) capAt(z0, -1);
    if (o.sides !== false && z1 !== z0) {
      const side = (r: P2[], hole: boolean) => {
        const q = (area(r) < 0) !== hole ? r.slice().reverse() : r;
        let acc = 0;
        for (let i = 0; i < q.length; i++) {
          const a = q[i], b = q[(i + 1) % q.length], l = Math.hypot(b[0] - a[0], b[1] - a[1]);
          this.quad([a[0], a[1], z0], [b[0], b[1], z0], [b[0], b[1], z1], [a[0], a[1], z1], [[acc, z0], [acc + l, z0], [acc + l, z1], [acc, z1]]);
          acc += l;
        }
      };
      side(shape, false);
      for (const h of o.holes ?? []) side(h, true);
    }
    return this;
  }
  /** Parametric grid surface f(u,v)->point over [0,1]^2. Front face where u x v points. */
  grid(nu: number, nv: number, f: (u: number, v: number) => V3, o: { su?: number; sv?: number; flip?: boolean; ao?: (u: number, v: number) => number } = {}) {
    const i0 = this.count, e = 1e-3;
    const su = o.su ?? 1, sv = o.sv ?? 1, fl = o.flip ? -1 : 1;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const u = i / nu, v = j / nv, p = f(u, v);
      const pu = f(Math.min(1, u + e), v), mu = f(Math.max(0, u - e), v), pv = f(u, Math.min(1, v + e)), mv = f(u, Math.max(0, v - e));
      const ax = pu[0] - mu[0], ay = pu[1] - mu[1], az = pu[2] - mu[2], bx = pv[0] - mv[0], by = pv[1] - mv[1], bz = pv[2] - mv[2];
      let nx = ay * bz - az * by, ny = az * bx - ax * bz, nz = ax * by - ay * bx; const l = Math.hypot(nx, ny, nz) || 1;
      this.vert(p[0], p[1], p[2], nx / l * fl, ny / l * fl, nz / l * fl, u * su, v * sv, o.ao ? o.ao(u, v) : 1);
    }
    for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
      const a = i0 + j * (nu + 1) + i, b = a + 1, c = a + nu + 2, d = a + nu + 1;
      if (fl > 0) this.quadI(a, b, c, d); else this.quadI(b, a, d, c);
    }
    return this;
  }
  /** Append a THREE.BufferGeometry (e.g. a scanned prop), keeping or replacing UVs. */
  geometry(g: THREE.BufferGeometry, m?: THREE.Matrix4, keepUV = false) {
    const P = g.attributes.position, N = g.attributes.normal, U = g.attributes.uv;
    if (m) { this.push(); this.m.multiply(m); this.sync(); }
    const i0 = this.count;
    for (let i = 0; i < P.count; i++) {
      const p: V3 = [P.getX(i), P.getY(i), P.getZ(i)], n: V3 = [N.getX(i), N.getY(i), N.getZ(i)];
      const t: P2 = keepUV && U ? [U.getX(i), U.getY(i)] : [p[0] + p[2] * 0.7, p[1] + p[2] * 0.3];
      this.vert(p[0], p[1], p[2], n[0], n[1], n[2], t[0], t[1]);
    }
    if (g.index) for (let i = 0; i < g.index.count; i += 3) this.tri(i0 + g.index.getX(i), i0 + g.index.getX(i + 1), i0 + g.index.getX(i + 2));
    else for (let i = 0; i < P.count; i += 3) this.tri(i0 + i, i0 + i + 1, i0 + i + 2);
    if (m) this.pop();
    return this;
  }

  // ---------- collision & lights ----------
  private frameRot() { const e = this.m.elements; return Math.atan2(-e[2], e[0]); }
  private frameScale() { const e = this.m.elements; return Math.hypot(e[0], e[1], e[2]); }
  /** Solid box collider centred (x,z) from y0 to y1 in the current frame. */
  solid(x: number, z: number, w: number, d: number, y0: number, y1: number, o: Partial<Pick<Collider, 'sx' | 'sz' | 'gable' | 'surface' | 'walk' | 'solid' | 'rot' | 'shape'>> = {}) {
    if (this.lod !== this.collideLod) return this;
    const c = this.toWorld(x, 0, z), s = this.frameScale();
    const ch = this.chunks[this.chunkId];
    this.colliders.push({
      shape: o.shape ?? 'box', cx: c[0], cz: c[2], hx: w / 2 * s, hz: d / 2 * s, rot: this.frameRot() + (o.rot ?? 0),
      y0: c[1] + y0, y1: c[1] + y1, sx: o.sx ?? 0, sz: o.sz ?? 0, gable: o.gable ?? 0, chunk: this.chunkId,
      surface: o.surface ?? (ch.id ? ch.surface : LAYER_SURFACE[LAYERS[this.s.layer]] ?? 'concrete'), walk: o.walk ?? true, solid: o.solid ?? true,
    });
    return this;
  }
  collideLod = 2;
  solidCyl(x: number, z: number, r: number, y0: number, y1: number, o: Parameters<Builder['solid']>[6] = {}) { return this.solid(x, z, r * 2, r * 2, y0, y1, { ...o, shape: 'cyl' }); }
  /** Approximate a polygon footprint with colliders: one OBB if boxy, else wall segments plus interior strips. */
  solidPoly(p: P2[], y0: number, y1: number, o: Parameters<Builder['solid']>[6] = {}) {
    if (this.lod !== this.collideLod) return this;
    const r = obb(p);
    if (Math.abs(area(p)) > 0.85 * r.a) return this.solid(r.cx, r.cz, r.w, r.d, y0, y1, { ...o, rot: r.rot });
    const cs = Math.cos(r.rot), sn = Math.sin(r.rot);
    const loc: P2[] = p.map((q) => { const dx = q[0] - r.cx, dz = q[1] - r.cz; return [dx * cs - dz * sn, dx * sn + dz * cs]; });
    const strips = Math.max(2, Math.min(24, Math.round(r.d / 4)));
    const sh = r.d / strips;
    for (let i = 0; i < strips; i++) {
      const z = -r.d / 2 + (i + 0.5) * sh, xs: number[] = [];
      for (let a = 0, b = loc.length - 1; a < loc.length; b = a++) {
        const A = loc[a], B = loc[b];
        if ((A[1] > z) !== (B[1] > z)) xs.push(A[0] + (z - A[1]) / (B[1] - A[1]) * (B[0] - A[0]));
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        const mx = (xs[k] + xs[k + 1]) / 2;
        this.solid(r.cx + mx * cs + z * sn, r.cz - mx * sn + z * cs, xs[k + 1] - xs[k], sh, y0, y1, { ...o, rot: r.rot });
      }
    }
    return this;
  }
  /** Night light: a pooled real light when near (intensity>0) and a glare sprite (glare = size in metres). */
  light(x: number, y: number, z: number, color = 0xffc890, o: { intensity?: number; range?: number; glare?: number; blink?: number } = {}) {
    if (this.lod !== this.collideLod) return this;
    this.lights.push({ p: this.toWorld(x, y, z), color, intensity: o.intensity ?? 0, range: o.range ?? 30, chunk: this.chunkId, glare: o.glare ?? 1.5, blink: o.blink ?? 0 });
    return this;
  }

  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(this.pos.out(), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(this.nor.out(), 4, true));
    g.setAttribute('aUv', new THREE.BufferAttribute(this.uv.out(), 2));
    g.setAttribute('aCol', new THREE.BufferAttribute(this.col.out(), 4, true));
    g.setAttribute('aSrf', new THREE.BufferAttribute(this.srf.out(), 4, false));
    g.setAttribute('aMsc', new THREE.BufferAttribute(this.msc.out(), 4, false));
    g.setIndex(new THREE.BufferAttribute(this.idx.out(), 1));
    g.computeBoundingSphere(); g.computeBoundingBox();
    return g;
  }
}

function faceN(a: V3, b: V3, c: V3, d?: V3): V3 {
  let ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  if (d) { ux = c[0] - a[0]; uy = c[1] - a[1]; uz = c[2] - a[2]; vx = d[0] - b[0]; vy = d[1] - b[1]; vz = d[2] - b[2]; }
  const x = uy * vz - uz * vy, y = uz * vx - ux * vz, z = ux * vy - uy * vx, l = Math.hypot(x, y, z) || 1;
  return [x / l, y / l, z / l];
}

export const rect = (cx: number, cz: number, w: number, d: number): P2[] => [[cx - w / 2, cz + d / 2], [cx + w / 2, cz + d / 2], [cx + w / 2, cz - d / 2], [cx - w / 2, cz - d / 2]];
export const ngon = (cx: number, cz: number, r: number, n: number, rot = 0): P2[] => Array.from({ length: n }, (_, i) => { const a = rot + i / n * Math.PI * 2; return [cx + Math.cos(a) * r, cz - Math.sin(a) * r] as P2; });
/** Arch outline in XY: opening from x0..x1, y0 up to springline ys, semicircular (rise optional). */
export function archPts(x0: number, x1: number, y0: number, ys: number, seg = 10, rise = (x1 - x0) / 2): P2[] {
  const cx = (x0 + x1) / 2, r = (x1 - x0) / 2, p: P2[] = [[x0, y0], [x1, y0]];
  for (let i = 0; i <= seg; i++) { const a = i / seg * Math.PI; p.push([cx + Math.cos(a) * r, ys + Math.sin(a) * rise]); }
  return p;
}
