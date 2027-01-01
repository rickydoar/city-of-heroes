import * as THREE from 'three';
import { Builder, fragment, inset, inRing, nearest, triangulate, type Ring, type Shape, type V3 } from './geo';
import { edgesOf, type Massing } from './shape';
import { L } from './assets';
import { clamp, rng, FABRIC, LOOK_LIST } from './config';
import { baseSdf, woundSize, type Field, type Wound } from './field';

export const WALL = 0.5;
export const SLAB = 0.4;

let SHAPES: { rock: Shape[]; slab: Shape[]; plank: Shape[]; brick: Shape[]; block: Shape[] } | null = null;
export function shapes() {
  if (SHAPES) return SHAPES;
  const r = rng(99);
  SHAPES = {
    rock: Array.from({ length: 6 }, () => fragment(r, 1, 0.75, 0.85, 11, 0.45, 0.12)),
    slab: Array.from({ length: 5 }, () => fragment(r, 1, 0.16, 0.8, 7, 0.4, 0.25)),
    plank: Array.from({ length: 3 }, () => fragment(r, 1, 0.05, 0.12, 3, 0.3, 0.1)),
    brick: Array.from({ length: 3 }, () => fragment(r, 1, 0.32, 0.5, 3, 0.3, 0.1)),
    block: Array.from({ length: 5 }, () => fragment(r, 1, 0.7, 0.8, 6, 0.3, 0.1)),
  };
  return SHAPES;
}

const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _p = new THREE.Vector3(), _s = new THREE.Vector3();
export function place(b: Builder, s: Shape, x: number, y: number, z: number, sx: number, sy: number, sz: number, rx: number, ry: number, rz: number) {
  _m.compose(_p.set(x, y, z), _q.setFromEuler(_e.set(rx, ry, rz, 'YXZ')), _s.set(sx, sy, sz));
  b.stamp(s, _m);
}

export function coreLayer(m: Massing) {
  return m.fabric === 'brick' ? L.brick : m.fabric === 'wood' ? L.wood : L.broken;
}
export function coreColor(m: Massing) {
  const c = new THREE.Color(FABRIC[m.fabric].core);
  if (m.fabric !== 'glass' && m.fabric !== 'wood' && m.fabric !== 'brick') c.lerp(m.color, 0.2);
  // Keep fresh fracture faces in a mid, dusty range whatever the facade colour.
  const l = c.r * 0.3 + c.g * 0.59 + c.b * 0.11;
  return c.multiplyScalar(clamp(l, 0.2, 0.36) / Math.max(l, 0.01));
}

function cap(b: Builder, r: Ring, tris: number[][], y: number, up: boolean) {
  for (const t of tris) {
    const a = r[t[0]], c = r[t[1]], d = r[t[2]];
    const cross = (c[0] - a[0]) * (d[1] - a[1]) - (c[1] - a[1]) * (d[0] - a[0]);
    // cross > 0 in x/z faces down
    const flip = (cross > 0) === up;
    const A: V3 = [a[0], y, a[1]], C: V3 = [c[0], y, c[1]], D: V3 = [d[0], y, d[1]];
    if (flip) b.tri(A, D, C); else b.tri(A, C, D);
  }
}

const isOffice = (m: Massing) => m.fabric === 'glass' || /office|glass|modern|civic|stone/.test(m.info.style ?? '') || m.height > 30;
const isBare = (m: Massing) => /industrial|warehouse|garage/.test(m.info.style ?? '');

