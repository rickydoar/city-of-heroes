import * as THREE from 'three';
import type { DestructionHandler, DestructionSystem, Entity, GameContext, ImpactInfo, Prop, Quality } from '@/contracts';
import { createCity } from '@/city';
import { createEnv } from './env';
import { createStubWorld } from './world';

const params = new URLSearchParams(location.search);
const quality = (params.get('q') ?? 'high') as Quality;
const manual = params.has('manual');
const night = params.has('night');
const W = innerWidth, H = innerHeight;
const env = await createEnv(W, H, quality !== 'low' && !params.has('nopost'), quality === 'low' ? 1024 : 4096);
const { scene, camera, renderer } = env;
const stub = await createStubWorld(scene, !params.has('plain'));
const world = stub.world;

// ---- stub services ----
const subs = new Map<string, Set<(e: any) => void>>();
const log: Record<string, number> = {};
const events = {
  on(k: string, fn: (e: any) => void) { (subs.get(k) ?? subs.set(k, new Set()).get(k)!).add(fn); return () => subs.get(k)!.delete(fn); },
  emit(k: string, e?: any) { log[k] = (log[k] ?? 0) + 1; subs.get(k)?.forEach((f) => f(e)); },
  onAny(k: string, fn: (e: any) => void) { return events.on(k, fn); },
  emitAny(k: string, e?: any) { events.emit(k, e); },
};
const handlers = new Set<DestructionHandler>();
const destruction: DestructionSystem = {
  impact(i) { handlers.forEach((h) => h.impact(i)); events.emit('world:impact', i); },
  register(h) { handlers.add(h); return () => handlers.delete(h); },
  debris() {},
  setDebrisProvider(fn) { destruction.debris = fn; },
};
destruction.register({ impact(i) {
  const b = stub.damage(i.point, i.radius, i.power);
  if (b) {
    const c = new THREE.Vector3((b.x0 + b.x1) / 2, 3, (b.z0 + b.z1) / 2);
    events.emit('world:destroyed', { kind: 'building', point: c, size: Math.max(b.x1 - b.x0, b.z1 - b.z0) * 1.3, byPlayer: !!i.byPlayer });
  }
} });

const ents: Entity[] = [];
const hostile = (a: string, b: string) => (a === 'monster') !== (b === 'monster') && a !== 'civilian' && b !== 'civilian';
const entities = {
  all: () => ents,
  add: (e: Entity) => { ents.push(e); },
  remove: (e: Entity) => { const i = ents.indexOf(e); if (i >= 0) ents.splice(i, 1); },
  query: (p: THREE.Vector3, r: number, f?: (e: Entity) => boolean) => ents.filter((e) => e.position.distanceTo(p) < r + e.radius && (!f || f(e))),
  hostiles: (t: string, p: THREE.Vector3, r: number) => ents.filter((e) => e.alive && hostile(t, e.team) && e.position.distanceTo(p) < r + e.radius),
  raycast: () => null,
};
let eid = 1;
function entity(team: Entity['team'], p: THREE.Vector3, hp = 100): Entity {
  const e: any = { id: eid++, team, name: team, kind: team, level: 1, position: p.clone(), velocity: new THREE.Vector3(), radius: 0.5, height: 1.8, mass: 90, health: hp, maxHealth: hp, alive: true, object: new THREE.Object3D(), tags: new Set(), resist: {}, statuses: new Map(),
    takeDamage(i: any) { e.health -= i.amount; if (e.health <= 0) e.alive = false; if (i.knockback) e.velocity.add(i.knockback); return i.amount; },
    heal() {}, addStatus() {}, removeStatus() {}, applyImpulse(v: THREE.Vector3) { e.velocity.add(v); }, setHeld() {} };
  ents.push(e); return e;
}
const combat = {
  damage(t: Entity, i: any) {
    const was = t.alive, dealt = t.takeDamage(i);
    events.emit('entity:damaged', { target: t, info: i, dealt, effectiveness: 1 });
    if (was && !t.alive) events.emit('entity:killed', { target: t, info: i });
    return dealt;
  },
  damageArea(a: any) {
    const hit = entities.hostiles(a.source?.team ?? 'player', a.center, a.radius);
    hit.forEach((e) => combat.damage(e, a));
    destruction.impact({ point: a.center, radius: a.radius, power: a.destruction ?? a.amount * 0.4, type: a.type, byPlayer: true });
    return hit;
  },
  cone: () => [], addModifier: () => () => {},
};

