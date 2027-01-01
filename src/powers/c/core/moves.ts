import type { BaseMoveEvent, Entity, Prop, Vec3 } from '@/contracts';
import { P, R, V, WHITE, rnd } from '../fx/fx';
import { PAL, VAPOR, flash, hitFx, motes, slash, trailFx, type El } from '../fx/recipes';
import { K, center, flat } from './kit';

/** Slash arc in front of the player for a melee move. */
export function arc(k: K, e: BaseMoveEvent, el: El = k.el, r = 1.8) {
  const heavy = e.move !== 'punch';
  const roll = e.move === 'kick' ? 0.1 : e.move === 'finisher' ? 1.3 : e.move === 'airAttack' ? 1.57 : (e.step % 2 ? 0.6 : 2.5);
  const p = k.chest.addScaledVector(e.dir, 0.2); if (e.move === 'kick') p.y -= 0.4;
  slash(k.fx, p, e.dir, el, r * (heavy ? 1.35 : 1) * (0.8 + k.m * 0.7), roll);
  for (const t of e.targets) hitFx(k.fx, center(t), el, (heavy ? 1.3 : 0.8) * k.s, e.dir);
}
/** Flying crescent projectile. */
export function crescent(k: K, dir: Vec3, o: { el?: El; r?: number; speed?: number; range?: number; dmg: number; each?: (e: Entity) => void; roll?: number; from?: Vec3 }) {
  const el = o.el ?? k.el, r = o.r ?? 2.5, from = o.from ?? k.chest, d = dir.clone().normalize();
  const life = (o.range ?? 30) / (o.speed ?? 40);
  const s = slash(k.fx, from, d, el, r, o.roll ?? 0, life); k.keep(s);
  s.tick = (sh, t) => { sh.u.uT.value = 0.5; sh.u.uA.value = Math.min(1, (1 - t) * 4); sh.mesh.scale.setScalar(r * (0.7 + t * 0.6)); };
  k.proj({ from, dir: d, speed: o.speed ?? 40, life, el, size: r * 0.5, radius: r * 0.6, pierce: 99, noShape: true, trail: false,
    onTick: (pr, dt) => { s.mesh.position.copy(pr.p).addScaledVector(d, -r * 0.7); for (let i = k.fx.n(60 * dt); i > 0; i--) { const a = rnd(-1.2, 1.2); const q = V(Math.sin(a) * r, 0, -Math.cos(a) * r).applyQuaternion(s.mesh.quaternion).add(s.mesh.position); trailFx(k.fx, q, el, 0.7, 0.025, pr.v); } },
    onHit: (p, e) => { if (e) { k.dmg(e, o.dmg, { type: PAL[el].type, kb: 5, dir: d }); hitFx(k.fx, p, el, 1.2); o.each?.(e); } else { hitFx(k.fx, p, el, 2); k.impact(p, r, 8, PAL[el].type); } } });
  k.after(life, () => s.kill());
}
/** Imbue thrown objects. */
export function imbueThrow(k: K, el: El, end: (p: Vec3, o: Prop | Entity) => void, frame?: (p: Vec3, dt: number) => void) {
  k.on('grab', (e) => { k.st.held = e.prop ?? e.targets[0] ?? k.ctx.kit.held(); });
  k.on('throw', (e) => {
    const o = k.thrown(e); k.st.held = null; if (!o) return;
    const s = Math.min(3, 0.8 + o.radius);
    const tr = k.fx.trail(el === 'fire' ? WHITE : PAL[el].b, 0.5 * s, 0.35, el === 'fire' ? R.fire : R.soft, 1);
    k.follow(o, (p, dt) => { tr.push(p); trailFx(k.fx, p, el, s * 1.3, dt); frame?.(p, dt); }, (p) => { tr.end(); end(p, o); });
  });
}
/** While holding something, run fn 4x/s. */
export function whileHeld(k: K, fn: (o: Prop | Entity) => void) { k.on('tick', () => { const h = k.ctx.kit?.held(); if (h) { k.proc(); fn(h); } }); }

/** Body sheath of flame or frost vapour while fn() is true. */
export function sheath(k: K, el: El, on: () => boolean) {
  k.on('frame', ({ dt }) => {
    if (!on()) return;
    for (let i = k.fx.n(30 * dt); i > 0; i--) {
      const a = rnd(0, 6.283), x = k.pos.x + Math.cos(a) * 0.6, y = k.pos.y + rnd(0, 1.8), z = k.pos.z + Math.sin(a) * 0.6;
      if (el === 'fire') k.fx.emit(P.flame, x, y, z, { vx: -Math.sin(a) * 3 + k.pl.velocity.x, vy: 1.5, vz: Math.cos(a) * 3 + k.pl.velocity.z, s0: 0.4, s1: 0.3, life: 0.4 });
      else k.fx.emit(P.smoke, x, y, z, { vx: -Math.sin(a) * 2, vy: -0.5, vz: Math.cos(a) * 2, s0: 0.3, s1: 0.7, life: 0.8, col: VAPOR, a: 0.3 });
    }
  });
}
/** Absorb shield worth `frac` of max health. */
export function shield(k: K, frac: number, dur: number) { k.pl.addStatus({ id: 'shield', duration: dur, magnitude: k.pl.maxHealth * frac, source: k.pl, powerId: k.pid }); }

