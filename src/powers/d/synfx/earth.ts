import * as THREE from 'three';
import type { K as Run } from '../core';
import type { Fx, Rock } from '../fx';
import { BLACK, TAU, dir3, flatDir, in3, kit, mix, out3, rgb, ring, rnd, sat, sstep, up, v3, type V3 } from './kit';
import { ASH, CLEAN, DUSTC, FIRE, SOOT, bolt, calm, dome, nova, claimGround, chips, ejecta, embers, explode, flash, mark, puff, seg, sparks, surge, trail, volumeDef } from './fx';
import { skyStrike } from './speed';
import { BUMP, cluster, facet, fbm3, geometry, grid, noise3, seeded, solid, spires, type Spire } from './solid';

const SOIL = rgb(0x5a4c40);

// ---------- volcano ----------
const CHANNELS = [0.3, 1.5, 2.5, 3.7, 4.6, 5.6];
const chanAt = (i: number, t: number) => CHANNELS[i] + Math.sin(t * 5 + i * 2) * 0.12 + Math.sin(t * 11 + i) * 0.04;

/** Unit cone (radius 1, height 1). aux = lava channel weight. */
function coneGeometry() {
  const NI = 160, NJ = 56;
  return grid(NI, NJ, (i, j) => {
    const a = (i / NI) * TAU, cx = Math.cos(a), cz = Math.sin(a), s = j / NJ;
    let r: number, y: number, ch = 0;
    const rimN = (noise3(cx * 3 + 4, 1, cz * 3) - 0.5) * 0.16 + (noise3(cx * 9, 3, cz * 9) - 0.5) * 0.06;
    if (s <= 0.8) {
      const t = s / 0.8; // 0 foot .. 1 rim
      r = 1.25 - 0.93 * t; y = -0.12 + 1.12 * t ** 1.7;
      const big = fbm3(cx * 1.3 + 9, t * 1.4, cz * 1.3, 3) - 0.5;
      const ridge = 1 - Math.abs(fbm3(cx * 4 + 5, t * 1.2, cz * 4, 4) * 2 - 1);
      const fine = fbm3(cx * 12, t * 10, cz * 12, 3) - 0.5;
      for (let c = 0; c < CHANNELS.length; c++) {
        let d = Math.abs(a - chanAt(c, t)) % TAU; d = Math.min(d, TAU - d);
        const w = (0.09 + 0.07 * (1 - t)) / Math.max(r, 0.4);
        ch = Math.max(ch, Math.exp(-((d / w) ** 2)) * (c % 2 ? 0.8 : 1));
      }
      const k = 1 + big * 0.4 + (ridge - 0.75) * 0.35 + fine * 0.12 - ch * 0.06;
      r *= k; y += (ridge - 0.75) * 0.12 + fine * 0.05 - ch * 0.04 + rimN * t * t - ch * 0.05 * t;
    } else {
      const t = (s - 0.8) / 0.2; // rim down into the crater
      const big = fbm3(cx * 1.3 + 9, 1.4, cz * 1.3, 3) - 0.5;
      r = Math.max(0.001, 0.32 * (1 + big * 0.4) * (1 - t) ** 0.8); y = 1 + rimN * (1 - t) - 0.28 * Math.sin(t * 1.57);
      ch = 1 + t;
    }
    return [cx * r, y, cz * r, ch];
  }, true);
}
let cone: THREE.BufferGeometry | null = null;

const CONE_BODY = /* glsl */ `
float hgt = P.y / sP.z; float rad = length(P.xz) / sP.w;
vec3 rk = sTri(tRock, P * 0.14, bw), rk2 = sTri(tRock, P * 0.04 + 3., bw);
float l = dot(rk, vec3(0.33)) * 9., l2 = dot(rk2, vec3(0.33)) * 9.;
vec3 n = sTri(tNz, P * 0.05, bw), n2 = sTri(tNz, P * 0.21, bw);
alb = vec3(0.075, 0.068, 0.065) * clamp(l * l2, 0.3, 2.2) * (0.6 + n.r * 0.8);
alb = mix(alb, vec3(0.13, 0.12, 0.115) * l, smoothstep(0.7, 0.95, ON.y) * 0.4 * (1. - hgt)); // ash on ledges
${BUMP('0.14', '1.8')}
float an = atan(P.z, P.x) / 6.2831853;
float flowT = sTime * 0.06;
vec2 fuv = vec2(an * 8., rad * 1.6 - flowT);
float lv = texture2D(tLava, fuv).g * 2.2 + texture2D(tLava, fuv * vec2(2., 2.3) + 0.4).g * 1.2;
float front = 0.3 + sP.x * 1.1 + (n.r - 0.5) * 0.3;
float reach = 1. - smoothstep(front - 0.12, front, rad);
float cw = aux + (n2.r - 0.5) * 0.5 + (n.g - 0.5) * 0.35;
float ch = smoothstep(0.3, 0.6, cw);
float crust = smoothstep(0.55, 0.85, n2.g * 0.6 + n.r * 0.45 + rad * 0.3);
float h = ch * reach * (0.7 + lv * 0.7) * (1. - crust * 0.75) * (0.6 + 0.5 * smoothstep(0.4, 1., cw));
// glowing seams between plates near the summit and around the channels
float seam = smoothstep(0.8, 0.98, n.b * 0.7 + n2.b * 0.42) * max(smoothstep(0.4, 0.95, hgt), smoothstep(0.05, 0.3, aux) * reach);
float crater = step(1.01, aux) * (0.7 + texture2D(tLava, P.xz * 0.15 + sTime * 0.03).g * 2.);
h = max(max(h, seam * (0.6 + lv * 0.5)), crater);
alb *= 1. - ch * reach * 0.7;
emi = sHeat(h * 1.1 * sP.y);
// bounce from the vent and channels onto nearby rock
emi += alb * vec3(1., 0.3, 0.06) * (smoothstep(0.0, 0.4, aux) * reach * 5. + smoothstep(0.6, 1., hgt) * 6.) * sP.y;
`;

