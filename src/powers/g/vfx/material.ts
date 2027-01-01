import * as THREE from 'three';

export type Uniforms = Record<string, THREE.IUniform>;

/** Shared helpers: capture incoming light so custom terms respect shadows. */
const LIGHT_PARS = /* glsl */`
vec3 gSun = vec3(0.0); vec3 gSunDir = vec3(0.0, 1.0, 0.0); vec3 gWrap = vec3(0.0); vec3 gBack = vec3(0.0);
void iceDirect(const in IncidentLight L, const in vec3 P, const in vec3 N, const in vec3 V, const in vec3 CN, const in PhysicalMaterial M, inout ReflectedLight R) {
  RE_Direct_Physical(L, P, N, V, CN, M, R);
  float nl = dot(N, L.direction);
  gWrap += L.color * saturate(nl * 0.5 + 0.5);
  float b = pow(saturate(dot(V, -normalize(L.direction + N * 0.35))), 4.0);
  gBack += L.color * (b + 0.12 * saturate(-nl));
  if (dot(L.color, vec3(1.0)) > dot(gSun, vec3(1.0))) { gSun = L.color; gSunDir = L.direction; }
}
#undef RE_Direct
#define RE_Direct iceDirect
`;

const COMMON = /* glsl */`
uniform sampler2D tIce, tSurf, tSnow, tNoise, tScene, tRock;
uniform vec2 uSceneRes; uniform float uHasScene, uHasDepth, uTime;
uniform vec3 uAmb, uSunCol, uSunDir, uGlow;
float ign(vec2 p){ return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 envAt(vec3 dirW, float rough){
#if defined( USE_ENVMAP ) && defined( ENVMAP_TYPE_PMREM )
  return textureLod(envMap, envMapRotation * dirW, roughnessToMip(rough)).rgb * envMapIntensity;
#else
  return uAmb * (0.6 + 0.4 * dirW.y);
#endif
}
`;

const VERT_PARS = /* glsl */`
attribute vec3 aIce;
#ifdef ICE_INST
attribute vec4 iA; attribute vec4 iB;
#else
uniform vec4 iA; uniform vec4 iB;
#endif
varying vec3 vIce; varying vec4 vA; varying vec4 vB; varying vec3 vObj; varying vec3 vObjN; varying vec3 vW; varying vec3 vWN; varying float vScale;
varying vec3 vAx; varying vec3 vAy; varying vec3 vAz;
`;
const VERT_MAIN = /* glsl */`
{
  mat4 im = modelMatrix;
#ifdef USE_INSTANCING
  im = modelMatrix * instanceMatrix;
#endif
  vec3 sc = vec3(length(im[0].xyz), length(im[1].xyz), length(im[2].xyz));
  vAx = im[0].xyz / max(sc.x, 1e-5); vAy = im[1].xyz / max(sc.y, 1e-5); vAz = im[2].xyz / max(sc.z, 1e-5);
  vScale = (sc.x + sc.y + sc.z) / 3.0;
  // texture in metres, compressed for very large masses so detail stays readable
  float ts = pow(max(vScale, 0.05), -0.6);
  vObj = position * sc * ts + iA.x * 17.31;
  vObjN = normal; vIce = aIce; vA = iA; vB = iB;
  vW = (im * vec4(transformed, 1.0)).xyz;
  vWN = normalize(mat3(im) * (normal / max(sc * sc, vec3(1e-6))));
}
`;

const FRAG_PARS = /* glsl */`
varying vec3 vIce; varying vec4 vA; varying vec4 vB; varying vec3 vObj; varying vec3 vObjN; varying vec3 vW; varying vec3 vWN; varying float vScale;
varying vec3 vAx; varying vec3 vAy; varying vec3 vAz;
vec3 triW(vec3 n){ vec3 w = pow(abs(n), vec3(5.0)); return w / (w.x + w.y + w.z); }
vec3 tri(sampler2D t, vec3 p, vec3 w){ return texture2D(t, p.zy).rgb * w.x + texture2D(t, p.xz + 0.37).rgb * w.y + texture2D(t, p.xy + 0.71).rgb * w.z; }
`;

