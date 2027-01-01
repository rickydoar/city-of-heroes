import * as THREE from 'three';
import type { Entity, HeroSocket, Vec3 } from '@/contracts';
import { cluster, encase, frostWalls, linger as coldLinger, nova as iceNova } from '@/powers/g/vfx/effects';
import type { K } from '../core';
import { BOOMS as FIRE } from '../fx/flipbook';
import { DUST, HUE, P, R, S, SIM, SOOT, synFx, type SynFx, type Task } from './core';
import { TAU, UP, V, dir3, in3, mix, out3, pick, polar, rr, sat, smooth } from './glsl';
import { around, away, blast, boomFeel, column, comet, jets, linger, mark, pool, quake, quakeFeel, shell, strike, surge, wall, wave } from './recipes';
import { BOOMS } from './sims';
import { plates, sheath, skin, type Skin } from './skin';

const up = (p: Vec3, h: number) => V(p.x, p.y + h, p.z);
const _v = V(), _p = V();
const own = <T extends { stop(): void }>(k: K, h: T) => { k.cleanup(() => h.stop()); return h; };
const keep = (k: K, t: Task | null) => { if (t) { const off = k.cleanup(() => t.stop()); const s = t.stop; t.stop = () => { off(); s(); }; } return t; };
const body = (k: K) => k.p.avatar.object;
const scaleOf = (k: K) => Math.max(1, k.p.height / 1.8);
const sock = (k: K, s: HeroSocket, o = V()) => k.p.avatar.socketWorld(s, o);

/** Load what a synergy will need before its first cast. */
export function warm(k: K) {
  const fx = synFx(k.ctx);
  if (k.id === 'syn.titanForm') void fx.rocks;
  if (k.id === 'syn.blizzardFront') void fx.ice;
  if (k.type === 'fire') fx.sims.warm('ball', 'ball2', 'flame', 'blaze', ...BOOMS);
  else if (k.type !== 'physical' && k.type !== 'cold') fx.sims.warm(...BOOMS);
  return fx;
}

// ---------------------------------------------------------------- dives
/** Tracks a climb-and-dive. */
function diveTrack(k: K, fx: SynFx, to: Vec3, onApex: (p: Vec3, d: Vec3) => void, tick: (p: Vec3, prev: Vec3, d: Vec3, down: boolean, dt: number, t: number) => void, end: () => void) {
  const prev = k.chest(), p = k.chest(), d = V(0, 1, 0); let down = false;
  const task = fx.anim(4, (_k, dt, t) => {
    sock(k, 'chest', p);
    _v.subVectors(p, prev); const l = _v.length();
    if (l > 1e-3) {
      d.copy(_v).divideScalar(l);
      if (!down && d.y < -0.3) { down = true; d.subVectors(to, p).normalize(); onApex(p, d); }
      tick(p, prev, d, down, dt, t);
    }
    prev.copy(p);
  }, end);
  return keep(k, task)!;
}

export function meteorFlight(k: K, to: Vec3) {
  const fx = synFx(k.ctx), g0 = fx.ground(k.pos), air = new THREE.Color(0.8, 0.82, 0.85);
  quake(fx, g0, 7, { dust: 0.6, debris: 0.5 });
  const trails = [0, 1, 2, 3].map((i) => fx.trail(air, i < 2 ? 0.35 : 0.6, i < 2 ? 0.9 : 0.5, R.AIR, 0.6, 3));
  let ring = 0;
  const t1 = V(), t2 = V();
  return diveTrack(k, fx, to, (p, d) => {
    fx.ph.vaporRing(p, d, 9, { n: 30, a: 0.5, life: 0.8 }); fx.ph.pressure(p, 14, { k: 1.5, life: 0.5 });
    fx.ctx.cam?.fovKick(10, 0.5);
  }, (p, _prev, d, down, dt, t) => {
    trails[0].push(sock(k, 'handL', _p)); trails[1].push(sock(k, 'handR', _p));
    t1.crossVectors(d, UP); if (t1.lengthSq() < 1e-3) t1.set(1, 0, 0); t1.normalize(); t2.crossVectors(d, t1);
    for (let i = 0; i < 2; i++) { const a = t * 30 + i * Math.PI; trails[2 + i].push(_p.copy(p).addScaledVector(t1, Math.cos(a) * 1.6).addScaledVector(t2, Math.sin(a) * 1.6)); }
    if (down) {
      // streaks of torn air peeling off the bow shock
      for (let j = 0; j < 7; j++) {
        const a = j * 0.9 + t * 3, w = 1.2 + (j % 3) * 0.7;
        fx.b.ribbon(fx.path(12, (s, q) => { const r = 0.3 + w * Math.sqrt(s) * 1.6; q.copy(p).addScaledVector(d, 1.5 - s * 12).addScaledVector(t1, Math.cos(a) * r).addScaledVector(t2, Math.sin(a) * r); }), (s) => 0.15 + s * 0.5, air, (s) => Math.sin(s * Math.PI) * 0.6, R.AIR, { seed: j, tile: 0.2, speed: 4 });
      }
      if ((ring -= dt) <= 0) { ring = 0.1; fx.ph.vaporRing(p, d, 5, { n: 14, a: 0.3, life: 0.4 }); }
      fx.ph.airStreaks(p.clone().addScaledVector(d, 6), d.clone().negate(), 14, 90, { r: 5, spread: 0.05, len: 0.1, a: 0.6 });
      // the ground below starts to tremble under the pressure front
      const h = p.y - to.y;
      if (h < 40) { fx.ph.grit(to, 10, 8); if (Math.random() < 0.5) fx.cloud(polar(to, rr(2, 10), rr(0, TAU), 0.5), 1.5, { s1: 4, life: 1, a: 0.3, floor: to.y }); }
    }
  }, () => { trails.forEach((t) => t.end()); });
}

