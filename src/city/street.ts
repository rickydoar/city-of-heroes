import * as THREE from 'three';
import type { GameContext } from '@/contracts';
import { RoadNet, sample, mkSample, signalState, project, drivable, type Edge } from './roads';
import type { PropSys, Thing } from './props';
import type { VehicleModel } from './models/vehicles';
import { Rng, U, hash2, yawOf, type Budget } from './util';

interface Chunk { key: number; x: number; z: number; items: Item[] }
interface Item { model: string; x: number; y: number; z: number; yaw: number; tint: number; scale: number; thing: Thing | null; lost: number; edge?: Edge; node?: 'a' | 'b'; parked?: boolean; below?: Item }

const CH = 48;
const sm = mkSample();

export function pickVehicle(models: VehicleModel[], r: number, filter?: (m: VehicleModel) => boolean) {
  let tot = 0;
  for (const m of models) if (!filter || filter(m)) tot += m.weight;
  let x = r * tot;
  for (const m of models) { if (filter && !filter(m)) continue; x -= m.weight; if (x <= 0 && m.weight > 0) return m; }
  return models[0];
}

/** Deterministic street furniture and parked cars, streamed in chunks along each road edge. */
export class Street {
  chunks = new Map<number, Chunk>();
  lostAt = new Map<number, number>();
  signals: { t: Thing; e: Edge; end: 'a' | 'b' }[] = [];
  seats: Thing[] = [];
  parked = 0;
  private timer = 0;
  private queue: { e: Edge; i: number; key: number; d: number }[] = [];
  density = 1;

  constructor(private ctx: GameContext, private net: RoadNet, private props: PropSys, private vehicles: VehicleModel[], private B: Budget) {
  }

  update(dt: number, focus: THREE.Vector3, force = false) {
    this.timer -= dt;
    if (this.timer <= 0 || force) {
      this.timer = 0.5;
      const R = this.B.propR;
      for (const c of this.chunks.values()) if (Math.hypot(c.x - focus.x, c.z - focus.z) > R + 90) this.unload(c);
      this.queue.length = 0;
      for (const e of this.net.near(focus.x, focus.z, R)) {
        if (e.kind !== 'street' && e.kind !== 'major' && e.kind !== 'path') continue;
        if (e.info?.service || e.info?.bridge || e.info?.steps || e.dup) continue;
        const n = Math.ceil(e.len / CH);
        for (let i = 0; i < n; i++) {
          const key = hash2(e.key, i, 7);
          if (this.chunks.has(key)) continue;
          sample(e, (i + 0.5) * (e.len / n), sm);
          const d = Math.hypot(sm.x - focus.x, sm.z - focus.z);
          if (d < R + 30) this.queue.push({ e, i, key, d });
        }
      }
      this.queue.sort((a, b) => b.d - a.d);
      this.rebuild(focus);
      for (const s of this.signals) { const n = s.end === 'a' ? s.e.a : s.e.b; s.t.look.state = this.dark(s.t.position) ? -1 : signalState(n, s.e, U.uTime.value); }
    }
    const t0 = performance.now();
    while (this.queue.length && (force || performance.now() - t0 < 2.5)) { const q = this.queue.pop()!; if (!this.chunks.has(q.key)) this.load(q.e, q.i, q.key); }
  }

  /** Edges were replaced; keep signals pointing at live ones. */
  remap(map: (e: Edge) => Edge | null) {
    this.signals = this.signals.filter((s) => { const e = map(s.e); if (e) s.e = e; return !!e; });
    for (const c of this.chunks.values()) for (const it of c.items) if (it.edge) it.edge = map(it.edge) ?? it.edge;
    this.queue.length = 0; this.timer = 0;
  }

  private unload(c: Chunk) {
    for (const it of c.items) if (it.thing) { const t = it.thing; it.thing = null; t.onDetach = null; if (it.parked) this.parked--; this.props.destroy(t); }
    this.chunks.delete(c.key);
    this.signals = this.signals.filter((s) => s.t.mode === 'static');
    this.seats = this.seats.filter((t) => t.mode === 'static');
  }
  reset() { for (const c of [...this.chunks.values()]) this.unload(c); }

