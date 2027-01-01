import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import type { GameContext, ImpactInfo, DestructionHandler, Quality } from '@/contracts';
import { createLandmarks } from '@/landmarks3/index';
import terrainMeta from './assets/terrain.json';
import { addContext } from './context';

const params = new URLSearchParams(location.search);
const shot = params.has('shot');
if (shot) document.body.classList.add('shot');
const id = params.get('l') ?? 'paintedLadies';
const night = +(params.get('night') ?? 0);
const quality = (params.get('q') ?? 'high') as Quality;

const KX = 111320 * Math.cos(37.788 * Math.PI / 180);
const geoToWorld = (lat: number, lon: number) => new THREE.Vector3((lon + 122.4075) * KX, 0, -(lat - 37.788) * 110574);
const SITES: Record<string, [number, number]> = { palaceFineArts: [37.8029, -122.4484], paintedLadies: [37.7762, -122.4328], sutro: [37.7552, -122.4528], oraclePark: [37.7786, -122.3893], alcatraz: [37.8267, -122.4230], cityHall: [37.7793, -122.4193], ghirardelli: [37.8059, -122.4229], conservatory: [37.7726, -122.4602] };

type Meta = { R: number; N: number; MN: number; h: number; m: number; detail?: { x0: number; z0: number; step: number; nx: number; nz: number; h: number } };
const buf = await (await fetch(new URL('./assets/terrain.bin', import.meta.url))).arrayBuffer();
const patches = Object.entries(terrainMeta as Record<string, Meta>).map(([k, m]) => ({
  k, m, o: geoToWorld(...SITES[k]), h: new Int16Array(buf, m.h, m.N * m.N), mask: new Uint8Array(buf, m.m, m.MN * m.MN),
  det: m.detail ? new Int16Array(buf, m.detail.h, m.detail.nx * m.detail.nz) : null,
}));
const bil = (a: Int16Array, nx: number, nz: number, fx: number, fz: number) => {
  fx = Math.max(0, Math.min(nx - 1.001, fx)); fz = Math.max(0, Math.min(nz - 1.001, fz));
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, g = (p: number, q: number) => a[q * nx + p] / 10;
  return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - v) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * v;
};
function groundHeight(x: number, z: number) {
  if (params.has('flat')) return 10;
  for (const p of patches) {
    const lx = x - p.o.x, lz = z - p.o.z, { R, N, detail: d } = p.m;
    if (Math.abs(lx) > R + 500 || Math.abs(lz) > R + 500) continue;
    if (d && p.det) { const fx = (lx - d.x0) / d.step, fz = (lz - d.z0) / d.step; if (fx >= 0 && fz >= 0 && fx < d.nx - 1 && fz < d.nz - 1) return bil(p.det, d.nx, d.nz, fx, fz); }
    return bil(p.h, N, N, (lx + R) / (2 * R) * (N - 1), (lz + R) / (2 * R) * (N - 1));
  }
  return 0;
}

