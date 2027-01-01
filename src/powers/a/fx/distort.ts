import * as THREE from 'three';
import { textures } from './textures';
import { env, keepAlpha } from './env';

/**
 * Screen-space refraction for pressure waves and heat haze. The frame is copied once per
 * rendered frame, just before the first distortion mesh draws, so it works with any pipeline.
 */
export class Distortion {
  private fb: THREE.FramebufferTexture | null = null;
  private frame = -1; private size = new THREE.Vector2(); private ok = true;
  readonly uMap = { value: null as THREE.Texture | null };
  readonly uOk = { value: 0 };
  enabled = true;

  private grab(r: THREE.WebGLRenderer) {
    const f = r.info.render.frame;
    if (f === this.frame) return;
    this.frame = f; this.uOk.value = 0;
    if (!this.ok || !this.enabled) return;
    const rt = r.getRenderTarget() as THREE.WebGLRenderTarget | null;
    if (rt && (rt.textures.length > 1 || (rt as any).isWebGLCubeRenderTarget || rt.depth > 1)) return;
    if (rt && rt.samples > 0) {
      // copyTexSubImage cannot read a multisampled buffer: resolve into the target's own texture instead.
      const props = (r.properties as any).get(rt), ms = props.__webglMultisampledFramebuffer, fb = props.__webglFramebuffer;
      if (!ms || !fb || Array.isArray(fb)) return;
      const gl = r.getContext() as WebGL2RenderingContext;
      r.state.bindFramebuffer(gl.READ_FRAMEBUFFER, ms); r.state.bindFramebuffer(gl.DRAW_FRAMEBUFFER, fb);
      gl.blitFramebuffer(0, 0, rt.width, rt.height, 0, 0, rt.width, rt.height, gl.COLOR_BUFFER_BIT, gl.NEAREST);
      r.state.bindFramebuffer(gl.FRAMEBUFFER, ms);
      this.uMap.value = rt.texture; this.uOk.value = 1; return;
    }
    if (rt) this.size.set(rt.width, rt.height); else r.getDrawingBufferSize(this.size);
    const type = rt ? rt.texture.type : THREE.UnsignedByteType, format = rt ? rt.texture.format : THREE.RGBAFormat;
    if (!rt && r.getContext().getContextAttributes()?.antialias) return;
    if (!this.fb || this.fb.image.width !== this.size.x || this.fb.image.height !== this.size.y || this.fb.type !== type || this.fb.format !== format) {
      this.fb?.dispose();
      this.fb = new THREE.FramebufferTexture(this.size.x, this.size.y);
      this.fb.type = type; this.fb.format = format; this.fb.minFilter = this.fb.magFilter = THREE.LinearFilter;
      this.fb.generateMipmaps = false;
    }
    try { r.copyFramebufferToTexture(this.fb); this.uMap.value = this.fb; this.uOk.value = 1; }
    catch { this.ok = false; }
  }

  /** mode 0: spherical pressure front. mode 1: flat ground ring. mode 2: haze volume. */
  mesh(geo: THREE.BufferGeometry, mode: 0 | 1 | 2) {
    const m = keepAlpha(new THREE.ShaderMaterial({
      uniforms: { tMap: this.uMap, tDepth: env.tDepth, uDepthP: env.uDepthP, uOk: this.uOk, uK: { value: 1 }, uT: { value: 0 }, uTime: { value: 0 }, uSeed: { value: Math.random() * 9 }, uNoise: { value: textures().noise }, uMode: { value: mode }, uHaze: { value: new THREE.Color(0, 0, 0) } },
      vertexShader: `varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec4 vC; varying vec4 vO;
        void main(){ vUv=uv; vec4 mv=modelViewMatrix*vec4(position,1.); vN=normalize(normalMatrix*normal); vV=-mv.xyz;
        vC=projectionMatrix*mv; vO=projectionMatrix*modelViewMatrix*vec4(0,0,0,1); gl_Position=vC; }`,
      fragmentShader: `uniform sampler2D tMap; uniform sampler2D uNoise; uniform float uOk,uK,uT,uTime,uSeed,uMode; uniform vec3 uHaze; uniform sampler2D tDepth; uniform vec4 uDepthP;
        varying vec2 vUv; varying vec3 vN; varying vec3 vV; varying vec4 vC; varying vec4 vO;
        void main(){
          if(uOk<0.5) discard;
          vec2 suv=vC.xy/vC.w*0.5+0.5; vec2 ouv=vO.xy/max(vO.w,1e-3)*0.5+0.5;
          vec2 off; float m;
          if(uMode<0.5){
            vec3 n=normalize(vN); float f=1.-abs(dot(n,normalize(vV)));
            float nz=texture2D(uNoise,vUv*vec2(3.,2.)+uSeed).r, nz2=texture2D(uNoise,vUv*vec2(7.,4.)-uSeed).g;
            m=smoothstep(0.55,0.9,f+(nz-0.5)*0.3)*smoothstep(1.,0.9,f);
            m*=0.5+nz2;
            off=n.xy*m*(nz-0.2+0.6);
          } else if(uMode<1.5){
            vec2 q=vUv*2.-1.; float r=length(q); float a=atan(q.y,q.x)/6.2832;
            float nz=texture2D(uNoise,vec2(a*4.+uSeed,r*0.8-uT)).r;
            float x=(r-0.82+(nz-0.5)*0.12)/0.09; m=exp(-x*x)*step(r,1.);
            off=normalize(suv-ouv+1e-5)*m*(x*0.8+0.6);
          } else {
            vec3 n=normalize(vN); float f=abs(dot(n,normalize(vV)));
            vec2 w=vec2(texture2D(uNoise,vUv*2.+vec2(uSeed,-uTime*0.9)).r,texture2D(uNoise,vUv*2.3+vec2(0.4-uSeed,-uTime*1.1)).g)-0.5;
            m=f*f; off=w*m*2.;
          }
          m=clamp(m,0.,1.5)*uK; off*=uK*0.03;
          // never smear foreground geometry into the wave
          if(uDepthP.w>0. && texture2D(tDepth,suv-off).r<gl_FragCoord.z-0.0005) off*=0.; off*=smoothstep(0.,0.08,min(min(suv.x,suv.y),min(1.-suv.x,1.-suv.y)));
          vec3 c=vec3(texture2D(tMap,clamp(suv-off,0.002,0.998)).r,texture2D(tMap,clamp(suv-off*1.04,0.002,0.998)).g,texture2D(tMap,clamp(suv-off*1.08,0.002,0.998)).b);
          gl_FragColor=vec4(c+uHaze*m,clamp(m*4.,0.,1.));
        }`,
      transparent: true, depthWrite: false, side: mode === 1 ? THREE.DoubleSide : THREE.FrontSide, toneMapped: false,
    }));
    const mesh = new THREE.Mesh(geo, m);
    mesh.renderOrder = 8; mesh.frustumCulled = false;
    mesh.onBeforeRender = (r) => this.grab(r);
    return mesh as THREE.Mesh<THREE.BufferGeometry, THREE.ShaderMaterial>;
  }
}
