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
}

export interface Pile { patch: HeightPatch; group: THREE.Group; mound: THREE.Mesh; bits: THREE.Mesh; owner: number; born: number; target: number; height: number }

const BEAM = beamShape();

export function buildPile(sp: PileSpec, ground: (x: number, z: number) => number, mat: THREE.Material, bitMat: THREE.Material, detail: number, shadows: boolean): Pile {
  const r = rng(sp.seed);
  const HX = sp.hx + sp.spill, HZ = sp.hz + sp.spill;
  const cell = clamp(Math.max(HX, HZ) / (22 * Math.max(0.6, detail)), 0.6, 3);
  const nx = Math.max(6, Math.ceil((2 * HX) / cell)), nz = Math.max(6, Math.ceil((2 * HZ) / cell));
  const P = new HeightPatch(sp.cx, sp.cz, sp.c, sp.s, HX, HZ, nx, nz);
  const inner = Math.max(2, Math.min(sp.hx, sp.hz));
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = P.lx(i), z = P.lz(j), k = j * (nx + 1) + i;
    P.base[k] = ground(P.wx(x, z), P.wz(x, z));
    let sd: number; // positive inside
    if (sp.ring) { const d = nearest(sp.ring, x, z).d; sd = inRing(sp.ring, x, z) ? d : -d; }
    else sd = (1 - Math.hypot(x / sp.hx, z / sp.hz)) * inner;
    const n = fbm2(x / 9 + 10, z / 9 + 10, sp.seed % 97);
    const n2 = fbm2(x / 2.5, z / 2.5, (sp.seed % 89) + 5);
    const t = clamp((sd + sp.spill * (0.5 + n * 0.6)) / (sp.spill + inner * 0.8), 0, 1);
    let h = sp.height * Math.pow(t, 1.3) * (0.55 + 0.9 * n) + (n2 - 0.5) * Math.min(1.2, sp.height * 0.3) * t;
    if (sp.bias) h *= clamp(1 - (x / HX) * sp.bias, 0.3, 1.5);
    const edge = Math.min(i, j, nx - i, nz - j);
    if (edge === 0) h = 0;
    P.h[k] = Math.max(0, h);
  }

  // mound
  const b = new Builder();
  const y0 = ground(sp.cx, sp.cz);
  const moundCol = sp.core.clone().lerp(new THREE.Color(0xa39c92), 0.6);
  if (sp.frost) moundCol.lerp(new THREE.Color(0xc8d8e4), 0.5);
  b.mat(sp.fabric === 'wood' ? L.debris : L.rubble, moundCol, sp.fabric === 'brick' ? 0.45 : 0.6);
  if (sp.glow) b.glowCol(sp.glow);
  const W = nx + 1;
  const Y = (i: number, j: number) => { const k = j * W + i; return P.base[k] - y0 + P.h[k] - (P.h[k] < 0.05 ? 0.25 : 0); };
  const vert = (i: number, j: number) => {
    const k = j * W + i, x = P.lx(i), z = P.lz(j);
    const hl = Y(Math.max(0, i - 1), j), hr = Y(Math.min(nx, i + 1), j), hd = Y(i, Math.max(0, j - 1)), hu = Y(i, Math.min(nz, j + 1));
    const dx = (2 * HX) / nx, dz = (2 * HZ) / nz;
    let ax = (hl - hr) / (2 * dx), az = (hd - hu) / (2 * dz);
    const l = Math.hypot(ax, 1, az); ax /= l; az /= l;
    const cav = (hl + hr + hd + hu) / 4 - Y(i, j);
    b.char = sp.char * (0.5 + fbm2(x / 6, z / 6, 3));
    b.glow = sp.glow ? smooth(0.45, 0.7, fbm2(x / 5, z / 5, 9)) * smooth(0.2, 1, P.h[k] / sp.height) : 0;
    const wx = x * sp.c - z * sp.s, wz = x * sp.s + z * sp.c;
    b.v(wx, Y(i, j), wz, ax * sp.c - az * sp.s, 1 / l, ax * sp.s + az * sp.c, 0, 0, clamp(1 - cav * 1.2, 0.6, 1));
  };
  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const k = j * W + i;
    if (P.h[k] + P.h[k + 1] + P.h[k + W] + P.h[k + W + 1] < 0.04) continue;
    vert(i, j); vert(i, j + 1); vert(i + 1, j + 1);
    vert(i, j); vert(i + 1, j + 1); vert(i + 1, j);
  }
  const mound = new THREE.Mesh(b.build(), mat);

  // loose debris
  const d = new Builder();
  const S = shapes();
  if (sp.glow) d.glowCol(sp.glow);
  const area = 4 * HX * HZ;
  const count = Math.floor(clamp(area * 0.6, 60, 700) * detail);
  const scale = clamp(sp.height / 4, 0.5, 2.2);
  const yaw0 = -Math.atan2(sp.s, sp.c);
  for (let i = 0; i < count; i++) {
    const x = (r() * 2 - 1) * HX, z = (r() * 2 - 1) * HZ;
    const wx = P.wx(x, z), wz = P.wz(x, z);
    const o = P.offset(wx, wz);
    if (o < 0.08 && r() < 0.8) continue;
    const gy = ground(wx, wz) - y0 + o, lx = wx - sp.cx, lz = wz - sp.cz;
    const big = r() ** 2.5, roll = r();
    d.char = sp.char * r() * 1.3; d.glow = sp.glow && r() < 0.15 ? 1 : 0;
    const tone = 0.75 + r() * 0.4;
    const setc = (layer: number, c: THREE.Color, tint: number) => { d.mat(layer, c, tint, 0.75 + r() * 0.25); d.rgb(c.r * tone, c.g * tone, c.b * tone); };
    const tilt = () => (r() - 0.5) * 1.1;
    if (sp.fabric === 'wood') {
      if (roll < 0.6) { setc(L.wood, r() < 0.4 ? sp.face : _wood, r() < 0.5 ? 0.8 : 0.4); place(d, S.plank[i % 3], lx, gy + 0.1, lz, (0.8 + r() * 1.6), 1.5 + r(), 1 + r(), tilt() * 0.5, r() * 6.3, tilt() * 0.6); }
      else { setc(L.plaster, sp.face, 0.85); const s = 0.4 + big * 1.4; place(d, S.slab[i % 5], lx, gy, lz, s, 0.6, s, tilt(), r() * 6.3, tilt()); }
      continue;
    }
    if (sp.fabric === 'brick' && roll < 0.45) {
      setc(L.brick, sp.core, 0.3);
      if (big > 0.3) { const s = 0.5 + big * 1.2 * scale; place(d, S.slab[i % 5], lx, gy + 0.1, lz, s, 1.6, s, tilt(), r() * 6.3, tilt()); }
      else place(d, S.brick[i % 3], lx, gy + 0.05, lz, 0.14 + r() * 0.15, 0.25, 0.25, tilt(), r() * 6.3, tilt());
      continue;
    }
    if (roll < 0.3) {
      // broken floor plate
      const s = (0.5 + big * 2.6) * scale * (o < 0.3 ? 0.5 : 1);
      const outer = r() < 0.35;
      setc(outer ? L.concrete : r() < 0.5 ? L.concrete : L.cracked, outer && sp.fabric !== 'glass' ? sp.face : sp.core, 0.8);
      place(d, S.slab[i % 5], lx, gy + s * 0.05, lz, s, Math.min(1.8, 0.8 + s * 0.5), s * (0.7 + r() * 0.6), tilt(), r() < 0.5 ? yaw0 + (r() - 0.5) : r() * 6.3, tilt());
      if (s > 1.5 && r() < 0.5) {
        d.char = 0; d.glow = 0; d.mat(L.rust, 0x6a5048, 0.5);
        for (let q = 0; q < 4; q++) {
          const a = r() * 6.3, ex = lx + Math.cos(a) * s, ez = lz + Math.sin(a) * s;
          d.tube([[lx, gy, lz], [ex, gy + 0.3 + r() * 0.5, ez], [ex + Math.cos(a) * 0.6, gy + r() * 1.2, ez + Math.sin(a) * 0.6]], 0.025);
        }
      }
    } else if (roll < 0.36 && sp.height > 2) {
      setc(L.rust, _steel, 0.8); d.char *= 0.5;
      const s = (2 + r() * 4) * Math.min(1.5, scale);
      place(d, BEAM, lx, gy + s * 0.2, lz, s, s * 0.8 + 1, s * 0.8 + 1, r() * 3, r() * 6.3, 0.2 + r() * 0.9);
    } else if (roll < 0.42 && sp.height > 2) {
      // column stump
      setc(L.concrete, sp.core, 0.8);
      const s = 1 + r() * 2.5;
      place(d, S.brick[0], lx, gy + s * 0.3, lz, s, 1.1, 0.7, r(), r() * 6.3, 0.6 + r());
    } else {
      const s = (0.12 + big * 0.9) * (0.7 + scale * 0.4);
      setc(L.broken, r() < 0.3 && sp.fabric !== 'glass' ? sp.face : sp.core, 0.6);
      place(d, S.rock[i % 6], lx, gy + s * 0.2, lz, s * 1.2, s, s, r() * 3, r() * 3, r() * 3);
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
        d.glow = 0; d.char = sp.char;
        const lay = sp.fabric === 'brick' ? L.brick : sp.fabric === 'wood' ? L.wood : L.cracked;
        d.mat(lay, sp.face, sp.fabric === 'brick' ? 0.3 : 0.85);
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
const _wood = new THREE.Color(0x8a7058), _steel = new THREE.Color(0x4c4642);
