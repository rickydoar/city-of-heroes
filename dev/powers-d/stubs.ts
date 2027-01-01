// Stub game context adapted from dev/powers-f/stubs.ts.
import * as THREE from 'three';
import {
  MAX_LEVEL, POWER_IDS, TREE_COST, powerScale,
  type AbilityDef, type Action, type AreaDamage, type AudioSystem, type BaseKit, type BaseKitModifier, type BaseKitStats,
  type BaseMove, type BaseMoveEvent, type CameraRig, type CombatSystem, type DamageInfo, type DamageType,
  type DestructionHandler, type DestructionSystem, type District, type Entity, type EntityRegistry, type EventBus,
  type GameContext, type GamePhase, type GameSystem, type HeroAnim, type HeroAvatar, type HeroSocket,
  type ImpactInfo, type InputState, type LocomotionOverride, type LocomotionParams, type MonsterInfo, type MonsterSystem,
  type Player, type PowerDef, type PowerId, type PowerPack, type PowerRuntime, type PowerSystem, type Prop, type PropSystem,
  type Quality, type RayHit, type RenderSystem, type RoadPath, type ScreenFx, type SlotId, type SlotState, type SoundHandle,
  type StatusEffect, type StatusId, type SurfaceKind, type SynergyDef, type TalentNode, type Team, type WorldSystem,
} from '@/contracts';

// ---------------------------------------------------------------- types

/** Accepts a Vector3, a plain {x,y,z} or an [x,y,z] tuple. */
export type VecLike = { x: number; y?: number; z: number } | [number, number, number] | [number, number];
export type LogEntry = { t: number; kind: string; msg: string; data?: any };
export type Collider = { min: THREE.Vector3; max: THREE.Vector3; surface?: SurfaceKind };

export interface MonsterOpts {
  kind?: string; name?: string; level?: number; health?: number; maxHealth?: number;
  radius?: number; height?: number; mass?: number; scale?: number; team?: Team;
  tags?: string[]; resist?: Partial<Record<DamageType, number>>;
  elite?: boolean; boss?: boolean; flying?: boolean; group?: string;
  /** Wander around the spawn point. */
  wander?: boolean;
  /** Chase and attack the player. */
  aggro?: boolean;
  /** Takes damage (and counts it) but never dies. */
  immortal?: boolean;
  yaw?: number;
}
export interface MoveOpts {
  dir?: VecLike; origin?: VecLike; step?: number; prop?: Prop; target?: Entity; targets?: Entity[];
  damage?: Partial<DamageInfo>;
}
export interface StubEntity extends Entity {
  held: boolean; heldBy?: Entity; opts: MonsterOpts; home: THREE.Vector3; yaw: number;
  hitFlash: number; deadFor: number; damageTaken: number; onGround: boolean;
  /** Optional per-frame visual hook, set by the scene. */
  animate?: (dt: number, t: number) => void;
}
export interface StubProp extends Prop {
  maxHealth: number; anchored: boolean; resting: boolean; launched: boolean; halfHeight: number;
  by?: Entity; impact?: DamageInfo; spin: THREE.Vector3; dead: boolean;
}
export interface Visuals {
  avatar?: HeroAvatar;
  monster?: (e: StubEntity) => THREE.Object3D;
  prop?: (kind: string, halfHeight: number, radius: number) => THREE.Object3D;
  debris?: DestructionSystem['debris'];
}
export interface StubOpts {
  scene?: THREE.Scene;
  camera?: THREE.PerspectiveCamera;
  renderer?: THREE.WebGLRenderer | any;
  quality?: Quality;
  render?: Partial<RenderSystem>;
  world?: Partial<WorldSystem>;
  pack?: PowerPack;
  visuals?: Visuals;
  params?: URLSearchParams | string;
  uiRoot?: HTMLElement;
  seed?: number;
  updateFx?: (ctx: GameContext, dt: number) => void;
}

export const ARENA = { waterX: 160, cablecarZ: -30, roadMinX: -22, roadMaxX: -10, facadeX: -30 };
export const SLOTS: SlotId[] = ['primary', 'secondary', 'slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'synergy1', 'synergy2', 'utility'];

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
export function toVec(p: VecLike | null | undefined): THREE.Vector3 {
  if (!p) return V();
  if (Array.isArray(p)) return p.length === 2 ? V(p[0], 0, p[1]) : V(p[0], p[1], p[2]);
  return V(p.x, p.y ?? 0, p.z);
}
const clamp = (v: number, a: number, b: number) => Math.max(a, Math.min(b, v));
const yawOf = (d: { x: number; z: number }) => Math.atan2(-d.x, -d.z);
const fwdOf = (yaw: number, out = V()) => out.set(-Math.sin(yaw), 0, -Math.cos(yaw));
const isProp = (o: any): o is StubProp => !!o && typeof o.launch === 'function';

// ---------------------------------------------------------------- headless helpers

export function createDummyRenderer(): THREE.WebGLRenderer {
  const size = new THREE.Vector2(1280, 720);
  const canvas = { width: 1280, height: 720, clientWidth: 1280, clientHeight: 720, style: {}, addEventListener() {}, removeEventListener() {}, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) };
  const base: any = {
    isWebGLRenderer: false, domElement: canvas, shadowMap: { enabled: false }, toneMapping: 0, toneMappingExposure: 1,
    info: { render: { calls: 0, triangles: 0 }, memory: {}, programs: [] },
    capabilities: { isWebGL2: true, maxTextureSize: 4096, getMaxAnisotropy: () => 1 },
    extensions: { has: () => false, get: () => null },
    getSize: (v: THREE.Vector2) => v.copy(size), getDrawingBufferSize: (v: THREE.Vector2) => v.copy(size),
    getPixelRatio: () => 1, getRenderTarget: () => null, getClearColor: (c: THREE.Color) => c, getClearAlpha: () => 1,
    getContext: () => null, getViewport: (v: THREE.Vector4) => v.set(0, 0, 1280, 720),
  };
  return new Proxy(base, { get: (t, k) => (k in t ? t[k] : typeof k === 'string' && k !== 'then' ? () => {} : undefined) });
}

function dummyElement(): any {
  const el: any = {
    style: { setProperty() {}, removeProperty() {} }, dataset: {}, children: [], innerHTML: '', textContent: '', className: '',
    width: 256, height: 256,
    classList: { add() {}, remove() {}, toggle() {}, contains: () => false },
    appendChild(c: any) { el.children.push(c); return c; }, append(...c: any[]) { el.children.push(...c); },
    removeChild(c: any) { el.children = el.children.filter((x: any) => x !== c); return c; },
    remove() {}, setAttribute() {}, getAttribute: () => null, addEventListener() {}, removeEventListener() {},
    querySelector: () => null, querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }),
    getContext: () => new Proxy({}, { get: (_t, k) => (k === 'createImageData' || k === 'getImageData' ? (_x: number, _y: number, w = 1, h = 1) => ({ data: new Uint8ClampedArray(Math.max(4, (w | 0) * (h | 0) * 4)) }) : () => ({ addColorStop() {} })), set: () => true }),
  };
  return el;
}

const SOCKETS: Record<HeroSocket, [number, number, number]> = {
  handL: [-0.3, 1.0, -0.15], handR: [0.3, 1.0, -0.15], head: [0, 1.68, 0], chest: [0, 1.35, -0.12],
  footL: [-0.12, 0.08, 0], footR: [0.12, 0.08, 0], back: [0, 1.35, 0.15], root: [0, 0, 0],
};
function createDummyAvatar(): HeroAvatar & { anim: string; locomotion: string } {
  const object = new THREE.Group();
  object.name = 'avatar';
  const socks = {} as Record<HeroSocket, THREE.Object3D>;
  for (const k of Object.keys(SOCKETS) as HeroSocket[]) {
    const s = new THREE.Object3D(); s.name = k; s.position.set(...SOCKETS[k]); object.add(s); socks[k] = s;
  }
  const a = {
    object, anim: '', locomotion: 'idle',
    setLocomotion(anim: HeroAnim) { a.locomotion = anim; },
    play(anim: HeroAnim) { a.anim = anim; },
    stop(anim?: HeroAnim) { if (!anim || a.anim === anim) a.anim = ''; },
    socket: (s: HeroSocket) => socks[s] ?? socks.root,
    socketWorld(s: HeroSocket, out = V()) { object.updateWorldMatrix(true, false); return (socks[s] ?? socks.root).getWorldPosition(out); },
    setForm() {}, setAura() {}, setScale(s: number) { object.scale.setScalar(s); },
    setVisible(v: boolean) { object.visible = v; }, setOpacity() {}, flash() {}, update() {},
  };
  return a;
}

const baseLoco = (): LocomotionParams => ({ runSpeed: 7, sprintSpeed: 11, jumpSpeed: 8, airJumps: 0, gravity: 22, airControl: 0.5, acceleration: 60, maxFallSpeed: 60, noFallDamage: false, canHover: false });
const baseKit = (): BaseKitStats => ({ meleeDamage: 1, meleeRange: 2.2, meleeArc: 1.0, meleeKnockback: 1, meleeSpeed: 1, meleeType: 'physical', meleeDestruction: 0, comboLength: 4, maxLiftMass: 60, grabRange: 2.5, throwSpeed: 1, throwDamage: 1, canGrabEnemies: false, maxGrabEnemyMass: 0 });

type PropSpec = { mass: number; radius: number; half: number; health: number; surface: SurfaceKind; anchored?: boolean };
export const PROP_SPECS: Record<string, PropSpec> = {
  car: { mass: 1500, radius: 1.8, half: 0.75, health: 150, surface: 'metal' },
  bus: { mass: 12000, radius: 4, half: 1.6, health: 600, surface: 'metal' },
  lamppost: { mass: 200, radius: 0.5, half: 3, health: 80, surface: 'metal', anchored: true },
  barrier: { mass: 900, radius: 1, half: 0.42, health: 200, surface: 'concrete' },
  crate: { mass: 30, radius: 0.6, half: 0.45, health: 30, surface: 'wood' },
  bin: { mass: 25, radius: 0.45, half: 0.5, health: 30, surface: 'metal' },
  bench: { mass: 60, radius: 0.9, half: 0.45, health: 40, surface: 'wood' },
  tree: { mass: 800, radius: 0.8, half: 4, health: 100, surface: 'wood', anchored: true },
  boulder: { mass: 500, radius: 1, half: 0.8, health: 200, surface: 'concrete' },
  slab: { mass: 600, radius: 1.5, half: 0.3, health: 200, surface: 'concrete' },
  rubble: { mass: 40, radius: 0.5, half: 0.35, health: 40, surface: 'concrete' },
  ice: { mass: 100, radius: 0.8, half: 0.6, health: 60, surface: 'glass' },
};

