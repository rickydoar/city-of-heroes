import * as THREE from 'three';
import { assets, rubbleMesh } from './assets';
import { clamp, easeIn, easeOut, lerp, rand, randDir, ringDir, V, type Fx, type Live, type Pal } from './fx';
import { geo } from './geometry';
import type { ShaderName } from './shaders';

const col = (c: Pal, power = 2.5) => ({ a: c.a, b: c.b, power: c.kinetic ? power * 0.2 : power });
const DUST = new THREE.Color(0.5, 0.46, 0.41), GRIT = new THREE.Color(0.16, 0.145, 0.13), VAPOR = new THREE.Color(0.66, 0.62, 0.57);

export interface Handle { pos: THREE.Vector3; stop(): void; live: Live; r: number }

/** Black hole with lensing, accretion flow and infalling matter. r ≈ radius of the shadow. */
export function blackHole(fx: Fx, at: THREE.Vector3, c: Pal, r: number, dur: number, o: { tilt?: number; inflow?: number; end?: () => void } = {}): Handle {
  const pos = at.clone(), tilt = o.tilt ?? 0.12;
  const m = fx.mesh('blackhole', { ...col(c, 2.3), at: pos, param: tilt, scale: 0.01 });
  const lm = fx.grab.enabled ? fx.mesh('bhLens', { at: pos, scale: 0.01 }) : null;
  const flow = [0, 1].map((i) => fx.mesh('inflow', { a: c.a, b: c.b, power: 1.6, at: pos, param: tilt + i * 0.22, scale: 0.01 }));
  const inflow = Math.min(o.inflow ?? r * 7, r * 14);
  const drop = clamp(at.y - fx.floor(at), 0, inflow * 1.2);
  const light = fx.light(pos.clone().add(V(0, -r, 0)), c.a, 10 + r * 6, r * 10, Infinity);
  const h: Handle = { pos, r, stop: () => live.stop(), live: null! };
  // Chunks riding fixed spiral paths into the core.
  const riders = Array.from({ length: Math.max(6, fx.n(14 + r * 6)) }, (_, i) => {
    const obj = i % 5 === 0 ? rubbleMesh('rubble', 1) : new THREE.Mesh(geo(i % 2 ? 'chip' : 'chip2'), [assets.concrete, assets.rubble, assets.brick][i % 3]);
    obj.castShadow = true; fx.root.add(obj);
    return { obj, ph: Math.random(), a: (i % 4) * 1.5708 + rand(-0.5, 0.5), y: rand(-0.5, 0.25), s: (0.05 + r * 0.09) * (0.4 + Math.random() ** 2 * 1.6), T: rand(2.2, 4) };
  });
  const live = fx.anim(dur, (_k, dt, t) => {
    const s = easeOut(t / 0.7) * (1 - easeIn((t - dur + 0.35) / 0.35));
    const R = h.r * Math.max(0.01, s), reach = Math.max(inflow, R * 5);
    m.pos.copy(pos); m.scale(R * 5); m.alpha = Math.min(1, s * 1.5);
    if (lm) { lm.pos.copy(pos); lm.scale(R * 8); lm.alpha = m.alpha; }
    flow.forEach((f, i) => { f.pos.copy(pos); f.scale(Math.min(reach * 1.1, R * 7.5) * (i ? 0.75 : 1) * (0.4 + 0.6 * s)); f.alpha = s * (i ? 0.5 : 0.9); });
    if (light) light.position.copy(pos).y -= R * 1.5;
    for (const it of riders) {
      const q = (it.ph + t / it.T) % 1, e = q * q * 0.6 + q * 0.4;
      const d = lerp(reach, R * 0.8, e), a = it.a - e * 5 - t * 0.3;
      it.obj.position.set(pos.x + Math.cos(a) * d, pos.y + it.y * d * (1 - e), pos.z + Math.sin(a) * d);
      it.obj.scale.setScalar(it.s * s * Math.min(1, q * 6, (1 - q) * 4) + 0.001);
      it.obj.rotation.x += dt * 4; it.obj.rotation.z += dt * 3;
    }
    // Spiral arms of entrained dust and grit.
    const arm = (d: number, spread: number, low = 0) => { const a = Math.floor(rand(0, 4)) * 1.5708 - t * 0.6 + Math.log(d + 1) * 2.2 + rand(-spread, spread); return pos.clone().add(V(Math.cos(a) * d, rand(-0.25, 0.15) * d - low, Math.sin(a) * d)); };
    for (let i = 0, n = fx.n(dt * (140 + r * 40)); i < n; i++) {
      const d = reach * rand(0.4, 1), life = rand(1.2, 2.2);
      fx.puff({ p: arm(d, 0.6, i % 3 ? 0 : drop * 0.7), color: i % 4 ? GRIT : DUST, size: (0.03 + r * 0.016) * rand(0.6, 1.6), life, shape: i % 2 ? 'grit' : 'streak', stretch: i % 2 ? 0 : 0.012, spin: 6, swirl: pos, swirlSpeed: 1.6, pull: 0.95, alpha: 0.9 });
    }
    for (let i = 0, n = fx.n(dt * 30); i < n; i++) {
      const d = Math.max(R * 3.5, reach * rand(0.6, 1.1));
      fx.puff({ p: arm(d, 0.25, i % 2 ? drop * 0.6 : 0), color: DUST, size: (0.5 + r * 0.7) * rand(0.7, 1.3), size2: r * 0.25, life: rand(1.6, 2.6), swirl: pos, swirlSpeed: 1.4, pull: 0.9, alpha: 0.4, shape: i % 3 ? 'smoke' : 'haze' });
    }
    // Streams of dust climbing from the ground into the disk.
    for (let i = 0; i < 6; i++) {
      const base = i * 1.047 - t * 0.9, low = i % 2 ? drop * 0.95 : drop * 0.35;
      const pts = fx.path(32, (q, o) => { const d = lerp(reach, R * 1.4, q), a = base - q * 4.2; o.set(pos.x + Math.cos(a) * d, pos.y - (1 - q) * (1 - q) * low + Math.sin(q * 9 + i) * R * 0.15, pos.z + Math.sin(a) * d); });
      fx.ribbon(pts, (q) => R * (0.6 - q * 0.45), DUST, (q) => Math.sin(q * Math.PI) * 0.6 * s, 'flow', i * 3.7, true);
    }
    for (let i = 0, n = fx.n(dt * (16 + r * 5)); i < n; i++) {
      const a = rand(0, 6.283), d = reach * rand(0.3, 0.7);
      const p = pos.clone().add(V(Math.cos(a) * d, rand(-0.18, 0.18) * d, Math.sin(a) * d));
      fx.emit({ p, color: c.glow2, color2: c.hot, size: 0.015 + r * 0.008, size2: 0.01 + r * 0.007, life: rand(0.9, 1.6), shape: 'spark', stretch: 0.03, swirl: pos, swirlSpeed: 2.2, pull: 0.85, alpha: 0.6 });
    }
  }, () => { m.remove(); lm?.remove(); flow.forEach((f) => f.remove()); riders.forEach((i) => i.obj.removeFromParent()); light?.release(); o.end?.(); });
  h.live = live;
  return h;
}

