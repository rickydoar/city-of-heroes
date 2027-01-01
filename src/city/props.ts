import * as THREE from 'three';
import { powerScale, type DamageInfo, type DamageType, type Entity, type GameContext, type ImpactInfo, type Prop, type PropSystem, type SurfaceKind } from '@/contracts';
import { Batch, Look, type MatKind } from './material';
import type { PropModel } from './models/props';
import type { VehicleModel } from './models/vehicles';
import type { Fx, Emitter } from './fx';
import { Grid, R, U, clamp, sfx, type Budget } from './util';

export interface Model {
  id: string; kind: string; hi: THREE.BufferGeometry; lo: THREE.BufferGeometry;
  half: THREE.Vector3; center: THREE.Vector3; mass: number; hp: number; surface: SurfaceKind;
  anchor: number; brittle: boolean; fx?: PropModel['fx']; far: number; lod: number;
  vehicle?: VehicleModel; batches?: [Batch, Batch]; mat: MatKind; light?: [number, number, number];
}
export function vehicleModel(v: VehicleModel): Model {
  const boat = v.kind === 'boat' || v.kind === 'ferry';
  return { id: v.id, kind: v.kind === 'ferry' ? 'boat' : v.kind === 'cablecar' || v.kind === 'tram' ? 'tram' : v.kind, hi: v.hi, lo: v.lo,
    half: new THREE.Vector3(v.wid / 2, v.hgt / 2, v.len / 2), center: new THREE.Vector3(0, boat ? v.hgt * 0.3 : v.hgt / 2, 0),
    mass: v.mass, hp: v.hp, surface: v.kind === 'cablecar' ? 'wood' : 'metal', anchor: 0, brittle: false, far: boat ? 2500 : 420, lod: boat ? 160 : v.len > 8 ? 60 : 38, vehicle: v, mat: boat ? 'prop' : 'vehicle' };
}
export function propModel(p: PropModel): Model {
  const big = Math.max(p.half.x, p.half.y, p.half.z);
  return { ...p, brittle: !!p.brittle, far: p.far ?? 150, lod: clamp(14 + big * 10, 16, 45), mat: p.id === 'pot' ? 'foliage' : 'prop' };
}

export type Mode = 'static' | 'driven' | 'physics' | 'held' | 'gone';

const _v = new THREE.Vector3(), _w = new THREE.Vector3(), _n = new THREE.Vector3(), _r = new THREE.Vector3(), _c = new THREE.Vector3();
const _q = new THREE.Quaternion(), _qi = new THREE.Quaternion(), _s = new THREE.Vector3(), _m3 = new THREE.Matrix3(), _e = new THREE.Euler(0, 0, 0, 'YXZ');
const UP = new THREE.Vector3(0, 1, 0), ZAP = new THREE.Color(0.5, 0.7, 1);
let nextId = 1;
const validMass = (kg: unknown): kg is number => typeof kg === 'number' && kg > 0 && Number.isFinite(kg);

/** One physical object in the city. Doubles as its public Prop handle. */
export class Thing implements Prop {
  readonly id = nextId++;
  kind: string; surface: SurfaceKind;
  private _obj: THREE.Object3D | null = null;
  position = new THREE.Vector3();
  velocity = new THREE.Vector3();
  quat = new THREE.Quaternion();
  spin = new THREE.Vector3();
  scale = 1;
  radius: number; health: number; maxHealth: number;
  private _mass = 1;
  held = false;
  mode: Mode = 'static';
  look = new Look();
  /** Owner hook: called once when the thing leaves static/driven control. */
  onDetach: ((t: Thing) => void) | null = null;
  owner: any = null;
  custom: THREE.Object3D | null = null;
  temp = false; // spawned, recycled freely
  sleep = 0; asleep = false; age = 0; rest = 0;
  by: Entity | undefined; dmg: DamageInfo | undefined; armed = 0; hitSet: Set<Entity> | null = null;
  lastImpact = -9; cell = 0; inGrid = false;
  burn = 0; fuse = -1; wrecked = false; fire: Emitter | null = null; smoke: Emitter | null = null;
  home: THREE.Vector3 | null = null; homeYaw = 0; slot = -1;
  groundY = 0; trailT = 0; grounded = false; wet = false;
  invI = new THREE.Vector3();
  half = new THREE.Vector3();
  lastHitByPlayer = false;
  sitter: unknown = null; above: Thing | null = null; alarmT = 0;
  /** Pose when last handed out, to notice direct edits by other modules. */
  seen: Float32Array | null = null;

  constructor(readonly sys: PropSys, public model: Model) {
    this.kind = model.kind; this.surface = model.surface;
    this._mass = model.mass; this.health = this.maxHealth = model.hp;
    this.half.copy(model.half); this.radius = this.half.length();
    this.calcInertia();
  }
  get object(): THREE.Object3D {
    if (!this._obj) {
      const o = (this._obj = new THREE.Group());
      o.name = 'prop:' + this.kind;
      const rot = o.rotation;
      rot.setFromQuaternion(this.quat, 'YXZ', false);
      (rot as any)._onChange(() => this.quat.setFromEuler(rot, false));
      (this.quat as any)._onChange(() => rot.setFromQuaternion(this.quat, rot.order, false));
      Object.defineProperty(o, 'position', { configurable: true, enumerable: true, value: this.position });
      Object.defineProperty(o, 'quaternion', { configurable: true, enumerable: true, value: this.quat });
      o.userData.prop = this;
      if (this.custom) o.add(this.custom);
      this.sys.root.add(o);
    }
    return this._obj;
  }
  get mass() { return this._mass; }
  /** Callers may override the mass of a spawned prop. */
  set mass(kg: number) { if (validMass(kg)) { this._mass = kg; this.calcInertia(); } }
  get hasObject() { return !!this._obj; }
  get anchored() { return this.mode === 'static' && this.model.anchor > 0; }
  dropObject() { if (this._obj) { this._obj.removeFromParent(); this._obj.clear(); } }
  reattach() { if (this._obj && !this._obj.parent) this.sys.root.add(this._obj); }

  calcInertia() {
    const { x, y, z } = this.half, k = this.mass / 3;
    this.invI.set(1 / (k * (y * y + z * z)), 1 / (k * (x * x + z * z)), 1 / (k * (x * x + y * y)));
  }
  setScale(s: number) {
    this.scale = s; this.half.copy(this.model.half).multiplyScalar(s); this.radius = this.half.length();
    this.mass = this.model.mass * s * s * s; this.health = this.maxHealth = this.model.hp * Math.max(0.3, s * s);
    this.calcInertia();
  }
  /** Place so the model origin sits at (x,y,z). */
  place(x: number, y: number, z: number, yaw: number, pitch = 0, roll = 0) {
    this.quat.setFromEuler(_e.set(pitch, yaw, roll, 'YXZ'));
    this.position.copy(this.model.center).multiplyScalar(this.scale).applyQuaternion(this.quat);
    this.position.x += x; this.position.y += y; this.position.z += z;
    this.groundY = y;
    this.sync();
  }
  sync() {
    _s.setScalar(this.scale);
    if (this._obj) _s.multiply(this._obj.scale); // visual only, e.g. a prop being swallowed
    _v.copy(this.model.center).multiply(_s).negate().applyQuaternion(this.quat).add(this.position);
    this.look.m.compose(_v, this.quat, _s);
  }
  toLocal(p: THREE.Vector3, out: THREE.Vector3) {
    return out.copy(p).sub(this.position).applyQuaternion(_qi.copy(this.quat).invert()).divideScalar(this.scale).add(this.model.center);
  }
  /** Distance from p to the box surface. */
  distTo(p: THREE.Vector3) {
    _c.copy(p).sub(this.position).applyQuaternion(_qi.copy(this.quat).invert());
    const h = this.half;
    return Math.hypot(Math.max(0, Math.abs(_c.x) - h.x), Math.max(0, Math.abs(_c.y) - h.y), Math.max(0, Math.abs(_c.z) - h.z));
  }

  setHeld(held: boolean, by?: Entity) { this.sys.hold(this, held, by); }
  launch(velocity: THREE.Vector3, by?: Entity, damage?: DamageInfo) { this.sys.launch(this, velocity, by, damage); }
  damage(info: DamageInfo) { this.sys.hurt(this, info); }
}

