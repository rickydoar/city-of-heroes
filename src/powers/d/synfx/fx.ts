import * as THREE from 'three';
import { BILL_VS, HEAD, TAU, frag, basis, dir3, flatDir, out3, rgb, ring, rnd, sat, up, v3, type C, type Def, type Handle, type Kit, type Strip, type Task, type V3 } from './kit';

export const SOOT = rgb(0x2a2725), ASH = rgb(0x4a4541), DUSTC = rgb(0x8a7d70), INK = rgb(0x15121c);

// ---------- projected ground marks ----------
const BOX = () => new THREE.BoxGeometry(2, 2, 2);
const PROJ_VS = HEAD + `varying vec3 vC; varying vec3 vAx; varying vec3 vExt;
void main(){ vC = modelMatrix[3].xyz; vExt = vec3(length(modelMatrix[0].xyz), length(modelMatrix[1].xyz), length(modelMatrix[2].xyz)); vAx = modelMatrix[0].xyz / vExt.x;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }`;

/** Ground marks projected from scene depth so they follow curbs, slopes and craters. */
const MARK: Def = {
  geo: BOX, vs: PROJ_VS,
  fs: HEAD + /* glsl */ `
uniform mat4 uInvVP; uniform vec2 uRes; varying vec3 vC; varying vec3 vAx; varying vec3 vExt;
void main(){
  vec2 suv = gl_FragCoord.xy / uRes; float dz = textureLod(tDepth, suv, 0.).r;
  vec4 wp = uInvVP * vec4(suv * 2. - 1., min(dz, 0.99999) * 2. - 1., 1.); vec3 W = wp.xyz / wp.w;
  vec3 gn = normalize(cross(dFdx(W), dFdy(W)) + vec3(0., 1e-6, 0.));
  vec3 rel = W - vC; vec3 az = vec3(-vAx.z, 0., vAx.x);
  vec2 p = vec2(dot(rel, vAx), dot(rel, az)) / vExt.xz;
  int k = int(uP.x + 0.5);
  float grow = uP.y, heat = uP.z;
  if (dz >= 1. || abs(p.x) > 1. || abs(p.y) > 1. || abs(rel.y) > vExt.y) discard;
  float tol = 0.6 + length(rel.xz) * 0.08;
  float recv = (1. - smoothstep(tol * 0.6, tol, rel.y)) * smoothstep(-vExt.y, -vExt.y * 0.6, rel.y);
  recv *= mix(1., smoothstep(0.35, 0.7, abs(gn.y)), smoothstep(0.08, 0.3, abs(rel.y)));
  if (k == 9) recv = 1. - smoothstep(0.5, 1., abs(rel.y) / vExt.y);
  float r = length(p); vec2 muv = p * 0.5 + 0.5;
  vec2 wp2 = W.xz;
  vec3 n = nz(wp2 * 0.11 + uSeed), n2 = nz(wp2 * 0.43 + uSeed);
  vec3 m = texture2D(tMasks, muv).rgb;
  float lam = sat(uSun.y) * 1.2;
  vec3 lit = uAmb + uSunCol * lam;
  vec4 o = vec4(0.);
  float edge = 1. - smoothstep(0.8, 1., r);
  float rev = 1. - smoothstep(grow - 0.15, grow, r + (n.r - 0.5) * 0.3);
  if (k == 0) { // scorch with cooling embers
    float a = sat(m.g * 1.1 + m.b * 0.5) * rev * 0.92;
    float em = smoothstep(0.62, 0.85, n2.b * 0.6 + n.r * 0.35 + m.b * 0.15) * sat(m.g * 1.5) * sq(1. - r) * 0.8;
    vec3 g = uC1.r + uC1.g + uC1.b > 0. ? tintRamp(em * heat * 1.6, uC1) : heatRamp(em * heat * 1.6);
    o = vec4(vec3(0.012) * lit * a + g * rev, a);
  } else if (k == 1) { // branching discharge scar
    float s = m.r * rev;
    float a = sat(s * 1.4 + m.g * 0.5 * (1. - r)) * 0.85;
    o = vec4(vec3(0.01) * a + tintRamp(smoothstep(0.25, 1., s) * heat * 1.15, uC1) + uC1 * s * heat * 0.08, a);
  } else if (k == 2) { // molten pool crusting over
    float shape = 1. - smoothstep(0.55, 0.8, r + (n.r - 0.5) * 0.6 + (n2.g - 0.5) * 0.15);
    float l1 = texture2D(tLava, wp2 * 0.16 + vec2(uTime * 0.01, 0.)).g * 2., l2 = texture2D(tLava, wp2 * 0.37 - vec2(0., uTime * 0.015)).g * 2.;
    float crust = smoothstep(0.35, 0.65, n2.r * 0.6 + n.g * 0.5 + (1. - heat) * 0.5);
    float h = (l1 * 0.8 + l2 * 0.5 - 0.25) * (1. - crust * 0.85) * heat * shape;
    float a = max(shape, m.g * 0.8) * rev;
    o = vec4(vec3(0.02, 0.018, 0.017) * lit * a * (0.5 + n2.r) + heatRamp(h * 1.5) * rev, a);
  } else if (k == 3) { // creeping ink with veins
    float an = atan(p.y, p.x) / TAU;
    float sp = uP.w * uTime;
    vec2 q = rot(sp + (1. - r) * uP.w * 3.) * p;
    float f = nz(q * 0.6 + uSeed).g, f2 = flw(q * 0.8 + uSeed + uTime * 0.02);
    float body = (1. - r) * 1.3 + (f - 0.5) * 0.9 + m.r * 0.5;
    float a = smoothstep(0.2, 0.75, body) * rev * edge * (0.75 + 0.25 * f2);
    float vein = smoothstep(0.85, 1.0, nz(q * 1.7 + uSeed).b) * 0.5 + m.r * 0.35;
    float rim = smoothstep(0.25, 0.4, body) * (1. - smoothstep(0.4, 0.7, body));
    float pulse = 0.6 + 0.4 * sin(r * 14. + uTime * 4. * sign(uP.w + 0.01));
    o = vec4(vec3(0.006, 0.005, 0.01) * a * (0.5 + f2) + uC1 * (vein * pulse * 0.6 + rim * 0.12) * heat * a, a * 0.9);
  } else if (k == 4) { // black ice with rime
    vec3 i1 = texture2D(tIce, wp2 * 0.22).rgb, i2 = texture2D(tIce, wp2 * 0.61 + 0.3).rgb;
    float an = atan(p.y, p.x) / TAU;
    float rays = nz(vec2(an * 6., r * 0.4 + uSeed)).r;
    float body = (1. - r) * 1.2 + (rays - 0.5) * 0.9 + (n.g - 0.5) * 0.5;
    float a = smoothstep(0.2, 0.4, body) * rev * edge;
    float fern = smoothstep(0.55, 0.9, nz(vec2(an * 24., r * 1.2 + uSeed)).b) * smoothstep(0.2, 0.9, r);
    float rime = smoothstep(0.75, 1.15, i1.g * 0.5 + i2.g * 0.4 + n.r * 0.35 + fern * 0.3 + (1. - smoothstep(0.2, 0.6, body)) * 0.5);
    vec3 V = normalize(cameraPosition - W);
    vec3 Nn = normalize(vec3((i2.b - 0.5) * 0.08, 1., (i1.b - 0.5) * 0.08));
    float fr = 0.03 + 0.97 * pow(1. - sat(dot(Nn, V)), 5.);
    float spec = pow(sat(dot(reflect(-V, Nn), uSun)), 300.) * 4.;
    // fractures seen through the surface at two depths
    vec2 par = V.xz / max(V.y, 0.25);
    float deep1 = texture2D(tIce, (wp2 - par * 0.25) * 0.17 + 0.6).r, deep2 = texture2D(tIce, (wp2 - par * 0.7) * 0.11 + 0.2).r;
    vec3 glaze = vec3(0.005, 0.006, 0.01) + vec3(0.03, 0.045, 0.07) * (deep1 * deep1 + deep2 * deep2 * 0.8) * lit + uAmb * vec3(0.7, 0.8, 1.) * fr * 0.3 + uSunCol * spec;
    vec3 c = mix(glaze, vec3(0.4, 0.45, 0.52) * lit, rime * 0.7);
    float front = exp(-sq((r + (n.r - 0.5) * 0.3 - grow + 0.12) * 10.)) * step(grow, 1.1);
    float pulse = 0.6 + 0.4 * sin(r * 12. - uTime * 3. + n.r * 4.);
    c += uC1 * (smoothstep(0.45, 0.9, i1.r) * 0.5 + smoothstep(0.5, 0.95, deep2) * 0.25 + m.b * 0.7 * (1. - r)) * pulse * heat + uC1 * front * 1.2;
    o = vec4(c * a * 0.95, a * 0.95);
  } else if (k == 5) { // fractured ground with light in the cracks
    float s = sat(m.b * 1.3 + m.r * 0.5) * rev;
    float a = sat(s * 1.2 + m.g * 0.6) * 0.9;
    o = vec4(vec3(0.015) * lit * a + tintRamp(smoothstep(0.3, 1., m.b + m.r * 0.5) * heat * 0.9 * (1.2 - r), uC1) * rev, a);
  } else if (k == 6) { // pool of light
    float g = sq(max(1. - r, 0.));
    o = vec4(uC1 * g * g * heat * 0.18 * (0.7 + 0.6 * n.r), 0.);
  } else if (k == 7) { // shock front racing over the ground
    float an = atan(p.y, p.x) / TAU;
    float br = nz(vec2(an * 4. + uSeed, 0.3)).r, st = nz(vec2(an * 12. + uSeed, r * 0.3 - grow)).g;
    float x = r - grow * 0.9 + (br - 0.5) * 0.12;
    float front = exp(-sq(x * 22.)), wake = smoothstep(-0.25, 0., x) * step(x, 0.);
    float h = (front + wake * wake * smoothstep(0.4, 0.9, st) * 0.7) * smoothstep(0.2, 0.7, br + 0.2) * (1. - grow) * edge;
    o = vec4(tintRamp(h * heat * 0.9, uC1), 0.);
  } else if (k == 8) { // glowing furrow along local x
    float along = p.x * 0.5 + 0.5;
    float wob = (nz(vec2(along * 3. + uSeed, 0.5)).r - 0.5) * 0.5;
    float d = abs(p.y + wob) + (n2.r - 0.5) * 0.3;
    float ends = smoothstep(0., 0.06, along) * (1. - smoothstep(grow - 0.05, grow, along)) * (1. - smoothstep(0.94, 1., along));
    float a = (1. - smoothstep(0.3, 0.9, d)) * ends * 0.9;
    float h = (1. - smoothstep(0., 0.25, d)) * (0.3 + n2.b * 0.8) * heat * ends * 0.8;
    vec3 g = uC1.r + uC1.g + uC1.b > 0. ? tintRamp(h * 1.5, uC1) : heatRamp(h * 1.4);
    o = vec4(vec3(0.01) * a + g, a);
  } else if (k == 10) { // whirl of shadow ringed by fire
    float an = atan(p.y, p.x) / TAU;
    vec2 q = rot(uTime * 0.7 + r * 3.) * p;
    float f = nz(q * 0.7 + uSeed).g, f2 = flw(q * 0.9 + uSeed), f3 = nz(q * 1.9).b;
    float arms = 0.5 + 0.5 * sin(an * TAU * 5. + r * 9. - uTime * 4. + f * 3.);
    float rr = r + (f - 0.5) * 0.25;
    float a = (1. - smoothstep(0.7, 0.98, rr + (f2 - 0.5) * 0.15)) * rev * (0.6 + 0.4 * f2);
    float rim = exp(-sq((rr - 0.78) * 14.)) * (0.3 + 1.1 * smoothstep(0.3, 0.8, f2 * 0.6 + f3 * 0.6));
    float vein = smoothstep(0.8, 1.0, arms) * smoothstep(0.5, 1.0, f2 * 0.6 + f3 * 0.6) * smoothstep(0.2, 0.5, r) * (1. - smoothstep(0.75, 0.85, r));
    float h = (rim * 0.55 + vein * 0.6) * heat * rev * edge;
    o = vec4(vec3(0.008, 0.007, 0.01) * (0.5 + f2) * a + heatRamp(h) * smoothstep(0.1, 0.4, h), a * 0.92);
  } else { // broad shadow cast over everything beneath
    float a = (1. - smoothstep(0.3, 1., r + (n.r - 0.5) * 0.3)) * heat;
    o = vec4(uC1 * a, a);
  }
  o *= uA * recv;
  gl_FragColor = vec4(o.rgb * uGain, o.a);
}`,
};
const MK = { scorch: 0, scar: 1, lava: 2, ink: 3, frost: 4, crack: 5, glow: 6, shock: 7, furrow: 8, shade: 9, cinder: 10 } as const;
export interface MarkOpts { c?: C; dur?: number; grow?: number; heat?: number; cool?: number; spin?: number; delay?: number; to?: V3; depth?: number }
/** Lay a mark of radius r. `heat` fades over `cool` seconds (defaults to the mark's life). */
export function mark(K: Kit, kind: keyof typeof MK, at: V3, r: number, o: MarkOpts = {}): Handle | null {
  const g = K.ground(at), dur = o.dur ?? 6, grow = o.grow ?? 0.3, heat = o.heat ?? 1, cool = o.cool ?? dur * 0.7;
  const k = MK[kind];
  let s = v3(r, o.depth ?? Math.max(4, r * 0.35), r), yaw = rnd(0, TAU), c = g;
  if (o.to) { const b = K.ground(o.to); c = g.clone().lerp(b, 0.5); s = v3(g.distanceTo(b) / 2, Math.max(4, Math.abs(g.y - b.y)), r); yaw = Math.atan2(-(b.z - g.z), b.x - g.x); }
  const h = K.project(MARK, {
    p: c, s, c: o.c, dur, delay: o.delay, fin: 0.03, fout: k === 6 ? dur : k === 7 ? 0.01 : Math.min(2.5, dur * 0.4), P: [k, 0, heat, o.spin ?? 0],
    tick: (m, u, _dt, t) => {
      m.u.uP.value.y = k === 7 ? out3(u) : k === 8 ? sat(t / grow) * 1.06 : (grow > 0 ? out3(t / grow) : 1) * 1.3;
      m.u.uP.value.z = k === 6 || k === 7 || k === 9 ? heat : heat * (1 - sat(t / cool)) ** 1.3;
    },
  });
  if (h) { h.m.rotation.y = yaw; if (k === 9) h.m.u.uP.value.z = heat; }
  return h;
}

