// Drives pack A inside the real engine. Load from the page with import('/dev/powers-a/engine-driver.ts').
import * as THREE from 'three';
import type { AbilityDef, Entity, PowerDef, PowerId } from '@/contracts';
import { pack } from '@/powers/a';
import { shared, type K } from '@/powers/a/core';
import { getFx } from '@/powers/a/fx/fx';
import { assetsReady } from '@/powers/a/fx/assets';
import { env } from '@/powers/a/fx/env';
import { restoreBuildings } from '@/powers/a/building';

const g = (window as any).__game, ctx = g.ctx, pw = ctx.powers, pl = ctx.player;
const fx = getFx(ctx), sh = shared(ctx);
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
g.step(10, 1 / 30, false);
document.getElementById('boot')?.remove();
const W = ctx.world, real = !!W.settle;
// The real city's start point, or the open promenade of the engine's stub world.
let origin = real ? W.startPoint.clone() : V(-60, 3, -95), yaw = real ? W.startYaw ?? 0 : -Math.PI / 2;
const floorAt = (p: THREE.Vector3) => p.setY(W.floorHeight(p.x, p.z, W.groundHeight(p.x, p.z) + 4));
const yawTo = (d: THREE.Vector3) => Math.atan2(-d.x, -d.z);
let aim: { e: Entity | null; p: THREE.Vector3 } | null = null;
let foes: Entity[] = [], dealt = 0;
const realAim = pl.aimPoint.bind(pl), realRay = pl.aimRay.bind(pl);
const aimPos = () => (aim!.e?.alive ? aim!.e.position.clone().setY(aim!.e.position.y + aim!.e.height * 0.55) : aim!.p.clone());
pl.aimPoint = (d?: number) => (aim ? { point: aimPos(), entity: aim.e?.alive ? aim.e : null, normal: V(0, 1, 0) } : realAim(d));
pl.aimRay = () => { if (!aim) return realRay(); const o = pl.position.clone().setY(pl.position.y + 1.2); return { origin: o, dir: aimPos().sub(o).normalize() }; };
ctx.events.on('entity:damaged', (ev: any) => { if (ev.target !== pl) dealt += ev.dealt; });

for (const s of pack.synergies) for (const id of s.powers) if (!pw.defs.has(id)) {
  const node = { id: `${id}.stub`, name: 'stub', description: '', branch: 'x', tier: 0, col: 0, maxRank: 40 };
  const def = { id, name: id, tagline: '', description: '', color: '#888', color2: '#aaa', damageType: 'energy', icon: '', branches: [], baseAbility: '', abilities: [], talents: [node], install() {} } as PowerDef;
  pw.defs.set(id, def); pw.nodes.set(node.id, { def, node });
}

function loadout(ids: PowerId[], pts: number | string[]) {
  const ranks: Record<string, number> = {};
  for (const id of ids) {
    const def: PowerDef = pw.defs.get(id);
    if (Array.isArray(pts) && def.talents.length > 1) { for (const t of pts) if (t.startsWith(id + '.')) ranks[t] = 1; continue; }
    let left = Array.isArray(pts) ? 10 : pts;
    for (const t of [...def.talents].sort((a, b) => (a.grants ? a.tier - 3 : a.tier) - (b.grants ? b.tier - 3 : b.tier))) { const n = Math.min(left, t.maxRank); if (n > 0) { ranks[t.id] = n; left -= n; } }
  }
  pw.silently(() => pw.restore({ owned: ids, ranks, slots: undefined }, 120));
}
const all = (): AbilityDef[] => [...pack.powers.flatMap((p) => p.abilities), ...pack.synergies.map((s) => s.ability!)];
const owners = (id: string): PowerId[] => pack.synergies.find((s) => s.ability?.id === id)?.powers ?? [id.split('.')[0] as PowerId];
const at = (x: number, y: number, z: number) => V(x, y, z).applyAxisAngle(V(0, 1, 0), yaw).add(origin);
const run = (sec: number) => { for (let i = 0; i < Math.round(sec * 30); i++) g.step(1, 1 / 30, false); };
const tap = (a: string, hold = 0.07) => { g.input.press(a); run(hold); g.input.release(a); run(0.04); };
const kit = (id: string) => pw.runtime(id)?.state.powersA as K;

