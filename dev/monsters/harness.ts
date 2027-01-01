import * as THREE from 'three';
import type { DamageInfo, Entity, GameContext, StatusEffect } from '@/contracts';
import { powerScale } from '@/contracts';
import { makeEnv } from './env';
import { createMonsters } from '@/monsters';
import { preload } from '@/monsters/monster';
import { ROSTER } from '@/monsters/roster';
import type { Monsters } from '@/monsters/system';

const q = new URLSearchParams(location.search);
const low = q.get('q') === 'low';
const env = await makeEnv({ low, ground: (q.get('g') as any) || 'asphalt', extent: 30, radius: +(q.get('R') || 150), rot: +(q.get('rot') || 2) });

const handlers = new Map<string, Set<(e: any) => void>>();
const log: Record<string, number> = {};
const events = {
  on(k: string, f: any) { if (!handlers.has(k)) handlers.set(k, new Set()); handlers.get(k)!.add(f); return () => handlers.get(k)!.delete(f); },
  emit(k: string, e?: any) { log[k] = (log[k] || 0) + 1; handlers.get(k)?.forEach((f) => f(e)); },
  onAny(k: string, f: any) { return events.on(k, f); }, emitAny(k: string, e?: any) { events.emit(k, e); },
};
const ents: Entity[] = [];
const hostile = (a: string, b: string) => (a === 'monster' ? b === 'player' || b === 'ally' : (a === 'player' || a === 'ally') && b === 'monster');
const bd = (e: Entity, p: THREE.Vector3) => Math.max(0, Math.hypot(e.position.x - p.x, Math.max(0, Math.abs(p.y - (e.position.y + e.height / 2)) - e.height / 2), e.position.z - p.z) - e.radius);
const entities = {
  all: () => ents, add: (e: Entity) => { ents.push(e); events.emit('entity:spawned', { entity: e }); }, remove: (e: Entity) => { const i = ents.indexOf(e); if (i >= 0) ents.splice(i, 1); },
  query: (p: THREE.Vector3, r: number, f?: (e: Entity) => boolean) => ents.filter((e) => bd(e, p) <= r && (!f || f(e))),
  hostiles: (t: string, p: THREE.Vector3, r: number) => ents.filter((e) => e.alive && hostile(t, e.team) && bd(e, p) <= r),
  raycast: (o: THREE.Vector3, d: THREE.Vector3, max: number, f?: (e: Entity) => boolean) => {
    for (let s = 0; s <= max; s += 0.25) { const p = o.clone().addScaledVector(d, s); const e = ents.find((e) => e.alive && bd(e, p) <= 0 && (!f || f(e))); if (e) return { entity: e, point: p, dist: s }; }
    return null;
  },
};
let acc = 0;
const combat = {
  manageStatuses: true,
  damage(t: Entity, info: DamageInfo) {
    if (!t.alive) return 0; const sh = t.statuses.get('shield'); info = { ...info };
    if (sh) { const a = Math.min(sh.magnitude, info.amount); sh.magnitude -= a; info.amount -= a; if (sh.magnitude <= 0) t.removeStatus('shield'); }
    const dealt = t.takeDamage(info); if (info.knockback) t.applyImpulse(info.knockback);
    events.emit('entity:damaged', { target: t, info, dealt, effectiveness: t.resist[info.type] ?? 1 }); return dealt;
  },
  applyStatus(t: Entity, s: StatusEffect) { t.addStatus({ ...s }); events.emit('status:applied', { target: t, status: s }); },
  update(dt: number) {
    acc += dt; const tick = acc > 0.5; if (tick) acc = 0;
    for (const e of [...ents]) for (const s of [...e.statuses.values()]) {
      if (tick && s.id === 'regen') e.heal(s.magnitude / 2);
      if (tick && (s.id === 'burn' || s.id === 'irradiated')) combat.damage(e, { amount: s.magnitude / 2, type: 'fire', source: s.source, tags: ['dot'] });
      if (Number.isFinite(s.duration) && (s.duration -= dt) <= 0) e.removeStatus(s.id);
    }
  },
};
let nid = 1;
function dummy(team: any, x: number, z: number, hp: number): any {
  const e: any = { id: nid++, team, name: team, kind: team, level: 1, position: new THREE.Vector3(x, 0, z), velocity: new THREE.Vector3(), radius: 0.4, height: 1.8, mass: 80, health: hp, maxHealth: hp, alive: true, object: new THREE.Group(), tags: new Set(), resist: {}, statuses: new Map(), taken: 0,
    takeDamage(i: DamageInfo) { e.taken += i.amount; e.health -= i.amount; if (e.health <= 0) { if (team === 'player') e.health = e.maxHealth; else { e.alive = false; e.object.visible = false; events.emit('entity:killed', { target: e, info: i }); } } return i.amount; },
    heal(n: number) { e.health = Math.min(e.maxHealth, e.health + n); }, addStatus(s: StatusEffect) { e.statuses.set(s.id, { ...s }); }, removeStatus(id: string) { e.statuses.delete(id); },
    applyImpulse(v: THREE.Vector3) { e.velocity.add(v); e.impulses = (e.impulses || 0) + 1; }, setHeld() {} };
  entities.add(e); return e;
}
const level = +(q.get('level') || 1);
const player = dummy('player', 0, 0, 100 * powerScale(level)); Object.assign(player, { level, flying: false, onGround: true, yaw: 0 });
const civs: any[] = [];
const noop = () => {};
const fx = new Proxy({}, { get: () => noop });
const ctx: any = {
  THREE, scene: env.scene, camera: env.camera, quality: low ? 'low' : 'high', time: 0, dt: 0, params: q, events, entities, combat, player,
  rand: Math.random, audio: { play: noop }, cam: { camera: env.camera, yaw: 0, shake: noop },
  render: { fx, light: () => ({ release: noop }), uniforms: { night: { value: 0 } } },
  world: { groundHeight: () => 0, floorHeight: () => 0, isWater: () => false, raycast: (o: THREE.Vector3, d: THREE.Vector3, max: number) => { if (d.y >= 0) return null; const t = -o.y / d.y; return t <= max ? { point: o.clone().addScaledVector(d, t), normal: new THREE.Vector3(0, 1, 0), dist: t } : null; },
    collide: () => false, districtAt: () => ({ minLevel: 1, maxLevel: 60 }), randomStreetPoint: (p: THREE.Vector3) => p.clone().setY(0), surfaceAt: () => 'asphalt' },
  destruction: { impact: () => { log.impact = (log.impact || 0) + 1; }, debris: noop }, props: { query: () => [] },
  city: { alarm: noop, civiliansNear: (p: THREE.Vector3, r: number) => civs.filter((c) => c.alive && c.position.distanceTo(p) < r) },
  powers: { owned: () => (q.get('powers') || '').split(',').filter(Boolean) }, game: { state: { phase: 'playing', level } },
};
const sys = (await createMonsters(ctx as GameContext)) as Monsters;
sys.ambientSpawning = q.has('ambient');
if (q.has('all')) await Promise.all(ROSTER.map((d) => preload(d.kind)));

