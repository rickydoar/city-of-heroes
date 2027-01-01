import * as THREE from 'three';
import type { Entity, GameContext, Vec3 } from '@/contracts';
import { AMBER, ASH, CHERENKOV, DUST, EMBER, GAMMA, PSI, SHADE, SOOT, Scope, VOLT, VOLT2, aim, charged, detonate, fallout, front, inflow, lance, mushroom, pop, strike, zap } from './common';
import { TAU, UP, V, out3, polar, rdir, ring, rnd, sat, up, type Spr, type Strip } from './kit';

const chest = (e: Entity) => V(e.position.x, e.position.y + e.height * 0.6, e.position.z);

// ------------------------------------------------------------------ Meltdown
export function meltdown(ctx: GameContext, handR: Vec3, handL: Vec3, g: Vec3, R: number, coreR: number, heat: number) {
  const sc = new Scope(ctx), fx = sc.fx, core = up(g, 2 + coreR * 1.1);
  const K = (t: number) => sat(t / heat);
  fx.calm(g, R * 2.2, heat + 8, { dust: 0.15, fire: 0.2 });
  fx.claim(g, 9, { type: 'fire', scorch: 1, life: 18 });
  fx.stream(handR, core, { c: EMBER, w: 1.4, life: 0.9, style: 'comet', I: 2, speed: 4, occ: 0.7 });
  fx.stream(handR, core, { c: EMBER, w: 1.8, life: 1, I: 1.6, speed: 3, wobble: 0.4 });
  fx.stream(handL, core, { c: GAMMA, w: 1.2, life: 0.9, style: 'comet', I: 2, speed: 4, bow: V(0, 1.5, 0), occ: 0.7 });
  fx.stream(handL, core, { c: GAMMA, w: 1.5, life: 1, I: 1.4, speed: 3, wobble: 0.5, bow: V(0, 1.5, 0) });
  pop(fx, core, 4, EMBER, GAMMA, 1);

  // Spreading pool of slag veined with radioactive green.
  fx.decal(1, g, R * 1.05, { c1: EMBER, c2: GAMMA, x: 0.7, p: 1, life: heat + 9, grow: 0, fadeIn: 0.2, fadeOut: 3, tick: (s) => {
    s.u.uQ.value = 0.35 + 0.95 * out3(K(s.t)); s.u.uP.value = s.t < heat ? 0.8 + 0.7 * K(s.t) : 0.5 + 1.2 * Math.exp(-(s.t - heat) / 2.5);
  } });
  fx.decal(0, g, R * 1.3, { c1: EMBER, c2: GAMMA, x: 1, p: 1.3, life: heat + 9, grow: heat, fadeOut: 3, order: 0 });
  for (let i = 0; i < 4; i++) fx.after(i * 0.9, () => fx.heave(g, R * (0.35 + i * 0.2), 8, { look: 'magma', em: GAMMA, heat: 1.4, size: 1 + i * 0.2, life: heat + 6 - i }));

  // Swelling critical core.
  const S = (t: number) => coreR * (0.7 + 1.1 * K(t));
  sc.own(fx.card(0, core, coreR * 3, { c1: 0xff7a20, c2: GAMMA, x: 0.6, p: 1.1, life: Infinity, fadeIn: 0.2, push: coreR, tick: (s) => { s.size = S(s.t) * 2.6 * (1 + 0.06 * Math.sin(s.t * (10 + s.t * 6))); s.u.uP.value = 0.9 + 0.3 * K(s.t); } }));
  const shells = [0, 1].map((i) => sc.held('fireball', core, { em: GAMMA, nat: i ? 0 : 1, heat: i ? 0.8 : 1.1, occ: 0.3 }));
  const l = sc.own(fx.glow(up(g, 5), EMBER, 3.5, 40))!;
  sc.live(Infinity, (_, t) => {
    shells.forEach((s, i) => { s.size = S(t) * (2 + i * 0.4); s.rot += i ? 0.01 : -0.01; });
    l.k = 0.6 + 0.5 * K(t) + Math.sin(t * 20) * 0.1;
  });
  fx.haze(up(g, 4), R, heat + 2, 1.3);
  sc.emit((t) => 25 + 40 * K(t), (t) => {
    const p = fx.near(g, rnd(0, TAU), R * (0.3 + 0.65 * out3(K(t))) * Math.sqrt(Math.random())), roll = Math.random();
    if (roll < 0.45) fx.s(roll < 0.3 ? 'blaze' : 'flame', p, { s0: rnd(1.2, 2.6), s1: rnd(2, 3.4), life: rnd(0.6, 1.2), em: GAMMA, nat: Math.random() < 0.7 ? 1 : 0, heat: 1.3 });
    else if (roll < 0.85) fx.s('mote', up(p, 0.5), { v: V(rnd(-1, 1), rnd(3, 8), rnd(-1, 1)), em: GAMMA, nat: Math.random() < 0.6 ? 1 : 0, s0: rnd(0.05, 0.11), s1: 0.03, life: rnd(1.2, 2.4), heat: 3, turb: 4 });
    else if (roll > 0.93) fx.puff(up(p, 3), rnd(2.5, 4), { v: V(rnd(-1, 1), rnd(3, 5), rnd(-1, 1)), col: SOOT, a: 0.45, em: EMBER, nat: 1, heat: 1, cool: 0.6, life: 3 });
  });
  sc.emit(6, () => fx.bolt(core, fx.near(g, rnd(0, TAU), R * rnd(0.3, 0.7)), { c: GAMMA, w: 0.5, life: 0.2, br: 3, jag: 0.2 }));
  // Final half second: everything is sucked toward the core.
  fx.after(heat - 0.6, () => { if (sc.alive) { inflow(sc, core, R * 0.8, GAMMA, 200, { life: 0.5 }); inflow(sc, core, R * 0.8, EMBER, 200, { life: 0.5 }); } });

  return {
    geyser(p: Vec3, h: number) {
      const w = h * 0.16;
      fx.flow('jet', p, { mode: 1, c1: EMBER, c2: GAMMA, nat: 1, p: 1.3, q: 0.5, speed: 2.5, spin: 0.2, tiles: 2, life: 1.2, fadeIn: 0.05, fadeOut: 0.6, tick: (s) => s.obj.scale.set(w * 1.6, h * 1.1 * out3(s.t / 0.25), w * 1.6) });
      fx.s('gblast', p, { s0: h * 0.3, s1: h * 0.45, aspect: 0.6, life: 1.2, col: SOOT, em: EMBER, nat: 1, heat: 1.3, f0: 0.03, f1: 0.6, a: 0.8 });
      fx.s('blaze', p, { s0: h * 0.25, s1: h * 0.35, aspect: 0.8, life: 1.3, em: GAMMA, nat: 1, heat: 1.4 });
      fx.live(0.7, (dt) => {
        for (let i = fx.n(dt * 30); i > 0; i--) {
          const green = Math.random() < 0.35;
          fx.s('fireball', up(p, 0.5).add(polar(rnd(0, TAU), w * 0.4)), { v: V(rnd(-1.5, 1.5), h * rnd(2.4, 3.4), rnd(-1.5, 1.5)), drag: 2.2, s0: w * 0.9, s1: w * 1.7, life: rnd(0.5, 0.8), em: GAMMA, nat: green ? 0 : 1, heat: 1.3, occ: 0.5 });
        }
      }, { fadeIn: 0, fadeOut: 0 });
      fx.sparks(up(p, 0.5), GAMMA, 30, h * 1.8, { dir: UP, cone: 0.35, life: 1.4, grav: 18, size: 0.07, nat: 0.5 });
      fx.debris(up(p, 0.5), 6, h * 1.3, 0.3, { look: 'magma', heat: 1.6, up: 2, trail: EMBER, floor: p.y });
      fx.after(0.4, () => fx.puff(up(p, h * 0.9), h * 0.22, { col: SOOT, a: 0.5, em: EMBER, nat: 1, heat: 1.2, cool: 0.6, life: 2.2, v: V(0, 3, 0) }));
      front(fx, p, 6, EMBER, { life: 0.5 });
      fx.lamp(up(p, 3), EMBER, 2.5, 20, 0.6);
    },
    finish(r: number) {
      sc.stop(0.1);
      mushroom(fx, g, r * 0.55, GAMMA, EMBER, 9, 1);
      fx.heave(g, r, 14, { look: 'magma', em: GAMMA, heat: 1.5, size: 1.6, life: 12 });
      fx.ctx.render?.fx?.shockwave(up(g, 4), 0.5, 1.2, r * 5);
    },
    zone: (r: number, life: number) => fallout(fx, g, r, life, GAMMA, { fire: true }),
    stop: () => sc.stop(),
  };
}

