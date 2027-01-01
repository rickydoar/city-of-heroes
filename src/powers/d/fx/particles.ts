import * as THREE from 'three';
import { col, textures, rnd, uEmit, type Col } from './util';

/** 0-3: flipbook clips. 4+: analytic shapes. */
const SMOKE_SPR = { smoke: 0, wisp: 1, burst: 2, billow: 3, chip: 6, grit: 7 } as const;
const ADD_SPR = { fire: 0, flame: 1, lick: 2, blast: 3, glow: 4, core: 5, streak: 6, flare: 7 } as const;
export type Spr = keyof typeof SMOKE_SPR | keyof typeof ADD_SPR;

export interface P {
  x: number; y: number; z: number;
  vx?: number; vy?: number; vz?: number;
  life?: number; size?: number; size1?: number;
  color?: Col; color1?: Col; hdr?: number; hdr1?: number; alpha?: number;
  drag?: number; grav?: number; // grav > 0 falls
  spr?: Spr; rot?: number; spin?: number;
  stretch?: number; turb?: number; delay?: number;
  /** Ground height for soft intersection fading. */
  floor?: number;
}
export interface Shared { uTime: { value: number }; uSun: { value: THREE.Vector3 }; uSunCol: { value: THREE.Color }; uAmb: { value: THREE.Color }; uGlowP: { value: THREE.Vector4 }; uGlowC: { value: THREE.Color } }

const VERT = /* glsl */ `
attribute vec4 a0; attribute vec4 a1; attribute vec4 a2; attribute vec4 a3; attribute vec4 a4; attribute vec4 a5; attribute vec4 a6; attribute vec2 a7;
uniform float uTime; uniform vec3 uSun;
varying vec2 vUv; varying vec4 vCol; varying vec4 vInfo; varying vec3 vL; varying vec2 vQ; varying float vH; varying vec3 vLt; varying vec3 vW;
void main() {
  float t = uTime - a0.w; float life = a1.w; float age = t / life;
  if (age < 0.0 || age >= 1.0) { gl_Position = vec4(2.0, 2.0, 2.0, 1.0); return; }
  float k = max(a2.z, 0.001); float e = exp(-k * t); float f = (1.0 - e) / k;
  vec3 g = vec3(0.0, -a2.w, 0.0);
  vec3 p = a0.xyz + a1.xyz * f + g / k * (t - f);
  vec3 vel = a1.xyz * e + g * f;
  float s = a6.x;
  if (a5.w > 0.0) {
    vec3 q = vec3(s * 31.0, s * 17.0, s * 7.0);
    p += a5.w * t * vec3(sin(t * 2.1 + q.x) + 0.5 * sin(t * 4.3 + q.y), 0.6 * sin(t * 1.7 + q.y), cos(t * 1.9 + q.z) + 0.5 * sin(t * 3.7 + q.x));
  }
  if (a6.z != 0.0) {
    vec2 c = a6.yw; vec2 d = p.xz - c; float an = a6.z * t; float cs = cos(an), sn = sin(an);
    vec2 rd = vec2(d.x * cs - d.y * sn, d.x * sn + d.y * cs);
    p.xz = c + rd;
    vel.xz = vec2(vel.x * cs - vel.z * sn, vel.x * sn + vel.z * cs) + vec2(-rd.y, rd.x) * a6.z;
  }
  float ease = 1.0 - (1.0 - age) * (1.0 - age);
  float size = mix(a2.x, a2.y, ease);
  vec4 mv = viewMatrix * vec4(p, 1.0);
  vec2 c = position.xy; vec2 off; vec2 rot = vec2(1.0, 0.0);
  if (a5.z > 0.0) {
    vec3 vv = mat3(viewMatrix) * vel; float sp = length(vv.xy);
    vec2 ax = sp > 1e-4 ? vv.xy / sp : vec2(0.0, 1.0);
    off = vec2(-ax.y, ax.x) * c.x * size + ax * c.y * (size + min(sp * a5.z, 24.0));
  } else {
    float r = a5.x + a5.y * t; float cs = cos(r), sn = sin(r);
    off = vec2(c.x * cs - c.y * sn, c.x * sn + c.y * cs) * size;
    rot = vec2(cs, sn);
  }
  mv.xy += off; vW = p;
  vUv = vec2(c.x * 0.5 + 0.5, 0.5 - c.y * 0.5);
  vQ = off / max(size, 1e-3);
  vL = mat3(viewMatrix) * uSun;
  vLt = vec3(vL.x * rot.x + vL.y * rot.y, -vL.x * rot.y + vL.y * rot.x, vL.z);
  // world height of this corner above the floor, for soft ground contact
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vH = (p.y + dot(up.xy, off) - a7.x) / max(size * 0.6, 0.05);
  float spr = a4.w;
  float fade = smoothstep(0.0, 0.06, age) * (1.0 - smoothstep(0.55, 1.0, age));
  fade *= smoothstep(0.2, 1.0 + size * 0.8, -mv.z);
  vCol = vec4(mix(a3.rgb, a4.rgb, smoothstep(0.0, 0.8, age)), a3.w * fade);
  // clip frame: one-shot clips play through, loops start at a random frame
  bool once = spr == 2.0 || spr == 3.0;
  #ifdef ADDITIVE
  once = spr == 3.0;
  #endif
  float fr = once ? age * 62.0 : mod(s * 64.0 + t * a7.y, 63.0);
  vInfo = vec4(spr, fr, age, s);
  gl_Position = projectionMatrix * mv;
  #ifndef ADDITIVE
  // pull depth toward the camera to hide hard intersections with geometry
  vec4 pz = projectionMatrix * vec4(mv.xy, min(mv.z + size * 0.5, -0.2), 1.0); gl_Position.z = pz.z / pz.w * gl_Position.w;
  #endif
}`;

