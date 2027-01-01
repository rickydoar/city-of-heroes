import { def } from '../def';
import { Canvas, lin } from '../dsp';
import * as L from '../layers';
import { perc, swell, sweep, pts, rise, adsr, env, drive, am, lfo, norm } from '../layers';

interface Beast { f: number; size: number; rough: number; breath: number; sub: number; growl: number; sat: number; len: number; vowel: number; desc: string }
export const BEASTS: Record<string, Beast> = {
  small: { f: 420, size: 1.5, rough: 0.4, breath: 0.4, sub: 0.2, growl: 45, sat: 2, len: 0.6, vowel: 0.8, desc: 'small skittering mutant' },
  medium: { f: 150, size: 1.0, rough: 0.6, breath: 0.5, sub: 0.4, growl: 32, sat: 3, len: 1, vowel: 0.55, desc: 'human-sized mutant' },
  large: { f: 75, size: 0.7, rough: 0.75, breath: 0.6, sub: 0.6, growl: 24, sat: 3.5, len: 1.4, vowel: 0.45, desc: 'hulking brute' },
  flyer: { f: 700, size: 1.7, rough: 0.5, breath: 0.5, sub: 0.5, growl: 60, sat: 3, len: 0.9, vowel: 0.9, desc: 'shrieking flyer' },
};

function v(c: Canvas, b: Beast, t: number, d: number, f: (u: number) => number, e: (u: number) => number, g = 1, vow?: (u: number) => number, k = 1) {
  L.voice(c, t, { d, f: (u) => b.f * k * f(u), e, size: b.size, vowel: vow ?? b.vowel, rough: b.rough, breath: b.breath, sub: b.sub, growl: b.growl, sat: b.sat }, g);
}
const fn = (x: any) => x as (u: number) => number;

for (const [id, b] of Object.entries(BEASTS)) {
  const n = `monster.${id}`;
  const big = id === 'large';
  const o = big ? { ref: 20, range: 300, vol: 0.65 } : {};
  def(`${n}.growl`, 'voice', 1.3 * b.len, `Idle growl, ${b.desc}`, (c) => { const k = c.r(0.9, 1.1); v(c, b, 0, 1.25 * b.len, (u) => 0.7 + 0.1 * Math.sin(u * 5), fn(swell(0.4, 1.2)), 1, (u) => 0.15 + 0.2 * u, k); }, { ...o, vol: 0.35, gap: 0.6 });
  def(`${n}.roar`, 'voice', 1.6 * b.len, `Aggro roar, ${b.desc}`, (c) => {
    const k = c.r(0.9, 1.1), d = 1.55 * b.len;
    v(c, b, 0, d, fn(pts([[0, 0.8], [0.2, 1.5], [0.6, 1.3], [1, 0.7]])), fn(pts([[0, 0], [0.1, 1], [0.7, 0.8], [1, 0]])), 1, fn(pts([[0, 0.2], [0.25, b.vowel + 0.1], [1, 0.2]])), k);
    v(c, b, 0.02, d * 0.95, fn(pts([[0, 0.8], [0.2, 1.5], [1, 0.7]])), fn(swell(0.3, 1)), 0.4, undefined, k * 1.06);
  }, { ...o, vol: big ? 0.75 : 0.55, priority: 6, gap: 0.5, verb: 0.25 });
  def(`${n}.attack`, 'voice', 0.55 * b.len + 0.1, `Attack snarl, ${b.desc}`, (c) => { const k = c.r(0.9, 1.15); v(c, b, 0, 0.55 * b.len, fn(pts([[0, 1], [0.3, 1.6], [1, 0.9]])), fn(perc(0.1, 3.5)), 1, (u) => b.vowel + 0.2 - 0.4 * u, k); }, { ...o, priority: 5 });
  def(`${n}.hurt`, 'voice', 0.4 * b.len + 0.1, `Pain yelp, ${b.desc}`, (c) => { const k = c.r(0.9, 1.15); v(c, b, 0, 0.4 * b.len, fn(pts([[0, 1.5], [0.2, 1.9], [1, 1.1]])), fn(perc(0.08, 4)), 1, () => 0.6, k); }, { ...o, vol: 0.4, variants: 3 });
  def(`${n}.death`, 'voice', 1.3 * b.len + 0.3, `Death cry, ${b.desc}`, (c) => {
    const k = c.r(0.9, 1.1), d = 1.2 * b.len;
    v(c, b, 0, d, fn(pts([[0, 1.6], [0.15, 1.8], [1, 0.45]])), fn(perc(0.05, 3)), 1, (u) => 0.7 - 0.6 * u, k);
    L.thump(c, d * 0.8, big ? 90 : 130, big ? 35 : 55, 0.3 + (big ? 0.2 : 0), big ? 0.9 : 0.4);
  }, { ...o, priority: 6, variants: 2 });
}

