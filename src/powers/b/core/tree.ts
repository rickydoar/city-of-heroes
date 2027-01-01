import type * as THREE from 'three';
import type { AbilityDef, DamageType, GameContext, HeroAnim, PowerDef, PowerId, PowerRuntime, SlotId, SynergyDef, TalentNode } from '@/contracts';
import { getFx, type Fx, type Pal } from '../fx/fx';
import { icon } from './icons';
import { Kit, procs } from './kit';

export interface Act {
  id: string; name: string; desc: string; icon: string; cd: number; cost: number; range?: number; anim?: HeroAnim; slot?: SlotId;
  kind?: AbilityDef['kind'];
  /** Seconds a held ability may run. */
  maxDuration?: number;
  cast: (k: Kit) => boolean | void;
  hold?: (k: Kit, dt: number, t: number) => void;
  end?: (k: Kit, t: number) => void;
}
/** [id, name, icon, description, install | Act] ; an Act makes the node grant that ability. */
export type Node = [id: string, name: string, icon: string, desc: string, impl: ((k: Kit) => void) | Act | null];
export interface Branch { id: string; name: string; desc: string; nodes: Node[] }

export function kitOf(rt: PowerRuntime, pal: Pal, type: DamageType, pid: PowerId): Kit {
  let k = rt.state['powersB.kit'] as Kit | undefined;
  if (!k || k.disposed) { k = new Kit(rt, pal, type, pid); rt.state['powersB.kit'] = k; }
  return k;
}

export function ability(a: Act, prefix: string, powerId: PowerId | 'synergy', get: (rt: PowerRuntime) => Kit): AbilityDef {
  const id = `${prefix}.${a.id}`;
  const def: AbilityDef = {
    id, name: a.name, description: a.desc, powerId, icon: icon(a.icon), kind: a.kind ?? (a.hold ? 'hold' : 'instant'),
    cooldown: a.cd, energy: a.cost, range: a.range, preferredSlot: a.slot, anim: a.anim ?? 'castForward',
    activate(_ctx, rt) {
      const k = get(rt); k.commit(); k.ability = id; k.p.faceAim?.();
      const r = a.cast(k);
      if (r !== false) procs.set(id, (procs.get(id) ?? 0) + 1);
      return r;
    },
  };
  // Held abilities draw from the kit clock; sustain only keeps them fed.
  if (a.hold) {
    const key = 'hold.' + id;
    def.maxDuration = a.maxDuration ?? 10;
    const inner = def.activate;
    def.activate = (ctx, rt) => {
      const r = inner(ctx, rt); if (r === false) return r;
      const k = get(rt); let fed = 0;
      k.st[key]?.stop();
      k.st[key] = k.run((dt, t) => { fed += dt; if (fed > 0.5) { k.st[key] = null; a.end?.(k, t); return false; } k.ability = id; a.hold!(k, dt, t); });
      k.st[key + '.feed'] = () => { fed = 0; };
      return r;
    };
    def.sustain = (_c, rt) => { get(rt).st[key + '.feed']?.(); };
    def.release = (_c, rt, t) => { const k = get(rt); const l = k.st[key]; if (l) { k.st[key] = null; l.stop(); a.end?.(k, t); } };
  }
  return def;
}

export interface TreeDef {
  id: PowerId; name: string; tagline: string; desc: string; color: string; color2: string; type: DamageType; icon: string; pal: Pal;
  base?: Act; free: (k: Kit) => void; branches: Branch[];
  /** Shown by the UI when there is no base ability. */
  perk?: PowerDef['perk'];
  /** What each talent enhances: a base action or local ability id -> space-separated node ids. */
  enhances: Record<string, string>;
  view?: { distance: number; height: number };
  preview: (fx: Fx, at: THREE.Vector3, s: Stage) => void;
}

/** Layout for 10 nodes: two roots, two lanes that weave, merging into a capstone. */
const LAYOUT: { tier: number; col: number; req: number[]; pts?: number }[] = [
  { tier: 0, col: 0, req: [] }, { tier: 0, col: 1, req: [] },
  { tier: 1, col: 0, req: [0] }, { tier: 1, col: 1, req: [1] },
  { tier: 2, col: 0, req: [2], pts: 6 }, { tier: 2, col: 1, req: [3], pts: 6 },
  { tier: 3, col: 0, req: [4], pts: 12 }, { tier: 3, col: 1, req: [5], pts: 12 },
  { tier: 4, col: 0, req: [6, 7], pts: 18 }, { tier: 5, col: 0, req: [8], pts: 26 },
];

