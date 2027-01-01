import * as THREE from 'three';
import type { Entity } from '@/contracts';
import { BILL_VS, TAU, dir3, frag, in3, out3, rgb, ring, rnd, sstep, up, v3, type Def, type V3 } from '../../d/synfx/kit';
import { CLEAN, INK, beam, bed, calm, bolt, chips, ejecta, embers, explode, flash, mark, puff, sparks, surge } from '../../d/synfx/fx';
import { center, type K as Run } from '../kit';
import * as F from '../vfx/fx';
import { DUSKC, DUSKD, VOIDC, VOIDW, arr, bit, darkBurst, inkPuff, rubble, rubbleBurst, scope, spiral, swarm, tumble } from './common';

const QUAD = () => new THREE.PlaneGeometry(2, 2);

/** Black hole: event horizon, photon ring, lensed far side and a tilted accretion disc crossing in front. */
const HOLE: Def = {
  geo: QUAD, vs: BILL_VS, order: 13,
  fs: frag(/* glsl */ `
  vec2 p = rot(0.18) * (vUv * 2. - 1.) * 4.; // in horizon radii
  float r = length(p); if (r > 4.) discard;
  float an = atan(p.y, p.x) / TAU;
  float core = smoothstep(1.01, 0.97, r);
  float x = max(r - 1., 0.);
  // accretion disc seen nearly edge on
  vec2 dq = vec2(p.x, p.y * 4.2); float dr = length(dq); float da = atan(dq.y, dq.x) / TAU;
  float lr = log(max(dr, 0.5));
  float f1 = flw(vec2(da * 2. - uTime * 0.5 + lr * 1.2, lr * 2.5)), f2 = nz(vec2(da * 3. - uTime * 0.8 + lr * 2., lr * 5.)).g;
  float f3 = nz(vec2(da - uTime * 0.35 + lr, lr * 9.)).r;
  float band = smoothstep(1.15, 1.4, dr) * (1. - smoothstep(2.2, 3.8, dr + (f3 - 0.5)));
  float dop = 0.55 + 0.6 * sat(0.5 - dq.x / 4.);
  float tex = f1 * 0.5 + f2 * 0.3 + f3 * 0.4;
  float disc = band * smoothstep(0.25, 0.9, tex) * dop;
  float front = step(p.y, 0.);
  disc *= mix(1. - core, 1., front);
  // lensed image of the far disc arcing over and under the shadow
  float l1 = flw(vec2(an * 2. + uTime * 0.4, r * 1.5)), l2 = nz(vec2(an * 4. + uTime * 0.6, r * 3.)).r;
  float lens = exp(-x * (p.y > 0. ? 2.6 : 4.5)) * step(1., r) * (0.35 + l1 * 0.9 + l2 * 0.5) * (0.6 + 0.5 * sat(0.5 - p.x / 3.));
  float photon = exp(-sq((r - 1.03) * 28.)) * 2.2;
  float h = (disc * 1.9 * (1.7 - dr * 0.3) + lens * 1.2) * uP.x;
  // shroud of shadow spiralling in
  float sw = flw(vec2(an * 2. - uTime * 0.2 + r * 0.5, r * 0.6 + uTime * 0.3)), sw2 = nz(vec2(an * 3. + r * 0.7 - uTime * 0.15, r * 0.8 + uTime * 0.4)).g;
  float shroud = smoothstep(0.35, 0.8, sw * 0.6 + sw2 * 0.6) * (1. - smoothstep(1.5, 3.9, r)) * 0.85;
  float occ = max(core, max(shroud, sat(disc * 1.2) * 0.7));
  vec3 em = tintRamp(h, uC1) + mix(uC1, vec3(1.), 0.6) * photon * uP.x + uC1 * exp(-x * 1.5) * 0.12 * (1. - core);
  o = vec4(em + vec3(0.004, 0.003, 0.008) * occ, occ);`),
};

