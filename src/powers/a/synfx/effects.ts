import * as THREE from 'three';
import type { Entity, HeroSocket, Vec3 } from '@/contracts';
import { cluster, encase, frostWalls, linger as coldLinger, nova as iceNova } from '@/powers/g/vfx/effects';
import type { K } from '../core';
import { DUST, HUE, P, R, S, SIM, SOOT, VAPOR, synFx, type SynFx, type Task } from './core';
import { TAU, UP, V, dir3, in3, mix, out3, pick, polar, rr, sat, smooth } from './glsl';
import { around, away, blast, boomFeel, column, comet, fire, jets, linger, mark, pool, quake, quakeFeel, rift, shell, shock, spray, strike, surge, wall, wave } from './recipes';
import { BOOMS, FIRES } from './sims';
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
  if (k.id === 'syn.titanForm' || k.id === 'syn.meteorDive') void fx.rocks;
  if (k.id === 'syn.blizzardFront') void fx.ice;
  if (k.type === 'fire') fx.sims.warm('ball', ...FIRES);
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

const KIN = HUE.kinetic;
export function meteorFlight(k: K, to: Vec3) {
  const fx = synFx(k.ctx), g0 = fx.ground(k.pos), air = new THREE.Color(0.8, 0.82, 0.85);
  fx.calm(to, 70, 9, { dust: 0.15, fire: 0.15, debris: 0.35, slabs: 0.2, id: 'meteor' });
  quake(fx, g0, 7, { dust: 0.2, debris: 0.4 });
  shock(fx, up(g0, 0.5), 12, null, { occ: 0.6, life: 0.5 });
  const trails = [0, 1, 2, 3].map((i) => fx.trail(air, i < 2 ? 0.3 : 0.5, i < 2 ? 0.9 : 0.5, R.AIR, 0.6, 3));
  const hot = [0, 1, 2].map(() => fx.trail(KIN, 0.5, 0.35, R.FLOW, 0.9));
  const bow = fx.shape('sheath', { h: KIN, heat: 1.1, occ: 0.3, alb: VAPOR, x: [5, 0, 0, 0], soft: 1 }); bow.a = 0;
  let ring = 0;
  const t1 = V(), t2 = V();
  return diveTrack(k, fx, to, (p, d) => {
    shock(fx, p, 16, null, { n: d, occ: 0.7, life: 0.6 }); shock(fx, p, 10, KIN, { n: d, life: 0.4, delay: 0.05 });
    fx.ph.pressure(p, 14, { k: 1.5, life: 0.5 }); fx.flash(p, KIN, 6, 0.25);
    fx.ctx.cam?.fovKick(10, 0.5);
    // the landing zone is marked by converging pressure
    fx.decal('wave', to, 22, { h: KIN, heat: 0.9, occ: 0.3 }, 0.5, (s, u) => { s.k = 0.8 * (1 - u); s.a = u; });
  }, (p, _prev, d, down, dt, t) => {
    trails[0].push(sock(k, 'handL', _p)); trails[1].push(sock(k, 'handR', _p));
    t1.crossVectors(d, UP); if (t1.lengthSq() < 1e-3) t1.set(1, 0, 0); t1.normalize(); t2.crossVectors(d, t1);
    for (let i = 0; i < 2; i++) { const a = t * 30 + i * Math.PI; trails[2 + i].push(_p.copy(p).addScaledVector(t1, Math.cos(a) * 1.6).addScaledVector(t2, Math.sin(a) * 1.6)); }
    if (down) {
      // air compressed ahead of the fists glows with friction
      bow.pos.copy(p).addScaledVector(d, -4); bow.face(d); bow.s(1.5, 6.5, 1.5); bow.a = 0.9;
      fx.b.sprite(_p.copy(p).addScaledVector(d, 1.6), 1.6, KIN, 1, S.CORE, 2);
      hot.forEach((x, i) => { const a = t * 20 + i * 2.09; x.push(_p.copy(p).addScaledVector(t1, Math.cos(a)).addScaledVector(t2, Math.sin(a))); });
      for (let j = 0; j < 6; j++) {
        const a = j * 1.05 + t * 3, w = 1.2 + (j % 3) * 0.6;
        fx.b.ribbon(fx.path(12, (s, q) => { const r = 0.4 + w * Math.sqrt(s) * 1.5; q.copy(p).addScaledVector(d, 1.8 - s * 9).addScaledVector(t1, Math.cos(a) * r).addScaledVector(t2, Math.sin(a) * r); }), (s) => 0.15 + s * 0.3, j % 2 ? KIN : air, (s) => Math.sin(s * Math.PI) * (j % 2 ? 0.8 : 0.5), j % 2 ? R.FLOW : R.AIR, { seed: j, tile: 0.3, speed: 4 });
      }
      if ((ring -= dt) <= 0) { ring = 0.08; shock(fx, p, 6, null, { n: d, occ: 0.5, life: 0.35 }); }
      fx.ph.airStreaks(p.clone().addScaledVector(d, 6), d.clone().negate(), 10, 90, { r: 5, spread: 0.05, len: 0.1, a: 0.5 });
      fx.sparks(p, KIN, { n: 8, speed: 30, dir: d.clone().negate(), spread: 0.5, life: 0.4, size: 0.05, grav: 0 });
      // the ground below starts to tremble under the pressure front
      if (p.y - to.y < 40) fx.ph.grit(to, 10, 8);
    }
  }, () => { trails.forEach((t) => t.end()); hot.forEach((t) => t.end()); fx.free(bow); });
}

