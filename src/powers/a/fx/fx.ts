import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { Particles, P, type Emit } from './particles';
import { geos } from './geo';
import { decalMaterial, ribbonMaterial, vaporMaterial } from './shaders';
import { surfaceMat, syncFill } from './assets';
import { env, syncEnv } from './env';
import { Physical, VAPOR } from './physical';

export type Col = THREE.ColorRepresentation;
/** phys: grounded force only (dust, debris, refraction), no emissive glow. */
export interface Pal { c: number; c2: number; dust: number; glow: number; phys?: boolean }
export const PAL = {
  strength: { c: 0xc8b8a0, c2: 0xf0ebe4, dust: 0x7a7066, glow: 0xffc890, phys: true },
  flight: { c: 0xc4d4e0, c2: 0xf4f8fb, dust: 0x8a847c, glow: 0xdde8f0, phys: true },
  earth: { c: 0xb09a80, c2: 0xe0d4c4, dust: 0x7d6650, glow: 0xff8c2a, phys: true },
  fire: { c: 0xff4a10, c2: 0xffc860, dust: 0x2e2826, glow: 0xff5a14 },
  ice: { c: 0x70d8ff, c2: 0xf0fcff, dust: 0xcfe6f2, glow: 0x60c8ff },
  storm: { c: 0x8c9cff, c2: 0xe8ecff, dust: 0x4a5060, glow: 0xa0b0ff },
  gamma: { c: 0x50ff20, c2: 0xd0ffb0, dust: 0x4a5040, glow: 0x60ff30 },
  energy: { c: 0xff8a30, c2: 0xffe0b0, dust: 0x6a5a50, glow: 0xff9a40 },
} satisfies Record<string, Pal>;

/** Global HDR gain for additive effects. */
const GAIN = 0.5;
const UP = new THREE.Vector3(0, 1, 0);
const rnd = Math.random, rr = (a: number, b: number) => a + (b - a) * rnd();
const tmpC = new THREE.Color(), tv = new THREE.Vector3(), tv2 = new THREE.Vector3(), tv3 = new THREE.Vector3();
const easeOut = (t: number) => 1 - Math.pow(1 - t, 3);
const easeBack = (t: number) => { const c = 1.9; return 1 + (c + 1) * Math.pow(t - 1, 3) + c * Math.pow(t - 1, 2); };

export interface Burst {
  n?: number; kind?: number; col?: Col; i?: number; a?: number;
  speed?: number | [number, number]; life?: number | [number, number]; size?: number | [number, number]; grow?: number;
  drag?: number; grav?: number; r?: number; flat?: boolean; up?: number; dir?: Vec3; spread?: number; stretch?: number;
  delay?: number; smoke?: boolean; vel?: Vec3; ring?: boolean; inward?: boolean;
}
const pick = (v: number | [number, number] | undefined, d: number) => v === undefined ? d : typeof v === 'number' ? v * rr(0.75, 1.25) : rr(v[0], v[1]);

