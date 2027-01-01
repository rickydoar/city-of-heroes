import * as THREE from 'three';
import { COMMON, FLIP } from './glsl';

export const SHAPE = { glow: 0, spark: 1, smoke: 2, flare: 3, shard: 4, ring: 5, wisp: 6, ember: 7, burst: 8, blast: 9, grit: 10, haze: 11, streak: 12 } as const;
export type Shape = keyof typeof SHAPE;

export interface Emit {
  p: THREE.Vector3;
  v?: THREE.Vector3;
  color: THREE.Color;
  color2?: THREE.Color;
  size?: number;
  size2?: number;
  life?: number;
  shape?: Shape;
  drag?: number;
  grav?: number; // + falls
  alpha?: number;
  stretch?: number;
  spin?: number;
  /** Swirl around vertical axis through this center (rad/s). */
  swirl?: THREE.Vector3;
  swirlSpeed?: number;
  /** Pull toward swirl center, fraction of radius per life. */
  pull?: number;
  delay?: number;
}

const VERT = /* glsl */ `
attribute vec4 aPos; attribute vec4 aVel; attribute vec4 aCol; attribute vec4 aCol2; attribute vec4 aMisc; attribute vec4 aSwirl; attribute vec4 aExt;
uniform float uTime; uniform vec3 uSun;
varying vec2 vUv; varying vec2 vQ; varying vec4 vCol; varying vec3 vLo; varying float vShape; varying float vAge; varying float vSeed; varying vec3 vL; varying float vH; varying float vSize;
void main(){
  float age=uTime-aPos.w; float life=aVel.w;
  if(age<0.||age>life){ gl_Position=vec4(2.,2.,2.,1.); return; }
  float t=age/life;
  float drag=aMisc.z;
  float k=drag>0.001?(1.-exp(-drag*age))/drag:age;
  vec3 p=aPos.xyz+aVel.xyz*k;
  vec3 vel=aVel.xyz*(drag>0.001?exp(-drag*age):1.);
  p.y-=.5*aMisc.w*age*age; vel.y-=aMisc.w*age;
  if(aSwirl.w!=0.||aExt.z!=0.){
    vec3 r=p-aSwirl.xyz; float a=aSwirl.w*age*(1.+aExt.z*t*1.5); float c=cos(a),s=sin(a);
    float sc=max(0.,1.-aExt.z*t*(.4+.6*t));
    r.xz=mat2(c,-s,s,c)*r.xz*sc; if(aExt.z>0.) r.y*=sc*sc;
    p=aSwirl.xyz+r; vel+=vec3(r.z,0.,-r.x)*aSwirl.w*(1.+aExt.z*t*3.) - r*aExt.z*1.5/life;
  }
  float size=mix(aMisc.x,aMisc.y,1.-(1.-t)*(1.-t));
  vec4 mv=viewMatrix*vec4(p,1.);
  vec2 q=position.xy; vQ=q;
  int sh=int(aCol.w+.5);
  vL=normalize((viewMatrix*vec4(uSun,0.)).xyz);
  if(aExt.x>0.){
    vec3 vv=(viewMatrix*vec4(vel,0.)).xyz; vec2 d=vv.xy; float l=length(d);
    d=l>1e-4?d/l:vec2(0.,1.);
    float len=size+min(l*aExt.x, size*40.);
    mv.xy+=d*q.y*len+vec2(-d.y,d.x)*q.x*size;
    vUv=q;
  } else {
    float a=aExt.y*age+aExt.w*6.28;
    if(sh==8||sh==9) a=(aExt.w-.5)*1.2;
    float c=cos(a),s=sin(a);
    mv.xy+=q*size; vUv=mat2(c,-s,s,c)*q;
  }
  vShape=aCol.w; vAge=t; vSeed=aExt.w; vSize=size;
  vH=q.y*size;
  float fade=smoothstep(0.,.06,t)*(1.-smoothstep(.5,1.,t));
  if(sh==8||sh==9) fade=smoothstep(0.,.03,t)*(1.-smoothstep(.7,1.,t));
  if(sh==2||sh==11) fade=smoothstep(0.,.15,t)*(1.-smoothstep(.4,1.,t));
  fade*=smoothstep(size*.6,size*2.+1.5,-mv.z);
  vCol=vec4(mix(aCol.rgb,aCol2.rgb,t),aCol2.w*fade); vLo=aCol2.rgb;
  gl_Position=projectionMatrix*mv;
}`;

