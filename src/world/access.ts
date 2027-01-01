import * as THREE from 'three';
import type { BuildingAccess, BuildingInfo, Vec3 } from '@/contracts';
import { WorldData, BF } from './data';
import { Collider } from './collide';
import { Streamer } from './stream';
import { Gfx } from './gfx';
import { Geo } from './mesh';
import { emitBuilding, lookOf, edgeKind, EdgeKind } from './buildings';
import { STYLE_NAMES } from './styles';

type Ring = [number, number][];

/** BuildingInfo plus optional extras documented in dev/world/NOTES.md. */
export interface BuildingInfoEx extends BuildingInfo {
  /** World y where the walls start; above baseY for stacked upper parts. */
  minY: number;
  /** Storeys in the window grid, counted from baseY + gridStart. */
  floors: number;
  /** Height above baseY where storey 0 of the grid starts. */
  gridStart: number;
  /** Window width and height as fractions of bay and storey, and sill offset as a fraction of the storey. */
  windowWidth: number; windowHeight: number; windowSill: number;
  trimColor: number;
  roof: 'flat' | 'gabled' | 'hipped';
  /** True when the facade is a photo texture whose windows ignore the grid. */
  photoFacade: boolean;
  /** Stepped towers only, bottom to top. */
  tiers?: { footprint: Ring; minY: number; topY: number }[];
}

const flip = (v: ArrayLike<number>, o: number, n: number): Ring => {
  const out: Ring = [];
  for (let k = n - 1; k >= 0; k--) out.push([v[(o + k) * 2], v[(o + k) * 2 + 1]]);
  return out;
};

export function buildingAccess(d: WorldData, col: Collider, stream: Streamer, gfx: Gfx, mat: THREE.Material): BuildingAccess {
  const b = d.b, cache = new Map<number, BuildingInfoEx>();
  const valid = (i: number) => Number.isInteger(i) && i >= 0 && i < b.count;

  const info = (i: number): BuildingInfoEx => {
    const hit = cache.get(i);
    if (hit) return hit;
    const L = lookOf(b, i), o = b.vstart[i], n = b.nv[i], base = b.base[i];
    const edges: EdgeKind[] = [];
    for (let k = 0; k < n; k++) {
      const e = (2 * n - 2 - k) % n, a = (o + e) * 2, c = (o + ((e + 1) % n)) * 2;
      edges.push(edgeKind(b, i, e, L, Math.hypot(b.v[c] - b.v[a], b.v[c + 1] - b.v[a + 1])));
    }
    let color = L.col;
    if (L.raw) {
      const m = gfx.meta.materials[L.mat].mean, t = new THREE.Color(L.col);
      color = new THREE.Color(m[0] * t.r, m[1] * t.g, m[2] * t.b).getHex();
    } else if (L.tower?.pattern === 0) color = L.tower.glass;
    const tiers = col.tiers(i);
    const out: BuildingInfoEx = {
      id: i, footprint: flip(b.v, o, n), baseY: base, topY: base + b.h[i],
      surface: L.tower ? (L.tower.pattern === 0 || L.tower.pattern === 5 ? 'glass' : 'concrete') : L.st.surface,
      style: STYLE_NAMES[L.si], color, floorHeight: L.fh, groundFloorHeight: L.gh || L.fh, bayWidth: L.bay, edges,
      minY: base + b.minh[i], gridStart: L.gh,
      floors: L.tower ? Math.floor((b.h[i] - 3 - L.gh) / L.fh) : Math.min(L.floors, Math.floor((b.h[i] + 0.8 - L.gh) / L.fh)),
      windowWidth: L.ww, windowHeight: L.wh, windowSill: (1 - L.wh) * (L.tower ? 0.5 : 0.55),
      trimColor: L.trim, roof: b.flags[i] & BF.PITCH && n === 4 ? (b.flags[i] & BF.HIP ? 'hipped' : 'gabled') : 'flat',
      photoFacade: L.photo >= 0,
    };
    if (tiers) out.tiers = tiers.map((t) => ({ footprint: flip(t.v, 0, n), minY: base + t.y0, topY: base + t.y1 }));
    if (cache.size > 6000) cache.clear();
    cache.set(i, out);
    return out;
  };

  return {
    near(p: Vec3, r: number) {
      const out: BuildingInfo[] = [];
      for (const i of col.near(p.x, p.z, r)) {
        const dx = Math.max(b.box[i * 4] - p.x, 0, p.x - b.box[i * 4 + 2]), dz = Math.max(b.box[i * 4 + 1] - p.z, 0, p.z - b.box[i * 4 + 3]);
        if (dx * dx + dz * dz <= r * r) out.push(info(i));
      }
      return out;
    },
    at(x: number, z: number) {
      let best = -1;
      for (const i of col.near(x, z, 0)) if (col.inside(i, x, z) && (best < 0 || b.base[i] + b.h[i] > b.base[best] + b.h[best])) best = i;
      return best < 0 ? null : info(best);
    },
    setHidden(i: number, hidden: boolean) {
      if (!valid(i)) return;
      if (hidden) col.gone.add(i); else col.gone.delete(i);
      stream.setHidden(i, !!hidden);
    },
    extract(i: number) {
      if (!valid(i)) return null;
      const g = new Geo(8192);
      emitBuilding(g, b, d.terrain, i, { lod: stream.lodOf(i) > 0 ? 1 : 0 });
      const m = new THREE.Mesh(g.build(), mat);
      m.name = `building-${i}`; m.userData.buildingId = i;
      m.castShadow = gfx.q.shadows; m.receiveShadow = true;
      return m;
    },
  };
}
