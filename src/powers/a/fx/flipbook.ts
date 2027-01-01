import * as THREE from 'three';
import { tex } from './assets';
import { env, ENV_GLSL, keepAlpha } from './env';

interface Sheet { file: string; cols: number; rows: number; fps: number; loop: boolean; add: boolean; aspect: number; base: number; cap: number }
const burst = (file: string, g = 5, base = 0): Sheet => ({ file, cols: g, rows: g, fps: g === 5 ? 15 : 24, loop: false, add: false, aspect: 1, base, cap: 40 });
const SHEETS = {
  boom: burst('boom'), boom2: burst('boom2'), boom3: burst('boom3'), boom4: burst('boom4'),
  gboom: burst('gboom', 8, 0.74), aboom: burst('aboom', 8),
  flame: { file: 'flame', cols: 16, rows: 4, fps: 24, loop: true, add: true, aspect: 0.5, base: 0.85, cap: 160 },
  blaze: { file: 'blaze', cols: 8, rows: 8, fps: 24, loop: true, add: true, aspect: 1, base: 0.86, cap: 60 },
  fireball: { file: 'fireball', cols: 8, rows: 8, fps: 24, loop: true, add: true, aspect: 1, base: 0, cap: 160 },
  fireball2: { file: 'fireball2', cols: 8, rows: 8, fps: 24, loop: true, add: true, aspect: 1, base: 0, cap: 120 },
} satisfies Record<string, Sheet>;
export type SheetId = keyof typeof SHEETS;
export const ALL_SHEETS = Object.keys(SHEETS) as SheetId[];
/** Airborne explosion simulations, each with its own silhouette. */
export const BOOMS: SheetId[] = ['boom', 'boom2', 'aboom', 'boom3', 'boom4'];

