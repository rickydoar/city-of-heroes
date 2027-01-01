import * as THREE from 'three';
import { TAU, dir3, kit, rgb, rnd, sat, up, v3, type C, type Kit, type Task, type V3 } from '../../d/synfx/kit';
import { INK, chips, embers, flash, mark, puff, sparks, surge } from '../../d/synfx/fx';
import { BUMP, chunk, solid } from '../../d/synfx/solid';
import type { K as Run } from '../kit';

export const VOIDC = rgb(0x8a40ff), VOIDW = rgb(0xd0b0ff), DUSKC = rgb(0xff7a28), DUSKD = rgb(0xd02060), BLUE = rgb(0x4a8cff, 1.6), CYAN = rgb(0x80c8ff, 1.3);

/** Collects long-lived tasks so they end with the ability or the runtime. */
export function scope(k: Run) {
  const K = kit(k.ctx), list: (Task | null | undefined)[] = [], fns: (() => void)[] = [];
  let done = false;
  const end = () => { if (done) return; done = true; list.forEach((t) => t?.kill()); fns.forEach((f) => f()); };
  k.on(end);
  return { K, add<T extends Task | null | undefined>(t: T): T { list.push(t); return t; }, onEnd: (f: () => void) => { fns.push(f); }, end };
}

/** Shadow detonation: a dark bloom torn open by violet light. */
export function darkBurst(K: Kit, p: V3, r: number, c: C = VOIDC) {
  const g = K.ground(p), grounded = p.y - g.y < r;
  const o = grounded ? up(g, Math.max(p.y - g.y, r * 0.3)) : p.clone();
  flash(K, o, c, r * 1.5, 0.35, 1.4);
  flash(K, o, VOIDW, r * 0.6, 0.15, 3);
  const near = grounded && K.cam.distanceTo(o) < r * 1.2 ? 0.6 : 1; // bursts at the hero's feet stay off the lens
  K.emit({ k: 'blast', p: o, v: v3(0, r * 0.2, 0), s: r * 0.6 * near, s1: r * 1.0 * near, c: INK, g: c, heat: 1.0, life: 2, drag: 1, a: near });
  for (let i = 0; i < 5; i++) { const d = dir3(); if (grounded) d.y = Math.abs(d.y) * 0.6; K.emit({ k: 'blast', p: o.clone().addScaledVector(d, r * 0.3), v: d.multiplyScalar(r * 1.6), s: r * 0.35 * near, s1: r * 0.7 * near, c: INK, g: c, heat: 0.85, a: near, life: rnd(1.4, 2.2), drag: 2.5, delay: rnd(0, 0.15) }); }
  for (let i = K.n(30); i > 0; i--) { const d = dir3(); if (grounded) d.y = Math.abs(d.y) * 0.7; K.emit({ k: 'wisp', p: o, v: d.normalize().multiplyScalar(r * rnd(3, 6)), s: r * 0.1, s1: r * 0.25, c: INK, g: c, heat: 0.6, a: 0.9, life: rnd(0.6, 1), drag: 4.5, stretch: 0.05 }); }
  sparks(K, o, c, 60, r * 3, { up: grounded ? 1 : 0, s: 0.04, grav: 4 });
  embers(K, o, c, 50, r * 1.5, r * 0.5, 2.2);
  if (grounded) {
    surge(K, g, r * 1.4, 26, { c: INK, g: c, heat: 0.25, a: 0.7, life: 2.2 });
    mark(K, 'ink', g, r * 1.3, { c, dur: 7, grow: 0.3, cool: 4 });
    mark(K, 'shock', g, r * 2.3, { c, dur: 0.6, heat: 1.1 });
    chips(K, g, 30, r * 1.5, INK, c, 0.12);
  }
  K.light(up(o, 2), c, 4, r * 3, 0.8);
}
export const inkPuff = (K: Kit, p: V3, n: number, s: number, sp: number, c: C = VOIDC, life = 1.4) => puff(K, p, n, s, sp, { c: INK, g: c, heat: 0.3, a: 0.85, life, r: s * 0.5 });

