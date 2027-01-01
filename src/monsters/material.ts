import * as THREE from 'three';

export const assetUrl = (f: string) => `${import.meta.env.BASE_URL}monsters/${f}`;
export const sharedUniforms = {
  uTime: { value: 0 }, uNoise: { value: null as THREE.Texture | null },
  /** rgb: character fill light, a: strength of the edge light. Both in scene-linear units. */
  uKey: { value: new THREE.Vector4(0.55, 0.55, 0.55, 0.9) },
};

interface SceneLight { lighting?: { exposure: number; key: number }; uniforms?: { sunColor?: { value: THREE.Color }; skyFill?: { value: THREE.Color } } }
let sceneLight: SceneLight | undefined;
const _k = new THREE.Color(), WHITE = new THREE.Color(1, 1, 1);
const FILL = 0.55, EDGE = 0.9; // brightness on screen; divided by the renderer's exposure
const luma = (r: number, g: number, b: number) => r * 0.2126 + g * 0.7152 + b * 0.0722;

/** Lets the character light follow the renderer's exposure. Harness renderers keep the default. */
export function bindSceneLight(r: unknown) { sceneLight = r as SceneLight; }

function syncSceneLight() {
  const L = sceneLight?.lighting, U = sceneLight?.uniforms;
  if (!L || !U?.sunColor || !U.skyFill) return;
  const sun = U.sunColor.value, sky = U.skyFill.value;
  // Mostly neutral, leaning a little toward the scene's own light so creatures sit in it.
  _k.setRGB(sun.r * 0.08 + sky.r, sun.g * 0.08 + sky.g, sun.b * 0.08 + sky.b);
  const l = Math.max(luma(_k.r, _k.g, _k.b), 1e-3);
  _k.multiplyScalar(1 / l).lerp(WHITE, 0.5);
  const e = Math.min(1.1, Math.sqrt(L.key / 0.1)) / Math.max(L.exposure, 0.2);
  sharedUniforms.uKey.value.set(_k.r * FILL * e, _k.g * FILL * e, _k.b * FILL * e, EDGE * e);
}

/** Brightness of a creature's source albedo, sampled where its mesh uses the texture. `spread` is the log ratio of the 90th to the 10th percentile. */
export interface AlbedoStats { mean: number; spread: number }
let probe: CanvasRenderingContext2D | null = null;
const LIN = Array.from({ length: 256 }, (_, i) => { const v = i / 255; return v <= 0.04045 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); });

export function measureAlbedo(parts: { map: THREE.Texture; geo: THREE.BufferGeometry; color?: THREE.Color }[]): AlbedoStats | undefined {
  const N = 128, lums: number[] = []; let sum = 0;
  try {
    if (!probe) { const c = document.createElement('canvas'); c.width = c.height = N; probe = c.getContext('2d', { willReadFrequently: true }); }
    if (!probe) return undefined;
    const total = parts.reduce((n, p) => n + p.geo.attributes.position.count, 0), step = Math.max(1, Math.floor(total / 4000));
    for (const { map, geo, color } of parts) {
      const uv = geo.attributes.uv; if (!uv || !map.image) continue;
      probe.clearRect(0, 0, N, N); probe.drawImage(map.image as CanvasImageSource, 0, 0, N, N);
      const d = probe.getImageData(0, 0, N, N).data, k = color ?? WHITE;
      for (let i = 0; i < uv.count; i += step) {
        const u = uv.getX(i), v = uv.getY(i);
        const x = Math.min(N - 1, Math.floor((u - Math.floor(u)) * N)), y = Math.min(N - 1, Math.floor((v - Math.floor(v)) * N));
        const j = ((map.flipY ? N - 1 - y : y) * N + x) * 4;
        if (d[j + 3] < 100) continue;
        const l = luma(LIN[d[j]] * k.r, LIN[d[j + 1]] * k.g, LIN[d[j + 2]] * k.b);
        lums.push(l); sum += l;
      }
    }
  } catch { return undefined; }
  if (lums.length < 16) return undefined;
  lums.sort((a, b) => a - b);
  const at = (q: number) => Math.max(lums[Math.floor(q * (lums.length - 1))], 0.004);
  return { mean: Math.max(sum / lums.length, 0.01), spread: Math.log(at(0.9) / at(0.1)) };
}

