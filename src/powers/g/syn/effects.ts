import * as THREE from 'three';
import type { Entity, Vec3 } from '@/contracts';
import { Scope, VOLT, VOLT2, front, strike, zap as zapFx } from '../../f/syn/common';
import { TAU, UP, V, out3, polar, rdir, ring, rnd, sat, smooth, synFx, up, type Live, type Solid, type Spr, type SynFx } from '../../f/syn/kit';
import * as E from '../vfx/effects';
import type { Fx, Ice } from '../vfx/fx';
import type { ShapeKind } from '../vfx/shapes';
import { afterimage } from './ghost';

const FROST = 0x4fb8ff, SNOW = new THREE.Color(0.72, 0.8, 0.92), SNOW2 = new THREE.Color(0.42, 0.52, 0.68), SOIL = 0x7a6650, SPEED = 0xff8a2a;
const tilt = (x: number, z: number, k: number) => V(x * k, 1, z * k).normalize();
const chest = (e: Entity) => V(e.position.x, e.position.y + e.height * 0.6, e.position.z);

/** Diamond dust hanging in the air. */
function glitter(fx: SynFx, p: Vec3, n: number, speed: number, spread = 0.5, life = 1.5, dir?: Vec3) {
  for (let i = fx.n(n); i > 0; i--) {
    const v = rdir().multiplyScalar(speed * rnd(0.3, 1)); if (dir) v.addScaledVector(dir, speed);
    fx.s('flake', p.clone().addScaledVector(rdir(), spread * Math.random()), { v, col: 0xffffff, s0: rnd(0.025, 0.06), s1: 0.02, life: life * rnd(0.6, 1.4), drag: 2, grav: 1.5, heat: 3, turb: 2 });
  }
}
function snowBurst(fx: SynFx, p: Vec3, r: number, o: { a?: number; n?: number; life?: number } = {}) {
  for (let i = 0, n = o.n ?? 3; i < n; i++) {
    const d = rdir(); d.y = Math.abs(d.y);
    fx.s(i % 2 ? 'burst' : 'puff', p.clone().addScaledVector(d, r * 0.3), { v: d.multiplyScalar(r * 1.5), drag: 2.5, s0: r * 0.6, s1: r * 1.3, life: (o.life ?? 1.8) * rnd(0.8, 1.2), col: SNOW, a: o.a ?? 0.7, fadeIn: 0.05 });
  }
}
function coldFront(fx: SynFx, g: Vec3, r: number, c = FROST, I = 0.8) { front(fx, g, r, c, { dust: SNOW, a: 0.5, I, life: 0.8 }); }

export function zap(ice: Fx, a: Vec3, b: Vec3, w = 0.3) {
  const fx = synFx(ice.ctx);
  fx.bolt(a, b, { c: VOLT, w: w * 2, life: 0.3, br: 4, I: 1.8 });
  fx.bolt(a, b, { c: VOLT2, w: w, life: 0.2, br: 2, jag: 0.22 });
}

