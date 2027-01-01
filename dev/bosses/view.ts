// Model and animation inspector: /dev/bosses/view.html?m=b20
import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { loadModel, Rig } from '@/bosses/model';
import { MODELS } from '@/bosses/models';
import { Animator } from '@/bosses/anim';
import { loadFx } from '@/bosses/fx';
import { dress } from '@/bosses/growths';

const q = new URLSearchParams(location.search);
const w = innerWidth, h = innerHeight;
const r = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true }); r.setSize(w, h);
r.toneMapping = THREE.ACESFilmicToneMapping; r.toneMappingExposure = 1.0; r.shadowMap.enabled = true; 
document.body.appendChild(r.domElement);
const scene = new THREE.Scene();
const A = (f: string) => new URL('./harness/assets/' + f, location.href).href;
const env = await new HDRLoader().loadAsync(A('qwantani_late_afternoon_puresky_1k.hdr')); env.mapping = THREE.EquirectangularReflectionMapping;
scene.environment = env; scene.background = env; scene.environmentIntensity = 0.7; scene.backgroundIntensity = 0.8; scene.backgroundBlurriness = 0.15;
const def = MODELS[q.get('m') ?? 'b20']; const S = def.height;
const [data] = await Promise.all([loadModel(def), loadFx()]);
const rig = new Rig(data, 0xff4020, 'high'); scene.add(rig.root); dress(rig, def);
const anim = new Animator(rig, def.plan); anim.amp = def.amp ?? 1;
const sun = new THREE.DirectionalLight(0xffd2a0, 3.2); sun.position.set(S * 1.2, S * 1.3, -S * 1.0); sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
const ext = Math.max(S, data.box.max.x - data.box.min.x, data.box.max.z - data.box.min.z) * 0.9;
Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext, near: S * 0.05, far: S * 8 }); sun.shadow.normalBias = S * 0.004; sun.shadow.bias = -0.0005; scene.add(sun);
const tl = new THREE.TextureLoader();
const tex = async (f: string, srgb = false) => { const t = await tl.loadAsync(A(f)); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(40, 40); t.anisotropy = 8; if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t; };
const g = new THREE.Mesh(new THREE.CircleGeometry(S * 30, 48), new THREE.MeshStandardMaterial({ map: await tex('asphalt_02_diff_1k.jpg', true), normalMap: await tex('asphalt_02_nor_gl_1k.jpg'), roughnessMap: await tex('asphalt_02_rough_1k.jpg') }));
g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g);
scene.fog = new THREE.Fog(0x8a8078, S * 6, S * 28);
const cam = new THREE.PerspectiveCamera(35, w / h, S * 0.02, S * 60);
const comp = new EffectComposer(r, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 }));
comp.addPass(new RenderPass(scene, cam)); comp.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.25, 0.5, 1.6)); comp.addPass(new OutputPass());
if (q.has('marks')) for (const [n] of rig.sockets) { const m = new THREE.Mesh(new THREE.SphereGeometry(S * 0.015), new THREE.MeshBasicMaterial({ color: n.startsWith('weak') ? 0xff0000 : 0x00ffff, depthTest: false })); m.renderOrder = 9; m.userData.n = n; scene.add(m); }
const step = (dt: number, n = 1) => { for (let i = 0; i < n; i++) anim.update(dt); };
step(1 / 30, 10);
(window as any).__view = {
  rig, anim, THREE, step, data, scene, cam, comp, sun, g,
  bones() { const o: Record<string, number[]> = {}; rig.root.updateMatrixWorld(true); rig.model.traverse((b) => { if ((b as THREE.Bone).isBone) o[b.name] = b.getWorldPosition(new THREE.Vector3()).divideScalar(S).toArray().map((v) => +v.toFixed(2)); }); return o; },
  shot(a: number, d = 2.4, y = 0.6, ty = 0.5, tz = 0) {
    scene.traverse((m) => { if (m.userData.n) rig.world(m.userData.n, m.position); });
    cam.position.set(Math.sin(a) * S * d, S * y, -Math.cos(a) * S * d + tz * S); cam.lookAt(0, S * ty, tz * S); comp.render();
  },
};

/** Bestiary portrait: moody studio light on a dark backdrop, framed on the body. */
(window as any).__view.portrait = (a: number, zoom = 1, y = 0.1, lift = 0, tz = 0, act = '') => {
  const cv = document.createElement('canvas'); cv.width = cv.height = 256; const x = cv.getContext('2d')!; const gr = x.createRadialGradient(128, 110, 10, 128, 128, 180);
  gr.addColorStop(0, '#4a4c52'); gr.addColorStop(0.6, '#1c1d21'); gr.addColorStop(1, '#0a0a0c'); x.fillStyle = gr; x.fillRect(0, 0, 256, 256);
  const bg = new THREE.CanvasTexture(cv); bg.colorSpace = THREE.SRGBColorSpace; scene.background = bg; scene.fog = null; scene.environmentIntensity = 0.35; g.visible = false;
  sun.color.set(0xffe0c0); sun.intensity = 3; sun.position.set(S * 1.5, S * 1.6, -S * 1.2);
  const rim = new THREE.DirectionalLight(0xc8d4e8, 2.5); rim.position.set(-S * 1.5, S * 0.8, S * 1.2); scene.add(rim);
  const rim2 = new THREE.DirectionalLight(0xffb080, 2); rim2.position.set(S * 1.2, S * 0.2, S * 1.5); scene.add(rim2);
  if (act) { anim.start(act as any, 0.5, 2, 0.5); step(1 / 30, 30); }
  rig.root.updateMatrixWorld(true);
  // frame the posed silhouette as seen from this angle
  const dir = new THREE.Vector3(Math.sin(a), y, -Math.cos(a)).normalize(), right = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), dir).normalize(), up = new THREE.Vector3().crossVectors(dir, right);
  const bb = new THREE.Box3(), v = new THREE.Vector3();
  for (const m of rig.meshes) { (m as THREE.SkinnedMesh).skeleton?.update(); const n = m.geometry.attributes.position.count; for (let i = 0; i < n; i += 7) { m.getVertexPosition(i, v).applyMatrix4(m.matrixWorld); bb.expandByPoint(new THREE.Vector3(v.dot(right), v.dot(up), v.dot(dir))); } }
  const q = bb.getCenter(new THREE.Vector3()), sz = bb.getSize(new THREE.Vector3());
  const c = right.clone().multiplyScalar(q.x + tz * sz.x).addScaledVector(up, q.y + lift * sz.y).addScaledVector(dir, q.z);
  const d = ((Math.max(sz.x, sz.y) * 0.5) / Math.tan((cam.fov * Math.PI) / 360)) * 1.1 / zoom + sz.z * 0.3;
  cam.position.copy(c).addScaledVector(dir, d); cam.lookAt(c); comp.render();
};
