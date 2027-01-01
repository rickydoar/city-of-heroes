// Seeded tree growth, crown shading and LOD morph targets, adapted from slop-newyork js/trees.js (MIT, see CREDITS.md).
import * as THREE from 'three';
import type { TileInfo } from './textures';
import { LEAF_FADE, NEAR_MORPH, WOOD_FADE, clamp, lerp, mulberry32, smooth } from './util';

const V3 = THREE.Vector3;
type V = THREE.Vector3;
type Rng = () => number;
const UP = new V3(0, 1, 0);

export const TILE = { plane: 0, plane2: 1, ficus: 2, ficus2: 3, cypress: 4, pine: 5, euc: 6, euc2: 7, shrub: 8, broad: 9, palm: 10, grass: 11, fan: 12, cypress2: 13, plane3: 14, scrub: 15 };
export const BARK = { plane: 0, smooth: 1, palm: 2, cypress: 3, euc: 4, furrowed: 5, wood: 6, pine: 7 };
/** aTree.x: bark layer 0..7, or 10 for leaves. */
const LEAF = 10;

interface Bend { up: number; out: number; droop: number; jitter: number }
interface Level extends Bend { n: number; t: [number, number]; angle: [number, number]; len: [number, number]; segs: number; flat?: number }
interface Branch { pts: V[]; rad: number[]; len: number; level: number; ts: number[]; parent?: Branch; clump: number; }

export interface TreeSpec {
  name: string;
  bark: number;
  barkScale: number;
  tiles: number[];
  trunk: { r: number; top: number; lean: number; segs: number; wobble?: number; taper?: number; flare?: number; stems?: number; spread?: number };
  limbs: Bend & { n: number; y: [number, number]; tilt: [number, number]; len: [number, number]; r: number; segs: number; vary?: number; ceiling?: number };
  branches: Level;
  twigs: Level;
  cards: { size: [number, number]; droop: number; flat?: number; cull?: number; ao?: number; reach?: number;
    /** Leaf mass around each branch end: radius, count, vertical stretch, and where along the branch it sits. */
    puff: { r: number; n: number; sy: number; at?: number[]; hang?: number; skip?: number };
    /** Sprays rooted on twigs instead of masses: cards per twig. */
    sprays?: number };
  wind: number;
}

export interface TreeModel {
  name: string; lods: THREE.BufferGeometry[]; height: number; radius: number; trunkR: number; center: V; crown: V; crownR: V; wind: number; bark: number; tile: number;
}

class Builder {
  pos: number[] = []; nrm: number[] = []; uv: number[] = []; attr: number[] = []; far: number[] = []; idx: number[] = [];
  get count() { return this.pos.length / 3; }
  v(p: V, n: V, u: number, v: number, kind: number, ao: number, sway: number, rnd: number, far: V, range: [number, number]) {
    this.pos.push(p.x, p.y, p.z); this.nrm.push(n.x, n.y, n.z); this.uv.push(u, v);
    this.attr.push(kind, ao, sway, rnd); this.far.push(far.x, far.y, far.z, range[0] + range[1] / 100);
    return this.count - 1;
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nrm, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('aTree', new THREE.Float32BufferAttribute(this.attr, 4));
    g.setAttribute('aFar', new THREE.Float32BufferAttribute(this.far, 4));
    g.setIndex(this.count > 65535 ? new THREE.Uint32BufferAttribute(this.idx, 1) : new THREE.Uint16BufferAttribute(this.idx, 1));
    g.computeBoundingBox(); g.computeBoundingSphere();
    return g;
  }
}

function deflect(dir: V, angle: number, az: number) {
  const ref = Math.abs(dir.y) < 0.95 ? UP : new V3(1, 0, 0);
  const u = new V3().crossVectors(dir, ref).normalize();
  const w = new V3().crossVectors(dir, u);
  return dir.clone().multiplyScalar(Math.cos(angle)).addScaledVector(u, Math.sin(angle) * Math.cos(az)).addScaledVector(w, Math.sin(angle) * Math.sin(az)).normalize();
}

function grow(p0: V, dir: V, len: number, r0: number, r1: number, segs: number, bend: Bend, rng: Rng, level: number, clump: number, schedule?: number[], ceiling?: number): Branch {
  const ts = schedule || Array.from({ length: segs + 1 }, (_, i) => i / segs);
  const pts = [p0.clone()], rad = [r0];
  const d = dir.clone(), p = p0.clone(), out = new V3();
  for (let i = 1; i < ts.length; i++) {
    const t = ts[i], step = (t - ts[i - 1]) * len;
    out.set(p.x, 0, p.z);
    if (out.lengthSq() > 1e-6) out.normalize();
    d.x += out.x * bend.out * step + (rng() - 0.5) * bend.jitter;
    d.y += (bend.up - bend.droop * t * 2) * step + (rng() - 0.5) * bend.jitter * 0.6;
    d.z += out.z * bend.out * step + (rng() - 0.5) * bend.jitter;
    if (ceiling !== undefined && p.y > ceiling - 2.5) { d.y -= 0.35 * smooth(ceiling - 2.5, ceiling, p.y); d.addScaledVector(out, 0.3); }
    d.normalize();
    p.addScaledVector(d, step);
    pts.push(p.clone());
    rad.push(r0 + (r1 - r0) * Math.pow(t, 0.8));
  }
  return { pts, rad, len, level, ts, clump };
}

