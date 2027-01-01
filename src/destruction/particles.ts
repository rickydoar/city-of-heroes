import * as THREE from 'three';
import type { Shared } from './materials';
import { calmAlpha, calmKeep, calmLife, calmSize, type Calm } from '@/core/calm';
import { R, rr } from './config';

export interface Env {
  sunDir: { value: THREE.Vector3 };
  sun: { value: THREE.Color };
  sky: { value: THREE.Color };
  ground: { value: THREE.Color };
  fog: { value: THREE.Color };
  fogDensity: { value: number };
  depth: { value: THREE.Texture | null };
  /** x,y: 1/size; z: near; w: far */
  screen: { value: THREE.Vector4 };
  hasDepth: { value: number };
  wind: THREE.Vector3;
}

function quadGeo(n: number, attrs: Record<string, number>) {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const a: Record<string, THREE.InstancedBufferAttribute> = {};
  for (const k in attrs) { a[k] = new THREE.InstancedBufferAttribute(new Float32Array(n * attrs[k]), attrs[k]).setUsage(THREE.DynamicDrawUsage); g.setAttribute(k, a[k]); }
  g.instanceCount = 0;
  return { g, a };
}
function upload(a: Record<string, THREE.InstancedBufferAttribute>, n: number) {
  for (const k in a) { const b = a[k]; b.clearUpdateRanges(); b.addUpdateRange(0, n * b.itemSize); b.needsUpdate = true; }
}

const SOFT = /* glsl */ `
uniform sampler2D tDepth; uniform vec4 uScreen; uniform float uHasDepth;
float linZ(float d){ float z=d*2.-1.; return 2.*uScreen.z*uScreen.w/(uScreen.w+uScreen.z-z*(uScreen.w-uScreen.z)); }
float softFade(float vz, float range){
  if(uHasDepth<.5) return 1.;
  float d=texture(tDepth, gl_FragCoord.xy*uScreen.xy).r;
  return clamp((linZ(d)-vz)/range,0.,1.);
}`;

// ---------------------------------------------------------------- smoke and dust

const S = 32;
const PX = 0, PY = 1, PZ = 2, VX = 3, VY = 4, VZ = 5, AGE = 6, LIFE = 7, S0 = 8, S1 = 9, ROT = 10, SPIN = 11, CR = 12, CG = 13, CB = 14, ALPHA = 15,
  DRAG = 16, RISE = 17, F0 = 18, F1 = 19, FMAX = 20, FLOOR = 21, SHADE = 22, HEAT = 23, WIND = 24, SEED = 25, FADEIN = 26, ASPECT = 27, CLOUD = 28, PROBE = 29, FLOW = 30, THIN = 31;

export interface Puff {
  x: number; y: number; z: number; vx?: number; vy?: number; vz?: number;
  s0: number; s1: number; life: number; color: THREE.Color; alpha?: number;
  drag?: number; rise?: number; soft?: boolean; mass?: boolean; floor?: number; shade?: number; heat?: number; wind?: number;
  delay?: number; fadeIn?: number; spin?: number; aspect?: number;
  /** Member of a large cloud: lit as part of the whole and steered around buildings. */
  cloud?: number;
}

/** A body of dust whose puffs share one lighting gradient. */
export interface Cloud { x: number; y: number; z: number; r: number; h: number; id: number }

export class Smoke {
  mesh: THREE.Mesh;
  private st: Float32Array;
  private n = 0;
  private order: Uint16Array;
  private key: Float32Array;
  private a: Record<string, THREE.InstancedBufferAttribute>;
  private g: THREE.InstancedBufferGeometry;
  mat: THREE.ShaderMaterial;
  glowPos = Array.from({ length: 4 }, () => new THREE.Vector4(0, -1e4, 0, 1));
  glowCol = Array.from({ length: 4 }, () => new THREE.Vector3());
  clouds: Cloud[] = [];
  private cloudN = 0;
  /** Height of the obstacle top at x,z, or -Infinity. */
  obstacle: (x: number, z: number) => number = () => -Infinity;
  calm: Calm | null = null;