/** Cheat death once per cooldown. */
export function cheatDeath(k: K, cd: number, fn: () => void) {
  // Kept on the hub: learning a talent reinstalls runtimes and must not refresh this.
  const key = k.cur || k.prefix, mem = k.hub.memo, clock = () => k.ctx.time ?? k.fx.time;
  k.guardIn((info) => {
    const now = clock(), m = (mem[key] ??= { inv: -1, next: -1 });
    if (now < m.inv) return null;
    if (info.amount >= k.pl.health && now >= m.next) { m.next = now + cd; m.inv = now + 2; k.proc(); k.after(0, fn); return null; }
  });
}
/** Sustained thrust while holding jump in the air. */
export function glide(k: K, id: string, fall: number, speed: number, fx: (dt: number) => void, lift?: () => number) {
  k.override(id, 5, (dt, pl) => {
    if (pl.onGround || pl.flying || !k.ctx.input.down('jump') || k.air < 2.5 || (pl as { drive?: unknown }).drive) return false;
    const up = lift?.() ?? 0;
    if (pl.velocity.y > 0 && up <= 0) return false;
    k.proc();
    const w = pl.wishDir(V());
    const tv = up > 0 ? up : -fall;
    pl.velocity.y += (tv - pl.velocity.y) * Math.min(1, dt * 5);
    pl.velocity.x += (w.x * speed - pl.velocity.x) * Math.min(1, dt * 2.5);
    pl.velocity.z += (w.z * speed - pl.velocity.z) * Math.min(1, dt * 2.5);
    if (w.lengthSq() > 0.01) pl.yaw = Math.atan2(-w.x, -w.z);
    pl.moveAndCollide(dt); pl.avatar?.setLocomotion('hover', 0); fx(dt); k.st.glideT = k.now;
    if (k.ctx.input.pressed('dodge')) k.ctx.kit?.perform('dodge');
    return true;
  });
}

/** Air attack becomes a dive that detonates on landing. */
export function dive(k: K, el: El, land: (g: Vec3, h: number) => void) {
  k.on('airAttack', (e) => {
    // The engine's own ground slam (step 1) resolves on touchdown.
    if (e.step === 1 && k.air < 2) { k.proc(); land(k.ground(k.pos), Math.max(3, k.peak)); k.peak = 0; return; }
    const h = k.air; if (h < 2 || k.st.diving) return;
    k.st.diving = true; k.proc();
    const d = flat(k.aimDir()).multiplyScalar(12).setY(-45);
    let done = false;
    const fin = () => { if (done) return; done = true; k.st.diving = false; land(k.ground(k.pos), h); };
    k.dash(() => (k.pl.onGround || k.air < 0.3 ? (fin(), V()) : d), 1.2, { frame: () => trailFx(k.fx, k.chest, el, 2.5, 1 / 30), end: fin });
  });
}
/** Leave elemental ground behind while sprinting. */
export function sprintTrail(k: K, fn: (g: Vec3) => void, gap = 3) {
  let last = V(1e9, 0, 0);
  k.on('frame', () => {
    if (!k.pl.onGround || !k.sprinting) return;
    if (last.distanceTo(k.pos) < gap) return;
    last = k.pos.clone(); k.proc(); fn(k.ground(k.pos));
  });
}
/** Enemies touched while moving fast. */
export function trample(k: K, active: () => boolean, r: number, fn: (e: Entity) => void) {
  k.on('frame', () => {
    if (!active()) return;
    for (const e of k.foes(k.chest, r)) { const m = k.of(e); if ((m.tr ?? -9) > k.now) continue; m.tr = k.now + 1; k.proc(); fn(e); }
  });
}
export function healFx(k: K, el: El = k.el) { motes(k.fx, k.pos, PAL[el].b, 14, 0.8, 2.5, 1); flash(k.fx, k.chest, PAL[el].a, 1.5, 0.4, 1); }
export function handGlow(k: K, el: El) {
  k.on('cast', () => { k.st.castT = k.now; });
  k.on('frame', ({ dt }) => { if ((k.m < 0.15 && !k.inCombat) || k.now - (k.st.castT ?? -9) < 4) return; for (const left of [false, true]) if (Math.random() < dt * (10 + k.m * 14)) {
    const h = k.hand(left), s = 0.1 + k.m * 0.08;
    if (el === 'fire') k.fx.emit(P.flame, h.x, h.y + s * 0.6, h.z, { vx: k.pl.velocity.x * 0.8, vy: 0.8, vz: k.pl.velocity.z * 0.8, s0: s, s1: s * 0.8, life: 0.35 });
    else k.fx.emit(P.smoke, h.x, h.y, h.z, { vy: -0.7, s0: s, s1: s * 3, life: 0.9, col: VAPOR, a: 0.25 });
  } });
}