const FRAG = /* glsl */ `
${COMMON}
${FLIP}
uniform vec3 uSunCol; uniform vec3 uAmb;
varying vec2 vUv; varying vec2 vQ; varying vec4 vCol; varying vec3 vLo; varying float vShape; varying float vAge; varying float vSeed; varying vec3 vL; varying float vH; varying float vSize;
vec3 lit(float l, float a){
  vec3 n=normalize(vec3(vQ*.9,.6+(l-.5)));
  float d=sat(dot(n,vL)*.6+.4);
  float back=pow(sat(-vL.z),3.)*(1.-a)*.8;
  return uAmb*mix(vec3(1.05,.85,.7),vec3(.85,.95,1.15),vQ.y*.5+.5)*.9 + uSunCol*(d*d*1.1+back);
}
void main(){
  float r=length(vQ);
  vec2 uv=vUv*.5+.5;
  float a=0.; vec3 c=vCol.rgb;
  int s=int(vShape+.5);
  float edge=smoothstep(1.,.75,r);
#ifdef ADDITIVE
  float I=max(c.r,max(c.g,c.b));
  if(s==1||s==7){ // motion-blurred spark / ember
    float core=exp(-r*r*9.); a=core*1.4+exp(-r*r*2.5)*.12*edge;
    if(s==7) a*=.55+.45*sin(uTime*23.+vSeed*90.);
    c=mix(c/max(I,1e-3),vec3(1.,.95,.9),core*.6)*I*(1.6-vAge);
  } else if(s==4){ vec2 q=abs(vUv); float d=q.x*3.+q.y; a=smoothstep(1.,.6,d)*(.4+.6*step(0.,vUv.x))*(.5+.5*sin(uTime*15.+vSeed*40.)); }
  else if(s==6||s==2||s==0||s==11){
    vec3 f=s==0?flip(uPlasma2,uv,vSeed*64.+vAge*40.,8.):flip(uWisp,uv,vSeed*64.+vAge*30.,8.);
    float m=s==0?f.r:f.g*(.4+f.r);
    a=m*edge*(s==0?1.2:1.6); c=heat(m*1.1,vLo/max(I,1e-3)*.8,c/max(I,1e-3))*I;
  } else if(s==8||s==9){
    vec3 f=flip1(uExpl,uv,vAge*16.,5.); float m=f.b*f.g+f.r*f.g*.3;
    a=m*1.5*edge; c=heat(m*1.3,vLo/max(I,1e-3),c/max(I,1e-3))*I;
  } else { float f=max(0.,1.-r); a=exp(-r*r*12.)*.8+f*f*f*.15; }
  gl_FragColor=vec4(c*a*vCol.a*uGain,1.);
#else
  if(s==12){ float n=nz(vec2(vUv.y*.4+vSeed*7.,vSeed*3.)).g; a=exp(-vUv.x*vUv.x*6.)*smoothstep(1.,.2,abs(vUv.y))*(.4+n); gl_FragColor=vec4(c*(uAmb+uSunCol*.5),sat(a*vCol.a)); return; }
  vec3 f;
  if(s==8) f=flip1(uBurst,uv,2.+vAge*22.,5.);
  else if(s==9){ f=flip1(uExpl,uv,vAge*24.,5.); }
  else if(s==6||s==11) f=flip(uWisp,uv,vSeed*64.+vAge*24.,8.);
  else if(s==10){ vec2 q=vUv; float n=nz(q*.2+vSeed*9.).g; f=vec3(.6,step(length(q*vec2(1.,1.4))+n*.4,.8),0.); }
  else f=flip(uSmoke,uv,vSeed*64.+vAge*20.,8.);
  float er=s==2||s==11||s==6? smoothstep(vAge*.6,vAge*.6+.5,f.g+ (1.-vAge)*.3):1.;
  a=f.g*er*(s==8||s==9?smoothstep(.5,.4,max(abs(vUv.x),abs(vUv.y))*.5):edge);
  if(s==9){ float I=max(vLo.r,max(vLo.g,max(vLo.b,1e-3))); c=c*lit(f.r*2.,f.g)*(.4+f.r*1.6)+heat(f.b*1.25,vLo/I*.8,mix(vLo/I,vec3(1.),.25))*f.b*f.b*I*2.5; }
  else c=c*lit(f.r,f.g)*(.35+f.r*1.1);
  if(s!=10) a*=uHasDepth>.5?softZ(vSize*.8+.2):smoothstep(-1.,-.35,vQ.y);
  gl_FragColor=vec4(c,sat(a*vCol.a));
#endif
}`;

