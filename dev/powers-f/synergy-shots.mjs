// Captures the synergies of packs F and G in the real game at 4 PM from the gameplay camera.
// node dev/powers-f/synergy-shots.mjs stills|video <out> [ids,...] [--root dir]
// Env: W H Q FPS AT=x,y,z,yaw LEVEL HP ACTIVE
import { cpSync, mkdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { launch, ROOT, serve } from '../balance/browser.mjs';

const args = process.argv.slice(2);
const ri = args.indexOf('--root'); const root = ri >= 0 ? resolve(args.splice(ri, 2)[1]) : ROOT;
const [mode, out, list] = args;
if (root !== ROOT) cpSync(join(ROOT, 'dev/powers-f/synergy-stage.ts'), join(root, 'dev/powers-f/synergy-stage.ts'));
const W = +(process.env.W ?? 1280), H = +(process.env.H ?? 720), Q = process.env.Q ?? 'medium', fps = +(process.env.FPS ?? 24);
const AT = process.env.AT ?? (mode === 'scout' ? '' : '1246.3,8.86,-24.9,-0.691'); // a sunlit downtown street
mkdirSync(out, { recursive: true });
const server = await serve(root);
const b = await launch({ width: W, height: H });
const save = (f, d) => writeFileSync(f, Buffer.from(d.split(',')[1], 'base64'));
try {
  await b.open(`${server.url}/?manual&fixedres&freeze&nohud&nolock&god&ambient=0&events=0&seed=7&time=16&level=50&powers=lightning,ice&quality=${Q}&stub=audio`);
  const ids = await b.ev(`import('/dev/powers-f/synergy-stage.ts').then(() => __syn.init())`);
  if (mode === 'scout') {
    const c = await b.ev(`__syn.scout(${AT})`);
    console.log(JSON.stringify(c, null, 0).replaceAll('},{', '},\n{'));
    for (let i = 0; i < Math.min(c.length, +(list ?? 6)); i++) { await b.ev(`__syn.go(${c[i].x},${c[i].y},${c[i].z},${c[i].yaw})`); save(`${out}/s${i}.jpg`, await b.ev('__syn.look()')); }
  } else {
    await b.ev(`__syn.go(${AT})`);
    const opt = JSON.stringify({ level: +(process.env.LEVEL ?? 50), hp: +(process.env.HP ?? 6), active: !!process.env.ACTIVE });
    for (const id of list ? list.split(',') : ids) {
      const t0 = Date.now();
      const [name, times] = id.split('@');
      const s = await b.ev(`__syn.begin('${name}', ${opt})`);
      if (!s.active) console.log('NOT ACTIVE', name);
      if (mode === 'stills') {
        for (const t of times ? times.split('+').map(Number) : s.stills) save(`${out}/${name}_${t}.jpg`, await b.ev(`__syn.still(${t})`));
      } else {
        const dir = `${out}/${name}`; mkdirSync(dir, { recursive: true });
        let k = 0;
        for (const [a, z] of s.clip) {
          await b.ev(`__syn.advance(${a})`);
          for (let i = 0; i < Math.round((z - a) * fps); i++) save(`${dir}/${String(k++).padStart(4, '0')}.jpg`, await b.ev(`__syn.frame(${1 / fps})`));
        }
        writeFileSync(`${dir}/title.txt`, s.name);
        execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-framerate', String(fps), '-i', `${dir}/%04d.jpg`, '-vf', `drawtext=text='${s.name}':x=28:y=24:fontsize=${Math.round(H / 24)}:fontcolor=white:box=1:boxcolor=black@0.45:boxborderw=10`, '-c:v', 'libx264', '-crf', '20', '-pix_fmt', 'yuv420p', `${out}/${name}.mp4`]);
      }
      console.log(name, ((Date.now() - t0) / 1000).toFixed(1) + 's', JSON.stringify(await b.ev('__syn.stats()')));
      while (b.logs.length) console.log('  log:', b.logs.shift());
    }
  }
} catch (e) { console.error(e, b.logs.join('\n')); process.exitCode = 1; }
b.close(); await server.close();
process.exit(process.exitCode ?? 0);
