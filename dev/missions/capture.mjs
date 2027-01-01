// Records an edited cut of the origin sequence from the full game (engine + world checked out).
// usage: node dev/missions/capture.mjs <baseUrl> <outDir> [width] [height] [fps] [quality]
// Needs playwright-core resolvable (set PLAYWRIGHT=/path/to/playwright-core/index.mjs) and Chrome (CHROME=...).
// STILLS=1 saves one frame per segment; ONLY=beat,beat (or segment indices) limits the segments.
// Writes numbered frames plus cut.json (segment starts and the sounds the sequence asked for).
// Encode with: ffmpeg -framerate 24 -i <outDir>/%05d.jpg -pix_fmt yuv420p out.mp4
import fs from 'fs';
const { chromium } = await import(process.env.PLAYWRIGHT ?? 'playwright-core');
const [url = 'http://localhost:5173/', out = '/tmp/frames', W = '1280', H = '720', FPS = '24', Q = 'medium'] = process.argv.slice(2);
const fps = +FPS, dt = 1 / fps;
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/bin/google-chrome-stable', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-dev-shm-usage', '--mute-audio'] });
const p = await b.newPage({ viewport: { width: +W, height: +H } });
p.setDefaultTimeout(300000);
p.on('pageerror', (e) => console.log('pageerror', e.message));
await p.goto(`${url}?manual&nolock&fixedres&freeze&intro&ownui&mute=1&quality=${Q}${process.env.EXTRA ?? ''}`);
await p.waitForFunction(() => window.__game);
await p.evaluate(() => __game.step(2, 0.05, false));
await p.waitForFunction(() => __game.ctx.missions.origin);
await p.addStyleTag({ content: '.gt{display:none!important} .mx-root *{transition:none!important} .mx-skip{display:none!important}' });
await p.evaluate(() => {
  const g = __game, c = g.ctx, s = c.missions.origin;
  c.world.settle?.(c.missions.site.coreWorld);
  window.cues = []; window.rec = -1;
  c.audio.play = (name, o = {}) => { if (window.rec >= 0 && !o.loop) window.cues.push({ t: window.rec, s: name, o: { volume: (o.volume ?? 1) * (o.at ? 0.7 : 1), pitch: o.pitch } }); return null; };
  window.pilot = () => {
    const t = s.beat === 'walk' ? s.meet : s.beat === 'rescue' ? s.techAt : null, pl = c.player.position;
    if (!t) { g.input.release('forward'); g.input.release('interact'); return; }
    const d = Math.hypot(t.x - pl.x, t.z - pl.z);
    c.cam.yaw = Math.atan2(-(t.x - pl.x), -(t.z - pl.z)); c.cam.pitch = -0.08;
    if (d > 2.2) g.input.press('forward'); else { g.input.release('forward'); g.input.press('interact'); }
  };
});
await p.waitForTimeout(3000);
// [beat, start at (s), record for (s)]
const cut = [['establish', 0.8, 4.6], ['walk', 1.5, 2.6], ['countdown', 0.4, 3.2], ['countdown', 6.5, 3.8], ['failure', 1.3, 4.2], ['rescue', 0, 3.2], ['brink', 1.2, 3.1], ['blast', 0, 7.5], ['wake', 2, 6.1], ['rise', 0.5, 6.5]];
const only = process.env.ONLY?.split(',');
const segs = [];
let n = 0, cur = '';
for (const [k, [beat, from, len]] of cut.entries()) {
  const on = !only || only.includes(beat) || only.includes(String(k));
  if (!on) { cur = beat; continue; }
  await p.evaluate(([beat, from, fresh, t]) => {
    const s = __game.ctx.missions.origin; if (!s) return;
    window.rec = -1;
    if (fresh) { s.ui.hush(); if (beat === 'brink') s.helped = true; }
    // only the target beat's own opening sounds belong in the cut
    const names = s.beats.map((b) => b.name), prev = names[names.indexOf(beat) - 1];
    if (fresh && prev && names.indexOf(s.beat) < names.indexOf(prev)) s.goto(prev);
    window.rec = from < 0.5 ? t : -1;
    if (fresh && s.beat !== beat) s.goto(beat);
    for (let i = 0; i < 400 && s.beat === beat && s.t < from - 1e-3; i++) { pilot(); __game.step(1, 0.05, false); }
    window.rec = t;
  }, [beat, from, beat !== cur, n / fps]);
  cur = beat;
  segs.push({ beat, from, t: n / fps });
  for (let i = 0; i < (process.env.STILLS ? 1 : Math.round(len * fps)); i++) {
    const now = await p.evaluate(([dt, t]) => { window.rec = t; pilot(); __game.step(1, dt, true); return __game.ctx.missions.origin?.beat ?? 'end'; }, [dt, n / fps]);
    if (now !== beat && i > 0) break;
    await p.screenshot({ path: `${out}/${String(n++).padStart(5, '0')}.jpg`, type: 'jpeg', quality: 92 });
  }
  console.log(beat, n);
}
fs.writeFileSync(`${out}/cut.json`, JSON.stringify({ fps, dur: n / fps, segs, cues: await p.evaluate(() => window.cues) }));
await b.close();
