import { def } from '../def';
import { Canvas, lin } from '../dsp';
import * as L from '../layers';
import { perc, swell, sweep, pts, rise, adsr, env, drive, am, lfo, norm } from '../layers';
import { bigBoom, thunderCrack } from './powers';

const P = (k = 5) => perc(0.01, k);

// ---------- explosions ----------
function explosion(c: Canvas, s: number, d: number) {
  L.click(c, 0, 2500, 0.06, 0.9);
  c.add(drive(norm(c.nz(0.25 * s + 0.1, 'lp', sweep(9000, 800), perc(0.005, 5))), 3), 0, 0.8);
  L.thump(c, 0, 150 / Math.sqrt(s), 45 / Math.sqrt(s), Math.min(d, 0.5 + s * 0.9), 1, 3);
  L.body(c, 0, 5000, 100, d * 0.7, 1, 4.5);
  L.fireRoar(c, 0.02, d * 0.8, sweep(2500, 150, 0.5), perc(0.02, 4), 0.6);
  L.rumble(c, 0.05, d - 0.05, sweep(500, 60), perc(0.04, 3.5), 0.5 + 0.3 * s, 7);
  for (let i = 0; i < Math.floor(s * 3); i++) L.body(c, c.r(0.08, 0.5 * s), 2000, 150, 0.5, c.r(0.2, 0.45));
  L.debris(c, 0.15, d * 0.75, Math.floor(10 + 25 * s), 0.22);
  L.crackles(c, 0.1, d * 0.8, lin(300, 10), 2000, P(3), 0.2);
}
def('explosion.small', 'explosion', 1.3, 'Small blast (grenade, barrel pop)', (c) => explosion(c, 0.5, 1.3), { vol: 0.7, ref: 15, range: 350, duck: 0.15, variants: 3 });
def('explosion.medium', 'explosion', 2.4, 'Medium explosion (car blowing up)', (c) => explosion(c, 1, 2.4));
def('explosion.large', 'explosion', 3.8, 'Large explosion', (c) => explosion(c, 1.6, 3.8), { vol: 0.95, ref: 40, range: 1000, duck: 0.5, priority: 9 });
def('explosion.huge', 'explosion', 6, 'Colossal, block-levelling explosion', (c) => { explosion(c, 2.4, 6); L.thump(c, 0.05, 80, 22, 4, 1, 3); L.rumble(c, 0.5, 5.4, sweep(250, 50), perc(0.1, 3), 0.8, 4); }, { vol: 1, ref: 70, range: 2500, duck: 0.7, priority: 10, variants: 1, max: 2 });
def('explosion.distant', 'explosion', 4, 'Far-off muffled boom', (c) => { L.thump(c, 0, 80, 30, 1.5, 1); L.rumble(c, 0, 4, sweep(300, 60), perc(0.05, 3.5), 1, 5); }, { vol: 0.5, duck: 0, ref: 100, range: 4000, priority: 3 });
def('explosion.debris', 'explosion', 3, 'Explosion showering metal and concrete', (c) => { explosion(c, 1.1, 3); L.debris(c, 0.2, 2.5, 60, 0.4); for (let i = 0; i < 6; i++) L.metal(c, c.r(0.3, 2), c.r(300, 1200), 0.3, 0.15); });

