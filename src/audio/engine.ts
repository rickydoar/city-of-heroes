// Web Audio mixer and voice manager. Independent of the game so it can also run on an OfflineAudioContext.
import type { SoundHandle } from '@/contracts';
import { Bank } from './bank';
import { Cat, SoundDef } from './def';
import { Music } from './music';
import { clamp, Rng } from './dsp';

export interface P3 { x: number; y: number; z: number }
export type Bus = 'master' | 'music' | 'sfx' | 'ambience';
export interface PlayOpts { at?: P3; volume?: number; pitch?: number; loop?: boolean; duration?: number; delay?: number }

const CAT_LIMIT: Partial<Record<Cat, number>> = { step: 4, voice: 5, impact: 10, explosion: 6, destruction: 6, whoosh: 5, cast: 8, ambient: 4, loop: 10, melee: 6 };
const is2D = (c: Cat) => c === 'ui' || c === 'stinger' || c === 'ambience';

export class Voice implements SoundHandle {
  src: AudioBufferSourceNode | null = null;
  out: GainNode; att: GainNode; pan: StereoPannerNode | null = null; lp: BiquadFilterNode | null = null; send: GainNode | null = null;
  pos: P3 | null;
  vol: number; pitch: number;
  start: number; end = Infinity;
  dead = false; stopped = false;
  score = 0;
  /** Replacement voice this handle forwards to. */
  next: Voice | null = null;
  opts: PlayOpts;
  constructor(private e: Engine, public def: SoundDef, public loop: boolean, o: PlayOpts, public auto: boolean) {
    const ac = e.ac;
    this.opts = o;
    this.out = ac.createGain(); this.att = ac.createGain();
    this.vol = o.volume ?? 1;
    this.pitch = (o.pitch ?? 1) * (1 + (Math.random() * 2 - 1) * def.jitter);
    this.pos = o.at && !is2D(def.cat) && Number.isFinite(o.at.x + o.at.y + o.at.z) ? { x: o.at.x, y: o.at.y, z: o.at.z } : null;
    this.start = ac.currentTime + (o.delay ?? 0);
    this.out.gain.value = def.vol * this.vol;
    this.out.connect(this.att);
    let tail: AudioNode = this.att;
    if (this.pos) {
      this.lp = ac.createBiquadFilter(); this.lp.type = 'lowpass'; this.lp.Q.value = 0.5;
      this.pan = ac.createStereoPanner();
      tail.connect(this.lp); this.lp.connect(this.pan); tail = this.pan;
    }
    const bus = def.cat === 'ambience' || def.cat === 'ambient' ? e.amb : is2D(def.cat) ? e.ui : e.sfx;
    tail.connect(bus);
    if (def.verb > 0 && e.reverbOn) { this.send = ac.createGain(); this.send.gain.value = def.verb; tail.connect(this.send); this.send.connect(e.verbIn); }
    this.spatialize(true);
  }
  get level() { return this.def.vol * this.vol; }
  begin(b: AudioBuffer, o: PlayOpts) {
    if (this.stopped || this.dead) return;
    const ac = this.e.ac;
    const s = (this.src = ac.createBufferSource());
    s.buffer = b; s.loop = this.loop; s.playbackRate.value = this.pitch;
    s.connect(this.out);
    const t = Math.max(ac.currentTime, this.start);
    this.start = t;
    if (this.loop) {
      this.out.gain.setValueAtTime(0, t);
      this.out.gain.linearRampToValueAtTime(this.level, t + (this.def.cat === 'ambience' ? 1.5 : 0.08));
      s.start(t, Math.random() * b.duration * 0.9);
      if (o.duration && Number.isFinite(o.duration)) this.fadeAt(t + Math.max(0.05, o.duration), 0.25);
    } else {
      s.start(t);
      this.end = t + b.duration / this.pitch;
      if (o.duration && o.duration > 0 && t + o.duration < this.end) this.fadeAt(t + o.duration, Math.min(0.3, o.duration * 0.5 + 0.05));
    }
    s.onended = () => this.kill();
  }
  private fade: [number, number] | null = null;
  private fadeAt(t: number, f: number) {
    this.fade = [t, f];
    const g = this.out.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(this.level, t);
    g.linearRampToValueAtTime(0, t + f);
    this.end = t + f;
    try { this.src?.stop(t + f + 0.02); } catch { /* already stopped */ }
  }
  spatialize(now = false) {
    if (!this.pos || !this.pan || !this.lp) return;
    const { g, pan, cut, d } = this.e.spatial(this.pos, this.def);
    const t = this.e.ac.currentTime;
    if (now) { this.att.gain.value = g; this.pan.pan.value = pan; this.lp.frequency.value = cut; }
    else { this.att.gain.setTargetAtTime(g, t, 0.05); this.pan.pan.setTargetAtTime(pan, t, 0.05); this.lp.frequency.setTargetAtTime(cut, t, 0.08); }
    if (this.send && now) this.send.gain.value = this.def.verb * (1 + Math.min(1.5, d / 150));
    this.score = this.def.priority + g * 4 * Math.min(1.5, this.vol);
  }
  stop(fade = 0.15) {
    if (this.next) { this.next.stop(fade); return; }
    if (this.stopped || this.dead) return;
    this.stopped = true;
    if (!this.src) { this.kill(); return; }
    const t = this.e.ac.currentTime, f = Math.max(0.01, fade);
    const g = this.out.gain;
    g.cancelScheduledValues(t); g.setValueAtTime(g.value, t); g.linearRampToValueAtTime(0, t + f);
    this.end = Math.min(this.end, t + f);
    try { this.src.stop(t + f + 0.02); } catch { /* ignore */ }
  }
  setPosition(p: P3) { if (this.next) { this.next.setPosition(p); return; } if (this.pos && p && Number.isFinite(p.x + p.y + p.z)) { this.pos.x = p.x; this.pos.y = p.y; this.pos.z = p.z; } }
  setVolume(v: number) {
    if (this.next) { this.next.setVolume(v); return; }
    if (!Number.isFinite(v) || this.stopped || this.dead) return;
    this.vol = clamp(v, 0, 4);
    if (!this.src) return;
    const t = this.e.ac.currentTime, g = this.out.gain;
    if (this.fade) {
      if (t >= this.fade[0]) return;
      g.cancelScheduledValues(t); g.setTargetAtTime(this.level, t, 0.04); this.fadeAt(this.fade[0], this.fade[1]);
      return;
    }
    g.cancelScheduledValues(t); g.setTargetAtTime(this.level, t, 0.04);
  }
  setPitch(p: number) {
    if (this.next) { this.next.setPitch(p); return; }
    if (!Number.isFinite(p) || p <= 0) return;
    this.pitch = clamp(p, 0.1, 6);
    this.src?.playbackRate.setTargetAtTime(this.pitch, this.e.ac.currentTime, 0.04);
  }
  kill() {
    if (this.dead) return;
    this.dead = true;
    this.src?.disconnect(); this.out.disconnect(); this.att.disconnect(); this.lp?.disconnect(); this.pan?.disconnect(); this.send?.disconnect();
    this.e.remove(this);
  }
}

