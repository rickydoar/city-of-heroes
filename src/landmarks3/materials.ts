import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { LAYERS, type Layer, type P2 } from './builder';

// tile size (m), roughness scale, roughness bias, normal strength
const LAYER_PARAMS: Record<Layer, [number, number, number, number]> = {
  plaster: [3, 1, 0, 0.8], ashlar: [4, 0.6, 0.45, 1.2], concrete: [4, 1, 0.1, 0.8], worn: [5, 1, 0, 1],
  brick: [1.6, 0.6, 0.5, 1.2], siding: [2.4, 0.9, 0, 1.3], paint: [1.5, 0.9, 0, 0.5], shingle: [5, 1, 0, 1.2],
  slate: [4, 1, 0.15, 1], clay: [4.5, 0.9, 0, 1.3], metal: [3, 1, 0.05, 0.6], rust: [3, 1, 0.35, 1],
  grass: [4, 0.5, 0.8, 0.8], paving: [4, 1, 0, 1], rubble: [3, 1, 0, 1.4], rock: [6, 1, 0, 1.3],
  wood: [2.5, 1, 0, 1], tar: [6, 1, 0.15, 0.8], corrugated: [2, 0.8, 0, 1.2], rustic: [4, 0.6, 0.45, 1.3],
};
// Layers that keep their own colour: tint is a multiplier.
const KEEP_COLOR: Partial<Record<Layer, number>> = { brick: 1, clay: 1, rust: 1, grass: 1 };

export const DECAL = { clock: 0, clockDark: 1, frieze: 2, relief: 3, scoreboard: 4, garage: 5, door: 6, coffer: 7, rosette: 8, bronzeDoor: 9, ad: 10, leaves: 11, swag: 12, pediment: 13, flag: 14, pennant: 15 } as const;
export type Decal = keyof typeof DECAL;
/** UVs for a decal cell (or a sub-rectangle u0,v0,u1,v1 of it, v up), ordered for Builder.panel. */
export function decalUV(d: Decal, u0 = 0, v0 = 0, u1 = 1, v1 = 1): P2[] {
  const i = DECAL[d], cx = i % 4, cy = 3 - Math.floor(i / 4), e = 0.004;
  const f = (u: number, v: number): P2 => [(cx + e + u * (1 - 2 * e)) / 4, (cy + e + v * (1 - 2 * e)) / 4];
  return [f(u0, v0), f(u1, v0), f(u1, v1), f(u0, v1)];
}

export const MAX_HITS = 12;

export interface Shared {
  uAlb: { value: THREE.DataArrayTexture };
  uNrm: { value: THREE.DataArrayTexture };
  uNoise: { value: THREE.Texture };
  uAtlas: { value: THREE.Texture };
  uLeaves: { value: THREE.Texture };
  uLayer: { value: THREE.Vector4[] };
  uKeep: { value: number[] };
  uNight: { value: number };
  uTime: { value: number };
  dispose(): void;
}

