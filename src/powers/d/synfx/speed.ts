import type { Entity } from '@/contracts';
import type { K as Run } from '../core';
import { yawOf, type Fx } from '../fx';
import { TAU, dir3, flatDir, kit, out3, rgb, ring, rnd, sat, up, v3, type C, type Kit, type V3 } from './kit';
import { CLEAN, INK, SOOT, VOLT, bed, calm, bolt, chips, embers, flash, gash, jag, mark, puff, seg, slash, sparks, surge } from './fx';

const HOT = rgb(0x9fb4ff), WARM = rgb(0xffb070);

/** Move the hero without the stock afterimage and streaks. */
export function blink(k: Run, to: V3) {
  const from = k.pos.clone(), a = k.chest();
  const dest = to.clone(), pr = dest.clone(); pr.y += 0.5;
  if (k.ctx.world.collide(pr, k.p.radius, Math.max(0.5, k.p.height - 0.5))) { dest.x = pr.x; dest.z = pr.z; }
  dest.y = Math.max(dest.y, k.fx.floor(dest.x, dest.z, dest.y + 1));
  k.p.teleport(dest); k.pos.copy(dest);
  k.emit('speed.zip', a, k.chest());
  return from;
}

// ---------- lightning ----------
export function arc(fx: Fx, a: V3, b: V3, w = 0.25, life = 0.25) { bolt(kit(fx.ctx), a, b, { w: w * 0.9, life, branches: 2, reroll: 0.08 }); }

/** Crawling arcs that skitter over the ground from a strike point. */
function crawl(K: Kit, g: V3, n: number, r: number, c: C = VOLT, w = 0.18) {
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd(-0.4, 0.4), e = ring(g, r * rnd(0.5, 1), a, 0.15);
    const pts = jag(up(g, 0.3), e, 0.2, 5).map((p) => p.setY(g.y + 0.1 + Math.abs(p.y - g.y) * 0.25));
    K.run(rnd(0.25, 0.5), (u) => K.strip(pts, { k: 'bolt', c, w: (f) => w * (1 - f * 0.8), a: (1 - u) * rnd(0.5, 1.1) }, Math.max(2, Math.ceil(pts.length * out3(u * 4)))), undefined, rnd(0, 0.08));
  }
}

export function skyStrike(fx: Fx, at: V3, s = 1, from?: V3, c: C = VOLT) {
  const K = kit(fx.ctx), g = K.ground(at), top = from ?? v3(g.x + rnd(-10, 10), g.y + 70, g.z + rnd(-10, 10));
  bolt(K, top, g, { c, w: 1.3 * s, life: 0.5, branches: 7, rough: 0.14 });
  bolt(K, top, g, { c, w: 0.5 * s, life: 0.25, branches: 2, rough: 0.14, delay: 0.12 });
  flash(K, up(g, 1.5), c, 7 * s, 0.3, 1.6);
  flash(K, up(g, 1), HOT, 2.5 * s, 0.15, 3);
  sparks(K, up(g, 0.3), HOT, 40 * s, 20, { up: 1, s: 0.03, life: 0.8 });
  sparks(K, up(g, 0.3), WARM, 15 * s, 12, { up: 1, life: 1.2 });
  crawl(K, g, Math.round(5 * s), 7 * s, c);
  mark(K, 'scar', g, 4.5 * s, { c, dur: 7, grow: 0.08, cool: 1.8, heat: 1.3 });
  mark(K, 'glow', g, 10 * s, { c, dur: 0.4, heat: 1.2 });
  puff(K, up(g, 0.5), 5 * s, 1.2 * s, 4, { c: SOOT, g: c, heat: 0.8, a: 0.6, up: 2, life: 2 });
  chips(K, g, 10, 10, SOOT, WARM);
  K.light(up(g, 4), c, 4, 30, 0.35);
  fx.distort('wave', up(g, 1), { size: 1, size1: 8 * s, life: 0.35, strength: 0.7 });
  fx.sound('thunder', g, 0.6, rnd(0.9, 1.2));
}

