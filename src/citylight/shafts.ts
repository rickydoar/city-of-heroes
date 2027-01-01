// Volumetric sun shafts ported from slop-newyork js/haze.js (MIT, (c) 2026 Mr.doob).
// With the engine's post hooks the passes run there on its depth texture. Otherwise a full-screen
// mesh inside the scene copies the bound depth buffer after opaque geometry and adds the result.
import * as THREE from 'three';
import type { CityLightSettings } from './quality';
import { FULLSCREEN_VERT, MAP_GLSL, shaderFailed, type CityLightUniforms, type PassRunner, type PostContext } from './glsl';

const REACH = 1600;

interface DepthFormatGuess { type: THREE.TextureDataType; stencil: boolean }
const GUESSES: DepthFormatGuess[] = [
  { type: THREE.UnsignedIntType, stencil: false },
  { type: THREE.UnsignedInt248Type, stencil: true },
  { type: THREE.FloatType, stencil: false },
  { type: THREE.FloatType, stencil: true },
  { type: THREE.UnsignedShortType, stencil: false },
];

/** Copies whatever depth buffer is bound into a sampleable texture of matching format. */
class DepthCapture {
  target: THREE.WebGLRenderTarget | null = null;
  private known = new Map<string, DepthFormatGuess | null>();
  private current: DepthFormatGuess | null = null;
  constructor(private renderer: THREE.WebGLRenderer) {}

  private make(g: DepthFormatGuess, w: number, h: number) {
    const d = new THREE.DepthTexture(w, h, g.type);
    if (g.stencil) d.format = THREE.DepthStencilFormat;
    const t = new THREE.WebGLRenderTarget(w, h, { depthTexture: d, stencilBuffer: g.stencil, depthBuffer: true });
    this.renderer.initRenderTarget(t);
    return t;
  }

  private blit(gl: WebGL2RenderingContext, src: WebGLFramebuffer | null, t: THREE.WebGLRenderTarget) {
    const st = this.renderer.state as any;
    const dst = (this.renderer.properties.get(t) as any).__webglFramebuffer as WebGLFramebuffer;
    st.bindFramebuffer(gl.READ_FRAMEBUFFER, src);
    st.bindFramebuffer(gl.DRAW_FRAMEBUFFER, dst);
    gl.blitFramebuffer(0, 0, t.width, t.height, 0, 0, t.width, t.height, gl.DEPTH_BUFFER_BIT, gl.NEAREST);
    st.bindFramebuffer(gl.FRAMEBUFFER, src);
  }

  capture(srcTarget: THREE.WebGLRenderTarget | null, w: number, h: number): THREE.Texture | null {
    const r = this.renderer;
    const gl = r.getContext() as WebGL2RenderingContext;
    const st = r.state as any;
    if (typeof st.getBoundFramebuffer !== 'function') return null;
    const src: WebGLFramebuffer | null = st.getBoundFramebuffer(gl.FRAMEBUFFER);
    const dt = srcTarget?.depthTexture;
    const key = srcTarget ? `t${srcTarget.samples}:${srcTarget.stencilBuffer}:${dt?.type}:${dt?.format}` : 'canvas';
    let g = this.known.get(key);
    if (g === null) return null;
    const scissor = r.getScissorTest() || !!srcTarget?.scissorTest;
    if (scissor) st.setScissorTest(false);
    try {
      if (g === undefined) {
        g = null;
        const order = [...GUESSES];
        if (dt) order.unshift({ type: dt.type as THREE.TextureDataType, stencil: dt.format === THREE.DepthStencilFormat });
        else if (srcTarget ? srcTarget.stencilBuffer : gl.getContextAttributes()?.stencil) order.unshift(GUESSES[1]);
        for (let i = 0; i < 8 && gl.getError() !== gl.NO_ERROR; i++);
        for (const cand of order) {
          const t = this.make(cand, w, h);
          this.blit(gl, src, t);
          if (gl.getError() === gl.NO_ERROR) {
            this.target?.dispose();
            this.target = t;
            this.current = g = cand;
            break;
          }
          t.dispose();
        }
        this.known.set(key, g);
        return g ? this.target!.depthTexture : null;
      }
      if (!this.target || this.current !== g || this.target.width !== w || this.target.height !== h) {
        this.target?.dispose();
        this.target = this.make(g, w, h);
        this.current = g;
      }
      this.blit(gl, src, this.target);
      return this.target.depthTexture;
    } finally {
      st.bindFramebuffer(gl.FRAMEBUFFER, src);
      if (scissor) st.setScissorTest(true);
    }
  }
  dispose() { this.target?.dispose(); this.target = null; }
}

