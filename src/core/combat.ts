import * as THREE from 'three';
import { powerScale, type AreaDamage, type CombatSystem, type DamageInfo, type DamageType, type Entity, type GameContext, type StatusEffect, type Team, type Vec3 } from '@/contracts';
import { GuardBudget, outputScale } from './balance';
import { bodyDist, isHostile } from './entities';
import type { Bus } from './events';
import { clamp, reportError } from './util';

type Modifier = (target: Entity, info: DamageInfo) => DamageInfo | null;

const DOT: Record<string, DamageType> = { burn: 'fire', irradiated: 'radiation', shock: 'electric' };
const TICK = 0.5;

/** Read a fractional status magnitude, tolerating authors who pass percentages. */
export function frac(e: Entity | undefined, id: string) {
  const s = e?.statuses?.get(id);
  if (!s) return 0;
  const m = s.magnitude || 0;
  return m > 3 ? m / 100 : Math.max(0, m);
}

/** Movement multiplier implied by statuses. */
export function speedFactor(e: Entity) {
  if (e.statuses.size === 0) return 1;
  const slow = Math.max(frac(e, 'slow'), frac(e, 'chill'));
  return clamp(1 - Math.min(slow, 0.9), 0.1, 1) * (1 + Math.min(frac(e, 'haste'), 3));
}
export const isDisabled = (e: Entity) =>
  e.statuses.size > 0 && (e.statuses.has('stun') || e.statuses.has('freeze') || e.statuses.has('lift') || e.statuses.has('held'));

export class Combat implements CombatSystem {
  private mods: Modifier[] = [];
  private depth = 0;
  private tickAcc = 0;
  /** Set false if entities tick their own statuses. */
  manageStatuses = true;

  private guard = new GuardBudget();
  private dodgedAt = -9;
  private rescuedAt = -9;

  constructor(private ctx: GameContext) {}

  addModifier(fn: Modifier) {
    this.mods = [...this.mods, fn];
    return () => { this.mods = this.mods.filter((m) => m !== fn); };
  }

  damage(target: Entity, info: DamageInfo): number {
    if (!target || !target.alive || this.depth > 6) return 0;
    if (!Number.isFinite(info.amount)) return 0;
    this.depth++;
    try {
      return this.resolve(target, info);
    } finally {
      this.depth--;
    }
  }

  private resolve(target: Entity, input: DamageInfo): number {
    let info: DamageInfo = { ...input };
    const hero = this.ctx.player;
    if (target === hero) { const d = (this.ctx.game as { difficulty?: number } | undefined)?.difficulty; if (d && d !== 1) info.amount *= d; }
    const raw = info.amount;
    if (info.source && info.source === hero && target.team === 'monster') info.amount *= outputScale(this.ctx.powers, info, target.tags?.has('boss'), target.tags?.has('elite'));
    const hp = target.health;
    let negated = false;
    for (const m of this.mods) {
      try {
        const r = m(target, info);
        if (r === null) { negated = true; break; }
        if (r) info = r;
      } catch (err) {
        reportError('combat modifier', err);
      }
    }
    const kept = negated ? 0 : Math.max(0, info.amount);
    if (target === hero && kept < raw && input.source?.team === 'monster') {
      const now = this.ctx.time;
      // Talents that save the hero from a near-lethal blow keep their full effect, including the grace that follows.
      if (kept <= 0 && hp - raw < target.maxHealth * 0.3 && now - this.rescuedAt > 20) this.rescuedAt = now;
      const h = hero as Entity & { invulnerable?: boolean; iframes?: number };
      const exempt = (kept <= 0 && now - this.dodgedAt < 0.5) || now - this.rescuedAt < 2.6 || h.invulnerable || (h.iframes ?? 0) > 0 || target.statuses.has('invulnerable');
      if (!exempt) {
        info = { ...info, amount: this.guard.settle(raw, kept, target.maxHealth, now) };
        if (info.amount <= 0 && negated) return 0;
        negated = false;
      }
    }
    if (negated) return 0;
    const src = info.source;
    if (target.statuses?.has('invulnerable')) return 0;

    let amount = info.amount;
    if (src?.statuses?.size) amount *= (1 + frac(src, 'empower')) * (1 - Math.min(0.9, frac(src, 'weaken')));
    if (target.statuses?.size) amount *= 1 + frac(target, 'vulnerable');
    amount = Math.max(0, amount);

    const shield = target.statuses?.get('shield');
    if (shield && shield.magnitude > 0 && amount > 0) {
      const absorbed = Math.min(shield.magnitude, amount);
      shield.magnitude -= absorbed;
      amount -= absorbed;
      this.ctx.events.emitAny('shield:absorbed', { target, amount: absorbed, info });
      if (shield.magnitude <= 0) {
        target.removeStatus('shield');
        this.ctx.events.emitAny('shield:broken', { target, info });
      }
    }
    info.amount = amount;

    const effectiveness = target.resist?.[info.type] ?? 1;
    (this.ctx.events as Bus).revive?.(target);
    const dealt = target.takeDamage(info) || 0;
    if (info.knockback && !target.statuses?.has('held')) target.applyImpulse?.(info.knockback);

    this.ctx.events.emit('entity:damaged', { target, info, dealt, effectiveness });
    if (!target.alive || target.health <= 0) {
      if (target.alive) target.alive = false;
      this.ctx.events.emit('entity:killed', { target, info });
    }
    return dealt;
  }