function along(b: Branch, t: number) {
  const ts = b.ts;
  let i = 0;
  while (i < ts.length - 2 && ts[i + 1] < t) i++;
  const k = clamp((t - ts[i]) / (ts[i + 1] - ts[i]), 0, 1);
  return { p: b.pts[i].clone().lerp(b.pts[i + 1], k), d: b.pts[i + 1].clone().sub(b.pts[i]).normalize(), r: lerp(b.rad[i], b.rad[i + 1], k) };
}

function growTree(sp: TreeSpec, rng: Rng) {
  const R = (a: number, b: number) => a + (b - a) * rng();
  const out: Branch[] = [];
  const T = sp.trunk, L = sp.limbs, B = sp.branches, W = sp.twigs;
  const stems = T.stems || 1;
  let clump = 0;
  for (let s = 0; s < stems; s++) {
    const lean = (s / stems) * Math.PI * 2 + R(0, stems > 1 ? 1 : 6.28);
    const dir = new V3(Math.cos(lean) * T.lean, 1, Math.sin(lean) * T.lean).normalize();
    const sched = [0, 0.03, 0.08];
    for (let i = 1; i <= T.segs; i++) sched.push(0.08 + (0.92 * i) / T.segs);
    const top = T.top * (stems > 1 ? R(0.8, 1.1) : 1);
    const base = new V3(Math.cos(lean), 0, Math.sin(lean)).multiplyScalar(T.spread || 0);
    base.y = -0.4 * Math.min(1, T.top / 4);
    const trunk = grow(base, dir, top - base.y, T.r, T.r * (T.taper ?? 0.3), T.segs, { up: 0.02, out: 0, droop: 0, jitter: T.wobble ?? 0.04 }, rng, 0, -1, sched);
    const fl = T.flare ?? 0.6;
    trunk.rad = trunk.rad.map((r, i) => r * (1 + fl * Math.exp(-Math.max(0, trunk.pts[i].y) / (T.r * 1.1))));
    out.push(trunk);
    const nl = Math.round(L.n / stems);
    let az = stems > 1 ? lean : R(0, 6.28);
    for (let i = 0; i < nl; i++) {
      const f = nl > 1 ? i / (nl - 1) : 0;
      const y = lerp(L.y[0], L.y[1], f) * (top / T.top) + R(-0.2, 0.2) * Math.min(1, top / 5);
      const a0 = along(trunk, clamp((y - base.y) / (top - base.y), 0, 0.99));
      az += 2.39996 + R(-0.4, 0.4);
      const tilt = lerp(L.tilt[0], L.tilt[1], f) + R(-0.1, 0.1);
      const ld = new V3(Math.sin(tilt) * Math.cos(az), Math.cos(tilt), Math.sin(tilt) * Math.sin(az));
      const vary = L.vary ?? 0.15;
      const len = lerp(L.len[0], L.len[1], f) * R(1 - vary, 1 + vary * 0.8);
      const limb = grow(a0.p, ld, len, a0.r * L.r, Math.max(0.01, T.r * 0.08), L.segs, L, rng, 1, clump++, undefined, L.ceiling);
      out.push(limb);
      const nb = B.n + (rng() < 0.5 ? 1 : 0);
      let baz = R(0, 6.28);
      for (let j = 0; j < nb; j++) {
        const bt = lerp(B.t[0], B.t[1], (j + R(0.15, 0.85)) / nb);
        const a = along(limb, bt);
        baz += 2.39996 + R(-0.4, 0.4);
        const bd = deflect(a.d, R(B.angle[0], B.angle[1]), baz);
        const o = new V3(a.p.x, 0, a.p.z).normalize();
        if (bd.dot(o) < -0.15) bd.addScaledVector(o, 0.7);
        if (B.flat) bd.y *= 1 - B.flat;
        bd.normalize();
        const blen = len * lerp(B.len[0], B.len[1], bt) * R(0.8, 1.15);
        const br = grow(a.p, bd, blen, Math.max(0.015, a.r * (sp.cards.sprays ? 0.7 : 0.6)), 0.012, B.segs, B, rng, 2, clump++, undefined, L.ceiling);
        br.parent = limb;
        out.push(br);
        const nw = W.n + (W.n && rng() < 0.4 ? 1 : 0);
        let taz = R(0, 6.28);
        for (let k = 0; k < nw; k++) {
          const tt = lerp(W.t[0], W.t[1], (k + R(0.2, 0.8)) / nw);
          const ta = along(br, tt);
          taz += 2.39996 + R(-0.5, 0.5);
          const td = deflect(ta.d, R(W.angle[0], W.angle[1]), taz);
          if (W.flat) td.y *= 1 - W.flat;
          td.normalize();
          const tw = grow(ta.p, td, lerp(W.len[0], W.len[1], tt) * R(0.8, 1.2), Math.max(0.01, ta.r * 0.7), 0.006, W.segs, W, rng, 3, br.clump);
          tw.parent = br;
          out.push(tw);
        }
      }
    }
  }
  return out;
}

