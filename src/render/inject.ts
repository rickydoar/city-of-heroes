import * as THREE from 'three';

/**
 * Feeds screen-space lighting (GTAO, contact shadows, SSR) computed from the previous frame
 * back into every MeshStandardMaterial/MeshPhysicalMaterial. Applying it inside the BRDF keeps
 * AO on indirect light only, contact shadows on sunlight only, and gives SSR correct Fresnel.
 * Opaque materials also write their roughness into the alpha channel (2 + roughness) for SSR.
 */
export const screenUniforms = {
  cohScreen: { value: null as THREE.Texture | null },
  cohSSR: { value: null as THREE.Texture | null },
  cohReproj: { value: new THREE.Matrix4() },
  /** x: enabled, y: ao strength, z: contact strength, w: ssr strength */
  cohParams: { value: new THREE.Vector4() },
  /** x: frame noise offset, y: wetness */
  cohParams2: { value: new THREE.Vector4() },
};

/** A texture whose clones are itself, so every material shares one binding. */
export function sharedTarget(w: number, h: number) {
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false });
  rt.texture.clone = () => rt.texture;
  (rt.texture as any).isRenderTargetTexture = false;
  return rt;
}

let installed = false;

export function installMaterialHooks(search = 8, filter = 12) {
  if (installed) return;
  installed = true;
  // Plain objects and self-cloning values survive UniformsUtils.clone by reference.
  const reproj = { elements: screenUniforms.cohReproj.value.elements };
  const v4 = (v: THREE.Vector4) => ({ get x() { return v.x; }, get y() { return v.y; }, get z() { return v.z; }, get w() { return v.w; } });
  for (const k of ['standard', 'physical']) {
    Object.assign((THREE.ShaderLib as any)[k].uniforms, {
      cohScreen: { value: screenUniforms.cohScreen.value }, cohSSR: { value: screenUniforms.cohSSR.value },
      cohReproj: { value: reproj }, cohParams: { value: v4(screenUniforms.cohParams.value) }, cohParams2: { value: v4(screenUniforms.cohParams2.value) },
    });
  }
  const C = THREE.ShaderChunk as Record<string, string>;

  C.lights_pars_begin += /* glsl */ `
#ifdef STANDARD
uniform sampler2D cohScreen;
uniform sampler2D cohSSR;
uniform mat4 cohReproj;
uniform vec4 cohParams;
uniform vec4 cohParams2;
#endif
`;

  C.lights_fragment_begin = /* glsl */ `
#ifdef STANDARD
float cohAO = 1.0; float cohContact = 1.0; vec4 cohRefl = vec4(0.0);
#ifdef OPAQUE
float cohSlope = fwidth(vViewPosition.z);
if (cohParams.x > 0.5) {
  vec4 cp = cohReproj * vec4(-vViewPosition, 1.0);
  vec2 cuv = cp.xy / cp.w * 0.5 + 0.5;
  if (cp.w > 0.0 && all(greaterThan(cuv, vec2(0.0))) && all(lessThan(cuv, vec2(1.0)))) {
    // Compare against the nearest texel and allow for the depth slope of grazing surfaces.
    ivec2 csz = textureSize(cohScreen, 0);
    vec4 cs = textureLod(cohScreen, cuv, 0.0);
    float cd = texelFetch(cohScreen, clamp(ivec2(cuv * vec2(csz)), ivec2(0), csz - 1), 0).b;
    float ctol = cp.w * 0.02 + cohSlope * 6.0 + 0.05;
    float tol = 1.0 - smoothstep(ctol, ctol * 3.0, abs(cd - cp.w));
    cohAO = mix(1.0, cs.r, cohParams.y * tol);
    cohContact = mix(1.0, cs.g, cohParams.z * tol);
    if (cohParams.w > 0.0 && material.roughness < 0.6) cohRefl = textureLod(cohSSR, cuv, 0.0) * tol * cohParams.w;
  }
}
#endif
#endif
` + C.lights_fragment_begin.replace(
    /(directLight\.color \*= \( directLight\.visible && receiveShadow \) \? getSunShadow\([^;]+;)/,
    '$1\n#ifdef STANDARD\ndirectLight.color *= cohContact;\n#endif',
  );

  // Rough dielectrics such as asphalt shadow their own microfacets; plain GGX overstates their grazing glare.
  C.lights_physical_pars_fragment = C.lights_physical_pars_fragment.replace(
    'reflectedLight.directSpecular += irradiance * specularBRDF * material.multiScatteringCompensation;',
    `vec3 cohSpec = irradiance * specularBRDF * material.multiScatteringCompensation;
	cohSpec *= mix(1.0, 0.35, smoothstep(0.45, 0.8, material.roughness) * (1.0 - material.metalness));
	reflectedLight.directSpecular += cohSpec;`);

  // Rain wetness on upward faces.
  C.lights_physical_fragment = /* glsl */ `
#if defined( OPAQUE ) && !defined( USE_TRANSMISSION )
if (cohParams2.y > 0.0) {
  float upness = (vec4(normal, 0.0) * viewMatrix).y;
  float wet = cohParams2.y * smoothstep(0.3, 0.9, upness) * (1.0 - metalnessFactor * 0.5);
  roughnessFactor = mix(roughnessFactor, min(roughnessFactor, 0.1 + roughnessFactor * 0.3), wet);
  diffuseColor.rgb *= mix(1.0, 0.6, wet * (1.0 - metalnessFactor));
}
#endif
` + C.lights_physical_fragment;

  C.lights_fragment_maps += /* glsl */ `
#if defined( STANDARD ) && defined( RE_IndirectSpecular )
{
  float w = cohRefl.a * (1.0 - smoothstep(0.35, 0.6, material.roughness));
  radiance = radiance * (1.0 - w) + cohRefl.rgb * (1.0 - smoothstep(0.35, 0.6, material.roughness));
}
#endif
`;

  C.aomap_fragment += /* glsl */ `
#ifdef STANDARD
if (cohAO < 0.999) {
  reflectedLight.indirectDiffuse *= computeMultiBounceOcclusion(cohAO, material.diffuseContribution);
  float cohNV = saturate(dot(geometryNormal, geometryViewDir));
  reflectedLight.indirectSpecular *= mix(computeSpecularOcclusion(cohNV, cohAO, material.roughness), 1.0, cohRefl.a * 0.7);
}
#endif
`;

  C.opaque_fragment = /* glsl */ `
#if defined( STANDARD ) && defined( OPAQUE ) && !defined( USE_TRANSMISSION )
gl_FragColor = vec4(outgoingLight, cohParams.x > 0.5 ? 2.0 + material.roughness : 1.0);
#else
${C.opaque_fragment}
#endif
`;

  // PCSS for the sun (after slop-newyork's soft-shadows.js, MIT). Needs raw depth, so the renderer uses BasicShadowMap.
  const pcss = /* glsl */ `
#if defined( SHADOWMAP_TYPE_BASIC ) && !defined( USE_REVERSED_DEPTH_BUFFER )
#define COH_PCSS
float cohIGN(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec2 cohVogel(int i, int n, float phi) { float r = sqrt((float(i) + 0.5) / float(n)); float t = float(i) * 2.39996323 + phi; return vec2(cos(t), sin(t)) * r; }
float cohCmp(highp sampler2D map, vec2 size, vec3 c) {
  vec2 st = c.xy * size - 0.5; vec2 f = fract(st); ivec2 i = ivec2(floor(st)); ivec2 mx = ivec2(size) - 1;
  float a = step(c.z, texelFetch(map, clamp(i, ivec2(0), mx), 0).r);
  float b = step(c.z, texelFetch(map, clamp(i + ivec2(1, 0), ivec2(0), mx), 0).r);
  float d = step(c.z, texelFetch(map, clamp(i + ivec2(0, 1), ivec2(0), mx), 0).r);
  float e = step(c.z, texelFetch(map, clamp(i + ivec2(1, 1), ivec2(0), mx), 0).r);
  return mix(mix(a, b, f.x), mix(d, e, f.x), f.y);
}
float cohSoftShadow(highp sampler2D map, mat4 M, int tile, vec3 wp, vec3 N, float intensity) {
  vec2 size = vec2(textureSize(map, 0));
  vec3 r0 = vec3(M[0][0], M[1][0], M[2][0]), r1 = vec3(M[0][1], M[1][1], M[2][1]), r2 = vec3(M[0][2], M[1][2], M[2][2]);
  vec3 sc = vec3(length(r0), length(r1), length(r2));
  float texel = 1.0 / (sc.x * size.x);
  vec3 c = (M * vec4(wp + N * max(0.03, texel * 1.5), 1.0)).xyz;
  if (c.x < 0.0 || c.x > 1.0 || c.y < 0.0 || c.y > 1.0 || c.z > 1.0) return 1.0;
  float facing = dot(N, r2 / sc.z);
  float fs = (facing < 0.0 ? -1.0 : 1.0) * max(abs(facing), 0.08);
  vec2 slope = -vec2(dot(N, r0 / sc.x), dot(N, r1 / sc.y)) / fs;
  float sl = length(slope);
  vec2 lo = vec2(float(tile) * 0.5, 0.0) + 2.0 / size, hi = vec2(float(tile) * 0.5 + 0.5, 1.0) - 2.0 / size;
  #ifdef STANDARD
  float turn = fract(cohIGN(gl_FragCoord.xy) + cohParams2.x) * 6.2832;
  #else
  float turn = cohIGN(gl_FragCoord.xy) * 6.2832;
  #endif
  c.z -= (0.02 + texel) * sc.z;
  vec2 blk = vec2(0.0);
  for (int i = 0; i < COH_SEARCH; i++) {
    vec2 o = cohVogel(i, COH_SEARCH, turn) * 1.2;
    vec2 uv = clamp(c.xy + o * sc.xy, lo, hi);
    float dist = (c.z + dot(o, slope) * sc.z - textureLod(map, uv, 0.0).r) / sc.z;
    if (dist > length(o) * (sl * 0.4 + 0.3) + 0.1) blk += vec2(dist, 1.0);
  }
  float dist = blk.x / max(blk.y, 1.0);
  float radius = max(min(dist * 0.009, 1.2), texel);
  float bias = min(dist * 0.15, (radius - texel) * (sl * 0.5 + 0.5));
  float res = 0.0;
  if (blk.y < float(COH_SEARCH) || radius < 0.48) {
    if (radius < texel * 2.5) {
      for (int i = 0; i < 4; i++) {
        vec2 o = cohVogel(i, 4, turn) * radius;
        res += cohCmp(map, size, vec3(clamp(c.xy + o * sc.xy, lo, hi), c.z + (dot(o, slope) - bias) * sc.z)) * 0.25;
      }
    } else {
      for (int i = 0; i < COH_FILTER; i++) {
        vec2 o = cohVogel(i, COH_FILTER, turn) * radius;
        vec2 uv = clamp(c.xy + o * sc.xy, lo, hi);
        res += step(c.z + (dot(o, slope) - bias) * sc.z, textureLod(map, uv, 0.0).r) / float(COH_FILTER);
      }
    }
  }
  return mix(1.0, res, intensity);
}
#endif
`;
  C.shadowmap_pars_fragment = C.shadowmap_pars_fragment
    .replace('#if NUM_SUN_LIGHT_SHADOWS > 0\n\n\t\tfloat getSunShadow(', `#if NUM_SUN_LIGHT_SHADOWS > 0
#define COH_SEARCH ${search}
#define COH_FILTER ${filter}
${pcss}
		float getSunShadow(`)
    .replace(/float cascadeShadow = getShadow\([\s\S]*?\);/, (m) => `#ifdef COH_PCSS
float cascadeShadow = cohSoftShadow(shadowMap, sunShadowMatrix[cascadeOffset + i], i, vSunShadowWorldPosition.xyz, normalize(vSunShadowWorldNormal + 1e-6), sunLightShadow.shadowIntensity);
#else
${m}
#endif`)
    // Other shadow-casting lights get a small 4-tap filter in basic mode.
    .replace('shadow = step( shadowCoord.z, depth );', `vec2 tx = 1.0 / shadowMapSize;
      shadow = 0.25 * (step(shadowCoord.z, textureLod(shadowMap, shadowCoord.xy + tx * vec2(0.5, 0.5), 0.0).r) + step(shadowCoord.z, textureLod(shadowMap, shadowCoord.xy + tx * vec2(-0.5, 0.5), 0.0).r)
        + step(shadowCoord.z, textureLod(shadowMap, shadowCoord.xy + tx * vec2(0.5, -0.5), 0.0).r) + step(shadowCoord.z, textureLod(shadowMap, shadowCoord.xy - tx * 0.5, 0.0).r));`);
}