// vA: x seed, y frost, z dissolve (0 solid .. 1 gone), w glow
// vB: x clarity, y crack stress, z dirt (permafrost), w thickness scale
const FRAG_SURF = /* glsl */`
vec3 oN = normalize(vObjN); vec3 wN = normalize(vWN);
vec3 tw = triW(oN);
vec3 tp = vObj * 0.42;
vec3 nzA = tri(tNoise, vObj * 0.23, tw);
float diss = vA.z;
float dissEdge = 0.0;
if (diss > 0.001) {
  float dn = nzA.r * 0.7 + tri(tNoise, vObj * 0.9, tw).b * 0.3;
  float cut = dn - diss * 1.15 + 0.05;
  if (cut < 0.0) discard;
  dissEdge = 1.0 - smoothstep(0.0, 0.12, cut);
}
vec3 pk = tri(tIce, tp, tw);
vec3 pk2 = tri(tIce, tp * 2.7 + 0.3, tw);
vec3 sX = texture2D(tSurf, tp.zy * 1.3).rgb, sY = texture2D(tSurf, tp.xz * 1.3).rgb, sZ = texture2D(tSurf, tp.xy * 1.3).rgb;
vec3 sn = tri(tSnow, tp * 1.6, tw);
float up = wN.y;
float base = 1.0 - vIce.z; // 0.55 at the foot
float frostF = vA.y + (nzA.r - 0.5) * 1.0 + (pk.b - 0.5) * 0.4 + (pk2.b - 0.5) * 0.25 + smoothstep(0.5, 0.95, up) * 0.3 + vIce.x * 0.35 * smoothstep(0.35, 0.7, nzA.b + nzA.r * 0.3) + base * 0.6 + dissEdge;
float frost = smoothstep(0.55, 0.95, frostF) * 0.92;
float rime = smoothstep(0.35, 0.8, frostF) * (0.25 + 0.75 * pk2.b);
float dirt = vB.z > 0.0 ? smoothstep(0.4, 0.65, vB.z + (nzA.r - 0.5) * 1.2 + (pk.g - 0.5) * 0.5 + sin(vObj.y * 5.0 + nzA.r * 6.0) * 0.15) : 0.0;
vec3 rock = dirt > 0.0 ? tri(tRock, tp * 0.8, tw) : vec3(0.0);
vec3 snowCol = vec3(0.74, 0.80, 0.86) * (0.75 + 0.35 * sn.b);
diffuseColor.rgb = mix(vec3(0.02, 0.03, 0.035), snowCol, max(frost, rime * 0.45));
diffuseColor.rgb = mix(diffuseColor.rgb, mix(rock, vec3(dot(rock, vec3(0.33))), 0.5) * 0.6, dirt * (1.0 - frost * 0.6));
`;

const FRAG_ROUGH = /* glsl */`
float sRough = dot(vec3(sX.b, sY.b, sZ.b), tw);
float roughnessFactor = mix(0.06 + sRough * 0.16 + rime * 0.25, 0.62, frost);
roughnessFactor = mix(roughnessFactor, 0.9, dirt);
`;

