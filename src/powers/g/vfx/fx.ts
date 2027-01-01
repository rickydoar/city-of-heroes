import * as THREE from 'three';
import type { GameContext, ScreenFx, Vec3 } from '@/contracts';
import { loadInto } from './assets';
import { FrameCopy } from './frame';
import { coatMaterial, decalMaterial, iceMaterial, type IceParams, type Uniforms } from './material';
import { Particles, Ribbons, type Emit } from './particles';
import { makeShape, type ShapeKind } from './shapes';

export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
export const UP = V(0, 1, 0);
export function randDir(out = V()) { const z = rnd(-1, 1), a = rnd(0, 6.2832), r = Math.sqrt(1 - z * z); return out.set(r * Math.cos(a), z, r * Math.sin(a)); }
type Tick = (dt: number, t: number) => boolean | void;
export interface Handle { alive: boolean; stop(fade?: number): void }

export interface IceOpts extends IceParams {
  /** seconds to grow in */ grow?: number;
  /** seconds before it goes away */ life?: number;
  delay?: number;
  /** how it leaves */ end?: 'melt' | 'shatter' | 'sink';
  /** up axis of the piece */ dir?: Vec3;
  spin?: number; quat?: THREE.Quaternion;
  /** non-uniform scale multiplier */ sx?: number; sz?: number;
  /** 'rise' pushes up out of the ground, 'scale' grows in place, 'none' */ mode?: 'rise' | 'scale' | 'none';
  variant?: number;
}

export class Ice implements Handle {
  pos = V(); quat = new THREE.Quaternion(); scale = V(1, 1, 1);
  t = 0; alive = true; grow = 0.25; life = 6; delay = 0; end: 'melt' | 'shatter' | 'sink' = 'melt'; mode: 'rise' | 'scale' | 'none' = 'rise';
  seed = Math.random(); frost = 0.4; dissolve = 0; glow = 0; clarity = 0.55; stress = 0.25; dirt = 0; thick = 1;
  dying = -1; fade = 1.2; k = 0; vel?: Vec3; spinV?: Vec3; floor = 0; size = 1;
  constructor(public pool: Pool, public fx: Fx, public kind: ShapeKind) {}
  stop(fade = 0.8) { if (this.dying < 0) { this.dying = 0; this.fade = Math.max(0.01, fade); } }
  shatter(power = 1) {
    if (!this.alive || this.dying >= 0 && this.end === 'shatter') return;
    this.alive = false;
    const c = this.center();
    this.fx.shards(c, Math.min(40, 6 + this.size * 7), (3 + this.size * 2.2) * power, Math.min(1.2, 0.08 + this.size * 0.09), { spread: this.size * 0.3, floor: this.floor });
    if (this.size > 0.8) this.fx.mist(c, this.size * 0.5, 2 + this.size, { speed: 1.5 + this.size });
  }
  center(out = V()) { out.copy(this.pos); if (GROUNDED.has(this.kind)) out.addScaledVector(tmp.copy(UP).applyQuaternion(this.quat), this.scale.y * 0.45); return out; }
}
const tmp = V(), tmp2 = V(), tq = new THREE.Quaternion(), m4 = new THREE.Matrix4(), eu = new THREE.Euler();
const GROUNDED = new Set<ShapeKind>(['spire', 'blade', 'block', 'shell', 'crag', 'slab', 'splinter']);

