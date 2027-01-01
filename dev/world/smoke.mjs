// Smoke test for the world harness. Needs `npx vite` running and puppeteer-core resolvable.
// usage: node dev/world/smoke.mjs [chrome path] [base url]
import puppeteer from 'puppeteer-core';

const chrome = process.argv[2] ?? '/usr/local/bin/google-chrome';
const base = process.argv[3] ?? 'http://localhost:5173';
const browser = await puppeteer.launch({ executablePath: chrome, headless: 'new', protocolTimeout: 600000,
  args: ['--no-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage();
await page.setViewport({ width: 480, height: 270 });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error' && !m.text().includes('404')) errors.push(m.text().slice(0, 500)); });
await page.goto(`${base}/dev/world/index.html?manual&nohud&q=low`, { timeout: 300000 });
await page.waitForFunction('window.__game', { timeout: 300000 });

const res = await page.evaluate(() => {
  const g = window.__game, w = g.world, T = g.THREE, out = [];
  const ok = (name, pass, info = '') => out.push({ name, pass: !!pass, info });
  const V = (x, y, z) => new T.Vector3(x, y, z);
  const s = w.startPoint;
  ok('start on land', !w.isWater(s.x, s.z) && s.y > 0, `${s.x},${s.y.toFixed(1)},${s.z}`);
  const lift = w.floorHeight(s.x, s.z, s.y + 1) - w.groundHeight(s.x, s.z);
  ok('floor follows the drawn promenade', Math.abs(lift - 0.2) < 0.05, lift.toFixed(2));
  const geo = w.worldToGeo(w.geoToWorld(37.8, -122.45));
  ok('geo round trip', Math.abs(geo.lat - 37.8) < 1e-9 && Math.abs(geo.lon + 122.45) < 1e-9);
  ok('districts', w.districts.length > 40 && w.districtAt(s.x, s.z)?.maxLevel <= 10, w.districtAt(s.x, s.z)?.name);
  const park = w.geoToWorld(37.7695, -122.482);
  let grass = 0; for (let i = 0; i < 100; i++) if (w.surfaceAt(park.x + (i % 10) * 60, park.z + Math.floor(i / 10) * 30) === 'grass') grass++;
  ok('grass in Golden Gate Park', grass > 50, grass);
  ok('bay is water', w.isWater(3000, -2000) && w.surfaceAt(3000, -2000) === 'water');
  ok('roads near start', w.roadsNear(s, 200).length > 3);
  const rp = w.randomStreetPoint(V(500, 0, -500), 150);
  ok('street point is open', !w.buildings.at(rp.x, rp.z) && !w.isWater(rp.x, rp.z));
  ok('map canvas', w.getMapCanvas().width > 0);

  const B = w.buildings, list = B.near(V(500, 0, -500), 300);
  ok('buildings near', list.length > 50, list.length);
  const full = list.every((b) => b.style && b.color !== undefined && b.floorHeight > 0 && b.groundFloorHeight > 0 && b.bayWidth > 0 && b.edges.length === b.footprint.length);
  ok('all fields filled', full);
  const area = (f) => f.reduce((a, p, i) => { const q = f[(i + 1) % f.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0);
  ok('counter-clockwise from above', list.every((b) => area(b.footprint) < 0));
  const b = list.find((b) => b.footprint.length === 4 && b.topY - b.baseY < 30 && b.topY - b.baseY > 8 && b.minY === b.baseY && b.edges.some((e) => e === 'shop' || e === 'street'));
  const k = b.edges.findIndex((e) => e === 'shop' || e === 'street'), p = b.footprint[k], q = b.footprint[(k + 1) % 4];
  const L = Math.hypot(q[0] - p[0], q[1] - p[1]), nx = -(q[1] - p[1]) / L, nz = (q[0] - p[0]) / L, mx = (p[0] + q[0]) / 2, mz = (p[1] + q[1]) / 2;
  const o = V(mx + nx * 2, b.baseY + 5, mz + nz * 2), d = V(-nx, 0, -nz);
  const hit = w.raycast(o, d, 10);
  ok('raycast hits building', hit?.object?.id === b.id && hit.normal.x * nx + hit.normal.z * nz > 0.9);
  const c = V(mx - nx * 0.2, b.baseY + 5, mz - nz * 0.2), n = V(0, 0, 0);
  ok('collide pushes out', w.collide(c, 0.4, 1.8, n) && !B.at(c.x, c.z));
  const ix = mx - nx, iz = mz - nz;
  ok('roof floor', Math.abs(w.floorHeight(ix, iz) - b.topY) < 0.01);
  B.setHidden(b.id, true);
  ok('hidden removes collision', w.raycast(o, d, 10)?.object?.id !== b.id && w.floorHeight(ix, iz) < b.topY - 1);
  const ex = B.extract(b.id);
  ok('extract', ex?.geometry.attributes.position.count > 8);
  B.setHidden(b.id, false);
  ok('restore', Math.abs(w.floorHeight(ix, iz) - b.topY) < 0.01);
  const t = list.find((b) => b.tiers);
  if (t) {
    const f = t.tiers.at(-1).footprint, cx = f.reduce((a, v) => a + v[0], 0) / f.length, cz = f.reduce((a, v) => a + v[1], 0) / f.length;
    ok('tiered tower top', Math.abs(w.floorHeight(cx, cz) - t.topY) < 0.01);
  }
  const D = w.data.terrain.detail, ax = -1363.6, az = -4279.2, ay = w.groundHeight(ax, az);
  ok('Alcatraz detail terrain', D && ay > 20 && !w.isWater(ax, az) && w.isWater(D.x0 + 4, D.z0 + 4), ay.toFixed(1));
  const down = w.raycast(V(ax - 60, 200, az - 60), V(0, -1, 0), 400);
  ok('raycast hits Alcatraz', down && Math.abs(down.point.y - w.floorHeight(ax - 60, az - 60)) < 1.5, down?.point.y.toFixed(1));
  let t0 = performance.now();
  for (let i = 0; i < 20000; i++) w.floorHeight(300 + (i % 200) * 3, -700 + Math.floor(i / 200) * 4);
  ok('floorHeight cost (us)', true, ((performance.now() - t0) / 20).toFixed(2));
  t0 = performance.now();
  for (let i = 0; i < 2000; i++) w.raycast(V(500, 60, -500), V(Math.cos(i), -0.1, Math.sin(i)), 500);
  ok('raycast cost (us)', true, ((performance.now() - t0) / 2).toFixed(1));
  g.go([400, -3, -600, 600, 30, -640]); g.frame(0.016); g.setNight(1); g.frame(0.016);
  g.setNight(0); g.go([-3400, 30, -1600, -3550, 5, -1640]); g.frame(0.016); g.go([-1213, 20, -3860, ax, 30, az]); g.frame(0.016);
  return out;
});
for (const r of res) console.log(r.pass ? 'ok  ' : 'FAIL', r.name, r.info);
for (const e of errors) console.log('ERR ', e);
await browser.close();
process.exit(errors.length || res.some((r) => !r.pass) ? 1 : 0);
