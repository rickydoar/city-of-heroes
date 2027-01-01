import * as THREE from 'three';
import type { DamageType, Vec3 } from '@/contracts';
import { C, D, Fx, P, R, V, WHITE, easeOut, randDir, rnd, type Col, type Shape } from './fx';
import type { ShapeStyle } from './shapes';

export type El = 'fire' | 'ice' | 'elec' | 'earth' | 'wind' | 'force';
export interface Pal { a: Col; b: Col; hex: number; style: ShapeStyle; type: DamageType }
const pal = (hex: number, hex2: number, style: ShapeStyle, type: DamageType): Pal => ({ a: C(hex), b: C(hex2), hex, style, type });
export const PAL: Record<El, Pal> = {
  fire: pal(0xff7a2a, 0xffc27a, 'fire', 'fire'),
  ice: pal(0x8cc4ec, 0xe4f2ff, 'ice', 'cold'),
  elec: pal(0x7d9cff, 0xe6eeff, 'elec', 'electric'),
  earth: pal(0x9a8468, 0xc8b49a, 'wind', 'physical'),
  wind: pal(0xcfd8e0, 0xffffff, 'wind', 'kinetic'),
  force: pal(0xa898d8, 0xf0eaff, 'energy', 'force'),
};

const lin = (r: number, g: number, b: number) => new THREE.Color(r, g, b);
export const SOOT = lin(0.085, 0.082, 0.08), SMOKE = lin(0.15, 0.145, 0.14), DUST = lin(0.2, 0.18, 0.16), VAPOR = lin(0.5, 0.56, 0.62), STEAM = lin(0.55, 0.56, 0.58);
const EMBER = lin(1, 0.36, 0.08), SPARK = lin(1, 0.55, 0.2);
const _o = V();
const up = (p: Vec3, y: number) => V(p.x, p.y + y, p.z);

export function flash(fx: Fx, p: Vec3, col: Col, size: number, life = 0.25, a = 2) {
  fx.at(P.glow, p, { s0: size, s1: size * 1.2, life, col, a: a * 0.6 });
}
export function flare(fx: Fx, p: Vec3, el: El, size: number, life = 0.35) {
  const pl = PAL[el];
  return fx.shape('flare', 'energy', p, { col: pl.a, col2: pl.b, i: 2, life, scale: size, tick: (s, t) => { s.u.uA.value = (1 - t) * (1 - t); s.mesh.scale.setScalar(size * (0.7 + easeOut(t) * 0.4)); } });
}
export function haze(fx: Fx, p: Vec3, size: number, life = 1.2, a = 1) { fx.at(P.haze, p, { s0: size, s1: size * 1.3, life, a, vy: size * 0.6, spin: 0 }); }
export function lens(fx: Fx, p: Vec3, r: number, life = 0.5, a = 1) { fx.at(P.lens, p, { s0: r, life, a, spin: 0 }); }

