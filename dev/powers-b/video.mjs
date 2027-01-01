// Records showcase clips as JPEG frames. CLIPS=name:start:seconds[:folder],... FPS=24
// node dev/powers-b/capture.mjs dev/powers-b/video.mjs <out> 960 540 medium
import fs from 'node:fs';
import path from 'node:path';
export default async ({ page, ev, out }) => {
  const fps = +(process.env.FPS ?? 24), every = +(process.env.SHADOW_EVERY ?? 3);
  for (const spec of (process.env.CLIPS ?? 'singularity:0.6:4').split(',')) {
    const [name, start, len, folder = name] = spec.split(':');
    const dir = path.join(out, folder); fs.mkdirSync(dir, { recursive: true });
    await ev((n, s) => { const g = window.__game; g.scene(n, true); g.advance(s, 30); g.renderer.shadowMap.autoUpdate = false; }, name, +start);
    const t0 = Date.now(), n = Math.round(+len * fps);
    for (let i = 0; i < n; i++) {
      await ev((dt, sh) => { const g = window.__game; g.step(dt); g.renderer.shadowMap.needsUpdate = sh; g.render(); }, 1 / fps, i % every === 0);
      await page.screenshot({ path: path.join(dir, String(i).padStart(4, '0') + '.jpg'), type: 'jpeg', quality: 92, optimizeForSpeed: true });
      if (i % 12 === 0) console.log(name, i, '/', n, Math.round((Date.now() - t0) / (i + 1)), 'ms/frame');
    }
  }
};