// ---------- raymarched volumes ----------
/**
 * Builds a volume shader. `field` defines `vec2 field(vec3 p)` returning (density, heat) in local
 * metres relative to the volume origin. Lighting is derived here and `light` may adjust `c` and `em`.
 */
export function volumeDef(field: string, steps = 40, light = ''): Def {
  return {
    geo: BOX, vs: PROJ_VS,
    fs: HEAD + /* glsl */ `
uniform mat4 uInvVP; uniform vec2 uRes; varying vec3 vC; varying vec3 vAx; varying vec3 vExt;
float n3(vec3 p){ vec3 i = floor(p), f = fract(p); f = f * f * (3. - 2. * f); vec2 uv = i.xy + vec2(37., 17.) * i.z + f.xy; return mix(textureLod(tNoise, uv * 0.031, 0.).r, textureLod(tNoise, (uv + vec2(37., 17.)) * 0.031, 0.).r, f.z); }
// cheaper pseudo-3D noise from two scrolling slices
float pn(vec3 p){ return (textureLod(tNoise, p.xz + p.y * vec2(0.37, 0.61), 0.).r + textureLod(tNoise, p.xy * 0.83 + p.z * vec2(0.53, -0.29), 0.).g - 1.) * 0.75 + 0.5; }
${field}
void main(){
  vec2 suv = gl_FragCoord.xy / uRes; float dz = textureLod(tDepth, suv, 0.).r;
  vec4 wp = uInvVP * vec4(suv * 2. - 1., min(dz, 0.99999) * 2. - 1., 1.); vec3 W = wp.xyz / wp.w;
  vec3 ro = cameraPosition - vC, rd = W - cameraPosition; float far = length(rd); rd /= far; if (dz >= 1.) far = 1e5;
  vec3 inv = 1. / (rd + vec3(1e-6)); vec3 t0 = (-vExt - ro) * inv, t1 = (vExt - ro) * inv;
  vec3 tn = min(t0, t1), tf = max(t0, t1);
  float a = max(max(max(tn.x, tn.y), tn.z), 0.), b = min(min(min(tf.x, tf.y), tf.z), far);
  if (b <= a) discard;
  float dt = max((b - a) / float(${steps}), vExt.x / float(${steps}));
  float j = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  float t = a + dt * j;
  vec3 acc = vec3(0.); float T = 1.;
  float ph = 0.6 + 0.8 * pow(sat(dot(rd, uSun)), 4.);
  for (int i = 0; i < ${steps}; i++) {
    vec3 p = ro + rd * t; t += dt;
    vec2 f = field(p);
    if (f.x <= 0.002 && f.y <= 0.002) continue;
    float d = max(f.x, 0.);
    float ls = field(p + uSun * vExt.x * 0.1).x;
    float sh = exp(-max(ls, 0.) * vExt.x * 0.3);
    float amb = 0.5 + 0.5 * sat(p.y / vExt.y * 0.5 + 0.5);
    vec3 c = uC1 * (uAmb * amb + uSunCol * sh * ph * 1.5);
    vec3 em = uC2.r + uC2.g + uC2.b > 0. ? tintRamp(f.y, uC2) : heatRamp(f.y);
    ${light}
    float al = 1. - exp(-d * dt);
    acc += T * (c * al + em * al * 2.2);
    T *= 1. - al;
    if (T < 0.03) break;
  }
  gl_FragColor = vec4(acc * uGain, 1. - T) * uA;
}`,
  };
}