interface Item { t: number; life: number; tick: (u: number, dt: number, t: number) => void; end?: () => void }
export class Trail {
  pts: THREE.Vector3[] = []; ages: number[] = [];
  geo = new THREE.BufferGeometry(); mesh: THREE.Mesh; mat: THREE.ShaderMaterial;
  pos: Float32Array; al: Float32Array; alive = true; head = new THREE.Vector3(); has = false;
  constructor(public fx: Fx, col: Col, public width: number, public life: number, i = 3, public max = 40, public vapor = false) {
    this.pos = new Float32Array(max * 6); this.al = new Float32Array(max * 2);
    const uv = new Float32Array(max * 4), idx: number[] = [];
    for (let j = 0; j < max; j++) {
      uv.set([0, j / max, 1, j / max], j * 4);
      if (j < max - 1) idx.push(j * 2, j * 2 + 1, j * 2 + 2, j * 2 + 1, j * 2 + 3, j * 2 + 2);
    }
    this.geo.setAttribute('position', new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('alpha', new THREE.BufferAttribute(this.al, 1).setUsage(THREE.DynamicDrawUsage));
    this.geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); this.geo.setIndex(idx);
    if (vapor) { this.mat = vaporMaterial(); this.mat.uniforms.uC.value.set(col); this.mat.uniforms.uA.value = i; }
    else { this.mat = ribbonMaterial(false); this.mat.uniforms.uC.value.set(col).multiplyScalar(i * GAIN); }
    this.mesh = new THREE.Mesh(this.geo, this.mat); this.mesh.frustumCulled = false; this.mesh.renderOrder = 18;
    fx.root.add(this.mesh); fx.trails.push(this);
  }
  push(p: Vec3) {
    this.head.copy(p); this.has = true;
    if (!this.pts.length) { this.pts.unshift(p.clone(), p.clone()); this.ages.unshift(0, 0); return this; }
    this.pts[0].copy(p); this.ages[0] = 0;
    if (this.pts[1].distanceToSquared(p) > 0.04 || this.ages[1] > this.life / (this.max - 4)) {
      const v = this.pts.length >= this.max ? (this.ages.pop(), this.pts.pop()!) : new THREE.Vector3();
      this.pts.unshift(v.copy(p)); this.ages.unshift(0);
    }
    return this;
  }
  end() { this.alive = false; }
  update(dt: number, cam: Vec3) {
    for (let j = 0; j < this.ages.length; j++) this.ages[j] += dt;
    while (this.ages.length > 2 && this.ages[this.ages.length - 1] > this.life) { this.ages.pop(); this.pts.pop(); }
    if (!this.alive && (!this.ages.length || this.ages[0] > this.life)) { this.dispose(); return false; }
    const n = this.pts.length;
    for (let j = 0; j < n; j++) {
      const p = this.pts[j], q = this.pts[Math.min(n - 1, j + 1)], o = this.pts[Math.max(0, j - 1)];
      tv.subVectors(o, q); tv2.subVectors(cam, p); tv3.crossVectors(tv, tv2).normalize();
      const f = Math.max(0, 1 - this.ages[j] / this.life), w = this.width * (this.vapor ? 0.6 + (1 - f) * 1.2 : 0.25 + 0.75 * f);
      this.pos.set([p.x + tv3.x * w, p.y + tv3.y * w, p.z + tv3.z * w, p.x - tv3.x * w, p.y - tv3.y * w, p.z - tv3.z * w], j * 6);
      this.al[j * 2] = this.al[j * 2 + 1] = j === n - 1 || (this.vapor && j === 0) ? 0 : f;
    }
    this.geo.setDrawRange(0, Math.max(0, n - 1) * 6);
    this.geo.attributes.position.needsUpdate = true; this.geo.attributes.alpha.needsUpdate = true;
    this.mat.uniforms.uTime.value = this.fx.time;
    return true;
  }
  dispose() { this.fx.root.remove(this.mesh); this.geo.dispose(); this.mat.dispose(); }
}

export class Fx {
  root = new THREE.Group();
  add: Particles; smoke: Particles; phys: Physical;
  time = 0; q: number;
  items: Item[] = []; trails: Trail[] = []; hooks: (() => void)[] = [];
  private mats = new Map<string, THREE.Material>();
  private e: Emit = { x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, life: 1, s0: 1, s1: 1, r: 1, g: 1, b: 1, a: 1, drag: 0, grav: 0, kind: 0, stretch: 0, delay: 0 };
  private lastCtx = -1;
  decals: Item[] = [];
  /** Suppresses camera/screen feedback (previews). */
  quiet = false;
  lightScale = 1;

  constructor(public ctx: GameContext) {
    this.q = { low: 0.35, medium: 0.6, high: 1, ultra: 1.4 }[ctx.quality] ?? 1;
    this.root.name = 'powersA.fx';
    this.add = new Particles(Math.floor(9000 * Math.max(0.4, this.q)), true);
    this.smoke = new Particles(Math.floor(2600 * Math.max(0.4, this.q)), false);
    this.root.add(this.add.mesh, this.smoke.mesh);
    this.phys = new Physical(this);
    // Fallback clock in case no runtime is ticking us.
    this.phys.smoke.mesh.onBeforeRender = () => { if (this.ctx.time - this.lastCtx > 0.25 && this.lastCtx >= 0) this.sync(); };
    ctx.scene.add(this.root);
  }

