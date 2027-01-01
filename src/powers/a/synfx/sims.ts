import * as THREE from 'three';
import { tex } from '../fx/assets';
import { V, rr, shader, type Hue } from './glsl';

interface Sheet { file: string; cols: number; rows: number; loop: boolean; alpha: boolean; aspect?: number; base?: number }
const SHEETS = {
  boom: { file: 'boom', cols: 5, rows: 5, loop: false, alpha: true },
  boom2: { file: 'boom2', cols: 5, rows: 5, loop: false, alpha: true },
  boom3: { file: 'boom3', cols: 5, rows: 5, loop: false, alpha: true },
  boom4: { file: 'boom4', cols: 5, rows: 5, loop: false, alpha: true },
  aboom: { file: 'aboom', cols: 8, rows: 8, loop: false, alpha: true },
  gboom: { file: 'gboom', cols: 8, rows: 8, loop: false, alpha: true, base: 0.74 },
  ball: { file: 'fireball', cols: 8, rows: 8, loop: true, alpha: false },
  ball2: { file: 'fireball2', cols: 8, rows: 8, loop: true, alpha: false },
  flame: { file: 'flame', cols: 16, rows: 4, loop: true, alpha: false, aspect: 0.5, base: 0.85 },
  blaze: { file: 'blaze', cols: 8, rows: 8, loop: true, alpha: false, base: 0.86 },
} satisfies Record<string, Sheet>;
export type SimId = keyof typeof SHEETS;
export const BOOMS: SimId[] = ['boom', 'boom2', 'boom3'];
export const FIRES: SimId[] = ['boom', 'boom2', 'boom3', 'boom4', 'aboom'];

const vert = /* glsl */`
attribute vec3 iPos; attribute vec4 iA; attribute vec4 iC; attribute vec4 iD; attribute vec4 iS;
uniform vec2 uShape;
varying vec2 vUv; varying vec4 vC; varying vec4 vD; varying vec4 vS; varying vec3 vF;
void main(){
  float size=iA.x, cs=cos(iA.y), sn=sin(iA.y);
  vec4 mv=viewMatrix*vec4(iPos,1.);
  vec2 c=vec2(position.x*uShape.x*abs(iA.w),position.y+uShape.y);
  mv.xy+=vec2(c.x*cs-c.y*sn,c.x*sn+c.y*cs)*size;
  vUv=vec2(position.x*sign(iA.w),position.y)*.5+.5; vC=iC; vD=iD; vS=iS; vF=vec3(iA.z,-mv.z,size);
  vC.a*=smoothstep(1.+size*1.2,2.+size*2.6,-mv.z);
  gl_Position=projectionMatrix*mv;
  float pull=min(size*.6,max(0.,-mv.z-.5));
  vec4 q=projectionMatrix*vec4(mv.xyz*((-mv.z-pull)/max(-mv.z,.5)),1.);
  gl_Position.z=q.z/q.w*gl_Position.w;
}`;
const frag = /* glsl */`
uniform sampler2D tMap; uniform sampler2D tA; uniform vec3 uGrid;
varying vec2 vUv; varying vec4 vC; varying vec4 vD; varying vec4 vS; varying vec3 vF;
vec2 cell(int f){ ivec2 g=ivec2(uGrid.xy+.5); return (vec2(float(f%g.x),float(g.y-1-f/g.x))+clamp(vUv,.01,.99))/uGrid.xy; }
void main(){
  int n=int(uGrid.x*uGrid.y+.5); float fr=max(vF.x,0.);
  int f0=min(int(floor(fr)),n-1); float k=fr-float(f0);
  int f1=uGrid.z>.5?(f0+1)%n:min(f0+1,n-1);
  vec2 a=cell(f0), b=cell(f1);
  vec3 c=mix(texture2D(tMap,a).rgb,texture2D(tMap,b).rgb,k);
  float soft=softZ(vF.y-vF.z*.6,vF.z*.7)*vC.a;
  // heat read back out of the fire simulation and remapped onto another element's ramp
  float lum=dot(c,vec3(.45,.45,.1));
  float t=pow(lum,.75)*vD.a;
#ifdef HAS_A
  float al=mix(texture2D(tA,a).r,texture2D(tA,b).r,k);
  float hot=smoothstep(.03,.4,c.r-c.b*.8+max(c.g-.5,0.));
  float shade=clamp(lum*6.,.3,2.2);
  vec3 smoke=fogged(vS.rgb*(uSunC*.8+uSky*1.6)*shade,vF.y);
  float glow=hot*smoothstep(.02,.3,t);
  float occ=al*mix(vS.a,.75,glow);
  vec3 col=smoke*al*vS.a*(1.-glow*.8)+ramp(t*1.35,vC.rgb,vD.rgb)*glow*al*uGain;
  gl_FragColor=vec4(col*soft,occ*soft);
#else
  float m=smoothstep(.02,.3,lum);
  gl_FragColor=vec4(ramp(t*1.5,vC.rgb,vD.rgb)*m*soft*uGain,m*vS.a*soft);
#endif
  OUT;
}`;

export interface SimOpts { life?: number; grow?: number; v?: THREE.Vector3; a?: number; heat?: number; cool?: number; smoke?: number; smokeC?: THREE.Color; rot?: number; delay?: number; start?: number; end?: number; w?: number; drag?: number; follow?: (o: THREE.Vector3) => THREE.Vector3 | void; spin?: number; fps?: number }
export interface Sim { p: THREE.Vector3; v: THREE.Vector3; t: number; life: number; s0: number; s1: number; rot: number; f0: number; f1: number; h: Hue; a: number; heat: number; cool: number; smoke: number; sc: THREE.Color; w: number; drag: number; follow?: SimOpts['follow']; spin: number; fps: number }

