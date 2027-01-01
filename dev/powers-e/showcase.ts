// Scripted shots used for capture. Open ?shot=<name> or drive window.__game.showcase.
import type { PowerId } from '@/contracts';
import { getVfx } from '@/powers/e/vfx/core';
import type { Stub } from './stub';

type V = [number, number, number];
interface Shot { title: string; power: PowerId; points: number; nodes?: string[]; len: number; cam: [V, V]; cam2?: [V, V]; n?: number; dist?: number; spread?: number; cues: [number, (s: Stub) => void][] }
const cast = (id: string, hold?: number) => (s: Stub) => { s.cast(id, hold); };
const rep = (id: string, t0: number, n: number, gap: number): Shot['cues'] => Array.from({ length: n }, (_, i) => [t0 + i * gap, cast(id)]);

export const SHOTS: Record<string, Shot> = {
  bolt: { title: 'Energy Blast · Power Bolt (0 points)', power: 'energy', points: 0, len: 2.2, cam: [[2.6, 1.8, 3.6], [-0.4, 1.4, -10]], dist: 12, cues: rep('energy.bolt', 0.2, 4, 0.45) },
  barrage: { title: 'Energy Blast · Full Barrage', power: 'energy', points: 40, len: 2.6, cam: [[4, 2.2, 5], [0, 1.8, -12]], dist: 16, n: 7, spread: 2.5, cues: rep('energy.bolt', 0.2, 5, 0.42) },
  torrent: { title: 'Energy Blast · Energy Torrent', power: 'energy', points: 30, len: 3.4, cam: [[6, 1.8, 3], [-1, 1.8, -10]], cam2: [[7, 2.4, 0], [-1, 1.8, -11]], dist: 16, cues: [[0.2, cast('energy.torrent', 2.4)]] },
  burst: { title: 'Energy Blast · Explosive Blast', power: 'energy', points: 30, len: 3, cam: [[5, 2.2, 2], [0, 2.6, -15]], dist: 16, n: 6, cues: [[0.2, cast('energy.burst')]] },
  siege: { title: 'Energy Blast · Siege Cannon', power: 'energy', points: 40, len: 3, cam: [[9, 2.5, 2], [0, 2, -14]], dist: 20, cues: [[0.2, cast('energy.blast', 1.2)]] },
  nova: { title: 'Energy Blast · Supernova', power: 'energy', points: 40, len: 5, cam: [[16, 5, 24], [0, 7, 0]], cam2: [[40, 14, 58], [0, 10, 0]], dist: 10, n: 9, spread: 3, cues: [[0.2, cast('energy.nova')]] },
  siphon: { title: 'Dark Manipulation · Siphon (0 points)', power: 'shadow', points: 0, len: 2.2, cam: [[3.5, 1.8, 3], [-0.5, 1.3, -8]], dist: 9, cues: rep('shadow.siphon', 0.2, 3, 0.65) },
  grasp: { title: 'Dark Manipulation · Grasping Shadows', power: 'shadow', points: 12, len: 3, cam: [[6, 3, 1], [0, 1.2, -11]], dist: 11, n: 5, spread: 2, cues: [[0.2, cast('shadow.grasp')]] },
  colossus: { title: 'Dark Manipulation · Colossal Grasp', power: 'shadow', points: 40, len: 3.6, cam: [[14, 6, 10], [0, 5, -18]], dist: 18, n: 7, spread: 2.5, cues: [[0.2, cast('shadow.grasp')]] },
  titan: { title: 'Dark Manipulation · Dread Titan', power: 'shadow', points: 40, len: 3.6, cam: [[10, 3, 16], [0, 8, -8]], dist: 10, n: 6, spread: 2.5, cues: [[0.2, cast('shadow.pall')]] },
  night: { title: 'Dark Manipulation · Devouring Night', power: 'shadow', points: 40, len: 8, cam: [[18, 5, 10], [0, 8, -20]], cam2: [[12, 6, 12], [0, 8, -20]], dist: 20, n: 8, spread: 3, cues: [[0.2, cast('shadow.devouringNight')]] },
  maw: { title: 'Synergy · Void Maw', power: 'shadow', points: 30, len: 5.4, cam: [[12, 5, 6], [0, 5, -16]], dist: 16, n: 7, spread: 2.5, cues: [[0.2, cast('syn.voidMaw')]] },
  eclipse: { title: 'Synergy · Eclipse', power: 'energy', points: 30, len: 7, cam: [[10, 3, 22], [0, 13, -24]], dist: 24, n: 8, spread: 3, cues: [[0.2, cast('syn.eclipse')]] },
  lance: { title: 'Synergy · Lightspeed Lance', power: 'energy', points: 30, len: 2.8, cam: [[9, 3, 8], [0, 2, -25]], dist: 20, n: 6, cues: [[0.2, cast('syn.lightspeedLance')]] },
  frost: { title: 'Synergy · Frozen Night', power: 'shadow', points: 30, len: 4.4, cam: [[12, 7, 14], [0, 1, -4]], dist: 8, n: 8, spread: 3, cues: [[0.2, cast('syn.frozenNight')]] },
  nightfall: { title: 'Synergy · Nightfall', power: 'shadow', points: 30, len: 4, cam: [[14, 20, 14], [0, 10, -22]], dist: 40, n: 6, cues: [[0.2, cast('syn.nightfall')]] },
};

export function createShowcase(s: Stub) {
  let cur: Shot | null = null, t = 0, i = 0;
  const lerp = (a: V, b: V, u: number) => a.map((x, k) => x + (b[k] - x) * u);
  return {
    names: Object.keys(SHOTS),
    start(name: string) {
      const sh = (cur = SHOTS[name]); t = 0; i = 0;
      s.reset(); const f = getVfx(s.ctx); f.clear(); f.update(0.016);
      s.cfg.godMode = true; s.cfg.infiniteEnergy = true;
      s.preset(sh.power, sh.points, Math.max(1, sh.points));
      const tg = s.spawnTargets(sh.n ?? 5, { distance: sh.dist ?? 12, spread: sh.spread, healthMult: 500 });
      s.aimAt(tg[0]); s.setCamera(...sh.cam); s.step(1 / 30, 3);
      return { title: sh.title, len: sh.len };
    },
    step(dt: number) {
      if (!cur) return;
      t += dt;
      while (i < cur.cues.length && cur.cues[i][0] <= t) cur.cues[i++][1](s);
      if (cur.cam2) { const u = Math.min(1, t / cur.len), e = u * u * (3 - 2 * u); s.setCamera(lerp(cur.cam[0], cur.cam2[0], e), lerp(cur.cam[1], cur.cam2[1], e)); }
      s.step(dt);
    },
  };
}
