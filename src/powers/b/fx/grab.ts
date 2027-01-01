import * as THREE from 'three';

/**
 * Copies the already-rendered frame so distortion shaders can refract it.
 * Works on the default framebuffer and on (multisampled) render targets.
 * Also exposes scene depth when the host provides it or it can be copied.
 */
export class SceneGrab {
  uniforms = {
    uScene: { value: null as THREE.Texture | null }, uRes: { value: new THREE.Vector2(1, 1) }, uHasScene: { value: 0 },
    uDepth: { value: null as THREE.Texture | null }, uHasDepth: { value: 0 }, uNearFar: { value: new THREE.Vector2(0.1, 1000) },
  };
  private rt: THREE.WebGLRenderTarget | null = null;
  private drt: THREE.WebGLRenderTarget | null = null;
  private frame = -1;
  private failed = false;
  private checked = false;
  private depthFailed = false;
  private depthChecked = false;
  enabled = true;
  /** Raw window depth supplied by the host renderer. */
  hostDepth: () => THREE.Texture | null | undefined = () => null;

  /** Refresh depth uniforms. Safe to call from any onBeforeRender in the transparent pass. */
  syncDepth(renderer: THREE.WebGLRenderer, camera: THREE.Camera) {
    const U = this.uniforms, cam = camera as THREE.PerspectiveCamera;
    U.uNearFar.value.set(cam.near, cam.far);
    const target = renderer.getRenderTarget();
    if (target) U.uRes.value.set(target.width, target.height);
    const host = this.hostDepth();
    if (host) { U.uDepth.value = host; U.uHasDepth.value = target ? 1 : 0; }
  }

  capture(renderer: THREE.WebGLRenderer, camera: THREE.Camera, main: THREE.Camera) {
    if (!this.enabled || this.failed || camera !== main) return;
    const f = renderer.info.render.frame;
    if (f === this.frame) return;
    this.frame = f;
    this.syncDepth(renderer, camera);
    const target = renderer.getRenderTarget();
    if (target && ((target as THREE.WebGLCubeRenderTarget).isWebGLCubeRenderTarget || target.textures.length > 1)) { this.uniforms.uHasScene.value = 0; return; }
    const gl = renderer.getContext() as WebGL2RenderingContext;
    const w = target ? target.width : gl.drawingBufferWidth, h = target ? target.height : gl.drawingBufferHeight;
    const type = target ? target.texture.type : THREE.UnsignedByteType;
    if (type !== THREE.UnsignedByteType && type !== THREE.HalfFloatType && type !== THREE.FloatType) { this.uniforms.uHasScene.value = 0; return; }
    const src = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING) as WebGLFramebuffer | null;
    if (!this.rt || this.rt.width !== w || this.rt.height !== h || this.rt.texture.type !== type) {
      this.rt?.dispose();
      this.rt = new THREE.WebGLRenderTarget(w, h, { type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
      if (target) { this.rt.texture.internalFormat = target.texture.internalFormat; this.rt.texture.colorSpace = target.texture.colorSpace; }
      renderer.initRenderTarget(this.rt);
    }
    const dst = (renderer.properties.get(this.rt) as { __webglFramebuffer?: WebGLFramebuffer }).__webglFramebuffer;
    if (!dst) { this.failed = true; return; }
    const scissor = gl.isEnabled(gl.SCISSOR_TEST);
    if (scissor) gl.disable(gl.SCISSOR_TEST);
    while (!this.checked && gl.getError() !== gl.NO_ERROR) { /* drain */ }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, src);
    if (!this.checked) {
      this.checked = true;
      if (gl.getError() !== gl.NO_ERROR) { if (scissor) gl.enable(gl.SCISSOR_TEST); this.failed = true; this.uniforms.uHasScene.value = 0; return; }
    }
    if (!this.hostDepth()) this.copyDepth(renderer, gl, target, src, w, h);
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    this.uniforms.uScene.value = this.rt.texture;
    this.uniforms.uRes.value.set(w, h);
    this.uniforms.uHasScene.value = 1;
  }

  private copyDepth(renderer: THREE.WebGLRenderer, gl: WebGL2RenderingContext, target: THREE.WebGLRenderTarget | null, src: WebGLFramebuffer | null, w: number, h: number) {
    const U = this.uniforms;
    if (this.depthFailed || !target?.depthTexture) { U.uHasDepth.value = 0; return; }
    if (!this.drt || this.drt.width !== w || this.drt.height !== h) {
      this.drt?.dispose();
      this.drt = new THREE.WebGLRenderTarget(w, h, { depthTexture: new THREE.DepthTexture(w, h, target.depthTexture.type) });
      renderer.initRenderTarget(this.drt);
    }
    const dst = (renderer.properties.get(this.drt) as { __webglFramebuffer?: WebGLFramebuffer }).__webglFramebuffer;
    if (!dst) { this.depthFailed = true; U.uHasDepth.value = 0; return; }
    while (!this.depthChecked && gl.getError() !== gl.NO_ERROR) { /* drain */ }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, src);
    if (!this.depthChecked) {
      this.depthChecked = true;
      if (gl.getError() !== gl.NO_ERROR) { this.depthFailed = true; U.uHasDepth.value = 0; return; }
    }
    U.uDepth.value = this.drt.depthTexture; U.uHasDepth.value = 1;
  }
  dispose() { this.rt?.dispose(); this.drt?.dispose(); }
}
