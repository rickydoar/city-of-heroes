import * as THREE from 'three';
import type { GameContext, RenderSystem } from '@/contracts';

/** Optional extras the engine's renderer exposes beyond the contract. */
interface EngineRender extends RenderSystem {
  lighting?: { exposure: number };
  exposureBias?: number;
  depthTexture?: THREE.Texture;
  uniforms: RenderSystem['uniforms'] & { skyFill?: { value: THREE.Color }; groundFill?: { value: THREE.Color }; haze?: { value: number } };
}

/** Lighting, exposure and scene depth shared by every effect material. */
export const env = {
  uSun: { value: new THREE.Vector3(0.5, 0.6, 0.4).normalize() },
  uSunC: { value: new THREE.Color(1.4, 1.25, 1.1) },
  uSky: { value: new THREE.Color(0.32, 0.37, 0.45) },
  uGnd: { value: new THREE.Color(0.16, 0.14, 0.13) },
  uFogC: { value: new THREE.Color(0.5, 0.55, 0.6) },
  uFog: { value: 0 },
  /** Multiplier that keeps emissive effects steady as scene exposure changes. */
  uGain: { value: 1 },
  tDepth: { value: null as THREE.Texture | null },
  uDepthP: { value: new THREE.Vector4() },
};

export const ENV_GLSL = /* glsl */`
uniform vec3 uSun; uniform vec3 uSunC; uniform vec3 uSky; uniform vec3 uGnd; uniform vec3 uFogC; uniform float uFog; uniform float uGain;
uniform sampler2D tDepth; uniform vec4 uDepthP;
float linZ(float d){ return uDepthP.z*uDepthP.w/(uDepthP.w-d*(uDepthP.w-uDepthP.z)); }
/** Fade where a sprite meets scene geometry; z is the fragment's view depth. */
float softZ(float z, float range){
  if(uDepthP.w<=0.) return 1.;
  float s=clamp((linZ(texture2D(tDepth,gl_FragCoord.xy*uDepthP.xy).r)-z)/range,0.,1.);
  return s*s*(3.-2.*s);
}
vec3 fogged(vec3 c, float z){ return mix(c,uFogC,1.-exp(-z*uFog)); }
`;

export function syncEnv(ctx: GameContext) {
  const R = ctx.render as EngineRender | undefined, u = R?.uniforms;
  if (!R || !u) return;
  if (u.sunDir?.value && u.sunDir.value.lengthSq() > 0.1) env.uSun.value.copy(u.sunDir.value).normalize();
  if (u.skyFill && R.lighting) {
    const ex = (R.lighting.exposure || 1) * (R.exposureBias ?? 1);
    env.uSunC.value.copy(u.sunColor.value).multiplyScalar(0.26);
    env.uSky.value.copy(u.skyFill.value).multiplyScalar(0.6);
    env.uGnd.value.copy(u.groundFill?.value ?? u.skyFill.value).multiplyScalar(0.6);
    env.uGain.value = THREE.MathUtils.clamp(1 / ex, 0.65, 2);
    env.uFogC.value.copy(u.fogColor.value);
    env.uFog.value = 0.0006 + (u.haze?.value ?? 0) * 0.5;
    const d = R.depthTexture, img = d?.image as { width: number; height: number } | undefined;
    if (d && img) { env.tDepth.value = d; env.uDepthP.value.set(1 / img.width, 1 / img.height, ctx.camera.near, ctx.camera.far); }
  } else {
    const night = u.night?.value ?? 0, sc = u.sunColor?.value;
    if (sc) env.uSunC.value.copy(sc).multiplyScalar((1.5 * (1 - night * 0.93)) / Math.max(sc.r, sc.g, sc.b, 1e-3));
    env.uSky.value.setRGB(0.32, 0.37, 0.45).multiplyScalar(1 - night * 0.8);
    env.uGnd.value.setRGB(0.16, 0.14, 0.13).multiplyScalar(1 - night * 0.8);
  }
}

/** Keep the scene target's alpha channel, which the engine uses for material data. */
export function keepAlpha<T extends THREE.Material>(m: T, additive = false): T {
  m.blending = THREE.CustomBlending;
  m.blendSrc = additive ? THREE.OneFactor : THREE.SrcAlphaFactor;
  m.blendDst = additive ? THREE.OneFactor : THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  return m;
}
