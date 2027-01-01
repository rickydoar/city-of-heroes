import { Animator, type AnimInput } from '@/monsters/anim';
import { CREATURES, creatureLook } from '@/monsters/creatures';
import { initNoise, loadDetails } from '@/monsters/material';
import { CreatureModel, loadModel, loadModelAt } from '@/monsters/model';
import { DEFS } from '@/monsters/roster';

export const input = (o: Partial<AnimInput> = {}): AnimInput => ({ speed: 0, scale: 1, turn: 0, strafe: 0, lookYaw: 0, lookPitch: 0, act: 'none', actT: 0, windup: 0.5, pose: 'normal', vy: 0, enraged: 0, ...o });

export async function spawn(kind: string, o: { draft?: boolean; variant?: boolean; low?: boolean } = {}) {
  initNoise(); await loadDetails();
  const asset = o.draft ? await loadModelAt(kind, `/dev/monsters/sculpt/.draft/${kind}/model`, `?v=${Date.now()}`) : await loadModel(kind);
  const def = DEFS.get(kind)!;
  const look = CREATURES[kind] ? creatureLook(def, asset.meta.look, o.variant ? def.variants?.[0] : undefined) : asset.meta.look;
  const m = new CreatureModel(asset, look, o.low); m.u.uSeed.value = 3.7;
  return { m, an: new Animator(m), def };
}

export function pose(an: Animator, o: Partial<AnimInput> = {}, t = 1.2) {
  const I = input(o); an.t = 2; an.phase = 0;
  const meta = an.m.asset.meta;
  if (meta.rig === 'flyer') an.t = (Math.PI * 8 + 1.2) / (meta.flapRate ?? 9) - t; // end with the wings raised
  for (let i = 0; i < t * 30; i++) an.update(1 / 30, I);
}
