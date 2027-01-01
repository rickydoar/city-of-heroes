// Renders every option in the game with the same camera and light.
// node dev/monster-options/capture.mjs <outDir> [baseUrl] [option ...]   (needs playwright-core and Chrome)
import { chromium } from 'playwright-core';
import fs from 'fs';
const [out = 'shots', base = 'http://127.0.0.1:5173', ...only] = process.argv.slice(2);
const ALL = ['ossuary', 'carapace', 'wildgrowth', 'cinderborn'];
fs.mkdirSync(out, { recursive: true });
const b = await chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'] });
const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
p.on('pageerror', (e) => console.log('page error:', e.message));
await p.addInitScript(() => { let s = 12345; Math.random = () => ((s = (s * 16807) % 2147483647) / 2147483647); });
await p.goto(`${base}/?manual&fixedres&freeze&nolock&god&ambient=0&level=3&powers=strength&quality=high&seed=1&time=16&overcast=0`, { timeout: 600000 });
await p.waitForFunction(() => window.__game, null, { timeout: 600000, polling: 1000 });
await p.evaluate(async () => { window.__stage = await import('/dev/monster-options/stage.ts'); await window.__stage.setup(); });
for (const id of only.length ? only : ALL) {
  await p.evaluate((id) => window.__stage.show(id), id);
  const f = `${out}/option-${ALL.indexOf(id) + 1}.png`;
  await p.screenshot({ path: f, timeout: 600000 }); console.log('wrote', f);
}
await b.close();