/** Eruption column. uP: x base radius, y height, z growth, w dissolve. uV: x flash, y heat, z anvil. */
const PLUME = volumeDef(/* glsl */ `
vec2 field(vec3 p){
  float R = uP.x, H = uP.y, y = p.y + vExt.y, h = y / H;
  vec2 q = p.xz - vec2(h * h * R * 1.2, 0.);
  float r = length(q);
  float prof = R * (0.8 + 1.6 * h + uV.z * smoothstep(0.5, 0.85, h) * 2.4);
  if (r > prof * 1.5 || h > 1.2) return vec2(0.);
  vec3 s = vec3(q.x, y - uTime * 6., q.y) / (R * 7.);
  float a = pn(s + uSeed), b = pn(s * 2.6 + 1.3), c = pn(s * 5.7);
  float nn = a * 0.55 + b * 0.3 + c * 0.15;
  float cap = 1. - smoothstep(uP.z * 0.75, uP.z * 1.05, h + (a - 0.5) * 0.4 + r / prof * 0.15);
  float d = smoothstep(0., 0.25, (1. - r / prof) * 1.0 + (nn - 0.5) * 2.0 - uP.w) * cap * smoothstep(-0.02, 0.06, h);
  float heat = d * sat(1. - h * 3.) * sat(1.3 - r / prof) * smoothstep(0.35, 0.75, b * 0.6 + a * 0.5) * 1.5 * uV.y;
  return vec2(d * 3. / R, heat);
}`, 36, `c += vec3(0.4, 0.4, 1.4) * uV.x * exp(-length(p - vec3(0., vExt.y * 0.3, 0.)) / (uP.x * 2.5)) * 0.25; c += vec3(1., 0.3, 0.06) * exp(-(p.y + vExt.y) / (uP.y * 0.2)) * 0.1 * uV.y;`);

export const claim = (fx: Fx, at: V3, dur: number) => { const K = kit(fx.ctx); calm(K, at, 85, dur + 4, { dust: 0.15, fire: 0.2, debris: 0.4 }); claimGround(K, at, 2, dur, 0.5); };

export function volcano(fx: Fx, at: V3, R: number, H: number, dur: number, onBomb: (from: V3) => void, stormy = false) {
  const K = kit(fx.ctx), g = fx.ground(at);
  cone ??= coneGeometry();
  const geo = cone.clone().scale(R, H, R);
  const { m, u } = solid(K, 'cone', CONE_BODY);
  u.sP.value.set(0, 1, H, R);
  const body = new THREE.Mesh(geo, m); body.castShadow = body.receiveShadow = true;
  const yaw = rnd(0, TAU); body.rotation.y = yaw;
  body.position.set(g.x, g.y - H, g.z);
  const vent = v3(g.x, g.y + H * 0.85, g.z);
  const PH = stormy ? 42 : H * 3.2, PR = R * 0.32, ext = v3(PR * (stormy ? 8 : 4.5), PH * 0.6, PR * (stormy ? 8 : 4.5));
  let flashV = 0;
  const plume = K.volume(PLUME, { p: up(vent, ext.y), s: ext, c: rgb(stormy ? 0x3a3532 : 0x47413d), dur: dur + 3, fin: 0.4, fout: 2, delay: 0.5, P: [PR, PH, 0.05, 0],
    tick: (mm, _u, dt, t) => { flashV = Math.max(0, flashV - dt * 5); mm.u.uP.value.z = 0.05 + 0.95 * out3(t / 3); mm.u.uP.value.w = sat((t - dur) / 2.5) * 0.8; mm.u.uV.value.set(flashV, 1.3 * (1 - sat((t - dur + 0.5) / 1.5)), stormy ? 1 : 0.25); } });

  // the street bursts open
  mark(K, 'lava', g, R * 1.9, { dur: dur + 6, grow: dur * 0.8, cool: dur + 5 });
  mark(K, 'scorch', g, R * 2.3, { dur: dur + 8, grow: 1, cool: dur });
  explode(K, g, R * 0.6);
  surge(K, g, R * 1.6, 24, { c: ASH, g: FIRE, heat: 0.5, life: 2.5, a: 0.5 });
  fx.rocks.debris(g, 50, 26, 0.6, { radius: R * 0.6, glow: 0xff6a20, glowAmt: 2.5, trail: 0.3, up: 1.2 });
  fx.rocks.debris(g, 16, 20, 1.2, { shape: 'roadslab', radius: R * 0.6, up: 1.1 });
  for (let i = 0; i < 16; i++) { // road torn up around the foot
    const a = (i / 16) * TAU + rnd(-0.15, 0.15), d = R * rnd(1.0, 1.2), s = R * rnd(0.14, 0.24);
    fx.rocks.erupt(fx.ground(ring(g, d, a)), { shape: 'roadslab', width: s, height: s, dir: v3(Math.cos(a) * 0.9, 1, Math.sin(a) * 0.9), hold: dur, sink: 1.5, rise: 0.5, delay: rnd(0, 0.3), glow: 0xff6a20, glowAmt: 1.5 });
  }
  const shoulders: Spire[] = []; // basalt shoulders breaking the silhouette
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * TAU + rnd(-0.3, 0.3);
    cluster(shoulders, fx.ground(ring(g, R * rnd(0.8, 1.0), a)), H * rnd(0.3, 0.55), v3(Math.cos(a) * 0.55, 1, Math.sin(a) * 0.55), { hold: dur, rise: 0.9, delay: 0.2, w: 1.2 });
  }
  spires(K, shoulders, { c: new THREE.Color(0.07, 0.065, 0.06), hot: true });
  const L = K.light(up(vent, 6), 0xff6a20, 4, 45, Infinity), L2 = K.light(up(g, 3), 0xff5a18, 2.5, R * 2.5, Infinity);
  const haze = fx.distort('haze', up(vent, H * 0.6), { size: R, life: dur + 1, strength: 0.7 });
  // Bombs deal damage, so they keep the stock clock even if the visuals are dropped.
  let bomb = 0.6, pulse = 0;
  const total = dur + 2.5;
  const stop = fx.during(total, (dt, _f, t) => { if (t < 0.8 || t > dur) return; if ((bomb -= dt) <= 0) { bomb = 0.35; onBomb(vent.clone()); fx.rocks.debris(up(vent, H * 0.1), 5, 26, 0.4, { glow: 0xff6a20, glowAmt: 3, trail: 0.15, spread: 0.5, up: 1.2 }); } });
  const task = K.add(body, total, (_u, dt, t) => {
    const rise = out3(t / 1.2), sink = in3((t - dur - 0.5) / 2);
    const shake = t < 1.3 ? (1.3 - t) * 0.25 : 0;
    body.position.set(g.x + rnd(-1, 1) * shake, g.y - H * (1 - rise) - H * 1.15 * sink, g.z + rnd(-1, 1) * shake);
    u.sP.value.x = 0.25 + 0.75 * sat(t / (dur * 0.5)); u.sP.value.y = (1 - sink) * (0.9 + 0.1 * Math.sin(t * 9));
    if (L) L.intensity = (3.2 + Math.sin(t * 23) * 0.5 + Math.sin(t * 7) * 0.4) * rise * (1 - sink);
    if (L2) L2.intensity = 2.5 * rise * (1 - sink);
    if (t < 1.2) for (let i = fx.n(dt * 30); i > 0; i--) { const a = rnd(0, TAU); puff(K, ring(g, R, a, 1), 1.5, R * 0.2, 6, { c: ASH, g: FIRE, heat: 0.4, up: 3, dir: v3(Math.cos(a), 0.3, Math.sin(a)) }); }
    if (t < 0.8 || t > dur) return;
    const top = up(vent, H * 0.1);
    for (let i = K.n(dt * 32); i > 0; i--) { // lava fountain
      const a = rnd(0, TAU), s = rnd(0, 7);
      K.emit({ k: 'fire', p: ring(top, R * 0.1, a), v: v3(Math.cos(a) * s, rnd(16, 34), Math.sin(a) * s), grav: 16, drag: 0.4, life: rnd(0.8, 1.5), s: R * rnd(0.07, 0.13), s1: R * 0.2, heat: 1.05, stretch: 0.06 });
    }
    for (let i = K.n(dt * 70); i > 0; i--) {
      const a = rnd(0, TAU), s = rnd(2, 14);
      K.emit({ k: 'spark', p: top, v: v3(Math.cos(a) * s, rnd(18, 40), Math.sin(a) * s), grav: 18, drag: 0.2, life: rnd(1.2, 2.6), s: rnd(0.06, 0.12), c: FIRE, stretch: 0.03 });
    }
    for (let i = K.n(dt * (K.engine ? 5 : 16)); i > 0; i--)
      K.emit({ k: 'dust', p: up(top, 4).add(v3(rnd(-2, 2), 0, rnd(-2, 2))), v: v3(rnd(-3, 6), rnd(14, 24), rnd(-3, 3)), drag: 0.5, grav: -2, life: rnd(3, 5), s: R * 0.35, s1: R * rnd(1, 1.5), c: ASH, g: FIRE, heat: 0.4, a: 0.7, spin: rnd(-0.3, 0.3), f0: 0.15, f1: 0.8 });
    for (let i = K.n(dt * 10); i > 0; i--) { // steam and flame off the flows
      const c = (Math.random() * 6) | 0, tt = 1 - Math.random() * u.sP.value.x, a = chanAt(c, tt) - yaw, r = (1.25 - 0.93 * tt) * R;
      const p = ring(g, r, a, (-0.12 + 1.12 * tt ** 1.7) * H + 1);
      K.emit(i % 2 ? { k: 'flame', p, v: v3(0, 2, 0), s: 1.8, heat: 1, life: 0.8 } : { k: 'wisp', p, v: v3(0, 4, 0), s: 1.5, s1: 4, c: ASH, g: FIRE, heat: 0.4, a: 0.45, life: 2.2 });
    }
    if ((pulse -= dt) <= 0) { pulse = rnd(0.7, 1.3); ejecta(K, top, 6, 30, FIRE, 2, g.y); explode(K, up(top, 3), R * 0.28, { minor: true, ground: false }); }
  }, () => { geo.dispose(); m.dispose(); L?.release(); L2?.release(); haze.end(); });
  return {
    vent, end: () => { stop(); task.kill(); if (task.t < dur) plume?.kill(); },
    flash: () => { flashV = 1; },
  };
}

