import * as THREE from 'three';
import { powerScale, type DamageInfo, type DamageType, type Entity, type GameContext, type StatusEffect, type StatusId } from '@/contracts';
import { CrowdRenderer, type Clip } from './crowdRender';
import { RoadNet, sample, mkSample, project, signalState, type Edge } from './roads';
import type { Thing } from './props';
import { R, U, clamp, damp, yawOf, wrapAngle, sfx, type Budget } from './util';

type State = 'walk' | 'idle' | 'wait' | 'cross' | 'flee' | 'cower' | 'cheer' | 'watch' | 'air' | 'down' | 'held' | 'sit';
const sm = mkSample();
const _m = new THREE.Matrix4(), _q = new THREE.Quaternion(), _q2 = new THREE.Quaternion(), _s = new THREE.Vector3(), _v = new THREE.Vector3(), _e = new THREE.Euler();
const UP = new THREE.Vector3(0, 1, 0), X = new THREE.Vector3(1, 0, 0);
let nextId = 900000;

const DYES = [[1, 1, 1], [1, 1, 1], [0.8, 0.85, 1.0], [1.05, 0.9, 0.8], [0.75, 0.75, 0.78], [0.9, 1.0, 0.88], [1.1, 0.85, 0.85], [0.85, 0.95, 1.1]];

export class Ped implements Entity {
  readonly id = nextId++;
  team = 'civilian' as const; name = 'Civilian'; kind = 'civilian'; level = 1;
  position = new THREE.Vector3(); velocity = new THREE.Vector3();
  radius = 0.35; height = 1.75; mass = 75; health = 30; maxHealth = 30; alive = true;
  tags = new Set(['civilian', 'grabbable', 'ground']);
  resist: Partial<Record<DamageType, number>> = {};
  statuses = new Map<StatusId, StatusEffect>();
  private _obj: THREE.Object3D | null = null;

  av: number; state: State = 'walk'; timer = 0; yaw = 0; speed = 0; scale: number;
  e: Edge | null = null; side = 0; s = 0; dir = 1; lane = 0.5; walkClip: string; pace: number;
  tx = 0; tz = 0; threat = new THREE.Vector3(); fear = 0; brave = R.next();
  clip: Clip; t = R.range(0, 10); prev: Clip | null = null; pt = 0; blend = 1; clipName = '';
  tint: THREE.Vector4; registered = false; leader: Ped | null = null; seat: Thing | null = null;
  tilt = 0; fall = 0; gone = false; think = R.range(0, 0.5); stuck = 0; delay = 0; gy = NaN; dest: { e: Edge; side: number; dir: number } | null = null; next: State | null = null; groundT = 0; lift = 0;

  constructor(private c: Crowd, av: number) {
    this.av = av; this.scale = R.range(0.94, 1.05);
    const w = R.next(); this.walkClip = w < 0.06 ? 'jog' : w < 0.55 ? 'walk2' : 'walk';
    this.clip = c.r.clip(av, this.walkClip); this.clipName = this.walkClip;
    this.pace = R.range(0.92, 1.12);
    const d = R.pick(DYES); this.tint = new THREE.Vector4(d[0], d[1], d[2], 0.8);
  }
  get object() {
    if (!this._obj) {
      const o = (this._obj = new THREE.Object3D()); o.name = 'civilian';
      Object.defineProperty(o, 'position', { configurable: true, enumerable: true, value: this.position });
      this.c.root.add(o);
    }
    return this._obj;
  }
  dispose() { this.gone = true; this._obj?.removeFromParent(); }
  play(name: string, restart = false) {
    if (name === this.clipName && !restart) return;
    this.prev = this.clip; this.pt = this.t; this.blend = 0;
    this.clip = this.c.r.clip(this.av, name); this.clipName = name; this.t = R.range(0, this.clip.dur);
  }

