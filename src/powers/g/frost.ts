import * as THREE from 'three';
import type { Entity, Prop, Vec3 } from '@/contracts';
import type { Kit } from './core';
import * as E from './vfx/effects';
import { V, rnd, type Handle, type Ice, type IceOpts } from './vfx/fx';

interface Chill { stacks: number; t: number; coat?: Handle & { amount: number }; shell?: E.Group; until: number; immune: number; count: number }
export interface Patch { c: Vec3; r: number; until: number; water: boolean; g: E.Group }

/** Shared freezing rules: chill builds to a freeze, frozen ground and water persist as walkable patches. */
export class Frost {
  chill = new Map<Entity, Chill>();
  patches: Patch[] = [];
  /** chill stacks needed to freeze */
  threshold = 4;
  freezeTime = 1.8;
  private coats = 0;
  private props = new Map<Prop, number>();
  thrown = new Map<Prop, (p: Vec3) => void>();

  constructor(public k: Kit) {
    k.s.frost = this;
    k.every(0.25, Infinity, () => this.tick(), false);
    // fire from pack C melts frozen ground
    k.onAny('powersC:ignite', (e) => { if (e?.point) this.melt(e.point, typeof e.data === 'number' ? e.data : 3); });
    k.onAny('city:explosion', (e) => { if (e?.point) this.melt(e.point, (e.radius ?? 4) * 0.6); });
    k.onAny('city:propImpact', (e) => { const cb = e?.prop && this.thrown.get(e.prop); if (cb) cb(e.point ?? e.prop.position); });
    k.cleanup(() => { for (const c of this.chill.values()) { c.coat?.stop(0.3); c.shell?.stop(0.5); } this.chill.clear(); for (const p of this.patches) p.g.stop(1); this.patches = []; });
  }
  private rec(e: Entity) { let c = this.chill.get(e); if (!c) { c = { stacks: 0, t: 0, until: 0, immune: 0, count: 0 }; this.chill.set(e, c); } return c; }
  frozen(e: Entity) { return e.statuses.has('freeze'); }
  chilled(e: Entity) { return e.statuses.has('chill') || e.statuses.has('freeze'); }

  /** Add chill; enough stacks freeze the target solid. */
  add(e: Entity, n = 1) {
    if (!e.alive) return;
    const k = this.k, c = this.rec(e);
    if (this.frozen(e)) return;
    if (k.now < c.immune && !e.tags.has('boss')) return; // freshly thawed enemies resist for a moment
    c.stacks += n; c.t = k.now;
    const need = this.threshold * this.bulk(e);
    // An enemy worn down by the cold freezes before it can die unfrozen.
    const worn = !c.count && !e.tags.has('boss') && e.health < e.maxHealth * 0.55 && c.stacks >= 1.4;
    if ((c.stacks >= need - 1e-6 || worn) && k.now >= c.immune) { this.freeze(e); return; }
    c.stacks = Math.min(c.stacks, need);
    k.status(e, 'chill', 3, Math.min(0.5, 0.2 + (0.3 * c.stacks) / need));
    if (!c.coat?.alive && this.coats < 10 && e.object) { c.coat = k.fx.coat(e.object, e.height, { grow: 0.8, max: 0.55, opacity: 0.6 }); this.coats++; }
  }

  /** Share of the threshold an enemy needs: light creatures freeze in two lances, giants in five. */
  private bulk(e: Entity) {
    if (e.tags.has('boss')) return 3;
    const cost = this.k.ctx.monsters?.catalog?.find((m) => m.kind === e.kind)?.cost ?? (this.k.heavy(e) ? 5 : 1.5);
    const cold = e.resist?.cold ?? 1;
    const base = cost <= 1.2 ? 0.7 : cost <= 3 ? 1 : this.k.heavy(e) ? 1.7 : 1.4;
    return base * (cold >= 1.3 ? 0.85 : cold < 0.7 ? 1.3 : 1) * (e.tags.has('elite') ? 1.6 : 1);
  }

