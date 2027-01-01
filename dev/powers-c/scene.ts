import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { Quality, RenderSystem, ScreenFx } from '@/contracts';

let seed = 11;
/** Cheaper capture settings for software rendering. */
const FAST = new URLSearchParams(location.search).has('fast');
export const srnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
export const WATER_X = 30;
export const GRASS = { x0: -44, x1: -16, z0: -40, z1: 10 };

export interface Assets { env: THREE.DataTexture; tex: Record<string, THREE.Texture>; models: Record<string, THREE.Group>; clips: Record<string, THREE.AnimationClip> }
export async function loadAssets(): Promise<Assets> {
  const base = './assets/';
  const tl = new THREE.TextureLoader(), gl = new GLTFLoader();
  const tex: Assets['tex'] = {}, models: Assets['models'] = {}, clips: Assets['clips'] = {};
  const names = ['asphalt_c', 'asphalt_n', 'asphalt_arm', 'grass_c', 'grass_n', 'grass_arm', 'concrete_c', 'concrete_n', 'concrete_r'];
  const [env] = await Promise.all([
    new HDRLoader().setDataType(THREE.FloatType).loadAsync(base + 'env.hdr'),
    ...names.map(async (n) => { const t = await tl.loadAsync(base + n + '.jpg'); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8; if (n.endsWith('_c')) t.colorSpace = THREE.SRGBColorSpace; tex[n] = t; }),
    tl.loadAsync(import.meta.env.BASE_URL + 'powers/c/noise.png').then((t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; tex.noise = t; }),
    ...['barrier', 'crate', 'barrel', 'bin', 'car', 'lamp', 'hydrant'].map(async (n) => { models[n] = (await gl.loadAsync(base + n + '.glb')).scene; }),
    ...['hero', 'dummy', 'anims'].map(async (n) => { const g = await gl.loadAsync(base + n + '.glb'); models[n] = g.scene; for (const c of g.animations) if (n !== 'dummy' || !clips[c.name]) clips[c.name] = c; }),
  ]);
  return { env, tex, models, clips };
}