const FRAG_NORM = /* glsl */`
{
  float k = mix(0.3, 0.8, frost);
  vec2 a = (sX.xy * 2.0 - 1.0) * k, b = (sY.xy * 2.0 - 1.0) * k, c = (sZ.xy * 2.0 - 1.0) * k;
  vec3 pert = vec3(0.0, a.y, a.x) * tw.x + vec3(b.x, 0.0, b.y) * tw.y + vec3(c.x, c.y, 0.0) * tw.z;
  vec3 gX = texture2D(tSnow, tp.zy * 2.1).rgb, gY = texture2D(tSnow, tp.xz * 2.1).rgb, gZ = texture2D(tSnow, tp.xy * 2.1).rgb;
  float fk = frost * 1.4 + rime * 0.3;
  pert += (vec3(0.0, gX.y - 0.5, gX.x - 0.5) * tw.x + vec3(gY.x - 0.5, 0.0, gY.y - 0.5) * tw.y + vec3(gZ.x - 0.5, gZ.y - 0.5, 0.0) * tw.z) * fk;
  vec3 pw = vAx * pert.x + vAy * pert.y + vAz * pert.z;
  normal = normalize(normal + mat3(viewMatrix) * pw);
}
`;

const FRAG_LIGHT = /* glsl */`
{
  vec3 V = normalize(cameraPosition - vW);
  vec3 N = inverseTransformDirection(normal, viewMatrix);
  float nv = saturate(dot(N, V));
  float thick = (0.25 + 1.3 * vIce.y) * clamp(vScale, 0.15, 30.0) * vB.w;
  float opt = 0.35 + log(1.0 + thick * 1.6) * 1.1; // optical depth, compressed for giants
  vec3 R = refract(-V, N, 1.0 / 1.31);
  float clarity = min(vB.x, 1.0); float clearK = saturate(vB.x - 1.0);
  vec2 suv = gl_FragCoord.xy / uSceneRes;
  vec3 rv = mat3(viewMatrix) * R; vec3 vv = mat3(viewMatrix) * -V;
  float dist = max(vViewPosition.z, 0.5);
  vec2 off = (rv.xy - vv.xy) * min(thick, 6.0) * 0.9 / dist * vec2(uSceneRes.y / uSceneRes.x, 1.0);
  off += (pk.gr - 0.4) * 0.05; off *= 1.0 - clearK * 0.7;
  vec2 ruv = clamp(suv + off, vec2(0.002), vec2(0.998));
  float lod = mix(0.5 + rime * 3.0 + opt * 0.6, 2.6 + rime * 2.0, clearK);
  vec3 bg = envAt(R, 0.3);
  if (uHasScene > 0.5) {
    vec4 s = textureLod(tScene, ruv, lod);
    if (uHasDepth > 0.5 && s.a < dist * 0.9) s = textureLod(tScene, suv, lod);
    // internal reflections fold some sky into the transmitted image
    bg = mix(s.rgb, envAt(reflect(R, normalize(N + (pk.gbr - 0.5) * 0.8)), 0.15), (0.12 + 0.25 * pk.g) * (1.0 - clearK * 0.8));
  }
  // absorption of glacial ice: red goes first
  vec3 sigma = vec3(0.42, 0.17, 0.13);
  vec3 trans = exp(-sigma * opt * 1.5 * (1.0 - clearK * 0.5));
  vec3 amb = irradiance * RECIPROCAL_PI;
  vec3 scatCol = vec3(0.46, 0.62, 0.70);
  vec3 lit = amb * 1.0 + gWrap * RECIPROCAL_PI * 0.45;
  
  float haze = clamp((1.0 - exp(-opt * 0.8)) * (1.0 - clarity * 0.8) * (0.6 + 0.8 * nzA.r), 0.0, 0.92) * (1.0 - clearK * 0.5);
  vec3 body = mix(bg * trans, scatCol * lit * mix(vec3(1.0), trans, 0.6), haze);
  // parallax layers of fractures and trapped air
  vec3 ro = vec3(dot(R, vAx), dot(R, vAy), dot(R, vAz));
  vec2 puv = tw.x > tw.y && tw.x > tw.z ? tp.zy : (tw.y > tw.z ? tp.xz : tp.xy);
  vec2 pdir = tw.x > tw.y && tw.x > tw.z ? ro.zy : (tw.y > tw.z ? ro.xz : ro.xy);
  float pd = max(abs(tw.x > tw.y && tw.x > tw.z ? ro.x : (tw.y > tw.z ? ro.y : ro.z)), 0.35);
  pdir /= pd;
  vec3 inner = vec3(0.0); float cover = 0.0;
  float stress = vB.y;
  vec3 crackLit = lit * 1.5 + gBack * RECIPROCAL_PI * 0.8;
  for (int i = 0; i < ICE_LAYERS; i++) {
    float fi = float(i);
    float d = 0.05 + fi * 0.22;
    vec2 q = puv * (0.7 + fi * 0.31) + pdir * d + fi * vec2(0.31, 0.57);
    vec3 l = texture2D(tIce, q).rgb;
    float c = smoothstep(0.55 - stress * 0.3, 1.0, l.r) * (0.9 + stress) + smoothstep(0.25, 0.7, l.r) * 0.08 + smoothstep(0.7, 1.0, l.g) * 0.12;
    c *= exp(-fi * 0.55) * (1.0 - cover) * (1.0 - clearK * 0.55);
    vec3 tint = exp(-sigma * (fi * 0.9 + 0.2));
    inner += c * crackLit * tint * vec3(0.85, 0.93, 1.0) + c * uGlow * vA.w * (0.6 + fi * 0.3);
    cover += c * 0.6;
  }
  body = body * (1.0 - cover * 0.7) + inner;
  // light bleeding through thin edges
  float thin = 1.0 - saturate(vIce.y);
  body += gBack * RECIPROCAL_PI * exp(-sigma * (0.6 + opt)) * (0.25 + 0.9 * thin) * 0.9;
  body += uGlow * vA.w * 0.08 * (0.5 + vIce.y);
  body *= mix(0.55, 1.0, vIce.z);
  float F = 0.02 + 0.98 * pow(1.0 - nv, 5.0);
  float opaque = max(max(frost, rime * 0.45), dirt);
  totalEmissiveRadiance += body * (1.0 - F) * (1.0 - opaque);
  // soft scattering inside the rime
  totalEmissiveRadiance += frost * (gBack * 0.05 + amb * 0.12) * vec3(0.75, 0.88, 1.0);
  // glints on frost grains
  vec3 cell = floor(vObj * 90.0);
  float gh = fract(sin(dot(cell, vec3(12.9898, 78.233, 37.719))) * 43758.5453);
  float tw2 = fract(gh * 13.0 + dot(V, vec3(3.1, 2.3, 1.7)));
  float glint = step(0.985, gh) * smoothstep(0.7, 1.0, tw2) * (1.0 - smoothstep(8.0, 30.0, dist));
  totalEmissiveRadiance += gSun * glint * (0.4 + frost) * 1.5 * saturate(dot(gSunDir, normal) + 0.3);
  reflectedLight.indirectDiffuse *= mix(0.6, 1.0, vIce.z);
  reflectedLight.indirectSpecular *= mix(0.5, 1.0, vIce.z) * 1.25;
}
`;