export function tree(d: TreeDef): PowerDef {
  const get = (rt: PowerRuntime) => kitOf(rt, d.pal, d.type, d.id);
  const abilities: AbilityDef[] = [], talents: TalentNode[] = [];
  const installs: [string, (k: Kit) => void][] = [];
  const acts = new Set(d.branches.flatMap((b) => b.nodes.flatMap((n) => (n[4] && typeof n[4] === 'object' ? [n[4].id] : []))));
  const enh = new Map<string, string>();
  for (const [what, ids] of Object.entries(d.enhances)) for (const id of ids.split(' ')) enh.set(id, acts.has(what) ? `${d.id}.${what}` : what);
  if (d.base) abilities.push(ability(d.base, d.id, d.id, get));
  d.branches.forEach((b, bi) => b.nodes.forEach(([id, name, ic, desc, impl], i) => {
    const L = LAYOUT[i], nid = `${d.id}.${id}`;
    const n: TalentNode = { id: nid, name, description: desc, branch: b.id, tier: L.tier, col: bi * 2 + L.col, maxRank: 1, icon: icon(ic) };
    if (L.req.length) n.requires = L.req.map((r) => `${d.id}.${b.nodes[r][0]}`);
    if (L.pts) n.requiresPoints = L.pts;
    if (i === 9) n.capstone = true;
    if (enh.has(id)) n.enhances = enh.get(id);
    if (impl && typeof impl === 'object') { const a = ability(impl, d.id, d.id, get); abilities.push(a); n.grants = a.id; n.icon = a.icon; }
    else if (impl) installs.push([id, impl]);
    talents.push(n);
  }));
  return {
    id: d.id, name: d.name, tagline: d.tagline, description: d.desc, color: d.color, color2: d.color2, damageType: d.type, icon: icon(d.icon),
    branches: d.branches.map((b) => ({ id: b.id, name: b.name, description: b.desc })),
    baseAbility: d.base ? `${d.id}.${d.base.id}` : '', abilities, talents,
    perk: d.base ? undefined : d.perk, previewDistance: d.view?.distance, previewHeight: d.view?.height,
    install(rt) {
      const k = get(rt);
      d.free(k);
      for (const [id, f] of installs) if (k.has(id)) { k.cur = id; f(k); k.cur = ''; }
      k.commit();
    },
    preview: (ctx, at) => stage(ctx, at, d.preview),
  };
}

export function synergy(id: string, name: string, powers: PowerId[], ic: string, desc: string, pal: Pal, type: DamageType,
  o: { act?: Omit<Act, 'id' | 'name' | 'desc' | 'icon'>; install?: (k: Kit) => void; pts?: number }): SynergyDef {
  const get = (rt: PowerRuntime) => {
    // Several synergies may share one runtime.
    const key = 'powersB.syn.' + id;
    let k = rt.state[key] as Kit | undefined;
    if (!k || k.disposed) { k = new Kit(rt, pal, type, powers[0]); k.id = k.ability = 'syn.' + id; rt.state[key] = k; k.m = Math.max(k.m, 0.5); k.s = 1 + k.m * 1.3; }
    return k;
  };
  return {
    id: 'syn.' + id, name, description: desc, powers, requiresPoints: o.pts ?? 5, icon: icon(ic),
    ability: o.act ? ability({ ...o.act, id, name, desc, icon: ic, slot: 'synergy1' }, 'syn', 'synergy', get) : undefined,
    install: (rt) => { const k = get(rt); k.cur = 'syn_' + id; o.install?.(k); k.cur = ''; k.commit(); },
  };
}

// ---------- preview staging ----------
export interface Stage {
  at: THREE.Vector3;
  /** Point relative to the stage: x right, y up, z toward the default front (-z is away). */
  p(x: number, y: number, z: number): THREE.Vector3;
  every(period: number, f: (i: number) => void, offset?: number): void;
  loop(f: (dt: number, t: number) => void): void;
  after(s: number, f: () => void): void;
  keep<T extends { remove(): void }>(o: T): T;
  onEnd(f: () => void): void;
}
function stage(ctx: GameContext, at: THREE.Vector3, build: TreeDef['preview']) {
  const fx = getFx(ctx), o = at.clone();
  // Face the layout toward the preview camera, which may sit on any side.
  const cam = ctx.camera?.position, yaw = cam && Math.hypot(cam.x - o.x, cam.z - o.z) > 1 ? Math.atan2(cam.x - o.x, cam.z - o.z) : 0, cs = Math.cos(yaw), sn = Math.sin(yaw);
  const ends: (() => void)[] = []; let dead = false;
  const quiet = <T>(f: () => T): T => { const m = fx.muted; fx.muted = true; try { return f(); } finally { fx.muted = m; } };
  const s: Stage = {
    at: o, p: (x, y, z) => o.clone().set(o.x + x * cs + z * sn, o.y + y, o.z - x * sn + z * cs),
    every(period, f, offset = 0) { let i = 0, n = offset; const l = fx.loop((_dt, t) => { if (t >= n) { n += period; quiet(() => f(i++)); } }); ends.push(l.stop); },
    loop(f) { ends.push(fx.loop((dt, t) => quiet(() => f(dt, t))).stop); },
    after(t, f) { const l = fx.later(t, () => { if (!dead) quiet(f); }); ends.push(l.stop); },
    keep(x) { ends.push(() => x.remove()); return x; },
    onEnd(f) { ends.push(f); },
  };
  quiet(() => build(fx, o, s));
  return () => { dead = true; for (const e of ends) e(); };
}
