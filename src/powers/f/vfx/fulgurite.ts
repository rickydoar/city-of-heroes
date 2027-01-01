import * as THREE from 'three';
import { loadTex } from './assets';

/** Gnarled, branching tube of lightning-fused sand on a broken rock footing. One unit tall. */
export function fulguriteGeometry(seed: number, detail = 1) {
  let s = seed * 9301 + 49297; const R = () => ((s = (s * 16807) % 2147483647) / 2147483647);
  const rr = (a: number, b: number) => a + R() * (b - a);
  const P: number[] = [], UV: number[] = [], C: number[] = [], I: number[] = [];
  const nz = (x: number, y: number, z: number) => Math.sin(x * 1.7 + Math.sin(y * 2.3 + z * 1.1)) * 0.5 + Math.sin(y * 3.7 + Math.sin(z * 2.9 + x * 2.3)) * 0.3 + Math.sin(z * 8.3 + x * 6.1 + y * 7.7) * 0.2;
  const sides = detail < 0.6 ? 7 : 11;

  const tube = (start: THREE.Vector3, dir: THREE.Vector3, len: number, rad: number, depth: number) => {
    const segs = Math.max(5, Math.round((depth ? 9 : 22) * (0.6 + detail * 0.4)));
    const p = start.clone(), d = dir.clone().normalize();
    const u = new THREE.Vector3(1, 0.1, 0.3).cross(d).normalize(), v = new THREE.Vector3();
    const base = P.length / 3, ph = R() * 10, ridges = 3 + Math.floor(R() * 3);
    const path: { p: THREE.Vector3; d: THREE.Vector3; r: number }[] = [];
    for (let j = 0; j <= segs; j++) {
      const f = j / segs;
      const r = rad * (Math.pow(1 - f, 0.75) * 0.92 + 0.08) * (j === segs ? 0.2 : 1) * (1 + 0.18 * Math.sin(f * 17 + ph)) * (depth === 0 ? 1 + Math.max(0, 0.25 - f) * 3 : 1);
      path.push({ p: p.clone(), d: d.clone(), r });
      v.crossVectors(d, u).normalize(); u.crossVectors(v, d).normalize();
      for (let i = 0; i <= sides; i++) {
        const a = (i / sides) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a);
        const n = nz(ca * 1.6 + ph, f * len * 14, sa * 1.6);
        const k = r * (1 + 0.28 * Math.sin(a * ridges + f * 5 + ph) + 0.38 * n);
        P.push(p.x + (u.x * ca + v.x * sa) * k, p.y + (u.y * ca + v.y * sa) * k, p.z + (u.z * ca + v.z * sa) * k);
        UV.push((i / sides) * 1.0 + ph, f * len * 3);
        // x: glassiness, y: occlusion, z: heat
        C.push(THREE.MathUtils.clamp(0.35 + f * 0.6 + depth * 0.3 - n * 0.4, 0, 1), 0.45 + 0.55 * THREE.MathUtils.clamp(0.6 + n, 0, 1), (1 - f * 0.6) * (depth ? 0.6 : 1));
      }
      if (j < segs) for (let i = 0; i < sides; i++) { const a = base + j * (sides + 1) + i, b = a + sides + 1; I.push(a, a + 1, b, a + 1, b + 1, b); }
      d.x += rr(-0.22, 0.22); d.z += rr(-0.22, 0.22); d.y += depth ? 0.07 : 0.12; d.normalize();
      p.addScaledVector(d, len / segs);
    }
    if (depth < 2) {
      const n = depth ? (detail < 0.6 ? 0 : 2) : 5;
      for (let b = 0; b < n; b++) {
        const at = path[Math.floor(rr(0.15, 0.75) * segs)], a = R() * 6.28;
        const nd = at.d.clone().add(new THREE.Vector3(Math.cos(a) * 1.5, rr(-0.1, 0.4), Math.sin(a) * 1.5)).normalize();
        tube(at.p, nd, len * rr(0.3, 0.5), at.r * 0.62, depth + 1);
      }
    }
  };
  tube(new THREE.Vector3(0, -0.08, 0), new THREE.Vector3(rr(-0.2, 0.2), 1, rr(-0.2, 0.2)), 1.1, 0.15, 0);
  for (let i = 0; i < 3; i++) { const a = i * 2.1 + R(); tube(new THREE.Vector3(Math.cos(a) * 0.1, -0.05, Math.sin(a) * 0.1), new THREE.Vector3(Math.cos(a), 1.1, Math.sin(a)), rr(0.35, 0.6), 0.08, 1); }

  // upturned slabs of broken ground around the root
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * 6.28 + R() * 0.5, dist = rr(0.14, 0.26), sz = rr(0.07, 0.14);
    const g = new THREE.IcosahedronGeometry(1, 1); const gp = g.attributes.position, q = new THREE.Vector3(), base = P.length / 3;
    const m = new THREE.Matrix4().compose(new THREE.Vector3(Math.cos(a) * dist, sz * 0.3, Math.sin(a) * dist), new THREE.Quaternion().setFromEuler(new THREE.Euler(rr(-1, 1), a, rr(0.4, 1.1))), new THREE.Vector3(sz * 1.3, sz * 0.55, sz));
    for (let k = 0; k < gp.count; k++) {
      q.fromBufferAttribute(gp, k); q.multiplyScalar(1 + nz(q.x * 2 + i, q.y * 2, q.z * 2) * 0.35); UV.push(q.x * 0.3 + i * 0.37, q.y * 0.3 + q.z * 0.2); q.applyMatrix4(m);
      P.push(q.x, q.y, q.z); C.push(0, 0.7, 0.5); I.push(base + k);
    }
    g.dispose();
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(UV, 2));
  g.setAttribute('aF', new THREE.Float32BufferAttribute(C, 3)); g.setIndex(I); g.computeVertexNormals();
  return g;
}