/** Floors, columns, partitions and furnishings for storeys [f0, f1). */
export function buildInterior(m: Massing, f0: number, f1: number, detail: number): THREE.BufferGeometry {
  const b = new Builder();
  const office = isOffice(m), bare = isBare(m), wood = m.fabric === 'wood';
  const cache = new Map<Ring, { r: Ring; tris: number[][] }>();
  const inner = (r: Ring) => {
    let c = cache.get(r);
    if (!c) { const i = inset(r, 0.12); c = { r: i, tris: triangulate(i) }; cache.set(r, c); }
    return c;
  };
  const span = Math.max(m.maxX - m.minX, m.maxZ - m.minZ);
  const grid = clamp(span / 5, office ? 6 : 4.2, 9);
  const W = WALL + (m.gridStart > 0 ? 0.25 : 0);

  for (let f = f0; f < f1; f++) {
    const r = rng(m.info.id * 131 + f * 7 + 1);
    const y0 = m.levels[f], y1 = m.levels[f + 1], h = y1 - y0;
    const tier = m.tierAt(y0 + 0.5);
    const { r: ring, tris } = inner(tier.ring);
    const ground = f === 0;

    // slab
    if (ground) { b.mat(L.concrete, 0x6e6a64, 0.8, 0.6); cap(b, ring, tris, y0 + 0.04, true); }
    else {
      if (wood || (!office && !bare)) b.mat(L.wood, 0x8a7560, 0.6, 0.8);
      else b.mat(L.concrete, office ? 0x77736c : 0x85807a, 0.9, 0.8);
      cap(b, ring, tris, y0 + 0.02, true);
    }
    b.mat(wood ? L.wood : L.cracked, wood ? 0x8a7868 : 0x9a948a, wood ? 0.5 : 0.9, 0.6);
    cap(b, ring, tris, y1 - SLAB, false);
    // slab fascia just inside the facade
    b.mat(coreLayer(m), coreColor(m), 0.6, 0.8);
    for (const e of edgesOf(ring)) {
      const bx = e.ax + e.tx * e.len, bz = e.az + e.tz * e.len;
      b.quad([e.ax, y1 - SLAB, e.az], [bx, y1 - SLAB, bz], [bx, y1, bz], [e.ax, y1, e.az]);
    }

    // inner face of the outer walls, open at the windows
    const lin = inset(tier.ring, ground ? W : WALL);
    const outer = edgesOf(tier.ring, tier === m.tiers[0] ? m.kinds : undefined);
    const wallCol = bare ? 0x8a857c : office ? 0xa8a49c : [0xb5ab98, 0xa9aea4, 0xb8a898, 0xa4a8ae][Math.floor(r() * 4)];
    b.mat(bare ? L.concrete : L.plaster, wallCol, 0.85, 0.55);
    b.glow = -1; // marks the wall lining
    for (let i = 0; i < lin.length; i++) {
      const e = outer[i], a = lin[i], c = lin[(i + 1) % lin.length];
      const ya = y0, yb = y1 - SLAB;
      const seg = (u0: number, u1: number, v0: number, v1: number) => {
        if (u1 - u0 < 1e-3 || v1 - v0 < 1e-3) return;
        const x0 = a[0] + (c[0] - a[0]) * u0, z0 = a[1] + (c[1] - a[1]) * u0, x1 = a[0] + (c[0] - a[0]) * u1, z1 = a[1] + (c[1] - a[1]) * u1;
        b.quad([x1, v0, z1], [x0, v0, z0], [x0, v1, z0], [x1, v1, z1], [0.45, 0.45, 0.6, 0.6]);
      };
      const blank = e.len < 2.2 || (e.kind === 'party' && m.height < 14);
      if (blank || !m.win) { if (!blank && m.fabric === 'glass') continue; seg(0, 1, ya, yb); continue; }
      if (ground && m.gridStart > 0) {
        if (e.kind === 'shop') { seg(0, 1, Math.min(yb, 3.4), yb); continue; }
        seg(0, 1, ya, yb); continue;
      }
      const nb = Math.max(1, Math.floor(e.len / m.bay + 0.5));
      const s0 = Math.max(ya, y0 + m.win.sill * m.fh), s1 = Math.min(yb, y0 + (m.win.sill + m.win.h) * m.fh);
      seg(0, 1, ya, s0); seg(0, 1, s1, yb);
      if (m.win.w > 0.9 || nb > 40) continue;
      let u = 0;
      for (let k = 0; k < nb; k++) {
        const w0 = (k + 0.5 - m.win.w / 2) / nb, w1 = (k + 0.5 + m.win.w / 2) / nb;
        seg(u, w0, s0, s1); u = w1;
      }
      seg(u, 1, s0, s1);
    }

    b.glow = 0;

    // Rooms: a back wall parallel to each long facade, so every breach opens onto a furnished space.
    if (!bare && span > 9) {
      const depth = office ? 7.5 : 5;
      for (let i = 0; i < outer.length; i++) {
        const e = outer[i];
        if (e.len < 7 || e.kind === 'party') continue;
        const n = Math.floor((e.len - 2) / 4.5), segL = (e.len - 2) / Math.max(1, n);
        for (let k = 0; k < n; k++) {
          const q = rng(m.info.id * 53 + f * 11 + i * 7 + k);
          if (q() < (office ? 0.3 : 0.08)) continue;
          const u0 = 1 + k * segL, u1 = u0 + segL * (q() < 0.4 ? 0.7 : 1), dd = depth + (q() < 0.3 ? 1.5 : 0);
          const P = (u: number, d: number, y: number): V3 => [e.ax + e.tx * u - e.nx * d, y, e.az + e.tz * u - e.nz * d];
          const A = P(u0, dd, y0), B = P(u1, dd, y0);
          if (!inRing(tier.ring, A[0], A[2]) || !inRing(tier.ring, B[0], B[2]) || nearest(tier.ring, A[0], A[2]).d < 2 || nearest(tier.ring, B[0], B[2]).d < 2) continue;
          const pick = q();
          const room = office ? (pick < 0.6 ? 3 : pick < 0.85 ? 2 : 0) : pick < 0.65 ? 1 : 2;
          const top = y1 - SLAB;
          if (q() < 0.6) b.mat(100 + room, 0xc8c2b8, 0, 0.7); else b.mat(L.plaster, wallCol, 0.85, 0.75);
          const fl = q() < 0.5;
          b.quad(A, B, [B[0], top, B[2]], [A[0], top, A[2]], [0.6, 0.6, 0.8, 0.8], fl ? [1, 0, 0, 0, 0, 1, 1, 1] : undefined);
          b.mat(L.plaster, wallCol, 0.85, 0.6);
          const A2 = P(u0, dd + 0.15, y0), B2 = P(u1, dd + 0.15, y0);
          b.quad(B2, A2, [A2[0], top, A2[2]], [B2[0], top, B2[2]]);
          b.quad(B, B2, [B2[0], top, B2[2]], [B[0], top, B[2]]);
          b.quad(A2, A, [A[0], top, A[2]], [A2[0], top, A2[2]]);
          // side partition
          if (!office || q() < 0.3) {
            const C = P(u0, WALL, y0), C2 = P(u0 + 0.14, WALL, y0), D2 = P(u0 + 0.14, dd, y0);
            b.quad(A, C, [C[0], top, C[2]], [A[0], top, A[2]], [0.6, 0.8, 0.9, 0.7]);
            b.quad(C2, D2, [D2[0], top, D2[2]], [C2[0], top, C2[2]], [0.8, 0.6, 0.7, 0.9]);
          }
        }
      }
    }

    // structural grid
    const nx = Math.max(1, Math.round((m.maxX - m.minX) / grid)), nz = Math.max(1, Math.round((m.maxZ - m.minZ) / grid));
    const gx = (m.maxX - m.minX) / nx, gz = (m.maxZ - m.minZ) / nz;
    const deep = office ? 16 : 12;
    const ok = (x: number, z: number, pad: number) => inRing(tier.ring, x, z) && nearest(tier.ring, x, z).d > pad;
    const aoAt = (d: number) => clamp(1 - d * 0.05, 0.45, 1);
    const ceil = y1 - SLAB;
    let cells = 0;
    const maxCells = Math.floor(60 * detail) + 10;
    for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
      const x = m.minX + i * gx, z = m.minZ + j * gz, cx = x + gx / 2, cz = z + gz / 2;
      if (!inRing(tier.ring, cx, cz)) continue;
      const d = nearest(tier.ring, cx, cz).d;
      if (d > deep) {
        // solid core closes off the deep interior
        b.mat(L.concrete, 0x6a665f, 0.9, 0.3);
        b.box(x, y0, z, x + gx, ceil, z + gz, 48);
        continue;
      }
      if (cells++ > maxCells) continue;
      const ao = aoAt(d);
      const cr = rng(m.info.id * 977 + i * 31 + j * 17 + f * 101);
      // column
      if (i > 0 && j > 0 && ok(x, z, 1.2) && !wood) {
        const w = office ? 0.32 : 0.22;
        b.mat(L.concrete, 0x8c877f, 0.9, ao);
        b.box(x - w, y0, z - w, x + w, ceil, z + w, 48);
      }
      // downstand beam
      if (!wood && j > 0 && ok(x + 0.5, z, 0.5) && ok(x + gx - 0.5, z, 0.5)) {
        b.mat(L.concrete, 0x847f78, 0.9, ao * 0.8);
        b.box(x, ceil - 0.35, z - 0.18, x + gx, ceil, z + 0.18, 16);
      }
      // partitions
      const pChance = bare ? 0.08 : office ? 0.3 : 0.6;
      const room = bare ? 2 : office ? (cr() < 0.7 ? 3 : 2) : cr() < 0.7 ? 1 : 2;
      const part = (ax: number, az: number, bx: number, bz: number) => {
        if (!ok(ax, az, 0.6) || !ok(bx, bz, 0.6)) return;
        const len = Math.hypot(bx - ax, bz - az), tx = (bx - ax) / len, tz = (bz - az) / len;
        const door = cr() < 0.6 && len > 3;
        const runs: [number, number][] = door ? [[0, len * 0.55], [len * 0.55 + 1.1, len]] : [[0, len]];
        for (const [u0, u1] of runs) {
          if (u1 - u0 < 0.2) continue;
          const px = ax + tx * u0, pz = az + tz * u0, qx = ax + tx * u1, qz = az + tz * u1, o = 0.07;
          const photo = u1 - u0 > 2.5 && !bare;
          const reps = Math.max(1, Math.round((u1 - u0) / 4));
          for (let k = 0; k < reps; k++) {
            const s0 = k / reps, s1 = (k + 1) / reps;
            const X0 = px + (qx - px) * s0, Z0 = pz + (qz - pz) * s0, X1 = px + (qx - px) * s1, Z1 = pz + (qz - pz) * s1;
            if (photo) b.mat(100 + room, 0xc8c2b8, 0, ao);
            else b.mat(L.plaster, wallCol, 0.85, ao);
            const g: [number, number, number, number] = [ao * 0.7, ao * 0.7, ao, ao];
            b.quad([X0 - tz * o, y0, Z0 + tx * o], [X1 - tz * o, y0, Z1 + tx * o], [X1 - tz * o, ceil, Z1 + tx * o], [X0 - tz * o, ceil, Z0 + tx * o], g);
            b.quad([X1 + tz * o, y0, Z1 - tx * o], [X0 + tz * o, y0, Z0 - tx * o], [X0 + tz * o, ceil, Z0 - tx * o], [X1 + tz * o, ceil, Z1 - tx * o], g);
          }
          b.mat(L.plaster, wallCol, 0.85, ao);
          b.quad([qx - tz * o, y0, qz + tx * o], [qx + tz * o, y0, qz - tx * o], [qx + tz * o, ceil, qz - tx * o], [qx - tz * o, ceil, qz + tx * o]);
          b.quad([px + tz * o, y0, pz - tx * o], [px - tz * o, y0, pz + tx * o], [px - tz * o, ceil, pz + tx * o], [px + tz * o, ceil, pz - tx * o]);
        }
        if (door) {
          b.mat(L.plaster, wallCol, 0.85, ao);
          const px = ax + tx * len * 0.55, pz = az + tz * len * 0.55, qx = px + tx * 1.1, qz = pz + tz * 1.1;
          b.box(Math.min(px, qx) - 0.07 * Math.abs(tz), y0 + 2.2, Math.min(pz, qz) - 0.07 * Math.abs(tx), Math.max(px, qx) + 0.07 * Math.abs(tz), ceil, Math.max(pz, qz) + 0.07 * Math.abs(tx), 16);
        }
      };
      if (j > 0 && cr() < pChance) part(x, z, x + gx, z);
      if (i > 0 && cr() < pChance) part(x, z, x, z + gz);

      if (detail < 0.6 && cr() < 0.5) continue;
      if (!ok(cx, cz, 1.8)) continue;
      // ceiling light
      if (!wood && cr() < 0.7) {
        b.mat(50, 0xffe2b8, 0, 1); b.gb = cr() < 0.4 ? 1.0 : 0.05;
        b.quad([cx - 0.6, ceil - 0.03, cz - 0.15], [cx + 0.6, ceil - 0.03, cz - 0.15], [cx + 0.6, ceil - 0.03, cz + 0.15], [cx - 0.6, ceil - 0.03, cz + 0.15]);
        b.gb = 0;
      }
      // furnishings
      const fx = cx + (cr() - 0.5) * gx * 0.3, fz = cz + (cr() - 0.5) * gz * 0.3;
      const k = cr();
      if (bare) {
        if (k < 0.6) { b.mat(L.wood, 0xa89880, 0, ao); b.box(fx - 0.6, y0, fz - 0.5, fx + 0.6, y0 + 1 + cr() * 0.6, fz + 0.5, 32); }
      } else if (office) {
        if (k < 0.75) for (let q = -1; q <= 1; q += 2) {
          const dz = fz + q * 0.45;
          b.mat(L.wood, 0x8a8076, 0.8, ao); b.box(fx - 0.8, y0 + 0.72, dz - 0.4, fx + 0.8, y0 + 0.76, dz + 0.4);
          b.mat(L.concrete, 0x3a3c3e, 1, ao); b.box(fx - 0.78, y0, dz - 0.36, fx - 0.74, y0 + 0.72, dz + 0.36, 48); b.box(fx + 0.74, y0, dz - 0.36, fx + 0.78, y0 + 0.72, dz + 0.36, 48);
          b.mat(L.concrete, 0x15161a, 1, ao); b.box(fx - 0.3, y0 + 0.85, fz + q * 0.15 - 0.02, fx + 0.3, y0 + 1.2, fz + q * 0.15 + 0.02);
          b.mat(L.concrete, 0x2a2c30, 1, ao); b.box(fx - 0.24, y0 + 0.42, fz + q * 1.15 - 0.24, fx + 0.24, y0 + 0.5, fz + q * 1.15 + 0.24);
          b.box(fx - 0.22, y0 + 0.5, fz + q * 1.38 - 0.03, fx + 0.22, y0 + 1.0, fz + q * 1.38 + 0.03);
        }
        if (k < 0.75) { b.mat(L.concrete, 0x55585a, 1, ao); b.box(fx - 0.8, y0 + 0.76, fz - 0.02, fx + 0.8, y0 + 1.25, fz + 0.02, 32); }
        else { b.mat(L.concrete, 0x6c6e70, 1, ao); b.box(fx - 0.5, y0, fz - 0.3, fx + 0.5, y0 + 1.4, fz + 0.3, 32); }
      } else if (k < 0.4) {
        b.mat(L.plaster, [0x5a4a40, 0x4a5058, 0x6a6250][Math.floor(cr() * 3)], 1, ao);
        b.box(fx - 1, y0, fz - 0.45, fx + 1, y0 + 0.45, fz + 0.45, 32); b.box(fx - 1, y0 + 0.45, fz - 0.45, fx + 1, y0 + 0.85, fz - 0.22, 32);
      } else if (k < 0.75) {
        b.mat(L.wood, 0x9a8470, 0, ao); b.box(fx - 0.7, y0 + 0.72, fz - 0.45, fx + 0.7, y0 + 0.77, fz + 0.45);
        for (const [sx, sz] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) b.box(fx + sx * 0.62 - 0.03, y0, fz + sz * 0.38 - 0.03, fx + sx * 0.62 + 0.03, y0 + 0.72, fz + sz * 0.38 + 0.03, 48);
      } else {
        b.mat(L.wood, 0x7a6656, 0, ao); b.box(fx - 0.6, y0, fz - 0.25, fx + 0.6, y0 + Math.min(1.9, h - 0.8), fz + 0.25, 32);
      }
    }
  }
  return b.build();
}

