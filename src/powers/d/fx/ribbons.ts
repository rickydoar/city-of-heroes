import * as THREE from 'three';
import { col, textures, rnd, v3, uEmit, type Col, type V3 } from './util';

const VERT = /* glsl */ `
attribute vec3 aTan; attribute vec4 aCol; attribute vec4 aInfo; // side, width, u, style
varying vec2 vUv; varying vec4 vCol; varying float vStyle; varying float vSeed;
void main() {
  vec4 w = modelMatrix * vec4(position, 1.0);
  vec3 toCam = normalize(cameraPosition - w.xyz);
  vec3 side = cross(aTan, toCam);
  float l = length(side); side = l > 1e-5 ? side / l : vec3(1.0, 0.0, 0.0);
  w.xyz += side * aInfo.x * aInfo.y;
  vUv = vec2(aInfo.z, aInfo.x); vCol = aCol; vCol.a *= smoothstep(1.0, 5.0, distance(cameraPosition, w.xyz)); vStyle = floor(aInfo.w); vSeed = fract(aInfo.w);
  gl_Position = projectionMatrix * viewMatrix * w;
}`;
const FRAG = /* glsl */ `
uniform sampler2D uNoise; uniform float uTime; uniform float uEmit;
varying vec2 vUv; varying vec4 vCol; varying float vStyle; varying float vSeed;
void main() {
  float d = min(abs(vUv.y), 1.0);
  vec3 c; float a;
  float mx = max(max(vCol.r, vCol.g), vCol.b);
  if (vStyle < 0.5) { // motion-blurred light streak, broken into filaments
    float n = texture2D(uNoise, vec2(vUv.x * 0.08 - uTime * 0.6 + vSeed, vUv.y * 0.35 + vSeed * 7.0)).r;
    float n2 = texture2D(uNoise, vec2(vUv.x * 0.05 - uTime * 1.2, vUv.y * 0.9 + vSeed)).g;
    float body = exp(-d * d * 4.0) * (1.0 - d);
    float core = exp(-d * d * 40.0);
    a = body * smoothstep(0.2, 0.9, n * 0.6 + n2 * 0.7) * 1.3 + core * (0.4 + 0.6 * n);
    c = mix(vCol.rgb, vec3(mx), core * 0.5);
  } else if (vStyle < 1.5) {
    float core = exp(-d * d * 60.0); float glow = exp(-d * d * 6.0) * (1.0 - d);
    a = core * 1.8 + glow * 0.35;
    c = mix(vCol.rgb, vec3(mx) * 1.2, core * 0.8);
  } else if (vStyle < 2.5) {
    float n = texture2D(uNoise, vec2(vUv.x * 0.12 - uTime * 1.5 + vSeed, vUv.y * 0.25 + vSeed * 3.0)).r;
    float n2 = texture2D(uNoise, vec2(vUv.x * 0.3 - uTime * 2.0, vUv.y * 0.5 + vSeed)).b;
    a = (1.0 - d) * (1.0 - d) * smoothstep(0.35, 0.85, n * 0.75 + n2 * 0.4);
    c = vCol.rgb;
  } else {
    a = exp(-d * d * 5.0) * (1.0 - d); c = vCol.rgb;
  }
  gl_FragColor = vec4(c * a * vCol.a * uEmit, 1.0);
}`;

export const STYLE = { energy: 0, bolt: 1, wind: 2, glow: 3 } as const;
export type RibbonStyle = keyof typeof STYLE;