// ---------- lightning ----------
/** Fractal midpoint displacement. */
export function jag(a: V3, b: V3, rough = 0.18, depth = 6): V3[] {
  let pts = [a.clone(), b.clone()];
  let amp = a.distanceTo(b) * rough;
  for (let d = 0; d < depth; d++) {
    const nx: V3[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) nx.push(pts[i - 1].clone().lerp(pts[i], rnd(0.4, 0.6)).addScaledVector(dir3(), amp * rnd(0.3, 1)), pts[i]);
    pts = nx; amp *= 0.52;
  }
  return pts;
}
export interface BoltOpts { c?: C; w?: number; life?: number; branches?: number; rough?: number; a?: number; reroll?: number; delay?: number }
export const VOLT = rgb(0x3a5cff);
/** A channel that holds its shape and restrikes, with tapering forks. */
export function bolt(K: Kit, a: V3, b: V3, o: BoltOpts = {}): Task {
  const A = a.clone(), B = b.clone(), L = A.distanceTo(B), w = o.w ?? 0.3, c = o.c ?? VOLT, rough = o.rough ?? 0.16;
  const depth = L > 30 ? 7 : L > 8 ? 6 : L > 2 ? 5 : 4;
  let paths: { p: V3[]; w: number; main: boolean }[] = [];
  const build = () => {
    const main = jag(A, B, rough, depth); paths = [{ p: main, w: 1, main: true }];
    const d = B.clone().sub(A).normalize();
    for (let i = K.n(o.branches ?? 3); i > 0; i--) {
      const s = main[Math.floor(rnd(0.1, 0.8) * main.length)], len = L * rnd(0.15, 0.4);
      const bd = d.clone().addScaledVector(dir3(), 0.9).normalize();
      const br = jag(s, s.clone().addScaledVector(bd, len), rough * 1.3, Math.max(3, depth - 2));
      paths.push({ p: br, w: 0.55, main: false });
      if (L > 15) { const s2 = br[br.length >> 1]; paths.push({ p: jag(s2, s2.clone().addScaledVector(bd.clone().addScaledVector(dir3(), 1).normalize(), len * 0.45), 0.25, 3), w: 0.3, main: false }); }
    }
  };
  build();
  let next = o.reroll ?? 1e9, flick = 1, ft = 0;
  return K.run(o.life ?? 0.3, (u, dt) => {
    if ((next -= dt) <= 0) { next = o.reroll!; build(); }
    if ((ft -= dt) <= 0) { ft = 0.035; flick = rnd(0.45, 1.15); }
    const al = (o.a ?? 1) * (1 - u) ** 0.7 * flick;
    for (const p of paths) {
      if (p.main) K.strip(p.p, { k: 'bolt', c, w: (f) => w * (0.75 + 0.25 * Math.sin(f * 3.14)) * (1 - u * 0.4), a: al });
      else K.strip(p.p, { k: 'bolt', c, w: (f) => w * p.w * (1 - f * 0.85), a: (f) => al * (1 - f) * (1 - u) });
    }
  }, undefined, o.delay);
}

