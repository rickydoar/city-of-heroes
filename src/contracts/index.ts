// Shared contracts. Copy verbatim to src/contracts/index.ts. Only the integrator edits this, additively.
// Units: meters, seconds. +Y up, -Z north, +X east. Origin: lat 37.7880, lon -122.4075. Sea level y = 0.
// Characters face -Z at yaw 0 (rotation.y = yaw). Positions of entities are at their feet.
import type * as THREE from 'three';

export type Vec3 = THREE.Vector3;
export type Quality = 'low' | 'medium' | 'high' | 'ultra';

export const DAMAGE_TYPES = ['physical', 'kinetic', 'force', 'fire', 'cold', 'electric', 'energy', 'shadow', 'radiation'] as const;
export type DamageType = (typeof DAMAGE_TYPES)[number];

export const POWER_IDS = ['strength', 'flight', 'speed', 'earth', 'telekinesis', 'gravity', 'shadow', 'energy', 'fire', 'ice', 'lightning', 'radiation'] as const;
export type PowerId = (typeof POWER_IDS)[number];

export const MAX_LEVEL = 60;
export const POWER_PICK_LEVELS = [1, 10, 20] as const;
/** Talent points a synergy costs once all of its powers are owned. */
export const SYNERGY_COST = 1;
export const TREE_COST = 40;

/** Global scaling. Author all player damage at level 1 (a basic hit is ~10, a big cooldown ~40, an ultimate ~150).
 *  A same-level basic monster has ~40 * powerScale(level) health. The player has 100 * powerScale(level) health. */
export const powerScale = (level: number) => Math.pow(1.075, level - 1);

// ---------- Events ----------
export interface GameEvents {
  'entity:damaged': { target: Entity; info: DamageInfo; dealt: number; effectiveness: number }; // effectiveness >1 weak, <1 resisted
  'entity:killed': { target: Entity; info: DamageInfo };
  'entity:spawned': { entity: Entity };
  'status:applied': { target: Entity; status: StatusEffect };
  'ability:cast': { abilityId: string; powerId: PowerId | 'synergy' | 'base'; point: Vec3 };
  'xp:gained': { amount: number; reason: string };
  'level:up': { level: number };
  'power:offered': { options: PowerId[] };
  'power:chosen': { powerId: PowerId };
  'talent:changed': { powerId: PowerId; nodeId: string; rank: number };
  'loadout:changed': Record<string, never>;
  'world:destroyed': { kind: DestroyKind; point: Vec3; size: number; byPlayer: boolean };
  'world:impact': ImpactInfo;
  'challenge:started': { id: string; title: string };
  'challenge:completed': { id: string; title: string; xp: number };
  'challenge:failed': { id: string; title: string };
  'player:died': Record<string, never>;
  'player:respawned': Record<string, never>;
  'player:landed': { speed: number; point: Vec3 };
  'game:phase': { phase: GamePhase };
  'notify': { text: string; kind?: 'info' | 'warning' | 'reward' | 'boss' };
  'boss:spawned': { entity: Entity };
}
export interface EventBus {
  on<K extends keyof GameEvents>(k: K, fn: (e: GameEvents[K]) => void): () => void;
  emit<K extends keyof GameEvents>(k: K, e: GameEvents[K]): void;
  /** Escape hatch for events not in the contract. Document them in NOTES.md. */
  onAny(k: string, fn: (e: any) => void): () => void;
  emitAny(k: string, e?: any): void;
}

// ---------- Entities & combat ----------
export type Team = 'player' | 'ally' | 'monster' | 'civilian';
export type StatusId =
  | 'burn' | 'chill' | 'freeze' | 'shock' | 'stun' | 'root' | 'slow' | 'lift' | 'held' | 'fear' | 'confuse'
  | 'irradiated' | 'weaken' | 'vulnerable' | 'blind' | 'shield' | 'haste' | 'empower' | 'regen' | 'stealth' | 'invulnerable' | 'taunt'
  | (string & {});
