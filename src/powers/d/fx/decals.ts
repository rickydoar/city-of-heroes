import * as THREE from 'three';
import type { Shared } from './particles';
import { col, textures, uEmit, KEEP_ALPHA, v3, clamp, easeOut, type Col, type V3 } from './util';

export const DECAL = { cracks: 0, scorch: 1, fissure: 2, sand: 3 } as const;
export interface DecalOpts { kind?: keyof typeof DECAL; size?: number; len?: number; yaw?: number; life?: number; glow?: Col; hdr?: number; glowLife?: number; color?: Col; alpha?: number; grow?: number; spin?: number; normal?: V3; delay?: number }
export interface Decal { m: THREE.Matrix4; t: number; life: number; o: DecalOpts; c: THREE.Color; g: THREE.Color; kind: number; scale: number }
const Y = v3(0, 1, 0);

/** Ground decals: scanned dirt/rubble/sand revealed through fracture masks, lit by sun and sky. */
export class Decals {
  mesh: THREE.InstancedMesh; list: Decal[] = [];
  private a: THREE.InstancedBufferAttribute; private b: THREE.InstancedBufferAttribute; private c: THREE.InstancedBufferAttribute;
  constructor(shared: Shared, private cap = 128) {
    const T = textures();
    const g = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
    const mk = (n: string) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage); g.setAttribute(n, a); return a; };
    this.a = mk('iA'); this.b = mk('iB'); this.c = mk('iC');
    const mat = new THREE.ShaderMaterial({
      uniforms: { ...shared, uEmit, uTex: { value: T.decals }, tDirt: { value: T.dirt.map }, tDirtN: { value: T.dirt.normalMap }, tSand: { value: T.sand.map }, tRub: { value: T.rubble.map }, tLava: { value: T.lava } },
      vertexShader: `attribute vec4 iA; attribute vec4 iB; attribute vec4 iC;
        varying vec2 vUv; varying vec4 vA; varying vec4 vB; varying vec4 vC; varying vec3 vW; varying vec3 vN;
        void main(){ vUv = uv; vA = iA; vB = iB; vC = iC; vec4 w = modelMatrix * instanceMatrix * vec4(position, 1.0); vW = w.xyz; vN = normalize(mat3(instanceMatrix) * vec3(0.0, 1.0, 0.0)); vec3 toC = cameraPosition - w.xyz; float L = length(toC); vec3 n = toC / max(L, 1e-3); float pull = min(min(0.2 / max(abs(dot(n, vN)), 0.1), 1.5), L * 0.5); gl_Position = projectionMatrix * viewMatrix * vec4(w.xyz + n * pull, 1.0); }`,
      fragmentShader: `uniform sampler2D uTex; uniform sampler2D tDirt; uniform sampler2D tDirtN; uniform sampler2D tSand; uniform sampler2D tRub; uniform sampler2D tLava;
        uniform float uEmit; uniform vec3 uSun; uniform vec3 uSunCol; uniform vec3 uAmb;
        varying vec2 vUv; varying vec4 vA; varying vec4 vB; varying vec4 vC; varying vec3 vW; varying vec3 vN;
        void main(){
          float k = floor(vC.x + 0.5); vec2 uv = vec2(vUv.x, 1.0 - vUv.y);
          vec2 tuv2 = vec2(0.0); float inner = 0.0;
          vec2 tuv = (abs(vN.y) > 0.7 ? vW.xz : vW.xy + vW.zy) * 0.4;
          if (k > 2.5) { vec2 p = uv - 0.5; float r = length(p) * 2.0; float an = vC.z * 0.5; float cs = cos(an), sn = sin(an); mat2 R1 = mat2(cs, sn, -sn, cs); an = vC.z * 1.6 + r * 3.0; cs = cos(an); sn = sin(an); mat2 R2 = mat2(cs, sn, -sn, cs); uv = R1 * p + 0.5; tuv = (R1 * p) * vC.w * 0.8; tuv2 = (R2 * p) * vC.w * 0.8; inner = smoothstep(0.75, 0.3, r); }
          uv = clamp(uv, 0.004, 0.996);
          vec3 t = texture2D(uTex, (vec2(mod(k, 2.0), floor(k / 2.0)) + uv) * 0.5).rgb;
          float reveal = (k > 1.5 && k < 2.5) ? 1.0 - smoothstep(vC.y - 0.15, vC.y, vUv.y) : 1.0 - smoothstep(vC.y * 0.75 - 0.12, vC.y * 0.75, length(vUv - 0.5));
          vec3 alb; float a = t.r;
          vec3 nm = texture2D(tDirtN, tuv).xyz * 2.0 - 1.0;
          if (k < 0.5 || (k > 1.5 && k < 2.5)) {
            vec3 d = texture2D(tDirt, tuv).rgb; vec3 rb = texture2D(tRub, tuv * 0.7).rgb;
            alb = mix(d, rb * 0.7, smoothstep(0.35, 0.65, t.b)); alb = mix(vec3(dot(alb, vec3(0.33))), alb, 0.3) * 0.4; if (k > 1.5) a *= smoothstep(0.35, 0.8, t.r + t.g);
            a = smoothstep(0.2, 0.75, t.r + (dot(rb, vec3(0.33)) - 0.13) * 3.0 * (1.0 - abs(t.r * 2.0 - 1.0)));
            alb *= 1.0 - 0.8 * smoothstep(0.2, 1.0, t.g);
          } else if (k < 1.5) { alb = vec3(0.02) + texture2D(tDirt, tuv).rgb * 0.08; a *= 0.9; }
          else { alb = mix(texture2D(tSand, tuv).rgb, texture2D(tSand, tuv2).rgb, inner); alb = mix(vec3(dot(alb, vec3(0.33))), alb, 0.5) * 0.6 * (0.55 + 0.6 * t.b) * (1.0 - t.g * 1.1); }
          vec3 N = normalize(vN + vec3(nm.x, 0.0, nm.y) * 0.8);
          vec3 lit = alb * vA.rgb * (uAmb + uSunCol * max(dot(N, uSun), 0.0) * 1.6);
          a *= vA.a * reveal;
          vec3 glow = vec3(0.0);
          if (vB.a > 0.001) { float lv = texture2D(tLava, tuv * 0.8).r; glow = vB.rgb * smoothstep(0.3, 1.0, t.g) * (0.3 + lv * 2.5) * vB.a * reveal; }
          gl_FragColor = vec4(lit, a);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
          gl_FragColor = vec4(gl_FragColor.rgb * a + glow * uEmit, a);
        }`,
      transparent: true, depthWrite: false, blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor, ...KEEP_ALPHA,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
    });
    this.mesh = new THREE.InstancedMesh(g, mat, cap); this.mesh.frustumCulled = false; this.mesh.renderOrder = 5; this.mesh.count = 0;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
  }
  add(p: V3, o: DecalOpts = {}) {
    if (this.list.length >= this.cap) this.list.shift();
    const kind = DECAL[o.kind ?? 'cracks'];
    const q = new THREE.Quaternion();
    if (o.normal) q.setFromUnitVectors(Y, o.normal);
    q.multiply(new THREE.Quaternion().setFromAxisAngle(Y, o.yaw ?? (kind === 2 ? 0 : Math.random() * 6.283)));
    const size = o.size ?? 3;
    const d: Decal = { m: new THREE.Matrix4().compose(p, q, v3(size, 1, o.len ?? size)), t: -(o.delay ?? 0), life: o.life ?? 10, o, kind, scale: size,
      c: col(o.color ?? 0xffffff), g: col(o.glow ?? 0xff6a20).clone().multiplyScalar(o.glow === undefined ? 0 : o.hdr ?? 1.6) };
    this.list.push(d); return d;
  }
  update(dt: number) {
    if (!this.list.length && !this.mesh.count) return;
    let n = 0;
    for (const d of this.list) {
      d.t += dt; if (d.t >= d.life) continue;
      this.list[n] = d;
      this.mesh.setMatrixAt(n, d.m);
      const t = Math.max(d.t, 0);
      const fade = d.t < 0 ? 0 : clamp((d.life - d.t) / Math.min(2, d.life * 0.4));
      const gl = d.o.glowLife ?? 3;
      this.a.setXYZW(n, d.c.r, d.c.g, d.c.b, (d.o.alpha ?? 1) * fade);
      this.b.setXYZW(n, d.g.r, d.g.g, d.g.b, (isFinite(gl) ? clamp(1 - t / gl) ** 1.5 : 1) * fade);
      this.c.setXYZW(n, d.kind, easeOut(t / (d.o.grow ?? 0.3)) * 1.2, t * (d.o.spin ?? 1.2), d.scale);
      n++;
    }
    this.list.length = n; this.mesh.count = n; this.mesh.visible = n > 0;
    this.mesh.instanceMatrix.needsUpdate = true; this.a.needsUpdate = this.b.needsUpdate = this.c.needsUpdate = true;
  }
  clear() { this.list = []; this.mesh.count = 0; }
  dispose() { this.mesh.geometry.dispose(); (this.mesh.material as THREE.Material).dispose(); this.mesh.dispose(); this.mesh.removeFromParent(); }
}
