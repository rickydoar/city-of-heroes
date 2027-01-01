import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { SunLight } from 'three/addons/lights/SunLight.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { DestructionHandler, GameContext, ImpactInfo, Quality } from '@/contracts';
import { buildLandmarks } from '@/landmarks/system';
import { project } from '@/landmarks/geo';
import demUrl from './dem.bin?url';
import { buildBackdrop, loadCore } from './backdrop';

const params = new URLSearchParams(location.search);
const W = innerWidth, H = innerHeight;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, logarithmicDepthBuffer: false });
renderer.setSize(W, H); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 0.9;
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, W / H, 1, 40000);

// ---- terrain from the real DEM ----
const dem = new Int16Array(await (await fetch(demUrl)).arrayBuffer());
const DX = -9000, DZ = -7000, DS = 20, DW = 851, DH = 581;
const core = await loadCore();
function groundHeight(x: number, z: number) {
  if (core.inside(x, z)) return core.at(x, z);
  const fx = Math.min(DW - 1.001, Math.max(0, (x - DX) / DS)), fz = Math.min(DH - 1.001, Math.max(0, (z - DZ) / DS));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, k = j * DW + i;
  return ((dem[k] * (1 - u) + dem[k + 1] * u) * (1 - v) + (dem[k + DW] * (1 - u) + dem[k + DW + 1] * u) * v) / 10;
}
const tg = new THREE.PlaneGeometry((DW - 1) * DS, (DH - 1) * DS, DW - 1, DH - 1).rotateX(-Math.PI / 2).translate(DX + ((DW - 1) * DS) / 2, 0, DZ + ((DH - 1) * DS) / 2);
{ const p = tg.attributes.position; for (let i = 0; i < p.count; i++) { const h = dem[i] / 10; p.setY(i, core.inside(p.getX(i), p.getZ(i)) ? -30 : h < 1.2 ? Math.min(h - 3, -4) : h); } tg.computeVertexNormals(); }
const tl = async (u: string, srgb = true) => { const t = await new THREE.TextureLoader().loadAsync(u); t.wrapS = t.wrapT = THREE.RepeatWrapping; if (srgb) t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
const [gt, rockT, paveT, grimeT] = await Promise.all([tl(new URL('./assets/ground.jpg', import.meta.url).href), tl('/landmarks/tex/rock_c.jpg'), tl('/landmarks/tex/granite_c.jpg'), tl('/landmarks/tex/grime.jpg', false)]);
const tmat = new THREE.MeshStandardMaterial({ roughness: 0.95 });
tmat.onBeforeCompile = (s) => {
  Object.assign(s.uniforms, { gt: { value: gt }, rockT: { value: rockT }, paveT: { value: paveT }, grimeT: { value: grimeT } });
  s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvW=position; vN=normal;');
  s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vW; varying vec3 vN; uniform sampler2D gt, rockT, paveT, grimeT;')
    .replace('#include <map_fragment>', `
    vec2 q=vW.xz; vec3 g1=texture2D(gt,q/90.0).rgb, g2=texture2D(gt,q/700.0).rgb, g3=texture2D(gt,q/9.0).rgb;
    float n=texture2D(grimeT,q/900.0).r, n2=texture2D(grimeT,q/130.0).r;
    vec3 grass=g1*g2*g3*14.0; grass=mix(grass*vec3(0.75,0.85,0.6), grass*vec3(1.25,1.0,0.7), smoothstep(0.3,0.7,n));
    float slope=1.0-normalize(vN).y;
    vec3 rock=texture2D(rockT,(q+vW.y)/40.0).rgb*vec3(0.55,0.5,0.45);
    vec3 c=mix(grass,rock,smoothstep(0.18,0.4,slope+n2*0.1));
    float urban=step(-5600.0,q.x)*step(-2500.0,q.y)*(1.0-step(130.0,vW.y))*(1.0-step(q.x,-3300.0)*step(q.y,-300.0))*(1.0-step(2000.0,q.x)*step(q.y,-1500.0));
        vec3 city=vec3(dot(texture2D(paveT,q/12.0).rgb,vec3(0.33)))*vec3(0.36,0.35,0.34)*(0.8+0.4*n2)*(0.85+0.3*n);
    diffuseColor.rgb=mix(c,city,urban);`);
};
const terrain = new THREE.Mesh(tg, tmat); terrain.receiveShadow = true; scene.add(terrain);

// water
const wc = document.createElement('canvas'); wc.width = wc.height = 512;
{ const g = wc.getContext('2d')!, S = 512, im = g.createImageData(S, S); const waves = Array.from({ length: 48 }, (_, i) => { const f = 3 + i * 0.7, a = (Math.random() - 0.5) * 2.6 + (i % 5 === 0 ? 1.5 : 0); return [Math.round(Math.cos(a) * f), Math.round(Math.sin(a) * f), Math.random() * 6.28, 1 / (1 + f * 0.15)]; });
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) { let dx = 0, dy = 0; for (const [a, b, p, w] of waves) { const f = Math.hypot(a, b) || 1, s = Math.cos(((a * x + b * y) / S) * 6.283 + p) * w; dx += (s * a) / f; dy += (s * b) / f; } const o = (y * S + x) * 4; im.data[o] = 128 + dx * 10; im.data[o + 1] = 128 + dy * 10; im.data[o + 2] = 255; im.data[o + 3] = 255; }
  g.putImageData(im, 0, 0); }