  freeze(e: Entity, dur = this.freezeTime) {
    const k = this.k; if (!e.alive) return false;
    const c = this.rec(e);
    if (this.frozen(e) && c.shell?.alive) return false;
    const boss = e.tags.has('boss');
    if (boss) dur *= 0.4; else dur = Math.min(dur * (k.heavy(e) ? 0.8 : 1), 2.5);
    c.stacks = 0; c.until = k.now + dur; c.immune = k.now + dur + (boss ? 8 : 6);
    c.coat?.stop(0.2); c.coat = undefined;
    e.removeStatus('chill');
    k.status(e, 'freeze', dur, 1);
    if (!e.statuses.has('freeze')) { if (!boss) { c.immune = 0; c.stacks = this.threshold * this.bulk(e); } return false; } // immune
    c.count++;
    const air = e.position.y - k.floor(e.position.x, e.position.z, e.position.y + 1) > 1.5;
    let live = 0; for (const o of this.chill.values()) if (o.shell?.alive) live++;
    if (live < 14) {
      c.shell = E.encase(k.fx, e.position, e.radius, e.height, dur, e.object);
      const sh = c.shell;
      if (air || e.tags.has('flying')) {
        const offs = sh.pieces.map((p) => p.pos.clone().sub(e.position));
        if (!k.heavy(e)) e.applyImpulse(V(0, -15, 0));
        k.run(() => { if (!sh.alive) return false; sh.pieces.forEach((p, i) => p.pos.addVectors(e.position, offs[i])); });
      }
    }
    k.fx.sound('ice.freeze', e.position, 0.7);
    k.fire('frozen', e);
    return true;
  }

  /** Break a frozen target out of its ice for bonus damage. */
  shatter(e: Entity, base = 18, r = 3) {
    const k = this.k, c = this.chill.get(e);
    if (!this.frozen(e) && !c?.shell?.alive) return false;
    c?.shell?.shatter(1.3); if (c) { c.shell = undefined; c.until = 0; }
    e.removeStatus('freeze');
    const p = k.chest(e);
    E.impact(k.fx, p, 1.5 + k.m, undefined, { decal: false });
    k.fx.sound('ice.shatter', p, 1); k.fx.shake(0.2, 0.2);
    k.hit(e, base, { id: 'ice.shatter', tags: ['proc', 'shatter'], kb: 6, up: 3 });
    for (const o of k.foes(p, r)) if (o !== e) { k.hit(o, base * 0.35, { id: 'ice.shatter', tags: ['proc', 'shatter'] }); this.add(o, 1); }
    k.fire('shattered', e, p);
    return true;
  }
  root(e: Entity, dur = 2.5) {
    const k = this.k; if (!e.alive || this.frozen(e)) return;
    if (k.heavy(e)) { this.add(e, 2); return; }
    if (!e.statuses.has('root')) E.shackle(k.fx, k.ground(e.position), e.radius, dur);
    k.status(e, 'root', dur, 1);
  }

  private tick() {
    const k = this.k; this.coats = 0;
    for (const [e, c] of this.chill) {
      if (c.shell && (k.now > c.until || !e.alive || !this.frozen(e))) {
        if (c.shell.alive) c.shell.shatter(e.alive && k.now >= c.until - 0.3 ? 0.7 : 1);
        c.shell = undefined;
      }
      if (!e.alive || (!c.shell && k.now - c.t > 5 && k.now > c.immune)) { c.coat?.stop(1); this.chill.delete(e); continue; }
      if (c.coat?.alive) { this.coats++; if (k.now - c.t > 4) { c.coat.stop(1); c.coat = undefined; c.stacks = 0; } }
    }
    this.patches = this.patches.filter((p) => p.until > k.now);
    // enemies standing on frozen ground keep getting colder
    for (const p of this.patches) if (p.r > 2.5) for (const e of k.foes(p.c, p.r)) if (Math.abs(e.position.y - p.c.y) < 2.5 && k.cd('pz' + e.id, 1)) this.add(e, 0.5);
  }

  isWater(p: Vec3) { const w = this.k.ctx.world; return w.isWater(p.x, p.z) && p.y < w.seaLevel + 1.5; }
  onIce(p: Vec3) { for (const q of this.patches) if (Math.hypot(q.c.x - p.x, q.c.z - p.z) < q.r && Math.abs(q.c.y - p.y) < 3) return q; return null; }

