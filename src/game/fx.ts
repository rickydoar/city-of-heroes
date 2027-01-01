import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';

const VERT = /* glsl */ `
attribute vec3 iPos; attribute vec3 iVel; attribute vec4 iCol; attribute vec3 iMisc;
uniform float uStretch; varying vec2 vUv; varying vec4 vCol; varying float vSeed;
void main(){
  vUv=position.xy; vCol=iCol; vSeed=iMisc.y;
  vec4 mv=viewMatrix*vec4(iPos,1.);
  float s=iMisc.x;
  if(uStretch>0.){
    vec2 d=(viewMatrix*vec4(iVel,0.)).xy; float l=length(d); vec2 t=l>1e-4?d/l:vec2(0.,1.); vec2 n=vec2(-t.y,t.x);
    mv.xy+=n*position.x*s+t*position.y*(s+l*uStretch);
  } else { float c=cos(iMisc.z), q=sin(iMisc.z); mv.xy+=mat2(c,-q,q,c)*position.xy*s; }
  gl_Position=projectionMatrix*mv;
}`;
const NOISE = `float h(vec2 p){return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453);}
float n2(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*(3.-2.*f);return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+vec2(1,1)),f.x),f.y);}
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<4;i++){s+=a*n2(p);p=p*2.1+3.7;a*=.5;}return s;}`;

export interface Emit { drag?: number; grav?: number; grow?: number; swirl?: number }