/** Living Lightning: the hero as a walking discharge. */
export function liveCurrent(k: Run) {
  const K = kit(k.ctx), fx = k.fx, zone = calm(K, k.pos, 50, 8, CLEAN);
  skyStrike(fx, k.pos, 1.4);
  mark(K, 'shock', k.pos, 16, { c: VOLT, dur: 0.5 });
  const L = K.light(k.chest(), VOLT, 2.5, 18, Infinity);
  const cage = Array.from({ length: 24 }, () => v3());
  let zap = 0;
  const task = K.run(8, (_u, dt, t) => {
    const c = k.chest();
    L?.position.copy(c);
    // filaments winding up the body
    for (let s = 0; s < 3; s++) {
      for (let i = 0; i < 24; i++) { const f = i / 23, a = t * 16 + s * 2.1 + f * 5, r = 0.45 + 0.2 * Math.sin(f * 9 + t * 30 + s); cage[i].set(c.x + Math.cos(a) * r, k.pos.y + f * 2.1, c.z + Math.sin(a) * r); }
      K.strip(cage, { k: 'energy', c: VOLT, w: 0.3, a: (f) => Math.sin(f * Math.PI) * rnd(0.5, 1) });
    }
    if ((zap -= dt) <= 0) {
      zap = 0.05;
      bolt(K, c, c.clone().addScaledVector(dir3(), rnd(1.2, 2.8)), { w: 0.14, life: 0.1, branches: 1 });
      if (Math.random() < 0.5) bolt(K, c, ring(k.pos, rnd(1.5, 5), rnd(0, TAU)), { w: 0.18, life: 0.14, branches: 1 });
      flash(K, c, VOLT, 2.2, 0.1, 0.8);
    }
    sparks(K, c, HOT, dt * 50, 8, { life: 0.4 });
  }, () => L?.release());
  const off = k.guard(() => task.kill());
  return {
    hop(a: V3, e: Entity, n: number) {
      const b = k.chest(), tgt = k.chest(e);
      calm(K, e.position, 50, 8, { ...CLEAN, id: zone }); bed(K, e.position, 10, 12);
      bolt(K, a, b, { w: 0.7, life: 0.6, branches: 5, rough: 0.12 });
      bolt(K, a, b, { w: 0.2, life: 0.3, branches: 0, rough: 0.2, reroll: 0.06 });
      const line = seg(a, b, 10);
      K.run(0.6, (u) => K.strip(line, { k: 'fire', c: VOLT, w: 0.9 * (1 - u), a: (1 - u) * 0.7, scroll: 3, seed: n * 0.13 }));
      for (let i = K.n(6); i > 0; i--) K.emit({ k: 'wisp', p: a.clone().lerp(b, Math.random()), v: v3(0, 1, 0), s: 0.5, s1: 1.5, c: rgb(0x6a7080), g: VOLT, heat: 0.8, a: 0.35, life: 1.2 });
      fx.ghost(k.p.avatar.object, { at: v3(a.x, a.y - k.p.height * 0.6, a.z), color: 0x4a6cff, hdr: 3, life: 0.7, alpha: 1 });
      if (n % 3 === 0) mark(K, 'scar', b, 3, { c: VOLT, dur: 3, grow: 0.05, cool: 1, heat: 0.8 });
      // impact on the target
      flash(K, tgt, VOLT, 3.5, 0.18, 1.6);
      sparks(K, tgt, HOT, 30, 16, { life: 0.6 });
      slash(K, tgt, flatDir(b, tgt), 2.4, { c: VOLT, life: 0.3, w: 0.8 });
      for (let i = 0; i < 3; i++) bolt(K, tgt, tgt.clone().addScaledVector(dir3(), e.height * 0.8), { w: 0.2, life: 0.4, branches: 1, reroll: 0.07, delay: i * 0.08 });
      fx.distort('wave', tgt, { size: 0.5, size1: 4, life: 0.25, strength: 0.6 });
    },
    end(c: V3) {
      off(); calm(K, c, 50, 8, { ...CLEAN, id: zone }); bed(K, c, 12, 12);
      skyStrike(fx, c, 2.2);
      for (let i = 0; i < 6; i++) K.after(0.05 + i * 0.06, () => skyStrike(fx, ring(c, rnd(8, 17), (i / 6) * TAU + rnd(0, 0.5)), 0.8));
      crawl(K, c, 14, 20, VOLT, 0.4);
      mark(K, 'scar', c, 12, { c: VOLT, dur: 9, grow: 0.2, cool: 3, heat: 1 });
      mark(K, 'shock', c, 24, { c: VOLT, dur: 0.6, heat: 1.3 });
      surge(K, c, 14, 22, { a: 0.4, g: VOLT, heat: 0.6 });
      embers(K, up(c, 2), HOT, 80, 16, 3, 2);
      fx.distort('wave', up(c, 1), { size: 2, size1: 24, life: 0.6, strength: 1.2 });
      fx.fov(12, 0.6); fx.screen?.shockwave(c, 0.5, 0.6, 20); fx.screen?.chromatic(0.4, 0.4);
      fx.sound('flight.sonicboom', c, 0.8); fx.sound('explosion.large', c, 0.5, 1.4);
    },
  };
}

