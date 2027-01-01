import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { makeNoiseTexture, premul, PARTICLE_VS, PARTICLE_FS, RIBBON_VS, RIBBON_FS } from './glsl';
import { tex, SceneGrab } from './assets';
import { makeShell, type ShellKind, type ShellMesh } from './shells';

export const P = { glow: 0, spark: 1, smoke: 2, star: 3, ring: 4, grit: 5, plasma: 6, wisp: 7, blast: 8 } as const;
export const R = { glow: 0, beam: 1, smoke: 2, arc: 3, slash: 4, darkSlash: 5 } as const;
export const D = { scorch: 0, ink: 1, charge: 2, ring: 3, glow: 4, frost: 5 } as const;

export type Col = THREE.Color;
export const col = (hex: THREE.ColorRepresentation, k = 1) => new THREE.Color(hex).multiplyScalar(k);
export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
export const v3 = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = v3(0, 1, 0);
export const randDir = (out = v3()) => {
  const z = rnd(-1, 1), a = rnd(0, Math.PI * 2), r = Math.sqrt(1 - z * z);
  return out.set(r * Math.cos(a), z, r * Math.sin(a));
};
export const easeOut = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
export const clamp01 = (t: number) => Math.min(1, Math.max(0, t));
/** fade in over i, out over o (fractions of life) */
export const env = (t: number, i = 0.1, o = 0.3) => clamp01(Math.min(t / i, (1 - t) / o));

export interface Emit {
  p: Vec3; v?: Vec3; kind?: number; life?: number; size?: number; size1?: number;
  c: Col; c2?: Col; a?: number; drag?: number; grav?: number; stretch?: number; spin?: number; delay?: number; floor?: number;
}
export interface Burst extends Omit<Emit, 'v' | 'life' | 'size' | 'size1'> {
  n: number; speed?: number | [number, number]; life?: number | [number, number]; size?: number | [number, number];
  grow?: number; dir?: Vec3; spread?: number; radius?: number; flat?: boolean; up?: number; inward?: boolean;
}
const pick = (x: number | [number, number] | undefined, d: number) => x === undefined ? d : typeof x === 'number' ? x * rnd(0.7, 1.3) : rnd(x[0], x[1]);

class Particles {
  mesh: THREE.Mesh; geo = new THREE.InstancedBufferGeometry();
  arrs: Float32Array[]; attrs: THREE.InstancedBufferAttribute[];
  i = 0; lo = Infinity; hi = -1; wrapped = false;
  constructor(public cap: number, shared: Record<string, THREE.IUniform>) {
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3));
    this.geo.setIndex([0, 1, 2, 0, 2, 3]);
    const names = ['aPos', 'aVel', 'aCol', 'aCol2', 'aSize', 'aMisc', 'aFloor'];
    this.arrs = names.map((n) => new Float32Array(cap * (n === 'aFloor' ? 1 : 4)));
    for (let i = 0; i < cap; i++) { this.arrs[0][i * 4 + 3] = -100; this.arrs[1][i * 4 + 3] = 0.001; }
    this.attrs = names.map((n, k) => { const a = new THREE.InstancedBufferAttribute(this.arrs[k], n === 'aFloor' ? 1 : 4).setUsage(THREE.DynamicDrawUsage); this.geo.setAttribute(n, a); return a; });
    this.geo.instanceCount = cap;
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ ...premul, vertexShader: PARTICLE_VS, fragmentShader: PARTICLE_FS, uniforms: shared }));
    this.mesh.frustumCulled = false;
  }
  emit(e: Emit, now: number) {
    const o = this.i * 4, [A, B, C, E, S, M] = this.arrs;
    const v = e.v, c2 = e.c2 ?? e.c, s = e.size ?? 0.5;
    A[o] = e.p.x; A[o + 1] = e.p.y; A[o + 2] = e.p.z; A[o + 3] = now + (e.delay ?? 0);
    B[o] = v?.x ?? 0; B[o + 1] = v?.y ?? 0; B[o + 2] = v?.z ?? 0; B[o + 3] = e.life ?? 0.6;
    C[o] = e.c.r; C[o + 1] = e.c.g; C[o + 2] = e.c.b; C[o + 3] = e.a ?? 1;
    E[o] = c2.r; E[o + 1] = c2.g; E[o + 2] = c2.b; E[o + 3] = e.drag ?? 0;
    S[o] = s; S[o + 1] = e.size1 ?? s * 0.2; S[o + 2] = e.kind ?? 0; S[o + 3] = Math.random();
    M[o] = e.grav ?? 0; M[o + 1] = e.kind === P.smoke || e.kind === P.blast ? rnd(-0.35, 0.35) : rnd(0, 6.28); M[o + 2] = e.spin ?? 0; M[o + 3] = e.stretch ?? 0;
    this.arrs[6][this.i] = e.floor ?? -1e5;
    if (this.i < this.lo) this.lo = this.i;
    if (this.i > this.hi) this.hi = this.i;
    if (++this.i >= this.cap) { this.i = 0; this.wrapped = true; }
  }
  flush() {
    if (this.hi < 0) return;
    // Ranges accumulate until three uploads them; several updates may run between renders.
    for (const a of this.attrs) {
      if (this.wrapped || a.updateRanges.length > 16) { a.clearUpdateRanges(); a.addUpdateRange(0, this.cap * a.itemSize); }
      else a.addUpdateRange(this.lo * a.itemSize, (this.hi - this.lo + 1) * a.itemSize);
      a.needsUpdate = true;
    }
    this.lo = Infinity; this.hi = -1; this.wrapped = false;
  }
  clear() { for (let i = 0; i < this.cap; i++) this.arrs[0][i * 4 + 3] = -100; this.wrapped = true; this.hi = 0; }
}

