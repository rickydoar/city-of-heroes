import * as THREE from 'three';
import { rockGeometry, rockMaterial, type RockShape } from '@/powers/d/fx/rocks';
import { tex } from '../fx/assets';
import type { SynFx } from './core';
import { HUE, V, out3, premul, rr, sat, shader, shared, type Hue } from './glsl';

const BODY = new Set(['suit', 'armor', 'hood', 'maskplates', 'boots']);
function bodyMeshes(root: THREE.Object3D, heavy = true) {
  const out: THREE.SkinnedMesh[] = [];
  root.traverse((o) => { const m = o as THREE.SkinnedMesh; if (m.isSkinnedMesh && BODY.has(m.name) && (heavy || !m.userData.noGhost)) out.push(m); });
  return out;
}
function overlay(src: THREE.SkinnedMesh, mat: THREE.Material) {
  const m = new THREE.SkinnedMesh(src.geometry, mat);
  m.bind(src.skeleton, src.bindMatrix); m.bindMode = src.bindMode;
  m.frustumCulled = false; m.userData.noGhost = true; m.userData.iceCoat = true; m.name = 'synfx.skin';
  src.parent!.add(m); return m;
}

export type SkinKind = 'stone' | 'magma' | 'gamma';
export interface Skin { pulse: number; stop(): void }

// Rest-pose coordinates of the hero: metres, facing -Z, hands near (+-0.6, 1.05, -0.3).
const KINDS: Record<SkinKind, { push: string; field: string; surf: string; glow: string; rough: string }> = {
  stone: {
    push: `float limb=smoothstep(.3,.55,ax); float sh=exp(-sq7((position.y-1.47)*7.))*smoothstep(.1,.25,ax);
      float bulk=.05+.05*limb*smoothstep(.9,1.1,position.y)+.06*sh+.035*(1.-smoothstep(.3,.6,position.y));
      bulk*=mix(1.,.35,smoothstep(1.58,1.66,position.y));`,
    field: 'vR.y/1.9',
    surf: `vec3 ce=tri(tCells,vR*1.1,tw); vec3 rk=tri(tRock,vR*1.6+ce.g,tw); vec3 rk2=tri(tRock,vR*4.,tw);
      float crack=smoothstep(.6,.95,ce.r);
      float lum=dot(rk,vec3(.33));
      vec3 stone=mix(vec3(lum),rk,.3)*vec3(.5,.56,.7);
      diffuseColor.rgb=stone*(.75+ce.g*.5)*(.8+rk2.r*1.2)*(1.-crack*.9);`,
    glow: `float d=length(vR-vec3(0.,1.4,0.)); float beat=pow(.5+.5*sin(d*10.-uTime*3.),3.);
      float seam=smoothstep(.7,1.,ce.r)*smoothstep(.3,.6,n.r+.15);
      totalEmissiveRadiance+=diffuseColor.rgb*.1+rampS(seam*(.7+beat*.35+uPulse*.6)+exp(-d*7.)*.8)*uGain+vec3(3.,1.2,.3)*edge;`, rough: '.9',
  },
  magma: {
    push: `float bulk=.012+.03*smoothstep(.38,.6,ax);`,
    field: 'clamp((.62-abs(vR.x))*4.2,0.,1.5)',
    surf: `vec3 lv=tri(tLava,vR*3.2+vec3(0.,uTime*.05,0.),tw); vec3 ce=tri(tCells,vR*4.,tw);
      float crack=smoothstep(.45,.95,ce.r);
      float hot=clamp(smoothstep(.45,.95,lv.r)*.8+crack+smoothstep(.52,.62,abs(vR.x))*.45,0.,1.4);
      diffuseColor.rgb=vec3(.05,.04,.035)*(.5+lv.b)*(1.-crack);`,
    glow: `float fl=.8+.2*sin(uTime*7.+n.r*30.); totalEmissiveRadiance+=rampS(hot*fl*(.9+uPulse*.6))*uGain+vec3(4.,1.,.1)*edge;`, rough: '.8',
  },
  gamma: {
    push: `float arm=smoothstep(.18,.4,ax)*step(.9,position.y); float ch=exp(-sq7((position.y-1.4)*6.));
      float bulk=.012+.03*arm+.03*ch+.012*(1.-smoothstep(.5,.9,position.y)); bulk*=1.-smoothstep(1.56,1.64,position.y)*.8;`,
    field: 'length(vR-vec3(0.,1.4,0.))',
    surf: `vec3 n2=tri(tNoise,vR*2.5+n.r*.3,tw); vec3 ce=tri(tCells,vR*vec3(2.2,1.4,2.2)+n.r*.15,tw);
      float crack=max(smoothstep(.5,.95,ce.r),smoothstep(.7,1.,ce.b)*.6)*smoothstep(.1,.4,n.b);
      float fib=tri(tNoise,vR*vec3(9.,2.,9.),tw).g;
      diffuseColor.rgb=mix(vec3(.04,.07,.03),vec3(.12,.2,.08),fib*n2.b*1.6);`,
    glow: `float d=length(vR-vec3(0.,1.4,-.1)); float beat=pow(.5+.5*sin(d*16.-uTime*6.),3.);
      float core=exp(-d*9.);
      totalEmissiveRadiance+=rampS(crack*(.75+beat*.6+uPulse*.6)+core*(.8+.3*sin(uTime*6.))+edge)*uGain+uMid*pow(1.-saturate(dot(normal,normalize(vViewPosition))),3.)*.5*uGain;`, rough: '.45',
  },
};