function noiseTexture() {
  const N = 256, data = new Uint8Array(N * N * 4);
  let s = 99;
  const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const chan = (base: number, oct: number, sx = 1) => {
    const out = new Float32Array(N * N); let amp = 1, tot = 0;
    for (let o = 0; o < oct; o++) {
      const ky = base << o, kx = Math.min(N, Math.round(ky * sx)), g = Float32Array.from({ length: kx * ky }, rnd);
      for (let y = 0; y < N; y++) {
        const fy = y / N * ky, iy = Math.floor(fy), ty = fy - iy, wy = ty * ty * (3 - 2 * ty);
        for (let x = 0; x < N; x++) {
          const fx = x / N * kx, ix = Math.floor(fx), tx = fx - ix, wx = tx * tx * (3 - 2 * tx);
          const a = g[iy * kx + ix], b = g[iy * kx + (ix + 1) % kx], c = g[((iy + 1) % ky) * kx + ix], d = g[((iy + 1) % ky) * kx + (ix + 1) % kx];
          out[y * N + x] += amp * ((a + (b - a) * wx) * (1 - wy) + (c + (d - c) * wx) * wy);
        }
      }
      tot += amp; amp *= 0.55;
    }
    let mn = 1e9, mx = -1e9; for (const v of out) { mn = Math.min(mn, v); mx = Math.max(mx, v); }
    return out.map((v) => (v - mn) / (mx - mn || tot));
  };
  const ch = [chan(4, 5), chan(8, 4), chan(2, 4, 8), chan(16, 3)];
  for (let i = 0; i < N * N; i++) for (let c = 0; c < 4; c++) data[i * 4 + c] = ch[c][i] * 255;
  const t = new THREE.DataTexture(data, N, N, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  return t;
}

async function loadArray(urls: string[], size: number, srgb: boolean, aniso: number) {
  const data = new Uint8Array(size * size * 4 * urls.length);
  const cv = document.createElement('canvas'); cv.width = cv.height = size;
  const g = cv.getContext('2d', { willReadFrequently: true })!;
  const bmps = await Promise.all(urls.map(async (u) => {
    try { const r = await fetch(u); if (!r.ok) throw new Error(u); return await createImageBitmap(await r.blob(), { imageOrientation: 'flipY', resizeWidth: size, resizeHeight: size, resizeQuality: 'high', colorSpaceConversion: 'none' }); }
    catch { return null; }
  }));
  bmps.forEach((b, i) => {
    g.fillStyle = srgb ? '#c8c8c8' : 'rgb(128,128,200)'; g.fillRect(0, 0, size, size);
    if (b) { g.drawImage(b, 0, 0, size, size); b.close(); }
    data.set(g.getImageData(0, 0, size, size).data, i * size * size * 4);
  });
  const t = new THREE.DataArrayTexture(data, size, size, urls.length);
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true;
  return t;
}

export async function loadShared(ctx: GameContext): Promise<Shared> {
  const base = import.meta.env.BASE_URL + 'landmarks3/';
  const q = ctx.quality;
  const aSize = q === 'ultra' || q === 'high' ? 1024 : 512, nSize = q === 'ultra' ? 1024 : 512;
  const aniso = Math.min(q === 'low' ? 2 : 8, ctx.render?.renderer?.capabilities.getMaxAnisotropy() ?? 4);
  const [alb, nrm, atlas, leaves] = await Promise.all([
    loadArray(LAYERS.map((l) => `${base}tex/${l}_c.webp`), aSize, true, aniso),
    loadArray(LAYERS.map((l) => `${base}tex/${l}_n.webp`), nSize, false, aniso),
    new THREE.TextureLoader().loadAsync(base + 'atlas.webp').catch(() => new THREE.Texture()),
    new THREE.TextureLoader().loadAsync(base + 'leaves.webp').catch(() => new THREE.Texture()),
  ]);
  atlas.colorSpace = THREE.SRGBColorSpace; atlas.anisotropy = aniso;
  leaves.colorSpace = THREE.SRGBColorSpace;
  const noise = noiseTexture();
  return {
    uAlb: { value: alb }, uNrm: { value: nrm }, uNoise: { value: noise }, uAtlas: { value: atlas }, uLeaves: { value: leaves },
    uLayer: { value: LAYERS.map((l) => new THREE.Vector4(...LAYER_PARAMS[l])) },
    uKeep: { value: LAYERS.map((l) => KEEP_COLOR[l] ?? 0) },
    uNight: ctx.render?.uniforms?.night ?? { value: 0 },
    uTime: ctx.render?.uniforms?.time ?? { value: 0 },
    dispose() { alb.dispose(); nrm.dispose(); atlas.dispose(); leaves.dispose(); noise.dispose(); },
  };
}

/** Per-landmark damage state shared by its materials. */
export class DamageState {
  data = new Float32Array(256 * 3 * 4);
  tex: THREE.DataTexture;
  u = {
    uChunks: { value: null as unknown as THREE.DataTexture },
    uHits: { value: Array.from({ length: MAX_HITS }, () => new THREE.Vector4()) },
    uHitK: { value: Array.from({ length: MAX_HITS }, () => new THREE.Vector4()) }, // x hole radius, y scorch, z frost
    uHitN: { value: 0 },
  };
  constructor() {
    this.tex = new THREE.DataTexture(this.data, 256, 3, THREE.RGBAFormat, THREE.FloatType);
    this.tex.needsUpdate = true; this.u.uChunks.value = this.tex;
  }
  set(i: number, collapse: number, dmg: number, px: number, pz: number, base: number, h: number, tx: number, tz: number) {
    this.data.set([collapse, dmg, px, pz], i * 4); this.data.set([base, h, tx, tz], (256 + i) * 4); this.tex.needsUpdate = true;
  }
  /** Rigid topple about (px, py, pz) toward (dx, dz) by angle a. */
  topple(i: number, px: number, py: number, pz: number, a: number) { this.data.set([px, py, pz, Math.max(a, 1e-4)], (512 + i) * 4); this.tex.needsUpdate = true; }
}

const VERT_PARS = /* glsl */`
attribute vec2 aUv; attribute vec4 aCol; attribute vec4 aSrf; attribute vec4 aMsc;
uniform float uTime;
varying vec2 vLmUv; varying vec4 vLmCol; flat varying vec4 vLmSrf; flat varying vec4 vLmMsc; varying vec3 vLmPos; varying vec3 vLmN; varying float vLmDmg;
#ifdef LM_DAMAGED
uniform highp sampler2D uChunks;
#endif
`;
const VERT_MAIN = /* glsl */`
vLmUv = aUv; vLmCol = aCol; vLmSrf = aSrf; vLmMsc = aMsc; vLmPos = position; vLmN = normal; vLmDmg = 0.0;
if (aSrf.y > 10.5) {
  float w = aMsc.y / 255.0;
  float ph = uTime * 7.0 - w * 7.0 + position.x * 0.3;
  transformed += normal * (sin(ph) * 0.16 + sin(ph * 1.7 + position.y * 3.0) * 0.06) * w * 1.6;
  transformed.y -= w * w * 0.25;
}
#ifdef LM_DAMAGED
{
  int ci = int(aMsc.x + 0.5);
  vec4 c0 = texelFetch(uChunks, ivec2(ci, 0), 0);
  vec4 c1 = texelFetch(uChunks, ivec2(ci, 1), 0);
  vLmDmg = c0.y;
  vec4 c2 = texelFetch(uChunks, ivec2(ci, 2), 0);
  if (c0.x > 0.0 && c2.w > 0.0) {
    vec2 d = normalize(c1.zw + vec2(1e-5, 0.0));
    vec3 r = transformed - c2.xyz;
    float along = dot(r.xz, d), ca = cos(c2.w), sa = sin(c2.w);
    float na = along * ca + r.y * sa;
    r.y = r.y * ca - along * sa;
    r.xz += d * (na - along);
    transformed = c2.xyz + r;
    if (c0.x >= 1.0) transformed = vec3(c0.z, c1.x - 50.0, c0.w);
  } else if (c0.x > 0.0) {
    float t = c0.x;
    float h = max(c1.y, 1.0);
    float rel = clamp((transformed.y - c1.x) / h, 0.0, 1.5);
    float jit = fract(sin(dot(floor(position.xz * 0.7), vec2(12.9898, 78.233))) * 43758.5453);
    float e = t * t;
    transformed.xz += c1.zw * rel * h * 0.35 * e;
    transformed.y = c1.x + (transformed.y - c1.x) * (1.0 - 0.75 * e) - e * h * (0.35 + 0.2 * jit);
    transformed.xz = mix(transformed.xz, c0.zw, 0.15 * e * rel);
    if (t >= 1.0) transformed = vec3(c0.z, c1.x - 50.0, c0.w);
  }
}
#endif
`;

const FRAG_COMMON = /* glsl */`
uniform sampler2D uNoise; uniform sampler2D uAtlas; uniform sampler2D uLeaves;
varying vec2 vLmUv; varying vec4 vLmCol; flat varying vec4 vLmSrf; flat varying vec4 vLmMsc; varying vec3 vLmPos; varying vec3 vLmN; varying float vLmDmg;
float lmHash(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
vec2 lmProj(vec3 p, vec3 n) { return abs(n.y) > 0.7 ? p.xz : vec2(p.x * 0.8 + p.z * 0.6 + p.x * n.z * 0.2, p.y); }

// returns coverage of a cutout pattern
float lmCut(int st, vec2 uv) {
  if (st == 0) { float f = abs(fract(uv.x / 0.14) - 0.5); return (f < 0.12 || uv.y > 0.0 && uv.y < 0.08) ? 1.0 : 0.0; }
  if (st == 1) { vec2 q = vec2(uv.x + uv.y, uv.x - uv.y) / 0.3; vec2 f = abs(fract(q) - 0.5); return max(f.x, f.y) > 0.38 ? 1.0 : 0.0; }
  if (st == 2) { vec2 q = vec2(uv.x + uv.y, uv.x - uv.y) / 0.12; vec2 f = abs(fract(q) - 0.5); return max(f.x, f.y) > 0.42 ? 1.0 : 0.0; }
  if (st == 3) { float x = abs(fract(uv.x / 0.3) - 0.5); float y = fract(uv.y); float w = 0.16 + 0.16 * sin(clamp(y * 1.6, 0.0, 1.0) * 3.14159) ; if (y < 0.1 || y > 0.88) w = 0.5; return x < w ? 1.0 : 0.0; }
  if (st == 4) { return texture(uLeaves, uv).a > 0.4 ? 1.0 : 0.0; }
  if (st == 5) { float x = abs(fract(uv.x / 0.12) - 0.5); float y = uv.y; return (x < 0.14 || y < 0.05) ? 1.0 : 0.0; }
  if (st == 6) { vec2 f = fract(uv); float d = min(abs(f.x - f.y), abs(f.x - (1.0 - f.y))); float e = min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)); return (d < 0.07 || e < 0.07) ? 1.0 : 0.0; }
  vec2 f = abs(fract(uv / 0.5) - 0.5); return max(f.x, f.y) > 0.44 ? 1.0 : 0.0;
}
#ifdef LM_DAMAGED
uniform vec4 uHits[${MAX_HITS}]; uniform vec4 uHitK[${MAX_HITS}]; uniform int uHitN;
// x: scorch, y: rim, z: frost; discards inside holes
vec3 lmDamage() {
  vec3 r = vec3(0.0);
  float n = texture(uNoise, lmProj(vLmPos, vLmN) * 0.21).g - 0.5;
  float n2 = texture(uNoise, lmProj(vLmPos, vLmN) * 0.9).a - 0.5;
  for (int i = 0; i < ${MAX_HITS}; i++) {
    if (i >= uHitN) break;
    vec4 h = uHits[i]; vec4 k = uHitK[i];
    float d = distance(vLmPos, h.xyz);
    if (d > h.w * 1.6) continue;
    float dn = d + (n * 0.7 + n2 * 0.25) * h.w;
    if (k.x > 0.0) {
      if (dn < k.x) discard;
      r.y = max(r.y, 1.0 - smoothstep(k.x, k.x + max(0.5, k.x * 0.35), dn));
    }
    float s = 1.0 - smoothstep(h.w * 0.35, h.w, dn);
    r.x = max(r.x, s * k.y); r.z = max(r.z, s * k.z);
  }
  return r;
}
#endif
`;

const FRAG_PARS = /* glsl */`
uniform highp sampler2DArray uAlb; uniform highp sampler2DArray uNrm;
uniform vec4 uLayer[${LAYERS.length}]; uniform float uKeep[${LAYERS.length}];
uniform float uNight; uniform float uTime;
${FRAG_COMMON}
vec3 lmSrgb(vec3 c) { return c * c * (c * 0.305 + 0.682) + c * 0.0125; }
mat3 lmTBN(vec3 p, vec3 N, vec2 uv) {
  vec3 q0 = dFdx(p), q1 = dFdy(p); vec2 s0 = dFdx(uv), s1 = dFdy(uv);
  vec3 a = cross(q1, N), b = cross(N, q0);
  vec3 T = a * s0.x + b * s1.x, B = a * s0.y + b * s1.y;
  float det = max(dot(T, T), dot(B, B)); float sc = det == 0.0 ? 0.0 : inversesqrt(det);
  return mat3(T * sc, B * sc, N);
}
float lmBox(vec2 p, vec2 a, vec2 b, vec2 w) { vec2 s = smoothstep(a - w, a + w, p) * (1.0 - smoothstep(b - w, b + w, p)); return s.x * s.y; }

// Interior mapping. uv in 0..1 over the opening; rd = view ray in tangent space (z<0 going in).
vec3 lmRoom(vec2 uv, vec3 rd, float seed, float aspect, int style, out float cover, out vec3 coverCol, out float lit) {
  float h1 = lmHash(vec2(seed, 1.7)), h2 = lmHash(vec2(seed, 9.1)), h3 = lmHash(vec2(seed, 4.3)), h4 = lmHash(vec2(seed, 7.9));
  lit = step(style == 3 ? 0.15 : style == 2 ? 0.72 : 0.62, h1);
  vec3 warm = mix(vec3(1.0, 0.62, 0.32), vec3(1.0, 0.82, 0.6), h2);
  if (style == 2) warm = mix(vec3(0.85, 0.92, 1.0), vec3(1.0, 0.9, 0.75), h2);
  if (h4 > 0.93 && style == 0) warm = vec3(0.5, 0.65, 1.0);
  // room box larger than the window
  vec2 ext = style == 3 ? vec2(0.6, 0.7) : vec2(1.0 + 0.8 * h4, 0.85 + 0.2 * h3);
  vec3 ro = vec3((uv * 2.0 - 1.0) * vec2(0.55, 0.6) + vec2((h2 - 0.5) * 0.6 * step(1.0, ext.x), 0.0), 1.0);
  vec3 d = normalize(vec3(rd.x, rd.y, min(rd.z, -0.05)));
  d.x /= max(aspect, 0.4) * 1.0; d = normalize(d);
  vec3 inv = 1.0 / d;
  vec3 k = abs(inv) * vec3(ext, 1.0) - ro * inv;
  float t = min(min(k.x, k.y), k.z);
  vec3 hp = ro + d * t;
  float h5 = lmHash(vec2(seed, 12.7)), h6 = lmHash(vec2(seed, 21.3));
  vec3 wall = h5 < 0.3 ? vec3(0.58, 0.50, 0.40) : h5 < 0.5 ? vec3(0.40, 0.46, 0.50) : h5 < 0.65 ? vec3(0.45, 0.50, 0.40) : h5 < 0.8 ? vec3(0.55, 0.40, 0.36) : vec3(0.62, 0.60, 0.56);
  wall *= 0.7 + 0.5 * h3;
  vec3 c;
  float depth = clamp((1.0 - hp.z) * 0.5, 0.0, 1.0);
  if (t == k.y) {
    if (d.y < 0.0) c = vec3(0.30, 0.20, 0.13) * (0.8 + 0.4 * step(0.5, fract(hp.x * 6.0)));
    else { c = vec3(0.7, 0.68, 0.64); float l = 1.0 - smoothstep(0.1, 0.5, length(hp.xz - vec2(0.0, 0.0))); c += l * (0.3 + 2.5 * lit * uNight); }
  } else {
    float u = t == k.x ? hp.z : hp.x;
    c = wall;
    float furn = step(hp.y, -0.25 + 0.35 * lmHash(vec2(floor(u * 2.5), seed)));
    c = mix(c, mix(vec3(0.22, 0.16, 0.12), vec3(0.25, 0.28, 0.32), h4), furn * 0.85);
    if (t == k.z) { float pic = lmBox(hp.xy, vec2(-0.4 + h2 * 0.3, 0.1), vec2(0.1 + h2 * 0.3, 0.5), vec2(0.01)); c = mix(c, vec3(0.3, 0.25, 0.3) * (0.5 + h3), pic * step(0.4, h4)); }
    c *= t == k.x ? 0.8 : 1.0;
  }
  if (style == 3) { // shop shelves
    float sh = step(0.5, fract(hp.y * 4.0)); c = mix(c, vec3(lmHash(floor(hp.xy * 8.0)), lmHash(floor(hp.xy * 8.0) + 3.0), 0.4) * 0.5, sh * 0.5);
  }
  // mid-room silhouettes: lamp, plant, chair back
  if (style != 3) {
    float tm = (ro.z - 0.1) / -d.z; vec2 mp = ro.xy + d.xy * tm;
    if (tm < t) {
      float ox = (h6 - 0.5) * 1.2;
      if (h6 < 0.35) { float sh = step(abs(mp.x - ox), 0.12 + (0.2 - mp.y) * 0.3) * step(0.0, mp.y) * step(mp.y, 0.22); float pole = step(abs(mp.x - ox), 0.015) * step(mp.y, 0.0);
        c = mix(c, vec3(0.1), pole); c = mix(c, vec3(0.9, 0.8, 0.6) * (1.0 + 2.0 * lit * uNight), sh); }
      else if (h6 < 0.65) { float pl = step(length((mp - vec2(ox, -0.3)) * vec2(1.0, 0.8)) + 0.08 * sin(mp.x * 40.0 + mp.y * 30.0), 0.25); c = mix(c, vec3(0.08, 0.13, 0.06), pl); }
      else { float sofa = step(abs(mp.x - ox * 0.5), 0.6) * step(mp.y, -0.35); c = mix(c, mix(vec3(0.3, 0.2, 0.18), vec3(0.2, 0.25, 0.3), h5), sofa); }
    }
  }
  c *= mix(1.0, 0.55, depth);
  float lampFall = 0.6 + 0.8 * (1.0 - smoothstep(0.0, 1.6, length(hp - vec3(0.0, 0.6, 0.0))));
  vec3 day = c * (0.08 + 0.16 * h6);
  vec3 night = c * warm * (lit * (0.9 + 0.9 * h3) * lampFall + 0.01);
  // coverings
  cover = 0.0; coverCol = vec3(0.75, 0.72, 0.66);
  if (style == 0 || style == 1) {
    float hc = lmHash(vec2(seed, 31.7));
    vec3 cloth = hc < 0.5 ? vec3(0.74, 0.70, 0.62) : hc < 0.65 ? vec3(0.55, 0.42, 0.32) : hc < 0.8 ? vec3(0.42, 0.46, 0.50) : vec3(0.62, 0.55, 0.40);
    if (h2 < 0.35) { float cw = 0.1 + 0.32 * h3; float e = min(uv.x, 1.0 - uv.x) + 0.03 * sin(uv.y * 3.0); cover = 1.0 - smoothstep(cw - 0.02, cw, e); coverCol = cloth * (0.75 + 0.25 * sin(uv.x * 60.0 + h5 * 9.0)); }
    else if (h2 < 0.6) { float bl = 1.0 - (0.15 + 0.75 * h3); cover = step(bl, uv.y); coverCol = vec3(0.7, 0.68, 0.62) * (0.8 + 0.2 * step(0.5, fract(uv.y * 30.0))); }
    else if (h2 < 0.72) { cover = 0.55; coverCol = vec3(0.75, 0.73, 0.68) * (0.85 + 0.15 * sin(uv.x * 90.0)); }
    else if (h2 < 0.82) { float bl = 1.0 - (0.3 + 0.6 * h3); cover = step(bl, uv.y); coverCol = cloth * 0.9; }
  } else if (style == 2) { float bl = 1.0 - 0.8 * h3 * step(0.4, h2); cover = step(bl, uv.y); coverCol = vec3(0.6, 0.6, 0.58); }
  return mix(day, night, uNight);
}
`;

const FRAG_MAIN = /* glsl */`
int lmL = int(vLmSrf.x + 0.5); int lmK = int(vLmSrf.y + 0.5); int lmA = int(vLmSrf.w + 0.5);
float lmGlow = vLmSrf.z / 255.0; float lmWear = vLmMsc.y / 255.0; float lmRoughO = vLmMsc.z / 255.0;
vec3 lmTint = lmSrgb(vLmCol.rgb);
vec3 lmWN = normalize(vLmN);
vec2 lmP = lmProj(vLmPos, lmWN);
vec4 lmNz = texture(uNoise, lmP * 0.045);
vec4 lmNz2 = texture(uNoise, lmP * 0.31 + 0.37);
vec3 lmAlb = lmTint; float lmR = 0.8; float lmM = 0.0; vec3 lmE = vec3(0.0); vec3 lmTN = vec3(0.0, 0.0, 1.0); float lmAO = vLmCol.a;
float lmGlass = 0.0;
vec3 lmV = normalize(vViewPosition);
mat3 lmT = lmTBN(-vViewPosition, normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0), vLmUv);
vec3 lmRd = -(transpose(lmT) * lmV);
vec2 lmFw = max(fwidth(vLmUv), vec2(1e-4));
float lmFar = smoothstep(0.08, 0.5, max(lmFw.x, lmFw.y));

#ifdef LM_DAMAGED
vec3 lmD = lmDamage();
#endif

if (lmK == 9) {
  float cv = lmCut(lmA, vLmUv);
  if (lmA != 4 && lmA != 6) {
    // keep thin bars from vanishing at distance
    float fw = max(lmFw.x, lmFw.y);
    if (fw > 0.06) cv = step(0.72, lmHash(floor(gl_FragCoord.xy)));
  }
  if (cv < 0.5) discard;
}

vec4 lp = uLayer[lmL];
vec2 tuv = vLmUv / lp.x;
if (lmK == 0 || lmK == 2 || lmK == 4 || lmK == 9 || lmK == 10 || lmK == 6) {
  vec3 tc = texture(uAlb, vec3(tuv, float(lmL))).rgb;
  vec3 tn = texture(uNrm, vec3(tuv, float(lmL))).rgb;
  vec3 base = uKeep[lmL] > 0.5 ? tc * lmTint * 1.0 : tc * 1.66 * lmTint;
  lmAlb = base;
  lmR = clamp(tn.b * lp.y + lp.z, 0.05, 1.0);
  vec2 nxy = (tn.rg * 2.0 - 1.0) * lp.w;
  lmTN = vec3(nxy, sqrt(max(0.05, 1.0 - dot(nxy, nxy))));
  // macro variation
  lmAlb *= 0.86 + 0.28 * lmNz.r;
  lmR = clamp(lmR + (lmNz2.g - 0.5) * 0.15, 0.05, 1.0);
}
if (lmRoughO > 0.0) lmR = clamp(lmRoughO + (lmR - 0.6) * 0.3, 0.04, 1.0);

if (lmK == 0 || lmK == 2) {
  // weathering: rain streaks on walls, blotches, grime in recesses
  float vert = 1.0 - smoothstep(0.5, 0.8, abs(lmWN.y));
  float streak = texture(uNoise, vec2(lmP.x * 0.35, lmP.y * 0.06)).b;
  float st = smoothstep(0.45, 0.9, streak) * vert * (0.4 + 0.6 * lmNz.g);
  float blot = smoothstep(0.5, 0.85, lmNz.g * 0.6 + lmNz2.r * 0.5);
  float grime = clamp((st * 0.8 + blot * 0.6) * lmWear + (1.0 - lmAO) * 0.5 * lmWear, 0.0, 1.0);
  lmAlb = mix(lmAlb, lmAlb * vec3(0.52, 0.49, 0.44), grime * 0.75);
  lmR = mix(lmR, 0.95, grime * 0.5);
  if (lmWN.y > 0.6) lmAlb *= mix(1.0, 0.7 + 0.4 * lmNz2.g, lmWear);
  if (lmL == 4) {
    // aged brickwork: batch-to-batch tone, soot runs, salt bloom. aux 1 on solid = heavily aged
    float age = lmWear * (lmK == 0 && lmA == 1 ? 1.25 : 0.7) * mix(0.4, 1.0, vert);
    vec4 big = texture(uNoise, lmP * vec2(0.021, 0.034) + 0.61);
    float run = texture(uNoise, vec2(lmP.x * 0.11, lmP.y * 0.018) + 0.2).b;
    float tl = dot(lmAlb, vec3(0.3, 0.6, 0.1));
    lmAlb *= mix(1.0, 0.72 + 0.56 * big.r, min(age, 1.0));
    lmAlb = mix(lmAlb, lmAlb * vec3(1.08, 0.97, 0.9), smoothstep(0.4, 0.7, big.g) * min(age, 1.0));
    float soot = smoothstep(0.5, 0.85, run * 0.7 + big.g * 0.45) * vert * age;
    lmAlb = mix(lmAlb, vec3(tl) * vec3(0.55, 0.5, 0.48), clamp(soot * 0.6, 0.0, 0.6));
    float salt = smoothstep(0.72, 1.0, big.g * 0.55 + lmNz.g * 0.5 + lmNz2.a * 0.2) * vert * age;
    lmAlb = mix(lmAlb, vec3(0.3, 0.27, 0.25) * (0.6 + tl * 2.5), clamp(salt * 0.3, 0.0, 0.25));
  }
}

if (lmK == 1) {
  // aux: low 6 bits seed, high 2 bits style (0 home, 1 civic, 2 office, 3 shop)
  float seed = float(lmA & 63) * 3.1 + 0.5;
  int style = lmA >> 6;
  float cover, lit; vec3 cc;
  float aspect = style == 3 ? 1.8 : style == 2 ? 1.3 : 0.6;
  vec3 room = lmRoom(vLmUv, lmRd, seed, aspect, style, cover, cc, lit);
  if (style == 1) { cover *= 0.5; }
  vec3 warm = vec3(1.0, 0.66, 0.36);
  lmAlb = mix(vec3(0.015), cc * 0.5, cover);
  lmE = mix(room, cc * warm * lit * uNight * 0.45 + cc * 0.02, cover);
  lmR = 0.06 + 0.08 * lmNz2.g;
  lmM = 0.0; lmGlass = 1.0;
  lmTN = normalize(vec3((lmHash(vec2(seed, 3.0)) - 0.5) * 0.05, (lmHash(vec2(seed, 5.0)) - 0.5) * 0.05, 1.0));
  lmGlow = 0.0;
}
else if (lmK == 2) {
  // procedural facade. aux low 4 bits style, high bits seed
  int st = lmA & 15; float fseed = float(lmA >> 4) * 17.0;
  vec2 cell; vec4 win; int rs = 0; float arch = 0.0;
  if (st == 0) { cell = vec2(3.6, 4.0); win = vec4(0.28, 0.25, 0.72, 0.78); rs = 2; }
  else if (st == 1) { cell = vec2(4.5, 7.0); win = vec4(0.3, 0.15, 0.7, 0.85); rs = 1; }
  else if (st == 2) { cell = vec2(4.0, 5.0); win = vec4(0.25, 0.2, 0.75, 0.82); rs = 1; arch = 1.0; }
  else if (st == 3) { cell = vec2(3.0, 3.8); win = vec4(0.04, 0.3, 0.96, 0.85); rs = 2; }
  else if (st == 4) { cell = vec2(3.2, 3.2); win = vec4(0.3, 0.28, 0.7, 0.82); rs = 0; }
  else if (st == 5) { cell = vec2(7.0, 9.0); win = vec4(0.15, 0.0, 0.85, 0.8); rs = 3; arch = 1.0; }
  else if (st == 6) { cell = vec2(5.0, 5.0); win = vec4(0.12, 0.22, 0.88, 0.85); rs = 2; }
  else { cell = vec2(5.0, 4.5); win = vec4(0.08, 0.12, 0.92, 0.78); rs = 3; }
  vec2 g = vLmUv / cell; vec2 id = floor(g); vec2 f = fract(g);
  vec2 w = lmFw / cell;
  float m = lmBox(f, win.xy, win.zw, w);
  vec2 wuv = (f - win.xy) / (win.zw - win.xy);
  vec2 wsz = (win.zw - win.xy) * cell;
  if (arch > 0.5) {
    vec2 pm = wuv * wsz; float r = wsz.x * 0.5; float sy = wsz.y - r;
    if (pm.y > sy) m *= 1.0 - smoothstep(r - lmFw.x, r + lmFw.x, length(pm - vec2(r, sy)));
  }
  if (vLmUv.x < 0.02 && lmFw.x < 1e-3) m = 0.0;
  float frame = lmBox(f, win.xy - vec2(0.12, 0.15) / cell, win.zw + vec2(0.12, 0.12) / cell, w) * (1.0 - m);
  if (arch > 0.5) frame *= step(wuv.y, 0.05);
  float seed = lmHash(id + fseed + floor(lmWN.xz * 2.0 + 0.5) * 31.0) * 97.0;
  // sill shadow and streak under window
  float below = step(win.x, f.x) * step(f.x, win.z) * (1.0 - step(win.y, f.y));
  lmAlb *= 1.0 - below * 0.18 * lmWear * smoothstep(0.0, win.y, f.y);
  lmAlb = mix(lmAlb, lmAlb * 1.15 + 0.03, frame * (1.0 - lmFar));
  float cover, lit; vec3 cc;
  vec3 room = lmRoom(clamp(wuv, 0.0, 1.0), lmRd, seed, wsz.x / wsz.y, rs, cover, cc, lit);
  vec2 mull = st == 6 ? vec2(4.0, 4.0) : st == 3 || st == 7 ? vec2(2.0, 1.0) : vec2(2.0, 2.0);
  vec2 mf = abs(fract(wuv * mull + 0.5) - 0.5) * wsz / mull;
  float bar = (1.0 - smoothstep(0.03, 0.03 + lmFw.x, min(mf.x, mf.y))) * step(0.05, min(min(wuv.x, 1.0 - wuv.x), min(wuv.y, 1.0 - wuv.y)));
  float reveal = smoothstep(0.75, 1.0, wuv.y) * 0.6;
  vec3 gA = mix(vec3(0.015), cc * 0.3, cover);
  vec3 gE = mix(room, cc * vec3(1.0, 0.7, 0.4) * lit * uNight * 0.4, cover) * (1.0 - reveal * 0.5);
  float avg = (win.z - win.x) * (win.w - win.y);
  float far = smoothstep(0.15, 0.6, max(w.x, w.y));
  m = mix(m * (1.0 - bar), avg, far);
  gE = mix(gE, vec3(1.0, 0.7, 0.4) * 0.25 * uNight, far);
  lmAlb = mix(lmAlb, gA, m); lmE = gE * m; lmR = mix(lmR, 0.1, m); lmGlass = m;
  lmTN = normalize(mix(lmTN, vec3(0.0, 0.0, 1.0), m));
  lmGlow *= 1.0 - m;
}
else if (lmK == 3) {
  // lamp. aux: 0 steady, 1 slow blink, 2 fast blink, 3 always on, 4 flicker, 5 painted sign face
  float I = vLmSrf.z / 60.0; float on = uNight;
  float ph = lmHash(floor(vLmPos.xz * 0.1));
  if (lmA == 1) on = max(uNight, 0.25) * smoothstep(0.3, 0.6, sin(uTime * 3.0) * 0.5 + 0.5);
  else if (lmA == 2) on = max(uNight, 0.3) * step(0.85, fract(uTime * 0.8));
  else if (lmA == 3) on = max(uNight, 0.5);
  else if (lmA == 4) on *= 0.8 + 0.2 * sin(uTime * 13.0 + ph * 40.0) * sin(uTime * 7.3);
  lmAlb = lmTint * (lmA == 5 ? 0.85 : 0.5); lmR = lmA == 5 ? 0.55 : 0.3; lmE = lmTint * I * on * 3.0; lmGlow = 0.0;
}
else if (lmK == 4) {
  lmM = float(lmA) / 255.0;
  lmAlb = lmTint * (0.9 + 0.2 * lmNz2.g);
  if (lmRoughO == 0.0) lmR = 0.35;
  lmTN = normalize(vec3(lmTN.xy * 0.4, 1.0));
  float grime = smoothstep(0.5, 0.9, lmNz.g) * lmWear;
  lmAlb *= 1.0 - grime * 0.4; lmR = mix(lmR, 0.7, grime * 0.6);
}
else if (lmK == 5) {
  // greenhouse glazing: whitewashed panes, mullion grid. aux = pane width in cm
  float pw = max(float(lmA), 20.0) / 100.0;
  vec2 cell = vec2(pw, pw * 1.6); vec2 g = vLmUv / cell; vec2 id = floor(g); vec2 f = fract(g);
  vec2 e = min(f, 1.0 - f) * cell;
  float bar = 1.0 - smoothstep(0.025, 0.025 + lmFw.x, min(e.x, e.y));
  float far = smoothstep(0.1, 0.4, lmFw.x / pw);
  bar = mix(bar, 0.18, far);
  float h = lmHash(id);
  float wash = 0.35 + 0.4 * lmNz.r + 0.2 * h;
  vec3 inner = mix(vec3(0.03, 0.06, 0.03), vec3(0.08, 0.12, 0.06), lmNz2.g);
  vec3 pane = mix(inner, vec3(0.42, 0.45, 0.43), wash * 0.6);
  lmAlb = mix(pane, lmTint, bar);
  lmR = mix(0.12 + 0.2 * wash, 0.5, bar);
  lmGlass = (1.0 - bar) * 0.7;
  lmTN = normalize(vec3((vec2(h, lmHash(id + 7.0)) - 0.5) * 0.06 * (1.0 - far), 1.0));
  lmE = vec3(1.0, 0.78, 0.5) * (1.0 - bar) * uNight * lmGlow * (0.5 + 0.7 * lmNz.g) * (0.7 + 0.5 * h);
  lmGlow = 0.0;
}
else if (lmK == 6) {
  // seating: rows every 0.85 m in v, seats every 0.5 m in u. aux = crowd density
  vec2 cell = vec2(0.52, 0.85); vec2 g = vLmUv / cell; vec2 id = floor(g); vec2 f = fract(g);
  float aisle = step(fract(vLmUv.x / 14.0), 0.09);
  float h = lmHash(id), h2 = lmHash(id + 31.0);
  vec3 conc = vec3(0.32, 0.31, 0.29);
  float seat = lmBox(f, vec2(0.1, 0.35), vec2(0.9, 0.95), lmFw / cell);
  vec3 sc = lmTint * (0.8 + 0.3 * h2) * (0.55 + 0.45 * f.y);
  float person = step(h, float(lmA) / 255.0);
  vec3 pc = h2 < 0.3 ? vec3(0.6, 0.2, 0.05) : h2 < 0.55 ? vec3(0.05) : h2 < 0.75 ? vec3(0.6, 0.58, 0.52) : vec3(0.15, 0.2, 0.3) * (0.5 + h * 2.0);
  float body = 1.0 - smoothstep(0.3, 0.4, length((f - vec2(0.5, 0.6)) * vec2(1.0, 0.8)));
  vec3 c = mix(conc * (0.5 + 0.5 * f.y), sc, seat);
  c = mix(c, pc, body * person);
  c = mix(c, conc, aisle);
  vec3 avg = mix(mix(conc, lmTint, 0.6), vec3(0.3, 0.2, 0.15), float(lmA) / 255.0 * 0.6) * 0.8;
  lmAlb = mix(c, avg, smoothstep(0.15, 0.6, lmFw.y / cell.y));
  lmR = 0.6; lmTN = vec3(0.0, 0.0, 1.0);
}
else if (lmK == 7 || lmK == 11) {
  vec3 c = texture(uAtlas, vLmUv).rgb;
  lmAlb = c * lmTint; lmR = lmRoughO > 0.0 ? lmRoughO : 0.6;
  if (lmK == 7 && lmA == 1) { // relief: bump from luminance
    vec2 px = vec2(1.5 / 2048.0, 0.0);
    float l0 = dot(c, vec3(0.33));
    float lx = dot(texture(uAtlas, vLmUv + px.xy).rgb, vec3(0.33)), ly = dot(texture(uAtlas, vLmUv + px.yx).rgb, vec3(0.33));
    lmTN = normalize(vec3((l0 - lx) * 5.0, (l0 - ly) * 5.0, 1.0)); lmR = 0.85;
    lmAlb *= 2.6 * (0.85 + 0.3 * lmNz.r);
  }
  if (lmK == 7 && lmA == 2) { lmE = c * (0.6 + 1.6 * uNight) * max(lmGlow, 0.3); lmAlb *= 0.2; lmGlow = 0.0; lmR = 0.4; }
  if (lmK == 7 && lmA == 3) { lmE = c * uNight * lmGlow * 1.5; lmGlow = 0.0; }
  if (lmK == 11) { lmR = 0.9; lmGlow = 0.0; }
}
else if (lmK == 8 || (lmK == 9 && lmA == 4)) {
  vec3 c;
  if (lmK == 9) c = texture(uLeaves, vLmUv).rgb;
  else {
    vec2 q = fract(lmP * 0.6);
    vec2 auv = (vec2(3.0, 1.0) + 0.01 + q * 0.98) / 4.0;
    c = textureGrad(uAtlas, auv, dFdx(lmP * 0.15), dFdy(lmP * 0.15)).rgb * 0.7;
  }
  c = mix(vec3(dot(c, vec3(0.33))), c, 0.7);
  lmAlb = c * lmTint * 1.8 * (0.75 + 0.5 * lmNz2.r);
  lmR = 0.7; lmTN = vec3(0.0, 0.0, 1.0);
}
else if (lmK == 10) {
  // baseball field. uv: x across, y from home plate toward centre field (metres)
  vec2 p = vLmUv; float B = 27.43; float dg = B * 0.70711;
  vec2 r = vec2(p.x + p.y, p.y - p.x) * 0.70711; // along base lines
  vec3 grass = texture(uAlb, vec3(p / 3.0, 12.0)).rgb;
  float gl = dot(grass, vec3(0.3, 0.6, 0.1));
  vec3 gcol = vec3(0.075, 0.16, 0.035) * (0.55 + gl * 4.5);
  float chk = mod(floor(r.x / 6.0) + floor(r.y / 6.0), 2.0);
  gcol *= 0.85 + 0.25 * chk; gcol *= 0.9 + 0.2 * lmNz.r;
  vec3 dirt = vec3(0.36, 0.2, 0.11) * (0.75 + 0.5 * lmNz2.g) * (0.8 + gl * 2.0);
  float aa = max(lmFw.x, 0.03);
  vec2 mound = vec2(0.0, 18.0);
  float infieldDirt = 1.0 - smoothstep(29.0 - aa, 29.0 + aa, length(p - mound));
  float inner = step(0.9, r.x) * step(0.9, r.y) * step(r.x, B - 0.9) * step(r.y, B - 0.9);
  float dm = infieldDirt * (1.0 - inner);
  dm = max(dm, 1.0 - smoothstep(2.7, 2.7 + aa, length(p - mound)));
  dm = max(dm, 1.0 - smoothstep(4.0, 4.0 + aa, length(p)));
  dm = max(dm, 1.0 - smoothstep(3.0, 3.0 + aa, min(min(length(r - vec2(B, 0.0)), length(r - vec2(0.0, B))), length(r - vec2(B, B)))));
  if (min(r.x, r.y) < 0.0 && length(p) > 4.0) dm = 0.0;
  vec3 c = mix(gcol, dirt, dm);
  if (lmA == 1) c = dirt; // warning track
  float lw = max(0.06, aa);
  float line = (1.0 - smoothstep(lw * 0.5, lw, min(abs(r.x), abs(r.y)))) * step(0.0, max(r.x, r.y)) * (0.06 / lw + 0.3);
  c = mix(c, vec3(0.8), clamp(line, 0.0, 1.0) * (lmA == 1 ? 0.0 : 1.0));
  lmAlb = c * lmTint; lmR = 0.9;
}
else if (lmK == 9) { lmR = 0.6; }

#ifdef LM_DAMAGED
{
  float dmg = vLmDmg;
  // cracks spreading with chunk damage
  float cr = texture(uNoise, lmP * 0.18).r;
  float crack = (1.0 - smoothstep(0.0, 0.012, abs(cr - 0.5))) * step(0.55 - dmg * 0.4, lmNz2.r + dmg * 0.3) * step(0.05, dmg);
  float cr2 = texture(uNoise, lmP * 0.5 + 0.5).g;
  crack = max(crack, (1.0 - smoothstep(0.0, 0.02, abs(cr2 - 0.5))) * lmD.x);
  vec3 rub = texture(uAlb, vec3(lmP / 2.0, 14.0)).rgb * 0.8;
  lmAlb = mix(lmAlb, rub, lmD.y);
  lmAlb *= 1.0 - crack * 0.7;
  lmAlb = mix(lmAlb, vec3(0.025, 0.022, 0.02), clamp(lmD.x * (0.6 + 0.6 * lmNz2.g), 0.0, 0.92));
  lmAlb = mix(lmAlb, lmAlb * 0.55, dmg * 0.5 * lmNz.g);
  lmAlb = mix(lmAlb, vec3(0.7, 0.82, 0.95), lmD.z * 0.7);
  lmR = mix(lmR, 0.95, max(lmD.x, lmD.y)); lmR = mix(lmR, 0.25, lmD.z);
  lmM *= 1.0 - max(lmD.x, lmD.y);
  float broken = step(lmHash(floor(vLmPos.xy / 2.0)), dmg * 1.2 + lmD.x);
  lmE *= (1.0 - broken) * (1.0 - lmD.y); lmGlow *= 1.0 - dmg;
  if (!gl_FrontFacing && lmK != 9 && lmK != 11) { lmAlb = rub * 0.35; lmE = vec3(0.0); lmR = 1.0; lmM = 0.0; lmGlass = 0.0; lmAO = 0.5; lmGlow = 0.0; }
}
#endif

if (lmGlow > 0.0) {
  int gt = int(vLmMsc.w + 0.5);
  vec3 gc = gt == 0 ? vec3(1.0, 0.72, 0.45) : gt == 1 ? vec3(1.0, 0.93, 0.85) : gt == 2 ? vec3(0.7, 0.82, 1.0) : vec3(1.0, 0.55, 0.25);
  // uplight scallops
  float sc = 0.65 + 0.35 * sin(lmP.x * 0.9) ;
  float fall = 0.55 + 0.45 * (0.5 + 0.5 * sin(vLmPos.y * 0.35 + 1.0));
  float facing = lmWN.y < -0.5 ? 1.3 : lmWN.y > 0.7 ? (gt == 1 ? 1.0 : 0.35) : 1.0;
  if (gt == 1) { sc = 1.0; fall = 1.0; }
  lmE += lmAlb * gc * lmGlow * uNight * 1.6 * sc * fall * facing * (0.4 + 0.6 * lmAO);
}
diffuseColor.rgb = lmAlb;
`;

function patchVertex(src: string) {
  return src.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MAIN);
}