const swayAt = (b: Branch, t: number) => (b.level === 0 ? 0 : b.level === 1 ? 0.18 * t : b.level === 2 ? 0.18 + 0.4 * t : 0.58 + 0.4 * t);

function addTube(gb: Builder, b: Branch, radial: number, stride: number, lod: number, kind: number, texScale: number, aoAt: (p: V) => number, lobes = 0, swayFn = swayAt) {
  const n = b.pts.length;
  const tan = (i: number) => b.pts[Math.min(n - 1, i + 1)].clone().sub(b.pts[Math.max(0, i - 1)]).normalize();
  let T = tan(0);
  const N = (Math.abs(T.y) < 0.9 ? new V3(0, 1, 0) : new V3(1, 0, 0)).cross(T).normalize();
  const q = new THREE.Quaternion();
  const rings = b.pts.map((_, i) => {
    if (i > 0) { const T2 = tan(i); q.setFromUnitVectors(T, T2); N.applyQuaternion(q).normalize(); T = T2; }
    const Bn = new V3().crossVectors(T, N);
    return Array.from({ length: radial + 1 }, (_, j) => {
      const a = (j / radial) * Math.PI * 2;
      return N.clone().multiplyScalar(Math.cos(a)).addScaledVector(Bn, Math.sin(a));
    });
  });
  const lens = [0];
  for (let i = 1; i < n; i++) lens.push(lens[i - 1] + b.pts[i].distanceTo(b.pts[i - 1]));
  const on = (i: number, j: number) => {
    let r = b.rad[i];
    if (lobes) {
      const a = (j / radial) * Math.PI * 2, y = Math.max(0, b.pts[i].y);
      r *= 1 + lobes * Math.exp(-y / 0.7) * (0.6 * Math.sin(a * 5 + 1) + 0.4 * Math.sin(a * 3)) + 0.04 * Math.sin(a * 3 + y * 1.3);
    }
    return b.pts[i].clone().addScaledVector(rings[i][j], r);
  };
  const simple = Array.from({ length: n }, (_, i) => i).filter((i) => stride && (i % stride === 0 || i === n - 1));
  const simplified = (i: number, j: number) => {
    const side = (k: number) => (j % 2 ? on(k, j - 1).lerp(on(k, j + 1), 0.5) : on(k, j));
    const next = simple.find((k) => k >= i)!;
    if (next === i) return side(i);
    const last = simple[simple.indexOf(next) - 1];
    return side(last).lerp(side(next), (lens[i] - lens[last]) / (lens[next] - lens[last]));
  };
  const keep = lod ? simple : lens.map((_, i) => i);
  const sides = lod ? radial / 2 : radial;
  const around = Math.max(b.rad[0] > 0.12 ? 1 : 0.25, Math.round((2 * Math.PI * b.rad[Math.min(2, n - 1)] / texScale) * 4) / 4);
  const wrap = b.rad[0] > 0.12 ? Math.max(1, Math.round(around)) : around;
  const base = gb.count;
  for (const i of keep) {
    const ao = aoAt(b.pts[i]), sw = swayFn(b, b.ts[i]);
    for (let k = 0; k <= sides; k++) {
      const j = lod ? k * 2 : k;
      const far = lod || !stride ? b.pts[i] : simplified(i, j);
      gb.v(on(i, j), rings[i][j], (j / radial) * wrap, -lens[i] / texScale, kind, ao, sw, 0.5, far, lod ? WOOD_FADE : NEAR_MORPH);
    }
  }
  for (let k = 0; k < keep.length - 1; k++) for (let j = 0; j < sides; j++) {
    const a = base + k * (sides + 1) + j, c = a + sides + 1;
    gb.idx.push(a, a + 1, c, a + 1, c + 1, c);
  }
}

interface Card { at: V; up: V; face: V; size: number; tile: TileInfo; clump: number; mirror: boolean; rnd: number; center: V; open: number; kept: boolean; clumpC: V; aspect: number }