export interface PropHooks {
  alarm(p: THREE.Vector3, r: number): void;
  detached(t: Thing): void;
  exploded(t: Thing, p: THREE.Vector3, power: number): void;
}

const isElem = (t: DamageType) => t === 'physical' || t === 'kinetic' || t === 'force';

export class PropSys implements PropSystem {
  things: Thing[] = [];
  active: Thing[] = []; // physics or held
  grid = new Grid<Thing>(16);
  driven = new Set<Thing>();
  models: Record<string, Model> = {};
  hooks!: PropHooks;
  private selfImpact: ImpactInfo | null = null;
  private burning = new Set<Thing>();
  private tmp: Thing[] = [];
  private frustum = new THREE.Frustum(); private pm = new THREE.Matrix4(); private sph = new THREE.Sphere();
  stats = { bodies: 0, drawn: 0 };
  /** Recently removed static slots, for rebuilding. */
  onGone: (t: Thing) => void = () => {};

  constructor(private ctx: GameContext, public root: THREE.Object3D, private fx: Fx, private B: Budget) {}

  addModel(m: Model) { this.models[m.id] = m; return m; }
  create(id: string | Model) {
    const m = typeof id === 'string' ? this.models[id] : id;
    const t = new Thing(this, m);
    this.things.push(t);
    return t;
  }
  /** Register a placed thing as static. */
  settle(t: Thing) {
    t.mode = 'static';
    if (t.inGrid) this.grid.remove(t.cell, t);
    t.cell = this.grid.insert(t.position.x, t.position.z, t); t.inGrid = true;
  }
  drive(t: Thing) { t.mode = 'driven'; this.driven.add(t); }

  private unindex(t: Thing) {
    if (t.inGrid) { this.grid.remove(t.cell, t); t.inGrid = false; }
    this.driven.delete(t);
  }
  destroy(t: Thing) {
    if (t.mode === 'gone') return;
    this.unindex(t);
    const i = this.active.indexOf(t); if (i >= 0) this.active.splice(i, 1);
    if ((t.mode === 'static' || t.mode === 'driven') && t.onDetach) { t.onDetach(t); t.onDetach = null; this.dropAbove(t); }
    t.mode = 'gone'; t.held = false; t.health = 0; t.velocity.set(0, 0, 0); t.fire = t.smoke = null;
    this.burning.delete(t);
    t.dropObject();
    this.onGone(t);
    this.dirty = true;
  }
  private dirty = false;

  /** Convert to a free rigid body. */
  detach(t: Thing) {
    if (t.mode === 'gone') return false;
    if (t.mode === 'physics' || t.mode === 'held') { this.wake(t); return true; }
    this.unindex(t);
    const wasStatic = t.mode === 'static';
    t.mode = 'physics'; t.asleep = false; t.sleep = 0; t.age = 0;
    if (wasStatic) t.velocity.set(0, 0, 0);
    this.active.push(t);
    const cb = t.onDetach; t.onDetach = null; cb?.(t);
    this.dropAbove(t);
    if (wasStatic && !t.model.vehicle) this.breakLoose(t);
    this.hooks.detached(t);
    this.enforceBudget();
    return true;
  }
  private dropAbove(t: Thing) {
    const a = t.above; t.above = null;
    if (a && a.mode === 'static') { this.detach(a); a.spin.set(R.sym(1), 0, R.sym(1)); }
  }
  private watched = new Set<Thing>();
  private watch(t: Thing) {
    if (t.mode === 'held' || (t.mode === 'physics' && !t.asleep) || this.watched.size > 400) return;
    const s = (t.seen ??= new Float32Array(6));
    s[0] = t.position.x; s[1] = t.position.y; s[2] = t.position.z; s[3] = t.velocity.x; s[4] = t.velocity.y; s[5] = t.velocity.z;
    this.watched.add(t);
  }
  /** Some callers push props by writing position or velocity directly. */
  checkWatched() {
    for (const t of this.watched) {
      const s = t.seen!, p = t.position, v = t.velocity;
      if (t.mode === 'gone' || t.held || (t.mode === 'physics' && !t.asleep)) { this.watched.delete(t); continue; }
      const dv = Math.abs(v.x - s[3]) + Math.abs(v.y - s[4]) + Math.abs(v.z - s[5]);
      const dp = Math.abs(p.x - s[0]) + Math.abs(p.y - s[1]) + Math.abs(p.z - s[2]);
      if (t.mode === 'driven') { if (dv > 6 && v.lengthSq() > 36) { const keep = v.clone(); this.detach(t); t.velocity.copy(keep); } else this.watch(t); continue; }
      if (dv > 0.5) { const keep = v.clone(); this.detach(t); this.wake(t); t.velocity.copy(keep); this.watched.delete(t); }
      else if (dp > 0.05) { this.detach(t); this.wake(t); t.sync(); this.watched.delete(t); }
    }
  }
  wake(t: Thing) { t.asleep = false; t.sleep = 0; t.rest = 0; }

  private enforceBudget() {
    let n = 0;
    for (const t of this.active) if (!t.asleep && !t.held) n++;
    if (n <= this.B.bodies) return;
    // put the oldest, least important body to rest
    let worst: Thing | null = null, ws = -1;
    for (const t of this.active) {
      if (t.asleep || t.held) continue;
      const s = t.age + (t.temp ? 5 : 0) - (t.armed > 0 ? 20 : 0) + t.position.distanceTo(this.ctx.camera.position) * 0.05;
      if (s > ws) { ws = s; worst = t; }
    }
    if (worst && worst.age > 0.5) { if (worst.temp && !worst.grounded) this.destroy(worst); else { worst.asleep = true; worst.velocity.set(0, 0, 0); worst.spin.set(0, 0, 0); } }
  }

  private breakLoose(t: Thing) {
    const m = t.model, p = t.home ?? t.position;
    const base = _w.set(p.x, t.groundY + 0.2, p.z).clone();
    if (m.anchor > 0) {
      this.fx.burst(base, m.surface === 'wood' ? 'dirt' : 'concrete', 8 + m.anchor, 6);
      sfx(this.ctx, m.surface === 'metal' ? 'impact.metal' : m.surface === 'wood' ? 'impact.wood' : 'impact.heavy', base, 0.7);
    }
    switch (m.fx) {
      case 'hydrant': this.fx.emitter('geyser', base, 1, 40); this.fx.splash(base.x, base.y, base.z, 1.5); this.ctx.events.emitAny('city:hydrant', { point: base }); break;
      case 'sparks': t.look.state = -1; this.fx.sparks(base.x, base.y + 0.3, base.z, 40, 9); this.fx.emitter('sparks', base, 1, 6); sfx(this.ctx, 'world.sparks', base, 0.6); break;
      case 'leaves': this.fx.burst(_v.copy(t.position).setY(t.position.y + t.half.y * 0.6), 'foliage', m.kind === 'tree' ? 50 : 12, 6); break;
      case 'paper': this.fx.flakes(t.position.x, t.position.y, t.position.z, 14, [0xe8e4d8, 0xd0ccc0, 0xf4f0e6]); break;
      case 'trash': this.fx.flakes(t.position.x, t.position.y, t.position.z, 10, [0xd8d4c8, 0x8a6a48, 0x40608a, 0x9a3030], 4, 0.14); break;
    }
    if (m.anchor >= 5) this.ctx.events.emit('world:destroyed', { kind: m.kind === 'tree' ? 'tree' : 'prop', point: t.position.clone(), size: t.radius, byPlayer: t.lastHitByPlayer });
  }