  takeDamage(info: DamageInfo) {
    if (!this.alive) return 0;
    const base = ((info.amount || 0) * (this.resist[info.type] ?? 1)) / powerScale(info.source?.level ?? 1);
    const dealt = Math.min(this.health, base);
    this.health -= dealt;
    if (info.knockback && !this.c.engineCombat) this.applyImpulse(info.knockback);
    else if (!info.knockback && this.state !== 'air' && this.state !== 'held') this.c.scare(this, info.source?.position ?? info.point ?? this.position, 1);
    if (this.health <= 0) { this.alive = false; if (this.state !== 'air' && this.state !== 'held') this.c.knockDown(this); }
    return dealt * powerScale(info.source?.level ?? 1);
  }
  heal(n: number) { if (this.alive) this.health = Math.min(this.maxHealth, this.health + n); }
  addStatus(s: StatusEffect) {
    this.statuses.set(s.id, { ...s });
    if (s.id === 'fear' || s.id === 'burn') this.c.scare(this, s.source?.position ?? this.position, 1, true);
    if (s.id === 'lift') this.applyImpulse(_v.set(0, 6, 0));
  }
  removeStatus(id: StatusId) { this.statuses.delete(id); }
  applyImpulse(v: THREE.Vector3) {
    if (this.state === 'held' || v.lengthSq() < 4) return;
    this.c.launch(this, v);
  }
  setHeld(held: boolean, by?: Entity) {
    if (held) { this.c.release(this); this.state = 'held'; this.velocity.set(0, 0, 0); this.play('run'); }
    else if (this.state === 'held') { this.state = 'air'; this.fall = 0; if (by) this.threat.copy(by.position); }
  }
}

export class Crowd {
  peds: Ped[] = [];
  density = 1;
  /** The engine's combat applies knockback and counts statuses down itself. */
  get engineCombat() { return typeof (this.ctx.combat as any)?.applyStatus === 'function'; }
  private spawnT = 0; private regT = 0; private scanT = 0;
  private frustum = new THREE.Frustum(); private pm4 = new THREE.Matrix4(); private sph = new THREE.Sphere();
  seats: () => Thing[] = () => [];
  danger: { x: number; z: number; r: number; until: number }[] = [];

  constructor(private ctx: GameContext, public root: THREE.Object3D, public r: CrowdRenderer, private net: RoadNet, private B: Budget) {}

  private walkable = (e: Edge) => (e.walk[0] > 0 || e.walk[1] > 0) && e.len > 6 && !e.dup;

  reset() { for (const p of this.peds) this.drop(p); this.peds = []; }
  private drop(p: Ped) { this.unreg(p); this.release(p); p.dispose(); }
  private unreg(p: Ped) { if (p.registered) { this.ctx.entities?.remove(p); p.registered = false; } }
  release(p: Ped) { if (p.seat) { p.seat.sitter = null; p.seat = null; } p.leader = null; }
  clear(c: THREE.Vector3, r: number) { this.peds = this.peds.filter((p) => { if (p.position.distanceTo(c) < r) { this.drop(p); return false; } return true; }); }
  remap(map: (e: Edge) => Edge | null) {
    this.peds = this.peds.filter((p) => {
      if (!p.e) return true;
      if (p.dest) { const d = map(p.dest.e); if (d) p.dest.e = d; else { p.dest = null; if (p.state === 'wait') { p.state = 'walk'; p.dir = -p.dir; } } }
      const e = map(p.e); if (e) { p.e = e; return true; }
      if (p.state === 'walk' || p.state === 'idle' || p.state === 'wait' || p.state === 'cross') { this.drop(p); return false; }
      p.e = null; return true;
    });
  }

  /** Lateral offset of a walking lane. */
  private off(e: Edge, side: number, lane: number) {
    const sg = side ? -1 : 1;
    if (e.kind === 'path') return sg * lane * e.walkW[side];
    const w = Math.min(e.walkW[side], 5);
    const a = Math.min(1.3, w * 0.4), b = Math.max(a + 0.2, w - 1.1);
    return sg * (e.walk[side] + a + (b - a) * lane);
  }
  private spot(p: Ped, out: { x: number; y: number; z: number }) {
    sample(p.e!, p.s, out as any);
    const o = this.off(p.e!, p.side, p.lane), S = out as any;
    out.x += -S.dz * o; out.z += S.dx * o;
    return out;
  }