function crownOf(points: V[]) {
  const box = new THREE.Box3().setFromPoints(points);
  return { box, C: box.getCenter(new V3()), R: box.getSize(new V3()).multiplyScalar(0.5).max(new V3(0.4, 0.4, 0.4)) };
}
type Crown = ReturnType<typeof crownOf>;

function shadeCards(cards: Card[], crown: Crown, reach: number, k: number) {
  const open = new V3(), d = new V3();
  for (const c of cards) {
    open.copy(c.center).sub(crown.C).divide(crown.R);
    open.y += 0.7; open.normalize();
    let sum = 0;
    for (const o of cards) {
      if (o === c) continue;
      const l2 = d.copy(o.center).sub(c.center).lengthSq();
      if (l2 > reach * reach || l2 < 1e-4) continue;
      const l = Math.sqrt(l2), f = d.dot(open) / l;
      if (f > 0) sum += (f * o.size * o.size) / (l2 + 0.4 * o.size) * (1 - l / reach);
    }
    c.open = Math.exp(-k * sum);
  }
}

const GROWTH = 1.5;
function addCard(gb: Builder, c: Card, crown: Crown, lod: number, aoMin = 0.08) {
  const side = new V3().crossVectors(c.up, c.face).normalize();
  const nrm = new V3().crossVectors(side, c.up).normalize();
  const t = c.tile;
  const [u0, u1] = c.mirror ? [t.u1, t.u0] : [t.u0, t.u1];
  const cols = lod ? [-1, 1] : [-1, 0, 1];
  const rows = [0, 1];
  const mid = c.at.clone().addScaledVector(c.up, (t.height / 2) * c.size);
  const lf = Math.round(lerp(LEAF_FADE[0], LEAF_FADE[1], c.rnd));
  const range: [number, number] = lod ? [lf, lf + 6] : NEAR_MORPH;
  const base = gb.count;
  const ao = clamp(c.open, aoMin, 1);
  for (const sy of rows) for (const col of cols) {
    const sx = col * lerp(t.foot, t.top, sy), h = sy * t.height;
    const flat = (s: number) => mid.clone().addScaledVector(side, sx * s * c.aspect).addScaledVector(c.up, (h - t.height / 2) * s);
    const near = flat(c.size).addScaledVector(nrm, (0.1 - Math.abs(sx) * 0.45 - sy * 0.12) * c.size);
    const far = flat(c.size * GROWTH);
    const shell = near.clone().sub(crown.C).divide(crown.R).normalize();
    const lump = near.clone().sub(c.clumpC); lump.y += 0.15 * c.size; lump.normalize();
    const n = shell.multiplyScalar(0.85).addScaledVector(lump, 0.45);
    n.y += 0.12;
    n.addScaledVector(nrm, nrm.dot(n) < 0 ? -0.25 : 0.25).normalize();
    gb.v(lod ? far : near, n, lerp(u0, u1, sx + 0.5), lerp(t.v0, t.v1, h), LEAF, ao * lerp(0.85, 1.08, sy), lerp(0.75, 1, sy), c.rnd, lod || !c.kept ? mid : far, range);
  }
  const w = cols.length;
  for (let r = 0; r < rows.length - 1; r++) for (let i = 0; i < w - 1; i++) {
    const a = base + r * w + i;
    gb.idx.push(a, a + 1, a + w + 1, a, a + w + 1, a + w);
  }
}