export function meteorImpact(k: K, g: Vec3) {
  const fx = synFx(k.ctx), ph = fx.ph;
  quakeFeel(fx, g, 30, 1);
  fx.base.wave(g, 0.45, 0.5, 42); fx.base.screen?.chromatic(0.3, 0.3); fx.ctx.cam?.fovKick(12, 0.6); fx.base.sfx('thunder', g, 0.8, 1.3);
  quake(fx, g, 30, { dust: 0.5, debris: 0.8 });
  // supersonic pressure: stacked condensation rings
  ph.pressure(g, 36, { dome: true, k: 1.5, life: 0.6 });
  for (let i = 0; i < 2; i++) fx.after(i * 0.08, () => ph.vaporRing(up(g, 8 + i * 10), UP, 16 - i * 4, { n: 28, a: 0.35, life: 0.8, drift: 6 }));
  wall(fx, g, 46, 4, null, { life: 1.4, occ: 0.3, r0: 18, delay: 0.1 });
  wave(fx, g, 48, null, { life: 1, occ: 0.5, delay: 0.12 });
  // crown of heaved roadbed
  const n = Math.max(8, fx.n(16));
  for (let i = 0; i < n; i++) {
    const a = around(fx, g, i, n, 20), d = rr(11, 17), p = fx.ground(polar(g, d, a));
    if (!fx.open(p, g.y)) continue;
    const s = rr(1.4, 2.8);
    fx.rocks.erupt(p, { shape: 'roadslab', width: s, height: s * 1.3, dir: V(Math.cos(a) * rr(0.8, 1.6), 1, Math.sin(a) * rr(0.8, 1.6)), hold: rr(6, 8), sink: 1.5, delay: 0.05 + (d - 11) * 0.02 });
  }
  jets(fx, g, 26, 8, { r0: 16, power: 1.1, size: 1.3 });
  // columns of dust boiling up around the rim, leaving the middle open
  for (let i = 0, m = fx.n(12); i < m; i++) {
    const a = around(fx, g, i, m, 24), p = polar(g, rr(24, 34), a, 2);
    fx.cloud(p, rr(2.5, 4), { v: V(Math.cos(a) * 6, rr(10, 26), Math.sin(a) * 6), s1: rr(5, 7), life: rr(3, 4.5), a: 0.3, drag: 1.6, rise: 1.5, floor: g.y, delay: rr(0.1, 0.6), c: DUST.clone().multiplyScalar(rr(0.7, 1)) });
  }
  fx.rocks.debris(up(g, 1), 18, 26, 0.6, { shape: 'plate', radius: 8, trail: 0.25, life: 5, up: 1.2 });
  ph.sparks(up(g, 0.5), 60, 30);
}
/** Extra violence along one step of a fissure. */
export function fissureStep(k: K, p: Vec3, i: number) {
  const fx = synFx(k.ctx);
  if (i < 6) return;
  if (i % 4 === 0) fx.ph.burstCloud(up(p, 1.5), rr(2, 3), { v: V(0, 6, 0), a: 0.4, life: 1.5 });
  else if (i % 3 === 1) fx.ph.chunks(p, 4, 16, 0.4, { trails: 0.25, even: true, slabs: 0.5 });
}

// ---------------------------------------------------------------- magma
export function burnField(k: K, at: Vec3, r: number, dur: number) {
  const fx = synFx(k.ctx), n = Math.round(3 + r * 0.4);
  for (let i = 0; i < n; i++) {
    const p = fx.ground(polar(at, r * Math.sqrt(rr(0.1, 1)), rr(0, TAU)));
    if (!fx.open(p, at.y) || fx.clearView(p, 10) < 0.5) continue;
    const s = Math.min(1.8, (0.8 + r * 0.06) * rr(0.7, 1.3));
    pool(fx, p, s * 1.3, HUE.fire, dur + 1.5);
    fx.ph.flip.play(s > 1.3 ? 'blaze' : 'flame', p, s, { life: dur * rr(0.8, 1.1), i: 1.6, delay: rr(0, 0.3) });
    fx.ph.flip.play('flame', polar(p, s * 0.6, rr(0, TAU)), s * 0.7, { life: dur * rr(0.6, 1), i: 1.5, delay: rr(0, 0.4) });
    for (let j = 0; j < dur; j++) fx.cloud(up(p, s * 2), s * 0.6, { v: V(0, 2.5, 0), s1: s * 2, life: 3, a: 0.35, c: SOOT, rise: 2.5, drag: 1, delay: j + rr() });
  }
  linger(fx, at, r, dur, HUE.fire, { rate: 10 + r * 2 });
  fx.light(up(at, 2), HUE.fire.hex, 1.5, r * 2 + 6, dur);
}

/** Ring of fire racing outward from the hero. */
function fireRing(fx: SynFx, g: Vec3, r: number, o: { n?: number; size?: number; r0?: number } = {}) {
  const n = Math.max(6, fx.n(o.n ?? 12)), sz = o.size ?? r * 0.22, r0 = o.r0 ?? r * 0.25;
  for (let i = 0; i < n; i++) {
    const a = around(fx, g, i, n, r), p = polar(g, r0, a, sz * 0.5);
    fx.ph.burnPuff(p, V(Math.cos(a) * r * 2.6, rr(1, 4), Math.sin(a) * r * 2.6), sz * rr(1, 1.5), { life: rr(1.4, 2.2), heat: 1.5, burn: 2.2, floor: g.y, rise: 2, drag: 2.6, a: 0.85 });
    if (i % 2 === 0) fx.ph.flip.play(pick(FIRE), polar(g, r * rr(0.55, 0.85), a, sz * 0.7), sz * rr(0.9, 1.3), { life: rr(1.2, 1.8), grow: 1.4, delay: rr(0.05, 0.2), start: 0.05, v: V(Math.cos(a) * 4, 3, Math.sin(a) * 4), drag: 1.5 });
  }
  wall(fx, g, r * 1.15, 1.5 + r * 0.25, HUE.fire, { life: 0.8, heat: 1.3, occ: 0.5, alb: 0x1a1512, r0 });
  wave(fx, g, r * 1.3, HUE.fire, { life: 0.6, heat: 1.3 });
}

