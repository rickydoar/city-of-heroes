// GLSL port of the foliage shading, wind and impostor approach in slop-newyork js/tsl-materials.js (MIT, see CREDITS.md).
import * as THREE from 'three';
import type { NatureTextures } from './textures';

export const MAX_MODELS = 16;

export function createSharedUniforms() {
  return {
    uTime: { value: 0 },
    uView: { value: new THREE.Vector3() },
    uLodScale: { value: 1 },
    uWind: { value: 1 },
    /** Sunlight scattered through the canopy, added where the crown shadows itself. */
    uScatter: { value: new THREE.Color(0, 0, 0) },
    uSunDir: { value: new THREE.Vector3(0, 1, 0) },
    uCutoff: { value: new THREE.Vector2(1500, 120) },
    /** xyz centre, w radius; uBlastK: strength per blast. */
    uBlast: { value: [0, 1, 2, 3].map(() => new THREE.Vector4(0, -1e4, 0, 1)) },
    uBlastK: { value: new THREE.Vector4() },
    /** per model: x height, y wind, z translucency, w roughness */
    uModel: { value: Array.from({ length: MAX_MODELS }, () => new THREE.Vector4(10, 1, 1, 0.6)) },
    uModelLod: { value: new Array(MAX_MODELS).fill(1) as number[] },
  };
}
export type SharedUniforms = ReturnType<typeof createSharedUniforms>;

export const WIND_GLSL = /* glsl */`
uniform float uTime; uniform float uWind; uniform vec3 uView; uniform float uLodScale;
uniform vec4 uBlast[4]; uniform vec4 uBlastK;
const vec2 NWIND = vec2(0.94, 0.34);
float nGust(vec2 p) {
  float a = dot(p, NWIND);
  float g = sin(uTime * 0.5 - a * 0.045) * 0.5 + 0.5;
  g = g * 0.7 + 0.3 * (sin(uTime * 0.83 - a * 0.11 + dot(p, NWIND.yx) * 0.07) * 0.5 + 0.5);
  return (g * g * 0.7 + 0.3) * uWind;
}
vec3 nSway(float h, float strength, float phase) {
  float lean = (sin(uTime * 0.85 + phase) * 0.45 + 0.55) * strength * 0.2;
  float rock = sin(uTime * 0.67 + phase * 1.7) * 0.06 * strength;
  return vec3(NWIND.x * lean - NWIND.y * rock, 0.0, NWIND.y * lean + NWIND.x * rock) * (h * h);
}
vec3 nBlast(vec3 p) {
  vec3 o = vec3(0.0);
  for (int i = 0; i < 4; i++) {
    float k = uBlastK[i];
    if (k == 0.0) continue;
    vec3 d = p - uBlast[i].xyz; d.y = 0.0;
    float l = length(d) + 1e-3;
    o += d / l * k * (1.0 - smoothstep(0.0, uBlast[i].w, l));
  }
  return o;
}
vec3 nTurn(vec3 v, float a) { float c = cos(a), s = sin(a); return vec3(v.x * c + v.z * s, v.y, v.z * c - v.x * s); }
`;

export const NOISE_GLSL = /* glsl */`
float nHash(vec2 p) { p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }
float nNoise(vec2 p) { vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(nHash(i), nHash(i + vec2(1, 0)), f.x), mix(nHash(i + vec2(0, 1)), nHash(i + vec2(1, 1)), f.x), f.y); }
`;

/** MSAA can extrapolate varyings far outside thin triangles; keep the result finite. */
export const CLAMP_GLSL = 'gl_FragColor.rgb = clamp(gl_FragColor.rgb, 0.0, 64.0); if (any(isnan(gl_FragColor))) gl_FragColor = vec4(0.0);';