function placeCards(sp: TreeSpec, branches: Branch[], tiles: TileInfo[], rng: Rng, crown: Crown) {
  const R = (a: number, b: number) => a + (b - a) * rng();
  const cards: Card[] = [];
  const C = sp.cards, P = C.puff;
  let id = 100000;
  if (C.sprays) {
    const put = (b: Branch, t: number, k: number) => {
      const { p, d } = along(b, t);
      const o = new V3(p.x - crown.C.x, (p.y - crown.C.y) * 0.5, p.z - crown.C.z).normalize();
      const up = d.clone().multiplyScalar(0.8).addScaledVector(o, 0.45).add(new V3(R(-0.55, 0.55), R(-0.3, 0.4), R(-0.55, 0.55)));
      up.y -= C.droop; up.normalize();
      let face = o.clone().multiplyScalar(0.5).add(new V3(R(-0.8, 0.8), 0.6 + R(-0.6, 0.6), R(-0.8, 0.8)));
      face.addScaledVector(up, -face.dot(up));
      if (face.lengthSq() < 1e-4) face = new V3(0, 1, 0).cross(up);
      face.normalize();
      const size = R(C.size[0], C.size[1]) * k;
      const at = p.clone().addScaledVector(up, -size * 0.4);
      const par = b.parent ?? b;
      cards.push({ at, up, face, size, tile: tiles[sp.tiles[Math.floor(rng() * sp.tiles.length)]], clump: b.clump, mirror: rng() < 0.5, rnd: rng(), center: at.clone().addScaledVector(up, size * 0.55), open: 1, kept: true, clumpC: par.pts[Math.floor(par.pts.length / 2)], aspect: 1 });
    };
    // Each limb carries its own weight of foliage, so whole sectors open up between the masses.
    const fill = new Map<number, number>();
    const skip = P.skip ?? 0;
    for (const b of branches) {
      if (b.level === 1) fill.set(b.clump, R(0.85, 1.2));
      if (b.level === 2) fill.set(b.clump, rng() < skip ? 0 : fill.get(b.parent!.clump)! * R(0.7, 1.2));
    }
    for (const b of branches) {
      const f = fill.get(b.clump) ?? 0;
      if (!f) continue;
      if (b.level === 3) {
        const n = Math.max(1, Math.floor(C.sprays * f + rng()));
        for (let k = 0; k < n; k++) put(b, lerp(0.45, 1, (k + R(0.4, 1)) / n), 1);
      } else if (b.level === 2) { put(b, 1, 1.1); put(b, R(0.55, 0.8), 0.95); }
      else if (b.level === 1) put(b, 1, 1.1);
    }
    return cards;
  }
  for (const b of branches) {
    if (b.level !== 2 && b.level !== 1) continue;
    const ats = b.level === 1 ? [1] : P.at ?? [0.85];
    for (const t0 of ats) {
      if (P.skip && rng() < P.skip) continue;
      const t = ats.length > 1 ? clamp(t0 + R(-0.15, 0.1), 0.2, 1) : t0;
      const { p } = along(b, t);
      const pr = P.r * R(0.6, 1.4) * (t < 0.7 ? 0.85 : 1);
      const c = p.clone().add(new V3(R(-0.3, 0.3), R(-0.2, 0.2), R(-0.3, 0.3)).multiplyScalar(pr)); c.y -= (P.hang ?? 0) * pr;
      const clump = id++;
      const n = Math.round(P.n * 1.25 * R(0.8, 1.2));
      for (let k = 0; k < n; k++) {
        const yy = R(-0.8, 1), a = R(0, 6.283), rr = Math.sqrt(1 - yy * yy);
        const dir = new V3(Math.cos(a) * rr, yy, Math.sin(a) * rr);
        const shell = rng() < 0.12 ? R(1.1, 1.5) : R(0.3, 1.05);
        const pos = c.clone().add(new V3(dir.x * pr * shell, dir.y * pr * P.sy * shell, dir.z * pr * shell));
        const o = new V3(pos.x - crown.C.x, (pos.y - crown.C.y) * 0.6, pos.z - crown.C.z).normalize();
        const up = dir.clone().multiplyScalar(0.7).addScaledVector(o, 0.4).add(new V3(R(-0.7, 0.7), R(-0.4, 0.5), R(-0.7, 0.7)));
        up.y -= C.droop;
        if (C.flat) up.y *= 1 - C.flat;
        up.normalize();
        let face = dir.clone().multiplyScalar(0.6).addScaledVector(o, 0.5).add(new V3(R(-0.7, 0.7), 0.35 + R(-0.6, 0.6), R(-0.7, 0.7)));
        if (C.flat) face = new V3(R(-0.8, 0.8), k % 3 === 0 ? 1.4 : 0.35, R(-0.8, 0.8)).addScaledVector(o, 0.8);
        face.addScaledVector(up, -face.dot(up));
        if (face.lengthSq() < 1e-4) face = new V3(0, 1, 0).cross(up);
        face.normalize();
        const size = R(C.size[0], C.size[1]) * 0.9;
        const at = pos.clone().addScaledVector(up, -size * 0.5);
        cards.push({ at, up, face, size, tile: tiles[sp.tiles[Math.floor(rng() * sp.tiles.length)]], clump, mirror: rng() < 0.5, rnd: rng(), center: pos, open: 1, kept: true, clumpC: c, aspect: 1 });
      }
    }
  }
  return cards;
}

function finish(name: string, lods: THREE.BufferGeometry[], trunkR: number, crown: Crown, wind: number, bark: number, tile: number): TreeModel {
  const bb = lods[0].boundingBox!;
  const radius = Math.max(-bb.min.x, bb.max.x, -bb.min.z, bb.max.z);
  return { name, lods, height: bb.max.y, radius, trunkR, center: new V3(0, bb.max.y / 2, 0), crown: crown.C.clone(), crownR: crown.R.clone(), wind, bark, tile };
}