/** Ground-hugging pressure front made of dust, flame or spindrift. */
export function shockRing(fx: Fx, g: Vec3, el: El, r: number, life = 0.6, a = 2) {
  const n = Math.min(48, 10 + r * 2.2), sp = (r / 0.45) * 1.1, cap = Math.min(r, 14);
  for (let i = 0, N = Math.max(6, fx.n(n)); i < N; i++) {
    const an = (i / N) * 6.283 + rnd(-0.1, 0.1), c = Math.cos(an), s = Math.sin(an), v = sp * rnd(0.8, 1.1), sz = 0.5 + cap * 0.14 + Math.max(0, r - cap) * 0.05;
    const x = g.x + c * r * 0.15, z = g.z + s * r * 0.15;
    if (el === 'fire' && i % 4 === 0) fx.emit(P.streak, x, g.y + sz * 0.5, z, { vx: c * v, vy: 2, vz: s * v, drag: 2.6, s0: sz * 0.5, s1: sz, life: life + 0.2, floor: g.y, spin: 0.04, a: 0.7 });
    else fx.emit(P.smoke, x, g.y + sz * 0.35, z, { vx: c * v, vy: rnd(0.3, 1.5), vz: s * v, drag: 2.6, s0: sz * 0.6, s1: sz * 1.8, life: 1.2 + life + rnd(0, 0.8), col: el === 'ice' ? VAPOR : el === 'fire' ? SMOKE : DUST, a: el === 'ice' ? 0.3 : 0.45, floor: g.y, heat: el === 'fire' ? 1 : 0 });
  }
  if (el === 'elec' || el === 'force') fx.decal(D.shock, g, r, life, PAL[el].a, a);
}
export function shell(fx: Fx, p: Vec3, el: El, r: number, life = 0.5, dome = false, i = 1) {
  const pl = PAL[el];
  lens(fx, p, r * 1.3, life);
  if (el === 'fire' || el === 'ice') return null;
  return fx.shape('shell', pl.style, p, { geo: dome ? 'dome' : 'shell', col: pl.a, col2: pl.b, i, life,
    tick: (s, t) => { s.mesh.scale.setScalar(Math.max(0.01, r * (0.15 + 0.85 * easeOut(t)))); s.u.uA.value = 1 - t * t; } });
}
/** A standing or expanding curtain of flame / frost vapour. */
export function curtain(fx: Fx, g: Vec3, el: El, r: number, h: number, dt: number, k = 1) {
  const n = fx.n(Math.min(150, r * 12) * dt * k);
  for (let i = 0; i < n; i++) {
    const a = rnd(0, 6.283), x = g.x + Math.cos(a) * r * rnd(0.96, 1.04), z = g.z + Math.sin(a) * r * rnd(0.96, 1.04);
    if (el === 'fire') {
      const s = h * rnd(0.28, 0.5);
      fx.emit(P.flame, x, g.y + s * 1.0, z, { vy: h * 0.4, s0: s, s1: s * 0.9, life: rnd(0.7, 1.1), a: 0.8 });
      if (Math.random() < 0.06) fx.emit(P.smoke, x, g.y + h * 1.1, z, { vx: 1, vy: 3.5, s0: s * 1.5, s1: s * 4.5, life: 3.5, col: SOOT, a: 0.3, heat: 1, turb: 0.5 });
      if (Math.random() < 0.3) fx.emit(P.ember, x, g.y + h * 0.5, z, { vx: rnd(-1, 1), vy: rnd(3, 7), vz: rnd(-1, 1), s0: 0.05, s1: 0.02, life: 1.6, col: EMBER, a: 8, turb: 1.2 });
    } else fx.emit(P.smoke, x, g.y + h * 0.3, z, { vx: -Math.sin(a) * 3, vy: rnd(0.5, 2), vz: Math.cos(a) * 3, s0: h * 0.4, s1: h, life: 1.4, col: el === 'ice' ? VAPOR : DUST, a: 0.4, floor: g.y });
  }
}
export function pillar(fx: Fx, g: Vec3, el: El, r: number, h: number, life = 0.8) {
  const pl = PAL[el];
  if (el === 'fire') {
    fx.run((dt, t) => {
      const top = h * easeOut(t / (life * 0.5));
      for (let i = fx.n((40 + h * 4) * dt) + 1; i > 0; i--) {
        const y = rnd(0, top), s = r * rnd(0.9, 1.5) * (1 + y / h);
        fx.emit(Math.random() < 0.6 ? P.puff : P.flame, g.x + rnd(-0.5, 0.5) * r, g.y + y + s * 0.5, g.z + rnd(-0.5, 0.5) * r, { vx: rnd(-1, 1) * r, vy: h * rnd(0.6, 1.2), vz: rnd(-1, 1) * r, drag: 1.5, s0: s, s1: s * 1.6, life: rnd(0.6, 1.1), floor: g.y });
      }
      if (Math.random() < 0.5) fx.emit(P.smoke, g.x, g.y + top, g.z, { vx: rnd(-2, 2), vy: 6, vz: rnd(-2, 2), s0: r * 1.5, s1: r * 4, life: 3, col: SOOT, a: 0.7, heat: 1, drag: 1 });
      return t < life;
    });
    embers(fx, up(g, 1), 30, h);
    fx.light(up(g, h * 0.3), pl.hex, 5, h * 2, life + 0.4);
    return;
  }
  if (el === 'ice') {
    fx.burst(P.smoke, up(g, 1), 16, 4, { vy: 0, s0: r, s1: r * 3, life: 1.6, col: VAPOR, a: 0.5, drag: 1.5 });
    for (let i = fx.n(24); i > 0; i--) fx.emit(P.smoke, g.x + rnd(-r, r), g.y + rnd(0, h * 0.3), g.z + rnd(-r, r), { vy: h * rnd(0.8, 1.6), drag: 1.8, s0: r, s1: r * 2.5, life: 1.5, col: VAPOR, a: 0.45 });
    return;
  }
  fx.shape('column', pl.style, g, { col: pl.a, col2: pl.b, i: 1.4, life, flow: [0.3, -1.4],
    tick: (s, t) => { const k = easeOut(t * 4); const w = r * (1 - t * 0.7) * (0.5 + 0.5 * k); s.mesh.scale.set(w, h * k + 0.01, w); s.u.uA.value = 1 - t * t * t; } });
}
export function slash(fx: Fx, p: Vec3, dir: Vec3, el: El, r: number, roll = 0, life = 0.28) {
  const pl = PAL[el];
  const s = fx.shape('crescent', pl.style, p, { col: pl.style === 'fire' ? WHITE : pl.a, col2: pl.b, i: 1.3, life, scale: r, flow: [-1.5, 0.2], tick: (s, t) => { s.mesh.scale.setScalar(r * (0.8 + 0.4 * t)); s.u.uA.value = 1 - t * t; } });
  orient(s.mesh, dir); s.mesh.rotateZ(roll);
  // particulate body along the arc so it doesn't read as a flat card
  for (let i = 0, n = fx.n(14); i < n; i++) {
    const u = i / n, a = (u - 0.5) * 2.4;
    const q = V(Math.sin(a) * r * 0.9, 0, -Math.cos(a) * r * 0.9).applyQuaternion(s.mesh.quaternion).add(p);
    const o = { delay: u * life * 0.4, vx: dir.x * 3, vy: 1, vz: dir.z * 3 };
    if (el === 'fire') { const z = r * rnd(0.1, 0.24); fx.at(i % 3 ? P.streak : P.puff, q, { ...o, delay: o.delay + rnd(0, 0.08), vx: dir.x * rnd(2, 6), vy: rnd(-0.5, 2.5), vz: dir.z * rnd(2, 6), s0: z, s1: z * 1.6, life: rnd(0.3, 0.55), a: 0.8, spin: i % 3 ? 0.1 : 2 }); }
    else if (el === 'ice') fx.at(i % 2 ? P.smoke : P.shard, q, { ...o, vx: dir.x * 6, vz: dir.z * 6, s0: i % 2 ? r * 0.15 : 0.04, s1: i % 2 ? r * 0.4 : 0.02, life: 0.5, col: i % 2 ? VAPOR : WHITE, a: i % 2 ? 0.35 : 1.5 });
  }
  return s;
}
const _look = new THREE.Matrix4(), _zero = V(), _upv = V(0, 1, 0);
/** Point an object's -Z along dir. */
export function orient(o: THREE.Object3D, dir: Vec3) {
  _look.lookAt(_zero, dir, Math.abs(dir.y) > 0.99 * dir.length() ? _o.set(1, 0, 0) : _upv);
  o.quaternion.setFromRotationMatrix(_look);
}

