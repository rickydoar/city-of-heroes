// Additive city-scale lighting derived from a height map of the world.
// Ported to GLSL from mrdoob/slop-newyork (MIT, (c) 2026 Mr.doob). See dev/citylight/NOTES.md.
import * as THREE from 'three';
import type { BuildingInfo, GameContext, GameModule } from '@/contracts';
import { settingsFor, type CityLightSettings } from './quality';
import { HeightLevel, WorldSampler, sampleLevel, despeckle, deriveLevel, sweepShade, packLevel } from './heightmap';
import { createUniforms, PassRunner, shaderFailed, type CityLightUniforms } from './glsl';
import { LightVolume } from './volume';
import { MaterialPatcher } from './materials';
import { SunShafts } from './shafts';

export interface CityLightConfig {
  enabled?: boolean;
  /** Multipliers, 1 = default. */
  shadows?: number;
  skyVisibility?: number;
  bounce?: number;
  shafts?: number;
  /** Metres covered by the engine's shadow maps. -1 detects it, 0 applies height-map shadows everywhere. */
  shadowReach?: number;
  /** 0..1 share of height-map shadow applied inside the shadow maps' reach. */
  nearFill?: number;
  /** Absolute street haze density per metre; null derives it from sun elevation. */
  haze?: number | null;
  /** 0..1 weather, as passed to ctx.render.setWeather. */
  fog?: number;
  overcast?: number;
}

export interface CityLightModule extends GameModule {
  configure(c: CityLightConfig): void;
  /** Resample the height map around a point, or everywhere when omitted. */
  invalidate(point?: { x: number; z: number }, radius?: number): void;
  /** 1 in sunlight, 0 in the city's shade. Useful for gameplay or custom shaders. */
  sunVisibility(p: { x: number; y: number; z: number }): number;
  /** Finishes all pending work synchronously. For loading screens and captures. */
  settle(): void;
  readonly uniforms: CityLightUniforms | null;
  stats(): Record<string, unknown>;
}

// Warmer than slop-newyork's 0.36/0.32/0.28 so that bounce reads against the cool sky fill.
const ALBEDO = new THREE.Color(0.44, 0.33, 0.23);
const smooth = (a: number, b: number, x: number) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

function inert(reason: string): CityLightModule {
  return { configure() {}, invalidate() {}, sunVisibility: () => 1, settle() {}, uniforms: null, stats: () => ({ active: false, reason }) };
}

export async function createCityLight(ctx: GameContext): Promise<GameModule & Partial<CityLightModule>> {
  try {
    const flag = ctx.params?.get?.('citylight');
    if (flag === '0' || flag === 'off') return inert('disabled by ?citylight=0');
    const renderer = ctx.render?.renderer;
    if (!(renderer as any)?.isWebGLRenderer) return inert('no WebGLRenderer');
    if (!(ctx.scene ?? ctx.render.scene) || !ctx.camera) return inert('no scene or camera');
    if (typeof ctx.world?.floorHeight !== 'function') return inert('no world.floorHeight');
    if (!renderer.extensions.has('EXT_color_buffer_float') && !renderer.extensions.has('EXT_color_buffer_half_float')) return inert('no float render targets');
    return new CityLight(ctx);
  } catch (err) {
    console.warn('[citylight] disabled:', err);
    return inert(String(err));
  }
}

class CityLight implements CityLightModule {
  readonly uniforms = createUniforms();
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private s: CityLightSettings;
  private sampler: WorldSampler;
  private near: HeightLevel;
  private nearBack: HeightLevel;
  private far: HeightLevel;
  private atlas: Uint16Array;
  private tex: THREE.DataTexture;
  private map = { value: null as THREE.Texture | null };
  private runner: PassRunner;
  private volume: LightVolume;
  private patcher: MaterialPatcher;
  private shafts: SunShafts | null = null;
  private cfg = { enabled: true, shadows: 1, skyVisibility: 1, bounce: 1, shafts: 1, shadowReach: -1, nearFill: 0, haze: null as number | null, fog: 0, overcast: 0 };

  private job: Generator<void> | null = null;
  private jobKind = '';
  private hasNear = false;
  private hasFar = false;
  private fixed: boolean;
  private fullRebuild = false;
  private dirty: { x: number; z: number; r: number; at: number }[] = [];
  private version = 0;
  private clock = 0;
  private sinceSweep = 0;
  private refreshRow = 0;
  private refreshChanged = false;
  private refreshClock = 0;
  private fade = 0;
  private volFade = 0;
  private dead = false;
  private started = false;
  private offs: (() => void)[] = [];

