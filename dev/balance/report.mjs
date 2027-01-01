// node dev/balance/report.mjs results.json [more.json ...]
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';

export const med = (a) => { if (!a.length) return NaN; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const avg = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : NaN);
const f = (x, d = 0) => (Number.isFinite(x) ? x.toFixed(d) : '-');
const uniq = (a) => [...new Set(a)];
const table = (head, rows) => {
  const all = [head, ...rows].map((r) => r.map(String));
  const w = head.map((_, i) => Math.max(...all.map((r) => r[i].length)));
  return all.map((r) => r.map((c, i) => (i ? c.padStart(w[i]) : c.padEnd(w[i]))).join('  ')).join('\n');
};

/** Fight length; unfinished fights are extrapolated from the health left. */
export const ttk = (r) => (r.won ? r.time : r.left !== undefined && r.left < 0.95 ? Math.min(r.time * 4, r.time / (1 - r.left)) : r.time * (r.left !== undefined ? 4 : 1));

export function cell(rs) {
  return { n: rs.length, ttk: med(rs.map(ttk)), taken: avg(rs.map((r) => r.taken)), low: avg(rs.map((r) => r.low)), deaths: rs.reduce((s, r) => s + r.deaths, 0), wins: rs.filter((r) => r.won).length, dps: med(rs.map((r) => r.dps)) };
}

export function synergyRows(data) {
  const rs = data.results.filter((r) => r.kind === 'synergy' && !r.error);
  return uniq(rs.map((r) => r.syn)).map((id) => {
    const on = rs.filter((r) => r.syn === id && !r.off), off = rs.filter((r) => r.syn === id && r.off);
    const a = avg(on.map((r) => r.dps)), b = avg(off.map((r) => r.dps));
    return { id, name: data.synergies?.find((s) => s.id === id)?.name ?? id, on: a, off: b, gain: a / b };
  }).sort((x, y) => y.gain - x.gain);
}

/** Walk the story using measured fight times and XP, filling level gates with side content. */
export function pace(data) {
  const acts = data.results.filter((r) => r.kind === 'activity' && !r.error);
  if (!acts.length) return null;
  const { chapters, curve } = data.tables;
  const side = acts.filter((r) => r.ch === undefined && r.won);
  const bosses = data.results.filter((r) => r.kind === 'boss' && !r.error);
  const near = (L) => { const d = Math.min(...side.map((r) => Math.abs(r.level - L))); return side.filter((r) => Math.abs(r.level - L) === d); };
  // Travel between objectives: about 400 m at a pace that grows with the hero's mobility.
  const travel = (L) => 45 - L * 0.4;
  const OVERHEAD = 1.3; // menus, talents, looking around
  let L = 1, t = 90, sides = 0; // origin sequence
  const rows = [];
  const gate = (need) => {
    let guard = 0;
    while (L < need && guard++ < 200) {
      const s = near(L);
      t += (avg(s.map((r) => r.time)) + travel(L)) * OVERHEAD;
      L += avg(s.map((r) => r.xp + (r.reward ?? 0) * 1.1)) + 0.05; // a few ambient kills on the way
      sides++;
    }
  };
  let first = 0;
  chapters.forEach((c, ch) => {
    const t0 = t, s0 = sides;
    c.steps.forEach((st, i) => {
      gate(st.level - 1);
      const r = acts.find((a) => a.ch === ch && a.stepIdx === i);
      const time = r ? r.time : 90;
      const killXp = r ? r.xp * curve[Math.min(59, st.level - 1)].kills / curve[Math.min(59, Math.floor(L) - 1)].kills : 0.5;
      t += (time + (ch + i ? travel(L) + 20 : 5)) * OVERHEAD;
      L += killXp;
      const next = c.steps[i + 1]?.level ?? c.boss - 1;
      const sp = data.tables.storyPay;
      L += (sp ? sp[Math.max(0, Math.min(sp.length - 1, Math.round((next - L + 5) * 10)))] : Math.min(1.6, Math.max(0.4, 0.5 + (next - L) * 0.6))) * 1.1;
      if (!ch && !i) first = t;
    });
    gate(c.boss - 2);
    const at = L;
    const bt = med(bosses.filter((b) => b.level === c.boss).map(ttk)) || 120;
    t += (bt + travel(L)) * OVERHEAD;
    L += curve[c.boss - 1].bossKill + (L > c.boss + 1 ? 0.5 : 1.2) * 1.1;
    L = Math.min(60, L);
    rows.push({ ch: ch + 1, title: c.title, minutes: (t - t0) / 60, total: t / 60, sides: sides - s0, atBoss: at, after: L });
  });
  return { rows, first, total: t / 60 };
}

/** Target median fight lengths in seconds. */
export const TARGETS = {
  boss: { 10: [40, 70], 20: [50, 90], 30: [60, 105], 40: [75, 125], 50: [90, 145], 60: [110, 175] },
  pack: { 20: [5, 8], 40: [5, 10], 60: [6, 12] },
};
export const TARGET_POWERS = ['strength', 'speed', 'gravity', 'energy', 'fire', 'lightning'];

export function targets(data) {
  const out = [`Median fight length. Bosses: ${TARGET_POWERS.join(', ')}. Packs: all twelve powers.`];
  let ok = 0, n = 0;
  for (const [kind, rows] of Object.entries(TARGETS)) for (const [l, [lo, hi]] of Object.entries(rows)) {
    const rs = data.results.filter((r) => r.kind === kind && r.level === +l && !r.error);
    const t = med(rs.map(ttk)), pass = t >= lo && t <= hi;
    n++; if (pass) ok++;
    out.push(`  ${(kind === 'boss' ? 'Boss' : 'Pack') + ' at level ' + l}: ${f(t, 1).padStart(6)} s   target ${lo}-${hi} s   ${pass ? 'inside' : t < lo ? 'TOO SHORT' : 'TOO LONG'}`);
  }
  out.push(`${ok} of ${n} inside target`);
  return out.join('\n');
}

