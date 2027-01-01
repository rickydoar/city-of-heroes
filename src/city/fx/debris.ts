import { calmKeep, calmSize, type Calm } from '@/core/calm';
import * as THREE from 'three';
import { Geo } from '../geo';
import { chunk } from '../models/props';
import { texArrays, layer } from '../assets';
import { R } from '../util';

export const enum D { Rock = 0, Slab = 1, Plank = 2, Shard = 3, Flake = 4, Scrap = 5, Brick = 6 }

function shape(d: D): THREE.BufferGeometry {
  const g = new Geo(); g.mat(0xffffff);
  switch (d) {
    case D.Rock: chunk(g, 3, 0.5, 0.38, 0.45, 1, 0.35, 0.5); break;
    case D.Slab: chunk(g, 7, 0.6, 0.14, 0.5, 1, 0.22, 0.9); break;
    case D.Brick: chunk(g, 11, 0.5, 0.2, 0.26, 1, 0.12, 0.95); break;
    case D.Plank: g.extrude([[-0.5, -0.03], [0.42, -0.04], [0.5, 0.0], [0.38, 0.04], [-0.46, 0.035]], 0.16, 0); break;
    case D.Shard: g.extrude([[-0.4, -0.3], [0.45, -0.15], [0.05, 0.55], [-0.1, 0.1]], 0.03, 0); break;
    case D.Flake: g.grid([[[-0.5, 0, -0.35], [-0.5, 0.04, 0.35]], [[0, 0.1, -0.35], [0, 0.06, 0.35]], [[0.5, 0, -0.35], [0.5, -0.03, 0.35]]], { crease: 0 }); break;
    case D.Scrap: g.grid([[[-0.5, 0, -0.4], [-0.5, 0.1, 0.4]], [[0, 0.2, -0.5], [0.05, 0.15, 0.35]], [[0.5, -0.05, -0.3], [0.4, 0, 0.5]]], { crease: 0 }); break;
  }
  const geo = g.build();
  for (const k of ['color', 'uv', 'aMat', 'aAux', 'aTex']) geo.deleteAttribute(k);
  if (d === D.Shard) geo.rotateX(Math.PI / 2);
  return geo;
}

const TEX: Partial<Record<D, string>> = { [D.Rock]: 'rubble', [D.Slab]: 'cracked', [D.Brick]: 'rubble', [D.Plank]: 'wood', [D.Scrap]: 'wornmetal' };

const STRIDE = 20; // p3 v3 axis3 ang spin size life floor rgb3 drag grav rest
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _p = new THREE.Vector3(), _s = new THREE.Vector3(), _a = new THREE.Vector3();