  private lights = new Set<any>();
  private sun = new THREE.Vector3(0, 1, 0);
  private sweptSun = new THREE.Vector3();
  private light = new THREE.Color();
  private bounceCol = new THREE.Color();
  private grey = new THREE.Color();
  private eye = new THREE.Vector3();
  private tmp = new THREE.Vector3();
  private tmp2 = new THREE.Vector3();
  private flip: boolean | null = null;

  constructor(private ctx: GameContext) {
    this.renderer = ctx.render.renderer;
    this.scene = ctx.scene ?? ctx.render.scene;
    this.s = settingsFor(ctx.quality ?? 'high');
    const flag = ctx.params?.get?.('citylightShafts');
    if (flag === '0') this.s = { ...this.s, shaftSteps: 0 };
    else if (flag === '1' && !this.s.shaftSteps) this.s = { ...this.s, shaftSteps: 10 };
    this.sampler = new WorldSampler(ctx.world);
    const n = this.s.mapSize, b = this.sampler.bounds;
    const span = Math.max(b.maxX - b.minX, b.maxZ - b.minZ);
    // Small worlds get one fixed window with finer cells and no second level.
    this.fixed = span <= n * this.s.nearCell;
    const cell = this.fixed ? Math.max(1.5, (span * 1.05) / n) : this.s.nearCell;
    this.near = new HeightLevel(n, cell);
    this.nearBack = new HeightLevel(n, cell);
    this.far = new HeightLevel(n, Math.max(cell, span / n));
    this.far.minX = (b.minX + b.maxX) / 2 - this.far.extent / 2;
    this.far.minZ = (b.minZ + b.maxZ) / 2 - this.far.extent / 2;
    this.atlas = new Uint16Array(n * n * 8);
    this.tex = new THREE.DataTexture(this.atlas, n * 2, n, THREE.RGBAFormat, THREE.HalfFloatType);
    this.tex.minFilter = this.tex.magFilter = THREE.LinearFilter;
    this.tex.generateMipmaps = false;
    this.tex.needsUpdate = true;
    this.map.value = this.tex;
    this.runner = new PassRunner(this.renderer);
    this.volume = new LightVolume(this.renderer, this.runner, this.uniforms, this.s, this.map);
    this.patcher = new MaterialPatcher(this.renderer, this.scene, this.uniforms, this.s);
    this.patcher.onLight = (l: any) => { if (l.isDirectionalLight || l.isSunLight) this.lights.add(l); };
    try {
      this.selfTest();
      if (ctx.params?.get?.('citylightVertex') === '1') this.patcher.forceVertex = true;
      if (this.s.shaftSteps > 0) {
        this.shafts = new SunShafts(this.renderer, this.runner, this.uniforms, this.s, ctx.camera, this.scene, this.map, ctx.render);
        this.shafts.onError = (e) => console.warn('[citylight] sun shafts disabled:', e);
      }
      const preset = (ctx.render as any).cityLight;
      if (preset && typeof preset === 'object') this.configure(preset);
      this.listen();
      this.renderer.domElement?.addEventListener?.('webglcontextrestored', this.onRestored);
      // Do the coarse first pass behind the loading screen.
      this.readEye();
      this.readSun(this.findLight());
      this.schedule();
      const end = performance.now() + 400;
      while (!this.hasNear && this.job && performance.now() < end) this.work(20);
    } catch (e) {
      this.dispose();
      throw e;
    }
  }

  private onRestored = () => {
    this.volume.dispose();
    this.volume = new LightVolume(this.renderer, this.runner, this.uniforms, this.s, this.map);
    this.volFade = 0;
    this.tex.needsUpdate = true;
    if (this.hasNear) this.volume.uploadMap();
  };

  /** Compiles one patched material up front so an incompatible three build disables the module cleanly. */
  private selfTest() {
    const scene = new THREE.Scene();
    const mat = new THREE.MeshStandardMaterial();
    const geo = new THREE.PlaneGeometry(1, 1);
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    const light = new THREE.DirectionalLight();
    light.castShadow = true;
    light.shadow.mapSize.set(16, 16);
    scene.add(mesh, light, new THREE.HemisphereLight());
    const cam = new THREE.PerspectiveCamera(60, 1, 0.1, 10);
    cam.position.z = 2;
    const rt = new THREE.WebGLRenderTarget(4, 4);
    this.patcher.patch(mat);
    const prev = this.renderer.getRenderTarget();
    const autoClear = this.renderer.autoClear;
    try {
      this.renderer.setRenderTarget(rt);
      this.renderer.render(scene, cam);
      if (shaderFailed(this.renderer, mat)) throw new Error('patched material failed to compile');
    } finally {
      this.renderer.setRenderTarget(prev);
      this.renderer.autoClear = autoClear;
      this.patcher.unpatch(mat);
      mat.dispose(); geo.dispose(); rt.dispose(); light.dispose();
    }
  }

