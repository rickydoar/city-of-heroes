import * as THREE from 'three';
import { powerScale, TREE_COST } from '@/contracts';
import type {
  AbilityDef, Action, BaseKit, BaseKitModifier, BaseKitStats, BaseMove, BaseMoveEvent, DamageInfo, Entity, GameContext, HeroAvatar, HeroSocket,
  LocomotionOverride, LocomotionParams, Player, PowerId, PowerPack, PowerRuntime, Prop, SlotId, StatusId, SynergyDef, Vec3,
} from '@/contracts';
import { clone as cloneSkinned } from 'three/addons/utils/SkeletonUtils.js';
import { animateRig, loadModels, makeRig, makeStage, type Rig } from './scene';
import { makePoser } from './poser';
import { getFx } from '@/powers/a/fx/fx';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
let nextId = 1;

interface Dummy extends Entity { rig: Rig; av: { o: THREE.Object3D; mixer: THREE.AnimationMixer; play(n: string): void; poser: ReturnType<typeof makePoser> }; held: boolean; home: THREE.Vector3; flashT: number; deadT: number; flyH: number }
interface SProp extends Prop { active: boolean; dmg?: DamageInfo; by?: Entity; home: THREE.Vector3; rest: number; temp: boolean; spin: THREE.Vector3; anchored: boolean }