class Layer {
  mesh: THREE.Mesh; list: Sim[] = [];
  private g = new THREE.InstancedBufferGeometry(); private attrs: THREE.InstancedBufferAttribute[];
  constructor(readonly s: Sheet, private cap = 120) {
    this.g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.g.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = ([['iPos', 3], ['iA', 4], ['iC', 4], ['iD', 4], ['iS', 4]] as const).map(([n, w]) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * w), w).setUsage(THREE.DynamicDrawUsage); this.g.setAttribute(n, a); return a; });
    const m = shader(vert, frag, { tMap: { value: tex(`vfx/${s.file}.jpg`, true, false) }, tA: { value: s.alpha ? tex(`vfx/${s.file}_a.jpg`, false, false) : null }, uGrid: { value: V(s.cols, s.rows, s.loop ? 1 : 0) }, uShape: { value: new THREE.Vector2(s.aspect ?? 1, s.base ?? 0) } }, { defines: s.alpha ? { HAS_A: 1 } : {} });
    this.mesh = new THREE.Mesh(this.g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = s.alpha ? 14 : 16; this.mesh.visible = false;
  }
  add(q: Sim) { if (this.list.length >= this.cap) this.list.shift(); this.list.push(q); }
  update(dt: number, cam: THREE.Vector3) {
    if (!this.list.length && !this.mesh.visible) return;
    const s = this.s, n = s.cols * s.rows;
    this.list = this.list.filter((q) => (q.t += dt) < q.life);
    if (s.alpha) this.list.sort((a, b) => b.p.distanceToSquared(cam) - a.p.distanceToSquared(cam));
    const [P, A, C, D, S] = this.attrs.map((a) => a.array as Float32Array);
    let j = 0;
    for (const q of this.list) {
      if (q.t < 0) continue;
      if (q.drag) q.v.multiplyScalar(Math.exp(-q.drag * dt));
      if (q.follow) { const r = q.follow(q.p); if (r) q.p.copy(r); } else q.p.addScaledVector(q.v, dt);
      q.rot += q.spin * dt;
      const u = q.t / q.life, e = 1 - (1 - u) ** 1.7;
      P[j * 3] = q.p.x; P[j * 3 + 1] = q.p.y; P[j * 3 + 2] = q.p.z;
      const o = j * 4, fade = s.loop ? Math.min(1, u * 8, (1 - u) * 4) : Math.min(1, (1 - u) * 4, u * 14);
      A[o] = q.s0 + (q.s1 - q.s0) * e; A[o + 1] = q.rot; A[o + 2] = s.loop ? (q.f0 + q.t * q.fps) % n : Math.min(n - 1.001, (q.f0 + (q.f1 - q.f0) * e) * (n - 1)); A[o + 3] = q.w;
      C[o] = q.h.mid.r; C[o + 1] = q.h.mid.g; C[o + 2] = q.h.mid.b; C[o + 3] = q.a * fade;
      D[o] = q.h.deep.r; D[o + 1] = q.h.deep.g; D[o + 2] = q.h.deep.b; D[o + 3] = q.heat * Math.max(0, 1 - u * q.cool);
      S[o] = q.sc.r; S[o + 1] = q.sc.g; S[o + 2] = q.sc.b; S[o + 3] = q.smoke;
      j++;
    }
    this.g.instanceCount = j; this.mesh.visible = j > 0;
    if (j) for (const a of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, j * a.itemSize); a.needsUpdate = true; }
  }
}

/** Simulated fire flipbooks recoloured for any element. */
export class Sims {
  private layers = new Map<SimId, Layer>();
  constructor(private root: THREE.Object3D) {}
  private layer(id: SimId) { let l = this.layers.get(id); if (!l) { this.layers.set(id, (l = new Layer(SHEETS[id]))); l.mesh.renderOrder += this.lift; this.root.add(l.mesh); } return l; }
  warm(...ids: SimId[]) { for (const id of ids) this.layer(id); }
  play(id: SimId, at: THREE.Vector3, size: number, h: Hue, o: SimOpts = {}): Sim {
    const l = this.layer(id), s = l.s, n = s.cols * s.rows;
    const q: Sim = { p: at.clone(), v: o.v?.clone() ?? V(), t: -(o.delay ?? 0), life: o.life ?? 1.2, s0: size, s1: size * (o.grow ?? 1), rot: o.rot ?? (s.base ? 0 : s.loop ? rr(0, 6.28) : rr(-0.8, 0.8)),
      f0: s.loop ? rr(0, n) : o.start ?? 0, f1: o.end ?? 1, h, a: o.a ?? 1, heat: o.heat ?? 1, cool: o.cool ?? 0, smoke: o.smoke ?? (s.alpha ? 0.8 : 0.35), sc: o.smokeC ?? h.smoke,
      w: (o.w ?? rr(0.9, 1.15)) * (Math.random() < 0.5 ? -1 : 1), drag: o.drag ?? 0, follow: o.follow, spin: o.spin ?? 0, fps: o.fps ?? 30 };
    l.add(q); return q;
  }
  update(dt: number, cam: THREE.Vector3) { for (const l of this.layers.values()) l.update(dt, cam); }
  /** Draw over or under other smoke. */
  over(on: boolean) { this.lift = on ? 10 : 0; for (const l of this.layers.values()) l.mesh.renderOrder = (l.s.alpha ? 14 : 16) + this.lift; }
  private lift = 0;
  clear() { for (const l of this.layers.values()) l.list.length = 0; this.over(false); }
}