const vert = /* glsl */`
attribute vec3 iPos; attribute vec4 iA; attribute vec4 iC;
uniform vec2 uShape; // aspect, base offset
varying vec2 vUv; varying vec4 vC; varying vec3 vF;
void main(){
  float size=iA.x, cs=cos(iA.y), sn=sin(iA.y);
  vec4 mv=viewMatrix*vec4(iPos,1.);
  // iA.w: signed width stretch; negative mirrors the sprite
  vec2 c=vec2(position.x*uShape.x*abs(iA.w),position.y+uShape.y);
  mv.xy+=vec2(c.x*cs-c.y*sn,c.x*sn+c.y*cs)*size;
  vUv=vec2(position.x*sign(iA.w),position.y)*0.5+0.5; vC=iC; vF=vec3(iA.z,-mv.z,size);
  vC.a*=smoothstep(0.3,1.+size,-mv.z);
  gl_Position=projectionMatrix*mv;
  float pull=min(size*0.6,max(0.,-mv.z-0.5));
  vec4 q=projectionMatrix*vec4(mv.xyz*((-mv.z-pull)/max(-mv.z,0.5)),1.);
  gl_Position.z=q.z/q.w*gl_Position.w;
}`;
const frag = /* glsl */`
${ENV_GLSL}
uniform sampler2D tMap; uniform sampler2D tA; uniform vec3 uGrid; // cols, rows, loop
varying vec2 vUv; varying vec4 vC; varying vec3 vF;
vec2 cell(int f){ ivec2 g=ivec2(uGrid.xy+0.5); return (vec2(float(f%g.x),float(g.y-1-f/g.x))+clamp(vUv,0.01,0.99))/uGrid.xy; }
void main(){
  int n=int(uGrid.x*uGrid.y+0.5); float fr=max(vF.x,0.);
  int f0=min(int(floor(fr)),n-1); float k=fr-float(f0);
  int f1=uGrid.z>0.5?(f0+1)%n:min(f0+1,n-1);
  vec2 a=cell(f0), b=cell(f1);
  vec3 c=mix(texture2D(tMap,a).rgb,texture2D(tMap,b).rgb,k);
  float soft=softZ(vF.y-vF.z*0.6,vF.z*0.7);
#ifdef ADD
  gl_FragColor=vec4(c*vC.rgb*uGain*vC.a*soft,1.);
#else
  float al=mix(texture2D(tA,a).r,texture2D(tA,b).r,k)*vC.a*soft;
  if(al<0.004) discard;
  // hot pixels emit; the rest is soot lit by the scene
  float hot=smoothstep(0.04,0.5,c.r-c.b*0.8+max(c.g-0.5,0.));
  vec3 lit=c*(uSunC*1.2+uSky*2.5)*1.6;
  vec3 col=mix(fogged(lit,vF.y),c*c*vec3(3.4,1.9,0.8)*uGain+c*vec3(0.5,0.3,0.15)*uGain,hot)*vC.rgb;
  gl_FragColor=vec4(col,al);
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

interface Sprite { p: THREE.Vector3; v: THREE.Vector3; t: number; life: number; s0: number; s1: number; rot: number; f: number; c: THREE.Color; a: number; w: number; drag: number; follow?: () => THREE.Vector3 }
/** start: fraction of a one-shot sheet to skip. w: width stretch. */
export interface FlipOpts { life?: number; grow?: number; v?: THREE.Vector3; a?: number; i?: number; col?: THREE.ColorRepresentation; rot?: number; delay?: number; start?: number; w?: number; drag?: number; follow?: () => THREE.Vector3 }

class Layer {
  mesh: THREE.Mesh; list: Sprite[] = [];
  private geo = new THREE.InstancedBufferGeometry();
  private attrs: THREE.InstancedBufferAttribute[];
  constructor(private s: Sheet) {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    this.attrs = ([['iPos', 3], ['iA', 4], ['iC', 4]] as const).map(([n, w]) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(s.cap * w), w).setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, a); return a; });
    this.geo.instanceCount = 0;
    const m = keepAlpha(new THREE.ShaderMaterial({
      defines: s.add ? { ADD: 1 } : {}, vertexShader: vert, fragmentShader: frag, transparent: true, depthWrite: false,
      uniforms: { ...env, tMap: { value: tex(`vfx/${s.file}.jpg`, true, false) }, tA: { value: s.add ? null : tex(`vfx/${s.file}_a.jpg`, false, false) }, uGrid: { value: new THREE.Vector3(s.cols, s.rows, s.loop ? 1 : 0) }, uShape: { value: new THREE.Vector2(s.aspect, s.base) } },
    }), s.add);
    this.mesh = new THREE.Mesh(this.geo, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = s.add ? 16 : 13;
  }
  add(at: THREE.Vector3, size: number, o: FlipOpts) {
    const s = this.s, n = s.cols * s.rows, R = Math.random;
    if (this.list.length >= s.cap) this.list.shift();
    this.list.push({ p: at.clone(), v: o.v?.clone() ?? new THREE.Vector3(), t: -(o.delay ?? 0), life: o.life ?? (s.loop ? 1 : n / s.fps), s0: size, s1: size * (o.grow ?? 1),
      rot: o.rot ?? (s.base ? 0 : (R() - 0.5) * (s.add ? 6.28 : 1.6)), f: s.loop ? R() * n : o.start ?? 0, c: new THREE.Color(o.col ?? 0xffffff).multiplyScalar(o.i ?? 1), a: o.a ?? 1,
      w: (o.w ?? 0.9 + R() * 0.2) * (R() < 0.5 ? -1 : 1), drag: o.drag ?? 0, follow: o.follow });
  }
  update(dt: number, cam: THREE.Vector3) {
    if (!this.list.length && !this.geo.instanceCount) return;
    const s = this.s, n = s.cols * s.rows;
    this.list = this.list.filter((q) => (q.t += dt) < q.life);
    if (!s.add) this.list.sort((a, b) => b.p.distanceToSquared(cam) - a.p.distanceToSquared(cam));
    const [P, A, C] = this.attrs.map((a) => a.array as Float32Array);
    let j = 0;
    for (const q of this.list) {
      if (q.t < 0) continue;
      if (q.drag) q.v.multiplyScalar(Math.exp(-q.drag * dt));
      if (q.follow) q.p.copy(q.follow()); else q.p.addScaledVector(q.v, dt);
      const u = q.t / q.life, e = 1 - (1 - u) ** 1.5;
      P.set([q.p.x, q.p.y, q.p.z], j * 3);
      A.set([q.s0 + (q.s1 - q.s0) * e, q.rot, s.loop ? (q.f + q.t * s.fps) % n : Math.min(n - 1.001, (q.f + (1 - q.f) * e) * (n - 1)), q.w], j * 4);
      C.set([q.c.r, q.c.g, q.c.b, q.a * (s.loop ? Math.min(1, u * 6, (1 - u) * 3) : Math.min(1, (1 - u) * 4, q.f > 0 ? u * 12 : 1))], j * 4);
      j++;
    }
    this.geo.instanceCount = j;
    for (const a of this.attrs) a.needsUpdate = true;
  }
}

/** Lazily created layers of simulated fire flipbooks. */
export class Flipbooks {
  private layers = new Map<SheetId, Layer>();
  constructor(private root: THREE.Object3D) {}
  warm(...ids: SheetId[]) { for (const id of ids.length ? ids : ALL_SHEETS) this.layer(id); }
  private layer(id: SheetId) { let l = this.layers.get(id); if (!l) { this.layers.set(id, (l = new Layer(SHEETS[id]))); this.root.add(l.mesh); } return l; }
  play(id: SheetId, at: THREE.Vector3, size: number, o: FlipOpts = {}) { this.layer(id).add(at, size, o); }
  update(dt: number, cam: THREE.Vector3) { for (const l of this.layers.values()) l.update(dt, cam); }
  clear() { for (const l of this.layers.values()) l.list.length = 0; }
}
