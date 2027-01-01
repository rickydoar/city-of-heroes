import * as THREE from 'three';
import { clone } from 'three/addons/utils/SkeletonUtils.js';
import type { Vec3 } from '@/contracts';
import { COMMON, blend } from '../../f/syn/glsl';
import type { SynFx } from '../../f/syn/kit';

interface Ghost { root: THREE.Group; pairs: [THREE.Object3D, THREE.Object3D][]; mat: THREE.ShaderMaterial; busy: boolean; src: THREE.Object3D }
const pools = new WeakMap<SynFx, Ghost[]>();

function build(fx: SynFx, src: THREE.Object3D): Ghost {
  const mat = blend(new THREE.ShaderMaterial({
    uniforms: { ...fx.u, uA: { value: 1 }, uK: { value: 0 }, uC1: { value: new THREE.Color() }, uC2: { value: new THREE.Color() } },
    vertexShader: `#include <common>
#include <skinning_pars_vertex>
varying vec3 vN; varying vec3 vW; varying float vZ;
void main(){
#include <beginnormal_vertex>
#include <skinbase_vertex>
#include <skinnormal_vertex>
#include <begin_vertex>
#include <skinning_vertex>
vec4 w = modelMatrix*vec4(transformed,1.0); vW = w.xyz; vN = normalize(mat3(modelMatrix)*objectNormal);
vec4 mv = viewMatrix*w; vZ = -mv.z; gl_Position = projectionMatrix*mv; }`,
    fragmentShader: `${COMMON}
uniform float uA, uK; uniform vec3 uC1, uC2; varying vec3 vN; varying vec3 vW; varying float vZ;
void main(){
  vec3 N = normalize(vN), V = normalize(cameraPosition-vW);
  float f = 1.0-abs(dot(N,V));
  vec3 n = nz(vW.xy*0.9+vW.z*0.7), n2 = nz(vW.zy*2.3);
  float cut = n.r*0.7+n2.g*0.3 - uK*1.1 + 0.1; if (cut < 0.0) discard;
  float rim = smoothstep(0.12,0.0,cut)*step(0.01,uK);
  float lit = 0.4+0.6*max(dot(N,uSunDir),0.0);
  float crack = smoothstep(0.6,0.85,n2.b);
  vec3 body = vec3(0.35,0.6,0.85)*(uAmb*1.2+uSunCol*lit*0.6)*(0.6+n.g*0.6);
  float a = (0.7+0.3*f)*uA*smoothstep(1.5,5.0,vZ);
  vec3 e = (uC1*(pow(f,2.0)*2.2+crack*1.2) + uC2*rim*3.0)*uGain*uA*smoothstep(1.5,5.0,vZ);
  gl_FragColor = outc(body*a + e, a);
}`,
  }));
  const c = clone(src), a: THREE.Object3D[] = [], b: THREE.Object3D[] = [];
  src.traverse((o) => a.push(o)); c.traverse((o) => b.push(o));
  const pairs: [THREE.Object3D, THREE.Object3D][] = [];
  a.forEach((o, i) => {
    const d = b[i]; if (!d) return; pairs.push([o, d]); d.userData = {};
    const m = d as THREE.Mesh;
    if (m.isMesh) {
      const ok = !(o as THREE.InstancedMesh).isInstancedMesh && !!m.geometry?.attributes.normal && !(m.material as THREE.Material)?.transparent && !o.userData.noGhost;
      if (ok) { m.material = mat; m.castShadow = false; m.frustumCulled = false; m.renderOrder = 6; m.onBeforeRender = () => {}; } else m.layers.disableAll();
    } else if ((d as THREE.Light).isLight || (d as THREE.Points).isPoints || (d as THREE.Sprite).isSprite || (d as THREE.Line).isLine) d.layers.disableAll();
  });
  c.matrixAutoUpdate = false;
  const root = new THREE.Group(); root.add(c);
  return { root, pairs, mat, busy: false, src };
}

/** Leave a frozen statue of the avatar in its current pose. */
export function afterimage(fx: SynFx, src: THREE.Object3D, at: Vec3, life: number, c1: THREE.ColorRepresentation, c2: THREE.ColorRepresentation) {
  let pool = pools.get(fx); if (!pool) pools.set(fx, (pool = []));
  for (let i = pool.length - 1; i >= 0; i--) if (pool[i].src !== src && !pool[i].busy) pool.splice(i, 1)[0].mat.dispose();
  let g = pool.find((q) => !q.busy && q.src === src);
  if (!g) { if (pool.length >= 10) return null; g = build(fx, src); pool.push(g); }
  const G = g; G.busy = true;
  src.updateWorldMatrix(true, true);
  for (const [a, b] of G.pairs) { b.position.copy(a.position); b.quaternion.copy(a.quaternion); b.scale.copy(a.scale); b.visible = a.visible; }
  const o = new THREE.Vector3().setFromMatrixPosition(src.matrixWorld), c = G.root.children[0];
  c.matrix.makeTranslation(-o.x, -o.y, -o.z).multiply(src.matrixWorld); c.visible = true;
  G.root.position.copy(at); fx.root.add(G.root); G.root.updateMatrixWorld(true);
  const u = G.mat.uniforms; u.uC1.value.set(c1); u.uC2.value.set(c2); u.uA.value = 1; u.uK.value = 0;
  return fx.live(life, (_, __, env) => { u.uK.value = 1 - env; u.uA.value = Math.min(1, env * 2); }, { fadeIn: 0, fadeOut: 0.35, end: () => { G.root.removeFromParent(); G.busy = false; } });
}