const wn = new THREE.CanvasTexture(wc); wn.wrapS = wn.wrapT = THREE.RepeatWrapping; wn.anisotropy = 8;
const wmat = new THREE.ShaderMaterial({
  uniforms: { wn: { value: wn }, sky: { value: null as THREE.Texture | null }, rot: { value: 0 }, sunD: { value: new THREE.Vector3() }, sunC: { value: new THREE.Color() }, fogC: { value: new THREE.Color() }, gain: { value: 1 } },
  vertexShader: `varying vec3 vW; void main(){ vW=position; gl_Position=projectionMatrix*viewMatrix*vec4(position,1.0);} `,
  fragmentShader: `uniform sampler2D wn, sky; uniform float rot, gain; uniform vec3 sunD, sunC, fogC; varying vec3 vW;
  void main(){
    vec3 V=normalize(cameraPosition-vW); float dist=length(cameraPosition-vW);
    vec2 a=texture2D(wn,vW.xz/17.0).xy-.5, b=texture2D(wn,mat2(.8,.6,-.6,.8)*vW.xz/61.0).xy-.5, c=texture2D(wn,mat2(.3,.95,-.95,.3)*vW.xz/233.0).xy-.5;
    float gust=0.6+0.8*texture2D(wn,vW.xz/2900.0).x;
    vec2 w=(a*0.35+b*0.35+c*0.25)*gust*mix(0.5,0.1,smoothstep(100.0,2500.0,dist));
    vec3 N=normalize(vec3(w.x,1.0,w.y)); vec3 R=reflect(-V,N); R.y=abs(R.y)+0.04;
    float cs=cos(rot), sn=sin(rot); vec3 r=vec3(cs*R.x-sn*R.z,R.y,sn*R.x+cs*R.z);
    vec2 uv=vec2(atan(r.z,r.x)/6.2832+0.5, asin(clamp(r.y,-1.0,1.0))/3.1416+0.5);
    vec3 env=min(textureLod(sky,uv,0.0).rgb,vec3(4.0))*gain;
    float F=0.02+0.98*pow(1.0-max(dot(N,V),0.0),5.0);
    F=min(F,0.55); vec3 col=mix(vec3(0.018,0.04,0.045)*(0.15+sunC.g*0.5), env*vec3(0.75,0.88,1.0), F);
    col+=sunC*pow(max(dot(R,sunD),0.0),700.0)*4.0;
    col=mix(col,fogC,1.0-exp(-pow(dist*0.00011,2.0)));
    gl_FragColor=vec4(col,1.0);
  }`,
});
const water = new THREE.Mesh(new THREE.PlaneGeometry(120000, 120000).rotateX(-Math.PI / 2), wmat);
scene.add(water);