/** Tileable RGBA noise: r fbm, g fine fbm, b ridged veins, a cells. */
export function initNoise() {
  if (sharedUniforms.uNoise.value) return;
  const N = 256; let s = 1234567; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const oct = (per: number) => { const g = new Float32Array(per * per).map(rnd); return (x: number, y: number) => { const fx = (x / N) * per, fy = (y / N) * per; const i = Math.floor(fx), j = Math.floor(fy); let u = fx - i, v = fy - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v); const G = (a: number, b: number) => g[(a % per) + (b % per) * per]; return (G(i, j) * (1 - u) + G(i + 1, j) * u) * (1 - v) + (G(i, j + 1) * (1 - u) + G(i + 1, j + 1) * u) * v; }; };
  const o = [4, 8, 16, 32, 64].map(oct);
  const fbm = (x: number, y: number, a: number, b: number) => { let t = 0, w = 0, amp = 1; for (let i = a; i < b; i++) { t += o[i]((x + i * 37) % N, (y + i * 91) % N) * amp; w += amp; amp *= 0.5; } return t / w; };
  const data = new Uint8Array(N * N * 4);
  const c8 = (v: number) => Math.max(0, Math.min(255, v * 255));
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const i = (x + y * N) * 4; const a = fbm(x, y, 0, 5), b = fbm(x + 100, y + 50, 2, 5);
    const r = 1 - Math.abs(fbm((x + a * 60) % N, (y + b * 40) % N, 1, 4) * 2 - 1);
    data[i] = c8((a - 0.5) * 2 + 0.5); data[i + 1] = c8((b - 0.5) * 2 + 0.5); data[i + 2] = c8(Math.pow(r, 6)); data[i + 3] = c8((fbm(x + 7, y + 200, 0, 3) - 0.5) * 2.2 + 0.5);
  }
  const t = new THREE.DataTexture(data, N, N); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.needsUpdate = true;
  sharedUniforms.uNoise.value = t;
}

export type DetailKind = 'skin' | 'scale' | 'fur' | 'rock' | 'bark';
const details: Partial<Record<DetailKind, THREE.Texture>> = {};
export async function loadDetails() {
  const L = new THREE.ImageLoader();
  await Promise.all((['skin', 'scale', 'fur', 'rock', 'bark'] as DetailKind[]).map(async (k) => {
    const t = new THREE.Texture(await L.loadAsync(assetUrl(`detail/${k}.webp`)));
    t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; t.needsUpdate = true; details[k] = t;
  }));
}

export interface SkinLook {
  detail?: DetailKind;
  detailAmt?: number;
  detailScale?: number;
  grime?: number;
  tint?: number; // multiplies albedo
  hue?: number; // radians
  sat?: number; // relative to the graded palette
  gain?: number; // relative to `value`
  value?: number; // mean linear albedo after grading
  pal?: [number, number]; // hues for the dark and light parts of the texture
  palAmt?: number; // 0 keeps the texture's own hues, 1 replaces them
  chroma?: number; // saturation of the graded palette
  marks?: number; // darker saddle and brindle stripes for plainly colored coats
  edge?: number; // multiplier on the edge light
  wet?: number; // clearcoat 0..1
  sss?: number; // subsurface warmth color
  sssAmt?: number;
  glow?: number; // emissive accent color
  glowAmt?: number; // accent in crevices / bright texels
  glowMode?: 0 | 1 | 2; // 0 none, 1 veins in dark crevices, 2 saturated bright texels
  rim?: number;
  rimAmt?: number;
  rough?: number;
  bruise?: number; // mottled discoloration color
  bruiseAmt?: number;
  ext?: number; // color multiplied into hands, feet and tail tips
  extAmt?: number;
  wetPatch?: number; // 0 even sheen .. 1 distinct wet patches
  coat?: number; // triplanar scanned overgrowth amount (moss, barnacle, frost)
  coatCol?: number;
  double?: boolean;
}

