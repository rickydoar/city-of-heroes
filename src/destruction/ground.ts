import * as THREE from 'three';
import type { SurfaceKind } from '@/contracts';
import { Builder } from './geo';
import { place, shapes } from './interior';
import { L } from './assets';
import { clamp, rng, smooth, type TypeLook } from './config';
import { fbm2 } from './rubble';

export interface Cut { x: number; z: number; r: number; cut?: boolean; scorch?: number }

export interface Crater {
  x: number; z: number; y: number; r: number; depth: number; rim: number;
  /** True when the terrain is really cut away. */
  sunk: boolean;
  scorch: number; born: number; group: THREE.Group; seed: number;
  /** 1 fresh .. 0 healed */
  heal: number;
  external?: string; expires: number; collide: boolean;
}

/** Height offset of a crater at distance fraction t = d / r. */
export function profile(c: { depth: number; rim: number; sunk: boolean }, t: number) {
  if (c.sunk) {
    const bowl = t < 1 ? -c.depth * Math.pow(1 - t * t, 1.2) : 0;
    const lip = c.rim * Math.exp(-(((t - 1.02) / 0.16) ** 2));
    return bowl + lip;
  }
  return c.rim * Math.exp(-(((t - 0.95) / 0.2) ** 2)) + (t < 0.95 ? 0.04 : 0);
}

export function craterOffset(c: Crater, x: number, z: number) {
  const t = Math.hypot(x - c.x, z - c.z) / c.r;
  return t > 1.4 ? 0 : profile(c, t) * c.heal;
}

