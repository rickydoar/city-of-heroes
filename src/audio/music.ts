// Adaptive generative score. Each state is a step sequencer whose layers enter with intensity.
import { Bank } from './bank';
import { ROOTS } from './sounds/instruments';
import { Rng } from './dsp';

export type MusicState = 'menu' | 'calm' | 'explore' | 'tension' | 'combat' | 'boss' | 'victory' | 'none';
export const MUSIC_STATES: MusicState[] = ['menu', 'calm', 'explore', 'tension', 'combat', 'boss', 'victory', 'none'];

// chords as [root midi (octave 3), ...intervals]
type Chord = [number, number[]];
const m = (r: number): Chord => [r, [0, 3, 7]];
const M = (r: number): Chord => [r, [0, 4, 7]];
const D = 50, Eb = 51, F = 53, G = 55, A = 57, Bb = 46, C = 48;

/** Heroic leitmotif in D minor: [step, midi, length in steps] over 4 bars of 16 steps. */
const THEME: [number, number, number][] = [
  [0, 62, 6], [6, 69, 2], [8, 69, 8], [16, 70, 6], [22, 69, 2], [24, 65, 8],
  [32, 67, 6], [38, 65, 2], [40, 64, 4], [44, 60, 4], [48, 62, 14],
];
const THEME_B: [number, number, number][] = [
  [0, 74, 6], [6, 72, 2], [8, 69, 8], [16, 70, 4], [20, 74, 4], [24, 77, 8],
  [32, 76, 6], [38, 74, 2], [40, 72, 4], [44, 76, 4], [48, 74, 14],
];
const THEME_MAJ: [number, number, number][] = [
  [0, 62, 6], [6, 69, 2], [8, 69, 8], [16, 71, 6], [22, 69, 2], [24, 66, 8],
  [32, 67, 4], [36, 71, 4], [40, 74, 8], [48, 73, 6], [54, 76, 2], [56, 74, 8],
];

interface Song { bpm: number; chords: Chord[]; barsPerChord: number; insts: string[]; gain: number; play(p: Player, bar: number, s: number, ch: Chord, I: number): void }

const tones = (c: Chord, oct = 0) => c[1].map((i) => c[0] + i + oct * 12);
const pat = (p: string, s: number) => { const ch = p[s % p.length]; return ch === 'x' ? 1 : ch === 'X' ? 1.3 : ch === 'o' ? 0.55 : 0; };

function melody(p: Player, th: [number, number, number][], bar: number, s: number, inst: string, g: number, tr = 0) {
  const pos = (bar % 4) * 16 + s;
  for (const [st, n, len] of th) if (st === pos) p.note(inst, n + tr, g, len);
}

