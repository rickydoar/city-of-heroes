import * as THREE from 'three';
import { powerScale, MAX_LEVEL, type GameContext, type Entity, type Player, type Action, type PowerId, type GameEvents, type DamageInfo, type HeroAvatar, type MonsterInfo, type District } from '@/contracts';
import { Person, preload } from '@/missions/assets';
import { geo } from '@/missions/util';
import { xpToNext } from '@/missions/world';
import { SHORE_X, SHORE_Z, GROUND, PIER } from './stage';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

export function makeStubs(base: Pick<GameContext, 'scene' | 'camera' | 'render' | 'quality' | 'params' | 'uiRoot'>) {
  const handlers = new Map<string, Set<(e: any) => void>>();
  const log: { k: string; e: any }[] = [];
  const on = (k: string, fn: (e: any) => void) => { if (!handlers.has(k)) handlers.set(k, new Set()); handlers.get(k)!.add(fn); return () => handlers.get(k)!.delete(fn); };
  const emit = (k: string, e: any = {}) => { if (k !== 'entity:damaged' && k !== 'world:impact') log.push({ k, e }); handlers.get(k)?.forEach((f) => f(e)); };
  const ctx = { ...base, THREE, time: 0, dt: 0, rand: Math.random, events: { on, emit, onAny: on, emitAny: emit } } as unknown as GameContext;

  // input
  const keys: Record<string, Action> = { KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', ShiftLeft: 'sprint', Space: 'jump', KeyF: 'interact', KeyJ: 'primary', KeyC: 'descend' };
  const down = new Set<Action>(), pressed = new Set<Action>(), released = new Set<Action>();
  const press = (a: Action) => { if (!down.has(a)) pressed.add(a); down.add(a); };
  const release = (a: Action) => { if (down.delete(a)) released.add(a); };
  addEventListener('keydown', (e) => keys[e.code] && press(keys[e.code]));
  addEventListener('keyup', (e) => keys[e.code] && release(keys[e.code]));
  ctx.input = { down: (a) => down.has(a), pressed: (a) => pressed.has(a), released: (a) => released.has(a), move: { x: 0, y: 0 }, enabled: true };

  ctx.audio = { play: () => ({ stop() {}, setPosition() {}, setVolume() {}, setPitch() {} }), setMusic() {}, setIntensity() {}, setVolume() {} };

  // world: flat land west of the shore
  const names: [string, number, number, number, number][] = [
    ['Embarcadero', 37.7955, -122.3937, 1, 10], ['SoMa', 37.7785, -122.4056, 8, 20], ['Mission', 37.7599, -122.4148, 18, 30],
    ['Marina', 37.8037, -122.4368, 28, 40], ['Golden Gate Park', 37.7694, -122.4862, 38, 50], ['Presidio', 37.7989, -122.4662, 38, 50], ['Bayview', 37.7304, -122.3844, 50, 60]];
  const districts: District[] = names.map(([name, la, lo, a, b]) => ({ id: name.toLowerCase().replace(/ /g, '-'), name, center: geo(la, lo).setY(GROUND), radius: 900, minLevel: a, maxLevel: b }));
  const isWater = (x: number) => x > SHORE_X || (PIER && x < SHORE_X - 44);
  ctx.world = {
    bounds: { minX: -10000, maxX: 6000, minZ: -8000, maxZ: 10000 }, seaLevel: 0,
    geoToWorld: (la, lo) => geo(la, lo), worldToGeo: (p) => ({ lat: 37.788 - p.z / 110574, lon: -122.4075 + p.x / (111320 * Math.cos((37.788 * Math.PI) / 180)) }),
    groundHeight: (x) => (isWater(x) ? -5 : GROUND), floorHeight: (x) => (isWater(x) ? -5 : GROUND), isWater: (x) => isWater(x), surfaceAt: () => 'concrete',
    raycast: (o, d, max) => { if (d.y >= 0) return null; const t = (GROUND - o.y) / d.y; return t > 0 && t < max ? { point: o.clone().addScaledVector(d, t), normal: V(0, 1, 0), dist: t, surface: 'concrete' } : null; },
    collide: () => false, landmarks: [], districts,
    districtAt: (x, z) => districts.reduce((a, b) => (Math.hypot(a.center.x - x, a.center.z - z) < Math.hypot(b.center.x - x, b.center.z - z) ? a : b)),
    roadsNear: () => [],
    randomStreetPoint: (p, r) => { const a = Math.random() * 6.28, d = Math.random() * r; return V(Math.min(SHORE_X - 3, p.x + Math.cos(a) * d), GROUND, p.z + Math.sin(a) * d); },
    getMapCanvas: () => { const c = document.createElement('canvas'); c.width = c.height = 256; const g = c.getContext('2d')!; g.fillStyle = '#345'; g.fillRect(0, 0, 256, 256); return c; }, startPoint: V(SHORE_X - 14, GROUND, SHORE_Z),
  };

  // entities
  let nid = 1; const ents: Entity[] = [];
  const mk = (o: Partial<Entity>): Entity => {
    const object = o.object ?? new THREE.Group();
    const e: Entity = {
      id: nid++, team: 'monster', name: 'x', kind: 'x', level: 1, position: object.position, velocity: V(), radius: 0.5, height: 1.8, mass: 80,
      health: 100, maxHealth: 100, alive: true, object, tags: new Set(), resist: {}, statuses: new Map(),
      takeDamage(i) { if (!e.alive) return 0; const d = Math.min(e.health, i.amount); e.health -= d; if (e.health <= 0) e.alive = false; return d; },
      heal(n) { e.health = Math.min(e.maxHealth, e.health + n); }, addStatus(s) { e.statuses.set(s.id, s); }, removeStatus(id) { e.statuses.delete(id); },
      applyImpulse(v) { e.velocity.add(v); }, setHeld() {}, ...o,
    };
    return e;
  };
  ctx.entities = {
    all: () => ents, add: (e) => { ents.push(e); }, remove: (e) => { const i = ents.indexOf(e); if (i >= 0) ents.splice(i, 1); },
    query: (p, r, f) => ents.filter((e) => e.alive && e.position.distanceTo(p) - e.radius < r && (!f || f(e))),
    hostiles: (team, p, r) => ctx.entities.query(p, r, (e) => (team === 'monster' ? e.team === 'player' || e.team === 'ally' : e.team === 'monster')),
    raycast: () => null,
  };
  const mods: ((t: Entity, i: DamageInfo) => DamageInfo | null)[] = [];
  ctx.combat = {
    damage(t, info) {
      let i: DamageInfo | null = info;
      for (const m of mods) { i = m(t, i); if (!i) return 0; }
      if (!t.alive || (t as Player).invulnerable) return 0;
      const dealt = t.takeDamage(i);
      emit('entity:damaged', { target: t, info: i, dealt, effectiveness: 1 });
      if (!t.alive) emit('entity:killed', { target: t, info: i });
      return dealt;
    },
    damageArea(a) { const hs = ctx.entities.hostiles(a.source?.team ?? 'player', a.center, a.radius); hs.forEach((h) => ctx.combat.damage(h, { ...a, knockback: undefined })); return hs; },
    cone: () => [], addModifier: (f) => { mods.push(f); return () => mods.splice(mods.indexOf(f), 1); },
  };
  ctx.destruction = { impact: (i) => emit('world:impact', i), register: () => () => {}, debris() {}, setDebrisProvider() {} };
  ctx.props = { query: () => [], spawn: (() => ({})) as any, remove() {} };
  ctx.city = { alarm() {}, civiliansNear: () => [], density: 1 };

  // player stand-in
  let person: Person | null = null;
  const pobj = new THREE.Group(); ctx.scene.add(pobj);
  const sockets = new Map<string, THREE.Object3D>();
  const sock: Record<string, [number, number, number]> = { handL: [-0.35, 1.1, -0.2], handR: [0.35, 1.1, -0.2], head: [0, 1.65, 0], chest: [0, 1.3, 0], root: [0, 0, 0] };
  for (const k in sock) { const o = new THREE.Object3D(); o.position.set(...sock[k]); pobj.add(o); sockets.set(k, o); }
  const amap: Record<string, string> = { interact: 'work', castForward: 'panic', hit: 'panic', fall: 'panic', landHard: 'crouch', dead: 'crouch', powerUp: 'cheer', land: 'crouch' };
  let acting = '';
  const avatar: HeroAvatar = {
    object: pobj,
    setLocomotion(_a, s) { if (!acting) person?.move(s); },
    play(a) { acting = a; person?.play(amap[a] ?? 'idle', 0.25); },
    stop() { acting = ''; person?.play('idle'); },
    socket: (s) => sockets.get(s) ?? pobj,
    socketWorld: (s, out = V()) => { pobj.updateMatrixWorld(true); return (sockets.get(s) ?? pobj).getWorldPosition(out); },
    setForm() {}, setAura() {}, setScale() {}, setVisible(v) { pobj.visible = v; }, setOpacity() {}, flash() {},
    update: (dt) => person?.update(dt),
  };
  preload().then(() => { person = new Person('civ1'); pobj.add(person.object); });
  const overrides: { priority: number; update(dt: number, p: Player): boolean }[] = [];
  const player = mk({ team: 'player', name: 'Player', kind: 'player', object: pobj }) as Player;
  Object.assign(player, {
    avatar, yaw: 0, onGround: true, flying: false, energy: 100, maxEnergy: 100, invulnerable: false, controlEnabled: true,
    locomotion: { runSpeed: 7, sprintSpeed: 12, jumpSpeed: 8, airJumps: 0, gravity: 20, airControl: 0.5, acceleration: 40, maxFallSpeed: 60, noFallDamage: false, canHover: false },
    addOverride(o: any) { overrides.push(o); overrides.sort((a, b) => b.priority - a.priority); return () => overrides.splice(overrides.indexOf(o), 1); },
    moveAndCollide() {},
    wishDir(out = V()) { const y = ctx.cam.yaw, m = ctx.input.move; return out.set(-Math.sin(y) * m.y + Math.cos(y) * m.x, 0, -Math.cos(y) * m.y - Math.sin(y) * m.x); },
    aimRay: () => ({ origin: ctx.camera.position.clone(), dir: ctx.camera.getWorldDirection(V()) }),
    aimPoint: () => ({ point: player.position.clone(), entity: null, normal: V(0, 1, 0) }),
    faceAim() {}, spendEnergy: () => true,
    teleport(p: THREE.Vector3) { player.position.copy(p); player.velocity.set(0, 0, 0); },
  });
  player.position.copy(ctx.world.startPoint);
  ents.push(player); ctx.player = player;

  // camera
  let cine: ((dt: number, c: THREE.PerspectiveCamera) => void) | null = null, shake = 0;
  ctx.cam = { camera: ctx.camera, yaw: 0, pitch: -0.15, distance: 5, shake(i) { shake = Math.max(shake, i); }, fovKick() {}, setDistance(d) { this.distance = d; }, setCinematic(f) { cine = f; } };
  let drag = false;
  addEventListener('mousedown', (e) => { if ((e.target as HTMLElement).tagName === 'CANVAS') drag = true; });
  addEventListener('mouseup', () => (drag = false));
  addEventListener('mousemove', (e) => { if (drag) { ctx.cam.yaw -= e.movementX * 0.005; ctx.cam.pitch = Math.max(-1.2, Math.min(0.6, ctx.cam.pitch - e.movementY * 0.005)); } });

  ctx.kit = { stats: { meleeDamage: 1, meleeRange: 2.2, meleeArc: 1, meleeKnockback: 1, meleeSpeed: 1, meleeType: 'physical', meleeDestruction: 0, comboLength: 3, maxLiftMass: 60, grabRange: 2.5, throwSpeed: 1, throwDamage: 1, canGrabEnemies: false, maxGrabEnemyMass: 0 }, abilities: [], addModifier: () => () => {}, held: () => null, perform() {} };

  const owned: PowerId[] = (ctx.params.get('powers') ?? '').split(',').filter(Boolean) as PowerId[];
  ctx.powers = { defs: new Map(), synergies: [], owned: () => owned, grant: (id: PowerId) => { owned.push(id); emit('power:chosen', { powerId: id }); }, rank: () => 0, invested: () => 5, unlockedAbilities: () => [], activeSynergies: () => [], slots: () => [], runtime: () => null } as any;

  // monsters
  const roster: [string, string, string, number, number, number][] = [['stalker', 'Flayed Stalker', 'parasitic', 1, 1, 22], ['hound', 'Spineback Hound', 'mammal', 1, 1, 25], ['tarantula', 'Sewer Tarantula', 'arachnid', 1, 3, 28], ['crab', 'Wharf Crusher', 'crustacean', 2, 8, 35],
    ['werewolf', 'Lycan Alpha', 'mammal', 3, 16, 45], ['rotstag', 'Blight Stag', 'fungal', 3, 18, 48], ['croc', 'Culvert Crocodile', 'reptile', 3, 18, 46], ['weaver', 'Gloom Weaver', 'arachnid', 4, 26, 55], ['brute', 'Twin-Skull Brute', 'parasitic', 4, 28, 58],
    ['kraken', 'Tide Horror', 'abyssal', 4, 26, 55], ['pteranodon', 'Dusk Pteranodon', 'reptile', 3, 20, 60], ['golem', 'Geode Colossus', 'crystalline', 6, 46, 60], ['tyrant', 'Apex Tyrant', 'reptile', 6, 48, 60]];
  const catalog: MonsterInfo[] = roster.map(([kind, name, fam, tier, minLevel, maxLevel]) => ({ kind, name, description: '', tier, minLevel, maxLevel, weaknesses: ['fire'], resistances: [], tags: [kind === 'pteranodon' ? 'flying' : 'ground', fam], xp: 10 }));
  const groups = new Map<Entity, { g: string; target?: THREE.Vector3; cd: number }>();
  const mgeo = new THREE.CapsuleGeometry(0.5, 0.8, 4, 8).translate(0, 0.9, 0);
  const spawn = (kind: string, p: THREE.Vector3, level: number, o: { elite?: boolean; group?: string; target?: THREE.Vector3; boss?: boolean } = {}) => {
    const s = o.boss ? 6 : o.elite ? 1.8 : 1;
    const mesh = new THREE.Mesh(mgeo, new THREE.MeshStandardMaterial({ color: o.boss ? 0x552222 : o.elite ? 0x6a4a20 : 0x4a4038, roughness: 0.8 }));
    mesh.scale.setScalar(s); mesh.castShadow = true; mesh.position.copy(p); ctx.scene.add(mesh);
    const hp = 40 * powerScale(level) * (o.boss ? 60 : o.elite ? 6 : 1);
    const e = mk({ kind, name: o.boss ? `Stub Boss ${level}` : catalog.find((c) => c.kind === kind)?.name ?? kind, level, object: mesh, health: hp, maxHealth: hp, radius: 0.6 * s, height: 1.8 * s, tags: new Set(o.boss ? ['boss'] : o.elite ? ['elite'] : []) });
    ents.push(e); groups.set(e, { g: o.group ?? '', target: o.target, cd: 1 });
    emit('entity:spawned', { entity: e }); if (o.boss) emit('boss:spawned', { entity: e });
    return e;
  };
  const kill = (e: Entity) => { groups.delete(e); ctx.entities.remove(e); e.object.removeFromParent(); };
  const api = { external: false };
  on('entity:killed', ({ target }: GameEvents['entity:killed']) => { if (groups.has(target)) { if (!api.external) { ctx.game.state.kills++; ctx.game.addXp(xpFor(ctx.game.state.level) / (6 + 0.34 * ctx.game.state.level), 'kill'); } kill(target); } });
  const pickKind = (l: number) => { const c = catalog.filter((m) => l >= m.minLevel && l <= m.maxLevel); return c[Math.floor(Math.random() * c.length)]?.kind ?? 'stub'; };
  ctx.monsters = {
    catalog, ambientSpawning: true,
    spawn: (k, p, o) => spawn(k, p, o.level, o),
    spawnGroup: (p, level, budget, o) => Array.from({ length: Math.max(1, Math.round(budget / (1 + (level - 1) / 24))) }, (_, i) => spawn(o?.kinds?.[i % o.kinds.length] ?? pickKind(level), p.clone().add(V(Math.cos(i * 2.4) * 3, 0, Math.sin(i * 2.4) * 3)), level, o)),
    spawnBoss: (p, level, kind) => spawn(kind ?? 'boss', p, level, { boss: true, group: 'boss' }),
    alive: (g) => [...groups].filter(([e, m]) => e.alive && (!g || m.g === g)).map(([e]) => e),
    despawn: (g) => { for (const [e, m] of [...groups]) if (!g || m.g === g) { e.alive = false; kill(e); } },
  };

  // game
  const xpFor = xpToNext;
  const lvl = Number(ctx.params.get('level') ?? 1);
  const state = { phase: 'boot', level: lvl, xp: 0, xpToNext: xpFor(lvl), talentPoints: 0, pendingPicks: 0, cityHealth: 1, kills: 0, objectives: [], stats: {} } as GameContext['game']['state'];
  let save = '';
  ctx.game = {
    state,
    addXp(n, reason) { state.xp += n; emit('xp:gained', { amount: n, reason }); while (state.xp >= state.xpToNext && state.level < MAX_LEVEL) { state.xp -= state.xpToNext; state.level++; state.xpToNext = xpFor(state.level); player.level = state.level; player.maxHealth = player.health = 100 * powerScale(state.level); emit('level:up', { level: state.level }); } },
    setPhase(p) { state.phase = p; emit('game:phase', { phase: p }); },
    offerPowers: () => ['strength', 'flight', 'fire', 'speed'],
    choosePower(id) { ctx.powers.grant(id); },
    save() { save = JSON.stringify({ level: state.level, m: ctx.missions?.serialize() }); return true; },
    load() { if (!save) return false; const d = JSON.parse(save); state.level = d.level; state.xpToNext = xpFor(d.level); ctx.missions?.restore(d.m); return true; },
  };
  player.level = lvl; player.maxHealth = player.health = 100 * powerScale(lvl);

  const auto = { move: null as THREE.Vector3 | null, fly: false };
  function update(dt: number) {
    const m = ctx.input.move;
    m.x = (down.has('right') ? 1 : 0) - (down.has('left') ? 1 : 0); m.y = (down.has('forward') ? 1 : 0) - (down.has('back') ? 1 : 0);
    if (!overrides.some((o) => o.update(dt, player))) {
      const w = player.controlEnabled ? player.wishDir() : V();
      let sp = down.has('sprint') ? player.locomotion.sprintSpeed : player.locomotion.runSpeed;
      if (auto.move && player.controlEnabled) { w.subVectors(auto.move, player.position).setY(0); if (w.length() < 0.5) w.set(0, 0, 0); else { w.normalize(); ctx.cam.yaw += (((Math.atan2(-w.x, -w.z) - ctx.cam.yaw + Math.PI * 3) % (Math.PI * 2)) - Math.PI) * Math.min(1, dt * 2); } m.y = w.lengthSq() ? 1 : 0; sp = player.locomotion.runSpeed; }
      if (w.lengthSq() > 0) { w.normalize(); player.yaw = Math.atan2(-w.x, -w.z); }
      player.velocity.x = w.x * sp; player.velocity.z = w.z * sp;
      if (pressed.has('jump') && player.onGround && player.controlEnabled) { player.velocity.y = player.locomotion.jumpSpeed; player.onGround = false; }
      if (auto.fly) { player.velocity.set(0, 0, 0); } else { player.velocity.y -= 20 * dt; player.position.addScaledVector(player.velocity, dt); }
      player.position.x = Math.min(player.position.x, SHORE_X - 0.5);
      if (player.position.y <= GROUND) { player.position.y = GROUND; player.velocity.y = 0; player.onGround = true; }
      avatar.setLocomotion('run', Math.hypot(player.velocity.x, player.velocity.z));
      if (pressed.has('primary') && player.controlEnabled) ctx.combat.damageArea({ center: player.position, radius: 6, amount: 15 * powerScale(state.level), type: 'physical', source: player });
    }
    pobj.rotation.y = player.yaw;
    avatar.update(dt);
    for (const [e, g] of groups) {
      const tgt = g.target && e.position.distanceTo(player.position) > 25 ? g.target : player.position;
      const d = V().subVectors(tgt, e.position).setY(0), l = d.length();
      if (l > 1.5 + e.radius && l < 200) e.position.addScaledVector(d.normalize(), Math.min(l, 5 * dt));
      g.cd -= dt;
      if (l < 3 + e.radius && g.cd < 0 && tgt === player.position) { g.cd = 2; ctx.combat.damage(player, { amount: 3 * powerScale(e.level), type: 'physical', source: e }); }
    }
    if (!player.alive && !api.external) { emit('player:died'); player.alive = true; player.health = player.maxHealth; emit('player:respawned'); }
  }
  function camera(dt: number) {
    const c = ctx.camera;
    if (cine) cine(dt, c);
    else {
      const { yaw, pitch, distance } = ctx.cam;
      const dir = V(-Math.sin(yaw) * Math.cos(pitch), Math.sin(pitch), -Math.cos(yaw) * Math.cos(pitch));
      const tgt = player.position.clone().add(V(0, 1.6, 0));
      c.position.copy(tgt).addScaledVector(dir, -distance); c.position.y = Math.max(c.position.y, GROUND + 0.3);
      c.up.set(0, 1, 0); c.lookAt(tgt.clone().add(dir));
      if (shake > 0) { c.rotation.x += (Math.random() - 0.5) * shake * 0.03; shake = Math.max(0, shake - dt); }
    }
    c.updateMatrixWorld();
    pressed.clear(); released.clear();
  }
  return Object.assign(api, { ctx, update, camera, press, release, log, auto, owned });
}
