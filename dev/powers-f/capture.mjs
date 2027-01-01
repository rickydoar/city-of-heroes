// PW=<dir containing node_modules/playwright-core/> URL=http://localhost:5173 node capture.mjs stills out_dir "shot@t,t2" ...   |   node capture.mjs video out_dir shot1 shot2 ...
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.PW ?? '/tmp/pw/');
const { chromium } = require('playwright-core');
const [mode, out, ...args] = process.argv.slice(2);
const W = +(process.env.W ?? 1280), H = +(process.env.H ?? 720);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.setDefaultTimeout(600000);
const seen = new Set();
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') { const s = m.text().slice(0, 1500); if (!seen.has(s) && seen.size < 12) { seen.add(s); console.log('console:', s); } } });
page.on('pageerror', (e) => console.log('pageerror:', e.message));
await page.goto(`${process.env.URL ?? 'http://localhost:5173'}/dev/powers-f/index.html?manual=1&clean=1&spawn=0&free=1&powers=&quality=${process.env.Q ?? 'high'}${process.env.QS ?? ''}`);
await page.waitForFunction(() => window.__game?.ready);
await page.evaluate(async () => { await import('/dev/powers-f/capture-shots.ts'); await window.__cap.ready(); });
const save = (f, d) => fs.writeFileSync(f, Buffer.from(d.split(',')[1], 'base64'));
const resolve = (s) => page.evaluate((s) => { if (window.__cap.shots[s]) return s; const [id, p, m, wide, hold, dur] = s.split(':'); return window.__cap.auto(id, p.split('+'), +(m || 0.8), wide === 'w', +(hold || 1.5), +(dur || 4)); }, s);
let n = +(process.env.START ?? 0);
for (const a of args) {
  const [spec, times] = a.split('@'); const name = await resolve(spec);
  const dur = await page.evaluate((n) => window.__cap.begin(n), name);
  const t0 = Date.now();
  if (mode === 'stills') {
    let t = 0;
    for (const tt of times.split(',').map(Number)) {
      const d = await page.evaluate(([k]) => { for (let i = 0; i < k - 1; i++) window.__cap.frame(1 / 30, false); return window.__cap.frame(1 / 30, true); }, [Math.max(1, Math.round((tt - t) * 30))]);
      t = tt; save(`${out}/${name}_${tt}.jpg`, d);
    }
  } else {
    const fps = 30, total = Math.round(dur * fps);
    const titled = await page.evaluate((n) => !!window.__cap.shots[n].title, name);
    for (let i = 0; i < total; i++) {
      const f = `${out}/${String(n++).padStart(5, '0')}.jpg`;
      if (titled) { await page.evaluate(() => { window.__cap.frame(1 / 30, true, true); }); await page.screenshot({ path: f, type: 'jpeg', quality: 90 }); }
      else save(f, await page.evaluate(() => window.__cap.frame(1 / 30, true)));
    }
  }
  console.log(name, ((Date.now() - t0) / 1000).toFixed(1) + 's');
  const errs = await page.evaluate(() => window.__cap.errors()); if (errs.length) console.log(errs.slice(0, 3).join('\n'));
}
await browser.close();
