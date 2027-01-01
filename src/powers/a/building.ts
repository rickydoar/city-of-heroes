import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { BuildingInfo, GameContext, RayHit, Vec3 } from '@/contracts';
import type { Fx } from './fx/fx';
import { surfaceMat, type Surface } from './fx/assets';
import { n3 } from './fx/geo';

type P2 = [number, number];
type Info = BuildingInfo & { minY?: number; gridStart?: number; tiers?: { footprint: P2[]; minY: number; topY: number }[] };
/** Half-space: inside where dot(n, p) <= d. */
interface Plane { x: number; y: number; z: number; d: number }
const sd = (q: Plane, x: number, y: number, z: number) => q.x * x + q.y * y + q.z * z - q.d;
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const rnd = (a: number, b: number) => a + (b - a) * Math.random();

// ---------- geometry clipping ----------
interface Attr { name: string; size: number; off: number; Ctor: new (n: number) => any; norm: boolean; blend: boolean }
class Out {
  v: number[] = []; idx: number[] = []; map = new Map<number, number>();
  constructor(private stride: number) {}
  get n() { return this.v.length / this.stride; }
  push(v: ArrayLike<number>) { for (let i = 0; i < this.stride; i++) this.v.push(v[i]); return this.n - 1; }
  poly(p: number[][]) { if (p.length < 3) return; const a = this.push(p[0]); let b = this.push(p[1]); for (let i = 2; i < p.length; i++) { const c = this.push(p[i]); this.idx.push(a, b, c); b = c; } }
}

/** Split a mesh by a convex region, keeping every vertex attribute. */
function split(g: THREE.BufferGeometry, planes: Plane[]): [THREE.BufferGeometry | null, THREE.BufferGeometry | null] {
  const attrs: Attr[] = []; let stride = 0;
  const names = ['position', ...Object.keys(g.attributes).filter((k) => k !== 'position')];
  for (const name of names) {
    const a = g.attributes[name] as THREE.BufferAttribute, arr = (a as any).isInterleavedBufferAttribute ? (a as any).data.array : a.array;
    // Integer attributes carry per-face ids and must not be blended.
    attrs.push({ name, size: a.itemSize, off: stride, Ctor: arr.constructor, norm: a.normalized, blend: arr instanceof Float32Array || a.normalized });
    stride += a.itemSize;
  }
  const count = g.attributes.position.count, src = new Float32Array(count * stride);
  for (const at of attrs) {
    const a = g.attributes[at.name] as any, arr = a.isInterleavedBufferAttribute ? a.data.array : a.array, st = a.isInterleavedBufferAttribute ? a.data.stride : at.size, o = a.isInterleavedBufferAttribute ? a.offset : 0;
    for (let i = 0; i < count; i++) for (let k = 0; k < at.size; k++) src[i * stride + at.off + k] = arr[i * st + o + k];
  }
  const index = g.index?.array, tris = (index ? index.length : count) / 3;
  const ins = new Out(stride), out = new Out(stride);
  const keep = (o: Out, i: number) => { let j = o.map.get(i); if (j === undefined) { j = o.push(src.subarray(i * stride, i * stride + stride)); o.map.set(i, j); } return j; };
  const vert = (i: number) => Array.from(src.subarray(i * stride, i * stride + stride));
  const lerp = (a: number[], b: number[], t: number) => {
    const r = a.slice();
    for (const at of attrs) if (at.blend) for (let k = at.off; k < at.off + at.size; k++) { const v = a[k] + (b[k] - a[k]) * t; r[k] = at.Ctor === Float32Array ? v : Math.round(v); }
    return r;
  };
  for (let t = 0; t < tris; t++) {
    const i0 = index ? index[t * 3] : t * 3, i1 = index ? index[t * 3 + 1] : t * 3 + 1, i2 = index ? index[t * 3 + 2] : t * 3 + 2;
    let outside = false, whole = true;
    for (const q of planes) {
      const a = sd(q, src[i0 * stride], src[i0 * stride + 1], src[i0 * stride + 2]) > 0, b = sd(q, src[i1 * stride], src[i1 * stride + 1], src[i1 * stride + 2]) > 0, c = sd(q, src[i2 * stride], src[i2 * stride + 1], src[i2 * stride + 2]) > 0;
      if (a && b && c) { outside = true; break; }
      if (a || b || c) whole = false;
    }
    if (outside) { out.idx.push(keep(out, i0), keep(out, i1), keep(out, i2)); continue; }
    if (whole) { ins.idx.push(keep(ins, i0), keep(ins, i1), keep(ins, i2)); continue; }
    let poly = [vert(i0), vert(i1), vert(i2)];
    for (const q of planes) {
      if (poly.length < 3) break;
      const A: number[][] = [], B: number[][] = [];
      for (let i = 0; i < poly.length; i++) {
        const p = poly[i], r = poly[(i + 1) % poly.length], dp = sd(q, p[0], p[1], p[2]), dr = sd(q, r[0], r[1], r[2]);
        (dp <= 0 ? A : B).push(p);
        if ((dp <= 0) !== (dr <= 0)) { const m = lerp(p, r, dp / (dp - dr)); A.push(m); B.push(m); }
      }
      out.poly(B); poly = A;
    }
    ins.poly(poly);
  }
  const build = (o: Out) => {
    if (!o.idx.length) return null;
    const r = new THREE.BufferGeometry(), n = o.n;
    for (const at of attrs) {
      const arr = new at.Ctor(n * at.size);
      for (let i = 0; i < n; i++) for (let k = 0; k < at.size; k++) arr[i * at.size + k] = o.v[i * stride + at.off + k];
      r.setAttribute(at.name, new THREE.BufferAttribute(arr, at.size, at.norm));
    }
    r.setIndex(o.idx); r.computeBoundingSphere(); r.computeBoundingBox();
    return r;
  };
  return [build(ins), build(out)];
}

