import * as THREE from 'three';
import type { SunLight } from 'three/addons/lights/SunLight.js';
import * as S from './shaders';
import { reportError } from '@/core/util';
import type { QualityPreset } from './quality';
import type { Fx } from './fx';
import type { SkyUniforms } from './sky';
import { installMaterialHooks, screenUniforms as SU, sharedTarget } from './inject';

type U = Record<string, THREE.IUniform>;
const u = <T>(value: T) => ({ value });
/** Context handed to external post hooks (e.g. src/citylight). */
export interface PostContext {
  renderer: THREE.WebGLRenderer;
  camera: THREE.PerspectiveCamera;
  /** HDR target being drawn into. Opaque alpha holds 2 + roughness for standard materials. */
  target: THREE.WebGLRenderTarget;
  /** Raw window depth in .r (R32F, standard 0..1 convention). */
  depth: THREE.Texture;
  width: number;
  height: number;
  frame: number;
  /** Draw a fullscreen material into a target. */
  pass(material: THREE.ShaderMaterial, target: THREE.WebGLRenderTarget | null): void;
}
export type PostStage = 'afterOpaque' | 'afterFog';
export type PostHook = (c: PostContext) => void;

interface ListItem { object: THREE.Object3D; material: THREE.Material }

const halton = (i: number, b: number) => { let f = 1, r = 0; while (i > 0) { f /= b; r += f * (i % b); i = Math.floor(i / b); } return r; };

export class Pipeline {
  private quad: THREE.Mesh;
  private qscene = new THREE.Scene();
  private qcam = new THREE.Camera();
  private targets: THREE.WebGLRenderTarget[] = [];
  private sceneRT!: THREE.WebGLRenderTarget;
  private depthRT!: THREE.WebGLRenderTarget;
  private ldrRT!: THREE.WebGLRenderTarget;
  private ldr2: THREE.WebGLRenderTarget | null = null;
  private aoA!: THREE.WebGLRenderTarget;
  private aoB!: THREE.WebGLRenderTarget;
  private ssrHist!: THREE.WebGLRenderTarget;
  private ssrOut!: THREE.WebGLRenderTarget;
  private hist: THREE.WebGLRenderTarget[] = [];
  private lumRT: THREE.WebGLRenderTarget;
  private adapt: THREE.WebGLRenderTarget[];
  private fogA!: THREE.WebGLRenderTarget;
  private fogB!: THREE.WebGLRenderTarget;
  private upRT: THREE.WebGLRenderTarget | null = null;
  private hooks: Record<PostStage, PostHook[]> = { afterOpaque: [], afterFog: [] };
  private post!: PostContext;
  private down: THREE.WebGLRenderTarget[] = [];
  private up: THREE.WebGLRenderTarget[] = [];
  private black: THREE.DataTexture;
  width = 1;
  height = 1;
  /** Tunables. */
  settings = { ao: 1, contact: 0.8, ssr: 1, motionBlur: 0.25, sharpen: 1, exposureKey: 0.1, adaptRange: [Math.log2(0.55), Math.log2(1.35)] };
  /** Optional external reflection source (premultiplied rgb + coverage) used where SSR misses. */
  fallbackReflections: THREE.Texture | null = null;
  wetness = 0;

  readonly common: U = {
    tDepth: u<THREE.Texture | null>(null), uNearFar: u(new THREE.Vector2()), uInvProj: u(new THREE.Matrix4()),
    uCamWorld: u(new THREE.Matrix4()), uCamPos: u(new THREE.Vector3()), uTexel: u(new THREE.Vector2()), uProj: u(new THREE.Matrix4()), uFrame: u(0),
    uPrevVP: u(new THREE.Matrix4()), uMover: u(new THREE.Vector4(0, -1e5, 0, 0)), uMoverDelta: u(new THREE.Vector3()), tAdapt: u<THREE.Texture | null>(null),
  };
  readonly fog: U;
  readonly atmos: U;
  readonly final: U;
  readonly bloomPre: U = { tSrc: u(null), tAdapt: this.common.tAdapt, uTexel: this.common.uTexel, uThreshold: u(1.2), uExposure: u(1) };
  private mats: Record<string, THREE.ShaderMaterial> = {};

