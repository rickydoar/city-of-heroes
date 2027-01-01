import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GroundedSkybox } from 'three/addons/objects/GroundedSkybox.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

const url = (f: string) => `/dev/monsters/env/${f}`;

/** Finds the brightest texel of an equirect HDR and returns its direction. */
function sunFrom(tex: THREE.DataTexture) {
  const { data, width, height } = tex.image as any;
  const rd = data instanceof Uint16Array ? (i: number) => THREE.DataUtils.fromHalfFloat(data[i]) : (i: number) => data[i];
  let best = 0, bi = 0;
  for (let i = 0; i < width * height; i += 2) { const l = rd(i * 4) + rd(i * 4 + 1) + rd(i * 4 + 2); if (l > best) { best = l; bi = i; } }
  const u = ((bi % width) + 0.5) / width, v = 1 - (Math.floor(bi / width) + 0.5) / height;
  const phi = (u - 0.5) * Math.PI * 2, th = (v - 0.5) * Math.PI;
  return new THREE.Vector3(Math.cos(phi) * Math.cos(th), Math.sin(th), Math.sin(phi) * Math.cos(th));
}

export async function makeEnv(opts: { low?: boolean; extent?: number; ao?: boolean; ground?: 'shadow' | 'asphalt'; rot?: number; radius?: number } = {}) {
  const w = innerWidth, h = innerHeight;
  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
  renderer.setSize(w, h); renderer.setPixelRatio(1);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = !opts.low; renderer.shadowMap.type = THREE.PCFShadowMap;
  document.body.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(40, w / h, 0.05, 2000);
  const hdr = await new HDRLoader().loadAsync(url('sky.hdr'));
  hdr.mapping = THREE.EquirectangularReflectionMapping;
  const rot = opts.rot ?? 0;
  const sunDir = sunFrom(hdr).applyAxisAngle(new THREE.Vector3(0, 1, 0), rot);
  if (sunDir.y < 0.35) { sunDir.y = 0.35; sunDir.normalize(); }
  scene.environment = new THREE.PMREMGenerator(renderer).fromEquirectangular(hdr).texture;
  scene.environmentRotation.y = rot; scene.backgroundRotation.y = rot;
  scene.environmentIntensity = 1.0;
  const R = opts.radius ?? 60; const backdrop: THREE.Object3D[] = [];
  if (opts.ground === 'asphalt') {
    scene.background = hdr;
    const tl = new THREE.TextureLoader();
    const [d, n, a] = await Promise.all(['diff', 'nor', 'arm'].map((k) => tl.loadAsync(url(`ground_${k}.jpg`))));
    d.colorSpace = THREE.SRGBColorSpace;
    for (const t of [d, n, a]) { t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(R / 2.5, R / 2.5); t.anisotropy = 8; }
    const gm = new THREE.MeshStandardMaterial({ map: d, normalMap: n, roughnessMap: a, aoMap: a });
    gm.onBeforeCompile = (sh) => { // macro variation hides tiling
      sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <begin_vertex>', '#include <begin_vertex>\nvG = position.xy;');
      sh.fragmentShader = sh.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec2 vG;').replace('#include <map_fragment>', `#include <map_fragment>
        vec3 mac = texture2D(map, vG * 0.013).rgb; vec3 mac2 = texture2D(map, mat2(0.8,0.6,-0.6,0.8) * vG * 0.11).rgb;
        diffuseColor.rgb = mix(diffuseColor.rgb, mac2, 0.35) * (0.6 + dot(mac, vec3(1.6)));`);
    };
    const g = new THREE.Mesh(new THREE.CircleGeometry(R, 64), gm); g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g);
    scene.fog = new THREE.Fog(0x9aa0a6, R * 0.5, R * 1.6);
  } else {
    const sky = new GroundedSkybox(hdr, 1.7, R); sky.position.y = 1.7 - 0.01; sky.rotation.y = rot; scene.add(sky);
    const g = new THREE.Mesh(new THREE.CircleGeometry(R * 0.8, 48), new THREE.ShadowMaterial({ opacity: 0.6 })); g.rotation.x = -Math.PI / 2; g.receiveShadow = true; scene.add(g); backdrop.push(sky, g);
  }
  const sun = new THREE.DirectionalLight(0xfff1e0, 2.6);
  sun.castShadow = true; sun.shadow.mapSize.set(2048, 2048);
  const e = opts.extent ?? 6; Object.assign(sun.shadow.camera, { left: -e, right: e, top: e, bottom: -e, near: 1, far: 400 });
  sun.shadow.normalBias = 0.02; sun.shadow.bias = -0.0003; sun.shadow.radius = 4;
  scene.add(sun, sun.target);
  const follow = (p: THREE.Vector3, ext = e) => {
    sun.target.position.copy(p); sun.position.copy(p).addScaledVector(sunDir, 150);
    if (sun.shadow.camera.right !== ext) { Object.assign(sun.shadow.camera, { left: -ext, right: ext, top: ext, bottom: -ext }); sun.shadow.camera.updateProjectionMatrix(); }
  };
  follow(new THREE.Vector3());
  let composer: EffectComposer | null = null;
  if (!opts.low) {
    composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 4 }));
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.18, 0.4, 2.5));
    composer.addPass(new OutputPass());
    composer.addPass(new ShaderPass({
      uniforms: { tDiffuse: { value: null } },
      vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv; void main(){ vec3 c=texture2D(tDiffuse,vUv).rgb; vec2 q=vUv-.5; c*=1.-dot(q,q)*.55; float n=fract(sin(dot(gl_FragCoord.xy,vec2(12.9898,78.233)))*43758.5453); c+=(n-.5)*.018; gl_FragColor=vec4(c,1.); }`,
    }));
  }
  addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); composer?.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });
  const blobTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 128; const g = c.getContext('2d')!; const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(0,0,0,0.75)'); r.addColorStop(0.5, 'rgba(0,0,0,0.35)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 128, 128); return new THREE.CanvasTexture(c); })();
  const contact = (x: number, z: number, sx: number, sz: number, o = 0.8) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false, opacity: o, fog: false })); m.rotation.x = -Math.PI / 2; m.scale.set(sx, sz, 1); m.position.set(x, 0.01, z); m.renderOrder = 1; scene.add(m); return m; };
  return { backdrop, renderer, scene, camera, sun, sunDir, follow, composer, contact, render: () => (composer ? composer.render() : renderer.render(scene, camera)) };
}
