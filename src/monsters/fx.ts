import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { Calm } from '@/core/calm';
import { assetUrl, sharedUniforms } from './material';
import type { FxKind } from './roster';

interface Style { col: [number, number, number]; glow: number; size: number; smoke: [number, number, number]; add?: boolean; grav?: number }
export const STYLES: Record<FxKind, Style> = {
  acid: { col: [0.55, 0.6, 0.12], glow: 0.6, size: 0.28, smoke: [0.4, 0.42, 0.25] },
  bile: { col: [0.5, 0.36, 0.1], glow: 0.3, size: 0.25, smoke: [0.35, 0.3, 0.2] },
  ink: { col: [0.03, 0.03, 0.06], glow: 0, size: 0.4, smoke: [0.04, 0.04, 0.07] },
  spore: { col: [0.75, 0.6, 0.35], glow: 0.4, size: 0.35, smoke: [0.55, 0.47, 0.33] },
  quill: { col: [0.8, 0.75, 0.65], glow: 0.2, size: 0.12, smoke: [0.4, 0.38, 0.35] },
  shard: { col: [0.55, 0.75, 1.0], glow: 1.6, size: 0.25, smoke: [0.6, 0.7, 0.8] },
  rock: { col: [0.2, 0.19, 0.18], glow: 0, size: 0.5, smoke: [0.42, 0.39, 0.35] },
  ember: { col: [1.0, 0.4, 0.08], glow: 4, size: 0.45, smoke: [0.12, 0.1, 0.09], add: true },
  web: { col: [0.7, 0.7, 0.66], glow: 0.1, size: 0.22, smoke: [0.45, 0.45, 0.43] },
  dust: { col: [0.45, 0.41, 0.36], glow: 0, size: 0.5, smoke: [0.45, 0.41, 0.36] },
  blood: { col: [0.25, 0.02, 0.02], glow: 0, size: 0.1, smoke: [0.2, 0.03, 0.03] },
};

