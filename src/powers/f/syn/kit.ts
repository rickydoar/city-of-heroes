import * as THREE from 'three';
import type { GameContext, Vec3 } from '@/contracts';
import { loading } from '../vfx/assets';
import { genBolt, type BoltPath } from '../vfx/ribbons';
import { VERT, blend } from './glsl';
import { RIB, Ribbons, type RibStyle } from './ribbons';
import { SHADERS } from './shaders';
import { Solids, type Look, type Solid, type SolidKind } from './solids';
import { Sprites, type Spr, type SprKind, type SprOpts } from './sprites';

export type { Spr, SprOpts, Solid };
export type C = THREE.ColorRepresentation;
export const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export const UP = V(0, 1, 0);
export const TAU = Math.PI * 2;
export const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
export const sat = (t: number) => Math.min(1, Math.max(0, t));
export const out3 = (t: number) => 1 - Math.pow(1 - sat(t), 3);
export const smooth = (a: number, b: number, t: number) => { const x = sat((t - a) / (b - a)); return x * x * (3 - 2 * x); };
export const up = (p: Vec3, y: number) => V(p.x, p.y + y, p.z);
export const ring = (c: Vec3, a: number, r: number, y = 0) => V(c.x + Math.cos(a) * r, c.y + y, c.z + Math.sin(a) * r);
export const polar = (a: number, r = 1, y = 0) => V(Math.cos(a) * r, y, Math.sin(a) * r);
export function rdir(o = V()) { const z = rnd(-1, 1), a = rnd(0, TAU), s = Math.sqrt(1 - z * z); return o.set(s * Math.cos(a), z, s * Math.sin(a)); }
export const color = (c: C, k = 1) => new THREE.Color(c).multiplyScalar(k);

type Tick = (dt: number, t: number) => boolean | void;
export interface Live { alive: boolean; t: number; stop(fade?: number): void }

const canLoad = typeof document !== 'undefined' && typeof (globalThis as any).Image !== 'undefined';
const url = (f: string) => (import.meta.env?.BASE_URL ?? './') + 'powers/f/' + f;
const texCache = new Map<string, THREE.Texture>();
function solidTex(r: number, g: number, b: number) { const t = new THREE.DataTexture(new Uint8Array([r, g, b, 255]), 1, 1); t.needsUpdate = true; return t; }
function tex(f: string, repeat = true, done?: (t: THREE.Texture) => void): THREE.Texture | null {
  if (!canLoad) return null;
  let t = texCache.get(f);
  if (t) { if (done) { const tt = t; (tt.userData.wait as Promise<void>).then(() => done(tt)); } return t; }
  let res!: () => void; const wait = new Promise<void>((r) => (res = r)); loading.push(wait);
  t = new THREE.TextureLoader().load(url(f), () => res(), undefined, () => res());
  t.userData.wait = wait; t.colorSpace = THREE.NoColorSpace; t.anisotropy = 4;
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  texCache.set(f, t);
  if (done) { const tt = t; wait.then(() => done(tt)); }
  return t;
}
const uni = (f: string, fb: [number, number, number], repeat = true): THREE.IUniform => { const u = { value: solidTex(...fb) as THREE.Texture }; tex(f, repeat, (t) => { if (t.image) u.value = t; }); return u; };

interface PostCtx { renderer: THREE.WebGLRenderer; camera: THREE.PerspectiveCamera; target: THREE.WebGLRenderTarget; depth: THREE.Texture; width: number; height: number; pass(m: THREE.ShaderMaterial, t: THREE.WebGLRenderTarget | null): void }

export interface Shape extends Live { obj: THREE.Mesh; u: Record<string, THREE.IUniform>; size: number }
export interface ShapeOpts { c1?: C; c2?: C; c3?: C; mode?: number; v?: [number, number, number]; p?: number; q?: number; life?: number; fadeIn?: number; fadeOut?: number; order?: number; side?: THREE.Side; tick?: (s: Shape, dt: number, k: number) => void }
export interface BoltOpts { c?: C; w?: number; life?: number; jag?: number; br?: number; I?: number; grow?: number; flat?: boolean; re?: number; follow?: () => [Vec3, Vec3] | null; occ?: number }
interface Bolt { paths: BoltPath[]; a: Vec3; b: Vec3; c: THREE.Color; w: number; life: number; jag: number; br: number; I: number; grow: number; flat: boolean; re: number; next: number; t: number; fl: number; occ: number; dead: boolean; follow?: BoltOpts['follow'] }
export interface StripOpts { c: C; I?: number; style?: RibStyle; speed?: number; occ?: number; n?: number; seed?: number }
export interface Strip { pts: Float32Array; n: number; c: THREE.Color; I: number; a: number; w: number; width: (u: number) => number; alpha: (u: number) => number; dead: boolean; set(i: number, x: number, y: number, z: number): void }

const SPRITE_VERT = /* glsl */`uniform vec3 uCenter; uniform float uSize; uniform float uPush;
varying vec2 vUv; varying vec3 vW; varying vec3 vN; varying vec3 vO; varying float vZ;
void main(){ vUv = uv; vO = position; vN = vec3(0,0,1); vW = uCenter;
  vec4 mv = viewMatrix*vec4(uCenter,1.0); vZ = -mv.z; mv.xy += position.xy*uSize;
  vec4 cp = projectionMatrix*mv; vec4 pp = projectionMatrix*vec4(mv.xy, min(-0.2, mv.z+uPush), 1.0); cp.z = pp.z/pp.w*cp.w; gl_Position = cp; }`;

