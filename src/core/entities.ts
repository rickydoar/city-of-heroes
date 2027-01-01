import * as THREE from 'three';
import type { DamageInfo, DamageType, Entity, EntityRegistry, EventBus, StatusEffect, StatusId, Team, Vec3 } from '@/contracts';

const CELL = 24;
const BIG = 12; // entities wider than this live in a side list
const key = (cx: number, cz: number) => (cx + 32768) * 65536 + (cz + 32768);

export const isHostile = (a: Team, b: Team) =>
  a === 'monster' ? b === 'player' || b === 'ally' : (a === 'player' || a === 'ally') && b === 'monster';

/** Squared distance from p to the surface of an entity's vertical capsule (0 inside). */
export function bodyDist(e: Entity, p: Vec3) {
  const r = e.radius;
  const lo = e.position.y + Math.min(r, e.height / 2);
  const hi = Math.max(lo, e.position.y + e.height - r);
  const y = p.y < lo ? lo : p.y > hi ? hi : p.y;
  const d = Math.hypot(p.x - e.position.x, p.y - y, p.z - e.position.z) - r;
  return d > 0 ? d : 0;
}

export class Registry implements EntityRegistry {
  private list: Entity[] = [];
  private set = new Set<Entity>();
  private grid = new Map<number, Entity[]>();
  private big: Entity[] = [];
  private dirty = true;

  constructor(private events: EventBus) {}

  all(): readonly Entity[] {
    return this.list;
  }
  add(e: Entity) {
    if (this.set.has(e)) return;
    this.set.add(e);
    this.list.push(e);
    this.dirty = true;
    this.events.emit('entity:spawned', { entity: e });
  }
  remove(e: Entity) {
    if (!this.set.delete(e)) return;
    const i = this.list.indexOf(e);
    if (i >= 0) this.list.splice(i, 1);
    this.dirty = true;
  }
  has(e: Entity) {
    return this.set.has(e);
  }
  /** Call once per frame; the grid is rebuilt lazily on the next query. */
  invalidate() {
    this.dirty = true;
  }

  private rebuild() {
    this.dirty = false;
    for (const [k, c] of this.grid) {
      if (c.length === 0) this.grid.delete(k);
      else c.length = 0;
    }
    this.big.length = 0;
    for (const e of this.list) {
      if (e.radius > BIG) { this.big.push(e); continue; }
      const k = key(Math.floor(e.position.x / CELL), Math.floor(e.position.z / CELL));
      const c = this.grid.get(k);
      if (c) c.push(e);
      else this.grid.set(k, [e]);
    }
  }

  query(p: Vec3, r: number, filter?: (e: Entity) => boolean): Entity[] {
    const out: Entity[] = [];
    const test = (e: Entity) => {
      if (bodyDist(e, p) <= r && (!filter || filter(e))) out.push(e);
    };
    const R = r + BIG;
    const x0 = Math.floor((p.x - R) / CELL), x1 = Math.floor((p.x + R) / CELL);
    const z0 = Math.floor((p.z - R) / CELL), z1 = Math.floor((p.z + R) / CELL);
    if (this.list.length < 48 || (x1 - x0 + 1) * (z1 - z0 + 1) > 256) {
      for (const e of this.list) test(e);
      return out;
    }
    if (this.dirty) this.rebuild();
    for (let x = x0; x <= x1; x++)
      for (let z = z0; z <= z1; z++) {
        const c = this.grid.get(key(x, z));
        if (c) for (const e of c) test(e);
      }
    for (const e of this.big) test(e);
    return out;
  }

  hostiles(team: Team, p: Vec3, r: number) {
    return this.query(p, r, (e) => e.alive && isHostile(team, e.team));
  }

  raycast(origin: Vec3, dir: Vec3, maxDist: number, filter?: (e: Entity) => boolean) {
    let best: Entity | null = null;
    let bestT = maxDist;
    const len = Math.hypot(dir.x, dir.y, dir.z) || 1;
    const dx = dir.x / len, dy = dir.y / len, dz = dir.z / len;
    for (const e of this.list) {
      if (!e.alive) continue;
      // Cheap reject against a bounding sphere.
      const cx = e.position.x - origin.x, cy = e.position.y + e.height / 2 - origin.y, cz = e.position.z - origin.z;
      const br = e.radius + e.height / 2;
      const tc = cx * dx + cy * dy + cz * dz;
      if (tc < -br || tc > bestT + br) continue;
      if (cx * cx + cy * cy + cz * cz - tc * tc > br * br) continue;
      if (filter && !filter(e)) continue;
      const t = rayCapsule(origin, dx, dy, dz, e);
      if (t >= 0 && t < bestT) { bestT = t; best = e; }
    }
    if (!best) return null;
    return { entity: best, dist: bestT, point: new THREE.Vector3(origin.x + dx * bestT, origin.y + dy * bestT, origin.z + dz * bestT) };
  }
}