const MOVE_DMG: Partial<Record<BaseMove, number>> = { punch: 10, kick: 12, finisher: 18, airAttack: 14, sprintAttack: 16, throw: 15 };
const MOVE_ANIM: Record<BaseMove, HeroAnim> = { punch: 'punch', kick: 'kick', finisher: 'kickSpin', airAttack: 'slam', sprintAttack: 'dash', grab: 'lift', throw: 'throw', jump: 'jump', land: 'land', dodge: 'dodge', sprint: 'sprint' };
const CC: StatusId[] = ['freeze', 'stun', 'shock', 'lift', 'held'];

// ---------------------------------------------------------------- factory

export function createStubs(opts: StubOpts = {}) {
  const scene = opts.scene ?? opts.render?.scene ?? new THREE.Scene();
  const camera = opts.camera ?? new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 5000);
  const renderer: THREE.WebGLRenderer = opts.renderer ?? opts.render?.renderer ?? createDummyRenderer();
  const quality: Quality = opts.quality ?? 'medium';
  const visuals: Visuals = { ...opts.visuals };
  let seed = opts.seed ?? 12345;
  const rand = () => { seed = (seed * 16807) % 2147483647; return (seed - 1) / 2147483646; };

  const stats: Record<string, number> = {};
  const log: LogEntry[] = [];
  const errors: { where: string; error: any }[] = [];
  const config = {
    /** Ignore cooldowns and energy costs. */
    freeCasts: false,
    /** Swallow exceptions from power code (recorded in `errors`). */
    catchErrors: false,
    energyRegen: 12,
    maxLog: 2000,
    /** Seconds a corpse stays in the scene. */
    corpseTime: 2.5,
    /** Auto-respawn the player after this many seconds (Infinity = never). */
    respawnDelay: 3,
    defaultHold: 1,
  };
  const count = (k: string, n = 1) => { stats[k] = (stats[k] ?? 0) + n; };
  const seedStats = () => { for (const k of ['damage', 'damageDealt', 'damageArea', 'cone', 'impact', 'debris', 'status', 'kills', 'light', 'lights', 'fx', 'audio', 'events', 'shake', 'cast', 'weather']) stats[k] = 0; };
  seedStats();
  const ctx = {} as GameContext;
  const record = (kind: string, msg: string, data?: any) => {
    log.push({ t: ctx.time ?? 0, kind, msg, data });
    if (log.length > config.maxLog) log.splice(0, log.length - config.maxLog);
  };
  const guard = <T>(where: string, fn: () => T): T | undefined => {
    if (!config.catchErrors) return fn();
    try { return fn(); } catch (error) {
      count('errors'); errors.push({ where, error }); record('error', `${where}: ${error}`); console.error(`[${where}]`, error);
      return undefined;
    }
  };

  // ---------- events
  const listeners = new Map<string, Set<(e: any) => void>>();
  const on = (k: string, fn: (e: any) => void) => {
    let s = listeners.get(k); if (!s) listeners.set(k, (s = new Set()));
    s.add(fn); return () => { s!.delete(fn); };
  };
  const emit = (k: string, e?: any) => {
    count('events'); count(`event:${k}`); record('event', k, e);
    const s = listeners.get(k); if (s) for (const fn of [...s]) guard(`event ${k}`, () => fn(e));
    const all = listeners.get('*'); if (all) for (const fn of [...all]) guard('event *', () => fn({ type: k, ...(e ?? {}) }));
  };
  const events: EventBus = { on: on as EventBus['on'], emit: emit as EventBus['emit'], onAny: on, emitAny: emit };

  // ---------- input
  const down = new Set<Action>(), pressed = new Set<Action>(), released = new Set<Action>();
  const input: InputState & { set(a: Action, v: boolean): void; tap(a: Action): void; clear(): void } = {
    down: (a) => input.enabled && down.has(a),
    pressed: (a) => input.enabled && pressed.has(a),
    released: (a) => released.has(a),
    move: { x: 0, y: 0 }, enabled: true,
    set(a, v) {
      if (v && !down.has(a)) { down.add(a); pressed.add(a); }
      if (!v && down.has(a)) { down.delete(a); released.add(a); }
      input.move.x = (down.has('right') ? 1 : 0) - (down.has('left') ? 1 : 0);
      input.move.y = (down.has('forward') ? 1 : 0) - (down.has('back') ? 1 : 0);
      const l = Math.hypot(input.move.x, input.move.y); if (l > 1) { input.move.x /= l; input.move.y /= l; }
    },
    tap(a) { input.set(a, true); input.set(a, false); },
    clear() { for (const a of [...down]) input.set(a, false); input.move.x = input.move.y = 0; },
  };

  // ---------- world
  const colliders: Collider[] = [];
  const district: District = { id: 'embarcadero', name: 'Embarcadero', center: V(0, 0, 0), radius: 400, minLevel: 1, maxLevel: 10 };
  const roads: RoadPath[] = [
    { kind: 'cablecar', width: 8, points: [V(-200, 0, ARENA.cablecarZ), V(-100, 0, ARENA.cablecarZ), V(0, 0, ARENA.cablecarZ), V(ARENA.waterX, 0, ARENA.cablecarZ)] },
    { kind: 'major', width: 12, points: [V(-16, 0, -200), V(-16, 0, 0), V(-16, 0, 200)] },
    { kind: 'path', width: 8, points: [V(34, 0, -200), V(34, 0, 0), V(34, 0, 200)] },
  ];
  const segDist = (p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) => {
    const dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1;
    const t = clamp(((p.x - a.x) * dx + (p.z - a.z) * dz) / l2, 0, 1);
    return Math.hypot(p.x - a.x - dx * t, p.z - a.z - dz * t);
  };
  const kx = 111320 * Math.cos((37.788 * Math.PI) / 180);
  const ray = new THREE.Ray(), box = new THREE.Box3();
  const world: WorldSystem = {
    bounds: { minX: -3000, maxX: 3000, minZ: -3000, maxZ: 3000 }, seaLevel: 0,
    geoToWorld: (lat, lon) => V((lon + 122.4075) * kx, 0, -(lat - 37.788) * 110574),
    worldToGeo: (p) => ({ lat: 37.788 - p.z / 110574, lon: p.x / kx - 122.4075 }),
    groundHeight: (x) => (x > ARENA.waterX ? -6 : 0),
    floorHeight(x, z, y = Infinity) {
      let h = world.groundHeight(x, z);
      for (const c of colliders) if (x >= c.min.x && x <= c.max.x && z >= c.min.z && z <= c.max.z && c.max.y <= y + 0.5 && c.max.y > h) h = c.max.y;
      return h;
    },
    isWater: (x) => x > ARENA.waterX,
    surfaceAt(x, z) {
      if (world.isWater(x, z)) return 'water';
      if (Math.abs(z - ARENA.cablecarZ) < 4 || (x > ARENA.roadMinX && x < ARENA.roadMaxX)) return 'asphalt';
      return 'asphalt';
    },
    raycast(origin, dir, maxDist) {
      const d = toVec(dir).normalize(); let best: RayHit | null = null;
      const g = world.groundHeight(origin.x, origin.z);
      if (d.y < -1e-6 && origin.y >= g) {
        const t = (g - origin.y) / d.y;
        if (t <= maxDist) { const point = origin.clone().addScaledVector(d, t); best = { point, normal: V(0, 1, 0), dist: t, surface: world.surfaceAt(point.x, point.z) }; }
      }
      ray.set(origin, d);
      for (const c of colliders) {
        box.set(c.min, c.max);
        if (box.containsPoint(origin)) continue;
        const hit = ray.intersectBox(box, V()); if (!hit) continue;
        const t = hit.distanceTo(origin);
        if (t > maxDist || (best && t >= best.dist)) continue;
        const n = V(); const e = 1e-3;
        if (Math.abs(hit.x - c.min.x) < e) n.x = -1; else if (Math.abs(hit.x - c.max.x) < e) n.x = 1;
        else if (Math.abs(hit.y - c.max.y) < e) n.y = 1; else if (Math.abs(hit.y - c.min.y) < e) n.y = -1;
        else n.z = Math.abs(hit.z - c.min.z) < e ? -1 : 1;
        best = { point: hit, normal: n, dist: t, surface: c.surface ?? 'concrete', object: c };
      }
      return best;
    },
    collide(pos, radius, height, outNormal) {
      let hitAny = false;
      for (const c of colliders) {
        if (pos.y >= c.max.y - 0.05 || pos.y + height <= c.min.y) continue;
        const cx = clamp(pos.x, c.min.x, c.max.x), cz = clamp(pos.z, c.min.z, c.max.z);
        let dx = pos.x - cx, dz = pos.z - cz; const d = Math.hypot(dx, dz);
        if (d >= radius) continue;
        let push = radius - d;
        if (d < 1e-5) {
          const o = [[pos.x - c.min.x, -1, 0], [c.max.x - pos.x, 1, 0], [pos.z - c.min.z, 0, -1], [c.max.z - pos.z, 0, 1]].sort((a, b) => a[0] - b[0])[0];
          push = o[0] + radius; dx = o[1]; dz = o[2];
        } else { dx /= d; dz /= d; }
        pos.x += dx * push; pos.z += dz * push; outNormal?.set(dx, 0, dz); hitAny = true;
      }
      return hitAny;
    },
    landmarks: [{ id: 'ferryBuilding', name: 'Ferry Building', position: V(30, 0, -120), radius: 30 }],
    districts: [district],
    districtAt: () => district,
    roadsNear: (p, r) => roads.filter((rd) => rd.points.some((a, i) => i > 0 && segDist(p, rd.points[i - 1], a) <= r + rd.width / 2)),
    randomStreetPoint(p, r) {
      for (let i = 0; i < 12; i++) {
        const a = rand() * Math.PI * 2, d = Math.sqrt(rand()) * r, q = V(Math.min(p.x + Math.cos(a) * d, ARENA.waterX - 2), 0, p.z + Math.sin(a) * d);
        if (!world.collide(q, 1, 2)) return q;
      }
      return V(p.x, 0, p.z);
    },
    getMapCanvas: () => (typeof document !== 'undefined' ? document.createElement('canvas') : dummyElement()),
    startPoint: V(0, 0, 0),
  };
  if (opts.world) Object.defineProperties(world, Object.getOwnPropertyDescriptors(opts.world));

  // ---------- render
  const fxNames = ['flash', 'shockwave', 'chromatic', 'speedLines', 'desaturate', 'tint', 'hitStop', 'slowMo'] as const;
  const userFx = opts.render?.fx;
  const fx = {} as ScreenFx;
  for (const n of fxNames) {
    (fx as any)[n] = (...args: any[]) => {
      if (!(n === 'speedLines' && !args[0])) { count('fx'); count(`fx:${n}`); count(n); record('fx', n, args); }
      return (userFx as any)?.[n]?.(...args);
    };
  }
  const sunDirection = opts.render?.sunDirection ?? V(-0.6, 0.2, 0.77).normalize();
  const activeLights = new Set<object>();
  const render: RenderSystem = {
    renderer, scene, fx, timeOfDay: 18.5, sunDirection,
    setTimeOfDay(h) { render.timeOfDay = h; },
    setWeather(w) { record('weather', JSON.stringify(w), w); },
    light(point, _c, intensity, _r, duration) {
      const h = { position: toVec(point), intensity, release() { activeLights.delete(h); } };
      activeLights.add(h);
      if (Number.isFinite(duration)) timers.push({ at: ctx.time + duration, fn: h.release });
      return h;
    },
    uniforms: { time: { value: 0 }, night: { value: 0 }, fogColor: { value: new THREE.Color(0xc9a080) }, sunDir: { value: sunDirection }, sunColor: { value: new THREE.Color(0xffb070) } },
  };
  if (opts.render) {
    Object.defineProperties(render, Object.getOwnPropertyDescriptors(opts.render));
    render.fx = fx;
    const userLight = opts.render.light, userWeather = opts.render.setWeather;
    if (userLight) render.light = (...a) => userLight.apply(render, a);
    if (userWeather) render.setWeather = (w, t) => { record('weather', JSON.stringify(w), w); userWeather.call(render, w, t); };
  }
  const rawLight = render.light, rawWeather = render.setWeather;
  render.light = (...a) => { count('light'); count('lights'); record('light', `i=${a[2]} r=${a[3]} d=${a[4]}`); return rawLight.apply(render, a); };
  render.setWeather = (w, t) => { count('weather'); rawWeather.call(render, w, t); };

  // ---------- audio
  const loops = new Set<string>();
  const audio: AudioSystem = {
    play(name, o) {
      count('audio'); count(`audio:${name}`); record('audio', name, o);
      if (o?.loop) loops.add(name);
      const h: SoundHandle = { stop() { loops.delete(name); }, setPosition() {}, setVolume() {}, setPitch() {} };
      return h;
    },
    setMusic() {}, setIntensity() {}, setVolume() {},
  };

  // ---------- timers
  let timers: { at: number; fn: () => void }[] = [];

  // ---------- entities
  let nextId = 1;
  const list: Entity[] = [];
  const corpses: StubEntity[] = [];
  const side = (t: Team) => (t === 'monster' ? 1 : t === 'civilian' ? 2 : 0);
  const hostile = (a: Team, b: Team) => side(a) !== side(b) && side(a) !== 2 && side(b) !== 2;
  const bodyDist = (e: Entity, p: THREE.Vector3) => {
    const y = clamp(p.y, e.position.y, e.position.y + e.height);
    return Math.max(0, Math.hypot(p.x - e.position.x, p.y - y, p.z - e.position.z) - e.radius);
  };
  const entities: EntityRegistry = {
    all: () => list,
    add(e) { if (!list.includes(e)) { list.push(e); if (e.object && !e.object.parent) scene.add(e.object); emit('entity:spawned', { entity: e }); } },
    remove(e) {
      const i = list.indexOf(e); if (i >= 0) list.splice(i, 1);
      if (e !== (player as Entity)) e.object?.removeFromParent();
    },
    query: (p, r, filter) => list.filter((e) => e.alive && bodyDist(e, p) <= r && (!filter || filter(e))),
    hostiles: (team, p, r) => entities.query(p, r, (e) => hostile(team, e.team)),
    raycast(origin, dir, maxDist, filter) {
      const d = toVec(dir).normalize(); let best: { entity: Entity; point: THREE.Vector3; dist: number } | null = null;
      for (const e of list) {
        if (!e.alive || (filter && !filter(e))) continue;
        // closest approach to the vertical axis, sampled along the body
        const c = V(e.position.x, e.position.y + e.height / 2, e.position.z);
        let t = c.clone().sub(origin).dot(d);
        for (let i = 0; i < 2; i++) { c.y = clamp(origin.y + d.y * t, e.position.y + Math.min(e.radius, e.height / 2), e.position.y + Math.max(e.height - e.radius, e.height / 2)); t = c.clone().sub(origin).dot(d); }
        const perp2 = c.distanceToSquared(origin) - t * t, r2 = e.radius * e.radius;
        if (perp2 > r2) continue;
        const th = Math.max(0, t - Math.sqrt(r2 - perp2));
        if (t < -e.radius || th > maxDist || (best && th >= best.dist)) continue;
        best = { entity: e, point: origin.clone().addScaledVector(d, th), dist: th };
      }
      return best;
    },
  };

  const mag = (e: Entity | undefined, id: StatusId, def = 0.25) => { const s = e?.statuses.get(id); return s ? s.magnitude || def : 0; };
  const dotAcc = new Map<Entity, number>();

  function makeEntity(init: Partial<StubEntity> & { position: THREE.Vector3 }): StubEntity {
    const object = init.object ?? new THREE.Group();
    object.position.copy(init.position);
    const maxHealth = init.maxHealth ?? init.health ?? 40;
    const e: StubEntity = {
      id: nextId++, team: init.team ?? 'monster', name: init.name ?? 'Dummy', kind: init.kind ?? 'dummy', level: init.level ?? 1,
      position: object.position, velocity: V(), radius: init.radius ?? 0.8, height: init.height ?? 2.4, mass: init.mass ?? 200,
      health: init.health ?? maxHealth, maxHealth, alive: true, object, tags: init.tags ?? new Set(['ground']),
      resist: init.resist ?? {}, statuses: new Map(), held: false, opts: init.opts ?? {}, home: init.position.clone(),
      yaw: init.yaw ?? 0, hitFlash: 0, deadFor: 0, damageTaken: 0, onGround: true,
      takeDamage(info) {
        if (!e.alive) return 0;
        const eff = e.resist[info.type] ?? 1;
        let dealt = Math.max(0, info.amount * eff);
        if (e.opts.immortal) { e.health = Math.max(1, e.health - dealt); } else { dealt = Math.min(dealt, e.health); e.health -= dealt; }
        e.damageTaken += dealt;
        if (dealt > 0 && !info.tags?.includes('dot')) e.hitFlash = 1;
        if (info.knockback) e.applyImpulse(info.knockback);
        if (e.health <= 0) { e.health = 0; e.alive = false; }
        return dealt;
      },
      heal(n) { if (e.alive) e.health = Math.min(e.maxHealth, e.health + Math.max(0, n)); },
      addStatus(s) {
        if (!e.alive) return;
        count('status'); count(`status:${s.id}`); record('status', `${s.id} -> ${e.name}#${e.id}`, s);
        const old = e.statuses.get(s.id);
        const st: StatusEffect = { ...s, magnitude: s.magnitude ?? 0, source: s.source };
        if (old) { st.duration = Math.max(old.duration, s.duration); st.magnitude = Math.max(old.magnitude, st.magnitude); }
        e.statuses.set(s.id, st);
        emit('status:applied', { target: e, status: st });
      },
      removeStatus(id) { e.statuses.delete(id); },
      applyImpulse(v) {
        if (e.held) return;
        e.velocity.add(v);
        if (v.y > 0.5) { e.onGround = false; if ((e as any) === player) player.onGround = false; }
      },
      setHeld(h, by) { e.held = h; e.heldBy = h ? by : undefined; if (h) e.velocity.set(0, 0, 0); },
    };
    return e;
  }

  // ---------- combat
  const modifiers = new Set<(t: Entity, i: DamageInfo) => DamageInfo | null>();
  const kill = (e: Entity, info: DamageInfo) => {
    count('kills'); record('kill', `${e.name}#${e.id}`, info);
    e.statuses.clear();
    emit('entity:killed', { target: e, info });
    if (e === player) { game.state.phase = 'dead'; player.avatar.play('dead', { hold: true }); emit('player:died', {}); return; }
    if (info.source === player) game.state.kills++;
    const i = list.indexOf(e); if (i >= 0) list.splice(i, 1);
    if (heldObj === e) heldObj = null;
    corpses.push(e as StubEntity);
  };
  const combat: CombatSystem = {
    damage(target, info) {
      count('damage');
      if (!target || !target.alive) return 0;
      let cur: DamageInfo = { ...info };
      for (const m of [...modifiers]) { const r = m(target, cur); if (!r) { count('damageCancelled'); return 0; } cur = r; }
      if (target.statuses.has('invulnerable') || (target === player && player.invulnerable)) return 0;
      let amount = cur.amount;
      if (!cur.tags?.includes('dot')) amount *= (1 + mag(cur.source, 'empower')) * (1 - clamp(mag(cur.source, 'weaken'), 0, 1));
      amount *= 1 + mag(target, 'vulnerable');
      const sh = target.statuses.get('shield');
      if (sh && sh.magnitude > 0) {
        const a = Math.min(sh.magnitude, amount); sh.magnitude -= a; amount -= a; count('absorbed', a);
        if (sh.magnitude <= 0) target.removeStatus('shield');
      }
      cur = { ...cur, amount };
      const eff = target.resist?.[cur.type] ?? 1;
      const dealt = target.takeDamage(cur);
      count('damageDealt', dealt); count(`damage:${cur.type}`, dealt);
      if (cur.abilityId) count(`damageBy:${cur.abilityId}`, dealt);
      if (!cur.tags?.includes('dot')) record('damage', `${dealt.toFixed(1)} ${cur.type} -> ${target.name}#${target.id}${cur.abilityId ? ` (${cur.abilityId})` : ''}`, cur);
      emit('entity:damaged', { target, info: cur, dealt, effectiveness: eff });
      if (target === player && dealt > 0) player.avatar.flash(0xff3020, 0.6);
      if (!target.alive) kill(target, cur);
      return dealt;
    },
    damageArea(a: AreaDamage) {
      count('damageArea'); record('damageArea', `${a.amount.toFixed(1)} ${a.type} r=${a.radius}`, a);
      const src = a.source, team: Team = src?.team ?? 'player';
      const hits = entities.query(a.center, a.radius, (e) => e !== src && (a.affectsAllies || hostile(team, e.team)));
      const { center, radius, knockback, lift, falloff, status, destruction: dstr, affectsAllies: _aa, ...rest } = a;
      for (const e of hits) {
        const f = 1 - (falloff ?? 0) * clamp(bodyDist(e, center) / Math.max(radius, 1e-3), 0, 1);
        let kb: THREE.Vector3 | undefined;
        if (knockback || lift) { kb = V(e.position.x - center.x, 0, e.position.z - center.z).normalize().multiplyScalar((knockback ?? 0) * f); kb.y = (lift ?? 0) * f; }
        combat.damage(e, { ...rest, amount: a.amount * f, point: e.position.clone().setY(e.position.y + e.height / 2), knockback: kb, tags: a.tags ?? ['aoe'] });
        if (status && e.alive) e.addStatus({ source: src, powerId: a.powerId, ...status });
      }
      const power = dstr ?? clamp((a.amount / powerScale(src?.level ?? 1)) * 0.4, 0, 100);
      if (power > 0) destruction.impact({ point: center.clone(), radius, power, type: a.type, byPlayer: !src || side(src.team) === 0 });
      return hits;
    },
    cone(origin, dir, range, halfAngle, info) {
      count('cone');
      const half = halfAngle > Math.PI ? (halfAngle * Math.PI) / 180 : halfAngle;
      const d = toVec(dir).normalize(), team: Team = info.source?.team ?? 'player';
      const hits = entities.query(origin, range, (e) => {
        if (e === info.source || !hostile(team, e.team)) return false;
        const to = V(e.position.x - origin.x, e.position.y + e.height / 2 - origin.y, e.position.z - origin.z);
        const dist = to.length(); if (dist <= e.radius) return true;
        return d.angleTo(to) <= half + Math.atan2(e.radius, dist);
      });
      for (const e of hits) combat.damage(e, { ...info, point: info.point ?? e.position.clone().setY(e.position.y + e.height / 2) });
      return hits;
    },
    addModifier(fn) { modifiers.add(fn); return () => { modifiers.delete(fn); }; },
  };

  // ---------- destruction & props
  const handlers = new Set<DestructionHandler>();
  let debrisProvider: DestructionSystem['debris'] | undefined = visuals.debris;
  const destruction: DestructionSystem = {
    impact(i: ImpactInfo) {
      count('impact'); count('impactPower', i.power); stats.impactMax = Math.max(stats.impactMax ?? 0, i.power);
      record('impact', `power=${i.power.toFixed(1)} r=${i.radius} ${i.type}`, i);
      for (const h of [...handlers]) guard('destruction handler', () => h.impact(i));
      emit('world:impact', i);
    },
    register(h) { handlers.add(h); return () => { handlers.delete(h); }; },
    debris(p, kind, amount, speed, dir) { count('debris'); debrisProvider?.(p, kind, amount, speed, dir); },
    setDebrisProvider(fn) { debrisProvider = fn; },
  };

  const propList: StubProp[] = [];
  function makeProp(kind: string, p: VecLike, size?: number, object?: THREE.Object3D, yaw = 0): StubProp {
    const spec = PROP_SPECS[kind] ?? { mass: 100, radius: 0.8, half: 0.6, health: 80, surface: 'concrete' as SurfaceKind };
    const k = size ? size / (spec.radius * 2) : 1;
    const radius = spec.radius * k, half = spec.half * k;
    const obj = object ?? visuals.prop?.(kind, half, radius) ?? new THREE.Group();
    obj.name ||= kind;
    obj.position.copy(toVec(p));
    const floor = world.floorHeight(obj.position.x, obj.position.z, obj.position.y + 0.5);
    if (obj.position.y < floor + half) obj.position.y = floor + half;
    obj.rotation.y = yaw;
    scene.add(obj);
    const prop: StubProp = {
      id: nextId++, kind, object: obj, position: obj.position, velocity: V(), radius, mass: spec.mass * k * k * k,
      health: spec.health, maxHealth: spec.health, held: false, surface: spec.surface, anchored: !!spec.anchored,
      resting: obj.position.y <= floor + half + 0.01, launched: false, halfHeight: half, spin: V(), dead: false,
      setHeld(h, by) { prop.held = h; prop.by = by; if (h) { prop.anchored = false; prop.resting = false; prop.launched = false; prop.velocity.set(0, 0, 0); } },
      launch(v, by, damage) {
        count('launch'); record('launch', kind);
        prop.held = false; prop.anchored = false; prop.resting = false; prop.launched = true; prop.by = by; prop.impact = damage;
        prop.velocity.copy(v); prop.spin.set(rand() * 4 - 2, rand() * 4 - 2, rand() * 4 - 2);
        if (heldObj === prop) heldObj = null;
      },
      damage(info) {
        if (prop.dead) return;
        count('propDamage');
        prop.health -= info.amount / powerScale(info.source?.level ?? 1);
        if (info.knockback && !prop.anchored && !prop.held) { prop.velocity.add(info.knockback); prop.resting = false; }
        if (prop.health <= 0) destroyProp(prop, !info.source || side(info.source.team) === 0);
      },
    };
    propList.push(prop);
    return prop;
  }
  function destroyProp(p: StubProp, byPlayer: boolean) {
    if (p.dead) return;
    p.dead = true; p.health = 0; count('propsDestroyed');
    destruction.debris(p.position.clone(), p.surface, 12, 8);
    emit('world:destroyed', { kind: p.kind === 'car' || p.kind === 'bus' ? 'vehicle' : p.kind === 'tree' ? 'tree' : 'prop', point: p.position.clone(), size: p.radius * 2, byPlayer });
    props.remove(p);
  }
  const props: PropSystem = {
    query: (p, r, maxMass = Infinity) => propList.filter((q) => q.mass <= maxMass && q.position.distanceTo(p) - q.radius <= r).sort((a, b) => a.position.distanceTo(p) - b.position.distanceTo(p)),
    spawn(kind, p, size, object) { count('propSpawn'); return makeProp(kind, p, size, object); },
    remove(p) {
      const i = propList.indexOf(p as StubProp); if (i >= 0) propList.splice(i, 1);
      (p as StubProp).dead = true; p.object.removeFromParent(); if (heldObj === p) heldObj = null;
    },
  };
  handlers.add({
    impact(i) {
      for (const p of [...propList]) {
        if (p.held || p.launched) continue;
        const d = p.position.distanceTo(i.point) - p.radius; if (d > i.radius) continue;
        const f = 1 - 0.5 * clamp(d / Math.max(i.radius, 0.1), 0, 1);
        p.health -= i.power * 10 * f;
        if (p.health <= 0) { destroyProp(p, !!i.byPlayer); continue; }
        if (i.power >= 5 && (!p.anchored || i.power >= 10)) {
          p.anchored = false; p.resting = false;
          const push = V(p.position.x - i.point.x, 0, p.position.z - i.point.z).normalize().multiplyScalar(Math.min(15, i.power * 0.5 * f));
          push.y = Math.min(10, i.power * 0.3); p.velocity.add(push);
        }
      }
    },
  });
  function stepProp(p: StubProp, dt: number) {
    if (p.held || p.resting) return;
    p.velocity.y -= 22 * dt;
    const speed = p.velocity.length();
    p.position.addScaledVector(p.velocity, dt);
    if (p.launched) {
      p.object.rotation.x += p.spin.x * dt; p.object.rotation.z += p.spin.z * dt;
      const team = p.by?.team ?? 'player';
      const hit = entities.hostiles(team, p.position, p.radius)[0];
      if (hit) {
        const info: DamageInfo = p.impact ?? { amount: (10 + Math.min(60, p.mass / 50)) * powerScale(p.by?.level ?? 1), type: 'physical', tags: ['thrown'] };
        combat.damage(hit, { ...info, source: info.source ?? p.by, point: p.position.clone(), knockback: info.knockback ?? p.velocity.clone().multiplyScalar(0.3) });
        p.launched = false; p.velocity.multiplyScalar(-0.2);
      }
    }
    const feet = V(p.position.x, p.position.y - p.halfHeight, p.position.z), n = V();
    if (world.collide(feet, Math.min(p.radius, 1), p.halfHeight * 2, n)) {
      p.position.x = feet.x; p.position.z = feet.z;
      if (p.launched) propImpact(p, speed);
      p.velocity.reflect(n).multiplyScalar(0.3);
    }
    const floor = world.floorHeight(p.position.x, p.position.z, p.position.y);
    if (p.position.y - p.halfHeight <= floor) {
      p.position.y = floor + p.halfHeight;
      if (p.launched) propImpact(p, speed);
      if (p.dead) return;
      p.velocity.y = Math.abs(p.velocity.y) > 4 ? -p.velocity.y * 0.25 : 0;
      const fr = Math.exp(-6 * dt); p.velocity.x *= fr; p.velocity.z *= fr;
      if (p.kind !== 'lamppost' && p.kind !== 'tree') { p.object.rotation.x *= fr; p.object.rotation.z *= fr; }
      else { p.object.rotation.z = Math.PI / 2 * 0.95; p.halfHeight = 0.3; p.position.y = floor + 0.3; }
      if (p.velocity.lengthSq() < 0.05) { p.velocity.set(0, 0, 0); p.resting = true; }
    }
  }
  function propImpact(p: StubProp, speed: number) {
    p.launched = false;
    if (speed < 8) return;
    const power = clamp(Math.sqrt(p.mass) * speed * 0.02, 1, 60);
    destruction.impact({ point: p.position.clone(), radius: p.radius * 1.5, power, type: 'physical', byPlayer: !p.by || side(p.by.team) === 0 });
    destruction.debris(p.position.clone(), p.surface, 8, 6);
  }

  // ---------- camera rig
  let shakeAmt = 0, shakeT = 0, shakeDur = 0, kick = 0, kickT = 0, kickDur = 0, baseFov = camera.fov;
  let cinematic: ((dt: number, c: THREE.PerspectiveCamera) => void) | null = null;
  const cam: CameraRig = {
    camera, yaw: 0, pitch: -0.12, distance: 6,
    shake(i, d = 0.4) { count('shake'); shakeAmt = Math.max(shakeT > 0 ? shakeAmt : 0, i); shakeDur = shakeT = Math.max(d, 0.01); },
    fovKick(deg, d = 0.4) { count('fovKick'); kick = deg; kickDur = kickT = Math.max(d, 0.01); },
    setDistance(d) { cam.distance = d; },
    setCinematic(fn) { cinematic = fn; },
  };
  const camDir = (out = V()) => out.set(-Math.sin(cam.yaw) * Math.cos(cam.pitch), Math.sin(cam.pitch), -Math.cos(cam.yaw) * Math.cos(cam.pitch));
  function updateCamera(dt: number) {
    if (cinematic) { cinematic(dt, camera); camera.updateMatrixWorld(); return; }
    const pivot = V(player.position.x, player.position.y + 1.6, player.position.z);
    const right = V(Math.cos(cam.yaw), 0, -Math.sin(cam.yaw));
    pivot.addScaledVector(right, 1.5);
    const d = camDir();
    let dist = cam.distance;
    const back = d.clone().negate(); const hit = world.raycast(pivot, back, dist);
    if (hit) dist = Math.max(0.5, hit.dist - 0.3);
    camera.position.copy(pivot).addScaledVector(d, -dist);
    camera.position.y = Math.max(camera.position.y, 0.3);
    camera.lookAt(camera.position.clone().add(d));
    if (shakeT > 0) {
      shakeT -= dt; const a = shakeAmt * 0.25 * Math.max(0, shakeT / shakeDur);
      camera.position.x += Math.sin(ctx.time * 91) * a; camera.position.y += Math.sin(ctx.time * 77 + 1) * a;
    }
    let fov = baseFov;
    if (kickT > 0) { kickT -= dt; fov += kick * Math.max(0, kickT / kickDur); }
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }

  // ---------- player
  const avatar = visuals.avatar ?? createDummyAvatar();
  const overrides: LocomotionOverride[] = [];
  let aim: { point: THREE.Vector3; entity: Entity | null } | null = null;
  let airJumpsUsed = 0, dodgeT = 0, faceT = 0, wasSprinting = false;
  const dodgeDir = V();
  const pbase = makeEntity({ team: 'player', name: 'Hero', kind: 'player', position: world.startPoint.clone(), object: avatar.object, radius: 0.4, height: 1.8, mass: 80, maxHealth: 100, tags: new Set(['ground']) });
  const player = Object.assign(pbase, {
    avatar, flying: false, energy: 100, maxEnergy: 100, locomotion: baseLoco(), invulnerable: false, controlEnabled: true,
    addOverride(o: LocomotionOverride) {
      overrides.push(o); overrides.sort((a, b) => b.priority - a.priority);
      return () => { const i = overrides.indexOf(o); if (i >= 0) overrides.splice(i, 1); };
    },
    moveAndCollide(dt: number) {
      const p = player.position, prevY = p.y;
      p.addScaledVector(player.velocity, dt);
      const n = V();
      if (world.collide(p, player.radius, player.height, n)) { const vn = player.velocity.dot(n); if (vn < 0) player.velocity.addScaledVector(n, -vn); }
      const floor = world.floorHeight(p.x, p.z, Math.max(prevY, p.y));
      if (p.y <= floor) {
        const speed = -player.velocity.y; p.y = floor;
        if (player.velocity.y < 0) player.velocity.y = 0;
        if (!player.onGround) { player.onGround = true; airJumpsUsed = 0; emit('player:landed', { speed, point: p.clone() }); if (speed > 3) move('land'); }
      } else if (p.y > floor + 0.05) player.onGround = false;
    },
    wishDir(out = V()) {
      if (!input.enabled || !player.controlEnabled) return out.set(0, 0, 0);
      const f = fwdOf(cam.yaw), r = V(-f.z, 0, f.x);
      out.set(0, 0, 0).addScaledVector(f, input.move.y).addScaledVector(r, input.move.x);
      return out.lengthSq() > 1 ? out.normalize() : out;
    },
    aimRay() {
      if (aim) {
        const origin = V(player.position.x, player.position.y + 1.5, player.position.z);
        return { origin, dir: aimTarget().sub(origin).normalize() };
      }
      const dir = camera.getWorldDirection(V());
      // start the ray level with the player so nothing behind the hero is hit
      const origin = camera.position.clone().addScaledVector(dir, Math.max(0, player.position.clone().setY(player.position.y + 1.5).sub(camera.position).dot(dir)));
      return { origin, dir };
    },
    aimPoint(maxDist = 150) {
      if (aim) {
        const point = aimTarget(); const { origin, dir } = player.aimRay();
        if (point.distanceTo(origin) > maxDist) return { point: origin.addScaledVector(dir, maxDist), entity: null, normal: dir.clone().negate() };
        return { point, entity: aim.entity, normal: aim.entity ? dir.negate() : V(0, 1, 0) };
      }
      const { origin, dir } = player.aimRay();
      const w = world.raycast(origin, dir, maxDist);
      const e = entities.raycast(origin, dir, w ? w.dist : maxDist, (x) => hostile('player', x.team));
      if (e) return { point: e.point, entity: e.entity, normal: dir.clone().negate() };
      let best: Entity | null = null, bestA = 0.12;
      for (const x of entities.hostiles('player', origin, maxDist)) {
        const a = dir.angleTo(center(x).sub(origin)); if (a < bestA) { bestA = a; best = x; }
      }
      if (best) return { point: center(best), entity: best, normal: dir.clone().negate() };
      if (w) return { point: w.point, entity: null, normal: w.normal };
      return { point: origin.addScaledVector(dir, maxDist), entity: null, normal: dir.negate() };
    },
    faceAim() {
      const t = player.aimPoint().point; const dx = t.x - player.position.x, dz = t.z - player.position.z;
      if (dx * dx + dz * dz > 0.01) { player.yaw = yawOf({ x: dx, z: dz }); player.object.rotation.y = player.yaw; }
      faceT = 0.6;
    },
    spendEnergy(n: number) {
      if (config.freeCasts) return true;
      if (player.energy < n) return false;
      player.energy -= n; count('energySpent', n); return true;
    },
    teleport(p: THREE.Vector3) { count('teleport'); player.position.copy(toVec(p)); player.velocity.set(0, 0, 0); player.onGround = p.y <= world.floorHeight(p.x, p.z, p.y) + 0.05; },
  }) as StubEntity & Player;
  const center = (e: Entity) => V(e.position.x, e.position.y + e.height / 2, e.position.z);
  const aimTarget = () => (aim!.entity && aim!.entity.alive ? center(aim!.entity) : aim!.point.clone());
  scene.add(player.object); list.push(player);

  const speedMul = (e: Entity) => {
    if (e.statuses.has('root') || CC.some((s) => e.statuses.has(s))) return 0;
    return Math.max(0, 1 - mag(e, 'slow', 0.4) - mag(e, 'chill', 0.3)) * (1 + mag(e, 'haste', 0.3));
  };

  function stepPlayer(dt: number) {
    player.energy = Math.min(player.maxEnergy, player.energy + config.energyRegen * dt);
    if (!player.alive) { player.deadFor += dt; if (player.deadFor >= config.respawnDelay) respawn(); return; }
    faceT -= dt;
    let driven = false;
    for (const o of [...overrides]) if (guard(`override ${o.id}`, () => o.update(dt, player))) { driven = true; break; }
    const L = player.locomotion, v = player.velocity;
    if (!driven && !player.held) {
      const wish = player.wishDir();
      const sprinting = input.down('sprint') && wish.lengthSq() > 0 && player.controlEnabled;
      if (sprinting && !wasSprinting) move('sprint');
      wasSprinting = sprinting;
      const sp = (sprinting ? L.sprintSpeed : L.runSpeed) * speedMul(player);
      if (dodgeT > 0) { dodgeT -= dt; v.x = dodgeDir.x * 16; v.z = dodgeDir.z * 16; }
      else {
        const acc = L.acceleration * (player.onGround ? 1 : L.airControl) * dt;
        const dx = wish.x * sp - v.x, dz = wish.z * sp - v.z, dl = Math.hypot(dx, dz);
        const k = dl > acc ? acc / dl : 1; v.x += dx * k; v.z += dz * k;
        if (wish.lengthSq() > 0.01 && faceT <= 0) player.yaw = yawOf(wish);
      }
      if (input.pressed('jump') && player.controlEnabled && (player.onGround || airJumpsUsed < L.airJumps)) move('jump');
      if (input.pressed('dodge') && player.controlEnabled) move('dodge');
      v.y = Math.max(-L.maxFallSpeed, v.y - L.gravity * dt);
      if (L.canHover && !player.onGround && input.down('jump') && v.y < 0) v.y = 0;
      player.moveAndCollide(dt);
      const hs = Math.hypot(v.x, v.z);
      avatar.setLocomotion(!player.onGround ? (v.y > 0 ? 'jump' : 'fall') : hs < 0.5 ? 'idle' : hs > L.runSpeed * 1.15 ? 'sprint' : hs > 3 ? 'run' : 'walk', hs);
    }
    player.object.rotation.y = player.yaw;
  }
  function respawn() {
    player.alive = true; player.health = player.maxHealth; player.energy = player.maxEnergy; player.deadFor = 0;
    player.statuses.clear(); avatar.stop(); game.state.phase = 'playing'; emit('player:respawned', {});
  }

  // ---------- base kit
  const kitMods: BaseKitModifier[] = [];
  const kitStats = baseKit();
  let heldObj: StubProp | StubEntity | null = null;
  let combo = 0, comboT = 0, meleeCd = 0;
  const recomputeKit = () => { Object.assign(kitStats, baseKit()); for (const m of kitMods) guard(`kit ${m.id}`, () => m.stats?.(kitStats)); };
  const icon = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="${d}"/></svg>`;
  const kitAbilities: AbilityDef[] = [
    { id: 'base.melee', name: 'Melee', description: 'Punch and kick combo', powerId: 'base', icon: icon('M6 12V8a2 2 0 014 0V7a2 2 0 014 0v1a2 2 0 014 0v6a6 6 0 01-6 6h-1a5 5 0 01-5-5v-3z'), kind: 'instant', cooldown: 0.3, energy: 0, range: 2.2, preferredSlot: 'primary', activate: () => { kit.perform('melee'); } },
    { id: 'base.throw', name: 'Grab / Throw', description: 'Grab an object, then throw it', powerId: 'base', icon: icon('M4 20c4-12 10-14 16-14M15 3l5 3-3 5'), kind: 'instant', cooldown: 0.3, energy: 0, preferredSlot: 'secondary', activate: () => { kit.perform('grabOrThrow'); } },
  ];
  const kit: BaseKit = {
    stats: kitStats, abilities: kitAbilities,
    addModifier(m) {
      kitMods.push(m); kitMods.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)); recomputeKit();
      return () => { const i = kitMods.indexOf(m); if (i >= 0) { kitMods.splice(i, 1); recomputeKit(); } };
    },
    held: () => heldObj,
    perform(m) {
      if (m === 'dodge') { move('dodge'); return; }
      if (m === 'grabOrThrow') { move(heldObj ? 'throw' : 'grab'); return; }
      if (meleeCd > 0 && !config.freeCasts) return;
      meleeCd = 0.3 / Math.max(0.1, kitStats.meleeSpeed);
      if (comboT <= 0) combo = 0;
      comboT = 1.2;
      const step = combo; combo = (combo + 1) % Math.max(1, kitStats.comboLength);
      const mv: BaseMove = !player.onGround ? 'airAttack' : (wasSprinting || (input.down('sprint') && Math.hypot(player.velocity.x, player.velocity.z) > 12)) && step === 0 ? 'sprintAttack' : step === kitStats.comboLength - 1 ? 'finisher' : step % 3 === 2 ? 'kick' : 'punch';
      move(mv, { step });
    },
  };

  function move(mv: BaseMove, o: MoveOpts = {}): BaseMoveEvent {
    const melee = mv === 'punch' || mv === 'kick' || mv === 'finisher' || mv === 'airAttack' || mv === 'sprintAttack';
    if (melee || mv === 'throw') player.faceAim();
    const origin = o.origin ? toVec(o.origin) : player.position.clone();
    let dir = o.dir ? toVec(o.dir).normalize() : fwdOf(player.yaw);
    if (!o.dir && (mv === 'dodge' || mv === 'sprint' || mv === 'jump')) { const w = player.wishDir(); if (w.lengthSq() > 0) dir = w.normalize(); }
    if (!o.dir && mv === 'throw') dir = player.aimPoint().point.sub(center(player)).normalize();
    const step = o.step ?? 0;
    const base = MOVE_DMG[mv] ?? 0;
    const mult = mv === 'throw' ? kitStats.throwDamage : kitStats.meleeDamage;
    const e: BaseMoveEvent = {
      move: mv, step, origin, dir, targets: [], cancelled: false, prop: o.prop,
      damage: { amount: base * mult * powerScale(player.level), type: mv === 'throw' ? 'physical' : kitStats.meleeType, source: player, abilityId: mv === 'throw' ? 'base.throw' : `base.${mv}`, tags: [mv === 'throw' ? 'thrown' : 'melee', mv], ...o.damage },
    };
    let grabEnt: StubEntity | null = null;
    if (melee) {
      const flat = V(dir.x, 0, dir.z).normalize();
      e.targets = o.targets ?? (o.target ? [o.target] : entities.hostiles('player', center(player), kitStats.meleeRange).filter((t) => {
        const to = V(t.position.x - origin.x, 0, t.position.z - origin.z); const d = to.length();
        return d < t.radius + 0.5 || flat.angleTo(to) <= kitStats.meleeArc + Math.atan2(t.radius, d);
      }));
    } else if (mv === 'grab') {
      if (!e.prop && !o.target) e.prop = props.query(center(player), kitStats.grabRange, kitStats.maxLiftMass).find((p) => !p.held);
      if (!e.prop && (o.target || kitStats.canGrabEnemies)) grabEnt = (o.target ?? entities.hostiles('player', center(player), kitStats.grabRange).find((t) => t.mass <= kitStats.maxGrabEnemyMass) ?? null) as StubEntity | null;
      if (grabEnt) e.targets = [grabEnt];
    } else if (mv === 'throw') {
      if (!e.prop && isProp(heldObj)) e.prop = heldObj;
      else if (!e.prop && heldObj) { grabEnt = heldObj as StubEntity; e.targets = [grabEnt]; }
    }
    count('move'); count(`move:${mv}`); record('move', mv);
    for (const m of [...kitMods]) guard(`kit.before ${m.id}`, () => m.before?.(e));
    if (!e.cancelled) {
      let anim: HeroAnim | null = null;
      for (const m of kitMods) { anim = m.anim?.(mv, step) ?? null; if (anim) break; }
      anim ??= mv === 'punch' && step % 2 ? 'punchAlt' : MOVE_ANIM[mv];
      if (melee) {
        avatar.play(anim, { duration: 0.35 / Math.max(0.1, kitStats.meleeSpeed) });
        const kb = (mv === 'finisher' || mv === 'sprintAttack' ? 9 : 3) * kitStats.meleeKnockback;
        for (const t of e.targets) combat.damage(t, { ...e.damage, point: e.damage.point ?? center(t), knockback: e.damage.knockback ?? V(dir.x * kb, mv === 'finisher' ? 3 : 0, dir.z * kb) });
        if (kitStats.meleeDestruction > 0) destruction.impact({ point: origin.clone().addScaledVector(dir, kitStats.meleeRange * 0.7).setY(origin.y + 1), radius: kitStats.meleeRange, power: kitStats.meleeDestruction, type: e.damage.type, dir: dir.clone(), byPlayer: true });
      } else if (mv === 'grab') {
        const g = (e.prop as StubProp | undefined) ?? grabEnt;
        if (g) { if (heldObj) heldObj.setHeld(false); heldObj = g; g.setHeld(true, player); avatar.play(anim, { duration: 0.4 }); carry(); }
      } else if (mv === 'throw') {
        const vel = dir.clone().multiplyScalar(24 * kitStats.throwSpeed); vel.y += 2;
        if (e.prop) { avatar.play(anim, { duration: 0.4 }); e.prop.launch(vel, player, e.damage); }
        else if (grabEnt) { avatar.play(anim, { duration: 0.4 }); grabEnt.setHeld(false); grabEnt.applyImpulse(vel); thrown.set(grabEnt, e.damage); }
        heldObj = null;
      } else if (mv === 'jump') {
        if (!player.onGround) airJumpsUsed++;
        player.velocity.y = player.locomotion.jumpSpeed; player.onGround = false;
      } else if (mv === 'dodge') {
        dodgeDir.set(dir.x, 0, dir.z).normalize(); dodgeT = 0.25; avatar.play(anim, { duration: 0.3 });
      } else if (mv === 'land') avatar.play(anim, { duration: 0.25 });
    }
    for (const m of [...kitMods]) guard(`kit.after ${m.id}`, () => m.after?.(e));
    return e;
  }
  const thrown = new Map<StubEntity, DamageInfo>();
  function carry() {
    if (!heldObj) return;
    if (!heldObj.held) { heldObj = null; return; }
    const f = fwdOf(player.yaw);
    const up = isProp(heldObj) ? heldObj.halfHeight : 0;
    heldObj.position.copy(player.position).addScaledVector(f, 0.3); heldObj.position.y += player.height + 0.3 + up;
  }

  // ---------- powers
  const defs = new Map<PowerId, PowerDef>();
  const synergies: SynergyDef[] = [];
  let owned: PowerId[] = [];
  let ranks: Record<string, number> = {};
  let nodeOwner = new Map<string, { def: PowerDef; node: TalentNode }>();
  type RT = { rt: PowerRuntime; tasks: Set<{ fn: (dt: number, t: number) => boolean | void; t: number }>; cleanup: (() => void)[]; disposed: boolean };
  const runtimes = new Map<string, RT>();
  const cooldowns = new Map<string, { left: number; max: number }>();
  const active = new Map<string, { def: AbilityDef; rt: PowerRuntime; t: number; auto?: number }>();
  const equipped = new Map<SlotId, string | null>();
  const manualSlots = new Set<SlotId>();

  const ownerOf = (nodeId: string): PowerId | undefined => {
    const n = nodeOwner.get(nodeId); if (n) return n.def.id;
    const pre = nodeId.split(/[.:/]/)[0] as PowerId;
    return POWER_IDS.includes(pre) ? pre : undefined;
  };
  const invested = (id: PowerId) => { let s = 0; for (const k in ranks) if (ownerOf(k) === id) s += ranks[k]; return s; };
  const masteryOf = (id: PowerId) => clamp(invested(id) / TREE_COST, 0, 1);
  const activeSynergies = () => synergies.filter((s) => s.powers.every((p) => owned.includes(p) && invested(p) >= (s.requiresPoints ?? 5)));

  function makeRuntime(powerId: PowerId | 'synergy', inv: number, mastery: number): RT {
    const r: RT = { tasks: new Set(), cleanup: [], disposed: false, rt: null as any };
    r.rt = {
      ctx, player, powerId, invested: inv, mastery, state: {},
      rank: (id) => ranks[id] ?? 0, has: (id) => (ranks[id] ?? 0) > 0,
      dmg: (b) => b * powerScale(player.level),
      run(fn) { const t = { fn, t: 0 }; if (!r.disposed) r.tasks.add(t); return () => { r.tasks.delete(t); }; },
      after(sec, fn) { return r.rt.run((_dt, t) => { if (t >= sec) { fn(); return false; } }); },
      onDispose(fn) { if (r.disposed) fn(); else r.cleanup.push(fn); },
    };
    return r;
  }
  function disposeRuntimes() {
    for (const id of [...active.keys()]) release(id);
    for (const [id, r] of runtimes) {
      r.disposed = true; r.tasks.clear(); count('dispose');
      for (const fn of r.cleanup.reverse()) guard(`dispose ${id}`, fn);
    }
    runtimes.clear();
  }
  let baseRt: RT | null = null;
  const rtFor = (a: AbilityDef): PowerRuntime => {
    if (a.powerId === 'synergy') { const s = synergies.find((s) => s.ability?.id === a.id); const r = s && runtimes.get(s.id); if (r) return r.rt; }
    const r = runtimes.get(a.powerId); if (r) return r.rt;
    baseRt ??= makeRuntime(a.powerId === 'base' ? ('base' as any) : a.powerId, 0, 0);
    return baseRt.rt;
  };

  function unlocked(): AbilityDef[] {
    const out = [...kitAbilities];
    for (const id of owned) {
      const d = defs.get(id); if (!d) continue;
      for (const a of d.abilities) {
        const granters = d.talents.filter((t) => t.grants === a.id);
        if (a.id === d.baseAbility || !granters.length || granters.some((t) => ranks[t.id] > 0)) out.push(a);
      }
    }
    for (const s of activeSynergies()) if (s.ability) out.push(s.ability);
    return out;
  }
  function findAbility(id: string): AbilityDef | undefined {
    const u = unlocked().find((a) => a.id === id); if (u) return u;
    for (const d of defs.values()) { const a = d.abilities.find((a) => a.id === id); if (a) return a; }
    return synergies.find((s) => s.ability?.id === id)?.ability;
  }
  function autoEquip() {
    const abil = unlocked(); const used = new Set<string>();
    for (const s of SLOTS) {
      const id = equipped.get(s);
      if (manualSlots.has(s) && (id === null || abil.some((a) => a.id === id))) { if (id) used.add(id); } else { equipped.set(s, null); manualSlots.delete(s); }
    }
    const free = (s: SlotId) => !equipped.get(s) && !manualSlots.has(s);
    const put = (s: SlotId, a: AbilityDef) => { equipped.set(s, a.id); used.add(a.id); };
    const powered = abil.filter((a) => a.powerId !== 'base');
    for (const a of powered) if (!used.has(a.id) && a.preferredSlot && free(a.preferredSlot)) put(a.preferredSlot, a);
    const bar: SlotId[] = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6'];
    for (const a of powered) {
      if (used.has(a.id)) continue;
      const order: SlotId[] = a.powerId === 'synergy' ? ['synergy1', 'synergy2', ...bar] : ['primary', ...bar];
      const s = order.find(free); if (s) put(s, a);
    }
    for (const a of kitAbilities) {
      if (used.has(a.id)) continue;
      const s = [a.preferredSlot!, ...[...bar].reverse()].find(free); if (s) put(s, a);
    }
  }

  function rebuild() {
    disposeRuntimes();
    Object.assign(player.locomotion, baseLoco());
    for (const id of owned) {
      const d = defs.get(id); if (!d) continue;
      const r = makeRuntime(id, invested(id), masteryOf(id)); runtimes.set(id, r);
      count('install'); guard(`install ${id}`, () => d.install(r.rt));
    }
    for (const s of activeSynergies()) {
      const inv = s.powers.reduce((a, p) => a + invested(p), 0);
      const m = s.powers.reduce((a, p) => a + masteryOf(p), 0) / s.powers.length;
      const r = makeRuntime('synergy', inv, m); runtimes.set(s.id, r);
      count('install'); guard(`install ${s.id}`, () => s.install?.(r.rt));
    }
    const first = defs.get(owned[0]);
    avatar.setAura(first?.id ?? null, first?.color ?? 0xffffff, first ? masteryOf(first.id) : 0);
    game.state.talentPoints = Math.max(0, game.state.level - Object.values(ranks).reduce((a, b) => a + b, 0));
    autoEquip();
    emit('loadout:changed', {});
  }

  function startCooldown(a: AbilityDef) {
    const cd = a.id === 'base.melee' ? a.cooldown / Math.max(0.1, kitStats.meleeSpeed) : a.cooldown;
    if (cd > 0) cooldowns.set(a.id, { left: cd, max: cd });
  }
  const canUse = (a: AbilityDef) => player.alive && !player.statuses.has('stun') && !player.statuses.has('freeze') && (config.freeCasts || (!cooldowns.has(a.id) && player.energy >= (a.energy || 0)));

  /** Press an ability. Works for any known ability id, even if locked. */
  function press(id: string): boolean {
    const a = findAbility(id);
    if (!a) { record('warn', `unknown ability ${id}`); count('unknownAbility'); return false; }
    const cur = active.get(id);
    if (cur) { if (a.kind === 'toggle') { endActive(id); return true; } return false; }
    if (!canUse(a)) { count('castRefused'); return false; }
    const rt = rtFor(a);
    if (a.powerId !== 'base') player.faceAim();
    const res = guard(`activate ${id}`, () => a.activate(ctx, rt) !== false);
    if (!res) { count('castRefused'); record('refused', id); return false; }
    if (a.energy) player.spendEnergy(a.energy);
    count('cast'); count(`cast:${id}`);
    if (a.anim) avatar.play(a.anim, a.kind === 'hold' || a.kind === 'charge' ? { hold: true } : undefined);
    if (a.kind === 'instant' || !a.kind) startCooldown(a); else active.set(id, { def: a, rt, t: 0 });
    emit('ability:cast', { abilityId: id, powerId: a.powerId, point: player.aimPoint(a.range || 150).point });
    return true;
  }
  function endActive(id: string) {
    const cur = active.get(id); if (!cur) return false;
    active.delete(id);
    if (cur.def.anim) avatar.stop(cur.def.anim);
    guard(`release ${id}`, () => cur.def.release?.(ctx, cur.rt, cur.t));
    count('release'); startCooldown(cur.def);
    return true;
  }
  /** Release a held/charging ability. Toggles stay on (press again to turn off). */
  events.onAny('ability:end', (e: { abilityId: string }) => { endActive(e.abilityId); });
  function release(id: string): boolean {
    const cur = active.get(id); if (!cur || cur.def.kind === 'toggle') return false;
    return endActive(id);
  }
  /** Fire an ability. hold/charge auto-release after holdSec (default 1s); toggles turn off after holdSec only if given. */
  function cast(id: string, holdSec?: number): boolean {
    const ok = press(id); const cur = active.get(id);
    if (ok && cur) cur.auto = holdSec ?? (cur.def.kind === 'toggle' ? undefined : config.defaultHold);
    return ok;
  }

  const powers: PowerSystem = {
    defs, synergies,
    owned: () => [...owned],
    grant(id) { if (!owned.includes(id)) { owned.push(id); emit('power:chosen', { powerId: id }); rebuild(); } },
    rank: (id) => ranks[id] ?? 0,
    invested,
    canLearn(id) {
      const n = nodeOwner.get(id); if (!n || !owned.includes(n.def.id)) return false;
      if ((ranks[id] ?? 0) >= (n.node.maxRank || 1) || game.state.talentPoints <= 0) return false;
      if (invested(n.def.id) < (n.node.requiresPoints ?? 0)) return false;
      return (n.node.requires ?? []).every((r) => ranks[r] > 0);
    },
    learn(id) {
      if (!powers.canLearn(id)) return false;
      ranks[id] = (ranks[id] ?? 0) + 1; rebuild();
      emit('talent:changed', { powerId: nodeOwner.get(id)!.def.id, nodeId: id, rank: ranks[id] });
      return true;
    },
    respec() { ranks = {}; rebuild(); },
    unlockedAbilities: unlocked, activeSynergies,
    slots: () => SLOTS.map((slot): SlotState => {
      const id = equipped.get(slot); const ability = id ? findAbility(id) ?? null : null; const cd = id ? cooldowns.get(id) : undefined;
      return { slot, ability, cooldown: cd?.left ?? 0, cooldownMax: cd?.max ?? ability?.cooldown ?? 0, active: !!id && active.has(id), usable: !!ability && (active.has(ability.id) || canUse(ability)) };
    }),
    equip(slot, id) {
      for (const [s, v] of equipped) if (id && v === id) equipped.set(s, equipped.get(slot) ?? null);
      equipped.set(slot, id); manualSlots.add(slot); emit('loadout:changed', {});
    },
    runtime: (id) => runtimes.get(id)?.rt ?? null,
  };

  function setPack(pack: PowerPack | null | undefined) {
    disposeRuntimes();
    defs.clear(); synergies.length = 0; nodeOwner = new Map();
    for (const d of pack?.powers ?? []) { defs.set(d.id, d); for (const node of d.talents) nodeOwner.set(node.id, { def: d, node }); }
    synergies.push(...(pack?.synergies ?? []));
    if (owned.length) rebuild();
  }
  function setLevel(level: number) {
    const lv = clamp(Math.round(level), 1, MAX_LEVEL);
    game.state.level = lv; player.level = lv;
    player.maxHealth = player.health = 100 * powerScale(lv);
  }
  /** Install a loadout. Ranks are applied as given (no prerequisite or budget checks). */
  function setLoadout(ids: PowerId[], r: Record<string, number> = {}, level: number = game.state.level) {
    owned = [...new Set(ids)];
    ranks = {}; for (const k in r ?? {}) if (r[k] > 0) ranks[k] = r[k];
    setLevel(level); cooldowns.clear(); manualSlots.clear(); player.energy = player.maxEnergy;
    rebuild();
  }
  /** Build a rank map spending `points` in each tree, respecting prerequisites. Unknown powers get a placeholder entry. */
  function autoRanks(ids: PowerId[], points: number | ((id: PowerId) => number) = TREE_COST): Record<string, number> {
    const out: Record<string, number> = {};
    for (const id of ids) {
      const budget = Math.round(typeof points === 'function' ? points(id) : points);
      const d = defs.get(id);
      if (!d) { if (budget > 0) out[`${id}.__stub`] = budget; continue; }
      const nodes = [...d.talents].sort((a, b) => a.tier - b.tier || a.col - b.col);
      let spent = 0, progress = true;
      while (spent < budget && progress) {
        progress = false;
        for (const n of nodes) {
          if (spent >= budget) break;
          if ((out[n.id] ?? 0) >= (n.maxRank || 1) || spent < (n.requiresPoints ?? 0) || !(n.requires ?? []).every((q) => out[q] > 0)) continue;
          out[n.id] = (out[n.id] ?? 0) + 1; spent++; progress = true; break;
        }
      }
    }
    return out;
  }

  // ---------- monsters, game
  const catalog: MonsterInfo[] = [{ kind: 'dummy', name: 'Gamma Brute', description: 'Training brute', tier: 1, minLevel: 1, maxLevel: 60, weaknesses: [], resistances: [], tags: ['ground'], xp: 10 }];
  function spawnMonster(p: VecLike, o: MonsterOpts = {}): StubEntity {
    const level = o.level ?? game.state.level;
    const sc = o.scale ?? (o.boss ? 3 : o.elite ? 1.4 : 1);
    const hp = o.maxHealth ?? o.health ?? 40 * powerScale(level) * (o.boss ? 30 : o.elite ? 4 : 1);
    const tags = new Set(o.tags ?? [o.flying ? 'flying' : 'ground']);
    if (o.elite) tags.add('elite'); if (o.boss) { tags.add('boss'); tags.add('huge'); } if (o.flying) tags.add('flying');
    const pos = toVec(p);
    if (tags.has('flying') && pos.y === 0) pos.y = 6;
    const e = makeEntity({ ...o, position: pos, level, maxHealth: hp, health: o.health ?? hp, radius: o.radius ?? 0.9 * sc, height: o.height ?? 2.6 * sc, mass: o.mass ?? 250 * sc * sc, tags, opts: { ...o }, name: o.name ?? o.kind ?? 'Brute', resist: { ...o.resist } });
    e.yaw = o.yaw ?? yawOf({ x: player.position.x - pos.x, z: player.position.z - pos.z });
    e.object.rotation.y = e.yaw;
    const vis = visuals.monster?.(e); if (vis) e.object.add(vis);
    entities.add(e);
    if (o.boss) emit('boss:spawned', { entity: e });
    return e;
  }
  const monsters: MonsterSystem = {
    catalog, ambientSpawning: false,
    spawn: (kind, p, o) => spawnMonster(p, { kind, level: o?.level, elite: o?.elite, group: o?.group, aggro: o?.alert }),
    spawnGroup(p, level, budget, o) {
      const n = Math.max(1, Math.round(budget));
      return Array.from({ length: n }, (_, i) => spawnMonster(V(p.x + Math.cos(i * 2.4) * (2 + i), p.y, p.z + Math.sin(i * 2.4) * (2 + i)), { level, group: o?.group, kind: o?.kinds?.[i % o.kinds.length], aggro: o?.alert }));
    },
    spawnBoss: (p, level, kind) => spawnMonster(p, { level, kind: kind ?? 'boss', boss: true }),
    alive: (g) => list.filter((e) => e.team === 'monster' && e.alive && (!g || (e as StubEntity).opts?.group === g)),
    despawn(g) { for (const e of [...list] as StubEntity[]) if (e !== (player as Entity) && (!g || e.opts?.group === g)) entities.remove(e); },
    convert(e, duration) { const t = e.team; e.team = 'ally'; timers.push({ at: ctx.time + duration, fn: () => { e.team = t; } }); },
  };
  const game: GameSystem = {
    state: { phase: 'playing', level: 1, xp: 0, xpToNext: 100, talentPoints: 1, pendingPicks: 0, cityHealth: 1, kills: 0, objectives: [], stats: {} },
    addXp(n, reason) {
      game.state.xp += n; count('xp', n); emit('xp:gained', { amount: n, reason });
      while (game.state.xp >= game.state.xpToNext && game.state.level < MAX_LEVEL) { game.state.xp -= game.state.xpToNext; setLevel(game.state.level + 1); game.state.talentPoints++; emit('level:up', { level: game.state.level }); }
    },
    setPhase(p: GamePhase) { game.state.phase = p; emit('game:phase', { phase: p }); },
    offerPowers: () => [...defs.keys()].filter((id) => !owned.includes(id)).slice(0, 4),
    choosePower: (id) => powers.grant(id),
    save() {}, load: () => false,
  };

  function tickStatuses(e: Entity, dt: number) {
    if (!e.statuses.size) return;
    const acc = (dotAcc.get(e) ?? 0) + dt; const tick = acc >= 0.5; dotAcc.set(e, tick ? acc - 0.5 : acc);
    for (const s of [...e.statuses.values()]) {
      if (tick && s.magnitude > 0) {
        if (s.id === 'burn' || s.id === 'irradiated') combat.damage(e, { amount: s.magnitude * 0.5, type: s.id === 'burn' ? 'fire' : 'radiation', source: s.source, powerId: s.powerId, tags: ['dot', s.id] });
        else if (s.id === 'regen') e.heal(s.magnitude * 0.5);
      }
      if (!e.alive) return;
      s.duration -= dt;
      if (s.duration <= 0 && e.statuses.get(s.id) === s) e.removeStatus(s.id);
    }
  }
  const ai = new Map<number, { goal: THREE.Vector3; wait: number; atk: number }>();
  function stepMonster(e: StubEntity, dt: number) {
    e.hitFlash = Math.max(0, e.hitFlash - dt * 6);
    if (!e.held) {
      let st = ai.get(e.id); if (!st) ai.set(e.id, (st = { goal: e.home.clone(), wait: rand() * 2, atk: 1 }));
      const mul = speedMul(e); const v = e.velocity; const flying = e.tags.has('flying');
      let wx = 0, wz = 0, sp = 0;
      const toP = V(player.position.x - e.position.x, 0, player.position.z - e.position.z); const dP = toP.length();
      if (e.statuses.has('fear')) { wx = -toP.x / (dP || 1); wz = -toP.z / (dP || 1); sp = 4; }
      else if (e.opts.aggro && player.alive) {
        if (dP > e.radius + 1.2) { wx = toP.x / dP; wz = toP.z / dP; sp = 4; }
        else if ((st.atk -= dt) <= 0 && mul > 0) { st.atk = 1.5; combat.damage(player, { amount: 6 * powerScale(e.level), type: 'physical', source: e, tags: ['melee'] }); }
      } else if (e.opts.wander) {
        st.wait -= dt;
        const to = V(st.goal.x - e.position.x, 0, st.goal.z - e.position.z); const d = to.length();
        if (st.wait <= 0) { const a = rand() * 6.283, r = 2 + rand() * 5; st.goal.set(e.home.x + Math.cos(a) * r, 0, e.home.z + Math.sin(a) * r); st.wait = 4 + rand() * 4; }
        else if (d > 0.5) { wx = to.x / d; wz = to.z / d; sp = 1.8; }
      }
      sp *= mul;
      const grounded = flying ? !thrown.has(e) : e.onGround;
      if (grounded) { const k = 1 - Math.exp(-(sp > 0 ? 8 : 5) * dt); v.x += (wx * sp - v.x) * k; v.z += (wz * sp - v.z) * k; }
      if (sp > 0) e.yaw = yawOf({ x: wx, z: wz });
      const floor = world.floorHeight(e.position.x, e.position.z, e.position.y);
      if (e.statuses.has('lift')) { v.y = (floor + 3 - e.position.y) * 4; e.onGround = false; }
      else if (flying && !thrown.has(e)) v.y = (Math.max(e.home.y, 4) - e.position.y) * 2;
      else v.y -= 22 * dt;
      e.position.addScaledVector(v, dt);
      world.collide(e.position, e.radius, e.height);
      if (e.position.y <= floor) {
        e.position.y = floor; if (v.y < 0) v.y = 0; e.onGround = true;
        const th = thrown.get(e); if (th) { thrown.delete(e); combat.damage(e, th); }
      } else if (e.position.y > floor + 0.1) e.onGround = false;
      e.object.rotation.y = e.yaw;
    }
    e.animate?.(dt, ctx.time);
  }

  // ---------- step
  let updateFx = opts.updateFx;
  const slotHeld = new Map<SlotId, string>();
  function step(dt = 1 / 60) {
    ctx.dt = dt; ctx.time += dt;
    render.uniforms.time.value = ctx.time;
    comboT -= dt; meleeCd -= dt;
    if (timers.length) { const due = timers.filter((t) => t.at <= ctx.time); if (due.length) { timers = timers.filter((t) => t.at > ctx.time); for (const t of due) guard('timer', t.fn); } }
    for (const [id, c] of cooldowns) { c.left -= dt; if (c.left <= 0) cooldowns.delete(id); }
    for (const s of SLOTS) {
      if (input.pressed(s) && player.controlEnabled) { const id = equipped.get(s); if (id && press(id)) slotHeld.set(s, id); }
      const h = slotHeld.get(s); if (h && !input.down(s)) { slotHeld.delete(s); release(h); }
    }
    if (input.pressed('interact') && player.controlEnabled) kit.perform('grabOrThrow');
    stepPlayer(dt);
    carry();
    for (const [id, a] of [...active]) {
      a.t += dt;
      guard(`sustain ${id}`, () => a.def.sustain?.(ctx, a.rt, dt, a.t));
      if ((a.auto !== undefined && a.t >= a.auto - 1e-9) || (a.def.maxDuration && a.t >= a.def.maxDuration)) endActive(id);
    }
    for (const r of [...runtimes.values(), ...(baseRt ? [baseRt] : [])]) {
      for (const t of [...r.tasks]) {
        if (r.disposed || !r.tasks.has(t)) continue;
        t.t += dt;
        const keep = guard(`run ${r.rt.powerId}`, () => t.fn(dt, t.t) !== false);
        if (!keep) r.tasks.delete(t);
      }
    }
    for (const e of [...list] as StubEntity[]) {
      tickStatuses(e, dt);
      if (e !== (player as Entity) && e.alive && e.opts) stepMonster(e, dt);
    }
    for (let i = corpses.length - 1; i >= 0; i--) {
      const c = corpses[i]; c.deadFor += dt; c.hitFlash = Math.max(0, c.hitFlash - dt * 6);
      c.animate?.(dt, ctx.time);
      if (c.deadFor > config.corpseTime) { c.object?.removeFromParent(); corpses.splice(i, 1); ai.delete(c.id); dotAcc.delete(c); }
    }
    for (const p of [...propList]) stepProp(p, dt);
    avatar.update(dt);
    if (updateFx) guard('updateFx', () => updateFx!(ctx, dt));
    updateCamera(dt);
    pressed.clear(); released.clear();
  }

  function setAim(p: VecLike | Entity | null, entity?: Entity | null) {
    if (!p && !entity) { aim = null; return; }
    if (p && (p as Entity).statuses) { entity = p as Entity; p = null; }
    aim = { entity: entity ?? null, point: p ? toVec(p as VecLike) : center(entity!) };
  }
  function resetCooldowns() { cooldowns.clear(); meleeCd = 0; player.energy = player.maxEnergy; }
  function resetStats() { for (const k in stats) delete stats[k]; seedStats(); log.length = 0; errors.length = 0; }
  /** Remove spawned entities and props, end active abilities, reset cooldowns, aim and the player. Keeps the loadout and stats. */
  function clear() {
    for (const id of [...active.keys()]) endActive(id);
    heldObj = null; thrown.clear(); ai.clear(); dotAcc.clear(); slotHeld.clear();
    for (const e of [...list]) if (e !== player) entities.remove(e);
    for (const c of corpses) c.object?.removeFromParent(); corpses.length = 0;
    for (const p of [...propList]) props.remove(p);
    resetCooldowns(); aim = null; input.clear(); combo = 0; dodgeT = 0;
    player.statuses.clear(); player.held = false; player.alive = true; player.health = player.maxHealth; player.deadFor = 0; game.state.phase = 'playing';
    player.teleport(world.startPoint); player.yaw = 0; player.object.rotation.y = 0; cam.yaw = 0; cam.pitch = -0.12;
    avatar.stop(); updateCamera(0);
  }

  Object.assign(ctx, {
    THREE, scene, camera, quality, time: 0, dt: 0,
    params: new URLSearchParams(opts.params ?? (typeof location !== 'undefined' ? location.search : '')),
    uiRoot: opts.uiRoot ?? (typeof document !== 'undefined' ? document.body : dummyElement()),
    events, input, render, cam, audio, world, entities, combat, destruction, props,
    city: { alarm() { count('alarm'); }, civiliansNear: (p: THREE.Vector3, r: number) => entities.query(p, r, (e) => e.team === 'civilian'), density: 0, clear() {} },
    player, kit, powers, monsters, game, rand,
  } satisfies GameContext);
  autoEquip(); updateCamera(0);
  if (opts.pack) setPack(opts.pack);

  return {
    ctx, step, stats, log, errors, config, input, colliders, visuals,
    advance(sec: number, dt = 1 / 60) { const n = Math.max(1, Math.round(sec / dt)); for (let i = 0; i < n; i++) step(dt); },
    spawnMonster,
    spawnProp: (kind: string, p: VecLike, o?: { size?: number; yaw?: number }) => makeProp(kind, p, o?.size, undefined, o?.yaw ?? 0),
    props: () => propList as readonly StubProp[],
    monsters: () => list.filter((e) => e !== player) as StubEntity[],
    clear, resetStats, resetCooldowns, respawn,
    setPack, setLoadout, setLevel, autoRanks,
    ranks: () => ({ ...ranks }),
    setRank(nodeId: string, rank: number) { if (rank > 0) ranks[nodeId] = rank; else delete ranks[nodeId]; rebuild(); },
    cast, press, release,
    /** Force-end any active ability, toggles included. */
    stop: endActive,
    isActive: (id: string) => active.has(id),
    cooldown: (id: string) => cooldowns.get(id)?.left ?? 0,
    findAbility,
    runtime: (id: string) => runtimes.get(id)?.rt ?? null,
    runtimes: () => [...runtimes.values()].map((r) => r.rt),
    move, setAim,
    setUpdateFx(fn?: (ctx: GameContext, dt: number) => void) { updateFx = fn; },
    addCollider(min: VecLike, max: VecLike, surface: SurfaceKind = 'concrete') { const c = { min: toVec(min), max: toVec(max), surface }; colliders.push(c); return c; },
    setBaseFov(f: number) { baseFov = f; },
    updateCamera: () => updateCamera(0),
    /** Number of live hooks, useful for leak checks after dispose. */
    hooks: () => ({
      modifiers: modifiers.size, kitModifiers: kitMods.length, overrides: overrides.length, destructionHandlers: handlers.size - 1,
      listeners: [...listeners.values()].reduce((a, s) => a + s.size, 0),
      tasks: [...runtimes.values()].reduce((a, r) => a + r.tasks.size, 0), lights: activeLights.size, audioLoops: loops.size,
    }),
    dispose() { disposeRuntimes(); owned = []; ranks = {}; },
  };
}
export type Stubs = ReturnType<typeof createStubs>;
