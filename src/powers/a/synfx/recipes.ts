import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import { DUST, HUE, P, R, S, SIM, SOOT, VAPOR, type SynFx, type Task, type Trail } from './core';
import { TAU, UP, V, dir3, in3, mix, out3, pick, polar, rr, sat, shader, smooth, type Hue } from './glsl';
import { BOOMS, FIRES, type SimId, type SimOpts } from './sims';

const up = (p: Vec3, h: number) => V(p.x, p.y + h, p.z);
const _v = V(), _p = V();
const ALB = new THREE.Color(0.42, 0.38, 0.34), CHAR = new THREE.Color(0.02, 0.018, 0.016);

/** The same feedback the stock effects give, so timing and sound stay as they were. */
export function quakeFeel(fx: SynFx, g: Vec3, r: number, power = Math.min(1, 0.2 + r / 20), slabs = true) {
  const b = fx.base;
  b.shake(power, 0.25 + power * 0.6); b.wave(g, power * 0.45, 0.45, r * 1.5);
  if (r > 10) b.screen?.hitStop(0.04 + power * 0.05);
  b.sfx(r > 14 ? 'explosion.large' : r > 6 ? 'impact.heavy' : 'impact.medium', g, 0.6 + power * 0.4);
  // The crater cuts real ground, so it keeps the stock quake's size and lifetime. Its slabs can be hidden.
  const at = fx.ground(g);
  if (fx.ctx.world?.isWater?.(at.x, at.z)) fx.ph.splash(at, r);
  else fx.ph.crater(at, Math.max(1.6, Math.min(14, r * 0.55)), { life: 8 + r * 0.4, heave: 1.2 }).group.visible = slabs;
}
export function boomFeel(fx: SynFx, at: Vec3, r: number) {
  fx.base.shake(Math.min(1, 0.15 + r / 15), 0.4); fx.base.wave(at, r / 20, 0.45, r * 2);
  fx.base.sfx(r > 7 ? 'explosion.large' : 'explosion.small', at);
}