// ---- lighting ----
const pm = new THREE.PMREMGenerator(renderer);
async function env(name: string) {
  const t = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(new URL(`./assets/${name}.hdr`, import.meta.url).href);
  t.mapping = THREE.EquirectangularReflectionMapping;
  const { data, width, height } = t.image as any; let best = 0, bi = 0;
  for (let i = 0; i < width * height; i++) { const l = data[i * 4] + data[i * 4 + 1]; if (l > best) { best = l; bi = i; } }
  const u = (bi % width) / width, v = Math.floor(bi / width) / height, az = (u - 0.5) * Math.PI * 2, el = (0.5 - v) * Math.PI;
  const dir = new THREE.Vector3(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  // horizon color
  if (name === 'night') for (let i = 0; i < data.length; i += 4) { const l = data[i + 1]; data[i] = l * 0.45; data[i + 1] = l * 0.7; data[i + 2] = l * 1.4; }
  const hz = new THREE.Color(0, 0, 0); const row = Math.floor(height * 0.47); for (let x = 0; x < width; x++) { const k = (row * width + x) * 4; hz.r += data[k] / width; hz.g += data[k + 1] / width; hz.b += data[k + 2] / width; }
  for (let i = 0; i < data.length; i++) if (data[i] > 12) data[i] = 12;
  t.needsUpdate = true;
  const cl = new Float32Array(data); for (let i = 0; i < cl.length; i++) cl[i] = Math.min(cl[i], 6);
  const t2 = new THREE.DataTexture(cl, width, height, THREE.RGBAFormat, THREE.FloatType); t2.mapping = t.mapping; t2.flipY = t.flipY; t2.minFilter = t2.magFilter = THREE.LinearFilter; t2.colorSpace = t.colorSpace; t2.needsUpdate = true;
  let avg = 0, cnt = 0; for (let i = 0; i < (width * height) / 2; i += 7) { avg += Math.min(6, data[i * 4 + 1]); cnt++; } avg /= cnt;
  return { bg: t, env: pm.fromEquirectangular(t2).texture, dir, hz, avg };
}
const day = await env('day'), night = await env('night');
const sun = new SunLight(0xffd2a0, 4.2); sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.camera.far = 2500; sun.shadow.normalBias = 0.6; sun.shadow.bias = -0.0004; scene.add(sun);
const uniforms = { time: { value: 10 }, night: { value: 0 }, fogColor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunColor: { value: new THREE.Color(1, 0.85, 0.7) }, skyFill: { value: new THREE.Color() } };
const fill = new THREE.HemisphereLight(0x9abbe6, 0xc88a62, 0.8); scene.add(fill);
const backdrop = await buildBackdrop(core, uniforms.night); backdrop.city.visible = params.has('city'); scene.add(backdrop.group);
let sunAz = Number(params.get('az') ?? 250), sunEl = (Number(params.get('el') ?? 16) * Math.PI) / 180;
function setNight(n: number) {
  uniforms.night.value = n; const e = n > 0.5 ? night : day;
  // rotate the sky so the sun sits at compass bearing sunAz
  const want = new THREE.Vector3(Math.sin((sunAz * Math.PI) / 180), 0, -Math.cos((sunAz * Math.PI) / 180));
  const rot = Math.atan2(want.x, want.z) - Math.atan2(e.dir.x, e.dir.z);
  scene.background = e.bg; scene.environment = e.env; scene.backgroundRotation.y = rot; scene.environmentRotation.y = rot;
  const d = e.dir.clone().applyAxisAngle(new THREE.Vector3(0, 1, 0), rot);
  if (n <= 0.5) { d.y = 0; d.normalize().multiplyScalar(Math.cos(sunEl)); d.y = Math.sin(sunEl); }
  if (n > 0.5) { d.set(-0.4, 0.7, 0.5).normalize(); sun.color.set(0x8cb0e8); sun.intensity = 0.3; scene.environmentIntensity = 0.05 / e.avg; scene.backgroundIntensity = 0.06 / e.avg; renderer.toneMappingExposure = 1.2; fill.color.set(0x4a5068); fill.groundColor.set(0x3c3438); fill.intensity = 0.6; }
  else { sun.color.set(0xffc890); sun.intensity = 4.5; scene.environmentIntensity = 0.55; scene.backgroundIntensity = 0.9; renderer.toneMappingExposure = 0.85; fill.color.set(0x9abbe6); fill.groundColor.set(0xc88a62); fill.intensity = 0.7; }
  uniforms.sunColor.value.copy(sun.color).multiplyScalar(sun.intensity); uniforms.skyFill.value.copy(fill.color).multiplyScalar(fill.intensity);
  sun.position.copy(d); uniforms.sunDir.value.copy(d);
  uniforms.fogColor.value.copy(e.hz).multiplyScalar(scene.backgroundIntensity);
  scene.fog = new THREE.FogExp2(uniforms.fogColor.value, 0.00011);
  const wu = wmat.uniforms; wu.sky.value = e.bg; wu.rot.value = rot; wu.sunD.value.copy(d); wu.sunC.value.copy(sun.color).multiplyScalar(sun.intensity * 0.5); wu.fogC.value.copy(uniforms.fogColor.value); wu.gain.value = scene.backgroundIntensity;
}
setNight(Number(params.get('night') ?? 0));

// ---- stub context ----
const handlers: DestructionHandler[] = []; const bus = new Map<string, ((e: any) => void)[]>();
const log: any[] = [];
const on = (k: string, f: (e: any) => void) => { bus.set(k, [...(bus.get(k) ?? []), f]); return () => {}; };
const emit = (k: string, e: any) => { log.push([k, e?.id ?? e?.kind, e?.section]); bus.get(k)?.forEach(f => f(e)); };
const ctx = {
  THREE, scene, camera, quality: (params.get('q') ?? 'high') as Quality, time: 0, dt: 0.016, params, uiRoot: document.body, rand: Math.random,
  events: { on, emit, onAny: on, emitAny: emit },
  render: { renderer, scene, uniforms, sunDirection: uniforms.sunDir.value, light: () => ({ release() {} }) },
  cam: { camera, shake() {} }, audio: { play: () => null },
  world: { seaLevel: 0, groundHeight, isWater: (x: number, z: number) => groundHeight(x, z) < 0.3, geoToWorld: (la: number, lo: number) => { const [x, z] = project(la, lo); return new THREE.Vector3(x, 0, z); } },
  destruction: { register: (h: DestructionHandler) => { handlers.push(h); return () => {}; }, impact: (i: ImpactInfo) => handlers.forEach(h => h.impact(i)), debris() {} },
  player: { position: camera.position },
} as unknown as GameContext;

const t0 = performance.now();
const lazy = import.meta.glob<Record<string, any>>('/src/landmarks/defs/*.ts');
const solo = params.get('solo');
const files = Object.keys(lazy).filter(f => !f.endsWith('/index.ts') && (!solo || solo.split(',').some(n => f.endsWith(`/${n}.ts`))));
const lm = await buildLandmarks(ctx, (await Promise.all(files.map(f => lazy[f]()))).flatMap(m => Object.values(m)).filter((d: any) => d?.build));
const buildMs = performance.now() - t0;

const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 }));
composer.addPass(new RenderPass(scene, camera));
const bloom = new UnrealBloomPass(new THREE.Vector2(W, H), 0.35, 0.5, 1.6); composer.addPass(bloom); composer.addPass(new OutputPass());

