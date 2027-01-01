import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import { Fx, V, WHITE, rnd, type Col } from '../fx/fx';
import { bindDepth, mat } from './common';

/** Sprite kinds. Fire kinds take heat in `a`; volume kinds take opacity in `a` and under-glow in `heat`. */
export const SP = { blast: 0, air: 1, puff: 2, column: 3, plume: 4, ball: 5, glow: 6, flare: 7, blaze: 8, flame: 9 } as const;

const VS = /* glsl */`
attribute vec4 aA; // position, size
attribute vec4 aB; // kind, frame, rotation, stretch
attribute vec4 aC; // colour, amount
attribute vec4 aD; // heat, fade, seed, anchor
attribute vec3 aE; // axis for stretched sprites
varying vec2 vUv; varying vec4 vC; varying vec4 vD; flat varying vec3 vK; varying float vZ; varying float vSoft; varying float vUp;
void main(){
  float kind = aB.x, size = aA.w;
  vec4 mv = viewMatrix*vec4(aA.xyz,1.);
  vec2 q = position.xy;
  vUv = q*0.5+0.5;
  if(aD.z>0.5) vUv.x = 1.-vUv.x;
  vec3 ax = (viewMatrix*vec4(aE,0.)).xyz;
  vec2 off;
  if(dot(aE,aE)>0.01){
    vec2 d = ax.xy; float l = length(d);
    d = l>1e-3 ? d/l : vec2(0.,1.);
    float st = mix(1., aB.w, clamp(l,0.,1.));
    vec2 n = vec2(d.y,-d.x);
    off = n*q.x*size + d*(q.y+aD.w)*size*st;
  } else {
    float c = cos(aB.z), s = sin(aB.z);
    vec2 r = vec2(q.x, (q.y+aD.w)*aB.w);
    off = vec2(r.x*c-r.y*s, r.x*s+r.y*c)*size;
  }
  vUp = q.y;
  mv.xy += off;
  vSoft = max(0.4, size*0.5);
  // Pull large sprites toward the camera a little so they sit in front of what they wrap.
  mv.z += min(size*0.25, max(0., -mv.z-1.));
  vZ = -mv.z; vC = aC; vD = aD; vK = vec3(kind, aB.y, aD.z);
  gl_Position = projectionMatrix*mv;
}`;

const FS = /* glsl */`
varying vec2 vUv; varying vec4 vC; varying vec4 vD; flat varying vec3 vK; varying float vZ; varying float vSoft; varying float vUp;
vec3 lit(float sh){
  float up = 0.75+0.35*vUp;
  return uAmb*(0.55+0.6*sh)*up + uSunCol*(sh*sh*1.1+0.08)*up;
}
void main(){
  float kind = vK.x, f = vK.y, fade = vD.y;
  vec4 o;
  if(kind<3.5){
    vec3 v = vol(kind, f, vUv, kind>2.5);
    float al = clamp(v.b*vC.a,0.,1.)*fade;
    vec3 c = vC.rgb*lit(v.g);
    if(kind<1.5){
      // Finer turbulence keeps large blasts crisp and gives them a hotter core.
      vec3 dt_ = fl(vUv*0.8+vec2(vK.z*7., -uTime*0.2));
      float T = pow(v.r,1.15)*vD.x*1.75*(0.85+dt_.r*0.45);
      vec4 fi = fireOut(max(T,0.), 0.85)*fade;
      // Soot glows from the fire inside it.
      c += vec3(0.9,0.22,0.03)*uExposure*vD.x*0.25*smoothstep(0.6,-0.8,vUp)*(0.4+v.g);
      o = vec4(c*al, al)*(1.-fi.a*0.8) + fi;
    } else {
      float g = vD.x*smoothstep(0.9,-0.9,vUp)*(0.35+0.9*(1.-v.g*0.6));
      c += vec3(1.3,0.36,0.05)*g*uExposure;
      o = vec4(c*al, al);
    }
  } else if(kind<4.5){
    vec2 w = fl(vUv*vec2(0.6,0.9)+vec2(vK.z*5., -uTime*0.8)).rg-0.37;
    o = fireOut(plumeFire(f, vUv+w*0.03)*vC.a*fade, 0.7);
    o.rgb *= vC.rgb;
  } else if(kind<5.5){
    float T = tongue(f, vUv).b;
    vec2 c = vUv*2.-1.;
    T = T*vC.a*fade*(1.25-0.6*dot(c,c));
    o = fireOut(T, 0.7); o.rgb *= vC.rgb;
  } else if(kind<6.5){
    float r = length(vUv*2.-1.);
    float g = exp(-r*r*6.)*smoothstep(1.,0.7,r) + exp(-r*r*40.)*0.8;
    o = vec4(vC.rgb*g*vC.a*fade*uExposure, 0.);
  } else if(kind<7.5){
    vec2 c = vUv*2.-1.; float r = length(c);
    float g = exp(-r*r*18.)*1.5 + exp(-r*r*4.)*0.25*smoothstep(1.,0.6,r);
    g += exp(-abs(c.y)*40.)*exp(-abs(c.x)*3.5)*0.8*smoothstep(1.,0.7,abs(c.x));
    o = vec4(vC.rgb*g*vC.a*fade*uExposure, 0.);
  } else {
    vec3 t = tongue(f, vUv);
    o = fireOut((kind<8.5?t.r:t.g)*vC.a*fade, 0.65); o.rgb *= vC.rgb;
  }
  o *= softDepth(vZ, vSoft)*smoothstep(vSoft*2.+0.5, vSoft*7.+2., vZ);
  gl_FragColor = o;
  /*OUT*/
}`;