/** A second skin grown over the hero's body. */
export function skin(fx: SynFx, root: THREE.Object3D, kind: SkinKind, life: number, grow = 0.6): Skin {
  const K = KINDS[kind], h = kind === 'gamma' ? HUE.gamma : kind === 'stone' ? HUE.earth : HUE.fire;
  const u = { uGrow: { value: 0 }, uPulse: { value: 0 }, uMid: { value: h.mid }, uDeep: { value: h.deep }, tRock: { value: tex('rock_diff.jpg', true) }, tRockN: { value: tex('rock_nor.jpg') } };
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0 });
  mat.customProgramCacheKey = () => 'synfx-skin-' + kind;
  mat.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, u, { uTime: shared.uTime, tNoise: shared.tNoise, tCells: shared.tCells, tLava: shared.tLava, uGain: shared.uGain });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vR; varying vec3 vRN; uniform float uGrow; float sq7(float x){return x*x;}')
      .replace('#include <begin_vertex>', `#include <begin_vertex>
vR=position; vRN=normal; float ax=abs(position.x); ${K.push}
float lump=sin(position.x*31.+position.y*17.)*sin(position.y*23.+position.z*29.)*.5+.5;
transformed+=normalize(objectNormal)*(bulk*(.6+lump*.8))*smoothstep(0.,.6,uGrow)+normalize(objectNormal)*.004;`);
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', `#include <common>
varying vec3 vR; varying vec3 vRN; uniform float uGrow,uPulse,uTime,uGain; uniform vec3 uMid,uDeep; uniform sampler2D tNoise,tCells,tLava,tRock,tRockN;
vec3 tri(sampler2D t,vec3 p,vec3 w){ return texture2D(t,p.zy).rgb*w.x+texture2D(t,p.xz).rgb*w.y+texture2D(t,p.xy).rgb*w.z; }
vec3 rampS(float t){ vec3 c=mix(uDeep*.3,uDeep,smoothstep(0.,.3,t)); c=mix(c,uMid*1.6,smoothstep(.25,.7,t)); c=mix(c,mix(uMid,vec3(1.),.4)*3.,smoothstep(.7,1.2,t)); return c*smoothstep(.05,.3,t); }`)
      .replace('#include <map_fragment>', `
vec3 rn=normalize(vRN); vec3 tw=pow(abs(rn),vec3(4.)); tw/=tw.x+tw.y+tw.z;
vec3 n=tri(tNoise,vR*1.7,tw);
float fld=${K.field}+(n.r-.5)*.35+(n.b-.5)*.15;
float cut=uGrow*1.5-.15-fld; if(cut<0.) discard;
float edge=1.-smoothstep(0.,.08,cut);
${K.surf}`)
      .replace('#include <roughnessmap_fragment>', `float roughnessFactor=${K.rough};`)
      .replace('#include <normal_fragment_maps>', `