// ---------- renderer ----------
const W = innerWidth, H = innerHeight;
const renderer = new THREE.WebGLRenderer({ antialias: false, preserveDrawingBuffer: true });
renderer.setSize(W, H); renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = +(params.get('exp') ?? (night > 0.5 ? 1.3 : 0.9));
renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
document.body.appendChild(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(50, W / H, 0.5, 12000);

// ---------- sky ----------
const hdr = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(new URL(night > 0.5 ? './assets/dusk.hdr' : './assets/sky.hdr', import.meta.url).href);
const { data, width: hw, height: hh } = hdr.image as unknown as { data: Float32Array; width: number; height: number };
let best = 0, bi = 0;
for (let i = 0; i < hw * hh / 2; i++) { const l = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]; if (l > best) { best = l; bi = i; } }
const su = (bi % hw + 0.5) / hw;
const sunAz0 = (su - 0.5) * Math.PI * 2;
let mean = 0;
for (let i = 0; i < hw * hh * 0.45; i++) mean += Math.min(data[i * 4 + 1], best * 0.01);
mean /= hw * hh * 0.45;
const gain = (night > 0.5 ? 0.025 : 0.5) / mean;
for (let i = 0; i < data.length; i++) if (i % 4 !== 3) data[i] *= gain;
const env = data.slice();
let avg = [0, 0, 0], cnt = 0;
for (let y = Math.floor(hh * 0.44); y < hh * 0.49; y++) for (let x = 0; x < hw; x += 8) { const i = (y * hw + x) * 4; for (let c = 0; c < 3; c++) avg[c] += Math.min(data[i + c], 4); cnt++; }
avg = avg.map((v) => v / cnt);
for (let i = 0; i < hw * hh; i++) {
  const y = Math.floor(i / hw) / hh;
  for (let c = 0; c < 3; c++) {
    let v = Math.min(env[i * 4 + c], 6);
    if (y > 0.5) { const t = Math.min(1, (y - 0.5) * 12); const gnd = [0.32, 0.29, 0.25][c] * (avg[1] * 0.8); v = v * (1 - t) + gnd * t; }
    env[i * 4 + c] = v;
  }
}
const mk = (d: Float32Array) => { const t = new THREE.DataTexture(new Uint16Array(d.length).map((_, i) => THREE.DataUtils.toHalfFloat(d[i])), hw, hh, THREE.RGBAFormat, THREE.HalfFloatType); t.mapping = THREE.EquirectangularReflectionMapping; t.flipY = true; t.magFilter = t.minFilter = THREE.LinearFilter; t.colorSpace = THREE.LinearSRGBColorSpace; t.needsUpdate = true; return t; };
const pm = new THREE.PMREMGenerator(renderer);
scene.environment = pm.fromEquirectangular(mk(env)).texture;
scene.background = mk(env.map((v, i) => (i % 4 === 3 ? 1 : Math.floor(i / 4 / hw) / hh > 0.5 ? avg[i % 4] : v)));
scene.environmentIntensity = +(params.get('env') ?? (night > 0.5 ? 0.8 : 0.9));
scene.backgroundIntensity = night > 0.5 ? 0.6 : 1.0;

// ---------- landmark ----------
params.set('landmarks3', params.get('all') ? '' : id);
if (params.has('all')) params.delete('landmarks3');
const handlers: DestructionHandler[] = [];
const listeners = new Map<string, ((e: any) => void)[]>();
const log: string[] = [];
const uniforms = { time: { value: 1.3 }, night: { value: night }, fogColor: { value: new THREE.Color() }, sunDir: { value: new THREE.Vector3() }, sunColor: { value: new THREE.Color() } };
const ctx = {
  THREE, scene, camera, quality, time: 0, dt: 0.016, params, uiRoot: document.getElementById('ui'),
  events: { on: () => () => {}, emit: (k: string, e: any) => log.push(k + ' ' + (e.kind ?? '')), onAny: (k: string, f: any) => { listeners.set(k, [...(listeners.get(k) ?? []), f]); return () => {}; }, emitAny: (k: string, e: any) => { log.push(k + ' ' + (e?.part ?? e?.id)); listeners.get(k)?.forEach((f) => f(e)); } },
  render: { renderer, scene, uniforms, light: (p: THREE.Vector3, c: number, i: number, r: number) => { const l = new THREE.PointLight(c, i * Math.pow(r * 0.3, 1.4) * 0.5 * 1.5, r, 1.4); l.position.copy(p); scene.add(l); return { position: l.position, intensity: i, release: () => scene.remove(l) }; } },
  cam: { shake() {} }, audio: { play: () => null },
  world: { seaLevel: 0, geoToWorld, groundHeight },
  destruction: { register: (h: DestructionHandler) => { handlers.push(h); return () => {}; }, impact: (i: ImpactInfo) => handlers.forEach((h) => h.impact(i)), debris() {} },
  rand: Math.random,
} as unknown as GameContext;
const t0 = performance.now();
const lm = await createLandmarks(ctx);
const loadMs = performance.now() - t0;
const site = lm.debug.sites.find((s) => s.id === id)!;
const O = site.origin;