// ---------- bursts ----------
export function sparks(K: Kit, p: V3, c: C, n: number, speed: number, o: { dir?: V3; spread?: number; life?: number; s?: number; grav?: number; up?: number } = {}) {
  for (let i = K.n(n); i > 0; i--) {
    const d = dir3(); if (o.dir) d.multiplyScalar(o.spread ?? 0.7).add(o.dir).normalize(); if (o.up) d.y = Math.abs(d.y) * o.up + d.y * (1 - o.up);
    const s = (o.s ?? 0.025) * rnd(0.6, 1.4);
    K.emit({ k: 'spark', p, v: d.multiplyScalar(speed * rnd(0.25, 1.2)), s, s1: s * 0.5, c, life: (o.life ?? 0.7) * rnd(0.4, 1.3), grav: o.grav ?? 14, drag: 1.4, stretch: 0.03 });
  }
}
export function embers(K: Kit, p: V3, c: C, n: number, speed: number, r = 0.5, life = 1.8) {
  for (let i = K.n(n); i > 0; i--) K.emit({ k: 'ember', p: p.clone().addScaledVector(dir3(), r * Math.random()), v: dir3().multiplyScalar(speed * rnd(0.2, 1)), s: rnd(0.04, 0.1), c, life: life * rnd(0.5, 1.3), drag: 1.5, grav: -1, turb: 1.2 });
}
export function flash(K: Kit, p: V3, c: C, s: number, life = 0.2, heat = 2) { s = Math.min(s, 14); K.emit({ k: 'glow', p, s, s1: s * 1.2, c, life, heat: heat * 0.7 }); }