export async function makeSim(pack: PowerPack, quality: string, blocks = true) {
  const stage = await makeStage(quality, blocks);
  const models = await loadModels(['concrete_road_barrier', 'covered_car', 'barrel_03', 'old_tyre', 'soldier']);
  /** Instance of a scanned model centred on its bounding box. */
  const model = (n: string, s = 1) => {
    const o = models[n].scene.clone(true); o.scale.setScalar(s);
    o.traverse((c) => { if ((c as THREE.Mesh).isMesh) { c.castShadow = c.receiveShadow = true; } });
    const b = new THREE.Box3().setFromObject(o), c = b.getCenter(V()), size = b.getSize(V());
    o.position.sub(c); const g = new THREE.Group(); g.add(o); return { g, size };
  };
  const actor = (parent: THREE.Object3D, hide: THREE.Object3D, rig: Rig) => {
    const o = cloneSkinned(models.soldier.scene); hide.visible = false; parent.add(o);
    o.traverse((c) => { if ((c as THREE.Mesh).isMesh) { c.castShadow = true; c.frustumCulled = false; } });
    const mixer = new THREE.AnimationMixer(o); const acts: Record<string, THREE.AnimationAction> = {};
    for (const c of models.soldier.animations) acts[c.name.toLowerCase()] = mixer.clipAction(c);
    let cur = ''; const bones: Record<string, THREE.Object3D> = {};
    o.traverse((c) => { if ((c as THREE.Bone).isBone) bones[c.name.replace(/^mixamorig:?/, '')] = c; });
    const poser = makePoser(parent, bones, rig);
    const play = (n: string) => { if (n === cur || !acts[n]) return; acts[cur]?.fadeOut(0.15); acts[n].reset().fadeIn(0.15).play(); cur = n; };
    play('idle');
    return { o, mixer, play, bones, poser };
  };
  const { scene, camera } = stage;
  const handlers = new Map<string, Set<(e: any) => void>>();
  const on = (k: string, f: (e: any) => void) => { if (!handlers.has(k)) handlers.set(k, new Set()); handlers.get(k)!.add(f); return () => { handlers.get(k)!.delete(f); }; };
  const emit = (k: string, e?: any) => { for (const f of [...(handlers.get(k) ?? [])]) f(e); };
  const stats = { damage: 0, hits: 0, impacts: 0, maxPower: 0, kills: 0, launched: 0, taken: 0, errors: [] as string[] };

  const down = new Set<string>(), pressed = new Set<string>(), released = new Set<string>();
  const input = { down: (a: Action) => down.has(a), pressed: (a: Action) => pressed.has(a), released: (a: Action) => released.has(a), move: { x: 0, y: 0 }, enabled: true };
  const press = (a: string) => { if (!down.has(a)) { down.add(a); pressed.add(a); } };
  const release = (a: string) => { if (down.delete(a)) released.add(a); };

  const ctx = { THREE, scene, camera, quality, time: 0, dt: 0.016, params: new URLSearchParams(location.search), uiRoot: document.body, events: { on, emit, onAny: on, emitAny: emit }, input, render: stage.render, rand: Math.random } as unknown as GameContext;
  ctx.audio = { play: () => null, setMusic() {}, setIntensity() {}, setVolume() {} };
  ctx.world = {
    bounds: { minX: -1400, maxX: 1400, minZ: -1400, maxZ: 1400 }, seaLevel: 0, geoToWorld: () => V(), worldToGeo: () => ({ lat: 0, lon: 0 }),
    groundHeight: () => 0, floorHeight: stage.floorHeight, isWater: (_x: number, z: number) => z > 260, surfaceAt: () => 'asphalt',
    raycast: stage.raycast, collide: stage.collide, landmarks: [], districts: [], districtAt: () => null, roadsNear: () => [],
    randomStreetPoint: (p: Vec3) => p.clone(), getMapCanvas: () => document.createElement('canvas'), startPoint: V(),
  } as any;

  // ---------- entities ----------
  const ents: Entity[] = [];
  const baseEnt = (team: Entity['team'], o: THREE.Object3D): Entity => {
    const e: Entity = {
      id: nextId++, team, name: team, kind: team, level: 1, position: o.position, velocity: V(), radius: 0.5, height: 1.8, mass: 80, health: 100, maxHealth: 100, alive: true, object: o,
      tags: new Set(), resist: {}, statuses: new Map(),
      takeDamage(i) { const d = i.amount * (e.resist[i.type] ?? 1); e.health -= d; if (e.health <= 0 && e.alive) { e.health = 0; e.alive = false; } return d; },
      heal(a) { e.health = Math.min(e.maxHealth, e.health + a); },
      addStatus(s) { e.statuses.set(s.id, { ...s }); emit('status:applied', { target: e, status: s }); },
      removeStatus(id) { e.statuses.delete(id); },
      applyImpulse(v) { e.velocity.add(v); if (e === (player as Entity) && v.y > 0) player.onGround = false; },
      setHeld() {},
    };
    return e;
  };
  const center = (e: Entity) => V(e.position.x, e.position.y + e.height / 2, e.position.z);
  const hostile = (a: string, b: string) => (a === 'monster') !== (b === 'monster') && a !== 'civilian' && b !== 'civilian';
  ctx.entities = {
    all: () => ents, add: (e) => { ents.push(e); }, remove: (e) => { const i = ents.indexOf(e); if (i >= 0) ents.splice(i, 1); },
    query: (p, r, f) => ents.filter((e) => e.alive && center(e).distanceTo(p) - e.radius <= r + e.height * 0.3 && (!f || f(e))),
    hostiles: (t, p, r) => ctx.entities.query(p, r, (e) => hostile(t, e.team)),
    raycast(o, d, max, f) {
      let best: { entity: Entity; point: Vec3; dist: number } | null = null;
      for (const e of ents) {
        if (!e.alive || (f && !f(e))) continue;
        const c = center(e), t = c.clone().sub(o).dot(d); if (t < -e.radius || t > max) continue;
        const q = o.clone().addScaledVector(d, Math.max(0, t));
        if (q.distanceTo(c) < e.radius + 0.6 && (!best || t < best.dist)) best = { entity: e, point: q, dist: Math.max(0, t) };
      }
      return best;
    },
  };

  // ---------- combat ----------
  const mods = new Set<(t: Entity, i: DamageInfo) => DamageInfo | null>();
  const fx = () => getFx(ctx);
  ctx.destruction = {
    impact(i) { stats.impacts++; stats.maxPower = Math.max(stats.maxPower, i.power); stage.impact(i); for (const p of props) if (!p.held && i.power > 8 && p.position.distanceTo(i.point) < i.radius + p.radius) { p.active = true; p.anchored = false; p.velocity.add(p.position.clone().sub(i.point).setY(0).normalize().multiplyScalar(i.power * 0.25).setY(i.power * 0.2)); } emit('world:impact', i); },
    register: () => () => {}, debris: (p, _k, n, s) => fx().debris(p, n, s), setDebrisProvider() {},
  };
  stage.setOnBreak((p, s) => { fx().phys.dustBurst(p, s * 0.5, 10, { up: 3, life: 4 }); fx().debris(p, 30, 14, 0.9, { r: s * 0.4 }); emit('world:destroyed', { kind: 'buildingPart', point: p, size: s, byPlayer: true }); });
  const mag = (e: Entity | undefined, id: StatusId) => e?.statuses.get(id)?.magnitude ?? 0;
  ctx.combat = {
    addModifier(f) { mods.add(f); return () => { mods.delete(f); }; },
    damage(t, info) {
      if (!t.alive) return 0;
      let i: DamageInfo | null = info;
      for (const m of [...mods]) { i = m(t, i); if (!i) return 0; }
      if (t.statuses.has('invulnerable') || (t === player && player.invulnerable)) return 0;
      let amt = i.amount * (1 + mag(i.source, 'empower')) * (1 - mag(i.source, 'weaken')) * (1 + mag(t, 'vulnerable'));
      const sh = t.statuses.get('shield'); if (sh) { const a = Math.min(sh.magnitude, amt); sh.magnitude -= a; amt -= a; if (sh.magnitude <= 0) t.removeStatus('shield'); }
      if (!Number.isFinite(amt)) stats.errors.push(`NaN damage from ${i.abilityId}`);
      i = { ...i, amount: amt };
      const dealt = t.takeDamage(i);
      if (i.knockback && !t.tags.has('boss')) t.applyImpulse(i.knockback.clone().multiplyScalar(Math.min(1, 150 / t.mass + 0.3)));
      if (t === player) { stats.taken += dealt; player.avatar.flash(0xff0000); }
      else { stats.damage += dealt; stats.hits++; (t as Dummy).flashT = 0.12; }
      emit('entity:damaged', { target: t, info: i, dealt, effectiveness: 1 });
      if (!t.alive) { if (t === player) { player.alive = true; player.health = player.maxHealth; } else { stats.kills++; emit('entity:killed', { target: t, info: i }); } }
      return dealt;
    },
    damageArea(a) {
      const list = ctx.entities.hostiles(a.source?.team ?? 'player', a.center, a.radius);
      for (const e of list) {
        const d = center(e).sub(a.center), f = 1 - (a.falloff ?? 0) * Math.min(1, d.length() / a.radius);
        const kb = d.setY(0).normalize().multiplyScalar(a.knockback ?? 0).setY(a.lift ?? 0);
        ctx.combat.damage(e, { ...a, amount: a.amount * f, knockback: kb, point: center(e) });
        if (a.status && e.alive) e.addStatus(a.status);
      }
      const base = a.amount / powerScale(a.source?.level ?? 1), pw = a.destruction ?? Math.min(100, base * 0.4);
      if (pw > 0) ctx.destruction.impact({ point: a.center, radius: a.radius, power: pw, type: a.type, byPlayer: true });
      return list;
    },
    cone(o, d, r, h, info) { const l = ctx.entities.hostiles('player', o, r).filter((e) => center(e).sub(o).angleTo(d) <= h); l.forEach((e) => ctx.combat.damage(e, info)); return l; },
  };

  // ---------- player ----------
  const rig = makeRig('hero'); scene.add(rig.root);
  const hero = actor(rig.root, rig.body, rig);
  let loco = 'idle', locoSpeed = 0, act = '', actT = 0, actD = 0.4, actHold = false, flashT = 0, auraI = 0;
  const auraC = new THREE.Color();
  const sockets: Record<HeroSocket, THREE.Object3D> = { handL: rig.L.arm.e, handR: rig.R.arm.e, head: rig.head, chest: rig.chest, footL: rig.L.leg.e, footR: rig.R.leg.e, back: rig.back, root: rig.root };
  const avatar: HeroAvatar = {
    object: rig.root, setLocomotion(a, s) { loco = a; locoSpeed = s; },
    play(a, o) { act = a; actT = 0; actD = o?.duration ?? 0.4; actHold = !!o?.hold; }, stop(a) { if (!a || a === act) { act = ''; actHold = false; } },
    socket: (s) => sockets[s], socketWorld: (s, out = V()) => sockets[s].getWorldPosition(out), setForm() {},
    setAura(_p, c, i) { auraC.set(c); auraI = i; rig.glow.emissive.copy(auraC); rig.glow.emissiveIntensity = 2 + i * 5; },
    setScale(s) { rig.root.scale.setScalar(s); }, setVisible(v) { rig.root.visible = v; }, setOpacity(o) { rig.root.visible = o > 0.05; },
    flash() { flashT = 0.15; },
    update(dt) {
      if (act) { actT += dt / actD; if (actT >= 1) { if (actHold) actT = 0.5; else act = ''; } }
      flashT -= dt; rig.suit.emissive.copy(auraC).multiplyScalar(flashT > 0 ? 1 : auraI * 0.12);
      animateRig(rig, dt, loco, locoSpeed, act, actT);
      hero.play(['run', 'sprint', 'dash'].includes(loco) ? 'run' : loco === 'walk' ? 'walk' : 'idle');
      hero.poser.restore(); hero.mixer.update(dt);
      if ((act && act !== 'dash' && act !== 'dodge') || !['idle', 'run', 'sprint', 'walk', 'dash'].includes(loco)) hero.poser.apply();
    },
  };
  const baseLoco = (): LocomotionParams => ({ runSpeed: 7, sprintSpeed: 12, jumpSpeed: 9, airJumps: 0, gravity: 24, airControl: 0.4, acceleration: 12, maxFallSpeed: 60, noFallDamage: true, canHover: false });
  const overrides: LocomotionOverride[] = [];
  const camState = { yaw: 0, pitch: -0.12, shake: 0, shakeT: 0, fov: 0, dist: 6, cine: null as null | ((dt: number, c: THREE.PerspectiveCamera) => void), aimAt: null as Vec3 | null, fixed: null as null | { pos: Vec3; look: Vec3 } };
  const camDir = () => V(-Math.sin(camState.yaw) * Math.cos(camState.pitch), Math.sin(camState.pitch), -Math.cos(camState.yaw) * Math.cos(camState.pitch));
  const player = Object.assign(baseEnt('player', rig.root), {
    avatar, yaw: 0, onGround: true, flying: false, energy: 100, maxEnergy: 100, locomotion: baseLoco(), invulnerable: false, controlEnabled: true,
    addOverride(o: LocomotionOverride) { overrides.push(o); overrides.sort((a, b) => b.priority - a.priority); return () => { const i = overrides.indexOf(o); if (i >= 0) overrides.splice(i, 1); }; },
    moveAndCollide(dt: number) { player.position.addScaledVector(player.velocity, dt); stage.collide(player.position, 0.4, 1.8); const f = stage.floorHeight(player.position.x, player.position.z, player.position.y + 0.6); if (player.position.y <= f) { player.position.y = f; player.velocity.y = Math.max(0, player.velocity.y); player.onGround = true; } else player.onGround = false; },
    wishDir(out = V()) { const f = V(-Math.sin(camState.yaw), 0, -Math.cos(camState.yaw)), r = V(-f.z, 0, f.x); return out.set(0, 0, 0).addScaledVector(f, input.move.y).addScaledVector(r, input.move.x).clampLength(0, 1); },
    aimRay() { const o = center(player); return { origin: o, dir: camState.aimAt ? camState.aimAt.clone().sub(o).normalize() : camDir() }; },
    aimPoint(max = 100) {
      const { origin, dir } = player.aimRay();
      const w = stage.raycast(origin, dir, max), e = ctx.entities.raycast(origin, dir, w?.dist ?? max, (x) => x.team === 'monster');
      if (e) return { point: e.point, entity: e.entity, normal: dir.clone().negate() };
      if (camState.aimAt && !w) return { point: camState.aimAt.clone(), entity: null, normal: V(0, 1, 0) };
      return w ? { point: w.point, entity: null, normal: w.normal } : { point: origin.clone().addScaledVector(dir, max), entity: null, normal: V(0, 1, 0) };
    },
    faceAim() { const d = player.aimRay().dir; player.yaw = Math.atan2(-d.x, -d.z); },
    spendEnergy(n: number) { if (player.energy < n) return false; player.energy -= n; return true; },
    teleport(p: Vec3) { player.position.copy(p); player.velocity.set(0, 0, 0); },
  }) as Player;
  player.name = 'Hero'; ents.push(player); ctx.player = player;
  ctx.cam = { camera, get yaw() { return camState.yaw; }, set yaw(v) { camState.yaw = v; }, get pitch() { return camState.pitch; }, set pitch(v) { camState.pitch = v; }, get distance() { return camState.dist; }, set distance(v) { camState.dist = v; },
    shake(i, d = 0.3) { camState.shake = Math.max(camState.shake, i); camState.shakeT = Math.max(camState.shakeT, d); }, fovKick(d) { camState.fov = Math.max(camState.fov, d); }, setDistance(d) { camState.dist = d; }, setCinematic(f) { camState.cine = f; } };

  // ---------- dummies ----------
  const dummies: Dummy[] = [];
  const cfg = { ai: false, god: false, hpMult: 1, respawn: true };
  function spawnDummy(p: Vec3, o: { fly?: boolean; big?: boolean; hp?: number } = {}) {
    const r = makeRig('brute'); const s = o.big ? 2.2 : 1.1; r.root.scale.setScalar(s); r.root.position.copy(p); scene.add(r.root); const av = actor(r.root, r.body, r);
    const d = Object.assign(baseEnt('monster', r.root), { rig: r, av, held: false, home: p.clone(), flashT: 0, deadT: 0, flyH: o.fly ? p.y : 0 }) as Dummy;
    d.kind = o.fly ? 'flyer' : 'brute'; d.level = player.level; d.height = 1.8 * s; d.radius = 0.6 * s; d.mass = o.big ? 1200 : 120;
    d.maxHealth = d.health = (o.hp ?? 40 * powerScale(player.level) * (o.big ? 4 : 1)) * cfg.hpMult;
    d.tags.add(o.fly ? 'flying' : 'ground'); d.tags.add('grabbable');
    d.setHeld = (h) => { d.held = h; if (h) d.velocity.set(0, 0, 0); };
    dummies.push(d); ents.push(d); return d;
  }
  function clearDummies() { for (const d of dummies) { scene.remove(d.object); ctx.entities.remove(d); } dummies.length = 0; }
  function tickStatus(e: Entity, dt: number) {
    for (const [id, s] of e.statuses) {
      s.duration -= dt;
      if (id === 'burn' || id === 'irradiated') { e.health -= s.magnitude * dt; if (e.health <= 0 && e.alive && e !== player) { e.alive = true; e.health = 0.01; ctx.combat.damage(e, { amount: 1, type: 'fire', source: s.source, tags: ['dot'] }); } }
      if (id === 'regen') e.heal(s.magnitude * dt);
      if (s.duration <= 0) e.statuses.delete(id);
    }
  }
  function updateDummies(dt: number) {
    for (const d of [...dummies]) {
      d.flashT -= dt; d.rig.suit.emissive.setRGB(d.flashT > 0 ? 0.5 : 0, d.flashT > 0 ? 0.3 : 0, d.flashT > 0 ? 0.15 : 0);
      if (!d.alive) { d.deadT += dt; d.av.o.rotation.x = Math.min(1.5, d.deadT * 5); d.velocity.y -= 22 * dt; d.position.addScaledVector(d.velocity, dt); if (d.position.y < 0) { d.position.y = 0; d.velocity.multiplyScalar(0.8); } if (d.deadT > 2.5) { scene.remove(d.object); ctx.entities.remove(d); dummies.splice(dummies.indexOf(d), 1); if (cfg.respawn) spawnDummy(d.home, { fly: !!d.flyH, big: d.mass > 1000 }); } continue; }
      tickStatus(d, dt); d.av.poser.restore(); d.av.mixer.update(dt);
      if (d.held || d.position.y - stage.floorHeight(d.position.x, d.position.z, d.position.y + 1) > 0.4) { animateRig(d.rig, dt, 'fall', 10, '', 0); d.av.poser.apply(); d.av.o.rotation.x = Math.sin(ctx.time * 3 + d.id) * 0.5; } else d.av.o.rotation.x = 0;
      if (d.held) continue;
      const stunned = ['stun', 'freeze', 'held', 'lift'].some((s) => d.statuses.has(s));
      const to = player.position.clone().sub(d.position).setY(0), dist = to.length();
      if (!stunned) d.object.rotation.y = Math.atan2(-to.x, -to.z);
      let moving = 0;
      if (d.statuses.has('lift')) { d.velocity.y = (d.position.y < stage.floorHeight(d.position.x, d.position.z, d.position.y + 1) + 4 ? 6 : 0); }
      else if (d.flyH && !stunned) d.velocity.y += ((d.flyH - d.position.y) * 2 - d.velocity.y) * Math.min(1, dt * 3);
      else d.velocity.y -= 22 * dt;
      const fl = stage.floorHeight(d.position.x, d.position.z, d.position.y + 1);
      const grounded = d.position.y <= fl + 0.05;
      if (cfg.ai && !stunned && dist > 2.5 && !d.statuses.has('root') && (grounded || d.flyH)) { moving = 4 * (1 - mag(d, 'slow')); d.position.addScaledVector(to.normalize(), moving * dt * (d.statuses.has('fear') ? -1 : 1)); }
      if (cfg.ai && !stunned && dist < 3.5 && Math.random() < dt) ctx.combat.damage(player, { amount: 6 * powerScale(d.level), type: 'physical', source: d, tags: ['melee'] });
      d.position.addScaledVector(d.velocity, dt);
      const drag = grounded || d.flyH ? 5 : 0.3; d.velocity.x *= Math.exp(-drag * dt); d.velocity.z *= Math.exp(-drag * dt);
      if (d.position.y < fl) { d.position.y = fl; d.velocity.y = 0; }
      stage.collide(d.position, 0.5, 2);
      d.av.play(moving ? 'walk' : 'idle');
    }
  }

  // ---------- props ----------
  const props: SProp[] = [];
  function addProp(kind: string, o: THREE.Object3D, p: Vec3, radius: number, mass: number, rest: number, temp = false) {
    o.position.copy(p); scene.add(o);
    const pr: SProp = { id: nextId++, kind, object: o, position: o.position, velocity: V(), radius, mass, health: 100, held: false, surface: 'metal', active: temp, home: p.clone(), rest, temp, spin: V(), anchored: kind === 'lamppost',
      setHeld(h) { pr.held = h; pr.anchored = false; pr.active = !h; pr.velocity.set(0, 0, 0); },
      launch(v, by, dmg) { pr.held = false; pr.anchored = false; pr.active = true; pr.velocity.copy(v); pr.by = by; pr.dmg = dmg; pr.spin.set(Math.random() * 6 - 3, Math.random() * 4, Math.random() * 6 - 3); stats.launched++; },
      damage(i) { pr.health -= i.amount; } };
    props.push(pr); return pr;
  }
  const put = (kind: string, n: string, x: number, z: number, rot: number, mass: number, s = 1) => {
    const { g, size } = model(n, s); g.rotation.y = rot; const rest = size.y / 2;
    return addProp(kind, g, V(x, rest, z), Math.max(size.x, size.z) / 2, mass, rest);
  };
  function populate() {
    for (const p of [...props]) ctx.props.remove(p);
    ([[-9, -8, 0.3], [10, -12, -0.4], [-14, -24, 1.4], [15, -27, 1.6], [18, 12, 0.2], [-17, 14, 1.2], [3, -36, 1.5]] as const).forEach(([x, z, r]) => put('car', 'covered_car', x, z, r, 1500));
    for (let i = 0; i < 6; i++) put('barrier', 'concrete_road_barrier', -12 + i * 1.7 - (i > 2 ? -14 : 0), -18 - (i % 2) * 0.2, 0.1 * i, 900);
    for (const [x, z] of [[-5, -5], [-6, -13], [-13, 2]]) put('barrel', 'barrel_03', x, z, x, 50);
    for (const [x, z] of [[6, -16], [6.8, -16.5], [-20, -6], [20, -4]]) put('barrel', 'barrel_03', x, z, x, 60);
    for (const [x, z] of [[-6, -20], [13, -20]]) put('tyre', 'old_tyre', x, z, x, 20);
  }
  ctx.props = {
    query: (p, r, max = Infinity) => props.filter((q) => q.mass <= max && q.position.distanceTo(p) - q.radius * 0.5 <= r).sort((a, b) => a.position.distanceTo(p) - b.position.distanceTo(p)),
    spawn(kind, p, size, object) { const o = object ?? new THREE.Mesh(fx().phys.chunkGeos[0], fx().phys.slabMats('concrete')[0]); if (!object) o.scale.setScalar(size / 2); return addProp(kind, o, p, size / 2, 300 * size, size * 0.25, true); },
    remove(p) { scene.remove(p.object); const i = props.indexOf(p as SProp); if (i >= 0) props.splice(i, 1); },
  };
  function updateProps(dt: number) {
    for (const p of [...props]) {
      if (p.held || !p.active) continue;
      const sp = p.velocity.length();
      p.velocity.y -= 20 * dt; p.position.addScaledVector(p.velocity, dt);
      p.object.rotation.x += p.spin.x * dt; p.object.rotation.y += p.spin.y * dt;
      let hit = false;
      if (p.dmg && sp > 8) for (const e of ctx.entities.hostiles('player', p.position, p.radius + 0.5)) { ctx.combat.damage(e, { ...p.dmg, knockback: p.velocity.clone().multiplyScalar(0.5) }); hit = true; }
      const n = V(); if (stage.collide(p.position, p.radius * 0.6, 1, n)) { if (sp > 10) hit = true; else p.velocity.reflect(n).multiplyScalar(0.3); }
      const fl = stage.floorHeight(p.position.x, p.position.z, p.position.y + 1) + p.rest;
      if (p.position.y < fl) { p.position.y = fl; if (sp > 12 && p.dmg) hit = true; p.velocity.y *= -0.25; p.velocity.x *= 0.7; p.velocity.z *= 0.7; p.spin.multiplyScalar(0.5); if (p.velocity.length() < 1.5) { p.active = false; p.velocity.set(0, 0, 0); p.dmg = undefined; if (p.kind === 'car' || p.kind === 'bus') p.object.rotation.set(0, p.object.rotation.y, 0); } }
      if (hit) { ctx.destruction.impact({ point: p.position.clone(), radius: p.radius + 2, power: Math.min(60, 8 + p.mass / 200), type: 'physical', byPlayer: true }); fx().debris(p.position, 10, 10, 0.25); fx().phys.sparks(p.position, 20, 14); p.dmg = undefined; p.velocity.multiplyScalar(0.3); if (p.temp) ctx.props.remove(p); }
    }
  }

  // ---------- base kit ----------
  const kmods: BaseKitModifier[] = [];
  const baseStats = (): BaseKitStats => ({ meleeDamage: 1, meleeRange: 2.2, meleeArc: 0.9, meleeKnockback: 1, meleeSpeed: 1, meleeType: 'physical', meleeDestruction: 0, comboLength: 4, maxLiftMass: 60, grabRange: 2.5, throwSpeed: 1, throwDamage: 1, canGrabEnemies: false, maxGrabEnemyMass: 0 });
  let ks = baseStats(), held: Prop | Entity | null = null, combo = 0, comboT = -9, meleeCd = 0, dodgeT = 0; const dodgeD = V();
  const recompute = () => { ks = baseStats(); for (const m of kmods) m.stats?.(ks); };
  const isP = (o: Prop | Entity): o is Prop => 'launch' in o;
  function move(m: BaseMove, o: Partial<BaseMoveEvent> & { base?: number }, resolve?: (e: BaseMoveEvent) => void) {
    const d = player.aimRay().dir.clone(); if (player.onGround) d.setY(0).normalize();
    const e: BaseMoveEvent = { move: m, step: combo, origin: player.position.clone(), dir: d, targets: [], damage: { amount: (o.base ?? 0) * powerScale(player.level), type: ks.meleeType, source: player, abilityId: 'base.melee', tags: ['melee'] }, cancelled: false, ...o };
    for (const k of [...kmods]) k.before?.(e);
    if (!e.cancelled) resolve?.(e);
    for (const k of [...kmods]) k.after?.(e);
    return e;
  }
  const animOf = (m: BaseMove, def: string) => { for (const k of kmods) { const a = k.anim?.(m, combo); if (a) return a; } return def; };
  function melee(force?: BaseMove) {
    if (meleeCd > 0 && !force) return;
    if (ctx.time - comboT > 1.2) combo = 0;
    comboT = ctx.time; meleeCd = 0.32 / ks.meleeSpeed;
    player.faceAim();
    const m: BaseMove = force ?? (!player.onGround ? 'airAttack' : input.down('sprint') && player.velocity.length() > 9 ? 'sprintAttack' : combo % ks.comboLength === ks.comboLength - 1 ? 'finisher' : combo % 2 ? 'kick' : 'punch');
    const d = player.aimRay().dir.clone(); if (player.onGround || Math.abs(d.y) < 0.5) d.setY(0).normalize();
    const c = center(player), reach = ks.meleeRange * Math.max(1, rig.root.scale.x * 0.7);
    const targets = ctx.entities.hostiles('player', c, reach + 0.5).filter((e) => e !== held && (center(e).sub(c).setY(0).angleTo(d.clone().setY(0)) <= ks.meleeArc || e.position.distanceTo(player.position) < 1.5));
    const fin = m === 'finisher' || m === 'sprintAttack';
    move(m, { dir: d, targets, base: (fin ? 12 : 8) * ks.meleeDamage }, (e) => {
      avatar.play(animOf(m, m === 'kick' ? 'kick' : m === 'finisher' ? 'kickSpin' : combo % 4 === 2 ? 'punchAlt' : 'punch'), { duration: 0.3 / ks.meleeSpeed });
      for (const t of e.targets) ctx.combat.damage(t, { ...e.damage, point: center(t), knockback: d.clone().multiplyScalar((fin ? 7 : 2.5) * ks.meleeKnockback).setY(fin ? 3 : 0.5) });
      if (ks.meleeDestruction > 0) ctx.destruction.impact({ point: c.clone().addScaledVector(d, 1.5), radius: 1.5, power: ks.meleeDestruction, type: e.damage.type, dir: d, byPlayer: true });
    });
    combo++;
  }
  function grabOrThrow() {
    if (held) {
      const h = held; held = null; player.faceAim(); avatar.stop('carry');
      const tgt = player.aimPoint(80).point, d = tgt.clone().sub(h.position).normalize();
      move('throw', { dir: d, prop: isP(h) ? h : undefined, targets: isP(h) ? [] : [h], base: 15 * ks.throwDamage }, (e) => {
        avatar.play(animOf('throw', 'throw'), { duration: 0.4 });
        const v = d.clone().multiplyScalar(24 * ks.throwSpeed).add(V(0, 3, 0));
        h.setHeld(false);
        if (isP(h)) h.launch(v, player, { ...e.damage, tags: ['thrown'] }); else { h.velocity.copy(v); thrownFoes.push({ e: h, info: e.damage, t: 0 }); }
      });
      if (isP(h) ? h.held : (h as Dummy).held) h.setHeld(false);
      return;
    }
    const prop = ctx.props.query(center(player), ks.grabRange, ks.maxLiftMass).find((p) => !p.held);
    const foe = ks.canGrabEnemies ? ctx.entities.hostiles('player', center(player), ks.grabRange + 1).find((e) => e.mass <= ks.maxGrabEnemyMass) : undefined;
    const pickT: Prop | Entity | undefined = foe && (!prop || foe.position.distanceTo(player.position) < prop.position.distanceTo(player.position)) ? foe : prop;
    move('grab', { prop: pickT && isP(pickT) ? pickT : undefined, targets: pickT && !isP(pickT) ? [pickT] : [] }, (e) => {
      const t = e.prop ?? pickT; if (!t) return; held = t; t.setHeld(true, player); avatar.play('carry', { hold: true });
    });
  }
  const thrownFoes: { e: Entity; info: DamageInfo; t: number }[] = [];
  function dodge() { const w = player.wishDir(); dodgeD.copy(w.lengthSq() ? w.normalize() : player.aimRay().dir.setY(0).normalize().negate()); move('dodge', { dir: dodgeD.clone() }, () => { dodgeT = 0.25; avatar.play('dodge', { duration: 0.3 }); }); }
  const mkAb = (id: string, name: string, f: () => void): AbilityDef => ({ id, name, description: name, powerId: 'base', icon: '', kind: 'instant', cooldown: 0.3, energy: 0, activate: () => f() });
  const kit: BaseKit = {
    get stats() { return ks; }, abilities: [mkAb('base.melee', 'Melee', () => melee()), mkAb('base.throw', 'Throw', grabOrThrow)],
    addModifier(m) { kmods.push(m); kmods.sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0)); recompute(); return () => { kmods.splice(kmods.indexOf(m), 1); recompute(); }; },
    held: () => held, perform(m) { if (m === 'melee') melee(); else if (m === 'dodge') dodge(); else grabOrThrow(); },
  };
  ctx.kit = kit;

  // ---------- power system ----------
  interface RT extends PowerRuntime { tasks: { f: (dt: number, t: number) => boolean | void; t: number; dead: boolean }[]; disp: (() => void)[]; invested: number; mastery: number }
  const ranks = new Map<string, number>(), rts = new Map<string, RT>(), owned: PowerId[] = [];
  const defs = new Map(pack.powers.map((p) => [p.id, p]));
  const invested = (id: string) => { let n = 0; for (const [k, v] of ranks) if (k.startsWith(id + '.')) n += v; return n || (fakeInv.get(id) ?? 0); };
  const fakeInv = new Map<string, number>();
  function makeRT(id: PowerId | 'synergy', inv: number): RT {
    const rt: RT = { ctx, player, powerId: id, rank: (n) => ranks.get(n) ?? 0, has: (n) => (ranks.get(n) ?? 0) > 0, invested: inv, mastery: Math.min(1, inv / TREE_COST), dmg: (b) => b * powerScale(player.level), state: {}, tasks: [], disp: [],
      run(f) { const t = { f, t: 0, dead: false }; rt.tasks.push(t); return () => { t.dead = true; }; },
      after(s, f) { return rt.run((_dt, t) => { if (t >= s) { f(); return false; } }); },
      onDispose(f) { rt.disp.push(f); } };
    return rt;
  }
  const disposeRT = (rt: RT) => { for (const f of rt.disp.splice(0)) f(); rt.tasks.length = 0; };
  const activeSyn = (): SynergyDef[] => pack.synergies.filter((s) => s.powers.every((p) => (owned.includes(p) || fakeInv.has(p)) && invested(p) >= (s.requiresPoints ?? 5)));
  const slots = new Map<SlotId, AbilityDef | null>(); const cds = new Map<string, number>();
  const allAbilities = () => [...kit.abilities, ...pack.powers.flatMap((p) => p.abilities), ...pack.synergies.flatMap((s) => (s.ability ? [s.ability] : []))];
  const unlocked = () => [...kit.abilities, ...owned.flatMap((id) => { const d = defs.get(id)!; return d.abilities.filter((a) => a.id === d.baseAbility || d.talents.some((t) => t.grants === a.id && ranks.get(t.id))); }), ...activeSyn().flatMap((s) => (s.ability ? [s.ability] : []))];
  function reinstall() {
    for (const rt of rts.values()) disposeRT(rt); rts.clear();
    player.locomotion = baseLoco(); player.flying = false;
    for (const id of owned) { const rt = makeRT(id, invested(id)); rts.set(id, rt); defs.get(id)!.install(rt); }
    for (const s of activeSyn()) { const rt = makeRT('synergy', s.powers.reduce((a, p) => a + invested(p), 0) / s.powers.length); rts.set(s.id, rt); s.install?.(rt); }
    slots.clear(); slots.set('primary', kit.abilities[0]); slots.set('secondary', kit.abilities[1]);
    const free: SlotId[] = ['slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'utility']; let si = 0, yi = 0;
    for (const a of unlocked().slice(2)) { if (a.powerId === 'synergy' && yi < 2) slots.set(yi++ ? 'synergy2' : 'synergy1', a); else if (si < free.length) slots.set(free[si++], a); }
    emit('loadout:changed', {});
  }
  function cast(id: string, force = false) {
    const a = allAbilities().find((x) => x.id === id); if (!a) return false;
    if (a.powerId === 'base') { a.activate(ctx, null!); return true; }
    const rt = rts.get(a.powerId === 'synergy' ? pack.synergies.find((s) => s.ability === a)!.id : a.powerId); if (!rt) return false;
    if (!force && ((cds.get(id) ?? 0) > ctx.time || player.energy < a.energy)) return false;
    if (a.activate(ctx, rt) === false) return false;
    if (!force) { player.energy -= a.energy; cds.set(id, ctx.time + a.cooldown); }
    emit('ability:cast', { abilityId: id, powerId: a.powerId, point: player.position.clone() }); return true;
  }
  ctx.powers = {
    defs, synergies: pack.synergies, owned: () => owned, grant(id) { if (!owned.includes(id)) owned.push(id); reinstall(); }, rank: (n) => ranks.get(n) ?? 0, invested,
    canLearn(n) { const d = defs.get(n.split('.')[0] as PowerId), t = d?.talents.find((x) => x.id === n); return !!t && !ranks.get(n) && (t.requires ?? []).every((r) => ranks.get(r)) && invested(d!.id) >= (t.requiresPoints ?? 0); },
    learn(n) { if (!ctx.powers.canLearn(n)) return false; ranks.set(n, 1); reinstall(); return true; },
    respec() { ranks.clear(); reinstall(); }, unlockedAbilities: unlocked, activeSynergies: activeSyn,
    slots: () => [...slots].map(([slot, ability]) => ({ slot, ability, cooldown: Math.max(0, (cds.get(ability?.id ?? '') ?? 0) - ctx.time), cooldownMax: ability?.cooldown ?? 0, active: false, usable: true })),
    equip(s, id) { slots.set(s, allAbilities().find((a) => a.id === id) ?? null); }, runtime: (id) => rts.get(id) ?? null,
  };
  /** Give a power with the first n talents in a legal order. */
  function loadout(spec: Partial<Record<PowerId, number | string[]>>, level = 30) {
    owned.length = 0; ranks.clear(); fakeInv.clear(); cds.clear();
    player.level = level; player.maxHealth = player.health = 100 * powerScale(level);
    for (const [id, v] of Object.entries(spec) as [PowerId, number | string[]][]) {
      const d = defs.get(id);
      if (!d) { fakeInv.set(id, typeof v === 'number' ? v : 20); continue; }
      owned.push(id);
      if (Array.isArray(v)) v.forEach((n) => ranks.set(n.includes('.') ? n : `${id}.${n}`, 1));
      else { const order = [...d.talents].sort((a, b) => a.tier - b.tier || (a.grants ? -1 : 0) - (b.grants ? -1 : 0)); for (let pass = 0; pass < 10; pass++) for (const t of order) if (invested(id) < v && ctx.powers.canLearn(t.id)) ranks.set(t.id, 1); }
    }
    reinstall();
  }
  ctx.monsters = { catalog: [], spawn: (_k, p) => spawnDummy(p), spawnGroup: () => [], spawnBoss: (p) => spawnDummy(p, { big: true }), alive: () => dummies.filter((d) => d.alive), despawn: clearDummies, ambientSpawning: false };
  ctx.city = { alarm() {}, civiliansNear: () => [], density: 1 };
  ctx.game = { state: { phase: 'playing', level: 1, stats: {} } } as any;

  // ---------- loop ----------
  let wasSprint = false;
  function updatePlayer(dt: number) {
    input.move.x = (down.has('right') ? 1 : 0) - (down.has('left') ? 1 : 0); input.move.y = (down.has('forward') ? 1 : 0) - (down.has('back') ? 1 : 0);
    for (const [s, a] of slots) if (a && pressed.has(s)) cast(a.id);
    if (pressed.has('interact')) grabOrThrow();
    if (pressed.has('dodge')) dodge();
    meleeCd -= dt; player.energy = Math.min(100, player.energy + 12 * dt); tickStatus(player, dt);
    let drove = false;
    for (const o of [...overrides]) if (o.update(dt, player)) { drove = true; break; }
    if (!drove) {
      const L = player.locomotion, w = player.wishDir(), spr = down.has('sprint') && w.lengthSq() > 0;
      if (spr && !wasSprint) move('sprint', {}); wasSprint = spr;
      const sp = (spr ? L.sprintSpeed : L.runSpeed) * (1 + mag(player, 'haste'));
      if (dodgeT > 0) { dodgeT -= dt; player.velocity.x = dodgeD.x * 18; player.velocity.z = dodgeD.z * 18; }
      else { const a = Math.min(1, dt * L.acceleration * (player.onGround ? 1 : L.airControl)); player.velocity.x += (w.x * sp - player.velocity.x) * a; player.velocity.z += (w.z * sp - player.velocity.z) * a; }
      if (w.lengthSq() > 0.01) player.yaw = Math.atan2(-w.x, -w.z);
      if (pressed.has('jump') && player.onGround) move('jump', {}, () => { player.velocity.y = L.jumpSpeed; player.onGround = false; player.position.y += 0.05; });
      player.velocity.y = Math.max(-L.maxFallSpeed, player.velocity.y - L.gravity * dt);
      const was = player.onGround, vy = player.velocity.y; player.moveAndCollide(dt);
      if (!was && player.onGround) { emit('player:landed', { speed: -vy, point: player.position.clone() }); move('land', {}); }
      const hs = Math.hypot(player.velocity.x, player.velocity.z);
      avatar.setLocomotion(!player.onGround ? (player.velocity.y > 0 ? 'jump' : 'fall') : hs > 9 ? 'sprint' : hs > 1 ? 'run' : 'idle', hs);
    }
    if (!Number.isFinite(player.position.x + player.position.y + player.position.z)) { stats.errors.push('NaN player position'); player.teleport(V()); }
    rig.root.rotation.y = player.yaw;
    avatar.update(dt); rig.root.updateMatrixWorld(true);
    if (held) { const s = rig.root.scale.x; held.position.copy(player.position).add(V(0, 2.1 * s + (isP(held) ? held.radius * 0.4 : 0), 0)); if (!isP(held) && !held.alive) { held.setHeld(false); held = null; avatar.stop(); } }
    for (let i = thrownFoes.length - 1; i >= 0; i--) { const f = thrownFoes[i]; f.t += dt; if (f.t > 0.15 && (f.e.position.y <= 0.05 || ctx.entities.hostiles('player', f.e.position, 2).length > 1 || f.t > 3)) { ctx.combat.damageArea({ ...f.info, center: f.e.position.clone(), radius: 3, knockback: 8 }); thrownFoes.splice(i, 1); } }
  }
  const camPos = V(0, 3, 8), look = V();
  function updateCam(dt: number) {
    if (camState.cine) camState.cine(dt, camera);
    else if (camState.fixed) { camera.position.copy(camState.fixed.pos); camera.lookAt(camState.fixed.look); }
    else {
      const s = rig.root.scale.x, sp = player.velocity.length();
      const tgt = player.position.clone().add(V(0, 1.6 * s, 0)); look.lerp(tgt, look.distanceTo(tgt) > 30 ? 1 : Math.min(1, dt * 20));
      const d = camDir(), right = V(-d.z, 0, d.x).normalize();
      const dist = camState.dist * (0.6 + s * 0.5) + Math.min(4, sp * 0.05);
      camPos.copy(look).addScaledVector(d, -dist).addScaledVector(right, 0.8 * s); camPos.y = Math.max(0.4, camPos.y);
      camera.position.copy(camPos); camera.lookAt(look.clone().addScaledVector(d, 10).addScaledVector(right, 0.8 * s));
    }
    camState.shakeT -= dt; if (camState.shakeT <= 0) camState.shake = Math.max(0, camState.shake - dt * 3);
    const sh = camState.shake * 0.25; camera.position.add(V((Math.random() - 0.5) * sh, (Math.random() - 0.5) * sh, 0));
    camState.fov *= Math.exp(-dt * 4);
    const fov = 60 + camState.fov + Math.min(15, Math.max(0, player.velocity.length() - 20) * 0.2);
    if (Math.abs(camera.fov - fov) > 0.01) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 8); camera.updateProjectionMatrix(); }
    camera.updateMatrixWorld();
  }
  function step(raw: number) {
    const dt = raw * stage.timeScale(raw);
    ctx.dt = dt; ctx.time += dt;
    updatePlayer(dt);
    for (const rt of [...rts.values()]) { for (const t of [...rt.tasks]) { if (t.dead) continue; t.t += dt; if (t.f(dt, t.t) === false) t.dead = true; } rt.tasks = rt.tasks.filter((t) => !t.dead); }
    updateDummies(dt); updateProps(dt);
    fx().sync();
    updateCam(raw); stage.update(dt, player.position);
    pressed.clear(); released.clear();
  }
  function arena(n = 8, o: { fly?: number; dist?: number; hp?: number } = {}) {
    clearDummies();
    for (let i = 0; i < n; i++) { const a = (i / n) * Math.PI * 1.2 - Math.PI * 0.6, r = (o.dist ?? 10) + (i % 3) * 4; spawnDummy(V(Math.sin(a) * r, 0, -Math.cos(a) * r), { hp: o.hp, big: i === 5 }); }
    for (let i = 0; i < (o.fly ?? 2); i++) spawnDummy(V(-8 + i * 14, 12 + i * 3, -22), { fly: true, hp: o.hp });
  }
  function resetWorld() {
    if (held) { held.setHeld(false); held = null; }
    down.clear(); pressed.clear(); released.clear(); thrownFoes.length = 0; avatar.stop();
    stage.reset(); populate(); player.teleport(V(0, 0, 0)); player.yaw = 0; player.onGround = true; player.flying = false; player.statuses.clear(); player.energy = 100; player.health = player.maxHealth;
    camState.yaw = 0; camState.pitch = -0.12; camState.aimAt = null; camState.fixed = null; camState.cine = null; fx().clear(); rig.root.visible = true;
  }
  resetWorld();
  return { ctx, stage, player, stats, cfg, camState, press, release, step, loadout, cast, spawnDummy, clearDummies, arena, resetWorld, dummies, props, melee, grabOrThrow, dodge, move, rts, overrides, kmods, mods, addProp, allAbilities, unlocked, reinstall };
}
export type Sim = Awaited<ReturnType<typeof makeSim>>;
