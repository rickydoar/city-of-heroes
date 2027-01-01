import * as THREE from 'three';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { col, textures, uEmit, KEEP_ALPHA, type Col, type V3 } from './util';

function ghostMat(uTime: { value: number }) {
  return new THREE.ShaderMaterial({
    uniforms: { uTime, uEmit, uNoise: { value: textures().noise }, uC: { value: new THREE.Color() }, uA: { value: 1 }, uT: { value: 0 }, uDark: { value: 0 } },
    vertexShader: `#include <common>
#include <skinning_pars_vertex>
varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main(){
#include <beginnormal_vertex>
#include <skinbase_vertex>
#include <skinnormal_vertex>
#include <begin_vertex>
#include <skinning_vertex>
vec4 w = modelMatrix * vec4(transformed, 1.0);
vN = normalize(mat3(modelMatrix) * objectNormal); vV = cameraPosition - w.xyz; vW = w.xyz;
gl_Position = projectionMatrix * viewMatrix * w; }`,
    fragmentShader: `uniform vec3 uC; uniform float uA; uniform float uT; uniform float uTime; uniform float uDark; uniform float uEmit; uniform sampler2D uNoise;
varying vec3 vN; varying vec3 vV; varying vec3 vW;
void main(){
  float f = 1.0 - abs(dot(normalize(vN), normalize(vV)));
  float n = texture2D(uNoise, vec2((vW.x + vW.z) * 0.25, vW.y * 1.6 - uTime * 0.3)).r;
  float s = texture2D(uNoise, vec2((vW.x - vW.z) * 0.15 - uTime, vW.y * 3.0)).g;
  float er = smoothstep(uT * 1.1 - 0.35, uT * 1.1 + 0.1, n + 0.2);
  float a = (0.10 + pow(f, 2.2) * 0.9) * (0.55 + 0.9 * s) * er * uA;
  if (uDark > 0.5) { float body = (0.75 + 0.25 * f) * (0.7 + 0.5 * s) * er * uA; gl_FragColor = vec4(vec3(0.008, 0.006, 0.012) * body + uC * pow(f, 3.0) * 0.5 * er * uA, clamp(body, 0.0, 1.0)); return; }
  gl_FragColor = vec4(uC * a * uEmit, 0.0);
}`,
    transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...KEEP_ALPHA,
  });
}

export interface Ghost { root: THREE.Group; t: number; life: number; alpha: number; mat: THREE.ShaderMaterial; src: THREE.Object3D; pairs: [THREE.Object3D, THREE.Object3D][]; skinned: boolean; tick?: (g: Ghost, dt: number) => void; hold?: boolean; kill(): void }

/** Frozen-pose afterimages of any avatar hierarchy (rigid or skinned). */
export class Ghosts {
  group = new THREE.Group(); live: Ghost[] = []; private free: Ghost[] = [];
  constructor(private uTime: { value: number }, private cap = 14) {}

  private build(src: THREE.Object3D): Ghost {
    const mat = ghostMat(this.uTime);
    const root = new THREE.Group();
    let skinned = false; src.traverse((o) => { if ((o as THREE.SkinnedMesh).isSkinnedMesh) skinned = true; });
    const pairs: [THREE.Object3D, THREE.Object3D][] = [];
    const usable = (o: THREE.Object3D) => { const m = o as THREE.Mesh; return m.isMesh && !(o as THREE.InstancedMesh).isInstancedMesh && !o.userData.noGhost && !!m.geometry?.attributes.normal && !(m.material as THREE.Material)?.transparent; };
    if (skinned) {
      const c = cloneSkinned(src);
      const a: THREE.Object3D[] = [], b: THREE.Object3D[] = [];
      src.traverse((o) => a.push(o)); c.traverse((o) => b.push(o));
      a.forEach((o, i) => {
        const d = b[i]; pairs.push([o, d]); d.userData = {};
        const m = d as THREE.Mesh;
        if (m.isMesh) { if (usable(o)) { m.material = mat; m.castShadow = false; m.frustumCulled = false; m.renderOrder = 18; } else { m.layers.disableAll(); } }
        else if ((d as THREE.Light).isLight || (d as THREE.Points).isPoints || (d as THREE.Sprite).isSprite) d.layers.disableAll();
      });
      c.matrixAutoUpdate = false; root.add(c);
    } else {
      src.traverse((o) => {
        if (!usable(o)) return;
        const m = new THREE.Mesh((o as THREE.Mesh).geometry, mat); m.matrixAutoUpdate = false; m.frustumCulled = false; m.renderOrder = 18;
        root.add(m); pairs.push([o, m]);
      });
    }
    const g: Ghost = { root, t: 0, life: 0.5, alpha: 1, mat, src, pairs, skinned, kill: () => { g.t = g.life; } };
    return g;
  }