// ------------------------------------------------------------------ Fallout Shroud
export function shroud(ctx: GameContext, at: Vec3, R: number, dur: number) {
  const sc = new Scope(ctx), fx = sc.fx, INK = 0x1c1a22, INK2 = 0x34303e, GLOW = GAMMA;
  const mid = () => up(at, 1.2);
  const calm = () => fx.calm(at, R * 2.4, 7, { id: 'syn.shroud', dust: 0.1 });
  calm(); fx.claim(at, 7, { type: 'shadow', scorch: 0.8 });
  let calmT = 0; sc.live(Infinity, (dt) => { if ((calmT += dt) > 0.4) { calmT = 0; calm(); } });
  sc.own(fx.decal(3, at, R * 1.15, { c1: GLOW, c2: SHADE, p: 1.2, life: Infinity, grow: 0.6, fadeOut: 0.8, tick: (s) => s.obj.position.copy(at) }));

  // Opening implosion of darkness.
  for (let i = 0, n = fx.n(26); i < n; i++) {
    const a = (i / n) * TAU;
    fx.s('burst', ring(at, a, 1.5, 1), { v: polar(a, R * rnd(1.8, 2.6), 1), drag: 2.6, s0: 1.5, s1: 4.5, life: rnd(1.2, 1.8), col: INK, a: 0.9 });
  }
  front(fx, at, R * 1.3, GLOW, { life: 0.7, dust: INK, a: 0.7, I: 1.4 });
  fx.shock(mid(), R * 1.2, { c: SHADE, I: 1.2, life: 0.7 });

  // A low, circling bank of darkness that leaves the hero and the fight readable.
  const bank: { s: Spr; a: number; d: number; y: number; size: number; sp: number }[] = [];
  for (let i = 0, n = Math.round(44 * Math.max(0.5, fx.q)); i < n; i++) {
    const outer = i % 3 !== 0, d = R * (outer ? rnd(0.75, 1.0) : rnd(0.45, 0.7)), size = outer ? rnd(3.2, 5) : rnd(2, 3);
    const s = sc.held('puff', at, { col: i % 4 ? INK : INK2, em: i % 5 === 0 ? GLOW : SHADE, heat: i % 5 === 0 ? 0.3 : 0.3, a: 0 });
    s.frame = rnd(8, 16); s.aspect = 1.3;
    bank.push({ s, a: rnd(0, TAU), d, y: size * (outer ? 0.55 : 0.3), size, sp: rnd(0.25, 0.45) });
  }
  sc.live(Infinity, (dt, t, env) => {
    const open = out3(t / 0.7);
    for (const b of bank) {
      b.a += dt * b.sp;
      b.s.p.set(at.x + Math.cos(b.a) * b.d * open, at.y + b.y + Math.sin(t + b.a * 3) * 0.3, at.z + Math.sin(b.a) * b.d * open);
      b.s.size = b.size * (0.5 + 0.5 * open); b.s.alpha = env; b.s.rot += dt * 0.1;
    }
  }, { fadeIn: 0.4, fadeOut: 0.3 });
  sc.own(fx.flow('wall', at, { mode: 4, c1: GLOW, c3: 0x0c0a12, p: 2.2, q: 0.8, speed: 0.25, spin: 0.12, tiles: 5, life: Infinity, fadeIn: 0.6, tick: (s) => { s.obj.position.copy(at); const k = R * (0.4 + 0.55 * out3(s.t / 0.7)); s.obj.scale.set(k, 5, k); } }));

  // Ribbons of shadow coiling around the hero.
  const coils: Strip[] = [];
  for (let i = 0; i < 4; i++) { const s = fx.strip({ c: i === 3 ? GLOW : 0x0a0810, style: i === 3 ? 'comet' : 'ink', n: 28, I: i === 3 ? 0.8 : 0.6, speed: 0.8, occ: i === 3 ? 0.3 : 0.85 }); s.w = i === 3 ? 0.12 : 0.25; coils.push(s); }
  sc.live(Infinity, (_, t, env) => coils.forEach((s, j) => {
    s.a = env;
    for (let i = 0; i < s.n; i++) { const u = i / (s.n - 1), a = j * 1.57 + t * 2.2 + u * 3.5, r = 1.1 + (1 - u) * 1.6 + Math.sin(u * 6 + t * 3 + j) * 0.15; s.set(i, at.x + Math.cos(a) * r, at.y + 0.1 + u * 1.6, at.z + Math.sin(a) * r); }
  }), { fadeIn: 0.4, end: () => coils.forEach((s) => (s.dead = true)) });

  const l = sc.own(fx.glow(up(at, 3), GLOW, 1.8, 24))!;
  sc.live(Infinity, () => l.pos.set(at.x, at.y + 3, at.z));
  sc.emit(60, () => {
    const a = rnd(0, TAU), p = ring(at, a, R * Math.sqrt(Math.random()), rnd(0.2, 4));
    if (Math.random() < 0.7) fx.s('mote', p, { v: polar(a + 1.57, 1.5, rnd(-1, 0.8)), em: Math.random() < 0.75 ? GLOW : SHADE, s0: rnd(0.04, 0.1), s1: 0.02, life: rnd(1.2, 2.2), heat: 3, turb: 2 });
    else fx.s('wisp', p.setY(at.y + 0.8), { v: polar(a + 1.9, 3, 0.8), s0: 2, s1: 4, life: 2, col: INK, a: 0.9, occ: 0.9, em: GLOW, heat: Math.random() < 0.3 ? 0.4 : 0 });
  });
  // Tendrils rising from the pool.
  sc.emit(9, () => {
    const a = rnd(0, TAU), p = ring(at, a, R * rnd(0.35, 0.95));
    fx.stream(p, ring(p, a + 2.6, 2.5, rnd(4, 8)), { c: 0x0a0810, style: 'ink', w: 1.1, life: 1.6, grow: 0.4, wobble: 0.7, bow: polar(a, 2), I: 0.6, speed: 0.6, occ: 0.95, shape: (u) => 1.2 - u * 1.1 });
  });

  return {
    reach(src: Vec3, p: Vec3, e: Entity | null) {
      const tgt = () => (e?.alive ? chest(e) : p), from = src.clone();
      const side = V().subVectors(p, src).cross(UP).normalize();
      for (let i = 0; i < 2; i++) {
        const bow = side.clone().multiplyScalar(rnd(-2, 2)).setY(rnd(1.5, 3.5));
        fx.stream(from, p, { c: 0x08060c, style: 'ink', w: 0.8 - i * 0.25, life: 0.8, grow: 0.12, wobble: 0.4, bow, I: 0.8, speed: -1.5, occ: 0.95, shape: (u) => 1.2 - u * 0.8, follow: () => [from, tgt()] });
        if (!i) fx.stream(from, p, { c: GLOW, style: 'comet', w: 0.25, life: 0.5, grow: 0.12, wobble: 0.4, bow, I: 1, speed: -2, follow: () => [from, tgt()] });
      }
      fx.after(0.1, () => {
        fx.s('burst', tgt(), { s0: 1.5, s1: 3.2, life: 1, col: INK, a: 0.9 });
        fx.star(tgt(), 3, GLOW, 0.9, 0.3);
        fx.sparks(tgt(), GLOW, 12, 8, { life: 0.6 });
      });
    },
    finish() {
      const g = at.clone(), m = up(g, 1.5);
      calm(); fx.claim(g, 7, { type: 'shadow', scorch: 0.8 });
      sc.stop(0.15);
      fx.star(m, R * 0.8, GLOW, 1, 0.4);
      for (let i = 0, n = fx.n(40); i < n; i++) {
        const a = (i / n) * TAU;
        fx.s(i % 2 ? 'burst' : 'puff', ring(g, a, 2, 1.2), { v: polar(a, R * rnd(2.2, 3.2), rnd(0.5, 3)), drag: 2.5, s0: 2, s1: rnd(5, 7), life: rnd(1.8, 2.8), col: INK, a: 0.9, em: GLOW, heat: i % 4 ? 0 : 0.6, cool: 0.4, fadeIn: 0.03 });
      }
      for (let i = 0; i < 12; i++) { const a = i * 0.52 + rnd(-0.2, 0.2); fx.stream(ring(g, a, 2, 0.3), ring(g, a, R * rnd(0.9, 1.2), rnd(1, 4)), { c: 0x0a0810, style: 'ink', w: 1.2, life: 0.8, grow: 0.15, speed: 3, wobble: 0.8, I: 0.7, bow: V(0, 1.5, 0), shape: (u) => 1.2 - u }); }
      fx.crawl(g, R, 8, GLOW, { w: 0.6, life: 0.4 });
      fx.flow('wall', g, { mode: 4, c1: GLOW, c3: 0x0a0810, p: 1.5, q: 0.9, speed: 0.8, spin: 0.2, tiles: 6, life: 1, fadeIn: 0, fadeOut: 0.7, tick: (s, _, k) => { const r = R * (0.2 + 1.3 * out3(k)); s.obj.scale.set(r, 6 * (1 - k * 0.5), r); } });
      front(fx, g, R * 1.6, GLOW, { life: 0.8, dust: INK, a: 0.8, I: 0.6 });
      fx.shock(m, R * 1.8, { c: GLOW, I: 1.6, life: 0.8 });
      fx.sparks(m, GLOW, 90, R * 3, { flat: true, life: 0.8, size: 0.06, len: 2, grav: 2 });
      fx.motes(m, GLOW, 70, R * 1.2, { life: 3, size: 0.1, grav: 0.5 });
      fx.debris(g, 20, 16, 0.3, { em: GLOW, heat: 1.2, char: 0.8 });
      fx.lamp(up(g, 5), GLOW, 2, 30, 0.8);
    },
    zone: (g: Vec3, r: number, life: number) => fallout(fx, g, r, life, GLOW, { c2: SHADE, mode: 3, I: 0.9, mist: INK }),
    stop: () => sc.stop(),
  };
}