// ---------- generic impacts ----------
def('impact.light', 'impact', 0.3, 'Light hit', (c) => { L.thump(c, 0, 180, 80, 0.15, 0.8); L.body(c, 0, 4000, 600, 0.12, 0.8); L.click(c, 0, 2500, 0.02, 0.5); }, { vol: 0.45 });
def('impact.medium', 'impact', 0.6, 'Solid hit', (c) => { L.thump(c, 0, 160, 50, 0.35, 1, 2.5); L.body(c, 0, 4500, 250, 0.3, 0.9); L.click(c, 0, 2000, 0.03, 0.7); });
def('impact.heavy', 'impact', 1.3, 'Heavy, crunching hit', (c) => { L.thump(c, 0, 150, 35, 0.8, 1, 3); L.body(c, 0, 6000, 150, 0.7, 1, 4.5); L.click(c, 0, 1800, 0.05, 0.9); L.debris(c, 0.05, 1, 18, 0.3); }, { vol: 0.8, ref: 18, range: 350, duck: 0.2, priority: 7, fin: { sat: 2 } });
def('impact.huge', 'explosion', 3, 'Massive cinematic impact', (c) => { bigBoom(c, 0, 0.9); L.debris(c, 0.1, 2.4, 50, 0.3); }, { vol: 0.95, ref: 40, range: 1000, duck: 0.5 });
def('impact.shockwave', 'explosion', 2, 'Expanding shockwave', (c) => { L.thump(c, 0, 120, 28, 1.4, 1, 3); L.whoosh(c, 0, 1.8, 3000, 1200, 100, 0.9, 0.08, 0.8); L.rumble(c, 0, 1.9, sweep(400, 60), P(3.5), 0.7); });

// surface impacts
def('impact.concrete', 'impact', 0.7, 'Hit on concrete', (c) => { L.thump(c, 0, 140, 55, 0.25, 0.9); L.body(c, 0, 5000, 400, 0.2, 1); L.crackles(c, 0, 0.3, 1500, 2000, P(5), 0.6, 0, 0.003); L.debris(c, 0.03, 0.6, 12, 0.35); });
def('impact.metal', 'impact', 0.9, 'Hit on metal / car body', (c) => { L.thump(c, 0, 150, 60, 0.25, 0.8); L.metal(c, 0, c.r(180, 320), 0.8, 0.8); L.body(c, 0, 6000, 800, 0.15, 0.8); L.metal(c, 0.01, c.r(700, 1100), 0.4, 0.3); });
def('impact.wood', 'impact', 0.5, 'Hit on wood', (c) => { L.wood(c, 0, c.r(140, 220), 1); L.wood(c, 0.02, c.r(300, 450), 0.5); L.thump(c, 0, 150, 70, 0.15, 0.6); L.crackles(c, 0, 0.2, 600, 1500, P(5), 0.4, 0, 0.004); });
def('impact.glass', 'impact', 0.6, 'Hit on glass (crack)', (c) => { L.click(c, 0, 4000, 0.03, 1); L.glass(c, 0, c.r(1800, 2600), 0.4, 0.6); L.shards(c, 0, 0.3, 8, 0.4); L.thump(c, 0, 200, 90, 0.1, 0.4); });
def('impact.dirt', 'impact', 0.5, 'Hit on dirt or grass', (c) => { L.thump(c, 0, 110, 45, 0.25, 1); L.body(c, 0, 1200, 150, 0.3, 0.9); L.crackles(c, 0.02, 0.4, 800, 1200, P(5), 0.3, 0, 0.004); });
def('impact.flesh', 'impact', 0.35, 'Hit on a body', (c) => { L.thump(c, 0, 130, 55, 0.2, 1, 2); L.body(c, 0, 2000, 300, 0.15, 0.9); c.add(c.nz(0.08, 'bp', 1100, P(5), 1.5), 0, 0.5); });
def('impact.water', 'impact', 1.2, 'Splash into water', (c) => splash(c, 1));

function splash(c: Canvas, s: number) {
  L.thump(c, 0, 120, 50, 0.25, 0.6 * s);
  c.add(c.nz(1.1, 'bp', sweep(3000, 700), perc(0.03, 4), 0.7), 0, 1);
  c.add(env(am(c.f(c.noise(1), 'bp', 1500, 1), c.wander(1, 40), 0.8), perc(0.1, 4)), 0.05, 0.6);
  for (let i = 0; i < 18; i++) { const f = c.r(500, 1800); c.add(c.tone(0.04, 'sine', sweep(f, f * 1.8), swell(0.3)), c.r(0.05, 0.9), c.r(0.1, 0.3)); }
}

