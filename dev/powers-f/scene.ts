import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { Reflector } from 'three/addons/objects/Reflector.js';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import type { Quality, RenderSystem, ScreenFx, SurfaceKind } from '@/contracts';
import { ARENA, type Stubs, type Visuals } from './stubs';
import { actorView, assetUrl, createHero, createMonster, createProp, loadModels, model } from './actors';

export { actorView, createHero, createMonster, createProp };

let seed = 99;
const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
const rr = (a: number, b: number) => a + rnd() * (b - a);

/** Tileable value-noise fbm used for puddles and macro variation. */
function noiseTexture(S = 256) {
  const data = new Uint8Array(S * S * 4);
  for (let ch = 0; ch < 3; ch++) {
    const acc = new Float32Array(S * S); let amp = 0.5;
    for (let per = 4; per <= 64; per *= 2, amp *= 0.55) {
      const g = Float32Array.from({ length: per * per }, rnd);
      for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
        const fx = (x / S) * per, fy = (y / S) * per, ix = Math.floor(fx), iy = Math.floor(fy);
        let tx = fx - ix, ty = fy - iy; tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
        const at = (i: number, j: number) => g[(j % per) * per + (i % per)];
        acc[y * S + x] += amp * THREE.MathUtils.lerp(THREE.MathUtils.lerp(at(ix, iy), at(ix + 1, iy), tx), THREE.MathUtils.lerp(at(ix, iy + 1), at(ix + 1, iy + 1), tx), ty);
      }
    }
    let lo = 9, hi = -9; for (const v of acc) { lo = Math.min(lo, v); hi = Math.max(hi, v); }
    for (let i = 0; i < S * S; i++) { data[i * 4 + ch] = ((acc[i] - lo) / (hi - lo)) * 255; data[i * 4 + 3] = 255; }
  }
  const t = new THREE.DataTexture(data, S, S); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter; t.magFilter = THREE.LinearFilter; t.needsUpdate = true; return t;
}

const SKY_FRAG = /* glsl */`
uniform sampler2D tSky; uniform float uRot, uGain, uGloom, uClamp; uniform vec3 uTint, uFog; varying vec3 vDir;
void main(){
  vec3 d = normalize(vDir);
  float c = cos(uRot), s = sin(uRot); vec3 r = vec3(c*d.x - s*d.z, d.y, s*d.x + c*d.z);
  vec2 uv = vec2(atan(r.z, r.x) * 0.15915494 + 0.5, asin(clamp(max(r.y, 0.004), -1., 1.)) * 0.31830989 + 0.5);
  vec3 col = min(textureLod(tSky, uv, 0.).rgb, vec3(uClamp)) * uGain;
  float l = dot(col, vec3(.2126,.7152,.0722));
  col = mix(col, vec3(l) * vec3(.85,.93,1.08), uGloom * .85) * uTint;
  col = mix(col, uFog, (1. - smoothstep(0., .10 + uGloom*.3, d.y)) * .9);
  if (d.y < 0.) col = uFog * .5;
  gl_FragColor = vec4(col, 1.);
}`;