export function smoke(fx: Fx, p: Vec3, n: number, size: number, col: Col = SMOKE, speed = 2, life = 3, a = 0.7, heat = 0) {
  fx.burst(P.smoke, p, n, speed, { s0: size * 0.6, s1: size * 1.6, life, col, a, drag: 1.5, g: -0.8, up: 0.5, spread: size * 0.4, turb: 0.3, heat });
}
export function dust(fx: Fx, g: Vec3, r: number, n = 12, col: Col = DUST) {
  for (let i = 0; i < Math.min(3, 1 + r / 5); i++) fx.emit(P.dust, g.x + rnd(-0.4, 0.4) * r, g.y + r * 0.15, g.z + rnd(-0.4, 0.4) * r, { vy: 1 + r * 0.1, s0: r * 0.9 + 1, s1: r * 1.3 + 1.5, life: 2.5 + r * 0.1, col, a: 0.55, floor: g.y, delay: 0.25 + i * 0.08 });
  n *= 0.5;
  fx.burst(P.smoke, up(g, 0.5), n, r * 2, { s0: r * 0.2 + 0.5, s1: r * 0.5 + 1.2, life: 2.4, col, a: 0.5, drag: 2.2, g: -0.3, flat: true, spread: r * 0.3, floor: g.y });
}
export function steam(fx: Fx, p: Vec3, r = 2, n = 8) {
  fx.burst(P.wisp, p, n * 1.5, r * 1.5, { s0: r * 0.6, s1: r * 1.7, life: 2.2, col: STEAM, a: 0.8, drag: 1.5, g: -2.5, up: 0.6, spread: r * 0.5, turb: 0.5 });
}
export function mist(fx: Fx, p: Vec3, r = 2, n = 6) {
  fx.burst(P.wisp, p, n * 1.5, r, { s0: r * 0.6, s1: r * 1.4, life: 2.6, col: VAPOR, a: 0.6, drag: 1.5, g: 0.1, flat: true, spread: r * 0.6 });
}
export function sparks(fx: Fx, p: Vec3, col: Col, n = 12, speed = 12, dir?: Vec3) {
  fx.burst(P.spark, p, n, speed, { s0: 0.025, s1: 0.012, life: 0.7, col, a: 6, g: 12, drag: 1.5, dir, spin: 0.03 });
}
export const fireSparks = (fx: Fx, p: Vec3, n = 12, speed = 12, dir?: Vec3) => sparks(fx, p, SPARK, n, speed, dir);
export function flames(fx: Fx, p: Vec3, n: number, size: number, speed = 2, life = 0.8, spread = size * 0.5) {
  fx.burst(P.flame, p, n, speed, { s0: size, s1: size * 0.8, life, a: 1, g: -4, drag: 1.5, up: 0.8, spread, turb: 0.3, jit: 0.5 });
}
export function fireball(fx: Fx, p: Vec3, n: number, size: number, speed: number, life = 1, dir?: Vec3) {
  fx.burst(P.puff, p, n, speed, { s0: size * 0.6, s1: size * 1.3, life, drag: 3, g: -2.5, spread: size * 0.3, dir, spin: 0.6, a: 0.75 });
}
export function embers(fx: Fx, p: Vec3, n: number, speed = 5, col: Col = EMBER, life = 2) {
  fx.burst(P.ember, p, n, speed, { s0: 0.045, s1: 0.02, life, col, a: 8, g: -1.2, drag: 1.3, turb: 1.4, up: 0.5 });
}
export function motes(fx: Fx, p: Vec3, col: Col, n: number, r: number, rise = 1.5, life = 1.5) {
  for (let i = fx.n(n); i > 0; i--) {
    const a = rnd(0, 6.283), d = Math.sqrt(Math.random()) * r;
    fx.emit(P.ember, p.x + Math.cos(a) * d, p.y + rnd(0, 0.5), p.z + Math.sin(a) * d, { vy: rise * rnd(0.5, 1.5), s0: 0.05, s1: 0.02, life: life * rnd(0.6, 1.2), col, a: 5, turb: 0.4 });
  }
}
export function implode(fx: Fx, p: Vec3, col: Col, n: number, r: number, life = 0.4) {
  for (let i = fx.n(n); i > 0; i--) {
    randDir(_o);
    fx.emit(P.spark, p.x + _o.x * r, p.y + _o.y * r, p.z + _o.z * r, { vx: -_o.x * r / life, vy: -_o.y * r / life, vz: -_o.z * r / life, s0: 0.03, s1: 0.02, life, col, a: 5, spin: 0.05 });
  }
}
/** Cluster of glacial shards. */
export function crystals(fx: Fx, g: Vec3, r: number, n: number, h: number, life = 3, col?: Col) {
  const cnt = Math.max(3, Math.round(n * Math.max(0.5, Math.min(1, fx.mul))));
  for (let i = 0; i < cnt; i++) {
    const a = rnd(0, 6.283), d = r * Math.pow(Math.random(), 0.8);
    const hh = h * rnd(0.35, 1.25) * (1.25 - (d / r) * 0.7);
    const tilt = 0.15 + (d / r) * 0.9;
    fx.spike('crystal', V(g.x + Math.cos(a) * d, g.y - hh * 0.12, g.z + Math.sin(a) * d), hh, hh * rnd(0.2, 0.36), { dir: V(Math.cos(a) * tilt + rnd(-0.2, 0.2), 1, Math.sin(a) * tilt + rnd(-0.2, 0.2)), life: life * rnd(0.85, 1.15), delay: (d / r) * 0.3, col, grow: 0.12 + hh * 0.03 });
  }
}
export function shatter(fx: Fx, p: Vec3, n = 12, speed = 8, size = 0.25, floor = p.y - 1) {
  fx.debris('chunk', p, n, speed, size, { floor, life: 2.2 });
  fx.burst(P.shard, p, n * 2, speed * 1.4, { s0: 0.035, s1: 0.02, life: 0.8, col: WHITE, a: 1.4, g: 12, drag: 0.8 });
  fx.burst(P.wisp, p, Math.max(2, n * 0.25), speed * 0.4, { s0: size * 3, s1: size * 7, life: 1.2, col: VAPOR, a: 0.5, drag: 2.5 });
  fx.sound('ice.shatter', p, 0.7, rnd(0.9, 1.2));
}
export function arcs(fx: Fx, p: Vec3, r: number, n = 4, col: Col = PAL.elec.a, w = 0.12) {
  for (let i = 0; i < n; i++) fx.bolt(p, randDir().multiplyScalar(r * rnd(0.5, 1)).add(p), col, { w, life: rnd(0.1, 0.25), jag: 0.2, branches: 1 });
}
export function skyBolt(fx: Fx, g: Vec3, w = 1, col: Col = PAL.elec.a, h = 70) {
  const top = V(g.x + rnd(-8, 8), g.y + h, g.z + rnd(-8, 8));
  fx.bolt(top, g, col, { w: w * 1.6, life: 0.45, jag: 0.12, branches: 6 });
  fx.bolt(top, g, col, { w: w * 0.7, life: 0.3, jag: 0.1, branches: 2 });
  fx.beam(top, g, col, w * 4, 0.35, R.soft, 0.5);
}

