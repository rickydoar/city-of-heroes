import * as THREE from 'three';
import { COMMON, blend } from './glsl';

/** bolt: thin white core in a coloured sheath. flow: turbulent energy stream. smoke: dark or lit vapour stream. beam: dense column. comet: smooth bright filament in a soft halo. ink: solid dark tendril with a lit rim. */
export const RIB = { bolt: 0, flow: 1, smoke: 2, beam: 3, comet: 4, ink: 5 } as const;
export type RibStyle = keyof typeof RIB;

export class Ribbons {
  mesh: THREE.Mesh;
  private pos: Float32Array; private tan: Float32Array; private col: Float32Array; private uv: Float32Array; private ex: Float32Array;
  private attrs: THREE.BufferAttribute[];
  private geo = new THREE.BufferGeometry();
  private n = 0;

  constructor(u: Record<string, THREE.IUniform>, private cap: number) {
    const mk = (n: string, s: number) => { const b = new THREE.BufferAttribute(new Float32Array(cap * s), s).setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, b); return b; };
    this.attrs = [mk('position', 3), mk('aTan', 3), mk('aCol', 4), mk('aUv', 4), mk('aEx', 4)];
    [this.pos, this.tan, this.col, this.uv, this.ex] = this.attrs.map((a) => a.array as Float32Array);
    const idx = new Uint32Array(cap * 3);
    for (let i = 0, j = 0; i + 3 < cap; i += 2) { idx[j++] = i; idx[j++] = i + 1; idx[j++] = i + 2; idx[j++] = i + 1; idx[j++] = i + 3; idx[j++] = i + 2; }
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const m = blend(new THREE.ShaderMaterial({
      uniforms: u, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
      attribute vec3 aTan; attribute vec4 aCol, aUv, aEx;
      varying vec4 vCol; varying vec4 vUv; varying vec4 vEx; varying float vZ;
      void main(){
        vec4 mv = viewMatrix*vec4(position,1.0);
        vec3 t = mat3(viewMatrix)*aTan;
        vec3 side = cross(t, normalize(mv.xyz)); float l = length(side);
        side = l>1e-5 ? side/l : vec3(1,0,0);
        float w = max(aUv.z, -mv.z*0.004);
        mv.xyz += side*aUv.x*w;
        vCol = aCol; vCol.a *= mix(1.0, aUv.z/w, 0.6) * (aUv.w < 0.5 ? smoothstep(0.8, 4.0, -mv.z) : aUv.w > 3.5 ? smoothstep(1.5+w*1.5, 4.5+w*4.0, -mv.z) : smoothstep(1.5+w, 4.0+w*3.5, -mv.z));
        float facing = l/max(length(t),1e-5); vCol.a *= mix(0.45,1.0,smoothstep(0.03,0.35,facing));
        vUv = vec4(aUv.xy, aUv.w, -mv.z); vEx = aEx; vZ = -mv.z;
        gl_Position = projectionMatrix*mv;
      }`,
      fragmentShader: /* glsl */`${COMMON}
      varying vec4 vCol; varying vec4 vUv; varying vec4 vEx; varying float vZ;
      void main(){
        float x = vUv.x, d = abs(x), edge = 1.0-d, y = vUv.y, st = vUv.z, I = vEx.x, seed = vEx.y, spd = vEx.z, occ = vEx.w;
        vec3 h = hue(vCol.rgb); float A = vCol.a;
        if (st < 0.5) {
          float core = exp(-d*d*300.0), inner = exp(-d*d*50.0), glow = exp(-d*7.0)*edge;
          vec3 c = (h*(glow*0.08 + inner*0.5) + mix(h,vec3(1.0),0.7)*core*3.5)*I*A;
          float o = (exp(-d*d*16.0)*0.4)*edge*min(A,1.0)*occ;
          gl_FragColor = outc((c + h*h*o*0.4)*uGain, o);
        } else if (st < 1.5) {
          vec2 q = vec2(y*0.09 - uTime*spd, x*0.22+seed);
          vec3 w = fl(q*0.7+seed);
          vec3 f = fl(q + (w.rg-0.5)*0.25);
          float r = nz(vec2(y*0.2-uTime*spd*1.6, x*0.3+seed+w.r*0.3)).b;
          float body = smoothstep(0.0,0.9,edge);
          float t = clamp((f.g*0.9+f.r*0.5+r*0.4)*body*1.5 - 0.62 + body*body*0.15 - (1.0-min(A,1.0))*0.4, 0.0, 1.2);
          float m = smoothstep(0.0,0.5,t)*min(A,1.0);
          float o = m*occ*0.45;
          gl_FragColor = outc(ramp(h,t*0.8+0.25)*m*I*0.9*uGain, o);
        } else if (st < 2.5) {
          vec2 q = vec2(y*0.07 - uTime*spd, x*0.25+seed);
          vec3 w = fl(q*0.8+seed*2.0);
          vec3 f = fl(q*vec2(1.3,1.0) + (w.rr-0.5)*0.35);
          float body = smoothstep(0.0,0.8,edge);
          float t = clamp((f.g*0.8+f.r*0.6)*body*1.4 - (1.0-min(A,1.0))*0.6, 0.0, 1.0);
          float a = smoothstep(0.25,0.95,t)*min(A,1.0)*occ*softZ(vZ,1.0);
          vec3 c = vCol.rgb*(uAmb*(0.6+f.r) + uSunCol*0.35*f.g)*a;
          float vein = smoothstep(0.75,1.0,f.g*0.7+nz(q*1.7).b*0.5)*body;
          gl_FragColor = outc(c + vec3(0.3,1.0,0.35)*vein*I*min(A,1.0)*uGain*0.6, a);
        } else if (st > 4.5) {
          vec3 f = fl(vec2(y*0.12 - uTime*spd, x*0.2+seed));
          float e = d + (f.r-0.5)*0.5 + (f.g-0.5)*0.25 + (1.0-min(A,1.0))*0.7;
          float body = smoothstep(0.75,0.45,e)*smoothstep(1.0,0.8,d);
          float rim = smoothstep(0.45,0.62,e)*body*smoothstep(0.3,0.7,f.g);
          float vein = smoothstep(0.85,1.0,f.g)*body*(1.0-rim)*0.5;
          float a = body*occ*min(A*1.5,1.0);
          vec3 c = vCol.rgb*(uAmb + uSunCol*0.25*(0.5+0.5*x))*a;
          gl_FragColor = outc(c + vec3(0.25,1.0,0.3)*(rim*0.7+vein*0.5)*I*min(A,1.0)*uGain, a);
        } else if (st > 3.5) {
          vec3 f = fl(vec2(y*0.06 - uTime*spd, x*0.25+seed));
          float core = exp(-d*d*45.0), halo = exp(-d*d*6.0)*smoothstep(1.0,0.6,d);
          float fil = 0.65+0.7*f.g;
          vec3 c = (h*h*halo*0.6*fil + mix(h,vec3(1.0),0.35)*core*1.1)*I*A;
          float o = halo*occ*0.6*min(A,1.0);
          gl_FragColor = outc((c + h*h*o*0.5)*uGain, o);
        } else {
          vec2 q = vec2(y*0.05 - uTime*spd, x*0.3+seed);
          vec3 f = fl(q); vec3 f2 = fl(q*vec2(2.3,1.7)+f.r*0.2);
          float wob = d + (f.r-0.5)*0.35;
          float core = exp(-wob*wob*40.0), body = exp(-wob*wob*7.0)*smoothstep(1.0,0.5,d);
          float fil = smoothstep(0.55,0.85,f2.g)*body;
          float t = core*1.0 + body*0.4*(0.4+f.g) + fil*0.4;
          float o = body*occ*0.6*min(A,1.0);
          gl_FragColor = outc(ramp(h,t)*body*(0.5+f.g)*I*A*0.7*uGain, o);
        }
      }`,
    }));
    this.mesh = new THREE.Mesh(this.geo, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 16; this.mesh.visible = false;
  }

  begin() { this.n = 0; }
  strip(pts: ArrayLike<number>, count: number, width: (u: number) => number, alpha: (u: number) => number, c: THREE.Color, I: number, style: number, seed = 0, speed = 1, occ = 0.6) {
    if (count < 2 || this.n + count * 2 + 4 > this.cap) return;
    let len = 0;
    for (let i = 0; i < count; i++) {
      const a = Math.max(0, i - 1) * 3, b = Math.min(count - 1, i + 1) * 3, o = i * 3;
      const tx = pts[b] - pts[a], ty = pts[b + 1] - pts[a + 1], tz = pts[b + 2] - pts[a + 2];
      if (i > 0) len += Math.hypot(pts[o] - pts[o - 3], pts[o + 1] - pts[o - 2], pts[o + 2] - pts[o - 1]);
      const u = i / (count - 1), w = Math.max(1e-3, width(u)), al = alpha(u);
      const reps = i === 0 || i === count - 1 ? 2 : 1;
      for (let r = 0; r < reps; r++) for (let s = -1; s <= 1; s += 2) {
        const j = this.n++, j3 = j * 3, j4 = j * 4;
        const cap = reps === 2 && ((i === 0 && r === 0) || (i !== 0 && r === 1));
        this.pos[j3] = pts[o]; this.pos[j3 + 1] = pts[o + 1]; this.pos[j3 + 2] = pts[o + 2];
        this.tan[j3] = tx; this.tan[j3 + 1] = ty; this.tan[j3 + 2] = tz;
        this.col[j4] = c.r; this.col[j4 + 1] = c.g; this.col[j4 + 2] = c.b; this.col[j4 + 3] = cap ? 0 : al;
        this.uv[j4] = s; this.uv[j4 + 1] = len; this.uv[j4 + 2] = cap ? 0 : w; this.uv[j4 + 3] = style;
        this.ex[j4] = I; this.ex[j4 + 1] = seed; this.ex[j4 + 2] = speed; this.ex[j4 + 3] = occ;
      }
    }
  }
  end() {
    this.geo.setDrawRange(0, Math.max(0, (this.n / 2 - 1) * 6));
    this.mesh.visible = this.n > 0;
    if (this.n) for (const a of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }
}