// ---- camera ----
const target = new THREE.Vector3(); let cur = lm.debug[0];
const L = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z).applyMatrix4(cur.frame);
function view(id: string, v?: number[]) {
  cur = lm.debug.find(d => d.id === id) ?? cur; const e = Math.max(...cur.def.extent);
  const c = v ?? cur.def.view ?? [e * 1.6, e * 0.9, e * 2.2, 0, e * 0.4, 0];
  camera.position.copy(L(c[0], c[1], c[2])); target.copy(L(c[3], c[4], c[5]));
  camera.position.y = Math.max(camera.position.y, groundHeight(camera.position.x, camera.position.z) + 2, 2);
  camera.lookAt(target); sel.value = cur.id;
}
function hit(x: number, y: number, z: number, power = 40, radius = 10, type: any = 'physical') {
  // fire from the camera toward the local point
  const p = L(x, y, z), d = p.clone().sub(camera.position).normalize(); const h = lm.raycast(camera.position, d, 20000);
  ctx.destruction.impact({ point: h && h.point.distanceTo(p) < 80 ? h.point : p, radius, power, type, dir: d, byPlayer: true }); return h?.object;
}
function frame(dt = 0.016) {
  uniforms.time.value += dt; lm.update!(dt);
  const d = camera.position.distanceTo(target); camera.near = Math.min(5, Math.max(0.3, d / 400)); camera.updateProjectionMatrix();
  sun.shadow.camera.far = Math.min(4000, Math.max(300, d * 2.5)); sun.shadow.normalBias = Math.max(0.05, d / 1500);
  bloom.strength = uniforms.night.value > 0.5 ? 0.5 : 0.2; bloom.threshold = uniforms.night.value > 0.5 ? 0.9 : 2.5;
  composer.render(dt);
}