export function magmaStart(k: K, g: Vec3, dur: number) {
  const fx = synFx(k.ctx), ph = fx.ph;
  quakeFeel(fx, g, 10, undefined, false);
  ph.cracks(g, 9, 10); ph.pressure(g, 12, { ground: true, k: 1, life: 0.5 });
  mark(fx, g, 9, HUE.fire, { life: dur, heat: 0.95, hold: 1.5, cool: dur - 1.5, pulse: 4, reveal: 0.35 });
  fireRing(fx, g, 10);
  // molten spatter and a spiral of flame climbing the body
  fx.rocks.debris(up(g, 0.5), 16, 13, 0.22, { glow: 0xff4a08, glowAmt: 6, radius: 3, trail: 0.5, life: 3 });
  fx.sparks(up(g, 1), HUE.fire, { n: 80, speed: 18, up: 10, life: 1, size: 0.04 });
  fx.light(up(g, 3), HUE.fire.hex, 3, 24, 0.8);
  const c = k.chest();
  fx.anim(0.7, (u, _dt, t) => {
    for (let j = 0; j < 3; j++) fx.b.ribbon(fx.path(28, (s, p) => { const q = sat(u * 1.6 - s * 0.6); polar(g, mix(4, 0.5, q), j * 2.09 + q * 7 + t * 4, q * 2.6, p); }), (s) => 0.5 * (1 - s * 0.7), HUE.fire, (s) => (1 - s) * (1 - u * u), R.FLOW, { seed: j, tile: 1.5 });
  });
  fx.flash(c, HUE.fire, 2.5, 0.3);
  const sk: Skin = skin(fx, body(k), 'magma', dur, 0.5); own(k, sk); k.s.skin = sk;
  own(k, plates(fx, body(k), 'magma', dur));
  const hands: HeroSocket[] = ['handL', 'handR'];
  const tr = hands.map(() => fx.trail(HUE.fire, 0.2, 0.3, R.FLOW, 0.9));
  const L = fx.light(c, HUE.fire.hex, 1.4, 10, Infinity);
  keep(k, fx.anim(dur, (_u, dt, t) => {
    hands.forEach((h, i) => {
      const p = sock(k, h, _p); tr[i].push(p);
      for (let j = fx.n(dt * 40); j > 0; j--) fx.ph.flip.play(j % 2 ? 'fireball' : 'fireball2', p, rr(0.2, 0.32), { v: V(rr(-0.4, 0.4), rr(1.2, 2.4), rr(-0.4, 0.4)), life: rr(0.25, 0.45), grow: 0.4, i: 1.8 });
      if (Math.random() < dt * 14) fx.spark(p, _v.set(rr(-1, 1), rr(1, 3), rr(-1, 1)), HUE.fire.mid, 5, 0.025, rr(0.5, 1.2), { kind: P.EMBER });
      if (Math.random() < dt * 5) fx.spark(p, _v.set(rr(-0.3, 0.3), 0, rr(-0.3, 0.3)), HUE.fire.mid, 5, 0.03, 0.5, { grav: 14, drag: 0.1 });
      if (Math.random() < dt * 6) fx.cloud(up(p, 0.4), 0.12, { v: V(0, 1.5, 0), s1: 0.5, life: 1.2, a: 0.25, c: SOOT, rise: 1.5 });
    });
    if (L) { L.position.copy(k.chest()); L.intensity = 1.3 + Math.sin(t * 17) * 0.2 + Math.sin(t * 7.3) * 0.2; }
  }, () => { tr.forEach((x) => x.end()); L?.release(); }));
}

export function magmaHit(k: K, at: Vec3, hot: boolean) {
  const fx = synFx(k.ctx), d = at.clone().sub(k.chest()).setY(0).normalize();
  fx.sparks(at, HUE.fire, { n: hot ? 40 : 14, speed: hot ? 16 : 9, dir: d, spread: 0.8, life: 0.6, size: 0.03 });
  fx.ph.flip.play('fireball', at, hot ? 1.3 : 0.7, { life: 0.35, grow: 1.5, i: 1.6 });
  if (!hot) return;
  boomFeel(fx, at, 4);
  if (k.s.skin) k.s.skin.pulse = 1;
  // the blast is thrown forward, away from the hero
  const far = at.clone().addScaledVector(d, 4);
  fx.flash(at, HUE.fire, 3, 0.18);
  for (let i = 0; i < 3; i++) fx.ph.flip.play(pick(FIRE), far.clone().addScaledVector(d, i * 1.8).add(V(rr(-1, 1), 0.5 + i * 0.6, rr(-1, 1))), 1.8 + i * 0.7, { life: 1.2 + i * 0.2, grow: 1.4, delay: i * 0.05, start: 0.06, v: d.clone().multiplyScalar(6).setY(2), drag: 2 });
  for (let i = 0, n = fx.n(10); i < n; i++) fx.ph.burnPuff(at, dir3().multiplyScalar(0.5).add(d).normalize().multiplyScalar(rr(10, 22)), rr(1.2, 2.2), { life: rr(0.8, 1.4), heat: 1.5, burn: 2, drag: 3, rise: 2 });
  fx.rocks.debris(at, 8, 12, 0.16, { glow: 0xff4a08, glowAmt: 6, dir: d, trail: 0.4, life: 2.5 });
  fx.ph.pressure(at, 6, { k: 1.2, life: 0.35 });
  const g = fx.ground(far);
  wave(fx, g, 7, HUE.fire, { life: 0.5 }); mark(fx, g, 4.5, HUE.fire, { life: 5, cool: 2.5 });
  fx.light(up(far, 1), HUE.fire.hex, 3, 20, 0.7);
}
export function magmaSlam(k: K, at: Vec3, r: number) {
  const fx = synFx(k.ctx), g = fx.ground(at);
  fireRing(fx, g, Math.max(6, r * 0.8)); mark(fx, g, Math.max(6, r * 0.8), HUE.fire, { life: 6, cool: 4 });
  fx.rocks.debris(up(g, 0.5), 12, 14, 0.2, { glow: 0xff4a08, glowAmt: 6, radius: 2, trail: 0.4 });
}

// ---------------------------------------------------------------- titan
const EARTH = new THREE.Color(0.32, 0.26, 0.2);
function crags(fx: SynFx, g: Vec3, r: number, n: number, h: number, hold: number) {
  const m = Math.max(4, fx.n(n));
  for (let i = 0; i < m; i++) {
    const a = around(fx, g, i, m, r), d = r * rr(0.6, 1), p = fx.ground(polar(g, d, a));
    if (!fx.open(p, g.y)) continue;
    const hh = h * rr(0.6, 1.3), delay = (d / r) * 0.25;
    fx.rocks.erupt(p, { shape: 'spike', height: hh, width: hh * rr(0.8, 1.1), dir: V(Math.cos(a) * 0.6, 1, Math.sin(a) * 0.6), hold: hold * rr(0.8, 1.2), sink: 1, delay });
    fx.rocks.erupt(polar(p, hh * 0.3, a + 1.5), { shape: 'spike', height: hh * 0.5, dir: V(Math.cos(a + 1) * 0.8, 1, Math.sin(a + 1) * 0.8), hold: hold * 0.8, delay: delay + 0.06 });
    fx.after(delay, () => { if (i % 3 === 0) fx.ph.burstCloud(up(p, 1), hh * 0.3, { c: EARTH, a: 0.35, v: V(0, 3, 0) }); fx.rocks.debris(p, 6, 10, 0.25, { radius: 1 }); });
  }
}

