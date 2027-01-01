// Alcatraz Island: the buildings only, each on its OSM footprint. The terrain comes from the world module.
import { type Builder, type P2, toPts, obb, centroid, area } from '../builder';
import { S } from '../kit';
import type { LandmarkDef, Geo, GeoBuilding } from '../types';
import { DEEP, toLocal, frameOf, sample } from './alcatrazKit';
import { prison } from './alcatrazPrison';
import { lighthouse, waterTower, guardTower, smokestack } from './alcatrazTowers';
import { building64, newIndustries, modelIndustries, powerhouse, wardensHouse, officersClub, sallyPort, chapel, storehouse, electricShop, small, smallRuin } from './alcatrazOut';

interface Item { g: GeoBuilding; p: P2[]; c: P2; name: string; a: number }

function build(b: Builder, geo: Geo) {
  b.wear = 0.6; b.glow = 0; b.glowTint = 0; b.aoRange = 0;
  const items: Item[] = (geo.buildings ?? []).map((g) => { const p = toPts(g.ring); return { g, p, c: centroid(p), name: g.name ?? '', a: Math.abs(area(p)) }; });
  const find = (re: RegExp) => items.find((i) => re.test(i.name));
  const used = new Set<Item>();
  const take = (re: RegExp, fn: (i: Item) => void) => { const i = find(re); if (i) { used.add(i); fn(i); } };

  const main = find(/Main Prison/), hall = find(/Dining/), admin = find(/Administration/);
  let rot = 0.772;
  if (main && hall && admin) {
    // prison frame: +z runs from the cellhouse toward the administration block
    rot = obb(main.p).rot;
    const dir: P2 = [admin.c[0] - main.c[0], admin.c[1] - main.c[1]];
    let best = -Infinity, r0 = rot;
    for (let k = 0; k < 4; k++) { const r = r0 + k * Math.PI / 2, d = Math.sin(r) * dir[0] + Math.cos(r) * dir[1]; if (d > best) { best = d; rot = r; } }
    const court = items.find((i) => !i.name && i.a > 100 && Math.hypot(i.c[0] - admin.c[0], i.c[1] - admin.c[1]) < 30);
    for (const i of [main, hall, admin, court]) if (i) used.add(i);
    const L = (i: Item) => toLocal(i.p, 0, 0, rot);
    b.at(0, 0, 0, rot, () => prison(b, L(main), L(hall), L(admin), court ? L(court) : null));
  }

  const seat = (i: Item, r: number, fn: (bot: number) => void, o = obb(i.p)) => {
    b.at(o.cx, 0, o.cz, r, () => {
      const g = sample(b, toLocal(i.p, o.cx, o.cz, r), 1.5), y = g.med;
      b.at(0, y, 0, 0, () => fn(g.min - y - DEEP));
    });
  };
  take(/Lighthouse/, (i) => seat(i, rot, (bot) => lighthouse(b, i.g.h ?? 26, bot)));
  take(/Water Tower/, (i) => seat(i, rot, () => waterTower(b, Math.sqrt(i.a / Math.PI) * 0.92)));
  take(/Warden/, (i) => wardensHouse(b, i.p));
  take(/Officers/, (i) => officersClub(b, i.p));
  take(/Building 64/, (i) => building64(b, i.p));
  take(/New Industries/, (i) => newIndustries(b, i.p, i.g.h ?? 9));
  take(/Model Industries/, (i) => modelIndustries(b, i.p));
  take(/Sally Port/, (i) => sallyPort(b, i.p));
  take(/Chapel/, (i) => chapel(b, i.p));
  take(/Quartermaster/, (i) => storehouse(b, i.p));
  take(/Electric/, (i) => electricShop(b, i.p));
  take(/Morgue/, (i) => small(b, 'morgue', i.p, { h: 3.2, col: 0xc4c0b6, roof: 'gable', roofS: S('concrete', 0xa8a49c, { wear: 0.7 }) }));
  take(/Powerhouse/, (i) => {
    powerhouse(b, i.p);
    // the smokestack is mapped as a small round footprint beside the powerhouse
    const st = items.filter((k) => !k.name && k.p.length > 12 && Math.hypot(k.c[0] - i.c[0], k.c[1] - i.c[1]) < 45)[0];
    if (st) { used.add(st); seat(st, 0, (bot) => smokestack(b, 44, bot)); }
    else { const o = obb(i.p); b.at(o.cx, b.ground(o.cx, o.cz), o.cz, 0, () => smokestack(b, 44, -DEEP)); }
  });
  let towers = 0;
  for (const i of items) if (/Guard Tower|Watch ?tower/i.test(i.name)) { used.add(i); seat(i, frameOf(i.p).rot, () => guardTower(b, 'guardTower' + towers++, 17)); }
  // road tower above the industries buildings (not in the footprint data)
  if (main) b.at(0, 0, 0, rot, () => {
    const x = -4, z = -160, g = b.groundRange(x, z, 6, 6);
    b.at(x, g.mean, z, 0, () => guardTower(b, 'guardTower' + towers++, 14, 4));
  });

  let n = 0;
  for (const i of items) {
    if (used.has(i)) continue;
    const id = (i.name || i.g.kind || 'outbuilding').replace(/\W/g, '') + n++;
    if (i.g.kind === 'ruins') smallRuin(b, id, i.p);
    else if (/Restroom/.test(i.name)) {
      if (i.a > 70) small(b, id, i.p, { h: 3.6, col: 0xd0cabc, tex: 'siding', roof: 'hip', roofS: S('shingle', 0x56604f, { wear: 0.6 }), lit: true });
      else small(b, id, i.p, { h: 3.2, col: 0xb5ab98 });
    } else if (i.p.length === 8 && i.a < 40) {
      // octagonal kiosk
      seat(i, 0, (bot) => {
        b.chunk(id, { hp: 50, surface: 'concrete', color: 0xa8a090 });
        const r = Math.sqrt(i.a / Math.PI);
        b.with(S('worn', 0xa8a090, { wear: 0.7 }), () => b.lathe(0, bot, 0, [[r, 0], [r, 3 - bot]], 8, { flat: true }));
        b.with(S('metal', 0x6e6a62, { wear: 0.7 }), () => b.lathe(0, 3, 0, [[r + 0.3, 0], [0.1, 1.4]], 8, { flat: true, bottom: true }));
        b.solidCyl(0, 0, r, bot, 3.5);
      });
    } else small(b, id, i.p, { h: i.g.h ?? 3.2, col: i.g.kind === 'service' ? 0xa9a294 : 0xb0a898 });
  }
  b.chunk('root');
}

export const alcatraz: LandmarkDef = {
  id: 'alcatraz', lod: [500, 2500], fragility: 0.9,
  views: [
    { name: 'classic', eye: [150, -22, 420], at: [15, -10, 10], fov: 26 },
    { name: 'entrance', eye: [53.9, 10, 92.7], at: [43.3, 13, 38.8], fov: 55 },
    { name: 'yard', eye: [-79.4, -1.5, -40.0], at: [-49.1, 2, -30.4], fov: 64 },
    { name: 'air', eye: [-300, 160, -210], at: [-40, -10, -30], fov: 45 },
  ],
  build,
};