export function voidMaw(k: Run, g: V3, c: V3, r: number, dur: number, caught: Set<Entity>) {
  const S = scope(k), K = S.K, R0 = 3.2;
  calm(K, g, r * 2.5, dur + 6, CLEAN); bed(K, g, r * 0.7, dur + 10, 0.3);
  const tilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.2, rnd(0, 3), 0.15));
  let size = 0.01;
  const scaleAt = (t: number) => Math.max(0.01, out3(t / 0.7) * (t > dur - 0.35 ? 1 - in3((t - dur + 0.35) / 0.35) * 0.9 : 1 + 0.03 * Math.sin(t * 8)));
  S.add(K.mesh(HOLE, { p: c, c: VOIDC, dur, fin: 0.1, fout: 0.05, P: [1, 0, 0, 3], tick: (m, _u, _dt, t) => { size = scaleAt(t); m.scale.setScalar(R0 * 4 * size); m.u.uP.value.x = 1 + sstep(dur - 1, dur, t) * 1.2; } }));
  if (k.fx.canDistort) S.add(k.fx.shell('distort', { p: c, c: F.NONE, dur, fadeIn: 0.1, fadeOut: 0.05, params: [1, 1.6, 0, 0], update: (m) => m.scale.setScalar(R0 * 5 * size) }));
  S.add(mark(K, 'ink', g, r, { c: VOIDC, dur: dur + 0.3, grow: 0.8, cool: dur * 3, spin: 0.8, heat: 1.2 }));
  S.add(mark(K, 'glow', g, r * 1.2, { c: VOIDC, dur, heat: 0.5 }));
  const L = K.light(c, VOIDC, 3, 30, Infinity); S.onEnd(() => L?.release());
  // opening: a lance from the hand and an implosion
  beam(K, k.muzzle(), c, 0.6, INK, 0.5, { k: 'ink', c2: VOIDC });
  flash(K, c, VOIDC, 10, 0.4, 1.5);
  mark(K, 'shock', g, r * 1.3, { c: VOIDC, dur: 0.6 });
  inkPuff(K, c, 14, 2.5, 10);
  // rubble torn from the street and wound inward
  const { geo, mat } = rubble(K);
  const bits = Array.from({ length: K.n(70) }, () => { const b = bit(g, 0.1 + Math.random() ** 3 * 0.7); b.d = rnd(0, 2); return b; });
  const tmp = v3();
  S.add(swarm(K, geo, mat, bits, dur, (b, t, dt) => {
    const f = ((t - b.d) / 2.2); if (f < 0) return 0;
    const u = f % 1, rad = mixr(r * 0.9, R0 * 1.1, u ** 0.8) * (0.7 + b.c * 0.4), a = b.a + u * u * 9 + t;
    tmp.set(Math.cos(a) * rad, (b.b - 0.5) * 2 * (1 - u), Math.sin(a) * rad).applyQuaternion(tilt).add(c);
    const lift = sstep(0, 0.35, u);
    b.p.set(tmp.x, g.y + (tmp.y - g.y) * lift, tmp.z);
    tumble(b, dt, 1 + u * 2);
    return Math.min(1, u * 8) * (1 - sstep(0.85, 1, u));
  }));
  const arms = arr(40), teth = arr(20);
  let pulse = 0.4;
  S.add(K.run(dur, (_u, dt, t) => {
    // inflow arms in the disc plane
    for (let s = 0; s < 6; s++) {
      spiral(K, c, arms, r * 0.75 * size, R0 * 1.1 * size, s * 1.047 + t * 1.8, 0.7, (s % 2 ? 1 : -1) * 3, 0, tilt);
      if (s % 2) K.strip(arms, { k: 'energy', c: VOIDC, w: (f) => 0.15 + f * 0.4, a: (f) => f * 0.7, seed: s / 6, scroll: 2.5, scale: 2 });
      else K.strip(arms, { k: 'ink', c: INK, c2: rgb(0x8a40ff, 0.5), w: (f) => 1.8 * Math.sin(f * Math.PI) + 0.2, a: 0.8, seed: s / 6, scroll: 2, scale: 2 });
    }
    // column of matter drawn up from the street
    for (let s = 0; s < 3; s++) {
      spiral(K, g, arms, 7, 1, s * 2.09 + t * 3, 0.8, 0, c.y - g.y - 1);
      K.strip(arms, { k: 'ink', c: INK, c2: VOIDC, w: (f) => 1.2 * (1 - f * 0.6), a: (f) => Math.sin(f * Math.PI) * 0.8 * size, seed: s / 3, scroll: 2 });
    }
    for (let i = K.n(dt * 40); i > 0; i--) {
      const a = rnd(0, TAU);
      K.emit({ k: 'wisp', p: ring(g, r * rnd(0.5, 0.9), a, 0.8), v: v3(0, 5, 0), s: 1.5, s1: 0.6, c: INK, g: VOIDC, heat: 0.4, a: 0.8, life: 1.1, stretch: 0.05, orbit: { x: c.x, z: c.z, w: 2.5, grow: -r * 0.6 } });
    }
    for (let i = K.n(dt * 60); i > 0; i--) {
      const d = dir3().multiplyScalar(rnd(7, 12));
      K.emit({ k: 'spark', p: c.clone().add(d), v: d.multiplyScalar(-2), s: 0.04, c: VOIDW, life: 0.5, stretch: 0.04 });
    }
    // tendrils binding each captive
    let i = 0;
    for (const e of caught) {
      if (i++ > 8) break;
      const b = center(e);
      for (let j = 0; j < 20; j++) { const f = j / 19, w = Math.sin(f * Math.PI) * 0.8; teth[j].lerpVectors(c, b, f); teth[j].x += Math.sin(f * 9 - t * 8 + i) * w; teth[j].y += Math.cos(f * 7 - t * 7 + i * 2) * w; }
      K.strip(teth, { k: 'ink', c: INK, c2: rgb(0x8a40ff, 0.5), w: (f) => 0.6 * f + 0.1, a: (f) => f, seed: i / 8, scroll: -2 });
    }
    if ((pulse -= dt) <= 0) { pulse = 0.4; F.distort(k.fx, c, 12, 1, 1, 0.4); for (const e of caught) sparks(K, center(e), VOIDW, 8, 8, { grav: 0, life: 0.4 }); }
  }));
  return {
    end(aborted: boolean) {
      S.end(); if (aborted) return;
      darkBurst(K, c, 13);
      for (let i = 0; i < 6; i++) K.emit({ k: 'blast', p: c, v: dir3().multiplyScalar(20), s: 3, s1: 6, c: INK, g: VOIDC, heat: 1.2, life: 1.6, drag: 3 });
      for (let i = 0; i < 10; i++) { const d = dir3(); d.y *= 0.4; bolt(K, c, c.clone().addScaledVector(d.normalize(), rnd(12, 22)), { c: VOIDC, w: 0.9, life: 0.5, branches: 4 }); }
      const pts = arr(64);
      K.run(0.7, (u) => { spiral(K, c, pts, 2 + out3(u) * 20, 2 + out3(u) * 20, 0, 1, 0, 0, tilt); K.strip(pts, { k: 'energy', c: VOIDC, w: 1.5 * (1 - u), a: 1 - u, scale: 3 }); });
      rubbleBurst(K, c, 40, 22, 0.4);
      F.distort(k.fx, c, 26, 0, 1.5, 0.7);
      mark(K, 'crack', g, r, { c: VOIDC, dur: 8, cool: 3 });
    },
  };
}
const mixr = (a: number, b: number, t: number) => a + (b - a) * t;

