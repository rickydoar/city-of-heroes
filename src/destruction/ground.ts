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
  /** bowl: own crater. bed: shallow fill under another module's debris. pit: steep shaft behind another module's opening. */
  form: 'bowl' | 'bed' | 'pit';
  /** Deepest offset reported to collision. */
  maxSink: number;
}

/** Height offset of a crater at distance fraction t = d / r. */
export function profile(c: { depth: number; rim: number; sunk: boolean; form?: Crater['form'] }, t: number) {
  if (c.form === 'pit') return t < 0.97 ? -c.depth : 0;
  if (c.form === 'bed') return t < 1 ? -c.depth * (1 - smooth(0.35, 1, t)) : 0;
  if (c.sunk) {
    const bowl = t < 1 ? -c.depth * Math.pow(1 - t * t, 1.2) : 0;
    const lip = c.rim * Math.exp(-(((t - 1.02) / 0.16) ** 2));
    return bowl + lip;
  }
  return c.rim * Math.exp(-(((t - 0.95) / 0.2) ** 2)) + (t < 0.95 ? 0.04 : 0);
}

export function craterOffset(c: Crater, x: number, z: number) {
  const t = Math.hypot(x - c.x, z - c.z) / c.r;
  return t > 1.4 ? 0 : Math.max(-c.maxSink, profile(c, t)) * c.heal;
}

