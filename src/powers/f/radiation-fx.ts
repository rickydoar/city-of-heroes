import type { GameContext, Vec3 } from '@/contracts';
import { V, col, randDir, rnd, type Fx } from './vfx/fx';
import { openPreview } from './vfx/preview';
import { GAMMA, beamFx, chargeUp, mushroom, nova, orb, radZone, type Palette } from './vfx/effects';

/** Muted, filmic variants. The kit itself uses GAMMA. */
export const CHERENKOV: Palette = { main: 0x7fb8c8, hot: 0xd8eef2, deep: 0x4a7896, smoke: 0x5a6468 };
export const HEAL: Palette = { main: 0xa9c48a, hot: 0xe6eed8, deep: 0x6f9a78, smoke: 0x55584e };
export const TOXIC: Palette = { main: 0xb0a868, hot: 0xe8e2c4, deep: 0x6e6a48, smoke: 0x4e4a3c };
const EMBER = 0xd8e6b0, HAZE = 0x6f7a66, UP = V(0, 1, 0);

export const distort = (fx: Fx, p: Vec3, r: number, s = 0.5, life = 0.5) => fx.distort(p, r, s, life);

const up = (p: Vec3, y: number) => V(p.x, p.y + y, p.z);

/** Ionized vapor lit from within. */
export function vapor(fx: Fx, p: Vec3, r: number, n = 6, pal: Palette = GAMMA, life = 1.8) {
  const c = col(pal.smoke), glow = col(pal.main).clone().multiplyScalar(1.1), size = Math.min(3, r * 0.45);
  for (let i = Math.max(1, fx.n(n)); i > 0; i--) {
    const q = randDir().multiplyScalar(r * 0.6 * Math.random()).add(p);
    fx.emit({ kind: 'smoke', p: q, v: V(rnd(-1, 1), rnd(0.3, 1.4), rnd(-1, 1)), life: life * rnd(0.7, 1.3), size: size * rnd(0.7, 1.2), size1: size * 2.4, color: c, alpha: 0.3, drag: 1.5, glow });
  }
}

function embers(fx: Fx, p: Vec3, n: number, r: number, pal: Palette = GAMMA, speed = 4) {
  fx.burst(p, { kind: 'ember', count: n, color: pal.main, speed: [speed * 0.3, speed], life: [0.7, 1.8], size: [0.03, 0.07], intensity: 6, gravity: -1.2, spread: r });
}

/** Compact radiation hit. s ~ 0.5 small .. 3 big. */
export function radHit(fx: Fx, p: Vec3, s = 1, pal: Palette = GAMMA, ground?: number) {
  fx.flash(p, pal.hot, 0.9 * s, 0.12, 3);
  fx.sparks(p, EMBER, 14 * s, 8 + 5 * s);
  fx.burst(p, { kind: 'streak', count: 6 * s, color: pal.hot, speed: [10, 22], life: [0.1, 0.25], size: 0.025, intensity: 5, drag: 3 });
  embers(fx, p, 8 * s, 0.3 * s, pal, 5);
  vapor(fx, p, 0.9 * s, 4 * s, pal, 1.3);
  if (s >= 1) distort(fx, p, 2.5 * s, 0.25 * s, 0.35);
  fx.light(p, pal.main, 0.9 * s, 8 + 5 * s, 0.25);
  if (ground !== undefined && p.y - ground < 3) {
    const g = V(p.x, ground, p.z);
    fx.decal('scorch', g, 0.8 + s, { color: pal.main, life: 5, power: 1.5 });
    if (s >= 1.4) { fx.dust(g, 2.5 * s, 10); fx.rubble(g, 5 * s, 6 + 2 * s, 0.1); }
  }
}