export function buildTree(sp: TreeSpec, seed: number, tiles: TileInfo[], opts: { shrub?: boolean } = {}): TreeModel {
  const rng = mulberry32(seed);
  const branches = growTree(sp, rng);
  const tips = branches.filter((b) => b.level >= 2).map((b) => b.pts[b.pts.length - 1]);
  const cards = placeCards(sp, branches, tiles, rng, crownOf(tips));
  const crown = crownOf(cards.map((c) => c.center));
  shadeCards(cards, crown, sp.cards.reach ?? 3.2, sp.cards.ao ?? 0.11);
  const sorted = cards.map((c) => c.open).sort((a, b) => a - b);
  const least = sorted[Math.floor(cards.length * (sp.cards.cull ?? 0.28))];
  const vis = cards.filter((c) => c.open >= least).sort((a, b) => b.open - a.open);
  // Normalise so the outer shell reads fully open.
  const hi = sorted[Math.floor(sorted.length * 0.95)] || 1;
  vis.forEach((c, i) => { c.kept = i % 5 === 0 || i % 5 === 2; c.open = clamp(c.open / hi, 0, 1); });
  const tmp = new V3();
  const aoAt = (p: V) => {
    if (p.y < crown.box.min.y - 0.3) return lerp(0.95, 0.7, smooth(crown.box.min.y - 3, crown.box.min.y, p.y)) * lerp(0.7, 1, smooth(0, 0.6, p.y));
    tmp.copy(p).sub(crown.C).divide(crown.R);
    return lerp(0.25, 0.75, smooth(0.2, 1, tmp.length()));
  };
  const lods = [0, 1].map((lod) => {
    const gb = new Builder();
    for (const b of branches) {
      if (opts.shrub && b.level > 1) continue;
      const both = b.level <= 1 || (b.level === 2 && (b.rad[0] > 0.07 || (!!sp.cards.sprays && b.clump % 2 === 0)));
      if (lod && !both) continue;
      const radial = opts.shrub ? 4 : [14, 8, b.rad[0] > 0.07 ? 6 : 4, 3][b.level];
      if (b.level === 3 && !sp.cards.sprays) continue;
      addTube(gb, b, radial, both ? (b.level === 0 ? 2 : 3) : 0, lod, sp.bark, sp.barkScale, aoAt, b.level === 0 && !opts.shrub ? 0.35 : 0);
    }
    for (const c of vis) if (!lod || c.kept) addCard(gb, c, crown, lod);
    return gb.build();
  });
  return finish(sp.name, lods, sp.trunk.r, crown, sp.wind, sp.bark, sp.tiles[0]);
}