export interface StatusEffect {
  id: StatusId;
  duration: number;
  /** burn/regen/irradiated: damage or heal per second (already scaled). slow/weaken/vulnerable/haste/empower/chill: fraction (0.3 = 30%). shield: absorb amount. */
  magnitude: number;
  source?: Entity;
  powerId?: PowerId;
}
export interface DamageInfo {
  amount: number; // final scaled amount
  type: DamageType;
  source?: Entity;
  powerId?: PowerId;
  abilityId?: string;
  point?: Vec3;
  knockback?: Vec3; // velocity change, m/s
  tags?: string[]; // e.g. 'melee' 'projectile' 'aoe' 'dot' 'ultimate' 'thrown' 'antiAir'
}
export interface Entity {
  readonly id: number;
  team: Team;
  name: string;
  kind: string; // monster type id, 'player', 'civilian'
  level: number;
  position: Vec3; // live reference, feet
  velocity: Vec3; // live reference
  radius: number;
  height: number;
  mass: number; // kg; human 80
  health: number;
  maxHealth: number;
  alive: boolean;
  object: THREE.Object3D;
  /** 'flying' 'boss' 'elite' 'ground' 'ranged' 'grabbable' 'huge' ... */
  tags: Set<string>;
  /** Multiplier per type; missing = 1. */
  resist: Partial<Record<DamageType, number>>;
  statuses: Map<StatusId, StatusEffect>;
  /** Prefer ctx.combat.damage(). Returns damage dealt. */
  takeDamage(info: DamageInfo): number;
  heal(amount: number): void;
  addStatus(s: StatusEffect): void;
  removeStatus(id: StatusId): void;
  applyImpulse(v: Vec3): void;
  /** While held (telekinesis, grabs, lifts) the holder drives position and AI/physics pause. */
  setHeld(held: boolean, by?: Entity): void;
}

export interface EntityRegistry {
  all(): readonly Entity[];
  add(e: Entity): void;
  remove(e: Entity): void;
  /** Entities whose body is within r of p. */
  query(p: Vec3, r: number, filter?: (e: Entity) => boolean): Entity[];
  /** Hostiles of `team` within r. player/ally vs monster. */
  hostiles(team: Team, p: Vec3, r: number): Entity[];
  raycast(origin: Vec3, dir: Vec3, maxDist: number, filter?: (e: Entity) => boolean): { entity: Entity; point: Vec3; dist: number } | null;
}

export interface AreaDamage extends Omit<DamageInfo, 'point' | 'knockback'> {
  center: Vec3;
  radius: number;
  knockback?: number; // outward m/s
  lift?: number; // upward m/s
  falloff?: number; // 0..1 fraction lost at edge
  status?: StatusEffect;
  /** World destruction power; defaults from amount. 0 disables. */
  destruction?: number;
  affectsAllies?: boolean;
}
export interface CombatSystem {
  /** Applies statuses (empower/weaken/vulnerable/shield), calls takeDamage, emits events. */
  damage(target: Entity, info: DamageInfo): number;
  /** Damages hostiles of info.source in the sphere AND applies world destruction. */
  damageArea(a: AreaDamage): Entity[];
  cone(origin: Vec3, dir: Vec3, range: number, halfAngle: number, info: DamageInfo): Entity[];
  /** Hook to modify or react to damage before it applies (synergies, passives). Return modified info or null to cancel. */
  addModifier(fn: (target: Entity, info: DamageInfo) => DamageInfo | null): () => void;
}

// ---------- Destruction & props ----------
export type SurfaceKind = 'concrete' | 'glass' | 'brick' | 'wood' | 'metal' | 'asphalt' | 'dirt' | 'grass' | 'foliage' | 'water' | 'flesh';
export type DestroyKind = 'building' | 'buildingPart' | 'vehicle' | 'prop' | 'tree' | 'ground';
export interface ImpactInfo {
  point: Vec3;
  radius: number;
  /** 0..100. 5 = crack wall/dent car, 15 = smash car/hole in wall, 40 = destroy a house, 80+ = topple a tower. */
  power: number;
  type: DamageType;
  dir?: Vec3;
  byPlayer?: boolean;
}
export interface DestructionHandler { impact(i: ImpactInfo): void }
export interface DestructionSystem {
  /** Fan out to all handlers (world, city) and emit 'world:impact'. */
  impact(i: ImpactInfo): void;
  register(h: DestructionHandler): () => void;
  /** Visual debris/dust burst (implemented by the city module via setDebrisProvider). */
  debris(point: Vec3, kind: SurfaceKind, amount: number, speed: number, dir?: Vec3): void;
  setDebrisProvider(fn: DestructionSystem['debris']): void;
}

export interface Prop {
  readonly id: number;
  kind: string; // 'car' 'bus' 'rubble' 'lamppost' 'tree' 'boulder' ...
  object: THREE.Object3D;
  position: Vec3; // live, center of mass
  velocity: Vec3;
  radius: number;
  mass: number;
  health: number;
  held: boolean;
  surface: SurfaceKind;
  setHeld(held: boolean, by?: Entity): void;
  /** Release with velocity; impacts damage entities and the world, credited to `by`. */
  launch(velocity: Vec3, by?: Entity, damage?: DamageInfo): void;
  damage(info: DamageInfo): void;
}
export interface PropSystem {
  /** Grabbable props near p, including parked/traffic cars and anchored props (lampposts, trees) converted on demand. */
  query(p: Vec3, r: number, maxMass?: number): Prop[];
  /** Spawn a temporary physics prop, e.g. a boulder or slab torn from the street. */
  spawn(kind: 'boulder' | 'slab' | 'rubble' | 'ice' | (string & {}), p: Vec3, size: number, object?: THREE.Object3D): Prop;
  remove(prop: Prop): void;
}