/** Small hit burst for an element. */
export function hitFx(fx: Fx, p: Vec3, el: El, s = 1, dir?: Vec3) {
  const pl = PAL[el];
  switch (el) {
    case 'fire':
      flash(fx, p, pl.a, 1.2 * s, 0.2, 2);
      fireball(fx, p, 2 + s * 1.5, 0.55 * s, 3 * s, 0.6, dir);
      flames(fx, p, 3 * s, 0.5 * s, 3, 0.5); fireSparks(fx, p, 10 * s, 9, dir); embers(fx, p, 6 * s, 5);
      fx.burst(P.smoke, p, 1.5, 1, { s0: 0.5 * s, s1: 1.4 * s, life: 1.6, col: SOOT, a: 0.5, g: -1.5, delay: 0.2, heat: 0.6 });
      break;
    case 'ice':
      flash(fx, p, pl.a, 0.8 * s, 0.15, 1);
      fx.burst(P.shard, p, 14 * s, 9, { s0: 0.03 * Math.sqrt(s), s1: 0.015, life: 0.6, col: WHITE, a: 1.5, g: 12, dir });
      fx.debris('chunk', p, 3 * s, 5, 0.07 * s, { floor: p.y - 1.2, life: 1.2 });
      fx.burst(P.wisp, p, 3, 2 * s, { s0: 0.5 * s, s1: 1.5 * s, life: 1.2, col: VAPOR, a: 0.7, drag: 2.5 });
      break;
    case 'elec':
      flash(fx, p, pl.a, 1.2 * s, 0.18, 2.5); arcs(fx, p, 1.6 * s, 3); sparks(fx, p, pl.b, 10 * s, 12, dir); break;
    default:
      fx.burst(P.smoke, p, 3, 2.5 * s, { s0: 0.4 * s, s1: 1.2 * s, life: 1, col: el === 'earth' ? DUST : VAPOR, a: 0.4, drag: 2.5 });
      if (el === 'force') { flash(fx, p, pl.a, s, 0.2); lens(fx, p, 1.5 * s, 0.3); }
  }
}