export function titanStart(k: K, g: Vec3, dur: number) {
  const fx = synFx(k.ctx);
  quakeFeel(fx, g, 18, undefined, false);
  fx.ph.crater(fx.ground(g), 5, { life: 10, heave: 0.6 });
  quake(fx, g, 16, { dust: 0.25, debris: 0.6, c: EARTH });
  crags(fx, g, 18, 12, 9, 2.4);
  own(k, skin(fx, body(k), 'stone', dur, 0.8));
  own(k, plates(fx, body(k), 'stone', dur));
  // bedrock torn loose and drawn up into the body
  const c = V();
  for (let i = 0, n = fx.n(26); i < n; i++) {
    const a = rr(0, TAU), from = polar(g, rr(5, 11), a, 0), s = rr(0.25, 0.7), T = rr(0.4, 0.8), dl = rr(0, 0.25), hgt = rr(1, 5);
    fx.rocks.add(i % 3 ? 'chunk' : 'boulder', from, 0.001, (r, dt) => {
      const u = (r.t - dl) / T; if (u < 0) return; if (u >= 1) return false;
      const e = in3(u) * 0.7 + u * 0.3; c.copy(k.pos).y += hgt;
      polar(c, mix(Math.hypot(from.x - c.x, from.z - c.z), 0.5, e), a + e * 2, mix(from.y - c.y, 0, out3(u)), r.pos);
      r.scale.setScalar(s * Math.min(1, u * 5, (1 - u) * 4) + 0.001); r.quat.x += dt; r.quat.normalize();
    }, true);
  }
  // grit sifting off the armour
  keep(k, fx.anim(dur, (_u, dt) => {
    if (Math.random() < dt * 8) { const p = sock(k, pick(['chest', 'handL', 'handR', 'back'] as const)); fx.ph.grit(p, 5, 2); }
  }));
}
export function titanStep(k: K, p: Vec3) {
  const fx = synFx(k.ctx);
  fx.ph.cracks(p, 6, 6); fx.base.shake(0.25);
  wave(fx, p, 9, null, { occ: 0.5, life: 0.5 }); surge(fx, p, 8, { n: 10, a: 0.35, life: 1.6, c: EARTH });
  fx.rocks.debris(p, 10, 7, 0.2, { radius: 3 }); fx.ph.pressure(p, 9, { ground: true, k: 0.7, life: 0.4 });
}
export function titanEnd(k: K) {
  const fx = synFx(k.ctx), c = up(k.pos, 2.5);
  fx.rocks.debris(c, 50, 10, 0.4, { radius: 1.5, life: 4, trail: 0.2 });
  surge(fx, fx.ground(k.pos), 8, { n: 14, c: EARTH, a: 0.45 });
}
export function titanSpike(k: K, p: Vec3, d: Vec3, i: number) {
  const fx = synFx(k.ctx), side = V(-d.z, 0, d.x), h = 5 + i * 1 + rr(0, 1.5);
  const lean = V(d.x * 0.45, 1, d.z * 0.45);
  fx.rocks.erupt(p, { shape: 'spike', height: h, width: h * rr(0.8, 1), dir: lean, hold: 2.4, rise: 0.18, onEnd: i % 4 === 1 ? (q) => { fx.rocks.debris(q, 14, 8, 0.5, { radius: 1.5 }); fx.ph.dustBurst(q, 3, 5, { c: EARTH, a: 0.5 }); } : undefined });
  for (const s of [-1, 1]) fx.rocks.erupt(p.clone().addScaledVector(side, s * rr(3, 5)), { shape: 'spike', height: h * rr(0.5, 0.75), width: h * 0.6, dir: V(d.x * 0.4 + side.x * s * 0.8, 1, d.z * 0.4 + side.z * s * 0.8), hold: 2.2, delay: 0.05 });
  fx.rocks.debris(p, 10, 13, 0.3, { radius: 1.5, trail: 0.2 });
  if (i > 2) fx.ph.burstCloud(up(p, 1.5), 1.5 + h * 0.15, { c: EARTH, a: 0.35, v: V(d.x * 4, 4, d.z * 4) });
}

