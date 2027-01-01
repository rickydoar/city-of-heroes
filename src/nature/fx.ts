import * as THREE from 'three';
import type { NatureTextures } from './textures';
import { assetUrl, mulberry32 } from './util';

const load = (f: string) => { const t = new THREE.TextureLoader().load(assetUrl(f)); t.colorSpace = THREE.SRGBColorSpace; t.flipY = false; return t; };

export const P = { Smoke: 0, Fire: 1, Leaf: 2, Ember: 3, Dust: 4 } as const;

interface Part { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; s0: number; s1: number; kind: number; rot: number; vr: number; r: number; g: number; b: number; floor: number; tile: number }

const VERT = /* glsl */`
attribute vec4 iP; attribute vec4 iC; attribute vec4 iK;
varying vec2 vUv; varying vec4 vC; varying vec4 vK; varying float vDepth;
#include <common>
#include <fog_pars_vertex>
void main() {
  vUv = uv; vC = iC; vK = iK;
  vec4 mvPosition = viewMatrix * vec4(iP.xyz, 1.0);
  float c = cos(iK.y), s = sin(iK.y);
  vec2 q = position.xy;
  if (iK.x > 1.5 && iK.x < 2.5) q.x *= 0.35 + 0.65 * abs(sin(iK.y * 1.7));
  if (iK.x > 0.5 && iK.x < 1.5) { q.x *= 0.75; q.y *= 1.5; mvPosition.xy += vec2(q.x + (q.y + 0.75) * c * 0.12, q.y + 0.1) * iP.w; }
  else mvPosition.xy += mat2(c, s, -s, c) * q * iP.w;
  vDepth = -mvPosition.z;
  gl_Position = projectionMatrix * mvPosition;
  #include <fog_vertex>
}`;
const FRAG = /* glsl */`
uniform sampler2D tFire; uniform sampler2D tSmoke; uniform sampler2D tDust; uniform sampler2D tLeaves; uniform vec3 uLight; uniform float uTime; uniform vec2 uGrid;
varying vec2 vUv; varying vec4 vC; varying vec4 vK; varying float vDepth;
#include <common>
#include <fog_pars_fragment>
vec2 cellUv(float f, vec2 g) { f = mod(floor(f), g.x * g.y); return (vec2(mod(f, g.x), floor(f / g.x)) + vec2(vUv.x, 1.0 - vUv.y)) / g; }
void main() {
  float kind = vK.x, t = vK.z, seed = fract(vK.w); vec4 o;
  if (kind < 0.5) {
    vec4 tx = texture2D(tSmoke, cellUv(seed * 64.0 + t * 40.0, vec2(8.0)));
    o = vec4(vC.rgb * uLight * (0.4 + tx.r * 2.2), tx.a * vC.a);
  } else if (kind > 3.5) {
    vec4 tx = texture2D(tDust, cellUv(seed * 4.0, vec2(2.0)));
    o = vec4(vC.rgb * uLight * (0.4 + tx.r * 1.2), tx.a * vC.a);
  } else if (kind < 1.5) {
    vec4 tx = texture2D(tFire, cellUv(seed * 64.0 + uTime * 24.0, vec2(16.0, 4.0)));
    o = vec4(tx.rgb * vec3(2.4, 1.9, 1.5), tx.a * vC.a);
  } else if (kind < 2.5) {
    float tile = floor(vK.w);
    vec2 cell = vec2(mod(tile, uGrid.x), floor(tile / uGrid.x));
    vec2 q = vUv * 2.0 - 1.0;
    if (abs(q.x) > 0.55 * (1.0 - q.y * q.y)) discard;
    vec4 tx = textureLod(tLeaves, (cell + 0.5) / uGrid, 8.0);
    vec3 lc = tx.rgb * vC.rgb * (0.7 + 0.6 * seed) * (0.85 + 0.3 * step(0.0, q.x));
    o = vec4(lc * uLight * 1.8, 1.0);
  } else {
    float a = smoothstep(0.5, 0.0, length(vUv - 0.5));
    o = vec4(vec3(1.0, 0.4, 0.08) * 6.0, a * vC.a);
  }
  o.a *= smoothstep(0.3, 2.0, vDepth);
  if (o.a < 0.01) discard;
  gl_FragColor = o;
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
  #if !defined(N_ADD)
  #include <fog_fragment>
  #endif
}`;

