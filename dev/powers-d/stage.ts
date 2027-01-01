import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { RenderSystem, ScreenFx, Quality } from '@/contracts';
import { textures } from '@/powers/d/fx';

export const WATER_X = 160; // water east of this line

export async function createStage(quality: Quality, w: number, h: number) {
  const low = quality === 'low';
  const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setSize(w, h); renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.9;
  renderer.shadowMap.enabled = !low; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, w / h, 0.1, 6000);

  // HDRI + sun extracted from its brightest texel
  const hdr = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(new URL('./assets/sky.hdr', import.meta.url).href);
  const { data, width, height } = hdr.image as unknown as { data: Float32Array; width: number; height: number };
  let best = 0, bi = 0;
  for (let i = 0; i < width * height; i++) {
    const l = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]; if (l > best) { best = l; bi = i; }
  }
  const u = ((bi % width) + 0.5) / width, v = 1 - (((bi / width) | 0) + 0.5) / height;
  const phi = (u - 0.5) * Math.PI * 2, th = (v - 0.5) * Math.PI;
  const sunDir = new THREE.Vector3(Math.cos(phi) * Math.cos(th), Math.sin(th), Math.sin(phi) * Math.cos(th)).normalize();
  // Align the photographed street with the Z axis.
  const rotY = (0.365 - 0.5) * Math.PI * 2 + Math.PI / 2; sunDir.applyAxisAngle(new THREE.Vector3(0, 1, 0), rotY); scene.environmentRotation.y = scene.backgroundRotation.y = rotY;
  const half = new Uint16Array(data.length);
  let lum = 0; for (let i = 0; i < width * height; i += 7) lum += data[i * 4 + 1]; lum /= (width * height) / 7;
  const expo = 0.4 / lum;
  for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(data[i] * expo, 24));
  const env = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  env.mapping = THREE.EquirectangularReflectionMapping; env.flipY = true; env.colorSpace = THREE.LinearSRGBColorSpace;
  env.minFilter = env.magFilter = THREE.LinearFilter; env.generateMipmaps = false; env.needsUpdate = true;
  scene.environment = env; scene.background = env; scene.environmentIntensity = 1.0; scene.backgroundIntensity = 1.0;
  const fogC = new THREE.Color(0.55, 0.62, 0.72);
  const sunCol = new THREE.Color(1.0, 0.9, 0.78);
  const sun = new THREE.DirectionalLight(sunCol, 3.6);
  sun.castShadow = !low; sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -45; sc.right = sc.top = 45; sc.near = 1; sc.far = 300;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.04;
  scene.add(sun, sun.target);

  // Ground: scanned asphalt apron blending into dirt, with macro variation.
  const T = textures();
  const gm = new THREE.MeshStandardMaterial({ roughness: 1, metalness: 0, transparent: true });
  gm.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, { tA: { value: T.asphalt.map }, tAN: { value: T.asphalt.normalMap }, tAR: { value: T.asphalt.arm }, tD: { value: T.dirt.map }, tDN: { value: T.dirt.normalMap }, tDR: { value: T.dirt.arm }, tN: { value: T.noise } });
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvGW = (modelMatrix * vec4(position,1.0)).xyz;');
    sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vGW; uniform sampler2D tA, tAN, tAR, tD, tDN, tDR, tN;')
      .replace('#include <map_fragment>', `
vec2 gp = vGW.xz; float mac = texture2D(tN, gp * 0.004).r; float mac2 = texture2D(tN, gp * 0.03).r; float fine = texture2D(tN, gp * 0.11).b;
float edge = (-100.0) + (mac2 - 0.5) * 14.0 + (fine - 0.5) * 3.0;
float dm = smoothstep(-1.0, 1.5, edge);
vec2 ua = gp * 0.22; vec2 ub = mat2(0.8, 0.6, -0.6, 0.8) * gp * 0.071;
vec3 asph = mix(texture2D(tA, ua).rgb, texture2D(tA, ub).rgb, 0.3);
asph = mix(vec3(dot(asph, vec3(0.33))), asph, 0.25);
vec3 dirt = mix(texture2D(tD, gp * 0.3).rgb, texture2D(tD, ub * 1.7).rgb, 0.4);
vec3 gc = mix(asph * 0.8, dirt, dm) * (0.8 + 0.4 * mac) * (0.9 + 0.2 * mac2);
// worn lane paint
float lane = step(abs(gp.x - 3.0), 0.08) * step(0.55, fract(gp.y / 9.0));
gc = mix(gc, vec3(0.42, 0.40, 0.36), clamp(lane, 0.0, 1.0) * smoothstep(0.35, 0.7, fine + mac2 * 0.3) * 0.7 * (1.0 - dm));
gc *= 1.0 - 0.25 * smoothstep(0.6, 0.9, mac2 * 0.7 + fine * 0.4);
diffuseColor.rgb = gc; diffuseColor.a = 1.0 - smoothstep(45.0, 110.0, length(vGW - cameraPosition) + (mac2 - 0.5) * 16.0);
vec3 garm = mix(texture2D(tAR, ua).rgb, texture2D(tDR, gp * 0.3).rgb, dm);`)
      .replace('#include <roughnessmap_fragment>', 'float roughnessFactor = clamp(garm.g * (0.85 + 0.3 * mac), 0.5, 1.0);')
      .replace('#include <normal_fragment_maps>', `vec3 gn = mix(texture2D(tAN, ua).xyz, texture2D(tDN, gp * 0.3).xyz, dm) * 2.0 - 1.0;
normal = normalize((viewMatrix * vec4(normalize(vec3(gn.x * 0.9, 1.0, -gn.y * 0.9)), 0.0)).xyz);`);
  };
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(320, 320).rotateX(-Math.PI / 2), gm);
  ground.receiveShadow = true; ground.renderOrder = -10; scene.add(ground);
  const water = new THREE.Mesh(new THREE.PlaneGeometry(2000, 6000).rotateX(-Math.PI / 2).translate(WATER_X + 1000, 0.01, 0), new THREE.MeshStandardMaterial({ color: 0x1c2a30, roughness: 0.15, metalness: 0.5 }));
  water.visible = false; scene.add(water);
  const colliders: { x: number; z: number; hw: number; hd: number; h: number }[] = [];
  // One concrete test wall for wall-running and collision.
  const wm = new THREE.MeshStandardMaterial({ map: T.concrete.map.clone(), normalMap: T.concrete.normalMap.clone(), roughnessMap: T.concrete.arm.clone(), color: 0xb0aaa0 });
  for (const t of [wm.map!, wm.normalMap!, wm.roughnessMap!]) { t.repeat.set(8, 6); t.needsUpdate = true; }
  const addWall = (x: number, z: number, sx: number, sy: number, sz: number) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), wm); m.position.set(x, sy / 2, z); m.castShadow = m.receiveShadow = true; m.name = 'wall'; m.visible = false; scene.add(m);
    colliders.push({ x, z, hw: sx / 2, hd: sz / 2, h: sy });
  };
  addWall(55, 60, 24, 18, 16);

  // Lights pool
  const lights = Array.from({ length: low ? 2 : 6 }, () => { const l = new THREE.PointLight(0xffffff, 0, 10, 2); scene.add(l); return { l, t: 0, dur: 0, i: 0, h: { position: l.position, intensity: 0, release() {} } }; });
  let li = 0;

  // Post
  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: low ? 0 : 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(w / 2, h / 2), 0.35, 0.5, 1.6);
  if (!low) composer.addPass(bloom);
  const post = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uFlash: { value: new THREE.Vector4() }, uTint: { value: new THREE.Vector4() }, uWave: { value: new THREE.Vector4() }, uCA: { value: 0 }, uSpeed: { value: 0 }, uDesat: { value: 0 }, uTime: { value: 0 }, uAspect: { value: w / h } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec4 uFlash, uTint, uWave; uniform float uCA, uSpeed, uDesat, uTime, uAspect; varying vec2 vUv;
