import type { Entity, EventBus, Vec3 } from '@/contracts';
import { clamp, smoothstep } from './util';

interface Zone { center: Vec3; radius: number; scale: number; t: number; dur: number; source?: Entity }

/** Only traffic and civilians slow here; the emitting power already slows enemies with a status. */
export const DILATED = new Set(['city']);

/** Slows the city simulation around a point while the player and powers keep full speed. */
export class TimeDilation {
  private zones: Zone[] = [];
  /** Scale applied to the last step. */
  scale = 1;

  constructor(events: EventBus) {
    events.onAny('powers:timeDilation', (e) => {
      if (!e) return;
      const source: Entity | undefined = e.source;
      const dur = Number(e.duration) || 0;
      this.zones = this.zones.filter((z) => z.source !== source);
      if (dur <= 0) return;
      const center = e.center ?? source?.position;
      if (!center) return;
      this.zones.push({ center: center.clone(), radius: Number(e.radius) || 50, scale: clamp(Number(e.scale ?? 0.2), 0.02, 1), t: 0, dur: Math.min(dur, 30), source });
    });
    events.on('player:died', () => this.clear());
    events.onAny('game:reset', () => this.clear());
  }

  clear() { this.zones = []; this.scale = 1; }

  step(dt: number, at: Vec3) {
    let s = 1;
    for (const z of this.zones) {
      z.t += dt;
      const c = z.source?.position ?? z.center;
      const k = smoothstep(0, 0.25, z.t) * smoothstep(0, 0.4, z.dur - z.t) * (1 - smoothstep(z.radius, z.radius * 1.5, c.distanceTo(at)));
      s = Math.min(s, 1 + (z.scale - 1) * k);
    }
    if (this.zones.length) this.zones = this.zones.filter((z) => z.t < z.dur);
    return (this.scale = s);
  }
}