const COMMON = /* glsl */ `
uniform sampler2D uTex; uniform sampler2D uNoise; uniform float uTime;
varying vec2 vUv; varying vec4 vCol; varying vec4 vInfo; varying vec3 vL; varying vec2 vQ; varying float vH; varying vec3 vLt;
vec4 cellAt(float i) { vec2 c = vec2(mod(i, 16.0), floor(i / 16.0)); return texture2D(uTex, (c + clamp(vUv, 0.01, 0.99)) / 16.0); }
vec4 flip() { float i = floor(vInfo.y); float b = floor(vInfo.x + 0.5) * 64.0; return mix(cellAt(b + i), cellAt(b + min(i + 1.0, 63.0)), fract(vInfo.y)); }
`;
const FRAG_ADD = COMMON + /* glsl */ `
uniform float uEmit;
void main() {
  float spr = floor(vInfo.x + 0.5); vec2 q = vUv * 2.0 - 1.0; float r2 = dot(q, q);
  vec3 o;
  if (spr < 3.5) {
    float h = flip().r;
    float age = vInfo.z;
    h = max(h - age * 0.35, 0.0) * 1.25;
    // temperature ramp: dim -> tint, hot -> white
    float m = max(max(vCol.r, vCol.g), max(vCol.b, 1e-3));
    vec3 tint = vCol.rgb / m;
    o = (tint * tint * h * 1.2 + tint * h * h * 1.5 + vec3(1.0, 0.95, 0.9) * pow(h, 5.0) * 1.2) * m * 0.6;
  } else if (spr < 5.5) {
    float g = exp(-r2 * (spr < 4.5 ? 5.0 : 14.0)) * max(1.0 - r2, 0.0);
    o = vCol.rgb * g;
  } else if (spr < 6.5) {
    float g = exp(-q.x * q.x * 10.0) * max(1.0 - q.y * q.y, 0.0);
    o = vCol.rgb * g * (0.6 + 0.4 * (0.5 - q.y * 0.5));
  } else {
    float g = (exp(-abs(q.y) * 30.0) * exp(-abs(q.x) * 3.0) + exp(-r2 * 20.0)) * max(1.0 - r2, 0.0);
    o = vCol.rgb * g;
  }
  gl_FragColor = vec4(o * vCol.a * clamp(vH + 0.3, 0.0, 1.0) * uEmit, 1.0);
}`;
const FRAG_ALPHA = COMMON + /* glsl */ `
uniform vec3 uSunCol; uniform vec3 uAmb; uniform sampler2D uVolA; uniform sampler2D uVolB; uniform vec4 uGlowP; uniform vec3 uGlowC;
varying vec3 vW;
vec2 vc(float i) { return (vec2(mod(i, 8.0), floor(i / 8.0)) + clamp(vUv, 0.01, 0.99)) / 8.0; }
void main() {
  float spr = floor(vInfo.x + 0.5); float age = vInfo.z;
  vec3 c; float a;
  vec3 glow = vec3(0.0);
  if (uGlowP.w > 0.0) { float gd = length(vW - uGlowP.xyz) / uGlowP.w; glow = uGlowC * max(1.0 - gd, 0.0) * max(1.0 - gd, 0.0); }
  if (spr == 0.0 || spr == 3.0) {
    // baked volumetric flipbook with directional light maps
    bool grow = spr == 3.0 && vInfo.w < 0.5;
    float fr = grow ? 36.0 + age * 27.0 : min(fract(vInfo.w * 2.0) * 14.0 + age * 17.0, 31.0);
    float i0 = floor(fr); float i1 = min(i0 + 1.0, grow ? 63.0 : 31.0); float fb = fract(fr);
    vec3 A = mix(texture2D(uVolA, vc(i0)).rgb, texture2D(uVolA, vc(i1)).rgb, fb);
    vec3 B = mix(texture2D(uVolB, vc(i0)).rgb, texture2D(uVolB, vc(i1)).rgb, fb);
    vec3 L = normalize(vLt); vec3 w = L * L;
    float lit = (L.x > 0.0 ? A.r : A.g) * w.x + (L.y > 0.0 ? A.b : B.r) * w.y + (L.z > 0.0 ? B.g : (1.0 - B.b) * 0.9 + 0.08) * w.z;
    float amb = 0.35 + 0.65 * mix(A.b, (A.r + A.g + B.g) / 3.0, 0.5);
    float n = texture2D(uNoise, vUv * 0.5 + vInfo.w * 7.0).r;
    a = B.b * smoothstep(age - 0.55, age - 0.05, n * 0.6 + 0.35 + (spr == 3.0 ? 0.0 : 0.15));
    a = pow(a, 1.6) * (0.65 + 0.7 * n);
    vec3 bounce = mix(vec3(1.08, 0.98, 0.9), vec3(0.92, 1.0, 1.1), clamp(vQ.y * 0.5 + 0.5, 0.0, 1.0));
    lit = pow(lit, 1.5);
    c = vCol.rgb * (uAmb * amb * bounce * 1.2 + uSunCol * lit * 2.0 + glow * (0.4 + B.g));
    a *= clamp(vH, 0.0, 1.0);
  } else if (spr < 3.5) {
    vec4 t = flip();
    float n = texture2D(uNoise, vUv * 0.6 + vInfo.w * 7.0).r;
    a = spr == 2.0 ? t.g : t.g * smoothstep(age * 0.9 - 0.5, age * 0.9 + 0.1, n * 0.7 + t.b * 0.6);
    // spherical impostor normal lit by the sun, modulated by baked self-shadow
    vec3 N = normalize(vec3(vQ * 0.9, 0.75));
    float ndl = dot(N, vL) * 0.5 + 0.5;
    float baked = 0.3 + 1.3 * t.r;
    float back = pow(max(-vL.z, 0.0), 4.0) * (1.0 - t.b) * 0.6; // forward scattering at thin edges
    vec3 light = uAmb * (0.75 + 0.35 * vQ.y) * (1.0 - t.b * 0.25) + uSunCol * (ndl * ndl * baked + back);
    c = vCol.rgb * (light + glow);
    a *= clamp(vH, 0.0, 1.0);
  } else {
    vec2 q = vUv * 2.0 - 1.0;
    float n = texture2D(uNoise, vUv * 0.35 + vInfo.w * 3.0).g;
    float d = length(q) + (n - 0.4) * 0.9;
    a = spr < 6.5 ? 1.0 - smoothstep(0.55, 0.7, d) : exp(-dot(q, q) * 4.0) * 0.8;
    c = vCol.rgb * (uAmb + uSunCol * (0.5 + 0.5 * vQ.y));
  }
  a *= vCol.a;
  if (a < 0.003) discard;
  gl_FragColor = vec4(c, a);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

const SIZES = [4, 4, 4, 4, 4, 4, 4, 2];
export class Particles {
  mesh: THREE.Mesh;
  private bufs: Float32Array[] = [];
  private attrs: THREE.InstancedBufferAttribute[] = [];
  private head = 0; private lo = Infinity; private hi = -1; private wrapped = false; private lastDeath = 0;
  mat: THREE.ShaderMaterial;
  /** Default floor for soft fading. */
  floor = -1e5;

  constructor(public cap: number, private additive: boolean, shared: Shared) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    SIZES.forEach((n, i) => {
      const b = new Float32Array(cap * n);
      if (i === 0) for (let j = 0; j < cap; j++) b[j * 4 + 3] = -1e6;
      if (i === 1) for (let j = 0; j < cap; j++) b[j * 4 + 3] = 1;
      const a = new THREE.InstancedBufferAttribute(b, n).setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('a' + i, a); this.bufs.push(b); this.attrs.push(a);
    });
    g.instanceCount = cap;
    const T = textures();
    this.mat = new THREE.ShaderMaterial({
      vertexShader: VERT, fragmentShader: additive ? FRAG_ADD : FRAG_ALPHA, defines: additive ? { ADDITIVE: 1 } : {},
      uniforms: { ...shared, uEmit, uTex: { value: additive ? T.fire : T.smoke }, uNoise: { value: T.noise }, uVolA: { value: T.volA }, uVolB: { value: T.volB } },
      transparent: true, depthWrite: false, blending: additive ? THREE.AdditiveBlending : THREE.NormalBlending, side: THREE.DoubleSide,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 20 : 10; this.mesh.visible = false;
  }

  emit(now: number, o: P, orbit?: { x: number; z: number; w: number }) {
    const i = this.head; this.head = (i + 1) % this.cap;
    if (this.head === 0) this.wrapped = true;
    if (i < this.lo) this.lo = i; if (i > this.hi) this.hi = i;
    const j = i * 4; const [b0, b1, b2, b3, b4, b5, b6, b7] = this.bufs;
    const life = o.life ?? 1, birth = now + (o.delay ?? 0), size = o.size ?? 0.5;
    const c0 = col(o.color ?? 0xffffff), c1 = o.color1 !== undefined ? col(o.color1) : c0;
    const h0 = o.hdr ?? 1, h1 = o.hdr1 ?? (this.additive ? h0 * 0.5 : h0);
    const table: Record<string, number> = this.additive ? ADD_SPR : SMOKE_SPR;
    const spr = table[o.spr ?? ''] ?? (this.additive ? 4 : 0);
    b0[j] = o.x; b0[j + 1] = o.y; b0[j + 2] = o.z; b0[j + 3] = birth;
    b1[j] = o.vx ?? 0; b1[j + 1] = o.vy ?? 0; b1[j + 2] = o.vz ?? 0; b1[j + 3] = life;
    b2[j] = size; b2[j + 1] = o.size1 ?? size; b2[j + 2] = o.drag ?? 0.01; b2[j + 3] = o.grav ?? 0;
    b3[j] = c0.r * h0; b3[j + 1] = c0.g * h0; b3[j + 2] = c0.b * h0; b3[j + 3] = o.alpha ?? 1;
    b4[j] = c1.r * h1; b4[j + 1] = c1.g * h1; b4[j + 2] = c1.b * h1; b4[j + 3] = spr;
    const upright = this.additive ? spr === 2 || spr === 3 : spr === 2;
    b5[j] = o.rot ?? (upright ? rnd(-0.25, 0.25) : rnd(0, 6.283)); b5[j + 1] = upright ? 0 : o.spin ?? 0; b5[j + 2] = o.stretch ?? 0; b5[j + 3] = o.turb ?? 0;
    b6[j] = Math.random(); b6[j + 1] = orbit?.x ?? 0; b6[j + 2] = orbit?.w ?? 0; b6[j + 3] = orbit?.z ?? 0;
    b7[i * 2] = o.floor ?? this.floor; b7[i * 2 + 1] = this.additive ? rnd(24, 40) : rnd(10, 20);
    if (birth + life > this.lastDeath) this.lastDeath = birth + life;
    this.mesh.visible = true;
  }
  flush(now: number) {
    if (this.hi >= 0) {
      this.attrs.forEach((a, k) => {
        const n = SIZES[k];
        if (this.wrapped || a.updateRanges.length > 8) { a.clearUpdateRanges(); a.addUpdateRange(0, this.cap * n); }
        else a.addUpdateRange(this.lo * n, (this.hi - this.lo + 1) * n);
        a.needsUpdate = true;
      });
      this.lo = Infinity; this.hi = -1; this.wrapped = false;
    }
    this.mesh.visible = now < this.lastDeath;
  }
  clear() { for (let j = 0; j < this.cap; j++) this.bufs[0][j * 4 + 3] = -1e6; this.wrapped = true; this.hi = 0; this.lastDeath = 0; }
  dispose() { this.mesh.geometry.dispose(); this.mat.dispose(); this.mesh.removeFromParent(); }
}
