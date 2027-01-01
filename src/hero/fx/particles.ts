import * as THREE from 'three';

/** Procedural 2x2 sprite atlas: 0 billow smoke, 1 flame lick, 2 soft spark, 3 wisp. R density, G shading. */
function makeAtlas() {
  const N = 128, W = N * 2, d = new Uint8Array(W * W * 4);
  let seed = 1337; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  const P = 64, lat = Float32Array.from({ length: P * P }, rnd);
  const vn = (x: number, y: number) => {
    const i = Math.floor(x), j = Math.floor(y); let u = x - i, v = y - j; u = u * u * (3 - 2 * u); v = v * v * (3 - 2 * v);
    const g = (a: number, b: number) => lat[((b & 63) * P) + (a & 63)];
    return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v;
  };
  const fbm = (x: number, y: number) => { let s = 0, a = 0.5; for (let o = 0; o < 5; o++) { s += a * vn(x, y); x = x * 2.03 + 17; y = y * 2.03 + 5; a *= 0.5; } return s; };
  const dens = new Float32Array(N * N);
  for (let c = 0; c < 4; c++) {
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const u = (x / (N - 1)) * 2 - 1, v = (y / (N - 1)) * 2 - 1, r = Math.hypot(u, v);
      let a = 0;
      if (c === 0) {
        const wx = fbm(u * 2 + 3, v * 2 + 9) - 0.5, wy = fbm(u * 2 + 11, v * 2 + 1) - 0.5;
        const n = fbm(u * 3 + wx * 2.5 + 20, v * 3 + wy * 2.5);
        a = Math.max(0, (1 - r * 1.15) * 1.6 + (n - 0.5) * 2.2 - 0.35);
      } else if (c === 1) {
        const t = (v + 1) / 2; // 0 bottom .. 1 top
        const wx = (fbm(u * 2.5, v * 2 + 30) - 0.5) * 0.9 * t;
        const width = 0.8 * Math.sqrt(Math.max(0, Math.sin(Math.min(1, t * 0.95 + 0.05) * Math.PI))) * (1 - t * 0.6);
        const n = fbm((u + wx) * 3.5 + 40, v * 1.8 + 7);
        const n2 = 1 - Math.abs(fbm((u + wx) * 6 + 3, v * 3 + 21) - 0.5) * 4;
        a = Math.max(0, (1 - Math.abs(u + wx) / Math.max(width, 0.02)) * 1.3 + (n - 0.5) * (2 + 3 * t) + n2 * 0.25 - 0.3) * Math.min(1, t * 4);
      } else if (c === 2) {
        a = Math.exp(-r * r * 9) * 0.8 + Math.exp(-r * r * 60) * 0.6;
      } else {
        const wx = fbm(u * 1.5 + 50, v * 1.5) - 0.5;
        const n = fbm(u * 2 + wx * 4 + 5, v * 5 + wx * 3 + 60);
        const ridge = 1 - Math.abs(n - 0.5) * 5;
        a = Math.max(0, ridge) * Math.max(0, 1 - r) * 1.3;
      }
      dens[y * N + x] = Math.min(1, a) * Math.min(1, Math.max(0, (1 - r) * 5));
    }
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      // self shadowing toward the top of the sprite
      let sh = 0; for (let k = 1; k < 10; k++) { const yy = Math.min(N - 1, y + k * 3), xx = Math.max(0, x - k); sh += dens[yy * N + xx]; }
      const o = (((c >> 1) * N + y) * W + (c & 1) * N + x) * 4;
      d[o] = dens[y * N + x] * 255; d[o + 1] = Math.max(0, 1 - sh / 7) * 255; d[o + 2] = 0; d[o + 3] = 255;
    }
  }
  const t = new THREE.DataTexture(d, W, W); t.generateMipmaps = true; t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true;
  return t;
}