/** Stream of ionized motes travelling from a to b. */
export function stream(fx: Fx, a: Vec3, b: Vec3, pal: Palette = GAMMA, width = 0.25, life = 0.45) {
  const d = V().subVectors(b, a), c = col(pal.hot), c2 = col(pal.deep);
  for (let i = fx.n(14); i > 0; i--) {
    const f = rnd(0, 0.6), q = randDir().multiplyScalar(width * 2).add(a).addScaledVector(d, f);
    fx.emit({ kind: 'streak', p: q, v: d.clone().multiplyScalar(1 / life), life: life * (1 - f), size: 0.03, color: c, intensity: 5, drag: 0 });
  }
  for (let i = fx.n(5); i > 0; i--) fx.emit({ kind: 'wisp', p: a.clone().addScaledVector(d, rnd()), v: d.clone().multiplyScalar(0.3), life: life * 1.6, size: width * 2, size1: width * 4, color: c2, intensity: 0.5 });
}

/** Rising warm motes and a breath of vapor. */
export function healFx(fx: Fx, g: Vec3, s = 1) {
  embers(fx, up(g, 0.8), 22 * s, 0.7 * s, HEAL, 2);
  vapor(fx, up(g, 0.6), 1.2 * s, 4, HEAL, 1.4);
  fx.haze(up(g, 1), 1.5 * s, 0.4, 1.2);
  fx.light(up(g, 1.5), HEAL.main, 0.8, 8, 0.7);
}

/** Short ionizing lance. */
export function lance(fx: Fx, a: Vec3, b: Vec3, r: number, life = 0.3, pal: Palette = GAMMA) {
  fx.beam(a, b, r * 0.35, { color: pal.hot, color2: 0xffffff, life, power: 2.2 });
  fx.beam(a, b, r, { color: pal.main, color2: pal.hot, life: life * 1.4, power: 1 });
  const d = V().subVectors(b, a), c = col(pal.hot), sm = col(HAZE);
  for (let i = fx.n(18); i > 0; i--) {
    const q = a.clone().addScaledVector(d, rnd());
    fx.emit({ kind: 'spark', p: q, v: randDir().multiplyScalar(rnd(2, 7)), life: rnd(0.2, 0.6), size: 0.035, color: c, intensity: 5, gravity: 8, drag: 1.5 });
    if (i % 3 === 0) fx.emit({ kind: 'smoke', p: q, v: randDir(), life: 1.2, size: r, size1: r * 3, color: sm, alpha: 0.2, intensity: 1 });
  }
}

/** Vent of scalding steam and embers. */
export function vent(fx: Fx, g: Vec3, r: number, h: number, pal: Palette = GAMMA) {
  fx.burst(g, { kind: 'smoke', count: 14, color: 0x9a9e98, dir: UP, cone: 0.3, speed: [h * 0.6, h * 1.6], life: [1, 2], size: [r * 0.6, r], size1: 2.6, intensity: 1, alpha: 0.35, drag: 1.8 });
  fx.burst(g, { kind: 'fire', count: 8, color: pal.main, dir: UP, cone: 0.3, speed: [h * 0.6, h * 1.4], life: [0.3, 0.6], size: r * 0.6, size1: 1.5, intensity: 1.1 });
  fx.sparks(up(g, 0.5), EMBER, 20, 14, UP);
  fx.haze(up(g, 2), r * 3, 0.6, 1.8);
  fx.light(up(g, 2), pal.main, 1.2, 12, 0.6);
}

/** Ground vitrified into glowing slag. */
export function slag(fx: Fx, g: Vec3, r: number, life: number) {
  fx.decal('molten', g, r, { color: GAMMA.main, color2: GAMMA.hot, life, power: 1.2 });
  fx.rubble(g, 14, 7, 0.2);
  fx.dust(g, r, 10, 0x6a665c);
}

/** Directional blast of ionized dust. */
export function coneFx(fx: Fx, a: Vec3, dir: Vec3, len: number, pal: Palette = GAMMA) {
  fx.burst(a, { kind: 'smoke', count: 14, color: pal.smoke, dir, cone: 0.45, speed: [len, len * 2.4], life: [0.6, 1.2], size: 0.5, size1: 3.5, intensity: 1, alpha: 0.4, drag: 2.5 });
  fx.burst(a, { kind: 'wisp', count: 10, color: pal.main, dir, cone: 0.4, speed: [len, len * 2.5], life: [0.4, 0.7], size: 0.5, size1: 2.5, intensity: 0.6 });
  fx.burst(a, { kind: 'streak', count: 18, color: pal.hot, dir, cone: 0.45, speed: [len * 2, len * 4], life: [0.15, 0.3], size: 0.03, intensity: 5 });
  distort(fx, a.clone().addScaledVector(dir, len * 0.5), len * 0.6, 0.35, 0.4);
}

