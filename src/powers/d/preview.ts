import type { GameContext } from '@/contracts';
import { Fx, type V3 } from './fx';

type Kept = { stop?: () => void; end?: () => void };
export interface PreviewApi { run(fn: (dt: number, t: number) => void): void; every(sec: number, fn: (i: number) => void, offset?: number): void; keep<T extends Kept>(x: T): T }
export type PreviewStop = (() => void) & { step?: (dt: number) => void };

/** Self-contained looping showcase with its own Fx. Uses wall-clock time while the host has ctx.time paused. */
export function previewLoop(ctx: GameContext, at: V3, build: (fx: Fx, c: V3, api: PreviewApi) => void): PreviewStop {
  const fx = new Fx(ctx); fx.quiet = true; fx.root.name = 'powersD.preview'; fx.sync = () => {};
  const c = at.clone();
  const floor = fx.floor(c.x, c.z, c.y + 2);
  if (Math.abs(floor - c.y) < 5) c.y = floor; else fx.floor = () => c.y;
  const kept: Kept[] = [];
  build(fx, c, {
    run: (fn) => { fx.run((dt, t) => { fn(dt, t); }); },
    every: (sec, fn, offset = 0) => { let i = 0; fx.run((_dt, t) => { while (t >= offset + i * sec) fn(i++); }); },
    keep: (x) => { kept.push(x); if (kept.length > 32) kept.shift(); return x; },
  });
  let last = performance.now(), lastCtx = ctx.time, alive = true, raf = 0;
  const tick = (now: number) => {
    if (!alive) return;
    const real = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
    const d = ctx.time - lastCtx; lastCtx = ctx.time;
    fx.update(d > 0 && d < 0.25 ? d : real);
    raf = requestAnimationFrame(tick);
  };
  if (typeof requestAnimationFrame !== 'undefined') raf = requestAnimationFrame(tick);
  const stop: PreviewStop = () => { if (!alive) return; alive = false; if (raf) cancelAnimationFrame(raf); for (const k of kept) { k.stop?.(); k.end?.(); } fx.dispose(); };
  stop.step = (dt) => { if (raf) cancelAnimationFrame(raf); if (alive) fx.update(dt); };
  return stop;
}