export function report(data) {
  const R = data.results.filter((r) => !r.error);
  const of = (k) => R.filter((r) => r.kind === k);
  const out = [];
  const op = of('opening');
  if (op.length) {
    out.push('OPENING FIGHT (level 1, no talents)');
    out.push(table(['power', 'ttk s', 'taken %', 'low hp %', 'deaths', 'wins'], [...uniq(op.map((r) => r.power)).sort(), '*'].map((p) => {
      const c = cell(p === '*' ? op : op.filter((r) => r.power === p));
      return [p, f(c.ttk, 1), f(c.taken), f(c.low), c.deaths, `${c.wins}/${c.n}`];
    })));
  }
  const hits = of('hits');
  if (hits.length) {
    const lv = uniq(hits.map((r) => r.level)).sort((a, b) => a - b);
    out.push('\nBASIC ATTACKS TO KILL ONE MONSTER (attacks / seconds)');
    out.push(table(['power', ...lv.map((l) => 'L' + l)], [...uniq(hits.map((r) => r.power)).sort(), 'median'].map((p) => [p, ...lv.map((l) => { const rs = hits.filter((r) => r.level === l && (p === 'median' || r.power === p)); return `${f(avg(rs.map((r) => r.hits)), 1)}/${f(avg(rs.map((r) => r.time)), 1)}`; })])));
  }
  const tal = of('pack').filter((r) => r.talents);
  if (tal.length) {
    out.push('\nTALENTS (pack ttk with one talent and its prerequisites, against no talents)');
    for (const p of uniq(tal.map((r) => r.power)).sort()) {
      const rs = tal.filter((r) => r.power === p), base = avg(rs.filter((r) => !r.talent).map(ttk));
      const rows = uniq(rs.filter((r) => r.talent).map((r) => r.talent)).map((id) => { const x = rs.filter((r) => r.talent === id); return { id, t: avg(x.map(ttk)), taken: avg(x.map((r) => r.taken)) }; }).sort((a, b) => a.t - b.t);
      out.push(`${p} (none ${f(base, 1)}s): ` + rows.map((r) => `${r.id.split('.')[1]} ${f(r.t, 1)}s/${f(r.taken)}%`).join(', '));
    }
  }
  for (const k of ['pack', 'growth', 'group', 'elite', 'boss', 'dummy']) {
    const rs = of(k).filter((r) => !r.talents); if (!rs.length) continue;
    const lv = uniq(rs.map((r) => r.level)).sort((a, b) => a - b), ps = uniq(rs.map((r) => r.power)).sort();
    out.push(`\n${k.toUpperCase()} ${k === 'dummy' ? '(sustained dps, level-1 units)' : '(ttk s / damage taken % / deaths)'}`);
    const show = (c) => (!c.n ? '' : k === 'dummy' ? f(c.dps) : `${f(c.ttk)}/${f(c.taken)}${c.deaths ? '/' + c.deaths : ''}${c.wins < c.n && k !== 'boss' ? ` (${c.wins}/${c.n})` : ''}`);
    out.push(table(['power', ...lv.map((l) => 'L' + l)], [...ps, 'median'].map((p) => [p, ...lv.map((l) => show(cell(rs.filter((r) => r.level === l && (p === 'median' || r.power === p)))))])));
  }
  const fr = of('freeze');
  if (fr.length) out.push('\nFROST LANCES TO FREEZE\n' + fr.sort((a, b) => a.level - b.level).map((r) => `L${r.level}: ` + r.out.map((o) => `${o.kind} ${o.froze || (o.alive ? 'never' : 'died@' + o.shots)}`).join(', ')).join('\n'));
  const sy = synergyRows(data);
  if (sy.length) out.push('\nSYNERGIES (dps on a cluster with the synergy bought / with its cost spent in the trees)\n' + table(['synergy', 'with', 'without', 'gain'], sy.map((s) => [s.id, f(s.on), f(s.off), f(s.gain, 2) + 'x'])));
  const pc = pace(data);
  if (pc) {
    out.push('\nACTIVITIES\n' + table(['level', 'kind', 'power', 'time', 'xp lv', 'taken', 'deaths', 'result'], of('activity').sort((a, b) => a.level - b.level).map((r) => [r.level, r.act + (r.ch !== undefined ? '*' : ''), r.power, f(r.time), f(r.xp, 2), f(r.taken), r.deaths, r.won ? 'won' : r.reason || 'timeout'])));
    out.push(`\nPACING (first mission done at ${f(pc.first / 60, 1)} min)\n` + table(['chapter', 'min', 'total h', 'side acts', 'lvl at boss', 'lvl after'], pc.rows.map((r) => [`${r.ch} ${r.title}`, f(r.minutes), f(r.total / 60, 1), r.sides, f(r.atBoss, 1), f(r.after, 1)])));
  }
  const errs = data.results.filter((r) => r.error);
  if (errs.length) out.push(`\n${errs.length} failed jobs: ${errs[0].error}`);
  if (Object.keys(data.errors ?? {}).length) out.push('engine errors: ' + JSON.stringify(data.errors));
  return out.join('\n');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  for (const file of process.argv.slice(2)) console.log(`== ${file}\n` + report(JSON.parse(readFileSync(file, 'utf8'))));
}
