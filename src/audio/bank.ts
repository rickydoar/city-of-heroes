// Cache of rendered sounds. Renders in background workers, with a synchronous path for short synthesized sounds.
import { getDef, renderFull, sampled, SoundDef } from './library';
import { Rendered } from './dsp';
import { PackId, PACK_IDS, PACK_RATE, setPack, hasPack, toInt16 } from './samples';

interface Job { name: string; v: number }
const key = (n: string, v: number) => `${n}#${v}`;

/** Asset base. The dev server serves public/ from the root even when a harness page lives in a subfolder. */
export const assetBase = () => (import.meta.env.DEV && import.meta.env.BASE_URL.startsWith('.') ? '/' : import.meta.env.BASE_URL);

export class Bank {
  private bufs = new Map<string, AudioBuffer>();
  private waiting = new Map<string, ((b: AudioBuffer) => void)[]>();
  private urgent: Job[] = [];
  private bg: Job[] = [];
  private held: Job[] = [];
  private queued = new Set<string>();
  private stale = new Set<string>();
  private refresh = new Set<string>();
  private workers: { w: Worker; busy: Job | null }[] = [];
  private timer: ReturnType<typeof setTimeout> | null = null;
  private raw = new Map<PackId, ArrayBuffer>();
  private loading = false;
  private settled = false;
  private disposed = false;
  /** Sample packs currently available to the renderer. */
  readonly packs = new Set<PackId>();
  bytes = 0;
  /** When false (offline rendering) nothing is deferred. */
  async = true;

  constructor(private ac: BaseAudioContext, useWorkers = true) {
    if (!useWorkers || typeof Worker === 'undefined') return;
    const n = (navigator.hardwareConcurrency || 4) >= 4 ? 2 : 1;
    try {
      for (let i = 0; i < n; i++) {
        const w = new Worker(new URL('./worker.ts', import.meta.url), { type: 'module' });
        const slot = { w, busy: null as Job | null };
        w.onmessage = (e) => {
          const { name, v, sr, ch, error, mixed } = e.data;
          slot.busy = null;
          if (error) { console.warn('[audio] render failed', name, error); this.queued.delete(key(name, v)); this.waiting.delete(key(name, v)); }
          else this.store(name, v, { sr, ch }, mixed);
          this.pump();
        };
        w.onerror = (e) => { e.preventDefault?.(); this.dropWorkers(); };
        this.workers.push(slot);
      }
    } catch { this.dropWorkers(); }
  }

  get size() { return this.bufs.size; }
  get pending() { return this.queued.size; }

  private dropWorkers() {
    if (!this.workers.length) return;
    for (const s of this.workers) { if (s.busy) this.urgent.unshift(s.busy); s.w.terminate(); }
    this.workers = [];
    for (const [id, data] of this.raw) this.decode(data, id).then((p) => setPack(id, p.ch, p.sr)).catch(() => {});
    this.pump();
  }

  private async decode(data: ArrayBuffer, id: PackId) {
    const buf = await new OfflineAudioContext(1, 1, PACK_RATE[id]).decodeAudioData(data.slice(0));
    return { sr: buf.sampleRate, ch: Array.from({ length: buf.numberOfChannels }, (_, i) => toInt16(buf.getChannelData(i))) };
  }