// ---------- World ----------
export interface RayHit { point: Vec3; normal: Vec3; dist: number; surface: SurfaceKind; object?: object }
export interface Landmark { id: string; name: string; position: Vec3; radius: number }
export interface District { id: string; name: string; center: Vec3; radius: number; minLevel: number; maxLevel: number }
export interface RoadPath { points: Vec3[]; width: number; kind: 'highway' | 'major' | 'street' | 'path' | 'cablecar' | 'rail' }
export interface WorldSystem {
  /** Playable half-extent info. */
  bounds: { minX: number; maxX: number; minZ: number; maxZ: number };
  seaLevel: number;
  geoToWorld(lat: number, lon: number): Vec3;
  worldToGeo(p: Vec3): { lat: number; lon: number };
  /** Terrain height only. */
  groundHeight(x: number, z: number): number;
  /** Highest walkable surface at or below y (roofs, bridges, terrain). */
  floorHeight(x: number, z: number, y?: number): number;
  isWater(x: number, z: number): boolean;
  surfaceAt(x: number, z: number): SurfaceKind;
  raycast(origin: Vec3, dir: Vec3, maxDist: number): RayHit | null;
  /** Push a vertical capsule (feet at pos) out of static geometry, mutating pos. Returns true on contact; writes push normal. */
  collide(pos: Vec3, radius: number, height: number, outNormal?: Vec3): boolean;
  landmarks: Landmark[];
  districts: District[];
  districtAt(x: number, z: number): District | null;
  roadsNear(p: Vec3, r: number): RoadPath[];
  /** A random open, walkable street/plaza point near p. */
  randomStreetPoint(p: Vec3, r: number): Vec3;
  /** Top-down map image covering bounds, north up. */
  getMapCanvas(): HTMLCanvasElement;
  startPoint: Vec3;
}

// ---------- Player, hero, input ----------
export type Action = 'forward' | 'back' | 'left' | 'right' | 'sprint' | 'jump' | 'descend' | 'dodge' | 'primary' | 'secondary'
  | 'slot1' | 'slot2' | 'slot3' | 'slot4' | 'slot5' | 'slot6' | 'synergy1' | 'synergy2' | 'utility' | 'interact' | 'talents' | 'map' | 'pause';
export type SlotId = 'primary' | 'secondary' | 'slot1' | 'slot2' | 'slot3' | 'slot4' | 'slot5' | 'slot6' | 'synergy1' | 'synergy2' | 'utility';
export interface InputState {
  down(a: Action): boolean;
  pressed(a: Action): boolean; // this frame
  released(a: Action): boolean;
  /** x right, y forward, length <= 1 */
  move: { x: number; y: number };
  enabled: boolean;
}

export type HeroAnim = 'idle' | 'walk' | 'run' | 'sprint' | 'jump' | 'fall' | 'land' | 'landHard' | 'fly' | 'hover' | 'flyFast' | 'dodge' | 'hit' | 'dead' | 'swim'
  | 'punch' | 'punchAlt' | 'uppercut' | 'slam' | 'stomp' | 'clap' | 'castOne' | 'castTwo' | 'castForward' | 'castUp' | 'castGround' | 'channel' | 'beam'
  | 'kick' | 'kickSpin' | 'lift' | 'carry' | 'throw' | 'dash' | 'roar' | 'powerUp' | 'interact' | (string & {});
export type HeroSocket = 'handL' | 'handR' | 'head' | 'chest' | 'footL' | 'footR' | 'back' | 'root';
export interface HeroAvatar {
  object: THREE.Object3D;
  /** Base locomotion state, set every frame by the controller. */
  setLocomotion(anim: HeroAnim, speed: number): void;
  /** One-shot or held action layered over locomotion. */
  play(anim: HeroAnim, opts?: { duration?: number; hold?: boolean; speed?: number }): void;
  stop(anim?: HeroAnim): void;
  socket(s: HeroSocket): THREE.Object3D;
  socketWorld(s: HeroSocket, out?: Vec3): Vec3;
  /** 0 = ordinary civilian clothes, 1 = suited hero. */
  setForm(form: 'civilian' | 'hero', transition?: number): void;
  /** Visual empowerment driven by owned powers and investment (0..1). */
  setAura(powerId: PowerId | null, color: THREE.ColorRepresentation, intensity: number): void;
  setScale(s: number): void;
  setVisible(v: boolean): void;
  setOpacity(o: number): void;
  flash(color: THREE.ColorRepresentation, strength?: number): void;
  update(dt: number): void;
}

