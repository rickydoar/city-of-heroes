import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { GameContext, Quality, ImpactInfo, DestructionHandler } from '@/contracts';
import { createWorld, World } from '@/world';

const params = new URLSearchParams(location.search);
const hud = document.getElementById('hud')!;
const manual = params.has('manual');
if (params.has('nohud')) hud.style.display = 'none';
const quality = (params.get('q') ?? 'high') as Quality;
const W = innerWidth, H = innerHeight;

const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: manual, powerPreference: 'high-performance' });
renderer.setSize(W, H); renderer.toneMapping = params.get('tm') === 'agx' ? THREE.AgXToneMapping : THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = +(params.get('exp') ?? 0.85);
renderer.shadowMap.enabled = quality !== 'low'; renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(+(params.get('fov') ?? 60), W / H, 0.3, 60000);

// ---- sky from HDRI, rotated so the sun sits at the requested compass bearing
const sunBearing = +(params.get('sun') ?? 200); // degrees clockwise from north
const hdr = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(new URL('./sky.hdr', import.meta.url).href);
const { width: hw, height: hh, data: hd } = hdr.image as any as { width: number; height: number; data: Float32Array };
let bi = 0, bv = 0;
for (let i = 0; i < hw * hh; i++) { const v = hd[i * 4] + hd[i * 4 + 1]; if (v > bv) { bv = v; bi = i; } }
const sx = bi % hw, sy = Math.floor(bi / hw);
const elev = Math.max((0.5 - (sy + 0.5) / hh) * Math.PI, (+(params.get('elev') ?? 16) * Math.PI) / 180);
const br = (sunBearing * Math.PI) / 180;
const sunDir = new THREE.Vector3(Math.sin(br) * Math.cos(elev), Math.sin(elev), -Math.cos(br) * Math.cos(elev));
const wantU = Math.atan2(sunDir.z, sunDir.x) / (2 * Math.PI) + 0.5;
const shift = Math.round(wantU * hw) - sx;
const mk = (clamp: number, gain: number) => {
  const out = new Uint16Array(hw * hh * 4);
  for (let y = 0; y < hh; y++) for (let x = 0; x < hw; x++) {
    const s = (y * hw + ((((x - shift) % hw) + hw) % hw)) * 4, d = (y * hw + x) * 4;
    const m = Math.max(hd[s], hd[s + 1], hd[s + 2]), k = (m > clamp ? clamp / m : 1) * gain;
    const below = y > hh / 2 ? 0.35 : 1;
    for (let c = 0; c < 3; c++) out[d + c] = THREE.DataUtils.toHalfFloat(hd[s + c] * k * below * (y > hh / 2 ? [1.1, 0.95, 0.8][c] : 1));
    out[d + 3] = THREE.DataUtils.toHalfFloat(1);
  }
  const t = new THREE.DataTexture(out, hw, hh, THREE.RGBAFormat, THREE.HalfFloatType);
  t.mapping = THREE.EquirectangularReflectionMapping; t.flipY = true; t.magFilter = t.minFilter = THREE.LinearFilter; t.colorSpace = THREE.LinearSRGBColorSpace; t.needsUpdate = true;
  return t;
};
const hor = new THREE.Color(0, 0, 0);
for (let x = 0; x < hw; x++) { const s = ((hh >> 1) - 12) * hw * 4 + x * 4; hor.r += Math.min(hd[s], 4) / hw; hor.g += Math.min(hd[s + 1], 4) / hw; hor.b += Math.min(hd[s + 2], 4) / hw; }
const SKY = +(params.get('sky') ?? 1.6);
const bg = mk(6, SKY), envSrc = mk(2.5, SKY);
const pm = new THREE.PMREMGenerator(renderer);
scene.environment = pm.fromEquirectangular(envSrc).texture; scene.background = bg;
scene.environmentIntensity = +(params.get('env') ?? 1.0);
const sun = new SunLight(0xffc890, +(params.get('sunI') ?? 4.5));
sun.position.copy(sunDir); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048); sun.shadow.camera.far = 400; sun.shadow.normalBias = 0.06; sun.shadow.bias = -0.0004;
scene.add(sun);
const fogDay = hor.clone().multiplyScalar(SKY * 0.8);
const fill = new THREE.HemisphereLight(0xb8c8e0, 0x8a7060, +(params.get('fill') ?? 0.9)); scene.add(fill);
scene.fog = new THREE.FogExp2(fogDay, +(params.get('fog') ?? 0.00006));