  // ---------- PropSystem ----------
  near(p: THREE.Vector3, r: number, out: Thing[] = this.tmp) {
    out.length = 0;
    this.grid.each(p.x, p.z, r + 8, (t) => { if (t.position.distanceToSquared(p) < (r + t.radius) ** 2 && t.distTo(p) <= r) out.push(t); });
    for (const t of this.driven) if (t.position.distanceToSquared(p) < (r + t.radius) ** 2 && t.distTo(p) <= r) out.push(t);
    for (const t of this.active) if (t.position.distanceToSquared(p) < (r + t.radius) ** 2 && t.distTo(p) <= r) out.push(t);
    return out;
  }
  query(p: THREE.Vector3, r: number, maxMass?: number): Prop[] {
    const res = this.near(p, r, []).filter((t) => maxMass === undefined || t.mass <= maxMass);
    res.sort((a, b) => a.distTo(p) - b.distTo(p));
    for (const t of res) { t.reattach(); this.watch(t); }
    return res;
  }
  /** `opts` extends the contract; `object.userData.mass` works without a cast. */
  spawn(kind: string, p: THREE.Vector3, size: number, object?: THREE.Object3D, opts?: { mass?: number }): Prop {
    const given = validMass(opts?.mass) ? opts!.mass : validMass(object?.userData?.mass) ? object!.userData.mass as number : 0;
    size = clamp(size || 1, 0.2, 40);
    const alias: Record<string, string> = { rock: 'boulder', stone: 'boulder', debris: 'rubble', chunk: 'rubble', concrete: 'rubble', asphalt: 'slab', street: 'slab', glacier: 'ice', beam: 'girder', car: 'sedan', tree: 'girder', log: 'girder', lamppost: 'lamp', box: 'boxes', trash: 'bag', bin: 'litterbin', masonry: 'rubble', wall: 'slab', crystal: 'ice', meteor: 'boulder' };
    const id = this.models[kind] ? kind : this.models[alias[kind]] ? alias[kind] : 'rubble';
    let t: Thing;
    if (object) {
      const box = new THREE.Box3().setFromObject(object);
      const half = box.isEmpty() ? new THREE.Vector3(size / 2, size / 2, size / 2) : box.getSize(new THREE.Vector3()).multiplyScalar(0.5).max(new THREE.Vector3(0.1, 0.1, 0.1));
      const ctr = box.isEmpty() ? new THREE.Vector3() : box.getCenter(new THREE.Vector3()).sub(object.position);
      const base = this.models[id];
      const vol = half.x * half.y * half.z * 8;
      const m: Model = { ...base, id: 'custom', kind, half, center: new THREE.Vector3(), vehicle: undefined, batches: undefined, anchor: 0, mass: given || clamp(vol * (kind === 'ice' ? 500 : 800), 5, 200000), hp: 40 + (given ? given / 800 : vol) * 60, fx: undefined };
      object.removeFromParent(); object.position.copy(ctr).negate();
      t = this.create(m); t.custom = object; void t.object;
    } else {
      t = this.create(id);
      const m = t.model;
      const native = Math.max(m.half.x, m.half.y, m.half.z) * 2;
      if (id === 'girder') t.setScale(size);
      else if (id === 'boulder' || id === 'rubble' || id === 'slab' || id === 'ice') t.setScale(size / (id === 'rubble' ? 1 : native));
      if (id === 'girder') t.mass = 150 * size;
      else if (id === 'boulder' || id === 'rubble' || id === 'slab' || id === 'ice') t.mass = Math.max(5, (id === 'slab' ? 250 : id === 'ice' ? 350 : 500) * size ** 3);
      if (given) t.mass = given;
      t.calcInertia();
    }
    t.kind = kind;
    t.temp = true; t.position.copy(p); t.groundY = this.fx.floorAt(p.x, p.y, p.z);
    t.mode = 'physics'; this.active.push(t); t.sync();
    this.enforceBudget();
    // cap resting rubble
    let temps = 0;
    for (const a of this.active) if (a.temp) temps++;
    if (temps > this.B.bodies * 1.5) { const old = this.active.find((a) => a.temp && !a.held && a !== t); if (old) this.destroy(old); }
    return t;
  }
  remove(prop: Prop) { if (prop instanceof Thing) this.destroy(prop); }

  hold(t: Thing, held: boolean, by?: Entity) {
    if (t.mode === 'gone') return;
    if (held) {
      t.lastHitByPlayer = !by || by.team === 'player';
      if (!this.detach(t)) return;
      t.held = true; t.mode = 'held'; t.by = by; t.armed = 0; t.velocity.set(0, 0, 0); t.spin.set(0, 0, 0);
      t.reattach();
    } else if (t.held) {
      t.held = false; t.mode = 'physics'; this.wake(t);
      if (by) t.by = by;
    }
  }
  launch(t: Thing, v: THREE.Vector3, by?: Entity, damage?: DamageInfo) {
    if (t.mode === 'gone') return;
    t.lastHitByPlayer = !by || by.team === 'player';
    if (!this.detach(t)) return;
    t.held = false; t.mode = 'physics'; this.wake(t);
    t.velocity.copy(v); t.by = by ?? t.by; t.dmg = damage; t.armed = v.lengthSq() > 9 ? 6 : 0; t.hitSet = new Set(); t.age = 0; t.grounded = false;
    const sp = v.length(), k = clamp(6 / (1 + t.radius), 0.8, 8) * clamp(sp / 20, 0.3, 1.5);
    // tumble mostly end over end
    _v.crossVectors(UP, v); if (_v.lengthSq() < 1e-4) _v.set(1, 0, 0);
    t.spin.copy(_v.normalize()).multiplyScalar(k * (t.model.vehicle ? 0.5 : 1)).add(_w.set(R.sym(k), R.sym(k), R.sym(k)).multiplyScalar(0.4));
    if (sp > 5) sfx(this.ctx, (t.mass > 500 ? 'whoosh.large' : 'whoosh.small'), t.position, clamp(0.4 + t.mass / 3000, 0.4, 1), t.mass > 500 ? 0.7 : 1.2);
  }

  // ---------- damage ----------
  private level(by?: Entity) { return by?.level ?? this.ctx.player?.level ?? 1; }

  hurt(t: Thing, info: DamageInfo) {
    if (t.mode === 'gone' || !info) return;
    if (t.held && info.tags?.some((g) => g === 'aoe' || g === 'dot' || g === 'explosion')) return;
    let base = (info.amount || 0) / powerScale(this.level(info.source));
    let power = clamp(base * 0.4, 0, 100);
    // An ordinary punch or kick bruises things; only empowered melee wrecks them.
    const melee = info.abilityId === 'base.melee';
    if (melee) {
      const md = this.ctx.kit?.stats?.meleeDestruction ?? 0;
      if (md <= 0 && base < 25) { base *= t.model.vehicle || t.model.anchor > 3 ? 0.25 : 0.6; power = Math.min(power, 3); }
      else power = Math.max(power, Math.min(100, md));
    }
    t.lastHitByPlayer = info.source?.team === 'player';
    if (info.source) t.by = info.source;
    let pt = info.point ?? t.position;
    if (info.source && pt.distanceToSquared(t.position) < 1e-4) pt = _w.copy(info.source.position).setY(info.source.position.y + 1.1).lerp(t.position, 0.3).clone();
    const dir = info.knockback && info.knockback.lengthSq() > 0 ? info.knockback.clone().normalize() : info.source ? t.position.clone().sub(info.source.position).normalize() : undefined;
    let knock = info.knockback ? info.knockback.length() : undefined;
    if (melee && t.model.vehicle && knock !== undefined && power < 8) knock = Math.min(knock, 2);
    this.applyHit(t, pt, power, base, info.type ?? 'physical', dir, knock, true);
    // Survivors stay grabbable: callers treat health <= 0 as destroyed.
    if ((t.mode as Mode) !== 'gone' && t.health < 1) t.health = 1;
  }

