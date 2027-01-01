// Compresses the animated CC BY creatures into public/monsters/clips/.
// Run from a folder with @gltf-transform/{core,extensions,functions}, meshoptimizer and sharp installed:
//   node clips.mjs <srcDir> <outDir>
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, resample, textureCompress, meshopt, simplify, weld, dequantize } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder, MeshoptSimplifier } from 'meshoptimizer';
import sharp from 'sharp';
import fs from 'node:fs';

const [src, out, only] = process.argv.slice(2);
const JOBS = {
  tarantula: { f: 'tarantula', keep: ['run', 'attack', 'idle', 'hit', 'death'], tex: 1024 },
  weaver: { f: 'spiderthing', keep: ['idle', 'walk', 'leap', 'hit', 'death'], tex: 1024, simp: 0.5 },
  werewolf: { f: 'werewolf', keep: ['attack', 'gallop', 'idle', 'leap', 'walk', 'eat'], tex: 1536, simp: 0.6 },
  brute: { f: 'two-headed-brute', keep: ['idle', 'walk', 'hit', 'death', 'attack'], tex: 1536, simp: 0.5 },
  tyrant: { f: 't-rex', keep: ['Idle', 'Walk', 'Run', 'Attack'], tex: 1536 },
  pteranodon: { f: 'pteranodon', keep: ['Flapping_Flight', 'Soaring_Glide', 'Aerial_Bite_Attack'], tex: 1024 },
  croc: { f: 'nile-crocodile', keep: ['Idle_Bask_Gape', 'Walk_HighWalk', 'Bite_Lunge', 'Death_Roll'], tex: 1024 },
  beetle: { f: 'figeater-beetle', keep: ['Idle_Sensing', 'Walk_Tripod', 'Run_Tripod', 'Fly', 'Feed_Galea'], tex: 512 },
};
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready, MeshoptSimplifier.ready]);
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });
fs.mkdirSync(out, { recursive: true });
for (const [k, j] of Object.entries(JOBS)) {
  if (only && only !== k) continue;
  const doc = await io.read(`${src}/${j.f}.glb`);
  for (const a of doc.getRoot().listAnimations()) if (!j.keep.includes(a.getName())) { for (const s of a.listSamplers()) s.dispose(); for (const c of a.listChannels()) c.dispose(); a.dispose(); }
  for (const e of doc.getRoot().listExtensionsUsed()) if (/clearcoat|specular/.test(e.extensionName)) e.dispose();
  const steps = [dequantize(), dedup(), resample({ tolerance: 2e-4 }), prune()];
  if (j.simp) steps.push(weld(), simplify({ simplifier: MeshoptSimplifier, ratio: j.simp, error: 0.002 }));
  steps.push(textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [j.tex, j.tex], quality: 82 }), meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  await doc.transform(...steps);
  await io.write(`${out}/${k}.glb`, doc);
  console.log(k, (fs.statSync(`${out}/${k}.glb`).size / 1e6).toFixed(2), 'MB');
}