/** Glowing fractures or burn marks that cool over time. */
export function mark(fx: SynFx, at: Vec3, r: number, h: Hue | null, o: { life?: number; heat?: number; cool?: number; burn?: boolean; pulse?: number; occ?: number; reveal?: number; hold?: number; delay?: number } = {}) {
  const life = o.life ?? 6, heat = (o.heat ?? 1) * 1.15, cool = o.cool ?? life * 0.6, hold = o.hold ?? 0, rev = o.reveal ?? 0.25;
  return fx.decal('mark', at, r, { h: h ?? undefined, heat: h ? heat : 0, occ: o.occ ?? 0.8, alb: CHAR, x: [o.burn ? 1 : 0, 0, o.pulse ?? 0, 0] }, life, (s, k, t) => {
    s.x.y = out3(t / rev) * 1.25;
    s.heat = h ? heat * (t < hold ? 1 : Math.max(0, 1 - (t - hold) / cool) ** 1.5) : 0;
    s.a = Math.min(1, (1 - k) * life / 1.5);
  }, o.delay);
}
export function pool(fx: SynFx, at: Vec3, r: number, h: Hue, life: number, o: { heat?: number; occ?: number; alb?: THREE.Color } = {}) {
  const heat = o.heat ?? 1;
  return fx.decal('pool', at, r, { h, heat, occ: o.occ ?? 0.9, alb: o.alb ?? CHAR }, life, (s, k, t) => { s.a = Math.min(1, t * 5, (1 - k) * 4); s.heat = heat * (1 - smooth(0.5, 1, k) * 0.8); });
}
/** Front racing over the ground. */
export function wave(fx: SynFx, at: Vec3, r: number, h: Hue | null, o: { life?: number; heat?: number; occ?: number; alb?: THREE.ColorRepresentation; delay?: number } = {}) {
  return fx.decal('wave', at, r, { h: h ?? undefined, heat: o.heat ?? (h ? 1.1 : 0), occ: o.occ ?? 0.35, alb: o.alb ?? ALB }, o.life ?? 0.7, (s, k) => { s.k = k; }, o.delay);
}
export function shell(fx: SynFx, at: Vec3, r: number, h: Hue, o: { life?: number; r0?: number; fill?: number; rim?: number; heat?: number; occ?: number; flat?: number; delay?: number } = {}) {
  return fx.temp('shell', { h, at, heat: (o.heat ?? 1) * 1.1, occ: o.occ ?? 0.15, x: [o.rim ?? 1.8, o.fill ?? 0.25, 0, 0], soft: r * 0.15 }, o.life ?? 0.5, (s, k) => {
    const q = mix(o.r0 ?? r * 0.15, r, out3(k)); s.s(q, q * (o.flat ?? 1), q); s.k = k; s.a = 1 - k * k;
  }, o.delay);
}
/** Wall of dust or energy thrown outward. */
export function wall(fx: SynFx, at: Vec3, r: number, hgt: number, h: Hue | null, o: { life?: number; r0?: number; heat?: number; occ?: number; alb?: THREE.ColorRepresentation; delay?: number } = {}) {
  return fx.temp('wall', { h: h ?? undefined, at, heat: o.heat ?? (h ? 1 : 0), occ: o.occ ?? 0.6, alb: o.alb ?? ALB, soft: hgt * 0.5 }, o.life ?? 0.9, (s, k) => {
    const q = mix(o.r0 ?? r * 0.2, r, out3(k)); s.s(q, hgt * (0.5 + out3(k) * 0.7), q); s.k = k * 0.8; s.a = Math.min(1, k * 10) * (1 - k);
  }, o.delay);
}
export function column(fx: SynFx, at: Vec3, r: number, hgt: number, h: Hue | null, o: { life?: number; heat?: number; occ?: number; scroll?: number; twist?: number; taper?: number; dens?: number; alb?: THREE.ColorRepresentation; delay?: number } = {}) {
  return fx.temp('column', { h: h ?? undefined, at, heat: o.heat ?? (h ? 1.2 : 0), occ: o.occ ?? 0.3, alb: o.alb ?? ALB, soft: r, x: [o.scroll ?? 2, o.twist ?? 0.5, o.taper ?? 1.2, o.dens ?? 1.6] }, o.life ?? 0.8, (s, k) => {
    const q = r * (0.5 + out3(k * 4) * 0.6); s.s(q, hgt * (0.3 + out3(k * 3) * 0.7), q); s.k = k; s.a = 1 - in3(k);
  }, o.delay);
}
/** Angle on the ground pointing away from the camera. */
export const away = (fx: SynFx, at: Vec3) => (Math.hypot(at.x - fx.cam.x, at.z - fx.cam.z) < 12 ? fx.heading() : Math.atan2(at.z - fx.cam.z, at.x - fx.cam.x));
/** Pick an angle around `at`, favouring the side the player is looking at when `at` is under the hero. */
export function around(fx: SynFx, at: Vec3, i: number, n: number, r: number) {
  const near = Math.hypot(at.x - fx.cam.x, at.z - fx.cam.z) < r + 8;
  return near ? away(fx, at) + ((i + rr(0.1, 0.9)) / n - 0.5) * 4.2 : (i / n) * TAU + rr(-0.3, 0.3);
}