export interface IceParams { seed?: number; frost?: number; dissolve?: number; glow?: number; clarity?: number; stress?: number; dirt?: number; thick?: number }

/** Refracting, frosted ice on top of three's PBR lighting. */
export function iceMaterial(u: Uniforms, o: { instanced: boolean; layers: number; params?: IceParams }) {
  const m = new THREE.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.2, metalness: 0, ior: 1.31, specularIntensity: 1 });
  m.transparent = true; m.depthWrite = true; m.blending = THREE.NoBlending;
  const p = o.params ?? {};
  const own: Uniforms = o.instanced ? {} : {
    iA: { value: new THREE.Vector4(p.seed ?? Math.random(), p.frost ?? 0.35, p.dissolve ?? 0, p.glow ?? 0) },
    iB: { value: new THREE.Vector4(p.clarity ?? 0.5, p.stress ?? 0.2, p.dirt ?? 0, p.thick ?? 1) },
  };
  m.userData.ice = own;
  m.defines = { ...(m.defines ?? {}), ICE_LAYERS: o.layers, ...(o.instanced ? { ICE_INST: '' } : {}) } as any;
  m.customProgramCacheKey = () => `ice-g-${o.instanced}-${o.layers}`;
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, own);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + VERT_MAIN);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + LIGHT_PARS + COMMON + FRAG_PARS)
      .replace('#include <map_fragment>', FRAG_SURF)
      .replace('#include <roughnessmap_fragment>', FRAG_ROUGH)
      .replace('#include <normal_fragment_maps>', FRAG_NORM)
      .replace('#include <aomap_fragment>', FRAG_LIGHT + '\n#include <aomap_fragment>');
  };
  return m;
}

