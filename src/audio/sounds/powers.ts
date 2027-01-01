import { def, Cat, SoundDef } from '../def';
import { Canvas, Curve, lin, val } from '../dsp';
import * as L from '../layers';
import { perc, swell, sweep, pts, rise, adsr, env, drive, am, lfo, norm } from '../layers';

type G = (c: Canvas) => void;
interface Family {
  desc: string;
  cast: [number, G];
  impact: [number, G];
  /** Sustained texture used for loop, charge, burst and ultimate. */
  tex: (c: Canvas, t: number, d: number, e: Curve, g: number, intensity: number) => void;
  /** Signature big hit. */
  hit: (c: Canvas, t: number, s: number) => void;
  root: number;
  extras?: Record<string, [Cat, number, string, G, Partial<SoundDef>?]>;
}

const P = (k = 5) => perc(0.01, k);

function bigBoom(c: Canvas, t: number, s = 1) {
  L.thump(c, t, 140, 32, 1.6 * s, 1, 2.5);
  L.body(c, t, 6000, 120, 1.8 * s, 0.9, 4);
  L.click(c, t, 3000, 0.05, 0.7);
  L.rumble(c, t + 0.05, 3 * s, sweep(400, 70), perc(0.03, 3.5), 0.8, 6, -0.4);
  L.rumble(c, t + 0.08, 3 * s, sweep(350, 70), perc(0.03, 3.5), 0.8, 5, 0.4);
}