// ---------------------------------------------------------------- breach detail
const _slab = new THREE.Color(0xa8a298);

type Sdf = (x: number, y: number, z: number) => number;

/** Marching squares over a planar patch; calls seg for each piece of the zero contour. */
function contour(f: (u: number, v: number) => number, u0: number, v0: number, u1: number, v1: number, step: number,
  seg: (au: number, av: number, bu: number, bv: number) => void) {
  const nu = Math.max(1, Math.ceil((u1 - u0) / step)), nv = Math.max(1, Math.ceil((v1 - v0) / step));
  const du = (u1 - u0) / nu, dv = (v1 - v0) / nv;
  const g = new Float32Array((nu + 1) * (nv + 1));
  for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) g[j * (nu + 1) + i] = f(u0 + i * du, v0 + j * dv);
  const pts: number[] = [];
  for (let j = 0; j < nv; j++) for (let i = 0; i < nu; i++) {
    const a = g[j * (nu + 1) + i], b = g[j * (nu + 1) + i + 1], c = g[(j + 1) * (nu + 1) + i + 1], d = g[(j + 1) * (nu + 1) + i];
    const code = (a < 0 ? 1 : 0) | (b < 0 ? 2 : 0) | (c < 0 ? 4 : 0) | (d < 0 ? 8 : 0);
    if (code === 0 || code === 15) continue;
    const x = u0 + i * du, y = v0 + j * dv;
    pts.length = 0;
    const E = (p: number, q: number, px: number, py: number, qx: number, qy: number) => {
      if ((p < 0) !== (q < 0)) { const t = p / (p - q); pts.push(px + (qx - px) * t, py + (qy - py) * t); }
    };
    E(a, b, x, y, x + du, y); E(b, c, x + du, y, x + du, y + dv); E(c, d, x + du, y + dv, x, y + dv); E(d, a, x, y + dv, x, y);
    for (let k = 0; k + 3 < pts.length; k += 4) seg(pts[k], pts[k + 1], pts[k + 2], pts[k + 3]);
  }
}

