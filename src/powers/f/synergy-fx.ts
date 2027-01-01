import type { DamageInfo, DamageType, Entity, PowerId, PowerRuntime, Prop, Vec3 } from '@/contracts';
import { Kit, type AoeOpts, type HitOpts } from './core';
import { V, col, randDir, rnd, type Col, type Handle } from './vfx/fx';
import { explosion, radZone, type Palette } from './vfx/effects';
import type { PKind } from './vfx/particles';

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
  n(a: number, b: number) { return Math.round(this.L(a, b)); }
  /** Ground point on a circle around c. */
  ring(c: Vec3, a: number, r: number) { return this.ground(around(c, a, r)); }
  scatter(c: Vec3, r: number) { return this.ring(c, rnd(0, TAU), Math.sqrt(Math.random()) * r); }
  /** Leave fallout through the radiation kit when it is installed, otherwise only its visuals. */
  zone(p: Vec3, r: number, dur: number, pal: Palette = this.pal) {
    const add = this.ctx.powers.runtime('radiation')?.state.kit?.s?.addZone;
    if (typeof add === 'function') add(p.clone(), r, dur);
    else this.own(radZone(this.fx, p, r, dur, pal));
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
  light(p: Vec3, c: Col, s: number, range: number) {
    const l = this.fx.light(p, c, s, range, Infinity);
    if (l) this.defer(() => l.release());
    return l;
  }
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

  // ---------- composite visuals
  warp(p: Vec3, r: number, strength = 0.6, life = 0.6) { this.fx.distort(p.clone(), r, strength, life); }
  emit(rate: number, fn: (t: number) => void) { return this.run((dt, t) => { for (let i = this.fx.n(rate * dt); i > 0; i--) fn(t); }); }
  mote(kind: PKind, p: Vec3, v: Vec3, color: Col, size: number, life: number, intensity = 2.5, size1 = 0, drag = 0) {
    if (kind === 'fire') { size1 = Math.max(size1, size * 1.2); drag = Math.max(drag, 1); }
    else if (kind === 'spark' || kind === 'streak') { size *= 0.6; intensity *= 2; }
    this.fx.emit({ kind, p, v, color: col(color), size, size1, life, intensity, drag });
  }
  /** Smoke puff, optionally lit from inside by `glow`. */
  smoke(p: Vec3, v: Vec3, color: Col, size: number, life: number, alpha = 0.45, glow?: Col, grow = 2.2) {
    this.fx.emit({ kind: 'smoke', p, v, color: col(color), size, size1: size * grow, life, intensity: 1, alpha, drag: 0.8, glow: glow === undefined ? undefined : col(glow).clone().multiplyScalar(0.8) });
  }
  /** Grit, embers and dust drawn inward on a swirl. */
  inflow(c: Vec3, r: number, color: Col, rate = 60, flat = 0.3) {
    return this.emit(rate, () => {
      const d = randDir(); d.y *= flat; d.normalize();
      const p = c.clone().addScaledVector(d, r * rnd(0.6, 1.1));
      const v = V().subVectors(c, p).multiplyScalar(1.5).add(V(-d.z, 0, d.x).multiplyScalar(r * 0.9));
      const roll = Math.random();
      if (roll < 0.45) this.mote('streak', p, v, color, rnd(0.03, 0.07), 0.6, 2.5, 0.02);
      else if (roll < 0.8) this.mote('ember', p, v, this.pal.hot, rnd(0.05, 0.1), 0.6, 3);
      else this.fx.emit({ kind: 'smoke', p, v, color: col(this.pal.smoke), size: r * rnd(0.12, 0.2), size1: r * 0.06, life: 0.65, intensity: 1, alpha: 0.4 });
    });
  }
  /** Smoke and embers curling along a noisy path between two points. */
  stream(a: Vec3, b: Vec3, color: Col, n = 14) {
    const d = V().subVectors(b, a), ph = rnd(0, TAU);
    for (let i = this.fx.n(n); i > 0; i--) {
      const u = Math.random(), w = Math.sin(u * Math.PI);
      const p = a.clone().addScaledVector(d, u).add(V(Math.sin(u * 8 + ph) * w, w * 1.2, Math.cos(u * 7 + ph) * w));
      const v = d.clone().multiplyScalar(0.8);
      if (Math.random() < 0.5) this.fx.emit({ kind: 'smoke', p, v, color: col(this.pal.smoke), glow: col(color).clone().multiplyScalar(0.5), size: 0.6 + w * 0.6, size1: 1.6, life: 0.7, intensity: 1, alpha: 0.6, delay: u * 0.12 });
      else this.fx.emit({ kind: 'streak', p, v: v.multiplyScalar(2), color: col(color), size: 0.05, size1: 0.02, life: 0.3, intensity: 3, delay: u * 0.12 });
    }
  }
  /** Compact ball of plasma shedding sparks. No light, so several stay cheap. */
  ball(p: Vec3, r: number, main: Col) {
    const pos = p.clone(); let on = true;
    const h = this.own(this.fx.shell('orb', pos, r, { color: main, color2: this.pal.hot, life: Infinity, power: 1.8, disp: 0.18, spin: 5, update: (h) => { h.pos.copy(pos); } }));
    this.fx.crackle(() => (on && this.alive ? pos : null), r * 1.8, Infinity, main, 16, 0.06);
    this.run((dt) => {
      if (!on) return false;
      for (let i = this.fx.n(dt * 40); i > 0; i--) this.mote('spark', randDir().multiplyScalar(r).add(pos), randDir().multiplyScalar(7), main, 0.05, 0.3, 3, 0.02, 2);
    });
    return { pos, stop: () => { if (!on) return; on = false; if (h.alive) h.stop(0.1); } };
  }
  /** Fly a visual along a curved path. */
  fly(vis: { pos: Vec3; stop(): void }, to: () => Vec3, dur: number, bend: Vec3, end: (p: Vec3) => void) {
    const from = vis.pos.clone();
    this.run((_, t) => {
      const u = Math.min(1, t / dur), e = u * u * (1.6 - 0.6 * u);
      vis.pos.lerpVectors(from, to(), e).addScaledVector(bend, Math.sin(u * Math.PI));
      if (u >= 1) { vis.stop(); end(vis.pos.clone()); return false; }
    });
  }
  /** Two-tone blast mixing both elements. */
  boom(p: Vec3, r: number) {
    const g = this.k.floor(p.x, p.z, p.y + 1), c = up(p, r * 0.25);
    explosion(this.fx, p, r, this.pal, g);
    this.warp(c, r * 2.2, 1, 0.9);
    this.fx.burst(c, { kind: 'streak', count: 16 + r * 2, color: this.pal.deep, speed: [r * 2, r * 5], life: [0.3, 0.7], size: 0.06 + r * 0.006, intensity: 3, drag: 2.5, up: 0.4 });
    this.fx.burst(c, { kind: 'ember', count: 20 + r * 3, color: this.pal.deep, speed: [3, r * 2], life: [1.5, 3.5], size: 0.1, intensity: 3, gravity: 1.5, spread: r * 0.5, up: 0.5 });
    this.k.ctx.destruction.debris(p, 'concrete', Math.min(60, 10 + r * 3), 10 + r);
  }
  /** Small cheap pop for repeated hits. */
  pop(p: Vec3, r: number, c1: Col = this.pal.main, c2: Col = this.pal.deep) {
    const fx = this.fx;
    fx.flash(p, c1, r * 1.1, 0.18, 2.2);
    fx.burst(p, { kind: 'fire', count: 6, color: c2, speed: [r, r * 3], life: [0.25, 0.5], size: r * 0.35, size1: 1.6, intensity: 2, drag: 3 });
    fx.sparks(p, c1, 16, 10 + r * 2);
    fx.smokePuff(p, r * 0.6, 3, this.pal.smoke, 1.6, 0.4);
    this.warp(p, r * 2, 0.4, 0.4);
    if (this.k.cd('popLight', 0.15)) fx.light(p, c1, 1.6, r * 6 + 8, 0.3);
  }
  /** Vertical discharge column. */
  lance(top: Vec3, g: Vec3, r: number, life: number, c1: Col = this.pal.deep, c2: Col = this.pal.hot) {
    this.fx.beam(top, g, r * 0.35, { color: c2, color2: 0xffffff, life, power: 2.6 });
    this.fx.beam(top, g, r, { color: c1, color2: c2, life, power: 1.6 });
    this.fx.bolt(top, g, { color: this.pal.main, width: r * 0.5, life, jag: 0.06, branches: 3 });
  }
  /** Cluster of fused-glass fulgurite. Returns the tip of the tallest. */
  spires(g: Vec3, h: number, life: number, lean: Vec3, glass: Col) {
    const hs: Handle[] = [];
    const main = V(lean.x * 0.3, 1, lean.z * 0.3).normalize();
    hs.push(this.own(this.fx.crystal(g, h * 0.36, h, { color: this.pal.main, color2: glass, life, tilt: main, power: 0.35 })));
    const n = h > 6 ? 2 : 0;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + rnd(0, 1), s = h * rnd(0.35, 0.65);
      hs.push(this.own(this.fx.crystal(around(g, a, h * 0.15), s * 0.4, s, { color: i % 2 ? this.pal.deep : this.pal.main, color2: glass, life, tilt: V(Math.cos(a) * 0.7 + lean.x * 0.3, 1, Math.sin(a) * 0.7 + lean.z * 0.3), power: 0.3 })));
    }
    if (h > 6 || Math.random() < 0.4) this.fx.dust(g, h * 0.5, h > 6 ? 8 : 3, 0x857868, 0.4);
    this.fx.rubble(g, 6, 9, 0.22);
    return { g, h, tip: g.clone().addScaledVector(main, h * 0.85), stop: () => hs.forEach((x) => x.alive && x.stop(0.05)) };
  }
  shatter(g: Vec3, h: number) {
    const p = up(g, h * 0.4), fx = this.fx;
    this.pop(p, h * 0.6);
    fx.burst(p, { kind: 'spark', count: 30, color: this.pal.hot, speed: [6, 18], life: [0.5, 1.1], size: 0.07, intensity: 3.5, gravity: 18 });
    fx.rubble(p, 14, 13, 0.2, g.y);
    fx.dust(g, h, 8, 0x857868);
    this.k.ctx.destruction.debris(p, 'glass', 14, 12);
  }
  /** Dark singularity wrapped in a churning accretion flow of dust and sparks. */
  well(c: Vec3, g: Vec3, r: number, R: number, size: () => number) {
    const fx = this.fx, pal = this.pal;
    const sc = (m: number) => (h: Handle) => { h.pos.copy(c); h.obj.scale.setScalar(Math.max(0.01, r * m * size())); };
    this.own(fx.shell('dark', c, r, { color: pal.main, color2: pal.deep, life: Infinity, power: 1, disp: 0.06, update: sc(1), spin: 2 }));
    this.own(fx.decal('vortex', g, R, { color: pal.deep, color2: pal.main, life: Infinity, power: 0.35, dark: 0.9, fadeIn: 0.5 }));
    this.inflow(c, R * 0.7, pal.main, this.k.L(60, 140));
    this.emit(this.k.L(60, 120), () => {
      const a = rnd(0, TAU), d = r * rnd(1.3, 3.4) * size(), sp = r * 9;
      const p = around(c, a, d, rnd(-0.15, 0.15) * r), v = V(-Math.sin(a) * sp - Math.cos(a) * 2, 0, Math.cos(a) * sp - Math.sin(a) * 2);
      if (Math.random() < 0.5) this.mote('streak', p, v, Math.random() < 0.5 ? pal.main : pal.deep, 0.06, 0.25, 2.5, 0.02);
      else this.fx.emit({ kind: 'smoke', p, v: v.multiplyScalar(0.6), color: col(pal.smoke), glow: col(pal.deep).clone().multiplyScalar(0.7), size: r * 0.6, size1: r, life: 0.6, intensity: 1, alpha: 0.5 });
    });
    this.emit(3, () => this.warp(c, r * 3.5 * size(), 0.5, 0.7));
  }
  /** Molten geyser. */
  geyser(g: Vec3, h: number, c1: Col, c2: Col) {
    const fx = this.fx;
    fx.pillar(g, h * 0.12, h, { color: c1, color2: this.pal.hot, life: 1, power: 1.8 });
    fx.burst(up(g, 0.5), { kind: 'fire', count: 22, color: c1, dir: V(0, 1, 0), cone: 0.25, speed: [h * 0.8, h * 1.8], life: [0.5, 1], size: [0.8, 1.6], size1: 2, intensity: 2.2, drag: 1.5 });
    fx.burst(up(g, 0.5), { kind: 'spark', count: 36, color: c2, dir: V(0, 1, 0), cone: 0.5, speed: [10, 24], life: [0.8, 1.5], size: 0.08, intensity: 4, gravity: 20, drag: 0.5 });
    fx.decal('scorch', g, 3.5, { color: c1, life: 6, power: 2 });
    fx.smokePuff(up(g, h * 0.6), 2.5, 6, this.pal.smoke, 3);
    fx.rubble(g, 8, 14, 0.28);
    this.warp(up(g, 2), 6, 0.5, 0.6);
  }
}