const PVERT = /* glsl */ `
attribute vec3 iPos; attribute vec4 iCol; attribute vec4 iMisc; // size, rot, stretch, frame
attribute vec3 iVel; uniform float uPivot;
varying vec2 vUv; varying vec4 vCol; varying float vFrame;
void main() {
  vUv = position.xy; vCol = iCol; vFrame = iMisc.w;
  vec4 mv = viewMatrix * vec4(iPos, 1.0);
  float c = cos(iMisc.y), s = sin(iMisc.y);
  vec2 q = mat2(c, s, -s, c) * position.xy * iMisc.x;
  q.y += uPivot * iMisc.x;
  if (iMisc.z > 0.0) {
    vec2 d = (viewMatrix * vec4(iVel, 0.0)).xy; float l = length(d); d = l > 1e-4 ? d / l : vec2(0.0, 1.0);
    q = vec2(-d.y, d.x) * position.x * iMisc.x + d * position.y * (iMisc.x + l * iMisc.z);
  }
  mv.xy += q; gl_Position = projectionMatrix * mv;
}`;
const PFRAG = /* glsl */ `
uniform sampler2D uMap; uniform float uMode; uniform vec3 uLight; uniform float uGrid; uniform float uGain;
varying vec2 vUv; varying vec4 vCol; varying float vFrame;
vec4 cell(float f) { f = mod(f, uGrid * uGrid); vec2 uv = vUv * 0.5 + 0.5; vec2 c = vec2(mod(f, uGrid), uGrid - 1.0 - floor(f / uGrid)); return texture2D(uMap, (c + clamp(uv, 0.01, 0.99)) / uGrid); }
void main() {
  if (uMode < 0.5) { // soft spark
    float r = length(vUv); if (r > 1.0) discard; float a = (1.0 - r); a *= a;
    gl_FragColor = vec4(vCol.rgb * a * vCol.a, 1.0);
  } else {
    float f = floor(vFrame); vec4 t = mix(cell(f), cell(f + 1.0), uGrid > 2.5 ? fract(vFrame) : 0.0);
    if (uMode < 1.5) gl_FragColor = vec4(t.rgb * vCol.rgb * uLight * uGain, t.a * vCol.a);
    else if (uMode < 2.5) gl_FragColor = vec4(t.rgb * vCol.rgb * vCol.a * uGain, 1.0);
    else { float hot = smoothstep(0.15, 0.6, t.r - t.b); gl_FragColor = vec4(t.rgb * vCol.rgb * mix(uLight, vec3(uGain), hot), t.a * vCol.a); }
  }
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

/** mode 0 spark, 1 lit sprite, 2 additive flipbook, 3 explosion. play: 0 static, 1 one-shot, >1 loop fps. */
interface Sheet { tex?: string; grid?: number; mode: number; play?: number; pivot?: number; gain?: number; max: number }

class Particles {
  mesh: THREE.Mesh; n = 0; max: number;
  private pos: Float32Array; private col: Float32Array; private misc: Float32Array; private vel: Float32Array;
  private d: Float32Array; // life, max, size0, size1, drag, grav, alpha, spin, frame0
  private g: THREE.InstancedBufferGeometry; private attrs: THREE.InstancedBufferAttribute[]; private frames: number;
  constructor(private sh: Sheet, light: { value: THREE.Color }) {
    const max = (this.max = sh.max); const grid = sh.grid ?? 1; this.frames = grid * grid;
    this.pos = new Float32Array(max * 3); this.col = new Float32Array(max * 4); this.misc = new Float32Array(max * 4); this.vel = new Float32Array(max * 3); this.d = new Float32Array(max * 9);
    const g = (this.g = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n: string, a: Float32Array, s: number) => { const b = new THREE.InstancedBufferAttribute(a, s); b.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, b); return b; };
    this.attrs = [mk('iPos', this.pos, 3), mk('iCol', this.col, 4), mk('iMisc', this.misc, 4), mk('iVel', this.vel, 3)];
    g.instanceCount = 0;
    const add = sh.mode === 0 || sh.mode === 2;
    const m = new THREE.ShaderMaterial({ vertexShader: PVERT, fragmentShader: PFRAG, transparent: true, depthWrite: false, blending: add ? THREE.AdditiveBlending : THREE.NormalBlending,
      uniforms: { uMap: { value: sh.tex ? fxTex(sh.tex) : null }, uMode: { value: sh.mode }, uLight: light, uGrid: { value: grid }, uGain: { value: sh.gain ?? 1 }, uPivot: { value: sh.pivot ? (sh.pivot - 0.5) * 2 : 0 } } });
    keepAlpha(m);
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = add ? 6 : 5; this.mesh.visible = false;
  }
  emit(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number, r: number, g: number, b: number, a: number, drag = 1, grav = 0, stretch = 0) {
    if (this.n >= this.max) return; const i = this.n++; const fixed = !!this.sh.pivot;
    const f0 = this.sh.play === 1 ? 0 : Math.floor(Math.random() * this.frames);
    this.pos[i * 3] = x; this.pos[i * 3 + 1] = y; this.pos[i * 3 + 2] = z; this.vel[i * 3] = vx; this.vel[i * 3 + 1] = vy; this.vel[i * 3 + 2] = vz;
    this.col[i * 4] = r; this.col[i * 4 + 1] = g; this.col[i * 4 + 2] = b; this.col[i * 4 + 3] = 0;
    this.misc[i * 4] = s0; this.misc[i * 4 + 1] = fixed ? 0 : Math.random() * 6.28; this.misc[i * 4 + 2] = stretch; this.misc[i * 4 + 3] = f0;
    const d = this.d, o = i * 9; d[o] = 0; d[o + 1] = life; d[o + 2] = s0; d[o + 3] = s1; d[o + 4] = drag; d[o + 5] = grav; d[o + 6] = a; d[o + 7] = fixed ? 0 : (Math.random() - 0.5) * 1.2; d[o + 8] = f0;
  }
  update(dt: number) {
    const { pos, vel, col, misc, d } = this; const play = this.sh.play ?? 0;
    for (let i = 0; i < this.n; i++) {
      const o = i * 9; d[o] += dt;
      if (d[o] >= d[o + 1]) {
        const j = --this.n;
        if (i !== j) { pos.copyWithin(i * 3, j * 3, j * 3 + 3); vel.copyWithin(i * 3, j * 3, j * 3 + 3); col.copyWithin(i * 4, j * 4, j * 4 + 4); misc.copyWithin(i * 4, j * 4, j * 4 + 4); d.copyWithin(o, j * 9, j * 9 + 9); }
        i--; continue;
      }
      const t = d[o] / d[o + 1], k = Math.exp(-d[o + 4] * dt), p = i * 3;
      vel[p] *= k; vel[p + 1] = vel[p + 1] * k - d[o + 5] * dt; vel[p + 2] *= k;
      pos[p] += vel[p] * dt; pos[p + 1] += vel[p + 1] * dt; pos[p + 2] += vel[p + 2] * dt;
      misc[i * 4] = d[o + 2] + (d[o + 3] - d[o + 2]) * (1 - (1 - t) * (1 - t)); misc[i * 4 + 1] += d[o + 7] * dt;
      if (play === 1) { misc[i * 4 + 3] = t * (this.frames - 1.01); col[i * 4 + 3] = d[o + 6] * Math.min(1, (1 - t) * 4); }
      else { if (play > 1) misc[i * 4 + 3] = d[o + 8] + d[o] * play; col[i * 4 + 3] = d[o + 6] * Math.min(1, t * 8) * (1 - t) * (1 - t * 0.5); }
    }
    this.g.instanceCount = this.n; this.mesh.visible = this.n > 0;
    if (this.n) for (const a of this.attrs) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }
  clear() { this.n = 0; }
}

/** Leaves the target's alpha untouched; the engine stores material data there. */
function keepAlpha<T extends THREE.Material>(m: T): T {
  const add = m.blending === THREE.AdditiveBlending;
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.SrcAlphaFactor; m.blendDst = add ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  return m;
}

const texCache = new Map<string, THREE.Texture>();
function fxTex(n: string) {
  let t = texCache.get(n);
  if (!t) { t = new THREE.TextureLoader().load(assetUrl(`fx/${n}.webp`)); t.colorSpace = THREE.SRGBColorSpace; texCache.set(n, t); }
  return t;
}

const DVERT = 'varying vec2 vUv; void main(){ vUv = uv * 2.0 - 1.0; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
// Ground warning: a scorched, noise-broken stain that fills outward as the strike nears.
const TFRAG = /* glsl */ `
uniform sampler2D uNoise; uniform float uTime; uniform float uT; uniform float uA; uniform vec3 uCol; uniform float uShape; uniform float uSeed;
varying vec2 vUv;
void main() {
  vec4 n = texture2D(uNoise, vUv * 0.6 + uSeed);
  float r; float edge;
  if (uShape < 0.5) { r = length(vUv) + (n.r - 0.5) * 0.12; edge = 1.0 - smoothstep(0.9, 1.0, r); }
  else { r = vUv.y * 0.5 + 0.5; edge = (1.0 - smoothstep(0.7, 1.0, abs(vUv.x) + (n.r - 0.5) * 0.3)) * smoothstep(0.0, 0.08, r) * (1.0 - smoothstep(0.85, 1.0, r)); }
  float rim = smoothstep(0.72, 0.93, uShape < 0.5 ? r : abs(vUv.x)) * edge;
  float fill = 1.0 - smoothstep(uT - 0.08, uT, r);
  float grain = 0.55 + 0.9 * n.g;
  float a = (0.06 + rim * 0.4 + fill * 0.16) * edge * grain * uA;
  vec3 c = mix(vec3(0.05, 0.02, 0.01), uCol, clamp(rim + fill * 0.7, 0.0, 1.0));
  gl_FragColor = vec4(c, clamp(a, 0.0, 0.8));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;
const ZFRAG = /* glsl */ `
uniform sampler2D uNoise; uniform float uTime; uniform float uA; uniform vec3 uCol; uniform float uGlow; uniform float uSeed; uniform float uLight;
varying vec2 vUv;
void main() {
  vec4 n = texture2D(uNoise, vUv * 0.5 + uSeed);
  vec4 m = texture2D(uNoise, vUv * 0.9 + uSeed + vec2(uTime * 0.03, uTime * 0.02));
  float r = length(vUv) + (n.r - 0.5) * 0.5;
  float a = (1.0 - smoothstep(0.55, 0.95, r)) * uA;
  vec3 c = uCol * (0.5 + 0.8 * m.g) * uLight + uCol * uGlow * smoothstep(0.3, 0.9, n.b + m.r * 0.4) * 2.0;
  gl_FragColor = vec4(c, a * 0.75);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export interface Decal { mesh: THREE.Mesh; u: Record<string, THREE.IUniform>; release(): void }

const _e = new THREE.Euler(), _v = new THREE.Vector3(), _q = new THREE.Quaternion(), _s = new THREE.Vector3(), _m = new THREE.Matrix4(), _up = new THREE.Vector3(0, 0, 1), _c = new THREE.Color();
const rnd = (a = 1) => (Math.random() * 2 - 1) * a;

export class MonsterFx {
  root = new THREE.Group();
  smoke: Particles; glow: Particles; drops: Particles;
  private dust: Particles; private ring: Particles; private boom: Particles; private fire: Particles; private ball: Particles;
  private all: Particles[];
  light = { value: new THREE.Color(1, 1, 1) }; zoneLight = { value: 1 };
  setLighting(sun?: THREE.Color, amb?: THREE.Color, night = 0) {
    if (sun && amb && sun.r + amb.r > 0) this.light.value.setRGB(sun.r * 0.16 + amb.r * 0.8, sun.g * 0.16 + amb.g * 0.8, sun.b * 0.16 + amb.b * 0.8);
    else this.light.value.setScalar(1 - night * 0.75);
    this.zoneLight.value = 1 - night * 0.75;
  }
  density: number;
  private plane = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  private pool: Decal[] = [];
  private marks: { m: THREE.Mesh; t: number }[] = []; private markI = 0;
  private blobs: THREE.InstancedMesh; private spikes: THREE.InstancedMesh; private nb = 0; private ns = 0;
  private rocks?: THREE.InstancedMesh; private nr = 0; private rockXf = new THREE.Matrix4();
  private tethers: { line: THREE.Mesh; a: THREE.Vector3; b: THREE.Vector3; life: number; max: number }[] = [];
  private tetherGeo = new THREE.CylinderGeometry(1, 1, 1, 6, 1, true).rotateX(Math.PI / 2).translate(0, 0, 0.5);

  calm: Calm | null = null;
  constructor(low: boolean) {
    this.density = low ? 0.4 : 1; const q = low ? 0.4 : 1;
    const P = (sh: Sheet) => { const p = new Particles({ ...sh, max: Math.ceil(sh.max * q) }, this.light); this.root.add(p.mesh); return p; };
    this.smoke = P({ tex: 'puffs', grid: 2, mode: 1, gain: 1.3, max: 1200 });
    this.glow = P({ mode: 0, max: 800 });
    this.drops = P({ tex: 'puffs', grid: 2, mode: 1, gain: 2.2, max: 500 });
    this.dust = P({ tex: 'dust', grid: 8, mode: 1, play: 1, pivot: 0.83, gain: 0.9, max: 24 });
    this.ring = P({ tex: 'ring', grid: 8, mode: 1, play: 1, pivot: 0.85, gain: 0.9, max: 16 });
    this.boom = P({ tex: 'boom', grid: 5, mode: 3, play: 1, gain: 4, max: 24 });
    this.fire = P({ tex: 'fire', grid: 8, mode: 2, play: 24, pivot: 0.93, gain: 2.5, max: 120 });
    this.ball = P({ tex: 'fireball', grid: 8, mode: 2, play: 24, gain: 2.2, max: 300 });
    this.all = [this.smoke, this.glow, this.drops, this.dust, this.ring, this.boom, this.fire, this.ball];
    const blob = new THREE.SphereGeometry(1, 20, 14); const p = blob.attributes.position;
    for (let i = 0; i < p.count; i++) {
      _v.fromBufferAttribute(p, i);
      const k = 1 + 0.16 * Math.sin(_v.x * 3.1 + _v.y * 2.3) * Math.sin(_v.z * 2.7 + _v.x * 1.3) + 0.07 * Math.sin(_v.y * 7.3 + _v.z * 5.1) * Math.sin(_v.x * 6.7 - _v.z * 3.3);
      p.setXYZ(i, _v.x * k, _v.y * k * 0.85, _v.z * k);
    }
    blob.computeVertexNormals();
    const spike = new THREE.OctahedronGeometry(1, 0).scale(0.35, 0.35, 4);
    this.blobs = new THREE.InstancedMesh(blob, new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 }), 128);
    this.spikes = new THREE.InstancedMesh(spike, new THREE.MeshStandardMaterial({ roughness: 0.35, metalness: 0.1 }), 128);
    for (const m of [this.blobs, this.spikes]) { m.frustumCulled = false; m.count = 0; m.setColorAt(0, _c.set(1, 1, 1)); m.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.root.add(m); }
    new GLTFLoader().setMeshoptDecoder(MeshoptDecoder).loadAsync(assetUrl('fx/rock.glb')).then((g) => {
      const src = g.scene.getObjectByProperty('isMesh', true) as THREE.Mesh | undefined; if (!src) return;
      src.geometry.computeBoundingSphere(); const bs = src.geometry.boundingSphere!, k = 1.25 / bs.radius;
      this.rockXf.makeScale(k, k, k).multiply(new THREE.Matrix4().makeTranslation(-bs.center.x, -bs.center.y, -bs.center.z));
      const r = (this.rocks = new THREE.InstancedMesh(src.geometry, src.material, 32));
      r.frustumCulled = false; r.count = 0; r.castShadow = true; r.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.root.add(r);
    }).catch((e) => console.warn('[monsters]', e));
  }

  private count(n: number) { return Math.max(1, Math.round(n * this.density)); }

  /** Draws one projectile body for this frame. */
  body(kind: FxKind, p: THREE.Vector3, v: THREE.Vector3, scale = 1) {
    const st = STYLES[kind]; const sp = kind === 'quill' || kind === 'shard';
    if (kind === 'ember') { this.ball.emit(p.x, p.y, p.z, v.x, v.y, v.z, 0.08, st.size * scale * 2.4, st.size * scale * 2, 1, 0.8, 0.6, 1, 0); return; }
    if (kind === 'rock' && this.rocks) {
      if (this.nr >= 32) return;
      const t = sharedUniforms.uTime.value * 5 + v.x;
      _q.setFromEuler(_e.set(t, t * 0.7, 0)); _s.setScalar(st.size * scale);
      this.rocks.setMatrixAt(this.nr++, _m.compose(p, _q, _s).multiply(this.rockXf)); return;
    }
    const m = sp ? this.spikes : this.blobs; const i = sp ? this.ns : this.nb; if (i >= 128) return;
    if (sp) this.ns++; else this.nb++;
    _q.setFromUnitVectors(_up, _v.copy(v).normalize());
    const s = st.size * scale; _s.set(s, s, sp ? s : s * (kind === 'rock' ? 1 : 1.5));
    m.setMatrixAt(i, _m.compose(p, _q, _s));
    const g = 1 + st.glow; m.setColorAt(i, _c.setRGB(st.col[0] * g, st.col[1] * g, st.col[2] * g));
  }
  trail(kind: FxKind, p: THREE.Vector3, scale = 1) {
    const st = STYLES[kind]; if (Math.random() > this.density * 0.7) return;
    const s = st.size * scale;
    if (kind === 'ember') this.ball.emit(p.x, p.y, p.z, rnd(0.5), rnd(0.5) + 0.5, rnd(0.5), 0.35, s * 1.6, s * 0.5, 1, 0.7, 0.5, 0.8);
    else if (st.glow > 0.5) this.glow.emit(p.x, p.y, p.z, rnd(0.5), rnd(0.5), rnd(0.5), 0.3, s * 1.6, s * 0.4, st.col[0] * st.glow, st.col[1] * st.glow, st.col[2] * st.glow, 0.7);
    if (kind !== 'quill' && kind !== 'shard') this.smoke.emit(p.x, p.y, p.z, rnd(0.6), rnd(0.6) + 0.4, rnd(0.6), 0.8, s * 1.2, s * 3.2, st.smoke[0], st.smoke[1], st.smoke[2], kind === 'rock' ? 0.15 : 0.3, 1.5, -0.5);
  }
  /** Lingering ground mark. */
  mark(kind: 'crack' | 'scorch', p: THREE.Vector3, r: number) {
    let e = this.marks[this.markI];
    if (!e) { const m = new THREE.Mesh(this.plane, keepAlpha(new THREE.MeshStandardMaterial({ transparent: true, depthWrite: false, roughness: 0.9, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }))); m.renderOrder = 1; m.receiveShadow = true; e = this.marks[this.markI] = { m, t: 0 }; this.root.add(m); }
    this.markI = (this.markI + 1) % 16;
    const mat = e.m.material as THREE.MeshStandardMaterial; const t = fxTex(kind); if (mat.map !== t) { if (!mat.map) mat.needsUpdate = true; mat.map = t; }
    e.m.position.set(p.x, p.y + 0.05, p.z); e.m.scale.set(r, 1, r); e.m.rotation.y = Math.random() * 6.28; e.m.visible = true; e.t = 14;
  }
  impact(p: THREE.Vector3, r: number) {
    const thin = this.calm?.active ? this.calm.at('dust', p.x, p.z) : 1;
    const w = Math.min(r, 8);
    this.ring.emit(p.x, p.y, p.z, 0, 0, 0, 1.5, w * 0.8, w, 0.6, 0.58, 0.55, 0.3 * thin, 0);
    const k = Math.min(r, 5);
    this.dust.emit(p.x, p.y, p.z, 0, 0, 0, 1.6, k * 0.55, k * 0.7, 0.6, 0.58, 0.55, 0.25 * thin, 0);
    if (r > 3) this.mark('crack', p, r * 0.8);
  }
  burst(kind: FxKind, p: THREE.Vector3, r: number, n = 10, ground = true) {
    const st = STYLES[kind];
    if (kind === 'dust' || kind === 'rock') { if (ground) this.impact(p, r); else for (let i = 0; i < 5; i++) this.puff(p, r * 0.6); return; }
    if (kind === 'ember') {
      this.boom.emit(p.x, p.y + r * 0.6, p.z, 0, 0.5, 0, 1.6, r * 1.3, r * 1.7, 1, 1, 1, 1, 0);
      if (ground) this.mark('scorch', p, r);
    }
    const N = this.count(n);
    for (let i = 0; i < N; i++) {
      const a = Math.random() * 6.283, sp = r * (0.8 + Math.random() * 1.6);
      if (kind !== 'ember') this.smoke.emit(p.x + Math.cos(a) * r * 0.2, p.y + 0.4, p.z + Math.sin(a) * r * 0.2, Math.cos(a) * sp, Math.random() * r * 0.6 + 0.5, Math.sin(a) * sp, 1.0 + Math.random() * 1.2, r * 0.3, r * 0.7, st.smoke[0], st.smoke[1], st.smoke[2], 0.3, 2.5, -0.4);
      if (st.glow > 0.5) this.glow.emit(p.x, p.y + 0.3, p.z, Math.cos(a) * sp * 1.5, 3 + Math.random() * 8, Math.sin(a) * sp * 1.5, 0.5 + Math.random() * 0.6, 0.06, 0.03, st.col[0] * 4, st.col[1] * 4, st.col[2] * 4, 1, 1, 12, 0.04);
      else this.drops.emit(p.x, p.y + 0.3, p.z, Math.cos(a) * sp * 1.4, 3 + Math.random() * 6, Math.sin(a) * sp * 1.4, 0.6 + Math.random() * 0.4, 0.15, 0.1, st.col[0], st.col[1], st.col[2], 1, 0.5, 16, 0.03);
    }
  }
  spray(kind: FxKind, p: THREE.Vector3, dir: THREE.Vector3, range: number, n = 2) {
    const st = STYLES[kind];
    for (let i = 0; i < this.count(n); i++) {
      const sp = range * (1.4 + Math.random() * 0.6), w = range * 0.3;
      const vx = dir.x * sp + rnd(w), vy = dir.y * sp + rnd(w), vz = dir.z * sp + rnd(w);
      if (kind === 'ember') this.ball.emit(p.x, p.y, p.z, vx, vy, vz, 0.7, 0.4, range * 0.25, 1, 0.8, 0.6, 0.9, 1.2, -1);
      else if (st.glow > 1) this.glow.emit(p.x, p.y, p.z, vx, vy, vz, 0.6, 0.08, 0.05, st.col[0] * 3, st.col[1] * 3, st.col[2] * 3, 1, 1.2, 0, 0.03);
      this.smoke.emit(p.x, p.y, p.z, vx * 0.9, vy * 0.9, vz * 0.9, 1.0, 0.4, range * 0.35, st.smoke[0], st.smoke[1], st.smoke[2], kind === 'ember' ? 0.25 : 0.55, 1.2, -0.8);
    }
  }
  hit(p: THREE.Vector3, dir: THREE.Vector3, color: number, n = 8, power = 1) {
    _c.set(color);
    for (let i = 0; i < this.count(n); i++) this.drops.emit(p.x, p.y, p.z, dir.x * 5 * power + rnd(3), 1.5 + Math.random() * 3, dir.z * 5 * power + rnd(3), 0.35 + Math.random() * 0.35, 0.09 * power, 0.05, _c.r, _c.g, _c.b, 1, 1, 14, 0.03);
    this.smoke.emit(p.x, p.y, p.z, dir.x, 0.5, dir.z, 0.5, 0.3 * power, 0.9 * power, _c.r, _c.g, _c.b, 0.5, 2);
  }
  sparks(p: THREE.Vector3, n = 8, r = 4, g = 2.5, b = 1) {
    for (let i = 0; i < this.count(n); i++) this.glow.emit(p.x, p.y, p.z, rnd(7), rnd(5) + 3, rnd(7), 0.3 + Math.random() * 0.3, 0.04, 0.02, r, g, b, 1, 1, 12, 0.04);
  }
  puff(p: THREE.Vector3, size: number, kind: FxKind = 'dust', a = 0.4) {
    if (kind === 'dust' && this.calm?.active) a *= this.calm.at('dust', p.x, p.z);
    const st = STYLES[kind];
    this.smoke.emit(p.x + rnd(size * 0.5), p.y + size * 0.4, p.z + rnd(size * 0.5), rnd(1), 0.4 + Math.random() * 0.8, rnd(1), 1.2 + Math.random(), size * 0.6, size * 1.6, st.smoke[0], st.smoke[1], st.smoke[2], a, 1.5, -0.2);
  }
  embers(p: THREE.Vector3, r: number, g: number, b: number, spread = 0.5) {
    this.glow.emit(p.x + rnd(spread), p.y + rnd(spread), p.z + rnd(spread), rnd(1), 1 + Math.random() * 2.5, rnd(1), 0.6 + Math.random() * 0.8, 0.05, 0.02, r, g, b, 1, 0.5, -0.5, 0.03);
  }
  flame(p: THREE.Vector3, s: number) {
    this.fire.emit(p.x + rnd(s * 0.3), p.y - s * 0.3, p.z + rnd(s * 0.3), 0, 0.6, 0, 0.7, s * 0.8, s, 1, 1, 1, 1, 0);
    if (Math.random() < 0.4) this.smoke.emit(p.x, p.y + s, p.z, rnd(0.5), 2, rnd(0.5), 1.6, s * 0.4, s * 1.3, 0.08, 0.07, 0.07, 0.45, 1, -0.5);
  }
  motes(kind: FxKind, p: THREE.Vector3, r: number) {
    const a = Math.random() * 6.283, d = Math.sqrt(Math.random()) * r;
    _v.set(p.x + Math.cos(a) * d, p.y + 0.3, p.z + Math.sin(a) * d);
    if (kind === 'ember') this.flame(_v, 1.3); else this.puff(_v, r * 0.35, kind, 0.45);
  }

  private decal(frag: string, u: Record<string, THREE.IUniform>): Decal {
    let d = this.pool.find((x) => x.mesh.userData.frag === frag);
    if (d) this.pool.splice(this.pool.indexOf(d), 1);
    else {
      const mesh = new THREE.Mesh(this.plane, keepAlpha(new THREE.ShaderMaterial({ vertexShader: DVERT, fragmentShader: frag, uniforms: u, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })));
      mesh.userData.frag = frag; mesh.renderOrder = 2;
      const dd: Decal = { mesh, u, release: () => { if (mesh.parent) { mesh.removeFromParent(); this.pool.push(dd); } } }; d = dd;
    }
    for (const k in u) d.u[k].value = u[k].value;
    this.root.add(d.mesh); return d;
  }
  /** Circular warning, or a lane of `len` x `r` along yaw when len > 0. */
  telegraph(p: THREE.Vector3, r: number, len = 0, yaw = 0, col = 0xd02810): Decal {
    const d = this.decal(TFRAG, { uNoise: sharedUniforms.uNoise, uTime: sharedUniforms.uTime, uT: { value: 0 }, uA: { value: 1 }, uCol: { value: new THREE.Color(col) }, uShape: { value: len > 0 ? 1 : 0 }, uSeed: { value: Math.random() } });
    d.mesh.position.set(p.x, p.y + 0.08, p.z); d.mesh.rotation.y = yaw;
    if (len > 0) { d.mesh.scale.set(r, 1, len / 2); d.mesh.position.x -= Math.sin(yaw) * len / 2; d.mesh.position.z -= Math.cos(yaw) * len / 2; } else d.mesh.scale.set(r, 1, r);
    return d;
  }
  zone(kind: FxKind, p: THREE.Vector3, r: number): Decal {
    const st = STYLES[kind]; const c = st.add ? st.col : st.smoke;
    const d = this.decal(ZFRAG, { uNoise: sharedUniforms.uNoise, uTime: sharedUniforms.uTime, uLight: this.zoneLight, uA: { value: 0 }, uCol: { value: new THREE.Color(c[0] * 0.7, c[1] * 0.7, c[2] * 0.7) }, uGlow: { value: st.glow }, uSeed: { value: Math.random() } });
    d.mesh.position.set(p.x, p.y + 0.06, p.z); d.mesh.scale.set(r * 1.15, 1, r * 1.15); d.mesh.rotation.y = Math.random() * 6; return d;
  }
  tether(kind: FxKind, a: THREE.Vector3, b: THREE.Vector3, life = 0.5, w = 0.08) {
    const st = STYLES[kind];
    const line = new THREE.Mesh(this.tetherGeo, keepAlpha(new THREE.MeshStandardMaterial({ color: new THREE.Color(...st.col), roughness: 0.3, transparent: true })));
    line.userData.w = w; this.root.add(line); this.tethers.push({ line, a: a.clone(), b: b.clone(), life, max: life });
  }

  update(dt: number) {
    this.calm?.update(dt);
    for (const p of this.all) p.update(dt);
    for (const e of this.marks) if (e.m.visible) { e.t -= dt; (e.m.material as THREE.MeshStandardMaterial).opacity = Math.min(1, e.t / 3); if (e.t <= 0) e.m.visible = false; }
    this.blobs.count = this.nb; this.spikes.count = this.ns;
    for (const m of [this.blobs, this.spikes]) if (m.count) { m.instanceMatrix.needsUpdate = true; m.instanceColor!.needsUpdate = true; }
    if (this.rocks) { this.rocks.count = this.nr; if (this.nr) this.rocks.instanceMatrix.needsUpdate = true; }
    this.nb = this.ns = this.nr = 0;
    for (let i = this.tethers.length - 1; i >= 0; i--) {
      const t = this.tethers[i]; t.life -= dt; const mat = t.line.material as THREE.MeshStandardMaterial;
      if (t.life <= 0) { t.line.removeFromParent(); mat.dispose(); this.tethers.splice(i, 1); continue; }
      const w = t.line.userData.w * (0.4 + 0.6 * t.life / t.max);
      t.line.position.copy(t.a); t.line.lookAt(t.b); t.line.scale.set(w, w, t.a.distanceTo(t.b)); mat.opacity = Math.min(1, (t.life / t.max) * 2);
    }
  }
  clear() { for (const p of this.all) { p.clear(); p.update(0); } this.blobs.count = this.spikes.count = 0; if (this.rocks) this.rocks.count = 0; for (const e of this.marks) e.m.visible = false; }
  dispose() { this.calm?.dispose(); this.root.removeFromParent(); }
}
