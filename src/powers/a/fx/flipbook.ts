import * as THREE from 'three';
import { tex } from './assets';
import { env, ENV_GLSL, keepAlpha } from './env';

interface Sheet { file: string; cols: number; rows: number; fps: number; loop: boolean; add: boolean; aspect: number; base: number; cap: number }
const SHEETS = {
  boom: { file: 'boom', cols: 5, rows: 5, fps: 15, loop: false, add: false, aspect: 1, base: 0, cap: 48 },
  boom2: { file: 'boom2', cols: 5, rows: 5, fps: 15, loop: false, add: false, aspect: 1, base: 0, cap: 48 },
  flame: { file: 'flame', cols: 16, rows: 4, fps: 24, loop: true, add: true, aspect: 0.5, base: 0.85, cap: 160 },
  fireball: { file: 'fireball', cols: 8, rows: 8, fps: 24, loop: true, add: true, aspect: 1, base: 0, cap: 160 },
} satisfies Record<string, Sheet>;
export type SheetId = keyof typeof SHEETS;

const vert = /* glsl */`
attribute vec3 iPos; attribute vec4 iA; attribute vec4 iC;
uniform vec2 uShape; // aspect, base offset
varying vec2 vUv; varying vec4 vC; varying vec3 vF;
void main(){
  float size=iA.x, cs=cos(iA.y), sn=sin(iA.y);
  vec4 mv=viewMatrix*vec4(iPos,1.);
  vec2 c=vec2(position.x*uShape.x,position.y+uShape.y);
  mv.xy+=vec2(c.x*cs-c.y*sn,c.x*sn+c.y*cs)*size;
  vUv=position.xy*0.5+0.5; vC=iC; vF=vec3(iA.z,-mv.z,size);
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
vec2 cell(float f){ return (vec2(mod(f,uGrid.x),uGrid.y-1.-floor(f/uGrid.x))+clamp(vUv,0.01,0.99))/uGrid.xy; }
void main(){
  float n=uGrid.x*uGrid.y, f0=floor(vF.x), k=fract(vF.x);
  float f1=uGrid.z>0.5?mod(f0+1.,n):min(f0+1.,n-1.);
  vec2 a=cell(f0), b=cell(f1);
  vec3 c=mix(texture2D(tMap,a).rgb,texture2D(tMap,b).rgb,k);
  float soft=softZ(vF.y-vF.z*0.4,vF.z*0.8);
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

interface Sprite { p: THREE.Vector3; v: THREE.Vector3; t: number; life: number; s0: number; s1: number; rot: number; f: number; c: THREE.Color; a: number; follow?: () => THREE.Vector3 }
export interface FlipOpts { life?: number; grow?: number; v?: THREE.Vector3; a?: number; i?: number; col?: THREE.ColorRepresentation; rot?: number; delay?: number; follow?: () => THREE.Vector3 }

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
    const s = this.s, n = s.cols * s.rows;
    if (this.list.length >= s.cap) this.list.shift();
    this.list.push({ p: at.clone(), v: o.v?.clone() ?? new THREE.Vector3(), t: -(o.delay ?? 0), life: o.life ?? (s.loop ? 1 : n / s.fps), s0: size, s1: size * (o.grow ?? 1),
      rot: o.rot ?? (s.base ? 0 : (Math.random() - 0.5) * (s.add ? 6.28 : 0.8)), f: s.loop ? Math.random() * n : 0, c: new THREE.Color(o.col ?? 0xffffff).multiplyScalar(o.i ?? 1), a: o.a ?? 1, follow: o.follow });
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
      if (q.follow) q.p.copy(q.follow()); else q.p.addScaledVector(q.v, dt);
      const u = q.t / q.life;
      P.set([q.p.x, q.p.y, q.p.z], j * 3);
      A.set([q.s0 + (q.s1 - q.s0) * u, q.rot, s.loop ? (q.f + q.t * s.fps) % n : Math.min(n - 1.001, (1 - (1 - u) ** 1.5) * (n - 1)), 0], j * 4);
      C.set([q.c.r, q.c.g, q.c.b, q.a * (s.loop ? Math.min(1, u * 6, (1 - u) * 3) : Math.min(1, (1 - u) * 5))], j * 4);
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
  warm(...ids: SheetId[]) { for (const id of ids) this.layer(id); }
  private layer(id: SheetId) { let l = this.layers.get(id); if (!l) { this.layers.set(id, (l = new Layer(SHEETS[id]))); this.root.add(l.mesh); } return l; }
  play(id: SheetId, at: THREE.Vector3, size: number, o: FlipOpts = {}) { this.layer(id).add(at, size, o); }
  update(dt: number, cam: THREE.Vector3) { for (const l of this.layers.values()) l.update(dt, cam); }
  clear() { for (const l of this.layers.values()) l.list.length = 0; }
}