export interface LocomotionParams {
  runSpeed: number; sprintSpeed: number; jumpSpeed: number; airJumps: number; gravity: number; airControl: number;
  acceleration: number; maxFallSpeed: number; noFallDamage: boolean; canHover: boolean;
}
/** A power can take over movement (flight, super speed, dashes, leaps). Highest priority active override wins. */
export interface LocomotionOverride {
  id: string;
  priority: number;
  /** Return true if this override drove movement this frame (it must update player.position/velocity and handle collision). */
  update(dt: number, player: Player): boolean;
}
export interface Player extends Entity {
  avatar: HeroAvatar;
  yaw: number;
  onGround: boolean;
  flying: boolean;
  energy: number;
  maxEnergy: number;
  locomotion: LocomotionParams; // reset to base then modified by passives on each loadout change
  addOverride(o: LocomotionOverride): () => void;
  /** Standard collide-and-slide step used by overrides. */
  moveAndCollide(dt: number): void;
  /** Wish direction in world space from input, length 0..1. */
  wishDir(out?: Vec3): Vec3;
  aimRay(): { origin: Vec3; dir: Vec3 };
  /** Point under the crosshair (entity or world), with soft lock assist. */
  aimPoint(maxDist?: number): { point: Vec3; entity: Entity | null; normal: Vec3 };
  faceAim(): void;
  spendEnergy(n: number): boolean;
  teleport(p: Vec3): void;
  invulnerable: boolean;
  controlEnabled: boolean;
}

// ---------- Rendering, camera, fx, audio ----------
export interface CameraRig {
  camera: THREE.PerspectiveCamera;
  yaw: number; pitch: number; distance: number;
  shake(intensity: number, duration?: number): void; // 0..1
  fovKick(degrees: number, duration?: number): void;
  setDistance(d: number): void;
  /** Cinematic control; null returns to gameplay. */
  setCinematic(fn: ((dt: number, cam: THREE.PerspectiveCamera) => void) | null): void;
}
export interface ScreenFx {
  flash(color: THREE.ColorRepresentation, strength: number, duration: number): void;
  /** Radial shockwave/distortion at a world point. */
  shockwave(point: Vec3, strength: number, duration: number, radius?: number): void;
  chromatic(strength: number, duration: number): void;
  speedLines(strength: number): void; // set per frame or hold; 0 = off
  desaturate(amount: number, duration: number): void;
  tint(color: THREE.ColorRepresentation, amount: number, duration: number): void;
  hitStop(duration: number, scale?: number): void;
  slowMo(scale: number, duration: number): void;
}
export interface RenderSystem {
  renderer: THREE.WebGLRenderer;
  scene: THREE.Scene;
  fx: ScreenFx;
  /** Pooled dynamic point light. Returns a handle; duration Infinity = until released. */
  light(point: Vec3, color: THREE.ColorRepresentation, intensity: number, range: number, duration: number): { position: Vec3; intensity: number; release(): void };
  /** 0..24 hours. */
  timeOfDay: number;
  setTimeOfDay(h: number): void;
  sunDirection: Vec3;
  /** 0..1 fog/overcast/storm control for moods and powers. */
  setWeather(w: { fog?: number; overcast?: number; storm?: number; tint?: THREE.ColorRepresentation }, transition?: number): void;
  /** Shared GLSL-friendly uniforms other modules may read. */
  uniforms: { time: { value: number }; night: { value: number }; fogColor: { value: THREE.Color }; sunDir: { value: Vec3 }; sunColor: { value: THREE.Color } };
}
export interface SoundHandle { stop(fade?: number): void; setPosition(p: Vec3): void; setVolume(v: number): void; setPitch(p: number): void }
export interface AudioSystem {
  /** Named procedural/sampled sounds, e.g. 'explosion.large' 'fire.cast' 'ice.shatter' 'impact.heavy' 'thunder' 'whoosh' 'charge' 'beam.loop' 'monster.roar' 'ui.levelup' 'collapse'. Unknown names fall back by prefix. */
  play(name: string, opts?: { at?: Vec3; volume?: number; pitch?: number; loop?: boolean; duration?: number }): SoundHandle | null;
  setMusic(state: 'menu' | 'calm' | 'explore' | 'tension' | 'combat' | 'boss' | 'victory' | 'none'): void;
  setIntensity(v: number): void;
  setVolume(bus: 'master' | 'music' | 'sfx' | 'ambience', v: number): void;
}

