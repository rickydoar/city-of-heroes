import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { RoadNet, laneSample, laneOff, mkSample, project, signalState, drivable, isTrack, type Edge, type RNode } from './roads';
import type { PropSys, Thing } from './props';
import type { VehicleModel } from './models/vehicles';
import { pickVehicle } from './street';
import { R, U, clamp, damp, yawOf, wrapAngle, sfx, type Budget } from './util';

interface Turn { ax: number; az: number; bx: number; bz: number; cx: number; cz: number; dx: number; dz: number; y0: number; y1: number; len: number; t: number; vmax: number }
export interface Car {
  t: Thing; m: VehicleModel; e: Edge; dir: number; lane: number; s: number; v: number; cruise: number;
  x: number; y: number; z: number; yaw: number; pitch: number;
  next: { e: Edge; dir: number; lane: number } | null; turn: Turn | null;
  wait: number; panic: number; stopT: number; blocked: number; honk: number; stuck: number; off: number; brake: boolean; check: number; obst: number;
}
const A = mkSample(), B = mkSample();

export class Traffic {
  cars: Car[] = [];
  density = 1;
  private spawnT = 0;
  /** Extra obstacles (pedestrians in the road, etc). Fills distance ahead. */
  obstacle: (c: Car, fx: number, fz: number, look: number) => number = () => Infinity;
  /** Collapsed bridge spans. */
  gaps: { x: number; y: number; z: number; r: number; until: number }[] = [];
  private inGap(x: number, y: number, z: number, pad = 0) { return this.gaps.some((g) => Math.abs(g.y - y) < 15 && Math.hypot(g.x - x, g.z - z) < g.r + pad); }
  /** Gaps stay closed to traffic until the span is rebuilt. */
  private stillOpen(g: Traffic['gaps'][number], now: number) {
    const f = this.ctx.world.floorHeight(g.x, g.z, g.y + 5);
    if (f > g.y - 6) return false;
    g.until = now + 5;
    return true;
  }
  hazards: { x: number; z: number; r: number; until: number }[] = [];

  constructor(private ctx: GameContext, private net: RoadNet, private props: PropSys, private models: Record<string, VehicleModel>, private list: VehicleModel[], private B: Budget) {}

