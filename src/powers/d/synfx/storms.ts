import type { Fx, Rock } from '../fx';
import { BLACK, TAU, dir3, kit, out3, rgb, ring, rnd, sat, sstep, up, v3, type Kit, type V3 } from './kit';
import { ASH, CLEAN, FIRE, SOOT, bed, calm, dome, nova, bolt, embers, explode, flash, mark, quietImpact, sparks, surge, volumeDef } from './fx';

export const RAD = rgb(0x6cff20), RAD_DEEP = rgb(0x2f8a10), RAD_DUST = rgb(0x55523f), RAD_DARK = rgb(0x2c2b24);

/**
 * Tornado volume. uP: x radius, y height, z growth 0..1, w dissolve 0..1. uV: xz lean of the top, y heat.
 * The box is centred half way up the column.
 */
const funnel = (fire: boolean) => volumeDef(/* glsl */ `
vec2 field(vec3 p){
  float R = uP.x, H = uP.y;
  float y = p.y + vExt.y; float h = y / H;
  if (h < 0. || h > 1.25) return vec2(0.);
  vec2 ax = uV.xz * h * h + vec2(sin(h * 5. - uTime * 1.6 + uSeed), cos(h * 4. - uTime * 1.3)) * R * 0.2 * smoothstep(0., 0.5, h);
  vec2 q = p.xz - ax; float r = length(q);
  ${fire ? `
  // fire whirl: roped waist, flaring foot, opening crown
  float prof = R * (0.28 + 0.45 * h * h + 0.3 * exp(-h * 9.));
  ` : `
  // dust devil: broad debris skirt and a widening funnel
  float prof = R * (0.2 + 0.55 * pow(h, 1.7) + 0.55 * exp(-h * 8.) + 0.45 * smoothstep(0.7, 0.95, h));
  `}
  prof *= 0.4 + 0.6 * uP.z;
  if (r > prof * 1.8 + R * 0.1) return vec2(0.);
  float an = atan(q.y, q.x) / TAU;
  float rr = r / prof;
  float tw = an + h * 1.8 - uTime * 0.8;
  // fibres stretched around the column
  vec3 a = nzl(vec2(tw + rr * 0.15, h * 1.6 - uTime * 0.5) + uSeed);
  vec3 b = nzl(vec2(tw * 2. + a.r * 0.25, h * 4. - uTime * 0.9 + rr * 0.5));
  float c = textureLod(tFlow, vec2(tw * 2. + a.g * 0.2, h * 5. - uTime * 0.6 + rr * 0.6), 1.).r;
  float helix = 0.5 + 0.5 * sin((tw * 3. + a.r * 0.5) * TAU);
  float top = 1. - smoothstep(uP.z * 0.7, uP.z * 1.05 + 0.02, h + (a.r - 0.5) * 0.4);
  float er = uP.w * 1.2;
  ${fire ? `
  float body = (1.05 - rr) * 1.8 + (a.r - 0.5) * 1.5 + (b.g - 0.5) * 1.0 + (helix - 0.5) * 0.7 + (c - 0.5) * 0.8 - er;
  float d = smoothstep(0., 0.4, body) * top;
  float core = sat(1.15 - rr);
  float fil = smoothstep(0.4, 0.8, c * 0.6 + b.b * 0.5);
  float heat = d * (0.45 + core * 0.6 + fil * 0.8 + helix * 0.35) * (1.3 - h * 1.15) * uV.y;
  float smoke = d * (0.6 + h * 0.8) * 10. / R;
  return vec2(smoke, max(heat, 0.));
  ` : `
  float body = (1.05 - rr) * 1.8 + (a.r - 0.5) * 1.6 + (b.g - 0.5) * 1.1 + (helix - 0.5) * 1.1 + (c - 0.5) * 0.7 - er;
  float d = smoothstep(0., 0.3, body) * top;
  // dark dust wound around a few burning seams, with the reactor glow breaking through gaps
  float veins = smoothstep(0.84, 1.04, b.b * 0.4 + c * 0.35 + helix * 0.5) * sat(1.8 - rr);
  float gaps = smoothstep(0.6, 0.85, a.g) * exp(-rr * rr * 1.5);
  float pulse = exp(-sq((fract(h * 0.8 - uTime * 0.5) - 0.5) * 6.)) * helix;
  float heat = (veins * 1.5 + gaps * 0.9 + pulse * 0.5) * d * uV.y * (1.25 - h * 0.9);
  return vec2(d * (7. + 6. * (1. - helix)) / R, heat);
  `}
}`, 40, fire ? `c += vec3(1., 0.3, 0.05) * 0.1 * exp(-(p.y + vExt.y) / (uP.y * 0.5)) * uV.y;` : `c += uC2 * 0.03 * uV.y * exp(-(p.y + vExt.y) / (uP.y * 0.5));`);
const FIRE_FUNNEL = funnel(true), RAD_FUNNEL = funnel(false);

