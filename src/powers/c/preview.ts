import type * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { hub } from './core/world';
import { D, Fx, P, R, V, WHITE, easeOut, rnd, type Shape } from './fx/fx';
import { PAL, curtain, embers, explosion, flash, groundFx, orb, pillar, shockRing, trailFx, type El } from './fx/recipes';

interface Stage { fx: Fx; at: Vec3; o: object; after(t: number, f: () => void): void; run(f: (dt: number, t: number) => boolean | void): void; keep(s: Shape): Shape; add<T extends THREE.Object3D>(m: T): T; p(x: number, y: number, z: number): Vec3; shoot(a: Vec3, b: Vec3, el: El, dur: number, size: number, arc: number, end: () => void, obj?: THREE.Object3D): void }

function stage(ctx: GameContext, at: Vec3, period: number, script: (s: Stage) => void) {
  const h = hub(ctx), fx = h.fx, o = {};
  const shapes: Shape[] = [], objs: THREE.Object3D[] = [];
  // Author layouts facing +Z and turn them toward wherever the host put its camera.
  const cp = ctx.camera?.position, yaw = cp && Math.hypot(cp.x - at.x, cp.z - at.z) > 1 ? Math.atan2(cp.x - at.x, cp.z - at.z) : 0, cy = Math.cos(yaw), sy = Math.sin(yaw);
  const quiet = <T>(f: () => T): T => { const q = fx.quiet; fx.quiet = true; try { return f(); } finally { fx.quiet = q; } };
  const clear = () => { fx.clearOwner(o); shapes.splice(0).forEach((s) => s.kill()); objs.splice(0).forEach((m) => fx.root.remove(m)); };
  const s: Stage = {
    fx, at: at.clone(), o,
    after: (t, f) => { fx.after(t, () => quiet(f), o); },
    run: (f) => { fx.run((dt, t) => quiet(() => f(dt, t)), o); },
    keep: (sh) => { shapes.push(sh); return sh; },
    add: (m) => { fx.root.add(m); objs.push(m); return m; },
    p: (x, y, z) => V(at.x + x * cy + z * sy, at.y + y, at.z - x * sy + z * cy),
    shoot(a, b, el, dur, size, arc, end, obj) {
      const sh = obj ? null : s.keep(orb(fx, a, el, size * 0.6)); if (obj) s.add(obj);
      const tr = fx.trail(el === 'fire' ? WHITE : PAL[el].a, size * 0.6, 0.3, el === 'fire' ? R.fire : R.soft, 1);
      s.run((dt, t) => {
        const u = Math.min(1, t / dur), p = a.clone().lerp(b, u); p.y += Math.sin(u * Math.PI) * arc;
        if (sh) sh.mesh.position.copy(p); if (obj) { obj.position.copy(p); obj.rotation.x += dt * 5; }
        tr.push(p); trailFx(fx, p, el, size * 1.4, dt);
        if (u >= 1) { sh?.kill(); if (obj) fx.root.remove(obj); tr.end(); end(); return false; }
      });
    },
  };
  h.autoStart();
  const loop = {};
  const go = () => { clear(); quiet(() => script(s)); };
  go();
  let n = 0;
  fx.run((_, t) => { if (t >= (n + 1) * period) { n++; go(); } }, loop);
  return () => { fx.clearOwner(loop); clear(); if (!h.drivers.length) fx.clear(); h.autoStop(); };
}

export function firePreview(ctx: GameContext, at: Vec3) {
  return stage(ctx, at, 9, (s) => {
    const { fx } = s, src = s.p(-6, 1.5, 3);
    for (let i = 0; i < 3; i++) s.after(0.2 + i * 0.4, () => { const g = s.p(rnd(-2, 2), 0, rnd(-2, 2)), b = g.clone().setY(g.y + 0.6); flash(fx, src, PAL.fire.a, 1); s.shoot(src, b, 'fire', 0.4, 1.0, 0.4, () => explosion(fx, b, 'fire', 3.5, g, 0.6)); });
    s.after(1.8, () => {
      fx.decal(D.scorch, s.at, 6, 7, WHITE, 1.4); shockRing(fx, s.at, 'fire', 5);
      fx.light(s.p(0, 3, 0), PAL.fire.hex, 5, 25, 6);
      s.run((dt, t) => { const f = easeOut(t * 2) * Math.min(1, (6 - t)); curtain(fx, s.at, 'fire', 4.5, 3.2 * f, dt, 1.5); groundFx(fx, s.at, 'fire', 3.5, dt, 1.5); return t < 6; });
    });
    s.after(3.2, () => {
      for (let i = 0; i < 2; i++) s.keep(fx.shape('column', 'fire', s.at, { geo: 'funnel', life: 2.8, disp: 0.3, i: 0.9 + i * 0.3, flow: [1 + i * 0.5, -0.9], tick: (sh, t, dt) => { const g = easeOut(t * 4) * Math.min(1, (1 - t) * 5); const r = 3 - i; sh.mesh.scale.set(r * g + 0.01, 10 * g + 0.01, r * g + 0.01); sh.mesh.rotation.y += dt * 5; } }));
      s.run((dt, t) => { for (let i = fx.n(60 * dt); i > 0; i--) { const a = rnd(0, 6.28), u = Math.random(), r = 0.8 + u * u * 2; fx.emit(P.puff, at.x + Math.cos(a) * r, at.y + u * 9, at.z + Math.sin(a) * r, { vx: -Math.sin(a) * 10, vy: 8, vz: Math.cos(a) * 10, s0: 1, s1: 1.6, life: 0.6 }); } return t < 2.5; });
    });
    s.after(5.8, () => s.shoot(src, s.p(0, 1, 0), 'fire', 0.7, 2.4, 5, () => { explosion(fx, s.p(0, 1.5, 0), 'fire', 8, s.at, 1); pillar(fx, s.at, 'fire', 2, 14, 0.8); embers(fx, s.p(0, 1, 0), 80, 16); }));
  });
}