/** Molten bomb. Same flight and damage as the stock thrown rock. */
export function lavaBomb(k: Run, from: V3, to: V3, size: number, dmg: number, o: { speed: number; arc: number; splash?: number; onHit?: (p: V3) => void }) {
  const K = kit(k.ctx), fx = k.fx;
  const r = fx.rocks.add('boulder', from, size); r.glow.set(0xff6a20); r.glowAmt = 5; r.tint = 0.35;
  const d = v3().subVectors(to, from), t = Math.max(0.15, d.length() / o.speed), g = o.arc;
  const vel = d.multiplyScalar(1 / t); vel.y += 0.5 * g * t;
  const tr = trail(K, { k: 'fire', c: BLACK, w: size * 1.3, scroll: 3 }, 0.45);
  const done = k.guard(() => { r.kill(); tr.stop(); });
  k.shoot(from, vel, { life: t + 1, grav: g, radius: size + 0.4, turn: 6,
    tick: (p, v, dt) => {
      r.pos.copy(p); r.quat.x += dt * 5; r.quat.normalize(); tr.push(p);
      for (let i = K.n(dt * 30); i > 0; i--) K.emit({ k: 'fire', p, v: v.clone().multiplyScalar(0.2), s: size * 1.8, s1: size, heat: 1.3, life: 0.3 });
      for (let i = K.n(dt * 40); i > 0; i--) K.emit({ k: 'wisp', p, v: v.clone().multiplyScalar(0.2), drag: 4, s: size * 1.3, s1: size * 2.6, c: ASH, g: FIRE, heat: 0.4, a: 0.3, life: rnd(0.5, 0.9), stretch: 0.1 });
      sparks(K, p, FIRE, dt * 20, 5);
    },
    hit: (e) => k.hit(e, dmg, { kb: 8 + size * 6, up: 3, tags: ['projectile'], from }),
    end: (p) => {
      done(); fx.rocks.debris(p, 12, 10, size * 0.35, { glow: 0xff6a20, glowAmt: 3 });
      if (o.splash) k.aoe(p, o.splash, dmg * 0.6, { kb: 10, up: 6, destr: 10 + size * 15 }); else k.wreck(p, 1.5 + size, 5 + size * 10);
      fx.sound('impact.heavy', p, 0.5, 1.1); o.onHit?.(p);
    } });
}
export function bombHit(fx: Fx, p: V3, r: number) {
  const K = kit(fx.ctx);
  explode(K, p, r * 0.8, { minor: Math.random() < 0.75, life: 0.7 });
  mark(K, 'lava', p, r * 0.8, { dur: 7, cool: 4 });
}