  /** Advance to ctx.time once per frame, however many callers. */
  sync() {
    const t = this.ctx.time;
    if (this.lastCtx < 0) { this.lastCtx = t; return; }
    const dt = t - this.lastCtx;
    if (dt <= 0) { if (dt < 0) this.lastCtx = t; return; }
    this.lastCtx = t;
    this.update(Math.min(dt, 0.1));
  }

  update(dt: number) {
    this.time += dt;
    for (const h of this.hooks) h();
    syncEnv(this.ctx); syncFill();
    (this.smoke.uniforms.uLight.value as THREE.Color).copy(env.uSunC.value).multiplyScalar(0.5).add(env.uSky.value);
    for (let i = this.items.length - 1; i >= 0; i--) {
      const it = this.items[i];
      it.t += dt;
      if (it.t < 0) continue;
      const u = it.life === Infinity ? 0 : Math.min(1, it.t / it.life);
      it.tick(u, dt, it.t);
      if (it.t >= it.life) { const k = this.items.indexOf(it); if (k >= 0) this.items.splice(k, 1); it.end?.(); }
    }
    const cam = this.ctx.camera.getWorldPosition(new THREE.Vector3());
    this.trails = this.trails.filter((t) => t.update(dt, cam));
    this.phys.update(dt, cam);
    this.add.flush(this.time); this.smoke.flush(this.time);
  }

  anim(life: number, tick: Item['tick'], end?: () => void, delay = 0): Item {
    const it = { t: -delay, life, tick, end }; this.items.push(it); return it;
  }
  kill(it: Item) { const k = this.items.indexOf(it); if (k >= 0) { this.items.splice(k, 1); it.end?.(); } }

  clear() {
    for (const it of [...this.items]) this.kill(it);
    for (const t of this.trails) t.dispose();
    this.trails = []; this.add.clear(); this.smoke.clear();
    this.phys.clear();
  }

  n(count: number) { const v = count * this.q; return Math.floor(v) + (rnd() < v % 1 ? 1 : 0); }