/** Jagged fissure running from `a` along `dir`. */
export function rift(fx: SynFx, a: Vec3, dir: Vec3, len: number, w: number, h: Hue | null, o: { life?: number; heat?: number; cool?: number; reveal?: number; delay?: number; hold?: number } = {}) {
  const life = o.life ?? 8, heat = o.heat ?? 1.1, cool = o.cool ?? 3, hold = o.hold ?? 0.3, half = len / 2, W = Math.max(w * 4, 1.5);
  const c = a.clone().addScaledVector(dir, half);
  return fx.decal('rift', c, half, { h: h ?? undefined, heat, occ: 0.8, alb: CHAR, x: [0, (w * 0.6) / W, 0, 0] }, life, (s, k, t) => {
    s.x.x = (t / (o.reveal ?? 0.4)) * 1.1; s.heat = h ? heat * Math.max(0, 1 - Math.max(0, t - hold) / cool) ** 1.5 : 0; s.a = Math.min(1, ((1 - k) * life) / 1.5);
  }, o.delay, dir, W / half);
}
/** Crisp shock front expanding in the plane of `n`. */
export function shock(fx: SynFx, at: Vec3, r: number, h: Hue | null, o: { life?: number; n?: Vec3; heat?: number; occ?: number; alb?: THREE.ColorRepresentation; delay?: number; r0?: number } = {}) {
  const t = fx.temp('shock', { h: h ?? undefined, at, heat: o.heat ?? (h ? 1.1 : 0), occ: o.occ ?? 0.3, alb: o.alb ?? VAPOR, soft: r * 0.08 }, o.life ?? 0.6, (s, k) => { s.s(mix(o.r0 ?? r * 0.15, r, out3(k))); s.k = k; s.a = 1 - k * k; }, o.delay);
  if (o.n) t.s.face(o.n);
  return t;
}
/** Fire or plasma simulation whose size on screen is capped, so it never fills the view. */
export function fire(fx: SynFx, at: Vec3, size: number, o: SimOpts & { id?: SimId; h?: Hue; cap?: number } = {}) {
  const grow = o.grow ?? 1.3, max = (Math.max(4, at.distanceTo(fx.cam)) * (o.cap ?? 0.3)) / grow;
  return fx.sims.play(o.id ?? pick(FIRES), at, Math.min(size, max), o.h ?? HUE.fire, { life: 1.5, start: 0.05, end: 0.8, heat: 1.05, cool: 0.6, smoke: 0.55, ...o, grow });
}
const SHARD = (() => {
  const a = new THREE.CylinderGeometry(0.8, 1, 0.62, 6, 1, true).translate(0, 0.31, 0).toNonIndexed(), b = new THREE.ConeGeometry(0.8, 0.38, 6, 1, true).translate(0.15, 0.81, 0).toNonIndexed(), out = new THREE.BufferGeometry();
  const pos = [...a.attributes.position.array, ...b.attributes.position.array], edge: number[] = [];
  // distance across each facet, 0 on its long edges and 1 in the middle
  const mid = (i: number) => { const x = (pos[i] + pos[i + 3] + pos[i + 6]) / 3, z = (pos[i + 2] + pos[i + 5] + pos[i + 8]) / 3; return Math.atan2(z, x); };
  for (let i = 0; i < pos.length; i += 9) {
    const tip = i >= a.attributes.position.array.length, cx = tip ? 0.15 : 0, c = mid(i);
    for (let j = i; j < i + 9; j += 3) {
      const d = Math.atan2(pos[j + 2], pos[j] - cx) - c;
      edge.push(tip && pos[j + 1] > 0.9 ? 0 : Math.sign(Math.sin(d)));
    }
  }
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('edge', new THREE.Float32BufferAttribute(edge, 1));
  out.computeVertexNormals(); return out;
})();
/** Cluster of crystal shards thrust out of the ground, lit from within. */
export function crystals(fx: SynFx, at: Vec3, n: number, hgt: number, h: Hue, life: number, delay = 0) {
  const u = { uMid: { value: h.mid }, uDeep: { value: h.deep }, uI: { value: 1 } };
  const mat = shader(`attribute float edge; varying vec3 vN; varying vec3 vW; varying float vY; varying float vS; varying float vE;
void main(){ vec4 w=modelMatrix*instanceMatrix*vec4(position,1.); vW=w.xyz; vY=position.y; vE=edge; vS=instanceMatrix[3].x*.37+instanceMatrix[3].z*.11;
  vN=normalize(mat3(modelMatrix)*mat3(instanceMatrix)*normal); gl_Position=projectionMatrix*viewMatrix*w; }`,
  `uniform vec3 uMid,uDeep; uniform float uI; varying vec3 vN; varying vec3 vW; varying float vY; varying float vS; varying float vE;
void main(){ vec3 N=normalize(vN), Vd=normalize(cameraPosition-vW);
  float fr=pow(1.-abs(dot(N,Vd)),2.), face=fract(sin(dot(floor(N*4.),vec3(12.9,78.2,37.7))+vS)*437.5);
  float across=abs(vE), core=1.-across, rim=smoothstep(.78,1.,across);
  vec3 n=nz(vec2(vE*.12+face,vY*.8-uTime*.35)*.9+vS);
  float vein=smoothstep(.7,.98,n.g);
  float t=(core*core*(1.05-vY*.75)*.8+vein*.35*(1.-vY*.5)+fr*.3+rim*.28+face*.12)*uI;
  vec3 base=uDeep*.06*(uSky+uSunC*max(dot(N,uSun),0.))+uSky*fr*.15+uSunC*pow(max(dot(reflect(-Vd,N),uSun),0.),24.)*1.2;
  gl_FragColor=vec4(fogged(base,length(vW-cameraPosition))+ramp(t,uMid,uDeep)*uGain,1.); OUT; }`, u, { side: THREE.FrontSide });
  mat.transparent = false; mat.depthWrite = true; mat.blending = THREE.NoBlending;
  const mesh = new THREE.InstancedMesh(SHARD, mat, n), M = new THREE.Matrix4(), sc = V();
  const L = Array.from({ length: n }, (_, i) => {
    const a = i * 2.4 + rr(), lean = i ? rr(0.25, 0.8) : 0.1, H = hgt * (i ? rr(0.3, 0.7) : 1);
    return { p: polar(at, i ? hgt * rr(0.08, 0.22) : 0, a, -0.3), q: new THREE.Quaternion().setFromUnitVectors(UP, V(Math.cos(a) * lean, 1, Math.sin(a) * lean).normalize()), H, w: H * rr(0.1, 0.15), d: i * 0.04 };
  });
  mesh.frustumCulled = false; mesh.count = 0; fx.root.add(mesh);
  return fx.anim(life, (k, _dt, t) => {
    mesh.count = n;
    L.forEach((l, i) => { const e = Math.max(0.001, out3((t - l.d) / 0.3) * sat((life - t) / 0.8)); mesh.setMatrixAt(i, M.compose(l.p, l.q, sc.set(l.w * e, l.H * e, l.w * e))); });
    mesh.instanceMatrix.needsUpdate = true;
    u.uI.value = (0.85 + 0.15 * Math.sin(t * 4 + at.x) + Math.max(0, 0.6 - t)) * (1 - k * 0.3);
  }, () => { mesh.removeFromParent(); mesh.dispose(); mat.dispose(); }, delay);
}
/** Arcs of thrown matter, each drawing a tapering streak. */
export function spray(fx: SynFx, at: Vec3, n: number, speed: number, h: Hue | THREE.Color, o: { life?: number; w?: number; r0?: number; el?: [number, number]; arc?: number; grav?: number; a?: number } = {}) {
  const life = o.life ?? 0.9, w = o.w ?? 0.3, a0 = away(fx, at), arc = o.arc ?? 3.6, grav = o.grav ?? 22, el = o.el ?? [0.5, 1.2];
  const air = h instanceof THREE.Color;
  const L = Array.from({ length: Math.max(4, fx.n(n)) }, (_, i) => {
    const a = a0 + rr(-0.5, 0.5) * arc, e = rr(el[0], el[1]), s = speed * rr(0.6, 1.2);
    return { p: polar(at, (o.r0 ?? 1) * rr(0.6, 1.2), a, 0.3), v: V(Math.cos(a) * Math.cos(e) * s, Math.sin(e) * s, Math.sin(a) * Math.cos(e) * s), w: w * rr(0.6, 1.4), i, d: rr(0, 0.12) };
  });
  fx.anim(life, (k, _dt, t) => {
    for (const l of L) {
      const T = Math.max(0, t - l.d), tail = air ? 0.5 : 0.22;
      fx.b.ribbon(fx.path(10, (q, p) => { const u = Math.max(0, T - q * tail); p.copy(l.p).addScaledVector(l.v, u); p.y -= 0.5 * grav * u * u; }),
        (q) => l.w * (air ? 0.5 + q * 1.6 + k : 1 - q * 0.85), h, (q) => (o.a ?? 1) * (1 - q) * (1 - k * k), air ? R.AIR : R.FLOW, { seed: l.i, tile: 0.5 / Math.max(0.3, l.w * 2), speed: 2 });
    }
  });
}

