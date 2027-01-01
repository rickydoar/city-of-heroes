import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { powerScale, type AbilityDef, type Action, type BaseKitModifier, type BaseKitStats, type DamageInfo, type Entity, type GameContext, type MonsterInfo, type PowerPack, type Quality, type Vec3 } from '@/contracts';
import { createGame, createPowerSystem } from '@/game';
import { createUI } from '@/ui';
import { icon } from '@/ui/icons';
import { stubPack, stubFx } from './stub/powers';
import { stubWorld } from './stub/world';
import { stubMissions } from './stub/adapter';
import envUrl from './assets/env.hdr?url';
import heroUrl from './assets/hero.glb?url';
import plazaUrl from './assets/plaza.jpg?url';
import nightUrl from './assets/night.jpg?url';

const params = new URLSearchParams(location.search);
const quality = (params.get('q') ?? 'medium') as Quality;
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
renderer.setPixelRatio(1); renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping; renderer.toneMappingExposure = 1;
document.body.prepend(renderer.domElement);
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(55, innerWidth / innerHeight, 0.1, 2000);
const sunDir = new THREE.Vector3(-0.6, 0.5, 0.4).normalize();
const tl = new THREE.TextureLoader();
const [envTex, gltf, plaza, night] = await Promise.all([new HDRLoader().loadAsync(envUrl), new GLTFLoader().loadAsync(heroUrl), tl.loadAsync(plazaUrl), tl.loadAsync(nightUrl)]);
for (const t of [plaza, night]) t.colorSpace = THREE.SRGBColorSpace;
envTex.mapping = THREE.EquirectangularReflectionMapping; scene.environment = envTex; scene.environmentIntensity = 0.8;
// Photographic backplate, drawn in screen space behind the actors.
const plate = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), new THREE.ShaderMaterial({
  depthTest: false, depthWrite: false, uniforms: { map: { value: plaza as THREE.Texture }, asp: { value: new THREE.Vector2(1, 1) }, grade: { value: new THREE.Vector4(1, 1, 1, 1) }, shift: { value: new THREE.Vector2() } },
  vertexShader: 'varying vec2 vUv; void main(){ vUv=uv; gl_Position=vec4(position.xy,1.,1.); }',
  fragmentShader: `uniform sampler2D map; uniform vec2 asp; uniform vec4 grade; uniform vec2 shift; varying vec2 vUv;
    void main(){ vec2 uv=(vUv-.5)*asp*.94+.5+shift; vec3 c=texture2D(map,uv).rgb; float l=dot(c,vec3(.3,.59,.11)); c=mix(vec3(l),c,grade.w)*grade.rgb; gl_FragColor=vec4(c*1.25,1.); }`,
}));
plate.frustumCulled = false; plate.renderOrder = -10; scene.add(plate);
function setPlate(t: THREE.Texture, g: [number, number, number, number], y = 0) {
  const u = plate.material.uniforms, im = t.image as HTMLImageElement, ia = im.width / im.height, sa = innerWidth / innerHeight;
  u.map.value = t; u.asp.value.set(sa > ia ? 1 : sa / ia, sa > ia ? ia / sa : 1); u.grade.value.set(...g); u.shift.value.set(0, y);
}
const sun = new THREE.DirectionalLight(0xffe2c0, 1.6); sun.position.copy(sunDir); scene.add(sun);
const composer = new EffectComposer(renderer, new THREE.WebGLRenderTarget(innerWidth, innerHeight, { type: THREE.HalfFloatType, samples: quality === 'low' ? 0 : 4 }));
composer.addPass(new RenderPass(scene, camera)); composer.addPass(new UnrealBloomPass(new THREE.Vector2(innerWidth, innerHeight), 0.35, 0.5, 1.4)); composer.addPass(new OutputPass());

// events
const L = new Map<string, Set<(e: any) => void>>();
const on = (k: string, f: (e: any) => void) => { if (!L.has(k)) L.set(k, new Set()); L.get(k)!.add(f); return () => { L.get(k)!.delete(f); }; };
const emit = (k: string, e?: any) => L.get(k)?.forEach((f) => f(e));