const F: Record<string, Family> = {
  strength: {
    desc: 'Super Strength: meaty, concussive, cracking concrete',
    root: 41,
    cast: [0.5, (c) => { L.whoosh(c, 0, 0.3, 150, 900, 250, 0.8, 0.5, 1.1); L.thump(c, 0.12, 110, 45, 0.3, 0.7); L.crackles(c, 0.1, 0.2, 300, 1500, P(), 0.3); }],
    impact: [0.9, (c) => { L.thump(c, 0, c.r(150, 180), 38, 0.6, 1, 3); L.body(c, 0, 5000, 200, 0.4, 0.9); L.click(c, 0, 2200, 0.04, 0.8); L.debris(c, 0.05, 0.7, 14, 0.3); }],
    tex: (c, t, d, e, g, i) => { L.rumble(c, t, d, 120 + 200 * i, e, g, 9); L.synth(c, t, d, 55, 200 + 500 * i, e, g * 0.5); c.add(env(am(c.f(c.noise(d, 'pink'), 'bp', 500, 1), c.wander(d, 8), 0.6), e), t, g * 0.3); },
    hit: (c, t, s) => { bigBoom(c, t, s); L.debris(c, t + 0.1, 2.2 * s, 60, 0.35); L.whoosh(c, t, 1.2, 2000, 600, 100, 0.5, 0.1); },
    extras: {
      slam: ['explosion', 2.4, 'Ground slam shockwave', (c) => { L.thump(c, 0, 160, 30, 1.4, 1, 3); L.body(c, 0, 7000, 100, 1.2, 1, 4); L.click(c, 0, 1800, 0.06, 1); L.rumble(c, 0.05, 2.2, sweep(300, 60), P(4), 0.7); L.debris(c, 0.1, 1.8, 45, 0.35); }],
      clap: ['explosion', 1.8, 'Thunderclap', (c) => { c.add(drive(norm(c.nz(0.12, 'hp', 700, perc(0.005, 5))), 4), 0, 1); c.add(c.nz(0.08, 'bp', 1400, perc(0.01, 6), 1.5), 0.012, 0.9); L.thump(c, 0, 200, 40, 0.8, 0.9, 3); L.rumble(c, 0.03, 1.7, sweep(1200, 100), P(4), 0.7, 14); L.whoosh(c, 0.02, 1, 3000, 1200, 200, 0.4, 0.1); }],
      leap: ['move', 1.1, 'Super jump launch', (c) => { L.thump(c, 0, 130, 40, 0.5, 1, 2.5); L.body(c, 0, 3000, 200, 0.3, 0.7); L.whoosh(c, 0.02, 1, 200, 1800, 500, 0.8, 0.3); L.debris(c, 0.05, 0.6, 12, 0.25); }, { vol: 0.7, ref: 15 }],
      lift: ['move', 0.9, 'Heaving a heavy object', (c) => { L.metal(c, 0, 140, 0.6, 0.5); L.thump(c, 0, 90, 50, 0.3, 0.7); c.add(env(am(c.f(c.osc(0.7, 'saw', sweep(70, 110), { jitter: 0.1 }), 'bp', 600, 3), c.wander(0.7, 20), 0.7), swell(0.4)), 0.1, 0.4); L.crackles(c, 0, 0.6, 80, 1200, P(3), 0.4); }, { vol: 0.55 }],
      throw: ['whoosh', 0.9, 'Hurling a heavy object', (c) => { L.whoosh(c, 0, 0.85, 100, 700, 150, 1, 0.35, 1); L.thump(c, 0.05, 100, 50, 0.25, 0.5); }, { vol: 0.65, ref: 15, range: 200 }],
      rip: ['destruction', 1.4, 'Tearing a slab out of the street', (c) => { L.crackles(c, 0, 0.9, lin(100, 900), 900, swell(0.7), 0.8, 0, 0.006); L.rumble(c, 0, 1.2, 200, swell(0.6), 0.7); L.thump(c, 0.7, 120, 40, 0.5, 1); L.debris(c, 0.7, 0.6, 20, 0.4); }],
    },
  },
  flight: {
    desc: 'Flight: rushing air, jet-like thrust, sonic cracks',
    root: 55,
    cast: [0.8, (c) => { L.whoosh(c, 0, 0.75, 200, 1600, 400, 1, 0.35, 1); L.thump(c, 0.05, 120, 50, 0.3, 0.5); }],
    impact: [0.8, (c) => { L.thump(c, 0, 160, 42, 0.5, 1, 2.5); L.body(c, 0, 4000, 250, 0.35, 0.8); L.whoosh(c, 0, 0.7, 2500, 1500, 200, 0.6, 0.08); }],
    tex: (c, t, d, e, g, i) => {
      c.add(env(am(c.f(c.noise(d, 'pink'), 'bp', 300 + 700 * i, 0.8), c.wander(d, 3), 0.5), e), t, g, -0.5);
      c.add(env(am(c.f(c.noise(d, 'pink'), 'bp', 350 + 800 * i, 0.8), c.wander(d, 3.4), 0.5), e), t, g, 0.5);
      L.rumble(c, t, d, 150 + 100 * i, e, g * 0.8, 5);
      c.add(env(am(c.f(c.noise(d), 'bp', 2500 + 1500 * i, 3), c.wander(d, 2), 0.8), e), t, g * 0.12);
    },
    hit: (c, t, s) => { bigBoom(c, t, s); L.thump(c, t + 0.12, 180, 40, 0.8, 0.8, 3); L.whoosh(c, t, 2, 3000, 1500, 150, 0.6, 0.1, 1, lin(-1, 1)); },
    extras: {
      takeoff: ['move', 1.4, 'Launching into flight', (c) => { L.thump(c, 0, 120, 40, 0.5, 0.9, 2); L.whoosh(c, 0, 1.35, 150, 2200, 600, 1, 0.4, 0.9); L.body(c, 0, 2000, 200, 0.4, 0.5); }, { vol: 0.65, ref: 15 }],
      sonicboom: ['explosion', 3, 'Breaking the sound barrier (double N-wave crack)', (c) => { for (const t of [0, 0.14]) { L.thump(c, t, 220, 35, 1, 1, 4); c.add(drive(norm(c.nz(0.15, 'lp', 6000, perc(0.005, 5))), 4), t, 0.9); } L.rumble(c, 0.1, 2.8, sweep(800, 70), P(3.5), 0.8, 8); L.whoosh(c, 0, 1.5, 4000, 2000, 300, 0.4, 0.05); }, { range: 1500, ref: 50, duck: 0.5 }],
      dive: ['cast', 1.6, 'Diving whistle', (c) => { c.add(c.nz(1.6, 'bp', sweep(600, 3000), rise(1.5, 0.1), 4, 'pink'), 0, 0.8); c.add(c.tone(1.6, 'sine', sweep(900, 2200), rise(2, 0.1)), 0, 0.15); L.rumble(c, 0, 1.6, sweep(100, 400), rise(1.5, 0.1), 0.7); }],
      gust: ['cast', 1.2, 'Blast of wind', (c) => { L.whoosh(c, 0, 1.15, 300, 1400, 200, 1, 0.2, 0.8); L.whoosh(c, 0.1, 1, 800, 2500, 500, 0.4, 0.3, 3); }],
      hover: ['loop', 4, 'Soft hovering air', (c) => { c.add(lfo(c.f(c.noise(4, 'pink'), 'lp', 400), c.sr, 1.5, 0.4), 0, 1); c.add(c.tone(4, 'sine', 82, 1), 0, 0.15); }, { vol: 0.25 }],
    },
  },
  speed: {
    desc: 'Super Speed: doppler zips, crackling static, time stretch',
    root: 73,
    cast: [0.45, (c) => { L.whoosh(c, 0, 0.4, 500, 4000, 800, 1, 0.3, 1.5); c.add(c.tone(0.25, 'sine', sweep(400, 2400, 0.6), swell(0.3)), 0, 0.3); L.crackles(c, 0.05, 0.3, 400, 5000, P(), 0.35); }],
    impact: [0.5, (c) => { L.thump(c, 0, 200, 50, 0.3, 1, 2.5); L.click(c, 0, 3500, 0.03, 0.9); L.body(c, 0, 6000, 400, 0.15, 0.7); L.whoosh(c, 0, 0.4, 4000, 2500, 500, 0.4, 0.1); }],
    tex: (c, t, d, e, g, i) => {
      c.add(env(lfo(c.f(c.noise(d, 'pink'), 'bp', 900 + 1500 * i, 1.2), c.sr, 14 + 10 * i, 0.5), e), t, g);
      L.crackles(c, t, d, 150 + 500 * i, 4500, e, g * 0.5);
      c.add(env(lfo(c.osc(d, 'tri', 220 * (1 + i * 0.5), { vib: 0.02, vibRate: 9 }), c.sr, 18, 0.6), e), t, g * 0.15);
      L.rumble(c, t, d, 200, e, g * 0.5);
    },
    hit: (c, t, s) => { bigBoom(c, t, s * 0.8); for (let i = 0; i < 8; i++) L.whoosh(c, t + i * 0.09, 0.35, 800, 5000, 900, 0.4, 0.3, 2, i % 2 ? lin(-1, 1) : lin(1, -1)); L.zap(c, t, 1, 110, P(4), 0.3); },
    extras: {
      dash: ['move', 0.6, 'Lightning-fast dash', (c) => { L.whoosh(c, 0, 0.55, 400, 5000, 600, 1, 0.25, 1.2); L.thump(c, 0, 150, 60, 0.15, 0.5); L.crackles(c, 0, 0.4, 600, 5000, P(), 0.4); c.add(c.tone(0.3, 'saw', sweep(300, 1800), P(4)), 0, 0.1); }, { vol: 0.55 }],
      flurry: ['cast', 0.9, 'Hundred-punch flurry', (c) => { for (let i = 0; i < 16; i++) { const t = i * 0.045 + c.r(0, 0.01); L.thump(c, t, c.r(150, 220), 60, 0.1, 0.7); L.click(c, t, c.r(1500, 3500), 0.02, 0.6); } }],
      slowmo: ['move', 1.6, 'Time slows down', (c) => { L.synth(c, 0, 1.5, sweep(400, 40, 0.6), sweep(5000, 100), perc(0.02, 3), 0.8); L.whoosh(c, 0, 1.5, 4000, 1500, 100, 0.6, 0.1); L.thump(c, 0, 100, 30, 1.2, 0.8); }, { vol: 0.6, verb: 0.4 }],
      speedup: ['move', 1, 'Time snaps back', (c) => { L.synth(c, 0, 0.8, sweep(50, 600), sweep(150, 6000), rise(2, 0.1), 0.7); L.suck(c, 0, 0.8, 200, 5000, 0.7); L.click(c, 0.78, 3000, 0.05, 0.8); }, { vol: 0.55 }],
      zip: ['whoosh', 0.3, 'Quick zip past', (c) => { L.whoosh(c, 0, 0.28, 1000, 6000, 1200, 1, 0.4, 2); c.add(c.tone(0.25, 'sine', pts([[0, 1500], [0.4, 2600], [1, 700]], true), swell(0.4)), 0, 0.25); }],
    },
  },
  earth: {
    desc: 'Earth Mastery: grinding stone, deep quakes, rubble',
    root: 36.7,
    cast: [0.9, (c) => { L.rumble(c, 0, 0.85, sweep(150, 400), swell(0.4, 1.2), 1, 14); L.crackles(c, 0, 0.8, 500, 900, swell(0.4, 1.2), 0.6, 0, 0.006); L.thump(c, 0.3, 100, 45, 0.4, 0.7); }],
    impact: [1.1, (c) => { L.thump(c, 0, 120, 38, 0.6, 1, 3); L.body(c, 0, 3000, 150, 0.5, 1); L.crackles(c, 0, 0.5, lin(1500, 100), 1200, P(4), 0.6, 0, 0.005); L.debris(c, 0.05, 0.95, 22, 0.4, 300, 2500); }],
    tex: (c, t, d, e, g, i) => { L.rumble(c, t, d, 110 + 150 * i, e, g, 8); L.crackles(c, t, d, 200 + 600 * i, 700, e, g * 0.45, -0.3, 0.006); L.crackles(c, t, d, 150 + 400 * i, 1600, e, g * 0.25, 0.3, 0.004); },
    hit: (c, t, s) => { bigBoom(c, t, s); L.debris(c, t + 0.1, 2.6 * s, 80, 0.4, 250, 3000); L.crackles(c, t, 2, lin(1500, 50), 800, P(3), 0.5, 0, 0.008); },
    extras: {
      quake: ['explosion', 4, 'Rolling earthquake', (c) => { L.rumble(c, 0, 4, 160, adsr(0.15, 0.5), 1, 5); L.rumble(c, 0, 4, 300, adsr(0.2, 0.5), 0.5, 11); L.crackles(c, 0, 4, 400, 900, adsr(0.2, 0.5), 0.35, 0, 0.006); for (let i = 0; i < 6; i++) L.thump(c, c.r(0, 3), 90, 35, 0.6, 0.6); L.debris(c, 0.3, 3.4, 50, 0.25); }, { ref: 40, range: 800 }],
      spike: ['impact', 1, 'Stone spike erupting', (c) => { L.crackles(c, 0, 0.15, 2000, 1500, rise(1), 0.6, 0, 0.004); L.thump(c, 0.12, 140, 45, 0.5, 1, 3); L.body(c, 0.12, 4000, 300, 0.3, 0.9); L.debris(c, 0.15, 0.7, 15, 0.35); }],
      wall: ['cast', 1.5, 'Rock wall grinding up', (c) => { c.add(env(am(c.f(c.noise(1.1, 'brown'), 'bp', sweep(200, 500), 2), c.wander(1.1, 30), 0.8), adsr(0.1, 0.3)), 0, 1); L.crackles(c, 0, 1.1, 700, 1000, adsr(0.1, 0.3), 0.6, 0, 0.006); L.thump(c, 1, 100, 40, 0.45, 0.9); }],
      crumble: ['destruction', 1.4, 'Rock crumbling apart', (c) => { L.debris(c, 0, 1.3, 50, 0.6, 300, 3000); L.rumble(c, 0, 1.2, 250, P(4), 0.6); }],
    },
  },
  telekinesis: {
    desc: 'Telekinesis: warbling psychic hum, resonant pressure',
    root: 65.4,
    cast: [0.8, (c) => { L.wobble(c, 0, 0.75, sweep(110, 165), sweep(500, 2500), 12, swell(0.3, 1.5), 0.7); c.add(c.tone(0.75, 'sine', sweep(600, 900), swell(0.3), { vib: 0.03, vibRate: 11 }), 0, 0.3); L.whoosh(c, 0, 0.6, 400, 1500, 500, 0.4); }],
    impact: [0.8, (c) => { L.thump(c, 0, 180, 45, 0.45, 1, 2); L.fm(c, 0, 0.6, sweep(500, 90, 0.5), 1.5, lin(5, 0), P(5), 0.6); L.body(c, 0, 3000, 300, 0.25, 0.6); c.add(c.tone(0.6, 'sine', 1200, P(5), { vib: 0.04, vibRate: 14 }), 0, 0.15); }],
    tex: (c, t, d, e, g, i) => {
      L.wobble(c, t, d, 98, 500 + 1200 * i, 5 + 8 * i, e, g, -0.3);
      for (const [m, p] of [[1, -0.6], [1.5, 0.6], [2.01, 0]]) c.add(c.tone(d, 'sine', 392 * m, e, { vib: 0.012, vibRate: 5 + m }), t, g * 0.18, p);
      c.add(env(lfo(c.f(c.noise(d, 'pink'), 'bp', 1200, 4), c.sr, 7, 0.7), e), t, g * 0.2, 0.4);
    },
    hit: (c, t, s) => { bigBoom(c, t, s * 0.8); L.fm(c, t, 2 * s, sweep(800, 50, 0.4), 1.41, lin(8, 0), P(4), 0.6); L.wobble(c, t, 2 * s, sweep(200, 50), sweep(3000, 200), lin(20, 4), P(3), 0.5); },
    extras: {
      grab: ['cast', 0.7, 'Psychic grip closing', (c) => { L.wobble(c, 0, 0.65, sweep(80, 160), sweep(300, 2000), lin(6, 18), swell(0.5, 1.2), 0.8); c.add(c.tone(0.6, 'sine', sweep(500, 1000), swell(0.5), { vib: 0.02, vibRate: 12 }), 0, 0.3); }],
      throw: ['cast', 0.7, 'Telekinetic hurl', (c) => { L.whoosh(c, 0, 0.65, 300, 2500, 400, 0.9, 0.25); L.fm(c, 0, 0.5, sweep(900, 200), 2, lin(3, 0), P(4), 0.5); L.thump(c, 0, 140, 60, 0.2, 0.5); }],
      push: ['impact', 1.2, 'Telekinetic shockwave push', (c) => { L.thump(c, 0, 150, 35, 0.8, 1, 2.5); L.wobble(c, 0, 1.1, sweep(220, 55), sweep(3500, 200), 16, P(4), 0.7); L.whoosh(c, 0, 1, 2000, 1000, 150, 0.7, 0.1); }, { vol: 0.75, ref: 20 }],
    },
  },
  gravity: {
    desc: 'Gravity Control: sub-heavy warping, implosions, bending pitch',
    root: 32.7,
    cast: [1, (c) => { c.add(drive(c.tone(0.95, 'sine', pts([[0, 200], [0.3, 60], [1, 40]], true), perc(0.05, 3)), 3), 0, 1); L.wobble(c, 0, 0.9, sweep(160, 50), sweep(1500, 150), lin(18, 5), perc(0.05, 3.5), 0.6); L.suck(c, 0, 0.25, 300, 2000, 0.5); L.fm(c, 0.05, 0.8, sweep(400, 100, 0.6), 1.5, lin(4, 1), perc(0.05, 3.5), 0.6); c.add(c.nz(0.8, 'bp', sweep(1500, 300), perc(0.05, 4), 3, 'pink'), 0.05, 0.5); }],
    impact: [1.1, (c) => { L.thump(c, 0, 110, 28, 0.9, 1, 3.5); L.fm(c, 0, 0.8, sweep(300, 40, 0.4), 0.5, lin(6, 0), P(4), 0.6); L.body(c, 0, 3000, 150, 0.6, 0.9); L.wobble(c, 0, 0.8, sweep(220, 70), sweep(2500, 300), 14, P(4), 0.7); }],
    tex: (c, t, d, e, g, i) => {
      c.add(env(drive(lfo(c.osc(d, 'sine', 45, { vib: 0.08, vibRate: 0.7 }), c.sr, 3 + 5 * i, 0.4), 3), e), t, g);
      L.wobble(c, t, d, 65, 250 + 700 * i, 2 + 6 * i, e, g * 0.6, 0.3);
      c.add(env(am(c.f(c.noise(d, 'pink'), 'bp', 400 + 400 * i, 6), c.wander(d, 2), 0.7), e), t, g * 0.3, -0.4);
      c.add(c.tone(d, 'sine', 130.8, e, { fmRatio: 1.01, fmIndex: 3, vib: 0.05, vibRate: 0.5 }), t, g * 0.4);
    },
    hit: (c, t, s) => { L.thump(c, t, 120, 24, 2.4 * s, 1, 4); bigBoom(c, t, s); L.fm(c, t, 2.5 * s, sweep(400, 30, 0.4), 0.5, lin(10, 0), P(3), 0.6); },
    extras: {
      implode: ['explosion', 2, 'Implosion: inward suck then crush', (c) => { L.suck(c, 0, 0.7, 150, 3000, 0.9); c.add(c.tone(0.7, 'sine', sweep(40, 300), rise(2)), 0, 0.6); L.thump(c, 0.7, 130, 25, 1.2, 1, 4); L.body(c, 0.7, 2500, 80, 0.8, 0.8); }],
      well: ['loop', 4.5, 'Gravity well / singularity drone', (c) => { F.gravity.tex(c, 0, 4.5, 1, 1, 0.6); c.add(lfo(c.f(c.noise(4.5, 'pink'), 'bp', 900, 5), c.sr, 1.2, 0.9), 0, 0.3); }, { vol: 0.55, ref: 20 }],
      crush: ['impact', 1.4, 'Crushing gravity increase', (c) => { c.add(drive(c.tone(1.3, 'sine', sweep(250, 30, 0.5), perc(0.02, 3)), 4), 0, 1); L.crackles(c, 0.1, 1, 300, 700, P(3), 0.5, 0, 0.008); L.thump(c, 0.05, 100, 30, 0.8, 0.8); L.wobble(c, 0, 1.2, sweep(300, 60), sweep(2500, 300), 10, P(3), 0.8); }, { vol: 0.75 }],
      lift: ['cast', 1.2, 'Gravity reversal lift', (c) => { c.add(drive(c.tone(1.15, 'sine', sweep(35, 160), swell(0.6, 1.2)), 3), 0, 1); L.wobble(c, 0, 1.15, sweep(60, 240), sweep(200, 2500), lin(3, 14), swell(0.6, 1.2), 1); L.whoosh(c, 0, 1.1, 200, 1500, 800, 0.6, 0.6); }],
    },
  },
  shadow: {
    desc: 'Dark Manipulation: whispers, reversed swells, hollow drones',
    root: 46.2,
    cast: [0.9, (c) => { L.whisper(c, 0, 0.85, swell(0.35, 1.3), 0.8, 0, 0.8); L.suck(c, 0, 0.3, 200, 1500, 0.6); L.synth(c, 0.2, 0.7, sweep(140, 70), sweep(1200, 150), P(4), 0.6); L.synth(c, 0.2, 0.7, sweep(148, 74), 600, P(4), 0.4); }],
    impact: [0.9, (c) => { L.thump(c, 0, 130, 35, 0.6, 1, 2.5); c.add(c.nz(0.7, 'bp', sweep(2000, 200, 0.5), P(4), 2, 'pink'), 0, 0.8); L.whisper(c, 0.05, 0.8, P(4), 0.5, 0, 0.7); L.fm(c, 0, 0.5, 92, 1.06, lin(6, 0), P(5), 0.4); }],
    tex: (c, t, d, e, g, i) => {
      L.whisper(c, t, d, e, g * 0.7, -0.6, 0.75); L.whisper(c, t, d, e, g * 0.7, 0.6, 1.05);
      L.synth(c, t, d, 55, 200 + 400 * i, e, g * 0.7); L.synth(c, t, d, 58.3, 200 + 400 * i, e, g * 0.5);
      c.add(env(am(c.f(c.noise(d, 'brown'), 'bp', 300, 3), c.wander(d, 1.5), 0.8), e), t, g * 0.6);
    },
    hit: (c, t, s) => { bigBoom(c, t, s); L.voice(c, t, { d: 2 * s, f: sweep(110, 40), e: perc(0.05, 3), size: 0.6, vowel: lin(0.5, 0), rough: 0.8, breath: 0.8 }, 0.5); L.whisper(c, t, 2.5, P(3), 0.5, -0.5, 0.6); },
    extras: {
      teleport: ['move', 0.8, 'Shadow step', (c) => { L.suck(c, 0, 0.25, 300, 2500, 0.8); L.thump(c, 0.25, 120, 40, 0.4, 0.8); c.add(c.nz(0.5, 'bp', sweep(2500, 200), P(4), 1.5, 'pink'), 0.25, 0.8); L.whisper(c, 0.2, 0.6, P(4), 0.4); }, { vol: 0.55 }],
      drain: ['cast', 1.2, 'Life drain', (c) => { L.whisper(c, 0, 1.15, swell(0.6, 1.2), 0.8, 0, 0.9); c.add(c.tone(1.15, 'sine', sweep(150, 450), swell(0.6, 1.2), { fmRatio: 1.5, fmIndex: 1.5, vib: 0.03, vibRate: 8 }), 0, 0.5); }],
      fear: ['cast', 1.6, 'Terrifying shriek of darkness', (c) => { L.voice(c, 0, { d: 1.5, f: pts([[0, 300], [0.3, 520], [1, 200]], true), e: perc(0.1, 3), size: 1.1, vowel: lin(0.9, 0.4), rough: 0.7, breath: 1 }, 0.6); for (const f of [1200, 1270, 1803]) c.add(c.tone(1.5, 'sine', f, perc(0.1, 3), { vib: 0.02, vibRate: 7 }), 0, 0.12); }, { verb: 0.4 }],
    },
  },
  energy: {
    desc: 'Energy Blast: bright FM zaps, lasers, humming beams',
    root: 55,
    cast: [0.5, (c) => { const k = c.r(0.9, 1.1); L.laser(c, 0, 0.4, 2400 * k, 180, 0.9); L.thump(c, 0, 180, 60, 0.2, 0.6); L.synth(c, 0, 0.35, sweep(900 * k, 200), sweep(8000, 500), P(5), 0.4); c.add(c.nz(0.2, 'hp', 4000, P(6)), 0, 0.25); }],
    impact: [0.8, (c) => { L.thump(c, 0, 200, 45, 0.45, 1, 2.5); L.fm(c, 0, 0.5, sweep(1200, 100, 0.4), 1.41, lin(8, 0), P(5), 0.7); L.body(c, 0, 8000, 400, 0.4, 0.7); L.crackles(c, 0, 0.6, lin(800, 50), 5000, P(4), 0.4); }],
    tex: (c, t, d, e, g, i) => {
      const b = L.supersaw(c, d, 110, 5, 0.015);
      c.add(env(lfo(c.f(b, 'lp', 1500 + 3000 * i, 2), c.sr, 30, 0.3), e), t, g, -0.3);
      c.add(c.tone(d, 'sine', 220, e, { fmRatio: 2.005, fmIndex: 1.5 + 2 * i, vib: 0.005, vibRate: 7 }), t, g * 0.5, 0.3);
      c.add(c.tone(d, 'sine', 55, e), t, g * 0.6);
      c.add(env(am(c.f(c.noise(d), 'bp', 5000, 1), c.wander(d, 20), 0.6), e), t, g * 0.15);
    },
    hit: (c, t, s) => { bigBoom(c, t, s); L.fm(c, t, 2 * s, sweep(2000, 50, 0.4), 1.41, lin(10, 0), P(4), 0.6); L.synth(c, t, 2 * s, sweep(440, 55, 0.5), sweep(8000, 200), P(3.5), 0.5); },
    extras: {
      beam: ['loop', 3, 'Sustained energy beam', (c) => F.energy.tex(c, 0, 3, 1, 1, 0.8), { vol: 0.5 }],
      laser: ['cast', 0.35, 'Quick laser bolt', (c) => { L.laser(c, 0, 0.3, 3500, 400, 1); L.click(c, 0, 5000, 0.02, 0.4); }, { vol: 0.4 }],
      shield: ['cast', 1.2, 'Energy shield forming', (c) => { L.synth(c, 0, 1.1, sweep(110, 220, 0.4), sweep(300, 5000), perc(0.1, 3), 0.6); [76, 83, 88].forEach((m, i) => L.bell(c, i * 0.06, m, 0.9, 0.3)); }],
      blast: ['explosion', 1.8, 'Big charged energy blast', (c) => { L.laser(c, 0, 0.8, 3000, 60, 0.8); F.energy.hit(c, 0, 0.5); }],
    },
  },
  fire: {
    desc: 'Fire Control: roaring combustion, ignition whumps, crackle',
    root: 49,
    cast: [0.8, (c) => { L.fireRoar(c, 0, 0.75, pts([[0, 300], [0.2, 2200], [1, 300]], true), perc(0.08, 4), 1); L.thump(c, 0, 110, 45, 0.35, 0.6); L.crackles(c, 0.05, 0.7, 120, 3000, P(3), 0.4); }],
    impact: [1.1, (c) => { L.thump(c, 0, 140, 38, 0.6, 1, 2.5); L.fireRoar(c, 0, 1.05, sweep(4000, 200, 0.5), perc(0.01, 4), 1); L.body(c, 0, 5000, 200, 0.3, 0.6); L.crackles(c, 0.05, 1, lin(300, 30), 2500, P(3), 0.45); }],
    tex: (c, t, d, e, g, i) => { L.fireRoar(c, t, d, 500 + 1500 * i, e, g, -0.3); L.fireRoar(c, t, d, 400 + 1200 * i, e, g * 0.7, 0.4); L.crackles(c, t, d, 40 + 150 * i, 2800, e, g * 0.5, 0.2, 0.002); L.rumble(c, t, d, 120, e, g * 0.5); },
    hit: (c, t, s) => { bigBoom(c, t, s); L.fireRoar(c, t, 3 * s, sweep(5000, 200, 0.5), perc(0.02, 3), 1, -0.3); L.fireRoar(c, t + 0.05, 3 * s, sweep(4000, 200, 0.5), perc(0.02, 3), 0.8, 0.4); L.crackles(c, t, 3 * s, lin(400, 20), 2500, P(2.5), 0.4); },
    extras: {
      ignite: ['cast', 1, 'Ignition whump', (c) => { L.suck(c, 0, 0.12, 500, 3000, 0.4); L.fireRoar(c, 0.1, 0.9, pts([[0, 200], [0.15, 2500], [1, 400]], true), perc(0.1, 3.5), 1); L.thump(c, 0.1, 90, 40, 0.5, 0.8); }],
      burn: ['loop', 4, 'Burning fire crackle', (c) => F.fire.tex(c, 0, 4, 1, 1, 0.15), { vol: 0.35 }],
      explode: ['explosion', 2.6, 'Fiery explosion', (c) => F.fire.hit(c, 0, 0.8)],
    },
  },
  ice: {
    desc: 'Ice Control: crystalline chimes, frost crackle, shattering',
    root: 61.7,
    cast: [0.8, (c) => { L.whoosh(c, 0, 0.6, 1500, 6000, 2500, 0.6, 0.3, 1.5); L.crackles(c, 0, 0.6, 900, 6000, P(3), 0.5, 0, 0.0007); L.shards(c, 0.05, 0.4, 8, 0.35, 2500, 6000, 0.35); L.glass(c, 0.05, c.r(1400, 1800), 0.6, 0.3); }],
    impact: [0.9, (c) => { L.thump(c, 0, 170, 55, 0.3, 0.8); c.add(c.nz(0.25, 'hp', 2500, P(6)), 0, 0.8); L.shards(c, 0, 0.6, 22, 0.5, 1800, 7000, 0.25); L.crackles(c, 0, 0.4, 2500, 4000, P(5), 0.5); }],
    tex: (c, t, d, e, g, i) => {
      c.add(env(am(c.f(c.noise(d), 'bp', 3000 + 2000 * i, 1.5), c.wander(d, 4), 0.6), e), t, g * 0.6, -0.4);
      c.add(env(am(c.f(c.noise(d, 'pink'), 'bp', 900 + 600 * i, 5), c.wander(d, 1.5), 0.8), e), t, g * 0.5, 0.4);
      L.crackles(c, t, d, 200 + 800 * i, 5500, e, g * 0.5, 0, 0.0007);
      const n = Math.floor(d * (6 + 10 * i));
      for (let k = 0; k < n; k++) { const u = c.r(0, 0.95); L.glass(c, t + u * d, c.r(1500, 4000), 0.5, g * 0.25 * val(e, u), c.r(-0.8, 0.8)); }
    },
    hit: (c, t, s) => { bigBoom(c, t, s * 0.8); c.add(c.nz(1.2, 'hp', 2000, P(4)), 0, 0.7); L.shards(c, t, 2.2 * s, 90, 0.5, 1200, 7000, 0.5); for (const f of [523, 784, 1245]) L.glass(c, t, f, 2.5, 0.25, c.r(-0.6, 0.6)); },
    extras: {
      shatter: ['impact', 1.4, 'Ice shattering', (c) => { L.thump(c, 0, 160, 50, 0.35, 0.8); c.add(drive(norm(c.nz(0.4, 'hp', 1500, P(5))), 2), 0, 0.9); L.shards(c, 0, 1.1, 60, 0.6, 1500, 7500, 0.3); L.crackles(c, 0, 0.8, lin(3000, 100), 3500, P(4), 0.5); }, { vol: 0.7 }],
      freeze: ['cast', 1.3, 'Creeping freeze crackle', (c) => { L.crackles(c, 0, 1.1, lin(100, 2500), sweep(2000, 6000), swell(0.7, 1), 0.8, 0, 0.001); for (let i = 0; i < 10; i++) L.click(c, c.r(0, 0.9), c.r(1500, 4000), 0.015, 0.5); L.glass(c, 0.8, 1760, 0.5, 0.4); c.add(c.nz(1.2, 'bp', sweep(1000, 5000), swell(0.7), 2), 0, 0.3); }],
      spike: ['impact', 0.7, 'Ice spike forming', (c) => { L.crackles(c, 0, 0.15, 3000, 3000, rise(1), 0.7); L.glass(c, 0.12, c.r(700, 1000), 0.55, 0.7); L.thump(c, 0.12, 200, 70, 0.2, 0.7); L.click(c, 0.12, 4000, 0.03, 0.7); }],
    },
  },
  lightning: {
    desc: 'Electrical Blast: snapping arcs, mains buzz, thunder',
    root: 55,
    cast: [0.55, (c) => { L.zap(c, 0, 0.5, sweep(c.r(140, 200), 70), perc(0.01, 4), 1); c.add(c.nz(0.06, 'hp', 2000, P(6)), 0, 0.9); L.fm(c, 0, 0.2, sweep(3000, 300), 1.5, 4, P(5), 0.3); }],
    impact: [0.8, (c) => { c.add(drive(norm(c.nz(0.1, 'hp', 1200, perc(0.005, 5))), 4), 0, 1); L.thump(c, 0, 180, 45, 0.4, 0.9, 3); L.zap(c, 0, 0.7, 90, P(4), 0.7, 0, 60); L.body(c, 0, 6000, 300, 0.3, 0.5); }],
    tex: (c, t, d, e, g, i) => {
      const b = c.osc(d, 'saw', 60, { jitter: 0.01 }); const b2 = c.osc(d, 'square', 120.5);
      for (let k = 0; k < b.length; k++) b[k] += b2[k] * 0.5;
      c.add(env(c.f(drive(norm(b), 3), 'bp', 900 + 1000 * i, 0.7), e), t, g * 0.5);
      L.zap(c, t, d, 100, e, g * (0.4 + 0.5 * i), -0.3, 25);
      L.crackles(c, t, d, 100 + 600 * i, 4000, e, g * 0.6, 0.3, 0.001);
    },
    hit: (c, t, s) => { thunderCrack(c, t, s); L.zap(c, t, 1.5 * s, 70, P(3), 0.5); },
    extras: {
      zap: ['cast', 0.3, 'Short electric zap', (c) => { L.zap(c, 0, 0.28, 180, P(4), 1, 0, 70); L.click(c, 0, 4000, 0.03, 0.8); }, { vol: 0.45 }],
      strike: ['explosion', 3.5, 'Lightning bolt strike from the sky', (c) => { L.suck(c, 0, 0.15, 2000, 8000, 0.4); thunderCrack(c, 0.15, 1); }, { ref: 40, range: 1500, duck: 0.5 }],
      chain: ['cast', 0.9, 'Chain lightning arcs', (c) => { for (let i = 0; i < 5; i++) { L.zap(c, i * 0.12, 0.3, 150 + i * 30, P(4), 0.8, 0, 60); L.click(c, i * 0.12, 3500, 0.03, 0.7); } }],
      shock: ['impact', 0.6, 'Electric shock on a target', (c) => { L.zap(c, 0, 0.55, 60, perc(0.02, 3), 1, 0, 30); c.add(lfo(c.tone(0.55, 'square', 120, P(3)), c.sr, 25, 0.8), 0, 0.3); }, { vol: 0.45 }],
    },
  },
  radiation: {
    desc: 'Radiation Emission: geiger ticks, unstable warped tones, sickly hum',
    root: 43.6,
    cast: [0.8, (c) => { L.radTone(c, 0, 0.75, sweep(300, 700, 0.5), perc(0.05, 4), 0.7); L.geiger(c, 0, 0.75, lin(300, 30), 0.6); L.thump(c, 0, 120, 50, 0.3, 0.5); c.add(c.nz(0.6, 'bp', sweep(1000, 3000), P(4), 3), 0, 0.3); }],
    impact: [0.9, (c) => { L.thump(c, 0, 150, 40, 0.5, 1, 3); L.radTone(c, 0, 0.7, sweep(900, 120, 0.5), P(4), 0.7); L.body(c, 0, 4000, 300, 0.35, 0.6); L.geiger(c, 0.05, 0.8, lin(500, 20), 0.5); }],
    tex: (c, t, d, e, g, i) => {
      L.radTone(c, t, d, 110, e, g * 0.6, -0.3); L.radTone(c, t, d, 155.6, e, g * 0.35, 0.4);
      L.geiger(c, t, d, 30 + 400 * i, g * 0.6);
      c.add(env(lfo(c.f(c.noise(d, 'pink'), 'bp', 700 + 800 * i, 3), c.sr, 6, 0.6), e), t, g * 0.4);
      c.add(c.tone(d, 'sine', 55, e), t, g * 0.6);
    },
    hit: (c, t, s) => { bigBoom(c, t, s); L.radTone(c, t, 2.5 * s, sweep(1200, 60, 0.4), P(3), 0.6); L.geiger(c, t, 3 * s, lin(800, 10), 0.4); c.add(c.tone(2.5, 'sine', 3100, perc(0.05, 3)), t, 0.06); },
    extras: {
      geiger: ['world', 1.5, 'Geiger counter burst', (c) => L.geiger(c, 0, 1.5, (u) => 10 + 150 * Math.sin(Math.PI * u), 1)],
      pulse: ['cast', 1.2, 'Radiation pulse wave', (c) => { L.thump(c, 0, 100, 35, 0.8, 1, 2); L.radTone(c, 0, 1.1, sweep(200, 500), perc(0.05, 3), 0.6); c.add(c.tone(1.1, 'sine', sweep(800, 200), P(3), { vib: 0.05, vibRate: 10 }), 0, 0.3); }],
      meltdown: ['explosion', 4, 'Nuclear meltdown blast', (c) => { L.suck(c, 0, 0.5, 200, 4000, 0.6); F.radiation.hit(c, 0.5, 1.1); }, { ref: 50, range: 1500, duck: 0.6, priority: 10 }],
    },
  },
  // Damage types without a same-named power.
  physical: {
    desc: 'Physical damage: blunt, crunchy hits',
    root: 45,
    cast: [0.35, (c) => L.whoosh(c, 0, 0.32, 250, 1400, 400, 1, 0.5)],
    impact: [0.5, (c) => { L.thump(c, 0, c.r(140, 170), 50, 0.3, 1, 2.5); L.body(c, 0, 3500, 300, 0.2, 0.8); L.click(c, 0, 1800, 0.03, 0.6); }],
    tex: (c, t, d, e, g, i) => F.strength.tex(c, t, d, e, g, i),
    hit: (c, t, s) => F.strength.hit(c, t, s),
  },
  kinetic: {
    desc: 'Kinetic damage: concussive air-pressure hits',
    root: 55,
    cast: [0.5, (c) => { L.whoosh(c, 0, 0.45, 300, 2500, 500, 1, 0.35); L.thump(c, 0.05, 140, 60, 0.2, 0.5); }],
    impact: [0.7, (c) => { L.thump(c, 0, 190, 45, 0.4, 1, 3); c.add(drive(norm(c.nz(0.08, 'bp', 1500, P(5), 0.7)), 3), 0, 0.8); L.whoosh(c, 0, 0.6, 3000, 1500, 300, 0.5, 0.08); }],
    tex: (c, t, d, e, g, i) => F.flight.tex(c, t, d, e, g, i),
    hit: (c, t, s) => F.flight.hit(c, t, s),
  },
  force: {
    desc: 'Force damage: resonant pressure waves',
    root: 55,
    cast: [0.6, (c) => { L.fm(c, 0, 0.55, sweep(200, 500), 1.5, lin(1, 4), swell(0.3, 1.5), 0.7); L.whoosh(c, 0, 0.55, 300, 1800, 400, 0.6); }],
    impact: [0.8, (c) => { L.thump(c, 0, 160, 38, 0.55, 1, 3); L.fm(c, 0, 0.5, sweep(600, 80, 0.5), 1.5, lin(6, 0), P(5), 0.6); L.body(c, 0, 2500, 200, 0.3, 0.6); }],
    tex: (c, t, d, e, g, i) => F.telekinesis.tex(c, t, d, e, g, i),
    hit: (c, t, s) => F.telekinesis.hit(c, t, s),
  },
};

