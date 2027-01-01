// Headless gameplay smoke test: node smoke.mjs [baseUrl]  (needs playwright-core and Chrome)
import { chromium } from 'playwright-core';
const base = process.argv[2] || 'http://localhost:5199';
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/local/bin/google-chrome', args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'] });
const p = await b.newPage({ viewport: { width: 480, height: 270 } });
const errs = []; p.on('pageerror', (e) => errs.push(e.message)); p.on('console', (m) => { if (m.type() === 'error') errs.push(m.text()); });
await p.goto(`${base}/dev/monsters/index.html?manual&all&q=low&level=30`);
await p.waitForFunction(() => window.__ready, null, { timeout: 120000 });
const res = await p.evaluate(() => {
  const G = window.__game, S = G.sys, P = G.player, T = G.THREE; const out = { kinds: {}, fails: [] };
  const ok = (c, m) => { if (!c) out.fails.push(m); };
  let seen; G.ctx.events.onAny('monster:attack', (e) => seen.add(e.attack));
  const reset = () => { S.despawn(); P.position.set(0, 0, 0); P.velocity.set(0, 0, 0); P.flying = false; P.taken = 0; P.statuses.clear(); };
  for (const d of G.ROSTER) {
    reset(); seen = new Set(); const m = G.spawn(d.kind, 0, -22, { level: Math.max(d.min, 30), alert: true });
    for (let i = 0; i < 40; i++) { G.advance(1); if (i === 15) P.position.z += 25; }
    const ground = P.taken; const atk = [...seen];
    ok(ground > 0, d.kind + ' never hit'); ok(Number.isFinite(m.position.x + m.position.y), d.kind + ' NaN');
    P.taken = 0; P.flying = true; P.position.set(0, 20, 0); P.pinned = true; G.advance(20); P.pinned = false;
    out.kinds[d.kind] = `${atk.join(',')} ground=${Math.round(ground)} air=${Math.round(P.taken)}`;
    G.hit(m, 1e9, 'fire'); ok(!m.alive, 'kill'); G.advance(10); S.despawn();
  }
  reset();
  let m = G.spawn('stalker', 0, -10, { alert: true }); G.advance(0.5);
  const f = G.hit(m, 10, 'fire'), s = G.hit(m, 10, 'shadow'); ok(f > s * 2, 'resist');
  m.addStatus({ id: 'stun', duration: 2, magnitude: 1, source: P }); const z = m.position.z; G.advance(1); ok(Math.abs(m.position.z - z) < 1, 'stun holds');
  G.advance(1.5); m.setHeld(true, P); m.position.y = 10; G.advance(1); ok(m.position.y === 10, 'held'); m.setHeld(false); m.applyImpulse(new T.Vector3(10, 5, 0)); G.advance(0.3); ok(m.position.x > 1, 'thrown'); G.advance(4); ok(m.position.y === 0, 'landed');
  m.addStatus({ id: 'lift', duration: 1.5, magnitude: 1, source: P }); G.advance(1); ok(m.position.y > 1, 'lift'); G.advance(4);
  const o = G.spawn('hound', 5, -5, { alert: true }); S.convert(m, 6); ok(m.team === 'ally', 'convert'); G.advance(5); ok(o.health < o.maxHealth || !o.alive, 'ally fights'); G.advance(2); ok(!m.alive || m.team === 'monster', 'revert');
  reset(); const k = G.spawn('kraken', 0, -20, { alert: true }); k.applyImpulse(new T.Vector3(0, 20, 0)); G.advance(0.2); ok(k.position.y === 0, 'anchored');
  reset(); const c = G.civ(0, -60); P.position.set(0, 0, 100); const h = G.spawn('hound', 0, -70); h.ambient = true; G.advance(40); ok(c.taken > 0, 'civilian attacked');
  for (const L of [1, 10, 20, 30, 40, 50, 60]) { reset(); const g = S.spawnGroup(new T.Vector3(0, 0, -30), L, 5, { group: 'x' }); out['L' + L] = g.map((e) => e.kind + (e.elite ? '*' : '')).join(' '); ok(S.alive('x').length === g.length, 'group'); }
  reset(); const boss = S.spawnBoss(new T.Vector3(0, 0, -30), 40); ok(boss.tags.has('boss'), 'boss'); G.advance(5); S.despawn(); ok(S.list.length === 0, 'despawn');
  reset(); const seenTags = []; const off = G.ctx.events.on('entity:damaged', (e) => { if (e.target === P) seenTags.push(e.info.tags); });
  for (const [k, id] of [['tarantula', 'spit'], ['tarantula', 'grapple'], ['weaver', 'volley'], ['golem', 'lob']]) {
    reset(); seenTags.length = 0; const sh = G.spawn(k, 0, -20, { level: 50, alert: true }); S.begin(sh, sh.attacks.find((x) => x.id === id), P);
    for (let i = 0; i < 40 && !seenTags.length; i++) G.advance(0.1);
    ok(seenTags.length && seenTags[0].includes('projectile'), k + ' ' + id + ' projectile tag');
  }
  off?.();
  reset(); S.ambientSpawning = true; G.advance(30); ok(S.alive().length > 0, 'ambient'); out.ambient = S.alive().length;
  return out;
});
console.log(JSON.stringify(res, null, 1)); console.log('errors', errs);
await b.close(); process.exit(res.fails.length || errs.length ? 1 : 0);
