import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';

/**
 * SunLight with a tighter first cascade. The stock split puts the first cascade
 * boundary near a quarter of the range, which is too coarse for a third-person hero.
 */
export function createSun(mapSize: number, far: number) {
  const sun = new SunLight(0xffffff, 3);
  sun.castShadow = true;
  const sh = sun.shadow as any;
  sh.mapSize.set(mapSize, mapSize);
  sh.camera.far = far;
  sh.camera.near = 1;
  sh.bias = -0.00015;
  sh.normalBias = 0.05;
  sh.radius = 2;

  const orig = sh.updateMatrices.bind(sh);
  const orient = new THREE.Matrix4(), toLight = new THREE.Matrix4();
  const dir = new THREE.Vector3(), up = new THREE.Vector3(), zero = new THREE.Vector3(), c = new THREE.Vector3();
  const near = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const farC = [0, 1, 2, 3].map(() => new THREE.Vector3());
  const pts = Array.from({ length: 8 }, () => new THREE.Vector3());

  sh.updateMatrices = (light: THREE.Light, view?: THREE.PerspectiveCamera) => {
    if (!view) return;
    if (!view.isPerspectiveCamera) return orig(light, view);
    const inset = (Math.ceil(sh.radius) + 1) / sh.mapSize.x;
    for (let i = 0; i < 2; i++) sh._viewports[i].set(i + inset, inset, 1 - 2 * inset, 1 - 2 * inset);
    const res = sh.mapSize.x * (1 - 2 * inset);
    const n = view.near, f = Math.min(sh.camera.far, view.far);
    const splits = [n, Math.min(f * 0.3, Math.max(28, f * 0.09)), f];
    dir.setFromMatrixPosition(light.matrixWorld).negate().normalize();
    up.set(0, 1, 0);
    if (Math.abs(dir.y) > 0.99) up.set(0, 0, 1);
    orient.lookAt(zero, dir, up);
    toLight.copy(orient).transpose().multiply(view.matrixWorld);
    let maxZ = -Infinity;
    for (let i = 0; i < 4; i++) {
      near[i].set(i & 1 ? 1 : -1, i & 2 ? 1 : -1, -1).applyMatrix4(view.projectionMatrixInverse);
      farC[i].copy(near[i]).multiplyScalar(f / n).applyMatrix4(toLight);
      near[i].applyMatrix4(toLight);
      maxZ = Math.max(maxZ, near[i].z, farC[i].z);
    }
    // Push back toward the sun so 330 m towers still cast at a 5 degree sun.
    maxZ += Math.min(3800, 330 / Math.max(0.087, -dir.y));
    for (let i = 0; i < 2; i++) {
      const a = i === 0 ? splits[0] : sh._cascadeData[i - 1].z;
      const b = splits[i + 1];
      sh._cascadeData[i].set(i === 0 ? -1e10 : a, b, b - 0.12 * (b - splits[i]), 0);
      const ta = (a - n) / (f - n), tb = (b - n) / (f - n);
      c.set(0, 0, 0);
      let minZ = Infinity;
      for (let j = 0; j < 4; j++) {
        pts[j].lerpVectors(near[j], farC[j], ta);
        pts[j + 4].lerpVectors(near[j], farC[j], tb);
      }
      for (const p of pts) { c.add(p); minZ = Math.min(minZ, p.z); }
      c.multiplyScalar(1 / 8);
      let r = 0;
      for (const p of pts) r = Math.max(r, p.distanceTo(c));
      r /= 1 - 1 / res;
      const texel = (2 * r) / res;
      c.x = Math.round(c.x / texel) * texel;
      c.y = Math.round(c.y / texel) * texel;
      c.z = maxZ + 1;
      c.applyMatrix4(orient);
      const cam: THREE.OrthographicCamera = sh._cameras[i];
      cam.position.copy(c);
      cam.quaternion.setFromRotationMatrix(orient);
      cam.left = cam.bottom = -r;
      cam.right = cam.top = r;
      cam.near = 1;
      cam.far = maxZ - minZ + 2;
      cam.updateProjectionMatrix();
      cam.updateMatrixWorld();
      sh._updateMatrix(cam, sh._matrices[i], sh._frustums[i], sh._viewports[i]);
    }
  };
  return sun;
}
