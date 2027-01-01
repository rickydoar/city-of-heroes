import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { DamageType, DestructionHandler, GameContext, ImpactInfo, Quality } from '@/contracts';
import { createNature } from '../../src/nature/index';
import { buildWorld } from './world';

const params = new URLSearchParams(location.search);
const mode = params.get('mode') ?? 'grove';
const quality = (params.get('q') ?? 'high') as Quality;
const manual = params.has('manual');
const hud = document.getElementById('hud')!;
if (params.has('nohud')) hud.style.display = 'none';
const url = (f: string) => `./data/${f}`;

const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: manual });
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = Number(params.get('exp') ?? 0.8);
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.2, 12000);
camera.rotation.order = 'YXZ';

// ---- sky & sun from the HDRI ----
const hdr = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(url('sky.hdr'));
const { data, width: HW, height: HH } = hdr.image as unknown as { data: Float32Array; width: number; height: number };
let best = 0, bi = 0;
for (let i = 0; i < HW * HH * 0.5; i++) { const l = data[i * 4] + data[i * 4 + 1]; if (l > best) { best = l; bi = i; } }
const su = ((bi % HW) + 0.5) / HW, sv = (Math.floor(bi / HW) + 0.5) / HH;
const phi = (su - 0.5) * Math.PI * 2, el = Math.max(Number(params.get('el') ?? 0.3), (0.5 - sv) * Math.PI);
const skyRot = Number(params.get('rot') ?? 0);
const envData = new Float32Array(data.length);
const hor = new THREE.Color(0, 0, 0);
for (let j = 0; j < HH; j++) for (let i = 0; i < HW; i++) {
  const o = (j * HW + i) * 4;
  for (let c = 0; c < 3; c++) {
    let v = Math.min(data[o + c], 6);
    if (j > HH / 2) v = [0.16, 0.14, 0.11][c];
    envData[o + c] = v;
  }
  envData[o + 3] = 1;
  if (j === Math.floor(HH * 0.47)) { hor.r += envData[o] / HW; hor.g += envData[o + 1] / HW; hor.b += envData[o + 2] / HW; }
  if (j > HH / 2) for (let c = 0; c < 3; c++) data[o + c] = data[(Math.floor(HH * 0.495) * HW + i) * 4 + c];
}
const envTex = new THREE.DataTexture(envData, HW, HH, THREE.RGBAFormat, THREE.FloatType);
envTex.mapping = THREE.EquirectangularReflectionMapping; envTex.flipY = true; envTex.colorSpace = THREE.LinearSRGBColorSpace; envTex.minFilter = envTex.magFilter = THREE.LinearFilter; envTex.needsUpdate = true;
hdr.mapping = THREE.EquirectangularReflectionMapping; hdr.needsUpdate = true;
scene.background = hdr; scene.environment = envTex; scene.environmentIntensity = 0.55;
scene.backgroundRotation.y = scene.environmentRotation.y = skyRot;
const sunDir = new THREE.Vector3(Math.cos(phi) * Math.cos(el), Math.sin(el), Math.sin(phi) * Math.cos(el)).applyAxisAngle(new THREE.Vector3(0, 1, 0), skyRot);
const sun = new SunLight(0xffd2a0, Number(params.get('sun') ?? 4.2));
sun.position.copy(sunDir); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.far = 300; sun.shadow.normalBias = 0.05; sun.shadow.bias = -0.0004;
scene.add(sun);
scene.fog = new THREE.FogExp2(hor.clone().multiplyScalar(0.9), mode === 'city' ? 0.00035 : 0.0006);

const { world, start, install, groundHeight } = await buildWorld(scene, params);
camera.position.copy(start);

const handlers = new Set<DestructionHandler>();
const listeners = new Map<string, Set<(e: any) => void>>();
const log: any[] = [];
const events = {
  on(k: string, f: (e: any) => void) { if (!listeners.has(k)) listeners.set(k, new Set()); listeners.get(k)!.add(f); return () => listeners.get(k)!.delete(f); },
  emit(k: string, e: any) { log.push([k, e]); listeners.get(k)?.forEach((f) => f(e)); },
  onAny(k: string, f: (e: any) => void) { return events.on(k, f); }, emitAny(k: string, e: any) { events.emit(k, e); },
};
const uniforms = { time: { value: 0 }, night: { value: 0 }, fogColor: { value: hor }, sunDir: { value: sunDir }, sunColor: { value: sun.color } };
const player = { position: new THREE.Vector3(0, -100, 0) };
const ctx = {
  THREE, scene, camera, quality, time: 0, dt: 0, params, uiRoot: document.body, events, world, player, rand: Math.random,
  render: {
    renderer, scene, uniforms, sunDirection: sunDir, timeOfDay: 17,
    light(p: THREE.Vector3, c: THREE.ColorRepresentation, i: number, range: number) {
      const l = new THREE.PointLight(c, i * 20, range, 1.5); l.position.copy(p); scene.add(l);
      return { position: l.position, get intensity() { return l.intensity / 20; }, set intensity(v: number) { l.intensity = v * 20; }, release() { scene.remove(l); } };
    },
  },
  cam: { camera, shake() {} }, audio: { play: () => null },
  destruction: { register(h: DestructionHandler) { handlers.add(h); return () => handlers.delete(h); }, impact(i: ImpactInfo) { handlers.forEach((h) => h.impact(i)); }, debris() {}, setDebrisProvider() {} },
} as unknown as GameContext;