  private rebuild(focus: THREE.Vector3) {
    const now = U.uTime.value;
    for (const c of this.chunks.values()) for (const it of c.items) {
      if (it.thing || it.lost < 0) continue;
      const d = Math.hypot(it.x - focus.x, it.z - focus.z);
      if (it.below && !it.below.thing) continue;
      if ((now - it.lost > 60 && d > 90) || (now - it.lost > 240 && d > 50)) this.spawnItem(it);
    }
  }

  clear(p: THREE.Vector3, r: number) {
    for (const c of this.chunks.values()) for (const it of c.items) {
      if (it.thing && Math.hypot(it.x - p.x, it.z - p.z) < r) { const t = it.thing; t.onDetach?.(t); t.onDetach = null; this.props.destroy(t); }
    }
  }

  private clearings = new Map<string, { x: number; z: number; r: number }[]>();
  private inClearing(x: number, z: number) {
    for (const list of this.clearings.values()) for (const a of list) if ((a.x - x) ** 2 + (a.z - z) ** 2 < a.r * a.r) return true;
    return false;
  }
  /** Hold street furniture back inside a staged area until it is released with an empty list. */
  setClearing(id: string, areas: { x: number; z: number; r: number }[]) {
    if (areas.length) this.clearings.set(id, areas); else this.clearings.delete(id);
    for (const c of this.chunks.values()) for (const it of c.items) {
      if (it.thing && this.inClearing(it.x, it.z)) { const t = it.thing; t.onDetach?.(t); t.onDetach = null; this.props.destroy(t); it.lost = -1e6; }
    }
  }

  private spawnItem(it: Item) {
    if (this.clearings.size && this.inClearing(it.x, it.z)) { it.lost = -1e6; return; }
    if (it.parked) { if (this.parked >= this.B.parked) { it.lost = U.uTime.value - 100; return; } this.parked++; }
    const t = this.props.create(it.model);
    if (it.scale !== 1) { t.setScale(it.scale); t.mass = t.model.mass; t.calcInertia(); }
    t.look.tint.setHex(it.tint);
    t.place(it.x, it.y, it.z, it.yaw);
    t.home = new THREE.Vector3(it.x, it.y, it.z); t.homeYaw = it.yaw;
    if (it.parked) {
      // follow the slope
      const fx = -Math.sin(it.yaw) * 1.5, fz = -Math.cos(it.yaw) * 1.5;
      const a = this.net.floor(it.x + fx, it.z + fz, it.y), b = this.net.floor(it.x - fx, it.z - fz, it.y);
      if (Math.abs(a - b) < 1.5) t.place(it.x, (a + b) / 2 + this.net.facts.roadLift, it.z, it.yaw, Math.atan2(a - b, 3));
    }
    this.props.settle(t);
    it.thing = t; it.lost = -1;
    if (it.below?.thing) it.below.thing.above = t;
    const key = hash2(it.x * 4, it.z * 4, 3);
    this.lostAt.delete(key);
    t.onDetach = () => {
      it.thing = null; it.lost = U.uTime.value; this.lostAt.set(key, it.lost);
      if (it.parked) this.parked--;
      if (it.node) this.signals = this.signals.filter((s) => s.t !== t);
    };
    if (it.node && it.edge) { this.signals.push({ t, e: it.edge, end: it.node }); t.look.state = signalState(it.node === 'a' ? it.edge.a : it.edge.b, it.edge, U.uTime.value); }
    if (it.model === 'bench') this.seats.push(t);
  }

