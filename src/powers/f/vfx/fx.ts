import * as THREE from 'three';
import { mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js';
import { loadInto, loadTex } from './assets';
import { Billows, type Puff } from './billows';
import { Distortion } from './distort';
import type { GameContext, RenderSystem, ScreenFx, Vec3 } from '@/contracts';
import { makeNoiseTexture, premul } from './glsl';
import { ParticlePool, type Emit, type PKind } from './particles';
import { RibbonBatch, genBolt, type BoltPath } from './ribbons';
import { SHADERS } from './shaders';
import { FulguriteKit } from './fulgurite';
import { Sims, type Sim } from './sims';

export type Col = THREE.ColorRepresentation;
const colCache = new Map<Col, THREE.Color>();
const hsl = { h: 0, s: 0, l: 0 };
/** Filmic grade applied to every authored color: pulls saturation out of neon hues. */
export function col(c: Col): THREE.Color {
  if (c instanceof THREE.Color) return c;
  let v = colCache.get(c);
  if (!v) {
    v = new THREE.Color(c); v.getHSL(hsl, THREE.SRGBColorSpace);
    if (hsl.s > 0.6) v.setHSL(hsl.h, 0.6 + (hsl.s - 0.6) * 0.5, hsl.l, THREE.SRGBColorSpace);
    colCache.set(c, v);
  }
  return v;
}
const WARM = new THREE.Color(1.0, 0.62, 0.3);
const tmpC = new THREE.Color(), SOOT = new THREE.Color(0.16, 0.15, 0.14);
export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export function randDir(out = V()) {
  const u = rnd(-1, 1), t = rnd(0, Math.PI * 2), s = Math.sqrt(1 - u * u);
  return out.set(s * Math.cos(t), u, s * Math.sin(t));
}
const UP = V(0, 1, 0);
const tv = V(), tp = V();

export interface Handle { pos: THREE.Vector3; obj: THREE.Object3D; stop(fade?: number): void; alive: boolean; t: number; u: Record<string, THREE.IUniform> }
type Tick = (dt: number, t: number) => boolean | void;

export interface BoltOpts {
  color?: Col; width?: number; life?: number; jag?: number; branches?: number; intensity?: number;
  /** seconds between reshapes; 0 = static shape */ restrike?: number; grow?: number; flat?: boolean;
  follow?: () => [Vec3, Vec3] | null;
}
interface Bolt { paths: BoltPath[]; a: Vec3; b: Vec3; o: Required<Omit<BoltOpts, 'follow' | 'color'>> & { follow?: BoltOpts['follow'] }; c: THREE.Color; t: number; next: number; dead: boolean; fl: number }

export interface ShapeOpts {
  color?: Col; color2?: Col; power?: number; life?: number; fadeIn?: number; fadeOut?: number; dark?: number; disp?: number;
  /** scale at end of life (multiplier) */ grow?: number; spin?: number; normal?: Vec3;
  update?: (h: Handle, dt: number, k: number) => void;
}
export const DECAL = { scorch: 0, zone: 1, ring: 2, electric: 3, glow: 4, vortex: 5, sigil: 6, molten: 7 } as const;
export const SHELL = { orb: 0, dome: 1, shock: 2, fireball: 3, dark: 4, aura: 5 } as const;
export const BEAM = { beam: 0, pillar: 1, tornado: 2, cone: 3 } as const;

export interface BurstOpts {
  kind?: PKind; count?: number; color: Col; speed?: number | [number, number]; life?: number | [number, number];
  size?: number | [number, number]; size1?: number; intensity?: number; alpha?: number; drag?: number; gravity?: number;
  spread?: number; dir?: Vec3; cone?: number; up?: number; flat?: boolean; delay?: number; inward?: boolean;
}
const pick = (v: number | [number, number] | undefined, d: number) => v === undefined ? d : typeof v === 'number' ? v * rnd(0.7, 1.3) : rnd(v[0], v[1]);

interface EngineRender extends RenderSystem { lighting?: { exposure: number; lightIntensity: number }; exposureBias?: number; depthTexture?: THREE.Texture }
interface Debris { p: Vec3; v: Vec3; r: THREE.Euler; w: Vec3; s: number; t: number; life: number; floor: number }

export class Fx {
  root = new THREE.Group();
  time = 0;
  scale: number;
  /** When true, screen/camera/weather effects are suppressed (preview). */
  quiet = false;
  uniforms: Record<string, THREE.IUniform>;
  private add: ParticlePool; private smoke: ParticlePool; private rib: RibbonBatch;
  private bolts: Bolt[] = [];
  private ticks: { fn: Tick; t: number }[] = [];
  private geos: Record<string, THREE.BufferGeometry>;
  private free: Record<string, THREE.Mesh[]> = {};
  private live = new Set<Handle>();
  private debrisMesh: THREE.InstancedMesh; private debris: Debris[] = [];
  private lights = 0; private glare = 0;
  private glowLights: { p: Vec3; c: THREE.Color; s: number; t: number; life: number; h?: { position: Vec3; release(): void } | null; dead?: boolean }[] = [];
  private billows: Billows; private sims: Sims; private fulg: FulguriteKit; private dist: Distortion; private rockMat: THREE.MeshStandardMaterial;
  lastCtxTime = -1;
  gain = 1;
  spawned = 0;

  constructor(public ctx: GameContext) {
    this.scale = { low: 0.35, medium: 0.65, high: 1, ultra: 1.4 }[ctx.quality] ?? 1;
    const sm = loadInto({ value: null }, 'smoke_a.png', [128, 128, 128, 0]);
    this.uniforms = {
      uNoise: { value: makeNoiseTexture() }, uTime: { value: 0 }, uLight: { value: new THREE.Color(0.5, 0.55, 0.62) },
      uSunDir: { value: V(0.4, 0.6, 0.3).normalize() }, uSunCol: { value: new THREE.Color(1.2, 1.05, 0.9) },
      uSmokeA: sm, uSmokeB: loadInto({ value: null }, 'smoke_b.png', [100, 80, 0, 255]), uHasSmoke: { value: 0 }, uSims: loadInto({ value: null }, 'blast.webp', [0, 0, 0, 0]), uScorch: loadInto({ value: null }, 'scorch.webp', [0, 0, 0, 0]), uScorchGlow: loadInto({ value: null }, 'scorch_glow.webp', [0, 0, 0, 0]), uHasScorch: { value: 0 }, uDay: { value: 0 }, uGain: { value: 1 }, uDepth: { value: null }, uDepthP: { value: new THREE.Vector4() },
      uPL: { value: [V(), V(), V()] }, uPLc: { value: [new THREE.Color(0, 0, 0), new THREE.Color(0, 0, 0), new THREE.Color(0, 0, 0)] },
    };
    const cap = Math.round(16000 * this.scale);
    this.add = new ParticlePool(cap, false, this.uniforms);
    this.smoke = new ParticlePool(Math.round(1800 * this.scale), true, this.uniforms);
    this.rib = new RibbonBatch(Math.round(90000 * Math.max(0.5, this.scale)), this.uniforms);
    this.billows = new Billows(this.uniforms); this.sims = new Sims(this.uniforms); this.fulg = new FulguriteKit(this.scale);
    this.dist = new Distortion(this.uniforms, ctx.quality === 'low' ? 6 : 24); this.dist.camera = ctx.camera;
    const seg = this.scale < 0.5 ? 0.6 : 1;
    const cyl = (rt: number, rb: number, hs = 1) => new THREE.CylinderGeometry(rt, rb, 1, Math.round(40 * seg), hs, true).translate(0, 0.5, 0);
    this.geos = {
      decal: new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2),
      shell: new THREE.IcosahedronGeometry(1, this.scale < 0.5 ? 3 : 5),
      dome: new THREE.SphereGeometry(1, 48, 16, 0, Math.PI * 2, 0, Math.PI / 2),
      beam: cyl(1, 1, 4), cone: cyl(1, 0.08, 8), tornado: cyl(1, 0.2, 16),
    };
    this.rockMat = new THREE.MeshStandardMaterial({ color: 0x8a8580, map: loadTex('rubble_diff.jpg', true), normalMap: loadTex('rubble_nor.jpg'), roughnessMap: loadTex('rubble_rough.jpg'), roughness: 1 });
    this.debrisMesh = new THREE.InstancedMesh(roughGeometry(new THREE.IcosahedronGeometry(1, 3), 0.45), this.rockMat, Math.round(240 * this.scale));
    this.debrisMesh.count = 0; this.debrisMesh.frustumCulled = false; this.debrisMesh.castShadow = this.scale >= 1;
    this.root.name = 'powers-f-fx';
    this.root.add(this.dist.mesh, this.billows.mesh, this.sims.mesh, this.add.mesh, this.smoke.mesh, this.rib.mesh, this.debrisMesh);
    // Self-drive when no runtime ticks us (e.g. the preview screen).
    const driver = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    driver.frustumCulled = false; driver.renderOrder = -1000;
    let lastReal = performance.now();
    driver.onBeforeRender = () => {
      const now = performance.now();
      const real = Math.min(0.05, (now - lastReal) / 1000); lastReal = now;
      if (this.ctx.time !== this.lastCtxTime) this.sync();
      else if (this.autoClock && now - this.lastSync > 250) this.update(real);
    };
    this.root.add(driver);
    ctx.scene.add(this.root);
  }
  autoClock = false;
  private lastSync = 0;
  sync(dt?: number) {
    if (this.ctx.time === this.lastCtxTime) return;
    const d = dt ?? (this.lastCtxTime < 0 ? 0.016 : this.ctx.time - this.lastCtxTime);
    this.lastCtxTime = this.ctx.time; this.lastSync = performance.now();
    this.update(Math.min(Math.max(d, 0), 0.1));
  }

  update(dt: number) {
    this.time += dt;
    this.uniforms.uTime.value = this.time;
    const U = this.uniforms, R = this.ctx.render as EngineRender | undefined, ru = R?.uniforms as (GameContext['render']['uniforms'] & { skyFill?: { value: THREE.Color } }) | undefined;
    const night = ru?.night?.value ?? 0;
    U.uHasScorch.value = ((U.uScorch.value as THREE.Texture).image as { width: number })?.width > 1 ? 1 : 0;
    U.uHasSmoke.value = ((U.uSmokeA.value as THREE.Texture).image as { width: number })?.width > 1 ? 1 : 0;
    if (ru?.sunDir?.value && ru.sunDir.value.lengthSq() > 0.1) (U.uSunDir.value as Vec3).copy(ru.sunDir.value).normalize();
    const amb = U.uLight.value as THREE.Color, sc = U.uSunCol.value as THREE.Color;
    if (ru?.skyFill && R?.lighting) {
      // Engine lighting is in scene-referred units and exposure swings from ~0.6 at noon to ~1.5 at night.
      const L = R.lighting, ex = (L.exposure || 1) * (R.exposureBias ?? 1);
      amb.copy(ru.skyFill.value).multiplyScalar(0.5);
      sc.copy(ru.sunColor.value).multiplyScalar(0.22);
      U.uGain.value = THREE.MathUtils.clamp(Math.pow(1 / ex, 1.1) * 1.15, 0.7, 2.1) * this.gain;
      U.uDay.value = THREE.MathUtils.smoothstep(L.lightIntensity, 1.5, 6.5) * (1 - Math.min(1, Math.max(R.weather?.storm ?? 0, (R.weather?.overcast ?? 0) * 0.7)));
      const depth = R.depthTexture, img = depth?.image as { width: number; height: number } | undefined;
      if (depth && img) { U.uDepth.value = depth; (U.uDepthP.value as THREE.Vector4).set(1 / img.width, 1 / img.height, this.ctx.camera.near, this.ctx.camera.far); }
    } else {
      amb.setRGB(0.42, 0.47, 0.55).multiplyScalar(1 - night * 0.8);
      if (ru?.sunColor?.value) sc.copy(ru.sunColor.value).multiplyScalar(1.3 * (1 - night * 0.85));
      const tod = R?.timeOfDay ?? 18;
      U.uDay.value = Math.max(0.25, THREE.MathUtils.clamp(1 - (Math.abs(tod - 13) - 3) / 2.5, 0, 1)) * (1 - Math.min(1, night * 1.6));
      U.uGain.value = this.gain;
    }
    this.stepGlows(dt); this.glare = Math.max(0, this.glare - dt * (2 + this.glare * 4));
    const list = this.ticks;
    for (let i = 0; i < list.length; i++) {
      const k = list[i]; k.t += dt;
      if (k.fn(dt, k.t) === false) { list[i] = list[list.length - 1]; list.pop(); i--; }
    }
    this.drawBolts(dt);
    this.stepDebris(dt);
    this.billows.update(this.ctx.camera); this.sims.update(this.ctx.camera); this.dist.update(dt);
    this.add.flush(); this.smoke.flush();
  }
  run(fn: Tick) { const k = { fn, t: 0 }; this.ticks.push(k); return () => { k.fn = () => false; }; }
  after(s: number, fn: () => void) { return this.run((_, t) => { if (t >= s) { fn(); return false; } }); }
  n(count: number) { const c = count * this.scale; return Math.floor(c) + (Math.random() < c % 1 ? 1 : 0); }

  // ---------- particles
  floorAt(p: Vec3) { const w = this.ctx.world; if (!w?.groundHeight) return -1e4; const g = w.groundHeight(p.x, p.z); return Math.max(g, w.seaLevel ?? -1e4); }
  emit(e: Emit) {
    this.spawned++;
    if (e.kind === 'smoke') { this.smoke.emit(this.time, { ...e, glow: e.glow ? tmpC.copy(e.glow).multiplyScalar(0.45) : undefined, size: (e.size ?? 1) * 1.25, size1: (e.size1 ?? e.size ?? 1) * 1.25, floor: e.floor ?? this.floorAt(e.p), alpha: Math.min(1, (e.alpha ?? 0.6) * 1.3) }); return; }
    if (e.kind === 'fire') {
      const s = e.size ?? 1;
      this.smoke.emit(this.time, { ...e, life: (e.life ?? 0.8) * 1.8, size: s * 1.3, size1: (e.size1 ?? s) * 1.5, color: SOOT, intensity: 1, alpha: 0.75, glow: tmpC.copy(e.color).multiplyScalar((e.intensity ?? 2) * 1.1), floor: e.floor ?? this.floorAt(e.p) });
      return;
    }
    if (e.kind === 'ring') { this.distort(e.p, e.size1 ?? e.size ?? 2, 0.5, Math.max(0.3, e.life ?? 0.4)); return; }
    this.add.emit(this.time, e);
  }
  emitSmoke(e: Emit) { this.emit({ ...e, kind: e.kind ?? 'smoke' }); }
  burst(p: Vec3, o: BurstOpts) {
    const c = col(o.color), count = Math.max(1, this.n(o.count ?? 12));
    for (let i = 0; i < count; i++) {
      randDir(tv);
      if (o.dir) tv.multiplyScalar(o.cone ?? 0.5).add(o.dir).normalize();
      if (o.flat) { tv.y *= 0.08; tv.normalize(); }
      if (o.up) tv.y += o.up;
      const sp = pick(o.speed, 6), s = pick(o.size, 0.3), life = pick(o.life, 0.6);
      tp.copy(p);
      if (o.inward) { tp.addScaledVector(tv, o.spread ?? 3); tv.multiplyScalar(-(o.spread ?? 3) / life); }
      else { if (o.spread) tp.addScaledVector(tv, o.spread * Math.random()); tv.multiplyScalar(sp); }
      this.emit({ kind: o.kind, p: tp, v: tv, life, size: s, size1: s * (o.size1 ?? 0.2), color: c, intensity: o.intensity ?? 3, alpha: o.alpha, drag: o.drag ?? (o.inward ? 0 : 2), gravity: o.gravity, delay: o.delay ? rnd(0, o.delay) : 0 });
    }
  }
  /** Incandescent metal sparks; a third keep the source tint. */
  sparks(p: Vec3, color: Col, count = 20, speed = 14, dir?: Vec3) {
    const o: BurstOpts = { kind: 'spark', count: count * 0.8, color: WARM, speed: [speed * 0.25, speed * 1.4], life: [0.3, 1.1], size: [0.018, 0.04], size1: 0.6, intensity: 9, drag: 1.2, gravity: 13, dir, cone: 0.8 };
    this.burst(p, o);
    this.burst(p, { ...o, count: count * 0.5, color, life: [0.1, 0.35], speed: [speed * 0.6, speed * 1.8], gravity: 4 });
  }
  flash(p: Vec3, color: Col, size = 3, life = 0.25, intensity = 3) {
    const c = col(color);
    // shared exposure budget so stacked flashes don't white out the frame
    const k = 1 / (1 + this.glare); this.glare += 0.35 + size * 0.05;
    const s = Math.min(size, 6 + size * 0.4);
    this.emit({ kind: 'glow', p, life, size: s * 1.2, size1: s * 1.4, color: c, intensity: intensity * 0.7 * k });
    if (size > 2.5 && k > 0.6) this.emit({ kind: 'flare', p, life: life * 0.7, size: s * 1.4, size1: s * 1.6, color: c, intensity: intensity * 0.35 });
  }
  dust(p: Vec3, radius: number, count = 16, color: Col = 0x8a8076, alpha = 0.5) {
    this.burst(tp.copy(p).setY(p.y + radius * 0.06).clone(), { kind: 'smoke', count: count * 0.7, color, flat: true, up: 0.12, speed: [radius * 0.8, radius * 2], life: [1.8, 3.6], size: [Math.min(4, radius * 0.12), Math.min(7, radius * 0.22)], size1: 2.6, intensity: 1, alpha: alpha * 0.8, drag: 1.8, spread: radius * 0.2 });
  }
  smokePuff(p: Vec3, size: number, count = 6, color: Col = 0x4a4744, life = 2.5, alpha = 0.55) {
    this.burst(p, { kind: 'smoke', count, color, speed: [0.5, 2 * size * 0.6], up: 1.2, life: [life * 0.6, life * 1.3], size: [size * 0.5, size], size1: 2.4, intensity: 1, alpha, drag: 1.2, spread: size * 0.5 });
  }

  // ---------- lightning
  bolt(a: Vec3, b: Vec3, o: BoltOpts = {}) {
    this.spawned++;
    const len = a.distanceTo(b);
    const opt = { width: o.width ?? Math.max(0.12, Math.min(1.2, len * 0.025)), life: o.life ?? 0.3, jag: o.jag ?? 0.14, branches: Math.round((o.branches ?? 3) * Math.max(0.5, this.scale)), intensity: o.intensity ?? 4, restrike: o.restrike ?? 0.07, grow: o.grow ?? 0, flat: o.flat ?? false, follow: o.follow };
    const bolt: Bolt = { a: a.clone(), b: b.clone(), o: opt, c: col(o.color ?? 0x5aa8ff), t: 0, next: opt.restrike, dead: false, fl: 1.3, paths: genBolt(a, b, opt.jag, opt.branches, 0, 0, [], opt.flat) };
    if (this.bolts.length > 160 * this.scale + 40) this.bolts.shift();
    this.bolts.push(bolt);
    return { stop: () => { bolt.dead = true; }, set: (na: Vec3, nb: Vec3) => { bolt.a.copy(na); bolt.b.copy(nb); } };
  }
  private drawBolts(dt: number) {
    this.rib.begin();
    this.bolts = this.bolts.filter((b) => !b.dead && (b.t += dt) < b.o.life);
    const crowd = 1 / (1 + this.bolts.length / 25);
    for (const b of this.bolts) {
      const o = b.o;
      if (o.follow) { const r = o.follow(); if (!r) { b.dead = true; continue; } b.a.copy(r[0]); b.b.copy(r[1]); }
      if (o.restrike > 0 && b.t >= b.next) {
        b.next = b.t + o.restrike * rnd(0.6, 1.5);
        // a real strike re-uses its channel; only attached or long-lived arcs wander
        if (o.follow || o.life > 1.2 || Math.random() < 0.25) b.paths = genBolt(b.a, b.b, o.jag, o.branches, 0, 0, [], o.flat);
        b.fl = rnd(0.5, 1.3);
      }
      const k = b.t / o.life;
      const env = (o.life === Infinity ? 1 : k < 0.3 ? 1 : Math.pow(1 - (k - 0.3) / 0.7, 1.5)) * b.fl * rnd(0.85, 1.1);
      const g = o.grow > 0 ? Math.min(1, b.t / o.grow) : 1;
      for (const p of b.paths) {
        if (p.start > g) continue;
        const cnt = g >= 1 ? p.n : Math.max(2, Math.floor(p.n * Math.min(1, (g - p.start) / Math.max(0.05, (1 - p.start) * (p.depth ? 0.5 : 1)))));
        if (b.a.distanceToSquared(b.b) < 1e-4) continue;
        const w = Math.min(o.width, 0.4 + o.width * 0.5) * p.w, taper = p.depth > 0;
        this.rib.strip(p.pts, cnt, (i) => taper ? w * (1 - (i / p.n) * 0.85) : w, (i) => taper ? (1 - i / p.n) * (p.depth > 1 ? 0.35 : 0.6) : 1, b.c, o.intensity * env * crowd, 6 * env * Math.sqrt(crowd));
      }
    }
    for (const t of this.trails) t();
    this.rib.end();
  }
  private trails = new Set<() => void>();
  /** Immediate-mode ribbon, drawn every frame until stopped. */
  ribbon(get: () => { pts: ArrayLike<number>; n: number; width: number; alpha: number } | null, color: Col, intensity = 3, style = 1, core = 2) {
    const c = col(color);
    const f = () => { const r = get(); if (!r) { this.trails.delete(f); return; } this.rib.strip(r.pts, r.n, (i) => r.width * (1 - i / r.n), (i) => r.alpha * (1 - i / r.n), c, intensity, core, style); };
    this.trails.add(f);
    return () => { this.trails.delete(f); };
  }
  /** Trail following a getter. Return null from getter to end. */
  trail(get: () => Vec3 | null, color: Col, width = 0.4, length = 20, intensity = 3, style = 1) {
    const pts = new Float32Array(length * 3); let n = 0; let alpha = 1; let done = false;
    const stop = this.ribbon(() => {
      const p = done ? null : get();
      if (p) { pts.copyWithin(3, 0, (length - 1) * 3); pts[0] = p.x; pts[1] = p.y; pts[2] = p.z; n = Math.min(length, n + 1); }
      else { done = true; alpha -= 0.08; if (alpha <= 0) return null; }
      return { pts, n, width, alpha };
    }, color, intensity, style);
    return { stop: () => { done = true; }, kill: stop };
  }
  /** Crackling arcs around a point for `life` seconds. */
  crackle(get: Vec3 | (() => Vec3 | null), radius: number, life: number, color: Col = 0x5aa8ff, rate = 20, width = 0.08) {
    let acc = 1;
    return this.run((dt, t) => {
      const p = typeof get === 'function' ? get() : get;
      if (!p || t > life) return false;
      acc += dt * rate * Math.max(0.5, this.scale);
      while (acc >= 1) {
        acc--;
        const a = randDir().multiplyScalar(radius * rnd(0.3, 1)).add(p), b = randDir().multiplyScalar(radius * rnd(0.6, 1.4)).add(p);
        this.bolt(a, b, { color, width, life: rnd(0.06, 0.16), jag: 0.3, branches: 1, restrike: 0.05 });
      }
    });
  }

  // ---------- shader shapes
  private shape(kind: keyof typeof SHADERS, geo: string, mode: number, p: Vec3, o: ShapeOpts, side: THREE.Side = THREE.FrontSide, order = 15): Handle {
    this.spawned++;
    const key = kind + geo + side;
    let mesh = this.free[key]?.pop();
    if (!mesh) {
      const s = SHADERS[kind];
      const mat = premul(new THREE.ShaderMaterial({
        vertexShader: s.vert, fragmentShader: s.frag, side,
        uniforms: { ...this.uniforms, uColor: { value: new THREE.Color() }, uColor2: { value: new THREE.Color() }, uAlpha: { value: 0 }, uT: { value: 0 }, uSeed: { value: 0 }, uPower: { value: 1 }, uMode: { value: 0 }, uDark: { value: 0 }, uDisp: { value: 0 } },
      }));
      if (kind === 'decal') { mat.polygonOffset = true; mat.polygonOffsetFactor = -4; mat.polygonOffsetUnits = -4; }
      mesh = new THREE.Mesh(this.geos[geo], mat);
      mesh.frustumCulled = false;
    }
    const m = mesh, u = (m.material as THREE.ShaderMaterial).uniforms;
    u.uColor.value.copy(col(o.color ?? 0x5aa8ff)); u.uColor2.value.copy(col(o.color2 ?? o.color ?? 0xffffff));
    u.uPower.value = (o.power ?? 2) * 0.7; u.uMode.value = mode; u.uDark.value = o.dark ?? 0.6; u.uDisp.value = o.disp ?? 0;
    u.uSeed.value = Math.random() * 10; u.uT.value = 0; u.uAlpha.value = 0;
    m.position.copy(p); m.rotation.set(0, 0, 0); m.scale.set(1, 1, 1); m.renderOrder = order; m.visible = true;
    this.root.add(m);
    const life = o.life ?? 1, fi = o.fadeIn ?? 0.05; let fo = o.fadeOut ?? Math.min(0.5, life * 0.4);
    let endAt = life; const base = V(); let init = false;
    const h: Handle = { pos: m.position, obj: m, t: 0, u, alive: true, stop: (f = 0.3) => { if (endAt > h.t + f) { endAt = h.t + f; fo = f; } } };
    this.live.add(h);
    this.run((dt, t) => {
      h.t = t;
      if (!init) { base.copy(m.scale); init = true; }
      if (t >= endAt || !h.alive) { h.alive = false; this.live.delete(h); this.root.remove(m); (this.free[key] ??= []).push(m); return false; }
      const k = life === Infinity ? 0 : t / life;
      u.uT.value = k;
      u.uAlpha.value = Math.min(1, fi > 0 ? t / fi : 1, fo > 0 ? (endAt - t) / fo : 1);
      if (o.grow !== undefined) m.scale.copy(base).multiplyScalar(1 + (o.grow - 1) * (1 - Math.pow(1 - k, 3)));
      if (o.spin) m.rotation.y += o.spin * dt;
      o.update?.(h, dt, k);
    });
    return h;
  }
  decal(kind: keyof typeof DECAL, p: Vec3, radius: number, o: ShapeOpts = {}) {
    const h = this.shape('decal', 'decal', DECAL[kind], tp.copy(p).addScaledVector(o.normal ?? UP, 0.05 + Math.random() * 0.03), { life: kind === 'ring' ? 0.7 : 3, fadeOut: kind === 'ring' ? 0 : undefined, ...o }, THREE.DoubleSide, 5);
    h.obj.scale.setScalar(radius);
    if (o.normal) { h.obj.quaternion.setFromUnitVectors(UP, o.normal); if (kind === 'ring') { h.obj.visible = false; this.distort(p, radius, 0.5, 0.4); } }
    else h.obj.rotation.y = rnd(0, 6.28);
    return h;
  }
  /** A handle with no mesh, for effects composed from sprites. */
  private proxy(p: Vec3, o: ShapeOpts, each: (h: Handle, dt: number, k: number) => void, done?: () => void): Handle {
    this.spawned++;
    const obj = new THREE.Object3D(); obj.position.copy(p);
    const u: Record<string, THREE.IUniform> = { uColor: { value: col(o.color ?? 0x88bbff).clone() }, uColor2: { value: col(o.color2 ?? 0x55585e).clone() }, uAlpha: { value: 0 }, uT: { value: 0 }, uPower: { value: o.power ?? 0 }, uDark: { value: o.dark ?? 0.85 }, uSeed: { value: Math.random() }, uMode: { value: 0 }, uDisp: { value: 0 } };
    const life = o.life ?? 1, fi = o.fadeIn ?? 0.05; let fo = o.fadeOut ?? 0.5, endAt = life;
    const h: Handle = { pos: obj.position, obj, t: 0, u, alive: true, stop: (f = 0.3) => { if (endAt > h.t + f) { endAt = h.t + f; fo = f; } } };
    this.live.add(h);
    this.run((dt, t) => {
      h.t = t;
      if (t >= endAt || !h.alive) { h.alive = false; this.live.delete(h); done?.(); return false; }
      u.uAlpha.value = Math.max(0, Math.min(1, fi > 0 ? t / fi : 1, fo > 0 ? (endAt - t) / fo : 1));
      const k = life === Infinity ? 0 : t / life; o.update?.(h, dt, k); each(h, dt, k);
    });
    return h;
  }
  shell(kind: keyof typeof SHELL, p: Vec3, radius: number, o: ShapeOpts & { half?: boolean } = {}) {
    if (kind === 'fireball') {
      const R = radius * (o.grow ?? 2.2), life = (o.life ?? 1.2) * 2.2, c = col(o.color ?? 0xff8030), g = this.floorAt(p);
      const glow = new THREE.Color().copy(c).lerp(col(o.color2 ?? 0xffffff), 0.15).multiplyScalar((o.power ?? 2) * 1.5);
      const n = Math.max(5, this.n(10 + R));
      // non-fire blasts keep some natural combustion so they don't read as one flat tint
      const natural = new THREE.Color(1.0, 0.42, 0.12).multiplyScalar((o.power ?? 2) * 1.3), mixed = c.g > c.r || c.b > c.r;
      for (let i = 0; i < Math.min(n, 40); i++) {
        const d = randDir(); if (o.half || p.y - g < R) d.y = Math.abs(d.y) * 0.9;
        const at = p.clone().addScaledVector(d, R * rnd(0.05, 0.4));
        this.smoke.emit(this.time, { kind: 'fire', p: at, v: d.multiplyScalar(R * rnd(0.6, 1.8)).add(tv.set(0, R * 0.3, 0)), drag: 2.5, gravity: -R * 0.08, life: life * rnd(0.7, 1.3), size: R * rnd(0.35, 0.55), size1: R * rnd(0.7, 1.0), color: SOOT, alpha: 0.8, glow: mixed && i % (c.b > c.g ? 1 : 3) === 0 ? natural : glow, floor: g, delay: rnd(0, 0.08) });
      }
      const h = this.proxy(p, { life: o.life ?? 1.2 }, () => {}); h.obj.scale.setScalar(radius); return h;
    }
    if (kind === 'shock') this.distort(p, radius * (o.grow ?? 4), Math.min(1.5, 0.5 + (o.power ?? 2) * 0.3), (o.life ?? 0.5) * 1.2);
    const def: ShapeOpts = kind === 'shock' ? { life: 0.5, grow: 4, fadeOut: 0, fadeIn: 0 } : kind === 'orb' ? { disp: 0.12 } : {};
    const h = this.shape('shell', o.half ? 'dome' : 'shell', SHELL[kind], p, { ...def, ...o }, kind === 'dome' || kind === 'shock' ? THREE.DoubleSide : THREE.FrontSide);
    h.obj.scale.setScalar(radius);
    return h;
  }
  beam(a: Vec3, b: Vec3, radius: number, o: ShapeOpts & { kind?: keyof typeof BEAM } = {}) {
    const kind = o.kind ?? 'beam';
    const h = this.shape('beam', kind === 'cone' ? 'cone' : kind === 'tornado' ? 'tornado' : 'beam', BEAM[kind], a, { life: 0.5, ...o }, THREE.FrontSide);
    setBeam(h, a, b, radius);
    return h;
  }
  /** Erupting plume of fire, sparks and smoke. */
  pillar(p: Vec3, radius: number, height: number, o: ShapeOpts = {}) {
    const c = col(o.color ?? 0xff8030), life = Math.min(o.life ?? 1, 3), r = Math.max(0.4, radius);
    let acc = 1;
    const h = this.proxy(p, { life, fadeOut: 0.1, ...o }, (h, dt, k) => {
      for (acc += dt * 40 * (1 - k * 0.6); acc >= 1; acc--) {
        const q = V(h.pos.x + rnd(-0.5, 0.5) * r, h.pos.y + 0.3, h.pos.z + rnd(-0.5, 0.5) * r), v = V(rnd(-1, 1) * r, height * rnd(1.6, 2.6), rnd(-1, 1) * r);
        if (Math.random() < 0.6 * Math.max(0.5, this.scale)) this.emit({ kind: 'fire', p: q, v, drag: 2.2, life: rnd(0.35, 0.6), size: r * 0.8, size1: r * 2.2, color: c, intensity: (o.power ?? 2) * 0.8 });
        this.emit({ kind: 'streak', p: q, v: v.multiplyScalar(1.2), drag: 0.8, gravity: 12, life: rnd(0.5, 1), size: 0.04, color: WARM, intensity: 8 });
      }
    });
    h.obj.scale.set(radius, height, radius);
    return h;
  }
  /** Volumetric cloud mass. u.uT flashes it from inside, u.uPower is a steady inner glow. */
  cloud(p: Vec3, radius: number, o: ShapeOpts & { torus?: boolean } = {}) {
    const n = o.torus ? Math.round(10 + 8 * this.scale) : 3;
    const puffs: (Puff & { off: Vec3; k: number })[] = [];
    const upd = o.grow !== undefined ? (h: Handle, dt: number, k: number) => { h.obj.scale.setScalar(radius * (1 + (o.grow! - 1) * (1 - Math.pow(1 - k, 3)))); o.update?.(h, dt, k); } : o.update;
    const h = this.proxy(p, { color: 0x88bbff, color2: 0x55585e, power: 0, dark: 0.85, life: 4, fadeIn: 0.6, fadeOut: 1, ...o, update: upd }, (h, dt) => {
      if (o.spin) h.obj.rotation.y += o.spin * dt;
      const s = h.obj.scale, rot = h.obj.rotation.y, cs = Math.cos(rot), sn = Math.sin(rot);
      for (const q of puffs) {
        const x = q.off.x * cs - q.off.z * sn, z = q.off.x * sn + q.off.z * cs;
        q.obj.position.set(h.pos.x + x * s.x, h.pos.y + q.off.y * s.y, h.pos.z + z * s.z);
        q.obj.scale.set(s.x * q.k, s.y * q.k * (o.torus ? 1 : 1), s.z * q.k);
      }
    }, () => { this.billows.puffs = this.billows.puffs.filter((q) => q.u !== h.u); });
    h.obj.scale.setScalar(radius);
    for (let i = 0; i < n && this.billows.room > 0; i++) {
      const a = (i / n) * Math.PI * 2 + rnd(-0.2, 0.2);
      const q = { obj: new THREE.Object3D(), u: h.u, seed: Math.random(), flat: 1, off: o.torus ? V(Math.cos(a), rnd(-0.15, 0.15), Math.sin(a)) : i ? randDir().multiplyScalar(0.55) : V(), k: o.torus ? rnd(0.5, 0.7) : i ? 0.7 : 1 };
      q.obj.position.copy(p); q.obj.scale.setScalar(0.01);
      puffs.push(q); this.billows.puffs.push(q);
    }
    return h;
  }
  /** A group of simulated fire/smoke sprites driven by one callback. */
  simGroup(p: Vec3, life: number, parts: (Partial<Sim> & { pos: THREE.Vector3 })[], drive: (s: Sim, i: number, t: number) => void, fadeOut = 2) {
    const list = parts.map((q) => this.sims.add(q));
    return this.proxy(p, { life, fadeIn: 0, fadeOut }, (h) => { list.forEach((q, i) => { drive(q, i, h.t); q.alpha *= h.u.uAlpha.value; }); }, () => list.forEach((q) => this.sims.remove(q)));
  }
  /** Branching fulgurite that thrusts out of the ground, glowing as it cools. */
  crystal(p: Vec3, width: number, height: number, o: ShapeOpts & { tilt?: Vec3 } = {}) {
    const { m: mat, u } = this.fulg.material(col(o.color ?? 0x5aa8ff));
    const m = new THREE.Mesh(this.fulg.geos[(Math.random() * this.fulg.geos.length) | 0], mat); m.castShadow = this.scale >= 0.6; m.receiveShadow = true; this.root.add(m);
    const w = height * THREE.MathUtils.clamp(width / height / 0.36, 0.7, 1.4);
    const h = this.proxy(p, { life: 4, fadeIn: 0, fadeOut: 0.6, ...o }, (h) => {
      const e = Math.min(1, h.t / 0.3), up = 1 - Math.pow(1 - e, 4), k = Math.max(0.01, h.u.uAlpha.value);
      m.position.copy(h.pos); m.position.y -= (1 - up) * height * 0.6; m.quaternion.copy(h.obj.quaternion);
      m.scale.set(w * (0.5 + 0.5 * up) * k, height * (0.4 + 0.6 * up) * k, w * (0.5 + 0.5 * up) * k);
      u.uHeat.value = (0.18 + 1.1 * Math.exp(-h.t * 1.3)) * (0.85 + 0.15 * Math.sin(h.t * 23));
    }, () => { this.root.remove(m); mat.dispose(); });
    m.scale.setScalar(0.01); m.position.copy(p);
    if (o.tilt) h.obj.quaternion.setFromUnitVectors(UP, o.tilt.clone().normalize());
    h.obj.rotateY(rnd(0, 6));
    return h;
  }

  // ---------- debris
  rubble(p: Vec3, count: number, speed = 10, size = 0.25, floor = p.y) {
    size = Math.min(size, 0.35) * 0.7;
    const cap = this.debrisMesh.instanceMatrix.count;
    for (let i = 0, n = this.n(count); i < n; i++) {
      if (this.debris.length >= cap) this.debris.shift();
      const v = randDir(); v.y = Math.abs(v.y) * 1.4 + 0.4; v.normalize().multiplyScalar(speed * rnd(0.4, 1.2));
      this.debris.push({ p: p.clone().add(V(rnd(-1, 1), 0.3, rnd(-1, 1))), v, r: new THREE.Euler(rnd(0, 6), rnd(0, 6), 0), w: randDir().multiplyScalar(10), s: size * rnd(0.4, 1.5), t: 0, life: rnd(1.5, 3), floor });
    }
  }
  private m4 = new THREE.Matrix4(); private q = new THREE.Quaternion();
  private stepDebris(dt: number) {
    if (!this.debris.length && !this.debrisMesh.count) return;
    this.debris = this.debris.filter((d) => (d.t += dt) < d.life);
    this.debris.forEach((d, i) => {
      d.v.y -= 22 * dt; d.p.addScaledVector(d.v, dt);
      if (d.p.y < d.floor + d.s * 0.5) { d.p.y = d.floor + d.s * 0.5; d.v.y *= -0.35; d.v.x *= 0.6; d.v.z *= 0.6; d.w.multiplyScalar(0.6); }
      d.r.x += d.w.x * dt; d.r.y += d.w.y * dt; d.r.z += d.w.z * dt;
      const s = d.s * Math.min(1, (d.life - d.t) * 3);
      this.debrisMesh.setMatrixAt(i, this.m4.compose(d.p, this.q.setFromEuler(d.r), tv.set(s, s * 0.7, s * 1.2)));
    });
    this.debrisMesh.count = this.debris.length; this.debrisMesh.instanceMatrix.needsUpdate = true;
  }

  /** Screen-space refraction shockwave. */
  distort(p: Vec3, radius: number, strength = 1, life = 0.6) { this.dist.add(p, radius, strength, life); }
  /** Shimmering heat haze. */
  haze(p: Vec3, radius: number, strength = 0.5, life = 2, follow?: Vec3) { if (this.scale >= 0.6) this.dist.add(p, radius, strength, life, true, follow); }

  // ---------- engine feedback. `strength` 1 is a modest flash; the engine's useful range is 1-4.
  light(p: Vec3, color: Col, strength = 1, range = 15, life = 0.3) {
    const g = { p: p.clone(), c: col(color), s: strength, t: 0, life, h: null as { position: Vec3; intensity: number; release(): void } | null, dead: false };
    if (this.glowLights.length >= 40) { const i = this.glowLights.findIndex((x) => x.life !== Infinity); if (i >= 0) this.glowLights.splice(i, 1); }
    this.glowLights.push(g);
    if (!this.ctx.render?.light || (this.lights > 16 && life !== Infinity)) return life === Infinity ? { position: g.p, intensity: 0, release: () => { g.dead = true; } } : null;
    // Engine lights are normalized by range, so cap both and keep them off the floor.
    const at = p.clone(); if (life !== Infinity) at.y = Math.max(at.y, this.floorAt(p) + 1.5);
    const l = this.ctx.render.light(at, col(color), Math.min(3.5, 0.3 + strength * 0.6), Math.min(range, 45), life);
    g.h = l;
    if (l && life !== Infinity) { this.lights++; this.after(life, () => { this.lights--; }); }
    if (l && life === Infinity) return { position: l.position, get intensity() { return l.intensity; }, set intensity(v: number) { l.intensity = v; }, release: () => { g.dead = true; l.release(); } };
    return l;
  }
  private stepGlows(dt: number) {
    this.glowLights = this.glowLights.filter((g) => !g.dead && (g.t += dt) < g.life);
    const w = (g: (typeof this.glowLights)[0]) => g.s * (g.life === Infinity ? 0.6 : 1 - g.t / g.life);
    const top = this.glowLights.length > 3 ? [...this.glowLights].sort((a, b) => w(b) - w(a)) : this.glowLights;
    for (let i = 0; i < 3; i++) {
      const g = top[i], c = this.uniforms.uPLc.value[i] as THREE.Color;
      if (!g) { c.setRGB(0, 0, 0); continue; }
      (this.uniforms.uPL.value[i] as Vec3).copy(g.h?.position ?? g.p); c.copy(g.c).multiplyScalar(Math.min(4, w(g)) * 0.8);
    }
  }
  private wrapped: ScreenFx | null = null;
  /** Engine screen effects, scaled down to keep the image filmic. */
  get sfx(): ScreenFx | null {
    const f = this.quiet ? null : this.ctx.render?.fx; if (!f) return null;
    return (this.wrapped ??= {
      flash: (c, s, d) => f.flash(col(c), Math.min(0.35, s * 0.4), d),
      shockwave: (p, s, d, r) => f.shockwave(p, Math.min(0.5, s * 0.5), d, r),
      chromatic: (s, d) => f.chromatic(s * 0.5, d),
      speedLines: (s) => f.speedLines(s * 0.6),
      desaturate: (a, d) => f.desaturate(a * 0.7, d),
      tint: (c, a, d) => f.tint(col(c), Math.min(0.25, a * 0.5), d),
      hitStop: (d, s) => f.hitStop(Math.min(d, 0.12), s),
      slowMo: (s, d) => f.slowMo(s, Math.min(d, 1)),
    });
  }
  shake(a: number, d = 0.3) { if (!this.quiet) this.ctx.cam?.shake(Math.min(1, a), d); }
  sound(name: string, at?: Vec3, volume = 1, pitch = 1) { if (!this.quiet) this.ctx.audio?.play(name, { at, volume, pitch }); }

  clear() {
    for (const h of this.live) h.alive = false;
    for (const g of this.glowLights) g.h?.release(); this.sims.list = [];
    this.bolts = []; this.trails.clear(); this.debris = []; this.glowLights = []; this.dist.clear();
    this.update(0); this.ticks = []; this.lights = 0;
    this.add.clear(); this.smoke.clear();
  }
}

