import * as THREE from 'three';

const STEP = 1;
const MARGIN = 16;

/** How much room vegetation leaves around a landmark. */
export interface Clearance {
  /** Minimum distance from a trunk to structure. */
  trunk: number;
  /** Share of the crown radius that must stay free of structure. */
  crown: number;
  /** Narrowest a crown may be squeezed before the tree is dropped. */
  squeeze: number;
}
const DEFAULT: Clearance = { trunk: 1.5, crown: 0.75, squeeze: 0.7 };
const BRIDGE: Clearance = { trunk: 2, crown: 0.6, squeeze: 0.75 };
const SITES: Record<string, Clearance> = {
  palaceFineArts: { trunk: 5, crown: 1, squeeze: 0.75 },
  conservatory: { trunk: 6, crown: 1, squeeze: 0.8 },
  // Surveyed kerbside ficus really do line the pavement in front of the row.
  paintedLadies: { trunk: 1, crown: 0.7, squeeze: 0.5 },
  coit: { trunk: 4, crown: 0.9, squeeze: 0.75 },
  dragonGate: { trunk: 3, crown: 1, squeeze: 0.8 },
  sutro: { trunk: 4, crown: 0.9, squeeze: 0.75 },
};

interface Part { rule: Clearance; bridge: boolean; tris: Float32Array; x0: number; z0: number; x1: number; z1: number }

/** Footprint of landmark geometry over one cell, seen from above. */
export class Footprint {
  readonly n: number; readonly x0: number; readonly z0: number;
  readonly top: Float32Array; readonly bot: Float32Array;
  readonly part: Int16Array;
  /** Result of the last `probe`. */
  readonly hit = { dist: 1e9, rule: DEFAULT, ceiling: 1e9 };

  constructor(x0: number, z0: number, size: number, private parts: Part[]) {
    this.x0 = x0 - MARGIN; this.z0 = z0 - MARGIN;
    this.n = Math.ceil((size + MARGIN * 2) / STEP);
    const N = this.n * this.n;
    this.top = new Float32Array(N).fill(-1e9); this.bot = new Float32Array(N).fill(1e9); this.part = new Int16Array(N).fill(-1);
  }

  private mark(x: number, y: number, z: number, p: number) {
    const i = Math.floor((x - this.x0) / STEP), j = Math.floor((z - this.z0) / STEP);
    if (i < 0 || j < 0 || i >= this.n || j >= this.n) return;
    const k = j * this.n + i;
    if (y > this.top[k]) { this.top[k] = y; this.part[k] = p; }
    if (y < this.bot[k]) this.bot[k] = y;
  }

  fill(pi: number) {
    const T = this.parts[pi].tris, x1 = this.x0 + this.n * STEP, z1 = this.z0 + this.n * STEP;
    for (let o = 0; o < T.length; o += 9) {
      const ax = T[o], ay = T[o + 1], az = T[o + 2], bx = T[o + 3], by = T[o + 4], bz = T[o + 5], cx = T[o + 6], cy = T[o + 7], cz = T[o + 8];
      if ((ax < this.x0 && bx < this.x0 && cx < this.x0) || (ax > x1 && bx > x1 && cx > x1) || (az < this.z0 && bz < this.z0 && cz < this.z0) || (az > z1 && bz > z1 && cz > z1)) continue;
      const e = Math.max(Math.hypot(bx - ax, bz - az), Math.hypot(cx - ax, cz - az), Math.hypot(cx - bx, cz - bz));
      const n = Math.min(160, Math.max(1, Math.ceil(e / (STEP * 0.8))));
      for (let i = 0; i <= n; i++) for (let j = 0; j <= n - i; j++) {
        const u = i / n, v = j / n;
        this.mark(ax + (bx - ax) * u + (cx - ax) * v, ay + (by - ay) * u + (cy - ay) * v, az + (bz - az) * u + (cz - az) * v, pi);
      }
    }
  }

  /** Bridges the openings of pergolas and lattices. */
  close() {
    const n = this.n, src = this.part.slice();
    for (let j = 2; j < n - 2; j++) for (let i = 2; i < n - 2; i++) {
      const k = j * n + i;
      if (src[k] >= 0) continue;
      for (const d of [1, n]) {
        const a = src[k - d] >= 0 ? k - d : src[k - 2 * d] >= 0 ? k - 2 * d : -1;
        const b = src[k + d] >= 0 ? k + d : src[k + 2 * d] >= 0 ? k + 2 * d : -1;
        if (a < 0 || b < 0 || src[a] !== src[b]) continue;
        this.top[k] = Math.min(this.top[a], this.top[b]); this.bot[k] = Math.max(this.bot[a], this.bot[b]); this.part[k] = src[a];
        break;
      }
    }
  }

  private at(x: number, z: number) {
    const i = Math.floor((x - this.x0) / STEP), j = Math.floor((z - this.z0) / STEP);
    return i < 0 || j < 0 || i >= this.n || j >= this.n ? -1 : j * this.n + i;
  }