// ---------- instanced shards ----------
export interface Bit { p: V3; v: V3; q: THREE.Quaternion; w: V3; s: V3; d: number; a: number; b: number; c: number }
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _e = new THREE.Euler(), _s = v3();
export const bit = (p: V3, s: number | V3): Bit => ({ p: p.clone(), v: v3(), q: new THREE.Quaternion().setFromEuler(_e.set(rnd(0, 6), rnd(0, 6), rnd(0, 6))), w: dir3().multiplyScalar(3), s: typeof s === 'number' ? v3(s, s, s) : s, d: 0, a: rnd(0, TAU), b: Math.random(), c: Math.random() });
export const tumble = (b: Bit, dt: number, k = 1) => b.q.multiply(_q.setFromEuler(_e.set(b.w.x * dt * k, b.w.y * dt * k, b.w.z * dt * k)));

/** Instanced set driven per frame; `fn` returns the scale multiplier for each bit. */
export function swarm(K: Kit, geo: THREE.BufferGeometry, mat: THREE.Material, bits: Bit[], dur: number, fn: (b: Bit, t: number, dt: number, i: number) => number, shadow = true) {
  const mesh = new THREE.InstancedMesh(geo, mat, Math.max(1, bits.length));
  mesh.count = bits.length; mesh.frustumCulled = false; mesh.castShadow = shadow && K.q >= 0.6; mesh.receiveShadow = true;
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  const put = (t: number, dt: number) => { bits.forEach((b, i) => { const k = Math.max(1e-4, fn(b, t, dt, i)); mesh.setMatrixAt(i, _m.compose(b.p, b.q, _s.copy(b.s).multiplyScalar(k))); }); mesh.instanceMatrix.needsUpdate = true; };
  put(0, 0);
  return K.add(mesh, dur, (_u, dt, t) => put(t, dt), () => mesh.dispose());
}
let rockGeo: THREE.BufferGeometry | null = null, rockMat: THREE.Material | null = null;
export function rubble(K: Kit) {
  rockGeo ??= chunk(7, 2);
  rockMat ??= solid(K, 'rubble', `alb = vec3(0.1, 0.095, 0.09) * clamp(dot(sTri(tRock, P * 0.7, bw), vec3(0.33)) * 9., 0.4, 2.); ${BUMP('0.7')}`).m;
  return { geo: rockGeo, mat: rockMat };
}
/** Ballistic rubble burst. */
export function rubbleBurst(K: Kit, p: V3, n: number, speed: number, s = 0.25) {
  const g = K.ground(p), { geo, mat } = rubble(K);
  const bits = Array.from({ length: K.n(n) }, () => { const b = bit(up(p, 0.3), s * (0.3 + Math.random() ** 2 * 1.5)); const d = dir3(); d.y = Math.abs(d.y) + 0.4; b.v.copy(d.normalize().multiplyScalar(speed * rnd(0.4, 1.1))); return b; });
  swarm(K, geo, mat, bits, 2.5, (b, t, dt) => {
    b.v.y -= 20 * dt; b.p.addScaledVector(b.v, dt);
    if (b.p.y < g.y + 0.1) { b.p.y = g.y + 0.1; b.v.y *= -0.3; b.v.x *= 0.6; b.v.z *= 0.6; b.w.multiplyScalar(0.6); }
    tumble(b, dt, 2); return sat((2.5 - t) / 0.5) * sat((b.p.distanceTo(K.cam) - 3) / 5);
  }, false);
}

/** Spiral arms of smoke or light drawn around a centre. */
export function spiral(K: Kit, c: V3, pts: V3[], r0: number, r1: number, a0: number, turns: number, y0: number, y1: number, tilt?: THREE.Quaternion) {
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const f = i / (n - 1), a = a0 + f * turns * TAU, r = r0 + (r1 - r0) * f;
    pts[i].set(Math.cos(a) * r, y0 + (y1 - y0) * f, Math.sin(a) * r);
    if (tilt) pts[i].applyQuaternion(tilt);
    pts[i].add(c);
  }
  return pts;
}
export const arr = (n: number) => Array.from({ length: n }, () => v3());
