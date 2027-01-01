// Records showcase shots to JPEG frames. Needs puppeteer-core and a running `npx vite`.
// node dev/powers-e/capture.mjs <outDir> <shot[:from:to],...> [baseUrl] [extraQuery]
import { createRequire } from 'node:module';
import fs from 'node:fs';
const require = createRequire((process.env.PUPPETEER_DIR ?? process.cwd()) + '/');
const puppeteer = require('puppeteer-core');
const [out, list, base = 'http://localhost:5173', extra = ''] = process.argv.slice(2);
const W = +(process.env.W ?? 960), H = +(process.env.H ?? 540), FPS = +(process.env.FPS ?? 24);
const b = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', protocolTimeout: 1800000, args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--no-sandbox'] });
const pg = await b.newPage(); await pg.setViewport({ width: W, height: H });
pg.on('pageerror', (e) => console.log('pageerror', e.message));
pg.on('console', (m) => { if (m.type() === 'error') console.log(m.text().slice(0, 400)); });
await pg.goto(`${base}/dev/powers-e/index.html?quality=${process.env.Q ?? 'high'}&capture=1&targets=0${extra}`, { timeout: 180000 });
await pg.waitForFunction('window.__game', { timeout: 180000 });
await pg.evaluate(async () => { __game.setManual(true); (await import('/src/powers/e/vfx/core.ts')).getVfx(__game.ctx); });
await new Promise((r) => setTimeout(r, 3000));
for (const item of list.split(',')) {
  const [name, from = '0', to] = item.split(':');
  const dir = `${out}/${name}`; fs.mkdirSync(dir, { recursive: true });
  const info = await pg.evaluate((n, f, fps) => { const i = __game.showcase.start(n); for (let k = 0; k < f * fps; k++) __game.showcase.step(1 / fps); return i; }, name, +from, FPS);
  fs.writeFileSync(`${dir}/title.txt`, info.title);
  const n = Math.round(((to ? +to : info.len) - +from) * FPS);
  for (let i = 0; i < n; i++) {
    const d = await pg.evaluate((fps) => { __game.showcase.step(1 / fps); __game.renderFrame(); return __game.view.renderer.domElement.toDataURL('image/jpeg', 0.9); }, FPS);
    fs.writeFileSync(`${dir}/${String(i).padStart(4, '0')}.jpg`, Buffer.from(d.split(',')[1], 'base64'));
  }
  console.log('done', name);
}
await b.close();