const VIEW_GLSL = /* glsl */ `
uniform highp sampler2D uDepth;
uniform mat4 uProjInv;
uniform mat4 uCamWorld;
uniform vec4 uDepthInfo; // x mode (0 height map, 1 standard, 2 reversed, 3 logarithmic), y far
uniform vec3 uEye;
vec3 viewRay(vec2 uv) {
  vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, 0.5, 1.0);
  return normalize(p.xyz / p.w);
}
// Distance along the ray, or -1 for sky.
float sceneDist(vec2 uv, vec3 vr) {
  ivec2 size = textureSize(uDepth, 0);
  float d = texelFetch(uDepth, clamp(ivec2(uv * vec2(size)), ivec2(0), size - 1), 0).r;
  float z;
  if (uDepthInfo.x > 2.5) {
    if (d >= 0.99999) return -1.0;
    z = exp2(d * log2(uDepthInfo.y + 1.0)) - 1.0;
  } else {
    bool rev = uDepthInfo.x > 1.5;
    if (rev ? d <= 0.0 : d >= 0.9999999) return -1.0;
    vec4 p = uProjInv * vec4(uv * 2.0 - 1.0, rev ? d : d * 2.0 - 1.0, 1.0);
    z = -p.z / p.w;
  }
  return z / max(-vr.z, 1e-3);
}
`;

const ALIKE = `float alike(float a, float b) { return max(1.0 - abs(a - b) / (min(a, b) * 0.1 + 0.5), 0.001); }`;

export class SunShafts {
  readonly mesh: THREE.Mesh;
  readonly color = new THREE.Color(0, 0, 0);
  density = 0.0012;
  fogDensity = 0.00006;
  /** Higher values roll off bright in-scattering sooner. */
  shoulder = 6;
  /** 0..1: how strongly beams stand out from even haze (rises as the sun gets low). */
  contrast = 0;
  shade = 0;
  /** Sun direction the height map's shade was swept for, and a counter that changes with the map. */
  readonly sweptSun = new THREE.Vector3(0, 1, 0);
  mapVersion = 0;
  private gapVersion = -1;
  private gaps: THREE.WebGLRenderTarget;
  private gapMat: THREE.ShaderMaterial;
  readonly hooked: boolean;
  enabled = true;
  useDepth = true;
  mode: 'post' | 'depth' | 'heightmap' | 'off' = 'off';
  onError?: (e: unknown) => void;
  private a: THREE.WebGLRenderTarget;
  private b: THREE.WebGLRenderTarget;
  private wide: THREE.WebGLRenderTarget;
  private spread: THREE.ShaderMaterial;
  private march: THREE.ShaderMaterial;
  private blur: THREE.ShaderMaterial;
  private comp: THREE.ShaderMaterial;
  private depth: DepthCapture;
  private shared: Record<string, THREE.IUniform>;
  private size = new THREE.Vector2();
  private busy = false;
  private active = false;
  private unhook?: () => void;
  private vp = new THREE.Vector4();