// ---------- destruction ----------
function collapse(c: Canvas, d: number, s: number) {
  L.thump(c, 0, 100, 30, 1.2, 0.9, 3);
  L.crackles(c, 0, d * 0.3, lin(200, 1500), 1200, rise(1, 0.3), 0.5, 0, 0.006);
  L.rumble(c, 0, d, pts([[0, 500], [0.3, 300], [1, 70]], true), pts([[0, 0.3], [0.25, 1], [0.6, 0.7], [1, 0]]), 1, 5);
  L.rumble(c, d * 0.1, d * 0.85, 700, pts([[0, 0], [0.3, 1], [1, 0]]), 0.45, 12);
  const n = Math.floor(4 + 8 * s);
  for (let i = 0; i < n; i++) {
    const t = (d * 0.65 * (i + c.r())) / n;
    L.thump(c, t, c.r(80, 130), 35, 0.7, c.r(0.4, 0.8), 2.5);
    L.body(c, t, 3000, 150, 0.8, c.r(0.3, 0.6), 4);
  }
  L.crackles(c, 0, d, (u) => 1200 * (1 - u), 1500, adsr(0.1, 0.6), 0.35, 0, 0.005);
  L.debris(c, d * 0.15, d * 0.8, Math.floor(50 * s + 20), 0.35, 300, 3500);
  for (let i = 0; i < 3 * s; i++) L.shards(c, c.r(0.1, d * 0.6), 0.5, 10, 0.12);
  // groaning steel
  c.add(env(c.f(c.osc(d * 0.4, 'saw', sweep(90, 60), { jitter: 0.08 }), 'bp', 500, 5), swell(0.4)), d * 0.05, 0.15);
}
def('destruction.collapse', 'destruction', 6, 'Whole building collapsing', (c) => collapse(c, 6, 1.5), { vol: 1, ref: 50, range: 1500, priority: 9, duck: 0.55, max: 2, gap: 0.5, verb: 0.35 });
def('destruction.collapse.small', 'destruction', 3, 'Partial collapse (floor, wall section, kiosk)', (c) => collapse(c, 3, 0.6), { vol: 0.8, ref: 25, range: 600, priority: 8, duck: 0.3 });
def('destruction.crumble', 'destruction', 1.8, 'Wall section breaking apart', (c) => { L.thump(c, 0, 120, 40, 0.5, 1, 2.5); L.body(c, 0, 4000, 200, 0.6, 0.9); L.crackles(c, 0, 1.2, lin(1500, 50), 1300, P(3), 0.6, 0, 0.005); L.debris(c, 0.05, 1.6, 40, 0.5, 300, 3000); L.rumble(c, 0, 1.7, 250, P(4), 0.6); });
def('destruction.debris', 'destruction', 1.5, 'Falling rubble and debris', (c) => { L.debris(c, 0, 1.4, 45, 0.8, 300, 3500); L.crackles(c, 0, 1.3, lin(800, 30), 1500, P(3), 0.4, 0, 0.004); L.thump(c, 0, 120, 50, 0.2, 0.5); }, { vol: 0.5, variants: 3 });
def('destruction.debris.light', 'destruction', 0.7, 'Trickle of small debris', (c) => L.debris(c, 0, 0.65, 14, 0.8, 600, 4000), { vol: 0.35, variants: 3, priority: 3 });
def('destruction.crack', 'destruction', 0.6, 'Concrete cracking', (c) => { for (let i = 0; i < 7; i++) L.click(c, i * c.r(0.01, 0.05), c.r(800, 3000), 0.03, c.r(0.5, 1)); L.thump(c, 0, 130, 60, 0.2, 0.6); L.crackles(c, 0, 0.5, 800, 2000, P(4), 0.5, 0, 0.003); }, { vol: 0.5 });
def('destruction.glass', 'destruction', 1.6, 'Window shattering', (c) => {
  c.add(drive(norm(c.nz(0.3, 'hp', 2500, perc(0.005, 5))), 2), 0, 0.9); L.click(c, 0, 1500, 0.04, 0.7);
  L.shards(c, 0, 0.5, 40, 0.6, 2500, 8000, 0.2); L.shards(c, 0.3, 1.1, 35, 0.3, 3000, 9000, 0.12);
  L.crackles(c, 0, 1.2, lin(3000, 50), 6000, P(4), 0.4, 0, 0.001);
}, { vol: 0.55, variants: 3 });
def('destruction.glass.large', 'destruction', 3, 'Curtain wall of glass cascading down', (c) => {
  c.add(c.nz(0.5, 'hp', 2000, P(4)), 0, 0.8);
  for (let i = 0; i < 6; i++) { L.shards(c, i * 0.3 + c.r(0, 0.1), 1, 30, 0.6 - i * 0.07, 2000, 8000, 0.2); c.add(c.nz(0.4, 'hp', 3000, P(5)), i * 0.3, 0.4); }
  L.crackles(c, 0, 2.8, lin(3000, 100), 6000, perc(0.05, 3), 0.4, 0, 0.001);
}, { vol: 0.65, ref: 25 });
def('destruction.metal', 'destruction', 1.4, 'Metal crumpling and tearing', (c) => {
  L.thump(c, 0, 140, 45, 0.4, 0.9, 2.5);
  for (let i = 0; i < 9; i++) { const t = Math.pow(c.r(), 1.5) * 0.7; L.metal(c, t, c.r(120, 700), c.r(0.2, 0.6), c.r(0.3, 0.8)); L.body(c, t, 5000, 600, 0.1, 0.5); }
  L.crackles(c, 0, 0.8, 1000, 2500, P(4), 0.5, 0, 0.004);
});
def('destruction.wood', 'destruction', 1.1, 'Wood splintering', (c) => {
  L.thump(c, 0, 150, 60, 0.2, 0.7);
  for (let i = 0; i < 14; i++) { const t = Math.pow(c.r(), 2) * 0.8; L.wood(c, t, c.r(150, 700), c.r(0.3, 1) * (1 - t)); }
  L.crackles(c, 0, 0.6, 1500, 1800, P(4), 0.7, 0, 0.004);
});
def('destruction.tree', 'destruction', 2.4, 'Tree cracking and crashing down', (c) => {
  for (let i = 0; i < 10; i++) L.click(c, i * 0.05 + c.r(0, 0.03), c.r(600, 2000), 0.04, 1 - i * 0.05);
  c.add(env(c.f(c.osc(0.9, 'saw', sweep(60, 110), { jitter: 0.2 }), 'bp', 700, 4), swell(0.5)), 0.2, 0.3);
  c.add(env(am(c.f(c.noise(1.4), 'bp', 3500, 0.7), c.wander(1.4, 25), 0.8), swell(0.3)), 0.9, 0.6);
  L.thump(c, 1.2, 100, 40, 0.6, 1); L.wood(c, 1.2, 120, 0.8);
});
def('destruction.vehicle', 'explosion', 3.2, 'Vehicle destroyed in a fireball', (c) => {
  explosion(c, 1.2, 3.2);
  for (let i = 0; i < 8; i++) L.metal(c, c.r(0, 1.5), c.r(150, 900), 0.5, 0.3);
  L.shards(c, 0.05, 1.2, 25, 0.25);
});
def('destruction.prop', 'destruction', 0.8, 'Street prop smashed', (c) => { L.thump(c, 0, 160, 60, 0.2, 0.8); L.metal(c, 0, c.r(300, 600), 0.4, 0.5); L.body(c, 0, 5000, 500, 0.2, 0.8); L.debris(c, 0.05, 0.7, 15, 0.5); }, { vol: 0.5, variants: 3 });
def('destruction.ground', 'destruction', 1.8, 'Street cratering', (c) => { L.thump(c, 0, 110, 30, 1, 1, 3); L.body(c, 0, 3000, 100, 0.8, 0.9); L.crackles(c, 0, 0.8, 1500, 1000, P(4), 0.6, 0, 0.006); L.debris(c, 0.2, 1.5, 35, 0.4); }, { vol: 0.75 });

