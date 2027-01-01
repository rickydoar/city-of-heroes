import * as THREE from 'three';
import { assets, rubbleMesh } from './assets';
import { clamp, easeIn, easeOut, lerp, rand, randDir, ringDir, UP, V, type Fx, type FxMesh, type Live, type Pal } from './fx';
import { geo, type GeoName } from './geometry';
import type { ShaderName } from './shaders';

const col = (c: Pal, power = 2.5) => ({ a: c.a, b: c.b, power });
const DUST = new THREE.Color(0.62, 0.58, 0.53);

export interface Handle { pos: THREE.Vector3; stop(): void; live: Live; r: number }

/** Black hole with lensing, accretion flow and infalling matter. r ≈ radius of the shadow. */
export function blackHole(fx: Fx, at: THREE.Vector3, c: Pal, r: number, dur: number, o: { tilt?: number; inflow?: number; end?: () => void; disk?: boolean } = {}): Handle {
  const pos = at.clone();
  const m = fx.mesh('blackhole', { ...col(c, 3.4), at: pos, param: o.tilt ?? 0.12, scale: 0.01 });
  const inflow = o.inflow ?? r * 7;
  const light = fx.light(pos.clone().add(V(0, -r, 0)), c.a, 10 + r * 6, r * 10, Infinity);
  const h: Handle = { pos, r, stop: () => live.stop(), live: null! };
  const live = fx.anim(dur, (_k, dt, t) => {
    const s = easeOut(t / 0.7) * (1 - easeIn((t - dur + 0.35) / 0.35));
    const R = h.r * Math.max(0.01, s);
    m.pos.copy(pos); m.scale(R * 5); m.alpha = Math.min(1, s * 1.5);
    if (light) light.position.copy(pos).y -= R * 1.5;
    for (let i = 0, n = fx.n(dt * (20 + r * 6)); i < n; i++) {
      const a = rand(0, 6.283), d = inflow * rand(0.3, 0.7);
      const p = pos.clone().add(V(Math.cos(a) * d, rand(-0.18, 0.18) * d, Math.sin(a) * d));
      fx.emit({ p, color: c.glow2, color2: c.hot, size: 0.02 + r * 0.012, size2: 0.015 + r * 0.01, life: rand(0.9, 1.6), shape: 'spark', stretch: 0.03, swirl: pos, swirlSpeed: 2.2, pull: 0.85, alpha: 0.7 });
    }
    if (o.disk !== false) for (let i = 0, n = fx.n(dt * 14); i < n; i++) {
      const a = rand(0, 6.283), d = inflow * rand(0.5, 0.9);
      fx.puff({ p: pos.clone().add(V(Math.cos(a) * d, rand(-0.3, 0.1) * d, Math.sin(a) * d)), color: DUST, size: r * 0.9, size2: r * 0.2, life: rand(1.4, 2.2), swirl: pos, swirlSpeed: 1.6, pull: 1, alpha: 0.25, shape: 'haze' });
    }
  }, () => { m.remove(); light?.release(); o.end?.(); });
  h.live = live;
  return h;
}

/** Knot of warped space (pure refraction) following handle.pos. */
export function lens(fx: Fx, at: THREE.Vector3, c: Pal, r: number, dur = Infinity): Handle {
  const pos = at.clone();
  const w = fx.mesh('warp', { at: pos, param: 1, scale: r * 2 });
  const sh = fx.mesh('shell', { ...col(c, 1.6), at: pos, wobble: 0.25 });
  const h: Handle = { pos, r, stop: () => live.stop(), live: null! };
  const live = fx.anim(dur, (_k, _dt, t) => {
    const s = easeOut(t / 0.3) * (dur === Infinity ? 1 : clamp((dur - t) / 0.3));
    w.pos.copy(pos); w.scale(h.r * 2.4 * s + 0.01); sh.pos.copy(pos); sh.scale(h.r * s + 0.01); sh.obj.rotation.y = t;
  }, () => { w.remove(); sh.remove(); });
  h.live = live;
  return h;
}