  populate(focus: THREE.Vector3, initial: boolean) {
    const edges = this.net.near(focus.x, focus.z, this.B.pedR).filter(this.walkable);
    if (!edges.length) return;
    let total = 0; const acc: number[] = [];
    for (const e of edges) { total += e.len * ((e.walk[0] ? 1 : 0) + (e.walk[1] ? 1 : 0)) * (e.kind === 'major' ? 1.6 : e.kind === 'path' ? (e.width >= 4 ? 0.8 : 0.35) : 1); acc.push(total); }
    const d = this.ctx.world.districtAt?.(focus.x, focus.z);
    const name = ((d?.id ?? '') + (d?.name ?? '')).toLowerCase();
    const zone = /financial|union|embarcadero|chinatown|wharf|market|downtown|fidi|soma|north beach|mission|castro|haight/.test(name) ? 1.25 : /presidio|sunset|richmond|bayview|twin|marin|treasure/.test(name) ? 0.5 : 1;
    const night = 1 - 0.6 * U.uNight.value;
    const target = Math.min(this.B.peds * this.density * night * Math.min(1.2, zone), (total / 9) * zone * this.density);
    let tries = initial ? Math.ceil(target * 1.5) : 6;
    while (tries-- > 0 && this.peds.length < target) {
      const r = R.next() * total; let i = 0; while (acc[i] < r) i++;
      const e = edges[i];
      const side = e.walk[0] && e.walk[1] ? R.int(2) : e.walk[0] ? 0 : 1;
      const s = R.range(e.trimA + 1, Math.max(e.trimA + 1.1, e.len - e.trimB - 1));
      sample(e, s, sm);
      const dist = Math.hypot(sm.x - focus.x, sm.z - focus.z);
      if (dist > this.B.pedR || (!initial && dist < this.B.pedR * 0.6)) continue;
      if (this.danger.some((h) => Math.hypot(h.x - sm.x, h.z - sm.z) < h.r + 15)) continue;
      const p = this.spawn(e, side, s);
      if (!p) continue;
      const roll = R.next();
      if (roll < 0.22 && p.walkClip !== 'jog') { // pair walking together
        const q = this.spawn(e, side, s + 0.2);
        if (q) { q.leader = p; q.dir = p.dir; q.walkClip = p.walkClip; q.pace = p.pace; p.lane = 0.3; q.lane = 0.3 + 0.75 / Math.max(1, Math.min(e.walkW[side], 5) - 2.4); q.lane = Math.min(q.lane, 1.3); q.play(q.walkClip); this.snap(q); }
      } else if (roll < 0.36) {
        this.idle(p, R.range(8, 40));
        if (R.chance(0.5)) { // conversation
          const q = this.spawn(e, side, s + 1.1);
          if (q) { q.lane = p.lane; this.snap(q); this.idle(q, p.timer); p.play('talk'); q.play('talk'); this.face(p, q.position.x, q.position.z, 1); this.face(q, p.position.x, p.position.z, 1); }
        }
      }
    }
    if (initial || R.chance(0.1)) for (const b of this.seats()) {
      if (this.peds.length >= target || b.sitter || b.mode !== 'static' || !R.chance(0.3)) continue;
      const p = new Ped(this, R.int(this.r.count));
      _e.setFromQuaternion(b.quat, 'YXZ');
      p.yaw = _e.y; p.state = 'sit'; p.seat = b; b.sitter = p; p.timer = R.range(30, 90);
      p.position.set(R.sym(0.4), 0, -0.25).applyAxisAngle(UP, p.yaw).add(b.home!);
      p.play('sit'); p.blend = 1; p.prev = null;
      this.peds.push(p);
    }
  }
  spawn(e: Edge, side: number, s: number): Ped | null {
    const p = new Ped(this, R.int(this.r.count));
    p.e = e; p.side = side; p.s = clamp(s, 0, e.len); p.dir = R.chance(0.5) ? 1 : -1; p.lane = R.next();
    this.spot(p, sm);
    const y = this.net.open(sm.x, sm.y, sm.z, 0.3);
    if (Number.isNaN(y)) return null;
    p.position.set(sm.x, y + this.net.lift(sm.x, sm.z), sm.z); p.yaw = yawOf(sm.dx * p.dir, sm.dz * p.dir);
    const lvl = this.ctx.player?.level ?? 1; p.level = lvl;
    this.peds.push(p);
    return p;
  }
  private snap(p: Ped) { this.spot(p, sm); p.position.set(sm.x, this.floor(sm.x, sm.y, sm.z), sm.z); p.yaw = yawOf(sm.dx * p.dir, sm.dz * p.dir); }
  private floor(x: number, y: number, z: number) { const f = this.net.floor(x, z, y); return (Math.abs(f - y) < 2.5 ? f : y) + this.net.lift(x, z); }
  private idle(p: Ped, t: number) { p.state = 'idle'; p.timer = t; p.speed = 0; p.play(R.pick(['idle', 'look', 'phone', 'phone', 'idle'])); }
  private face(p: Ped, x: number, z: number, k: number) { const dx = x - p.position.x, dz = z - p.position.z; if (dx * dx + dz * dz > 1e-4) p.yaw += wrapAngle(yawOf(dx, dz) - p.yaw) * k; }

