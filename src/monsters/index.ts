import type { GameContext, GameModule, MonsterSystem } from '@/contracts';
import { bindSceneLight, initNoise, loadDetails } from './material';
import { preload } from './monster';
import { ROSTER } from './roster';
import { Monsters } from './system';

export async function createMonsters(ctx: GameContext): Promise<MonsterSystem & GameModule> {
  initNoise(); bindSceneLight(ctx.render);
  const level = Number(ctx.params?.get('level')) || (ctx.params?.has('showcase') ? 60 : 1);
  const first = ROSTER.filter((d) => level >= d.min && level <= d.max).slice(0, 4);
  await Promise.all([loadDetails(), ...first.map((d) => preload(d.kind))].map((p) => p.catch((e) => console.warn('[monsters]', e))));
  return new Monsters(ctx);
}
