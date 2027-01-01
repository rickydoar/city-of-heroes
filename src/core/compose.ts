import * as THREE from 'three';
import type { BossSystem, Entity, LandmarkSystem, MonsterSystem, PowerPack, WorldSystem } from '@/contracts';

const _n = new THREE.Vector3();

/** Fold landmark collision, raycasts, floors and list into the world in place. */
export function mergeLandmarks(world: WorldSystem, lm: LandmarkSystem) {
  const raycast = world.raycast.bind(world), collide = world.collide.bind(world), floor = world.floorHeight.bind(world);
  const ids = new Set(lm.landmarks.map((l) => l.id));
  const merged = [...(world.landmarks ?? []).filter((l) => !ids.has(l.id)), ...lm.landmarks];
  world.landmarks = merged;
  (world as any).exclusions = [...((world as any).exclusions ?? []), ...(lm.exclusions ?? [])];

  world.raycast = (o, d, max) => {
    const a = raycast(o, d, max);
    const b = lm.raycast(o, d, a ? a.dist : max);
    return b && (!a || b.dist <= a.dist) ? b : a;
  };
  world.collide = (pos, r, h, out) => {
    const a = collide(pos, r, h, out);
    _n.set(0, 0, 0);
    const b = lm.collide(pos, r, h, _n);
    if (b && out) {
      if (a) out.add(_n).normalize();
      else out.copy(_n);
    }
    return a || b;
  };
  world.floorHeight = (x, z, y) => {
    const a = floor(x, z, y);
    const b = lm.floorHeight(x, z, y ?? 1e5);
    return b !== null && b !== undefined && Number.isFinite(b) && !(a > b) ? b : a;
  };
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
