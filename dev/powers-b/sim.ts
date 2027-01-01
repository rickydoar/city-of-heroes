import * as THREE from 'three';
import { powerScale, TREE_COST } from '@/contracts';
import type { AbilityDef, Action, AreaDamage, BaseKit, BaseKitModifier, BaseKitStats, BaseMove, BaseMoveEvent, DamageInfo, Entity, GameContext, GameEvents, HeroAnim, HeroAvatar, ImpactInfo, LocomotionOverride, LocomotionParams, Player, PowerDef, PowerId, PowerPack, PowerRuntime, Prop, Quality, SlotId, SlotState, StatusEffect, StatusId, SynergyDef } from '@/contracts';
import { getFx, V } from '../../src/powers/b/fx/fx';
import { poseBuilding, propLayout, Rig, type Building, type PropSpec } from './scene';
import { rubbleMesh } from '../../src/powers/b/fx/assets';

const BASE_STATS: BaseKitStats = { meleeDamage: 1, meleeRange: 2.2, meleeArc: 1, meleeKnockback: 1, meleeSpeed: 1, meleeType: 'physical', meleeDestruction: 0, comboLength: 4, maxLiftMass: 60, grabRange: 2.5, throwSpeed: 1, throwDamage: 1, canGrabEnemies: false, maxGrabEnemyMass: 0 };
const BASE_LOCO: LocomotionParams = { runSpeed: 7, sprintSpeed: 12, jumpSpeed: 9, airJumps: 0, gravity: 24, airControl: 0.5, acceleration: 60, maxFallSpeed: 60, noFallDamage: false, canHover: false };

type Ent = Entity & { rig?: Rig; held: boolean; home: THREE.Vector3; flashT: number; atk: number; dead: number; ai: boolean };
type P = Prop & { half: number; active: boolean; dmg?: DamageInfo; by?: Entity; temp: boolean; spin: THREE.Vector3; age: number };