/** Layered explosion. `g` is the ground point below (or null mid-air). m = mastery 0..1. */
export function explosion(fx: Fx, p: Vec3, el: El, r: number, g: Vec3 | null, m = 0.5) {
  const pl = PAL[el];
  const k = 0.7 + m * 0.6, floor = g ? g.y : p.y - 3;
  if (el !== 'ice') fx.light(up(p, 1.5 + r * 0.4), pl.hex, 2 + r * 0.15, r * 4 + 8, el === 'fire' ? 0.5 + r * 0.08 : 0.4);
  if (r > 2.5) lens(fx, p, r * 1.8, 0.45 + r * 0.015, Math.min(1.5, 0.5 + r * 0.08));
  switch (el) {
    case 'fire': {
      flash(fx, p, pl.a, r * 1.2, 0.25, 0.8);
      const c = g ? up(g, r * 0.6) : p;
      const nb = r < 4 ? 1 : Math.min(4, 2 + Math.floor(r / 6));
      // Keep blasts that go off around the hero from swallowing the view.
      const cam = fx.ctx.camera?.position, close = cam ? Math.min(1, Math.max(0.45, cam.distanceTo(c) / (r * 3))) : 1;
      for (let i = 0; i < nb; i++) {
        const main = i === 0, a = (i / nb) * 6.283 + rnd(0, 1), d = main ? 0 : r * rnd(0.3, 0.5), s = r * (main ? 1.7 : rnd(1.0, 1.25));
        fx.emit(P.blast, c.x + Math.cos(a) * d, c.y + (main ? 0 : rnd(-0.1, 0.35) * r), c.z + Math.sin(a) * d, { vx: Math.cos(a) * d * 1.2, vy: r * 0.25 + 1, vz: Math.sin(a) * d * 1.2, drag: 1.2, s0: s * 0.8, s1: s * 1.25, life: (1.8 + r * 0.1) * rnd(0.9, 1.15), col: SOOT, a: close, heat: 1.0, delay: main ? 0 : rnd(0.03, 0.25), floor: g?.y });
      }
      fx.burst(P.puff, c, (3 + r * 0.5) * k, r * 1.8, { s0: r * 0.3, s1: r * 0.6, life: 0.8 + r * 0.03, drag: 3.5, g: -2, spread: r * 0.3, up: g ? 0.2 : 0 });
      fireSparks(fx, c, (16 + r * 4) * k, r * 3 + 8);
      embers(fx, c, (14 + r * 4) * k, r * 2 + 4, EMBER, 2.5);
      fx.burst(P.smoke, up(c, r * 0.6), 2 + r * 0.3, r * 0.4, { s0: r * 0.5, s1: r * 1.0, life: 3 + r * 0.12, col: SOOT, a: 0.5 * close, drag: 1, g: -1.2, up: 0.8, delay: 0.6, spread: r * 0.4, heat: 0.8 });
      haze(fx, up(c, r * 0.5), r * 1.6, 1.8);
      if (g) {
        fx.decal(D.light, g, r * 2.5, 0.8, pl.a, 1);
        fx.decal(D.scorch, g, r * 1.15, 10 + r, WHITE, 1.2);
        if (r > 3.5) shockRing(fx, g, 'fire', Math.min(r * 1.3, 16), 0.6);
      }
      break;
    }
    case 'ice': {
      flash(fx, p, pl.b, r, 0.2, 1);
      shatter(fx, p, Math.min(36, 8 + r * 3) * k, 6 + r * 1.6, 0.06 + r * 0.022, floor);
      fx.at(P.dust, p, { s0: r * 1.1, s1: r * 1.5, life: 1.5, col: VAPOR, a: 0.35 });
      fx.burst(P.wisp, p, 4 + r, r * 2.2, { s0: r * 0.3, s1: r * 0.8, life: 2, col: VAPOR, a: 0.5, drag: 2.8, g: 0.3, spread: r * 0.2 });
      fx.burst(P.ember, p, 20 * k, r * 2.5, { s0: 0.04, s1: 0.02, life: 1.6, col: WHITE, a: 2, drag: 2, g: 1.5, turb: 0.5 });
      if (g) { fx.decal(D.frost, g, r * 1.25, 8 + r * 0.5); crystals(fx, g, r * 0.75, 6 + r * 2.2, 0.7 + r * 0.4, 3 + r * 0.2); if (r > 3) shockRing(fx, g, 'ice', r * 1.3); }
      break;
    }
    case 'elec': {
      flash(fx, p, pl.a, r * 1.6, 0.3, 2.5);
      shell(fx, p, el, r, 0.35, false, 1.5);
      arcs(fx, p, r * 1.3, Math.round(5 + r * k), pl.a, 0.1 + r * 0.03);
      sparks(fx, p, pl.b, (20 + r * 4) * k, 10 + r * 2);
      if (g) {
        fx.decal(D.elec, g, r * 1.3, 1.2, pl.a, 1.5); fx.decal(D.scorch, g, r * 0.8, 6, WHITE, 0.3);
        for (let i = 0; i < 4 + r * 0.5; i++) { const a = rnd(0, 6.28); fx.bolt(up(g, 0.2), V(g.x + Math.cos(a) * r * 1.4, g.y + 0.2, g.z + Math.sin(a) * r * 1.4), pl.a, { w: 0.15 + r * 0.02, life: 0.35, jag: 0.12 }); }
      }
      break;
    }
    default: {
      if (el === 'force') { flash(fx, p, pl.a, r * 1.4, 0.3); shell(fx, p, el, r, 0.5); }
      fx.burst(P.smoke, p, 8 + r * 2, r * 2.5, { s0: r * 0.3, s1: r * 0.8, life: 2.2, col: el === 'earth' ? DUST : VAPOR, a: 0.5, drag: 2.8 });
      if (g) shockRing(fx, g, el, r * 1.3);
    }
  }
  if (g && r > 3.5) {
    if (el !== 'ice') dust(fx, g, r, 4 + r * 0.6, el === 'fire' ? SMOKE : DUST);
    fx.debris('rubble', up(g, 0.3), 6 + r * 1.5, 6 + r, 0.04 + r * 0.012, { floor: g.y, life: 2.5 });
    if (r > 6) fx.decal(D.crack, g, r * 0.8, 10, pl.a, el === 'fire' ? 1 : 0);
  }
  if (r > 3) {
    fx.shake(Math.min(1, r / 18), 0.3 + r * 0.03);
    fx.sfx?.shockwave(p, Math.min(1, r / 15), 0.5 + r * 0.02, r * 2);
  }
  fx.sound(el === 'ice' ? 'ice.shatter' : r > 12 ? 'explosion.large' : r > 5 ? 'explosion.medium' : 'explosion.small', p, Math.min(1, 0.4 + r / 15), r > 12 ? 0.8 : 1);
}

