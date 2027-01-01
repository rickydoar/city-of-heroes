// node dev/powers-f/engine-run.mjs <mode> <outdir> [args]   (URL points at a dev server with engine + game + this pack)
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(process.env.PW ?? '/tmp/pw/')('playwright-core');
const [mode, out, ...args] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', args: ['--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist', '--disable-gpu-watchdog'] });
const page = await browser.newPage({ viewport: { width: +(process.env.W ?? 800), height: +(process.env.H ?? 450) } });
page.setDefaultTimeout(900000);
await page.routeWebSocket(/.*/, () => {});
const errs = [];
page.on('console', (m) => { if (m.type() === 'error') { const s = m.text().slice(0, 1200); if (errs.length < 15) { errs.push(s); console.log('console:', s); } } });
page.on('pageerror', (e) => console.log('pageerror:', e.message));
await page.goto(`${process.env.URL ?? 'http://localhost:5190'}/?manual&fixedres&freeze&nohud&nolock&god&ambient=0&level=60&powers=lightning&quality=${process.env.Q ?? 'medium'}${process.env.QS ?? ''}`);
await page.waitForFunction(() => window.__game);
await page.evaluate(async () => { await import('/dev/powers-f/engine-driver.ts'); await window.__f.ready(); document.getElementById('boot')?.remove(); });
const save = (f, d) => fs.writeFileSync(`${out}/${f}.jpg`, Buffer.from(d.split(',')[1], 'base64'));
if (mode === 'exercise') {
  for (const id of await page.evaluate(() => window.__f.ids())) console.log(JSON.stringify(await page.evaluate((id) => window.__f.exercise(id), id)));
} else if (mode === 'stills') {
  const [preset, ...ids] = args;
  await page.evaluate((p) => { window.__game.render.setPreset(p); window.__game.render.aimSun(230); window.__f.quay(); }, preset);
  for (const spec of ids.length ? ids : await page.evaluate(() => window.__f.ids())) {
    const [id, t] = spec.split('@'); const t0 = Date.now();
    save(`${preset}_${id}${t ? '_' + t : ''}`, await page.evaluate(([id, t]) => window.__f.shoot(id, t ? +t : undefined), [id, t]));
    console.log(id, Date.now() - t0);
  }
} else if (mode === 'eval') {
  const r = await page.evaluate(fs.readFileSync(args[0], 'utf8'));
  for (const [k, v] of Object.entries(r ?? {})) if (typeof v === 'string' && v.startsWith('data:')) save(k, v); else console.log(k, JSON.stringify(v));
} else if (mode === 'video') {
  for (const name of args) {
    const n = await page.evaluate(async (name) => { const m = await import('/dev/powers-f/engine-clip.ts'); return m.begin(name); }, name);
    fs.mkdirSync(`${out}/${name}`, { recursive: true });
    for (let i = 0; i < n; i++) save(`${name}/${String(i).padStart(4, '0')}`, await page.evaluate(async () => (await import('/dev/powers-f/engine-clip.ts')).frame()));
    console.log(name, 'done');
  }
}
console.log('engine errors:', JSON.stringify(await page.evaluate(() => window.__game.errors?.())));
await browser.close();