  /** Fetch and decode the recorded sample packs. Sampled sounds wait briefly; synthesis covers any failure. */
  async loadSamples(base = assetBase(), maxWait = 5000) {
    const ids = PACK_IDS.filter((id) => !(hasPack(id) && !this.workers.length));
    this.loading = true;
    const release = () => {
      if (!this.loading) return;
      this.loading = false;
      for (const j of this.held) (this.waiting.has(key(j.name, j.v)) ? this.urgent : this.bg).push(j);
      this.held = [];
      this.pump();
    };
    const timer = setTimeout(release, maxWait);
    await Promise.all(ids.map(async (id) => {
      try {
        const res = await fetch(`${base}audio/${id}.mp3`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.arrayBuffer();
        const p = await this.decode(data, id);
        if (this.disposed) return;
        if (this.workers.length) {
          this.raw.set(id, data);
          this.workers.forEach((s, i) => {
            const last = i === this.workers.length - 1;
            s.w.postMessage({ pack: id, sr: p.sr, ch: p.ch }, last ? p.ch.map((c) => c.buffer as ArrayBuffer) : []);
          });
        } else setPack(id, p.ch, p.sr);
        this.packs.add(id);
      } catch (err) { console.warn(`[audio] sample pack ${id} unavailable, using synthesis`, err); }
    }));
    clearTimeout(timer);
    release();
    if (this.disposed || !this.packs.size) return;
    this.settled = this.packs.size === PACK_IDS.length;
    // Re-render anything produced before the samples arrived.
    for (const k of this.stale) { const [n, v] = k.split('#'); this.request(n, +v, undefined, false, true); }
    this.stale.clear();
  }

  private store(name: string, v: number, r: Rendered, mixed: boolean): AudioBuffer {
    const k = key(name, v);
    let b = this.bufs.get(k);
    if (b && mixed && this.refresh.delete(k)) { this.bytes -= b.length * b.numberOfChannels * 4; b = undefined; }
    if (!b) {
      if (!mixed && sampled(getDef(name)!)) this.stale.add(k);
      const nb = (b = this.ac.createBuffer(r.ch.length, r.ch[0].length, r.sr));
      r.ch.forEach((c, i) => nb.getChannelData(i).set(c));
      this.bufs.set(k, b);
      this.bytes += r.ch.length * r.ch[0].length * 4;
    }
    this.queued.delete(k);
    const cbs = this.waiting.get(k);
    if (cbs) { this.waiting.delete(k); for (const cb of cbs) cb(b); }
    if (this.settled && this.stale.delete(k)) this.request(name, v, undefined, false, true);
    return b;
  }

  peek(name: string, v = 0) { return this.bufs.get(key(name, v)); }

  /** Any already rendered variant. */
  any(d: SoundDef, start: number): AudioBuffer | undefined {
    for (let i = 0; i < d.variants; i++) { const b = this.peek(d.name, (start + i) % d.variants); if (b) return b; }
    return undefined;
  }

  /** Whether rendering on the main thread right now is cheap and complete. */
  canRenderNow(d: SoundDef) {
    if (!this.async) return true;
    if (d.dur > 1.0 || d.stereo) return false;
    return !(sampled(d) && this.workers.length && (this.packs.size || this.loading));
  }

  now(name: string, v = 0): AudioBuffer {
    const b = this.peek(name, v);
    if (b) return b;
    const { r, mixed } = renderFull(getDef(name)!, v);
    return this.store(name, v, r, mixed);
  }

  request(name: string, v: number, cb?: (b: AudioBuffer) => void, urgent = !!cb, refresh = false) {
    const k = key(name, v);
    const b = this.bufs.get(k);
    if (b && !refresh) { cb?.(b); return; }
    if (refresh) this.refresh.add(k);
    if (cb) { const l = this.waiting.get(k); if (l) l.push(cb); else this.waiting.set(k, [cb]); }
    const d = getDef(name);
    const hold = this.loading && !!d && sampled(d) && (!urgent || d.loop || d.cat === 'music');
    if (this.queued.has(k)) {
      if (urgent && !hold) for (const q of [this.bg, this.held]) { const i = q.findIndex((j) => j.name === name && j.v === v); if (i >= 0) this.urgent.push(...q.splice(i, 1)); }
    } else {
      this.queued.add(k);
      (hold ? this.held : urgent ? this.urgent : this.bg).push({ name, v });
    }
    this.pump();
  }

  preload(names: Iterable<string>, allVariants = false) {
    const list = [...names];
    for (const n of list) if (getDef(n)) this.request(n, 0);
    if (allVariants) for (const n of list) { const d = getDef(n); if (d) for (let v = 1; v < d.variants; v++) this.request(n, v); }
  }

  private pump() {
    if (this.workers.length) {
      for (const s of this.workers) {
        if (s.busy) continue;
        const j = this.next();
        if (!j) return;
        s.busy = j;
        s.w.postMessage(j);
      }
    } else if (!this.timer && (this.urgent.length || this.bg.length) && this.async) {
      this.timer = setTimeout(() => {
        this.timer = null;
        const j = this.next();
        if (j) { const { r, mixed } = renderFull(getDef(j.name)!, j.v); this.store(j.name, j.v, r, mixed); }
        this.pump();
      }, this.urgent.length ? 0 : 30);
    }
  }

  private next(): Job | undefined {
    for (;;) {
      const j = this.urgent.shift() ?? this.bg.shift();
      if (!j) return j;
      const k = key(j.name, j.v);
      if (!this.bufs.has(k) || this.refresh.has(k)) return j;
    }
  }

  dispose() {
    this.disposed = true;
    for (const s of this.workers) s.w.terminate();
    this.workers = [];
    if (this.timer) clearTimeout(this.timer);
    this.urgent = []; this.bg = []; this.held = []; this.waiting.clear(); this.bufs.clear(); this.raw.clear();
  }
}
