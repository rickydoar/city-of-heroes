import * as THREE from 'three';
import { additive } from './particles';

const _a = new THREE.Vector3(), _b = new THREE.Vector3(), _s = new THREE.Vector3(), _v = new THREE.Vector3();

/** Immediate-mode camera-facing ribbons for lightning arcs, wind streaks and limb trails. */
export class Ribbons {
  readonly mesh: THREE.Mesh;
  private pos: Float32Array; private col: Float32Array; private uv: Float32Array; private idx: Uint16Array;
  private nv = 0; private ni = 0;
  private geo = new THREE.BufferGeometry();
  readonly cam = new THREE.Vector3();
  constructor(private max = 4096) {
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.uv = new Float32Array(max * 2); this.idx = new Uint16Array(max * 3);
    const g = this.geo;
    g.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('color', new THREE.BufferAttribute(this.col, 4).setUsage(THREE.DynamicDrawUsage));
    g.setAttribute('uv', new THREE.BufferAttribute(this.uv, 2).setUsage(THREE.DynamicDrawUsage));
    g.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage));
    const m = new THREE.ShaderMaterial({
      vertexShader: `attribute vec4 color; varying vec4 vC; varying vec2 vUv; void main(){ vC=color; vUv=uv; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.0);}`,
      fragmentShader: `varying vec4 vC; varying vec2 vUv; void main(){ float x=abs(vUv.y*2.0-1.0); float core=exp(-x*x*18.0), halo=exp(-x*x*3.5)*(1.0-x);
vec3 c=vC.rgb*halo*0.6+mix(vC.rgb,vec3(max(max(vC.r,vC.g),vC.b)),0.6)*core; gl_FragColor=vec4(c*vC.a,1.0);
#include <tonemapping_fragment>
#include <colorspace_fragment>
}`,
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
    });
    additive(m);
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 12;
  }
  begin() { this.nv = this.ni = 0; }
  /** pts: flat xyz array of n points. */
  strip(pts: ArrayLike<number>, n: number, width: number, c: THREE.Color, power: number, alpha: (t: number) => number, wscale?: (t: number) => number) {
    if (n < 2 || this.nv + n * 2 > this.max) return;
    const base = this.nv;
    for (let i = 0; i < n; i++) {
      const t = i / (n - 1), j0 = Math.max(0, i - 1) * 3, j1 = Math.min(n - 1, i + 1) * 3;
      _a.set(pts[i * 3], pts[i * 3 + 1], pts[i * 3 + 2]);
      _b.set(pts[j1] - pts[j0], pts[j1 + 1] - pts[j0 + 1], pts[j1 + 2] - pts[j0 + 2]);
      _s.crossVectors(_b, _v.subVectors(this.cam, _a)).normalize().multiplyScalar(width * (wscale ? wscale(t) : 1));
      const al = alpha(t);
      for (let k = 0; k < 2; k++) {
        const o = this.nv++, sg = k ? 1 : -1;
        this.pos[o * 3] = _a.x + _s.x * sg; this.pos[o * 3 + 1] = _a.y + _s.y * sg; this.pos[o * 3 + 2] = _a.z + _s.z * sg;
        this.col[o * 4] = c.r * power; this.col[o * 4 + 1] = c.g * power; this.col[o * 4 + 2] = c.b * power; this.col[o * 4 + 3] = al;
        this.uv[o * 2] = t; this.uv[o * 2 + 1] = k;
      }
      if (i) { const q = base + i * 2; this.idx.set([q - 2, q - 1, q, q - 1, q + 1, q], this.ni); this.ni += 6; }
    }
  }
  end() {
    const g = this.geo; g.setDrawRange(0, this.ni); this.mesh.visible = this.ni > 0;
    if (!this.ni) return;
    for (const k of ['position', 'color', 'uv']) { const a = g.attributes[k] as THREE.BufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, this.nv * a.itemSize); a.needsUpdate = true; }
    g.index!.clearUpdateRanges(); g.index!.addUpdateRange(0, this.ni); g.index!.needsUpdate = true;
  }
  dispose() { this.geo.dispose(); (this.mesh.material as THREE.Material).dispose(); }
}

/** Jagged bolt between two points by midpoint displacement. */
export function bolt(out: Float32Array, a: THREE.Vector3, b: THREE.Vector3, jag: number, levels = 4) {
  const n = (1 << levels) + 1;
  out[0] = a.x; out[1] = a.y; out[2] = a.z; out[(n - 1) * 3] = b.x; out[(n - 1) * 3 + 1] = b.y; out[(n - 1) * 3 + 2] = b.z;
  let amp = a.distanceTo(b) * jag;
  for (let step = n - 1; step > 1; step >>= 1, amp *= 0.55) {
    for (let i = step >> 1; i < n; i += step) for (let k = 0; k < 3; k++) out[i * 3 + k] = (out[(i - (step >> 1)) * 3 + k] + out[(i + (step >> 1)) * 3 + k]) / 2 + (Math.random() - 0.5) * amp;
  }
  return n;
}

/** Short history of a moving point, drawn as a fading streak. */
export class Trail {
  private pts: Float32Array; private n = 0;
  constructor(private max = 14) { this.pts = new Float32Array(max * 3); }
  push(p: THREE.Vector3) { this.pts.copyWithin(3, 0, (this.max - 1) * 3); this.pts[0] = p.x; this.pts[1] = p.y; this.pts[2] = p.z; this.n = Math.min(this.max, this.n + 1); }
  reset() { this.n = 0; }
  draw(r: Ribbons, width: number, c: THREE.Color, power: number, alpha: number) {
    if (alpha > 0.01) r.strip(this.pts, this.n, width, c, power, (t) => (1 - t) * (1 - t) * alpha, (t) => 1 - t * 0.8);
  }
}