// ---------- pyroclastic storm ----------
export function stormStrike(fx: Fx, v: { vent: V3; flash(): void }, p: V3) {
  const K = kit(fx.ctx), c = rgb(0x8a7cff);
  const cloud = up(v.vent, 28);
  const src = cloud.clone().lerp(up(p, cloud.y - p.y), 0.6);
  v.flash();
  skyStrike(fx, p, 1.8, src, c);
  for (let i = 0; i < 3; i++) bolt(K, cloud.clone().add(v3(rnd(-8, 8), rnd(-14, 5), rnd(-8, 8))), cloud.clone().add(v3(rnd(-35, 35), rnd(-12, 10), rnd(-35, 35))), { c, w: 1.3, life: 0.4, branches: 6 });
  flash(K, src, c, 22, 0.35, 0.8);
}

export function pyroclasticFlow(fx: Fx, c: V3) {
  const K = kit(fx.ctx), g = K.ground(c);
  explode(K, up(g, 8), 18, { ground: true });
  for (let i = 0; i < 6; i++) K.after(i * 0.08, () => explode(K, ring(g, 12, i, 6 + i * 5), 10, { minor: true, ground: false }));
  // avalanche of burning ash racing outward
  for (let w = 0; w < 3; w++) for (let i = K.n(40); i > 0; i--) {
    const a = rnd(0, TAU), sp = rnd(35, 60) * (1 - w * 0.2);
    K.emit({ k: 'dust', p: ring(g, 10, a, 3), v: v3(Math.cos(a) * sp, rnd(2, 8), Math.sin(a) * sp), drag: 1.3, grav: -1.5, s: 5, s1: rnd(11, 16), c: w ? ASH : SOOT, g: FIRE, heat: 0.9 - w * 0.3, a: 0.85, life: rnd(3, 4.5), delay: w * 0.25, spin: 0.4, f0: 0.1, f1: 0.8 });
  }
  for (let i = K.n(30); i > 0; i--) { const a = rnd(0, TAU); K.emit({ k: 'blast', p: ring(g, 10, a, 3), v: v3(Math.cos(a) * 50, 4, Math.sin(a) * 50), drag: 1.5, s: 4, s1: 9, c: SOOT, heat: 1.1, life: rnd(1.4, 2.2) }); }
  mark(K, 'shock', g, 48, { c: FIRE, dur: 1, heat: 1.3 });
  mark(K, 'scorch', g, 40, { dur: 12, grow: 1, cool: 6 });
  ejecta(K, up(g, 10), 16, 40, FIRE, 2.5, g.y);
  fx.distort('wave', up(g, 5), { size: 5, size1: 60, life: 0.9, strength: 1.3 });
  fx.screen?.shockwave(g, 0.6, 0.8, 60);
}

// ---------- tectonic upheaval ----------
export const GRAV = rgb(0x6a3cff), GRAV2 = rgb(0xa890ff);

/** A torn-out island of street: flat road on top, strata down the sides, ragged roots beneath. Top at y=0. */
function plateGeometry(R: number, seed: number) {
  const NI = 72, NJ = 24, o = seed * 3.7, Rn = seeded(seed + 1);
  const nc = 11, corners = Array.from({ length: nc }, () => 0.72 + Rn() * 0.3);
  const edge = (a: number) => {
    const x = (a / TAU) * nc, i = Math.floor(x), f = x - i;
    return R * (mix(corners[i % nc], corners[(i + 1) % nc], f) + (fbm3(Math.cos(a) * 4 + o, 0.5, Math.sin(a) * 4, 3) - 0.5) * 0.12);
  };
  const roots = Array.from({ length: 6 }, (_, i) => ({ a: i * 1.05 + Rn(), d: i ? 0.35 + Rn() * 0.25 : 0, l: i ? 0.25 + Rn() * 0.25 : 0.5 }));
  const side = grid(NI, NJ, (i, j) => {
    const a = (i / NI) * TAU, cx = Math.cos(a), cz = Math.sin(a), t = j / NJ, e = edge(a);
    const wall = Math.min(1, t / 0.25), under = sat((t - 0.25) / 0.75);
    const strata = Math.floor(t * 12), ledge = (noise3(strata * 3.1, o, 1) - 0.5) * 0.1;
    const rough = (fbm3(cx * 3 + o, t * 4, cz * 3, 4) - 0.5) * 0.3 * sstep(0.02, 0.15, t);
    const prof = 1 - wall * 0.12 - under ** 0.9 * 0.88;
    const r = Math.max(0.01, e * prof * (1 + rough + ledge * sstep(0.03, 0.1, t)));
    let y = -R * (0.14 * wall + 0.22 * under ** 0.8);
    for (const rt of roots) {
      const dx = (cx * r) / R - Math.cos(rt.a) * rt.d, dz = (cz * r) / R - Math.sin(rt.a) * rt.d;
      y -= R * rt.l * Math.max(0, 1 - Math.hypot(dx, dz) / 0.38) ** 1.3 * sstep(0, 0.3, under);
    }
    y -= R * (fbm3(cx * 5 + o, t * 5, cz * 5, 3) - 0.4) * 0.12 * under;
    return [cx * r, y, cz * r, 0];
  }, true, true);
  const top = grid(NI, 6, (i, j) => { const a = (i / NI) * TAU, r = Math.max(0.01, edge(a) * (1 - j / 6)); return [Math.cos(a) * r, 0, Math.sin(a) * r, 1]; }, true);
  const P = [...(side.attributes.position.array as Float32Array), ...(top.attributes.position.array as Float32Array)];
  const A = [...(side.attributes.aAux.array as Float32Array), ...(top.attributes.aAux.array as Float32Array)];
  const n0 = side.attributes.position.count;
  const I = [...side.index!.array, ...Array.from(top.index!.array, (x) => x + n0)];
  return facet(geometry(P, I, A), 0.35);
}
const PLATE_BODY = /* glsl */ `
float R = sP.z;
vec3 n = sTri(tNz, P * 0.06, bw), n2 = sTri(tNz, P * 0.25, bw);
if (aux > 0.5) {
  vec2 q = P.xz;
  alb = texture2D(tAsph, q * 0.25).rgb * 1.1;
  float lane = step(abs(q.x), 0.12) + step(abs(abs(q.x) - 3.6), 0.08) * step(0.5, fract(q.y / 6.));
  alb = mix(alb, abs(q.x) < 1. ? vec3(0.5, 0.36, 0.05) : vec3(0.5), clamp(lane, 0., 1.) * 0.7);
  float cr = smoothstep(0.8, 0.92, n.b * 0.75 + n2.b * 0.35);
  alb *= 1. - cr * 0.8; emi = sC * cr * sP.x * 1.5;
} else {
  float d = -P.y + (n.r - 0.5) * 1.2;
  float l = dot(sTri(tRock, P * 0.16, bw), vec3(0.33)) * 9.;
  vec3 dt_ = sTri(tDirt, P * 0.3, bw);
  float band = 0.7 + 0.6 * texture2D(tNz, vec2(d * 0.12, 0.3)).r;
  alb = mix(vec3(0.04) * (0.6 + n2.r), dt_ * 0.7, smoothstep(0.4, 0.6, d));
  alb = mix(alb, vec3(0.12, 0.11, 0.105) * clamp(l, 0.4, 2.) * band, smoothstep(1.4, 2.4, d));
  ${BUMP('0.16', '1.6')}
  float vein = smoothstep(0.78, 0.96, n.b * 0.7 + n2.b * 0.42);
  float under = smoothstep(0.05, 0.6, d / R);
  emi = sC * (vein * (0.4 + under) * 1.3 + alb * under * 0.7) * sP.x;
}`;

