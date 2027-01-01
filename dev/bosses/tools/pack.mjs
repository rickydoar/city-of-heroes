// Packs source creature GLBs into public/bosses. Needs: npm i @gltf-transform/core @gltf-transform/extensions @gltf-transform/functions meshoptimizer sharp
// Usage: NODE_PATH=... node pack.mjs <id>   (run from a folder where those modules resolve)
import { NodeIO } from '@gltf-transform/core';
import { ALL_EXTENSIONS } from '@gltf-transform/extensions';
import { dedup, prune, resample, meshopt, textureCompress } from '@gltf-transform/functions';
import { MeshoptEncoder, MeshoptDecoder } from 'meshoptimizer';
import sharp from 'sharp';
import { writeFileSync } from 'node:fs';

const F = '/tmp/cc0/found/';
const OUT = process.env.OUT ?? '/workspace/public/bosses/';
const jobs = {
  b10: { src: F + '04-werewolf.glb', anims: '/tmp/cc0/kurt_anim.glb', rename: { gallop: 'run', attack: 'attack', leap: 'leap', eat: 'eat' } },
  b20: { src: F + '03-two-headed-brute.glb', rename: { attente: 'idle', marche: 'walk', tourne: 'turn', touche: 'hit', mort: 'death', frappe: 'attack' } },
  b30: { src: F + '10-spiderthing.glb', rename: { attente: 'idle', marche: 'walk', tourne: 'turn', bond: 'leap', touche: 'hit', mort: 'death' } },
  b40: { src: '/tmp/work/kraken_rigged.glb', rename: {} },
  b50: { src: F + '15-european-dragon.glb', rename: { Fly: 'fly', Walk: 'walk', Run: 'run', 'Idle Stand': 'idle' }, drop: ['Idle Sit'] },
  b60: { src: F + '01-t-rex.glb', rename: { '01_Idle': 'idle', '02_Walk': 'walk', '03_Run': 'run', '04_Attack': 'attack' } },
};

await MeshoptEncoder.ready; await MeshoptDecoder.ready;
const io = new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'meshopt.encoder': MeshoptEncoder, 'meshopt.decoder': MeshoptDecoder });

for (const id of process.argv.slice(2)) {
  const j = jobs[id]; const doc = await io.read(j.src); const root = doc.getRoot(); const buf = root.listBuffers()[0];
  if (j.anims) {
    const ad = await io.read(j.anims); const byName = new Map(root.listNodes().map((n) => [n.getName(), n]));
    const cp = (a) => doc.createAccessor().setType(a.getType()).setArray(a.getArray().slice()).setBuffer(buf);
    for (const a of ad.getRoot().listAnimations()) {
      const na = doc.createAnimation(a.getName());
      for (const c of a.listChannels()) {
        const t = byName.get(c.getTargetNode().getName()); if (!t) continue; const s = c.getSampler();
        const ns = doc.createAnimationSampler().setInput(cp(s.getInput())).setOutput(cp(s.getOutput())).setInterpolation(s.getInterpolation());
        na.addSampler(ns).addChannel(doc.createAnimationChannel().setTargetNode(t).setTargetPath(c.getTargetPath()).setSampler(ns));
      }
    }
  }
  for (const a of root.listAnimations()) { if (j.drop?.includes(a.getName())) a.dispose(); else if (j.rename[a.getName()]) a.setName(j.rename[a.getName()]); }
  for (const m of root.listMaterials()) {
    m.setExtension('KHR_materials_specular', null);
    if (m.getAlphaMode() === 'BLEND' && m.getBaseColorTexture()) m.setAlphaMode('MASK').setAlphaCutoff(0.35);
  }
  for (const t of root.listTextures()) { const s = t.getSize(); if (s) console.log(id, t.getName() || t.getURI(), s.join('x')); }
  await doc.transform(dedup(), resample({ tolerance: 2e-4 }), prune({ keepLeaves: true, keepAttributes: false }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [2048, 2048], quality: 86 }),
    textureCompress({ encoder: sharp, targetFormat: 'webp', resize: [1024, 1024], slots: /metallicRoughness|occlusion/, quality: 85 }),
    meshopt({ encoder: MeshoptEncoder, level: 'medium' }));
  const out = await io.writeBinary(doc);
  writeFileSync(OUT + id + '.glb', out);
  console.log(id, (out.byteLength / 1e6).toFixed(2), 'MB');
}