  private load(e: Edge, i: number, key: number) {
    const n = Math.ceil(e.len / CH), L = e.len / n, s0 = i * L, s1 = s0 + L;
    sample(e, s0 + L / 2, sm);
    const c: Chunk = { key, x: sm.x, z: sm.z, items: [] };
    this.chunks.set(key, c);
    const rng = new Rng(key), erng = new Rng(e.key);
    const W = this.ctx.world;
    const dist = W.districtAt?.(sm.x, sm.z);
    const dname = ((dist?.id ?? '') + ' ' + (dist?.name ?? '')).toLowerCase();
    const waterfront = /embarcadero|wharf|waterfront|south beach|marina|pier|ferry/.test(dname) || this.nearWater(sm.x, sm.z);
    const downtown = /financial|soma|union|market|downtown|civic|embarcadero|fidi|mission bay|rincon|tenderloin/.test(dname) || (!dist && e.kind === 'major');
    const industrial = /bayview|dogpatch|industrial|\bport\b|hunter/.test(dname);
    const quiet = /presidio|park|sunset|richmond|twin|marin|noe|bernal|glen|excelsior|ingleside|visitacion|daly|brisbane|sausalito|lake|pacific|cow hollow|potrero|angel/.test(dname);
    const real = this.net.surveyed ? this.net.survey : null;
    const lampKind = (waterfront || /chinatown|north beach|castro|hayes|union/.test(dname) || erng.chance(0.25)) && this.has('lamp2') ? 'lamp2' : 'lamp';
    const dens = this.B.propDensity * clampD(this.density) * (quiet ? 0.45 : real ? 0.7 : 1);
    const placed: [number, number, number][] = [];

    const put = (model: string, s: number, off: number, yaw: number, o: Partial<Item> & { r?: number; stack?: number } = {}) => {
      if (!this.has(model)) return false;
      sample(e, s, sm);
      const x = sm.x - sm.dz * off, z = sm.z + sm.dx * off, r = o.r ?? 0.5;
      if (!o.stack) {
        for (const p of placed) if ((p[0] - x) ** 2 + (p[1] - z) ** 2 < (p[2] + r) ** 2) return false;
        if (o.parked ? this.net.facts.known && this.net.onRoad(x, z, 0.5, e) : this.net.onRoad(x, z, 0.2, e) || this.excluded(x, z)) return false;
      }
      let y = o.parked ? this.net.floor(x, z, sm.y) : this.net.open(x, sm.y, z, Math.min(r, 0.8));
      if (Number.isNaN(y) || Math.abs(y - sm.y) > (this.net.facts.known ? 3 : 2)) return false;
      if (!o.stack && this.crowded(x, y, z, o.parked ? 1.2 : Math.min(r, 1) * 0.6, !!o.parked)) return false;
      if (!o.parked && e.kind !== 'path') { const sf = W.surfaceAt(x, z); if (sf === 'water' || (this.net.facts.known && sf === 'grass')) return false; }
      y += (o.stack ?? 0) + (o.parked ? this.net.facts.roadLift : e.kind === 'path' ? this.net.facts.roadLift * 0.7 : this.net.facts.walkLift);
      placed.push([x, z, r]);
      const cols = this.props.models[model].vehicle?.colors ?? this.colors[model];
      const it: Item = { model, x, y, z, yaw: yawOf(sm.dx, sm.dz) + yaw, tint: o.tint ?? (cols ? rng.pick(cols) : 0xffffff), scale: o.scale ?? 1, thing: null, lost: -1, edge: o.edge, node: o.node, parked: o.parked };
      if (o.stack) it.below = c.items[c.items.length - 1];
      const lost = this.lostAt.get(hash2(x * 4, z * 4, 3));
      c.items.push(it);
      if (lost !== undefined && U.uTime.value - lost < 90) it.lost = lost; else if (it.below && !it.below.thing) it.lost = it.below.lost; else this.spawnItem(it);
      return true;
    };
    // yaw offsets: model faces -Z (along a->b). To face the road from the right side, turn left (+90deg).
    const face = (side: number) => (side ? -Math.PI / 2 : Math.PI / 2);
    const lo = Math.max(s0, e.trimA + 1), hi = Math.min(s1, e.len - e.trimB - 1);

    const news = () => rng.pick(['newsbox', 'newsbox1', 'newsbox2', 'newsbox3']);
    const can = () => rng.pick(['bin', 'bin', 'bin2']);
    // surveyed furniture belonging to this stretch
    const stops: number[] = [], hyd: number[] = [];
    const surveyed = () => {
      if (!real) return;
      sample(e, s0 + L / 2, sm);
      const spots = real.near(sm.x, sm.z, L / 2 + e.width / 2 + 8);
      spots.sort((p, q) => (ORDER[p.k] ?? 9) - (ORDER[q.k] ?? 9));
      for (const sp of spots) {
        const pr = project(e, sp.x, sp.z);
        if (pr.s < s0 || pr.s >= s1 || pr.d > e.width / 2 + 8) continue;
        const side = pr.side >= 0 ? 0 : 1, sg = side ? -1 : 1;
        const owner = this.net.nearest(sp.x, sp.z, 25, (q) => drivable(q) && !q.info?.bridge && q.walk[0] + q.walk[1] > 0);
        if (e.kind === 'path') {
          if (owner && owner.d < owner.e.width / 2 + 6) continue;
          const m = REAL[sp.k]; if (!m) continue;
          if (this.net.nearest(sp.x, sp.z, 12, (q) => q.kind === 'path' && !q.dup)?.e !== e) continue;
          put(m, pr.s, sg * Math.max(pr.d, e.width / 2 + 0.5), face(side), { r: m === 'bench' ? 1 : 0.5 });
          continue;
        }
        if (owner?.e !== e || !e.walk[side]) continue;
        const curb = e.walk[side], ww = e.walkW[side], at = clampN(pr.s, lo, Math.max(lo, hi));
        const off = sg * clampN(pr.d, curb + 0.55, curb + Math.max(0.6, ww - 0.5)), flag = side ? 0 : Math.PI;
        if (sp.k === 'shelter') {
          if (ww >= 2.8 && put('shelter', at, sg * (curb + Math.min(ww - 1.1, 2.4)), face(side), { r: 2.3 })) { stops.push(at); put('bussign', at + (side ? -3.4 : 3.4), sg * (curb + 0.6), flag); }
          else if (put('bussign', at, sg * (curb + 0.6), flag)) stops.push(at);
        } else if (sp.k === 'busstop') { if (put('bussign', at, sg * (curb + 0.6), flag)) stops.push(at); }
        else if (sp.k === 'meter') put('meter', at, sg * (curb + 0.45), face(side), { r: 0.25 });
        else if (sp.k === 'hydrant') { if (put('hydrant', at, sg * (curb + 0.6), face(side))) hyd.push(at); }
        else put(REAL[sp.k], at, off, sp.k === 'bench' ? face(side) + (pr.d < curb + 1.5 ? Math.PI : 0) : face(side) + Math.PI, { r: sp.k === 'bench' ? 1 : 0.5 });
      }
    };

    if (e.kind === 'path') {
      surveyed();
      if (e.width < 2.5) return;
      for (let s = lo + 4; s < hi; s += rng.range(8, 14)) {
        const side = rng.int(2), sg = side ? -1 : 1, off = sg * (e.width / 2 + 0.7);
        const r = rng.next();
        if (r < 0.3) put('bench', s, off, face(side), { r: 1 });
        else if (r < 0.5) put('litterbin', s, off, face(side));
        else if (r < 0.75) put('lamp2', s, off, 0);
        else if (r < 0.87) put('pot', s, off, rng.range(0, 6));
        else this.crates(put, s, off, rng);
      }
      return;
    }

    // intersections
    for (const end of ['a', 'b'] as const) {
      if ((end === 'a' && i !== 0) || (end === 'b' && i !== n - 1)) continue;
      const node = end === 'a' ? e.a : e.b;
      if (node.edges.length < 3 || node.trim === 0) continue;
      // traffic arriving at b drives on the right (side 0)
      const side = end === 'b' ? 0 : 1, sg = side ? -1 : 1;
      if (!e.walk[side]) continue;
      const s = end === 'b' ? e.len - e.trimB - 0.5 : e.trimA + 0.5, off = sg * (e.walk[side] + 0.6);
      const arrives = !(e.oneway && end === 'a') && e.len > 14;
      if (arrives && node.signal) put('signal', s, off, face(side), { edge: e, node: end, r: 0.6 });
      else if (arrives && node.stop) put('stopsign', s, off, end === 'b' ? Math.PI : 0, { r: 0.4 });
      if (e.len < 20) continue;
      const inward = end === 'b' ? -1 : 1;
      if (rng.chance(0.75)) put('litterbin', s + inward * 2.2, off, face(side) + Math.PI);
      if (rng.chance(downtown ? 0.75 : 0.4)) { const k = 2 + rng.int(3); for (let j = 0; j < k; j++) put(news(), s + inward * (3.4 + j * 0.62), off + sg * 0.1, face(side) + Math.PI, { r: 0.3 }); }
      if (!real && rng.chance(0.3)) put('mailbox', s + inward * 6.8, off, face(side) + Math.PI);
    }
    if (hi - lo < 4) return;
    surveyed();

    for (const side of [0, 1]) {
      const sg = side ? -1 : 1, curb = e.walk[side], ww = e.walkW[side];
      const inner = sg * (curb + 0.65), outer = sg * (curb + Math.min(ww, 4.5) - 0.5);
      const hasOuter = ww >= 3.2;
      let hydrantS = -100, stopS = -100;
      if (curb) {
        // the real world paints light pools every 32 m along each path
        const lit = this.net.facts.litGround, spacing = lit ? 32 : lampKind === 'lamp2' ? 20 : 28, shift = lit ? 16 - e.s0 : side ? spacing / 2 : 0;
        for (let s = Math.ceil((lo - shift) / spacing) * spacing + shift; s < hi; s += spacing) put(lampKind, s, inner, face(side), { r: 0.5 });
        if (!real && e.kind === 'major' && i === (side ? Math.floor(n / 3) : Math.floor((2 * n) / 3)) && ww >= 3) {
          const s = (lo + hi) / 2 + 3;
          if (put('shelter', s, sg * (curb + Math.min(ww - 1.1, 2.4)), face(side), { r: 2.3 })) { stopS = s; put('bussign', s + (side ? -3.4 : 3.4), inner, side ? 0 : Math.PI); }
        }
        if (!hyd.length && rng.chance(real ? 0.3 : 0.5)) { const s = rng.range(lo, hi); if (put('hydrant', s, inner, face(side))) hydrantS = s; }
      }
      if (e.park > 0) {
        const fill = (downtown ? 0.6 : 0.72) * clampD(this.density);
        for (let s = Math.max(lo, e.trimA + 8); s < Math.min(hi, e.len - e.trimB - 8); s += 6.6) {
          if (!rng.chance(fill) || Math.abs(s - hydrantS) < 6 || Math.abs(s - stopS) < 12 || hyd.some((h) => Math.abs(s - h) < 6) || stops.some((h) => Math.abs(s - h) < 12)) continue;
          if (side && e.oneway) continue;
          const yaw = (side ? Math.PI : 0) + rng.sym(0.02);
          if (rng.chance(0.012) && put('coveredcar', s, sg * e.park, yaw, { parked: false, r: 2.4 })) continue;
          const v = pickVehicle(this.vehicles, rng.next(), (m) => m.park && (m.kind === 'car' || industrial));
          if (put(v.id, s, sg * e.park, yaw, { parked: true, r: v.len / 2 - 0.3 }) && v.len > 6) s += 2.5;
        }
      }
      if (!curb) continue;
      if (e.park > 0 && downtown && !real) for (let s = lo + 3; s < hi; s += 13.2) if (rng.chance(0.6)) put('meter', s, sg * (curb + 0.45), face(side), { r: 0.25 });
      if (rng.chance(0.55)) put(rng.pick(['parksign', 'parksign', 'speedsign', 'crosssign']), rng.range(lo, hi), sg * (curb + 0.45), side ? 0 : Math.PI, { r: 0.3 });

      // clutter clusters with plenty of light throwables
      const clusters = Math.round(((hi - lo) / 10) * dens + rng.next() * 0.5);
      for (let k = 0; k < clusters; k++) {
        const s = lo + ((k + rng.range(0.2, 0.8)) / clusters) * (hi - lo);
        const out = hasOuter ? outer : inner + sg * 0.1, f = hasOuter ? face(side) : face(side) + Math.PI;
        const r = rng.next();
        if ((industrial && r < 0.6) || r > 0.93) {
          const q = rng.next();
          if (q < 0.25) { put('barrel', s, out, rng.range(0, 6), { r: 0.34 }); put('barrel2', s + 0.72, out, 1, { r: 0.34 }); put(rng.pick(['jerrycan', 'propane']), s - 0.7, out, rng.range(0, 6), { r: 0.28 }); }
          else if (q < 0.42) put('dumpster', s, out, f, { r: 1.2 });
          else if (q < 0.6) { put('generator', s, out, f, { r: 0.6 }); put('jerrycan', s + 1, out, 0.4, { r: 0.28 }); this.stack(put, 'cement', s - 1.3, out, 3, rng); }
          else if (q < 0.75) { this.stack(put, 'tyre', s, out, 2 + rng.int(3), rng); put('handtruck', s + 1.1, out, f, { r: 0.4 }); }
          else if (q < 0.88 || !industrial || ww < 4) { put(rng.pick(['barrier', 'barrier2']), s, inner, f, { r: 1.1 }); put('cone', s + 1.6, inner, 0, { r: 0.25 }); }
          else put('container', s, sg * (curb + ww - 1.4), 0, { r: 3.2 });
        } else if (r < 0.17 && hasOuter && !quiet) { // cafe seating
          const o2 = out - sg * 0.25;
          for (let j = 0; j < 2; j++) {
            const ss = s + j * 2.5;
            if (put('table', ss, o2, 0, { r: 0.42 })) { put('chair', ss - 0.8, o2, rng.sym(0.25), { r: 0.3 }); put('chair', ss + 0.8, o2, Math.PI + rng.sym(0.25), { r: 0.3 }); }
          }
          put('aframe', s - 1.9, o2 - sg * 0.4, rng.sym(0.4), { r: 0.4 }); put('pot', s + 4.2, out, rng.range(0, 6), { r: 0.45 });
        } else if (r < 0.36) this.crates(put, s, out, rng);
        else if (r < 0.52) { // refuse
          const m = 1 + rng.int(3), wheeled = rng.chance(0.5);
          for (let j = 0; j < m; j++) put(wheeled ? 'wheelie' : can(), s + j * 0.85, out, f + rng.sym(0.2), { r: 0.4 });
          const nb = 2 + rng.int(3);
          for (let j = 0; j < nb; j++) put('bag', s + m * 0.85 + j * 0.62, out + rng.sym(0.12), rng.range(0, 6), { r: 0.3, scale: rng.range(0.85, 1.2) });
          if (rng.chance(0.5)) put('boxes', s - 0.9, out, rng.sym(0.5), { r: 0.38 });
        } else if (r < 0.6) { put('bench', s, inner + sg * 0.2, face(side) + (waterfront ? 0 : Math.PI), { r: 1 }); put('litterbin', s + 1.7, inner, f, { r: 0.4 }); }
        else if (r < 0.67) { for (let j = 0; j < 3; j++) put(news(), s + j * 0.62, inner, face(side) + Math.PI, { r: 0.3 }); }
        else if (r < 0.71) put('bikerack', s, inner + sg * 0.3, 0, { r: 0.8 });
        else if (r < 0.78) { // roadwork
          put('barricade', s, inner, f, { r: 1.05 });
          for (let j = 1; j < 5; j++) put('cone', s + 1 + j * 1.3, sg * (curb + 0.35), rng.range(0, 3), { r: 0.25 });
          put(rng.pick(['barrel', 'generator', 'propane']), s - 1.9, inner, rng.range(0, 6), { r: 0.55 });
          if (rng.chance(0.4)) put('barrier', s - 4.2, inner, f, { r: 1.1 });
        } else if (r < 0.84) { put(rng.pick(['aframe', 'wetsign']), s, out, rng.sym(0.5), { r: 0.4 }); put('pot', s + 1.2, out, rng.range(0, 6), { r: 0.45 }); if (rng.chance(0.5)) { put('keg', s - 1.2, out, 0, { r: 0.42 }); put('stool', s - 2.1, out, 0, { r: 0.3 }); } else put('chair2', s - 1.1, out, f + rng.sym(0.5), { r: 0.4 }); }
        else if (r < 0.88) put(downtown || waterfront ? 'cart' : 'dumpster', s, downtown || waterfront ? inner + sg * 0.4 : out, f, { r: 1.2 });
        else if (r < 0.91) put(rng.pick(['utility', 'utility2']), s, inner + sg * 0.1, f, { r: 0.6 });
        else if (downtown && ww > 3) put('planter', s, inner + sg * 0.4, 0, { r: 0.8 });
        else for (let j = 0; j < 3; j++) put('bollard', s + j * 1.6, sg * (curb + 0.4), 0, { r: 0.2 });
      }
    }
  }
  dark: (p: THREE.Vector3) => boolean = () => false;
  colors: Record<string, number[]> = {};
  exclusions: { x: number; z: number; radius: number }[] = [];
  private probe = new THREE.Vector3();
  /** Something from a neighbouring stretch already stands here. */
  private crowded(x: number, y: number, z: number, r: number, car: boolean) {
    let hit = false;
    this.props.grid.each(x, z, r + 4, (t) => { if (!hit && (!car || t.model.vehicle) && t.distTo(this.probe.set(x, y + 0.6, z)) < r) hit = true; });
    return hit;
  }
  private has(id: string) { return !!this.props.models[id]; }
  private excluded(x: number, z: number) { for (const e of this.exclusions) if (e.radius > 0 && (e.x - x) ** 2 + (e.z - z) ** 2 < e.radius * e.radius) return true; return false; }
  private top(id: string) { return this.props.models[id]?.hi.boundingBox!.max.y ?? 0.5; }
  private stack(put: Put, id: string, s: number, off: number, n: number, rng: Rng, yaw = 0) {
    if (!put(id, s, off, yaw + rng.sym(0.15), { r: 0.45 })) return;
    for (let i = 1; i < n; i++) put(id, s, off, yaw + rng.sym(0.3), { stack: this.top(id) * i });
  }
  private crates(put: Put, s: number, off: number, rng: Rng) {
    const along = Math.PI / 2;
    switch (rng.int(4)) {
      case 0: this.stack(put, rng.pick(['crate', 'crate2']), s, off, 1 + rng.int(2), rng, along); this.stack(put, 'boxes', s + 1.25, off, 1 + rng.int(3), rng); put('handtruck', s - 1.3, off, rng.range(0, 6), { r: 0.4 }); break;
      case 1: this.stack(put, 'boxes', s, off, 2 + rng.int(2), rng); this.stack(put, 'boxes', s + 0.95, off, 1 + rng.int(2), rng, 1); put('boxes', s - 0.95, off, rng.range(0, 3), { r: 0.4 }); break;
      case 2: { const c = rng.pick(['crate3', 'crate4', 'tote']); this.stack(put, c, s, off, 2 + rng.int(2), rng); this.stack(put, c, s + 0.95, off, 1 + rng.int(2), rng); put('keg', s - 1.05, off, 0, { r: 0.42 }); break; }
      default: this.stack(put, 'crate2', s, off, 2, rng, along); put('crate', s + 1.6, off, along + rng.sym(0.2), { r: 0.6 }); put('propane', s - 1.2, off, 0, { r: 0.3 });
    }
  }
  private nearWater(x: number, z: number) {
    for (let i = 0; i < 8; i++) { const a = i * 0.785; if (this.ctx.world.isWater(x + Math.cos(a) * 70, z + Math.sin(a) * 70)) return true; }
    return false;
  }
}
const clampN = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const REAL: Record<string, string> = { hydrant: 'hydrant', bench: 'bench', bikerack: 'bikerack', bin: 'litterbin', mailbox: 'mailbox', bollard: 'bollard', utility: 'utility' };
const ORDER: Record<string, number> = { shelter: 0, busstop: 1, hydrant: 2, utility: 3, meter: 20 };
const clampD = (d: number) => Math.max(0, Math.min(1.5, d));
type Put = (m: string, s: number, o: number, y: number, opt?: any) => boolean;
