import * as THREE from 'three';
import { Builder, beamShape, inRing, nearest, type Ring, type V3 } from './geo';
import { place, shapes } from './interior';
import { L } from './assets';
import { clamp, rng, smooth, type Fabric } from './config';

/** A height field in an oriented frame; shared by rubble piles and crater bowls. */
export class HeightPatch {
  h: Float32Array; base: Float32Array;
  /** 0..1 growth. */
  grow = 1;
  constructor(public cx: number, public cz: number, public c: number, public s: number, public hx: number, public hz: number, public nx: number, public nz: number) {
    this.h = new Float32Array((nx + 1) * (nz + 1)); this.base = new Float32Array((nx + 1) * (nz + 1));
  }
  get radius() { return Math.hypot(this.hx, this.hz); }
  lx(i: number) { return -this.hx + (2 * this.hx * i) / this.nx; }
  lz(j: number) { return -this.hz + (2 * this.hz * j) / this.nz; }
  wx(x: number, z: number) { return this.cx + x * this.c - z * this.s; }
  wz(x: number, z: number) { return this.cz + x * this.s + z * this.c; }
  private sample(a: Float32Array, x: number, z: number) {
    const dx = x - this.cx, dz = z - this.cz;
    const u = ((dx * this.c + dz * this.s + this.hx) / (2 * this.hx)) * this.nx, v = ((-dx * this.s + dz * this.c + this.hz) / (2 * this.hz)) * this.nz;
    if (u < 0 || v < 0 || u >= this.nx || v >= this.nz) return NaN;
    const i = u | 0, j = v | 0, fu = u - i, fv = v - j, k = j * (this.nx + 1) + i, w = this.nx + 1;
    return (a[k] * (1 - fu) + a[k + 1] * fu) * (1 - fv) + (a[k + w] * (1 - fu) + a[k + w + 1] * fu) * fv;
  }
  offset(x: number, z: number) { const o = this.sample(this.h, x, z); return o === o ? o * this.grow : 0; }
  /** World height, or NaN outside / where flat. */
  at(x: number, z: number) {
    const o = this.sample(this.h, x, z);
    if (!(Math.abs(o) > 0.03)) return NaN;
    return this.sample(this.base, x, z) + o * this.grow;
  }
}

function vnoise(x: number, z: number, seed: number) {
  const h = (i: number, j: number) => { const v = Math.sin(i * 127.1 + j * 311.7 + seed * 74.7) * 43758.5453; return v - Math.floor(v); };
  const i = Math.floor(x), j = Math.floor(z); let u = x - i, v = z - j;
  u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - v) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * v;
}
export const fbm2 = (x: number, z: number, seed: number) => vnoise(x, z, seed) * 0.55 + vnoise(x * 2.1, z * 2.1, seed + 1) * 0.3 + vnoise(x * 4.3, z * 4.3, seed + 2) * 0.15;

export interface PileSpec {
  cx: number; cz: number; c: number; s: number;
  /** Footprint in the patch frame, or null for a round heap. */
  ring: Ring | null;
  hx: number; hz: number;
  height: number; spill: number;
  fabric: Fabric; face: THREE.Color; core: THREE.Color;
  char: number; glow: THREE.Color | null; frost?: boolean;
  /** Leave jagged wall stumps standing. */
  stumps: boolean;
  seed: number;
  /** Shift the heap's mass along local x (toppled towers). */
  bias?: number;
  /** Talus banked against a wall at local z = -hz, sloping out toward +z. */
  talus?: boolean;
}

export interface Pile { patch: HeightPatch; group: THREE.Group; mound: THREE.Mesh; bits: THREE.Mesh; owner: number; born: number; target: number; height: number }

const BEAM = beamShape();