/** Turbulent energy orb. */
export function orb(fx: Fx, at: THREE.Vector3, c: Pal, r: number, dur = Infinity, o: { arcs?: number; light?: boolean } = {}): Handle {
  const pos = at.clone();
  const core = fx.mesh('plasma', { ...col(c, 2.6), at: pos, wobble: 0.4, scale: r });
  const shell = fx.mesh('shell', { ...col(c, 1.5), at: pos, wobble: 0.2, scale: r * 1.5 });
  const light = o.light === false ? null : fx.light(pos, c.a, 30 + r * 50, 8 + r * 10, Infinity);
  const seed = rand(0, 9);
  const h: Handle = { pos, r, stop: () => live.stop(), live: null! };
  let arcT = 0;
  const live = fx.anim(dur, (_k, dt, t) => {
    const R = h.r * Math.min(1, t * 6 + 0.2);
    core.pos.copy(pos); core.scale(R); shell.pos.copy(pos); shell.scale(R * 1.6);
    light?.position.copy(pos);
    fx.sprite(pos, R * 2.2, c.glow, 0.7, 'core', seed);
    fx.sprite(pos, R * 4, c.glow, 0.5, 'flare', seed, 1.8);
    arcT -= dt;
    if (o.arcs && arcT <= 0) { arcT = 0.07; for (let i = 0; i < o.arcs; i++) fx.bolt(pos, pos.clone().add(randDir().multiplyScalar(R * rand(1.8, 3.2))), c, R * 0.08, 0.1, 0.25, 0); }
    if (Math.random() < dt * 40 * fx.q.n) fx.emit({ p: pos.clone().add(randDir().multiplyScalar(R)), v: randDir().multiplyScalar(R * 3), color: c.hot, color2: c.glow2, size: 0.03 + R * 0.04, size2: 0, life: 0.6, shape: 'spark' });
  }, () => { core.remove(); shell.remove(); light?.release(); });
  h.live = live;
  return h;
}

/** A single lashing tendril of force from a to b. */
export function lash(fx: Fx, a: THREE.Vector3, b: THREE.Vector3, c: Pal, thick = 0.25, dur = 0.45) {
  const A = a.clone(), B = b.clone(), t = fx.tendril(c, thick, 'construct');
  const bend = V(rand(-1, 1), rand(0.5, 1.5), rand(-1, 1)).multiplyScalar(A.distanceTo(B) * 0.2), seed = rand(0, 9);
  fx.anim(dur, (k, _dt, tt) => { t.grow = Math.max(0.02, k < 0.35 ? easeOut(k / 0.35) : 1 - easeIn((k - 0.35) / 0.65)); t.curve(A, B, bend, tt * 2, 0.3, seed); }, () => t.remove());
}

export function apparition(fx: Fx, g: GeoName, c: Pal, at: THREE.Vector3, scale: number, dur: number, f?: (m: FxMesh, k: number, t: number, dt: number) => void, kind: ShaderName = 'construct') {
  const m = fx.mesh(kind, { ...col(c, 2), geo: g, at, scale });
  const live = fx.anim(dur, (k, dt, t) => {
    const edge = Math.min(t / 0.25, dur === Infinity ? 1 : (dur - t) / 0.3);
    m.param = edge >= 1 ? 0 : clamp(1 - edge) * 0.999 + 0.001;
    f?.(m, k, t, dt);
  }, () => m.remove());
  return { m, live };
}

/** Dome barrier following a getter. */
export function dome(fx: Fx, get: () => THREE.Vector3, c: Pal, r: number, dur: number, kind: ShaderName = 'barrier') {
  const m = fx.mesh(kind, { ...col(c, 2.2), at: get(), scale: 0.01 });
  const h = { hit: 0, m, r, stop: () => live.stop() };
  const live = fx.anim(dur, (_k, dt, t) => {
    h.hit = Math.max(0, h.hit - dt * 3);
    m.pos.copy(get()); m.scale(h.r * Math.max(0.01, 0.3 + 0.7 * easeOut(t / 0.3)));
    m.param = h.hit; m.alpha = Math.min(1, t / 0.2, dur === Infinity ? 1 : (dur - t) / 0.3);
    m.obj.rotation.y = t * 0.3;
  }, () => m.remove());
  return h;
}

