// Review and portrait captures for remade creatures. Needs playwright-core (or PLAYWRIGHT=<path to it>) and Chrome.
//   node dev/monsters/sculpt/shoot.mjs sheet <kind> [out.png] [--draft] [--v] [--lod=1] [--q=act=bite&t=0.6]
//   node dev/monsters/sculpt/shoot.mjs portrait <kind> [...]
//   node dev/monsters/sculpt/shoot.mjs street <kind,kind> [out.png] [--draft] [--v]
import fs from 'fs';
import path from 'path';
import { fileURLToPath, pathToFileURL } from 'url';
const pw = await import(process.env.PLAYWRIGHT ? pathToFileURL(path.resolve(process.env.PLAYWRIGHT, 'index.mjs')).href : 'playwright-core');
const args = process.argv.slice(2), flag = (f) => args.includes('--' + f), opt = (f) => args.find((a) => a.startsWith(`--${f}=`))?.slice(f.length + 3);
const [mode, ...rest] = args.filter((a) => !a.startsWith('--'));
const base = process.env.BASE || 'http://127.0.0.1:5173';
const here = path.dirname(fileURLToPath(import.meta.url));
const b = await pw.chromium.launch({ executablePath: process.env.CHROME || '/usr/bin/google-chrome-stable', args: ['--no-sandbox', '--use-gl=angle', '--use-angle=gl-egl', '--ignore-gpu-blocklist'] });
const open = async (url, w, h, ready = '__ready') => {
  const p = await b.newPage({ viewport: { width: w, height: h } });
  p.on('pageerror', (e) => { console.log('page error:', e.message); process.exitCode = 1; });
  p.on('console', (m) => { if (m.type() === 'error') console.log('console:', m.text()); });
  await p.goto(base + url, { timeout: 600000 });
  await p.waitForFunction((r) => window[r], ready, { timeout: ready === '__game' ? 600000 : 120000, polling: 500 });
  return p;
};
const extra = (flag('draft') ? '&draft' : '') + (flag('v') ? '&v' : '') + (opt('lod') ? `&lod=${opt('lod')}` : '');
const save = async (p, f) => { fs.mkdirSync(path.dirname(path.resolve(f)), { recursive: true }); await p.screenshot({ path: f, timeout: 600000 }); console.log('wrote', f); };
try {
  if (mode === 'sheet') {
    const n = rest[0].split(',').length, custom = opt('q');
    const p = await open(`/dev/monsters/sculpt/view.html?k=${rest[0]}${extra}${custom ? '&still&' + custom : '&sheet'}`, custom ? 1280 : 1600, custom ? 800 : 800 * n);
    await save(p, rest[1] || `/tmp/monster-models/${rest[0]}-sheet.png`);
  } else if (mode === 'portrait') {
    for (const k of rest) {
      const p = await open(`/dev/monsters/sculpt/view.html?k=${k}&portrait`, 256, 256);
      const f = path.resolve(here, `../../../public/monsters/portraits/${k}.webp`);
      fs.writeFileSync(f, Buffer.from((await p.evaluate(() => window.__png)).split(',')[1], 'base64')); console.log('wrote', f); await p.close();
    }
  } else if (mode === 'street') {
    const p = await open('/?manual&fixedres&freeze&nolock&god&ambient=0&level=3&powers=strength&quality=high&seed=1&time=16&overcast=0', 1600, 900, '__game');
    await p.evaluate(async ([k, o]) => { const S = await import('/dev/monsters/sculpt/stage.ts'); await S.setup(); await S.show(k, o); }, [rest[0].split(','), { draft: flag('draft'), variant: flag('v') }]);
    await save(p, rest[1] || `/tmp/monster-models/${rest[0]}-street.png`);
  } else { console.log('usage: shoot.mjs sheet|portrait|street ...'); process.exitCode = 1; }
} finally { await b.close(); }