/** Spiral the hero draws while running laps to spin a storm up. */
export function windup(fx: Fx, c: V3, r: number, fire: boolean) {
  const K = kit(fx.ctx);
  const pts = Array.from({ length: 64 }, () => v3());
  mark(K, fire ? 'scorch' : 'crack', c, r * 1.6, { c: fire ? undefined : RAD, dur: 8, grow: 0.6, cool: 6, heat: 0.6 });
  K.run(1.3, (u, dt, t) => {
    const head = t * 22;
    for (let s = 0; s < 3; s++) {
      for (let i = 0; i < 64; i++) { const f = i / 63, a = head - (1 - f) * 7 + s * 2.1; const rr = r * (1 - u * 0.5) * (1 + s * 0.12); pts[i].set(c.x + Math.cos(a) * rr, c.y + 0.4 + s * 0.7 + f * 1.5 + u * 8 * f, c.z + Math.sin(a) * rr); }
      K.strip(pts, { k: 'fire', c: fire ? BLACK : RAD, w: (f) => (0.3 + f * 0.8) * (1 - u * 0.5), a: (f) => f * (1 - u * u) * (fire ? 1 : 0.45), seed: s * 0.3, scroll: 2 });
    }
    for (let i = K.n(dt * 60); i > 0; i--) {
      const a = head - rnd(0, 3);
      K.emit({ k: fire ? 'flame' : 'wisp', p: ring(c, r, a, 1), v: v3(0, 4, 0), s: 1.4, s1: 2.4, c: RAD_DUST, g: fire ? undefined : RAD, heat: fire ? 1.2 : 0.4, life: 0.7, a: fire ? 0.8 : 0.5, orbit: { x: c.x, z: c.z, w: 6, grow: -3 } });
    }
  });
}

function orbitDebris(fx: Fx, pos: V3, R: number, H: number, n: number, glow: number, amt: number) {
  return Array.from({ length: fx.n(n) }, (_, i) => {
    const a0 = rnd(0, TAU), sp = rnd(2.5, 5), h0 = Math.random(), s = (0.08 + Math.random() ** 3 * 0.5) * Math.sqrt(R / 6), k = rnd(0.5, 1.1);
    const r = fx.rocks.add(i % 3 ? 'chunk' : 'plate', pos, s, (r, dt) => {
      const h = ((h0 + r.t * 0.12) % 1) * 0.7, a = a0 + r.t * sp * (1 - h * 0.6), rad = R * (0.3 + h) * k + 1;
      r.pos.set(pos.x + Math.cos(a) * rad, pos.y + 0.5 + h * H, pos.z + Math.sin(a) * rad);
      r.quat.x += dt * 3; r.quat.y += dt * 2; r.quat.normalize();
      r.scale.setScalar(s * Math.min(1, Math.sin((h / 0.7) * Math.PI) * 4, r.t * 2) + 0.001);
    }, true);
    r.glow.set(glow); r.glowAmt = amt;
    return r;
  });
}
function dropDebris(fx: Fx, rocks: Rock[], pos: V3) {
  for (const r of rocks) { if (!r.alive) continue; r.vel.set((r.pos.x - pos.x) * 2, 5, (r.pos.z - pos.z) * 2); r.spin.set(5, 3, 4); fx.rocks.ballistic(r, pos.y, 2.5); }
}

