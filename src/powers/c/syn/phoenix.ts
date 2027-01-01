import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import type { K } from '../core/kit';
import { D, Fx, P, V, WHITE, easeOut, randDir, rnd } from '../fx/fx';
import { PAL, SOOT, embers, fireSparks, flash, haze, lens } from '../fx/recipes';
import { refractive } from '../fx/refract';
import { EMBER, GOLD, S, SPARK, Strips, TAU, Wake, grid, wingTex, live, mat, mesh, smooth, uni, up } from './common';
import { HeroLight } from './herolight';

const F = PAL.fire;

// Layers: 0 simulated wing, 2 soft glow.
const VS = /* glsl */`
attribute vec4 aF; // u, v, seed, layer
attribute vec4 aS; // span 0..1, side, heat, looseness
uniform float uPhase, uAmp, uOpen, uSweep, uTime, uLift, uTilt;
varying vec4 vF; varying vec4 vS; varying float vZ;
void main(){
  vF = aF; vS = aS;
  float side = aS.y, sp = aS.x, v = aS.w, sd = aF.z;
  vec3 p = position;
  float open = clamp(uOpen*1.5 - sp*0.5, 0., 1.);
  open = 1.-(1.-open)*(1.-open);
  float sw = uSweep*sp;
  p.x *= 1.-sw*0.3; p.y -= sw*0.1;
  float fl = v*v;
  p.z += (sin(uTime*7. - v*5. + position.x*7.+sd)*0.05 + sin(uTime*5.3 + position.y*9. - v*4.)*0.04)*fl;
  p.y += sin(uTime*6. + sd*7. - v*4. + position.x*5.)*0.02*fl;
  vec3 folded = vec3(p.x*0.18, -abs(p.y)*0.4 - p.x*0.35, p.z*0.3 + p.x*0.5);
  p = mix(folded, p, open);
  p.z += sw*0.3;
  float ct = cos(uTilt), st = sin(uTilt);
  vec3 q = vec3(p.x, p.y*ct + p.z*st, -p.y*st + p.z*ct);
  float ph = uPhase - sp*1.3 - v*0.9;
  float stroke = sin(ph) + 0.25*sin(ph*2.+0.6);
  float ang = uLift*(0.4+sp) + stroke*uAmp*(0.4+sp*0.7);
  float c = cos(ang), s = sin(ang);
  q.xy = vec2(q.x*c - q.y*s, q.x*s + q.y*c);
  q.z += cos(ph)*uAmp*0.25*sp*sp + sp*sp*0.18;
  p = vec3(q.x*side, q.y, q.z);
  vec4 mv = modelViewMatrix*vec4(p,1.);
  vZ = -mv.z;
  gl_Position = projectionMatrix*mv;
}`;

const FS = /* glsl */`
uniform float uBurn, uHeat, uGain, uOpen;
varying vec4 vF; varying vec4 vS; varying float vZ;
void main(){
  vec2 uv = vF.xy; float sd = vF.z, L = vF.w;
  vec2 w = fl(uv*vec2(1.3,1.)+vec2(-uTime*0.5, uTime*0.4)+sd).rg-0.37;
  float T;
  if(L<0.5) T = wingFire(sd*48.+uTime*22., uv+w*0.012*vS.w);
  else {
    // halo from a blurred mip of the same frame
    float g = simFire(uWing, vec2(4.), sd*48.+uTime*22., uv, 4.);
    gl_FragColor = vec4(vec3(1.,0.3,0.04)*g*0.22*vS.z*uExposure*(1.-uBurn)*uOpen, 0.)*smoothstep(1.,3.,vZ);
    /*OUT*/
    return;
  }
  T *= vS.z*uHeat*smoothstep(0.,0.5,uOpen);
  T = max(T - uBurn*1.5, 0.);
  T += 0.25*smoothstep(1.0,1.6,T);
  vec4 o = fireOut(T, 0.8);
  o.rgb *= uGain;
  gl_FragColor = o*smoothstep(1.,3.,vZ);
  /*OUT*/
}`;