export interface SkinMaps {
  map: THREE.Texture | null; normalMap: THREE.Texture | null; roughnessMap: THREE.Texture | null;
  /** Absent for eyes, mouths and untextured parts, which keep their own colors. */
  stats?: AlbedoStats;
  /** Set for imported glTF meshes: maps object space into normalized model space. */
  imported?: { xf: THREE.Matrix4; color: THREE.Color; roughness: number; metalness: number; alphaTest: number; side: THREE.Side; aoMap: THREE.Texture | null };
}

export interface SkinUniforms {
  uGrade: { value: THREE.Vector4 }; // hue, sat, gain, glowMode
  uTint: { value: THREE.Color };
  uGlow: { value: THREE.Color };
  uGlowAmt: { value: number };
  uSss: { value: THREE.Vector4 };
  uFlash: { value: THREE.Vector4 };
  uStatus: { value: THREE.Vector4 }; // burn, frost, shock, dissolve
  uRim: { value: THREE.Vector4 };
  uFade: { value: number };
  uSeed: { value: number };
  uDissolveCol: { value: THREE.Color };
  uAura: { value: THREE.Vector4 };
  uDetail: { value: THREE.Texture | null };
  uDet: { value: THREE.Vector4 };
  uBruise: { value: THREE.Vector4 };
  uExt: { value: THREE.Vector4 };
  uCoat: { value: THREE.Vector4 };
  uWet: { value: THREE.Vector2 };
  uXf: { value: THREE.Matrix4 };
  uNorm: { value: THREE.Vector4 }; // source mean, target mean, contrast exponent, chroma
  uPalLo: { value: THREE.Vector4 }; // rgb hue, a amount
  uPalHi: { value: THREE.Vector4 }; // rgb hue, a markings
  uEdge: { value: number };
}