export interface PuffOpts { c?: C; g?: C; heat?: number; a?: number; life?: number; grow?: number; r?: number; up?: number; flat?: boolean; dir?: V3; spread?: number; drag?: number; grav?: number; k?: 'dust' | 'wisp'; delay?: number; f0?: number; f1?: number }
export function puff(K: Kit, p: V3, n: number, s: number, speed: number, o: PuffOpts = {}) {
  for (let i = K.n(n); i > 0; i--) {
    const d = dir3(); if (o.flat) { d.y = rnd(0, 0.15); d.normalize(); }
    if (o.dir) d.multiplyScalar(o.spread ?? 0.6).add(o.dir).normalize();
    const q = o.r ? p.clone().addScaledVector(d, o.r * Math.random()) : p;
    const v = d.multiplyScalar(speed * rnd(0.4, 1.2)); v.y += o.up ?? 0;
    const sz = s * rnd(0.7, 1.3);
    K.emit({ k: o.k ?? 'dust', p: q, v, s: sz, s1: sz * (o.grow ?? 1.8), c: o.c ?? DUSTC, g: o.g, heat: o.heat ?? 1, a: o.a ?? 0.8, life: (o.life ?? 1.8) * rnd(0.7, 1.3), drag: o.drag ?? 2.5, grav: o.grav ?? -0.4, spin: rnd(-0.4, 0.4), delay: o.delay, f0: o.f0 ?? 0.05, f1: o.f1 ?? 0.85 });
  }
}
/** Rolling wall of dust or smoke expanding over the ground. */
export function surge(K: Kit, g: V3, r: number, n: number, o: PuffOpts = {}) {
  const cnt = K.n(n);
  for (let i = 0; i < cnt; i++) {
    const a = (i / cnt) * TAU + rnd(-0.2, 0.2), s = (r * 0.16 + 0.4) * rnd(0.7, 1.3);
    K.emit({ k: o.k ?? 'dust', p: ring(g, r * 0.2, a, s * 0.5), v: v3(Math.cos(a), 0.05, Math.sin(a)).multiplyScalar(r * rnd(1.8, 2.8)), s, s1: s * (o.grow ?? 2.2), c: o.c ?? DUSTC, g: o.g, heat: o.heat, a: o.a ?? 0.6, life: (o.life ?? 2.2) * rnd(0.7, 1.3), drag: 3, grav: -0.3, spin: rnd(-0.5, 0.5), delay: o.delay, f0: 0.1, f1: 0.9 });
  }
}
export function chips(K: Kit, p: V3, n: number, speed: number, c: C = ASH, g?: C, s = 0.08) {
  for (let i = K.n(n); i > 0; i--) { const d = dir3(); d.y = Math.abs(d.y) + 0.3; K.emit({ k: 'chip', p, v: d.normalize().multiplyScalar(speed * rnd(0.4, 1.2)), s: s * rnd(0.5, 1.6), c, g, heat: 2, life: rnd(0.8, 1.6), grav: 18, drag: 0.4, spin: 8 }); }
}
/** Burning fragments arcing out and trailing smoke. */
export function ejecta(K: Kit, p: V3, n: number, speed: number, c: C, s = 1, floor = p.y - 1) {
  for (let i = K.n(n); i > 0; i--) {
    const v = dir3(); v.y = Math.abs(v.y) + 0.4; v.normalize().multiplyScalar(speed * rnd(0.6, 1.2));
    const q = p.clone(), pts: V3[] = []; let acc = 0;
    K.run(rnd(0.7, 1.4), (u, dt) => {
      v.y -= 16 * dt; q.addScaledVector(v, dt); pts.unshift(q.clone()); if (pts.length > 10) pts.pop();
      K.strip(pts, { k: 'energy', c, w: (f) => 0.16 * s * (1 - f), a: 0.9 * (1 - u), scroll: 3 });
      if ((acc += dt) > 0.05) { acc = 0; K.emit({ k: 'wisp', p: q, v: v.clone().multiplyScalar(0.1), s: 0.35 * s, s1: 1.1 * s, c: SOOT, a: 0.35, life: rnd(0.6, 1), stretch: 0.05, drag: 2 }); }
      return q.y > floor;
    });
  }
}