  impact(i: ImpactInfo) {
    if (i === this.selfImpact || !(i.power > 0)) return;
    const list = this.near(i.point, Math.max(0.3, i.radius), []);
    let loosened = 0;
    for (const t of list) {
      if (t.held) continue; // held props survive area damage; direct Prop.damage still applies
      const d = t.distTo(i.point);
      const f = i.radius > 0.5 ? 1 - 0.6 * clamp(d / i.radius, 0, 1) : 1;
      const pw = i.power * f;
      t.lastHitByPlayer = !!i.byPlayer;
      if (i.byPlayer && this.ctx.player) t.by = this.ctx.player; else if (!i.byPlayer && t.armed <= 0) t.by = undefined;
      _n.copy(t.position).sub(i.point);
      if (i.dir && i.radius < 4) _n.normalize().lerp(i.dir, 0.7);
      const dir = _n.lengthSq() > 1e-6 ? _n.normalize().clone() : new THREE.Vector3(0, 1, 0);
      // contact point on the surface
      const hit = i.point.clone().lerp(t.position, d > 0 ? clamp(1 - t.radius * 0.6 / Math.max(0.01, i.point.distanceTo(t.position)), 0, 1) : 0);
      if (loosened > this.B.bodies && t.mode === 'static' && !t.model.vehicle) { if (pw > t.model.anchor) { this.shatter(t, false); } continue; }
      const before = t.mode;
      this.applyHit(t, hit, pw, pw * 6, i.type, dir, undefined, i.radius < 3);
      if (before !== t.mode) loosened++;
      if (t.mode !== 'gone' && t.health < 1) t.health = 1;
    }
  }

  applyHit(t: Thing, pt: THREE.Vector3, power: number, dmg: number, type: DamageType, dir: THREE.Vector3 | undefined, knock: number | undefined, focused: boolean) {
    const m = t.model, L = t.look;
    const phys = isElem(type);
    if (type === 'cold') { L.frost = Math.min(1, L.frost + 0.5 + power / 20); this.burning.add(t); this.extinguish(t); dmg *= 0.6; }
    else if (L.frost > 0.3 && phys) { dmg *= 1.8; }
    if (type === 'electric') { L.shock = 1; this.burning.add(t); this.fx.sparks(pt.x, pt.y, pt.z, 16, 7, undefined, ZAP); }
    if (type === 'fire') { L.frost = 0; dmg *= m.surface === 'concrete' || m.surface === 'asphalt' ? 0.3 : 1; }
    t.health -= dmg;

    if (m.vehicle) {
      if ((phys && power > 3) || power > 8) this.dent(t, pt, clamp(power / 30, 0.08, 0.6) * (focused ? 1 : 0.7));
      if (power > 3 || dmg > 10) { if (L.glass < 0.5 && power > 6) { this.fx.burst(pt, 'glass', 14, 6, dir); sfx(this.ctx, 'destruction.glass', pt, 0.6); } L.glass = Math.min(1, L.glass + power / 25 + dmg / 150); }
      if (phys) { this.fx.sparks(pt.x, pt.y, pt.z, 6 + power, 7, dir); sfx(this.ctx, 'impact.metal', pt, clamp(0.4 + power / 20, 0.4, 1), R.range(0.85, 1.15)); }
      if (type === 'fire' && !t.wrecked && (power >= 6 || t.health < t.maxHealth * 0.7)) this.ignite(t, 12);
      if (type === 'electric' && R.chance(0.3)) this.ignite(t, 10);
      const push = (knock ?? power * 0.9) * clamp(Math.sqrt(1500 / t.mass), 0.25, 1.3) * (phys ? 1 : 0.5);
      if (t.mode !== 'held' && (push > 3.5 || (t.mode === 'physics' && push > 1))) {
        this.detach(t);
        this.shove(t, dir, Math.min(push, 45), pt);
      } else if (t.mode === 'driven' && power >= 2) { this.detach(t); this.shove(t, dir, 2, pt); }
      else if (t.mode === 'static' && t.alarmT <= 0 && R.chance(0.35) && m.vehicle.kind === 'car') { t.alarmT = 8; this.burning.add(t); this.carAlarm(t); }
      this.checkVehicle(t, power);
      return;
    }
    // props
    if (type === 'fire' && (m.surface === 'wood' || m.fx === 'leaves' || m.fx === 'paper' || m.fx === 'trash')) this.ignite(t, 10);
    if (m.fx === 'explode' && (t.health <= 0 || type === 'fire')) { if (t.fuse < 0) { t.fuse = this.blasting ? R.range(2, 4) : type === 'fire' ? 0.8 : 0.15; this.burning.add(t); } }
    const loose = t.mode !== 'static' || power >= m.anchor || (m.anchor <= 3 && dmg > 3) || t.health <= 0;
    if (m.fx === 'leaves' && power > 1) this.fx.burst(pt, 'foliage', 10, 5, dir);
    if (!loose) { if (power > 2) this.fx.burst(pt, m.surface, 5, 5, dir); return; }
    if (t.health <= 0 && m.brittle && (power > m.anchor * 0.5 || t.mode !== 'static' || !phys)) {
      if (t.mode === 'static') this.breakLoose(t);
      this.shatter(t, true, dir); return;
    }
    if (t.mode === 'held') return;
    const wasAnchored = t.mode === 'static' && m.anchor > 0;
    this.detach(t);
    const push = (knock ?? 3 + power * 1.1) * clamp(Math.sqrt(200 / Math.max(20, t.mass)), 0.35, 1.8) * (phys ? 1 : 0.45);
    this.shove(t, dir, Math.min(push, 40), pt);
    if (wasAnchored && t.half.y > 1.5 && dir) { t.spin.crossVectors(UP, dir).multiplyScalar(2.5); t.velocity.multiplyScalar(0.6); }
  }

  private shove(t: Thing, dir: THREE.Vector3 | undefined, sp: number, pt: THREE.Vector3) {
    _v.copy(dir ?? _w.set(R.sym(), 0, R.sym())); _v.y = Math.max(_v.y, 0); _v.normalize();
    _v.y += 0.25 + Math.min(0.5, sp / 40); _v.normalize().multiplyScalar(sp);
    t.velocity.add(_v);
    _r.copy(pt).sub(t.position).clampLength(0, t.radius);
    _w.crossVectors(_r, _v).multiplyScalar(1.5 / Math.max(0.3, t.radius * t.radius));
    t.spin.add(_w).add(_r.set(R.sym(), R.sym(), R.sym()).multiplyScalar(sp * 0.12)).clampLength(0, 12);
    t.grounded = false;
    if (sp > 10 && t.by) { t.armed = Math.max(t.armed, 2); t.hitSet ??= new Set(); }
  }

  dent(t: Thing, pt: THREE.Vector3, depth: number) {
    const L = t.look, h = t.model.half, c = t.model.center;
    t.toLocal(pt, _v);
    _v.x = clamp(_v.x, -h.x, h.x); _v.y = clamp(_v.y, 0.3, c.y + h.y); _v.z = clamp(_v.z, -h.z, h.z);
    // push onto the nearest face
    const fx = Math.abs(_v.x) / h.x, fz = Math.abs(_v.z) / h.z;
    if (fx < 0.7 && fz < 0.7 && _v.y < c.y + h.y * 0.5) { if (fx > fz) _v.x = Math.sign(_v.x || 1) * h.x; else _v.z = Math.sign(_v.z || 1) * h.z; }
    if (L.dent.w > 0) {
      const far = Math.hypot(L.dent.x - _v.x, L.dent.y - _v.y, L.dent.z - _v.z);
      if (far < 1) depth = Math.min(0.7, Math.max(L.dent.w, depth) + depth * 0.4);
      else { L.crush = Math.min(1, L.crush + L.dent.w * 0.6); }
    }
    const big = t.mass > 5000 ? 1.6 : 1;
    L.dent.set(_v.x, _v.y, _v.z, depth * big);
    L.crush = Math.min(1, L.crush + depth * 0.35);
  }