export function makeMaterial(sh: Shared, dmg?: DamageState) {
  const m = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, side: dmg ? THREE.DoubleSide : THREE.FrontSide });
  m.name = dmg ? 'landmarks3-damaged' : 'landmarks3';
  if (dmg) m.defines = { ...(m.defines ?? {}), LM_DAMAGED: '' };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uAlb: sh.uAlb, uNrm: sh.uNrm, uNoise: sh.uNoise, uAtlas: sh.uAtlas, uLeaves: sh.uLeaves, uLayer: sh.uLayer, uKeep: sh.uKeep, uNight: sh.uNight, uTime: sh.uTime }, dmg?.u ?? {});
    s.vertexShader = patchVertex(s.vertexShader);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('#include <map_fragment>', FRAG_MAIN)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = lmR;')
      .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = lmM;')
      .replace('#include <normal_fragment_maps>', 'normal = normalize(lmT * lmTN);')
      .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance += lmE;')
      .replace('#include <lights_physical_fragment>', `#include <lights_physical_fragment>
        material.specularColor = mix(material.specularColor, vec3(0.12), lmGlass);
        material.specularColorBlended = mix(material.specularColorBlended, vec3(0.12), lmGlass);`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>
        reflectedLight.indirectDiffuse *= lmAO;
        reflectedLight.indirectSpecular *= mix(lmAO * lmAO, 0.35 + 0.65 * lmAO, lmGlass);
        reflectedLight.directDiffuse *= mix(1.0, lmAO, 0.5);
        reflectedLight.directSpecular *= mix(1.0, lmAO, 0.5);`);
  };
  m.customProgramCacheKey = () => (dmg ? 'lm3d' : 'lm3');
  return m;
}

export function makeDepthMaterial(sh: Shared, dmg?: DamageState) {
  const m = new THREE.MeshDepthMaterial();
  if (dmg) m.defines = { LM_DAMAGED: '' };
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { uNoise: sh.uNoise, uAtlas: sh.uAtlas, uLeaves: sh.uLeaves, uTime: sh.uTime }, dmg?.u ?? {});
    s.vertexShader = patchVertex(s.vertexShader);
    s.fragmentShader = s.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_COMMON)
      .replace('#include <alphatest_fragment>', `
        if (int(vLmSrf.y + 0.5) == 9 && lmCut(int(vLmSrf.w + 0.5), vLmUv) < 0.5) discard;
        #ifdef LM_DAMAGED
        lmDamage();
        #endif`);
  };
  m.customProgramCacheKey = () => (dmg ? 'lm3dd' : 'lm3dep');
  return m;
}