/** Block-levelling blast. */
export function cataclysm(fx: Fx, g: Vec3, el: El, r: number) {
  const pl = PAL[el], c = up(g, r * 0.2);
  explosion(fx, c, el, r * 0.75, g, 1);
  fx.sfx?.flash(el === 'fire' ? 0xffc890 : 0xe0f0ff, 0.35, 0.5); fx.sfx?.chromatic(0.6, 0.8); fx.sfx?.hitStop(0.07); fx.sfx?.shockwave(c, 1, 1.2, r * 3);
  fx.shake(1, 1.6); if (!fx.quiet) fx.ctx.cam?.fovKick(6, 0.8);
  lens(fx, c, r * 2.5, 1.1, 1.6);
  shockRing(fx, g, el === 'fire' ? 'earth' : el, r * 1.5, 1.2, 3);
  for (let i = 0; i < 6; i++) { const a = (i / 6) * 6.283; fx.after(0.08 + i * 0.05, () => { const q = V(g.x + Math.cos(a) * r * 0.55, g.y, g.z + Math.sin(a) * r * 0.55); if (el === 'fire') fx.at(P.blast, up(q, r * 0.25), { vy: 4, vx: Math.cos(a) * 6, vz: Math.sin(a) * 6, drag: 1, s0: r * 0.5, s1: r * 0.8, life: 4.5, col: SOOT, a: 1.3, heat: 1.2, floor: g.y }); }); }
  if (el === 'fire') {
    fx.decal(D.crack, g, r, 14, pl.a, 1.5);
    fx.light(up(g, r * 0.5), pl.hex, 14, r * 5, 3);
    const H = r * 1.5;
    // buoyant stem and rolling cap
    fx.run((dt, t) => {
      if (t > 3) return false;
      const rise = r * 0.3 + easeOut(t / 3) * H;
      for (let i = fx.n(50 * dt); i > 0; i--) {
        const a = rnd(0, 6.28), cr = r * rnd(0.05, 0.2 + t * 0.12), hot = t < 1.4 && Math.random() < 0.3;
        const x = g.x + Math.cos(a) * cr, z = g.z + Math.sin(a) * cr;
        const o = { vx: Math.cos(a) * r * 0.35, vy: rnd(0, 6), vz: Math.sin(a) * r * 0.35, drag: 1.2, s0: r * 0.25, s1: r * 0.5 };
        if (hot) fx.emit(P.puff, x, g.y + rise + rnd(-3, 3), z, { ...o, s0: r * 0.35, s1: r * 0.6, life: 1.8, a: 0.7, heat: 0.85 });
        else fx.emit(P.smoke, x, g.y + rise + rnd(-3, 3), z, { ...o, life: 5, col: SOOT, a: 0.85, heat: 1 - t / 3 });
        fx.emit(hot ? P.streak : P.smoke, g.x + rnd(-0.1, 0.1) * r, g.y + rnd(0, rise), g.z + rnd(-0.1, 0.1) * r, { vy: 14, drag: 1, s0: r * 0.18, s1: r * 0.3, life: hot ? 1.2 : 4, col: hot ? WHITE : SOOT, a: hot ? 0.7 : 0.7, heat: hot ? 1 : 0.7, spin: hot ? 0.06 : 0.3 });
      }
    });
  } else if (el === 'ice') {
    fx.decal(D.frost, g, r * 1.4, 16);
    crystals(fx, g, r, 80, r * 0.4, 8);
    for (let i = 0; i < 9; i++) { const a = rnd(0, 6.28), h = r * rnd(0.5, 1.05); fx.spike('crystal', V(g.x + Math.cos(a) * r * 0.12, g.y - 2, g.z + Math.sin(a) * r * 0.12), h, h * rnd(0.16, 0.24), { dir: V(Math.cos(a) * rnd(0.2, 0.7), 1, Math.sin(a) * rnd(0.2, 0.7)), life: 8, grow: 0.5, delay: i * 0.04 }); }
    mist(fx, up(g, 2), r, 30);
  } else if (el === 'elec') {
    for (let i = 0; i < 10; i++) fx.after(i * 0.08, () => { const a = rnd(0, 6.28), d = rnd(0.2, 1) * r; skyBolt(fx, V(g.x + Math.cos(a) * d, g.y, g.z + Math.sin(a) * d), 0.8); });
  }
  dust(fx, g, r * 1.4, 36);
}

