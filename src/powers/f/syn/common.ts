import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { mushroom as baseCloud } from '../vfx/effects';
import { getFx } from '../vfx/fx';
import { TAU, UP, V, rdir, ring, rnd, synFx, up, type C, type Live, type Spr, type SynFx } from './kit';

export const VOLT = 0x4a86ff, VOLT2 = 0x9a78ff, AMBER = 0xff9a3a, GAMMA = 0x7ee04a, CHERENKOV = 0x2a86ff, SHADE = 0x7a5ad8, PSI = 0xa088f0, EMBER = 0xff6a1a;
export const SOOT = 0x3a3634, ASH = 0x6a6560, DUST = 0x9a9086;

/** Effects belonging to one cast. */
export class Scope {
  fx: SynFx; alive = true; private items: { stop(f?: number): void }[] = [];
  constructor(ctx: GameContext) { this.fx = synFx(ctx); }
  own<T extends { stop(f?: number): void }>(h: T | null): T | null { if (h) this.items.push(h); return h; }
  live(life: number, fn: (dt: number, t: number, env: number, h: Live) => void, o: { fadeIn?: number; fadeOut?: number; end?: () => void } = {}) { const h = this.fx.live(life, fn, o); this.items.push(h); return h; }
  emit(rate: number | ((t: number) => number), fn: (t: number) => void, life = Infinity) {
    return this.live(life, (dt, t, env) => { for (let i = this.fx.n((typeof rate === 'number' ? rate : rate(t)) * dt * env); i > 0; i--) fn(t); }, { fadeIn: 0.01, fadeOut: 0.05 });
  }
  held(kind: Parameters<SynFx['s']>[0], p: Vec3, o: Parameters<SynFx['s']>[2] = {}): Spr { const s = this.fx.s(kind, p, { ...o, hold: true }); this.items.push({ stop: () => s.kill() }); return s; }
  stop(f = 0.3) { if (!this.alive) return; this.alive = false; for (const i of this.items) i.stop(f); this.items = []; }
}

/** Heavy sky strike with a branching leader, ground crawl and lingering afterglow. */
export function strike(fx: SynFx, g: Vec3, s: number, c: C = VOLT, o: { h?: number; top?: Vec3; c2?: C; quiet?: boolean } = {}) {
  const H = o.h ?? 60, top = o.top ?? V(g.x + rnd(-0.1, 0.1) * H, g.y + H, g.z + rnd(-0.1, 0.1) * H);
  fx.bolt(top, g, { c, w: 1.3 * s + 0.4, life: 0.45 + s * 0.1, jag: 0.12, br: 10, grow: 0.05, I: 2.2 });
  for (let i = 1; i < s; i++) fx.bolt(top, ring(g, rnd(0, TAU), rnd(0.5, 2) * s), { c: o.c2 ?? c, w: 0.7 * s, life: 0.35, jag: 0.16, br: 5, grow: 0.08 });
  fx.after(0.05, () => {
    const m = up(g, 0.8);
    fx.star(up(g, 1), 3 + 3 * s, c, 1, 0.3);
    fx.flash(up(g, 2 * s), c, 5 + 4 * s, 0.35, 1);
    fx.lamp(up(g, 4), c, 2 + s, 25 + 8 * s, 0.45);
    fx.sparks(m, c, 20 + 15 * s, 14 + 6 * s, { life: 0.9, size: 0.04 + s * 0.01 });
    fx.sparks(m, EMBER, 10 + 8 * s, 10 + 4 * s, { nat: 1, life: 1.2 });
    fx.s('sparks', up(g, 1.2 * s), { s0: 2.5 + 2 * s, life: 0.7, em: c, heat: 1.4, f0: 0.12 });
    fx.crawl(g, 3 + 3.5 * s, Math.round(4 + s * 3), c);
    fx.decal(2, g, 3 + 3 * s, { c1: c, c2: EMBER, p: 1.6, life: 9, cool: 1.2, grow: 0.12 });
    fx.plume(g, 2 + 2 * s, { em: c, heat: 1.2, cool: 0.35, col: ASH, a: 0.6, life: 1.8 + s * 0.3 });
    if (s >= 1.5) { fx.shock(m, 8 + 6 * s, { c, I: 1.2 }); fx.surge(g, 5 + 4 * s, 8 + s * 3, { em: c, heat: 0.8, a: 0.5 }); fx.debris(g, 6 + 5 * s, 10 + 4 * s, 0.18 + s * 0.08, { em: c, heat: 1 }); }
    else fx.debris(g, 5, 10, 0.15);
    if (!o.quiet) fx.ctx.audio?.play('thunder', { at: g, volume: Math.min(1, 0.5 + s * 0.2), pitch: rnd(0.9, 1.15) });
  });
}

