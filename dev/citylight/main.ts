import * as THREE from 'three';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import type { GameContext, Quality } from '@/contracts';
import { createCityLight } from '../../src/citylight';
import { loadCity } from './city';
import { runChecks } from './checks';

const params = new URLSearchParams(location.search);
const capture = params.has('capture');
const direct = params.has('direct');
const renderer = new THREE.WebGLRenderer({ antialias: direct, preserveDrawingBuffer: capture, logarithmicDepthBuffer: params.has('log'), reversedDepthBuffer: params.has('rev') });
renderer.setPixelRatio(1);
renderer.setSize(innerWidth, innerHeight);
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFShadowMap;
renderer.toneMapping = THREE.AgXToneMapping;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.5, 30000);

// ---- events ----
const handlers = new Map<string, Set<(e: any) => void>>();
const on = (k: string, f: (e: any) => void) => { if (!handlers.has(k)) handlers.set(k, new Set()); handlers.get(k)!.add(f); return () => handlers.get(k)!.delete(f); };
const emit = (k: string, e?: any) => handlers.get(k)?.forEach((f) => f(e));

const [city, hdr] = await Promise.all([loadCity(renderer), new HDRLoader().loadAsync(new URL('./assets/sky.hdr', import.meta.url).href)]);
scene.add(city.group);

// ---- sky: find the sun in the HDRI, clamp it out of the lighting copy ----
const img = hdr.image as any;
const W = img.width, H = img.height, src = img.data as Uint16Array;
const half = src instanceof Uint16Array;
const get = (i: number) => (half ? THREE.DataUtils.fromHalfFloat(src[i]) : (src as any)[i]);
let best = 0, bi = 0;
for (let i = 0; i < W * H; i++) { const l = get(i * 4) + get(i * 4 + 1); if (l > best) { best = l; bi = i; } }
const su = (bi % W + 0.5) / W, sv = (Math.floor(bi / W) + 0.5) / H;
const hdrAz = (su - 0.5) * Math.PI * 2; // three equirect: u = atan(z, x)/2pi + 0.5
const hdrEl = (0.5 - sv) * Math.PI;
const env = new Float32Array(W * H * 4);
const avg = new THREE.Color(0, 0, 0);
let cnt = 0;
for (let i = 0; i < W * H; i++) {
  const y = Math.floor(i / W);
  for (let c = 0; c < 3; c++) env[i * 4 + c] = Math.min(get(i * 4 + c), 6);
  env[i * 4 + 3] = 1;
  if (y > H * 0.44 && y < H * 0.49) { avg.r += env[i * 4]; avg.g += env[i * 4 + 1]; avg.b += env[i * 4 + 2]; cnt++; }
}
avg.multiplyScalar(1 / cnt);
for (let i = W * (H >> 1); i < W * H; i++) { env[i * 4] = avg.r * 0.35; env[i * 4 + 1] = avg.g * 0.3; env[i * 4 + 2] = avg.b * 0.26; }
const envTex = new THREE.DataTexture(env, W, H, THREE.RGBAFormat, THREE.FloatType);
envTex.mapping = THREE.EquirectangularReflectionMapping; envTex.flipY = true; envTex.magFilter = envTex.minFilter = THREE.LinearFilter; envTex.needsUpdate = true;
const pm = new THREE.PMREMGenerator(renderer);
scene.environment = pm.fromEquirectangular(envTex).texture;
hdr.mapping = THREE.EquirectangularReflectionMapping;
scene.background = hdr;
const skyLum = avg.r * 0.3 + avg.g * 0.6 + avg.b * 0.1;
const envI = Number(params.get('env') ?? 0.3) / Math.max(0.05, skyLum);
scene.environmentIntensity = envI;
scene.backgroundIntensity = envI * 1.6;
const fogColor = avg.clone().multiplyScalar(envI * 1.3).lerp(new THREE.Color(0.32, 0.36, 0.45), 0.5);
scene.fog = new THREE.FogExp2(fogColor, 0.00013);