function reset() {
  g.input.clear?.(); pw.stopAll(); pw.silently(() => pw.restore({ owned: [], ranks: {}, slots: undefined }, 0));
  ctx.kit.drop?.(); ctx.monsters.despawn(); fx.clear(); restoreBuildings(ctx); ctx.cam.setCinematic(null); sh.flying = false;
  pl.teleport(origin); pl.statuses.clear(); ctx.cam.yaw = pl.yaw = yaw; ctx.cam.pitch = -0.1; g.rig.snap();
  g.render.pipeline.cut(); foes = []; aim = null; dealt = 0; run(0.1);
}
function foe(x: number, z: number, hp = 1e9): Entity {
  const e = ctx.monsters.spawn('brute', real ? floorAt(at(x, 0, z)) : at(x, 0, z), { level: ctx.game.state.level }); e.maxHealth = e.health = hp; foes.push(e); return e;
}
function crowd(d = 14, n = 6, spread = 5) {
  for (let i = 0; i < n; i++) { const a = i * 2.4, r = i ? spread * (0.5 + 0.5 * ((i * 0.37) % 1)) : 0; foe(Math.cos(a) * r, -d + Math.sin(a) * r); }
  aim = { e: foes[0], p: foes[0].position.clone() };
}
function cam(p: number[], t: number[], fov = 58) {
  const P = at(p[0], p[1], p[2]), T = at(t[0], t[1], t[2]);
  ctx.cam.setCinematic((_: number, c: THREE.PerspectiveCamera) => { c.position.copy(P); c.lookAt(T); if (c.fov !== fov) { c.fov = fov; c.updateProjectionMatrix(); } });
}
function cast(id: string) {
  pw.resetCooldowns(); pl.energy = pl.maxEnergy;
  const slot = pw.slotOf(id) ?? 'slot6'; if (!pw.slotOf(id)) pw.equip(slot, id);
  tap(slot);
}
const grab = () => { g.step(1, 1 / 30, true); return g.render.renderer.domElement.toDataURL('image/jpeg', 0.92); };

const STAGE: Record<string, [number, number, number[], number[]]> = {
  'strength.slam': [6, 0.6, [-9, 4, 9], [0, 1.5, -2]], 'strength.clap': [12, 0.45, [-7, 3, 6], [0, 1.5, -10]],
  'strength.charge': [14, 0.7, [-12, 4, 4], [0, 1.5, -18]], 'strength.rampage': [10, 0.8, [-16, 8, 16], [0, 3, 0]],
  'flight.flyby': [16, 0.3, [-10, 4, 6], [0, 2, -14]], 'flight.dive': [20, 1.0, [-14, 7, 6], [0, 3, -18]],
  'flight.cyclone': [20, 2.2, [-14, 8, 6], [0, 8, -20]], 'flight.hypersonic': [20, 1.0, [-16, 10, 8], [0, 4, -20]],
  'syn.meteorDive': [25, 1.7, [-20, 12, 12], [0, 4, -25]], 'syn.magmaFists': [5, 0.5, [-9, 4, 9], [0, 2, 0]],
  'syn.titanForm': [8, 3, [-12, 6, 12], [0, 3, 0]], 'syn.stormRider': [15, 0.5, [-16, 6, 20], [0, 14, -10]],
  'syn.blizzardFront': [25, 0.6, [-14, 8, 6], [0, 3, -30]], 'syn.gammaColossus': [8, 0.6, [-14, 6, 14], [0, 3, 0]],
  'syn.starfall': [30, 1.3, [-16, 10, 14], [0, 10, -25]], 'syn.supernova': [40, 2.6, [-25, 20, 30], [0, 12, -40]],
};
function stage(id: string, pts = 16) {
  reset(); const o = owners(id); loadout(o, Math.min(pts, Math.floor(60 / o.length)));
  const [d, when, c, t] = STAGE[id]; crowd(d); cam(c, t); run(0.2); cast(id); return when;
}
function shoot(id: string, when?: number, pts?: number) { const w = stage(id, pts); run(when ?? w); g.step(2, 1 / 30, true); return grab(); }
function exercise(id: string) { stage(id, 40); run(10); return { id, dealt: Math.round(dealt), lock: sh.moveLock, carried: sh.carried.size }; }