  private checkVehicle(t: Thing, power: number) {
    if (t.wrecked) { t.health = 1; return; }
    const v = t.model.vehicle!;
    const fuel = v.kind !== 'cablecar' && v.kind !== 'tram';
    if (t.health <= 0) {
      if (!fuel) { t.wrecked = true; t.look.crush = Math.max(t.look.crush, 0.6); t.look.state = 0; this.fx.burst(t.position, t.surface, 40, 10); this.emitDestroyed(t); if (v.kind === 'cablecar') this.ignite(t, 15); return; }
      if (t.fuse < 0) { t.fuse = this.blasting ? R.range(2.5, 6) : power > 30 ? R.range(0.05, 0.4) : R.range(0.6, 2.5); this.ignite(t, 10); this.burning.add(t); }
      t.health = 1;
    } else if (t.health < t.maxHealth * 0.35) { if (fuel) this.ignite(t, 14); }
    else if (t.health < t.maxHealth * 0.65 && !t.smoke && fuel) {
      t.smoke = this.fx.emitter('smoke', t.position, 1, 25, this.follow(t, v.engine, v.hgt * 0.6)); t.smoke.power = 0.4;
    }
  }
  private follow(t: Thing, z: number, y: number) {
    const out = new THREE.Vector3();
    return () => (t.mode === 'gone' || t.wet ? null : out.set(0, y, z).sub(t.model.center).multiplyScalar(t.scale).applyQuaternion(t.quat).add(t.position));
  }
  ignite(t: Thing, dur: number) {
    if (t.wet || t.mode === 'gone') return;
    t.burn = Math.max(t.burn, dur); this.burning.add(t);
    if (t.smoke) { t.smoke.life = 0; t.smoke = null; }
    if (!t.fire || t.fire.age >= t.fire.life) {
      const v = t.model.vehicle;
      const size = v ? clamp(v.len / 4.5, 0.9, 2.2) : clamp(t.radius * 0.5, 0.4, 1.6);
      t.fire = this.fx.emitter('fire', t.position, size, dur, v ? this.follow(t, t.wrecked ? 0 : v.engine * 0.8, v.hgt * 0.55) : this.follow(t, 0, t.model.center.y));
    } else t.fire.life = Math.max(t.fire.life, t.fire.age + dur);
  }
  extinguish(t: Thing) { t.burn = 0; if (t.fire) { t.fire.life = 0; t.fire = null; } if (t.fuse > 0.5) t.fuse = -1; }
  private alarms = 0;
  private carAlarm(t: Thing) {
    if (this.alarms > 1) return;
    try { const h = this.ctx.audio?.play('world.caralarm', { at: t.position.clone(), volume: 0.6, duration: 7 }); if (h) { this.alarms++; this.fx.after(8, () => this.alarms--); } } catch { /* optional */ }
  }
  private emitDestroyed(t: Thing) {
    this.ctx.events.emit('world:destroyed', { kind: 'vehicle', point: t.position.clone(), size: t.radius, byPlayer: t.lastHitByPlayer });
  }

  private blasting = false;
  explode(t: Thing) {
    const v = t.model.vehicle, p = t.position.clone();
    const size = v ? clamp(0.7 + v.len / 12, 1, 2.2) : 0.8;
    const by = t.by, byPlayer = t.lastHitByPlayer;
    t.fuse = -1;
    if (v) {
      t.wrecked = true; t.health = 1;
      if (t.fire) { t.fire.life = 0; t.fire = null; }
      this.detach(t);
      t.look.char = Math.max(t.look.char, 0.75); t.look.crush = Math.max(t.look.crush, 0.55); t.look.glass = 1; t.look.state = 0; t.look.heat = 1;
      if (!t.held) { t.velocity.multiplyScalar(0.3); t.velocity.y += 5 / Math.sqrt(size); t.velocity.x += R.sym(1.5); t.velocity.z += R.sym(1.5); t.spin.add(_v.set(R.sym(1.8), R.sym(1), R.sym(1.8))); }
      this.ignite(t, R.range(18, 28));
      this.emitDestroyed(t);
    } else this.destroy(t);
    this.fx.explosion(p, size);
    const power = v ? 14 + size * 6 : 14, radius = 7 * size + 2;
    this.worldImpact({ point: p, radius, power, type: 'fire', byPlayer });
    // blast other things with physical force
    this.blasting = true;
    for (const o of this.near(p, radius, [])) {
      if (o === t || o.held) continue;
      const d = o.distTo(p), f = 1 - d / (radius + 1);
      o.lastHitByPlayer = byPlayer; if (by) o.by = by;
      const dir = o.position.clone().sub(p).normalize();
      if (o.model.vehicle) { this.applyHit(o, o.position, power * f, 45 * f, 'physical', dir, 8 * f, false); if (f > 0.4 && R.chance(0.4)) this.ignite(o, 10); }
      else if (o.model.fx === 'explode' && R.chance(0.6)) { this.detach(o); this.shove(o, dir, 8 * f, o.position); }
      else this.applyHit(o, o.position, power * f, 60 * f, 'physical', dir, undefined, false);
    }
    this.blasting = false;
    this.blastEntities(p, radius, 30 * size, by, byPlayer);
    this.hooks.exploded(t, p, power);
    this.ctx.events.emitAny('city:explosion', { point: p, radius, byPlayer });
  }
  private worldImpact(i: ImpactInfo) {
    this.selfImpact = i;
    try { this.ctx.destruction.impact(i); } finally { this.selfImpact = null; }
  }
  isSelf(i: ImpactInfo) { return i === this.selfImpact; }

  private blastEntities(p: THREE.Vector3, r: number, base: number, by: Entity | undefined, byPlayer: boolean) {
    const src = by ?? (byPlayer ? this.ctx.player : undefined);
    if (!this.ctx.entities || !this.ctx.combat) return;
    const targets = src ? this.ctx.entities.hostiles(src.team, p, r) : this.ctx.entities.query(p, r, (e) => e.team === 'monster');
    for (const e of targets) {
      if (!e.alive || e === src) continue;
      const f = 1 - 0.5 * clamp(e.position.distanceTo(p) / r, 0, 1);
      const kb = e.position.clone().sub(p).setY(0).normalize().multiplyScalar(10 * f).setY(6 * f);
      this.ctx.combat.damage(e, { amount: base * f * powerScale(this.level(src ?? e)), type: 'fire', source: src, point: e.position.clone(), knockback: kb, tags: ['aoe', 'explosion', 'thrown'] });
    }
  }

  shatter(t: Thing, loud: boolean, dir?: THREE.Vector3) {
    if (t.mode === 'gone') return;
    const m = t.model, amt = clamp(t.radius * t.radius * 30, 10, 160);
    this.fx.burst(t.position, m.surface, loud ? amt : amt * 0.4, 6 + t.velocity.length() * 0.3, dir);
    if (loud) {
      if (m.fx === 'paper') this.fx.flakes(t.position.x, t.position.y, t.position.z, 24, [0xe8e4d8, 0xc8b090, 0xa98458]);
      if (m.fx === 'trash') this.fx.flakes(t.position.x, t.position.y, t.position.z, 20, [0xd8d4c8, 0x8a6a48, 0x40608a, 0x1c1d20]);
      if (m.fx === 'leaves') this.fx.burst(t.position, 'foliage', 20, 6);
      if (m.id === 'shelter') this.fx.burst(t.position, 'metal', 25, 9);
      sfx(this.ctx, m.surface === 'glass' ? (m.id === 'ice' ? 'ice.shatter' : 'destruction.glass') : m.surface === 'wood' ? 'destruction.wood' : t.radius > 1 ? 'destruction.crumble' : 'impact.medium', t.position, 0.8);
      // big chunks split into smaller grabbable rubble
      if ((m.surface === 'concrete' || m.surface === 'asphalt') && t.radius > 1.2 && this.active.length < this.B.bodies) {
        for (let i = 0; i < 3; i++) {
          const c = this.spawn('rubble', _w.copy(t.position).add(_v.set(R.sym(0.6), 0.3, R.sym(0.6))).clone(), t.radius * R.range(0.4, 0.6)) as Thing;
          c.velocity.set(R.sym(5), R.range(3, 7), R.sym(5)).addScaledVector(t.velocity, 0.2);
        }
      }
    }
    this.destroy(t);
  }