/** Crown of heaved pavement framing the hero, open toward the camera. */
function crown(fx: SynFx, g: Vec3, r: number, n: number, size: number, hold: number, glow?: number) {
  const a0 = away(fx, g), m = Math.max(6, fx.n(n));
  for (let i = 0; i < m; i++) {
    const a = a0 + ((i + rr(0.2, 0.8)) / m - 0.5) * 4.4, d = r * rr(0.85, 1.2), p = fx.ground(polar(g, d, a));
    if (!fx.open(p, g.y)) continue;
    // lower in the middle of the view so the street beyond stays visible
    const mid = Math.abs(Math.sin((a - a0) * 0.5)), s = size * rr(0.7, 1.2) * (0.65 + mid), lean = rr(0.7, 1.3);
    fx.rocks.erupt(p, { shape: 'roadslab', width: s, height: s * 1.2, dir: V(Math.cos(a) * lean, 1, Math.sin(a) * lean), hold: hold * rr(0.85, 1.1), sink: 1.5, rise: 0.18, delay: rr(0, 0.08), glow, glowAmt: 2.5 });
  }
}

export function meteorImpact(k: K, g: Vec3) {
  const fx = synFx(k.ctx), ph = fx.ph;
  fx.calm(g, 70, 8, { dust: 0.15, fire: 0.15, debris: 0.35, slabs: 0.2, id: 'meteor' });
  quakeFeel(fx, g, 30, 1, false);
  fx.base.wave(g, 0.45, 0.5, 42); fx.base.screen?.chromatic(0.3, 0.3); fx.ctx.cam?.fovKick(12, 0.6); fx.base.sfx('thunder', g, 0.8, 1.3);
  const a0 = away(fx, g), c = polar(g, 3, a0, 1.5);
  // impact: a white-hot instant, then concentric fronts
  fx.flash(c, KIN, 6, 0.25, 0.8); fx.light(up(g, 4), KIN.hex, 4, 40, 0.8);
  ph.pressure(g, 36, { dome: true, k: 1.5, life: 0.6 }); ph.pressure(g, 40, { ground: true, k: 1, life: 0.7 });
  shock(fx, up(g, 0.8), 34, KIN, { life: 0.55, heat: 1, r0: 8 });
  shock(fx, up(g, 2), 46, null, { life: 0.9, occ: 0.55, delay: 0.08 });
  for (let i = 0; i < 3; i++) shock(fx, up(g, 6 + i * 9), 20 - i * 4, null, { life: 0.6, occ: 0.5, delay: 0.04 + i * 0.07 });
  wave(fx, g, 40, KIN, { life: 0.8, heat: 0.75 }); wave(fx, g, 50, null, { life: 1.1, occ: 0.5, delay: 0.12 });
  wall(fx, g, 40, 3, null, { life: 1.1, occ: 0.35, r0: 12, delay: 0.05 });
  mark(fx, g, 16, KIN, { life: 12, heat: 1, hold: 0.2, cool: 2.2, reveal: 0.2, occ: 0.9 });
  ph.cracks(g, 22, 12);
  for (let i = 0; i < 6; i++) { const a = i * 1.047, d = V(Math.cos(a), 0, Math.sin(a)); rift(fx, g.clone().addScaledVector(d, 3), d, Math.max(8, Math.min(34, fx.run(g, a, 36))), 0.7, KIN, { life: 10, reveal: 0.8, cool: 2.5 }); }
  crown(fx, g, 12, 14, 1.7, 8);
  crown(fx, g, 18, 10, 1.4, 7);
  // bedrock punched up through the road along both flanks
  for (let i = 0; i < 8; i++) {
    const s = i % 2 ? 1 : -1, j = i >> 1, a = a0 + s * (1.1 - j * 0.25), d = Math.min(14 + j * 6, fx.run(g, a, 36) - 2), p = fx.ground(polar(g, d, a));
    if (d > 8 && fx.open(p, g.y)) fx.rocks.erupt(p, { shape: 'crag', height: 5 + j * 2.2, width: 5 + j * 1.6, dir: V(Math.cos(a) * 0.7, 1, Math.sin(a) * 0.7), hold: 7, sink: 1.5, delay: 0.08 + j * 0.08, tint: 0.7 });
  }
  // ejecta thrown up and away from the camera
  spray(fx, g, 12, 30, KIN, { life: 1, w: 0.25, r0: 11, grav: 30, arc: 2.6 });
  spray(fx, g, 8, 30, DUST.clone().multiplyScalar(0.7), { life: 1.1, w: 0.5, r0: 10, grav: 26, a: 0.45 });
  for (let i = 0; i < 5; i++) { const a = a0 + (i - 2) * 0.7; fx.rocks.debris(polar(g, 10, a, 1), 7, 16, 0.4, { shape: i % 2 ? 'plate' : 'chunk', radius: 2, dir: V(Math.cos(a) * 0.6, 0.3, Math.sin(a) * 0.6), trail: 0.1, life: 5, up: 1.1 }); }
  fx.sparks(up(g, 1), KIN, { n: 70, speed: 40, up: 16, life: 0.9, size: 0.06, r: 3 });
  // a low skirt of dust and a few distant plumes
  surge(fx, g, 36, { n: 16, r0: 14, size: 2, a: 0.3, life: 1.8, lift: 0.4 });
  for (let i = 0; i < 3; i++) {
    const p = fx.ahead(g, rr(35, 50), 0.8);
    for (let j = 0; j < 3; j++) fx.cloud(up(p, 2 + j * 3), 2.5, { v: V(rr(-2, 2), 10 + j * 5, rr(-2, 2)), s1: 5 + j, life: rr(2.5, 3.5), a: 0.35, drag: 1.6, rise: 1.5, floor: g.y, delay: 0.3 + i * 0.08 + j * 0.1, sim: SIM.BILLOW });
  }
  linger(fx, g, 14, 4, KIN, { rate: 30 });
}
/** Extra violence along one step of a fissure. */
export function fissureStep(k: K, p: Vec3, i: number) {
  const fx = synFx(k.ctx);
  if (i < 3 || fx.clearView(p, 10) < 0.5) return;
  const d = p.clone().sub(k.pos).setY(0).normalize();
  if (i % 2) fx.rocks.debris(p, 4, 14, 0.35, { radius: 1, up: 1.3, life: 3, shape: i % 2 ? 'plate' : 'chunk' });
  fx.sparks(up(p, 0.3), KIN, { n: 10, speed: 14, up: 10, life: 0.6, size: 0.05 });
  if (i % 2 === 0) {
    const s = i % 4 ? 1 : -1, side = V(-d.z * s, 0, d.x * s);
    fx.rocks.erupt(p.clone().addScaledVector(side, 1.6), { shape: 'roadslab', width: rr(0.9, 1.5), height: 1.4, dir: side.multiplyScalar(1.1).setY(1), hold: 6, sink: 1.2 });
    if (i % 4 === 0) fx.cloud(up(p, 1), 1, { v: V(0, 9, 0), s1: 2.4, life: 1.2, a: 0.3, floor: p.y, sim: SIM.BILLOW });
  }
}

