import * as THREE from 'three';
import type { Action, CameraRig, DamageType, Entity, GameContext, HeroAvatar, HeroSocket, InputState, LocomotionOverride, MonsterSystem, Player, SpawnOpts, Vec3 } from '../../../src/contracts';
import { DAMAGE_TYPES, MAX_LEVEL, powerScale } from '../../../src/contracts';
import { bodyDist, closestOnBody, makeEntity, tickStatuses, type StubEntity } from './combat';
import { clamp, damp, Parts } from './util';

export interface Auto { move: THREE.Vector3 | null; fly: number | null; attack: boolean }
const noop = () => {};

const KEYS: Record<string, Action> = { KeyW: 'forward', KeyS: 'back', KeyA: 'left', KeyD: 'right', ArrowUp: 'forward', ArrowDown: 'back', ArrowLeft: 'left', ArrowRight: 'right', ShiftLeft: 'sprint', ShiftRight: 'sprint', Space: 'jump', KeyC: 'descend', KeyJ: 'primary' };

export function createInput() {
  const down = new Set<Action>(), pressed = new Set<Action>(), released = new Set<Action>();
  const extra = { toggleFly: false, click: false, dragX: 0, dragY: 0, wheel: 0 };
  const press = (a: Action) => { if (!down.has(a)) { down.add(a); pressed.add(a); } };
  const release = (a: Action) => { if (down.delete(a)) released.add(a); };
  addEventListener('keydown', (e) => {
    if ((e.target as HTMLElement)?.closest?.('input,textarea,select')) return;
    const a = KEYS[e.code];
    if (a) { press(a); if (e.code === 'Space') e.preventDefault(); }
    if (e.code === 'KeyF' && !e.repeat) extra.toggleFly = true;
  });
  addEventListener('keyup', (e) => { const a = KEYS[e.code]; if (a) release(a); });
  addEventListener('blur', () => { for (const a of [...down]) release(a); });
  const input: InputState = {
    enabled: true, move: { x: 0, y: 0 },
    down: (a) => input.enabled && down.has(a),
    pressed: (a) => input.enabled && pressed.has(a),
    released: (a) => input.enabled && released.has(a),
  };
  return {
    input, extra,
    bind(el: HTMLElement) {
      let drag = false, moved = 0;
      el.addEventListener('pointerdown', (e) => { drag = true; moved = 0; el.setPointerCapture(e.pointerId); });
      el.addEventListener('pointermove', (e) => { if (!drag) return; moved += Math.abs(e.movementX) + Math.abs(e.movementY); extra.dragX += e.movementX; extra.dragY += e.movementY; });
      el.addEventListener('pointerup', (e) => { if (drag && moved < 6 && e.button === 0) extra.click = true; drag = false; });
      el.addEventListener('wheel', (e) => { extra.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
    },
    begin() {
      const x = +input.down('right') - +input.down('left'), y = +input.down('forward') - +input.down('back'), l = Math.hypot(x, y) || 1;
      input.move.x = x / l; input.move.y = y / l;
    },
    end() { pressed.clear(); released.clear(); Object.assign(extra, { toggleFly: false, click: false, dragX: 0, dragY: 0, wheel: 0 }); },
  };
}
type Input = ReturnType<typeof createInput>;

function figure(h: number, bulk = 1) {
  const p = new Parts(), cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 4, 10), s = new THREE.SphereGeometry(1, 14, 10);
  const c = 0xffffff;
  p.add(s, c, 0, 1.66, 0, 0.1, 0.13, 0.115);
  p.add(cap(0.05, 0.06), c, 0, 1.52, 0);
  p.add(cap(0.16, 0.3), c, 0, 1.25, 0, 1.2 * bulk, 1, 0.72 * bulk);
  p.add(s, c, 0, 0.96, 0, 0.17 * bulk, 0.13, 0.12 * bulk);
  for (const k of [-1, 1]) {
    p.add(cap(0.075, 0.42), c, k * 0.1, 0.68, 0);
    p.add(cap(0.058, 0.38), c, k * 0.11, 0.3, 0.01);
    p.add(s, c, k * 0.11, 0.05, -0.05, 0.06, 0.05, 0.13);
    p.add(cap(0.055, 0.26), c, k * 0.25 * bulk, 1.27, 0, 1, 1, 1, 0, 0, k * 0.1);
    p.add(cap(0.045, 0.26), c, k * 0.28 * bulk, 0.98, -0.03, 1, 1, 1, 0.15);
  }
  return p.build().scale(h / 1.8, h / 1.8, h / 1.8);
}

function createAvatar(): HeroAvatar {
  const object = new THREE.Group(), body = new THREE.Group();
  object.add(body);
  const mat = new THREE.MeshStandardMaterial({ color: 0x2a2c30, roughness: 0.75 });
  const mesh = new THREE.Mesh(figure(1.8), mat);
  mesh.castShadow = true; body.add(mesh);
  const S: Record<HeroSocket, [number, number, number]> = { handL: [-0.28, 0.82, -0.06], handR: [0.28, 0.82, -0.06], head: [0, 1.66, 0], chest: [0, 1.3, -0.12], footL: [-0.11, 0.05, 0], footR: [0.11, 0.05, 0], back: [0, 1.3, 0.14], root: [0, 0, 0] };
  const sockets = {} as Record<HeroSocket, THREE.Object3D>;
  for (const k in S) { const o = new THREE.Object3D(); o.position.fromArray(S[k as HeroSocket]); body.add(o); sockets[k as HeroSocket] = o; }
  let anim = 'idle', speed = 0, t = 0, fl = 0;
  const av: HeroAvatar = {
    object,
    setLocomotion(a, s) { anim = a; speed = s; },
    play: noop, stop: noop,
    socket: (s) => sockets[s] ?? sockets.root,
    socketWorld(s, out = new THREE.Vector3()) { object.updateMatrixWorld(true); return av.socket(s).getWorldPosition(out); },
    setForm: noop, setAura: noop,
    setScale(s) { object.scale.setScalar(s); },
    setVisible(v) { object.visible = v; },
    setOpacity(o) { mat.transparent = o < 1; mat.opacity = o; mat.needsUpdate = true; },
    flash(c, s = 1) { mat.emissive.set(c); fl = Math.min(1, s); },
    update(dt) {
      t += dt * (4 + speed);
      const dead = anim === 'dead', fly = anim === 'fly' || anim === 'flyFast';
      const lean = dead ? Math.PI / 2 : fly ? -Math.min(1.2, speed / 25) : -Math.min(0.2, speed / 60);
      body.rotation.x = damp(body.rotation.x, lean, 8, dt);
      body.position.y = dead ? 0.15 : anim === 'run' || anim === 'sprint' ? Math.abs(Math.sin(t)) * 0.06 : 0;
      fl = Math.max(0, fl - dt * 6); mat.emissiveIntensity = fl;
    },
  };
  return av;
}

export function createCamera(camera: THREE.PerspectiveCamera, inp: Input) {
  let shakeA = 0, shakeT = 0, shakeD = 1, kick = 0, kickT = 0, kickD = 1, t = 0;
  let cine: ((dt: number, cam: THREE.PerspectiveCamera) => void) | null = null;
  let manual: { pos: THREE.Vector3; look: THREE.Vector3 } | null = null;
  let bossH = 20;
  const target = new THREE.Vector3(), look = new THREE.Vector3();
  let snap = true;
  const FOV = 55;
  // pitch > 0 raises the camera above the player (looking down).
  const rig: CameraRig = {
    camera, yaw: 0, pitch: 0.12, distance: 8,
    shake(i, d = 0.4) { const cur = shakeT > 0 ? shakeA * shakeT / shakeD : 0; if (i >= cur) { shakeA = clamp(i, 0, 1); shakeD = shakeT = Math.max(0.01, d); } },
    fovKick(deg, d = 0.4) { kick = deg; kickD = kickT = Math.max(0.01, d); },
    setDistance(d) { rig.distance = d; },
    setCinematic(fn) { cine = fn; snap = true; },
  };
  return {
    rig,
    fit(h: number) { bossH = h; rig.distance = clamp(5 + h * 0.35, 6, 45); snap = true; },
    snap() { snap = true; },
    set(pos: THREE.Vector3 | null, l?: THREE.Vector3) {
      if (!pos) { manual = null; snap = true; return; }
      manual = { pos: pos.clone(), look: l ? l.clone() : new THREE.Vector3(0, bossH * 0.5, 0) };
      camera.position.copy(manual.pos); camera.lookAt(manual.look); camera.updateMatrixWorld();
    },
    update(dt: number, p: Player) {
      t += dt;
      rig.yaw -= inp.extra.dragX * 0.005;
      rig.pitch = clamp(rig.pitch + inp.extra.dragY * 0.004, -0.6, 1.4);
      if (inp.extra.wheel) rig.distance = clamp(rig.distance * (1 + inp.extra.wheel * 0.1), 2, 400);
      if (manual) { camera.position.copy(manual.pos); camera.lookAt(manual.look); }
      else if (cine) cine(dt, camera);
      else {
        const want = look.set(p.position.x, p.position.y + 1.6, p.position.z);
        if (snap) { target.copy(want); snap = false; } else target.lerp(want, 1 - Math.exp(-14 * dt));
        const cp = Math.cos(rig.pitch);
        camera.position.set(target.x + Math.sin(rig.yaw) * cp * rig.distance, Math.max(0.4, target.y + Math.sin(rig.pitch) * rig.distance), target.z + Math.cos(rig.yaw) * cp * rig.distance);
        // Tilt up for tall bosses so they stay in frame.
        camera.lookAt(look.copy(target).setY(target.y + Math.min(bossH * 0.25, rig.distance * 0.3)));
      }
      if (shakeT > 0) {
        shakeT -= dt;
        const a = shakeA * Math.max(0, shakeT / shakeD) * 0.04;
        camera.rotateX(Math.sin(t * 61) * a); camera.rotateY(Math.sin(t * 47 + 1) * a); camera.rotateZ(Math.sin(t * 53 + 2) * a * 0.5);
      }
      kickT = Math.max(0, kickT - dt);
      const fov = FOV + kick * (kickT / kickD);
      if (!cine && !manual && camera.fov !== fov) { camera.fov = fov; camera.updateProjectionMatrix(); }
      camera.updateMatrixWorld();
    },
  };
}

const BOLT: Record<DamageType, number> = { physical: 0xd8d0c0, kinetic: 0xd0c8b8, force: 0xa8b8d8, fire: 0xff8a40, cold: 0x90c8ff, electric: 0xa8c0ff, energy: 0x80c0ff, shadow: 0x8060b0, radiation: 0x90e070 };

export function createPlayer(ctx: GameContext, inp: Input, auto: Auto, onDamage: (n: number) => void, snapCam: () => void, god: () => boolean) {
  const avatar = createAvatar();
  ctx.scene.add(avatar.object);
  const q = ctx.params.get('dmg') as DamageType;
  const type: DamageType = DAMAGE_TYPES.includes(q) ? q : 'energy';
  let level = clamp(Number(ctx.params.get('level')) || 1, 1, MAX_LEVEL);
  const base = makeEntity(ctx, { object: avatar.object, team: 'player', name: 'Player', kind: 'player', radius: 0.4, height: 1.8, mass: 80, tags: new Set(['player']) });
  base.health = base.maxHealth = 100 * powerScale(level);
  const overrides: LocomotionOverride[] = [];
  const knock = new THREE.Vector3(), wish = new THREE.Vector3();
  let deadT = 0, cd = 0, wasAutoFly = false, scale = 1;

  const nearest = () => {
    let best: Entity | null = null, bd = Infinity, bestBoss = false;
    for (const e of ctx.entities.all()) {
      if (!e.alive || e.team !== 'monster') continue;
      const boss = e.tags?.has('boss') ?? false, d = bodyDist(e, p.position);
      if ((boss && !bestBoss) || (boss === bestBoss && d < bd)) { best = e; bd = d; bestBoss = boss; }
    }
    return best;
  };
  const aimAt = (e: Entity) => {
    const from = p.position.clone().setY(p.position.y + 1.3);
    const c = new THREE.Vector3(e.position.x, e.position.y + e.height * 0.55, e.position.z);
    const dir = c.clone().sub(from).normalize();
    return ctx.entities.raycast(from, dir, 5000, (x) => x === e)?.point ?? closestOnBody(e, from);
  };
  const face = (pt: Vec3) => { p.yaw = Math.atan2(-(pt.x - p.position.x), -(pt.z - p.position.z)); };

  const p = base as StubEntity & Player;
  const take = base.takeDamage;
  Object.assign(p, {
    yaw: 0, onGround: true, flying: false, energy: 100, maxEnergy: 100, avatar, invulnerable: false, controlEnabled: true,
    locomotion: { runSpeed: 9, sprintSpeed: 16, jumpSpeed: 9, airJumps: 1, gravity: 24, airControl: 0.6, acceleration: 60, maxFallSpeed: 60, noFallDamage: true, canHover: false },
    takeDamage(info) {
      let d: number;
      if (god() && p.alive) { d = Math.max(0, info.amount); p.health = Math.max(Math.min(1, p.maxHealth), p.health - d); }
      else d = take(info);
      onDamage(d);
      avatar.flash(0xff3020, 0.6);
      if (!p.alive) { deadT = 3; p.flying = false; p.held = false; p.statuses.clear(); ctx.events.emit('player:died', {}); }
      return d;
    },
    applyImpulse(v) {
      knock.x += v.x; knock.z += v.z;
      p.velocity.y += v.y;
      if (!p.flying && (v.y > 0 || Math.hypot(v.x, v.z) > 6)) { p.velocity.y = Math.max(p.velocity.y, 3); p.onGround = false; }
    },
    addOverride(o) { overrides.push(o); overrides.sort((a, b) => b.priority - a.priority); return () => { const i = overrides.indexOf(o); if (i >= 0) overrides.splice(i, 1); }; },
    moveAndCollide(dt) {
      p.position.addScaledVector(p.velocity, dt).addScaledVector(knock, dt);
      ctx.world.collide(p.position, p.radius, p.height);
      const b = ctx.world.bounds;
      p.position.x = clamp(p.position.x, b.minX, b.maxX); p.position.z = clamp(p.position.z, b.minZ, b.maxZ);
      const f = ctx.world.floorHeight(p.position.x, p.position.z, p.position.y + 0.5);
      if (p.position.y <= f) {
        if (!p.onGround && p.velocity.y < -4) ctx.events.emit('player:landed', { speed: -p.velocity.y, point: p.position.clone().setY(f) });
        p.position.y = f; if (p.velocity.y < 0) p.velocity.y = 0; p.onGround = !p.flying;
      } else if (p.position.y > f + 0.05) p.onGround = false;
    },
    wishDir(out = new THREE.Vector3()) {
      if (auto.move) return out.set(auto.move.x, 0, auto.move.z).clampLength(0, 1);
      if (!p.controlEnabled) return out.set(0, 0, 0);
      const { x, y } = ctx.input.move, s = Math.sin(ctx.cam.yaw), c = Math.cos(ctx.cam.yaw);
      return out.set(c * x - s * y, 0, -s * x - c * y);
    },
    aimRay: () => ({ origin: ctx.camera.position.clone(), dir: ctx.camera.getWorldDirection(new THREE.Vector3()) }),
    aimPoint(max = 500) {
      const e = nearest();
      if (e) { const pt = aimAt(e); return { point: pt, entity: e, normal: pt.clone().sub(e.position).setY(0).normalize() }; }
      const r = p.aimRay(), h = ctx.world.raycast(r.origin, r.dir, max);
      return h ? { point: h.point, entity: null, normal: h.normal } : { point: r.origin.addScaledVector(r.dir, max), entity: null, normal: new THREE.Vector3(0, 1, 0) };
    },
    faceAim() { face(p.aimPoint().point); },
    spendEnergy(n) { if (p.energy < n) return false; p.energy -= n; return true; },
    teleport(v) { p.position.copy(v); p.velocity.set(0, 0, 0); knock.set(0, 0, 0); snapCam(); },
  } satisfies Partial<Player>);
  Object.defineProperty(p, 'level', {
    enumerable: true, get: () => level,
    set(l: number) {
      const ratio = p.maxHealth ? p.health / p.maxHealth : 1;
      level = l; p.maxHealth = 100 * powerScale(l); p.health = p.maxHealth * ratio;
      if (ctx.game) ctx.game.state.level = l;
    },
  });

  // bolts
  const boltGeo = new THREE.SphereGeometry(1, 8, 6);
  const boltMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(BOLT[type]).multiplyScalar(4) });
  const bolts: { m: THREE.Mesh; e: Entity; off: THREE.Vector3 }[] = [];
  const fire = () => {
    const e = nearest();
    if (!e || cd > 0) return;
    cd = 0.4;
    const hit = aimAt(e);
    face(hit);
    const m = new THREE.Mesh(boltGeo, boltMat);
    m.position.copy(p.position).y += 1.3;
    m.scale.set(0.06, 0.06, 0.8).multiplyScalar(1 + scale * 0.5);
    m.visible = avatar.object.visible;
    ctx.scene.add(m);
    bolts.push({ m, e, off: hit.sub(e.position) });
    ctx.events.emit('ability:cast', { abilityId: 'harness.bolt', powerId: 'base', point: m.position.clone() });
  };
  const tmp = new THREE.Vector3();
  const respawn = () => {
    p.alive = true; p.health = p.maxHealth; p.statuses.clear(); p.held = false; p.flying = false; p.onGround = true;
    p.teleport(ctx.world.startPoint); p.yaw = 0; ctx.cam.yaw = 0;
  };

  return {
    player: p as Player,
    fire,
    fit(h: number) { scale = clamp(h / 15, 1, 5); respawn(); },
    reset() { respawn(); for (const b of bolts) b.m.removeFromParent(); bolts.length = 0; },
    update(dt: number) {
      cd -= dt;
      p.energy = Math.min(p.maxEnergy, p.energy + 10 * dt);
      for (let i = bolts.length - 1; i >= 0; i--) {
        const b = bolts[i], tgt = tmp.copy(b.e.position).add(b.off), d = b.m.position.distanceTo(tgt), step = (120 + 60 * scale) * dt;
        if (d <= step || !b.e.alive) {
          if (b.e.alive) ctx.combat.damage(b.e, { amount: 25 * powerScale(level), type, source: p, abilityId: 'harness.bolt', point: tgt.clone(), tags: ['projectile'] });
          b.m.removeFromParent(); bolts.splice(i, 1);
        } else { b.m.lookAt(tgt); b.m.position.lerp(tgt, step / d); }
      }
      if (!p.alive) {
        deadT -= dt;
        avatar.setLocomotion('dead', 0); avatar.update(dt);
        if (deadT <= 0) { respawn(); ctx.events.emit('player:respawned', {}); }
        return;
      }
      const mul = tickStatuses(ctx, p, dt);
      if (!p.alive) return;
      if (auto.fly !== null) { p.flying = true; wasAutoFly = true; }
      else if (wasAutoFly) { p.flying = false; wasAutoFly = false; }
      else if (inp.extra.toggleFly && p.controlEnabled && inp.input.enabled) { p.flying = !p.flying; if (p.flying) { p.velocity.y = 6; p.onGround = false; } }

      if (!p.held && !overrides.some(o => o.update(dt, p))) {
        const L = p.locomotion, sprint = inp.input.down('sprint');
        p.wishDir(wish);
        const sp = (p.flying ? (sprint ? 40 : 22) * scale : (sprint ? L.sprintSpeed : L.runSpeed) * (1 + (scale - 1) * 0.5)) * mul;
        const k = 1 - Math.exp(-(p.flying ? 4 : p.onGround ? 14 : 14 * L.airControl) * dt);
        p.velocity.x += (wish.x * sp - p.velocity.x) * k;
        p.velocity.z += (wish.z * sp - p.velocity.z) * k;
        if (p.flying) {
          const vs = 14 * scale;
          const vy = auto.fly !== null ? clamp((auto.fly - p.position.y) * 3, -vs * 1.5, vs * 1.5) : (+inp.input.down('jump') - +inp.input.down('descend')) * vs;
          p.velocity.y = damp(p.velocity.y, mul > 0 ? vy : 0, 6, dt);
        } else {
          if (p.onGround && mul > 0 && p.controlEnabled && inp.input.pressed('jump')) { p.velocity.y = L.jumpSpeed; p.onGround = false; }
          p.velocity.y = Math.max(-L.maxFallSpeed, p.velocity.y - L.gravity * dt);
        }
        p.moveAndCollide(dt);
        knock.multiplyScalar(Math.exp(-(p.onGround ? 6 : 1.5) * dt));
        if (wish.lengthSq() > 0.01 && mul > 0) {
          const want = Math.atan2(-wish.x, -wish.z);
          p.yaw += Math.atan2(Math.sin(want - p.yaw), Math.cos(want - p.yaw)) * (1 - Math.exp(-12 * dt));
        }
      }
      if (mul > 0 || !(p.statuses.has('stun') || p.statuses.has('freeze')))
        if (auto.attack || (p.controlEnabled && inp.input.enabled && (inp.input.down('primary') || inp.extra.click))) fire();
      avatar.object.rotation.y = p.yaw;
      const hs = Math.hypot(p.velocity.x, p.velocity.z);
      avatar.setLocomotion(p.flying ? (hs > 3 ? 'fly' : 'hover') : !p.onGround ? 'fall' : hs > 1 ? (hs > 12 ? 'sprint' : 'run') : 'idle', hs);
      avatar.update(dt);
    },
  };
}

