import { pack } from '@/powers/f';
import { testPower, testSynergy } from './test-battery';

export default (filter?: string) => {
  if (filter === 'list') {
    for (const p of pack.powers) {
      for (const a of p.abilities) console.log(`A ${a.id} | ${a.name} | ${a.kind} cd${a.cooldown} e${a.energy}`);
      for (const t of p.talents) console.log(`${t.branch} t${t.tier}${t.capstone ? '*' : ''} ${t.name}: ${t.description}`);
    }
    for (const s of pack.synergies) console.log(`S ${s.id} ${s.powers.join('+')} ${s.name}`);
    return [];
  }
  return [...pack.powers.flatMap((p) => testPower(p, console.log, filter)), ...(filter ? [] : pack.synergies.flatMap((s) => testSynergy(s, pack.powers)))];
};