// ---------------------------------------------------------------- magma
export function burnField(k: K, at: Vec3, r: number, dur: number) {
  const fx = synFx(k.ctx), n = Math.round(3 + r * 0.4), big = r > 10;
  for (let i = 0; i < n; i++) {
    const p = big ? fx.ahead(at, r * rr(0.45, 1.3), 1.6) : fx.ground(polar(at, r * Math.sqrt(rr(0.1, 1)), rr(0, TAU)));
    if (!fx.open(p, at.y) || fx.clearView(p, big ? 14 : 9) < 0.6) continue;
    const s = Math.min(1.6, (0.7 + r * 0.05) * rr(0.7, 1.2));
    pool(fx, p, s * 1.4, HUE.fire, dur + 1.5);
    fx.ph.flip.play('flame', p, s * 1.3, { life: dur * rr(0.8, 1.1), i: 1.5, delay: rr(0, 0.3) });
    fx.ph.flip.play('blaze', polar(p, s * 0.5, rr(0, TAU)), s * 0.8, { life: dur * rr(0.6, 1), i: 1.4, delay: rr(0, 0.4) });
    for (let j = 0; j < dur; j += 1.5) fx.cloud(up(p, s * 2.2), s * 0.5, { v: V(0, 2.5, 0), s1: s * 1.6, life: 2.6, a: 0.3, c: SOOT, rise: 2.5, drag: 1, delay: j + rr() });
  }
  linger(fx, at, r, dur, HUE.fire, { rate: 10 + r * 2 });
  fx.light(up(at, 2), HUE.fire.hex, 1.5, r * 2 + 6, dur);
}

/** Ring of fire racing outward from the hero, kept low and in front of the camera. */
function fireRing(fx: SynFx, g: Vec3, r: number) {
  const n = Math.max(6, fx.n(10)), a0 = away(fx, g);
  for (let i = 0; i < n; i++) {
    const a = a0 + ((i + 0.5) / n - 0.5) * 3.4, d = V(Math.cos(a), 0, Math.sin(a));
    for (let j = 0; j < 3; j++) {
      const p = fx.ground(polar(g, r * (0.4 + j * 0.25), a + rr(-0.1, 0.1)));
      if (fx.open(p, g.y)) fx.ph.flip.play('flame', p, (1 + r * 0.1) * (1 + j * 0.25), { life: rr(0.5, 0.8), delay: j * 0.07, i: 1.7, grow: 1.3 });
    }
    if (i % 3 === 1) fire(fx, polar(g, r * 0.95, a, 1.2), 1 + r * 0.1, { life: 1.2, delay: 0.15, v: d.multiplyScalar(4).setY(3), drag: 1.5, smoke: 0.4 });
  }
  wall(fx, g, r * 1.15, 1 + r * 0.12, HUE.fire, { life: 0.7, heat: 1.2, occ: 0.4, alb: 0x1a1512, r0: r * 0.35 });
  wave(fx, g, r * 1.3, HUE.fire, { life: 0.6, heat: 1.3 });
  shock(fx, up(g, 0.4), r * 1.3, HUE.fire, { life: 0.45 });
}