export function createSim(renderer: THREE.WebGLRenderer, scene: THREE.Scene, camera: THREE.PerspectiveCamera, buildings: Building[], quality: Quality, pack: PowerPack) {
  const ctx = { THREE, scene, camera, quality, time: 0, dt: 0.016, params: new URLSearchParams(location.search), uiRoot: document.body, rand: Math.random } as unknown as GameContext;
  const stats = { damage: 0, impacts: 0, maxPower: 0, kills: 0, launched: 0, sounds: 0, grabbed: 0 };
  const fx = getFx(ctx);

  // events
  const L = new Map<string, Set<(e: any) => void>>();
  const on = (k: string, f: (e: any) => void) => { if (!L.has(k)) L.set(k, new Set()); L.get(k)!.add(f); return () => { L.get(k)!.delete(f); }; };
  const emit = (k: string, e?: any) => { L.get(k)?.forEach((f) => f(e)); };
  ctx.events = { on, emit, onAny: on, emitAny: emit } as any;

  // input
  const down = new Set<Action>(), pressed = new Set<Action>(), released = new Set<Action>();
  ctx.input = { down: (a) => down.has(a), pressed: (a) => pressed.has(a), released: (a) => released.has(a), move: { x: 0, y: 0 }, enabled: true };
  const press = (a: Action) => { if (!down.has(a)) { down.add(a); pressed.add(a); } };
  const release = (a: Action) => { if (down.delete(a)) released.add(a); };

  // screen fx
  const sfx = { flash: 0, flashC: new THREE.Color(), flashD: 1, chroma: 0, desat: 0, tint: 0, tintC: new THREE.Color(), shake: 0, stop: 0, slow: 0, slowS: 1, waves: [] as { p: THREE.Vector3; s: number; t: number; d: number; r: number }[], fov: 0, weather: 0, weatherT: 0 };
  const lights = Array.from({ length: quality === 'low' ? 2 : 6 }, () => { const l = new THREE.PointLight(0xffffff, 0, 10, 1.6); scene.add(l); return { l, t: 0, d: 0, i: 0, busy: false }; });
  ctx.render = {
    renderer, scene, timeOfDay: 17.5, setTimeOfDay() {}, sunDirection: V(0, 1, 0),
    setWeather(w) { sfx.weatherT = Math.max(w.overcast ?? 0, w.storm ?? 0); },
    uniforms: { time: { value: 0 }, night: { value: 0 }, fogColor: { value: new THREE.Color() }, sunDir: { value: V(0, 1, 0) }, sunColor: { value: new THREE.Color(1, 1, 1) } },
    fx: {
      flash(c, s, d) { sfx.flashC.set(c); sfx.flash = Math.max(sfx.flash, s); sfx.flashD = Math.max(0.05, d); },
      shockwave(p, s, d, r = 10) { sfx.waves.push({ p: p.clone(), s, t: 0, d, r }); if (sfx.waves.length > 4) sfx.waves.shift(); },
      chromatic(s) { sfx.chroma = Math.max(sfx.chroma, s); }, speedLines() {}, desaturate(a) { sfx.desat = Math.max(sfx.desat, a); },
      tint(c, a) { sfx.tintC.set(c); sfx.tint = Math.max(sfx.tint, a); }, hitStop(d) { sfx.stop = Math.max(sfx.stop, d); }, slowMo(s, d) { sfx.slowS = s; sfx.slow = d; },
    },
    light(p, c, i, r, d) {
      const s = lights.find((x) => !x.busy) ?? lights[0];
      s.busy = true; s.l.position.copy(p); s.l.color.set(c); s.l.distance = r; s.i = i * 6; s.l.intensity = s.i; s.t = 0; s.d = d;
      return { position: s.l.position, get intensity() { return s.i / 6; }, set intensity(v) { s.i = v * 6; }, release() { s.busy = false; s.l.intensity = 0; } };
    },
  };
  ctx.audio = { play() { stats.sounds++; return { stop() {}, setPosition() {}, setVolume() {}, setPitch() {} }; }, setMusic() {}, setIntensity() {}, setVolume() {} };

  // world
  const ray = new THREE.Ray(), hitV = V(), plane = new THREE.Plane(V(0, 1, 0), 0);
  const live = () => buildings.filter((b) => b.fall < 0);
  ctx.world = {
    bounds: { minX: -400, maxX: 400, minZ: -400, maxZ: 400 }, seaLevel: -10, geoToWorld: () => V(), worldToGeo: () => ({ lat: 0, lon: 0 }),
    groundHeight: () => 0, isWater: () => false, surfaceAt: () => 'asphalt',
    floorHeight(x, z, y = 1e9) { for (const b of buildings) if (b.fall < 0 && x > b.box.min.x && x < b.box.max.x && z > b.box.min.z && z < b.box.max.z && b.h <= y + 0.5) return b.h; return 0; },
    raycast(o, d, max) {
      ray.set(o, d); let best: any = null, bd = max;
      if (d.y < -1e-5 && ray.intersectPlane(plane, hitV)) { const t = hitV.distanceTo(o); if (t <= bd) { bd = t; best = { point: hitV.clone(), normal: V(0, 1, 0), dist: t, surface: 'asphalt' }; } }
      for (const b of buildings) {
        if (b.fall >= 0 || b.box.containsPoint(o)) continue;
        if (ray.intersectBox(b.box, hitV)) {
          const t = hitV.distanceTo(o); if (t > bd) continue; bd = t;
          const n = V(), e = 0.01;
          if (Math.abs(hitV.x - b.box.min.x) < e) n.x = -1; else if (Math.abs(hitV.x - b.box.max.x) < e) n.x = 1; else if (Math.abs(hitV.z - b.box.min.z) < e) n.z = -1; else if (Math.abs(hitV.z - b.box.max.z) < e) n.z = 1; else n.y = 1;
          best = { point: hitV.clone(), normal: n, dist: t, surface: 'concrete', object: b };
        }
      }
      return best;
    },
    collide(p, r, _h, outN) {
      let hit = false;
      for (const b of buildings) {
        if (b.fall >= 0 || p.y >= b.h - 0.3) continue;
        const { min, max } = b.box;
        if (p.x < min.x - r || p.x > max.x + r || p.z < min.z - r || p.z > max.z + r) continue;
        const o = [p.x - (min.x - r), max.x + r - p.x, p.z - (min.z - r), max.z + r - p.z], m = Math.min(...o), i = o.indexOf(m);
        const n = [V(-1, 0, 0), V(1, 0, 0), V(0, 0, -1), V(0, 0, 1)][i]; p.addScaledVector(n, m); outN?.copy(n); hit = true;
      }
      return hit;
    },
    landmarks: [], districts: [], districtAt: () => null, roadsNear: () => [], randomStreetPoint: (p, r) => V(p.x + (Math.random() - 0.5) * r, 0, p.z + (Math.random() - 0.5) * r),
    getMapCanvas: () => document.createElement('canvas'), startPoint: V(),
  };

  // entities
  let nid = 1; const ents: Ent[] = [];
  const ctr = (e: Entity) => V(e.position.x, e.position.y + e.height / 2, e.position.z);
  const gap = (e: Entity, p: THREE.Vector3) => { const y = Math.max(e.position.y, Math.min(e.position.y + e.height, p.y)); return Math.max(0, Math.hypot(e.position.x - p.x, y - p.y, e.position.z - p.z) - e.radius); };
  ctx.entities = {
    all: () => ents, add: (e) => { ents.push(e as Ent); }, remove: (e) => { const i = ents.indexOf(e as Ent); if (i >= 0) ents.splice(i, 1); e.object.removeFromParent(); },
    query: (p, r, f) => ents.filter((e) => e.alive && gap(e, p) <= r && (!f || f(e))),
    hostiles: (team, p, r) => ents.filter((e) => e.alive && (team === 'monster' ? e.team === 'player' || e.team === 'ally' : e.team === 'monster') && gap(e, p) <= r),
    raycast(o, d, max, f) {
      let best: any = null, bd = max;
      for (const e of ents) {
        if (!e.alive || (f && !f(e))) continue;
        const c = ctr(e), t = Math.max(0, Math.min(max, c.clone().sub(o).dot(d))), q = o.clone().addScaledVector(d, t);
        if (t < bd && gap(e, q) < 0.25) { bd = t; best = { entity: e, point: q, dist: t }; }
      }
      return best;
    },
  };
  function entity(team: Entity['team'], kind: string, p: THREE.Vector3, level: number, o: Partial<Ent> = {}): Ent {
    const e = {
      id: nid++, team, name: kind, kind, level, position: p.clone(), velocity: V(), radius: 0.6, height: 2, mass: 120, health: 40 * powerScale(level), maxHealth: 40 * powerScale(level),
      alive: true, object: new THREE.Group(), tags: new Set<string>(['ground', 'grabbable']), resist: {}, statuses: new Map<StatusId, StatusEffect>(), held: false, home: p.clone(), flashT: 0, atk: 1 + Math.random() * 2, dead: 0, ai: false,
      takeDamage(i: DamageInfo) { const d = Math.min(e.health, i.amount * (e.resist[i.type] ?? 1)); e.health -= d; return d; },
      heal(n: number) { e.health = Math.min(e.maxHealth, e.health + n); },
      addStatus(s: StatusEffect) { e.statuses.set(s.id, { ...s }); emit('status:applied', { target: e, status: s }); },
      removeStatus(id: StatusId) { e.statuses.delete(id); },
      applyImpulse(v: THREE.Vector3) { if (!e.held) e.velocity.addScaledVector(v, e.tags.has('boss') ? 0.1 : 1); },
      setHeld(h: boolean) { e.held = h; if (h) stats.grabbed++; },
      ...o,
    } as Ent;
    return e;
  }

  // combat
  const mods = new Set<(t: Entity, i: DamageInfo) => DamageInfo | null>();
  ctx.combat = {
    addModifier(f) { mods.add(f); return () => { mods.delete(f); }; },
    damage(t, info) {
      if (!t.alive) return 0;
      let i: DamageInfo | null = info;
      for (const m of mods) { i = m(t, i); if (!i) return 0; }
      if (t === (player as Entity) && player.invulnerable) return 0;
      i = { ...i };
      const emp = i.source?.statuses.get('empower'), wk = i.source?.statuses.get('weaken'), vu = t.statuses.get('vulnerable');
      i.amount *= (1 + (emp?.magnitude ?? 0)) * (1 - (wk?.magnitude ?? 0)) * (1 + (vu?.magnitude ?? 0));
      const sh = t.statuses.get('shield');
      if (sh) { const a = Math.min(sh.magnitude, i.amount); sh.magnitude -= a; i.amount -= a; if (sh.magnitude <= 0) t.statuses.delete('shield'); }
      const dealt = t.takeDamage(i);
      if (i.source === player) stats.damage += dealt;
      if (i.knockback && t !== (player as Entity)) t.applyImpulse(i.knockback);
      (t as Ent).flashT = 0.1;
      emit('entity:damaged', { target: t, info: i, dealt, effectiveness: t.resist[i.type] ?? 1 });
      if (t.health <= 0.001 && t.alive) {
        if (t === (player as Entity)) { t.health = t.maxHealth; return dealt; }
        t.alive = false; stats.kills++; emit('entity:killed', { target: t, info: i });
      }
      return dealt;
    },
    damageArea(a: AreaDamage) {
      const hit = ctx.entities.hostiles(a.source?.team ?? 'player', a.center, a.radius);
      for (const e of hit) {
        const d = ctr(e).sub(a.center), f = 1 - (a.falloff ?? 0) * Math.min(1, d.length() / a.radius);
        const kb = d.setY(0).normalize().multiplyScalar(a.knockback ?? 0); kb.y = a.lift ?? 0;
        ctx.combat.damage(e, { ...a, amount: a.amount * f, knockback: kb, point: ctr(e) });
        if (a.status && e.alive) e.addStatus(a.status);
      }
      const pw = a.destruction ?? Math.min(100, (a.amount / powerScale(a.source?.level ?? 1)) * 0.4);
      if (pw > 0) ctx.destruction.impact({ point: a.center, radius: a.radius, power: pw, type: a.type, byPlayer: true });
      return hit;
    },
    cone(o, d, r, half, info) { const h = ctx.entities.hostiles('player', o, r).filter((e) => ctr(e).sub(o).normalize().angleTo(d) <= half); h.forEach((e) => ctx.combat.damage(e, info)); return h; },
  };

  // props
  const props: P[] = [];
  function addProp(s: PropSpec, x: number, z: number, yaw = 0, y?: number, temp = false): P {
    const object = s.make(); object.position.set(x, y ?? s.half, z); object.rotation.y = yaw; scene.add(object);
    const p: P = {
      id: nid++, kind: s.kind, object, position: object.position, velocity: V(), radius: s.radius, mass: s.mass, health: 50 + s.mass / 10, held: false, surface: s.surface, half: s.half, active: false, temp, spin: V(), age: 0,
      setHeld(h) { p.held = h; p.active = !h; if (h) stats.grabbed++; },
      launch(v, by, dmg) { p.held = false; p.active = true; p.velocity.copy(v); p.by = by; p.dmg = dmg; p.spin.set(Math.random() * 6 - 3, Math.random() * 4 - 2, Math.random() * 6 - 3); stats.launched++; },
      damage(i) { p.health -= i.amount; },
    };
    props.push(p); return p;
  }
  ctx.props = {
    query: (p, r, max = Infinity) => props.filter((q) => q.mass <= max && q.position.distanceTo(p) <= r + q.radius),
    spawn(kind, p, size, object) {
      const make = () => object ?? rubbleMesh(kind, size * 0.6);
      const q = addProp({ kind, mass: 200 * size ** 3, radius: size * 0.6, half: size * 0.35, surface: 'concrete', make }, p.x, p.z, Math.random() * 6, p.y, true);
      q.active = true; return q;
    },
    remove(q) { const i = props.indexOf(q as P); if (i >= 0) props.splice(i, 1); q.object.removeFromParent(); },
  };
  function populate() {
    for (const q of [...props]) ctx.props.remove(q);
    for (const { spec, p, yaw } of propLayout()) addProp(spec, p.x, p.z, yaw, p.y + spec.half);
  }

  // destruction
  ctx.destruction = {
    register: () => () => {}, setDebrisProvider() {},
    debris(p, _k, n, s) { fx.debris(p, Math.min(n, 20), s, 0.2); },
    impact(i: ImpactInfo) {
      stats.impacts++; stats.maxPower = Math.max(stats.maxPower, i.power); emit('world:impact', i);
      for (const b of live()) {
        const d = b.box.distanceToPoint(i.point); if (d > i.radius) continue;
        const dmg = i.power * (1 - (d / i.radius) * 0.5) * 0.6; b.hp -= dmg;
        const at = b.box.clampPoint(i.point, V());
        if (i.power > 8 && Math.random() < 0.5) { fx.debris(at, 4 + i.power / 6, 8, 0.3, { floor: 0 }); fx.smokePuff(at, 2 + i.power / 20, 2, 0x8a8078, { speed: 4, life: 2, alpha: 0.4 }); }
        if (b.hp <= 0 || i.power >= 100) { b.fall = 0; for (let n = 0; n < 6; n++) fx.plume(V(b.x + (Math.random() - 0.5) * b.w, 0, b.z + (Math.random() - 0.5) * b.d), 9, 4); emit('world:destroyed', { kind: 'building', point: V(b.x, 0, b.z), size: b.h, byPlayer: true }); }
        else if (i.power >= 15) emit('world:destroyed', { kind: 'buildingPart', point: at, size: i.radius, byPlayer: true });
      }
      if (i.power >= 40) for (const q of props) {
        if (q.held || q.active || q.temp) continue;
        const d = q.position.distanceTo(i.point); if (d > i.radius || i.power * 150 < q.mass) continue;
        const v = q.position.clone().sub(i.point).setY(0).normalize().multiplyScalar(4 + i.power * 0.2); v.y = 4 + i.power * 0.15;
        q.launch(v); stats.launched--;
      }
    },
  };

  // player
  const rig = new Rig('hero'); scene.add(rig.root);
  let anim: HeroAnim = 'idle', animT = 0, animD = 0;
  const avatar: HeroAvatar = {
    object: rig.root, setLocomotion() {}, play(a, o) { anim = a; animD = Math.max(0.5, o?.duration ?? 0.6); animT = animD; rig.play(clipFor(a), true, 1.3, true); }, stop() { animT = 0; },
    socket: (s) => (s === 'handL' ? rig.handL : s === 'handR' ? rig.handR : s === 'head' ? rig.head : s === 'chest' ? rig.chest : rig.root),
    socketWorld(s, out = V()) { rig.root.updateMatrixWorld(true); return avatar.socket(s).getWorldPosition(out); },
    setForm() {}, setAura(_p, c, i) { rig.glow(c, i * 0.05); }, setScale(s) { rig.root.scale.setScalar(s); },
    setVisible(v) { rig.root.visible = v; }, setOpacity(o) { for (const m of rig.mats) { m.transparent = o < 1; m.opacity = o; } }, flash() {}, update() {},
  };
  const overrides: LocomotionOverride[] = [];
  const camState = { yaw: 0, pitch: -0.08, dist: 6.5, aim: null as THREE.Vector3 | null, cine: null as null | ((dt: number, c: THREE.PerspectiveCamera) => void) };
  const pe = entity('player', 'player', V(0, 0, 10), 1, { radius: 0.4, height: 1.8, mass: 80, health: 100, maxHealth: 100, object: rig.root, tags: new Set() });
  const fwd = () => V(-Math.sin(camState.yaw), 0, -Math.cos(camState.yaw));
  const player = Object.assign(pe, {
    avatar, yaw: 0, onGround: true, flying: false, energy: 100, maxEnergy: 100, locomotion: { ...BASE_LOCO }, invulnerable: false, controlEnabled: true,
    addOverride(o: LocomotionOverride) { overrides.push(o); overrides.sort((a, b) => b.priority - a.priority); return () => { const i = overrides.indexOf(o); if (i >= 0) overrides.splice(i, 1); }; },
    moveAndCollide(dt: number) {
      player.position.addScaledVector(player.velocity, dt); ctx.world.collide(player.position, 0.4, 1.8);
      const f = ctx.world.floorHeight(player.position.x, player.position.z, player.position.y + 0.5);
      if (player.position.y <= f) { player.position.y = f; if (player.velocity.y < 0) player.velocity.y = 0; player.onGround = true; } else player.onGround = player.position.y - f < 0.05;
    },
    wishDir(out = V()) { const f = fwd(), r = V(-f.z, 0, f.x); return out.set(0, 0, 0).addScaledVector(f, ctx.input.move.y).addScaledVector(r, ctx.input.move.x).clampLength(0, 1); },
    aimRay() {
      if (camState.aim) { const o = ctr(player); return { origin: o, dir: camState.aim.clone().sub(o).normalize() }; }
      const d = camera.getWorldDirection(V()); return { origin: camera.position.clone().addScaledVector(d, camState.dist * 0.8), dir: d };
    },
    aimPoint(max = 100) {
      const { origin, dir } = player.aimRay();
      if (camState.aim) { const e = ctx.entities.hostiles('player', camState.aim, 1.5)[0] ?? null; return { point: camState.aim.clone(), entity: e, normal: V(0, 1, 0) }; }
      const w = ctx.world.raycast(origin, dir, max), e = ctx.entities.raycast(origin, dir, w?.dist ?? max, (x) => x.team === 'monster');
      if (e) return { point: e.point, entity: e.entity, normal: dir.clone().negate() };
      return w ? { point: w.point, entity: null, normal: w.normal } : { point: origin.clone().addScaledVector(dir, max), entity: null, normal: V(0, 1, 0) };
    },
    faceAim() { const d = player.aimRay().dir; player.yaw = Math.atan2(-d.x, -d.z); rig.root.rotation.y = player.yaw; },
    spendEnergy(n: number) { if (player.energy < n) return false; player.energy -= n; return true; },
    teleport(p: THREE.Vector3) { player.position.copy(p); player.velocity.set(0, 0, 0); },
  }) as Ent & Player;
  ents.push(player as any); ctx.player = player;

  ctx.cam = { camera, get yaw() { return camState.yaw; }, set yaw(v) { camState.yaw = v; }, get pitch() { return camState.pitch; }, set pitch(v) { camState.pitch = v; }, get distance() { return camState.dist; }, set distance(v) { camState.dist = v; },
    shake(i) { sfx.shake = Math.max(sfx.shake, i); }, fovKick(d) { sfx.fov = d; }, setDistance(d) { camState.dist = d; }, setCinematic(f) { camState.cine = f; } };

  // monsters
  function spawn(kind: string, p: THREE.Vector3, o: { level?: number; hp?: number; ai?: boolean } = {}) {
    const boss = kind === 'boss', fly = kind === 'flyer', big = kind === 'brute';
    const r = new Rig(boss || big ? 'mob2' : 'mob1'), s = boss ? 4 : big ? 1.6 : 1;
    r.root.scale.setScalar(s); scene.add(r.root);
    const level = o.level ?? player.level, hp = 40 * powerScale(level) * (o.hp ?? 1) * (boss ? 40 : big ? 4 : 1);
    const e = entity('monster', kind, p, level, { rig: r, object: r.root, radius: 0.6 * s, height: 1.9 * s, mass: boss ? 50000 : big ? 1800 : 110, health: hp, maxHealth: hp, ai: !!o.ai, tags: new Set(boss ? ['boss', 'huge'] : fly ? ['flying'] : big ? ['elite', 'ground'] : ['ground', 'grabbable']) });
    r.root.position.copy(p); ents.push(e); emit('entity:spawned', { entity: e }); return e;
  }
  ctx.monsters = {
    catalog: [], ambientSpawning: false, spawn: (k, p, o) => spawn(k, p, o), spawnGroup: (p, level, n) => Array.from({ length: n }, (_, i) => spawn('grunt', p.clone().add(V(Math.cos(i) * 4, 0, Math.sin(i) * 4)), { level })),
    spawnBoss: (p, level) => spawn('boss', p, { level }), alive: () => ents.filter((e) => e.team === 'monster' && e.alive), despawn() { clearMobs(); },
    convert(e, d) { e.team = 'ally'; setTimeoutGame(d, () => { e.team = 'monster'; }); },
  };
  const timers: { t: number; f: () => void }[] = [];
  const setTimeoutGame = (t: number, f: () => void) => timers.push({ t, f });
  const clearMobs = () => { for (const e of [...ents]) if (e !== (player as any)) ctx.entities.remove(e); };
  ctx.city = { alarm() {}, civiliansNear: () => [], density: 1 };
  ctx.game = { state: { phase: 'playing', level: 1, xp: 0, xpToNext: 100, talentPoints: 0, pendingPicks: 0, cityHealth: 1, kills: 0, objectives: [], stats: {} }, addXp() {}, setPhase() {}, offerPowers: () => [], choosePower() {}, save() {}, load: () => false };

  // base kit
  const kmods: BaseKitModifier[] = []; let ks = { ...BASE_STATS }; let held: Prop | Entity | null = null; let combo = 0, comboT = 0;
  const recompute = () => { ks = { ...BASE_STATS }; kmods.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0)).forEach((m) => m.stats?.(ks)); };
  function move(mv: BaseMove, o: Partial<BaseMoveEvent>, dmg: number, resolve: (e: BaseMoveEvent) => void, animName?: HeroAnim) {
    const e: BaseMoveEvent = { move: mv, step: combo, origin: ctr(player), dir: fwd(), targets: [], damage: { amount: dmg * powerScale(player.level), type: 'physical', source: player, abilityId: 'base.melee', tags: ['melee'] }, cancelled: false, ...o };
    if (camState.aim) e.dir = player.aimRay().dir.setY(0).normalize();
    for (const m of kmods) m.before?.(e);
    let a = animName; for (const m of kmods) a = m.anim?.(mv, e.step) ?? a;
    if (a) avatar.play(a, { duration: 0.35 });
    if (!e.cancelled) resolve(e);
    for (const m of kmods) m.after?.(e);
    return e;
  }
  const isProp = (b: any): b is Prop => 'launch' in b;
  const kit: BaseKit = {
    get stats() { return ks; }, abilities: [],
    addModifier(m) { kmods.push(m); recompute(); return () => { kmods.splice(kmods.indexOf(m), 1); recompute(); }; },
    held: () => held,
    perform(w) {
      if (w === 'melee') {
        player.faceAim();
        const d = camState.aim ? player.aimRay().dir.setY(0).normalize() : fwd();
        combo = comboT > 0 ? (combo + 1) % ks.comboLength : 0; comboT = 1.2;
        const mv: BaseMove = !player.onGround ? 'airAttack' : down.has('sprint') ? 'sprintAttack' : combo === ks.comboLength - 1 ? 'finisher' : combo === 2 ? 'kick' : 'punch';
        const targets = ctx.entities.hostiles('player', ctr(player), ks.meleeRange).filter((e) => { const t = e.position.clone().sub(player.position).setY(0); return t.length() < 1 || t.normalize().angleTo(d) <= ks.meleeArc; });
        const base = (mv === 'finisher' ? 14 : 9) * ks.meleeDamage;
        move(mv, { targets, damage: { amount: base * powerScale(player.level), type: ks.meleeType, source: player, abilityId: 'base.melee', tags: ['melee'], knockback: d.clone().multiplyScalar((mv === 'finisher' ? 9 : 2) * ks.meleeKnockback) } }, base, (e) => {
          for (const t of e.targets) ctx.combat.damage(t, { ...e.damage, point: ctr(t) });
          if (ks.meleeDestruction > 0) ctx.destruction.impact({ point: ctr(player).addScaledVector(d, 1.5), radius: 2, power: ks.meleeDestruction, type: ks.meleeType, byPlayer: true });
        }, mv === 'kick' ? 'kick' : mv === 'finisher' ? 'kickSpin' : combo % 2 ? 'punchAlt' : 'punch');
      } else if (w === 'dodge') {
        const d = player.wishDir(); if (d.lengthSq() < 0.01) d.copy(fwd());
        move('dodge', { dir: d }, 0, () => { player.velocity.addScaledVector(d, 16); dodgeT = 0.25; }, 'dodge');
      } else if (held) {
        const h = held, tgt = player.aimPoint(80).point;
        move('throw', { prop: isProp(h) ? h : undefined, targets: isProp(h) ? [] : [h], dir: player.aimRay().dir }, 15 * ks.throwDamage, (e) => {
          held = null; const sp = 28 * ks.throwSpeed, T = Math.max(0.2, h.position.distanceTo(tgt) / sp), v = tgt.clone().sub(h.position).divideScalar(T); v.y += 4.9 * T * 1.6;
          h.setHeld(false);
          if (isProp(h)) h.launch(v, player, { ...e.damage, tags: ['thrown'] }); else { h.velocity.copy(v); thrownE.set(h as Ent, e.damage); }
        }, 'throw');
        if (held === h) { held = null; }
      } else {
        const { origin, dir } = player.aimRay();
        const score = (p: THREE.Vector3) => { const t = p.clone().sub(ctr(player)), l = t.length(); return camState.aim ? p.distanceTo(camState.aim) : l + (1 - p.clone().sub(origin).normalize().dot(dir)) * 60; };
        const cands: (Prop | Entity)[] = ctx.props.query(player.position, ks.grabRange, ks.maxLiftMass).filter((q) => !q.held);
        if (ks.canGrabEnemies) cands.push(...ctx.entities.hostiles('player', player.position, ks.grabRange).filter((e) => e.mass <= ks.maxGrabEnemyMass && !(e as Ent).held));
        const pick = cands.sort((a, b) => score(a.position) - score(b.position))[0];
        move('grab', { prop: pick && isProp(pick) ? pick : undefined, targets: pick && !isProp(pick) ? [pick] : [] }, 0, () => { if (pick) { held = pick; pick.setHeld(true, player); } }, 'lift');
      }
    },
  };
  const thrownE = new Map<Ent, DamageInfo>();
  let dodgeT = 0, jumps = 0, wasSprint = false;
  ctx.kit = kit;

  // powers
  const defs = new Map<PowerId, PowerDef>(pack.powers.map((p) => [p.id, p]));
  const ranks = new Map<string, number>(); let owned: PowerId[] = [];
  type RT = PowerRuntime & { tasks: { f: (dt: number, t: number) => boolean | void; t: number; dead?: boolean }[]; ends: (() => void)[]; invested: number; mastery: number };
  const rts = new Map<string, { rt: RT; def?: PowerDef; syn?: SynergyDef }>();
  const invested = (id: PowerId) => [...ranks].reduce((s, [k, v]) => s + (k.startsWith(id + '.') ? v : 0), 0);
  function mkRt(id: PowerId | 'synergy', inv: number): RT {
    const rt: RT = { ctx, player, powerId: id, rank: (n) => ranks.get(n) ?? 0, has: (n) => (ranks.get(n) ?? 0) > 0, invested: inv, mastery: Math.min(1, inv / TREE_COST), dmg: (b) => b * powerScale(player.level), state: {}, tasks: [], ends: [],
      run(f) { const t = { f, t: 0, dead: false }; rt.tasks.push(t); return () => { t.dead = true; }; },
      after(s, f) { return rt.run((_d, t) => { if (t >= s) { f(); return false; } }); }, onDispose(f) { rt.ends.push(f); } };
    return rt;
  }
  const active = () => pack.synergies.filter((s) => s.powers.every((p) => (defs.has(p) ? owned.includes(p) && invested(p) >= (s.requiresPoints ?? 5) : foreign.has(p))));
  const foreign = new Set<PowerId>();
  const slots: SlotState[] = (['primary', 'secondary', 'slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'synergy1', 'synergy2'] as SlotId[]).map((slot) => ({ slot, ability: null, cooldown: 0, cooldownMax: 0, active: false, usable: true }));
  const holding = new Map<string, { t: number; a: AbilityDef; rt: RT }>();
  const cds = new Map<string, number>();
  function reinstall() {
    for (const { rt } of rts.values()) rt.ends.splice(0).forEach((f) => f());
    rts.clear(); holding.clear(); player.locomotion = { ...BASE_LOCO };
    for (const id of owned) { const def = defs.get(id)!, rt = mkRt(id, invested(id)); rts.set(id, { rt, def }); def.install(rt); }
    for (const s of active()) { const rt = mkRt('synergy', 30); rts.set(s.id, { rt, syn: s }); s.install?.(rt); }
    const ab = unlocked(); let i = 2, j = 8;
    slots.forEach((s) => { s.ability = null; s.active = false; });
    for (const a of ab) { if (a.powerId === 'synergy') { if (j < 10) slots[j++].ability = a; } else if (i < 8) slots[i++].ability = a; }
    emit('loadout:changed', {});
  }
  const unlocked = () => [...owned.flatMap((id) => { const d = defs.get(id)!; return d.abilities.filter((a) => a.id === d.baseAbility || d.talents.some((t) => t.grants === a.id && ranks.get(t.id))); }), ...active().flatMap((s) => (s.ability ? [s.ability] : []))];
  const rtFor = (a: AbilityDef) => [...rts.values()].find((r) => r.def?.abilities.includes(a) || r.syn?.ability === a)?.rt;
  ctx.powers = {
    defs, synergies: pack.synergies, owned: () => owned, grant(id) { if (!owned.includes(id)) owned.push(id); reinstall(); }, rank: (n) => ranks.get(n) ?? 0, invested,
    canLearn: () => true, learn(n) { ranks.set(n, 1); reinstall(); return true; }, respec() { ranks.clear(); reinstall(); }, unlockedAbilities: unlocked, activeSynergies: active,
    slots: () => slots.map((s) => ({ ...s, cooldown: s.ability ? cds.get(s.ability.id) ?? 0 : 0, cooldownMax: s.ability?.cooldown ?? 0, active: !!s.ability && holding.has(s.ability.id) })),
    equip(slot, id) { const s = slots.find((x) => x.slot === slot)!; s.ability = unlocked().find((a) => a.id === id) ?? null; }, runtime: (id) => rts.get(id)?.rt ?? null,
  };
  const sim = { godMode: true };
  function cast(id: string) {
    const a = [...pack.powers.flatMap((p) => p.abilities), ...pack.synergies.flatMap((s) => (s.ability ? [s.ability] : []))].find((x) => x.id === id);
    if (!a) throw new Error('no ability ' + id);
    const rt = rtFor(a); if (!rt) return false;
    if (!sim.godMode && ((cds.get(id) ?? 0) > 0 || player.energy < a.energy)) return false;
    if (a.anim) avatar.play(a.anim, { duration: 0.6 });
    if (a.activate(ctx, rt) === false) return false;
    if (!sim.godMode) { player.energy -= a.energy; cds.set(id, a.cooldown); }
    emit('ability:cast', { abilityId: id, powerId: a.powerId, point: player.position.clone() } as GameEvents['ability:cast']);
    if (a.kind !== 'instant') holding.set(id, { t: 0, a, rt });
    return true;
  }
  function uncast(id: string) { const h = holding.get(id); if (h) { holding.delete(id); h.a.release?.(ctx, h.rt, h.t); } }
  function loadout(ids: PowerId[], points: number | string[], level = 30, extra: PowerId[] = []) {
    owned = [...ids]; ranks.clear(); foreign.clear(); extra.forEach((p) => foreign.add(p));
    player.level = level; player.maxHealth = player.health = 100 * powerScale(level); ctx.game.state.level = level;
    for (const id of ids) {
      const ts = [...defs.get(id)!.talents].sort((a, b) => a.tier - b.tier);
      if (Array.isArray(points)) ts.filter((t) => points.includes(t.id)).forEach((t) => ranks.set(t.id, 1));
      else ts.slice(0, points).forEach((t) => ranks.set(t.id, 1));
    }
    reinstall();
  }

  function step(raw: number) {
    let dt = Math.min(raw, 0.05);
    sfx.flash = Math.max(0, sfx.flash - dt / sfx.flashD * 0.5); sfx.chroma = Math.max(0, sfx.chroma - dt * 1.5); sfx.desat = Math.max(0, sfx.desat - dt); sfx.tint = Math.max(0, sfx.tint - dt * 0.8);
    sfx.shake = Math.max(0, sfx.shake - dt * 1.6); sfx.fov *= Math.exp(-dt * 5); sfx.weather += (sfx.weatherT - sfx.weather) * Math.min(1, dt * 2);
    for (const w of sfx.waves) w.t += dt; sfx.waves = sfx.waves.filter((w) => w.t < w.d);
    if (sfx.stop > 0) { sfx.stop -= dt; dt *= 0.1; } else if (sfx.slow > 0) { sfx.slow -= dt; dt *= sfx.slowS; }
    ctx.dt = dt; ctx.time += dt; ctx.render.uniforms.time.value = ctx.time;
    for (let i = timers.length - 1; i >= 0; i--) if ((timers[i].t -= dt) <= 0) timers.splice(i, 1)[0].f();
    for (const [k, v] of cds) cds.set(k, Math.max(0, v - dt));
    player.energy = Math.min(100, player.energy + 12 * dt); comboT -= dt; dodgeT -= dt;

    // locomotion
    const lo = player.locomotion;
    if (pressed.has('jump') && (player.onGround || jumps < lo.airJumps)) {
      if (!player.onGround) jumps++;
      move('jump', { step: jumps }, 0, () => { player.velocity.y = lo.jumpSpeed; player.onGround = false; player.position.y += 0.05; });
    }
    const spr = down.has('sprint') && ctx.input.move.y > 0;
    if (spr && !wasSprint) move('sprint', {}, 0, () => {}); wasSprint = spr;
    if (!overrides.some((o) => o.update(dt, player))) {
      const w = player.wishDir().multiplyScalar(down.has('sprint') ? lo.sprintSpeed : lo.runSpeed);
      if (dodgeT <= 0) { const a = 1 - Math.exp(-(player.onGround ? 14 : 4 * lo.airControl * 2) * dt); player.velocity.x += (w.x - player.velocity.x) * a; player.velocity.z += (w.z - player.velocity.z) * a; }
      if (w.lengthSq() > 0.1) player.yaw = Math.atan2(-w.x, -w.z);
      player.velocity.y = Math.max(-lo.maxFallSpeed, player.velocity.y - lo.gravity * dt);
      const was = player.onGround, vy = -player.velocity.y;
      player.moveAndCollide(dt);
      if (!was && player.onGround) { jumps = 0; emit('player:landed', { speed: vy, point: player.position.clone() }); move('land', {}, 0, () => {}); }
    }
    rig.root.position.copy(player.position); rig.root.rotation.y = player.yaw;
    pose(dt);
    if (held) {
      const d = camState.aim ? player.aimRay().dir.setY(0).normalize() : fwd(), far = ks.grabRange > 6;
      const t = player.position.clone().addScaledVector(d, (far ? 4 : 1) + held.radius).add(V(0, far ? 2.5 + held.radius * 0.5 : 2.2, 0));
      if (far) t.addScaledVector(V(-d.z, 0, d.x), 1.5);
      held.position.lerp(t, 1 - Math.exp(-10 * dt));
    }
    for (const h of holding.values()) { h.t += dt; h.a.sustain?.(ctx, h.rt, dt, h.t); }
    for (const { rt } of rts.values()) { for (const t of rt.tasks) if (!t.dead) { t.t += dt; if (t.f(dt, t.t) === false) t.dead = true; } rt.tasks = rt.tasks.filter((t) => !t.dead); }

    // entities
    for (const e of [...ents]) {
      for (const [id, s] of e.statuses) {
        s.duration -= dt;
        if ((id === 'burn' || id === 'irradiated') && Math.random() < dt * 4) ctx.combat.damage(e, { amount: s.magnitude / 4, type: id === 'burn' ? 'fire' : 'radiation', source: s.source, powerId: s.powerId, tags: ['dot'] });
        if (id === 'regen') e.heal(s.magnitude * dt);
        if (s.duration <= 0) e.statuses.delete(id);
      }
      if (e === (player as any)) continue;
      const r = e.rig!;
      if (!e.alive) { r.play('dead'); e.dead += dt; if (r.kind === 'mob1') { r.body.rotation.x = Math.min(1.45, e.dead * 5); r.body.position.y = Math.min(0.3, e.dead); } if (e.dead > 3) { ctx.entities.remove(e); continue; } }
      if (!e.held) {
        const fly = e.tags.has('flying') && e.alive, st = e.statuses;
        const locked = !e.alive || st.has('stun') || st.has('freeze') || st.has('root') || st.has('lift');
        if (e.ai && !locked) {
          const to = (e.team === 'ally' ? ctx.entities.hostiles('ally', e.position, 40)[0] : player as Entity);
          if (to) {
            const d = to.position.clone().sub(e.position).setY(0), l = d.length(); d.normalize();
            if (st.has('fear')) d.negate();
            const sp = 4.5 * (1 - (st.get('slow')?.magnitude ?? 0)) * (1 - (st.get('chill')?.magnitude ?? 0));
            if ((l > 2 + e.radius || st.has('fear')) && e.position.y < 0.1 || fly && l > 6) { e.velocity.x += (d.x * sp - e.velocity.x) * Math.min(1, dt * 5); e.velocity.z += (d.z * sp - e.velocity.z) * Math.min(1, dt * 5); }
            e.atk -= dt;
            if (l < 3 + e.radius && e.atk <= 0) { e.atk = 2 + Math.random() * 2; ctx.combat.damage(to, { amount: 6 * powerScale(e.level), type: 'physical', source: e, tags: ['melee'] }); }
          }
        }
        if (fly && !locked) e.velocity.y += ((e.home.y - e.position.y) * 2 - e.velocity.y) * Math.min(1, dt * 3); else e.velocity.y -= 20 * dt;
        e.position.addScaledVector(e.velocity, dt);
        const th = thrownE.get(e);
        const bumped = ctx.world.collide(e.position, e.radius, e.height);
        if (th && (bumped || e.position.y <= 0)) { thrownE.delete(e); ctx.combat.damageArea({ ...th, knockback: 6, center: e.position.clone(), radius: 3, source: player }); }
        if (e.position.y <= 0) { e.position.y = 0; if (e.velocity.y < 0) e.velocity.y = 0; const f = Math.exp(-6 * dt); e.velocity.x *= f; e.velocity.z *= f; }
        if (e.alive) { const d = player.position.clone().sub(e.position); r.root.rotation.y = Math.atan2(-d.x, -d.z); }
      }
      r.root.position.copy(e.position);
      if (e.alive) {
        if (e.held || e.position.y > 0.6) r.play('air');
        else if (Math.hypot(e.velocity.x, e.velocity.z) > 1.5) r.play('run');
        else r.play('idle');
        r.body.rotation.x += ((e.flashT > 0 ? 0.25 : e.held ? 0.5 : 0) - r.body.rotation.x) * Math.min(1, dt * 12);
      }
      if (!e.statuses.has('freeze')) r.mixer.update(dt);
      e.flashT -= dt;
      if (e.statuses.has('freeze') || e.statuses.has('chill')) r.glow(0x2a5a90, 0.5); else r.glow(0xffffff, 0);
    }
    // props
    for (const q of [...props]) {
      if (q.temp && (q.age += dt) > 20 && !q.held) { ctx.props.remove(q); continue; }
      if (q.held || !q.active) continue;
      q.velocity.y -= 9.81 * 1.6 * dt; q.position.addScaledVector(q.velocity, dt);
      q.object.rotation.x += q.spin.x * dt; q.object.rotation.y += q.spin.y * dt; q.object.rotation.z += q.spin.z * dt;
      const sp = q.velocity.length();
      let hit = false;
      if (q.dmg && sp > 8 && ctx.entities.hostiles('player', q.position, q.radius).length) hit = true;
      const tmp = q.position.clone(); tmp.y -= q.half;
      if (ctx.world.collide(tmp, Math.min(1.5, q.radius * 0.6), 1)) { q.position.x = tmp.x; q.position.z = tmp.z; hit = sp > 8; if (!hit) q.velocity.multiplyScalar(-0.3); }
      if (q.position.y < q.half) {
        q.position.y = q.half; if (sp > 10) hit = true;
        q.velocity.y *= -0.25; q.velocity.x *= 0.6; q.velocity.z *= 0.6; q.spin.multiplyScalar(0.5);
        if (q.velocity.length() < 2) { q.active = false; q.velocity.set(0, 0, 0); q.object.rotation.x = q.object.rotation.z = 0; q.dmg = undefined; }
      }
      if (hit) {
        if (q.dmg) { const d = q.dmg; q.dmg = undefined; ctx.combat.damageArea({ ...d, center: q.position.clone(), radius: q.radius + 1.5, knockback: 8, lift: 4 }); fx.dust(V(q.position.x, 0, q.position.z), 2 + q.radius, 6); }
        q.velocity.multiplyScalar(0.3);
      }
    }
    for (const b of buildings) if (b.fall >= 0 && b.fall < 3) {
      b.fall += dt; poseBuilding(b);
      if (Math.random() < dt * 10) fx.billow(V(b.x - Math.sign(b.x) * b.w / 2, 3 + Math.random() * 4, b.z + (Math.random() - 0.5) * b.d), 6, 1, 0x8f857a, 3.5);
    }
    for (const s of lights) if (s.busy) { s.t += dt; if (s.d !== Infinity) { const k = 1 - s.t / s.d; if (k <= 0) { s.busy = false; s.l.intensity = 0; } else s.l.intensity = s.i * k; } else s.l.intensity = s.i; }

    // camera
    if (camState.cine) camState.cine(dt, camera);
    else {
      const d = V(-Math.sin(camState.yaw) * Math.cos(camState.pitch), Math.sin(camState.pitch), -Math.cos(camState.yaw) * Math.cos(camState.pitch));
      const r = V(-d.z, 0, d.x).normalize(), tgt = player.position.clone().add(V(0, 1.7, 0)).addScaledVector(r, 0.9);
      camera.position.copy(tgt).addScaledVector(d, -camState.dist); camera.position.y = Math.max(0.3, camera.position.y);
      camera.lookAt(tgt.addScaledVector(d, 10));
    }
    if (sfx.shake > 0) { const s = sfx.shake * sfx.shake * 0.5; camera.position.add(V((Math.random() - 0.5) * s, (Math.random() - 0.5) * s, (Math.random() - 0.5) * s)); }
    camera.fov = 60 + sfx.fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    fx.drive(driver, dt);
    pressed.clear(); released.clear();
  }
  const driver = {};
  function clipFor(a: string) {
    if (a === 'punch') return 'punch_jab';
    if (a === 'punchAlt') return 'punch_cross';
    if (a === 'kick') return 'kick_front';
    if (a === 'kickSpin') return 'kick_roundhouse';
    if (a === 'throw') return 'throw';
    if (/Up|lift|powerUp|roar/.test(a)) return 'cast_loop';
    if (a === 'dodge' || a === 'dash') return 'roll';
    return 'cast_shoot';
  }
  function pose(dt: number) {
    animT -= dt;
    const sp = Math.hypot(player.velocity.x, player.velocity.z);
    if (holding.size) rig.play('cast_loop');
    else if (animT <= 0) rig.play(!player.onGround ? 'jump_loop' : sp > 9 ? 'sprint' : sp > 1 ? 'run' : held ? 'cast_loop' : 'idle');
    void anim; rig.mixer.update(dt);
  }
  function reset() {
    for (const { rt } of rts.values()) rt.ends.splice(0).forEach((f) => f());
    rts.clear(); holding.clear(); overrides.length = 0; fx.clear(); clearMobs(); held = null; thrownE.clear(); timers.length = 0;
    down.clear(); pressed.clear(); released.clear(); ctx.input.move.x = ctx.input.move.y = 0;
    for (const b of buildings) { b.hp = b.maxHp; if (b.fall >= 0) { b.fall = -1; poseBuilding(b); } }
    for (const s of lights) { s.busy = false; s.l.intensity = 0; }
    Object.assign(sfx, { flash: 0, chroma: 0, desat: 0, tint: 0, shake: 0, stop: 0, slow: 0, waves: [], weather: 0, weatherT: 0, fov: 0 });
    player.teleport(V(0, 0, 10)); player.statuses.clear(); player.onGround = true; player.yaw = 0; player.health = player.maxHealth; player.invulnerable = false;
    avatar.setVisible(true); avatar.setOpacity(1); avatar.setScale(1); avatar.setAura(null, 0, 0);
    camState.yaw = 0; camState.pitch = -0.08; camState.aim = null; camState.cine = null; camState.dist = 6.5;
    populate(); reinstall();
  }
  fx.drive(driver, 0);
  populate();
  return Object.assign(sim, { ctx, fx, stats, sfx, player, camState, props, ents, buildings, spawn, addProp, step, reset, cast, uncast, loadout, press, release, clearMobs, move, populate, rts, foreign });
}
export type Sim = ReturnType<typeof createSim>;