function impulse(ac: BaseAudioContext, secs: number): AudioBuffer {
  const sr = ac.sampleRate, n = Math.floor(sr * secs);
  const b = ac.createBuffer(2, n, sr);
  const rng = new Rng(99);
  for (let c = 0; c < 2; c++) {
    const d = b.getChannelData(c);
    let lp = 0;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const a = 0.6 - 0.5 * Math.sqrt(u); // darker as it decays
      lp += (rng.bi() - lp) * a;
      d[i] = lp * Math.pow(1 - u, 3) * Math.min(1, i / (sr * 0.01));
    }
    // early reflections off building fronts
    for (let k = 0; k < 10; k++) { const i = Math.floor(sr * rng.r(0.02, 0.25)); d[i] += rng.r(0.3, 0.8) * (rng.next() < 0.5 ? -1 : 1); }
  }
  return b;
}

export class Engine {
  bank: Bank;
  music: Music;
  master: GainNode; sfx: GainNode; ui: GainNode; amb: GainNode; mus: GainNode;
  private mverb: GainNode; private musDuck: GainNode; private ambDuck: GainNode; private worldFilter: BiquadFilterNode;
  verbIn: GainNode;
  analyser: AnalyserNode;
  reverbOn = true;
  maxVoices = 40;
  voices: Voice[] = [];
  listener = { x: 0, y: 0, z: 0, rx: 1, ry: 0, rz: 0, fx: 0, fy: 0, fz: -1 };
  volumes: Record<Bus, number> = { master: 0.9, music: 0.55, sfx: 0.9, ambience: 0.6 };
  private last = new Map<string, number>();
  private rr = new Map<string, number>();
  private duckUntil = 0; private duckAmt = 0;
  muffle = 0;
  played = 0; dropped = 0;