  // ---------- particles ----------
  burst(at: Vec3, o: Burst) {
    const kind = o.kind ?? (o.smoke ? P.SMOKE : P.GLOW);
    if (o.smoke && kind === P.SMOKE) { this.puffs(at, o); return; }
    const sys = o.smoke ? this.smoke : this.add;
    const count = o.n === 1 ? 1 : this.n(o.n ?? 10);
    tmpC.set(o.col ?? 0xffffff).multiplyScalar(o.smoke ? (o.i ?? 1) : (o.i ?? 3) * GAIN);
    const e = this.e;
    e.r = tmpC.r; e.g = tmpC.g; e.b = tmpC.b; e.a = o.a ?? 1; e.kind = kind;
    e.drag = o.drag ?? 2; e.grav = o.grav ?? 0; e.stretch = o.stretch ?? 0.04;
    for (let i = 0; i < count; i++) {
      let x: number, y: number, z: number;
      if (o.dir) {
        const s = o.spread ?? 0.5;
        tv.set(o.dir.x + rr(-s, s), o.dir.y + rr(-s, s), o.dir.z + rr(-s, s)).normalize(); x = tv.x; y = tv.y; z = tv.z;
      } else {
        const a = o.ring ? (i / count) * Math.PI * 2 + rr(-0.1, 0.1) : rnd() * Math.PI * 2;
        y = o.flat || o.ring ? rr(0, 0.15) : rr(-1, 1);
        const s = Math.sqrt(1 - y * y); x = Math.cos(a) * s; z = Math.sin(a) * s;
      }
      const r = o.r ? (o.ring || o.inward ? o.r : o.r * Math.cbrt(rnd())) : 0;
      e.x = at.x + x * r; e.y = at.y + y * r; e.z = at.z + z * r;
      const sp = pick(o.speed, 5) * (o.inward ? -1 : 1);
      e.vx = x * sp + (o.vel?.x ?? 0); e.vy = y * sp + (o.up ?? 0) * rr(0.6, 1.3) + (o.vel?.y ?? 0); e.vz = z * sp + (o.vel?.z ?? 0);
      e.life = pick(o.life, 0.6); e.s0 = pick(o.size, 0.3); e.s1 = e.s0 * (o.grow ?? 0.3);
      e.delay = o.delay ? rnd() * o.delay : 0;
      sys.emit(e);
    }
  }
  private puffs(at: Vec3, o: Burst) {
    const count = o.n === 1 ? 1 : Math.max(o.n && o.n >= 1 ? 1 : 0, this.n((o.n ?? 10) * 0.8));
    const c = new THREE.Color(o.col ?? 0x8a8078).multiplyScalar(1.3), fl = this.floorAt(at);
    for (let i = 0; i < count; i++) {
      const d = new THREE.Vector3();
      if (o.dir) { const s = o.spread ?? 0.5; d.set(o.dir.x + rr(-s, s), o.dir.y + rr(-s, s), o.dir.z + rr(-s, s)).normalize(); }
      else { const a = rnd() * 6.283, y = o.flat || o.ring ? rr(0, 0.15) : rr(-1, 1), s = Math.sqrt(1 - y * y); d.set(Math.cos(a) * s, y, Math.sin(a) * s); }
      const r = (o.r ?? 0) * (o.ring ? 1 : rnd()), sp = pick(o.speed, 5), s0 = pick(o.size, 0.5), v = rr(0.85, 1.1);
      this.phys.smoke.emit({ x: at.x + d.x * r, y: at.y + d.y * r, z: at.z + d.z * r, vx: d.x * sp + (o.vel?.x ?? 0), vy: d.y * sp + (o.up ?? 0) * rr(0.6, 1.3) + (o.vel?.y ?? 0), vz: d.z * sp + (o.vel?.z ?? 0),
        life: pick(o.life, 1.5) * 1.3, s0: s0 * 0.8, s1: s0 * (o.grow ?? 2) * 1.1, r: c.r * v, g: c.g * v, b: c.b * v, a: Math.min(1, (o.a ?? 0.6) * 1.3), drag: o.drag ?? 2.5, rise: o.grav ? -o.grav * 0.6 : 0.4, floor: fl, delay: o.delay ? rnd() * o.delay : 0 });
    }
  }
  one(at: Vec3, kind: number, col: Col, size: number, life: number, i = 3, grow = 1.3, a = 1) {
    this.burst(at, { n: 1, kind, col, size: [size, size], life: [life, life], i, grow, speed: [0, 0], a });
  }
  sparks(at: Vec3, col: Col, n = 20, speed = 14, dir?: Vec3, size = 0.05) {
    this.burst(at, { n, kind: P.STREAK, col, i: 5, speed: [speed * 0.4, speed * 1.3], life: [0.25, 0.7], size, grow: 0.4, drag: 2.5, grav: 14, dir, spread: 0.7, stretch: 0.05 });
  }
  dust(at: Vec3, r: number, n = 14, _col?: Col, a = 0.55) { this.phys.dustRing(at, r, n, { a: Math.min(0.9, a * 1.3) }); }

  // ---------- decals ----------
  decal(at: Vec3, r: number, o: { col?: Col; heat?: number; life?: number; mode?: number } = {}) {
    const max = Math.floor(20 * Math.max(0.5, this.q));
    if (this.decals.length >= max) this.kill(this.decals[0]);
    const d = this.phys.drape(at, r, 0.06), mesh = new THREE.Mesh(d.geo, decalMaterial());
    const u = mesh.material.uniforms;
    u.uC.value.set(o.col ?? 0xff7020).multiplyScalar(4);
    u.uK.value = o.heat ?? 0.6; u.uMode.value = o.mode ?? 1; u.uSeed.value = rnd() * 5;
    mesh.position.copy(at); mesh.position.y += 0.05 + rnd() * 0.03;
    mesh.rotateY(d.rot); mesh.scale.setScalar(d.scale); mesh.renderOrder = 5;
    this.root.add(mesh);
    const it = this.anim(o.life ?? 7, (t, _dt, s) => { u.uT.value = t; u.uTime.value = s; }, () => {
      this.root.remove(mesh); mesh.material.dispose(); this.phys.dropDrape(d.geo); this.decals.splice(this.decals.indexOf(it), 1);
    });
    this.decals.push(it);
    return it;
  }

