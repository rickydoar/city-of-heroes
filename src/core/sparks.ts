import * as THREE from 'three';
import type { SurfaceKind, Vec3 } from '@/contracts';

const SURF: Record<SurfaceKind, number> = {
  concrete: 0x8a857c, glass: 0xa8c8d8, brick: 0x8a4a38, wood: 0x7a5a3a, metal: 0x777b80, asphalt: 0x4a4a4c,
  dirt: 0x6a5440, grass: 0x4d6a30, foliage: 0x3f5f2a, water: 0xbcd4e0, flesh: 0x6a2a24,
};

/** Opaque scene depth, filled in before transparent geometry draws. */
export interface SceneDepth { tDepth: THREE.IUniform; uNearFar: THREE.IUniform }

/** Instanced camera-facing quads. Streak mode stretches along velocity; dust mode plays a lit flipbook. */
class Quads {
  mesh: THREE.Mesh;
  mat: THREE.ShaderMaterial;
  private a: Record<'iPos' | 'iVel' | 'iCol' | 'iMisc', THREE.InstancedBufferAttribute>;
  private st: Float32Array; // life, max, size, alpha, seed, r, g, b
  private i = 0;
  private live = 0;
  private static S = 8;

  constructor(private n: number, private streak: boolean, private grav: number, private drag: number, flip: THREE.Texture | null, depth?: SceneDepth) {
    const g = new THREE.InstancedBufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (k: number) => new THREE.InstancedBufferAttribute(new Float32Array(n * k), k).setUsage(THREE.DynamicDrawUsage);
    this.a = { iPos: mk(3), iVel: mk(3), iCol: mk(4), iMisc: mk(3) };
    for (const k in this.a) g.setAttribute(k, (this.a as any)[k]);
    g.instanceCount = n;
    this.st = new Float32Array(n * Quads.S);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { tN: { value: flip }, uLight: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.4, 0.4, 0.45) }, uSun: { value: new THREE.Vector3(0, 1, 0) }, ...(depth ? { tDepth: depth.tDepth, uNearFar: depth.uNearFar } : {}) },
      defines: streak ? { STREAK: 1 } : depth ? { SOFT: 1 } : {},
      transparent: true, depthWrite: false, blending: streak ? THREE.AdditiveBlending : THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec3 iPos, iVel, iMisc; attribute vec4 iCol; uniform vec3 uSun;
        varying vec2 vU; varying vec4 vC; varying vec3 vM; varying vec3 vL; varying float vZ;
        void main() {
          vU = position.xy; vC = iCol; vM = iMisc;
          vec4 mv = viewMatrix * vec4(iPos, 1.0);
          vL = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
          #ifdef STREAK
            vec3 vv = (viewMatrix * vec4(iVel, 0.0)).xyz;
            vec2 d = length(vv.xy) > 1e-3 ? normalize(vv.xy) : vec2(0, 1);
            float len = iMisc.x + length(vv.xy) * 0.022;
            mv.xy += d * position.y * len + vec2(-d.y, d.x) * position.x * iMisc.x;
          #else
            float an = iMisc.z * 6.283 + iMisc.y * (iMisc.z - 0.5) * 1.5;
            mat2 R = mat2(cos(an), sin(an), -sin(an), cos(an));
            mv.xy += R * position.xy * iMisc.x;
            vL.xy = vL.xy * R;
            #ifdef SOFT
              // Slide the quad toward the camera so the fade below straddles the puff's center.
              float z = max(-mv.z, 0.01);
              mv.xyz *= max(z - iMisc.x * 0.35, min(z, 0.5)) / z;
            #endif
          #endif
          vZ = -mv.z;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tN; uniform vec3 uLight, uAmb;
        varying vec2 vU; varying vec4 vC; varying vec3 vM; varying vec3 vL; varying float vZ;
        #ifdef SOFT
          uniform sampler2D tDepth; uniform vec2 uNearFar;
        #endif
        void main() {
          #ifdef STREAK
            float a = (1.0 - abs(vU.x)) * smoothstep(-1.0, 0.6, vU.y) * smoothstep(1.0, 0.7, vU.y);
            gl_FragColor = vec4(vC.rgb * a * vC.a, 1.0);
          #else
            // 5x5 simulated dust flipbook, blended between frames.
            float fr = vM.y * 24.0, f0 = floor(fr), f1 = min(f0 + 1.0, 24.0);
            vec2 q = clamp(vU * 0.5 + 0.5, 0.01, 0.99);
            vec4 s0 = texture2D(tN, (vec2(mod(f0, 5.0), 4.0 - floor(f0 / 5.0)) + q) / 5.0);
            vec4 s1 = texture2D(tN, (vec2(mod(f1, 5.0), 4.0 - floor(f1 / 5.0)) + q) / 5.0);
            vec4 s = mix(s0, s1, fr - f0);
            vec3 N = normalize(vec3(vU * 0.8, 0.7));
            float lit = clamp(dot(N, vL) * 0.5 + 0.5, 0.0, 1.0);
            float shade = 0.45 + s.r * 1.4;
            float a = s.a * vC.a;
            #ifdef SOFT
              float d = texelFetch(tDepth, ivec2(gl_FragCoord.xy), 0).r;
              float sceneZ = (uNearFar.x * uNearFar.y) / (uNearFar.y - d * (uNearFar.y - uNearFar.x));
              a *= smoothstep(0.0, vM.x * 0.9, sceneZ - vZ) * smoothstep(0.4, 1.5, vZ);
            #endif
            gl_FragColor = vec4(vC.rgb * (uAmb + uLight * lit) * shade, a);
          #endif
        }`,
    });
    this.mesh = new THREE.Mesh(g, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
  }
  emit(p: Vec3, vx: number, vy: number, vz: number, c: THREE.Color, size: number, life: number, alpha = 1) {
    const i = this.i; this.i = (i + 1) % this.n;
    this.a.iPos.setXYZ(i, p.x, p.y, p.z);
    this.a.iVel.setXYZ(i, vx, vy, vz);
    this.st.set([life, life, size, alpha, Math.random(), c.r, c.g, c.b], i * Quads.S);
    this.live = Math.max(this.live, life);
  }
  update(dt: number) {
    this.mesh.visible = this.live > 0;
    if (this.live <= 0) return;
    this.live -= dt;
    const dr = Math.exp(-this.drag * dt), P = this.a.iPos.array as Float32Array, V = this.a.iVel.array as Float32Array, s = this.st;
    for (let i = 0; i < this.n; i++) {
      const o = i * Quads.S, k = i * 3;
      if (s[o] <= 0) { this.a.iMisc.setX(i, 0); this.a.iCol.setW(i, 0); continue; }
      s[o] -= dt;
      const u = 1 - Math.max(0, s[o]) / s[o + 1];
      V[k + 1] -= this.grav * dt;
      for (let j = 0; j < 3; j++) { V[k + j] *= dr; P[k + j] += V[k + j] * dt; }
      if (this.streak) {
        const cool = 1 - u;
        this.a.iCol.setXYZW(i, s[o + 5], s[o + 6] * (0.4 + 0.6 * cool), s[o + 7] * cool * cool, cool);
        this.a.iMisc.setXYZ(i, s[o] > 0 ? s[o + 2] : 0, u, s[o + 4]);
      } else {
        this.a.iCol.setXYZW(i, s[o + 5], s[o + 6], s[o + 7], s[o + 3] * Math.min(1, u * 10) * Math.min(1, (1 - u) * 2.5));
        this.a.iMisc.setXYZ(i, s[o + 2] * (1.3 + 1.5 * Math.sqrt(u)), u, s[o + 4]);
      }
    }
    for (const k in this.a) (this.a as any)[k].needsUpdate = true;
  }
}

function chunkGeometry() {
  const g = new THREE.IcosahedronGeometry(1, 1);
  const p = g.attributes.position, v = new THREE.Vector3();
  for (let i = 0; i < p.count; i++) {
    v.fromBufferAttribute(p, i);
    const h = Math.sin(v.x * 12.9 + v.y * 78.2 + v.z * 37.7) * 43758.5;
    v.multiplyScalar(0.65 + (h - Math.floor(h)) * 0.5);
    p.setXYZ(i, v.x, Math.max(-0.5, v.y * 0.8), v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Lightweight engine VFX: impact sparks, dust, and fallback debris. */
export class Sparks {
  private glow: Quads; private dust: Quads;
  private chunks: THREE.InstancedMesh;
  private cp: { p: THREE.Vector3; v: THREE.Vector3; r: THREE.Euler; s: number; life: number; floor: number }[] = [];
  private ci = 0;
  private m = new THREE.Matrix4(); private q = new THREE.Quaternion(); private sc = new THREE.Vector3(); private lift = new THREE.Vector3(); private c = new THREE.Color();
  floor: (x: number, z: number, y: number) => number = () => 0;

  constructor(scene: THREE.Scene, budget = 1, depth?: SceneDepth) {
    const tl = new THREE.TextureLoader(), tex = import.meta.env.BASE_URL + 'engine/tex/';
    const flip = tl.load(tex + 'dust.webp');
    flip.generateMipmaps = false; flip.minFilter = THREE.LinearFilter;
    this.glow = new Quads(Math.floor(500 * budget), true, 9.8, 1.5, null);
    this.dust = new Quads(Math.floor(220 * budget), false, -0.3, 2.5, flip, depth);
    const n = Math.floor(160 * budget);
    const url = tex + 'rubble_';
    const map = tl.load(url + 'c.jpg'), normalMap = tl.load(url + 'n.jpg');
    map.colorSpace = THREE.SRGBColorSpace;
    this.chunks = new THREE.InstancedMesh(chunkGeometry(), new THREE.MeshStandardMaterial({ roughness: 0.9, map, normalMap, color: new THREE.Color(2.6, 2.8, 3.2) }), n);
    this.chunks.frustumCulled = false;
    this.chunks.castShadow = true;
    for (let i = 0; i < n; i++) {
      this.cp.push({ p: new THREE.Vector3(), v: new THREE.Vector3(), r: new THREE.Euler(), s: 0, life: 0, floor: 0 });
      this.chunks.setMatrixAt(i, this.m.makeScale(0, 0, 0));
      this.chunks.setColorAt(i, this.c.set(1, 1, 1));
    }
    scene.add(this.glow.mesh, this.dust.mesh, this.chunks);
  }

  setLighting(sunDir: Vec3, sun: THREE.Color, amb: THREE.Color) {
    const u = this.dust.mat.uniforms;
    u.uSun.value.copy(sunDir);
    u.uLight.value.copy(sun).multiplyScalar(0.22);
    u.uAmb.value.copy(amb).multiplyScalar(0.9);
  }

  /** `dust` scales the cloud kicked off the body; below 1 it becomes a brief wisp, and 0 skips it. */
  hit(p: Vec3, dir: Vec3, color: THREE.ColorRepresentation, power = 1, sparks = true, dust = 1) {
    const R = () => Math.random() - 0.5;
    if (sparks) {
      this.c.set(color).multiplyScalar(5);
      const n = Math.floor(8 + 16 * power);
      for (let i = 0; i < n; i++) {
        const s = (3 + Math.random() * 10) * (0.7 + power * 0.4);
        this.glow.emit(p, (dir.x * 0.6 + R() * 2) * s, (dir.y + R() * 1.6 + 0.3) * s, (dir.z * 0.6 + R() * 2) * s, this.c, 0.008 + Math.random() * 0.01, 0.15 + Math.random() * 0.35);
      }
    }
    if (dust <= 0) return;
    // Impact dust kicked off the body.
    this.c.set(0x8c847a);
    const m = Math.ceil((1 + 2 * power) * Math.min(1, 0.4 + dust * 0.6));
    const life = 0.3 + 0.7 * Math.min(1, dust * dust);
    for (let i = 0; i < m; i++) {
      const s = 1.5 + Math.random() * 3 * power;
      this.dust.emit(p, (dir.x + R() * 1.5) * s, (R() + 0.2) * s, (dir.z + R() * 1.5) * s, this.c,
        (0.18 + Math.random() * 0.2) * power * dust, (0.5 + Math.random() * 0.5) * life, 0.4);
    }
  }
  /** `weight` below 1 gives a thinner, shorter-lived puff that stays near the ground. */
  puff(p: Vec3, count: number, speed: number, color: THREE.ColorRepresentation = 0x8c847a, size = 0.6, weight = 1) {
    this.c.set(color);
    count = Math.ceil(count * 0.6);
    // Keep most of each puff above the ground it rises from.
    this.lift.set(p.x, p.y + size * 0.6, p.z);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, s = speed * (0.4 + Math.random() * 0.6);
      this.dust.emit(this.lift, Math.cos(a) * s, (Math.random() * s * 0.35 + 0.3) * weight, Math.sin(a) * s, this.c, size * (0.6 + Math.random() * 0.8), (1.0 + Math.random() * 1.0) * (0.4 + 0.6 * weight), 0.5 * weight);
    }
  }
  debris = (p: Vec3, kind: SurfaceKind, amount: number, speed: number, dir?: Vec3) => {
    const col = SURF[kind] ?? 0x888888;
    const n = Math.min(40, Math.ceil(amount));
    this.puff(p, Math.min(14, Math.ceil(n / 2)), speed * 0.5, new THREE.Color(col).lerp(new THREE.Color(0x9a9288), 0.6), 0.5 + Math.min(2, n * 0.05));
    if (kind === 'water') return;
    if (kind === 'metal') this.hit(p, dir ?? new THREE.Vector3(0, 1, 0), 0xffa040, 1);
    const floor = this.floor(p.x, p.z, p.y + 0.5);
    for (let i = 0; i < n; i++) {
      const k = this.ci; this.ci = (k + 1) % this.cp.length;
      const c = this.cp[k];
      c.p.copy(p);
      c.v.set(Math.random() - 0.5, Math.random() * 0.9 + 0.2, Math.random() - 0.5).multiplyScalar(speed * 1.4);
      if (dir) c.v.addScaledVector(dir, speed * 0.6);
      c.s = 0.03 + Math.random() * 0.09 * Math.min(3, 0.6 + speed * 0.1);
      c.life = 2.5 + Math.random() * 1.5;
      c.floor = floor;
      this.chunks.setColorAt(k, this.c.set(col).multiplyScalar(0.7 + Math.random() * 0.5));
    }
    if (this.chunks.instanceColor) this.chunks.instanceColor.needsUpdate = true;
  };
  update(dt: number) {
    this.glow.update(dt); this.dust.update(dt);
    let any = false;
    for (let i = 0; i < this.cp.length; i++) {
      const c = this.cp[i];
      if (c.life <= 0) continue;
      any = true;
      c.life -= dt;
      c.v.y -= 18 * dt;
      c.p.addScaledVector(c.v, dt);
      if (c.p.y < c.floor + c.s * 0.5) { c.p.y = c.floor + c.s * 0.5; c.v.y *= -0.3; c.v.x *= 0.6; c.v.z *= 0.6; }
      c.r.x += c.v.x * dt; c.r.z += c.v.z * dt;
      const s = c.life <= 0 ? 0 : c.s * Math.min(1, c.life * 2);
      this.chunks.setMatrixAt(i, this.m.compose(c.p, this.q.setFromEuler(c.r), this.sc.set(s, s * 0.7, s)));
    }
    if (any) this.chunks.instanceMatrix.needsUpdate = true;
    this.chunks.visible = any;
  }
}