// ---------------------------------------------------------------- storm
const STORMC = new THREE.Color(0.07, 0.075, 0.09);
export function stormStart(k: K, dur: number) {
  const fx = synFx(k.ctx), c = k.chest().add(V(0, 26, 0)), h = HUE.volt;
  keep(k, fx.dim(0.55, dur));
  own(k, sheath(fx, body(k), h, dur, { flicker: 0.6, i: 1.2, flow: 2 }));
  fx.flash(k.chest(), h, 6, 0.35); fx.sparks(k.chest(), h, { n: 60, speed: 16, grav: 2 });
  fx.bolt(c, k.chest(), h, { w: 1.2, life: 0.4 });
  const fwd = k.aimFlat();
  // a rotating anvil of cloud, carried ahead of the hero so it stays in view
  const layers = [0].map((i) => fx.shape('disc', { h, alb: new THREE.Color(0.06, 0.065, 0.08), occ: 0.5, heat: 0.1, x: [0.12 + i * 0.08, 0.5, 4, 1.4], soft: 6 }));
  const target = V(); let lit = 1, arc = 0;
  k.s.storm = { c, flash: () => { lit = 1; } };
  const place = () => target.copy(k.pos).addScaledVector(fwd.copy(k.aimFlat()), 34).setY(k.pos.y + 17);
  c.copy(place());
  const L = fx.light(c, h.hex, 2, 40, Infinity);
  keep(k, fx.anim(dur + 1, (_u, dt, t) => {
    const e = out3(t / 1) * sat((dur + 1 - t) / 1.2);
    c.lerp(place(), 1 - Math.exp(-dt * 3)); lit = Math.max(0, lit - dt * 4);
    layers.forEach((s) => { s.pos.copy(c).y += 4; s.s(50); s.a = e; s.heat = 0.1 + lit * 0.3; });
    for (let i = fx.n(dt * (t < 0.6 ? 160 : 55) * e); i > 0; i--) {
      const a = rr(0, TAU), d = 44 * Math.sqrt(Math.random());
      polar(c, d, a, rr(-5, 6) - (1 - d / 44) * 6, _p); if (_p.distanceTo(fx.cam) < 22) continue;
      fx.cloud(_p, rr(7, 11), { v: _v.copy(k.p.velocity).multiplyScalar(0.6), s1: rr(12, 17), life: rr(1.8, 2.8), a: 0.75 * e, c: STORMC, aspect: 1.6, rot: rr(-0.2, 0.2), spin: 0.05, drag: 1, rise: 0, swirl: 0.5, c0: c, sim: SIM.BILLOW });
    }
    if ((arc -= dt) <= 0 && t < dur) {
      arc = rr(0.08, 0.25);
      const a = polar(c, rr(5, 28), rr(0, TAU), -2), b = polar(a, rr(10, 20), rr(0, TAU), rr(-2, 2));
      fx.bolt(a, b, h, { w: 1.4, life: 0.2, forks: 4 }); fx.flash(a, h, 16, 0.25, 0.9, S.GLOW);
      const ch = k.chest();
      fx.bolt(ch, ch.clone().addScaledVector(dir3(), rr(2, 4)), h, { w: 0.3, life: 0.12, jag: 0.25 });
      if (Math.random() < 0.4) fx.bolt(sock(k, 'handL'), sock(k, 'footR'), h, { w: 0.25, life: 0.1, jag: 0.3 });
    }
    // charged wind circling the hero
    const ch = k.chest();
    for (let j = 0; j < 3; j++) fx.b.ribbon(fx.path(24, (s, p) => polar(ch, 1 + s * 1.4, t * 9 + j * 2.1 - s * 2.6, (s - 0.5) * 2 * (j % 2 ? 1 : -1), p)), (s) => 0.3 * (1 - s * 0.6), h, (s) => (1 - s) * e * 0.8, R.FLOW, { seed: j, tile: 1.5 });
    for (let i = fx.n(dt * 30 * e); i > 0; i--) fx.spark(polar(ch, 3, rr(0, TAU), rr(-2, 2), _p), dir3(_v).multiplyScalar(5), h.mid, 4, 0.03, 0.4);
    if (L) { L.position.copy(c).y -= 8; L.intensity = (0.8 + lit * 3) * e; }
  }, () => { layers.forEach((s) => fx.free(s)); L?.release(); k.s.storm = null; }));
}
export function stormBolt(k: K, g: Vec3) {
  const fx = synFx(k.ctx), st = k.s.storm as { c: Vec3; flash(): void } | null;
  const top = st ? V(mix(g.x, st.c.x, 0.4) + rr(-6, 6), Math.max(st.c.y, g.y + 22), mix(g.z, st.c.z, 0.4) + rr(-6, 6)) : undefined;
  st?.flash(); strike(fx, g, 1.2, HUE.volt, top);
}
export function stormArc(k: K, e: Entity) {
  const fx = synFx(k.ctx), m = up(e.position, e.height * 0.55);
  fx.bolt(k.chest(), m, HUE.volt, { w: 0.6, life: 0.25, forks: 3 }); fx.flash(m, HUE.volt, 2.5, 0.2);
  fx.sparks(m, HUE.volt, { n: 16, speed: 12 });
}

// ---------------------------------------------------------------- blizzard
const SNOW = new THREE.Color(0.8, 0.86, 0.92);
export function blizzardStart(k: K, d: Vec3) {
  const fx = synFx(k.ctx), ice = fx.ice, side = V(-d.z, 0, d.x), g0 = fx.ground(k.pos);
  ice.decal(g0, 9, { kind: 'glaze', grow: 0.4, life: 8 }); ice.shards(up(g0, 1), 30, 14, 0.15, { dir: d });
  const front = k.chest(), g = g0.clone(); let live = true, fade = 1;
  const col = ice.lit(1.3);
  // shards riding the gale
  const riders = Array.from({ length: fx.n(30) }, () => ({ c: ice.ice('lance', front, rr(0.5, 1.3), { mode: 'scale', grow: 0.2, life: 3, dir: d, clarity: 0.6 }), o: V(rr(-12, 12), rr(-3, 5), rr(6, 24)), ph: rr(0, 6) }));
  keep(k, fx.anim(3, (_u, dt, t) => {
    if (live) { front.copy(k.chest()); fx.ground(front, g); } else { fade -= dt * 2.5; front.addScaledVector(d, 30 * dt); if (fade <= 0) return false; }
    const e = Math.min(1, t * 5) * sat(fade);
    // spiralling wind
    for (let j = 0; j < 8; j++) {
      const r = 1.5 + j * 1.4;
      fx.b.ribbon(fx.path(24, (s, p) => { const a = t * 12 + j * 1.05 - s * 3; p.copy(front).addScaledVector(d, 22 - s * 22).addScaledVector(side, Math.cos(a) * r * (1.3 - s * 0.6)).y += Math.sin(a) * r * 0.45 * (1.3 - s * 0.6); }), (s) => 0.6 + (1 - s) * 1.6, SNOW, (s) => Math.sin(s * Math.PI) * 0.9 * e, R.AIR, { seed: j * 1.7, speed: 2, tile: 0.12 });
    }
    for (const r of riders) {
      if (!live) { if (r.c.alive && !r.c.vel) { r.c.vel = d.clone().multiplyScalar(40); r.c.life = r.c.t + 0.5; r.c.floor = g.y; } continue; }
      r.c.pos.copy(front).addScaledVector(side, r.o.x + Math.sin(t * 5 + r.ph)).addScaledVector(d, r.o.z); r.c.pos.y = Math.max(g.y + 0.5, front.y + r.o.y);
    }
    if (!live) return;
    // driven snow ahead of and around the hero
    for (let i = fx.n(dt * 1400); i > 0; i--) {
      const x = rr(-16, 16), z = rr(-4, 30), y = Math.pow(Math.random(), 1.5) * 12, sp = rr(50, 90), st = i % 3 > 0;
      ice.emit({ kind: st ? 'streak' : i % 2 ? 'glint' : 'flake', x: g.x + d.x * z + side.x * x, y: g.y + y, z: g.z + d.z * z + side.z * x, vx: d.x * sp + side.x * x * 1.5, vy: rr(-6, 4), vz: d.z * sp + side.z * x * 1.5, life: rr(0.3, 0.7), size: st ? 0.06 : 0.1, size1: st ? 0.05 : 0.08, alpha: st ? 0.9 : 1, drag: 1, floor: g.y, ...(st ? col : {}) });
    }
    // rolling banks of spindrift on both flanks
    for (let i = fx.n(dt * 70); i > 0; i--) {
      const s = i % 2 ? 1 : -1, x = s * rr(5, 16);
      _p.copy(g).addScaledVector(side, x).addScaledVector(d, rr(14, 30)); _p.y += rr(0.8, 3);
      fx.cloud(_p, rr(2, 3), { v: _v.copy(d).multiplyScalar(rr(40, 65)).addScaledVector(side, s * 8).setY(rr(1, 4)), s1: rr(4, 6), life: rr(0.8, 1.4), a: 0.35, c: SNOW, drag: 2.2, rise: 0.5, floor: g.y, aspect: 1.5, rot: 0, spin: 0.1 });
    }
  }, () => { for (const r of riders) r.c.alive = false; }));
  let n = 0;
  return {
    step(at: Vec3) {
      n++;
      // the frost runs out ahead of the hero
      at = fx.ground(at.clone().addScaledVector(d, 14));
      ice.decal(at, 9, { kind: n % 2 ? 'glaze' : 'frost', along: d, stretch: 1.8, grow: 0.5, life: 9 });
      if (n % 2) ice.decal(at, 11, { kind: 'snow', along: d, stretch: 1.6, grow: 1.2, life: 9, opacity: 0.7 });
      for (const s of [-1, 1]) {
        const p = fx.ground(at.clone().addScaledVector(side, s * rr(5, 11)).addScaledVector(d, rr(-4, 4)));
        if (!fx.open(p, at.y)) continue;
        const lean = d.clone().addScaledVector(side, s * 0.8).normalize();
        cluster(ice, p, rr(3.5, 6.5), { n: 3, lean, life: rr(4, 6), end: n % 3 ? 'melt' : 'shatter', kind: pick(['spire', 'blade', 'splinter'] as const) });
        ice.ice('slab', p.clone().addScaledVector(side, -s * 2.5), rr(1.5, 2.5), { dir: V(lean.x, 1, lean.z), life: 5, delay: 0.05 });
      }
      if (n % 2) ice.groundFog(at, 10, 3, { alpha: 0.2, life: 3 });
      if (n % 2 === 0) frostWalls(ice, at, 22, 4, 9);
    },
    freeze(e: Entity) { if (e.alive && e.height < 6) encase(ice, e.position.clone(), e.radius, e.height, 3.8, e.object); },
    end() {
      live = false;
      const at = fx.ground(k.pos);
      iceNova(ice, at.clone().addScaledVector(d, 8), 12, { spikes: 10, h: 4.5, life: 5, kind: 'glaze', end: 'shatter' });
      coldLinger(ice, at, 12, 5, 5);
    },
  };
}
export function iceBurst(k: K, at: Vec3, r: number) { iceNova(synFx(k.ctx).ice, at, r, { spikes: 10, h: 4, life: 3.5, end: 'shatter' }); }

