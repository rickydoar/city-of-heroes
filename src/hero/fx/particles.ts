import * as THREE from 'three';

/** Flipbooks in fx.jpg (3x2 blocks of 8x8 frames; R density or heat, G shading). SPARK is drawn analytically. */
export const SMOKE = 0, FLAME = 1, WISP = 2, PUFF = 3, RING = 4, BALL = 5, SPARK = 6;
const ONCE = [false, false, false, true, true, false, false];

export interface Emit {
  x: number; y: number; z: number; vx?: number; vy?: number; vz?: number;
  life: number; size: number; size1?: number; color: THREE.Color; color1?: THREE.Color; alpha?: number; power?: number;
  sprite?: number; drag?: number; grav?: number; stretch?: number; spin?: number; turb?: number; rot?: number;
  /** 0..1 how strongly the particle is carried with the hero. */
  follow?: number;
  /** Colour by a black-body ramp instead of tinting. */
  fire?: boolean;
}

/** Additive blending that leaves destination alpha (engine material data) untouched. */
export function additive<T extends THREE.Material>(m: T): T {
  m.blending = THREE.CustomBlending;
  m.blendSrc = THREE.OneFactor; m.blendDst = THREE.OneFactor;
  m.blendSrcAlpha = THREE.ZeroFactor; m.blendDstAlpha = THREE.OneFactor;
  return m;
}

const STRIDE = 28;
/** CPU-simulated, GPU-billboarded particle pool in world space. */
export class Particles {
  readonly mesh: THREE.Mesh;
  private d: Float32Array; private n = 0;
  private aPos: THREE.InstancedBufferAttribute; private aVel: THREE.InstancedBufferAttribute; private aCol: THREE.InstancedBufferAttribute; private aMisc: THREE.InstancedBufferAttribute;
  private geo: THREE.InstancedBufferGeometry;
  readonly mat: THREE.ShaderMaterial;