export function tectonic(k: Run, c: V3, R: number, H: number, lift: number, height: (t: number) => number) {
  const K = kit(k.ctx), fx = k.fx, g = c.clone();
  const geo = plateGeometry(R, (Math.random() * 50) | 0);
  const { m, u } = solid(K, 'plate', PLATE_BODY, { side: THREE.DoubleSide });
  u.sP.value.set(1, 0, R, 0); u.sC.value.copy(GRAV);
  const root = new THREE.Group(), plate = new THREE.Mesh(geo, m); plate.castShadow = plate.receiveShadow = true; root.add(plate);
  root.position.copy(g); root.rotation.y = yawOf2(flatDir(k.pos, c));
  // satellite fragments of the same plate
  const frags: { mesh: THREE.Mesh; o: V3; spin: V3; lag: number }[] = [];
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * TAU + rnd(0, 0.5), s = rnd(0.12, 0.26), mesh = new THREE.Mesh(geo, m); mesh.scale.setScalar(s); mesh.castShadow = true;
    frags.push({ mesh, o: v3(Math.cos(a) * R * rnd(0.85, 1.15), rnd(-R * 0.5, R * 0.25), Math.sin(a) * R * rnd(0.85, 1.15)), spin: dir3().multiplyScalar(0.5), lag: rnd(0.05, 0.4) });
    root.add(mesh);
  }
  const pebbles: Rock[] = Array.from({ length: fx.n(50) }, (_, i) => {
    const a = rnd(0, TAU), d = R * rnd(0.3, 1.3), y0 = rnd(-1, 0.4), s = rnd(0.1, 0.5), sp = rnd(0.2, 0.6);
    return fx.rocks.add(i % 3 ? 'chunk' : 'plate', g, s, (r, dt) => {
      const y = height(Math.min(r.t, lift + 0.3)), an = a + r.t * sp;
      r.pos.set(g.x + Math.cos(an) * d, g.y + Math.max(0.2, y + y0 * H * 0.8 * out3(r.t / 1.5) + (y0 < 0 ? 0 : 2)), g.z + Math.sin(an) * d);
      r.quat.x += dt; r.quat.z += dt * 0.7; r.quat.normalize();
    }, true);
  });
  // break loose
  fx.quake(g, R, { slabs: 16, dust: 0.3, quiet: true });
  fx.sound('earth.quake', g, 1);
  mark(K, 'crack', g, R * 1.5, { c: GRAV, dur: 10, grow: 0.3, cool: 6, heat: 1.2 });
  mark(K, 'glow', g, R * 1.6, { c: GRAV, dur: lift + 0.4, heat: 0.8 });
  mark(K, 'shock', g, R * 2, { c: GRAV, dur: 0.6 });
  calm(K, g, R * 3.5, lift + 8, { dust: 0.15, fire: 0.1, debris: 0.3, slabs: 0.2 });
  claimGround(K, g, R * 0.7, lift + 1.5, 6);
  const L = K.light(up(g, 4), GRAV, 2, 30, Infinity);
  const lens = fx.distort('lens', up(g, H * 0.4), { size: R, life: lift + 0.3, strength: 0.2 });
  const ringPts = Array.from({ length: 64 }, () => v3());
  const tethers = Array.from({ length: 7 }, (_, i) => ({ a: (i / 7) * TAU + rnd(0, 0.5), d: R * rnd(0.2, 0.6), pts: Array.from({ length: 20 }, () => v3()) }));
  let pulseT = 0.3;
  const task = K.add(root, lift + 0.3, (_u, dt, t) => {
    const y = height(t), slam = sat((t - lift) / 0.3), charge = sstep(lift - 0.8, lift, t);
    root.position.y = g.y + y + 0.6 - (1 - out3(t / 0.5)) * 1.5;
    root.rotation.y += dt * 0.15;
    plate.rotation.set(Math.sin(t * 1.3) * 0.04, 0, Math.cos(t) * 0.04);
    for (const f of frags) {
      const fy = height(Math.max(0, t - f.lag * (1 - slam))) - y;
      f.mesh.position.set(f.o.x * (0.8 + 0.2 * out3(t)), f.o.y * out3(t / 1.5) + fy, f.o.z * (0.8 + 0.2 * out3(t)));
      f.mesh.rotation.set(f.spin.x * t, f.spin.y * t, f.spin.z * t);
    }
    u.sP.value.x = 0.8 + charge * 1.5 + Math.sin(t * 12) * 0.15 * charge;
    if (L) { L.position.y = g.y + Math.max(3, y - R * 0.6); L.intensity = 1.5 + charge * 1.5; }
    const under = up(g, y - R * 0.45);
    // gravity rings orbiting the plate, tightening before the slam
    for (let s = 0; s < 3; s++) {
      const rr = R * (1.15 + s * 0.15) * (1 - charge * 0.2), tilt = (s - 1) * 0.3, yy = y - R * 0.2 + (s - 1) * R * 0.25;
      for (let i = 0; i < 64; i++) { const a = (i / 63) * 4.5 + t * (1.5 + s * 0.5) * (s % 2 ? -1 : 1) + s * 2; ringPts[i].set(g.x + Math.cos(a) * rr, g.y + yy + Math.sin(a + s) * rr * tilt, g.z + Math.sin(a) * rr); }
      K.strip(ringPts, { k: 'fire', c: GRAV, w: (f) => 2.2 * Math.sin(f * Math.PI) + 0.05, a: (f) => Math.sin(f * Math.PI) * sat(t * 2) * (0.6 + charge * 0.4), seed: s * 0.3, scroll: 1.5, scale: 3 });
    }
    // strands of force between pit and plate
    for (const [i, th] of tethers.entries()) {
      for (let j = 0; j < 20; j++) { const f = j / 19, a = th.a + f * 1.5 + t, w = Math.sin(f * Math.PI) * 1.5; th.pts[j].set(g.x + Math.cos(a) * th.d * (1.3 - f * 0.6) + Math.sin(f * 8 + t * 5 + i) * w, g.y + f * Math.max(0.1, y - R * 0.3), g.z + Math.sin(a) * th.d * (1.3 - f * 0.6) + Math.cos(f * 7 + t * 4 + i) * w); }
      K.strip(th.pts, { k: 'energy', c: GRAV, w: (f) => 0.7 + 0.8 * (1 - Math.sin(f * Math.PI)), a: 0.6 + charge * 0.4, seed: i / 7, scroll: slam > 0 ? -4 : 1.5, scale: 2 });
      if (Math.random() < dt * (1 + charge * 4)) bolt(K, th.pts[0], th.pts[19], { c: GRAV, w: 0.4, life: 0.2, branches: 2 });
    }
    // soil pouring off the underside
    for (let i = K.n(dt * 40); i > 0; i--) {
      const p = ring(g, R * rnd(0.1, 0.75), rnd(0, TAU), y - R * rnd(0.1, 0.5));
      K.emit({ k: 'wisp', p, v: v3(0, -4, 0), grav: 10, s: 0.8, s1: 2.4, c: SOIL, a: 0.6, life: rnd(0.8, 1.4), stretch: 0.06 });
      K.emit({ k: 'chip', p, v: v3(rnd(-1, 1), -2, rnd(-1, 1)), grav: 16, s: rnd(0.06, 0.18), c: SOIL, life: 1.4, spin: 6 });
    }
    if (Math.random() < dt * 12) fx.rocks.debris(ring(g, R * rnd(0.2, 0.7), rnd(0, TAU), y - R * 0.3), 2, 2, 0.3, { life: 2 });
    // motes drawn upward, then slammed down
    for (let i = K.n(dt * 60); i > 0; i--) {
      const down = t > lift - 0.3;
      K.emit({ k: 'spark', p: ring(g, R * rnd(0.2, 1.4), rnd(0, TAU), down ? rnd(5, H + 10) : rnd(0, 4)), v: v3(0, down ? -rnd(40, 70) : rnd(8, 20), 0), s: 0.08, c: GRAV2, life: down ? 0.4 : 1, stretch: 0.05 });
    }
    if ((pulseT -= dt) <= 0 && t < lift) { pulseT = 0.6; mark(K, 'shock', g, R * 1.6, { c: GRAV, dur: 0.7, heat: 0.6 }); fx.distort('wave', under, { size: R * 0.4, size1: R * 1.6, life: 0.6, strength: 0.5 }); }
    if (t > lift) for (let i = 0; i < 4; i++) { const p = ring(g, R * rnd(0.3, 1), rnd(0, TAU), y); K.strip(seg(p, up(p, 14), 4), { k: 'energy', c: GRAV2, w: (f) => 0.8 * (1 - f), a: 0.8, scroll: 4 }); }
  }, () => { geo.dispose(); m.dispose(); L?.release(); lens.end(); pebbles.forEach((r) => r.kill()); });
  const off = k.guard(() => task.kill());
  return () => {
    off();
    fx.quake(g, R * 1.3, { slabs: 16, debris: 50, dust: 0.2 });
    fx.rocks.debris(g, 30, 28, 1.3, { shape: 'boulder', radius: R * 0.6, trail: 0 });
    fx.rocks.debris(g, 14, 22, 1.5, { shape: 'roadslab', radius: R * 0.6 });
    nova(K, up(g, 5), GRAV, R * 2, 0.7, 0.9);
    dome(K, g, GRAV, R * 2.6, 0.8, 0.6, 1.1);
    for (let i = 0; i < 10; i++) { // jets of force escaping around the rim
      const a = (i / 10) * TAU + rnd(0, 0.4), p0 = ring(g, R * 0.8, a, 1), pts = seg(p0, ring(g, R * rnd(1.3, 1.8), a, rnd(10, 22)), 10);
      K.run(0.6, (u) => K.strip(pts, { k: 'energy', c: GRAV, w: (f) => 3 * (1 - f * 0.8) * (1 - u), a: 1.2 - u, seed: i / 10, scroll: 4, scale: 2 }, Math.max(2, Math.ceil(11 * out3(u * 4)))));
    }
    flash(K, up(g, 4), GRAV, R * 2.2, 0.5, 3);
    mark(K, 'shock', g, R * 3, { c: GRAV, dur: 0.7, heat: 1.4 });
    mark(K, 'shock', g, R * 2.2, { c: GRAV2, dur: 0.8, heat: 1, delay: 0.15 });
    mark(K, 'crack', g, R * 1.8, { c: GRAV, dur: 10, grow: 0.15, cool: 4, heat: 1.5 });
    surge(K, g, R * 2, 28, { life: 3, a: 0.4, g: GRAV, heat: 0.6 });
    for (let i = K.n(10); i > 0; i--) { const a = rnd(0, TAU); K.emit({ k: 'dust', p: ring(g, R * rnd(0.3, 0.9), a, 2), v: v3(Math.cos(a) * 8, rnd(15, 40), Math.sin(a) * 8), drag: 1.6, s: 4, s1: rnd(8, 12), c: i % 2 ? DUSTC : SOIL, g: GRAV, heat: 0.5, a: 0.4, life: rnd(2.5, 4), f0: 0.05, f1: 0.85 }); }
    sparks(K, up(g, 1), GRAV2, 120, 40, { up: 1, s: 0.06, life: 1 });
    const crown: Spire[] = [];
    for (let i = 0; i < 16; i++) { const a = (i / 16) * TAU + rnd(0, 0.3); cluster(crown, fx.ground(ring(g, R * rnd(0.9, 1.25), a)), R * rnd(0.5, 1.0), v3(Math.cos(a) * 0.7, 1, Math.sin(a) * 0.7), { n: 1, hold: rnd(3, 4.5), delay: rnd(0, 0.15), w: 0.8 }); }
    spires(K, crown, { glow: GRAV, cool: 6 });
    for (let i = 0; i < 8; i++) bolt(K, up(g, 1), ring(g, R * rnd(1.2, 2), (i / 8) * TAU, rnd(0, 3)), { c: GRAV, w: 1.2, life: 0.6, branches: 3, delay: rnd(0, 0.1) });
    // debris left hanging in the residual field
    for (let i = fx.n(24); i > 0; i--) {
      const p = ring(g, R * rnd(0.2, 1.3), rnd(0, TAU)), h = rnd(2, 9), s = rnd(0.2, 0.7), life = rnd(1.5, 3);
      fx.rocks.add('chunk', p, s, (r, dt) => {
        r.pos.y = g.y + h * out3(r.t / 1.2) + Math.sin(r.t * 2 + i) * 0.3; r.quat.x += dt * 0.5; r.quat.normalize();
        if (r.t > life) { r.vel.set(0, 0, 0); fx.rocks.ballistic(r, g.y, 1.5); }
      }, s < 0.5);
    }
    embers(K, up(g, 3), GRAV, 80, 14, R * 0.6, 2.5);
    K.light(up(g, 5), GRAV, 5, 45, 1);
    fx.distort('wave', up(g, 2), { size: R * 0.5, size1: R * 3, life: 0.8, strength: 1.4 });
  };
}
const yawOf2 = (d: V3) => Math.atan2(-d.x, -d.z);