// ---------- Base kit (every character has it; implemented by the engine in src/player) ----------
// Base abilities appear in the ability bar as AbilityDefs with powerId 'base':
//   'base.melee' (punch/kick combo, default primary), 'base.throw' (grab and throw a basic object, default secondary).
// Jump, dodge and sprint are always-on movement, not bar slots.
// Powers ENHANCE these through modifiers instead of adding look-alike abilities.
export type BaseMove = 'punch' | 'kick' | 'finisher' | 'airAttack' | 'sprintAttack' | 'grab' | 'throw' | 'jump' | 'land' | 'dodge' | 'sprint';
export interface BaseMoveEvent {
  move: BaseMove;
  step: number; // index within the combo
  origin: Vec3;
  dir: Vec3;
  targets: Entity[]; // entities hit (melee) or [] 
  prop?: Prop; // grab/throw
  /** Mutable. Melee/throw damage for this move, already level-scaled. */
  damage: DamageInfo;
  cancelled: boolean; // set true in `before` to fully replace the default behavior
}
export interface BaseKitStats {
  meleeDamage: number; // multiplier, 1 = base
  meleeRange: number; // meters, base ~2.2
  meleeArc: number; // half angle radians
  meleeKnockback: number; // multiplier
  meleeSpeed: number; // multiplier
  meleeType: DamageType;
  meleeDestruction: number; // impact power 0..100, base 0
  comboLength: number;
  maxLiftMass: number; // kg, base ~60 (crates, bins, signs). Cars ~1500, buses ~12000.
  grabRange: number; // meters, base ~2.5. Telekinesis raises this a lot.
  throwSpeed: number; // multiplier
  throwDamage: number; // multiplier
  canGrabEnemies: boolean;
  maxGrabEnemyMass: number;
}
export interface BaseKitModifier {
  id: string;
  priority?: number;
  /** Adjust stats; applied over base values whenever modifiers change. */
  stats?(s: BaseKitStats): void;
  /** Before the move resolves: change damage, type, or replace the animation/behavior. */
  before?(e: BaseMoveEvent): void;
  /** After the move resolves: add VFX, shockwaves, statuses, chain effects. */
  after?(e: BaseMoveEvent): void;
  /** Optionally replace the animation used for a move. */
  anim?(move: BaseMove, step: number): HeroAnim | null;
}
export interface BaseKit {
  stats: Readonly<BaseKitStats>;
  abilities: AbilityDef[];
  addModifier(m: BaseKitModifier): () => void;
  held(): Prop | Entity | null;
  /** Trigger a move programmatically. */
  perform(move: 'melee' | 'grabOrThrow' | 'dodge'): void;
}

// ---------- Powers ----------
export interface AbilityDef {
  id: string; // 'strength.superJump'
  name: string;
  description: string;
  powerId: PowerId | 'synergy' | 'base';
  icon: string; // inline SVG markup (24x24 viewBox, stroke=currentColor) or a data URL
  kind: 'instant' | 'hold' | 'toggle' | 'charge';
  cooldown: number;
  energy: number;
  range?: number;
  preferredSlot?: SlotId;
  anim?: HeroAnim;
  /** For hold/charge/toggle, return false to refuse activation. */
  activate(ctx: GameContext, rt: PowerRuntime): boolean | void;
  /** Each frame while held/charging/toggled on. */
  sustain?(ctx: GameContext, rt: PowerRuntime, dt: number, heldFor: number): void;
  release?(ctx: GameContext, rt: PowerRuntime, heldFor: number): void;
}
export interface TalentNode {
  id: string; // 'strength.leap'
  name: string;
  description: string; // what NEW thing this adds
  branch: string;
  tier: number; // row, 0 = first
  col: number;
  maxRank: number; // usually 1
  rankDescriptions?: string[];
  requires?: string[]; // node ids (all)
  requiresPoints?: number; // points spent in this tree
  grants?: string; // ability id granted
  icon?: string;
  capstone?: boolean;
}
export interface PowerRuntime {
  ctx: GameContext;
  player: Player;
  powerId: PowerId | 'synergy';
  /** 0 if not taken. */
  rank(nodeId: string): number;
  has(nodeId: string): boolean;
  /** Total points in this tree. */
  invested: number;
  /** 0..1 visual/mechanical intensity = invested / TREE_COST (synergies: based on both trees). */
  mastery: number;
  /** Scale a level-1 damage number to the player's level. */
  dmg(base: number): number;
  /** Schedule per-frame work owned by this power; return false to end. Cleared on dispose. */
  run(fn: (dt: number, t: number) => boolean | void): () => void;
  after(sec: number, fn: () => void): () => void;
  /** Register cleanup. */
  onDispose(fn: () => void): void;
  state: Record<string, any>;
}
export interface PowerDef {
  id: PowerId;
  name: string;
  tagline: string;
  description: string;
  color: string; // css hex
  color2: string;
  damageType: DamageType;
  icon: string;
  branches: { id: string; name: string; description: string }[];
  baseAbility: string;
  abilities: AbilityDef[];
  talents: TalentNode[];
  /** Called when the power is acquired and again whenever talents change (after disposing the previous runtime). Set up passives, locomotion, hooks here. */
  install(rt: PowerRuntime): void;
  /** Optional looping showcase for the power select screen, staged at `at`. Returns cleanup. */
  preview?(ctx: GameContext, at: Vec3): () => void;
}
export interface SynergyDef {
  id: string; // 'syn.meteorDive'
  name: string;
  description: string;
  powers: PowerId[];
  /** Points once required in EACH listed tree. The game now sells synergies for SYNERGY_COST and reads this only for older saves. */
  requiresPoints?: number;
  icon: string;
  ability?: AbilityDef;
  install?(rt: PowerRuntime): void;
}
export interface PowerPack { powers: PowerDef[]; synergies: SynergyDef[] }