// ---------- melee ----------
function punch(c: Canvas, w: number) {
  const k = c.r(0.9, 1.12);
  L.thump(c, 0, 170 * k / Math.sqrt(w), 60 / Math.sqrt(w), 0.16 + 0.12 * w, 1, 2.5);
  c.add(drive(norm(c.nz(0.07, 'bp', 1800 * k, perc(0.02, 5), 0.7)), 3), 0, 1); // skin slap
  c.add(c.nz(0.1, 'bp', 450 * k, perc(0.02, 5), 1.2), 0, 0.7);
  L.body(c, 0.003, 2500, 300, 0.1 + 0.08 * w, 0.8, 6);
  c.add(c.nz(0.12, 'bp', 600, P(5), 1.2, 'pink'), 0.01, 0.3); // cloth
}
def('melee.punch', 'melee', 0.35, 'Punch connecting', (c) => punch(c, 0.6));
def('melee.punch.heavy', 'melee', 0.7, 'Heavy punch / haymaker', (c) => { punch(c, 1.6); L.thump(c, 0, 120, 38, 0.5, 0.9, 3); L.crackles(c, 0, 0.1, 2000, 1500, P(5), 0.4, 0, 0.003); }, { vol: 0.8 });
def('melee.kick', 'melee', 0.45, 'Kick connecting', (c) => { L.whoosh(c, 0, 0.1, 400, 1200, 800, 0.3, 0.8); L.thump(c, 0.06, c.r(120, 140), 48, 0.3, 1, 2.5); L.body(c, 0.06, 2200, 200, 0.22, 1, 5); c.add(c.nz(0.06, 'bp', 1200, P(6), 1), 0.06, 0.6); });
def('melee.kick.heavy', 'melee', 0.8, 'Heavy kick', (c) => { L.whoosh(c, 0, 0.12, 300, 1200, 800, 0.3, 0.8); L.thump(c, 0.08, 130, 36, 0.6, 1, 3); L.body(c, 0.08, 3000, 150, 0.4, 1); L.click(c, 0.08, 1500, 0.05, 0.8); }, { vol: 0.8 });
def('melee.finisher', 'melee', 1.2, 'Combo finisher with cinematic weight', (c) => { punch(c, 2); L.thump(c, 0, 130, 32, 0.9, 1, 3); L.crackles(c, 0, 0.15, 3000, 2000, P(4), 0.5, 0, 0.003); L.whoosh(c, 0.02, 0.9, 2500, 1200, 200, 0.4, 0.1); }, { vol: 0.85, duck: 0.2, verb: 0.2, variants: 2 });
def('melee.swing', 'whoosh', 0.25, 'Fist swing whoosh', (c) => L.whoosh(c, 0, 0.22, 300, c.r(1100, 1600), 400, 1, 0.5, 1.3), { variants: 4 });
def('melee.swing.heavy', 'whoosh', 0.4, 'Heavy swing / kick whoosh', (c) => L.whoosh(c, 0, 0.38, 150, c.r(700, 1000), 200, 1, 0.5, 1.1));
def('melee.block', 'melee', 0.4, 'Blocked hit', (c) => { L.thump(c, 0, 200, 90, 0.15, 0.8); L.metal(c, 0, 400, 0.3, 0.4); L.click(c, 0, 2500, 0.03, 0.8); });
def('melee.grab', 'melee', 0.3, 'Grabbing an object or enemy', (c) => { c.add(c.nz(0.15, 'bp', 1500, swell(0.3), 1, 'pink'), 0, 0.6); L.thump(c, 0.05, 160, 80, 0.12, 0.8); L.click(c, 0.05, 1200, 0.03, 0.5); }, { vol: 0.45 });
def('melee.throw', 'whoosh', 0.5, 'Throwing an object', (c) => { L.whoosh(c, 0, 0.48, 200, 1300, 300, 1, 0.35, 1.1); c.add(c.nz(0.1, 'bp', 2000, P(4)), 0, 0.2); }, { vol: 0.55, priority: 6 });
def('melee.throw.heavy', 'whoosh', 0.9, 'Throwing something heavy', (c) => { L.whoosh(c, 0, 0.85, 100, 700, 150, 1, 0.35, 1); L.thump(c, 0.05, 100, 50, 0.25, 0.5); }, { vol: 0.7, priority: 6 });
def('melee.hitmarker', 'ui', 0.08, 'Subtle hit confirmation tick', (c) => { c.add(c.tone(0.06, 'sine', 1800, P(6)), 0, 0.6); L.click(c, 0, 5000, 0.015, 0.6); }, { vol: 0.15 });
def('melee.crit', 'impact', 0.6, 'Weak-point / critical hit accent', (c) => { L.glass(c, 0, 1568, 0.5, 0.5); L.glass(c, 0.03, 2349, 0.5, 0.4); L.click(c, 0, 5000, 0.03, 0.8); L.thump(c, 0, 200, 60, 0.2, 0.6); }, { vol: 0.35, variants: 1, gap: 0.15 });
def('melee.resist', 'impact', 0.3, 'Resisted hit: dull clank', (c) => { L.metal(c, 0, 300, 0.2, 0.6); c.add(c.nz(0.1, 'lp', 800, P(5)), 0, 0.8); }, { vol: 0.3, variants: 1, gap: 0.15 });