export function setBeam(h: Handle, a: Vec3, b: Vec3, radius?: number) {
  const d = new THREE.Vector3().subVectors(b, a); const len = Math.max(0.01, d.length());
  h.obj.position.copy(a); h.obj.quaternion.setFromUnitVectors(UP, d.divideScalar(len));
  const r = radius ?? h.obj.scale.x; h.obj.scale.set(r, len, r);
}

const systems = new WeakMap<GameContext, Fx>();
export function getFx(ctx: GameContext): Fx {
  let f = systems.get(ctx);
  if (!f) { f = new Fx(ctx); systems.set(ctx, f); }
  return f;
}

/** Noise-displaced rock. */
function roughGeometry(src: THREE.BufferGeometry, amt: number) {
  src.deleteAttribute('normal'); src.deleteAttribute('uv');
  const g = mergeVertices(src); const pos = g.attributes.position; const uv: number[] = []; const v = V();
  const nz = (x: number, y: number, z: number) => Math.sin(x * 1.7 + Math.sin(y * 2.3 + z)) * 0.5 + Math.sin(y * 3.1 + Math.sin(z * 2.9 + x * 1.3)) * 0.3 + Math.sin(z * 7.3 + x * 5.1 + y * 6.7) * 0.2;
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i); v.multiplyScalar(1 + nz(v.x * 1.3, v.y * 1.3, v.z * 1.3) * amt);
    v.y = Math.min(v.y, 0.55); v.x = Math.max(v.x, -0.7);
    pos.setXYZ(i, v.x, v.y, v.z); uv.push(v.x * 0.5 + v.z * 0.3, v.y * 0.5 + v.z * 0.4);
  }
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.computeVertexNormals();
  return g;
}