// ---------- eclipse ----------
/** uP.x: how far the moon has covered the sun (0..1). uP.y: charge. uP.z: diamond ring. */
const ECLIPSE: Def = {
  geo: QUAD, vs: BILL_VS, order: 12,
  fs: frag(/* glsl */ `
  vec2 p = (vUv * 2. - 1.) * 3.6; float r = length(p); if (r > 3.6) discard;
  vec2 dir = p / max(r, 1e-3); float an = atan(p.y, p.x) / TAU;
  vec2 mc = vec2(1.6, 0.9) * (1. - uP.x); float mr = length(p - mc);
  float moon = smoothstep(1.01, 0.99, mr), sun = smoothstep(1.0, 0.98, r);
  float x = max(r - 1., 0.), tot = smoothstep(0.6, 1., uP.x);
  // streamers shaped like a real corona: long at the equator, plumes at the poles
  float eq = abs(dot(dir, normalize(vec2(1., 0.25))));
  float bend = an + (nz(dir * 0.5 + uSeed).r - 0.5) * x * 0.12;
  float s1 = nz(dir * 0.4 + uSeed).r;
  float s2 = flw(vec2(x * 0.25 - uTime * 0.08, bend * 3. + uSeed)), s3 = flw(vec2(x * 0.5 - uTime * 0.15, bend * 7.));
  float len = (0.3 + eq * eq * 1.1) * (0.4 + s1 * 1.3);
  float stream = exp(-x / len * 1.5) * (0.15 + smoothstep(0.3, 0.85, s2 * 0.65 + s3 * 0.5) * 1.5);
  float inner = exp(-x * 10.) * 1.3 + exp(-x * 3.5) * 0.45;
  float fade = 1. - smoothstep(2.4, 3.6, r);
  float cor = (stream * 1.25 + inner) * fade * step(0.98, r) * (0.35 + 0.65 * tot) * (1. + uP.y * 0.6);
  // chromosphere and prominences
  float pr = flw(vec2(an * 5. + uSeed, x * 2. - uTime * 0.15));
  float prom = smoothstep(0.6, 0.85, pr + nz(vec2(an * 8., uSeed)).r * 0.4 - x * 3.) * step(0.98, r);
  float chromo = exp(-sq((r - 1.015) * 35.));
  vec3 em = tintRamp(cor * 1.15, mix(uC1, uC2, sat(x * 0.6) * 0.6));
  em += tintRamp((prom * 1.2 + chromo * 1.1) * tot, uC2);
  // uncovered photosphere
  float gran = nz(p * 1.5 + uTime * 0.05).r;
  em += vec3(4., 2.2, 1.0) * sun * (1. - moon) * (0.8 + gran * 0.4);
  // diamond ring as totality arrives or breaks
  vec2 dp = p + normalize(vec2(1.6, 0.9)) * 1.0;
  float dia = exp(-length(dp) * 5.) * 6. + exp(-abs(dp.y) * 30.) * exp(-abs(dp.x) * 1.2) * 2.;
  em += vec3(1., 0.85, 0.7) * dia * uP.z;
  // faint earthshine and crawling shadow on the moon
  float ms = flw(vec2(an * 2. + mr * 0.5 + uTime * 0.05, mr * 0.8 - uTime * 0.05));
  vec3 mcol = vec3(0.003, 0.003, 0.006) + uC2 * 0.05 * smoothstep(0.5, 0.9, ms) * smoothstep(0.3, 1., mr) + uC1 * smoothstep(0.85, 1., mr) * 0.04;
  // smoke of shadow wheeling outside the corona
  vec2 wq = rot(uTime * 0.15 + r * 0.8) * p;
  float sw = nz(wq * 0.35 + uSeed).g * 0.6 + nz(wq * 0.9 - uTime * 0.05).r * 0.4;
  float veil = (1. - smoothstep(1., 3.5, r)) * (0.3 + 0.5 * smoothstep(0.4, 0.75, sw)) * tot;
  em *= 1. - moon * (1. - sat(uP.z));
  o = vec4(em + mcol * moon, max(moon, max(veil, sun)));`),
};