export interface SlotState { slot: SlotId; ability: AbilityDef | null; cooldown: number; cooldownMax: number; active: boolean; usable: boolean }
export interface PowerSystem {
  defs: Map<PowerId, PowerDef>;
  synergies: SynergyDef[];
  owned(): PowerId[];
  grant(id: PowerId): void;
  rank(nodeId: string): number;
  invested(id: PowerId): number;
  /** Accepts a talent id or a synergy id. */
  canLearn(nodeId: string): boolean;
  learn(nodeId: string): boolean;
  respec(): void;
  unlockedAbilities(): AbilityDef[];
  activeSynergies(): SynergyDef[];
  slots(): SlotState[];
  equip(slot: SlotId, abilityId: string | null): void;
  runtime(id: PowerId): PowerRuntime | null;
}

// ---------- Monsters, city, game ----------
export interface MonsterInfo { kind: string; name: string; description: string; tier: number; minLevel: number; maxLevel: number; weaknesses: DamageType[]; resistances: DamageType[]; tags: string[]; xp: number }
export interface SpawnOpts { level: number; elite?: boolean; target?: Vec3; group?: string; alert?: boolean }
export interface MonsterSystem {
  catalog: MonsterInfo[];
  spawn(kind: string, p: Vec3, opts: SpawnOpts): Entity;
  /** Spawn a themed group appropriate for the level. Returns members. `budget` ~ number of basic monsters. */
  spawnGroup(p: Vec3, level: number, budget: number, opts?: { group?: string; kinds?: string[]; alert?: boolean }): Entity[];
  spawnBoss(p: Vec3, level: number, kind?: string): Entity;
  alive(group?: string): Entity[];
  despawn(group?: string): void;
  ambientSpawning: boolean;
  /** Summon a temporary allied creature or convert a monster. */
  convert?(e: Entity, duration: number): void;
}
export interface CitySystem {
  /** 0..1 civilian panic near a point; civilians flee. */
  alarm(p: Vec3, r: number): void;
  civiliansNear(p: Vec3, r: number): Entity[];
  density: number;
  clear?(p: Vec3, r: number): void;
}

export type GamePhase = 'boot' | 'menu' | 'intro' | 'origin' | 'powerSelect' | 'playing' | 'paused' | 'dead' | 'victory';
export interface Objective { id: string; title: string; description: string; position?: Vec3; progress?: number; total?: number; timeLeft?: number; kind: 'main' | 'challenge' | 'event' | 'boss'; level?: number }
export interface GameState {
  phase: GamePhase;
  level: number;
  xp: number;
  xpToNext: number;
  talentPoints: number;
  pendingPicks: number;
  cityHealth: number; // 0..1
  kills: number;
  objectives: Objective[];
  stats: Record<string, number>;
}
export interface GameSystem {
  state: GameState;
  addXp(n: number, reason: string): void;
  setPhase(p: GamePhase): void;
  offerPowers(): PowerId[];
  choosePower(id: PowerId): void;
  save(): void;
  load(): boolean;
}

