import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { AMBER, ASH, DUST, EMBER, SOOT, Scope, VOLT, VOLT2, detonate, front, inflow, lance, pop, strike, zap } from './common';
import { TAU, UP, V, out3, polar, rdir, ring, rnd, smooth, up, type C, type Spr } from './kit';

const STORM = new THREE.Color(0.2, 0.21, 0.25);

// ------------------------------------------------------------------ Ion Storm
export function ionStorm(ctx: GameContext, hand: Vec3, g: Vec3, R: number, H: number, dur: number) {
  const sc = new Scope(ctx), fx = sc.fx;
  // The deck hangs low enough to read from the street.
  const top = Math.min(H, 11 + R * 0.25), sky = up(g, top);
  fx.calm(g, R * 2.2, dur + 6);
  fx.claim(g, 7, { type: 'electric', scorch: 1 });

  // Opening: a braided uplink seeds the cloud.
  lance(fx, hand, sky, 0.5, 0.7, AMBER, VOLT);
  fx.bolt(hand, sky, { c: VOLT, w: 0.8, life: 0.6, br: 6 });
  fx.star(sky, R * 0.9, AMBER, 1.3, 0.6);
  fx.shock(sky, R * 1.5, { c: AMBER, I: 1.4, life: 0.9 });
  front(fx, g, R * 1.2, AMBER, { life: 0.9 });

  // Rotating supercell with a lowered wall cloud.
  type Puff = { s: Spr; a: number; d: number; y: number; size: number; fl: number; spin: number; base: number };
  const puffs: Puff[] = [];
  const N = Math.round(70 * Math.max(0.5, fx.q));
  for (let i = 0; i < N; i++) {
    const layer = i / N, wall = i % 5 === 0;
    const d = wall ? R * rnd(0.1, 0.4) : R * (0.1 + 1.0 * Math.sqrt(layer));
    const size = wall ? R * rnd(0.35, 0.5) : R * rnd(0.5, 0.75);
    const y = wall ? -top * 0.22 + rnd(-1, 1) : rnd(-1, 3) + (1 - d / (R * 1.5)) * 5;
    const s = fx.s('puff', sky, { hold: true, col: STORM.clone().multiplyScalar(wall ? 0.7 : rnd(0.8, 1.5)), em: i % 3 ? VOLT : AMBER, heat: 0, a: 0 });
    s.frame = rnd(8, 18);
    puffs.push({ s, a: rnd(0, TAU), d, y, size, fl: 0, spin: 0.5 / (0.4 + d / R), base: wall ? 0.18 : 0.03 });
  }
  const flashAt = (p: Vec3, c: C = VOLT, k = 1.1) => { for (const q of puffs) { const d = Math.hypot(q.s.p.x - p.x, q.s.p.z - p.z), f = k * (1 - d / (R * 0.55)); if (f > q.fl) { q.fl = f; q.s.em.set(c); } } };
  let charge = 0;
  fx.live(dur + 3.5, (dt, t, env) => {
    charge = smooth(dur - 1.2, dur + 0.7, t) * (t < dur + 0.8 ? 1 : 0);
    const open = out3(t / 1.4);
    for (const q of puffs) {
      q.a += dt * q.spin * 0.35 * (1 + charge * 2);
      const d = q.d * (0.2 + 0.8 * open) * (1 - charge * 0.25);
      q.s.p.set(sky.x + Math.cos(q.a) * d, sky.y + q.y * open + (1 - env) * 4, sky.z + Math.sin(q.a) * d);
      q.s.size = q.size * (0.4 + 0.6 * open);
      q.fl = Math.max(0, q.fl - dt * 5);
      q.s.heat = Math.max(q.fl, q.base + charge * (1 - q.d / (R * 1.5)) * 1.2);
      q.s.alpha = env;
      q.s.rot += dt * 0.05;
    }
    if (t < dur + 0.5 && Math.random() < dt * (5 + charge * 15)) {
      const a = puffs[(Math.random() * N) | 0].s.p, b = puffs[(Math.random() * N) | 0].s.p;
      flashAt(a, Math.random() < 0.6 ? VOLT : AMBER, 0.8);
      if (Math.random() < 0.6) fx.bolt(up(a, -R * 0.2), up(b, -R * 0.2), { c: VOLT, w: 0.6, life: 0.2, br: 5 });
    }
  }, { fadeIn: 0.5, fadeOut: 2.5, end: () => puffs.forEach((q) => q.s.kill()) });

  // Energy vortex under the eye and a charged floor.
  sc.own(fx.flow('disc', up(sky, -top * 0.3), { mode: 0, c1: AMBER, c2: VOLT, c3: 0x101018, p: 1, q: 0.4, speed: 0.6, spin: 0.5, tiles: 3, life: dur + 1, fadeIn: 1, fadeOut: 0.6,
    tick: (s) => { s.obj.scale.setScalar(R * (0.3 + 0.4 * out3(s.t / 1.5)) * (1 - charge * 0.4)); s.u.uP.value = 0.9 + charge; } }));
  sc.own(fx.flow('funnel', up(g, top * 0.8), { mode: 4, c1: AMBER, c3: STORM, p: 2, q: 0.6, speed: 0.8, spin: 0.6, tiles: 3, life: dur + 0.8, fadeIn: 1.5,
    tick: (s) => { s.obj.scale.set(R * 0.4, -top * (0.35 + 0.4 * charge), R * 0.4); s.u.uP.value = 1.5 + charge * 3; } }));
  sc.own(fx.decal(5, g, R * 1.1, { c1: VOLT, c2: AMBER, p: 1.1, life: dur + 1.5, grow: 1, fadeOut: 1 }));
  sc.own(fx.decal(2, g, R * 0.8, { c1: VOLT, c2: AMBER, p: 1.2, x: -0.1, life: dur + 3, grow: 1.2, fadeOut: 2 }));
  const l = sc.own(fx.glow(up(g, top * 0.5), VOLT, 2, 40, dur + 1))!;
  sc.emit(50, () => {
    const p = ring(g, rnd(0, TAU), R * Math.sqrt(Math.random()), rnd(1, top));
    fx.s('mote', p, { v: V(rnd(-1, 1), rnd(-4, -1), rnd(-1, 1)), em: Math.random() < 0.5 ? AMBER : VOLT, s0: rnd(0.06, 0.12), s1: 0.03, life: 1.6, heat: 2.5, turb: 3 });
  });
  sc.emit(10, () => { const a = rnd(0, TAU), p = ring(g, a, R * rnd(0.6, 1.1), 1); fx.s('wisp', p, { v: polar(a + 1.8, 10, 1), s0: 3, s1: 6, life: 2, col: DUST, a: 0.6, occ: 0.5 }); });
  sc.emit(12, () => { const a = rnd(0, TAU); fx.bolt(up(fx.near(g, a, R * 0.2), 0.15), up(fx.near(g, a + rnd(-0.5, 0.5), R * rnd(0.5, 0.9)), 0.15), { c: VOLT, flat: true, w: 0.3, life: 0.15, jag: 0.22 }); });
  sc.live(dur + 1, (_, t) => { l.k = 0.6 + charge + (t > 0.5 ? Math.random() * 0.3 : 0); });

  return {
    energy(p: Vec3, w: number, r: number) {
      const from = V(p.x + (g.x - p.x) * 0.3, sky.y - 3, p.z + (g.z - p.z) * 0.3);
      flashAt(from, AMBER);
      fx.stream(from, p, { c: 0xff7a20, w: w * 3, life: 0.45, style: 'comet', I: 1.8, speed: 5, grow: 0.05, occ: 1 });
      fx.bolt(from, p, { c: AMBER, w: w * 2.5, life: 0.4, jag: 0.04, br: 3, I: 2 });
      fx.s('gblast', p, { s0: r * 0.8, s1: r * 1.3, life: 1.2, col: SOOT, em: AMBER, heat: 1.3 });
      pop(fx, up(p, 1), r * 1.3, AMBER, 0xffc060);
      front(fx, p, r * 2.2, AMBER, { life: 0.5 });
      fx.decal(0, p, 4.5, { c1: AMBER, c2: EMBER, p: 1.4, x: 0.5, life: 8, cool: 1.5, grow: 0.1 });
      fx.debris(p, 6, 12, 0.2, { em: AMBER, heat: 1.2 });
    },
    bolt(p: Vec3, s: number) { const from = V(p.x + rnd(-5, 5), sky.y - 2, p.z + rnd(-5, 5)); flashAt(from); strike(fx, p, s * 1.5, VOLT, { top: from, c2: VOLT2 }); },
    finish(w: number) {
      sc.stop(0.4);
      flashAt(g, AMBER, 2.5);
      const hi = up(g, top + 25);
      fx.flow('tube', g, { mode: 1, c1: AMBER, c2: VOLT, p: 1.3, q: 0.5, speed: -3, spin: 0.5, tiles: 3, life: 1.6, fadeIn: 0.03, fadeOut: 1,
        tick: (s) => { const k = w * (1.5 - 0.5 * out3(s.t / 0.3)) * (1 + Math.sin(s.t * 40) * 0.05); s.obj.scale.set(k, top + 30, k); } });
      fx.stream(hi, g, { c: AMBER, w: w * 1.2, life: 1.3, style: 'beam', I: 2.5, speed: 5, grow: 0.05 });
      for (let i = 0; i < 8; i++) fx.bolt(ring(sky, i * 0.785, R * 0.8), ring(g, i * 1.6, 3), { c: i % 2 ? VOLT : VOLT2, w: 1.4, life: 1, br: 6 });
      strike(fx, g, 3.5, VOLT, { top: hi, c2: VOLT2 });
      detonate(fx, g, R * 0.4, AMBER, VOLT, { reach: R * 1.4, smoke: ASH });
      // residual arcs wander the scorched floor
      fx.live(3, (dt, t) => { if (Math.random() < dt * 14 * (1 - t / 3)) { const a = rnd(0, TAU); fx.bolt(up(fx.near(g, a, rnd(0, 4)), 0.2), up(fx.near(g, a, R * rnd(0.3, 0.8)), 0.2), { c: Math.random() < 0.7 ? VOLT : AMBER, flat: true, w: 0.35, life: 0.2, jag: 0.2 }); } });
    },
    stop: () => sc.stop(),
  };
}