/** Per-frame emission along a moving projectile. */
export function trailFx(fx: Fx, p: Vec3, el: El, s: number, dt: number, vel?: Vec3) {
  const n = fx.n(50 * dt * Math.min(1.6, 0.7 + s * 0.3));
  const bx = vel ? vel.x * 0.15 : 0, by = vel ? vel.y * 0.15 : 0, bz = vel ? vel.z * 0.15 : 0;
  for (let i = 0; i < n; i++) {
    const j = vel ? Math.random() * dt : 0;
    const x = p.x + rnd(-0.15, 0.15) * s - (vel ? vel.x * j : 0), y = p.y + rnd(-0.15, 0.15) * s - (vel ? vel.y * j : 0), z = p.z + rnd(-0.15, 0.15) * s - (vel ? vel.z * j : 0);
    switch (el) {
      case 'fire':
        { const z = s * rnd(0.6, 1.3);
        if (vel && Math.random() < 0.5) fx.emit(P.streak, x, y, z, { vx: -bx * 2 + rnd(-2, 2), vy: -by * 2 + rnd(0, 3), vz: -bz * 2 + rnd(-2, 2), drag: 3, s0: 0.45 * z, s1: 0.7 * z, life: rnd(0.25, 0.5), spin: rnd(0.06, 0.14), a: 0.8 });
        else if (!vel && Math.random() < 0.4) fx.emit(P.flame, x, y + 0.3 * z, z, { vx: rnd(-0.6, 0.6), vy: rnd(1.5, 3.5), vz: rnd(-0.6, 0.6), s0: 0.5 * z, s1: 0.45 * z, life: rnd(0.35, 0.6), a: 0.85 });
        else fx.emit(P.puff, x, y, z, { vx: bx, vy: by + 1, vz: bz, drag: 3, s0: 0.45 * z, s1: 0.7 * z, life: rnd(0.25, 0.55), spin: rnd(-3, 3), a: 0.75 }); }
        if (Math.random() < 0.5) fx.emit(P.spark, x, y, z, { vx: bx + rnd(-3, 3), vy: by + rnd(-2, 4), vz: bz + rnd(-3, 3), s0: 0.02, s1: 0.01, life: 0.6, col: SPARK, a: 7, g: 4, drag: 1 });
        if (Math.random() < 0.25) fx.emit(P.smoke, x, y, z, { vy: 1.2, s0: 0.3 * s, s1: 1.1 * s, life: 1.4, col: SOOT, a: 0.45, delay: 0.08, heat: 0.5 });
        break;
      case 'ice':
        if (Math.random() < 0.6) fx.emit(P.wisp, x, y, z, { vy: -0.4, s0: 0.3 * s, s1: 1 * s, life: 0.9, col: VAPOR, a: 0.5 });
        fx.emit(P.ember, x, y, z, { vx: rnd(-1, 1), vy: rnd(-1.5, 0.5), vz: rnd(-1, 1), s0: 0.035, s1: 0.015, life: 0.7, col: WHITE, a: 2.5 });
        break;
      case 'elec':
        fx.emit(P.crackle, x, y, z, { s0: 0.6 * s, life: 0.15, col: PAL.elec.a, a: 2 });
        break;
      default:
        fx.emit(P.wisp, x, y, z, { s0: 0.35 * s, s1: 0.8 * s, life: 0.5, col: el === 'earth' ? DUST : VAPOR, a: 0.6 });
    }
  }
}