/** Orbiting rubble or ice. */
export function satellites(fx: Fx, get: () => THREE.Vector3, n: number, r: number, dur: number, o: { size?: number; speed?: number; kind?: string; tilt?: number } = {}) {
  const size = o.size ?? 0.5;
  const items = Array.from({ length: n }, (_, i) => {
    const obj = rubbleMesh(o.kind ?? (i % 2 ? 'rubble' : 'slab'), 1); fx.root.add(obj);
    return { obj, ph: (i / n) * 6.283 + rand(-0.3, 0.3), y: rand(-0.5, 0.5), s: size * rand(0.6, 1.3), rr: rand(0.85, 1.15) };
  });
  const h = { items, r, on: 1, stop: () => live.stop() };
  let vis = 0;
  const live = fx.anim(dur, (_k, dt, t) => {
    vis = clamp(vis + (h.on ? dt : -dt) * 2.5);
    const ctr = get(), s = easeOut(vis) * (dur === Infinity ? 1 : clamp((dur - t) / 0.3));
    for (const it of items) {
      const a = it.ph + t * (o.speed ?? 2.2), R = h.r * it.rr;
      it.obj.visible = s > 0.01;
      it.obj.position.set(ctr.x + Math.cos(a) * R, ctr.y + it.y * h.r * 0.5 + Math.sin(a) * (o.tilt ?? 0.15) * h.r + Math.sin(t * 2 + it.ph) * 0.12 - (1 - s) * 1.2, ctr.z + Math.sin(a) * R);
      it.obj.scale.setScalar(it.s * s + 0.001);
      it.obj.rotation.x += dt * 1.3; it.obj.rotation.y += dt * 1.7;
    }
  }, () => items.forEach((i) => i.obj.removeFromParent()));
  return h;
}

/** Column of whirling dust. */
export function vortex(fx: Fx, at: THREE.Vector3, c: Pal, r: number, h: number, dur: number, down = false) {
  const ms = [0, 1].map((i) => fx.mesh('vortex', { ...col(c, 1.8), at, param: (i ? 1.4 : 1) * (down ? -1 : 1) }));
  const pos = at.clone();
  const hd: Handle = { pos, r, stop: () => live.stop(), live: null! };
  const live = fx.anim(dur, (_k, dt, t) => {
    const s = easeOut(t / 0.6) * clamp((dur - t) / 0.6);
    ms.forEach((m, i) => { m.pos.copy(pos); const rr = hd.r * (1 - i * 0.35) * (0.5 + s * 0.5); m.scale(rr, h, rr); m.alpha = s; if (down) { m.obj.rotation.x = Math.PI; m.pos.y += h; } });
    for (let i = 0, n = fx.n(dt * 22); i < n; i++) {
      const a = rand(0, 6.28), d = hd.r * rand(0.4, 1.1);
      fx.puff({ p: V(pos.x + Math.cos(a) * d, pos.y + rand(0.3, h * 0.4), pos.z + Math.sin(a) * d), v: V(0, h * rand(0.2, 0.5), 0), color: DUST, size: r * 0.25 + 0.4, size2: r * 0.5 + 0.8, life: rand(1.2, 2), swirl: pos, swirlSpeed: 2.5, alpha: 0.22 * s, shape: i % 2 ? 'haze' : 'smoke' });
    }
    for (let i = 0, n = fx.n(dt * 40); i < n; i++) {
      const a = rand(0, 6.28), d = hd.r * rand(0.3, 1);
      fx.emit({ p: V(pos.x + Math.cos(a) * d, pos.y + (down ? h : rand(0, 1)), pos.z + Math.sin(a) * d), v: V(0, (down ? -1 : 1) * h * 0.8, 0), color: c.glow, color2: c.glow2, size: 0.025 + r * 0.004, size2: 0.01, life: 1.1, swirl: pos, swirlSpeed: 4, shape: 'spark', stretch: 0.05 });
    }
  }, () => ms.forEach((m) => m.remove()));
  hd.live = live;
  return hd;
}