// ---------- whooshes & movement ----------
def('whoosh.small', 'whoosh', 0.3, 'Quick light whoosh', (c) => L.whoosh(c, 0, 0.28, 500, 2500, 700, 1, 0.45, 1.5));
def('whoosh.medium', 'whoosh', 0.55, 'Standard whoosh', (c) => L.whoosh(c, 0, 0.52, 250, 1600, 300, 1, 0.45, 1.2));
def('whoosh.large', 'whoosh', 1.1, 'Big, heavy whoosh', (c) => { L.whoosh(c, 0, 1.05, 100, 900, 120, 1, 0.45, 1); L.rumble(c, 0, 1.05, 200, swell(0.45), 0.6); }, { vol: 0.6, ref: 15, range: 200 });
def('whoosh.flyby', 'whoosh', 1.4, 'Doppler fly-by', (c) => { L.whoosh(c, 0, 1.35, 400, 2200, 200, 1, 0.5, 1.5); c.add(c.f(c.tone(1.35, 'saw', pts([[0, 220], [0.45, 200], [0.58, 120], [1, 100]], true), swell(0.5, 3)), 'lp', 1200), 0, 0.25); }, { vol: 0.55, ref: 20, range: 300 });
def('move.jump', 'move', 0.3, 'Jump effort', (c) => { c.add(c.nz(0.25, 'bp', sweep(500, 1500), swell(0.4), 1, 'pink'), 0, 0.8); L.thump(c, 0, 120, 70, 0.08, 0.4); }, { vol: 0.25 });
def('move.dodge', 'move', 0.45, 'Dodge roll / dash', (c) => { L.whoosh(c, 0, 0.4, 300, 1800, 400, 1, 0.35); c.add(env(am(c.f(c.noise(0.3), 'bp', 2500, 1), c.wander(0.3, 30), 0.8), P(4)), 0, 0.3); });
def('move.land', 'land', 0.35, 'Soft landing', (c) => { L.thump(c, 0, 110, 55, 0.15, 1); L.thump(c, 0.04, 100, 55, 0.12, 0.6); c.add(c.nz(0.15, 'bp', 1200, P(5), 0.8, 'pink'), 0, 0.5); }, { vol: 0.35 });
def('move.land.heavy', 'land', 1, 'Hard landing', (c) => { L.thump(c, 0, 130, 38, 0.6, 1, 3); L.body(c, 0, 3500, 200, 0.4, 0.9); L.debris(c, 0.04, 0.8, 14, 0.3); }, { vol: 0.65, ref: 14 });
def('move.land.hero', 'land', 2.4, 'Superhero landing crater', (c) => { L.thump(c, 0, 160, 28, 1.5, 1, 3.5); L.body(c, 0, 7000, 100, 1.2, 1, 4); L.click(c, 0, 2000, 0.06, 1); L.rumble(c, 0.05, 2.3, sweep(400, 60), P(3.5), 0.7); L.debris(c, 0.1, 2, 45, 0.35); L.crackles(c, 0, 0.5, 2000, 1200, P(4), 0.5, 0, 0.005); }, { vol: 0.9, ref: 25, range: 500, duck: 0.4, priority: 9, verb: 0.3 });