  /** Freeze the surface around a point: glaze on land, a walkable sheet on water. */
  surface(p: Vec3, r: number, life = 10, o: { quiet?: boolean; walls?: boolean } = {}): Patch {
    const k = this.k, c = k.ground(p), water = this.isWater(c);
    const old = this.patches.find((q) => q.c.distanceTo(c) < Math.min(q.r, r) * 0.5 && q.r >= r * 0.8);
    if (old) { old.until = Math.max(old.until, k.now + life * 0.6); return old; }
    const g = E.group();
    if (water) { c.y = k.ctx.world.seaLevel; E.floes(k.fx, c, r, life, g); }
    else {
      g.decals.push(k.fx.decal(c, r, { kind: 'glaze', grow: 0.6 + r * 0.04, life }));
      if (!o.quiet) k.fx.groundFog(c, r, 3 + r * 0.6, { alpha: 0.25 });
      if (o.walls) E.frostWalls(k.fx, c, r * 1.3, 8, life);
    }
    const patch = { c, r, until: k.now + life, water, g };
    this.patches.push(patch); if (this.patches.length > 40) this.patches.shift()!.g.stop(1);
    this.quench(c, r);
    k.ctx.events.emitAny('ice:surface', { point: c.clone(), radius: r, duration: life, water });
    if (r >= 4) this.frostProps(c, r, life);
    return patch;
  }
  /** Thaw frozen ground around a point. */
  melt(p: Vec3, r: number) {
    for (const q of this.patches) {
      if (q.until <= this.k.now || Math.hypot(q.c.x - p.x, q.c.z - p.z) > r + q.r * 0.5) continue;
      if (q.r > r * 2.5) { q.until = Math.min(q.until, this.k.now + 3); continue; }
      q.until = 0; q.g.stop(1.2); this.k.fx.mist(V(q.c.x, q.c.y + 0.5, q.c.z), q.r * 0.5, 4, { rise: 2.5, size: 1 + q.r * 0.3, alpha: 0.35 });
    }
  }
  /** Put out fires laid by pack C, when that pack is installed. */
  private quench(c: Vec3, r: number) {
    const hub = (this.k.ctx.powers?.runtime?.('fire')?.state as any)?.k?.hub;
    if (typeof hub?.clearAt !== 'function') return;
    try { const out = hub.clearAt(c, r, 'fire'); if (out?.length) hub.steamAt?.(c, Math.min(6, r)); } catch { /* optional interop */ }
  }
  frostProps(c: Vec3, r: number, life = 8) {
    if (!this.k.cd('frostProps', 0.5)) return;
    let n = 0;
    for (const p of this.k.ctx.props?.query(c, r) ?? []) {
      if (n >= 4) break;
      if ((p as any).look && 'frost' in (p as any).look) { if (this.k.cd('frostCity', 1)) this.k.impact(c, Math.min(r, 12), 1); return; } // the city frosts its own props
      if (p.kind === 'ice' || (this.props.get(p) ?? 0) > this.k.now || !p.object) continue;
      this.props.set(p, this.k.now + life); n++;
      this.k.fx.coat(p.object, p.radius * 1.6, { grow: 1, life, max: 0.8, opacity: 0.7 });
    }
    if (this.props.size > 60) this.props.clear();
  }

  /** A damaging eruption of ice. */
  erupt(p: Vec3, h: number, base: number, o: IceOpts & { r?: number; up?: number; id?: string; chill?: number; n?: number; g?: E.Group; lean?: Vec3; destr?: number } = {}) {
    const k = this.k, c = k.ground(p), r = o.r ?? 1.5 + h * 0.6;
    const g = E.cluster(k.fx, c, h, { life: 3.5, ...o });
    const go = () => {
      for (const e of k.aoe(c, r, base, { id: o.id ?? 'ice.erupt', up: o.up ?? 6, kb: 3, destr: o.destr ?? Math.min(60, 3 + h * 3) })) this.add(e, o.chill ?? 1.5);
      k.fx.sound('ice.spike', c, Math.min(1, 0.4 + h * 0.08), Math.max(0.6, 1.2 - h * 0.05));
      if (h > 2 && k.cd('debris', 0.5)) k.ctx.destruction.debris(c, k.ctx.world.surfaceAt(c.x, c.z), Math.min(10, 3 + h), Math.min(9, 4 + h * 0.5));
    };
    if (o.delay) k.after(o.delay, go); else go();
    return g;
  }

