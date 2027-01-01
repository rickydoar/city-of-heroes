// Service stubs for the powers-e harness. Runs without WebGL or DOM when no `visuals` are given.
import * as THREE from 'three';
import {
  powerScale, TREE_COST, MAX_LEVEL,
  type AbilityDef, type Action, type AreaDamage, type BaseKit, type BaseKitModifier, type BaseKitStats, type BaseMove,
  type BaseMoveEvent, type DamageInfo, type DamageType, type DestroyKind, type DestructionHandler, type Entity,
  type EventBus, type GameContext, type GameEvents, type GamePhase, type GameState, type HeroAnim, type HeroAvatar,
  type HeroSocket, type ImpactInfo, type LocomotionOverride, type LocomotionParams, type MonsterInfo, type Player,
  type PowerDef, type PowerId, type PowerPack, type PowerRuntime, type Prop, type Quality, type RayHit, type SlotId,
  type SlotState, type SpawnOpts, type StatusEffect, type StatusId, type SurfaceKind, type SynergyDef, type TalentNode,
  type Team, type Vec3,
} from '@/contracts';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const UP = V(0, 1, 0);

export const SLOTS: SlotId[] = ['primary', 'secondary', 'slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'synergy1', 'synergy2', 'utility'];
export const BASE_LOCOMOTION: LocomotionParams = {
  runSpeed: 7, sprintSpeed: 13, jumpSpeed: 9, airJumps: 0, gravity: 24, airControl: 0.5, acceleration: 60, maxFallSpeed: 55,
  noFallDamage: false, canHover: false,
};
export const BASE_KIT: BaseKitStats = {
  meleeDamage: 1, meleeRange: 2.2, meleeArc: 1.0, meleeKnockback: 1, meleeSpeed: 1, meleeType: 'physical', meleeDestruction: 0,
  comboLength: 4, maxLiftMass: 60, grabRange: 2.5, throwSpeed: 1, throwDamage: 1, canGrabEnemies: false, maxGrabEnemyMass: 200,
};

export interface Building { minX: number; maxX: number; minZ: number; maxZ: number; h: number; surface: SurfaceKind; seed: number }
/** Open area is x in -22..22, z in -80..30; collision buildings sit outside it. */
export const STREET = { roadHalf: 22, half: 22, minZ: -80, maxZ: 30 };
export const BUILDINGS: Building[] = (() => {
  const out: Building[] = [];
  const hs = [[16, 24, 13, 34, 20, 28, 15], [22, 14, 30, 18, 26, 13, 36]];
  const surfaces: SurfaceKind[] = ['brick', 'concrete', 'glass', 'wood'];
  [-1, 1].forEach((side, s) => {
    let z = 45;
    hs[s].forEach((h, i) => {
      const len = 14 + ((i * 7 + s * 3) % 6);
      const depth = 16;
      const x0 = side * STREET.half, x1 = side * (STREET.half + depth);
      out.push({ minX: Math.min(x0, x1), maxX: Math.max(x0, x1), minZ: z - len, maxZ: z, h, surface: surfaces[(i + s * 2) % 4], seed: i + s * 10 });
      z -= len + (i === 2 ? 14 : 0.01);
    });
  });
  return out;
})();

export type Category = 'damage' | 'heal' | 'status' | 'impact' | 'debris' | 'destroyed' | 'propSpawn' | 'propLaunch' | 'propHeld'
  | 'propDamage' | 'propRemove' | 'fx' | 'light' | 'sound' | 'override' | 'overrideDrive' | 'kitModifier' | 'kitBefore' | 'kitAfter'
  | 'combatModifier' | 'combatModifierHit' | 'cast' | 'release' | 'impulse' | 'held' | 'teleport' | 'anim' | 'avatar' | 'convert'
  | 'spawn' | 'kill' | 'move' | 'camera' | 'weather' | 'alarm' | 'energy' | 'event' | 'run';
export interface LogEntry { t: number; cat: Category; key: string; value: number; data?: any }

export interface HeroRig {
  root: THREE.Group; body: THREE.Group; hips: THREE.Group; torso: THREE.Group; head: THREE.Group;
  armL: THREE.Group; armR: THREE.Group; foreL: THREE.Group; foreR: THREE.Group;
  legL: THREE.Group; legR: THREE.Group; shinL: THREE.Group; shinR: THREE.Group;
  sockets: Record<HeroSocket, THREE.Object3D>;
}
export interface LightHandle { position: Vec3; intensity: number; color: THREE.Color; range: number; age: number; duration: number; alive: boolean; release(): void }
export interface FxState {
  flashColor: THREE.Color; flash: number; tintColor: THREE.Color; tint: number; desat: number; chroma: number; speed: number;
  wave: { point: Vec3; t: number; strength: number; radius: number };
}
export interface Visuals {
  renderer: THREE.WebGLRenderer;
  uiRoot: HTMLElement;
  dressHero(rig: HeroRig): { tick?(dt: number, loco: HeroAnim, speed: number, action: HeroAnim | null, weight: number): void; setOpacity(o: number): void; flash(c: THREE.ColorRepresentation, s: number): void; setAura(c: THREE.ColorRepresentation, i: number): void; setForm(f: 'civilian' | 'hero'): void };
  dressMonster(e: Entity): void;
  dressProp(p: Prop): void;
  animate?(e: Entity, dt: number, t: number): void;
  undress?(o: THREE.Object3D): void;
  hit?(e: Entity, info: DamageInfo): void;
  impact?(i: ImpactInfo): void;
  debris?(p: Vec3, kind: SurfaceKind, amount: number, speed: number, dir?: Vec3): void;
  sound?(name: string, volume: number, pitch: number): void;
  setTimeOfDay?(h: number): void;
  setWeather?(w: { fog?: number; overcast?: number; storm?: number; tint?: THREE.ColorRepresentation }): void;
  update(dt: number, stub: Stub): void;
  reset?(): void;
}

export interface StubOpts {
  pack?: PowerPack;
  visuals?: Visuals;
  scene?: THREE.Scene;
  camera?: THREE.PerspectiveCamera;
  quality?: Quality;
  params?: URLSearchParams;
  seed?: number;
  level?: number;
  ai?: boolean;
  /** Rethrow errors from power code. Default: true when headless. */
  throwOnError?: boolean;
  /** Populate the street with crates, cars, lampposts and rubble. Default true. */
  props?: boolean;
  logLimit?: number;
}
export interface TargetOpts { distance?: number; spread?: number; health?: number; healthMult?: number; kind?: string; ai?: boolean; at?: Vec3; level?: number; elite?: boolean }

/** Permissive no-op object for renderer/DOM access in headless mode. */
function fake(name: string): any {
  const store: Record<string | symbol, any> = {};
  const f = function () { return fake(name); };
  return new Proxy(f, {
    get(_t, k) {
      if (k in store) return store[k];
      if (k === Symbol.toPrimitive) return () => 0;
      if (k === 'then') return undefined;
      if (k === Symbol.iterator) return function* () {};
      if (k === 'width' || k === 'clientWidth') return 1280;
      if (k === 'height' || k === 'clientHeight') return 720;
      if (k === 'length') return 0;
      if (k === 'children' || k === 'childNodes') return [];
      if (k === 'getPixelRatio') return () => 1;
      if (k === 'getSize' || k === 'getDrawingBufferSize') return (v: THREE.Vector2) => v.set(1280, 720);
      if (k === 'getContextAttributes') return () => ({});
      if (k === 'getBoundingClientRect') return () => ({ left: 0, top: 0, right: 1280, bottom: 720, width: 1280, height: 720, x: 0, y: 0 });
      if (k === 'getImageData' || k === 'createImageData') return (...a: number[]) => {
        const w = (a.length > 2 ? a[2] : a[0]) | 0 || 1, h = (a.length > 2 ? a[3] : a[1]) | 0 || 1;
        return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) };
      };
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'capabilities') return (store[k] = { isWebGL2: true, maxTextureSize: 4096, getMaxAnisotropy: () => 1, maxSamples: 4 });
      if (k === 'toString') return () => `[fake ${name}]`;
      return (store[k] = fake(`${name}.${String(k)}`));
    },
    set(_t, k, v) { store[k] = v; return true; },
    apply() { return fake(name + '()'); },
    construct() { return fake(name); },
  });
}

/** Gives headless (node) runs a fake document so canvas-texture code in powers doesn't crash. */
export function installFakeDom() {
  const g = globalThis as any;
  if (g.document) return;
  const doc = fake('document');
  doc.createElement = (tag: string) => { const el = fake(tag); el.width = 300; el.height = 150; el.style = {}; el.dataset = {}; return el; };
  doc.createElementNS = (_n: string, tag: string) => doc.createElement(tag);
  g.document = doc;
  if (!g.window) g.window = g;
}

function makeRig(): HeroRig {
  const g = (parent: THREE.Object3D | null, x: number, y: number, z: number, name: string) => {
    const o = new THREE.Group(); o.position.set(x, y, z); o.name = name; parent?.add(o); return o;
  };
  const root = g(null, 0, 0, 0, 'hero');
  const body = g(root, 0, 0, 0, 'body');
  const hips = g(body, 0, 0.95, 0, 'hips');
  const torso = g(hips, 0, 0.08, 0, 'torso');
  const head = g(torso, 0, 0.55, 0, 'head');
  const armL = g(torso, -0.25, 0.45, 0, 'armL'), armR = g(torso, 0.25, 0.45, 0, 'armR');
  const foreL = g(armL, 0, -0.3, 0, 'foreL'), foreR = g(armR, 0, -0.3, 0, 'foreR');
  const legL = g(hips, -0.11, -0.03, 0, 'legL'), legR = g(hips, 0.11, -0.03, 0, 'legR');
  const shinL = g(legL, 0, -0.45, 0, 'shinL'), shinR = g(legR, 0, -0.45, 0, 'shinR');
  const sockets: Record<HeroSocket, THREE.Object3D> = {
    handL: g(foreL, 0, -0.32, 0, 'handL'), handR: g(foreR, 0, -0.32, 0, 'handR'), head: g(head, 0, 0.14, 0, 's.head'),
    chest: g(torso, 0, 0.35, -0.12, 'chest'), footL: g(shinL, 0, -0.45, 0, 'footL'), footR: g(shinR, 0, -0.45, 0, 'footR'),
    back: g(torso, 0, 0.35, 0.15, 'back'), root: g(root, 0, 0, 0, 's.root'),
  };
  return { root, body, hips, torso, head, armL, armR, foreL, foreR, legL, legR, shinL, shinR, sockets };
}

// Pose: [armLx, armRx, armLz, armRz, foreL, foreR, torsoX, torsoY, legL, legR, crouch, spin]
// Positive arm/leg x swings the limb forward (-Z). Negative torso x leans forward.
type Pose = number[];
const P = (o: Partial<Record<'aL' | 'aR' | 'zL' | 'zR' | 'fL' | 'fR' | 'tx' | 'ty' | 'lL' | 'lR' | 'c' | 's', number>>): Pose =>
  [o.aL ?? 0, o.aR ?? 0, o.zL ?? -0.12, o.zR ?? 0.12, o.fL ?? 0.2, o.fR ?? 0.2, o.tx ?? 0, o.ty ?? 0, o.lL ?? 0, o.lR ?? 0, o.c ?? 0, o.s ?? 0];
const POSES: Record<string, Pose> = {
  punch: P({ aR: 1.6, fR: 0, aL: 0.8, fL: 1.8, ty: 0.5, tx: -0.15, lL: 0.4, lR: -0.3 }),
  punchAlt: P({ aL: 1.6, fL: 0, aR: 0.8, fR: 1.8, ty: -0.5, tx: -0.15, lR: 0.4, lL: -0.3 }),
  uppercut: P({ aR: 2.6, fR: 0.6, aL: 0.5, fL: 1.5, tx: 0.15, ty: 0.4 }),
  slam: P({ aL: 0.9, aR: 0.9, fL: 0, fR: 0, tx: -0.8, c: 0.35, lL: 0.8, lR: 0.2 }),
  stomp: P({ lR: 1.2, zL: -0.8, zR: 0.8, tx: 0.1 }),
  clap: P({ aL: 1.5, aR: 1.5, zL: 0.35, zR: -0.35, fL: 0, fR: 0, tx: -0.1 }),
  castOne: P({ aR: 1.55, fR: 0, aL: -0.3, ty: 0.35, lL: 0.3, lR: -0.25 }),
  castTwo: P({ aL: 1.5, aR: 1.5, zL: 0.05, zR: -0.05, fL: 0.1, fR: 0.1, lL: 0.3, lR: -0.3 }),
  castForward: P({ aL: 1.55, aR: 1.55, fL: 0, fR: 0, tx: -0.2, lL: 0.45, lR: -0.4 }),
  castUp: P({ aL: 2.9, aR: 2.9, zL: -0.3, zR: 0.3, fL: 0, fR: 0, tx: 0.15 }),
  castGround: P({ aR: 0.7, fR: 0, aL: -0.5, tx: -0.7, c: 0.4, lL: 1.0, lR: -0.2 }),
  channel: P({ aL: 1.2, aR: 1.2, zL: -0.4, zR: 0.4, fL: 0.6, fR: 0.6 }),
  beam: P({ aL: 1.55, aR: 1.55, zL: 0.15, zR: -0.15, fL: 0, fR: 0, tx: -0.15, lL: 0.4, lR: -0.4 }),
  kick: P({ lR: 1.7, tx: 0.3, zL: -0.7, zR: 0.7 }),
  kickSpin: P({ lR: 1.5, zL: -1, zR: 1, s: 1 }),
  lift: P({ aL: 2.8, aR: 2.8, fL: 0.4, fR: 0.4, c: 0.1 }),
  carry: P({ aL: 2.8, aR: 2.8, fL: 0.4, fR: 0.4 }),
  throw: P({ aL: 1.3, aR: 1.3, fL: 0, fR: 0, tx: -0.4, lL: 0.5, lR: -0.4 }),
  dash: P({ aL: -0.9, aR: -0.9, tx: -0.6, lL: 0.6, lR: -0.6 }),
  dodge: P({ aL: 0.8, aR: 0.8, tx: -0.6, c: 0.3, lL: 0.8, lR: 0.3 }),
  roar: P({ zL: -1.1, zR: 1.1, aL: -0.3, aR: -0.3, tx: 0.25 }),
  powerUp: P({ aL: 0.3, aR: 0.3, zL: -0.5, zR: 0.5, fL: 1.6, fR: 1.6, c: 0.15, tx: -0.1 }),
  interact: P({ aR: 1.1, fR: 0.4 }),
  land: P({ c: 0.25, tx: -0.3, lL: 0.5, lR: 0.3, zL: -0.5, zR: 0.5 }),
  landHard: P({ c: 0.5, tx: -0.7, lL: 1.1, lR: -0.1, aR: 0.6, fR: 0, aL: -0.6 }),
  hit: P({ tx: 0.35, zL: -0.6, zR: 0.6 }),
};
const HELD_ANIMS = new Set(['channel', 'beam', 'carry']);

