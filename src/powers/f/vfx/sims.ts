import * as THREE from 'three';
import { NOISE, premul } from './glsl';

/** Sheets in blast.webp, each a 5x5 Houdini flipbook. */
export const SIM = { blast: 0, blast2: 1, dusty: 2, smoke: 3 } as const;

export interface Sim {
  pos: THREE.Vector3; size: number; frame: number; alpha: number; sheet: number; rot: number; stretch: number;
  /** Multiplies smoke. */ tint: THREE.Color;
  /** Recolors fire; `mix` 0 keeps natural fire. */ fire: THREE.Color; mix: number; heat: number;
}

/** Art-directed flipbook sprites whose fire can be separated from smoke and recolored. */
export class Sims {
  mesh: THREE.Mesh;
  list: Sim[] = [];
  private bufs: THREE.InstancedBufferAttribute[];
  private geo = new THREE.InstancedBufferGeometry();
  constructor(uniforms: Record<string, THREE.IUniform>, private cap = 400) {
    const g = this.geo;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.bufs = ['iP', 'iF', 'iT', 'iE', 'iH'].map((n) => { const b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b); return b; });
    const m = premul(new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */`attribute vec4 iP; attribute vec4 iF; attribute vec4 iT; attribute vec4 iE; attribute vec4 iH; varying float vH; uniform vec3 uSunDir;
      varying vec2 vUv; varying vec4 vF; varying vec4 vT; varying vec4 vE; varying float vR; varying float vLit;
      void main(){
        float a=iF.w; mat2 r=mat2(cos(a),sin(a),-sin(a),cos(a));
        vec4 mv=viewMatrix*vec4(iP.xyz,1.0);
        vec2 o=r*(position.xy+vec2(0.0,0.28*(1.0-iF.x/30.0))); o.y*=iH.x; vH=iH.y;
        mv.xy+=o*iP.w;
        vec3 L=(viewMatrix*vec4(uSunDir,0.0)).xyz;
        vLit=clamp(0.5+0.6*dot(normalize(vec3(o,0.7)),L),0.0,1.2);
        vUv=position.xy*0.5+0.5; vF=iF; vT=iT; vE=iE; vR=max(iP.w*0.35,0.4);
        vF.z*=smoothstep(iP.w*0.2,iP.w*1.2,-mv.z);
        gl_Position=projectionMatrix*mv;
      }`,
      fragmentShader: /* glsl */`${NOISE}
      uniform sampler2D uSims; uniform vec3 uLight; uniform vec3 uSunCol;
      varying vec2 vUv; varying vec4 vF; varying vec4 vT; varying vec4 vE; varying float vR; varying float vLit; varying float vH;
      vec4 fr(float f){ vec2 s=vec2(mod(vF.y,2.0), 1.0-floor(vF.y/2.0)); vec2 c=vec2(mod(f,5.0), 4.0-floor(f/5.0)); return texture2D(uSims,(s+(c+clamp(vUv,0.01,0.99))/5.0)/2.0); }
      void main(){
        float f0=floor(vF.x), f1=min(f0+1.0,24.0);
        vec4 t=mix(fr(f0),fr(f1),vF.x-f0);
        float ero=(1.0-vF.z)*0.6;
        float a=clamp((t.a-ero)/(1.0-ero),0.0,1.0)*min(1.0,vF.z*1.6)*softZ(vR);
        if(a<0.004) discard;
        vec3 c=t.rgb*t.rgb;
        float lum=dot(c,vec3(0.3,0.55,0.15));
        // warm, bright texels are fire
        float warm=t.r-t.b;
        float fire=(vF.y>2.5||vH<=0.0)?0.0:clamp(max(smoothstep(0.12,0.35,warm),smoothstep(0.7,0.95,t.g)),0.0,1.0);
        float temp=clamp(t.g,0.0,1.0);
        vec3 nat=mix(vec3(1.0,0.16,0.02),vec3(1.0,0.5,0.14),smoothstep(0.2,0.8,temp));
        vec3 hue=mix(nat,vE.rgb,vE.a);
        vec3 em=mix(hue,vec3(1.0,0.97,0.9),smoothstep(0.8,1.0,temp)*0.8)*(0.25+temp*temp*5.0)*vH;
        // remap baked shading so billows keep their relief under any light
        float sh=clamp(t.g*(vF.y>1.5&&vF.y<2.5?1.6:4.0),0.0,1.5);
        vec3 smoke=vT.rgb*(0.35+sh*0.9)*(uLight*0.8+uSunCol*vLit*0.7);
        gl_FragColor=vec4((smoke*(1.0-fire)+em*fire*uGain)*a,a);
      }`,
    }));
    this.mesh = new THREE.Mesh(this.geo, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 11;
  }
  add(s: Partial<Sim> & { pos: THREE.Vector3 }): Sim {
    const o: Sim = { size: 1, frame: 0, alpha: 0, sheet: 0, rot: Math.random() * 6.28, stretch: 1, tint: new THREE.Color(1, 1, 1), fire: new THREE.Color(1, 1, 1), mix: 0, heat: 1, ...s };
    if (this.list.length < this.cap) this.list.push(o);
    return o;
  }
  remove(s: Sim) { const i = this.list.indexOf(s); if (i >= 0) this.list.splice(i, 1); }
  update(cam: THREE.Camera) {
    const cp = cam.position;
    this.list.sort((a, b) => b.pos.distanceToSquared(cp) - a.pos.distanceToSquared(cp));
    const [P, F, T, E, H] = this.bufs;
    this.list.forEach((s, i) => {
      P.setXYZW(i, s.pos.x, s.pos.y, s.pos.z, s.size); F.setXYZW(i, Math.min(23.99, Math.max(0, s.frame)), s.sheet, s.alpha, s.rot);
      T.setXYZW(i, s.tint.r, s.tint.g, s.tint.b, 1); H.setXYZW(i, s.stretch, s.heat, 0, 0); E.setXYZW(i, s.fire.r, s.fire.g, s.fire.b, s.mix);
    });
    this.geo.instanceCount = this.list.length; this.mesh.visible = this.list.length > 0;
    if (this.list.length) for (const b of this.bufs) b.needsUpdate = true;
  }
}