  // ---------- lightning ----------
  bolt(a: Vec3, b: Vec3, col: Col, o: { width?: number; life?: number; jag?: number; branches?: number; i?: number } = {}) {
    const len = a.distanceTo(b); if (len < 0.05) return;
    const width = (o.width ?? Math.min(0.6, 0.08 + len * 0.02)) * 2.6, jag = o.jag ?? 0.1;
    const segs: { pts: THREE.Vector3[]; w: number; al: number }[] = [];
    const path = (s: Vec3, e: Vec3, depth: number, w: number, al: number) => {
      let pts = [s.clone(), e.clone()]; let amp = s.distanceTo(e) * jag;
      for (let d = 0; d < depth; d++) {
        const nx = [pts[0]];
        for (let i = 0; i < pts.length - 1; i++) nx.push(pts[i].clone().lerp(pts[i + 1], rr(0.4, 0.6)).add(tv.set(rr(-amp, amp), rr(-amp, amp) * 0.5, rr(-amp, amp))), pts[i + 1]);
        pts = nx; amp *= 0.56;
      }
      segs.push({ pts, w, al }); return pts;
    };
    const main = path(a, b, len > 20 ? 7 : 5, 1, 1), dir = b.clone().sub(a).normalize();
    const nb = this.n(o.branches ?? 2);
    for (let i = 0; i < nb; i++) {
      const s = main[Math.floor(rr(0.05, 0.75) * main.length)];
      const d = dir.clone().add(tv.set(rr(-1, 1), rr(-0.3, 0.5), rr(-1, 1))).normalize().multiplyScalar(len * rr(0.12, 0.35));
      const br = path(s, s.clone().add(d), 5, 0.45, 0.55);
      if (len > 20 && i % 2 === 0) { const s2 = br[12]; path(s2, s2.clone().add(d.clone().multiplyScalar(0.4).add(tv.set(rr(-1, 1), 0, rr(-1, 1)).multiplyScalar(len * 0.08))), 4, 0.3, 0.35); }
    }
    const cam = this.ctx.camera.position;
    const pos: number[] = [], uv: number[] = [], al: number[] = [], idx: number[] = [];
    segs.forEach(({ pts, w, al: A }, si) => {
      const base = pos.length / 3;
      pts.forEach((p, j) => {
        const t = j / (pts.length - 1);
        tv.subVectors(pts[Math.min(pts.length - 1, j + 1)], pts[Math.max(0, j - 1)]);
        // keep distant bolts at least a few pixels wide
        const dist = tv2.subVectors(cam, p).length();
        tv3.crossVectors(tv, tv2).normalize().multiplyScalar(Math.max(width, dist * 0.012) * w * (si ? 1 - t * 0.7 : 1));
        pos.push(p.x + tv3.x, p.y + tv3.y, p.z + tv3.z, p.x - tv3.x, p.y - tv3.y, p.z - tv3.z);
        const k = si ? A * (1 - t * 0.8) : A;
        uv.push(0, t, 1, t); al.push(k, k);
        if (j < pts.length - 1) { const q = base + j * 2; idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
      });
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('alpha', new THREE.Float32BufferAttribute(al, 1)); g.setIndex(idx);
    const m = ribbonMaterial(true); m.uniforms.uC.value.set(col).multiplyScalar((o.i ?? 4) * 0.6);
    const mesh = new THREE.Mesh(g, m); mesh.frustumCulled = false; mesh.renderOrder = 19; this.root.add(mesh);
    // return strokes: a few sharp pulses along the same channel
    this.anim(o.life ?? 0.25, (t) => { const pulse = Math.exp(-((t * 3) % 1) * 4); m.uniforms.uA.value = (0.25 + pulse) * (1 - t * t); }, () => { this.root.remove(mesh); g.dispose(); m.dispose(); });
  }
  vaporTrail(width = 0.15, life = 0.6, a = 0.45) { return new Trail(this, 0xdde3e8, width, life, a, 48, true); }
  trail(col: Col, width = 0.3, life = 0.4, i = 3) { return new Trail(this, col, width, life, i); }

  // ---------- debris ----------
  floorAt(p: Vec3) { return this.ctx.world ? this.ctx.world.floorHeight(p.x, p.z, p.y + 1) : p.y; }
  debris(at: Vec3, n: number, speed = 10, size = 0.25, o: { col?: Col; dir?: Vec3; r?: number; up?: number } = {}) { this.phys.chunks(at, n * 1.5, speed, size * 0.8, o); }

  // ---------- rock constructs ----------
  rockMat(tint: number = 0xffffff): THREE.Material { return surfaceMat('rock', tint, { vc: true }); }
  crystalMat(col: number) {
    const key = `c${col}`;
    let m = this.mats.get(key);
    if (!m) { const c = surfaceMat('ice', col, { vc: true }).clone(); c.roughness = 0.35; c.emissive.set(col); c.emissiveIntensity = 0.08; this.mats.set(key, (m = c)); }
    return m;
  }
  mesh(geo: THREE.BufferGeometry, mat: THREE.Material = this.rockMat()) {
    const m = new THREE.Mesh(geo, mat); m.castShadow = this.q >= 0.6; m.receiveShadow = true; return m;
  }
  /** A spike or crystal that erupts from the ground, holds, then sinks. */
  erupt(at: Vec3, w: number, h: number, o: { kind?: 'spike' | 'crystal'; life?: number; mat?: THREE.Material; tilt?: Vec3; delay?: number } = {}) {
    const G = geos();
    const m = this.mesh(o.kind === 'crystal' ? G.crystal : G.spikes[(rnd() * 2) | 0], o.mat);
    const pivot = new THREE.Group(); pivot.position.copy(at); pivot.add(m);
    if (o.tilt) pivot.quaternion.setFromUnitVectors(UP, tv.copy(UP).add(o.tilt).normalize());
    m.rotation.y = rnd() * 6.28; m.scale.set(w, h, w);
    const life = o.life ?? 2.2;
    pivot.visible = false; this.root.add(pivot);
    return this.anim(life, (_u, _dt, t) => {
      pivot.visible = true;
      const inn = easeBack(Math.min(1, t / 0.16)), out = Math.max(0, (t - (life - 0.5)) / 0.5);
      m.position.y = -h * 0.04 - (1 - inn) * h * 1.05 - out * out * h * 1.1;
    }, () => { this.root.remove(pivot); }, o.delay ?? 0);
  }

  // ---------- feedback ----------
  light(at: Vec3, col: Col, intensity: number, range: number, dur: number) {
    if (!this.ctx.render?.light) return null;
    // The engine's useful intensity range is 0.5-4 and wide lights flood the street.
    const p = at.clone(); p.y = Math.max(p.y, this.floorAt(p) + 1.5);
    return this.ctx.render.light(p, col, Math.min(4, intensity * this.lightScale), Math.min(45, range), dur);
  }
  shake(k: number, d = 0.3) { if (!this.quiet) this.ctx.cam?.shake(Math.min(1, k), d); }
  sfx(name: string, at?: Vec3, volume = 1, pitch = 1) { if (!this.quiet) this.ctx.audio?.play(name, { at, volume, pitch }); }
  get screen() { return this.quiet ? null : this.ctx.render?.fx; }
  wave(at: Vec3, k: number, d: number, r: number) { this.screen?.shockwave(at, Math.min(0.5, k), d, r); }

  // ---------- composite recipes ----------
  /** Melee/projectile impact. m = mastery 0..1, s = scale. */
  impact(at: Vec3, dir: Vec3, pal: Pal, s = 1, m = 0) {
    const k = s * (0.7 + m * 1.1);
    this.phys.strike(at, dir, s, m);
    if (pal.phys) return;
    if (pal === PAL.fire) this.phys.flip.play('fireball', at, 1.2 * k, { life: 0.4, grow: 1.5, i: 1.8 });
    else this.one(at, P.GLOW, pal.c, 1.2 * k, 0.2, 2.5, 1.3);
    this.sparks(at, pal.c, 12 + m * 20 * s, 10 + 8 * k, dir, 0.02 + 0.01 * k);
    this.light(at, pal.glow, 1.2 * k, 8 + 4 * k, 0.2);
  }
  /** Ground slam. r in meters. */
  quake(at: Vec3, r: number, pal: Pal, m = 0.5, o: { rim?: boolean; silent?: boolean; power?: number; blast?: boolean } = {}) {
    const g = at.clone(); g.y = this.floorAt(at);
    this.phys.slam(g, r, m, { crater: o.rim, dust: o.blast ? 0.35 : 1 });
    const pw = o.power ?? Math.min(1, 0.2 + r / 20);
    if (!pal.phys) {
      this.decal(g, r * 0.8, { col: pal.glow, heat: 0.5 + m * 0.6, life: 5 + r * 0.3, mode: pal === PAL.ice ? 2 : 1 });
      this.light(g.clone().setY(g.y + 3), pal.glow, 2 + r * 0.08, r * 1.8 + 8, 0.8);
      this.burst(g, { n: 20 + r * 3, kind: P.STREAK, col: pal.c, i: 5, flat: true, up: 8 + r, speed: 6 + r, size: 0.03, life: [0.4, 1], grav: 20, drag: 1, r: r * 0.3 });
      if (o.blast) this.phys.cataclysm(g, r * 0.6);
      else if (pal === PAL.fire) this.phys.fireball(g.clone().setY(g.y + r * 0.2), r * 0.6);
      else { this.one(g.clone().setY(g.y + 1), P.GLOW, pal.c, r * 0.7, 0.35, 2.5); this.phys.dustRing(g, r * 0.7, 8 + r * 0.6, { c: new THREE.Color(pal.c).lerp(this.phys.dust, pal === PAL.ice ? 0 : 0.6), a: 0.3, life: 1.6 }); }
    }
    this.shake(pw, 0.25 + pw * 0.6);
    this.wave(g, pw * 0.45, 0.45, r * 1.5);
    if (r > 10) this.screen?.hitStop(0.04 + pw * 0.05);
    if (!o.silent) this.sfx(r > 14 ? 'explosion.large' : r > 6 ? 'impact.heavy' : 'impact.medium', g, 0.6 + pw * 0.4);
  }
  explosion(at: Vec3, r: number, pal: Pal = PAL.fire, smoke = true) {
    if (pal === PAL.fire) this.phys.fireball(at, r, { smoke });
    else {
      this.one(at, P.GLOW, pal.c, r * 1.3, 0.35, 3);
      this.sparks(at, pal.c, 20 + r * 4, 12 + r * 3, undefined, 0.03);
      this.phys.pressure(at, r * 1.6, { k: 1.2 });
      this.phys.dustBurst(at, r * 0.6, 8 + r, { c: new THREE.Color(pal.c).lerp(this.phys.dust, 0.6), a: 0.35, speed: r * 3, life: 1.4 });
    }
    this.light(at, pal.glow, 2 + r * 0.25, r * 3 + 10, 0.9);
    this.shake(Math.min(1, 0.15 + r / 15), 0.4);
    this.wave(at, r / 20, 0.45, r * 2);
    this.sfx(r > 7 ? 'explosion.large' : 'explosion.small', at);
  }
  /** Condensation cloud and pressure front for breaking the sound barrier. */
  sonicBoom(at: Vec3, dir: Vec3, r: number, pal: Pal) {
    const c = pal.phys ? VAPOR : new THREE.Color(pal.c2);
    this.phys.vaporCone(at.clone().addScaledVector(dir, -r * 0.3), dir, r * 0.7, { c, life: 0.6, a: 0.75 });
    this.phys.vaporRing(at, dir, r, { n: 36, a: 0.28, life: 0.8, c });
    this.phys.pressure(at, r * 1.8, { k: 1.6, life: 0.5 });
    this.phys.airStreaks(at, dir.clone().negate(), 40, r * 8, { spread: 0.6, r: r * 0.3 });
    this.wave(at, 0.45, 0.5, r * 3); this.screen?.chromatic(0.3, 0.3);
    if (!this.quiet) this.ctx.cam?.fovKick(12, 0.6);
    this.shake(0.4, 0.4); this.sfx('thunder', at, 0.8, 1.3);
  }
}

const registry = new WeakMap<object, Fx>();
/** Tick effects that already exist; never creates them. */
export function tickFx(ctx: GameContext) { registry.get(ctx)?.sync(); }
export function getFx(ctx: GameContext): Fx {
  let fx = registry.get(ctx);
  if (!fx) { fx = new Fx(ctx); registry.set(ctx, fx); }
  if (fx.root.parent !== ctx.scene) ctx.scene.add(fx.root);
  return fx;
}
export { P, UP, rr, easeOut, easeBack };