class Pool {
  mesh: THREE.InstancedMesh; d: Float32Array; n = 0; head = 0; dirty = false;
  constructor(parent: THREE.Object3D, public kind: D, public cap: number, shadow: boolean) {
    const glassy = kind === D.Shard, metal = kind === D.Scrap, two = kind === D.Flake || metal;
    const mat = new THREE.MeshStandardMaterial({ roughness: glassy ? 0.05 : metal ? 0.45 : 0.9, metalness: glassy ? 1 : metal ? 0.6 : 0, side: two ? THREE.DoubleSide : THREE.FrontSide });
    if (glassy) { mat.envMapIntensity = 3; mat.emissive = new THREE.Color(0.03, 0.035, 0.04); }
    const L = TEX[kind] ? layer(TEX[kind]!) : -1;
    if (L >= 0) {
      mat.onBeforeCompile = (sh) => {
        sh.uniforms.uAlb = texArrays.albedo; sh.uniforms.uDat = texArrays.data;
        sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vL; varying vec3 vLN;')
          .replace('#include <begin_vertex>', '#include <begin_vertex>\nvL = position*1.6 + float(gl_InstanceID)*0.37; vLN = normal;');
        sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vL; varying vec3 vLN; uniform mediump sampler2DArray uAlb; uniform mediump sampler2DArray uDat;')
          .replace('#include <color_fragment>', `#include <color_fragment>
          vec3 an = abs(vLN); vec3 tuv = vec3(an.x > an.y && an.x > an.z ? vL.zy : an.y > an.z ? vL.xz : vL.xy, ${L}.0);
          vec4 dd = texture(uDat, tuv);
          diffuseColor.rgb *= texture(uAlb, tuv).rgb * 1.5;`)
          .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = roughness * (0.5 + 0.5*dd.b);')
          .replace('#include <normal_fragment_maps>', 'normal = normalize(normal + vec3(dd.rg*2.0-1.0, 0.0)*0.6);');
      };
      mat.customProgramCacheKey = () => 'debris' + L;
    }
    this.mesh = new THREE.InstancedMesh(shape(kind), mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.setColorAt(0, new THREE.Color());
    this.mesh.instanceColor!.setUsage(THREE.DynamicDrawUsage);
    this.mesh.frustumCulled = false; this.mesh.count = 0; this.mesh.castShadow = shadow && (kind <= D.Plank || kind === D.Brick); this.mesh.receiveShadow = true;
    this.d = new Float32Array(cap * STRIDE);
    parent.add(this.mesh);
  }
}

export class Debris {
  pools: Pool[];
  calm: Calm | null = null;
  onLand: ((x: number, y: number, z: number, size: number) => void) | null = null;
  constructor(parent: THREE.Object3D, total: number, shadow: boolean) {
    const share = [0.3, 0.1, 0.08, 0.2, 0.1, 0.08, 0.14];
    this.pools = share.map((s, i) => new Pool(parent, i as D, Math.max(32, Math.floor(total * s)), shadow));
  }
  add(kind: D, x: number, y: number, z: number, vx: number, vy: number, vz: number, size: number, c: THREE.Color, floor: number, life = 6) {
    const thin = this.calm?.active ? this.calm.at('debris', x, z) : 1;
    if (thin < 1) { if (!calmKeep(thin)) return; size *= calmSize(thin); }
    const P = this.pools[kind], i = P.head, o = i * STRIDE, d = P.d;
    P.head = (i + 1) % P.cap; if (P.n < P.cap) P.n++;
    d[o] = x; d[o + 1] = y; d[o + 2] = z; d[o + 3] = vx; d[o + 4] = vy; d[o + 5] = vz;
    _a.set(R.sym(), R.sym(), R.sym()).normalize();
    d[o + 6] = _a.x; d[o + 7] = _a.y; d[o + 8] = _a.z; d[o + 9] = R.range(0, 6); d[o + 10] = R.sym(14) / (0.5 + size);
    d[o + 11] = size; d[o + 12] = life; d[o + 13] = floor;
    const v = R.range(0.7, 1.15);
    const ca = P.mesh.instanceColor!.array as Float32Array; ca[i * 3] = c.r * v; ca[i * 3 + 1] = c.g * v; ca[i * 3 + 2] = c.b * v;
    P.mesh.instanceColor!.needsUpdate = true;
    d[o + 17] = kind === D.Flake ? 2.2 : 0.05; d[o + 18] = kind === D.Flake ? 5 : 16; d[o + 19] = 0;
  }
  update(dt: number, t: number) {
    for (const P of this.pools) {
      if (!P.n) continue;
      const d = P.d, arr = P.mesh.instanceMatrix.array as Float32Array;
      let live = false;
      for (let i = 0; i < P.n; i++) {
        const o = i * STRIDE;
        if (d[o + 12] <= 0) { if (d[o + 12] > -1) { arr.fill(0, i * 16, i * 16 + 16); d[o + 12] = -2; P.dirty = true; } continue; }
        live = true;
        d[o + 12] -= dt;
        const size = d[o + 11];
        if (d[o + 19] === 0) {
          const dr = Math.exp(-d[o + 17] * dt);
          d[o + 3] *= dr; d[o + 4] = d[o + 4] * dr - d[o + 18] * dt; d[o + 5] *= dr;
          if (P.kind === D.Flake) { d[o + 3] += Math.sin(t * 5 + i) * 6 * dt; d[o + 5] += Math.cos(t * 4 + i * 1.7) * 6 * dt; }
          d[o] += d[o + 3] * dt; d[o + 1] += d[o + 4] * dt; d[o + 2] += d[o + 5] * dt; d[o + 9] += d[o + 10] * dt;
          const rest = d[o + 13] + size * (P.kind === D.Rock ? 0.22 : P.kind === D.Brick ? 0.15 : 0.06);
          if (d[o + 1] < rest && d[o + 4] < 0) {
            d[o + 1] = rest;
            const imp = -d[o + 4];
            if (imp > 9 && size > 0.5 && this.onLand) this.onLand(d[o], rest, d[o + 2], size);
            if (imp < 2.5 || P.kind === D.Flake) {
              d[o + 19] = 1;
              if (P.kind !== D.Rock && P.kind !== D.Brick) { d[o + 6] = 0; d[o + 7] = 1; d[o + 8] = 0; }
            } else {
              const b = P.kind === D.Shard ? 0.25 : 0.35;
              d[o + 4] = imp * b; d[o + 3] *= 0.6; d[o + 5] *= 0.6; d[o + 10] *= 0.5;
            }
          }
        } else if (d[o + 12] > 1) continue;
        const s = size * Math.min(1, Math.max(0, d[o + 12]));
        _q.setFromAxisAngle(_a.set(d[o + 6], d[o + 7], d[o + 8]), d[o + 9]);
        _m.compose(_p.set(d[o], d[o + 1], d[o + 2]), _q, _s.set(s, s, s)).toArray(arr, i * 16);
        P.dirty = true;
      }
      P.mesh.count = P.n;
      if (P.dirty) { P.mesh.instanceMatrix.needsUpdate = true; P.dirty = false; }
      if (!live) { P.n = 0; P.head = 0; P.mesh.count = 0; }
    }
  }
}