/** Adds backlit translucency and a soft wrap to three's direct lighting, so shadows dim it too. */
export const FOLIAGE_LIGHT = /* glsl */`
vec3 nGrade(vec3 c) { float l = dot(c, vec3(0.3, 0.6, 0.1)); return mix(vec3(l), c, 0.85) * 1.25; }
uniform vec3 uScatter; uniform vec3 uSunDir;
vec3 nTrans = vec3(0.0); float nWrap = 0.0; float nSelf = 1.0; float nLeafy = 0.0;
void RE_Direct_Foliage(const in IncidentLight directLight, const in vec3 geometryPosition, const in vec3 geometryNormal, const in vec3 geometryViewDir, const in vec3 geometryClearcoatNormal, const in PhysicalMaterial material, inout ReflectedLight reflectedLight) {
  IncidentLight l = directLight;
  #ifdef N_IMPOSTOR
  float farSide = smoothstep(0.3, -0.8, dot(geometryViewDir, l.direction));
  l.color *= nSelf * (1.0 - farSide * 0.55);
  #endif
  vec3 scatter = normalize(l.direction + geometryNormal * 0.3);
  float through = pow(saturate(dot(geometryViewDir, -scatter)), 3.0);
  float back = saturate(dot(-geometryNormal, l.direction));
  reflectedLight.directDiffuse += l.color * nTrans * (through * 0.7 + back * 0.06);
  float nl = dot(geometryNormal, l.direction);
  reflectedLight.directDiffuse += l.color * material.diffuseColor * RECIPROCAL_PI * max(0.0, saturate((nl + nWrap) / (1.0 + nWrap)) - saturate(nl));
  RE_Direct_Physical(l, geometryPosition, geometryNormal, geometryViewDir, geometryClearcoatNormal, material, reflectedLight);
}
#undef RE_Direct
#define RE_Direct RE_Direct_Foliage
`;

export const AO_GLSL = /* glsl */`
if (nLeafy > 0.0) {
  vec3 sd = normalize((viewMatrix * vec4(uSunDir, 0.0)).xyz);
  float facing = dot(geometryNormal, sd) * 0.5 + 0.5;
  float thru = pow(saturate(dot(geometryViewDir, -sd)), 4.0);
  reflectedLight.indirectDiffuse += uScatter * material.diffuseColor * nLeafy * (0.6 + 0.4 * facing) * nAO;
  reflectedLight.indirectDiffuse += uScatter * nTrans * thru * 0.5;
}
{
  float ambientOcclusion = clamp(nAO, 0.0, 1.0);
  reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion(ambientOcclusion, material.diffuseContribution);
  float dotNV = saturate(dot(geometryNormal, geometryViewDir));
  reflectedLight.indirectSpecular *= computeSpecularOcclusion(dotNV, ambientOcclusion, material.roughness) * mix(1.0, 0.5, nLeafy);
  reflectedLight.directSpecular *= mix(1.0, 0.6, nLeafy);
  reflectedLight.indirectDiffuse *= 1.0 + 0.9 * nLeafy;
}
`;

const TREE_VERT_PARS = /* glsl */`
attribute vec4 aTree; attribute vec4 aFar;
attribute vec4 iPlace; attribute vec4 iScale; attribute vec4 iTint; attribute vec4 iFx;
uniform vec4 uModel[${MAX_MODELS}]; uniform float uModelLod[${MAX_MODELS}];
varying vec4 vTree; varying vec2 vNUv; varying vec4 vTint; varying vec4 vFx; varying vec3 vLocal; varying float vClip;
${WIND_GLSL}
#ifdef N_DYN
attribute vec4 iRot;
vec3 nQ(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }
#endif
vec3 nPos; vec3 nNrm;
void nTreeVertex() {
  vec4 M = uModel[int(iTint.w + 0.5)];
  float leaf = step(9.5, aTree.x);
  float phase = iScale.w * 6.2832;
  #ifdef N_DYN
    vec3 shape = position;
    // burnt leaves drop away card by card
    float gone = leaf * step(aTree.w, iFx.y * 1.15 - 0.1 + (iFx.w < 0.0 ? -iFx.w : 0.0));
    if (gone > 0.5) shape = vec3(0.0, -1000.0, 0.0);
    vec3 w = nQ(iRot, shape * iScale.xyz);
    nNrm = normalize(nQ(iRot, normal / iScale.xyz));
    float fl = sin(uTime * 9.0 + aTree.w * 37.0) * 0.03 * leaf * iFx.x;
    nPos = w + iPlace.xyz + nNrm * fl;
  #else
    float dist = length(iPlace.xyz + vec3(0.0, M.x * iScale.y * 0.5, 0.0) - uView) / (uLodScale * uModelLod[int(iTint.w + 0.5)]);
    float gone = smoothstep(floor(aFar.w), fract(aFar.w) * 100.0, dist);
    vec3 shape = mix(position, aFar.xyz, gone);
    float strength = nGust(iPlace.xz);
    float h = max(shape.y, 0.0) / M.x;
    float amp = M.y * clamp(M.x * iScale.y / 11.0, 0.5, 2.2);
    vec3 sway = nSway(h, strength, phase) * amp;
    vec3 push = nBlast(iPlace.xyz);
    sway += push * h * h * 1.2 * amp;
    float shake = iFx.x;
    sway += vec3(sin(uTime * 23.0 + phase), 0.0, cos(uTime * 19.0 + phase)) * shake * h * 0.25;
    float s2 = strength + shake * 3.0 + length(push) * 2.0;
    float bob = sin(uTime * 2.1 + shape.x * 0.9 + shape.z * 0.7 + phase) * 0.05 * aTree.z * s2;
    float flutter = sin(uTime * 8.0 + aTree.w * 37.0 + shape.y * 2.0) * 0.03 * leaf * aTree.z * (s2 + 0.25);
    nNrm = normalize(nTurn(normal / iScale.xyz, iPlace.w));
    nPos = nTurn(shape * iScale.xyz, iPlace.w) + iPlace.xyz + sway + vec3(0.0, bob, 0.0) + nNrm * flutter;
  #endif
  vTree = vec4(aTree.x, aTree.y, M.z, aTree.w);
  vNUv = uv; vTint = vec4(iTint.rgb, M.w); vFx = iFx; vLocal = position;
  #ifdef N_DYN
  vClip = iPlace.w;
  #else
  vClip = -1e3;
  #endif
}
`;