export function gravHold(fx: Fx, e: { position: V3; height: number }, dur: number) {
  const K = kit(fx.ctx), pts = Array.from({ length: 24 }, () => v3());
  K.run(dur, (u, _dt, t) => {
    for (let i = 0; i < 24; i++) { const a = (i / 23) * 5 + t * 5; pts[i].set(e.position.x + Math.cos(a) * 1.4, e.position.y + e.height * 0.5 + Math.sin(a * 2) * 0.2, e.position.z + Math.sin(a) * 1.4); }
    K.strip(pts, { k: 'energy', c: GRAV, w: (f) => 0.2 * Math.sin(f * Math.PI), a: 1 - u * 0.5 });
  });
}

// ---------- fault runner ----------
const FRICTION = rgb(0xff9a40);
const BEDROCK = new THREE.Color(0.1, 0.085, 0.075);
const FAULT_CALM = { dust: 0.1, fire: 0.1, debris: 0.25, slabs: 0.15 };
/** One continuous rift that follows the runner, flanked by low outward-leaning slabs that keep the camera clear. */
export function faultRun(k: Run) {
  const K = kit(k.ctx), fx = k.fx, w = mix(1.0, 1.15, k.m); // wider rifts cut real holes in the street
  let claimed: V3 | null = null;
  const zone = calm(K, k.pos, 60, 8, FAULT_CALM);
  let anchor = k.pos.clone(), ch: ReturnType<Fx['chasm']> | null = null, chDir = v3(), step = 0, i = 0;
  const wake = trail(K, { k: 'fire', c: FRICTION, w: 0.45, a: 0.7, scroll: 3 }, 0.35);
  const open = (from: V3, dir: V3) => {
    anchor = from.clone(); chDir = dir.clone();
    ch = fx.chasm(from.clone().addScaledVector(dir, -3), from.clone().addScaledVector(dir, 40), w, { manual: true, life: 9, depth: w * 3 + 1 });
    ch.front = 3;
  };
  const seg_ = (a: V3, b: V3) => {
    const dir = flatDir(a, b), side = v3(-dir.z, 0, dir.x), len = a.distanceTo(b);
    const blades: Spire[] = [];
    const along = ch ? b.clone().sub(anchor).dot(chDir) : 0;
    calm(K, b, 60, 8, { ...FAULT_CALM, id: zone });
    if (!ch || dir.dot(chDir) < 0.93 || along > 36) open(a, dir);
    ch!.front = b.clone().sub(anchor).dot(chDir) + 6;
    if (!claimed || claimed.distanceTo(a) > 25) { claimed = a.clone(); claimGround(K, a, 0.5, 9, 0.3); }
    for (step -= len; step < 0; step += 2.6) {
      const g = fx.ground(b.clone().addScaledVector(dir, step)); i++;
      for (const sg of [-1, 1]) {
        const s = rnd(0.9, 1.5) * (0.8 + w * 0.3), q = fx.ground(g.clone().addScaledVector(side, sg * (w * 1.3 + s * 0.7)));
        fx.rocks.erupt(q, { shape: 'roadslab', width: s, height: s * 0.9, dir: v3(side.x * sg * rnd(0.6, 1.1), 1, side.z * sg * rnd(0.6, 1.1)), hold: rnd(5, 7), sink: 1.5, rise: 0.18 });
        if ((i + (sg > 0 ? 1 : 0)) % 2 === 0) { // raked blades off the line of travel
          const h = mix(3, 6, k.m) * rnd(0.7, 1.2);
          cluster(blades, fx.ground(g.clone().addScaledVector(side, sg * (w + 5))), h, v3(side.x * sg * 0.7 + dir.x * 0.7, 1, side.z * sg * 0.7 + dir.z * 0.7), { n: 1, hold: 4, delay: 0.1, w: 0.65 });
        }
        if (i % 2) puff(K, q, 1, 0.9, 10, { dir: v3(side.x * sg, 0.3, side.z * sg), a: 0.3, life: 1.2 });
      }
      fx.rocks.debris(g, 5, 14, 0.18, { radius: w, dir: v3(dir.x * 0.3, 0.3, dir.z * 0.3), spread: 0.8, trail: 0 });
      chips(K, g, 10, 14, SOIL);
      sparks(K, up(g, 0.3), FRICTION, 16, 20, { dir: v3(dir.x, 0.6, dir.z), spread: 0.8, s: 0.035 });
    }
    spires(K, blades, { c: BEDROCK, glow: FRICTION });
  };
  let last = k.pos.clone();
  const task = K.run(6, (_u, dt) => {
    const p = k.pos; wake.push(up(p, 0.6));
    if (p.distanceToSquared(last) > 0.01) {
      const d = flatDir(last, p);
      for (let n = K.n(dt * 20); n > 0; n--) { const sg = n % 2 ? 1 : -1; K.emit({ k: 'wisp', p: up(p, 0.4), v: v3(-d.z * sg * 14 - d.x * 4, rnd(1, 4), d.x * sg * 14 - d.z * 4), drag: 3, s: 0.6, s1: 1.6, c: DUSTC, a: 0.3, life: 0.7, stretch: 0.06 }); }
      sparks(K, up(p, 0.2), FRICTION, dt * 80, 16, { dir: v3(-d.x, 0.7, -d.z), life: 0.5 });
    }
    last = p.clone();
  }, () => wake.stop());
  const off = k.guard(() => task.kill());
  surge(K, k.pos, 6, 8, { a: 0.3, life: 1.2 });
  return { seg: seg_, end: off };
}