const useDir = params.has('dir');
const sun: any = useDir ? new THREE.DirectionalLight(0xffc48a, 5) : new SunLight(0xffc48a, 5);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.normalBias = 0.6;
sun.shadow.bias = -0.0004;
if (useDir) { Object.assign(sun.shadow.camera, { left: -150, right: 150, top: 150, bottom: -150, near: 1, far: 2000 }); sun.shadow.camera.updateProjectionMatrix(); scene.add(sun.target); }
else sun.shadow.camera.far = Number(params.get('reach') ?? 300);
scene.add(sun);

const sunDirection = new THREE.Vector3();
const uniforms = { time: { value: 0 }, night: { value: 0 }, fogColor: { value: fogColor }, sunDir: { value: sunDirection }, sunColor: { value: new THREE.Color(0xffc48a) } };
function setSun(elDeg: number, azDeg: number) {
  // az: compass bearing, 0 = north, 90 = east
  const el = THREE.MathUtils.degToRad(elDeg), az = THREE.MathUtils.degToRad(azDeg);
  sunDirection.set(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  const rot = hdrAz - Math.atan2(sunDirection.z, sunDirection.x);
  scene.backgroundRotation.y = rot; scene.environmentRotation.y = rot;
  const low = 1 - THREE.MathUtils.smoothstep(elDeg, 8, 40);
  sun.color.set(0xfff1e0).lerp(new THREE.Color(0xffb878), low);
  sun.intensity = Number(params.get('sunI') ?? 5.5);
  uniforms.sunColor.value.copy(sun.color);
  placeSun();
}
function placeSun() {
  if (useDir) { sun.target.position.copy(camera.position); sun.position.copy(camera.position).addScaledVector(sunDirection, 1000); }
  else sun.position.copy(sunDirection);
}

const ctx = {
  THREE, scene, camera, quality: (params.get('q') ?? 'high') as Quality, time: 0, dt: 0.016, params,
  events: { on, emit, onAny: on, emitAny: emit },
  render: { renderer, scene, timeOfDay: 17, sunDirection, uniforms },
  world: { bounds: city.bounds, seaLevel: 0, groundHeight: city.groundHeight, floorHeight: city.floorHeight, isWater: city.isWater, startPoint: new THREE.Vector3(1100, 4, -700) },
  entities: { all: () => [] },
} as unknown as GameContext;

// ---- views: [pos, target, sun elevation, sun bearing] ----
const VIEWS: Record<string, [number[], number[], number, number]> = {
  aerial: [[-200, 200, -900], [600, 60, -450], 16, 230],
  street: [[760, 2.2, -590], [420, 30, -537], 12, 262],
  canyon: [[592, 2.2, -365], [560, 28, -560], 24, 250],
  roof: [[1300, 120, -500], [500, 80, -600], 12, 262],
  south: [[300, 260, 250], [700, 60, -500], 14, 250],
};
function view(name: string) {
  const [p, t, el, az] = VIEWS[name] ?? VIEWS.aerial;
  const g = city.groundHeight(p[0], p[2]);
  camera.position.set(p[0], g + p[1], p[2]);
  camera.lookAt(t[0], t[1], t[2]);
  camera.updateMatrixWorld();
  setSun(Number(params.get('el') ?? el), Number(params.get('az') ?? az));
}
view(params.get('view') ?? 'aerial');
if (params.get('cam')) {
  const c = params.get('cam')!.split(',').map(Number);
  camera.position.set(c[0], city.groundHeight(c[0], c[2]) + c[1], c[2]); camera.lookAt(c[3], c[4], c[5]); camera.updateMatrixWorld(); placeSun();
}

// ---- minimal HDR post: the module knows nothing about it ----
const rt = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: Number(params.get('msaa') ?? 4) });
if (params.has('depthtex')) rt.depthTexture = new THREE.DepthTexture(innerWidth, innerHeight, THREE.UnsignedIntType);
const post = new THREE.ShaderMaterial({
  uniforms: { t: { value: rt.texture }, exposure: { value: Number(params.get('exp') ?? 1.1) } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,0.,1.); }',
  fragmentShader: `varying vec2 vUv; uniform sampler2D t; uniform float exposure;
  #include <common>
  void main(){ vec3 c = texture2D(t,vUv).rgb*exposure;
    c = ACESFilmicToneMapping(c*1.2);
    c = pow(c, vec3(1.0/2.2));
    float l = dot(c, vec3(0.2126,0.7152,0.0722)); c = mix(vec3(l), c, 0.95);
    vec2 q = vUv-0.5; c *= 1.0 - dot(q,q)*0.5;
    gl_FragColor = vec4(c,1.0); }`,
  depthTest: false, depthWrite: false,
});
const quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), post); quad.frustumCulled = false;
function render() {
  if (direct) { renderer.render(scene, camera); return; }
  renderer.setRenderTarget(rt); renderer.render(scene, camera);
  renderer.setRenderTarget(null); renderer.render(quad, camera);
}