export class SynFx {
  root = new THREE.Group();
  time = 0; q: number;
  u: Record<string, THREE.IUniform>;
  spr: Sprites; rib: Ribbons; solids: Solids;
  private ticks: { fn: Tick; t: number }[] = [];
  private bolts: Bolt[] = [];
  private strips: Strip[] = [];
  private lives = new Set<Live>();
  private geos: Record<string, THREE.BufferGeometry> = {};
  private last = -1;
  private sceneRT: THREE.WebGLRenderTarget | null = null;
  private invVP = new THREE.Matrix4();
  private cutN = 0;
  hooked = false;

  constructor(public ctx: GameContext) {
    this.q = { low: 0.4, medium: 0.7, high: 1, ultra: 1.3 }[ctx.quality] ?? 1;
    this.u = {
      tNoise: uni('syn_noise.jpg', [128, 128, 100]), tFlow: uni('syn_flow.jpg', [128, 128, 128]), tGround: uni('syn_ground.jpg', [0, 0, 0], false), tLava: uni('syn_lava.jpg', [100, 128, 0]),
      tVolA: uni('syn_vol_a.jpg', [0, 0, 0], false), tVolB: uni('syn_vol_b.jpg', [128, 128, 128], false), tFire: uni('syn_fire.jpg', [0, 0, 0], false),
      tScene: { value: solidTex(0, 0, 0) }, uHasScene: { value: 0 }, uRes: { value: new THREE.Vector2(1, 1) }, uNF: { value: new THREE.Vector2(0.1, 1000) },
      uTime: { value: 0 }, uGain: { value: 1 }, uAmb: { value: new THREE.Color(0.4, 0.45, 0.5) }, uSunCol: { value: new THREE.Color(1.5, 1.4, 1.3) }, uSunDir: { value: V(0.3, 0.8, 0.4).normalize() },
      uInvVP: { value: this.invVP },
    };
    this.spr = new Sprites(this.u, Math.round(2600 * this.q));
    this.rib = new Ribbons(this.u, Math.round(60000 * Math.max(0.5, this.q)));
    this.solids = new Solids(this.u, (f) => tex(f), this.q);
    this.root.name = 'synergy-fx';
    this.root.add(this.spr.mesh, this.rib.mesh, this.solids.root);
    ctx.scene.add(this.root);
    const r = ctx.render as any;
    if (typeof r?.addPostHook === 'function') {
      this.hooked = true;
      const m = new THREE.ShaderMaterial({
        uniforms: { tC: { value: null }, tD: { value: null }, uNF: { value: new THREE.Vector2() } }, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
        vertexShader: 'varying vec2 vUv; void main(){ vUv = position.xy*0.5+0.5; gl_Position = vec4(position.xy,0.,1.); }',
        fragmentShader: `uniform sampler2D tC, tD; uniform vec2 uNF; varying vec2 vUv;
        void main(){ vec3 c = clamp(texture2D(tC, vUv).rgb, 0.0, 60.0); if (any(isnan(c))) c = vec3(0.0);
          float z = texture2D(tD, vUv).r*2.0-1.0; gl_FragColor = vec4(c, min(2.0*uNF.x*uNF.y/(uNF.y+uNF.x - z*(uNF.y-uNF.x)), 30000.0)); }`,
      });
      r.addPostHook('afterFog', (c: PostCtx) => {
        if (!this.busy) return;
        if (!this.sceneRT || this.sceneRT.width !== c.width || this.sceneRT.height !== c.height) {
          this.sceneRT?.dispose();
          this.sceneRT = new THREE.WebGLRenderTarget(c.width, c.height, { type: THREE.HalfFloatType, depthBuffer: false, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
        }
        m.uniforms.tC.value = c.target.texture; m.uniforms.tD.value = c.depth; m.uniforms.uNF.value.set(c.camera.near, c.camera.far);
        c.pass(m, this.sceneRT); c.renderer.setRenderTarget(c.target);
        this.invVP.multiplyMatrices(c.camera.projectionMatrix, c.camera.matrixWorldInverse).invert();
        this.u.tScene.value = this.sceneRT.texture; this.u.uRes.value.set(c.width, c.height); this.u.uHasScene.value = 1;
      });
    }
  }
  private get busy() { return this.spr.list.length > 0 || this.lives.size > 0 || this.strips.length > 0 || this.bolts.length > 0; }

  sync(dt: number) {
    if (this.ctx.time === this.last) return;
    this.last = this.ctx.time;
    if (!this.busy && !this.ticks.length && !this.dirty) return;
    this.update(Math.min(Math.max(dt, 0), 0.1));
  }
  private dirty = false;

  private light() {
    const R = this.ctx.render as any, ru = R?.uniforms; if (!ru) return;
    if (ru.sunDir?.value?.lengthSq() > 0.1) this.u.uSunDir.value.copy(ru.sunDir.value).normalize();
    const amb: THREE.Color = this.u.uAmb.value, sun: THREE.Color = this.u.uSunCol.value;
    if (ru.skyFill && R.lighting) {
      const ex = (R.lighting.exposure || 1) * (R.exposureBias ?? 1);
      amb.copy(ru.skyFill.value).multiplyScalar(0.5);
      sun.copy(ru.sunColor.value).multiplyScalar(0.24);
      this.u.uGain.value = THREE.MathUtils.clamp(Math.pow(1 / ex, 1.1), 0.7, 1.9);
    } else if (ru.sunColor?.value) sun.copy(ru.sunColor.value).multiplyScalar(1.3);
  }

  update(dt: number) {
    this.time += dt; this.u.uTime.value = this.time; this.light();
    const list = this.ticks;
    for (let i = 0; i < list.length; i++) { const k = list[i]; k.t += dt; if (k.fn(dt, k.t) === false) { list[i] = list[list.length - 1]; list.pop(); i--; } }
    this.drawRibbons(dt);
    this.spr.update(dt, this.ctx.camera, this.time);
    this.solids.update(dt);
    this.dirty = this.solids.root.children.some((c) => c.visible);
  }

  run(fn: Tick) { const k = { fn, t: 0 }; this.ticks.push(k); return () => { k.fn = () => false; }; }
  after(s: number, fn: () => void) { if (s <= 0) { fn(); return () => {}; } return this.run((_, t) => { if (t >= s) { fn(); return false; } }); }
  n(c: number) { const v = c * this.q; return Math.floor(v) + (Math.random() < v % 1 ? 1 : 0); }

  /** A timed effect. `fn` gets the envelope 0..1; `end` runs once when it is gone. */
  live(life: number, fn: (dt: number, t: number, env: number, h: Live) => void, o: { fadeIn?: number; fadeOut?: number; end?: () => void } = {}): Live {
    const fi = o.fadeIn ?? 0.2; let fo = o.fadeOut ?? 0.5, endAt = life;
    const h: Live = { alive: true, t: 0, stop: (f = fo) => { if (endAt > h.t + f) { endAt = h.t + f; fo = f; } } };
    this.lives.add(h);
    const step = (dt: number, t: number) => {
      h.t = t;
      if (t >= endAt || !h.alive) { h.alive = false; this.lives.delete(h); o.end?.(); return false; }
      fn(dt, t, Math.max(0, Math.min(1, fi > 0 ? t / fi : 1, fo > 0 ? (endAt - t) / fo : 1)), h);
    };
    this.run(step);
    return h;
  }

  // ------------------------------------------------------------ world
  floor(x: number, z: number, y: number) {
    const w = this.ctx.world; if (!w?.floorHeight) return y;
    let f = w.floorHeight(x, z, y + 2); if (!Number.isFinite(f)) f = w.groundHeight(x, z);
    return w.isWater?.(x, z) ? Math.max(f, w.seaLevel) : f;
  }
  ground(p: Vec3) { return V(p.x, this.floor(p.x, p.z, p.y), p.z); }
  /** Ground near c, kept level with c where the probe lands on a roof. */
  near(c: Vec3, a: number, r: number) { const p = ring(c, a, r); const f = this.floor(p.x, p.z, c.y + 1); p.y = Math.abs(f - c.y) > 4 ? c.y : f; return p; }
  /**
   * Open a shallow scorched bed at the heart of a large effect. The destruction module then
   * skips its own crater and dust for any undirected impact there.
   */
  claim(c: Vec3, r: number, o: { life?: number; scorch?: number; type?: string; depth?: number } = {}) {
    const w = this.ctx.world as any;
    if (!w?.setGroundCuts || !this.ctx.events?.emitAny || w.isWater?.(c.x, c.z) || Math.abs(w.groundHeight(c.x, c.z) - c.y) > 1.5) return;
    this.ctx.events.emitAny('ground:cut', { id: `syn.${++this.cutN}`, x: c.x, z: c.z, r: Math.min(r, 9), depth: o.depth ?? 0.25, scorch: o.scorch ?? 0.8, type: o.type ?? 'physical', debris: false, collide: false, duration: o.life ?? 14 });
  }
  /** Thin the dust, fire and debris that world destruction throws up around an effect. Damage is untouched. */
  calm(p: Vec3, r: number, life: number, o: { dust?: number; fire?: number; debris?: number; id?: string } = {}) {
    this.ctx.events?.emitAny?.('destruction:calm', { point: p.clone(), radius: r, duration: life, dust: o.dust ?? 0.15, fire: o.fire ?? 0.1, debris: o.debris ?? 0.35, slabs: 0.2, id: o.id });
  }
  lamp(p: Vec3, c: C, i = 2, range = 20, life = 0.4) {
    const q = p.clone(); q.y = Math.max(q.y, this.floor(p.x, p.z, p.y) + 2.5);
    return this.ctx.render?.light?.(q, c, Math.min(3, i * 0.75), Math.min(36, range), life) ?? null;
  }
  /** A light that lasts as long as the returned handle. */
  glow(p: Vec3, c: C, i: number, range: number, life = Infinity) {
    const l = this.lamp(p, c, i, range, Infinity); const base = l?.intensity ?? 0;
    const h: Live & { k: number; pos: Vec3 } = Object.assign(this.live(life, (_, __, env) => { if (l) l.intensity = base * h.k * env; }, { fadeIn: 0.3, fadeOut: 0.5, end: () => l?.release() }), { k: 1, pos: l?.position ?? p.clone() });
    return h;
  }

  // ------------------------------------------------------------ sprites
  s(kind: SprKind, p: Vec3, o?: SprOpts) { return this.spr.add(kind, p, o); }
  flash(p: Vec3, c: C, size: number, life = 0.3, I = 2) { this.s('glow', p, { em: c, s0: size, s1: size * 1.3, life, heat: I }); }
  flare(p: Vec3, c: C, size: number, life = 0.35, I = 2) { this.s('flare', p, { em: c, s0: size, s1: size * 1.2, life, heat: I, aspect: 1.8 }); }
  sparks(p: Vec3, c: C, n: number, speed: number, o: { dir?: Vec3; cone?: number; life?: number; size?: number; grav?: number; I?: number; floor?: number; nat?: number; len?: number; drag?: number; flat?: boolean } = {}) {
    const fl = o.floor ?? this.floor(p.x, p.z, p.y), v = V();
    for (let i = this.n(n); i > 0; i--) {
      rdir(v); if (o.dir) v.multiplyScalar(o.cone ?? 0.5).add(o.dir).normalize(); else if (o.flat) v.y = Math.abs(v.y) * 0.15; else v.y = v.y * 0.7 + 0.4;
      v.normalize().multiplyScalar(speed * rnd(0.3, 1.2));
      const s = (o.size ?? 0.035) * rnd(0.6, 1.4);
      this.s('streak', p, { v, em: c, s0: s, s1: s * 0.5, life: (o.life ?? 0.8) * rnd(0.4, 1.3), heat: o.I ?? 2.5, grav: o.grav ?? 14, drag: o.drag ?? 1.2, floor: fl, nat: o.nat ?? 0, f1: o.len ?? 1 });
    }
  }
  motes(p: Vec3, c: C, n: number, speed: number, o: { spread?: number; life?: number; size?: number; grav?: number; I?: number; nat?: number } = {}) {
    const q = V(), v = V();
    for (let i = this.n(n); i > 0; i--) {
      q.copy(p).addScaledVector(rdir(v), (o.spread ?? 0.5) * Math.random());
      rdir(v).multiplyScalar(speed * rnd(0.3, 1));
      const s = (o.size ?? 0.06) * rnd(0.5, 1.5);
      this.s('mote', q, { v, em: c, s0: s, s1: s * 0.4, life: (o.life ?? 1.8) * rnd(0.5, 1.4), heat: o.I ?? 2.5, grav: o.grav ?? -0.5, drag: 1.5, turb: 3, nat: o.nat ?? 0 });
    }
  }
  /** Ring of dust rolling outward over the ground. */
  surge(g: Vec3, r: number, n: number, o: { col?: C; em?: C; heat?: number; life?: number; a?: number; size?: number; nat?: number } = {}) {
    const cnt = Math.max(4, this.n(n)), sz = o.size ?? Math.min(7, 1 + r * 0.22);
    for (let i = 0; i < cnt; i++) {
      const a = (i / cnt) * TAU + rnd(-0.2, 0.2), d = polar(a), sp = r * rnd(1.6, 2.6);
      const s = sz * rnd(0.7, 1.3);
      this.s(i % 3 ? 'puff' : 'burst', g.clone().addScaledVector(d, r * 0.12).setY(g.y + s * 0.45), { v: d.multiplyScalar(sp).setY(rnd(0.5, 2)), drag: 2.4, life: (o.life ?? 2.2) * rnd(0.7, 1.3), s0: s * 0.5, s1: s * 1.5, col: o.col ?? 0x8a8076, a: o.a ?? 0.7, em: o.em, heat: o.heat ?? 0, cool: 0.5, nat: o.nat, f0: 0.1, f1: 0.85, fadeIn: 0.06 });
    }
  }
  plume(g: Vec3, size: number, o: SprOpts = {}) { return this.s('plume', g, { s0: size * 0.8, s1: size * 1.25, life: 2.4, col: 0x8a8076, a: 0.85, ...o }); }
  skirt(g: Vec3, size: number, o: SprOpts = {}) { return this.s('skirt', g, { s0: size * 0.8, s1: size * 1.3, life: 2, col: 0x8a8076, a: 0.8, ...o }); }
  puff(p: Vec3, size: number, o: SprOpts = {}) { return this.s('puff', p, { s0: size * 0.6, s1: size * 1.4, life: 2.5, col: 0x555250, a: 0.7, drag: 1.5, v: V(rnd(-1, 1), rnd(0.5, 2), rnd(-1, 1)), f0: 0.15, f1: 0.95, ...o }); }

  /** Layered blast. `c` tints the fire; nat 1 keeps natural fire. */
  blast(p: Vec3, r: number, c: C, o: { nat?: number; smoke?: C; n?: number; heat?: number; life?: number; ground?: boolean; c2?: C } = {}) {
    const gy = this.floor(p.x, p.z, p.y), onG = o.ground ?? p.y - gy < r * 0.8;
    const n = o.n ?? Math.max(1, Math.round(1 + r * 0.35 * this.q)), life = o.life ?? 1.6 + r * 0.12;
    for (let i = 0; i < n; i++) {
      const d = rdir(); if (onG) d.y = Math.abs(d.y) * 0.8;
      const k = i ? rnd(0.55, 0.85) : 1.15, at = p.clone().addScaledVector(d, i ? r * 0.45 : 0);
      const kind: SprKind = onG && i === 0 ? 'gblast' : i % 2 ? 'boom' : 'blast';
      if (kind === 'gblast') at.y = gy;
      this.s(kind, at, { v: kind === 'gblast' ? undefined : d.multiplyScalar(r * 0.8).add(V(0, r * 0.3, 0)), drag: 2, s0: r * 1.1 * k, s1: r * 1.7 * k, life: life * rnd(0.8, 1.2), col: o.smoke ?? 0x4a4644, em: o.c2 && i % 2 ? o.c2 : c, heat: o.heat ?? 1.3, nat: o.c2 && i % 2 ? 0 : o.nat ?? 0, delay: i * 0.04, f0: 0.04, f1: kind === 'boom' ? 0.9 : 0.95 });
    }
  }

  // ------------------------------------------------------------ solids
  solid(kind: SolidKind, look: Look, p: Vec3, size: number, small = false) { this.dirty = true; return this.solids.add(kind, look, p, size, small); }
  debris(p: Vec3, n: number, speed: number, size: number, o: { kind?: SolidKind; look?: Look; em?: C; heat?: number; dir?: Vec3; spread?: number; floor?: number; life?: number; char?: number; trail?: C; up?: number } = {}) {
    const fl = o.floor ?? this.floor(p.x, p.z, p.y);
    for (let i = this.n(n); i > 0; i--) {
      const s = size * (0.4 + Math.pow(Math.random(), 2) * 1.3);
      const d = this.solid(o.kind ?? 'rock', o.look ?? 'stone', p.clone().addScaledVector(rdir(), (o.spread ?? 0.5) * Math.random()), s, s < 0.7);
      d.phys = true; d.floor = fl; d.life = (o.life ?? 3) * rnd(0.7, 1.3);
      rdir(d.v); d.v.y = Math.abs(d.v.y) + (o.up ?? 0.5); d.v.normalize().multiplyScalar(speed * rnd(0.4, 1.2));
      if (o.dir) d.v.multiplyScalar(0.5).addScaledVector(o.dir, speed * rnd(0.5, 1.1));
      rdir(d.w).multiplyScalar(rnd(3, 10)); d.q.setFromEuler(new THREE.Euler(rnd(0, 6), rnd(0, 6), rnd(0, 6)));
      if (o.em) d.em.set(o.em); d.heat = o.heat ?? 0; d.cool = o.heat ? 1.5 : 0; d.k = o.char ?? 0.3;
      if (o.trail !== undefined && i % 3 === 0) this.smokeTrail(d, o.trail, s);
    }
  }
  smokeTrail(d: Solid, c: C, s: number, nat = 0) {
    let acc = 0;
    this.run((dt, t) => {
      if (d.dead || d.rest || t > 2.5) return false;
      for (acc += dt * 30; acc >= 1; acc--) this.s('puff', d.p, { s0: s * 1.2 + 0.2, s1: s * 3 + 0.8, life: rnd(0.6, 1.1), col: 0x3a3634, a: 0.6, em: c, heat: 1.2 * (1 - t / 2.5), cool: 0.25, nat, f0: 0.2, f1: 0.8 });
    });
  }
  /** Plates of broken pavement heaved up around a point. */
  heave(c: Vec3, r: number, n: number, o: { size?: number; life?: number; em?: C; heat?: number; look?: Look; tilt?: number; delay?: number } = {}) {
    const out: Solid[] = [];
    for (let i = 0, cnt = Math.max(3, this.n(n)); i < cnt; i++) {
      const a = (i / cnt) * TAU + rnd(-0.3, 0.3), d = r * rnd(0.7, 1.15), s = (o.size ?? r * 0.3) * rnd(0.6, 1.3);
      const p = this.near(c, a, d); p.y += s * 0.15;
      const b = this.solid('slab', o.look ?? 'stone', p, s, s < 0.5);
      b.s.set(s * rnd(0.8, 1.3), s * rnd(1, 1.8), s);
      b.q.setFromEuler(new THREE.Euler(0, -a, (o.tilt ?? 0.6) * rnd(0.5, 1.4), 'YZX'));
      b.life = (o.life ?? 8) * rnd(0.9, 1.1); b.grow = 0.18; b.delay = o.delay ?? 0; b.k = 0.5;
      if (o.em) { b.em.set(o.em); b.heat = o.heat ?? 1; b.cool = 3; }
      out.push(b);
    }
    return out;
  }

  // ------------------------------------------------------------ lightning and ribbons
  bolt(a: Vec3, b: Vec3, o: BoltOpts = {}) {
    const len = a.distanceTo(b);
    const B: Bolt = { a: a.clone(), b: b.clone(), c: new THREE.Color(o.c ?? 0x4d8dff), w: o.w ?? THREE.MathUtils.clamp(len * 0.04, 0.2, 1.6), life: o.life ?? 0.3, jag: o.jag ?? 0.14, br: Math.round((o.br ?? 3) * Math.max(0.5, this.q)), I: o.I ?? 1.6, grow: o.grow ?? 0, flat: !!o.flat, re: o.re ?? 0.07, next: 0.07, t: 0, fl: 1.3, occ: o.occ ?? 0.8, dead: false, follow: o.follow, paths: [] };
    B.paths = genBolt(B.a, B.b, B.jag, B.br, 0, 0, [], B.flat);
    if (this.bolts.length > 140) this.bolts.shift();
    this.bolts.push(B);
    return { stop: () => { B.dead = true; } };
  }
  /** Arcs crawling outward over the ground. */
  crawl(g: Vec3, r: number, n: number, c: C, o: BoltOpts = {}) {
    for (let i = 0; i < n; i++) { const a = (i / n) * TAU + rnd(-0.4, 0.4); this.bolt(up(g, 0.15), up(this.near(g, a, r * rnd(0.5, 1.1)), 0.12), { c, flat: true, jag: 0.2, w: 0.25 + r * 0.03, life: rnd(0.25, 0.5), grow: 0.08, br: 3, ...o }); }
  }
  strip(o: StripOpts): Strip {
    const n = o.n ?? 24;
    const s: Strip & { st: number; seed: number; speed: number; occ: number } = {
      pts: new Float32Array(n * 3), n, c: new THREE.Color(o.c), I: o.I ?? 1.5, a: 1, w: 0.5, dead: false, st: RIB[o.style ?? 'flow'], seed: o.seed ?? Math.random() * 10, speed: o.speed ?? 1, occ: o.occ ?? (o.style === 'smoke' || o.style === 'ink' ? 0.85 : 0.35),
      width: (u) => s.w * Math.sin(Math.PI * Math.min(1, u * 1.0)) ** 0.6, alpha: () => 1,
      set(i, x, y, z) { s.pts[i * 3] = x; s.pts[i * 3 + 1] = y; s.pts[i * 3 + 2] = z; },
    };
    this.strips.push(s);
    return s;
  }
  /** A ribbon trailing a moving point. */
  trail(get: () => Vec3 | null, o: StripOpts & { w: number; len?: number; every?: number }) {
    const n = o.len ?? 20, s = this.strip({ style: 'comet', ...o, n }); s.w = o.w; s.a = 0;
    s.width = (u) => s.w * (1 - u * 0.85) * Math.min(1, 0.4 + u * 8); s.alpha = (u) => 1 - u;
    let init = false, acc = 0, fade = 1; const every = o.every ?? 1 / 60;
    this.run((dt) => {
      const p = s.dead ? null : get();
      if (p) {
        if (!init) { for (let i = 0; i < n; i++) s.set(i, p.x, p.y, p.z); init = true; s.a = 1; }
        acc += dt; if (acc >= every) { acc = 0; s.pts.copyWithin(3, 0, (n - 1) * 3); }
        s.set(0, p.x, p.y, p.z);
      } else {
        fade -= dt * 4; s.a = Math.max(0, fade); s.pts.copyWithin(3, 0, (n - 1) * 3);
        if (fade <= 0 || !init) { s.dead = true; return false; }
      }
    });
    return s;
  }
  /** A lightning arc that leaps over the gap between two points. */
  arc(a: Vec3, b: Vec3, lift: number, o: BoltOpts = {}) {
    const segs = 4, pts: Vec3[] = [], hs: { stop(): void }[] = [];
    for (let i = 0; i <= segs; i++) { const u = i / segs; pts.push(V().lerpVectors(a, b, u).setY(a.y + (b.y - a.y) * u + Math.sin(u * Math.PI) * lift)); }
    for (let i = 0; i < segs; i++) hs.push(this.bolt(pts[i], pts[i + 1], { ...o, grow: o.grow ? o.grow * (1 + i) / segs : 0 }));
    return { stop: () => hs.forEach((h) => h.stop()) };
  }
  /** A straight or bowed stream between two points. */
  stream(a: Vec3, b: Vec3, o: StripOpts & { w: number; life?: number; bow?: Vec3; wobble?: number; grow?: number; follow?: () => [Vec3, Vec3] | null; taper?: number; shape?: (u: number) => number }) {
    const len = a.distanceTo(b), n = o.n ?? Math.max(8, Math.min(40, Math.ceil(len / 1.2)));
    const s = this.strip({ ...o, n }); s.w = o.w;
    const A = a.clone(), B = b.clone(), d = V(), u1 = V(), u2 = V(), ph = rnd(0, 10), grow = o.grow ?? 0.08, taper = o.taper ?? 0.15;
    let g = grow > 0 ? 0 : 1, env = 1;
    s.width = (u) => s.w * (0.35 + 0.65 * env) * (o.shape ? o.shape(u) : 1) * Math.min(1, 0.25 + u / taper) * Math.min(1, 0.3 + (1 - u) / taper + (o.style === 'beam' ? 1 : 0));
    s.alpha = (u) => (u <= g ? 1 : 0);
    const place = (t: number) => {
      d.subVectors(B, A); const L = d.length() || 1; d.divideScalar(L);
      u1.set(0, 1, 0); if (Math.abs(d.y) > 0.95) u1.set(1, 0, 0); u1.cross(d).normalize(); u2.crossVectors(d, u1);
      for (let i = 0; i < n; i++) {
        const u = i / (n - 1), e = Math.sin(u * Math.PI), w = (o.wobble ?? 0) * e;
        const x1 = Math.sin(u * 7 - t * 9 + ph) * w, x2 = Math.cos(u * 5 - t * 7 + ph * 2) * w;
        s.set(i, A.x + d.x * L * u + u1.x * x1 + u2.x * x2 + (o.bow?.x ?? 0) * e, A.y + d.y * L * u + u1.y * x1 + u2.y * x2 + (o.bow?.y ?? 0) * e, A.z + d.z * L * u + u1.z * x1 + u2.z * x2 + (o.bow?.z ?? 0) * e);
      }
    };
    place(0);
    const life = o.life ?? 0.5;
    const h = this.live(life, (_, t, e, h) => {
      if (o.follow) { const r = o.follow(); if (r) { A.copy(r[0]); B.copy(r[1]); } else h.stop(0.15); }
      g = grow > 0 ? Math.min(1.01, t / grow) : 1.01; env = e; s.a = e; place(t);
    }, { fadeIn: 0.04, fadeOut: Math.min(0.4, life * 0.6), end: () => { s.dead = true; } });
    return Object.assign(h, { strip: s });
  }
  private drawRibbons(dt: number) {
    const R = this.rib; R.begin();
    this.bolts = this.bolts.filter((b) => !b.dead && (b.t += dt) < b.life);
    const crowd = 1 / (1 + this.bolts.length / 40);
    for (const b of this.bolts) {
      if (b.follow) { const r = b.follow(); if (!r) { b.dead = true; continue; } b.a.copy(r[0]); b.b.copy(r[1]); }
      if (b.re > 0 && b.t >= b.next) {
        b.next = b.t + b.re * rnd(0.6, 1.5);
        if (b.follow || b.life > 1 || Math.random() < 0.2) b.paths = genBolt(b.a, b.b, b.jag, b.br, 0, 0, [], b.flat);
        b.fl = rnd(0.55, 1.3);
      }
      const k = b.t / b.life, env = (k < 0.35 ? 1 : Math.pow(1 - (k - 0.35) / 0.65, 1.5)) * b.fl;
      const g = b.grow > 0 ? Math.min(1, b.t / b.grow) : 1;
      for (const p of b.paths) {
        if (p.start > g) continue;
        const cnt = g >= 1 ? p.n : Math.max(2, Math.floor(p.n * Math.min(1, (g - p.start) / Math.max(0.05, (1 - p.start) * (p.depth ? 0.5 : 1)))));
        const w = b.w * p.w, br = p.depth > 0;
        R.strip(p.pts, cnt, br ? (u) => w * (1 - u * 0.8) : () => w, br ? (u) => (1 - u) * (p.depth > 1 ? 0.4 : 0.7) * Math.min(1, env) : () => Math.min(1, env), b.c, b.I * env * crowd, 0, 0, 0, b.occ);
      }
    }
    this.strips = this.strips.filter((s) => !s.dead);
    for (const s of this.strips as (Strip & { st: number; seed: number; speed: number; occ: number })[]) if (s.a > 0.003) R.strip(s.pts, s.n, s.width, (u) => s.alpha(u) * s.a, s.c, s.I, s.st, s.seed, s.speed, s.occ);
    R.end();
  }

  // ------------------------------------------------------------ shader shapes
  private shape(kind: keyof typeof SHADERS, geo: THREE.BufferGeometry, o: ShapeOpts, extra: Record<string, THREE.IUniform> = {}, vert = VERT): Shape {
    const u: Record<string, THREE.IUniform> = { ...this.u, uC1: { value: new THREE.Color(o.c1 ?? 0x4488ff) }, uC2: { value: new THREE.Color(o.c2 ?? o.c1 ?? 0xffffff) }, uC3: { value: new THREE.Color(o.c3 ?? 0x000000) },
      uA: { value: 0 }, uT: { value: 0 }, uK: { value: 0 }, uSeed: { value: Math.random() * 10 }, uP: { value: o.p ?? 1 }, uQ: { value: o.q ?? 0.5 }, uV: { value: new THREE.Vector4(o.mode ?? 0, ...(o.v ?? [1, 0, 1])) }, ...extra };
    const m = blend(new THREE.ShaderMaterial({ uniforms: u, vertexShader: vert, fragmentShader: SHADERS[kind], side: o.side ?? THREE.DoubleSide }));
    const mesh = new THREE.Mesh(geo, m); mesh.frustumCulled = false; mesh.renderOrder = o.order ?? 8;
    this.root.add(mesh);
    const life = o.life ?? 1;
    const h = this.live(life, (dt, t, env) => { u.uA.value = env; u.uT.value = t; const k = life === Infinity ? 0 : t / life; o.tick?.(s, dt, k); }, { fadeIn: o.fadeIn ?? 0.05, fadeOut: o.fadeOut ?? Math.min(0.5, life * 0.5), end: () => { mesh.removeFromParent(); m.dispose(); } }) as Shape;
    const s = Object.assign(h, { obj: mesh, u, size: 1 });
    return s;
  }
  private geo(k: string, make: () => THREE.BufferGeometry) { return (this.geos[k] ??= make()); }

  /** Projected ground decal. mode: 0 cracks, 1 lava, 2 lichtenberg, 3 shadow, 4 shock, 5 vortex, 6 frost. */
  decal(mode: number, p: Vec3, r: number, o: ShapeOpts & { grow?: number; x?: number; depth?: number; cool?: number } = {}): Shape | null {
    if (!this.hooked) return null;
    const inv = new THREE.Matrix4(), grow = o.grow ?? 0.3, p0 = o.p ?? 1;
    const s = this.shape('decal', this.geo('box', () => new THREE.BoxGeometry(2, 2, 2)), { life: 8, fadeIn: 0.05, fadeOut: mode === 4 ? 0 : 2.5, order: 1, side: THREE.BackSide, ...o, mode, v: [r, o.x ?? 0, 0], q: grow > 0 ? 0 : 1.3,
      tick: (s, dt, k) => {
        s.u.uK.value = k; if (grow > 0) s.u.uQ.value = out3(s.t / grow) * 1.3;
        if (o.cool) s.u.uP.value = p0 * Math.exp(-s.t / o.cool);
        o.tick?.(s, dt, k); s.obj.updateMatrixWorld(); inv.copy(s.obj.matrixWorld).invert();
      } }, { uInvM: { value: inv } });
    (s.obj.material as THREE.Material).depthTest = false;
    s.obj.position.copy(p); s.obj.rotation.y = rnd(0, TAU); s.obj.scale.set(r, o.depth ?? Math.min(4, 1.2 + r * 0.12), r);
    s.obj.updateMatrixWorld(); inv.copy(s.obj.matrixWorld).invert();
    return s;
  }
  /** Camera-facing shader sprite. mode: 0 star, 1 lens, 2 shock, 3 haze, 4 starburst. */
  card(mode: number, p: Vec3, size: number, o: ShapeOpts & { x?: number; push?: number } = {}): Shape {
    const c = p.clone();
    const s = this.shape('sprite', this.geo('quad', () => new THREE.PlaneGeometry(2, 2)), { order: mode === 2 || mode === 3 ? 3 : mode === 1 ? 4 : 14, side: THREE.FrontSide, ...o, mode, v: [o.x ?? 0, 0, 0],
      tick: (s, dt, k) => { s.u.uK.value = k; o.tick?.(s, dt, k); s.u.uSize.value = Math.max(0.01, s.size); s.obj.position.copy(c); } },
      { uCenter: { value: c }, uSize: { value: size }, uPush: { value: o.push ?? size * 0.3 } }, SPRITE_VERT);
    s.size = size;
    if (mode === 2 || mode === 3) (s.obj.material as THREE.Material).depthTest = false;
    return s;
  }
  shock(p: Vec3, r: number, o: { c?: C; I?: number; glow?: number; life?: number } = {}) { return this.card(2, p, r, { c1: o.c ?? 0xffffff, p: o.I ?? 1, q: o.glow ?? 0.15, life: o.life ?? 0.6, fadeIn: 0, fadeOut: 0 }); }
  star(p: Vec3, r: number, c: C, I = 1, life = 0.35) { return this.card(4, p, r, { c1: c, p: I, life, fadeIn: 0, fadeOut: 0, order: 18, push: r * 0.5 }); }
  haze(p: Vec3, r: number, life: number, I = 1) { if (this.q >= 0.6 && this.hooked) this.card(3, p, r, { p: I, life, fadeIn: life * 0.3, fadeOut: life * 0.5 }); }

  /** Energy flowing over a lathe. shape: disc, tube, cone, funnel, dome, ball, wall. */
  flow(shape: 'disc' | 'tube' | 'cone' | 'funnel' | 'dome' | 'ball' | 'wall' | 'jet', p: Vec3, o: ShapeOpts & { speed?: number; spin?: number; tiles?: number; nat?: number }): Shape {
    const lathe = (f: (t: number) => [number, number], seg = 48, rows = 12) => {
      const pos: number[] = [], uv: number[] = [], idx: number[] = [];
      for (let j = 0; j <= rows; j++) for (let i = 0; i <= seg; i++) { const t = j / rows, a = (i / seg) * TAU, [r, y] = f(t); pos.push(Math.cos(a) * r, y, Math.sin(a) * r); uv.push(i / seg, t); }
      for (let j = 0; j < rows; j++) for (let i = 0; i < seg; i++) { const a = j * (seg + 1) + i, b = a + seg + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals(); return g;
    };
    const G: Record<typeof shape, () => THREE.BufferGeometry> = {
      disc: () => lathe((t) => [0.32 + t * 0.68, 0.02 * Math.sin(t * 3)], 64, 8),
      tube: () => lathe((t) => [1 + 0.8 * Math.exp(-t * 10), t]),
      jet: () => lathe((t) => [0.35 + t * 0.9, t]),
      cone: () => lathe((t) => [0.05 + t, t]),
      funnel: () => lathe((t) => [1 - 0.85 * Math.pow(t, 0.6), t], 48, 16),
      wall: () => lathe((t) => [1 + t * 0.15, t]),
      dome: () => lathe((t) => [Math.cos(t * 1.5707), Math.sin(t * 1.5707)]),
      ball: () => lathe((t) => [Math.sin(t * Math.PI), -Math.cos(t * Math.PI)]),
    };
    const s = this.shape('flow', this.geo(shape, G[shape]), { ...o, v: [o.speed ?? 1, o.spin ?? 0, o.tiles ?? 2], tick: (s, dt, k) => { s.u.uK.value = o.mode === 1 ? o.nat ?? 0 : k; o.tick?.(s, dt, k); } });
    s.obj.position.copy(p);
    return s;
  }

  clear() {
    for (const h of [...this.lives]) h.alive = false;
    this.update(0);
    this.ticks = []; this.bolts = []; this.strips = []; this.lives.clear();
    this.spr.clear(); this.solids.clear(); this.rib.begin(); this.rib.end();
  }
}

const reg = new WeakMap<GameContext, SynFx>();
export function synFx(ctx: GameContext) { let f = reg.get(ctx); if (!f) { f = new SynFx(ctx); reg.set(ctx, f); } return f; }
export function syncSynFx(ctx: GameContext, dt: number) { reg.get(ctx)?.sync(dt); }
