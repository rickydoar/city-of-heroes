// Harness-only backdrop: trees at their real positions and inland water. In the game these belong to the nature and world modules.
import * as THREE from 'three';
import { Reflector } from 'three/addons/objects/Reflector.js';
import context from './assets/context.json';

export async function addContext(scene: THREE.Scene, id: string, O: THREE.Vector3, ground: (x: number, z: number) => number, clear: (x: number, z: number) => boolean, avoid: THREE.Vector3[]) {
  const c = (context as Record<string, { t: number[][]; w: number[][] }>)[id];
  if (!c) return;
  for (const r of c.w) {
    const pts: THREE.Vector2[] = [];
    let y = 0;
    for (let i = 0; i < r.length; i += 2) { pts.push(new THREE.Vector2(r[i], -r[i + 1])); y += ground(O.x + r[i], O.z + r[i + 1]); }
    y /= pts.length;
    const m = new Reflector(new THREE.ShapeGeometry(new THREE.Shape(pts)), { textureWidth: 1024, textureHeight: 512, color: 0x8a9490, clipBias: 0.003 });
    const mat = m.material as THREE.ShaderMaterial;
    mat.fragmentShader = mat.fragmentShader.replace('texture2DProj( tDiffuse, vUv )', 'texture2DProj( tDiffuse, vUv + vec4(sin(vUv.y / vUv.w * 900.0) * 0.0025, sin(vUv.x / vUv.w * 160.0) * 0.004, 0.0, 0.0) * vUv.w )');
    m.rotation.x = -Math.PI / 2;
    m.position.set(O.x, Math.max(y, 2.1) + 0.05, O.z); scene.add(m);
  }
  const trees = c.t.filter(([x, z]) => !clear(O.x + x, O.z + z) && !avoid.some((a) => Math.hypot(a.x - x, a.z - z) < 30));
  if (!trees.length) return;
  const tex = await new THREE.TextureLoader().loadAsync(new URL('./assets/leaves.webp', import.meta.url).href);
  tex.colorSpace = THREE.SRGBColorSpace;
  let s = 7; const rnd = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const pos: number[] = [], nor: number[] = [], uv: number[] = [], col: number[] = [], idx: number[] = [];
  const forest = id === 'sutro', cards = forest ? 28 : 110;
  for (let i = 0; i < cards; i++) {
    const e = Math.asin(-0.6 + 1.6 * rnd()), a = rnd() * 6.283, k = 0.55 + rnd() * 0.45;
    const n = new THREE.Vector3(Math.cos(a) * Math.cos(e), Math.sin(e), Math.sin(a) * Math.cos(e));
    const ctr = n.clone().multiplyScalar(k);
    const f = n.clone().add(new THREE.Vector3(rnd() - 0.5, rnd() - 0.5, rnd() - 0.5).multiplyScalar(1.6)).normalize();
    const t = new THREE.Vector3().crossVectors(f, new THREE.Vector3(0.3, 1, 0.1)).normalize(), u = new THREE.Vector3().crossVectors(f, t);
    const i0 = pos.length / 3, sz = (0.2 + rnd() * 0.12) * (forest ? 1.9 : 1);
    for (const [p, q] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const v = ctr.clone().addScaledVector(t, p * sz).addScaledVector(u, q * sz);
      pos.push(v.x, v.y, v.z); const nn = v.clone().normalize(); nn.y += 0.3; nn.normalize(); nor.push(nn.x, nn.y, nn.z);
      uv.push(p * 0.5 + 0.5, q * 0.5 + 0.5); const ao = 0.35 + 0.65 * Math.min(1, Math.max(0, (v.y + 0.8) / 1.6)) * (0.6 + k * 0.5); col.push(ao, ao, ao);
    }
    idx.push(i0, i0 + 1, i0 + 2, i0, i0 + 2, i0 + 3);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3)); g.setIndex(idx);
  const mat = new THREE.MeshStandardMaterial({ map: tex, alphaTest: 0.4, side: THREE.DoubleSide, vertexColors: true, roughness: 0.8 });
  mat.onBeforeCompile = (sh) => { sh.fragmentShader = sh.fragmentShader.replace('#include <normal_fragment_begin>', '#include <normal_fragment_begin>\nnormal = normalize(vNormal);');
    sh.fragmentShader = sh.fragmentShader.replace('#include <color_fragment>', '#include <color_fragment>\ndiffuseColor.rgb = mix(vec3(dot(diffuseColor.rgb, vec3(0.33))), diffuseColor.rgb, 0.6) * 0.8;'); };
  const crown = new THREE.InstancedMesh(g, mat, trees.length);
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.6, 1, 1, 6).translate(0, 0.5, 0), new THREE.MeshStandardMaterial({ color: 0x4a4038, roughness: 1 }), trees.length);
  const M = new THREE.Matrix4(), Q = new THREE.Quaternion(), C = new THREE.Color();
  trees.forEach(([x, z, h, r], i) => {
    h = Math.min(h, forest ? 45 : 30); r = Math.max(1.5, Math.min(r || h * 0.3, forest ? 11 : 9));
    const y = ground(O.x + x, O.z + z), ry = forest ? h * 0.36 : Math.min(h * 0.4, r * 1.3);
    Q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), rnd() * 6.28);
    crown.setMatrixAt(i, M.compose(new THREE.Vector3(O.x + x, y + h - ry, O.z + z), Q, new THREE.Vector3(r, ry, r)));
    crown.setColorAt(i, C.setHSL(0.15 + rnd() * 0.15, 0.2, 0.5 + rnd() * 0.25));
    const tr = 0.12 + h * 0.015;
    trunk.setMatrixAt(i, M.compose(new THREE.Vector3(O.x + x, y - 0.5, O.z + z), Q, new THREE.Vector3(tr, h - ry + 0.5, tr)));
  });
  for (const m of [crown, trunk]) { m.castShadow = !forest; m.receiveShadow = !forest; m.computeBoundingSphere(); scene.add(m); }
}