  // ---------- simulation ----------
  update(dt: number) {
    if (this.dirty) { this.things = this.things.filter((t) => t.mode !== 'gone'); this.dirty = false; }
    for (const t of this.burning) this.tickBurn(t, dt);
    const cam = this.ctx.camera.position;
    let n = 0;
    for (let i = this.active.length - 1; i >= 0; i--) {
      const t = this.active[i];
      if (!t) continue;
      if (t.held) { t.sync(); continue; }
      if (t.armed > 0) t.armed -= dt;
      if (t.asleep) {
        t.rest += dt;
        if (t.velocity.lengthSq() > 0.01) this.wake(t); // someone pushed it directly
        else {
          const d = t.position.distanceToSquared(cam);
          if ((t.temp && (t.rest > 90 || d > 300 * 300)) || d > 450 * 450) this.destroy(t);
          continue;
        }
      }
      n++;
      t.age += dt;
      const sp = t.velocity.length();
      const steps = clamp(Math.ceil((sp * dt) / Math.max(0.4, Math.min(t.half.x, t.half.y, t.half.z) * 1.5 + 0.3)), 1, 4);
      const h = dt / steps;
      this.sweep(t, dt, sp);
      for (let s = 0; s < steps && t.mode === 'physics'; s++) this.step(t, h);
      if (t.mode !== 'physics') continue;
      if (sp > 6) this.hitOthers(t, sp, dt);
      if (t.mode !== 'physics') continue;
      if (sp > 14 && (t.burn > 0 || (t.radius > 0.8 && (t.surface === 'concrete' || t.surface === 'asphalt' || t.surface === 'dirt')))) {
        t.trailT -= dt;
        if (t.trailT <= 0) { t.trailT = 0.03; this.fx.trail(t.position.x, t.position.y, t.position.z, clamp(t.radius * 0.6, 0.4, 3), t.burn > 0); }
      }
      t.sync();
      if (t.position.y < -200 || !Number.isFinite(t.position.x)) this.destroy(t);
    }
    this.stats.bodies = n;
  }

  private tickBurn(t: Thing, dt: number) {
    const L = t.look;
    if (t.alarmT > 0) { t.alarmT -= dt; L.state = t.alarmT > 0 && !t.wrecked && (t.alarmT * 2.5) % 1 < 0.5 ? 2 : 0; }
    L.shock = Math.max(0, L.shock - dt * 1.5);
    L.frost = Math.max(0, L.frost - dt * 0.04);
    if (t.fuse >= 0) { t.fuse -= dt; if (t.fuse < 0) { this.explode(t); if (t.mode === 'gone') return; } }
    if (t.burn > 0) {
      t.burn -= dt;
      L.char = Math.min(1, L.char + dt * 0.08);
      L.heat = Math.min(1, t.burn / 5) * (t.wrecked ? 0.8 : 0.3);
      if (t.model.vehicle) { if (!t.wrecked) { t.health -= dt * t.maxHealth * 0.05; if (t.fuse >= 0) t.health = Math.max(1, t.health); this.checkVehicle(t, 5); } }
      else if (t.burn <= 0 || L.char >= 1) {
        if (t.model.brittle || t.mass < 100) { this.fx.burst(t.position, 'wood', 10, 3); this.destroy(t); return; }
        t.burn = 0;
      }
      if (t.burn <= 0) { t.fire = null; if (t.wrecked) t.smoke = this.fx.emitter('smoke', t.position, 1.3, 20, this.follow(t, 0, 1)); }
    } else L.heat = Math.max(0, L.heat - dt * 0.2);
    if (t.burn <= 0 && t.alarmT <= 0 && t.fuse < 0 && L.shock <= 0 && L.frost <= 0 && L.heat <= 0) this.burning.delete(t);
  }

  /** Raycast ahead so fast bodies don't tunnel through walls. */
  private sweep(t: Thing, dt: number, sp: number) {
    if (sp < 4) return;
    const reach = sp * dt + Math.min(t.radius, Math.max(t.half.x, t.half.z) * 0.8);
    _v.copy(t.velocity).divideScalar(sp);
    const hit = this.ctx.world.raycast(t.position, _v, reach);
    if (!hit || hit.normal.y > 0.7) return; // floors are handled by contacts
    const vn = t.velocity.dot(hit.normal);
    if (vn >= 0) return;
    const back = Math.max(0, hit.dist - Math.min(t.half.x, t.half.z, 1.5));
    if (back < sp * dt) t.position.addScaledVector(_v, back);
    else return;
    _n.copy(hit.normal);
    this.collideWorld(t, hit.point, _n.clone(), -vn, hit.surface);
  }

  private collideWorld(t: Thing, pt: THREE.Vector3, n: THREE.Vector3, imp: number, surf: SurfaceKind) {
    _r.copy(pt).sub(t.position).clampLength(0, t.radius * 0.7);
    this.impulse(t, _r, n, imp, 0.25);
    t.velocity.multiplyScalar(0.7);
    this.onImpact(t, pt, n, imp, surf, true);
  }

  private impulse(t: Thing, r: THREE.Vector3, n: THREE.Vector3, speedIn: number, e: number) {
    // effective mass along n
    _qi.copy(t.quat).invert();
    const rn = _c.crossVectors(r, n).applyQuaternion(_qi);
    const k = 1 / t.mass + rn.x * rn.x * t.invI.x + rn.y * rn.y * t.invI.y + rn.z * rn.z * t.invI.z;
    const j = ((1 + e) * speedIn) / k;
    t.velocity.addScaledVector(n, j / t.mass);
    rn.multiply(t.invI).multiplyScalar(j).applyQuaternion(t.quat);
    t.spin.add(rn);
    return j;
  }

