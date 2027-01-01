import { def } from '../def';
import { Canvas, mtof, pluck } from '../dsp';
import * as L from '../layers';
import { perc, swell, sweep, rise, adsr, env } from '../layers';

const tick = (c: Canvas, t: number, f: number, d = 0.06, g = 0.6) => { c.add(c.tone(d, 'sine', f, perc(0.03, 6)), t, g); c.add(c.tone(d * 0.5, 'sine', f * 2, perc(0.03, 7)), t, g * 0.25); };
const soft = (c: Canvas, t: number, m: number, d: number, g = 0.5, pan = 0) => c.add(c.tone(d, 'sine', mtof(m), perc(0.02, 5), { fmRatio: 2, fmIndex: (u) => 1.2 * (1 - u) }), t, g, pan);

def('ui.click', 'ui', 0.1, 'Button click', (c) => { tick(c, 0, 1300, 0.07); L.click(c, 0, 4000, 0.01, 0.3); c.add(c.tone(0.05, 'sine', sweep(300, 150), perc(0.05, 6)), 0, 0.5); });
def('ui.hover', 'ui', 0.06, 'Hover tick', (c) => tick(c, 0, 2200, 0.05), { vol: 0.1, gap: 0.05 });
def('ui.confirm', 'ui', 0.5, 'Confirm', (c) => { soft(c, 0, 74, 0.3); soft(c, 0.07, 81, 0.4); });
def('ui.back', 'ui', 0.35, 'Back / cancel', (c) => { soft(c, 0, 79, 0.2); soft(c, 0.06, 72, 0.28); }, { vol: 0.28 });
def('ui.open', 'ui', 0.45, 'Panel opening', (c) => { L.whoosh(c, 0, 0.35, 500, 3000, 2000, 0.5, 0.5); soft(c, 0.08, 74, 0.3, 0.4); soft(c, 0.12, 81, 0.3, 0.3); }, { vol: 0.3 });
def('ui.close', 'ui', 0.4, 'Panel closing', (c) => { L.whoosh(c, 0, 0.3, 2500, 1500, 400, 0.5, 0.3); soft(c, 0.03, 74, 0.3, 0.4); }, { vol: 0.28 });
def('ui.tab', 'ui', 0.15, 'Tab switch', (c) => { tick(c, 0, 900, 0.08); c.add(c.nz(0.1, 'bp', 3000, swell(0.3)), 0, 0.3); }, { vol: 0.25 });
def('ui.error', 'ui', 0.35, 'Denied / not enough energy', (c) => { for (const t of [0, 0.12]) c.add(c.f(c.tone(0.11, 'square', 140, adsr(0.05, 0.3)), 'lp', 1200), t, 0.6); }, { vol: 0.25, gap: 0.25 });
def('ui.drag', 'ui', 0.15, 'Pick up a draggable', (c) => c.add(c.tone(0.12, 'sine', sweep(500, 900), perc(0.1, 5)), 0, 1), { vol: 0.25 });
def('ui.drop', 'ui', 0.25, 'Drop into a slot / equip', (c) => { c.add(c.tone(0.12, 'sine', sweep(700, 300), perc(0.05, 5)), 0, 0.8); L.click(c, 0, 3000, 0.02, 0.5); tick(c, 0.03, 1760, 0.15, 0.3); }, { vol: 0.3 });
def('ui.ready', 'ui', 0.4, 'Cooldown ready', (c) => { soft(c, 0, 86, 0.35, 0.5); soft(c, 0.04, 93, 0.3, 0.25); }, { vol: 0.15, gap: 0.2 });
def('ui.notify', 'ui', 0.8, 'Info notification', (c) => { L.bell(c, 0, 81, 0.6, 0.5); L.bell(c, 0.09, 86, 0.7, 0.4); }, { vol: 0.25, gap: 0.4 });
def('ui.warning', 'ui', 0.9, 'Warning notification', (c) => { for (let i = 0; i < 2; i++) { c.add(c.f(c.tone(0.18, 'saw', 466, adsr(0.05, 0.3)), 'lp', 2500), i * 0.4, 0.5); c.add(c.f(c.tone(0.18, 'saw', 370, adsr(0.05, 0.3)), 'lp', 2500), i * 0.4 + 0.19, 0.5); } }, { vol: 0.28, gap: 1 });
def('ui.reward', 'ui', 1.2, 'Reward notification', (c) => { [74, 78, 81, 86].forEach((m, i) => L.bell(c, i * 0.06, m, 0.9, 0.4)); }, { vol: 0.3, gap: 0.4 });
def('ui.xp', 'ui', 0.4, 'XP gained', (c) => { soft(c, 0, 88, 0.2, 0.4); soft(c, 0.05, 93, 0.3, 0.4); }, { vol: 0.13, gap: 0.15, jitter: 0.03 });
def('ui.talent', 'ui', 1.2, 'Talent point spent', (c) => { L.thump(c, 0, 160, 60, 0.25, 0.6); L.suck(c, 0, 0.12, 1000, 5000, 0.3); [74, 81, 86, 90].forEach((m, i) => L.bell(c, 0.1 + i * 0.04, m, 0.9, 0.35)); L.synth(c, 0.1, 0.8, mtof(62), sweep(4000, 400), perc(0.02, 4), 0.3); }, { vol: 0.4, gap: 0.1 });
def('ui.objective', 'ui', 1, 'Objective updated', (c) => { soft(c, 0, 74, 0.5); soft(c, 0.1, 78, 0.5); soft(c, 0.2, 81, 0.7); }, { vol: 0.28, gap: 0.5 });
def('ui.countdown', 'ui', 0.25, 'Countdown tick', (c) => tick(c, 0, 880, 0.2));
def('ui.map', 'ui', 0.6, 'Map opening', (c) => { c.add(c.nz(0.5, 'bp', sweep(800, 4000), swell(0.4), 2), 0, 0.5); soft(c, 0.1, 69, 0.4, 0.4); soft(c, 0.18, 76, 0.4, 0.4); }, { vol: 0.28 });
def('ui.pause', 'ui', 0.5, 'Game paused', (c) => { L.synth(c, 0, 0.45, sweep(440, 110), sweep(3000, 200), perc(0.05, 4), 0.6); }, { vol: 0.25 });

