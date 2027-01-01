import type { DamageInfo, DamageType, Entity, PowerId, PowerRuntime, Prop, Vec3 } from '@/contracts';
import { Kit, type AoeOpts, type HitOpts } from './core';
import { V, rnd } from './vfx/fx';
import { radZone, type Palette } from './vfx/effects';

export const TAU = Math.PI * 2;
export const up = (p: Vec3, y: number) => V(p.x, p.y + y, p.z);
export const around = (c: Vec3, a: number, r: number, y = 0) => V(c.x + Math.cos(a) * r, c.y + y, c.z + Math.sin(a) * r);
export const ease = (t: number) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
export const clamp01 = (t: number) => Math.min(1, Math.max(0, t));

export class SynKit extends Kit {
  constructor(rt: PowerRuntime, pid: PowerId, type: DamageType, pal: Palette, public id: string) {
    const prev = rt.state.kit;
    super(rt, pid, type, pal);
    if (prev === undefined) delete rt.state.kit; else rt.state.kit = prev;
  }
  info(base: number, o: HitOpts = {}): DamageInfo { return super.info(base, { id: this.id, tags: ['ultimate'], ...o }); }
  aoe(c: Vec3, r: number, base: number, o: AoeOpts = {}) { return super.aoe(c, r, base, { tags: ['ultimate', 'aoe'], ...o }); }
  /** Same blow, sent along the ground so each of a cast's many hits scuffs the street instead of digging another crater. */
  impact(p: Vec3, r: number, power: number, dir?: Vec3) {
    const d = dir ?? V(p.x - this.pos.x, 0, p.z - this.pos.z);
    super.impact(p, r, power, d.lengthSq() > 1e-4 ? d.normalize() : this.fwd());
  }
  n(a: number, b: number) { return Math.round(this.L(a, b)); }
  /** Ground point on a circle around c. */
  ring(c: Vec3, a: number, r: number) { return this.ground(around(c, a, r)); }
  scatter(c: Vec3, r: number) { return this.ring(c, rnd(0, TAU), Math.sqrt(Math.random()) * r); }
  /** Leave fallout through the radiation kit when it is installed, otherwise only its visuals. */
  zone(p: Vec3, r: number, dur: number, pal: Palette = this.pal, look?: (r: number, dur: number) => { stop(): void }) {
    const s = this.ctx.powers.runtime('radiation')?.state.kit?.s, add = s?.addZone;
    if (typeof add === 'function') {
      add(p.clone(), r, dur);
      // Dress the zone in this synergy's own look; its rules stay with the radiation kit.
      const zones: { pos: Vec3; r: number; left: number; water: boolean; vis: { stop(): void } }[] = s.zones ?? [];
      const z = zones.reduce<(typeof zones)[0] | null>((b, o) => (!b || o.pos.distanceTo(p) < b.pos.distanceTo(p) ? o : b), null);
      if (look && z && !z.water && z.pos.distanceTo(p) < Math.max(z.r, r)) { z.vis.stop(); z.vis = look(z.r, z.left); }
    } else this.own(look ? look(r, dur) : radZone(this.fx, p, r, dur, pal));
  }
  /** Camera and screen punch for climaxes. */
  punch(p: Vec3, s = 1) {
    const fx = this.fx, f = fx.sfx;
    fx.shake(0.5 + 0.4 * s, 0.5 + 0.6 * s);
    if (!f) return;
    this.ctx.cam.fovKick(4 + 6 * s, 0.6);
    f.hitStop(0.05 + 0.07 * s, 0.1);
    f.flash(this.pal.hot, 0.15 + 0.2 * s, 0.3 + 0.3 * s);
    f.chromatic(0.3 + 0.4 * s, 0.7);
    f.shockwave(p, Math.min(1, 0.5 + 0.5 * s), 0.8, 20 + 20 * s);
  }
}

interface Stoppable { stop: (...a: any[]) => void; alive?: boolean }

