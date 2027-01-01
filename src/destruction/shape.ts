import * as THREE from 'three';
import type { BuildingInfo } from '@/contracts';
import { cleanRing, inRing, nearest, ringArea, type Near, type Ring } from './geo';
import { clamp, fabricOf, FABRIC, lethalPower, type Fabric } from './config';

/** Optional extras some worlds attach to BuildingInfo. */
export interface InfoEx extends BuildingInfo {
  minY?: number; gridStart?: number; floors?: number;
  windowWidth?: number; windowHeight?: number; windowSill?: number;
  trimColor?: number; roof?: string; photoFacade?: boolean;
  tiers?: { footprint: [number, number][]; minY: number; topY: number }[];
  indestructible?: boolean;
}

export interface Tier { ring: Ring; y0: number; y1: number }
export interface Edge { ax: number; az: number; tx: number; tz: number; nx: number; nz: number; len: number; kind: string }

export function edgesOf(r: Ring, kinds?: string[]): Edge[] {
  return r.map((a, i) => {
    const b = r[(i + 1) % r.length], len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1e-6;
    const tx = (b[0] - a[0]) / len, tz = (b[1] - a[1]) / len;
    return { ax: a[0], az: a[1], tx, tz, nx: -tz, nz: tx, len, kind: kinds?.[i] ?? 'street' };
  });
}

/** Normalised geometry of a building in its own frame: origin at the centroid on baseY, x along the longest wall. */
export class Massing {
  info: InfoEx;
  ox: number; oy: number; oz: number;
  c: number; s: number;
  toLocal = new THREE.Matrix4();
  toWorld = new THREE.Matrix4();
  ring: Ring;
  kinds: string[];
  tiers: Tier[];
  height: number;
  /** Local y where walls start (above 0 for stacked parts). */
  bottom: number;
  minX = 1e9; maxX = -1e9; minZ = 1e9; maxZ = -1e9;
  radius = 0;
  area: number;
  volume: number;
  /** Local heights of every floor, ascending; the last entry is the roof. */
  levels: number[] = [];
  fh: number; gridStart: number; bay: number;
  win: { w: number; h: number; sill: number } | null;
  fabric: Fabric;
  color: THREE.Color;
  lethal: number;
  pitched: boolean;

  constructor(info: InfoEx) {
    this.info = info;
    let ring = cleanRing(info.footprint);
    let kinds: string[] = info.edges && info.edges.length === ring.length ? [...info.edges] : ring.map(() => 'street');
    const flip = ringArea(ring) > 0;
    const orient = (r: Ring) => (ringArea(r) > 0 ? [...r].reverse() : r);
    if (flip) {
      const n = ring.length;
      kinds = ring.map((_, i) => kinds[(2 * n - 2 - i) % n]);
      ring = [...ring].reverse();
    }
    let cx = 0, cz = 0;
    for (const p of ring) { cx += p[0]; cz += p[1]; }
    cx /= ring.length; cz /= ring.length;
    let best = 0, ang = 0;
    for (const e of edgesOf(ring)) if (e.len > best) { best = e.len; ang = Math.atan2(e.tz, e.tx); }
    this.ox = cx; this.oy = info.baseY; this.oz = cz;
    this.c = Math.cos(ang); this.s = Math.sin(ang);
    this.toWorld.makeRotationY(-ang).setPosition(cx, info.baseY, cz);
    this.toLocal.copy(this.toWorld).invert();
    const loc = (r: Ring): Ring => r.map(([x, z]) => [this.lx(x, z), this.lz(x, z)]);
    this.ring = loc(ring); this.kinds = kinds;
    this.height = Math.max(2.5, info.topY - info.baseY);
    this.bottom = info.minY !== undefined && info.minY > info.baseY + 0.5 ? info.minY - info.baseY : 0;
    for (const [x, z] of this.ring) {
      this.minX = Math.min(this.minX, x); this.maxX = Math.max(this.maxX, x);
      this.minZ = Math.min(this.minZ, z); this.maxZ = Math.max(this.maxZ, z);
      this.radius = Math.max(this.radius, Math.hypot(x, z));
    }
    this.area = Math.max(4, -ringArea(this.ring));
    this.tiers = info.tiers && info.tiers.length > 1
      ? info.tiers.map((t, i) => ({ ring: loc(orient(cleanRing(t.footprint))), y0: i === 0 ? this.bottom : t.minY - info.baseY, y1: t.topY - info.baseY }))
      : [{ ring: this.ring, y0: this.bottom, y1: this.height }];
    this.volume = this.tiers.reduce((v, t) => v + -ringArea(t.ring) * Math.max(1, t.y1 - t.y0), 0);

    this.fh = clamp(info.floorHeight || 3.5, 2.4, 8);
    const gh = info.groundFloorHeight || this.fh;
    this.gridStart = info.gridStart ?? (Math.abs(gh - this.fh) > 0.05 ? gh : 0);
    this.bay = clamp(info.bayWidth || 3.2, 1, 12);
    this.win = info.windowWidth && info.windowHeight && !info.photoFacade
      ? { w: info.windowWidth, h: info.windowHeight, sill: info.windowSill ?? (1 - info.windowHeight) * 0.55 } : null;
    this.pitched = info.roof === 'gabled' || info.roof === 'hipped';

    const lv: number[] = [this.bottom];
    let y = this.gridStart > 0 ? this.gridStart : this.fh;
    let guard = 0;
    while (y < this.height - this.fh * 0.45 && guard++ < 200) {
      if (y > this.bottom + 1.5) lv.push(y);
      y += this.fh;
    }
    lv.push(this.height);
    this.levels = lv;

    this.fabric = fabricOf(info.surface, info.style);
    this.color = new THREE.Color(info.color ?? FABRIC[this.fabric].core);
    this.lethal = clamp(lethalPower(this.volume) * FABRIC[this.fabric].tough, 24, 92);
  }

