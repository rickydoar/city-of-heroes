import * as THREE from 'three';
import type { AreaDamage, CombatSystem, DamageInfo, Entity, EntityRegistry, EventBus, GameContext, StatusEffect, Team, Vec3 } from '../../../src/contracts';
import { powerScale } from '../../../src/contracts';
import { clamp } from './util';

export function createEvents(counts: Record<string, number>): EventBus {
  const map = new Map<string, Set<(e: any) => void>>();
  const onAny = (k: string, fn: (e: any) => void) => {
    let s = map.get(k); if (!s) map.set(k, s = new Set());
    s.add(fn); return () => { s!.delete(fn); };
  };
  const emitAny = (k: string, e?: any) => {
    counts[k] = (counts[k] ?? 0) + 1;
    const s = map.get(k); if (s) for (const fn of [...s]) fn(e);
  };
  return { on: onAny, emit: emitAny, onAny, emitAny };
}

export const isHostile = (a: Team, b: Team) =>
  (a === 'monster' && (b === 'player' || b === 'ally')) || ((a === 'player' || a === 'ally') && b === 'monster');

/** Distance from p to the surface of e's body cylinder (0 inside). */
export function bodyDist(e: Entity, p: Vec3) {
  const h = Math.max(0, Math.hypot(p.x - e.position.x, p.z - e.position.z) - e.radius);
  const v = Math.max(0, e.position.y - p.y, p.y - (e.position.y + e.height));
  return Math.hypot(h, v);
}
export function closestOnBody(e: Entity, p: Vec3, out = new THREE.Vector3()) {
  const dx = p.x - e.position.x, dz = p.z - e.position.z, d = Math.hypot(dx, dz), k = d > e.radius ? e.radius / d : 1;
  return out.set(e.position.x + dx * k, clamp(p.y, e.position.y, e.position.y + e.height), e.position.z + dz * k);
}
function rayCyl(e: Entity, o: Vec3, d: Vec3) {
  const ox = o.x - e.position.x, oz = o.z - e.position.z, y0 = e.position.y, y1 = y0 + e.height;
  let t0 = 0, t1 = Infinity;
  const a = d.x * d.x + d.z * d.z, c = ox * ox + oz * oz - e.radius * e.radius;
  if (a < 1e-9) { if (c > 0) return -1; }
  else {
    const b = ox * d.x + oz * d.z, disc = b * b - a * c;
    if (disc < 0) return -1;
    const s = Math.sqrt(disc);
    t0 = Math.max(t0, (-b - s) / a); t1 = (-b + s) / a;
  }
  if (Math.abs(d.y) < 1e-9) { if (o.y < y0 || o.y > y1) return -1; }
  else {
    let ta = (y0 - o.y) / d.y, tb = (y1 - o.y) / d.y;
    if (ta > tb) [ta, tb] = [tb, ta];
    t0 = Math.max(t0, ta); t1 = Math.min(t1, tb);
  }
  return t0 <= t1 ? t0 : -1;
}

export function createEntities(): EntityRegistry {
  const list: Entity[] = [];
  const reg: EntityRegistry = {
    all: () => list,
    add(e) { if (!list.includes(e)) list.push(e); },
    remove(e) { const i = list.indexOf(e); if (i >= 0) list.splice(i, 1); },
    query: (p, r, f) => list.filter(e => e.alive && bodyDist(e, p) <= r && (!f || f(e))),
    hostiles: (team, p, r) => reg.query(p, r, e => isHostile(team, e.team)),
    raycast(o, dir, maxDist, f) {
      const d = dir.clone().normalize();
      let best = maxDist, hit: Entity | null = null;
      for (const e of list) {
        if (!e.alive || (f && !f(e))) continue;
        const t = rayCyl(e, o, d);
        if (t >= 0 && t <= best) { best = t; hit = e; }
      }
      return hit ? { entity: hit, point: o.clone().addScaledVector(d, best), dist: best } : null;
    },
  };
  return reg;
}

const mag = (e: Entity | undefined, id: string) => e?.statuses?.get(id)?.magnitude ?? 0;