class Layer {
  mesh: THREE.Mesh; parts: Part[] = []; buf: THREE.InstancedInterleavedBuffer; geo: THREE.InstancedBufferGeometry;
  constructor(public cap: number, mat: THREE.Material) {
    const q = new THREE.PlaneGeometry(1, 1);
    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', q.attributes.position); this.geo.setAttribute('uv', q.attributes.uv); this.geo.setIndex(q.index);
    this.buf = new THREE.InstancedInterleavedBuffer(new Float32Array(cap * 12), 12);
    ['iP', 'iC', 'iK'].forEach((n, i) => this.geo.setAttribute(n, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4)));
    this.mesh = new THREE.Mesh(this.geo, mat); this.mesh.frustumCulled = false; this.mesh.visible = false; this.mesh.renderOrder = 5;
  }
}

/** Pooled smoke, fire, embers, leaves and wood splinters for tree damage. */
export class NatureFx {
  group = new THREE.Group();
  private soft: Layer; private add: Layer;
  private chips: THREE.InstancedMesh;
  private chipState: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; w: THREE.Vector3; s: THREE.Vector3; age: number; floor: number }[] = [];
  private chipI = 0;
  private m4 = new THREE.Matrix4(); private qt = new THREE.Quaternion();
  private rng = mulberry32(1234);
  uniforms = { tFire: { value: load('fx_fire.webp') }, tSmoke: { value: load('fx_smoke.webp') }, tDust: { value: load('fx_dust.webp') }, tLeaves: { value: null as THREE.Texture | null }, uLight: { value: new THREE.Color(1, 1, 1) }, uTime: { value: 0 }, uGrid: { value: new THREE.Vector2() } };

  constructor(tex: NatureTextures, cap: number) {
    this.uniforms.tLeaves.value = tex.leaves; this.uniforms.uGrid.value.set(tex.meta.cols, tex.meta.rows);
    const mk = (add: boolean) => new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, fog: !add, side: THREE.DoubleSide,
      blending: add ? THREE.AdditiveBlending : THREE.NormalBlending, defines: add ? { N_ADD: '' } : {},
      uniforms: { ...THREE.UniformsUtils.clone(THREE.UniformsLib.fog), ...this.uniforms },
    });
    this.soft = new Layer(cap, mk(false)); this.add = new Layer(Math.floor(cap / 2), mk(true));
    // splinter: an irregular tapered sliver
    const g = new THREE.CylinderGeometry(0.15, 0.5, 1, 5, 3);
    const p = g.attributes.position;
    for (let i = 0; i < p.count; i++) { const k = 0.7 + 0.6 * Math.abs(Math.sin(p.getX(i) * 12.9 + p.getY(i) * 78.2 + p.getZ(i) * 37.7)); p.setXYZ(i, p.getX(i) * k, p.getY(i), p.getZ(i) * k * 0.6); }
    g.computeVertexNormals();
    const n = Math.max(60, Math.floor(cap / 6));
    this.chips = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ color: 0xb08a5a, roughness: 0.85 }), n);
    this.chips.castShadow = true; this.chips.frustumCulled = false; this.chips.count = n;
    const col = new THREE.Color();
    for (let i = 0; i < n; i++) {
      this.chipState.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), w: new THREE.Vector3(), s: new THREE.Vector3(), age: 99, floor: 0 });
      this.chips.setMatrixAt(i, this.m4.makeScale(0, 0, 0));
      this.chips.setColorAt(i, col.setHSL(0.08, 0.35, 0.25 + this.rng() * 0.5));
    }
    this.chips.visible = false;
    this.group.add(this.soft.mesh, this.add.mesh, this.chips);
    this.group.name = 'nature-fx';
  }
  r(a: number, b: number) { return a + (b - a) * this.rng(); }

  emit(kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, r = 1, g = 1, b = 1, floor = -1e4, tile = 0) {
    const L = kind === P.Fire || kind === P.Ember ? this.add : this.soft;
    if (L.parts.length >= L.cap) return;
    L.parts.push({ x, y, z, vx, vy, vz, age: 0, life, s0, s1, kind, rot: this.r(0, 6.28), vr: this.r(-1, 1) * (kind === P.Leaf ? 6 : 0.6), r, g, b, floor, tile: tile + this.r(0, 0.99) });
  }

  leaves(p: THREE.Vector3, spread: THREE.Vector3, n: number, tile: number, tint: number[], floor: number, push?: THREE.Vector3, speed = 2) {
    for (let i = 0; i < n; i++) {
      const a = this.r(0, 6.28), e = this.r(-1, 1), k = Math.sqrt(1 - e * e) * this.r(0.3, 1);
      const s = (tile === 10 || tile === 12 ? 0.3 : 0.13) * this.r(0.7, 1.4);
      this.emit(P.Leaf, p.x + Math.cos(a) * k * spread.x, p.y + e * spread.y, p.z + Math.sin(a) * k * spread.z,
        this.r(-1, 1) * speed + (push?.x ?? 0), this.r(-0.5, 1) * speed + (push?.y ?? 0), this.r(-1, 1) * speed + (push?.z ?? 0),
        this.r(3, 6), s, s, tint[0], tint[1], tint[2], floor, tile);
    }
  }
  dust(p: THREE.Vector3, n: number, size: number, speed = 3) {
    for (let i = 0; i < n; i++) {
      const a = this.r(0, 6.28), s = this.r(0.3, 1) * speed;
      this.emit(P.Dust, p.x + this.r(-1, 1) * size * 0.5, p.y + 0.3, p.z + this.r(-1, 1) * size * 0.5, Math.cos(a) * s, this.r(0.2, 1.2), Math.sin(a) * s, this.r(1.8, 3.5), size * 0.8, size * 2.6, 0.3, 0.27, 0.23);
    }
  }
  splinters(p: THREE.Vector3, n: number, speed: number, size: number, floor: number, dir?: THREE.Vector3) {
    for (let i = 0; i < n; i++) {
      const c = this.chipState[this.chipI++ % this.chipState.length];
      c.p.copy(p); c.age = 0; c.floor = floor;
      c.v.set(this.r(-1, 1), this.r(0.1, 1.2), this.r(-1, 1)).normalize().multiplyScalar(speed * this.r(0.3, 1));
      if (dir) c.v.addScaledVector(dir, speed * 0.6);
      c.r.set(this.r(0, 6), this.r(0, 6), this.r(0, 6)); c.w.set(this.r(-15, 15), this.r(-15, 15), this.r(-15, 15));
      const l = size * this.r(0.3, 1.4); c.s.set(l * this.r(0.08, 0.2), l, l * 0.15);
    }
    this.chips.visible = true;
  }

  clear() { this.soft.parts = []; this.add.parts = []; for (const c of this.chipState) c.age = 99; for (let i = 0; i < this.chips.count; i++) this.chips.setMatrixAt(i, this.m4.makeScale(0, 0, 0)); this.chips.instanceMatrix.needsUpdate = true; }

  update(dt: number, time: number) {
    this.uniforms.uTime.value = time;
    for (const L of [this.soft, this.add]) {
      const a = L.buf.array as Float32Array; let n = 0;
      const ps = L.parts;
      for (let i = ps.length - 1; i >= 0; i--) {
        const p = ps[i]; p.age += dt;
        if (p.age >= p.life) { ps[i] = ps[ps.length - 1]; ps.pop(); }
      }
      for (const p of ps) {
        const t = p.age / p.life;
        let alpha = 1;
        if (p.kind === P.Leaf) {
          if (p.y > p.floor + 0.03) {
            p.vy -= 3.5 * dt; const dr = Math.exp(-2.2 * dt); p.vx *= dr; p.vy *= dr; p.vz *= dr;
            p.vx += (0.9 + Math.sin(p.age * 3 + p.rot) * 1.5) * dt; p.vz += Math.cos(p.age * 2.3 + p.tile * 9) * 1.5 * dt;
            p.rot += p.vr * dt;
          } else { p.vx = p.vy = p.vz = 0; p.y = p.floor + 0.03; }
        } else if (p.kind === P.Fire) { p.vy += 1.0 * dt; alpha = Math.min(1, t * 6) * (1 - t * t); }
        else if (p.kind === P.Ember) { p.vy += 0.8 * dt; p.vx += Math.sin(p.age * 5 + p.rot * 9) * 3 * dt + 0.8 * dt; alpha = 1 - t; }
        else {
          const dr = Math.exp(-(p.kind === P.Dust ? 1.6 : 0.5) * dt); p.vx *= dr; p.vz *= dr; if (p.kind === P.Dust) p.vy *= dr;
          p.vx += 1.2 * dt; p.vz += 0.4 * dt; p.rot += p.vr * dt;
          alpha = Math.min(1, t * 5) * (1 - t) * (p.kind === P.Dust ? 0.22 : 0.4);
        }
        p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
        let s = p.s0 + (p.s1 - p.s0) * Math.sqrt(t);
        if (p.kind === P.Leaf && t > 0.85) s *= (1 - t) / 0.15;
        const o = n++ * 12;
        a[o] = p.x; a[o + 1] = p.y; a[o + 2] = p.z; a[o + 3] = s;
        a[o + 4] = p.r; a[o + 5] = p.g; a[o + 6] = p.b; a[o + 7] = alpha;
        a[o + 8] = p.kind; a[o + 9] = p.rot; a[o + 10] = t; a[o + 11] = p.tile;
      }
      L.geo.instanceCount = n; L.mesh.visible = n > 0;
      if (n) { L.buf.clearUpdateRanges(); L.buf.addUpdateRange(0, n * 12); L.buf.needsUpdate = true; }
    }
    if (this.chips.visible) {
      let live = false;
      this.chipState.forEach((c, i) => {
        if (c.age > 12) return;
        live = true; c.age += dt;
        if (c.p.y > c.floor + 0.03 || c.v.y > 0) {
          c.v.y -= 9.8 * dt; c.p.addScaledVector(c.v, dt);
          c.r.x += c.w.x * dt; c.r.y += c.w.y * dt; c.r.z += c.w.z * dt;
          if (c.p.y < c.floor + 0.03) { c.p.y = c.floor + 0.03; if (c.v.y < -3) { c.v.y *= -0.3; c.v.x *= 0.5; c.v.z *= 0.5; c.w.multiplyScalar(0.5); } else { c.v.set(0, 0, 0); c.r.x = Math.PI / 2; } }
        }
        const k = c.age > 11 ? Math.max(0, 12 - c.age) : 1;
        this.m4.compose(c.p, this.qt.setFromEuler(c.r), c.s);
        if (k < 1) this.m4.scale(new THREE.Vector3(k, k, k));
        this.chips.setMatrixAt(i, this.m4);
      });
      this.chips.instanceMatrix.needsUpdate = true;
      this.chips.visible = live;
    }
  }
  dispose() {
    for (const L of [this.soft, this.add]) { L.geo.dispose(); (L.mesh.material as THREE.Material).dispose(); }
    this.chips.geometry.dispose(); (this.chips.material as THREE.Material).dispose(); for (const t of [this.uniforms.tFire, this.uniforms.tSmoke, this.uniforms.tDust]) t.value.dispose();
  }
}
