// Packs scanned rocks and a concrete barrier used for debris and thrown objects.
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, weld, simplify, textureCompress, flatten, join, clearNodeTransform, center } from '@gltf-transform/functions';
import { MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
const LIB = process.argv[2], OUT = '/workspace/public/bosses/fx/';
await MeshoptSimplifier.ready; const io = new NodeIO().registerExtensions(ALL_EXTENSIONS);
for (const [src, out, ratio, tex, sat] of [['rocks/rock_09', 'chunk', 0.06, 512, 0.25], ['rocks/namaqualand_boulder_05', 'boulder', 0.4, 1024, 0.3], ['props/concrete_road_barrier', 'barrier', 0.3, 512, 0.8]]) {
  const doc = await io.read(`${LIB}/${src}.glb`);
  await doc.transform(dedup(), flatten(), weld(), simplify({ simplifier: MeshoptSimplifier, ratio, error: 0.05 }), prune());
  for (const n of doc.getRoot().listNodes()) if (n.getMesh()) clearNodeTransform(n);
  await doc.transform(join(), center({ pivot: 'center' }));
  for (const m of doc.getRoot().listMaterials()) { const t = m.getBaseColorTexture(); if (t) t.setImage(await sharp(t.getImage()).modulate({ saturation: sat }).jpeg({ quality: 90 }).toBuffer()).setMimeType('image/jpeg'); }
  await doc.transform(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [tex, tex], quality: 85 }));
  await io.write(OUT + out + '.glb', doc);
}
