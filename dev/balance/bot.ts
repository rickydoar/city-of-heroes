// A reasonably human player: reacts after a short delay, dodges some telegraphed attacks,
// aims with a little error, uses cooldowns when they are up and otherwise mashes the basic attack.
import * as THREE from 'three';
import type { AbilityDef, Action, Entity, GameContext, PowerId, SlotState } from '@/contracts';
import { makeRng, wrapAngle, yawOf } from '@/core/util';
import { isBasic } from './builds';

export interface Skill { react: number; dodge: number; aimErr: number; mash: number; weak: number }
export const SKILL: Skill = { react: 0.3, dodge: 0.5, aimErr: 0.025, mash: 0.16, weak: 0.35 };

/** Effective range for abilities whose declared range misleads, and special handling. */
const RANGE: Record<string, number> = {
  'strength.slam': 6, 'strength.clap': 18, 'strength.rampage': 12, 'speed.barrage': 4, 'speed.overclock': 25,
  'telekinesis.storm': 20, 'gravity.inversion': 12, 'energy.nova': 18, 'syn.magmaFists': 20, 'syn.titanForm': 20,
  'syn.gammaColossus': 25, 'syn.faultRunner': 25, 'syn.orbitBreaker': 14, 'syn.cinderShroud': 9, 'syn.falloutShroud': 10, 'fire.jet': 14, 'ice.gale': 16,
};
const HOLD: Record<string, number> = { 'fire.jet': 2.5, 'ice.gale': 2.2, 'energy.torrent': 2.5, 'radiation.gammaBeam': 2.5, 'syn.faultRunner': 1.2 };
const rangeOf = (a: AbilityDef) => RANGE[a.id] ?? Math.min(a.range ?? 35, 60) * 0.85;

interface Tele { shape: string; c: THREE.Vector3; r: number; yaw: number; width: number; arc: number; k: number; born: number; safe: boolean; heed: boolean }
interface Threat { at: number; side: number; back: boolean }

const flatD = (a: THREE.Vector3, b: THREE.Vector3) => Math.hypot(a.x - b.x, a.z - b.z);

export class Bot {
  rng: () => number;
  t = 0;
  target: Entity | null = null;
  private held = new Set<Action>();
  private taps = new Set<Action>();
  private nextMash = 0; private nextThink = 0; private nextRetarget = 0;
  private holding: { slot: Action; until: number } | null = null;
  private threats: Threat[] = [];
  private teles = new Set<Tele>();
  private waves: { c: THREE.Vector3; r0: number; r1: number; dur: number; t0: number; heed: boolean }[] = [];
  private strafe = 1; private strafeT = 0; private kiteT = 0; private kiteCd = 0;
  private dodgeUntil = 0; private dodgeSide = 1; private dodgeBack = false; private dodgeCd = 0;
  private throwT = 2; private carryT = 0; private pendingThrow = 0;
  private aimOff = new THREE.Vector3(); private aimT = 0; private aimWeak = false;
  private backoff = new Map<string, number>();
  private flyT = 0; private flyTap = 0;
  private off: (() => void)[] = [];
  private style: 'melee' | 'ranged' | 'throw' | 'fly' | 'speed';
  private keep: number;
  casts: Record<string, number> = {};
  /** Where to walk when no enemy is around. */
  goal: THREE.Vector3 | null = null;
  /** When set, only enemies within this distance distract the bot from its goal. */
  engage = 400;
  use = false;
  allOut = false;