// input
const KEYS: Record<string, Action> = { KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', ShiftLeft: 'sprint', Space: 'jump', KeyC: 'descend', Mouse0: 'primary', Mouse2: 'secondary', Digit1: 'slot1', Digit2: 'slot2', Digit3: 'slot3', Digit4: 'slot4', Digit5: 'slot5', Digit6: 'slot6', KeyQ: 'synergy1', KeyE: 'synergy2', KeyR: 'utility', KeyF: 'interact', KeyT: 'talents', KeyM: 'map', Escape: 'pause' };
const down = new Set<string>(), hit = new Set<string>(), up = new Set<string>();
const press = (a?: string) => { if (a && !down.has(a)) { down.add(a); hit.add(a); } };
const rel = (a?: string) => { if (a && down.delete(a)) up.add(a); };
addEventListener('keydown', (e) => { if (!e.repeat) press(KEYS[e.code]); }); addEventListener('keyup', (e) => rel(KEYS[e.code]));
renderer.domElement.addEventListener('mousedown', (e) => { if (!document.pointerLockElement && !params.has('nolock')) renderer.domElement.requestPointerLock?.(); press(KEYS['Mouse' + e.button]); });
addEventListener('mouseup', (e) => rel(KEYS['Mouse' + e.button])); addEventListener('contextmenu', (e) => e.preventDefault());
const input = { enabled: true, move: { x: 0, y: 0 }, down: (a: Action) => input.enabled && down.has(a), pressed: (a: Action) => input.enabled && hit.has(a), released: (a: Action) => up.has(a) };

// entities
let nid = 1; const ents: Entity[] = [];
function entity(o: Partial<Entity> & { pos: Vec3 }): Entity {
  const e: any = { id: nid++, team: 'monster', name: 'x', kind: 'x', level: 1, position: o.pos, velocity: new THREE.Vector3(), radius: 0.5, height: 1.8, mass: 80, health: 100, maxHealth: 100, alive: true, object: new THREE.Group(), tags: new Set(), resist: {}, statuses: new Map(), ...o };
  e.object.position.copy(o.pos); e.position = e.object.position;
  e.takeDamage = (i: DamageInfo) => { if (!e.alive || e.invulnerable) return 0; const d = Math.min(e.health, i.amount * (e.resist[i.type] ?? 1)); e.health -= d; if (e.health <= 0) e.alive = false; return d; };
  e.heal = (n: number) => { e.health = Math.min(e.maxHealth, e.health + n); };
  e.addStatus = (s: any) => e.statuses.set(s.id, { ...s }); e.removeStatus = (s: string) => e.statuses.delete(s);
  e.applyImpulse = (v: Vec3) => e.velocity.add(v); e.setHeld = () => {};
  return e;
}
const hostile = (t: string, e: Entity) => e.alive && (t === 'monster' ? e.team === 'player' || e.team === 'ally' : e.team === 'monster');
const registry = {
  all: () => ents, add: (e: Entity) => { ents.push(e); emit('entity:spawned', { entity: e }); }, remove: (e: Entity) => { const i = ents.indexOf(e); if (i >= 0) ents.splice(i, 1); },
  query: (p: Vec3, r: number, f?: (e: Entity) => boolean) => ents.filter((e) => e.position.distanceTo(p) - e.radius <= r && (!f || f(e))),
  hostiles: (t: string, p: Vec3, r: number) => ents.filter((e) => hostile(t, e) && e.position.distanceTo(p) - e.radius <= r),
  raycast: () => null,
};
const mods = new Set<(t: Entity, i: DamageInfo) => DamageInfo | null>();
const combat: GameContext['combat'] = {
  damage(t, info) {
    let i: DamageInfo | null = info; for (const m of mods) { if (!i) break; i = m(t, i); } if (!i || !t.alive) return 0;
    const dealt = t.takeDamage(i); if (dealt > 0) emit('entity:damaged', { target: t, info: i, dealt, effectiveness: t.resist[i.type] ?? 1 });
    if (!t.alive) emit('entity:killed', { target: t, info: i }); return dealt;
  },
  damageArea(a) { const l = registry.hostiles(a.source?.team ?? 'player', a.center, a.radius); for (const e of l) combat.damage(e, { ...a, knockback: undefined, point: a.center }); return l; },
  cone(o, d, r, _h, info) { const l = registry.hostiles('player', o, r).filter((e) => e.position.clone().sub(o).setY(0).normalize().dot(d) > 0.3); l.forEach((e) => combat.damage(e, info)); return l; },
  addModifier(f) { mods.add(f); return () => mods.delete(f); },
};

const world = stubWorld();

const blobTex = (() => { const c = document.createElement('canvas'); c.width = c.height = 64; const g = c.getContext('2d')!; const r = g.createRadialGradient(32, 32, 0, 32, 32, 32); r.addColorStop(0, 'rgba(0,0,0,.7)'); r.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = r; g.fillRect(0, 0, 64, 64); return new THREE.CanvasTexture(c); })();
const mixers: { mx: THREE.AnimationMixer; g: THREE.Object3D }[] = [];
function figure(color: number, s = 1, anim = 'idle') {
  const g = new THREE.Group(), body = cloneSkinned(gltf.scene), mats: THREE.MeshStandardMaterial[] = [];
  body.traverse((o: any) => { if (o.isMesh) { o.material = o.material.clone(); o.material.color.multiply(new THREE.Color(color)); mats.push(o.material); o.frustumCulled = false; } });
  const mx = new THREE.AnimationMixer(body); const acts: Record<string, THREE.AnimationAction> = {};
  for (const c of gltf.animations) acts[c.name] = mx.clipAction(c);
  body.rotation.y = Math.PI; // Rocketbox models face +Z
  let cur = anim; acts[anim].play(); mx.update(Math.random() * 2);
  const blob = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 1.6).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: blobTex, transparent: true, depthWrite: false })); blob.position.y = 0.03;
  g.add(body, blob); g.scale.setScalar(s); scene.add(g); mixers.push({ mx, g });
  return { g, m: mats[0], mats, play(n: string) { if (n === cur) return; acts[n].reset().play(); acts[cur].crossFadeTo(acts[n], 0.2, false); cur = n; } };
}