  /** A damaging travelling ridge. */
  ridge(from: Vec3, dir: Vec3, len: number, h0: number, h1: number, base: number, o: IceOpts & { id?: string; speed?: number; up?: number; chill?: number; width?: number; onEnd?: (p: Vec3) => void; onHit?: (e: Entity) => void; g?: E.Group } = {}) {
    const k = this.k, hit = new Set<Entity>(), speed = o.speed ?? 30; let i = 0, last = from.clone();
    const g = E.ridge(k.fx, from, dir, len, h0, h1, { life: 3.5, ...o, speed, onStep: (p, t) => {
      last = p; const h = h0 + (h1 - h0) * t, r = 1.4 + h * 0.55 * (o.width ?? 1);
      for (const e of k.foes(p, r)) if (!hit.has(e)) { hit.add(e); k.hit(e, base, { id: o.id ?? 'ice.ridge', tags: ['aoe'], up: o.up ?? 8, kb: 3, from }); this.add(e, o.chill ?? 2); o.onHit?.(e); }
      if (i++ % 4 === 0) { k.impact(p, r * 1.3, Math.min(70, 4 + h * 3.5)); if (this.isWater(p)) this.surface(p, r + 2, 10); }
    } });
    k.fx.sound('ice.spike', from, 0.9, 0.8);
    if (o.onEnd) k.after(len / speed, () => o.onEnd!(last.clone()));
    return g;
  }

  /** Fire an ice lance. */
  lance(from: Vec3, to: Vec3, base: number, o: { size?: number; speed?: number; target?: Entity | null; chill?: number; id?: string; pierce?: boolean; splash?: number; proc?: boolean; onHit?: (p: Vec3, e: Entity | null) => void; normal?: Vec3; ice?: IceOpts; freeze?: boolean } = {}) {
    const k = this.k, size = o.size ?? 0.6, dir = V().subVectors(to, from).normalize();
    const b = E.bolt(k.fx, from, dir, size, o.ice);
    const tags = o.proc ? ['proc', 'projectile'] : ['projectile'];
    const strike = (e: Entity) => { k.hit(e, base, { id: o.id ?? 'ice.shard', tags, kb: 3 + size * 2, from }); if (o.freeze) this.freeze(e); else this.add(e, o.chill ?? 1); };
    k.projectile(from, to, o.speed ?? 70, b, (p, e) => {
      if (e && !o.pierce) strike(e);
      if (o.splash) for (const x of k.aoe(p, o.splash, base * 0.5, { id: o.id ?? 'ice.shard', tags: o.proc ? ['proc'] : ['aoe'], destr: o.proc && !k.cd('procD', 0.5) ? 0 : 4 + size * 6 })) if (x !== e) this.add(x, 1);
      else if (!o.proc || k.cd('procD', 0.5)) k.impact(p, 1 + size, (e ? 1.5 : 3) + size * 4, dir);
      E.impact(k.fx, p, size * 1.3, e ? undefined : o.normal);
      if (!e && this.isWater(p)) this.surface(p, 2.5 + size * 2, 8);
      k.fx.sound('ice.impact', p, 0.6);
      o.onHit?.(p, e);
    }, { homing: o.pierce ? null : o.target, pierce: o.pierce ? (e) => { strike(e); E.impact(k.fx, k.chest(e), size, undefined, { decal: false }); } : undefined, hitR: 0.5 + size * 0.5 });
    return b;
  }