/** Base-kit interactions that depend on the real engine's behaviour. */
function checks() {
  const out: Record<string, unknown> = {};
  const fresh = (ids: PowerId[], t: string[]) => { reset(); loadout(ids, t); sh.fired.clear(); run(0.1); };
  fresh(['strength'], ['strength.leap', 'strength.craterMaker']);
  tap('jump', 0.4); run(0.3); out.leapHeight = +(pl.position.y - origin.y).toFixed(1); run(4); out.leapLanded = sh.fired.has('strength.craterMaker');
  fresh(['strength'], ['strength.carToss', 'strength.ripSlab', 'strength.bowling', 'strength.clubSwing']);
  for (const p of ctx.props.query(pl.position, 12)) ctx.props.remove(p);
  tap('interact'); run(0.4); out.slabHeld = !!ctx.kit.held();
  foe(0, -3); foe(0, -15); aim = { e: foes[1], p: foes[1].position }; tap('interact'); run(2);
  out.club = sh.fired.has('strength.clubSwing'); out.bowling = sh.fired.has('strength.bowling');
  fresh(['strength'], ['strength.carToss', 'strength.ripSlab', 'strength.blockToss']);
  for (const p of ctx.props.query(pl.position, 12)) ctx.props.remove(p);
  tap('interact'); run(1); out.hauling = !!kit('strength').s.hauling; aim = { e: null, p: at(0, 0, -30) }; foe(0, -30); tap('primary'); run(2.5); out.blockDealt = Math.round(dealt);
  fresh(['strength'], ['strength.haymaker', 'strength.uppercut', 'strength.lunge', 'strength.catch', 'strength.ironSkin']);
  foe(0, -2); for (let i = 0; i < 5; i++) { foes[0].position.copy(at(0, 0, -2)); foes[0].velocity.set(0, 0, 0); ctx.kit.perform('melee'); run(0.45); }
  out.combo = ['haymaker', 'uppercut'].map((n) => sh.fired.has('strength.' + n));
  ctx.monsters.despawn(); foes = []; run(1); const far = foe(0, -16); aim = { e: far, p: far.position }; ctx.kit.perform('melee'); run(1); out.lunge = sh.fired.has('strength.lunge');
  pl.invulnerable = false; pl.iframes = 0; ctx.combat.damage(pl, { amount: 5, type: 'physical', source: far, tags: ['projectile'] }); out.catch = sh.fired.has('strength.catch');
  fresh(['strength'], ['strength.carToss', 'strength.fastball']);
  const v = foe(0, -2); v.mass = 100; tap('interact'); run(0.4); out.foeHeld = ctx.kit.held() === v; aim = { e: null, p: at(0, 0, -20) }; dealt = 0; tap('interact'); run(2); out.foeThrown = Math.round(dealt);

  fresh(['flight'], ['flight.evasion', 'flight.interceptor', 'flight.airlift', 'flight.dive']);
  tap('jump'); run(0.15); tap('jump'); run(0.6); out.flying = pl.flying;
  loadout(['flight'], ['flight.evasion', 'flight.interceptor', 'flight.airlift', 'flight.dive', 'flight.ram']); run(0.2); out.flyingAfterRelearn = pl.flying;
  pl.position.y = origin.y + 12; const t2 = foe(0, -10); aim = { e: t2, p: t2.position }; ctx.kit.perform('melee'); run(0.8); out.airMelee = Math.round(dealt);
  pl.position.y = origin.y + 12; t2.mass = 100; tap('interact'); run(1); out.airlift = ctx.kit.held() === t2; ctx.kit.drop?.();
  const t3 = foe(10, -30); aim = { e: t3, p: t3.position }; tap('dodge'); run(1); out.intercept = sh.fired.has('flight.interceptor');
  tap('jump'); tap('jump'); run(3); out.landed = !pl.flying && pl.onGround;
  pl.invulnerable = true;
  return out;
}

