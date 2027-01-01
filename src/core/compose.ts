import * as THREE from 'three';
import type { BossSystem, Entity, LandmarkSystem, MonsterSystem, PowerPack, WorldSystem } from '@/contracts';

const _n = new THREE.Vector3();

type Collision = Partial<Pick<LandmarkSystem, 'raycast' | 'collide' | 'floorHeight'>>;

/** Layer another module's collision, raycasts and floors over the world's, in place. */
export function mergeCollision(world: WorldSystem, src: Collision, craters = false) {
  const raycast = world.raycast.bind(world), collide = world.collide.bind(world), floor = world.floorHeight.bind(world);
  // Pavement lies a little above the terrain and still counts as terrain.
  const top = (x: number, z: number) => ((world as { pavedHeight?: (x: number, z: number) => number }).pavedHeight?.(x, z) ?? world.groundHeight(x, z)) + 0.05;
  if (src.raycast) world.raycast = (o, d, max) => {
    const a = raycast(o, d, max);
    // Inside a crater the ray may pass through the original terrain.
    const sunk = craters && a && a.point.y <= top(a.point.x, a.point.z) ? src.floorHeight?.(a.point.x, a.point.z, a.point.y + 0.5) : null;
    const open = sunk !== null && sunk !== undefined && sunk < a!.point.y - 0.05;
    const b = src.raycast!(o, d, a && !open ? a.dist : max);
    return b && (!a || open || b.dist <= a.dist) ? b : a;
  };
  if (src.collide) world.collide = (pos, r, h, out) => {
    const a = collide(pos, r, h, out);
    _n.set(0, 0, 0);
    const b = src.collide!(pos, r, h, _n);
    if (b && out) {
      if (a) out.add(_n).normalize();
      else out.copy(_n);
    }
    return a || b;
  };
  if (src.floorHeight) world.floorHeight = (x, z, y) => {
    const a = floor(x, z, y);
    const b = src.floorHeight!(x, z, y ?? 1e5);
    if (b === null || b === undefined || !Number.isFinite(b)) return a;
    if (!(a > b)) return b;
    // A floor below the terrain, where the world offers only terrain, is a crater.
    if (craters) { const g = world.groundHeight(x, z); if (b < g - 0.01 && a <= top(x, z)) return b; }
    return a;
  };
}

/** Fold landmark collision, raycasts, floors and list into the world in place. */
export function mergeLandmarks(world: WorldSystem, lm: LandmarkSystem) {
  const ids = new Set(lm.landmarks.map((l) => l.id));
  world.landmarks = [...(world.landmarks ?? []).filter((l) => !ids.has(l.id)), ...lm.landmarks];
  (world as any).exclusions = [...((world as any).exclusions ?? []), ...(lm.exclusions ?? [])];
  const decks = (lm as any).decks;
  if (Array.isArray(decks) && decks.length) (world as any).decks = [...((world as any).decks ?? []), ...decks];
  mergeCollision(world, lm);
}

/** Route boss spawning and boss kinds to the bosses module. */
export function mergeBosses(m: MonsterSystem, bosses: BossSystem) {
  const kinds = new Set(bosses.catalog.map((c) => c.kind));
  const spawn = m.spawn.bind(m), alive = m.alive.bind(m), despawn = m.despawn.bind(m);
  const groups = new Map<Entity, string>();
  m.catalog = [...m.catalog.filter((c) => !kinds.has(c.kind)), ...bosses.catalog];
  m.spawnBoss = (p, level, kind) => bosses.spawnBoss(p, level, kind);
  m.spawn = (kind, p, opts) => {
    if (!kinds.has(kind)) return spawn(kind, p, opts);
    const e = bosses.spawnBoss(p, opts.level, kind);
    if (e && opts.group) groups.set(e, opts.group);
    return e;
  };
  m.alive = (group) => {
    const list = alive(group);
    const extra = bosses.alive().filter((e) => (!group || groups.get(e) === group) && !list.includes(e));
    return extra.length ? [...list, ...extra] : list;
  };
  m.despawn = (group) => {
    despawn(group);
    if (!group) { bosses.despawn(); groups.clear(); }
  };
}

export function mergePacks(packs: PowerPack[]): PowerPack[] {
  const seenP = new Set<string>(), seenS = new Set<string>();
  return packs.map((p) => ({
    powers: (p.powers ?? []).filter((d) => !seenP.has(d.id) && !!seenP.add(d.id)),
    synergies: (p.synergies ?? []).filter((s) => !seenS.has(s.id) && !!seenS.add(s.id)),
  }));
}
