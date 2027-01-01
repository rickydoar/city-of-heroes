// Frame-stepped recorder for capture.mjs scripts.
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync } from 'node:fs';

export function recorder({ ev, shot }, name, fps = 30) {
  const dir = `/tmp/rec-${name}`; rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true });
  let n = 0;
  return {
    /** Advance `sec` seconds, optionally running `each` (JS, with `u` 0..1) before every frame. */
    async run(sec, each = '', speed = 1) {
      const N = Math.round(sec * fps);
      for (let i = 0; i < N; i++) {
        await ev(`{const g=__game,s=g.sim,u=${i / N}; ${each}; g.run(${speed / fps}, ${speed / fps});}`);
        await shot(`${dir}/${String(n++).padStart(5, '0')}.jpg`);
      }
    },
    frame: (i) => `${dir}/${String(i).padStart(5, '0')}.jpg`,
    get n() { return n; },
    save(out) { execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', `${dir}/%05d.jpg`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-crf', '20', '-movflags', '+faststart', out]); },
  };
}