function thunderCrack(c: Canvas, t: number, s: number) {
  for (let i = 0; i < 6; i++) c.add(drive(norm(c.nz(c.r(0.04, 0.15), 'hp', c.r(500, 2000), perc(0.01, 4))), 4), t + i * c.r(0.01, 0.04), c.r(0.5, 1), c.r(-0.5, 0.5));
  L.thump(c, t, 160, 32, 1.4 * s, 1, 3);
  L.body(c, t, 8000, 150, 1.5 * s, 0.9, 3.5);
  L.rumble(c, t + 0.1, 3 * s, sweep(900, 80), perc(0.05, 3), 0.9, 9, -0.3);
  L.rumble(c, t + 0.4, 2.6 * s, sweep(500, 70), perc(0.1, 3), 0.7, 5, 0.4);
}

export const FAMILIES = Object.keys(F);

for (const [id, fam] of Object.entries(F)) {
  const o = { family: id };
  const label = fam.desc.split(':')[0];
  def(`${id}.cast`, 'cast', fam.cast[0], `${label} cast`, fam.cast[1], o);
  def(`${id}.impact`, 'impact', fam.impact[0], `${label} impact`, fam.impact[1], o);
  def(`${id}.loop`, 'loop', 3.5, `${label} sustained loop (beams, auras, channels, travel)`, (c) => fam.tex(c, 0, 3.5, 1, 1, 0.5), o);
  def(`${id}.charge`, 'charge', 1.6, `${label} charge-up riser`, (c) => {
    fam.tex(c, 0, 1.6, rise(1.8, 0.08), 1, 0.7);
    L.suck(c, 0, 1.6, 200, 4000, 0.5);
    c.add(c.tone(1.6, 'sine', sweep(fam.root * 2, fam.root * 8), rise(2, 0.08), { fmRatio: 2, fmIndex: lin(0, 2) }), 0, 0.3);
  }, o);
  def(`${id}.burst`, 'explosion', 2.2, `${label} heavy / area blast`, (c) => { fam.hit(c, 0, 0.6); fam.tex(c, 0, 1.8, P(4), 0.4, 0.8); }, { ...o, vol: 0.8, variants: 1 });
  def(`${id}.ultimate`, 'ultimate', 5.5, `${label} ultimate: build-up, massive release, long tail`, (c) => {
    const T = 0.7;
    fam.tex(c, 0, T, rise(2, 0.05), 0.6, 1);
    L.suck(c, 0, T, 150, 5000, 0.6, lin(-0.8, 0.8));
    c.add(c.tone(T, 'saw', sweep(fam.root, fam.root * 6), rise(2.5, 0.05)), 0, 0.15);
    fam.hit(c, T, 1.3);
    L.braam(c, T, 3.5, fam.root < 40 ? fam.root * 1.5 : fam.root, 0.55);
    fam.tex(c, T, 4.2, perc(0.02, 3), 0.55, 1);
    L.thump(c, T, 90, 25, 3, 0.8, 2);
  }, o);
  for (const [k, [cat, dur, desc, g, extra]] of Object.entries(fam.extras ?? {})) def(`${id}.${k}`, cat, dur, desc, g, { ...o, ...extra });
}

