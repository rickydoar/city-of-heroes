// Usage: node dev/powers-c/capture.mjs <mode> ... (needs puppeteer-core; set PUPPETEER to its path)
// shots <outdir> scene@t+t,scene@t   |  video <outdir> fps scene[@dur[@skip]],scene  |  suite [filter]
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire(import.meta.url);
const puppeteer = require(process.env.PUPPETEER ?? 'puppeteer-core');
const [mode, ...args] = process.argv.slice(2);
const base = process.env.URL ?? 'http://localhost:5173/dev/powers-c/';
const q = process.env.Q ?? (mode === 'suite' ? 'low' : 'high'), w = process.env.W ?? 1280, h = process.env.H ?? 720;
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', headless: 'new', protocolTimeout: 3600000,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', `--window-size=${w},${h}`] });
const page = await browser.newPage();
await page.setViewport({ width: +w, height: +h });
const logs = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warn' || m.type() === 'warning') { const t = m.text(); if (!logs.includes(t)) { logs.push(t); console.log('[page]', t.slice(0, 1500)); } } });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(`${base}?capture&q=${q}&w=${w}&h=${h}${process.env.FAST ? '&fast' : ''}`, { waitUntil: 'networkidle0', timeout: 120000 });
await page.waitForFunction('window.__game', { timeout: 60000 });
await new Promise((r) => setTimeout(r, 500));
const save = (f, d) => fs.writeFileSync(f, Buffer.from(d.split(',')[1], 'base64'));
if (mode === 'shots') {
  const [out, list] = args; fs.mkdirSync(out, { recursive: true });
  for (const it of list.split(',')) {
    const [name, ts] = it.split('@'); await page.evaluate((n) => __game.scene(n), name); let cur = 0;
    for (const t of ts.split('+').map(Number)) {
      await page.evaluate((d) => { for (let i = 0; i < Math.round(d * 30); i++) __game.advance(1 / 30); }, t - cur); cur = t;
      const t0 = Date.now(); save(`${out}/${name}_${t}.png`, await page.evaluate(() => __game.shot())); console.log(name, t, Date.now() - t0, 'ms');
    }
  }
} else if (mode === 'video') {
  const [out, fps, list] = args; fs.mkdirSync(out, { recursive: true }); let n = +(process.env.START ?? 0);
  for (const it of list.split(',')) {
    const [name, lim, skip] = it.split('@'); const dur = await page.evaluate((n) => __game.scene(n), name);
    if (skip) await page.evaluate((d) => { for (let i = 0; i < Math.round(d * 30); i++) __game.advance(1 / 30); }, +skip);
    const frames = Math.round((lim ? +lim : dur) * fps);
    for (let i = 0; i < frames; i++) {
      const d = await page.evaluate((dt) => { __game.advance(dt / 2); __game.advance(dt / 2); return __game.shot('image/jpeg'); }, 1 / fps);
      save(`${out}/f${String(n++).padStart(5, '0')}.jpg`, d);
      if (i % 30 === 0) console.log(name, i, '/', frames);
    }
  }
} else if (mode === 'suite') {
  const r = await page.evaluate((f) => __game.suite(f), args[0]);
  console.log(JSON.stringify(r, null, 1)); if (r.fails.length) process.exitCode = 1;
}
const errs = await page.evaluate(() => __game.errors.slice(0, 10));
if (errs.length) { console.log('ERRORS', errs.join('\n')); process.exitCode = 1; }
await browser.close();
