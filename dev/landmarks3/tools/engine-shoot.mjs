import fs from 'fs';
import { createRequire } from 'node:module';
// Capture landmarks inside the real engine: BASE=http://localhost:5173 PW_PATH=... node engine-shoot.mjs "quality=high" shots.json [w] [h]
// shots.json: [{"id":"cityHall","v":0,"o":"out.png","sun":45}] optional preset or time (hour), lod, n (frames), js (evaluated in page); or eye/at/fov in landmark-local metres.
const require = createRequire(process.env.PW_PATH ?? import.meta.url);
const { chromium } = require('playwright-core');
const [query, spec, w = '960', h = '540'] = process.argv.slice(2);
const shots = JSON.parse(fs.readFileSync(spec, 'utf8'));
const browser = await chromium.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h } });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log(m.text().slice(0, 1500)); });
page.on('pageerror', (e) => console.log('pageerror', e.message));
await page.routeWebSocket(/.*/, () => {});
await page.goto(`${process.env.BASE ?? 'http://localhost:5173'}/?manual&fixedres&freeze&nohud&nolock&god&ambient=0&nomonsters&${query}`, { timeout: 300000 });
await page.waitForFunction(() => window.__game, null, { timeout: 400000, polling: 1000 });
await page.evaluate(() => { window.__game.step(5, 1 / 30, false); document.getElementById('boot')?.remove(); });
console.log(await page.evaluate(() => JSON.stringify({ loaded: window.__game.loaded, n: window.__game.landmarks.length })));
for (const s of shots) {
  const t = Date.now();
  const r = await page.evaluate((s) => {
    const g = window.__game, lm = g.landmarks.find((l) => l.debug?.sites), W = g.ctx.world, T = g.ctx.THREE;
    const site = lm.debug.sites.find((q) => q.id === s.id), O = site.origin;
    const base = site.views[s.v ?? 0];
    const v = s.eye ? s : { ...base, fov: s.fov ?? base.fov };
    const x = O.x + v.eye[0], z = O.z + v.eye[2];
    const y = Math.max(O.y + v.eye[1], W.groundHeight(x, z) + 1.7, 1.7);
    const at = new T.Vector3(O.x + v.at[0], O.y + v.at[1], O.z + v.at[2]);
    if (s.preset) g.render.setPreset(s.preset);
    if (s.time !== undefined) g.render.setTimeOfDay(s.time);
    if (s.sun !== undefined) g.render.aimSun((Math.atan2(x - at.x, -(z - at.z)) * 180 / Math.PI + s.sun + 720) % 360);
    g.player.teleport(new T.Vector3(x, Math.max(W.groundHeight(x, z), 0) + 1, z));
    if (g.player.object) g.player.object.visible = false;
    const fn = (dt, cam) => { cam.position.set(x, y, z); cam.lookAt(at); cam.fov = v.fov ?? 50; cam.updateProjectionMatrix(); cam.updateMatrixWorld(); };
    g.ctx.cam.setCinematic(fn); fn(0, g.ctx.camera);
    lm.debug.forceLod(s.lod ?? 0);
    W.settle?.(g.ctx.camera.position);
    let out = null;
    if (s.js) out = eval(s.js);
    g.step(3, 0.3, false);
    g.render.pipeline.cut?.();
    for (let i = 0; i < (s.n ?? 4); i++) g.step(1, 1 / 30, true);
    return { out, err: JSON.stringify(typeof g.errors==="function"?g.errors():g.errors) };
  }, s);
  await page.screenshot({ path: s.o, timeout: 300000 });
  console.log(s.o, Date.now() - t, JSON.stringify(r));
}
await browser.close();