// ------------------------------------------------------------------ Isotope Swarm
export function swarm(ctx: GameContext, hero: Vec3, g: Vec3, R: number, size: number) {
  const sc = new Scope(ctx), fx = sc.fx, home = fx.ground(hero);
  fx.calm(g, R * 2.2 + 10, 11); fx.calm(home, 25, 6);
  fx.claim(g, 6, { type: 'physical', scorch: 0.6 });
  fx.skirt(home, 6, { a: 0.5 }); front(fx, home, 9, PSI, { life: 0.6, I: 1.4 });
  fx.shock(up(home, 1), 10, { c: PSI, I: 1 });
  // Telekinetic hold over the target area.
  sc.own(fx.decal(5, g, R, { c1: PSI, c2: GAMMA, p: 1.2, life: Infinity, grow: 0.6 }));
  sc.own(fx.glow(up(g, 4), PSI, 1.5, 20));
  // Orbiting bands of force around the hero.
  for (let j = 0; j < 2; j++) {
    const s = fx.strip({ c: PSI, n: 32, I: 1, speed: 1.2, occ: 0.3, style: 'comet' }); s.w = 0.22;
    sc.live(2.4, (_, t, env) => { s.a = env; for (let i = 0; i < 32; i++) { const u = i / 31, a = j * 3.1 + t * 3 + u * 3.2, r = 2.6 + j * 0.6; s.set(i, hero.x + Math.cos(a) * r, hero.y + 0.8 + j * 1 + Math.sin(a * 2 + j) * 0.5, hero.z + Math.sin(a) * r); } }, { fadeIn: 0.3, fadeOut: 0.8, end: () => { s.dead = true; } });
  }
  // Each lifted enemy hangs in a column of force.
  const lift = (lifted: Entity[]) => lifted.slice(0, 8).forEach((e, idx) => {
    const base = fx.ground(e.position), w = Math.max(0.8, e.radius * 1.3);
    const col = fx.flow('tube', base, { mode: 1, c1: PSI, c2: GAMMA, p: 0.8, q: 0.1, speed: 1.2, spin: 0.6, tiles: 2, life: Infinity, fadeIn: 0.4, tick: (s) => { s.obj.position.set(e.position.x, base.y, e.position.z); s.obj.scale.set(w, Math.max(1, e.position.y - base.y + e.height), w); } });
    sc.own(col);
    const s = fx.strip({ c: PSI, n: 24, I: 1.2, speed: 1.5, style: 'comet' }); s.w = 0.45;
    sc.live(Infinity, (dt, t, env) => {
      if (!e.alive) { col.stop(); s.a = 0; return; }
      s.a = env;
      for (let i = 0; i < 24; i++) { const u = i / 23, a = t * 5 + u * 7 + idx; s.set(i, e.position.x + Math.cos(a) * w, e.position.y - 0.5 + u * (e.height + 1), e.position.z + Math.sin(a) * w); }
      if (Math.random() < dt * 8) fx.s('streak', ring(base, rnd(0, TAU), w), { v: V(0, 8, 0), em: PSI, s0: 0.04, life: 0.5, heat: 2, f1: 2 });
    }, { fadeIn: 0.3, end: () => { s.dead = true; } });
  });
  // Grit floating in the field.
  for (let i = 0, n = fx.n(24); i < n; i++) {
    const p = fx.near(g, rnd(0, TAU), R * rnd(0.2, 0.9)), b = fx.solid('rock', 'stone', p, rnd(0.1, 0.3), true), h = rnd(0.5, 3), y0 = p.y;
    b.life = 10; b.em.set(PSI); b.heat = 0.6;
    b.drive = (b, dt) => { if (!sc.alive) { if (!b.phys) { b.phys = true; b.floor = y0; b.life = b.t + 2; } return; } b.p.y += (y0 + h + Math.sin(b.t * 2 + i) * 0.3 - b.p.y) * (1 - Math.exp(-2 * dt)); b.q.multiply(SPIN); };
  }

  return {
    lift,
    rock(pos: Vec3, start: Vec3, i: number) {
      const s = size * rnd(0.38, 0.55), slab = i % 3 === 0;
      const b = fx.solid(slab ? 'slab' : 'rock', 'stone', pos, s);
      if (slab) b.s.set(s * 1.2, s * 2, s);
      b.em.set(GAMMA); b.life = 12; b.k = 0.5;
      const st = { flying: false, done: false };
      const spin = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.04, 0.03, 0.02));
      const aura = fx.s('fireball', pos, { hold: true, em: GAMMA, heat: 0.5, s0: s * 1.6, occ: 0.1 });
      const glow = fx.s('glow', pos, { hold: true, em: GAMMA, heat: 0.5, s0: s * 3 });
      fx.trail(() => (st.done || !sc.alive ? null : b.p), { c: i % 2 ? PSI : GAMMA, w: s * 0.7, len: 14, I: 1, speed: 2, occ: 0.5 });
      if (i % 3 === 0) fx.plume(start, 2, { a: 0.5, life: 1.3 }); fx.debris(start, 4, 7, 0.15);
      const cam = ctx.camera.position, base = b.s.clone();
      b.drive = (b, dt) => {
        if (st.done || !sc.alive) { aura.kill(); glow.kill(); return false; }
        b.s.copy(base).multiplyScalar(Math.max(0.01, sat((cam.distanceTo(pos) - 2.5) / 3)));
        b.p.copy(pos); b.q.multiply(spin); if (st.flying) b.q.multiply(spin).multiply(spin);
        b.heat = 0.4 + 1.4 * sat(b.t / 1.2);
        aura.p.copy(pos); glow.p.copy(pos); aura.size = s * (st.flying ? 2.6 : 1.6); aura.heat = st.flying ? 1.4 : 0.5;
        if (Math.random() < dt * (st.flying ? 40 : 6)) fx.s('mote', rdir().multiplyScalar(s).add(pos), { v: rdir().multiplyScalar(1.5), em: GAMMA, s0: 0.07, s1: 0.02, life: 0.7, heat: 3 });
        if (st.flying && Math.random() < dt * 20) fx.s('puff', pos, { s0: s, s1: s * 2.2, life: 0.6, col: ASH, a: 0.4, em: GAMMA, heat: 1, cool: 0.25, f0: 0.2 });
      };
      return st;
    },
    hit(p: Vec3, r: number) {
      fx.star(p, r * 1.8, GAMMA, 1, 0.25);
      fx.s('blast', p, { s0: r * 0.7, s1: r * 1.1, life: 0.8, f1: 0.55, col: SOOT, em: GAMMA, heat: 1.4, a: 0.8 });
      fx.sparks(p, GAMMA, 16, 10 + r * 3, { life: 0.6 });
      fx.shock(p, r * 2.5, { c: PSI, I: 0.6, glow: 0.3, life: 0.4 });
      fx.lamp(p, GAMMA, 2, 14 + r * 3, 0.3);
      fx.debris(p, 8, 12, 0.2, { em: GAMMA, heat: 1.4 });
    },
    slam(e: Entity) {
      const p = fx.ground(e.position);
      fx.stream(up(p, 8), p, { c: PSI, w: 1.3, life: 0.4, style: 'comet', I: 1.8, speed: 5, occ: 0.7 });
      fx.skirt(p, 4, { a: 0.5, life: 1.4 });
    },
    finish() {
      sc.stop(0.2);
      // A hammer of force drives the whole field into the street.
      fx.flow('tube', g, { mode: 1, c1: PSI, c2: GAMMA, p: 1.3, q: 0.4, speed: -4, spin: 0.6, tiles: 3, life: 0.7, fadeIn: 0.02, fadeOut: 0.5, tick: (s, _, k) => s.obj.scale.set(R * (0.25 - 0.15 * k), 24, R * (0.25 - 0.15 * k)) });
      fx.stream(up(g, 24), g, { c: PSI, w: 4, life: 0.45, style: 'comet', I: 1.8, speed: 6, grow: 0.04, occ: 0.8 });
      fx.flow('disc', up(g, 1), { mode: 0, c1: PSI, c2: GAMMA, p: 1.5, q: 0.3, speed: -2, spin: 0.8, tiles: 4, life: 0.9, fadeIn: 0, fadeOut: 0.7, tick: (s, _, k) => s.obj.scale.setScalar(R * (0.3 + 1.3 * out3(k))) });
      detonate(fx, g, R * 0.35, GAMMA, PSI, { reach: R * 1.3, smoke: SOOT, light: true });
    },
    zone: (r: number, life: number) => fallout(fx, g, r, life, GAMMA, { c2: PSI, mode: 2, I: 1.2 }),
    stop: () => sc.stop(),
  };
}
const SPIN = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.01, 0.015, 0));