/** Rolling ring of dust that starts outside the hero and keeps clear of the camera. */
export function surge(fx: SynFx, at: Vec3, r: number, o: { n?: number; r0?: number; size?: number; a?: number; life?: number; c?: THREE.Color; lift?: number; heat?: number } = {}) {
  const n = Math.max(6, fx.n(o.n ?? 10 + r)), r0 = o.r0 ?? r * 0.25, sz = o.size ?? Math.min(6, 0.6 + r * 0.13);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rr(-0.2, 0.2), sp = (r - r0) * rr(2, 3.2);
    polar(at, r0 * rr(0.8, 1.2), a, sz * 0.5, _p);
    const vis = fx.clearView(polar(at, r * 0.7, a, 0, _v), 8);
    if (vis < 0.2) continue;
    fx.cloud(_p, sz * rr(0.5, 0.8), { v: _v.set(Math.cos(a) * sp, rr(0.5, 2.5) * (o.lift ?? 1), Math.sin(a) * sp), s1: sz * rr(1.4, 2.2), life: (o.life ?? 2.4) * rr(0.7, 1.3), a: (o.a ?? 0.5) * vis, c: o.c, drag: 2.8, rise: 0.5, floor: at.y, aspect: rr(1.2, 1.6), rot: rr(-0.2, 0.2), spin: rr(-0.2, 0.2), heat: o.heat, burn: 3, delay: rr(0, 0.1) });
  }
}
/** Jets of pulverised ground thrown up and out. */
export function jets(fx: SynFx, at: Vec3, r: number, n: number, o: { power?: number; c?: THREE.Color; r0?: number; heat?: number; size?: number } = {}) {
  const cnt = Math.max(3, fx.n(n)), dark = o.c ?? DUST.clone().multiplyScalar(0.6);
  for (let j = 0; j < cnt; j++) {
    const a = around(fx, at, j, cnt, r), el = rr(0.55, 1.15), sp = (10 + r * 1.8) * (o.power ?? 1) * rr(0.7, 1.2);
    const d = V(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
    const base = polar(at, o.r0 ?? r * 0.25, a, 0.3), sz = o.size ?? 0.5 + r * 0.07;
    for (let i = 0; i < 9; i++) {
      const k = sp * (0.35 + i * 0.1);
      fx.cloud(base, sz * 0.5, { v: _v.copy(d).multiplyScalar(k), s1: sz * (2.2 - i * 0.15), life: rr(0.9, 1.6), a: 0.55, c: dark, drag: 2.6, rise: -2.5, floor: at.y, sim: SIM.BILLOW, heat: o.heat, burn: 2.5 });
    }
  }
}

/** Heavy physical impact centred on the hero, staged so the player can still see it. */
export function quake(fx: SynFx, at: Vec3, r: number, o: { dust?: number; debris?: number; c?: THREE.Color } = {}) {
  const g = fx.ground(at), ph = fx.ph, dk = o.dust ?? 1;
  if (fx.ctx.world?.isWater?.(g.x, g.z)) return;
  ph.cracks(g, Math.min(22, r * 0.9), 10);
  ph.pressure(g, r * 1.4, { ground: true, k: 1, life: 0.6 });
  wave(fx, g, r * 1.2, null, { occ: 0.6, life: 0.7 });
  wall(fx, g, r * 1.1, 1.5 + r * 0.15, null, { occ: 0.35 * dk, life: 1.1, r0: r * 0.4 });
  surge(fx, g, r * 1.1, { n: (12 + r) * dk, r0: r * 0.35, c: o.c, a: 0.45 });
  surge(fx, g, r * 1.5, { n: (4 + r * 0.3) * dk, r0: r * 0.6, c: o.c, a: 0.2, life: 2.6, size: Math.min(5, 1 + r * 0.13) });
  jets(fx, g, r * 0.8, (4 + r * 0.25) * dk, { r0: r * 0.4, size: 0.5 + r * 0.05 });
  const db = o.debris ?? 1;
  ph.chunks(g, (20 + r * 3) * db, 8 + r * 0.6, 0.1 + r * 0.01, { r: r * 0.4, trails: 0.03, slabs: 0.1 });
  ph.chunks(g, (4 + r * 0.25) * db, 10 + r * 0.4, 0.2 + r * 0.015, { r: r * 0.4, trails: 0.15, slabs: 0.4, even: true, up: 3 });
  ph.grit(g, 40 + r * 4, 12 + r);
  ph.airStreaks(up(g, 0.6), null, 30 + r * 2, 30 + r * 3, { r: 2, len: 0.08 });
}

/** Layered elemental detonation. */
export function blast(fx: SynFx, at: Vec3, r: number, h: Hue, o: { ground?: boolean; smoke?: number; light?: boolean; mark?: boolean; debris?: boolean; lobes?: number; life?: number; col?: boolean; heat?: number; shell?: boolean } = {}) {
  const g = fx.ground(at), grounded = o.ground ?? at.y - g.y < r * 0.7, c = grounded ? up(g, Math.max(at.y - g.y, r * 0.35)) : at.clone();
  const life = o.life ?? 1.1 + r * 0.06, smoke = o.smoke ?? 0.6, heat = o.heat ?? 1.15;
  fx.flash(c, h, r * 1.8, 0.22, 1);
  fx.flash(c, h, r * 1.2, 0.3, 0.8, S.CORE);
  const lobes = o.lobes ?? (r > 8 ? 4 : r > 3 ? 2 : 1);
  for (let i = 0; i < lobes; i++) {
    const d = i ? dir3() : V(); if (grounded) d.y = Math.abs(d.y) * 0.8;
    fx.sims.play(pick(BOOMS), c.clone().addScaledVector(d, r * 0.5), r * (i ? rr(0.7, 1) : 1.25), h, { life: life * rr(0.85, 1.2), grow: 1.45, delay: i * 0.05, start: 0.04, end: 0.75, heat, cool: 0.5, smoke, v: d.multiplyScalar(r * 0.8).add(_v.set(0, r * 0.5, 0)), drag: 1.5 });
  }
  fx.sparks(c, h, { n: 20 + r * 6, speed: 12 + r * 4, life: 0.8, size: 0.025 + r * 0.006, up: grounded ? r * 1.5 : 0, drag: 1.4 });
  fx.embers(c, h, { n: 8 + r * 3, speed: r * 2.5, r: r * 0.4, size: 0.04 + r * 0.008 });
  fx.ph.pressure(c, r * 1.8, { k: 1.1, life: 0.4 });
  if (o.light !== false) fx.light(up(c, 1 + r * 0.3), h.hex, 2 + r * 0.25, r * 3 + 10, 0.7);
  if (grounded) {
    wave(fx, g, r * 2, h, { life: 0.55 });
    if (o.col !== false) column(fx, g, r * 0.45, r * 3.2, h, { life: 0.5, taper: 1.4 });
    if (o.mark !== false) mark(fx, g, r * 1.3, h, { life: 5 + r * 0.3, cool: 2.5, burn: h === HUE.volt });
    if (o.debris !== false) { fx.ph.chunks(g, 8 + r * 2, 7 + r * 1.2, 0.08 + r * 0.02, { r: r * 0.4 }); surge(fx, g, r * 1.8, { n: 6 + r, a: 0.35, life: 1.8 }); }
  } else if (o.shell !== false) shell(fx, c, r * 1.6, h, { life: 0.4 });
}

/** A travelling knot of energy with a comet tail. */
export function comet(fx: SynFx, at: Vec3, r: number, h: Hue, o: { tail?: number; smoke?: boolean; light?: boolean; strands?: number } = {}) {
  const pos = at.clone(), prev = at.clone(), dir = V(0, -1, 0), seed = rr(0, 9), tail = o.tail ?? 0.35;
  const tr: Trail[] = [fx.trail(h, r * 1.6, tail, R.FLOW, 1), fx.trail(h, r * 0.6, tail * 0.5, R.BEAM, 0.7)];
  const strands = Array.from({ length: o.strands ?? 1 }, () => fx.trail(h, r * 0.5, tail * 1.2, R.FILAMENT, 0.7));
  if (o.smoke) tr.push(fx.trail(new THREE.Color(0.5, 0.5, 0.55), r * 0.8, tail * 2.5, R.AIR, 0.35, 2.5));
  const sh = fx.shape('sheath', { h, heat: 1.2, occ: 0.25, x: [3, 0, 0, 0], soft: r * 0.5, at: pos });
  sh.mesh.visible = false;
  const L = o.light ? fx.light(pos, h.hex, 2, 14 + r * 6, Infinity) : null;
  const t1 = V(), t2 = V(), q = V();
  const task = fx.anim(8, (_k, dt, t) => {
    _v.subVectors(pos, prev); const moved = _v.length();
    if (moved > 1e-3) dir.lerp(_v.divideScalar(moved), 0.6).normalize();
    prev.copy(pos);
    fx.b.sprite(pos, r * 2.2, h, 1, S.CORE, seed); fx.b.sprite(pos, r * 3.5, h, 0.25, S.GLOW);
    for (const x of tr) x.push(pos);
    t1.crossVectors(dir, Math.abs(dir.y) > 0.9 ? X : UP).normalize(); t2.crossVectors(dir, t1);
    strands.forEach((s, i) => { const a = t * 14 + i * (TAU / strands.length); s.push(q.copy(pos).addScaledVector(t1, Math.cos(a) * r).addScaledVector(t2, Math.sin(a) * r)); });
    sh.mesh.visible = moved > 0.05 || t > 0.1; sh.pos.copy(pos).addScaledVector(dir, -r * 6); sh.face(dir); sh.s(r * 1.2, r * 7, r * 1.2);
    L?.position.copy(pos);
    for (let i = fx.n(dt * 50); i > 0; i--) fx.spark(pos, dir3(q).multiplyScalar(r * 6), h.mid, 4, 0.03 + r * 0.06, rr(0.3, 0.7), { kind: P.EMBER, grav: 4 });
  }, () => { tr.forEach((x) => x.end()); strands.forEach((x) => x.end()); fx.free(sh); L?.release(); });
  return { pos, stop: () => task.stop() };
}
const X = V(1, 0, 0);

/** Held orb of plasma wrapped in orbiting filaments. */
export function orb(fx: SynFx, at: Vec3, r: number, h: Hue, o: { life?: number; rings?: number; light?: boolean; arcs?: number } = {}) {
  const pos = at.clone(), seed = rr(0, 9), rings = o.rings ?? 2;
  const axes = Array.from({ length: rings }, () => { const n = dir3(), a = V().crossVectors(n, UP).normalize(); return [a, V().crossVectors(n, a)]; });
  const L = o.light ? fx.light(pos, h.hex, 1.8, 10 + r * 10, Infinity) : null;
  const api = { pos, r, stop: () => task.stop() };
  const life = o.life ?? Infinity;
  const task: Task = fx.anim(life, (_k, dt, t) => {
    const k = out3(t / 0.25) * (life === Infinity ? 1 : sat((life - t) / 0.2)), q = api.r * k * (1 + Math.sin(t * 13 + seed) * 0.06);
    fx.b.sprite(pos, q * 2.4, h, 1, S.CORE, seed); fx.b.sprite(pos, q * 4.5, h, 0.3, S.GLOW);
    axes.forEach(([a, b], i) => {
      const ph = t * (7 + i * 2) + i * 2;
      fx.b.ribbon(fx.path(20, (s, p) => { const an = ph - s * 3.2, w = q * (1.5 + s * 0.5); p.copy(pos).addScaledVector(a, Math.cos(an) * w).addScaledVector(b, Math.sin(an) * w); }), (s) => q * 0.5 * (1 - s * 0.8), h, (s) => (1 - s) * k, R.FLOW, { seed: seed + i, tile: 1.5 / Math.max(0.3, q * 3) });
    });
    if (o.arcs && Math.random() < dt * o.arcs) fx.bolt(pos, pos.clone().addScaledVector(dir3(), q * rr(2, 3.5)), h, { w: q * 0.5, life: 0.1, jag: 0.25 });
    L?.position.copy(pos);
  }, () => L?.release());
  return api;
}

/** Braided stream between two moving points. */
export function stream(fx: SynFx, a: Vec3, b: Vec3, h: Hue, w: number, alpha = 1, o: { bow?: number; seed?: number; strands?: number; core?: boolean } = {}) {
  const L = a.distanceTo(b), t = fx.time, seed = o.seed ?? 0, bow = o.bow ?? L * 0.08;
  const d = _d.subVectors(b, a).normalize(), t1 = _t1.crossVectors(d, Math.abs(d.y) > 0.9 ? X : UP).normalize(), t2 = _t2.crossVectors(d, t1);
  const tile = 0.5 / Math.max(0.4, w * 2);
  fx.b.ribbon(fx.path(24, (s, p) => { p.lerpVectors(a, b, s); p.y += Math.sin(s * Math.PI) * bow; }), (s) => w * (0.5 + Math.sin(s * Math.PI) * 0.7), h, alpha, o.core === false ? R.FLOW : R.BEAM, { seed, speed: 3, tile });
  for (let j = 0; j < (o.strands ?? 2); j++) {
    fx.b.ribbon(fx.path(32, (s, p) => {
      const e = Math.sin(s * Math.PI), an = s * 9 - t * 10 + j * 2.6 + seed, r = w * 1.6 * e;
      p.lerpVectors(a, b, s).addScaledVector(t1, Math.cos(an) * r).addScaledVector(t2, Math.sin(an) * r); p.y += e * bow;
    }), w * 0.35, h, alpha * 0.9, R.FILAMENT, { seed: seed + j, speed: 3, tile });
  }
}
const _d = V(), _t1 = V(), _t2 = V();

/** Sky-to-ground lightning strike. */
export function strike(fx: SynFx, g: Vec3, s = 1, h: Hue = HUE.volt, top?: Vec3) {
  const from = top ?? V(g.x + rr(-10, 10), g.y + 70, g.z + rr(-10, 10));
  fx.bolt(from, g, h, { w: 2 * s, life: 0.5, forks: 8, i: 1.5 });
  fx.bolt(from, g, h, { w: 0.6 * s, life: 0.2, forks: 2, i: 0.8, jag: 0.08 });
  const c = up(g, 0.6);
  fx.flash(c, h, 5 * s, 0.3, 1.2); fx.flash(from, h, 16 * s, 0.35, 0.8, S.GLOW);
  fx.sims.play(pick(BOOMS), up(g, 1.2 * s), 2.6 * s, h, { life: 0.9, grow: 1.4, end: 0.6, heat: 1.3, smoke: 0.35, cool: 0.8 });
  column(fx, g, 1.1 * s, 9 * s, h, { life: 0.35, scroll: 5, taper: 1.5 });
  wave(fx, g, 7 * s, h, { life: 0.45, occ: 0.2 });
  mark(fx, g, 5.5 * s, h, { burn: true, life: 5, cool: 1.6, heat: 1.4, reveal: 0.12 });
  for (let i = 0; i < 4; i++) { const e = fx.ground(polar(g, rr(3, 6) * s, rr(0, TAU))); fx.bolt(up(g, 0.3), up(e, 0.2), h, { w: 0.35 * s, life: rr(0.2, 0.4), regen: 0.06, forks: 1, bow: V(0, 0.5, 0) }); }
  fx.sparks(c, h, { n: 40 * s, speed: 18 * s, up: 8, life: 0.8, size: 0.04 });
  fx.ph.chunks(g, 8 * s, 9, 0.12, { r: 1 });
  for (let i = 0; i < 3; i++) fx.cloud(up(g, 0.8), 1 * s, { v: V(rr(-2, 2), rr(2, 5), rr(-2, 2)), s1: 3 * s, life: 2.2, a: 0.35, c: SOOT.clone().multiplyScalar(2), rise: 2, floor: g.y, delay: 0.15 });
  fx.light(up(g, 5), h.hex, 4, 35, 0.35);
}

/** Lingering motes and haze over an area. */
export function linger(fx: SynFx, at: Vec3, r: number, life: number, h: Hue, o: { rate?: number; haze?: THREE.Color; a?: number } = {}) {
  const c = at.clone();
  return fx.anim(life, (k, dt) => {
    const f = 1 - k * 0.7;
    for (let i = fx.n(dt * (o.rate ?? 30) * f); i > 0; i--) fx.spark(polar(c, r * Math.sqrt(Math.random()), rr(0, TAU), rr(0.1, 1), _p), _v.set(rr(-0.5, 0.5), rr(0.8, 2.5), rr(-0.5, 0.5)), h.mid, 3.5, rr(0.04, 0.09), rr(1, 2.2), { kind: P.EMBER, drag: 0.5 });
    if (o.haze) for (let i = fx.n(dt * 8 * f); i > 0; i--) fx.cloud(polar(c, r * Math.sqrt(Math.random()), rr(0, TAU), 0.8, _p), 1.5 + r * 0.1, { v: _v.set(rr(-1, 1), 0.4, rr(-1, 1)), s1: 3 + r * 0.2, life: 3, a: o.a ?? 0.25, c: o.haze, floor: c.y, aspect: 1.7, rot: 0, spin: 0, sim: SIM.WISP });
  });
}