// ---------- real city ----------
/** Move the stage to a point, facing `toward`, and let the world and traffic fill in. */
function go(x: number, z: number, tx: number, tz: number) {
  origin = floorAt(V(x, 0, z)); yaw = yawTo(V(tx - x, 0, tz - z));
  reset(); W.settle?.(origin); run(1.5);
  return origin.toArray();
}
/** Find a long clear run along a street near (x, z), preferring tall surroundings. */
function street(x: number, z: number, h = 3, r = 250, minW = 8) {
  let best: any = null, bs = -1;
  for (const road of W.roadsNear(V(x, 0, z), r)) {
    if ((road.kind !== 'major' && road.kind !== 'street') || road.width < minW) continue;
    const P = road.points;
    for (let i = 0; i + 1 < P.length; i += 3) for (const sg of [1, -1]) {
      const a = P[i], d = P[i + 1].clone().sub(a).setY(0).normalize().multiplyScalar(sg), o = a.clone().setY(a.y + h);
      const hit = W.raycast(o, d, 600), len = hit ? hit.dist : 600;
      if (len < 150) continue;
      let tall = 0; const side = V(-d.z, 0, d.x);
      for (let k = 20; k < Math.min(len, 300); k += 40) for (const s of [1, -1]) { const q = o.clone().addScaledVector(d, k); const w = W.raycast(q, side.clone().multiplyScalar(s), 40); if (w) { const b = W.buildings.at(w.point.x + side.x * s * 2, w.point.z + side.z * s * 2); if (b) tall += Math.min(200, b.topY - b.baseY); } }
      const sc = tall + len * 0.5 + road.width * 10;
      if (sc > bs) { bs = sc; best = { x: a.x, z: a.z, tx: a.x + d.x * 100, tz: a.z + d.z * 100, len, tall, w: road.width }; }
    }
  }
  return best;
}
/** Light the stage from a compass offset relative to its forward direction. */
function sun(elev: number, rel = 120) {
  g.render.setTimeOfDay(12 + (90 - elev) / 13);
  const d = V(-Math.sin(yaw), 0, -Math.cos(yaw)), bearing = (Math.atan2(d.x, -d.z) * 180) / Math.PI;
  g.render.aimSun(bearing + rel);
}
const aimW = (p: THREE.Vector3 | null, e: Entity | null = null) => { aim = p || e ? { e, p: (p ?? e!.position).clone() } : null; };
const camW = (P: THREE.Vector3, T: THREE.Vector3, fov = 58) => ctx.cam.setCinematic((_: number, c: THREE.PerspectiveCamera) => { c.position.copy(P); c.lookAt(T); if (c.fov !== fov) { c.fov = fov; c.updateProjectionMatrix(); } });
const inside = (p: THREE.Vector3) => { const b = W.buildings.at(p.x, p.z); return !!b && p.y < b.topY - 1 && W.floorHeight(p.x, p.z, 1e4) > p.y + 1; };
const fresh = (ids: PowerId[], t: string[]) => { reset(); loadout(ids, t); sh.fired.clear(); run(0.1); };
const hold = (keys: string[], sec: number, each?: () => void) => { for (const k of keys) g.input.press(k); for (let i = 0; i < sec * 30; i++) { g.step(1, 1 / 30, false); each?.(); } for (const k of keys) g.input.release(k); };
const takeoff = (h: number) => { tap('jump'); run(0.15); tap('jump'); run(0.5); pl.position.y = origin.y + h; pl.velocity.set(0, 0, 0); run(0.2); };
const fwdW = () => V(-Math.sin(yaw), 0, -Math.cos(yaw));
const cars = (r = 80) => ctx.props.query(pl.position, r).filter((p: any) => p.kind === 'car' && !p.held);

/** Stand beside the nearest real car, facing along the street. */
function besideCar() {
  const c = cars(120)[0]; if (!c) return null;
  const f = fwdW(), side = V(-f.z, 0, f.x); if (side.dot(origin.clone().sub(c.position)) < 0) side.negate();
  const p = floorAt(c.position.clone().addScaledVector(side, 2.2)); W.collide(p, 0.5, 1.8);
  pl.teleport(p); run(0.1); aimW(c.position); pl.yaw = yawTo(c.position.clone().sub(p));
  return c;
}
/** Find a spot on the sidewalk in front of a building of the given size. */
function facade(minA: number, maxA: number, minH: number, maxH: number, r = 400) {
  for (const b of W.buildings.near(origin, r)) {
    const F = b.footprint as [number, number][], H = b.topY - b.baseY; let A = 0;
    F.forEach((p, i) => { const q = F[(i + 1) % F.length]; A += p[0] * q[1] - q[0] * p[1]; }); A = Math.abs(A) / 2;
    if (A < minA || A > maxA || H < minH || H > maxH || b.tiers || b.minY > b.baseY + 1) continue;
    for (let i = 0; i < F.length; i++) {
      if (b.edges && b.edges[i] !== 'street' && b.edges[i] !== 'shop') continue;
      const p = F[i], q = F[(i + 1) % F.length], L = Math.hypot(q[0] - p[0], q[1] - p[1]); if (L < 8) continue;
      const n = V(-(q[1] - p[1]) / L, 0, (q[0] - p[0]) / L), m = V((p[0] + q[0]) / 2, 0, (p[1] + q[1]) / 2), s = floorAt(m.clone().addScaledVector(n, 5));
      if (inside(s) || W.isWater(s.x, s.z) || W.raycast(s.clone().setY(s.y + 2), n, 14)) continue;
      return { id: b.id, s, m, n, A, H, style: b.style };
    }
  }
  return null;
}
function faceBuilding(f: any) { go(f.s.x, f.s.z, f.m.x, f.m.z); ctx.city.clear?.(origin, 12); }

