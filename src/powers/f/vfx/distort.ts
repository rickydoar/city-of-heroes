import * as THREE from 'three';
import { NOISE } from './glsl';

interface D { p: THREE.Vector3; r: number; s: number; t: number; life: number; haze: boolean; follow?: THREE.Vector3 }

/** Refraction billboards that resample a copy of the frame: pressure waves and heat haze. */
export class Distortion {
  mesh: THREE.Mesh;
  private list: D[] = [];
  private a: THREE.InstancedBufferAttribute; private b: THREE.InstancedBufferAttribute;
  private geo = new THREE.InstancedBufferGeometry();
  private tex: THREE.FramebufferTexture | null = null;
  private u: Record<string, THREE.IUniform>;
  private size = new THREE.Vector2();
  failed = false;
  constructor(uniforms: Record<string, THREE.IUniform>, private cap = 24) {
    const g = this.geo;
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    g.setIndex([0, 1, 2, 0, 2, 3]);
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('aA', this.a); g.setAttribute('aB', this.b); g.instanceCount = 0;
    this.u = { ...uniforms, uFrame: { value: null }, uRes: { value: this.size } };
    const m = new THREE.ShaderMaterial({
      uniforms: this.u, transparent: true, depthWrite: false, depthTest: false,
      blending: THREE.CustomBlending, blendSrc: THREE.SrcAlphaFactor, blendDst: THREE.OneMinusSrcAlphaFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
      vertexShader: /* glsl */`attribute vec4 aA; attribute vec4 aB; varying vec2 vUv; varying vec4 vB; varying float vS; varying float vZ; varying float vR;
      void main(){ vUv=position.xy; vB=aB; vec4 mv=viewMatrix*vec4(aA.xyz,1.0); vS = aA.w/max(-mv.z,0.5); vZ=-mv.z; vR=aA.w; mv.xy+=position.xy*aA.w; gl_Position=projectionMatrix*mv; }`,
      fragmentShader: /* glsl */`${NOISE}
      uniform sampler2D uFrame; uniform vec2 uRes; varying vec2 vUv; varying vec4 vB; varying float vS; varying float vZ; varying float vR;
      void main(){
        float r=length(vUv); if(r>1.0) discard;
        vec2 dir = vUv/max(r,1e-3); float t=vB.x, s=vB.y; vec2 off; float mask;
        vec4 n = nz(vUv*0.5+vB.w+vec2(0.0,-uTime*0.6));
        if (vB.z < 0.5) {
          float R = 0.1+0.85*(1.0-pow(1.0-t,2.5));
          float d = (r-R+(n.r-0.5)*0.12)/0.12;
          float w = exp(-d*d)*(1.0-t);
          off = dir*w*(-d*0.8+0.6) + (n.ga-0.5)*w;
          mask = w;
        } else {
          vec4 n2 = nz(vUv*1.1+vB.w*3.0+vec2(uTime*0.1,-uTime*1.1));
          mask = (1.0-r*r)*sin(t*3.14159);
          off = ((n.ra+n2.ar)-1.0)*mask*1.5;
        }
        float k = s*0.04*clamp(vS,0.3,1.0);
        vec2 uv = gl_FragCoord.xy/uRes; vec2 o = off*k*vec2(uRes.y/uRes.x,1.0);
        vec3 c = vec3(texture2D(uFrame,uv-o).r, texture2D(uFrame,uv-o*1.08).g, texture2D(uFrame,uv-o*1.16).b);
        if (vB.z < 0.5) c *= 1.0 + 0.25*mask*clamp(s,0.0,2.0);
        // Don't smear geometry that stands in front of the wave.
        float behind = 1.0; if (uDepthP.w>0.0) behind = clamp((linZ(texture2D(uDepth, uv).r) - (vZ - vR*1.2))/max(vR*0.5,0.5), 0.0, 1.0);
        gl_FragColor = vec4(c, smoothstep(0.0,0.15,mask)*behind);
      }`,
    });
    this.mesh = new THREE.Mesh(g, m); this.mesh.frustumCulled = false; this.mesh.renderOrder = 2; this.mesh.visible = false;
    this.mesh.onBeforeRender = (renderer, _s, cam) => {
      this.geo.instanceCount = 0;
      if (this.camera && cam !== this.camera) return; // reflection or shadow passes
      const rt = renderer.getRenderTarget();
      if (rt) this.size.set(rt.width, rt.height); else renderer.getDrawingBufferSize(this.size);
      const w = this.size.x, h = this.size.y;
      try {
        if (rt && rt.samples > 0) {
          if (!this.rt || this.rt.width !== w || this.rt.height !== h) { this.rt?.dispose(); this.rt = new THREE.WebGLRenderTarget(w, h, { type: rt.texture.type, depthBuffer: false }); renderer.initRenderTarget(this.rt); }
          const gl = renderer.getContext() as WebGL2RenderingContext;
          const src = (renderer.properties.get(rt) as any).__webglMultisampledFramebuffer, dst = (renderer.properties.get(this.rt) as any).__webglFramebuffer;
          if (!src || !dst) { this.failed = true; return; }
          renderer.state.bindFramebuffer(gl.READ_FRAMEBUFFER, src); renderer.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst);
          gl.blitFramebuffer(0, 0, w, h, 0, 0, w, h, gl.COLOR_BUFFER_BIT, gl.NEAREST);
          renderer.state.bindFramebuffer(gl.FRAMEBUFFER, src);
          this.u.uFrame.value = this.rt.texture;
        } else {
          const type = rt ? rt.texture.type : THREE.UnsignedByteType;
          if (!this.tex || this.tex.image.width !== w || this.tex.image.height !== h || this.tex.type !== type) {
            this.tex?.dispose();
            this.tex = new THREE.FramebufferTexture(w, h); this.tex.type = type;
            this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
          }
          this.u.uFrame.value = this.tex;
          renderer.copyFramebufferToTexture(this.tex);
        }
        this.geo.instanceCount = this.list.length;
      } catch { this.failed = true; }
    };
  }
  camera?: THREE.Camera;
  private rt: THREE.WebGLRenderTarget | null = null;
  add(p: THREE.Vector3, r: number, s: number, life: number, haze = false, follow?: THREE.Vector3) {
    if (this.failed) return;
    if (this.list.length >= this.cap) this.list.shift();
    this.list.push({ p: p.clone(), r, s, t: 0, life, haze, follow });
  }
  update(dt: number) {
    this.list = this.list.filter((d) => (d.t += dt) < d.life);
    this.list.forEach((d, i) => {
      if (d.follow) d.p.copy(d.follow);
      this.a.setXYZW(i, d.p.x, d.p.y, d.p.z, d.r); this.b.setXYZW(i, d.t / d.life, d.s, d.haze ? 1 : 0, (d.r * 7.13) % 1);
    });
    this.geo.instanceCount = this.list.length; this.a.needsUpdate = this.b.needsUpdate = true;
    this.mesh.visible = this.list.length > 0 && !this.failed;
  }
  clear() { this.list = []; this.update(0); }
}
