import type { Entity, GameContext, Prop, SurfaceKind, Vec3 } from '@/contracts';
import { D, Fx, P, V, WHITE, rnd } from '../fx/fx';
import { PAL, SOOT, arcs, explosion, flames, groundFx, steam, embers, type El } from '../fx/recipes';

/** Shared per-context hub: VFX engine + elemental world simulation. */
export interface Cell { i: number; j: number; p: Vec3; surf: SurfaceKind; fire: number; fuel: number; frost: number; wet: number; charge: number; burnt: number; decal: number; decalKind: number; decalT: number; power: number }
export interface WorldMods {
  spread: number;       // fire spread multiplier
  burnAny: boolean;     // fire spreads over asphalt/concrete
  fireLife: number; frostLife: number;
  conduct: number;      // conduction range multiplier
  superconductor: boolean; // frost conducts
  meltwater: boolean;
  carBombs: boolean;
  noQuench: boolean;
}
type Listener = (kind: WorldEvent, p: Vec3, data?: any) => void;
export type WorldEvent = 'steam' | 'ignite' | 'spread' | 'freezeWater' | 'conduct' | 'propIgnite' | 'propExplode' | 'melt' | 'shatterIce' | 'quench';

const CELL = 3;
const FUEL: Record<SurfaceKind, number> = { grass: 1, foliage: 1.4, wood: 1.6, dirt: 0.25, asphalt: 0.12, concrete: 0.05, brick: 0.08, glass: 0, metal: 0.05, water: 0, flesh: 0.5 };
const key = (i: number, j: number) => (i + 32768) * 65536 + (j + 32768);

export interface BurningProp { prop: Prop; t: number; life: number }

export class Hub {
  fx: Fx;
  cells = new Map<number, Cell>();
  burning = new Map<Prop, BurningProp>();
  frozenProps = new Map<Prop, number>();
  mods: WorldMods = Hub.baseMods();
  listeners = new Set<Listener>();
  /** Damage callback installed by the active kits (scaled dps by element). */
  hurt: ((e: Entity, el: El, dps: number, cell: Cell | null) => void) | null = null;
  dmgScale = 1;
  private acc = 0; private raf = 0; users = 0; drivers: object[] = [];
  maxCells: number;
  stats: Record<string, number> = {};
  /** Long cooldowns that survive runtime reinstalls. */
  memo: Record<string, any> = {};

  static baseMods(): WorldMods { return { spread: 1, burnAny: false, fireLife: 1, frostLife: 1, conduct: 1, superconductor: false, meltwater: true, carBombs: false, noQuench: false }; }

  constructor(readonly ctx: GameContext) {
    this.fx = new Fx(ctx);
    this.fx.floorAt = (x, y, z) => this.floor(x, z, y + 0.5);
    this.maxCells = { low: 90, medium: 160, high: 260, ultra: 360 }[ctx.quality] ?? 160;
  }

  /** Advance once per game frame regardless of how many runtimes drive us. */
  drive(who: object, dt: number) { if (this.drivers[0] === who) this.step(dt); }
  attach(who: object) { this.drivers.push(who); return () => { this.drivers = this.drivers.filter((d) => d !== who); }; }
  step(dt: number) { this.fx.update(dt); this.sim(dt); }
  /** Fallback clock for previews, which have no runtime. */
  autoStart() {
    this.users++;
    if (this.raf || typeof requestAnimationFrame === 'undefined') return;
    let last = performance.now();
    const tick = () => {
      const now = performance.now(), dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      if (dt < 0.004) return;
      last = now;
      if (this.drivers.length === 0 && !this.manual) this.step(dt);
    };
    const loop = () => { this.raf = requestAnimationFrame(loop); tick(); };
    this.raf = requestAnimationFrame(loop);
  }
  manual = false;
  autoStop() { if (--this.users <= 0) { this.users = 0; if (this.raf) cancelAnimationFrame(this.raf); this.raf = 0; } }

  emit(kind: WorldEvent, p: Vec3, data?: any) {
    this.stats[kind] = (this.stats[kind] ?? 0) + 1;
    this.ctx.events?.emitAny('powersC:' + kind, { point: p, data });
    for (const l of this.listeners) l(kind, p, data);
  }
  on(l: Listener) { this.listeners.add(l); return () => { this.listeners.delete(l); }; }

