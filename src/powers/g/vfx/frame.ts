import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { solid } from './assets';

interface PostCtx { renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; target: THREE.WebGLRenderTarget; depth: THREE.Texture; width: number; height: number; pass(m: THREE.ShaderMaterial, t: THREE.WebGLRenderTarget | null): void }

const VERT = 'varying vec2 vUv; void main(){ vUv = position.xy*0.5+0.5; gl_Position = vec4(position.xy,0.,1.); }';

/**
 * A mipmapped copy of the opaque scene (rgb) plus linear view depth (a), used for refraction
 * and soft particles. Uses the engine's afterFog hook when present, otherwise copies the bound framebuffer.
 */
export class FrameCopy {
  u = { tScene: { value: solid(90, 100, 110) as THREE.Texture }, uSceneRes: { value: new THREE.Vector2(1, 1) }, uHasScene: { value: 0 }, uHasDepth: { value: 0 } };
  active = false;
  hooked = false;
  private rt: THREE.WebGLRenderTarget | null = null;
  private fb: THREE.FramebufferTexture | null = null;
  private mat: THREE.ShaderMaterial | null = null;
  private off?: () => void;
  private failed = false;
  grabber: THREE.Mesh | null = null;

  constructor(ctx: GameContext) {
    const r = ctx.render as any;
    if (typeof r?.addPostHook === 'function') {
      this.hooked = true;
      this.mat = new THREE.ShaderMaterial({
        uniforms: { tC: { value: null }, tD: { value: null }, uNF: { value: new THREE.Vector2() } }, vertexShader: VERT, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
        fragmentShader: `uniform sampler2D tC, tD; uniform vec2 uNF; varying vec2 vUv;
        void main(){ vec3 c = texture2D(tC, vUv).rgb; c = clamp(c, 0.0, 60.0); if (any(isnan(c))) c = vec3(0.0);
          float z = texture2D(tD, vUv).r * 2.0 - 1.0; float d = 2.0*uNF.x*uNF.y/(uNF.y+uNF.x - z*(uNF.y-uNF.x));
          gl_FragColor = vec4(c, min(d, 30000.0)); }`,
      });
      this.off = r.addPostHook('afterFog', (c: PostCtx) => {
        if (!this.active) return;
        const w = c.width, h = c.height;
        if (!this.rt || this.rt.width !== w || this.rt.height !== h) {
          this.rt?.dispose();
          this.rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, depthBuffer: false, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
        }
        const m = this.mat!; m.uniforms.tC.value = c.target.texture; m.uniforms.tD.value = c.depth; m.uniforms.uNF.value.set(c.camera.near, c.camera.far);
        c.pass(m, this.rt); c.renderer.setRenderTarget(c.target);
        this.u.tScene.value = this.rt.texture; this.u.uSceneRes.value.set(w, h); this.u.uHasScene.value = 1; this.u.uHasDepth.value = 1;
      });
    } else {
      const g = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Array(9).fill(0), 3));
      const mesh = (this.grabber = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true })));
      mesh.frustumCulled = false; mesh.renderOrder = -100;
      mesh.onBeforeRender = (renderer, _s, cam) => {
        if (cam !== ctx.camera || this.failed) { if (cam !== ctx.camera) this.u.uHasScene.value = 0; return; }
        if (!this.active) return;
        try {
          const rt = renderer.getRenderTarget(); const res = this.u.uSceneRes.value;
          if (rt) res.set(rt.width, rt.height); else renderer.getDrawingBufferSize(res);
          const w = res.x, h = res.y;
          if (rt && rt.samples > 0) { this.failed = true; return; }
          const type = rt ? rt.texture.type : THREE.UnsignedByteType;
          if (!this.fb || this.fb.image.width !== w || this.fb.image.height !== h || this.fb.type !== type) {
            this.fb?.dispose(); this.fb = new THREE.FramebufferTexture(w, h); this.fb.type = type;
            this.fb.generateMipmaps = true; this.fb.minFilter = THREE.LinearMipmapLinearFilter; this.fb.magFilter = THREE.LinearFilter;
          }
          renderer.copyFramebufferToTexture(this.fb);
          const gl = renderer.getContext() as WebGL2RenderingContext, tex = (renderer.properties.get(this.fb) as any).__webglTexture;
          if (tex) { renderer.state.bindTexture(gl.TEXTURE_2D, tex); gl.generateMipmap(gl.TEXTURE_2D); renderer.state.unbindTexture(); }
          this.u.tScene.value = this.fb; this.u.uHasScene.value = 1;
        } catch { this.failed = true; this.u.uHasScene.value = 0; }
      };
    }
  }
  dispose() { this.off?.(); this.rt?.dispose(); this.fb?.dispose(); }
}
