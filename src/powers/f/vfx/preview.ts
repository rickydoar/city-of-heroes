import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { getFx, type Fx, type Handle, type ShapeOpts } from './fx';

/** An Fx facade whose timers, shapes, ribbons and lights can all be torn down at once. */
function scopedFx(fx: Fx) {
  const s = Object.create(fx) as Fx;
  const offs = new Set<() => void>(), live = new Set<Handle>();
  let dead = false;
  s.run = (fn) => {
    const off = fx.run((dt, t) => { if (dead || fn(dt, t) === false) { offs.delete(off); return false; } });
    offs.add(off); return off;
  };
  for (const m of ['decal', 'shell', 'beam', 'cloud', 'crystal'] as const) {
    (s as any)[m] = (...args: any[]) => {
      const o: ShapeOpts = { ...args[args.length - 1] };
      if (o.fadeOut !== undefined) o.fadeOut = Math.min(o.fadeOut, 1);
      if (o.life !== undefined && o.life !== Infinity) o.life = Math.min(o.life, 3.5);
      args[args.length - 1] = o;
      const h: Handle = (fx as any)[m](...args);
      live.add(h);
      if (live.size > 150) for (const x of live) if (!x.alive) live.delete(x);
      return h;
    };
  }
  s.simGroup = (p, life, parts, drive, fo) => { const h = fx.simGroup(p, life, parts, drive, fo); live.add(h); return h; };
  s.pillar = (...a) => { const h = fx.pillar(...a); live.add(h); return h; };
  s.ribbon = (...a) => { const off = fx.ribbon(...a); offs.add(off); return off; };
  s.light = (p, c, str = 1, range = 15, life = 0.3) => {
    const l = fx.light(p, c, Math.min(str, 2), Math.min(range, 14), life);
    if (l) { const off = () => l.release(); offs.add(off); if (life !== Infinity) fx.after(life, () => offs.delete(off)); }
    return l;
  };
  s.flash = (p, c, size = 3, life, i) => fx.flash(p, c, Math.min(size, 3), life, Math.min(i ?? 3, 2.5));
  s.distort = (p, r, st = 1, life) => fx.distort(p, Math.min(r, 6), Math.min(st, 1), life);
  s.rubble = (p, n, sp = 10, size = 0.25, fl) => fx.rubble(p, n * 0.3, Math.min(sp, 5), Math.min(size, 0.1), fl);
  s.burst = (p, o) => {
    const cap = (v: number | [number, number] | undefined, m: number) => v === undefined ? v : typeof v === 'number' ? Math.min(v, m) : [Math.min(v[0], m), Math.min(v[1], m)] as [number, number];
    fx.burst(p, { ...o, speed: cap(o.speed, 10), size: cap(o.size, o.kind === 'smoke' ? 1 : o.kind === 'ember' ? 0.05 : 0.5) });
  };
  return { fx: s, kill: () => { dead = true; offs.forEach((o) => o()); offs.clear(); live.forEach((h) => { if (h.alive) h.stop(0); }); live.clear(); } };
}

const previews = new WeakMap<Fx, { n: number; q: boolean; a: boolean }>();

/** Scoped, quiet effect stage for the power select screen. */
export function openPreview(ctx: GameContext) {
  const root = getFx(ctx);
  const st = previews.get(root) ?? { n: 0, q: root.quiet, a: root.autoClock };
  st.n++; previews.set(root, st);
  root.quiet = true; root.autoClock = true;
  const { fx, kill } = scopedFx(root);
  let done = false;
  // The select camera can sit on any side; lay the scene out across its view.
  const right = new THREE.Vector3(1, 0, 0).applyQuaternion(ctx.camera.quaternion).setY(0);
  if (right.lengthSq() < 1e-3) right.set(1, 0, 0); right.normalize();
  const place = (at: THREE.Vector3) => (x: number, y: number, z: number) => new THREE.Vector3(at.x + right.x * x - right.z * z, at.y + y, at.z + right.z * x + right.x * z);
  return { fx, place, end: () => { if (done) return; done = true; kill(); if (--st.n === 0) { root.quiet = st.q; root.autoClock = st.a; previews.delete(root); } } };
}