// ------------------------------------------------------------------ Cherenkov Cascade
export function cascade(ctx: GameContext, from: Vec3, R: number) {
  const sc = new Scope(ctx), fx = sc.fx, BLUE = CHERENKOV, CYAN = 0x30d0ff, DEEP = 0x2050ff;
  fx.calm(from, 90, 10, { dust: 0.1, fire: 0.05, debris: 0.25 });
  fx.star(from, 4, BLUE, 1.2, 0.3);
  const nodes: { p: Vec3; s: Spr; g: Spr; k: number; link: { stop(): void }[] }[] = [];
  let over = 0;
  const lift = (a: Vec3, b: Vec3) => Math.min(4, 1 + a.distanceTo(b) * 0.22);
  sc.live(8, (dt, t) => {
    for (const n of nodes) {
      if (!n.k) continue;
      const pulse = 1 + 0.15 * Math.sin(t * 25 + n.k * 3);
      n.s.size = n.k * 1.1 * pulse * (1 + over); n.g.size = n.k * 4 * (1 + over);
      if (Math.random() < dt * (5 + over * 20)) fx.bolt(n.p, rdir().multiplyScalar(n.k * 1.6).add(n.p), { c: CYAN, w: 0.35, life: 0.1, jag: 0.3, br: 1 });
    }
  });
  return {
    link(a: Vec3, b: Vec3, s: number, e: Entity | null, i: number) {
      const g = fx.ground(b), prev = nodes[i - 1];
      // Each struck point holds its charge overhead, where the chain stays readable.
      const A = prev ? prev.p : a, B = V(b.x, Math.max(b.y + 1, g.y + 2.5 + s), b.z), L = prev ? lift(A, B) : 0.5, bow = V(0, L, 0), k0 = prev ? 1 : 0.5;
      const d = V().subVectors(B, A).normalize();
      fx.arc(A, B, L, { c: BLUE, w: (1.6 * s + 0.6) * k0, life: 0.6, br: 2, grow: 0.06, I: 2.6, jag: 0.2 });
      fx.stream(A, B, { c: BLUE, w: (1.3 * s + 0.4) * k0, life: 0.5, style: 'comet', I: 2.2, speed: 5, grow: 0.06, bow, occ: 0.9 });
      const link = [
        sc.own(fx.stream(A, B, { c: DEEP, w: 0.9 * s * k0, life: 6, style: 'comet', I: 1.3, speed: 2, wobble: 0.15, bow, occ: 0.9 }))!,
        sc.own(fx.arc(A, B, L, { c: CYAN, w: 0.8 * s, life: 6, br: 1, jag: 0.18, I: 1.6 }))!,
        sc.own(fx.bolt(B, up(g, 0.2), { c: BLUE, w: 0.8 * s, life: 6, br: 2, jag: 0.15, I: 1.4 }))!,
      ];
      // Faster-than-light wake: a cone opening along the path.
      const len = 4 + 3 * s;
      const w = fx.flow('cone', B, { mode: 2, c1: BLUE, c2: 0xa0e0ff, p: 2.2, q: 0.5, speed: 3, spin: 0.3, tiles: 3, life: 0.6, fadeIn: 0.02, fadeOut: 0.4,
        tick: (w, _, k) => { const q = len * (0.4 + 0.8 * out3(k)); aim(w.obj, B, B.clone().addScaledVector(d, q), q * 0.75); } });
      aim(w.obj, B, B.clone().addScaledVector(d, len * 0.4), len * 0.3);
      fx.sparks(B, CYAN, 24 * s, 30 + 8 * s, { dir: d, cone: 0.7, life: 0.4, grav: 0, drag: 3, len: 2, size: 0.05 });
      fx.star(B, 3 + 2.5 * s, BLUE, 1.2, 0.3);
      fx.shock(B, 4 + 3 * s, { c: BLUE, I: 0.8, glow: 0.4, life: 0.45 });
      fx.lamp(B, BLUE, 2.5, 16 + 4 * s, 0.35);
      fx.crawl(g, 3 + 2 * s, 4, BLUE);
      if (i % 2 === 0) fx.decal(2, g, 3 + 1.5 * s, { c1: BLUE, c2: CYAN, p: 1.2, life: 7, cool: 3, grow: 0.1 });
      if (e) charged(fx, () => (e.alive && sc.alive ? e.position : null), e.radius + 0.2, e.height, 3, CYAN, 10);
      nodes.push({ p: B, k: s, link, s: sc.held('core', B, { em: BLUE, heat: 2, occ: 0.8 }), g: sc.held('glow', B, { em: BLUE, heat: 1.4 }) });
    },
    prime(path: Vec3[]) {
      nodes.forEach((n, i) => { const A = i ? nodes[i - 1].p : path[0]; fx.arc(A, n.p, i ? lift(A, n.p) : 0.5, { c: 0x9fd8ff, w: 1.8, life: 0.6, br: 1, I: 3, jag: 0.2 }); });
      fx.run((dt) => { over = Math.min(1, over + dt * 2); return over < 1 ? undefined : false; });
    },
    burst(i: number, p: Vec3, g: Vec3, r: number, w: number, h: number) {
      const n = nodes[i - 1]; if (n) { n.s.kill(); n.g.kill(); n.k = 0; n.link.forEach((l) => l.stop()); }
      fx.flow('tube', g, { mode: 1, c1: BLUE, c2: CYAN, p: 1.5, q: 0.6, speed: 3.5, spin: 0.4, tiles: 2, life: 0.8, fadeIn: 0.02, fadeOut: 0.5, tick: (s) => s.obj.scale.set(w * 1.6, h * out3(s.t / 0.15), w * 1.6) });
      fx.stream(g, up(g, h), { c: BLUE, w: w * 2, life: 0.5, style: 'comet', I: 2.2, speed: 5, occ: 0.8 });
      fx.bolt(up(g, h), g, { c: BLUE, w: 1.2, life: 0.4, br: 4 });
      fx.star(p, r * 1.8, BLUE, 1.2, 0.35);
      if (i % 2) fx.s('gblast', g, { s0: r * 0.6, s1: r, life: 1.1, f1: 0.6, col: 0x30363e, em: BLUE, heat: 1.4, a: 0.8 });
      fx.sparks(p, CYAN, 24, 20, { life: 0.8, size: 0.05 });
      front(fx, g, r * 2, BLUE, { life: 0.5, I: 1.3 });
      fx.debris(g, 4, 12, 0.2, { em: BLUE, heat: 1.3 });
      if (i % 3 === 0) { fx.shock(p, r * 3, { c: BLUE, I: 1, life: 0.5 }); fx.lamp(up(g, 3), BLUE, 3, 25, 0.4); }
    },
    finish(g: Vec3, r: number) {
      sc.stop(0.1);
      fx.claim(g, 5, { type: 'electric', scorch: 1 });
      detonate(fx, g, r * 0.7, BLUE, CYAN, { reach: Math.max(R, r * 2.2), smoke: 0x30363e, light: true });
      fx.crawl(g, r * 2, 12, BLUE, { w: 0.8, life: 0.6 });
      strike(fx, g, 2.5, BLUE, { quiet: true });
    },
    zone: (g: Vec3, r: number, life: number) => fallout(fx, g, r, life, BLUE, { c2: CYAN, mode: 2, I: 1.2 }),
    stop: () => sc.stop(),
  };
}