  constructor(public ac: BaseAudioContext, offline = false) {
    this.bank = new Bank(ac, !offline);
    this.bank.async = !offline;
    const G = (v = 1) => { const g = ac.createGain(); g.gain.value = v; return g; };
    this.master = G(this.volumes.master);
    const comp = ac.createDynamicsCompressor();
    comp.threshold.value = -14; comp.knee.value = 10; comp.ratio.value = 4; comp.attack.value = 0.004; comp.release.value = 0.25;
    const lim = ac.createDynamicsCompressor();
    lim.threshold.value = -3; lim.knee.value = 0; lim.ratio.value = 20; lim.attack.value = 0.001; lim.release.value = 0.1;
    this.analyser = ac.createAnalyser(); this.analyser.fftSize = 2048;
    this.master.connect(comp); comp.connect(lim); lim.connect(this.analyser); this.analyser.connect(ac.destination);

    this.worldFilter = ac.createBiquadFilter(); this.worldFilter.type = 'lowpass'; this.worldFilter.frequency.value = 20000; this.worldFilter.Q.value = 0.5;
    this.worldFilter.connect(this.master);
    this.sfx = G(this.volumes.sfx); this.sfx.connect(this.worldFilter);
    this.ui = G(this.volumes.sfx); this.ui.connect(this.master);
    this.ambDuck = G(); this.ambDuck.connect(this.worldFilter);
    this.amb = G(this.volumes.ambience); this.amb.connect(this.ambDuck);
    this.musDuck = G(); this.musDuck.connect(this.master);
    this.mus = G(this.volumes.music); this.mus.connect(this.musDuck);

    const conv = ac.createConvolver(); conv.buffer = impulse(ac, 2.6);
    this.verbIn = G(1);
    const hp = ac.createBiquadFilter(); hp.type = 'highpass'; hp.frequency.value = 180;
    const pre = ac.createDelay(0.1); pre.delayTime.value = 0.025;
    this.verbIn.connect(hp); hp.connect(pre); pre.connect(conv);
    const ret = G(0.9); conv.connect(ret); ret.connect(this.master);

    this.mverb = G(this.volumes.music); this.mverb.connect(this.verbIn);
    this.music = new Music(ac, this.bank, this.mus, this.mverb);
  }

  setVolume(bus: Bus, v: number) {
    if (!(bus in this.volumes) || !Number.isFinite(v)) return;
    v = clamp(v, 0, 2);
    this.volumes[bus] = v;
    const t = this.ac.currentTime;
    const node = { master: this.master, music: this.mus, sfx: this.sfx, ambience: this.amb }[bus];
    node.gain.setTargetAtTime(v, t, 0.05);
    if (bus === 'sfx') this.ui.gain.setTargetAtTime(v, t, 0.05);
    if (bus === 'music') this.mverb.gain.setTargetAtTime(v, t, 0.05);
  }

  /** Lowpass the world (pause, death, slow motion). 0 = clear, 1 = heavily muffled. */
  setMuffle(a: number) {
    if (Math.abs(a - this.muffle) < 0.01) return;
    this.muffle = a;
    this.worldFilter.frequency.setTargetAtTime(20000 * Math.pow(0.025, clamp(a)), this.ac.currentTime, 0.15);
  }

  setListener(p: P3, fwd: P3, right: P3) {
    const l = this.listener;
    l.x = p.x; l.y = p.y; l.z = p.z; l.fx = fwd.x; l.fy = fwd.y; l.fz = fwd.z; l.rx = right.x; l.ry = right.y; l.rz = right.z;
  }

  spatial(p: P3, d: SoundDef) {
    const l = this.listener;
    const dx = p.x - l.x, dy = p.y - l.y, dz = p.z - l.z;
    const dist = Math.sqrt(dx * dx + dy * dy + dz * dz);
    if (dist >= d.range) return { g: 0, pan: 0, cut: 500, d: dist };
    let g = dist <= d.ref ? 1 : Math.pow(d.ref / dist, 0.9);
    const edge = clamp((d.range - dist) / (d.range * 0.3));
    g *= edge;
    const inv = dist > 0.01 ? 1 / dist : 0;
    const side = (dx * l.rx + dy * l.ry + dz * l.rz) * inv;
    const front = (dx * l.fx + dy * l.fy + dz * l.fz) * inv;
    const pan = clamp(side, -1, 1) * 0.8 * clamp(dist / 4);
    const far = clamp((dist - d.ref) / (d.range - d.ref));
    let cut = 20000 * Math.pow(0.06, Math.sqrt(far));
    if (front < 0) cut *= 1 + front * 0.35;
    return { g, pan, cut: Math.max(400, cut), d: dist };
  }

