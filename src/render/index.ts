import * as THREE from 'three';
import type { Sky } from 'three/addons/objects/Sky.js';
import type { Quality, RenderSystem, Vec3 } from '@/contracts';
import { clamp, lerp, smoothstep } from '@/core/util';
import { DAY_NIGHT, DAYLIGHT_HOUR } from './daytime';
import { Fx } from './fx';
import { LightPool } from './lights';
import { makeNoiseTexture } from './noise';
import { Pipeline, type PostHook, type PostStage } from './pipeline';
import { bearingOf, eveningHour, makeLightState, sampleLight, skyDirection, solarDirection } from './lighting';
import { PRESETS, type QualityPreset } from './quality';
import { createSun } from './shadows';
import { createSky, createSkyUniforms } from './sky';
import { Rain } from './weather';
import { WeatherStack, type Weather } from './weatherStack';


const C = (r: number, g: number, b: number) => new THREE.Color(r, g, b);

export class Renderer implements RenderSystem {
  renderer: THREE.WebGLRenderer;
  scene = new THREE.Scene();
  fx = new Fx();
  timeOfDay: number;
  /** Game hours per real second. 0 freezes the clock. */
  daySpeed: number;
  sunDirection = new THREE.Vector3(0, 1, 0);
  uniforms = {
    time: { value: 0 }, night: { value: 0 }, fogColor: { value: new THREE.Color() },
    sunDir: { value: new THREE.Vector3(0, 1, 0) }, sunColor: { value: new THREE.Color() },
    // Extras beyond the contract.
    interiorGlow: { value: 0.5 }, wetness: { value: 0.3 }, haze: { value: 0.001 }, shadowFar: { value: 300 },
    skyFill: { value: new THREE.Color() }, groundFill: { value: new THREE.Color() },
  };
  /** Current blended lighting preset. */
  readonly lighting = makeLightState();
  fill = new THREE.HemisphereLight(0x9abbe6, 0xc88a62, 1.4);
  /** Degrees added to the solar bearing, to aim the low sun down a street. */
  sunBearingOffset = 0;
  groundLevel = 0;
  renderScale: number | null = null;
  preset: QualityPreset;
  pipeline: Pipeline;
  sun: ReturnType<typeof createSun>;
  /**
   * Where the marine layer sits, tuned for real-scale San Francisco. By default the bank waits
   * offshore and a low tongue drifts under the Golden Gate deck; heavier fog raises and advances it.
   */
  fogLayout = { frontX: -10500, coverX: 4000, top: 70, topFull: 300, tongueZ: -3500, tongueWidth: 900, tongueReach: 5200 };
  exposureBias = 1;
  autoResolution = true;
  underwater = false;
  /** Tell the temporal passes where the player is so they don't smear. */
  tracked: { position: Vec3; radius: number; height: number } | null = null;
  onThunder?: (strength: number) => void;
  onWeather?: (w: { fog: number; overcast: number; storm: number }) => void;

  private sky: Sky;
  private envSky: Sky;
  private envScene = new THREE.Scene();
  private envCube: THREE.WebGLCubeRenderTarget;
  private envCam: THREE.CubeCamera;
  private pmrem: THREE.PMREMGenerator;
  private envRT: THREE.WebGLRenderTarget | null = null;
  private envKey = new THREE.Vector4(1e9, 0, 0, 0);
  private envAge = 0;
  private su = createSkyUniforms();
  private lights: LightPool;
  private rain: Rain;
  private w = { fog: 0.15, overcast: 0, storm: 0, tint: C(1, 1, 1) };
  private wFrom = { fog: 0.15, overcast: 0, storm: 0, tint: C(1, 1, 1) };
  private wTo = { fog: 0.15, overcast: 0, storm: 0, tint: C(1, 1, 1) };
  private wx = new WeatherStack();
  private wT = 1;
  private wDur = 1;
  private lightDir = new THREE.Vector3(0, 1, 0);
  private moonDir = new THREE.Vector3();
  private bolt = 0;
  private nextBolt = 4;
  private flare = 0;
  private lastBake = 0;
  private key = new THREE.Vector4();
  private tmpV = new THREE.Vector3();
  private scale = 1;
  private perfAcc = 0;
  private perfN = 0;
  private clock = 0;
  private sceneFog = new THREE.FogExp2(0xffffff, 0);
  private tmp = new THREE.Color();

