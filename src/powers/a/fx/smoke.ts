import * as THREE from 'three';
import { tex } from './assets';

/** CPU-simulated, depth-sorted billboards lit with a baked six-way volumetric flipbook. */
export interface Puff {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  life: number; s0: number; s1: number; r: number; g: number; b: number; a: number;
  drag: number; rise: number; floor: number; delay: number; heat: number; spin: number; aspect: number; rot: number; swirl: number; cx: number; cz: number; burn: number;
}
interface Live extends Puff { t: number; seq: number; d: number; seed: number }

const vert = /* glsl */`
attribute vec3 iPos; attribute vec4 iA; attribute vec4 iC; attribute vec4 iB;
uniform vec3 uSun;
varying vec2 vUv; varying vec4 vC; varying vec3 vL; varying vec4 vF; varying float vH; varying float vSoft; varying float vNear; varying float vSeed;
void main(){
  float size=iA.x, rot=iA.y;
  vec4 mv=viewMatrix*vec4(iPos,1.);
  float cs=cos(rot), sn=sin(rot);
  vec2 c=position.xy*vec2(iB.w,1.);
  vec2 o=vec2(c.x*cs-c.y*sn,c.x*sn+c.y*cs)*size;
  vec3 wp=(vec4(o,0.,0.)*viewMatrix).xyz;
  vH=iPos.y+wp.y-iB.x; vSoft=max(0.3,size*0.6);
  mv.xy+=o;
  vec3 L=normalize((viewMatrix*vec4(uSun,0.)).xyz);
  vL=vec3(L.x*cs+L.y*sn,-L.x*sn+L.y*cs,L.z);
  vUv=position.xy*0.5+0.5; vC=iC; vF=vec4(iA.z,iA.w,iB.y,iB.z); vSeed=iB.z;
  vNear=smoothstep(0.2,1.0+size*0.9,-mv.z);
  gl_Position=projectionMatrix*mv;
  // pull depth toward the camera so ground-hugging puffs are not sliced by the floor
  if(iB.x>-9e4){ vec4 q=projectionMatrix*vec4(mv.xyz*(max(0.5,-mv.z-size*0.8)/max(-mv.z,0.5)),1.); gl_Position.z=q.z/q.w*gl_Position.w; }
}`;
const frag = /* glsl */`
uniform sampler2D tA; uniform sampler2D tB; uniform vec3 uSunC; uniform vec3 uSky; uniform vec3 uGnd; uniform vec3 uHeat; uniform vec3 uFogC; uniform float uFog;
varying vec2 vUv; varying vec4 vC; varying vec3 vL; varying vec4 vF; varying float vH; varying float vSoft; varying float vNear; varying float vSeed;
vec2 cell(float f){ return (vec2(mod(f,8.),7.-floor(f/8.))+clamp(vUv,0.01,0.99))/8.; }
void main(){
  float f0=floor(vF.x), f1=min(f0+1.,vF.y), k=fract(vF.x);
  vec2 a=cell(f0), b=cell(f1);
  vec3 A=mix(texture2D(tA,a).rgb,texture2D(tA,b).rgb,k);
  vec3 B=mix(texture2D(tB,a).rgb,texture2D(tB,b).rgb,k);
  float d=B.b;
  // erode thin regions first as the puff ages
  float er=vF.z;
  float al=clamp((d-er)/max(0.05,1.-er),0.,1.); al=pow(al,1.35);
  al*=vC.a*vNear*smoothstep(0.,vSoft,vH);
  if(al<0.004) discard;
  vec3 w=vL*vL;
  float lx=vL.x>0.?A.r:A.g, ly=vL.y>0.?A.b:B.r;
  float lz=vL.z>0.?B.g:(1.-d)*0.55+0.08;
  float sun=lx*w.x+ly*w.y+lz*w.z; sun=sun*(0.75+0.5*B.g);
  float amb=mix(0.45,1.1,A.b*0.7+B.g*0.3);
  vec3 col=vC.rgb*(uSunC*sun*sun*1.6+mix(uGnd,uSky,clamp(A.b*0.8+0.3-B.r*0.3,0.,1.))*amb);
  float det=clamp((A.r+A.g+A.b+B.r)*0.9-0.35,0.,1.);
  float h=clamp(vF.w*(0.1+1.0*d*d)*(0.2+1.5*det*det+0.2*A.b),0.,1.5);
  vec3 fire=mix(vec3(0.6,0.06,0.01),uHeat,smoothstep(0.1,0.7,h))+vec3(1.6,1.0,0.4)*smoothstep(0.9,1.5,h);
  col=mix(col,fire,smoothstep(0.05,0.5,h));
  gl_FragColor=vec4(col,al);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Smoke {
  mesh: THREE.Mesh; u: Record<string, THREE.IUniform>;
  private live: Live[] = []; private free: Live[] = [];
  private geo = new THREE.InstancedBufferGeometry();
  private iPos: THREE.InstancedBufferAttribute; private iA: THREE.InstancedBufferAttribute; private iC: THREE.InstancedBufferAttribute; private iB: THREE.InstancedBufferAttribute;
  wind = new THREE.Vector3(0.6, 0, 0.2);
  constructor(public cap: number) {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n: string, s: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * s), s).setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, a); return a; };
    this.iPos = mk('iPos', 3); this.iA = mk('iA', 4); this.iC = mk('iC', 4); this.iB = mk('iB', 4);
    this.geo.instanceCount = 0;
    const tA = tex('smoke_a.jpg', false, false), tB = tex('smoke_b.jpg', false, false);
    this.u = { tA: { value: tA }, tB: { value: tB }, uSun: { value: new THREE.Vector3(0.5, 0.5, 0.5).normalize() }, uSunC: { value: new THREE.Color(2.2, 1.9, 1.6) },
      uSky: { value: new THREE.Color(0.42, 0.48, 0.58) }, uGnd: { value: new THREE.Color(0.2, 0.18, 0.16) }, uHeat: { value: new THREE.Color(2.6, 0.7, 0.1) }, uFogC: { value: new THREE.Color() }, uFog: { value: 0 } };
    const m = new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: this.u, transparent: true, depthWrite: false });
    this.mesh = new THREE.Mesh(this.geo, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 12; this.mesh.name = 'powersA.smoke';
  }
  get count() { return this.live.length; }
  emit(p: Partial<Puff> & { x: number; y: number; z: number }) {
    if (this.live.length >= this.cap) return;
    const l = this.free.pop() ?? ({} as Live);
    l.x = p.x; l.y = p.y; l.z = p.z; l.vx = p.vx ?? 0; l.vy = p.vy ?? 0; l.vz = p.vz ?? 0;
    l.life = p.life ?? 2.5; l.s0 = p.s0 ?? 0.5; l.s1 = p.s1 ?? 2; l.r = p.r ?? 0.5; l.g = p.g ?? 0.46; l.b = p.b ?? 0.42; l.a = p.a ?? 0.8;
    l.drag = p.drag ?? 2.5; l.rise = p.rise ?? 0.3; l.floor = p.floor ?? -1e5; l.delay = p.delay ?? 0; l.heat = p.heat ?? 0;
    l.swirl = p.swirl ?? 0; l.cx = p.cx ?? 0; l.cz = p.cz ?? 0; l.burn = p.burn ?? 3.5;
    l.spin = p.spin ?? (Math.random() - 0.5) * 0.8; l.aspect = p.aspect ?? 1;
    l.t = -l.delay; l.rot = p.rot ?? Math.random() * 6.283; l.seq = (Math.random() * 4) | 0; l.seed = Math.random(); l.d = 0;
    this.live.push(l);
  }
  clear() { this.free.push(...this.live); this.live.length = 0; this.geo.instanceCount = 0; }
  update(dt: number, cam: THREE.Vector3) {
    const L = this.live; let n = 0;
    for (let i = 0; i < L.length; i++) {
      const p = L[i]; p.t += dt;
      if (p.t >= p.life) { this.free.push(p); continue; }
      L[n++] = p;
      if (p.t < 0) continue;
      const k = Math.exp(-p.drag * dt);
      p.vx = p.vx * k + this.wind.x * (1 - k); p.vz = p.vz * k + this.wind.z * (1 - k); p.vy = p.vy * k + p.rise * (1 - k);
      if (p.swirl) { const a = p.swirl * dt, c = Math.cos(a), s = Math.sin(a), x = p.x - p.cx, z = p.z - p.cz; p.x = p.cx + x * c - z * s; p.z = p.cz + x * s + z * c; const vx = p.vx; p.vx = vx * c - p.vz * s; p.vz = vx * s + p.vz * c; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
      if (p.y < p.floor + p.s0 * 0.3) { p.y = p.floor + p.s0 * 0.3; if (p.vy < 0) { p.vx *= 1.02; p.vz *= 1.02; p.vy = 0; } }
      p.rot += p.spin * dt;
      p.d = (p.x - cam.x) ** 2 + (p.y - cam.y) ** 2 + (p.z - cam.z) ** 2;
    }
    L.length = n;
    L.sort((a, b) => b.d - a.d);
    const P = this.iPos.array as Float32Array, A = this.iA.array as Float32Array, C = this.iC.array as Float32Array, B = this.iB.array as Float32Array;
    let j = 0;
    for (const p of L) {
      if (p.t < 0) continue;
      const u = p.t / p.life, e = 1 - Math.exp(-u * 4.5);
      const size = p.s0 + (p.s1 - p.s0) * (e * 0.8 + u * 0.2);
      P[j * 3] = p.x; P[j * 3 + 1] = p.y; P[j * 3 + 2] = p.z;
      A[j * 4] = size; A[j * 4 + 1] = p.rot; A[j * 4 + 2] = p.seq * 16 + Math.min(14.99, u * 15 + p.seed * 2); A[j * 4 + 3] = p.seq * 16 + 15;
      C[j * 4] = p.r; C[j * 4 + 1] = p.g; C[j * 4 + 2] = p.b; C[j * 4 + 3] = p.a * Math.min(1, p.t / 0.08) * (1 - Math.max(0, (u - 0.55) / 0.45));
      B[j * 4] = p.floor; B[j * 4 + 1] = Math.max(0, u - 0.15) * 0.75; B[j * 4 + 2] = p.heat * Math.max(0, 1 - u * p.burn); B[j * 4 + 3] = p.aspect;
      j++;
    }
    this.geo.instanceCount = j;
    if (j) for (const a of [this.iPos, this.iA, this.iC, this.iB]) { a.clearUpdateRanges(); a.addUpdateRange(0, j * a.itemSize); a.needsUpdate = true; }
  }
}