  lx(x: number, z: number) { return (x - this.ox) * this.c + (z - this.oz) * this.s; }
  lz(x: number, z: number) { return -(x - this.ox) * this.s + (z - this.oz) * this.c; }
  wx(x: number, z: number) { return this.ox + x * this.c - z * this.s; }
  wz(x: number, z: number) { return this.oz + x * this.s + z * this.c; }
  local(p: THREE.Vector3, out = new THREE.Vector3()) { return out.set(this.lx(p.x, p.z), p.y - this.oy, this.lz(p.x, p.z)); }
  world(x: number, y: number, z: number, out = new THREE.Vector3()) { return out.set(this.wx(x, z), y + this.oy, this.wz(x, z)); }
  dirWorld(x: number, z: number, out = new THREE.Vector3()) { return out.set(x * this.c - z * this.s, 0, x * this.s + z * this.c); }
  dirLocal(x: number, z: number, out = new THREE.Vector3()) { return out.set(x * this.c + z * this.s, 0, -x * this.s + z * this.c); }

  tierAt(y: number) {
    for (let i = this.tiers.length - 1; i > 0; i--) if (y >= this.tiers[i].y0) return this.tiers[i];
    return this.tiers[0];
  }
  inside(x: number, z: number, y = this.bottom + 0.1) { return inRing(this.tierAt(y).ring, x, z); }
  get floors() { return this.levels.length - 1; }
  floorAt(y: number) {
    let i = 0;
    while (i < this.floors - 1 && this.levels[i + 1] <= y) i++;
    return i;
  }
  /** Roof height over a local point, or -Infinity. */
  roofAt(x: number, z: number) {
    for (let i = this.tiers.length - 1; i >= 0; i--) if (inRing(this.tiers[i].ring, x, z)) return this.tiers[i].y1;
    return -Infinity;
  }

  /** Closest point on the shell to a local point. */
  surface(p: THREE.Vector3, out: { p: THREE.Vector3; n: THREE.Vector3; d: number; roof: boolean; edge: number }) {
    const y = clamp(p.y, this.bottom, this.height);
    const t = this.tierAt(Math.min(y, this.height - 0.01));
    const nr = nearest(t.ring, p.x, p.z, _near);
    const ins = inRing(t.ring, p.x, p.z);
    const roof = this.roofAt(p.x, p.z);
    if (roof > -Infinity && p.y >= roof - 0.6) {
      out.p.set(p.x, roof, p.z); out.n.set(0, 1, 0); out.d = Math.max(0, p.y - roof); out.roof = true; out.edge = -1;
      return out;
    }
    if (ins && roof - p.y < nr.d) {
      out.p.set(p.x, roof, p.z); out.n.set(0, 1, 0); out.d = 0; out.roof = true; out.edge = -1;
      return out;
    }
    const yy = clamp(p.y, t.y0, t.y1);
    out.p.set(nr.x, yy, nr.z); out.n.set(nr.nx, 0, nr.nz);
    out.d = ins ? 0 : Math.hypot(nr.d, p.y - yy);
    out.roof = false; out.edge = nr.e;
    return out;
  }
}
const _near: Near = { d: 0, x: 0, z: 0, nx: 0, nz: 0, e: 0, t: 0 };