/** The sun breaking free: an expanding shell of corona. */
const FLARE: Def = {
  geo: QUAD, vs: BILL_VS, order: 13,
  fs: frag(/* glsl */ `
  vec2 p = (vUv * 2. - 1.); float r = length(p); if (r > 1.) discard;
  vec2 dir = p / max(r, 1e-3); float an = atan(p.y, p.x) / TAU;
  float e = 1. - pow(1. - uT, 3.);
  float s1 = nz(dir * 0.6 + uSeed).r, s2 = flw(vec2(r * 0.8 - e, an * 5.)), s3 = flw(vec2(r * 1.5 - e * 1.5, an * 11. + 0.3));
  float rays = smoothstep(0.4, 0.9, s2 * 0.6 + s3 * 0.5) * exp(-r / (0.1 + s1 * s1 * 0.6 * (0.4 + e)));
  float shell = exp(-sq((r - e * 0.8 + (s1 - 0.5) * 0.15) * 14.)) * (0.3 + s2);
  float core = exp(-r * (9. + e * 10.)) * 2.5;
  float h = (rays * 1.5 + shell * 1.3 + core) * (1. - uT) * (1. - smoothstep(0.7, 1., r));
  o = vec4(tintRamp(h * 1.3, mix(uC1, uC2, sat(r * 1.5 - 0.3))), sat(h) * 0.4);`),
};