  constructor(private cap: number, sh: Shared, private env: Env) {
    this.st = new Float32Array(cap * S);
    this.order = new Uint16Array(cap); this.key = new Float32Array(cap);
    const { g, a } = quadGeo(cap, { iP: 4, iC: 4, iM: 4, iG: 4, iS: 4 });
    this.g = g; this.a = a;
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tPos: { value: sh.assets.smokePos }, tNeg: { value: sh.assets.smokeNeg }, tNoise: { value: sh.assets.noise },
        uSunDir: env.sunDir, uSun: env.sun, uSky: env.sky, uGround: env.ground, uFog: env.fog, uFogD: env.fogDensity,
        tDepth: env.depth, uScreen: env.screen, uHasDepth: env.hasDepth, uEmit: sh.emit, uTime: sh.time,
      },
      transparent: true, depthWrite: false,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: /* glsl */ `
attribute vec4 iP, iC, iM, iG, iS;
uniform vec3 uSunDir;
varying vec2 vUv; varying vec4 vC; varying vec4 vM; varying vec4 vG; varying vec4 vS; varying vec3 vL; varying vec3 vUp; varying vec3 vW; varying vec3 vWP;
void main(){
  vUv = position.xy; vC = iC; vM = iM; vG = iG; vS = iS;
  float c = cos(iM.x), s = sin(iM.x);
  mat2 Rm = mat2(c, s, -s, c);
  vec4 mv = viewMatrix * vec4(iP.xyz, 1.);
  vec2 o = Rm * (position.xy * vec2(iS.y, 1.) * iP.w);
  mv.xy += o;
  vec3 L = (viewMatrix * vec4(uSunDir, 0.)).xyz;
  vec3 U = (viewMatrix * vec4(0., 1., 0., 0.)).xyz;
  float fl = iG.w < 0. ? -1. : 1.;
  vL = vec3(L.xy * Rm, L.z); vL.x *= fl;
  vUp = vec3(U.xy * Rm, U.z); vUp.x *= fl;
  vWP = iP.xyz + (inverse(viewMatrix) * vec4(o, 0., 0.)).xyz;
  vW = vec3(vWP.y, -mv.z, iP.w);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D tPos, tNeg, tNoise;
uniform vec3 uSun, uSky, uGround, uFog; uniform float uFogD, uEmit, uTime;
varying vec2 vUv; varying vec4 vC; varying vec4 vM; varying vec4 vG; varying vec4 vS; varying vec3 vL; varying vec3 vUp; varying vec3 vW; varying vec3 vWP;
${SOFT}
vec2 cell(float f, vec2 q){ return (vec2(mod(f, 8.), floor(f / 8.)) + q) / 8.; }
float six(vec3 L, vec3 P, vec3 N){ vec3 w = L*L; return dot(w, vec3(L.x>0.?P.r:N.r, L.y>0.?P.g:N.g, L.z>0.?N.b:P.b)); }
void main(){
  vec2 q = clamp(vec2(vUv.x * (vG.w < 0. ? -1. : 1.), -vUv.y) * .5 + .5, .01, .99);
  float f0 = floor(vM.y), f1 = min(f0 + 1., vS.w), ft = vM.y - f0;
  vec2 a = cell(f0, q), b = cell(f1, q);
  vec4 P = mix(texture(tPos, a), texture(tPos, b), ft);
  if (P.a < .004) discard;
  vec3 N = mix(texture(tNeg, a).rgb, texture(tNeg, b).rgb, ft);
  float seed = abs(vG.w);
  float nz = texture(tNoise, q * .9 + seed * 7.3 + vec2(0., uTime * .01)).r;
  float er = vM.z;
  float al = clamp((P.a - er * (.35 + nz * .9)) / max(1. - er * .6, .2), 0., 1.);
  float inCloud = vS.z;
  // Cloud members get feathered rims so neighbours melt together.
  al = mix(al, smoothstep(.0, .9, al) * smoothstep(1.05, .5, length(vUv)), inCloud * .7);
  al *= vC.a;
  al *= softFade(vW.y, max(vW.z * mix(.6, .9, inCloud), .4));
  al *= smoothstep(0., max(vW.z * .3, .3), vW.x - vM.w);
  al *= smoothstep(.5, 2. + vW.z * .5, vW.y);
  if (al < .003) discard;
  vec3 L = normalize(vL), U = normalize(vUp);
  float lit = six(L, P.rgb, N);
  float amb = six(U, P.rgb, N), low = six(-U, P.rgb, N);
  float l2 = lit * lit * 1.6 + lit * .35;
  // Inside a cloud, flatten each puff's own shading and let the shared gradient dominate.
  float macro = texture(tNoise, vWP.xz * .012 + vWP.y * .017 + uTime * .004).r;
  float crown = smoothstep(0., 45., vW.x - vM.w);
  l2 = mix(l2, (.18 + lit * lit * 1.1 + lit * .4) * (.75 + .5 * macro) * mix(.7, 1.15, crown), inCloud);
  amb = mix(amb, (.2 + amb * .75) * mix(.7, 1.1, crown), inCloud);
  vec3 col = vC.rgb * (uSun * l2 * vS.x + uSky * (amb * 1.2 + .25) + uGround * (low * .6 + .1));
  col += vC.rgb * uSun * vS.x * pow(max(-L.z, 0.), 4.) * (1. - P.a) * .8;
  col += vG.rgb * (low * .9 + N.b * .5 + .15) * uEmit;
  col = mix(col, uFog, 1. - exp(-vW.y * uFogD));
  gl_FragColor = vec4(col * al, al);
}`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 20; this.mesh.name = 'destruction-smoke';
  }

  get count() { return this.n; }
  get load() { return this.n / this.cap; }

  cloud(x: number, y: number, z: number, r: number, h: number): Cloud {
    const near = this.clouds.find((c) => Math.hypot(c.x - x, c.z - z) < Math.max(c.r, r) && Math.abs(c.y - y) < 20);
    if (near) { near.r = Math.max(near.r, r); near.h = Math.max(near.h, h); return near; }
    const c = { x, y, z, r, h, id: ++this.cloudN };
    this.clouds.push(c);
    if (this.clouds.length > 8) this.clouds.shift();
    return c;
  }

  add(p: Puff) {
    const thin = this.calm?.active ? this.calm.at('dust', p.x, p.z) : 1;
    if (thin < 1 && !this.calm!.puff(thin)) return;
    let i = this.n;
    if (i >= this.cap) {
      // Recycle the oldest of a few candidates.
      let best = -1;
      for (let k = 0; k < 6; k++) { const j = (R() * this.cap) | 0, u = this.st[j * S + AGE] / this.st[j * S + LIFE]; if (u > best) { best = u; i = j; } }
      if (best < 0.3) return;
    } else this.n++;
    const s = this.st, o = i * S;
    s[o + PX] = p.x; s[o + PY] = p.y; s[o + PZ] = p.z;
    s[o + VX] = p.vx ?? 0; s[o + VY] = p.vy ?? 0; s[o + VZ] = p.vz ?? 0;
    s[o + AGE] = -(p.delay ?? 0); s[o + LIFE] = p.life; s[o + S0] = p.s0; s[o + S1] = p.s1;
    const flat = (p.aspect ?? 1) !== 1;
    s[o + ROT] = flat ? rr(-0.15, 0.15) : rr(0, 6.283); s[o + SPIN] = flat ? 0 : p.spin ?? rr(-0.25, 0.25);
    s[o + CR] = p.color.r; s[o + CG] = p.color.g; s[o + CB] = p.color.b; s[o + ALPHA] = p.alpha ?? 0.8;
    s[o + DRAG] = p.drag ?? 1.5; s[o + RISE] = p.rise ?? 0.3;
    if (p.mass) { const v = 48 + ((R() * 4) | 0) * 4; s[o + F0] = v + rr(0, 1); s[o + F1] = v + 2.99; s[o + FMAX] = v + 3; }
    else if (p.soft) { s[o + F0] = 32 + rr(0, 4); s[o + F1] = 47; s[o + FMAX] = 47; }
    else { s[o + F0] = rr(3, 10); s[o + F1] = rr(24, 30); s[o + FMAX] = 31; }
    s[o + FLOOR] = p.floor ?? -1e4; s[o + SHADE] = p.shade ?? 1; s[o + HEAT] = p.heat ?? 0; s[o + WIND] = p.wind ?? 1;
    s[o + SEED] = (R() < 0.5 ? -1 : 1) * rr(0.01, 1); s[o + FADEIN] = p.fadeIn ?? 0.08;
    s[o + ASPECT] = p.aspect ?? 1; s[o + CLOUD] = p.cloud ?? 0; s[o + PROBE] = rr(0, 0.3); s[o + FLOW] = R() < 0.5 ? 1 : -1;
    s[o + THIN] = thin;
    if (thin < 1) { s[o + LIFE] *= calmLife(thin); s[o + S0] *= calmSize(thin); s[o + S1] *= calmSize(thin); }
  }

  clear() { this.n = 0; this.g.instanceCount = 0; this.clouds.length = 0; }

  update(dt: number, cam: THREE.Camera) {
    const s = this.st, w = this.env.wind, sun = this.env.sunDir.value;
    const e = cam.matrixWorldInverse.elements;
    let n = 0;
    for (let i = 0; i < this.n; i++) {
      const o = i * S;
      s[o + AGE] += dt;
      if (s[o + AGE] >= s[o + LIFE]) {
        this.n--;
        if (i < this.n) s.copyWithin(o, this.n * S, this.n * S + S);
        i--; continue;
      }
      if (s[o + AGE] < 0) continue;
      const u = s[o + AGE] / s[o + LIFE];
      const k = Math.exp(-s[o + DRAG] * dt), wk = (1 - k) * s[o + WIND];
      s[o + VX] = s[o + VX] * k + w.x * wk;
      s[o + VZ] = s[o + VZ] * k + w.z * wk;
      s[o + VY] = s[o + VY] * k + s[o + RISE] * (1 - k) * (1 - u * 0.5);
      if (s[o + CLOUD] > 0 && (s[o + PROBE] -= dt) <= 0) {
        s[o + PROBE] = 0.25;
        const vx = s[o + VX], vz = s[o + VZ], sp = Math.hypot(vx, vz);
        if (sp > 1) {
          const look = Math.min(14, 3 + sp * 0.6), dx = vx / sp, dz = vz / sp;
          const x = s[o + PX], y = s[o + PY], z = s[o + PZ];
          if (this.obstacle(x + dx * look, z + dz * look) > y) {
            // Turn down whichever side is open, keeping most of the speed: dust channels along streets.
            let side = s[o + FLOW];
            const l = this.obstacle(x - dz * look, z + dx * look) > y, r = this.obstacle(x + dz * look, z - dx * look) > y;
            if (l && !r) side = -1; else if (r && !l) side = 1;
            if (l && r) { s[o + VX] *= 0.5; s[o + VZ] *= 0.5; s[o + VY] += sp * 0.4; }
            else {
              s[o + FLOW] = side;
              const nx = dx * 0.25 - dz * side, nz = dz * 0.25 + dx * side, nl = Math.hypot(nx, nz);
              s[o + VX] = (nx / nl) * sp * 0.95; s[o + VZ] = (nz / nl) * sp * 0.95;
              s[o + DRAG] = Math.max(0.3, s[o + DRAG] * 0.92);
            }
          }
        }
      }
      s[o + PX] += s[o + VX] * dt; s[o + PY] += s[o + VY] * dt; s[o + PZ] += s[o + VZ] * dt;
      s[o + ROT] += s[o + SPIN] * dt * (1.5 - u);
      const minY = s[o + FLOOR] + s[o + S0] * 0.3;
      if (s[o + PY] < minY) { s[o + PY] = minY; if (s[o + VY] < 0) s[o + VY] = 0; }
      if (this.calm?.active) {
        // Puffs already in the air, or drifting in, thin out quickly and stay thin.
        const want = this.calm.at('dust', s[o], s[o + 2]);
        if (want < s[o + THIN]) { s[o + THIN] = Math.max(want, s[o + THIN] - dt * 3); s[o + AGE] += dt; }
      }
      this.key[i] = e[2] * s[o] + e[6] * s[o + 1] + e[10] * s[o + 2] + e[14];
      this.order[n++] = i;
    }
    const ord = this.order.subarray(0, n), key = this.key;
    ord.sort((a, b) => key[a] - key[b]);
    const P = this.a.iP.array as Float32Array, C = this.a.iC.array as Float32Array, M = this.a.iM.array as Float32Array, G = this.a.iG.array as Float32Array, Sh = this.a.iS.array as Float32Array;
    for (let j = 0; j < n; j++) {
      const o = ord[j] * S, q = j * 4, age = s[o + AGE], u = age / s[o + LIFE];
      const grow = 1 - (1 - u) * (1 - u) * (1 - u * 0.5);
      P[q] = s[o]; P[q + 1] = s[o + 1]; P[q + 2] = s[o + 2]; P[q + 3] = s[o + S0] + (s[o + S1] - s[o + S0]) * grow;
      C[q] = s[o + CR]; C[q + 1] = s[o + CG]; C[q + 2] = s[o + CB];
      const fin = Math.min(1, age / Math.max(0.01, s[o + FADEIN] * s[o + LIFE]));
      C[q + 3] = s[o + ALPHA] * fin * Math.min(1, (1 - u) * 2.2) * (s[o + THIN] < 1 ? calmAlpha(s[o + THIN]) : 1);
      M[q] = s[o + ROT]; M[q + 1] = s[o + F0] + (s[o + F1] - s[o + F0]) * u;
      M[q + 2] = Math.max(0, u - 0.4) * 0.8; M[q + 3] = s[o + FLOOR];
      let gr = 0, gg = 0, gb = 0;
      const h = s[o + HEAT] * Math.max(0, 1 - u * 4);
      if (h > 0) { gr = h; gg = 0.35 * h; gb = 0.08 * h; }
      for (let l = 0; l < 4; l++) {
        const L = this.glowPos[l];
        if (L.y < -9e3) continue;
        const d = Math.hypot(L.x - s[o], L.y - s[o + 1], L.z - s[o + 2]);
        if (d < L.w) { const f = (1 - d / L.w) ** 2, c = this.glowCol[l]; gr += c.x * f; gg += c.y * f; gb += c.z * f; }
      }
      G[q] = gr; G[q + 1] = gg; G[q + 2] = gb; G[q + 3] = s[o + SEED];
      let shade = s[o + SHADE], inCloud = 0;
      const cid = s[o + CLOUD];
      if (cid > 0) {
        inCloud = 1;
        for (const c of this.clouds) if (c.id === cid) {
          // One light gradient across the whole body: bright on the sunward crown, dim in the lee and core.
          const rx = (s[o] - c.x) / c.r, ry = (s[o + 1] - c.y) / c.h, rz = (s[o + 2] - c.z) / c.r;
          const facing = rx * sun.x + rz * sun.z;
          const t = Math.min(1, Math.max(0, 0.45 + facing * 0.55 + (ry - 0.3) * 0.7));
          shade *= 0.25 + 1.0 * t;
          const amb = 0.72 + 0.36 * Math.min(1, Math.max(0, ry));
          C[q] *= amb; C[q + 1] *= amb; C[q + 2] *= amb;
          break;
        }
      }
      Sh[q] = shade; Sh[q + 1] = s[o + ASPECT]; Sh[q + 2] = inCloud; Sh[q + 3] = s[o + FMAX];
    }
    this.g.instanceCount = n;
    this.mesh.visible = n > 0;
    if (n) upload(this.a, n);
  }
  dispose() { this.g.dispose(); this.mat.dispose(); }
}