/** Knot of warped space (pure refraction) following handle.pos. */
export function lens(fx: Fx, at: THREE.Vector3, c: Pal, r: number, dur = Infinity): Handle {
  const pos = at.clone();
  const w = fx.mesh('warp', { ...col(c, 1.5), at: pos, param: 1, scale: r * 2 });
  const h: Handle = { pos, r, stop: () => live.stop(), live: null! };
  const live = fx.anim(dur, (_k, _dt, t) => {
    const s = easeOut(t / 0.3) * (dur === Infinity ? 1 : clamp((dur - t) / 0.3));
    w.pos.copy(pos); w.scale(h.r * 3.2 * s + 0.01);
  }, () => w.remove());
  h.live = live;
  return h;
}

/** Turbulent energy orb. */
export function orb(fx: Fx, at: THREE.Vector3, c: Pal, r: number, dur = Infinity, o: { arcs?: number; light?: boolean; power?: number } = {}): Handle {
  const pos = at.clone();
  const pw = o.power ?? 1;
  const core = fx.mesh('plasma', { ...col(c, 2.6 * pw), at: pos, wobble: 0.4, scale: r });
  const shell = fx.mesh('shell', { ...col(c, 1.5 * pw), at: pos, wobble: 0.2, scale: r * 1.5 });
  const light = o.light === false ? null : fx.light(pos, c.a, 30 + r * 50, 8 + r * 10, Infinity);
  const seed = rand(0, 9);
  const h: Handle = { pos, r, stop: () => live.stop(), live: null! };
  let arcT = 0;
  const live = fx.anim(dur, (_k, dt, t) => {
    const R = h.r * Math.min(1, t * 6 + 0.2);
    const S = Math.min(R, pos.distanceTo(fx.ctx.camera.position) * 0.06 + 0.01);
    core.pos.copy(pos); core.scale(S); shell.pos.copy(pos); shell.scale(S * 1.6);
    light?.position.copy(pos);
    fx.sprite(pos, R * 2.2, c.glow, 0.7 * pw, 'core', seed);
    fx.sprite(pos, R * 3.5, c.glow, 0.4 * pw, 'flare', seed, 1.8);
    arcT -= dt;
    if (o.arcs && arcT <= 0) { arcT = 0.07; for (let i = 0; i < o.arcs; i++) fx.bolt(pos, pos.clone().add(randDir().multiplyScalar(R * rand(1.8, 3.2))), c, R * 0.08, 0.1, 0.25, 0); }
    if (Math.random() < dt * 40 * fx.q.n) fx.emit({ p: pos.clone().add(randDir().multiplyScalar(R)), v: randDir().multiplyScalar(R * 3), color: c.hot, color2: c.glow2, size: 0.03 + R * 0.04, size2: 0, life: 0.6, shape: 'spark' });
  }, () => { core.remove(); shell.remove(); light?.release(); });
  h.live = live;
  return h;
}

