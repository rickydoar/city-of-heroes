import * as THREE from 'three';
import { NOISE, premul } from './glsl';

export interface Puff { obj: THREE.Object3D; u: Record<string, THREE.IUniform>; seed: number; flat: number }

/** CPU-placed, six-way lit cloud billboards for art-directed volumes (storm decks, mushroom clouds). */
export class Billows {
  mesh: THREE.Mesh;
  puffs: Puff[] = [];
  private bufs: THREE.InstancedBufferAttribute[];
  private geo = new THREE.InstancedBufferGeometry();
  constructor(uniforms: Record<string, THREE.IUniform>, private cap = 600) {
    const g = this.geo;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.bufs = ['iP', 'iC', 'iE', 'iM'].map((n) => { const b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b); return b; });
    const m = premul(new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */`attribute vec4 iP; attribute vec4 iC; attribute vec4 iE; attribute vec4 iM;
      uniform vec3 uSunDir; uniform float uTime;
      varying vec2 vUv; varying vec4 vC; varying vec4 vE; varying vec3 vL; varying float vF; varying float vR;
      void main(){
        float a = iM.x*6.2831 + uTime*0.03*(iM.x-0.5);
        mat2 r = mat2(cos(a),sin(a),-sin(a),cos(a)); mat2 ri = mat2(cos(a),-sin(a),sin(a),cos(a));
        vec4 mv = viewMatrix*vec4(iP.xyz,1.0);
        vec2 sc = vec2(1.0, iM.y);
        mv.xy += (r*position.xy)*iP.w*sc;
        vec3 L=(viewMatrix*vec4(uSunDir,0.0)).xyz; vL=vec3(ri*L.xy,L.z);
        vR=max(iP.w*0.5,0.5); vUv=position.xy*0.5+0.5; vC=iC; vC.a*=smoothstep(iP.w*0.3,iP.w*1.5,-mv.z); vE=iE;
        float ph = abs(fract(uTime*0.04+iM.x)*2.0-1.0);
        vF = 32.0+floor(fract(iM.x*7.7)*4.0)*8.0+ph*6.99;
        gl_Position=projectionMatrix*mv;
      }`,
      fragmentShader: /* glsl */`${NOISE}
      uniform sampler2D uSmokeA; uniform sampler2D uSmokeB; uniform vec3 uLight; uniform vec3 uSunCol; uniform float uHasSmoke;
      varying vec2 vUv; varying vec4 vC; varying vec4 vE; varying vec3 vL; varying float vF; varying float vR;
      vec2 cell(float f){ return (vec2(mod(f,8.0), 7.0-floor(f/8.0)) + vUv)/8.0; }
      void main(){
        float f0=floor(vF), fr=vF-f0;
        vec4 A = mix(texture2D(uSmokeA,cell(f0)),texture2D(uSmokeA,cell(f0+1.0)),fr);
        vec4 B = mix(texture2D(uSmokeB,cell(f0)),texture2D(uSmokeB,cell(f0+1.0)),fr);
        if (uHasSmoke<0.5){ float d=clamp(1.0-length(vUv*2.0-1.0),0.0,1.0); A=vec4(vec3(.5),d); B=vec4(.4,.3,d,1.); }
        // dissolve through density so puffs never look like fading cards
        float ero = (1.0-vC.a)*0.8;
        float a = clamp((A.a-ero*0.7)/(1.0-ero*0.7),0.0,1.0)*min(1.0,vC.a*1.5)*softZ(vR);
        if (a<0.004) discard;
        vec3 L=normalize(vL); vec3 w=L*L;
        float sun=(L.x>0.?A.r:B.r)*w.x+(L.y>0.?A.g:B.g)*w.y+(L.z>0.?A.b:(1.0-A.a)*0.8+0.1)*w.z;
        vec3 col = vC.rgb*(uLight*(0.3+0.7*A.g)*0.6 + uSunCol*sun);
        // internal light leaks through the thinner folds
        float leak = (1.0-A.b)*0.9 + B.g*0.5;
        float temp = vE.a*leak;
        vec3 em = mix(vE.rgb, vE.rgb*vE.rgb, 0.6)*temp*temp*1.8;
        em = mix(em, vec3(dot(em,vec3(0.33)))*1.5+em*0.5, smoothstep(0.8,1.6,temp));
        gl_FragColor = vec4((col+em*uGain)*a, a);
      }`,
    }));
    this.mesh = new THREE.Mesh(this.geo, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 9;
  }
  get room() { return this.cap - this.puffs.length; }
  update(cam: THREE.Camera) {
    const cp = cam.position;
    if (this.puffs.length > 1) this.puffs.sort((a, b) => b.obj.position.distanceToSquared(cp) - a.obj.position.distanceToSquared(cp));
    const [P, C, E, M] = this.bufs;
    const n = Math.min(this.cap, this.puffs.length);
    for (let i = 0; i < n; i++) {
      const { obj, u, seed } = this.puffs[i]; const s = obj.scale, p = obj.position;
      const c = u.uColor2.value as THREE.Color, e = u.uColor.value as THREE.Color;
      P.setXYZW(i, p.x, p.y, p.z, Math.max(s.x, s.z) * 1.35);
      C.setXYZW(i, 0.04 + c.r * 3, 0.04 + c.g * 3, 0.05 + c.b * 3, u.uAlpha.value * u.uDark.value);
      E.setXYZW(i, e.r, e.g, e.b, Math.min(2.2, u.uT.value * 1.3 + u.uPower.value * 0.45));
      M.setXYZW(i, seed, THREE.MathUtils.clamp(s.y / Math.max(1e-3, s.x), 0.6, 1.6), 0, 0);
    }
    this.geo.instanceCount = n; this.mesh.visible = n > 0;
    if (n) for (const b of this.bufs) b.needsUpdate = true;
  }
}
