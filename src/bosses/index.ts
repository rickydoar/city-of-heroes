import type * as THREE from 'three';
import { DAMAGE_TYPES, type BossSystem, type Entity, type GameContext, type GameModule, type MonsterInfo } from '@/contracts';
import { Boss, type BossDef } from './boss';
import { Fx, loadFx } from './fx';
import { loadModel } from './model';
import { MODELS } from './models';
import { ROSTER } from './roster';

export { ROSTER, Boss };
export type { BossDef };

export interface Bosses extends BossSystem, GameModule {
  /** Start downloading a boss model ahead of its spawn. */
  preload(kind: string): Promise<void>;
  get(kind: string): Boss | undefined;
  defs: BossDef[];
  fx: Fx;
}

const info = (d: BossDef): MonsterInfo => ({
  kind: d.kind, name: d.name, description: `${d.title}. ${d.mutation}. ${d.description}`, tier: d.tier, minLevel: d.level - 5, maxLevel: Math.min(60, d.level + 5),
  weaknesses: DAMAGE_TYPES.filter((t) => (d.resist[t] ?? 1) > 1), resistances: DAMAGE_TYPES.filter((t) => (d.resist[t] ?? 1) < 1),
  tags: ['boss', 'huge', ...d.tags], xp: d.xp,
  ...({ portrait: import.meta.env.BASE_URL + `bosses/${d.model}.webp` } as object),
});

export function pickBoss(level: number, kind?: string): BossDef {
  const exact = kind && ROSTER.find((d) => d.kind === kind || d.name.toLowerCase() === kind.toLowerCase());
  if (exact) return exact;
  return ROSTER.reduce((a, d) => (Math.abs(d.level - level) < Math.abs(a.level - level) ? d : a));
}

export async function createBosses(ctx: GameContext): Promise<Bosses> {
  await loadFx();
  const fx = new Fx(ctx); let list: Boss[] = [];
  const preload = (kind: string) => loadModel(MODELS[pickBoss(10, kind).model]).then(() => {});
  // warm the first boss in the background; the rest stream in as the player levels
  const warm = (lvl: number) => { for (const d of ROSTER) if (d.level <= lvl + 10 && d.level >= lvl - 5) preload(d.kind).catch(() => {}); };
  const offs = [ctx.events.on('level:up', (e) => warm(e.level)), ctx.events.on('game:phase', (e) => { if (e.phase === 'playing') warm(ctx.game?.state.level ?? 1); })];

  const despawn = () => { for (const b of list) b.remove(); list = []; fx.clear(); };
  return {
    catalog: ROSTER.map(info), defs: ROSTER, fx, preload,
    spawnBoss(p: THREE.Vector3, level: number, kind?: string): Entity {
      const d = pickBoss(level, kind); const b = new Boss(ctx, fx, d, p, Math.max(1, Math.round(level || d.level)));
      list.push(b);
      let told = false; const off = ctx.events.on('entity:spawned', (e) => { if (e.entity === b) told = true; });
      ctx.entities.add(b); off(); if (!told) ctx.events.emit('entity:spawned', { entity: b });
      ctx.events.emit('boss:spawned', { entity: b });
      return b;
    },
    get: (kind) => list.find((b) => b.kind === kind && b.alive),
    alive: () => list.filter((b) => b.alive),
    despawn,
    update(dt: number) {
      if (dt <= 0) return;
      for (const b of list) b.update(dt);
      if (list.some((b) => b.removed)) list = list.filter((b) => !b.removed);
      fx.update(dt);
    },
    dispose() { despawn(); fx.dispose(); offs.forEach((o) => o()); },
  };
}
