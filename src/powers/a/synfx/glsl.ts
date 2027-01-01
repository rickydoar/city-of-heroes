import * as THREE from 'three';
import { tex } from '../fx/assets';
import { env, ENV_GLSL } from '../fx/env';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = V(0, 1, 0);
export const TAU = Math.PI * 2;
export const rr = (a = 0, b = 1) => a + (b - a) * Math.random();
export const sat = (x: number) => Math.min(1, Math.max(0, x));
export const mix = (a: number, b: number, t: number) => a + (b - a) * t;
export const out3 = (t: number) => 1 - (1 - sat(t)) ** 3;
export const in3 = (t: number) => sat(t) ** 3;
export const smooth = (a: number, b: number, x: number) => { const t = sat((x - a) / (b - a)); return t * t * (3 - 2 * t); };
export const dir3 = (o = V()) => { const y = rr(-1, 1), a = rr(0, TAU), s = Math.sqrt(1 - y * y); return o.set(Math.cos(a) * s, y, Math.sin(a) * s); };
export const polar = (c: THREE.Vector3, r: number, a: number, h = 0, o = V()) => o.set(c.x + Math.cos(a) * r, c.y + h, c.z + Math.sin(a) * r);
export const pick = <T>(a: readonly T[]) => a[(Math.random() * a.length) | 0];

/** Colour ramp of an element: `deep` at the cool edge, `mid` in the body, white at the core. */
export interface Hue { mid: THREE.Color; deep: THREE.Color; hex: number; smoke: THREE.Color }
const hue = (mid: number, deep: number, smoke: [number, number, number] = [0.1, 0.1, 0.11]): Hue => ({ mid: new THREE.Color(mid), deep: new THREE.Color(deep), hex: mid, smoke: new THREE.Color(...smoke) });
export const HUE = {
  fire: hue(0xff5a0a, 0xa01402, [0.07, 0.065, 0.06]),
  volt: hue(0x4a78ff, 0x3a18c8, [0.09, 0.1, 0.13]),
  gamma: hue(0x48ff18, 0x0a7a2a, [0.1, 0.13, 0.08]),
  ion: hue(0x1c8cff, 0x0a1cc0, [0.08, 0.1, 0.14]),
  solar: hue(0xff8a10, 0xc81c04, [0.1, 0.08, 0.08]),
  cosmic: hue(0xff9a40, 0x7020d0, [0.1, 0.08, 0.12]),
  kinetic: hue(0xff8a2a, 0xb02a04, [0.2, 0.18, 0.16]),
  earth: hue(0xff8c1a, 0xa03004, [0.2, 0.17, 0.13]),
  warp: hue(0x8a70ff, 0x2a1880, [0.2, 0.19, 0.2]),
};

export const shared = {
  ...env,
  uTime: { value: 0 },
  tNoise: { value: null as THREE.Texture | null },
  tCells: { value: null as THREE.Texture | null },
  tLava: { value: null as THREE.Texture | null },
};
export function loadShared() {
  shared.tNoise.value ??= tex('syn/noise.jpg');
  shared.tCells.value ??= tex('syn/cells.jpg');
  shared.tLava.value ??= tex('syn/lava.jpg');
}

export const COMMON = /* glsl */`
${ENV_GLSL}
uniform float uTime; uniform sampler2D tNoise; uniform sampler2D tCells; uniform sampler2D tLava;
float sat(float x){ return clamp(x,0.,1.); }
float sq(float x){ return x*x; }
mat2 rot2(float a){ float c=cos(a), s=sin(a); return mat2(c,-s,s,c); }
vec3 nz(vec2 p){ return texture2D(tNoise,p).rgb; }
vec3 nzl(vec2 p){ return textureLod(tNoise,p,0.).rgb; }
/** Incandescence: deep edge, saturated body, white-hot core. */
vec3 ramp(float t, vec3 mid, vec3 deep){
  vec3 c=mix(deep*.3,deep*.9,smoothstep(0.,.3,t));
  c=mix(c,mid*1.5,smoothstep(.25,.75,t));
  c=mix(c,mix(mid,vec3(1.),.35)*2.8,smoothstep(.75,1.2,t));
  return mix(c,mix(mid,vec3(1.),.8)*4.5,smoothstep(1.2,1.8,t));
}
vec3 lit(vec3 alb, float l){ return alb*(uSunC*(.15+l*.95)+uSky*1.1); }
`;
export const OUT = `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;

/** Premultiplied blending that leaves the target's alpha (material data) alone. */
export function premul<T extends THREE.Material>(m: T): T {
  m.transparent = true; m.depthWrite = false;
  m.blending = THREE.CustomBlending; m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneMinusSrcAlphaFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  m.forceSinglePass = true;
  return m;
}
export function shader(vertexShader: string, frag: string, uniforms: Record<string, THREE.IUniform> = {}, o: THREE.ShaderMaterialParameters = {}) {
  return premul(new THREE.ShaderMaterial({
    vertexShader, fragmentShader: `${COMMON}\n${frag.replace(/OUT;/g, OUT)}`,
    uniforms: { ...shared, ...uniforms }, side: THREE.DoubleSide, ...o,
  }));
}