/** Shared driver for both storms. */
function storm(fx: Fx, at: V3, R: number, H: number, dur: number, fire: boolean) {
  const K = kit(fx.ctx), pos = at.clone(), prev = at.clone(), lean = v3();
  const hush = { dust: 0.15, fire: 0.1, debris: 0.4, slabs: 0.2 }, zone = calm(K, pos, R * 4, 6, hush);
  bed(K, pos, R * 1.3, dur + 8, fire ? 0.8 : 0.3);
  const ext = v3(R * (fire ? 1.6 : 2.1), H * 0.62, R * (fire ? 1.6 : 2.1));
  const stain = fire ? null : mark(K, 'ink', pos, 22, { c: RAD, dur: dur + 1, grow: 1.2, cool: dur * 3, spin: 0.5, heat: 0.6 });
  if (!fire) K.dim(pos, 30, rgb(0x060a04), dur + 1, 1, 1.5, 0.25);
  let endT = -1, t = 0, fade = 1;
  const vol = K.volume(fire ? FIRE_FUNNEL : RAD_FUNNEL, {
    p: up(pos, ext.y), s: ext, c: fire ? rgb(0x3a3532) : rgb(0x4a483c), c2: fire ? undefined : RAD, dur: Infinity, fin: 0.2, P: [R, H, 0.05, 0],
    tick: (m, _u, dt, age) => {
      m.position.set(pos.x, pos.y + ext.y, pos.z);
      m.u.uP.value.z = 0.05 + 0.95 * out3(age / 1.1);
      m.u.uP.value.w = 1 - fade;
      const v = prev.clone().sub(pos).multiplyScalar(1 / Math.max(dt, 1e-3)); prev.copy(pos);
      lean.lerp(v.clampLength(0, 12).multiplyScalar(0.6), Math.min(1, dt * 2));
      m.u.uV.value.set(lean.x, (fire ? 1.0 : 1.2 + 0.25 * Math.sin(age * 7)) * fade, lean.z);
    },
  });
  const glow = mark(K, 'glow', pos, R * 1.8, { c: fire ? FIRE : RAD, dur: dur + 1, heat: fire ? 0.9 : 0.6 });
  const L = K.light(up(pos, 4), fire ? 0xff7a2a : 0x7dff3a, fire ? 3.5 : 2.5, 30, Infinity);
  const rocks = orbitDebris(fx, pos, R, H, fire ? 18 : 50, fire ? 0xff6a20 : 0x7dff3a, fire ? 2 : 1);
  const strands = Array.from({ length: 40 }, () => v3());
  const axis = (h: number, o: V3) => {
    const w = R * 0.2 * sstep(0, 0.5, h), sd = (vol?.m.u.uSeed.value as number) ?? 0;
    return o.set(pos.x + lean.x * h * h + Math.sin(h * 5 - K.time * 1.6 + sd) * w, pos.y + h * H, pos.z + lean.z * h * h + Math.cos(h * 4 - K.time * 1.3) * w);
  };
  const prof = (h: number) => (fire ? R * (0.28 + 0.45 * h * h + 0.3 * Math.exp(-h * 9)) : R * (0.2 + 0.55 * h ** 1.7 + 0.55 * Math.exp(-h * 8) + 0.45 * sstep(0.7, 0.95, h)));
  const o = v3();
  let zap = 0.5, scorchT = 0;
  if (fire) { explode(K, pos, R * 0.45); } else { surge(K, pos, R * 1.2, 24, { c: RAD_DUST, g: RAD, heat: 0.5 }); flash(K, up(pos, 3), RAD, R * 0.6, 0.4, 1); }
  K.run(dur + 3, (_u, dt) => {
    t += dt;
    if (endT >= 0) { endT += dt; fade = sat(1 - endT / (fire ? 0.35 : 1.4)); if (fade <= 0) return false; }
    else if (t > dur + 0.5) return false;
    const grow = out3(t / 1.1);
    if (L) { L.position.set(pos.x, pos.y + 4, pos.z); L.intensity = (fire ? 3 + Math.sin(t * 19) * 0.6 : 2.5) * fade; }
    glow?.m.position.copy(pos); stain?.m.position.copy(pos);
    const orb = (w: number, g = 0) => ({ x: pos.x, z: pos.z, w, grow: g });
    // helical strands wrapping the column
    const ns = fire ? 5 : 6;
    for (let s = 0; s < ns; s++) {
      const ph = (t * 0.35 + s / ns) % 1, h0 = ph * 0.7;
      for (let i = 0; i < 40; i++) {
        const f = i / 39, h = (h0 + f * 0.3) * grow, a = t * 5 + s * 1.7 - f * 3.4;
        const rr = prof(h) * (1.05 + 0.25 * Math.sin(f * 6 + s + t * 3));
        axis(h, strands[i]); strands[i].x += Math.cos(a) * rr; strands[i].z += Math.sin(a) * rr;
      }
      const env = Math.sin(ph * Math.PI) * fade;
      if (fire) K.strip(strands, { k: 'fire', c: BLACK, w: (f) => R * 0.14 * Math.sin(f * Math.PI) + 0.05, a: env * (1 - h0), seed: s / ns, scroll: 2.5, scale: 2 });
      else if (s % 2) K.strip(strands, { k: 'energy', c: RAD, w: (f) => R * 0.1 * Math.sin(f * Math.PI) + 0.03, a: env, seed: s / ns, scroll: 2, scale: 2 });
      else K.strip(strands, { k: 'ink', c: RAD_DARK, c2: RAD_DEEP, w: (f) => R * 0.18 * Math.sin(f * Math.PI) + 0.05, a: env * 0.8, seed: s / ns, scroll: 1.5, scale: 3 });
    }
    if (!fire) for (let s = 0; s < 4; s++) { // inflow arms dragging fallout in off the street
      for (let i = 0; i < 40; i++) { const f = i / 39, a = t * 1.6 + s * 1.57 + f * 2.6, rr = (20 - f * (20 - R * 0.3)) * (0.5 + 0.5 * grow); strands[i].set(pos.x + Math.cos(a) * rr, pos.y + 0.6 + f * f * 5, pos.z + Math.sin(a) * rr); }
      K.strip(strands, { k: s % 2 ? 'energy' : 'ink', c: s % 2 ? RAD : RAD_DARK, c2: RAD_DEEP, w: (f) => (s % 2 ? 0.7 : 1.8) * Math.sin(f * Math.PI) + 0.05, a: (f) => Math.sin(f * Math.PI) * fade * grow * 0.8, seed: s / 4, scroll: 2, scale: 2 });
    }
    if (endT >= 0) return;
    const sc = R / 10;
    if (!fire) for (let i = K.n(dt * 7); i > 0; i--) { // storm cap
      const h = rnd(0.85, 1.0) * grow, a = rnd(0, TAU); axis(h, o);
      K.emit({ k: 'dust', p: ring(o, prof(h) * 0.8, a), v: v3(0, rnd(1, 4), 0), s: R * 0.35, s1: R * rnd(0.6, 0.9), c: RAD_DARK, g: RAD, heat: 0.25, a: 0.55, life: rnd(2, 3), drag: 0.8, spin: 0.4, f0: 0.2, f1: 0.8, orbit: orb(1.2, R * 0.3) });
    }
    if (fire) {
      for (let i = K.n(dt * 30); i > 0; i--) {
        const h = Math.random() ** 1.6 * 0.7 * grow, a = rnd(0, TAU), rr = prof(h) * rnd(0.8, 1.15);
        axis(h, o);
        K.emit({ k: i % 3 ? 'fire' : 'flame', p: ring(o, rr, a), v: v3(0, rnd(8, 16) * sc, 0), s: (1.2 + h * 1.5) * sc * 1.2, s1: (2 + h * 1.5) * sc * 1.2, heat: 1.15 - h * 0.8, life: rnd(0.5, 0.9), stretch: 0.1, orbit: orb(5 - h * 3, 1) });
      }
      for (let i = K.n(dt * 30); i > 0; i--) { // inflow licking across the ground
        const a = rnd(0, TAU);
        K.emit({ k: 'flame', p: ring(pos, R * rnd(0.3, 0.8), a, 1.2 * sc + 0.5), v: v3(0, 3, 0), s: 1.8 * sc + 0.6, s1: 2.8 * sc + 0.8, heat: 1.1, life: rnd(0.6, 1), orbit: orb(3.5, -R * 0.4) });
      }
      for (let i = K.n(dt * 9); i > 0; i--) {
        const h = rnd(0.7, 1.0) * grow, a = rnd(0, TAU); axis(h, o);
        K.emit({ k: 'dust', p: ring(o, prof(h) * 0.7, a), v: v3(rnd(-2, 4), rnd(6, 12), rnd(-2, 2)), s: R * 0.3, s1: R * rnd(0.6, 0.9), c: ASH, g: FIRE, heat: 0.3, a: 0.6, life: rnd(2.5, 4), drag: 0.8, spin: 0.4, f0: 0.2, f1: 0.8, orbit: orb(1.5, R * 0.15) });
      }
      for (let i = K.n(dt * 60); i > 0; i--) {
        const h = rnd(0, 0.7), a = rnd(0, TAU);
        K.emit({ k: 'spark', p: ring(pos, prof(h) * 1.3, a, h * H), v: v3(0, rnd(6, 18), 0), s: rnd(0.03, 0.06), c: FIRE, life: rnd(0.8, 1.8), stretch: 0.025, orbit: orb(rnd(3, 5), rnd(1, 6)) });
      }
      for (let i = K.n(dt * 8); i > 0; i--) K.emit({ k: 'wisp', p: ring(pos, R * 0.9, rnd(0, TAU), 1), v: v3(0, 1, 0), s: R * 0.2, s1: R * 0.4, c: ASH, a: 0.4, life: 1.6, orbit: orb(2.2, -2) });
      if ((scorchT -= dt) <= 0) { scorchT = 0.8; calm(K, pos, R * 4, 6, { ...hush, id: zone }); bed(K, pos, R * 1.3, 10, 0.8); mark(K, 'scorch', pos, R * 0.8, { dur: 10, cool: 5 }); }
    } else {
      for (let i = K.n(dt * 22); i > 0; i--) {
        const h = Math.random() ** 1.4 * 0.85 * grow, a = rnd(0, TAU);
        axis(h, o);
        K.emit({ k: i % 2 ? 'wisp' : 'dust', p: ring(o, prof(h) * rnd(0.8, 1.15), a), v: v3(0, rnd(4, 9), 0), s: (1.5 + h * 3) * sc * 1.2, s1: (3 + h * 4) * sc * 1.2, c: i % 3 ? RAD_DUST : RAD_DARK, g: RAD, heat: 0.3 * (1 - h), a: 0.4, life: rnd(1, 1.6), spin: 1.2, f0: 0.2, f1: 0.7, orbit: orb(4 - h * 2.5, 1.5) });
      }
      for (let i = K.n(dt * 12); i > 0; i--) // ground-hugging fallout rolling out to the damage radius
        K.emit({ k: 'dust', p: ring(pos, R * rnd(0.5, 1), rnd(0, TAU), 1.2), v: v3(0, 0.6, 0), s: 2, s1: 4.5, c: RAD_DUST, g: RAD, heat: 0.5, a: 0.3, life: rnd(2, 3), spin: 0.5, f0: 0.25, f1: 0.85, orbit: orb(1.2, 5) });
      for (let i = K.n(dt * 70); i > 0; i--) {
        const h = rnd(0, 0.8), a = rnd(0, TAU);
        K.emit({ k: i % 2 ? 'spark' : 'ember', p: ring(pos, prof(h) * rnd(0.8, 2) + 1, a, h * H), v: v3(0, rnd(2, 10), 0), s: i % 2 ? 0.04 : rnd(0.08, 0.16), c: RAD, life: rnd(0.8, 2), stretch: i % 2 ? 0.03 : 0, turb: 1, orbit: orb(rnd(2, 4), rnd(0, 5)) });
      }
      if ((zap -= dt) <= 0) {
        zap = rnd(0.12, 0.35);
        const h = rnd(0.15, 0.7) * grow, a = rnd(0, TAU), A = ring(axis(h, o), prof(h) * 0.5, a);
        const B = Math.random() < 0.5 ? ring(pos, rnd(R * 0.6, 18), a + rnd(-0.6, 0.6)) : ring(axis(h + 0.25, o), prof(h + 0.25) * 1.2, a + 1.5);
        bolt(K, A, B, { c: RAD, w: 0.9, life: 0.35, branches: 5 });
        flash(K, A, RAD, 5, 0.25, 1.2);
        if (B.y - pos.y < 0.5) { sparks(K, B, RAD, 12, 10, { up: 1 }); mark(K, 'scar', B, 3, { c: RAD, dur: 3, cool: 1.5 }); }
      }
      if ((scorchT -= dt) <= 0) { scorchT = 1; calm(K, pos, R * 4, 6, { ...hush, id: zone }); bed(K, pos, R * 1.3, 10, 0.3); mark(K, 'shock', pos, 24, { c: RAD, dur: 0.9, heat: 0.9 }); mark(K, 'crack', pos, R, { c: RAD, dur: 6, cool: 4, heat: 0.7 }); }
    }
  }, () => { vol?.kill(); glow?.kill(); stain?.kill(); L?.release(); dropDebris(fx, rocks, pos); });
  if (!vol) fallback(fx, pos, R, H, dur, fire);
  return { pos, end: () => { if (endT < 0) { endT = 0; L?.release(); if (!fire) { nova(K, up(pos, 6), RAD, 18, 0.7, 0.8); dome(K, pos, RAD, 24, 0.8, 0.4, 0.8); mark(K, 'shock', pos, 28, { c: RAD, dur: 0.8, heat: 1.3 }); mark(K, 'scar', pos, 12, { c: RAD, dur: 7, cool: 4 }); surge(K, pos, 16, 30, { c: RAD_DUST, g: RAD, heat: 0.4 }); embers(K, up(pos, 6), RAD, 80, 14, 6, 2.5); } } } };
}
function fallback(fx: Fx, pos: V3, R: number, H: number, dur: number, fire: boolean) {
  const pal = fire ? { core: 0xffd9a0, mid: 0xff7a24, edge: 0xa82a08 } : { core: 0xeaffd0, mid: 0x8fd04a, edge: 0x3c6a1a };
  fx.shell('vortex', pos, { size: [R * 0.6, H], life: dur, follow: (o) => { o.copy(pos); }, color: pal.mid, color2: pal.edge, hdr: 1.3, fadeIn: 0.5, fadeOut: 0.8 });
}
/** The whirl draws its own fire, so its scorching ticks skip the generic blast. */
export const quietTick = (fx: Fx, p: V3, fn: () => void) => quietImpact(kit(fx.ctx), p, fn);
export const fireWhirl = (fx: Fx, at: V3, R: number, H: number, dur: number) => storm(fx, at, R, H, dur, true);
export const falloutStorm = (fx: Fx, at: V3, R: number, H: number, dur: number) => storm(fx, at, R, H, dur, false);