  constructor(container: HTMLElement, private camera: THREE.PerspectiveCamera, public quality: Quality, readonly dayNight = DAY_NIGHT) {
    this.timeOfDay = dayNight ? eveningHour(22) : DAYLIGHT_HOUR;
    this.daySpeed = dayNight ? 1 / 150 : 0;
    this.preset = PRESETS[quality];
    const r = (this.renderer = new THREE.WebGLRenderer({ antialias: false, stencil: false, depth: false, powerPreference: 'high-performance' }));
    r.setPixelRatio(1);
    r.toneMapping = THREE.AgXToneMapping; // only affects direct-to-canvas renders by other modules
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.BasicShadowMap; // raw depth for PCSS
    r.info.autoReset = false;
    container.appendChild(r.domElement);

    this.sky = createSky(this.su, false);
    this.sky.name = 'sky';
    this.scene.add(this.sky);
    this.envSky = createSky(this.su, true);
    this.envScene.add(this.envSky);
    this.envCube = new THREE.WebGLCubeRenderTarget(256, { type: THREE.HalfFloatType, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter });
    this.envCam = new THREE.CubeCamera(1, 2000, this.envCube);
    this.pmrem = new THREE.PMREMGenerator(r);

    this.sun = createSun(this.preset.shadowMap, this.preset.shadowFar);
    this.scene.add(this.sun, this.fill);
    this.lights = new LightPool(this.scene, this.preset.lights);
    this.rain = new Rain(this.preset.rain);
    this.scene.add(this.rain.mesh);
    // Fog is applied in screen space; scene.fog stays for modules that read its color.
    this.scene.fog = this.sceneFog;

    this.pipeline = new Pipeline(r, this.scene, camera, this.preset, this.su, makeNoiseTexture(), this.fx, this.sun);
    this.pipeline.fog.tSky.value = this.envCube.texture;
    this.resize();
    window.addEventListener('resize', () => this.resize());
    this.applySky(0);
  }

  resize() {
    const w = Math.max(1, window.innerWidth), h = Math.max(1, window.innerHeight);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const outW = Math.floor(w * dpr), outH = Math.floor(h * dpr);
    // On dense displays render about one pixel per CSS pixel and let FSR rebuild the rest.
    let sc = this.renderScale ?? (dpr > 1.25 ? Math.min(this.preset.renderScale, Math.max(0.5, 1 / dpr) * (this.preset.renderScale / 0.9)) : this.preset.renderScale);
    sc = Math.min(sc, 1, Math.sqrt(this.preset.maxPixels / (outW * outH))) * this.scale;
    this.renderer.setSize(outW, outH, false);
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    this.pipeline.setSize(Math.max(1, Math.floor(outW * sc)), Math.max(1, Math.floor(outH * sc)), outW, outH);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
  }

  light(point: Vec3, color: THREE.ColorRepresentation, intensity: number, range: number, duration: number) {
    return this.lights.add(point, color, intensity, range, duration);
  }

  /** Scene depth (R32F, raw 0..1) of the current frame, valid inside post hooks. */
  get depthTexture() { return this.pipeline.depthTexture; }
  /** Insert a pass after opaque geometry or after fog, before transparent effects. */
  addPostHook(stage: PostStage, fn: PostHook) { return this.pipeline.addHook(stage, fn); }
  /** Screen-space reflections (premultiplied) used where SSR finds nothing. */
  setFallbackReflections(t: THREE.Texture | null) { this.pipeline.fallbackReflections = t; }
  /** Rotate the sun path so that at the current hour the sun stands at `bearing` degrees. */
  aimSun(bearing: number) {
    this.sunBearingOffset = bearing - bearingOf(solarDirection(this.timeOfDay, new THREE.Vector3()));
    this.setTimeOfDay(this.timeOfDay);
  }
  /** Jump to a named look: golden, sunset, midday, twilight, midnight. */
  setPreset(name: string) {
    const e = ({ golden: 20, sunset: 6, midday: 65, twilight: -5, midnight: -25 } as Record<string, number>)[name];
    if (e !== undefined) this.setTimeOfDay(eveningHour(e));
  }

  setTimeOfDay(h: number) {
    this.timeOfDay = this.dayNight ? ((h % 24) + 24) % 24 : DAYLIGHT_HOUR;
    this.envAge = 1e9;
    this.pipeline.snapExposure = true;
    this.applySky(0);
  }