/** Instanced soft sprites. `streak` stretches along velocity; otherwise noise-eroded puffs. */
class Pool {
  mesh: THREE.Mesh;
  private a: Record<'iPos' | 'iVel' | 'iCol' | 'iMisc', THREE.InstancedBufferAttribute>;
  private d: Float32Array; // life, max, size, drag, grav, grow, r, g, b, alpha, spin
  private i = 0; private live = false;
  constructor(private n: number, streak: boolean, additive: boolean) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (k: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * k), k).setUsage(THREE.DynamicDrawUsage);
    this.a = { iPos: mk(3), iVel: mk(3), iCol: mk(4), iMisc: mk(3) };
    for (const k in this.a) g.setAttribute(k, (this.a as any)[k]);
    g.instanceCount = n;
    this.d = new Float32Array(n * 11);
    const frag = streak
      ? `varying vec2 vUv; varying vec4 vCol; varying float vSeed; void main(){ float r=length(vUv); float a=pow(max(0.,1.-r),1.6); gl_FragColor=vec4(vCol.rgb*a*vCol.a,1.); }`
      : `varying vec2 vUv; varying vec4 vCol; varying float vSeed; ${NOISE}
        void main(){ float r=length(vUv); float f=fbm(vUv*2.2+vSeed*17.+vec2(0.,vCol.a*1.5)); float m=max(0.,1.-r); float a=smoothstep(.0,.8,m*m*1.6*(.35+f*1.3)-.12)*vCol.a;
        ${additive ? 'gl_FragColor=vec4(mix(vCol.rgb,vCol.rgb*vec3(1.,.8,.7)+vec3(.25)*a,a)*a*(.5+f),1.);' : 'gl_FragColor=vec4(vCol.rgb*(.65+.5*f+.25*vUv.y),a*.5);'} }`;
    const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: frag, uniforms: { uStretch: { value: streak ? 0.025 : 0 } }, transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 6 : 5; this.mesh.visible = false;
  }
  emit(p: Vec3, v: Vec3, c: THREE.Color, size: number, life: number, o: Emit = {}, alpha = 1) {
    const i = this.i; this.i = (i + 1) % this.n;
    this.a.iPos.setXYZ(i, p.x, p.y, p.z); this.a.iVel.setXYZ(i, v.x, v.y, v.z); this.a.iMisc.setXYZ(i, size, Math.random() * 10, Math.random() * 6.28);
    this.d.set([life, life, size, o.drag ?? 1.5, o.grav ?? 0, o.grow ?? -0.6, c.r, c.g, c.b, alpha, (Math.random() - 0.5) * 1.5], i * 11);
    this.live = true; this.mesh.visible = true;
  }
  update(dt: number) {
    if (!this.live) return;
    const P = this.a.iPos.array as Float32Array, V = this.a.iVel.array as Float32Array, C = this.a.iCol.array as Float32Array, M = this.a.iMisc.array as Float32Array, D = this.d;
    let any = false;
    for (let i = 0; i < this.n; i++) {
      const o = i * 11, j = i * 3;
      if (D[o] <= 0) { M[j] = 0; continue; }
      any = true; D[o] -= dt;
      const k = Math.max(0, D[o] / D[o + 1]), dr = Math.exp(-D[o + 3] * dt);
      V[j] *= dr; V[j + 1] = V[j + 1] * dr - D[o + 4] * dt; V[j + 2] *= dr;
      P[j] += V[j] * dt; P[j + 1] += V[j + 1] * dt; P[j + 2] += V[j + 2] * dt;
      M[j] = Math.max(0, D[o + 2] * (1 + D[o + 5] * (1 - k))); M[j + 2] += D[o + 10] * dt;
      C[i * 4] = D[o + 6]; C[i * 4 + 1] = D[o + 7]; C[i * 4 + 2] = D[o + 8]; C[i * 4 + 3] = D[o + 9] * Math.min(1, k * 2) * Math.min(1, (1 - k) * 12 + 0.2);
    }
    for (const k in this.a) (this.a as any)[k].needsUpdate = true;
    this.live = any; if (!any) this.mesh.visible = false;
  }
  dispose() { this.mesh.removeFromParent(); this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

const _p = new THREE.Vector3(), _v = new THREE.Vector3(), _c = new THREE.Color();
const R = Math.random;

/** Restrained celebratory effects for level-ups, power choice and respawn. */
export class Fx {
  scale: number;
  sparks: Pool; glow: Pool; dust: Pool;
  constructor(private ctx: GameContext) {
    this.scale = { low: 0.4, medium: 0.65, high: 1, ultra: 1.3 }[ctx.quality] ?? 1;
    this.sparks = new Pool(Math.round(1600 * this.scale), true, true);
    this.glow = new Pool(Math.round(360 * this.scale), false, true);
    this.dust = new Pool(Math.round(160 * this.scale), false, false);
    ctx.scene.add(this.dust.mesh, this.glow.mesh, this.sparks.mesh);
  }
  n(c: number) { return Math.max(1, Math.round(c * this.scale)); }
  private col(c: THREE.ColorRepresentation, gain: number) { _c.set(c); const hsl = { h: 0, s: 0, l: 0 }; _c.getHSL(hsl); return _c.setHSL(hsl.h, hsl.s * 0.8, Math.min(hsl.l, 0.6)).multiplyScalar(gain); }

  burst(p: Vec3, count: number, speed: number, color: THREE.ColorRepresentation, size = 0.05, life = 1, o: Emit & { up?: number; gain?: number; spread?: number } = {}) {
    const c = this.col(color, o.gain ?? 5);
    for (let i = this.n(count); i > 0; i--) {
      _v.randomDirection().multiplyScalar(speed * (0.25 + R() * 0.75)); _v.y += (o.up ?? 0) * (0.4 + R());
      _p.copy(p); if (o.spread) _p.add(_w.randomDirection().multiplyScalar(o.spread * R()));
      this.sparks.emit(_p, _v, c, size * (0.5 + R()), life * (0.4 + R() * 0.8), { drag: o.drag ?? 2, grav: o.grav ?? 3 });
    }
  }
  puff(p: Vec3, count: number, radius: number, color: THREE.ColorRepresentation, life = 1.2, o: Emit & { speed?: number; gain?: number; up?: number; alpha?: number } = {}) {
    const c = this.col(color, o.gain ?? 1.2);
    for (let i = this.n(count); i > 0; i--) {
      _w.randomDirection(); _p.copy(p).addScaledVector(_w, radius * 0.5 * R());
      _v.copy(_w).multiplyScalar((o.speed ?? radius) * (0.3 + R())); _v.y += o.up ?? 0;
      this.glow.emit(_p, _v, c, radius * (0.35 + R() * 0.4), life * (0.6 + R() * 0.6), { drag: o.drag ?? 2.5, grow: o.grow ?? 0.8, grav: o.grav ?? -0.5 }, o.alpha ?? 0.5);
    }
  }
  /** Dust pushed outward along the ground. */
  groundDust(p: Vec3, radius: number, count = 28) {
    _c.setRGB(0.2, 0.19, 0.18);
    for (let i = this.n(count); i > 0; i--) {
      const a = R() * 6.283, s = radius * (0.8 + R() * 0.9);
      _p.set(p.x + Math.cos(a) * 0.8, p.y + 0.3 + R() * 0.4, p.z + Math.sin(a) * 0.8); _v.set(Math.cos(a) * s, 0.4 + R(), Math.sin(a) * s);
      this.dust.emit(_p, _v, _c, 0.6 + R() * 0.8 + radius * 0.06, 1.6 + R() * 1.4, { drag: 1.8, grow: 2.2 }, 0.45);
    }
  }
  /** Rising motes spiralling around a body. */
  ascend(p: Vec3, color: THREE.ColorRepresentation, count = 80, radius = 1.2, height = 6) {
    const c = this.col(color, 5);
    for (let i = this.n(count); i > 0; i--) {
      const a = R() * 6.283, r = radius * (0.5 + R());
      _p.set(p.x + Math.cos(a) * r, p.y + R() * 1.5, p.z + Math.sin(a) * r); _v.set(-Math.sin(a) * 2.5, height * (0.4 + R()), Math.cos(a) * 2.5);
      this.sparks.emit(_p, _v, c, 0.025 + R() * 0.035, 0.8 + R() * 1.2, { drag: 0.8, grav: -1 });
    }
  }
  mote(p: Vec3, v: Vec3, color: THREE.ColorRepresentation, size = 0.04, life = 1) { this.sparks.emit(p, v, this.col(color, 5), size, life, { drag: 0.6 }); }
  celebrate(p: Vec3, color: THREE.ColorRepresentation, big = false, color2: THREE.ColorRepresentation = color) {
    const mid = p.clone(); mid.y += 1.1;
    this.ascend(p, color, big ? 260 : 120, big ? 2 : 1.1, big ? 10 : 6);
    this.burst(mid, big ? 160 : 50, big ? 16 : 7, color2, 0.04, 1.1);
    this.puff(mid, big ? 26 : 10, big ? 3.5 : 1.6, color, big ? 1.6 : 1.1, { up: 1.5, speed: big ? 7 : 2.5, alpha: 0.35 });
    this.groundDust(p, big ? 9 : 4, big ? 40 : 16);
    try { this.ctx.render.light(mid, color, big ? 60 : 20, big ? 30 : 14, big ? 1.4 : 0.9); } catch { /* optional */ }
  }
  update(dt: number) { this.sparks.update(dt); this.glow.update(dt); this.dust.update(dt); }
  dispose() { this.sparks.dispose(); this.glow.dispose(); this.dust.dispose(); }
}
const _w = new THREE.Vector3();
