import * as THREE from 'three';
import { clamp } from '@/core/util';

export type Weather = { fog?: number; overcast?: number; storm?: number; tint?: THREE.ColorRepresentation };
export interface Sky { fog: number; overcast: number; storm: number; tint: THREE.Color }
const KEYS = ['fog', 'overcast', 'storm'] as const;
type Key = (typeof KEYS)[number];

interface Layer {
  /** What was showing when the layer began. */
  before: Sky;
  /** What this layer asked for. */
  set: Partial<Record<Key, number>> & { tint?: THREE.Color };
  /** The caller read `weather` just before, so it means to restore it. */
  saved: boolean;
  /** Snapshot objects handed out just before this layer. */
  tokens: WeakSet<object>;
  owner: string;
}

/** Source file of whoever called into the renderer, used to tie follow-up changes to their layer. */
function caller() {
  const lines = (new Error().stack ?? '').split('\n').slice(1).filter((s) => /\/|@/.test(s));
  const files = lines.map((s) => (s.match(/[^\s(@]+\/[^\s():]+/) ?? [''])[0].replace(/\?.*/, ''));
  const inner = files.filter((f) => /weatherStack|render\/index/.test(f));
  return files.find((f) => f && !inner.includes(f)) ?? '';
}

const copy = (s: Sky): Sky => ({ ...s, tint: s.tint.clone() });
const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
const sameTint = (a: THREE.Color, b: THREE.Color) => near(a.r, b.r) && near(a.g, b.g) && near(a.b, b.b);
const DEFAULT = (): Sky => ({ fog: 0.15, overcast: 0, storm: 0, tint: new THREE.Color(1, 1, 1) });

/**
 * Keeps overlapping weather changes apart. Callers save `render.weather`, change it and later
 * pass the saved values back. Each such change becomes a layer, and passing saved values back
 * removes that layer, so effects from different modules can end in any order.
 */
export class WeatherStack {
  private base = DEFAULT();
  private layers: Layer[] = [];
  private reads: object[] = [];
  private reading = false;

  get current(): Sky {
    const s = copy(this.base);
    for (const l of this.layers) {
      for (const k of KEYS) if (l.set[k] !== undefined) s[k] = l.set[k]!;
      if (l.set.tint) s.tint.copy(l.set.tint);
    }
    return s;
  }

  /** Change the weather underneath every layer. */
  setBase(w: Weather) {
    for (const k of KEYS) if (w[k] !== undefined) this.base[k] = clamp(w[k]!, 0, 1);
  }

  snapshot(): Sky {
    const s = this.current;
    if (!this.reading) {
      this.reading = true;
      this.reads = [];
      queueMicrotask(() => { this.reading = false; });
    }
    this.reads.push(s, s.tint);
    return s;
  }

  /** Explicit layering: returns a function that removes this change. */
  push(w: Weather) {
    const l = this.add(w, true, '');
    return () => { this.layers = this.layers.filter((x) => x !== l); };
  }

  private add(w: Weather, saved: boolean, owner: string) {
    const l: Layer = { before: this.current, set: {}, saved, owner, tokens: new WeakSet(saved ? this.reads : []) };
    this.write(l, w);
    this.layers.push(l);
    return l;
  }
  private write(l: Layer, w: Weather) {
    for (const k of KEYS) if (w[k] !== undefined) l.set[k] = clamp(w[k]!, 0, 1);
    if (w.tint !== undefined) l.set.tint = w.tint === null ? new THREE.Color(1, 1, 1) : new THREE.Color(w.tint);
  }

  /** Find the layer this call is undoing. */
  private undone(w: Weather, owner: string): Layer | undefined {
    const tint = w.tint === undefined ? undefined : w.tint === null ? new THREE.Color(1, 1, 1) : new THREE.Color(w.tint);
    const keys = KEYS.filter((k) => w[k] !== undefined);
    const full = keys.length === 3;
    for (let i = this.layers.length - 1; i >= 0; i--) {
      const l = this.layers[i];
      if (!l.saved || !l.owner) continue;
      if (l.tokens.has(w) || (w.tint && typeof w.tint === 'object' && l.tokens.has(w.tint))) return l;
      if (l.owner !== owner) continue;
      if (!keys.length || !keys.every((k) => near(w[k]!, l.before[k]))) continue;
      if (tint && !sameTint(tint, l.before.tint)) continue;
      const own = KEYS.filter((k) => l.set[k] !== undefined);
      if (!own.every((k) => keys.includes(k))) continue;
      // A partial match from the same caller that restores every field it set counts too.
      if (full || own.length) return l;
    }
    return undefined;
  }

  apply(w: Weather) {
    const reset = Object.keys(w).length === 0;
    const clear = w.fog === 0 && w.overcast === 0 && w.storm === 0 && w.tint == null;
    const saved = this.reading;
    this.reading = false;
    const owner = caller() || '?';
    if (reset || clear) {
      // End the caller's own changes and any unsaved ones; other saved layers keep their own restore.
      this.layers = this.layers.filter((l) => l.saved && l.owner !== owner);
      if (reset) this.base = DEFAULT();
      else if (!this.layers.length) this.base = { fog: 0, overcast: 0, storm: 0, tint: new THREE.Color(1, 1, 1) };
      return;
    }
    const gone = this.undone(w, owner);
    if (gone) { this.layers = this.layers.filter((l) => l !== gone); return; }
    if (saved) { this.add(w, true, owner); return; }
    // A follow-up without a fresh read extends the caller's latest layer.
    const mine = [...this.layers].reverse().find((l) => l.owner === owner);
    if (mine) this.write(mine, w);
    else this.add(w, false, owner);
  }
}