const lights = Array.from({ length: 6 }, () => { const l = new THREE.PointLight(0xffffff, 0, 10, 1.4); scene.add(l); return { l, life: 0, max: 1, i: 0, h: { position: l.position, intensity: 0, release() {} } }; });
let shake = 0, shakeT = 0, shock = { t: 1, d: 1, s: 0, p: new THREE.Vector3() };
const uniforms = { time: { value: 0 }, night: { value: night ? 1 : 0 }, fogColor: { value: new THREE.Color(0xb9b4ab) }, sunDir: { value: env.sunDir }, sunColor: { value: new THREE.Color(1.2, 1.05, 0.9) } };
if (night) {
  scene.environmentIntensity = 0.06; scene.backgroundIntensity = 0.03; env.sun.intensity = 0.15; env.sun.color.set(0x8090c0);
  (scene.fog as THREE.FogExp2).color.set(0x0c1018); uniforms.sunColor.value.setRGB(0.05, 0.06, 0.1); renderer.toneMappingExposure = 1.6;
}
const noop = () => {};
const render = {
  renderer, scene, uniforms, timeOfDay: night ? 23 : 17, sunDirection: env.sunDir, setTimeOfDay: noop, setWeather: noop,
  fx: { flash: noop, chromatic: noop, speedLines: noop, desaturate: noop, tint: noop, hitStop: noop, slowMo: noop, shockwave(p: THREE.Vector3, s: number, d: number) { shock = { t: 0, d, s, p: p.clone() }; } },
  light(p: THREE.Vector3, c: THREE.ColorRepresentation, i: number, range: number, dur: number) {
    const s = lights.find((x) => x.life <= 0) ?? lights[0];
    s.l.position.copy(p); s.l.color.set(c); s.l.distance = range; s.life = s.max = dur; s.i = i; s.h.intensity = i;
    s.h.release = () => { s.life = 0; s.l.intensity = 0; };
    return s.h;
  },
};

const player: any = Object.assign(entity('player', world.startPoint, 1e6), { yaw: 0, onGround: true, flying: false });
const ctx: any = { THREE, scene, camera, quality, time: 0, dt: 0, params, uiRoot: document.body, events, render, world, entities, combat, destruction,
  cam: { camera, shake(i: number, d = 0.4) { shake = Math.max(shake, i); shakeT = Math.max(shakeT, d); } },
  audio: { play: (n: string) => { log['sfx:' + n] = (log['sfx:' + n] ?? 0) + 1; return { stop: noop, setPosition: noop, setVolume: noop, setPitch: noop }; } },
  rand: Math.random };
const mod = await createCity(ctx as GameContext);
ctx.city = mod.city; ctx.props = mod.props; ctx.player = player;
const dbg = (mod.city as any).debug;

// ---- camera ----
let yaw = 0, pitch = 0;
const camPos = new THREE.Vector3(6.5, 5.2, 62);
function look(x: number, y: number, z: number, tx: number, ty: number, tz: number) {
  camPos.set(x, y + 3, z); camera.position.copy(camPos); camera.lookAt(tx, ty + 3, tz);
  const e = new THREE.Euler().setFromQuaternion(camera.quaternion, 'YXZ'); yaw = e.y; pitch = e.x;
  player.position.set(x, 3, z);
}
look(5, 2.2, 70, -2, 2.5, 20);

function step(dt: number) {
  ctx.time += dt; ctx.dt = dt; uniforms.time.value = ctx.time;
  camera.position.copy(camPos); camera.rotation.set(pitch, yaw, 0, 'YXZ');
  for (const e of ents) if (e.team === 'monster') {
    e.position.addScaledVector(e.velocity, dt); e.velocity.multiplyScalar(Math.exp(-3 * dt));
    e.object.position.copy(e.position); if (!e.alive) e.object.visible = false;
  }
  if (held) { camera.getWorldDirection(fwd); held.position.lerp(tmp.copy(camPos).addScaledVector(fwd, 3 + held.radius * 1.5), 1 - Math.exp(-12 * dt)); }
  mod.update!(dt);
  stub.update(dt, ctx.time);
  for (const s of lights) {
    if (s.life <= 0) { s.l.intensity = 0; continue; }
    s.life -= dt; s.l.intensity = (s.max === Infinity ? s.h.intensity : s.i * Math.max(0, s.life / s.max)) * Math.pow(s.l.distance * 0.3, 1.4) * 0.7;
  }
  if (shakeT > 0) { shakeT -= dt; camera.rotation.x += (Math.random() - 0.5) * shake * 0.03; camera.rotation.y += (Math.random() - 0.5) * shake * 0.03; if (shakeT <= 0) shake = 0; }
  if (env.grade) {
    shock.t += dt; const k = shock.t / shock.d;
    tmp.copy(shock.p).project(camera);
    env.grade.uniforms.uShock.value.set(tmp.x * 0.5 + 0.5, tmp.y * 0.5 + 0.5, k * 0.6, k < 1 ? (1 - k) * shock.s : 0);
  }
}
const fwd = new THREE.Vector3(), tmp = new THREE.Vector3();
let held: Prop | null = null;
const sim = (sec: number, dt = 1 / 30) => { for (let t = 0; t < sec; t += dt) step(dt); };
const draw = () => env.render(ctx.time);