/** A fan of raked blades driven forward, carrying the runner's momentum into the ground. */
export function faultBurst(fx: Fx, at: V3, dir: V3, m: number) {
  const K = kit(fx.ctx), g = fx.ground(at), r = mix(6, 16, m), side = v3(-dir.z, 0, dir.x);
  calm(K, g, r * 4, 9, FAULT_CALM);
  claimGround(K, g, 1, 6, 0.3);
  fx.rocks.debris(g.clone().addScaledVector(dir, r * 0.5), 40, 22, 0.4, { radius: r * 0.4, trail: 0, dir: v3(dir.x * 0.5, 0.5, dir.z * 0.5) });
  fx.rocks.debris(g.clone().addScaledVector(dir, r * 0.5), 12, 18, 0.7, { shape: 'roadslab', radius: r * 0.4, trail: 0, dir: v3(dir.x * 0.5, 0.5, dir.z * 0.5) });
  fx.shake(0.7, 0.8); fx.screen?.shockwave(g, 0.6, 0.6, r * 1.5); fx.sound('earth.quake', g, 1);
  const H = mix(10, 24, m), fan: Spire[] = [];
  const at2 = (f: number, s: number) => fx.ground(g.clone().addScaledVector(dir, f).addScaledVector(side, s));
  // three ridges racing outward, each blade taller than the last and leaning with the run
  for (const ridge of [-1, 0, 1]) {
    const rd = dir.clone().addScaledVector(side, ridge * 0.55).normalize(), rows = ridge ? 5 : 6;
    for (let j = 0; j < rows; j++) {
      const f = (j + (ridge ? 0.5 : 1)) / rows, dist = r * (0.1 + f * (ridge ? 1.3 : 1.6));
      const p = fx.ground(g.clone().addScaledVector(rd, dist).addScaledVector(side, rnd(-1, 1) * r * 0.06));
      const h = H * (0.4 + f * 0.9) * (ridge ? 0.8 : 1) * rnd(0.9, 1.1);
      const lean = v3(rd.x * 0.55 + rnd(-0.1, 0.1), 1, rd.z * 0.55 + rnd(-0.1, 0.1));
      cluster(fan, p, h, lean, { n: j === rows - 1 ? 3 : 1, hold: 4 + f, delay: f * 0.25, w: 0.85, rise: 0.18 });
      K.after(f * 0.25, () => {
        if (j > 1) puff(K, up(p, 0.8), 1.5, h * 0.12, 8, { flat: true, life: 1.8, a: 0.35 });
        fx.rocks.debris(p, 4, 18, 0.45, { shape: 'boulder', dir: v3(rd.x * 0.6, 0.5, rd.z * 0.6), trail: 0 });
        sparks(K, up(p, 0.5), FRICTION, 18, 26, { dir: v3(rd.x, 0.9, rd.z), s: 0.05 });
        chips(K, p, 10, 18, SOIL, undefined, 0.12);
      });
    }
    const end = g.clone().addScaledVector(rd, r * 1.9);
    fx.chasm(g.clone().addScaledVector(rd, 3), end, ridge ? 0.8 : 1.1, { speed: 60, life: 8 });
  }
  // a low collar of splinters around the stamp
  for (let i = 0; i < 9; i++) {
    const a = (i / 8 - 0.5) * 3.2, d = dir.clone().applyAxisAngle(v3(0, 1, 0), a);
    cluster(fan, fx.ground(g.clone().addScaledVector(d, r * rnd(0.35, 0.55))), H * rnd(0.15, 0.28), v3(d.x * 0.8, 1, d.z * 0.8), { n: 0, hold: 3.5, w: 0.8 });
  }
  spires(K, fan, { c: BEDROCK, glow: FRICTION, cool: 5 });
  flash(K, up(g, 1.5), FRICTION, r * 0.8, 0.3, 1.5);
  K.light(up(at2(r * 0.5, 0), 3), FRICTION, 4, 30, 0.8);
  mark(K, 'crack', at2(r * 0.6, 0), r * 1.2, { c: FRICTION, dur: 10, cool: 3, heat: 1 });
  mark(K, 'shock', g, r * 2.2, { c: FRICTION, dur: 0.5, heat: 1 });
  for (let i = 0; i < 18; i++) { // speed lines thrown forward
    const a = g.clone().addScaledVector(side, rnd(-r, r) * 0.6).setY(g.y + rnd(0.5, 8)), pts = seg(a, a.clone().addScaledVector(dir, r * 2), 6);
    K.run(0.45, (u) => K.strip(pts, { k: 'energy', c: FRICTION, w: (f) => 0.3 * Math.sin(f * Math.PI), a: (1 - u) * 0.8, scroll: 4 }), undefined, i * 0.015);
  }
  fx.distort('wave', up(g, 2), { size: r * 0.4, size1: r * 2.4, life: 0.7, strength: 1.2 });
}
