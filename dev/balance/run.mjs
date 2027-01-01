// Usage: node dev/balance/run.mjs [suite,...] [--powers a,b] [--levels 1,10] [--seeds 3] [--workers 6] [--out file.json] [--root dir] [--job '{...}'] [--eval file.js] [--nosyn]
// Suites: targets, opening, pack, growth, hits, talents, group, elite, boss, dummy, synergy, freeze, pace, all (default: group,elite)
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { launch, ROOT, serve, sleep } from './browser.mjs';
import { report, targets, TARGETS, TARGET_POWERS } from './report.mjs';

const args = process.argv.slice(2);
const opt = (k, d) => { const i = args.indexOf('--' + k); return i >= 0 ? args[i + 1] : d; };
const ALL = ['opening', 'group', 'elite', 'boss', 'dummy', 'synergy', 'freeze', 'pace'];
let suites = (args[0] && !args[0].startsWith('--') ? args[0] : 'group,elite').split(',');
if (suites[0] === 'all') suites = ALL;
const seeds = Number(opt('seeds', 3));
const workers = Number(opt('workers', Math.max(1, Math.min(6, availableParallelism() - 1))));
const out = resolve(opt('out', join(ROOT, 'dev/balance/out/results.json')));
const root = resolve(opt('root', ROOT));
if (root !== ROOT) cpSync(join(ROOT, 'dev/balance'), join(root, 'dev/balance'), { recursive: true, filter: (s) => !s.includes('/out') });

const STUBS = 'world,landmarks,landmarks2,landmarks3,citylight,nature,destruction,detail,audio,hero,ui';
const QUERY = `?manual&fixedres&freeze&nohud&nolock&ambient=0&events=0&nosite&quality=low&seed=1&level=1&powers=strength&stub=${STUBS}`;

const server = await serve(root);
const within = (p, s) => Promise.race([p, sleep(s * 1000).then(() => { throw new Error('timeout'); })]);
const boot = async (tries = 3) => {
  const b = await launch();
  try {
    await b.open(server.url + '/' + QUERY, 90);
    b.info = await within(b.ev(`import('/dev/balance/sim.ts').then(async (m) => { window.__sim = m; return m.init(); })`), 60);
    return b;
  } catch (e) { b.close(); if (tries <= 1) throw e; return boot(tries - 1); }
};

const first = await boot();
if (opt('eval')) { console.log(await first.ev(readFileSync(opt('eval'), 'utf8'))); console.log(first.logs.join('\n')); first.close(); await server.close(); process.exit(0); }
const { powers: allPowers, synergies, talents } = first.info;
const tables = await first.ev('__sim.tables()');
const powers = opt('powers') ? opt('powers').split(',') : allPowers;
const levels = opt('levels', '1,10,20,40,60').split(',').map(Number);
const bossLevels = opt('bosses', '10,20,30,40,50,60').split(',').map(Number);
const limit = opt('limit') ? Number(opt('limit')) : undefined;
const S = (n = seeds) => Array.from({ length: n }, (_, i) => i + 1 + Number(opt('seed0', 0)));