// ---------- ground ----------
const patch = patches.find((p) => p.k === id)!;
const tl = new THREE.TextureLoader();
const tex = async (n: string) => { const t = await tl.loadAsync(n); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8; return t; };
const [tA, tG, tP] = await Promise.all([tex(new URL('./assets/asphalt.jpg', import.meta.url).href), tex(new URL('./assets/grass.jpg', import.meta.url).href), tex(new URL('./assets/paving.jpg', import.meta.url).href)]);
{
  const { R, MN } = patch.m;
  const md = new Uint8Array(MN * MN * 4);
  for (let i = 0; i < MN * MN; i++) {
    const c = patch.mask[i];
    let g = c === 2 || c === 5 || c === 6 ? 1 : 0, a = c === 1 ? 1 : 0, w = c === 8 ? 1 : 0;
    if (id === 'alcatraz' || id === 'sutro') { g = c === 1 ? 0 : 1; }
    if (id === 'cityHall' || id === 'oraclePark' || id === 'ghirardelli') { a = 0; w = 0; }
    if (id === 'paintedLadies') { const lx = (i % MN + 0.5) / MN * 2 * R - R, lz = (Math.floor(i / MN) + 0.5) / MN * 2 * R - R, u = lx * 0.988 - lz * 0.156; a = u > -24 && u < -10 && Math.abs(lz) < 120 ? 1 : 0; g = u < -27 && u > -200 && Math.abs(lz) < 110 ? 1 : 0; }
    md.set([g * 255, a * 255, w * 255, 255], i * 4);
  }
  const mt = new THREE.DataTexture(md, MN, MN); mt.magFilter = mt.minFilter = THREE.LinearFilter; mt.needsUpdate = true;
  const seg = 320, geo = new THREE.PlaneGeometry(R * 2, R * 2, seg, seg).rotateX(-Math.PI / 2);
  const P = geo.attributes.position;
  for (let i = 0; i < P.count; i++) {
    let y = groundHeight(O.x + P.getX(i), O.z + P.getZ(i));
    if (y < -0.5) y = -6;
    if (id === 'sutro') { const e = Math.max(Math.abs(P.getX(i)), Math.abs(P.getZ(i))) / R; y -= Math.max(0, e - 0.6) * 500; }
    P.setY(i, y);
  }
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ roughness: 0.92 });
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, { tA: { value: tA }, tG: { value: tG }, tP: { value: tP }, tM: { value: mt } });
    s.vertexShader = s.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vG; varying vec3 vGN;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG=position; vGN=normal;');
    s.fragmentShader = s.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vG; varying vec3 vGN; uniform sampler2D tA,tG,tP,tM;').replace('#include <map_fragment>', `
      vec4 m = texture2D(tM, vG.xz/${(R * 2).toFixed(1)}+0.5);
      float n = texture2D(tP, vG.xz/97.0).g*1.6+texture2D(tA, vG.xz/23.0).g;
      vec3 a = mix(texture2D(tA, vG.xz/9.0).rgb, texture2D(tA, vG.zx/23.0).rgb, 0.5)*0.8;
      vec3 g = texture2D(tG, vG.xz/4.0).rgb*0.6+texture2D(tG, vG.xz/17.0).rgb*0.4;
      g = mix(vec3(dot(g,vec3(0.33))), g, 0.75)*(0.6+0.7*n);
      vec3 p = texture2D(tP, vG.xz/6.0).rgb*0.85*(0.8+0.3*n);
      vec3 c = mix(mix(p,a,smoothstep(0.3,0.7,m.g)), g, smoothstep(0.3,0.7,m.r));
      float slope = 1.0-smoothstep(0.6,0.85,normalize(vGN).y);
      c = mix(c, vec3(0.2,0.17,0.13)*(0.5+n), slope*${id === 'alcatraz' ? '1.0' : '0.3'});
      diffuseColor.rgb = c;`);
  };
  const ground = new THREE.Mesh(geo, mat); ground.position.set(O.x, 0, O.z); ground.receiveShadow = true; scene.add(ground);
  const outer = new THREE.Mesh(new THREE.RingGeometry(R * 0.98, 9000, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: id === 'alcatraz' ? 0x000000 : 0x4a4a44, roughness: 1 }));
  outer.position.set(O.x, id === 'alcatraz' ? -20 : id === 'sutro' ? 2 : groundHeight(O.x + R - 1, O.z) - 3, O.z); scene.add(outer);
  if (id !== 'alcatraz') {
    const hg = new THREE.CylinderGeometry(2600, 2600, 1, 256, 1, true), hp = hg.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const a = Math.atan2(hp.getZ(i), hp.getX(i));
      const n = Math.sin(a * 3 + 1) * 0.5 + Math.sin(a * 7 + 2) * 0.3 + Math.sin(a * 17) * 0.12 + Math.sin(a * 41 + 1) * 0.05;
      hp.setY(i, hp.getY(i) > 0 ? (id === 'sutro' ? 60 : O.y) + 20 + 70 * n : -50);
    }
    const hills = new THREE.Mesh(hg, new THREE.MeshBasicMaterial({ color: new THREE.Color(avg[0], avg[1], avg[2]).multiplyScalar(night > 0.5 ? 0.3 : 0.8), side: THREE.BackSide, fog: false }));
    hills.position.set(O.x, 0, O.z); scene.add(hills);
  }
  const water = new THREE.Mesh(new THREE.PlaneGeometry(16000, 16000).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ color: 0x1c2c30, roughness: 0.12, metalness: 0.1 }));
  water.position.set(O.x, 0, O.z); scene.add(water);
}

// ---------- camera & sun ----------
const views = site.views ?? [{ name: 'default', eye: [80, 60, 80], at: [0, 10, 0] }];
const controls = new OrbitControls(camera, renderer.domElement);
function setView(i: number) {
  const v = views[i % views.length];
  const eye = params.get('eye')?.split(',').map(Number) ?? v.eye, at = params.get('at')?.split(',').map(Number) ?? v.at;
  camera.position.set(O.x + eye[0], O.y + eye[1], O.z + eye[2]);
  const g = groundHeight(camera.position.x, camera.position.z); if (camera.position.y < g + 1.5) camera.position.y = g + 1.5;
  controls.target.set(O.x + at[0], O.y + at[1], O.z + at[2]);
  camera.fov = +(params.get('fov') ?? v.fov ?? 50); camera.updateProjectionMatrix(); controls.update();
}
setView(+(params.get('v') ?? 0));

const sun = new THREE.DirectionalLight(night > 0.5 ? 0x8090c0 : 0xffdcb4, night > 0.5 ? 0.12 : +(params.get('sunI') ?? 3.6));
sun.castShadow = true; sun.shadow.mapSize.set(4096, 4096); sun.shadow.bias = -0.0004; sun.shadow.normalBias = 0.05;
scene.add(sun, sun.target);
const ext: Record<string, number> = { paintedLadies: 60, sutro: 200, oraclePark: 190, alcatraz: 280, palaceFineArts: 150, cityHall: 100, conservatory: 60, ghirardelli: 100 };
function placeSun() {
  const toCam = camera.position.clone().sub(controls.target); const camAz = Math.atan2(toCam.z, toCam.x);
  const az = camAz + (+(params.get('sun') ?? 50)) * Math.PI / 180;
  const el = (+(params.get('el') ?? 32)) * Math.PI / 180;
  const d = new THREE.Vector3(Math.cos(az) * Math.cos(el), Math.sin(el), Math.sin(az) * Math.cos(el));
  const rot = -(az - sunAz0);
  scene.backgroundRotation.y = rot; scene.environmentRotation.y = rot;
  const e = ext[id] ?? 100, c = id === 'sutro' ? O.clone().setY(O.y + 120) : O.clone();
  sun.target.position.copy(c); sun.position.copy(c).addScaledVector(d, 600);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -e; sc.right = sc.top = e; sc.near = 100; sc.far = 1400; sc.updateProjectionMatrix();
  uniforms.sunDir.value.copy(d);
}
placeSun();
scene.fog = new THREE.FogExp2(new THREE.Color(avg[0], avg[1], avg[2]).multiplyScalar(night > 0.5 ? 0.6 : 0.9), +(params.get('fog') ?? 0.00025));

// ---------- post: SSAO + bloom + grade ----------
const rt = new THREE.WebGLRenderTarget(W, H, { type: THREE.HalfFloatType, samples: 4 });
const composer = new EffectComposer(renderer, rt);
composer.addPass(new RenderPass(scene, camera));
const depthRT = new THREE.WebGLRenderTarget(W, H, { depthTexture: new THREE.DepthTexture(W, H, THREE.FloatType) });
const depthMat = new THREE.MeshBasicMaterial({ colorWrite: false });
const aoRT = new THREE.WebGLRenderTarget(W, H);
const vs = 'varying vec2 vUv; void main(){vUv=uv; gl_Position=vec4(position.xy,0.,1.);}';
const aoMat = new THREE.ShaderMaterial({
  vertexShader: vs, uniforms: { tD: { value: depthRT.depthTexture }, uP: { value: camera.projectionMatrix }, uPi: { value: camera.projectionMatrixInverse }, uR: { value: 1.5 } },
  fragmentShader: `varying vec2 vUv; uniform sampler2D tD; uniform mat4 uP,uPi; uniform float uR;
  vec3 vp(vec2 uv){float d=texture2D(tD,uv).x; vec4 p=uPi*vec4(uv*2.-1.,d*2.-1.,1.); return p.xyz/p.w;}
  void main(){ float d=texture2D(tD,vUv).x; if(d>=1.){gl_FragColor=vec4(1.);return;}
    vec3 p=vp(vUv); vec3 n=normalize(cross(dFdx(p),dFdy(p)));
    float R=clamp(-p.z*0.03,uR*0.5,uR*4.); float occ=0.; float rnd=fract(52.9829189*fract(dot(gl_FragCoord.xy,vec2(0.06711056,0.00583715))));
    for(int i=0;i<16;i++){float f=(float(i)+rnd)/16.; float a=float(i)*2.39996+rnd*6.28; vec3 dir=vec3(cos(a),sin(a),fract(rnd*7.+f*3.7)*2.-1.);
      dir=normalize(dir-n*dot(dir,n)*0.9+n*0.6); vec3 s=p+dir*R*(0.15+f*f);
      vec4 c=uP*vec4(s,1.); vec2 uv=c.xy/c.w*0.5+0.5; float sz=vp(uv).z; float dz=sz-s.z;
      occ+=step(0.03*R,dz)*(1.-smoothstep(R,R*2.5,dz));}
    gl_FragColor=vec4(vec3(1.-occ/16.*0.9),1.);}`,
});
const aoQuad = new FullScreenQuad(aoMat);
const grade = new ShaderPass({
  uniforms: { tDiffuse: { value: null }, tAO: { value: null }, uPx: { value: new THREE.Vector2(1 / W, 1 / H) }, uAO: { value: params.has('noao') ? 0 : 1 } },
  vertexShader: vs,
  fragmentShader: `varying vec2 vUv; uniform sampler2D tDiffuse,tAO; uniform vec2 uPx; uniform float uAO;
  void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb; float ao=0.; for(int i=-2;i<=2;i++)for(int j=-2;j<=2;j++) ao+=texture2D(tAO,vUv+vec2(i,j)*uPx*1.2).r; ao/=25.;
    c*=mix(1.,ao,uAO*0.85); float l=dot(c,vec3(0.2126,0.7152,0.0722)); c=mix(vec3(l),c,0.95);
    vec2 q=vUv-0.5; c*=1.-dot(q,q)*0.35; gl_FragColor=vec4(c,1.);}`,
});
grade.uniforms.tAO.value = aoRT.texture;
composer.addPass(grade);
composer.addPass(new UnrealBloomPass(new THREE.Vector2(W, H), night > 0.5 ? 0.45 : 0.12, 0.5, night > 0.5 ? 0.9 : 2.5));
composer.addPass(new OutputPass());

function render() {
  if (!params.has('noao')) {
    const bg = scene.background; scene.background = null; renderer.shadowMap.autoUpdate = false;
    const saved: [THREE.Mesh, THREE.Material | THREE.Material[]][] = [];
    scene.traverse((o) => { const m = o as THREE.Mesh; if (m.isMesh) { saved.push([m, m.material]); m.material = m.customDepthMaterial ?? depthMat; } });
    renderer.setRenderTarget(depthRT); renderer.clear(); renderer.render(scene, camera);
    for (const [m, mat] of saved) m.material = mat;
    scene.background = bg; renderer.shadowMap.autoUpdate = true;
    renderer.setRenderTarget(aoRT); aoQuad.render(renderer); renderer.setRenderTarget(null);
  }
  composer.render();
}
function step(n = 1, dt = 1 / 30) { for (let i = 0; i < n; i++) { uniforms.time.value += dt; ctx.time += dt; lm.update?.(dt); } }

const ray = new THREE.Raycaster();
function hitScreen(x: number, y: number, power: number, radius = 4 + power * 0.3, type: ImpactInfo['type'] = 'physical') {
  ray.setFromCamera(new THREE.Vector2(x * 2 - 1, 1 - y * 2), camera);
  const h = lm.raycast(ray.ray.origin, ray.ray.direction, 5000);
  if (h) ctx.destruction.impact({ point: h.point, radius, power, type, dir: ray.ray.direction.clone(), byPlayer: true });
  return h ? { dist: h.dist, surface: h.surface, object: h.object } : null;
}

if (!params.has('bare')) await addContext(scene, id, O, groundHeight, (x, z) => lm.floorHeight(x, z, 1e5) !== null, views.map((v) => new THREE.Vector3(...v.eye)));
if (params.has('lod')) lm.debug.forceLod(+params.get('lod')!);
step(2, 0.6);

(window as any).__game = {
  ctx, lm, THREE, camera, controls, log, loadMs, render, step, hitScreen,
  view(i: number) { setView(i); placeSun(); step(); render(); },
  views: views.map((v) => v.name),
};

if (shot) { render(); (window as any).__ready = true; }
else {
  const ui = document.getElementById('ui')!;
  ui.innerHTML = `<select id="sel">${Object.keys(SITES).map((k) => `<option ${k === id ? 'selected' : ''}>${k}</option>`).join('')}</select>
  <button id="n">${night > 0.5 ? 'Day' : 'Night'}</button> <button id="v">View</button> <button id="r">Repair</button><br>
  Power <input id="pw" type="range" min="5" max="100" value="30"><span id="pv">30</span> · Shift+click to hit<br><span id="st"></span>`;
  const $ = (k: string) => document.getElementById(k) as HTMLInputElement;
  $('sel').onchange = () => { params.set('l', $('sel').value); params.delete('v'); location.search = params.toString(); };
  $('n').onclick = () => { params.set('night', night > 0.5 ? '0' : '1'); location.search = params.toString(); };
  let vi = +(params.get('v') ?? 0); $('v').onclick = () => (window as any).__game.view(++vi);
  $('r').onclick = () => lm.debug.repairAll();
  $('pw').oninput = () => ($('pv').textContent = $('pw').value);
  renderer.domElement.addEventListener('pointerdown', (e) => { if (e.shiftKey) hitScreen(e.clientX / W, e.clientY / H, +$('pw').value); });
  let last = performance.now();
  renderer.setAnimationLoop(() => {
    const now = performance.now(); step(1, Math.min(0.1, (now - last) / 1000)); last = now; controls.update(); render();
    const s = lm.debug.stats().find((s) => s.id === id)!; $('st').textContent = `LOD ${s.lod} · ${(s.tris / 1000).toFixed(0)}k tris · ${s.down}/${s.chunks} parts down`;
  });
}