  constructor(private g: any, seed: number, public skill: Skill = SKILL) {
    this.rng = makeRng(seed * 7919 + 13);
    const ctx: GameContext = g.ctx;
    const owned = ctx.powers.owned();
    const main: PowerId = owned[0];
    const basic = ctx.powers.slots().find((s) => s.ability && isBasic(s.ability) && s.ability.powerId === main)?.ability;
    this.style = main === 'flight' ? 'fly' : main === 'speed' ? 'speed' : main === 'telekinesis' ? 'throw' : basic ? 'ranged' : 'melee';
    this.keep = basic ? Math.min(16, (basic.range ?? 40) * 0.5) : this.style === 'throw' ? Math.max(4, ctx.kit.stats.meleeRange * 0.7) : 0;

    this.off.push(ctx.events.onAny('monster:attack', (e) => {
      if (e.target !== ctx.player || e.kind === 'roar' || e.kind === 'summon') return;
      const big = ['slam', 'nova', 'charge', 'leap', 'lob', 'breath', 'dive', 'grapple'].includes(e.kind);
      if (this.rng() > this.skill.dodge * (big ? 1.2 : 0.6)) return;
      const lead = e.kind === 'leap' ? e.windup + 0.25 : e.kind === 'spit' || e.kind === 'volley' || e.kind === 'grapple' ? e.windup + 0.15 : e.windup - 0.15;
      this.threats.push({ at: this.t + Math.max(this.skill.react, lead), side: this.rng() < 0.5 ? -1 : 1, back: e.kind === 'nova' || e.kind === 'slam' });
    }));
    const fx = (ctx.bosses as any)?.fx;
    if (fx?.telegraph) {
      const tele = fx.telegraph, wave = fx.ringWave;
      fx.telegraph = (shape: string, c: THREE.Vector3, r: number, o: any = {}) => {
        const h = tele.call(fx, shape, c, r, o);
        const rec: Tele = { shape, c: c.clone(), r, yaw: o.yaw ?? 0, width: o.width ?? r * 0.2, arc: o.arc ?? 0.6, k: 0, born: this.t, safe: o.color === 0x40c0ff, heed: this.heedNow() };
        this.teles.add(rec);
        const { set, move, end } = h;
        h.set = (k: number) => { rec.k = k; return set(k); };
        h.move = (p: THREE.Vector3, y?: number) => { rec.c.copy(p); if (y !== undefined) rec.yaw = y; return move(p, y); };
        h.end = () => { this.teles.delete(rec); return end(); };
        return h;
      };
      fx.ringWave = (c: THREE.Vector3, r0: number, r1: number, dur: number, ...rest: any[]) => {
        this.waves.push({ c: c.clone(), r0, r1, dur, t0: this.t, heed: this.heedNow() });
        return wave.call(fx, c, r0, r1, dur, ...rest);
      };
      this.off.push(() => { fx.telegraph = tele; fx.ringWave = wave; });
    }
  }

  dispose() { this.releaseAll(); this.off.forEach((f) => f()); }
  private get ctx(): GameContext { return this.g.ctx; }
  private set(a: Action, on: boolean) {
    if (on && !this.held.has(a)) { this.held.add(a); this.g.input.press(a, 'bot'); }
    else if (!on && this.held.has(a)) { this.held.delete(a); this.g.input.release(a, 'bot'); }
  }
  private tap(a: Action) { if (this.held.has(a)) return; this.set(a, true); this.taps.add(a); }
  releaseAll() { for (const a of [...this.held]) this.set(a, false); this.taps.clear(); this.holding = null; }

  private move(fwd: number, right: number, sprint = false) {
    this.set('forward', fwd > 0.3); this.set('back', fwd < -0.3); this.set('right', right > 0.3); this.set('left', right < -0.3);
    this.set('sprint', sprint);
  }
  /** Move along a world direction. */
  private moveWorld(x: number, z: number, sprint = false) {
    const l = Math.hypot(x, z) || 1; x /= l; z /= l;
    const s = Math.sin(this.ctx.cam.yaw), c = Math.cos(this.ctx.cam.yaw);
    this.move(-s * x - c * z, c * x - s * z, sprint);
  }

  private look(p: THREE.Vector3, dt: number, rate = 9) {
    const rig = this.g.rig, cam = this.ctx.camera.position;
    const dx = p.x - cam.x, dy = p.y - cam.y, dz = p.z - cam.z;
    const k = 1 - Math.exp(-rate * dt);
    rig.yaw = wrapAngle(rig.yaw + wrapAngle(yawOf(dx, dz) - rig.yaw) * k);
    rig.pitch += (Math.max(-1.3, Math.min(1.2, Math.atan2(dy, Math.hypot(dx, dz)))) - rig.pitch) * k;
    rig.idleLook = 0;
  }

  private pick(foes: Entity[]) {
    const p = this.ctx.player.position;
    const boss = foes.find((e) => (e as any).isBoss) as any;
    let best: Entity | null = null, bs = Infinity;
    for (const e of foes) {
      const d = flatD(e.position, p) - e.radius;
      let s = d + (e.health / e.maxHealth) * 6;
      if (e === this.target) s -= 6;
      if (e.statuses.has('held')) s += 15;
      if (e.statuses.has('freeze') && foes.length > 1) s += 4;
      if (boss) s += e === boss ? (boss.shielded ? 200 : -25) : d < 5 ? -30 : 0;
      if (s < bs) { bs = s; best = e; }
    }
    return best;
  }