const t0 = performance.now();
const nature = await createNature(ctx);
const loadMs = performance.now() - t0;
install(nature);

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.2, 0.5, 2.5));
composer.addPass(new OutputPass());

let yaw = mode === 'city' ? Number(params.get('yaw') ?? 0) : mode === 'lineup' ? 0 : 0.35, pitch = mode === 'lineup' ? -0.05 : 0.12;
if (params.has('pitch')) pitch = Number(params.get('pitch'));
const applyCam = () => camera.rotation.set(pitch, yaw, 0);
applyCam();

function view(x: number, y: number, z: number, tx: number, ty: number, tz: number) {
  camera.position.set(x, groundHeight(x, z) + y, z);
  camera.lookAt(tx, groundHeight(tx, tz) + ty, tz);
  yaw = camera.rotation.y; pitch = camera.rotation.x;
  nature.settle();
}
function step(dt: number, n = 1) { for (let i = 0; i < n; i++) { ctx.time += dt; uniforms.time.value = ctx.time; nature.update!(dt); } }
function draw() { composer.render(); }
function hit(x: number, z: number, power = 20, type: DamageType = 'physical', radius = 3, y = 1.5) {
  ctx.destruction.impact({ point: new THREE.Vector3(x, groundHeight(x, z) + y, z), radius, power, type, byPlayer: true });
}

const keys = new Set<string>();
addEventListener('keydown', (e) => { keys.add(e.code); if (e.code === 'KeyR') nature.reset(); if (e.code === 'KeyG') nature.setWind(3); if (e.code === 'KeyH') nature.setWind(1); });
addEventListener('keyup', (e) => keys.delete(e.code));
let drag = false, moved = 0;
renderer.domElement.addEventListener('contextmenu', (e) => e.preventDefault());
renderer.domElement.addEventListener('mousedown', () => { drag = true; moved = 0; });
addEventListener('mouseup', (e) => {
  drag = false;
  if (moved > 5) return;
  const d = camera.getWorldDirection(new THREE.Vector3()), p = camera.position.clone();
  for (let i = 0; i < 400; i++) { p.addScaledVector(d, 0.5); if (p.y < groundHeight(p.x, p.z) + 1) break; }
  const type: DamageType = e.button === 2 ? 'fire' : e.altKey ? 'cold' : 'physical';
  hit(p.x, p.z, e.shiftKey ? 70 : 22, type, e.shiftKey ? 25 : 6);
});
addEventListener('mousemove', (e) => { if (!drag) return; moved += Math.abs(e.movementX) + Math.abs(e.movementY); yaw -= e.movementX * 0.004; pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.004)); applyCam(); });
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

(window as any).__game = { ctx, nature, view, step, draw, hit, log, loadMs, sunDir, camera, renderer, THREE, ready: true };
nature.settle(manual ? undefined : 600);
step(0.016);

if (!manual) {
  let last = performance.now();
  const loop = (now: number) => {
    const dt = Math.min(0.05, (now - last) / 1000); last = now;
    const sp = (keys.has('ShiftLeft') ? 60 : 10) * dt;
    const f = new THREE.Vector3(-Math.sin(yaw), 0, -Math.cos(yaw)), r = new THREE.Vector3(-f.z, 0, f.x);
    if (keys.has('KeyW')) camera.position.addScaledVector(f, sp); if (keys.has('KeyS')) camera.position.addScaledVector(f, -sp);
    if (keys.has('KeyD')) camera.position.addScaledVector(r, sp); if (keys.has('KeyA')) camera.position.addScaledVector(r, -sp);
    if (keys.has('Space')) camera.position.y += sp; if (keys.has('KeyC')) camera.position.y -= sp;
    camera.position.y = Math.max(camera.position.y, groundHeight(camera.position.x, camera.position.z) + 1.7);
    player.position.set(camera.position.x, camera.position.y - 1.7, camera.position.z);
    step(dt); draw();
    hud.textContent = `WASD/Space/C move, drag look, click fell, shift+click blast, right click burn, alt+click freeze, R reset\n?mode=grove|lineup|city&at=lat,lon\n${JSON.stringify(nature.stats())}`;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
}