def('monster.spawn', 'voice', 1.4, 'Monster emerging in a burst of gamma sludge', (c) => { L.suck(c, 0, 0.5, 200, 2000, 0.6); L.thump(c, 0.5, 120, 40, 0.5, 0.8); L.radTone(c, 0.4, 0.9, sweep(200, 90), perc(0.05, 4), 0.4); gurgle(c, 0.5, 0.8, 0.5); }, { variants: 2 });
def('monster.spit', 'cast', 0.5, 'Spitting acid / projectile', (c) => { c.add(c.nz(0.25, 'bp', sweep(800, 3000), perc(0.05, 5), 2), 0, 1); gurgle(c, 0, 0.3, 0.6); L.whoosh(c, 0.05, 0.4, 800, 2000, 600, 0.4, 0.3); });
def('monster.splat', 'impact', 0.6, 'Wet acid splat', (c) => { L.thump(c, 0, 200, 60, 0.15, 0.7); c.add(env(am(c.f(c.noise(0.4), 'bp', sweep(2500, 500), 3), c.wander(0.4, 50), 0.9), perc(0.02, 5)), 0, 1); gurgle(c, 0.02, 0.4, 0.5); c.add(c.nz(0.5, 'hp', 4000, perc(0.1, 4)), 0.05, 0.2); });
def('monster.claw', 'melee', 0.4, 'Claw swipe', (c) => { for (let i = 0; i < 3; i++) c.add(c.nz(0.18, 'bp', sweep(5000, 1500), swell(0.3), 2), i * 0.03, 0.8); L.thump(c, 0.06, 150, 60, 0.15, 0.6); });
def('monster.bite', 'melee', 0.35, 'Snapping bite', (c) => { L.click(c, 0, 1500, 0.03, 1); L.click(c, 0.07, 1100, 0.04, 1); L.wood(c, 0.07, 400, 0.6); L.thump(c, 0.07, 160, 70, 0.12, 0.7); });
def('monster.wings', 'whoosh', 0.6, 'Wing flap', (c) => { c.add(c.nz(0.5, 'lp', pts([[0, 200], [0.4, 900], [1, 200]], true), swell(0.4), 1, 'pink'), 0, 1); }, { vol: 0.4 });
def('monster.screech', 'voice', 1.3, 'Piercing screech', (c) => { v(c, BEASTS.flyer, 0, 1.25, fn(pts([[0, 1], [0.2, 1.8], [0.7, 1.6], [1, 1]])), fn(adsr(0.08, 0.4))); c.add(c.tone(1.2, 'sine', pts([[0, 2000], [0.2, 3200], [1, 2200]], true), adsr(0.1, 0.5), { vib: 0.03, vibRate: 23, fmRatio: 1.5, fmIndex: 1 }), 0, 0.25); });

function gurgle(c: Canvas, t: number, d: number, g: number) {
  for (let i = 0; i < d * 30; i++) { const f = c.r(150, 600); c.add(c.tone(0.06, 'sine', sweep(f, f * 2.2), swell(0.3)), t + c.r(0, d), g * c.r(0.3, 1)); }
}