  floor(x: number, z: number, y = 1e4) {
    const w = this.ctx.world;
    if (!w) return 0;
    const f = w.floorHeight(x, z, y), g = Number.isFinite(f) ? f : w.groundHeight(x, z);
    return w.isWater(x, z) ? Math.max(w.seaLevel, g) : g;
  }
  ground(p: Vec3, out = V()) { return out.set(p.x, this.floor(p.x, p.z, p.y + 2), p.z); }
  isWater(x: number, z: number) { return !!this.ctx.world?.isWater(x, z); }

  cell(x: number, z: number, y?: number, create = true): Cell | undefined {
    const i = Math.floor(x / CELL), j = Math.floor(z / CELL), k = key(i, j);
    let c = this.cells.get(k);
    if (c || !create) return c;
    if (this.cells.size >= this.maxCells) { const first = this.cells.keys().next().value!; this.drop(first); }
    const cx = (i + 0.5) * CELL, cz = (j + 0.5) * CELL;
    const surf: SurfaceKind = this.isWater(cx, cz) ? 'water' : this.ctx.world?.surfaceAt(cx, cz) ?? 'asphalt';
    c = { i, j, p: V(cx, this.floor(cx, cz, (y ?? 0) + 3), cz), surf, fire: 0, fuel: FUEL[surf] ?? 0.1, frost: 0, wet: 0, charge: 0, burnt: 0, decal: -1, decalKind: -1, decalT: 0, power: 1 };
    this.cells.set(k, c);
    return c;
  }
  private drop(k: number) { const c = this.cells.get(k); if (c && c.decal >= 0 && c.decalT > this.fx.time) this.fx.endDecal(c.decal); this.cells.delete(k); }
  private paint(c: Cell, mode: number, life: number) {
    if (c.decalKind === mode && c.decalT - this.fx.time > life * 0.5) return;
    const col = mode === D.elec ? PAL.elec.a : WHITE;
    c.decal = this.fx.decal(mode, c.p, CELL * 0.95, life, col, mode === D.wet ? 0 : 1.1);
    c.decalKind = mode; c.decalT = this.fx.time + life;
  }
  private each(p: Vec3, r: number, fn: (c: Cell) => void, create = true) {
    const n = Math.ceil(r / CELL), ci = Math.floor(p.x / CELL), cj = Math.floor(p.z / CELL);
    let count = 0;
    for (let a = -n; a <= n; a++) for (let b = -n; b <= n; b++) {
      const x = (ci + a + 0.5) * CELL, z = (cj + b + 0.5) * CELL;
      if ((a || b) && Math.hypot(x - p.x, z - p.z) > r) continue;
      if (++count > 80) return;
      const c = this.cell(x, z, p.y, create);
      if (c && Math.abs(c.p.y - p.y) < 6 + r * 0.3) fn(c);
    }
  }
  near(p: Vec3, r: number, test: (c: Cell) => boolean) { const out: Cell[] = []; for (const c of this.cells.values()) if (test(c) && Math.hypot(c.p.x - p.x, c.p.z - p.z) <= r + CELL * 0.5) out.push(c); return out; }