export function buildPile(sp: PileSpec, ground: (x: number, z: number) => number, mat: THREE.Material, bitMat: THREE.Material, detail: number, shadows: boolean): Pile {
  const r = rng(sp.seed);
  const HX = sp.hx + sp.spill, HZ = sp.hz + sp.spill;
  const cell = clamp(Math.max(HX, HZ) / (26 * Math.max(0.6, detail)), 0.35, 2.5);
  const nx = Math.max(8, Math.ceil((2 * HX) / cell)), nz = Math.max(8, Math.ceil((2 * HZ) / cell));
  const P = new HeightPatch(sp.cx, sp.cz, sp.c, sp.s, HX, HZ, nx, nz);
  const inner = Math.max(1.5, Math.min(sp.hx, sp.hz));
  const fs = clamp(inner / 6, 0.35, 1.5);
  // a few overlapping mounds
  const mounds = Array.from({ length: sp.ring ? 5 : 3 }, () => [(r() - 0.5) * sp.hx * 1.1, sp.talus ? -sp.hz + r() * sp.hz * 0.5 : (r() - 0.5) * sp.hz * 1.1, 0.5 + r() * 0.5, 0.6 + r() * 0.5]);
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = P.lx(i), z = P.lz(j), k = j * (nx + 1) + i;
    P.base[k] = ground(P.wx(x, z), P.wz(x, z));
    const n = fbm2(x / (7 * fs) + 10, z / (7 * fs) + 10, sp.seed % 97);
    const n2 = fbm2(x / (1.8 * fs) + 30, z / (1.8 * fs) + 30, (sp.seed % 89) + 5);
    let t: number;
    if (sp.ring) {
      const d = nearest(sp.ring, x, z).d, sd = inRing(sp.ring, x, z) ? d : -d;
      t = clamp((sd + sp.spill * (0.4 + n * 0.8)) / (sp.spill + inner * 0.8), 0, 1);
      t = Math.pow(t, 1.2) * 0.8;
    } else if (sp.talus) {
      const out = (z + sp.hz) / (2 * sp.hz + sp.spill * (0.3 + n));
      const across = Math.abs(x) / (sp.hx + sp.spill * (0.2 + n * 0.8));
      t = clamp(1 - Math.hypot(across, Math.max(0, out) * (1 + across * 0.3)), 0, 1);
      t = Math.pow(t, 0.9) * (z < -sp.hz ? clamp(1 + (z + sp.hz) / 1.0, 0, 1) : 1);
    } else {
      t = Math.pow(clamp(1 - Math.hypot(x / (sp.hx + sp.spill * (n + 0.2)), z / (sp.hz + sp.spill * (n + 0.2))), 0, 1), 1.1);
    }
    let bump = 0;
    for (const [mx, mz, ms, mh] of mounds) {
      const d = Math.hypot((x - mx) / (sp.hx * ms + 1), (z - mz) / (sp.hz * ms + 1));
      bump = Math.max(bump, mh * clamp(1 - d, 0, 1));
    }
    let h = sp.height * (t * (0.6 + 0.5 * n) + bump * 0.45 * smooth(0, 0.3, t)) + (n2 - 0.5) * Math.min(1, sp.height * 0.35) * smooth(0, 0.4, t);
    if (sp.bias) h *= clamp(1 - (x / HX) * sp.bias, 0.3, 1.5);
    if (Math.min(i, j, nx - i, nz - j) === 0) h = 0;
    P.h[k] = Math.max(0, h);
  }

  const b = new Builder();
  const y0 = ground(sp.cx, sp.cz);
  const moundCol = sp.core.clone().lerp(new THREE.Color(0x9c968c), sp.fabric === 'brick' ? 0.55 : 0.4);
  if (sp.frost) moundCol.lerp(new THREE.Color(0xc8d8e4), 0.5);
  b.mat(sp.fabric === 'wood' ? L.debris : L.rubble, moundCol, 0.7);
  if (sp.glow) b.glowCol(sp.glow);
  const W = nx + 1;
  const Y = (i: number, j: number) => { const k = j * W + i; return P.base[k] - y0 + P.h[k] - (P.h[k] < 0.04 ? 0.15 : 0); };
  const dx = (2 * HX) / nx, dz = (2 * HZ) / nz;
  const vert = (i: number, j: number) => {
    const k = j * W + i, x = P.lx(i), z = P.lz(j);
    const hl = Y(Math.max(0, i - 1), j), hr = Y(Math.min(nx, i + 1), j), hd = Y(i, Math.max(0, j - 1)), hu = Y(i, Math.min(nz, j + 1));
    let ax = (hl - hr) / (2 * dx), az = (hd - hu) / (2 * dz);
    const l = Math.hypot(ax, 1, az); ax /= l; az /= l;
    const cav = (hl + hr + hd + hu) / 4 - Y(i, j);
    b.char = sp.char * 0.6 * fbm2(x / 6, z / 6, 3);
    b.glow = sp.glow ? smooth(0.5, 0.75, fbm2(x / 5, z / 5, 9)) * smooth(0.2, 1, P.h[k] / sp.height) : 0;
    const tone = 0.85 + 0.3 * fbm2(x / 3, z / 3, 21);
    b.rgb(moundCol.r * tone, moundCol.g * tone, moundCol.b * tone);
    b.v(x * sp.c - z * sp.s, Y(i, j), x * sp.s + z * sp.c, ax * sp.c - az * sp.s, 1 / l, ax * sp.s + az * sp.c, 0, 0, clamp(1 - (cav / cell) * 2, 0.65, 1));
  };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * W + i;
    if (P.h[k] + P.h[k + 1] + P.h[k + W] + P.h[k + W + 1] < 0.03) continue;
    vert(i, j); vert(i, j + 1); vert(i + 1, j + 1);
    vert(i, j); vert(i + 1, j + 1); vert(i + 1, j);
  }
  const mound = new THREE.Mesh(b.build(), mat);

  // loose debris, laid along the slope of the heap
  const d = new Builder();
  const S = shapes();
  if (sp.glow) d.glowCol(sp.glow);
  let covered = 0; for (const h of P.h) if (h > 0.05) covered++;
  const area = covered * dx * dz;
  const scale = clamp(0.4 + sp.height * 0.22, 0.5, 2.2) * (sp.talus ? 0.75 : 1);
  const count = Math.floor(clamp((area * 6) / (scale * scale), 150, 1600) * detail);
  const yaw0 = -Math.atan2(sp.s, sp.c);
  const face = sp.fabric === 'glass' || sp.fabric === 'metal' ? sp.core : sp.face.clone().lerp(sp.core, 0.35);
  const grey = new THREE.Color(0xa29c92);
  const off = (x: number, z: number) => P.offset(sp.cx + x, sp.cz + z);
  let placed = 0, beams = 0;
  for (let i = 0; placed < count && i < count * 4; i++) {
    const x = (r() * 2 - 1) * HX, z = (r() * 2 - 1) * HZ;
    const wx = P.wx(x, z), wz = P.wz(x, z), lx = wx - sp.cx, lz = wz - sp.cz;
    const o = P.offset(wx, wz);
    if (sp.talus && z < -sp.hz) continue;
    const loose = o < 0.06;
    if (loose && r() < 0.9) continue;
    placed++;
    const gy = ground(wx, wz) - y0 + o;
    const e = 0.6, sx = (off(lx + e, lz) - off(lx - e, lz)) / (2 * e), sz = (off(lx, lz + e) - off(lx, lz - e)) / (2 * e);
    const big = r() ** 3, roll = r();
    d.char = sp.char * r() * 0.8; d.glow = sp.glow && r() < 0.12 ? 1 : 0;
    const tone = 0.8 + r() * 0.35;
    const setc = (layer: number, c: THREE.Color, tint = 0.75) => { d.mat(layer, c, tint, 0.8 + r() * 0.2); d.rgb(c.r * tone, c.g * tone, c.b * tone); };
    const lay = (shape: (typeof S.rock)[0], ax: number, ay: number, az: number, jit: number, sink = 0.3) => {
      _up.set(-sx, 1, -sz).normalize();
      _q1.setFromUnitVectors(_Y, _up);
      _q2.setFromEuler(_eu.set((r() - 0.5) * jit, r() * 6.3, (r() - 0.5) * jit, 'YXZ'));
      _mx.compose(_pv.set(lx, gy + ay * (1 - sink * 2) * 0.8, lz), _q1.multiply(_q2), _sv.set(ax, ay, az));
      d.stamp(shape, _mx);
    };
    const lim = loose ? 0.35 : 1;
    if (sp.fabric === 'wood') {
      if (roll < 0.6) { setc(L.wood, r() < 0.4 ? face : _wood, 0.7); lay(S.plank[i % 3], (0.6 + r() * 1.4) * (loose ? 0.5 : 1), 1.6, 1.2, 0.7); }
      else { setc(L.plaster, face, 0.85); const s = (0.3 + big * 1.2) * lim; lay(S.slab[i % 5], s, 0.8, s, 0.8); }
      continue;
    }
    if (sp.fabric === 'brick' && roll < 0.45) {
      setc(L.brick, r() < 0.5 ? sp.core : r() < 0.6 ? _brick2 : moundCol, 0.8);
      if (big > 0.75 && !loose) { const s = (0.15 + big * 0.3) * Math.min(scale, 1.5); lay(S.block[i % 5], s * 1.3, s * 0.55, s, 0.9); }
      else { const s = 0.1 + r() * 0.07; lay(S.brick[i % 3], s, s * 1.1, s, 1.2); }
      continue;
    }
    if (roll < (sp.fabric === 'brick' ? 0.6 : 0.16) && !loose) {
      // broken floor or wall plate
      const s = (0.3 + big * (sp.talus ? 0.8 : 1.3)) * scale;
      const outer = r() < 0.4;
      setc(outer ? L.cracked : L.concrete, outer ? face : grey, 0.8);
      lay(S.slab[i % 5], s * 0.8, clamp(1 + s * 0.6, 1, 2.4), s * (0.5 + r() * 0.4), 0.6 + r() * 0.8, 0.25);
      if (s > 1.2 && r() < 0.5) {
        d.char = 0; d.glow = 0; d.mat(L.rust, 0x7a5a4c, 0.6);
        for (let q = 0; q < 4; q++) {
          const a = r() * 6.3, ex = lx + Math.cos(a) * s, ez = lz + Math.sin(a) * s;
          d.tube([[lx, gy, lz], [ex, gy + 0.2 + r() * 0.4, ez], [ex + Math.cos(a) * 0.5, gy + r() * 0.9, ez + Math.sin(a) * 0.5]], 0.025);
        }
      }
    } else if (roll > 0.975 && sp.height > 1.5 && !sp.talus && !loose && beams++ < (sp.ring ? 10 : 2)) {
      setc(L.rust, _steel, 0.8);
      const s = (1 + r() * 2) * Math.min(1.5, scale);
      place(d, BEAM, lx, gy + s * 0.15, lz, s, 1.5 + s * 0.4, 1.5 + s * 0.4, r() * 3, r() < 0.5 ? yaw0 + r() : r() * 6.3, 0.15 + r() * 0.6);
    } else if (roll > 0.965 && roll <= 0.975 && sp.height > 1.2 && !sp.talus && !loose && beams < 14) {
      beams += 0.5;
      setc(L.concrete, grey, 0.8);
      const s = (0.8 + r() * 1.6) * Math.min(scale, 1.6);
      lay(S.block[i % 5], s * 0.7, 0.4 * Math.min(scale, 1.5), 0.4 * Math.min(scale, 1.5), 1.0);
    } else if (roll > 0.95 && !loose) {
      setc(L.wood, _wood, 0.6); lay(S.plank[i % 3], 0.6 + r(), 1.5, 1.2, 0.8);
    } else {
      const s = (0.06 + big * (sp.talus ? 0.28 : 0.4)) * (0.6 + scale * 0.6) * (loose ? 0.6 : 1);
      setc(L.broken, r() < 0.35 ? face : r() < 0.5 ? sp.core : grey, 0.75);
      lay(r() < 0.5 ? S.block[i % 5] : S.rock[i % 6], s * 1.3, s, s, 1.4);
    }
  }
  // wall stumps
  if (sp.stumps && sp.ring && sp.fabric !== 'glass') {
    const ring = sp.ring;
    for (let e = 0; e < ring.length; e++) {
      const a = ring[e], c = ring[(e + 1) % ring.length];
      const len = Math.hypot(c[0] - a[0], c[1] - a[1]);
      if (len < 3) continue;
      const tx = (c[0] - a[0]) / len, tz = (c[1] - a[1]) / len;
      const segs = Math.floor(len / 0.8);
      const peak = sp.height * (0.8 + r() * 1.4) + 1.5;
      const keep = r();
      if (keep < 0.35) continue;
      const W3 = (u: number, y: number, o: number): V3 => { const x = a[0] + tx * u + tz * o, z = a[1] + tz * u - tx * o; return [x * sp.c - z * sp.s, y, x * sp.s + z * sp.c]; };
      const hAt = (u: number) => {
        const corner = Math.max(1 - u / (len * 0.45), 1 - (len - u) / (len * 0.3), 0);
        return peak * Math.pow(corner, 1.5) * (0.6 + 0.6 * fbm2(u / 3, e * 7, sp.seed % 50));
      };
      let prev = hAt(0);
      for (let q = 0; q < segs; q++) {
        const u0 = (q / segs) * len, u1 = ((q + 1) / segs) * len;
        const h1 = Math.max(0, hAt(u1) + (r() - 0.5) * 0.9), h0 = prev; prev = h1;
        if (h0 < 0.6 && h1 < 0.6) continue;
        const g = ground(P.wx(a[0] + tx * u0, a[1] + tz * u0), P.wz(a[0] + tx * u0, a[1] + tz * u0)) - y0;
        const yb = g - 0.5, ya = g + h0, yc = g + h1, T = 0.35;
        d.glow = 0; d.char = sp.char * 0.6;
        const lay = sp.fabric === 'brick' ? L.brick : sp.fabric === 'wood' ? L.wood : L.cracked;
        d.mat(lay, sp.fabric === 'brick' ? sp.core : face, 0.8);
        d.quad(W3(u0, yb, 0), W3(u1, yb, 0), W3(u1, yc, 0), W3(u0, ya, 0), [0.6, 0.6, 1, 1]);
        d.mat(L.plaster, 0x8a847a, 0.8);
        d.quad(W3(u1, yb, T), W3(u0, yb, T), W3(u0, ya, T), W3(u1, yc, T), [0.5, 0.5, 0.9, 0.9]);
        d.mat(sp.fabric === 'brick' ? L.brick : L.broken, sp.core, 0.5);
        d.quad(W3(u0, ya, 0), W3(u1, yc, 0), W3(u1, yc, T), W3(u0, ya, T));
        if (q === 0 || hAt(u0) < 0.01) d.quad(W3(u0, yb, T), W3(u0, yb, 0), W3(u0, ya, 0), W3(u0, ya, T));
        if (q === segs - 1) d.quad(W3(u1, yb, 0), W3(u1, yb, T), W3(u1, yc, T), W3(u1, yc, 0));
      }
    }
  }
  const bits = new THREE.Mesh(d.build(), bitMat);
  for (const m of [mound, bits]) { m.castShadow = shadows; m.receiveShadow = true; }
  const group = new THREE.Group();
  group.add(mound, bits);
  group.position.set(sp.cx, y0, sp.cz);
  group.name = 'destruction-rubble';
  return { patch: P, group, mound, bits, owner: -1, born: 0, target: 1, height: sp.height };
}
const _wood = new THREE.Color(0x9a8068), _steel = new THREE.Color(0x6a625c), _brick2 = new THREE.Color(0x8c6450);
const _up = new THREE.Vector3(), _Y = new THREE.Vector3(0, 1, 0), _q1 = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _eu = new THREE.Euler(), _mx = new THREE.Matrix4(), _pv = new THREE.Vector3(), _sv = new THREE.Vector3();