const light = await createCityLight(ctx);
let enabled = true;
const api = {
  ctx, city, light, renderer, camera, scene, hdrEl: THREE.MathUtils.radToDeg(hdrEl),
  view: (n: string) => { view(n); light.settle?.(); },
  cam: (c: number[]) => { camera.position.set(c[0], city.groundHeight(c[0], c[2]) + c[1], c[2]); camera.lookAt(c[3], c[4], c[5]); camera.updateMatrixWorld(); placeSun(); light.settle?.(); },
  setSun: (e: number, a: number) => { setSun(e, a); light.settle?.(); },
  toggle: (on = !enabled) => { enabled = on; light.configure?.({ enabled: on }); light.settle?.(); },
  frame: (n = 1) => { for (let i = 0; i < n; i++) { light.update?.(1 / 60); render(); } return light.stats?.(); },
  shot: () => { render(); return renderer.domElement.toDataURL('image/png'); },
  checks: () => runChecks(ctx, city),
  ready: false,
};
(window as any).__game = api;

if (capture) {
  light.settle?.();
  render();
  api.ready = true;
} else {
  const hud = document.getElementById('hud')!;
  const keys = new Set<string>();
  addEventListener('keydown', (e) => {
    keys.add(e.code);
    if (e.code === 'KeyL') api.toggle();
    const i = Number(e.key) - 1; if (Object.keys(VIEWS)[i]) view(Object.keys(VIEWS)[i]);
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  const eul = new THREE.Euler(0, 0, 0, 'YXZ');
  addEventListener('mousemove', (e) => {
    if (!e.buttons) return;
    eul.setFromQuaternion(camera.quaternion); eul.y -= e.movementX * 0.004; eul.x = Math.max(-1.5, Math.min(1.5, eul.x - e.movementY * 0.004));
    camera.quaternion.setFromEuler(eul);
  });
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); rt.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.1, (now - last) / 1000); last = now;
    const sp = (keys.has('ShiftLeft') ? 300 : 60) * dt;
    if (keys.has('KeyW')) camera.translateZ(-sp); if (keys.has('KeyS')) camera.translateZ(sp);
    if (keys.has('KeyA')) camera.translateX(-sp); if (keys.has('KeyD')) camera.translateX(sp);
    if (keys.has('KeyE')) camera.position.y += sp; if (keys.has('KeyQ')) camera.position.y -= sp;
    placeSun();
    light.update?.(dt);
    render();
    const s: any = light.stats?.() ?? {};
    hud.textContent = `citylight ${enabled ? 'ON' : 'OFF'}  |  L toggle, 1-5 views, WASD/QE move, drag look  |  ${s.materials} materials, shafts: ${s.shafts}${s.job ? ', ' + s.job : ''}`;
  });
  api.ready = true;
}
