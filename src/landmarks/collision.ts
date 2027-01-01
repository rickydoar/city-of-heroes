import * as THREE from 'three';
import type { RayHit } from '@/contracts';
import type { Collider } from './kit';

const CELL = 64;
export interface Entry { c: Collider; owner: object; r: number }

/** Spatial hash of oriented boxes / cylinders. */
export class CollisionWorld {
  private grid = new Map<number, Entry[]>();
  private stamp = 0;
  private seen = new Map<Entry, number>();
  private key(i: number, j: number) { return (i + 4096) * 8192 + (j + 4096); }

  add(c: Collider, owner: object) {
    const r = c.round ? c.hx : Math.hypot(c.hx, c.hz), e: Entry = { c, owner, r };
    for (let i = Math.floor((c.x - r) / CELL); i <= Math.floor((c.x + r) / CELL); i++)
      for (let j = Math.floor((c.z - r) / CELL); j <= Math.floor((c.z + r) / CELL); j++) {
        const k = this.key(i, j); let a = this.grid.get(k); if (!a) this.grid.set(k, (a = [])); a.push(e);
      }
    return e;
  }
  near(x: number, z: number, r: number, out: Entry[] = []) {
    out.length = 0; const st = ++this.stamp;
    for (let i = Math.floor((x - r) / CELL); i <= Math.floor((x + r) / CELL); i++)
      for (let j = Math.floor((z - r) / CELL); j <= Math.floor((z + r) / CELL); j++) {
        const a = this.grid.get(this.key(i, j)); if (!a) continue;
        for (const e of a) {
          if (!e.c.enabled || this.seen.get(e) === st) continue; this.seen.set(e, st);
          if (Math.abs(e.c.x - x) <= e.r + r && Math.abs(e.c.z - z) <= e.r + r) out.push(e);
        }
      }
    return out;
  }
  private tmp: Entry[] = [];

  floorHeight(x: number, z: number, y: number): number | null {
    const a = this.grid.get(this.key(Math.floor(x / CELL), Math.floor(z / CELL))); if (!a) return null;
    let best: number | null = null;
    for (const { c } of a) {
      if (!c.enabled || !c.walk) continue;
      const dx = x - c.x, dz = z - c.z, lx = dx * c.cos - dz * c.sin, lz = dx * c.sin + dz * c.cos;
      const top = c.y1 + c.slope * lx;
      if (top > y + 0.05 || (best !== null && top <= best)) continue;
      if (c.round ? lx * lx + lz * lz > (c.hx * c.taper) ** 2 : Math.abs(lx) > c.hx * c.taper || Math.abs(lz) > c.hz * c.taper) continue;
      best = top;
    }
    return best;
  }

  collide(pos: THREE.Vector3, radius: number, height: number, outN?: THREE.Vector3) {
    let hit = false;
    const list = this.near(pos.x, pos.z, radius, this.tmp);
    for (const { c } of list) {
      if (!c.solid) continue;
      const dx = pos.x - c.x, dz = pos.z - c.z; let lx = dx * c.cos - dz * c.sin, lz = dx * c.sin + dz * c.cos;
      const sl = c.slope * Math.max(-c.hx, Math.min(c.hx, lx)), top = c.y1 + sl, bot = c.y0 + sl;
      if (pos.y >= top - 0.45 || pos.y + height <= bot) continue;
      const s = c.taper === 1 ? 1 : 1 + (c.taper - 1) * Math.min(1, Math.max(0, (pos.y - c.y0) / (c.y1 - c.y0)));
      const hx = c.hx * s, hz = c.hz * s;
      let nx = 0, nz = 0, push = 0;
      if (c.round) {
        const d = Math.hypot(lx, lz); if (d >= hx + radius) continue;
        if (d < 1e-4) { nx = 1; } else { nx = lx / d; nz = lz / d; } push = hx + radius - d;
      } else {
        const qx = Math.max(-hx, Math.min(hx, lx)), qz = Math.max(-hz, Math.min(hz, lz));
        const ex = lx - qx, ez = lz - qz, d = Math.hypot(ex, ez);
        if (d >= radius) continue;
        if (d > 1e-5) { nx = ex / d; nz = ez / d; push = radius - d; }
        else {
          // inside: allow popping up onto ceilings/floors from below for thin slabs
          if (bot > pos.y && top - bot < 12 && pos.y + height - bot < 1.5) { pos.y = bot - height; outN?.set(0, -1, 0); hit = true; continue; }
          const px = hx - Math.abs(lx), pz = hz - Math.abs(lz);
          if (px < pz) { nx = Math.sign(lx) || 1; push = px + radius; } else { nz = Math.sign(lz) || 1; push = pz + radius; }
        }
      }
      const wx = nx * c.cos + nz * c.sin, wz = -nx * c.sin + nz * c.cos;
      pos.x += wx * push; pos.z += wz * push; outN?.set(wx, 0, wz); hit = true;
    }
    return hit;
  }

  /** Distance from a point to a collider surface (0 inside). */
  static dist(c: Collider, p: THREE.Vector3) {
    const dx = p.x - c.x, dz = p.z - c.z, lx = dx * c.cos - dz * c.sin, lz = dx * c.sin + dz * c.cos;
    const sl = c.slope * Math.max(-c.hx, Math.min(c.hx, lx));
    const s = c.taper === 1 ? 1 : 1 + (c.taper - 1) * Math.min(1, Math.max(0, (p.y - c.y0) / (c.y1 - c.y0)));
    const dy = Math.max(c.y0 + sl - p.y, p.y - (c.y1 + sl), 0);
    const dh = c.round ? Math.max(0, Math.hypot(lx, lz) - c.hx * s) : Math.hypot(Math.max(0, Math.abs(lx) - c.hx * s), Math.max(0, Math.abs(lz) - c.hz * s));
    return Math.hypot(dh, dy);
  }