// ---------- phantom ----------
export const SHADE = rgb(0x8a4dff), EDGE = rgb(0xc9a0ff);
const ink = (K: Kit, p: V3, n: number, s: number, speed: number, life = 1.2) => {
  puff(K, p, n * 0.5, s, speed, { c: INK, g: SHADE, heat: 0.25, a: 0.85, life, grow: 1.7, r: s * 0.4 });
  puff(K, p, n, s * 0.8, speed * 1.3, { k: 'wisp', c: INK, g: SHADE, heat: 0.4, a: 0.9, life: life * 1.1, grow: 2, r: s * 0.5 });
};
export const inkBurst = (fx: Fx, p: V3, n: number, s: number, speed: number) => ink(kit(fx.ctx), p, n, s, speed);

function shade(k: Run, at: V3, life: number, yaw = 0, drift?: V3) {
  const g = k.fx.ghost(k.p.avatar.object, { at, yaw, color: 0x8a4dff, hdr: 2.6, life, alpha: 1, dark: true, hold: true, tick: drift ? (g, dt) => { g.root.position.addScaledVector(drift, dt * Math.max(0, 1 - g.t * 3)); } : undefined });
  return g;
}
export function decoy(k: Run, at: V3) {
  const K = kit(k.ctx), p = at.clone();
  shade(k, p, 2.5); ink(K, up(p, 1), 10, 0.8, 3);
  mark(K, 'ink', p, 3, { c: SHADE, dur: 3, cool: 3 });
  K.run(2.4, (_u, dt) => { for (let i = K.n(dt * 14); i > 0; i--) K.emit({ k: 'wisp', p: up(p, rnd(0.2, 1.8)).addScaledVector(dir3(), 0.3), v: v3(0, 1.2, 0), s: 0.4, s1: 0.9, c: INK, a: 0.7, life: 0.9 }); });
}
export function shadowWake(fx: Fx, p: V3, dt: number) {
  const K = kit(fx.ctx);
  for (let i = K.n(dt * 30); i > 0; i--) K.emit({ k: 'wisp', p: p.clone().addScaledVector(dir3(), 0.5), v: v3(0, 0.6, 0), s: 0.6, s1: 1.6, c: INK, g: SHADE, heat: 0.2, a: 0.7, life: rnd(0.6, 1.1) });
}