// ---------- stingers ----------
const chord = (c: Canvas, t: number, ns: number[], d: number, g = 0.25) => ns.forEach((m, i) => L.brass(c, t, m, d, g, (i / Math.max(1, ns.length - 1)) * 1.2 - 0.6));
def('ui.levelup', 'stinger', 3.5, 'Level up fanfare', (c) => {
  L.suck(c, 0, 0.35, 400, 6000, 0.4);
  [62, 66, 69].forEach((m, i) => { L.brass(c, 0.1 + i * 0.09, m + 12, 0.3, 0.25); L.bell(c, 0.1 + i * 0.09, m + 12, 0.8, 0.25); });
  L.thump(c, 0.37, 140, 40, 1, 0.8, 2);
  chord(c, 0.37, [50, 57, 62, 66, 69, 74], 2.4, 0.22);
  L.pad(c, 0.37, [74, 78, 81, 86], 2.8, 0.1, 4000);
  L.shimmer(c, 0.4, 1.6, [86, 90, 93, 98, 102], 18, 0.14);
  c.add(c.nz(2, 'hp', 6000, perc(0.01, 4)), 0.37, 0.12);
});
def('ui.powerup', 'stinger', 4.5, 'New power acquired', (c) => {
  L.suck(c, 0, 1, 150, 6000, 0.6); L.synth(c, 0, 1, sweep(55, 440), sweep(200, 6000), rise(2), 0.4);
  L.thump(c, 1, 150, 30, 1.8, 1, 2.5); L.body(c, 1, 6000, 150, 1.2, 0.6);
  L.braam(c, 1, 3, 36.7 * 2, 0.5);
  chord(c, 1, [50, 57, 62, 65, 69, 76], 3, 0.2);
  L.shimmer(c, 1, 2, [74, 81, 86, 88, 93], 20, 0.14);
});
def('ui.poweroffer', 'stinger', 3, 'Power choice offered: mysterious swell', (c) => { L.pad(c, 0, [50, 57, 64, 65, 69], 2.8, 0.2, 2000); L.shimmer(c, 0.2, 2, [74, 76, 81, 86, 88], 12, 0.15); L.suck(c, 0, 0.8, 300, 3000, 0.3); }, { vol: 0.45 });
def('ui.quest.start', 'stinger', 2.5, 'Challenge / mission started', (c) => {
  L.thump(c, 0, 120, 45, 0.6, 0.8); L.thump(c, 0.25, 120, 45, 0.8, 0.9);
  chord(c, 0, [50, 57], 0.25); chord(c, 0.25, [50, 57, 62, 65], 1.8);
  L.bell(c, 0.25, 74, 1.5, 0.25);
}, { vol: 0.5 });
def('ui.quest.complete', 'stinger', 4, 'Challenge / mission complete', (c) => {
  chord(c, 0, [58, 62, 65], 0.35); chord(c, 0.3, [60, 64, 67], 0.35); L.thump(c, 0, 120, 45, 0.4, 0.6); L.thump(c, 0.3, 120, 45, 0.4, 0.6);
  L.thump(c, 0.6, 140, 38, 1.2, 0.9, 2); chord(c, 0.6, [50, 57, 62, 66, 69, 74, 78], 2.8, 0.22);
  L.shimmer(c, 0.6, 1.8, [86, 90, 93, 98], 16, 0.13); c.add(c.nz(2.5, 'hp', 5000, perc(0.01, 4)), 0.6, 0.15);
});
def('ui.quest.fail', 'stinger', 3, 'Challenge failed', (c) => { chord(c, 0, [53, 57, 60], 0.6, 0.2); chord(c, 0.5, [49, 52, 56, 58], 2.2, 0.2); L.thump(c, 0.5, 90, 35, 1, 0.7); }, { vol: 0.5 });
def('player.death', 'stinger', 4, 'Player death', (c) => { L.thump(c, 0, 120, 25, 2.5, 1, 3); L.synth(c, 0, 3, sweep(220, 40), sweep(3000, 80), perc(0.02, 3), 0.6); L.braam(c, 0, 3.5, 36.7 * 1.5, 0.5); c.add(c.tone(3, 'sine', 2800, perc(0.1, 3)), 0.2, 0.04); });
def('player.respawn', 'stinger', 2.5, 'Player respawn', (c) => { L.suck(c, 0, 0.8, 200, 4000, 0.5); L.pad(c, 0.5, [62, 69, 74, 78], 1.9, 0.2, 3000); L.shimmer(c, 0.7, 1, [86, 90, 93], 8, 0.15); }, { vol: 0.45 });
def('ui.victory', 'stinger', 6, 'Victory fanfare', (c) => {
  const seq: [number, number[], number][] = [[0, [62, 66, 69], 0.4], [0.4, [62, 66, 69], 0.2], [0.6, [67, 71, 74], 0.6], [1.2, [69, 73, 76], 0.6], [1.8, [50, 57, 62, 66, 69, 74, 78], 3.6]];
  for (const [t, ns, d] of seq) { chord(c, t, ns, d + 0.1, 0.22); L.thump(c, t, 120, 45, 0.6, 0.6); }
  L.thump(c, 1.8, 140, 35, 1.5, 1, 2); c.add(c.nz(3, 'hp', 5000, perc(0.01, 3)), 1.8, 0.15); L.shimmer(c, 1.8, 2.5, [86, 90, 93, 98], 20, 0.12);
});
def('ui.discover', 'stinger', 3, 'Landmark / district discovered', (c) => { L.pad(c, 0, [62, 69, 76], 2.8, 0.2, 2500); [74, 81, 88].forEach((m, i) => c.add(env(pluck(c.sr, 1.5, mtof(m), c.rng), perc(0.01, 3)), 0.2 + i * 0.18, 0.3, i * 0.5 - 0.5)); }, { vol: 0.4, duck: 0.3 });
