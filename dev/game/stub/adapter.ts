import * as THREE from 'three';
import type { GameContext, MissionSystem, Objective } from '@/contracts';

/** Harness-only stand-in for the missions module. */
export function stubMissions(ctx: GameContext) {
  const g = ctx.game; let t = -1, done: (() => void) | null = null, on = false, count = 0; let extra: Objective[] = [];
  const off = (x: number, z: number) => ctx.world.startPoint.clone().add(new THREE.Vector3(x, 0, z));
  const next = () => {
    const pos = off(-130, -260 - count * 20);
    g.state.objectives = [{ id: 'm' + count, title: 'Hold the Waterfront', description: 'Defeat the creatures in the plaza', position: pos, kind: 'main', level: g.state.level, progress: 0, total: 6 },
      { id: 'e' + count, title: 'Nest Outbreak', description: 'Destroy the nest before it spreads', position: off(-200, 500), kind: 'event', level: g.state.level, timeLeft: 95 }];
  };
  ctx.events.on('entity:killed', (e) => {
    const o = g.state.objectives[0]; if (!on || !o || e.target.team !== 'monster') return;
    o.progress = (o.progress ?? 0) + 1;
    if (o.progress >= (o.total ?? 1)) { const xp = 120; ctx.events.emit('challenge:completed', { id: o.id, title: o.title, xp }); g.addXp(xp, o.title); count++; next(); }
  });
  const api: MissionSystem & { update(dt: number): void; reset(): void; skip(): void } = {
    playOrigin: () => new Promise<void>((r) => { done = r; t = 0; ctx.player.teleport(ctx.world.startPoint.clone()); ctx.events.emitAny('cinematic', { title: 'The Embarcadero', sub: 'San Francisco' }); ctx.events.emitAny('story:line', { who: 'Dispatch', text: 'Stub origin sequence. Hold Enter to skip.' }); }),
    skip() { if (t >= 0) t = 99; },
    start(resumed) { on = true; if (!resumed) count = 0; next(); extra = (['Sky Trial', 'Gauntlet', 'Bounty Hunt', 'Last Stand'] as const).map((title, i) => ({ id: 'c' + i, title, description: 'Repeatable challenge.', position: off(-300 - i * 250, (i % 2 ? 1 : -1) * 200 - i * 80), kind: 'challenge', level: g.state.level })); },
    reset() { on = false; t = -1; done = null; extra = []; },
    serialize: () => ({ count }), restore: (d: any) => { count = d?.count ?? 0; },
    markers: () => (on ? [...g.state.objectives, ...extra] : []),
    update(dt) {
      if (t >= 0) {
        const b = t; t += dt;
        if (b < 4 && t >= 4) { g.setPhase('origin'); ctx.player.controlEnabled = false; ctx.render.fx.flash(0x88ff88, 0.8, 1.5); }
        if (t >= 6) { t = -1; const r = done; done = null; r?.(); }
      }
      if (on && g.state.phase === 'playing') for (const o of g.state.objectives) if (o.timeLeft !== undefined) o.timeLeft = Math.max(0, o.timeLeft - dt);
    },
  };
  return api;
}