/** Canary Island date palm: stout column, pineapple knob of cut boots, dense head of arching V-folded fronds. */
export function buildPalm(seed: number, tiles: TileInfo[], height: number, fronds: number): TreeModel {
  const rng = mulberry32(seed);
  const R = (a: number, b: number) => a + (b - a) * rng();
  const r = 0.46;
  const lean = R(0, 6.28), la = R(0.01, 0.035);
  const axis = (y: number) => new V3(Math.cos(lean) * la * y * (y / height), y, Math.sin(lean) * la * y * (y / height));
  const prof: [number, number][] = [[-0.5, 1.75], [0, 1.6], [0.25, 1.38], [0.55, 1.16], [1, 1.04], [1.8, 1]];
  for (let y = 3; y < height - 1.6; y += 1.5) prof.push([y, 1 - 0.08 * (y / height) + R(-0.02, 0.02)]);
  const mk = (pr: [number, number][]): Branch => ({ pts: pr.map(([y]) => axis(y)), rad: pr.map(([, k]) => r * k), ts: pr.map(([y]) => y / height), len: height, level: 0, clump: 0 });
  const trunk = mk(prof);
  const knob = mk([[height - 1.7, 0.92], [height - 1.3, 1.0], [height - 0.95, 1.3], [height - 0.6, 1.6], [height - 0.25, 1.65], [height + 0.1, 1.45], [height + 0.4, 1.0], [height + 0.6, 0.3]]);
  const head = axis(height + 0.1);
  interface Frond { pts: V[]; side: V; w: number; rnd: number; open: number; roll: number; kept: boolean }
  const list: Frond[] = [];
  let az = R(0, 6.28);
  for (let i = 0; i < fronds; i++) {
    const f = i / (fronds - 1); // 0 young upright .. 1 old drooping
    az += 2.39996 + R(-0.15, 0.15);
    const out = new V3(Math.cos(az), 0, Math.sin(az));
    const side = new V3(-out.z, 0, out.x);
    let el = lerp(1.35, 0.0, Math.pow(f, 0.8)) + R(-0.1, 0.1);
    const len = lerp(4.2, 5.6, smooth(0, 0.45, f)) * R(0.9, 1.08);
    const droop = lerp(0.9, 1.5, f) * R(0.85, 1.15);
    const p = head.clone().addScaledVector(out, lerp(0.1, 0.55, f)).add(new V3(0, lerp(0.4, -0.35, f), 0));
    const pts = [p.clone()];
    const segs = 10;
    const twist = R(-0.25, 0.25);
    for (let s = 1; s <= segs; s++) {
      const t = s / segs;
      el -= (droop / segs) * (0.5 + t);
      const o2 = out.clone().applyAxisAngle(UP, twist * t);
      p.addScaledVector(o2, (Math.cos(el) * len) / segs).y += (Math.sin(el) * len) / segs;
      pts.push(p.clone());
    }
    list.push({ pts, side, w: R(0.8, 0.95), rnd: rng(), open: lerp(1, 0.6, f) * R(0.85, 1.05), roll: R(-0.7, 0.7), kept: i % 2 === 0 });
  }
  const tile = tiles[TILE.palm];
  const crown = crownOf(list.flatMap((f) => f.pts));
  const lods = [0, 1].map((lod) => {
    const gb = new Builder();
    addTube(gb, trunk, 16, 2, lod, BARK.palm, 1.45, (p) => lerp(0.75, 1, smooth(0, 0.8, p.y)) * lerp(1, 0.6, smooth(height - 4, height - 1.5, p.y)), 0.12);
    addTube(gb, knob, 16, 2, lod, BARK.cypress, 1.0, (p) => lerp(0.8, 0.4, smooth(height - 1.4, height, p.y)), 0);
    if (!lod) {
      // cut leaf boots studding the knob
      for (let i = 0; i < 90; i++) {
        const t = 0.25 + (i / 90) * 0.55, a = along(knob, t), an = i * 2.4;
        const o = new V3(Math.cos(an), 0, Math.sin(an));
        const b0 = a.p.clone().addScaledVector(o, a.r * 0.9);
        const d = o.clone().add(new V3(0, 0.9, 0)).normalize();
        const stub = grow(b0, d, 0.22, 0.14, 0.09, 1, { up: 0, out: 0, droop: 0, jitter: 0 }, rng, 1, 0);
        addTube(gb, stub, 4, 0, 0, BARK.cypress, 0.6, () => 0.55, 0, () => 0);
      }
    }
    for (const fr of list) {
      if (lod && !fr.kept) continue;
      const n = fr.pts.length - 1;
      const lf = Math.round(lerp(LEAF_FADE[0], LEAF_FADE[1], fr.rnd));
      const range: [number, number] = lod ? [lf, lf + 6] : NEAR_MORPH;
      const wmul = 1.35;
      // Each segment pair carries one copy of the frond texture.
      for (let s = 0; s < n; s += 2) {
        const idx = lod ? [s, s + 2] : [s, s + 1, s + 2];
        const base = gb.count;
        for (const i of idx) {
          const t = i / n;
          const c = fr.pts[i];
          const tan = fr.pts[Math.min(n, i + 1)].clone().sub(fr.pts[Math.max(0, i - 1)]).normalize();
          const sd = fr.side.clone().addScaledVector(tan, -fr.side.dot(tan)).normalize().applyAxisAngle(tan, fr.roll * t);
          const upv = new V3().crossVectors(sd, tan).normalize();
          if (upv.y < 0) upv.negate();
          const env = (0.25 + 0.75 * smooth(0, 0.3, t)) * (1 - 0.85 * smooth(0.6, 1.02, t));
          const fold = lerp(0.8, 0.3, t);
          const v = lerp(tile.v0, tile.v1, 0.02 + 0.96 * ((i - s) / 2));
          const shell = c.clone().sub(head).normalize();
          for (const k of [-1, 0, 1]) {
            const off = sd.clone().multiplyScalar(k * fr.w * env).addScaledVector(upv, Math.abs(k) * fr.w * env * fold);
            const near = c.clone().add(off), far = c.clone().addScaledVector(off, wmul);
            const nn = shell.clone().multiplyScalar(0.7).addScaledVector(upv, 0.6).addScaledVector(sd, -k * 0.25).normalize();
            const ao = clamp(fr.open * lerp(0.3, 1.05, smooth(0, 0.6, t)), 0.1, 1);
            gb.v(lod ? far : near, nn, lerp(tile.u0, tile.u1, 0.5 + k * 0.5), v, LEAF, ao, t, fr.rnd, lod || !fr.kept ? c : far, range);
          }
        }
        for (let q = 0; q < idx.length - 1; q++) for (let k = 0; k < 2; k++) {
          const a = base + q * 3 + k;
          gb.idx.push(a, a + 1, a + 4, a, a + 4, a + 3);
        }
      }
    }
    return gb.build();
  });
  return finish('palm', lods, r, crown, 0.7, BARK.palm, TILE.palm);
}