export function buildRender(quality: Quality, w: number, h: number, A: Assets) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setSize(w, h); renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = quality !== 'low'; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(50, w / h, 0.1, 5000);

  // find and clamp the sun in the HDRI
  const img = A.env.image as { width: number; height: number; data: Float32Array };
  const d = img.data; let best = 0, bi = 0; const hor = new THREE.Color(0, 0, 0); let hn = 0;
  const smp: number[] = [];
  for (let i = 0; i < d.length; i += 4) { const l = d[i] + d[i + 1] + d[i + 2]; if (l > best) { best = l; bi = i / 4; } }
  for (let i = 0; i < d.length / 2; i += 4 * 13) smp.push((d[i] + d[i + 1] + d[i + 2]) / 3);
  smp.sort((a, b) => a - b);
  const EXPO = 0.13 / smp[smp.length >> 1];
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    const i = (y * img.width + x) * 4, l = Math.max(d[i], d[i + 1], d[i + 2]), k = Math.min(1, 6 / (l * EXPO + 1e-6)) * EXPO;
    d[i] *= k; d[i + 1] *= k; d[i + 2] *= k;
    if (y === Math.floor(img.height * 0.47) && x % 8 === 0) { hor.r += d[i]; hor.g += d[i + 1]; hor.b += d[i + 2]; hn++; }
  }
  hor.multiplyScalar(1 / hn);
  const half = new Uint16Array(d.length); for (let i = 0; i < d.length; i++) half[i] = THREE.DataUtils.toHalfFloat(d[i]);
  const env = new THREE.DataTexture(half, img.width, img.height, THREE.RGBAFormat, THREE.HalfFloatType);
  env.mapping = THREE.EquirectangularReflectionMapping; env.colorSpace = THREE.LinearSRGBColorSpace; env.flipY = true; env.minFilter = env.magFilter = THREE.LinearFilter; env.generateMipmaps = false; env.needsUpdate = true;
  const u = ((bi % img.width) + 0.5) / img.width, v = 1 - (Math.floor(bi / img.width) + 0.5) / img.height;
  const phi = (u - 0.5) * Math.PI * 2, el = Math.max(0.12, (v - 0.5) * Math.PI);
  const raw = new THREE.Vector3(Math.cos(phi) * Math.cos(el), Math.sin(el), Math.sin(phi) * Math.cos(el));
  // rotate so the sun sits ahead-left of the default view
  const want = Math.atan2(-0.95, -0.3), have = Math.atan2(raw.x, raw.z), rotY = want - have;
  const dir = raw.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY);
  scene.background = env; scene.environment = env; scene.environmentIntensity = 1.0;
  scene.backgroundRotation.y = rotY; scene.environmentRotation.y = rotY;

  const sun = new THREE.DirectionalLight(0xffc890, 2.2);
  sun.position.copy(dir).multiplyScalar(150); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  Object.assign(sun.shadow.camera, { left: -60, right: 60, top: 60, bottom: -60, near: 10, far: 400 });
  sun.shadow.normalBias = 0.04; sun.shadow.bias = -0.0004; sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const fog = new THREE.FogExp2(hor.clone(), 0.0022); scene.fog = fog;

  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: quality === 'low' || FAST ? 0 : 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const pre = new ShaderPass({ uniforms: { tDiffuse: { value: null } }, vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: 'uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb; c=min(max(c,vec3(0.)),vec3(30.)); gl_FragColor=vec4(c,1.);}' });
  composer.addPass(pre);
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.22, 0.5, 1.6));
  const post = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uFlash: { value: new THREE.Vector4(0, 0, 0, 0) }, uTint: { value: new THREE.Vector4(0, 0, 0, 0) }, uShock: { value: new THREE.Vector4(0, 0, 0, 0) }, uShockR: { value: 0 }, uCA: { value: 0 }, uDesat: { value: 0 }, uAspect: { value: w / h }, uSpeed: { value: 0 }, uT: { value: 0 } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec4 uFlash,uTint,uShock; uniform float uShockR,uCA,uDesat,uAspect,uSpeed,uT; varying vec2 vUv;
    void main(){ vec2 uv=vUv; vec2 d=(uv-uShock.xy)*vec2(uAspect,1.); float l=max(length(d),0.001); float q=clamp((l-uShockR)*14.,-8.,8.);
      uv-=d/l*exp(-q*q)*uShock.z*0.02;
      vec2 c=uv-0.5; float ca=uCA*0.008+0.001;
      vec3 col=vec3(texture2D(tDiffuse,uv+c*ca).r,texture2D(tDiffuse,uv).g,texture2D(tDiffuse,uv-c*ca).b);
      float g=dot(col,vec3(.3,.59,.11)); col=mix(col,vec3(g),uDesat);
      col=mix(col,col*uTint.rgb*1.5,uTint.a); col+=uFlash.rgb*uFlash.a;
      col*=1.-dot(c,c)*0.6; gl_FragColor=vec4(col,1.);}`,
  });
  composer.addPass(post); composer.addPass(new OutputPass());
  composer.addPass(new ShaderPass({ uniforms: { tDiffuse: { value: null }, uT: { value: 0 } }, vertexShader: pre.material.vertexShader,
    fragmentShader: `uniform sampler2D tDiffuse; uniform float uT; varying vec2 vUv; void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb; float g=dot(c,vec3(.3,.59,.11));
      c=mix(c, c*c*(3.-2.*c), 0.25); c+=mix(vec3(-.01,0.,.015),vec3(.015,.005,-.01),g);
      float n=fract(sin(dot(gl_FragCoord.xy+fract(uT)*91.,vec2(12.9898,78.233)))*43758.5453); gl_FragColor=vec4(c+(n-.5)*0.025,1.);}` }));

  const timed: { t: number; d: number; f: (k: number, t: number) => void }[] = [];
  const add = (d: number, f: (k: number, t: number) => void) => timed.push({ t: 0, d: Math.max(0.01, d), f });
  const pu = post.uniforms; const tmp = new THREE.Vector3();
  const state = { timeScale: 1, stop: 0, stopScale: 1 };
  const fx: ScreenFx = {
    flash: (c, s, d) => { const k = new THREE.Color(c); add(d, (q) => pu.uFlash.value.set(k.r, k.g, k.b, s * q * 0.4)); },
    shockwave: (p, s, d, r = 20) => { tmp.copy(p).project(camera); if (tmp.z > 1) return; const x = tmp.x * 0.5 + 0.5, y = tmp.y * 0.5 + 0.5; const R = Math.min(1.2, r / Math.max(5, camera.position.distanceTo(p))); add(d, (q, t) => { pu.uShock.value.set(x, y, s * q, 0); pu.uShockR.value = t * R; }); },
    chromatic: (s, d) => add(d, (q) => (pu.uCA.value = s * q)),
    speedLines: (s) => (pu.uSpeed.value = s),
    desaturate: (a, d) => add(d, (q) => (pu.uDesat.value = a * Math.min(1, q * 3))),
    tint: (c, a, d) => { const k = new THREE.Color(c); add(d, (q) => pu.uTint.value.set(k.r, k.g, k.b, a * Math.min(1, q * 2))); },
    hitStop: (d, s = 0.05) => { state.stop = d; state.stopScale = s; },
    slowMo: (s, d) => { state.stop = d; state.stopScale = s; },
  };
  const lights = Array.from({ length: quality === 'low' ? 2 : 6 }, () => { const l = new THREE.PointLight(0xffffff, 0, 10, 2); scene.add(l); return { l, t: 0, d: 0, i: 0, busy: false }; });
  let storm = 0, stormT = 0;
  const render: RenderSystem = {
    renderer, scene, fx,
    light(p, c, i, range, d) {
      const s = lights.find((q) => !q.busy) ?? lights.reduce((a, b) => (a.l.intensity < b.l.intensity ? a : b));
      s.l.position.copy(p); s.l.color.set(c); s.l.distance = range * 1.5; i *= range * range * 0.05; s.i = i; s.l.intensity = i; s.t = 0; s.d = d; s.busy = true;
      return { position: s.l.position, get intensity() { return s.i; }, set intensity(v) { s.i = v; }, release() { s.busy = false; s.l.intensity = 0; } };
    },
    timeOfDay: 18.5, setTimeOfDay() {}, sunDirection: dir,
    setWeather(wx) { stormT = Math.max(wx.storm ?? 0, wx.overcast ?? 0, (wx.fog ?? 0) * 0.6); },
    uniforms: { time: { value: 0 }, night: { value: 0.3 }, fogColor: { value: fog.color }, sunDir: { value: dir }, sunColor: { value: new THREE.Color(1, 0.78, 0.55) } },
  };
  const depthRT = new THREE.WebGLRenderTarget(w, h, { depthTexture: new THREE.DepthTexture(w, h, THREE.FloatType) });
  (render as RenderSystem & { depthTexture: THREE.Texture }).depthTexture = depthRT.depthTexture!;
  const base = fog.color.clone(), dark = new THREE.Color(0.08, 0.09, 0.11);
  return {
    renderer, scene, camera, render, state, composer,
    update(dt: number, real: number) {
      render.uniforms.time.value += dt; pu.uT.value += real;
      if (state.stop > 0) { state.stop -= real; state.timeScale = state.stopScale; } else state.timeScale = 1;
      for (let i = timed.length - 1; i >= 0; i--) { const q = timed[i]; q.t += real; const t = Math.min(1, q.t / q.d); q.f(1 - t, t); if (t >= 1) timed.splice(i, 1); }
      for (const s of lights) if (s.busy) { s.t += dt; if (s.t >= s.d) { s.busy = false; s.l.intensity = 0; } else s.l.intensity = s.i * (isFinite(s.d) ? (1 - s.t / s.d) ** 1.5 : 1) * (0.9 + Math.random() * 0.2); }
      storm += (stormT - storm) * Math.min(1, dt * 2);
      sun.intensity = 2.2 * (1 - storm * 0.8); scene.environmentIntensity = 1 - storm * 0.5; scene.backgroundIntensity = 1 - storm * 0.6;
      fog.color.copy(base).lerp(dark, storm); fog.density = 0.0022 + storm * 0.006;
    },
    draw() {
      // Depth prepass of opaque geometry, exposed like the engine's render.depthTexture.
      const fxr = scene.getObjectByName('powersC.fx'), bg = scene.background, hidden: THREE.Object3D[] = [];
      if (fxr) for (const c of fxr.children) if (c.visible && !(c as THREE.InstancedMesh).isInstancedMesh) { c.visible = false; hidden.push(c); }
      scene.background = null; renderer.shadowMap.autoUpdate = false;
      renderer.setRenderTarget(depthRT); renderer.render(scene, camera); renderer.setRenderTarget(null);
      scene.background = bg; renderer.shadowMap.autoUpdate = true;
      for (const c of hidden) c.visible = true;
      composer.render();
    },
  };
}

export function pbr(A: Assets, n: string, rx: number, ry = rx, extra: THREE.MeshStandardMaterialParameters = {}) {
  const c = (k: string) => { const t = A.tex[n + '_' + k]; if (!t) return null; const o = t.clone(); o.repeat.set(rx, ry); o.needsUpdate = true; return o; };
  const arm = c('arm');
  return new THREE.MeshStandardMaterial({ map: c('c'), normalMap: c('n'), roughnessMap: arm ?? c('r'), aoMap: arm, roughness: 1, metalness: 0, ...extra });
}

export function buildEnv(scene: THREE.Scene, A: Assets, quality: Quality, w: number, h: number) {
  const GW = 1600;
  const gm = pbr(A, 'asphalt', GW / 5, GW / 5, { color: 0x9a9a9a });
  // macro variation + damp patches
  gm.onBeforeCompile = (sh) => {
    sh.uniforms.uN = { value: A.tex.noise };
    sh.vertexShader = 'varying vec3 vGW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW=(modelMatrix*vec4(position,1.)).xyz;');
    sh.fragmentShader = 'varying vec3 vGW; uniform sampler2D uN;\n' + sh.fragmentShader
      .replace('#include <map_fragment>', `#include <map_fragment>
        float mac=texture2D(uN,vGW.xz*0.013).r, mac2=texture2D(uN,vGW.xz*0.07).r;
        float wet=smoothstep(0.56,0.64,mac*0.75+mac2*0.25);
        diffuseColor.rgb*=mix(1.15,0.45,wet)*(0.75+0.5*mac2);`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=mix(max(roughnessFactor,0.75),0.3,wet);');
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(GW, GW), gm);
  ground.rotation.x = -Math.PI / 2; ground.position.x = WATER_X - GW / 2; ground.receiveShadow = true; scene.add(ground);

  const gw = GRASS.x1 - GRASS.x0, gd = GRASS.z1 - GRASS.z0;
  const grass = new THREE.Mesh(new THREE.PlaneGeometry(gw, gd), pbr(A, 'grass', gw / 4, gd / 4));
  grass.rotation.x = -Math.PI / 2; grass.position.set((GRASS.x0 + GRASS.x1) / 2, 0.03, (GRASS.z0 + GRASS.z1) / 2); grass.receiveShadow = true; scene.add(grass);
  const curb = pbr(A, 'concrete', 8, 0.3);
  const box = (sx: number, sy: number, sz: number, x: number, y: number, z: number) => { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), curb); b.position.set(x, y, z); b.receiveShadow = b.castShadow = true; scene.add(b); };
  box(0.3, 0.15, gd, GRASS.x1, 0.07, grass.position.z); box(0.3, 0.15, gd, GRASS.x0, 0.07, grass.position.z); box(gw, 0.15, 0.3, grass.position.x, 0.07, GRASS.z0); box(gw, 0.15, 0.3, grass.position.x, 0.07, GRASS.z1);
  box(0.6, 4, GW, WATER_X, -1.9, 0);

  // planar reflections: puddles on the asphalt and open water
  const uT = { value: 0 };
  let refl: Reflector | null = null;
  const water = new THREE.Mesh(new THREE.PlaneGeometry(3000, 3000), new THREE.MeshStandardMaterial({ color: 0x0a1418, roughness: 0.08, metalness: 0.6 }));
  water.rotation.x = -Math.PI / 2; water.position.set(WATER_X + 1500, -0.05, 0); scene.add(water);
  if (quality === 'high' || quality === 'ultra') {
    refl = new Reflector(new THREE.PlaneGeometry(1200, 1200), { textureWidth: w / (FAST ? 3 : 2), textureHeight: h / (FAST ? 3 : 2), clipBias: 0.003, multisample: 0 });
    const m = refl.material as THREE.ShaderMaterial;
    const sm = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...m.uniforms, uN: { value: A.tex.noise }, uT, uNor: { value: A.tex.asphalt_n } },
      vertexShader: 'uniform mat4 textureMatrix; varying vec4 vUv; varying vec3 vW; void main(){ vUv=textureMatrix*vec4(position,1.); vW=(modelMatrix*vec4(position,1.)).xyz; gl_Position=projectionMatrix*viewMatrix*vec4(vW,1.);}',
      fragmentShader: `uniform sampler2D tDiffuse,uN,uNor; uniform float uT; varying vec4 vUv; varying vec3 vW;
      void main(){ vec2 p=vW.xz; bool wat=p.x>${WATER_X.toFixed(1)};
        if(!wat && p.x>${GRASS.x0.toFixed(1)} && p.x<${GRASS.x1.toFixed(1)} && p.y>${GRASS.z0.toFixed(1)} && p.y<${GRASS.z1.toFixed(1)}) discard;
        float mac=texture2D(uN,p*0.013).r, mac2=texture2D(uN,p*0.07).r; float wet=smoothstep(0.56,0.64,mac*0.75+mac2*0.25);
        vec2 dist = wat ? (texture2D(uN,p*0.05+uT*0.01).rg+texture2D(uN,p*0.13-uT*0.013).rg-1.)*0.05 : (texture2D(uNor,p*0.2).rg-0.5)*mix(0.06,0.006,wet);
        vec2 uv=vUv.xy/vUv.w+dist; float bl=wat?0.004:mix(0.03,0.004,wet);
        vec3 c=vec3(0.); for(int i=0;i<6;i++){ float f=float(i)/5.-0.5; c+=texture2D(tDiffuse,uv+vec2(f*bl*0.3,f*bl*2.)).rgb; } c/=6.;
        vec3 V=normalize(cameraPosition-vW); float fr=0.04+0.96*pow(1.-max(V.y,0.),5.);
        float a = wat ? clamp(fr*1.3+0.15,0.,1.) : clamp(fr*1.2+0.05,0.,0.8)*mix(0.12,0.85,wet);
        gl_FragColor=vec4(min(c,vec3(20.)),a); }`,
    });
    refl.material = sm; refl.rotation.x = -Math.PI / 2; refl.position.y = 0.005; refl.renderOrder = -1;
    const orig = refl.onBeforeRender; let last = -1;
    refl.onBeforeRender = function (r, s, c, ...rest) { const f = r.info.render.frame; if (r.getRenderTarget() && ((r.getRenderTarget() as THREE.WebGLRenderTarget).texture.generateMipmaps || r.getRenderTarget()!.depthTexture)) return; if (f === last) return; last = f; (orig as any).call(this, r, s, c, ...rest); };
    scene.add(refl);
  }
  return { update(t: number) { uT.value = t; } };
}

// ---------- characters ----------
export interface Rig { root: THREE.Group; mats: THREE.MeshStandardMaterial[]; sockets: Record<string, THREE.Object3D>; mixer: THREE.AnimationMixer; acts: Map<string, THREE.AnimationAction>; cur: string; clips: Record<string, THREE.AnimationClip> }
export function makeRig(A: Assets, monster: boolean): Rig {
  const root = new THREE.Group(), body = cloneSkinned(A.models[monster ? 'dummy' : 'hero']);
  body.rotation.y = Math.PI; root.add(body);
  const mats: THREE.MeshStandardMaterial[] = [];
  body.traverse((o) => { const m = o as THREE.SkinnedMesh; if (m.isMesh) { m.castShadow = true; m.frustumCulled = false; const mat = (m.material as THREE.MeshStandardMaterial).clone(); if (monster) mat.color.setRGB(0.55, 0.5, 0.48); m.material = mat; mats.push(mat); } });
  const b = (n: string) => body.getObjectByName('Bip01_' + n) ?? body;
  const sockets = { handL: b('L_Hand'), handR: b('R_Hand'), head: b('Head'), chest: b('Spine2'), footL: b('L_Foot'), footR: b('R_Foot'), back: b('Spine2'), root };
  return { root, mats, sockets, mixer: new THREE.AnimationMixer(body), acts: new Map(), cur: '', clips: A.clips };
}
const CLIP: Record<string, string> = { punch: 'punch_cross', punchAlt: 'punch_jab', kick: 'kick_front', kickSpin: 'kick_roundhouse', uppercut: 'punch_hook', castOne: 'cast_shoot', throw: 'throw', castUp: 'cast_loop', powerUp: 'cast_loop', castGround: 'super_jump_land', slam: 'super_jump_land', lift: 'cast_enter', carry: 'cast_loop', dash: 'roll', fly: 'super_jump_loop', hover: 'jump_loop', dead: 'death', hit: 'hit_chest' };
export function playClip(r: Rig, name: string, once = false, dur = 0, restart = false) {
  const clip = r.clips[name] ?? r.clips.idle; if (!clip) return;
  if (r.cur === name && !restart) return;
  let a = r.acts.get(name); if (!a) { a = r.mixer.clipAction(clip); r.acts.set(name, a); }
  const prev = r.acts.get(r.cur);
  a.reset(); a.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity); a.clampWhenFinished = once;
  a.timeScale = dur ? THREE.MathUtils.clamp(clip.duration / dur, 0.6, 3) : 1;
  a.play(); if (prev && prev !== a) a.crossFadeFrom(prev, 0.12, false);
  r.cur = name;
}
export const clipFor = (anim: string) => CLIP[anim] ?? 'cast_loop';