export function buildCrater(c: Crater, kind: SurfaceKind, look: TypeLook, ground: (x: number, z: number) => number, mat: THREE.Material, detail: number, shadows: boolean, bare = false) {
  const r = rng(c.seed);
  const b = new Builder();
  const paved = kind === 'asphalt' || kind === 'concrete' || kind === 'brick' || kind === 'metal';
  const segs = Math.floor(clamp(c.r * 8, 28, 64) * Math.max(0.7, detail)), rings = Math.floor(clamp(c.r * 3, 10, 22));
  const outer = 1.5;
  const hot = look.glowAmt > 0.5;
  if (hot) b.glowCol(new THREE.Color(look.glow).multiplyScalar(look.glowAmt * 0.8));
  const soil = new THREE.Color(kind === 'grass' ? 0x6e5a44 : 0x85776a);
  const stain = new THREE.Color(look.stain);
  const G = (x: number, z: number) => ground(c.x + x, c.z + z) - c.y;
  const pt = (i: number, j: number) => {
    const a = (i / segs) * Math.PI * 2, t = (j / rings) * outer;
    const wob = 1 + ((fbm2(Math.cos(a) * 2 + 5, Math.sin(a) * 2 + 5, c.seed % 50) - 0.5) * 0.7 + (fbm2(Math.cos(a) * 7, Math.sin(a) * 7, 3) - 0.5) * 0.3) * smooth(0.95, 1.4, t);
    const x = Math.cos(a) * t * c.r * wob, z = Math.sin(a) * t * c.r * wob;
    const n = fbm2(x / (c.r * 0.35) + 20, z / (c.r * 0.35) + 20, c.seed % 70) - 0.5;
    const n2 = fbm2(x / (c.r * 0.12) + 40, z / (c.r * 0.12), 11) - 0.5;
    let h = profile(c, t) + (n * 0.16 + n2 * 0.06) * c.r * (1 - smooth(1.1, outer, t));
    if (t > 1.15) h = Math.min(h, c.rim) * (1 - smooth(1.15, 1.45, t)) + 0.03;
    // guarantee cover over the circular terrain cut
    if (c.sunk && t > 0.88 && t < 1.2) h = Math.max(h, 0.08 + c.r * 0.012);
    if (!c.sunk) h = Math.max(h, 0.05);
    if (j === rings) h = -0.08;
    return { x, y: G(x, z) + h, z, t, n };
  };
  const grid: ReturnType<typeof pt>[][] = [];
  for (let j = 0; j <= rings; j++) { const row = []; for (let i = 0; i < segs; i++) row.push(pt(i, j)); grid.push(row); }
  const emit = (i: number, j: number, layer: number) => {
    const p = grid[j][(i + segs) % segs];
    const pa = grid[j][(i + 1) % segs], pb = grid[j][(i + segs - 1) % segs], pc = grid[Math.min(rings, j + 1)][i % segs], pd = grid[Math.max(0, j - 1)][i % segs];
    _a.set(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z); _b.set(pc.x - pd.x, pc.y - pd.y, pc.z - pd.z);
    _n.crossVectors(_a, _b).normalize(); if (_n.y < 0) _n.negate();
    if (j === 0) _n.set(0, 1, 0);
    b.layer = layer;
    const inner = 1 - smooth(0.2, 1.1, p.t);
    if (look.index === 4) { _c.copy(soil).lerp(stain, 0.35 + inner * 0.5); b.rgb(_c.r, _c.g, _c.b, 0.8); }
    else if (look.index >= 6 || look.index === 2) { _c.copy(soil).lerp(stain, 0.3 + inner * 0.5); b.rgb(_c.r, _c.g, _c.b, 0.7); }
    else b.rgb(soil.r, soil.g, soil.b, 0.6);
    b.char = clamp(c.scorch * (0.2 + inner * 0.7), 0, 1) * (look.index === 4 ? 0 : 1);
    b.glow = hot ? inner * inner * 0.8 : 0;
    const ao = (c.sunk ? 0.7 + 0.3 * smooth(0, 1, p.t) : 0.4 + 0.6 * smooth(0.1, 1, p.t)) * clamp(1 + p.n, 0.7, 1);
    b.v(p.x, p.y, p.z, _n.x, _n.y, _n.z, 0, 0, ao);
  };
  for (let j = 0; j < rings; j++) for (let i = 0; i < segs; i++) {
    const t = grid[j][i].t;
    const layer = look.index === 4 && t < 0.6 ? L.ice : c.scorch > 0.5 && t < 0.7 ? L.burned : paved ? (t > 0.55 ? L.gravel : L.debris) : L.dirt;
    emit(i, j, layer); emit(i + 1, j, layer); emit(i + 1, j + 1, layer);
    if (j > 0) { emit(i, j, layer); emit(i + 1, j + 1, layer); emit(i, j + 1, layer); }
  }

  if (!bare) {
    const S = shapes();
    b.glow = 0;
    // heaved plates of pavement around the lip
    if (paved) {
      const n = Math.floor(clamp(c.r * 7, 14, 60) * Math.max(0.6, detail));
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r() * 0.3, t = 0.8 + r() * 0.55;
        const x = Math.cos(a) * t * c.r, z = Math.sin(a) * t * c.r;
        const s = clamp(c.r * (0.07 + r() * 0.12), 0.2, 2.2);
        b.char = c.scorch * (1.3 - t) * 1.5;
        if (kind === 'asphalt') b.mat(L.asphalt, 0x55534f, 0.7); else b.mat(L.concrete, 0x9a958c, 0.8);
        const lift = t < 1.2 ? 0.2 + r() * 0.45 : r() * 0.2;
        place(b, S.slab[i % 5], x, G(x, z) + Math.max(c.sunk ? -c.depth : 0, profile(c, t)) + 0.05, z, s, clamp(s * 0.9, 0.6, 1.6), s * 0.8, (r() - 0.5) * 0.3, -a + (r() - 0.5), -lift);
      }
    }
    const m = Math.floor(clamp(c.r * 16, 24, 180) * detail);
    for (let i = 0; i < m; i++) {
      const a = r() * 6.283, t = Math.pow(r(), 0.6) * 1.7;
      const x = Math.cos(a) * t * c.r, z = Math.sin(a) * t * c.r;
      const s = clamp(c.r * 0.04, 0.06, 0.5) * (0.4 + r() ** 2 * 1.6);
      b.char = c.scorch * clamp(1.4 - t, 0, 1);
      b.glow = hot && t < 0.8 && r() < 0.4 ? 1 : 0;
      if (look.index === 4 && r() < 0.5) { b.mat(L.ice, 0xbcd8ea, 0.6); b.char = 0; place(b, S.rock[i % 6], x, G(x, z) + profile(c, t) + s, z, s * 0.6, s * 2.5, s * 0.6, (r() - 0.5), r() * 6, (r() - 0.5)); continue; }
      if (paved && r() < 0.5) b.mat(L.broken, kind === 'asphalt' ? 0x5e5b57 : 0x9a958c, 0.7);
      else b.mat(L.dirt, soil, 0.6);
      place(b, S.rock[i % 6], x, G(x, z) + Math.max(c.sunk ? -99 : 0, profile(c, t)) + s * 0.2, z, s * 1.2, s * 0.8, s, r() * 3, r() * 3, r() * 3);
    }
  }
  const mesh = new THREE.Mesh(b.build(), mat);
  mesh.receiveShadow = true; mesh.castShadow = shadows && c.r > 3;
  c.group.add(mesh);
  c.group.position.set(c.x, c.y, c.z);
  return mesh;
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color();
