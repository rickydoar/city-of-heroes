// Prepares backdrop assets for the test harness.
import { io, loadDoc, sharp, fs } from './lib.mjs';
import { prune, textureCompress, weld, simplify, meshopt } from '@gltf-transform/functions';
import { MeshoptSimplifier, MeshoptEncoder } from 'meshoptimizer';
await MeshoptEncoder.ready;
const [src, out] = process.argv.slice(2);
const T = `${src}/tex/`;
const sets = { asphalt: ['asphalt_02', 1024], pave: ['concrete_pavement_02', 1024], curb: ['dirty_concrete', 512], brick: ['red_brick_03', 512], rubble: ['rubble', 512] };
for (const [k, [n, s]] of Object.entries(sets)) for (const m of ['diff', 'nor', 'arm']) await sharp(`${T}${n}_${m}.jpg`).resize(s, s).jpeg({ quality: 82 }).toFile(`${out}/${k}_${m}.jpg`);
for (const [k, n] of [['fac1', 'Facade006'], ['fac2', 'Facade018A'], ['fac3', 'Facade001']]) {
  await sharp(`${T}${n}_Color.jpg`).resize(512, 512).jpeg({ quality: 82 }).toFile(`${out}/${k}_diff.jpg`);
  const r = await sharp(`${T}${n}_Roughness.jpg`).resize(512, 512).greyscale().raw().toBuffer();
  const mf = `${T}${n}_Metalness.jpg`;
  const m = fs.existsSync(mf) ? await sharp(mf).resize(512, 512).greyscale().raw().toBuffer() : Buffer.alloc(512 * 512, 60);
  const o = Buffer.alloc(512 * 512 * 3);
  for (let i = 0; i < 512 * 512; i++) { o[i * 3] = 255; o[i * 3 + 1] = r[i]; o[i * 3 + 2] = m[i]; }
  await sharp(o, { raw: { width: 512, height: 512, channels: 3 } }).jpeg({ quality: 85 }).toFile(`${out}/${k}_arm.jpg`);
}
const doc = await loadDoc(`${src}/ph/modular_urban_apartments_facade/modular_urban_apartments_facade.gltf`);
const keep = /^(wall_)?(window_centered_(large|double|small)_0[123]|door_centered_(large_01|small_01)|door_window_small_0[1-4])$|^(wall_standard_standard_01|cornice_standard_standard_01|crown_standard_standard_01|dado_standard_standard_01|base_standard_01|wall_pier_standard_01)$/;
for (const n of doc.getRoot().listNodes()) { if (!keep.test(n.getName())) n.dispose(); else n.setTranslation([0, 0, 0]); }
for (const m of doc.getRoot().listMaterials()) if (/glass/.test(m.getName())) { m.setAlphaMode('OPAQUE').setBaseColorFactor([0.03, 0.035, 0.04, 1]).setRoughnessFactor(0.08).setMetallicFactor(0.8); }
await doc.transform(prune(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio: 0.3, error: 0.002 }), textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024] }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
await io.write(`${out}/facade.glb`, doc);