  // ---------- elemental application ----------
  ignite(p: Vec3, r: number, life = 5) {
    let steamed = false;
    this.each(p, r, (c) => {
      if (c.frost > 0 && !this.mods.noQuench) { this.melt(c); steamed = true; return; }
      if (c.surf === 'water' || c.wet > 0) { if (!steamed) this.steamAt(c.p, 2); steamed = true; c.wet = Math.max(0, c.wet - 4); return; }
      const was = c.fire > 0;
      c.fire = Math.max(c.fire, life * this.mods.fireLife * (0.6 + Math.min(1, c.fuel) * 0.8));
      if (!was) this.paint(c, D.scorch, c.fire + 6);
    });
    for (const pr of this.props(p, r + 1)) this.igniteProp(pr);
    this.emit('ignite', p, r);
  }
  private melt(c: Cell) {
    c.frost = 0; if (c.decal >= 0) this.fx.endDecal(c.decal); c.decalKind = -1;
    if (c.surf !== 'water' && this.mods.meltwater) { c.wet = 12; this.paint(c, D.wet, 12); }
    this.steamAt(c.p, 1.5); this.emit('melt', c.p, c);
  }
  private lastSteam = 0;
  steamAt(p: Vec3, r: number) {
    if (this.fx.time - this.lastSteam < 0.08) return;
    this.lastSteam = this.fx.time;
    steam(this.fx, V(p.x, p.y + 0.5, p.z), r, 5);
    this.emit('steam', p, r);
  }
  freeze(p: Vec3, r: number, life = 10) {
    let water = false;
    this.each(p, r, (c) => {
      if (c.fire > 0 && !this.mods.noQuench) { c.fire = 0; this.steamAt(c.p, 1.5); this.emit('quench', c.p, c); if (c.decal >= 0) this.fx.endDecal(c.decal); c.decalKind = -1; }
      c.wet = 0;
      if (c.surf === 'water' && c.frost <= 0) water = true;
      c.frost = Math.max(c.frost, life * this.mods.frostLife);
      this.paint(c, D.frost, c.frost);
    });
    if (water) this.emit('freezeWater', p, r);
    for (const [pr] of this.burning) if (pr.position.distanceTo(p) < r + pr.radius) { this.burning.delete(pr); this.steamAt(pr.position, 2); }
  }
  soak(p: Vec3, r: number, life = 10) { this.each(p, r, (c) => { if (c.surf === 'water') return; if (c.fire > 0) { c.fire = 0; this.steamAt(c.p, 1.5); } c.wet = life; c.decalKind = -1; this.paint(c, D.wet, life); }); }
  clearAt(p: Vec3, r: number, what: 'fire' | 'frost' | 'wet') {
    const cs = this.near(p, r, (c) => c[what] > 0);
    for (const c of cs) { c[what] = 0; if (c.decal >= 0) this.fx.endDecal(c.decal); c.decalKind = -1; }
    return cs;
  }
  state(p: Vec3) { return this.cell(p.x, p.z, p.y, false); }
  frozenAt(p: Vec3) { return (this.state(p)?.frost ?? 0) > 0; }
  conductive(c: Cell) { return c.wet > 0 || (c.surf === 'water' && c.frost <= 0) || (this.mods.superconductor && c.frost > 0); }

  props(p: Vec3, r: number, maxMass?: number): Prop[] { try { return this.ctx.props?.query(p, r, maxMass) ?? []; } catch { return []; } }
  static flammable(pr: Prop) { return pr.surface === 'wood' || pr.surface === 'foliage' || pr.surface === 'grass' || /tree|bush|crate|bench|wood|planter|tyre/.test(pr.kind); }
  static metal(pr: Prop) { return pr.surface === 'metal' || /car|bus|truck|lamp|pole|hydrant|sign|vehicle|taxi|tram/.test(pr.kind); }
  static vehicle(pr: Prop) { return !/cart|handtruck|cablecar|bush/.test(pr.kind) && /car|bus|truck|taxi|vehicle|van|cab|barrel|propane|fuel|gas|jerrycan|generator/.test(pr.kind); }

  igniteProp(pr: Prop) {
    if (this.burning.has(pr) || pr.held || this.burning.size > 24) return false;
    const veh = Hub.vehicle(pr);
    if (!Hub.flammable(pr) && !(veh && this.mods.carBombs)) return false;
    this.burning.set(pr, { prop: pr, t: 0, life: veh ? 3 : 8 });
    this.emit('propIgnite', pr.position, pr);
    return true;
  }