// ---------- footsteps ----------
function step(c: Canvas, f: number, grit: number, tone = 0) {
  const k = c.r(0.85, 1.15);
  L.thump(c, 0, 120 * k, 70, 0.07, 0.7, 1.2);
  c.add(c.nz(0.06, 'bp', f * k, perc(0.05, 6), 1.2), 0.002, 0.8);
  c.add(c.nz(0.08, 'bp', f * 1.4 * k, perc(0.1, 5), 1), c.r(0.05, 0.08), 0.4);
  if (grit) L.crackles(c, 0, 0.14, 900, f * 2, P(4), grit, 0, 0.002);
  if (tone) c.add(c.modal(0.15, [[tone * k, 1, 0.12], [tone * 2.4 * k, 0.5, 0.08]]), 0, 0.5);
}
def('step.concrete', 'step', 0.2, 'Footstep on pavement', (c) => step(c, 1400, 0.25));
def('step.grass', 'step', 0.25, 'Footstep on grass', (c) => { L.thump(c, 0, 100, 60, 0.06, 0.4); c.add(env(am(c.f(c.noise(0.22), 'bp', 3000, 0.8), c.wander(0.22, 60), 0.8), perc(0.15, 4)), 0, 0.8); });
def('step.dirt', 'step', 0.22, 'Footstep on dirt / gravel', (c) => step(c, 800, 0.9));
def('step.metal', 'step', 0.25, 'Footstep on metal', (c) => step(c, 2000, 0.1, 320));
def('step.wood', 'step', 0.22, 'Footstep on wood', (c) => step(c, 700, 0, 160));
def('step.water', 'step', 0.35, 'Footstep in water', (c) => { c.add(env(am(c.f(c.noise(0.3), 'bp', 1800, 1), c.wander(0.3, 50), 0.8), perc(0.1, 4)), 0, 1); for (let i = 0; i < 4; i++) { const f = c.r(600, 1400); c.add(c.tone(0.03, 'sine', sweep(f, f * 1.6), swell(0.3)), c.r(0, 0.2), 0.3); } });
def('step.giant', 'land', 1.4, 'Giant / kaiju footstep', (c) => { L.thump(c, 0, 80, 28, 1, 1, 3); L.body(c, 0, 1200, 80, 0.7, 0.8); L.debris(c, 0.05, 1, 14, 0.2, 300, 2000); }, { vol: 0.8, ref: 35, range: 600, variants: 3, max: 3 });

