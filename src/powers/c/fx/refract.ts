import * as THREE from 'three';
import { COMMON, OUT, PARTICLE_VS } from './glsl';
import { T } from './assets';

/**
 * A custom shader that rides three's transmission pass, so it can sample the opaque scene
 * (refraction, heat haze) and the scene environment regardless of the host's post chain.
 */
export function refractive(key: string, vs: string, fs: string, uniforms: Record<string, THREE.IUniform>, o: { blend?: boolean; side?: THREE.Side } = {}) {
  const m = new THREE.MeshPhysicalMaterial({ transmission: 1, side: o.side ?? THREE.FrontSide });
  if (o.blend) { m.transparent = true; m.depthWrite = false; }
  m.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, uniforms);
    sh.vertexShader = vs;
    sh.fragmentShader = /* glsl */`
#include <common>
#include <envmap_common_pars_fragment>
uniform sampler2D transmissionSamplerMap;
uniform vec2 transmissionSamplerSize;
uniform vec3 uAmb; uniform vec3 uSun; uniform vec3 uSunCol;
${COMMON}
vec3 envAt(vec3 d, float rough){
  #if defined(USE_ENVMAP) && defined(ENVMAP_TYPE_PMREM)
    return textureLod(envMap, envMapRotation*d, roughnessToMip(rough)).rgb*envMapIntensity;
  #else
    return mix(vec3(0.18,0.17,0.16), vec3(0.55,0.7,0.95), smoothstep(-0.3,0.5,d.y))*uAmb;
  #endif
}
vec3 sceneAt(vec2 uv, float lod){ return textureLod(transmissionSamplerMap, clamp(uv,0.002,0.998), lod).rgb; }
${fs}`;
  };
  m.customProgramCacheKey = () => 'powersC.' + key;
  return m;
}

const ICE_VS = /* glsl */`
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec3 vC; varying vec4 vClip; varying float vS;
void main(){
  mat4 m = modelMatrix;
  #ifdef USE_INSTANCING
    m = modelMatrix*instanceMatrix;
  #endif
  vC = vec3(1.);
  #ifdef USE_INSTANCING_COLOR
    vC = instanceColor;
  #endif
  vec4 w = m*vec4(position,1.);
  vW=w.xyz; vL=position;
  mat3 m3 = mat3(m);
  vS = length(m3[0]);
  vN=normalize(m3*(normal/vec3(dot(m3[0],m3[0]),dot(m3[1],m3[1]),dot(m3[2],m3[2]))));
  vClip = projectionMatrix*viewMatrix*w;
  gl_Position=vClip;
}`;