export interface RibbonStyle { style?: number; c: Col; c2?: Col; a?: number; w: number | ((t: number) => number); alpha?: (t: number) => number; seed?: number; scroll?: number; sides?: Vec3[]; scale?: number }

class Ribbons {
  mesh: THREE.Mesh; geo = new THREE.BufferGeometry();
  pos: Float32Array; uv: Float32Array; c1: Float32Array; c2: Float32Array; info: Float32Array; idx: Uint32Array;
  nv = 0; ni = 0;
  private t = v3(); private s = v3(); private e = v3();
  constructor(public cap: number, shared: Record<string, THREE.IUniform>) {
    this.pos = new Float32Array(cap * 3); this.uv = new Float32Array(cap * 2);
    this.c1 = new Float32Array(cap * 4); this.c2 = new Float32Array(cap * 4); this.info = new Float32Array(cap * 4);
    this.idx = new Uint32Array(cap * 3);
    const at = (n: string, a: Float32Array, k: number) => this.geo.setAttribute(n, new THREE.BufferAttribute(a, k).setUsage(THREE.DynamicDrawUsage));
    at('position', this.pos, 3); at('uv', this.uv, 2); at('aCol', this.c1, 4); at('aCol2', this.c2, 4); at('aInfo', this.info, 4);
    this.geo.setIndex(new THREE.BufferAttribute(this.idx, 1).setUsage(THREE.DynamicDrawUsage));
    this.mesh = new THREE.Mesh(this.geo, new THREE.ShaderMaterial({ ...premul, side: THREE.DoubleSide, vertexShader: RIBBON_VS, fragmentShader: RIBBON_FS, uniforms: shared }));
    this.mesh.frustumCulled = false; this.mesh.renderOrder = 6;
  }
  draw(pts: Vec3[], st: RibbonStyle, cam: Vec3) {
    const n = pts.length;
    if (n < 2 || this.nv + n * 2 > this.cap) return;
    const c2 = st.c2 ?? st.c, a0 = st.a ?? 1;
    let len = 0;
    for (let i = 0; i < n; i++) {
      const p = pts[i], t = i / (n - 1);
      if (i) len += p.distanceTo(pts[i - 1]) / (st.scale ?? 1);
      this.t.subVectors(pts[Math.min(n - 1, i + 1)], pts[Math.max(0, i - 1)]);
      if (st.sides) this.s.copy(st.sides[i]); else this.s.crossVectors(this.t, this.e.subVectors(cam, p)).normalize();
      const w = typeof st.w === 'number' ? st.w : st.w(t);
      const a = a0 * (st.alpha ? st.alpha(t) : 1);
      for (let k = 0; k < 2; k++) {
        const sg = k ? 1 : -1, v = this.nv + i * 2 + k;
        this.pos[v * 3] = p.x + this.s.x * w * sg; this.pos[v * 3 + 1] = p.y + this.s.y * w * sg; this.pos[v * 3 + 2] = p.z + this.s.z * w * sg;
        this.uv[v * 2] = len; this.uv[v * 2 + 1] = sg;
        this.c1.set([st.c.r, st.c.g, st.c.b, a], v * 4); this.c2.set([c2.r, c2.g, c2.b, 1], v * 4);
        this.info.set([st.style ?? 0, st.seed ?? 0, t, st.scroll ?? 1], v * 4);
      }
      if (i) { const b = this.nv + i * 2 - 2; this.idx.set([b, b + 1, b + 2, b + 1, b + 3, b + 2], this.ni); this.ni += 6; }
    }
    this.nv += n * 2;
  }
  flush() {
    this.geo.setDrawRange(0, this.ni);
    this.mesh.visible = this.ni > 0;
    if (!this.ni) return;
    for (const k in this.geo.attributes) { const a = this.geo.attributes[k] as THREE.BufferAttribute; a.clearUpdateRanges(); a.addUpdateRange(0, this.nv * a.itemSize); a.needsUpdate = true; }
    const ix = this.geo.index!; ix.clearUpdateRanges(); ix.addUpdateRange(0, this.ni); ix.needsUpdate = true;
  }
}