vec3 q=vR*3.; vec3 a1=texture2D(tRockN,q.zy).xyz*2.-1., a2=texture2D(tRockN,q.xz).xyz*2.-1., a3=texture2D(tRockN,q.xy).xyz*2.-1.;
vec2 pt=(a1.xy*tw.x+a2.xy*tw.y+a3.xy*tw.z)*1.3-vec2(dFdx(crack),dFdy(crack))*6.;
normal=normalize(normal+vec3(pt,0.));`)
      .replace('#include <emissivemap_fragment>', K.glow);
  };
  const made = bodyMeshes(root).map((s) => { const m = overlay(s, mat); m.castShadow = kind !== 'magma'; m.receiveShadow = true; return m; });
  let out = -1;
  const api: Skin = { pulse: 0, stop: () => { if (out < 0) out = task.t; } };
  const task = fx.anim(life + 0.6, (_k, dt, t) => {
    if (t > life && out < 0) out = t;
    u.uGrow.value = out < 0 ? sat(t / grow) : sat(1 - (t - out) / 0.5);
    if (out >= 0 && t - out > 0.5) return false;
    api.pulse = Math.max(0, api.pulse - dt * 3); u.uPulse.value = api.pulse;
  }, () => { made.forEach((m) => m.removeFromParent()); mat.dispose(); });
  return api;
}

/** Glowing sheath that hugs a skinned body. */
export function sheath(fx: SynFx, root: THREE.Object3D, h: Hue, life: number, o: { push?: number; i?: number; flicker?: number; flow?: number } = {}) {
  const src = bodyMeshes(root);
  let ws = 1;
  if (!src.length) {
    root.traverse((c) => { const m = c as THREE.SkinnedMesh; if (m.isSkinnedMesh && m.visible && !m.userData.iceCoat && src.length < 3 && !(m.material as THREE.Material).transparent) src.push(m); });
    if (src[0]) ws = src[0].getWorldScale(V()).x || 1;
  }
  const u = { uMid: { value: h.mid }, uDeep: { value: h.deep }, uA: { value: 0 }, uPush: { value: (o.push ?? 0.03) / ws }, uI: { value: o.i ?? 1 }, uFl: { value: o.flicker ?? 0 }, uFlow: { value: o.flow ?? 0.6 }, uSc: { value: ws } };
  const mat = premul(shader(`#include <common>
#include <skinning_pars_vertex>
uniform float uPush,uSc; varying vec3 vN; varying vec3 vV; varying vec3 vR;
void main(){
#include <beginnormal_vertex>
#include <skinbase_vertex>
#include <skinnormal_vertex>
#include <begin_vertex>
vR=position*uSc; transformed+=normalize(objectNormal)*uPush;
#include <skinning_vertex>
vec4 mv=modelViewMatrix*vec4(transformed,1.); vN=normalize(normalMatrix*objectNormal); vV=-mv.xyz; gl_Position=projectionMatrix*mv; }`,
  `uniform vec3 uMid,uDeep; uniform float uA,uI,uFl,uFlow; varying vec3 vN; varying vec3 vV; varying vec3 vR;