// ------------------------------------------------------------------ Fusion Ignition
export function fusion(ctx: GameContext, hand: Vec3, core: Vec3, g: Vec3, r: number, R: number, dur: number, grow: () => number) {
  const sc = new Scope(ctx), fx = sc.fx, SUN = 0xff8a2a, SUN2 = 0xffc860;
  fx.calm(g, R * 2.4, dur + 9, { dust: 0.12, fire: 0.15, debris: 0.25 });
  fx.claim(g, 9, { type: 'fire', scorch: 1, life: 20 });
  const S = () => r * 1.25 * grow();
  sc.own(fx.card(0, core, r * 2.5, { c1: SUN, c2: GAMMA, x: 0.55, p: 1.1, life: Infinity, fadeIn: 0.3, push: r, tick: (s) => { s.size = S() * 2.7; s.u.uP.value = 0.9 + 0.35 * sat(s.t / dur); } }));
  const layers = [sc.held('core', core, { em: SUN, nat: 1, heat: 1.2, occ: 0.3 }), sc.held('fireball', core, { em: SUN, nat: 1, heat: 1, occ: 0.3 }), sc.held('glow', core, { em: SUN, heat: 1.2 })];
  const l = sc.own(fx.glow(core, SUN, 4, 40))!;
  sc.live(Infinity, (_, t) => { const k = S(); layers[0].size = k * 1.7; layers[1].size = k * 2.3; layers[2].size = k * 7; layers[1].rot = t * 0.5; l.k = 0.5 + sat(t / dur) * 0.6; });

  // Magnetic confinement: precessing rings of current around the plasma.
  const rings: { s: Strip; ax: THREE.Euler; k: number; sp: number }[] = [];
  for (let i = 0; i < 3; i++) {
    const s = fx.strip({ c: i === 2 ? GAMMA : i % 2 ? VOLT2 : VOLT, n: 48, I: 2, style: 'bolt' });
    s.width = (u) => s.w * (1 - u * 0.6); s.alpha = (u) => Math.min(1, u * 8) * (1 - u);
    rings.push({ s, ax: new THREE.Euler(rnd(0, 3), rnd(0, 3), rnd(0, 3)), k: 1.35 + i * 0.2, sp: rnd(0.6, 1.2) * (i % 2 ? -1 : 1) });
  }
  const v = V(), tint = (q: (typeof rings)[0]) => q.s.c;
  const onRing = (q: (typeof rings)[0], a: number, o: Vec3) => o.set(Math.cos(a), 0, Math.sin(a)).multiplyScalar(S() * q.k + 1).applyEuler(q.ax).add(core);
  sc.live(Infinity, (dt, t, env) => {
    for (const q of rings) {
      q.ax.y += dt * q.sp; q.ax.x += dt * q.sp * 0.4; q.s.a = env; q.s.w = 1 + S() * 0.3;
      for (let i = 0; i < 48; i++) { onRing(q, (1 - i / 47) * TAU * 0.75 + t * 3 * q.sp, v); v.y += Math.sin(i * 1.7 + t * 25) * 0.12; q.s.set(i, v.x, v.y, v.z); }
      if (Math.random() < dt * 16) { const a = rnd(0, TAU); fx.bolt(onRing(q, a, V()), onRing(q, a + 1.3, V()), { c: tint(q), w: 0.6, life: 0.14, br: 3, jag: 0.12 }); }
    }
  }, { fadeIn: 0.5, end: () => rings.forEach((q) => (q.s.dead = true)) });
  // Solar prominences looping off the surface.
  sc.emit(5, () => {
    const d = rdir(), e = rdir().add(d).normalize(), k = S();
    fx.stream(core.clone().addScaledVector(d, k * 0.9), core.clone().addScaledVector(e, k * 0.9), { c: Math.random() < 0.3 ? GAMMA : SUN, w: 0.5 + k * 0.25, life: 0.9, grow: 0.25, bow: d.clone().add(e).normalize().multiplyScalar(k * 1.1), I: 1.6, speed: 1.5 });
  });

  // Three feeds braided from the hero's hand.
  [AMBER, GAMMA, VOLT].forEach((c, j) => {
    const s = fx.strip({ c, n: 36, I: 2, style: 'bolt' }); s.w = 0.8;
    const d = V(), u1 = V(), u2 = V();
    sc.live(dur, (_, t, env) => {
      s.a = env; d.subVectors(core, hand); u1.crossVectors(d, UP).normalize(); u2.crossVectors(u1, d).normalize();
      for (let i = 0; i < 36; i++) { const u = i / 35, a = u * 12 - t * 10 + j * 2.094, w = Math.sin(u * Math.PI) * 1.1 + 0.1; v.copy(hand).addScaledVector(d, u).addScaledVector(u1, Math.cos(a) * w).addScaledVector(u2, Math.sin(a) * w); s.set(i, v.x, v.y, v.z); }
    }, { fadeIn: 0.2, fadeOut: 0.2, end: () => { s.dead = true; } });
  });
  sc.own(fx.stream(hand, core, { c: SUN, w: 1, life: dur, style: 'comet', I: 1.5, speed: 5, follow: () => [hand, core] }));

  inflow(sc, core, R * 0.7, AMBER, 120, { flat: 0.5, dust: DUST });
  sc.emit(16, () => { const a = rnd(0, TAU), p = ring(g, a, R * rnd(0.5, 1), 1); fx.s('puff', p, { v: V().subVectors(core, p).multiplyScalar(0.6), s0: 3.5, s1: 1.5, life: 1.4, col: DUST, a: 0.45, em: SUN, nat: 1, heat: 0.4 }); });
  sc.emit(3, () => fx.shock(core, S() * 5, { c: SUN, I: 0.6, glow: 0.05, life: 0.6 }));
  fx.haze(core, r * 4, dur, 1.2);
  sc.own(fx.decal(5, g, R, { c1: SUN, c2: VOLT, p: 1.2, life: Infinity, grow: 1 }));
  fx.decal(1, g, R * 0.6, { c1: SUN, c2: GAMMA, x: 0.5, p: 1, life: dur + 10, grow: 0, fadeOut: 3, tick: (s) => { s.u.uQ.value = 0.2 + 1.1 * sat(s.t / dur); s.u.uP.value = s.t < dur ? 0.6 + 0.6 * sat(s.t / dur) : 0.4 + 1.2 * Math.exp(-(s.t - dur - 0.4) / 3); } });
  sc.own(fx.flow('funnel', g, { mode: 4, c1: SUN, c3: 0x5a5048, p: 2, q: 0.35, speed: -1, spin: 0.6, tiles: 3, life: Infinity, fadeIn: 1, tick: (s) => { s.obj.position.copy(core); s.obj.scale.set(S() * 2.5 + 2, g.y - core.y, S() * 2.5 + 2); } }));

  return {
    bolt(p: Vec3) { fx.bolt(core, p, { c: VOLT, w: 1.3, life: 0.4, br: 7, I: 2 }); zap(fx, up(p, 1), 2); fx.crawl(p, 6, 5, VOLT); fx.plume(p, 4, { em: VOLT, heat: 1, cool: 0.3, col: ASH }); fx.lamp(up(p, 3), VOLT, 2.5, 20, 0.3); },
    lance(p: Vec3) { lance(fx, core, p, 0.8, 0.4, AMBER, SUN); pop(fx, up(p, 1), 4.5, AMBER, GAMMA, 0.6); fx.debris(p, 6, 12, 0.25, { look: 'magma', heat: 1.4 }); },
    implode() { inflow(sc, core, R * 0.6, 0xffffff, 400, { flat: 1, life: 0.35 }); },
    finish(mr: number) {
      sc.stop(0.05);
      fx.star(core, R * 1.2, SUN2, 1.2, 0.6);
      fx.flow('disc', core, { mode: 0, c1: SUN2, c2: SUN, p: 1.2, q: 0.2, speed: -2, spin: 0.5, tiles: 5, life: 0.9, fadeIn: 0, fadeOut: 0.7, tick: (s, _, k) => s.obj.scale.setScalar(r * 2 + R * 1.3 * out3(k)) });
      mushroom(fx, g, mr * 0.6, GAMMA, SUN, 10, 1);
      strike(fx, g, 4, VOLT, { h: 90, c2: VOLT2 });
      fx.ctx.render?.fx?.shockwave(core, 0.5, 1.4, R * 2.5);
    },
    lash(p: Vec3) { fx.bolt(core, p, { c: VOLT, w: 1.6, life: 0.8, br: 6, I: 2.2 }); },
    after(p: Vec3) { pop(fx, up(p, 1), 4, AMBER, SUN, 1); },
    zone: (zr: number, life: number) => fallout(fx, g, zr, life, GAMMA, { fire: true }),
    stop: () => sc.stop(),
  };
}