  raycast(o: THREE.Vector3, dir: THREE.Vector3, maxDist: number): RayHit | null {
    let best = maxDist, hitE: Entry | null = null; const n = new THREE.Vector3(), bn = new THREE.Vector3();
    const st = ++this.stamp;
    // march through grid cells
    const hl = Math.hypot(dir.x, dir.z), steps = Math.ceil((maxDist * hl) / (CELL * 0.5)) + 1;
    for (let k = 0; k <= steps; k++) {
      const t = Math.min(maxDist, (k * CELL * 0.5) / Math.max(hl, 1e-6));
      if (t - CELL * 1.5 > best) break;
      const ci = Math.floor((o.x + dir.x * t) / CELL), cj = Math.floor((o.z + dir.z * t) / CELL);
      for (let i = ci - 1; i <= ci + 1; i++) for (let j = cj - 1; j <= cj + 1; j++) {
        const a = this.grid.get(this.key(i, j)); if (!a) continue;
        for (const e of a) {
          if (!e.c.enabled || this.seen.get(e) === st) continue; this.seen.set(e, st);
          const d = rayCollider(e.c, o, dir, best, n);
          if (d >= 0 && d < best) { best = d; hitE = e; bn.copy(n); }
        }
      }
      if (hl < 1e-6) break;
    }
    if (!hitE) return null;
    return { point: o.clone().addScaledVector(dir, best), normal: bn, dist: best, surface: hitE.c.surface, object: hitE.owner };
  }
}

function rayCollider(c: Collider, o: THREE.Vector3, d: THREE.Vector3, maxT: number, n: THREE.Vector3): number {
  const dx = o.x - c.x, dz = o.z - c.z;
  const ox = dx * c.cos - dz * c.sin, oz = dx * c.sin + dz * c.cos, vx = d.x * c.cos - d.z * c.sin, vz = d.x * c.sin + d.z * c.cos;
  // shear so sloped slabs become axis aligned
  const oy = o.y - c.slope * ox, vy = d.y - c.slope * vx;
  let t0 = -Infinity, t1 = maxT, nx = 0, ny = 0, nz = 0;
  if (c.taper !== 1) {
    // march-free approximation: test against the frustum using shrinking slabs in a few slices
    const H = c.y1 - c.y0, k = (1 - c.taper) / H; // shrink per meter
    let best = -1;
    const planes: [number, number, number, number][] = c.round
      ? Array.from({ length: 12 }, (_, i) => { const a = (i / 12) * Math.PI * 2; return [Math.cos(a), k * c.hx, Math.sin(a), c.hx] as [number, number, number, number]; })
      : [[1, k * c.hx, 0, c.hx], [-1, k * c.hx, 0, c.hx], [0, k * c.hz, 1, c.hz], [0, k * c.hz, -1, c.hz]];
    planes.push([0, 1, 0, H], [0, -1, 0, 0]);
    for (const [a, b, cc, w] of planes) {
      const den = a * vx + b * vy + cc * vz, num = w - (a * ox + b * (oy - c.y0) + cc * oz);
      if (Math.abs(den) < 1e-9) { if (num < 0) return -1; continue; }
      const t = num / den;
      if (den < 0) { if (t > t0) { t0 = t; nx = a; ny = b; nz = cc; } } else if (t < t1) t1 = t;
      if (t0 > t1) return -1;
    }
    best = t0; if (best < 0) return -1;
  } else {
    if (Math.abs(vy) < 1e-9) { if (oy < c.y0 || oy > c.y1) return -1; }
    else { let a = (c.y0 - oy) / vy, b = (c.y1 - oy) / vy, s = -1; if (a > b) { [a, b] = [b, a]; s = 1; } if (a > t0) { t0 = a; nx = 0; ny = s; nz = 0; } t1 = Math.min(t1, b); }
    if (c.round) {
      const A = vx * vx + vz * vz, B = ox * vx + oz * vz, C = ox * ox + oz * oz - c.hx * c.hx;
      if (A < 1e-12) { if (C > 0) return -1; }
      else { const D = B * B - A * C; if (D < 0) return -1; const sq = Math.sqrt(D), a = (-B - sq) / A, b = (-B + sq) / A; if (a > t0) { t0 = a; nx = (ox + vx * a) / c.hx; ny = 0; nz = (oz + vz * a) / c.hx; } t1 = Math.min(t1, b); }
    } else {
      if (Math.abs(vx) < 1e-9) { if (Math.abs(ox) > c.hx) return -1; }
      else { let a = (-c.hx - ox) / vx, b = (c.hx - ox) / vx, s = -1; if (a > b) { [a, b] = [b, a]; s = 1; } if (a > t0) { t0 = a; nx = s; ny = 0; nz = 0; } t1 = Math.min(t1, b); }
      if (Math.abs(vz) < 1e-9) { if (Math.abs(oz) > c.hz) return -1; }
      else { let a = (-c.hz - oz) / vz, b = (c.hz - oz) / vz, s = -1; if (a > b) { [a, b] = [b, a]; s = 1; } if (a > t0) { t0 = a; nx = 0; ny = 0; nz = s; } t1 = Math.min(t1, b); }
    }
    if (t0 > t1 || t0 < 0) return -1;
    if (ny !== 0) nx = -c.slope * ny;
  }
  n.set(nx * c.cos + nz * c.sin, ny, -nx * c.sin + nz * c.cos).normalize();
  return t0;
}
