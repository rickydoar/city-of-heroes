// Records the showcase reel in the real city. Run through capture.mjs with the engine page (see engine.mjs).
// ONLY=slam,fly limits the scenes; STILLS=dir saves one frame per scene; FPS sets the frame rate.
import { writeFileSync, mkdirSync, rmSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

export default async ({ ev }) => {
  await ev(`import('/dev/powers-a/engine-driver.ts').then(() => __a.ready())`);
  const list = await ev('__a.reel.list()'), fps = +(process.env.FPS ?? 24);
  const save = (f, img) => writeFileSync(f, Buffer.from(img.split(',')[1], 'base64'));
  const dir = process.env.STILLS ?? process.env.FRAMES ?? '/tmp/powers-a-reel';
  if (!process.env.STILLS) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  let n = 0;
  for (const k of process.env.ONLY ? process.env.ONLY.split(',') : Object.keys(list).filter((k) => k !== 'cover')) {
    if (process.env.STILLS) { save(`${dir}/${k}.png`, await ev(`__a.reel.still('${k}', ${process.env.T ?? 'undefined'}, 'image/png')`)); continue; }
    await ev(`__a.reel.start('${k}')`);
    for (let i = 0; i < Math.round(list[k][0] * fps); i++) save(`${dir}/${String(n++).padStart(5, '0')}.jpg`, await ev(`__a.reel.step(${1 / fps})`));
    console.log(k, n);
  }
  if (!process.env.STILLS) execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', `${dir}/%05d.jpg`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', process.env.OUT ?? '/tmp/powers-a.mp4']);
  console.log('engine errors:', JSON.stringify(await ev('__game.errors?.()')));
};