// ------------------------------------------------------------------ Superconductor
export function superconductor(ice: Fx, hand: Vec3, c: Vec3, r: number, bases: Vec3[], dur: number) {
  const sc = new Scope(ice.ctx), fx = sc.fx, n = bases.length, H = 8;
  const g = E.group();
  fx.calm(c, r * 2.4 + 10, dur + 6);
  fx.claim(c, 7, { type: 'cold', scorch: 0.1 });
  zap(ice, hand, up(c, 1), 0.5);
  coldFront(fx, c, r * 1.4, VOLT, 1.3);
  fx.surge(c, r, 14, { col: SNOW, a: 0.5 });
  fx.decal(6, c, r * 1.35, { c1: VOLT, p: 1.4, x: 1, life: dur + 5, grow: 0.7, fadeOut: 2.5, tick: (s) => { s.u.uP.value = s.t < dur ? 1 + smooth(dur - 1, dur, s.t) * 1.5 : 2.5 * Math.exp(-(s.t - dur) / 0.8); } });

  const pylons = bases.map((p, i) => {
    const inward = V(c.x - p.x, 0, c.z - p.z).normalize(), delay = 0.1 + i * 0.07;
    const main = ice.ice('spire', p, H * 1.15, { life: dur + 1, delay, glow: 1.5, clarity: 0.9, grow: 0.3, dir: tilt(inward.x, inward.z, 0.12), sx: 0.8, sz: 0.8, stress: 0.6 });
    g.pieces.push(main);
    for (let j = 0; j < 3; j++) { const a = j * 2.1 + rnd(0, 1); g.pieces.push(ice.ice('splinter', ring(p, a, 1.1), rnd(2, 3.2), { life: dur + 1, delay: delay + 0.08, dir: tilt(Math.cos(a), Math.sin(a), 0.6), glow: 0.8, clarity: 0.8 })); }
    const top = p.clone().addScaledVector(tilt(inward.x, inward.z, 0.12), H * 0.82);
    fx.bolt(up(c, 0.2), up(p, 0.2), { c: VOLT, flat: true, w: 0.7, life: 0.5, grow: delay + 0.05, br: 4 });
    fx.after(delay, () => { fx.plume(p, 5, { col: SNOW, a: 0.7, em: VOLT, heat: 1, cool: 0.4 }); ice.shards(up(p, 1), 16, 9, 0.2, { floor: p.y, up: 0.7 }); fx.heave(p, 2.2, 5, { size: 0.8, life: dur + 4 }); });
    const orb = sc.held('core', top, { em: VOLT, heat: 2, s0: 1.3, occ: 0.5, a: 0 }), halo = sc.held('glow', top, { em: VOLT, heat: 1.5, s0: 7, a: 0 });
    // current coiling up the pylon
    const coil = fx.strip({ c: VOLT, n: 30, I: 1.8, style: 'bolt' }); coil.w = 0.6; coil.a = 0;
    return { p, top, main, orb, halo, coil, pulse: 0, delay };
  });
  // The ring current and a dome of meridians.
  const loop = fx.strip({ c: VOLT, n: 72, I: 1.8, style: 'bolt' }); loop.w = 1; loop.a = 0;
  let ph = 0;
  loop.width = () => loop.w; loop.alpha = (u) => Math.min(1, u * 10, (1 - u) * 10) * (0.35 + 0.65 * Math.pow(0.5 + 0.5 * Math.sin(u * 18 - ph), 2));
  const crown = up(c, H + r * 0.45);
  const heart = sc.held('core', crown, { em: VOLT, heat: 2, s0: 0.1, occ: 0.5, a: 0 });
  const l = sc.own(fx.glow(up(c, 6), VOLT, 3, 36))!;
  sc.live(dur + 0.5, (dt, t, env) => {
    const over = smooth(dur - 1.2, dur, t), on = smooth(0.4, 0.9, t);
    pylons.forEach((q, j) => {
      q.pulse = Math.max(0, q.pulse - dt * 3);
      const k = smooth(q.delay + 0.2, q.delay + 0.5, t) * env;
      q.main.glow = 1 + q.pulse * 2.5 + over * 3; q.main.stress = 0.5 + over * 0.6;
      q.orb.alpha = q.halo.alpha = k; q.orb.size = (1.1 + q.pulse * 0.8 + over) * (1 + Math.sin(t * 30 + j) * 0.1);
      q.coil.a = k;
      for (let i = 0; i < 30; i++) { const u = i / 29, a = u * 14 - t * 8 + j, w = 1.5 * (1 - u * 0.7); q.coil.set(i, q.p.x + (q.top.x - q.p.x) * u + Math.cos(a) * w, q.p.y + (q.top.y - q.p.y) * u, q.p.z + (q.top.z - q.p.z) * u + Math.sin(a) * w); }
    });
    loop.a = on * env; loop.w = 1.1 + over; ph = t * 10;
    for (let i = 0; i < 72; i++) {
      const u = (i / 71) * n * 0.98 + t * (1.5 + over * 3), j = Math.floor(u) % n, f = u - Math.floor(u), A = pylons[j].top, B = pylons[(j + 1) % n].top;
      const e = Math.sin(f * Math.PI), jit = (Math.sin(u * 23 + t * 31) + Math.sin(u * 41 - t * 17)) * 0.18 * e;
      loop.set(i, A.x + (B.x - A.x) * f + jit, A.y + (B.y - A.y) * f + e * 0.8 + jit, A.z + (B.z - A.z) * f - jit);
    }
    heart.alpha = on * env; heart.size = 0.8 + (t / dur) * 2 + over * 1.5;
    l.k = 0.7 + Math.random() * 0.4 + over * 0.5;
    if (on > 0.5 && Math.random() < dt * (6 + over * 20)) { const q = pylons[(Math.random() * n) | 0]; fx.bolt(q.top, crown, { c: VOLT, w: 0.4 + over * 0.5, life: 0.15, br: 3 }); }
  }, { fadeIn: 0.1, fadeOut: 0.1, end: () => { loop.dead = true; pylons.forEach((q) => (q.coil.dead = true)); } });
  sc.own(fx.flow('dome', c, { mode: 3, c1: VOLT, c3: 0x000000, p: 0.7, q: 0, life: dur, fadeIn: 1, fadeOut: 0.2, tick: (s) => { s.obj.scale.set(r, H + r * 0.45, r); s.u.uK.value = 0.35 - smooth(dur - 1, dur, s.t) * 0.3; s.obj.rotation.y = s.t * 0.5; } }));
  sc.emit(40, () => { const p = ring(c, rnd(0, TAU), r * Math.sqrt(Math.random()), rnd(0.5, 8)); fx.s('flake', p, { v: V(0, -0.6, 0), col: 0xffffff, s0: 0.06, life: 2, heat: 4, turb: 1.5 }); });
  sc.emit(8, () => fx.s('wisp', ring(c, rnd(0, TAU), r * rnd(0.3, 1), 0.8), { v: V(rnd(-1, 1), 0.2, rnd(-1, 1)), s0: 2.5, s1: 5, life: 2.5, col: SNOW, a: 0.6, occ: 0.5 }));

  return {
    pulse(i: number) {
      for (let j = 0; j < n; j++) if ((i + j) % 2) { const A = pylons[j], B = pylons[(j + 1) % n]; zap(ice, A.top, B.top, 0.35); A.pulse = 1; if (j % 3 === i % 3) fx.bolt(up(A.p, 3), up(B.p, 2), { c: VOLT, w: 0.4, life: 0.2, br: 3 }); }
      zap(ice, pylons[i % n].top, pylons[(i + 3) % n].top, 0.3);
    },
    hit(j: number, e: Entity) { const q = pylons[j % n], p = chest(e); q.pulse = 1.2; zap(ice, q.top, p, 0.3); zapFx(fx, p, 1.1); },
    finish() {
      sc.stop(0.05);
      strike(fx, c, 3, VOLT, { quiet: true });
      for (const q of pylons) {
        zap(ice, q.top, up(c, 2), 0.7);
        fx.star(q.top, 8, VOLT, 1.2, 0.4);
        ice.shards(up(q.p, 4), 10, 14, 0.6, { kind: 'chunk', spread: 2, floor: q.p.y, life: 3 });
        snowBurst(fx, up(q.p, 3), 3, { n: 1, a: 0.5 });
        glitter(fx, up(q.p, 4), 30, 12, 2);
      }
      g.shatter(1.6);
      ice.decal(c, r * 1.2, { grow: 0.5, life: 9 });
      fx.star(up(c, 3), r * 1.4, VOLT, 1.4, 0.5); fx.flare(up(c, 3), VOLT, r * 1.2, 0.5, 2);
      fx.shock(up(c, 2), r * 1.8, { c: VOLT, I: 1.6, life: 0.8 });
      coldFront(fx, c, r * 1.7, VOLT, 1.6);
      fx.surge(c, r * 1.2, 16, { col: SNOW, em: VOLT, heat: 1.2, a: 0.5 });
      fx.sparks(up(c, 2), VOLT, 70, 30, { life: 1, size: 0.06, len: 1.6 });
      fx.lamp(up(c, 5), VOLT, 4, 40, 1);
      fx.live(2.5, (dt, t) => { if (Math.random() < dt * 12 * (1 - t / 2.5)) { const a = rnd(0, TAU); fx.bolt(up(fx.near(c, a, 2), 0.2), up(fx.near(c, a, r * rnd(0.4, 1)), 0.2), { c: VOLT, flat: true, w: 0.35, life: 0.2, jag: 0.2 }); } });
    },
    get alive() { return sc.alive; },
    stop: () => { sc.stop(); g.stop(); },
  };
}

