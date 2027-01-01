import { writeFileSync } from 'node:fs';
// URL=http://127.0.0.1:5181/dev/powers-a/tools/bake.html# node capture.mjs tools/bake.mjs
export default async ({ ev }) => {
  const n = +(process.env.N ?? 64);
  for (let i = 0; i < n; i++) {
    const seq = Math.floor(i / 16), f = i % 16;
    const t0 = Date.now();
    await ev(`__game.frame(${i}, ${seq + 1}, ${process.env.N ? i / n : f / 15})`);
    if (i % 8 === 0) console.log(i, Date.now() - t0);
  }
  for (const o of [0, 1]) writeFileSync(`/tmp/smoke${o}.png`, Buffer.from((await ev(`__game.out(${o})`)).split(',')[1], 'base64'));
};