  private listen() {
    const ev = this.ctx.events;
    if (!ev) return;
    const on = (k: string, fn: (e: any) => void) => {
      try {
        const off = ev.onAny?.(k, (e) => { try { if (!this.dead) fn(e ?? {}); } catch (err) { console.warn('[citylight]', err); } });
        if (typeof off === 'function') this.offs.push(off);
      } catch { /* optional */ }
    };
    on('citylight:config', (e) => this.configure(e));
    on('citylight:invalidate', (e) => this.invalidate(e.point ?? (Number.isFinite(e.x) ? e : undefined), e.radius));
    on('citylight:patch', (e) => { if (e.object?.isObject3D) this.patcher.scanAll(e.object); else if (e.material?.isMaterial) this.patcher.patch(e.material); });
    on('building:damaged', (e) => this.buildingChanged(e, e.collapsed ? 1.6 : 1));
    on('building:restored', (e) => this.buildingChanged(e, 1.6));
    const sub = <K extends 'world:destroyed' | 'world:impact'>(k: K, fn: (e: any) => void) => {
      try { const off = ev.on?.(k, (e: any) => { if (!this.dead && e?.point) fn(e); }); if (typeof off === 'function') this.offs.push(off); } catch { /* optional */ }
    };
    sub('world:destroyed', (e) => { if (e.kind === 'building' || e.kind === 'buildingPart' || e.kind === 'ground') this.invalidate(e.point, Math.max(20, (e.size || 10) * 2)); });
    sub('world:impact', (e) => {
      if (!(e.power >= 10)) return;
      const r = Math.max(20, (e.radius || 10) * 1.5);
      if (!this.direct(0) && (!this.lastImpact || this.clock - this.lastImpact.at > 0.5)) this.learn(e.point, Math.min(150, r + 20));
      this.lastImpact = { x: e.point.x, z: e.point.z, r, at: this.clock };
      if (e.power >= 30) this.invalidate(e.point, r);
    });
  }

  // BuildingAccess has no lookup by id, so remember footprints seen near the camera and recent impacts.
  private footprints = new Map<number, { x: number; z: number; r: number; h: number }>();
  private lastImpact: { x: number; z: number; r: number; at: number } | null = null;
  private rememberClock = 0;
  private wideLearn = -100;