  /** Hailstone or falling icicle. */
  hail(p: Vec3, size: number, base: number, o: { r?: number; id?: string; chill?: number; height?: number; time?: number; destr?: number; big?: boolean; ice?: IceOpts } = {}) {
    const k = this.k, c = k.ground(p);
    E.fall(k.fx, c, size, { height: o.height ?? 25, time: o.time ?? 0.6, slant: V(rnd(-4, 4), 0, rnd(-4, 4)), kind: o.big ? 'chunk' : 'lance', ice: o.ice, onHit: () => {
      if (k.s.dead) return;
      for (const e of k.aoe(c, o.r ?? 2 + size * 1.5, base, { id: o.id ?? 'ice.hail', tags: ['aoe'], destr: o.destr ?? Math.min(80, 4 + size * 10), kb: 4, up: 2 })) this.add(e, o.chill ?? 1);
      k.fx.sound('ice.impact', c, 0.5, 0.8);
      if (o.big) { E.cluster(k.fx, c, size * 2.2, { life: 2.5, n: 4 }); k.fx.shake(0.3, 0.3); }
      if (this.isWater(c)) this.surface(c, 3 + size * 2, 8);
    } });
  }

  /** Throwaway ice block the base grab can hold. */
  block(p: Vec3, size: number): Prop | null {
    const k = this.k; if (!k.ctx.props?.spawn) return null;
    const mesh = k.fx.iceMesh('chunk', size * 0.6, { frost: 0.35 }); const g = new THREE.Group(); g.add(mesh);
    const prop = k.ctx.props.spawn('ice', p, size, g);
    if (!prop) { k.fx.releaseMesh(mesh); return null; }
    prop.mass = Math.min(prop.mass, Math.max(20, k.ctx.kit.stats.maxLiftMass * 0.9));
    let gone = false;
    const drop = () => { if (gone) return; gone = true; k.fx.releaseMesh(mesh); if (k.ctx.kit.held() !== prop) k.ctx.props.remove(prop); };
    (prop as any).__iceDrop = drop;
    k.cleanup(drop); k.after(20, () => { if (k.ctx.kit.held() !== prop) drop(); });
    return prop;
  }

  /** Ice plates riding on the hero's body. */
  armor(n: number, size: number, o: IceOpts = {}): Handle & { plates: Ice[] } {
    const k = this.k; const plates: Ice[] = []; const mounts: { s: 'handL' | 'handR' | 'chest' | 'back' | 'head'; off: Vec3; dir: Vec3 }[] = [
      { s: 'chest', off: V(0.28, 0.22, 0), dir: V(0.8, 0.7, 0.1) }, { s: 'chest', off: V(-0.28, 0.22, 0), dir: V(-0.8, 0.7, 0.1) },
      { s: 'handR', off: V(0, 0.05, 0), dir: V(0.3, -0.2, 1) }, { s: 'handL', off: V(0, 0.05, 0), dir: V(-0.3, -0.2, 1) },
      { s: 'back', off: V(0.12, 0.1, 0.05), dir: V(0.4, 1, 0.6) }, { s: 'back', off: V(-0.12, 0.1, 0.05), dir: V(-0.4, 1, 0.6) },
      { s: 'back', off: V(0, -0.1, 0.08), dir: V(0, 0.6, 1) }, { s: 'chest', off: V(0, -0.05, -0.08), dir: V(0, 0.3, -1) },
    ];
    const use = mounts.slice(0, n);
    for (let i = 0; i < use.length; i++) plates.push(k.fx.ice(i % 2 ? 'splinter' : 'blade', k.pos, size * (i === 2 || i === 3 ? 0.6 : 1), { mode: 'scale', grow: 0.4, life: Infinity, delay: i * 0.05, ...o }));
    const q = new THREE.Quaternion(), q2 = new THREE.Quaternion(), up = V(0, 1, 0), d = V();
    const h = { alive: true, plates, stop: (f = 0.4) => { h.alive = false; plates.forEach((p) => p.stop(f)); } };
    k.run(() => {
      if (!h.alive) return false;
      q.setFromAxisAngle(up, k.p.yaw);
      use.forEach((m, i) => { const p = plates[i]; k.p.avatar.socketWorld(m.s, p.pos).add(d.copy(m.off).applyQuaternion(q)); p.quat.setFromUnitVectors(up, d.copy(m.dir).normalize()).premultiply(q).multiply(q2.setFromAxisAngle(up, i)); });
    });
    return k.own(h);
  }
}
export const frostOf = (k: Kit): Frost => k.s.frost ?? new Frost(k);
