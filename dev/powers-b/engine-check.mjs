// Smoke test inside the assembled game. Run a dev server with this pack checked out, then:
// PUPPETEER=... PORT=5173 POWERS=gravity node dev/powers-b/engine-check.mjs <out> [w] [h] [quality]
import fs from 'node:fs';
import path from 'node:path';
const puppeteer = (await import(process.env.PUPPETEER ?? 'puppeteer-core')).default;
const [out = '/tmp/engine-check', w = '960', h = '540', q = 'medium'] = process.argv.slice(2);
const powers = process.env.POWERS ?? 'gravity', only = process.env.ONLY?.split(',');
fs.mkdirSync(out, { recursive: true });
const browser = await puppeteer.launch({ executablePath: process.env.CHROME ?? '/usr/local/bin/google-chrome', headless: 'new', protocolTimeout: 1800000,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: +w, height: +h });
page.on('console', (m) => { if (m.type() === 'error' || /powers|kit |override|WebGL|THREE/.test(m.text())) console.log('[page]', m.text().slice(0, 800)); });
page.on('pageerror', (e) => { console.log('[pageerror]', e.message); process.exitCode = 1; });
await page.goto(`http://localhost:${process.env.PORT ?? 5173}/?manual&fixedres&freeze&nohud&nolock&ambient=0&level=60&quality=${q}&powers=${powers}${process.env.QUERY ? '&' + process.env.QUERY : ''}`);
await page.waitForFunction('window.__game', { timeout: 300000 });
const ev = (f, ...a) => page.evaluate(f, ...a);
console.log(await ev(() => {
  const g = window.__game, c = g.ctx, p = c.player, V = c.THREE.Vector3;
  g.step(30, 1 / 30, false);
  // Stand on the nearest long street segment and look along it.
  let best = null;
  for (const r of c.world.roadsNear(p.position, 400)) {
    if (r.kind === 'highway' || r.kind === 'path') continue;
    for (let i = 1; i < r.points.length; i++) {
      const a = r.points[0], b = r.points[i], L = a.distanceTo(b);
      if (L < 70) continue;
      const s = a.distanceTo(p.position);
      if (!best || s < best.s) best = { a, b, s };
    }
  }
  const d = best ? new V().subVectors(best.b, best.a).setY(0).normalize() : p.aimRay().dir.clone().setY(0).normalize();
  if (best) { const s = best.a.clone().addScaledVector(d, 10); s.y = c.world.groundHeight(s.x, s.z); c.world.settle?.(s); p.teleport(s); }
  const home = p.position.clone();
  window.home = () => { p.teleport(home); c.cam.yaw = Math.atan2(-d.x, -d.z); c.cam.pitch = 0.05; };
  window.ahead = (n, side = 0) => { const v = home.clone().addScaledVector(d, n); v.x += -d.z * side; v.z += d.x * side; v.y = c.world.groundHeight(v.x, v.z); return v; };
  window.foes = (n) => { for (let i = 0; i < 6; i++) { const e = c.monsters.spawn('grunt', window.ahead(n + i * 1.5, (i % 3 - 1) * 3), { level: 50 }); e.maxHealth = e.health = 1e6; } };
  window.home(); g.step(60, 1 / 30, false);
  return JSON.stringify({ phase: c.game.state.phase, at: home.toArray().map(Math.round), props: c.props.query(home, 60).length, ab: c.powers.unlockedAbilities().map((a) => a.id) });
}));
console.log(await ev(() => {
  const g = window.__game, c = g.ctx;
  window.foes(5);
  c.props.spawn('rubble', window.ahead(6), 1);
  for (let i = 0; i < 4; i++) { c.kit.perform('melee'); g.step(18, 1 / 30, false); }
  c.kit.perform('grabOrThrow'); g.step(20, 1 / 30, false); const held = !!c.kit.held();
  c.kit.perform('grabOrThrow'); g.step(40, 1 / 30, false);
  c.kit.perform('dodge'); g.step(20, 1 / 30, false);
  const src = c.entities.hostiles('player', c.player.position, 80)[0];
  for (let i = 0; i < 4; i++) { c.combat.damage(c.player, { amount: c.player.maxHealth * 0.1, type: 'physical', source: src, tags: ['projectile'] }); g.step(10, 1 / 30, false); c.player.health = c.player.maxHealth; }
  g.step(150, 1 / 30, false); c.monsters.despawn?.();
  return 'held ' + held + ' errors ' + JSON.stringify(g.errors());
}));
const abs = await ev(() => window.__game.ctx.powers.unlockedAbilities().filter((a) => a.powerId !== 'base').map((a) => a.id));
for (const id of abs) {
  if (only && !only.some((o) => id.includes(o))) continue;
  const r = await ev((id) => {
    const g = window.__game, c = g.ctx, a = c.powers.unlockedAbilities().find((x) => x.id === id);
    const big = a.cooldown >= 50, n = big ? 40 : 16;
    window.home(); if (big) c.cam.pitch = 0.25;
    window.foes(n - 3); g.step(10, 1 / 30, false);
    c.player.energy = 100; c.powers.reduceCooldown(id); c.powers.equip('slot1', id);
    const orig = c.player.aimPoint;
    c.player.aimPoint = () => ({ point: window.ahead(n), entity: null, normal: new c.THREE.Vector3(0, 1, 0) });
    const ok = c.powers.trigger('slot1');
    g.step(big ? 80 : /repulse|crush/.test(id) ? 12 : 45, 1 / 30, false);
    c.player.aimPoint = orig;
    return ok;
  }, id);
  const t = Date.now(); await ev(() => window.__game.draw());
  await page.screenshot({ path: path.join(out, id + '.png') });
  const err = await ev(() => { window.__game.step(200, 1 / 20, false); window.__game.ctx.monsters.despawn?.(); return JSON.stringify(window.__game.errors()); });
  console.log(id, r, Date.now() - t, 'ms', err);
}
await browser.close();