// ---------- Context & modules ----------
export interface GameContext {
  THREE: typeof THREE;
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  quality: Quality;
  /** Elapsed game seconds and current dt. */
  time: number;
  dt: number;
  params: URLSearchParams;
  uiRoot: HTMLElement;
  events: EventBus;
  input: InputState;
  render: RenderSystem;
  cam: CameraRig;
  audio: AudioSystem;
  world: WorldSystem;
  entities: EntityRegistry;
  combat: CombatSystem;
  destruction: DestructionSystem;
  props: PropSystem;
  city: CitySystem;
  player: Player;
  kit: BaseKit;
  powers: PowerSystem;
  monsters: MonsterSystem;
  game: GameSystem;
  /** Deterministic-enough RNG 0..1. */
  rand(): number;
}
export interface GameModule { update?(dt: number): void; dispose?(): void }

/* Module entry points (each in its index.ts). Init order: render, audio, world, city, hero/player, combat, powers, monsters, game, ui.
   Services later in the order must not be touched until the first update() or a 'game:phase' event.

   src/audio/index.ts     export function createAudio(ctx: GameContext): AudioSystem & GameModule
   src/world/index.ts     export async function createWorld(ctx: GameContext, onProgress?: (f: number, label: string) => void): Promise<WorldSystem & GameModule>
                          (registers its DestructionHandler in ctx.destruction)
   src/city/index.ts      export async function createCity(ctx: GameContext): Promise<{ city: CitySystem; props: PropSystem } & GameModule>
   src/hero/index.ts      export async function createHero(ctx: GameContext): Promise<HeroAvatar>
   src/powers/a|b|c/index.ts  export const pack: PowerPack
   src/monsters/index.ts  export async function createMonsters(ctx: GameContext): Promise<MonsterSystem & GameModule>
   src/game/index.ts      export function createPowerSystem(ctx: GameContext, packs: PowerPack[]): PowerSystem & GameModule
                          export function createGame(ctx: GameContext): GameSystem & GameModule
   src/ui/index.ts        export function createUI(ctx: GameContext): GameModule
   The engine (src/core, src/render, src/player) implements events, input, render, cam, entities, combat, destruction, player, kit.
   BaseKit exists before powers are installed. PowerSystem lists kit.abilities in unlockedAbilities().
*/

// ---------- Additions for further parallel work ----------
// Power packs now live in src/powers/<pack>/index.ts for packs a, b, c, d, e, f. Load them all with import.meta.glob.

/** src/landmarks/index.ts: export async function createLandmarks(ctx: GameContext): Promise<LandmarkSystem & GameModule>
 *  Created right after the world. The engine merges `landmarks` into world.landmarks and routes collision/raycast/floor queries. */
export interface LandmarkSystem {
  landmarks: Landmark[];
  /** Footprints the generic city generator and prop placer must keep clear. */
  exclusions: { id: string; x: number; z: number; radius: number }[];
  raycast(origin: Vec3, dir: Vec3, maxDist: number): RayHit | null;
  collide(pos: Vec3, radius: number, height: number, outNormal?: Vec3): boolean;
  /** Walkable surface height at or below y, or null. */
  floorHeight(x: number, z: number, y: number): number | null;
}

/** src/bosses/index.ts: export async function createBosses(ctx: GameContext): Promise<BossSystem & GameModule>
 *  The engine routes monsters.spawnBoss and boss kinds here and appends `catalog` to monsters.catalog. */
export interface BossSystem {
  catalog: MonsterInfo[];
  spawnBoss(p: Vec3, level: number, kind?: string): Entity;
  alive(): Entity[];
  despawn(): void;
}

/** src/missions/index.ts: export function createMissions(ctx: GameContext): MissionSystem & GameModule
 *  Owns the opening cinematic/origin sequence, main story, challenges and world events. Created after `game`, before `ui`. */
export interface MissionSystem {
  /** Plays the human intro and the gamma accident. Resolves when it is time to offer the first power. */
  playOrigin(): Promise<void>;
  /** Called once the first power has been chosen (or a save was loaded). */
  start(resumed: boolean): void;
  serialize(): unknown;
  restore(data: unknown): void;
  /** Markers for the map, including challenges not yet started. */
  markers(): Objective[];
}
export interface GameContext { missions?: MissionSystem; bosses?: BossSystem }

/* Further optional entry points, loaded with import.meta.glob after the world:
   src/landmarks2/index.ts, src/landmarks3/index.ts  export createLandmarks (same as src/landmarks)
   src/nature/index.ts     export async function createNature(ctx: GameContext): Promise<GameModule>
   src/citylight/index.ts  export async function createCityLight(ctx: GameContext): Promise<GameModule>
*/

