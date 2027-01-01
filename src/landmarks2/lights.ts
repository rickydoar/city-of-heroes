import * as THREE from 'three';
import type { Lamp } from './kit';
import type { Atmos } from './atmos';
import type { Shared } from './materials';

/** Camera-facing glare sprites for every lamp on a bridge. kind: 0 steady, 1 beacon blink, 2 Bay Lights shimmer, 3 always-on dim. */
export function createLamps(lamps: Lamp[], S: Shared, atmos: Atmos) {
  const n = lamps.length;
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  const P = new Float32Array(n * 3), A = new Float32Array(n * 4), B = new Float32Array(n);
  lamps.forEach((l, i) => { P.set(l.p, i * 3); A.set([l.c, l.size, l.kind, l.phase], i * 4); B[i] = l.seg; });
  g.setAttribute('iP', new THREE.InstancedBufferAttribute(P, 3));
  g.setAttribute('iA', new THREE.InstancedBufferAttribute(A, 4));
  g.setAttribute('iS', new THREE.InstancedBufferAttribute(B, 1));
  g.instanceCount = n;
  const m = new THREE.ShaderMaterial({
    uniforms: { ...atmos.uniforms, uNight: S.uNight, uTime: S.uTime, uPx: S.uPx, uSeg: S.uSeg, uGlow: S.uGlow, fogColor: { value: new THREE.Color() }, fogDensity: { value: 0 }, fogNear: { value: 1 }, fogFar: { value: 2000 } },
    fog: true, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: /* glsl */`
attribute vec3 iP; attribute vec4 iA; attribute float iS;
uniform float uNight,uTime,uPx,uGlow; uniform highp sampler2D uSeg;
varying vec2 vQ; varying vec3 vC;
#include <common>
#include <fog_pars_vertex>
${atmos.glsl}
vec3 gc(float id){ if(id<0.5) return vec3(1.0,0.55,0.22); if(id<1.5) return vec3(1.0,0.8,0.58); if(id<2.5) return vec3(0.85,0.92,1.0); if(id<3.5) return vec3(1.0,0.06,0.03); if(id<4.5) return vec3(0.1,1.0,0.45); return vec3(1.0,0.45,0.18);}
void main(){
  vQ=position.xy;
  vec3 toC=cameraPosition-iP; float d=length(toC); toC/=d;
  float k=uNight*iA.y;
  float kind=iA.z;
  if(kind>0.5&&kind<1.5) k=(0.25+0.75*uNight)*iA.y*(0.15+0.85*smoothstep(0.3,0.5,sin(uTime*2.6+iA.w)));
  if(kind>1.5&&kind<2.5){
    float w=sin(iA.w*0.021-uTime*0.7+sin(iP.y*0.08+uTime*0.3)*1.5)*0.5+0.5;
    float w2=sin(iA.w*0.13+iP.y*0.21+uTime*1.3)*0.5+0.5;
    k*=0.08+0.9*smoothstep(0.4,0.95,w*0.75+w2*0.35);
  }
  if(iS>0.5 && texelFetch(uSeg,ivec2(int(iS+0.5),0),0).w>0.5) k=0.0;
  float r0=0.9*max(iA.y,0.4);
  float r=max(r0,d*uPx*3.0);
  float att=clamp(r0/r*2.5,kind>1.5&&kind<2.5?0.12:0.4,1.0);
  vec3 wp=iP+toC*min(d*0.5,1.5+d*0.004);
  vec4 mvPosition=viewMatrix*vec4(wp,1.0);
  mvPosition.xy+=position.xy*r*2.0;
  vC=gc(iA.x)*k*att*uGlow;
  if(k>=0.002) vC*=mix(bridgeAtmos(iP).a,1.0,0.15);
  gl_Position=k<0.002?vec4(2,2,2,1):projectionMatrix*mvPosition;
  #include <fog_vertex>
}`,
    fragmentShader: /* glsl */`
varying vec2 vQ; varying vec3 vC;
#include <common>
#include <fog_pars_fragment>
void main(){
  float r=length(vQ); if(r>1.0) discard;
  float core=exp(-r*r*60.0)*6.0; float halo=exp(-r*5.0)*0.5*(1.0-r);
  float f=1.0;
  #ifdef USE_FOG
    #ifdef FOG_EXP2
      f=exp(-fogDensity*fogDensity*vFogDepth*vFogDepth*0.5);
    #else
      f=1.0-smoothstep(fogNear,fogFar,vFogDepth)*0.8;
    #endif
  #endif
  gl_FragColor=vec4(vC*(core+halo)*f,1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
  });
  const mesh = new THREE.Mesh(g, m);
  mesh.frustumCulled = false; mesh.renderOrder = 5; mesh.name = 'bridgeLamps';
  return mesh;
}
