// Headless capture: node shoot.mjs <out.png> "<query>" [w] [h] [js-to-eval]
// Needs playwright-core (set PW_PATH) and a running vite dev server (BASE, default http://localhost:5173).
import { createRequire } from 'node:module';
const require = createRequire(process.env.PW_PATH ?? import.meta.url);
const { chromium } = require('playwright-core');
const [out, query = '', w = '1280', h = '720', js] = process.argv.slice(2);
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning' || m.text().startsWith('[') && !m.text().startsWith('[vite]')) console.log(m.type(), m.text().slice(0, 3000)); });
page.on('pageerror', (e) => { console.log('pageerror', e.message); process.exitCode = 1; });
await page.goto(`${process.env.BASE ?? 'http://localhost:5173'}/dev/landmarks3/index.html?shot&${query}`);
await page.waitForFunction(() => window.__ready, null, { timeout: 240000 }).catch((e) => { console.log(e.message); process.exitCode = 1; });
if (js) console.log(JSON.stringify(await page.evaluate(`(async()=>{const g=window.__game; ${js}})()`)));
console.log(JSON.stringify(await page.evaluate(() => ({ ms: Math.round(window.__game?.loadMs), s: window.__game?.lm.debug.stats() }))));
await page.screenshot({ path: out, timeout: 240000 });
await browser.close();