const jobs = [];
if (opt('job')) jobs.push(...[].concat(JSON.parse(opt('job'))));
else for (const s of suites) {
  if (s === 'opening') for (const power of powers) for (const seed of S(seeds * 2)) jobs.push({ kind: 'opening', power, level: 1, seed });
  if (s === 'group' || s === 'elite') for (const level of levels) for (const power of powers) for (const seed of S()) jobs.push({ kind: s, power, level, seed, limit, build: opt('build', 'solo') });
  if (s === 'pack' || s === 'hits' || s === 'growth') for (const level of opt('levels', '1,3,6,10').split(',').map(Number)) for (const power of powers) for (const seed of S(s === 'hits' ? 2 : seeds)) jobs.push({ kind: s, power, level, seed, limit, build: opt('build', s === 'pack' ? 'campaign' : 'solo') });
  if (s === 'talents') for (const power of powers) {
    // Every talent reachable in the first few levels, alone with its prerequisites.
    const level = Number(opt('talentLevel', 6)), all = talents[power];
    const path = (id, acc = new Set()) => { if (acc.has(id)) return acc; for (const r of all.find((n) => n.id === id)?.req ?? []) path(r, acc); return acc.add(id); };
    for (const seed of S(Math.min(seeds, 2))) {
      jobs.push({ kind: 'pack', power, level, seed, talents: [] });
      for (const n of all) if (n.pts < level) { const t = [...path(n.id)]; if (t.length <= level) jobs.push({ kind: 'pack', power, level, seed, talents: t, talent: n.id }); }
    }
  }
  if (s === 'targets') {
    for (const power of TARGET_POWERS) for (const level of Object.keys(TARGETS.boss).map(Number)) jobs.push({ kind: 'boss', power, level, seed: 1, build: 'campaign' });
    for (const power of allPowers) for (const level of Object.keys(TARGETS.pack).map(Number)) for (const seed of S(3)) jobs.push({ kind: 'pack', power, level, seed, build: 'campaign' });
  }
  if (s === 'dummy') for (const level of levels) for (const power of powers) jobs.push({ kind: 'dummy', power, level, seed: 1, limit: limit ?? 40 });
  if (s === 'boss') for (const level of bossLevels) for (const power of powers) for (const seed of S(Number(opt('bossSeeds', 1)))) jobs.push({ kind: 'boss', power, level, seed, limit, build: opt('build', 'campaign') });
  if (s === 'freeze') for (const level of [1, 10, 20, 40, 60]) jobs.push({ kind: 'freeze', power: 'ice', level, seed: 1 });
  if (s === 'synergy') for (const y of synergies) {
    if (opt('syn') && !opt('syn').split(',').some((k) => y.id.includes(k))) continue;
    // `off` spends the same points in the trees, so the gain is what the purchase is worth.
    const level = Number(opt('synLevel', y.powers.length > 2 ? 30 : 20));
    for (const seed of S(Math.min(seeds, 2))) for (const off of [false, true]) jobs.push({ kind: 'synergy', power: y.powers[0], powers: y.powers, build: 'even', level, seed, syn: y.id, off, limit: 24 });
  }
  if (s === 'pace') {
    const sample = opt('powers') ? powers : ['strength', 'fire', 'lightning', 'gravity'];
    tables.chapters.forEach((c, ch) => c.steps.forEach((st, stepIdx) => jobs.push({ kind: 'activity', power: sample[(ch + stepIdx) % sample.length], level: st.level, seed: 1, build: 'campaign', ch, stepIdx })));
    for (const level of [5, 15, 25, 35, 45, 55]) ['clear', 'nests', 'rampage', 'purge'].forEach((act, i) => jobs.push({ kind: 'activity', power: sample[(i + level) % sample.length], level, seed: 2, build: 'campaign', act }));
  }
}
// `--nosyn` measures builds that skip synergies and put those points in their trees.
if (args.includes('--nosyn')) for (const j of jobs) j.off = true;
// Longest jobs first.
jobs.sort((a, b) => (b.kind === 'boss') - (a.kind === 'boss') || b.level - a.level);

const results = []; const errors = {}; const logs = new Set();
let next = 0, done = 0; const t0 = Date.now();
const save = () => { mkdirSync(dirname(out), { recursive: true }); writeFileSync(out, JSON.stringify({ tables, synergies, errors, results })); };
const work = async (b) => {
  let n = 0;
  try {
    b ??= await boot();
    while (next < jobs.length) {
      const j = jobs[next++];
      const t1 = Date.now();
      try {
        results.push(await within(b.ev(`__sim.run(${JSON.stringify(j)})`), Number(opt('timeout', j.kind === 'boss' || j.kind === 'activity' ? 240 : 90))));
      } catch (e) {
        results.push({ ...j, error: String(e.message).slice(0, 400) }); console.error('job failed', JSON.stringify(j), String(e.message).slice(0, 400));
        if (/timeout|closed/.test(e.message)) { b.close(); b = await boot(); n = 0; }
      }
      if (Date.now() - t1 > 40000 || args.includes('--verbose')) console.error(`${((Date.now() - t1) / 1000).toFixed(1)}s ${JSON.stringify(j)}`);
      if (++done % 20 === 0) { process.stderr.write(`${done}/${jobs.length} ${((Date.now() - t0) / 1000).toFixed(0)}s\n`); save(); }
      if (++n >= 80 && next < jobs.length) { await retire(b); b = await boot(); n = 0; }
    }
  } finally { if (b) await retire(b); }
};
const retire = async (b) => {
  try { for (const [k, v] of Object.entries(await within(b.ev('__sim.errors()'), 10))) errors[k] = (errors[k] ?? 0) + v; } catch { /* gone */ }
  b.logs.forEach((l) => logs.add(l)); b.close();
};
await Promise.all(Array.from({ length: Math.min(workers, Math.max(1, jobs.length)) }, (_, i) => work(i ? undefined : first)));
save();
console.log(suites[0] === 'targets' ? targets({ results }) : report({ tables, synergies, errors, results }));
if (logs.size) console.log([...logs].slice(0, 8).join('\n'));
console.log(`${results.length} fights in ${((Date.now() - t0) / 1000).toFixed(0)}s -> ${out}`);
await server.close();
process.exit(0);
