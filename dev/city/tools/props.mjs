// Converts Poly Haven props and tiling PBR textures into the city pack.
import { loadDoc, readParts, bounds, xform, ground, group, lod, Layers, matTex, atlasLayer, remapUV, Pack, K, G, fs } from './lib.mjs';

const [src, out] = process.argv.slice(2);
const layers = new Layers(), pack = new Pack();
const T = (f) => `${src}/tex/${f}`;
const has = (f) => (fs.existsSync(T(f)) ? T(f) : null);
const ph = (n, o = {}) => ({ alb: T(n + '_diff.jpg'), nor: T(n + '_nor.jpg'), arm: has(n + '_arm.jpg'), ...o });
const acg = (n, o = {}) => ({ alb: T(n + '_Color.jpg'), nor: T(n + '_NormalGL.jpg'), rough: T(n + '_Roughness.jpg'), ao: has(n + '_AmbientOcclusion.jpg'), metal: has(n + '_Metalness.jpg'), ...o });
/** Desaturate and normalise so vertex colour can tint it. */
const neutral = (target = 200, contrast = 1) => (alb) => {
  let s = 0; const n = alb.length / 4;
  for (let i = 0; i < alb.length; i += 4) s += (alb[i] + alb[i + 1] + alb[i + 2]) / 3;
  s /= n;
  for (let i = 0; i < alb.length; i += 4) { const v = Math.max(0, Math.min(255, target + ((alb[i] + alb[i + 1] + alb[i + 2]) / 3 - s) * contrast)); alb[i] = alb[i + 1] = alb[i + 2] = v; }
};
const rough = (lo, hi, metal) => (alb, dat) => { for (let i = 0; i < dat.length; i += 4) { dat[i + 2] = lo * 255 + (dat[i + 2] / 255) * (hi - lo) * 255; if (metal !== undefined) dat[i + 3] = metal * 255; } };
const both = (...f) => (a, d) => f.forEach((g) => g(a, d));

await layers.fromFiles('concrete', ph('concrete_wall_008', { edit: neutral(190, 1.6) }));
await layers.fromFiles('dirty', ph('dirty_concrete'));
await layers.fromFiles('cracked', ph('chipped_concrete', { edit: neutral(170, 1.3) }));
await layers.fromFiles('rubble', ph('concrete_debris', { edit: neutral(175, 1.5) }));
await layers.fromFiles('asphalt', ph('asphalt_02'));
await layers.fromFiles('rock', ph('rock_face_03', { edit: neutral(150, 1.4) }));
await layers.fromFiles('brick', ph('red_brick_03'));
await layers.fromFiles('paintmetal', ph('green_metal_rust', { edit: both(neutral(200, 2.2), rough(0.35, 0.75, 0.25)) }));
await layers.fromFiles('wornmetal', acg('PaintedMetal006', { edit: both(neutral(190, 1.2), rough(0.4, 0.9, 0.3)) }));
await layers.fromFiles('rust', ph('rusty_metal_02', { edit: rough(0.6, 1, 0.2) }));
await layers.fromFiles('steel', acg('Metal041A', { edit: both(neutral(200, 2), rough(0.3, 0.6, 0.9)) }));
await layers.fromFiles('corrugated', ph('corrugated_iron', { edit: both(neutral(200, 1.8), rough(0.4, 0.8, 0.4)) }));
await layers.fromFiles('planks', ph('brown_planks_03'));
await layers.fromFiles('wood', acg('Wood008', { edit: neutral(190, 1.5) }));
await layers.fromFiles('burnt', ph('burned_ground_01'));
await layers.fromFiles('cloth', ph('cotton_jersey', { edit: neutral(210, 1.5) }));
await layers.fromFiles('ice', ph('Ice003', { edit: rough(0.05, 0.3, 0) }));

const doc = (n) => loadDoc(`${src}/ph/${n}/${n}.gltf`);

async function prop(id, name, o = {}) {
  let parts = readParts(await doc(name), (ch, m) => (!o.only || o.only.test(ch.join('/') + '|' + m)) && !(o.skip && o.skip.test(ch.join('/') + '|' + m)));
  const mats = [...new Map(parts.filter((q) => q.mat.getBaseColorTexture() && !/glass|bulb/.test(q.name)).map((q) => [q.mat.getBaseColorTexture(), q.mat])).values()];
  let A;
  if (mats.length === 1) A = { layer: await layers.fromMat(o.tex ?? id, mats[0], { keepA: false, ...o.t }), rects: null };
  else {
    const ents = []; for (const m of mats) ents.push({ id: m.getName(), ...(await matTex(m, { keepA: false })) });
    A = await atlasLayer(layers, id, ents);
  }
  for (const q of parts) {
    if (/glass|bulb/.test(q.name)) { q.glow = G.Lamp; q.setColor([0.5, 0.45, 0.38]); q.rough = 0.1; q.metal = 0; continue; }
    if (!q.mat.getBaseColorTexture()) continue;
    q.layer = A.layer; q.rough = 1; q.metal = 1;
    if (A.rects) remapUV(q, A.rects[q.name]);
    if (/leaves/.test(q.name)) { q.kind = K.Leaf; q.aux = [0, 0, 0, 0.3]; }
  }
  parts = group(parts);
  xform(parts, { rotY: o.ry ?? Math.PI, rotX: o.rx ?? 0, s: o.s ?? 1 });
  if (o.fit) { const b = bounds(parts); xform(parts, { s: o.fit / Math.max(...b.size) }); }
  ground(parts, o.center);
  const hi = lod(parts, o.hi ?? 2500, 0.01), lo = lod(parts, o.lo ?? 300, 0.08, { sloppy: true });
  pack.add(id, hi, lo.length ? lo : hi);
  return hi;
}