// ---------- footprints ----------
function area(r: P2[]) { let s = 0; for (let i = 0; i < r.length; i++) { const a = r[i], b = r[(i + 1) % r.length]; s += a[0] * b[1] - b[0] * a[1]; } return Math.abs(s) / 2; }
function inside(r: P2[], x: number, z: number) {
  let c = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) { const a = r[i], b = r[j]; if ((a[1] > z) !== (b[1] > z) && x < ((b[0] - a[0]) * (z - a[1])) / (b[1] - a[1]) + a[0]) c = !c; }
  return c;
}
function clipRing(r: P2[], q: Plane, y: number, keepIn = true): P2[] {
  const o: P2[] = [], s = keepIn ? 1 : -1;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], da = sd(q, a[0], y, a[1]) * s, db = sd(q, b[0], y, b[1]) * s;
    if (da <= 0) o.push(a);
    if ((da <= 0) !== (db <= 0)) { const t = da / (da - db); o.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t]); }
  }
  return o;
}
/** Closest point on a ring's boundary. */
function nearest(r: P2[], x: number, z: number) {
  let best = { d: Infinity, x, z, nx: 0, nz: 1, e: 0, t: 0, len: 1 };
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length], dx = b[0] - a[0], dz = b[1] - a[1], l2 = dx * dx + dz * dz || 1e-9;
    const t = Math.max(0, Math.min(1, ((x - a[0]) * dx + (z - a[1]) * dz) / l2)), px = a[0] + dx * t, pz = a[1] + dz * t, d = Math.hypot(px - x, pz - z);
    if (d < best.d) { const l = Math.sqrt(l2); best = { d, x: px, z: pz, nx: -dz / l, nz: dx / l, e: i, t: t * l, len: l }; }
  }
  return best;
}
const centroid = (r: P2[]): P2 => { let x = 0, z = 0; for (const p of r) { x += p[0]; z += p[1]; } return [x / r.length, z / r.length]; };