/**
 * Broken wall thickness, slab edges, rebar, hanging fragments and cables along every cut.
 */
export function buildBreach(m: Massing, field: Field, detail: number, char: number): THREE.BufferGeometry {
  const b = new Builder();
  const S = shapes();
  const r = rng(m.info.id * 7 + field.wounds.length);
  const wood = m.fabric === 'wood', brick = m.fabric === 'brick';
  const layer = coreLayer(m), cc = coreColor(m);
  const wallF: Sdf = (x, y, z) => field.sdf(x, y, z, false);
  const coreF: Sdf = (x, y, z) => field.sdf(x, y, z, true);
  let budget = Math.floor(3200 * detail);

  interface Reg { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number; w?: Wound }
  const regs: Reg[] = [];
  for (const w of field.wounds) {
    if (!w.cut) continue;
    const k = w.r + w.amp * 1.6 + 0.3;
    regs.push({ x0: w.x - w.ex - k, x1: w.x + w.ex + k, y0: w.y - w.ey - k, y1: w.y + w.ey + k, z0: w.z - w.ez - k, z1: w.z + w.ez + k, w });
  }
  if (field.top < m.height + 2) regs.push({ x0: m.minX - 1, x1: m.maxX + 1, z0: m.minZ - 1, z1: m.maxZ + 1, y0: field.top - field.topAmp * 1.7, y1: field.top + field.topAmp * 1.7 });

  const rebar = (x: number, y: number, z: number, dx: number, dy: number, dz: number, len: number, droop: number) => {
    const pts: V3[] = [];
    let px = x - dx * 0.3, py = y - dy * 0.3, pz = z - dz * 0.3, vx = dx, vy = dy, vz = dz;
    for (let i = 0; i < 5; i++) {
      pts.push([px, py, pz]);
      px += vx * len / 4; py += vy * len / 4; pz += vz * len / 4;
      vx += (r() - 0.5) * 0.5; vy += (r() - 0.5) * 0.4 - droop; vz += (r() - 0.5) * 0.5;
      const l = Math.hypot(vx, vy, vz) || 1; vx /= l; vy /= l; vz /= l;
    }
    b.tube(pts, 0.022 + r() * 0.014);
  };

  const seen = (i: number, x: number, y: number, z: number) => {
    // Skip contour pieces an earlier region already produced.
    for (let k = 0; k < i; k++) { const g = regs[k]; if (x > g.x0 && x < g.x1 && y > g.y0 && y < g.y1 && z > g.z0 && z < g.z1) return true; }
    return false;
  };

  regs.forEach((g, gi) => {
    const size = Math.max(g.x1 - g.x0, g.y1 - g.y0, g.z1 - g.z0);
    const step = clamp(size / (26 * Math.max(0.6, detail)), 0.22, 1.6);
    const thick = wood ? 0.25 : WALL;
    // Smoke chars the upper lip of a burnt opening.
    const burn = g.w && LOOK_LIST[g.w.type]?.soot > 0.5 ? g.w : null;
    const lipChar = (y: number) => (burn ? Math.max(char * 0.35, 0.75 * clamp((y - burn.y) / (burn.ey + burn.r) + 0.2, 0, 1)) : char * 0.35);

    // ---- wall thickness
    for (const t of m.tiers) {
      const ya = Math.max(g.y0, t.y0 - (t === m.tiers[0] ? 0.5 : 0)), yb = Math.min(g.y1, t.y1);
      if (yb <= ya) continue;
      for (const e of edgesOf(t.ring)) {
        const cx = (g.x0 + g.x1) / 2 - e.ax, cz = (g.z0 + g.z1) / 2 - e.az;
        const half = Math.hypot(g.x1 - g.x0, g.z1 - g.z0) / 2;
        if (Math.abs(cx * e.nx + cz * e.nz) > half) continue;
        const uc = cx * e.tx + cz * e.tz;
        const ua = Math.max(0, uc - half), ub = Math.min(e.len, uc + half);
        if (ub <= ua) continue;
        const P = (u: number, v: number, d: number): V3 => [e.ax + e.tx * u - e.nx * d, v, e.az + e.tz * u - e.nz * d];
        const f = (u: number, v: number) => wallF(e.ax + e.tx * u, v, e.az + e.tz * u);
        let acc = 0;
        contour(f, ua, ya, ub, yb, step, (au, av, bu, bv) => {
          const mu = (au + bu) / 2, mv = (av + bv) / 2;
          const mid = P(mu, mv, 0);
          if (seen(gi, mid[0], mid[1], mid[2]) || budget <= 0) return;
          // gradient points into solid wall
          let gu = f(mu + 0.05, mv) - f(mu - 0.05, mv), gv = f(mu, mv + 0.05) - f(mu, mv - 0.05);
          const gl = Math.hypot(gu, gv) || 1; gu /= gl; gv /= gl;
          const len = Math.hypot(bu - au, bv - av);
          if (len < 1e-3) return;
          // orient so the strip faces the hole
          if ((bu - au) * gv - (bv - av) * gu > 0) { [au, bu] = [bu, au]; [av, bv] = [bv, av]; }
          const o = 0.05, lc = lipChar(mv);
          b.char = lc;
          b.mat(layer, cc, brick ? 0.45 : wood ? 0.5 : 0.75, 1);
          // Solid cross-section of the wall, from just proud of the facade to behind the lining.
          const A0 = P(au + gu * o, av + gv * o, -0.03), B0 = P(bu + gu * o, bv + gv * o, -0.03);
          const A1 = P(au - gu * 0.03, av - gv * 0.03, thick * 0.5), B1 = P(bu - gu * 0.03, bv - gv * 0.03, thick * 0.5);
          const A2 = P(au + gu * 0.12, av + gv * 0.12, thick + 0.08), B2 = P(bu + gu * 0.12, bv + gv * 0.12, thick + 0.08);
          b.quad(A0, B0, B1, A1);
          b.quad(A1, B1, B2, A2, [1, 1, 0.85, 0.85]);
          b.quad(P(au + gu * 0.1, av + gv * 0.1, -0.03), P(bu + gu * 0.1, bv + gv * 0.1, -0.03), B0, A0);
          budget -= 1;
          acc += len;
          const gap = ((brick ? 0.25 : 0.3) + r() * r() * 0.9) * Math.max(1, step / 0.4) / Math.max(0.6, detail);
          while (acc > gap) {
            acc -= gap;
            const t = r(), cu = au + (bu - au) * t + gu * 0.05, cv = av + (bv - av) * t + gv * 0.05;
            const q = P(cu, cv, thick * 0.5);
            const yaw = Math.atan2(-e.tz, e.tx);
            const tone = 0.7 + r() * 0.45;
            b.char = lc * (0.5 + r() * 0.6);
            if (brick) {
              // courses of brick stepping out of the break
              b.mat(L.brick, cc, 0.75, 1); b.rgb(cc.r * tone, cc.g * tone, cc.b * tone);
              const rows = 1 + Math.floor(r() * r() * 5), push = 0.04 + r() * r() * 0.4, row0 = Math.round(cv / 0.13) * 0.13;
              for (let k = 0; k < rows; k++) {
                const w3 = P(cu - gu * push * (1 - k / rows) * (0.6 + r() * 0.6), row0 + (k - (rows >> 1)) * 0.13, thick * (0.3 + r() * 0.4));
                place(b, S.brick[(k + rows) % 3], w3[0], w3[1], w3[2], 0.17 + r() * 0.06, 0.19, 0.4, 0, yaw + (r() - 0.5) * 0.15, (r() - 0.5) * 0.06);
              }
            } else if (wood) {
              b.mat(L.wood, cc, 0.6, 1);
              place(b, S.plank[Math.floor(r() * 3)], q[0], q[1], q[2], 0.3 + r() * 0.4, 1.6, 1, 0, yaw, Math.atan2(-gv, -gu) + (r() - 0.5));
            } else {
              const s = clamp(step * (0.55 + r() * 0.5), 0.16, 0.7);
              b.mat(L.broken, cc, 0.75, 1); b.rgb(cc.r * tone, cc.g * tone, cc.b * tone);
              place(b, S.block[Math.floor(r() * 5)], q[0], q[1], q[2], s, s, Math.max(s, thick * 0.55), (r() - 0.5) * 0.8, yaw + (r() - 0.5) * 0.6, r() * 3);
              if (r() < 0.4) {
                b.char = 0; b.mat(L.rust, 0x7a5a4c, 0.6, 1);
                rebar(q[0], q[1], q[2], -e.tx * gu, -gv, -e.tz * gu, 0.4 + r() * 0.8, 0.25);
              }
            }
          }
        });
      }
    }

    // ---- slab edges
    for (let fl = 1; fl <= m.floors; fl++) {
      const y = m.levels[fl];
      if (y < g.y0 || y - SLAB > g.y1) continue;
      const t = m.tierAt(y - 0.5), ring = t.ring;
      const x0 = Math.max(g.x0, m.minX), x1 = Math.min(g.x1, m.maxX), z0 = Math.max(g.z0, m.minZ), z1 = Math.min(g.z1, m.maxZ);
      if (x1 <= x0 || z1 <= z0) continue;
      const yy = y - SLAB * 0.5;
      const f = (x: number, z: number) => coreF(x, yy, z);
      const st = Math.max(step, 0.3) * (m.floors > 20 ? 1.5 : 1.15);
      let acc = r();
      contour(f, x0, z0, x1, z1, st, (ax, az, bx, bz) => {
        const mx = (ax + bx) / 2, mz = (az + bz) / 2;
        if (budget <= 0 || !inRing(ring, mx, mz) || seen(gi, mx, yy, mz)) return;
        let gx = f(mx + 0.05, mz) - f(mx - 0.05, mz), gz = f(mx, mz + 0.05) - f(mx, mz - 0.05);
        const gl = Math.hypot(gx, gz) || 1; gx /= gl; gz /= gl;
        const len = Math.hypot(bx - ax, bz - az);
        if (len < 1e-3) return;
        if ((bz - az) * gx - (bx - ax) * gz < 0) { [ax, bx] = [bx, ax]; [az, bz] = [bz, az]; }
        b.char = char * 0.35;
        const sc = wood ? cc : _slab;
        b.mat(wood ? L.wood : L.broken, sc, wood ? 0.5 : 0.75, 1);
        const top = y + 0.04, bot = y - SLAB - 0.02, o = 0.08;
        b.quad([ax + gx * o, bot, az + gz * o], [bx + gx * o, bot, bz + gz * o], [bx - gx * 0.04, yy, bz - gz * 0.04], [ax - gx * 0.04, yy, az - gz * 0.04], [0.85, 0.85, 1, 1]);
        b.quad([ax - gx * 0.04, yy, az - gz * 0.04], [bx - gx * 0.04, yy, bz - gz * 0.04], [bx + gx * o, top, bz + gz * o], [ax + gx * o, top, az + gz * o]);
        b.quad([ax + gx * o, top, az + gz * o], [bx + gx * o, top, bz + gz * o], [bx + gx * 0.5, top, bz + gz * 0.5], [ax + gx * 0.5, top, az + gz * 0.5]);
        b.quad([bx + gx * o, bot, bz + gz * o], [ax + gx * o, bot, az + gz * o], [ax + gx * 0.5, bot, az + gz * 0.5], [bx + gx * 0.5, bot, bz + gz * 0.5], [0.8, 0.8, 0.8, 0.8]);
        budget -= 1;
        acc += len;
        const every = 0.45 / Math.max(0.5, detail);
        while (acc > every) {
          acc -= every;
          const k = r(), px = ax + (bx - ax) * k, pz = az + (bz - az) * k;
          const yaw = Math.atan2(gz, -gx); // local +x points into the hole
          if (wood) {
            if (r() < 0.5) { b.mat(L.wood, cc, 0.5, 1); place(b, S.plank[0], px - gx * 0.3, yy, pz - gz * 0.3, 0.6, 2.2, 0.6, 0, yaw, (r() - 0.6) * 0.4); }
            continue;
          }
          const tone = 0.85 + r() * 0.25;
          b.char = char * 0.35 * r(); b.mat(L.broken, sc, 0.75, 1); b.rgb(sc.r * tone, sc.g * tone, sc.b * tone);
          const cs = 0.18 + r() * 0.22;
          place(b, S.block[Math.floor(r() * 5)], px + gx * 0.05, yy, pz + gz * 0.05, cs, SLAB * 0.62, cs * 1.3, 0, yaw + (r() - 0.5) * 0.8, (r() - 0.5) * 0.3);
          b.char = 0; b.mat(L.rust, 0x7a5a4c, 0.6, 1);
          rebar(px, yy + (r() - 0.5) * 0.12, pz, -gx, 0, -gz, 0.5 + r() * 1.1, 0.15 + r() * 0.3);
          const roll = r();
          if (roll < 0.015 && size > 8) {
            // thick slab fragment sagging on its rebar
            const s = 0.6 + r() * 0.5;
            b.char = char * 0.3; b.mat(L.broken, sc, 0.8, 1);
            place(b, S.slab[Math.floor(r() * 5)], px - gx * s * 0.4, yy - s * 0.2, pz - gz * s * 0.4, s, 1.2, s, (r() - 0.5) * 0.2, yaw, -0.25 - r() * 0.3);
          } else if (roll < 0.07) {
            b.mat(L.concrete, 0x2a2a2a, 1, 1);
            const L2 = 1 + r() * 1.6, sx = (r() - 0.5) * 0.6, sz = (r() - 0.5) * 0.6;
            b.tube([[px + gx * 0.3, bot, pz + gz * 0.3], [px - gx * 0.2, bot - 0.2, pz - gz * 0.2], [px - gx * 0.3 + sx * 0.5, bot - L2 * 0.5, pz - gz * 0.3 + sz * 0.5], [px - gx * 0.25 + sx, bot - L2, pz - gz * 0.25 + sz]], 0.02);
          } else if (roll < 0.35) {
            b.char = char * 0.3; b.mat(L.broken, cc, 0.7, 1);
            const s = 0.12 + r() * 0.25, back = 0.4 + r() * 1.5;
            if (inRing(ring, px + gx * back, pz + gz * back)) place(b, S.block[Math.floor(r() * 5)], px + gx * back, y + s * 0.4, pz + gz * back, s, s, s, r(), r() * 3, r());
          }
        }
      });
    }

    // ---- rubble heaped on floors inside the breach, and stubs on a sheared top
    if (g.w) {
      const w = g.w;
      for (let fl = 0; fl < m.floors; fl++) {
        const y = m.levels[fl];
        if (y > w.y + w.ey || y < w.y - w.ey - w.r - 2.5) continue;
        const n = Math.floor(clamp(woundSize(w) * 6, 4, 36) * detail);
        for (let i = 0; i < n && budget > 0; i++) {
          const a = r() * 6.283, d = w.r * (0.3 + r() * 1.2);
          const x = w.x + Math.cos(a) * (d + w.ex * 0.7), z = w.z + Math.sin(a) * (d + w.ez * 0.7);
          if (!m.inside(x, z, y + 0.5) || (fl > 0 && coreF(x, y - 0.1, z) < 0.3) || baseSdf(w, x, y + 1, z) > 2.5) continue;
          const s = 0.1 + r() * r() * 0.45;
          b.char = char * 0.3; b.mat(brick ? L.brick : L.broken, cc, 0.7, 0.95);
          place(b, S.block[i % 5], x, y + s * 0.3, z, s * 1.3, s, s * 1.3, r() * 0.5, r() * 6, r() * 0.5);
          budget -= 0.5;
        }
      }
    } else {
      // sheared top: find the highest surviving slab and litter it
      const fl = m.floorAt(field.top - field.topAmp);
      const y = m.levels[fl];
      const t = m.tierAt(y + 0.5);
      const n = Math.floor(clamp(m.area / 6, 20, 160) * detail);
      for (let i = 0; i < n; i++) {
        const x = m.minX + r() * (m.maxX - m.minX), z = m.minZ + r() * (m.maxZ - m.minZ);
        if (!inRing(t.ring, x, z)) continue;
        let yy = y;
        if (fl > 0 && coreF(x, y - 0.1, z) < 0) { if (fl < 1) continue; yy = m.levels[fl - 1]; }
        const s = 0.3 + r() * r() * 1.6;
        b.char = char * 0.4; b.mat(r() < 0.5 ? L.concrete : L.broken, cc, 0.75, 1);
        place(b, r() < 0.55 ? S.slab[i % 5] : S.rock[i % 6], x, yy + s * 0.2, z, s, s * (r() < 0.5 ? 1 : 0.7), s, (r() - 0.5) * 0.8, r() * 6, (r() - 0.5) * 0.8);
        if (!wood && r() < 0.3) { b.char = 0; b.mat(L.rust, 0x705448, 0.5, 0.9); rebar(x, yy, z, 0, 1, 0, 1 + r() * 1.5, -0.05); }
      }
    }
  });
  return b.build();
}