  // ---------- reactions ----------
  alarm(c: THREE.Vector3, r: number, level = 1) {
    const now = U.uTime.value;
    const h = this.danger.find((d) => Math.hypot(d.x - c.x, d.z - c.z) < 10);
    if (h) { h.until = now + 10; h.r = Math.max(h.r, Math.min(r, 60)); } else { this.danger.push({ x: c.x, z: c.z, r: Math.min(r, 60), until: now + 10 }); if (this.danger.length > 10) this.danger.shift(); }
    let n = 0;
    for (const p of this.peds) {
      const d = Math.hypot(p.position.x - c.x, p.position.z - c.z);
      if (d > r || Math.abs(p.position.y - c.y) > 40) continue;
      if (this.scare(p, c, level * (1 - (d / r) * 0.6))) n++;
    }
    if (n > 3) sfx(this.ctx, 'civilian.scream', c, 0.7, R.range(0.9, 1.1), 4);
  }
  scare(p: Ped, c: THREE.Vector3, level: number, forceFlee = false) {
    if (!p.alive || p.state === 'air' || p.state === 'down' || p.state === 'held') return false;
    p.threat.copy(c);
    const was = p.fear > 0.2 && (p.state === 'flee' || p.state === 'cower');
    p.fear = Math.max(p.fear, 6 + level * 8);
    if (was) return false;
    const d = Math.hypot(p.position.x - c.x, p.position.z - c.z);
    this.release(p);
    const cower = !forceFlee && ((d < 14 && p.brave < 0.45) || p.brave < 0.12);
    p.next = cower ? 'cower' : 'flee';
    p.delay = R.range(0.05, 0.5) + d * 0.012;
    if (p.state === 'cheer' || p.state === 'watch') p.delay *= 0.5;
    return true;
  }
  cheer(c: THREE.Vector3, r: number, dur = 6) {
    this.danger = this.danger.filter((d) => Math.hypot(d.x - c.x, d.z - c.z) > r);
    let n = 0;
    for (const p of this.peds) {
      if (!p.alive || p.state === 'air' || p.state === 'down' || p.state === 'held' || p.state === 'sit') continue;
      if (Math.hypot(p.position.x - c.x, p.position.z - c.z) > r) continue;
      p.fear = 0; p.threat.copy(c); p.next = 'cheer'; p.delay = R.range(0.2, 1.4); p.timer = dur * R.range(0.7, 1.3); n++;
    }
    if (n > 2) sfx(this.ctx, 'civilian.cheer', c, 0.8, 1, 5);
    return n;
  }
  launch(p: Ped, v: THREE.Vector3) {
    this.release(p);
    if (p.state !== 'air') p.velocity.set(0, 0, 0);
    p.velocity.add(v); if (p.velocity.y < 2) p.velocity.y = 2 + v.length() * 0.2;
    p.velocity.clampLength(0, 60);
    p.state = 'air'; p.fall = 0; p.next = null; p.play('run');
    p.threat.copy(p.position).addScaledVector(v, -1);
  }
  knockDown(p: Ped) { this.release(p); p.state = 'down'; p.timer = p.alive ? R.range(1.5, 3.5) : 25; p.velocity.set(0, 0, 0); p.play('idle'); p.next = null; }
  /** Shove people out of the way of fast bodies. */
  blast(c: THREE.Vector3, r: number, power: number) {
    for (const p of this.peds) {
      const d = p.position.distanceTo(c);
      if (d > r || p.state === 'held') continue;
      const k = (1 - d / r) * Math.min(18, 4 + power * 0.5);
      _v.copy(p.position).sub(c).setY(0).normalize().multiplyScalar(k); _v.y = 3 + k * 0.4;
      this.launch(p, _v);
    }
  }

  private enter(p: Ped, s: State) {
    p.state = s; p.next = null; p.dest = null;
    if (s === 'flee') { p.play(p.brave > 0.3 ? 'run' : 'jog'); p.stuck = 0; this.pickFlee(p); }
    else if (s === 'cower') { p.play('cower'); p.timer = R.range(2.5, 6); p.speed = 0; }
    else if (s === 'cheer') { p.play(R.pick(['cheer', 'cheer2', 'clap', 'cheer', 'wave'])); p.speed = 0; }
  }
  private pickFlee(p: Ped) {
    let ax = p.position.x - p.threat.x, az = p.position.z - p.threat.z; const l = Math.hypot(ax, az) || 1; ax /= l; az /= l;
    // prefer running along the street
    const n = this.net.nearest(p.position.x, p.position.z, 30, (e) => e.kind !== 'highway');
    if (n) {
      sample(n.e, n.s, sm);
      let d = sm.dx * ax + sm.dz * az; const sg = Math.abs(d) < 0.15 ? (p.id % 2 ? 1 : -1) : Math.sign(d);
      const alongX = sm.dx * sg, alongZ = sm.dz * sg;
      const side = n.side >= 0 ? 1 : -1, want = n.e.kind === 'path' ? 0 : n.e.width / 2 + 1.5 + (p.id % 5) * 0.5 - (Math.abs(d) < 0.3 ? -6 : 0);
      const corr = clamp((want - Math.abs(n.side)) * 0.15, -0.6, 0.6) * side;
      ax = alongX - sm.dz * corr + ax * 0.25; az = alongZ + sm.dx * corr + az * 0.25;
    }
    const j = ((p.id % 7) - 3) * 0.06, c = Math.cos(j), s = Math.sin(j);
    p.tx = ax * c - az * s; p.tz = ax * s + az * c;
    const m = Math.hypot(p.tx, p.tz) || 1; p.tx /= m; p.tz /= m;
  }
  private resume(p: Ped) {
    p.fear = 0; p.leader = null;
    const n = this.net.nearest(p.position.x, p.position.z, 60, this.walkable);
    if (!n) { this.idle(p, 10); p.e = null; return; }
    p.e = n.e; p.side = n.side >= 0 ? 0 : 1; if (!p.e.walk[p.side]) p.side = 1 - p.side;
    p.s = clamp(n.s, p.e.trimA, Math.max(p.e.trimA, p.e.len - p.e.trimB));
    this.spot(p, sm); p.tx = sm.x; p.tz = sm.z; p.state = 'cross'; p.stuck = 0; p.play(p.walkClip === 'jog' ? 'jog' : 'walk2');
  }