export const SMOKE = 0, FLAME = 1, SPARK = 2, WISP = 3;
export interface Emit {
  x: number; y: number; z: number; vx?: number; vy?: number; vz?: number;
  life: number; size: number; size1?: number; color: THREE.Color; color1?: THREE.Color; alpha?: number; power?: number;
  sprite?: number; drag?: number; grav?: number; stretch?: number; spin?: number; turb?: number; rot?: number;
  /** 0..1 how strongly the particle is carried with the hero. */
  follow?: number;
}

const STRIDE = 28;
/** CPU-simulated, GPU-billboarded particle pool in world space. */
export class Particles {
  readonly mesh: THREE.Mesh;
  private d: Float32Array; private n = 0;
  private aPos: THREE.InstancedBufferAttribute; private aVel: THREE.InstancedBufferAttribute; private aCol: THREE.InstancedBufferAttribute; private aMisc: THREE.InstancedBufferAttribute;
  private geo: THREE.InstancedBufferGeometry;
  readonly mat: THREE.ShaderMaterial;

  constructor(readonly max: number, additive: boolean, atlas: THREE.Texture) {
    this.d = new Float32Array(max * STRIDE);
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n: string, s: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * s), s); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; };
    this.aPos = mk('iPos', 4); this.aVel = mk('iVel', 4); this.aCol = mk('iCol', 4); this.aMisc = mk('iMisc', 3);
    g.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: atlas }, uLight: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.5, 0.5, 0.55) }, uFade: { value: 1 } },
      defines: additive ? { ADD: 1 } : {},
      vertexShader: `attribute vec4 iPos, iVel, iCol; attribute vec3 iMisc; varying vec2 vUv; varying vec4 vCol; varying vec2 vM; varying float vUp;
void main(){
  vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
  vec2 c = position.xy; float s = iPos.w;
  if (iVel.w > 0.0) {
    vec3 vv = (viewMatrix * vec4(iVel.xyz, 0.0)).xyz; vec2 dir = vv.xy; float l = length(dir);
    dir = l > 1e-4 ? dir / l : vec2(0.0, 1.0);
    mv.xy += dir * c.y * (s + l * iVel.w) + vec2(-dir.y, dir.x) * c.x * s;
  } else { float cs = cos(iMisc.x), sn = sin(iMisc.x); mv.xy += vec2(c.x*cs - c.y*sn, c.x*sn + c.y*cs) * s; }
  vUp = c.y;
  float id = iMisc.y; vUv = (c * 0.5 + 0.5) * 0.5 + vec2(mod(id, 2.0), floor(id / 2.0)) * 0.5;
  vCol = iCol; vM = vec2(iMisc.z, id);
  vCol.a *= smoothstep(0.3, 1.5, -mv.z);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: `uniform sampler2D map; uniform vec3 uLight, uAmb; uniform float uFade; varying vec2 vUv; varying vec4 vCol; varying vec2 vM; varying float vUp;