export function familyTex(id: string, c: Canvas, t: number, d: number, e: Curve, g: number, i: number) { (F[id] ?? F.energy).tex(c, t, d, e, g, i); }
export function familyHit(id: string, c: Canvas, t: number, s: number) { (F[id] ?? F.energy).hit(c, t, s); }
export { bigBoom, thunderCrack };

/** Synergy ultimate: two or three families fused. Registered on demand. */
export function defineSynergy(ids: string[]): string {
  const name = `synergy.${ids.join('+')}`;
  def(name, 'ultimate', 6, `Synergy ultimate fusing ${ids.join(' + ')}`, (c) => {
    const T = 0.8;
    ids.forEach((id, i) => {
      const pan = ids.length > 1 ? (i / (ids.length - 1)) * 1.4 - 0.7 : 0;
      familyTex(id, c, 0, T, rise(2, 0.05), 0.5, 1);
      L.suck(c, i * 0.1, T - i * 0.1, 200 * (i + 1), 5000, 0.4, lin(pan, 0));
      familyHit(id, c, T + i * 0.12, 1.1);
      familyTex(id, c, T, 4.5, perc(0.02, 3), 0.4, 1);
    });
    L.braam(c, T, 4, 55, 0.6);
    L.thump(c, T, 100, 24, 3.2, 1, 2.5);
  }, { family: 'synergy', duck: 0.7, vol: 1 });
  return name;
}
