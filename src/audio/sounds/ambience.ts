import { def } from '../def';
import { Canvas, lin, mtof } from '../dsp';
import * as L from '../layers';
import { perc, swell, sweep, pts, adsr, env, drive, am, lfo, norm, rise } from '../layers';

const D = 12;
function bed(c: Canvas, type: 'lp' | 'bp' | 'hp', f: number, g: number, rate = 0.3, depth = 0.4, color: 'pink' | 'brown' | 'white' = 'pink', q = 0.7) {
  for (const p of [-0.8, 0.8]) c.add(am(c.f(c.noise(D, color), type, f, q), c.wander(D, rate), depth), 0, g, p);
}
function carPass(c: Canvas, t: number, d: number, g: number, dir = 1) {
  const pan = lin(-0.9 * dir, 0.9 * dir);
  c.add(c.nz(d, 'bp', pts([[0, 300], [0.5, 900], [1, 250]], true), swell(0.5, 3), 0.8, 'pink'), t, g, pan);
  c.add(c.f(c.tone(d, 'saw', pts([[0, 75], [0.45, 72], [0.55, 60], [1, 58]]), swell(0.5, 3)), 'lp', 300), t, g * 0.4, pan);
}
function murmur(c: Canvas, n: number, g: number) {
  for (let i = 0; i < n; i++) {
    const d = c.r(1, 2.5), f = c.r(100, 240);
    L.voice(c, c.r(0, D - d), { d, f: (u) => f * (1 + 0.15 * Math.sin(u * 12 + i)), e: (u) => Math.sin(Math.PI * u) * (0.5 + 0.5 * Math.sin(u * d * 28)), size: f > 170 ? 1.15 : 1, vowel: (u) => 0.5 + 0.4 * Math.sin(u * d * 9 + i), rough: 0, breath: 0.3, sub: 0, sat: 1 }, g, c.r(-0.9, 0.9));
  }
}

def('amb.city', 'ambience', D, 'City bed: traffic rumble, passing cars, distant crowd', (c) => {
  bed(c, 'lp', 220, 1, 0.4, 0.4, 'brown'); bed(c, 'bp', 600, 0.35, 0.5, 0.5); bed(c, 'bp', 2500, 0.05, 0.5, 0.5);
  for (let i = 0; i < 6; i++) carPass(c, c.r(0, D - 4), c.r(3, 4), c.r(0.3, 0.6), i % 2 ? 1 : -1);
  murmur(c, 16, 0.05);
  c.add(c.osc(D, 'sine', 60), 0, 0.05);
});
def('amb.night', 'ambience', D, 'Night city bed: sparse traffic, hum, crickets', (c) => {
  bed(c, 'lp', 180, 1, 0.3, 0.4, 'brown'); bed(c, 'bp', 500, 0.2, 0.3, 0.5);
  carPass(c, 2, 4, 0.35); carPass(c, 7, 4, 0.25, -1);
  for (let k = 0; k < 3; k++) { const f = c.r(4200, 5000), p = c.r(-0.8, 0.8); for (let t = c.r(0, 1); t < D - 0.5; t += c.r(0.7, 1.3)) c.add(lfo(c.tone(0.25, 'sine', f, swell(0.5, 1)), c.sr, 30, 1), t, 0.05, p); }
});
def('amb.bay', 'ambience', D, 'Bay shore: lapping waves and wash', (c) => {
  bed(c, 'lp', 400, 0.5, 0.2, 0.5, 'brown');
  for (let i = 0; i < 7; i++) {
    const t = i * 1.6 + c.r(0, 0.5), d = c.r(2.5, 3.5), p = c.r(-0.7, 0.7);
    const tt = Math.min(t, D - d);
    c.add(c.nz(d, 'lp', pts([[0, 300], [0.35, 2500], [1, 500]], true), swell(0.35, 1.5), 0.7, 'pink'), tt, c.r(0.6, 1), p);
    c.add(env(am(c.f(c.noise(d), 'hp', 3000), c.wander(d, 30), 0.7), swell(0.55, 2)), tt, 0.15, p);
  }
  for (let i = 0; i < 60; i++) { const f = c.r(300, 900); c.add(c.tone(0.05, 'sine', sweep(f, f * 1.5), swell(0.3)), c.r(0, D - 0.1), 0.06, c.r(-1, 1)); }
});
def('amb.wind', 'ambience', D, 'High-altitude wind', (c) => {
  bed(c, 'lp', 300, 1, 0.4, 0.6, 'brown'); bed(c, 'bp', 700, 0.5, 0.5, 0.8, 'pink', 1.5); bed(c, 'bp', 1400, 0.15, 0.35, 0.9, 'pink', 6);
});
def('amb.park', 'ambience', D, 'Park: leaves rustling, soft breeze', (c) => {
  bed(c, 'lp', 250, 0.5, 0.3, 0.5, 'brown');
  for (const p of [-0.7, 0.7]) c.add(am(am(c.f(c.noise(D), 'bp', 3500, 0.7), c.wander(D, 0.5), 0.9), c.wander(D, 20), 0.5), 0, 0.35, p);
  for (let i = 0; i < 8; i++) bird(c, c.r(0, D - 1.5), 0.12, c.r(-0.9, 0.9));
});
def('amb.rain', 'ambience', D, 'Rainfall', (c) => {
  bed(c, 'hp', 1500, 0.5, 0.5, 0.2, 'pink'); bed(c, 'lp', 500, 0.5, 0.5, 0.2, 'pink');
  for (const p of [-0.7, 0.7]) c.add(c.f(c.crackle(D, 500, 0.002), 'bp', 3000, 0.8), 0, 0.5, p);
});
def('amb.crowd', 'ambience', D, 'Busy crowd murmur', (c) => { murmur(c, 50, 0.3); bed(c, 'bp', 500, 0.3, 1, 0.5); });
def('amb.tension', 'ambience', D, 'Ominous low drone for the origin / danger', (c) => {
  for (const [f, p] of [[55, -0.5], [55.4, 0.5], [82.6, 0]] as const) c.add(am(c.f(L.supersaw(c, D, f, 3), 'lp', 300), c.wander(D, 0.3), 0.5), 0, 0.6, p);
  bed(c, 'bp', 3000, 0.05, 0.3, 0.9, 'pink', 8);
});