const camState = { yaw: 0.6, pitch: 0.25, dist: 14, target: new THREE.Vector3(0, 1.5, 0), fixed: false };
function step(dt: number) {
  ctx.time += dt; ctx.dt = dt;
  if (!player.pinned) {
    player.position.addScaledVector(player.velocity, dt); player.velocity.multiplyScalar(Math.exp(-5 * dt));
    if (!player.flying) { player.position.y = Math.max(0, player.position.y - 10 * dt); }
  }
  sys.update(dt); combat.update(dt);
  if (!camState.fixed) { const c = camState; env.camera.position.set(c.target.x + Math.sin(c.yaw) * Math.cos(c.pitch) * c.dist, c.target.y + Math.sin(c.pitch) * c.dist, c.target.z + Math.cos(c.yaw) * Math.cos(c.pitch) * c.dist); env.camera.lookAt(c.target); env.follow(c.target); }
}
const api: any = { ctx, sys, env, log, camState, player, civs, ROSTER, THREE, step, preload,
  advance(sec: number, dt = 1 / 30) { for (let i = 0; i < sec / dt; i++) step(dt); },
  civ(x: number, z: number) { const c = dummy('civilian', x, z, 20); civs.push(c); return c; },
  spawn(kind: string, x: number, z: number, o: any = {}) { return sys.spawn(kind, new THREE.Vector3(x, 0, z), { level, ...o }); },
  hit(m: Entity, amount: number, type: any = 'physical', extra: any = {}) { return combat.damage(m, { amount, type, source: player, ...extra }); },
  render: () => env.render(), hook: null as null | ((dt: number) => void),
};
(window as any).__game = api;
if (q.get('k')) q.get('k')!.split(',').forEach((k, i) => api.spawn(k, i * 5 - 5, -12, { alert: true }));
if (!q.has('manual')) {
  addEventListener('keydown', (e) => {
    const m = sys.alive()[0]; if (!m) return;
    const map: any = { Digit1: 'physical', Digit2: 'fire', Digit3: 'cold', Digit4: 'electric' };
    if (map[e.code]) api.hit(m, m.maxHealth * 0.3, map[e.code], { knockback: new THREE.Vector3(0, 6, -8) });
    if (e.code === 'KeyF') m.addStatus({ id: 'freeze', duration: 3, magnitude: 1, source: player });
    if (e.code === 'KeyC') sys.convert(m, 8);
    if (e.code === 'KeyG') sys.spawnGroup(new THREE.Vector3(0, 0, -20), level, 5, { alert: true });
  });
  let last = performance.now();
  const loop = (now: number) => { requestAnimationFrame(loop); const dt = Math.min(0.05, (now - last) / 1000); last = now; camState.yaw += dt * 0.1; step(dt); env.render(); };
  requestAnimationFrame(loop);
}
(window as any).__ready = true;