  /** True where any landmark geometry, paving included, covers the ground. */
  covered(x: number, y: number, z: number) {
    const k = this.at(x, z);
    return k >= 0 && this.part[k] >= 0 && this.top[k] > y - 0.5 && this.bot[k] < y + 3;
  }

  /**
   * Nearest structure within `reach` that rises above `from` metres over the ground at y.
   * Bridge decks passing overhead only lower `ceiling`.
   */
  probe(x: number, y: number, z: number, reach: number, from: number, height: number) {
    const h = this.hit;
    h.dist = 1e9; h.rule = DEFAULT; h.ceiling = 1e9;
    const r = Math.min(reach, MARGIN - 1), n = Math.ceil(r / STEP);
    const ci = Math.floor((x - this.x0) / STEP), cj = Math.floor((z - this.z0) / STEP);
    for (let j = Math.max(0, cj - n); j <= Math.min(this.n - 1, cj + n); j++) for (let i = Math.max(0, ci - n); i <= Math.min(this.n - 1, ci + n); i++) {
      const k = j * this.n + i, p = this.part[k];
      if (p < 0) continue;
      const top = this.top[k] - y, bot = this.bot[k] - y;
      if (top < 1.5 || bot > height + 1) continue;
      const dx = x - (this.x0 + (i + 0.5) * STEP), dz = z - (this.z0 + (j + 0.5) * STEP);
      const d = Math.max(0, Math.hypot(dx, dz) - STEP * 0.5);
      if (d > r) continue;
      const P = this.parts[p];
      if (P.bridge && bot > 8) { h.ceiling = Math.min(h.ceiling, bot); continue; }
      if (top < from && d > P.rule.trunk) continue;
      if (d < h.dist) { h.dist = d; h.rule = P.rule; }
    }
    return h;
  }
}

const lodOf = (name: string) => { const m = /lod(\d)$/i.exec(name); return m ? Number(m[1]) : -1; };

/** Keeps vegetation off hand-built landmarks by reading their geometry from the scene. */
export class LandmarkMask {
  private parts: Part[] = [];
  private cache = new Map<number, Footprint | null>();

  constructor(scene: THREE.Object3D | undefined, private size: number) {
    const v = new THREE.Vector3();
    for (const root of scene?.children ?? []) {
      if (!/^landmarks\d*$/.test(root.name)) continue;
      root.updateMatrixWorld(true);
      for (const site of root.children) {
        if (!site.name) continue;
        const meshes: THREE.Mesh[] = [];
        site.traverse((o) => {
          const m = o as THREE.Mesh;
          if (!m.isMesh || (m as THREE.InstancedMesh).isInstancedMesh || !m.geometry?.attributes.position) return;
          const mat = (Array.isArray(m.material) ? m.material[0] : m.material) as THREE.Material | undefined;
          if (!mat || mat.transparent || !mat.depthWrite) return;
          meshes.push(m);
        });
        const coarsest = Math.max(-1, ...meshes.map((m) => lodOf(m.name)));
        const bridge = root.name === 'landmarks2';
        for (const m of meshes) {
          const lod = lodOf(m.name);
          if (lod >= 0 && lod !== coarsest) continue;
          const P = m.geometry.attributes.position, I = m.geometry.index, n = I ? I.count : P.count;
          if (n < 3) continue;
          const tris = new Float32Array(n * 3);
          let x0 = 1e9, z0 = 1e9, x1 = -1e9, z1 = -1e9;
          for (let i = 0; i < n; i++) {
            v.fromBufferAttribute(P, I ? I.getX(i) : i).applyMatrix4(m.matrixWorld);
            tris[i * 3] = v.x; tris[i * 3 + 1] = v.y; tris[i * 3 + 2] = v.z;
            if (v.x < x0) x0 = v.x; if (v.x > x1) x1 = v.x; if (v.z < z0) z0 = v.z; if (v.z > z1) z1 = v.z;
          }
          this.parts.push({ rule: bridge ? BRIDGE : SITES[site.name] ?? DEFAULT, bridge, tris, x0, z0, x1, z1 });
        }
      }
    }
  }

  /** Footprint over a cell, or null when no landmark reaches it. */
  at(cx: number, cz: number): Footprint | null {
    if (!this.parts.length) return null;
    const key = (cx + 2048) * 4096 + cz + 2048;
    const c = this.cache.get(key);
    if (c !== undefined) return c;
    const x0 = cx * this.size, z0 = cz * this.size, x1 = x0 + this.size, z1 = z0 + this.size;
    let f: Footprint | null = null;
    for (let i = 0; i < this.parts.length; i++) {
      const p = this.parts[i];
      if (p.x1 < x0 - MARGIN || p.x0 > x1 + MARGIN || p.z1 < z0 - MARGIN || p.z0 > z1 + MARGIN) continue;
      f ??= new Footprint(x0, z0, this.size, this.parts);
      f.fill(i);
    }
    f?.close();
    this.cache.set(key, f);
    return f;
  }
}
