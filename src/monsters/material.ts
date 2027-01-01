import * as THREE from 'three';

export const assetUrl = (f: string) => `${import.meta.env.BASE_URL}monsters/${f}`;
export const sharedUniforms = { uTime: { value: 0 }, uNoise: { value: null as THREE.Texture | null } };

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
  sat?: number;
  gain?: number;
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
  emit?: number; // strength of the baked emissive map
  emitCol?: number; // recolors the baked emissive map
  pulse?: number; // 0..1 breathing of the emissive map
  irid?: number; // iridescence, masked by the metalness channel
  coatRough?: number; // clearcoat roughness
  baked?: boolean; // set once the look already includes the model's baked look
}

export interface SkinMaps {
  map: THREE.Texture | null; normalMap: THREE.Texture | null; roughnessMap: THREE.Texture | null;
  emissiveMap?: THREE.Texture | null; metal?: boolean;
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
  uEmit: { value: THREE.Vector4 }; // recolor rgb, pulse
}

const VERT_PARS = '#ifndef IMPORTED\nattribute vec3 aOcc;\n#endif\nuniform mat4 uXf; varying vec3 vOP; varying vec3 vON; varying vec3 vOcc;';
const FRAG_PARS = /* glsl */ `
uniform sampler2D uNoise; uniform float uTime; uniform vec4 uGrade; uniform vec3 uTint; uniform vec3 uGlow; uniform float uGlowAmt; uniform vec4 uSss;
uniform vec4 uFlash; uniform vec4 uStatus; uniform vec4 uRim; uniform float uFade; uniform float uSeed; uniform vec3 uDissolveCol; uniform vec4 uAura; uniform sampler2D uDetail; uniform vec4 uDet; uniform vec4 uBruise; uniform vec4 uExt; uniform vec4 uCoat; uniform vec2 uWet; uniform vec4 uEmit;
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
if (uGrade.x != 0.0) alb = max(hueRot(alb, uGrade.x), 0.0);
alb = max(mix(vec3(lum), alb, uGrade.y), 0.0) * uGrade.z * uTint;
// macro warm/cool drift, micro detail, ground grime
float occ = mix(0.35, 1.0, vOcc.x);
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
alb *= mix(vec3(1.0), uBruise.rgb, bruise);
alb *= mix(vec3(1.0), uBruise.rgb * 0.8, smoothstep(0.5, 0.95, n2.b) * smoothstep(0.4, 0.6, bm) * uBruise.a * 0.5);
// darker extremities
float ex = smoothstep(0.1, 0.95, vOcc.z + (n2.g - 0.5) * 0.35) * uExt.a;
alb *= mix(vec3(1.0), uExt.rgb, ex);
// overgrowth settling on upward faces
float coat = 0.0;
if (uCoat.a > 0.0) { float cm = n2.r * 0.45 + n2.g * 0.3 + on.y * 0.3 + (dh - 0.5) * 0.5 + uCoat.a * 0.3; coat = smoothstep(0.6, 0.95, cm) * uCoat.a; alb = mix(alb, uCoat.rgb * (0.25 + 1.5 * lum) * (0.5 + dh), coat); }
// wet patches: darker, slightly richer albedo under a glossy film
float wm = smoothstep(0.42, 0.62, n1.r * 0.6 + n2.a * 0.4 + (1.0 - vOcc.x) * 0.3 - 0.05);
float wetM = mix(1.0, wm, uWet.y) * (1.0 - coat);
alb *= mix(1.0, 0.72, wm * uWet.y * uWet.x);
alb *= mix(1.0, 0.88 + 0.24 * dh, uDet.x);
alb = mix(alb, alb * vec3(0.8, 0.7, 0.66), (1.0 - vOcc.x) * 0.5);
float grime = (1.0 - smoothstep(0.0, 0.22, vOP.y / uDet.w + (n1.r - 0.5) * 0.12)) * uDet.z;
alb = mix(alb, vec3(0.09, 0.075, 0.06) * (0.6 + dh), grime * 0.55);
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
    reflectedLight.directDiffuse += SUNL.color * uSss.rgb * (alb + 0.02) * (wrap * 0.5 * occ + back * (0.1 + vOcc.y * 1.6)) * uSss.a;
  }
  #endif
  reflectedLight.indirectDiffuse += reflectedLight.indirectDiffuse * uSss.rgb * uSss.a * 0.12;
  #ifdef USE_EMISSIVEMAP
  if (uEmit.r + uEmit.g + uEmit.b > 0.0) totalEmissiveRadiance = uEmit.rgb * max(totalEmissiveRadiance.r, max(totalEmissiveRadiance.g, totalEmissiveRadiance.b));
  totalEmissiveRadiance *= (1.0 - uEmit.a * (0.5 + 0.5 * sin(uTime * 2.4 + n1.r * 9.0 + uSeed))) * (1.0 - uStatus.y * 0.7) * (1.0 - uStatus.x * 0.5);
  #endif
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
  const u: SkinUniforms = {
    uGrade: { value: new THREE.Vector4(look.hue ?? 0, look.sat ?? 1, look.gain ?? 1, look.glowMode ?? 0) },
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
    uEmit: { value: v4(look.emitCol ?? 0, look.pulse ?? 0.2) },
  };
  const im = maps.imported;
  const base: THREE.MeshStandardMaterialParameters = { map: maps.map, normalMap: maps.normalMap, roughnessMap: maps.roughnessMap, roughness: look.rough ?? 1, metalness: 0, side: look.double ? THREE.DoubleSide : THREE.FrontSide };
  if (im) Object.assign(base, { color: im.color, roughness: Math.max(0.3, im.roughness) * (look.rough ?? 1), metalness: Math.min(im.metalness, 0.5), metalnessMap: maps.roughnessMap, alphaTest: im.alphaTest, side: im.side, aoMap: im.aoMap });
  if (maps.metal) Object.assign(base, { metalness: 1, metalnessMap: maps.roughnessMap });
  if (maps.emissiveMap) Object.assign(base, { emissive: 0xffffff, emissiveMap: maps.emissiveMap, emissiveIntensity: look.emit ?? 2 });
  const wet = look.wet ?? 0, irid = look.irid ?? 0;
  const mat: THREE.MeshStandardMaterial = !low && (wet > 0 || irid > 0)
    ? new THREE.MeshPhysicalMaterial({ ...base, clearcoat: wet, clearcoatRoughness: look.coatRough ?? 0.16, ...(irid > 0 ? { iridescence: irid, iridescenceIOR: 1.6, iridescenceThicknessMinimum: 200, iridescenceThicknessMaximum: 600, iridescenceMap: maps.roughnessMap } : {}) })
    : new THREE.MeshStandardMaterial(base);
  if (im) mat.defines = { ...(mat.defines || {}), IMPORTED: '' };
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
  mat.customProgramCacheKey = () => (im ? 'mskin2i' : 'mskin2');
  return { mat, u };
}