/** The whirl detonates up its whole height. */
export function whirlBurst(fx: Fx, p: V3, R: number, H: number) {
  const K = kit(fx.ctx), c = p.clone();
  calm(K, c, R * 4, 7, { ...CLEAN, debris: 0.4, fire: 0.2 });
  explode(K, c, R * 0.9);
  for (let i = 1; i <= 5; i++) K.after(i * 0.07, () => explode(K, ring(c, R * 0.3, i * 2.4, (H * i) / 8), R * (0.8 - i * 0.08), { minor: true, ground: false }));
  for (let i = 0; i < 8; i++) K.after(0.1 + i * 0.04, () => explode(K, ring(c, R * rnd(0.8, 1.3), (i / 8) * TAU), R * 0.4, { minor: true }));
  for (let i = K.n(24); i > 0; i--) K.emit({ k: 'blast', p: ring(c, R * 0.4, rnd(0, TAU), 2), v: v3(0, rnd(2, 6), 0), s: 2.5, s1: 5, c: SOOT, heat: 1.2, life: rnd(1.2, 1.8), orbit: { x: c.x, z: c.z, w: 1.5, grow: R * 1.2 } });
  mark(K, 'shock', c, R * 2.4, { c: FIRE, dur: 0.7, heat: 1.2 });
  mark(K, 'lava', c, R * 0.8, { dur: 9, cool: 6 });
  // lingering fires
  const spots = Array.from({ length: 8 }, () => K.ground(ring(c, R * rnd(0.2, 1.2), rnd(0, TAU))));
  K.run(5, (u, dt) => {
    for (let i = K.n(dt * 40 * (1 - u)); i > 0; i--) {
      const s = spots[(Math.random() * 8) | 0];
      K.emit({ k: 'flame', p: up(s, 1.2), v: v3(0, 1.5, 0), s: 1.8 * (1 - u * 0.6), heat: 1.1, life: 0.8 });
      if (i % 4 === 0) K.emit({ k: 'wisp', p: up(s, 2.5), v: v3(0.8, 3, 0), s: 1.2, s1: 3.5, c: SOOT, a: 0.5, life: 2.5 });
    }
  }, undefined, 0.6);
}

/** Burning wake behind a sprinting hero. */
export function fireWake(K: Kit, p: V3, dt: number) {
  for (let i = K.n(dt * 45); i > 0; i--) K.emit({ k: 'flame', p: v3(p.x + rnd(-0.5, 0.5), p.y + 0.7, p.z + rnd(-0.5, 0.5)), v: v3(0, 2, 0), s: rnd(0.8, 1.3), s1: 1.6, heat: 1.1, life: rnd(0.5, 0.9) });
  for (let i = K.n(dt * 8); i > 0; i--) K.emit({ k: 'wisp', p: up(p, 1.5), v: v3(0, 2, 0), s: 0.6, s1: 1.8, c: SOOT, a: 0.4, life: 1.5 });
}
export function radWake(K: Kit, p: V3, dt: number) {
  for (let i = K.n(dt * 20); i > 0; i--) K.emit({ k: 'wisp', p: p.clone().addScaledVector(dir3(), 0.5), v: v3(0, 0.8, 0), s: 0.5, s1: 1.6, c: RAD_DUST, g: RAD, heat: 0.6, a: 0.4, life: 1.2 });
  embers(K, p, RAD, dt * 25, 2, 0.6, 1.2);
}