  private remember(b: BuildingInfo | null | undefined) {
    if (!b || !Array.isArray(b.footprint) || !b.footprint.length) return null;
    let f = this.footprints.get(b.id);
    if (f) return f;
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const [x, z] of b.footprint) { x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z); }
    f = { x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.max(x1 - x0, z1 - z0) / 2, h: Math.max(0, (b.topY - b.baseY) || 0) };
    if (!Number.isFinite(f.x + f.z + f.r)) return null;
    if (this.footprints.size > 20000) this.footprints.clear();
    this.footprints.set(b.id, f);
    return f;
  }

  /** The world's ids index its building table; read the box directly when that layout is present. */
  private direct(id: number) {
    const b = (this.ctx.world as any).data?.b;
    if (!b?.box || !Number.isInteger(id) || id < 0 || id >= b.count || b.box.length < b.count * 4) return null;
    const o = id * 4, x0 = b.box[o], z0 = b.box[o + 1], x1 = b.box[o + 2], z1 = b.box[o + 3];
    if (!(x1 >= x0 && z1 >= z0)) return null;
    return { x: (x0 + x1) / 2, z: (z0 + z1) / 2, r: Math.max(x1 - x0, z1 - z0) / 2, h: Number(b.h?.[id]) || 0 };
  }

  private learn(p: { x: number; y?: number; z: number }, r: number) {
    const acc = this.ctx.world.buildings;
    if (!acc) return;
    try {
      this.tmp2.set(p.x, p.y ?? 0, p.z);
      if (typeof acc.near === 'function') for (const b of acc.near(this.tmp2, r) ?? []) this.remember(b);
      else this.remember(acc.at?.(p.x, p.z));
    } catch { /* optional */ }
  }

  private buildingChanged(e: any, spread: number) {
    const acc: any = this.ctx.world.buildings;
    let f = this.footprints.get(e.id) ?? null;
    if (!f) {
      try { f = this.remember(e.building ?? acc?.get?.(e.id) ?? acc?.byId?.(e.id)); } catch { /* optional */ }
    }
    f ??= this.direct(e.id);
    const hint = e.point ?? e.position ?? (this.lastImpact && this.clock - this.lastImpact.at < 15 ? this.lastImpact : null);
    if (!f && hint) { this.learn(hint, 100); f = this.footprints.get(e.id) ?? null; }
    if (!f && this.clock - this.wideLearn > 10) { this.wideLearn = this.clock; this.learn(this.eye, 300); f = this.footprints.get(e.id) ?? null; }
    if (f) this.invalidate(f, (f.r + 12 + Math.min(80, f.h * 0.4)) * spread);
    else if (hint) this.invalidate(hint, Math.max(80, hint.r ?? 0));
    else this.invalidate(this.eye, 600);
  }

  configure(c: CityLightConfig) {
    if (!c) return;
    for (const k of Object.keys(this.cfg) as (keyof typeof this.cfg)[]) {
      const v = (c as any)[k];
      if (v === undefined) continue;
      if (k === 'enabled') this.cfg.enabled = !!v;
      else if (k === 'haze' && v === null) this.cfg.haze = null;
      else if (Number.isFinite(v)) (this.cfg as any)[k] = k === 'shadowReach' ? v : Math.max(0, v);
    }
  }

  invalidate(point?: { x: number; z: number }, radius = 60) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.z)) { this.fullRebuild = true; return; }
    const r = Math.min(600, Math.max(8, Number.isFinite(radius) ? radius : 60));
    // Collapses animate, so look again once they have settled.
    for (const delay of [0.5, 6]) {
      const at = this.clock + delay;
      const near = this.dirty.find((d) => Math.abs(d.at - at) < 1.5 && Math.hypot(d.x - point.x, d.z - point.z) < d.r);
      if (near) near.r = Math.min(600, Math.max(near.r, Math.hypot(near.x - point.x, near.z - point.z) + r));
      else if (this.dirty.length < 64) this.dirty.push({ x: point.x, z: point.z, r, at });
      else this.fullRebuild = true;
    }
  }

  sunVisibility(p: { x: number; y: number; z: number }) {
    if (this.dead || !this.hasNear) return 1;
    let lvl = this.near, k = lvl.index(p.x, p.z);
    if (k < 0) { lvl = this.far; k = lvl.index(p.x, p.z); }
    if (k < 0) return 1;
    const h = lvl.shade[k];
    return smooth(h - 1.5, h + 1.5, p.y + 3);
  }

  // ---------- background work ----------

  private place(level: HeightLevel) {
    if (this.fixed) {
      const b = this.sampler.bounds;
      level.minX = (b.minX + b.maxX - level.extent) / 2;
      level.minZ = (b.minZ + b.maxZ - level.extent) / 2;
      return;
    }
    const snap = level.cell * 32;
    level.minX = Math.round((this.eye.x - level.extent / 2) / snap) * snap;
    level.minZ = Math.round((this.eye.z - level.extent / 2) / snap) * snap;
  }

  private *publish(level: HeightLevel, slot: number, shadeOnly = false): Generator<void> {
    yield* packLevel(level, this.atlas, slot, shadeOnly);
  }
  private commit(level: HeightLevel, slot: number) {
    (slot ? this.uniforms.clFar : this.uniforms.clNear).value.set(level.minX, level.minZ, 1 / level.extent, level.cell);
    this.tex.needsUpdate = true;
    this.volume.uploadMap();
    this.version++;
  }

  private *sweepAll(sun: THREE.Vector3): Generator<void> {
    if (this.hasFar) { yield* sweepShade(this.far, sun); yield* this.publish(this.far, 1, true); }
    yield* sweepShade(this.near, sun, this.hasFar ? this.far : undefined);
    yield* this.publish(this.near, 0, true);
    this.sweptSun.copy(sun);
    this.sinceSweep = 0;
    this.commit(this.near, 0);
  }

  private *buildNear(reuse: boolean, progressive: boolean): Generator<void> {
    const next = this.nearBack;
    this.place(next);
    const sun = this.sun.clone();
    if (progressive) {
      let coarse = false;
      const gen = sampleLevel(next, this.sampler, 4, undefined, () => { coarse = true; });
      while (!coarse && !gen.next().done) yield;
      this.near.copyFrom(next);
      yield* deriveLevel(this.near, this.sampler);
      yield* sweepShade(this.near, sun);
      yield* this.publish(this.near, 0);
      // Until the far level exists, both halves show the near window.
      yield* this.publish(this.near, 1);
      this.commit(this.near, 1);
      this.commit(this.near, 0);
      this.sweptSun.copy(sun);
      this.hasNear = true;
      yield* gen;
    } else {
      yield* sampleLevel(next, this.sampler, 1, reuse ? this.near : undefined);
    }
    yield* despeckle(next);
    yield* deriveLevel(next, this.sampler);
    const now = this.sun.clone();
    yield* sweepShade(next, now, this.hasFar ? this.far : undefined);
    // Packing into the shared array is invisible until commit, as long as nothing uploads meanwhile.
    yield* this.publish(next, 0);
    this.nearBack = this.near;
    this.near = next;
    this.sweptSun.copy(now);
    this.sinceSweep = 0;
    this.commit(next, 0);
  }

  private *buildFar(): Generator<void> {
    this.hasFar = false;
    yield* sampleLevel(this.far, this.sampler, 1);
    yield* deriveLevel(this.far, this.sampler);
    yield* sweepShade(this.far, this.sun.clone());
    yield* this.publish(this.far, 1);
    this.hasFar = true;
    this.commit(this.far, 1);
    yield* this.sweepAll(this.sun.clone());
  }

  private *initial(): Generator<void> {
    yield* this.buildNear(false, true);
    if (!this.fixed) yield* this.buildFar();
  }

  private *resample(list: { x: number; z: number; r: number }[]): Generator<void> {
    for (const [slot, lvl] of [[0, this.near], [1, this.far]] as [number, HeightLevel][]) {
      if (slot && !this.hasFar) continue;
      let changed = false;
      for (const d of list) {
        const n = lvl.size, c = lvl.cell;
        const i0 = Math.max(0, Math.floor((d.x - d.r - lvl.minX) / c)), i1 = Math.min(n - 1, Math.floor((d.x + d.r - lvl.minX) / c));
        const j0 = Math.max(0, Math.floor((d.z - d.r - lvl.minZ) / c)), j1 = Math.min(n - 1, Math.floor((d.z + d.r - lvl.minZ) / c));
        for (let j = j0; j <= j1; j++) {
          for (let i = i0; i <= i1; i++) {
            const h = this.sampler.top(lvl.minX + (i + 0.5) * c, lvl.minZ + (j + 0.5) * c);
            if (Math.abs(h - lvl.top[j * n + i]) > 0.5) { lvl.top[j * n + i] = h; changed = true; }
          }
          yield;
        }
      }
      if (changed) { yield* deriveLevel(lvl, this.sampler); yield* this.publish(lvl, slot); }
    }
    yield* this.sweepAll(this.sun.clone());
  }

  private *rebuild(): Generator<void> {
    yield* this.buildNear(false, false);
    if (!this.fixed) yield* this.buildFar();
    else { yield* this.publish(this.near, 1); this.commit(this.near, 1); }
  }

  private start(kind: string, job: Generator<void>) { this.jobKind = kind; this.job = job; }

  private schedule() {
    if (this.job) return;
    if (!this.hasNear) return this.start('initial', this.initial());
    if (this.fullRebuild) { this.fullRebuild = false; this.dirty.length = 0; return this.start('rebuild', this.rebuild()); }
    const half = this.near.extent / 2;
    const off = Math.max(Math.abs(this.eye.x - this.near.minX - half), Math.abs(this.eye.z - this.near.minZ - half));
    if (!this.fixed && off > this.near.extent * 0.18) return this.start('move', this.buildNear(true, false));
    const due = this.dirty.filter((d) => d.at <= this.clock);
    if (due.length) { this.dirty = this.dirty.filter((d) => d.at > this.clock); return this.start('resample', this.resample(due)); }
    if (this.refreshChanged) { this.refreshChanged = false; return this.start('resample', this.resample([{ x: this.eye.x, z: this.eye.z, r: 500 }])); }
    const moved = this.sun.distanceToSquared(this.sweptSun);
    // About 0.4 degrees, at most every 2 s; large jumps go at once.
    if (this.sun.y > 0 && ((moved > 5e-5 && this.sinceSweep > 2) || moved > 0.01)) this.start('sweep', this.sweepAll(this.sun.clone()));
  }

  private work(ms: number) {
    if (!this.job) return;
    const end = performance.now() + ms;
    do {
      for (let i = 0; i < 4; i++) {
        if (this.job.next().done) { this.job = null; this.jobKind = ''; return; }
      }
    } while (performance.now() < end);
  }

  /** Sparse background probes notice streamed-in or rebuilt geometry that sent no event. */
  private probe(dt: number) {
    if (!this.hasNear || this.job) return;
    this.refreshClock += dt;
    if (this.refreshClock < 0.1) return;
    this.refreshClock = 0;
    const lvl = this.near;
    let diff = 0;
    for (let i = 0; i < 12; i++) {
      this.refreshRow = (this.refreshRow + 7919) % 10007;
      const a = this.refreshRow * 2.39996, r = 40 + (this.refreshRow % 400);
      const k = lvl.index(this.eye.x + Math.cos(a) * r, this.eye.z + Math.sin(a) * r);
      if (k < 0) continue;
      const x = lvl.minX + ((k % lvl.size) + 0.5) * lvl.cell, z = lvl.minZ + (Math.floor(k / lvl.size) + 0.5) * lvl.cell;
      if (Math.abs(this.sampler.top(x, z) - lvl.top[k]) > 4) diff++;
    }
    if (diff >= 3) this.refreshChanged = true;
  }

  // ---------- per frame ----------

  private findLight(): any {
    const own = (this.ctx.render as any).sun;
    if (own?.isLight && own.visible !== false) return own;
    let best: any = null, score = -1;
    for (const l of this.lights) {
      let root = l, vis = true;
      while (root.parent) { vis &&= root.visible; root = root.parent; }
      if (root !== this.scene) { this.lights.delete(l); continue; }
      if (!vis) continue;
      const sc = (l.castShadow ? 1e6 : 0) + (l.isSunLight ? 1e5 : 0) + l.intensity;
      if (sc > score) { score = sc; best = l; }
    }
    return best;
  }

  private readSun(light: any): number {
    const r = this.ctx.render as any;
    const u = r.uniforms ?? {};
    const valid = (v: any) => v && Number.isFinite(v.x + v.y + v.z) && v.x * v.x + v.y * v.y + v.z * v.z > 1e-8;
    const src = valid(r.sunDirection) ? r.sunDirection : valid(u.sunDir?.value) ? u.sunDir.value : null;
    let ld: THREE.Vector3 | null = null;
    if (light) {
      light.updateWorldMatrix(true, false);
      ld = this.tmp.setFromMatrixPosition(light.matrixWorld);
      if (light.isDirectionalLight && light.target) {
        light.target.updateWorldMatrix(true, false);
        ld.sub(this.tmp2.setFromMatrixPosition(light.target.matrixWorld));
      }
      ld = ld.lengthSq() > 1e-10 ? ld.normalize() : null;
    }
    if (r.sun && ld) {
      // The engine's own light is authoritative: clamped near the horizon, the moon at night.
      this.sun.copy(ld);
    } else if (src) {
      this.sun.set(src.x, src.y, src.z).normalize();
      // The convention is unstated. Learn it from the scene light, else from the clock.
      if (ld && Math.abs(this.sun.dot(ld)) > 0.95) this.flip = this.sun.dot(ld) < 0;
      else if (this.flip === null && Number.isFinite(r.timeOfDay) && r.timeOfDay > 9 && r.timeOfDay < 15 && Math.abs(this.sun.y) > 0.2) this.flip = this.sun.y < 0;
      if (this.flip) this.sun.negate();
    } else if (ld) this.sun.copy(ld);

    const night = Math.min(1, Math.max(0, Number(u.night?.value) || 0));
    // At night the engine's light may be the moon while sunDirection stays below the horizon.
    if (ld && this.sun.y < 0.02 && ld.y > 0.02 && night > 0.5) this.sun.copy(ld);
    else if (ld && this.sun.dot(ld) > 0.9) this.sun.copy(ld);

    if (light) this.light.copy(light.color).multiplyScalar(Math.max(0, light.intensity));
    else {
      const c = u.sunColor?.value;
      if (c?.isColor) this.light.copy(c); else this.light.setRGB(1, 0.9, 0.8);
      const peak = Math.max(this.light.r, this.light.g, this.light.b);
      if (peak <= 1.001) this.light.multiplyScalar(3);
    }
    return night;
  }

  private readEye() {
    this.ctx.camera.updateWorldMatrix(true, false);
    this.eye.setFromMatrixPosition(this.ctx.camera.matrixWorld);
    const s = (this.ctx.player as any)?.position ?? this.ctx.world.startPoint;
    // The engine runs the first update before placing the camera.
    if (s && Number.isFinite(s.x) && this.eye.lengthSq() < 1) this.eye.set(s.x, s.y, s.z);
  }

  private begin() {
    if (this.started) return;
    this.readEye();
    this.started = true;
    const p: any = this.ctx.player;
    for (const o of [p?.object, p?.avatar?.object]) if (o?.isObject3D) this.patcher.skipRoots.add(o);
    this.collectEntities();
    this.patcher.scanAll();
  }

  private collectEntities() {
    try {
      const all = this.ctx.entities?.all?.();
      if (all) for (const e of all) if (e?.object?.isObject3D && !this.patcher.skipRoots.has(e.object)) {
        this.patcher.skipRoots.add(e.object);
        if (this.patcher.skipRoots.size > 4000) { this.patcher.skipRoots.clear(); break; }
      }
    } catch { /* optional */ }
  }

  private apply(dt: number, immediate = false) {
    const c = this.cfg;
    const live = (this.ctx.render as any).cityLight;
    if (live && typeof live === 'object') this.configure(live);
    const R: any = this.ctx.render, U: any = R.uniforms ?? {};
    const light = this.findLight();
    // With a SunLight the shader reads the cascade range itself, which is exact for the frame being drawn.
    const reach = light?.isSunLight ? undefined : U.shadowFar?.value ?? R.shadowDistance;
    let fog = c.fog, overcast = c.overcast;
    const wx = R.weather;
    if (wx && typeof wx === 'object') {
      fog = Math.max(fog, Number(wx.fog) || 0);
      overcast = Math.max(overcast, Number(wx.overcast) || 0, Number(wx.storm) || 0);
    }
    const night = this.readSun(light);
    this.schedule();
    if (immediate) {
      for (let i = 0; i < 6 && this.job; i++) { this.work(Infinity); this.schedule(); }
    } else {
      this.work(this.jobKind === 'initial' || this.jobKind === 'move' ? this.s.budgetMs * 1.5 : this.s.budgetMs);
      this.probe(dt);
    }
    if (!this.hasNear) return;
    if (this.sampler.samples > 2000 && this.sampler.failures > this.sampler.samples * 0.9) throw new Error('world.floorHeight returns no usable heights');

    const step = immediate ? 1 : dt / 1.5;
    this.fade = Math.min(1, Math.max(0, this.fade + (c.enabled ? step : -step * 3)));
    if (c.enabled) this.volume.update(this.eye.x, this.eye.z, this.sweptSun, this.version, immediate);
    if (this.volume.ready) this.volFade = Math.min(1, this.volFade + step);

    const up = smooth(0.0, 0.05, this.sun.y);
    const clear = 1 - 0.8 * Math.min(1, overcast);
    const u = this.uniforms;
    u.clSun.value.set(this.sun.x, this.sun.y, this.sun.z, up * Math.min(1, c.shadows));
    // When the world casts no shadow-map shadows (its low preset), height-map shadows cover every distance.
    const r = c.shadowReach >= 0 ? c.shadowReach : (this.ctx.world as any).gfx?.q?.shadows === false || (this.patcher.casters === 0 && this.patcher.count > 0) ? 0 : Number.isFinite(reach) ? reach : -1;
    u.clParams.value.set(r, Math.min(1, c.nearFill), Math.min(1, c.skyVisibility) * (1 - 0.6 * night), this.fade);
    u.clVol.value.set(this.volume.center.x, this.volume.center.y, 1 / this.volume.extent, this.volFade);
    u.clTint.value.w = 0.9 * (1 - night) * (1 - 0.5 * Math.min(1, overcast));
    const b = c.bounce * up * (1 - 0.8 * night);
    // Keep the bounce in proportion to the ambient fill, and temper a very orange sun.
    const lum = this.light.r * 0.2126 + this.light.g * 0.7152 + this.light.b * 0.0722;
    const fill = U.skyFill?.value;
    const amb = fill?.isColor ? fill.r * 0.2126 + fill.g * 0.7152 + fill.b * 0.0722 : 0;
    const k = b * (amb > 0.01 && lum > 0.01 ? Math.min(1.6, Math.max(0.6, (amb * 4.5) / lum)) * smooth(0, 1.5, lum) : 1);
    const t = this.bounceCol.copy(this.light).lerp(this.grey.setRGB(lum, lum, lum), 0.35).multiply(ALBEDO).multiplyScalar(k);
    u.clBounce.value.set(t.r, t.g, t.b, 0.08 + 0.25 * Math.max(0, this.sun.y));

    if (this.shafts) {
      const low = 1 - smooth(0.1, 0.8, this.sun.y);
      const given = Number(U.haze?.value);
      const heavy = smooth(0.15, 1, fog);
      if (this.shafts.hooked && Number.isFinite(given)) {
        // The engine's atmosphere adds no sunlight of its own, so use the full original terms.
        this.shafts.density = c.haze ?? Math.min(given, 0.003);
        const fd = Number(R.lighting?.fogDensity);
        this.shafts.fogDensity = (Number.isFinite(fd) ? fd : 0.00024) * 0.3;
        this.shafts.shoulder = 2.5;
      } else {
        this.shafts.density = c.haze ?? (0.0003 + 0.0009 * low) * (1 + 1.5 * heavy);
        const sf: any = this.scene.fog;
        this.shafts.fogDensity = sf?.isFogExp2 && sf.density > 0 ? Math.min(0.00008, sf.density * 0.3) : 0.00006;
      }
      const amt = c.shafts * up * clear * (1 - night) * (1 - 0.6 * heavy) * this.fade;
      // Full strength through the default late-afternoon sun (22 degrees), gone by late morning.
      this.shafts.contrast = 1 - smooth(0.4, 0.7, this.sun.y);
      this.shafts.sweptSun.copy(this.sweptSun);
      this.shafts.mapVersion = this.version;
      this.shafts.shade = 0.3 * Math.min(1, amt);
      // Temper a very orange sun so that beams read as light and not as a tint over the facades.
      this.shafts.color.copy(this.light).lerp(this.grey.setRGB(lum, lum, lum), 0.25 * this.shafts.contrast).multiplyScalar(0.6 * amt);
      this.shafts.sync();
    }
  }

  private entityClock = 0;
  update(dt: number) {
    if (this.dead) return;
    try {
      dt = Number.isFinite(dt) ? Math.min(0.25, Math.max(0, dt)) : 0.016;
      // Keep loading while the game is paused with dt = 0.
      const real = dt || 1 / 60;
      this.clock += real;
      this.sinceSweep += real;
      this.begin();
      this.readEye();
      if ((this.entityClock -= real) <= 0) { this.entityClock = 2; this.collectEntities(); }
      if ((this.rememberClock -= real) <= 0) { this.rememberClock = 10; if (!(this.ctx.world as any).data?.b?.box) this.learn(this.eye, 120); }
      this.patcher.update(real);
      this.apply(real);
    } catch (e) {
      this.fail(e);
    }
  }

  settle() {
    if (this.dead) return;
    try {
      this.begin();
      this.readEye();
      for (const d of this.dirty) d.at = 0;
      this.sinceSweep = 10;
      this.apply(1, true);
    } catch (e) { this.fail(e); }
  }

  private fail(e: unknown) {
    console.warn('[citylight] disabled after an error:', e);
    this.reason = String(e);
    this.dispose();
  }
  private reason = '';

  stats() {
    return {
      active: !this.dead, reason: this.reason, job: this.jobKind, materials: this.patcher.count, failedMaterials: this.patcher.failures, perVertex: this.patcher.perVertex,
      samples: this.sampler.samples, nearReady: this.hasNear, farReady: this.hasFar, volumeReady: this.volume.ready,
      shafts: this.shafts?.mode ?? 'off', mapSize: this.s.mapSize, nearCell: this.near.cell, farCell: this.far.cell,
      sun: this.sun.toArray(),
    };
  }

  dispose() {
    if (this.dead) return;
    this.dead = true;
    this.job = null;
    this.uniforms.clParams.value.w = 0;
    const safe = (f: () => void) => { try { f(); } catch { /* keep tearing down */ } };
    for (const off of this.offs) safe(off);
    safe(() => this.renderer.domElement?.removeEventListener?.('webglcontextrestored', this.onRestored));
    safe(() => this.patcher.dispose());
    safe(() => this.shafts?.dispose());
    safe(() => this.volume.dispose());
    safe(() => this.tex.dispose());
    safe(() => this.runner.dispose());
  }
}