// ------------------------------------------------------------------ frost decals
const D_VERT_PARS = /* glsl */`
uniform highp sampler2D tDrape;
attribute vec4 iA; attribute vec4 iB; // iA: drape row, grow, fade, glow   iB: kind (0 frost,1 glaze,2 sheet,3 snow), size, opacity, dirt
varying vec4 vA; varying vec4 vB; varying vec2 vD; varying vec3 vW; varying vec3 vT; varying vec3 vBt; varying vec3 vN;
`;
const D_VERT = /* glsl */`
{
  mat4 im = modelMatrix * instanceMatrix;
  ivec2 gi = ivec2(floor((position.xz * 0.5 + 0.5) * 6.0 + 0.5));
  transformed.y += texelFetch(tDrape, ivec2(gi.y * 7 + gi.x, int(iA.x + 0.5)), 0).r;
  vA = iA; vB = iB; vD = uv; vW = (im * vec4(transformed, 1.0)).xyz;
  vT = normalize(im[0].xyz); vN = normalize(im[1].xyz); vBt = normalize(im[2].xyz);
}`;
const D_PARS = /* glsl */`
uniform sampler2D tDecal;
varying vec4 vA; varying vec4 vB; varying vec2 vD; varying vec3 vW; varying vec3 vT; varying vec3 vBt; varying vec3 vN;
`;
const D_SURF = /* glsl */`
vec2 dc = vD * 2.0 - 1.0;
vec3 dm = texture2D(tDecal, vD).rgb;
// world-stable detail so overlapping patches merge
vec2 wuv = abs(vN.y) > 0.7 ? vW.xz : vec2(dot(vW, vT), dot(vW, vBt));
float dsc = 1.0 / (1.0 + vB.y * 0.08);
vec3 pk = texture2D(tIce, wuv * 0.45 * dsc).rgb;
vec3 pk2 = texture2D(tIce, wuv * 1.7).rgb;
vec3 nzA = texture2D(tNoise, wuv * 0.11 * dsc).rgb;
vec3 sn = texture2D(tSnow, wuv * 0.5 * dsc).rgb;
vec3 sf = texture2D(tSurf, wuv * 0.6 * dsc).rgb;
float kind = vB.x;
float rr = length(dc);
float order = dm.g + (pk.b - 0.5) * 0.18 + (nzA.r - 0.5) * 0.25;
float front = vA.y * 1.25 - order;
float grown = smoothstep(0.0, 0.12, front);
float melt = smoothstep(0.0, 0.35, (1.0 - vA.z) * 1.4 - (nzA.r * 0.6 + pk.b * 0.4) * 0.9 - 0.1 + (1.0 - vA.z) * 0.3);
float cover = dm.r;
float solidK = smoothstep(0.15, 0.6, cover);
float white; float alpha;
float grain = pk.b * 0.6 + pk2.b * 0.4;
if (kind < 0.5) { // hoarfrost
  white = 1.0;
  float dens = cover * (0.45 + nzA.r * 0.9);
  alpha = clamp(smoothstep(0.25, 1.0, dens * 0.7 + grain * 0.6 - 0.28) * 0.7 + dens * 0.1, 0.0, 0.75) * smoothstep(0.0, 0.2, cover);
} else if (kind < 1.5) { // black ice glaze with frosted rim
  float rim = smoothstep(0.7, 0.2, cover) ;
  white = clamp(rim * 0.6 * grain + smoothstep(0.55, 0.95, pk.r) * 0.7 + smoothstep(0.6, 1.0, nzA.r + grain * 0.4) * 0.6, 0.0, 1.0);
  alpha = solidK * mix(0.4, 0.85, white);
} else if (kind < 2.5) { // frozen water sheet
  float edge = 1.0 - smoothstep(0.72, 0.98, rr + (nzA.r - 0.5) * 0.3 + (pk.g - 0.5) * 0.08);
  order = rr + (nzA.r - 0.5) * 0.3; front = vA.y * 1.3 - order; grown = smoothstep(0.0, 0.08, front);
  white = clamp(smoothstep(0.4, 0.9, pk.r) * 0.9 + smoothstep(0.45, 0.8, nzA.r) * (0.5 + sn.b * 0.6) + smoothstep(0.55, 0.85, rr + (nzA.r - 0.5) * 0.3) * 0.8, 0.0, 1.0);
  alpha = edge * 0.97;
} else { // settled snow
  white = 1.0;
  float e = rr + (nzA.r - 0.5) * 0.5 + 0.1;
  order = e; front = vA.y * 1.4 - order; grown = smoothstep(0.0, 0.3, front);
  alpha = (1.0 - smoothstep(0.35, 0.85, e)) * (1.0 - smoothstep(0.8, 0.98, rr)) * smoothstep(0.3, 0.9, sn.b * 0.5 + nzA.r * 0.7 + pk.b * 0.2) * vB.z * 0.8;
}
// bright crystallising front
float lip = (1.0 - smoothstep(0.0, 0.2, front)) * grown * step(vA.y, 0.99);
white = max(white, lip * 0.8);
alpha *= grown * melt * (kind > 2.5 ? 1.0 : vB.z);
if (alpha < 0.01) discard;
vec3 Vw = normalize(cameraPosition - vW);
vec3 clear = vec3(0.015, 0.025, 0.03);
if (kind > 1.5 && kind < 2.5) {
  vec2 par = vec2(dot(Vw, vT), dot(Vw, vBt)) / max(dot(Vw, vN), 0.3);
  vec3 deep = texture2D(tIce, wuv * 0.3 * dsc - par * 0.05).rgb;
  clear = vec3(0.05, 0.11, 0.14) * (0.6 + deep.g * 0.9) + vec3(0.25, 0.35, 0.4) * smoothstep(0.4, 1.0, deep.r);
}
vec3 snowC = vec3(0.62, 0.68, 0.74) * (0.7 + 0.4 * (kind > 2.5 ? sn.b : grain * 0.6 + dm.b * 0.4));
diffuseColor = vec4(mix(clear, snowC, white), alpha);
if (vB.w > 0.0) diffuseColor.rgb = mix(diffuseColor.rgb, texture2D(tRock, wuv * 0.3).rgb * 0.7, smoothstep(0.35, 0.7, nzA.r + vB.w * 0.3) * vB.w);
`;
const D_ROUGH = `float roughnessFactor = mix(0.05 + sf.b * 0.12, 0.7, white);`;
const D_NORM = /* glsl */`
{
  vec2 n1 = (sf.xy * 2.0 - 1.0) * 0.5, n2 = (sn.xy * 2.0 - 1.0) * 1.6;
  vec2 nn = mix(n1, n2, white);
  vec3 wn = normalize(vN + vT * nn.x + vBt * nn.y);
  normal = normalize(mat3(viewMatrix) * wn);
}`;
const D_LIGHT = /* glsl */`
{
  reflectedLight.indirectSpecular *= mix(1.3, 1.0, white);
  if (kind > 0.5 && kind < 1.5) diffuseColor.a = mix(diffuseColor.a, max(diffuseColor.a, solidK * grown * melt * vB.z), saturate(dot(reflectedLight.directSpecular + reflectedLight.indirectSpecular, vec3(1.5))));
  totalEmissiveRadiance += uGlow * vA.w * smoothstep(0.3, 0.9, pk.r) * 1.5;
  vec2 cell = floor(wuv * 70.0);
  float gh = fract(sin(dot(cell, vec2(12.9898, 78.233))) * 43758.5453);
  float tw2 = fract(gh * 13.0 + dot(Vw, vec3(3.1, 2.3, 1.7)));
  totalEmissiveRadiance += gSun * step(0.99, gh) * smoothstep(0.75, 1.0, tw2) * white * (1.0 - smoothstep(6.0, 25.0, vViewPosition.z)) * 1.2;
}`;

