import type { Entity, EventBus, GameEvents } from '@/contracts';
import { reportError } from './util';

type Handler = (e: any) => void;

export class Bus implements EventBus {
  private handlers = new Map<string, Handler[]>();
  private killed = new WeakSet<Entity>();
  /** Return true to drop an event. Listeners stay registered, so hasListeners() is unaffected. */
  blocked: ((k: string, e: any) => boolean) | null = null;

  on<K extends keyof GameEvents>(k: K, fn: (e: GameEvents[K]) => void) {
    return this.onAny(k, fn);
  }
  emit<K extends keyof GameEvents>(k: K, e: GameEvents[K]) {
    this.emitAny(k, e);
  }
  once<K extends keyof GameEvents>(k: K, fn: (e: GameEvents[K]) => void) {
    const off = this.on(k, (e) => {
      off();
      fn(e);
    });
    return off;
  }
  onAny(k: string, fn: Handler) {
    // Copy-on-write so handlers may unsubscribe during dispatch.
    this.handlers.set(k, [...(this.handlers.get(k) ?? []), fn]);
    return () => {
      const list = this.handlers.get(k);
      if (list) this.handlers.set(k, list.filter((h) => h !== fn));
    };
  }
  emitAny(k: string, e?: any) {
    if (this.blocked?.(k, e)) return;
    if (k === 'entity:killed' && e?.target) {
      // Both combat and an entity's own takeDamage may report the same death.
      if (this.killed.has(e.target)) return;
      this.killed.add(e.target);
    } else if (k === 'entity:spawned' && e?.entity) {
      this.killed.delete(e.entity);
    }
    const list = this.handlers.get(k);
    if (!list) return;
    for (let i = 0; i < list.length; i++) {
      try {
        list[i](e);
      } catch (err) {
        reportError(`event ${k}`, err);
      }
    }
  }
  /** Allow another death event for an entity that came back to life. */
  revive(e: Entity) {
    this.killed.delete(e);
  }
  hasListeners(k: string) {
    return (this.handlers.get(k)?.length ?? 0) > 0;
  }
}
