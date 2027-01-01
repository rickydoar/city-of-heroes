import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { getFx, PAL, type Fx } from './fx/fx';

/** Loops a short showcase on its own clock, since no power runtime ticks effects on the select screen. */
function loop(ctx: GameContext, period: number, beats: [number, (fx: Fx) => void][], tick?: (fx: Fx, t: number, dt: number) => void) {
  const fx = getFx(ctx); fx.quiet = true;
  let t = 0, i = 0, last = performance.now(), raf = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now; t += dt;
    while (i < beats.length && beats[i][0] <= t) beats[i++][1](fx);
    tick?.(fx, t, dt);
    if (t > period) { t = 0; i = 0; }
    fx.update(dt);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => { cancelAnimationFrame(raf); fx.clear(); fx.quiet = false; };
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

export function strengthPreview(ctx: GameContext, at: Vec3) {
  const c = at.clone().add(V(0, 1.2, 0)), f = V(0, 0, 1);
  return loop(ctx, 6, [
    [0.3, (fx) => fx.phys.strike(c.clone().add(V(0.3, 0, 1)), f, 1, 0.5)],
    [0.7, (fx) => fx.phys.strike(c.clone().add(V(-0.3, 0, 1)), f, 1.2, 0.6)],
    [1.3, (fx) => fx.phys.slam(at, 7, 0.8)],
  ]);
}

export function flightPreview(ctx: GameContext, at: Vec3) {
  const pos = (t: number) => at.clone().add(V(Math.cos(t * 2.2) * 4, 2.5 + Math.sin(t * 1.3), Math.sin(t * 2.2) * 4));
  return loop(ctx, 5, [
    [0.2, (fx) => fx.phys.dustRing(at, 5, 16, { a: 0.4 })],
    [2.5, (fx) => { const p = pos(2.5); fx.sonicBoom(p, pos(2.6).sub(p).normalize(), 3, PAL.flight); }],
  ], (fx, t, dt) => fx.phys.wakeLine(pos(t - dt), pos(t), 0.35, { a: 0.3, life: 1 }));
}
