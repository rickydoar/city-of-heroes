import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { powerScale, TREE_COST, type AbilityDef, type Action, type AreaDamage, type BaseKit, type BaseKitModifier, type BaseKitStats, type BaseMove, type BaseMoveEvent, type DamageInfo, type Entity, type GameContext, type HeroAvatar, type ImpactInfo, type LocomotionOverride, type Player, type PowerDef, type PowerId, type PowerPack, type PowerRuntime, type Prop, type Quality, type RayHit, type SlotId, type StatusEffect, type SurfaceKind, type SynergyDef, type Vec3, type DestructionHandler } from '@/contracts';
import { GRASS, WATER_X, buildEnv, buildRender, makeRig, pbr, playClip, clipFor, type Assets, type Rig } from './scene';
import { RoundedBoxGeometry } from 'three/addons/geometries/RoundedBoxGeometry.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

interface Building { box: THREE.Box3; nx: number; ny: number; nz: number; cs: number; alive: Uint8Array; hp: Float32Array; mesh: THREE.InstancedMesh; left: number; total: number; surf: SurfaceKind }
export interface Dummy extends Entity { rig: Rig; home: Vec3; held: boolean; flashT: number; ai: boolean; atk: number; deadT: number; anim: number; hitT: number; hpMul: number }
interface HProp extends Prop { home: Vec3; maxHp: number; flying: boolean; info?: DamageInfo; anchored: boolean; temp: boolean; dead: boolean; half: number }