const SONGS: Record<Exclude<MusicState, 'none'>, Song> = {
  menu: {
    bpm: 76, chords: [m(D), M(Bb), M(F), M(C)], barsPerChord: 1, gain: 0.94, insts: ['strings', 'brass', 'choir', 'piano', 'timp', 'boom', 'taiko'],
    play(p, bar, s, ch) {
      const sec = Math.floor(bar / 4) % 4;
      if (s === 0) {
        for (const n of tones(ch)) p.note('strings', n, 0.16, 16);
        p.note('strings', ch[0] - 12, 0.2, 16);
        if (sec >= 1) for (const n of tones(ch, 1)) p.note('choir', n, 0.08, 16);
        if (bar % 4 === 0) p.hit('boom', 0.35);
        p.hit('timp', 0.3);
      }
      if (s % 2 === 0) { const t = tones(ch, 1); p.note('piano', t[[0, 1, 2, 1, 0, 2, 1, 2][s / 2]] + (s >= 8 ? 12 : 0), 0.13, 6); }
      if (sec === 1 || sec === 3) melody(p, THEME, bar, s, 'brass', 0.3);
      if (sec === 2) melody(p, THEME_B, bar, s, 'strings', 0.3, -12);
      if (sec === 3) { melody(p, THEME, bar, s, 'strings', 0.2, 12); const v = pat('x.....x.x...x.o.', s); if (v) p.hit('taiko', 0.25 * v); }
    },
  },
  calm: {
    bpm: 64, chords: [[D, [0, 4, 7, 11]], [47, [0, 3, 7, 10]], [43, [0, 4, 7, 11]], [45, [0, 5, 7, 9]]], barsPerChord: 2, gain: 0.91, insts: ['pad', 'piano', 'pluck'],
    play(p, bar, s, ch) {
      if (s === 0 && bar % 2 === 0) { for (const n of tones(ch)) p.note('pad', n + 12, 0.13, 32); p.note('pad', ch[0], 0.16, 32); }
      if (s % 4 === 0 && p.rng.next() < 0.4) p.note('piano', p.rng.pick(tones(ch, 2)), 0.12, 8);
      if (s % 2 === 1 && p.rng.next() < 0.08) p.note('pluck', p.rng.pick(tones(ch, 2)), 0.08, 4);
    },
  },
  explore: {
    bpm: 92, chords: [m(D), M(Bb), M(F), M(C), m(D), M(Bb), m(G), M(A)], barsPerChord: 2, gain: 0.79, insts: ['pad', 'pluck', 'strings', 'piano', 'shaker', 'kick', 'taikoHi', 'brass'],
    play(p, bar, s, ch, I) {
      const sec = Math.floor(bar / 8) % 2;
      if (s === 0 && bar % 2 === 0) { for (const n of tones(ch)) p.note('pad', n + 12, 0.12, 32); p.note('strings', ch[0] - 12, 0.16, 32); }
      const arp = [0, 2, 1, 2, 0, 2, 1, 2];
      if (s % 2 === 0) { const t = tones(ch, 1); p.note('pluck', t[arp[s / 2]] + (s === 6 || s === 14 ? 12 : 0), s % 8 === 0 ? 0.16 : 0.1, 4); }
      if (s % 4 === 2 && p.rng.next() < 0.18) p.note('piano', p.rng.pick(tones(ch, 2)), 0.1, 8);
      if (I > 0.25 || sec) { const v = pat('o.x.o.x.o.x.o.xo', s); if (v) p.hit('shaker', 0.05 * v); }
      if (I > 0.3) { if (pat('x.......x.......', s)) p.hit('kick', 0.18); if (pat('......x.......x.', s)) p.hit('taikoHi', 0.1); }
      if (sec && bar % 8 < 4) melody(p, THEME, bar, s, I > 0.5 ? 'brass' : 'strings', 0.16);
    },
  },
  tension: {
    bpm: 100, chords: [m(D), m(D), M(Eb), m(D), m(D), m(D), M(Bb), M(A)], barsPerChord: 1, gain: 0.71, insts: ['strings', 'stacc', 'bass', 'taiko', 'taikoHi', 'hat', 'choir', 'boom'],
    play(p, bar, s, ch, I) {
      if (s === 0) { p.note('strings', ch[0] - 12, 0.22, 16); p.note('strings', ch[0] + 7, 0.08, 16); if (bar % 4 === 0) p.hit('boom', 0.3); if (I > 0.5) p.note('choir', ch[0] + 24, 0.06, 16); }
      if (s % 2 === 0) p.note('stacc', ch[0] - 12 + (s === 6 || s === 14 ? 12 : 0), s % 4 === 0 ? 0.2 : 0.12, 2);
      if (pat('x..x..x.........', s)) p.hit('taiko', 0.28);
      if (I > 0.35 && pat('..........x..x.x', s)) p.hit('taikoHi', 0.14);
      if (I > 0.55 && s % 2 === 1) p.hit('hat', 0.05);
      if (I > 0.6 && s % 4 === 2) p.note('stacc', p.rng.pick(tones(ch, 1)), 0.08, 2);
    },
  },
  combat: {
    bpm: 138, chords: [m(D), M(Bb), M(C), m(D), m(D), M(Bb), m(G), M(A)], barsPerChord: 1, gain: 0.45, insts: ['stacc', 'bass', 'brass', 'strings', 'choir', 'taiko', 'taikoHi', 'kick', 'snare', 'hat', 'crash', 'boom'],
    play(p, bar, s, ch, I) {
      const sec = Math.floor(bar / 8) % 4;
      const r = ch[0] < 45 ? ch[0] : ch[0] - 12;
      const ost = [0, 0, 12, 0, 0, 12, 0, 7, 0, 0, 12, 0, 7, 0, 12, 7][s];
      p.note('stacc', r + 12 + ost, s % 4 === 0 ? 0.2 : 0.13, 1);
      if (s % 2 === 0) p.note('bass', r < 36 ? r + 12 : r, 0.26, 2);
      let v = pat('X..x..x.X..x..x.', s); if (v) p.hit('taiko', 0.4 * v);
      if (pat('x...x...x...x...', s)) p.hit('kick', 0.3);
      if (I > 0.3) { v = pat('....x.......x..o', s); if (v) p.hit('snare', 0.22 * v); }
      if (I > 0.2 && s % 2 === 0) p.hit('hat', s % 4 ? 0.07 : 0.04);
      if (bar % 4 === 3 && s >= 12) p.hit('taikoHi', 0.18 + (s - 12) * 0.04);
      if (s === 0) {
        if (bar % 8 === 0) { p.hit('crash', 0.14); p.hit('boom', 0.35); }
        for (const n of tones(ch)) p.note('strings', n + 12, 0.08 + 0.05 * I, 16);
      }
      if (I > 0.45 && pat('x.....x.....x...', s)) for (const n of tones(ch)) p.note('brass', n, 0.09, 3);
      if (I > 0.55) { if (sec % 2 === 1) melody(p, bar % 8 < 4 ? THEME : THEME_B, bar, s, 'brass', 0.24); else if (s % 2 === 1) p.note('stacc', tones(ch, 1)[(s >> 1) % 3] + 12, 0.07, 1); }
      if (I > 0.75 && s === 0) for (const n of tones(ch, 1)) p.note('choir', n, 0.08, 16);
    },
  },
  boss: {
    bpm: 150, chords: [m(D), M(Eb), m(D), M(C), m(D), M(Eb), M(Bb), M(A)], barsPerChord: 1, gain: 0.44, insts: ['stacc', 'bass', 'brass', 'strings', 'choir', 'taiko', 'taikoHi', 'kick', 'snare', 'anvil', 'crash', 'boom', 'hat'],
    play(p, bar, s, ch, I) {
      const r = ch[0] < 45 ? ch[0] : ch[0] - 12;
      const ost = [0, 0, 1, 0, 0, 3, 0, 0, 1, 0, 0, 6, 0, 5, 3, 1][s];
      p.note('stacc', r + 12 + (bar % 2 ? [0, 0, 12, 0, 7, 0, 12, 0][s % 8] : ost), s % 3 === 0 ? 0.2 : 0.13, 1);
      if (pat('x..x..x.x..x..x.', s)) p.note('bass', r < 36 ? r + 12 : r, 0.32, 3);
      let v = pat('X.xX.xX.X.xX.xx.', s); if (v) p.hit('taiko', 0.36 * v);
      if (s % 4 === 0) p.hit('kick', 0.32);
      v = pat('....X.......X.oo', s); if (v) p.hit('snare', 0.24 * v);
      if (pat('......x.......x.', s) && I > 0.4) p.hit('anvil', 0.07);
      if (I > 0.5) p.hit('hat', 0.04);
      if (s === 0) {
        if (bar % 4 === 0) { p.hit('crash', 0.16); p.hit('boom', 0.45); }
        for (const n of tones(ch, 1)) p.note('choir', n, 0.13, 16);
        p.note('choir', ch[0] + 12, 0.1, 16);
        for (const n of tones(ch)) p.note('strings', n, 0.1, 16);
      }
      if (pat('X.....x...x.....', s)) { p.note('brass', r + 12, 0.2, s === 0 ? 6 : 3); p.note('brass', r + 19, 0.12, s === 0 ? 6 : 3); }
      if (Math.floor(bar / 4) % 2 === 1) melody(p, THEME_B, bar, s, 'brass', 0.22, -12);
      if (bar % 8 === 7 && s >= 8) p.hit('taikoHi', 0.15 + s * 0.012);
    },
  },
  victory: {
    bpm: 100, chords: [M(D), m(47), M(43), M(45)], barsPerChord: 1, gain: 0.57, insts: ['strings', 'brass', 'choir', 'timp', 'crash', 'snare', 'pluck', 'taiko'],
    play(p, bar, s, ch) {
      if (s === 0) {
        for (const n of tones(ch)) { p.note('strings', n + 12, 0.13, 16); p.note('choir', n + 12, 0.08, 16); }
        p.note('strings', ch[0], 0.18, 16); p.hit('timp', 0.35);
        if (bar % 4 === 0) p.hit('crash', 0.14);
      }
      if (pat('x.....x.x.......', s)) p.hit('taiko', 0.22);
      if (bar % 4 === 3 && s >= 8) p.hit('snare', 0.06 + (s - 8) * 0.015);
      if (s % 2 === 0) p.note('pluck', tones(ch, 2)[(s / 2) % 3], 0.08, 2);
      melody(p, THEME_MAJ, bar, s, 'brass', 0.26);
    },
  },
};

