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
  rig, anim, THREE, step, data,
  bones() { const o: Record<string, number[]> = {}; rig.root.updateMatrixWorld(true); rig.model.traverse((b) => { if ((b as THREE.Bone).isBone) o[b.name] = b.getWorldPosition(new THREE.Vector3()).divideScalar(S).toArray().map((v) => +v.toFixed(2)); }); return o; },
  shot(a: number, d = 2.4, y = 0.6, ty = 0.5, tz = 0) {
    scene.traverse((m) => { if (m.userData.n) rig.world(m.userData.n, m.position); });
    cam.position.set(Math.sin(a) * S * d, S * y, -Math.cos(a) * S * d + tz * S); cam.lookAt(0, S * ty, tz * S); comp.render();
  },
};