const ui = document.getElementById('ui')!; const sel = document.createElement('select');
for (const d of lm.debug) sel.add(new Option(d.id, d.id)); sel.onchange = () => view(sel.value);
const btn = (t: string, f: () => void) => { const b = document.createElement('button'); b.textContent = t; b.onclick = f; ui.append(b); };
ui.append(sel); btn('night', () => setNight(uniforms.night.value > 0.5 ? 0 : 1)); btn('repair', () => lm.repair()); btn('city', () => { backdrop.city.visible = !backdrop.city.visible; });
for (const l of [null, 0, 1, 2]) btn(l === null ? 'auto' : 'L' + l, () => lm.debug.forEach(d => d.setLod(l)));
ui.append(document.createElement('br'), 'drag orbit, wheel zoom, WASD/QE fly, click = hit, shift+click = heavy hit');
if (params.has('shot')) ui.style.display = 'none';
let drag = false, moved = 0; const keys = new Set<string>();
renderer.domElement.onpointerdown = () => { drag = true; moved = 0; }; onpointerup = (e) => {
  if (drag && moved < 4) { const r = new THREE.Raycaster(); r.setFromCamera(new THREE.Vector2((e.clientX / W) * 2 - 1, -(e.clientY / H) * 2 + 1), camera); const h = lm.raycast(r.ray.origin, r.ray.direction, 20000); if (h) ctx.destruction.impact({ point: h.point, radius: e.shiftKey ? 30 : 6, power: e.shiftKey ? 100 : 25, type: 'physical', dir: r.ray.direction, byPlayer: true }); }
  drag = false; };
onpointermove = (e) => { if (!drag) return; moved += Math.abs(e.movementX) + Math.abs(e.movementY); const s = new THREE.Spherical().setFromVector3(camera.position.clone().sub(target)); s.theta -= e.movementX * 0.005; s.phi = Math.min(3, Math.max(0.05, s.phi - e.movementY * 0.005)); camera.position.setFromSpherical(s).add(target); camera.lookAt(target); };
onwheel = (e) => { camera.position.sub(target).multiplyScalar(e.deltaY > 0 ? 1.1 : 0.9).add(target); };
onkeydown = (e) => keys.add(e.code); onkeyup = (e) => keys.delete(e.code);

view(params.get('view') ?? lm.debug[0].id);
(window as any).__game = { ctx, lm, view, hit, frame, setNight, log, buildMs, L, camera, target, THREE, groundHeight, backdrop, setAz: (a: number, el?: number) => { sunAz = a; if (el) sunEl = (el * Math.PI) / 180; setNight(uniforms.night.value); }, fov: (f: number) => { camera.fov = f; }, cam: (c: number[]) => { camera.position.set(c[0], c[1], c[2]); target.set(c[3], c[4], c[5]); camera.lookAt(target); }, step: (s: number) => { for (let t = 0; t < s; t += 0.05) { uniforms.time.value += 0.05; lm.update!(0.05); } }, info: () => ({ ...renderer.info.render, tris: lm.debug.map(d => [d.id, d.tris, d.sections.length]) }) };
frame();
(window as any).__ready = true;
if (!params.has('shot')) { let last = performance.now(); renderer.setAnimationLoop(() => {
  const now = performance.now(), dt = Math.min(0.05, (now - last) / 1000); last = now;
  const sp = camera.position.distanceTo(target) * 0.6 * dt, f = new THREE.Vector3(); camera.getWorldDirection(f); const r = f.clone().cross(camera.up).normalize(), m = new THREE.Vector3();
  if (keys.has('KeyW')) m.add(f); if (keys.has('KeyS')) m.sub(f); if (keys.has('KeyD')) m.add(r); if (keys.has('KeyA')) m.sub(r); if (keys.has('KeyE')) m.y++; if (keys.has('KeyQ')) m.y--;
  m.multiplyScalar(sp); camera.position.add(m); target.add(m); frame(dt); }); }