  /** Electricity entering the world at p. Returns the conductive reach and the chain of conductors touched. */
  conduct(p: Vec3, r = 14): { points: Vec3[]; props: Prop[]; water: boolean; reach: number } {
    r *= this.mods.conduct;
    const points: Vec3[] = [], hitProps: Prop[] = [];
    const g = this.ground(p);
    let water = this.isWater(g.x, g.z) && (!this.frozenAt(g) || this.mods.superconductor);
    const start = this.state(g);
    if (water || (start && this.conductive(start)) || this.near(g, 2.5, (c) => this.conductive(c)).length) {
      // flood fill over conductive cells
      const seen = new Set<Cell>(); const q: Cell[] = [];
      const s0 = this.cell(g.x, g.z, g.y)!; q.push(s0); seen.add(s0);
      for (const c of this.near(g, 3, (c) => this.conductive(c))) if (!seen.has(c)) { seen.add(c); q.push(c); }
      let n = 0;
      while (q.length && n < 40) {
        const c = q.shift()!; n++;
        c.charge = 1.5; points.push(c.p);
        if (c.surf === 'water') water = true;
        if (n % 3 === 1) this.fx.decal(D.elec, c.p, CELL * 1.3, 1.2, PAL.elec.a, 1.4);
        for (const [a, b] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          const x = c.p.x + a * CELL, z = c.p.z + b * CELL;
          if (Math.hypot(x - g.x, z - g.z) > r) continue;
          const nc = this.cell(x, z, c.p.y, this.isWater(x, z));
          if (nc && !seen.has(nc) && this.conductive(nc)) { seen.add(nc); q.push(nc); }
        }
      }
      for (let i = 0; i < 6; i++) { const a = rnd(0, 6.28), d = r * rnd(0.4, 0.9); const e = V(g.x + Math.cos(a) * d, g.y + 0.1, g.z + Math.sin(a) * d); if (water ? this.isWater(e.x, e.z) : true) this.fx.bolt(V(g.x, g.y + 0.1, g.z), water ? e : (points[(Math.random() * points.length) | 0] ?? e), PAL.elec.a, { w: 0.18, life: 0.5, jag: 0.12, branches: 3 }); }
    }
    // hop along metal
    let from = p.clone();
    const cands = this.props(p, r * 1.5).filter((pr) => Hub.metal(pr) && !pr.held);
    for (let hop = 0; hop < 6; hop++) {
      let best: Prop | null = null, bd = r * 0.75;
      for (const pr of cands) { if (hitProps.includes(pr)) continue; const d = pr.position.distanceTo(from) - pr.radius; if (d < bd) { bd = d; best = pr; } }
      if (!best) break;
      hitProps.push(best); points.push(best.position.clone());
      this.fx.bolt(from, best.position, PAL.elec.a, { w: 0.2, life: 0.35, branches: 2 });
      arcs(this.fx, best.position, best.radius + 1, 2);
      from = best.position.clone();
    }
    if (points.length) this.emit('conduct', g, { points, props: hitProps, water });
    return { points, props: hitProps, water, reach: water ? r : 0 };
  }

