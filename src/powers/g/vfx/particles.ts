import * as THREE from 'three';
import type { Uniforms } from './material';

export const K = { vapor: 0, wisp: 1, flake: 2, glint: 3, streak: 4, glow: 5, dust: 6 } as const;
export type PKind = keyof typeof K;

export interface Emit {
  kind?: PKind; x: number; y: number; z: number; vx?: number; vy?: number; vz?: number;
  life?: number; size?: number; size1?: number; alpha?: number; drag?: number; grav?: number;
  r?: number; g?: number; b?: number; floor?: number; flat?: number; turb?: number; delay?: number;
}

const STRIDE = 24;

function quad(cap: number, names: string[]) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const bufs = names.map((n) => { const b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b); return b; });
  g.instanceCount = 0;
  return { g, bufs };
}

/** CPU-simulated, depth-sorted billboards for vapor, snow, glints and streaks. */
export class Particles {
  mesh: THREE.Mesh;
  private d: Float32Array; private n = 0;
  private order: Uint16Array; private key: Float32Array;
  private g: THREE.InstancedBufferGeometry; private bufs: THREE.InstancedBufferAttribute[];
  /** Optional per-frame force field (blizzards, vortices). */
  fields: ((d: Float32Array, i: number, dt: number) => void)[] = [];

