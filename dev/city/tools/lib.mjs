// Offline asset conversion helpers. Run with NODE_PATH pointing at an install of
// @gltf-transform/core, @gltf-transform/extensions, meshoptimizer, sharp.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { MeshoptDecoder, MeshoptEncoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';

await Promise.all([MeshoptDecoder.ready, MeshoptEncoder.ready, MeshoptSimplifier.ready]);
export const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.decoder': MeshoptDecoder, 'meshopt.encoder': MeshoptEncoder });
export { sharp, fs, path, MeshoptSimplifier };

export const K = { Plain: 0, Paint: 1, Glass: 2, Leaf: 3, Grime: 4, TexPaint: 5, Cutout: 6 };
export const G = { None: 0, Head: 1, Tail: 2, Lamp: 3, On: 4, Red: 5, Amber: 6, Green: 7, PoliceR: 8, PoliceB: 9, Blink: 10, Cabin: 11 };

/** A triangle soup part with one material. */
export class Part {
  constructor(n) {
    this.n = n; this.p = new Float32Array(n * 3); this.nr = new Float32Array(n * 3); this.uv = new Float32Array(n * 2);
    this.col = new Float32Array(n * 3).fill(1); this.idx = new Uint32Array(0);
    this.rough = 0.6; this.metal = 0; this.glow = 0; this.kind = 0; this.layer = -1; this.aux = [0, 0, 0, 0]; this.auxW = null;
    this.name = ''; this.node = '';
  }
  setColor(c) { for (let i = 0; i < this.n; i++) this.col.set(c, i * 3); return this; }
  get tris() { return this.idx.length / 3; }
  bounds() { return bounds([this]); }
  /** Subset by triangle predicate. */
  filter(fn) {
    const keep = [];
    for (let t = 0; t < this.idx.length; t += 3) if (fn(this.idx[t], this.idx[t + 1], this.idx[t + 2], t / 3)) keep.push(this.idx[t], this.idx[t + 1], this.idx[t + 2]);
    return this.withIdx(Uint32Array.from(keep));
  }
  withIdx(idx) {
    const map = new Int32Array(this.n).fill(-1); let m = 0;
    const ni = new Uint32Array(idx.length);
    for (let i = 0; i < idx.length; i++) { let v = map[idx[i]]; if (v < 0) v = map[idx[i]] = m++; ni[i] = v; }
    const q = Object.assign(new Part(m), { rough: this.rough, metal: this.metal, glow: this.glow, kind: this.kind, layer: this.layer, aux: [...this.aux], name: this.name, node: this.node, mat: this.mat, tex: this.tex });
    if (this.auxW) q.auxW = new Float32Array(m);
    for (let i = 0; i < this.n; i++) {
      const v = map[i]; if (v < 0) continue;
      for (let k = 0; k < 3; k++) { q.p[v * 3 + k] = this.p[i * 3 + k]; q.nr[v * 3 + k] = this.nr[i * 3 + k]; q.col[v * 3 + k] = this.col[i * 3 + k]; }
      q.uv[v * 2] = this.uv[i * 2]; q.uv[v * 2 + 1] = this.uv[i * 2 + 1];
      if (this.auxW) q.auxW[v] = this.auxW[i];
    }
    q.idx = ni; return q;
  }
  centroid(a, b, c) { const p = this.p; return [0, 1, 2].map((k) => (p[a * 3 + k] + p[b * 3 + k] + p[c * 3 + k]) / 3); }
  clone() { return this.withIdx(this.idx); }
}