// player
const fig = figure(0xd8d8d8);
const player: any = entity({ pos: world.startPoint.clone(), team: 'player', kind: 'player', name: 'Hero', object: fig.g });
let auraLight: THREE.PointLight | null = null;
Object.assign(player, {
  yaw: 0, onGround: true, flying: false, energy: 100, maxEnergy: 100, invulnerable: false, controlEnabled: true,
  locomotion: { runSpeed: 7, sprintSpeed: 12, jumpSpeed: 8, airJumps: 0, gravity: 22, airControl: 0.5, acceleration: 50, maxFallSpeed: 60, noFallDamage: false, canHover: false },
  avatar: { object: fig.g, setLocomotion() {}, play() {}, stop() {}, socket: () => fig.g, socketWorld: (_s: string, o = new THREE.Vector3()) => o.copy(player.position).setY(player.position.y + 1.3),
    setForm() {}, setAura: (_p: any, c: any, i: number) => { if (!auraLight) { auraLight = new THREE.PointLight(c, 1, 8); auraLight.position.set(0.8, 1.6, 0.6); fig.g.add(auraLight); } auraLight.color.set(c); auraLight.intensity = i * 1.2; },
    setScale() {}, setVisible: (v: boolean) => (fig.g.visible = v), setOpacity() {}, flash() {}, update() {} },
  addOverride: () => () => {}, moveAndCollide() {},
  wishDir: (o = new THREE.Vector3()) => o.set(input.move.x, 0, -input.move.y).applyAxisAngle(new THREE.Vector3(0, 1, 0), cam.yaw),
  aimRay: () => ({ origin: camera.position.clone(), dir: camera.getWorldDirection(new THREE.Vector3()) }),
  aimPoint(max = 60) {
    const { origin, dir } = player.aimRay(); let best: Entity | null = null, bs = 0.97;
    for (const e of registry.hostiles('player', player.position, max)) { const d = e.position.clone().setY(e.position.y + 1).sub(origin).normalize().dot(dir); if (d > bs) { bs = d; best = e; } }
    if (best) return { point: best.position.clone().setY(best.position.y + 1), entity: best, normal: new THREE.Vector3(0, 1, 0) };
    const h = world.raycast(origin, dir, max); return { point: h?.point ?? origin.addScaledVector(dir, max), entity: null, normal: new THREE.Vector3(0, 1, 0) };
  },
  faceAim() { player.yaw = cam.yaw; }, spendEnergy(n: number) { if (player.energy < n) return false; player.energy -= n; return true; },
  teleport(p: Vec3) { player.position.copy(p); player.velocity.set(0, 0, 0); },
});
ents.push(player);