/** Mexican fan palm: a very slender trunk under a small round head of fan leaves. */
export function buildFanPalm(seed: number, tiles: TileInfo[], height: number): TreeModel {
  const rng = mulberry32(seed);
  const R = (a: number, b: number) => a + (b - a) * rng();
  const r = 0.24, lean = R(0, 6.28);
  const axis = (y: number) => new V3(Math.cos(lean) * 0.02 * y * (y / height), y, Math.sin(lean) * 0.02 * y * (y / height));
  const mk = (pr: [number, number][]): Branch => ({ pts: pr.map(([y]) => axis(y)), rad: pr.map(([, k]) => r * k), ts: pr.map(([y]) => y / height), len: height, level: 0, clump: 0 });
  const prof: [number, number][] = [[-0.5, 1.7], [0.1, 1.5], [0.6, 1.15], [1.5, 1.02]];
  for (let y = 4; y < height - 1; y += 3) prof.push([y, 1 - 0.2 * (y / height)]);
  prof.push([height - 0.6, 0.8]);
  const trunk = mk(prof);
  const skirt = mk([[height - 1.6, 0.85], [height - 1.2, 1.9], [height - 0.6, 2.3], [height, 2.1], [height + 0.4, 1.2], [height + 0.6, 0.2]]);
  const head = axis(height + 0.2);
  const cards: Card[] = [];
  const N = 44;
  for (let i = 0; i < N; i++) {
    const f = i / (N - 1), az = i * 2.39996 + R(-0.2, 0.2), el = lerp(1.3, -0.75, f) + R(-0.12, 0.12);
    const up = new V3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
    const face = new V3(Math.cos(az), 1.2 - f, Math.sin(az)).add(new V3(R(-0.5, 0.5), 0, R(-0.5, 0.5)));
    face.addScaledVector(up, -face.dot(up)).normalize();
    const size = R(2.3, 2.8), at = head.clone().addScaledVector(up, 0.2);
    cards.push({ at, up, face, size, tile: tiles[TILE.fan], clump: 0, mirror: rng() < 0.5, rnd: rng(), center: at.clone().addScaledVector(up, size * 0.6), open: lerp(1, 0.55, f), kept: i % 2 === 0, clumpC: head, aspect: 1 });
  }
  const crown = crownOf(cards.map((c) => c.center));
  const lods = [0, 1].map((lod) => {
    const gb = new Builder();
    addTube(gb, trunk, 10, 2, lod, BARK.smooth, 1.2, (p) => lerp(0.8, 1, smooth(0, 1, p.y)), 0.1);
    addTube(gb, skirt, 10, 2, lod, BARK.cypress, 1.2, () => 0.6, 0);
    for (const c of cards) if (!lod || c.kept) addCard(gb, c, crown, lod);
    return gb.build();
  });
  return finish('fanpalm', lods, r, crown, 1.2, BARK.smooth, TILE.fan);
}

/** Jagged stump left when a trunk snaps. Unit radius, 1 m tall. */
export function buildStump(bark: number, seed: number) {
  const rng = mulberry32(seed);
  const gb = new Builder();
  const N = 14, none: [number, number] = [98, 99];
  const tops = Array.from({ length: N }, () => 0.8 + rng() * 0.5 + (rng() < 0.25 ? rng() * 0.6 : 0));
  const ring = (i: number, y: number, r: number) => { const a = (i / N) * Math.PI * 2; return new V3(Math.cos(a) * r, y, -Math.sin(a) * r); };
  for (let i = 0; i <= N; i++) {
    const n = ring(i, 0, 1);
    for (const [y, r] of [[-0.5, 1.5], [0.15, 1.15], [tops[i % N], 1]]) { const p = ring(i, y, r); gb.v(p, n, (i / N) * 2, -y, bark, 0.9, 0, 0.5, p, none); }
  }
  for (let i = 0; i < N; i++) for (let k = 0; k < 2; k++) { const a = i * 3 + k; gb.idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); }
  const c = new V3(0, 0.75, 0);
  for (let i = 0; i < N; i++) {
    const a = ring(i, tops[i], 1), b = ring(i + 1, tops[(i + 1) % N], 1);
    const m = ring(i + 0.5, 0.9 + rng() * 0.9, 0.5);
    for (const [p, q, s] of [[a, b, m], [b, c, m], [c, a, m]]) {
      const n = new V3().crossVectors(q.clone().sub(p), s.clone().sub(p)).normalize();
      const flip = n.y < 0; if (flip) n.negate();
      const ids = [p, q, s].map((v) => gb.v(v, n, v.x * 0.8 + v.z * 0.3, v.y * 0.8, BARK.wood, 1, 0, 0.5, v, none));
      if (flip) gb.idx.push(ids[0], ids[2], ids[1]); else gb.idx.push(...ids);
    }
  }
  return gb.build();
}
