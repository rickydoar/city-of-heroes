import * as THREE from 'three';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import type { Quality, RenderSystem, Vec3 } from '../../../src/contracts';
import { clamp } from './util';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import cityUrl from './assets/wide_street_01_2k.hdr?url';
import skyUrl from './assets/qwantani_late_afternoon_puresky_1k.hdr?url';

/** Bosses taller than this get the open-sky backdrop. */
export const SKY_BOSS_HEIGHT = 25;

interface Env { tex: THREE.DataTexture; pmrem: THREE.Texture; dir: THREE.Vector3; rot: number; color: THREE.Color; fog: THREE.Color; ground: THREE.Color }

/** Loads an equirect HDRI, finds its sun, and builds a clamped copy for lighting. */
async function loadEnv(url: string, pm: THREE.PMREMGenerator, azimuth: number, warm: [number, number, number], target: number): Promise<Env> {
  const t = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(url);
  const { data, width, height } = t.image as { data: Float32Array; width: number; height: number };
  let best = 0, bi = 0, sum = 0, wsum = 0;
  const hor = [0, 0, 0]; let hn = 0;
  for (let y = 0; y < height / 2; y++) {
    const wgt = Math.cos((0.5 - y / height) * Math.PI);
    for (let x = 0; x < width; x++) {
      const i = (y * width + x) * 4, l = data[i] * 0.2126 + data[i + 1] * 0.7152 + data[i + 2] * 0.0722;
      if (l > best) { best = l; bi = y * width + x; }
      sum += Math.min(l, 4) * wgt; wsum += wgt;
      if (y > height * 0.45 && y < height * 0.48) { for (let k = 0; k < 3; k++) hor[k] += Math.min(data[i + k], 3); hn++; }
    }
  }
  const gain = target / (sum / wsum);
  // Median-ish ground color: average of the lower hemisphere, ignoring extremes.
  const gs: number[][] = [];
  for (let y = Math.floor(height * 0.62); y < height * 0.9; y += 8) for (let x = 0; x < width; x += 8) { const i = (y * width + x) * 4; gs.push([data[i], data[i + 1], data[i + 2]]); }
  gs.sort((a, b) => a[1] - b[1]);
  const gc = [0, 0, 0], mid = gs.slice(gs.length * 0.3 | 0, gs.length * 0.8 | 0);
  for (const g of mid) for (let k = 0; k < 3; k++) gc[k] += g[k] / mid.length * gain * warm[k];
  const bx = bi % width, by = Math.floor(bi / width);
  const sc = [0, 0, 0];
  for (let y = Math.max(0, by - 6); y < Math.min(height, by + 7); y++) for (let x = bx - 6; x <= bx + 6; x++) {
    const i = (y * width + ((x + width) % width)) * 4;
    for (let k = 0; k < 3; k++) sc[k] += data[i + k];
  }
  // Equirect u = atan(z, x) / 2pi + 0.5; rotating the environment by +rot about Y decreases that angle.
  const phi = ((bx + 0.5) / width - 0.5) * Math.PI * 2, el = clamp((0.5 - (by + 0.5) / height) * Math.PI, 0.3, 1.3);
  const dir = new THREE.Vector3(Math.cos(azimuth) * Math.cos(el), Math.sin(el), Math.sin(azimuth) * Math.cos(el));
  const mk = (limit: number) => {
    const half = new Uint16Array(data.length), one = THREE.DataUtils.toHalfFloat(1);
    for (let i = 0; i < data.length; i += 4) {
      const r = data[i] * gain * warm[0], g = data[i + 1] * gain * warm[1], b = data[i + 2] * gain * warm[2];
      const k = Math.min(1, limit / Math.max(r, g, b, 1e-6));
      half[i] = THREE.DataUtils.toHalfFloat(r * k); half[i + 1] = THREE.DataUtils.toHalfFloat(g * k); half[i + 2] = THREE.DataUtils.toHalfFloat(b * k); half[i + 3] = one;
    }
    const tex = new THREE.DataTexture(half, width, height, THREE.RGBAFormat, THREE.HalfFloatType);
    tex.mapping = THREE.EquirectangularReflectionMapping; tex.colorSpace = THREE.LinearSRGBColorSpace;
    tex.minFilter = tex.magFilter = THREE.LinearFilter; tex.flipY = true; tex.generateMipmaps = false; tex.needsUpdate = true;
    return tex;
  };
  const lit = mk(2.5), pmrem = pm.fromEquirectangular(lit).texture;
  lit.dispose();
  const tex = mk(8);
  t.dispose();
  const c = sc.map((v, k) => v * warm[k]), m = Math.max(...c);
  // Keep the measured hue but pull it toward a warm white so it stays near 1.0.
  const color = new THREE.Color(c[0] / m, c[1] / m, c[2] / m).lerp(new THREE.Color(1, 0.92, 0.82), 0.6);
  color.multiplyScalar(1 / Math.max(color.r, color.g, color.b));
  const fog = new THREE.Color(hor[0] / hn * gain * warm[0], hor[1] / hn * gain * warm[1], hor[2] / hn * gain * warm[2]);
  return { tex, pmrem, dir, rot: phi - azimuth, color, fog, ground: new THREE.Color(gc[0], gc[1], gc[2]) };
}


