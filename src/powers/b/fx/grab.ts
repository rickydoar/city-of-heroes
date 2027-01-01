import * as THREE from 'three';

/**
 * Copies the already-rendered frame so distortion shaders can refract it.
 * Works on the default framebuffer and on (multisampled) render targets.
 */
export class SceneGrab {
  uniforms = { uScene: { value: null as THREE.Texture | null }, uRes: { value: new THREE.Vector2(1, 1) }, uHasScene: { value: 0 } };
  private rt: THREE.WebGLRenderTarget | null = null;
  private frame = -1;
  private failed = false;
  enabled = true;

  capture(renderer: THREE.WebGLRenderer, camera: THREE.Camera, main: THREE.Camera) {
    if (!this.enabled || this.failed || camera !== main) return;
    const f = renderer.info.render.frame;
    if (f === this.frame) return;
    this.frame = f;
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
    while (gl.getError() !== gl.NO_ERROR && !this.checked) { /* drain */ }
    gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src);
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst);
    gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
    gl.bindFramebuffer(gl.FRAMEBUFFER, src);
    if (scissor) gl.enable(gl.SCISSOR_TEST);
    if (!this.checked) {
      this.checked = true;
      if (gl.getError() !== gl.NO_ERROR) { this.failed = true; this.uniforms.uHasScene.value = 0; return; }
    }
    this.uniforms.uScene.value = this.rt.texture;
    this.uniforms.uRes.value.set(w, h);
    this.uniforms.uHasScene.value = 1;
  }
  private checked = false;
  dispose() { this.rt?.dispose(); }
}