function sampleFor(inst: string, n: number): [string, number] {
  const roots = ROOTS[inst];
  let best = roots[0];
  for (const r of roots) if (Math.abs(r - n) < Math.abs(best - n)) best = r;
  return [`mus.${inst}.${best}`, Math.pow(2, (n - best) / 12)];
}
export function songSamples(state: MusicState): string[] {
  if (state === 'none') return ['mus.boom', 'mus.swell', 'mus.crash'];
  return SONGS[state].insts.flatMap((i) => (ROOTS[i] ? ROOTS[i].map((r) => `mus.${i}.${r}`) : [`mus.${i}`]));
}

const TRIM: Record<string, number> = { strings: 1.5, stacc: 1.6, brass: 1.3, piano: 1.5, pluck: 1.8, taikoHi: 1.2, snare: 1.3, crash: 1.5, timp: 1.3 };

class Player {
  out: GainNode;
  rng = new Rng(1234);
  step = 0;
  next: number;
  t = 0;
  spb: number;
  private pans: AudioNode[] = [];
  private dest: AudioNode;
  constructor(private ac: BaseAudioContext, private bank: Bank, dest: AudioNode, verb: AudioNode, public song: Song, public state: MusicState, start: number) {
    this.out = ac.createGain();
    this.out.connect(dest);
    const send = ac.createGain(); send.gain.value = 0.35;
    this.out.connect(send); send.connect(verb);
    for (const p of [-0.6, -0.3, 0, 0.3, 0.6]) { const n = ac.createStereoPanner(); n.pan.value = p; n.connect(this.out); this.pans.push(n); }
    this.dest = this.out;
    this.spb = 60 / song.bpm / 4;
    this.next = start;
  }
  private src(name: string, rate: number, g: number, dur: number, rel: number) {
    const b = this.bank.async ? this.bank.peek(name) : this.bank.now(name);
    if (!b) { this.bank.request(name, 0, undefined, true); return; }
    const s = this.ac.createBufferSource(); s.buffer = b; s.playbackRate.value = rate;
    const gn = this.ac.createGain(); gn.gain.value = g;
    s.connect(gn); gn.connect(this.dest);
    s.start(this.t);
    const len = b.duration / rate;
    if (dur < len) {
      gn.gain.setValueAtTime(g, this.t + dur);
      gn.gain.linearRampToValueAtTime(0, this.t + dur + rel);
      s.stop(this.t + dur + rel + 0.02);
    }
  }
  note(inst: string, n: number, g: number, steps: number) {
    const [name, rate] = sampleFor(inst, n);
    const sustain = inst === 'strings' || inst === 'choir' || inst === 'pad' || inst === 'brass';
    let dur = steps * this.spb;
    g *= TRIM[inst] ?? 1;
    this.dest = inst === 'bass' ? this.out : this.pans[(n * 7 + inst.length) % 5];
    if (!sustain) { this.src(name, rate, g, inst === 'bass' || inst === 'stacc' ? Math.max(dur, 0.25) : 99, 0.15); return; }
    // chain overlapping segments for notes longer than the sample
    const seg = (inst === 'brass' ? 1.9 : inst === 'pad' ? 3.2 : 2.8) / rate;
    const t0 = this.t;
    while (dur > 0.01) {
      const d = Math.min(dur, seg);
      this.src(name, rate, g, d, inst === 'brass' ? 0.15 : 0.6);
      this.t += seg; dur -= seg;
    }
    this.t = t0;
  }
  hit(name: string, g: number) { this.dest = this.out; this.src(`mus.${name}`, 1, g * (TRIM[name] ?? 1), 99, 0); }
  advance(until: number, I: number) {
    while (this.next < until) {
      this.t = this.next;
      const bar = Math.floor(this.step / 16), s = this.step % 16;
      const ch = this.song.chords[Math.floor(bar / this.song.barsPerChord) % this.song.chords.length];
      this.song.play(this, bar, s, ch, I);
      this.step++;
      this.next += this.spb;
    }
  }
}