/** Ambient per-frame emission over a ground disc. */
export function groundFx(fx: Fx, g: Vec3, el: El, r: number, dt: number, k = 1) {
  const n = fx.n(Math.min(60, 5 + r * r * 0.6) * dt * k);
  const sc = Math.min(2.4, 0.8 + r * 0.14);
  for (let i = 0; i < n; i++) {
    const a = rnd(0, 6.283), d = Math.sqrt(Math.random()) * r, x = g.x + Math.cos(a) * d, z = g.z + Math.sin(a) * d, y = g.y;
    switch (el) {
      case 'fire': {
        const s = rnd(0.7, 1.5) * sc * (1.15 - (d / r) * 0.5);
        fx.emit(P.flame, x, y + s * 1.0, z, { vy: rnd(0.3, 0.9), s0: s, s1: s * 0.95, life: rnd(0.8, 1.6), heat: rnd(0.9, 1.08) });
        if (Math.random() < 0.5) fx.emit(P.ember, x, y + s, z, { vx: rnd(-0.5, 0.5), vy: rnd(2, 5), vz: rnd(-0.5, 0.5), s0: 0.04, s1: 0.015, life: 2.2, col: EMBER, a: 8, turb: 1.2 });
        if (Math.random() < 0.12) fx.emit(P.smoke, x, y + s * 2.4, z, { vx: 0.8, vy: rnd(2.5, 4), s0: s * 1.2, s1: s * 4, life: 4.5, col: SOOT, a: 0.45, turb: 0.4, heat: 1 });
        if (Math.random() < 0.03) haze(fx, V(x, y + s * 2.5, z), s * 2, 1.5, 0.7);
        break;
      }
      case 'ice':
        if (Math.random() < 0.25) fx.emit(P.glint, x, y + rnd(0.05, 0.4), z, { s0: 0.12, s1: 0.08, life: 0.5, col: WHITE, a: 2 });
        else if (Math.random() < 0.6) fx.emit(P.wisp, x, y + 0.4, z, { vx: rnd(-0.8, 0.8), vz: rnd(-0.8, 0.8), s0: 1.2, s1: 2.8, life: 3, col: VAPOR, a: 0.45, floor: y });
        break;
      case 'elec':
        if (Math.random() < 0.15) { const b = a + rnd(-1, 1); fx.bolt(V(x, y + 0.15, z), V(g.x + Math.cos(b) * r * 0.8, y + 0.15, g.z + Math.sin(b) * r * 0.8), PAL.elec.a, { w: 0.1, life: 0.15, jag: 0.15, branches: 1 }); }
        if (Math.random() < 0.4) fx.emit(P.spark, x, y + 0.1, z, { vx: rnd(-2, 2), vy: rnd(3, 7), vz: rnd(-2, 2), s0: 0.025, life: 0.5, col: PAL.elec.b, a: 5, g: 14 });
        break;
      default:
        if (Math.random() < 0.4) fx.emit(P.smoke, x, y + 0.4, z, { vy: rnd(0.5, 1.5), s0: 0.8, s1: 2, life: 2, col: el === 'earth' ? DUST : VAPOR, a: 0.3, floor: y });
    }
  }
}

export function groundDecal(fx: Fx, g: Vec3, el: El, r: number, life: number) {
  if (el === 'fire') return fx.decal(D.scorch, g, r, life, WHITE, 1.2);
  if (el === 'ice') return fx.decal(D.frost, g, r, life);
  if (el === 'elec') return fx.decal(D.elec, g, r, life, PAL.elec.a, 1.2);
  return fx.decal(D.crack, g, r, life, PAL[el].a, el === 'force' ? 0.6 : 0);
}

/** Core of a projectile or held charge. */
export function orb(fx: Fx, p: Vec3, el: El, r: number, life = Infinity): Shape {
  const pl = PAL[el];
  if (el === 'fire') return fx.shape('orb', 'fire', p, { col: WHITE, i: 1, scale: r, life, disp: 0.5, flow: [0.4, -1.6], a: r > 1.2 ? 0.35 : 0.8 });
  return fx.shape('orb', pl.style, p, { col: pl.a, col2: pl.b, i: 1.5, scale: r, life, disp: 0.1, flow: [0.3, -0.9] });
}
export function stormCloud(fx: Fx, p: Vec3, r: number, life: number, glow: Col, dark = 0.16) {
  const col = new THREE.Color(dark, dark, dark * 1.1);
  const out: Shape[] = [];
  const n = Math.round(6 + 6 * Math.min(1, fx.mul));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283, d = i === 0 ? 0 : r * rnd(0.3, 0.85), s = r * rnd(0.45, 0.7);
    out.push(fx.shape('cloud', 'wind', V(p.x + Math.cos(a) * d, p.y + rnd(-1, 3), p.z + Math.sin(a) * d), { col, col2: glow, life, disp: 0.6, flow: [0.03, 0.02], i: 0,
      tick: (sh) => { const k = easeOut(sh.t / 1.5); sh.mesh.scale.set(s * k * 1.4 + 0.01, s * k * 0.45 + 0.01, s * k * 1.4 + 0.01); sh.u.uA.value = Math.min(1, (life - sh.t) / 1.5); sh.u.uI.value *= 0.88; } }));
  }
  return { flash: (v = 2) => { for (const s of out) if (Math.random() < 0.4) s.u.uI.value = v; }, kill: () => out.forEach((s) => s.kill()) };
}