// ------------------------------------------------------------------ Fulgurite Field
export interface Spire { g: Vec3; h: number; tip: Vec3; stop(): void }
export function fulgurite(ctx: GameContext, from: Vec3, g: Vec3, R: number, hold: number) {
  const sc = new Scope(ctx), fx = sc.fx, HOT = 0xffa040, SAND = 0x9a8a74;
  fx.calm(g, R * 2.2, hold + 6, { debris: 0.4 });
  fx.claim(g, 7, { type: 'physical', scorch: 0.6, life: 16 });
  // The stomp drives current through the ground to the target.
  for (let i = 0; i < 3; i++) fx.bolt(up(from, 0.2), up(g, 0.2), { c: VOLT, w: 0.8, life: 0.6, flat: true, grow: 0.15, br: 5, jag: 0.1 + i * 0.05 });
  fx.skirt(from, 5, { a: 0.5 }); fx.crawl(from, 5, 6, VOLT); fx.debris(from, 8, 8, 0.15);
  strike(fx, g, 2.5, VOLT, { h: 70 });
  front(fx, g, R * 1.3, VOLT, { life: 0.7, I: 1.3 });
  fx.decal(2, g, R * 1.25, { c1: VOLT, c2: HOT, p: 1.5, x: 0.05, life: hold + 8, grow: 0.6, fadeOut: 3, tick: (s) => { s.u.uP.value = s.t < hold ? 1.1 + 0.4 * Math.sin(s.t * 9) + smooth(hold - 0.8, hold, s.t) : 2 * Math.exp(-(s.t - hold) / 1.5); } });
  sc.own(fx.glow(up(g, 6), VOLT, 2, 36));
  const spires: (Spire & { pulse: number; parts: ReturnType<typeof fx.solid>[] })[] = [];

  const grow = (p: Vec3, h: number, lean: Vec3): Spire => {
    const parts: ReturnType<typeof fx.solid>[] = [];
    const main = V(lean.x * 0.35, 1, lean.z * 0.35).normalize();
    const sp = { g: p, h, tip: p.clone().addScaledVector(main, h * 1.45), pulse: 1.5, parts, stop: () => parts.forEach((b) => b.kill()) };
    const n = h > 6 ? 8 : 3;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd(-0.4, 0.4), hh = i ? h * rnd(0.6, 1.1) : h * 1.7;
      const at = i ? ring(p, a, h * rnd(0.08, 0.2)) : p.clone();
      const b = fx.solid('spire', 'glass', up(at, -hh * 0.05), hh);
      const dir = i ? V(Math.cos(a) * 0.6 + lean.x * 0.4, 1, Math.sin(a) * 0.6 + lean.z * 0.4).normalize() : main;
      b.q.setFromUnitVectors(UP, dir).multiply(new THREE.Quaternion().setFromAxisAngle(UP, rnd(0, TAU)));
      const w = hh * rnd(1.0, 1.5); b.s.set(w, hh, w * rnd(0.7, 1.1));
      b.em.set(i % 3 === 2 ? HOT : VOLT); b.life = hold + 3; b.grow = 0.22 + hh * 0.015; b.delay = i * 0.04;
      b.drive = (s) => { s.heat = 0.9 + sp.pulse * 1.5 + Math.exp(-s.t * 2) * 1.5; };
      parts.push(b);
    }
    fx.heave(p, h * 0.28 + 0.5, h > 6 ? 9 : 4, { size: Math.min(1.8, 0.35 + h * 0.14), life: hold + 5, em: HOT, heat: 1 });
    fx.debris(p, 4 + h, 8 + h, 0.15 + h * 0.03, { spread: h * 0.2 });
    if (h > 6 || Math.random() < 0.3) fx.plume(p, 1.5 + h * 0.5, { col: SAND, a: 0.55, life: 1.8, em: HOT, heat: 0.6, cool: 0.3, nat: 1 });
    spires.push(sp);
    return sp;
  };
  sc.live(hold + 1, (dt, t) => {
    const over = smooth(hold - 0.9, hold, t);
    for (const s of spires) {
      s.pulse = Math.max(over * 1.5, s.pulse - dt * 3);
      if (over > 0) for (const b of s.parts) b.p.x += rnd(-0.02, 0.02) * over;
    }
  });
  sc.emit(14, () => { const s = spires[(Math.random() * spires.length) | 0]; if (s) fx.s('wisp', up(s.g, s.h * 0.4), { v: V(0, 2, 0), s0: 1, s1: 3, life: 1.6, col: 0x777777, a: 0.5, occ: 0.5 }); });
  return {
    grow,
    arm(a: Vec3, b: Vec3) {
      fx.bolt(up(a, 0.2), up(b, 0.2), { c: VOLT, w: 0.7, life: 0.7, flat: true, br: 4, grow: 0.1 });
      fx.bolt(up(a, 0.2), up(b, 0.2), { c: HOT, w: 0.4, life: 1.2, flat: true, br: 2, grow: 0.1, I: 1 });
    },
    arc(a: Spire, b: Spire, j: number) {
      fx.bolt(a.tip, b.tip, { c: j % 3 === 2 ? VOLT2 : VOLT, w: 0.7, life: 0.25, br: 3, jag: 0.16, I: 2 });
      (a as (typeof spires)[0]).pulse = 1; (b as (typeof spires)[0]).pulse = 1;
      fx.sparks(b.tip, VOLT, 5, 7, { life: 0.4 }); fx.flash(b.tip, VOLT, 2.5, 0.15, 1.5);
    },
    hit(a: Spire, p: Vec3) { fx.bolt(a.tip, p, { c: VOLT, w: 0.55, life: 0.22, br: 3 }); zap(fx, p, 1); },
    finish() {
      strike(fx, g, 3, VOLT, { h: 70 });
      front(fx, g, R * 1.4, VOLT, { life: 0.6, I: 1.6 });
      fx.shock(up(g, 2), R * 1.6, { c: VOLT, I: 1.5, life: 0.8 });
      fx.surge(g, R, 20, { col: SAND, life: 2.5, a: 0.55 });
      fx.flare(up(g, 4), VOLT, R, 0.5, 2);
      sc.stop(0.6);
    },
    shatter(s: Spire, full: boolean) {
      s.stop();
      const m = up(s.g, s.h * 0.45);
      fx.debris(m, full ? 14 : 6, 10 + s.h, 0.25 + s.h * 0.06, { kind: 'shard', look: 'glass', em: VOLT, heat: 2, spread: s.h * 0.3, floor: s.g.y });
      fx.debris(m, full ? 6 : 3, 9, 0.2 + s.h * 0.04, { floor: s.g.y });
      fx.sparks(m, 0xbfe0ff, full ? 24 : 8, 14, { life: 0.8, floor: s.g.y });
      if (full) { fx.star(m, s.h * 1.1 + 2, VOLT, 1, 0.3); fx.puff(m, 1.5 + s.h * 0.4, { col: SAND, a: 0.6, em: VOLT, heat: 1, cool: 0.3, life: 1.8 }); }
      if (s.h > 6) { fx.lamp(m, VOLT, 4, 40, 0.8); fx.crawl(s.g, R, 10, VOLT); }
    },
    stop: () => { sc.stop(); spires.forEach((s) => s.stop()); },
  };
}