// camera
let cine: ((dt: number, c: THREE.PerspectiveCamera) => void) | null = null, shake = 0;
const cam: GameContext['cam'] = { camera, yaw: 0, pitch: -0.02, distance: 5.2, shake(i) { shake = Math.max(shake, i); }, fovKick() {}, setDistance(d) { cam.distance = d; }, setCinematic(f) { cine = f; if (!f) { camera.fov = 55; camera.clearViewOffset(); camera.updateProjectionMatrix(); } } };
addEventListener('mousemove', (e) => { if (document.pointerLockElement || (e.buttons & 4)) { cam.yaw -= e.movementX * 0.003; cam.pitch = THREE.MathUtils.clamp(cam.pitch - e.movementY * 0.003, -1.2, 1.2); } });

// kit
const baseStats: BaseKitStats = { meleeDamage: 1, meleeRange: 2.5, meleeArc: 1, meleeKnockback: 1, meleeSpeed: 1, meleeType: 'physical', meleeDestruction: 0, comboLength: 3, maxLiftMass: 60, grabRange: 2.5, throwSpeed: 1, throwDamage: 1, canGrabEnemies: false, maxGrabEnemyMass: 0 };
const kmods: BaseKitModifier[] = []; const stats = { ...baseStats };
const rek = () => { Object.assign(stats, baseStats); kmods.forEach((m) => m.stats?.(stats)); };
const kitAb: AbilityDef[] = [
  { id: 'base.melee', name: 'Melee Combo', description: 'Chain punches and kicks. The third hit is a finisher.', powerId: 'base', icon: icon('melee'), kind: 'instant', cooldown: 0.35, energy: 0, activate() { player.faceAim(); const d = new THREE.Vector3(-Math.sin(cam.yaw), 0, -Math.cos(cam.yaw)); combat.cone(player.position, d, stats.meleeRange + 1, 1, { amount: 10 * stats.meleeDamage * powerScale(player.level), type: stats.meleeType, source: player }); } },
  { id: 'base.throw', name: 'Grab & Throw', description: 'Pick up a nearby object, then hurl it at your target.', powerId: 'base', icon: icon('throw'), kind: 'instant', cooldown: 1, energy: 0, activate() { const t = player.aimPoint(40); if (t.entity) combat.damage(t.entity, { amount: 15 * powerScale(player.level), type: 'physical', source: player }); } },
];

// render facade
const flashEl = document.getElementById('flash')!;
const lights: { l: THREE.PointLight; t: number; i: number }[] = [];
for (let i = 0; i < 4; i++) { const l = new THREE.PointLight(0xffffff, 0, 50, 1.5); scene.add(l); lights.push({ l, t: 0, i: 0 }); }
let li = 0;
const render: any = {
  renderer, scene, timeOfDay: 17.5, setTimeOfDay(h: number) { render.timeOfDay = h; }, sunDirection: sunDir, setWeather() {},
  uniforms: { time: { value: 0 }, night: { value: 0 }, fogColor: { value: new THREE.Color() }, sunDir: { value: sunDir }, sunColor: { value: new THREE.Color() } },
  fx: { flash(c: any, s: number, d: number) { flashEl.style.transition = 'none'; flashEl.style.background = '#' + new THREE.Color(c).getHexString(); flashEl.style.opacity = String(s * 0.7); void flashEl.offsetWidth; flashEl.style.transition = `opacity ${d}s`; flashEl.style.opacity = '0'; }, shockwave() {}, chromatic() {}, speedLines() {}, desaturate() {}, tint() {}, hitStop() {}, slowMo() {} },
  light(p: Vec3, c: any, i: number, r: number, d: number) { const s = lights[li++ % 4]; s.l.position.copy(p); s.l.color.set(c); s.l.distance = r * 1.5; s.i = i; s.l.intensity = i; s.t = d; return { position: s.l.position, set intensity(v: number) { s.l.intensity = v; }, get intensity() { return s.l.intensity; }, release() { s.l.intensity = 0; s.t = 0; } }; },
};