  applyStatus(target: Entity, s: StatusEffect) {
    if (!target.alive) return;
    target.addStatus({ ...s });
    this.ctx.events.emit('status:applied', { target, status: target.statuses.get(s.id) ?? s });
  }

  private victims(src: Entity | undefined, p: Vec3, r: number, allies = false) {
    const team: Team = src?.team ?? 'player';
    return this.ctx.entities.query(p, r, (e) => e.alive && e !== src && (allies ? e.team !== 'civilian' || team === 'monster' : isHostile(team, e.team)));
  }

  damageArea(a: AreaDamage): Entity[] {
    const { center, radius, knockback = 0, lift = 0, falloff = 0, status, destruction, affectsAllies, ...base } = a;
    const hit = this.victims(a.source, center, radius, affectsAllies);
    for (const e of hit) {
      const f = 1 - clamp(falloff, 0, 1) * clamp(bodyDist(e, center) / Math.max(radius, 0.01), 0, 1);
      const point = e.position.clone();
      point.y += e.height * 0.5;
      const info: DamageInfo = { ...base, amount: a.amount * f, point, tags: base.tags ?? ['aoe'] };
      if (knockback || lift) {
        const k = new THREE.Vector3(e.position.x - center.x, 0, e.position.z - center.z);
        if (k.lengthSq() < 1e-4) k.set(Math.random() - 0.5, 0, Math.random() - 0.5);
        k.normalize().multiplyScalar(knockback * f);
        k.y = (lift || knockback * 0.25) * f;
        info.knockback = k;
      }
      this.damage(e, info);
      if (status && e.alive) this.applyStatus(e, { source: a.source, powerId: a.powerId, ...status });
    }
    const power = destruction ?? clamp((a.amount / powerScale(a.source?.level ?? 1)) * 0.4, 0, 100);
    if (power > 0) {
      this.ctx.destruction.impact({ point: center.clone(), radius, power, type: a.type, byPlayer: !a.source || a.source.team === 'player' });
    }
    return hit;
  }

  cone(origin: Vec3, dir: Vec3, range: number, halfAngle: number, info: DamageInfo): Entity[] {
    const half = halfAngle > Math.PI * 1.01 ? THREE.MathUtils.degToRad(halfAngle) : halfAngle;
    const d = dir.clone().normalize();
    const to = new THREE.Vector3();
    const hit = this.victims(info.source, origin, range).filter((e) => {
      to.set(e.position.x - origin.x, clamp(origin.y, e.position.y, e.position.y + e.height) - origin.y, e.position.z - origin.z);
      const dist = to.length();
      if (dist <= e.radius + 0.3) return true;
      const slack = Math.asin(clamp(e.radius / dist, 0, 1));
      return Math.acos(clamp(to.dot(d) / dist, -1, 1)) <= half + slack;
    });
    for (const e of hit) {
      const point = info.point ?? e.position.clone().setY(e.position.y + e.height * 0.55);
      this.damage(e, { ...info, point });
    }
    return hit;
  }

  update(dt: number) {
    if (this.ctx.input?.pressed?.('dodge')) this.dodgedAt = this.ctx.time;
    if (!this.manageStatuses || dt <= 0) return;
    this.tickAcc += dt;
    const tick = this.tickAcc >= TICK;
    if (tick) this.tickAcc -= TICK;
    const all = this.ctx.entities.all();
    for (let i = all.length - 1; i >= 0; i--) {
      const e = all[i];
      if (!e || !e.alive || !e.statuses || e.statuses.size === 0) continue;
      for (const s of e.statuses.values()) {
        if (tick) {
          if (s.id === 'regen') e.heal(s.magnitude * TICK);
          else if ((s.id === 'burn' || s.id === 'irradiated') && s.magnitude > 0) {
            this.damage(e, { amount: s.magnitude * TICK, type: DOT[s.id], source: s.source, powerId: s.powerId, tags: ['dot', s.id] });
            if (!e.alive) break;
          }
        }
        if (Number.isFinite(s.duration)) {
          s.duration -= dt;
          if (s.duration <= 0) e.removeStatus(s.id);
        }
      }
    }
  }
}