void main(){ float f=1.-abs(dot(normalize(vN),normalize(vV)));
  vec2 q=vec2(vR.x+vR.z*.7,vR.y-uTime*uFlow)*1.3;
  vec3 n=nz(q), m=nz(q*2.3+n.r*.4+floor(uTime*14.)*uFl*.37);
  float fil=smoothstep(.6,.95,m.g)*smoothstep(.3,.7,n.r);
  float t=(pow(f,2.5)*1.1+fil*.9)*uI*(.6+n.b*.8);
  float fl=mix(1.,step(.35,fract(sin(floor(uTime*20.))*437.5)),uFl);
  gl_FragColor=vec4(ramp(t,uMid,uDeep)*smoothstep(.1,.5,t)*uA*fl*uGain,0.); OUT; }`, u, { side: THREE.FrontSide }));
  const made = src.map((s) => { const m = overlay(s, mat); m.renderOrder = 16; return m; });
  const api = { i: o.i ?? 1, stop: () => task.stop() };
  const task = fx.anim(life, (_k, _dt, t) => { u.uA.value = Math.min(1, t * 4, (life - t) * 3); u.uI.value = api.i; }, () => { made.forEach((m) => m.removeFromParent()); mat.dispose(); });
  return api;
}

// [bone, rest position, size, shape, direction the long axis points]
type Plate = [string, [number, number, number], [number, number, number], RockShape, [number, number, number]?];
const both = (b: string, p: [number, number, number], s: [number, number, number], sh: RockShape, d?: [number, number, number]): Plate[] =>
  [[b + '_l', p, s, sh, d], [b + '_r', [-p[0], p[1], p[2]], s, sh, d && [-d[0], d[1], d[2]]]];
const PLATES: Record<'stone' | 'magma', Plate[]> = {
  stone: [
    ...both('upperarm', [-0.28, 1.5, -0.01], [0.22, 0.17, 0.22], 'boulder'),
    ...both('upperarm', [-0.32, 1.58, 0.02], [0.42, 0.4, 0.42], 'spike', [-0.7, 1, 0.25]),
    ...both('upperarm', [-0.38, 1.5, 0.06], [0.3, 0.26, 0.3], 'spike', [-1, 0.5, 0.4]),
    ...both('lowerarm', [-0.49, 1.2, -0.12], [0.15, 0.15, 0.2], 'boulder', [-0.6, -0.55, -0.8]),
    ...both('lowerarm', [-0.47, 1.26, -0.06], [0.24, 0.26, 0.24], 'spike', [-0.5, 0.7, 0.8]),
    ...both('hand', [-0.6, 1.07, -0.3], [0.15, 0.15, 0.15], 'boulder'),
    ['spine_03', [0, 1.42, 0.1], [0.24, 0.22, 0.14], 'boulder'],
    ['spine_03', [0, 1.4, -0.14], [0.2, 0.16, 0.1], 'boulder'],
    ['spine_03', [0.08, 1.5, 0.16], [0.36, 0.42, 0.36], 'spike', [0.3, 1, 0.7]],
    ['spine_03', [-0.1, 1.44, 0.17], [0.32, 0.34, 0.32], 'spike', [-0.4, 0.8, 0.9]],
    ['spine_02', [0.03, 1.25, 0.14], [0.26, 0.24, 0.26], 'spike', [0.1, 0.5, 1]],
    ['spine_02', [0, 1.22, 0.06], [0.17, 0.13, 0.14], 'boulder'],
    ...both('calf', [-0.17, 0.32, -0.04], [0.12, 0.19, 0.12], 'boulder'),
    ...both('thigh', [-0.16, 0.78, 0], [0.12, 0.17, 0.13], 'boulder'),
    ['head', [0, 1.82, -0.01], [0.13, 0.08, 0.14], 'boulder'],
  ],
  magma: [
    ...both('hand', [-0.6, 1.07, -0.3], [0.075, 0.075, 0.085], 'boulder'),
    ...both('lowerarm', [-0.52, 1.17, -0.17], [0.06, 0.06, 0.1], 'boulder', [-0.6, -0.55, -0.8]),
    ...both('lowerarm', [-0.47, 1.25, -0.08], [0.1, 0.14, 0.1], 'spike', [-0.5, 0.8, 0.6]),
  ],
};
const plateMats = new Map<string, THREE.MeshStandardMaterial>();

/** Masses of rock locked onto the hero's bones. Stone flies in from the ground. */
export function plates(fx: SynFx, root: THREE.Object3D, kind: 'stone' | 'magma', life: number) {
  const src = bodyMeshes(root)[0]; if (!src) return { stop() {} };
  let mat = plateMats.get(kind);
  const probe = rockGeometry('boulder', 0);
  if (!probe.attributes.uv) return { stop() {} };
  if (!mat) { mat = kind === 'stone' ? rockMaterial({ tint: new THREE.Color(0.55, 0.65, 0.95), glow: HUE.earth.hex, glowAmt: 0.6 }) : rockMaterial({ glow: 0xff4a08, glowAmt: 5, char: 0.8 }); plateMats.set(kind, mat); }
  const sk = src.skeleton, items: { m: THREE.Mesh; s: THREE.Vector3; p: THREE.Vector3; from: THREE.Vector3; d: number }[] = [];
  PLATES[kind].forEach(([b, p, s, shape, d], i) => {
    const bi = sk.bones.findIndex((x) => x.name === b); if (bi < 0) return;
    const inv = sk.boneInverses[bi], m = new THREE.Mesh(rockGeometry(shape, i, true), mat);
    const q = new THREE.Quaternion();
    if (d) q.setFromUnitVectors(shape === 'spike' ? V(0, 1, 0) : V(0, 0, 1), V(...d).normalize()); else q.setFromEuler(new THREE.Euler(rr(-0.3, 0.3), rr(0, 6), rr(-0.3, 0.3)));
    const M = new THREE.Matrix4().compose(V(...p), q, V(1, 1, 1)).premultiply(inv);
    M.decompose(m.position, m.quaternion, m.scale);
    m.castShadow = true; m.receiveShadow = true; m.userData.noGhost = true; m.userData.iceCoat = true;
    sk.bones[bi].add(m);
    const from = V(p[0] * 4 + rr(-0.5, 0.5), -0.2, p[2] * 4 + rr(-0.8, 0.8)).applyMatrix4(inv);
    items.push({ m, s: V(...s), p: m.position.clone(), from, d: kind === 'stone' ? (p[1] / 1.9) * 0.45 + rr(0, 0.1) : rr(0, 0.15) });
    m.scale.setScalar(1e-3);
  });
  const task = fx.anim(life, (_k, _dt, t) => {
    for (const it of items) {
      const k = (t - it.d) / 0.35, e = out3(k);
      it.m.position.lerpVectors(it.from, it.p, kind === 'stone' ? e : 1);
      it.m.scale.copy(it.s).multiplyScalar((kind === 'stone' ? 1.35 : 1.2) * Math.max(1e-3, Math.min(1, k * 2.5) + Math.sin(sat(k) * Math.PI) * 0.1));
    }
  }, () => items.forEach((it) => it.m.removeFromParent()));
  return task;
}
