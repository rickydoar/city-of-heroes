// PW=<dir with node_modules/playwright-core> URL=http://localhost:5173 [ENGINE=1] node capture.mjs stills|video|smoke out_dir "shot@t1,t2" ...
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(process.env.PW ?? '/tmp/pw/');
const { chromium } = require('playwright-core');
const [mode, out, ...args] = process.argv.slice(2);
const W = +(process.env.W ?? 1280), H = +(process.env.H ?? 720), Q = process.env.Q ?? 'medium', fps = +(process.env.FPS ?? 24);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'] });
const page = await browser.newPage({ viewport: { width: W, height: H } });
page.setDefaultTimeout(900000);
const seen = new Set();
page.on('console', (m) => { if (m.type() === 'error') { const s = m.text().slice(0, 1200); if (!seen.has(s) && seen.size < 10 && !/font|OTS/.test(s)) { seen.add(s); console.log('console:', s); } } });
page.on('pageerror', (e) => console.log('pageerror:', e.message));
const base = process.env.URL ?? 'http://localhost:5173';
await page.goto(process.env.ENGINE ? `${base}/?manual&nohud&freeze&nomonsters&nolock&fixedres&level=40&powers=ice&quality=${Q}&scale=${process.env.SCALE ?? 1}&time=${process.env.TIME ?? 17.6}${process.env.SUN ? '&sunbearing=' + process.env.SUN : ''}&ambient=0&stub=audio${process.env.STUB ? ',' + process.env.STUB : ''}` : `${base}/dev/powers-g/index.html?manual=1&clean=1&spawn=0&free=1&time=14&quality=${Q}`);
await page.waitForFunction(() => window.__game);
await page.evaluate(async () => { await import('/dev/powers-g/capture-shots.ts'); await window.__cap.ready(); });
const save = (f, d) => fs.writeFileSync(f, Buffer.from(d.split(',')[1], 'base64'));
if (mode === 'smoke') console.log(await page.evaluate(() => window.__cap.smoke()));
for (const a of args) {
  const [name, times] = a.split('@');
  const dur = await page.evaluate((n) => window.__cap.begin(n), name); const t0 = Date.now();
  if (mode === 'stills') {
    let t = 0;
    for (const tt of times.split(',').map(Number)) {
      save(`${out}/${name}_${tt}.jpg`, await page.evaluate((k) => { for (let i = 0; i < k; i++) window.__cap.frame(1 / 30, false); for (let i = 0; i < 2; i++) window.__cap.frame(1 / 120, true); return window.__cap.frame(1 / 120, true); }, Math.round((tt - t) * 30)));
      t = tt;
    }
  } else {
    fs.mkdirSync(`${out}/${name}`, { recursive: true });
    fs.writeFileSync(`${out}/${name}/title.txt`, await page.evaluate(() => window.__cap.title()));
    for (let i = 0; i < Math.round(Math.min(dur, +(times ?? dur)) * fps); i++) save(`${out}/${name}/${String(i).padStart(4, '0')}.jpg`, await page.evaluate((dt) => window.__cap.frame(dt, true), 1 / fps));
  }
  console.log(name, ((Date.now() - t0) / 1000).toFixed(1) + 's');
}
const errs = (await page.evaluate(() => window.__cap.errors())).filter((e) => !/font/.test(e)); if (errs.length) console.log(errs.slice(0, 5).join('\n'));
await browser.close();
