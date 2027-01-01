// Captures synergies of packs A and B in the real game at 4 PM.
// node dev/powers-a/synergy-capture.mjs <out dir> [names] [--root dir] [--video] [--fps 20] [--size 960x540] [--q medium] [--at 0.5,1]
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { launch, ROOT, serve } from '../balance/browser.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const out = args[0], root = resolve(opt('root', ROOT));
if (root !== ROOT) cpSync(join(ROOT, 'dev/powers-a/synergy-stage.ts'), join(root, 'dev/powers-a/synergy-stage.ts'));
const [width, height] = opt('size', '960x540').split('x').map(Number);
mkdirSync(out, { recursive: true });
const server = await serve(root), b = await launch({ width, height });
const save = (f, img) => writeFileSync(f, Buffer.from(img.split(',')[1], 'base64'));
try {
  await b.open(`${server.url}/?manual&fixedres&freeze&nohud&nolock&god&ambient=0&events=0&time=16&seed=7&level=40&powers=strength&quality=${opt('q', 'medium')}`);
  await b.ev(`import('/dev/powers-a/synergy-stage.ts').then((m) => { window.__s = m; })`);
  const spot = opt('spot'), sun = opt('sun', 'undefined');
  console.log(JSON.stringify(await b.ev(`__s.init(${spot ? `[${spot}]` : 'undefined'}, ${sun})`)));
  const names = args[1] && !args[1].startsWith('--') ? args[1].split(',') : await b.ev('__s.names()');
  for (const n of names) {
    const t0 = Date.now(), s = await b.ev(`__s.stage('${n}')`);
    if (args.includes('--video')) {
      const fps = +opt('fps', 20), dir = join(out, n); mkdirSync(dir, { recursive: true });
      const len = +opt('len', s.len);
      for (let i = 0; i < Math.round(len * fps); i++) save(join(dir, `${String(i).padStart(4, '0')}.jpg`), await b.ev(`__s.frame(${1 / fps})`));
    } else {
      const shots = opt('at') ? opt('at').split(',').map(Number) : s.shots;
      for (const [i, at] of shots.entries()) save(join(out, `${n}_${i}.jpg`), await b.ev(`__s.advance(${at})`));
    }
    console.log(n, JSON.stringify(s.ok), Date.now() - t0, 'ms', JSON.stringify(await b.ev('__s.info()')));
    if (b.logs.length) { console.log([...new Set(b.logs)].join('\n')); b.logs.length = 0; }
  }
} catch (e) { console.error(e, b.logs.join('\n')); process.exitCode = 1; }
b.close(); await server.close();
process.exit(process.exitCode ?? 0);