  constructor(u: Uniforms, public cap: number, private soft: boolean) {
    this.d = new Float32Array(cap * STRIDE); this.order = new Uint16Array(cap); this.key = new Float32Array(cap);
    ({ g: this.g, bufs: this.bufs } = quad(cap, ['iP', 'iC', 'iM', 'iV']));
    const m = new THREE.ShaderMaterial({
      uniforms: u, transparent: true, depthWrite: false, blending: THREE.CustomBlending,
      blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: /* glsl */`
      attribute vec4 iP, iC, iM, iV; // iM: kind, t, seed, rot   iV: vel.xyz, floor|flat
      uniform vec3 uSunDir;
      varying vec2 vUv; varying vec4 vC; varying vec4 vM; varying vec3 vL; varying float vZ; varying float vS; varying float vH; varying float vFl;
      void main(){
        vUv = position.xy; vC = iC; vM = iM; vS = iP.w;
        vec4 mv = viewMatrix * vec4(iP.xyz, 1.0);
        float k = iM.x; float size = iP.w;
        vec2 c = position.xy;
        vec3 L = mat3(viewMatrix) * uSunDir;
        vFl = iV.w; vH = 100.0;
        if (k > 3.5 && k < 4.5) {
          vec3 vv = mat3(viewMatrix) * iV.xyz; float sp = length(vv.xy);
          vec2 dir = sp > 1e-3 ? vv.xy / sp : vec2(0.0, 1.0);
          float minS = -mv.z * 0.0012; if (size < minS) { vC.a *= size / minS; size = minS; }
          float len = size + min(sp * 0.035, 4.0);
          mv.xy += dir * c.y * len + vec2(-dir.y, dir.x) * c.x * size;
          vL = L;
        } else {
          float a = iM.w; float ca = cos(a), sa = sin(a);
          mat2 R = mat2(ca, sa, -sa, ca);
          if (k > 1.5 && k < 3.5) { float minS = -mv.z * 0.0013; if (size < minS) { vC.a *= (size * size) / (minS * minS); size = minS; } }
          vec2 o = R * c * size;
          mv.xy += o;
          vL = vec3(mat2(ca, -sa, sa, ca) * L.xy, L.z);
          vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
          vH = iP.y + dot(up.xy, o) - iV.w;
        }
        vZ = -mv.z;
        if (k < 1.5 || k > 5.5) vC.a *= smoothstep(size * 0.5 + 0.5, size * 2.5 + 2.0, -mv.z);
        gl_Position = projectionMatrix * mv;
      }`,
      fragmentShader: /* glsl */`
      uniform sampler2D tVapor, tScene, tNoise; uniform vec2 uSceneRes; uniform float uHasDepth, uTime;
      uniform vec3 uAmb, uSunCol, uPL, uPLc;
      varying vec2 vUv; varying vec4 vC; varying vec4 vM; varying vec3 vL; varying float vZ; varying float vS; varying float vH; varying float vFl;
      vec2 cell(float f, float row){ vec2 c = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0)); return vec2((c.x + vUv.x * 0.5 + 0.5) / 8.0, (c.y + vUv.y * 0.5 + 0.5) / 16.0 + row * 0.5); }
      void main(){
        float k = vM.x, t = vM.y; float r2 = dot(vUv, vUv);
        if (k < 1.5 || k > 5.5) {
          float row = (k > 0.5 && k < 1.5) ? 0.0 : 1.0;
          float f = mod(vM.z * 64.0 + t * 40.0, 63.0); float f0 = floor(f);
          vec2 s = mix(texture2D(tVapor, cell(f0, row)).rg, texture2D(tVapor, cell(f0 + 1.0, row)).rg, f - f0);
          float env = vC.a;
          // erode through density as it thins
          float ero = (1.0 - clamp(env * 1.6, 0.0, 1.0)) * 0.6;
          float a = clamp((s.g - ero) / (1.0 - ero), 0.0, 1.0); a = a * a * (1.6 - 0.6 * a) * min(1.0, env * 1.2);
          if (uHasDepth > 0.5) { float sd = textureLod(tScene, gl_FragCoord.xy / uSceneRes, 0.0).a; a *= clamp((sd - vZ) / (vS * 0.8 + 0.2), 0.0, 1.0); }
          else a *= clamp(vH / (vS * 0.6 + 0.1), 0.0, 1.0);
          if (a < 0.003) discard;
          vec3 L = normalize(vL);
          float side = clamp(0.5 + dot(vUv, L.xy) * 0.6, 0.0, 1.0);
          float fwd = pow(max(-L.z, 0.0), 3.0);
          float shade = mix(0.6, 1.1, s.r) * mix(0.75, 1.15, side);
          vec3 col = uAmb * mix(1.0, 1.5, s.r) + uSunCol * 0.318 * (shade * 0.6 + fwd * (1.2 - s.g) * 0.9);
          gl_FragColor = vec4(col * vC.rgb * a, a);
          return;
        }
        if (r2 > 1.0) discard;
        float e = 1.0 - r2;
        if (k < 2.5) { float a = e * e * vC.a; gl_FragColor = vec4((uAmb * 1.3 + uSunCol * 0.25) * vC.rgb * a, a); }
        else if (k < 3.5) { float tw = 0.5 + 0.5 * sin(uTime * 23.0 + vM.z * 100.0); float a = exp(-r2 * 6.0) * e * vC.a * tw; gl_FragColor = vec4(vC.rgb * (uAmb + uSunCol * 0.6) * a * 2.0, 0.0); }
        else if (k < 4.5) { float a = exp(-r2 * 3.0) * e * vC.a * (0.4 + 0.6 * (vUv.y * 0.5 + 0.5)); gl_FragColor = vec4(vC.rgb * a, a * 0.25); }
        else { float a = (exp(-r2 * 5.0) - 0.0067) * e * vC.a; gl_FragColor = vec4(vC.rgb * a, 0.0); }
      }`,
    });
    this.mesh = new THREE.Mesh(this.g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = soft ? 10 : 12;
    this.mesh.userData.fogged = false;
  }
  get count() { return this.n; }

  emit(e: Emit) {
    if (this.n >= this.cap) return;
    const d = this.d, i = this.n++ * STRIDE;
    d[i] = e.x; d[i + 1] = e.y; d[i + 2] = e.z; d[i + 3] = e.vx ?? 0; d[i + 4] = e.vy ?? 0; d[i + 5] = e.vz ?? 0;
    d[i + 6] = -(e.delay ?? 0); d[i + 7] = e.life ?? 1.5; d[i + 8] = e.size ?? 1; d[i + 9] = e.size1 ?? (e.size ?? 1) * 2;
    d[i + 10] = e.alpha ?? 0.5; d[i + 11] = e.drag ?? 1.5; d[i + 12] = e.grav ?? 0; d[i + 13] = K[e.kind ?? 'vapor'];
    d[i + 14] = e.r ?? 1; d[i + 15] = e.g ?? 1; d[i + 16] = e.b ?? 1; d[i + 17] = e.floor ?? -1e4;
    d[i + 18] = Math.random(); d[i + 19] = Math.random() * 6.28; d[i + 20] = (Math.random() - 0.5) * 0.8; d[i + 21] = e.turb ?? 0;
  }

  update(dt: number, cam: THREE.Camera, time: number) {
    const d = this.d;
    for (let j = 0; j < this.n; j++) {
      const i = j * STRIDE;
      d[i + 6] += dt;
      if (d[i + 6] >= d[i + 7]) { this.n--; if (j < this.n) d.copyWithin(i, this.n * STRIDE, this.n * STRIDE + STRIDE); j--; continue; }
      if (d[i + 6] < 0) continue;
      const dr = Math.exp(-d[i + 11] * dt);
      d[i + 3] *= dr; d[i + 4] = d[i + 4] * dr - d[i + 12] * dt; d[i + 5] *= dr;
      const tb = d[i + 21];
      if (tb) { const s = d[i + 18] * 50 + time; d[i + 3] += Math.sin(s * 1.7 + d[i + 1]) * tb * dt; d[i + 5] += Math.cos(s * 1.3 + d[i]) * tb * dt; d[i + 4] += Math.sin(s * 2.1 + d[i + 2]) * tb * 0.4 * dt; }
      for (const f of this.fields) f(d, i, dt);
      d[i] += d[i + 3] * dt; d[i + 1] += d[i + 4] * dt; d[i + 2] += d[i + 5] * dt;
      d[i + 19] += d[i + 20] * dt;
      const fl = d[i + 17];
      if (d[i + 1] < fl) {
        if (d[i + 13] < 1.5 || d[i + 13] > 5.5) { d[i + 1] = fl; const sp = -d[i + 4]; if (sp > 0) { d[i + 4] = 0; d[i + 3] *= 1 + dt * 2; d[i + 5] *= 1 + dt * 2; } }
        else d[i + 6] = Math.max(d[i + 6], d[i + 7] - 0.05);
      }
    }
    const cp = cam.position;
    let m = 0;
    for (let j = 0; j < this.n; j++) {
      const i = j * STRIDE; if (d[i + 6] < 0) continue;
      const x = d[i] - cp.x, y = d[i + 1] - cp.y, z = d[i + 2] - cp.z; this.key[j] = x * x + y * y + z * z; this.order[m++] = j;
    }
    const ord = this.order.subarray(0, m);
    if (this.soft && m > 1) ord.sort((a, b) => this.key[b] - this.key[a]);
    const [P, C, M, Vv] = this.bufs.map((b) => b.array as Float32Array);
    for (let q = 0; q < m; q++) {
      const i = ord[q] * STRIDE, o = q * 4, t = d[i + 6] / d[i + 7], k = d[i + 13];
      const soft = k < 1.5 || k > 5.5;
      const g = 1 - (1 - t) * (1 - t);
      const env = soft ? Math.min(1, t * 6) * (1 - t) * (1 - t * 0.3) : Math.min(1, t * 10) * Math.min(1, (1 - t) * 3);
      P[o] = d[i]; P[o + 1] = d[i + 1]; P[o + 2] = d[i + 2]; P[o + 3] = d[i + 8] + (d[i + 9] - d[i + 8]) * g;
      C[o] = d[i + 14]; C[o + 1] = d[i + 15]; C[o + 2] = d[i + 16]; C[o + 3] = d[i + 10] * env;
      M[o] = k; M[o + 1] = t; M[o + 2] = d[i + 18]; M[o + 3] = d[i + 19];
      Vv[o] = d[i + 3]; Vv[o + 1] = d[i + 4]; Vv[o + 2] = d[i + 5]; Vv[o + 3] = d[i + 17];
    }
    this.g.instanceCount = m; this.mesh.visible = m > 0;
    if (m) for (const b of this.bufs) { b.clearUpdateRanges(); b.addUpdateRange(0, m * 4); b.needsUpdate = true; }
  }
  clear() { this.n = 0; this.g.instanceCount = 0; this.mesh.visible = false; this.fields = []; }
}

/** Camera-facing ribbons for electric arcs and motion trails. */
export class Ribbons {
  mesh: THREE.Mesh; private pos: Float32Array; private col: Float32Array; private n = 0; private g = new THREE.BufferGeometry();
  private a = new THREE.Vector3(); private b = new THREE.Vector3(); private s = new THREE.Vector3(); private e = new THREE.Vector3();
  cam = new THREE.Vector3();
  constructor(private cap = 12000) {
    this.pos = new Float32Array(cap * 18); this.col = new Float32Array(cap * 30);
    this.g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.g.setAttribute('aC', new THREE.BufferAttribute(this.col, 5).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide,
      vertexShader: 'attribute vec4 aC0; varying vec4 vC; varying float vU; attribute float aU; void main(){ vC=aC0; vU=aU; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.); }',
      fragmentShader: 'varying vec4 vC; varying float vU; void main(){ float x=abs(vU); float core=exp(-x*x*40.0); float halo=exp(-x*x*5.0)*(1.0-x); gl_FragColor=vec4((vC.rgb*halo*0.5+mix(vC.rgb,vec3(max(vC.r,max(vC.g,vC.b))),0.7)*core*2.5)*vC.a,1.0); }' });
    this.g.deleteAttribute('aC');
    const ib = new THREE.InterleavedBuffer(this.col, 5).setUsage(THREE.DynamicDrawUsage); this.ib = ib;
    this.g.setAttribute('aC0', new THREE.InterleavedBufferAttribute(ib, 4, 0)); this.g.setAttribute('aU', new THREE.InterleavedBufferAttribute(ib, 1, 4));
    this.mesh = new THREE.Mesh(this.g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 13;
  }
  private ib: THREE.InterleavedBuffer;
  seg(ax: number, ay: number, az: number, bx: number, by: number, bz: number, w0: number, w1: number, c: THREE.Color, a0: number, a1: number) {
    if (this.n >= this.cap) return;
    const { a, b, s, e } = this; a.set(ax, ay, az); b.set(bx, by, bz);
    e.subVectors(a, this.cam); s.subVectors(b, a).cross(e).normalize();
    let p = this.n * 18, q = this.n * 30; this.n++;
    const put = (v: THREE.Vector3, w: number, sg: number, al: number) => {
      this.pos[p++] = v.x + s.x * w * sg; this.pos[p++] = v.y + s.y * w * sg; this.pos[p++] = v.z + s.z * w * sg;
      this.col[q++] = c.r; this.col[q++] = c.g; this.col[q++] = c.b; this.col[q++] = al; this.col[q++] = sg;
    };
    put(a, w0, -1, a0); put(a, w0, 1, a0); put(b, w1, 1, a1); put(a, w0, -1, a0); put(b, w1, 1, a1); put(b, w1, -1, a1);
  }
  flush() {
    this.g.setDrawRange(0, this.n * 6); this.mesh.visible = this.n > 0;
    if (this.n) { const pa = this.g.attributes.position as THREE.BufferAttribute; pa.clearUpdateRanges(); pa.addUpdateRange(0, this.n * 18); pa.needsUpdate = true; this.ib.clearUpdateRanges(); this.ib.addUpdateRange(0, this.n * 30); this.ib.needsUpdate = true; }
    this.n = 0;
  }
}