  // ---------- simulation ----------
  update(dt: number, focus: THREE.Vector3) {
    const now = U.uTime.value;
    if (this.danger.length) this.danger = this.danger.filter((d) => d.until > now);
    if ((this.spawnT -= dt) <= 0) { this.spawnT = 0.4; this.populate(focus, false); }
    if ((this.scanT -= dt) <= 0) { this.scanT = 0.5; this.scan(focus); }
    if ((this.regT -= dt) <= 0) { this.regT = 0.5; this.register(focus); }
    const lim = this.B.pedR * 1.25;
    let w = 0;
    for (let i = 0; i < this.peds.length; i++) {
      const p = this.peds[i];
      const d = Math.hypot(p.position.x - focus.x, p.position.z - focus.z);
      if ((d > lim && p.state !== 'held') || (p.state === 'down' && !p.alive && p.timer <= 0) || p.gone) { this.drop(p); continue; }
      this.peds[w++] = p;
      this.step(p, dt, d, now);
    }
    this.peds.length = w;
  }

  private scan(focus: THREE.Vector3) {
    const pl = this.ctx.player;
    let mons: Entity[] = [];
    try { mons = this.ctx.entities?.hostiles('player', focus, this.B.pedR) ?? []; } catch { /* registry not ready */ }
    for (let i = 0; i < mons.length && i < 12; i++) {
      const m = mons[i]; if (!m.alive || m.tags?.has('stealth')) continue;
      const r = 22 + Math.min(60, (m.height || 2) * 4);
      for (const p of this.peds) if (Math.abs(p.position.x - m.position.x) < r && Math.abs(p.position.z - m.position.z) < r && p.position.distanceToSquared(m.position) < r * r) this.scare(p, m.position, 0.8);
    }
    // gawk at a hero showing off
    if (pl && !mons.length) {
      const sp = pl.velocity.length(), air = pl.flying || (!pl.onGround && sp > 12);
      if (air || sp > 25) for (const p of this.peds) {
        if (p.state === 'walk' && !p.leader && p.brave > 0.55 && p.position.distanceToSquared(pl.position) < 30 * 30 && R.chance(0.3)) {
          p.state = 'watch'; p.timer = R.range(3, 7); p.threat.copy(pl.position); p.play(R.pick(['look', 'phone', 'idle', 'wave']));
        }
      }
    }
  }
  private register(focus: THREE.Vector3) {
    const ents = this.ctx.entities; if (!ents) return;
    const c = this.ctx.player?.position ?? focus;
    const near = this.peds.filter((p) => p.alive && p.position.distanceToSquared(c) < 45 * 45).sort((a, b) => a.position.distanceToSquared(c) - b.position.distanceToSquared(c)).slice(0, this.B.registered);
    const keep = new Set(near);
    for (const p of this.peds) {
      if (p.registered && !keep.has(p) && p.state !== 'held' && p.state !== 'air') this.unreg(p);
      else if (!p.registered && keep.has(p)) { ents.add(p); p.registered = true; }
    }
  }