// ---------------------------------------------------------------- post fx
const FX_SHADER = {
  uniforms: {
    tDiffuse: { value: null }, uFlash: { value: new THREE.Vector4() }, uTint: { value: new THREE.Vector4() }, uDesat: { value: 0 }, uChroma: { value: 0 },
    uSpeed: { value: 0 }, uTime: { value: 0 }, uAspect: { value: 1.7 }, uWaves: { value: [0, 1, 2, 3].map(() => new THREE.Vector4()) },
  },
  vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }',
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse; uniform vec4 uFlash, uTint, uWaves[4]; uniform float uDesat, uChroma, uSpeed, uTime, uAspect; varying vec2 vUv;
    void main(){
      vec2 uv = vUv; vec2 asp = vec2(uAspect, 1.);
      for (int i = 0; i < 4; i++) { vec4 w = uWaves[i]; if (w.w <= 0.) continue;
        vec2 d = (uv - w.xy) * asp; float l = length(d) + 1e-4; float k = (l - w.z) / 0.06;
        uv -= d / l / asp * exp(-k*k) * w.w * 0.015; }
      vec2 c = uv - .5; float ca = uChroma * 0.012;
      vec3 col = ca > 0. ? vec3(texture2D(tDiffuse, uv + c*ca).r, texture2D(tDiffuse, uv).g, texture2D(tDiffuse, uv - c*ca).b) : texture2D(tDiffuse, uv).rgb;
      col = min(col, vec3(64.));
      float l = dot(col, vec3(.2126,.7152,.0722));
      col = mix(col, vec3(l), uDesat);
      col = mix(col, col * uTint.rgb * 1.6 + uTint.rgb * 0.03, uTint.a);
      if (uSpeed > 0.) { float a = floor(atan(c.y, c.x) * 90.); float r = fract(sin(a * 12.9898 + floor(uTime*20.)) * 43758.5);
        col += smoothstep(.25, .7, length(c)) * step(.8, r) * uSpeed * .5; }
      col = mix(col, uFlash.rgb, clamp(uFlash.a, 0., 1.) * .3);
      gl_FragColor = vec4(col, 1.);
    }`,
};

type Timed = { v: number; t: number; d: number };
const timed = (): Timed => ({ v: 0, t: 0, d: 1 });
const env = (e: Timed) => (e.t > 0 ? e.v * Math.min(1, (e.t / e.d) * 1.5) : 0);
const start = (e: Timed, v: number, d: number) => { e.v = v; e.d = e.t = Math.max(0.01, Number.isFinite(d) ? d : 1e6); };

const GRAIN_SHADER = {
  uniforms: { tDiffuse: { value: null }, uTime: { value: 0 } },
  vertexShader: FX_SHADER.vertexShader,
  fragmentShader: /* glsl */`uniform sampler2D tDiffuse; uniform float uTime; varying vec2 vUv;
    void main(){ vec3 c = texture2D(tDiffuse, vUv).rgb; vec2 q = vUv - .5;
      c *= 1. - .28 * smoothstep(.3, .85, length(q));
      float n = fract(sin(dot(gl_FragCoord.xy + fract(uTime) * 91.7, vec2(12.9898, 78.233))) * 43758.5453) - .5;
      gl_FragColor = vec4(c + n * .022, 1.); }`,
};

export interface Arena {
  scene: THREE.Scene; camera: THREE.PerspectiveCamera; renderer: THREE.WebGLRenderer; composer: EffectComposer; bloom: UnrealBloomPass;
  render: RenderSystem; visuals: Visuals;
  attach(stubs: Stubs): void;
  populate(): void;
  /** Advance hit-stop / slow-mo with real dt; returns the scaled simulation dt. */
  timeScale(dt: number): number;
  update(dt: number): void;
  draw(dt?: number): void;
  resize(w: number, h: number): void;
}

export async function createArena(container: HTMLElement, quality: Quality): Promise<Arena> {
  seed = 99;
  const low = quality === 'low';
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setPixelRatio(low ? 1 : Math.min(devicePixelRatio, quality === 'ultra' ? 2 : 1.5));
  renderer.setSize(innerWidth, innerHeight);
  renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1.1;
  renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFShadowMap;
  container.appendChild(renderer.domElement);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 4000);

  const tl = new THREE.TextureLoader();
  const load = async (n: string, srgb = false) => {
    const t = await tl.loadAsync(assetUrl(n)); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    if (srgb) t.colorSpace = THREE.SRGBColorSpace; return t;
  };
  const [hdr, aD, aN, aR, cD, cN, cA_, wN] = await Promise.all([
    new HDRLoader().setDataType(THREE.FloatType).loadAsync(assetUrl('sky.hdr')),
    load('asphalt_diff.jpg', true), load('asphalt_nor.jpg'), load('asphalt_rough.jpg'),
    load('concrete_diff.jpg', true), load('concrete_nor.jpg'), load('concrete_arm.jpg'), load('water_nor.jpg'), loadModels(),
  ]);

  // ---------- HDRI analysis: find the sun and the average horizon colour
  const { data, width: hw, height: hh } = hdr.image as unknown as { data: Float32Array; width: number; height: number };
  let best = 0, bi = 0, sum = 0; const hor = new THREE.Color(0, 0, 0); let hn = 0;
  for (let y = 0; y < hh / 2; y++) for (let x = 0; x < hw; x++) {
    const i = (y * hw + x) * 4, l = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
    if (l > best) { best = l; bi = y * hw + x; }
    sum += Math.min(l, 20);
    if (y > hh * 0.46) { hor.r += Math.min(data[i], 8); hor.g += Math.min(data[i + 1], 8); hor.b += Math.min(data[i + 2], 8); hn++; }
  }
  const avg = sum / (hw * hh / 2), gain = 0.26 / avg;
  hor.multiplyScalar(gain / hn);
  const sunCol = new THREE.Color(0, 0, 0); const sx = bi % hw, sy = Math.floor(bi / hw);
  for (let y = Math.max(0, sy - 6); y < Math.min(hh, sy + 6); y++) for (let x = sx - 6; x < sx + 6; x++) { const i = (y * hw + ((x + hw) % hw)) * 4; sunCol.r += Math.min(data[i], 30); sunCol.g += Math.min(data[i + 1], 30); sunCol.b += Math.min(data[i + 2], 30); }
  sunCol.multiplyScalar(1 / Math.max(sunCol.r, sunCol.g, sunCol.b));
  const half = new Uint16Array(data.length); for (let i = 0; i < data.length; i++) half[i] = THREE.DataUtils.toHalfFloat(Math.min(data[i], 2000));
  const skyTex = new THREE.DataTexture(half, hw, hh, THREE.RGBAFormat, THREE.HalfFloatType);
  skyTex.flipY = true; skyTex.wrapS = THREE.RepeatWrapping; skyTex.minFilter = skyTex.magFilter = THREE.LinearFilter; skyTex.needsUpdate = true; hdr.dispose();

  const srcAz = ((sx + 0.5) / hw - 0.5) * Math.PI * 2, srcEl = (0.5 - (sy + 0.5) / hh) * Math.PI;
  const dstAz = Math.atan2(0.5, -0.85); // low sun behind-left of a camera looking toward -Z
  const sunDirection = new THREE.Vector3(Math.cos(dstAz) * Math.cos(srcEl), Math.sin(srcEl), Math.sin(dstAz) * Math.cos(srcEl));
  const fog = new THREE.FogExp2(hor.clone(), 0.0012); scene.fog = fog;
  const skyU = { tSky: { value: skyTex }, uRot: { value: srcAz - dstAz }, uGain: { value: gain }, uGloom: { value: 0 }, uClamp: { value: 40 / gain }, uTint: { value: new THREE.Color(1, 1, 1) }, uFog: { value: fog.color } };
  const sky = new THREE.Mesh(new THREE.SphereGeometry(3000, 32, 16), new THREE.ShaderMaterial({ uniforms: skyU, side: THREE.BackSide, depthWrite: false, depthTest: false, fog: false,
    vertexShader: 'varying vec3 vDir; void main(){ vDir = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.); }', fragmentShader: SKY_FRAG }));
  sky.renderOrder = -10; sky.frustumCulled = false;
  const pmrem = new THREE.PMREMGenerator(renderer);
  { const es = new THREE.Scene(); es.add(sky); skyU.uClamp.value = 6 / gain; scene.environment = pmrem.fromScene(es, 0, 1, 5000).texture; skyU.uClamp.value = 30 / gain; scene.add(sky); pmrem.dispose(); }

  const sun = new THREE.DirectionalLight(sunCol, 3); sun.castShadow = true;
  const sm = low ? 1024 : 2048; sun.shadow.mapSize.set(sm, sm);
  Object.assign(sun.shadow.camera, { left: -35, right: 35, top: 35, bottom: -35, near: 1, far: 250 });
  sun.shadow.bias = -0.0003; sun.shadow.normalBias = 0.03;
  scene.add(sun, sun.target);
  const uniforms: RenderSystem['uniforms'] = { time: { value: 0 }, night: { value: 0 }, fogColor: { value: fog.color }, sunDir: { value: sunDirection }, sunColor: { value: sun.color } };

  // ---------- wet ground with planar reflections
  const noise = noiseTexture();
  const rs = low ? 0.35 : 0.5;
  const mirror = new Reflector(new THREE.PlaneGeometry(1, 1), { textureWidth: Math.round(innerWidth * rs), textureHeight: Math.round(innerHeight * rs), multisample: 0, clipBias: 0.003 });
  mirror.rotation.x = -Math.PI / 2; mirror.updateMatrixWorld(true);
  const mrt = mirror.getRenderTarget(); mrt.texture.generateMipmaps = true; mrt.texture.minFilter = THREE.LinearMipmapLinearFilter;
  const reflU = { tRefl: { value: mrt.texture }, uReflMat: { value: new THREE.Matrix4() }, tNoise: { value: noise }, uWet: { value: 0 } };
  const invMirror = mirror.matrixWorld.clone().invert();

  const wetGround = (m: THREE.MeshStandardMaterial, tile: number, wet: number, key: string) => {
    m.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, reflU);
      sh.vertexShader = 'varying vec3 vW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.)).xyz;');
      sh.fragmentShader = 'varying vec3 vW; uniform sampler2D tRefl, tNoise; uniform mat4 uReflMat; uniform float uWet;\n' + sh.fragmentShader
        .replace('#include <map_fragment>', `
          vec2 wuv = vW.xz / ${tile.toFixed(2)};
          vec3 nA = texture2D(tNoise, vW.xz / 31.).rgb, nB = texture2D(tNoise, vW.xz / 9.3).rgb;
          vec2 wuv2 = mat2(.8,.6,-.6,.8) * wuv * .73 + .37;
          float mixK = smoothstep(.4,.6,nB.b);
          vec3 alb = mix(texture2D(map, wuv).rgb, texture2D(map, wuv2).rgb, mixK);
          float albL = dot(alb, vec3(.33));
          float puddleF = nA.r * .75 + nB.g * .25 + (albL - .2) * .25 + ${wet.toFixed(2)} + uWet;
          puddleF -= smoothstep(40., 160., length(vW - cameraPosition)) * .2;
          float puddle = smoothstep(.58, .63, puddleF), damp = smoothstep(.42, .6, puddleF);
          alb *= mix(.6, 1.2, nA.g) * mix(.75, .4, max(damp*.7, puddle));
          diffuseColor.rgb *= alb;`)
        .replace('#include <roughnessmap_fragment>', `float roughnessFactor = roughness * texture2D(roughnessMap, wuv).g;
          roughnessFactor = mix(mix(max(roughnessFactor, .6), .42, damp*.8), .05, puddle);`)
        .replace('#include <normal_fragment_maps>', `vec3 mapN = texture2D(normalMap, wuv).xyz * 2. - 1.;
          mapN.xy *= normalScale * (1. - puddle*.95);
          normal = normalize(tbn * mapN);`)
        .replace('#include <lights_fragment_maps>', THREE.ShaderChunk.lights_fragment_maps.replace('radiance += iblRadiance;', `
          vec4 rc = uReflMat * vec4(vW, 1.); vec2 ruv = rc.xy / rc.w + mapN.xy * vec2(.04, .08);
          float lod = roughnessFactor * 9.;
          vec3 refl = textureLod(tRefl, ruv, lod).rgb * .5 + textureLod(tRefl, ruv + vec2(0., .012 + roughnessFactor*.05), lod).rgb * .25 + textureLod(tRefl, ruv - vec2(0., .012 + roughnessFactor*.05), lod).rgb * .25;
          iblRadiance = mix(clamp(refl, vec3(0.), vec3(12.)), iblRadiance, smoothstep(.45, .9, roughnessFactor));
          radiance += iblRadiance;`));
    };
    m.customProgramCacheKey = () => key;
    return m;
  };
  const plane = (x0: number, x1: number, z0: number, z1: number, y: number, m: THREE.Material) => {
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0).rotateX(-Math.PI / 2).translate((x0 + x1) / 2, y, (z0 + z1) / 2);
    const o = new THREE.Mesh(g, m); o.receiveShadow = true; scene.add(o); return o;
  };
  const asphalt = wetGround(new THREE.MeshStandardMaterial({ map: aD, normalMap: aN, roughnessMap: aR, roughness: 0.9, color: 0xb4b4b4, normalScale: new THREE.Vector2(1.6, 1.6) }), 3, 0.06, 'wetA');
  const concrete = wetGround(new THREE.MeshStandardMaterial({ map: cD, normalMap: cN, roughnessMap: cA_, roughness: 0.95, color: 0x6e6b66 }), 4, -0.04, 'wetC');
  const grounds = [plane(-1500, 33, -1500, 1500, 0, asphalt), plane(33, ARENA.waterX, -1500, 1500, 0, concrete)];

  // quay edge
  const wallM = new THREE.MeshStandardMaterial({ map: cD, normalMap: cN, roughnessMap: cA_, aoMap: cA_, color: 0x9a968f });
  const wallG = new RoundedBoxGeometry(0.6, 0.16, 6, 2, 0.03);
  const curb = new THREE.InstancedMesh(wallG, wallM, 80); const m4 = new THREE.Matrix4();
  for (let i = 0; i < 80; i++) curb.setMatrixAt(i, m4.makeTranslation(ARENA.waterX - 0.3, 0.04, (i - 40) * 6.02));
  curb.receiveShadow = curb.castShadow = true; scene.add(curb);
  const wall = new THREE.Mesh(new THREE.BoxGeometry(0.5, 3, 3000), wallM); wall.position.set(ARENA.waterX - 0.27, -1.52, 0); scene.add(wall);

  // ---------- water
  const waterU = { uT: { value: 0 } };
  const waterM = new THREE.MeshStandardMaterial({ color: 0x0b1a1e, roughness: 0.08, metalness: 0, normalMap: wN, normalScale: new THREE.Vector2(0.5, 0.5) });
  waterM.onBeforeCompile = (sh) => {
    Object.assign(sh.uniforms, waterU);
    sh.vertexShader = 'varying vec3 vW;\n' + sh.vertexShader.replace('#include <begin_vertex>', '#include <begin_vertex>\nvW = (modelMatrix * vec4(position,1.)).xyz;');
    sh.fragmentShader = 'varying vec3 vW; uniform float uT;\n' + sh.fragmentShader.replace('#include <normal_fragment_maps>', `
      vec2 p = vW.xz; float dist = length(vW - cameraPosition);
      vec2 a = texture2D(normalMap, p/23. + uT*vec2(.012,.007)).xy*2.-1.;
      vec2 b = texture2D(normalMap, p/9.1 - uT*vec2(.017,-.011)).xy*2.-1.;
      vec2 c = texture2D(normalMap, p/97. + uT*vec2(.004,.006)).xy*2.-1.;
      vec2 nn = (a*.5 + b*.35 + c*.6) * mix(.55, .12, smoothstep(20., 600., dist));
      normal = normalize((viewMatrix * vec4(normalize(vec3(nn.x, 1., nn.y)), 0.)).xyz);`);
  };
  const water = plane(ARENA.waterX - 0.5, 3000, -3000, 3000, -0.35, waterM); water.receiveShadow = false;

  // ---------- set dressing
  const put = (n: Parameters<typeof model>[0], h: number, x: number, z: number, ry = 0, sink = 0) => { const o = model(n, h); o.position.set(x, -sink, z); o.rotation.y = ry; scene.add(o); return o; };
  const bw = (model('barrier', 0.85).userData.size as THREE.Vector3); const along = Math.max(bw.x, bw.z), brot = bw.x > bw.z ? Math.PI / 2 : 0;
  for (let i = 0; i < 9; i++) if (i !== 4) put('barrier', 0.85, -13, -6 - i * (along + 0.08), brot + rr(-0.04, 0.04));
  for (const [x, z, h] of [[-17, -30, 2.6], [-21, -26, 1.8], [-19, -36, 3.4], [22, -42, 2.2], [-24, 8, 2.4], [27, -46, 1.4]]) put('boulder', h, x, z, rr(0, 6.28), h * 0.12);
  for (let i = 0; i < 14; i++) { const c = i < 9 ? [-18, -31] : [24, -44]; put('rock', rr(0.25, 0.7), c[0] + rr(-6, 6), c[1] + rr(-6, 6), rr(0, 6.28), 0.05); }

  // ---------- weather / time
  const W = { fog: 0, overcast: 0, storm: 0, tint: new THREE.Color(1, 1, 1) }, WT = { fog: 0, overcast: 0, storm: 0, tint: new THREE.Color(1, 1, 1) };
  let wRate = 1e3, tod = 18;
  const grey = new THREE.Color();
  const dusk = new THREE.Color(0.78, 0.9, 1.15), white = new THREE.Color(1, 1, 1), hor0 = hor.clone(); // default blue-hour grade; 9-17h is full daylight
  function applyAtmos() {
    const night = tod < 5 || tod > 21 ? 1 : tod < 7 ? (7 - tod) / 2 : tod > 19 ? (tod - 19) / 2 : 0;
    const day = tod >= 9 && tod <= 17 ? 1 : 0, grade = day ? white : dusk; hor.copy(hor0).multiply(grade);
    const gloom = Math.min(1, W.overcast * 0.7 + W.storm);
    const k = Math.max(0.2, 1 - 0.35 * W.overcast - 0.65 * W.storm) * (1 - night * 0.93) * (day ? 1.5 : 0.6);
    const l = hor.r * 0.21 + hor.g * 0.72 + hor.b * 0.07;
    fog.color.copy(hor).lerp(grey.setRGB(l * 0.85, l * 0.93, l * 1.08), gloom * 0.85).multiplyScalar(k).multiply(W.tint);
    fog.density = 0.0012 + W.fog * 0.02 + W.storm * 0.006 + W.overcast * 0.0015;
    skyU.uGain.value = gain * k; skyU.uGloom.value = gloom; skyU.uTint.value.copy(W.tint).multiply(grade);
    sun.color.copy(sunCol).multiply(W.tint).multiply(grade); sun.intensity = (day ? 4.5 : 2.2) * (1 - gloom * 0.92) * (1 - night);
    scene.environmentIntensity = 1.3 * k * (1 + gloom * 0.3);
    reflU.uWet.value = W.storm * 0.12 - day * 0.3; asphalt.color.setScalar(day ? 2.6 : 0.3);
    uniforms.night.value = Math.max(night, W.storm * 0.6);
  }
  applyAtmos();

  // ---------- pooled lights
  const pool = Array.from({ length: low ? 4 : 8 }, () => { const l = new THREE.PointLight(0xffffff, 0, 10, 2); scene.add(l); return { l, t: 0, d: 0, on: false, h: null as any }; });
  let rr_i = 0;
  const light: RenderSystem['light'] = (point, color, intensity, range, duration) => {
    let s = pool.find((p) => !p.on);
    if (!s) { s = pool.filter((p) => Number.isFinite(p.d)).sort((a, b) => a.d - a.t - (b.d - b.t))[0] ?? pool[rr_i++ % pool.length]; }
    const slot = s; slot.on = true; slot.t = 0; slot.d = Math.max(duration, 0.01);
    slot.l.color.set(color); slot.l.distance = range; slot.l.position.copy(point); slot.l.intensity = intensity * 14 * Math.max(1, range / 10);
    const h = { position: slot.l.position, intensity, release() { if (slot.h === h) { slot.on = false; slot.h = null; slot.l.intensity = 0; } } };
    slot.h = h; return h;
  };

  // ---------- post
  const target = new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: quality === 'ultra' ? 4 : 0 });
  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(renderer.getPixelRatio()); composer.setSize(innerWidth, innerHeight);
  composer.addPass(new RenderPass(scene, camera));
  const bloom = new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.3, 0.6, 1.5); composer.addPass(bloom);
  const fxPass = new ShaderPass(FX_SHADER); composer.addPass(fxPass);
  composer.addPass(new OutputPass());
  const grain = new ShaderPass(GRAIN_SHADER); composer.addPass(grain);
  const U = fxPass.uniforms; U.uAspect.value = innerWidth / innerHeight;
  const fl = timed(), ch = timed(), ds = timed(), tn = timed();
  const waves: { p: THREE.Vector3; s: number; t: number; d: number; r: number }[] = [];
  let stopT = 0, stopS = 0.05, slowT = 0, slowS = 1;
  const fx: ScreenFx = {
    flash(c, s, d) { const col = new THREE.Color(c); U.uFlash.value.set(col.r, col.g, col.b, 0); start(fl, s, d); },
    shockwave(p, s, d, r = 12) { if (waves.length >= 4) waves.shift(); waves.push({ p: p.clone(), s, t: 0, d: Math.max(d, 0.05), r }); },
    chromatic(s, d) { start(ch, s, d); },
    speedLines(s) { U.uSpeed.value = s; },
    desaturate(a, d) { start(ds, a, d); },
    tint(c, a, d) { const col = new THREE.Color(c); U.uTint.value.set(col.r, col.g, col.b, 0); start(tn, a, d); },
    hitStop(d, s = 0.05) { stopT = Math.max(stopT, Math.min(d, 1)); stopS = s; },
    slowMo(s, d) { slowS = s; slowT = d; },
  };

  const render: RenderSystem = {
    renderer, scene, fx, light, sunDirection, uniforms,
    get timeOfDay() { return tod; }, set timeOfDay(h) { render.setTimeOfDay(h); },
    setTimeOfDay(h) { tod = ((h % 24) + 24) % 24; applyAtmos(); },
    setWeather(w, transition = 1) {
      WT.fog = w.fog ?? 0; WT.overcast = w.overcast ?? 0; WT.storm = w.storm ?? 0; WT.tint.set(w.tint ?? 0xffffff);
      if (w.tint !== undefined) WT.tint.lerp(new THREE.Color(1, 1, 1), 0.6);
      wRate = transition > 0 ? 1 / transition : 1e3;
      if (transition <= 0) { Object.assign(W, { fog: WT.fog, overcast: WT.overcast, storm: WT.storm }); W.tint.copy(WT.tint); applyAtmos(); }
    },
  };

  // ---------- debris
  const DN = low ? 100 : 250;
  const dg = new THREE.IcosahedronGeometry(0.08, 1); const dp = dg.attributes.position; const tv = new THREE.Vector3();
  for (let i = 0; i < dp.count; i++) { tv.fromBufferAttribute(dp, i); const h = Math.sin(tv.x * 91.7 + tv.y * 47.3 + tv.z * 13.1) * 0.3 + 1; dp.setXYZ(i, tv.x * h, tv.y * h * 0.7, tv.z * h); }
  dg.computeVertexNormals();
  const debris = new THREE.InstancedMesh(dg, new THREE.MeshStandardMaterial({ map: cD, normalMap: cN, roughness: 0.9 }), DN);
  debris.frustumCulled = false; debris.castShadow = !low; scene.add(debris);
  const parts = Array.from({ length: DN }, () => ({ p: new THREE.Vector3(), v: new THREE.Vector3(), life: 0, s: 1 }));
  const q = new THREE.Quaternion(), sv = new THREE.Vector3(), eul = new THREE.Euler(), cA = new THREE.Color();
  for (let i = 0; i < DN; i++) { debris.setMatrixAt(i, m4.makeScale(0, 0, 0)); debris.setColorAt(i, cA.set(0xffffff)); }
  let di = 0;
  const DC: Partial<Record<SurfaceKind, number>> = { wood: 0x8a6440, metal: 0x555a60, water: 0xc8d4d8, glass: 0x99aabb, asphalt: 0x555555 };
  const visuals: Visuals = {
    avatar: createHero(), monster: createMonster, prop: createProp,
    debris(p, kind, amount, speed, dir) {
      const n = Math.min(40, Math.ceil(amount * (low ? 0.5 : 1)));
      for (let i = 0; i < n; i++) {
        const k = di++ % DN, d = parts[k]; d.p.copy(p); d.life = kind === 'water' ? 0.8 : rr(1.2, 2.5); d.s = rr(0.4, 1.6) * (kind === 'water' ? 0.5 : 1);
        d.v.set(rr(-1, 1), rr(0.4, 1.5), rr(-1, 1)).multiplyScalar(speed * 0.6); if (dir) d.v.addScaledVector(dir, speed * 0.5);
        debris.setColorAt(k, cA.set(DC[kind] ?? 0x8a8680).multiplyScalar(rr(0.6, 1.1)));
      }
      debris.instanceColor!.needsUpdate = true;
    },
  };

  let stubs: Stubs;
  function populate() {
    stubs.spawnProp('car', [9, 0, -17], { yaw: 0.5 }); stubs.spawnProp('car', [-9, 0, -24], { yaw: -0.2 });
    for (const z of [-8, -26, 10]) stubs.spawnProp('lamppost', [33.5, 0, z]);
    stubs.spawnProp('lamppost', [-11.5, 0, -12]);
    for (const [x, z] of [[2.2, -3.5], [3.1, -4.2], [-5, -9], [7, -12]]) stubs.spawnProp('crate', [x, 0, z], { yaw: rr(0, 3) });
    for (const [x, z] of [[-6, -6], [8, -11.5]]) stubs.spawnProp('bin', [x, 0, z]);
    const spots: [number, number][] = [[0.5, -11], [-4, -15], [5, -15.5], [1.5, -20]];
    spots.forEach(([x, z], i) => stubs.spawnMonster([x, 0, z], { wander: i === 3, name: `Target ${i + 1}`, height: 2.1 + (i % 2) * 0.2, radius: 0.6 }));
  }

  const tmpV = new THREE.Vector3(), focus = new THREE.Vector3(); let time = 0;
  return {
    scene, camera, renderer, composer, bloom, render, visuals, populate,
    attach(s) { stubs = s; },
    timeScale(dt) {
      if (stopT > 0) { stopT -= dt; return dt * stopS; }
      if (slowT > 0) { slowT -= dt; return dt * slowS; }
      return dt;
    },
    update(dt) {
      time += dt;
      for (const e of [fl, ch, ds, tn]) e.t -= dt;
      U.uFlash.value.w = fl.t > 0 ? fl.v * (fl.t / fl.d) : 0; U.uChroma.value = env(ch); U.uDesat.value = env(ds); U.uTint.value.w = env(tn); U.uTime.value = time;
      for (let i = waves.length - 1; i >= 0; i--) if ((waves[i].t += dt) >= waves[i].d) waves.splice(i, 1);
      for (let i = 0; i < 4; i++) {
        const w = waves[i], u = U.uWaves.value[i] as THREE.Vector4; if (!w) { u.w = 0; continue; }
        const dist = Math.max(1, camera.position.distanceTo(w.p)); tmpV.copy(w.p).project(camera);
        const f = w.t / w.d, rMax = Math.min(1.5, w.r / (dist * Math.tan((camera.fov * Math.PI) / 360) * 2));
        u.set(tmpV.x * 0.5 + 0.5, tmpV.y * 0.5 + 0.5, rMax * (1 - (1 - f) ** 2), tmpV.z < 1 ? w.s * (1 - f) : 0);
      }
      for (const s of pool) {
        if (!s.on) continue; s.t += dt;
        if (s.t >= s.d) { s.h.release(); continue; }
        s.l.intensity = s.h.intensity * 14 * Math.max(1, s.l.distance / 10) * (Number.isFinite(s.d) ? 1 - (s.t / s.d) ** 2 : 1);
      }
      let moving = false; const st = wRate * dt;
      for (const k of ['fog', 'overcast', 'storm'] as const) if (W[k] !== WT[k]) { moving = true; W[k] += THREE.MathUtils.clamp(WT[k] - W[k], -st, st); }
      if (!W.tint.equals(WT.tint)) { moving = true; W.tint.lerp(WT.tint, Math.min(1, st * 3)); if (Math.abs(W.tint.r - WT.tint.r) + Math.abs(W.tint.g - WT.tint.g) + Math.abs(W.tint.b - WT.tint.b) < 0.01) W.tint.copy(WT.tint); }
      if (moving) applyAtmos();
      waterU.uT.value = time; grain.uniforms.uTime.value = time;
      let any = false;
      for (let i = 0; i < DN; i++) {
        const d = parts[i]; if (d.life <= 0) continue; any = true; d.life -= dt;
        d.v.y -= 20 * dt; d.p.addScaledVector(d.v, dt); if (d.p.y < 0.04) { d.p.y = 0.04; d.v.multiplyScalar(0.4); d.v.y = Math.abs(d.v.y); }
        debris.setMatrixAt(i, m4.compose(d.p, q.setFromEuler(eul.set(i, i * 2, d.p.y)), sv.setScalar(d.life > 0 ? d.s * Math.min(1, d.life * 3) : 0)));
      }
      if (any) debris.instanceMatrix.needsUpdate = true;
    },
    draw(dt = 0.016) {
      camera.updateMatrixWorld();
      focus.copy(stubs ? stubs.ctx.player.position : tmpV.set(0, 0, 0));
      if (focus.distanceTo(camera.position) > 40) focus.copy(camera.position).addScaledVector(camera.getWorldDirection(tmpV), 20);
      sv.copy(sunDirection); sv.y = Math.max(sv.y, 0.2); sv.normalize();
      sun.target.position.set(Math.round(focus.x), 0, Math.round(focus.z)); sun.position.copy(sun.target.position).addScaledVector(sv, 120);
      sun.target.updateMatrixWorld();
      sky.position.copy(camera.position);
      for (const g of grounds) g.visible = false; water.visible = false;
      mirror.onBeforeRender(renderer, scene, camera, mirror.geometry, mirror.material as THREE.Material, null as any);
      for (const g of grounds) g.visible = true; water.visible = true;
      reflU.uReflMat.value.copy((mirror.material as THREE.ShaderMaterial).uniforms.textureMatrix.value).multiply(invMirror);
      composer.render(dt);
    },
    resize(w, h) {
      renderer.setSize(w, h); composer.setSize(w, h); mrt.setSize(Math.round(w * rs), Math.round(h * rs));
      camera.aspect = w / h; camera.updateProjectionMatrix(); U.uAspect.value = w / h;
    },
  };
}