  private sim(dt: number) {
    // per-frame visuals on a subset
    if (this.cells.size) {
      const budget = 1 / Math.max(1, this.cells.size / 30);
      const cam = this.ctx.camera?.position;
      for (const c of this.cells.values()) {
        if (cam && c.p.distanceToSquared(cam) > 150 * 150) continue;
        if (c.fire > 0) groundFx(this.fx, c.p, 'fire', CELL * 0.6, dt, budget * Math.min(1, c.fire / 1.5) * (0.35 + Math.min(0.6, c.fuel)));
        else if (c.charge > 0) groundFx(this.fx, c.p, 'elec', CELL * 0.6, dt, budget);
        else if (c.frost > 0) groundFx(this.fx, c.p, 'ice', CELL * 0.6, dt, budget * 0.25);
      }
    }
    for (const [pr, b] of this.burning) {
      b.t += dt;
      const s = Math.min(3, Math.max(0.6, pr.radius));
      for (let i = this.fx.n(dt * (10 + s * 8)); i > 0; i--) this.fx.emit(P.flame, pr.position.x + rnd(-0.6, 0.6) * s, pr.position.y + rnd(0, 1.2) * s, pr.position.z + rnd(-0.6, 0.6) * s, { vy: 1.5, s0: 0.7 + s * 0.5, s1: 0.6 + s * 0.4, life: rnd(0.7, 1.1) });
      if (Math.random() < dt * 5) this.fx.emit(P.smoke, pr.position.x, pr.position.y + s * 1.5, pr.position.z, { vy: 3, s0: 1.2, s1: 3.5 + s, life: 4.5, col: SOOT, a: 0.7, turb: 0.4, heat: 1 });
      if (b.t > b.life || (pr.health <= 0 && !Hub.vehicle(pr))) {
        this.burning.delete(pr);
        if (Hub.vehicle(pr)) this.explodeProp(pr);
        else pr.damage({ amount: 9999 * this.dmgScale, type: 'fire', source: this.ctx.player, powerId: 'fire', point: pr.position.clone() });
      }
    }
    this.acc += dt;
    if (this.acc < 0.5) return;
    const st = this.acc; this.acc = 0;
    const spread: Cell[] = [];
    for (const [k, c] of this.cells) {
      if (c.fire > 0) {
        c.fire -= st; c.burnt += st;
        const f = this.mods.burnAny ? Math.max(c.fuel, 0.35) : c.fuel;
        if (f * this.mods.spread > 0.3 && Math.random() < f * 0.35 * this.mods.spread && this.cells.size < this.maxCells) spread.push(c);
      }
      if (c.frost > 0) { c.frost -= st; if (c.frost <= 0 && c.surf !== 'water' && this.mods.meltwater && Math.random() < 0.3) c.wet = 5; }
      c.wet -= st; c.charge -= st;
      if (c.fire <= 0 && c.frost <= 0 && c.wet <= 0 && c.charge <= 0) { c.burnt += st; if (c.burnt > 20 || c.burnt === st) this.cells.delete(k); }
    }
    for (const c of spread) {
      const d = [[1, 0], [-1, 0], [0, 1], [0, -1]][(Math.random() * 4) | 0];
      const n = this.cell(c.p.x + d[0] * CELL, c.p.z + d[1] * CELL, c.p.y)!;
      const f = this.mods.burnAny ? Math.max(n.fuel, 0.35) : n.fuel;
      if (n.fire > 0 || n.burnt > 0 || n.surf === 'water' || n.wet > 0 || f * this.mods.spread < 0.3 || Math.abs(n.p.y - c.p.y) > 3) continue;
      if (n.frost > 0) { this.melt(n); continue; }
      n.fire = (3 + f * 5) * this.mods.fireLife; n.burnt = 0.01;
      this.paint(n, D.scorch, n.fire + 6);
      this.emit('spread', n.p, n);
      if (Math.random() < 0.3) for (const pr of this.props(n.p, 3)) this.igniteProp(pr);
      if (Math.random() < 0.15) this.ctx.destruction?.impact({ point: n.p.clone(), radius: 2.5, power: 4, type: 'fire', byPlayer: true });
    }
    for (const [pr] of this.burning) {
      if (Math.random() < 0.3) this.ignite(this.ground(pr.position), 2, 4);
      for (const o of this.props(pr.position, 5 * this.mods.spread)) if (o !== pr && Math.random() < 0.25 * this.mods.spread) this.igniteProp(o);
      if (this.hurt) for (const e of this.ctx.entities.hostiles('player', pr.position, pr.radius + 2.5)) this.hurt(e, 'fire', 4, null);
    }
    for (const [pr, t] of this.frozenProps) { if (t - st <= 0) this.frozenProps.delete(pr); else this.frozenProps.set(pr, t - st); }
    if (this.hurt && this.cells.size && this.ctx.player) {
      for (const e of this.ctx.entities.hostiles('player', this.ctx.player.position, 120)) {
        const c = this.state(e.position);
        if (!c || Math.abs(c.p.y - e.position.y) > 3) continue;
        if (c.fire > 0) this.hurt(e, 'fire', 4, c);
        if (c.frost > 0) this.hurt(e, 'ice', 1, c);
        if (c.charge > 0) this.hurt(e, 'elec', 4, c);
      }
    }
  }
  explodeProp(pr: Prop, r = 7) {
    const p = pr.position.clone(), g = this.ground(p);
    explosion(this.fx, p, 'fire', r * 0.8, g, 0.7);
    flames(this.fx, p, 10, 1.5, 6); embers(this.fx, p, 30, 10);
    const pl = this.ctx.player;
    pr.damage({ amount: 9999 * this.dmgScale, type: 'fire', source: pl, powerId: 'fire', point: p });
    this.ctx.combat?.damageArea({ center: p, radius: r, amount: 35 * this.dmgScale, type: 'fire', source: pl, powerId: 'fire', abilityId: 'powersC.propExplode', knockback: 14, lift: 8, falloff: 0.4, destruction: 18, tags: ['aoe', 'proc'] });
    this.emit('propExplode', p, pr);
    this.ignite(g, 3, 5);
  }
  private wx: { prev: object; n: number } | null = null;
  /** Override the weather; overlapping effects share one saved state. */
  weather(w: { fog?: number; overcast?: number; storm?: number; tint?: number }) {
    const r = this.ctx.render; if (!r?.setWeather) return () => {};
    const st = (this.wx ??= { prev: r.weather ? { ...r.weather } : {}, n: 0 });
    st.n++; r.setWeather(w, 1.5);
    let done = false;
    return () => { if (done) return; done = true; if (--st.n === 0) { this.wx = null; r.setWeather(st.prev, 3); } };
  }
  reset() { this.memo = {}; this.cells.clear(); this.burning.clear(); this.frozenProps.clear(); this.fx.clear(); }
}

const hubs = new WeakMap<GameContext, Hub>();
export function hub(ctx: GameContext): Hub { let h = hubs.get(ctx); if (!h) { h = new Hub(ctx); hubs.set(ctx, h); } return h; }