const ICE_FS = /* glsl */`
uniform sampler2D uIceMask, uIceN; uniform float uFrost; uniform float uGlow;
varying vec3 vN; varying vec3 vW; varying vec3 vL; varying vec3 vC; varying vec4 vClip; varying float vS;
void main(){
  vec3 G = normalize(vN); if(!gl_FrontFacing) G=-G;
  vec3 V = normalize(cameraPosition-vW);
  // triplanar-ish projection in a scaled object space
  vec3 an = abs(G);
  vec3 q = vW*0.45;
  vec2 uv = an.y>0.75 ? q.xz : (an.x>an.z ? q.zy : q.xy);
  vec3 nm = texture2D(uIceN, uv).xyz*2.-1.;
  vec3 T1 = normalize(cross(G, abs(G.y)>0.9?vec3(1,0,0):vec3(0,1,0))); vec3 B1 = cross(G,T1);
  vec3 N = normalize(G + (T1*nm.x+B1*nm.y)*0.45);
  float ndv = clamp(dot(N,V),0.,1.);
  float F = 0.02+0.98*pow(1.-ndv,5.);
  F = 0.08+0.92*pow(1.-ndv,4.);

  vec3 mk = texture2D(uIceMask, uv*0.8).rgb;
  // interior fracture planes via parallax layers
  vec3 Rf = refract(-V, N, 0.76);
  vec2 par = vec2(dot(Rf,T1), dot(Rf,B1));
  float c1 = texture2D(uIceMask, uv*0.8+par*0.12).r;
  float c2 = texture2D(uIceMask, uv*0.55+par*0.35+0.4).g;
  float c3 = texture2D(uIceMask, uv*0.4+par*0.7+0.7).r;
  float inner = c1*0.55+c2*0.35+c3*0.3;

  float thick = clamp(vS*1.6,0.15,4.)*(0.35+0.65*ndv);
  vec2 suv = vClip.xy/vClip.w*0.5+0.5;
  vec3 vn = (viewMatrix*vec4(N,0.)).xyz;
  vec2 off = -vn.xy*0.12*clamp(thick,0.4,1.5) + (vec2(c1,c2)-0.4)*0.02;
  float lod = 1.0+mk.b*2.5+inner*1.5;
  vec3 bg = vec3(sceneAt(suv+off,lod).r, sceneAt(suv+off*1.06,lod).g, sceneAt(suv+off*1.12,lod).b);
  vec3 absorb = exp(-(0.8+thick*1.6)*vec3(1.1,0.42,0.16)/max(vC,vec3(0.2)));

  float dif = max(dot(N,uSun),0.);
  float back = pow(clamp(dot(V,-uSun)*0.5+0.5,0.,1.),4.);
  vec3 amb = mix(envAt(N,1.0), uAmb, 0.5);
  // Keep the body of the ice cool even under a warm sun.
  vec3 sunN = mix(uSunCol, vec3(dot(uSunCol,vec3(0.33))), 0.6);
  vec3 scatterL = amb*0.9 + sunN*(0.2+dif*0.5+back*0.9);
  vec3 body = mix(bg, vec3(dot(bg,vec3(0.33))), 0.4)*absorb;
  vec3 milk = vec3(0.36,0.64,0.9)*vC*scatterL;
  body = mix(body, milk, clamp(0.18+inner*0.9 + thick*0.12, 0., 0.92));
  body += vec3(0.25,0.6,1.0)*uGlow*(inner+0.2)*uExposure;

  // rime gathers toward the base and on upward faces
  float fn = nz(uv*0.9).r;
  float frost = smoothstep(0.68,0.95, fn*0.7 + (1.-clamp(vL.y,0.,1.))*0.45*uFrost + max(G.y,0.)*0.15 + mk.r*0.25);
  vec3 rime = vec3(0.85,0.9,0.95)*(amb + uSunCol*(dif*0.9+0.1));

  vec3 R = reflect(-V,N);
  vec3 refl = envAt(R, 0.05+mk.b*0.15);
  float spec = pow(max(dot(R,uSun),0.),600.)*30. + pow(max(dot(R,uSun),0.),60.)*0.6;
  vec3 col = mix(body, refl, F) + uSunCol*spec*(1.-frost);
  col = mix(col, rime, frost*0.8);
  gl_FragColor = vec4(col,1.);
  ${OUT}
}`;

export function iceMaterial(shared: Record<string, THREE.IUniform>, frost = 1, glow = 0) {
  return refractive('ice', ICE_VS, ICE_FS, { ...shared, uIceMask: T.iceMask(), uIceN: T.iceN(), uFrost: { value: frost }, uGlow: { value: glow } });
}

/** Heat haze (kind 12) and pressure-wave lensing (kind 13) sprites. */
export function hazeMaterial(shared: Record<string, THREE.IUniform>) {
  return refractive('haze', PARTICLE_VS, /* glsl */`
uniform vec2 uRes;
varying vec2 vUv; varying vec4 vCol; varying vec4 vInfo; varying vec4 vL; varying vec2 vH;
void main(){
  vec2 c = vUv*2.-1.; float r=length(c); float t=vInfo.x;
  vec2 suv = gl_FragCoord.xy/uRes;
  vec2 d; float a;
  if(vInfo.y<12.5){
    vec2 uv = vUv*vec2(0.5,0.35)+vec2(vInfo.z*7., -uTime*0.7);
    vec2 n = vec2(nz(uv).r, nz(uv+0.37).r)-0.5;
    a = smoothstep(1.,0.2,r)*sin(t*3.14159)*vL.z;
    d = n*0.022*a*vCol.a;
  } else {
    float R = 0.25+0.65*(1.-(1.-t)*(1.-t));
    float w = (r-R)/0.12;
    float ring = exp(-w*w);
    a = ring*(1.-t)*smoothstep(1.,0.9,r);
    d = -normalize(c+1e-4)*w*a*0.03*vCol.a;
  }
  if(a<0.01) discard;
  gl_FragColor = vec4(sceneAt(suv+d,0.), clamp(a*3.,0.,1.));
  ${OUT}
}`, shared, { blend: true, side: THREE.DoubleSide });
}
