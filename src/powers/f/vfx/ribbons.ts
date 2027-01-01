import * as THREE from 'three';
import { NOISE, premul } from './glsl';

/** Camera-facing ribbon batch rebuilt each frame. Used for lightning, trails and arcs. */
export class RibbonBatch {
  mesh: THREE.Mesh;
  private pos: Float32Array; private tan: Float32Array; private col: Float32Array; private uvw: Float32Array;
  private attrs: THREE.BufferAttribute[];
  private geo = new THREE.BufferGeometry();
  private n = 0;
  constructor(private cap: number, uniforms: Record<string, THREE.IUniform>) {
    this.pos = new Float32Array(cap * 3); this.tan = new Float32Array(cap * 3);
    this.col = new Float32Array(cap * 4); this.uvw = new Float32Array(cap * 4);
    const mk = (n: string, a: Float32Array, s: number) => { const b = new THREE.BufferAttribute(a, s); b.setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, b); return b; };
    this.attrs = [mk('position', this.pos, 3), mk('aTan', this.tan, 3), mk('aCol', this.col, 4), mk('aUv', this.uvw, 4)];
    const idx = new Uint32Array(cap * 3);
    for (let i = 0, j = 0; i + 3 < cap; i += 2) { idx[j++] = i; idx[j++] = i + 1; idx[j++] = i + 2; idx[j++] = i + 1; idx[j++] = i + 3; idx[j++] = i + 2; }
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const m = premul(new THREE.ShaderMaterial({
      uniforms, side: THREE.DoubleSide,
      vertexShader: /* glsl */`
      attribute vec3 aTan; attribute vec4 aCol; attribute vec4 aUv;
      varying vec4 vCol; varying vec3 vUv; 
      void main(){
        vec4 mv = viewMatrix*vec4(position,1.0);
        vec3 t = (viewMatrix*vec4(aTan,0.0)).xyz;
        vec3 side = cross(t, normalize(mv.xyz));
        float l = length(side); side = l>1e-5 ? side/l : vec3(1.0,0.0,0.0);
        float minW = -mv.z*0.0045;
        float w = max(aUv.z, minW);
        mv.xyz += side*aUv.x*w;
        vCol = aCol; vCol *= mix(1.0, aUv.z/w, 0.7);
        vCol *= smoothstep(0.8, 5.0, -mv.z);
        // segments seen end-on pile up; thin them out
        float facing = l/max(length(t),1e-5); vCol.rgb *= mix(0.25,1.0,smoothstep(0.05,0.5,facing)); vCol.a *= mix(0.5,1.0,smoothstep(0.05,0.5,facing));
        vUv = vec3(aUv.x, aUv.y, aUv.w);
        gl_Position = projectionMatrix*mv;
      }`,
      fragmentShader: /* glsl */`${NOISE}
      varying vec4 vCol; varying vec3 vUv; uniform float uDay;
      void main(){
        float d = abs(vUv.x);
        float edge = 1.0-d;
        vec3 c; float occ = 0.0;
        if (vUv.z > 0.5) {
          vec4 n = nz(vec2(vUv.y*0.12 - uTime*1.2, vUv.x*0.15));
          vec4 n2 = nz(vec2(vUv.y*0.4 - uTime*2.0, vUv.x*0.3+n.r*0.3));
          float m = smoothstep(0.35,0.95,n.r*0.6+n2.g*0.6)*edge*edge;
          c = vCol.rgb*m*0.45;
        } else {
          float core = exp(-d*d*mix(420.0,220.0,uDay));
          float inner = exp(-d*d*45.0);
          float glow = exp(-d*8.0)*edge;
          float lum = max(vCol.r,max(vCol.g,vCol.b));
          vec3 hue = vCol.rgb/max(lum,1e-3);
          float gain = 1.0+uDay*0.6;
          c = (vCol.rgb*(glow*0.08 + inner*0.4) + mix(hue, vec3(1.0), 0.6)*core*vCol.a)*gain;
          // In daylight a faint, deeply tinted fringe holds contrast against bright sky and concrete.
          float pres = clamp(vCol.a*0.25,0.0,1.0);
          occ = uDay*pres*(exp(-d*d*14.0)*0.38 + glow*0.25)*edge;
          c += hue*hue*occ*0.35;
        }
        gl_FragColor = vec4(clamp(c,0.0,40.0)*uGain,occ);
      }`,
    }));
    this.mesh = new THREE.Mesh(this.geo, m);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 21;
  }
  begin() { this.n = 0; }
  /** pts flat xyz. width/alpha per point. core = white-hot amount. */
  strip(pts: ArrayLike<number>, count: number, width: (i: number) => number, alpha: (i: number) => number, c: THREE.Color, intensity: number, core: number, style = 0) {
    if (count < 2 || this.n + count * 2 + 4 > this.cap) return;
    let len = 0;
    for (let i = 0; i < count; i++) {
      const a = Math.max(0, i - 1) * 3, b = Math.min(count - 1, i + 1) * 3, o = i * 3;
      const tx = pts[b] - pts[a], ty = pts[b + 1] - pts[a + 1], tz = pts[b + 2] - pts[a + 2];
      if (i > 0) len += Math.hypot(pts[o] - pts[o - 3], pts[o + 1] - pts[o - 2], pts[o + 2] - pts[o - 1]);
      const w = width(i), al = alpha(i);
      if (i === 0) this.v(pts, o, tx, ty, tz, -1, len, 0, c, 0, 0, style), this.v(pts, o, tx, ty, tz, 1, len, 0, c, 0, 0, style);
      this.v(pts, o, tx, ty, tz, -1, len, w, c, intensity * al, core * al, style);
      this.v(pts, o, tx, ty, tz, 1, len, w, c, intensity * al, core * al, style);
      if (i === count - 1) this.v(pts, o, tx, ty, tz, -1, len, 0, c, 0, 0, style), this.v(pts, o, tx, ty, tz, 1, len, 0, c, 0, 0, style);
    }
  }
  private v(p: ArrayLike<number>, o: number, tx: number, ty: number, tz: number, s: number, l: number, w: number, c: THREE.Color, k: number, core: number, st: number) {
    const i = this.n++, i3 = i * 3, i4 = i * 4;
    this.pos[i3] = p[o]; this.pos[i3 + 1] = p[o + 1]; this.pos[i3 + 2] = p[o + 2];
    this.tan[i3] = tx; this.tan[i3 + 1] = ty; this.tan[i3 + 2] = tz;
    this.col[i4] = c.r * k; this.col[i4 + 1] = c.g * k; this.col[i4 + 2] = c.b * k; this.col[i4 + 3] = core;
    this.uvw[i4] = s; this.uvw[i4 + 1] = l; this.uvw[i4 + 2] = w; this.uvw[i4 + 3] = st;
  }
  end() {
    this.geo.setDrawRange(0, Math.max(0, (this.n / 2 - 1) * 6));
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    for (const a of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }
  dispose() { this.geo.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

export interface BoltPath { pts: Float32Array; n: number; w: number; depth: number; start: number }

const _d = new THREE.Vector3(), _e = new THREE.Vector3(), _s = new THREE.Vector3();
function perp(d: THREE.Vector3, u: THREE.Vector3, v: THREE.Vector3) {
  u.set(Math.abs(d.y) < 0.9 ? 0 : 1, Math.abs(d.y) < 0.9 ? 1 : 0, 0).cross(d).normalize();
  v.crossVectors(d, u);
}

/** Midpoint-displaced lightning with recursive branches. */
export function genBolt(a: THREE.Vector3, b: THREE.Vector3, jag = 0.18, branches = 3, depth = 0, start = 0, out: BoltPath[] = [], flat = false): BoltPath[] {
  const len = a.distanceTo(b);
  const levels = Math.max(2, Math.min(8, Math.round(Math.log2(len / (depth ? 0.3 : 0.2)))));
  const n = (1 << levels) + 1;
  const pts = new Float32Array(n * 3);
  pts.set([a.x, a.y, a.z], 0); pts.set([b.x, b.y, b.z], (n - 1) * 3);
  const d = _d.subVectors(b, a).normalize().clone(), u = new THREE.Vector3(), v = new THREE.Vector3();
  perp(d, u, v);
  let amp = len * jag;
  for (let step = n - 1; step > 1; step >>= 1) {
    const h = step >> 1;
    for (let i = h; i < n - 1; i += step) {
      const l = (i - h) * 3, r = (i + h) * 3, o = i * 3;
      const x = (Math.random() - 0.5) * 2 * amp, y = (Math.random() - 0.5) * 2 * amp;
      pts[o] = (pts[l] + pts[r]) / 2 + u.x * x + v.x * y;
      pts[o + 1] = flat ? (pts[l + 1] + pts[r + 1]) / 2 + Math.random() * 0.08 : (pts[l + 1] + pts[r + 1]) / 2 + u.y * x + v.y * y;
      pts[o + 2] = (pts[l + 2] + pts[r + 2]) / 2 + u.z * x + v.z * y;
    }
    amp *= 0.56;
  }
  out.push({ pts, n, w: Math.pow(0.55, depth), depth, start });
  if (depth < 3 && len > 1.2) {
    for (let k = 0; k < branches; k++) {
      const i = Math.floor((0.1 + Math.random() * 0.75) * (n - 1));
      const s = _s.set(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]).clone();
      const ang = Math.random() * Math.PI * 2, spread = 0.35 + Math.random() * 0.6;
      _e.copy(d).addScaledVector(u, Math.cos(ang) * spread).addScaledVector(v, Math.sin(ang) * spread);
      if (flat) _e.y = 0;
      _e.normalize();
      const bl = len * (0.15 + Math.random() * 0.3);
      genBolt(s, s.clone().addScaledVector(_e, bl), jag * 1.3, Math.floor(branches / 2.5), depth + 1, start + (i / n) * (1 - start), out, flat);
    }
  }
  return out;
}