  /** Snapshot `src` in its current pose. `at` optionally relocates the ghost's origin. */
  snap(src: THREE.Object3D, o: { color?: Col; hdr?: number; life?: number; alpha?: number; at?: V3; yaw?: number; hold?: boolean; dark?: boolean; tick?: Ghost['tick'] } = {}): Ghost {
    const i = this.free.findIndex((g) => g.src === src);
    let g: Ghost;
    if (i >= 0) g = this.free.splice(i, 1)[0];
    else if (this.live.length >= this.cap) { g = this.live.shift()!; if (g.src !== src) { this.drop(g); g = this.build(src); } }
    else g = this.build(src);
    src.updateWorldMatrix(true, true);
    const origin = new THREE.Vector3().setFromMatrixPosition(src.matrixWorld);
    const inv = new THREE.Matrix4().makeTranslation(-origin.x, -origin.y, -origin.z);
    if (g.skinned) {
      for (const [a, b] of g.pairs) { b.position.copy(a.position); b.quaternion.copy(a.quaternion); b.scale.copy(a.scale); b.visible = a.visible; }
      const c = g.root.children[0]; c.matrix.multiplyMatrices(inv, src.matrixWorld); c.visible = true;
    } else {
      for (const [a, b] of g.pairs) { b.matrix.multiplyMatrices(inv, a.matrixWorld); b.visible = a.visible; }
    }
    g.root.position.copy(o.at ?? origin); g.root.rotation.set(0, o.yaw ?? 0, 0); g.root.scale.setScalar(1);
    g.t = 0; g.life = o.life ?? 0.5; g.alpha = o.alpha ?? 0.8; g.tick = o.tick; g.hold = o.hold;
    g.mat.uniforms.uC.value.copy(col(o.color ?? 0x66ccff)).multiplyScalar(o.hdr ?? 2.5);
    g.mat.uniforms.uA.value = g.alpha; g.mat.uniforms.uT.value = 0; g.mat.uniforms.uDark.value = o.dark ? 1 : 0;
    this.group.add(g.root); g.root.updateMatrixWorld(true); this.live.push(g);
    return g;
  }
  private drop(g: Ghost) { g.root.removeFromParent(); g.mat.dispose(); }
  update(dt: number) {
    if (!this.live.length) return;
    this.live = this.live.filter((g) => {
      g.t += dt; g.tick?.(g, dt);
      if (g.t >= g.life) { g.root.removeFromParent(); if (this.free.length < this.cap) this.free.push(g); else this.drop(g); return false; }
      const f = g.t / g.life;
      if (g.hold) { const rem = Math.min(1, (g.life - g.t) / 0.4); g.mat.uniforms.uA.value = g.alpha * rem; g.mat.uniforms.uT.value = 1 - rem; }
      else { g.mat.uniforms.uA.value = g.alpha * (1 - f * f); g.mat.uniforms.uT.value = f; }
      return true;
    });
  }
  clear() { for (const g of [...this.live, ...this.free]) this.drop(g); this.live = []; this.free = []; }
  dispose() { this.clear(); this.group.removeFromParent(); }
}