const uniforms = { time: { value: 10 }, night: { value: 0 }, fogColor: { value: fogDay.clone() }, sunDir: { value: sunDir.clone() }, sunColor: { value: new THREE.Color(1, 0.75, 0.5) } };
function setNight(n: number) {
  uniforms.night.value = n;
  scene.backgroundIntensity = 1 - n * 0.97; scene.environmentIntensity = (1 - n * 0.9) * +(params.get('env') ?? 1.0);
  fill.intensity = n > 0.5 ? 0.15 : +(params.get('fill') ?? 0.9);
  sun.intensity = n > 0.5 ? 0.25 : +(params.get('sunI') ?? 4.5) * (1 - n * 1.6); sun.color.set(n > 0.5 ? 0x8090c0 : 0xffc890);
  const f = fogDay.clone().lerp(new THREE.Color(0.02, 0.03, 0.06), n);
  (scene.fog as THREE.FogExp2).color.copy(f); uniforms.fogColor.value.copy(f);
}

// ---- post
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.18, 0.4, 2.5);
composer.addPass(bloom); composer.addPass(new OutputPass());
composer.addPass(new ShaderPass({
  uniforms: { tDiffuse: { value: null } },
  vertexShader: 'varying vec2 vUv; void main(){vUv=uv;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.);}',
  fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb;
    float l=dot(c,vec3(.299,.587,.114)); c=mix(vec3(l),c,1.05); c=clamp((c-.5)*1.06+.5,0.,1.);
    c+=mix(vec3(-.01,0.,.015),vec3(.015,.005,-.01),smoothstep(.2,.8,l));
    vec2 q=vUv-.5; c*=1.-dot(q,q)*.45; gl_FragColor=vec4(c,1.); }`,
}));

// ---- stubs
const handlers = new Set<DestructionHandler>();
const listeners = new Map<string, Set<(e: any) => void>>();
const events = {
  on(k: string, f: any) { if (!listeners.has(k)) listeners.set(k, new Set()); listeners.get(k)!.add(f); return () => listeners.get(k)!.delete(f); },
  emit(k: string, e: any) { listeners.get(k)?.forEach((f) => f(e)); },
  onAny(k: string, f: any) { return events.on(k, f); }, emitAny(k: string, e: any) { events.emit(k, e); },
};
const log: any[] = [];
events.on('world:destroyed', (e: any) => log.push(e));
const ctx = {
  THREE, scene, camera, quality, time: 0, dt: 0.016, params, uiRoot: document.body, events, rand: Math.random,
  render: { renderer, scene, uniforms, sunDirection: sunDir, timeOfDay: 17.5, fx: new Proxy({}, { get: () => () => {} }),
    light: () => ({ position: new THREE.Vector3(), intensity: 0, release() {} }) },
  cam: { camera, shake() {} },
  audio: { play: () => null },
  destruction: { impact(i: ImpactInfo) { handlers.forEach((h) => h.impact(i)); events.emit('world:impact', i); }, register(h: DestructionHandler) { handlers.add(h); return () => handlers.delete(h); }, debris() {}, setDebrisProvider() {} },
} as any as GameContext;

const world = (await createWorld(ctx, (f, l) => (hud.textContent = `${l} ${(f * 100) | 0}%`))) as World;
ctx.world = world;

// ---- camera control
let yaw = 0, pitch = 0;
const VIEWS: Record<string, number[]> = {
  // x, y(abs) or -h above ground, z, tx, ty, tz
  start: [world.startPoint.x, -1.8, world.startPoint.z, 1000, 60, -560],
  aerial: [2100, 260, -1500, 600, 80, -300],
  fidi: [560, -1.8, -560, 300, 40, -520],
  jackson: [330, -2, -905, 150, 12, -880],
};
function look(x: number, y: number, z: number, tx: number, ty: number, tz: number) {
  if (y < 0) y = world.floorHeight(x, z, world.groundHeight(x, z) + 3) - y;
  camera.position.set(x, y, z); camera.lookAt(tx, ty, tz); camera.updateMatrixWorld();
  const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); yaw = e.y; pitch = e.x;
}
function go(v: number[]) { look(v[0], v[1], v[2], v[3], v[4], v[5]); world.settle(camera.position); }
const pv = params.get('cam');
go(pv ? pv.split(',').map(Number) : VIEWS[params.get('view') ?? 'start']);
if (params.has('night')) setNight(+params.get('night')!);

function frame(dt: number) {
  ctx.time += dt; ctx.dt = dt; uniforms.time.value += dt;
  const alt = camera.position.y - world.groundHeight(camera.position.x, camera.position.z);
  sun.shadow.camera.far = Math.min(2500, 350 + alt * 4);
  camera.near = alt > 150 ? 1.5 : 0.3; camera.updateProjectionMatrix();
  world.update(dt);
  composer.render(dt);
}
function toggleAimed() {
  const hit = world.raycast(camera.position, camera.getWorldDirection(new THREE.Vector3()), 2000);
  const id = (hit?.object as any)?.id;
  if (id !== undefined) { world.buildings.setHidden(id, true); hidden.push(id); }
  return hit;
}
const hidden: number[] = [];
(window as any).__game = { ctx, world, camera, renderer, scene, frame, go, look, toggleAimed, setNight, log, THREE, composer };

const keys = new Set<string>();
addEventListener('keydown', (e) => {
  keys.add(e.code);
  if (e.code === 'KeyH') toggleAimed();
  if (e.code === 'KeyJ') while (hidden.length) world.buildings.setHidden(hidden.pop()!, false);
  if (e.code === 'KeyN') setNight(uniforms.night.value > 0.5 ? 0 : 1);
});
addEventListener('keyup', (e) => keys.delete(e.code));
renderer.domElement.addEventListener('click', () => renderer.domElement.requestPointerLock());
addEventListener('mousemove', (e) => { if (document.pointerLockElement) { yaw -= e.movementX * 0.002; pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.002)); } });
if (!manual) {
  let last = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now;
    camera.rotation.set(pitch, yaw, 0, 'YXZ');
    const sp = (keys.has('ShiftLeft') ? 250 : 25) * dt;
    const f = camera.getWorldDirection(new THREE.Vector3()), r = new THREE.Vector3().crossVectors(f, camera.up).normalize();
    if (keys.has('KeyW')) camera.position.addScaledVector(f, sp); if (keys.has('KeyS')) camera.position.addScaledVector(f, -sp);
    if (keys.has('KeyD')) camera.position.addScaledVector(r, sp); if (keys.has('KeyA')) camera.position.addScaledVector(r, -sp);
    if (keys.has('Space')) camera.position.y += sp; if (keys.has('KeyC')) camera.position.y -= sp;
    const g = world.groundHeight(camera.position.x, camera.position.z) + 1.7; if (camera.position.y < g) camera.position.y = g;
    frame(dt);
    const p = camera.position;
    hud.textContent = `${world.districtAt(p.x, p.z)?.name ?? '-'}  ${p.x | 0},${p.y | 0},${p.z | 0}\nWASD/Space/C fly, Shift fast, H hide building, J restore, N night`;
  });
}