  private move(p: Ped, dx: number, dz: number, sp: number, dt: number, collide: boolean) {
    p.speed = damp(p.speed, sp, 6, dt);
    const ox = p.position.x, oz = p.position.z;
    p.position.x += dx * p.speed * dt; p.position.z += dz * p.speed * dt;
    let hit = false;
    if (collide) { _v.copy(p.position); _v.y += 0.4; if (this.ctx.world.collide(_v, 0.35, 1.4) && (_v.x !== p.position.x || _v.z !== p.position.z)) { p.position.x = _v.x; p.position.z = _v.z; hit = true; } }
    const f = this.ctx.world.floorHeight(p.position.x, p.position.z, p.position.y + 0.6);
    if (Number.isFinite(f)) {
      if (f < p.position.y - 3 || (this.ctx.world.isWater(p.position.x, p.position.z) && f <= this.ctx.world.seaLevel + 0.2)) { p.position.x = ox; p.position.z = oz; hit = true; }
      else {
        if (this.net.facts.roadLift && (p.groundT -= dt) <= 0) { p.groundT = 0.3; p.lift = this.net.lift(p.position.x, p.position.z); }
        p.position.y = damp(p.position.y, f + p.lift, 18, dt);
      }
    }
    p.velocity.set((p.position.x - ox) / dt, 0, (p.position.z - oz) / dt);
    if (sp > 0.1) p.yaw += wrapAngle(yawOf(dx, dz) - p.yaw) * Math.min(1, dt * 8);
    return hit;
  }