function bird(c: Canvas, t: number, g: number, pan = 0) {
  const base = c.r(2500, 4500), n = c.rng.int(2, 6), kind = c.r();
  for (let i = 0; i < n; i++) {
    const d = c.r(0.05, 0.14);
    const f = kind < 0.5 ? sweep(base, base * c.r(1.2, 1.6)) : pts([[0, base * 1.3], [0.5, base], [1, base * 1.4]], true);
    c.add(c.tone(d, 'sine', f, swell(0.4, 1), { vib: 0.04, vibRate: 40 }), t + i * (d + 0.05), g, pan);
  }
}
function gull(c: Canvas, t: number, g: number) {
  const n = c.rng.int(2, 5), k = c.r(0.85, 1.15);
  for (let i = 0; i < n; i++) {
    const d = i === 0 ? 0.45 : 0.22;
    L.voice(c, t + (i === 0 ? 0 : 0.3 + i * 0.27), { d, f: pts([[0, 900 * k], [0.25, 1500 * k], [1, 1000 * k]], true), e: adsr(0.1, 0.5), size: 2.2, vowel: 0.6, rough: 0.3, growl: 70, breath: 0.2, sub: 0.3, sat: 2 }, g);
  }
}

// ---------- ambient one-shots ----------
def('amb.gull', 'ambient', 2, 'Seagull calls', (c) => gull(c, 0, 1), { variants: 3, vol: 0.18 });
def('amb.bird', 'ambient', 1.5, 'Songbird chirps', (c) => { bird(c, 0, 1); bird(c, 0.7, 0.7); }, { variants: 4, vol: 0.12 });
def('amb.foghorn', 'ambient', 6, 'Golden Gate foghorn', (c) => {
  for (const [t, d, f] of [[0, 1.6, 155], [2, 2.6, 155]]) {
    const b = c.osc(d, 'saw', pts([[0, f * 0.94], [0.1, f], [0.85, f], [1, f * 0.8]])); const b2 = c.osc(d, 'square', f / 2);
    for (let i = 0; i < b.length; i++) b[i] += b2[i] * 0.6;
    c.add(env(c.f(c.f(b, 'peak', 400, 2), 'lp', 700), adsr(0.12, 0.25)), t, 1);
  }
}, { vol: 0.3, variants: 1, ref: 500, range: 8000, fin: { verb: 0.8, verbSize: 0.92 }, jitter: 0 });
def('amb.shiphorn', 'ambient', 4, 'Distant ship horn', (c) => { for (const f of [98, 123.5]) c.add(c.f(c.tone(3, 'saw', f, adsr(0.1, 0.3)), 'lp', 500), 0, 0.6); }, { vol: 0.22, variants: 1, ref: 300, range: 5000, fin: { verb: 0.7, verbSize: 0.9 } });
def('amb.cablecar', 'ambient', 2, 'Cable car bell', (c) => { for (let i = 0; i < 4; i++) { const t = [0, 0.18, 0.6, 0.78][i]; c.add(c.modal(1.1, [[1320, 1, 1], [1320 * 2.76, 0.5, 0.6], [1320 * 5.4, 0.25, 0.3], [1320 * 1.5, 0.3, 0.8]]), t, 0.8); L.click(c, t, 4000, 0.01, 0.3); } }, { vol: 0.16, variants: 1, jitter: 0.01 });
def('amb.siren', 'ambient', 7, 'Distant police siren', (c) => { c.add(c.f(c.tone(7, 'tri', (u) => 950 + 350 * Math.sin(u * 7 * 1.6), adsr(0.3, 0.4)), 'lp', 1800), 0, 1); }, { vol: 0.08, variants: 1, ref: 200, range: 3000, fin: { verb: 0.6 } });
def('amb.horn', 'ambient', 0.9, 'Car horn', (c) => { const n = c.r() < 0.5 ? 1 : 2; for (let i = 0; i < n; i++) for (const f of [370, 466]) c.add(c.f(c.tone(n === 1 ? 0.5 : 0.18, 'saw', f, adsr(0.05, 0.2)), 'lp', 2200), i * 0.25, 0.5); }, { vol: 0.14, variants: 3 });
def('amb.carpass', 'ambient', 3.5, 'Car passing by', (c) => carPass(c, 0, 3.5, 1), { vol: 0.25 });
def('amb.sealion', 'ambient', 2, 'Sea lions barking at Pier 39', (c) => { for (let i = 0; i < 5; i++) L.voice(c, i * 0.33 + c.r(0, 0.05), { d: 0.22, f: pts([[0, 250], [0.3, 380], [1, 220]]), e: swell(0.3, 1), size: 1.1, vowel: 0.3, rough: 0.6, breath: 0.4, sat: 3 }, c.r(0.6, 1)); }, { vol: 0.2 });
def('amb.buoy', 'ambient', 3, 'Buoy bell on the bay', (c) => { L.bell(c, 0, 67, 2.5, 1); L.bell(c, 1.1, 67, 1.8, 0.5); }, { vol: 0.12, variants: 1 });
def('amb.dog', 'ambient', 1.2, 'Distant dog bark', (c) => { for (let i = 0; i < 2; i++) L.voice(c, i * 0.4, { d: 0.18, f: pts([[0, 350], [0.3, 520], [1, 300]]), e: perc(0.15, 3), size: 1.2, vowel: 0.5, rough: 0.5, breath: 0.4 }, 1); }, { vol: 0.1 });