// ---------------------------------------------------------------- gamma
const TOXIC = new THREE.Color(0.16, 0.24, 0.1);
function gammaRing(fx: SynFx, g: Vec3, r: number, power = 1) {
  const h = HUE.gamma;
  wave(fx, g, r * 1.2, h, { life: 0.7, heat: 1.3 * power });
  wave(fx, g, r * 0.9, h, { life: 0.6, heat: 1, delay: 0.15, occ: 0.1 });
  wall(fx, g, r, 2 + r * 0.2, h, { life: 0.8, heat: 1.2 * power, occ: 0.35, alb: TOXIC, r0: r * 0.3 });
  const n = Math.max(5, fx.n(9));
  for (let i = 0; i < n; i++) {
    const a = around(fx, g, i, n, r), p = polar(g, r * rr(0.5, 0.8), a, r * 0.1);
    fx.sims.play(pick(BOOMS), p, r * rr(0.16, 0.24), h, { life: rr(1.2, 1.7), grow: 1.5, delay: rr(0.05, 0.2), start: 0.05, end: 0.7, heat: 1.1 * power, cool: 0.6, smoke: 0.25, v: V(Math.cos(a) * r * 0.5, r * 0.4, Math.sin(a) * r * 0.5), drag: 1.5 });
  }
  fx.sparks(up(g, 1), h, { n: 60 * power, speed: r * 2.2, flat: true, up: 6, life: 0.8, size: 0.05, r: 2 });
  fx.embers(up(g, 1), h, { n: 40 * power, speed: r, r: r * 0.5, size: 0.08, life: 2.2 });
}
export function gammaStart(k: K, g: Vec3, dur: number) {
  const fx = synFx(k.ctx), h = HUE.gamma;
  quakeFeel(fx, g, 18, undefined, false);
  quake(fx, g, 14, { dust: 0.15, debris: 0.5 });
  gammaRing(fx, g, 18);
  mark(fx, g, 15, h, { life: 10, heat: 1, cool: 7, pulse: 5, reveal: 0.4 });
  fx.rocks.debris(up(g, 1), 16, 16, 0.35, { glow: h.hex, glowAmt: 5, radius: 5, life: 4 });
  fx.light(up(g, 5), h.hex, 3.5, 36, 1);
  const sk = skin(fx, body(k), 'gamma', dur, 0.6); own(k, sk); k.s.skin = sk;
  own(k, sheath(fx, body(k), h, dur, { push: 0.12, i: 0.4, flow: 0.8 }));
  // energy drawn in, then vented skyward around the body
  fx.sparks(up(g, 3), h, { n: 80, r: 10, inward: true, life: 0.4, size: 0.06 });
  for (let i = 0; i < 5; i++) { const a = around(fx, g, i, 5, 12); column(fx, polar(g, rr(8, 13), a), rr(0.6, 1), rr(12, 20), h, { life: 0.9, delay: 0.1 + i * 0.05, scroll: 3, heat: 1 }); }
  const L = fx.light(up(g, 4), h.hex, 1.6, 18, Infinity);
  const aura = fx.decal('mark', g, 11, { h, heat: 0.6, occ: 0.3, alb: 0x000000, x: [0, 1.2, 6, 0] }, dur, (s, _k, t) => {
    s.pos.x = k.pos.x; s.pos.z = k.pos.z; s.pos.y = fx.floor(k.pos.x, k.pos.y + 1, k.pos.z) + 0.15; s.a = Math.min(1, t * 2, (dur - t) * 2);
  });
  keep(k, aura);
  keep(k, fx.anim(dur, (_u, dt, t) => {
    const S0 = scaleOf(k), c = sock(k, 'chest', V()), beat = 0.5 + 0.5 * Math.sin(t * 6);
    for (let i = fx.n(dt * 40); i > 0; i--) fx.spark(polar(k.pos, rr(0.5, 1) * S0 * 0.5, rr(0, TAU), rr(0.2, 1.8) * S0, _p), _v.set(rr(-1, 1), rr(2, 5), rr(-1, 1)), h.mid, 4, rr(0.05, 0.1), rr(0.8, 1.6), { kind: P.EMBER });
    for (let i = fx.n(dt * 12); i > 0; i--) fx.sims.play('ball', sock(k, pick(['handL', 'handR'] as const)), 0.22 * S0, h, { v: V(0, 3, 0), life: 0.6, grow: 1.3, heat: 0.8, cool: 0.8, a: 0.7, smoke: 0.1 });
    if (Math.random() < dt * 3) fx.cloud(up(c, S0 * 0.6), 0.25 * S0, { v: V(0, 3, 0), s1: S0 * 0.8, life: 1.5, a: 0.2, c: TOXIC, rise: 2 });
    if (Math.random() < dt * 4) { const e = k.nearest(k.pos, 12); if (e) fx.bolt(c, up(e.position, e.height * 0.5), h, { w: 0.4, life: 0.15, jag: 0.2 }); }
    if (L) { L.position.copy(c).y += 1; L.intensity = 1.2 + beat * 0.6; }
  }, () => L?.release()));
}
export function gammaTick(k: K) {
  const fx = synFx(k.ctx);
  if (k.cd('gw', 1)) wave(fx, k.pos, 12, HUE.gamma, { life: 0.8, heat: 0.7, occ: 0 });
}
export function gammaEnd(k: K) {
  const fx = synFx(k.ctx), c = up(k.pos, 2);
  fx.embers(c, HUE.gamma, { n: 80, speed: 8, r: 1.5 }); surge(fx, fx.ground(k.pos), 8, { c: TOXIC, a: 0.3 });
}
export function gammaPulse(k: K, at: Vec3) {
  const fx = synFx(k.ctx), h = HUE.gamma, d = at.clone().sub(k.pos).setY(0).normalize();
  boomFeel(fx, at, 6);
  if (k.s.skin) k.s.skin.pulse = 1.2;
  const g = fx.ground(at.clone().addScaledVector(d, 3));
  blast(fx, up(g, 2), 5, h, { ground: true, lobes: 3, smoke: 0.2, debris: false });
  gammaRing(fx, g, 11, 0.8);
  for (let i = 1; i <= 3; i++) column(fx, fx.ground(g.clone().addScaledVector(d, i * 4)), 1.4 - i * 0.2, 12 - i * 2, h, { life: 0.6, delay: i * 0.07, scroll: 4 });
  fx.ph.chunks(g, 20, 12, 0.2, { r: 3 }); fx.ph.cracks(g, 7, 6);
}