const VERT_PARS = '#ifndef IMPORTED\nattribute vec3 aOcc;\n#endif\nuniform mat4 uXf; varying vec3 vOP; varying vec3 vON; varying vec3 vOcc;';
const FRAG_PARS = /* glsl */ `
uniform sampler2D uNoise; uniform float uTime; uniform vec4 uGrade; uniform vec3 uTint; uniform vec3 uGlow; uniform float uGlowAmt; uniform vec4 uSss;
uniform vec4 uFlash; uniform vec4 uStatus; uniform vec4 uRim; uniform float uFade; uniform float uSeed; uniform vec3 uDissolveCol; uniform vec4 uAura; uniform sampler2D uDetail; uniform vec4 uDet; uniform vec4 uBruise; uniform vec4 uExt; uniform vec4 uCoat; uniform vec2 uWet; uniform vec4 uNorm; uniform vec4 uPalLo; uniform vec4 uPalHi; uniform float uEdge; uniform vec4 uKey;
const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
varying vec3 vOP; varying vec3 vON; varying vec3 vOcc;
vec4 nz(vec3 p) { vec3 w = abs(normalize(vON)) + 0.001; w *= w; w /= w.x + w.y + w.z; return texture2D(uNoise, p.zy) * w.x + texture2D(uNoise, p.xz) * w.y + texture2D(uNoise, p.xy) * w.z; }
vec3 hueRot(vec3 c, float a) { const vec3 k = vec3(0.57735); float s = sin(a), co = cos(a); return c * co + cross(k, c) * s + k * dot(k, c) * (1.0 - co); }
`;
const FRAG_MAIN = /* glsl */ `
vec3 np = vOP * 0.9 + uSeed;
vec4 n1 = nz(np);
float dis = 1.0;
if (uStatus.w > 0.0) { dis = n1.r * 0.7 + n1.g * 0.3 - uStatus.w * 1.15 + 0.08; if (dis < 0.0) discard; }
if (uFade < 0.999) { float ign = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715)))); if (ign > uFade) discard; }
vec3 alb = diffuseColor.rgb;
float lum = dot(alb, vec3(0.299, 0.587, 0.114));
vec3 emis = vec3(0.0);
if (uGrade.w > 0.5) {
  float pulse = 0.75 + 0.25 * sin(uTime * 2.0 + n1.r * 8.0);
  if (uGrade.w < 1.5) emis = uGlow * smoothstep(0.35, 0.9, n1.b) * smoothstep(0.45, 0.7, n1.a) * (1.0 - smoothstep(0.05, 0.4, lum));
  else { float mx = max(alb.r, max(alb.g, alb.b)), mn = min(alb.r, min(alb.g, alb.b)); emis = alb * uGlow * smoothstep(0.35, 0.8, (mx - mn) / (mx + 0.001)) * smoothstep(0.08, 0.4, mx); }
  emis *= uGlowAmt * pulse;
}
if (uNorm.x > 0.0) {
  // Lift the texture to a readable mean value and give it a palette that separates from pavement.
  float l0 = dot(alb, LUMA), rel = pow(max(l0, 0.002) / uNorm.x, uNorm.z);
  vec3 own = min(alb / max(l0, 0.004), vec3(3.0));
  own = mix(vec3(1.0), own, smoothstep(0.002, 0.012, l0));
  if (uPalHi.a > 0.0) {
    float saddle = smoothstep(-0.1, 0.6, normalize(vON).y + (n1.r - 0.5) * 0.8);
    float stripe = smoothstep(0.2, 0.8, sin(vOP.z * 16.0 + n1.a * 7.0 + n1.r * 3.0)) * smoothstep(0.35, 0.6, n1.a);
    rel *= mix(1.0, mix(1.3, 0.45, saddle) * (1.0 - 0.5 * stripe * (1.0 - saddle)), uPalHi.a);
  }
  vec3 pal = mix(uPalLo.rgb, uPalHi.rgb, smoothstep(-1.0, 1.0, log2(rel)));
  vec3 ch = max(mix(vec3(1.0), mix(own, pal, uPalLo.a), uNorm.w * 1.05), 0.0);
  float v = uNorm.y * rel;
  v = v < 0.45 ? v : 0.45 + 0.35 * (1.0 - exp(-(v - 0.45) / 0.35));
  alb = ch * v;
  lum = v;
}
if (uGrade.x != 0.0) alb = max(hueRot(alb, uGrade.x), 0.0);
alb = max(mix(vec3(dot(alb, LUMA)), alb, uGrade.y), 0.0) * uGrade.z * uTint;
// macro warm/cool drift, micro detail, ground grime
float occ = mix(0.5, 1.0, vOcc.x);
vec3 on = normalize(vON); vec3 tw = pow(abs(on), vec3(4.0)); tw /= tw.x + tw.y + tw.z;
vec3 dp = vOP * uDet.y;
vec3 dX = texture2D(uDetail, dp.zy).rgb, dY = texture2D(uDetail, dp.xz).rgb, dZ = texture2D(uDetail, dp.xy).rgb;
float dh = dX.b * tw.x + dY.b * tw.y + dZ.b * tw.z;
float warm = n1.a * 2.0 - 1.0;
alb *= mix(vec3(0.9, 0.98, 1.08), vec3(1.1, 0.99, 0.88), warm * 0.5 + 0.5) * (0.88 + 0.24 * n1.r);
vec4 n2 = nz(vOP * (1.7 / max(uDet.w, 1.0)) * 1.4 + uSeed * 1.7 + 0.31);
// bruising: soft blotches with a sallow halo and faint veins
float bm = n2.r * 0.75 + n2.g * 0.25 + (1.0 - vOcc.x) * 0.25;
float bruise = smoothstep(0.56, 0.78, bm) * uBruise.a;
float halo = smoothstep(0.46, 0.6, bm) * (1.0 - smoothstep(0.6, 0.75, bm)) * uBruise.a;
alb *= mix(vec3(1.0), vec3(1.02, 0.98, 0.78), halo * 0.6);
alb *= mix(vec3(1.0), uBruise.rgb, bruise * 0.6);
alb *= mix(vec3(1.0), uBruise.rgb * 0.8, smoothstep(0.5, 0.95, n2.b) * smoothstep(0.4, 0.6, bm) * uBruise.a * 0.5);
// darker extremities
float ex = smoothstep(0.1, 0.95, vOcc.z + (n2.g - 0.5) * 0.35) * uExt.a * 0.7;
alb *= mix(vec3(1.0), uExt.rgb, ex);
// overgrowth settling on upward faces
float coat = 0.0;
if (uCoat.a > 0.0) { float cm = n2.r * 0.45 + n2.g * 0.3 + on.y * 0.3 + (dh - 0.5) * 0.5 + uCoat.a * 0.3; coat = smoothstep(0.6, 0.95, cm) * uCoat.a; alb = mix(alb, uCoat.rgb * (0.3 + 1.6 * lum) * (0.6 + 0.8 * dh), coat); }
// wet patches: darker, slightly richer albedo under a glossy film
float wm = smoothstep(0.42, 0.62, n1.r * 0.6 + n2.a * 0.4 + (1.0 - vOcc.x) * 0.3 - 0.05);
float wetM = mix(1.0, wm, uWet.y) * (1.0 - coat);
alb *= mix(1.0, 0.85, wm * uWet.y * uWet.x);
alb *= mix(1.0, 0.88 + 0.24 * dh, uDet.x);
alb = mix(alb, alb * vec3(0.8, 0.7, 0.66), (1.0 - vOcc.x) * 0.5);
float grime = (1.0 - smoothstep(0.0, 0.22, vOP.y / uDet.w + (n1.r - 0.5) * 0.12)) * uDet.z;
alb = mix(alb, vec3(0.09, 0.075, 0.06) * (0.6 + dh), grime * 0.35);
alb = min(alb, vec3(0.95));
float roughMul = 1.0; float roughAdd = (n1.g - 0.5) * 0.15 + (0.5 - dh) * 0.2 * uDet.x + grime * 0.2 + coat * 0.3 - wm * uWet.y * uWet.x * 0.3;
if (uStatus.x > 0.0) {
  vec4 fm = nz(vOP * 1.6 - vec3(0.0, uTime * 0.6, 0.0));
  float ch = smoothstep(0.3, 0.7, fm.r * 0.6 + n1.r * 0.5) * uStatus.x;
  alb = mix(alb, vec3(0.02, 0.017, 0.015), ch * 0.85);
  emis += vec3(5.0, 1.3, 0.15) * smoothstep(0.62, 0.9, fm.g * 0.6 + n1.b * 0.6 + fm.r * 0.3) * uStatus.x;
}
if (uStatus.y > 0.0) {
  float up = clamp(normalize(vON).y * 0.5 + 0.5, 0.0, 1.0);
  float fr = smoothstep(0.75 - uStatus.y * 0.6, 1.0 - uStatus.y * 0.5, n1.r * 0.5 + n1.g * 0.3 + up * 0.4);
  alb = mix(alb, vec3(0.62, 0.74, 0.85) * (0.6 + lum), fr * 0.85);
  roughAdd -= fr * 0.3; emis *= 1.0 - fr * 0.7;
}
if (uStatus.z > 0.0) {
  float tk = floor(uTime * 20.0); float fl = step(0.35, fract(sin(tk * 12.9898 + uSeed) * 43758.5));
  vec4 sm = nz(vOP * 1.3 + tk * 0.37);
  emis += vec3(1.5, 2.6, 6.0) * smoothstep(0.55, 0.95, sm.b) * uStatus.z * fl;
}
diffuseColor.rgb = alb;
`;
const FRAG_LIGHT = /* glsl */ `
{
  vec3 vd = normalize(vViewPosition);
  float ndv = saturate(dot(normal, vd));
  float fres = pow(1.0 - ndv, 3.0);
  // subsurface approximation: warm wrap light bleeding past the terminator
  reflectedLight.indirectDiffuse *= occ; reflectedLight.indirectSpecular *= occ * occ;
  reflectedLight.directDiffuse *= mix(0.7, 1.0, occ); reflectedLight.directSpecular *= occ;
  #ifdef USE_CLEARCOAT
  clearcoatSpecularIndirect *= occ; clearcoatSpecularDirect *= occ;
  #endif
  #if NUM_SUN_LIGHTS > 0
  #define SUNL sunLights[0]
  #elif NUM_DIR_LIGHTS > 0
  #define SUNL directionalLights[0]
  #endif
  #ifdef SUNL
  if (uSss.a > 0.0) {
    vec3 L = SUNL.direction; float nl = dot(nonPerturbedNormal, L);
    float wrap = saturate((nl + 0.5) / 1.5) - saturate(nl);
    float back = pow(saturate(dot(vd, -normalize(L + nonPerturbedNormal * 0.5))), 4.0);
    reflectedLight.directDiffuse += SUNL.color * uSss.rgb * (alb + 0.02) * (wrap * 0.3 * occ + back * (0.06 + vOcc.y * 0.8)) * uSss.a;
  }
  #endif
  reflectedLight.indirectDiffuse += reflectedLight.indirectDiffuse * uSss.rgb * uSss.a * 0.12;
  {
    // Character light: a soft key from over the viewer's shoulder that fills in only what the scene leaves dark.
    vec3 base = material.diffuseContribution;
    float bl = max(dot(base, LUMA), 0.02);
    float have = dot(reflectedLight.directDiffuse + reflectedLight.indirectDiffuse, LUMA) / bl;
    float want = dot(uKey.rgb, LUMA);
    vec3 up = normalize((viewMatrix * vec4(0.0, 1.0, 0.0, 0.0)).xyz);
    vec3 kd = normalize(vec3(-0.7, 0.0, 0.45) + up * 0.9);
    float key = 0.15 + 1.25 * pow(saturate(dot(normal, kd) * 0.75 + 0.25), 1.5);
    float ao = mix(0.45, 1.0, vOcc.x) * mix(0.7, 1.0, smoothstep(0.0, 0.4, vOP.y / uDet.w));
    #ifdef USE_AOMAP
    ao *= mix(0.6, 1.0, texture2D(aoMap, vAoMapUv).r);
    #endif
    // Soft maximum: adds light in shade and fades out where the sun already reaches.
    float goal = want * key * ao;
    float need = sqrt(have * have + goal * goal) - have;
    vec3 kc = uKey.rgb / max(dot(uKey.rgb, LUMA), 1e-4);
    reflectedLight.indirectDiffuse += base * kc * need;
    // In full sun, deepen and enrich the color so pale hides don't merge with bright pavement.
    float sunny = smoothstep(want * 0.6, want * 1.6, have) * step(0.001, uNorm.x);
    vec3 dd = reflectedLight.directDiffuse;
    reflectedLight.directDiffuse = mix(dd, max(mix(vec3(dot(dd, LUMA)), dd, 1.3), 0.0) * 0.76, sunny);
    // Edge light from above and behind, carried by the surface's own color.
    vec3 en = normalize(mix(nonPerturbedNormal, normal, 0.35));
    float graze = 1.0 - saturate(dot(en, vd));
    float far = smoothstep(8.0, 45.0, vViewPosition.z);
    float edge = pow(graze, mix(2.8, 1.8, far));
    float side = saturate(dot(en, normalize(up + vec3(0.7, 0.0, -0.2))) * 0.8 + 0.4);
    vec3 ec = mix(vec3(1.0), base / bl, 0.4) * (0.3 + 1.6 * bl);
    float shade = 1.0 - 0.7 * smoothstep(want * 0.8, want * 1.8, have);
    reflectedLight.indirectSpecular += ec * kc * edge * side * ao * shade * uKey.a * uEdge * mix(0.8, 1.3, far);
  }
  totalEmissiveRadiance += emis;
  totalEmissiveRadiance += uRim.rgb * uRim.a * fres;
  if (uAura.a > 0.0) totalEmissiveRadiance += uAura.rgb * uAura.a * (fres * 1.6 + 0.25 * smoothstep(0.5, 0.9, n1.b) * (0.6 + 0.4 * sin(uTime * 3.0 + vOP.y * 6.0)));
  totalEmissiveRadiance += uFlash.rgb * uFlash.a * (0.15 + fres * 1.2);
  if (uStatus.w > 0.0) totalEmissiveRadiance += uDissolveCol * (1.0 - smoothstep(0.0, 0.07, dis)) * 5.0;
}
`;