export interface Puff {
  p: Vec3; v?: Vec3; s0: number; s1?: number; life: number; col?: Col; a?: number; heat?: number;
  drag?: number; g?: number; delay?: number; rot?: number; spin?: number; stretch?: number; axis?: Vec3; anchor?: number;
  /** frame range 0..1 for one-shot sequences */ f0?: number; f1?: number;
  /** share of life spent fading in and out */ fin?: number; fout?: number;
  /** cool the under-glow or heat over life */ cool?: number;
}
interface Live extends Required<Omit<Puff, 'axis'>> { axis: Vec3 | null; kind: number; t: number; seed: number; d: number }

const loop = (k: number) => k === SP.column || k === SP.plume || k === SP.ball || k >= SP.blaze;
const seated = (k: number) => k === SP.blast || k === SP.column || k === SP.plume || k >= SP.blaze;

/** Shared pool of lit volume and fire sprites for the synergy effects. */
export class Sprites {
  private list: Live[] = [];
  private now: number[] = [];
  private geo = new THREE.InstancedBufferGeometry();
  private attrs: THREE.InstancedBufferAttribute[];
  mesh: THREE.Mesh;
  private m: THREE.ShaderMaterial;
  constructor(private fx: Fx, private cap = 700) {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = ([['aA', 4], ['aB', 4], ['aC', 4], ['aD', 4], ['aE', 3]] as [string, number][]).map(([n, s]) => {
      const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * s), s); a.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, a); return a;
    });
    this.geo.instanceCount = 0;
    this.m = mat(fx, VS, FS, {}, { side: THREE.FrontSide });
    this.mesh = new THREE.Mesh(this.geo, this.m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 6.5;
    const bind = bindDepth(fx);
    this.mesh.onBeforeRender = (r, s, c, g, m, gr) => { bind.call(this.mesh, r, s, c, g, m, gr); this.flush(); };
    this.mesh.visible = false; fx.root.add(this.mesh);
    this.run();
    fx.onClear.add(() => { this.list = []; this.geo.instanceCount = 0; queueMicrotask(() => this.run()); });
  }
  private run() { this.fx.run((dt) => this.step(dt)); }

  add(kind: number, o: Puff) {
    if (this.list.length >= this.cap - 150) this.list.shift();
    this.mesh.visible = true;
    const seat = seated(kind);
    this.list.push({
      kind, t: -(o.delay ?? 0), seed: Math.random(), d: 0,
      p: o.p.clone(), v: o.v ? o.v.clone() : V(), s0: o.s0, s1: o.s1 ?? o.s0, life: o.life, col: o.col ?? WHITE, a: o.a ?? 1, heat: o.heat ?? (kind < 2 ? 1 : 0),
      drag: o.drag ?? 0, g: o.g ?? 0, delay: 0, rot: o.rot ?? (seat ? 0 : rnd(0, 6.28)), spin: o.spin ?? 0, stretch: o.stretch ?? (kind === SP.plume || kind === SP.flame ? 2 : kind === SP.blaze ? 1.2 : 1),
      axis: o.axis ? o.axis.clone().normalize() : seat ? V(0, 1, 0) : null, anchor: o.anchor ?? (kind === SP.blast ? 0.74 : kind === SP.column ? 0.9 : seat ? 0.92 : 0),
      f0: o.f0 ?? 0, f1: o.f1 ?? 1, fin: o.fin ?? (kind < 2 ? 0 : 0.15), fout: o.fout ?? 0.35, cool: o.cool ?? 1,
    });
  }

  private drawers = new Set<(s: Sprites) => void>();
  /** `fn` adds sprites with `draw` before each render until the returned function is called. */
  drawer(fn: (s: Sprites) => void) { this.drawers.add(fn); this.mesh.visible = true; return () => { this.drawers.delete(fn); }; }
  /** Add one sprite; only valid inside a drawer. */
  draw(kind: number, p: Vec3, size: number, frame: number, col: Col, a: number, o: { heat?: number; rot?: number; stretch?: number; axis?: Vec3; anchor?: number; seed?: number; fade?: number } = {}) {
    if (a <= 0.001 || this.now.length > 150 * 19) return;
    const seat = seated(kind), ax = o.axis;
    this.now.push(p.x, p.y, p.z, size, kind, frame, o.rot ?? 0, o.stretch ?? (kind === SP.plume ? 2 : 1), col.r, col.g, col.b, a,
      o.heat ?? 0, o.fade ?? 1, o.seed ?? 0.2, o.anchor ?? (seat ? 0.92 : 0), ax ? ax.x : 0, ax ? ax.y : seat ? 1 : 0, ax ? ax.z : 0);
  }

  private step(dt: number) {
    const L = this.list; let n = 0;
    for (const q of L) {
      q.t += dt; if (q.t >= q.life) continue;
      L[n++] = q;
      if (q.t < 0) continue;
      if (q.drag) q.v.multiplyScalar(Math.exp(-q.drag * dt));
      q.v.y -= q.g * dt; q.p.addScaledVector(q.v, dt); q.rot += q.spin * dt;
    }
    L.length = n;
    this.mesh.visible = n > 0 || this.drawers.size > 0;
  }

  private put(i: number, x: number, y: number, z: number, s: number, k: number, f: number, r: number, st: number, cr: number, cg: number, cb: number, a: number, h: number, fd: number, sd: number, an: number, ax: number, ay: number, az: number) {
    const A = this.attrs[0].array as Float32Array, B = this.attrs[1].array as Float32Array, C = this.attrs[2].array as Float32Array, D = this.attrs[3].array as Float32Array, E = this.attrs[4].array as Float32Array;
    const j = i * 4;
    A[j] = x; A[j + 1] = y; A[j + 2] = z; A[j + 3] = s;
    B[j] = k; B[j + 1] = f; B[j + 2] = r; B[j + 3] = st;
    C[j] = cr; C[j + 1] = cg; C[j + 2] = cb; C[j + 3] = a;
    D[j] = h; D[j + 1] = fd; D[j + 2] = sd; D[j + 3] = an;
    E[i * 3] = ax; E[i * 3 + 1] = ay; E[i * 3 + 2] = az;
  }

  private flush() {
    const cam = this.fx.ctx.camera.position, L = this.list;
    for (const q of L) q.d = q.p.distanceToSquared(cam);
    L.sort((a, b) => b.d - a.d);
    let i = 0;
    for (const q of L) {
      if (q.t < 0) continue;
      const u = q.t / q.life, e = 1 - (1 - u) * (1 - u);
      const fade = Math.min(1, q.fin > 0 ? u / q.fin : 1, (1 - u) / q.fout);
      const lp = loop(q.kind);
      const f = lp ? q.seed * 40 + q.t * (q.kind === SP.column ? 10 : q.kind === SP.plume ? 22 : 26) : (q.f0 + (q.f1 - q.f0) * (q.kind < 2 ? Math.pow(u, 0.8) : u)) * 31;
      const fire = q.kind >= SP.plume;
      const a = fire ? q.a * (1 - (1 - q.cool) * u) * (q.kind === SP.glow || q.kind === SP.flare ? (1 - u) * (1 - u) : 1) : q.a;
      const h = q.kind < 2 ? q.heat : q.heat * Math.pow(1 - u, 2);
      this.put(i++, q.p.x, q.p.y, q.p.z, q.s0 + (q.s1 - q.s0) * e, q.kind, f, q.rot, q.stretch, q.col.r, q.col.g, q.col.b, a, h, fade, q.seed, q.anchor, q.axis?.x ?? 0, q.axis?.y ?? 0, q.axis?.z ?? 0);
    }
    const N = this.now; N.length = 0;
    for (const d of this.drawers) d(this);
    for (let j = 0; j < N.length && i < this.cap; j += 19) this.put(i++, N[j], N[j + 1], N[j + 2], N[j + 3], N[j + 4], N[j + 5], N[j + 6], N[j + 7], N[j + 8], N[j + 9], N[j + 10], N[j + 11], N[j + 12], N[j + 13], N[j + 14], N[j + 15], N[j + 16], N[j + 17], N[j + 18]);
    N.length = 0;
    this.geo.instanceCount = i;
    for (const a of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, i * a.itemSize); a.needsUpdate = true; }
  }
}

const pools = new WeakMap<Fx, Sprites>();
export function sprites(fx: Fx) { let s = pools.get(fx); if (!s) pools.set(fx, (s = new Sprites(fx))); return s; }
