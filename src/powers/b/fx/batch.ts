import * as THREE from 'three';
import { COMMON, FLIP } from './glsl';

/** Immediate-mode sprite styles. */
export const SPRITE = { glow: 0, flare: 1, halo: 2, core: 3, dark: 4, star: 5 } as const;
export const RIBBON = { soft: 0, bolt: 1, energy: 2, smoke: 3, blade: 4, chain: 5, flow: 6 } as const;

const VERT = /* glsl */ `
attribute vec4 aCol; attribute vec3 aInfo;
varying vec2 vUv; varying vec4 vCol; varying vec3 vInfo; varying float vDepth;
void main(){ vUv=uv; vCol=aCol; vInfo=aInfo; vec4 mv=viewMatrix*vec4(position,1.); vDepth=-mv.z; gl_Position=projectionMatrix*mv; }`;

const FRAG = /* glsl */ `
${COMMON}
${FLIP}
uniform vec3 uSunCol; uniform vec3 uAmb;
varying vec2 vUv; varying vec4 vCol; varying vec3 vInfo; varying float vDepth;
void main(){
  int s=int(vInfo.x+.5); float a=0.; vec3 c=vCol.rgb; float hot=0.;
  float seed=vInfo.y; float I=max(max(c.r,c.g),max(c.b,1e-3)); vec3 tint=c/I;
  if(s<10){
    vec2 q=vUv; float r=length(q); if(r>1.) discard;
    float f=1.-r; vec2 uv=q*.5+.5;
    if(s==0){ a=exp(-r*r*10.)*.5*f+exp(-r*5.)*.12*f; }
    else if(s==1){ // optical glare: tight core, faint anamorphic streak
      vec2 b=abs(q);
      a=(exp(-r*r*60.)*1.5+exp(-r*7.)*.25+exp(-b.y*90.)*exp(-b.x*4.)*.35)*f; hot=exp(-r*r*60.);
    }
    else if(s==2){ // turbulent shell of vapour
      vec2 w=rot(uTime*.8+seed+r*2.)*q;
      vec3 t=flip(uWisp,w*.42+.5,seed*13.+uTime*14.,8.);
      a=t.g*smoothstep(.25,.7,r)*smoothstep(1.,.7,r)*1.3;
    }
    else if(s==3){
      vec2 w=rot(seed)*q;
      float m=flip(uPlasma,w*.5+.5,seed*7.+uTime*30.,8.).r*.8+flip(uPlasma2,rot(1.7-uTime)*q*.45+.5,seed*3.+uTime*24.,8.).r*.7;
      m*=smoothstep(1.,.6,r);
      c=heat(m*1.2+exp(-r*r*14.)*.5,tint*.7,tint)*I; a=m*1.3+exp(-r*r*16.)*.6;
    }
    else if(s==4){ vec3 t=flip(uSmoke,rot(uTime*.3+seed)*q*.5+.5,seed*10.+uTime*10.,8.); a=t.g*smoothstep(1.,.6,r); c*=.5+t.r; }
    else { // burst glare
      vec3 t=flip(uPlasma2,rot(seed)*q*.5+.5,seed*20.,8.);
      float an=atan(q.y,q.x);
      float rays=pow(nz(vec2(an/TAU*3.,seed*.1)).g,4.)*2.;
      a=(exp(-r*r*40.)*2.+t.r*.9+rays*exp(-r*4.)*.5)*smoothstep(1.,.5,r); hot=exp(-r*r*30.);
    }
  } else {
    float y=abs(vUv.y); float x=vUv.x; float f=1.-y;
    if(s==10){ float n=nz(vec2(x*.15-uTime*2.,vUv.y*.3+seed)).r; a=(exp(-y*y*10.)*.8+f*f*.15)*(.45+n); hot=exp(-y*y*30.)*.5; }
    else if(s==11){ a=exp(-y*y*5.)*.35+exp(-y*y*60.)*2.; hot=exp(-y*y*60.); }
    else if(s==12||s==15){
      vec4 n=nz(vec2(x*.07-uTime*1.3,vUv.y*.18+seed));
      vec4 m=nz(vec2(x*.16-uTime*2.3+n.r*.3,vUv.y*.35-seed));
      float fil=smoothstep(.55,1.,m.b)*(.4+n.r);
      a=(fil*1.4+n.r*n.r*.5)*f*f*1.6+exp(-y*y*25.)*.35*(.5+n.g); hot=fil*.5;
    }
    else if(s==13){ vec4 n=nz(vec2(x*.06-uTime*.6,vUv.y*.2+seed)); float g=nz(vec2(x*.15-uTime*1.1,vUv.y*.5+seed*2.)).g; a=smoothstep(0.,.8,f*1.3-(1.-n.r)*.9+(g-.5)*.5); c*=.55+g*.7; }
    else if(s==16){ // fibrous stream of dust flowing toward the end of the strip
      float u=vInfo.z; vec4 n=nz(vec2(u*.7-uTime*.8,vUv.y*.2+seed));
      float g=nz(vec2(u*1.2-uTime*1.3+n.r*.25,vUv.y*.6+seed*2.)).g;
      a=smoothstep(0.,1.,f*1.3-(1.-n.r)*1.1+(g-.5)*.6)*f*(.6+g*.8);
      c*=(uAmb*1.1+uSunCol*(.3+.2*vUv.y))*(.7+g*.5);
    }
    else { float e=vUv.y*.5+.5; float n=nz(vec2(x*.2-uTime*2.,e*.3+seed)).r; a=pow(e,4.)*smoothstep(1.,.9,e)*(.3+n*1.4); hot=smoothstep(.85,1.,e)*.6; }
  }
  a*=vCol.a*smoothstep(.2,1.5,vDepth);
#ifdef ADDITIVE
  c=mix(c,vec3(I),sat(hot)*.6);
  gl_FragColor=vec4(c*a*uGain,1.);
#else
  gl_FragColor=vec4(c,sat(a*softZ(1.5)));
#endif
}`;