function aim() {
  camera.getWorldDirection(fwd);
  const hit = world.raycast(camera.position, fwd, 300);
  let d = hit?.dist ?? 60, target: Prop | null = null;
  for (const p of mod.props.query(tmp.copy(camera.position).addScaledVector(fwd, 40), 45)) {
    const v = p.position.clone().sub(camera.position), t = v.dot(fwd);
    if (t > 0 && t < d && v.addScaledVector(fwd, -t).length() < p.radius) { d = t; target = p; }
  }
  return { point: camera.position.clone().addScaledVector(fwd, d), target, normal: hit?.normal ?? new THREE.Vector3(0, 1, 0) };
}
function monster(x: number, z: number, size = 2) {
  const e = entity('monster', new THREE.Vector3(x, 3, z), 150);
  e.height = size; e.radius = size * 0.4; e.mass = size * 150;
  const m = new THREE.Mesh(new THREE.CapsuleGeometry(e.radius, size * 0.4), new THREE.MeshStandardMaterial({ color: 0x553333, roughness: 0.6 }));
  m.position.y = size / 2; m.castShadow = true; e.object.add(m); scene.add(e.object);
  return e;
}

(window as any).__game = {
  ctx, mod, dbg, env, stub, log, look, step, sim, draw, monster, THREE, ents,
  stats: () => ({ edges: dbg.net.edges.length, cars: dbg.traffic.cars.length, peds: dbg.crowd?.peds.length, things: dbg.props.things.length, parked: dbg.street.parked, ...dbg.props.stats, boats: dbg.ambient.boats.length, flocks: dbg.ambient.flocks.length, emitters: dbg.fx.emitters.length, calls: renderer.info.render.calls, tris: renderer.info.render.triangles }),
  hit: (x: number, y: number, z: number, radius: number, power: number, type: ImpactInfo['type'] = 'physical') => destruction.impact({ point: new THREE.Vector3(x, y + 3, z), radius, power, type, byPlayer: true }),
};

step(1 / 30);
if (manual) { renderer.info.autoReset = true; }
else {
  const keys = new Set<string>();
  addEventListener('keydown', (e) => {
    keys.add(e.code);
    const a = aim();
    if (e.code === 'KeyF') {
      if (held) { held.launch(fwd.clone().multiplyScalar(35), player); held = null; }
      else { held = a.target ?? mod.props.query(camera.position, 8)[0] ?? null; held?.setHeld(true, player); }
    }
    if (e.code === 'KeyG') { const p = mod.props.spawn('boulder', camera.position.clone().addScaledVector(fwd, 4), 2); p.launch(fwd.clone().multiplyScalar(45), player); }
    if (e.code === 'KeyX') destruction.impact({ point: a.point, radius: 14, power: 70, type: 'physical', byPlayer: true });
    if (e.code === 'KeyB') destruction.debris(a.point, 'concrete', 120, 14, a.normal);
    if (e.code === 'KeyC') (mod.city as any).cheer(player.position, 60);
    if (e.code === 'KeyM') monster(a.point.x, a.point.z);
    if (e.code === 'KeyK') for (const m of ents) if (m.team === 'monster' && m.alive) combat.damage(m, { amount: 1e4, type: 'physical', source: player });
  });
  addEventListener('keyup', (e) => keys.delete(e.code));
  addEventListener('contextmenu', (e) => e.preventDefault());
  renderer.domElement.addEventListener('click', () => renderer.domElement.requestPointerLock());
  addEventListener('mousemove', (e) => { if (document.pointerLockElement) { yaw -= e.movementX * 0.002; pitch = Math.max(-1.5, Math.min(1.5, pitch - e.movementY * 0.002)); } });
  addEventListener('mousedown', (e) => {
    if (!document.pointerLockElement) return;
    const a = aim();
    destruction.impact({ point: a.point, radius: e.button === 2 ? 8 : 1.5, power: e.button === 2 ? 25 : 8, type: e.button === 2 ? 'fire' : 'physical', dir: fwd.clone(), byPlayer: true });
  });
  let prev = performance.now();
  renderer.setAnimationLoop((now) => {
    const dt = Math.min(0.05, (now - prev) / 1000); prev = now;
    const sp = (keys.has('ShiftLeft') ? 40 : 10) * dt;
    const f = (keys.has('KeyW') ? 1 : 0) - (keys.has('KeyS') ? 1 : 0), r = (keys.has('KeyD') ? 1 : 0) - (keys.has('KeyA') ? 1 : 0);
    camPos.x += (-Math.sin(yaw) * f + Math.cos(yaw) * r) * sp; camPos.z += (-Math.cos(yaw) * f - Math.sin(yaw) * r) * sp;
    camPos.y = Math.max(3.5, camPos.y + ((keys.has('KeyE') ? 1 : 0) - (keys.has('KeyQ') ? 1 : 0)) * sp);
    player.position.set(camPos.x, 3, camPos.z);
    step(dt); draw();
  });
}
(window as any).__ready = true;