  private mode: 0 | 1 | 2 = 0;
  private deferred = 0;
  private frame = 0;
  private reset = true;
  private prevVP = new THREE.Matrix4();
  private vp = new THREE.Matrix4();
  private prevCam = new THREE.Vector3();
  private prevMover = new THREE.Vector3();
  private v = new THREE.Vector3();
  private fwd = new THREE.Vector3();

  constructor(private r: THREE.WebGLRenderer, private scene: THREE.Scene, private cam: THREE.PerspectiveCamera, private q: QualityPreset, sky: SkyUniforms, noise: THREE.Texture, private fx: Fx, private sun: SunLight) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    this.quad = new THREE.Mesh(g);
    this.quad.frustumCulled = false;
    this.qscene.add(this.quad);
    this.black = new THREE.DataTexture(new Uint8Array([0, 0, 0, 0]), 1, 1);
    this.black.needsUpdate = true;
    this.black.clone = () => this.black;
    if (q.aoSlices) { this.aoA = sharedTarget(4, 4); this.ssrOut = sharedTarget(4, 4); }
    SU.cohScreen.value = this.aoA?.texture ?? this.black;
    SU.cohSSR.value = this.ssrOut?.texture ?? this.black;
    installMaterialHooks(...q.pcss);

    const C = this.common;
    this.fog = { ...C, tSky: u(null), uLightDir: u(new THREE.Vector3(0, 1, 0)), tNoise: u(noise), uBank: u(new THREE.Vector4(-3000, 220, 0.012, 0)), uTongue: u(new THREE.Vector4(-3400, 1200, 3000, 0)), uWind: u(new THREE.Vector2()), uFogLit: u(new THREE.Color()), uFogAmb: u(new THREE.Color()), uTime: u(0) };
    this.atmos = { ...C, tFog: u(this.black), tSky: this.fog.tSky, uFog: u(new THREE.Vector4(0.00024, 900, 0, 200)), uHazeColor: sky.uHazeColor, uUnder: u(0),
      uLightPos: u(Array.from({ length: 8 }, () => new THREE.Vector4())), uLightCol: u(Array.from({ length: 8 }, () => new THREE.Vector3())), uLights: u(0), uAirGlow: u(0.01) };
    this.final = {
      ...C, tSrc: u(null), tBloom: u(null), tNoise: u(noise), uExposure: u(1), uBloom: u(0.24), uAspect: u(1), uTime: u(0), uMotionBlur: u(0),
      uChroma: u(0), uSpeed: u(0), uDesat: u(0), uHurt: u(0), uVignette: u(0.12), uFlash: u(new THREE.Vector4()), uTintFx: u(new THREE.Vector4()),
      uSunScreen: u(new THREE.Vector4()), uSunCol: u(new THREE.Color()),
      uBalance: u(new THREE.Vector3(1, 1, 1)), uGrade: u(new THREE.Vector2(1.32, 1.1)),
      uWaveA: u(fx.waveA), uWaveB: u(fx.waveB), uWaves: u(0),
    };
    const mk = (name: string, frag: string, uniforms: U, defines: Record<string, number> = {}) =>
      (this.mats[name] = new THREE.ShaderMaterial({ name, vertexShader: S.VERT, fragmentShader: frag, uniforms, defines, depthTest: false, depthWrite: false }));
    mk('depth', S.COPY_DEPTH, { tDepth: u(null) });
    mk('copy', S.COPY, { tSrc: u(null), tFallback: u(this.black) });
    if (q.aoSlices) {
      mk('ao', S.AO, { ...C, uProjScale: u(1), uSunView: u(new THREE.Vector3()) }, { AO_SLICES: q.aoSlices, AO_STEPS: q.aoSteps, CS_STEPS: q.contactSteps });
      mk('aoBlur', S.AO_BLUR, { tAO: u(null), uDir: u(new THREE.Vector2()) });
    }
    if (q.ssrSteps && q.aoSlices) mk('ssr', S.SSR, { ...C, tColor: u(null), tHist: u(null), uReproj: u(new THREE.Matrix4()) }, { SSR_STEPS: q.ssrSteps });
    mk('fog', S.FOG, this.fog, { FOG_STEPS: q.fogSteps });
    mk('blur', S.BLUR4, { tSrc: u(null), uTexel: u(new THREE.Vector2()) });
    const a = mk('atmos', S.ATMOS, this.atmos);
    a.blending = THREE.CustomBlending;
    a.blendSrc = THREE.OneFactor;
    a.blendDst = THREE.OneMinusSrcAlphaFactor;
    a.blendSrcAlpha = THREE.ZeroFactor;
    a.blendDstAlpha = THREE.OneFactor;
    if (q.taa) mk('taa', S.TAA, { ...C, uInvProjU: u(new THREE.Matrix4()), tSrc: u(null), tHist: u(null), uReset: u(1) });
    else mk('resolve', S.RESOLVE, { tSrc: u(null) });
    const small = (n: number) => new THREE.WebGLRenderTarget(n, n, { type: THREE.HalfFloatType, depthBuffer: false });
    this.lumRT = small(16);
    this.adapt = [small(1), small(1)];
    mk('lum', S.LUM, { tSrc: u(null), uExposure: this.bloomPre.uExposure });
    mk('adapt', S.ADAPT, { tLum: u(this.lumRT.texture), tPrev: u(null), uAdapt: u(new THREE.Vector4()) });
    mk('pre', S.BLOOM_PRE, this.bloomPre);
    mk('down', S.BLOOM_DOWN, { tSrc: u(null), uTexel: u(new THREE.Vector2()) });
    mk('up', S.BLOOM_UP, { tSrc: u(null), tBase: u(null), uTexel: u(new THREE.Vector2()), uMix: u(0.65) });
    mk('final', S.FINAL, this.final, q.motionBlur ? { MOTION_BLUR: 1 } : {});
    mk('fxaa', S.FXAA, { tSrc: u(null), uTexel: C.uTexel, uSharpen: u(0) });
    mk('easu', S.EASU, { tSrc: u(null), uInSize: u(new THREE.Vector2()) });
    mk('rcas', S.RCAS, { tSrc: u(null), uSharpen: u(0.8) });
    this.hookRenderLists();
  }

  /**
   * Effects that don't write depth are drawn after fog, otherwise a fireball
   * in front of the sky would be fogged as if it were kilometres away.
   */
  private hookRenderLists() {
    const lists = this.r.renderLists as any;
    const get = lists.get.bind(lists);
    const hooked = new WeakSet<object>();
    lists.get = (scene: THREE.Object3D, depth: number) => {
      const list = get(scene, depth);
      if (scene === this.scene && depth === 0 && !hooked.has(list)) {
        hooked.add(list);
        const finish = list.finish;
        list.finish = () => {
          finish();
          if (this.mode === 0) return;
          const tr: ListItem[] = list.transparent;
          let n = 0;
          for (let i = 0; i < tr.length; i++) {
            const it = tr[i];
            const late = isLate(it);
            if (late && this.mode === 1) this.deferred++;
            if (late === (this.mode === 2)) tr[n++] = it;
          }
          tr.length = n;
          if (this.mode === 2) { list.opaque.length = 0; list.transmissive.length = 0; }
        };
      }
      return list;
    };
  }

  addHook(stage: PostStage, fn: PostHook) {
    this.hooks[stage] = [...this.hooks[stage], fn];
    return () => { this.hooks[stage] = this.hooks[stage].filter((h) => h !== fn); };
  }
  get depthTexture() { return this.depthRT.texture; }
  private runHooks(stage: PostStage) {
    for (const h of this.hooks[stage]) {
      this.r.setRenderTarget(this.sceneRT);
      try { h(this.post); } catch (err) { reportError(`post hook ${stage}`, err); }
      this.r.autoClear = false;
    }
  }

  setSize(w: number, h: number, outW = w, outH = h) {
    this.width = w; this.height = h;
    for (const t of this.targets) t.dispose();
    this.targets = [];
    const rt = (s: number, o: THREE.RenderTargetOptions = {}) => {
      const t = new THREE.WebGLRenderTarget(Math.max(1, Math.floor(w * s)), Math.max(1, Math.floor(h * s)), { type: THREE.HalfFloatType, depthBuffer: false, ...o });
      this.targets.push(t);
      return t;
    };
    const depthTexture = new THREE.DepthTexture(w, h, THREE.FloatType);
    this.sceneRT = rt(1, { depthBuffer: true, depthTexture });
    this.depthRT = rt(1, { type: THREE.FloatType, format: THREE.RedFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter });
    this.ldrRT = rt(1, { type: THREE.UnsignedByteType });
    if (this.mats.ao) { this.aoB = rt(0.5); this.aoA.setSize(this.aoB.width, this.aoB.height); }
    if (this.mats.ssr) { this.ssrHist = rt(0.5); this.ssrOut.setSize(this.ssrHist.width, this.ssrHist.height); }
    this.hist = this.mats.taa ? [rt(1), rt(1)] : [rt(1)];
    const fs = this.q.fogSteps > 16 ? 0.5 : 0.35;
    this.fogA = rt(fs); this.fogB = rt(fs);
    this.ldr2 = this.q.taa ? null : rt(1, { type: THREE.UnsignedByteType });
    this.upRT = null;
    if (outW > w * 1.05) { this.upRT = new THREE.WebGLRenderTarget(outW, outH, { depthBuffer: false }); this.targets.push(this.upRT); }
    this.mats.easu.uniforms.uInSize.value.set(w, h);
    this.post = { renderer: this.r, camera: this.cam, target: this.sceneRT, depth: this.depthRT.texture, width: w, height: h, frame: 0, pass: (m, t) => this.draw(m, t) };
    this.down = []; this.up = [];
    for (let i = 0; i < this.q.bloomLevels; i++) { this.down.push(rt(0.5 / (1 << i))); this.up.push(rt(0.5 / (1 << i))); }
    this.common.tDepth.value = this.depthRT.texture;
    this.common.uTexel.value.set(1 / w, 1 / h);
    this.mats.depth.uniforms.tDepth.value = depthTexture;
    this.final.uAspect.value = w / h;
    this.reset = true;
  }

  /** Drop temporal history, e.g. after a camera cut. */
  cut() { this.reset = true; }

  setMover(p: THREE.Vector3, radius: number, height: number) {
    this.v.set(p.x, p.y + height * 0.55, p.z);
    this.common.uMoverDelta.value.subVectors(this.v, this.prevMover);
    if (this.common.uMoverDelta.value.length() > 20) this.common.uMoverDelta.value.set(0, 0, 0);
    this.prevMover.copy(this.v);
    this.common.uMover.value.set(this.v.x, this.v.y, this.v.z, Math.max(radius * 1.6, height * 0.33));
  }

  private pass(name: string, target: THREE.WebGLRenderTarget | null) { this.draw(this.mats[name], target); }
  private draw(m: THREE.Material, target: THREE.WebGLRenderTarget | null) {
    this.quad.material = m;
    this.r.setRenderTarget(target);
    this.r.render(this.qscene, this.qcam);
  }
  private blur(src: THREE.WebGLRenderTarget, dst: THREE.WebGLRenderTarget) {
    const bl = this.mats.blur.uniforms;
    bl.tSrc.value = src.texture; bl.uTexel.value.set(1 / src.width, 1 / src.height);
    this.pass('blur', dst);
  }

  render(time: number, lightDir: THREE.Vector3, flare: number, realDt: number) {
    const { r, scene, cam, common: C, settings: st } = this;
    r.autoClear = false;
    r.info.reset();
    const fi = this.frame++;
    const ping = fi & 1;
    C.uFrame.value = this.q.taa ? fi % 64 : 0;

    const camPos: THREE.Vector3 = C.uCamPos.value.setFromMatrixPosition(cam.matrixWorld);
    if (camPos.distanceTo(this.prevCam) > 30) this.reset = true;
    this.prevCam.copy(camPos);
    this.vp.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse);
    C.uPrevVP.value.copy(this.reset ? this.vp : this.prevVP);

    // Feed last frame's screen-space lighting to materials.
    const screen = !!this.mats.ao;
    SU.cohReproj.value.multiplyMatrices(this.prevVP, cam.matrixWorld);
    const live = screen && !this.reset;
    SU.cohParams.value.set(screen ? 1 : 0, live ? st.ao : 0, live ? st.contact : 0, live && this.mats.ssr ? st.ssr : 0);
    SU.cohParams2.value.x = this.q.taa ? (fi * 0.618034) % 1 : 0;
    SU.cohParams2.value.y = this.wetness;

    const e = cam.projectionMatrix.elements;
    const e8 = e[8], e9 = e[9];
    if (this.q.taa) {
      const k = (fi % 8) + 1;
      e[8] += ((halton(k, 2) - 0.5) * 2) / this.width;
      e[9] += ((halton(k, 3) - 0.5) * 2) / this.height;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }

    try {
      r.setRenderTarget(this.sceneRT);
      r.setClearColor(0x000000, 1);
      r.clear(true, true, false);
      this.mode = 1;
      this.deferred = 0;
      r.render(scene, cam);
      this.mode = 0;

      C.uNearFar.value.set(cam.near, cam.far);
      C.uProj.value.copy(cam.projectionMatrix);
      C.uInvProj.value.copy(cam.projectionMatrixInverse);
      C.uCamWorld.value.copy(cam.matrixWorld);
      this.pass('depth', this.depthRT);
      this.post.frame = fi;

      if (screen) {
        const ao = this.mats.ao.uniforms;
        ao.uProjScale.value = e[5] * 0.5;
        ao.uSunView.value.copy(this.sun.position).transformDirection(cam.matrixWorldInverse);
        this.pass('ao', this.aoA);
        const b = this.mats.aoBlur.uniforms;
        b.tAO.value = this.aoA.texture; b.uDir.value.set(1 / this.aoA.width, 0);
        this.pass('aoBlur', this.aoB);
        b.tAO.value = this.aoB.texture; b.uDir.value.set(0, 1 / this.aoA.height);
        this.pass('aoBlur', this.aoA);
      }
      if (this.mats.ssr) {
        const s = this.mats.ssr.uniforms;
        s.tColor.value = this.sceneRT.texture;
        s.tHist.value = this.reset ? this.black : this.ssrOut.texture;
        s.uReproj.value.copy(SU.cohReproj.value);
        this.pass('ssr', this.ssrHist);
        this.mats.copy.uniforms.tSrc.value = this.ssrHist.texture;
        this.mats.copy.uniforms.tFallback.value = this.fallbackReflections ?? this.black;
        this.pass('copy', this.ssrOut);
      }

      this.runHooks('afterOpaque');
      this.fog.uTime.value = time;
      this.pass('fog', this.fogA);
      this.blur(this.fogA, this.fogB);
      this.atmos.tFog.value = this.fogB.texture;
      this.pass('atmos', this.sceneRT);
      this.runHooks('afterFog');

      if (this.deferred > 0) {
        const bg = scene.background, auto = scene.matrixWorldAutoUpdate, au = r.shadowMap.autoUpdate;
        scene.background = null;
        scene.matrixWorldAutoUpdate = false;
        r.shadowMap.autoUpdate = false;
        this.mode = 2;
        try { r.render(scene, cam); } finally {
          scene.background = bg; scene.matrixWorldAutoUpdate = auto; r.shadowMap.autoUpdate = au;
        }
      }
    } finally {
      this.mode = 0;
      SU.cohParams.value.x = 0;
      e[8] = e8; e[9] = e9;
      cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();
    }

    let out: THREE.WebGLRenderTarget;
    if (this.mats.taa) {
      const t = this.mats.taa.uniforms;
      t.uInvProjU.value.copy(cam.projectionMatrixInverse);
      t.tSrc.value = this.sceneRT.texture; t.tHist.value = this.hist[ping ^ 1].texture; t.uReset.value = this.reset ? 1 : 0;
      out = this.hist[ping];
      this.pass('taa', out);
    } else {
      this.mats.resolve.uniforms.tSrc.value = this.sceneRT.texture;
      out = this.hist[0];
      this.pass('resolve', out);
    }

    this.mats.lum.uniforms.tSrc.value = out.texture;
    this.pass('lum', this.lumRT);
    const ad = this.mats.adapt.uniforms;
    ad.tPrev.value = this.adapt[ping ^ 1].texture;
    ad.uAdapt.value.set(st.exposureKey, st.adaptRange[0], st.adaptRange[1], fi < 3 || this.snapExposure ? 1 : 1 - Math.exp(-Math.max(realDt, 0.001) / 0.6));
    this.snapExposure = false;
    this.pass('adapt', this.adapt[ping]);
    C.tAdapt.value = this.adapt[ping].texture;

    this.bloomPre.tSrc.value = out.texture;
    this.pass('pre', this.down[0]);
    const d = this.mats.down.uniforms;
    for (let i = 1; i < this.down.length; i++) {
      const s = this.down[i - 1];
      d.tSrc.value = s.texture; d.uTexel.value.set(1 / s.width, 1 / s.height);
      this.pass('down', this.down[i]);
    }
    const upU = this.mats.up.uniforms;
    let src = this.down[this.down.length - 1];
    for (let i = this.down.length - 2; i >= 0; i--) {
      upU.tSrc.value = src.texture; upU.tBase.value = this.down[i].texture; upU.uTexel.value.set(1 / src.width, 1 / src.height);
      this.pass('up', this.up[i]);
      src = this.up[i];
    }

    const f = this.final, fx = this.fx;
    fx.project(cam);
    f.tSrc.value = out.texture;
    f.tBloom.value = src.texture;
    f.uTime.value = time;
    f.uMotionBlur.value = this.reset ? 0 : st.motionBlur * Math.min(1, 1 / 60 / Math.max(realDt, 1e-3));
    f.uChroma.value = fx.chromaP.value;
    f.uSpeed.value = fx.speed;
    f.uDesat.value = fx.desatP.value;
    f.uHurt.value = fx.hurt;
    f.uWaves.value = fx.waveCount;
    cam.getWorldDirection(this.fwd);
    this.v.copy(camPos).addScaledVector(lightDir, 1000).project(cam);
    const onScreen = this.fwd.dot(lightDir) > 0 ? 1 - THREE.MathUtils.smoothstep(Math.max(Math.abs(this.v.x), Math.abs(this.v.y)), 0.9, 1.0) : 0;
    f.uSunScreen.value.set(this.v.x * 0.5 + 0.5, this.v.y * 0.5 + 0.5, onScreen * flare, 0);
    const fc = fx.flashColor.clone().convertLinearToSRGB();
    f.uFlash.value.set(fc.r, fc.g, fc.b, fx.flashP.value);
    f.uTintFx.value.set(fx.tintColor.r, fx.tintColor.g, fx.tintColor.b, fx.tintP.value);
    this.pass('final', this.ldrRT);
    let ldr = this.ldrRT;
    if (this.ldr2) { this.mats.fxaa.uniforms.tSrc.value = ldr.texture; this.pass('fxaa', this.ldr2); ldr = this.ldr2; }
    if (this.upRT) { this.mats.easu.uniforms.tSrc.value = ldr.texture; this.pass('easu', this.upRT); ldr = this.upRT; }
    this.mats.rcas.uniforms.tSrc.value = ldr.texture;
    this.mats.rcas.uniforms.uSharpen.value = st.sharpen;
    this.pass('rcas', null);

    this.prevVP.copy(this.vp);
    this.reset = false;
  }
  snapExposure = false;
}

function isLate(it: ListItem) {
  const flag = it.object.userData.fogged;
  if (flag !== undefined) return !flag;
  const m = it.material;
  return !m.depthWrite || m.blending === THREE.AdditiveBlending;
}