/** Motion trail following a moving point. */
export class Trail {
  pts: { p: Vec3; t: number }[] = [];
  alive = true;
  constructor(public st: RibbonStyle, public life = 0.3) {}
  push(p: Vec3, now: number) { this.pts.push({ p: p.clone(), t: now }); }
}

interface Chunk { p: Vec3; v: Vec3; r: THREE.Euler; w: Vec3; s: number; t: number; life: number; floor: number; hover?: Vec3 }

export interface Fx { t: number; dur: number; dead: boolean; kill(): void; tag?: unknown }
interface FxI extends Fx { fn: (t: number, dt: number, age: number) => unknown; end?: () => void }

export interface ShellOpts {
  p: Vec3; c: Col; c2?: Col; s?: number | Vec3; s1?: number | Vec3; dur?: number; a?: number;
  fadeIn?: number; fadeOut?: number; params?: [number, number, number, number];
  /** drive uT from 0..1 over life (default) or fixed */ t?: number;
  follow?: () => Vec3; update?: (m: ShellMesh, t: number, dt: number, age: number) => void;
  rotY?: number; spin?: number; ease?: boolean; delay?: number;
}
export interface ShellHandle extends Fx { mesh: ShellMesh }

const _v = v3(), _p = v3(), _d = v3();
const registry = new WeakMap<object, Vfx>();

export function getVfx(ctx: GameContext): Vfx {
  let f = registry.get(ctx);
  if (!f) { f = new Vfx(ctx); registry.set(ctx, f); }
  return f;
}

export class Vfx {
  group = new THREE.Group();
  time = 0;
  q: number;
  shared: Record<string, THREE.IUniform>;
  grab = new SceneGrab();
  private grabber: THREE.Mesh;
  private distorts = 0;
  glow: Particles; dark: Particles; ribbons: Ribbons;
  private fxs: FxI[] = [];
  private trails: Trail[] = [];
  private pool = new Map<ShellKind, ShellMesh[]>();
  private chunks: Chunk[] = [];
  private chunkMesh: THREE.InstancedMesh;
  private dummy = new THREE.Object3D();
  private lastCtx = -1; private lastReal = 0; private stuck = 0;
  /** Effects spawned while set are tagged so a preview or runtime can clear them. */
  tag: unknown = undefined;
  camPos = v3();
  /** Ground height used to soften sprites; refreshed by composite effects. */
  floor = -1e5;
  /** >0 while a preview runs, so it animates even if ctx.time is frozen. */
  freeRun = 0;
  stats = { emitted: 0, shells: 0, ribbons: 0 };