// monsters
const MI: [string, string, number, string, string[], string[], string[]][] = [
  ['crawler', 'Bilge Crawler', 1, 'Dungeness crabs grown to the size of dogs. They swarm the piers in packs and flank isolated targets.', ['electric', 'fire'], ['cold'], ['ground', 'swarm']],
  ['brute', 'Slagback Brute', 1, 'A hulking brute plated in hardened slag. Slow to turn, and its hide shrugs off blunt force.', ['cold', 'energy'], ['physical', 'fire'], ['ground', 'brute']],
  ['spitter', 'Fog Spitter', 2, 'A swollen amphibian that lobs caustic bile at anything in the air.', ['fire', 'kinetic'], ['radiation'], ['ranged', 'antiAir']],
  ['wisp', 'Static Wisp', 2, 'A drifting colony of charged organisms that nests in the overhead Muni wires.', ['force', 'physical'], ['electric'], ['flying']],
  ['hound', 'Fault Hound', 3, 'Runs down speedsters and drags them out of their stride.', ['cold', 'shadow'], ['kinetic'], ['fast', 'antiSpeed']],
  ['golem', 'Rebar Golem', 3, 'A slow giant whose hide has calcified around scrap and rebar.', ['force', 'radiation'], ['physical', 'fire'], ['tank', 'huge']],
  ['siren', 'Karl Siren', 4, 'A winged hunter that hides in the marine layer and dives on anything airborne.', ['energy', 'fire'], ['cold', 'shadow'], ['flying', 'ranged']],
  ['leech', 'Mind Leech', 4, 'Feeds on psychic force and throws it back.', ['physical', 'electric'], ['force'], ['antiTelekinesis']],
  ['titan', 'Bay Titan', 5, 'A deep-sea leviathan that surfaced in the shipping channel.', ['energy', 'cold'], ['kinetic', 'physical'], ['boss', 'huge']],
  ['seraph', 'Cinder Seraph', 5, 'A vast raptor with smouldering plumage, seen circling Twin Peaks.', ['cold', 'force'], ['fire'], ['flying', 'elite']],
  ['warden', 'Crystal Warden', 6, 'An armored sentinel crusted in crystal growth.', ['shadow', 'kinetic'], ['radiation', 'energy'], ['elite', 'tank']],
  ['lodestar', 'The Brood Titan', 6, 'The progenitor of the outbreak, vast enough to straddle a freeway.', ['force', 'cold'], ['radiation'], ['boss', 'huge']],
];
const catalog: MonsterInfo[] = MI.map(([kind, name, tier, description, w, r, tags]) => ({ kind, name, tier, description, minLevel: (tier - 1) * 10 + 1, maxLevel: tier * 10 + 2, weaknesses: w as any, resistances: r as any, tags, xp: 10 * tier * (tags.includes('boss') ? 10 : 1) }));
const mobs: { e: Entity; g?: string; cd: number }[] = [];
const passive = params.has('passive');
const monsters: GameContext['monsters'] = {
  catalog, ambientSpawning: false,
  spawn(kind, p, o) {
    const m = catalog.find((c) => c.kind === kind) ?? catalog[0]; const boss = m.tags.includes('boss');
    const s = boss ? 4 : o.elite ? 1.5 : 1 + Math.random() * 0.3; const f = figure(boss ? 0x6a4a48 : 0x6e6a66, s, passive ? 'walk' : 'run');
    const hp = 40 * powerScale(o.level) * (boss ? 40 : o.elite ? 5 : 1.5);
    const resist: any = {}; m.weaknesses.forEach((w) => (resist[w] = 1.5)); m.resistances.forEach((w) => (resist[w] = 0.5));
    const e = entity({ pos: p.clone(), kind, name: m.name, level: o.level, health: hp, maxHealth: hp, object: f.g, radius: 0.6 * s, height: 1.9 * s, resist, tags: new Set([...m.tags, ...(o.elite ? ['elite'] : [])]) });
    registry.add(e); mobs.push({ e, g: o.group, cd: 1 + Math.random() * 2 }); if (boss) emit('boss:spawned', { entity: e }); return e;
  },
  spawnGroup(p, level, budget, o) { const c = catalog.filter((m) => !m.tags.includes('boss') && m.minLevel <= level + 3); const pool = c.slice(-3); return Array.from({ length: budget }, (_, i) => monsters.spawn(pool[i % pool.length].kind, p.clone().add(new THREE.Vector3((Math.random() - 0.5) * 8, 0, (Math.random() - 0.5) * 8)), { level, group: o?.group })); },
  spawnBoss: (p, level) => monsters.spawn(level > 50 ? 'lodestar' : 'titan', p, { level }),
  alive: (g) => mobs.filter((m) => m.e.alive && (!g || m.g === g)).map((m) => m.e),
  despawn(g) { for (const m of mobs.filter((m) => !g || m.g === g)) { m.e.alive = false; registry.remove(m.e); m.e.object.removeFromParent(); mobs.splice(mobs.indexOf(m), 1); } },
};