export function bounds(parts) {
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (const q of parts) for (let i = 0; i < q.n; i++) for (let k = 0; k < 3; k++) { const v = q.p[i * 3 + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max, size: max.map((v, k) => v - min[k]), c: max.map((v, k) => (v + min[k]) / 2) };
}

export function xform(parts, { rotY = 0, rotX = 0, rotZ = 0, s = 1, t = [0, 0, 0] }) {
  const S = Array.isArray(s) ? s : [s, s, s];
  const rot = (v, o, sc) => {
    let [x, y, z] = [v[o], v[o + 1], v[o + 2]];
    if (sc) { x *= S[0]; y *= S[1]; z *= S[2]; }
    let c, n;
    if (rotX) { c = Math.cos(rotX); n = Math.sin(rotX); [y, z] = [y * c - z * n, y * n + z * c]; }
    if (rotZ) { c = Math.cos(rotZ); n = Math.sin(rotZ); [x, y] = [x * c - y * n, x * n + y * c]; }
    if (rotY) { c = Math.cos(rotY); n = Math.sin(rotY); [x, z] = [x * c + z * n, -x * n + z * c]; }
    v[o] = x; v[o + 1] = y; v[o + 2] = z;
  };
  for (const q of parts) for (let i = 0; i < q.n; i++) {
    rot(q.p, i * 3, true); rot(q.nr, i * 3, false);
    q.p[i * 3] += t[0]; q.p[i * 3 + 1] += t[1]; q.p[i * 3 + 2] += t[2];
  }
  return parts;
}
/** Centre on XZ and sit on y=0. */
export function ground(parts, center = false) {
  const b = bounds(parts);
  return xform(parts, { t: [-b.c[0], center ? -b.c[1] : -b.min[1], -b.c[2]] });
}

const docs = new Map();
export async function loadDoc(f) { if (!docs.has(f)) docs.set(f, await io.read(f)); return docs.get(f); }

export function readParts(doc, filter = () => true) {
  const parts = [];
  const scene = doc.getRoot().getDefaultScene() || doc.getRoot().listScenes()[0];
  const walk = (node, chain) => {
    const ch = [...chain, node.getName()];
    const mesh = node.getMesh();
    if (mesh) for (const pr of mesh.listPrimitives()) {
      if (pr.getMode() !== 4) continue;
      const mat = pr.getMaterial();
      const name = mat?.getName() ?? '';
      if (!filter(ch, name)) continue;
      const P = pr.getAttribute('POSITION'), N = pr.getAttribute('NORMAL'), T = pr.getAttribute('TEXCOORD_0'), C = pr.getAttribute('COLOR_0');
      const q = new Part(P.getCount()); q.name = name; q.node = ch.join('/'); q.mat = mat;
      const M = node.getWorldMatrix(), e = [0, 0, 0, 0];
      const det = M[0] * (M[5] * M[10] - M[6] * M[9]) - M[4] * (M[1] * M[10] - M[2] * M[9]) + M[8] * (M[1] * M[6] - M[2] * M[5]);
      for (let i = 0; i < q.n; i++) {
        P.getElement(i, e);
        for (let k = 0; k < 3; k++) q.p[i * 3 + k] = M[k] * e[0] + M[4 + k] * e[1] + M[8 + k] * e[2] + M[12 + k];
        if (N) { N.getElement(i, e); const x = M[0] * e[0] + M[4] * e[1] + M[8] * e[2], y = M[1] * e[0] + M[5] * e[1] + M[9] * e[2], z = M[2] * e[0] + M[6] * e[1] + M[10] * e[2], l = Math.hypot(x, y, z) || 1; q.nr.set([x / l, y / l, z / l], i * 3); }
        if (T) { T.getElement(i, e); q.uv[i * 2] = e[0]; q.uv[i * 2 + 1] = e[1]; }
        if (C) { C.getElement(i, e); q.col.set([e[0], e[1], e[2]], i * 3); }
      }
      const I = pr.getIndices();
      q.idx = I ? Uint32Array.from(I.getArray()) : Uint32Array.from({ length: q.n }, (_, i) => i);
      if (det < 0) for (let i = 0; i < q.idx.length; i += 3) { const t = q.idx[i]; q.idx[i] = q.idx[i + 1]; q.idx[i + 1] = t; }
      if (!N) computeNormals(q);
      if (mat) { const f = mat.getBaseColorFactor(); q.setColor(f.slice(0, 3)); q.rough = mat.getRoughnessFactor(); q.metal = mat.getMetallicFactor(); }
      parts.push(q);
    }
    node.listChildren().forEach((c) => walk(c, ch));
  };
  scene.listChildren().forEach((c) => walk(c, []));
  return parts;
}

export function computeNormals(q) {
  q.nr.fill(0);
  for (let t = 0; t < q.idx.length; t += 3) {
    const [a, b, c] = [q.idx[t] * 3, q.idx[t + 1] * 3, q.idx[t + 2] * 3], p = q.p;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2], vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
    for (const i of [a, b, c]) for (let k = 0; k < 3; k++) q.nr[i + k] += n[k];
  }
  for (let i = 0; i < q.n * 3; i += 3) { const l = Math.hypot(q.nr[i], q.nr[i + 1], q.nr[i + 2]) || 1; q.nr[i] /= l; q.nr[i + 1] /= l; q.nr[i + 2] /= l; }
}