// ---------------------------------------------------------------- starfall
const STAR = HUE.ion;
export function starRise(k: K) {
  const fx = synFx(k.ctx), g = fx.ground(k.pos);
  wave(fx, g, 10, STAR, { life: 0.6 });
  fx.sparks(up(g, 1), STAR, { n: 50, speed: 14, up: 14, life: 0.8 });
  own(k, sheath(fx, body(k), STAR, 2.6, { i: 1.2, flow: 1.5, push: 0.04 }));
  const tr = [fx.trail(STAR, 0.5, 0.4), fx.trail(STAR, 0.5, 0.4)];
  keep(k, fx.anim(0.45, () => { tr[0].push(sock(k, 'footL', _p)); tr[1].push(sock(k, 'footR', _p)); }, () => tr.forEach((t) => t.end())));
}
export function starHalo(k: K) {
  const fx = synFx(k.ctx), c = k.chest(), d = k.aimFlat(), side = V(-d.z, 0, d.x);
  fx.flash(c, STAR, 5, 0.3);
  fx.light(c, STAR.hex, 3, 40, 1.5);
  // a fan of stars held out ahead of and above the hero
  const ctr = c.clone().addScaledVector(d, 7).add(V(0, 1, 0));
  const slot = (i: number, o = V()) => { const j = (i * 5) % 12, a = -0.5 + (j / 11) * 4.14; return o.copy(ctr).addScaledVector(side, Math.cos(a) * 6).addScaledVector(d, (i % 2) * 1.5).add(_v.set(0, Math.sin(a) * 3.5, 0)); };
  keep(k, fx.anim(1.6, (u, _dt, t) => {
    const e = out3(t / 0.3) * sat((1 - u) * 4);
    for (let j = 0; j < 2; j++) {
      const rad = (1 - j * 0.2) * e;
      fx.b.ribbon(fx.path(40, (s, p) => { const a = -0.5 + s * 4.14; p.copy(ctr).addScaledVector(side, Math.cos(a) * 6 * rad).y += Math.sin(a) * 3.5 * rad; }), (s) => 0.5 * Math.sin(s * Math.PI), STAR, e * 0.6, R.FLOW, { seed: j, tile: 0.5, speed: j ? -2 : 2 });
    }
    for (let i = 0; i < 12; i++) if (t < i * 0.1) { const p = slot(i, _p); fx.b.sprite(p, 1 * e, STAR, 1, S.CORE, i); fx.b.sprite(p, 1.6, STAR, 0.4 * e, S.FLARE, i, 1.5); }
  }));
  return slot;
}
export function starShot(k: K, from: Vec3, to: Vec3, i: number) {
  const fx = synFx(k.ctx), c = comet(fx, from, 0.7, STAR, { tail: 0.4, smoke: i % 3 === 0, light: i % 4 === 0, strands: 0 });
  own(k, c);
  fx.flash(from, STAR, 2.2, 0.15);
  const g = fx.ground(to), T = Math.max(0.2, from.distanceTo(to) / 90);
  fx.decal('wave', g, 5, { h: STAR, heat: 1, occ: 0 }, T, (s, u) => { s.k = 1 - u * 0.8; s.a = u; });
  return {
    move(p: Vec3, u: number) { c.pos.lerpVectors(from, p, smooth(0, 0.8, u)); },
    hit(at: Vec3) {
      c.stop(); boomFeel(fx, at, 4);
      const big = i % 3 === 0;
      blast(fx, at, big ? 6.5 : 5, STAR, { ground: true, lobes: big ? 2 : 1, smoke: 0.35, light: i % 2 === 0, mark: i % 2 === 0, debris: big, life: 1.1 });
      if (big) { column(fx, fx.ground(at), 1.8, 24, STAR, { life: 0.6, scroll: 5, taper: 0.8 }); }
      fx.ph.chunks(at, 8, 10, 0.15, { r: 2 });
    },
  };
}