// ---------- world props ----------
def('world.caralarm', 'loop', 2.4, 'Car alarm loop', (c) => { for (let i = 0; i < 4; i++) c.add(c.f(c.tone(0.55, 'square', sweep(700, 1500), adsr(0.05, 0.1)), 'lp', 3000), i * 0.6, 1); }, { vol: 0.2, fin: { loop: 0.01 }, max: 2 });
def('world.engine', 'loop', 2.5, 'Vehicle engine loop', (c) => { const b = c.osc(2.5, 'saw', 42, { jitter: 0.02 }); c.add(lfo(c.f(drive(b, 2), 'lp', 400), c.sr, 21, 0.5), 0, 1); c.add(c.f(c.noise(2.5, 'brown'), 'lp', 300), 0, 0.5); }, { vol: 0.25, max: 4 });
def('world.skid', 'world', 1.2, 'Tire skid', (c) => { c.add(c.tone(1.15, 'saw', 1100, adsr(0.1, 0.4), { jitter: 0.05, vib: 0.02, vibRate: 30 }), 0, 0.3); c.add(c.nz(1.15, 'bp', 1200, adsr(0.1, 0.4), 6), 0, 1); }, { vol: 0.3 });
def('world.splash', 'world', 1.6, 'Big water splash', (c) => { L.thump(c, 0, 100, 40, 0.4, 0.8); c.add(c.nz(1.5, 'lp', sweep(5000, 500), perc(0.03, 3.5), 0.7, 'pink'), 0, 1); L.crackles(c, 0.2, 1.3, lin(400, 20), 2500, perc(0.1, 3), 0.4, 0, 0.004); });
def('world.steam', 'world', 2, 'Steam / hydrant hiss', (c) => c.add(env(am(c.f(c.noise(2, 'pink'), 'bp', 3500, 0.6), c.wander(2, 8), 0.3), adsr(0.05, 0.5)), 0, 1), { vol: 0.3 });
def('world.sparks', 'world', 0.8, 'Electrical sparks', (c) => { L.crackles(c, 0, 0.8, lin(800, 50), 5000, perc(0.02, 3), 1, 0, 0.001); L.zap(c, 0, 0.3, 120, perc(0.02, 4), 0.5); }, { vol: 0.35 });
def('world.alarm', 'loop', 3, 'Facility alarm klaxon loop', (c) => { for (let i = 0; i < 2; i++) c.add(c.f(drive(norm(c.tone(1.2, 'saw', pts([[0, 300], [0.3, 520], [1, 500]]), adsr(0.05, 0.2))), 2), 'lp', 2500), i * 1.5, 1); }, { vol: 0.3, ref: 30, range: 500, fin: { loop: 0.01 } });
def('world.siren', 'loop', 4.5, 'Emergency siren loop', (c) => c.add(c.f(c.osc(4.5, 'square', (u) => 900 + 400 * Math.sin((u * 4.5 * Math.PI * 2) / 2)), 'lp', 2500), 0, 1), { vol: 0.2, ref: 25, range: 600 });
def('world.hum', 'loop', 4, 'Machinery / reactor hum loop', (c) => { for (const [f, g] of [[50, 1], [100, 0.6], [150.5, 0.3], [200, 0.2]]) c.add(c.osc(4, 'sine', f), 0, g); c.add(am(c.f(c.noise(4, 'pink'), 'bp', 400, 2), c.wander(4, 2), 0.5), 0, 0.3); }, { vol: 0.3 });
def('world.door', 'world', 0.6, 'Door thud', (c) => { L.thump(c, 0, 120, 60, 0.2, 1); L.wood(c, 0, 110, 0.7); L.click(c, 0.05, 3000, 0.02, 0.3); });
def('world.helicopter', 'loop', 3, 'Helicopter rotor loop', (c) => { c.add(lfo(c.f(c.noise(3, 'brown'), 'lp', 500), c.sr, 11, 0.95, 3), 0, 1); c.add(c.osc(3, 'sine', 1200), 0, 0.03); }, { ref: 40, range: 800 });

