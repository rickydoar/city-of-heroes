import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { GameContext, ImpactInfo, Quality } from '@/contracts';
import { createLandmarks } from '@/landmarks2';
import { LOOKS, loadSky, loadTerrain, makeSky, makeWater, terrainMeshes } from './env';
import { SHOTS } from './shots';

const params = new URLSearchParams(location.search);
const W = +(params.get('w') ?? innerWidth), H = +(params.get('h') ?? innerHeight);
const capture = params.has('capture');
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: capture, powerPreference: 'high-performance' });
renderer.setSize(W, H); renderer.setPixelRatio(1);
renderer.toneMapping = THREE.AgXToneMapping;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);

const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, W / H, 0.5, 60000);
const uniforms = { time: { value: 10 }, night: { value: 0 }, fogColor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color(1, 1, 1) } };
const fog = new THREE.FogExp2(0xffffff, 0.0001); scene.fog = fog;

const sun = new THREE.DirectionalLight(0xffffff, 3);
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.25;
scene.add(sun, sun.target);

const T = await loadTerrain();
scene.add(terrainMeshes(T, uniforms.night));
const sky = makeSky(); scene.add(sky);
const water = makeWater(capture ? 1024 : 512); scene.add(water);
const wu = (water.material as THREE.ShaderMaterial).uniforms;
const pmrem = new THREE.PMREMGenerator(renderer);
const skyTex = new Map<string, THREE.DataTexture>();
let envRT: THREE.WebGLRenderTarget | null = null;