export function createCombat(ctx: GameContext): CombatSystem {
  const mods = new Set<(t: Entity, i: DamageInfo) => DamageInfo | null>();
  const sys: CombatSystem = {
    damage(target, info) {
      if (!target || !target.alive) return 0;
      let cur: DamageInfo = { ...info };
      for (const m of mods) { const r = m(target, cur); if (!r) return 0; cur = r; }
      if (target.statuses?.has('invulnerable') || (target === ctx.player && ctx.player.invulnerable)) return 0;
      const eff = target.resist?.[cur.type] ?? 1;
      let amt = cur.amount * (1 + mag(cur.source, 'empower')) * Math.max(0, 1 - mag(cur.source, 'weaken')) * (1 + mag(target, "vulnerable")) * ((target as any).isBoss ? 1 : eff);
      const sh = target.statuses?.get('shield');
      if (sh && amt > 0) {
        const ab = Math.min(sh.magnitude, amt);
        sh.magnitude -= ab; amt -= ab;
        if (sh.magnitude <= 0) target.removeStatus('shield');
      }
      cur = { ...cur, amount: Math.max(0, amt) };
      const dealt = target.takeDamage(cur) ?? cur.amount;
      if (cur.knockback && target.alive) target.applyImpulse?.(cur.knockback);
      ctx.events.emit('entity:damaged', { target, info: cur, dealt, effectiveness: eff });
      if (!target.alive || target.health <= 0) ctx.events.emit('entity:killed', { target, info: cur });
      return dealt;
    },
    damageArea(a: AreaDamage) {
      const { center, radius, knockback, lift, falloff = 0, status, destruction, affectsAllies, ...rest } = a;
      const src = a.source;
      const hits = ctx.entities.query(center, radius, e => !src ? e.team !== 'civilian' : affectsAllies ? e !== src : isHostile(src.team, e.team));
      for (const e of hits) {
        const f = 1 - clamp(falloff, 0, 1) * clamp(bodyDist(e, center) / Math.max(radius, 1e-3), 0, 1);
        let kb: Vec3 | undefined;
        if (knockback || lift) { kb = new THREE.Vector3(e.position.x - center.x, 0, e.position.z - center.z).normalize().multiplyScalar(knockback ?? 0); kb.y = lift ?? 0; }
        sys.damage(e, { ...rest, amount: a.amount * f, point: closestOnBody(e, center), knockback: kb, tags: a.tags ?? ['aoe'] });
        if (status && e.alive) applyStatus(ctx, e, { ...status, source: status.source ?? src });
      }
      if (destruction !== 0) {
        const power = destruction ?? clamp(a.amount / powerScale(src?.level ?? 1) * 0.6, 0, 100);
        if (power > 0) ctx.destruction.impact({ point: center.clone(), radius, power, type: a.type, byPlayer: src?.team === 'player' || src?.team === 'ally' });
      }
      return hits;
    },
    cone(o, dir, range, half, info) {
      const d = dir.clone().normalize(), src = info.source, c = new THREE.Vector3();
      const hits = ctx.entities.query(o, range, e => {
        if (e === src || (src && !isHostile(src.team, e.team))) return false;
        c.set(e.position.x, clamp(o.y, e.position.y, e.position.y + e.height), e.position.z).sub(o);
        const dist = c.length();
        if (dist <= e.radius) return true;
        return c.angleTo(d) <= half + Math.asin(Math.min(1, e.radius / dist));
      });
      for (const e of hits) sys.damage(e, { ...info, point: info.point ?? closestOnBody(e, o) });
      return hits;
    },
    addModifier(fn) { mods.add(fn); return () => { mods.delete(fn); }; },
  };
  return sys;
}

function applyStatus(ctx: GameContext, e: Entity, s: StatusEffect) {
  e.addStatus(s);
  if (!stubEntities.has(e)) ctx.events.emit('status:applied', { target: e, status: s });
}

let nextId = 1;
const stubEntities = new WeakSet<Entity>();
export interface StubEntity extends Entity { held: boolean }

export function makeEntity(ctx: GameContext, o: Partial<Entity> & { object: THREE.Object3D }): StubEntity {
  const e: StubEntity = {
    id: 100000 + nextId++, team: 'monster', name: 'Stub', kind: 'stub', level: 1,
    position: o.object.position, velocity: new THREE.Vector3(), radius: 0.5, height: 1.8, mass: 80,
    health: 100, maxHealth: 100, alive: true, tags: new Set(), resist: {}, statuses: new Map(), held: false,
    takeDamage(info) {
      if (!e.alive) return 0;
      const d = Math.min(e.health, info.amount);
      e.health -= d;
      if (e.health <= 0) { e.health = 0; e.alive = false; }
      return d;
    },
    heal(n) { if (e.alive) e.health = Math.min(e.maxHealth, e.health + n); },
    addStatus(s) {
      const cur = e.statuses.get(s.id);
      const st = cur ? { ...s, duration: Math.max(cur.duration, s.duration), magnitude: Math.max(cur.magnitude, s.magnitude) } : { ...s };
      e.statuses.set(s.id, st);
      ctx.events.emit('status:applied', { target: e, status: st });
    },
    removeStatus(id) { e.statuses.delete(id); },
    applyImpulse(v) { e.velocity.add(v); },
    setHeld(h) { e.held = h; if (h) e.velocity.set(0, 0, 0); },
    ...o,
  };
  stubEntities.add(e);
  return e;
}

const dotAcc = new WeakMap<Entity, number>();
/** Expire statuses and tick DoTs. Returns movement speed multiplier. */
export function tickStatuses(ctx: GameContext, e: Entity, dt: number) {
  let speed = 1, acc = (dotAcc.get(e) ?? 0) + dt;
  const tick = acc >= 0.5;
  for (const [id, s] of e.statuses) {
    if (id === 'stun' || id === 'root' || id === 'freeze' || id === 'held') speed = 0;
    else if (id === 'slow' || id === 'chill') speed *= clamp(1 - (s.magnitude || 0.4), 0, 1);
    else if (id === 'haste') speed *= 1 + s.magnitude;
    else if (id === 'regen') e.heal(s.magnitude * dt);
    else if (tick && (id === 'burn' || id === 'irradiated') && s.magnitude > 0)
      ctx.combat.damage(e, { amount: s.magnitude * acc, type: id === 'burn' ? 'fire' : 'radiation', source: s.source, powerId: s.powerId, tags: ['dot'] });
    s.duration -= dt;
    if (s.duration <= 0 && e.statuses.get(id) === s) e.statuses.delete(id);
  }
  dotAcc.set(e, tick ? 0 : acc);
  return speed;
}
