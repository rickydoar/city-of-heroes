// Called by rig.lods(): writes one reduced index buffer per ratio.
import fs from 'fs';
import { MeshoptSimplifier as S } from 'three/examples/jsm/libs/meshopt_simplifier.module.js';
const [d, ...ratios] = process.argv.slice(2);
const read = (f, T) => { const b = fs.readFileSync(`${d}/${f}`); return new T(b.buffer.slice(b.byteOffset, b.byteOffset + b.length)); };
const P = read('p', Float32Array), A = read('a', Float32Array), I = read('i', Uint32Array);
await S.ready;
ratios.forEach((r, i) => {
  const target = Math.floor((I.length / 3) * +r) * 3;
  let [o] = S.simplifyWithAttributes(I, P, 3, A, 5, [0.3, 0.3, 0.3, 1, 1], null, target, 0.02 + i * 0.03, ['Prune']);
  if (o.length > target * 1.4) [o] = S.simplifyWithAttributes(I, P, 3, A, 5, [0.3, 0.3, 0.3, 2, 2], null, target, 0.05 + i * 0.05, ['Prune', 'Permissive']);
  fs.writeFileSync(`${d}/o${i}`, Buffer.from(o.buffer, o.byteOffset, o.byteLength));
});