const NAMES = ['aPos', 'aVel', 'aCol', 'aCol2', 'aMisc', 'aSwirl', 'aExt'];

export class ParticlePool {
  mesh: THREE.Mesh;
  private bufs: Float32Array[];
  private attrs: THREE.InstancedBufferAttribute[];
  private head = 0;
  private lo = Infinity;
  private hi = -1;
  private wrapped = false;
  private full = false;
  time = 0;
  lastDeath = 0;

  constructor(public cap: number, additive: boolean, shared: Record<string, THREE.IUniform>) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.bufs = NAMES.map(() => new Float32Array(cap * 4));
    this.attrs = this.bufs.map((b, i) => {
      const a = new THREE.InstancedBufferAttribute(b, 4);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute(NAMES[i], a);
      return a;
    });
    g.instanceCount = cap;
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...shared },
      defines: additive ? { ADDITIVE: 1 } : {},
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    m.forceSinglePass = true;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 12 : 8;
    this.mesh.name = 'powersB.particles';
  }

  emit(e: Emit) {
    const i = this.head, o = i * 4;
    this.head = (i + 1) % this.cap;
    if (this.head === 0) this.wrapped = this.full = true;
    if (i < this.lo) this.lo = i;
    if (i > this.hi) this.hi = i;
    const [P, V, C, C2, M, S, X] = this.bufs;
    const life = e.life ?? 1, start = this.time + (e.delay ?? 0);
    this.lastDeath = Math.max(this.lastDeath, start + life);
    P[o] = e.p.x; P[o + 1] = e.p.y; P[o + 2] = e.p.z; P[o + 3] = start;
    V[o] = e.v?.x ?? 0; V[o + 1] = e.v?.y ?? 0; V[o + 2] = e.v?.z ?? 0; V[o + 3] = life;
    C[o] = e.color.r; C[o + 1] = e.color.g; C[o + 2] = e.color.b; C[o + 3] = SHAPE[e.shape ?? 'glow'];
    const c2 = e.color2 ?? e.color;
    C2[o] = c2.r; C2[o + 1] = c2.g; C2[o + 2] = c2.b; C2[o + 3] = e.alpha ?? 1;
    const s = e.size ?? 0.3;
    M[o] = s; M[o + 1] = e.size2 ?? s; M[o + 2] = e.drag ?? 0; M[o + 3] = e.grav ?? 0;
    S[o] = e.swirl?.x ?? 0; S[o + 1] = e.swirl?.y ?? 0; S[o + 2] = e.swirl?.z ?? 0; S[o + 3] = e.swirl ? e.swirlSpeed ?? 2 : 0;
    X[o] = e.stretch ?? (e.shape === 'spark' ? 0.04 : 0); X[o + 1] = e.spin ?? 0; X[o + 2] = e.pull ?? 0; X[o + 3] = Math.random();
  }

  flush() {
    this.mesh.visible = this.time < this.lastDeath;
    if (this.hi < 0) return;
    (this.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = this.full ? this.cap : this.head;
    for (const a of this.attrs) {
      // Ranges from earlier flushes may still be pending if nothing was drawn in between.
      if (this.wrapped || a.updateRanges.length > 16) { a.clearUpdateRanges(); a.addUpdateRange(0, this.cap * 4); }
      else a.addUpdateRange(this.lo * 4, (this.hi - this.lo + 1) * 4);
      a.needsUpdate = true;
    }
    this.lo = Infinity; this.hi = -1; this.wrapped = false;
  }

  clear() { this.bufs[1].fill(0); this.wrapped = true; this.lo = 0; this.hi = 0; this.lastDeath = 0; }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