/** Swirling compressed air around a held body. */
export function hold(fx: Fx, get: () => THREE.Vector3 | null, r: number, dur = 12, strength = 1) {
  r = Math.min(r, 6);
  const m = fx.mesh('grip', { power: 1.7, scale: 0.01 });
  const c = V(), anchor = (get() ?? c).clone();
  return fx.anim(dur, (_k, dt, t) => {
    const p = get(); if (!p) return false;
    c.copy(p); anchor.copy(p); const s = easeOut(t / 0.25) * clamp((dur - t) / 0.2);
    m.pos.subVectors(fx.ctx.camera.position, c); const cd = m.pos.length(); m.pos.multiplyScalar(Math.min(r * 1.2, cd * 0.5) / Math.max(cd, 0.01)).add(c); m.scale(r * 2.1 * s + 0.01); m.alpha = s * strength * clamp((cd - r * 1.5) / (r * 3 + 2));
    for (let i = 0; i < 3; i++) {
      const pts = fx.path(20, (q, o) => { const a = -t * 6 + i * 2.1 - q * 3.4, d = r * (1.0 + q * 0.3); o.set(c.x + Math.cos(a) * d, c.y + (q - 0.5) * r * 1.5 * (i % 2 ? 1 : -1), c.z + Math.sin(a) * d); });
      fx.ribbon(pts, (q) => r * (0.25 + q * 0.3), i === 2 ? DUST : VAPOR, (q) => Math.sin(q * Math.PI) * 0.4 * s * strength, 'flow', i * 4.1, true);
    }
    for (let i = 0, n = fx.n(dt * 60 * strength); i < n; i++) {
      const a = rand(0, 6.283), d = r * rand(0.9, 1.5);
      fx.puff({ p: V(c.x + Math.cos(a) * d, c.y + rand(-1, 1) * r, c.z + Math.sin(a) * d), v: V(0, rand(-0.5, 1), 0), color: GRIT, size: rand(0.025, 0.06) * (0.7 + r * 0.4), life: rand(0.5, 1), swirl: anchor, swirlSpeed: 5, shape: 'streak', stretch: 0.04, alpha: 0.95 });
    }
    if (Math.random() < dt * 8 * strength) { const a = rand(0, 6.283); fx.puff({ p: V(c.x + Math.cos(a) * r, c.y + rand(-0.8, 0.8) * r, c.z + Math.sin(a) * r), color: DUST, size: r * 0.5, size2: r * 0.9, life: 0.9, swirl: anchor, swirlSpeed: 4, alpha: 0.22, shape: 'haze' }); }
  }, () => m.remove());
}

/** Stream of disturbed air between two points, drawn for one frame. */
export function airstream(fx: Fx, a: THREE.Vector3, b: THREE.Vector3, w = 0.3, alpha = 1, seed = 0) {
  const t = fx.time, L = a.distanceTo(b);
  for (let i = 0; i < 2; i++) {
    const sd = seed + i * 2.7;
    const pts = fx.path(20, (s, o) => { o.lerpVectors(a, b, s); const e = Math.sin(s * Math.PI); o.y += e * L * 0.08 + Math.sin(s * 7 - t * 9 + sd) * e * w; o.x += Math.cos(s * 6 - t * 8 + sd) * e * w * 1.5; });
    fx.ribbon(pts, (s) => w * (0.6 + s * 1.6), VAPOR, (s) => Math.sin(s * Math.PI) * 0.45 * alpha, 'flow', sd, true);
  }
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
      const p = V(pos.x + Math.cos(a) * d, pos.y + (down ? h : rand(0, 1)), pos.z + Math.sin(a) * d);
      if (c.kinetic) { fx.puff({ p, v: V(0, h * 0.7, 0), color: GRIT, size: rand(0.03, 0.09), life: 1.2, swirl: pos, swirlSpeed: 4, shape: 'grit' }); continue; }
      fx.emit({ p, v: V(0, (down ? -1 : 1) * h * 0.8, 0), color: c.glow, color2: c.glow2, size: 0.025 + r * 0.004, size2: 0.01, life: 1.1, swirl: pos, swirlSpeed: 4, shape: 'spark', stretch: 0.05 });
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
  if (!c.kinetic) fx.light(ctr, c.a, 120, r * 3, 0.4);
}

/** Rubble that lifts off the ground, hangs, then drops. */
export function floatRocks(fx: Fx, at: THREE.Vector3, r: number, n: number, h: number, dur: number, size = 0.3) {
  const k = Math.max(1, fx.n(n));
  const items = Array.from({ length: k }, (_, i) => {
    const me = i % 4 === 0 ? rubbleMesh('slab', 1) : new THREE.Mesh(i % 3 ? geo(i % 2 ? 'chip' : 'chip2') : assets.pebble, i % 3 ? [assets.concrete, assets.rubble, assets.brick][i % 3 === 1 ? 2 : i % 2] : assets.pebbleMat);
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
    else fx.puff({ p, v: V(rand(-1, 1), rand(2, 6), rand(-1, 1)), color: GRIT, size: rand(0.03, 0.08), life: 0.6, grav: 18, shape: 'grit' });
  }
}