/** Electric hit on a body or surface. */
export function zap(fx: SynFx, p: Vec3, s: number, c: C = VOLT) {
  fx.star(p, 1.8 * s + 0.8, c, 1, 0.22);
  fx.sparks(p, c, 10 * s + 4, 10 + 4 * s, { life: 0.5 });
  for (let i = 0; i < 3; i++) fx.bolt(p, rdir().multiplyScalar(rnd(0.8, 1.8) * s).add(p), { c, w: 0.18, life: rnd(0.1, 0.22), jag: 0.3, br: 2 });
}

/** Crackling current over a body for a while. */
export function charged(fx: SynFx, get: () => Vec3 | null, r: number, h: number, life: number, c: C = VOLT, rate = 14) {
  let acc = 1;
  return fx.live(life, (dt) => {
    const p = get(); if (!p) return;
    for (acc += dt * rate * Math.max(0.5, fx.q); acc >= 1; acc--) {
      const a = rnd(0, TAU), b = a + rnd(1, 2.5);
      fx.bolt(ring(p, a, r, rnd(0.1, h)), ring(p, b, r * 1.1, rnd(0.1, h)), { c, w: 0.14, life: rnd(0.06, 0.14), jag: 0.3, br: 1 });
    }
  }, { fadeIn: 0, fadeOut: 0 });
}

/** Expanding pressure front over the ground. */
export function front(fx: SynFx, g: Vec3, r: number, c: C, o: { life?: number; I?: number; dust?: C; a?: number } = {}) {
  fx.decal(4, g, r, { c1: c, c2: o.dust ?? DUST, p: o.I ?? 1, x: o.a ?? 0.3, life: o.life ?? 0.8, grow: 0, fadeIn: 0, fadeOut: 0 });
}