// Optional fields read by the game/UI module (see internal/game-notes.md).
export interface TalentNode { enhances?: string }
export interface PowerDef { perk?: { name: string; description: string; enhances?: string }; previewDistance?: number; previewHeight?: number; previewWithHero?: boolean }
export interface AbilityDef { energyPerSecond?: number; maxDuration?: number; maxCharge?: number }
export interface MissionSystem { skip?(): void; reset?(): void }

// Engine conventions (see internal/engine-notes.md).
// RenderSystem.light intensity is artistic: 1-4 is the useful range; larger values are compressed. Bloom starts near 1.2.
// setWeather({}) returns to default weather. `weather` reads the current weather so a power can restore it.
export interface RenderSystem { readonly weather?: { fog: number; overcast: number; storm: number; tint?: THREE.ColorRepresentation } }
// True while a prop is still fixed in place (lamppost, tree, sign) and has not been torn loose.
export interface Prop { anchored?: boolean }

// ---------- Building access for destruction and facade detail ----------
export interface BuildingInfo {
  id: number;
  /** Outer ring in world x/z, counter-clockwise seen from above, not closed. */
  footprint: [number, number][];
  baseY: number; // world y of the ground floor
  topY: number; // world y of the roof
  surface: SurfaceKind; // dominant facade material
  style?: string; // 'glass' 'office' 'brick' 'stone' 'victorian' 'stucco' 'industrial' ...
  color?: number; // representative facade color, 0xrrggbb
  floorHeight?: number; // meters per storey
  groundFloorHeight?: number;
  bayWidth?: number; // window spacing in meters
  /** Per footprint edge i (footprint[i] -> footprint[i+1]). */
  edges?: ('street' | 'shop' | 'side' | 'party')[];
}
export interface BuildingAccess {
  near(p: Vec3, r: number): BuildingInfo[];
  at(x: number, z: number): BuildingInfo | null;
  /** Hide or show one building's visuals and collision. */
  setHidden(id: number, hidden: boolean): void;
  /** Standalone copy of the building's meshes in world space, with the world's materials. */
  extract(id: number): THREE.Object3D | null;
}
export interface WorldSystem { buildings?: BuildingAccess }
/* src/destruction/index.ts  export async function createDestruction(ctx: GameContext): Promise<GameModule & Partial<Pick<LandmarkSystem, 'raycast' | 'collide' | 'floorHeight'>>>
   Owns building damage, collapse, rubble and ground craters. Emits 'building:damaged' {id, collapsed} and 'building:restored' {id} via emitAny.
   Hears 'destruction:calm' {point, radius, duration?, dust?, fire?, debris?, slabs?, depth?, id?} to thin its visuals around an effect (src/core/calm.ts).
   src/detail/index.ts  export async function createDetail(ctx: GameContext): Promise<GameModule>
   Additive streamed facade and rooftop geometry. Both load after the city module. */

// ---------- Integrator additions ----------
// Canopies near a point, supplied by the engine when the nature module is loaded.
export interface WorldSystem { treesNear?(p: Vec3, r: number): { x: number; z: number; r: number }[] }
// src/powers/<pack>/index.ts may also export updateFx(ctx, dt), called every frame after the power system.

// ---------- Round 2 additions ----------
export interface MonsterInfo { portrait?: string; family?: string; cost?: number }
export interface MonsterSystem { summonAlly?(kind: string, p: Vec3, level: number, seconds: number): Entity | null | undefined }
export interface BossSystem { preload?(kind: string): Promise<void> | void }
export interface CombatSystem { applyStatus?(target: Entity, s: StatusEffect): void }
/** Bridge deck centreline for traffic. oneway: 1 along the points, -1 against them, 0 both ways. */
export type BridgeDeck = RoadPath & { id?: string; bridge?: string; oneway?: number };
export interface LandmarkSystem { decks?: BridgeDeck[] }
export interface WorldSystem { decks?: BridgeDeck[]; credits?: { name: string; license: string; url: string }[] }
export interface BuildingAccess { get?(id: number): BuildingInfo | null | undefined }
// collide pushes a body out of vehicles and large props, mutating pos.
export interface CitySystem { collide?(pos: Vec3, radius: number): boolean; cheer?(p: Vec3, r: number): void }
// Entities tagged 'immovable' are never grabbed by the base kit.
// debris amount is roughly a chunk count; world:destroyed size is in meters.
// 'stage:clear' { id, areas: {x, z, r}[] } holds trees and street furniture out of a staged area; an empty list releases it.
// 'stage:quiet' { point, radius } keeps traffic and pedestrians away; {} ends it.
