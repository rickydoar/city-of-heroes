import type { AbilityDef, DamageType, GameContext, HeroAnim, PowerDef, PowerId, PowerRuntime, SlotId, SynergyDef, TalentNode, Vec3 } from '@/contracts';
import type { El } from '../fx/recipes';
import { K } from './kit';
import { icon } from './icons';

export interface AbSpec {
  id: string; name: string; desc: string; icon: string; cd: number; cost: number; range?: number; slot?: SlotId; anim?: HeroAnim;
  kind?: AbilityDef['kind'];
  cast?: (k: K, s: any) => boolean | void;
  hold?: (k: K, dt: number, t: number, s: any) => void;
  release?: (k: K, t: number, s: any) => void;
  /** Max sustain seconds; afterwards `release` logic in `stop` runs once. */
  max?: number;
  /** Longest sustain any talent allows; reported to the game as maxDuration. */
  maxCap?: number;
  stop?: (k: K, t: number, s: any) => void;
}
/** [id, name, description, install | granted ability] */
export type NodeSpec = [string, string, string, ((k: K) => void) | { grant: string; fn?: (k: K) => void }, string?];
export interface BranchSpec { id: string; name: string; desc: string; icon: string; nodes: NodeSpec[] }
/** What each node enhances: a base action category or a short ability id. */
export type EnhMap = Record<string, string>;
const BASE_ENH = new Set(['melee', 'throw', 'jump', 'dodge', 'sprint', 'defense', 'passive']);

export const kitFor = (rt: PowerRuntime): K => rt.state.k as K;

export function makeAbility(a: AbSpec, prefix: string, powerId: PowerId | 'synergy'): AbilityDef {
  const id = `${prefix}.${a.id}`;
  const kind = a.kind ?? 'instant';
  const get = (rt: PowerRuntime) => (rt.state['ab:' + id] ??= {});
  const finish = (k: K, s: any, t: number) => { if (s.__done) return; s.__done = true; a.stop?.(k, t, s); };
  const def: AbilityDef = {
    id, name: a.name, description: a.desc, powerId, icon: icon(a.icon), kind, cooldown: a.cd, energy: a.cost, range: a.range, preferredSlot: a.slot, anim: a.anim,
    activate(_ctx, rt) {
      const k = kitFor(rt); if (!k || k.disposed) return false;
      const s: any = (rt.state['ab:' + id] = { __done: false });
      k.ab = id; k.cur = '';
      if (a.anim) k.pl.avatar?.play(a.anim, kind === 'instant' ? { duration: 0.5 } : { hold: true });
      k.pl.faceAim?.();
      const r = a.cast?.(k, s);
      if (r === false) { k.pl.avatar?.stop(a.anim); return false; }
      const aim = k.aim(a.range ?? 60);
      k.combatT = k.now;
      k.fire('cast', { ab: id, p: aim.p, target: aim.e });
      if (kind !== 'instant') k.onDispose(() => finish(k, s, 0));
      return true;
    },
  };
  if (kind !== 'instant') {
    if (a.max) def.maxDuration = a.maxCap ?? a.max;
    def.sustain = (_c, rt, dt, t) => {
      const k = kitFor(rt), s = get(rt); if (!k || s.__done || k.disposed) return;
      k.ab = id; k.cur = '';
      if (a.max && t > (s.max ?? a.max)) { finish(k, s, t); k.pl.avatar?.stop(a.anim); k.ctx.events.emitAny('ability:end', { abilityId: id }); return; }
      a.hold?.(k, dt, t, s);
    };
    def.release = (_c, rt, t) => {
      const k = kitFor(rt), s = get(rt); if (!k || k.disposed) return;
      k.ab = id; k.cur = '';
      k.pl.avatar?.stop(a.anim);
      finish(k, s, t); a.release?.(k, t, s);
    };
  }
  return def;
}

// 10-node branch layout: [tier, col, requires(idx), points]
const LAYOUT: [number, number, number[], number][] = [
  [0, 1, [], 0],
  [1, 0, [0], 0], [1, 2, [0], 0],
  [2, 0, [1], 4], [2, 2, [2], 4],
  [3, 0, [3], 8], [3, 1, [1], 8], [3, 2, [4], 8],
  [4, 1, [6], 14],
  [5, 1, [8], 24],
];

