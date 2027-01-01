import * as THREE from 'three';
import type { Entity } from '@/contracts';
import { clamp, easeIn, easeOut, lerp, rand, V, type Pal } from '../fx/fx';
import { isProp, type Grip, type Kit } from './kit';

/** Gate + proc marker for the talent currently being installed. */
export function trig(k: Kit, cd = 0) {
  const tag = k.cur;
  return () => { if (cd && !k.cd('t.' + tag, cd)) return false; if (tag) k.proc(tag); return true; };
}
/** Keep an fx handle alive only as long as the kit. */
export function own<T extends { stop(): void }>(k: Kit, h: T): T { k.rt.onDispose(() => h.stop()); return h; }

/** Spiral bodies into a centre. Swallowed props are destroyed; enemies are crushed and dropped or held. */
export function maelstrom(k: Kit, c: THREE.Vector3, o: { r: number; dur: number; max?: number; maxMass?: number; foeMass?: number; foes?: boolean; swallow?: boolean; speed?: number; orbit?: number; dps?: number; onSwallow?: (g: Grip) => void; fill?: number; flat?: number; keep?: number }) {
  const items: { g: Grip; a: number; d: number; y: number; s0: THREE.Vector3; w: number }[] = [];
  const max = o.max ?? 16;
  const take = (g: Grip) => {
    const d = V().subVectors(g.pos, c);
    g.stiff = 0; g.spin = 4;
    items.push({ g, a: Math.atan2(d.z, d.x), d: Math.hypot(d.x, d.z), y: d.y, s0: g.body.object.scale.clone(), w: rand(0.8, 1.3) });
  };
  const restore = (it: (typeof items)[0]) => it.g.body.object.scale.copy(it.s0);
  if (o.fill) k.gather(k.ground(c), o.r, o.fill, { props: false, fill: 'slab', size: 1.6 }).forEach(take);
  let scan = 0;
  const api = {
    items, c, add: take,
    stop: () => live.stop(),
    /** Release everything outward. */
    fling(speed: number, dmg: number) {
      for (const it of items) {
        if (!it.g.held) continue; restore(it);
        const d = V().subVectors(it.g.pos, c).setY(0).normalize();
        it.g.hurl(k.ground(c.clone().addScaledVector(d, o.r * rand(0.6, 1.2))), speed, dmg);
      }
      items.length = 0;
    },
    releaseAll() { for (const it of items) { restore(it); it.g.release(); } items.length = 0; },
  };
  const live = k.during(o.dur, (_k, dt) => {
    scan -= dt;
    if (scan <= 0) {
      scan = 0.3;
      const n = items.filter((i) => i.g.held).length;
      if (n < max) for (const g of k.gather(c, o.r, Math.min(6, max - n), { foes: o.foes ?? true, fill: false, maxMass: o.maxMass ?? 3000, foeMass: o.foeMass ?? 800, heavy: true })) take(g);
      for (const e of k.foes(c, o.r)) { k.pull(e, c, 8); if (o.dps) k.zap(e, o.dps * 0.3, { tags: ['dot'] }); }
    }
    for (const it of items) {
      const g = it.g; if (!g.held) continue;
      const min = o.orbit ?? 0;
      it.d = Math.max(min * it.w, it.d - dt * (o.speed ?? 7) * (0.6 + 6 / (it.d + 4)));
      it.a += dt * clamp(14 / (it.d + 3), 0.8, 5) * it.w;
      it.y = lerp(it.y, Math.sin(it.a * 0.7 + it.w * 9) * (o.flat ?? 0.25) * it.d, 1 - Math.exp(-2.5 * dt));
      g.pos.set(c.x + Math.cos(it.a) * it.d, c.y + it.y, c.z + Math.sin(it.a) * it.d);
      if (o.swallow && isProp(g.body)) {
        const s = clamp((it.d - (o.keep ?? 0) * 0.3) / (g.radius * 2 + 2 + (o.keep ?? 0) * 0.5), 0.05, 1);
        g.body.object.scale.copy(it.s0).multiplyScalar(s);
        if (s <= 0.06 || it.d < 0.8) { restore(it); o.onSwallow?.(g); g.consume(); }
      } else if (o.swallow && it.d < (o.keep ?? 2.5)) it.d = o.keep ?? 2.5;
    }
  }, () => api.releaseAll());
  return api;
}