float h1(float n){ return fract(sin(n * 127.1) * 43758.5453); }
void main(){
  vec2 uv = vUv; vec2 c = uv - 0.5;
  if (uWave.w > 0.0) { vec2 d = (uv - uWave.xy) * vec2(uAspect, 1.0); float r = length(d); float x = (r - uWave.z) * 18.0; uv -= normalize(d + 1e-5) * exp(-x*x) * uWave.w * 0.03; }
  float ca = uCA * 0.012 + uSpeed * 0.004;
  vec3 col = vec3(texture2D(tDiffuse, uv + c * ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - c * ca).b);
  if (uSpeed > 0.01) {
    float r = length(c); float m = smoothstep(0.18, 0.6, r) * uSpeed; vec3 acc = col;
    for (int i = 1; i < 8; i++) acc += texture2D(tDiffuse, uv - c * float(i) * 0.007 * m).rgb;
    col = acc / 8.0;
    float a = atan(c.y, c.x) * 60.0; float s = h1(floor(a) + floor(uTime * 20.0) * 7.0);
    col += vec3(1.0, 0.95, 0.9) * step(0.93, s) * smoothstep(0.35, 0.75, r) * uSpeed * 0.1 * sin(fract(a) * 3.1416);
  }
  float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
  col = mix(col, vec3(l), uDesat); col = mix(col, col * uTint.rgb * 1.6 + uTint.rgb * 0.03, uTint.a);
  col += uFlash.rgb * uFlash.a;
  col *= 1.0 - 0.35 * smoothstep(0.35, 0.95, length(c * vec2(1.1, 1.0)));
  gl_FragColor = vec4(col, 1.0);
}`,
  });
  composer.addPass(post); composer.addPass(new OutputPass());

  const st = { flash: 0, flashD: 1, flashS: 0, ca: 0, caD: 1, caS: 0, desat: 0, desatT: 0, desatS: 0, tintT: 0, tintS: 0, wave: 0, waveD: 1, waveS: 0, waveP: new THREE.Vector3(), speed: 0, speedT: 0, timeScale: 1, slowT: 0, stopT: 0, stopS: 0.05, slowS: 1 };
  const U = post.uniforms; const tc = new THREE.Color();
  const calls: Record<string, number> = {};
  const count = (k: string) => { calls[k] = (calls[k] ?? 0) + 1; };
  const fx: ScreenFx = {
    flash(c, s, d) { count('flash'); tc.set(c); U.uFlash.value.set(tc.r, tc.g, tc.b, s); st.flash = st.flashD = d; st.flashS = s; },
    shockwave(p, s, d) { count('shockwave'); st.waveP.copy(p); st.wave = st.waveD = d; st.waveS = s; },
    chromatic(s, d) { count('chromatic'); st.ca = st.caD = d; st.caS = s; },
    speedLines(s) { st.speedT = s; },
    desaturate(a, d) { count('desaturate'); st.desatS = a; st.desatT = d; },
    tint(c, a, d) { count('tint'); tc.set(c); U.uTint.value.set(tc.r, tc.g, tc.b, 0); st.tintS = a; st.tintT = d; },
    hitStop(d, s = 0.05) { count('hitStop'); st.stopT = d; st.stopS = s; },
    slowMo(s, d) { count('slowMo'); st.slowS = s; st.slowT = d; },
  };
  const render: RenderSystem = {
    renderer, scene, fx, timeOfDay: 17, setTimeOfDay() {}, sunDirection: sunDir, setWeather() { count('weather'); },
    uniforms: { time: { value: 0 }, night: { value: 0 }, fogColor: { value: fogC }, sunDir: { value: sunDir }, sunColor: { value: sunCol } },
    light(p, c, i, range, dur) {
      count('light'); const L = lights[li++ % lights.length];
      L.l.position.copy(p); L.l.color.set(c); L.l.distance = range; L.l.decay = 1.4; L.t = 0; L.dur = dur; L.i = i;
      L.h = { position: L.l.position, intensity: i, release() { L.dur = 0; } }; return L.h;
    },
  };
  const tmp = new THREE.Vector3();
  function update(raw: number, focus: THREE.Vector3) {
    st.stopT -= raw; st.slowT -= raw;
    st.timeScale = st.stopT > 0 ? st.stopS : st.slowT > 0 ? st.slowS : 1;
    const dt = raw * st.timeScale;
    U.uTime.value += raw; render.uniforms.time.value += dt;
    st.flash -= raw; U.uFlash.value.w = st.flash > 0 ? st.flashS * st.flash / st.flashD : 0;
    st.ca -= raw; U.uCA.value = st.ca > 0 ? st.caS * st.ca / st.caD : 0;
    st.desatT -= raw; U.uDesat.value += ((st.desatT > 0 ? st.desatS : 0) - U.uDesat.value) * Math.min(1, raw * 8);
    st.tintT -= raw; U.uTint.value.w += ((st.tintT > 0 ? st.tintS : 0) - U.uTint.value.w) * Math.min(1, raw * 6);
    st.speed += (st.speedT - st.speed) * Math.min(1, raw * 6); U.uSpeed.value = st.speed;
    st.wave -= raw;
    if (st.wave > 0) { tmp.copy(st.waveP).project(camera); const f = 1 - st.wave / st.waveD; U.uWave.value.set(tmp.x * 0.5 + 0.5, tmp.y * 0.5 + 0.5, f * 0.7, st.waveS * (1 - f)); } else U.uWave.value.w = 0;
    for (const L of lights) {
      L.t += dt;
      if (L.dur <= 0 || L.t >= L.dur) { L.l.intensity = 0; continue; }
      const u = L.t / L.dur; L.l.intensity = (isFinite(L.dur) ? L.i * (1 - u * u) : L.h.intensity) * Math.pow(L.l.distance * 0.3, 1.4) * 0.8;
    }
    ground.position.set(Math.round(camera.position.x), 0, Math.round(camera.position.z));
    sun.target.position.copy(focus); sun.position.copy(focus).addScaledVector(sunDir, 120);
    return dt;
  }
  return { renderer, scene, camera, render, composer, update, colliders, calls, st, sun, draw: () => composer.render() };
}
export type Stage = Awaited<ReturnType<typeof createStage>>;