// ---------- player ----------
def('player.hurt', 'melee', 0.45, 'Player takes damage', (c) => { L.thump(c, 0, 120, 45, 0.3, 1, 3); L.body(c, 0, 1500, 200, 0.2, 0.8); L.voice(c, 0.02, { d: 0.2, f: sweep(150, 110), e: perc(0.1, 4), vowel: 0.4, rough: 0.2, breath: 0.5, sub: 0.1, sat: 1.5 }, 0.35); }, { vol: 0.55, gap: 0.2, priority: 8 });
def('player.heartbeat', 'ui', 0.8, 'Low-health heartbeat', (c) => { L.thump(c, 0, 70, 40, 0.2, 1); L.thump(c, 0.25, 65, 38, 0.25, 0.7); }, { vol: 0.5 });
def('player.heal', 'cast', 1.2, 'Healing shimmer', (c) => { [72, 76, 79, 84].forEach((m, i) => L.bell(c, i * 0.07, m, 0.8, 0.4)); c.add(c.nz(1, 'bp', sweep(1000, 5000), swell(0.4), 2), 0, 0.2); }, { variants: 1, vol: 0.4 });
def('player.buff', 'cast', 1.2, 'Power-up buff', (c) => { L.synth(c, 0, 1.1, sweep(110, 440, 0.6), sweep(400, 5000), swell(0.4, 1.5), 0.6); L.suck(c, 0, 0.45, 300, 4000, 0.5); L.thump(c, 0.45, 150, 50, 0.4, 0.7); L.bell(c, 0.45, 81, 0.7, 0.3); }, { variants: 1 });
def('player.shield', 'cast', 1, 'Shield activating', (c) => { L.fm(c, 0, 0.9, sweep(200, 600, 0.4), 2, lin(3, 0.5), perc(0.08, 3), 0.6); L.bell(c, 0.1, 79, 0.8, 0.4); L.thump(c, 0, 120, 60, 0.3, 0.5); }, { variants: 1 });
def('player.transform', 'ultimate', 3.5, 'Hero transformation', (c) => { L.suck(c, 0, 1, 150, 5000, 0.7); L.synth(c, 0, 1, sweep(55, 440), sweep(200, 6000), rise(2), 0.5); L.thump(c, 1, 150, 30, 1.5, 1, 3); L.body(c, 1, 6000, 200, 1, 0.6); [50, 57, 62, 66, 69].forEach((m) => L.brass(c, 1, m, 2.2, 0.25, c.r(-0.6, 0.6))); L.shimmer(c, 1, 1.5, [86, 90, 93, 98], 14, 0.15); }, { vol: 0.8 });