class Pool {
  mesh: THREE.InstancedMesh; a: THREE.InstancedBufferAttribute; b: THREE.InstancedBufferAttribute; list: Ice[] = [];
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material, public cap: number) {
    const g = geo.clone();
    this.a = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.b = new THREE.InstancedBufferAttribute(new Float32Array(cap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('iA', this.a); g.setAttribute('iB', this.b);
    this.mesh = new THREE.InstancedMesh(g, mat, cap); this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 0; this.mesh.frustumCulled = false; this.mesh.receiveShadow = true; this.mesh.castShadow = true;
    this.mesh.userData.fogged = false; this.mesh.renderOrder = 0; this.mesh.visible = false;
  }
}

export type DecalKind = 'frost' | 'glaze' | 'sheet' | 'snow';
const DK: Record<DecalKind, number> = { frost: 0, glaze: 1, sheet: 2, snow: 3 };
export interface DecalOpts { kind?: DecalKind; life?: number; grow?: number; normal?: Vec3; opacity?: number; stretch?: number; along?: Vec3; delay?: number; glow?: number; dirt?: number }
export class Decal implements Handle {
  alive = true; t = 0; m = new THREE.Matrix4(); seed = Math.random(); grow = 0.8; life = 10; delay = 0; kind = 0; r = 1; opacity = 1; glow = 0; dirt = 0; dying = -1; fade = 2; pos = V(); slot = -1;
  stop(fade = 1.5) { if (this.dying < 0) { this.dying = 0; this.fade = Math.max(0.01, fade); } }
}

interface Arc { pts: Float32Array; n: number; t: number; life: number; w: number; c: THREE.Color; a: Vec3; b: Vec3; jag: number; next: number }

const VARIANTS: Partial<Record<ShapeKind, [number, number, number]>> = { // variants, cap, lod
  spire: [3, 60, 1], blade: [3, 60, 1], slab: [3, 50, 1], splinter: [2, 60, 0], block: [2, 40, 1], crag: [2, 24, 0], shell: [2, 16, 1], chunk: [2, 60, 1], shard: [2, 500, 0], floe: [3, 50, 1], icicle: [1, 160, 1], plank: [2, 120, 0], lance: [2, 40, 1],
};

export class Fx {
  root = new THREE.Group();
  time = 0; scale: number; quiet = false; autoClock = false; spawned = 0;
  u: Uniforms; frame: FrameCopy;
  vapor: Particles; bits: Particles; rib: Ribbons;
  private pools = new Map<ShapeKind, Pool[]>();
  private geos = new Map<string, THREE.BufferGeometry>();
  private mat: THREE.Material; private matLo: THREE.Material;
  private ticks: { fn: Tick; t: number }[] = [];
  private decals: Decal[] = []; private dMesh: THREE.InstancedMesh; private dA: THREE.InstancedBufferAttribute; private dB: THREE.InstancedBufferAttribute; private dCap: number;
  private hTex: THREE.DataTexture; private slots: number[] = [];
  private arcs: Arc[] = [];
  private coats = new Set<Handle>();
  private lastCtx = -1; private lastSync = 0;
  private layers: number;
  /** Objects that keep the scene copy alive. */
  extra = 0;
  weather: { prev: object; n: number } | null = null;
  /** Compensates emissive values for the renderer's exposure. */
  exposure = 1;

  constructor(public ctx: GameContext) {
    this.scale = { low: 0.4, medium: 0.7, high: 1, ultra: 1.3 }[ctx.quality] ?? 1;
    this.layers = ctx.quality === 'low' ? 2 : ctx.quality === 'medium' ? 3 : 4;
    this.frame = new FrameCopy(ctx);
    this.u = {
      ...this.frame.u,
      tIce: loadInto('ice_pack.jpg', [40, 110, 110]), tSurf: loadInto('ice_surf.jpg', [128, 128, 80]), tSnow: loadInto('snow_pack.jpg', [128, 128, 128]),
      tNoise: loadInto('noise.jpg', [128, 60, 128]), tDecal: loadInto('frost_decal.jpg', [120, 100, 128], { clamp: true }),
      tVapor: loadInto('vapor.jpg', [150, 0, 0], { clamp: true }), tRock: loadInto('rock.jpg', [90, 80, 70], { srgb: true }),
      uTime: { value: 0 }, uAmb: { value: new THREE.Color(0.4, 0.45, 0.5) }, uSunCol: { value: new THREE.Color(3, 3, 3) }, uSunDir: { value: V(0.3, 0.8, 0.4).normalize() },
      uGlow: { value: new THREE.Color(0.55, 0.75, 1.6) },
    };
    this.mat = iceMaterial(this.u, { instanced: true, layers: this.layers });
    this.matLo = iceMaterial(this.u, { instanced: true, layers: 1 });
    this.vapor = new Particles(this.u, Math.round(1400 * this.scale), true);
    this.bits = new Particles(this.u, Math.round(6000 * this.scale), false);
    this.rib = new Ribbons(Math.round(8000 * Math.max(0.5, this.scale)));
    this.dCap = Math.round(160 * Math.max(0.5, this.scale));
    const dg = new THREE.PlaneGeometry(2, 2, HG - 1, HG - 1).rotateX(-Math.PI / 2);
    // per-decal height grid so frost drapes over hills
    this.hTex = new THREE.DataTexture(new Float32Array(HG * HG * this.dCap), HG * HG, this.dCap, THREE.RedFormat, THREE.FloatType); this.hTex.needsUpdate = true;
    this.u.tDrape = { value: this.hTex };
    for (let i = 0; i < this.dCap; i++) this.slots.push(i);
    this.dA = new THREE.InstancedBufferAttribute(new Float32Array(this.dCap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    this.dB = new THREE.InstancedBufferAttribute(new Float32Array(this.dCap * 4), 4).setUsage(THREE.DynamicDrawUsage);
    dg.setAttribute('iA', this.dA); dg.setAttribute('iB', this.dB);
    this.dMesh = new THREE.InstancedMesh(dg, decalMaterial(this.u), this.dCap); this.dMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.dMesh.count = 0; this.dMesh.frustumCulled = false; this.dMesh.receiveShadow = true; this.dMesh.renderOrder = -5;
    this.root.name = 'powers-g-fx';
    this.root.add(this.dMesh, this.vapor.mesh, this.bits.mesh, this.rib.mesh);
    if (this.frame.grabber) this.root.add(this.frame.grabber);
    const driver = new THREE.Mesh(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(new Array(9).fill(0), 3)), new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false }));
    driver.frustumCulled = false; driver.renderOrder = -1000;
    let lastReal = performance.now();
    driver.onBeforeRender = () => {
      const now = performance.now(); const real = Math.min(0.05, (now - lastReal) / 1000); lastReal = now;
      if (this.ctx.time !== this.lastCtx) this.sync();
      else if (this.autoClock && now - this.lastSync > 250) this.update(real);
    };
    this.root.add(driver);
    ctx.scene.add(this.root);
    this.light();
  }

  sync(dt?: number) {
    if (this.ctx.time === this.lastCtx) return;
    const d = dt ?? (this.lastCtx < 0 ? 0.016 : this.ctx.time - this.lastCtx);
    this.lastCtx = this.ctx.time; this.lastSync = performance.now();
    this.update(Math.min(Math.max(d, 0), 0.1));
  }
  run(fn: Tick) { const k = { fn, t: 0 }; this.ticks.push(k); return () => { k.fn = () => false; }; }
  after(s: number, fn: () => void) { return this.run((_, t) => { if (t >= s) { fn(); return false; } }); }
  n(c: number) { const v = c * this.scale; return Math.floor(v) + (Math.random() < v % 1 ? 1 : 0); }
  floorAt(p: Vec3) {
    const w = this.ctx.world; if (!w?.floorHeight) return p.y;
    let f = w.floorHeight(p.x, p.z, p.y + 1.5); if (!Number.isFinite(f)) f = w.groundHeight(p.x, p.z);
    return w.isWater?.(p.x, p.z) ? Math.max(f, w.seaLevel) : f;
  }

  private light() {
    const ru = this.ctx.render?.uniforms as any; if (!ru) return;
    const sun = this.u.uSunCol.value as THREE.Color, amb = this.u.uAmb.value as THREE.Color;
    if (ru.sunDir?.value?.lengthSq() > 0.1) (this.u.uSunDir.value as Vec3).copy(ru.sunDir.value).normalize();
    const night = ru.night?.value ?? 0;
    if (ru.sunColor?.value) sun.copy(ru.sunColor.value);
    const ex = (this.ctx.render as any).lighting?.exposure;
    this.exposure = ex > 0 ? THREE.MathUtils.clamp(1 / ex, 0.6, 1.8) : 1;
    (this.u.uGlow.value as THREE.Color).setRGB(0.45, 0.8, 2.2).multiplyScalar(this.exposure);
    if (ru.skyFill?.value) {
      // irradiance-like ambient matching the engine's hemisphere fill plus sky
      amb.copy(ru.skyFill.value).multiplyScalar(0.318 * 1.5).lerp(tmpC.copy(ru.fogColor.value).multiplyScalar(0.6), 0.3);
    } else {
      const mx = Math.max(sun.r, sun.g, sun.b);
      if (mx <= 1.01) sun.multiplyScalar(3.2 * (1 - night * 0.9));
      amb.setRGB(0.42, 0.48, 0.58).multiplyScalar(1 - night * 0.85);
    }
  }

  update(dt: number) {
    this.time += dt; this.u.uTime.value = this.time; this.light();
    const list = this.ticks;
    for (let i = 0; i < list.length; i++) { const k = list[i]; k.t += dt; if (k.fn(dt, k.t) === false) { list[i] = list[list.length - 1]; list.pop(); i--; } }
    let live = this.extra;
    for (const ps of this.pools.values()) for (const p of ps) live += this.stepPool(p, dt);
    this.stepDecals(dt);
    this.rib.cam.setFromMatrixPosition(this.ctx.camera.matrixWorld);
    this.stepArcs(dt); this.rib.flush();
    this.vapor.update(dt, this.ctx.camera, this.time); this.bits.update(dt, this.ctx.camera, this.time);
    this.frame.active = live > 0 || this.vapor.count > 0;
  }

  // ------------------------------------------------------------ ice masses
  geo(kind: ShapeKind, v = 0, lod?: number) {
    const key = `${kind}${v}${lod ?? ''}`; let g = this.geos.get(key);
    if (!g) { g = makeShape(kind, v + 1, lod ?? (VARIANTS[kind]![2] + (this.scale < 0.5 ? 1 : 0))); this.geos.set(key, g); }
    return g;
  }
  private pool(kind: ShapeKind, v?: number) {
    let ps = this.pools.get(kind);
    const [nv, cap] = VARIANTS[kind]!;
    if (!ps) {
      ps = [];
      for (let i = 0; i < nv; i++) {
        const p = new Pool(this.geo(kind, i), kind === 'shard' || kind === 'icicle' ? this.matLo : this.mat, Math.ceil(cap * Math.max(0.5, this.scale)));
        if (kind === 'shard') p.mesh.castShadow = false;
        ps.push(p); this.root.add(p.mesh);
      }
      this.pools.set(kind, ps);
    }
    return ps[(v ?? Math.floor(Math.random() * nv)) % nv];
  }
  /** Spawn an ice mass. Grounded kinds are `size` metres tall; others have radius `size`. */
  ice(kind: ShapeKind, p: Vec3, size: number, o: IceOpts = {}): Ice {
    const pool = this.pool(kind, o.variant);
    if (pool.list.length >= pool.cap) { const old = pool.list.shift()!; old.alive = false; }
    const c = new Ice(pool, this, kind); this.spawned++;
    c.pos.copy(p); c.size = size; c.scale.set(size * (o.sx ?? 1), size, size * (o.sz ?? 1));
    c.grow = o.grow ?? 0.3; c.life = o.life ?? 6; c.delay = o.delay ?? 0; c.end = o.end ?? 'melt';
    c.mode = o.mode ?? (GROUNDED.has(kind) ? 'rise' : 'scale');
    c.frost = o.frost ?? 0.4; c.clarity = o.clarity ?? THREE.MathUtils.clamp(0.7 - size * 0.035, 0.3, 0.7); c.stress = o.stress ?? 0.25; c.dirt = o.dirt ?? 0; c.thick = o.thick ?? 1; c.glow = o.glow ?? 0;
    if (o.seed !== undefined) c.seed = o.seed;
    if (o.quat) c.quat.copy(o.quat);
    else { c.quat.setFromAxisAngle(UP, o.spin ?? rnd(0, 6.28)); if (o.dir) c.quat.premultiply(tq.setFromUnitVectors(UP, tmp.copy(o.dir).normalize())); }
    c.floor = GROUNDED.has(kind) ? p.y : this.floorAt(p);
    pool.list.push(c); return c;
  }
  /** Standalone mesh for props. */
  iceMesh(kind: ShapeKind, size: number, params: IceParams = {}) {
    const m = new THREE.Mesh(this.geo(kind, 0), iceMaterial(this.u, { instanced: false, layers: this.layers, params }));
    m.scale.setScalar(size); m.castShadow = m.receiveShadow = true; m.userData.fogged = false;
    this.extra++; return m;
  }
  releaseMesh(m: THREE.Mesh) { this.extra = Math.max(0, this.extra - 1); (m.material as THREE.Material).dispose(); m.removeFromParent(); }

  private stepPool(p: Pool, dt: number) {
    let n = 0; const L = p.list;
    for (let i = 0; i < L.length; i++) {
      const c = L[i];
      if (!c.alive) continue;
      if (c.delay > 0) { c.delay -= dt; L[n++] = c; continue; }
      c.t += dt;
      if (c.vel) {
        c.vel.y -= 16 * dt; c.pos.addScaledVector(c.vel, dt);
        if (c.spinV) { eu.set(c.spinV.x * dt, c.spinV.y * dt, c.spinV.z * dt); c.quat.multiply(tq.setFromEuler(eu)); }
        if (c.pos.y < c.floor + c.size * 0.3) {
          c.pos.y = c.floor + c.size * 0.3;
          if (c.vel.y < -2) { c.vel.y *= -0.3; c.vel.x *= 0.6; c.vel.z *= 0.6; c.spinV?.multiplyScalar(0.5); } else { c.vel.set(0, 0, 0); c.spinV?.set(0, 0, 0); }
        }
      }
      if (c.t > c.life && c.dying < 0) { if (c.end === 'shatter') { c.shatter(); continue; } c.stop(c.kind === 'shard' ? 0.6 : 1.4); }
      let s = 1, lift = 0;
      if (c.dying >= 0) {
        c.dying += dt; const f = c.dying / c.fade;
        if (f >= 1) { c.alive = false; continue; }
        if (c.kind === 'shard' || c.mode === 'scale') { s = 1 - f * f; c.dissolve = f * 0.6; }
        else if (c.end === 'sink') lift = -f * f; else { c.dissolve = f; lift = -f * 0.25; }
      }
      const g = c.mode === 'none' ? 1 : Math.min(1, c.t / Math.max(c.grow, 1e-3));
      c.k = g;
      // fast eruption with a small settle
      const e = g >= 1 ? 1 : 1 - Math.pow(1 - g, 3) + Math.sin(g * Math.PI) * 0.06;
      tmp2.copy(c.pos);
      if (c.mode === 'rise') { tmp.copy(UP).applyQuaternion(c.quat); tmp2.addScaledVector(tmp, (lift - (1 - e) * 0.9) * c.scale.y); const w = (0.55 + 0.45 * Math.min(1, e)) * s; m4.compose(tmp2, c.quat, tmp.set(c.scale.x * w, c.scale.y * (0.7 + 0.3 * e), c.scale.z * w)); }
      else { const w = Math.max(1e-3, e * s); if (lift) tmp2.y += lift * c.scale.y; m4.compose(tmp2, c.quat, tmp.copy(c.scale).multiplyScalar(w)); }
      L[n] = c;
      n++;
      const j = n - 1; p.mesh.setMatrixAt(j, m4);
      p.a.setXYZW(j, c.seed, c.frost, c.dissolve, c.glow); p.b.setXYZW(j, c.clarity, c.stress, c.dirt, c.thick);
    }
    // delayed pieces occupy slots; compact drawn ones
    L.length = n;
    let d = 0;
    for (let i = 0; i < n; i++) {
      const c = L[i]; if (c.delay > 0) continue;
      if (d !== i) { p.mesh.getMatrixAt(i, m4); p.mesh.setMatrixAt(d, m4); (p.a.array as Float32Array).copyWithin(d * 4, i * 4, i * 4 + 4); (p.b.array as Float32Array).copyWithin(d * 4, i * 4, i * 4 + 4); }
      d++;
    }
    p.mesh.count = d; p.mesh.visible = d > 0;
    if (d) { p.mesh.instanceMatrix.needsUpdate = true; p.a.needsUpdate = true; p.b.needsUpdate = true; }
    return d;
  }

  /** Ballistic ice fragments. */
  shards(p: Vec3, count: number, speed: number, size: number, o: { spread?: number; dir?: Vec3; floor?: number; up?: number; life?: number; kind?: ShapeKind; dirt?: number } = {}) {
    const n = Math.max(1, this.n(count)); const fl = o.floor ?? this.floorAt(p);
    for (let i = 0; i < n; i++) {
      const s = size * (0.35 + Math.pow(Math.random(), 2.5) * 1.5);
      randDir(tmp); const sp = o.spread ?? 0.2;
      const c = this.ice(o.kind ?? 'shard', tmp2.copy(p).addScaledVector(tmp, sp * Math.random()), s, { mode: 'none', life: (o.life ?? 1.8) * rnd(0.6, 1.4), frost: 0.35, clarity: 0.7 });
      if (o.dirt) c.dirt = o.dirt;
      c.floor = fl; c.quat.setFromEuler(eu.set(rnd(0, 6), rnd(0, 6), rnd(0, 6)));
      c.vel = randDir().multiplyScalar(speed * rnd(0.3, 1.1)); c.vel.y = Math.abs(c.vel.y) * 0.8 + (o.up ?? 0.3) * speed;
      if (o.dir) c.vel.multiplyScalar(0.5).addScaledVector(o.dir, speed * rnd(0.5, 1.2));
      c.spinV = randDir().multiplyScalar(rnd(4, 14));
    }
    this.glints(p, count * 1.5, speed * 1.1, o.dir);
  }

  // ------------------------------------------------------------ particles
  emit(e: Emit) { this.spawned++; const k = e.kind ?? 'vapor'; (k === 'vapor' || k === 'wisp' || k === 'dust' ? this.vapor : this.bits).emit(e); }
  /** Cold vapor. */
  mist(p: Vec3, radius: number, count: number, o: { speed?: number; size?: number; life?: number; alpha?: number; dir?: Vec3; rise?: number; kind?: 'vapor' | 'wisp' | 'dust'; floor?: number; tint?: [number, number, number]; flat?: boolean; delay?: number } = {}) {
    const n = this.n(count), fl = o.floor ?? this.floorAt(p), sp = o.speed ?? 1.5, sz = o.size ?? Math.max(0.35, radius * 0.7);
    const [r, g, b] = o.tint ?? [0.93, 0.97, 1.0];
    for (let i = 0; i < n; i++) {
      const a = rnd(0, 6.283), d = Math.sqrt(Math.random()) * radius, cx = Math.cos(a), cz = Math.sin(a);
      const v = sp * rnd(0.5, 1.3); let vx = cx * v, vy = (o.rise ?? 0.3) * rnd(0.3, 1.5), vz = cz * v;
      if (o.dir) { vx = vx * 0.35 + o.dir.x * v; vy = vy * 0.35 + o.dir.y * v + rnd(-0.2, 0.2) * v; vz = vz * 0.35 + o.dir.z * v; }
      const s = sz * rnd(0.7, 1.3);
      this.emit({ kind: o.kind ?? (i % 3 ? 'wisp' : 'vapor'), x: p.x + cx * d, y: Math.max(fl + s * 0.3, p.y + (o.flat ? 0 : rnd(-0.3, 0.5) * radius)), z: p.z + cz * d, vx, vy, vz,
        life: (o.life ?? 2.2) * rnd(0.7, 1.3), size: s * 0.5, size1: s * 1.5, alpha: (o.alpha ?? 0.4) * 0.8 * rnd(0.7, 1.2), drag: 1.8, grav: o.rise !== undefined && o.rise > 1 ? -0.3 : 0.25, floor: fl, r, g, b, turb: 0.6, delay: o.delay });
    }
  }
  /** Low rolling fog that hugs the ground. */
  groundFog(p: Vec3, radius: number, count: number, o: { speed?: number; life?: number; alpha?: number; size?: number } = {}) {
    const n = this.n(count), fl = this.floorAt(p);
    for (let i = 0; i < n; i++) {
      const a = rnd(0, 6.283), d = rnd(0.1, 0.6) * radius, s = (o.size ?? Math.min(6, 0.6 + radius * 0.3)) * rnd(0.7, 1.3), v = (o.speed ?? radius * 1.2) * rnd(0.6, 1.2);
      this.emit({ kind: i % 3 ? 'wisp' : 'vapor', x: p.x + Math.cos(a) * d, y: fl + s * 0.3, z: p.z + Math.sin(a) * d, vx: Math.cos(a) * v, vy: 0.1, vz: Math.sin(a) * v,
        life: (o.life ?? 2.8) * rnd(0.7, 1.3), size: s * 0.6, size1: s * 1.6, alpha: (o.alpha ?? 0.32) * 0.85, drag: 1.6, grav: 0.2, floor: fl, r: 0.92, g: 0.96, b: 1 });
    }
  }
  glints(p: Vec3, count: number, speed: number, dir?: Vec3, spread = 0.3) {
    const n = this.n(count), fl = this.floorAt(p);
    for (let i = 0; i < n; i++) {
      randDir(tmp).multiplyScalar(speed * rnd(0.3, 1)); tmp.y = Math.abs(tmp.y) + speed * 0.2; if (dir) tmp.multiplyScalar(0.5).addScaledVector(dir, speed * rnd(0.5, 1.2));
      const s = rnd(0.012, 0.035) * (1 + speed * 0.06);
      this.emit({ kind: i % 3 ? 'flake' : 'glint', x: p.x + rnd(-spread, spread), y: p.y + rnd(-spread, spread), z: p.z + rnd(-spread, spread), vx: tmp.x, vy: tmp.y, vz: tmp.z, life: rnd(0.5, 1.4), size: s, size1: s * 0.6, alpha: 1, drag: 1.2, grav: 9, floor: fl });
    }
  }
  snow(c: Vec3, radius: number, height: number, count: number, wind?: Vec3, life = 3) {
    const n = this.n(count), fl = this.floorAt(c);
    for (let i = 0; i < n; i++) {
      const a = rnd(0, 6.283), d = Math.sqrt(Math.random()) * radius, s = rnd(0.02, 0.05);
      const wx = (wind?.x ?? 1) * rnd(0.7, 1.3), wz = (wind?.z ?? 0.5) * rnd(0.7, 1.3), wy = -rnd(2, 4.5) + (wind?.y ?? 0);
      const fast = Math.hypot(wx, wz) > 8;
      this.emit({ kind: fast && i % 2 ? 'streak' : 'flake', x: c.x + Math.cos(a) * d, y: c.y + rnd(0, height), z: c.z + Math.sin(a) * d, vx: wx, vy: wy, vz: wz, life: life * rnd(0.6, 1.2), size: fast && i % 2 ? s * 0.5 : s, size1: fast && i % 2 ? s * 0.5 : s, alpha: fast && i % 2 ? 0.35 : 0.9, drag: 0, turb: 3, floor: fl, ...(fast && i % 2 ? this.lit(0.9) : {}) });
    }
  }
  /** Approximate lit white for unlit streak sprites. */
  lit(k = 1) { const a = this.u.uAmb.value as THREE.Color, s = this.u.uSunCol.value as THREE.Color; return { r: (a.r * 1.3 + s.r * 0.2) * k, g: (a.g * 1.3 + s.g * 0.2) * k, b: (a.b * 1.3 + s.b * 0.2) * k }; }

  // ------------------------------------------------------------ decals
  decal(p: Vec3, r: number, o: DecalOpts = {}): Decal {
    // overlapping frost piles up into flat white, so reuse a patch that already covers this spot
    if (!o.normal && !o.along && !o.glow && !o.dirt) for (let i = this.decals.length - 1, n = 0; i >= 0 && n < 40; i--, n++) {
      const q = this.decals[i]; if (q.alive && q.dying < 0 && q.r >= r * 0.8 && q.kind === DK[o.kind ?? 'frost'] && q.pos.distanceToSquared(p) < (q.r * 0.45) ** 2) { q.life = Math.max(q.life, q.t + (o.life ?? 10)); return q; }
    }
    if (!this.slots.length) { const i = this.decals.findIndex((d) => d.life !== Infinity); const [old] = this.decals.splice(Math.max(0, i), 1); old.alive = false; this.slots.push(old.slot); }
    const d = new Decal(); this.spawned++;
    const nrm = o.normal ? tmp.copy(o.normal).normalize() : tmp.copy(UP);
    let kind = o.kind ?? 'frost';
    if (!o.normal && !o.kind && this.ctx.world?.isWater?.(p.x, p.z) && p.y <= this.ctx.world.seaLevel + 0.3) kind = 'sheet';
    d.kind = DK[kind]; d.r = r; d.life = o.life ?? 10; d.grow = o.grow ?? 0.8; d.delay = o.delay ?? 0; d.opacity = o.opacity ?? 1; d.glow = o.glow ?? 0; d.dirt = o.dirt ?? 0;
    d.pos.copy(p).addScaledVector(nrm, kind === 'sheet' ? 0.12 : 0.03 + Math.random() * 0.02);
    tq.setFromUnitVectors(UP, nrm);
    let spin = rnd(0, 6.28);
    if (o.along) { const l = tmp2.copy(o.along).applyQuaternion(tq.clone().invert()); spin = Math.atan2(l.x, l.z); }
    const q = tq.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, spin));
    d.m.compose(d.pos, q, tmp2.set(r, 1, r * (o.stretch ?? 1)));
    d.slot = this.slots.pop()!;
    const H = this.hTex.image.data as Float32Array, base = d.slot * HG * HG; H.fill(0, base, base + HG * HG);
    const W = this.ctx.world, lim = Math.min(8, 0.6 + r * 0.45);
    const uneven = () => { for (let i = 0; i < 4; i++) { const a = i * 1.571 + 0.6; if (Math.abs(W.floorHeight(p.x + Math.cos(a) * r * 0.7, p.z + Math.sin(a) * r * 0.7, p.y + lim) - p.y) > 0.04) return true; } return false; };
    if (!o.normal && kind !== 'sheet' && r > 1.2 && !!W?.floorHeight && uneven()) {
      for (let j = 0; j < HG; j++) for (let i = 0; i < HG; i++) {
        tmp2.set((i / (HG - 1)) * 2 - 1, 0, (j / (HG - 1)) * 2 - 1).applyMatrix4(d.m);
        const w = this.ctx.world; let f = w?.floorHeight ? w.floorHeight(tmp2.x, tmp2.z, p.y + lim) : p.y;
        if (!Number.isFinite(f) || Math.abs(f - p.y) > lim) f = w?.groundHeight?.(tmp2.x, tmp2.z) ?? p.y;
        H[base + j * HG + i] = Math.abs(f - p.y) > lim * 1.5 || !Number.isFinite(f) ? 0 : f - p.y;
      }
      d.m.elements[13] += Math.min(0.12, r * 0.008);
    }
    this.hTex.needsUpdate = true;
    this.decals.push(d); return d;
  }
  private stepDecals(dt: number) {
    let n = 0, k = 0;
    for (const d of this.decals) {
      if (!d.alive) { this.slots.push(d.slot); continue; }
      if (d.delay > 0) { d.delay -= dt; this.decals[n++] = d; continue; }
      d.t += dt;
      if (d.t > d.life) d.stop(2.5);
      let f = 0; if (d.dying >= 0) { d.dying += dt; f = d.dying / d.fade; if (f >= 1) { d.alive = false; this.slots.push(d.slot); continue; } }
      const g = Math.min(1, d.t / d.grow);
      this.dMesh.setMatrixAt(k, d.m); this.dA.setXYZW(k, d.slot, 1 - (1 - g) * (1 - g), f, d.glow); this.dB.setXYZW(k, d.kind, d.r, d.opacity, d.dirt);
      this.decals[n++] = d; k++;
    }
    this.decals.length = n; this.dMesh.count = k; this.dMesh.visible = k > 0;
    if (k) { this.dMesh.instanceMatrix.needsUpdate = true; this.dA.needsUpdate = true; this.dB.needsUpdate = true; }
  }

  // ------------------------------------------------------------ rime on other objects
  /** Grow a frost coat over an object's meshes. */
  coat(obj: THREE.Object3D, height: number, o: { grow?: number; life?: number; max?: number; opacity?: number } = {}): Handle & { amount: number } {
    const mat = coatMaterial(this.u); mat.userData.coatA.value = o.opacity ?? 0.85; const u = mat.userData.coat as THREE.Vector4; const made: THREE.Mesh[] = [];
    const src: THREE.Mesh[] = [];
    obj.traverse((c) => { const m = c as THREE.Mesh; if (m.isMesh && !(m as any).isInstancedMesh && m.visible && !m.userData.iceCoat && src.length < 8) { const mm = m.material as THREE.Material; if (mm && !Array.isArray(mm) && !mm.transparent) src.push(m); } });
    const ws = obj.getWorldScale(V());
    for (const m of src) {
      let c: THREE.Mesh; const sk = m as THREE.SkinnedMesh;
      if (sk.isSkinnedMesh) { const s = new THREE.SkinnedMesh(sk.geometry, mat); s.bind(sk.skeleton, sk.bindMatrix); s.bindMode = sk.bindMode; c = s; }
      else c = new THREE.Mesh(m.geometry, mat);
      c.userData.iceCoat = true; c.frustumCulled = false; c.renderOrder = -2; c.receiveShadow = true;
      m.add(c); made.push(c);
      m.getWorldScale(ws);
    }
    u.w = 0.012 / Math.max(1e-4, ws.x); u.z = height;
    this.spawned++;
    let target = o.max ?? 1, out = false; const grow = o.grow ?? 0.6, life = o.life ?? Infinity;
    const wp = V();
    const h = { alive: true, amount: 0, stop: (f = 0.6) => { out = true; target = 0; rate = 1 / Math.max(0.01, f); } };
    let rate = 1 / grow;
    this.coats.add(h);
    this.run((dt, t) => {
      if (t > life && !out) h.stop(1);
      h.amount += Math.sign(target - h.amount) * Math.min(Math.abs(target - h.amount), dt * rate);
      u.x = h.amount; u.y = obj.getWorldPosition(wp).y;
      if ((out && h.amount <= 0) || !h.alive) { h.alive = false; made.forEach((c) => c.removeFromParent()); mat.dispose(); this.coats.delete(h); return false; }
    });
    return h;
  }

  // ------------------------------------------------------------ arcs (synergies)
  arc(a: Vec3, b: Vec3, o: { life?: number; w?: number; color?: THREE.ColorRepresentation; jag?: number; power?: number } = {}) {
    if (this.arcs.length > 60) this.arcs.shift();
    const n = Math.max(4, Math.min(24, Math.ceil(a.distanceTo(b) / 0.8)));
    const arc: Arc = { pts: new Float32Array((n + 1) * 3), n, t: 0, life: o.life ?? 0.25, w: o.w ?? 0.25, c: new THREE.Color(o.color ?? 0x6aa0ff).multiplyScalar((o.power ?? 4) * this.exposure), a: a.clone(), b: b.clone(), jag: o.jag ?? 0.12, next: 0 };
    this.arcs.push(arc); this.spawned++;
  }
  private stepArcs(dt: number) {
    this.arcs = this.arcs.filter((r) => (r.t += dt) < r.life);
    for (const r of this.arcs) {
      if ((r.next -= dt) <= 0) {
        r.next = 0.05; const len = r.a.distanceTo(r.b); let ox = 0, oy = 0, oz = 0;
        for (let i = 0; i <= r.n; i++) {
          const t = i / r.n, env = Math.sin(t * Math.PI) * len * r.jag;
          ox = ox * 0.6 + rnd(-1, 1) * 0.6; oy = oy * 0.6 + rnd(-1, 1) * 0.6; oz = oz * 0.6 + rnd(-1, 1) * 0.6;
          tmp.lerpVectors(r.a, r.b, t); r.pts[i * 3] = tmp.x + ox * env; r.pts[i * 3 + 1] = tmp.y + oy * env; r.pts[i * 3 + 2] = tmp.z + oz * env;
        }
      }
      const al = (1 - r.t / r.life) * rnd(0.6, 1), P = r.pts;
      for (let i = 0; i < r.n; i++) this.rib.seg(P[i * 3], P[i * 3 + 1], P[i * 3 + 2], P[i * 3 + 3], P[i * 3 + 4], P[i * 3 + 5], r.w, r.w, r.c, al, al);
    }
  }

  // ------------------------------------------------------------ feedback
  glow(p: Vec3, c: THREE.ColorRepresentation, i = 1.5, range = 10, life = 0.4) { const q = p.clone(); q.y = Math.max(q.y, this.floorAt(p) + 1.5); return this.ctx.render?.light?.(q, c, Math.min(4, i), Math.min(40, range), life); }
  get sfx(): ScreenFx | null { return this.quiet ? null : this.ctx.render?.fx ?? null; }
  shake(a: number, d = 0.3) { if (!this.quiet) this.ctx.cam?.shake(Math.min(1, a), d); }
  private sndT: Record<string, number> = {};
  sound(name: string, at?: Vec3, volume = 1, pitch = 1) {
    if (this.quiet || (this.sndT[name] ?? -1) > this.time) return;
    this.sndT[name] = this.time + 0.06; this.ctx.audio?.play(name, { at, volume, pitch });
  }

  clear() {
    for (const ps of this.pools.values()) for (const p of ps) { p.list.forEach((c) => (c.alive = false)); p.list.length = 0; }
    this.decals.forEach((d) => { d.alive = false; this.slots.push(d.slot); }); this.decals = [];
    this.coats.forEach((c) => (c.alive = false));
    this.update(0); this.ticks = []; this.arcs = []; this.vapor.clear(); this.bits.clear(); this.sndT = {};
    this.update(0);
  }
}
const tmpC = new THREE.Color();
const HG = 7;

const registry = new WeakMap<GameContext, Fx>();
export function getFx(ctx: GameContext): Fx { let f = registry.get(ctx); if (!f) { f = new Fx(ctx); registry.set(ctx, f); } return f; }