  constructor(public ctx: GameContext) {
    this.q = { low: 0.35, medium: 0.6, high: 1, ultra: 1.4 }[ctx.quality] ?? 1;
    const rock = tex('rock_diff.jpg', [90, 88, 85, 255], { srgb: true, repeat: true }), rockN = tex('rock_nor.jpg', [128, 128, 255, 255], { repeat: true });
    this.shared = {
      uNoise: { value: makeNoiseTexture(256) }, uTime: { value: 0 },
      uSixP: { value: tex('six_pos.jpg', [90, 90, 90, 255]) }, uSixN: { value: tex('six_neg.jpg', [90, 90, 90, 255]) }, uFlow: { value: tex('flow.jpg', [128, 128, 128, 255], { repeat: true }) },
      uShade: { value: tex('shade.jpg', [0, 0, 0, 255]) }, uBlast: { value: tex('blast.jpg', [0, 0, 0, 255]) }, uCloud: { value: tex('cloud.jpg', [0, 0, 0, 255]) }, uScorch: { value: tex('scorch.jpg', [0, 0, 0, 255]) }, uFlare: { value: tex('flare.jpg', [0, 0, 0, 255]) },
      uRock: { value: rock }, uRockN: { value: rockN },
      uSun: { value: v3(0.5, 0.5, 0.3).normalize() }, uSunCol: { value: new THREE.Color(1.6, 1.4, 1.2) }, uAmb: { value: new THREE.Color(0.35, 0.4, 0.5) },
      uScene: this.grab.tex, uRes: this.grab.res,
      uGain: { value: 1 }, uDepth: { value: null }, uSoft: { value: new THREE.Vector4(0, 0, 0, 0) },
    };
    this.dark = new Particles(Math.round(2400 * this.q), this.shared);
    this.glow = new Particles(Math.round(6000 * this.q), this.shared);
    this.dark.mesh.renderOrder = 4; this.glow.mesh.renderOrder = 7;
    this.ribbons = new Ribbons(Math.round(24000 * Math.max(0.5, this.q)), this.shared);
    this.chunkMesh = new THREE.InstancedMesh(rubbleGeo(), new THREE.MeshStandardMaterial({ map: rock, normalMap: rockN, color: 0x8a8680, roughness: 0.95 }), 300);
    this.chunkMesh.count = 0; this.chunkMesh.frustumCulled = false; this.chunkMesh.castShadow = this.q >= 1; this.chunkMesh.receiveShadow = true;
    // Driver: keeps effects running even with no PowerRuntime (previews).
    const drv = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute([0, 0, 0, 0, 0, 0, 0, 0, 0], 3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    drv.frustumCulled = false; drv.renderOrder = -1000;
    drv.onBeforeRender = () => { this.sync(); };
    const gm = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false, transparent: true });
    const grabber = new THREE.Mesh(drv.geometry, gm);
    grabber.frustumCulled = false; grabber.renderOrder = -1; grabber.visible = false;
    grabber.onBeforeRender = (r, _s, cam) => { if (cam === ctx.camera) this.grab.grab(r); };
    this.grabber = grabber;
    this.group.add(grabber);
    this.group.name = 'powers-e-vfx';
    this.group.add(drv, this.chunkMesh, this.dark.mesh, this.ribbons.mesh, this.glow.mesh);
    ctx.scene.add(this.group);
  }

  /** Advance once per game frame, keyed on ctx.time. */
  sync(hint?: number) {
    const now = this.ctx.time ?? 0;
    if (now !== this.lastCtx) {
      const dt = this.lastCtx < 0 ? (hint ?? 0.016) : now - this.lastCtx;
      this.lastCtx = now; this.stuck = 0; this.lastReal = performance.now();
      this.update(Math.min(0.1, Math.max(0, dt)));
    } else if (hint === undefined) {
      // ctx.time frozen (paused menu / preview screen): fall back to wall clock after a few frames
      if (++this.stuck > 20 && this.freeRun > 0) {
        const r = performance.now(); this.update(Math.min(0.05, (r - this.lastReal) / 1000)); this.lastReal = r;
      }
    }
  }

  update(dt: number) {
    this.time += dt; this.shared.uTime.value = this.time;
    this.syncLighting();
    if (this.ctx.camera) this.ctx.camera.getWorldPosition(this.camPos);
    this.ribbons.nv = 0; this.ribbons.ni = 0;
    this.inUpdate = true;
    for (const [pts, st] of this.queued) this.ribbons.draw(pts, st, this.camPos);
    this.queued.length = 0;
    const list = this.fxs;
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f.dead) continue;
      f.t += dt;
      if (f.t < 0) continue;
      const u = f.dur === Infinity ? 0 : Math.min(1, f.t / f.dur);
      const prev = this.tag; this.tag = f.tag;
      const r = f.fn(u, dt, f.t);
      this.tag = prev;
      if (r === false || f.t >= f.dur) f.kill();
    }
    if (list.some((f) => f.dead)) this.fxs = list.filter((f) => !f.dead);
    for (const tr of this.trails) {
      while (tr.pts.length && this.time - tr.pts[0].t > tr.life) tr.pts.shift();
      if (tr.pts.length > 1) {
        const w = tr.st.w, n = tr.pts.length;
        this.ribbon(tr.pts.map((x) => x.p), { ...tr.st, w: (t) => (typeof w === 'number' ? w : w(t)) * (0.15 + 0.85 * t), alpha: (t) => t * (1 - (this.time - tr.pts[Math.round(t * (n - 1))].t) / tr.life) });
      }
    }
    this.trails = this.trails.filter((t) => t.alive || t.pts.length);
    this.inUpdate = false;
    this.updateChunks(dt);
    this.grabber.visible = this.distorts > 0 && !this.grab.failed;
    this.ribbons.flush(); this.glow.flush(); this.dark.flush();
  }

  /** Follows scene lighting. With the engine's physical units, effects are authored in display space and rescaled by exposure. */
  private syncLighting() {
    const r = this.ctx.render as any, ru = r?.uniforms;
    if (!ru?.sunDir?.value) return;
    const sun = this.shared.uSunCol.value as Col, amb = this.shared.uAmb.value as Col;
    (this.shared.uSun.value as Vec3).copy(ru.sunDir.value).normalize();
    const fill = ru.skyFill?.value as Col | undefined;
    if (fill?.isColor) {
      const exp = r.pipeline?.final?.uExposure?.value ?? r.lighting?.exposure ?? 1;
      const gain = 1.1 / Math.max(0.3, exp);
      this.shared.uGain.value = gain;
      sun.copy(ru.sunColor.value).multiplyScalar(0.45 / gain);
      amb.copy(fill).multiplyScalar(0.6 / gain);
      const depth = r.depthTexture as THREE.Texture | undefined, img = depth?.image as { width: number; height: number } | undefined;
      if (depth && img?.width && this.ctx.camera) { this.shared.uDepth.value = depth; (this.shared.uSoft.value as THREE.Vector4).set(1 / img.width, 1 / img.height, this.ctx.camera.near, this.ctx.camera.far); }
      return;
    }
    const night = ru.night?.value ?? 0;
    if (ru.sunColor?.value) sun.copy(ru.sunColor.value).multiplyScalar(1.6 * (1 - night * 0.85));
    amb.setRGB(0.35, 0.4, 0.5).multiplyScalar(1 - night * 0.75);
  }

  get active() { return this.fxs.length; }
  get canDistort() { return this.q >= 0.6 && !this.grab.failed && this.distorts < 6; }

  /** Per-frame effect. fn(u 0..1, dt, age). Return false to end early. */
  fx(dur: number, fn: FxI['fn'], end?: () => void, delay = 0): Fx {
    const f: FxI = { t: -delay, dur, dead: false, fn, end, tag: this.tag, kill: () => { if (f.dead) return; f.dead = true; f.end?.(); } };
    this.fxs.push(f);
    return f;
  }
  after(sec: number, fn: () => void) { return this.fx(sec, (u) => { if (u >= 1) fn(); }); }
  withTag<T>(tag: unknown, fn: () => T): T { const p = this.tag; this.tag = tag; try { return fn(); } finally { this.tag = p; } }
  clear(tag?: unknown) {
    for (const f of this.fxs) if (tag === undefined || f.tag === tag) f.kill();
    if (tag === undefined) { this.trails = []; this.chunks = []; this.glow.clear(); this.dark.clear(); }
  }

  n(count: number) { const x = count * this.q; return Math.floor(x) + (Math.random() < x % 1 ? 1 : 0); }

  emit(e: Emit) {
    this.stats.emitted++;
    if (e.floor === undefined && (e.kind === P.smoke || e.kind === P.plasma || e.kind === P.wisp || e.kind === P.blast)) e = { ...e, floor: this.floor };
    (e.kind === P.smoke || e.kind === P.wisp || e.kind === P.grit ? this.dark : this.glow).emit(e, this.time);
  }
  burst(b: Burst) {
    const n = Math.max(1, this.n(b.n));
    for (let i = 0; i < n; i++) {
      randDir(_d);
      if (b.dir) _d.multiplyScalar(b.spread ?? 0.5).add(b.dir).normalize();
      if (b.flat) { _d.y *= 0.08; _d.normalize(); }
      const sp = pick(b.speed, 5), s = pick(b.size, 0.4);
      _p.copy(b.p);
      if (b.inward) { _p.addScaledVector(_d, b.radius ?? 2); _v.copy(_d).multiplyScalar(-sp); }
      else { if (b.radius) _p.addScaledVector(_d, b.radius * Math.random()); _v.copy(_d).multiplyScalar(sp); _v.y += b.up ?? 0; }
      this.emit({ ...b, p: _p, v: _v, life: pick(b.life, 0.6), size: s, size1: s * (b.grow ?? 0.2) });
    }
  }

  private inUpdate = false; private queued: [Vec3[], RibbonStyle][] = [];
  /** Draw a strip for one frame. Calls made outside the vfx update are held for the next one. */
  ribbon(pts: Vec3[], st: RibbonStyle) {
    this.stats.ribbons++;
    if (this.inUpdate) this.ribbons.draw(pts, st, this.camPos);
    else if (this.queued.length < 400) this.queued.push([pts.map((p) => p.clone()), st]);
  }
  trail(st: RibbonStyle, life = 0.3) { const t = new Trail({ seed: rnd(0, 10), ...st }, life); this.trails.push(t); return t; }

  shell(kind: ShellKind, o: ShellOpts): ShellHandle {
    this.stats.shells++;
    if (kind === 'distort') this.distorts++;
    const m = this.pool.get(kind)?.pop() ?? makeShell(kind, this.shared);
    const u = m.u;
    u.uC1.value.copy(o.c); u.uC2.value.copy(o.c2 ?? o.c);
    u.uP.value.set(...(o.params ?? [0, 0, 0, 0])); u.uBend.value.set(0, 0, 0);
    u.uSeed.value = rnd(0, 10); u.uT.value = o.t ?? 0; u.uA.value = 0; u.uAge.value = 0;
    m.position.copy(o.p); m.rotation.set(0, o.rotY ?? 0, 0); m.quaternion.setFromEuler(m.rotation);
    const s0 = typeof o.s === 'object' ? o.s.clone() : v3().setScalar(o.s ?? 1);
    const s1 = o.s1 === undefined ? s0 : typeof o.s1 === 'object' ? o.s1.clone() : v3().setScalar(o.s1);
    m.scale.copy(s0);
    m.visible = !o.delay;
    // refraction only makes sense from the main camera (not mirror or probe passes)
    if (kind === 'distort') m.onBeforeRender = (_r, _s, cam) => { m.u.uP.value.w = cam === this.ctx.camera && this.grab.ok ? 0 : 1; m.material.uniformsNeedUpdate = true; };
    this.group.add(m);
    const dur = o.dur ?? 1, fi = o.fadeIn ?? 0.08, fo = o.fadeOut ?? 0.4, a = o.a ?? 1;
    const f = this.fx(dur, (t, dt, age) => {
      m.visible = true;
      u.uAge.value = age;
      if (o.t === undefined) u.uT.value = t;
      u.uA.value = a * (dur === Infinity ? clamp01(age / Math.max(fi, 1e-3)) : env(t, Math.max(fi, 1e-3), Math.max(fo, 1e-3)));
      if (s1 !== s0) m.scale.lerpVectors(s0, s1, o.ease === false ? t : easeOut(t));
      if (o.follow) m.position.copy(o.follow());
      if (o.spin) m.rotation.y += o.spin * dt;
      o.update?.(m, t, dt, age);
    }, () => { if (kind === 'distort') this.distorts--; this.group.remove(m); let l = this.pool.get(kind); if (!l) this.pool.set(kind, (l = [])); l.push(m); }, o.delay ?? 0) as ShellHandle;
    f.mesh = m;
    return f;
  }

  /** Physical rubble chunks. With `hover`, chunks float toward that point until released. */
  debris(p: Vec3, n: number, speed: number, size = 0.25, floor = p.y, hover?: Vec3) {
    const k = this.n(n);
    for (let i = 0; i < k; i++) {
      if (this.chunks.length >= 300) this.chunks.shift();
      const a = rnd(0, 6.28), r = rnd(0.3, 1);
      this.chunks.push({
        p: p.clone().add(_v.set(Math.cos(a) * r * (hover ? 4 : 1), 0.2, Math.sin(a) * r * (hover ? 4 : 1))),
        v: v3(Math.cos(a) * speed * r * 0.6, speed * rnd(0.6, 1.3), Math.sin(a) * speed * r * 0.6),
        r: new THREE.Euler(rnd(0, 6), rnd(0, 6), 0), w: randDir().multiplyScalar(8), s: size * rnd(0.4, 1.4), t: 0, life: rnd(1.8, 3), floor, hover,
      });
    }
  }
  releaseDebris(hover: Vec3, speed: number) {
    for (const c of this.chunks) if (c.hover === hover) { c.hover = undefined; c.v.subVectors(c.p, hover).normalize().multiplyScalar(speed * rnd(0.5, 1.2)); c.v.y += 4; c.t = 0; }
  }
  private updateChunks(dt: number) {
    if (!this.chunks.length && !this.chunkMesh.count) return;
    this.chunks = this.chunks.filter((c) => c.t < c.life);
    this.chunks.forEach((c, i) => {
      c.t += dt;
      if (c.hover) {
        c.life = c.t + 1;
        _v.subVectors(c.hover, c.p); const d = _v.length();
        _d.set(-_v.z, 0, _v.x).normalize();
        c.v.lerp(_v.multiplyScalar(d > 3 ? 1.5 : -0.5).addScaledVector(_d, 7), Math.min(1, dt * 3));
      } else c.v.y -= 22 * dt;
      c.p.addScaledVector(c.v, dt);
      if (c.p.y < c.floor + c.s * 0.4 && !c.hover) { c.p.y = c.floor + c.s * 0.4; c.v.y *= -0.3; c.v.x *= 0.6; c.v.z *= 0.6; c.w.multiplyScalar(0.6); }
      c.r.x += c.w.x * dt; c.r.y += c.w.y * dt;
      this.dummy.position.copy(c.p); this.dummy.rotation.copy(c.r);
      this.dummy.scale.setScalar(c.s * clamp01((c.life - c.t) / 0.4) * clamp01(c.t / 0.05 + (c.hover ? 1 : 0)));
      this.dummy.updateMatrix(); this.chunkMesh.setMatrixAt(i, this.dummy.matrix);
    });
    this.chunkMesh.count = this.chunks.length; this.chunkMesh.instanceMatrix.needsUpdate = true;
  }
}

/** Fractured concrete chunk: a noise-displaced, plane-clipped lump. */
function rubbleGeo() {
  const g = new THREE.IcosahedronGeometry(1, 3);
  const pa = g.attributes.position, v = v3();
  const cuts = Array.from({ length: 9 }, (_, i) => ({ n: v3(Math.sin(i * 12.9), Math.cos(i * 7.1), Math.sin(i * 3.7 + 1)).normalize(), d: 0.4 + ((i * 0.37) % 0.35) }));
  for (let i = 0; i < pa.count; i++) {
    v.fromBufferAttribute(pa, i);
    for (const c of cuts) { const k = v.dot(c.n) - c.d; if (k > 0) v.addScaledVector(c.n, -k); }
    v.multiplyScalar(1 + 0.06 * Math.sin(v.x * 21 + v.y * 13) * Math.sin(v.z * 17 + v.y * 9));
    pa.setXYZ(i, v.x * 1.4, v.y * 0.55, v.z);
  }
  g.computeVertexNormals();
  return g;
}