const TREE_FRAG_PARS = /* glsl */`
uniform sampler2D tLeaves; uniform sampler2D tLeafN;
uniform highp sampler2DArray tBark; uniform highp sampler2DArray tBarkN;
uniform float uTime;
varying vec4 vTree; varying vec2 vNUv; varying vec4 vTint; varying vec4 vFx; varying vec3 vLocal; varying float vClip;
${NOISE_GLSL}
`;

export function texUniforms(t: NatureTextures) {
  return { tLeaves: { value: t.leaves }, tLeafN: { value: t.leafNormals }, tBark: { value: t.bark }, tBarkN: { value: t.barkNormals } };
}

export function patchVertex(src: string, pars: string, call: string, shadowOffset: string) {
  return src
    .replace('#include <common>', `#include <common>\n${pars}`)
    .replace('void main() {', `void main() {\n${call}`)
    .replace('#include <beginnormal_vertex>', 'vec3 objectNormal = nNrm;')
    .replace('#include <begin_vertex>', 'vec3 transformed = nPos;')
    .replace('#include <shadowmap_vertex>', THREE.ShaderChunk.shadowmap_vertex.replace(/worldPosition/g, 'nShadowPos'))
    .replace(/(#if \( defined\( USE_SHADOWMAP \))/, `#if ( defined( USE_ENVMAP ) || defined( DISTANCE ) || defined ( USE_SHADOWMAP ) || defined ( USE_TRANSMISSION ) || NUM_SPOT_LIGHT_COORDS > 0 )\nvec4 nShadowPos = worldPosition; ${shadowOffset}\n#endif\n$1`);
}

export function createTreeMaterials(tex: NatureTextures, shared: SharedUniforms, dyn: boolean) {
  const uniforms = { ...shared, ...texUniforms(tex) };
  const defines: Record<string, string> = dyn ? { N_DYN: '' } : {};
  const key = dyn ? 'nature-tree-dyn' : 'nature-tree';
  const mat = new THREE.MeshStandardMaterial({ side: THREE.DoubleSide, alphaTest: 0.5, roughness: 0.7, metalness: 0 });
  mat.defines = { ...mat.defines, ...defines };
  mat.customProgramCacheKey = () => key;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = patchVertex(sh.vertexShader, TREE_VERT_PARS, 'nTreeVertex();', 'nShadowPos.xyz += nNrm * 0.6 * step(9.5, aTree.x);');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <common>', `#include <common>\n${TREE_FRAG_PARS}`)
      .replace('#include <lights_physical_pars_fragment>', `#include <lights_physical_pars_fragment>\n${FOLIAGE_LIGHT}`)
      .replace('#include <map_fragment>', /* glsl */`
        bool isLeaf = vTree.x > 9.5;
        vec3 nTexN; float nRough; float ao = clamp(vTree.y, 0.0, 1.0);
        vec2 dx = dFdx(vNUv), dy = dFdy(vNUv);
        vec3 px = dFdx(-vViewPosition), py = dFdy(-vViewPosition);
        if (isLeaf) {
          vec4 tx = textureGrad(tLeaves, vNUv, dx, dy);
          nTexN = textureGrad(tLeafN, vNUv, dx, dy).rgb;
          float j = clamp(vTree.w, 0.0, 1.0);
          vec3 jit = mix(vec3(0.92, 0.98, 1.06), vec3(1.08, 1.03, 0.92), j) * (0.88 + 0.24 * fract(j * 7.31));
          vec3 alb = tx.rgb * max(vTint.rgb, 0.0) * jit;
          diffuseColor = vec4(nGrade(alb) * (ao * 0.3 + 0.7), tx.a);
          nRough = clamp(mix(nTexN.b, vTint.w, 0.5), 0.6, 1.0);
          nTrans = nGrade(alb) * vec3(1.05, 1.15, 0.6) * (ao * 0.6 + 0.4) * clamp(vTree.z, 0.0, 2.0) * 0.55;
          nWrap = 0.7; nLeafy = 1.0;
        } else {
          if (!gl_FrontFacing) discard;
          vec3 buv = vec3(vNUv, floor(vTree.x + 0.5));
          vec3 alb = textureGrad(tBark, buv, dx, dy).rgb;
          nTexN = textureGrad(tBarkN, buv, dx, dy).rgb;
          float grime = mix(0.72, 1.0, smoothstep(0.0, 1.4, vLocal.y));
          diffuseColor = vec4(alb * grime * (ao * 0.45 + 0.55), 1.0);
          nRough = clamp(nTexN.b, 0.62, 1.0);
        }
        #ifdef N_DYN
        {
          if (!isLeaf && vLocal.y < vClip + (nNoise(vec2(atan(vLocal.z, vLocal.x) * 6.0, 0.5)) - 0.3) * 0.5) discard;
          float nz = nNoise(vLocal.xy * 3.1 + vLocal.z * 2.3) * 0.65 + nNoise(vLocal.zy * 11.0) * 0.35;
          float ch = smoothstep(nz - 0.15, nz + 0.15, vFx.y * 1.3 - 0.15);
          vec3 scorch = isLeaf ? diffuseColor.rgb * vec3(1.3, 0.75, 0.4) : diffuseColor.rgb * 0.6;
          diffuseColor.rgb = mix(diffuseColor.rgb, scorch, smoothstep(0.0, 0.4, vFx.y));
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.018, 0.016, 0.015) * (0.6 + nz), ch);
          nTrans *= 1.0 - ch; nRough = mix(nRough, 0.95, ch);
          float fine = nNoise(vLocal.xy * 14.0 + vLocal.z * 9.0 + vec2(0.0, -uTime * 1.5));
          float edge = isLeaf ? smoothstep(0.62, 0.85, fine) : smoothstep(0.68, 0.85, nNoise(vNUv * vec2(14.0, 5.0)) * 0.6 + fine * 0.4);
          float flick = 0.6 + 0.4 * sin(uTime * 11.0 + nz * 30.0);
          float front = (1.0 - smoothstep(0.0, 0.08, abs(nz - (vFx.y * 1.3 - 0.15)))) * fine;
          totalEmissiveRadiance += vec3(1.0, 0.28, 0.04) * vFx.z * flick * (edge * 1.2 * ch * smoothstep(0.4, 0.7, nz) + front * 2.5);
          float fr = vFx.w > 0.0 ? smoothstep(0.2, 0.8, vFx.w + (nz - 0.5) * 0.6) : 0.0;
          diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.62, 0.72, 0.82), fr * 0.85);
          nRough = mix(nRough, 0.25, fr); nTrans = mix(nTrans, vec3(0.1, 0.16, 0.22), fr);
        }
        #endif
        float nAO = isLeaf ? ao * 0.4 + 0.6 : ao * 0.55 + 0.45;`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = nRough;')
      .replace('#include <normal_fragment_begin>', /* glsl */`
        float faceDirection = 1.0;
        vec3 normal = normalize(vNormal);
        {
          float handed = sign(dx.x * dy.y - dy.x * dx.y);
          vec3 r = (px * dy.y - py * dx.y) * handed;
          vec3 u = -(py * dx.x - px * dy.x) * handed;
          r /= max(length(r), 1e-12); u /= max(length(u), 1e-12);
          vec2 lean = (nTexN.rg * 2.0 - 1.0) * (isLeaf ? 1.1 : 1.3);
          normal = normalize(normal + r * lean.x + u * lean.y);
        }
        vec3 nonPerturbedNormal = normal;`)
      .replace('#include <aomap_fragment>', `#include <aomap_fragment>\n${AO_GLSL}`)
      .replace('#include <dithering_fragment>', `#include <dithering_fragment>\n${CLAMP_GLSL}`);
  };
  const depth = new THREE.MeshDepthMaterial({ side: THREE.DoubleSide });
  depth.defines = defines;
  depth.customProgramCacheKey = () => key + '-d';
  depth.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', `#include <common>\n${TREE_VERT_PARS}`).replace('#include <begin_vertex>', 'nTreeVertex(); vec3 transformed = nPos;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>\n${TREE_FRAG_PARS}`)
      .replace('#include <map_fragment>', 'if (vTree.x > 9.5) { if (texture2D(tLeaves, vNUv).a < 0.5) discard; } else if (vLocal.y < vClip) discard;');
  };
  return { mat, depth };
}