/** Merge parts sharing material params. */
export function merge(parts) {
  const n = parts.reduce((a, q) => a + q.n, 0), m = parts.reduce((a, q) => a + q.idx.length, 0);
  const o = new Part(n), f = parts[0];
  Object.assign(o, { rough: f.rough, metal: f.metal, glow: f.glow, kind: f.kind, layer: f.layer, aux: [...f.aux], name: f.name, node: f.node, mat: f.mat });
  if (parts.some((q) => q.auxW)) o.auxW = new Float32Array(n);
  o.idx = new Uint32Array(m);
  let v = 0, i = 0;
  for (const q of parts) {
    o.p.set(q.p, v * 3); o.nr.set(q.nr, v * 3); o.col.set(q.col, v * 3); o.uv.set(q.uv, v * 2);
    if (o.auxW) o.auxW.set(q.auxW ?? new Float32Array(q.n).fill(q.aux[3]), v);
    for (let k = 0; k < q.idx.length; k++) o.idx[i + k] = q.idx[k] + v;
    v += q.n; i += q.idx.length;
  }
  return o;
}
export function group(parts, key = (q) => [q.layer, q.kind, q.glow, q.rough.toFixed(2), q.metal.toFixed(2), ...q.aux].join('|')) {
  const g = new Map();
  for (const q of parts) { if (!q.idx.length) continue; const k = key(q); if (!g.has(k)) g.set(k, []); g.get(k).push(q); }
  return [...g.values()].map(merge);
}

export function weld(q) {
  const map = new Map(), remap = new Uint32Array(q.n);
  for (let i = 0; i < q.n; i++) {
    const k = `${Math.round(q.p[i * 3] * 4000)},${Math.round(q.p[i * 3 + 1] * 4000)},${Math.round(q.p[i * 3 + 2] * 4000)},${Math.round(q.nr[i * 3] * 20)},${Math.round(q.nr[i * 3 + 1] * 20)},${Math.round(q.nr[i * 3 + 2] * 20)},${Math.round(q.uv[i * 2] * 2048)},${Math.round(q.uv[i * 2 + 1] * 2048)},${Math.round(q.col[i * 3] * 60)},${Math.round(q.col[i * 3 + 2] * 60)}`;
    let r = map.get(k); if (r === undefined) { r = i; map.set(k, i); } remap[i] = r;
  }
  return q.withIdx(q.idx.map((i) => remap[i]));
}