let seed = Number(params.get('seed') ?? 42);
const ctx: GameContext = {
  THREE, scene, camera, quality, time: 0, dt: 0, params, uiRoot: document.getElementById('ui')!, events: { on, emit, onAny: on, emitAny: emit }, input, render, cam,
  audio: { play: () => null, setMusic() {}, setIntensity() {}, setVolume() {} }, world, entities: registry as any, combat,
  destruction: { impact() {}, register: () => () => {}, debris() {}, setDebrisProvider() {} }, props: { query: () => [], spawn: () => null as any, remove() {} },
  city: { alarm() {}, civiliansNear: () => [], density: 1 }, player, kit: { stats, abilities: kitAb, addModifier(m) { kmods.push(m); rek(); return () => { kmods.splice(kmods.indexOf(m), 1); rek(); }; }, held: () => null, perform() {} },
  powers: null as any, monsters, game: null as any, rand: () => ((seed = (seed * 16807) % 2147483647) / 2147483647),
};
// With ?real, any power packs present in the checkout replace their stubs.
const realPacks = import.meta.glob<{ pack: PowerPack; updateFx?: (c: GameContext, dt: number) => void }>('/src/powers/*/index.ts');
const loaded = params.has('real') ? (await Promise.all(Object.values(realPacks).map((f) => f()))).filter((m) => m.pack?.powers) : [];
const stub = stubPack(), realIds = new Set(loaded.flatMap((m) => m.pack.powers.map((p) => p.id)));
const powers = createPowerSystem(ctx, [{ powers: stub.powers.filter((p) => !realIds.has(p.id)), synergies: stub.synergies.filter((s) => !realIds.has(s.powers[0])) }, ...loaded.map((m) => m.pack)]); ctx.powers = powers;
const game = createGame(ctx); ctx.game = game;
const missions = params.has('fallback') ? null : stubMissions(ctx); if (missions) ctx.missions = missions;
const ui = createUI(ctx) as any;
const plateFor = (ph: string) => {
  if (ph === 'menu') setPlate(night, [1.1, 1.1, 1.1, 0.9]);
  else if (ph === 'powerSelect') { setPlate(plaza, [0.1, 0.11, 0.14, 0.35], -0.02); scene.environmentIntensity = 0.25; sun.intensity = 0.3; }
  else { setPlate(plaza, [0.86, 0.74, 0.62, 0.9], 0.0); scene.environmentIntensity = 0.8; sun.intensity = 1.6; }
};
on('game:phase', (e) => plateFor(e.phase));