/** Immediate-mode batch of camera-facing strips, rebuilt every frame. */
export class RibbonBatch {
  mesh: THREE.Mesh;
  private pos: Float32Array; private tan: Float32Array; private colr: Float32Array; private info: Float32Array;
  private idx: Uint32Array;
  private nv = 0; private ni = 0;
  private g = new THREE.BufferGeometry();
  constructor(private maxV: number, uTime: { value: number }) {
    this.pos = new Float32Array(maxV * 3); this.tan = new Float32Array(maxV * 3);
    this.colr = new Float32Array(maxV * 4); this.info = new Float32Array(maxV * 4);
    this.idx = new Uint32Array(maxV * 3);
    const mk = (a: Float32Array, n: number) => new THREE.BufferAttribute(a, n).setUsage(THREE.DynamicDrawUsage);
    this.g.setAttribute('position', mk(this.pos, 3)); this.g.setAttribute('aTan', mk(this.tan, 3));
    this.g.setAttribute('aCol', mk(this.colr, 4)); this.g.setAttribute('aInfo', mk(this.info, 4));
    this.g.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FRAG, uniforms: { uTime, uEmit, uNoise: { value: textures().noise } }, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
    this.mesh = new THREE.Mesh(this.g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 21;
  }
  begin() { this.nv = 0; this.ni = 0; }
  /** pts: n points; width/alpha per point via callbacks. */
  strip(pts: ArrayLike<V3>, n: number, c: THREE.Color, hdr: number, style: number, seed: number, width: (i: number, f: number) => number, alpha: (i: number, f: number) => number, c2?: THREE.Color) {
    if (n < 2 || this.nv + n * 2 > this.maxV) return;
    let u = 0; const st = style + (seed % 1) * 0.99;
    for (let i = 0; i < n; i++) {
      const p = pts[i], a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
      if (i > 0) u += p.distanceTo(pts[i - 1]);
      const tx = b.x - a.x, ty = b.y - a.y, tz = b.z - a.z;
      const f = i / (n - 1), w = width(i, f), al = alpha(i, f);
      const r = (c2 ? c.r + (c2.r - c.r) * f : c.r) * hdr, g = (c2 ? c.g + (c2.g - c.g) * f : c.g) * hdr, bl = (c2 ? c.b + (c2.b - c.b) * f : c.b) * hdr;
      const v = this.nv;
      for (let s = 0; s < 2; s++) {
        const k = v + s;
        this.pos[k * 3] = p.x; this.pos[k * 3 + 1] = p.y; this.pos[k * 3 + 2] = p.z;
        this.tan[k * 3] = tx; this.tan[k * 3 + 1] = ty; this.tan[k * 3 + 2] = tz;
        this.colr[k * 4] = r; this.colr[k * 4 + 1] = g; this.colr[k * 4 + 2] = bl; this.colr[k * 4 + 3] = al;
        this.info[k * 4] = s ? 1 : -1; this.info[k * 4 + 1] = w; this.info[k * 4 + 2] = u; this.info[k * 4 + 3] = st;
      }
      if (i > 0) { const I = this.idx; let q = this.ni; I[q++] = v - 2; I[q++] = v - 1; I[q++] = v; I[q++] = v - 1; I[q++] = v + 1; I[q++] = v; this.ni = q; }
      this.nv += 2;
    }
  }
  end() {
    this.mesh.visible = this.ni > 0;
    if (!this.ni) return;
    for (const k in this.g.attributes) { const a = this.g.attributes[k] as THREE.BufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, this.nv * a.itemSize); a.needsUpdate = true; }
    const ix = this.g.index!; ix.clearUpdateRanges(); ix.addUpdateRange(0, this.ni); ix.needsUpdate = true;
    this.g.setDrawRange(0, this.ni);
  }
  dispose() { this.g.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.removeFromParent(); }
}

export interface TrailOpts { width?: number; life?: number; color?: Col; color2?: Col; hdr?: number; style?: RibbonStyle; alpha?: number; follow?: () => V3; minStep?: number; wobble?: number }