export function simplify(q, target, err = 0.02, opts = {}) {
  if (q.tris <= target) return q;
  const w = weld(q);
  const attr = new Float32Array(w.n * 5);
  for (let i = 0; i < w.n; i++) { attr.set(w.nr.subarray(i * 3, i * 3 + 3), i * 5); attr[i * 5 + 3] = w.uv[i * 2]; attr[i * 5 + 4] = w.uv[i * 2 + 1]; }
  const flags = opts.flags ?? ['Permissive'];
  const tw = w.layer >= 0 ? 1 : 0;
  let [idx] = MeshoptSimplifier.simplifyWithAttributes(w.idx, w.p, 3, attr, 5, [0.5, 0.5, 0.5, tw, tw], null, Math.floor(target) * 3, err, flags);
  if (idx.length > target * 3 * 1.6 && opts.sloppy) {
    const [s2] = MeshoptSimplifier.simplifySloppy(w.idx, w.p, 3, null, Math.floor(target) * 3, err * 4);
    if (s2.length > 30) idx = s2;
  }
  if (!idx.length) return null;
  return w.withIdx(idx);
}
export function lod(parts, target, err, opts) {
  const count = (l) => l.reduce((a, q) => a + q.tris, 0);
  const tot = count(parts);
  if (tot <= target) return parts;
  let res = parts, e = err, r = target / tot;
  for (let it = 0; it < (opts?.tries ?? 4); it++) {
    // spend the budget on the heavy parts first
    const cap = (target / parts.length) * 0.5;
    const heavy = parts.filter((q) => q.tris > cap).reduce((a, q) => a + q.tris, 0), light = tot - heavy;
    const k = Math.max(0.01, Math.min(1, ((target - light) / Math.max(1, heavy)) * (r / (target / tot))));
    res = parts.map((q) => (q.tris > cap ? simplify(q, Math.max(opts?.min ?? 24, q.tris * k), e, opts) : q)).filter(Boolean);
    const c = count(res);
    if (c < target * 1.25) break;
    e *= 2; r *= 0.8;
  }
  return res;
}
/** Rotate about Y so the principal axis of the footprint lies on Z. */
export function alignZ(parts) {
  const b = bounds(parts); let sxx = 0, szz = 0, sxz = 0;
  for (const q of parts) for (let i = 0; i < q.n; i += 3) { const x = q.p[i * 3] - b.c[0], z = q.p[i * 3 + 2] - b.c[2]; sxx += x * x; szz += z * z; sxz += x * z; }
  let a = 0.5 * Math.atan2(2 * sxz, sxx - szz); // angle of major axis from +x toward +z
  // refine: minimise footprint width
  let best = a, bw = 1e18;
  const pts = []; for (const q of parts) for (let i = 0; i < q.n; i += 7) pts.push([q.p[i * 3] - b.c[0], q.p[i * 3 + 2] - b.c[2]]);
  for (let d = -0.3; d <= 0.3; d += 0.002) {
    const t = a + d, c = Math.cos(t), s = Math.sin(t); let lo = 1e18, hi = -1e18;
    for (const [x, z] of pts) { const w = -x * s + z * c; if (w < lo) lo = w; if (w > hi) hi = w; }
    if (hi - lo < bw) { bw = hi - lo; best = t; }
  }
  // major axis (cos, sin) in (x,z) -> (0,1)
  return xform(parts, { rotY: best - Math.PI / 2 });
}