/** Climax blast: flash, fireball, pressure wave, ground surge, ejecta and a lingering scar. */
export function detonate(fx: SynFx, p: Vec3, r: number, c: C, c2: C, o: { nat?: number; smoke?: C; scar?: boolean; sound?: boolean; reach?: number; life?: number; light?: boolean } = {}) {
  const g = fx.ground(p), air = p.y - g.y > r * 0.7, m = air ? p.clone() : up(g, r * 0.35), reach = o.reach ?? r * 2.4;
  fx.star(m, r * 2.2, c, 1.1, 0.45);
  fx.flare(m, c, r * 2, 0.45, 1.5);
  fx.flash(m, c2, r * 3, 0.6, 1);
  if (o.light) for (let i = 0; i < 3; i++) fx.s(i ? 'blast' : 'gblast', i ? ring(m, i * 3, r * 0.4) : g, { s0: r, s1: r * 1.6, life: 1.3, f1: 0.55, col: o.smoke ?? SOOT, em: i === 1 ? c2 : c, heat: 1.4, a: 0.85 });
  else fx.blast(air ? p : up(g, r * 0.2), r, c, { c2, nat: o.nat ?? 0, smoke: o.smoke ?? SOOT, heat: 1.2, n: Math.round(3 + 4 * fx.q), life: o.life ?? 2.4 + r * 0.1 });
  fx.shock(m, reach * 1.2, { c, I: 1.6, glow: 0.25, life: 0.8 });
  fx.after(0.12, () => fx.shock(m, reach * 0.8, { c: c2, I: 1, life: 0.7 }));
  front(fx, g, reach, c, { life: 0.9, I: 1.4 });
  fx.surge(g, reach * 0.7, 14, { em: c, heat: 1, nat: o.nat, life: o.light ? 1.4 : 2.4, a: o.light ? 0.35 : 0.5 });
  fx.sparks(m, c, 60, r * 4 + 15, { life: 1, size: 0.07, len: 1.6, nat: o.nat });
  fx.sparks(m, c2, 40, r * 3 + 10, { life: 1.2, size: 0.06, flat: true });
  fx.motes(m, c2, 50, r * 2, { spread: r * 0.6, life: 3, size: 0.1 });
  fx.debris(g, 22, 14 + r, 0.3 + r * 0.03, { em: c, heat: 1.4, trail: c, spread: r * 0.3 });
  if (o.scar !== false) { fx.decal(0, g, r * 1.5, { c1: c, c2, p: 1.5, x: o.nat ?? 0, life: 12, cool: 3, grow: 0.25 }); fx.heave(g, r * 0.8, 10, { em: c, heat: 1.2, size: Math.min(1.6, 0.5 + r * 0.1) }); }
  fx.lamp(up(m, 4), c, 3, 36, 1);
  fx.haze(up(m, r * 0.5), r * 1.8, 3, 1);
  if (o.sound !== false) fx.ctx.audio?.play('explosion.large', { at: m, volume: 1 });
}

/** Small repeated impact. */
export function pop(fx: SynFx, p: Vec3, r: number, c: C, c2: C, nat = 0) {
  fx.star(p, r * 1.8, c, 1, 0.25);
  fx.blast(p, r * 0.75, c, { c2, nat, n: 2, life: 1.1, smoke: ASH });
  fx.sparks(p, c2, 16, 10 + r * 3, { life: 0.7 });
  fx.shock(p, r * 2.5, { c, I: 0.6, life: 0.4 });
  fx.lamp(p, c, 2, 14 + r * 3, 0.3);
}

/** Energy lance from a to b. */
export function lance(fx: SynFx, a: Vec3, b: Vec3, w: number, life: number, c: C, c2: C) {
  fx.stream(a, b, { c, w: w * 2.4, life, style: 'comet', I: 2, speed: 4, grow: 0.05, occ: 0.8 });
  fx.stream(a, b, { c: c2, w: w * 1.8, life: life * 1.3, style: 'flow', I: 1.5, speed: 3, grow: 0.07, wobble: w * 0.5, occ: 0.6 });
}