// ------------------------------------------------------------------ Permafrost
export function permafrost(ice: Fx, from: Vec3, c: Vec3, R: number) {
  const sc = new Scope(ice.ctx), fx = sc.fx, g = E.group(), blocks: Solid[] = [], end = 6;
  fx.calm(c, R * 2.2, end + 6, { dust: 0.2, debris: 0.4 });
  fx.claim(c, 8, { type: 'cold', scorch: 0.1, life: 16, depth: 0.3 });
  // A fissure races from the hero to the epicentre.
  const d = V().subVectors(c, from).setY(0), len = d.length(); d.normalize();
  if (len > 8) E.ridge(ice, from.clone().addScaledVector(d, 4), d, len - 4, 0.6, 2, { speed: 120, life: 2.5, g, dirt: 0.5 });
  fx.skirt(from, 4, { col: SOIL, a: 0.45 });
  g.decals.push(ice.decal(c, R * 1.15, { kind: 'glaze', dirt: 0.6, grow: 1.4, life: 12 }));
  fx.decal(6, c, R * 1.2, { c1: FROST, p: 1.2, x: 1, life: 12, grow: 1.4, fadeOut: 3, tick: (s) => { s.u.uP.value = s.t < end ? 0.7 + smooth(end - 1, end, s.t) * 1.5 : 2 * Math.exp(-(s.t - end) / 1); } });

  const block = (p: Vec3, h: number, out: Vec3, lean: number, delay = 0) => {
    const b = fx.solid('strata', 'frozen', up(p, -h * 0.15), h);
    b.s.set(h * rnd(0.9, 1.4), h, h * rnd(0.8, 1.2));
    const yaw = Math.atan2(out.x, out.z) + rnd(-0.4, 0.4);
    b.q.setFromEuler(new THREE.Euler(lean, yaw, rnd(-0.15, 0.15), 'YXZ'));
    b.em.set(FROST); b.heat = 1.2; b.k = rnd(0.2, 0.4); b.grow = 0.35 + h * 0.03; b.delay = delay; b.life = end + 2;
    const home = b.p.clone();
    b.drive = (b) => {
      const t = b.t + delay, over = smooth(end - 0.9, end, t);
      b.heat = 0.5 + Math.exp(-b.t * 1.5) * 1.5 + over * 2;
      b.p.copy(home); if (over > 0) { b.p.x += rnd(-0.06, 0.06) * over; b.p.z += rnd(-0.06, 0.06) * over; }
    };
    blocks.push(b); return b;
  };
  const erupt = (p: Vec3, h: number, delay = 0) => fx.after(delay, () => {
    fx.plume(p, 2 + h * 0.8, { col: Math.random() < 0.5 ? SOIL : SNOW2, a: 0.7, life: 2.2 });
    fx.debris(up(p, 0.5), 4 + h, 8 + h, 0.2 + h * 0.05, { look: 'frozen', char: 0.4, spread: h * 0.4, floor: p.y });
    ice.shards(up(p, 1), 6 + h * 2, 8 + h, 0.15 + h * 0.03, { floor: p.y, up: 0.8 });
  });

  // Central massif: heaved bedrock split by a glacier.
  fx.shock(up(c, 2), R, { c: FROST, I: 1.4, life: 0.8 });
  coldFront(fx, c, R * 1.2);
  for (let i = 0; i < 7; i++) { const a = (i / 7) * TAU + rnd(-0.2, 0.2), o = polar(a); block(fx.near(c, a, rnd(3.5, 5.5)), rnd(5, 8), o, 0.55, i * 0.03); }
  const kinds: ShapeKind[] = ['crag', 'spire', 'blade', 'spire', 'splinter', 'crag'];
  kinds.forEach((k, i) => { const a = i * 1.26, o = polar(a); g.pieces.push(ice.ice(k, i ? ring(c, a, 2.5) : c, i ? rnd(6, 10) : 14, { life: end + 1, delay: 0.08 + i * 0.05, dir: i ? tilt(o.x, o.z, 0.4) : UP, clarity: 0.6, glow: 0.5, grow: 0.4, dirt: i % 2 ? 0.25 : 0 })); });
  erupt(c, 10); fx.surge(c, 14, 16, { col: SOIL, a: 0.6 });
  sc.own(fx.glow(up(c, 6), FROST, 1.5, 30, end));
  // Cold vents breathe between the slabs.
  sc.emit(10, () => { const b = blocks[(Math.random() * blocks.length) | 0]; if (b && !b.dead) fx.s('wisp', up(b.p, 1), { v: V(rnd(-1, 1), rnd(1, 2.5), rnd(-1, 1)), s0: 2, s1: 5, life: 2.4, col: SNOW, a: 0.6, occ: 0.5 }); }, end);
  sc.emit(50, () => fx.s('flake', ring(c, rnd(0, TAU), R * Math.sqrt(Math.random()), rnd(0.5, 7)), { v: V(1.5, -1, 0.5), col: 0xffffff, s0: 0.07, life: 2.5, heat: 3, turb: 2 }), end);

  return {
    wave(rr: number, n: number, idx: number) {
      coldFront(fx, c, rr * 1.25, FROST, 1);
      const cnt = Math.round(n * 0.75);
      for (let i = 0; i < cnt; i++) {
        const a = (i / cnt) * TAU + idx + rnd(-0.15, 0.15), o = polar(a), p = fx.near(c, a, rr * rnd(0.9, 1.1)), h = rnd(2.6, 4.8) * (1.35 - idx * 0.2), dl = rnd(0, 0.15);
        block(p, h, o, rnd(0.35, 0.7), dl);
        for (let j = 0; j < 2; j++) {
          const q = fx.near(c, a + rnd(-0.12, 0.12), rr * rnd(0.8, 0.95));
          g.pieces.push(ice.ice((['spire', 'splinter', 'blade'] as ShapeKind[])[(i + j) % 3], q, h * rnd(0.8, 1.5), { life: end + 1, delay: dl + 0.1 + j * 0.06, dir: tilt(o.x + rnd(-0.4, 0.4), o.z + rnd(-0.4, 0.4), 0.5), clarity: 0.7, glow: 0.4, grow: 0.3 }));
        }
        if (i % 3 === 0) erupt(p, h, dl);
      }
      fx.heave(c, rr * 1.08, 10, { size: 1.1, life: 10 });
    },
    finish() {
      sc.stop(0.2);
      g.shatter(1.4);
      blocks.forEach((b, i) => {
        const dist = b.p.distanceTo(c);
        fx.after((dist / R) * 0.35, () => {
          if (b.dead) return; b.kill();
          const m = up(b.p, b.size * 0.5);
          fx.debris(m, i % 2 ? 4 : 7, 10 + b.size, 0.4 + b.size * 0.12, { look: 'frozen', char: 0.5, spread: b.size * 0.4, floor: b.p.y, life: 4 });
          if (i % 3 === 0) { snowBurst(fx, m, 2 + b.size * 0.4, { n: 1, a: 0.5 }); fx.puff(m, 2 + b.size * 0.3, { col: SOIL, a: 0.5, life: 2 }); }
        });
      });
      ice.shards(up(c, 4), 24, 18, 0.9, { kind: 'chunk', spread: 5, floor: c.y, life: 4 });
      ice.shards(up(c, 2), 120, 22, 0.4, { spread: R * 0.5, floor: c.y });
      snowBurst(fx, up(c, 5), 7, { n: 3, life: 2.4, a: 0.5 });
      glitter(fx, up(c, 4), 120, 20, 6, 2.5);
      fx.shock(up(c, 2), R * 1.4, { c: FROST, I: 1.6, life: 0.9 });
      coldFront(fx, c, R * 1.4, FROST, 1.5);
      fx.surge(c, R, 16, { col: SNOW2, a: 0.45, life: 2.6 });
      fx.star(up(c, 5), 16, FROST, 1, 0.4); fx.lamp(up(c, 6), FROST, 3, 40, 0.8);
    },
    get alive() { return sc.alive; },
    stop: () => { sc.stop(); g.stop(); blocks.forEach((b) => b.kill()); },
  };
}