export function createMonsters(ctx: GameContext, onSpawn: () => void) {
  const CAP = 12;
  const geo = figure(1.3, 1.3);
  const eyeGeo = new Parts().add(new THREE.SphereGeometry(0.018, 6, 4), 0xffffff, -0.03, 1.2, -0.08).add(new THREE.SphereGeometry(0.018, 6, 4), 0xffffff, 0.03, 1.2, -0.08).build();
  const mat = new THREE.MeshStandardMaterial({ color: 0x26241f, roughness: 0.8 });
  const eyeMat = new THREE.MeshBasicMaterial({ color: new THREE.Color(4, 1.6, 0.4) });
  type Add = { e: StubEntity; group?: string; cd: number; ang: number };
  let adds: Add[] = [];
  const alive = (g?: string) => adds.filter(a => a.e.alive && (g === undefined || a.group === g)).map(a => a.e as Entity);
  const drop = (a: Add) => { ctx.entities.remove(a.e); a.e.object.removeFromParent(); };

  const make = (kind: string, pt: Vec3, o: SpawnOpts) => {
    const obj = new THREE.Group();
    const body = new THREE.Mesh(geo, mat); body.castShadow = true;
    obj.add(body, new THREE.Mesh(eyeGeo, eyeMat));
    obj.position.set(pt.x, Math.max(0, pt.y), pt.z);
    const lvl = o.level ?? 1, hp = 40 * powerScale(lvl) * (o.elite ? 3 : 1);
    const e = makeEntity(ctx, { object: obj, kind, name: kind, level: lvl, radius: 0.4, height: 1.3, mass: 50, health: hp, maxHealth: hp, tags: new Set(['ground', 'grabbable', ...(o.elite ? ['elite'] : [])]) });
    ctx.scene.add(obj); ctx.entities.add(e);
    adds.push({ e, group: o.group, cd: 1 + ctx.rand(), ang: ctx.rand() * Math.PI * 2 });
    onSpawn();
    ctx.events.emit('entity:spawned', { entity: e });
    return e as Entity;
  };
  const sys: MonsterSystem = {
    catalog: [{ kind: 'gremlin', name: 'Gremlin', description: 'Harness stub', tier: 1, minLevel: 1, maxLevel: 60, weaknesses: [], resistances: [], tags: ['ground'], xp: 10 }],
    ambientSpawning: false,
    spawn: (kind, pt, o) => make(kind, pt, o ?? { level: 1 }),
    spawnGroup(pt, level, budget, o = {}) {
      const n = Math.min(Math.round(budget), CAP - alive().length), out: Entity[] = [];
      for (let i = 0; i < n; i++) {
        const a = i / n * Math.PI * 2, r = 1.5 + n * 0.3;
        out.push(make(o.kinds?.[i % o.kinds.length] ?? 'gremlin', new THREE.Vector3(pt.x + Math.cos(a) * r, pt.y, pt.z + Math.sin(a) * r), { level, group: o.group, alert: o.alert }));
      }
      return out;
    },
    spawnBoss: (pt, level, kind) => ctx.bosses ? ctx.bosses.spawnBoss(pt, level, kind) : make(kind ?? 'boss', pt, { level, elite: true }),
    alive,
    despawn(g) { adds = adds.filter(a => { if (g !== undefined && a.group !== g) return true; drop(a); return false; }); },
    convert(e) { e.team = 'ally'; },
  };
  return {
    sys,
    update(dt: number) {
      const pl = ctx.player;
      let attackers = 0;
      adds = adds.filter(a => { if (a.e.alive) return true; drop(a); return false; });
      for (const a of adds) {
        const e = a.e, mul = tickStatuses(ctx, e, dt);
        if (!e.alive || e.held) continue;
        const tx = pl.position.x + Math.cos(a.ang) * 1.1 - e.position.x, tz = pl.position.z + Math.sin(a.ang) * 1.1 - e.position.z, d = Math.hypot(tx, tz);
        const sp = d > 0.2 && pl.alive && e.team === 'monster' ? 8 * mul : 0;
        const k = 1 - Math.exp(-(e.position.y > 0.01 ? 1 : 8) * dt);
        e.velocity.x += ((tx / (d || 1)) * sp - e.velocity.x) * k;
        e.velocity.z += ((tz / (d || 1)) * sp - e.velocity.z) * k;
        e.velocity.y -= 22 * dt;
        e.position.addScaledVector(e.velocity, dt);
        if (e.position.y < 0) { e.position.y = 0; e.velocity.y = 0; }
        e.object.rotation.y = Math.atan2(-(pl.position.x - e.position.x), -(pl.position.z - e.position.z));
        a.cd -= dt;
        if (a.cd <= 0 && mul > 0 && attackers < 2 && pl.alive && e.team === 'monster' && bodyDist(pl, e.position) < 1.6) {
          attackers++; a.cd = 1.5 + ctx.rand();
          ctx.combat.damage(pl, { amount: 3 * powerScale(e.level), type: 'physical', source: e, tags: ['melee'] });
        }
      }
    },
  };
}