  setWeather(w: Weather, transition = 3) {
    this.wx.apply(w);
    this.retarget(transition);
  }
  /** Layer a temporary change over the current weather. Call the result to remove it. */
  pushWeather(w: Weather, transition = 1.5) {
    const off = this.wx.push(w);
    this.retarget(transition);
    return (back = transition) => { off(); this.retarget(back); };
  }
  /** Weather underneath all temporary changes. */
  setBaseWeather(w: Weather) { this.wx.setBase(w); this.retarget(0); }
  /** The weather currently requested. Passing a saved copy back to setWeather ends the change made after saving it. */
  get weather() { return this.wx.snapshot(); }

  private retarget(transition: number) {
    Object.assign(this.wFrom, { fog: this.w.fog, overcast: this.w.overcast, storm: this.w.storm });
    this.wFrom.tint.copy(this.w.tint);
    const n = this.wx.current;
    Object.assign(this.wTo, { fog: n.fog, overcast: n.overcast, storm: n.storm });
    // Keep the hue and drop most of the darkening a mid-grey tint would cause.
    const t = this.wTo.tint.copy(n.tint);
    t.multiplyScalar(1 / Math.max(t.r, t.g, t.b, 0.05)).lerp(this.tmp.setRGB(1, 1, 1), 0.4);
    this.onWeather?.(this.wTo);
    this.wT = 0;
    this.wDur = Math.max(0, transition);
    if (this.wDur === 0) {
      this.stepWeather(1);
      this.pipeline.snapExposure = true;
      this.pipeline.wetness = smoothstep(0.2, 0.7, this.w.storm);
      this.envAge = 1e9;
      this.applySky(0);
    }
  }
  /** Remember a quality choice. Resolution follows at once; effect passes change on the next load. */
  setQuality(q: Quality) {
    if (!PRESETS[q]) return;
    try { localStorage.setItem('coh.quality', q); } catch { /* ignore */ }
    this.renderScale = q === this.quality ? null : PRESETS[q].renderScale;
    this.resize();
  }

  private stepWeather(dt: number) {
    if (this.wT >= 1) return;
    this.wT = this.wDur > 0 ? Math.min(1, this.wT + dt / this.wDur) : 1;
    const t = this.wT * this.wT * (3 - 2 * this.wT);
    this.w.fog = lerp(this.wFrom.fog, this.wTo.fog, t);
    this.w.overcast = lerp(this.wFrom.overcast, this.wTo.overcast, t);
    this.w.storm = lerp(this.wFrom.storm, this.wTo.storm, t);
    this.w.tint.lerpColors(this.wFrom.tint, this.wTo.tint, t);
  }

  /** dt is game time. */
  update(dt: number) {
    this.clock += dt;
    this.uniforms.time.value = this.clock;
    this.timeOfDay = this.dayNight ? (this.timeOfDay + dt * this.daySpeed) % 24 : DAYLIGHT_HOUR;
    this.stepWeather(dt);
    const wetT = smoothstep(0.2, 0.7, this.w.storm);
    this.pipeline.wetness += clamp(wetT - this.pipeline.wetness, -dt * 0.02, dt * 0.15);
    this.envAge += dt;
    if (this.w.storm > 0.4) {
      this.nextBolt -= dt * this.w.storm;
      if (this.nextBolt <= 0) {
        this.nextBolt = 3 + Math.random() * 8;
        this.bolt = 1;
        this.onThunder?.(this.w.storm);
      }
    }
    this.bolt = Math.max(0, this.bolt - dt * 3);
    this.applySky(dt);
  }