const noop = () => {};
type Handle = { position: Vec3; intensity: number; release(): void };
interface Slot { light: THREE.PointLight; handle: Handle | null; t: number; dur: number }

export function createRender(quality: Quality, w: number, h: number, container: HTMLElement, camera: THREE.PerspectiveCamera, shake: (i: number, d?: number) => void) {
  const renderer = new THREE.WebGLRenderer({ antialias: false, powerPreference: 'high-performance', preserveDrawingBuffer: true });
  renderer.setPixelRatio(1);
  renderer.setSize(w, h);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  renderer.domElement.style.display = 'block';
  container.appendChild(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x8a8f96);
  const sunDir = new THREE.Vector3(0.6, 0.6, 0.5).normalize();
  let SUN = 3, dim = 0;
  const sun = new THREE.DirectionalLight(new THREE.Color(1, 0.88, 0.74), SUN);
  sun.castShadow = true;
  const sm = { low: 1024, medium: 2048, high: 2048, ultra: 4096 }[quality] ?? 2048;
  sun.shadow.mapSize.set(sm, sm);
  sun.shadow.bias = -0.0004;
  sun.shadow.radius = 3;
  scene.add(sun, sun.target);
  const fog = new THREE.FogExp2(0x9a9590, 0.0004), baseFog = fog.color.clone();
  scene.fog = fog;
  let fogBase = 0.0004, weatherFog = 0, extent = 100, R = 60, BH = 20;

  const placeSun = () => {
    sun.position.copy(sunDir).multiplyScalar(extent * 3);
    const c = sun.shadow.camera;
    c.left = c.bottom = -extent; c.right = c.top = extent;
    c.near = extent * 0.5; c.far = extent * 6;
    c.updateProjectionMatrix();
    sun.shadow.normalBias = (extent * 2 / sm) * 1.5;
  };
  const applyFog = () => { fog.density = fogBase * (1 + weatherFog * 5); };

  let envs: { city: Env; sky: Env } | null = null;
  /** Drives the ground shader: fade = (start, end) of the view depression sine; tint = target radiance of the ground. */
  const groundU = { fade: { value: new THREE.Vector2(0.02, 0.12) }, tint: { value: new THREE.Color(0.12, 0.11, 0.1) } };

  const applyEnv = () => {
    const open = BH > SKY_BOSS_HEIGHT;
    fogBase = (open ? 0.35 : 0.05) / Math.max(extent * 3, 150);
    applyFog();
    groundU.fade.value.set(open ? 0.0 : 0.035, open ? 0.08 : 0.14);
    if (!envs) return;
    const e = open ? envs.sky : envs.city;
    sunDir.copy(e.dir); sun.color.copy(e.color);
    SUN = open ? 3.4 : 3.2; sun.intensity = SUN * (1 - 0.7 * dim);
    baseFog.copy(e.fog); fog.color.copy(e.fog);
    scene.environment = e.pmrem; scene.environmentRotation.y = e.rot; scene.environmentIntensity = 1.1;
    scene.background = e.tex; scene.backgroundRotation.y = e.rot;
    // Albedo that reproduces the HDRI's ground brightness under this lighting.
    if (open) groundU.tint.value.setRGB(0.16, 0.145, 0.13);
    else groundU.tint.value.copy(e.ground).multiplyScalar(Math.PI / (SUN * e.dir.y + 2.2));
    placeSun();
  };

  const pm = new THREE.PMREMGenerator(renderer);
  // Default view looks toward -Z (azimuth -pi/2). Put the sunlit side of the street behind the boss.
  const ready = Promise.all([
    loadEnv(cityUrl, pm, Math.PI * 0.5 - 1.0, [1.14, 1.0, 0.84], 0.36),
    loadEnv(skyUrl, pm, Math.PI * 0.5 - 1.1, [1.1, 1.0, 0.88], 0.45),
  ]).then(([city, sky]) => { envs = { city, sky }; pm.dispose(); applyEnv(); });

  const rt = new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: quality === 'low' ? 0 : quality === 'medium' ? 2 : 4 });
  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(1);
  composer.setSize(w, h);
  composer.addPass(new RenderPass(scene, camera));
  composer.addPass(new UnrealBloomPass(new THREE.Vector2(w, h), 0.2, 0.4, 2));
  composer.addPass(new OutputPass());
  composer.addPass(new ShaderPass({
    uniforms: { tDiffuse: { value: null } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform sampler2D tDiffuse; varying vec2 vUv;
      void main(){ vec3 c = clamp(texture2D(tDiffuse, vUv).rgb, 0.0, 1.0);
        c = mix(c, c * c * (3.0 - 2.0 * c), 0.18);
        vec2 q = vUv - 0.5; c *= 1.0 - dot(q, q) * 0.4;
        gl_FragColor = vec4(c, 1.0); }`,
  }));

  const slots: Slot[] = [];
  for (let i = 0; i < 4; i++) {
    const light = new THREE.PointLight(0xffffff, 0, 10, 2);
    scene.add(light);
    slots.push({ light, handle: null, t: 0, dur: 0 });
  }
  let next = 0;
  const flashEl = document.createElement('div');
  flashEl.style.cssText = 'position:fixed;inset:0;pointer-events:none;opacity:0;';
  container.appendChild(flashEl);
  let flashT = 0, flashD = 1, flashS = 0;

  // intensity 1 gives irradiance ~3.5 (sun-like) at 40% of range.
  function sync(s: Slot) {
    if (!s.handle) return;
    const r = s.light.distance;
    const fade = isFinite(s.dur) ? clamp(1 - s.t / Math.max(s.dur, 1e-3), 0, 1) : 1;
    s.light.position.copy(s.handle.position);
    s.light.intensity = Math.max(0, s.handle.intensity) * 0.6 * r * r * Math.sqrt(fade);
  }

  const sys: RenderSystem & { fx: { shake: (i: number, d?: number) => void } } = {
    renderer, scene,
    fx: {
      flash(color, strength, duration) {
        flashEl.style.background = '#' + new THREE.Color(color).getHexString();
        flashS = clamp(strength, 0, 1); flashD = Math.max(0.01, duration || 0.2); flashT = flashD;
        flashEl.style.opacity = String(flashS);
      },
      shake: (i, d) => shake(i, d),
      shockwave: noop, chromatic: noop, speedLines: noop, desaturate: noop, tint: noop, hitStop: noop, slowMo: noop,
    },
    light(point, color, intensity, range, duration) {
      const slot = slots.find(s => !s.handle) ?? slots.find(s => isFinite(s.dur)) ?? slots[next++ % slots.length];
      const handle: Handle = { position: point.clone(), intensity, release() { if (slot.handle === handle) { slot.handle = null; slot.light.intensity = 0; } } };
      slot.handle = handle; slot.t = 0; slot.dur = duration ?? 1;
      slot.light.color.set(color);
      slot.light.distance = Math.max(1, range || 10);
      sync(slot);
      return handle;
    },
    timeOfDay: 17.5,
    setTimeOfDay(hr) { sys.timeOfDay = hr; },
    sunDirection: sunDir,
    setWeather(wx) {
      if (wx.fog !== undefined) weatherFog = wx.fog;
      if (wx.overcast !== undefined || wx.storm !== undefined) { dim = clamp(Math.max(wx.overcast ?? 0, wx.storm ?? 0), 0, 1); sun.intensity = SUN * (1 - 0.7 * dim); }
      fog.color.copy(baseFog);
      if (wx.tint !== undefined) fog.color.lerp(new THREE.Color(wx.tint), 0.5);
      applyFog();
    },
    uniforms: { time: { value: 0 }, night: { value: 0 }, fogColor: { value: fog.color }, sunDir: { value: sunDir }, sunColor: { value: sun.color } },
  };

  return {
    sys, ready, groundU,
    fit(radius: number, bossHeight: number) {
      R = radius; BH = bossHeight;
      extent = Math.max(radius * 1.1, bossHeight * 1.5, 20);
      applyEnv(); placeSun();
    },
    resize(nw: number, nh: number) { renderer.setSize(nw, nh); composer.setSize(nw, nh); },
    update(dt: number) {
      sys.uniforms.time.value += dt;
      for (const s of slots) {
        if (!s.handle) continue;
        s.t += dt;
        if (s.t >= s.dur) s.handle.release(); else sync(s);
      }
      if (flashT > 0) { flashT = Math.max(0, flashT - dt); flashEl.style.opacity = String(flashS * flashT / flashD); }
    },
    clear() { for (const s of slots) s.handle?.release(); flashT = 0; flashEl.style.opacity = '0'; },
    render() { for (const s of slots) sync(s); composer.render(); },
  };
}
