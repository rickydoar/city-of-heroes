import * as THREE from 'three';
import { V, shader, type Hue } from './glsl';

/** Ribbon styles. */
export const R = { GLOW: 0, BOLT: 1, FLOW: 2, AIR: 3, BEAM: 4, FILAMENT: 5 } as const;
/** Sprite styles. */
export const S = { GLOW: 0, CORE: 1, FLARE: 2, RING: 3, DARK: 4 } as const;

const vert = /* glsl */`
attribute vec4 aC; attribute vec4 aD; attribute vec4 aP;
varying vec2 vUv; varying vec4 vC; varying vec4 vD; varying vec4 vP; varying float vZ;
void main(){ vUv=uv; vC=aC; vD=aD; vP=aP; vec4 mv=viewMatrix*vec4(position,1.); vZ=-mv.z; gl_Position=projectionMatrix*mv; }`;

const frag = /* glsl */`
varying vec2 vUv; varying vec4 vC; varying vec4 vD; varying vec4 vP; varying float vZ;
void main(){
  int st=int(floor(vP.x+.5)); float seed=vP.y, k=vC.a, soft=softZ(vZ-vP.w*.5,max(vP.w,.05));
  vec3 col=vec3(0.); float a=0.;
  if(st<10){
    float d=abs(vUv.x), along=vUv.y;
    if(st==0){ float g=exp(-d*d*5.)*(1.-d); col=ramp(.35+g*.8,vC.rgb,vD.rgb)*g; a=g*.25; }
    else if(st==1){ // lightning: hairline core inside an ionised sheath
      float core=exp(-d*d*260.), mid=exp(-d*d*28.), halo=exp(-d*5.)*(1.-d);
      col=vD.rgb*halo*1.6+vC.rgb*mid*3.2+mix(vC.rgb,vec3(1.),.8)*core*14.; a=mid*.45+halo*.12;
    } else if(st==2){ // turbulent stream
      vec2 q=vec2(along*.35-uTime*vP.z, vUv.x*.12+seed);
      vec3 n=nz(q), m=nz(vec2(along*.9-uTime*vP.z*1.7, vUv.x*.3+n.r*.3+seed*1.7));
      float body=sat((1.-d)*1.5-(1.-n.r)*.9-(1.-m.b)*.5);
      float t=body*(.45+m.g*.9);
      col=ramp(t*(.4+k*.6),vC.rgb,vD.rgb)*smoothstep(0.,.35,body); a=body*.5;
    } else if(st==3){ // lit air or dust
      vec2 q=vec2(along*.25-uTime*vP.z, vUv.x*.15+seed);
      vec3 n=nz(q), m=nz(vec2(along*.7-uTime*vP.z*1.4,vUv.x*.35+n.r*.25+seed));
      float body=sat((1.-d*d)*1.3-(1.-n.r)*1.1-(1.-m.b)*.6);
      a=body*k*soft; gl_FragColor=vec4(fogged(lit(vC.rgb,.3+m.b*.6),vZ)*a,a); OUT; return;
    } else if(st==4){ // focused beam with travelling pulses
      float n=nz(vec2(along*.5-uTime*vP.z,seed)).r, m=nz(vec2(along*1.3-uTime*vP.z*2.,vUv.x*.2+seed)).g;
      float core=exp(-d*d*60.), body=exp(-d*d*7.)*(.5+n*.8+m*.5), halo=exp(-d*4.)*(1.-d);
      col=vD.rgb*halo*1.2+ramp(.5+body*.5,vC.rgb,vD.rgb)*body+mix(vC.rgb,vec3(1.),.6)*5.*core*(.6+n*.6); a=sat(body)*.35;
    } else { // thin hot filament
      vec3 n=nz(vec2(along*.5-uTime*vP.z,seed));
      float x=vUv.x+(n.r-.5)*.9, brk=smoothstep(.3,.65,n.b);
      float core=exp(-x*x*30.), halo=exp(-x*x*5.)*(1.-d);
      col=(ramp(.6+n.g*.5,vC.rgb,vD.rgb)*core*1.2+vC.rgb*halo*.5)*brk; a=core*.2*brk;
    }
  } else {
    vec2 q=vUv; float r=length(q); if(r>1.) discard;
    if(st==10){ float g=exp(-r*r*6.)*(1.-r); col=mix(vD.rgb,vC.rgb,g)*g*2.; }
    else if(st==11){ // churning plasma core
      vec2 w=rot2(uTime*2.2+r*3.+seed)*q;
      vec3 n=nz(w*.45+seed+uTime*.15), m=nz(rot2(-uTime*3.)*q*.8+n.r*.3+seed);
      float body=sat(1.-r*1.9+(n.r-.5)*.9);
      float fil=smoothstep(.55,.95,m.g)*sat(1.-r*1.1);
      float t=body*body*1.3+fil*.6+m.b*.15*body;
      col=ramp(t,vC.rgb,vD.rgb)*smoothstep(0.,.3,t)+vD.rgb*exp(-r*4.)*(1.-r)*1.5;
      a=smoothstep(0.,.6,body)*.7;
    } else if(st==12){ // anamorphic flash
      float g=exp(-r*r*14.), s=exp(-abs(q.y)*30.)*sq(1.-abs(q.x));
      float an=atan(q.y,q.x)/6.2832; float rays=pow(nzl(vec2(an*3.+seed,.3)).b,4.)*exp(-r*3.5)*(1.-r);
      col=mix(vC.rgb,vec3(1.),g*.7)*(g*3.5+s*1.8)+vC.rgb*(rays*2.+exp(-r*5.)*(1.-r)*.8);
    } else if(st==13){
      float an=atan(q.y,q.x)/6.2832; vec3 n=nzl(vec2(an*4.+seed,r*.6-uTime*.5));
      float x=(r-.75+(n.r-.5)*.2)/.1; float g=exp(-x*x)*smoothstep(.3,.7,n.b+.2)*(1.-smoothstep(.9,1.,r));
      col=ramp(.4+g*.6,vC.rgb,vD.rgb)*g; a=g*.2;
    } else { a=smoothstep(1.,.2,r)*k*soft; gl_FragColor=vec4(vD.rgb*a,a); OUT; return; }
  }
  float f=k*soft*smoothstep(.3,1.5,vZ);
  gl_FragColor=vec4(col*f*uGain,sat(a*f)); OUT;
}`;