  update(dt: number) {
    const ctx = this.ctx, p: any = ctx.player;
    this.t += dt;
    for (const a of this.taps) this.set(a, false);
    this.taps.clear();
    if (!p.alive || ctx.game.state.phase !== 'playing') { this.releaseAll(); return; }

    const carried = ctx.kit.held();
    if (carried || this.t < this.pendingThrow) {
      this.carryT += dt;
      const other = ctx.entities.all().find((e) => e.alive && e.team === 'monster' && e !== carried && !e.statuses.has('held'));
      if (other) this.look(other.position.clone().setY(other.position.y + other.height * 0.5), dt);
      else { this.g.rig.pitch += (-0.25 - this.g.rig.pitch) * 0.2; }
      this.move(0, 0);
      if (this.carryT > 0.45) { this.grab(ctx.powers.slots()); this.carryT = 0; this.pendingThrow = 0; }
      return;
    }
    this.carryT = 0;
    const foes = ctx.entities.all().filter((e) => e.alive && e.team === 'monster' && flatD(e.position, p.position) - e.radius < this.engage);
    if (!this.target?.alive || this.target.team !== 'monster' || this.t > this.nextRetarget) {
      this.target = this.pick(foes); this.nextRetarget = this.t + 0.8;
    }
    const tgt: any = this.target;
    if (!tgt) {
      if (this.holding) { this.set(this.holding.slot, false); this.holding = null; }
      this.set('jump', false); this.set('descend', false);
      const near = !!this.goal && flatD(this.goal, p.position) < 3.5;
      this.set('interact', near && this.use);
      if (this.goal && !near) { this.look(this.goal.clone().setY(this.goal.y + 1.5), dt); this.moveWorld(this.goal.x - p.position.x, this.goal.z - p.position.z, flatD(this.goal, p.position) > 15); }
      else this.move(0, 0);
      return;
    }

    this.set('interact', false);
    const gap = Math.max(0, flatD(tgt.position, p.position) - tgt.radius - p.radius);
    const dy = tgt.position.y - p.position.y;
    const hp = p.health / p.maxHealth;
    const tough = this.allOut || tgt.isBoss || tgt.tags.has('elite') || foes.length >= 6;

    // ---- aim
    if (this.t > this.aimT) {
      this.aimT = this.t + 0.6;
      const e = this.skill.aimErr * Math.max(4, gap);
      this.aimOff.set((this.rng() - 0.5) * 2 * e, (this.rng() - 0.5) * e, (this.rng() - 0.5) * 2 * e);
      this.aimWeak = this.rng() < this.skill.weak;
    }
    const aim = tgt.position.clone();
    aim.y += tgt.isBoss ? Math.min(tgt.height * 0.45, Math.max(2, tgt.height * 0.3)) : tgt.height * 0.55;
    if (tgt.isBoss && this.aimWeak && this.style === 'ranged') {
      const w = tgt.weakPoints.filter((w: any) => !w.broken && w.phase <= tgt.phase).sort((a: any, b: any) => a.pos.distanceTo(p.position) - b.pos.distanceTo(p.position))[0];
      if (w) aim.copy(w.pos);
    }
    aim.add(this.aimOff);
    this.look(aim, dt, tgt.isBoss ? 9 : 14);

    // ---- movement
    if (this.t > this.strafeT) { this.strafeT = this.t + 1.2 + this.rng() * 2; this.strafe = this.rng() < 0.5 ? -1 : 1; }
    this.threats = this.threats.filter((th) => {
      if (th.at > this.t) return true;
      if (this.t > this.dodgeCd) this.dodge(th.side, th.back);
      return false;
    });
    const meleeReach = ctx.kit.stats.meleeRange * p.scale;
    const slots = ctx.powers.slots();
    const basic = slots.find((s) => s.ability && isBasic(s.ability));
    const melee = slots.find((s) => s.ability?.id === 'base.melee');
    const alt = p.position.y - p.floorAt(p.position.x, p.position.z, p.position.y + 0.5);

    let evading = false;
    const safe = [...this.teles].filter((t) => t.safe).sort((a, b) => flatD(a.c, p.position) - flatD(b.c, p.position))[0];
    if (safe) {
      evading = true;
      if (flatD(safe.c, p.position) > 3) this.moveWorld(safe.c.x - p.position.x, safe.c.z - p.position.z, true); else this.move(0, 0);
    } else {
      for (const t of this.teles) {
        if (!t.heed || this.t - t.born < this.skill.react) continue;
        const out = this.escape(t, p.position);
        if (!out) continue;
        evading = true;
        this.moveWorld(out.x, out.z, true);
        if (t.k > 0.8 && this.t > this.dodgeCd) this.dodge(this.strafe, false, true);
        break;
      }
    }
    this.waves = this.waves.filter((w) => this.t - w.t0 < w.dur);
    for (const w of this.waves) {
      if (!w.heed) continue;
      const sp = (w.r1 - w.r0) / w.dur, r = w.r0 + sp * (this.t - w.t0), d = flatD(w.c, p.position);
      if (d > r && (d - r) / sp < 0.15 && this.t > this.dodgeCd) { w.heed = false; this.dodge(this.strafe, false, true); }
    }

    if (this.style === 'fly') this.fly(tgt, gap, alt, evading);
    else if (evading) { /* keep escaping */ }
    else if (this.t < this.dodgeUntil) this.move(this.dodgeBack ? -1 : 0, this.dodgeBack ? 0 : this.dodgeSide);
    else if (this.style === 'ranged' || this.style === 'throw') {
      // Step in close when a self-centered synergy is ready.
      const dive = slots.some((s) => s.ability && s.usable && s.slot.startsWith('synergy') && rangeOf(s.ability) < this.keep * 1.5 && (this.backoff.get(s.ability.id) ?? 0) < this.t);
      const keep = dive ? 4 : this.keep + (tgt.isBoss ? Math.min(tgt.height * 0.3, this.keep * 0.3) : 0);
      if (gap < keep * 0.5 && this.t > this.kiteCd) { this.kiteT = this.t + 1.1; this.kiteCd = this.t + 3.5; }
      if (gap > keep * 1.5) this.move(1, 0, gap > 30);
      else if (this.t < this.kiteT) this.move(-1, this.strafe);
      else this.move(0, this.strafe);
    } else {
      const reach = Math.max(1.2, meleeReach * 0.8);
      if (gap > reach) this.move(1, 0, gap > (this.style === 'speed' ? 5 : 10));
      else this.move(0, 0);
      // Swat at fliers hovering overhead.
      if (dy > 3.5 && gap < 8 && p.onGround && this.rng() < dt * 1.5) this.tap('jump');
    }

    // ---- actions
    if (this.holding) {
      if (this.t >= this.holding.until || !slots.find((s) => s.slot === this.holding!.slot)?.active && this.t > this.holdStart + 0.15) { this.set(this.holding.slot, false); this.holding = null; }
      else return;
    }
    if (this.t < this.dodgeUntil - 0.15) return;

    if (this.t >= this.nextThink) {
      this.nextThink = this.t + this.skill.react * (1 + this.rng() * 1.5);
      const opts = slots.filter((s) => s.ability && s.usable && !s.active && s.ability.powerId !== 'base' && !isBasic(s.ability) && (this.backoff.get(s.ability.id) ?? 0) < this.t);
      const prio = (s: SlotState) => s.ability!.cooldown + (s.slot.startsWith('synergy') ? 100 : 0);
      opts.sort((a, b) => prio(b) - prio(a));
      // Save up for a ready synergy or ultimate.
      const saving = slots.some((s) => s.ability && s.cooldown <= 0 && !s.active && s.ability.energy > p.energy && (s.slot.startsWith('synergy') || (s.ability.cooldown >= 40 && tough)) && gap <= rangeOf(s.ability) && (this.backoff.get(s.ability.id) ?? 0) < this.t);
      for (const s of opts) {
        const a = s.ability!;
        if (saving && a.cooldown < 20 && a.id !== 'radiation.metabolism') continue;
        if (a.id === 'radiation.metabolism') { if (hp > 0.65 && p.energy > 30) continue; }
        else if (gap > rangeOf(a)) continue;
        if (a.cooldown >= 40 && !tough) continue;
        if (a.id === 'syn.faultRunner') this.move(1, 0, true);
        this.cast(s);
        return;
      }
      // Throws: the core loop for telekinesis, an opener for earth and heavy lifters.
      const st = ctx.kit.stats;
      const owned = ctx.powers.owned();
      const thrower = this.style === 'throw' ? 1.3 : owned.includes('earth') && gap > 6 ? 3 : st.maxLiftMass > 1000 && gap > 5 ? 7 : 0;
      if (thrower && this.t > this.throwT && gap < 40) {
        this.throwT = this.t + thrower;
        this.grab(slots);
        if (ctx.powers.rank('telekinesis.quarry')) this.pendingThrow = this.t + 0.7;
        return;
      }
    }

    if (this.t >= this.nextMash) {
      this.nextMash = this.t + this.skill.mash * (0.7 + this.rng() * 0.6);
      const close = gap <= meleeReach + 2.5 && Math.abs(dy) < Math.max(4, tgt.height);
      const far = (this.style === 'fly' && p.flying && gap < 16) || (this.style === 'speed' && gap < 18 && ctx.powers.rank('speed.gapClose') > 0);
      if (basic && (this.style === 'ranged' || !close || !melee)) { if (gap < (basic.ability!.range ?? 60) && basic.usable) this.tap(basic.slot); }
      else if (melee && (close || far)) this.tap(melee.slot);
    }
  }