  private step(t: Thing, h: number) {
    const W = this.ctx.world, p = t.position, v = t.velocity;
    v.y -= (t.armed > 0 && !t.grounded && t.dmg ? 9.81 : 20) * h; // thrown arcs match the engine's aim lead
    v.multiplyScalar(1 - 0.05 * h);
    t.spin.multiplyScalar(1 - 0.3 * h);
    p.addScaledVector(v, h);
    const w = t.spin.length();
    if (w > 1e-4) { _q.setFromAxisAngle(_v.copy(t.spin).divideScalar(w), w * h); t.quat.premultiply(_q).normalize(); }

    let floor = W.floorHeight(p.x, p.z, p.y + Math.max(0.5, t.half.y));
    if (!Number.isFinite(floor)) floor = -1e4;
    const sea = W.seaLevel ?? 0;
    if (p.y - t.radius < sea + 0.5 && floor < sea && W.isWater(p.x, p.z)) {
      if (p.y < sea) {
        if (!t.wet) {
          t.wet = true; this.extinguish(t); t.fuse = -1;
          if (v.y < -4) { this.fx.splash(p.x, sea, p.z, clamp(t.radius, 0.5, 8)); sfx(this.ctx, 'world.splash', p, 0.8); }
        }
        const floats = t.model.vehicle?.kind === 'boat' || t.model.vehicle?.kind === 'ferry' || t.surface === 'wood' || t.kind === 'ice';
        v.multiplyScalar(Math.exp(-3 * h)); t.spin.multiplyScalar(Math.exp(-3 * h));
        v.y += (floats ? 20 + clamp((sea - p.y) * 30, -10, 30) : 14) * h;
        if (floats && t.model.vehicle) { // right itself
          _v.set(0, 1, 0).applyQuaternion(t.quat); t.spin.addScaledVector(_w.crossVectors(_v, UP), 8 * h);
        }
        if (!floats && p.y < sea - 12) { this.destroy(t); return; }
        t.grounded = floats;
        if (floats) this.trySleep(t, h);
        return;
      }
    } else t.wet = false;

    // walls at low speed
    if (t.radius < 6) {
      const cr = Math.min(Math.max(t.half.x, t.half.z) * 0.8, 2.5);
      _w.set(p.x, Math.max(floor, p.y - t.half.y) + 0.4, p.z);
      const ox = _w.x, oz = _w.z;
      _n.set(0, 0, 0);
      if (W.collide(_w, cr, Math.max(0.5, t.half.y * 2 - 0.4), _n)) {
        const dx = _w.x - ox, dz = _w.z - oz, dl = Math.hypot(dx, dz);
        if (dl > 1e-5 && dl < 5) {
          p.x += dx; p.z += dz;
          if (_n.lengthSq() < 0.5) _n.set(dx / dl, 0, dz / dl);
          _n.y = 0; _n.normalize();
          const vn = v.dot(_n);
          if (vn < 0) {
            if (-vn > 6) this.collideWorld(t, p.clone().addScaledVector(_n, -cr), _n.clone(), -vn, 'concrete');
            else v.addScaledVector(_n, -vn * 1.2);
            if (t.mode !== 'physics') return;
          }
        }
      }
    }

    // ground contacts at box corners
    t.grounded = false;
    if (p.y - t.radius > floor + 0.5) return;
    _m3.setFromMatrix4(t.look.m.makeRotationFromQuaternion(t.quat));
    const E = _m3.elements, hx = t.half.x * 0.92, hy = t.half.y * 0.95, hz = t.half.z * 0.92;
    // sample slope for big bodies
    let gx = 0, gz = 0;
    if (t.radius > 1.2) {
      const d = 1.5, f1 = W.floorHeight(p.x + d, p.z, p.y + 1), f2 = W.floorHeight(p.x, p.z + d, p.y + 1);
      if (Math.abs(f1 - floor) < 1) gx = (f1 - floor) / d; if (Math.abs(f2 - floor) < 1) gz = (f2 - floor) / d;
    }
    const N = this._gn.set(-gx, 1, -gz).normalize();
    let maxPen = 0, maxImp = 0, contacts = 0;
    const cs = this._cs;
    for (let i = 0; i < 8; i++) {
      const sx = i & 1 ? hx : -hx, sy = i & 2 ? hy : -hy, sz = i & 4 ? hz : -hz;
      const rx = E[0] * sx + E[3] * sy + E[6] * sz, ry = E[1] * sx + E[4] * sy + E[7] * sz, rz = E[2] * sx + E[5] * sy + E[8] * sz;
      const pen = floor + gx * rx + gz * rz - (p.y + ry);
      if (pen > 0) { cs[contacts++].set(rx, ry, rz); if (pen > maxPen) maxPen = pen; }
    }
    if (!contacts) return;
    t.grounded = true; t.groundY = floor;
    p.y += Math.min(maxPen, 1.0) * 0.8;
    const e = t.model.vehicle ? 0.2 : t.surface === 'metal' ? 0.3 : 0.22;
    for (let it = 0; it < 3; it++) for (let i = 0; i < contacts; i++) {
      const r = cs[(i + it) % contacts];
      _v.crossVectors(t.spin, r).add(v);
      const vn = _v.dot(N);
      if (vn >= 0) continue;
      if (-vn > maxImp) maxImp = -vn;
      const tv = this._tv.copy(_v).addScaledVector(N, -vn);
      const j = this.impulse(t, r, N, -vn, -vn > 3 && it === 0 ? e : 0);
      const tl = tv.length();
      if (tl > 1e-3) {
        tv.divideScalar(tl);
        // wheeled vehicles roll along their axis when upright
        let mu = 0.6;
        if (t.model.vehicle && E[4] > 0.8) { const along = Math.abs(tv.x * E[6] + tv.z * E[8]); mu = 0.75 - 0.6 * along * (t.wrecked ? 0.3 : 1); }
        const jt = Math.min(tl, (mu * j) / t.mass * 1.5 + 0.0);
        this.impulse(t, r, tv, Math.min(jt, tl) * 0.8, 0);
      }
    }
    if (t.model.vehicle && E[4] > 0.8) v.multiplyScalar(Math.exp(-0.8 * h));
    t.spin.multiplyScalar(Math.exp(-(contacts >= 3 ? 4 : 1) * h));
    if (maxImp > 5) this.onImpact(t, this._ip.set(p.x, floor, p.z), N, maxImp, W.surfaceAt(p.x, p.z), false);
    if (t.mode === 'physics') this.trySleep(t, h);
  }
  private _gn = new THREE.Vector3(); private _tv = new THREE.Vector3(); private _ip = new THREE.Vector3();
  private _cs = Array.from({ length: 8 }, () => new THREE.Vector3());

  private trySleep(t: Thing, h: number) {
    if (t.velocity.lengthSq() < 0.5 && t.spin.lengthSq() < 0.6) {
      t.sleep += h;
      if (t.sleep > 0.5) { t.asleep = true; t.velocity.set(0, 0, 0); t.spin.set(0, 0, 0); t.armed = 0; t.dmg = undefined; t.hitSet = null; }
    } else t.sleep = 0;
    if (t.age > 20 && t.grounded) { t.velocity.multiplyScalar(0.9); t.spin.multiplyScalar(0.9); }
  }

  /** Destruction power delivered by this body hitting at `sp`. */
  impactPower(t: Thing, sp: number) {
    const ke = 0.5 * t.mass * sp * sp; // joules
    // 25kg@20m/s=5kJ -> ~2 ; 1500kg@30m/s=675kJ -> ~22 ; 12000kg@50 -> ~60
    return clamp(Math.pow(ke / 1000, 0.5) * 0.85, 0, 100);
  }

  private onImpact(t: Thing, pt: THREE.Vector3, n: THREE.Vector3, imp: number, surf: SurfaceKind, wall: boolean) {
    const now = U.uTime.value;
    if (now - t.lastImpact < 0.15) return;
    t.lastImpact = now;
    const m = t.model, power = this.impactPower(t, imp);
    const armed = t.armed > 0;
    if (imp > 6) {
      const amt = clamp((power * 2.5 + t.radius * 4) * (m.vehicle && !wall ? 0.4 : 1), 3, 120);
      if (t.mass > 150 || imp > 12 || armed) this.fx.burst(pt, surf === 'water' ? 'water' : surf, amt, clamp(imp * 0.4, 3, 16), n);
      if (m.surface === 'metal') this.fx.sparks(pt.x, pt.y + 0.1, pt.z, clamp(imp * 1.5, 4, 40), 8);
      sfx(this.ctx, t.mass > 800 ? 'impact.heavy' : m.surface === 'metal' ? 'impact.metal' : m.surface === 'wood' ? 'impact.wood' : 'impact.light', pt, clamp(imp / 25, 0.2, 1), R.range(0.85, 1.15));
      if (t.mass > 500) this.fx.shake(pt, clamp(power / 40, 0, 0.8), 0.4, 50);
    }
    if (armed && imp > 8) {
      if (power >= 3 || (t.dmg && wall)) this.worldImpact({ point: pt.clone(), radius: clamp(t.radius * 1.3 + power * 0.08, 1, 14), power: Math.max(power, 3), type: t.dmg?.type ?? 'physical', dir: n.clone().negate(), byPlayer: t.by ? t.by.team === 'player' : t.lastHitByPlayer });
      if (t.mass > 300) {
        this.hooks.alarm(pt, 25);
        // splash damage around heavy landings
        if (this.ctx.entities && power > 10) for (const e of this.targets(t, pt, t.radius + 2)) this.damageEntity(t, e, imp * 0.5);
      }
      this.ctx.events.emitAny('city:propImpact', { prop: t, point: pt.clone(), normal: n.clone(), speed: imp, power, by: t.by });
      if (imp > 15 || !wall) t.armed = Math.min(t.armed, wall ? 1 : 0.6);
    }
    if (m.vehicle) {
      if (imp > 7) {
        const lp = pt.clone();
        this.dent(t, lp, clamp((imp - 5) / 40, 0.1, 0.6));
        if (imp > 12) { t.look.glass = Math.min(1, t.look.glass + 0.5); this.fx.burst(pt, 'glass', 12, 6, n); }
        t.health -= (imp - 6) * 3.2 * (t.maxHealth / 100) * (armed ? 1.3 : 1);
        this.checkVehicle(t, imp);
      }
    } else if (imp > 8) {
      t.health -= (imp - 6) * (armed ? 4 : 1.5) * Math.max(1, t.maxHealth / 60);
      if (m.fx === 'explode' && ((armed && t.dmg) || t.health <= 0) && t.fuse < 0) { t.fuse = 0.02; this.burning.add(t); }
      else if (m.brittle && (t.health <= 0 || (armed && imp > 14))) this.shatter(t, true, n);
      else if (t.health < 1) t.health = 1;
    }
  }

  private targets(t: Thing, p: THREE.Vector3, r: number): Entity[] {
    const ents = this.ctx.entities;
    if (!ents) return [];
    if (t.by) return ents.hostiles(t.by.team, p, r);
    return ents.query(p, r, (e) => e.team === 'monster' || (e.team === 'player' && t.mass > 300 && !t.lastHitByPlayer));
  }