// ------------------------------------------------------------------ Absolute Zero Dash
export function zeroDash(ice: Fx, avatar: THREE.Object3D, start: Vec3, stops: Vec3[]) {
  const sc = new Scope(ice.ctx), fx = sc.fx, g = E.group();
  const mid = stops.reduce((s, p) => s.add(p), V()).divideScalar(stops.length);
  const span = Math.max(8, ...stops.map((p) => p.distanceTo(mid)));
  const total = stops.length * 0.14 + 0.9;
  fx.calm(mid, span * 2 + 30, total + 5, { dust: 0.08, fire: 0.05, debris: 0.2 });
  const ghosts: { h: Live | null; p: Vec3 }[] = [], lines: { stop(f?: number): void }[] = [], marks: { p: Vec3; e: Entity | null; d: Vec3 }[] = [];
  const route: Vec3[] = [up(start, 1.2)];
  fx.shock(up(start, 1), 6, { c: FROST, I: 1, life: 0.4 });
  fx.star(up(start, 1.2), 3, SPEED, 0.8, 0.25);
  const sfx = ice.sfx; sfx?.speedLines(0.2); fx.after(stops.length * 0.14 + 0.1, () => sfx?.speedLines(0));
  let clock = 0;
  const hang: Spr[] = [];
  sc.live(total + 1, (dt) => { clock += dt; });
  const left = () => Math.max(0.4, total - clock) + 0.6;
  const lens = (u: number) => Math.sin(Math.PI * Math.min(1, Math.max(0, u))) ** 0.7;

  return {
    leg(from: Vec3, to: Vec3, i: number) {
      const end = i === stops.length - 1;
      const d = V().subVectors(to, from).setY(0), len = d.length(); if (len < 0.1) return; d.divideScalar(len);
      const side = V(-d.z, 0, d.x), L = left();
      const A = up(from, 1.2), B = up(to, 1.2); route.push(B);
      const H = end ? B.clone().addScaledVector(d, -Math.min(3, len * 0.5)) : B;
      // Speed streaks in the speedster's amber, wrapped in frozen air.
      fx.stream(A, B, { c: SPEED, w: 0.9, life: 0.45, style: 'comet', I: 2.2, speed: 6, grow: 0.08, occ: 0.9 });
      fx.stream(A, B, { c: FROST, w: 1.2, life: 0.7, I: 1.6, speed: 4, grow: 0.1, wobble: 0.2, occ: 0.5 });
      for (let j = 0; j < 4; j++) {
        const o = side.clone().multiplyScalar(rnd(-0.9, 0.9)).setY(rnd(-0.8, 1));
        fx.stream(A.clone().add(o).addScaledVector(d, len * rnd(0, 0.3)), B.clone().add(o).addScaledVector(d, -len * rnd(0, 0.3)), { c: j % 2 ? SPEED : 0xbfe8ff, w: 0.3, life: rnd(0.3, 0.6), style: 'comet', I: 1.8, grow: 0.1, shape: lens, occ: 0.6 });
      }
      // The route stays drawn in the frozen air until the release.
      lines.push(fx.stream(A, H, { c: SPEED, w: 0.5, life: L, style: 'comet', I: 1.6, speed: 0.4, grow: 0.1, occ: 1 }));
      lines.push(fx.stream(up(from, 0.2), up(to, 0.2), { c: FROST, w: 0.7, life: L, style: 'comet', I: 1, speed: 0.2, grow: 0.1, occ: 0.6 }));
      lines.push(fx.bolt(A, H, { c: 0xffb050, w: 0.7, life: L + 1, jag: 0.05, br: 2, grow: 0.1, re: 0.4, I: 1.8 }));
      // A wake of ice blades raked forward.
      const n = Math.min(6, Math.ceil(len / 3));
      for (let j = 0; j < n; j++) {
        const u = (j + 0.5) / n, sg = j % 2 ? 1 : -1, p = fx.ground(from.clone().lerp(to, u).addScaledVector(side, sg * rnd(0.8, 1.4)));
        g.pieces.push(ice.ice(j % 3 ? 'splinter' : 'blade', p, rnd(0.6, 1.2) * (0.6 + u * 0.7), { dir: V(d.x * 1.2 + side.x * sg * 0.6, 1, d.z * 1.2 + side.z * sg * 0.6), life: L + 1, delay: u * 0.1, grow: 0.12, clarity: 0.9, glow: 0.6 }));
      }
      // Snowflakes stopped dead in midair.
      for (let j = fx.n(Math.min(30, len * 2)); j > 0; j--) {
        const p = A.clone().lerp(B, Math.random()).add(V(rnd(-1.2, 1.2), rnd(-0.9, 1.4), rnd(-1.2, 1.2)));
        hang.push(fx.s('flake', p, { col: 0xffffff, s0: rnd(0.03, 0.06), life: L + 1.2, heat: 5, delay: rnd(0, 0.1) }));
      }
      g.decals.push(ice.decal(from.clone().lerp(to, 0.5), 1.5, { kind: 'glaze', along: d, stretch: Math.max(1, len / 3), grow: 0.12, life: 7, glow: 0.4 }));
      if (i < 8) { const p = from.clone().lerp(to, 0.55); ghosts.push({ p, h: afterimage(fx, avatar, p, L, FROST, SPEED) }); }
    },
    /** `shell` is the ice that encased the target; the last one is thinned so it does not wall off the view. */
    hit(p: Vec3, e: Entity | null, d: Vec3, shell?: E.Group, last = false) {
      const m = e ? chest(e) : up(p, 1.2), gp = fx.ground(e ? e.position : p), L = left();
      marks.push({ p: gp, e, d: d.clone() });
      if (shell && last) shell.pieces.forEach((q) => (q.alive = false));
      const h = Math.min(3, e ? e.height : 2);
      fx.star(m, 3.5, FROST, 0.9, 0.25); fx.shock(m, 5, { c: FROST, I: 0.8, glow: 0.3, life: 0.35 });
      fx.sparks(m, SPEED, 16, 20, { dir: d, cone: 0.6, life: 0.4, grav: 4 });
      // Crossed slashes hanging in front of the target.
      const side = V(-d.z, 0, d.x), r = 1 + h * 0.35, face = m.clone().addScaledVector(d, -((e?.radius ?? 0.5) + 0.4));
      for (const sg of last ? [] : [-1, 1]) {
        const o = side.clone().multiplyScalar(r * sg).setY(r * 0.7);
        lines.push(fx.stream(face.clone().sub(o), face.clone().add(o), { c: sg > 0 ? 0x8fd4ff : SPEED, w: 0.45, life: L, style: 'comet', I: 1.8, grow: 0.06, bow: d.clone().multiplyScalar(-0.8), shape: lens, occ: 0.9 }));
      }
      for (let j = 0; j < (e && !last ? 0 : 4); j++) {
        const o = d.clone().applyAxisAngle(UP, (j - 1.5) * 0.9 + rnd(-0.2, 0.2));
        g.pieces.push(ice.ice('splinter', gp.clone().addScaledVector(o, (e?.radius ?? 0.5) + 0.4), h * rnd(0.35, 0.6), { dir: tilt(o.x, o.z, 0.8), life: 4, grow: 0.1, clarity: 0.9, glow: 0.6 }));
      }
      glitter(fx, m, 20, 6, 0.5, 1.2);
    },
    finish() {
      sc.stop(0.1);
      lines.forEach((l) => l.stop(0.08));
      for (let i = 1; i < route.length; i++) fx.stream(route[i - 1], route[i], { c: FROST, w: 1.4, life: 0.35, style: 'comet', I: 2, grow: 0, speed: 6, occ: 0.6 });
      for (const q of ghosts) { q.h?.stop(0.15); ice.shards(up(q.p, 1), 14, 7, 0.15, { spread: 0.5 }); }
      for (const s of hang) if (!s.dead) { s.v.set(rnd(-1, 1), 0, rnd(-1, 1)); s.grav = 6; s.drag = 1; }
      g.shatter(1.3);
      marks.forEach(({ p, e, d }, i) => {
        const m = up(p, Math.min(3, (e?.height ?? 2) * 0.55));
        fx.star(m, 5, i % 2 ? FROST : 0x9fdcff, 1, 0.35);
        if (i < marks.length - 1) fx.stream(up(p, 0), up(p, 7), { c: FROST, w: 1.4, life: 0.4, style: 'comet', I: 1.6, grow: 0.05, shape: (u) => 1.2 - u, occ: 0.6 });
        fx.sparks(m, SPEED, 14, 18, { dir: d, cone: 0.8, life: 0.5 });
        ice.shards(m, 20, 12, 0.2, { spread: 0.8, floor: p.y, life: 2.5 });
        ice.shards(m, 2, 9, 0.25, { kind: 'chunk', floor: p.y, life: 3 });
        if (i % 2) snowBurst(fx, m, 1.6, { n: 1, a: 0.4, life: 1.4 });
        glitter(fx, m, 20, 10, 1, 2);
        ice.decal(p, 4, { grow: 0.3, life: 7 });
        if (i % 3 === 0) fx.shock(m, 8, { c: FROST, I: 1, life: 0.6 });
      });
      coldFront(fx, fx.ground(mid), span + 10, FROST, 1.2);
      fx.lamp(up(mid, 4), FROST, 3, 30, 0.6);
    },
    get alive() { return sc.alive; },
    stop: () => { sc.stop(); sfx?.speedLines(0); g.stop(); lines.forEach((l) => l.stop()); ghosts.forEach((q) => q.h?.stop()); },
  };
}