  private applySky(dt: number) {
    solarDirection(this.timeOfDay, this.sunDirection, this.sunBearingOffset);
    const y = this.sunDirection.y;
    const elev = THREE.MathUtils.radToDeg(Math.asin(clamp(y, -1, 1)));
    const L = sampleLight(elev, this.lighting);
    skyDirection(lerp(8, 28, smoothstep(-5, -25, elev)), 150 + this.sunBearingOffset, this.moonDir);

    const storm = this.w.storm, over = Math.max(this.w.overcast, storm), fog = this.w.fog;
    const heavy = smoothstep(0.15, 1, fog);
    const useSun = y > 0;
    if (useSun) {
      this.lightDir.copy(this.sunDirection);
      if (this.lightDir.y < 0.07) { this.lightDir.y = 0.07; this.lightDir.normalize(); }
    } else this.lightDir.copy(this.moonDir);
    const direct = L.lightIntensity * (1 - over * 0.88) * (1 - smoothstep(0.5, 1, fog) * 0.6);
    this.sun.position.copy(this.lightDir);
    this.sun.color.copy(L.lightColor);
    this.sun.intensity = direct;
    this.sun.shadow.intensity = 1 - over * 0.5;
    this.sun.updateMatrixWorld();

    const lum = L.fogColor.r * 0.2126 + L.fogColor.g * 0.7152 + L.fogColor.b * 0.0722;
    const haze = this.su.uHazeColor.value.copy(L.fogColor).lerp(this.tmp.setRGB(lum, lum, lum * 1.05), over * 0.7).multiplyScalar(1 - storm * 0.45);

    this.fill.color.copy(L.hemiSky).lerp(this.tmp.setRGB(lum, lum, lum), over * 0.5);
    this.fill.groundColor.copy(L.hemiGround);
    this.fill.intensity = L.hemiIntensity * (1 + over * 0.3) * (1 - storm * 0.35);

    const su = this.su;
    const night = 1 - smoothstep(-8, 2, elev);
    su.uSkyGain.value = L.skyExposure;
    su.uDusk.value = smoothstep(4, -4, elev);
    su.uNight.value = L.night;
    su.uStars.value = smoothstep(-3, -12, elev);
    su.uGlowZenith.value.copy(L.glowZenith);
    su.uGlowHorizon.value.copy(L.glowHorizon);
    su.uOvercast.value = over;
    su.uStorm.value = storm;
    su.uHaze.value = heavy * 0.85;
    su.uTint.value.copy(this.w.tint);
    su.uMoonDir.value.copy(this.moonDir);
    su.uBolt.value = this.bolt * (0.6 + 0.4 * Math.sin(this.clock * 60)) * 1.5;
    su.uGround.value.copy(L.hemiGround).multiplyScalar(0.25 * L.hemiIntensity);

    const skySun = this.tmpV.copy(this.sunDirection);
    const minY = Math.sin(THREE.MathUtils.degToRad(-1.5));
    if (skySun.y < minY) { const k = Math.sqrt(1 - minY * minY) / Math.max(1e-4, Math.hypot(skySun.x, skySun.z)); skySun.set(skySun.x * k, minY, skySun.z * k); }
    for (const s of [this.sky, this.envSky]) {
      const m = s.material.uniforms;
      m.sunPosition.value.copy(skySun);
      m.mieCoefficient.value = L.mie;
      m.cloudCoverage.value = lerp(L.cloudCoverage, 0.95, over);
      m.cloudDensity.value = lerp(L.cloudDensity, 0.85, over);
      m.time.value = this.clock;
    }

    const p = this.pipeline, F = this.fogLayout;
    const adv = smoothstep(0.1, 1, fog);
    p.fog.uLightDir.value.copy(this.lightDir);
    p.fog.uBank.value.set(lerp(F.frontX, F.coverX, adv), lerp(F.top, F.topFull, adv), lerp(0.004, 0.014, adv), smoothstep(0.6, 1, fog) * 0.8);
    p.fog.uTongue.value.set(F.tongueZ, F.tongueWidth, F.tongueReach, 0);
    p.fog.uWind.value.x -= dt * (12 + storm * 30);
    p.fog.uWind.value.y -= dt * 3;
    p.fog.uFogLit.value.copy(L.lightColor).multiplyScalar(direct * 0.3);
    p.fog.uFogAmb.value.copy(L.hemiSky).multiplyScalar(L.hemiIntensity * 0.45).lerp(haze, 0.4);
    p.atmos.uFog.value.set(L.fogDensity * 0.6, 900, heavy * heavy * 0.006 + storm * 0.0018 + over * 0.0002, 160);
    p.atmos.uUnder.value = this.underwater ? 1 : 0;
    p.atmos.uAirGlow.value = (L.haze + heavy * 0.006 + storm * 0.002) * 0.6;

    this.flare = useSun ? smoothstep(0, 0.08, y) * (1 - over) * (1 - heavy) : 0;
    p.final.uSunCol.value.copy(L.lightColor);
    const exposure = L.exposure * this.exposureBias * (1 + over * 0.15);
    p.final.uExposure.value = p.bloomPre.uExposure.value = exposure;
    p.settings.exposureKey = L.key;
    p.final.uBloom.value = L.bloom;
    p.bloomPre.uThreshold.value = L.threshold;
    p.final.uBalance.value.set(L.balR, L.balG, L.balB);
    p.final.uGrade.value.set(L.contrast, L.saturation - over * 0.12);

    const U = this.uniforms;
    U.night.value = night;
    U.fogColor.value.copy(haze).multiply(this.w.tint);
    U.sunDir.value.copy(this.lightDir);
    U.sunColor.value.copy(L.lightColor).multiplyScalar(direct);
    U.interiorGlow.value = L.interiorGlow;
    U.wetness.value = Math.max(L.wetness, p.wetness);
    U.haze.value = L.haze + heavy * 0.004;
    U.skyFill.value.copy(this.fill.color).multiplyScalar(this.fill.intensity);
    U.groundFill.value.copy(this.fill.groundColor).multiplyScalar(this.fill.intensity);
    U.shadowFar.value = this.sun.shadow.camera.far;
    this.sceneFog.color.copy(U.fogColor.value);
    this.scene.environmentIntensity = L.envIntensity;

    // Re-bake the environment when the sky changes, at most 15 times a second.
    const key = this.key.set(elev * 0.5, over * 6, heavy * 4, this.w.tint.r + this.w.tint.g * 2 + this.w.tint.b * 3);
    const now = performance.now();
    const delta = Math.abs(key.x - this.envKey.x) + Math.abs(key.y - this.envKey.y) + Math.abs(key.z - this.envKey.z) + Math.abs(key.w - this.envKey.w);
    if (!this.envRT || this.envAge > 1e8 || (delta > 0.12 && now - this.lastBake > 66)) {
      this.envKey.copy(key);
      this.envAge = 0;
      this.lastBake = now;
      const b = su.uBolt.value;
      su.uBolt.value = 0;
      const prev = this.renderer.getRenderTarget();
      this.envCam.update(this.renderer, this.envScene);
      this.envRT = this.pmrem.fromCubemap(this.envCube.texture, this.envRT as any);
      this.renderer.setRenderTarget(prev);
      su.uBolt.value = b;
      this.scene.environment = this.envRT.texture;
    }
  }

