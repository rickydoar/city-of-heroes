import * as THREE from 'three';

const base = () => (import.meta.env?.BASE_URL ?? './') + 'powers/e/';
const cache = new Map<string, THREE.Texture>();

/** Lazily loaded texture; a neutral placeholder until (or unless) the file arrives. */
export function tex(name: string, fill: [number, number, number, number], o: { srgb?: boolean; repeat?: boolean } = {}): THREE.Texture {
  const hit = cache.get(name);
  if (hit) return hit;
  const ph = placeholder(fill);
  const t = new THREE.Texture(ph as any);
  if (o.srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (o.repeat) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 4; }
  t.needsUpdate = true;
  cache.set(name, t);
  if (typeof Image !== 'undefined' && typeof document !== 'undefined' && (ph as any).getContext) {
    const img = new Image();
    img.onload = () => { t.dispose(); t.image = img; t.needsUpdate = true; };
    img.src = base() + name;
  }
  return t;
}
function placeholder(fill: number[]) {
  if (typeof document === 'undefined') return { width: 1, height: 1 };
  const c = document.createElement('canvas'); c.width = c.height = 2;
  const g = c.getContext?.('2d');
  if (g) { g.fillStyle = `rgb(${fill[0]},${fill[1]},${fill[2]})`; g.fillRect(0, 0, 2, 2); }
  return c;
}

/** Copies the opaque scene colour so distortion sprites can refract it. Works with MSAA targets via blit. */
export class SceneGrab {
  tex: { value: THREE.Texture | null } = { value: null };
  res = { value: new THREE.Vector2(1, 1) };
  ok = false;
  failed = false;
  private rt: THREE.WebGLRenderTarget | null = null;
  private key = '';
  private v = new THREE.Vector4();
  grab(r: THREE.WebGLRenderer) {
    this.ok = false;
    if (this.failed || !r?.getContext) return;
    const gl = r.getContext() as WebGL2RenderingContext;
    const target = r.getRenderTarget();
    let w: number, h: number;
    if (target) { w = target.width; h = target.height; } else { r.getCurrentViewport(this.v); w = gl.drawingBufferWidth; h = gl.drawingBufferHeight; }
    const type = target ? target.texture.type : THREE.UnsignedByteType;
    if (type !== THREE.HalfFloatType && type !== THREE.UnsignedByteType && type !== THREE.FloatType) return;
    const key = `${w}x${h}:${type}`;
    try {
      if (key !== this.key) {
        this.rt?.dispose();
        this.rt = new THREE.WebGLRenderTarget(w, h, { type, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
        const prev = r.getRenderTarget();
        r.initRenderTarget(this.rt);
        r.setRenderTarget(prev);
        this.key = key; this.tex.value = this.rt.texture; this.res.value.set(w, h);
        this.checked = false;
      }
      const fb = (r.properties.get(this.rt!) as any).__webglFramebuffer as WebGLFramebuffer;
      const src = gl.getParameter(gl.DRAW_FRAMEBUFFER_BINDING);
      if (!this.checked) while (gl.getError() !== gl.NO_ERROR);
      const scissor = gl.isEnabled(gl.SCISSOR_TEST);
      if (scissor) gl.disable(gl.SCISSOR_TEST);
      gl.bindFramebuffer(gl.READ_FRAMEBUFFER, src);
      gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
      gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      gl.bindFramebuffer(gl.FRAMEBUFFER, src);
      if (scissor) gl.enable(gl.SCISSOR_TEST);
      if (!this.checked) { this.checked = true; if (gl.getError() !== gl.NO_ERROR) { this.failed = true; return; } }
      this.ok = true;
    } catch { this.failed = true; }
  }
  private checked = false;
}