interface EState {
  held: boolean; heldBy?: Entity; dummy: boolean; group?: string; ai: boolean; atk: number; dot: number; deadT: number;
  convertT: number; origTeam: Team; thrown?: { by?: Entity; info: DamageInfo; t: number }; liftY: number; air: boolean;
}
interface PState { half: number; anchored: boolean; flying: boolean; by?: Entity; info?: DamageInfo; hit: Set<Entity>; t: number; maxHealth: number; temp: boolean; spin: Vec3; rest: boolean }
interface Runtime extends PowerRuntime { key: string; tasks: { fn: (dt: number, t: number) => boolean | void; t: number; dead: boolean }[]; cleanup: (() => void)[]; disposed: boolean; dispose(): void }

const PROP_DEFS: Record<string, { r: number; half: number; mass: number; hp: number; surface: SurfaceKind; anchored?: boolean }> = {
  crate: { r: 0.6, half: 0.25, mass: 30, hp: 30, surface: 'wood' },
  barrel: { r: 0.45, half: 0.44, mass: 50, hp: 50, surface: 'metal' },
  barrier: { r: 0.9, half: 0.48, mass: 1200, hp: 200, surface: 'concrete' },
  car: { r: 1.8, half: 0.75, mass: 1500, hp: 150, surface: 'metal' },
  lamppost: { r: 0.5, half: 3, mass: 250, hp: 80, surface: 'metal', anchored: true },
  rubble: { r: 0.5, half: 0.35, mass: 35, hp: 40, surface: 'concrete' },
  boulder: { r: 1, half: 0.8, mass: 800, hp: 200, surface: 'concrete' },
  slab: { r: 1.2, half: 0.25, mass: 600, hp: 150, surface: 'asphalt' },
  ice: { r: 0.8, half: 0.7, mass: 200, hp: 60, surface: 'glass' },
};

const CATALOG: MonsterInfo[] = [
  { kind: 'brute', name: 'Gamma Brute', description: 'Hulking mutant.', tier: 1, minLevel: 1, maxLevel: 60, weaknesses: [], resistances: [], tags: ['ground', 'grabbable'], xp: 10 },
  { kind: 'stalker', name: 'Gamma Stalker', description: 'Lean, fast mutant.', tier: 1, minLevel: 1, maxLevel: 60, weaknesses: ['energy'], resistances: ['shadow'], tags: ['ground', 'grabbable'], xp: 10 },
  { kind: 'spitter', name: 'Gamma Spitter', description: 'Ranged mutant.', tier: 2, minLevel: 1, maxLevel: 60, weaknesses: ['shadow'], resistances: ['radiation'], tags: ['ground', 'ranged', 'grabbable'], xp: 12 },
  { kind: 'flyer', name: 'Gamma Wraith', description: 'Flying mutant.', tier: 2, minLevel: 1, maxLevel: 60, weaknesses: ['energy'], resistances: [], tags: ['flying', 'grabbable'], xp: 12 },
  { kind: 'colossus', name: 'Gamma Colossus', description: 'Boss.', tier: 6, minLevel: 1, maxLevel: 60, weaknesses: [], resistances: ['radiation'], tags: ['ground', 'boss', 'huge'], xp: 500 },
];

export type Stub = ReturnType<typeof createStub>;