/** Solid prism over a footprint, with world-scaled UVs. */
function prism(r: P2[], y0: number, y1: number, inset = 0, shade = 1): THREE.BufferGeometry | null {
  if (r.length < 3 || y1 - y0 < 0.05 || area(r) < 0.5) return null;
  const c = centroid(r);
  const pts = r.map(([x, z]) => { const d = Math.hypot(x - c[0], z - c[1]) || 1, k = Math.max(0.3, (d - inset) / d); return new THREE.Vector2(c[0] + (x - c[0]) * k, -(c[1] + (z - c[1]) * k)); });
  let g: THREE.BufferGeometry = new THREE.ExtrudeGeometry(new THREE.Shape(pts), { depth: y1 - y0, bevelEnabled: false, steps: 1 });
  g.rotateX(-Math.PI / 2).translate(0, y0, 0);
  if (g.index) g = g.toNonIndexed();
  g.clearGroups();
  const p = g.attributes.position, n = g.attributes.normal, uv = g.attributes.uv, col = new Float32Array(p.count * 3);
  for (let i = 0; i < p.count; i++) {
    const x = p.getX(i), y = p.getY(i), z = p.getZ(i), nx = Math.abs(n.getX(i)), ny = Math.abs(n.getY(i)), nz = Math.abs(n.getZ(i));
    if (ny > 0.5) uv.setXY(i, x * 0.22, z * 0.22); else uv.setXY(i, (nx > nz ? z : x) * 0.22, y * 0.22);
    const s = shade * (0.8 + 0.3 * n3(x * 0.3, y * 0.3, z * 0.3)); col[i * 3] = col[i * 3 + 1] = col[i * 3 + 2] = s;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  return g;
}
function merged(list: (THREE.BufferGeometry | null)[], mat: THREE.Material, shadow: boolean) {
  const l = list.filter((g): g is THREE.BufferGeometry => !!g); if (!l.length) return null;
  const g = mergeGeometries(l); for (const x of l) x.dispose();
  const m = new THREE.Mesh(g, mat); m.castShadow = shadow; m.receiveShadow = true; return m;
}
const disposeTree = (o: THREE.Object3D) => o.traverse((c) => { const m = c as THREE.InstancedMesh; if (m.isInstancedMesh) m.dispose(); else if (m.isMesh && m.userData.ownGeo) m.geometry.dispose(); });
const own = <T extends THREE.Mesh>(m: T) => { m.userData.ownGeo = true; return m; };

// ---------- what is left standing ----------
interface Solid { ring: P2[]; y0: number; y1: number }
interface Remnant { id: number; obj: THREE.Group; solids: Solid[]; box: THREE.Box3; until: number }
class Remnants {
  list: Remnant[] = [];
  constructor(private ctx: GameContext, private fx: Fx) {
    const w = ctx.world, collide = w.collide.bind(w), floor = w.floorHeight.bind(w), ray = w.raycast.bind(w), n = V();
    w.collide = (p, r, h, out) => {
      const a = collide(p, r, h, out); if (!this.list.length) return a;
      let hit = false; n.set(0, 0, 0);
      for (const m of this.list) {
        if (p.x < m.box.min.x - r || p.x > m.box.max.x + r || p.z < m.box.min.z - r || p.z > m.box.max.z + r) continue;
        for (const s of m.solids) {
          if (p.y >= s.y1 - 0.01 || p.y + h <= s.y0) continue;
          const q = nearest(s.ring, p.x, p.z), ins = inside(s.ring, p.x, p.z);
          if (!ins && q.d >= r) continue;
          if (ins && p.y > s.y1 - 0.6) { p.y = s.y1; n.y += 1; hit = true; continue; }
          let mx = q.nx, mz = q.nz;
          if (q.d > 1e-4) { const sg = ins ? -1 : 1; mx = ((p.x - q.x) / q.d) * sg; mz = ((p.z - q.z) / q.d) * sg; }
          p.x = q.x + mx * r; p.z = q.z + mz * r; n.x += mx; n.z += mz; hit = true;
        }
      }
      if (hit && out) { if (a) out.add(n).normalize(); else out.copy(n).normalize(); }
      return a || hit;
    };
    w.floorHeight = (x, z, y) => {
      let f = floor(x, z, y);
      for (const m of this.list) for (const s of m.solids) if (s.y1 > f && s.y1 <= (y ?? Infinity) && inside(s.ring, x, z)) f = s.y1;
      return f;
    };
    w.raycast = (o, d, max) => {
      let best = ray(o, d, max); if (!this.list.length) return best;
      const dir = d.clone().normalize();
      for (const m of this.list) for (const s of m.solids) { const h = this.cast(s, o, dir, best ? best.dist : max); if (h) best = h; }
      return best;
    };
  }
  private cast(s: Solid, o: Vec3, d: Vec3, max: number): RayHit | null {
    let t = max, nrm: Vec3 | null = null;
    if (d.y < 0 && o.y >= s.y1) { const k = (s.y1 - o.y) / d.y; if (k < t && inside(s.ring, o.x + d.x * k, o.z + d.z * k)) { t = k; nrm = V(0, 1, 0); } }
    for (let i = 0; i < s.ring.length; i++) {
      const a = s.ring[i], b = s.ring[(i + 1) % s.ring.length], ex = b[0] - a[0], ez = b[1] - a[1], den = d.x * ez - d.z * ex;
      if (Math.abs(den) < 1e-9) continue;
      const rx = a[0] - o.x, rz = a[1] - o.z, k = (rx * ez - rz * ex) / den, u = (rx * d.z - rz * d.x) / den;
      if (k < 0 || k >= t || u < 0 || u > 1) continue;
      const y = o.y + d.y * k; if (y < s.y0 || y > s.y1) continue;
      t = k; nrm = V(-ez, 0, ex).normalize(); if (nrm.dot(d) > 0) nrm.negate();
    }
    return nrm ? { point: o.clone().addScaledVector(d, t), normal: nrm, dist: t, surface: 'concrete', object: { type: 'remnant' } } : null;
  }
  add(m: Remnant) {
    if (this.list.length >= 4) this.restore(this.list[0]);
    this.ctx.world.buildings!.setHidden(m.id, true);
    this.ctx.scene.add(m.obj); this.list.push(m);
  }
  has(id: number) { return this.list.some((m) => m.id === id); }
  restore(m: Remnant) {
    this.list.splice(this.list.indexOf(m), 1);
    m.obj.removeFromParent(); disposeTree(m.obj);
    this.ctx.world.buildings!.setHidden(m.id, false);
    this.ctx.events.emitAny('building:restored', { id: m.id });
  }
  /** Rebuild once time is up and the hero is clear of the footprint. */
  update() {
    const p = this.ctx.player?.position;
    for (const m of [...this.list]) if (this.fx.time > m.until && (!p || !m.box.clone().expandByScalar(3).containsPoint(p))) this.restore(m);
  }
}
const remnants = new WeakMap<object, Remnants>();
export function restoreBuildings(ctx: GameContext) { const r = remnants.get(ctx); if (r) for (const m of [...r.list]) r.restore(m); }

// ---------- tearing ----------
export interface BuildingTarget { b: Info; at: THREE.Vector3; n: THREE.Vector3 }
export interface Section { obj: THREE.Group; from: THREE.Vector3; half: THREE.Vector3; id: number; whole: boolean; dispose(): void }

/** The building the hero is reaching for, if one stands close in front. */
export function findBuilding(ctx: GameContext, chest: Vec3, dir: Vec3, reach = 12): BuildingTarget | null {
  const acc = ctx.world.buildings; if (!acc) return null;
  const rem = remnants.get(ctx), managed = hasDestruction(ctx);
  let best: BuildingTarget | null = null, bs = Infinity;
  for (const b of acc.near(chest, reach) as Info[]) {
    if (b.footprint.length < 3 || rem?.has(b.id) || (managed && area(b.footprint) < 180) || b.topY < chest.y + 2 || (b.minY ?? b.baseY) > chest.y + (managed ? 6 : 3) || b.topY - b.baseY < 4) continue;
    const ring = b.tiers?.[0]?.footprint ?? b.footprint, q = nearest(ring, chest.x, chest.z);
    if (q.d > reach || q.len < 3) continue;
    const to = V(q.x - chest.x, 0, q.z - chest.z).normalize(), facing = to.dot(dir);
    if (facing < 0.5) continue;
    const score = q.d + (1 - facing) * 12;
    if (score < bs) { bs = score; best = { b, at: V(q.x, chest.y, q.z), n: V(q.nx, 0, q.nz) }; }
  }
  if (!best) return null;
  // Something else may already have removed it, or a landmark may stand in the way.
  const to = best.at.clone().sub(chest), d = to.length();
  const hit = ctx.world.raycast(chest, to.normalize(), d + 3);
  if (!hit) return null;
  const id = (hit.object as { buildingId?: number } | undefined)?.buildingId;
  if (id !== undefined && id !== best.b.id) { const o = acc.at(hit.point.x - hit.normal.x, hit.point.z - hit.normal.z) as Info | null; if (!o || rem?.has(o.id) || (managed && area(o.footprint) < 180)) return null; return { b: o, at: hit.point.clone(), n: hit.normal.clone().setY(0).normalize() }; }
  return best;
}

/**
 * Open a wall through the destruction module and measure the hole it leaves.
 * Each blow stays under 28, where that module starts dropping whole sections, and the total
 * stays under 0.3 damage, where overhangs break away.
 */
function openWall(ctx: GameContext, b: Info, ring: P2[], q: ReturnType<typeof nearest>, N: Vec3, ground: number, top: number, A: number, size: number) {
  const T = V(q.nz, 0, -q.nx), e0 = ring[q.e], e1 = ring[(q.e + 1) % ring.length], E = V(e1[0] - e0[0], 0, e1[1] - e0[1]).normalize();
  const H = top - ground, wood = b.surface === 'wood' || /victorian|house/.test(b.style ?? '');
  // Mirrors the module's collapse threshold.
  const lethal = THREE.MathUtils.clamp(38 + Math.log(Math.max(A * (b.topY - b.baseY), 100) / 800) * 8.4, 26, 90) * (wood ? 0.85 : b.surface === 'brick' || b.style === 'brick' ? 0.92 : 1);
  // Keep the hole to a modest share of the floor so the building keeps its support.
  const hw = THREE.MathUtils.clamp(Math.min(size * 0.42, Math.sqrt(A * 0.12) * 0.75, q.len * 0.4), 2.2, 5.5);
  const hh = THREE.MathUtils.clamp(Math.min(hw * 0.85, H * 0.3), 2, 4.5);
  const margin = Math.min(q.len / 2, hw + 1.5), t = THREE.MathUtils.clamp(q.t, margin, q.len - margin);
  const c = V(e0[0], 0, e0[1]).addScaledVector(E, t), cy = ground + hh + 0.6;
  const inward = N.clone().negate();

  let dmg = 0, fell = false;
  const off = ctx.events.onAny('building:damaged', (e: { id: number; collapsed: boolean; damage?: number }) => { if (e.id === b.id) { dmg = e.damage ?? dmg; fell ||= e.collapsed; } });
  const hit = (x: number, y: number, power: number) => ctx.destruction.impact({ point: c.clone().addScaledVector(T, x).addScaledVector(N, -0.2).setY(y), radius: 1, power, type: 'physical', dir: inward.clone(), byPlayer: true });
  {
    const cap = Math.min(27, lethal * Math.cbrt(0.065));
    // Outer blows first: a blow into an open spot would only tunnel deeper.
    const sx = Math.max(1.5, hw - 1.2), sy = Math.max(1.2, hh - 1.2);
    const pts = [[-sx, -sy], [sx, sy], [sx, -sy], [-sx, sy], [0, sy * 1.3], [0, 0]];
    for (const [x, y] of pts) {
      const room = 0.27 - dmg; if (fell || room < 0.01) break;
      const power = Math.min(cap, lethal * Math.cbrt(room));
      if (power < 13) break;
      hit(x, cy + y, power);
    }
  }
  off();

  // Measure the opening with rays through the facade.
  const depthAt = (x: number, y: number) => { const h = ctx.world.raycast(c.clone().addScaledVector(T, x).addScaledVector(N, 1).setY(y), inward, 9); return h ? h.dist - 1 : 8; };
  // Sample across the opening so one intact patch doesn't cut the measurement short.
  const span = (dx: number, dy: number, lim: number) => { let s = 0; const open = (k: number) => [-1.2, 0, 1.2].some((o) => depthAt(dx * k + dy * o, cy + dy * k + dx * o) > 0.8); while (s < lim && open(s + 0.5)) s += 0.5; return s; };
  const deep = Math.max(depthAt(0, cy), depthAt(1.2, cy), depthAt(-1.2, cy));
  if (fell || deep < 0.8) return { c, hw, depth: Math.min(4, hw), y0: ground + 0.3, y1: Math.min(top, cy + hh) };
  const l = span(-1, 0, hw + 1), r = span(1, 0, hw + 1), d = span(0, -1, cy - ground - 0.3), u = span(0, 1, Math.min(hh + 1, top - cy));
  const w = THREE.MathUtils.clamp((l + r) / 2, 2.5, hw + 0.5);
  return { c: c.addScaledVector(T, (r - l) / 2), hw: w, depth: THREE.MathUtils.clamp(deep, 3, 4), y0: Math.max(ground + 0.3, cy - Math.max(d, 2.2)), y1: Math.min(top, cy + Math.max(u, 2.2)) };
}

/** Tear a section out of a real building. The returned object is centred on its own middle. */
export function tearSection(ctx: GameContext, fx: Fx, t: BuildingTarget, size = 12): Section | null {
  const acc = ctx.world.buildings!, b = t.b, src = acc.extract(b.id);
  if (!src) return null;
  src.updateMatrixWorld(true);
  const meshes: THREE.Mesh[] = []; src.traverse((o) => { if ((o as THREE.Mesh).isMesh && !Array.isArray((o as THREE.Mesh).material)) meshes.push(o as THREE.Mesh); });
  if (!meshes.length) return null;

  const tier = b.tiers?.[0], ring = tier?.footprint ?? b.footprint, top = tier?.topY ?? b.topY;
  const ground = ctx.world.floorHeight(t.at.x + t.n.x, t.at.z + t.n.z, t.at.y + 1), A = area(ring), H = top - ground;
  const fh = Math.max(2.8, b.floorHeight ?? 3.5), g0 = b.baseY + (b.gridStart ?? 0);
  const snap = (y: number) => g0 + Math.round((y - g0) / fh) * fh;
  const q = nearest(ring, t.at.x, t.at.z), N = V(q.nx, 0, q.nz), T = V(q.nz, 0, -q.nx);
  const plane = (n: Vec3, p: Vec3): Plane => ({ x: n.x, y: n.y, z: n.z, d: n.dot(p) });

  let planes: Plane[] = [], side: Plane[] = [], y0 = ground, y1 = top, mode: 'whole' | 'top' | 'bite';
  const O = V(q.x, 0, q.z);
  const managed = hasDestruction(ctx);
  if (managed) {
    mode = 'bite';
    const o = openWall(ctx, b, ring, q, N, ground, top, A, size);
    O.copy(o.c);
    side = [plane(T, O.clone().addScaledVector(T, o.hw)), plane(T.clone().negate(), O.clone().addScaledVector(T, -o.hw)), plane(N.clone().negate(), O.clone().addScaledVector(N, -o.depth)), plane(N, O.clone().addScaledVector(N, 4))];
    y0 = o.y0; y1 = o.y1;
    planes = [...side, plane(V(0, -1, 0), V(0, y0, 0))];
    if (y1 < top) planes.push(plane(V(0, 1, 0), V(0, y1, 0)));
  } else if (!b.tiers && A < size * size * 1.8 && H < size * 1.5) {
    mode = 'whole'; planes = [plane(V(0, -1, 0), V(0, ground + 0.2, 0))];
  } else if (!b.tiers && A < size * size * 1.6 && H > 9) {
    // lift the upper storeys clean off
    mode = 'top'; y0 = Math.max(ground + 3.5, snap(top - size * 0.7)); planes = [plane(V(0, -1, 0), V(0, y0, 0))];
  } else {
    mode = 'bite';
    // slide toward a nearby corner so the piece carries two facades
    let along = 0; const hw = size / 2;
    if (q.t < hw + 4) along = hw - 1.5 - q.t; else if (q.len - q.t < hw + 4) along = q.len + 1.5 - hw - q.t;
    const e0 = ring[q.e], e1 = ring[(q.e + 1) % ring.length];
    O.addScaledVector(V(e1[0] - e0[0], 0, e1[1] - e0[1]).normalize(), along);
    side = [plane(T, O.clone().addScaledVector(T, hw)), plane(T.clone().negate(), O.clone().addScaledVector(T, -hw)), plane(N.clone().negate(), O.clone().addScaledVector(N, -size * 0.75)), plane(N, O.clone().addScaledVector(N, 4))];
    y0 = ground + 0.3; y1 = top - ground < size * 1.1 ? top : Math.max(ground + 6, snap(ground + size * 0.75));
    planes = [...side, plane(V(0, -1, 0), V(0, y0, 0))];
    if (y1 < top) planes.push(plane(V(0, 1, 0), V(0, y1, 0)));
  }

  const piece = new THREE.Group(), rest = new THREE.Group(), shadow = fx.q >= 0.6, box = new THREE.Box3();
  for (const m of meshes) {
    let g = m.geometry;
    if (!m.matrixWorld.equals(new THREE.Matrix4())) { g = g.clone().applyMatrix4(m.matrixWorld); }
    const [a, c] = split(g, planes);
    if (g !== m.geometry) g.dispose();
    m.geometry.dispose();
    const mk = (geo: THREE.BufferGeometry) => { const x = own(new THREE.Mesh(geo, m.material)); x.castShadow = m.castShadow; x.receiveShadow = true; return x; };
    if (a) { piece.add(mk(a)); box.union(a.boundingBox!); }
    if (c) rest.add(mk(c));
  }
  if (box.isEmpty()) { disposeTree(rest); return null; }

  // Exposed structure: floor plates around a dark core on the piece, broken concrete on what remains.
  const cut = side.reduce((r, p) => clipRing(r, p, y0), ring);
  const vc = { vc: true }, skin: Surface = b.surface === 'brick' ? 'brick' : 'agg';
  const plates: (THREE.BufferGeometry | null)[] = [prism(cut, y0, y0 + 0.45, 0.15)];
  for (let y = snap(y0 + fh * 0.6); y < y1 - 1; y += fh) if (y > y0 + 1) plates.push(prism(cut, y - 0.2, y + 0.2, 0.2));
  plates.push(prism(cut, y1 - 0.5, y1 - 0.12, 0.2));
  const depth = Math.min(2.4, Math.sqrt(area(cut)) * 0.25), inner = prism(cut, y0 + 0.3, y1 - 0.4, depth, 0.6);
  const rooms: (THREE.BufferGeometry | null)[] = [inner];
  // columns and partition stubs along the torn edges
  const post = (x: number, z: number, a: number, c: number, w: number, l: number, ang: number, s: number) => {
    const ux = Math.cos(ang), uz = Math.sin(ang), q = (i: number, j: number): P2 => [x + ux * w * i - uz * l * j, z + uz * w * i + ux * l * j];
    return prism([q(-1, -1), q(-1, 1), q(1, 1), q(1, -1)], a, c, 0, s);
  };
  if (mode === 'bite') for (let i = 0; i < cut.length; i++) {
    const a = cut[i], c = cut[(i + 1) % cut.length], mx = (a[0] + c[0]) / 2, mz = (a[1] + c[1]) / 2, L = Math.hypot(c[0] - a[0], c[1] - a[1]);
    if (L < 1.5 || nearest(ring, mx, mz).d < 0.3) continue;
    const ang = Math.atan2(c[1] - a[1], c[0] - a[0]), cc = centroid(cut);
    for (let s = 0.5; s < L; s += rnd(2.5, 4)) {
      const x = a[0] + ((c[0] - a[0]) * s) / L, z = a[1] + ((c[1] - a[1]) * s) / L, ix = x + (cc[0] - x) * 0.08, iz = z + (cc[1] - z) * 0.08;
      plates.push(post(ix, iz, y0, y1 - 0.3, 0.25, 0.25, ang, 1));
      for (let y = y0; y < y1 - 1.5; y += fh) if (Math.random() < 0.5) rooms.push(post(x + (cc[0] - x) * 0.25, z + (cc[1] - z) * 0.25, y, y + fh * rnd(0.3, 1), 0.12, depth * 0.6, ang, 0.9));
    }
  }
  const pm = merged(plates, surfaceMat('agg', 0xd8d4ce, vc), shadow); if (pm) piece.add(own(pm));
  const core = merged(rooms, surfaceMat(skin === 'brick' ? 'brick' : 'cracked', 0xa8a298, vc), shadow); if (core) piece.add(own(core));

  // rubble clinging to the torn edges
  const edgeMat = surfaceMat(skin, 0xffffff, vc);
  const crust = (parent: THREE.Object3D, r: P2[], y: number, n: number, s: number, ySpan = 0) => {
    if (r.length < 3) return;
    const im = new THREE.InstancedMesh(fx.phys.chunkGeos[0], edgeMat, n), M = new THREE.Matrix4(), Q = new THREE.Quaternion(), E = new THREE.Euler();
    for (let i = 0; i < n; i++) {
      const k = (Math.random() * r.length) | 0, a = r[k], c = r[(k + 1) % r.length], u = Math.random(), sc = s * rnd(0.5, 1.3);
      im.setMatrixAt(i, M.compose(V(a[0] + (c[0] - a[0]) * u, y + rnd(0, ySpan), a[1] + (c[1] - a[1]) * u), Q.setFromEuler(E.set(rnd(0, 6), rnd(0, 6), rnd(0, 6))), V(sc, sc, sc)));
    }
    im.castShadow = shadow; im.receiveShadow = true; parent.add(im);
  };
  crust(piece, cut, y0 + 0.1, 26, 0.55);
  if (mode === 'bite') crust(piece, cut, y0, 18, 0.4, y1 - y0);

  const solids: Solid[] = [];
  if (mode === 'top') {
    solids.push({ ring, y0: b.baseY - 5, y1: y0 });
    const cap = merged([prism(ring, y0 - 0.4, y0, 0.05, 0.9)], surfaceMat('debris', 0xc8c2ba, vc), shadow); if (cap) rest.add(own(cap));
    crust(rest, ring, y0, 26, 0.7);
  } else if (mode === 'bite') {
    let r = ring; const walls: (THREE.BufferGeometry | null)[] = [];
    for (const p of side) { const o = clipRing(r, p, y0, false); if (o.length >= 3 && area(o) > 1) { solids.push({ ring: o, y0: b.baseY - 5, y1: top }); walls.push(prism(o, ground - 1, y1 < top ? y1 : top - 0.1, 0.08, 0.8)); } r = clipRing(r, p, y0); }
    if (y1 < top) { solids.push({ ring: cut, y0: y1, y1: top }); walls.push(prism(cut, y1, y1 + 0.4, 0.05, 0.7)); }
    walls.push(prism(cut, ground - 1, ground + 0.25, 0, 0.8));
    const wm = merged(walls, surfaceMat('cracked', 0xb0aaa2, vc), shadow); if (wm) rest.add(own(wm));
    crust(rest, cut, ground + 0.2, 24, 0.8, 0.6);
    if (y1 < top) crust(rest, cut, y1, 16, 0.6);
  }

  // A destruction module owns building state and has already opened the wall.
  if (managed) disposeTree(rest);
  else {
    let rem = remnants.get(ctx);
    if (!rem) { const r = (rem = new Remnants(ctx, fx)); remnants.set(ctx, r); fx.hooks.push(() => r.update()); }
    const bb = new THREE.Box3(); for (const [x, z] of b.footprint) { bb.expandByPoint(V(x, b.baseY - 5, z)); bb.expandByPoint(V(x, b.topY + 30, z)); }
    rem.add({ id: b.id, obj: rest, solids, box: bb, until: fx.time + 90 });
    ctx.events.emitAny('building:damaged', { id: b.id, collapsed: mode === 'whole' });
  }
  const from = box.getCenter(V()), half = box.getSize(V()).multiplyScalar(0.5);
  if (!managed) ctx.events.emit('world:destroyed', { kind: mode === 'whole' ? 'building' : 'buildingPart', point: from.clone(), size: Math.max(half.x, half.z), byPlayer: true });

  for (const c of piece.children) c.position.sub(from);
  const obj = new THREE.Group(); obj.name = 'powersA.section'; obj.add(piece); obj.position.copy(from);
  obj.userData.buildingId = b.id;
  return { obj, from, half, id: b.id, whole: mode === 'whole', dispose: () => { obj.removeFromParent(); disposeTree(obj); } };
}

/** True when the destruction module is loaded; it is the only listener for ground cuts. */
export function hasDestruction(ctx: GameContext) {
  return !!ctx.world?.buildings && !!(ctx.events as { hasListeners?: (k: string) => boolean } | undefined)?.hasListeners?.('ground:cut');
}

/**
 * Where a blow at `at` lands on each building in reach, with the falloff the destruction module
 * would apply. Lets buildings take full strength through tight impacts that spare street props.
 */
export function wallHits(ctx: GameContext, at: Vec3, r: number, power: number) {
  const reach = Math.max(r, 1) + 0.75, out: { p: THREE.Vector3; d: number; power: number }[] = [];
  for (const b of ctx.world.buildings!.near(at, reach) as Info[]) {
    if (b.footprint.length < 3) continue;
    const tier = b.tiers?.find((t) => at.y < t.topY) ?? b.tiers?.[b.tiers.length - 1], ring = tier?.footprint ?? b.footprint, top = tier?.topY ?? b.topY;
    const y = Math.min(Math.max(at.y, b.baseY + 1.2), top);
    if (inside(ring, at.x, at.z)) { out.push({ p: V(at.x, at.y >= top - 0.6 ? top : y, at.z), d: Math.max(0, at.y - top), power: 0 }); continue; }
    const q = nearest(ring, at.x, at.z), d = Math.hypot(q.d, Math.max(0, at.y - top));
    if (d <= reach) out.push({ p: V(q.x - q.nx * 0.3, y, q.z - q.nz * 0.3), d, power: 0 });
  }
  out.sort((a, b) => a.d - b.d);
  return out.slice(0, power >= 30 ? 4 : 3).map((h, i) => {
    const f = h.d < 1.5 || (i === 0 && h.d < Math.min(reach, 4)) ? 1 : 1 - 0.55 * Math.min(1, h.d / reach);
    h.power = power * (i === 0 ? f : f * 0.85); return h;
  }).filter((h) => h.power >= 4);
}