  remap(map: (e: Edge) => Edge | null) {
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i], e = map(c.e);
      if (!e) { this.drop(c); continue; }
      c.e = e;
      if (c.next) { const n = map(c.next.e); if (n) c.next.e = n; else { c.next = null; if (c.turn) { this.drop(c); continue; } } }
    }
  }
  private drop(c: Car) { this.forget(c); c.t.onDetach = null; this.props.destroy(c.t); }
  private forget(c: Car) { c.e.cars.delete(c); const i = this.cars.indexOf(c); if (i >= 0) this.cars.splice(i, 1); }
  reset() { for (const c of [...this.cars]) this.drop(c); }
  clear(p: THREE.Vector3, r: number) { for (const c of [...this.cars]) if (Math.hypot(c.x - p.x, c.z - p.z) < r) this.drop(c); }

  alarm(p: THREE.Vector3, r: number) {
    const h = this.hazards.find((q) => Math.hypot(q.x - p.x, q.z - p.z) < 15);
    if (h) { h.until = U.uTime.value + 12; h.r = Math.max(h.r, Math.min(r, 40)); } else this.hazards.push({ x: p.x, z: p.z, r: Math.min(r, 40), until: U.uTime.value + 12 });
    if (this.hazards.length > 12) this.hazards.shift();
    for (const c of this.cars) {
      const d = Math.hypot(c.x - p.x, c.z - p.z);
      if (d > r * 1.5) continue;
      c.panic = 10;
      if (d < r && R.chance(0.3)) sfx(this.ctx, 'amb.horn', c.t.position, 0.6, R.range(0.8, 1.2), 0.4);
    }
  }

  populate(focus: THREE.Vector3, initial: boolean) {
    const target = Math.round(this.B.traffic * this.density);
    const edges = this.net.near(focus.x, focus.z, this.B.trafficR).filter((e) => (drivable(e) || (isTrack(e.kind) && !e.info?.heavyRail)) && e.len > 8);
    if (!edges.length) return;
    // transit on tracks
    const tracks = edges.filter((e) => isTrack(e.kind));
    for (const kind of ['cablecar', 'rail'] as const) {
      const te = tracks.filter((e) => e.kind === kind);
      if (!te.length) continue;
      const total = te.reduce((a, e) => a + e.len, 0);
      const want = this.density <= 0 ? 0 : clamp(Math.round(total / (this.net.facts.known ? 400 : 160)), 1, 3);
      let have = this.cars.filter((c) => c.e.kind === kind).length;
      for (let k = 0; k < 12 && have < want; k++) if (this.trySpawn(R.pick(te), focus, initial || have === 0 && k > 8, this.models[kind === 'cablecar' ? 'cablecar' : 'tram'], 60)) have++;
    }
    const roads = edges.filter(drivable);
    if (!roads.length) return;
    let total = 0; const w: number[] = [];
    for (const e of roads) {
      // favour what is near the player
      const long = e.len > this.B.trafficR * 2;
      const dd = (long ? project(e, focus.x, focus.z).d : Math.hypot((e.minX + e.maxX) / 2 - focus.x, (e.minZ + e.maxZ) / 2 - focus.z)) / this.B.trafficR;
      total += Math.min(e.len, this.B.trafficR * 2) * e.lanes * (e.kind === 'street' ? 0.7 : 1.4) * (initial ? Math.max(0.1, 1.6 - dd) : 1); w.push(total);
    }
    const cap = Math.min(target, Math.floor(total / 28));
    let tries = initial ? cap * 3 : 4;
    while (tries-- > 0 && this.cars.length < cap) {
      const r = R.next() * total; let i = 0; while (w[i] < r) i++;
      this.trySpawn(roads[i], focus, initial);
    }
  }

  trySpawn(e: Edge, focus: THREE.Vector3, anywhere: boolean, model?: VehicleModel, gap = 14): Car | null {
    const dir = e.oneway || R.chance(0.5) ? 1 : -1;
    const m = model ?? pickVehicle(this.list, R.next(), (v) => (e.kind === 'street' ? v.kind === 'car' || (v.kind === 'truck' && e.width > 11) : true));
    const lane = m.kind === 'bus' ? e.lanes - 1 : R.int(e.lanes - (e.info?.transit && e.lanes > 1 ? 1 : 0));
    const t0 = dir > 0 ? e.trimA : e.trimB, t1 = e.len - (dir > 0 ? e.trimB : e.trimA);
    if (t1 - t0 < 4) return null;
    let lo = t0 + 1, hi = t1 - 1;
    if (e.len > this.B.trafficR * 2) { // only the stretch in range of a long span
      const q = project(e, focus.x, focus.z).s, at = dir > 0 ? q : e.len - q;
      lo = Math.max(lo, at - this.B.trafficR); hi = Math.min(hi, at + this.B.trafficR);
      if (hi <= lo) return null;
    }
    const s = R.range(lo, hi);
    laneSample(e, dir, s, laneOff(e, lane), A);
    const d = Math.hypot(A.x - focus.x, A.z - focus.z);
    if (d > this.B.trafficR || (!anywhere && d < this.B.trafficR * 0.55)) return null;
    for (const c of this.cars) {
      if (Math.abs(c.x - A.x) > gap + m.len) continue;
      const g = model && !isTrack(c.e.kind) ? 2 : gap;
      if (Math.hypot(c.x - A.x, c.z - A.z) < g + (c.m.len + m.len) / 2) return null;
    }
    for (const h of this.hazards) if (Math.hypot(h.x - A.x, h.z - A.z) < h.r + 20) return null;
    if (this.gaps.length && this.inGap(A.x, A.y, A.z, 60)) return null;
    return this.spawnAt(m, e, dir, lane, s);
  }

  spawnAt(m: VehicleModel, e: Edge, dir: number, lane: number, s: number): Car {
    const t = this.props.create(m.id);
    t.look.tint.setHex(R.pick(m.colors)); t.look.state = 1;
    const c: Car = { t, m, e, dir, lane, s, v: 0, cruise: R.range(0.85, 1.15) * m.speed, x: 0, y: 0, z: 0, yaw: 0, pitch: 0, next: null, turn: null, wait: 0, panic: 0, stopT: R.range(10, 40), blocked: 0, honk: 0, stuck: 0, off: laneOff(e, lane), brake: false, check: R.range(0, 0.3), obst: Infinity };
    c.v = e.speed * c.cruise * 0.7;
    laneSample(e, dir, s, c.off, A);
    c.x = A.x; c.y = A.y; c.z = A.z; c.yaw = yawOf(A.dx, A.dz);
    c.next = this.choose(c);
    t.owner = c; t.onDetach = () => { this.forget(c); t.owner = null; };
    this.props.drive(t);
    e.cars.add(c); this.cars.push(c);
    this.pose(c, 0);
    return c;
  }

  private endNode(c: Car): RNode { return c.dir > 0 ? c.e.b : c.e.a; }
  private endS(c: Car) { return c.e.len - (c.dir > 0 ? c.e.trimB : c.e.trimA); }

  private choose(c: Car) {
    const n = this.endNode(c);
    laneSample(c.e, c.dir, c.e.len, 0, B);
    const hx = B.dx, hz = B.dz;
    let best: Car['next'] = null, bs = -1e9;
    for (const e of n.edges) {
      if (e === c.e) continue;
      const dir = e.a === n ? 1 : -1;
      if ((e.oneway && dir < 0) || e.info?.service || e.info?.heavyRail) continue;
      laneSample(e, dir, Math.min(5, e.len), 0, B);
      const dot = hx * B.dx + hz * B.dz;
      if (dot < -0.8 && !isTrack(e.kind)) continue;
      if (dot < 0.3 && isTrack(e.kind) && e.info) continue;
      let sc = dot * 1.5 + R.next() * 1.6 + (e.kind === c.e.kind ? 0.8 : 0);
      if (c.m.len > 7 && e.kind === 'street') sc -= 2;
      if (e.info?.deck || c.e.info?.deck) sc += 2;
      if (sc > bs) { bs = sc; best = { e, dir, lane: c.m.kind === 'bus' ? e.lanes - 1 : Math.min(c.lane, e.lanes - (e.info?.transit && e.lanes > 1 ? 2 : 1)) }; }
    }
    return best;
  }

  update(dt: number, focus: THREE.Vector3) {
    const now = U.uTime.value;
    if (this.gaps.length && this.gaps[0].until < now) this.gaps = this.gaps.filter((g) => g.until >= now || this.stillOpen(g, now));
    if (this.hazards.length) this.hazards = this.hazards.filter((h) => h.until > now);
    this.spawnT -= dt;
    if (this.spawnT <= 0) { this.spawnT = 0.25; this.populate(focus, false); }
    const lim = this.B.trafficR * 1.2;
    for (let i = this.cars.length - 1; i >= 0; i--) {
      const c = this.cars[i];
      const d = Math.hypot(c.x - focus.x, c.z - focus.z);
      if (d > lim || (c.stuck > 30 && d > 70) || (c.stuck > 60 && d > 30) || (this.cars.length > this.B.traffic * this.density + 6 && d > 80)) { this.drop(c); continue; }
      this.drive(c, dt, now, d);
    }
  }

  private drive(c: Car, dt: number, now: number, dist: number) {
    const fx = -Math.sin(c.yaw), fz = -Math.cos(c.yaw);
    let want = c.e.speed * c.cruise * (c.panic > 0 ? 1.5 : 1);
    if (c.panic > 0) c.panic -= dt;
    let gap = Infinity, lead = 0; // free distance ahead of the bumper and leader speed
    const half = c.m.len / 2;

    // leader in lane
    if (!c.turn) {
      for (const o of c.e.cars as Set<Car>) {
        if (o === c || o.dir !== c.dir || o.s <= c.s) continue;
        if (Math.abs(o.off - c.off) > 2.2 && !(o.turn && o.s - c.s < 10)) continue;
        const g = o.s - c.s - half - o.m.len / 2; if (g < gap) { gap = g; lead = o.v; }
      }
      const toEnd = this.endS(c) - c.s - half;
      const n = this.endNode(c);
      if (c.next && toEnd < 40) {
        laneSample(c.next.e, c.next.dir, 2, 0, B);
        const bend = 1 - (fx * B.dx + fz * B.dz);
        if (bend > 0.2) want = Math.min(want, 5 + Math.max(0, toEnd) * 0.35 + (1 - Math.min(1, bend)) * 8);
        const st = c.next.dir > 0 ? c.next.e.trimA : c.next.e.trimB;
        for (const o of c.next.e.cars as Set<Car>) if (o.dir === c.next.dir && o.lane === c.next.lane) { const g = toEnd + (o.s - st) + n.trim * 1.5 - o.m.len / 2; if (g < gap) { gap = g; lead = o.v; } }
      }
      if (n.signal && c.panic <= 0 && toEnd > -1) {
        const sig = signalState(n, c.e, now);
        if ((sig === 1 || (sig === 2 && toEnd > c.v * 1.2)) && toEnd + 1.5 < gap) { gap = toEnd + 1.5; lead = 0; }
      } else if (n.stop && !isTrack(c.e.kind) && (c.e.kind === 'street' || this.net.surveyed) && toEnd < 6 && c.wait < 1.2 && c.panic <= 0) {
        // stop sign
        if (toEnd < 3 || c.v < 1) c.wait += dt;
        if (toEnd + 2 < gap) { gap = Math.max(0, toEnd) + 1.8; lead = 0; }
        if (c.wait > 0 && c.v < 2) for (const e of n.edges) for (const o of e.cars as Set<Car>) if (o.turn && o !== c) c.wait = Math.min(c.wait, 0.8);
      }
      if (!c.next && !isTrack(c.e.kind)) {
        // dead end: vanish far away, otherwise turn around
        if (toEnd < 8 && (dist > 90 || (c.e.oneway && dist > 40))) { this.drop(c); return; }
      }
      if (!c.next && isTrack(c.e.kind) && c.e.info && toEnd < 6 && dist > 120) { this.drop(c); return; }
    } else want = Math.min(want, c.turn.vmax);

    // buses and cable cars pause at stops
    if ((c.m.kind === 'bus' || c.m.kind === 'cablecar') && !c.turn && c.panic <= 0 && c.e.kind !== 'highway') {
      c.stopT -= dt;
      if (c.stopT < 0) { want = 0; if (c.stopT < -6) c.stopT = R.range(25, 45); if (c.m.kind === 'cablecar' && c.stopT < -5 && c.stopT + dt >= -5) sfx(this.ctx, 'amb.cablecar', c.t.position, 0.6, 1, 3); }
    }

    // obstacles ahead, sampled a few times a second
    c.check -= dt;
    if (c.check <= 0) {
      c.check = dist < 100 ? 0.15 : 0.5;
      const look = 8 + c.v * 1.6;
      let ob = this.obstacle(c, fx, fz, look + half);
      for (const o of this.cars) {
        if (o === c || (o.e === c.e && !o.turn && !c.turn)) continue;
        if (o.e === c.e && o.dir !== c.dir) continue;
        const rx = o.x - c.x, rz = o.z - c.z, al = rx * fx + rz * fz;
        if (al <= 0 || al > look + half || Math.abs(o.y - c.y) > 3) continue;
        const lat = Math.abs(rx * fz - rz * fx);
        if (lat < 1.6 + (c.e.shared || o.e.shared ? 0.6 : 0)) {
          if (isTrack(c.e.kind) && !isTrack(o.e.kind) && o.stuck > 6) continue;
          // crossing deadlock breaker
          if ((c.turn || o.turn) && c.stuck > 3 && o.stuck > 2 && c.t.id < o.t.id) continue;
          if (c.stuck > 12 && o.stuck > 8) continue;
          ob = Math.min(ob, al - o.m.len / 2);
        }
      }
      for (const h of this.hazards) {
        const rx = h.x - c.x, rz = h.z - c.z, al = rx * fx + rz * fz;
        if (al > 0 && Math.abs(rx * fz - rz * fx) < h.r && al < h.r + 30) ob = Math.min(ob, al - h.r * 0.6);
      }
      for (const g of this.gaps) {
        const rx = g.x - c.x, rz = g.z - c.z, al = rx * fx + rz * fz;
        if (al > 0 && Math.abs(g.y - c.y) < 15 && Math.abs(rx * fz - rz * fx) < g.r + 10) ob = Math.min(ob, al - g.r - 8);
      }
      c.obst = ob - half;
    }
    if (c.obst < gap) { gap = c.obst; lead = 0; }

    // Intelligent Driver Model
    const heavy = c.m.mass > 5000, A = (heavy ? 1.2 : 2.0) * (c.panic > 0 ? 1.8 : 1), Bd = 2.4, T = c.panic > 0 ? 0.6 : 1.2, s0 = 2.0;
    let acc: number;
    if (want < 0.1) acc = -Bd;
    else {
      acc = A * (1 - (c.v / want) ** 4);
      if (gap < Infinity) {
        const ss = s0 + Math.max(0, c.v * T + (c.v * (c.v - lead)) / (2 * Math.sqrt(A * Bd)));
        acc -= A * (ss / Math.max(0.1, gap)) ** 2;
      }
    }
    acc = clamp(acc, gap < 6 ? -12 : -8, A);
    if (gap < 1.2) acc = -12;
    c.brake = acc < -0.8 || c.v < 0.3;
    c.v = Math.max(0, c.v + acc * dt);
    if (c.v < 0.3) { c.stuck += dt; if (c.obst < 10 && c.stuck > 2.5 && dist < 60 && (c.honk -= dt) < 0) { c.honk = R.range(3, 8); sfx(this.ctx, 'amb.horn', c.t.position, 0.5, R.range(0.8, 1.2), 1); } }
    else c.stuck = Math.max(0, c.stuck - dt * 2);

    const adv = c.v * dt;
    if (c.turn) {
      const T = c.turn; T.t += adv / T.len;
      if (T.t >= 1) {
        const nx = c.next!;
        c.e.cars.delete(c); c.e = nx.e; c.dir = nx.dir; c.lane = nx.lane; c.off = laneOff(c.e, c.lane);
        c.s = (c.dir > 0 ? c.e.trimA : c.e.trimB) + (T.t - 1) * T.len;
        c.e.cars.add(c); c.turn = null; c.wait = 0; c.next = this.choose(c);
      }
    } else {
      c.s += adv;
      const end = this.endS(c);
      if (c.s >= end) {
        if (!c.next) {
          if (c.e.info?.deck) { this.drop(c); return; } // tunnel portal or map edge
          if (c.e.oneway && !isTrack(c.e.kind)) { if (dist > 50) { this.drop(c); return; } }
          c.next = { e: c.e, dir: -c.dir, lane: 0 };
        }
        this.beginTurn(c);
      }
    }
    this.pose(c, dt);
  }

  private beginTurn(c: Car) {
    const nx = c.next!;
    laneSample(c.e, c.dir, this.endS(c), c.off, A);
    const st = nx.dir > 0 ? nx.e.trimA : nx.e.trimB;
    laneSample(nx.e, nx.dir, st, laneOff(nx.e, nx.lane), B);
    const d = Math.hypot(B.x - A.x, B.z - A.z);
    if (d < 0.5) {
      c.e.cars.delete(c); c.s = st + (c.s - this.endS(c)); c.e = nx.e; c.dir = nx.dir; c.lane = nx.lane; c.off = laneOff(c.e, c.lane);
      c.e.cars.add(c); c.wait = 0; c.next = this.choose(c); return;
    }
    const k = nx.e === c.e ? 6 : Math.max(1, d * 0.45);
    c.turn = { ax: A.x, az: A.z, bx: A.x + A.dx * k, bz: A.z + A.dz * k, cx: B.x - B.dx * k, cz: B.z - B.dz * k, dx: B.x, dz: B.z, y0: A.y, y1: B.y, len: Math.max(2, d * 1.15 + (nx.e === c.e ? 8 : 0)), t: 0, vmax: 99 };
    // lateral acceleration limit through the bend
    const ang = Math.acos(clamp(A.dx * B.dx + A.dz * B.dz, -1, 1));
    if (ang > 0.15) c.turn.vmax = clamp(Math.sqrt(3.2 * (c.turn.len / ang)), 3.5, 30);
  }

  private pose(c: Car, dt: number) {
    let yaw: number, y: number, slope = 0;
    if (c.turn) {
      const T = c.turn, t = T.t, u = 1 - t;
      const a = u * u * u, b = 3 * u * u * t, d = 3 * u * t * t, e = t * t * t;
      c.x = a * T.ax + b * T.bx + d * T.cx + e * T.dx; c.z = a * T.az + b * T.bz + d * T.cz + e * T.dz;
      const tx = 3 * u * u * (T.bx - T.ax) + 6 * u * t * (T.cx - T.bx) + 3 * t * t * (T.dx - T.cx);
      const tz = 3 * u * u * (T.bz - T.az) + 6 * u * t * (T.cz - T.bz) + 3 * t * t * (T.dz - T.cz);
      yaw = yawOf(tx, tz); y = T.y0 + (T.y1 - T.y0) * t;
      if (!c.e.info?.bridge && !c.next?.e.info?.bridge) y = this.net.under(c.x, c.z, y);
    } else {
      const wb = c.m.len * 0.32;
      laneSample(c.e, c.dir, c.s + wb, c.off, A); laneSample(c.e, c.dir, c.s - wb, c.off, B);
      // Path heights follow the centreline; rest the wheels on the surface in this lane.
      if (!c.e.info?.bridge) { A.y = this.net.under(A.x, A.z, A.y); B.y = this.net.under(B.x, B.z, B.y); }
      const l = Math.hypot(A.x - B.x, A.z - B.z);
      if (l > 0.3) { c.x = (A.x + B.x) / 2; c.z = (A.z + B.z) / 2; y = (A.y + B.y) / 2; yaw = yawOf(A.x - B.x, A.z - B.z); slope = Math.atan2(A.y - B.y, l); }
      else { c.x = A.x; c.z = A.z; y = A.y; yaw = yawOf(A.dx, A.dz); }
    }
    c.y = y;
    c.yaw = dt ? c.yaw + wrapAngle(yaw - c.yaw) * (1 - Math.exp(-10 * dt)) : yaw;
    c.pitch = dt ? damp(c.pitch, slope, 8, dt) : slope;
    const t = c.t;
    t.place(c.x, c.y, c.z, c.yaw, c.pitch);
    t.velocity.set(-Math.sin(c.yaw) * c.v, 0, -Math.cos(c.yaw) * c.v);
    t.look.anim = (t.look.anim + (c.v * dt) / c.m.wheelR) % (Math.PI * 200);
    t.look.state = c.brake ? 2 : 1;
  }
}