// ---- staged showcase used for media capture ----
const lineup: [string, number, number][] = [
  ['rex', -2, 22], ['golem', 9, 17], ['trike', -12, 15], ['pteranodon', 6, 24], ['brute', 3.5, 11], ['kraken', -6.5, 10], ['ursine', 13, 9],
  ['werewolf', -1.5, 6.5], ['rotstag', 8, 6], ['croc', -10, 4.5], ['weaver', 12.5, 2], ['stalker', 2.2, 2.5], ['hound', -4.5, 1.5], ['crab', 6, -0.5], ['tarantula', -1, -1.5], ['beetle', -7.5, -1],
];
api.lineup = () => {
  sys.despawn(); sys.passive = true; sys.rand = () => 0.7; camState.fixed = true; player.position.set(0, 0, -200);
  for (const [k, x, z] of lineup) {
    const d = ROSTER.find((r) => r.kind === k)!; const m = api.spawn(k, -x, z, { level: d.min }); m.yaw = Math.atan2(-x, 30 + z) * 0.8 + (x > 0 ? 0.35 : -0.35) + (k === 'rex' ? 0.7 : k === 'croc' ? -0.6 : 0);
    if (d.fly) { m.position.y = 9; (m as any).holdY = 9; }
  }
  api.hook = () => { for (const m of sys.list) if ((m as any).holdY) { m.position.y = (m as any).holdY; m.velocity.set(0, 0, 0); } };
  api.advance(1.5);
};
api.cam = (x: number, y: number, z: number, tx: number, ty: number, tz: number, ext = 30) => { camState.fixed = true; env.camera.position.set(x, y, z); env.camera.lookAt(tx, ty, tz); env.follow(new THREE.Vector3(tx, 0, tz), ext); };
api.frame = (dt: number) => { step(dt); api.hook?.(dt); for (const m of sys.list) m.object.position.copy(m.position); env.render(); };