  /** One decision covers a burst of related telegraphs. */
  private heedNow() {
    if (this.t > this.heedT) { this.heedT = this.t + 2.5; this.heeding = this.rng() < this.skill.dodge + 0.25; }
    return this.heeding;
  }
  private heedT = 0; private heeding = false;
  private holdStart = 0;
  private cast(s: SlotState) {
    const a = s.ability!;
    this.casts[a.id] = (this.casts[a.id] ?? 0) + 1;
    this.backoff.set(a.id, this.t + 1.5);
    if (a.kind === 'hold' || a.kind === 'charge') {
      const dur = a.kind === 'charge' ? (a.maxCharge ?? 1.2) + 0.05 : Math.min(HOLD[a.id] ?? 2, a.maxDuration ?? 3);
      this.set(s.slot, true); this.holding = { slot: s.slot, until: this.t + dur }; this.holdStart = this.t;
    } else this.tap(s.slot);
  }
  private grab(slots: SlotState[]) {
    const s = slots.find((s) => s.ability?.id === 'base.throw');
    this.tap(s ? s.slot : 'interact');
  }
  private dodge(side: number, back: boolean, keepDir = false) {
    this.dodgeCd = this.t + 0.9; this.dodgeUntil = this.t + 0.35; this.dodgeSide = side; this.dodgeBack = back;
    if (this.holding) { this.set(this.holding.slot, false); this.holding = null; }
    if (!keepDir) this.move(back ? -1 : 0, back ? 0 : side);
    this.tap('dodge');
  }
  private escape(t: Tele, p: THREE.Vector3): { x: number; z: number } | null {
    const dx = p.x - t.c.x, dz = p.z - t.c.z, d = Math.hypot(dx, dz) || 0.01;
    const fx = -Math.sin(t.yaw), fz = -Math.cos(t.yaw);
    if (t.shape === 'circle') {
      if (d > t.r + 1.5) return null;
      if (t.r - d > 12) return { x: -dz * this.strafe, z: dx * this.strafe };
      return { x: dx / d - (dz / d) * 0.6 * this.strafe, z: dz / d + (dx / d) * 0.6 * this.strafe };
    }
    const along = dx * fx + dz * fz, side = dx * -fz + dz * fx;
    const sg = side >= 0 ? 1 : -1;
    if (t.shape === 'line') {
      if (along < 0 || along > t.r || Math.abs(side) > t.width / 2 + 1) return null;
      return { x: -fz * sg, z: fx * sg };
    }
    if (d > t.r + 0.5 || Math.acos(Math.max(-1, Math.min(1, along / d))) > t.arc + 0.1) return null;
    return t.r - d < 6 ? { x: dx, z: dz } : { x: -fz * sg, z: fx * sg };
  }

  private fly(tgt: any, gap: number, alt: number, evading: boolean) {
    const p: any = this.ctx.player;
    if (!p.flying) {
      this.set('descend', false);
      if (!evading) this.move(gap > 6 ? 1 : 0, 0);
      if (this.t > this.flyT) {
        this.tap('jump');
        if (this.flyTap) { this.flyTap = 0; this.flyT = this.t + 2.5; } else { this.flyTap = 1; this.flyT = this.t + 0.15; }
      }
      return;
    }
    const want = tgt.position.y + Math.min(tgt.height * 0.4, 8) + 1.5;
    const err = want - p.position.y;
    this.set('jump', err > 2 && this.t > this.flyT - 1.5);
    this.set('descend', err < -3 && alt > 3);
    if (evading || this.t < this.dodgeUntil) return;
    // Flight is fast, so pulse the stick to hover near the target.
    const pulse = (this.t % 0.5) < 0.2;
    if (gap > 12) this.move(1, 0, gap > 45);
    else if (gap > 5) this.move(pulse ? 1 : 0, 0);
    else this.move(0, pulse ? this.strafe : 0);
  }
}