export function magmaStart(k: K, g: Vec3, dur: number) {
  const fx = synFx(k.ctx), ph = fx.ph;
  fx.calm(g, 24, 11, { fire: 0.2, dust: 0.2, id: 'magma' });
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
  fx.ph.flip.play('fireball', at, hot ? 0.9 : 0.6, { life: 0.3, grow: 1.4, i: 1.5 });
  if (!hot) return;
  fx.calm(at, 20, 8, { fire: 0.2, dust: 0.2, id: 'magma' });
  boomFeel(fx, at, 4);
  if (k.s.skin) k.s.skin.pulse = 1;
  // the blast is thrown forward, away from the hero
  const far = at.clone().addScaledVector(d, 4);
  fx.flash(at, HUE.fire, 3, 0.18);
  for (let i = 0; i < 3; i++) fire(fx, far.clone().addScaledVector(d, 1 + i * 2).add(V(rr(-1, 1), 0.3 + i * 0.7, rr(-1, 1))), 1.3 + i * 0.5, { life: 1 + i * 0.2, delay: i * 0.05, v: d.clone().multiplyScalar(6).setY(2), drag: 2, smoke: 0.45, cap: 0.22 });
  const g1 = fx.ground(at);
  spray(fx, g1, 10, 16, HUE.fire, { life: 0.7, w: 0.2, arc: 1.6, el: [0.1, 0.8], r0: 1 });
  for (let i = 0; i < 4; i++) fx.ph.flip.play('flame', fx.ground(at.clone().addScaledVector(d, 2 + i * 1.8)), 1.3 + i * 0.35, { life: 0.7, delay: i * 0.05, i: 1.6 });
  fx.rocks.debris(at, 8, 12, 0.16, { glow: 0xff4a08, glowAmt: 6, dir: d, trail: 0.4, life: 2.5 });
  fx.ph.pressure(at, 6, { k: 1.2, life: 0.35 });
  const g = fx.ground(far);
  wave(fx, g, 7, HUE.fire, { life: 0.5 }); mark(fx, g, 4.5, HUE.fire, { life: 5, cool: 2.5 });
  fx.light(up(far, 1), HUE.fire.hex, 3, 20, 0.7);
}
export function magmaSlam(k: K, at: Vec3, r: number) {
  const fx = synFx(k.ctx), g = fx.ground(at);
  fx.calm(g, r + 12, 6, { fire: 0.25, id: 'magma' });
  fireRing(fx, g, Math.max(6, r * 0.8)); mark(fx, g, Math.max(6, r * 0.8), HUE.fire, { life: 6, cool: 4 });
  fx.rocks.debris(up(g, 0.5), 12, 14, 0.2, { glow: 0xff4a08, glowAmt: 6, radius: 2, trail: 0.4 });
}

// ---------------------------------------------------------------- titan
const EARTH = new THREE.Color(0.32, 0.26, 0.2), ORE = HUE.earth;
const ore = { glow: ORE.hex, glowAmt: 0.7 };
function crags(fx: SynFx, g: Vec3, r: number, n: number, h: number, hold: number) {
  const m = Math.max(5, fx.n(n)), a0 = away(fx, g);
  for (let i = 0; i < m; i++) {
    // two ranks flanking the titan, growing with distance, with the line of sight left open
    const s0 = i % 2 ? 1 : -1, u = (i >> 1) / Math.max(1, (m >> 1) - 1), off = s0 * mix(0.95, 0.28, u) + rr(-0.08, 0.08), a = a0 + off;
    const want = r * mix(0.75, 1.8, u), d = Math.min(want, fx.run(g, a, want + 3) - 2);
    const p = fx.ground(polar(g, d, a));
    if (d < 6 || !fx.open(p, g.y)) continue;
    const hh = h * rr(0.85, 1.15) * mix(0.9, 1.6, u), delay = 0.05 + u * 0.3;
    fx.rocks.erupt(p, { shape: 'crag', height: hh, width: hh * rr(1, 1.3), dir: V(Math.cos(a) * 0.45, 1, Math.sin(a) * 0.45), hold: hold * rr(0.85, 1.15), sink: 1, delay, tint: 0.6 });
    for (const s of [-1, 1]) fx.rocks.erupt(polar(p, hh * 0.22, a + s * 1.5), { shape: 'crag', height: hh * rr(0.4, 0.6), width: hh * 0.6, dir: V(Math.cos(a + s) * 0.7, 1, Math.sin(a + s) * 0.7), hold: hold * 0.85, delay: delay + 0.06, tint: 0.6 });
    fx.after(delay, () => {
      if (i % 2) fx.cloud(up(p, 1), hh * 0.15, { c: EARTH, a: 0.3, v: V(0, 4, 0), s1: hh * 0.4, life: 1.4, floor: g.y, sim: SIM.BILLOW });
      fx.rocks.debris(p, 6, 12, 0.3, { radius: 1.5 });
      fx.sparks(up(p, 0.5), ORE, { n: 10, speed: 14, up: 8, life: 0.6, size: 0.05 });
    });
  }
}