async function setLook(name: string, azOverride?: number) {
  const L = LOOKS[name], az = THREE.MathUtils.degToRad(azOverride ?? L.az), el = THREE.MathUtils.degToRad(L.elev);
  const S = await loadSky(L.hdr);
  let t = skyTex.get(L.hdr);
  if (!t) {
    const half = new Uint16Array(S.data.length); for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(S.data[i], 200));
    t = new THREE.DataTexture(half, S.width, S.height, THREE.RGBAFormat, THREE.HalfFloatType);
    t.flipY = true; t.wrapS = THREE.RepeatWrapping; t.minFilter = t.magFilter = THREE.LinearFilter; t.needsUpdate = true; skyTex.set(L.hdr, t);
  }
  // compass azimuth: 0 north (-z), 90 east (+x)
  const dir = new THREE.Vector3(Math.sin(az) * Math.cos(el), Math.sin(el), -Math.cos(az) * Math.cos(el));
  const u = sky.material.uniforms;
  u.map.value = t; u.rot.value = S.u - (Math.atan2(dir.z, dir.x) / (Math.PI * 2) + 0.5);
  u.gain.value.setRGB(...L.tint).multiplyScalar(L.sky); u.fogC.value.set(L.fog); u.sunD.value.copy(dir);
  u.sunC.value.set(L.sun).multiplyScalar(L.night > 0.9 ? 0 : L.sunI * 0.5);
  const es = new THREE.Scene(); const cl = sky.clone(); es.add(cl);
  const keep = u.sunC.value.clone(); u.sunC.value.multiplyScalar(0.3); u.clampV.value = 6;
  envRT?.dispose(); envRT = pmrem.fromScene(es, 0, 1, 500); u.sunC.value.copy(keep); u.clampV.value = 50;
  scene.environment = envRT.texture; scene.environmentIntensity = L.env;
  sun.color.set(L.sun); sun.intensity = L.sunI;
  fog.color.set(L.fog); fog.density = L.fogD;
  renderer.toneMappingExposure = L.exposure;
  uniforms.night.value = L.night; uniforms.fogColor.value.set(L.fog); uniforms.sunDir.value.copy(dir); uniforms.sunColor.value.set(L.sun);
  wu.body.value.set(L.water).multiplyScalar(L.night > 0.5 ? 1 : 2.5); wu.sunD.value.copy(dir); wu.sunC.value.set(L.sun).multiplyScalar(L.sunI * 0.5);
  wu.fogC.value.set(L.fog); wu.fogD.value = L.fogD; wu.night.value = L.night;
  bloom.strength = L.night > 0.5 ? 0.35 : 0.12; bloom.threshold = L.night > 0.5 ? 0.9 : 2.5;
}

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.15, 0.5, 2);
composer.addPass(bloom);
composer.addPass(new OutputPass());
composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb;
  float l=dot(c,vec3(.299,.587,.114)); c=mix(vec3(l),c,1.18); c=clamp(c,0.,1.); c=mix(c,c*c*(3.-2.*c),0.45);
  vec2 q=vUv-.5; c*=1.-dot(q,q)*0.45; gl_FragColor=vec4(c,1.);}`,
}));

// ---- stub context ----
const handlers: { impact(i: ImpactInfo): void }[] = [];
const listeners = new Map<string, ((e: any) => void)[]>();
const on = (k: string, f: (e: any) => void) => { listeners.set(k, [...(listeners.get(k) ?? []), f]); return () => {}; };
const emit = (k: string, e?: any) => { log.push(k); listeners.get(k)?.forEach((f) => f(e)); };
const log: string[] = [];
const ctx = {
  THREE, scene, camera, quality: (params.get('q') ?? 'high') as Quality, time: 0, dt: 0.016, params, uiRoot: document.body,
  events: { on, emit, onAny: on, emitAny: emit },
  render: { renderer, scene, uniforms, sunDirection: uniforms.sunDir.value, timeOfDay: 17, light: (p: THREE.Vector3) => ({ position: p, intensity: 0, release() {} }) },
  audio: { play: () => null },
  world: { seaLevel: 0, groundHeight: (x: number, z: number) => (params.has('flat') ? 5 : T.height(x, z)), isWater: (x: number, z: number) => T.height(x, z) <= 0 },
  destruction: { impact: (i: ImpactInfo) => handlers.forEach((h) => h.impact(i)), register: (h: any) => { handlers.push(h); return () => {}; }, debris() {} },
  rand: Math.random,
} as unknown as GameContext;

await setLook(params.get('look') ?? 'golden');
const t0 = performance.now();
const sys = await createLandmarks(ctx);
const buildMs = performance.now() - t0;

const target = new THREE.Vector3();
let shadowR = 400;
function placeSun() {
  const c = sun.shadow.camera; c.left = c.bottom = -shadowR; c.right = c.top = shadowR; c.near = 10; c.far = 6000; c.updateProjectionMatrix();
  sun.target.position.copy(target); sun.position.copy(target).addScaledVector(uniforms.sunDir.value, 2500);
}
async function shot(name: string) {
  const s = SHOTS[name];
  await setLook(s.look ?? 'golden', s.az);
  camera.fov = s.fov ?? 50; camera.updateProjectionMatrix();
  camera.position.set(...s.pos); target.set(...s.at);
  if (s.ground) camera.position.y += Math.max(0, T.height(s.pos[0], s.pos[2]));
  camera.lookAt(target); camera.updateMatrixWorld();
  shadowR = s.shadow ?? 450;
  if (s.focus) target.set(...s.focus);
  placeSun(); sys.update!(0);
}
function step(dt: number) { ctx.time += dt; uniforms.time.value += dt; wu.time.value += dt; sys.update!(dt); }
function render() { composer.render(); }
function stats() {
  let tris = 0, calls = 0, total = 0, bytes = 0;
  scene.getObjectByName('landmarks2')!.traverse((o: any) => {
    if (!o.isMesh || !o.geometry.index) return;
    const n = o.geometry.index.count / 3; total += n;
    for (const a of Object.values<any>(o.geometry.attributes)) bytes += a.array.byteLength;
    if (o.visible) { tris += n; calls++; }
  });
  return { buildMs: Math.round(buildMs), tris, calls, total, MB: +(bytes / 1e6).toFixed(1) };
}

// ---- simple fly / walk controls ----
const keys = new Set<string>(); let yaw = 0, pitch = 0, walk = false, vy = 0;
const body = new THREE.Vector3();
addEventListener('keydown', (e) => {
  keys.add(e.code);
  const names = Object.keys(SHOTS); const i = +e.key - 1;
  if (i >= 0 && i < names.length) shot(names[i]).then(sync);
  if (e.code === 'KeyG') { walk = !walk; body.copy(camera.position); body.y -= 1.7; }
  if (e.code === 'KeyN') setLook(uniforms.night.value > 0.5 ? 'golden' : 'night');
  if (e.code === 'KeyR') sys.repairAll();
  if (e.code === 'KeyX' || e.code === 'KeyB') {
    const d = camera.getWorldDirection(new THREE.Vector3()); const h = sys.raycast(camera.position, d, 3000);
    if (h) ctx.destruction.impact({ point: h.point, radius: e.code === 'KeyB' ? 30 : 8, power: e.code === 'KeyB' ? 90 : 45, type: 'physical', byPlayer: true });
  }
});
addEventListener('keyup', (e) => keys.delete(e.code));
addEventListener('mousemove', (e) => { if (e.buttons) { yaw -= e.movementX * 0.003; pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.003)); } });
function sync() { const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); yaw = e.y; pitch = e.x; }
function control(dt: number) {
  camera.rotation.set(pitch, yaw, 0, 'YXZ');
  const f = new THREE.Vector3(-Math.sin(yaw), walk ? 0 : Math.sin(pitch), -Math.cos(yaw)).normalize(), r = new THREE.Vector3(Math.cos(yaw), 0, -Math.sin(yaw));
  const mv = new THREE.Vector3();
  if (keys.has('KeyW')) mv.add(f); if (keys.has('KeyS')) mv.sub(f); if (keys.has('KeyD')) mv.add(r); if (keys.has('KeyA')) mv.sub(r);
  const sp = (walk ? 8 : 120) * (keys.has('ShiftLeft') ? 5 : 1);
  if (walk) {
    body.addScaledVector(mv, sp * dt); vy -= 20 * dt; if (keys.has('Space') && vy === 0) vy = 8;
    body.y += vy * dt; sys.collide(body, 0.4, 1.8);
    const fl = Math.max(sys.floorHeight(body.x, body.z, body.y + 0.5) ?? -1e9, T.height(body.x, body.z), 0);
    if (body.y <= fl) { body.y = fl; vy = 0; }
    camera.position.copy(body).y += 1.7;
  } else { if (keys.has('KeyE')) mv.y += 1; if (keys.has('KeyC')) mv.y -= 1; camera.position.addScaledVector(mv, sp * dt); }
  target.copy(camera.position).addScaledVector(f, walk ? 20 : 200); shadowR = walk ? 120 : 450; placeSun();
}

await shot(params.get('shot') ?? Object.keys(SHOTS)[0]); sync();
(window as any).__game = { ctx, sys, THREE, camera, scene, renderer, shot, setLook, step, render, stats, log, SHOTS, ready: true,
  look(p: number[], a: number[], fov = 50, sr = 300) { camera.fov = fov; camera.updateProjectionMatrix(); camera.position.fromArray(p); target.fromArray(a); camera.lookAt(target); camera.updateMatrixWorld(); shadowR = sr; placeSun(); sys.update!(0); } };
if (!capture) {
  let last = performance.now();
  renderer.setAnimationLoop((now) => { const dt = Math.min(0.05, (now - last) / 1000); last = now; control(dt); step(dt); render(); });
}