  render(dt: number, realDt: number) {
    const cam = this.camera;
    cam.updateMatrixWorld();
    this.sky.position.setFromMatrixPosition(cam.matrixWorld);
    // Shadow reach grows with altitude.
    const base = this.preset.shadowFar, alt = Math.max(0, cam.position.y - this.groundLevel);
    this.sun.shadow.camera.far = Math.round(clamp(base + Math.max(0, alt - 30) * 3, base, base * 4) / 10) * 10;
    const near = alt > 150 ? 1.2 : 0.3;
    if (cam.near !== near && (cam.near === 0.3 || cam.near === 1.2)) { cam.near = near; cam.updateProjectionMatrix(); }
    this.lights.update(dt, cam.position, lerp(1.6, 1.0, this.uniforms.night.value));
    this.pipeline.atmos.uLights.value = this.lights.export(this.pipeline.atmos.uLightPos.value, this.pipeline.atmos.uLightCol.value);
    this.rain.update(this.clock, cam.position, smoothstep(0.2, 0.9, this.w.storm), this.tmp.copy(this.uniforms.fogColor.value).multiplyScalar(1.8).addScalar(0.03));
    if (this.tracked) this.pipeline.setMover(this.tracked.position, this.tracked.radius, this.tracked.height);
    this.pipeline.render(this.clock, this.sunDirection, this.flare, realDt);
    if (this.autoResolution) this.adapt(realDt);
  }

  private adapt(dt: number) {
    if (dt > 0.25) return;
    this.perfAcc += dt;
    this.perfN++;
    if (this.perfAcc < 3) return;
    const avg = this.perfAcc / this.perfN;
    this.perfAcc = this.perfN = 0;
    let s = this.scale;
    if (avg > 1 / 40) s = Math.max(0.6, s - 0.1);
    else if (avg < 1 / 57 && s < 1) s = Math.min(1, s + 0.05);
    if (s !== this.scale) { this.scale = s; this.resize(); }
  }
}