// ---------- bosses ----------
const K: Beast = { f: 52, size: 0.55, rough: 0.8, breath: 0.7, sub: 0.8, growl: 18, sat: 4, len: 1, vowel: 0.5, desc: 'kaiju' };
const bossO = { ref: 60, range: 2000, vol: 0.95, priority: 10, duck: 0.5, verb: 0.4, variants: 2, max: 1, gap: 1, jitter: 0.04, fin: { sat: 1.5, verb: 0.4, verbSize: 0.9 } };
function kaiju(c: Canvas, t: number, d: number, contour: (u: number) => number, e: (u: number) => number, k = 1) {
  v(c, K, t, d, contour, e, 1, fn(pts([[0, 0.1], [0.2, 0.6], [0.7, 0.5], [1, 0.1]])), k);
  v(c, { ...K, size: 0.8, growl: 27 }, t, d, contour, e, 0.6, () => 0.6, k * 1.5);
  v(c, { ...K, size: 1.3, growl: 40, rough: 0.6 }, t + 0.05, d * 0.9, contour, e, 0.3, () => 0.85, k * 4.1); // shriek overtone
  c.add(env(drive(c.osc(d, 'sine', (u) => 40 * contour(u) * k), 3), e), t, 0.6);
  L.rumble(c, t, d, 300, e, 0.4, 10);
}
def('boss.roar', 'voice', 4.5, 'Kaiju boss roar', (c) => kaiju(c, 0, 3.8, fn(pts([[0, 0.7], [0.15, 1.5], [0.5, 1.35], [0.8, 1.1], [1, 0.6]])), fn(pts([[0, 0], [0.08, 1], [0.7, 0.85], [1, 0]])), c.r(0.92, 1.08)), bossO);
def('boss.growl', 'voice', 2.5, 'Boss low growl', (c) => kaiju(c, 0, 2.2, (u) => 0.7 + 0.08 * Math.sin(u * 9), fn(swell(0.4, 1))), { ...bossO, vol: 0.6, duck: 0.1, priority: 7 });
def('boss.attack', 'voice', 1.6, 'Boss attack bellow', (c) => kaiju(c, 0, 1.3, fn(pts([[0, 0.9], [0.25, 1.6], [1, 0.9]])), fn(perc(0.1, 3))), { ...bossO, vol: 0.8, duck: 0.25, priority: 8, gap: 0.5 });
def('boss.hurt', 'voice', 1.4, 'Boss pain grunt', (c) => kaiju(c, 0, 1.1, fn(pts([[0, 1.6], [0.2, 1.9], [1, 1.1]])), fn(perc(0.08, 3.5))), { ...bossO, vol: 0.7, duck: 0.1, priority: 7, gap: 1.5 });
def('boss.death', 'voice', 6.5, 'Boss death throes and earth-shaking fall', (c) => {
  kaiju(c, 0, 4, fn(pts([[0, 1.5], [0.1, 1.9], [0.6, 1], [1, 0.4]])), fn(pts([[0, 0], [0.05, 1], [0.6, 0.7], [1, 0]])));
  L.thump(c, 3.8, 90, 22, 2.5, 1, 3.5); L.body(c, 3.8, 3000, 80, 2, 1, 3.5); L.rumble(c, 3.8, 2.6, sweep(300, 50), perc(0.03, 3), 0.9); L.debris(c, 3.9, 2.3, 50, 0.3);
}, { ...bossO, variants: 1, duck: 0.7 });
def('boss.charge', 'charge', 2.5, 'Boss charging a big attack (telegraph)', (c) => { L.synth(c, 0, 2.5, sweep(40, 320), sweep(150, 5000), rise(1.8, 0.05), 0.8); L.suck(c, 0, 2.5, 100, 5000, 0.7); c.add(lfo(c.tone(2.5, 'sine', sweep(200, 1200), rise(1.5, 0.05), { fmRatio: 1.41, fmIndex: 2 }), c.sr, lin(4, 24), 0.7), 0, 0.4); }, { ref: 50, range: 1200, vol: 0.75, priority: 9 });
def('boss.slam', 'explosion', 3.5, 'Boss ground slam', (c) => { L.thump(c, 0, 110, 24, 2.2, 1, 3.5); L.body(c, 0, 5000, 80, 1.8, 1, 3.5); L.click(c, 0, 1500, 0.08, 0.9); L.rumble(c, 0.05, 3.4, sweep(400, 50), perc(0.03, 3), 0.9); L.debris(c, 0.1, 3, 60, 0.35); }, { ref: 50, range: 1500, vol: 1, duck: 0.5, priority: 9 });
def('boss.beam', 'loop', 3.5, 'Boss breath beam loop', (c) => { L.fireRoar(c, 0, 3.5, 1800, 1, 1); c.add(drive(norm(c.f(L.supersaw(c, 3.5, 55, 5, 0.03), 'lp', 1500, 2)), 3), 0, 0.8); L.radTone(c, 0, 3.5, 220, 1, 0.3); L.rumble(c, 0, 3.5, 150, 1, 0.8); }, { ref: 50, range: 1200, vol: 0.7, priority: 9 });
def('boss.warning', 'stinger', 3.5, 'Boss incoming warning: braam and alarm', (c) => {
  L.braam(c, 0, 3.2, 41.2, 1); L.thump(c, 0, 100, 30, 1.5, 0.8, 2);
  for (let i = 0; i < 3; i++) c.add(c.f(c.tone(0.5, 'square', sweep(440, 660), adsr(0.1, 0.4)), 'lp', 2000), 0.3 + i * 0.7, 0.12, i % 2 ? 0.4 : -0.4);
});

// ---------- civilians ----------
def('civilian.scream', 'voice', 1.1, 'Distant civilian scream', (c) => { const f = c.r(380, 600); L.voice(c, 0, { d: 1, f: pts([[0, f], [0.2, f * 1.5], [1, f * 1.1]], true), e: adsr(0.1, 0.5), size: 1.2, vowel: 0.55, rough: 0.1, breath: 0.3, sub: 0, sat: 1.3, jitter: 0.03 }, 1); }, { vol: 0.18, gap: 1.5, verb: 0.4, priority: 2 });
def('civilian.cheer', 'ambient', 3, 'Crowd cheering', (c) => {
  for (let i = 0; i < 14; i++) { const f = c.r(180, 400); L.voice(c, c.r(0, 0.4), { d: c.r(1.2, 2.4), f: pts([[0, f], [0.3, f * 1.4], [1, f * 1.1]]), e: adsr(0.15, 0.5), size: c.r(1, 1.25), vowel: c.r(0.4, 0.8), rough: 0.1, breath: 0.6, sub: 0, sat: 1.2 }, 0.3); }
  L.crackles(c, 0, 3, 300, 1500, adsr(0.1, 0.5), 0.5, 0, 0.004);
}, { vol: 0.4, variants: 1 });