type Num = number | ((t: number) => number);
const val = (v: Num, t: number) => (typeof v === 'number' ? v : v(t));
const _t = V(), _v = V(), _s = V(), _p = V();

/** Immediate-mode ribbons and sprites, rebuilt every frame. */
export class Batch {
  mesh: THREE.Mesh;
  private g = new THREE.BufferGeometry();
  private pos: Float32Array; private uv: Float32Array; private c: Float32Array; private d: Float32Array; private p: Float32Array;
  private idx: Uint32Array; private nv = 0; private ni = 0;
  private cam = V(); private right = V(1, 0, 0); private up = V(0, 1, 0);
  private attrs: THREE.BufferAttribute[];

  constructor(private cap = 40000) {
    const mk = (n: string, s: number) => { const a = new THREE.BufferAttribute(new Float32Array(cap * s), s).setUsage(THREE.DynamicDrawUsage); this.g.setAttribute(n, a); return a; };
    this.attrs = [mk('position', 3), mk('uv', 2), mk('aC', 4), mk('aD', 4), mk('aP', 4)];
    [this.pos, this.uv, this.c, this.d, this.p] = this.attrs.map((a) => a.array as Float32Array);
    this.idx = new Uint32Array(cap * 3);
    this.g.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage));
    this.g.setDrawRange(0, 0);
    this.mesh = new THREE.Mesh(this.g, shader(vert, frag));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 17; this.mesh.visible = false;
  }
  begin(cam: THREE.Camera) {
    this.nv = this.ni = 0;
    cam.updateMatrixWorld();
    const e = cam.matrixWorld.elements;
    this.right.set(e[0], e[1], e[2]); this.up.set(e[4], e[5], e[6]); this.cam.set(e[12], e[13], e[14]);
  }
  private vert(x: number, y: number, z: number, u: number, v: number, c: THREE.Color, d: THREE.Color, a: number, st: number, seed: number, sp: number, soft: number) {
    const i = this.nv++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
    const j = i * 4;
    this.c[j] = c.r; this.c[j + 1] = c.g; this.c[j + 2] = c.b; this.c[j + 3] = a;
    this.d[j] = d.r; this.d[j + 1] = d.g; this.d[j + 2] = d.b; this.d[j + 3] = 0;
    this.p[j] = st; this.p[j + 1] = seed; this.p[j + 2] = sp; this.p[j + 3] = soft;
  }
  private quad(a: number, b: number, c: number, d: number) { const I = this.idx; let i = this.ni; I[i++] = a; I[i++] = b; I[i++] = c; I[i++] = a; I[i++] = c; I[i++] = d; this.ni = i; }

  /** `w` is the half width. `tile` scales the texture along the ribbon (per metre). */
  ribbon(pts: ArrayLike<THREE.Vector3>, w: Num, h: Hue | THREE.Color, a: Num, st: number, o?: { seed?: number; speed?: number; tile?: number; minPx?: number }) {
    const n = pts.length;
    if (n < 2 || this.nv + n * 2 > this.cap) return;
    const c = (h as Hue).mid ?? (h as THREE.Color), d = (h as Hue).deep ?? c;
    const seed = o?.seed ?? 0, sp = o?.speed ?? 1.5, tile = o?.tile ?? 0.5, minPx = o?.minPx ?? (st === R.BOLT ? 0.012 : 0.002);
    let along = 0; const base = this.nv;
    for (let i = 0; i < n; i++) {
      const p = pts[i], t = i / (n - 1);
      if (i) along += p.distanceTo(pts[i - 1]);
      _t.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]);
      _v.subVectors(this.cam, p); const dist = _v.length();
      _s.crossVectors(_t, _v).normalize();
      const ww = Math.max(val(w, t), dist * minPx);
      _s.multiplyScalar(ww);
      const al = val(a, t);
      this.vert(p.x + _s.x, p.y + _s.y, p.z + _s.z, 1, along * tile, c, d, al, st, seed, sp, ww);
      this.vert(p.x - _s.x, p.y - _s.y, p.z - _s.z, -1, along * tile, c, d, al, st, seed, sp, ww);
      if (i) { const q = base + i * 2; this.quad(q - 2, q - 1, q + 1, q); }
    }
  }
  sprite(p: THREE.Vector3, size: number, h: Hue, a: number, st: number = S.GLOW, seed = 0, aspect = 1) {
    if (this.nv + 4 > this.cap || a <= 0.002) return;
    const base = this.nv;
    for (let i = 0; i < 4; i++) {
      const x = i === 1 || i === 2 ? 1 : -1, y = i >= 2 ? 1 : -1;
      _p.copy(p).addScaledVector(this.right, x * size * aspect).addScaledVector(this.up, y * size);
      this.vert(_p.x, _p.y, _p.z, x, y, h.mid, h.deep, a, 10 + st, seed, 0, size);
    }
    this.quad(base, base + 1, base + 2, base + 3);
  }
  end() {
    this.g.setDrawRange(0, this.ni); this.mesh.visible = this.ni > 0;
    if (!this.ni) return;
    for (const a of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, this.nv * a.itemSize); a.needsUpdate = true; }
    const ix = this.g.index!; ix.clearUpdateRanges(); ix.addUpdateRange(0, this.ni); ix.needsUpdate = true;
  }
}