export const FIRE = rgb(0xff7a2a);
/** Layered explosion. Omit `tint` for natural fire. */
export function explode(K: Kit, p: V3, r: number, o: { tint?: C; light?: number; minor?: boolean; smoke?: C; ground?: boolean; life?: number } = {}) {
  const g = K.ground(p), grounded = o.ground ?? p.y - g.y < r * 0.8;
  const c = grounded ? v3(p.x, Math.max(p.y, g.y + r * 0.45), p.z) : p.clone();
  const col = o.tint ?? FIRE, sm = o.smoke ?? SOOT, life = (1.6 + Math.min(r, 16) * 0.12) * (o.life ?? 1);
  if (!o.minor) flash(K, c, col, r * 2.2, 0.25, 1.5);
  K.emit({ k: 'blast', p: c, v: v3(0, r * 0.3, 0), s: r * 0.9, s1: r * 1.45, c: sm, g: o.tint, heat: 1.3, life, drag: 1 });
  const lobes = o.minor ? 1 : Math.round(2 + Math.min(5, r * 0.4));
  for (let i = 0; i < lobes; i++) {
    const d = dir3(); if (grounded) d.y = Math.abs(d.y) * 0.8; d.normalize(); const s = r * rnd(0.45, 0.7);
    K.emit({ k: 'blast', p: c.clone().addScaledVector(d, r * 0.35), v: d.multiplyScalar(r * rnd(1, 1.8)), s: s * 0.8, s1: s * 1.5, c: sm, g: o.tint, heat: 1.2, life: life * rnd(0.7, 1.1), drag: 2.5, delay: rnd(0.02, 0.2) });
  }
  const R = Math.min(r, 14);
  sparks(K, c, col, (o.minor ? 10 : 30) + R * 5, 12 + R * 2, { up: grounded ? 1 : 0, s: 0.025 + R * 0.004, life: 1 });
  if (o.minor) return;
  embers(K, c, col, 10 + R * 3, R * 1.5, R * 0.5);
  ejecta(K, c, 3 + R * 0.4, 10 + R, col, 0.6 + R * 0.08, g.y);
  if (grounded) {
    surge(K, g, R * 1.3, 10 + R, { c: DUSTC, a: 0.45, g: col, heat: 0.4 });
    mark(K, 'scorch', g, R * 1.3, { c: o.tint, dur: 8, cool: 4 });
    mark(K, 'shock', g, R * 2.4, { c: col, dur: 0.5, heat: 0.8 });
    chips(K, g, 10 + R * 2, 8 + R, ASH, col);
  }
  K.light(up(c, 1), o.light ?? col, 2 + R * 0.2, 12 + R * 2.5, 0.6 + R * 0.05);
}

// ---------- sweeps and trails ----------
/** Crescent swept around `c`, bulging toward `fwd`. */
export function slash(K: Kit, c: V3, fwd: V3, r: number, o: { c: C; c2?: C; dark?: boolean; w?: number; span?: number; roll?: number; life?: number; delay?: number }) {
  const C0 = c.clone(), f = fwd.clone().normalize(); const [x] = basis(f);
  x.applyAxisAngle(f, o.roll ?? rnd(-1.2, 1.2)); if (Math.random() < 0.5) x.negate();
  const span = o.span ?? 2.6, w = o.w ?? r * 0.3, seed = Math.random(), N = 24;
  const pts = Array.from({ length: N + 1 }, () => v3()), sides = Array.from({ length: N + 1 }, () => v3());
  return K.run(o.life ?? 0.35, (u) => {
    const head = out3(u * 2.2), tail = sat(u * 1.5 - 0.5) * 0.97;
    for (let i = 0; i <= N; i++) {
      const an = (tail + (Math.max(head, tail + 0.03) - tail) * (i / N) - 0.5) * span;
      sides[i].copy(f).multiplyScalar(Math.cos(an)).addScaledVector(x, Math.sin(an));
      pts[i].copy(C0).addScaledVector(sides[i], r * (0.85 + u * 0.3));
    }
    K.strip(pts, { k: o.dark ? 'cut' : 'slash', c: o.c, c2: o.c2, sides, seed, w: (t) => w * Math.sin(Math.PI * t) ** 0.7 + 0.01, a: 1 - u * u });
  }, undefined, o.delay);
}
/** A straight gash hanging in the air, opening fast and closing slowly. */
export function gash(K: Kit, c: V3, len: number, o: { c: C; c2?: C; dark?: boolean; w?: number; life?: number; roll?: number; delay?: number }) {
  const toC = flatDir(c, K.cam), [x, y] = basis(toC), roll = o.roll ?? rnd(-1.3, 1.3);
  const d = x.clone().multiplyScalar(Math.cos(roll)).addScaledVector(y, Math.sin(roll));
  const bend = v3().crossVectors(d, toC).multiplyScalar(len * rnd(-0.12, 0.12));
  const pts = Array.from({ length: 17 }, (_, i) => { const t = i / 16 - 0.5; return c.clone().addScaledVector(d, t * len).addScaledVector(bend, 1 - 4 * t * t); });
  const w = o.w ?? len * 0.08, seed = Math.random();
  return K.run(o.life ?? 0.5, (u) => {
    const n = Math.max(2, Math.ceil(17 * out3(u * 5)));
    const k = (1 - u) ** 1.5;
    K.strip(pts, { k: o.dark ? 'ink' : 'energy', c: o.c, c2: o.c2, seed, scroll: 2, w: (t) => w * Math.sin(Math.PI * t) * (0.3 + k), a: Math.min(1, k * 2) }, n);
    K.strip(pts, { k: 'bolt', c: o.c2 ?? o.c, w: (t) => w * 0.5 * Math.sin(Math.PI * t) * k, a: k }, n);
  }, undefined, o.delay);
}