export function eclipse(k: Run, g: V3, c: V3, r: number, dur: number) {
  const S = scope(k), K = S.K, R0 = 8;
  calm(K, g, r * 2, dur + 6, CLEAN); bed(K, g, r, dur + 10, 0.6);
  S.add(K.dim(g, r, rgb(0x0c0608), dur + 0.1, 1.1, 0.1, 0.6));
  S.add(K.mesh(ECLIPSE, { p: c, s: R0 * 3.6, c: DUSKC, c2: DUSKD, dur: dur + 0.15, fin: 0.3, fout: 0.15, P: [0, 0, 0, 6],
    tick: (m, _u, _dt, t) => {
      const cov = out3(t / 1.1), ch = sstep(dur - 1.2, dur, t);
      m.u.uP.value.set(cov, ch * 0.8, Math.exp(-(((t - 0.95) / 0.18) ** 2)) + ch * ch, 6);
      m.scale.setScalar(R0 * 3.6 * (0.6 + 0.4 * out3(t / 0.8)));
    } }));
  S.add(mark(K, 'ink', g, r, { c: DUSKC, dur: dur + 0.5, grow: 1.5, cool: dur * 2, spin: 0.15, heat: 1.2 }));
  S.add(mark(K, 'glow', g, r * 1.2, { c: DUSKC, dur, heat: 0.8 }));
  const L = K.light(up(g, 10), DUSKC, 2, 45, Infinity); S.onEnd(() => L?.release());
  const right = v3(), upv = v3(), toC = v3(), loop = arr(24);
  const frame = () => { toC.subVectors(K.cam, c).normalize(); right.crossVectors(v3(0, 1, 0), toC).normalize(); upv.crossVectors(toC, right); };
  const rim = (a: number, s = 1, o = v3()) => o.copy(c).addScaledVector(right, Math.cos(a) * R0 * s).addScaledVector(upv, Math.sin(a) * R0 * s);
  frame();
  const proms = Array.from({ length: 5 }, (_, i) => ({ a: i * 1.26 + rnd(0, 0.8), w: rnd(0.2, 0.45), h: rnd(0.3, 0.6), ph: rnd(0, 6) }));
  S.add(K.run(dur, (_u, dt, t) => {
    frame();
    const on = sstep(0.7, 1.4, t);
    for (const [i, pm] of proms.entries()) { // magnetic loops of plasma
      const h = pm.h * (0.7 + 0.3 * Math.sin(t * 1.5 + pm.ph)) * on;
      for (let j = 0; j < 24; j++) { const f = j / 23; rim(pm.a + (f - 0.5) * pm.w, 0.98 + Math.sin(f * Math.PI) * h, loop[j]); }
      K.strip(loop, { k: 'fire', c: DUSKD, w: (f) => 0.8 + Math.sin(f * Math.PI) * 0.8, a: on, seed: i / 5, scroll: 1, scale: 2 });
    }
    // shadow rising off the street toward the sun, embers of light falling
    for (let i = K.n(dt * 30); i > 0; i--) K.emit({ k: 'wisp', p: ring(g, r * Math.sqrt(Math.random()), rnd(0, TAU), 0.5), v: v3(0, rnd(1.5, 4), 0), s: 1.5, s1: 3.5, c: INK, g: DUSKC, heat: 0.12, a: 0.6, life: rnd(1.5, 2.5) });
    for (let i = K.n(dt * 40); i > 0; i--) K.emit({ k: 'ember', p: ring(g, r * Math.random(), rnd(0, TAU), rnd(2, 20)), v: v3(0, -rnd(1, 3), 0), s: rnd(0.1, 0.22), c: DUSKC, life: 2, turb: 1 });
    if (t > dur - 1) for (let i = K.n(dt * 80); i > 0; i--) { const a = rnd(0, TAU), p = rim(a, 2.5); K.emit({ k: 'spark', p, v: c.clone().sub(p).multiplyScalar(1.5), s: 0.08, c: DUSKC, life: 0.4, stretch: 0.04 }); }
  }));
  return {
    lance(p: V3, i: number) {
      frame();
      const a = rim(rnd(3.5, 5.9), 1.02), dark = i % 2 === 1;
      if (dark) { beam(K, a, p, 2, INK, 0.55, { k: 'ink', c2: DUSKD, strands: 1 }); bolt(K, a, p, { c: DUSKD, w: 1.1, life: 0.4, rough: 0.06, branches: 2 }); }
      else { beam(K, a, p, 2.2, DUSKC, 0.55, { strands: 2 }); bolt(K, a, p, { c: DUSKC, w: 1.8, life: 0.4, rough: 0.01, branches: 0 }); }
      flash(K, a, dark ? DUSKD : DUSKC, 4, 0.25, 1.5);
      K.after(0.05, () => {
        if (dark) { inkPuff(K, p, 6, 2.2, 8, DUSKD); sparks(K, p, DUSKD, 20, 16, { up: 1, s: 0.06 }); flash(K, p, DUSKD, 6, 0.25, 2); }
        else { explode(K, p, 4, { tint: DUSKC, minor: true }); flash(K, p, DUSKC, 6, 0.25, 2); if (i % 4 === 0) K.light(up(p, 3), DUSKC, 3, 20, 0.3); }
        mark(K, 'scorch', p, 3.5, { c: dark ? DUSKD : DUSKC, dur: 5, cool: 2 });
      });
    },
    flare() {
      S.end();
      // the sun breaks free
      K.mesh(FLARE, { p: c, s: R0 * 5, c: DUSKC, c2: DUSKD, dur: 1.3, fin: 0.02, fout: 0.3, P: [0, 0, 0, 8] });
      K.dim(g, r, rgb(0x0c0608), 2, 0.01, 2, 0.5);
      beam(K, c, g, 7, DUSKC, 1.2, { strands: 4 });
      bolt(K, c, g, { c: DUSKC, w: 5, life: 0.8, rough: 0.005, branches: 0 });
      explode(K, g, 16);
      for (let i = 0; i < 10; i++) bolt(K, up(g, 1), ring(g, r * rnd(0.7, 1.2), (i / 10) * TAU, rnd(0, 2)), { c: i % 2 ? DUSKD : DUSKC, w: 1, life: 0.5, branches: 3 });
      for (let i = 0; i < 6; i++) K.after(0.08 + i * 0.05, () => explode(K, ring(g, 10, i * 1.05), 6, { tint: i % 2 ? DUSKD : undefined, minor: true }));
      surge(K, g, r * 1.2, 36, { c: INK, g: DUSKC, heat: 0.6, a: 0.8, life: 3 });
      mark(K, 'shock', g, r * 1.6, { c: DUSKC, dur: 0.8, heat: 1.4 });
      mark(K, 'crack', g, r, { c: DUSKC, dur: 9, cool: 5, heat: 1.3 });
      ejecta(K, up(g, 2), 14, 30, DUSKC, 2, g.y);
      embers(K, up(g, 4), DUSKC, 100, 20, 8, 3);
      chips(K, g, 40, 25); rubbleBurst(K, g, 30, 22, 0.5);
      puff(K, up(g, 6), 10, 6, 8, { c: INK, up: 6, life: 4, delay: 0.5 });
    },
  };
}