/** Heat shimmer and drifting motes around a body. */
export function shimmer(fx: Fx, get: () => Vec3 | null, height: number, life: number, pal: Palette = GAMMA, r = 0.5) {
  let alive = true, acc = 0, w = 0; const c = col(pal.hot), c2 = col(pal.deep);
  fx.run((dt, t) => {
    const p = alive ? get() : null;
    if (!p || t > life) { alive = false; return false; }
    for (acc += dt * 22 * fx.scale; acc >= 1; acc--) {
      const q = V(p.x + rnd(-r, r), p.y + rnd(0, height), p.z + rnd(-r, r)), e = Math.random() < 0.7;
      fx.emit({ kind: e ? 'ember' : 'wisp', p: q, v: V(0, rnd(0.6, 1.8), 0), life: rnd(0.6, 1.3), size: e ? 0.05 : 0.4, size1: e ? 0.01 : 0.9, color: e ? c : c2, intensity: e ? 6 : 0.6 });
    }
    if ((w -= dt) <= 0) { w = 1.2; fx.haze(up(p, height * 0.5), height * 0.8, 0.3, 1.6); }
  });
  return { get alive() { return alive; }, stop: () => { alive = false; } };
}

export function radPreview(ctx: GameContext, at: Vec3) {
  const { fx, end } = openPreview(ctx);
  const P = (x: number, y: number, z: number) => V(at.x + x, at.y + y, at.z + z);
  const src = P(-3, 1.3, 0), tgt = P(2.5, 1.2, 0), tg = P(2.5, 0, 0), sg = P(-3, 0, 0);
  shimmer(fx, () => sg, 1.8, Infinity);
  const shoot = (from: Vec3, to: Vec3, dur: number, r: number, arc: number, end: () => void) => {
    const o = orb(fx, from, r);
    fx.run((_, t) => {
      const k = Math.min(1, t / dur); o.pos.lerpVectors(from, to, k); o.pos.y += Math.sin(k * Math.PI) * arc;
      if (k >= 1) { o.stop(); end(); return false; }
    });
  };
  const steps: [number, () => void][] = [
    [0.2, () => shoot(src, tgt, 0.35, 0.15, 0.2, () => radHit(fx, tgt, 0.8, GAMMA, at.y))],
    [0.7, () => shoot(src, tgt, 0.35, 0.15, 0.1, () => radHit(fx, tgt, 0.8, GAMMA, at.y))],
    [1.3, () => shoot(src, P(2.5, 0.3, 0), 0.6, 0.22, 1.5, () => { radHit(fx, P(2.5, 0.5, 0), 1.4, GAMMA, at.y); radZone(fx, tg, 2.2, 3); })],
    [2.3, () => { healFx(fx, sg, 0.8); nova(fx, sg, 2.2, HEAL); }],
    [3.1, () => {
      const b = beamFx(fx, src, tgt, 0.14);
      fx.run((_, t) => { b.set(src, P(2.5, 1.2 + Math.sin(t * 5) * 0.2, Math.sin(t * 3) * 0.8)); if (t > 1.2) { b.stop(); return false; } });
    }],
    [4.5, () => { chargeUp(fx, () => P(0, 1, 0), 1.6, 0.7); distort(fx, P(0, 1, 0), 3, 0.3, 0.7); }],
    [5.2, () => mushroom(fx, at.clone(), 1.2, GAMMA, 3)],
  ];
  let i = 0, t0 = 0;
  fx.run((_, t) => {
    while (i < steps.length && t - t0 >= steps[i][0]) steps[i++][1]();
    if (t - t0 >= 8) { t0 += 8; i = 0; }
  });
  return end;
}