/** Bodies orbiting the player. */
export function halo(k: Kit, grips: Grip[], r: number, dur: number, o: { h?: number; speed?: number; end?: (gs: Grip[]) => void; each?: (g: Grip, i: number) => void } = {}) {
  const live = k.during(dur, (_k, _dt, t) => {
    grips.forEach((g, i) => {
      if (!g.held) return;
      const a = (i / grips.length) * 6.283 + t * (o.speed ?? 2.2), rr = r + g.radius * 0.5;
      g.stiff = 7;
      g.target.set(k.pos.x + Math.cos(a) * rr, k.pos.y + (o.h ?? 2) + Math.sin(t * 2 + i) * 0.5 + (i % 2) * 1.2, k.pos.z + Math.sin(a) * rr);
      o.each?.(g, i);
    });
  }, () => { const left = grips.filter((g) => g.held); const free = () => left.forEach((g) => { if (g.held && g.stiff >= 0) g.release(); });
    if (!k.disposed && o.end) { o.end(left); k.later(4, free); } else free(); });
  return live;
}

/** Throw a set of grips one by one at enemies near the aim point. */
export function volley(k: Kit, gs: Grip[], gap: number, speed: number, dmg: number, onHit?: (p: THREE.Vector3, e: Entity | null) => void, radius = 4) {
  gs.forEach((g, i) => k.later(i * gap + 0.001, () => {
    if (!g.held) return;
    const at = k.aimAt(70), foes = k.nearest(at, 25).filter((e) => e !== g.body);
    const e = foes.length ? foes[i % foes.length] : null;
    g.hurl(e ? k.center(e) : at.clone().add(V(rand(-3, 3), 0, rand(-3, 3))), speed, dmg, { onHit, radius });
  }));
}

/** Travelling ground wave. */
export function wave(k: Kit, from: THREE.Vector3, dir: THREE.Vector3, len: number, width: number, speed: number, onStep: (p: THREE.Vector3, i: number) => void, onFoe: (e: Entity) => void, spacing = 3) {
  const d = dir.clone().setY(0).normalize(), o = from.clone(), seen = new Set<Entity>(); let i = 0;
  return k.during(len / speed, (t01) => {
    const s = t01 * len;
    while (i * spacing <= s) { onStep(k.ground(o.clone().addScaledVector(d, i * spacing + 1.5)), i); i++; }
    for (const e of k.foes(o.clone().addScaledVector(d, s), width)) if (!seen.has(e)) { seen.add(e); onFoe(e); }
  });
}

/** Expanding ring that touches each foe once. */
export function ripple(k: Kit, c: THREE.Vector3, r: number, dur: number, onFoe: (e: Entity) => void) {
  const seen = new Set<Entity>(), o = c.clone();
  return k.during(dur, (t) => { for (const e of k.foes(o, Math.max(1, r * easeOut(t)))) if (!seen.has(e)) { seen.add(e); onFoe(e); } });
}

/** Something falling from the sky onto `to`. */
export function drop(k: Kit, to: THREE.Vector3, h: number, dur: number, draw: (p: THREE.Vector3, t: number) => void, hit: (p: THREE.Vector3) => void, slant = V()) {
  const a = to.clone().add(V(0, h, 0)).add(slant), b = to.clone(), p = V();
  k.during(dur, (t) => { p.lerpVectors(a, b, easeIn(t) * 0.6 + t * 0.4); draw(p, t); }, () => { if (!k.disposed) hit(b); });
}

export function tlink(k: Kit, a: () => THREE.Vector3, b: () => THREE.Vector3, dur: number, c: Pal = k.pal, w = 0.15) {
  const s = rand(0, 9);
  return k.during(dur, (t) => k.fx.tether(a(), b(), c, w, 0.4, 1 - t * t, s));
}