export function decalMaterial(u: Uniforms) {
  const m = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -4 });
  m.customProgramCacheKey = () => 'ice-g-decal';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\n' + D_VERT_PARS).replace('#include <begin_vertex>', '#include <begin_vertex>\n' + D_VERT);
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + LIGHT_PARS + COMMON + D_PARS)
      .replace('#include <map_fragment>', D_SURF)
      .replace('#include <roughnessmap_fragment>', D_ROUGH)
      .replace('#include <normal_fragment_maps>', D_NORM)
      .replace('#include <aomap_fragment>', D_LIGHT + '\n#include <aomap_fragment>');
  };
  return m;
}

/** Rime shell drawn over another object's meshes (skinned or static). */
export function coatMaterial(u: Uniforms) {
  const own: Uniforms = { uCoat: { value: new THREE.Vector4(0, 0, 2, 0.01) }, uCoatA: { value: 0.85 } }; // amount, footY, height, push
  const m = new THREE.MeshStandardMaterial({ color: 0xdfe8ee, roughness: 0.55, metalness: 0, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -2 });
  m.userData.coat = own.uCoat.value; m.userData.coatA = own.uCoatA;
  m.customProgramCacheKey = () => 'ice-g-coat';
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, own);
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform vec4 uCoat; varying vec3 vCW; varying vec3 vCO; varying vec3 vCN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvCO = position; vCN = normal; transformed += normalize(objectNormal) * uCoat.w;')
      .replace('#include <project_vertex>', '#include <project_vertex>\nvCW = (modelMatrix * vec4(transformed, 1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader
      .replace('#include <lights_physical_pars_fragment>', '#include <lights_physical_pars_fragment>\n' + LIGHT_PARS + COMMON + 'uniform vec4 uCoat; uniform float uCoatA; varying vec3 vCW; varying vec3 vCO; varying vec3 vCN;')
      .replace('#include <map_fragment>', `
        vec3 w = pow(abs(normalize(vCN)), vec3(4.0)); w /= w.x + w.y + w.z;
        vec3 q = vCO * (uCoat.w > 0.0 ? 0.012 / uCoat.w : 1.0) * 1.3;
        vec3 pk = texture2D(tIce, q.zy).rgb * w.x + texture2D(tIce, q.xz).rgb * w.y + texture2D(tIce, q.xy).rgb * w.z;
        float h = clamp((vCW.y - uCoat.y) / uCoat.z, 0.0, 1.0);
        float f = uCoat.x * 1.7 - h * 0.7 - (1.0 - pk.b) * 0.6 - pk.g * 0.3;
        float a = smoothstep(0.0, 0.25, f);
        if (a < 0.02) discard;
        diffuseColor = vec4(mix(vec3(0.35, 0.48, 0.55), vec3(0.82, 0.87, 0.92), smoothstep(0.2, 0.8, pk.b + pk.r * 0.5)), a * uCoatA);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = mix(0.15, 0.7, pk.b);');
  };
  return m;
}