export class Music {
  state: MusicState = 'none';
  intensity = 0.5;
  target = 0.5;
  private cur: Player | null = null;
  private old: { p: Player; until: number }[] = [];
  private want: MusicState = 'none';
  private waitSince = 0;

  constructor(private ac: BaseAudioContext, private bank: Bank, private dest: AudioNode, private verb: AudioNode) {}

  set(state: MusicState) {
    if (state !== 'none' && !SONGS[state]) state = 'explore';
    if (state === this.want) return;
    this.want = state;
    this.waitSince = this.ac.currentTime;
    if (this.bank.async) for (const n of songSamples(state)) this.bank.request(n, 0, undefined, true);
  }

  update(dt: number, ahead = 0.25) {
    const now = this.ac.currentTime;
    this.intensity += (this.target - this.intensity) * Math.min(1, dt * 1.5);
    if (this.want !== this.state) {
      const ready = !this.bank.async || songSamples(this.want).every((n) => this.bank.peek(n)) || now - this.waitSince > 8;
      if (ready) this.switchTo(this.want, now);
    }
    if (this.cur) {
      if (this.cur.next < now - 0.5) this.cur.next = now + 0.05; // tab was hidden
      this.cur.advance(now + ahead, this.intensity);
    }
    this.old = this.old.filter((o) => { if (now > o.until) { o.p.out.disconnect(); return false; } o.p.advance(now + ahead, this.intensity); return true; });
  }

  private switchTo(state: MusicState, now: number) {
    const hot = state === 'combat' || state === 'boss';
    const fade = hot ? 1.2 : 3;
    if (this.cur) {
      const g = this.cur.out.gain;
      g.cancelScheduledValues(now); g.setValueAtTime(g.value, now); g.linearRampToValueAtTime(0, now + fade);
      this.old.push({ p: this.cur, until: now + fade + 0.1 });
      this.cur = null;
    }
    this.state = state;
    if (state === 'none') return;
    const song = SONGS[state];
    const p = new Player(this.ac, this.bank, this.dest, this.verb, song, state, now + 0.08);
    p.out.gain.setValueAtTime(hot ? song.gain * 0.6 : 0, now);
    p.out.gain.linearRampToValueAtTime(song.gain, now + (hot ? 0.4 : 2.5));
    if (!hot && this.old.length) { p.t = now + 0.05; p.hit('swell', 0.05); }
    this.cur = p;
  }

  get wanted() { return this.want; }
}