  private damageEntity(t: Thing, e: Entity, sp: number) {
    if (!e.alive || e === t.by || t.hitSet?.has(e) || !this.ctx.combat) return;
    (t.hitSet ??= new Set()).add(e);
    // 25 kg crate at 20 m/s ~ 14 ; car at 30 m/s ~ 60
    const base = clamp(4 + Math.sqrt(t.mass) * 0.9 * (sp / 20) + sp * 0.25, 4, 160) * (t.mass < 100 ? 1.3 : 1);
    const kb = t.velocity.clone().setY(0).normalize().multiplyScalar(clamp(sp * 0.4 * Math.sqrt(t.mass / Math.max(50, e.mass || 80)), 2, 25));
    kb.y = clamp(sp * 0.2, 2, 10);
    let info: DamageInfo;
    if (t.dmg && t.dmg.amount > 0) info = { ...t.dmg, source: t.dmg.source ?? t.by, point: t.position.clone(), knockback: t.dmg.knockback ?? kb, tags: [...new Set([...(t.dmg.tags ?? []), 'thrown'])] };
    else {
      const scale = powerScale(this.level(t.by ?? e));
      info = { amount: base * scale * (e.team === 'player' ? 0.25 : 1), type: t.burn > 0 ? 'fire' : 'physical', source: t.by, point: t.position.clone(), knockback: kb, tags: ['thrown'] };
    }
    this.ctx.combat.damage(e, info);
  }

  private hitOthers(t: Thing, sp: number, dt: number) {
    // entities
    if ((t.armed > 0 || (sp > 9 && t.mass > 200)) && this.ctx.entities) {
      const reach = t.radius + sp * dt;
      for (const e of this.targets(t, t.position, reach)) {
        if (t.hitSet?.has(e) || e === t.by) continue;
        _w.copy(e.position); _w.y = clamp(t.position.y, e.position.y, e.position.y + (e.height || 1.8));
        if (t.distTo(_w) > (e.radius || 0.5) + sp * dt + 0.2) continue;
        const at = t.position.clone();
        this.damageEntity(t, e, sp);
        this.fx.burst(at, t.surface === 'metal' ? 'metal' : t.surface, 10, 8);
        sfx(this.ctx, 'impact.heavy', at, 0.8);
        const ratio = (e.mass || 80) / t.mass;
        if (t.model.vehicle) { this.dent(t, _w, 0.3); t.health -= 25 * Math.min(2, 0.5 + ratio); this.checkVehicle(t, 15); }
        if (ratio > 0.3) { t.velocity.multiplyScalar(-0.15 + 0.3 / (1 + ratio)); t.velocity.y += 3; }
        else t.velocity.multiplyScalar(0.85);
        if (t.model.fx === 'explode' && t.armed > 0) { t.fuse = 0.01; this.burning.add(t); }
        else if (t.model.brittle && t.armed > 0) { this.shatter(t, true); return; }
        break;
      }
    }
    // other things
    const list = this.near(t.position, 0.1, this._near);
    for (let i = 0; i < list.length; i++) {
      const o = list[i];
      if (o === t || o.held || o.mode === 'gone') continue;
      if (!this.overlap(t, o)) continue;
      const rel = _v.copy(t.velocity).sub(o.velocity), rs = rel.length();
      if (rs < 4) continue;
      const power = this.impactPower(t, rs);
      const dir = o.position.clone().sub(t.position).setY(0).normalize();
      if (o.mode === 'static' && !o.model.vehicle && power < o.model.anchor * 0.6) {
        // too solid: bounce
        const n = dir.clone().negate();
        if (o.radius < 0.3 && t.mass > o.mass) continue;
        t.velocity.addScaledVector(n, -1.3 * Math.min(0, t.velocity.dot(n)));
        t.position.addScaledVector(n, 0.1);
        this.onImpact(t, o.position, n, rs, o.surface, true);
        if (t.mode !== 'physics') return;
        continue;
      }
      o.by = t.by; o.lastHitByPlayer = t.lastHitByPlayer;
      const share = t.mass / (t.mass + o.mass);
      const contact = t.position.clone().lerp(o.position, 0.5);
      if (o.model.brittle && (o.mass < t.mass || power > 10)) { if (o.mode === 'static') this.breakLoose(o); this.shatter(o, true, dir); t.velocity.multiplyScalar(0.5 + share * 0.5); continue; }
      this.detach(o);
      o.velocity.addScaledVector(t.velocity, clamp(share * 1.3, 0.1, 1.1)); o.velocity.y += rs * 0.25 * share + 1;
      o.spin.add(_w.set(R.sym(4), R.sym(4), R.sym(4)).multiplyScalar(share));
      if (t.armed > 0 && share > 0.3) { o.armed = 1.5; o.hitSet = new Set(); }
      t.velocity.multiplyScalar(clamp(1 - (1 - share) * 1.1, 0.1, 0.97));
      for (const [a, b] of [[t, o], [o, t]] as const) {
        if (a.model.vehicle && b.mass > 100) { this.dent(a, contact, clamp(rs / 40, 0.1, 0.55)); a.look.glass = Math.min(1, a.look.glass + 0.4); a.health -= rs * 2.5 * clamp(b.mass / a.mass, 0.2, 2); this.checkVehicle(a, rs * 0.7); }
        if (a.model.fx === 'explode' && a.fuse < 0 && t.dmg && t.armed > 0) { a.fuse = 0.05; this.burning.add(a); }
      }
      if (o.mass > 50 || t.mass > 50) { this.fx.sparks(contact.x, contact.y, contact.z, o.surface === 'metal' ? 20 : 4, 8); sfx(this.ctx, 'impact.metal', contact, clamp(rs / 20, 0.3, 1)); }
      if (t.model.brittle && t.armed > 0 && o.mass > t.mass * 0.5) { this.shatter(t, true); return; }
    }
  }
  private _near: Thing[] = [];
  private overlap(a: Thing, b: Thing) {
    // test sample points of the smaller box inside the larger
    const [s, l] = a.radius < b.radius ? [a, b] : [b, a];
    _qi.copy(l.quat).invert();
    for (let i = 0; i < 7; i++) {
      _c.set(i === 1 ? 0.8 : i === 2 ? -0.8 : 0, i === 3 ? 0.8 : i === 4 ? -0.8 : 0, i === 5 ? 0.8 : i === 6 ? -0.8 : 0).multiply(s.half).applyQuaternion(s.quat).add(s.position);
      _c.sub(l.position).applyQuaternion(_qi);
      const pad = i === 0 ? Math.min(s.half.x, s.half.y, s.half.z) : 0.05;
      if (Math.abs(_c.x) < l.half.x + pad && Math.abs(_c.y) < l.half.y + pad && Math.abs(_c.z) < l.half.z + pad) return true;
    }
    return false;
  }

  // ---------- drawing ----------
  draw(extra?: (t: Thing, d: number) => void) {
    const cam = this.ctx.camera;
    cam.updateMatrixWorld();
    this.frustum.setFromProjectionMatrix(this.pm.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const cp = cam.position, lodK = this.B.lod;
    let drawn = 0;
    for (const t of this.things) {
      if (t.mode === 'gone' || t.custom) continue;
      if (t.hasObject && !t.object.visible) continue;
      const m = t.model, d = t.position.distanceTo(cp);
      const far = m.far * (0.6 + 0.4 * lodK) * (t.scale > 2 ? 2 : 1);
      if (d > far) continue;
      this.sph.center.copy(t.position); this.sph.radius = Math.max(t.radius, (m.hi.boundingSphere?.radius ?? 1) * t.scale) + 1;
      if (d > 25 && !this.frustum.intersectsSphere(this.sph)) continue;
      if (!m.batches) m.batches = [new Batch(this.root, m.hi, 8, this.B.shadows, m.mat), new Batch(this.root, m.lo, 16, this.B.shadows && m.far > 140, m.mat)];
      m.batches[d < m.lod * lodK * Math.max(1, t.scale * 0.7) ? 0 : 1].add(t.look);
      drawn++;
      if (extra) extra(t, d);
    }
    this.stats.drawn = drawn;
    for (const id in this.models) { const b = this.models[id].batches; if (b) { b[0].flush(); b[1].flush(); } }
  }
}