  constructor(private renderer: THREE.WebGLRenderer, private runner: PassRunner, u: CityLightUniforms, private s: CityLightSettings, private camera: THREE.Camera, private scene: THREE.Scene, map: THREE.IUniform, host?: any) {
    this.depth = new DepthCapture(renderer);
    const rt = () => new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false });
    this.a = rt();
    this.b = rt();
    this.wide = new THREE.WebGLRenderTarget(4, 4, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    this.shared = {
      uDepth: { value: null }, uProjInv: { value: new THREE.Matrix4() }, uCamWorld: { value: new THREE.Matrix4() },
      uDepthInfo: { value: new THREE.Vector4() }, uEye: { value: new THREE.Vector3() }, uColor: { value: this.color },
    };
    const N = s.shaftSteps;
    // For every column of the near map: how high the shade reaches on both sides across the sun.
    // Sunlight below that height passes through a gap between buildings and reads as a beam.
    const G = Math.min(s.mapSize, 640);
    this.gaps = new THREE.WebGLRenderTarget(G, G, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, generateMipmaps: false });
    this.gapMat = new THREE.ShaderMaterial({
      uniforms: { clMap: map, clNear: u.clNear, clFar: u.clFar, clSun: u.clSun, uAcross: { value: new THREE.Vector2(1, 0) }, uToward: { value: new THREE.Vector3() } },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
precision highp float;
varying vec2 vUv;
${MAP_GLSL}
uniform vec2 uAcross;
uniform vec3 uToward; // xy towards the sun, z rise per metre
void main() {
  vec2 at = clNear.xy + vUv / clNear.z;
  vec4 m = clMapAt(at);
  float narrow = -100.0, wide = -100.0, l = -100.0, r = -100.0;
  for (int i = 1; i <= 12; i++) {
    float o = float(i) * 7.0;
    l = max(l, clMapAt(at + uAcross * o).g);
    r = max(r, clMapAt(at - uAcross * o).g);
    if (i == 5) narrow = min(l, r);
  }
  wide = min(l, r);
  // Beams are clearest just past the buildings that cut them and dissolve further downstream.
  float fresh = 0.0;
  float floorY = max(m.g, m.r);
  if (wide > floorY + 4.0) {
    for (int i = 0; i < 10; i++) {
      if (fresh > 0.0) break;
      float t = float(i) * 45.0;
      vec2 up = at + uToward.xy * t;
      float h = floorY + t * uToward.z + 8.0;
      for (int j = 1; j <= 3; j++) {
        vec2 o = uAcross * (float(j) * 26.0);
        if (max(clMapAt(up + o).r, clMapAt(up - o).r) > h) fresh = max(fresh, 1.0 - float(i) / 10.0);
      }
    }
  }
  gl_FragColor = vec4(max(narrow, m.g - 20.0), max(wide, m.g - 20.0), fresh, 1.0);
}`,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    this.march = new THREE.ShaderMaterial({
      uniforms: { ...this.shared, clMap: map, clNear: u.clNear, clFar: u.clFar, clSun: u.clSun, uHaze: { value: new THREE.Vector4() }, uFogTex: { value: null }, uContrast: { value: 0 }, uGaps: { value: this.gaps.texture }, uAlong: { value: new THREE.Vector3(0, 1, 0) } },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
precision highp float;
varying vec2 vUv;
${MAP_GLSL}
${VIEW_GLSL}
uniform vec4 uHaze; // street density, aerial density, shoulder, temporal offset
uniform sampler2D uFogTex;
uniform float uContrast;
uniform highp sampler2D uGaps;
uniform vec3 uAlong;
const float DITHER[16] = float[16](0.,8.,2.,10.,12.,4.,14.,6.,3.,11.,1.,9.,15.,7.,13.,5.);
float hg(float c, float g) { return (1.0 - g * g) / (4.0 * 3.14159265) * pow(1.0 + g * g - 2.0 * g * c, -1.5); }
float hash(vec2 p) { vec3 q = fract(p.xyx * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float noise(vec2 p) {
  vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash(i), hash(i + vec2(1, 0)), f.x), mix(hash(i + vec2(0, 1)), hash(i + vec2(1, 1)), f.x), f.y);
}
void main() {
  ivec2 q = ivec2(gl_FragCoord.xy) & 3;
  float dither = fract((DITHER[q.y * 4 + q.x] + 0.5) / 16.0 + uHaze.w);
  vec3 vr = viewRay(vUv);
  vec3 dir = normalize(mat3(uCamWorld) * vr);
  bool mapped = uDepthInfo.x < 0.5;
  float d = mapped ? -1.0 : sceneDist(vUv, vr);
  float sky = d < 0.0 ? 1.0 : 0.0;
  float reach = d < 0.0 ? ${REACH}.0 : min(d, ${REACH}.0);
  float sum = 0.0, all_ = 0.0, beam = 0.0, thick = 0.0, start = 0.0;
  // Frame across the sun's rays, for streaks that run along them.
  vec3 ax = normalize(cross(uAlong, vec3(0.0, 1.0, 0.0)) + vec3(1e-4, 0.0, 0.0));
  vec3 ay = cross(ax, uAlong);
  bool beams = uContrast > 0.01;
  float c = dot(dir, clSun.xyz);
  // 1 looking into the sun, 0 from the side, where beams are softer and weaker.
  float facing = smoothstep(0.9, 0.97, mix(dot(-uCamWorld[2].xyz, clSun.xyz), c, 0.1));
  // At low sun spend the steps nearer the camera, where beams are resolved.
  float span = beams && !mapped ? min(reach, mix(${REACH}.0, 1100.0, uContrast)) : reach;
  for (int i = 0; i < ${N}; i++) {
    float f = float(i + 1) / ${N}.0;
    float end = mix(f * f, f, 0.5) * span;
    float len = end - start;
    vec3 p = uEye + dir * mix(start, end, dither);
    vec4 m = clMapAt(p.xz);
    if (mapped && m.r > p.y) {
      // Without scene depth the height map itself stops the ray.
      reach = max(mix(start, end, 0.5), 1.0);
      break;
    }
    float y = max(p.y - m.b, 0.0);
    // Street haze is weighted toward the near field, where shafts between buildings read.
    float dens = uHaze.x * exp(y / -90.0) * mix(2.2, 0.7, smoothstep(150.0, 1200.0, start))
      + uHaze.y * exp(max(p.y, 0.0) / -900.0) * (1.0 - sky);
    float lit = smoothstep(m.g - 1.5, m.g + 1.5, p.y + 1.5);
    thick += dens * len;
    float seg = dens * len * exp(-thick);
    sum += seg * lit;
    all_ += seg;
    if (beams && lit > 0.0) {
      vec3 gapAt = textureLod(uGaps, (p.xz - clNear.xy) * clNear.z, 0.0).rgb;
      vec2 top = gapAt.rg;
      vec2 g = top - p.y;
      // Shallow gaps between low roofs would only lay a sheet of light over them.
      vec2 deep = smoothstep(vec2(4.0, 12.0), vec2(18.0, 45.0), top - max(m.g, m.r));
      vec2 inside = smoothstep(mix(vec2(-4.0, -10.0), vec2(-2.0, -6.0), facing), mix(vec2(14.0, 32.0), vec2(8.0, 24.0), facing), g) * deep;
      float gap = mix(mix(inside.x, inside.y, 0.3), max(inside.x, inside.y * 0.4), facing) * mix(0.15, 1.0, gapAt.b);
      if (gap > 0.0) {
        vec2 c2 = vec2(dot(p, ax), dot(p, ay));
        float streak = mix(noise(c2 / vec2(23.0, 40.0) + 7.3), noise(c2 / vec2(7.0, 16.0)), mix(0.35, 0.65, facing));
        streak = mix(mix(0.4, 0.2, facing), mix(1.7, 1.9, facing), smoothstep(mix(0.3, 0.36, facing), mix(0.76, 0.72, facing), streak));
        float fall = exp(-start / 500.0) * (1.0 - smoothstep(500.0, 1000.0, start)) * smoothstep(0.0, 25.0, start + len * 0.5) * exp(y / -260.0);
        beam += gap * lit * len * streak * fall;
      }
    }
    start = end;
  }
  float phase = mix(hg(c, 0.7), 1.0 / (4.0 * 3.14159265), 0.35);
  float v = sum * phase;
  // Soft shoulder, for engines whose own fog already carries some of this glow.
  v /= 1.0 + v * uHaze.z;
  float dark = 0.0, ray = 0.0;
  if (beams) {
    // At low sun, hold back even haze and bring out the beams between buildings.
    float lobe = 0.5 + 0.6 * smoothstep(-0.3, 0.9, c) + 0.3 * pow(max(c, 0.0), 8.0);
    // Seen from the side, beams scatter far less and stay off nearby facades.
    lobe *= mix(0.4 * smoothstep(110.0, 340.0, reach), 1.0, facing);
    float b = 1.0 - exp(-beam * uHaze.x * 12.0);
    v = mix(v, v * 0.15, uContrast);
    ray = b * lobe * uContrast;
    dark = (1.0 - exp(-(all_ - sum) * 5.0)) * uContrast * (1.0 - b) * (1.0 - sky);
  }
  #ifdef CL_FOG_TEX
    float clearAir = 1.0 - clamp(textureLod(uFogTex, vUv, 0.0).a, 0.0, 1.0);
    v *= clearAir; dark *= clearAir; ray *= clearAir;
  #endif
  gl_FragColor = vec4(v, dark, ray, reach);
}`,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    // Broad average of the beam signal, so that only what stands out from its surroundings is kept.
    this.spread = new THREE.ShaderMaterial({
      uniforms: { uSrc: { value: this.a.texture } },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
precision highp float;
uniform highp sampler2D uSrc;
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy) * 8;
  ivec2 last = textureSize(uSrc, 0) - 1;
  vec2 sum = vec2(0.0);
  for (int y = 0; y < 4; y++) for (int x = 0; x < 4; x++) sum += texelFetch(uSrc, min(at + ivec2(x, y) * 2 + (y & 1), last), 0).gb;
  gl_FragColor = vec4(sum / 16.0, 0.0, 1.0);
}`,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    this.blur = new THREE.ShaderMaterial({
      uniforms: { uSrc: { value: this.a.texture }, uWide: { value: this.wide.texture }, uSunUv: { value: new THREE.Vector4() } },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
precision highp float;
uniform highp sampler2D uSrc;
uniform highp sampler2D uWide;
uniform vec4 uSunUv; // xy sun position in uv, z aspect, w 1 when beams are on
${ALIKE}
void main() {
  ivec2 at = ivec2(gl_FragCoord.xy);
  ivec2 size = textureSize(uSrc, 0);
  ivec2 last = size - 1;
  float own = texelFetch(uSrc, at, 0).a;
  vec4 sum = vec4(0.0);
  for (int y = -1; y <= 2; y++) for (int x = -1; x <= 2; x++) {
    vec4 o = texelFetch(uSrc, clamp(at + ivec2(x, y), ivec2(0), last), 0);
    float w = alike(own, o.a);
    sum += vec4(o.rgb * w, w);
  }
  vec3 c = sum.xyz / sum.w;
  if (uSunUv.w > 0.5) {
    // Average across the rays on screen: overlapping beams that add up to a veil cancel out.
    vec2 uv = gl_FragCoord.xy / vec2(size);
    vec2 asp = vec2(uSunUv.z, 1.0);
    vec2 rad = (uv - uSunUv.xy) * asp;
    vec2 side = normalize(vec2(-rad.y, rad.x) + 1e-5) / asp;
    vec2 avg = textureLod(uWide, uv, 0.0).rg;
    for (int i = 1; i <= 4; i++) {
      vec2 o = side * (0.025 * float(i));
      avg += textureLod(uWide, uv + o, 0.0).rg + textureLod(uWide, uv - o, 0.0).rg;
    }
    avg /= 9.0;
    float stand = max(c.z - avg.y * 0.95, 0.0);
    float ray = stand * 0.6 + c.z * 0.005;
    c.x += ray / (1.0 + ray * 5.5);
    float ground = own < ${REACH - 1}.0 ? 1.0 : 0.0;
    c.y = clamp(c.y * 0.5 + max(avg.y - c.z, 0.0) * 2.0 * ground, 0.0, 1.0);
  }
  gl_FragColor = vec4(c.xy, 0.0, own);
}`,
      depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    });
    this.comp = new THREE.ShaderMaterial({
      uniforms: { ...this.shared, uSrc: { value: this.b.texture }, uGain: { value: 1 }, uShade: { value: 0 } },
      vertexShader: FULLSCREEN_VERT,
      fragmentShader: /* glsl */ `
precision highp float;
varying vec2 vUv;
${VIEW_GLSL}
${ALIKE}
uniform highp sampler2D uSrc;
uniform vec3 uColor;
uniform float uGain;
uniform float uShade;
void main() {
  ivec2 size = textureSize(uSrc, 0);
  bool mapped = uDepthInfo.x < 0.5;
  float own = 0.0;
  if (!mapped) { float d = sceneDist(vUv, viewRay(vUv)); own = d < 0.0 ? ${REACH}.0 : min(d, ${REACH}.0); }
  vec2 at = vUv * vec2(size) - 0.5;
  ivec2 base = ivec2(floor(at));
  vec2 f = fract(at);
  vec3 sum = vec3(0.0);
  for (int y = 0; y <= 1; y++) for (int x = 0; x <= 1; x++) {
    vec4 o = texelFetch(uSrc, clamp(base + ivec2(x, y), ivec2(0), size - 1), 0);
    float w = ((x == 1 ? f.x : 1.0 - f.x) * (y == 1 ? f.y : 1.0 - f.y) + 0.001) * (mapped ? 1.0 : alike(own, o.a));
    sum += vec3(o.rg * w, w);
  }
  vec2 r = sum.xy / sum.z;
  // Shaded air dims the scene a little, which separates beams without adding veil.
  gl_FragColor = vec4(min(uColor * r.x, vec3(16.0)) * uGain, clamp(r.y * uShade * uGain, 0.0, 0.5));
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
      transparent: true, depthTest: false, depthWrite: false, fog: false,
      blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.mesh = new THREE.Mesh(g, this.comp);
    this.mesh.name = 'citylight-shafts';
    this.mesh.userData.noCityLight = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -1e6; // first of the transparent objects, so effects draw over it
    this.mesh.matrixAutoUpdate = false;
    this.mesh.raycast = () => {};
    this.mesh.visible = false;
    this.mesh.layers.mask = camera.layers.mask;
    this.hooked = typeof host?.addPostHook === 'function';
    if (this.hooked) {
      this.host = host;
      if (host.pipeline?.atmos?.tFog) this.march.defines.CL_FOG_TEX = 1;
      this.comp.transparent = false;
      this.comp.toneMapped = false;
      this.unhook = host.addPostHook('afterFog', (c: PostContext) => this.post(c));
    } else {
      this.mesh.onBeforeRender = (_r, _s, cam) => this.beforeDraw(cam);
      scene.add(this.mesh);
    }
  }
  private host: any;

  /** Called once per frame from update(). */
  sync() {
    this.active = this.enabled && this.density > 0 && this.color.r + this.color.g + this.color.b > 1e-3;
    this.mesh.visible = this.active && !this.hooked;
    if (!this.active) this.mode = 'off';
  }

  private prepare(pc: THREE.PerspectiveCamera, depth: THREE.Texture | null, w: number, h: number, frame = 0) {
    const r = this.renderer;
    this.shared.uDepth.value = depth;
    const mode = !depth ? 0 : this.hooked ? 1 : r.capabilities.logarithmicDepthBuffer ? 3 : (pc as any).reversedDepth ? 2 : 1;
    (this.shared.uDepthInfo.value as THREE.Vector4).set(mode, pc.far, 0, 0);
    (this.shared.uProjInv.value as THREE.Matrix4).copy(pc.projectionMatrixInverse);
    (this.shared.uCamWorld.value as THREE.Matrix4).copy(pc.matrixWorld);
    (this.shared.uEye.value as THREE.Vector3).setFromMatrixPosition(pc.matrixWorld);
    (this.march.uniforms.uHaze.value as THREE.Vector4).set(this.density, this.fogDensity, this.shoulder, (frame * 0.618034) % 1);
    this.march.uniforms.uContrast.value = this.contrast;
    if (this.contrast > 0.01 && this.gapVersion !== this.mapVersion) {
      this.gapVersion = this.mapVersion;
      const sd = this.sweptSun;
      (this.gapMat.uniforms.uAcross.value as THREE.Vector2).set(-sd.z, sd.x).normalize();
      const flat = Math.max(Math.hypot(sd.x, sd.z), 1e-3);
      (this.gapMat.uniforms.uToward.value as THREE.Vector3).set(sd.x / flat, sd.z / flat, sd.y / flat);
      (this.march.uniforms.uAlong.value as THREE.Vector3).copy(sd);
      this.runner.run(this.gapMat, this.gaps);
      if (shaderFailed(r, this.gapMat)) throw new Error('sun shaft gap shader failed');
    }
    this.comp.uniforms.uShade.value = this.shade;
    const lw = Math.max(8, Math.round(w * this.s.shaftScale)), lh = Math.max(8, Math.round(h * this.s.shaftScale));
    if (this.a.width !== lw || this.a.height !== lh) {
      this.a.setSize(lw, lh); this.b.setSize(lw, lh);
      this.wide.setSize(Math.ceil(lw / 8), Math.ceil(lh / 8));
    }
    // Where the rays converge on screen; with the sun behind, that is the opposite point.
    const v = this.sunView.copy(this.sweptSun).transformDirection(this.inv.copy(pc.matrixWorld).invert());
    const behind = v.z > 0;
    if (behind) v.negate();
    v.z = Math.min(v.z, -0.15);
    v.applyMatrix4(pc.projectionMatrix);
    (this.blur.uniforms.uSunUv.value as THREE.Vector4).set(v.x * 0.5 + 0.5, v.y * 0.5 + 0.5, lw / lh, this.contrast > 0.01 ? 1 : 0);
  }
  private sunView = new THREE.Vector3();
  private inv = new THREE.Matrix4();

  private check() {
    const r = this.renderer;
    if (shaderFailed(r, this.march) || shaderFailed(r, this.blur) || shaderFailed(r, this.spread) || shaderFailed(r, this.comp)) throw new Error('sun shaft shader failed');
  }

  private fail(e: unknown) {
    this.enabled = this.active = this.mesh.visible = false;
    this.mode = 'off';
    this.onError?.(e);
  }

  private post(c: PostContext) {
    if (!this.active || this.host.underwater) return;
    try {
      const depth = c.depth ?? this.host.depthTexture ?? null;
      const temporal = !!this.host.preset?.taa;
      this.prepare(c.camera, depth, c.width, c.height, temporal ? (c.frame % 64) : 0);
      this.march.uniforms.uFogTex.value = this.host.pipeline?.atmos?.tFog?.value ?? null;
      this.comp.uniforms.uGain.value = 1;
      c.pass(this.march, this.a);
      if (this.contrast > 0.01) c.pass(this.spread, this.wide);
      c.pass(this.blur, this.b);
      c.pass(this.comp, c.target);
      this.check();
      this.mode = 'post';
    } catch (e) { this.fail(e); }
  }

  private beforeDraw(cam: THREE.Camera) {
    const gain = this.comp.uniforms.uGain;
    gain.value = 0;
    this.comp.uniformsNeedUpdate = true;
    if (this.busy || cam !== this.camera || this.scene.overrideMaterial || !(cam as THREE.PerspectiveCamera).isPerspectiveCamera) return;
    this.busy = true;
    try {
      const r = this.renderer;
      const target = r.getRenderTarget();
      if (target && ((target as any).isWebGLCubeRenderTarget || (target as any).isWebGLArrayRenderTarget)) return;
      if (target) this.size.set(target.width, target.height); else r.getDrawingBufferSize(this.size);
      const w = this.size.x, h = this.size.y;
      const vp = r.getCurrentViewport(this.vp);
      if (Math.abs(vp.z - w) > 1 || Math.abs(vp.w - h) > 1) return; // sub-viewports are left alone
      const pc = cam as THREE.PerspectiveCamera;
      const depth = this.useDepth && (!target || target.depthBuffer) ? this.depth.capture(target, w, h) : null;
      this.prepare(pc, depth, w, h);
      this.runner.run(this.march, this.a);
      if (this.contrast > 0.01) this.runner.run(this.spread, this.wide);
      this.runner.run(this.blur, this.b);
      this.check();
      this.mode = depth ? 'depth' : 'heightmap';
      // Adding in display space overshoots, so ease off when drawing straight to the canvas.
      gain.value = target ? 1 : 0.6;
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy = false;
    }
  }

  dispose() {
    this.active = false;
    this.unhook?.();
    this.mesh.removeFromParent();
    this.mesh.geometry.dispose();
    this.a.dispose(); this.b.dispose(); this.wide.dispose(); this.spread.dispose();
    this.gaps.dispose(); this.gapMat.dispose();
    this.march.dispose(); this.blur.dispose(); this.comp.dispose();
    this.depth.dispose();
  }
}