export function titanStart(k: K, g: Vec3, dur: number) {
  const fx = synFx(k.ctx);
  fx.calm(g, 45, dur + 2, { dust: 0.15, fire: 0.1, debris: 0.3, slabs: 0.1, id: 'titan' });
  quakeFeel(fx, g, 18, undefined, false);
  quake(fx, g, 16, { dust: 0.1, debris: 0.3, c: EARTH });
  mark(fx, g, 18, ORE, { life: dur, heat: 0.95, hold: 1, cool: dur * 0.8, pulse: 3, reveal: 0.5 });
  for (let i = 0; i < 7; i++) { const a = away(fx, g) + (i - 3) * 0.6; rift(fx, polar(g, 2, a), V(Math.cos(a), 0, Math.sin(a)), rr(14, 24), 0.5, ORE, { life: dur, cool: 6, reveal: 0.35 }); }
  shock(fx, up(g, 0.6), 24, ORE, { life: 0.6 }); wave(fx, g, 24, ORE, { life: 0.7 });
  fx.light(up(g, 5), ORE.hex, 3, 30, 1);
  crags(fx, g, 16, 10, 13, 3.2);
  const sk = skin(fx, body(k), 'stone', dur, 0.8); own(k, sk); k.s.skin = sk;
  own(k, plates(fx, body(k), 'stone', dur));
  // bedrock torn loose and drawn up into the body on streams of grit
  const c = V();
  for (let i = 0, n = fx.n(30); i < n; i++) {
    const a = rr(0, TAU), from = polar(g, rr(6, 13), a, 0), s = rr(0.25, 0.7), T = rr(0.4, 0.8), dl = rr(0, 0.3), hgt = rr(1, 5);
    const rk = fx.rocks.add(i % 3 ? 'chunk' : 'boulder', from, 0.001, (r, dt) => {
      const u = (r.t - dl) / T; if (u < 0) return; if (u >= 1) return false;
      const e = in3(u) * 0.7 + u * 0.3; c.copy(k.pos).y += hgt;
      polar(c, mix(Math.hypot(from.x - c.x, from.z - c.z), 0.5, e), a + e * 2, mix(from.y - c.y, 0, out3(u)), r.pos);
      r.scale.setScalar(s * Math.min(1, u * 5, (1 - u) * 4) + 0.001); r.quat.x += dt; r.quat.normalize();
    }, true);
    rk.glow.copy(ORE.mid); rk.glowAmt = 0.8; rk.tint = 0.6;
  }
  fx.anim(1.1, (u, _dt, t) => {
    for (let j = 0; j < 5; j++) fx.b.ribbon(fx.path(28, (s, p) => { const q = sat(u * 1.5 - s * 0.5); polar(g, mix(11, 1.5, q), j * 1.26 + q * 5 + t * 2, 0.3 + q * 6, p); }), (s) => (j % 2 ? 0.35 : 0.7) * (1 - s * 0.6), j % 2 ? ORE : EARTH, (s) => (1 - s) * (1 - u * u) * (j % 2 ? 1 : 0.6), j % 2 ? R.FLOW : R.AIR, { seed: j, tile: 0.5 });
  });
  // shards orbit the titan while it lasts, and grit sifts off the armour
  const orbit = Array.from({ length: Math.max(5, fx.n(9)) }, (_, i) => ({ r: fx.rocks.add(i % 3 ? 'chunk' : 'boulder', g, 0.001, undefined, true), a: i * 2.4, d: rr(2.6, 3.8), y: rr(1, 5), s: rr(0.2, 0.5) }));
  orbit.forEach((o) => { o.r.glow.copy(ORE.mid); o.r.glowAmt = 0.8; o.r.tint = 0.6; });
  const L = fx.light(up(g, 4), ORE.hex, 1.2, 14, Infinity);
  for (let i = 0; i < 4; i++) { const p = fx.ahead(g, rr(12, 24), 1); column(fx, p, 1.3, rr(14, 22), ORE, { life: 1, delay: 0.1 + i * 0.08, scroll: 3, heat: 1, occ: 0.2, alb: EARTH }); }
  keep(k, fx.anim(dur, (_u, dt, t) => {
    const e = out3((t - 0.5) / 0.6) * sat((dur - t) * 2);
    for (const o of orbit) { o.a += dt * 0.9; polar(k.pos, o.d, o.a, o.y + Math.sin(t * 1.5 + o.a * 3) * 0.4, o.r.pos); o.r.scale.setScalar(o.s * e + 0.001); o.r.quat.y += dt * 0.5; o.r.quat.normalize(); }
    if (Math.random() < dt * 8) { const p = sock(k, pick(['chest', 'handL', 'handR', 'back'] as const)); fx.ph.grit(p, 5, 2); }
    if (Math.random() < dt * 14) fx.spark(polar(k.pos, 1.4, rr(0, TAU), rr(0.5, 5), _p), _v.set(rr(-0.5, 0.5), rr(1, 3), rr(-0.5, 0.5)), ORE.mid, 4, 0.06, 1.2, { kind: P.EMBER });
    if (L) L.position.copy(k.pos).y += 3;
  }, () => { orbit.forEach((o) => o.r.kill()); L?.release(); }));
}
export function titanStep(k: K, p: Vec3) {
  const fx = synFx(k.ctx);
  fx.calm(p, 45, 6, { dust: 0.15, fire: 0.1, debris: 0.3, slabs: 0.1, id: 'titan' });
  fx.ph.cracks(p, 6, 6); fx.base.shake(0.25);
  wave(fx, p, 9, ORE, { occ: 0.4, life: 0.5, heat: 0.7 }); surge(fx, p, 8, { n: 8, a: 0.25, life: 1.3, c: EARTH, size: 1 });
  fx.rocks.debris(p, 10, 7, 0.2, { radius: 3 }); fx.ph.pressure(p, 9, { ground: true, k: 0.7, life: 0.4 });
}
export function titanEnd(k: K) {
  const fx = synFx(k.ctx), c = up(k.pos, 2.5);
  fx.rocks.debris(c, 50, 10, 0.4, { radius: 1.5, life: 4, trail: 0.1, ...ore });
  fx.embers(c, ORE, { n: 60, speed: 8, r: 2, size: 0.08 });
  surge(fx, fx.ground(k.pos), 8, { n: 12, c: EARTH, a: 0.35 });
}
export function titanSpike(k: K, p: Vec3, d: Vec3, i: number) {
  const fx = synFx(k.ctx), side = V(-d.z, 0, d.x), h = 5 + i * 1.1 + rr(0, 1.5);
  if (i === 1) {
    fx.calm(p, 50, 6, { dust: 0.15, fire: 0.1, debris: 0.3, slabs: 0.1, id: 'titan' });
    if (k.s.skin) k.s.skin.pulse = 1.2;
    rift(fx, p.clone().addScaledVector(d, -2), d, 28, 0.9, ORE, { life: 6, reveal: 0.7, cool: 3, hold: 0.8, heat: 1.2 });
    shock(fx, up(p, 0.5), 10, ORE, { life: 0.4 });
  }
  const lean = V(d.x * 0.45, 1, d.z * 0.45), s0 = i % 4 === 1 ? 1 : -1;
  // the tallest crags stand off the centre line so the row reads from behind
  fx.rocks.erupt(p.clone().addScaledVector(side, s0 * 2.5), { shape: 'crag', height: h * 1.3, width: h * 1.1, dir: lean.clone().addScaledVector(side, s0 * 0.35), hold: 2.4, rise: 0.18, tint: 0.6, ...ore, onEnd: i % 4 === 1 ? (q) => { fx.rocks.debris(q, 14, 8, 0.5, { radius: 1.5 }); fx.ph.dustBurst(q, 3, 3, { c: EARTH, a: 0.35 }); } : undefined });
  for (const s of [-1, 1]) fx.rocks.erupt(p.clone().addScaledVector(side, s * rr(4, 6.5)), { shape: 'crag', height: h * rr(0.7, 1), width: h * 0.8, dir: V(d.x * 0.4 + side.x * s * 0.7, 1, d.z * 0.4 + side.z * s * 0.7), hold: 2.2, delay: 0.05, tint: 0.6 });
  fx.rocks.debris(p, 10, 15, 0.35, { radius: 2, trail: 0.1, up: 1.3 });
  fx.sparks(up(p, 0.5), ORE, { n: 24, speed: 18, up: 12, life: 0.7, size: 0.06, r: 2 });
  column(fx, p, 1.8, h * 1.8, ORE, { life: 0.6, scroll: 4, heat: 1.1, occ: 0.2 });
  wave(fx, p, 7, ORE, { life: 0.4, occ: 0.2, heat: 0.8 });
  if (i > 4) for (const s of [-1, 1]) fx.cloud(up(p, 1).addScaledVector(side, s * 4), 1.5, { c: EARTH, a: 0.25, v: V(side.x * s * 8, 4, side.z * s * 8), s1: 3.5, life: 1.5, floor: p.y, sim: SIM.BILLOW });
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
  fx.calm(g, 30, 5, { id: 'storm', fire: 0.15 });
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
  fx.calm(g, 40, dur + 2, { dust: 0.15, fire: 0.1, debris: 0.3, slabs: 0.1, id: 'gamma' });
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
  fx.calm(at, 40, 6, { dust: 0.15, fire: 0.1, debris: 0.3, slabs: 0.1, id: 'gamma' });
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
  if (i % 4 === 0) fx.calm(to, 45, 6, { id: 'starfall', fire: 0.15 });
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
/** Looping prominence between two points on the ground. */
function prominence(fx: SynFx, a: Vec3, b: Vec3, hgt: number, w: number, life: number, delay = 0, h = HUE.fire) {
  const seed = rr(0, 9);
  fx.anim(life, (u) => {
    const grow = out3(u * 2.5), H = hgt * (0.6 + u * 0.6);
    const at = (q: number, p: Vec3) => { const s = q * grow; p.lerpVectors(a, b, s); p.y += Math.sin(s * Math.PI) ** 0.8 * H; return p; };
    for (let j = 0; j < 2; j++) fx.b.ribbon(fx.path(28, (q, p) => { at(q, p); p.y += (j - 0.5) * w * 1.5 * Math.sin(q * Math.PI); }), (q) => w * (2 - j * 0.8) * (1.1 - Math.sin(q * Math.PI) * 0.4) * (1 - u * 0.4), j ? SUN : h, (1 - u * u) * 0.75, R.FLOW, { seed: seed + j, tile: 0.12 / w, speed: 0.8 });
  }, undefined, delay);
}
export function novaFlight(k: K, to: Vec3) {
  const fx = synFx(k.ctx), g0 = fx.ground(k.pos);
  fx.calm(to, 90, 14, { dust: 0.15, fire: 0.12, debris: 0.3, slabs: 0.1, id: 'nova' });
  fireRing(fx, g0, 12); mark(fx, g0, 10, HUE.fire, { life: 6 });
  const sh = sheath(fx, body(k), SUN, 3, { i: 1.2, flow: 3, push: 0.05 });
  const tr = [0, 1, 2].map((i) => fx.trail(i % 2 ? SUN : HUE.fire, 0.7, 0.35, R.FLOW, 0.8));
  const L = fx.light(k.chest(), SUN.hex, 3.5, 40, Infinity);
  const bow = fx.shape('sheath', { h: HUE.fire, heat: 1.2, occ: 0.4, alb: SOOT, x: [5, 0, 0, 0], soft: 1 }); bow.a = 0;
  const t1 = V(), t2 = V(); let size = 1.2;
  return diveTrack(k, fx, to, (p, d) => {
    fx.flash(p, SUN, 14, 0.4, 1); shock(fx, p, 40, SUN, { life: 0.8 }); shock(fx, p, 26, HUE.fire, { n: d, life: 0.6, delay: 0.08 });
    fx.sparks(p, SUN, { n: 120, speed: 50, life: 1, size: 0.12, grav: 5 });
    fx.base.screen?.flash(0xffc890, 0.12, 0.3);
    // the target glows under the coming star
    mark(fx, to, 26, HUE.fire, { life: 1.2, heat: 1.1, hold: 1, cool: 0.2, reveal: 0.6, pulse: 8 });
    fx.decal('wave', to, 40, { h: SUN, heat: 1.1, occ: 0.2 }, 0.7, (s, u) => { s.k = 0.8 * (1 - u); s.a = u; });
  }, (p, prev, d, down, dt, t) => {
    size = mix(size, down ? 2.2 : 1.3, 1 - Math.exp(-dt * 6));
    const nose = _p.copy(p).addScaledVector(d, 1.8);
    fx.b.sprite(nose, size, SUN, 1, S.CORE, 1); fx.b.sprite(nose, size * 3, SUN, 0.25, S.GLOW);
    bow.pos.copy(p).addScaledVector(d, -size * 2.2); bow.face(d); bow.s(size * 0.9, size * 3.4, size * 0.9); bow.a = down ? 1 : 0.6;
    t1.crossVectors(d, UP); if (t1.lengthSq() < 1e-3) t1.set(1, 0, 0); t1.normalize(); t2.crossVectors(d, t1);
    // tongues of plasma streaming back off the bow shock
    for (let j = 0; j < 6; j++) {
      const a = j * 1.05 + t * 4, w = size * (0.6 + (j % 3) * 0.3);
      fx.b.ribbon(fx.path(14, (s, q) => { const r = w * (0.3 + Math.sqrt(s)); q.copy(p).addScaledVector(d, 2 - s * size * 4.5).addScaledVector(t1, Math.cos(a + s) * r).addScaledVector(t2, Math.sin(a + s) * r); }), (s) => size * 0.25 * Math.sin(Math.min(1, s * 1.2 + 0.1) * Math.PI), j % 3 ? HUE.fire : SUN, (s) => (1 - s) * 0.8, R.FLOW, { seed: j, tile: 0.4, speed: 4 });
    }
    tr.forEach((x, i) => { const a = t * 12 + i * 2.09; x.push(_p.copy(p).addScaledVector(t1, Math.cos(a) * size * 0.8).addScaledVector(t2, Math.sin(a) * size * 0.8)); });
    if (!down) for (let i = 0, n = Math.min(3, Math.ceil(prev.distanceTo(p) / 4)); i < n; i++) fx.sims.play('ball', _p.lerpVectors(prev, p, i / n), size * 0.8, HUE.fire, { life: 0.4, grow: 0.5, heat: 1, a: 0.7 });
    fx.sparks(p, HUE.fire, { n: 12, speed: 15, dir: d.clone().negate(), spread: 0.7, life: 0.8, size: 0.08, grav: 4 });
    L?.position.copy(p);
  }, () => { sh.stop(); tr.forEach((x) => x.end()); L?.release(); fx.free(bow); });
}

export function novaImpact(k: K, g: Vec3) {
  const fx = synFx(k.ctx), ph = fx.ph, F = HUE.fire;
  fx.calm(g, 90, 16, { dust: 0.15, fire: 0.12, debris: 0.3, slabs: 0.1, id: 'nova' });
  quakeFeel(fx, g, 45, 1, false);
  fx.light(up(g, 15), F.hex, 4, 45, 3);
  ph.cracks(g, 24, 20);
  ph.pressure(g, 60, { dome: true, k: 0.7, life: 0.5 });
  // Find the longest open run in view, so the heart of the blast stands down the street.
  const h0 = fx.heading(); let a0 = h0, best = -1;
  for (let i = -4; i <= 4; i++) { const a = h0 + i * 0.15, run = fx.run(g, a, 90) - Math.abs(i) * 4; if (run > best) { best = run; a0 = a; } }
  const fwd = V(Math.cos(a0), 0, Math.sin(a0)), side = V(-fwd.z, 0, fwd.x), D = Math.max(28, Math.min(48, fx.run(g, a0, 60) - 8));
  const c = fx.ground(polar(g, D, a0)), S0 = D * 0.2;
  // detonation fronts
  fx.flash(polar(g, 16, a0, 5), SUN, 8, 0.25, 0.7);
  shock(fx, up(g, 1), 60, F, { life: 0.7, heat: 0.8, r0: 16, occ: 0.15 });
  wave(fx, g, 60, F, { life: 1, heat: 0.8 });
  wall(fx, g, 60, 3, F, { life: 1.2, heat: 1.1, occ: 0.3, alb: 0x15110f, r0: 18 });
  mark(fx, g, 30, F, { life: 16, heat: 1.05, hold: 2, cool: 10, reveal: 0.6, pulse: 3 });
  for (let i = 0; i < 6; i++) { const a = a0 + (i - 2.5) * 0.6; rift(fx, polar(g, 5, a), V(Math.cos(a), 0, Math.sin(a)), rr(25, 40), 0.7, F, { life: 14, reveal: 0.5, hold: 1.5, cool: 8, heat: 1.1 }); }
  crown(fx, g, 13, 12, 1.5, 12);
  // the star itself swells ahead, then tears apart into fire
  const core = up(c, S0 * 1.15);
  fx.temp('star', { h: F, at: core, heat: 1.15, occ: 0.7, x: [0.36, 0.64, 0, 0] }, 3, (s, u, t) => {
    s.s(S0 * 2.8 * (0.15 + out3(t / 0.5) * 0.85 + u * 0.2)); s.pos.y = core.y + u * S0 * 0.6; s.k = smooth(0.5, 1, u); s.a = 1 - smooth(0.8, 1, u);
  });
  shock(fx, core, S0 * 4, SUN, { life: 1, n: V(fwd.x * 0.35, 1, fwd.z * 0.35), delay: 0.1 });
  shock(fx, core, S0 * 3, F, { life: 1.1, n: V(side.x * 0.5 + fwd.x * 0.3, 1, side.z * 0.5 + fwd.z * 0.3), delay: 0.25 });
  fx.light(core, SUN.hex, 4, 45, 2.5);
  // fire boiling off the limb of the star
  for (let i = 0; i < 10; i++) {
    const an = (i / 10) * TAU + rr(-0.2, 0.2), o = side.clone().multiplyScalar(Math.cos(an)).setY(Math.sin(an));
    fire(fx, core.clone().addScaledVector(o, S0 * 1.05).addScaledVector(fwd, 2), S0 * rr(0.6, 0.85), { id: FIRES[i % FIRES.length], life: rr(1.6, 2.2), delay: 0.1 + (i % 5) * 0.12, grow: 1.4, end: 0.7, heat: 1.25, cool: 0.6, smoke: 0.35, v: o.multiplyScalar(S0 * 0.5), drag: 1, cap: 0.3 });
  }
  for (const s of [-1, 1]) prominence(fx, up(c, S0 * 1.6).addScaledVector(side, s * S0 * 0.6), c.clone().addScaledVector(side, s * S0 * 2), S0 * 1.1, S0 * 0.16, 1.8, 0.3);
  // fire front racing away down the street in separate tongues
  for (let i = 0; i < 12; i++) {
    const d = 22 + i * 3, p = fx.ground(polar(g, d, a0).addScaledVector(side, (i % 2 ? 1 : -1) * rr(5, 10)));
    if (!fx.open(p, g.y)) continue;
    if (i % 3 === 2) fire(fx, up(p, 2.5), 3 + i * 0.3, { life: 1.8, delay: i * 0.05, smoke: 0.5, cap: 0.2, v: V(0, 4, 0), drag: 1 });
    else for (let j = 0; j < 3; j++) ph.flip.play('flame', polar(p, 1.5, j * 2.1), rr(2.5, 4) + i * 0.2, { life: rr(1.2, 2), delay: i * 0.05 + j * 0.05, i: 1.6, grow: 1.2 });
  }
  for (let i = 0; i < 8; i++) {
    const p = fx.ahead(g, rr(32, 55), 0.8); if (p.distanceTo(g) < 25) continue;
    fire(fx, up(p, 3), rr(3.5, 5), { life: rr(1.8, 2.6), delay: rr(0.1, 0.5), v: V(0, rr(4, 8), 0), drag: 1, smoke: 0.5, cap: 0.22 });
  }
  // the fireball climbs on a stem and cools into soot
  column(fx, c, S0 * 0.3, 80, SUN, { life: 1, scroll: 3, taper: 0.7, heat: 1.1 });
  column(fx, c, S0 * 0.5, 40, F, { life: 2.5, scroll: 1.2, taper: 1, twist: 1.5, delay: 1.4, occ: 0.6, alb: SOOT });
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU, o = i ? S0 * 0.8 : 0;
    fire(fx, polar(core, o, a, S0 * 0.5 + (i ? rr(-0.2, 0.4) * S0 : S0 * 0.3)), S0 * (i ? 0.8 : 1.2), { id: FIRES[i % FIRES.length], life: rr(3.2, 4.2), delay: 1.3 + i * 0.1, grow: 1.5, end: 0.8, heat: 1.2, cool: 0.45, smoke: 0.7, v: V(Math.cos(a) * 3, S0 * 0.9, Math.sin(a) * 3), drag: 0.7, cap: 0.45 });
  }
  for (let i = 0, n = fx.n(12); i < n; i++) ph.burnPuff(polar(c, S0 * 0.2, rr(0, TAU), 2), V(rr(-2, 2), S0 * rr(2, 3), rr(-2, 2)), S0 * rr(0.4, 0.6), { life: 3.5, heat: 0.9, burn: 4, delay: 1.5 + i * 0.12, floor: c.y, rise: S0 * 0.5, drag: 1, a: 0.6 });
  // molten ejecta
  spray(fx, g, 12, 36, F, { life: 1.4, w: 0.3, r0: 14, grav: 28, el: [0.6, 1.2], arc: 2.6 });
  fx.after(1.3, () => spray(fx, c, 16, 36, F, { life: 1.6, w: 0.6, r0: 4, grav: 25, arc: TAU }));
  for (let i = 0; i < 4; i++) { const a = a0 + (i - 1.5) * 0.8; fx.rocks.debris(polar(g, 10, a, 1), 6, 22, 0.5, { glow: 0xff4a08, glowAmt: 6, radius: 3, dir: V(Math.cos(a) * 0.5, 0.4, Math.sin(a) * 0.5), trail: 0.3, life: 5, up: 1.3 }); }
  fx.sparks(polar(g, 10, a0, 3), F, { n: 120, speed: 55, up: 25, life: 1.6, size: 0.09, drag: 1, r: 6 });
  fx.embers(polar(g, 22, a0, 6), F, { n: 120, speed: 16, r: 14, life: 4, size: 0.13 });
}