  private step(p: Ped, dt: number, dist: number, now: number) {
    if (p.statuses.size) {
      let frozen = false;
      for (const s of p.statuses.values()) { if (!(p.registered && p.alive && this.engineCombat)) s.duration -= dt; if (s.duration <= 0) p.statuses.delete(s.id); else if (s.id === 'freeze' || s.id === 'stun' || s.id === 'root' || s.id === 'shock') frozen = true; }
      if (frozen && p.state !== 'air' && p.state !== 'held') return;
    }
    p.blend = Math.min(1, p.blend + dt * 4);
    const moving = p.clip.speed > 0 && p.state !== 'air' && p.state !== 'held';
    p.t += dt * (moving ? clamp(p.speed / (p.clip.speed * p.scale), 0.5, 1.6) : p.state === 'down' ? 0 : 1);
    if (p.state !== 'air') p.tilt = damp(p.tilt, p.state === 'down' ? 1 : 0, p.state === 'down' ? 9 : 5, dt);
    if (p.next && (p.delay -= dt) <= 0) this.enter(p, p.next);
    if (p.fear > 0) p.fear -= dt;

    switch (p.state) {
      case 'walk': {
        const e = p.e!;
        if (p.leader && (p.leader.gone || p.leader.state !== 'walk' || p.leader.e !== e)) { if (p.leader.gone || p.leader.e === e || p.leader.state !== 'cross') p.leader = null; }
        const sp = p.clip.speed * p.pace * p.scale;
        p.s += p.dir * sp * dt;
        const end = p.dir > 0 ? e.len - e.trimB : e.trimA;
        if ((p.dir > 0 && p.s > end) || (p.dir < 0 && p.s < end)) { p.s = clamp(p.s, 0, e.len); this.atEnd(p); break; }
        this.spot(p, sm);
        let gx = sm.x, gz = sm.z;
        // step around the player
        const pl = this.ctx.player?.position;
        if (pl && dist < 60) {
          const rx = pl.x - p.position.x, rz = pl.z - p.position.z, fx = sm.dx * p.dir, fz = sm.dz * p.dir, al = rx * fx + rz * fz, lat = rx * -fz + rz * fx;
          if (al > -0.5 && al < 3 && Math.abs(lat) < 1 && Math.abs(pl.y - p.position.y) < 2) { const push = (lat > 0 ? -1 : 1) * (1 - Math.abs(lat)) * 1.2; gx += -fz * push; gz += fx * push; }
        }
        const k = Math.min(1, dt * 5), ox = p.position.x, oz = p.position.z;
        p.position.x += (gx - ox) * k; p.position.z += (gz - oz) * k;
        if ((p.groundT -= dt) <= 0 || Number.isNaN(p.gy)) { p.groundT = dist < 40 ? 0.1 : 0.5; p.gy = this.floor(p.position.x, sm.y, p.position.z); }
        p.position.y = damp(p.position.y, p.gy, 10, dt);
        p.speed = sp; p.velocity.set((p.position.x - ox) / dt, 0, (p.position.z - oz) / dt);
        p.yaw += wrapAngle(yawOf(sm.dx * p.dir, sm.dz * p.dir) - p.yaw) * Math.min(1, dt * 6);
        if (!p.leader && R.chance(dt * 0.01)) this.idle(p, R.range(4, 12));
        break;
      }
      case 'idle':
        p.velocity.set(0, 0, 0); p.speed = 0;
        if ((p.timer -= dt) <= 0) { if (p.e) { p.state = 'walk'; p.play(p.walkClip); p.groundT = 0; } else this.resume(p); }
        break;
      case 'sit':
        if (!p.seat || p.seat.mode !== 'static') { this.release(p); this.launch(p, _v.set(R.sym(2), 3, R.sym(2))); }
        else if ((p.timer -= dt) <= 0) { this.release(p); this.resume(p); }
        break;
      case 'wait': {
        p.velocity.set(0, 0, 0); p.speed = 0; p.timer -= dt;
        this.face(p, p.tx, p.tz, Math.min(1, dt * 5));
        const e = p.e!, n = p.dir > 0 ? e.b : e.a;
        // cross once cross traffic on the destination road is held, approximated by our own green
        if (p.timer <= 0 && (!n.signal || signalState(n, e, now) === 3 || p.timer < -20)) {
          if (p.dest) { this.target(p, p.dest.e, p.dest.side, p.dest.dir); p.dest = null; }
          p.state = 'cross'; p.stuck = 0; p.play('walk2');
        }
        break;
      }
      case 'cross': {
        const dx = p.tx - p.position.x, dz = p.tz - p.position.z, d = Math.hypot(dx, dz);
        if (d < 0.4 || (p.stuck += dt) > 25) { p.state = 'walk'; p.stuck = 0; p.groundT = 0; p.play(p.walkClip); if (d >= 0.4 && dist < 50) { p.s = clamp(project(p.e!, p.position.x, p.position.z).s, 0, p.e!.len); } break; }
        this.move(p, dx / d, dz / d, Math.min(p.clip.speed * p.pace * 1.1, d * 3 + 0.3), dt, dist < 50);
        break;
      }
      case 'flee': {
        if ((p.think -= dt) <= 0) { p.think = R.range(0.6, 1.2); if (p.stuck <= 0) this.pickFlee(p); p.stuck -= 1; }
        const sp = p.clip.speed * (p.clipName === 'run' ? 0.95 : 1.25) * p.pace;
        if (this.move(p, p.tx, p.tz, sp, dt, true)) {
          const a = (p.id % 2 ? 1 : -1) * 1.2, c = Math.cos(a), s = Math.sin(a), x = p.tx;
          if (p.stuck <= 0 || R.chance(0.1)) { p.tx = x * c - p.tz * s; p.tz = x * s + p.tz * c; }
          p.stuck = 2;
        }
        if (p.fear <= 0) this.resume(p);
        break;
      }
      case 'cower':
        p.velocity.set(0, 0, 0);
        this.face(p, p.threat.x, p.threat.z, Math.min(1, dt * 4));
        if ((p.timer -= dt) <= 0) { if (p.fear > 0) this.enter(p, 'flee'); else this.resume(p); }
        break;
      case 'cheer': case 'watch': {
        p.velocity.set(0, 0, 0); p.speed = 0;
        const tgt = this.ctx.player?.position ?? p.threat;
        this.face(p, tgt.x, tgt.z, Math.min(1, dt * 5));
        if ((p.timer -= dt) <= 0 && !p.next) this.resume(p);
        break;
      }
      case 'held': p.tilt = damp(p.tilt, 0.25, 5, dt); p.yaw += dt * 2; break;
      case 'air': {
        p.fall += dt; p.velocity.y -= 20 * dt; p.tilt = damp(p.tilt, 0.8, 6, dt);
        p.position.addScaledVector(p.velocity, dt);
        _v.copy(p.position); _v.y += 0.3;
        if (this.ctx.world.collide(_v, 0.3, 1) && (_v.x !== p.position.x || _v.z !== p.position.z)) { p.position.x = _v.x; p.position.z = _v.z; p.velocity.x *= -0.3; p.velocity.z *= -0.3; }
        const f = this.ctx.world.floorHeight(p.position.x, p.position.z, p.position.y + 1);
        if (p.position.y <= f && p.velocity.y < 0) { p.position.y = f; this.knockDown(p); }
        else if (p.fall > 8) p.gone = true;
        break;
      }
      case 'down':
        p.timer -= dt;
        if (p.alive && p.timer <= 0) { p.fear = 8; this.enter(p, 'flee'); }
        break;
    }
  }

