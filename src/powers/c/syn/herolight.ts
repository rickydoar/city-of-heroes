import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import type { Fx } from '../fx/fx';
import { V } from '../fx/fx';
import { mat, uni } from './common';

const VS = /* glsl */`
#include <common>
#include <skinning_pars_vertex>
varying vec3 vN; varying vec3 vW; varying vec2 vUv; varying vec3 vRest;
void main(){
  #include <beginnormal_vertex>
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  #include <begin_vertex>
  #include <skinning_vertex>
  transformed += normalize(objectNormal)*0.004;
  vec4 w = modelMatrix*vec4(transformed,1.);
  vW = w.xyz; vN = normalize(mat3(modelMatrix)*objectNormal); vUv = uv; vRest = position;
  gl_Position = projectionMatrix*viewMatrix*w;
}`;
const FS = /* glsl */`
uniform sampler2D uMap; uniform float uHasMap, uAmt, uReach;
uniform vec3 uL0, uL1, uCol;
varying vec3 vN; varying vec3 vW; varying vec2 vUv; varying vec3 vRest;
vec3 lamp(vec3 L, vec3 N, vec3 Vd, vec3 alb, float flick){
  vec3 d = L-vW; float r = length(d); d/=r;
  float att = 1./(1.+r*r/(uReach*uReach));
  float wrap = clamp(dot(N,d)*0.55+0.45,0.,1.);
  float rim = pow(1.-clamp(dot(N,Vd),0.,1.),2.)*clamp(dot(N,d)+0.6,0.,1.);
  float spec = pow(max(dot(reflect(-d,N),Vd),0.),24.);
  return (alb*wrap*wrap*1.6 + vec3(rim*1.6+spec*0.8))*att*flick;
}
void main(){
  vec3 N = normalize(vN), Vd = normalize(cameraPosition-vW);
  vec3 alb = uHasMap>0.5 ? texture2D(uMap,vUv).rgb : vec3(0.3);
  alb = alb*1.6+0.06;
  float f0 = 0.8+0.5*fl(vec2(uTime*0.35,0.2)).r;
  float f1 = 0.8+0.5*fl(vec2(uTime*0.31,0.7)).r;
  // Bounce from the surrounding fire keeps the side facing the viewer readable.
  vec3 fill = alb*(0.35+0.65*clamp(dot(N,normalize(Vd+vec3(0.,0.6,0.))),0.,1.))*0.9*f0;
  vec3 c = (lamp(uL0,N,Vd,alb,f0)+lamp(uL1,N,Vd,alb,f1)+fill)*uCol*uAmt*uExposure;
  gl_FragColor = vec4(c,0.);
  /*OUT*/
}`;

/** Warm light thrown onto the hero's own body from two nearby sources, independent of the light pool. */
export class HeroLight {
  private parts: { src: THREE.SkinnedMesh; m: THREE.SkinnedMesh }[] = [];
  private u = { uL0: uni(V()), uL1: uni(V()), uCol: uni(new THREE.Color(1, 0.5, 0.2)), uAmt: uni(0), uReach: uni(1.6) };
  constructor(private fx: Fx, private root: THREE.Object3D | undefined, col?: THREE.Color) { if (col) this.u.uCol.value.copy(col); }
  private build() {
    this.root?.traverse((o) => {
      const s = o as THREE.SkinnedMesh, sm = s.material as THREE.MeshStandardMaterial;
      if (!s.isSkinnedMesh || !sm?.isMeshStandardMaterial || s.name.startsWith('civ')) return;
      const m = new THREE.SkinnedMesh(s.geometry, mat(this.fx, VS, FS, { ...this.u, uMap: uni(sm.map ?? this.fx.shared.uNoise.value), uHasMap: uni(sm.map ? 1 : 0) }, { side: THREE.FrontSide }));
      m.frustumCulled = false; m.renderOrder = 8; m.userData.noGhost = true;
      m.position.copy(s.position); m.quaternion.copy(s.quaternion); m.scale.copy(s.scale);
      s.parent!.add(m); m.bind(s.skeleton, s.bindMatrix);
      this.parts.push({ src: s, m });
    });
  }
  set(a: Vec3, b: Vec3, amt: number, reach = 1.6) {
    if (amt > 0 && !this.parts.length) this.build();
    this.u.uL0.value.copy(a); this.u.uL1.value.copy(b); this.u.uAmt.value = amt; this.u.uReach.value = reach;
    for (const p of this.parts) p.m.visible = amt > 0.01 && p.src.visible;
  }
  off() { for (const p of this.parts) p.m.visible = false; }
  dispose() { for (const p of this.parts) { p.m.removeFromParent(); (p.m.material as THREE.Material).dispose(); } this.parts = []; }
}
