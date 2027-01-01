import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { getFx, PAL, type Fx } from './fx/fx';

/** Loops a short showcase on its own clock, since no power runtime ticks effects on the select screen. */
function loop(ctx: GameContext, period: number, beats: [number, (fx: Fx) => void][], tick?: (fx: Fx, t: number, dt: number) => void) {
  const fx = getFx(ctx); fx.quiet = true;
  let seen = ctx.time, still = 0, t = 0, i = 0, last = performance.now(), raf = 0;
  const frame = (now: number) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now; t += dt;
    while (i < beats.length && beats[i][0] <= t) beats[i++][1](fx);
    tick?.(fx, t, dt);
    if (t > period) { t = 0; i = 0; }
    if (ctx.time !== seen) { seen = ctx.time; still = 0; fx.sync(); } else if ((still += dt) > 0.25) fx.update(dt);
    raf = requestAnimationFrame(frame);
  };
  raf = requestAnimationFrame(frame);
  return () => { cancelAnimationFrame(raf); fx.clear(); fx.quiet = false; };
}
const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);

/** Horizontal direction across the view, since the preview camera may pick any side. */
function across(ctx: GameContext, at: Vec3) { const d = ctx.camera.position.clone().sub(at).setY(0).normalize(); return V(-d.z, 0, d.x); }

export function strengthPreview(ctx: GameContext, at: Vec3) {
  const c = at.clone().add(V(0, 1.4, 0));
  return loop(ctx, 6, [
    [0.3, (fx) => fx.phys.strike(c, across(ctx, at), 1.4, 0.8)],
    [0.7, (fx) => fx.phys.strike(c, across(ctx, at).negate(), 1.6, 0.8)],
    [1.3, (fx) => fx.phys.slam(at, 9, 0.8)],
    [3.6, (fx) => fx.phys.gust(c, across(ctx, at), 14, 0.4, 1)],
  ]);
}

export function flightPreview(ctx: GameContext, at: Vec3) {
  const pos = (t: number) => at.clone().add(V(Math.cos(t * 2.2) * 5, 3 + Math.sin(t * 1.3) * 1.2, Math.sin(t * 2.2) * 5));
  const fx = getFx(ctx), trails = [fx.vaporTrail(0.15, 0.9, 0.7), fx.vaporTrail(0.15, 0.9, 0.7)];
  return loop(ctx, 5, [
    [0.2, (f) => f.phys.dustRing(at, 6, 16, { a: 0.5 })],
    [2.5, (f) => { const p = pos(2.5); f.sonicBoom(p, pos(2.6).sub(p).normalize(), 3.5, PAL.flight); }],
  ], (f, t, dt) => {
    const p = pos(t), side = p.clone().sub(at).setY(0).normalize().multiplyScalar(0.5);
    trails[0].push(p.clone().add(side)); trails[1].push(p.clone().sub(side));
    f.phys.wakeLine(pos(t - dt), p, 0.4, { a: 0.25, life: 1 });
  });
}
