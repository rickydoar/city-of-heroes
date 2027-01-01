// Record the showcase: node dev/powers-d/capture.mjs <outDir> [baseUrl] [shots]
// Needs playwright-core on NODE_PATH or installed, and a running `npx vite`.
import { chromium } from 'playwright-core';
import fs from 'node:fs';
const [out = '/tmp/powers-d', base = 'http://localhost:5173', only] = process.argv.slice(2);
const fps = +(process.env.FPS ?? 24), w = +(process.env.W ?? 960), h = +(process.env.H ?? 540);
const b = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: w, height: h } });
p.on('pageerror', (e) => console.log(e.message));
await p.goto(`${base}/dev/powers-d/index.html?manual&clean&spawn=0`);
await p.waitForFunction(() => window.__game, null, { timeout: 120000 });
const list = only ? only.split(',') : await p.evaluate(() => window.__game.shots.list.map((s) => s.name));
for (const name of list) {
  fs.mkdirSync(`${out}/${name}`, { recursive: true });
  const dur = await p.evaluate((n) => window.__game.shots.start(n), name);
  for (let i = 0; i < Math.round(dur * fps); i++) {
    const d = await p.evaluate((dt) => { window.__game.shots.next(dt); return document.querySelector('canvas').toDataURL('image/jpeg', 0.9); }, 1 / fps);
    fs.writeFileSync(`${out}/${name}/${String(i).padStart(4, '0')}.jpg`, Buffer.from(d.split(',')[1], 'base64'));
  }
  console.log('done', name);
}
await b.close();
