import * as THREE from 'three';
import { textures, clamp, easeOut, type V3 } from './util';

export type DistortKind = 'wave' | 'haze' | 'lens';
export interface DistortOpts { size?: number; size1?: number; life?: number; strength?: number; follow?: (o: V3) => void; aspect?: number }
interface D { mesh: THREE.Mesh; u: Record<string, THREE.IUniform>; t: number; life: number; s0: number; s1: number; str: number; o: DistortOpts; id: number }

const MODE = { wave: 0, haze: 1, lens: 2 };

/** Screen-space refraction sprites (pressure waves, heat haze, lenses) sampling a grab of the current framebuffer. */
export class Distortion {
  group = new THREE.Group(); list: D[] = [];
  private rt: THREE.WebGLRenderTarget | null = null;
  private geo = new THREE.PlaneGeometry(2, 2);
  private uTex = { value: null as THREE.Texture | null };
  private uRes = { value: new THREE.Vector2(1, 1) };
  private uOk = { value: 0 };
  private frame = -1; private size = new THREE.Vector2();
  private free: D[] = [];
  enabled = true;
  constructor(private uTime: { value: number }) {}

  private grab(r: THREE.WebGLRenderer) {
    const f = r.info.render.frame; if (f === this.frame) return; this.frame = f;
    const target = r.getRenderTarget();
    const gl = r.getContext() as WebGL2RenderingContext;
    let w: number, h: number, type: THREE.TextureDataType = THREE.UnsignedByteType;
    if (target) {
      if ((target as THREE.WebGLArrayRenderTarget).isWebGLArrayRenderTarget || (target as THREE.WebGLCubeRenderTarget).isWebGLCubeRenderTarget || target.textures.length > 1) { this.uOk.value = 0; return; }
      w = target.width; h = target.height; type = target.texture.type;
      if (type !== THREE.HalfFloatType && type !== THREE.UnsignedByteType && type !== THREE.FloatType) { this.uOk.value = 0; return; }
    } else { r.getDrawingBufferSize(this.size); w = this.size.x; h = this.size.y; }
    const prev = gl.getParameter(gl.FRAMEBUFFER_BINDING);
    if (!this.rt || this.rt.width !== w || this.rt.height !== h || this.rt.texture.type !== type) {
      this.rt?.dispose();
      this.rt = new THREE.WebGLRenderTarget(w, h, { type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      r.initRenderTarget(this.rt);
      this.uTex.value = this.rt.texture; this.uRes.value.set(w, h);
    }
    const fb = (r.properties.get(this.rt) as { __webglFramebuffer: WebGLFramebuffer }).__webglFramebuffer;
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, prev); gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
    const sc = gl.isEnabled(gl.SCISSOR_TEST); if (sc) gl.disable(gl.SCISSOR_TEST);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    if (sc) gl.enable(gl.SCISSOR_TEST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, prev);
    this.uOk.value = 1;
  }

  add(kind: DistortKind, p: V3, o: DistortOpts = {}) {
    if (!this.enabled) return { end() {}, mesh: new THREE.Object3D() };
    let d = this.free.pop();
    if (!d) {
      const u = { uTex: this.uTex, uRes: this.uRes, uOk: this.uOk, uTime: this.uTime, uNoise: { value: textures().noise }, uS: { value: 0 }, uT: { value: 0 }, uMode: { value: 0 }, uScale: { value: new THREE.Vector2(1, 1) } };
      const mat = new THREE.ShaderMaterial({
        uniforms: u, transparent: true, depthWrite: false,
        vertexShader: `uniform vec2 uScale; varying vec2 vUv; varying float vPx;
          void main(){ vUv = position.xy; vec4 mv = modelViewMatrix * vec4(0.0, 0.0, 0.0, 1.0);
            mv.z += min(uScale.x * 0.5, max(-mv.z - 0.5, 0.0));
            mv.xy += position.xy * uScale; vPx = uScale.x / max(-mv.z, 0.5);
            gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform sampler2D uTex; uniform sampler2D uNoise; uniform vec2 uRes; uniform float uS; uniform float uT; uniform float uMode; uniform float uTime; uniform float uOk;
          varying vec2 vUv; varying float vPx;
          void main(){
            if (uOk < 0.5) discard;
            float r = length(vUv); if (r > 1.0) discard;
            vec2 dir = vUv / max(r, 1e-3); vec2 off; float m;
            float n = texture2D(uNoise, vUv * 0.7 + uT).r - 0.5;
            if (uMode < 0.5) {
              float x = (r - 0.78 + n * 0.08) * 7.0; m = exp(-x * x);
              off = dir * sin(x * 1.6) * m;
            } else if (uMode < 1.5) {
              vec2 q = vUv * 0.8; float a = texture2D(uNoise, q + vec2(0.0, -uTime * 0.9)).r - 0.5; float b = texture2D(uNoise, q * 1.3 + vec2(0.37, -uTime * 1.3)).b - 0.5;
              m = smoothstep(1.0, 0.2, r); off = vec2(a, b) * 2.0 * m;
            } else {
              m = smoothstep(1.0, 0.3, r); off = -dir * m * (1.0 - r) * 3.0 + n * 0.2 * m;
            }
            vec2 k = off * uS * 0.06 * clamp(vPx, 0.15, 1.5);
            vec2 uv = gl_FragCoord.xy / uRes;
            vec3 c = vec3(texture2D(uTex, uv + k).r, texture2D(uTex, uv + k * 1.08).g, texture2D(uTex, uv + k * 1.16).b);
            gl_FragColor = vec4(c, smoothstep(0.0, 0.15, m));
          }`,
      });
      const mesh = new THREE.Mesh(this.geo, mat); mesh.frustumCulled = false; mesh.renderOrder = 8;
      mesh.onBeforeRender = (r) => this.grab(r);
      d = { mesh, u, t: 0, life: 1, s0: 1, s1: 1, str: 1, o, id: 0 };
    }
    d.t = 0; d.life = o.life ?? 0.5; d.s0 = o.size ?? 1; d.s1 = o.size1 ?? d.s0; d.str = o.strength ?? 1; d.o = o;
    d.u.uMode.value = MODE[kind]; d.u.uS.value = 0; d.mesh.position.copy(p);
    this.group.add(d.mesh); this.list.push(d);
    const ref = d, id = ++d.id;
    return { mesh: d.mesh as THREE.Object3D, end: (fade = 0.3) => { if (ref.id === id && ref.life - ref.t > fade) ref.life = ref.t + fade; } };
  }
  update(dt: number) {
    if (!this.list.length) return;
    this.list = this.list.filter((d) => {
      d.t += dt;
      if (d.t >= d.life) { d.mesh.removeFromParent(); this.free.push(d); return false; }
      const inf = !isFinite(d.life), f = inf ? 0 : d.t / d.life;
      const s = d.s0 + (d.s1 - d.s0) * easeOut(f);
      d.u.uScale.value.set(s, s * (d.o.aspect ?? 1));
      d.u.uT.value = f;
      d.u.uS.value = d.str * (d.u.uMode.value === 0 ? 1 - f : clamp(d.t / 0.2) * (inf ? 1 : clamp((d.life - d.t) / 0.3)));
      d.o.follow?.(d.mesh.position);
      return true;
    });
  }
  clear() { for (const d of this.list) { d.mesh.removeFromParent(); this.free.push(d); } this.list = []; }
  dispose() { this.clear(); this.free.forEach((d) => (d.mesh.material as THREE.Material).dispose()); this.rt?.dispose(); this.geo.dispose(); this.group.removeFromParent(); }
}