export interface Trail { push(p: V3): void; stop(): void }
export function trail(K: Kit, s: Strip, life = 0.4): Trail {
  const pts: V3[] = [], age: number[] = []; let on = true, idle = 0;
  const w = typeof s.w === 'number' ? s.w : 0.5, a = typeof s.a === 'number' ? s.a : 1, seed = s.seed ?? Math.random();
  K.run(Infinity, (_u, dt) => {
    idle += dt; if (idle > 0.5) on = false;
    for (let i = 0; i < age.length; i++) age[i] += dt;
    while (age.length && age[age.length - 1] > life) { age.pop(); pts.pop(); }
    const n = pts.length;
    if (n > 1) K.strip(pts, { ...s, seed, w: (f) => w * (1 - age[Math.round(f * (n - 1))] / life) + 0.005, a: (f) => a * (1 - age[Math.round(f * (n - 1))] / life) });
    return on || n > 0;
  });
  return { push: (p) => { idle = 0; pts.unshift(p.clone()); age.unshift(0); if (pts.length > 60) { pts.pop(); age.pop(); } }, stop: () => { on = false; } };
}
export const seg = (a: V3, b: V3, n = 12) => Array.from({ length: n + 1 }, (_, i) => a.clone().lerp(b, i / n));

/** Straight beam with a fibrous body and optional helical strands. */
export function beam(K: Kit, a: V3, b: V3, w: number, c: C, life = 0.4, o: { strands?: number; k?: Strip['k']; c2?: C; delay?: number } = {}) {
  const L = a.distanceTo(b); if (L < 0.1) return;
  const d = b.clone().sub(a).normalize(), [x, y] = basis(d), pts = seg(a, b, 16), seed = Math.random();
  const ns = o.strands ?? 2, hel = Array.from({ length: 48 }, () => v3());
  return K.run(life, (u, _dt, t) => {
    const k = u < 0.12 ? 0.5 + u * 6 : 1.22 * (1 - (u - 0.12) / 0.88) ** 1.4, al = 1 - u * u;
    K.strip(pts, { k: o.k ?? 'energy', c, c2: o.c2, w: (f) => w * k * (0.6 + 0.4 * sat(f * 5)), a: al, seed, scroll: 3, scale: 1 + w });
    if (!o.k) K.strip(pts, { k: 'glow', c, w: w * 3 * k, a: al * 0.25 });
    for (let s = 0; s < ns; s++) {
      for (let i = 0; i < 48; i++) { const f = i / 47, an = f * L * 0.6 - t * 14 + s * 3.1 + Math.sin(f * 9 + s) ; const rr = w * (0.7 + u * 1.5) * (0.7 + 0.3 * Math.sin(f * 13 + s * 2)); hel[i].lerpVectors(a, b, f).addScaledVector(x, Math.cos(an) * rr).addScaledVector(y, Math.sin(an) * rr); }
      K.strip(hel, { k: 'bolt', c: o.c2 ?? c, w: w * 0.18, a: (f) => al * 0.7 * Math.sin(f * 3.14) });
    }
  }, undefined, o.delay);
}