export class Trail {
  pts: V3[] = []; ages: number[] = [];
  alive = true; intensity = 1;
  c: THREE.Color; c2?: THREE.Color; seed = Math.random();
  width: number; life: number; hdr: number; style: number; alpha: number;
  constructor(public o: TrailOpts) {
    this.c = col(o.color ?? 0xffffff); this.c2 = o.color2 !== undefined ? col(o.color2) : undefined;
    this.width = o.width ?? 0.2; this.life = o.life ?? 0.4; this.hdr = o.hdr ?? 3; this.style = STYLE[o.style ?? 'energy']; this.alpha = o.alpha ?? 1;
  }
  push(p: V3) {
    const min = this.o.minStep ?? 0.08;
    if (this.pts.length > 1 && this.pts[1].distanceToSquared(p) < min * min) { this.pts[0].copy(p); this.ages[0] = 0; return; }
    if (this.pts.length && this.pts[0].distanceToSquared(p) > 3600) this.clear();
    let q: V3;
    if (this.pts.length >= 64) { q = this.pts.pop()!; this.ages.pop(); } else q = v3();
    this.pts.unshift(q.copy(p)); this.ages.unshift(0);
  }
  clear() { this.pts.length = 0; this.ages.length = 0; }
  /** Stop emitting; remaining ribbon fades out. */
  stop() { this.alive = false; if (this.intensity < 0.05) this.clear(); }
  update(dt: number, b: RibbonBatch, time: number) {
    if (this.alive && this.o.follow && this.intensity > 0.01) this.push(this.o.follow());
    for (let i = 0; i < this.ages.length; i++) this.ages[i] += dt;
    while (this.ages.length && this.ages[this.ages.length - 1] > this.life) { this.ages.pop(); this.pts.pop(); }
    if (this.o.wobble) for (let i = 1; i < this.pts.length; i++) { const w = this.o.wobble * dt; this.pts[i].x += Math.sin(time * 9 + i) * w; this.pts[i].y += Math.cos(time * 7 + i * 1.3) * w; }
    const L = this.life, W = this.width, A = this.alpha * this.intensity;
    if (this.pts.length > 1 && A > 0.01)
      b.strip(this.pts, this.pts.length, this.c, this.hdr, this.style, this.seed, (i, f) => W * (1 - Math.max(f * 0.8, this.ages[i] / L) * 0.9), (i) => A * (1 - this.ages[i] / L), this.c2);
    return this.alive || this.pts.length > 1;
  }
}

export interface BoltOpts { color?: Col; width?: number; life?: number; jag?: number; branches?: number; hdr?: number; flicker?: number; segs?: number }

export class Bolt {
  paths: { pts: V3[]; w: number }[] = [];
  t = 0; next = 0; c: THREE.Color;
  a: V3; b: V3;
  constructor(a: V3, b: V3, public o: BoltOpts) { this.a = a.clone(); this.b = b.clone(); this.c = col(o.color ?? 0x9fd0ff); this.build(); }
  private path(a: V3, b: V3, segs: number, jag: number) {
    const pts: V3[] = []; const len = a.distanceTo(b);
    let ox = 0, oy = 0, oz = 0;
    for (let i = 0; i <= segs; i++) {
      const f = i / segs, env = Math.sin(f * Math.PI);
      ox = ox * 0.6 + rnd(-1, 1) * jag * len * 0.5; oy = oy * 0.6 + rnd(-1, 1) * jag * len * 0.5; oz = oz * 0.6 + rnd(-1, 1) * jag * len * 0.5;
      pts.push(v3().lerpVectors(a, b, f).add(v3(ox * env, oy * env, oz * env)));
    }
    return pts;
  }
  build() {
    const len = this.a.distanceTo(this.b);
    const segs = this.o.segs ?? Math.min(28, Math.max(6, Math.round(len * 1.5)));
    const jag = this.o.jag ?? 0.12;
    const main = this.path(this.a, this.b, segs, jag);
    this.paths = [{ pts: main, w: 1 }];
    const nb = this.o.branches ?? 2;
    for (let i = 0; i < nb; i++) {
      const s = main[1 + ((Math.random() * (segs - 2)) | 0)];
      const d = v3().subVectors(this.b, this.a).multiplyScalar(rnd(0.2, 0.45));
      d.x += rnd(-0.3, 0.3) * len; d.y += rnd(-0.3, 0.3) * len; d.z += rnd(-0.3, 0.3) * len;
      this.paths.push({ pts: this.path(s, s.clone().add(d), Math.max(4, segs >> 1), jag * 1.4), w: 0.5 });
    }
  }
  update(dt: number, b: RibbonBatch) {
    this.t += dt; const life = this.o.life ?? 0.25;
    if (this.t > life) return false;
    this.next -= dt;
    if (this.next < 0) { this.build(); this.next = this.o.flicker ?? 0.05; }
    const f = 1 - this.t / life, W = this.o.width ?? 0.25, fl = 0.6 + Math.random() * 0.4;
    for (const p of this.paths) b.strip(p.pts, p.pts.length, this.c, this.o.hdr ?? 5, 1, 0, (_i, u) => W * p.w * (p.w < 1 ? 1 - u * 0.8 : 1), () => f * fl);
    return true;
  }
}