export function createSim(pack: PowerPack, quality: Quality, w: number, h: number, A: Assets) {
  const R = buildRender(quality, w, h, A);
  const { scene, camera } = R;
  const env = buildEnv(scene, A, quality, w, h);
  const stats = { impacts: 0, maxPower: 0, destroyed: 0, damage: 0, casts: 0, sounds: 0, refunds: 0, errors: [] as string[] };
  const log: string[] = [];
  const say = (s: string) => { log.unshift(s); log.length = Math.min(log.length, 14); };

  // events
  const L = new Map<string, Set<(e: any) => void>>();
  const on = (k: string, f: (e: any) => void) => { let s = L.get(k); if (!s) L.set(k, (s = new Set())); s.add(f); return () => { s!.delete(f); }; };
  const emit = (k: string, e?: any) => { L.get(k)?.forEach((f) => f(e)); };

  const ctx = { THREE, scene, camera, quality, time: 0, dt: 0.016, params: new URLSearchParams(location.search), uiRoot: document.getElementById('ui')!, rand: Math.random } as unknown as GameContext;
  ctx.events = { on, emit, onAny: on, emitAny: emit };
  ctx.render = R.render;
  ctx.audio = { play: () => { stats.sounds++; return { stop() {}, setPosition() {}, setVolume() {}, setPitch() {} }; }, setMusic() {}, setIntensity() {}, setVolume() {} };

  // ---------- buildings ----------
  const buildings: Building[] = [];
  // Destructible test structures: cast-concrete bays with recessed dark glazing.
  const conc = pbr(A, 'concrete', 1, 1, { color: 0xa8a39c });
  const mats = [conc, pbr(A, 'concrete', 1, 1, { color: 0x8a8580 })];
  const unit = (() => {
    const parts: THREE.BufferGeometry[] = [];
    const bx = (x: number, y: number, z: number, sx: number, sy: number, sz: number, shade: number) => { const g = new RoundedBoxGeometry(sx, sy, sz, 1, 0.012); g.translate(x, y, z); const n = g.attributes.position.count; g.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(shade), 3)); parts.push(g); };
    bx(0, 0, 0, 0.86, 1, 0.86, 0.06); bx(0, -0.4, 0, 1, 0.2, 1, 1); bx(0, 0.44, 0, 1, 0.12, 1, 0.9);
    for (const [x, z] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) bx(x * 0.43, 0, z * 0.43, 0.14, 1, 0.14, 1);
    bx(0, 0.04, 0, 0.05, 0.7, 0.92, 0.7); bx(0, 0.04, 0, 0.92, 0.7, 0.05, 0.7);
    return mergeGeometries(parts);
  })();
  mats.forEach((m) => (m.vertexColors = true));
  const M = new THREE.Matrix4();
  const addB = (x: number, z: number, nx: number, ny: number, nz: number, kind: number) => {
    const cs = 4, total = nx * ny * nz;
    const mesh = new THREE.InstancedMesh(unit, mats[kind % 2], total); mesh.castShadow = mesh.receiveShadow = true;
    const b: Building = { box: new THREE.Box3(V(x, 0, z), V(x + nx * cs, ny * cs, z + nz * cs)), nx, ny, nz, cs, alive: new Uint8Array(total).fill(1), hp: new Float32Array(total).fill(30), mesh, left: total, total, surf: kind === 3 ? 'glass' : kind === 1 ? 'brick' : 'concrete' };
    for (let i = 0; i < total; i++) mesh.setColorAt(i, new THREE.Color(1, 1, 1).multiplyScalar(0.85 + Math.random() * 0.15));
    layout(b); scene.add(mesh); buildings.push(b);
  };
  const cellPos = (b: Building, i: number, o = V()) => { const ix = i % b.nx, iz = ((i / b.nx) | 0) % b.nz, iy = (i / (b.nx * b.nz)) | 0; return o.set(b.box.min.x + (ix + 0.5) * b.cs, (iy + 0.5) * b.cs, b.box.min.z + (iz + 0.5) * b.cs); };
  function layout(b: Building) { for (let i = 0; i < b.total; i++) { const s = b.alive[i] ? b.cs : 0; M.makeScale(s, s, s).setPosition(cellPos(b, i)); b.mesh.setMatrixAt(i, M); } b.mesh.instanceMatrix.needsUpdate = true; b.mesh.computeBoundingSphere(); }
  addB(-40, 160, 5, 3, 3, 0); addB(0, 170, 4, 4, 4, 1); addB(-180, 120, 3, 3, 5, 1);
  const solidAt = (p: Vec3) => { for (const b of buildings) if (b.left && b.box.containsPoint(p)) { const ix = Math.min(b.nx - 1, ((p.x - b.box.min.x) / b.cs) | 0), iy = Math.min(b.ny - 1, (p.y / b.cs) | 0), iz = Math.min(b.nz - 1, ((p.z - b.box.min.z) / b.cs) | 0); if (b.alive[ix + iz * b.nx + iy * b.nx * b.nz]) return b; } return null; };

  // rubble
  const rubble: { p: Vec3; v: Vec3; r: THREE.Euler; s: number; t: number }[] = [];
  const rubMesh = new THREE.InstancedMesh(new THREE.DodecahedronGeometry(1, 0).scale(1.3, 0.6, 1), pbr(A, 'concrete', 1, 1, { color: 0x555555, flatShading: true }), 400);
  rubMesh.count = 0; rubMesh.castShadow = true; rubMesh.frustumCulled = false; scene.add(rubMesh);
  const addRubble = (p: Vec3, n: number, s: number, sp: number) => { for (let i = 0; i < n; i++) { if (rubble.length >= 400) rubble.shift(); rubble.push({ p: p.clone(), v: V(Math.random() - 0.5, Math.random() * 0.8, Math.random() - 0.5).multiplyScalar(sp), r: new THREE.Euler(Math.random() * 3, Math.random() * 3, 0), s: s * (0.4 + Math.random()), t: 0 }); } };

  const isWater = (x: number, _z: number) => x > WATER_X;
  const inGrass = (x: number, z: number) => x > GRASS.x0 && x < GRASS.x1 && z > GRASS.z0 && z < GRASS.z1;
  const ray = new THREE.Ray(), hitP = V();
  ctx.world = {
    bounds: { minX: -300, maxX: 300, minZ: -300, maxZ: 300 }, seaLevel: 0, geoToWorld: () => V(), worldToGeo: () => ({ lat: 0, lon: 0 }),
    groundHeight: (x) => (x > WATER_X ? -6 : 0),
    floorHeight: (x, z, y = 1e4) => { for (const b of buildings) if (b.left && x > b.box.min.x && x < b.box.max.x && z > b.box.min.z && z < b.box.max.z) { for (let yy = Math.min(b.ny - 1, Math.floor(y / b.cs)); yy >= 0; yy--) if ((yy + 1) * b.cs <= y + 0.6 && solidAt(V(x, yy * b.cs + 1, z))) return (yy + 1) * b.cs; } return x > WATER_X ? -6 : 0; },
    isWater, surfaceAt: (x, z) => (isWater(x, z) ? 'water' : inGrass(x, z) ? 'grass' : 'asphalt'),
    raycast(o, d, max): RayHit | null {
      let best: RayHit | null = null;
      if (d.y < -1e-5) { let t = -o.y / d.y; const px = o.x + d.x * t; if (px > WATER_X) t = -o.y / d.y; if (t >= 0 && t <= max) { const p = o.clone().addScaledVector(d, t); best = { point: p, normal: V(0, 1, 0), dist: t, surface: ctx.world.surfaceAt(p.x, p.z) }; } }
      ray.set(o, d);
      for (const b of buildings) {
        if (!b.left || !ray.intersectBox(b.box, hitP)) continue;
        let t = b.box.containsPoint(o) ? 0 : hitP.distanceTo(o); const lim = Math.min(max, best?.dist ?? max);
        if (t > lim) continue;
        const q = V();
        for (; t <= lim; t += 0.5) { q.copy(o).addScaledVector(d, t + 0.01); if (!b.box.containsPoint(q)) break; if (solidAt(q)) { const c = b.box.getCenter(V()), n = q.clone().sub(c); const sx = (b.box.max.x - b.box.min.x) / 2, sz = (b.box.max.z - b.box.min.z) / 2; const nn = q.y > b.box.max.y - 0.6 ? V(0, 1, 0) : Math.abs(n.x) / sx > Math.abs(n.z) / sz ? V(Math.sign(n.x), 0, 0) : V(0, 0, Math.sign(n.z)); best = { point: q.clone(), normal: nn, dist: t, surface: b.surf }; break; } }
      }
      return best;
    },
    collide(pos, r, _h, outN) {
      let hit = false;
      for (const b of buildings) {
        if (!b.left || pos.x < b.box.min.x - r || pos.x > b.box.max.x + r || pos.z < b.box.min.z - r || pos.z > b.box.max.z + r || pos.y >= b.box.max.y - 0.3) continue;
        const q = V(THREE.MathUtils.clamp(pos.x, b.box.min.x + 0.1, b.box.max.x - 0.1), pos.y + 1, THREE.MathUtils.clamp(pos.z, b.box.min.z + 0.1, b.box.max.z - 0.1));
        if (!solidAt(q)) continue;
        const opts: [number, number, number][] = [[pos.x - (b.box.min.x - r), -1, 0], [b.box.max.x + r - pos.x, 1, 0], [pos.z - (b.box.min.z - r), 0, -1], [b.box.max.z + r - pos.z, 0, 1]];
        opts.sort((a, c) => a[0] - c[0]); const [d, nx, nz] = opts[0]; pos.x += nx * d; pos.z += nz * d; outN?.set(nx, 0, nz); hit = true;
      }
      return hit;
    },
    landmarks: [], districts: [], districtAt: () => null, roadsNear: () => [], randomStreetPoint: (p, r) => V(p.x + (Math.random() - 0.5) * r, 0, p.z + (Math.random() - 0.5) * r), getMapCanvas: () => document.createElement('canvas'), startPoint: V(0, 0, 10),
  };

  // ---------- destruction ----------
  const handlers = new Set<DestructionHandler>();
  let debrisFn: (p: Vec3, k: SurfaceKind, n: number, sp: number, d?: Vec3) => void = (p, _k, n, sp) => addRubble(p, Math.min(8, Math.ceil(n / 3)), 0.2, sp);
  ctx.destruction = {
    impact(i) { stats.impacts++; stats.maxPower = Math.max(stats.maxPower, i.power); handlers.forEach((h) => h.impact(i)); emit('world:impact', i); },
    register(h) { handlers.add(h); return () => handlers.delete(h); },
    debris: (p, k, n, s, d) => debrisFn(p, k, n, s, d), setDebrisProvider: (f) => (debrisFn = f),
  };
  const destroyed = (kind: any, point: Vec3, size: number) => { stats.destroyed++; emit('world:destroyed', { kind, point, size, byPlayer: true }); };
  handlers.add({ impact(i: ImpactInfo) {
    if (i.power <= 0) return;
    const q = V();
    for (const b of buildings) {
      if (!b.left || b.box.distanceToPoint(i.point) > i.radius) continue;
      let n = 0;
      for (let c = 0; c < b.total; c++) {
        if (!b.alive[c]) continue; cellPos(b, c, q);
        const d = Math.max(0, q.distanceTo(i.point) - b.cs * 0.6); if (d > i.radius) continue;
        b.hp[c] -= i.power * 1.6 * (1 - (d / i.radius) * 0.6);
        if (i.type === 'fire') b.mesh.setColorAt(c, new THREE.Color(0.35, 0.3, 0.28)); else if (i.type === 'cold') b.mesh.setColorAt(c, new THREE.Color(0.7, 0.95, 1.4));
        if (b.hp[c] <= 0) { b.alive[c] = 0; b.left--; n++; if (n < 12) addRubble(q, 3, 0.7, 10); }
      }
      if (i.power >= 80 || (b.left < b.total * 0.5 && b.left > 0)) { for (let c = 0; c < b.total; c += 3) if (b.alive[c]) addRubble(cellPos(b, c), 1, 1.2, 6); b.alive.fill(0); b.left = 0; destroyed('building', b.box.getCenter(V()), 20); say('building collapsed'); }
      else if (n) {
        // drop unsupported
        const layer = b.nx * b.nz; for (let c = layer; c < b.total; c++) if (b.alive[c] && !b.alive[c - layer]) { b.alive[c] = 0; b.left--; if (Math.random() < 0.3) addRubble(cellPos(b, c), 1, 0.8, 4); }
        destroyed('buildingPart', i.point.clone(), n * 2);
      }
      b.mesh.instanceColor!.needsUpdate = true; layout(b);
    }
    for (const p of props) if (!p.dead && !p.held && p.position.distanceTo(i.point) < i.radius + p.radius && i.power >= 5) p.damage({ amount: i.power * 4 * powerScale(level), type: i.type, point: i.point });
  } });

  // ---------- props ----------
  let nid = 1; const props: HProp[] = [];
  const std = (color: number, r = 0.7, m = 0) => new THREE.MeshStandardMaterial({ color, roughness: r, metalness: m });
  const SPEC: Record<string, [string, number, number, number, SurfaceKind, boolean]> = { // model, height, mass, hp, surface, anchored
    car: ['car', 1.5, 1500, 80, 'metal', false], lamppost: ['lamp', 4.5, 200, 40, 'metal', true], barrier: ['barrier', 1, 900, 80, 'concrete', false],
    bin: ['bin', 1.1, 30, 25, 'metal', false], hydrant: ['hydrant', 0.8, 80, 40, 'metal', true], crate: ['crate', 0.8, 40, 25, 'wood', false], barrel: ['barrel', 1.0, 150, 30, 'metal', false],
  };
  const fitted = new Map<string, { o: THREE.Group; size: THREE.Vector3 }>();
  for (const [k, [mn, hgt]] of Object.entries(SPEC)) {
    const src = A.models[mn].clone(true);
    src.traverse((c) => { if (/rust|aged/.test(c.name)) c.visible = false; });
    const drop: THREE.Object3D[] = []; src.traverse((c) => { if (!c.visible) drop.push(c); }); drop.forEach((c) => c.removeFromParent());
    const bb = new THREE.Box3().setFromObject(src), sz = bb.getSize(V()), c = bb.getCenter(V()), sc = hgt / sz.y;
    src.scale.multiplyScalar(sc); src.position.sub(c).multiplyScalar(sc);
    src.traverse((m) => { m.castShadow = m.receiveShadow = true; });
    const o = new THREE.Group(); o.add(src); fitted.set(k, { o, size: sz.multiplyScalar(sc) });
  }
  function propModel(kind: string, size = 1): { o: THREE.Object3D; r: number; mass: number; hp: number; surf: SurfaceKind; half: number; anchored?: boolean } {
    const f = fitted.get(kind), sp = SPEC[kind];
    if (f) return { o: f.o.clone(true), r: Math.max(f.size.x, f.size.z, f.size.y * 0.6) / 2, mass: sp[2], hp: sp[3], surf: sp[4], half: f.size.y / 2, anchored: sp[5] };
    const m = new THREE.Mesh(new THREE.DodecahedronGeometry(size * 0.5, 1), kind === 'ice' ? std(0x9fc8e0, 0.1) : conc); m.scale.y = kind === 'slab' ? 0.35 : 0.85;
    const o = new THREE.Group(); o.add(m);
    return { o, r: size * 0.5, mass: 200 * size, hp: 60, surf: kind === 'ice' ? 'glass' : 'concrete', half: size * (kind === 'slab' ? 0.18 : 0.42) };
  }
  function addProp(kind: string, x: number, z: number, size = 1, obj?: THREE.Object3D, y?: number): HProp {
    const md = propModel(kind, size); const object = obj ?? md.o;
    object.position.set(x, y ?? md.half, z); scene.add(object);
    const p: HProp = { id: nid++, kind, object, position: object.position, velocity: V(), radius: md.r, mass: md.mass, health: md.hp, maxHp: md.hp, held: false, surface: md.surf, home: object.position.clone(), flying: false, anchored: !!md.anchored, temp: y !== undefined, dead: false, half: md.half,
      setHeld(hd) { p.held = hd; if (hd) { p.anchored = false; p.flying = false; } },
      launch(v, _by, info) { p.held = false; p.anchored = false; p.flying = true; p.velocity.copy(v); p.info = info; },
      damage(info) { if (p.dead) return; p.health -= info.amount / powerScale(level); if (p.health <= 0) killProp(p); } };
    props.push(p); return p;
  }
  function killProp(p: HProp) { p.dead = true; p.object.visible = false; addRubble(p.position, 6, 0.12, 8); destroyed(p.kind === 'car' ? 'vehicle' : p.kind === 'tree' ? 'tree' : 'prop', p.position.clone(), p.radius); if (held === p) held = null; }
  for (const [x, z, r] of [[12, 4, 0.1], [13, -14, -0.2], [-10, -30, 1.4], [16, -34, 0.4]]) addProp('car', x, z).object.rotation.y = r;
  for (let i = 0; i < 7; i++) addProp('barrier', -12 + i * 1.7 + (i > 3 ? 14 : 0), -24 - (i % 2) * 0.2);
  for (let i = 0; i < 4; i++) { addProp('lamppost', 26, 16 - i * 20); addProp('barrel', 8 + (i % 2) * 0.8, -20 - (i >> 1) * 0.8); }
  addProp('hydrant', 20, -6); addProp('bin', 22, 6); addProp('bin', -13, -8);
  for (const [x, z] of [[-9, 8], [-12, 2], [5, -6], [-6, -14], [-20, -6], [-24, -12], [-28, -4], [18, -2], [-1, -18]]) addProp('crate', x, z);
  ctx.props = {
    query: (p, r, mm = Infinity) => props.filter((q) => !q.dead && q.mass <= mm && q.position.distanceTo(p) - q.radius <= r),
    spawn: (kind, p, size, obj) => addProp(kind, p.x, p.z, size, obj, p.y),
    remove: (p) => { const q = p as HProp; q.dead = true; scene.remove(q.object); const i = props.indexOf(q); if (i >= 0) props.splice(i, 1); },
  };

  // ---------- entities ----------
  const ents: Entity[] = []; let level = 1;
  const bodyDist = (e: Entity, p: Vec3) => { const y = THREE.MathUtils.clamp(p.y, e.position.y, e.position.y + e.height); return Math.max(0, Math.hypot(p.x - e.position.x, p.y - y, p.z - e.position.z) - e.radius); };
  function baseEnt(team: Entity['team'], kind: string, obj: THREE.Object3D, hp: number): Entity {
    const e: Entity = { id: nid++, team, name: kind, kind, level, position: obj.position, velocity: V(), radius: 0.5, height: 1.9, mass: 90, health: hp, maxHealth: hp, alive: true, object: obj, tags: new Set(['ground']), resist: {}, statuses: new Map(),
      takeDamage(info) { if (!e.alive) return 0; const d = info.amount * (e.resist[info.type] ?? 1); e.health -= d; if (e.health <= 0) { e.health = 0; if (e.team !== 'player') e.alive = false; } return d; },
      heal(a) { e.health = Math.min(e.maxHealth, e.health + a); },
      addStatus(s) { const o = e.statuses.get(s.id); e.statuses.set(s.id, { ...s, duration: Math.max(s.duration, o?.duration ?? 0), magnitude: Math.max(s.magnitude, o && s.id !== 'shield' ? o.magnitude : 0) }); emit('status:applied', { target: e, status: s }); },
      removeStatus(id) { e.statuses.delete(id); },
      applyImpulse(v) { e.velocity.add(v); if (v.y > 0) e.position.y += 0.05; },
      setHeld(hd) { (e as Dummy).held = hd; if (hd) e.velocity.set(0, 0, 0); } };
    return e;
  }
  ctx.entities = {
    all: () => ents, add: (e) => { ents.push(e); }, remove: (e) => { const i = ents.indexOf(e); if (i >= 0) ents.splice(i, 1); },
    query: (p, r, f) => ents.filter((e) => e.alive && bodyDist(e, p) <= r && (!f || f(e))),
    hostiles: (team, p, r) => ents.filter((e) => e.alive && (team === 'monster' ? e.team === 'player' || e.team === 'ally' : e.team === 'monster') && bodyDist(e, p) <= r),
    raycast(o, d, max, f) { let best: { entity: Entity; point: Vec3; dist: number } | null = null; for (const e of ents) { if (!e.alive || (f && !f(e))) continue; const c = e.position.clone().setY(e.position.y + e.height / 2); const t = c.clone().sub(o).dot(d); if (t < 0 || t > max) continue; const q = o.clone().addScaledVector(d, t); if (bodyDist(e, q) < 0.3 && (!best || t < best.dist)) best = { entity: e, point: q, dist: t }; } return best; },
  };
  const mods = new Set<(t: Entity, i: DamageInfo) => DamageInfo | null>();
  ctx.combat = {
    addModifier(f) { mods.add(f); return () => mods.delete(f); },
    damage(t, info) {
      if (!t.alive) return 0;
      let i: DamageInfo | null = info;
      for (const m of mods) { i = m(t, i); if (!i) return 0; }
      let a = i.amount; const src = i.source;
      if (src?.statuses.has('empower')) a *= 1 + src.statuses.get('empower')!.magnitude;
      if (src?.statuses.has('weaken')) a *= 1 - src.statuses.get('weaken')!.magnitude;
      if (t.statuses.has('vulnerable')) a *= 1 + t.statuses.get('vulnerable')!.magnitude;
      if (t.statuses.has('invulnerable') || (t === player && player.invulnerable)) a = 0;
      const sh = t.statuses.get('shield'); if (sh) { const ab = Math.min(sh.magnitude, a); sh.magnitude -= ab; a -= ab; if (sh.magnitude <= 0) t.statuses.delete('shield'); }
      i = { ...i, amount: a };
      const dealt = t.takeDamage(i);
      if (t !== player) { stats.damage += dealt; (t as Dummy).flashT = 0.1; }
      if (i.knockback && !t.tags.has('boss')) t.applyImpulse(i.knockback);
      emit('entity:damaged', { target: t, info: i, dealt, effectiveness: t.resist[i.type] ?? 1 });
      if (!t.alive) { (t as Dummy).deadT = 0; emit('entity:killed', { target: t, info: i }); }
      return dealt;
    },
    damageArea(a: AreaDamage) {
      const hits = ctx.entities.hostiles(a.source?.team ?? 'player', a.center, a.radius);
      for (const e of hits) {
        const d = e.position.clone().sub(a.center); const f = 1 - (a.falloff ?? 0) * Math.min(1, d.length() / a.radius); d.y = 0; d.normalize().multiplyScalar(a.knockback ?? 0); d.y = a.lift ?? 0;
        ctx.combat.damage(e, { ...a, amount: a.amount * f, point: e.position.clone(), knockback: a.knockback || a.lift ? d : undefined } as any);
        if (a.status && e.alive) e.addStatus(a.status);
      }
      const base = a.amount / powerScale(a.source?.level ?? 1), pw = a.destruction ?? Math.min(100, base * 0.4);
      if (pw > 0) ctx.destruction.impact({ point: a.center, radius: a.radius, power: pw, type: a.type, byPlayer: true });
      return hits;
    },
    cone(o, d, range, half, info) { const hits = ctx.entities.hostiles('player', o, range).filter((e) => e.position.clone().setY(e.position.y + 1).sub(o).angleTo(d) <= half); hits.forEach((e) => ctx.combat.damage(e, info)); return hits; },
  };

  // ---------- player ----------
  const rig = makeRig(A, false); scene.add(rig.root);
  let anim = '', animT = 0, animD = 0.5, animHold = false;
  const avatar: HeroAvatar = {
    object: rig.root, setLocomotion() {}, play(a, o) { anim = a; animT = 0; animD = Math.max(0.45, o?.duration ?? 0.5); animHold = !!o?.hold; playClip(rig, clipFor(a), !animHold, animHold ? 0 : animD, !animHold); }, stop(a) { if (!a || a === anim) { anim = ''; animHold = false; } },
    socket: (s) => rig.sockets[s], socketWorld: (s, out = V()) => { rig.root.updateMatrixWorld(true); return rig.sockets[s].getWorldPosition(out); },
    setForm() {}, setAura() {}, setScale: (s) => rig.root.scale.setScalar(s), setVisible: (v) => (rig.root.visible = v),
    setOpacity(o) { rig.mats.forEach((m) => { m.transparent = o < 1; m.opacity = o; }); }, flash() {}, update() {},
  };
  const overrides: LocomotionOverride[] = [];
  const baseLoco = () => ({ runSpeed: 7, sprintSpeed: 12, jumpSpeed: 9, airJumps: 1, gravity: 24, airControl: 0.6, acceleration: 60, maxFallSpeed: 60, noFallDamage: false, canHover: false });
  const keys = new Set<Action>(), pressed = new Set<Action>(), released = new Set<Action>();
  ctx.input = { down: (a) => keys.has(a), pressed: (a) => pressed.has(a), released: (a) => released.has(a), move: { x: 0, y: 0 }, enabled: true };
  const aimOverride: { p: Vec3 | null; e: Entity | null } = { p: null, e: null };
  let shakeA = 0, fov = 0;
  ctx.cam = { camera, yaw: 0, pitch: -0.12, distance: 6, shake(i) { shakeA = Math.max(shakeA, i); }, fovKick(d) { fov = d; }, setDistance(d) { ctx.cam.distance = d; }, setCinematic() {} };
  const floorAt = (x: number, z: number, y: number) => (isWater(x, z) ? -1.2 : ctx.world.floorHeight(x, z, y + 0.5));
  const player = Object.assign(baseEnt('player', 'player', rig.root, 100), {
    avatar, yaw: 0, onGround: true, flying: false, energy: 100, maxEnergy: 100, locomotion: baseLoco(), invulnerable: false, controlEnabled: true, radius: 0.4, mass: 80,
    addOverride(o: LocomotionOverride) { overrides.push(o); overrides.sort((a, b) => b.priority - a.priority); return () => { const i = overrides.indexOf(o); if (i >= 0) overrides.splice(i, 1); }; },
    moveAndCollide(dt: number) { player.position.addScaledVector(player.velocity, dt); ctx.world.collide(player.position, 0.4, 1.8); const f = floorAt(player.position.x, player.position.z, player.position.y); if (player.position.y <= f) { player.position.y = f; if (player.velocity.y < 0) player.velocity.y = 0; player.onGround = true; } else player.onGround = player.position.y - f < 0.05; },
    wishDir(out = V()) { const y = ctx.cam.yaw, m = ctx.input.move; return out.set(-Math.sin(y) * m.y + Math.cos(y) * m.x, 0, -Math.cos(y) * m.y - Math.sin(y) * m.x); },
    aimRay() { const o = camera.position.clone(); const d = aimOverride.p || aimOverride.e ? aimTarget().sub(o).normalize() : camera.getWorldDirection(V()); return { origin: o, dir: d }; },
    aimPoint(max = 100) {
      if (aimOverride.e?.alive) return { point: aimOverride.e.position.clone().setY(aimOverride.e.position.y + aimOverride.e.height * 0.55), entity: aimOverride.e, normal: V(0, 1, 0) };
      if (aimOverride.p) return { point: aimOverride.p.clone(), entity: null, normal: V(0, 1, 0) };
      const { origin, dir } = player.aimRay(); const skip = origin.distanceTo(player.position); const o = origin.clone().addScaledVector(dir, skip);
      const eh = ctx.entities.raycast(o, dir, max, (e) => e.team === 'monster'), wh = ctx.world.raycast(o, dir, max);
      if (eh && (!wh || eh.dist < wh.dist)) return { point: eh.point, entity: eh.entity, normal: dir.clone().negate() };
      if (wh) return { point: wh.point, entity: null, normal: wh.normal };
      return { point: o.addScaledVector(dir, max), entity: null, normal: V(0, 1, 0) };
    },
    faceAim() { const p = player.aimPoint(100).point; player.yaw = Math.atan2(-(p.x - player.position.x), -(p.z - player.position.z)); rig.root.rotation.y = player.yaw; },
    spendEnergy(n: number) { if (player.energy < n) return false; player.energy -= n; return true; },
    teleport(p: Vec3) { player.position.copy(p); player.velocity.set(0, 0, 0); },
  }) as unknown as Player;
  const aimTarget = () => (aimOverride.e?.alive ? aimOverride.e.position.clone().setY(aimOverride.e.position.y + 1) : (aimOverride.p ?? V()).clone());
  ctx.player = player; ents.push(player); player.position.set(0, 0, 10);

  // ---------- dummies ----------
  const dummies: Dummy[] = [];
  const cfg = { ai: false, respawn: true, hpMul: 3, god: false };
  function spawnDummy(x: number, z: number, o: { scale?: number; kind?: string; fly?: boolean; hp?: number } = {}) {
    const r = makeRig(A, true), s = o.scale ?? 1.1; playClip(r, 'idle'); r.mixer.update(Math.random() * 3); r.root.scale.setScalar(s); scene.add(r.root);
    const hp = 40 * powerScale(level) * (o.hp ?? cfg.hpMul) * s;
    const d = Object.assign(baseEnt('monster', o.kind ?? 'brute', r.root, hp), { rig: r, home: V(x, o.fly ? 8 : isWater(x, z) ? -1 : 0, z), held: false, flashT: 0, ai: true, atk: 1 + Math.random() * 2, deadT: 0, anim: 0, hitT: -1, hpMul: o.hp ?? cfg.hpMul }) as Dummy;
    d.radius = 0.55 * s; d.height = 1.8 * s; d.mass = 120 * s * s * s; if (s > 2) d.tags.add('elite'); if (o.fly) { d.tags = new Set(['flying']); }
    d.position.copy(d.home); ents.push(d); dummies.push(d); emit('entity:spawned', { entity: d }); return d;
  }
  function clearDummies() { for (const d of dummies) { scene.remove(d.object); ctx.entities.remove(d); d.alive = false; } dummies.length = 0; }
  ctx.monsters = { catalog: [], spawn: (k, p) => spawnDummy(p.x, p.z, { kind: k }), spawnGroup: (p, _l, n) => Array.from({ length: n }, (_, i) => spawnDummy(p.x + i * 2, p.z)), spawnBoss: (p) => spawnDummy(p.x, p.z, { scale: 4 }), alive: () => dummies.filter((d) => d.alive), despawn: clearDummies, ambientSpawning: false,
    convert(e, dur) { e.team = 'ally'; setTimeoutG(dur, () => (e.team = 'monster')); } };
  const timers: { t: number; f: () => void }[] = []; const setTimeoutG = (t: number, f: () => void) => timers.push({ t, f });
  ctx.city = { alarm() {}, civiliansNear: () => [], density: 0 };
  ctx.game = { state: { phase: 'playing', level: 1, xp: 0, xpToNext: 100, talentPoints: 0, pendingPicks: 0, cityHealth: 1, kills: 0, objectives: [], stats: {} }, addXp() {}, setPhase() {}, offerPowers: () => [], choosePower() {}, save() {}, load: () => false };

  // ---------- base kit ----------
  const kmods: BaseKitModifier[] = [];
  const baseStats = (): BaseKitStats => ({ meleeDamage: 1, meleeRange: 2.4, meleeArc: 1.0, meleeKnockback: 1, meleeSpeed: 1, meleeType: 'physical', meleeDestruction: 0, comboLength: 4, maxLiftMass: 60, grabRange: 3, throwSpeed: 1, throwDamage: 1, canGrabEnemies: false, maxGrabEnemyMass: 100 });
  let ks = baseStats(); let held: Prop | Entity | null = null; let combo = 0, comboT = 0, meleeCd = 0, dodgeT = 0; const dodgeDir = V();
  const recompute = () => { ks = baseStats(); kmods.sort((a, b) => (a.priority ?? 0) - (b.priority ?? 0)); kmods.forEach((m) => m.stats?.(ks)); (kit as any).stats = ks; };
  const fwd = () => V(-Math.sin(player.yaw), 0, -Math.cos(player.yaw));
  function doMove(move: BaseMove, o: Partial<BaseMoveEvent>, dmg: number, resolve?: (e: BaseMoveEvent) => void, animName?: string) {
    const e: BaseMoveEvent = { move, step: 0, origin: player.position.clone(), dir: fwd(), targets: [], damage: { amount: dmg * powerScale(level), type: ks.meleeType, source: player, abilityId: 'base.melee', tags: ['melee'] }, cancelled: false, ...o };
    for (const m of kmods) m.before?.(e);
    if (!e.cancelled) { let a: string | null = null; for (const m of kmods) a = m.anim?.(move, e.step) ?? a; if (a || animName) avatar.play(a ?? animName!, { duration: 0.35 }); resolve?.(e); }
    for (const m of kmods) m.after?.(e);
    return e;
  }
  function melee() {
    if (meleeCd > 0) return; meleeCd = 0.32 / ks.meleeSpeed;
    player.faceAim();
    // soft lock
    const near = ctx.entities.hostiles('player', player.position, 6).sort((a, b) => a.position.distanceTo(player.position) - b.position.distanceTo(player.position))[0];
    if (near && !aimOverride.e) { player.yaw = Math.atan2(-(near.position.x - player.position.x), -(near.position.z - player.position.z)); }
    if (comboT <= 0) combo = 0; comboT = 1.2;
    const step = combo; combo = (combo + 1) % ks.comboLength;
    const sp = Math.hypot(player.velocity.x, player.velocity.z);
    const move: BaseMove = !player.onGround ? 'airAttack' : keys.has('sprint') && sp > 8 ? 'sprintAttack' : step === ks.comboLength - 1 ? 'finisher' : step % 3 === 2 ? 'kick' : 'punch';
    const d = fwd();
    const targets = ctx.entities.hostiles('player', player.position, ks.meleeRange + 0.5).filter((e) => { const v = e.position.clone().sub(player.position).setY(0); return v.length() < 1 || v.angleTo(d) < ks.meleeArc; });
    const base = (move === 'finisher' ? 14 : move === 'punch' ? 8 : 11) * ks.meleeDamage;
    doMove(move, { step, targets, dir: d }, base, (e) => {
      for (const t of e.targets) ctx.combat.damage(t, { ...e.damage, point: t.position.clone().setY(t.position.y + 1), knockback: d.clone().multiplyScalar((move === 'finisher' ? 10 : 2) * ks.meleeKnockback).setY(move === 'finisher' ? 4 : 0) });
      if (ks.meleeDestruction > 0) ctx.destruction.impact({ point: player.position.clone().addScaledVector(d, 1.5).setY(player.position.y + 1), radius: 2, power: ks.meleeDestruction, type: e.damage.type, byPlayer: true });
    }, move === 'punch' ? (step % 2 ? 'punchAlt' : 'punch') : move === 'finisher' ? 'kickSpin' : move === 'kick' ? 'kick' : 'uppercut');
  }
  function grabOrThrow() {
    player.faceAim();
    if (held) {
      const h = held; const tgt = player.aimPoint(60).point; const from = h.position.clone();
      const isP = 'launch' in h;
      doMove('throw', { prop: isP ? (h as Prop) : undefined, targets: isP ? [] : [h as Entity], dir: tgt.clone().sub(from).normalize(), origin: from }, 15 * ks.throwDamage, (e) => {
        const sp = 28 * ks.throwSpeed, T = Math.max(0.2, from.distanceTo(tgt) / sp); const v = tgt.clone().sub(from).divideScalar(T); v.y += 0.5 * 20 * T;
        const info = { ...e.damage, abilityId: 'base.throw', tags: ['thrown'] };
        if (isP) (h as Prop).launch(v, player, info); else { (h as Entity).setHeld(false); (h as Entity).velocity.copy(v); (h as any).thrown = info; }
        held = null;
      }, 'throw');
      if (held === h) { held = null; h.setHeld(false); }
      return;
    }
    const cand = ctx.props.query(player.position, ks.grabRange, ks.maxLiftMass).filter((p) => !p.held).sort((a, b) => a.position.distanceTo(player.position) - b.position.distanceTo(player.position))[0];
    const en = ks.canGrabEnemies ? ctx.entities.hostiles('player', player.position, ks.grabRange).find((e) => e.mass <= ks.maxGrabEnemyMass) : undefined;
    const pick: Prop | Entity | undefined = cand ?? en;
    doMove('grab', { prop: cand, targets: !cand && en ? [en] : [] }, 0, (e) => { const t = e.prop ?? pick; if (t) { held = t; t.setHeld(true, player); } }, 'lift');
  }
  function dodge() { if (dodgeT > 0) return; const w = player.wishDir(); dodgeDir.copy(w.lengthSq() > 0.01 ? w.normalize() : fwd()); doMove('dodge', { dir: dodgeDir.clone() }, 0, () => { dodgeT = 0.3; }, 'dash'); }
  const mkBase = (id: string, name: string, f: () => void, slot: SlotId): AbilityDef => ({ id, name, description: name, powerId: 'base', icon: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="7" fill="none" stroke="currentColor"/></svg>', kind: 'instant', cooldown: 0, energy: 0, preferredSlot: slot, activate: () => f() });
  const kit: BaseKit = { stats: ks, abilities: [mkBase('base.melee', 'Melee', melee, 'primary'), mkBase('base.throw', 'Throw', grabOrThrow, 'secondary')], addModifier(m) { kmods.push(m); recompute(); return () => { kmods.splice(kmods.indexOf(m), 1); recompute(); }; }, held: () => held, perform(m) { if (m === 'melee') { meleeCd = 0; melee(); } else if (m === 'dodge') { dodgeT = 0; dodge(); } else grabOrThrow(); } };
  ctx.kit = kit;

  // ---------- power system ----------
  const defs = new Map<PowerId, PowerDef>(pack.powers.map((p) => [p.id, p]));
  const owned: PowerId[] = []; const ranks = new Map<string, number>();
  interface RT extends PowerRuntime { tasks: { f: (dt: number, t: number) => boolean | void; t: number; dead: boolean }[]; dispose(): void }
  const rts = new Map<string, RT>();
  const invested = (id: PowerId) => { let n = 0; for (const [k, r] of ranks) if (k.startsWith(id + '.')) n += r; return n; };
  function makeRt(powerId: PowerId | 'synergy', inv: number, mastery: number): RT {
    const cl: (() => void)[] = [];
    const rt: RT = { ctx, player, powerId, rank: (n) => ranks.get(n) ?? 0, has: (n) => (ranks.get(n) ?? 0) > 0, invested: inv, mastery, dmg: (b) => b * powerScale(level), state: {}, tasks: [],
      run(f) { const t = { f, t: 0, dead: false }; rt.tasks.push(t); return () => { t.dead = true; }; }, after(s, f) { return rt.run((_, t) => { if (t >= s) { f(); return false; } }); }, onDispose: (f) => cl.push(f), dispose() { cl.splice(0).reverse().forEach((f) => f()); rt.tasks = []; } };
    return rt;
  }
  const SLOTS: SlotId[] = ['primary', 'secondary', 'slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6', 'synergy1', 'synergy2', 'utility'];
  const slots = new Map<SlotId, { ab: AbilityDef | null; cd: number; held: number; on: boolean }>(SLOTS.map((s) => [s, { ab: null, cd: 0, held: 0, on: false }]));
  const active = new Map<string, { ab: AbilityDef; rt: RT; t: number }>(); const cds = new Map<string, number>();
  const rtFor = (ab: AbilityDef) => (ab.powerId === 'synergy' ? rts.get(pack.synergies.find((s) => s.ability === ab)!.id) : rts.get(ab.powerId))!;
  const synOk = (s: SynergyDef) => s.powers.every((p) => owned.includes(p) && (defs.has(p) ? invested(p) : 99) >= (s.requiresPoints ?? 5));
  function reinstall() {
    for (const a of [...active.values()]) release(a.ab);
    rts.forEach((r) => r.dispose()); rts.clear(); player.locomotion = baseLoco();
    for (const id of owned) { const d = defs.get(id); if (!d) continue; const rt = makeRt(id, invested(id), invested(id) / TREE_COST); rts.set(id, rt); d.install(rt); }
    for (const s of pack.synergies) if (synOk(s)) { const m = s.powers.reduce((a, p) => a + (defs.has(p) ? invested(p) : 20), 0) / s.powers.length; const rt = makeRt('synergy', m, m / TREE_COST); rts.set(s.id, rt); s.install?.(rt); }
    autoEquip(); emit('loadout:changed', {});
  }
  function unlocked() { const out = [...kit.abilities]; for (const id of owned) { const d = defs.get(id); if (!d) continue; for (const a of d.abilities) if (a.id === d.baseAbility || d.talents.some((t) => t.grants === a.id && ranks.get(t.id))) out.push(a); } for (const s of pack.synergies) if (s.ability && synOk(s)) out.push(s.ability); return out; }
  function autoEquip() {
    slots.forEach((s) => (s.ab = null)); slots.get('primary')!.ab = kit.abilities[0];
    const free: SlotId[] = ['secondary', 'slot1', 'slot2', 'slot3', 'slot4', 'slot5', 'slot6']; let q = 0;
    for (const a of unlocked()) { if (a.powerId === 'base') continue; const s = a.powerId === 'synergy' ? (q++ ? 'synergy2' : 'synergy1') : free.shift(); if (s) slots.get(s)!.ab = a; }
  }
  const nodeOf = (n: string) => { for (const d of defs.values()) { const t = d.talents.find((t) => t.id === n); if (t) return { t, d }; } };
  ctx.powers = {
    defs, synergies: pack.synergies, owned: () => owned, grant(id) { if (!owned.includes(id)) owned.push(id); reinstall(); }, rank: (n) => ranks.get(n) ?? 0, invested,
    canLearn(n) { const f = nodeOf(n); return !!f && !ranks.get(n) && (f.t.requires ?? []).every((r) => ranks.get(r)) && invested(f.d.id) >= (f.t.requiresPoints ?? 0); },
    learn(n) { if (!ctx.powers.canLearn(n)) return false; ranks.set(n, 1); reinstall(); return true; }, respec() { ranks.clear(); reinstall(); },
    unlockedAbilities: unlocked, activeSynergies: () => pack.synergies.filter(synOk),
    slots: () => SLOTS.map((slot) => { const ab = slots.get(slot)!.ab; return { slot, ability: ab, cooldown: ab ? cds.get(ab.id) ?? 0 : 0, cooldownMax: ab?.cooldown ?? 0, active: !!ab && active.has(ab.id), usable: true }; }),
    equip(s, id) { slots.get(s)!.ab = unlocked().find((a) => a.id === id) ?? null; }, runtime: (id) => rts.get(id) ?? null,
  };
  function cast(ab: AbilityDef, force = false) {
    if (active.has(ab.id)) { if (ab.kind === 'toggle') release(ab); return true; }
    if (!force && ((cds.get(ab.id) ?? 0) > 0 || player.energy < ab.energy)) return false;
    const rt = rtFor(ab);
    if (ab.activate(ctx, rt) === false) return false;
    if (!force) player.energy -= ab.energy;
    stats.casts++; if (ab.powerId !== 'base') { say('cast ' + ab.name); emit('ability:cast', { abilityId: ab.id, powerId: ab.powerId, point: player.position.clone() }); }
    if (ab.kind === 'instant') cds.set(ab.id, ab.cooldown); else active.set(ab.id, { ab, rt, t: 0 });
    return true;
  }
  function release(ab: AbilityDef) { const a = active.get(ab.id); if (!a) return; active.delete(ab.id); ab.release?.(ctx, a.rt, a.t); cds.set(ab.id, ab.cooldown); }
  // Same custom events the game module consumes.
  on('ability:end', (e) => { const a = active.get(e.abilityId); if (a) release(a.ab); });
  on('ability:cooldown', (e) => { stats.refunds++; for (const [id, v] of cds) if (e.abilityId === '*' || e.abilityId === id) cds.set(id, Math.max(0, v - (e.seconds ?? Infinity))); });

  function setLevel(l: number) { level = l; player.level = l; ctx.game.state.level = l; player.maxHealth = player.health = 100 * powerScale(l); }
  function loadout(ids: PowerId[], nodes: string[] | 'all' | number, l?: number) {
    owned.length = 0; owned.push(...ids); ranks.clear();
    if (Array.isArray(nodes)) nodes.forEach((n) => ranks.set(n, 1));
    else for (const id of ids) { const d = defs.get(id); if (!d) continue; const order = [...d.talents].sort((a, b) => a.tier - b.tier); order.slice(0, nodes === 'all' ? 99 : nodes).forEach((t) => ranks.set(t.id, 1)); }
    setLevel(l ?? Math.max(1, Math.min(60, Math.max(...ids.map((i) => invested(i)), 1))));
    cds.clear(); reinstall();
  }

  // ---------- step ----------
  let airJumps = 0, camOverride: ((c: THREE.PerspectiveCamera) => void) | null = null;
  function tickStatus(e: Entity, dt: number) {
    for (const [id, s] of e.statuses) {
      s.duration -= dt;
      if ((id === 'burn' || id === 'irradiated') && e.alive) { (s as any).acc = ((s as any).acc ?? 0) + dt; if ((s as any).acc >= 0.5) { (s as any).acc = 0; ctx.combat.damage(e, { amount: s.magnitude * 0.5, type: id === 'burn' ? 'fire' : 'radiation', source: s.source, powerId: s.powerId, tags: ['dot'] }); } }
      if (id === 'regen') e.heal(s.magnitude * dt);
      if (s.duration <= 0) e.statuses.delete(id);
    }
  }
  function step(dt: number) {
    ctx.dt = dt; ctx.time += dt;
    for (let i = timers.length - 1; i >= 0; i--) if ((timers[i].t -= dt) <= 0) timers.splice(i, 1)[0].f();
    meleeCd -= dt; comboT -= dt;
    for (const [k, v] of cds) if (v > 0) cds.set(k, Math.max(0, v - dt));
    player.energy = Math.min(player.maxEnergy, player.energy + 12 * dt);
    // input -> slots
    for (const s of SLOTS) { const ab = slots.get(s)!.ab; if (!ab) continue; if (pressed.has(s)) cast(ab); if (released.has(s) && ab.kind !== 'toggle') release(ab); }
    if (pressed.has('interact')) grabOrThrow();
    if (pressed.has('dodge')) dodge();
    // movement
    const wasGround = player.onGround, vyIn = player.velocity.y;
    let driven = false; for (const o of [...overrides]) if (o.update(dt, player)) { driven = true; break; }
    if (!driven) {
      const lc = player.locomotion, w = player.wishDir(); const haste = 1 + (player.statuses.get('haste')?.magnitude ?? 0);
      const sp = (keys.has('sprint') ? lc.sprintSpeed : lc.runSpeed) * haste;
      if (dodgeT > 0) { dodgeT -= dt; player.velocity.x = dodgeDir.x * 20; player.velocity.z = dodgeDir.z * 20; }
      else { const a = Math.min(1, dt * (player.onGround ? 12 : 12 * lc.airControl)); player.velocity.x += (w.x * sp - player.velocity.x) * a; player.velocity.z += (w.z * sp - player.velocity.z) * a; }
      if (player.onGround) airJumps = lc.airJumps;
      if (pressed.has('jump') && (player.onGround || airJumps > 0)) { if (!player.onGround) airJumps--; doMove('jump', {}, 0, () => { player.velocity.y = lc.jumpSpeed; player.onGround = false; player.position.y += 0.05; }); }
      if (player.flying) { player.velocity.y = ((keys.has('jump') ? 1 : 0) - (keys.has('descend') ? 1 : 0)) * 10; }
      else player.velocity.y = Math.max(-lc.maxFallSpeed, player.velocity.y - lc.gravity * dt);
      player.moveAndCollide(dt);
      if (w.lengthSq() > 0.01 && !anim) player.yaw = Math.atan2(-w.x, -w.z);
    }
    if (!wasGround && player.onGround) { emit('player:landed', { speed: -vyIn, point: player.position.clone() }); doMove('land', {}, 0); }
    rig.root.rotation.y = player.yaw;
    const hs = Math.hypot(player.velocity.x, player.velocity.z);
    if (anim) { animT += dt; if (!animHold && animT > animD) anim = ''; }
    if (!anim) playClip(rig, player.flying || !player.onGround ? 'jump_loop' : held ? 'cast_loop' : hs > 9 ? 'sprint' : hs > 3 ? 'run' : hs > 0.5 ? 'walk' : 'idle');
    rig.mixer.update(dt);
    if (held) { const hp = player.position.clone().add(V(0, 2.6 + (('launch' in held) ? (held as HProp).half : 0), 0)); held.position.lerp(hp, Math.min(1, dt * 15)); }
    tickStatus(player, dt);
    if (cfg.god || player.health <= 0) { if (player.health <= 0) say('player would have died'); player.health = player.maxHealth; }

    for (const rt of rts.values()) { for (const t of rt.tasks) { if (t.dead) continue; t.t += dt; if (t.f(dt, t.t) === false) t.dead = true; } rt.tasks = rt.tasks.filter((t) => !t.dead); }
    for (const a of [...active.values()]) { a.t += dt; a.ab.sustain?.(ctx, a.rt, dt, a.t); if (a.t >= (a.ab.maxDuration ?? 20)) release(a.ab); }

    // dummies
    for (const d of dummies) {
      if (!d.alive) { d.deadT += dt; playClip(d.rig, 'death', true); d.rig.mixer.update(dt); if (d.deadT > 3) { d.object.visible = false; if (cfg.respawn && d.deadT > 4) revive(d); } continue; }
      tickStatus(d, dt); if (!d.alive) continue;
      const st = d.statuses, frozen = st.has('freeze') || st.has('stun'), rooted = frozen || st.has('root');
      const slow = 1 - Math.min(0.9, Math.max(st.get('slow')?.magnitude ?? 0, st.get('chill')?.magnitude ?? 0));
      let mv = 0;
      if (!d.held) {
        const to = player.position.clone().sub(d.position).setY(0), dist = to.length(); to.normalize();
        if (cfg.ai && d.ai && !rooted && d.team === 'monster') {
          const dirn = st.has('fear') ? -1 : 1;
          if (dist > 1.8 + d.radius || dirn < 0) { mv = 4.5 * slow; d.position.addScaledVector(to, mv * dirn * dt); }
          d.atk -= dt * slow;
          if (dist < 2.5 + d.radius && d.atk <= 0 && dirn > 0) { d.atk = 1.8; d.anim = 0.4; ctx.combat.damage(player, { amount: 6 * powerScale(level), type: 'physical', source: d, tags: ['melee'] }); }
          else if (dist > 10 && dist < 40 && d.atk < -2 && d.id % 3 === 0) { d.atk = 1; ctx.combat.damage(player, { amount: 5 * powerScale(level), type: 'energy', source: d, tags: ['projectile'] }); }
        }
        if (!frozen) d.object.rotation.y = Math.atan2(-to.x, -to.z);
        const f = d.tags.has('flying') && !frozen ? d.home.y : floorAt(d.position.x, d.position.z, d.position.y);
        if (st.has('lift')) { d.velocity.y = (f + 3 - d.position.y) * 3; }
        else if (d.position.y > f || d.velocity.y > 0) d.velocity.y -= 20 * dt;
        d.position.addScaledVector(d.velocity, dt);
        if (d.position.y <= f) { if ((d as any).thrown) { ctx.combat.damage(d, (d as any).thrown); (d as any).thrown = null; } d.position.y = f; d.velocity.y = 0; d.velocity.multiplyScalar(Math.max(0, 1 - dt * 8)); }
        ctx.world.collide(d.position, d.radius, d.height);
      }
      d.flashT -= dt; d.anim -= dt; d.hitT -= dt;
      const col = st.has('freeze') || st.has('chill') ? 0x0c1c2c : st.has('burn') ? 0x2a0e00 : 0;
      for (const m of d.rig.mats) m.emissive.setHex(col);
      if (d.flashT > 0.05 && d.hitT < -0.6 && !frozen) { d.hitT = 0.45; playClip(d.rig, 'hit_chest', true, 0.45, true); }
      if (!frozen) { if (d.anim > 0) playClip(d.rig, 'punch_cross', true, 0.5); else if (d.hitT <= 0) playClip(d.rig, mv > 0.5 ? 'run' : 'idle'); d.rig.mixer.update(dt * Math.max(0.3, slow)); }
    }
    // props
    for (const p of [...props]) {
      if (p.dead || p.held || p.anchored) continue;
      const f = (isWater(p.position.x, p.position.z) ? -3 : ctx.world.floorHeight(p.position.x, p.position.z, p.position.y)) + p.half;
      if (!p.flying && p.position.y <= f + 0.01 && p.velocity.lengthSq() < 0.01) continue;
      p.velocity.y -= 20 * dt; p.position.addScaledVector(p.velocity, dt);
      if (p.flying) {
        p.object.rotation.x += dt * 5;
        const hit = ctx.entities.hostiles('player', p.position, p.radius + 0.3)[0];
        if (hit || p.position.y <= f || solidAt(p.position)) {
          if (hit && p.info) ctx.combat.damage(hit, { ...p.info, knockback: p.velocity.clone().multiplyScalar(0.3) });
          ctx.destruction.impact({ point: p.position.clone(), radius: 2, power: p.mass > 500 ? 12 : 3, type: 'physical', byPlayer: true });
          p.flying = false; p.velocity.multiplyScalar(0.2); p.object.rotation.x = 0;
        }
      }
      if (p.position.y <= f) { p.position.y = f; p.velocity.set(0, 0, 0); }
    }
    let n = 0; const q = new THREE.Quaternion(), s3 = V();
    for (const r of rubble) { r.t += dt; if (r.p.y > r.s * 0.5) { r.v.y -= 20 * dt; r.p.addScaledVector(r.v, dt); r.r.x += dt * 3; if (r.p.y < r.s * 0.5) r.p.y = r.s * 0.5; } M.compose(r.p, q.setFromEuler(r.r), s3.setScalar(r.s)); rubMesh.setMatrixAt(n++, M); }
    rubMesh.count = n; rubMesh.instanceMatrix.needsUpdate = true;

    // camera
    shakeA = Math.max(0, shakeA - dt * 1.8); fov *= Math.max(0, 1 - dt * 4);
    if (camOverride) camOverride(camera);
    else {
      const c = ctx.cam, tgt = player.position.clone().add(V(0, 1.7, 0)); const dir = V(-Math.sin(c.yaw) * Math.cos(c.pitch), Math.sin(c.pitch), -Math.cos(c.yaw) * Math.cos(c.pitch));
      const right = V(Math.cos(c.yaw), 0, -Math.sin(c.yaw)); tgt.addScaledVector(right, 0.8);
      camera.position.copy(tgt).addScaledVector(dir, -c.distance); camera.position.y = Math.max(0.3, camera.position.y); camera.lookAt(tgt.addScaledVector(dir, 10));
    }
    if (shakeA > 0) { camera.rotation.x += (Math.random() - 0.5) * shakeA * 0.04; camera.rotation.y += (Math.random() - 0.5) * shakeA * 0.04; }
    camera.fov = 50 + fov; camera.updateProjectionMatrix(); camera.updateMatrixWorld();
    env.update(ctx.time);
    pressed.clear(); released.clear();
  }
  function revive(d: Dummy) { d.alive = true; d.health = d.maxHealth; d.statuses.clear(); d.position.copy(d.home); d.velocity.set(0, 0, 0); d.object.visible = true; d.anim = 0; playClip(d.rig, 'idle'); d.held = false; d.team = 'monster'; }
  function resetWorld() {
    for (const b of buildings) { b.alive.fill(1); b.hp.fill(30); b.left = b.total; for (let i = 0; i < b.total; i++) b.mesh.setColorAt(i, new THREE.Color(1, 1, 1)); b.mesh.instanceColor!.needsUpdate = true; layout(b); }
    rubble.length = 0; held = null;
    for (const p of [...props]) { if (p.temp) { ctx.props.remove(p); continue; } p.dead = false; p.held = false; p.flying = false; p.health = p.maxHp; p.object.visible = true; p.position.copy(p.home); p.velocity.set(0, 0, 0); p.object.rotation.set(0, 0, 0); p.anchored = !!SPEC[p.kind]?.[5]; }
    player.statuses.clear(); player.health = player.maxHealth; player.energy = 100; player.flying = false;
  }
  function defaultDummies() { clearDummies(); [[0, -4], [-4, -8], [4, -9], [-1, -14], [6, -16], [-7, -15], [2, -21], [-22, -10], [-26, -16], [36, -6], [38, -12]].forEach(([x, z]) => spawnDummy(x, z)); spawnDummy(8, -30, { scale: 2.2 }); spawnDummy(-8, -26, { fly: true }); }

  return { ctx, R, player, keys, pressed, released, aim: aimOverride, dummies, props, buildings, stats, log, say, cfg, cds, active, ranks, owned,
    step, cast, release, loadout, reinstall, setLevel, spawnDummy, clearDummies, defaultDummies, revive, resetWorld, addProp, doMove, unlocked,
    setCam(f: typeof camOverride) { camOverride = f; }, get held() { return held; }, frame(dt: number) { R.update(dt * R.state.timeScale, dt); step(Math.max(1e-4, dt * R.state.timeScale)); } };
}
export type Sim = ReturnType<typeof createSim>;
