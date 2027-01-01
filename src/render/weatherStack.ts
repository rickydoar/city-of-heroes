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
  /** Snapshot objects handed out just before this layer began. */
  tokens: WeakSet<object>;
  /** Module that made the change; empty for explicit layers. */
  owner: string;
}
interface Caller { owner: string; site: string }
interface Read { sky: Sky; trace: Error }

const UNKNOWN = '?';
const MAX_READS = 32;
const MAX_DROPPED = 8;

/** Source locations on a stack trace, innermost first. Handles V8, Firefox and Safari formats. */
function frames(e: Error) {
  const out: string[] = [];
  for (const line of (e.stack ?? '').split('\n')) {
    const m = line.match(/((?:https?|file|blob):\/\/[^\s)]+?|[^\s(@]+\/[^\s():]+):(\d+):(\d+)/);
    if (m) out.push(`${m[1].replace(/\?.*$/, '')}:${m[2]}:${m[3]}`);
  }
  return out;
}
const fileOf = (frame: string) => frame.replace(/:\d+:\d+$/, '');
/** One owner per module or power pack: a folder under src in development, a chunk in a build. */
function moduleOf(file: string) {
  const m = file.match(/^(.*\/src\/(?:powers\/[^/]+|[^/]+))\//);
  return m ? m[1] : file;
}
const SELF = moduleOf(import.meta.url.replace(/\?.*$/, ''));

function caller(e: Error): Caller {
  const f = frames(e);
  const i = f.findIndex((x) => moduleOf(fileOf(x)) !== SELF);
  if (i < 0) return { owner: UNKNOWN, site: '' };
  // Calls made from the same function invocation share every frame outside it.
  return { owner: moduleOf(fileOf(f[i])), site: `${fileOf(f[i])}|${f.slice(i + 1).join('|')}` };
}

const copy = (s: Sky): Sky => ({ ...s, tint: s.tint.clone() });
const near = (a: number, b: number) => Math.abs(a - b) < 1e-4;
const sameTint = (a: THREE.Color, b: THREE.Color) => near(a.r, b.r) && near(a.g, b.g) && near(a.b, b.b);
const toTint = (t: THREE.ColorRepresentation | null) => (t === null ? new THREE.Color(1, 1, 1) : new THREE.Color(t));
const DEFAULT = (): Sky => ({ fog: 0.15, overcast: 0, storm: 0, tint: new THREE.Color(1, 1, 1) });

/**
 * Keeps overlapping weather changes apart. Callers save `render.weather`, change it and later
 * pass the saved values back. Each such change becomes a layer owned by the calling module, and
 * passing saved values back removes that layer, so effects can end in any order.
 */
export class WeatherStack {
  private base = DEFAULT();
  private layers: Layer[] = [];
  /** Layers ended along with an earlier one, whose own restore may still arrive. */
  private dropped: Layer[] = [];
  private reads: Read[] = [];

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
    if (w.tint !== undefined) this.base.tint = toTint(w.tint);
  }

  snapshot(): Sky {
    const sky = this.current;
    if (!this.reads.length) queueMicrotask(() => { this.reads = []; });
    if (this.reads.length >= MAX_READS) this.reads.shift();
    // The trace is only formatted if a change follows in the same tick.
    this.reads.push({ sky, trace: new Error() });
    return sky;
  }

  /** Explicit layering: returns a function that removes this change. */
  push(w: Weather) {
    const l = this.add(w, '', []);
    return () => { this.layers = this.layers.filter((x) => x !== l); };
  }

  private add(w: Weather, owner: string, tokens: object[]) {
    const l: Layer = { before: this.current, set: {}, owner, tokens: new WeakSet(tokens) };
    this.write(l, w);
    this.layers.push(l);
    return l;
  }
  private write(l: Layer, w: Weather) {
    for (const k of KEYS) if (w[k] !== undefined) l.set[k] = clamp(w[k]!, 0, 1);
    if (w.tint !== undefined) l.set.tint = toTint(w.tint);
  }

  /** Find the layer this call is undoing. */
  private undone(list: Layer[], w: Weather, owner: string): Layer | undefined {
    const tint = w.tint === undefined ? undefined : toTint(w.tint);
    const keys = KEYS.filter((k) => w[k] !== undefined);
    const complete = keys.length === KEYS.length && tint !== undefined;
    const mine = list.filter((l) => l.owner).reverse();
    const byToken = mine.find((l) => l.tokens.has(w) || (!!w.tint && typeof w.tint === 'object' && l.tokens.has(w.tint)));
    if (byToken) return byToken;
    const matches = (l: Layer) => {
      if (tint && !sameTint(tint, l.before.tint)) return false;
      if (!keys.every((k) => near(w[k]!, l.before[k]))) return false;
      if (l.set.tint && !tint && keys.length < KEYS.length) return false;
      return (keys.length > 0 || !!tint) && KEYS.every((k) => l.set[k] === undefined || keys.includes(k));
    };
    return mine.find((l) => (l.owner === owner || (owner === UNKNOWN && complete)) && matches(l));
  }

  apply(w: Weather) {
    const reads = this.reads;
    this.reads = [];
    const me = caller(new Error());

    const gone = this.undone(this.layers, w, me.owner);
    if (gone) {
      const i = this.layers.indexOf(gone);
      // Restoring the whole sky ends everything that module layered on top of this change.
      const whole = KEYS.every((k) => w[k] !== undefined);
      const later = whole ? this.layers.slice(i + 1).filter((l) => l.owner === gone.owner) : [];
      this.layers = this.layers.filter((l) => l !== gone && !later.includes(l));
      if (later.length) this.dropped = [...this.dropped, ...later].slice(-MAX_DROPPED);
      return;
    }

    const saved = reads.some((r) => caller(r.trace).site === me.site);
    const tokens = reads.flatMap((r) => [r.sky, r.sky.tint]);
    if (!saved && this.dropped.length) {
      const late = this.undone(this.dropped, w, me.owner);
      if (late) { this.dropped = this.dropped.filter((l) => l !== late); return; }
    }

    const reset = Object.keys(w).length === 0;
    const clear = w.fog === 0 && w.overcast === 0 && w.storm === 0 && w.tint == null;
    if (reset || (clear && !saved)) {
      this.layers = this.layers.filter((l) => l.owner !== me.owner);
      return;
    }

    if (saved) { this.add(w, me.owner, tokens); return; }
    // A follow-up without a fresh read extends the module's latest layer and brings it to the top.
    const mine = [...this.layers].reverse().find((l) => l.owner === me.owner);
    if (!mine) { this.add(w, me.owner, tokens); return; }
    this.write(mine, w);
    this.layers = [...this.layers.filter((l) => l !== mine), mine];
  }
}