// ------------------------------------------------------------------ Ball Lightning Well
export function ballWell(ctx: GameContext, hand: Vec3, core: Vec3, g: Vec3, r: number, R: number, dur: number, size: () => number) {
  const sc = new Scope(ctx), fx = sc.fx, GRAV = 0xffa04a, GRAV2 = 0x8a6cff;
  const rr = r * 1.6;
  fx.calm(g, R * 2.2, dur + 6);
  fx.claim(g, 6, { type: 'physical', scorch: 0.6 });
  fx.bolt(hand, core, { c: VOLT, w: 0.9, life: 0.45, br: 6 });
  fx.stream(hand, core, { c: GRAV2, w: 0.8, life: 0.5, speed: 3, wobble: 0.5 });
  fx.star(core, rr * 6, VOLT, 1.3, 0.5);
  fx.shock(core, R, { c: GRAV2, I: 1.5, life: 0.7 });

  sc.own(fx.card(1, core, rr * 3.3, { c1: 0xbfd8ff, c2: GRAV, p: 1.2, life: Infinity, fadeIn: 0.2, push: rr, tick: (s) => { s.size = rr * 3.3 * Math.max(0.05, size()); } }));
  // Tilted accretion discs.
  const toCam = Math.atan2(ctx.camera.position.x - core.x, ctx.camera.position.z - core.z);
  const tilt = new THREE.Euler(0.2, toCam + 0.5, 0.3, 'YXZ');
  const disc = (k: number, c1: C, c2: C, spin: number, p: number, q: number, tiltAdd: number) => {
    const d = fx.flow('disc', core, { mode: 0, c1, c2, c3: 0x1a1410, p, q, speed: 0.5, spin, tiles: 3, life: Infinity, fadeIn: 0.4, order: 9, tick: (s) => s.obj.scale.setScalar(Math.max(0.05, rr * k * size())) });
    d.obj.rotation.copy(tilt); d.obj.rotateX(tiltAdd); sc.own(d); return d;
  };
  disc(3.8, 0xffd0a0, 0xff7a30, 0.9, 1.3, 0.8, 0);
  disc(4.6, 0xff9a50, 0x8a5a40, 0.6, 0.7, 0.5, 0.05);
  // Dust funnel drawn up from the street.
  sc.own(fx.flow('funnel', g, { mode: 4, c1: VOLT, c3: 0x6a625a, p: 1.5, q: 0.55, speed: 0.8, spin: 0.7, tiles: 3, life: Infinity, fadeIn: 0.8, tick: (s) => { const k = Math.max(0.1, size()); s.obj.position.y = core.y; s.obj.scale.set(rr * 3.5 * k, g.y - core.y, rr * 3.5 * k); } }));
  sc.own(fx.decal(5, g, R, { c1: VOLT, c2: GRAV, p: 1.3, life: Infinity, grow: 0.8 }));
  sc.own(fx.glow(core, VOLT, 3, 40));
  inflow(sc, core, R * 0.7, 0x8ab0ff, 50, { dust: DUST });
  sc.emit(14, () => { const a = rnd(0, TAU), p = ring(g, a, R * rnd(0.5, 0.9), 0.8); fx.s('puff', p, { v: polar(a + 2.3, R * 0.9, 2.5), s0: 2.5, s1: 1.5, life: 1.1, col: DUST, a: 0.45, drag: 0.5 }); });
  sc.emit(5, () => { const a = rnd(0, TAU); fx.bolt(ring(core, a, rr * 1.1), ring(core, a + rnd(-1, 1), rr * rnd(2.5, 4), rnd(-1, 1)), { c: VOLT, w: 0.4, life: 0.15, br: 3, jag: 0.2 }); });
  sc.emit(1.5, () => fx.shock(core, rr * 4 * size(), { c: GRAV2, I: 0.5, glow: 0, life: 0.7 }));

  // Rubble torn from the street and carried around the well.
  for (let i = 0, n = fx.n(46); i < n; i++) {
    const a0 = rnd(0, TAU), d0 = R * rnd(0.3, 0.9), start = fx.near(g, a0, d0), s = rnd(0.12, 0.5) * (i % 8 === 0 ? 1.8 : 1);
    const b = fx.solid(i % 4 ? 'rock' : 'slab', 'stone', start, s, s < 0.6);
    const orb = rr * rnd(2.4, 4.5), y = rnd(-1, 1) * rr, sp = rnd(1.2, 2.4), lag = rnd(0, 1.5); let a = a0;
    b.life = dur + 4; b.em.set(VOLT); b.heat = i % 3 ? 0 : 1; rdir(b.w).multiplyScalar(3);
    const e = new THREE.Euler(), q = new THREE.Quaternion(), tgt = V();
    b.drive = (b, dt) => {
      if (!sc.alive) { if (!b.phys) { b.phys = true; b.floor = g.y; b.v.subVectors(b.p, core).setY(0).normalize().multiplyScalar(rnd(15, 30)).setY(rnd(4, 12)); b.life = b.t + 3; } return; }
      if (b.t < lag) return;
      a += dt * sp; const k = Math.max(0.15, size());
      tgt.set(core.x + Math.cos(a) * orb * k, core.y + y * k, core.z + Math.sin(a) * orb * k);
      b.p.lerp(tgt, 1 - Math.exp(-1.8 * dt));
      b.q.multiply(q.setFromEuler(e.set(b.w.x * dt, b.w.y * dt, b.w.z * dt)));
    };
  }

  return {
    ball(p: Vec3, br: number) {
      const pos = p.clone(), S = br * 1.2;
      const coreS = sc.held('core', pos, { em: VOLT, heat: 1.8, s0: S * 1.4, occ: 0.5 });
      const halo = sc.held('fireball', pos, { em: VOLT2, heat: 1, s0: S * 2.2, occ: 0.3 });
      const glow = sc.held('glow', pos, { em: VOLT, heat: 1.2, s0: S * 5 });
      fx.trail(() => (sc.alive ? pos : null), { c: VOLT, w: S * 0.8, len: 18, I: 1.4, speed: 2 });
      sc.live(Infinity, (dt, t) => {
        coreS.p.copy(pos); halo.p.copy(pos); glow.p.copy(pos);
        coreS.size = S * (1.4 + 0.2 * Math.sin(t * 30));
        if (Math.random() < dt * 16) fx.bolt(pos, rdir().multiplyScalar(S * rnd(1.5, 3)).add(pos), { c: VOLT, w: 0.2, life: 0.1, jag: 0.3, br: 2 });
        if (Math.random() < dt * 20) fx.sparks(pos, VOLT, 2, 6, { life: 0.4, floor: g.y });
      }, { fadeIn: 0, fadeOut: 0 });
      return { pos, stop: () => {} };
    },
    zap(b: Vec3, p: Vec3, link: boolean) {
      fx.bolt(b, p, { c: VOLT, w: 0.6, life: 0.28, br: 4 });
      if (link) fx.bolt(core, b, { c: VOLT2, w: 0.45, life: 0.18, br: 2 });
      zap(fx, p, 1.2);
    },
    finish(angles: number[]) {
      sc.stop(0.1);
      for (const a of angles) fx.bolt(core, fx.near(g, a, R * 0.8), { c: VOLT, w: 1.3, life: 0.7, br: 6 });
      for (let i = 0; i < 10; i++) fx.bolt(core, rdir().setY(rnd(-0.3, 0.6)).normalize().multiplyScalar(R * 0.7).add(core), { c: i % 2 ? VOLT : VOLT2, w: 0.9, life: 0.5, br: 5 });
      strike(fx, g, 3, VOLT);
      detonate(fx, core, R * 0.3, VOLT, GRAV, { reach: R * 1.3, smoke: SOOT });
      const d = fx.flow('disc', core, { mode: 0, c1: 0xffffff, c2: GRAV, p: 1.6, q: 0.3, speed: -1.5, spin: 1, tiles: 4, life: 0.9, fadeIn: 0, fadeOut: 0.7, tick: (s, _, k) => s.obj.scale.setScalar(rr * (2 + 10 * out3(k))) });
      d.obj.rotation.copy(tilt);
    },
    stop: () => sc.stop(),
  };
}