/** One cast: owns its effects, held bodies and the per-target damage budget. */
export class Cast {
  alive = true;
  private items: (() => void)[] = [];
  private dealt = new Map<Entity, number>();
  private held = new Set<Entity | Prop>();
  constructor(public k: SynKit, public budget: number, life: number) {
    k.own(this);
    k.after(life, () => this.stop());
  }
  get fx() { return this.k.fx; }
  get pal() { return this.k.pal; }
  own<T extends Stoppable>(h: T): T { this.items.push(() => { if (h.alive !== false) h.stop(0.3); }); return h; }
  defer(fn: () => void) { this.items.push(fn); }
  stop() {
    if (!this.alive) return;
    this.alive = false;
    for (const f of this.items) f();
    this.items = [];
    for (const b of this.held) { if ('removeStatus' in b) b.removeStatus('held'); b.setHeld(false); }
    this.held.clear();
  }
  run(fn: (dt: number, t: number) => boolean | void) { return this.k.run((dt, t) => (this.alive ? fn(dt, t) : false)); }
  after(s: number, fn: () => void) { return this.k.after(s, () => { if (this.alive) fn(); }); }
  times(n: number, iv: number, fn: (i: number) => void, delay = 0) { for (let i = 0; i < n; i++) this.after(delay + i * iv, () => fn(i)); }
  hold<T extends Entity | Prop>(b: T): T { b.setHeld(true, this.k.p); this.held.add(b); return b; }
  drop(b: Entity | Prop, v?: Vec3, dmg = 0) {
    if (!this.held.delete(b)) return;
    if ('launch' in b) b.launch(v ?? V(), this.k.p, this.k.info(dmg, { type: 'force', tags: ['thrown', 'ultimate'] }));
    else { b.setHeld(false); if (v && b.alive) b.applyImpulse(v); }
  }
  props(c: Vec3, r: number, n: number) {
    return this.k.ctx.props.query(c, r, 8000).filter((p) => !p.held && !p.anchored && p.health > 0).slice(0, n).map((p) => this.hold(p));
  }
  liftable(c: Vec3, r: number, n: number) {
    return this.k.near(c, r, n * 2).filter((e) => !this.k.heavy(e) && !e.statuses.has('held') && e !== this.k.ctx.kit.held()).slice(0, n).map((e) => { this.k.status(e, 'held', 8); return this.hold(e); });
  }

  // ---------- damage
  /** `cap` keeps part of the budget in reserve for the finisher. */
  hit(e: Entity, base: number, o: HitOpts = {}, cap = 0.65) {
    const used = this.dealt.get(e) ?? 0, amt = Math.min(base, this.budget * cap - used);
    if (amt <= 0.01 || !e.alive) { if (o.status) this.k.status(e, ...o.status); return 0; }
    this.dealt.set(e, used + amt);
    return this.k.hit(e, amt, o);
  }
  tick(e: Entity, base: number, type?: DamageType) { return this.hit(e, base, { type, tags: ['dot', 'ultimate'] }); }
  blast(c: Vec3, r: number, base: number, o: HitOpts & { destr?: number } = {}) {
    const foes = this.k.foes(c, r);
    for (const e of foes) this.hit(e, base, { from: c, tags: ['ultimate', 'aoe'], ...o });
    if (o.destr) this.k.impact(c, r, o.destr);
    return foes;
  }
  /** Finisher: tops every target up to the budget (a little less at the rim). */
  finish(c: Vec3, r: number, min: number, o: HitOpts & { destr?: number } = {}, reach = r * 2) {
    const foes = [...new Set([...this.k.foes(c, r), ...this.victims.filter((e) => e.position.distanceTo(c) < reach)])];
    for (const e of foes) {
      const edge = clamp01(e.position.distanceTo(c) / r);
      const want = this.budget * (1 - 0.15 * edge) - (this.dealt.get(e) ?? 0);
      if (this.held.has(e)) { e.removeStatus('held'); this.drop(e); }
      this.hit(e, Math.max(min, want), { from: c, tags: ['ultimate', 'aoe'], ...o }, 1);
    }
    this.k.impact(c, r, o.destr ?? this.k.L(60, 100));
    return foes;
  }
  get victims() { return [...this.dealt.keys()].filter((e) => e.alive); }

  /** Fly a body along a curved path. */
  fly(vis: { pos: Vec3; stop(): void }, to: () => Vec3, dur: number, bend: Vec3, end: (p: Vec3) => void) {
    const from = vis.pos.clone();
    this.run((_, t) => {
      const u = Math.min(1, t / dur), e = u * u * (1.6 - 0.6 * u);
      vis.pos.lerpVectors(from, to(), e).addScaledVector(bend, Math.sin(u * Math.PI));
      if (u >= 1) { vis.stop(); end(vis.pos.clone()); return false; }
    });
  }
}