const FRAG_NORMAL = /* glsl */ `
{
  // derivative bump from the scanned micro height, stable under skinning
  vec3 dpx = dFdx(-vViewPosition), dpy = dFdy(-vViewPosition);
  float hx = dFdx(dh), hy = dFdy(dh);
  vec3 r1 = cross(dpy, normal), r2 = cross(normal, dpx);
  float det = dot(dpx, r1);
  float fade = 1.0 - smoothstep(0.004, 0.02, length(fwidth(vOP)) * uDet.y * 0.25);
  float ws = length(dpx) / max(length(dFdx(vOP)), 1e-6);
  vec3 g = sign(det) * (hx * r1 + hy * r2);
  normal = normalize(abs(det) * normal - g * (0.012 / uDet.y) * uDet.x * fade * 2.5 * min(ws, 8.0));
}
`;

export function makeSkin(maps: SkinMaps, look: SkinLook, low = false, height = 2) {
  const col = (c: number) => new THREE.Color(c);
  const v4 = (c: number, a: number) => { const k = col(c); return new THREE.Vector4(k.r, k.g, k.b, a); };
  const sss = col(look.sss ?? 0xff5a3a), rim = col(look.rim ?? 0x8090a0);
  const st = maps.stats;
  const hueOf = (c: number) => { const k = col(c); k.multiplyScalar(1 / Math.max(luma(k.r, k.g, k.b), 1e-3)); return new THREE.Vector3(k.r, k.g, k.b); };
  const lo = hueOf(look.pal?.[0] ?? 0xffffff), hi = hueOf(look.pal?.[1] ?? 0xffffff);
  // Variants and affixes scale brightness and saturation; keep both inside a readable range.
  const gain = Math.min(1.6, Math.max(0.55, look.gain ?? 1));
  const sat = Math.max(0.6, look.sat ?? 1);
  const contrast = st ? Math.min(1.8, Math.max(0.8, 2.1 / Math.max(st.spread, 0.3))) : 1;
  const u: SkinUniforms = {
    uGrade: { value: new THREE.Vector4(look.hue ?? 0, sat, gain, look.glowMode ?? 0) },
    uTint: { value: col(look.tint ?? 0xffffff) },
    uGlow: { value: col(look.glow ?? 0xffffff) },
    uGlowAmt: { value: look.glowAmt ?? 1 },
    uSss: { value: new THREE.Vector4(sss.r, sss.g, sss.b, look.sssAmt ?? 0.6) },
    uFlash: { value: new THREE.Vector4(1, 1, 1, 0) },
    uStatus: { value: new THREE.Vector4(0, 0, 0, 0) },
    uRim: { value: new THREE.Vector4(rim.r, rim.g, rim.b, look.rimAmt ?? 0.05) },
    uFade: { value: 1 },
    uSeed: { value: Math.random() * 10 },
    uDissolveCol: { value: col(look.glow ?? 0xff7a30) },
    uAura: { value: new THREE.Vector4(0, 0, 0, 0) },
    uDetail: { value: details[look.detail ?? 'skin'] ?? sharedUniforms.uNoise.value },
    uDet: { value: new THREE.Vector4(low ? 0 : look.detailAmt ?? 0.5, look.detailScale ?? 5, look.grime ?? 0.6, height) },
    uBruise: { value: v4(look.bruise ?? 0x8a4a6a, look.bruiseAmt ?? 0) },
    uExt: { value: v4(look.ext ?? 0x6a5048, look.extAmt ?? 0.6) },
    uCoat: { value: v4(look.coatCol ?? 0x4a5a28, look.coat ?? 0) },
    uWet: { value: new THREE.Vector2(look.wet ?? 0, look.wetPatch ?? 0.7) },
    uXf: { value: maps.imported?.xf ?? new THREE.Matrix4() },
    uNorm: { value: st ? new THREE.Vector4(st.mean, look.value ?? 0.2, contrast, look.chroma ?? 1) : new THREE.Vector4() },
    uPalLo: { value: new THREE.Vector4(lo.x, lo.y, lo.z, look.pal ? look.palAmt ?? 0.6 : 0) },
    uPalHi: { value: new THREE.Vector4(hi.x, hi.y, hi.z, look.marks ?? 0) },
    uEdge: { value: look.edge ?? 1 },
  };
  const im = maps.imported;
  const base: THREE.MeshStandardMaterialParameters = { map: maps.map, normalMap: maps.normalMap, roughnessMap: maps.roughnessMap, roughness: look.rough ?? 1, metalness: 0, side: look.double ? THREE.DoubleSide : THREE.FrontSide };
  if (im) Object.assign(base, { color: im.color, roughness: Math.max(0.3, im.roughness) * (look.rough ?? 1), metalness: Math.min(im.metalness, 0.25), metalnessMap: maps.roughnessMap, alphaTest: im.alphaTest, side: im.side, aoMap: im.aoMap });
  const wet = look.wet ?? 0;
  const mat: THREE.MeshStandardMaterial = !low && wet > 0 ? new THREE.MeshPhysicalMaterial({ ...base, clearcoat: wet, clearcoatRoughness: 0.16 }) : new THREE.MeshStandardMaterial(base);
  if (im) mat.defines = { ...(mat.defines || {}), IMPORTED: '' };
  mat.onBeforeRender = syncSceneLight;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, sharedUniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n#ifdef IMPORTED\nvOP = (uXf * vec4(position, 1.0)).xyz; vON = normalize(mat3(uXf) * normal); vOcc = vec3(1.0, 0.15, 1.0 - smoothstep(0.0, 0.45, vOP.y));\n#else\nvOP = position; vON = normal; vOcc = aOcc;\n#endif');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', '#include <common>\n' + FRAG_PARS)
      .replace('#include <color_fragment>', FRAG_MAIN)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = clamp(roughnessFactor * roughMul + roughAdd, 0.08, 1.0);')
      .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + FRAG_NORMAL)
      .replace('#include <clearcoat_normal_fragment_maps>', '#include <clearcoat_normal_fragment_maps>\n#ifdef USE_CLEARCOAT\nclearcoatNormal = normalize(mix(nonPerturbedNormal, normal, 0.7));\n#endif')
      .replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= wetM * (0.6 + 0.4 * smoothstep(0.3, 0.7, dh));\n#endif')
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\n' + FRAG_LIGHT);
  };
  mat.customProgramCacheKey = () => (im ? 'mskin3i' : 'mskin3');
  return { mat, u };
}