/** Ground-hugging pressure wave. */
export function nova(fx: Fx, at: THREE.Vector3, c: Pal, r: number) {
  const g = at.clone(), ctr = g.clone().add(V(0, 1, 0));
  fx.ring(g, c, r, 0.6); fx.shockwall(g, c, r, 1.5 + r * 0.2, 0.6);
  fx.shellPop(ctr, c, 0.5, r * 0.8, 0.4);
  fx.burst(ctr, c, { n: 40 + r * 3, speed: r * 3.2, size: 0.1, life: 0.5, flat: true, drag: 3 });
  fx.dust(g, r * 0.8, 14 + r);
  fx.debris(g, 6 + r, 6 + r * 0.5, 0.15, { radius: r * 0.4 });
  fx.light(ctr, c.a, 120, r * 3, 0.4);
}

/** Rubble that lifts off the ground, hangs, then drops. */
export function floatRocks(fx: Fx, at: THREE.Vector3, r: number, n: number, h: number, dur: number, size = 0.3) {
  const k = Math.max(1, fx.n(n));
  const items = Array.from({ length: k }, (_, i) => {
    const me = i % 4 === 0 ? rubbleMesh('slab', 1) : new THREE.Mesh(i % 3 ? geo(i % 2 ? 'chunk' : 'chunk2') : assets.pebble, i % 3 ? assets.concrete : assets.pebbleMat);
    me.castShadow = true; fx.root.add(me);
    const a = rand(0, 6.28), d = r * Math.sqrt(Math.random());
    me.position.set(at.x + Math.cos(a) * d, at.y, at.z + Math.sin(a) * d); me.rotation.set(rand(0, 6), rand(0, 6), 0);
    return { me, h: h * rand(0.2, 1.2), s: size * (0.3 + Math.pow(Math.random(), 2) * 1.6), w: randDir().multiplyScalar(1.2), ph: rand(0, 6), dl: rand(0, 0.5) };
  });
  return fx.anim(dur, (_k, dt, t) => {
    for (const it of items) {
      const up = easeOut((t - it.dl) / 1.2), fall = easeIn((t - dur + 0.45) / 0.45);
      it.me.position.y = at.y + (it.h * up + Math.sin(t * 1.5 + it.ph) * 0.12) * (1 - fall);
      it.me.scale.setScalar(it.s * Math.min(1, Math.max(0, t - it.dl) * 5) + 0.001);
      it.me.rotation.x += it.w.x * dt; it.me.rotation.z += it.w.z * dt;
    }
  }, () => items.forEach((i) => i.me.removeFromParent()));
}

/** Tremor: grit hopping on the ground inside a radius, for one frame. */
export function tremor(fx: Fx, at: THREE.Vector3, r: number, dt: number, rate = 30) {
  for (let i = 0, n = fx.n(dt * rate); i < n; i++) {
    const p = at.clone().add(ringDir(rand(0, 6.283)).multiplyScalar(r * Math.sqrt(Math.random())));
    if (i % 6 === 0) fx.puff({ p: p.setY(at.y + 0.8), v: V(rand(-0.5, 0.5), rand(0.8, 1.8), rand(-0.5, 0.5)), color: DUST, size: 0.8, size2: 2 + r * 0.06, life: 1.8, alpha: 0.18, shape: 'haze' });
    else fx.puff({ p, v: V(rand(-1, 1), rand(2, 6), rand(-1, 1)), color: DUST, size: rand(0.03, 0.08), life: 0.6, grav: 18, shape: 'grit' });
  }
}