/** Lingering contaminated ground. */
export function fallout(fx: SynFx, g: Vec3, r: number, life: number, c: C = GAMMA, o: { fire?: boolean; c2?: C; follow?: Vec3; mode?: number; I?: number; mist?: C } = {}): Live {
  const at = o.follow ?? g.clone(), I = o.I ?? (o.fire ? 0.9 : 0.45);
  const d = fx.decal(o.mode ?? (o.fire ? 1 : 0), at, r, { c1: c, c2: o.fire ? c : o.c2 ?? c, p: 1, x: o.fire ? 0.6 : 0, life, grow: 0.6, fadeOut: 2, tick: (s) => { s.obj.position.copy(at); s.u.uP.value = I * (0.5 + 0.5 * Math.exp(-s.t / 3)); } });
  const l = fx.glow(up(at, 3), o.fire ? EMBER : c, 1, r * 2, life);
  return fx.live(life, (dt) => {
    for (let i = fx.n((6 + r * 1.5) * dt); i > 0; i--) {
      const p = ring(at, rnd(0, TAU), Math.sqrt(Math.random()) * r * 0.8, 0.2), roll = Math.random();
      if (roll < 0.6) fx.s('mote', p, { v: V(rnd(-0.4, 0.4), rnd(0.8, 2.5), rnd(-0.4, 0.4)), em: c, s0: rnd(0.04, 0.09), s1: 0.02, life: rnd(1.5, 3), heat: 2.5, turb: 2, nat: o.fire && roll < 0.3 ? 1 : 0 });
      else if (o.fire && roll < 0.8) fx.s('flame', p, { s0: rnd(0.8, 1.8), life: rnd(0.6, 1.2), nat: roll < 0.72 ? 1 : 0, em: c, heat: 1.2 });
      else fx.s('wisp', up(p, 0.8), { v: V(rnd(-0.5, 0.5), rnd(0.4, 1), rnd(-0.5, 0.5)), s0: 1.5 + r * 0.1, s1: 3 + r * 0.2, life: rnd(2, 3), col: o.mist ?? (o.fire ? SOOT : ASH), em: c, heat: o.mist ? 0.15 : 0.35, a: 0.6, occ: o.mist ? 0.8 : 0.5 });
    }
  }, { end: () => { d?.stop(1.5); l.stop(1); } });
}

/** Detonation and rising mushroom cloud, throwing out both elements. */
export function mushroom(fx: SynFx, g: Vec3, r: number, c: C, c2: C, life = 9, nat = 1) {
  baseCloud(getFx(fx.ctx), g, r, { main: c, hot: 0xffffff, deep: c2, smoke: SOOT }, life);
  const m = up(g, r * 0.5);
  fx.star(m, r * 2.6, c2, 1, 0.5);
  front(fx, g, r * 4, c2, { life: 1.3, I: 1.2 });
  fx.sparks(m, c, 60, r * 4, { life: 1.4, size: 0.1, len: 2, grav: 9 });
  fx.sparks(m, c2, 60, r * 4, { life: 1.4, size: 0.1, len: 2, nat, grav: 9 });
  fx.motes(m, c, 60, r * 2.5, { spread: r, life: 4, size: 0.14 });
  fx.debris(g, 18, 20 + r * 0.6, 0.4 + r * 0.03, { look: 'magma', heat: 1.5, trail: c, spread: r * 0.5, life: 4 });
  fx.decal(0, g, r * 2, { c1: c, c2, p: 1.3, x: nat * 0.6, life: life + 6, cool: 4, grow: 0.4 });
}

/** Particles spiralling into a point. */
export function inflow(sc: Scope, c: Vec3, r: number, col: C, rate: number, o: { flat?: number; dust?: C; life?: number } = {}) {
  const fx = sc.fx, L = o.life ?? 0.8;
  return sc.emit(rate, () => {
    const d = rdir(); d.y *= o.flat ?? 0.3; d.normalize();
    const p = c.clone().addScaledVector(d, r * rnd(0.6, 1));
    const v = V().subVectors(c, p).divideScalar(L).add(V(-d.z, 0, d.x).multiplyScalar(r * 0.7));
    if (o.dust !== undefined && Math.random() < 0.15) fx.s('wisp', p, { v, life: L, s0: r * 0.25, s1: r * 0.08, col: o.dust, a: 0.7, occ: 0.6, em: col, heat: 0.2 });
    else fx.s('streak', p, { v, life: L * rnd(0.7, 1), s0: 0.05, s1: 0.03, em: col, heat: 2, f1: 2, fadeIn: 0.3, fadeOut: 0.3 });
  });
}

/** Orient a lathe (built along +Y) from a toward b. */
export function aim(o: THREE.Object3D, a: Vec3, b: Vec3, r: number) {
  const d = V().subVectors(b, a), L = Math.max(0.01, d.length());
  o.position.copy(a); o.quaternion.setFromUnitVectors(UP, d.divideScalar(L)); o.scale.set(r, L, r);
}