function cityChecks() {
  const out: Record<string, any> = {}, home = origin.clone(), hy = yaw;
  const back = () => { origin = home.clone(); yaw = hy; };
  // flight down a canyon between towers
  fresh(['flight'], ['flight.ram', 'flight.burstStart', 'flight.supersonic']);
  takeoff(40); aimW(at(0, 41.2, -2000));
  let top = 0, bad = 0; const p0 = pl.position.clone();
  hold(['forward', 'sprint'], 3, () => { top = Math.max(top, pl.velocity.length()); if (inside(pl.position)) bad++; aimW(pl.position.clone().addScaledVector(fwdW(), 500).setY(origin.y + 41.2)); });
  out.flight = { dist: Math.round(p0.distanceTo(pl.position)), top: Math.round(top), insideFrames: bad, flying: pl.flying };
  // straight at a tower
  const wallDir = () => { let best: any = null; for (let i = 0; i < 16; i++) { const d = V(Math.cos(i * 0.3927), 0, Math.sin(i * 0.3927)); const h = W.raycast(pl.position.clone().setY(pl.position.y + 1), d, 200); if (h?.object?.buildingId !== undefined && h.dist > 25 && (!best || h.dist > best.dist)) best = { d, dist: h.dist }; } return best; };
  fresh(['flight'], ['flight.ram', 'flight.burstStart', 'flight.supersonic']); takeoff(25);
  let wd = wallDir(); bad = 0;
  if (wd) { hold(['forward', 'sprint'], 3, () => { aimW(pl.position.clone().addScaledVector(wd.d, 100).setY(pl.position.y + 1.2)); if (inside(pl.position)) bad++; }); out.wall = { insideFrames: bad, flying: pl.flying }; }
  fresh(['flight'], ['flight.ram', 'flight.burstStart', 'flight.supersonic', 'flight.drill']); takeoff(15);
  wd = wallDir(); let bored = 0;
  if (wd) { pl.velocity.copy(wd.d).multiplyScalar(80); hold(['forward', 'sprint'], 2.5, () => { aimW(pl.position.clone().addScaledVector(wd.d, 100).setY(pl.position.y + 1.2)); if (inside(pl.position)) bored++; }); g.input.clear(); run(1); out.drill = { fired: sh.fired.has('flight.drill'), framesInside: bored, endedInside: inside(pl.position) }; }
  // landing on a roof
  const roof = W.buildings.near(origin, 200).find((b: any) => !b.tiers && b.topY - b.baseY > 15 && b.topY - b.baseY < 60);
  if (roof) { fresh(['flight'], []); takeoff(10); const c = roof.footprint.reduce((a: any, p: any) => [a[0] + p[0] / roof.footprint.length, a[1] + p[1] / roof.footprint.length], [0, 0]); pl.position.set(c[0], roof.topY + 6, c[1]); hold(['descend'], 1.5); run(0.5); out.roofLanding = !pl.flying && Math.abs(pl.position.y - roof.topY) < 1.5; }

  // real cars
  fresh(['strength'], ['strength.carToss', 'strength.ripSlab', 'strength.bowling']);
  let c = besideCar();
  if (c) {
    const mass = Math.round(c.mass); tap('interact'); run(0.6); const h = ctx.kit.held();
    const t = floorAt(pl.position.clone().addScaledVector(fwdW(), 30));
    for (const o of ctx.props.query(pl.position.clone().lerp(t, 0.5), 20)) if (o !== h) ctx.props.remove(o);
    const e = ctx.monsters.spawn('brute', t, { level: ctx.game.state.level }); e.maxHealth = e.health = 1e9;
    aimW(null, e); const from = (h ?? c).position.clone(); tap('interact'); let far = 0;
    for (let i = 0; i < 60; i++) { g.step(1, 1 / 30, false); if (h) far = Math.max(far, h.position.distanceTo(from)); }
    out.car = { kind: h?.kind, mass, thrown: Math.round(far), dealt: Math.round(dealt), bowling: sh.fired.has('strength.bowling') };
  } else out.car = 'none';
  fresh(['strength'], ['strength.carToss', 'strength.punt']); c = besideCar();
  if (c) { const from = c.position.clone(); ctx.kit.perform('melee'); run(1); out.punt = Math.round(c.position.distanceTo(from)); }
  ctx.city.clear?.(origin, 60); run(1);
  fresh(['flight'], ['flight.dive', 'flight.airlift']); c = besideCar();
  if (c) { kit('flight').s.flight.takeoff(); pl.position.y += 15; run(0.3); aimW(c.position); tap('interact'); run(1.2); const h = ctx.kit.held(); out.airlift = { kind: h?.kind, alt: Math.round(pl.position.y - origin.y) }; ctx.kit.drop?.(); }
  fresh(['flight'], ['flight.cyclone']);
  { const near = cars(100); if (near[0]) { aimW(near[0].position); const y0 = near[0].position.y; cast('flight.cyclone'); let up = 0; for (let i = 0; i < 75; i++) { g.step(1, 1 / 30, false); up = Math.max(up, near[0].position.y - y0); } out.cycloneLift = Math.round(up); } }
  fresh(['strength'], ['strength.leap', 'strength.wallKick', 'strength.craterMaker']);
  tap('jump', 0.7); run(5); out.leap = { landed: pl.onGround && sh.fired.has('strength.craterMaker'), falseKick: sh.fired.has('strength.wallKick') };

  // buildings
  out.buildings = [];
  for (const [a, b, c1, d] of [[60, 200, 6, 14], [100, 350, 16, 40], [900, 5000, 20, 45]]) {
    back(); const f = facade(a, b, c1, d, 900); if (!f) { out.buildings.push('none'); continue; }
    faceBuilding(f); loadout(['strength'], ['strength.carToss', 'strength.ripSlab', 'strength.blockToss']); run(0.1);
    aimW(f.m.clone().setY(origin.y + 3)); const t0 = performance.now(); ctx.kit.perform('grabOrThrow'); const ms = Math.round(performance.now() - t0);
    run(1.2); const k = kit('strength'), held = fx.root.getObjectByName('powersA.section');
    const probe = f.m.clone().addScaledVector(f.n, -2); const gone = W.floorHeight(probe.x, probe.z, 1e4) < f.s.y + f.H - 3 || W.floorHeight(probe.x, probe.z, f.s.y + 6) < f.s.y + 2;
    const to = floorAt(pl.position.clone().addScaledVector(f.n, 14)); const e = ctx.monsters.spawn('brute', to, { level: ctx.game.state.level }); e.maxHealth = e.health = 1e9; aimW(null, e);
    tap('interact'); run(2.5);
    out.buildings.push({ style: f.style, A: Math.round(f.A), H: Math.round(f.H), ms, torn: k.s.section === f.id, held: !!held, opened: gone, dealt: Math.round(dealt), left: !!fx.root.getObjectByName('powersA.section') });
  }
  back(); reset();
  return out;
}