  private atEnd(p: Ped) {
    const e = p.e!, n = p.dir > 0 ? e.b : e.a;
    if (p.leader && p.leader.e && p.leader.e !== e) { this.follow(p, p.leader); return; }
    const opts: { e: Edge; side: number; dir: number; w: number }[] = [];
    // which side of the junction are we on
    const mx = p.position.x - n.x, mz = p.position.z - n.z;
    for (const o of n.edges) {
      if (o === e || !this.walkable(o)) continue;
      const dir = o.a === n ? 1 : -1;
      for (const side of [0, 1]) {
        if (!o.walk[side]) continue;
        sample(o, dir > 0 ? o.trimA + 0.5 : o.len - o.trimB - 0.5, sm);
        const off = this.off(o, side, 0.5), x = sm.x - sm.dz * off - n.x, z = sm.z + sm.dx * off - n.z;
        const same = (x * mx + z * mz) / ((Math.hypot(x, z) * Math.hypot(mx, mz)) || 1);
        opts.push({ e: o, side, dir, w: same > 0.5 ? 4 : same > -0.3 ? 1.5 : 0.4 });
      }
    }
    if (!opts.length) {
      if (e.walk[1 - p.side] && e.kind !== 'path' && R.chance(0.5)) { p.side = 1 - p.side; p.dir = -p.dir; this.crossTo(p, true); }
      else { p.dir = -p.dir; p.s += p.dir * 0.1; }
      return;
    }
    let r = R.next() * opts.reduce((a, o) => a + o.w, 0), pick = opts[0];
    for (const o of opts) { r -= o.w; if (r <= 0) { pick = o; break; } }
    const crossing = pick.w < 4;
    if (crossing && n.signal) {
      // wait on the current kerb; remember the approach for the signal phase
      const from = { e, side: p.side, dir: p.dir, s: p.s };
      this.target(p, pick.e, pick.side, pick.dir);
      p.dest = pick; Object.assign(p, from);
      p.state = 'wait'; p.timer = R.range(0.3, 1.5); p.play('idle');
      return;
    }
    this.target(p, pick.e, pick.side, pick.dir);
    if (!crossing && n.trim === 0) { p.s = pick.dir > 0 ? 0 : pick.e.len; return; } // same street continues
    this.crossTo(p, crossing);
  }
  private follow(p: Ped, l: Ped) { p.e = l.e; p.side = l.side; p.dir = l.dir; p.s = l.s; this.crossTo(p, false); }
  private target(p: Ped, e: Edge, side: number, dir: number) {
    p.e = e; p.side = side; p.dir = dir; p.s = clamp(dir > 0 ? e.trimA + 0.5 : e.len - e.trimB - 0.5, 0, e.len);
    this.spot(p, sm); p.tx = sm.x; p.tz = sm.z;
  }
  private crossTo(p: Ped, road: boolean) { this.spot(p, sm); p.tx = sm.x; p.tz = sm.z; p.state = 'cross'; p.stuck = 0; if (road) p.play('walk2'); }

  /** Distance to the first pedestrian in a vehicle's path. */
  obstacle(x: number, y: number, z: number, fx: number, fz: number, look: number) {
    let best = Infinity;
    for (const p of this.peds) {
      if (p.state === 'walk' || p.state === 'idle' || p.state === 'sit' || p.state === 'wait') continue;
      const rx = p.position.x - x, rz = p.position.z - z;
      if (Math.abs(rx) > look || Math.abs(rz) > look || Math.abs(p.position.y - y) > 3) continue;
      const al = rx * fx + rz * fz;
      if (al > 0 && al < look && Math.abs(rx * fz - rz * fx) < 1.8) best = Math.min(best, al - 0.5);
    }
    return best;
  }
  near(c: THREE.Vector3, r: number): Entity[] { return this.peds.filter((p) => p.alive && p.position.distanceToSquared(c) <= r * r); }

  draw(shadow?: (x: number, y: number, z: number, r: number) => void) {
    const cam = this.ctx.camera;
    this.frustum.setFromProjectionMatrix(this.pm4.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse));
    const near = 28 * this.B.lod;
    for (const p of this.peds) {
      this.sph.center.copy(p.position); this.sph.center.y += 0.9; this.sph.radius = 1.3;
      const d = cam.position.distanceTo(p.position);
      if (d > 12 && !this.frustum.intersectsSphere(this.sph)) continue;
      _q.setFromAxisAngle(UP, p.yaw);
      _v.copy(p.position);
      if (p.tilt > 0.01) { _q.multiply(_q2.setFromAxisAngle(X, (p.tilt * Math.PI) / 2 * 0.97)); _v.y += 0.12 * p.tilt; }
      _m.compose(_v, _q, _s.setScalar(p.scale));
      this.r.add(p.av, d < near ? 0 : 1, _m, p.clip, p.t, p.prev, p.pt, p.blend, p.tint);
      if (shadow && d < 50) shadow(p.position.x, p.position.y, p.position.z, 0.55);
    }
    this.r.flush();
  }
}