export function buildCrater(c: Crater, kind: SurfaceKind, look: TypeLook, ground: (x: number, z: number) => number, mat: THREE.Material, detail: number, shadows: boolean, bare = false, slabs = 1) {
  const r = rng(c.seed);
  const b = new Builder();
  const paved = kind === 'asphalt' || kind === 'concrete' || kind === 'brick' || kind === 'metal';
  const segs = Math.floor(clamp(c.r * 8, 28, 64) * Math.max(0.7, detail)), rings = Math.floor(clamp(c.r * 3, 10, 22));
  const own = c.form === 'bowl';
  const outer = own ? 1.3 : c.form === 'pit' ? 1.0 : 1.2;
  const hot = look.glowAmt > 0.5;
  if (hot) b.glowCol(new THREE.Color(look.glow).multiplyScalar(look.glowAmt * 0.6));
  const soil = new THREE.Color(kind === 'grass' ? 0x7a6650 : paved ? 0x8f877c : 0x8c7a66);
  const stain = new THREE.Color(look.stain);
  const G = (x: number, z: number) => ground(c.x + x, c.z + z) - c.y;
  const pt = (i: number, j: number) => {
    const a = (i / segs) * Math.PI * 2, t = (j / rings) * outer;
    const ca = Math.cos(a), sa = Math.sin(a);
    const wob = c.form !== 'pit' ? 1 + ((fbm2(ca * 2.5 + 5, sa * 2.5 + 5, c.seed % 50) - 0.5) * 0.5 + (fbm2(ca * 9, sa * 9, 3) - 0.5) * 0.25) * smooth(0.97, 1.25, t) : 1;
    const x = ca * t * c.r * wob, z = sa * t * c.r * wob;
    const n = fbm2(x / (c.r * 0.3) + 20, z / (c.r * 0.3) + 20, c.seed % 70) - 0.5;
    const n2 = fbm2(x / 0.9 + 40, z / 0.9, 11) - 0.5;
    let h = profile(c, t) + (n * (own ? 0.14 * c.r : Math.min(0.2 * c.r, c.depth * 0.9)) + n2 * (own ? 0.25 : 0.4)) * (0.25 + 0.75 * slabs) * (1 - smooth(1.0, outer, t)) * (c.form === 'pit' ? 0.3 : 1);
    // Cover the circular terrain cut, then tuck under the surface.
    const cover = 0.07 + c.r * 0.01;
    if (c.form === 'pit') h = j >= rings - 1 ? -0.02 : Math.min(h, -1.2);
    else if (c.sunk && t > 0.86) h = Math.max(h, cover * (1 - smooth(own ? 1.12 : 1.0, outer, t)));
    if (!c.sunk) h = Math.max(h, 0.05);
    if (j === rings) h = -0.1;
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
    _c.copy(soil);
    if (paved) _c.lerp(_pave, smooth(0.7, 1.2, p.t) * 0.6);
    if (look.index === 4) _c.lerp(stain, 0.35 + inner * 0.5);
    else if (look.index >= 6 || look.index === 2) _c.lerp(stain, 0.2 + inner * 0.4);
    b.rgb(_c.r, _c.g, _c.b, 0.75);
    b.char = clamp(c.scorch * (0.15 + inner * 0.65), 0, 1) * (look.index === 4 ? 0 : 1);
    b.glow = hot ? inner * inner * 0.7 : 0;
    const ao = c.form === 'pit' ? 0.5 : (c.sunk ? 0.75 + 0.25 * smooth(0, 1, p.t) : 0.45 + 0.55 * smooth(0.1, 1, p.t)) * clamp(1 + p.n, 0.75, 1);
    b.v(p.x, p.y, p.z, _n.x, _n.y, _n.z, 0, 0, ao);
  };
  for (let j = 0; j < rings; j++) for (let i = 0; i < segs; i++) {
    const t = grid[j][i].t;
    const layer = look.index === 4 && t < 0.6 ? L.ice : c.scorch > 0.5 && t < 0.7 ? L.burned : paved ? (t > 0.6 || slabs < 0.5 ? L.rubble : L.debris) : L.dirt;
    emit(i, j, layer); emit(i + 1, j, layer); emit(i + 1, j + 1, layer);
    if (j > 0) { emit(i, j, layer); emit(i + 1, j + 1, layer); emit(i, j + 1, layer); }
  }

  if (!bare && slabs > 0.02) {
    const sz = 0.5 + 0.5 * slabs;
    const S = shapes();
    b.glow = 0;
    // heaved plates of pavement around the lip
    if (paved && own) {
      const n = Math.floor(clamp(c.r * 7, 14, 60) * Math.max(0.6, detail) * slabs);
      for (let i = 0; i < n; i++) {
        const a = (i / n) * Math.PI * 2 + r() * 0.3, t = 0.82 + r() * 0.45;
        const x = Math.cos(a) * t * c.r, z = Math.sin(a) * t * c.r;
        const s = clamp(c.r * (0.06 + r() * 0.1), 0.2, 1.8) * sz;
        b.char = c.scorch * (1.3 - t) * 1.5;
        if (kind === 'asphalt') b.mat(L.asphalt, 0x6a6762, 0.8); else b.mat(L.concrete, 0xa09b92, 0.8);
        const lift = (t < 1.2 ? 0.2 + r() * 0.45 : r() * 0.2) * sz;
        place(b, S.slab[i % 5], x, G(x, z) + Math.max(c.sunk ? -c.depth : 0, profile(c, t)) + 0.05, z, s, clamp(s * 1.1, 0.7, 1.8), s * 0.8, (r() - 0.5) * 0.3, -a + (r() - 0.5), -lift);
      }
    }
    const m = Math.floor(clamp(c.r * (own ? 16 : 30), 24, own ? 180 : 260) * detail * slabs);
    for (let i = 0; i < m; i++) {
      const a = r() * 6.283, t = Math.pow(r(), 0.6) * (own ? 1.7 : 1.05);
      const x = Math.cos(a) * t * c.r, z = Math.sin(a) * t * c.r;
      const s = clamp(c.r * (own ? 0.04 : 0.05), 0.08, 0.5) * (0.4 + r() ** 2 * 1.6) * sz;
      b.char = c.scorch * clamp(1.4 - t, 0, 1);
      b.glow = hot && t < 0.8 && r() < 0.4 ? 1 : 0;
      if (look.index === 4 && r() < 0.5) { b.mat(L.ice, 0xbcd8ea, 0.6); b.char = 0; place(b, S.rock[i % 6], x, G(x, z) + profile(c, t) + s, z, s * 0.6, s * 2.5, s * 0.6, (r() - 0.5), r() * 6, (r() - 0.5)); continue; }
      if (paved && r() < 0.5) b.mat(L.broken, kind === 'asphalt' ? 0x77736d : 0xa09b92, 0.75);
      else b.mat(L.broken, soil, 0.75);
      place(b, S.rock[i % 6], x, G(x, z) + Math.max(c.sunk ? -99 : 0, profile(c, t)) + s * 0.2, z, s * 1.2, s * 0.8, s, r() * 3, r() * 3, r() * 3);
    }
  }
  const mesh = new THREE.Mesh(b.build(), mat);
  mesh.receiveShadow = true; mesh.castShadow = shadows && c.r > 3;
  c.group.add(mesh);
  c.group.position.set(c.x, c.y, c.z);
  return mesh;
}
const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _n = new THREE.Vector3(), _c = new THREE.Color(), _pave = new THREE.Color(0x77736e);