await prop('hydrant', 'fire_hydrant', { skip: /aged/, hi: 3000, lo: 300 });
await prop('lamp2', 'street_lamp_01', { hi: 4000, lo: 500, s: 1.25 });
await prop('bin', 'metal_trash_can', { skip: /rust/, hi: 2000 });
await prop('bin2', 'metal_trash_can', { only: /rust/, hi: 2000 });
await prop('bag', 'trashbag', { hi: 1200, lo: 200, s: 1.15 });
await prop('boxes', 'cardboard_box_01', { hi: 800, lo: 100, s: 1.3 });
await prop('crate', 'wooden_crate_02', { hi: 1500, lo: 150, ry: Math.PI / 2, s: 1.1 });
await prop('crate2', 'wooden_military_crate', { hi: 1500, lo: 200 });
await prop('crate3', 'plastic_crate_01', { hi: 2500, lo: 200, s: 1.5 });
await prop('barrel', 'Barrel_01', { hi: 1500, lo: 200 });
await prop('barrel2', 'barrel_03', { hi: 1200, lo: 200 });
await prop('propane', 'propane_tank', { hi: 1500, lo: 200, s: 1.2 });
await prop('jerrycan', 'metal_jerrycan', { hi: 1200, lo: 150, s: 1.2 });
await prop('barrier', 'concrete_road_barrier', { hi: 2000, lo: 200, s: 1.2 });
await prop('barrier2', 'concrete_road_barrier_02', { hi: 1500, lo: 150, s: 1.1 });
await prop('bench', 'painted_wooden_bench', { hi: 800, lo: 200, s: [1.4, 1, 1.1] });
await prop('table', 'outdoor_table_chair_set_01', { only: /set_01_table/, hi: 1500 });
{
  // pick one chair and turn it to face -Z
  const parts = readParts(await doc('outdoor_table_chair_set_01'), (ch) => /chair_01/.test(ch.join('/')));
  const b = bounds(parts);
  await prop('chair', 'outdoor_table_chair_set_01', { only: /chair_01/, hi: 1800, ry: b.c[2] > 0 ? Math.PI : 0 });
}
await prop('chair2', 'plastic_monobloc_chair_01', { hi: 1500 });
await prop('pot', 'potted_plant_02', { hi: 3000, lo: 500, s: 1.5 });
await prop('utility', 'utility_box_01', { hi: 1200, lo: 150 });
await prop('utility2', 'utility_box_02', { hi: 1200, lo: 150 });
await prop('tyre', 'old_tyre', { hi: 1000, lo: 200, rx: Math.PI / 2 });
await prop('cement', 'cement_bag', { hi: 600, lo: 100, s: 1.2 });
await prop('wetsign', 'WetFloorSign_01', { hi: 300, lo: 100, s: 1.2 });
await prop('cart', 'CoffeeCart_01', { hi: 6000, lo: 800 });
await prop('handtruck', 'hand_truck', { hi: 2000 });
await prop('boulder', 'boulder_01', { hi: 2000, lo: 300, fit: 1.1, center: true });
await prop('rock', 'rock_07', { hi: 300, lo: 60, fit: 1, center: true });
await prop('coveredcar', 'covered_car', { hi: 6000, lo: 1000 });
await prop('keg', 'wine_barrel_01', { hi: 1500, lo: 200 });
await prop('crate4', 'plastic_crate_02', { hi: 2000, lo: 200, s: 1.3 });
await prop('stool', 'metal_stool_02', { hi: 1000, lo: 150 });
await prop('generator', 'portable_generator', { hi: 2500, lo: 300, s: 1.2 });
await prop('tote', 'industrial_pastic_container', { hi: 1500, lo: 200 });

for (const [id, f] of [['plane', 'a320'], ['plane2', 'b744']]) {
  const parts = readParts(await loadDoc(`${src}/air/${f}.glb`));
  const b = bounds(parts);
  // drop landing gear
  const kept = parts.filter((q) => !(q.col[0] < 0.03 && q.bounds().max[1] < b.min[1] + b.size[1] * 0.3));
  for (const q of kept) { q.rough = 0.4; q.metal = 0.2; }
  const g = ground(group(kept), true);
  pack.add(id, g, lod(g, 1200, 0.05));
}

pack.meta.tex = await layers.write(out, 'prop');
pack.write(`${out}/props.bin`);