function rayCapsule(o: Vec3, dx: number, dy: number, dz: number, e: Entity) {
  const r = e.radius;
  const px = e.position.x - o.x, pz = e.position.z - o.z;
  const y0 = e.position.y - o.y, y1 = y0 + e.height;
  // Vertical cylinder with flat caps approximates bodies well enough for aiming.
  const a = dx * dx + dz * dz;
  let tEnter = -Infinity, tExit = Infinity;
  if (a > 1e-9) {
    const b = px * dx + pz * dz;
    const c = px * px + pz * pz - r * r;
    const disc = b * b - a * c;
    if (disc < 0) return -1;
    const s = Math.sqrt(disc);
    tEnter = (b - s) / a;
    tExit = (b + s) / a;
  } else if (px * px + pz * pz > r * r) return -1;
  if (Math.abs(dy) > 1e-9) {
    let ta = y0 / dy, tb = y1 / dy;
    if (ta > tb) [ta, tb] = [tb, ta];
    tEnter = Math.max(tEnter, ta);
    tExit = Math.min(tExit, tb);
  } else if (y0 > 0 || y1 < 0) return -1;
  if (tEnter > tExit || tExit < 0) return -1;
  return Math.max(0, tEnter);
}

let nextId = 100000;
export const allocEntityId = () => nextId++;

/** Default status stacking used by engine-owned entities. */
export function mergeStatus(map: Map<StatusId, StatusEffect>, s: StatusEffect): StatusEffect {
  const cur = map.get(s.id);
  if (!cur) {
    const copy = { ...s };
    map.set(s.id, copy);
    return copy;
  }
  cur.duration = Math.max(cur.duration, s.duration);
  cur.magnitude = s.id === 'shield' ? cur.magnitude + s.magnitude : Math.max(cur.magnitude, s.magnitude);
  cur.source = s.source ?? cur.source;
  cur.powerId = s.powerId ?? cur.powerId;
  return cur;
}

export interface EntityInit {
  team: Team; name: string; kind: string; level?: number; position?: Vec3; radius?: number; height?: number;
  mass?: number; health?: number; object?: THREE.Object3D; tags?: string[]; resist?: Partial<Record<DamageType, number>>;
}

/** Reference Entity implementation shared by the player and stubs. */
export class BaseEntity implements Entity {
  readonly id = allocEntityId();
  team: Team;
  name: string;
  kind: string;
  level: number;
  position: Vec3;
  velocity = new THREE.Vector3();
  radius: number;
  height: number;
  mass: number;
  health: number;
  maxHealth: number;
  alive = true;
  object: THREE.Object3D;
  tags: Set<string>;
  resist: Partial<Record<DamageType, number>>;
  statuses = new Map<StatusId, StatusEffect>();
  held = false;
  heldBy?: Entity;

  constructor(i: EntityInit) {
    this.team = i.team;
    this.name = i.name;
    this.kind = i.kind;
    this.level = i.level ?? 1;
    this.object = i.object ?? new THREE.Group();
    this.position = this.object.position;
    if (i.position) this.position.copy(i.position);
    this.radius = i.radius ?? 0.4;
    this.height = i.height ?? 1.8;
    this.mass = i.mass ?? 80;
    this.health = this.maxHealth = i.health ?? 100;
    this.tags = new Set(i.tags ?? []);
    this.resist = i.resist ?? {};
  }
  takeDamage(info: DamageInfo) {
    if (!this.alive) return 0;
    const dmg = Math.max(0, info.amount * (this.resist[info.type] ?? 1));
    this.health = Math.max(0, this.health - dmg);
    if (this.health <= 0) this.alive = false;
    return dmg;
  }
  heal(amount: number) {
    if (this.alive) this.health = Math.min(this.maxHealth, this.health + Math.max(0, amount));
  }
  addStatus(s: StatusEffect) {
    mergeStatus(this.statuses, s);
  }
  removeStatus(id: StatusId) {
    this.statuses.delete(id);
  }
  applyImpulse(v: Vec3) {
    this.velocity.add(v);
  }
  setHeld(held: boolean, by?: Entity) {
    this.held = held;
    this.heldBy = held ? by : undefined;
    if (held) this.velocity.set(0, 0, 0);
  }
}