void main(){
  vec2 t = texture2D(map, vUv).rg;
  float age = vM.x;
  // erode over life so puffs dissipate instead of just fading
  float er = vM.y == 2.0 ? 0.0 : age * 0.75;
  float a = clamp((t.r - er) / (1.0 - er * 0.8), 0.0, 1.0) * vCol.a * uFade;
  if (a < 0.003) discard;
#ifdef ADD
  vec3 col = vCol.rgb * (0.35 + 1.3 * t.r * t.r);
  gl_FragColor = vec4(col * a, a);
#else
  vec3 col = vCol.rgb * (uAmb + uLight * (t.g * 0.8 + 0.2 * (vUp * 0.5 + 0.5)));
  gl_FragColor = vec4(col, a);
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
      transparent: true, depthWrite: false,
      blending: additive ? THREE.CustomBlending : THREE.NormalBlending,
    });
    if (additive) { this.mat.blendSrc = THREE.OneFactor; this.mat.blendDst = THREE.OneFactor; }
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = additive ? 11 : 10;
  }

  emit(e: Emit) {
    if (this.n >= this.max) return;
    const d = this.d, o = this.n++ * STRIDE, c1 = e.color1 ?? e.color, pw = e.power ?? 1;
    d[o] = e.x; d[o + 1] = e.y; d[o + 2] = e.z; d[o + 3] = e.vx ?? 0; d[o + 4] = e.vy ?? 0; d[o + 5] = e.vz ?? 0;
    d[o + 6] = 0; d[o + 7] = e.life; d[o + 8] = e.size; d[o + 9] = e.size1 ?? e.size;
    d[o + 10] = e.color.r * pw; d[o + 11] = e.color.g * pw; d[o + 12] = e.color.b * pw;
    d[o + 13] = c1.r * pw; d[o + 14] = c1.g * pw; d[o + 15] = c1.b * pw;
    d[o + 16] = e.alpha ?? 1; d[o + 17] = e.sprite ?? SPARK; d[o + 18] = e.drag ?? 0; d[o + 19] = e.grav ?? 0; d[o + 20] = e.stretch ?? 0;
    d[o + 21] = e.rot ?? (e.sprite === FLAME ? (Math.random() - 0.5) * 0.6 : Math.random() * 6.283); d[o + 22] = e.spin ?? 0; d[o + 23] = e.turb ?? 0;
    d[o + 24] = e.follow ?? 0; d[o + 25] = Math.random() * 100;
  }

  clear() { this.n = 0; this.geo.instanceCount = 0; }

  update(dt: number, carry: THREE.Vector3) {
    const d = this.d, P = this.aPos.array as Float32Array, V = this.aVel.array as Float32Array, C = this.aCol.array as Float32Array, M = this.aMisc.array as Float32Array;
    let i = 0;
    while (i < this.n) {
      const o = i * STRIDE;
      d[o + 6] += dt;
      if (d[o + 6] >= d[o + 7]) { this.n--; if (i < this.n) d.copyWithin(o, this.n * STRIDE, this.n * STRIDE + STRIDE); continue; }
      const age = d[o + 6] / d[o + 7];
      const dr = Math.exp(-d[o + 18] * dt);
      d[o + 3] *= dr; d[o + 4] = d[o + 4] * dr - d[o + 19] * dt; d[o + 5] *= dr;
      const tb = d[o + 23];
      if (tb) { const s = d[o + 25] + d[o + 6] * 3; d[o + 3] += Math.sin(s * 1.7 + d[o + 1] * 3) * tb * dt; d[o + 4] += Math.sin(s * 1.3 + d[o] * 3) * tb * 0.5 * dt; d[o + 5] += Math.cos(s * 1.9 + d[o + 1] * 2) * tb * dt; }
      const f = d[o + 24];
      d[o] += d[o + 3] * dt + carry.x * f; d[o + 1] += d[o + 4] * dt + carry.y * f; d[o + 2] += d[o + 5] * dt + carry.z * f;
      d[o + 21] += d[o + 22] * dt;
      const k = i * 4, e = 1 - (1 - age) * (1 - age);
      P[k] = d[o]; P[k + 1] = d[o + 1]; P[k + 2] = d[o + 2]; P[k + 3] = d[o + 8] + (d[o + 9] - d[o + 8]) * e;
      V[k] = d[o + 3]; V[k + 1] = d[o + 4]; V[k + 2] = d[o + 5]; V[k + 3] = d[o + 20];
      C[k] = d[o + 10] + (d[o + 13] - d[o + 10]) * age; C[k + 1] = d[o + 11] + (d[o + 14] - d[o + 11]) * age; C[k + 2] = d[o + 12] + (d[o + 15] - d[o + 12]) * age;
      C[k + 3] = d[o + 16] * Math.min(1, age * 8) * (1 - age * age);
      M[i * 3] = d[o + 21]; M[i * 3 + 1] = d[o + 17]; M[i * 3 + 2] = age;
      i++;
    }
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) for (const a of [this.aPos, this.aVel, this.aCol, this.aMisc]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

let atlas: THREE.Texture | null = null;
export const spriteAtlas = () => (atlas ??= makeAtlas());