export interface PowerSpec {
  id: PowerId; name: string; tagline: string; desc: string; color: string; color2: string; type: DamageType; icon: string;
  abilities: AbSpec[]; base: string; branches: BranchSpec[]; enh: EnhMap;
  install: (k: K) => void;
  preview: (ctx: GameContext, at: Vec3) => () => void;
}

export function makePower(p: PowerSpec): PowerDef {
  const talents: TalentNode[] = [];
  const fns: [string, (k: K) => void][] = [];
  const abilities = p.abilities.map((a) => makeAbility(a, p.id, p.id));
  p.branches.forEach((b, bi) => {
    if (b.nodes.length !== 10) throw new Error(`${p.id}.${b.id}: expected 10 nodes`);
    b.nodes.forEach(([nid, name, description, impl, ic], i) => {
      const [tier, col, req, pts] = LAYOUT[i];
      const id = `${p.id}.${nid}`;
      const n: TalentNode = { id, name, description, branch: b.id, tier, col: bi * 3 + col, maxRank: 1, icon: icon(ic ?? b.icon) };
      if (req.length) n.requires = req.map((r) => `${p.id}.${b.nodes[r][0]}`);
      if (pts) n.requiresPoints = pts;
      if (i === 9) n.capstone = true;
      if (typeof impl === 'function') {
        fns.push([id, impl]);
        const e = p.enh[nid];
        if (!e) throw new Error(`${id}: no enhances category`);
        n.enhances = BASE_ENH.has(e) ? e : `${p.id}.${e}`;
      }
      else { n.grants = `${p.id}.${impl.grant}`; n.icon = abilities.find((a) => a.id === n.grants)!.icon; if (impl.fn) fns.push([id, impl.fn]); }
      talents.push(n);
    });
  });
  // An enhancement is only useful once its ability is unlocked.
  const byId = new Map(talents.map((t) => [t.id, t]));
  const anc = (t: TalentNode): string[] => (t.requires ?? []).flatMap((r) => [r, ...anc(byId.get(r)!)]);
  for (const t of talents) {
    const g = talents.find((x) => x.grants && x.grants === t.enhances);
    if (g && !anc(t).includes(g.id)) t.requires = [...(t.requires ?? []), g.id];
  }
  return {
    id: p.id, name: p.name, tagline: p.tagline, description: p.desc, color: p.color, color2: p.color2, damageType: p.type, icon: icon(p.icon),
    branches: p.branches.map((b) => ({ id: b.id, name: b.name, description: b.desc })),
    baseAbility: p.base ? `${p.id}.${p.base}` : '', abilities, talents,
    install(rt) {
      const k = new K(rt, p.id); rt.state.k = k;
      p.install(k);
      for (const [id, fn] of fns) if (rt.has(id)) { k.cur = id; try { fn(k); } catch (e) { console.error('[powersC] install', id, e); } k.cur = ''; }
      k.start();
    },
    preview: p.preview, previewDistance: 17, previewHeight: 3.5,
  };
}

export function makeSynergy(s: { id: string; name: string; desc: string; powers: PowerId[]; icon: string; el: El; req?: number; ab?: Omit<AbSpec, 'id' | 'name' | 'desc' | 'icon'>; install?: (k: K) => void }): SynergyDef {
  const def: SynergyDef = { id: `syn.${s.id}`, name: s.name, description: s.desc, powers: s.powers, requiresPoints: s.req ?? 5, icon: icon(s.icon) };
  if (s.ab) def.ability = makeAbility({ slot: 'synergy1', ...s.ab, id: s.id, name: s.name, desc: s.desc, icon: s.icon }, 'syn', 'synergy');
  def.install = (rt) => {
    const k = new K(rt, `syn.${s.id}`, s.el, s.powers[0]); k.ownsHits = false; rt.state.k = k;
    // Averaged mastery tops out at 0.75 for pairs and 0.5 for triples.
    k.m = Math.min(1, Math.max(0.5, (k.m * s.powers.length) / 1.5)); k.s = 0.75 + k.m * 1.25;
    k.cur = def.id; s.install?.(k); k.cur = '';
    k.start();
  };
  return def;
}
