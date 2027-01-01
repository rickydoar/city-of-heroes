// Usage: node capture.mjs script.mjs  (needs puppeteer-core; set PUPPETEER to its path)
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
const puppeteer = (await import(process.env.PUPPETEER ?? 'puppeteer-core')).default;
const [script, out = '/tmp/shots', w = '1280', h = '720', q = 'high'] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', headless: 'new', protocolTimeout: 1800000,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', `--window-size=${w},${h}`] });
const page = await browser.newPage();
await page.setViewport({ width: +w, height: +h });
page.on('console', (m) => { if (['error', 'warn', 'log'].includes(m.type())) console.log('[page]', m.text().slice(0, 1500)); });
page.on('pageerror', (e) => { console.log('[pageerror]', e.message, e.stack); process.exitCode = 1; });
await page.goto(`http://localhost:${process.env.PORT ?? 5183}/dev/powers-b/index.html?manual&clean&q=${q}${process.env.QUERY ? "&" + process.env.QUERY : ""}`);
await page.waitForFunction('window.__game', { timeout: 120000 });
const ev = (f, ...a) => page.evaluate(f, ...a);
const shot = async (name) => { const t = Date.now(); await ev(() => window.__game.render()); await page.screenshot({ path: path.join(out, name + '.png') }); console.log('shot', name, Date.now() - t, 'ms'); };
try { await (await import(pathToFileURL(path.resolve(script)).href)).default({ page, ev, shot, out }); } finally { await browser.close(); }