// ---------- generic power helpers ----------
def('power.charge', 'charge', 1.6, 'Generic charge-up riser', (c) => { L.synth(c, 0, 1.6, sweep(80, 640), sweep(300, 6000), rise(2, 0.08), 0.7); L.suck(c, 0, 1.6, 200, 5000, 0.7); c.add(lfo(c.tone(1.6, 'sine', sweep(400, 1600), rise(2, 0.08)), c.sr, lin(6, 30), 0.6), 0, 0.3); });
def('power.beam', 'loop', 3, 'Generic energy beam loop', (c) => { c.add(lfo(c.f(L.supersaw(c, 3, 110, 5, 0.015), 'lp', 2500, 2), c.sr, 30, 0.3), 0, 1); c.add(c.tone(3, 'sine', 220, 1, { fmRatio: 2.005, fmIndex: 2.5 }), 0, 0.5); c.add(am(c.f(c.noise(3), 'bp', 4000, 1), c.wander(3, 20), 0.6), 0, 0.2); c.add(c.osc(3, 'sine', 55), 0, 0.6); });
def('power.riser', 'charge', 3, 'Long cinematic riser', (c) => { L.suck(c, 0, 3, 100, 8000, 0.8); L.synth(c, 0, 3, sweep(55, 880), sweep(200, 8000), rise(2.5, 0.03), 0.6); }, { vol: 0.6 });
def('power.teleport', 'move', 0.7, 'Generic teleport blink', (c) => { c.add(c.tone(0.2, 'sine', sweep(300, 3000), rise(1.5)), 0, 0.6); L.fm(c, 0.2, 0.45, sweep(2500, 400), 2, lin(3, 0), P(4), 0.6); L.whoosh(c, 0, 0.6, 1000, 5000, 800, 0.6, 0.35); }, { vol: 0.5 });
def('power.projectile', 'whoosh', 0.6, 'Generic projectile launch', (c) => { L.whoosh(c, 0, 0.55, 600, 2500, 500, 1, 0.2); L.thump(c, 0, 160, 70, 0.12, 0.5); });

// ---------- weather ----------
def('weather.thunder', 'explosion', 5, 'Close thunder crack and roll', (c) => thunderCrack(c, 0, 1.4), { ref: 80, range: 4000, vol: 0.9, duck: 0.4 });
def('weather.thunder.distant', 'ambient', 5, 'Distant rolling thunder', (c) => { L.rumble(c, 0, 5, sweep(350, 70), pts([[0, 0], [0.1, 1], [0.3, 0.5], [0.45, 0.8], [1, 0]]), 1, 4); L.rumble(c, 0.5, 4, 200, perc(0.2, 3), 0.6, 7); }, { vol: 0.6, ref: 200, range: 5000 });
