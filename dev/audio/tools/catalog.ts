// Prints the sound catalog as Markdown. Usage: node dev/audio/tools/run.mjs catalog
import { DEFS } from '../../../src/audio/library';
import { FAMILIES } from '../../../src/audio/sounds/powers';

const STD = ['cast', 'impact', 'loop', 'charge', 'burst', 'ultimate'];
const out: string[] = [];
out.push('| Family | Signature extras |', '|---|---|');
for (const f of FAMILIES) {
  const ex = [...DEFS.values()].filter((d) => d.family === f && !STD.includes(d.name.split('.')[1]));
  out.push(`| \`${f}\` | ${ex.map((d) => `\`${d.name}\`${d.loop ? ' (loop)' : ''}: ${d.desc}`).join('<br>') || 'none'} |`);
}
const groups = new Map<string, string[]>();
for (const d of DEFS.values()) {
  if (d.cat === 'music' || d.family) continue;
  const g = d.name.split('.')[0];
  if (g === 'monster' && d.name.split('.').length === 3) continue;
  if (!groups.has(g)) groups.set(g, []);
  groups.get(g)!.push(`| \`${d.name}\` | ${d.desc}${d.loop ? ' (loop)' : ''} |`);
}
for (const [g, rows] of groups) {
  out.push('', `### ${g}`, '');
  if (g === 'monster') out.push('Voices: `monster.<small|medium|large|flyer>.<growl|roar|attack|hurt|death>`. Plain `monster.roar` picks medium.', '');
  out.push('| Name | Sound |', '|---|---|', ...rows);
}
console.log(out.join('\n'));
