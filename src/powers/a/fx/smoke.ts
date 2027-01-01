import * as THREE from 'three';
import { tex } from './assets';
import { env, ENV_GLSL, keepAlpha } from './env';

/** Quadrants of the simulated smoke atlas. */
export const SIM = { BURST: 0, BILLOW: 1, SOFT: 2, WISP: 3 } as const;

/** CPU-simulated, depth-sorted billboards that play back fluid-simulated flipbooks, relit by the scene sun. */
export interface Puff {
  x: number; y: number; z: number; vx: number; vy: number; vz: number;
  life: number; s0: number; s1: number; r: number; g: number; b: number; a: number;
  drag: number; rise: number; floor: number; delay: number; heat: number; spin: number; aspect: number; rot: number; swirl: number; cx: number; cz: number; burn: number;
  sim: number;
}
interface Live extends Puff { t: number; d: number; seed: number }

const vert = /* glsl */`
attribute vec3 iPos; attribute vec4 iA; attribute vec4 iC; attribute vec4 iB;
uniform vec3 uSun; uniform vec4 uDepthP;
varying vec2 vUv; varying vec4 vC; varying vec3 vL; varying vec4 vF; varying vec4 vS; varying vec2 vUp;
void main(){
  float size=iA.x, rot=iA.y;
  vec4 mv=viewMatrix*vec4(iPos,1.);
  float cs=cos(rot), sn=sin(rot);
  vec2 c=position.xy*vec2(iB.w,1.);
  vec2 o=vec2(c.x*cs-c.y*sn,c.x*sn+c.y*cs)*size;
  vec3 wp=(vec4(o,0.,0.)*viewMatrix).xyz;
  mv.xy+=o;
  vec3 L=normalize((viewMatrix*vec4(uSun,0.)).xyz);
  vL=vec3(L.x*cs+L.y*sn,-L.x*sn+L.y*cs,L.z);
  vUp=vec2(sn,cs);
  vUv=position.xy*0.5+0.5; vC=iC; vF=vec4(iA.z,iA.w,iB.y,iB.z);
  vS=vec4(iPos.y+wp.y-iB.x, max(0.3,size*0.5), smoothstep(0.3,1.2+size*1.1,-mv.z), -mv.z);
  gl_Position=projectionMatrix*mv;
  // Pull depth toward the camera so puffs resting on the ground aren't sliced in half.
  float pull=min(size*0.7,max(0.,-mv.z-0.5));
  vec4 q=projectionMatrix*vec4(mv.xyz*((-mv.z-pull)/max(-mv.z,0.5)),1.);
  gl_Position.z=q.z/q.w*gl_Position.w;
}`;
const frag = /* glsl */`
${ENV_GLSL}
uniform sampler2D tMap;
varying vec2 vUv; varying vec4 vC; varying vec3 vL; varying vec4 vF; varying vec4 vS; varying vec2 vUp;
// Cell indices are computed in integers from rounded varyings: interpolation error in a constant
// varying (2.0 arriving as 1.9999998) otherwise sends part of a quad to the wrong atlas cell.
vec3 cell(int f, int sim){
  int g=sim==0?5:8;
  vec2 q=vec2(float(sim%2),float(1-sim/2));
  vec2 c=vec2(float(f%g),float(g-1-f/g));
  return texture2D(tMap,(q+(c+clamp(vUv,0.01,0.99))/float(g))*0.5).rgb;
}
void main(){
  int sim=int(floor(vF.y+0.5)), n=sim==0?25:64;
  float fr=max(vF.x,0.);
  int f0=min(int(floor(fr)),n-1); float k=fr-float(f0);
  int f1=sim==0?min(f0+1,n-1):(f0+1)%n;
  vec3 T=mix(cell(f0,sim),cell(f1,sim),k);
  float d=T.g, er=vF.z;
  float al=clamp((d-er)/max(0.05,1.-er),0.,1.);
  vec2 p=vUv*2.-1.;
  // The fade toward the floor is eroded by density so it never draws a straight line.
  float fl=clamp(vS.x/vS.y,0.,1.);
  al*=smoothstep(0.,1.,fl*1.5-(1.-d)*0.5*(1.-fl));
  al*=vC.a*vS.z*softZ(vS.w-vS.y*1.4,vS.y*1.4)*smoothstep(1.,0.8,length(p));
  if(al<0.004) discard;
  float shade=T.r*2.;
  // broad form shading from the sun direction, fine billow detail from the simulation
  vec3 N=normalize(vec3(p*0.9,0.55));
  float form=clamp(dot(N,vL)*0.6+0.5,0.,1.);
  float back=clamp(-vL.z,0.,1.);
  float rim=back*(1.-T.b)*1.6;
  float sun=(form*form*1.5+rim)*mix(1.,shade,0.85);
  float up=clamp(dot(p,vUp)*0.5+0.55,0.,1.);
  vec3 col=vC.rgb*(uSunC*sun+mix(uGnd,uSky,up)*mix(0.75,1.25,clamp(shade*0.6,0.,1.))*(1.1-T.b*0.35));
  if(vF.w>0.001){
    // Fire burns inside the dense core and cools through a blackbody ramp into soot.
    // flames show through the crevices between billows
    float crev=smoothstep(1.6,0.2,shade);
    float h=clamp(vF.w*smoothstep(0.1,1.,T.b)*(0.7+crev*0.6),0.,1.5);
    vec3 fire=mix(vec3(0.6,0.06,0.005),vec3(2.2,0.5,0.05),smoothstep(0.25,0.9,h));
    fire=mix(fire,vec3(3.6,1.4,0.3),smoothstep(0.95,1.5,h));
    col=mix(col,col*0.5,smoothstep(0.3,1.,h))+fire*smoothstep(0.1,1.,h)*uGain;
  }
  gl_FragColor=vec4(fogged(col,vS.w),min(al,1.));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class Smoke {
  mesh: THREE.Mesh;
  private live: Live[] = []; private free: Live[] = [];
  private geo = new THREE.InstancedBufferGeometry();
  private iPos: THREE.InstancedBufferAttribute; private iA: THREE.InstancedBufferAttribute; private iC: THREE.InstancedBufferAttribute; private iB: THREE.InstancedBufferAttribute;
  wind = new THREE.Vector3(0.8, 0, 0.3);
  constructor(public cap: number) {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n: string, s: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * s), s).setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, a); return a; };
    this.iPos = mk('iPos', 3); this.iA = mk('iA', 4); this.iC = mk('iC', 4); this.iB = mk('iB', 4);
    this.geo.instanceCount = 0;
    const m = keepAlpha(new THREE.ShaderMaterial({ vertexShader: vert, fragmentShader: frag, uniforms: { ...env, tMap: { value: tex('vfx/smoke_atlas.jpg', false, false) } }, transparent: true, depthWrite: false }));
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
    l.spin = p.spin ?? (Math.random() - 0.5) * 0.6; l.aspect = p.aspect ?? 1;
    l.sim = p.sim ?? (l.a < 0.3 ? SIM.WISP : Math.random() < 0.5 ? SIM.BILLOW : SIM.SOFT);
    // the simulated puffs fill more of their frame than the sprites these sizes were tuned for
    const k = l.sim === SIM.BURST ? 1.05 : 0.85; l.s0 *= k; l.s1 *= k;
    if (l.sim === SIM.WISP) l.a = Math.min(1, l.a * 1.4);
    l.t = -l.delay; l.rot = p.rot ?? Math.random() * 6.283; l.seed = Math.random(); l.d = 0;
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
      const u = p.t / p.life, e = 1 - Math.exp(-u * 4.5), burst = p.sim === SIM.BURST;
      const size = burst ? p.s1 * (0.8 + u * 0.4) : p.s0 + (p.s1 - p.s0) * (e * 0.8 + u * 0.2);
      P[j * 3] = p.x; P[j * 3 + 1] = p.y; P[j * 3 + 2] = p.z;
      A[j * 4] = size; A[j * 4 + 1] = p.rot; A[j * 4 + 2] = burst ? Math.min(23.99, 1 + (1 - (1 - u) ** 1.6) * 23) : (p.seed * 64 + p.t * 22) % 64; A[j * 4 + 3] = p.sim;
      C[j * 4] = p.r; C[j * 4 + 1] = p.g; C[j * 4 + 2] = p.b; C[j * 4 + 3] = p.a * Math.min(1, p.t / (burst ? 0.04 : 0.12)) * (1 - Math.max(0, (u - (burst ? 0.75 : 0.5)) / (burst ? 0.25 : 0.5)));
      B[j * 4] = p.floor; B[j * 4 + 1] = burst ? 0 : Math.max(0, u - 0.2) * 0.6; B[j * 4 + 2] = p.heat * Math.max(0, 1 - u * p.burn); B[j * 4 + 3] = p.aspect;
      j++;
    }
    this.geo.instanceCount = j;
    if (j) for (const a of [this.iPos, this.iA, this.iC, this.iB]) { a.clearUpdateRanges(); a.addUpdateRange(0, j * a.itemSize); a.needsUpdate = true; }
  }
}
