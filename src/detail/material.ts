import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { LAYER_COUNT, LAYER_SCALE, NATURAL } from './geo';

const url = (f: string) => import.meta.env.BASE_URL + 'detail/' + f;

async function bitmap(f: string) {
  const r = await fetch(url(f));
  if (!r.ok) throw new Error(`detail: missing ${f}`);
  return createImageBitmap(await r.blob(), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
}

function finish(t: THREE.DataArrayTexture, srgb: boolean, aniso: number) {
  t.format = THREE.RGBAFormat; t.type = THREE.UnsignedByteType;
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true; t.anisotropy = aniso; t.needsUpdate = true;
  t.onUpdate = () => { (t.image as any).data = null; };
  return t;
}

async function loadArray(f: string, size: number, srgb: boolean, aniso: number) {
  const bm = await bitmap(f);
  const cv = new OffscreenCanvas(size, size), g = cv.getContext('2d', { willReadFrequently: true })!;
  g.imageSmoothingQuality = 'high';
  const data = new Uint8Array(size * size * 4 * LAYER_COUNT), s = bm.width / 4;
  for (let i = 0; i < LAYER_COUNT; i++) {
    g.drawImage(bm, (i % 4) * s, Math.floor(i / 4) * s, s, s, 0, 0, size, size);
    data.set(g.getImageData(0, 0, size, size).data, i * size * size * 4);
  }
  bm.close();
  return finish(new THREE.DataArrayTexture(data, size, size, LAYER_COUNT), srgb, aniso);
}

function flatArray(r: number, g: number, b: number, srgb: boolean) {
  const d = new Uint8Array(4 * LAYER_COUNT);
  for (let i = 0; i < LAYER_COUNT; i++) d.set([r, g, b, 255], i * 4);
  return finish(new THREE.DataArrayTexture(d, 1, 1, LAYER_COUNT), srgb, 1);
}

export interface DetailMaterial { make(look: THREE.Texture | null): THREE.MeshStandardMaterial; u: Record<string, { value: any }>; dispose(): void }

const VHEAD = /* glsl */ `
attribute vec4 aCol; attribute vec4 aMat;
#ifdef USE_BATCHING
uniform highp sampler2D tDLook;
vec4 dLook(int i) { int w = textureSize(tDLook, 0).x; return texelFetch(tDLook, ivec2(i % w, i / w), 0); }
#else
attribute vec4 iA; attribute vec4 iB; attribute vec4 iC;
#endif
uniform vec2 uLayer[${LAYER_COUNT}];
varying vec3 vDW; varying vec3 vDN; varying vec2 vDUv; varying vec4 vDCol; varying vec3 vDAlt;
flat varying vec4 vDMat; flat varying vec4 vDInst;
`;

// iA: rgb tint A, w layer for wall surfaces. iB: rgb tint B, w variant. iC: x seed, y cull range, z wear, w spawn time.
const VMAIN = /* glsl */ `
{
  mat4 dM = modelMatrix * dI;
  vec3 dS = vec3(length(dM[0].xyz), length(dM[1].xyz), length(dM[2].xyz));
  int mode = int(aMat.y + .5);
  float layer = aMat.x;
  vec3 col = pow(aCol.rgb, vec3(2.2));
  if (mode == 1 || mode == 3 || mode == 5 || mode == 11 || mode == 12 || mode == 13 || mode == 16) col *= iA.rgb;
  if (mode == 2 || mode == 14 || mode == 17) col *= iB.rgb;
  if (mode == 3) layer = iA.w;
  if (mode == 12) { layer = fract(iC.x * 7.31) < .35 ? 20. : 19.; }
  vec3 sp = position * dS;
  vec3 ln = normalize(normal / dS);
  vec2 duv = uv;
  if (mode <= 3 || mode == 11 || mode == 10) {
    vec3 T = abs(ln.y) > .92 ? normalize(vec3(1., 0., 0.) - ln * ln.x) : normalize(cross(vec3(0., 1., 0.), ln));
    vec3 B = cross(ln, T);
    duv = vec2(dot(sp, T), dot(sp, B));
    if (mode <= 3) duv = duv * uLayer[int(layer + .5)].x + iC.x * 13.7;
  }
  vDUv = duv; vDCol = vec4(col, aCol.a); vDAlt = iB.rgb;
  vDMat = vec4(layer, float(mode), aMat.z / 255., aMat.w / 255.);
  vDInst = vec4(iC.x, iB.w, iC.z, dS.x);
  vDW = (dM * vec4(transformed, 1.)).xyz;
  vDN = normalize(mat3(dM) * (normal / (dS * dS)));
}
`;

const VBEGIN = /* glsl */ `
mat4 dI = mat4(1.);
#ifdef USE_BATCHING
dI = batchingMatrix;
int dIdx = int(getIndirectIndex(gl_DrawID)) * 3;
vec4 iA = dLook(dIdx), iB = dLook(dIdx + 1), iC = dLook(dIdx + 2);
#endif
#ifdef USE_INSTANCING
dI = instanceMatrix;
#endif
{
  // Grow in from the wall or roof at the edge of the streaming range and when first shown.
  vec3 o = (modelMatrix * dI[3]).xyz;
  float d = distance(o, cameraPosition);
  float k = iC.y > 0. ? 1. - smoothstep(iC.y * .86, iC.y, d) : 1.;
  k *= clamp((uClock - iC.w) * 2.5, 0., 1.);
  transformed.yz *= k;
}
`;

const FHEAD = /* glsl */ `
precision highp sampler2DArray;
uniform sampler2DArray tDAlb, tDData;
uniform sampler2D tDSign, tDMask, tDLeaf, tDLeafMask;
uniform vec2 uLayer[${LAYER_COUNT}];
uniform float uDTime, uDNight, uDGlow;
uniform vec3 uDFog, uDSun;
varying vec3 vDW; varying vec3 vDN; varying vec2 vDUv; varying vec4 vDCol; varying vec3 vDAlt;
flat varying vec4 vDMat; flat varying vec4 vDInst;
float dH(float p) { p = fract(p * .1031); p *= p + 33.33; p *= p + p; return fract(p); }
float dLum(vec3 c) { return dot(c, vec3(.2126, .7152, .0722)); }
vec3 dGrime(vec2 p) { return sqrt(texture(tDAlb, vec3(p.x, -p.y, 22.)).rgb); }
vec3 dWear(vec2 p) { return sqrt(texture(tDAlb, vec3(p.x, -p.y, 31.)).rgb); }
// Sign atlas: 0-15 and 80-95 tall blades, 16-47 and 96-127 small blades, 48-79 fascia strips.
vec2 dSign(float i, vec2 q) {
  q = clamp(q, .01, .99); q.y = 1. - q.y;
  vec2 o, s;
  if (i < 16.) { o = vec2(i * 128., 0.); s = vec2(128., 512.); }
  else if (i < 48.) { i -= 16.; o = vec2(mod(i, 16.) * 128., 512. + floor(i / 16.) * 256.); s = vec2(128., 256.); }
  else if (i < 80.) { i -= 48.; o = vec2(mod(i, 4.) * 512., 1024. + floor(i / 4.) * 128.); s = vec2(512., 128.); }
  else if (i < 96.) { o = vec2((i - 80.) * 128., 2048.); s = vec2(128., 512.); }
  else { i -= 96.; o = vec2(mod(i, 16.) * 128., 2560. + floor(i / 16.) * 256.); s = vec2(128., 256.); }
  return (o + q * s) / vec2(2048., 3072.);
}
vec3 dSky(vec3 r) {
  float y = max(r.y, 0.);
  vec3 c = mix(uDFog, mix(uDFog * vec3(.42, .62, 1.1), uDFog, .15), pow(y, .4));
  // a band of darker, broken street reflections near the horizon
  float a = atan(r.z, r.x) * 6.;
  float sky = .12 + .3 * dH(floor(a));
  float city = smoothstep(sky + .04, sky - .04, r.y);
  vec3 bld = uDFog * (.16 + .22 * dH(floor(a) + 3.)) * (.7 + .5 * step(.5, fract(r.y * 30.)));
  return mix(c, bld, city * .85);
}
`;

const SURF = /* glsl */ `
vec3 gN = normalize(vDN);
vec3 dV = normalize(cameraPosition - vDW);
float dD = distance(cameraPosition, vDW);
int mode = int(vDMat.y + .5);
float layer = vDMat.x, seed = vDInst.x, variant = vDInst.y;
vec3 sAlb = vDCol.rgb, sN = gN, sEmis = vec3(0.);
float sRough = .7, sMetal = vDMat.z, sAO = vDCol.a, sSpec = 1.;
vec2 uv = vDUv;
vec2 gx = dFdx(uv), gy = dFdy(uv);
vec3 px = dFdx(vDW), py = dFdy(vDW);
vec3 r1 = cross(py, gN), r2 = cross(gN, px);
vec3 T = r1 * gx.x + r2 * gy.x, B = r1 * gx.y + r2 * gy.y;
float inv = inversesqrt(max(max(dot(T, T), dot(B, B)), 1e-20));
T *= inv; B *= inv;
vec2 wp = abs(gN.y) > .7 ? vDW.xz : vec2(vDW.x * .71 + vDW.z * .71, vDW.y);
vec3 gm = dGrime(wp * .11);
float macro = dGrime(wp * .017 + .37).r;
vec3 wm = dWear(wp * .23 + seed * 3.1);
float wear = min(vDInst.z, 1.3);

if (mode == 15) {
  vec2 q = vec2(uv.x, 1. - uv.y);
  // Thicken coverage in the lower mips so distant plants keep their mass.
  float lod = log2(max(max(length(gx), length(gy)) * 1024., 1.));
  if (texture(tDLeafMask, q).r * (1. + lod * .25) < .5) discard;
  vec3 c = texture(tDLeaf, q).rgb;
  sAlb = mix(vec3(dLum(c)), c, .8) * vDCol.rgb * .8 * (.85 + .3 * fract(seed * 5.3));
  sRough = .6; sSpec = .5;
  sEmis = sAlb * max(dot(-gN, uDSun), 0.) * .25 * (1. - uDNight);
} else if (mode >= 16) {
  // Washing: uv runs 0..1 across the garment, v downward. The layer slot picks a pattern.
  vec2 q = uv * 1.5;
  vec3 tc = textureGrad(tDAlb, vec3(q, 11.), gx * 1.5, gy * 1.5).rgb * 2.;
  vec3 tn = textureGrad(tDData, vec3(q, 11.), gx * 1.5, gy * 1.5).rgb;
  int pat = int(layer + .5);
  float k = 0.;
  if (pat == 1) k = step(.5, fract(uv.y * 7.));
  else if (pat == 2) k = step(abs(uv.y - .82), .035) + step(abs(uv.y - .72), .015);
  else if (pat == 3) k = .5 * step(.5, fract(uv.x * 5.)) + .5 * step(.5, fract(uv.y * 6.));
  else if (pat == 4) k = step(abs(uv.y - .35), .08);
  k *= 1. - smoothstep(.03, .1, max(length(gx), length(gy)));
  sAlb = mix(vDCol.rgb, mix(vDCol.rgb * .55, vec3(.5, .48, .44), pat == 2 || pat == 4 ? .6 : .15), k) * mix(1., tc.r, .8);
  sAlb *= .94 + .1 * gm.r;
  sRough = .92; sSpec = .4;
  vec2 pn = (tn.xy * 2. - 1.) * .6;
  sN = normalize(gN + T * pn.x + B * pn.y);
  sEmis = sAlb * max(dot(-gN, uDSun), 0.) * .3 * (1. - uDNight);
} else if (mode <= 5 || mode == 12 || mode == 14) {
  vec2 q = mode >= 4 ? clamp(uv, .004, .996) : uv;
  vec3 tuv = vec3(q.x, -q.y, layer);
  vec3 tc = textureGrad(tDAlb, tuv, gx, gy).rgb;
  vec3 tn = textureGrad(tDData, tuv, gx, gy).rgb;
  sAlb = tc * uLayer[int(layer + .5)].y * vDCol.rgb;
  sRough = clamp(tn.b * vDMat.w, .08, 1.);
  vec2 pn = (tn.xy * 2. - 1.) * .9;
  sN = normalize(gN + T * pn.x + B * pn.y);
  int li = int(layer + .5);
  bool painted = li == 5 || li == 29 || li == 13;
  // Sun-faded, dusty paint.
  if (mode != 3 && mode != 4 && mode != 12) sAlb = mix(vec3(dLum(sAlb)), sAlb, painted ? .85 : .9) * .9;
  else if (mode == 3) sAlb = mix(vec3(dLum(sAlb)), sAlb, .8) * (li == 6 || li == 7 ? 1. : .85);
  sAlb *= .84 + .28 * macro;
  float leak = smoothstep(.5, .85, wm.g * .6 + gm.g * .45);
  float blot = smoothstep(.55, .9, wm.b);
  vec3 dirt = vec3(.55, .5, .44);
  if (abs(gN.y) < .6) sAlb *= mix(vec3(1.), dirt, clamp(leak * .75 * wear * (.6 + .6 * macro), 0., .8));
  else if (gN.y > 0.) sAlb *= mix(1., .66 + .45 * gm.r, min(wear, 1.));
  sAlb *= mix(vec3(1.), dirt * 1.15, clamp(blot * .5 * wear + (1. - sAO) * .5 * wear, 0., .7));
  sRough = clamp(sRough + (gm.b - .5) * .15 + leak * .1, .08, 1.);
  if (painted) {
    // Flaked paint shows grey primer; faded patches go chalky.
    float fl = smoothstep(.78, .9, wm.r + (wear - .8) * .15) * (li == 13 ? .3 : 1.);
    sAlb = mix(sAlb, vec3(dLum(sAlb)) * 1.25 + .02, smoothstep(.55, .9, gm.r) * .35 * wear);
    sAlb = mix(sAlb, vec3(.13, .115, .1), fl * .7);
    sRough = clamp(mix(sRough, .9, fl), .5, 1.);
  }
  // rust blooms on worn iron
  if (li == 8 || li == 9) {
    float rs = smoothstep(.6, .82, wm.r * .65 + gm.r * .45) * min(wear, 1.);
    sAlb = mix(sAlb, vec3(.16, .07, .035), rs * .6); sMetal *= 1. - rs * .7; sRough = mix(sRough, .85, rs);
  }
} else if (mode == 11) {
  vec2 q = uv / 1.4;
  vec3 tuv = vec3(q.x, -q.y, 11.);
  vec3 tc = textureGrad(tDAlb, tuv, gx / 1.4, gy / 1.4).rgb * 2.;
  vec3 tn = textureGrad(tDData, tuv, gx / 1.4, gy / 1.4).rgb;
  float stripes = step(.5, mod(variant, 2.));
  float sw = uv.x * 1.6, fw = max(fwidth(sw), 1e-3);
  float st = clamp((abs(fract(sw) - .5) - .25) / fw + .5, 0., 1.);
  st = mix(st, .5, smoothstep(.3, .8, fw));
  sAlb = mix(vDCol.rgb, vDAlt, st * stripes) * tc;
  sAlb = mix(vec3(dLum(sAlb)), sAlb, .9);
  // Stitched seams between panels, sun fade and rain streaks.
  float sm = uv.x / 1.1, sfw = max(fwidth(sm), 1e-3);
  float seam = (1. - smoothstep(.004, .012 + sfw, abs(fract(sm) - .5))) * (1. - smoothstep(.03, .12, sfw));
  float lk = smoothstep(.5, .85, wm.g * .6 + gm.g * .45);
  sAlb *= (.8 + .3 * gm.r) * (1. - .3 * seam) * (1. - .35 * lk * wear);
  sAlb = mix(sAlb, sAlb * vec3(.8, .74, .66), smoothstep(.55, .9, wm.b) * .6);
  sRough = .9;
  vec2 pn = (tn.xy * 2. - 1.) * .5;
  sN = normalize(gN + T * pn.x + B * pn.y);
  // light through the cloth
  float through = max(dot(-gN, uDSun), 0.);
  sEmis = sAlb * (through * .35 * (1. - uDNight) * step(gN.y, -.1)) + sAlb * vec3(1., .7, .4) * uDNight * .5 * step(gN.y, -.1);
} else if (mode == 6) {
  float id = floor(uv.x / 2.) + seed * 97.;
  vec2 w = vec2(fract(uv.x * .5) * 2., uv.y);
  float h1 = dH(id * 3.17), h2 = dH(id * 7.71 + 1.);
  vec3 Tn = normalize(T), Bn = normalize(B);
  vec2 sl = vec2(dot(-dV, Tn), dot(-dV, Bn)) / max(dot(dV, gN), .25);
  vec2 q = clamp(w * .8 + .1 + sl * .18, .02, .98);
  float cell = floor(h1 * 4.);
  vec2 cq = (vec2(mod(cell, 2.), floor(cell / 2.)) + vec2(q.x, 1. - q.y)) * .5;
  vec3 inside = textureLod(tDAlb, vec3(cq, 18.), clamp(log2(dD / 12.), 0., 5.)).rgb;
  vec3 amb = uDFog / max(dLum(uDFog), .02); amb = mix(amb, vec3(1.), .5) * (.9 * (1. - uDNight) + .05 * uDNight);
  float lit = step(h2, .32);
  vec3 lc = mix(vec3(1., .6, .3), vec3(1., .8, .58), h1 * h1);
  vec3 inner = mix(inside * amb * .42, inside * lc * lit * 2.6 * uDGlow + inside * .02, uDNight);
  vec3 n = normalize(gN + (Tn * (h1 - .5) + Bn * (h2 - .5)) * .02);
  float fr = .04 + .96 * pow(1. - max(dot(n, dV), 0.), 5.);
  float k = min(.55, fr + .06);
  sEmis = inner * (1. - k) * (.6 + .4 * smoothstep(1., .7, w.y)) + dSky(reflect(-dV, n)) * k;
  sAlb = vec3(.012); sRough = .06; sN = n; sSpec = .35;
} else if (mode == 10) {
  vec3 n = normalize(gN + vec3(gm.r - .5, 0., gm.b - .5) * .03);
  float fr = .04 + .96 * pow(1. - max(dot(n, dV), 0.), 5.);
  sEmis = dSky(reflect(-dV, n)) * (.12 + .6 * fr) * mix(vec3(1.), vDCol.rgb * 2., .5);
  sAlb = vDCol.rgb * .08; sRough = .08; sN = n; sSpec = .4;
} else if (mode == 7) {
  vec2 su = dSign(floor(variant + .5), uv);
  vec3 c = texture(tDSign, su).rgb;
  float glow = texture(tDMask, su).r;
  float lk = smoothstep(.5, .85, wm.g * .6 + gm.g * .45);
  sAlb = mix(vec3(dLum(c)), c, .68) * .6 * (.85 + .2 * gm.r) * (1. - .3 * lk);
  sRough = .6 + .2 * lk;
  sEmis = c * (glow * 2. + .25) * mix(.04, 1., uDNight) * uDGlow;
} else if (mode == 13) {
  // Paper stretched over bamboo hoops. uv.y counts hoops, uv.x goes around.
  float f = uv.y, fw = max(fwidth(f), 1e-3), far = smoothstep(.25, .7, fw);
  float ph = fract(f), edge = min(ph, 1. - ph);
  float hoop = mix(1. - smoothstep(.03, .09 + fw, edge), .12, far);
  float belly = mix(sin(ph * 3.14159), .65, far);
  float gore = uv.x * 12., gw = max(fwidth(gore), 1e-3);
  float rib = mix(1. - smoothstep(.01, .04 + gw, abs(fract(gore) - .5)), .05, smoothstep(.2, .6, gw));
  float fib = texture(tDAlb, vec3(uv.x * 2., uv.y * .05, 11.)).r * 2.;
  sAlb = vDCol.rgb * fib * (.82 + .28 * belly) * (.85 + .25 * gm.r);
  sAlb = mix(sAlb, sAlb * vec3(.5, .42, .4), max(hoop * .8, rib * .35));
  sRough = .8;
  sN = normalize(gN - normalize(B + 1e-6) * (ph - .5) * .8 * (1. - far));
  float lit = (.45 + .55 * belly) * (1. - .6 * hoop) * (1. - .25 * rib);
  sEmis = vDCol.rgb * vec3(1.2, 1.1, .9) * lit * mix(.16, 2.6, uDNight) * uDGlow;
} else if (mode == 8) {
  sAlb = vDCol.rgb * .8; sRough = .4;
  sEmis = vDCol.rgb * mix(.12, 3., uDNight) * uDGlow;
} else if (mode == 9) {
  sAlb = vec3(.2, 0., 0.); sRough = .3;
  sEmis = vec3(6., .3, .1) * step(.5, fract(uDTime * .5 + seed)) * max(uDNight, .15);
}
diffuseColor = vec4(sAlb, 1.);
`;

export async function createMaterial(ctx: GameContext, size: number, aniso: number): Promise<DetailMaterial> {
  let alb: THREE.Texture, data: THREE.Texture, sign: THREE.Texture, mask: THREE.Texture, leaf: THREE.Texture, leafMask: THREE.Texture;
  const flat = (f: string, srgb: boolean) => bitmap(f).then((bm) => {
    const t = new THREE.Texture(bm);
    t.flipY = false; t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace; t.anisotropy = aniso;
    t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.needsUpdate = true;
    return t;
  });
  try {
    [alb, data, sign, mask, leaf, leafMask] = await Promise.all([loadArray('albedo.jpg', size, true, aniso), loadArray('data.jpg', size, false, aniso), flat('signs.jpg', true), flat('signmask.jpg', false), flat('leaves.jpg', true), flat('leafmask.jpg', false)]);
  } catch (e) {
    console.warn('[detail] textures unavailable, using flat colours', e);
    alb = flatArray(188, 188, 188, true); data = flatArray(128, 128, 200, false);
    const t = new THREE.DataTexture(new Uint8Array([120, 60, 50, 255]), 1, 1); t.needsUpdate = true; sign = mask = leaf = t;
    leafMask = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1); leafMask.needsUpdate = true;
  }
  const ru = ctx.render?.uniforms;
  const u: Record<string, { value: any }> = {
    tDAlb: { value: alb }, tDData: { value: data }, tDSign: { value: sign }, tDMask: { value: mask }, tDLeaf: { value: leaf }, tDLeafMask: { value: leafMask },
    uLayer: { value: LAYER_SCALE.map((s, i) => new THREE.Vector2(1 / s, NATURAL.has(i) ? 1 : 2)) },
    uDTime: ru?.time ?? { value: 0 }, uDNight: ru?.night ?? { value: 0 }, uDGlow: { value: 1 },
    uDFog: ru?.fogColor ?? { value: new THREE.Color(0.6, 0.65, 0.7) },
    uDSun: ru?.sunDir ?? { value: new THREE.Vector3(0.5, 0.6, 0.5).normalize() },
    uClock: { value: 0 },
  };
  const make = (look: THREE.Texture | null) => {
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });
    mat.name = 'detail';
    mat.customProgramCacheKey = () => 'coh-detail-1';
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      if (look) sh.uniforms.tDLook = { value: look };
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', `#include <common>\nuniform float uClock;\n${VHEAD}`)
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${VBEGIN}`)
        .replace('#include <project_vertex>', `#include <project_vertex>\n${VMAIN}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <common>', `#include <common>\n${FHEAD}`)
        .replace('#include <map_fragment>', SURF)
        .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = sRough;')
        .replace('#include <metalnessmap_fragment>', 'float metalnessFactor = sMetal;')
        .replace('#include <normal_fragment_maps>', 'normal = normalize((viewMatrix * vec4(sN, 0.)).xyz);')
        .replace('#include <emissivemap_fragment>', 'totalEmissiveRadiance = sEmis;')
        .replace('#include <aomap_fragment>', `reflectedLight.indirectDiffuse *= sAO; reflectedLight.indirectSpecular *= sAO * sSpec; reflectedLight.directSpecular *= sSpec;
  reflectedLight.directDiffuse *= mix(1., sAO, .35);
  #include <aomap_fragment>`);
    };
    return mat;
  };
  return { make, u, dispose() { for (const t of [alb, data, sign, mask, leaf, leafMask]) t.dispose(); } };
}