// ------------------------------------------------------------------ Avalanche Fist
export function avalanche(ice: Fx, hand: () => Vec3, from: Vec3, d: Vec3, len: number) {
  const sc = new Scope(ice.ctx), fx = sc.fx, side = V(-d.z, 0, d.x);
  fx.calm(from.clone().addScaledVector(d, len / 2), len + 30, 8, { dust: 0.12, fire: 0.05, debris: 0.3 });
  fx.claim(from, 6, { type: 'cold', scorch: 0.1 });
  // Ice packs onto the fist.
  const fist: Ice[] = [];
  for (let i = 0; i < 5; i++) fist.push(ice.ice(i ? 'splinter' : 'chunk', hand(), i ? 0.9 : 0.75, { life: 0.5, grow: 0.25, mode: 'scale', clarity: 0.7, glow: 0.6, dir: rdir() }));
  fx.run((dt, t) => {
    const h = hand(); fist.forEach((f) => f.pos.copy(h));
    for (let i = fx.n(dt * 120); i > 0; i--) { const o = rdir().multiplyScalar(2.5); fx.s('streak', h.clone().add(o), { v: o.multiplyScalar(-5), col: 0xffffff, em: FROST, heat: 0.8, occ: 0.6, s0: 0.03, life: 0.2, f1: 1.5 }); }
    return t < 0.3 ? undefined : false;
  });

  type Rock = { c: Ice; o: number; s: number; z: number; ph: number; ax: Vec3; sp: number };
  const rocks: Rock[] = [];
  const cloud: { s: Spr; o: number; y: number; z: number; size: number; ph: number }[] = [];
  const center = from.clone(); let done = false, W = 5, lastMark = 0, y = from.y;
  let trail = 0;
  const at = (o: number, z: number, h: number, out = V()) => out.copy(center).addScaledVector(side, o * W).addScaledVector(d, Math.max(-trail, z - o * o * W * 0.45)).setY(y + h);
  const tmp = V();

  return {
    slam() {
      fist.forEach((f) => f.shatter(1.5));
      const p = fx.ground(from.clone().addScaledVector(d, 1.5));
      ice.decal(p, 8, { grow: 0.4, life: 8 });
      for (let i = 0; i < 9; i++) { const o = d.clone().applyAxisAngle(UP, (i / 8 - 0.5) * 2.6); ice.ice(i % 2 ? 'spire' : 'splinter', fx.ground(p.clone().addScaledVector(o, rnd(4, 7))), rnd(1.2, 2.4), { dir: tilt(o.x, o.z, 0.9), life: 3.5, delay: 0.03 * (i % 3), clarity: 0.7 }); }
      fx.skirt(p, 10, { col: SNOW }); fx.shock(up(p, 1), 16, { c: FROST, I: 1.6, life: 0.7 }); coldFront(fx, p, 16);
      fx.debris(p, 10, 16, 0.2, { dir: d });
      ice.shards(up(p, 1), 50, 16, 0.3, { dir: d, floor: p.y });

      for (let i = 0, n = Math.round(34 * Math.max(0.6, fx.q)); i < n; i++) {
        const big = i < 10, s = big ? rnd(1.8, 2.8) : rnd(0.8, 1.6);
        rocks.push({ c: ice.ice('chunk', from, s, { life: 6, frost: big ? 0.4 : 0.3, clarity: 0.5, grow: 0.7, mode: 'scale' }), o: rnd(-1, 1) * (big ? 0.7 : 1), s, z: big ? rnd(-7, -3) : rnd(-9, 0), ph: rnd(0, 9), ax: side.clone().add(rdir().multiplyScalar(0.3)).normalize(), sp: rnd(4, 9) });
      }
      // The powder cloud: a churning wall that towers behind the front.
      for (let i = 0, n = Math.round(64 * Math.max(0.5, fx.q)); i < n; i++) {
        const row = i % 4, o = rnd(-1.1, 1.1);
        const s = fx.s(i % 3 ? 'burst' : 'puff', from, { hold: true, col: SNOW2.clone().lerp(SNOW, row / 3).multiplyScalar(rnd(0.85, 1.1)), a: 0 });
        s.frame = rnd(6, 14);
        cloud.push({ s, o, y: [0.15, 0.4, 0.7, 1][row] * rnd(0.8, 1.2), z: 2 - row * 2.5 + rnd(-2, 1), size: rnd(0.8, 1.25) * (0.8 + row * 0.2), ph: rnd(0, 9) });
      }
    },
    move(c: Vec3, w: number, u: number, dt: number, t: number) {
      center.copy(c); W = w; trail = Math.max(0, u * len - 3); y += (fx.floor(c.x, c.z, y + 2) - y) * Math.min(1, dt * 10);
      const H = 3 + 7 * out3(u * 1.5), grow = out3(u * 5);
      for (const r of rocks) {
        at(r.o, r.z, 0, r.c.pos);
        r.c.pos.y = fx.floor(r.c.pos.x, r.c.pos.z, y + 2) + r.s * 0.55 + Math.abs(Math.sin(t * r.sp * 0.8 + r.ph)) * (0.6 + r.s * 0.7);
        r.c.quat.setFromAxisAngle(r.ax, t * r.sp + r.ph);
      }
      for (const q of cloud) {
        const roll = t * 3 + q.ph, S = (2.5 + H * 0.4) * q.size * (0.4 + 0.6 * grow);
        at(q.o, q.z + Math.cos(roll) * 1.5, q.y * H * (1 - Math.abs(q.o) * 0.4) + S * 0.4 + Math.sin(roll) * 1.2, q.s.p);
        q.s.size = S; q.s.alpha = 0.9 * grow; q.s.rot += dt * 0.8; q.s.frame = 8 + 5 * Math.sin(q.ph + t * 1.5) + 4;
      }
      const sp = len / 2.2;
      for (let i = fx.n(dt * 24); i > 0; i--) fx.s('puff', at(rnd(-1, 1), rnd(-2, 2), rnd(0.5, 2), tmp), { v: d.clone().multiplyScalar(sp * rnd(0.6, 0.9)).setY(rnd(1, 4)), drag: 1.8, s0: 2, s1: 4 + u * 3, life: rnd(0.8, 1.3), col: SNOW2, a: 0.5, f0: 0.2 });
      for (let i = fx.n(dt * 160); i > 0; i--) fx.s('streak', at(rnd(-1, 1), rnd(0, 4), rnd(0.3, H * 0.7), tmp), { v: d.clone().multiplyScalar(sp * rnd(1, 1.6)).add(rdir().multiplyScalar(6)).setY(rnd(0, 10)), col: 0xffffff, em: FROST, heat: 0.3, occ: 0.8, s0: 0.05, life: rnd(0.3, 0.7), grav: 12, f1: 1.2 });
      if (Math.random() < dt * 14) ice.shards(at(rnd(-0.8, 0.8), 2, 1.5), 8, 16, 0.35, { dir: d, spread: 2, floor: y, up: 0.6 });
      if (Math.random() < dt * 6) fx.debris(at(rnd(-0.8, 0.8), 3, 0.5), 3, 16, 0.25, { dir: d, floor: y });
      if (u * len - lastMark > 7) {
        lastMark = u * len;
        const gp = V(c.x, y, c.z);
        ice.decal(gp, w * 0.9, { kind: 'snow', grow: 0.3, life: 10, opacity: 0.7 });
        // drifts and stranded blocks left along the edges
        for (const sg of [-1, 1]) {
          const p = fx.ground(at(sg * rnd(0.8, 1.1), -3, 0));
          ice.ice(Math.random() < 0.5 ? 'slab' : 'block', p, rnd(1, 2.2), { life: 6, frost: 0.8, dir: tilt(d.x + side.x * sg, d.z + side.z * sg, 0.7), grow: 0.3 });
        }
      }
    },
    bury(e: Entity) {
      snowBurst(fx, chest(e), 2.5, { n: 2 });
      ice.shards(chest(e), 16, 12, 0.25, { dir: d });
    },
    end() {
      done = true; sc.stop(0.4);
      const gp = V(center.x, y, center.z);
      rocks.forEach((r, i) => {
        if (i % 3 === 0) { r.c.vel = d.clone().multiplyScalar(rnd(6, 14)).setY(rnd(3, 8)); r.c.spinV = rdir().multiplyScalar(4); r.c.floor = fx.floor(r.c.pos.x, r.c.pos.z, y + 2); r.c.life = r.c.t + rnd(3, 5); r.c.mode = 'none'; }
        else if (i % 3 === 1) r.c.shatter(1.2); else r.c.alive = false;
      });
      // The cloud billows up and settles.
      const drift = cloud.map((q) => ({ s: q.s, v: d.clone().multiplyScalar(rnd(6, 16)).addScaledVector(side, q.o * 6).setY(rnd(1, 5)), a: q.s.alpha, s0: q.s.size }));
      fx.live(3, (dt, t) => { for (const q of drift) { q.v.multiplyScalar(Math.exp(-1.5 * dt)); q.s.p.addScaledVector(q.v, dt); q.s.size = q.s0 * (1 + t * 0.25); q.s.alpha = q.a * (1 - sat(t / 3)); q.s.frame = Math.min(30, q.s.frame + dt * 6); } }, { fadeIn: 0, fadeOut: 0, end: () => drift.forEach((q) => q.s.kill()) });
      for (let i = 0; i < 12; i++) {
        const o = rnd(-1, 1), p = fx.ground(at(o, rnd(-2, 6), 0)), h = rnd(2.5, 6) * (1.2 - Math.abs(o) * 0.6);
        ice.ice((['block', 'crag', 'slab', 'spire'] as ShapeKind[])[i % 4], p, h, { life: 6, frost: 0.7, dir: tilt(d.x, d.z, 0.6), grow: 0.35, delay: rnd(0, 0.2) });
      }
      ice.decal(gp, W * 1.2, { kind: 'snow', grow: 0.5, life: 10 });
      fx.surge(gp, W, 16, { col: SNOW, a: 0.6, life: 3 });
      glitter(fx, up(gp, 4), 100, 14, 8, 3);
    },
    get alive() { return sc.alive; },
    stop: () => { sc.stop(); if (!done) { cloud.forEach((q) => q.s.kill()); rocks.forEach((r) => (r.c.alive = false)); } },
  };
}
