import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { Water } from 'three/addons/objects/Water.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { Quality, RenderSystem, ScreenFx } from '@/contracts';

const files = import.meta.glob('./assets/*', { eager: true, query: '?url', import: 'default' }) as Record<string, string>;
const A = (f: string) => files[`./assets/${f}`];

/** Harness stage: a long waterfront quay. Water lies east of SHORE_X. */
export const SHORE_X = 1240, SHORE_Z = -700, GROUND = 2.2;
/** In pier mode the quay is a 44 m wide pier with water on both sides (used for showcase capture). */
export const PIER = new URLSearchParams(location.search).has('pier');

export async function createStage(quality: Quality, capture: boolean) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: capture });
  renderer.setPixelRatio(1);
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 0.8;
  renderer.shadowMap.enabled = quality !== 'low';
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.prepend(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.2, 9000);

  const hdr = await new HDRLoader().loadAsync(A('sky.hdr'));
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  // find the sun in the HDRI
  const { data, width, height } = hdr.image as { data: Uint16Array; width: number; height: number };
  let best = 0, bi = 0;
  const half = data instanceof Uint16Array;
  for (let i = 0; i < width * height; i++) {
    const v = half ? THREE.DataUtils.fromHalfFloat(data[i * 4]) : data[i * 4];
    if (v > best) { best = v; bi = i; }
  }
  // clamp the solar disc; the directional light replaces it
  for (let i = 0; i < data.length; i++) { const v = half ? THREE.DataUtils.fromHalfFloat(data[i]) : data[i]; if (v > 6) data[i] = half ? THREE.DataUtils.toHalfFloat(6) : 6; }
  hdr.needsUpdate = true;
  const u = (bi % width) / width, v = Math.floor(bi / width) / height;
  const az = (u - 0.5) * Math.PI * 2, el = (0.5 - v) * Math.PI;
  const sun0 = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
  // rotate so the sun sits over the water, off to the north-east
  const want = Math.atan2(-0.55, -0.85), have = Math.atan2(sun0.z, sun0.x);
  const rot = have - want;
  scene.background = hdr; scene.environment = hdr;
  scene.backgroundRotation.y = rot; scene.environmentRotation.y = rot;
  scene.environmentIntensity = 0.9; scene.backgroundIntensity = 0.9;
  const sunDir = sun0.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), rot);
  sunDir.y = Math.max(sunDir.y, 0.2); sunDir.normalize();
  const sun = new THREE.DirectionalLight(0xffc088, 3.6);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -60; sc.right = sc.top = 60; sc.near = 1; sc.far = 500;
  sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
  scene.add(sun, sun.target);
  const fog = new THREE.FogExp2(0x8d8f96, 0.0006);
  scene.fog = fog;

  const tl = new THREE.TextureLoader();
  const T = (f: string, rx: number, ry: number, srgb = false) => {
    const t = tl.load(f); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rx, ry); t.anisotropy = 8;
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  const ground = (n: string, w: number, d: number, s: number, x: number, z: number, y: number, tint = 0xffffff) => {
    const arm = T(A(`${n}_arm_1k.jpg`), w / s, d / s);
    const m = new THREE.MeshStandardMaterial({ map: T(A(`${n}_diff_1k.jpg`), w / s, d / s, true), normalMap: T(A(`${n}_nor_gl_1k.jpg`), w / s, d / s), roughnessMap: arm, aoMap: arm, color: tint });
    const noise = T(import.meta.env.BASE_URL + 'missions/fx/noise.webp', 1, 1);
    m.onBeforeCompile = (sh) => {
      sh.uniforms.nz = { value: noise };
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=(modelMatrix*vec4(position,1.)).xyz;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; uniform sampler2D nz;')
        .replace('#include <map_fragment>', '#include <map_fragment>\nfloat a=texture2D(nz,vW.xz*0.013).r, b=texture2D(nz,vW.xz*0.07).a; diffuseColor.rgb*=0.65+0.6*a+0.2*(b-0.5);')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor=clamp(0.55+roughnessFactor*0.4+0.2*(b-0.5),0.5,1.0);');
    };
    const mesh = new THREE.Mesh(new THREE.PlaneGeometry(w, d).rotateX(-Math.PI / 2), m);
    mesh.position.set(x, y, z); mesh.receiveShadow = true; scene.add(mesh); return mesh;
  };
  const LEN = 1600;
  const QW = PIER ? 44 : 40;
  ground('concrete_pavement', QW, LEN, 5, SHORE_X - QW / 2, SHORE_Z, GROUND, 0xa8a49e);
  if (!PIER) {
    ground('asphalt_02', 12000, 20000, 6, SHORE_X - 40 - 6000, SHORE_Z, GROUND, 0x999999);
    ground('asphalt_02', 40, 9000, 6, SHORE_X - 20, SHORE_Z - LEN / 2 - 4500, GROUND);
    ground('asphalt_02', 40, 9000, 6, SHORE_X - 20, SHORE_Z + LEN / 2 + 4500, GROUND);
  }
  const wallArm = T(import.meta.env.BASE_URL + 'missions/tex/wall_arm.jpg', 400, 1.5);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(0.6, 6, LEN), new THREE.MeshStandardMaterial({
    map: T(import.meta.env.BASE_URL + 'missions/tex/wall_c.jpg', 400, 1.5, true), normalMap: T(import.meta.env.BASE_URL + 'missions/tex/wall_n.jpg', 400, 1.5), roughnessMap: wallArm, color: 0x8a8680 }));
  wall.position.set(SHORE_X - 0.3, GROUND - 2.85, SHORE_Z); wall.receiveShadow = true; scene.add(wall);
  if (PIER) {
    const w2 = wall.clone(); w2.position.x = SHORE_X - 44 + 0.3; scene.add(w2);
    const steel = new THREE.MeshStandardMaterial({ color: 0x2a2c2e, metalness: 0.8, roughness: 0.45 });
    for (const h of [0.55, 1.1]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, 600), steel); r.position.set(SHORE_X - 43.7, GROUND + h, SHORE_Z); r.castShadow = true; scene.add(r); }
    const posts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.07, 1.1, 0.07), steel, 300);
    for (let i = 0; i < 300; i++) posts.setMatrixAt(i, new THREE.Matrix4().makeTranslation(SHORE_X - 43.7, GROUND + 0.55, SHORE_Z - 300 + i * 2));
    posts.castShadow = true; scene.add(posts);
  }

  const wn = tl.load(A('waternormals.jpg'), (t) => { t.wrapS = t.wrapT = THREE.RepeatWrapping; });
  const water = new Water(new THREE.PlaneGeometry(12000, 12000), {
    textureWidth: quality === 'low' ? 256 : 1024, textureHeight: quality === 'low' ? 256 : 1024, waterNormals: wn,
    sunDirection: sunDir.clone(), sunColor: 0x806850, waterColor: 0x0c1c22, distortionScale: 1.6, fog: true,
  });
  water.rotation.x = -Math.PI / 2; water.position.set(SHORE_X, 0, SHORE_Z);
  water.material.uniforms.size.value = 5;
  scene.add(water);

  // promenade furniture
  const gl = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
  const [lamp, bench, bin] = await Promise.all(['street_lamp_01', 'painted_wooden_bench', 'metal_trash_can'].map((n) => gl.loadAsync(A(n + '.glb')).then((g) => g.scene)));
  for (const o of [lamp, bench, bin]) o.traverse((c) => { c.castShadow = c.receiveShadow = true; });
  const furniture = new THREE.Group(); scene.add(furniture);
  for (let i = -8; i <= 8; i++) {
    const z = SHORE_Z + i * 22;
    const fx0 = PIER ? 41 : 30;
    const l = lamp.clone(); l.position.set(SHORE_X - fx0, GROUND, z); l.scale.setScalar(1.4); furniture.add(l);
    const b = bench.clone(); b.position.set(SHORE_X - fx0 - 1, GROUND, z + 8); b.rotation.y = Math.PI / 2; b.scale.setScalar(1.5); furniture.add(b);
    if (i % 2) { const c = bin.clone(); c.position.set(SHORE_X - fx0 - 1, GROUND, z + 11); furniture.add(c); }
  }

  // post
  const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: quality === 'low' ? 0 : 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.3, 0.5, 2.0);
  composer.addPass(bloom);
  const grade = new ShaderPass({
    uniforms: { tDiffuse: { value: null }, uFlash: { value: new THREE.Vector4() }, uTint: { value: new THREE.Vector4() }, uCA: { value: 0 }, uDesat: { value: 0 }, uWave: { value: new THREE.Vector4() }, uTime: { value: 0 }, uAspect: { value: innerWidth / innerHeight } },
    vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
    fragmentShader: `uniform sampler2D tDiffuse; uniform vec4 uFlash,uTint,uWave; uniform float uCA,uDesat,uTime,uAspect; varying vec2 vUv;
    void main(){ vec2 uv=vUv; vec2 c=uv-0.5;
      if(uWave.w>0.0){ vec2 d=(uv-uWave.xy)*vec2(uAspect,1.); float r=length(d); float k=exp(-pow((r-uWave.z)*14.,2.))*uWave.w; uv-=normalize(d+1e-5)*k*0.04; }
      float ca=0.0015+uCA*0.012; vec3 col=vec3(texture2D(tDiffuse,uv+c*ca).r,texture2D(tDiffuse,uv).g,texture2D(tDiffuse,uv-c*ca).b);
      float l=dot(col,vec3(.299,.587,.114)); col=mix(col,vec3(l),uDesat); col=mix(col,col*uTint.rgb*1.6,uTint.a);
      col+=uFlash.rgb*uFlash.a; col*=1.0-dot(c,c)*0.7;
      col+=(fract(sin(dot(uv*vec2(12.9898,78.233)+uTime,vec2(1.)))*43758.5453)-0.5)*0.012;
      gl_FragColor=vec4(max(col,0.),1.); }`,
  });
  composer.addPass(grade);
  composer.addPass(new OutputPass());

  const st = { flash: 0, flashD: 1, ca: 0, caD: 1, desat: 0, desatT: 0, desatA: 0, tintT: 0, tintA: 0, wave: 0, waveD: 1, waveS: 0, waveP: new THREE.Vector3(), slow: 1, slowT: 0 };
  const U = grade.uniforms;
  const fx: ScreenFx = {
    flash(c, s, d) { const k = new THREE.Color(c); U.uFlash.value.set(k.r, k.g, k.b, s); st.flash = s; st.flashD = d; },
    shockwave(p, s, d) { st.waveP.copy(p); st.wave = 0.0001; st.waveD = d; st.waveS = s; },
    chromatic(s, d) { st.ca = s; st.caD = d; },
    speedLines() {},
    desaturate(a, d) { st.desatA = a; st.desatT = d; },
    tint(c, a, d) { const k = new THREE.Color(c); U.uTint.value.set(k.r, k.g, k.b, 0); st.tintA = a; st.tintT = d; },
    hitStop(d, s = 0.05) { st.slow = s; st.slowT = d; },
    slowMo(s, d) { st.slow = s; st.slowT = d; },
  };
  const lights = Array.from({ length: 6 }, () => { const l = new THREE.PointLight(0xffffff, 0, 10, 2); scene.add(l); return { l, h: null as any, t: 0, d: 0, i0: 0 }; });
  const weather = { fog: 0, overcast: 0, storm: 0 }, wTarget = { ...weather }; let wRate = 1;
  const render: RenderSystem = {
    renderer, scene, fx, timeOfDay: 18, setTimeOfDay(h) { this.timeOfDay = h; }, sunDirection: sunDir,
    light(p, color, intensity, range, duration) {
      const s = lights.find((x) => !x.h) ?? lights.reduce((a, b) => (a.d === Infinity ? b : a));
      s.l.color.set(color); s.l.distance = range; s.l.position.copy(p);
      const k = Math.pow(range * 0.3, 2) * 0.5; const h = { position: s.l.position, intensity, release() { if (s.h === h) { s.h = null; s.l.intensity = 0; } } };
      s.h = h; s.t = 0; s.d = duration; s.i0 = intensity; (s as any).k = k; return h;
    },
    setWeather(w, tr = 1) { Object.assign(wTarget, { fog: w.fog ?? wTarget.fog, overcast: w.overcast ?? wTarget.overcast, storm: w.storm ?? wTarget.storm }); wRate = 1 / Math.max(0.01, tr); },
    uniforms: { time: { value: 0 }, night: { value: 0 }, fogColor: { value: fog.color }, sunDir: { value: sunDir }, sunColor: { value: new THREE.Color(1, 0.8, 0.6) } },
  };
  const focus = new THREE.Vector3();
  function update(dt: number, raw: number, at: THREE.Vector3) {
    render.uniforms.time.value += dt; U.uTime.value = (U.uTime.value + raw) % 10;
    water.material.uniforms.time.value += dt * 0.5;
    st.flash = Math.max(0, st.flash - raw / st.flashD); U.uFlash.value.w = st.flash;
    st.ca = Math.max(0, st.ca - raw / st.caD); U.uCA.value = st.ca;
    st.desatT -= raw; st.desat += ((st.desatT > 0 ? st.desatA : 0) - st.desat) * Math.min(1, raw * 4); U.uDesat.value = st.desat;
    st.tintT -= raw; U.uTint.value.w += ((st.tintT > 0 ? st.tintA : 0) - U.uTint.value.w) * Math.min(1, raw * 4);
    if (st.wave > 0) {
      st.wave += dt / st.waveD; const p = st.waveP.clone().project(camera);
      U.uWave.value.set(p.x * 0.5 + 0.5, p.y * 0.5 + 0.5, st.wave * 1.2, st.waveS * (1 - st.wave));
      if (st.wave >= 1) { st.wave = 0; U.uWave.value.w = 0; }
    }
    if (st.slowT > 0) { st.slowT -= raw; if (st.slowT <= 0) st.slow = 1; }
    for (const s of lights) {
      if (!s.h) continue; s.t += dt;
      if (s.d !== Infinity) { if (s.t > s.d) { s.h.release(); continue; } s.l.intensity = s.i0 * (s as any).k * (1 - s.t / s.d) ** 2; } else s.l.intensity = s.h.intensity * (s as any).k;
    }
    for (const k of ['fog', 'overcast', 'storm'] as const) weather[k] += Math.sign(wTarget[k] - weather[k]) * Math.min(Math.abs(wTarget[k] - weather[k]), raw * wRate);
    const dark = Math.max(weather.overcast, weather.storm);
    sun.intensity = 3.6 * (1 - dark * 0.8); scene.environmentIntensity = 0.9 * (1 - dark * 0.5); scene.backgroundIntensity = 0.9 * (1 - dark * 0.6);
    fog.density = 0.0006 + weather.fog * 0.004;
    render.uniforms.sunColor.value.setRGB(1, 0.8, 0.6).multiplyScalar(1 - dark * 0.7);
    focus.copy(at); sun.target.position.copy(focus); sun.position.copy(focus).addScaledVector(sunDir, 200);
  }
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
  return { renderer, scene, camera, render, update, draw: () => composer.render(), timeScale: () => st.slow, furniture };
}