export function createStub(opts: StubOpts = {}) {
  const vis = opts.visuals;
  const headless = !vis;
  if (headless) installFakeDom();
  const throwOnError = opts.throwOnError ?? headless;
  const pack: PowerPack = opts.pack ?? { powers: [], synergies: [] };

  let seed = opts.seed ?? 1337;
  const rand = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };

  // ---------- recording ----------
  const counts: Record<string, number> = {};
  const totals: Record<string, number> = {};
  const log: LogEntry[] = [];
  const errors: { where: string; error: any }[] = [];
  const logLimit = opts.logLimit ?? 5000;
  function rec(cat: Category, key: string, value = 1, data?: any) {
    counts[cat] = (counts[cat] ?? 0) + 1;
    const k = `${cat}.${key}`;
    counts[k] = (counts[k] ?? 0) + 1;
    totals[cat] = (totals[cat] ?? 0) + value;
    totals[k] = (totals[k] ?? 0) + value;
    if (logLimit > 0) {
      if (log.length >= logLimit) log.splice(0, logLimit >> 2);
      log.push({ t: ctx.time, cat, key, value, data });
    }
  }
  function guard<T>(where: string, fn: () => T): T | undefined {
    try { return fn(); } catch (error) {
      errors.push({ where, error });
      if (throwOnError) throw error;
      if (errors.length < 20) console.error(`[stub] ${where}:`, error);
      return undefined;
    }
  }

  const scene = opts.scene ?? new THREE.Scene();
  const camera = opts.camera ?? new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 6000);
  const ctx = { THREE, scene, camera, quality: opts.quality ?? (headless ? 'low' : 'medium'), time: 0, dt: 1 / 60, params: opts.params ?? new URLSearchParams(), uiRoot: vis?.uiRoot ?? fake('uiRoot'), rand } as GameContext;
  const cfg = { ai: opts.ai ?? false, infiniteEnergy: false, noCooldowns: false, godMode: false, autoRespawn: true, timeScale: 1, softLock: true };

  // ---------- events ----------
  const listeners = new Map<string, Set<(e: any) => void>>();
  const onAny = (k: string, fn: (e: any) => void) => {
    let s = listeners.get(k); if (!s) listeners.set(k, (s = new Set()));
    s.add(fn); return () => { s!.delete(fn); };
  };
  const emitAny = (k: string, e?: any) => {
    rec('event', k, 1, e);
    const s = listeners.get(k);
    if (s) for (const fn of [...s]) guard(`event ${k}`, () => fn(e));
  };
  const events: EventBus = { on: onAny, emit: emitAny, onAny, emitAny };
  ctx.events = events;

  // ---------- input ----------
  const down = new Set<Action>(), pressed = new Set<Action>(), released = new Set<Action>(), tapRelease = new Set<Action>();
  const input = {
    move: { x: 0, y: 0 }, enabled: true,
    down: (a: Action) => input.enabled && down.has(a),
    pressed: (a: Action) => input.enabled && pressed.has(a),
    released: (a: Action) => released.has(a),
  };
  ctx.input = input;
  let manualMove: { x: number; y: number } | null = null;
  function syncMove() {
    if (manualMove) { input.move.x = manualMove.x; input.move.y = manualMove.y; return; }
    let x = (input.down('right') ? 1 : 0) - (input.down('left') ? 1 : 0), y = (input.down('forward') ? 1 : 0) - (input.down('back') ? 1 : 0);
    const l = Math.hypot(x, y); if (l > 1) { x /= l; y /= l; }
    input.move.x = x; input.move.y = y;
  }
  const press = (a: Action) => { if (!down.has(a)) { down.add(a); pressed.add(a); } syncMove(); };
  const release = (a: Action) => { if (down.delete(a)) released.add(a); syncMove(); };
  const tap = (a: Action) => { press(a); tapRelease.add(a); };

  // ---------- world ----------
  const inB = (b: Building, x: number, z: number, m = 0) => x > b.minX - m && x < b.maxX + m && z > b.minZ - m && z < b.maxZ + m;
  const bounds = { minX: -80, maxX: 80, minZ: -140, maxZ: 80 };
  const district = { id: 'test', name: 'Test Street', center: V(0, 0, -25), radius: 200, minLevel: 1, maxLevel: 60 };
  const road = { points: [V(0, 0, 60), V(0, 0, -120)], width: 18, kind: 'major' as const };
  let mapCanvas: HTMLCanvasElement | null = null;
  const floorHeight = (x: number, z: number, y = Infinity) => {
    let f = 0;
    for (const b of BUILDINGS) if (inB(b, x, z) && b.h <= y + 0.5) f = Math.max(f, b.h);
    return f;
  };
  const surfaceAt = (x: number, _z: number): SurfaceKind => (Math.abs(x) < STREET.roadHalf ? 'asphalt' : 'concrete');
  function worldRay(o: Vec3, d0: Vec3, maxDist: number): RayHit | null {
    const d = d0.clone().normalize();
    let best: RayHit | null = null;
    let lim = maxDist;
    if (d.y < -1e-6 && o.y >= 0) {
      const t = -o.y / d.y;
      if (t <= lim) { lim = t; const p = o.clone().addScaledVector(d, t); best = { point: p, normal: V(0, 1, 0), dist: t, surface: surfaceAt(p.x, p.z) }; }
    }
    for (const b of BUILDINGS) {
      let t0 = -Infinity, t1 = Infinity, axis = 0, sign = 0;
      const mins = [b.minX, 0, b.minZ], maxs = [b.maxX, b.h, b.maxZ], os = [o.x, o.y, o.z], ds = [d.x, d.y, d.z];
      let ok = true;
      for (let i = 0; i < 3; i++) {
        if (Math.abs(ds[i]) < 1e-9) { if (os[i] < mins[i] || os[i] > maxs[i]) { ok = false; break; } continue; }
        let a = (mins[i] - os[i]) / ds[i], c = (maxs[i] - os[i]) / ds[i];
        const s = a > c ? 1 : -1;
        if (a > c) [a, c] = [c, a];
        if (a > t0) { t0 = a; axis = i; sign = s; }
        t1 = Math.min(t1, c);
        if (t0 > t1) { ok = false; break; }
      }
      if (ok && t0 >= 0 && t0 < lim) {
        lim = t0;
        const n = V(); n.setComponent(axis, sign);
        best = { point: o.clone().addScaledVector(d, t0), normal: n, dist: t0, surface: b.surface, object: b };
      }
    }
    return best;
  }
  function collide(pos: Vec3, r: number, _h: number, out?: Vec3) {
    let hit = false;
    for (const b of BUILDINGS) {
      if (pos.y >= b.h - 0.4 || !inB(b, pos.x, pos.z, r)) continue;
      const cx = clamp(pos.x, b.minX, b.maxX), cz = clamp(pos.z, b.minZ, b.maxZ);
      let dx = pos.x - cx, dz = pos.z - cz;
      const dist = Math.hypot(dx, dz);
      if (dist >= r) continue;
      if (dist > 1e-5) { dx /= dist; dz /= dist; pos.x = cx + dx * r; pos.z = cz + dz * r; }
      else {
        const opts4 = [[pos.x - b.minX, -1, 0], [b.maxX - pos.x, 1, 0], [pos.z - b.minZ, 0, -1], [b.maxZ - pos.z, 0, 1]].sort((a, c) => a[0] - c[0])[0];
        dx = opts4[1]; dz = opts4[2]; pos.x += dx * (opts4[0] + r); pos.z += dz * (opts4[0] + r);
      }
      out?.set(dx, 0, dz); hit = true;
    }
    const cx = clamp(pos.x, bounds.minX, bounds.maxX), cz = clamp(pos.z, bounds.minZ, bounds.maxZ);
    if (cx !== pos.x || cz !== pos.z) { out?.set(Math.sign(cx - pos.x), 0, Math.sign(cz - pos.z)); pos.x = cx; pos.z = cz; hit = true; }
    return hit;
  }
  const kx = 111320 * Math.cos((37.788 * Math.PI) / 180);
  ctx.world = {
    bounds, seaLevel: -2,
    geoToWorld: (lat, lon) => V((lon + 122.4075) * kx, 0, -(lat - 37.788) * 110574),
    worldToGeo: (p) => ({ lat: 37.788 - p.z / 110574, lon: -122.4075 + p.x / kx }),
    groundHeight: () => 0, floorHeight, isWater: () => false, surfaceAt, raycast: worldRay, collide,
    landmarks: [{ id: 'pyramid', name: 'Transamerica Pyramid', position: V(-60, 0, -400), radius: 30 }],
    districts: [district], districtAt: () => district, roadsNear: () => [road],
    randomStreetPoint: (p, r) => V(clamp(p.x + (rand() * 2 - 1) * r, -12, 12), 0, clamp(p.z + (rand() * 2 - 1) * r, STREET.minZ, STREET.maxZ)),
    getMapCanvas: () => {
      if (!mapCanvas) { mapCanvas = document.createElement('canvas'); mapCanvas.width = mapCanvas.height = 64; }
      return mapCanvas;
    },
    startPoint: V(0, 0, 0),
  };

  // ---------- entities ----------
  let nextId = 1;
  const ents: Entity[] = [];
  const es = new Map<Entity, EState>();
  const st = (e: Entity): EState => {
    let s = es.get(e);
    if (!s) es.set(e, (s = { held: false, dummy: false, ai: true, atk: 1 + rand(), dot: 0, deadT: 0, convertT: 0, origTeam: e.team, liftY: 0, air: false }));
    return s;
  };
  const hostile = (a: Team, b: Team) => ((a === 'player' || a === 'ally') && b === 'monster') || (a === 'monster' && (b === 'player' || b === 'ally'));
  const center = (e: Entity, out = V()) => out.set(e.position.x, e.position.y + e.height * 0.5, e.position.z);
  const bodyDist = (e: Entity, p: Vec3) => {
    const y = clamp(p.y, e.position.y, e.position.y + e.height);
    return Math.max(0, Math.hypot(p.x - e.position.x, p.y - y, p.z - e.position.z) - e.radius);
  };
  const mag = (e: Entity | undefined, id: StatusId) => e?.statuses.get(id)?.magnitude ?? 0;

  function kill(e: Entity, info: DamageInfo) {
    if (!e.alive) return;
    e.alive = false; e.health = 0;
    rec('kill', e.kind, 1, { target: e, info });
    events.emit('entity:killed', { target: e, info });
    if (e === player) { events.emit('player:died', {}); avatar.play('dead', { hold: true }); }
    else if (e.team === 'monster') state.kills++;
  }
  function makeEntity<T extends Entity = Entity>(o: { team: Team; kind: string; name?: string; level?: number; pos?: Vec3; radius?: number; height?: number; mass?: number; health?: number; tags?: string[]; object?: THREE.Object3D }): T {
    const level = o.level ?? 1;
    const object = o.object ?? new THREE.Group();
    if (o.pos) object.position.copy(o.pos);
    const hp = o.health ?? 40 * powerScale(level);
    const e = {
      id: nextId++, team: o.team, name: o.name ?? o.kind, kind: o.kind, level, position: object.position, velocity: V(),
      radius: o.radius ?? 0.6, height: o.height ?? 2, mass: o.mass ?? 150, health: hp, maxHealth: hp, alive: true, object,
      tags: new Set(o.tags ?? []), resist: {}, statuses: new Map<StatusId, StatusEffect>(),
      takeDamage(info: DamageInfo) {
        if (!e.alive) return 0;
        const d = Math.max(0, Math.min(e.health, info.amount));
        e.health -= d;
        if (e.health <= 1e-6) kill(e, info);
        return d;
      },
      heal(n: number) {
        if (!e.alive || n <= 0) return;
        e.health = Math.min(e.maxHealth, e.health + n);
        rec('heal', e.team, n, e);
      },
      addStatus(s: StatusEffect) {
        if (!e.alive) return;
        const cur = e.statuses.get(s.id);
        const next: StatusEffect = { ...s };
        if (cur) { next.duration = Math.max(cur.duration, s.duration); next.magnitude = Math.max(cur.magnitude, s.magnitude); }
        e.statuses.set(s.id, next);
        rec('status', s.id, s.magnitude, { target: e, status: next });
        events.emit('status:applied', { target: e, status: next });
      },
      removeStatus(id: StatusId) { e.statuses.delete(id); },
      applyImpulse(v: Vec3) {
        e.velocity.add(v);
        if (v.y > 0.5) { st(e).air = true; if ((e as Entity) === player) player.onGround = false; }
        rec('impulse', e.team, v.length(), e);
      },
      setHeld(h: boolean, by?: Entity) {
        const s = st(e); s.held = h; s.heldBy = h ? by : undefined;
        if (h) { e.velocity.set(0, 0, 0); rec('held', e.kind, 1, e); } else s.air = true;
      },
    } as unknown as T;
    object.userData.entity = e;
    st(e);
    return e;
  }

  ctx.entities = {
    all: () => ents,
    add(e) { if (!ents.includes(e)) { ents.push(e); st(e); if (!e.object.parent) scene.add(e.object); events.emit('entity:spawned', { entity: e }); } },
    remove(e) { const i = ents.indexOf(e); if (i >= 0) ents.splice(i, 1); if (e !== player) { e.object.removeFromParent(); vis?.undress?.(e.object); es.delete(e); } },
    query: (p, r, f) => ents.filter((e) => e.alive && bodyDist(e, p) <= r && (!f || f(e))),
    hostiles: (team, p, r) => ents.filter((e) => e.alive && hostile(team, e.team) && bodyDist(e, p) <= r),
    raycast(o, d0, maxDist, f) {
      const d = d0.clone().normalize();
      let best: { entity: Entity; point: Vec3; dist: number } | null = null;
      for (const e of ents) {
        if (!e.alive || (f && !f(e))) continue;
        // march closest approach against the vertical segment
        const steps = Math.max(1, Math.ceil(e.height / Math.max(0.3, e.radius)));
        for (let i = 0; i <= steps; i++) {
          const c = V(e.position.x, e.position.y + e.radius * 0.5 + ((e.height - e.radius) * i) / steps, e.position.z);
          const t = c.clone().sub(o).dot(d);
          if (t < -e.radius || t > maxDist + e.radius) continue;
          const perp = o.clone().addScaledVector(d, t).distanceTo(c);
          if (perp > e.radius) continue;
          const hit = Math.max(0, t - Math.sqrt(e.radius * e.radius - perp * perp));
          if (hit <= maxDist && (!best || hit < best.dist)) best = { entity: e, point: o.clone().addScaledVector(d, hit), dist: hit };
        }
      }
      return best;
    },
  };

  // ---------- destruction ----------
  const impacts: ImpactInfo[] = [];
  const handlers = new Set<DestructionHandler>();
  let debrisProvider: GameContext['destruction']['debris'] | null = null;
  ctx.destruction = {
    impact(i) {
      const c = { ...i, point: i.point.clone() };
      impacts.push(c); if (impacts.length > 2000) impacts.shift();
      rec('impact', i.type, i.power, c);
      for (const h of [...handlers]) guard('destruction handler', () => h.impact(i));
      if (i.power >= 3) {
        for (const p of [...propList]) {
          const s = ps.get(p)!;
          if (p.held || s.flying || p.position.distanceTo(i.point) > i.radius + p.radius) continue;
          p.damage({ amount: i.power * 8, type: i.type, tags: ['destruction'] });
        }
        let kind: DestroyKind | null = null;
        const b = BUILDINGS.find((b) => inB(b, i.point.x, i.point.z, i.radius) && i.point.y < b.h + i.radius);
        if (b && i.power >= 15) kind = i.power >= 60 ? 'building' : 'buildingPart';
        else if (i.point.y - i.radius < 0.5 && i.power >= 10) kind = 'ground';
        if (kind) { rec('destroyed', kind, i.power); events.emit('world:destroyed', { kind, point: i.point.clone(), size: i.radius, byPlayer: !!i.byPlayer }); }
        if (i.power >= 8) ctx.destruction.debris(i.point, b ? b.surface : surfaceAt(i.point.x, i.point.z), Math.min(30, i.power * 0.5), 6 + i.power * 0.2, i.dir);
      }
      vis?.impact?.(i);
      events.emit('world:impact', i);
    },
    register(h) { handlers.add(h); return () => { handlers.delete(h); }; },
    debris(p, kind, amount, speed, dir) {
      rec('debris', kind, amount);
      if (debrisProvider) debrisProvider(p, kind, amount, speed, dir); else vis?.debris?.(p, kind, amount, speed, dir);
    },
    setDebrisProvider(fn) { debrisProvider = fn; },
  };

  // ---------- combat ----------
  const mods: ((t: Entity, i: DamageInfo) => DamageInfo | null)[] = [];
  function damage(target: Entity, info0: DamageInfo): number {
    if (!target.alive) return 0;
    let info: DamageInfo = { ...info0 };
    for (const m of [...mods]) {
      const r = guard('combat modifier', () => m(target, info));
      if (r === null) { rec('combatModifierHit', 'cancel'); return 0; }
      if (r) { if (r !== info || r.amount !== info0.amount) rec('combatModifierHit', info.abilityId ?? info.type, r.amount); info = r; }
    }
    if (target.statuses.has('invulnerable') || (target === player && player.invulnerable)) return 0;
    const src = info.source;
    let amt = info.amount * (1 + mag(src, 'empower')) * Math.max(0, 1 - mag(src, 'weaken')) * (1 + mag(target, 'vulnerable'));
    const eff = target.resist[info.type] ?? 1;
    amt *= eff;
    const sh = target.statuses.get('shield');
    if (sh && amt > 0) {
      const a = Math.min(sh.magnitude, amt); sh.magnitude -= a; amt -= a;
      rec('status', 'shield.absorb', a);
      if (sh.magnitude <= 0) target.removeStatus('shield');
    }
    info = { ...info, amount: amt };
    let dealt: number;
    if (target === player && cfg.godMode) dealt = amt;
    else dealt = target.takeDamage(info);
    rec('damage', info.abilityId ?? info.type, dealt, { target, info });
    if (info.knockback && !st(target).held) target.applyImpulse(info.knockback);
    vis?.hit?.(target, info);
    events.emit('entity:damaged', { target, info, dealt, effectiveness: eff });
    return dealt;
  }
  const srcTeam = (i: { source?: Entity }): Team => i.source?.team ?? 'player';
  ctx.combat = {
    damage,
    damageArea(a: AreaDamage) {
      const { center: c, radius, knockback, lift, falloff, status, destruction, affectsAllies, ...base } = a;
      const team = srcTeam(a);
      const hit = affectsAllies ? ctx.entities.query(c, radius, (e) => e !== a.source) : ctx.entities.hostiles(team, c, radius);
      for (const e of hit) {
        const f = 1 - (falloff ?? 0) * clamp(bodyDist(e, c) / Math.max(radius, 1e-3), 0, 1);
        let kb: Vec3 | undefined;
        if (knockback || lift) {
          kb = V(e.position.x - c.x, 0, e.position.z - c.z);
          if (kb.lengthSq() < 1e-6) kb.set(0, 0, -1);
          kb.normalize().multiplyScalar((knockback ?? 0) * f); kb.y = (lift ?? 0) * f;
        }
        damage(e, { ...base, amount: a.amount * f, point: center(e), knockback: kb, tags: base.tags ?? ['aoe'] });
        if (status && e.alive) e.addStatus({ source: a.source, powerId: a.powerId, ...status });
      }
      const power = destruction ?? clamp((a.amount / powerScale(a.source?.level ?? 1)) * 0.4, 0, 100);
      if (power > 0) ctx.destruction.impact({ point: c.clone(), radius, power, type: a.type, byPlayer: team === 'player' });
      return hit;
    },
    cone(o, d0, range, half, info) {
      const d = d0.clone().normalize();
      const hit = ctx.entities.hostiles(srcTeam(info), o, range).filter((e) => {
        const to = center(e).sub(o); const dist = to.length();
        if (dist < e.radius + 0.5) return true;
        return to.normalize().angleTo(d) <= half + Math.atan2(e.radius, dist);
      });
      for (const e of hit) damage(e, { ...info, point: info.point ?? center(e) });
      return hit;
    },
    addModifier(fn) { mods.push(fn); rec('combatModifier', 'add'); return () => { const i = mods.indexOf(fn); if (i >= 0) mods.splice(i, 1); }; },
  };

  const DOT: Record<string, DamageType> = { burn: 'fire', irradiated: 'radiation', bleed: 'physical', poison: 'radiation', dot: 'shadow', decay: 'shadow', wither: 'shadow' };
  function tickStatuses(e: Entity, dt: number) {
    if (!e.statuses.size) return;
    const s = st(e);
    s.dot += dt;
    const tick = s.dot >= 0.5;
    if (tick) s.dot -= 0.5;
    for (const [id, fx] of [...e.statuses]) {
      if (tick && e.alive) {
        if (id === 'regen') e.heal(fx.magnitude * 0.5);
        else if (DOT[id] && fx.magnitude > 0) {
          const type: DamageType = (fx.powerId && defs.get(fx.powerId)?.damageType) || DOT[id];
          damage(e, { amount: fx.magnitude * 0.5, type, source: fx.source, powerId: fx.powerId, abilityId: `status.${id}`, tags: ['dot'] });
        }
      }
      fx.duration -= dt;
      if (fx.duration <= 0 && e.statuses.get(id) === fx) e.removeStatus(id);
    }
  }
  const disabled = (e: Entity) => ['stun', 'freeze', 'held', 'lift'].some((k) => e.statuses.has(k));
  const speedMul = (e: Entity) => (e.statuses.has('root') ? 0 : Math.max(0.1, 1 - Math.max(mag(e, 'slow'), mag(e, 'chill'))) * (1 + mag(e, 'haste')));

  // ---------- props ----------
  const propList: Prop[] = [];
  const ps = new Map<Prop, PState>();
  function makeProp(kind: string, p: Vec3, size?: number, object?: THREE.Object3D, temp = false): Prop {
    const d = PROP_DEFS[kind] ?? { r: 0.7, half: 0.6, mass: 50, hp: 50, surface: 'concrete' as SurfaceKind };
    const k = size ? size / d.r : 1;
    const obj = object ?? new THREE.Group();
    obj.position.copy(p);
    const prop: Prop = {
      id: nextId++, kind, object: obj, position: obj.position, velocity: V(), radius: d.r * k, mass: d.mass * k * k * k, health: d.hp, held: false, surface: d.surface,
      setHeld(h) {
        prop.held = h; const s = ps.get(prop); if (!s) return;
        if (h) { s.anchored = false; s.flying = false; s.rest = false; prop.velocity.set(0, 0, 0); rec('propHeld', kind, 1, prop); }
      },
      launch(v, by, info) {
        const s = ps.get(prop); if (!s) return;
        prop.held = false; s.anchored = false; s.flying = true; s.rest = false; s.by = by; s.t = 0; s.hit.clear();
        s.info = info ?? { amount: (10 + Math.log10(Math.max(10, prop.mass)) * 5) * powerScale(by?.level ?? 1), type: 'physical', source: by, tags: ['thrown'] };
        prop.velocity.copy(v);
        s.spin.set(rand() * 6 - 3, rand() * 4 - 2, rand() * 6 - 3);
        rec('propLaunch', kind, v.length(), prop);
      },
      damage(info) {
        const s = ps.get(prop); if (!s) return;
        prop.health -= info.amount;
        rec('propDamage', kind, info.amount, prop);
        if (prop.health <= 0) {
          ctx.destruction.debris(prop.position, prop.surface, 12, 8);
          const dk: DestroyKind = kind === 'car' ? 'vehicle' : 'prop';
          rec('destroyed', dk); events.emit('world:destroyed', { kind: dk, point: prop.position.clone(), size: prop.radius, byPlayer: true });
          ctx.props.remove(prop);
        }
      },
    };
    obj.userData.prop = prop;
    ps.set(prop, { half: d.half * k, anchored: !!d.anchored && !temp, flying: false, hit: new Set(), t: 0, maxHealth: d.hp, temp, spin: V(), rest: !temp });
    propList.push(prop);
    if (!object) vis?.dressProp(prop);
    scene.add(obj);
    return prop;
  }
  ctx.props = {
    query: (p, r, maxMass = Infinity) => propList.filter((q) => q.mass <= maxMass && q.position.distanceTo(p) - q.radius <= r)
      .sort((a, b) => a.position.distanceTo(p) - b.position.distanceTo(p)),
    spawn(kind, p, size, object) { const q = makeProp(kind, p, size, object, true); rec('propSpawn', kind, size, q); return q; },
    remove(q) {
      const i = propList.indexOf(q); if (i < 0) return;
      propList.splice(i, 1); ps.delete(q); q.object.removeFromParent();
      if (held === q) held = null;
      rec('propRemove', q.kind);
    },
  };
  function placeProp(kind: string, x: number, z: number) { return makeProp(kind, V(x, (PROP_DEFS[kind] ?? { half: 0.6 }).half, z)); }
  function populate() {
    if (opts.props === false) return;
    [[2.2, -1.5], [-3.5, -5], [5, -9]].forEach(([x, z]) => placeProp('crate', x, z));
    [[-2.4, -1.8], [4, -5.5], [-6, -13], [6.5, -17]].forEach(([x, z]) => placeProp('barrel', x, z));
    [[-9, -8], [9.5, -12], [-10, -22], [10, -27], [-8, -34], [7, -38]].forEach(([x, z]) => placeProp('barrier', x, z));
  }
  function stepProps(dt: number) {
    for (const p of [...propList]) {
      const s = ps.get(p); if (!s || p.held || s.anchored) continue;
      if (s.rest) { if (p.velocity.lengthSq() < 1e-4) continue; s.rest = false; }
      p.velocity.y -= 20 * dt;
      const speed = p.velocity.length();
      const move = p.velocity.clone().multiplyScalar(dt);
      let impact = false;
      if (s.flying) {
        s.t += dt;
        const team = s.by?.team ?? 'player';
        const mid = p.position.clone().addScaledVector(move, 0.5);
        for (const e of ctx.entities.hostiles(team, mid, p.radius + move.length() * 0.5)) {
          if (s.hit.has(e)) continue;
          s.hit.add(e);
          const info = s.info!;
          damage(e, { ...info, source: info.source ?? s.by, point: center(e), knockback: info.knockback ?? p.velocity.clone().setY(0).normalize().multiplyScalar(8).setY(4) });
          if (p.mass < 500) impact = true;
        }
      }
      const wall = worldRay(p.position, move, move.length() + Math.min(p.radius, 1) * 0.5);
      p.position.add(move);
      if (s.flying && !headless) { p.object.rotation.x += s.spin.x * dt; p.object.rotation.z += s.spin.z * dt; }
      const floor = floorHeight(p.position.x, p.position.z, p.position.y + 1) + s.half;
      if (wall && wall.normal.y < 0.5) { p.position.copy(wall.point).addScaledVector(wall.normal, Math.min(p.radius, 1)); p.velocity.reflect(wall.normal).multiplyScalar(0.3); impact = true; }
      if (p.position.y <= floor) {
        p.position.y = floor;
        if (s.flying && p.velocity.y < 0) impact = true;
        p.velocity.y = Math.abs(p.velocity.y) > 4 ? -p.velocity.y * 0.25 : 0;
        p.velocity.x *= 0.8; p.velocity.z *= 0.8;
        if (!s.flying && p.velocity.lengthSq() < 0.5) { p.velocity.set(0, 0, 0); s.rest = true; p.object.rotation.x = p.object.rotation.z = 0; }
      }
      if (s.flying && (impact || s.t > 6)) {
        s.flying = false;
        const power = clamp(Math.log10(Math.max(10, p.mass)) * speed * 0.15, 1, 40);
        ctx.destruction.impact({ point: p.position.clone(), radius: p.radius + 1, power, type: s.info?.type ?? 'physical', byPlayer: (s.by?.team ?? 'player') === 'player' });
        ctx.audio.play('impact.heavy', { at: p.position });
        p.velocity.multiplyScalar(0.25);
        if (ps.has(p) && (p.kind === 'crate' || s.temp)) p.damage({ amount: 9999, type: 'physical' });
      }
    }
  }

  // ---------- avatar ----------
  const rig = makeRig();
  const look = vis?.dressHero(rig);
  let loco: HeroAnim = 'idle', locoSpeed = 0, phase = 0;
  let action: { anim: HeroAnim; t: number; dur: number; hold: boolean } | null = null;
  const cur = P({});
  const avatarState = { form: 'hero' as 'civilian' | 'hero', opacity: 1, scale: 1, aura: null as null | { powerId: PowerId | null; color: THREE.ColorRepresentation; intensity: number } };
  const avatar: HeroAvatar = {
    object: rig.root,
    setLocomotion(a, s) { loco = a; locoSpeed = s; },
    play(anim, o = {}) {
      action = { anim, t: 0, dur: (o.duration ?? 0.45) / (o.speed ?? 1), hold: !!o.hold };
      rec('anim', anim);
    },
    stop(anim) { if (action && (!anim || action.anim === anim)) action = null; },
    socket: (s) => rig.sockets[s] ?? rig.sockets.root,
    socketWorld(s, out = V()) { rig.root.updateMatrixWorld(true); return (rig.sockets[s] ?? rig.sockets.root).getWorldPosition(out); },
    setForm(f) { avatarState.form = f; look?.setForm(f); rec('avatar', 'form'); },
    setAura(powerId, color, intensity) { avatarState.aura = { powerId, color, intensity }; look?.setAura(color, intensity); rec('avatar', 'aura', intensity); },
    setScale(s) { avatarState.scale = s; rig.root.scale.setScalar(s); rec('avatar', 'scale', s); },
    setVisible(v) { rig.root.visible = v; rec('avatar', 'visible', v ? 1 : 0); },
    setOpacity(o) { avatarState.opacity = o; look?.setOpacity(o); rec('avatar', 'opacity', o); },
    flash(c, s = 1) { look?.flash(c, s); rec('avatar', 'flash', s); },
    update(dt) {
      phase += dt * (2 + locoSpeed * 1.1);
      const sw = Math.sin(phase), amp = clamp(locoSpeed / 7, 0, 1.3);
      let tgt: Pose;
      if (loco === 'jump' || loco === 'fall') tgt = P({ aL: 0.4, aR: -0.3, zL: -0.6, zR: 0.6, lL: 0.7, lR: -0.2, fL: 0.6, fR: 0.6 });
      else if (loco === 'fly' || loco === 'flyFast' || loco === 'hover') tgt = P({ aR: loco === 'hover' ? 0 : 2.9, zL: -0.3, zR: 0.3, tx: loco === 'hover' ? 0 : -1.1, lL: 0.2 });
      else tgt = P({ aL: -sw * 0.8 * amp, aR: sw * 0.8 * amp, fL: 0.25 + amp, fR: 0.25 + amp, lL: sw * 0.75 * amp, lR: -sw * 0.75 * amp, tx: -0.18 * amp + Math.sin(ctx.time * 2) * 0.015 });
      let w = 0, spin = 0;
      if (action) {
        action.t += dt;
        const u = action.t / action.dur;
        if (!action.hold && u >= 1) action = null;
        else {
          const pose = POSES[action.anim] ?? (action.anim === 'dead' ? P({ zL: -1.2, zR: 1.2 }) : POSES.castOne);
          w = action.hold ? Math.min(1, action.t * 8) : Math.min(1, u * 6, (1 - u) * 4);
          tgt = tgt.map((v, i) => (amp > 0.3 && (i === 8 || i === 9) && HELD_ANIMS.has(action!.anim) ? v : v + (pose[i] - v) * w));
          if (pose[11]) spin = u * Math.PI * 2;
        }
      }
      const k = 1 - Math.exp(-dt * 22);
      for (let i = 0; i < 12; i++) cur[i] += (tgt[i] - cur[i]) * k;
      rig.armL.rotation.set(cur[0], 0, cur[2]); rig.armR.rotation.set(cur[1], 0, cur[3]);
      rig.foreL.rotation.x = cur[4]; rig.foreR.rotation.x = cur[5];
      rig.torso.rotation.set(cur[6], cur[7], 0);
      rig.legL.rotation.x = cur[8] + cur[10]; rig.legR.rotation.x = cur[9] + cur[10];
      rig.shinL.rotation.x = -(Math.max(0, -sw) * amp * 1.2 + cur[10] * 2 + (loco === 'jump' ? 1 : 0.05));
      rig.shinR.rotation.x = -(Math.max(0, sw) * amp * 1.2 + cur[10] * 2 + (loco === 'jump' ? 0.6 : 0.05));
      rig.hips.position.y = 0.95 - cur[10] * 0.6 + Math.abs(sw) * 0.05 * amp;
      rig.body.rotation.y = spin;
      rig.body.rotation.x = action?.anim === 'dead' ? 1.45 : 0;
      look?.tick?.(dt, loco, locoSpeed, action?.anim ?? null, w);
    },
  };

  // ---------- player ----------
  const player = makeEntity<Player>({ team: 'player', kind: 'player', name: 'Hero', radius: 0.4, height: 1.85, mass: 80, health: 100, object: rig.root });
  const overrides: LocomotionOverride[] = [];
  let aimLock: Entity | Vec3 | null = null;
  let jumpsLeft = 0, dodgeT = 0, dodgeCd = 0, sprintT = 0, sprinting = false, faceT = 0;
  const dodgeDir = V();
  const fwd = (yaw: number, out = V()) => out.set(-Math.sin(yaw), 0, -Math.cos(yaw));
  const yawTo = (d: Vec3) => Math.atan2(-d.x, -d.z);

  function land(speed: number) {
    player.onGround = true; jumpsLeft = player.locomotion.airJumps;
    events.emit('player:landed', { speed, point: player.position.clone() });
    const e = moveEvent('land', 0);
    runMove(e, () => {
      if (speed > 12) playMove(e, speed > 25 ? 'landHard' : 'land', 0.35);
      if (!player.locomotion.noFallDamage && speed > 35) damage(player, { amount: (speed - 35) * 2 * powerScale(player.level), type: 'physical', tags: ['fall'] });
    });
  }
  Object.assign(player, {
    avatar, yaw: 0, onGround: true, flying: false, energy: 100, maxEnergy: 100, locomotion: { ...BASE_LOCOMOTION }, invulnerable: false, controlEnabled: true,
    addOverride(o: LocomotionOverride) {
      overrides.push(o); overrides.sort((a, b) => b.priority - a.priority); rec('override', o.id);
      return () => { const i = overrides.indexOf(o); if (i >= 0) overrides.splice(i, 1); };
    },
    moveAndCollide(dt: number) {
      const p = player.position, v = player.velocity;
      const n = Math.max(1, Math.ceil((v.length() * dt) / 1));
      const wasGround = player.onGround;
      for (let i = 0; i < n; i++) {
        const prevY = p.y;
        p.addScaledVector(v, dt / n);
        const nrm = V();
        if (collide(p, player.radius, player.height, nrm)) { const vn = v.dot(nrm); if (vn < 0) v.addScaledVector(nrm, -vn); }
        const f = floorHeight(p.x, p.z, Math.max(prevY, p.y));
        if (p.y <= f && v.y <= 0) {
          const sp = -v.y; p.y = f; v.y = 0;
          if (!player.onGround) land(sp);
        } else if (p.y > f + 0.05 && wasGround) player.onGround = false;
      }
    },
    wishDir(out = V()) {
      if (!player.controlEnabled) return out.set(0, 0, 0);
      const f = fwd(cam.yaw), r = V(-f.z, 0, f.x);
      return out.set(0, 0, 0).addScaledVector(f, input.move.y).addScaledVector(r, input.move.x);
    },
    aimRay() {
      if (aimLock) {
        const o = V(player.position.x, player.position.y + 1.5, player.position.z);
        const t = aimLock instanceof THREE.Vector3 ? aimLock.clone() : center(aimLock);
        return { origin: o, dir: t.sub(o).normalize() };
      }
      const dir = camera.getWorldDirection(V());
      const origin = camera.position.clone();
      // start the ray level with the player so nothing behind is hit
      const skip = Math.max(0, center(player).sub(origin).dot(dir));
      origin.addScaledVector(dir, skip);
      return { origin, dir };
    },
    aimPoint(maxDist = 120) {
      if (aimLock) {
        if (aimLock instanceof THREE.Vector3) return { point: aimLock.clone(), entity: null, normal: V(0, 1, 0) };
        if (aimLock.alive) { const pt = center(aimLock); return { point: pt, entity: aimLock, normal: center(player).sub(pt).normalize() }; }
        aimLock = null;
      }
      const { origin, dir } = player.aimRay();
      const w = worldRay(origin, dir, maxDist);
      const lim = w ? w.dist : maxDist;
      let ent = ctx.entities.raycast(origin, dir, lim, (e) => hostile('player', e.team))?.entity ?? null;
      if (!ent && cfg.softLock) {
        let best = 0.14;
        for (const e of ctx.entities.hostiles('player', origin, maxDist)) {
          const to = center(e).sub(origin); const a = to.angleTo(dir);
          if (a < best && to.length() < lim + 3) { best = a; ent = e; }
        }
      }
      if (ent) return { point: center(ent), entity: ent, normal: dir.clone().negate() };
      if (w) return { point: w.point, entity: null, normal: w.normal };
      return { point: origin.clone().addScaledVector(dir, maxDist), entity: null, normal: dir.clone().negate() };
    },
    faceAim() {
      const d = aimLock ? player.aimRay().dir : fwd(cam.yaw);
      if (Math.hypot(d.x, d.z) > 1e-3) player.yaw = yawTo(d);
      rig.root.rotation.y = player.yaw; faceT = 0.6;
    },
    spendEnergy(n: number) {
      if (n <= 0) return true;
      if (cfg.infiniteEnergy) { rec('energy', 'spend', n); return true; }
      if (player.energy < n) return false;
      player.energy -= n; rec('energy', 'spend', n); return true;
    },
    teleport(p: Vec3) {
      player.position.copy(p); player.velocity.set(0, 0, 0);
      player.onGround = p.y <= floorHeight(p.x, p.z, p.y) + 0.05;
      rec('teleport', 'player');
    },
  } satisfies Partial<Player>);

  // ---------- camera ----------
  let shakeA = 0, shakeT = 0, kick = 0, kickT = 0, kickD = 1;
  let cine: ((dt: number, c: THREE.PerspectiveCamera) => void) | null = null;
  let fixedCam: { pos: Vec3; target: Vec3 } | null = null;
  const camTarget = V(0, 1.6, 0);
  const cam = {
    camera, yaw: 0, pitch: -0.12, distance: 6,
    shake(i: number, d = 0.3) { shakeA = Math.max(shakeA, clamp(i, 0, 1)); shakeT = Math.max(shakeT, d); rec('camera', 'shake', i); },
    fovKick(deg: number, d = 0.4) { kick = deg; kickT = kickD = d; rec('camera', 'fovKick', deg); },
    setDistance(d: number) { cam.distance = d; },
    setCinematic(fn: typeof cine) { cine = fn; rec('camera', 'cinematic'); },
  };
  ctx.cam = cam;
  function updateCam(dt: number, snap = false) {
    if (cine) { guard('cinematic', () => cine!(dt, camera)); camera.updateMatrixWorld(); return; }
    if (fixedCam) { camera.position.copy(fixedCam.pos); camera.lookAt(fixedCam.target); }
    else {
      const f = fwd(cam.yaw), r = V(-f.z, 0, f.x);
      const want = player.position.clone().add(V(0, 1.7 * avatarState.scale, 0)).addScaledVector(r, 0.7);
      camTarget.lerp(want, snap ? 1 : 1 - Math.exp(-dt * 18));
      const dir = V(f.x * Math.cos(cam.pitch), Math.sin(cam.pitch), f.z * Math.cos(cam.pitch));
      const back = dir.clone().negate();
      const hit = worldRay(camTarget, back, cam.distance);
      camera.position.copy(camTarget).addScaledVector(back, hit ? Math.max(0.5, hit.dist - 0.3) : cam.distance);
      camera.position.y = Math.max(0.3, camera.position.y);
      camera.lookAt(camera.position.clone().add(dir));
    }
    if (shakeT > 0) {
      shakeT -= dt; const a = shakeA * 0.25 * clamp(shakeT * 4, 0, 1);
      camera.position.add(V(Math.sin(ctx.time * 71) * a, Math.sin(ctx.time * 53) * a, 0));
      if (shakeT <= 0) shakeA = 0;
    }
    let fov = 60;
    if (kickT > 0) { kickT -= dt; fov += kick * Math.sin(clamp(kickT / kickD, 0, 1) * Math.PI); }
    if (camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }

  // ---------- render / fx / audio ----------
  const fx: FxState = { flashColor: new THREE.Color(), flash: 0, tintColor: new THREE.Color(), tint: 0, desat: 0, chroma: 0, speed: 0, wave: { point: V(), t: 1, strength: 0, radius: 10 } };
  const env: Record<string, { a: number; t: number; d: number }> = {};
  const setEnv = (k: string, a: number, d: number) => { env[k] = { a, t: 0, d: Math.max(0.01, d || 0.3) }; };
  const getEnv = (k: string, dt: number, hold = false) => {
    const e = env[k]; if (!e) return 0;
    e.t += dt; const u = e.t / e.d;
    if (u >= 1) { delete env[k]; return 0; }
    return e.a * (hold ? Math.min(1, u * 8, (1 - u) * 4) : 1 - u);
  };
  let stopT = 0, stopScale = 1, slowT = 0, slowScale = 1;
  const lights: LightHandle[] = [];
  const sunDir = V().setFromSphericalCoords(1, THREE.MathUtils.degToRad(76), THREE.MathUtils.degToRad(180 - 130)).normalize();
  ctx.render = {
    renderer: vis?.renderer ?? fake('renderer'), scene,
    fx: {
      flash(c, s, d) { fx.flashColor.set(c); setEnv('flash', clamp(s, 0, 1), d); rec('fx', 'flash', s); },
      shockwave(p, s, d, r = 12) { fx.wave.point.copy(p); fx.wave.radius = r; setEnv('wave', s, d); rec('fx', 'shockwave', s); },
      chromatic(s, d) { setEnv('chroma', s, d); rec('fx', 'chromatic', s); },
      speedLines(s) { if (s > 0 && fx.speed === 0) rec('fx', 'speedLines', s); fx.speed = clamp(s, 0, 1); },
      desaturate(a, d) { setEnv('desat', clamp(a, 0, 1), d); rec('fx', 'desaturate', a); },
      tint(c, a, d) { fx.tintColor.set(c); setEnv('tint', clamp(a, 0, 1), d); rec('fx', 'tint', a); },
      hitStop(d, s = 0.05) { stopT = Math.min(d, 0.5); stopScale = s; rec('fx', 'hitStop', d); },
      slowMo(s, d) { slowScale = s; slowT = d; rec('fx', 'slowMo', d); },
    },
    light(p, color, intensity, range, duration) {
      const h: LightHandle = { position: p.clone(), intensity, color: new THREE.Color(color), range: clamp(range || 10, 1, 200), age: 0, duration, alive: true, release() { h.alive = false; } };
      lights.push(h); if (lights.length > 64) lights.shift()!.alive = false;
      rec('light', 'point', intensity);
      return h;
    },
    timeOfDay: 17.5,
    setTimeOfDay(h) { ctx.render.timeOfDay = h; ctx.render.uniforms.night.value = h < 6 || h > 19.5 ? 1 : 0; vis?.setTimeOfDay?.(h); rec('weather', 'timeOfDay', h); },
    sunDirection: sunDir,
    setWeather(w) { vis?.setWeather?.(w); rec('weather', Object.keys(w).join('+') || 'set', 1, w); },
    uniforms: { time: { value: 0 }, night: { value: 0 }, fogColor: { value: new THREE.Color(0xc9b29a) }, sunDir: { value: sunDir }, sunColor: { value: new THREE.Color(0xffc58a) } },
  };
  const loops = new Set<object>();
  ctx.audio = {
    play(name, o = {}) {
      rec('sound', name, o.volume ?? 1);
      vis?.sound?.(name, o.volume ?? 1, o.pitch ?? 1);
      const h = { stop() { loops.delete(h); }, setPosition() {}, setVolume() {}, setPitch() {} };
      if (o.loop) loops.add(h);
      return h;
    },
    setMusic(s) { rec('sound', `music.${s}`); }, setIntensity() {}, setVolume() {},
  };

  // ---------- base kit ----------
  const kitMods: BaseKitModifier[] = [];
  const stats: BaseKitStats = { ...BASE_KIT };
  let held: Prop | Entity | null = null;
  let combo = 0, comboT = 0, meleeCd = 0;
  const isProp = (x: Prop | Entity): x is Prop => 'launch' in x;
  const recompute = () => { Object.assign(stats, BASE_KIT); for (const m of kitMods) guard(`stats ${m.id}`, () => m.stats?.(stats)); };
  function moveEvent(move: BaseMove, step: number, base = 0, extra: Partial<BaseMoveEvent> = {}): BaseMoveEvent {
    return {
      move, step, origin: center(player), dir: fwd(player.yaw), targets: [], cancelled: false,
      damage: { amount: base * powerScale(player.level), type: base ? stats.meleeType : 'physical', source: player, abilityId: `base.${move}`, tags: base ? ['melee'] : [move] },
      ...extra,
    };
  }
  function runMove(e: BaseMoveEvent, body: () => void) {
    rec('move', e.move);
    for (const m of [...kitMods]) if (m.before) { rec('kitBefore', m.id, 1, e.move); guard(`before ${m.id}`, () => m.before!(e)); }
    if (!e.cancelled) body();
    for (const m of [...kitMods]) if (m.after) { rec('kitAfter', m.id, 1, e.move); guard(`after ${m.id}`, () => m.after!(e)); }
    return e;
  }
  function playMove(e: BaseMoveEvent, def: HeroAnim, dur = 0.4, hold = false) {
    let a: HeroAnim | null = null;
    for (const m of kitMods) { a = m.anim?.(e.move, e.step) ?? null; if (a) break; }
    avatar.play(a ?? def, { duration: dur, hold });
  }
  function melee(force?: BaseMove) {
    if (meleeCd > 0 && !force) return;
    player.faceAim();
    const near = ctx.entities.hostiles('player', player.position, stats.meleeRange + 4)
      .filter((e) => center(e).sub(center(player)).setY(0).angleTo(fwd(player.yaw)) < 1.3)
      .sort((a, b) => a.position.distanceTo(player.position) - b.position.distanceTo(player.position))[0];
    if (near) player.yaw = yawTo(near.position.clone().sub(player.position));
    let move: BaseMove, step = combo;
    if (force) move = force;
    else if (!player.onGround) { move = 'airAttack'; step = 0; }
    else if (sprinting) { move = 'sprintAttack'; step = 0; }
    else {
      const n = Math.max(1, Math.round(stats.comboLength));
      step = combo % n;
      move = step === n - 1 ? 'finisher' : step === n - 2 && n > 2 ? 'kick' : 'punch';
      combo = (step + 1) % n; comboT = 1.2;
    }
    const [base, kb, anim, cd]: [number, number, HeroAnim, number] = ({
      punch: [8, 1.5, step % 2 ? 'punchAlt' : 'punch', 0.3], kick: [11, 4, 'kick', 0.38], finisher: [16, 10, 'uppercut', 0.55],
      airAttack: [12, 4, 'slam', 0.45], sprintAttack: [14, 10, 'dash', 0.5],
    } as any)[move] ?? [8, 2, 'punch', 0.3];
    meleeCd = cd / Math.max(0.1, stats.meleeSpeed);
    const dir = fwd(player.yaw);
    const o = center(player);
    const targets = ctx.entities.hostiles('player', o, stats.meleeRange).filter((e) => {
      const to = e.position.clone().sub(player.position).setY(0);
      return to.length() < e.radius + 0.6 || to.angleTo(dir) <= stats.meleeArc;
    });
    const e = moveEvent(move, step, base * stats.meleeDamage, { targets, dir });
    e.damage.knockback = dir.clone().multiplyScalar(kb * stats.meleeKnockback).setY(move === 'finisher' ? 5 * stats.meleeKnockback : 0);
    events.emit('ability:cast', { abilityId: 'base.melee', powerId: 'base', point: o.clone().addScaledVector(dir, 1.5) });
    runMove(e, () => {
      playMove(e, anim, cd / Math.max(0.1, stats.meleeSpeed) + 0.1);
      if (near && player.onGround) { const gap = bodyDist(near, o); if (gap > 0.8) player.velocity.addScaledVector(dir, Math.min(14, gap * 5)); }
      if (move === 'airAttack') player.velocity.y = Math.min(player.velocity.y, -14);
      for (const t of e.targets) damage(t, { ...e.damage, point: center(t) });
      const at = o.clone().addScaledVector(e.dir, Math.min(stats.meleeRange, 1.5));
      if (stats.meleeDestruction > 0) ctx.destruction.impact({ point: at, radius: stats.meleeRange, power: stats.meleeDestruction, type: e.damage.type, dir: e.dir.clone(), byPlayer: true });
      else for (const p of ctx.props.query(at, 0.8)) if (p.kind === 'crate') p.damage(e.damage);
      ctx.audio.play(e.targets.length ? 'impact.punch' : 'whoosh', { at: o });
    });
  }
  function grabOrThrow() {
    player.faceAim();
    if (held) {
      const h = held;
      const aim = player.aimPoint(80).point;
      const dir = aim.clone().sub(h.position).normalize();
      const e = moveEvent('throw', 0, (12 + Math.log10(Math.max(10, h.mass)) * 4) * stats.throwDamage, { dir, origin: h.position.clone(), prop: isProp(h) ? h : undefined, targets: isProp(h) ? [] : [h] });
      e.damage.tags = ['thrown']; e.damage.type = 'physical';
      events.emit('ability:cast', { abilityId: 'base.throw', powerId: 'base', point: aim });
      runMove(e, () => {
        held = null; avatar.stop('carry'); playMove(e, 'throw', 0.4);
        const v = e.dir.clone().normalize().multiplyScalar(28 * stats.throwSpeed); v.y += 2;
        if (isProp(h)) h.launch(v, player, { ...e.damage });
        else { h.setHeld(false); h.removeStatus('held'); h.velocity.copy(v); st(h).thrown = { by: player, info: { ...e.damage }, t: 0 }; st(h).air = true; rec('propLaunch', 'enemy', v.length(), h); }
        ctx.audio.play('whoosh', { at: h.position });
      });
      if (e.cancelled && held === h && !(isProp(h) ? h.held : st(h).held)) held = null;
      return;
    }
    const o = center(player);
    const prop = ctx.props.query(o, stats.grabRange, stats.maxLiftMass).find((p) => !p.held);
    const enemy = stats.canGrabEnemies ? ctx.entities.hostiles('player', o, stats.grabRange)
      .filter((e) => e.mass <= stats.maxGrabEnemyMass && !e.tags.has('boss'))
      .sort((a, b) => a.position.distanceTo(o) - b.position.distanceTo(o))[0] : undefined;
    const useEnemy = enemy && (!prop || enemy.position.distanceTo(o) < prop.position.distanceTo(o));
    const e = moveEvent('grab', 0, 0, { prop: useEnemy ? undefined : prop, targets: useEnemy ? [enemy!] : [] });
    if (!e.prop && !e.targets.length) {
      // Give modifiers a chance to supply something (e.prop = ctx.props.spawn(...)).
      for (const m of [...kitMods]) if (m.before) guard(`before ${m.id}`, () => m.before!(e));
      if (e.cancelled || (!e.prop && !e.targets.length)) { if (e.cancelled) for (const m of [...kitMods]) guard(`after ${m.id}`, () => m.after?.(e)); return; }
      doGrab(e);
      for (const m of [...kitMods]) if (m.after) { rec('kitAfter', m.id, 1, e.move); guard(`after ${m.id}`, () => m.after!(e)); }
      return;
    }
    runMove(e, () => doGrab(e));
  }
  function doGrab(e: BaseMoveEvent) {
    const h = e.prop ?? e.targets[0]; if (!h) return;
    held = h; h.setHeld(true, player);
    if (!isProp(h)) h.addStatus({ id: 'held', duration: 30, magnitude: 1, source: player });
    playMove(e, 'carry', 0.3, true);
    events.emit('ability:cast', { abilityId: 'base.throw', powerId: 'base', point: h.position.clone() });
  }
  function dropHeld() {
    if (!held) return;
    held.setHeld(false); if (!isProp(held)) held.removeStatus('held');
    held = null; avatar.stop('carry');
  }
  function dodge(force = false) {
    if (dodgeCd > 0 && !force) return;
    const d = player.wishDir(); if (d.lengthSq() < 0.01) fwd(player.yaw, d).negate();
    d.normalize();
    const e = moveEvent('dodge', 0, 0, { dir: d });
    dodgeCd = 0.6;
    runMove(e, () => { dodgeDir.copy(e.dir).setY(0).normalize(); dodgeT = 0.25; playMove(e, 'dodge', 0.3); ctx.audio.play('whoosh'); });
  }
  function jump() {
    if (!player.onGround && jumpsLeft <= 0) return;
    const e = moveEvent('jump', player.onGround ? 0 : 1);
    runMove(e, () => {
      if (!player.onGround) jumpsLeft--; else jumpsLeft = player.locomotion.airJumps;
      player.velocity.y = player.locomotion.jumpSpeed; player.onGround = false;
    });
  }
  const icon = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="${d}"/></svg>`;
  const kit: BaseKit = {
    stats,
    abilities: [
      { id: 'base.melee', name: 'Melee', description: 'Punch combo', powerId: 'base', icon: icon('M7 11V7a2 2 0 014 0v4m0-5a2 2 0 014 0v5m0-3a2 2 0 014 0v6a7 7 0 01-7 7h-1a6 6 0 01-6-6v-3a2 2 0 012-1z'), kind: 'instant', cooldown: 0, energy: 0, preferredSlot: 'primary', activate: () => melee() },
      { id: 'base.throw', name: 'Grab / Throw', description: 'Grab and throw', powerId: 'base', icon: icon('M4 14h8v7H4zM10 9c2-5 7-6 10-4m0 0l-1 4m1-4l-4-1'), kind: 'instant', cooldown: 0, energy: 0, preferredSlot: 'secondary', activate: () => grabOrThrow() },
    ],
    addModifier(m) {
      kitMods.push(m); kitMods.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0));
      rec('kitModifier', m.id); recompute();
      return () => { const i = kitMods.indexOf(m); if (i >= 0) { kitMods.splice(i, 1); recompute(); } };
    },
    held: () => held,
    perform(m) { if (m === 'melee') melee(undefined); else if (m === 'grabOrThrow') grabOrThrow(); else dodge(); },
  };
  ctx.kit = kit;
  ctx.player = player;

  function stepPlayer(dt: number) {
    player.energy = cfg.infiniteEnergy ? player.maxEnergy : Math.min(player.maxEnergy, player.energy + 12 * dt);
    meleeCd -= dt; dodgeCd -= dt; faceT -= dt;
    if ((comboT -= dt) <= 0) combo = 0;
    if (!player.alive) {
      const s = st(player); s.deadT += dt;
      if (cfg.autoRespawn && s.deadT > 2) respawn();
      return;
    }
    let driven = false;
    for (const o of [...overrides]) if (guard(`override ${o.id}`, () => o.update(dt, player))) { driven = true; rec('overrideDrive', o.id, dt); break; }
    const L = player.locomotion, v = player.velocity;
    if (!driven) {
      const can = player.controlEnabled && !disabled(player);
      const w = can ? player.wishDir() : V();
      const moving = w.lengthSq() > 0.01;
      const wantSprint = can && moving && input.down('sprint');
      if (wantSprint && !sprinting) sprintT = 0;
      sprinting = wantSprint;
      if (sprinting && (sprintT -= dt) <= 0) { sprintT = 0.5; runMove(moveEvent('sprint', 0, 0, { dir: w.clone().normalize() }), () => {}); }
      if (can && input.pressed('jump')) jump();
      if (can && input.pressed('dodge')) dodge();
      if (dodgeT > 0) { dodgeT -= dt; v.x = dodgeDir.x * 20; v.z = dodgeDir.z * 20; }
      else {
        const sp = (sprinting ? L.sprintSpeed : L.runSpeed) * speedMul(player);
        const acc = L.acceleration * (player.onGround ? 1 : L.airControl) * dt * (v.length() > sp * 1.5 && player.onGround ? 0.5 : 1);
        const dx = w.x * sp - v.x, dz = w.z * sp - v.z, dl = Math.hypot(dx, dz);
        if (dl > 1e-5) { const k = Math.min(1, acc / dl); v.x += dx * k; v.z += dz * k; }
      }
      if (L.canHover && !player.onGround && input.down('jump') && v.y < 0) v.y *= 0.8;
      else if (!player.onGround || v.y > 0) v.y = Math.max(-L.maxFallSpeed, v.y - L.gravity * dt);
      if (v.y > 0) player.onGround = false;
      player.moveAndCollide(dt);
      if (moving && faceT <= 0 && dodgeT <= 0) {
        let d = yawTo(w) - player.yaw; d = Math.atan2(Math.sin(d), Math.cos(d));
        player.yaw += d * (1 - Math.exp(-dt * 14));
      }
      const hs = Math.hypot(v.x, v.z);
      avatar.setLocomotion(!player.onGround ? (player.flying ? 'fly' : v.y > 0 ? 'jump' : 'fall') : hs < 0.5 ? 'idle' : hs > L.runSpeed * 1.2 ? 'sprint' : hs > 3 ? 'run' : 'walk', hs);
    }
    rig.root.rotation.y = player.yaw;
    if (held) {
      if (isProp(held) ? !ps.has(held) || !held.held : !held.alive || !st(held).held) { held = null; avatar.stop('carry'); }
      else {
        const f = fwd(player.yaw);
        const off = isProp(held) ? 0.4 + held.radius * 0.5 : 0.8;
        held.position.copy(player.position).addScaledVector(f, off);
        held.position.y += player.height + (isProp(held) ? ps.get(held)!.half + 0.2 : 0.2);
      }
    }
  }
  function respawn() {
    player.alive = true; player.health = player.maxHealth; player.energy = player.maxEnergy; player.statuses.clear();
    st(player).deadT = 0; st(player).held = false; avatar.stop(); player.velocity.set(0, 0, 0);
    events.emit('player:respawned', {});
  }

  // ---------- powers ----------
  const defs = new Map<PowerId, PowerDef>(pack.powers.map((p) => [p.id, p]));
  const placeholder = new Set<PowerId>();
  const owned: PowerId[] = [];
  const ranks = new Map<string, number>();
  const virtualPts = new Map<PowerId, number>();
  const forced = new Set<string>();
  const runtimes = new Map<string, Runtime>();
  const abilityOwner = new Map<string, string>();
  const equipped = new Map<SlotId, string>();
  const cds = new Map<string, number>();
  const active = new Map<string, { def: AbilityDef; t: number; auto: number; slot?: SlotId }>();
  const nodeIndex = new Map<string, { def: PowerDef; node: TalentNode }>();
  for (const d of pack.powers) for (const n of d.talents) nodeIndex.set(n.id, { def: d, node: n });

  const invested = (id: PowerId) => {
    if (virtualPts.has(id)) return virtualPts.get(id)!;
    let n = 0; for (const t of defs.get(id)?.talents ?? []) n += ranks.get(t.id) ?? 0; return n;
  };
  const masteryOf = (id: PowerId) => clamp(invested(id) / TREE_COST, 0, 1);
  function makeRuntime(key: string, powerId: PowerId | 'synergy', inv: number, mastery: number): Runtime {
    const rt: Runtime = {
      key, ctx, player, powerId, invested: inv, mastery, state: {}, tasks: [], cleanup: [], disposed: false,
      rank: (id) => ranks.get(id) ?? 0, has: (id) => (ranks.get(id) ?? 0) > 0,
      dmg: (b) => b * powerScale(player.level),
      run(fn) { const t = { fn, t: 0, dead: false }; if (!rt.disposed) rt.tasks.push(t); rec('run', key); return () => { t.dead = true; }; },
      after(sec, fn) {
        let left = sec;
        const t = { fn: (dt: number) => { left -= dt; if (left <= 0) { t.dead = true; fn(); return false; } }, t: 0, dead: false };
        if (!rt.disposed) rt.tasks.push(t);
        return () => { t.dead = true; };
      },
      onDispose(fn) { if (rt.disposed) guard(`dispose ${key}`, fn); else rt.cleanup.push(fn); },
      dispose() {
        if (rt.disposed) return;
        rt.disposed = true; rt.tasks.length = 0;
        for (const fn of rt.cleanup.reverse()) guard(`dispose ${key}`, fn);
        rt.cleanup.length = 0;
      },
    };
    return rt;
  }
  const baseRt = makeRuntime('base', 'synergy', 0, 0);
  const activeSynergies = () => pack.synergies.filter((s) => forced.has(s.id) || s.powers.every((p) => owned.includes(p) && invested(p) >= (s.requiresPoints ?? 5)));
  function unlocked(): AbilityDef[] {
    const out = [...kit.abilities];
    for (const id of owned) {
      const d = defs.get(id)!;
      const ids = new Set([d.baseAbility, ...d.talents.filter((t) => t.grants && ranks.get(t.id)).map((t) => t.grants!)]);
      for (const a of d.abilities) if (ids.has(a.id)) out.push(a);
    }
    for (const s of activeSynergies()) if (s.ability) out.push(s.ability);
    return out;
  }
  function findAbility(id: string): AbilityDef | undefined {
    return kit.abilities.find((a) => a.id === id) ?? pack.powers.flatMap((p) => p.abilities).find((a) => a.id === id) ?? pack.synergies.find((s) => s.ability?.id === id || s.id === id)?.ability;
  }
  function autoEquip() {
    const list = unlocked();
    for (const [s, id] of [...equipped]) if (!list.some((a) => a.id === id)) equipped.delete(s);
    const free: SlotId[] = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6'];
    const has = (id: string) => [...equipped.values()].includes(id);
    const order = [...list.filter((a) => a.powerId !== 'base'), ...list.filter((a) => a.powerId === 'base')];
    for (const a of order) {
      if (has(a.id)) continue;
      let slot = a.preferredSlot && !equipped.has(a.preferredSlot) ? a.preferredSlot : undefined;
      if (!slot && a.preferredSlot && (a.preferredSlot === 'primary' || a.preferredSlot === 'secondary') && equipped.get(a.preferredSlot)?.startsWith('base.')) {
        const moved = equipped.get(a.preferredSlot)!; equipped.set(a.preferredSlot, a.id);
        const f = free.find((s) => !equipped.has(s)); if (f) equipped.set(f, moved);
        continue;
      }
      slot ??= (a.powerId === 'synergy' ? (['synergy1', 'synergy2', ...free] as SlotId[]) : [...free, 'utility' as SlotId]).find((s) => !equipped.has(s));
      if (slot) equipped.set(slot, a.id);
    }
  }
  function uninstall() {
    for (const id of [...active.keys()]) endAbility(id);
    for (const rt of [...runtimes.values()].reverse()) rt.dispose();
    runtimes.clear(); abilityOwner.clear();
  }
  function reinstall() {
    uninstall();
    Object.assign(player.locomotion, BASE_LOCOMOTION);
    for (const id of owned) {
      const d = defs.get(id)!;
      const rt = makeRuntime(id, id, invested(id), masteryOf(id));
      runtimes.set(id, rt);
      for (const a of d.abilities) abilityOwner.set(a.id, id);
      guard(`install ${id}`, () => d.install(rt));
    }
    for (const s of activeSynergies()) {
      const inv = s.powers.reduce((n, p) => n + invested(p), 0) / s.powers.length;
      const m = s.powers.reduce((n, p) => n + masteryOf(p), 0) / s.powers.length;
      const rt = makeRuntime(s.id, 'synergy', inv, m);
      runtimes.set(s.id, rt);
      if (s.ability) abilityOwner.set(s.ability.id, s.id);
      guard(`install ${s.id}`, () => s.install?.(rt));
    }
    recompute();
    jumpsLeft = player.locomotion.airJumps;
    autoEquip();
    events.emit('loadout:changed', {});
  }
  const rtFor = (a: AbilityDef) => runtimes.get(abilityOwner.get(a.id) ?? '') ?? baseRt;

  function startAbility(a: AbilityDef, o: { force?: boolean; auto?: number; slot?: SlotId } = {}): boolean {
    if (!player.alive) return false;
    const cur = active.get(a.id);
    if (cur) { if (a.kind === 'toggle') { endAbility(a.id); return true; } return false; }
    if (a.powerId === 'base') { a.activate(ctx, baseRt); return true; }
    if (!o.force) {
      if (!cfg.noCooldowns && (cds.get(a.id) ?? 0) > 0) return false;
      if (!cfg.infiniteEnergy && player.energy < a.energy) return false;
    }
    const rt = rtFor(a);
    player.faceAim();
    let ok: boolean | void = false;
    ok = guard(`activate ${a.id}`, () => a.activate(ctx, rt) ?? true);
    if (!ok) return false;
    if (o.force) { if (a.energy > 0) { rec('energy', 'spend', a.energy); player.energy = Math.max(0, player.energy - a.energy); } }
    else player.spendEnergy(a.energy);
    if (a.anim) avatar.play(a.anim, { hold: a.kind === 'hold' || a.kind === 'charge' });
    rec('cast', a.id);
    events.emit('ability:cast', { abilityId: a.id, powerId: a.powerId, point: player.aimPoint(a.range ?? 80).point });
    if (a.kind === 'instant') cds.set(a.id, a.cooldown);
    else active.set(a.id, { def: a, t: 0, auto: o.auto ?? Infinity, slot: o.slot });
    return true;
  }
  function endAbility(id: string) {
    const s = active.get(id); if (!s) return;
    active.delete(id);
    if (s.def.anim) avatar.stop(s.def.anim);
    rec('release', id, s.t);
    guard(`release ${id}`, () => s.def.release?.(ctx, rtFor(s.def), s.t));
    cds.set(id, s.def.cooldown);
  }
  function stepPowers(dt: number) {
    for (const [id, c] of cds) { if (c - dt <= 0) cds.delete(id); else cds.set(id, c - dt); }
    if (player.controlEnabled && player.alive) {
      for (const slot of SLOTS) {
        const id = equipped.get(slot); if (!id) continue;
        const a = findAbility(id); if (!a) continue;
        if (input.pressed(slot)) startAbility(a, { slot });
        else if (input.down(slot) && a.kind === 'instant' && (id === 'base.melee' || (slot === 'primary' && a.cooldown <= 1))) startAbility(a, { slot });
      }
      if (input.pressed('interact')) grabOrThrow();
    }
    for (const [id, s] of [...active]) {
      s.t += dt;
      guard(`sustain ${id}`, () => s.def.sustain?.(ctx, rtFor(s.def), dt, s.t));
      if (!active.has(id)) continue;
      if (s.t >= s.auto || !player.alive || (s.slot && s.def.kind !== 'toggle' && !input.down(s.slot))) endAbility(id);
    }
    for (const rt of [...runtimes.values(), baseRt]) {
      if (!rt.tasks.length) continue;
      for (const t of [...rt.tasks]) {
        if (t.dead || rt.disposed) continue;
        t.t += dt;
        let r: boolean | void = false;
        r = guard(`run ${rt.key}`, () => t.fn(dt, t.t) ?? true);
        if (r === false || r === undefined) t.dead = true;
      }
      rt.tasks = rt.tasks.filter((t) => !t.dead);
    }
  }

  function ensureDef(id: PowerId) {
    if (defs.has(id)) return;
    placeholder.add(id);
    defs.set(id, { id, name: id, tagline: 'placeholder', description: '', color: '#888888', color2: '#444444', damageType: 'physical', icon: '', branches: [], baseAbility: '', abilities: [], talents: [], install() {} });
  }
  ctx.powers = {
    defs, synergies: pack.synergies,
    owned: () => [...owned],
    grant(id) { if (owned.includes(id)) return; ensureDef(id); owned.push(id); reinstall(); },
    rank: (id) => ranks.get(id) ?? 0,
    invested,
    canLearn(id) {
      const n = nodeIndex.get(id); if (!n || !owned.includes(n.def.id)) return false;
      return (ranks.get(id) ?? 0) < n.node.maxRank && state.talentPoints > 0 && (n.node.requires ?? []).every((r) => ranks.get(r)) && invested(n.def.id) >= (n.node.requiresPoints ?? 0);
    },
    learn(id) {
      if (!ctx.powers.canLearn(id)) return false;
      const r = (ranks.get(id) ?? 0) + 1; ranks.set(id, r); state.talentPoints--;
      reinstall(); events.emit('talent:changed', { powerId: nodeIndex.get(id)!.def.id, nodeId: id, rank: r });
      return true;
    },
    respec() { for (const r of ranks.values()) state.talentPoints += r; ranks.clear(); reinstall(); },
    unlockedAbilities: unlocked,
    activeSynergies,
    slots: (): SlotState[] => SLOTS.map((slot) => {
      const id = equipped.get(slot); const a = id ? findAbility(id) ?? null : null;
      const cd = a && !cfg.noCooldowns ? cds.get(a.id) ?? 0 : 0;
      return { slot, ability: a, cooldown: cd, cooldownMax: a?.cooldown ?? 0, active: !!a && active.has(a.id), usable: !!a && cd <= 0 && (cfg.infiniteEnergy || player.energy >= a.energy) };
    }),
    equip(slot, id) {
      if (id) { for (const [s, x] of [...equipped]) if (x === id) equipped.delete(s); equipped.set(slot, id); } else equipped.delete(slot);
      events.emit('loadout:changed', {});
    },
    runtime: (id) => runtimes.get(id) ?? null,
  };

  // ---------- monsters & city ----------
  function spawnMonster(kind: string, p: Vec3, o: SpawnOpts): Entity {
    const info = CATALOG.find((c) => c.kind === kind) ?? { ...CATALOG[0], kind, name: kind };
    const boss = info.tags.includes('boss');
    const sc = boss ? 4 : o.elite ? 1.4 : info.kind === 'stalker' || info.kind === 'flyer' ? 0.85 : 1;
    const e = makeEntity({
      team: 'monster', kind: info.kind, name: info.name, level: o.level, pos: p, radius: 0.55 * sc, height: 2.1 * sc, mass: 120 * sc * sc * sc,
      health: 40 * powerScale(o.level) * (boss ? 60 : o.elite ? 4 : 1), tags: [...info.tags, ...(o.elite ? ['elite'] : [])],
    });
    for (const w of info.weaknesses) e.resist[w] = 1.5;
    for (const r of info.resistances) e.resist[r] = 0.5;
    if (e.tags.has('flying') && e.position.y < 1) e.position.y = 5;
    e.object.rotation.y = yawTo(player.position.clone().sub(e.position));
    st(e).group = o.group;
    vis?.dressMonster(e);
    rec('spawn', info.kind, 1, e);
    ctx.entities.add(e);
    if (boss) events.emit('boss:spawned', { entity: e });
    return e;
  }
  const monstersAlive = (g?: string) => ents.filter((e) => e !== player && e.alive && e.team !== 'civilian' && es.get(e)?.origTeam === 'monster' && (!g || st(e).group === g));
  ctx.monsters = {
    catalog: CATALOG, ambientSpawning: false, spawn: spawnMonster,
    spawnGroup(p, level, budget, o = {}) {
      const kinds = o.kinds?.length ? o.kinds : ['brute', 'stalker', 'spitter'];
      const n = Math.max(1, Math.round(budget));
      return Array.from({ length: n }, (_, i) => {
        const a = (i / n) * Math.PI * 2, r = n > 1 ? 2 + n * 0.4 : 0;
        return spawnMonster(kinds[i % kinds.length], V(p.x + Math.cos(a) * r, p.y, p.z + Math.sin(a) * r), { level, group: o.group, alert: o.alert });
      });
    },
    spawnBoss: (p, level, kind = 'colossus') => spawnMonster(CATALOG.some((c) => c.kind === kind) ? kind : 'colossus', p, { level }),
    alive: monstersAlive,
    despawn(g) { for (const e of [...ents]) if (e !== player && st(e).origTeam === 'monster' && (!g || st(e).group === g)) ctx.entities.remove(e); },
    convert(e, duration) {
      const s = st(e); e.team = 'ally'; s.convertT = duration; s.dummy = false; s.ai = true;
      rec('convert', e.kind, duration, e);
    },
  };
  ctx.city = {
    density: 0, alarm(_p, r) { rec('alarm', 'alarm', r); },
    civiliansNear: (p, r) => ctx.entities.query(p, r, (e) => e.team === 'civilian'),
    clear(p, r) { for (const e of ctx.city.civiliansNear(p, r)) ctx.entities.remove(e); },
  };

  function stepEntities(dt: number) {
    for (const e of [...ents]) {
      if (e === player) { tickStatuses(e, dt); continue; }
      const s = st(e);
      if (!e.alive) {
        s.deadT += dt;
        if (!headless) { e.object.rotation.x = Math.min(1.4, s.deadT * 5); if (s.deadT > 1) e.position.y -= dt; }
        if (s.deadT > (headless ? 0.1 : 1.6)) ctx.entities.remove(e);
        continue;
      }
      tickStatuses(e, dt);
      if (!e.alive) continue;
      if (s.convertT > 0 && (s.convertT -= dt) <= 0) e.team = s.origTeam;
      if (!s.held && !e.statuses.has('held')) {
        const v = e.velocity, p = e.position;
        const flying = e.tags.has('flying') && !disabled(e);
        const floor = floorHeight(p.x, p.z, p.y + 0.5);
        if (e.statuses.has('lift')) {
          const h = Math.max(2, mag(e, 'lift') > 1 ? mag(e, 'lift') : 3);
          p.y += (floor + h - p.y) * (1 - Math.exp(-dt * 5)); v.multiplyScalar(0.9); s.air = true;
        } else {
          const grounded = p.y <= floor + 0.05 && v.y <= 0;
          const ai = (cfg.ai || e.team === 'ally') && s.ai && !s.dummy;
          if (ai && !disabled(e) && (grounded || flying) && !s.thrown) {
            const tgt = ctx.entities.hostiles(e.team, p, 80).filter((t) => !t.statuses.has('stealth')).sort((a, b) => a.position.distanceTo(p) - b.position.distanceTo(p))[0];
            if (tgt) {
              const to = tgt.position.clone().sub(p).setY(0); const d = to.length(); to.normalize();
              const reach = e.tags.has('ranged') ? 14 : e.radius + tgt.radius + 1;
              const fear = e.statuses.has('fear') ? -1 : 1;
              const sp = (d > reach || fear < 0 ? 4.5 : 0) * speedMul(e) * fear;
              v.x += (to.x * sp - v.x) * (1 - Math.exp(-dt * 8)); v.z += (to.z * sp - v.z) * (1 - Math.exp(-dt * 8));
              e.object.rotation.y = yawTo(to);
              if ((s.atk -= dt) <= 0 && d <= reach + 0.5 && fear > 0) {
                s.atk = 1.5;
                if (!(e.statuses.has('blind') && rand() < 0.5)) {
                  e.object.userData.attackT = ctx.time;
                  damage(tgt, { amount: 6 * powerScale(e.level) * (e.tags.has('boss') ? 3 : 1), type: 'physical', source: e, abilityId: 'monster.attack', tags: ['melee'] });
                }
              }
            } else { v.x *= 0.9; v.z *= 0.9; }
          } else if (grounded || (flying && !s.thrown)) { const k = Math.exp(-dt * 6); v.x *= k; v.z *= k; }
          if (flying && !s.thrown) v.y += ((floor + 5 - p.y) * 2 - v.y) * (1 - Math.exp(-dt * 3));
          else if (!grounded || v.y > 0) v.y -= 22 * dt;
          p.addScaledVector(v, dt);
          const n = V();
          const wall = collide(p, e.radius, e.height, n);
          if (wall) { const vn = v.dot(n); if (vn < 0) v.addScaledVector(n, -vn * 1.3); }
          let landed = false;
          if (p.y <= floor) { p.y = floor; if (v.y < 0) { landed = s.air; v.y = 0; } s.air = false; }
          if (s.thrown) {
            s.thrown.t += dt;
            const other = ctx.entities.hostiles(s.thrown.by?.team ?? 'player', center(e), e.radius).find((o) => o !== e);
            if (other || wall || landed || s.thrown.t > 4) {
              const info = s.thrown.info; s.thrown = undefined;
              if (other) damage(other, info);
              damage(e, info);
              ctx.destruction.impact({ point: p.clone(), radius: 2, power: 6, type: info.type, byPlayer: true });
            }
          }
        }
      }
      vis?.animate?.(e, dt, ctx.time);
    }
  }

  // ---------- game ----------
  const state: GameState = { phase: 'playing', level: 1, xp: 0, xpToNext: 100, talentPoints: 0, pendingPicks: 0, cityHealth: 1, kills: 0, objectives: [], stats: {} };
  function setLevel(l: number) {
    l = clamp(Math.round(l), 1, MAX_LEVEL);
    state.level = player.level = l;
    player.maxHealth = player.health = 100 * powerScale(l);
    state.talentPoints = Math.max(0, l - [...ranks.values()].reduce((a, b) => a + b, 0));
  }
  ctx.game = {
    state,
    addXp(n, reason) { state.xp += n; events.emit('xp:gained', { amount: n, reason }); },
    setPhase(p: GamePhase) { state.phase = p; events.emit('game:phase', { phase: p }); },
    offerPowers() { const o = pack.powers.map((p) => p.id).filter((id) => !owned.includes(id)); events.emit('power:offered', { options: o }); return o; },
    choosePower(id) { ctx.powers.grant(id); events.emit('power:chosen', { powerId: id }); },
    save() {}, load: () => false,
  };

  // ---------- controls ----------
  const resolveNode = (d: PowerDef, id: string) => d.talents.find((t) => t.id === id) ?? d.talents.find((t) => t.id === `${d.id}.${id}` || t.id.endsWith(`.${id}`));
  function clearLoadout() {
    owned.length = 0; ranks.clear(); virtualPts.clear(); forced.clear(); equipped.clear(); cds.clear();
    for (const id of placeholder) defs.delete(id);
    placeholder.clear();
  }
  function addPower(id: PowerId, nodes: string[]) {
    const d = defs.get(id); if (!d) throw new Error(`Unknown power '${id}'. Have: ${[...defs.keys()].join(', ')}`);
    if (!owned.includes(id)) owned.push(id);
    virtualPts.delete(id);
    for (const t of d.talents) ranks.delete(t.id);
    for (const n of nodes) {
      const t = resolveNode(d, n);
      if (!t) { console.warn(`[stub] unknown talent '${n}'`); continue; }
      ranks.set(t.id, Math.min(t.maxRank, (ranks.get(t.id) ?? 0) + 1));
    }
  }
  const allNodes = (d: PowerDef) => d.talents.flatMap((t) => Array<string>(t.maxRank).fill(t.id));
  /** Picks `points` talents in a legal-ish order, lowest tier first, round-robin over branches. */
  function presetNodes(id: PowerId, points: number, branch?: string): string[] {
    const d = defs.get(id); if (!d) return [];
    const got = new Map<string, number>(); const out: string[] = [];
    const bi = (t: TalentNode) => (t.branch === branch ? -1 : d.branches.findIndex((b) => b.id === t.branch));
    const sorted = [...d.talents].sort((a, b) => (branch ? Number(b.branch === branch) - Number(a.branch === branch) : 0) || a.tier - b.tier || bi(a) - bi(b) || a.col - b.col);
    while (out.length < points) {
      const ok = (t: TalentNode, strict: boolean) => (got.get(t.id) ?? 0) < t.maxRank && (!strict || ((t.requires ?? []).every((r) => got.has(r)) && out.length >= (t.requiresPoints ?? 0)));
      const t = sorted.find((t) => !got.has(t.id) && ok(t, true)) ?? sorted.find((t) => ok(t, true)) ?? sorted.find((t) => ok(t, false));
      if (!t) break;
      got.set(t.id, (got.get(t.id) ?? 0) + 1); out.push(t.id);
    }
    return out;
  }
  const spent = () => [...ranks.values()].reduce((a, b) => a + b, 0);
  function setLoadout(id: PowerId | null, nodes: string[] = [], level?: number) {
    clearLoadout();
    if (id) addPower(id, nodes);
    setLevel(level ?? Math.max(state.level, spent()));
    reinstall();
  }
  const maxOut = (id: PowerId, level?: number) => setLoadout(id, allNodes(defs.get(id) ?? ({ talents: [] } as any)), level ?? Math.max(state.level, TREE_COST));
  const preset = (id: PowerId, points: number, level?: number, branch?: string) =>
    points >= TREE_COST ? maxOut(id, level) : setLoadout(id, presetNodes(id, points, branch), level);

  function forceSynergy(id: string, on = true, points?: number): SynergyDef {
    const s = pack.synergies.find((s) => s.id === id || s.id.endsWith(`.${id}`) || s.name === id);
    if (!s) throw new Error(`Unknown synergy '${id}'. Have: ${pack.synergies.map((s) => s.id).join(', ')}`);
    if (!on) { forced.delete(s.id); reinstall(); return s; }
    const ref = Math.max(s.requiresPoints ?? 5, ...s.powers.filter((p) => owned.includes(p) && !virtualPts.has(p)).map(invested));
    for (const p of s.powers) {
      ensureDef(p);
      if (!owned.includes(p)) { owned.push(p); virtualPts.set(p, points ?? ref); }
      else if (points !== undefined && (virtualPts.has(p) || placeholder.has(p))) virtualPts.set(p, points);
      else if (virtualPts.has(p)) virtualPts.set(p, Math.max(virtualPts.get(p)!, ref));
    }
    forced.add(s.id);
    reinstall();
    return s;
  }

  let stopPrev: (() => void) | null = null;
  function stopPreview() { if (stopPrev) { const f = stopPrev; stopPrev = null; guard('preview stop', f); } }
  function startPreview(id: PowerId, at = V(0, 0, -8)) {
    stopPreview();
    const d = defs.get(id); if (!d?.preview) return false;
    stopPrev = guard(`preview ${id}`, () => d.preview!(ctx, at)) ?? null;
    return true;
  }

  function spawnTargets(n = 5, o: TargetOpts = {}): Entity[] {
    const f = fwd(cam.yaw), r = V(-f.z, 0, f.x);
    const c = o.at ?? player.position.clone().addScaledVector(f, o.distance ?? 12);
    const kinds = o.kind ? [o.kind] : ['brute', 'stalker', 'spitter'];
    return Array.from({ length: n }, (_, i) => {
      // golden-angle cluster, first target dead centre
      const a = i * 2.4, rad = i === 0 ? 0 : (o.spread ?? 1.6) * Math.sqrt(i) * 1.3;
      const p = c.clone().addScaledVector(r, Math.cos(a) * rad).addScaledVector(f, Math.sin(a) * rad);
      p.x = clamp(p.x, -20, 20); p.y = floorHeight(p.x, p.z, c.y + 1);
      const e = spawnMonster(kinds[i % kinds.length], p, { level: o.level ?? player.level, elite: o.elite, group: 'targets' });
      if (!o.kind) e.resist = {};
      if (o.health || o.healthMult) e.maxHealth = e.health = o.health ?? e.maxHealth * o.healthMult!;
      if (!o.ai) { e.tags.add('dummy'); st(e).dummy = true; }
      return e;
    });
  }

  // Effects driven from onBeforeRender must advance on every simulated frame, rendered or not.
  const noopHook = THREE.Object3D.prototype.onBeforeRender;
  const hook = (o: THREE.Object3D) => { if (o.onBeforeRender !== noopHook && !o.frustumCulled) guard('onBeforeRender', () => (o.onBeforeRender as any)(ctx.render.renderer, scene, camera, (o as THREE.Mesh).geometry, (o as THREE.Mesh).material, null)); };
  function driveRenderHooks() {
    for (const c of scene.children) {
      if (keep.has(c) || c.userData.entity || c.userData.prop) continue;
      hook(c);
      for (const d of c.children) hook(d);
    }
  }
  function step(dt = 1 / 60, n = 1) {
    for (let i = 0; i < n; i++) {
      ctx.dt = dt; ctx.time += dt; ctx.render.uniforms.time.value = ctx.time;
      syncMove();
      stepPlayer(dt);
      stepPowers(dt);
      stepEntities(dt);
      stepProps(dt);
      avatar.update(dt);
      for (let j = lights.length - 1; j >= 0; j--) { const l = lights[j]; l.age += dt; if (!l.alive || l.age >= l.duration) { l.alive = false; lights.splice(j, 1); } }
      fx.flash = getEnv('flash', dt); fx.chroma = getEnv('chroma', dt); fx.desat = getEnv('desat', dt, true); fx.tint = getEnv('tint', dt, true);
      const w = env.wave;
      if (w) { w.t += dt; fx.wave.t = Math.min(1, w.t / w.d); fx.wave.strength = w.a; if (w.t >= w.d) delete env.wave; } else fx.wave.strength = 0;
      updateCam(dt);
      driveRenderHooks();
      vis?.update(dt, api);
      pressed.clear(); released.clear();
      for (const a of tapRelease) release(a);
      tapRelease.clear();
    }
  }
  /** Time scale requested by hitStop/slowMo; the real-time loop applies it, step() ignores it. */
  function timeScale(realDt: number) {
    let s = cfg.timeScale;
    if (stopT > 0) { stopT -= realDt; s *= stopScale; }
    if (slowT > 0) { slowT -= realDt; s *= slowScale; }
    return s;
  }

  const keep = new Set<THREE.Object3D>();
  function clearLog() { for (const k in counts) delete counts[k]; for (const k in totals) delete totals[k]; log.length = 0; impacts.length = 0; errors.length = 0; }
  function reset() {
    stopPreview(); uninstall(); clearLoadout();
    baseRt.tasks.length = 0; for (const fn of baseRt.cleanup.splice(0).reverse()) guard('dispose base', fn);
    mods.length = 0; kitMods.length = 0; overrides.length = 0; handlers.clear(); debrisProvider = null;
    held = null; avatar.stop();
    for (const e of [...ents]) if (e !== player) ctx.entities.remove(e);
    for (const p of [...propList]) ctx.props.remove(p);
    // Scene children added by powers are left alone: per-context VFX singletons own them.
    lights.length = 0; loops.clear(); for (const k in env) delete env[k];
    Object.assign(fx, { flash: 0, tint: 0, desat: 0, chroma: 0, speed: 0 }); fx.wave.strength = 0;
    stopT = slowT = shakeT = kickT = shakeA = 0; cine = null; fixedCam = null; aimLock = null; manualMove = null;
    down.clear(); pressed.clear(); released.clear(); tapRelease.clear();
    dodgeT = dodgeCd = meleeCd = combo = faceT = 0; sprinting = false;
    seed = opts.seed ?? 1337;
    Object.assign(player, { invulnerable: false, controlEnabled: true, flying: false, yaw: 0, onGround: true, maxEnergy: 100 });
    player.position.copy(ctx.world.startPoint); respawn();
    avatar.setScale(1); avatar.setVisible(true); avatar.setOpacity(1); avatar.setAura(null, 0, 0);
    cam.yaw = 0; cam.pitch = -0.12; cam.distance = 6;
    state.kills = 0; state.xp = 0;
    vis?.reset?.();
    populate(); setLevel(state.level); reinstall(); updateCam(0, true); clearLog();
  }

  const toV = (p: Vec3 | number[] | { x: number; y: number; z: number }) => (Array.isArray(p) ? V(p[0], p[1], p[2]) : V(p.x, p.y, p.z));

  const api = {
    ctx, cfg, counts, totals, log, impacts, errors, lights, fx, rig, avatarState, buildings: BUILDINGS,
    headless,
    step, timeScale, reset, clearLog,
    /** Frames for `sec` seconds. */
    advance: (sec: number, dt = 1 / 60) => step(dt, Math.ceil(sec / dt)),
    count: (k: string) => counts[k] ?? 0,
    total: (k: string) => totals[k] ?? 0,
    entries: (cat: Category, key?: string) => log.filter((l) => l.cat === cat && (!key || l.key === key)),
    /** Live registrations, useful for leak checks after dispose. */
    live: () => ({
      overrides: overrides.map((o) => o.id), kitModifiers: kitMods.map((m) => m.id), combatModifiers: mods.length, destructionHandlers: handlers.size,
      tasks: [...runtimes.values()].reduce((n, r) => n + r.tasks.length, 0), lights: lights.filter((l) => l.alive && l.duration === Infinity).length,
      loops: loops.size, listeners: [...listeners.values()].reduce((n, s) => n + s.size, 0), active: [...active.keys()],
      extraObjects: scene.children.filter((c) => !keep.has(c) && !c.userData.entity && !c.userData.prop).length,
    }),
    // input
    press, release, tap,
    setMove(x: number, y: number) { manualMove = x || y ? { x, y } : null; syncMove(); },
    releaseAll() { for (const a of [...down]) release(a); manualMove = null; syncMove(); },
    // loadout
    setLoadout, maxOut, preset, presetNodes, setLevel: (l: number) => { setLevel(l); reinstall(); },
    addPower(id: PowerId, nodes: string[] = []) { addPower(id, nodes); reinstall(); },
    setRank(nodeId: string, r: number) {
      const n = nodeIndex.get(nodeId); if (!n) throw new Error(`Unknown talent '${nodeId}'`);
      if (!owned.includes(n.def.id)) owned.push(n.def.id);
      r = clamp(r, 0, n.node.maxRank); if (r) ranks.set(nodeId, r); else ranks.delete(nodeId);
      reinstall(); events.emit('talent:changed', { powerId: n.def.id, nodeId, rank: r });
    },
    loadout: () => Object.fromEntries(ranks),
    forceSynergy,
    runtime: (key: string) => (runtimes.get(key) ?? null) as PowerRuntime | null,
    reinstall, startPreview, stopPreview,
    // abilities
    /** Activates any ability by id, ignoring cooldown/energy unless `strict`. hold/charge release after holdSeconds (default 1); toggle stays on unless holdSeconds is given or cast again. */
    cast(id: string, holdSeconds?: number, o: { strict?: boolean } = {}) {
      const a = findAbility(id); if (!a) throw new Error(`Unknown ability '${id}'`);
      if (a.powerId === 'base') return id === 'base.melee' ? (meleeCd = 0, melee(), true) : (grabOrThrow(), true);
      if (!abilityOwner.has(id)) {
        const syn = pack.synergies.find((s) => s.ability === a);
        if (syn) forceSynergy(syn.id); else { const d = pack.powers.find((p) => p.abilities.includes(a)); if (d) ctx.powers.grant(d.id); }
      }
      return startAbility(a, { force: !o.strict, auto: holdSeconds ?? (a.kind === 'toggle' ? Infinity : 1) });
    },
    endCast: (id: string) => endAbility(id),
    isActive: (id: string) => active.has(id),
    resetCooldowns() { cds.clear(); player.energy = player.maxEnergy; },
    /** Runs one specific base move immediately, ignoring cooldowns. */
    move(m: BaseMove | 'melee' | 'grabOrThrow') {
      switch (m) {
        case 'melee': meleeCd = 0; melee(); break;
        case 'punch': case 'kick': case 'finisher': case 'airAttack': case 'sprintAttack': melee(m); break;
        case 'grab': case 'throw': case 'grabOrThrow': grabOrThrow(); break;
        case 'jump': jump(); break;
        case 'land': land(20); break;
        case 'dodge': dodge(true); break;
        case 'sprint': runMove(moveEvent('sprint', 0), () => {}); break;
        default: { const never: never = m; throw new Error(`Unknown move ${never}`); }
      }
    },
    // aiming & camera
    aimAt(t: Entity | Vec3 | number[] | null) { aimLock = !t ? null : 'takeDamage' in (t as any) ? (t as Entity) : toV(t as Vec3); },
    look(yaw: number, pitch = cam.pitch) { cam.yaw = yaw; cam.pitch = pitch; updateCam(0, true); },
    setCamera(pos: Vec3 | number[], target: Vec3 | number[]) { fixedCam = { pos: toV(pos), target: toV(target) }; updateCam(0, true); },
    clearCamera() { fixedCam = null; updateCam(0, true); },
    // world population
    spawnTargets,
    setAI(on: boolean) { cfg.ai = on; for (const e of ents) { const s = st(e); if (on && s.dummy) { s.dummy = false; e.tags.delete('dummy'); } } },
    spawnCivilian(p: Vec3) { const e = makeEntity({ team: 'civilian', kind: 'civilian', pos: p, radius: 0.4, height: 1.8, mass: 75, health: 20 }); vis?.dressMonster(e); ctx.entities.add(e); return e; },
    makeEntity, placeProp, props: () => propList as readonly Prop[],
    clearProps() { for (const p of [...propList]) ctx.props.remove(p); },
    hurtPlayer(amount = 10, source?: Entity, type: DamageType = 'physical') { return damage(player, { amount: amount * powerScale(player.level), type, source, abilityId: 'test.hurt' }); },
    isHeld: (e: Entity) => st(e).held,
    respawn,
    /** Marks current scene children as permanent so reset() keeps them. */
    sealScene() { for (const c of scene.children) if (!c.userData.prop && (!c.userData.entity || c === rig.root)) keep.add(c); },
  };

  setLevel(opts.level ?? 1);
  ctx.entities.add(player);
  keep.add(rig.root);
  populate();
  reinstall();
  updateCam(0, true);
  clearLog();
  return api;
}