/** Connected components (by position) of a part. */
export function components(q) {
  const remap = MeshoptSimplifier.generatePositionRemap(q.p, 3);
  const par = Int32Array.from({ length: q.n }, (_, i) => i);
  const find = (a) => { while (par[a] !== a) { par[a] = par[par[a]]; a = par[a]; } return a; };
  for (let t = 0; t < q.idx.length; t += 3) { const a = find(remap[q.idx[t]]); par[find(remap[q.idx[t + 1]])] = a; par[find(remap[q.idx[t + 2]])] = find(a); }
  const g = new Map();
  for (let t = 0; t < q.idx.length; t += 3) { const r = find(remap[q.idx[t]]); let l = g.get(r); if (!l) g.set(r, (l = [])); l.push(q.idx[t], q.idx[t + 1], q.idx[t + 2]); }
  return [...g.values()].map((l) => Uint32Array.from(l));
}
export function idxBounds(q, idx) {
  const min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
  for (const i of idx) for (let k = 0; k < 3; k++) { const v = q.p[i * 3 + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  return { min, max, size: max.map((v, k) => v - min[k]), c: max.map((v, k) => (v + min[k]) / 2) };
}

// ---------- textures ----------
export const TS = 512;
export async function raw(img, size = TS) {
  const { data } = await sharp(img).resize(size, size, { fit: 'fill' }).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  return new Uint8Array(data.buffer, data.byteOffset, data.length).slice();
}
const solid = (r, g, b, a = 255) => { const d = new Uint8Array(TS * TS * 4); for (let i = 0; i < d.length; i += 4) { d[i] = r; d[i + 1] = g; d[i + 2] = b; d[i + 3] = a; } return d; };
export { solid };

/** Layer store. albedo RGBA; data = (nx, ny, rough, metal). */
export class Layers {
  constructor() { this.list = []; this.keys = new Map(); }
  add(key, alb, dat) {
    if (this.keys.has(key)) return this.keys.get(key);
    const i = this.list.length; this.list.push({ key, alb, dat }); this.keys.set(key, i); return i;
  }
  async fromFiles(key, f) {
    if (this.keys.has(key)) return this.keys.get(key);
    const alb = f.alb ? (f.alb instanceof Uint8Array && f.alb.length === TS * TS * 4 ? f.alb : await raw(f.alb)) : solid(255, 255, 255);
    const nor = f.nor ? await raw(f.nor) : null, arm = f.arm ? await raw(f.arm) : null;
    const rough = f.rough ? await raw(f.rough) : null, ao = f.ao ? await raw(f.ao) : null, met = f.metal ? await raw(f.metal) : null, op = f.op ? await raw(f.op) : null;
    const dat = solid(128, 128, (f.r ?? 0.7) * 255, (f.m ?? 0) * 255);
    const aoK = f.aoK ?? 0.8;
    for (let i = 0; i < alb.length; i += 4) {
      if (nor) { dat[i] = nor[i]; dat[i + 1] = nor[i + 1]; }
      let o = 1;
      if (arm) { dat[i + 2] = arm[i + 1] * (f.rs ?? 1); dat[i + 3] = arm[i + 2] * (f.ms ?? 1); if (f.armAO !== false) o = arm[i] / 255; }
      if (rough) dat[i + 2] = rough[i];
      if (met) dat[i + 3] = met[i];
      if (ao) o = ao[i] / 255;
      const k = 1 - aoK + aoK * o;
      alb[i] *= k; alb[i + 1] *= k; alb[i + 2] *= k;
      if (op) alb[i + 3] = op[i]; else if (!f.keepA) alb[i + 3] = 255;
    }
    f.edit?.(alb, dat);
    return this.add(key, alb, dat);
  }
  async fromMat(key, mat, o = {}) {
    if (this.keys.has(key)) return this.keys.get(key);
    const im = (t) => (t ? Buffer.from(t.getImage()) : null);
    const arm = mat.getMetallicRoughnessTexture(), occ = mat.getOcclusionTexture();
    const mode = mat.getAlphaMode();
    return this.fromFiles(key, {
      alb: im(mat.getBaseColorTexture()), nor: im(mat.getNormalTexture()), arm: im(arm), ao: occ && occ !== arm ? im(occ) : null,
      armAO: !!occ && occ === arm, rs: mat.getRoughnessFactor(), ms: mat.getMetallicFactor(), r: mat.getRoughnessFactor(), m: mat.getMetallicFactor(),
      keepA: mode !== 'OPAQUE', ...o,
    });
  }
  async write(dir, name) {
    // sheets of 4x4 layers; data alpha stored in a separate grey sheet to dodge premultiplication
    const per = 16, sheets = [];
    for (let s = 0; s * per < this.list.length; s++) {
      const L = this.list.slice(s * per, s * per + per), cols = 4, rows = Math.ceil(L.length / cols), W = cols * TS, H = rows * TS;
      const A = Buffer.alloc(W * H * 3), AA = Buffer.alloc(W * H), D = Buffer.alloc(W * H * 3), DA = Buffer.alloc(W * H);
      L.forEach((l, j) => {
        const ox = (j % cols) * TS, oy = Math.floor(j / cols) * TS;
        for (let y = 0; y < TS; y++) for (let x = 0; x < TS; x++) {
          const i = (y * TS + x) * 4, o = (oy + y) * W + ox + x;
          for (let k = 0; k < 3; k++) { A[o * 3 + k] = l.alb[i + k]; D[o * 3 + k] = l.dat[i + k]; }
          AA[o] = l.alb[i + 3]; DA[o] = l.dat[i + 3];
        }
      });
      const M = Buffer.alloc(W * H * 3);
      for (let i = 0; i < W * H; i++) { M[i * 3] = AA[i]; M[i * 3 + 1] = DA[i]; M[i * 3 + 2] = 0; }
      const base = `${name}${s}`;
      await sharp(A, { raw: { width: W, height: H, channels: 3 } }).webp({ quality: 86 }).toFile(`${dir}/${base}_a.webp`);
      await sharp(D, { raw: { width: W, height: H, channels: 3 } }).webp({ quality: 88 }).toFile(`${dir}/${base}_n.webp`);
      await sharp(M, { raw: { width: W, height: H, channels: 3 } }).webp({ quality: 85 }).toFile(`${dir}/${base}_m.webp`);
      sheets.push(base);
    }
    return { size: TS, count: this.list.length, sheets, keys: this.list.map((l) => l.key) };
  }
}

/** Pack several source materials into one layer as tiles. Returns uv remap per key. */
export async function atlasLayer(layers, key, entries) {
  // entries: [{id, alb, dat, w}] ; simple shelf: first gets most space
  const alb = solid(128, 128, 128), dat = solid(128, 128, 180, 0), rects = {};
  const n = entries.length;
  let cells;
  if (n === 1) cells = [[0, 0, 1, 1]];
  else if (n === 2) cells = [[0, 0, 0.5, 1], [0.5, 0, 0.5, 1]];
  else if (n <= 4) cells = [[0, 0, .5, .5], [.5, 0, .5, .5], [0, .5, .5, .5], [.5, .5, .5, .5]];
  else { const g = Math.ceil(Math.sqrt(n)); cells = entries.map((_, i) => [(i % g) / g, Math.floor(i / g) / g, 1 / g, 1 / g]); }
  if (entries.cells) cells = entries.cells;
  for (let e = 0; e < n; e++) {
    const [x, y, w, h] = cells[e].map((v) => Math.round(v * TS));
    for (const [src, dst] of [[entries[e].alb, alb], [entries[e].dat, dat]]) {
      // resize each channel set without premultiply issues
      const rgb = Buffer.alloc(TS * TS * 3), a = Buffer.alloc(TS * TS);
      for (let i = 0; i < TS * TS; i++) { rgb[i * 3] = src[i * 4]; rgb[i * 3 + 1] = src[i * 4 + 1]; rgb[i * 3 + 2] = src[i * 4 + 2]; a[i] = src[i * 4 + 3]; }
      const r2 = await sharp(rgb, { raw: { width: TS, height: TS, channels: 3 } }).resize(w, h, { fit: 'fill' }).raw().toBuffer();
      const a2 = await sharp(a, { raw: { width: TS, height: TS, channels: 1 } }).resize(w, h, { fit: 'fill' }).extractChannel(0).raw().toBuffer();
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) { const s = j * w + i, d = ((y + j) * TS + x + i) * 4; dst[d] = r2[s * 3]; dst[d + 1] = r2[s * 3 + 1]; dst[d + 2] = r2[s * 3 + 2]; dst[d + 3] = a2[s]; }
    }
    rects[entries[e].id] = [(x + 1) / TS, (y + 1) / TS, (w - 2) / TS, (h - 2) / TS];
  }
  return { layer: layers.add(key, alb, dat), rects };
}
export function remapUV(q, r) {
  for (let i = 0; i < q.n; i++) {
    const u = Math.min(1, Math.max(0, q.uv[i * 2])), v = Math.min(1, Math.max(0, q.uv[i * 2 + 1]));
    q.uv[i * 2] = r[0] + u * r[2]; q.uv[i * 2 + 1] = r[1] + v * r[3];
  }
}
/** Build a temp layer from a material. */
export async function matTex(mat, o = {}) { const L = new Layers(); await L.fromMat('t', mat, o); return L.list[0]; }

// ---------- output ----------
const toS = (c) => { c = Math.min(1, Math.max(0, c)); return Math.round(255 * (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055)); };
export class Pack {
  constructor() { this.chunks = []; this.off = 0; this.meta = { models: {} }; }
  blob(u8) { const pad = (4 - (u8.length % 4)) % 4; const o = this.off; this.chunks.push(Buffer.from(u8.buffer, u8.byteOffset, u8.length), Buffer.alloc(pad)); this.off += u8.length + pad; return [o, u8.length]; }
  mesh(parts) {
    parts = parts.filter((q) => q && q.idx.length);
    const b = bounds(parts);
    const n = parts.reduce((a, q) => a + q.n, 0), m = parts.reduce((a, q) => a + q.idx.length, 0);
    const S = 28, buf = new ArrayBuffer(n * S), dv = new DataView(buf), idx = new Uint32Array(m);
    let v = 0, ii = 0;
    const ext = b.size.map((s) => Math.max(s, 1e-3));
    for (const q of parts) {
      for (let i = 0; i < q.n; i++) {
        const o = (v + i) * S;
        for (let k = 0; k < 3; k++) { dv.setUint16(o + k * 2, Math.round(((q.p[i * 3 + k] - b.min[k]) / ext[k]) * 65535), true); dv.setInt8(o + 8 + k, Math.round(q.nr[i * 3 + k] * 127)); dv.setUint8(o + 16 + k, toS(q.col[i * 3 + k])); }
        dv.setInt16(o + 6, q.layer, true);
        dv.setUint8(o + 11, q.kind);
        dv.setInt16(o + 12, Math.max(-32768, Math.min(32767, Math.round(q.uv[i * 2] * 4096))), true);
        dv.setInt16(o + 14, Math.max(-32768, Math.min(32767, Math.round(q.uv[i * 2 + 1] * 4096))), true);
        dv.setUint8(o + 19, q.glow);
        dv.setUint8(o + 20, Math.round(Math.min(1, q.rough) * 255)); dv.setUint8(o + 21, Math.round(Math.min(1, q.metal) * 255));
        dv.setUint8(o + 22, q.aux[2]); dv.setUint8(o + 23, Math.round(Math.min(1, q.auxW ? q.auxW[i] : q.aux[3]) * 255));
        dv.setInt16(o + 24, Math.round(q.aux[0] * 500), true); dv.setInt16(o + 26, Math.round(q.aux[1] * 500), true);
      }
      for (let k = 0; k < q.idx.length; k++) idx[ii + k] = q.idx[k] + v;
      v += q.n; ii += q.idx.length;
    }
    const [remap, cnt] = MeshoptEncoder.reorderMesh(idx, true, false);
    const src = new Uint8Array(buf), dst = new Uint8Array(cnt * S);
    for (let i = 0; i < n; i++) if (remap[i] !== 0xffffffff) dst.set(src.subarray(i * S, i * S + S), remap[i] * S);
    return { n: cnt, m, min: b.min.map((x) => +x.toFixed(4)), ext: ext.map((x) => +x.toFixed(4)),
      v: this.blob(MeshoptEncoder.encodeGltfBuffer(dst, cnt, S, 'ATTRIBUTES', 0)), i: this.blob(MeshoptEncoder.encodeGltfBuffer(new Uint8Array(idx.buffer), m, 4, 'TRIANGLES', 0)) };
  }
  add(id, hi, lo, extra = {}) {
    const b = bounds(hi);
    this.meta.models[id] = { hi: this.mesh(hi), lo: this.mesh(lo), ...extra };
    console.log(id.padEnd(14), String(hi.reduce((a, q) => a + q.tris, 0)).padStart(6), String(lo.reduce((a, q) => a + q.tris, 0)).padStart(6), b.size.map((s) => s.toFixed(2)).join(' x '));
  }
  write(file) {
    let js = Buffer.from(JSON.stringify(this.meta));
    js = Buffer.concat([js, Buffer.alloc((4 - (js.length % 4)) % 4, 32)]);
    const h = Buffer.alloc(4); h.writeUInt32LE(js.length);
    const out = zlib.gzipSync(Buffer.concat([h, js, ...this.chunks]), { level: 9 });
    fs.writeFileSync(file, out);
    console.log(file, (out.length / 1e6).toFixed(2), 'MB');
  }
}
