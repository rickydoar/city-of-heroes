import * as THREE from 'three';
import type { Entity } from '@/contracts';
import { HEAD, TAU, dir3, frag, out3, rgb, ring, rnd, sat, sstep, up, v3, type Def, type V3 } from '../../d/synfx/kit';
import { CLEAN, INK, bed, calm, embers, flash, gash, mark, puff, sparks, surge, trail } from '../../d/synfx/fx';
import { seeded, shard, solid } from '../../d/synfx/solid';
import { center, type K as Run } from '../kit';
import * as F from '../vfx/fx';
import { VOIDC, VOIDW, arr, bit, darkBurst, inkPuff, rubbleBurst, scope, swarm, tumble, type Bit } from './common';

// ---------- nightfall ----------
const DIMV = rgb(0x8a40ff, 0.2);
interface Feather { u: number; len: number; ang: number; w: number; layer: number; seed: number }
/** Wing in local space: +x outward, +y up, -z forward. aux packs (across, along). */
function wingGeometry() {
  const R = seeded(21), fs: Feather[] = [];
  for (let i = 0; i < 10; i++) { const f = i / 9; fs.push({ u: 1 - f * 0.42, len: 5.6 - f * 2 + R() * 0.5, ang: 0.1 + f * 1.3, w: 0.55, layer: 0, seed: R() }); } // primaries
  for (let i = 0; i < 13; i++) { const f = i / 12; fs.push({ u: 0.58 - f * 0.54, len: 3.6 - f * 1.5 + R() * 0.4, ang: 1.45 + f * 0.25, w: 0.55, layer: 0, seed: R() }); } // secondaries
  for (let i = 0; i < 18; i++) { const f = i / 17; fs.push({ u: 0.95 - f * 0.92, len: 2.4 - f * 0.9 + R() * 0.2, ang: 0.3 + f * 1.4, w: 0.48, layer: 1, seed: R() }); } // coverts
  for (let i = 0; i < 18; i++) { const f = i / 17; fs.push({ u: 0.92 - f * 0.9, len: 1.3 - f * 0.3, ang: 0.4 + f * 1.3, w: 0.4, layer: 2, seed: R() }); }
  const arm = (u: number) => v3(u * 6, Math.sin(u * 2.6) * 1.6, -Math.sin(u * 3) * 1.2 + u * 0.6);
  const pos: number[] = [], uv: number[] = [], info: number[] = [], idx: number[] = [];
  const N = 6;
  for (const f of fs) {
    const root = arm(f.u); root.y += f.layer * 0.12;
    const d = v3(Math.cos(f.ang), -0.12, Math.sin(f.ang)).normalize(), s = v3(-d.z, 0, d.x).normalize();
    const base = pos.length / 3;
    for (let j = 0; j <= N; j++) {
      const t = j / N, w = f.w * (0.35 + 0.65 * Math.sin(Math.min(1, t * 1.15 + 0.1) * Math.PI) ** 0.6);
      const c = root.clone().addScaledVector(d, f.len * t); c.y -= t * t * 0.5; c.addScaledVector(s, -t * t * 0.4 * (1 - f.u * 0.3));
      for (let i = -1; i <= 1; i++) {
        const p = c.clone().addScaledVector(s, i * w); p.y += i === 0 ? 0.08 : 0;
        pos.push(p.x, p.y, p.z); uv.push(i, t); info.push(f.seed, f.layer, f.u);
      }
      if (j < N) for (let i = 0; i < 2; i++) { const a = base + j * 3 + i; idx.push(a, a + 3, a + 1, a + 1, a + 3, a + 4); }
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aF', new THREE.Float32BufferAttribute(info, 3)); g.setIndex(idx); g.computeVertexNormals();
  return g;
}
/** uP: x flap phase, y amplitude, z fold 0..1, w dissolve. uV.x side. */
const WING: Def = {
  geo: wingGeometry, side: THREE.DoubleSide, order: 12,
  vs: HEAD + /* glsl */ `
attribute vec3 aF; varying vec3 vF;
void main(){
  vUv = uv; vF = aF; vP = position;
  vec3 p = position; float s = clamp(p.x / 10., 0., 1.2);
  // fold back along the body for the dive
  float fold = uP.z * (0.5 + s * 0.4);
  p.xz = rot(fold) * p.xz; p.x *= 1. - uP.z * 0.3;
  // the stroke travels outward so the tips lag
  float a = sin(uP.x - s * 1.3) * uP.y * (0.5 + s * 0.8) + 0.25;
  a += sin(uTime * 14. + aF.x * 40.) * 0.03 * uv.y;
  p.xy = rot(a) * p.xy;
  p.z += uv.y * uv.y * 0.3 * sin(uTime * 9. + aF.x * 20.);
  vec3 n = vec3(rot(a) * vec2(0., 1.), 0.);
  p.x *= uV.x; n.x *= uV.x;
  vec4 w = modelMatrix * vec4(p, 1.); vW = w.xyz; vN = normalize(mat3(modelMatrix) * n);
  gl_Position = projectionMatrix * viewMatrix * w;
}`,
  fs: frag(/* glsl */ `
  float x = abs(vUv.x), t = vUv.y, outer = 1. - vF.y * 0.4;
  float f1 = flw(vec2(t * 0.7 - uTime * 0.5 + vF.x * 7., vUv.x * 0.2 + vF.x * 3.));
  float f2 = nz(vec2(t * 1.2 - uTime * 0.9, vUv.x * 0.4 + vF.x * 9.)).g;
  float barb = 0.5 + 0.5 * sin((t * 60. - x * 10.) + vF.x * 10. + f2 * 3.);
  float shape = (1. - x) * 2.2 * (1. - smoothstep(0.5, 1., t));
  // only the trailing half frays into smoke
  float fray = smoothstep(0.35, 1., t) * outer;
  float body = shape - (1. - (f1 * 0.6 + f2 * 0.4)) * (0.15 + fray * 1.7) - uP.w * 2.;
  float m = smoothstep(0., 0.3, body); if (m < 0.01) discard;
  vec3 Nn = dot(N, V) < 0. ? -N : N;
  Nn = normalize(Nn + vec3(vUv.x * 0.4, 0., (vF.x - 0.5) * 0.5));
  float lam = sat(dot(Nn, uSun) * 0.6 + 0.4), fr = pow(1. - sat(abs(dot(N, V))), 3.);
  float shaft = exp(-x * x * 400.) * (1. - t);
  vec3 sheen = mix(vec3(0.016, 0.013, 0.028), vec3(0.01, 0.016, 0.022), 0.5 + 0.5 * sin(t * 4. + vF.x * 6. + fr * 4.));
  float ao = mix(0.35, 1., smoothstep(0., 0.6, t)) * (0.7 + 0.3 * (1. - x));
  vec3 c = (vec3(0.01, 0.01, 0.013) + sheen * (0.4 + barb * 0.4)) * (uAmb + uSunCol * lam) * ao * (0.8 + vF.y * 0.2);
  c += uSunCol * pow(sat(dot(reflect(-V, Nn), uSun)), 10.) * 0.08 * (0.5 + barb) + uAmb * (1. - x) * t * 0.015;
  c += uAmb * shaft * 0.05;
  float rim = (1. - smoothstep(0., 0.4, body)) * fray;
  c += uC1 * (rim * 0.3 + fr * 0.03 + smoothstep(0.65, 0.9, f1) * fray * 0.15);
  o = vec4(c * m, m * 0.98);`, 'varying vec3 vF;'),
};

export function nightfall(k: Run, dir: V3, T: number) {
  const S = scope(k), K = S.K, yaw = Math.atan2(-dir.x, -dir.z), side = v3(-dir.z, 0, dir.x);
  const A = k.pos.clone();
  inkPuff(K, k.chest(), 16, 1.5, 8);
  surge(K, A, 9, 20, { c: INK, g: VOIDC, heat: 0.3, a: 0.7 });
  mark(K, 'ink', A, 7, { c: VOIDC, dur: 5, cool: 3 });
  let phase = 0;
  for (const s of [-1, 1]) {
    const h = S.add(K.mesh(WING, { p: k.chest(), c: VOIDC, dur: T + 0.5, fin: 0.05, fout: 0.01, tick: (m, _u, dt, t) => {
      if (s > 0) phase += dt * (t < 0.9 ? 9 : 6);
      const open = out3(t / 0.45), dive = sstep(T * 0.72, T * 0.85, t), land = sat((t - T) / 0.5);
      m.position.copy(k.chest()).addScaledVector(side, s * 0.25); m.position.y += 0.3;
      m.rotation.set(-0.3 * dive + 0.6, yaw, 0, 'YXZ');
      m.scale.setScalar(0.15 + 0.6 * open + land * 0.3);
      m.u.uP.value.set(phase, (t < 0.9 ? 0.5 : 0.35) * (1 - dive), dive * 0.7 * (1 - out3(land * 3)), land);
    } }));
    h.m.u.uV.value.x = s;
  }
  const tips = [-1, 1].map((s) => ({ s, tr: trail(K, { k: 'ink', c: INK, c2: DIMV, w: 0.8, a: 0.7, scroll: 2 }, 0.6) }));
  const body = trail(K, { k: 'ink', c: INK, c2: DIMV, w: 1.2, a: 0.6, scroll: 2, scale: 2 }, 0.6);
  S.onEnd(() => { tips.forEach((t) => t.tr.stop()); body.stop(); });
  const shadeM = S.add(mark(K, 'shade', A, 16, { c: rgb(0x05040a), dur: T + 0.3, heat: 0.6, depth: 14 }));
  K.dim(A, 40, rgb(0x08060e), T + 1.6, 0.6, 1.2, 0.4);
  const curtain = arr(12);
  S.add(K.run(T, (_u, dt, t) => {
    const c = k.chest(), g = K.ground(c);
    shadeM?.m.position.copy(g);
    body.push(c);
    for (const tp of tips) {
      const p = c.clone().addScaledVector(side, tp.s * 6.5).addScaledVector(dir, -1.5); p.y += 1.5 + Math.sin(phase - 1.2) * 2.2;
      tp.tr.push(p);
      for (let i = K.n(dt * 24); i > 0; i--) K.emit({ k: 'wisp', p: c.clone().lerp(p, rnd(0.3, 1)).addScaledVector(dir, -2), v: v3(rnd(-1, 1), -rnd(4, 9), rnd(-1, 1)), s: 0.8, s1: 2.4, c: INK, g: VOIDC, heat: 0.15, a: 0.6, life: rnd(0.7, 1.2) });
    }
    for (let i = K.n(dt * 16); i > 0; i--) K.emit({ k: 'chip', p: c.clone().addScaledVector(side, rnd(-5, 5)), v: v3(rnd(-2, 2), -rnd(4, 8), rnd(-2, 2)), s: rnd(0.08, 0.15), c: INK, g: VOIDC, heat: 0.4, life: 1.3, spin: 5, turb: 1.5 });
    // veil of darkness falling from the wings
    if (t < T * 0.8) for (let i = 0; i < 5; i++) {
      const o = (i - 2) * 2.4;
      for (let j = 0; j < 12; j++) { const f = j / 11; curtain[j].copy(c).addScaledVector(side, o * (1 + f * 0.6)).addScaledVector(dir, 1 - f * 5); curtain[j].y = c.y - 0.5 + (g.y - c.y) * f; curtain[j].x += Math.sin(f * 6 + t * 8 + i) * f; }
      K.strip(curtain, { k: 'ink', c: INK, c2: DIMV, w: (f) => 1.5 + f * 3, a: (f) => Math.sin(f * Math.PI) * 0.5, seed: i / 5, scroll: 3, scale: 3 });
    }
  }));
  return {
    pall(g: V3) {
      mark(K, 'ink', g, 8, { c: VOIDC, dur: 6, grow: 0.5, cool: 4, heat: 0.8 });
      for (let i = K.n(10); i > 0; i--) K.emit({ k: i % 2 ? 'dust' : 'wisp', p: ring(g, rnd(0, 6), rnd(0, TAU), 1), v: v3(rnd(-2, 2), rnd(0.3, 1.2), rnd(-2, 2)), s: 2.2, s1: 4.5, c: INK, g: VOIDC, heat: 0.2, a: 0.7, life: rnd(2.5, 4), drag: 1, spin: 0.2, f0: 0.2, f1: 0.8 });
    },
    land(g: V3, r: number) {
      tips.forEach((t) => t.tr.stop()); body.stop();
      calm(K, g, r * 2.5, 7, CLEAN); bed(K, g, r * 0.7, 12, 0.3);
      darkBurst(K, g, r);
      rubbleBurst(K, g, 30, 20, 0.3);
      mark(K, 'crack', g, r * 1.2, { c: VOIDC, dur: 8, cool: 3 });
      for (let i = 0; i < 12; i++) { // feathers of shadow flung outward along the ground
        const a = (i / 12) * TAU + rnd(0, 0.3), pts = arr(12);
        K.run(0.6, (u) => { for (let j = 0; j < 12; j++) { const f = j / 11, d = r * (0.2 + out3(u) * 1.1) * (0.5 + f * 0.5); pts[j].set(g.x + Math.cos(a) * d, g.y + 0.5 + Math.sin(f * Math.PI) * 2 * (1 - u), g.z + Math.sin(a) * d); } K.strip(pts, { k: 'cut', c: INK, c2: VOIDC, w: (f) => 1.2 * Math.sin(f * Math.PI), a: 1 - u, seed: i / 12 }); });
      }
      F.distort(k.fx, up(g, 2), r * 2, 0, 1.3, 0.6);
    },
  };
}

// ---------- frozen night ----------
const ICE = rgb(0x4a90ff), RIME = rgb(0x8a9aac), GLINT = VOIDW.clone().lerp(ICE, 0.6), FOG = rgb(0x141826);
const ICE_BODY = /* glsl */ `
vec3 i1 = sTri(tIce, P * 1.1 + aux * 7., bw);
vec3 i2 = sTri(tIce, P * 0.5 - sV * 0.15 + aux * 3. + 0.5, bw);
float cr = i1.r * i1.r, deep = i2.r * i2.r;
alb = mix(vec3(0.008, 0.01, 0.022), vec3(0.05, 0.08, 0.14), cr);
float rime = smoothstep(0.75, 1.1, i1.g * 0.6 + i2.g * 0.4 + (1. - smoothstep(0., 0.3, P.y)) * 0.45);
alb = mix(alb, vec3(0.4, 0.46, 0.55), rime * 0.6);
rgh = mix(0.12, 0.6, rime);
bump = (i1 - 0.5) * 0.12;
// cold light trapped inside, flaring before the shatter
float fr = pow(1. - clamp(abs(dot(WN, sV)), 0., 1.), 3.);
float inner = (cr * 1.2 + deep * 1.4 + smoothstep(0.6, 1., i2.b) * 0.3) * (1.1 - smoothstep(0., 1., P.y) * 0.6);
vec3 tintc = mix(vec3(0.25, 0.05, 1.), sC, smoothstep(0., 0.6, P.y));
emi = tintc * inner * inner * (0.7 + sP.x * 3.) + sC * fr * (0.12 + sP.x * 0.5) + tintc * 0.01;
`;
let iceGeos: THREE.BufferGeometry[] | null = null;

export function frozenNight(k: Run, g: V3, r: number) {
  const S = scope(k), K = S.K;
  iceGeos ??= [shard(3, 0.16, 6), shard(8, 0.2, 5), shard(13, 0.13, 6)];
  const { m, u } = solid(K, 'ice', ICE_BODY); u.sC.value.copy(ICE);
  S.onEnd(() => m.dispose());
  mark(K, 'frost', g, r * 1.15, { c: ICE, dur: 7, grow: 1.6, cool: 6, heat: 1 });
  K.dim(g, r, rgb(0x050812), 4.2, 0.6, 1.2, 0.45);
  const sets: Bit[][] = [[], [], []];
  const Y = v3(0, 1, 0);
  const add = (p: V3, h: number, lean: V3, delay: number) => {
    const b = bit(p, v3(h * rnd(0.9, 1.4), h, h * rnd(0.9, 1.4)));
    b.q.setFromUnitVectors(Y, lean.clone().normalize()).multiply(new THREE.Quaternion().setFromAxisAngle(Y, rnd(0, TAU)));
    b.d = delay; b.v.copy(p); sets[(Math.random() * 3) | 0].push(b);
  };
  // radiating ridges of crystal, racing outward with the freeze front
  const ridges = 11;
  for (let i = 0; i < ridges; i++) {
    let a = (i / ridges) * TAU + rnd(-0.2, 0.2);
    for (let d = 3.5; d < r; d += rnd(1.3, 2.4)) {
      a += rnd(-0.06, 0.06);
      const p = K.ground(ring(g, d, a)); if (Math.abs(p.y - g.y) > 3) break;
      const f = d / r, h = (0.6 + f * 3.4) * rnd(0.6, 1.3) * (i % 3 ? 0.7 : 1.5);
      const out = v3(Math.cos(a), 0, Math.sin(a));
      for (let j = 0; j < 3; j++) add(p.clone().add(v3(rnd(-0.6, 0.6), 0, rnd(-0.6, 0.6))), h * (j ? 0.55 : 1), v3(out.x * 0.7 + rnd(-0.4, 0.4), 1, out.z * 0.7 + rnd(-0.4, 0.4)), (d / r) * 0.8 + j * 0.04);
    }
  }
  const SH = 3;
  const drive = (b: Bit, t: number, dt: number) => {
    const age = t - b.d; if (age < 0) return 0;
    if (t < SH) {
      const e = out3(age / 0.18), over = 1 + Math.sin(sat(age / 0.25) * Math.PI) * 0.12;
      const shiver = sstep(SH - 0.5, SH, t) * 0.03;
      b.p.set(b.v.x + rnd(-1, 1) * shiver, b.v.y - (1 - e) * b.s.y * 0.8, b.v.z + rnd(-1, 1) * shiver);
      return (0.3 + 0.7 * e) * over * sat((b.v.distanceTo(K.cam) - 2) / 5);
    }
    if (b.c >= 0) { const o = v3(b.v.x - g.x, 0, b.v.z - g.z).normalize(); b.v.set(o.x * rnd(4, 12) + rnd(-3, 3), rnd(5, 14), o.z * rnd(4, 12) + rnd(-3, 3)); b.c = -1; }
    b.v.y -= 22 * dt; b.p.addScaledVector(b.v, dt); tumble(b, dt, 3);
    if (b.p.y < g.y) { b.p.y = g.y; b.v.multiplyScalar(0.4); b.v.y = Math.abs(b.v.y); }
    return 0.45 * (1 - sat((t - SH) / 1.1)) * sat((b.p.distanceTo(K.cam) - 3) / 6);
  };
  sets.forEach((s, i) => S.add(swarm(K, iceGeos![i], m, s, SH + 1.1, drive)));
  // the breath rolls out: dark freezing fog under a skin of rime
  for (let i = K.n(70); i > 0; i--) {
    const a = rnd(0, TAU), sp = r * rnd(1.2, 2.4);
    K.emit({ k: i % 3 ? 'dust' : 'wisp', p: ring(g, 1.5, a, 0.8), v: v3(Math.cos(a) * sp, rnd(0, 1.5), Math.sin(a) * sp), drag: 2.2, s: 1.5, s1: rnd(3.5, 5.5), c: i % 4 ? FOG : RIME, g: ICE, heat: 0.15, a: i % 4 ? 0.75 : 0.3, life: rnd(2.2, 3.4), spin: 0.3, f0: 0.15, f1: 0.85 });
  }
  flash(K, up(g, 1), ICE, 8, 0.4, 1.2);
  const L = K.light(up(g, 3), ICE, 1, 25, Infinity); S.onEnd(() => L?.release());
  S.add(K.run(SH, (_u, dt, t) => {
    u.sP.value.x = sstep(SH - 1, SH, t) ** 2;
    if (L) L.intensity = 0.6 + u.sP.value.x * 2;
    for (let i = K.n(dt * 25); i > 0; i--) K.emit({ k: 'wisp', p: ring(g, r * Math.sqrt(Math.random()), rnd(0, TAU), 0.5), v: v3(rnd(-1, 1), 0.3, rnd(-1, 1)), s: 2, s1: 4, c: i % 3 ? FOG : RIME, a: 0.4, life: 2.2, spin: 0.2 });
    for (let i = K.n(dt * 60); i > 0; i--) K.emit({ k: 'ember', p: ring(g, r * Math.sqrt(Math.random()), rnd(0, TAU), rnd(0.2, 4)), v: v3(0, -0.5, 0), s: rnd(0.04, 0.09), c: GLINT, life: 1.5, turb: 0.6 });
  }));
  let clock = 0; S.add(K.run(SH, (_u, _dt, t) => { clock = t; }));
  return {
    encase(e: Entity) {
      const p = K.ground(e.position), h = Math.max(1.5, e.height), bits: Bit[][] = [[], [], []];
      for (let i = 0; i < 12; i++) {
        const a = (i / 12) * TAU + rnd(0, 0.4), d = e.radius * rnd(0.6, 1.3), hh = h * rnd(0.6, 1.35);
        const b = bit(ring(p, d, a), v3(hh * 1.3, hh, hh * 1.3));
        const inward = i % 2 ? -0.45 : 0.5; // alternate blades cross over the body
        b.q.setFromUnitVectors(Y, v3(Math.cos(a) * inward, 1, Math.sin(a) * inward).normalize());
        b.d = clock + rnd(0, 0.12); b.v.copy(b.p); bits[i % 3].push(b);
      }
      const t0 = clock;
      bits.forEach((s, i) => S.add(swarm(K, iceGeos![i], m, s, SH + 1.1 - t0, (b, t, dt) => drive(b, t + t0, dt))));
      puff(K, up(p, 1), 6, h * 0.5, 4, { c: FOG, g: ICE, heat: 0.4, a: 0.6, life: 1.2 });
      sparks(K, center(e), ICE, 20, 10, { s: 0.03 });
    },
    shatter(e: Entity) {
      const c = center(e);
      flash(K, c, ICE, 5, 0.25, 1.8);
      gash(K, c, Math.max(5, e.height * 2), { c: INK, c2: ICE, dark: true, life: 0.5 });
      for (let i = K.n(40); i > 0; i--) K.emit({ k: 'chip', p: c, v: dir3().multiplyScalar(rnd(6, 18)), s: rnd(0.06, 0.16), c: RIME, g: ICE, heat: 2, life: rnd(0.7, 1.3), grav: 16, spin: 10 });
      sparks(K, c, ICE, 40, 20, { s: 0.035 });
      inkPuff(K, c, 10, 1.6, 8, ICE);
      K.emit({ k: 'blast', p: c, v: v3(0, 1, 0), s: 2.5, s1: 4.5, c: FOG, g: ICE, heat: 1.1, life: 1.4 });
    },
    end() {
      calm(K, g, r * 2, 7, CLEAN); bed(K, g, r * 0.6, 10, 0);
      for (let i = K.n(120); i > 0; i--) { const p = ring(g, rnd(3, r), rnd(0, TAU), 0.8); K.emit({ k: 'chip', p, v: v3(rnd(-6, 6), rnd(4, 12), rnd(-6, 6)), s: rnd(0.06, 0.18), c: RIME, g: ICE, heat: 1.5, life: rnd(0.8, 1.4), grav: 18, spin: 10 }); }
      for (let i = K.n(30); i > 0; i--) K.emit({ k: 'dust', p: ring(g, rnd(3, r), rnd(0, TAU), 1), v: v3(0, rnd(1, 4), 0), s: 1.5, s1: 4, c: i % 3 ? FOG : RIME, g: ICE, heat: 0.4, a: 0.55, life: rnd(1.5, 2.5), drag: 2 });
      mark(K, 'shock', g, r * 1.3, { c: ICE, dur: 0.6, heat: 1.1 });
      embers(K, up(g, 2), ICE, 80, 12, r * 0.5, 2);
      K.light(up(g, 4), ICE, 4, 35, 0.6);
      F.distort(k.fx, up(g, 1), r * 1.3, 0, 1, 0.6);
    },
  };
}