// ---------- origin sequence ----------
def('origin.geiger', 'loop', 4, 'Rising geiger counter loop', (c) => L.geiger(c, 0, 4, (u) => 20 + 60 * (0.5 + 0.5 * Math.sin(u * 12)), 1), { vol: 0.35 });
def('origin.meltdown', 'charge', 6, 'Reactor running out of control before the accident', (c) => {
  L.geiger(c, 0, 6, (u) => 10 + 1500 * u * u, 0.5);
  L.synth(c, 0, 6, sweep(40, 400, 1.5), sweep(150, 6000), rise(1.5, 0.02), 0.7);
  c.add(lfo(c.tone(6, 'sine', sweep(200, 2400, 1.5), rise(1.5, 0.02), { fmRatio: 1.41, fmIndex: lin(0.5, 4) }), c.sr, lin(3, 30), 0.6), 0, 0.4);
  L.rumble(c, 0, 6, sweep(80, 500), rise(1.5, 0.02), 0.8);
  L.zap(c, 3, 3, 80, rise(2, 0.03), 0.4);
}, { vol: 0.8, priority: 10, duck: 0.6 });
def('origin.blast', 'ultimate', 8, 'The gamma accident blast, with ringing aftermath', (c) => {
  L.thump(c, 0, 160, 22, 4, 1, 3.5); L.body(c, 0, 9000, 80, 4, 1, 3.5); L.click(c, 0, 3000, 0.1, 1);
  L.radTone(c, 0, 4, sweep(1500, 50, 0.4), perc(0.01, 3), 0.5);
  L.rumble(c, 0.1, 7, sweep(500, 50), perc(0.02, 3), 0.9, 5, -0.4); L.rumble(c, 0.2, 7, sweep(400, 50), perc(0.02, 3), 0.9, 4, 0.4);
  L.braam(c, 0, 5, 55, 0.5);
  c.add(c.tone(6.5, 'sine', 3400, swell(0.3, 1.5)), 1, 0.08, -0.3); c.add(c.tone(6.5, 'sine', 3407, swell(0.3, 1.5)), 1, 0.08, 0.3);
}, { duck: 0.9, vol: 1 });
def('origin.awaken', 'stinger', 6, 'Waking with powers: heartbeat into a heroic swell', (c) => {
  for (let i = 0; i < 4; i++) { L.thump(c, i * 0.8, 70, 40, 0.2, 0.8); L.thump(c, i * 0.8 + 0.25, 65, 38, 0.25, 0.6); }
  L.pad(c, 1.5, [50, 57, 62, 64, 69], 4.4, 0.2, 2500); L.suck(c, 1.5, 2, 200, 4000, 0.3);
  [62, 69, 74].forEach((m) => L.brass(c, 3.5, m, 2.3, 0.2)); c.add(c.tone(2.5, 'sine', mtof(86), perc(0.01, 4)), 3.5, 0.15);
});
