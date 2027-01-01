import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GroundedSkybox } from 'three/addons/objects/GroundedSkybox.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';

const files: Record<string, string> = {
  sky: new URL('./env/sky.hdr', import.meta.url).href,
  c: new URL('./env/ground_c.jpg', import.meta.url).href,
  n: new URL('./env/ground_n.jpg', import.meta.url).href,
  r: new URL('./env/ground_r.jpg', import.meta.url).href,
};

export async function createStage(quality: string, opts: { studio?: boolean } = {}) {
  const low = quality === 'low';
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(devicePixelRatio, low ? 1 : 2));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(38, innerWidth / innerHeight, 0.05, 2000);

  const hdr = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(files.sky);
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  // find the sun and clamp it out of the environment so the directional light carries it
  const { data, width, height } = hdr.image as { data: Float32Array; width: number; height: number };
  let best = 0, bi = 0;
  for (let i = 0; i < width * height; i++) { const l = data[i * 4] + data[i * 4 + 1] + data[i * 4 + 2]; if (l > best) { best = l; bi = i; } }
  const u = ((bi % width) + 0.5) / width, v = (Math.floor(bi / width) + 0.5) / height;
  const phi = (u - 0.5) * Math.PI * 2, el = Math.max((0.5 - v) * Math.PI, 0.32);
  const sunDir = new THREE.Vector3(Math.cos(phi) * Math.cos(el), Math.sin(el), Math.sin(phi) * Math.cos(el));
  const half = new Uint16Array(data.length);
  for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(data[i], 12));
  const envTex = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
  envTex.mapping = THREE.EquirectangularReflectionMapping; envTex.flipY = true; envTex.colorSpace = THREE.LinearSRGBColorSpace;
  envTex.minFilter = envTex.magFilter = THREE.LinearFilter; envTex.generateMipmaps = false; envTex.needsUpdate = true;
  scene.environment = envTex; scene.environmentIntensity = 1.0;

  const sun = new THREE.DirectionalLight(0xffd2a0, 3.2);
  sun.castShadow = true; sun.shadow.mapSize.setScalar(low ? 1024 : 2048);
  const sc = sun.shadow.camera; sc.left = sc.bottom = -4; sc.right = sc.top = 4; sc.near = 1; sc.far = 50;
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.015; sun.shadow.radius = 4;
  scene.add(sun, sun.target);

  if (opts.studio) {
    const tl = new THREE.TextureLoader();
    const [c, n, r] = await Promise.all([files.c, files.n, files.r].map((f) => tl.loadAsync(f)));
    c.colorSpace = THREE.SRGBColorSpace;
    for (const t of [c, n, r]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(40, 40); t.anisotropy = 8; }
    const floor = new THREE.Mesh(new THREE.CircleGeometry(100, 64).rotateX(-Math.PI / 2), new THREE.MeshStandardMaterial({ map: c, normalMap: n, roughnessMap: r, color: 0x8a8680 }));
    floor.receiveShadow = true; scene.add(floor);
    scene.background = envTex; scene.backgroundBlurriness = 0.25;
  } else {
    const sky = new GroundedSkybox(envTex, 1.7, 60);
    sky.position.y = 1.7 - 0.01; scene.add(sky);
    const catcher = new THREE.Mesh(new THREE.PlaneGeometry(80, 80).rotateX(-Math.PI / 2), new THREE.ShadowMaterial({ opacity: 0.55 }));
    catcher.receiveShadow = true; scene.add(catcher);
  }
  // soft contact shadow
  const cv = document.createElement('canvas'); cv.width = cv.height = 64;
  const g = cv.getContext('2d')!; const gr = g.createRadialGradient(32, 32, 0, 32, 32, 32);
  gr.addColorStop(0, 'rgba(0,0,0,0.6)'); gr.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = gr; g.fillRect(0, 0, 64, 64);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.3, 1.3).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: new THREE.CanvasTexture(cv), transparent: true, depthWrite: false }));
  blob.position.y = 0.005; scene.add(blob);

  let composer: EffectComposer | null = null;
  if (!low) {
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: 4 }));
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.3, 0.4, 2.0));
    composer.addPass(new OutputPass());
  }
  addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix();
    renderer.setSize(innerWidth, innerHeight); composer?.setSize(innerWidth, innerHeight);
  });
  return {
    renderer, scene, camera, sunDir, sun,
    follow(p: THREE.Vector3) {
      sun.target.position.copy(p); sun.position.copy(p).addScaledVector(sunDir, 20);
      blob.position.set(p.x, 0.005, p.z); (blob.material as THREE.MeshBasicMaterial).opacity = Math.max(0, 1 - p.y / 1.5);
    },
    render() { if (composer) composer.render(); else renderer.render(scene, camera); },
  };
}