// ---------------------------------------------------------------- supernova
const SUN = HUE.solar;
export function novaFlight(k: K, to: Vec3) {
  const fx = synFx(k.ctx), g0 = fx.ground(k.pos), ph = fx.ph;
  fireRing(fx, g0, 12); mark(fx, g0, 10, HUE.fire, { life: 6 });
  const sh = sheath(fx, body(k), SUN, 3, { i: 1.4, flow: 3, push: 0.05 });
  const tr = [0, 1, 2].map((i) => fx.trail(i % 2 ? SUN : HUE.fire, 1.2, 0.4, R.FLOW, 0.8));
  const L = fx.light(k.chest(), SUN.hex, 3.5, 40, Infinity);
  const t1 = V(), t2 = V(); let size = 1.5;
  return diveTrack(k, fx, to, (p) => {
    fx.flash(p, SUN, 30, 0.5, 1.3); shell(fx, p, 45, HUE.fire, { life: 0.8, flat: 0.3 });
    fx.sparks(p, SUN, { n: 120, speed: 50, life: 1, size: 0.12, grav: 5 });
    fx.base.screen?.flash(0xffc890, 0.15, 0.3);
    // the target glows under the coming star
    mark(fx, to, 24, HUE.fire, { life: 1.2, heat: 1.1, hold: 1, cool: 0.2, reveal: 0.6, pulse: -8 });
  }, (p, prev, d, down, dt, t) => {
    size = mix(size, down ? 2.8 : 1.6, 1 - Math.exp(-dt * 6));
    fx.b.sprite(p, size * 1.3, SUN, 1, S.CORE, 1); fx.b.sprite(p, size * 3.5, SUN, 0.25, S.GLOW);
    t1.crossVectors(d, UP); if (t1.lengthSq() < 1e-3) t1.set(1, 0, 0); t1.normalize(); t2.crossVectors(d, t1);
    // tongues of plasma streaming back off the bow shock
    for (let j = 0; j < 6; j++) {
      const a = j * 1.05 + t * 4, w = size * (0.5 + (j % 3) * 0.25);
      fx.b.ribbon(fx.path(14, (s, q) => { const r = w * (0.2 + Math.sqrt(s)); q.copy(p).addScaledVector(d, size * (0.8 - s * 7)).addScaledVector(t1, Math.cos(a + s) * r).addScaledVector(t2, Math.sin(a + s) * r); }), (s) => size * 0.35 * Math.sin(Math.min(1, s * 1.2 + 0.1) * Math.PI), j % 3 ? HUE.fire : SUN, (s) => (1 - s) * 0.8, R.FLOW, { seed: j, tile: 0.4, speed: 4 });
    }
    tr.forEach((x, i) => { const a = t * 12 + i * 2.09; x.push(_p.copy(p).addScaledVector(t1, Math.cos(a) * size * 0.8).addScaledVector(t2, Math.sin(a) * size * 0.8)); });
    const len = prev.distanceTo(p), n = Math.min(6, Math.ceil(len / 3));
    for (let i = 0; i < n; i++) {
      _p.lerpVectors(prev, p, i / n).addScaledVector(dir3(), size * 0.6);
      ph.flip.play(i % 2 ? 'fireball' : 'fireball2', _p, size * rr(0.6, 1), { life: rr(0.3, 0.5), grow: 0.5, i: 1.5 });
      if (i % 3 === 0 && !down) ph.burnPuff(_p, dir3().multiplyScalar(4), size * rr(1, 1.5), { life: rr(1.2, 2), heat: 1.4, burn: 4, rise: 1, a: 0.4 });
    }
    fx.sparks(p, HUE.fire, { n: 12, speed: 15, dir: d.clone().negate(), spread: 0.7, life: 0.8, size: 0.08, grav: 4 });
    L?.position.copy(p);
  }, () => { sh.stop(); tr.forEach((x) => x.end()); L?.release(); });
}

export function novaImpact(k: K, g: Vec3) {
  const fx = synFx(k.ctx), ph = fx.ph, F = HUE.fire;
  quakeFeel(fx, g, 45, 1);
  fx.light(up(g, 15), F.hex, 4, 45, 3);
  ph.cracks(g, 24, 20);
  ph.pressure(g, 60, { dome: true, k: 1.5, life: 0.9 }); ph.pressure(g, 70, { ground: true, k: 1.2, life: 1.2 });
  // detonation front
  fx.flash(up(g, 6), SUN, 40, 0.5, 1.2);
  wave(fx, g, 60, F, { life: 1.2, heat: 1.4 }); wave(fx, g, 45, SUN, { life: 1, heat: 1.3, delay: 0.25 });
  wall(fx, g, 60, 9, F, { life: 1.8, heat: 1.2, occ: 0.4, alb: 0x15110f, r0: 22 });
  mark(fx, g, 30, F, { life: 16, heat: 1, hold: 3, cool: 10, reveal: 0.6, pulse: 3 });
  // a crown of fireballs around the hero, so the blast reads from inside it
  const n = Math.max(7, fx.n(10)), a0 = away(fx, g);
  for (let i = 0; i < n; i++) {
    const a = around(fx, g, i, n, 40), d = rr(32, 46), s = rr(6, 9), p = polar(g, d, a, s * 0.6);
    ph.flip.play(FIRE[i % FIRE.length], p, s, { life: rr(2.4, 3.4), grow: 1.5, i: 0.85, delay: (d - 24) * 0.02 + rr(0, 0.3), start: rr(0.02, 0.12), w: rr(0.9, 1.3), v: V(Math.cos(a) * 8, rr(6, 12), Math.sin(a) * 8), drag: 0.8 });
  }
  // the fireball climbs ahead of the player on a stem of burning gas
  let c = fx.ground(polar(g, 50, a0));
  for (const d of [65, 50, 40, 30, 0]) { c = fx.ground(polar(g, d, a0)); if (fx.open(c, g.y)) break; }
  column(fx, c, 8, 120, SUN, { life: 1.4, scroll: 3, taper: 0.7, heat: 1.3 });
  column(fx, c, 13, 90, F, { life: 1.8, scroll: 2, taper: 1, twist: 1.5, delay: 0.1 });
  ph.cataclysm(c, 20);
  // molten ejecta
  ph.chunks(up(g, 2), 24, 30, 0.7, { r: 10, trails: 0.5, burn: true, even: true, up: 10 });
  fx.rocks.debris(up(g, 2), 24, 30, 0.6, { glow: 0xff4a08, glowAmt: 6, radius: 10, trail: 0.3, life: 5, up: 1.3 });
  fx.sparks(up(g, 4), F, { n: 300, speed: 60, up: 25, life: 1.8, size: 0.1, drag: 1, r: 6 });
  fx.embers(up(g, 8), F, { n: 200, speed: 25, r: 20, life: 4, size: 0.15 });
}