export class FulguriteKit {
  geos: THREE.BufferGeometry[];
  private diff = loadTex('fulg_diff.jpg', true); private nor = loadTex('fulg_nor.jpg'); private arm = loadTex('fulg_arm.jpg'); private glow = loadTex('fulg_glow.jpg');
  constructor(detail: number) { this.geos = [3, 11, 29, 47].map((s) => fulguriteGeometry(s, detail)); }
  /** Sandy crust with patches of dark vitrified glass and cooling fissures. */
  material(glow: THREE.Color) {
    const u = { uHeat: { value: 1 }, uGlow: { value: glow.clone() }, uGlowMap: { value: this.glow } };
    const m = new THREE.MeshStandardMaterial({ map: this.diff, normalMap: this.nor, roughnessMap: this.arm, aoMap: this.arm, roughness: 1, normalScale: new THREE.Vector2(1.8, 1.8), side: THREE.DoubleSide });
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, u);
      sh.vertexShader = 'attribute vec3 aF; varying vec3 vF;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvF = aF;');
      sh.fragmentShader = 'varying vec3 vF; uniform float uHeat; uniform vec3 uGlow; uniform sampler2D uGlowMap;\n' + sh.fragmentShader
        .replace('#include <map_fragment>', `#include <map_fragment>
          float fl = dot(diffuseColor.rgb, vec3(0.33));
          float glass = smoothstep(0.5, 0.8, vF.x + (0.16 - fl) * 4.0);
          vec3 crust = mix(vec3(fl), diffuseColor.rgb, 0.3) * vec3(0.8, 0.76, 0.7);
          diffuseColor.rgb = mix(crust, vec3(0.05, 0.055, 0.045) + fl * 0.1, glass) * vF.y;`)
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.12 + fl * 0.5, glass);')
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>
          #ifdef USE_MAP
          float fis = texture2D(uGlowMap, vMapUv * vec2(1.0, 0.5)).r;
          float gate = smoothstep(0.12, 0.2, texture2D(map, vMapUv * 0.23).g);
          float hh = uHeat * vF.z * smoothstep(0.55, 0.95, fis) * gate;
          totalEmissiveRadiance += mix(vec3(1.0, 0.3, 0.06), uGlow, smoothstep(0.6, 1.2, uHeat)) * hh * 4.0;
          #endif`);
    };
    m.customProgramCacheKey = () => 'powers-f-fulgurite';
    return { m, u };
  }
}