const _d = new THREE.Vector3(), _v = new THREE.Vector3(), _s = new THREE.Vector3(), _p = new THREE.Vector3();

export class Batch {
  mesh: THREE.Mesh;
  private pos: Float32Array; private uv: Float32Array; private col: Float32Array; private info: Float32Array;
  private attrs: THREE.BufferAttribute[];
  private idx: Uint32Array;
  private nv = 0; private ni = 0;
  right = new THREE.Vector3(); up = new THREE.Vector3(); cam = new THREE.Vector3();

  constructor(private maxV: number, additive: boolean, shared: Record<string, THREE.IUniform>) {
    const g = new THREE.BufferGeometry();
    this.pos = new Float32Array(maxV * 3); this.uv = new Float32Array(maxV * 2);
    this.col = new Float32Array(maxV * 4); this.info = new Float32Array(maxV * 3);
    this.idx = new Uint32Array(maxV * 3);
    const mk = (n: string, a: Float32Array, s: number) => { const b = new THREE.BufferAttribute(a, s); b.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b); return b; };
    this.attrs = [mk('position', this.pos, 3), mk('uv', this.uv, 2), mk('aCol', this.col, 4), mk('aInfo', this.info, 3)];
    const ia = new THREE.BufferAttribute(this.idx, 1); ia.setUsage(THREE.DynamicDrawUsage); g.setIndex(ia);
    const m = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, uniforms: { ...shared }, defines: additive ? { ADDITIVE: 1 } : {},
      transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending,
    });
    m.forceSinglePass = true;
    this.mesh = new THREE.Mesh(g, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = additive ? 13 : 9;
    this.mesh.name = 'powersB.batch';
  }

  begin(camera: THREE.Camera) {
    this.nv = this.ni = 0;
    const e = camera.matrixWorld.elements;
    this.right.set(e[0], e[1], e[2]); this.up.set(e[4], e[5], e[6]); this.cam.set(e[12], e[13], e[14]);
  }

  private vert(x: number, y: number, z: number, u: number, v: number, c: THREE.Color, a: number, s: number, seed: number, t = 0) {
    const i = this.nv++;
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z;
    this.uv[i * 2] = u; this.uv[i * 2 + 1] = v;
    this.col[i * 4] = c.r; this.col[i * 4 + 1] = c.g; this.col[i * 4 + 2] = c.b; this.col[i * 4 + 3] = a;
    this.info[i * 3] = s; this.info[i * 3 + 1] = seed; this.info[i * 3 + 2] = t;
  }
  private quad(a: number) {
    const I = this.idx; let n = this.ni;
    I[n++] = a; I[n++] = a + 1; I[n++] = a + 2; I[n++] = a; I[n++] = a + 2; I[n++] = a + 3; this.ni = n;
  }

  sprite(p: THREE.Vector3, size: number, c: THREE.Color, a = 1, style: keyof typeof SPRITE = 'glow', seed = 0, aspect = 1) {
    if (this.nv + 4 > this.maxV || a <= 0.002 || size <= 0) return;
    const s = SPRITE[style], i = this.nv, R = this.right, U = this.up, w = size * aspect;
    if (s === 3) { a *= Math.min(1, Math.max(0, (p.distanceTo(this.cam) - size) / (size * 3))); if (a <= 0.002) return; }
    for (let k = 0; k < 4; k++) {
      const u = k === 1 || k === 2 ? 1 : -1, v = k >= 2 ? 1 : -1;
      this.vert(p.x + R.x * u * w + U.x * v * size, p.y + R.y * u * w + U.y * v * size, p.z + R.z * u * w + U.z * v * size, u, v, c, a, s, seed);
    }
    this.quad(i);
  }

  /** Camera-facing strip. width/alpha may be functions of 0..1 along the strip. */
  ribbon(pts: ArrayLike<THREE.Vector3>, width: number | ((t: number) => number), c: THREE.Color, a: number | ((t: number) => number) = 1,
    style: keyof typeof RIBBON = 'soft', seed = 0, n = pts.length, flat?: THREE.Vector3) {
    if (n < 2 || this.nv + n * 2 > this.maxV || this.ni + n * 6 > this.idx.length) return;
    const s = 10 + RIBBON[style], base = this.nv;
    let len = 0, rep = 1;
    if (s === 16) {
      // Keep the dust texture from stretching along long strips.
      const mid = typeof width === 'number' ? width : width(0.5);
      let total = 0; for (let i = 1; i < n; i++) total += pts[i].distanceTo(pts[i - 1]);
      rep = Math.max(1, Math.min(5, total / Math.max(mid * 14, 1e-3)));
    }
    for (let i = 0; i < n; i++) {
      const p = pts[i], t = i / (n - 1);
      _d.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]);
      if (i > 0) len += p.distanceTo(_p);
      _p.copy(p);
      if (flat) _s.copy(flat); else { _v.subVectors(this.cam, p); _s.crossVectors(_d, _v).normalize(); }
      const w = typeof width === 'number' ? width : width(t);
      let al = typeof a === 'number' ? a : a(t);
      if (s === 16) {
        // Dust streams fade near the lens and when seen end-on, where strips fold into hard edges.
        const dist = _v.length() || 1, facing = _d.length() > 1e-5 ? Math.abs(_d.dot(_v)) / (_d.length() * dist) : 0;
        al *= Math.min(1, Math.max(0, (dist - 1.5 - w) / (3 + w * 2))) * Math.min(1, Math.max(0, (0.97 - facing) / 0.3));
      }
      this.vert(p.x - _s.x * w, p.y - _s.y * w, p.z - _s.z * w, len, -1, c, al, s, seed, t * rep);
      this.vert(p.x + _s.x * w, p.y + _s.y * w, p.z + _s.z * w, len, 1, c, al, s, seed, t * rep);
      if (i < n - 1) {
        const j = base + i * 2, I = this.idx; let m = this.ni;
        I[m++] = j; I[m++] = j + 1; I[m++] = j + 3; I[m++] = j; I[m++] = j + 3; I[m++] = j + 2; this.ni = m;
      }
    }
  }

  end() {
    const g = this.mesh.geometry;
    this.mesh.visible = this.ni > 0;
    if (!this.ni) return;
    for (const a of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, this.nv * a.itemSize); a.needsUpdate = true; }
    g.index!.clearUpdateRanges(); g.index!.addUpdateRange(0, this.ni); g.index!.needsUpdate = true;
    g.setDrawRange(0, this.ni);
  }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}