  play(def: SoundDef, o: PlayOpts = {}, auto = false): Voice | null {
    const now = this.ac.currentTime + (o.delay ?? 0);
    const loop = o.loop ?? def.loop;
    // A looping sound started without `loop: true` may never be stopped by its caller, so cap it.
    if (loop && o.loop === undefined && o.duration === undefined && !auto) o = { ...o, duration: def.cat === 'ambience' ? 30 : 6 };
    if (o.volume !== undefined && !(o.volume > 0) && !loop) return null;
    if (o.pitch !== undefined && !(o.pitch > 0)) o = { ...o, pitch: 1 };
    let g = 1;
    if (o.at && !is2D(def.cat)) {
      g = this.spatial(o.at, def).g;
      if (g < 0.01 && !loop) { this.dropped++; return null; }
    }
    if (!loop) {
      const last = this.last.get(def.name);
      if (last !== undefined && Math.abs(now - last) < def.gap) { this.dropped++; return null; }
    }
    // per-sound and per-category limits: steal the oldest
    const same = this.voices.filter((v) => v.def === def && !v.stopped);
    const limit = loop ? Math.max(def.max, 4) : def.max;
    if (same.length >= limit) { if (loop && same.every((v) => v.loop)) return null; same[0].stop(0.05); }
    const cl = CAT_LIMIT[def.cat];
    const score = def.priority + g * 4 * Math.min(1.5, o.volume ?? 1);
    if (cl && !loop) {
      const inCat = this.voices.filter((v) => v.def.cat === def.cat && !v.stopped && !v.loop);
      if (inCat.length >= cl) {
        const victim = inCat.reduce((a, b) => (b.score < a.score ? b : a));
        if (victim.score > score + 1) { this.dropped++; return null; }
        victim.stop(0.06);
      }
    }
    if (def.cat !== 'ambience') {
      const live = this.voices.filter((v) => !v.stopped && v.def.cat !== 'ambience');
      if (live.length >= this.maxVoices) {
        let victim: Voice | null = null;
        for (const v of live) if (!v.loop && (!victim || v.score < victim.score)) victim = v;
        if (!victim || (!loop && victim.score > score)) { this.dropped++; return null; }
        victim.stop(0.05);
      }
    }
    if (!loop) this.last.set(def.name, now);

    const v = new Voice(this, def, loop, o, auto);
    v.score = score;
    // thin out crowded repeats of the same sound
    if (same.length > 1 && !loop) v.out.gain.value *= 1 / Math.sqrt(same.length * 0.7 + 0.3);
    this.voices.push(v);
    this.played++;

    const idx = ((this.rr.get(def.name) ?? Math.floor(Math.random() * def.variants)) + 1) % def.variants;
    this.rr.set(def.name, idx);
    let buf = this.bank.peek(def.name, idx);
    if (!buf) {
      if (!this.bank.async) buf = this.bank.now(def.name, idx);
      else {
        buf = this.bank.any(def, idx);
        if (buf) this.bank.request(def.name, idx);
        else if (this.bank.canRenderNow(def)) buf = this.bank.now(def.name, idx);
      }
    }
    if (buf) v.begin(buf, o);
    else {
      const asked = this.ac.currentTime;
      const grace = def.cat === 'stinger' || def.cat === 'ultimate' || def.priority >= 9 ? 1.5 : 0.5;
      this.bank.request(def.name, 0, (b) => { if (loop || this.ac.currentTime - asked < grace) v.begin(b, o); else v.kill(); });
    }
    if (def.duck > 0 && g > 0.25) this.duck(def.duck * Math.min(1, g * 1.5) * Math.min(1, o.volume ?? 1), Math.min(3, def.dur * 0.5), o.delay ?? 0);
    return v;
  }

  /** Swap a just-started voice for another sound while keeping the caller's handle valid. */
  replace(v: Voice, def: SoundDef) {
    if (v.stopped || v.dead) return;
    const n = this.play(def, { ...v.opts, at: v.pos ?? undefined, volume: v.vol, delay: 0 });
    if (!n) return;
    v.stop(0.03);
    v.next = n;
  }

  duck(a: number, hold: number, delay = 0) {
    const t = this.ac.currentTime + delay;
    if (t < this.duckUntil && a < this.duckAmt) return;
    this.duckAmt = a; this.duckUntil = t + hold;
    for (const [n, k] of [[this.musDuck, 0.8], [this.ambDuck, 1]] as const) {
      n.gain.cancelScheduledValues(t);
      n.gain.setTargetAtTime(1 - a * k, t, 0.05);
      n.gain.setTargetAtTime(1, t + hold, 0.6);
    }
  }

  remove(v: Voice) { const i = this.voices.indexOf(v); if (i >= 0) this.voices.splice(i, 1); }

  update(dt: number) {
    const now = this.ac.currentTime;
    for (let i = this.voices.length - 1; i >= 0; i--) {
      const v = this.voices[i];
      if (v.src && now > v.end + 0.5) { v.kill(); continue; }
      if (v.pos) v.spatialize();
    }
    this.music.update(dt);
  }

  stopAll(fade = 0.2, filter?: (v: Voice) => boolean) { for (const v of [...this.voices]) if (!filter || filter(v)) v.stop(fade); }
}