// ---------------------------------------------------------------- fire, fireballs, explosions

export const FLAME = 0, TONGUE = 1, BALL = 2, BLAST = 3, LICK = 4;
interface Fl { x: number; y: number; z: number; vx: number; vy: number; vz: number; age: number; life: number; w: number; h: number; grow: number; kind: number; phase: number; gain: number; a: number; rot: number; bx: number; bz: number; rate: number }

export class Flames {
  mesh: THREE.Mesh;
  private list: Fl[] = [];
  calm: Calm | null = null;
  private a: Record<string, THREE.InstancedBufferAttribute>;
  private g: THREE.InstancedBufferGeometry;
  mat: THREE.ShaderMaterial;
  constructor(private cap: number, sh: Shared, env: Env) {
    const { g, a } = quadGeo(cap, { iP: 4, iC: 4, iM: 4, iB: 4 });
    // Subdivided so tongues can curl out of an opening.
    const pos: number[] = [], idx: number[] = [];
    for (let i = 0; i <= 6; i++) { pos.push(-1, -1 + i / 3, 0, 1, -1 + i / 3, 0); if (i < 6) idx.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2); }
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
    this.g = g; this.a = a;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { tFire: { value: sh.assets.fire }, tBlast: { value: sh.assets.explosion }, tDepth: env.depth, uScreen: env.screen, uHasDepth: env.hasDepth, uEmit: sh.emit, uSky: env.sky, uSun: env.sun },
      transparent: true, depthWrite: false, side: THREE.DoubleSide,
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: /* glsl */ `
attribute vec4 iP, iC, iM, iB;
varying vec2 vUv; varying vec4 vC; varying vec4 vM; varying vec2 vZ;
void main(){
  vUv = position.xy * .5 + .5; vC = iC; vM = iM;
  if (iB.z < 0.) vUv.x = 1. - vUv.x;
  vec4 mv = viewMatrix * vec4(iP.xyz, 1.);
  if (iM.x < 1.5) {
    vec3 right = normalize(vec3(viewMatrix[0][0], 0., viewMatrix[2][0]));
    float t = position.y * .5 + .5;
    // Lean out through the opening, then straighten up the wall.
    float bl = length(iB.xy);
    if (bl > .01) { vec3 along = vec3(-iB.y, 0., iB.x) / bl; if (dot(along, right) < 0.) along = -along; right = normalize(mix(right, along, .6)); }
    float out_ = 1. - (1. - t) * (1. - t) * (1. - t);
    vec3 wp = iP.xyz + right * position.x * iP.w + vec3(iB.x * out_, t * iM.z, iB.y * out_);
    mv = viewMatrix * vec4(wp, 1.);
  } else {
    float c = cos(iM.w), s = sin(iM.w);
    mv.xy += mat2(c, s, -s, c) * position.xy * iP.w;
  }
  vZ = vec2(-mv.z, iP.w);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: /* glsl */ `
uniform sampler2D tFire, tBlast; uniform float uEmit; uniform vec3 uSky, uSun;
varying vec2 vUv; varying vec4 vC; varying vec4 vM; varying vec2 vZ;
${SOFT}
float fireAt(float k, float f, vec2 q){
  if (k < 1.5) { f = mod(f, 64.); return texture(tFire, vec2((mod(f,16.)+q.x)*128., k*768.+(floor(f/16.)+q.y)*192.)/2048.).r; }
  f = mod(f, 32.);
  return texture(tFire, vec2((mod(f,16.)+q.x)*128., (k < 3. ? 1536. : 1792.)+(floor(f/16.)+q.y)*128.)/2048.).r;
}
vec4 blastAt(float f, vec2 q){ f = min(f, 24.); return texture(tBlast, (vec2(mod(f,5.), floor(f/5.)) + q)/5.); }
// Blackbody-like ramp that keeps mid tones orange.
vec3 ramp(float h){
  vec3 c = mix(vec3(.4,.025,.0), vec3(1.,.16,.01), smoothstep(.0,.4,h));
  c = mix(c, vec3(1.,.36,.04), smoothstep(.35,.75,h));
  return mix(c, vec3(1.,.62,.2), smoothstep(.75,1.05,h));
}
void main(){
  vec2 q = clamp(vec2(vUv.x, 1.-vUv.y), .02, .98);
  if (vM.x < 1.5) q = vec2(.5 + (q.x - .5) * .72, .1 + q.y * .84);
  float f0 = floor(vM.y), ft = vM.y - f0;
  float fade = softFade(vZ.x, max(vZ.y * .4, .25)) * vC.a;
  if (vM.x > 2.5 && vM.x < 3.5) {
    vec4 c = mix(blastAt(f0, q), blastAt(f0+1., q), ft);
    float hot = clamp((c.r - c.b) * 2.5, 0., 1.) * smoothstep(.05, .5, c.r);
    vec3 smoke = c.rgb * (uSky * 1.5 + uSun * .25);
    vec3 col = mix(smoke, c.rgb * vC.r * uEmit, hot);
    float a = c.a * fade;
    gl_FragColor = vec4(col * a, a * (1. - hot * .5));
    return;
  }
  float h = mix(fireAt(vM.x, f0, q), fireAt(vM.x, f0+1., q), ft);
  float edge = smoothstep(0., .18, vUv.y) * smoothstep(0., .12, vUv.x) * smoothstep(1., .88, vUv.x) * smoothstep(1., .85, vUv.y);
  // Lift the faint upper wisps of the simulated flames so the whole tongue reads.
  if (vM.x < 1.5) h = pow(h, .62) * mix(.85, 1.25, smoothstep(.2, .8, vUv.y));
  h *= vC.g;
  float a = smoothstep(.12, .6, h) * edge * fade;
  vec3 col = ramp(h) * (.7 + 1.3 * h * h) * vC.r * uEmit;
  gl_FragColor = vec4(col * a, a * .7);
}`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 21; this.mesh.name = 'destruction-fire';
  }
  get load() { return this.list.length / this.cap; }
  add(kind: number, x: number, y: number, z: number, w: number, h: number, life: number, gain: number, o: { vx?: number; vy?: number; vz?: number; grow?: number; a?: number; delay?: number; bx?: number; bz?: number; heat?: number } = {}) {
    const thin = this.calm?.active ? this.calm.at('fire', x, z) : 1;
    if (thin < 1) {
      if (kind !== BLAST && !calmKeep(thin)) return;
      if (thin <= 0.01) return;
      w *= calmSize(thin); h *= calmSize(thin); o = { ...o, a: (o.a ?? 1) * calmAlpha(thin) };
    }
    if (this.list.length >= this.cap) { if (kind === BLAST) this.list.shift(); else return; }
    this.list.push({ x, y, z, vx: o.vx ?? 0, vy: o.vy ?? 0, vz: o.vz ?? 0, age: -(o.delay ?? 0), life, w, h, grow: o.grow ?? 0, kind, phase: R() * 64, gain, a: o.a ?? 1,
      rot: kind === BLAST ? rr(-0.4, 0.4) : rr(0, 6.28), bx: o.bx ?? 0, bz: o.bz ?? 0, rate: (o.heat ?? 1) * (R() < 0.5 ? -1 : 1) });
  }
  clear() { this.list.length = 0; }
  update(dt: number) {
    const P = this.a.iP.array as Float32Array, C = this.a.iC.array as Float32Array, M = this.a.iM.array as Float32Array, B = this.a.iB.array as Float32Array;
    let n = 0, k = 0;
    for (const f of this.list) {
      f.age += dt;
      if (f.age >= f.life) continue;
      this.list[k++] = f;
      if (f.age < 0) continue;
      const u = f.age / f.life, dr = Math.exp(-2 * dt);
      f.vx *= dr; f.vy *= dr; f.vz *= dr;
      f.x += f.vx * dt; f.y += f.vy * dt; f.z += f.vz * dt;
      const q = n++ * 4, sc = 1 + f.grow * Math.sqrt(u);
      P[q] = f.x; P[q + 1] = f.y; P[q + 2] = f.z; P[q + 3] = f.w * sc;
      C[q] = f.gain; C[q + 1] = Math.abs(f.rate) * (f.kind === BALL ? 1.1 - u * 0.6 : 1); C[q + 2] = 0;
      C[q + 3] = f.a * (f.kind === BLAST ? Math.min(1, (1 - u) * 3) : Math.min(1, u * 5, (1 - u) * 2.5));
      M[q] = f.kind;
      M[q + 1] = f.kind === BLAST ? Math.pow(u, 0.8) * 24 : (f.phase + f.age * 24) % 64;
      M[q + 2] = f.h * sc * (f.kind < 2 ? 0.7 + 0.3 * Math.min(1, u * 3) : 1); M[q + 3] = f.rot;
      B[q] = f.bx; B[q + 1] = f.bz; B[q + 2] = f.rate; B[q + 3] = 0;
    }
    this.list.length = k;
    this.g.instanceCount = n; this.mesh.visible = n > 0;
    if (n) upload(this.a, n);
  }
  dispose() { this.g.dispose(); this.mat.dispose(); }
}

// ---------------------------------------------------------------- sparks and embers

export class Sparks {
  mesh: THREE.Mesh;
  private st: Float32Array; private n = 0;
  private a: Record<string, THREE.InstancedBufferAttribute>;
  private g: THREE.InstancedBufferGeometry;
  mat: THREE.ShaderMaterial;
  private static K = 14;
  constructor(private cap: number, sh: Shared) {
    this.st = new Float32Array(cap * Sparks.K);
    const { g, a } = quadGeo(cap, { iP: 4, iV: 4, iC: 4 });
    this.g = g; this.a = a;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { uEmit: sh.emit }, transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: /* glsl */ `
attribute vec4 iP, iV, iC; varying vec2 vUv; varying vec3 vC;
void main(){
  vUv = position.xy; vC = iC.rgb * iC.a;
  vec4 mv = viewMatrix * vec4(iP.xyz, 1.);
  vec3 v = (viewMatrix * vec4(iV.xyz, 0.)).xyz;
  float sp = length(v.xy);
  vec2 d = sp > 1e-3 ? v.xy / sp : vec2(0., 1.);
  float w = max(iP.w, -mv.z * .0012);
  vC *= min(1., iP.w / w * 1.5);
  float len = w + sp * iV.w;
  mv.xy += d * (position.y * len - len * .6) + vec2(-d.y, d.x) * position.x * w;
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: /* glsl */ `
uniform float uEmit; varying vec2 vUv; varying vec3 vC;
void main(){ float a = (1.-abs(vUv.x)) * (1.-vUv.y*vUv.y); gl_FragColor = vec4(vC * a * uEmit, 1.); }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 22; this.mesh.name = 'destruction-sparks';
  }
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, c: THREE.Color, size: number, life: number, grav = 9.8, floor = -1e4) {
    const K = Sparks.K;
    const i = this.n < this.cap ? this.n++ : (R() * this.cap) | 0;
    this.st.set([x, y, z, vx, vy, vz, 0, life, c.r, c.g, c.b, size, grav, floor], i * K);
  }
  clear() { this.n = 0; }
  update(dt: number, t: number) {
    const K = Sparks.K, s = this.st;
    const P = this.a.iP.array as Float32Array, V = this.a.iV.array as Float32Array, C = this.a.iC.array as Float32Array;
    for (let i = 0; i < this.n; i++) {
      const o = i * K;
      s[o + 6] += dt;
      if (s[o + 6] >= s[o + 7]) { this.n--; if (i < this.n) s.copyWithin(o, this.n * K, this.n * K + K); i--; continue; }
      const ember = s[o + 12] < 2;
      const dr = Math.exp(-(ember ? 1.2 : 0.8) * dt);
      s[o + 3] *= dr; s[o + 4] = s[o + 4] * dr - s[o + 12] * dt; s[o + 5] *= dr;
      if (ember) { s[o + 3] += Math.sin(t * 3 + i) * 2 * dt; s[o + 5] += Math.cos(t * 2.3 + i * 1.7) * 2 * dt; }
      s[o] += s[o + 3] * dt; s[o + 1] += s[o + 4] * dt; s[o + 2] += s[o + 5] * dt;
      if (s[o + 1] < s[o + 13]) { s[o + 1] = s[o + 13]; s[o + 4] *= -0.35; s[o + 3] *= 0.6; s[o + 5] *= 0.6; }
      const u = s[o + 6] / s[o + 7], q = i * 4;
      P[q] = s[o]; P[q + 1] = s[o + 1]; P[q + 2] = s[o + 2]; P[q + 3] = s[o + 11];
      V[q] = s[o + 3]; V[q + 1] = s[o + 4]; V[q + 2] = s[o + 5]; V[q + 3] = ember ? 0.01 : 0.025;
      const cool = 1 - u;
      C[q] = s[o + 8]; C[q + 1] = s[o + 9] * (0.5 + 0.5 * cool); C[q + 2] = s[o + 10] * cool;
      C[q + 3] = Math.min(1, cool * 2) * (ember ? 0.6 + 0.4 * Math.sin(t * 20 + i * 3) : 1);
    }
    this.g.instanceCount = this.n; this.mesh.visible = this.n > 0;
    if (this.n) upload(this.a, this.n);
  }
  dispose() { this.g.dispose(); this.mat.dispose(); }
}
