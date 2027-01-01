import type { EventBus, Vec3 } from '@/contracts';

/**
 * `destruction:calm` event: thins the visuals of destruction inside a vertical cylinder for a while,
 * so a large power effect stays readable. Damage, holes and sound are untouched, and so is collision unless `depth` is set.
 * Every share is the fraction kept: 1 leaves that layer alone, 0 removes it.
 */
export interface CalmInfo {
  point: Vec3;
  /** Metres. 0 with an `id` ends that zone early. */
  radius: number;
  /** Seconds. Default 6. */
  duration?: number;
  /** Dust and smoke. Default 0.25. */
  dust?: number;
  /** Explosions and lingering flames. Default 0.35. */
  fire?: number;
  /** Flying debris. Default 0.5. */
  debris?: number;
  /** Slabs and rubble on craters made during the zone. Default 0.3. */
  slabs?: number;
  /** Optional cap in metres on how deep new craters dig, for blasts centred on the hero. Changes the floor. Off by default. */
  depth?: number;
  /** Re-emitting the same id moves and refreshes one zone. */
  id?: string;
}

export type CalmLayer = 'dust' | 'fire' | 'debris' | 'slabs';
interface Zone { id?: string; x: number; z: number; r: number; left: number; fade: number; dust: number; fire: number; debris: number; slabs: number; depth: number }

const MAX = 12, FADE = 1.5;
const share = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : d);

/** Zones heard by one module, which ages them with its own clock. */
export class Calm {
  zones: Zone[] = [];
  private credit = 40;
  private off?: () => void;
  constructor(events?: EventBus, onOpen?: (e: CalmInfo) => void) {
    this.off = events?.onAny?.('destruction:calm', (e: CalmInfo) => { if (this.add(e)) onOpen?.(e); });
  }
  get active() { return this.zones.length > 0; }

  add(e: CalmInfo) {
    if (!e) return false;
    const known = e.id !== undefined && this.zones.some((z) => z.id === e.id);
    if (known) this.zones = this.zones.filter((z) => z.id !== e.id);
    const p = e.point, r = Number(e.radius);
    if (!p || !(r > 0) || !Number.isFinite(p.x + p.z)) return false;
    const left = Number(e.duration) > 0 ? Math.min(60, Number(e.duration)) : 6;
    this.zones.push({ id: e.id, x: p.x, z: p.z, r: Math.min(r, 400), left, fade: Math.min(FADE, left * 0.3), dust: share(e.dust, 0.25), fire: share(e.fire, 0.35), debris: share(e.debris, 0.5), slabs: share(e.slabs, 0.3), depth: Number(e.depth) > 0 ? Number(e.depth) : Infinity });
    if (this.zones.length > MAX) this.zones.shift();
    return !known;
  }

  /** Share of a layer kept at x,z. Full strength inside 75% of the radius, easing out to its edge and over the last moments. */
  at(layer: CalmLayer, x: number, z: number) {
    let k = 1;
    for (let i = 0; i < this.zones.length; i++) {
      const q = this.zones[i], dx = x - q.x, dz = z - q.z, d2 = dx * dx + dz * dz;
      if (d2 >= q.r * q.r) continue;
      const w = Math.min(1, (1 - Math.sqrt(d2) / q.r) * 4, q.left / q.fade);
      k = Math.min(k, 1 - (1 - q[layer]) * w);
    }
    return k;
  }

  /** Deepest crater allowed at x,z. */
  depth(x: number, z: number) {
    let d = Infinity;
    for (const q of this.zones) if (Math.hypot(x - q.x, z - q.z) < q.r) d = Math.min(d, q.depth);
    return d;
  }

  /** Whether to emit one puff. On top of the share, a shared allowance stops hundreds of simultaneous hits from adding back up. */
  puff(k: number) {
    if (k >= 1) return true;
    if (!calmKeep(k) || this.credit < 1) return false;
    this.credit -= 1 - k * 0.8;
    return true;
  }

  update(dt: number) {
    this.credit = Math.min(40, this.credit + dt * 15);
    if (!this.zones.length) return;
    for (const z of this.zones) z.left -= dt;
    if (this.zones.some((z) => z.left <= 0)) this.zones = this.zones.filter((z) => z.left > 0);
  }
  clear() { this.zones = []; }
  dispose() { this.clear(); this.off?.(); }
}

/** Mapping from a kept share to what one particle or chunk does. */
export const calmKeep = (k: number) => k >= 1 || Math.random() < k * (1.6 - 0.6 * k);
export const calmAlpha = (k: number) => k * (1.8 - 0.8 * k);
export const calmSize = (k: number) => 0.45 + 0.55 * k;
export const calmLife = (k: number) => 0.4 + 0.6 * k;
