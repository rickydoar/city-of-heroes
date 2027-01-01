import * as THREE from 'three';

export const COMMON = /* glsl */`
uniform sampler2D tNoise, tFlow, tGround, tLava, tScene;
uniform float uTime, uGain, uHasScene;
uniform vec2 uRes, uNF;
uniform vec3 uAmb, uSunCol, uSunDir;

vec3 nz(vec2 p){ return texture2D(tNoise, p).rgb; }
vec3 fl(vec2 p){ return texture2D(tFlow, p).rgb; }
float sq(float x){ return x*x; }
float h11(float p){ p = fract(p*.1031); p *= p+33.33; p *= p+p; return fract(p); }
vec3 hue(vec3 c){ vec3 h = c / max(max(c.r, max(c.g, c.b)), 1e-3); return mix(h, vec3(dot(h,vec3(0.33))), 0.18); }
/** Temperature ramp in any hue: deep saturated fringe, full body, white-hot core. */
vec3 ramp(vec3 c, float t){
  vec3 h = hue(c); vec3 deep = h*h;
  vec3 o = mix(deep*0.15, deep*0.8, smoothstep(0.0, 0.4, t));
  o = mix(o, h*1.3, smoothstep(0.35, 0.75, t));
  return mix(o, mix(h, vec3(1.0), 0.7)*2.2, smoothstep(0.8, 1.3, t));
}
vec3 fireRamp(float t){
  vec3 o = mix(vec3(0.25,0.02,0.0), vec3(0.9,0.16,0.015), smoothstep(0.0,0.4,t));
  o = mix(o, vec3(1.4,0.55,0.1), smoothstep(0.35,0.8,t));
  return mix(o, vec3(2.3,1.7,1.0), smoothstep(0.8,1.3,t));
}
float sceneZ(){ return uHasScene > 0.5 ? texture2D(tScene, gl_FragCoord.xy/uRes).a : 1e5; }
float softZ(float z, float range){ return uHasScene > 0.5 ? clamp((sceneZ()-z)/range, 0.0, 1.0) : 1.0; }
vec4 outc(vec3 c, float a){ c = clamp(c, 0.0, 48.0); if (any(isnan(c)) || isnan(a)) return vec4(0.0); return vec4(c, clamp(a,0.0,1.0)); }
`;

export const VERT = /* glsl */`
varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying vec3 vO; varying float vZ;
void main(){
  vUv = uv; vO = position;
  vec4 w = modelMatrix*vec4(position,1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix)*normal);
  vec4 mv = viewMatrix*w; vZ = -mv.z; gl_Position = projectionMatrix*mv;
}`;

export const HEAD = /* glsl */`${COMMON}
uniform vec3 uC1, uC2, uC3;
uniform float uA, uT, uK, uSeed, uP, uQ;
uniform vec4 uV;
varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying vec3 vO; varying float vZ;
`;

/** Premultiplied blending that leaves the engine's material data in alpha alone. */
export function blend(m: THREE.ShaderMaterial) {
  m.transparent = true; m.depthWrite = false; m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  m.forceSinglePass = true;
  return m;
}