export function phantomRush(k: Run, home: V3, span: number) {
  const K = kit(k.ctx), fx = k.fx;
  calm(K, home, 70, span + 6, CLEAN);
  fx.screen?.desaturate(0.4, span + 1); K.dim(home, 25, rgb(0x0a0614), span + 1.4, 0.25, 0.8, 0.5);
  mark(K, 'ink', home, 6, { c: SHADE, dur: span + 3, grow: 0.4, cool: span + 2, spin: 0.4 });
  ink(K, k.chest(), 24, 1.4, 8);
  surge(K, home, 10, 18, { c: INK, g: SHADE, heat: 0.3, a: 0.7, life: 1.6 });
  let i = 0, held = 0;
  return {
    step(e: Entity, from: V3) {
      const a = up(from, 1.1), b = k.chest(), c = k.chest(e), d = flatDir(a, b), n = i++;
      const yaw = yawOf(flatDir(k.pos, e.position)) - k.p.yaw;
      shade(k, k.pos.clone(), 1.1, yaw, flatDir(k.pos, e.position).multiplyScalar(4));
      if (a.distanceTo(b) > 2) {
        const bow = v3(-d.z, 0.6, d.x).multiplyScalar(rnd(-2, 2));
        const pts = seg(a, b, 16).map((p, j) => p.addScaledVector(bow, Math.sin((j / 16) * Math.PI)));
        K.run(0.7, (u) => {
          K.strip(pts, { k: 'ink', c: INK, c2: SHADE, w: (f) => (0.5 + f * 1.1) * (1 - u * 0.6), a: (f) => (1 - u) * (0.4 + f), seed: n * 0.17, scroll: 3 });
          K.strip(pts, { k: 'bolt', c: SHADE, w: (f) => 0.25 * f, a: (1 - u) ** 2 });
        });
      }
      const len = Math.max(4, e.height * 1.8), roll = rnd(-1.2, 1.2);
      slash(K, c, flatDir(k.pos, e.position), Math.max(2.2, e.height), { c: INK, c2: SHADE, dark: true, life: 0.4, w: 1.3 });
      gash(K, c, len, { c: INK, c2: EDGE, dark: true, roll, life: 0.45, w: len * 0.11 });
      if (n % 3 === 0) flash(K, c, SHADE, 4, 0.2, 1.2);
      ink(K, c, 6, 0.9, 5, 0.9);
      sparks(K, c, EDGE, 14, 14, { grav: 2, life: 0.4 });
      if (held < 10 && n % 2 === 0) {
        held++;
        // the cut stays hanging until the finisher
        const toC = flatDir(c, K.cam), ax = v3(-toC.z * Math.cos(roll), Math.sin(roll), toC.x * Math.cos(roll));
        const pts = seg(c.clone().addScaledVector(ax, -len * 0.4), c.clone().addScaledVector(ax, len * 0.4), 8);
        K.run(Math.max(0.2, span - n * 0.08 + 0.3), (_u, _dt, t) => K.strip(pts, { k: 'bolt', c: SHADE, w: (f) => 0.2 * Math.sin(f * Math.PI), a: 0.6 + 0.3 * Math.sin(t * 20 + n) }));
      }
      if (n % 3 === 0) mark(K, 'ink', e.position, 3.5, { c: SHADE, dur: span + 1.5, cool: span + 1 });
    },
    back() {
      ink(K, k.chest(), 16, 1, 5);
      for (let j = K.n(40); j > 0; j--) { const d = dir3(); K.emit({ k: 'spark', p: k.chest().addScaledVector(d, 5), v: d.multiplyScalar(-16), s: 0.03, c: EDGE, life: 0.3, stretch: 0.03 }); }
    },
    finish(hits: Entity[]) {
      let j = 0;
      for (const e of hits) {
        const c = k.chest(e), len = Math.max(8, e.height * 3), dl = (j++ % 6) * 0.03;
        gash(K, c, len, { c: INK, c2: EDGE, dark: true, roll: 0.7, life: 0.9, w: len * 0.12, delay: dl });
        gash(K, c, len, { c: INK, c2: EDGE, dark: true, roll: -0.7, life: 0.9, w: len * 0.12, delay: dl + 0.05 });
        K.after(dl, () => {
          flash(K, c, SHADE, 7, 0.35, 1.8);
          K.emit({ k: 'blast', p: c, v: v3(0, 1, 0), s: 3, s1: 5.5, c: INK, g: SHADE, heat: 1.1, life: 1.4 });
          for (let m = 0; m < 2; m++) bolt(K, c, up(c, rnd(8, 14)).add(v3(rnd(-3, 3), 0, rnd(-3, 3))), { c: SHADE, w: 0.5, life: 0.4, branches: 2 });
          ink(K, c, 18, 1.6, 10, 1.6);
          for (let m = K.n(14); m > 0; m--) K.emit({ k: 'wisp', p: c, v: dir3().multiplyScalar(rnd(10, 22)), s: 0.6, s1: 1.4, c: INK, g: SHADE, heat: 0.5, a: 0.9, life: 0.7, drag: 4, stretch: 0.08 });
          sparks(K, c, EDGE, 24, 18, { grav: 4, life: 0.6 });
          // life drawn back to the hero
          const bow = v3(rnd(-3, 3), rnd(2, 5), rnd(-3, 3)), pts = Array.from({ length: 20 }, () => v3());
          K.run(0.7, (u) => {
            const b = k.chest();
            for (let m = 0; m < 20; m++) { const f = sat(u * 1.6 - 0.6 + (m / 19) * 0.6); pts[m].lerpVectors(c, b, f).addScaledVector(bow, Math.sin(f * Math.PI)); }
            K.strip(pts, { k: 'energy', c: rgb(0xd0407a), w: (f) => 0.4 * f + 0.02, a: 1 - u * 0.5, scroll: 2 });
          }, undefined, 0.1);
        });
      }
      mark(K, 'shock', home, 22, { c: SHADE, dur: 0.6, heat: 1.2 });
      surge(K, home, 10, 12, { k: 'wisp', c: INK, g: SHADE, heat: 0.1, a: 0.5 });
      embers(K, up(home, 1), SHADE, 50, 10, 2);
      fx.distort('wave', k.chest(), { size: 2, size1: 18, life: 0.5, strength: 1 });
      K.light(up(home, 4), SHADE, 2, 20, 0.4);
    },
  };
}