const HAZE_FS = /* glsl */`
uniform float uBurn, uOpen; uniform sampler2D uWing;
varying vec4 vF; varying vec4 vS; varying float vZ;
void main(){
  vec2 uv = gl_FragCoord.xy/transmissionSamplerSize;
  vec3 m = textureLod(uWing, (vec2(0.,3.)+clamp(vF.xy,0.02,0.98))/4., 4.5).rgb;
  vec2 q = vF.xy*vec2(2.2,1.8)+vec2(-uTime*0.8, uTime*1.1);
  vec2 n = vec2(textureLod(uNoise,q,2.).r, textureLod(uNoise,q*1.3+0.43,2.).r)-0.5;
  float a = smoothstep(0.01,0.15,m.r)*(1.-uBurn)*uOpen;
  if(a<0.01) discard;
  gl_FragColor = vec4(sceneAt(uv+n*0.008*a,0.), a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

let wingGeo: THREE.BufferGeometry | null = null, hazeGeo: THREE.BufferGeometry | null = null;
const TIPS: { x: number; y: number }[] = [];
const deg = Math.PI / 180;
// Layout of the baked wing; must match dev/powers-c/bake/fire_sim.cpp.
const X1 = 1.4, Y0 = -0.5, Y1 = 0.62;

function bone(t: number): [number, number] {
  const P0 = [0.1, 0], P1 = [0.14, 0.26], P2 = [0.36, 0.46], P3 = [0.66, 0.34];
  const u = 1 - t, w = [u * u * u, 3 * u * u * t, 3 * u * t * t, t * t * t];
  return [0, 1].map((i) => w[0] * P0[i] + w[1] * P1[i] + w[2] * P2[i] + w[3] * P3[i]) as [number, number];
}
function chord(t: number) {
  const k = smooth(0.5, 1, t);
  const ang = (-88 + 20 * Math.min(1, t / 0.6) + 84 * Math.pow(k, 1.4)) * deg;
  const len = 0.16 + 0.34 * smooth(0, 0.6, t) + 0.12 * Math.sin(smooth(0.45, 1, t) * 2.6);
  return { ang, len, bend: 0.35 - 0.95 * k };
}
function along(t: number, v: number): [number, number] {
  const [bx, by] = bone(t), c = chord(t);
  let x = bx, y = by; const n = 12, st = (c.len * v) / n;
  for (let i = 0; i < n; i++) { const a = c.ang + c.bend * ((i + 0.5) / n) * v; x += Math.cos(a) * st; y += Math.sin(a) * st; }
  return [x, y];
}

class Geo {
  pos: number[] = []; f: number[] = []; s: number[] = []; idx: number[] = [];
  patch(nu: number, nv: number, side: number, L: number, seed: number, heat: number, fn: (u: number, v: number) => number[]) {
    const n0 = this.pos.length / 3;
    for (let j = 0; j <= nv; j++) for (let i = 0; i <= nu; i++) {
      const [x, y, z, a, b, loose] = fn(i / nu, j / nv);
      this.pos.push(x, y, z); this.f.push(a, b, seed, L); this.s.push(Math.min(1.2, Math.max(0, x)), side, heat, loose);
      if (i < nu && j < nv) { const b0 = n0 + j * (nu + 1) + i, c = b0 + nu + 1; this.idx.push(b0, b0 + 1, c + 1, b0, c + 1, c); }
    }
  }
  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('aF', new THREE.Float32BufferAttribute(this.f, 4));
    g.setAttribute('aS', new THREE.Float32BufferAttribute(this.s, 4));
    g.setIndex(this.idx); return g;
  }
}

function buildWings() {
  if (wingGeo) return wingGeo;
  const G = new Geo(), H = new Geo();
  const samples: number[][] = [];
  for (let i = 0; i <= 20; i++) for (let j = 0; j <= 12; j++) { const v = j / 8; samples.push([...along(i / 20, v), v]); }
  const loose = (x: number, y: number) => { let b = 1e9, v = 0; for (const s of samples) { const d = (s[0] - x) ** 2 + (s[1] - y) ** 2; if (d < b) { b = d; v = s[2]; } } return Math.min(1.2, v); };
  const sheet = (g: Geo, side: number, L: number, sd: number, heat: number, z: number, scale = 1, sweep = 0.3, n = 20) =>
    g.patch(n, n, side, L, sd, heat, (u, v) => {
      const x = u * X1, y = Y0 + v * (Y1 - Y0), l = loose(x, y);
      const camber = Math.sin(Math.min(1, l * 1.2) * 3.1) * 0.05;
      return [0.04 + (x - 0.1) * scale, (y - 0.1) * scale * 1.15 + 0.1, z + camber + l * l * sweep, u, v, l];
    });
  for (const side of [-1, 1]) {
    const sd = side < 0 ? 0 : 0.5;
    sheet(G, side, 2, sd, 1, -0.05, 1.12, 0.3, 8);
    sheet(G, side, 0, sd + 0.27, 0.75, -0.06, 1.04, 0.3);
    sheet(G, side, 0, sd, 1.05, 0.02, 1, 0.2);
    sheet(H, side, 0, sd, 1, 0, 1.35, 0.3, 8);
  }
  for (let i = 0; i < 9; i++) { const [x, y] = along(0.2 + (i / 8) * 0.8, 0.85); TIPS.push({ x: x - 0.06, y: (y - 0.1) * 1.15 + 0.1 }); }
  hazeGeo = H.build();
  return (wingGeo = G.build());
}

const TILT = 0.3, LIFT = 0.08, TIP = along(0.95, 0.6).map((c, i) => (i ? (c - 0.1) * 1.15 + 0.1 : c - 0.06));

/** One pair of phoenix wings with its own pose. */
class Wings {
  obj: THREE.Mesh; u: Record<string, THREE.IUniform>;
  constructor(fx: Fx, shimmer = false) {
    this.u = { uPhase: uni(0), uAmp: uni(0.3), uOpen: uni(0), uSweep: uni(0), uLift: uni(LIFT), uTilt: uni(TILT), uBurn: uni(0), uHeat: uni(1), uGain: uni(1) };
    this.obj = mesh(fx, buildWings(), mat(fx, VS, FS, this.u), 6);
    if (shimmer && fx.ctx.quality !== 'low') {
      const hm = refractive('phoenixHaze', VS, HAZE_FS, { ...fx.shared, ...this.u, uWing: wingTex() }, { blend: true, side: THREE.DoubleSide });
      const h = new THREE.Mesh(hazeGeo!, hm); h.frustumCulled = false; h.renderOrder = -1; this.obj.add(h);
    }
  }
  /** World position of a rest-space point; mirrors the vertex shader closely enough for particles. */
  at(x: number, y: number, side: number, out: Vec3, v = 0.8) {
    const sp = Math.min(1.2, Math.max(0, x)), sw = this.u.uSweep.value * sp;
    x *= 1 - sw * 0.3; y -= sw * 0.1;
    const z = sw * 0.3 + v * v * 0.2, ct = Math.cos(this.u.uTilt.value), st = Math.sin(this.u.uTilt.value);
    const qy = y * ct + z * st, qz = -y * st + z * ct;
    const ph = this.u.uPhase.value - sp * 1.3 - v * 0.9, amp = this.u.uAmp.value;
    const ang = this.u.uLift.value * (0.4 + sp) + (Math.sin(ph) + 0.25 * Math.sin(ph * 2 + 0.6)) * amp * (0.4 + sp * 0.7);
    const c = Math.cos(ang), s = Math.sin(ang);
    return out.set((x * c - qy * s) * side, x * s + qy * c, qz + Math.cos(ph) * amp * 0.25 * sp * sp + sp * sp * 0.18).applyMatrix4(this.obj.matrixWorld);
  }
  tip(out: Vec3, side = Math.random() < 0.5 ? -1 : 1) { const t = TIPS[(Math.random() * TIPS.length) | 0]; return this.at(t.x, t.y, side, out); }
  dispose() { this.obj.traverse((o) => ((o as THREE.Mesh).material as THREE.Material | undefined)?.dispose()); }
}

// ---------- blast pieces ----------
const RING_VS = /* glsl */`
uniform float uR, uH, uTime;
varying vec2 vUv; varying float vZ;
void main(){
  vUv = uv;
  float a = uv.x*6.28318;
  float r = uR*(1. + uv.y*0.12) + sin(a*7.+uTime*3.)*uH*0.15;
  vec3 p = vec3(cos(a)*r, uv.y*uH, sin(a)*r);
  vec4 mv = modelViewMatrix*vec4(p,1.); vZ=-mv.z;
  gl_Position = projectionMatrix*mv;
}`;
const RING_FS = /* glsl */`
uniform float uA, uSeed, uRep, uHeat;
varying vec2 vUv; varying float vZ;
void main(){
  vec2 uv = vec2(vUv.x*uRep + uSeed, vUv.y*0.45 - uTime*1.3);
  vec3 a = fl(uv); vec3 b = fl(uv*vec2(2.,1.5)+vec2(a.g*0.1,-uTime*0.6));
  float big = fl(vec2(vUv.x*uRep*0.5+uSeed*2., 0.3+uTime*0.1)).g;
  float n = a.r*0.8+b.r*0.5+b.b*0.3;
  float h = vUv.y/(0.45+big*0.9);
  float T = clamp((1.-h)*1.1 + (n-0.55)*1.5 - 0.1, 0., 1.6)*smoothstep(0.,0.08,vUv.y)*smoothstep(1.,0.7,vUv.y);
  gl_FragColor = fireOut(T*uA*uHeat, 0.5)*softDepth(vZ,1.2)*smoothstep(2.,9.,vZ);
  /*OUT*/
}`;
let ringGeo: THREE.BufferGeometry | null = null;
/** Expanding wall of flame rolling over the ground. */
export function fireRing(fx: Fx, g: Vec3, r: number, h: number, life: number, heat = 1) {
  ringGeo ??= grid(96, 6, (u, v, o) => o.set(u, v, 0));
  const u = { uR: uni(1), uH: uni(h), uA: uni(1), uSeed: uni(rnd(0, 5)), uRep: uni(Math.max(2, Math.round(r / 3))), uHeat: uni(heat) };
  const m = mat(fx, RING_VS, RING_FS, u), o = mesh(fx, ringGeo, m, 6);
  o.position.copy(g); o.position.y -= 0.2;
  live(fx, o, (_, t) => {
    const k = t / life; if (k >= 1) return false;
    u.uR.value = r * (0.12 + 0.88 * easeOut(k * 1.15));
    u.uH.value = h * (0.5 + 0.7 * Math.sin(Math.min(1, k * 1.3) * 3.1));
    u.uA.value = 1.15 * (1 - smooth(0.35, 1, k));
  }, { done: () => m.dispose() });
}

/** Burning feathers flung out of a blast, tumbling down as they burn away. */
export function plumeBurst(fx: Fx, c: Vec3, n: number, speed: number, size = 1, floor = c.y - 2, bias?: Vec3) {
  const N = Math.max(4, fx.n(n));
  const s = new Strips(fx, N * 40);
  const ps = Array.from({ length: N }, (_, i) => {
    const a = (i / N) * TAU + rnd(-0.2, 0.2), e = rnd(0.25, 1.1);
    const v = V(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e));
    if (bias) { const b = v.dot(bias); if (b < 0.2) v.addScaledVector(bias, 0.4 - b * 1.5).normalize(); }
    return { p: c.clone(), v: v.multiplyScalar(speed * rnd(0.6, 1.1)), w: new Wake(rnd(0.35, 0.6), 16), life: rnd(0.8, 1.5), sz: size * rnd(0.6, 1.2) };
  });
  live(fx, s.mesh, (dt, t) => {
    let any = false; s.begin();
    for (const q of ps) {
      if (t < q.life) {
        any = true;
        q.v.multiplyScalar(Math.exp(-2.6 * dt)); q.v.y -= 3 * dt;
        q.p.addScaledVector(q.v, dt); if (q.p.y < floor + 0.2) { q.p.y = floor + 0.2; q.v.y = 0; }
        q.w.push(q.p, dt);
        if (Math.random() < dt * 20) fx.at(P.ember, q.p, { vx: rnd(-1, 1), vy: rnd(0, 2), vz: rnd(-1, 1), s0: 0.07 * size, s1: 0.02, life: 1.2, col: EMBER, a: 8, turb: 1 });
      } else if (q.w.fade(dt)) any = true;
      q.w.draw(s, 0.45 * q.sz, WHITE, 1.25 * (1 - smooth(q.life * 0.5, q.life, t)), S.fire);
    }
    s.end();
    return any;
  }, { done: () => s.dispose() });
}

// ---------- the hero's wings ----------
/** A ribbon of fire left in the air, sinking and curling as it ages. */
class Stream {
  pts: { p: Vec3; t: number; d: number }[] = []; out: Vec3[] = []; dist = 0; seed = rnd(0, 10);
  constructor(public life: number, public sink: number, public curl: number, public side: Vec3, public pull = 0) {}
  push(p: Vec3, now: number) {
    const h = this.pts[0];
    if (h) { const d = h.p.distanceTo(p); if (d > 20) this.pts.length = 0; else this.dist += d; }
    this.pts.unshift({ p: p.clone(), t: now, d: this.dist });
    if (this.pts.length > 60) this.pts.pop();
  }
  draw(s: Strips, now: number, w: number, a: number) {
    while (this.pts.length && now - this.pts[this.pts.length - 1].t > this.life) this.pts.pop();
    const n = this.pts.length; if (n < 2) return;
    for (let i = 0; i < n; i++) {
      const q = this.pts[i], age = now - q.t, k = age / this.life, o = (this.out[i] ??= V());
      o.copy(q.p); o.y -= this.sink * age * (0.4 + age * 2);
      const c = this.curl * k, ph = q.d * 0.35 + this.seed;
      o.addScaledVector(this.side, Math.cos(ph) * c + this.pull * smooth(0, 0.6, k)); o.y += Math.sin(ph) * c;
    }
    const K = (u: number) => (now - this.pts[Math.round(u * (n - 1))].t) / this.life;
    s.add(this.out, (u) => { const k = K(u); return w * (0.45 + 0.85 * Math.sin(Math.min(1, k * 2.2) * 1.57)); }, WHITE,
      (u) => a * (0.5 + 0.5 * smooth(0, 0.15, K(u))), S.fire, this.seed, -this.pts[0].d, n);
  }
}

export class Phoenix {
  private w: Wings; private strips: Strips; private streams: Stream[]; private ground: Stream;
  private vis = 0; private span = 3; private want = 0; private active = false; private t = 0; private dur = 3;
  private dir = V(0, 0, -1); private roll = 0; private lastYaw = 0; private q = V(); private m4 = new THREE.Matrix4();
  private sideV = V(1, 0, 0); private glow: HeroLight; private lamp: { position: Vec3; intensity: number; release(): void } | null = null;

  constructor(private k: K) {
    const fx = k.fx;
    this.w = new Wings(fx, true); this.strips = new Strips(fx, 800, 5);
    this.streams = [new Stream(0.2, 1.5, 0.25, this.sideV, 0.2), new Stream(0.2, 1.5, 0.25, this.sideV, -0.2), new Stream(0.5, 5, 0.5, this.sideV, 0), new Stream(0.4, 4, 0.7, this.sideV, 0)];
    this.ground = new Stream(1.6, 0, 0, this.sideV);
    this.glow = new HeroLight(fx, k.pl.avatar?.object);
    const grp = new THREE.Group(); grp.add(this.w.obj, this.strips.mesh);
    this.w.obj.visible = false;
    live(fx, grp, (dt) => this.tick(dt), { k, keep: true, done: () => { this.w.dispose(); this.strips.dispose(); this.glow.dispose(); this.lamp?.release(); } });
  }

  /** Passive: keep the smaller wings out this frame. */
  glide() { if (!this.active) this.want = 0.25; }

  start(dur: number, dir: Vec3) {
    const k = this.k, fx = k.fx, c = k.chest, g = k.ground(k.pos);
    this.active = true; this.t = 0; this.dur = dur; this.dir.copy(dir); this.vis = Math.max(this.vis, 0.05);
    this.w.u.uPhase.value = 1.0; this.w.u.uBurn.value = 0; this.lastYaw = k.pl.yaw; this.roll = 0;
    for (const s of [...this.streams, this.ground]) s.pts.length = 0;
    flash(fx, c, F.a, 4, 0.35, 1.2);
    fireSparks(fx, c, 50, 18); embers(fx, c, 40, 10);
    plumeBurst(fx, c, 10, 18, 0.6, g.y, dir);
    if (c.y - g.y < 6) { fireRing(fx, g, 7, 1.6, 0.7); fx.decal(D.scorch, g, 5, 8, WHITE, 1.2); fx.decal(D.light, g, 12, 0.8, F.a, 1.2); }
    lens(fx, c, 8, 0.5, 1);
  }
  steer(dir: Vec3) { this.dir.copy(dir); }

  private tick(dt: number) {
    const k = this.k, fx = k.fx, u = this.w.u, vel = k.pl.velocity, now = fx.time;
    if (this.active) this.t += dt;
    this.want -= dt;
    const on = this.active || this.want > 0;
    this.vis = on ? Math.min(1, this.vis + dt * (this.active ? 3.2 : 1.8)) : Math.max(0, this.vis - dt * 2.2);
    const show = this.vis > 0.001;
    this.w.obj.visible = show;
    this.strips.begin();
    const drawStreams = () => {
      const sw = this.span * 0.16;
      this.streams.forEach((s, i) => s.draw(this.strips, now, sw * [0.8, 0.8, 1.9, 1.3][i], [0.9, 0.9, 1.15, 0.85][i]));
      this.ground.draw(this.strips, now, 3, 1);
      this.strips.end();
    };
    if (!show) { this.glow.off(); if (this.lamp) { this.lamp.release(); this.lamp = null; } drawStreams(); return; }

    const target = this.active ? 3.2 : 2.3;
    this.span = this.vis < 0.1 ? target : this.span + (target - this.span) * Math.min(1, dt * 6);
    const dive = this.active ? smooth(this.dur - 0.75, this.dur - 0.15, this.t) : 0;
    u.uOpen.value = on ? easeOut(this.vis) : Math.max(u.uOpen.value * 0.98, 0.6);
    u.uBurn.value = on ? 0 : 1 - this.vis;
    // Two hard strokes off the ground, then a shallower beat.
    const burst = this.active ? 1 - smooth(0.6, 1.6, this.t) : 0;
    u.uPhase.value += dt * (this.active ? 7 + burst * 4 : 6);
    u.uAmp.value = (this.active ? 0.14 + burst * 0.1 : 0.12) * (1 - dive * 0.7);
    u.uSweep.value = dive * 0.45;
    u.uHeat.value = 1 + burst * 0.1 + dive * 0.2;

    const o = this.w.obj;
    const back = k.sock('back');
    const f = this.active ? this.dir : this.q.copy(vel).normalize();
    let dyaw = k.pl.yaw - this.lastYaw; dyaw = Math.atan2(Math.sin(dyaw), Math.cos(dyaw)); this.lastYaw = k.pl.yaw;
    if (dt > 0) this.roll += (Math.max(-0.6, Math.min(0.6, (dyaw / dt) * 0.5)) - this.roll) * Math.min(1, dt * 5);
    this.m4.lookAt(V(), V(f.x, f.y * 0.8, f.z), V(0, 1, 0));
    o.quaternion.setFromRotationMatrix(this.m4); o.rotateZ(this.roll);
    o.position.copy(back); o.position.y += 0.1;
    o.scale.setScalar(this.span);
    o.updateMatrixWorld(true);
    // Lean the wings toward the viewer so their face reads from the chase camera and from above.
    const cam = this.q.copy(k.ctx.camera.position); o.worldToLocal(cam);
    const el = Math.atan2(cam.y, Math.abs(cam.z) + 1e-3) * (cam.z < 0 ? -1 : 1);
    const tilt = Math.max(-0.2, Math.min(1.0, 0.15 + el * 0.8));
    u.uTilt.value = dt > 0 ? u.uTilt.value + (tilt - u.uTilt.value) * Math.min(1, dt * 8) : tilt;
    this.sideV.set(1, 0, 0).applyQuaternion(o.quaternion);

    const p = V(), l0 = this.w.at(0.3, 0.2, -1, V(), 0.2), l1 = this.w.at(0.3, 0.2, 1, V(), 0.2);
    this.glow.set(l0, l1, this.vis * (this.active ? 0.5 : 0.3), 1.6);
    // Key light from behind and above, so the side the camera sees catches the fire.
    p.copy(back).addScaledVector(f, -2.2); p.y += 1.8;
    this.lamp ??= k.ctx.render?.light?.(p.clone(), 0xff8a3a, 4, 14, Infinity) ?? null;
    if (this.lamp) { this.lamp.position.copy(p); this.lamp.intensity = (this.active ? 2.5 : 1.5) * this.vis * (0.85 + Math.random() * 0.3); }

    const rate = this.active ? 1 : 0.45;
    if (dt > 0 && on) {
      this.streams[0].push(this.w.at(TIP[0], TIP[1], -1, p, 0.6), now); this.streams[1].push(this.w.at(TIP[0], TIP[1], 1, p, 0.6), now);
      // The main tail leaves from behind the feet so it never covers the hero.
      p.copy(back).addScaledVector(f, -1.1); p.y -= 0.3;
      this.streams[2].push(p, now); this.streams[3].push(p, now);
      if (this.active) { const g = k.ground(k.pos); if (k.pos.y - g.y < 30) this.ground.push(g.setY(g.y + 0.9), now); }
    }
    drawStreams();
    for (let i = fx.n(160 * dt * rate); i > 0; i--) {
      this.w.tip(p); const c = rnd(0.55, 0.9);
      fx.emit(P.ember, p.x, p.y, p.z, { vx: vel.x * c + rnd(-3, 3), vy: vel.y * c + rnd(-2.5, 3.5), vz: vel.z * c + rnd(-3, 3), drag: 1.2, s0: rnd(0.04, 0.085), s1: 0.015, life: rnd(0.4, 1.1), col: Math.random() < 0.35 ? SPARK : EMBER, a: 14, turb: 2.5 });
    }
    for (let i = fx.n(40 * dt * rate); i > 0; i--) {
      this.w.tip(p);
      fx.emit(P.spark, p.x, p.y, p.z, { vx: vel.x * 0.6 + rnd(-5, 5), vy: vel.y * 0.6 + rnd(-4, 5), vz: vel.z * 0.6 + rnd(-5, 5), drag: 1, s0: 0.025, s1: 0.01, life: rnd(0.3, 0.6), col: SPARK, a: 12, spin: 0.008 });
    }
  }

  /** An enemy caught by the wings: flame and sparks, no soot to blind the chase camera. */
  strike(p: Vec3) {
    const fx = this.k.fx;
    flash(fx, p, F.a, 1.6, 0.2, 1.5);
    fireSparks(fx, p, 14, 10, this.dir); embers(fx, p, 10, 6);
    for (let i = fx.n(5); i > 0; i--) { const d = randDir(); fx.emit(P.streak, p.x, p.y, p.z, { vx: d.x * 6 + this.dir.x * 8, vy: d.y * 6 + 2, vz: d.z * 6 + this.dir.z * 8, drag: 3, s0: 0.6, s1: 1, life: 0.45, spin: 0.06 }); }
  }

  /** Fire pouring off the wake onto the street below. */
  scorch(g: Vec3) {
    const fx = this.k.fx;
    for (let i = fx.n(4); i > 0; i--) { const s = rnd(0.9, 1.7); fx.emit(P.flame, g.x + rnd(-1.8, 1.8), g.y + s, g.z + rnd(-1.8, 1.8), { vy: 2.5, s0: s, s1: s * 0.8, life: rnd(0.7, 1.2), floor: g.y }); }
    embers(fx, up(g, 1), 6, 6, EMBER, 1.5);
  }

  /** The wings tear free, plunge into the blast point and burst. */
  finish(c: Vec3, g: Vec3 | null) {
    const k = this.k, fx = k.fx;
    this.active = false; this.want = 0; this.vis = 0;
    const from = this.w.obj.position.clone(), to = up(c, 2), hit = to.clone().sub(from);
    const ghost = new Wings(fx), span = this.span;
    ghost.u.uOpen.value = 1; ghost.u.uPhase.value = this.w.u.uPhase.value;
    const m4 = new THREE.Matrix4().lookAt(V(), hit, V(0, 1, 0));
    ghost.obj.quaternion.setFromRotationMatrix(m4);
    const T = 0.16;
    live(fx, ghost.obj, (dt, t) => {
      const a = Math.min(1, t / T);
      ghost.obj.position.lerpVectors(from, to, a * a);
      ghost.obj.scale.setScalar(span * (1 + a * 0.5));
      ghost.u.uSweep.value = 0.45 - a * 0.45; ghost.u.uAmp.value = 0.3; ghost.u.uPhase.value += dt * 14;
      ghost.u.uHeat.value = 1.2; ghost.u.uBurn.value = smooth(T, T + 0.3, t);
      return t < T + 0.3;
    }, { done: () => { ghost.dispose(); } });

    const floor = g ? g.y : c.y - 4;
    flash(fx, to, F.a, 14, 0.4, 1.4);
    fx.light(up(c, 5), F.hex, 6, 40, 1.4);
    lens(fx, to, 18, 0.6, 1.3);
    fx.sfx?.shockwave(to, 0.8, 0.7, 30); fx.shake(0.6, 0.6);
    fx.sound('explosion.medium', to, 0.8, 1);
    fx.at(P.blast, up(c, g ? 5 : 2), { vy: 4, s0: 9, s1: 14, life: 2.6, col: SOOT, a: 1.15, heat: 1.15, floor: g?.y });
    const fwd = hit.clone().setY(0).normalize(), side = V(-fwd.z, 0, fwd.x);
    // The blast opens outward in the shape of the wings.
    for (const sd of [-1, 1]) for (let i = 0; i < 6; i++) {
      const a = (i / 5) * 1.3 - 0.1, d = side.clone().multiplyScalar(sd * Math.cos(a)).add(V(0, Math.sin(a) * 0.9 + 0.1, 0)).addScaledVector(fwd, 0.25);
      for (let j = fx.n(4); j > 0; j--) {
        const sp = rnd(18, 34);
        fx.at(P.streak, to, { vx: d.x * sp, vy: d.y * sp, vz: d.z * sp, drag: 3.2, g: -3, s0: rnd(1.2, 2), s1: rnd(2.2, 3.2), life: rnd(0.6, 1), spin: 0.07, delay: 0.05 + i * 0.02, floor });
      }
      fx.at(P.puff, to.clone().addScaledVector(d, 3), { vx: d.x * 16, vy: d.y * 16, vz: d.z * 16, drag: 3, g: -3, s0: 2, s1: 4.2, life: rnd(0.9, 1.3), delay: 0.08, floor, a: 0.85 });
    }
    plumeBurst(fx, to, 26, 34, 1.5, floor);
    fireSparks(fx, to, 90, 34); embers(fx, to, 90, 20, EMBER, 3);
    for (let i = fx.n(8); i > 0; i--) { const d = randDir(); fx.emit(P.smoke, to.x + d.x * 5, to.y + 3 + Math.abs(d.y) * 4, to.z + d.z * 5, { vx: d.x * 3, vy: rnd(3, 6), vz: d.z * 3, drag: 1, g: -1, s0: 3.5, s1: 8, life: rnd(3, 4.5), col: SOOT, a: 0.5, heat: 1, delay: rnd(0.4, 0.9) }); }
    haze(fx, up(to, 4), 12, 2);
    if (g) {
      fireRing(fx, g, 15, 4.5, 1.1);
      fireRing(fx, g, 9, 6, 0.8, 1.1);
      fx.decal(D.light, g, 22, 1.2, GOLD, 1.4);
      fx.decal(D.scorch, g, 11, 16, WHITE, 1.3);
      fx.decal(D.crack, g, 8, 12, F.a, 1.2);
      fx.debris('rubble', up(g, 0.5), 12, 12, 0.12, { floor: g.y, life: 2 });
      // Rising column.
      for (let i = fx.n(26); i > 0; i--) { const y = rnd(0, 1); fx.emit(P.streak, g.x + rnd(-2, 2), g.y + 1 + y * 4, g.z + rnd(-2, 2), { vx: rnd(-3, 3), vy: rnd(16, 30), vz: rnd(-3, 3), drag: 2.2, s0: 1.6, s1: 3, life: rnd(0.7, 1.2), spin: 0.06, delay: y * 0.25, floor: g.y }); }
    }
  }
}

/** A burning feather dropped by the passive wake. */
export function featherFall(fx: Fx, pr: { p: Vec3; dead: boolean }) {
  const s = new Strips(fx, 60), w = new Wake(0.3, 20);
  live(fx, s.mesh, (dt) => {
    if (!pr.dead) { w.push(pr.p, dt); if (Math.random() < 0.6) fx.at(P.ember, pr.p, { vx: rnd(-1, 1), vy: rnd(0, 2), vz: rnd(-1, 1), s0: 0.08, s1: 0.02, life: 0.7, col: EMBER, a: 8 }); }
    else if (!w.fade(dt)) return false;
    s.begin(); w.draw(s, 0.4, WHITE, 1.3, S.fire); s.end();
  }, { done: () => s.dispose() });
}