// ---------- light bursts ----------
/** Starburst of light with an expanding shell. */
const NOVA: Def = {
  geo: () => new THREE.PlaneGeometry(2, 2), vs: BILL_VS, order: 13,
  fs: frag(/* glsl */ `
  vec2 p = vUv * 2. - 1.; float r = length(p); if (r > 1.) discard;
  vec2 dir = p / max(r, 1e-3); float an = atan(p.y, p.x) / TAU;
  float e = 1. - pow(1. - uT, 3.), k = (1. - uT) * (1. - uT);
  float s1 = nz(dir * 0.7 + uSeed).r, s2 = flw(vec2(r * 0.5 - e * 0.8, an * 6. + uSeed)), s3 = nz(vec2(r * 0.8 - e, an * 9.)).b;
  float rays = smoothstep(0.45, 0.95, s2 * 0.7 + s3 * 0.5) * exp(-r / (0.08 + s1 * s1 * 0.7 * (0.3 + e)));
  float shell = exp(-sq((r - e * 0.85 + (s1 - 0.5) * 0.2) * 14.)) * smoothstep(0.35, 0.9, s2 + s1 * 0.3);
  float core = exp(-r * (7. + e * 14.)) * 3.;
  float star = (exp(-abs(p.y) * 40.) * exp(-abs(p.x) * 3.) + exp(-abs(p.x) * 50.) * exp(-abs(p.y) * 5.) * 0.6) * k;
  float h = (rays * 1.6 + shell * 1.2 + core + star * 1.5) * k * uP.x * (1. - smoothstep(0.7, 1., r)) * softZ(1.5);
  o = vec4(tintRamp(h * 1.3, uC1), sat(h) * 0.35);`),
};
export function nova(K: Kit, p: V3, c: C, r: number, life = 0.6, heat = 1, delay = 0) {
  return K.mesh(NOVA, { p, s: r, c, dur: life, fin: 0.02, fout: 0.1, delay, P: [heat, 0, 0, r * 0.3] });
}

/** Wall of pressure racing outward over the ground, torn into streaks. */
const DOME: Def = {
  geo: () => new THREE.SphereGeometry(1, 64, 12, 0, TAU, Math.PI * 0.15, Math.PI * 0.35), side: THREE.DoubleSide,
  fs: frag(/* glsl */ `
  float y = vUv.y;
  float f1 = flw(vec2(y * 1.2 - uT * 2., vUv.x * 10. + uSeed)), f2 = nz(vec2(vUv.x * 6. + uSeed, y * 0.8 - uT)).r, f3 = nz(vec2(vUv.x * 16., y * 2. - uT * 2.)).g;
  float reach = 0.25 + f2 * 0.9;
  float wall = sq(1. - smoothstep(0., reach, y)) * smoothstep(0.45, 1., f1 * 0.7 + f3 * 0.5);
  float lip = exp(-y * 14.) * smoothstep(0.3, 0.7, f2);
  float h = (wall * 1.3 + lip * 0.8) * (1. - uT) * uP.x * softZ(1.) * smoothstep(4., 14., length(cameraPosition - vW));
  o = vec4(tintRamp(h * 1.3, uC1), sat(h) * 0.25);`),
};
export function dome(K: Kit, g: V3, c: C, r: number, life = 0.7, flat = 0.6, heat = 1, delay = 0) {
  return K.mesh(DOME, { p: g, s: 0.1, c, dur: life, fin: 0.02, fout: 0.1, delay, P: [heat, 0, 0, 0], tick: (m, u) => { const s = r * (0.3 + 0.7 * out3(u)); m.scale.set(s, s * flat, s); } });
}

// ---------- world interaction ----------
let claims = 0;
export interface CalmOpts { dust?: number; fire?: number; debris?: number; slabs?: number; id?: string }
export const CLEAN: CalmOpts = { dust: 0.12, fire: 0.08, debris: 0.2, slabs: 0.15 };
/**
 * Thins the dust, fire and debris the destruction module throws up around an effect. Call before
 * the damage that causes it. Returns an id that moves or refreshes the same zone.
 */
export function calm(K: Kit, at: V3, radius: number, duration = 6, o: CalmOpts = {}) {
  const id = o.id ?? `synfx.calm${++claims}`;
  if (K.engine) K.ctx.events?.emitAny?.('destruction:calm', { point: at.clone(), radius, duration, ...o, id });
  return id;
}

/**
 * Tells the destruction module that this effect draws its own ground damage here, so repeated
 * blasts don't bury it under generic crater dust. Building damage is unaffected.
 */
export function claimGround(K: Kit, at: V3, r: number, dur: number, depth = 0.5) {
  if (!K.engine) return () => {};
  const id = `synfx.${++claims}`, ev = K.ctx.events;
  ev?.emitAny?.('ground:cut', { id, x: at.x, z: at.z, r, shape: 'pit', depth, scorch: 0.3, duration: dur });
  return () => ev?.emitAny?.('ground:cut', { id, x: at.x, z: at.z, r: 0, duration: 0 });
}
const beds = new WeakMap<Kit, { x: number; z: number; r: number; until: number }[]>();
/**
 * Opens one shallow rubble bed under an effect that strikes the same ground again and again, so
 * each strike doesn't dig another crater and bury the effect. Building damage is unaffected.
 */
export function bed(K: Kit, at: V3, r: number, dur = 14, scorch = 0.5) {
  if (!K.engine) return;
  const list = (beds.get(K) ?? []).filter((b) => b.until > K.time); beds.set(K, list);
  if (list.some((b) => Math.hypot(b.x - at.x, b.z - at.z) < b.r * 0.8)) return;
  if (list.length >= 10) return;
  list.push({ x: at.x, z: at.z, r, until: K.time + dur - 1 });
  K.ctx.events?.emitAny?.('ground:cut', { id: `synfx.${++claims}`, x: at.x, z: at.z, r, shape: 'bed', depth: 0.3, collide: false, debris: false, scorch, duration: dur });
}
/** Run one impact without its generic ground dust and fire, for effects that draw their own. */
export function quietImpact(K: Kit, at: V3, fn: () => void) {
  const off = claimGround(K, at, 0.3, 0.1, 0.1);
  try { fn(); } finally { off(); }
}
