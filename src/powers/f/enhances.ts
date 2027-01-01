import type { PowerId, TalentNode } from '@/contracts';

const BASE = new Set(['melee', 'throw', 'jump', 'dodge', 'sprint', 'defense', 'passive']);

/** What each talent builds on: a base action, a category, or one of the power's abilities. */
const MAP: Partial<Record<PowerId, Record<string, string>>> = {
  lightning: {
    bolt: 'chain fork static skyhook feedback ricochet judgement',
    lance: 'aftershock',
    ball: 'seeker magnet mitosis',
    storm: 'eye supercell tempest',
    coil: 'grid siphon',
    melee: 'staticCling fists lunge meteor',
    throw: 'charged maglev',
    dodge: 'blink',
    jump: 'jolt ride',
    sprint: 'sprint',
    defense: 'faraday defib',
    passive: 'overload squall relay riptide livewire cars cityGrid avatar',
  },
  radiation: {
    neutrinoBolt: 'residue scatter infection flash',
    irradiate: 'enervate sickness boil critical vitrify exclusion',
    gammaBeam: 'penetrate vent',
    atomicBlast: 'secondary thermonuclear',
    metabolism: 'fever',
    melee: 'fists haze discharge drop rush brute',
    throw: 'hotHands',
    jump: 'leap crater',
    dodge: 'choking',
    sprint: 'trail',
    defense: 'backscatter callus flareUp purge undying',
    passive: 'hotMetal carrier overdose radiotroph emitter',
  },
};

export function tagEnhancements(pid: PowerId, nodes: TalentNode[]) {
  const of = new Map<string, string>();
  for (const [what, ids] of Object.entries(MAP[pid] ?? {})) for (const id of ids.split(' ')) of.set(`${pid}.${id}`, BASE.has(what) ? what : `${pid}.${what}`);
  for (const n of nodes) { const e = of.get(n.id); if (e) n.enhances = e; }
  return nodes;
}
