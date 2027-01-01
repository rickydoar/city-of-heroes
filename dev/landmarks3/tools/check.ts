// Headless sanity check of every model: triangle counts, build time, NaNs, chunk consistency.
// npx rolldown dev/landmarks3/tools/check.ts -f esm -o /tmp/lm3check.mjs && node /tmp/lm3check.mjs
import { Builder } from '../../../src/landmarks3/builder';
import { ColliderSet } from '../../../src/landmarks3/collision';
import { GEO } from '../../../src/landmarks3/types';
import { DEFS } from '../../../src/landmarks3/models';

let bad = 0;
const fail = (id: string, msg: string) => { bad++; console.log(`  FAIL ${id}: ${msg}`); };
for (const def of DEFS) {
  const row: string[] = [];
  const names: string[][] = [];
  for (const lod of [2, 1, 0]) {
    const b = new Builder(lod, (x, z) => x * 0.03 + z * 0.02);
    const t = performance.now();
    def.build(b, GEO[def.id]);
    row.push(`lod${lod} ${(b.idx.n / 3000).toFixed(1)}k/${Math.round(performance.now() - t)}ms`);
    for (let i = 0; i < b.pos.n; i++) if (!Number.isFinite(b.pos.a[i])) { fail(def.id, `NaN vertex at lod${lod}`); break; }
    const used = new Set<number>();
    for (let i = 0; i < b.msc.n; i += 4) used.add(b.msc.a[i]);
    names[lod] = b.chunks.filter((c) => used.has(c.id)).map((c) => c.name);
    if (lod === 2) {
      row.push(`${b.chunks.length - 1} chunks, ${b.colliders.length} colliders, ${b.lights.length} lights`);
      for (const c of b.chunks) for (const s of c.supports) if (!b.chunks.some((q) => q.name === s)) fail(def.id, `unknown support ${s}`);
      for (const c of b.colliders) if (![c.cx, c.cz, c.hx, c.hz, c.y0, c.y1, c.sx, c.sz, c.gable, c.rot].every(Number.isFinite) || c.hx <= 0 || c.hz <= 0) { fail(def.id, `bad collider in ${b.chunks[c.chunk].name}`); break; }
      const set = new ColliderSet(b.colliders);
      const w = b.colliders.find((c) => c.walk);
      if (!w || set.floor(w.cx, w.cz, 1e4) === null) fail(def.id, 'no walkable floor');
      if (w && !set.raycast(w.cx, 1000, w.cz, 0, -1, 0, 2000, { t: 0, nx: 0, ny: 0, nz: 0, c: null })) fail(def.id, 'raycast missed');
    } else {
      const miss = names[lod].filter((n) => !names[2].includes(n));
      if (miss.length) console.log(`  note ${def.id}: lod${lod} chunks without lod2 geometry: ${miss.join(',')}`);
    }
  }
  console.log(def.id.padEnd(15), row.join('  '));
}
if (bad) throw new Error(`${bad} problems`);