function step(dt: number) {
  ctx.dt = dt; ctx.time += dt;
  input.move.x = (input.down('right') ? 1 : 0) - (input.down('left') ? 1 : 0); input.move.y = (input.down('forward') ? 1 : 0) - (input.down('back') ? 1 : 0);
  const paused = game.state.phase === 'paused';
  if (!paused) {
    const w = player.controlEnabled ? player.wishDir().normalize() : new THREE.Vector3();
    const sp = (input.down('sprint') ? player.locomotion.sprintSpeed : player.locomotion.runSpeed) * (game.state.phase === 'intro' ? 0.6 : 1);
    player.velocity.x = w.x * sp; player.velocity.z = w.z * sp;
    if (w.lengthSq() > 0) player.yaw = Math.atan2(-w.x, -w.z);
    if (player.locomotion.canHover && input.down('jump')) player.flying = true;
    if (player.flying) { player.velocity.y = input.down('jump') ? 15 : input.down('descend') ? -15 : 0; player.velocity.x *= 4; player.velocity.z *= 4; }
    else { if (input.pressed('jump') && player.onGround) player.velocity.y = player.locomotion.jumpSpeed; player.velocity.y -= player.locomotion.gravity * dt; }
    player.position.addScaledVector(player.velocity, dt); world.collide(player.position, 0.4, 1.8);
    const fl = world.floorHeight(player.position.x, player.position.z, player.position.y + 1);
    player.onGround = player.position.y <= fl; if (player.onGround) { player.position.y = fl; player.velocity.y = Math.max(0, player.velocity.y); if (input.down('descend')) player.flying = false; }
    fig.g.rotation.y = player.yaw; fig.play(w.lengthSq() > 0 ? 'run' : 'idle');
    for (const m of mixers) if (m.g.parent) m.mx.update(dt);
    player.energy = Math.min(player.maxEnergy, player.energy + 12 * dt);
    for (const m of [...mobs]) {
      const e = m.e; if (!e.alive) { (m as any).dead = ((m as any).dead ?? 0) + dt; e.object.scale.multiplyScalar(0.9); if ((m as any).dead > 0.5) { registry.remove(e); e.object.removeFromParent(); mobs.splice(mobs.indexOf(m), 1); } continue; }
      const d = player.position.clone().sub(e.position).setY(0); const l = d.length(); e.object.rotation.y = Math.atan2(-d.x, -d.z);
      if (passive || game.state.phase !== 'playing') continue;
      if (l > 1.5 + e.radius && l < 150) e.position.addScaledVector(d.normalize(), 4.5 * dt);
      else if (l < 10 && (m.cd -= dt) < 0) { m.cd = 2; combat.damage(player, { amount: 5 * powerScale(e.level), type: 'physical', source: e }); }
    }
    world.update(dt); stubFx(ctx).update(dt); (window as any).__previewTick?.(dt);
  }
  powers.update!(dt); if (!paused) for (const m of loaded) m.updateFx?.(ctx, dt); game.update!(dt); missions?.update(dt);
  if (cine) cine(dt, camera);
  else {
    const tgt = player.position.clone(); tgt.y += 1.9;
    const off = new THREE.Vector3(1.1, 0.2, cam.distance).applyEuler(new THREE.Euler(cam.pitch, cam.yaw, 0, 'YXZ'));
    camera.position.copy(tgt).add(off); camera.position.y = Math.max(camera.position.y, 0.5 + world.groundHeight(camera.position.x, camera.position.z));
    camera.rotation.set(cam.pitch, cam.yaw, 0, 'YXZ');
    if (shake > 0) { camera.rotation.x += (Math.random() - 0.5) * shake * 0.03; shake = Math.max(0, shake - dt * 2); }
  }
  camera.updateMatrixWorld();
  ui.update!(dt);
  for (const s of lights) if (s.t !== Infinity && s.t > 0) { s.t -= dt; s.l.intensity *= 0.92; if (s.t <= 0) s.l.intensity = 0; }
  hit.clear(); up.clear();
}
function draw() { composer.render(); }
addEventListener('resize', () => { renderer.setSize(innerWidth, innerHeight); composer.setSize(innerWidth, innerHeight); camera.aspect = innerWidth / innerHeight; camera.updateProjectionMatrix(); });

if (params.has('manual')) ui.setFixedDt(1 / 30);
const handle = { ctx, game, powers, ui, missions, step, draw, press, rel, manual: params.has('manual'), advance(sec: number) { for (let t = 0; t < sec; t += 1 / 30) step(1 / 30); draw(); } };
(window as any).__game = handle;
let last = performance.now();
renderer.setAnimationLoop((now) => { const dt = Math.min(0.05, Math.max(0, (now - last) / 1000)); last = now; if (handle.manual) return; step(dt); draw(); });
