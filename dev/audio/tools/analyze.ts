// Offline check of every recipe: render time, loudness, NaNs. Optionally dumps WAVs.
// Usage: node dev/audio/tools/run.mjs analyze [filter] [outDir] [--synth]
import { node, pcm } from './node';
import { DEFS, renderFull, getDef } from '../../../src/audio/library';
import { RECORDED } from '../../../src/audio/sounds/recorded';
import { setPack, hasGroup, PACK_RATE } from '../../../src/audio/samples';
import { Rendered } from '../../../src/audio/dsp';

function wav(r: Rendered): Uint8Array {
  const n = r.ch[0].length, ch = r.ch.length;
  const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
  const str = (o: number, s: string) => [...s].forEach((c, i) => out.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF'); out.setUint32(4, 36 + n * ch * 2, true); str(8, 'WAVEfmt '); out.setUint32(16, 16, true); out.setUint16(20, 1, true); out.setUint16(22, ch, true);
  out.setUint32(24, r.sr, true); out.setUint32(28, r.sr * ch * 2, true); out.setUint16(32, ch * 2, true); out.setUint16(34, 16, true); str(36, 'data'); out.setUint32(40, n * ch * 2, true);
  for (let i = 0; i < n; i++) for (let c = 0; c < ch; c++) out.setInt16(44 + (i * ch + c) * 2, Math.max(-1, Math.min(1, r.ch[c][i])) * 32767, true);
  return new Uint8Array(out.buffer);
}

const [filter = '', out] = node.args;
getDef('synergy.fire+ice');
if (!node.args.includes('--synth')) {
  setPack('sfx', pcm('public/audio/sfx.mp3', PACK_RATE.sfx, 1), PACK_RATE.sfx);
  setPack('beds', pcm('public/audio/beds.mp3', PACK_RATE.beds, 2), PACK_RATE.beds);
  setPack('orch', pcm('public/audio/orch.mp3', PACK_RATE.orch, 1), PACK_RATE.orch);
}
for (const [n, r] of Object.entries(RECORDED)) {
  if (!DEFS.has(n)) { console.log('unknown sound', n); node.fail(); }
  for (const l of r.layers) if (!hasGroup(l.g)) { console.log('unknown sample group', n, l.g); node.fail(); }
}
let total = 0, bad = 0, bytes = 0;
const rows: { name: string; ms: number; line: string }[] = [];
for (const d of DEFS.values()) {
  if (filter && !d.name.includes(filter)) continue;
  const t0 = performance.now();
  const r = renderFull(d, 0).r;
  const ms = performance.now() - t0;
  total += ms;
  const x = r.ch[0];
  bytes += x.length * 4 * r.ch.length;
  let s = 0, nan = 0, zc = 0, dc = 0, maxRms = 0;
  const w = Math.floor(r.sr * 0.05);
  let acc = 0;
  for (let i = 0; i < x.length; i++) {
    const v = x[i];
    if (!Number.isFinite(v)) { nan++; continue; }
    s += v * v; dc += v; acc += v * v;
    if (i && (v > 0) !== (x[i - 1] > 0)) zc++;
    if (i % w === w - 1) { maxRms = Math.max(maxRms, Math.sqrt(acc / w)); acc = 0; }
  }
  const rms = Math.sqrt(s / x.length);
  const seam = d.loop ? Math.abs(x[0] - x[x.length - 1]) : 0;
  const flag = nan || rms < 0.005 || seam > 1.2 ? ' !!' : '';
  if (flag) bad++;
  const db = (v: number) => (20 * Math.log10(v + 1e-9)).toFixed(1).padStart(6);
  rows.push({ name: d.name, ms, line: `${d.name.padEnd(28)} ${ms.toFixed(0).padStart(5)}ms rms${db(rms)} loud${db(maxRms)} mix${db(maxRms * d.vol)} zcr${((zc / x.length) * r.sr / 2).toFixed(0).padStart(6)}${d.loop ? ' seam ' + seam.toFixed(2) : ''}${flag}` });
  if (out) node.write(`${out}/${d.name}.wav`, wav(r));
}
for (const r of rows) console.log(r.line);
console.log(`${rows.length} sounds, ${total.toFixed(0)} ms total, ${(bytes / 1e6).toFixed(1)} MB, ${bad} flagged`);
if (bad) node.fail();