  constructor(readonly max: number, add: boolean, atlas: THREE.Texture) {
    this.d = new Float32Array(max * STRIDE);
    const g = (this.geo = new THREE.InstancedBufferGeometry());
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    const mk = (n: string, s: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(max * s), s); a.setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; };
    this.aPos = mk('iPos', 4); this.aVel = mk('iVel', 4); this.aCol = mk('iCol', 4); this.aMisc = mk('iMisc', 4);
    g.instanceCount = 0;
    this.mat = new THREE.ShaderMaterial({
      uniforms: { map: { value: atlas }, uLight: { value: new THREE.Color(1, 1, 1) }, uAmb: { value: new THREE.Color(0.5, 0.5, 0.55) }, uSun: { value: new THREE.Vector3(0.3, 1, 0.2) }, uGain: { value: 1 }, uFloor: { value: -1e5 } },
      defines: add ? { ADD: 1 } : {},
      vertexShader: `attribute vec4 iPos, iVel, iCol, iMisc; uniform vec3 uSun; uniform float uFloor; varying float vH; varying vec2 vUv; varying vec4 vCol; varying vec3 vM; varying vec3 vL;
void main(){
  vec4 mv = viewMatrix * vec4(iPos.xyz, 1.0);
  vec2 c = position.xy; float s = iPos.w;
  float id = mod(iMisc.y, 8.0);
  vL = normalize((viewMatrix * vec4(uSun, 0.0)).xyz);
  vUv = c;
  if (iVel.w > 0.0) {
    vec3 vv = (viewMatrix * vec4(iVel.xyz, 0.0)).xyz; vec2 dir = vv.xy; float l = length(dir);
    dir = l > 1e-4 ? dir / l : vec2(0.0, 1.0);
    mv.xy += dir * c.y * (s + l * iVel.w) + vec2(-dir.y, dir.x) * c.x * s;
  } else {
    float cs = cos(iMisc.x), sn = sin(iMisc.x);
    vec2 e = c * s;
    if (id == 1.0) { e.x *= 0.6; e.y += s * 0.7; }
    if (id == 4.0) e.y += s * 0.7;
    mv.xy += vec2(e.x*cs - e.y*sn, e.x*sn + e.y*cs);
    vL.xy = vec2(vL.x*cs + vL.y*sn, -vL.x*sn + vL.y*cs);
    if (iMisc.y >= 16.0) { vUv.x = -vUv.x; vL.x = -vL.x; }
  }
  vH = id == 4.0 || id == 6.0 ? 1.0 : ((mv.xyz - viewMatrix[3].xyz) * mat3(viewMatrix)).y - uFloor;
  // pull toward the camera so sprites wrapped around limbs aren't sliced by the body
  mv.z += min(s * 0.6, 0.25);
  vCol = iCol; vM = iMisc.yzw;
  vCol.a *= smoothstep(0.3, 1.5, -mv.z);
  gl_Position = projectionMatrix * mv;
}`,
      fragmentShader: `uniform sampler2D map; uniform vec3 uLight, uAmb; uniform float uGain; varying float vH; varying vec2 vUv; varying vec4 vCol; varying vec3 vM; varying vec3 vL;
vec2 cell(float id, float f, vec2 q){
  vec2 b = vec2(mod(id, 3.0), 1.0 - floor(id / 3.0));
  vec2 g = vec2(mod(f, 8.0), 7.0 - floor(f / 8.0));
  return (b * 8.0 + g + q) / vec2(24.0, 16.0);
}
void main(){
  float code = floor(vM.x + 0.5);
  float id = mod(code, 8.0), fire = mod(floor(code / 8.0), 2.0);
  float age = vM.y;
  vec2 t;
  bool once = id == 3.0 || id == 4.0;
  if (id == 6.0) {
    float r2 = dot(vUv, vUv);
    t = vec2((exp(-r2 * 7.0) * 0.7 + exp(-r2 * 40.0) * 0.8) * (1.0 - smoothstep(0.6, 1.0, r2)), 1.0);
  } else {
    vec2 q = clamp(vUv * 0.5 + 0.5, 0.01, 0.99);
    float f = vM.z, f0 = floor(f), f1 = once ? min(f0 + 1.0, 63.0) : mod(f0 + 1.0, 64.0);
    vec2 dx = dFdx(vUv) * 0.5 / vec2(24.0, 16.0), dy = dFdy(vUv) * 0.5 / vec2(24.0, 16.0);
    t = mix(textureGrad(map, cell(id, f0, q), dx, dy).rg, textureGrad(map, cell(id, f1, q), dx, dy).rg, f - f0);
    if (id == 0.0 || id == 2.0) t.r *= 1.0 - smoothstep(0.45, 1.0, length(vUv));
  }
#ifdef ADD
  float a = vCol.a;
  vec3 col;
  if (id == 6.0) col = vCol.rgb * t.r;
  else if (fire > 0.5) {
    float h = t.r * (1.0 - 0.55 * age);
    col = mix(vec3(0.5, 0.04, 0.0), vec3(1.0, 0.32, 0.04), smoothstep(0.05, 0.45, h));
    col = mix(col, vec3(1.0, 0.75, 0.4), smoothstep(0.5, 1.0, h));
    col *= h * h * 1.6 + h * 0.3;
    col *= vCol.rgb;
  } else {
    float h = t.r * (1.0 - 0.4 * age);
    col = mix(vCol.rgb, vec3(max(max(vCol.r, vCol.g), vCol.b)), smoothstep(0.6, 1.0, h) * 0.5) * (id == 2.0 ? h * h * h * 1.2 : h * h * 1.8 + h * 0.2);
  }
  col *= a * uGain;
  if (max(col.r, max(col.g, col.b)) < 0.002) discard;
  gl_FragColor = vec4(col, 1.0);
#else
  float er = once ? 0.0 : 0.1 + age * 0.5;
  float a = clamp((t.r - er) / (1.0 - er), 0.0, 1.0) * vCol.a * smoothstep(0.0, 0.35, vH);
  if (a < 0.004) discard;
  vec3 N = normalize(vec3(vUv * 0.8, 0.7));
  float lit = clamp(dot(N, vL) * 0.5 + 0.5, 0.0, 1.0);
  gl_FragColor = vec4(vCol.rgb * (uAmb + uLight * lit) * (0.55 + 0.8 * t.g), a);
#endif
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
      transparent: true, depthWrite: false,
    });
    if (add) additive(this.mat);
    this.mesh = new THREE.Mesh(g, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = add ? 11 : 10;
  }

  emit(e: Emit) {
    if (this.n >= this.max) return;
    const d = this.d, o = this.n++ * STRIDE, c1 = e.color1 ?? e.color, pw = e.power ?? 1, sp = e.sprite ?? SPARK;
    const upright = sp === FLAME || sp === RING;
    d[o] = e.x; d[o + 1] = e.y; d[o + 2] = e.z; d[o + 3] = e.vx ?? 0; d[o + 4] = e.vy ?? 0; d[o + 5] = e.vz ?? 0;
    d[o + 6] = 0; d[o + 7] = e.life; d[o + 8] = e.size; d[o + 9] = e.size1 ?? e.size;
    d[o + 10] = e.color.r * pw; d[o + 11] = e.color.g * pw; d[o + 12] = e.color.b * pw;
    d[o + 13] = c1.r * pw; d[o + 14] = c1.g * pw; d[o + 15] = c1.b * pw;
    d[o + 16] = e.alpha ?? 1; d[o + 17] = sp + (e.fire ? 8 : 0) + (sp !== SPARK && Math.random() < 0.5 ? 16 : 0); d[o + 18] = e.drag ?? 0; d[o + 19] = e.grav ?? 0; d[o + 20] = e.stretch ?? 0;
    d[o + 21] = e.rot ?? (sp === RING ? 0 : sp === FLAME ? (Math.random() - 0.5) * 0.4 : Math.random() * 6.283); d[o + 22] = upright ? 0 : e.spin ?? 0; d[o + 23] = e.turb ?? 0;
    d[o + 24] = e.follow ?? 0; d[o + 25] = Math.random() * 64;
  }

  clear() { this.n = 0; this.geo.instanceCount = 0; }

  update(dt: number, carry: THREE.Vector3) {
    const d = this.d, P = this.aPos.array as Float32Array, V = this.aVel.array as Float32Array, C = this.aCol.array as Float32Array, M = this.aMisc.array as Float32Array;
    let i = 0;
    while (i < this.n) {
      const o = i * STRIDE;
      d[o + 6] += dt;
      if (d[o + 6] >= d[o + 7]) { this.n--; if (i < this.n) d.copyWithin(o, this.n * STRIDE, this.n * STRIDE + STRIDE); continue; }
      const age = d[o + 6] / d[o + 7], sp = d[o + 17] % 8, once = ONCE[sp];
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
      C[k + 3] = d[o + 16] * (once ? Math.min(1, (1 - age) * 4) : Math.min(1, age * 6) * (1 - age * age));
      M[k] = d[o + 21]; M[k + 1] = d[o + 17]; M[k + 2] = age;
      M[k + 3] = once ? Math.min(63, age * 63) : (d[o + 25] + d[o + 6] * (sp === FLAME || sp === BALL ? 30 : 20)) % 64;
      i++;
    }
    this.geo.instanceCount = this.n;
    this.mesh.visible = this.n > 0;
    if (this.n) for (const a of [this.aPos, this.aVel, this.aCol, this.aMisc]) { a.clearUpdateRanges(); a.addUpdateRange(0, this.n * a.itemSize); a.needsUpdate = true; }
  }
  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