// ---------- showcase reel in the real city ----------
const SPOTS = { market: [764, -367, 835, -438], wide: [1117, -104, 1047, -175], canyon: [575.4, -455.1, 674.2, -470.6], fidi: [520, -796, 536, -697], cross: [1198.8, -523.6, 1127.3, -453.7] };
const spot = (k: keyof typeof SPOTS, elev = 28, rel = 150) => { const [x, z, tx, tz] = SPOTS[k]; go(x, z, tx, tz); sun(elev, rel); };
const PAINT = [0x8a1c1c, 0x1f3f6e, 0xc8c8c8, 0x2a2c30, 0x5a6a50, 0xb0a080];
let carN = 0;
function car(x: number, z: number, kind = ['sedan', 'suv', 'taxi', 'coupe', 'crossover', 'pickup'][carN % 6], turn = 0) {
  const m = ctx.props.models[kind], t = ctx.props.create(m);
  if (kind !== 'taxi' && kind !== 'police') t.look.tint.setHex(PAINT[carN % PAINT.length]); else if (m.vehicle.colors) t.look.tint.setHex(m.vehicle.colors[0]);
  carN++; const p = floorAt(at(x, 0, z)); t.place(p.x, p.y, p.z, yaw + turn); ctx.props.settle(t); return t;
}
const clearStage = (r = 40) => { for (const o of ctx.props.query(at(0, 0, -10), r)) if (o.mass > 500 || o.kind === 'hydrant' || o.model?.fx === 'explode' || o.position.distanceTo(origin) < 8) ctx.props.remove(o); ctx.city.debug?.crowd?.clear?.(origin, 60); ctx.city.debug?.fx?.clearEmitters?.(origin, 200); for (const o of [...(ctx.props.active ?? [])]) ctx.props.remove(o); };
const S = (...n: string[]) => n.map((x) => 'strength.' + x), F = (...n: string[]) => n.map((x) => 'flight.' + x);
const pad = S('haymaker', 'uppercut', 'cleave', 'ironSkin', 'lastStand', 'catch', 'fastball', 'craterMaker');
type Scene = { len: number; still: number; setup: () => (t: number, dt: number) => void };
const once = () => { const d = new Set<number>(); return (t: number, k: number, f: () => void) => { if (t >= k && !d.has(k)) { d.add(k); f(); } }; };
const fire = (id: string) => { pw.resetCooldowns(); pl.energy = pl.maxEnergy; const slot = pw.slotOf(id) ?? 'slot6'; if (!pw.slotOf(id)) pw.equip(slot, id); pw.trigger(slot); };
const lerp3 = (a: number[], b: number[], u: number) => a.map((v, i) => v + (b[i] - v) * u);
const REEL: Record<string, Scene> = {
  slam: { len: 2.6, still: 0.75, setup: () => {
    spot('market'); clearStage(); loadout(['strength'], [...pad, ...S('leap', 'slam')]);
    car(-4.5, -5); car(4.5, -7, 'taxi'); car(-5, 2, 'suv'); car(3, -16); const on = once();
    return (t) => { cam(lerp3([-4, 3.6, 12], [-3, 5, 14], t / 2.6), [0, 2.2, -3], 62); on(t, 0.15, () => fire('strength.slam')); };
  } },
  toss: { len: 2.8, still: 0.7, setup: () => {
    spot('wide'); clearStage(60); loadout(['strength'], [...pad, ...S('carToss', 'bowling')]);
    const c = car(2.6, -1, 'coupe'); car(-1.5, -30); car(2, -33); car(-4, -36); const on = once();
    aimW(c.position); pl.yaw = yawTo(c.position.clone().sub(pl.position));
    return (t) => {
      cam(lerp3([-4, 1.6, 5.5], [-4, 2.4, 4], t / 2.8), lerp3([0.5, 2, -4], [0, 1.5, -20], Math.min(1, Math.max(0, t - 1))), 60);
      on(t, 0.1, () => ctx.kit.perform('grabOrThrow'));
      on(t, 0.6, () => { aimW(at(0, 1, -31)); pl.yaw = yaw; });
      on(t, 1.1, () => ctx.kit.perform('grabOrThrow'));
    };
  } },
  clap: { len: 2.2, still: 0.6, setup: () => {
    spot('wide'); clearStage(60); loadout(['strength'], [...pad, ...S('clap')]);
    car(-3, -9); car(3, -12); car(0, -17); car(-5, -20); const on = once(); aimW(at(0, 1.2, -30));
    return (t) => { cam(lerp3([-5, 2.4, 7], [-4, 3, 5], t / 2.2), [0, 2, -12], 62); on(t, 0.1, () => fire('strength.clap')); };
  } },
  charge: { len: 2.4, still: 0.7, setup: () => {
    spot('wide'); clearStage(70); loadout(['strength'], [...pad, ...S('charge')]);
    for (let i = 0; i < 6; i++) car(i % 2 ? 1.8 : -1.8, -10 - i * 6);
    const on = once(); aimW(at(0, 1.2, -80));
    return (t) => { const z = -Math.min(40, t * 36); cam([-3, 5, z + 11], [0, 1.5, z - 8], 62); on(t, 0.05, () => fire('strength.charge')); };
  } },
  tear: { len: 4, still: 1.4, setup: () => {
    // a brick corner building; the corner lies to the right (+x) of the stage
    go(401.5, -653.5, 406.5, -654.5); sun(32, 150); clearStage(40);
    for (const o of ctx.props.query(at(8, 0, 8), 22)) ctx.props.remove(o);
    loadout(['strength'], [...pad, ...S('carToss', 'ripSlab', 'blockToss')]);
    aimW(at(0, 3, -10)); const on = once();
    car(-40, 6, undefined, 1.57); car(-46, 9, undefined, 1.57);
    return (t) => {
      const u = Math.min(1, Math.max(0, (t - 1.6) / 1.1)), e = u * u * (3 - 2 * u);
      cam(lerp3([16, 3, 9], [14, 6, 10], e), lerp3([0, 6.5, -1], [-34, 4, 7], e), 66);
      on(t, 0.15, () => ctx.kit.perform('grabOrThrow'));
      on(t, 1.8, () => { aimW(floorAt(at(-42, 0, 7))); ctx.kit.perform('grabOrThrow'); });
    };
  } },
  fly: { len: 3.2, still: 1.6, setup: () => {
    spot('canyon', 35, 140); loadout(['flight'], F('ram', 'burstStart', 'supersonic', 'wake', 'barrelRoll', 'evasion', 'interceptor', 'tailwind'));
    takeoff(45); const steer = () => aimW(pl.position.clone().addScaledVector(fwdW(), 400).setY(origin.y + 46.2));
    steer(); hold(['forward', 'sprint'], 0.5, steer); g.input.press('forward'); g.input.press('sprint');
    const r = V().crossVectors(fwdW(), V(0, 1, 0));
    return (t) => { steer(); const u = t / 3.2, P = pl.position.clone().addScaledVector(fwdW(), -3.6 - u * 1.2).addScaledVector(r, 1.6 - u * 2.8); P.y += 1.5 + u * 0.4; camW(P, pl.position.clone().addScaledVector(fwdW(), 20).setY(pl.position.y + 1), 68); };
  } },
  cyclone: { len: 3, still: 1.8, setup: () => {
    spot('wide'); clearStage(60); loadout(['flight'], F('flyby', 'cyclone', 'ram', 'dive', 'evasion', 'clothesline'));
    for (let i = 0; i < 5; i++) car(Math.cos(i * 1.26) * 5, -24 + Math.sin(i * 1.26) * 6, undefined, i);
    aimW(floorAt(at(0, 0, -24))); const on = once();
    return (t) => { cam(lerp3([-2, 4, 0], [1, 6, -2], t / 3), [0, 8, -24], 64); on(t, 0.05, () => fire('flight.cyclone')); };
  } },
  dive: { len: 2.4, still: 1.1, setup: () => {
    spot('market'); clearStage(60); loadout(['flight'], F('dive', 'ram', 'flyby', 'evasion', 'burstStart', 'clothesline'));
    car(-4, -22); car(4, -26); car(-2, -31); aimW(floorAt(at(0, 0, -25))); const on = once();
    return (t) => { cam(lerp3([-5, 3, -8], [-5, 4, -6], t / 2.4), [0, 5, -25], 66); on(t, 0.05, () => fire('flight.dive')); };
  } },
  // Staged for the cover still: the hero in the foreground with the street bursting ahead.
  cover: { len: 2, still: 0.55, setup: () => {
    spot('market', 30, 140); clearStage(60); loadout(['strength'], [...pad, ...S('leap', 'slam')]);
    car(-4, -11, 'coupe', 0.2); car(4.5, -13, 'taxi', -0.2); car(0.5, -17);
    const on = once(), k = kit('strength');
    return (t) => {
      cam([-2.6, 1.5, 4.2], [0.3, 2.6, -10], 62);
      on(t, 0.02, () => { k.play('slam', 1.2); const g = floorAt(at(0, 0, -11)); fx.quake(g, 11, k.pal, 0.6); k.scatter(g, 11, 14, 4); });
    };
  } },
  nova: { len: 4, still: 1.3, setup: () => {
    spot('cross', 22, 150); clearStage(80); loadout(['strength', 'flight', 'fire'], 12);
    for (let i = 0; i < 6; i++) car((i % 2 ? 5 : -5), -30 - i * 5);
    aimW(floorAt(at(0, 0, -45))); fire('syn.supernova');
    for (let i = 0; i < 150 && (i < 10 || pl.position.distanceTo(floorAt(at(0, 0, -45))) > 8); i++) g.step(1, 1 / 30, false);
    return (t) => { cam(lerp3([0, 9, 12], [1, 14, 18], t / 4), [0, 16 + t * 3, -45], 72); };
  } },
};
let reel: ((t: number, dt: number) => void) | null = null, reelT = 0;
const reelApi = {
  list: () => Object.fromEntries(Object.entries(REEL).map(([k, v]) => [k, [v.len, v.still]])),
  start: (k: string) => { carN = 0; reel = REEL[k].setup(); reelT = 0; reel(0, 0); g.render.pipeline.cut(); g.step(1, 1 / 60, true); g.step(1, 1 / 60, true); },
  step: (dt: number, draw = true, type = 'image/jpeg') => { reelT += dt; reel!(reelT, dt); g.step(1, dt, draw); return draw ? g.render.renderer.domElement.toDataURL(type, 0.93) : ''; },
  skip: (sec: number) => { for (let i = 0; i < Math.round(sec * 30); i++) { reelT += 1 / 30; reel!(reelT, 1 / 30); g.step(1, 1 / 30, false); } },
  still: (k: string, t?: number, type?: string) => { reelApi.start(k); reelApi.skip(t ?? REEL[k].still); g.step(1, 1 / 60, true); g.step(1, 1 / 60, true); return reelApi.step(1 / 60, true, type); },
};

(window as any).__a = { g, ctx, fx, env, sh, V, at, run, tap, kit, loadout, reset, foe, crowd, cam, cast, grab, stage, shoot, exercise, checks, go, street, sun, aimW, camW, hold, takeoff, fwdW, cars, besideCar, facade, faceBuilding, cityChecks, fresh, reel: reelApi, car, floorAt, W,
  ids: () => all().map((a) => a.id), setAim: (p: number[] | null) => { aim = p ? { e: null, p: at(p[0], p[1], p[2]) } : null; },
  setOrigin: (x: number, y: number, z: number, h = 0) => { origin = V(x, y, z); yaw = h; },
  ready: async () => { fx.phys.flip.warm(); for (let i = 0; i < 12; i++) fx.phys.cracks(origin, 1, 0.1); fx.phys.crater(origin, 2); fx.clear(); await assetsReady(); } };
