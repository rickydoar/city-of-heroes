import type { DestructionHandler, DestructionSystem, EventBus, ImpactInfo, SurfaceKind, Vec3 } from '@/contracts';
import { reportError } from './util';

export class Destruction implements DestructionSystem {
  private handlers: DestructionHandler[] = [];
  private provider: DestructionSystem['debris'];
  private depth = 0;
  /** While true (power previews), impacts leave the world untouched. */
  muted = false;

  constructor(private events: EventBus, fallback: DestructionSystem['debris']) {
    this.provider = fallback;
  }
  register(h: DestructionHandler) {
    this.handlers = [...this.handlers, h];
    return () => { this.handlers = this.handlers.filter((x) => x !== h); };
  }
  impact(i: ImpactInfo) {
    if (this.muted || !i || !(i.power > 0) || this.depth > 3) return;
    this.depth++;
    try {
      for (const h of this.handlers) {
        try { h.impact(i); } catch (err) { reportError('destruction handler', err); }
      }
      this.events.emit('world:impact', i);
    } finally {
      this.depth--;
    }
  }
  debris(point: Vec3, kind: SurfaceKind, amount: number, speed: number, dir?: Vec3) {
    try { this.provider(point, kind, amount, speed, dir); } catch (err) { reportError('debris', err); }
  }
  setDebrisProvider(fn: DestructionSystem['debris']) {
    this.provider = fn;
  }
}
