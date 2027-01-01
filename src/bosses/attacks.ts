import * as THREE from 'three';
import type { DamageType, Entity, StatusId } from '@/contracts';
import type { Act } from './anim';
import type { Attack, Boss, Gen } from './boss';
import { ELEM, pbr, PROPS, TEX, type Element } from './fx';

type St = [StatusId, number, number];
interface Base { id: string; name: string; dmg: number; type?: DamageType; el?: Element; wind?: number; cd?: number; min?: number; max?: number; phase?: number; weight?: number; status?: St; act?: Act; knock?: number; wreck?: number; role?: Attack['role']; snd?: string }
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const rnd = (a = 0, b = 1) => a + Math.random() * (b - a);
const el = (b: Boss, o: Base) => o.el ?? b.def.el;
const ty = (o: Base, d: DamageType = 'physical'): DamageType => o.type ?? d;
const mk = (o: Base, role: Attack['role'], max: number, cd: number, run: (b: Boss) => Gen): Attack => ({ id: o.id, name: o.name, role: o.role ?? role, min: o.min, max: o.max ?? max, cd: o.cd ?? cd, weight: o.weight, phase: o.phase, run });
const yawOf = (a: THREE.Vector3, c: THREE.Vector3) => Math.atan2(-(c.x - a.x), -(c.z - a.z));
const dirOf = (yaw: number) => V(-Math.sin(yaw), 0, -Math.cos(yaw));

/** Telegraph wind-up that tracks the target for the first part. */
function* windup(b: Boss, t: number, track = 0.6, each?: (k: number) => void): Gen {
  yield b.over(t, (k, dt) => { if (k < track && b.target) b.face(b.target.position, dt, 2); each?.(k); });
}
function segDist(p: THREE.Vector3, a: THREE.Vector3, c: THREE.Vector3) {
  const ab = V().subVectors(c, a), l = ab.lengthSq() || 1; const t = THREE.MathUtils.clamp(V().subVectors(p, a).dot(ab) / l, 0, 1); return ab.multiplyScalar(t).add(a).distanceTo(p);
}
const mid = (e: Entity) => e.position.clone().setY(e.position.y + e.height * 0.5);

// ---------- projectiles ----------
const geos: Record<string, THREE.BufferGeometry> = {}; const mats: Record<string, THREE.Material> = {};
export type Shot = 'rock' | 'glob' | 'fire' | 'spike' | 'orb' | 'car';
function shotMesh(kind: Shot, e: Element, r: number): THREE.Object3D {
  const E = ELEM[e]; let m: THREE.Object3D;
  if (kind === 'rock' || kind === 'car') {
    const P = kind === 'car' ? PROPS.barrier : PROPS.boulder; m = new THREE.Mesh(P.geo, P.mat); m.castShadow = true; m.scale.setScalar(kind === 'car' ? r * 1.5 : r); return m;
  } else if (kind === 'spike') {
    geos.spike ??= new THREE.ConeGeometry(0.25, 2.4, 7).rotateX(Math.PI / 2); mats.spike ??= pbr('keratin', { color: 0x8a7a68, roughness: 0.5 });
    m = new THREE.Mesh(geos.spike, mats.spike);
  } else if (kind === 'glob') {
    geos.glob ??= new THREE.IcosahedronGeometry(1, 3); mats['g' + e] ??= new THREE.MeshStandardMaterial({ color: new THREE.Color(E.smoke).multiplyScalar(0.6), roughness: 0.3, emissive: E.glow, emissiveIntensity: e === 'acid' ? 0.3 : 0.03, normalMap: TEX.flesh_n, normalScale: new THREE.Vector2(2, 2) });
    m = new THREE.Mesh(geos.glob, mats['g' + e]); m.scale.set(r * 0.45, r * 0.45, r * 0.9); return m;
  } else { m = new THREE.Group(); }
  m.scale.setScalar(r); return m;
}
function trail(b: Boss, kind: Shot, e: Element, p: THREE.Vector3, r: number) {
  const E = ELEM[e]; const v = V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(r);
  if (kind === 'fire' || kind === 'orb') { b.fx.glowPuff(p, v, r * 3, 0.3, E.glow, { size1: r * 1.2, glow: 0.7 }); if (Math.random() < 0.5) b.fx.puff(p, v, r * 1.5, 1.0, E.smoke, 0.4); }
  else if (kind === 'glob') { b.fx.puff(p, v, r * 1.4, 0.12, E.smoke, 0.8, { size1: r * 1.2, fadeIn: 0 }); if (Math.random() < 0.35) b.fx.puff(p, v, r, 0.6, E.smoke, 0.25, { size1: r * 2.4 }); }
  else if (Math.random() < 0.4) b.fx.puff(p, v, r * 1.2, 0.8, ELEM.dust.smoke, 0.3);
}
interface ShotO { kind: Shot; e: Element; r: number; speed: number; arc?: number; home?: number; splash: number; onHit: (p: THREE.Vector3, direct: Entity | null) => void }
/** Fire-and-forget projectile that outlives the attack. */
export function shoot(b: Boss, from: THREE.Vector3, to: THREE.Vector3, o: ShotO) {
  const m = shotMesh(o.kind, o.e, o.r); const p = from.clone(); m.position.copy(p); b.fx.root.add(m);
  const dist = from.distanceTo(to); const T = Math.max(0.25, dist / o.speed); const start = from.clone(); const end = to.clone();
  const vel = V().subVectors(to, from).normalize().multiplyScalar(o.speed); const tgt = b.target;
  let done = false;
  const finish = (direct: Entity | null) => { if (done) return; done = true; if (b.alive && !b.fx.clearing) o.onHit(p.clone(), direct); };
  b.fx.vis(o.home ? 5 : T, (k, dt, t) => {
    const prev = p.clone();
    if (o.home) {
      if (tgt?.alive && t < 3.5) { const want = mid(tgt).sub(p).normalize().multiplyScalar(o.speed); vel.lerp(want, Math.min(1, o.home * dt)).setLength(o.speed); }
      p.addScaledVector(vel, dt);
      if (p.y < b.floor(p.x, p.z)) { finish(null); return false; }
    } else { p.lerpVectors(start, end, k); p.y += Math.sin(k * Math.PI) * (o.arc ?? 0) * dist; }
    m.position.copy(p);
    if (o.kind === 'rock' || o.kind === 'car') { m.rotation.x += dt * 5; m.rotation.z += dt * 3; } else if (prev.distanceToSquared(p) > 1e-6) m.lookAt(V().subVectors(p, prev).add(p));
    trail(b, o.kind, o.e, p, o.r);
    if (o.home || !o.arc) for (const h of b.hostiles(p, o.r + 3)) if (segDist(mid(h), prev, p) < o.r + h.radius + 0.6) { finish(h); return false; }
  }, () => { m.removeFromParent(); if (!o.home) finish(null); });
}

// ---------- lingering hazards ----------
export function pool(b: Boss, c: THREE.Vector3, r: number, dur: number, dps: number, type: DamageType, e: Element, status?: St) {
  const E = ELEM[e]; const o = b.onGround(c); if (E.hot) b.fx.decal(o, r * 1.2, 1, E.glow, 1, dur); else b.fx.decal(o, r, 3, E.smoke, 0.1, dur); let tick = 0, acc = 0; const g0 = b.floor(o.x, o.z);
  b.fx.run(dur, (_k, dt) => {
    if (!b.alive) return false;
    acc += dt * 14 * b.fx.k;
    while (acc > 1) {
      acc--; const a = rnd(0, 6.28), d = Math.sqrt(Math.random()) * r * 0.85; const p = V(o.x + Math.cos(a) * d, 0, o.z + Math.sin(a) * d); const gy = o.y + (b.floor(p.x, p.z) - g0); p.y = gy + r * 0.1;
      if (e === 'fire') { if (Math.random() < 0.4) b.fx.flame.emit({ p: p.setY(gy), size: r * 0.9, size1: r * 0.8, life: 1.6, spin: 0, rot: 0, f0: 0, f1: 40, fadeIn: 0.25, color: 0xffb080, glow: 1.2 }); }
      else if (E.hot) b.fx.glowPuff(p, V(0, r * 0.5, 0), r * 0.4, 1, E.glow, { glow: 0.8 });
      if (Math.random() < 0.5) b.fx.puff(p, V(rnd(-0.5, 0.5), r * 0.5, rnd(-0.5, 0.5)), r * 0.35, 1.8, E.smoke, 0.35, { floor: gy });
    }
    tick -= dt; if (tick <= 0) { tick = 0.5; for (const h of b.hostiles(o, r + 2)) if (Math.hypot(h.position.x - o.x, h.position.z - o.z) < r && h.position.y - (o.y + b.floor(h.position.x, h.position.z) - g0) < 3) b.hurt(h, dps * 0.5, type, { status, tags: ['dot', 'aoe'] }); }
  });
}

// ================= attacks =================

/** Frontal cleave. */
export const cleave = (o: Base & { reach: number; arc?: number; hits?: number }) => mk(o, 'melee', o.reach * 0.8, 3, function* (b) {
  const n = o.hits ?? 1, arc = o.arc ?? 1.0, R = b.radius + o.reach;
  for (let i = 0; i < n; i++) {
    const w = (o.wind ?? 0.7) * (i ? 0.7 : 1) / b.speedMul; const act = o.act ?? (i % 2 ? 'swipeL' : 'swipe');
    b.act(act, w, 0.1, 0.45);
    const tg = b.own(b.fx.telegraph('cone', b.onGround(b.position), R, { yaw: b.yaw, arc, color: b.tele }));
    // follow-up swings step in after a target that was knocked away
    yield b.over(w, (k, dt) => { if (k < 0.65 && b.target) { b.face(b.target.position, dt, 2.5); if (i && b.surfDist > o.reach * 0.4) b.position.addScaledVector(b.fwd(), Math.min(b.surfDist, b.def.speed * 3 * dt)); } tg.set(k); tg.move(b.onGround(b.position), b.yaw); }); tg.end();
    const f = b.fwd(); b.sound(o.snd ?? (act === 'bite' ? 'monster.bite' : 'monster.claw'), b.position, 1.2);
    for (const h of b.hostiles(b.position, R + 2)) {
      const d = V(h.position.x - b.position.x, 0, h.position.z - b.position.z); const l = d.length();
      if (l - h.radius < R && (l < b.radius || d.normalize().angleTo(f) < arc + 0.1) && h.position.y - b.position.y < b.H * 0.8) b.hurt(h, o.dmg, ty(o), { knock: i < n - 1 ? 4 : o.knock ?? 18, lift: i < n - 1 ? 2 : 6, status: o.status, tags: ['melee'] });
    }
    for (let j = 0; j < 7; j++) { const a = b.yaw + (j / 6 - 0.5) * arc * 2 * (i % 2 ? -1 : 1); const p = b.onGround(b.position.clone().addScaledVector(dirOf(a), R * 0.75)); b.fx.after(j * 0.02, () => { b.fx.dust(p, Math.max(1.5, o.reach * 0.3), 3); if (ELEM[el(b, o)].hot) b.fx.glowPuff(p.setY(p.y + 1), V(0, 2, 0), o.reach * 0.4, 0.4, ELEM[el(b, o)].glow); }); }
    b.wreck(b.ahead(R * 0.7).setY(b.position.y + b.H * 0.25), o.reach * 0.7, o.wreck ?? 0.6, ty(o), f);
    b.fx.shake(b.position, 0.3, 0.3, 40 + b.H * 3);
    yield 0.25;
  }
  yield 0.45;
});

/** Overhead slam at a point in front, optionally with a travelling shockwave. */
export const slam = (o: Base & { r: number; wave?: number; at?: 'front' | 'self' | 'target'; pool?: number }) => mk(o, o.at === 'self' ? 'aoe' : 'melee', o.at === 'self' ? o.r : o.r * 1.6, 6, function* (b) {
  const w = (o.wind ?? 1.0) / b.speedMul; b.act(o.act ?? 'slam', w, 0.45, 0.8);
  const spot = () => o.at === 'self' ? b.onGround(b.position) : o.at === 'target' ? b.onGround(b.tpos()) : b.ahead(b.radius + o.r * 0.6);
  let c = spot(); const tg = b.own(b.fx.telegraph('circle', c, o.r, { color: b.tele }));
  yield* windup(b, w, 0.6, (k) => { if (k < 0.6) { c = spot(); tg.move(c); } tg.set(k); }); tg.end();
  b.sound(o.snd ?? 'boss.slam', c, 1.5); b.sound('impact.huge', c, 1); b.fx.impact(c, o.r, el(b, o), 1.5);
  if (b.ctx.camera.position.distanceTo(c) < o.r * 6) { b.ctx.render.fx.hitStop(0.06); b.ctx.cam.fovKick(4, 0.4); }
  b.blast(c, o.r, o.dmg, ty(o), { knock: o.knock ?? 20, lift: 12, status: o.status, wreck: o.wreck ?? 1.2 });
  b.ctx.destruction.debris(c, 'concrete', 20, 20);
  if (o.wave) shockwave(b, c, o.r, o.wave, o.dmg * 0.5, ty(o), el(b, o));
  if (o.pool) pool(b, c, o.r * 0.8, o.pool, o.dmg * 0.25, ty(o), el(b, o), o.status);
  yield 0.9;
});

/** Expanding ground ring; jump over it. */
export function shockwave(b: Boss, c: THREE.Vector3, r0: number, r1: number, dmg: number, type: DamageType, e: Element, speed = 28) {
  const dur = (r1 - r0) / speed; const hit = new Set<Entity>(); const o = c.clone(); let last = r0;
  b.fx.ringWave(o, r0, r1, dur, e);
  b.fx.run(dur, (k) => {
    if (!b.alive) return false; const r = r0 + (r1 - r0) * k;
    for (const h of b.hostiles(o, r + 3)) {
      const d = Math.hypot(h.position.x - o.x, h.position.z - o.z);
      if (!hit.has(h) && d > last - 2 && d < r + 1.5 && h.position.y - b.floor(h.position.x, h.position.z) < 2.2) { hit.add(h); b.hurt(h, dmg, type, { from: o, knock: 14, lift: 10, tags: ['aoe'] }); }
    }
    last = r;
  });
}

/** Several shockwaves in rhythm. */
export const quake = (o: Base & { r: number; n?: number }) => mk(o, 'aoe', o.r * 0.6, 14, function* (b) {
  const w = o.wind ?? 1.1; const c = b.onGround(b.position);
  const tg = b.own(b.fx.telegraph('circle', c, o.r, { color: b.tele })); b.act('stomp', w, 0.2, 0.3);
  yield* windup(b, w, 0, (k) => tg.set(k)); tg.end();
  for (let i = 0; i < (o.n ?? 3); i++) {
    if (i) { b.act(i % 2 ? 'slam' : 'stomp', 0.6, 0.2, 0.3); yield 0.6; }
    b.sound('earth.quake', c, 1.3); b.fx.impact(c, b.radius * 1.4, el(b, o), 1.2);
    b.blast(c, b.radius * 1.5, o.dmg, ty(o), { knock: 20, lift: 14, wreck: 1.3, status: o.status });
    shockwave(b, c, b.radius, o.r, o.dmg * 0.55, ty(o), el(b, o), 30 + b.H * 0.5);
    yield 0.5;
  }
  yield 0.6;
});

/** Rush along a line. */
export const charge = (o: Base & { len: number; speed?: number; n?: number; width?: number }) => mk({ min: 12, ...o }, 'gap', o.len, 8, function* (b) {
  for (let i = 0; i < (o.n ?? 1); i++) {
    const w = (o.wind ?? 0.9) * (i ? 0.6 : 1); const width = o.width ?? b.radius * 2 + 2;
    b.act('charge', w, 0.1, 0.1);
    const tg = b.own(b.fx.telegraph('line', b.onGround(b.position), o.len, { yaw: b.yaw, width, color: b.tele }));
    yield b.over(w, (k, dt) => { if (k < 0.7) b.face(b.tpos(0.3), dt, 4); tg.set(k); tg.move(b.onGround(b.position), b.yaw); }); tg.end();
    const f = b.fwd(); const sp = o.speed ?? 45; const len = Math.min(o.len, b.distTo(b.tpos()) + o.len * 0.3); const hit = new Set<Entity>();
    b.act('charge', 0.05, len / sp, 0.3); b.noCollide = true; b.sound('whoosh.large', b.position, 1.5); let acc = 0;
    yield b.over(len / sp, (_k, dt) => {
      b.position.addScaledVector(f, sp * dt); acc += dt;
      for (const h of b.hostiles(b.position, width)) if (!hit.has(h) && b.distTo(h.position) < width / 2 + h.radius && h.position.y - b.position.y < b.H) { hit.add(h); b.hurt(h, o.dmg, ty(o, 'kinetic'), { knock: o.knock ?? 30, lift: 14, status: o.status, from: b.position.clone().addScaledVector(f, -b.radius) }); }
      if (acc > 0.08) { acc = 0; const g = b.onGround(b.position); b.fx.dust(g, b.radius, 3); b.wreck(b.ahead(b.radius).setY(g.y + b.H * 0.3), b.radius + 2, o.wreck ?? 1, 'kinetic', f); if (ELEM[el(b, o)].hot) b.fx.glowPuff(g.setY(g.y + 1), V(0, 3, 0), b.radius, 0.6, ELEM[el(b, o)].glow); }
    });
    b.noCollide = false; b.fx.impact(b.ahead(b.radius), b.radius, el(b, o));
  }
  yield 0.8;
});

/** Leap onto the target (also plucks fliers out of the air when `air`). */
export const leap = (o: Base & { r: number; range: number; air?: boolean; wave?: number }) => mk({ min: o.air ? 0 : 15, ...o }, o.air ? 'antiAir' : 'gap', o.range, 9, function* (b) {
  const w = o.wind ?? 0.7; b.act('leap', w, 1.0, 0.4);
  let dest = b.onGround(b.tpos(0.4)); const tg = b.own(b.fx.telegraph('circle', dest, o.r, { color: b.tele }));
  yield* windup(b, w, 0.8, (k) => { if (k < 0.7) { dest = b.onGround(b.tpos(0.4)); tg.move(dest); } tg.set(k * 0.5); });
  const from = b.position.clone(); const apex = o.air ? Math.max(b.targetAlt, 8) : Math.max(8, from.distanceTo(dest) * 0.35);
  const peak = b.tpos(0.3); if (o.air) { dest = b.onGround(peak.clone().addScaledVector(peak.clone().sub(from).setY(0).normalize(), 6)); tg.move(dest); }
  const T = THREE.MathUtils.clamp(from.distanceTo(dest) / 60, 0.6, 1.3); b.moveLock = true; b.noCollide = true; b.fx.dust(b.onGround(from), b.radius * 1.5, 12); b.sound('whoosh.large', from, 1.4);
  let caught = false;
  yield b.over(T, (k) => {
    if (o.air) { // pass through the flier at the apex
      if (k < 0.5 && b.target && !caught) peak.lerp(b.tpos(0.1), 0.15);
      const top = peak.clone(); top.y -= b.H * 0.5;
      if (k < 0.5) b.position.lerpVectors(from, top, Math.sin(k * Math.PI)); else { const u = (k - 0.5) * 2; b.position.lerpVectors(top, dest, u); b.position.y = top.y + (dest.y - top.y) * u * u; }
    } else { b.position.lerpVectors(from, dest, k); b.position.y += 4 * apex * k * (1 - k); }
    tg.set(0.5 + k * 0.5);
    if (o.air && !caught && b.target && mid(b.target).distanceTo(b.position.clone().setY(b.position.y + b.H * 0.5)) < b.radius + b.H * 0.5 + 3) { caught = true; b.hurt(b.target, o.dmg, ty(o), { lift: -45, knock: 5, status: o.status ?? ['stun', 1, 1], tags: ['antiAir'] }); }
  });
  tg.end(); b.moveLock = b.noCollide = false; b.position.copy(dest); b.act('slam', 0.05, 0.3, 0.6);
  b.sound('boss.slam', dest, 1.4); b.fx.impact(dest, o.r, el(b, o), 1.4);
  b.blast(dest, o.r, caught ? o.dmg * 0.4 : o.dmg, ty(o), { knock: o.knock ?? 22, lift: 12, status: o.status, wreck: o.wreck ?? 1.3 });
  if (o.wave) shockwave(b, dest, o.r, o.wave, o.dmg * 0.5, ty(o), el(b, o));
  yield 0.9;
});

/** Lobbed or direct volley. */
export const volley = (o: Base & { n: number; kind: Shot; r: number; size?: number; speed?: number; spread?: number; arc?: number; home?: number; from?: string; range?: number; pool?: number; gapT?: number }) => mk({ min: 10, ...o }, 'ranged', o.range ?? 160, 6, function* (b) {
  const w = o.wind ?? 0.7; const e = el(b, o); b.act(o.act ?? (o.kind === 'rock' || o.kind === 'car' ? 'throw' : 'cast'), w, 0.2 + o.n * (o.gapT ?? 0.12), 0.5);
  if (o.kind === 'rock' || o.kind === 'car') { const g = b.ahead(b.radius); b.fx.dust(g, b.radius, 8); b.fx.rocks(g, b.radius, 8, 12); b.wreck(g, b.radius, 0.5); }
  yield* windup(b, w, 1);
  for (let i = 0; i < o.n; i++) {
    const from = b.sock(o.from ?? (o.kind === 'rock' || o.kind === 'car' ? 'handR' : 'mouth')); const sp = o.speed ?? 60; const T = from.distanceTo(b.tpos()) / sp;
    const s = i === 0 ? 0 : o.spread ?? o.r * 2; const to = b.tcenter(T * 0.6).add(V(rnd(-s, s), 0, rnd(-s, s)));
    const lob = (o.arc ?? 0) > 0; if (lob && !b.airborne) { to.y = b.onGround(to.setY(b.tpos().y)).y; const tg = b.fx.telegraph('circle', to, o.r, { color: b.tele }); b.fx.vis(Math.max(0.25, from.distanceTo(to) / sp), (k) => tg.set(k), () => tg.end()); }
    b.sound(o.snd ?? (o.kind === 'glob' ? 'monster.spit' : 'whoosh.medium'), from, 0.8, 1.2);
    shoot(b, from, to, { kind: o.kind, e, r: o.size ?? Math.max(0.4, o.r * 0.2), speed: sp, arc: o.arc, home: o.home, splash: o.r, onHit: (p, direct) => {
      const g = b.onGround(p); const near = p.y - g.y < o.r;
      if (near) b.fx.impact(g, o.r, e); else if (ELEM[e].hot) b.fx.explode(p, o.r * 0.6, e === 'fire' ? undefined : ELEM[e].glow, true); else b.fx.splash(p, o.r * 0.6, e);
      b.sound(ELEM[e].hot ? 'explosion.medium' : o.kind === 'glob' ? 'monster.splat' : 'impact.heavy', p, 0.8);
      const hit = b.blast(near ? g : p, o.r, o.dmg, ty(o), { knock: o.knock ?? 10, lift: b.airborne ? -15 : 6, status: o.status, sphere: !near, wreck: o.wreck ?? 0.6, tags: ['projectile'] });
      if (direct && !hit.includes(direct)) b.hurt(direct, o.dmg, ty(o), { knock: 10, status: o.status, tags: ['projectile'] });
      if (o.pool && near) pool(b, g, o.r, o.pool, o.dmg * 0.2, ty(o), e, o.status);
    } });
    yield o.gapT ?? 0.12;
  }
  yield 0.6;
});

/** Sustained breath: a sweeping cone of particles, or a focused beam. */
export const breath = (o: Base & { len: number; dur?: number; sweep?: number; width?: number; beam?: boolean; from?: string; pool?: boolean }) => mk(o, 'ranged', o.len * 0.85, 12, function* (b) {
  const w = o.wind ?? 1.2, dur = o.dur ?? 2.5, e = el(b, o), E = ELEM[e], width = o.width ?? o.len * 0.12, sweep = o.sweep ?? 0.5;
  b.act(o.act ?? 'breath', w, dur, 0.7); b.state2.aura = 0.25; b.cleanups.push(() => (b.state2.aura = 0));
  const tg = b.own(b.fx.telegraph(sweep > 0.15 ? 'cone' : 'line', b.onGround(b.position), o.len, { yaw: b.yaw, arc: sweep + 0.12, width: width * 2, color: b.tele }));
  b.sound('boss.charge', b.position, 1.2);
  const src = o.from ?? 'mouth';
  yield* windup(b, w, 0.75, (k) => { tg.set(k); tg.move(b.onGround(b.position), b.yaw); const m = b.sock(src); if (E.hot || o.beam) b.fx.glowPuff(m, V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)), width * (0.3 + k * 0.5), 0.25, E.glow, { glow: 0.4 }); });
  tg.end();
  const base = b.yaw; const aim = b.tcenter(); const beam = o.beam ? b.own(b.fx.beam(E.glow)) : null; const jet = !o.beam && !E.hot ? b.own(b.fx.beam(E.smoke, true)) : null; let tick = 0, fxT = 0, poolT = 0; const side = Math.random() < 0.5 ? 1 : -1;
  b.loop(o.snd ?? (o.beam || e !== 'fire' ? 'boss.beam' : 'fire.loop'), b.position, dur);
  const light = b.ctx.render.light(aim, E.glow, E.hot ? 2.5 : 0.01, width * 10, dur);
  yield b.over(dur, (k, dt) => {
    const m = b.sock(src);
    if (b.target) aim.lerp(b.tcenter(), 1 - Math.exp(-(sweep > 0.15 ? 1.5 : 2.2) * dt));
    let yaw = yawOf(b.position, aim); let off = Math.atan2(Math.sin(yaw - base), Math.cos(yaw - base)); off = THREE.MathUtils.clamp(off, -0.6, 0.6);
    yaw = base + off + (sweep > 0.15 ? (k * 2 - 1) * sweep * side : 0); b.yaw += (base + off * 0.6 - b.yaw) * Math.min(1, dt * 4); if (b.anim) b.anim.lookYaw = yaw - b.yaw;
    const hd = Math.max(10, b.H * 0.5, Math.hypot(aim.x - m.x, aim.z - m.z)); const dir = dirOf(yaw).multiplyScalar(hd); dir.y = aim.y - m.y - (b.airborne ? 0 : 1); dir.normalize();
    let L = o.len; const q = V();
    for (let s = 1; s <= 24; s++) { q.copy(m).addScaledVector(dir, (o.len * s) / 24); if (q.y < b.floor(q.x, q.z)) { L = Math.min(o.len, (o.len * s) / 24 + width * 0.5); break; } }
    const end = m.clone().addScaledVector(dir, L); light.position.copy(end);
    if (beam) beam.set(m, end, width * 0.4); if (jet) jet.set(m, end, width * 0.35);
    const n = beam ? (Math.random() < 0.5 ? 1 : 0) : b.fx.n(E.hot ? 5 : 4);
    for (let i = 0; i < n; i++) {
      const sp = o.len / (jet ? 1.0 : 0.7); const v = dir.clone().add(V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(beam ? 0.03 : 0.07)).multiplyScalar(sp * rnd(0.8, 1.1)); const life = (L / sp) * rnd(0.9, 1.15);
      if (E.hot) {
        const st = m.clone().addScaledVector(v, rnd(0, dt));
        b.fx.glowPuff(st, v, width * 0.35, life, e === 'fire' ? (i % 2 ? 0xff8a40 : 0xff5a20) : E.glow, { size1: width * (beam ? 1.2 : 2.6), drag: 0, glow: beam ? 0.2 : 0.32, fadeIn: 0.03, fadeOut: 0.3, f0: 0, f1: 50 });
        if (i === 0 && !beam && Math.random() < 0.5) b.fx.puff(m.clone().lerp(end, rnd(0.7, 1)).setY(end.y + width), v.clone().multiplyScalar(0.1).setY(width), width * 1.2, 2.5, E.smoke, 0.4);
      }
      else if (!beam) {
        // a dense liquid core inside a looser mist
        const st = m.clone().addScaledVector(v, rnd(0, dt * 2));
        if (i === 0 && Math.random() < 0.4) b.fx.puff(st, v, width * 0.4, life, E.smoke, 0.2, { size1: width * 1.6, drag: 0, grav: 0, fadeIn: 0.02, fadeOut: 0.25 });
        const core = dir.clone().add(V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(0.03)).multiplyScalar(sp);
        if (i === 1) b.fx.puff(st, core, width * 0.3, life, E.smoke, 0.5, { size1: width * 0.8, drag: 0, grav: 0, glow: 1.2, fadeIn: 0.05, fadeOut: 0.3, f0: 20, f1: 45 });
        b.fx.spark.emit({ p: m, v: v.clone().multiplyScalar(1.1), size: Math.max(0.06, width * 0.04), life, color: E.glow, glow: 1.2, grav: 9, fadeIn: 0, stretch: 0.05 });
      }
      if (E.hot && Math.random() < 0.3) b.fx.sparks(m, 1, sp, E.glow, Math.max(0.1, width * 0.05), dir);
    }
    fxT -= dt; if (fxT <= 0) { fxT = 0.12; const g = b.onGround(end); if (end.y - g.y < width * 1.5) { b.fx.dust(g, width * 1.5, 2, E.hot ? undefined : E.smoke); if (E.hot) { b.fx.glowPuff(g, V(0, width * 2, 0), width * 1.6, 0.6, E.glow, { glow: 0.5 }); if (beam && Math.random() < 0.3) b.fx.explode(g, width, E.glow); if (Math.random() < 0.3) b.fx.decal(g, width * 1.3, 1, E.glow, 1, 8); } b.wreck(g, width * 1.5, o.wreck ?? 0.8, ty(o, 'fire'), dir); } else b.wreck(end, width * 1.5, o.wreck ?? 0.8, ty(o, 'fire'), dir); b.fx.shake(end, 0.25, 0.2, 80 + b.H * 2); }
    if (o.pool) { poolT -= dt; if (poolT <= 0) { poolT = 0.6; pool(b, end, width * 1.2, 5, o.dmg * 0.15, ty(o, 'fire'), e); } }
    tick -= dt; if (tick <= 0) { tick = 0.25; for (const h of b.hostiles(m.clone().lerp(end, 0.5), L * 0.5 + width * 2)) { const c = mid(h); const along = c.distanceTo(m) / o.len; const under = V(c.x, 0, c.z), m0 = V(m.x, 0, m.z), e0 = V(end.x, 0, end.z); if (segDist(c, m, end) < width * (beam ? 0.8 : 0.5 + along) + h.radius || (end.y - b.floor(end.x, end.z) < width * 1.5 && c.y - b.floor(c.x, c.z) < width + 2 && segDist(under, m0, e0) < width * 0.8 + h.radius)) b.hurt(h, o.dmg * 0.2, ty(o, 'fire'), { knock: o.knock ?? 4, status: o.status, tags: ['beam'] }); } }
  });
  beam?.end(); jet?.end(); b.state2.aura = 0; yield 0.8;
});

/** Delayed eruptions tracking the target, in a pattern. */
export const erupt = (o: Base & { n: number; r: number; pattern?: 'chase' | 'line' | 'ring' | 'scatter'; delay?: number; gapT?: number; range?: number; sky?: boolean; pool?: number; pillar?: 'rock' | 'spike' | 'none' }) => mk(o, 'ranged', o.range ?? 150, 10, function* (b) {
  const w = o.wind ?? 0.8, e = el(b, o), E = ELEM[e], delay = o.delay ?? 1.1; b.act(o.act ?? 'stomp', w, 0.4 + o.n * (o.gapT ?? 0.25) * 0.5, 0.6);
  yield* windup(b, w, 1); b.fx.impact(b.ahead(b.radius), b.radius * 0.8, 'dust'); b.sound('impact.heavy');
  const origin = b.onGround(b.position); const tdir = b.tpos().sub(origin).setY(0).normalize(); const center = b.tpos();
  for (let i = 0; i < o.n; i++) {
    let p: THREE.Vector3; const pat = o.pattern ?? 'chase';
    if (pat === 'chase') p = b.tpos(0.35);
    else if (pat === 'line') p = origin.clone().addScaledVector(tdir, b.radius + o.r + i * o.r * 1.5);
    else if (pat === 'ring') { const a = (i / o.n) * 6.283; p = i === 0 ? center.clone() : center.clone().add(V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(o.r * 2.2)); }
    else p = i === 0 ? b.tpos(0.5) : b.tpos().add(V(rnd(-1, 1), 0, rnd(-1, 1)).multiplyScalar(o.r * 4));
    const c = b.onGround(p); const tg = b.fx.telegraph('circle', c, o.r, { color: b.tele });
    const boom = () => {
      if (!b.alive) return;
      b.fx.impact(c, o.r, e, 1.2); b.sound(o.snd ?? (E.hot ? 'explosion.large' : o.pillar ? 'earth.spike' : 'impact.heavy'), c, 1);
      if (E.hot) for (let j = 0; j < b.fx.n(8); j++) b.fx.glowPuff(c.clone().add(V(rnd(-1, 1) * o.r * 0.4, j * o.r * 0.3, rnd(-1, 1) * o.r * 0.4)), V(0, o.r * 3, 0), o.r * 1.1, 0.8, E.glow, { glow: 0.5 });
      else b.fx.column(c, o.r * 0.6, o.r * 2.2, 4, E.smoke);
      if (o.pillar && o.pillar !== 'none') pillar(b, c, o.r, o.pillar);
      b.blast(c, o.r, o.dmg, ty(o), { lift: 22, knock: o.knock ?? 8, status: o.status, h: o.r * 2.5, wreck: o.wreck ?? 0.9, tags: o.sky ? ['projectile', 'aoe'] : ['aoe'] });
      if (o.pool) pool(b, c, o.r * 0.8, o.pool, o.dmg * 0.25, ty(o), e, o.status);
    };
    if (o.sky) { const fall = 0.6; b.fx.vis(delay, (k) => tg.set(k), () => tg.end()); b.fx.after(Math.max(0, delay - fall), () => { const s = c.clone().add(V(rnd(-20, 20), o.r * 12 + 40, rnd(-20, 20))); shoot(b, s, c, { kind: E.hot ? 'fire' : 'rock', e, r: o.r * 0.3, speed: s.distanceTo(c) / fall, splash: o.r, onHit: boom }); }); }
    else { b.fx.vis(delay, (k) => { tg.set(k); if (Math.random() < 0.2) b.fx.rocks(c, o.r, 1, 5); }, () => tg.end()); b.fx.after(delay, boom); }
    yield o.gapT ?? 0.25;
  }
  yield 0.8;
});

function pillar(b: Boss, c: THREE.Vector3, r: number, kind: 'rock' | 'spike') {
  const g = new THREE.Group(); g.position.copy(c);
  for (let i = 0; i < 4; i++) {
    const h = r * (i ? rnd(0.8, 1.5) : 2.4); let m: THREE.Mesh;
    if (kind === 'rock') { m = new THREE.Mesh(PROPS.boulder.geo, PROPS.boulder.mat); m.scale.set(r * 0.4, h * 0.6, r * 0.4); m.position.y = h * 0.35; }
    else { m = new THREE.Mesh(geos.spike ??= new THREE.ConeGeometry(0.25, 2.4, 7).rotateX(Math.PI / 2), mats.spike ??= pbr('keratin', { color: 0x8a7a68, roughness: 0.5 })); const w = r * 0.9; m.scale.set(w, w, h / 2.4); m.rotation.x = -Math.PI / 2; m.position.y = h * 0.4; }
    const piv = new THREE.Group(); piv.add(m); piv.position.set(i ? rnd(-0.5, 0.5) * r : 0, -0.5, i ? rnd(-0.5, 0.5) * r : 0); piv.rotation.set(rnd(-0.3, 0.3), rnd(0, 6), rnd(-0.3, 0.3)); m.castShadow = true; g.add(piv);
  }
  b.fx.root.add(g);
  b.fx.vis(3, (_k, _dt, t) => { g.scale.y = t < 0.15 ? Math.max(0.01, t / 0.15) : t > 2.3 ? Math.max(0.01, (3 - t) / 0.7) : 1; }, () => g.removeFromParent());
}

/** Anti-air: flak bursts around a flier that knock them down. */
export const flak = (o: Base & { n?: number; r: number; kind?: Shot; range?: number }) => mk(o, 'antiAir', o.range ?? 250, 5, function* (b) {
  const w = o.wind ?? 0.6, e = el(b, o), E = ELEM[e]; b.act(o.act ?? 'cast', w, 0.8, 0.4); yield* windup(b, w, 1);
  const grounded = !b.airborne;
  for (let i = 0; i < (o.n ?? 5); i++) {
    const from = b.sock('mouth'); const sp = 110 + b.H; const T = from.distanceTo(b.tpos()) / sp; const to = b.tcenter(T).add(i ? V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(o.r) : V());
    shoot(b, from, to, { kind: o.kind ?? 'fire', e, r: Math.max(0.5, o.r * 0.12), speed: sp, splash: o.r, onHit: (p) => {
      if (e === 'fire') b.fx.explode(p, o.r * 0.6, undefined, true); else { for (let j = 0; j < 6; j++) b.fx.puff(p, V(rnd(-1, 1), rnd(-1, 1), rnd(-1, 1)).multiplyScalar(o.r), o.r * 0.6, 1.2, E.smoke, 0.6); b.fx.sparks(p, 20, o.r * 4, E.glow, 0.15); if (E.hot) b.fx.glowPuff(p, V(), o.r * 1.5, 0.4, E.glow); }
      b.sound('explosion.small', p);
      b.blast(p, o.r, o.dmg * (grounded ? 0.6 : 1), ty(o), { sphere: true, lift: -35, knock: 6, status: o.status ?? ['slow', 2, 0.4], tags: ['projectile', 'antiAir'], wreck: 0.3 });
    } });
    b.sound('whoosh.large', from, 0.7, 1.4); yield 0.15;
  }
  yield 0.5;
});

/** Tether that reels the target in and slams fliers down. Break it by dodging the throw. */
export const tether = (o: Base & { range: number; hold?: number }) => mk({ min: 12, ...o }, 'gap', o.range, 12, function* (b) {
  const w = o.wind ?? 0.8, e = el(b, o), E = ELEM[e]; b.act('cast', w, 0.3, 0.4);
  const tg = b.own(b.fx.telegraph('line', b.onGround(b.position), o.range, { yaw: b.yaw, width: 4, color: b.tele }));
  yield b.over(w, (k, dt) => { if (k < 0.75) b.face(b.tpos(0.2), dt, 5); tg.set(k); tg.move(b.onGround(b.position), b.yaw); }); tg.end();
  const t = b.target; if (!t) return; const from = b.sock('mouth'); const aimAt = b.position.clone().addScaledVector(b.fwd(), b.distTo(t.position)); aimAt.y = t.position.y + 1;
  const far = from.clone().add(aimAt.clone().sub(from).setLength(o.range + b.radius));
  const caught = segDist(mid(t), from, far) < 4 + t.radius;
  b.sound('whoosh.large', from, 1.2);
  if (!caught) { yield b.over(0.25, () => b.fx.arc(b.sock('mouth'), far, E.glow, 0.01, 0.2)); yield 0.6; return; }
  if (b.hurt(t, o.dmg, ty(o), { status: o.status ?? ['slow', 2.5, 0.6], tags: ['projectile', 'antiAir', 'tether'] }) <= 0 && !(t as { invulnerable?: boolean }).invulnerable) { yield 0.6; return; } // caught, deflected or dodged
  b.act('summon', 0.1, o.hold ?? 1.2, 0.4); let tick = 0;
  yield b.over(o.hold ?? 1.2, (_k, dt) => {
    if (!t.alive) return false; const m = b.sock('mouth'); b.fx.arc(m, mid(t), E.glow, 0.015, Math.max(0.15, b.H * 0.012));
    b.face(t.position, dt, 3); tick -= dt;
    if (tick <= 0) { tick = 0.2; const d = b.surfDist; const v = V().subVectors(b.position, t.position).setY(0).normalize().multiplyScalar(Math.min(60, d * 1.5)); v.y = b.targetAlt > 3 ? -30 : 4; t.applyImpulse(v.multiplyScalar(0.5)); }
    if (b.surfDist < 4) return false;
  });
  b.gap = 0; yield 0.2;
});

/** Radial repulsion against anyone hugging or out-speeding the boss. */
export const nova = (o: Base & { r: number }) => mk(o, 'aoe', o.r * 0.8, 10, function* (b) {
  const w = o.wind ?? 0.9, e = el(b, o), E = ELEM[e]; b.act(o.act ?? 'roar', w, 0.6, 0.5); const c = b.onGround(b.position); const R = o.r + b.radius;
  const tg = b.own(b.fx.telegraph('circle', c, R, { color: b.tele })); yield* windup(b, w, 0, (k) => tg.set(k)); tg.end();
  b.roarFx(1); b.fx.ringWave(c, b.radius, R, 0.5, e);
  const core = b.sock('core'); for (let i = 0; i < b.fx.n(24); i++) { const d = V(rnd(-1, 1), rnd(-0.2, 1), rnd(-1, 1)).normalize().multiplyScalar(R * 1.8); if (E.hot) b.fx.glowPuff(core, d, R * 0.25, 0.6, E.glow, { glow: 0.5 }); else b.fx.puff(core, d, R * 0.2, 1, E.smoke, 0.5); }
  b.ctx.render.fx.chromatic(0.5, 0.5);
  b.blast(c, R, o.dmg, ty(o, 'force'), { sphere: false, h: Math.max(R, b.H * 1.5), knock: o.knock ?? 40, lift: 12, status: o.status, wreck: o.wreck ?? 1 });
  yield 0.9;
});

/** Full-circle tail or body sweep. */
export const sweep = (o: Base & { r: number }) => mk(o, 'aoe', o.r * 0.8, 8, function* (b) {
  const w = o.wind ?? 0.9, R = o.r + b.radius; b.act('spin', w, 0.5, 0.5); const c = b.onGround(b.position);
  const tg = b.own(b.fx.telegraph('circle', c, R, { color: b.tele })); yield* windup(b, w, 0.3, (k) => tg.set(k)); tg.end();
  const y0 = b.yaw; const hit = new Set<Entity>(); let acc = 0; b.sound('whoosh.large', c, 1.5, 0.7);
  yield b.over(0.7, (k, dt) => {
    b.yaw = y0 + k * Math.PI * 2; acc += dt;
    for (const h of b.hostiles(c, R + 2)) if (!hit.has(h) && b.distTo(h.position) < R && h.position.y - c.y < Math.max(3, b.H * 0.3)) { const a = ((yawOf(c, h.position) - y0 - Math.PI) % 6.283 + 6.283 * 2) % 6.283; if (a <= k * 6.283 + 0.3) { hit.add(h); b.hurt(h, o.dmg, ty(o), { knock: o.knock ?? 35, lift: 10, status: o.status, tags: ['melee'] }); } }
    if (acc > 0.05) { acc = 0; const p = b.ahead(-R * 0.8); b.fx.dust(p, R * 0.2, 3); b.wreck(p.setY(p.y + 3), R * 0.3, o.wreck ?? 0.9); }
  });
  yield 0.7;
});

export const summon = (o: Omit<Base, 'dmg'> & { budget: number; kinds?: string[]; text?: string }) => mk({ ...o, dmg: 0 }, 'summon', 400, 30, function* (b) {
  b.act(o.act ?? 'summon', 0.8, 1.2, 0.5); if (o.text) b.say(o.text, 'warning'); yield 0.8; b.roarFx(0.7);
  const n = 2; for (let i = 0; i < n; i++) { const a = b.yaw + (i ? 1.2 : -1.2); let p = b.onGround(b.position.clone().addScaledVector(dirOf(a), b.radius + 8)); try { const s = b.ctx.world.randomStreetPoint(p, 15); if (s && s.distanceTo(p) < 40) p = s.clone(); } catch { /* keep */ } b.summon(Math.ceil(o.budget / n), p, o.kinds); yield 0.3; }
  yield 0.8;
});

/** Burrow or vanish, then erupt beneath the target. */
export const ambush = (o: Base & { r: number; range?: number }) => mk({ min: 20, ...o }, 'gap', o.range ?? 200, 14, function* (b) {
  const e = el(b, o); b.act('burrow', 0.4, 0.6, 0.2); yield 0.4; const s = b.onGround(b.position); b.fx.impact(s, b.radius * 1.3, e); b.noCollide = true; b.moveLock = true;
  b.statuses.set('invulnerable', { id: 'invulnerable', duration: 5, magnitude: 1 }); b.cleanups.push(() => { b.statuses.delete('invulnerable'); b.position.y = b.stand(b.position.x, b.position.z); });
  yield b.over(0.5, (k) => { b.position.y = s.y - k * b.H * 1.1; });
  let c = b.onGround(b.tpos()); const from = s.clone();
  yield b.over(1.0, (k) => { c = b.onGround(b.tpos(0.3)); const p = b.onGround(from.clone().lerp(c, k)); b.position.set(p.x, p.y - b.H * 1.2, p.z); if (Math.random() < 0.5) { b.fx.dust(p, b.radius, 2); b.fx.rocks(p, b.radius, 1, 8); } });
  const tg = b.own(b.fx.telegraph('circle', c, o.r, { color: b.tele })); yield b.over(o.wind ?? 0.9, (k) => { tg.set(k); if (Math.random() < 0.4) b.fx.rocks(c, o.r, 2, 8); b.fx.shake(c, 0.2, 0.1, 50); }); tg.end();
  b.statuses.delete('invulnerable'); b.act('roar', 0.05, 0.6, 0.5); b.fx.impact(c, o.r, e, 1.6); b.sound('explosion.large', c, 1.5);
  b.blast(c, o.r, o.dmg, ty(o), { lift: 30, knock: 10, status: o.status, h: b.H, wreck: o.wreck ?? 1.4 });
  yield b.over(0.3, (k) => { b.position.y = c.y - (1 - k) * b.H; }); b.moveLock = b.noCollide = false; yield 1.0;
});

/** Take to the air and strafe (fliers). */
export const strafe = (o: Base & { len: number; width: number; alt: number }) => mk(o, 'ultimate', o.len, 25, function* (b) {
  const e = el(b, o), E = ELEM[e]; if (b.anim) b.anim.flying = true; b.cleanups.push(() => { if (b.anim) b.anim.flying = false; b.air = 0; });
  b.air = o.alt; b.fx.ringWave(b.onGround(b.position), b.radius, b.radius * 4, 0.8); b.sound('monster.wings', b.position, 1.5, 0.6);
  const start = b.position.clone(); const through = b.onGround(b.tpos()); const dir = through.clone().sub(start).setY(0).normalize(); if (dir.lengthSq() < 0.5) b.fwd(dir);
  const a = b.onGround(through.clone().addScaledVector(dir, -o.len / 2)), z = b.onGround(through.clone().addScaledVector(dir, o.len / 2));
  b.moveLock = true; b.noCollide = true; const up = a.clone().addScaledVector(dir, -o.alt * 0.6).setY(a.y + o.alt);
  yield b.over(1.8, (k, dt) => { const s = k * k * (3 - 2 * k); b.position.lerpVectors(start, up, s); b.face(z, dt, 3); });
  b.yaw = yawOf(a, z); const tg = b.own(b.fx.telegraph('line', a, o.len, { yaw: b.yaw, width: o.width, color: b.tele })); yield b.over(1.0, (k) => tg.set(k)); tg.end();
  const hit = new Set<Entity>(); let acc = 0, pt = 0; b.loop('fire.loop', b.position, 2.6);
  yield b.over(2.6, (k, dt) => {
    const line = a.clone().lerp(z, k); const g = V(line.x, b.floor(line.x, line.z), line.z); b.position.copy(line).addScaledVector(dir, -o.alt * 0.6).setY(Math.max(line.y, g.y) + o.alt); const m = b.sock('mouth');
    for (let i = 0; i < b.fx.n(12); i++) { const v = g.clone().add(V(rnd(-1, 1), 0, rnd(-1, 1)).multiplyScalar(o.width * 0.25)).sub(m).multiplyScalar(2.5); const f = rnd(0, 0.1); b.fx.glowPuff(m.clone().addScaledVector(v, f), v, o.width * (0.25 + f * 1.5), 0.42 - f, e === 'fire' ? (i % 2 ? 0xff5a10 : 0xff3a08) : E.glow, { size1: o.width * 1.0, drag: 0, glow: 0.3, fadeIn: 0.02, fadeOut: 0.2 }); }
    for (const h of b.hostiles(g, o.width)) if (!hit.has(h)) { hit.add(h); b.hurt(h, o.dmg, ty(o, 'fire'), { status: o.status, knock: 10, lift: 8 }); }
    acc += dt; pt += dt; if (acc > 0.25) { acc = 0; b.fx.explode(g, o.width * 0.4, e === 'fire' ? undefined : E.glow); b.wreck(g, o.width * 0.6, 1.2, ty(o, 'fire')); }
    if (pt > 0.5) { pt = 0; pool(b, g, o.width * 0.4, 6, o.dmg * 0.1, ty(o, 'fire'), e); }
  });
  const land = V(b.position.x, b.floor(b.position.x, b.position.z), b.position.z); const p0 = b.position.clone(); if (b.anim) b.anim.flying = false; b.air = 0;
  yield b.over(1.0, (k) => { b.position.lerpVectors(p0, land, k * k); }); b.fx.impact(land, b.radius * 1.5, 'dust', 1.3); b.blast(land, b.radius * 1.5, o.dmg * 0.5, 'physical', { knock: 25, lift: 10 });
  yield 1.2;
});

/** Cataclysm: charges a huge blast. Breaking a weak point or staggering during the charge cancels it; otherwise get out. */
export const cataclysm = (o: Base & { r: number; charge?: number; safe?: boolean }) => mk(o, 'ultimate', o.r, 40, function* (b) {
  const T = o.charge ?? 5, e = el(b, o), E = ELEM[e]; const c = b.onGround(b.position); b.act('summon', 1, T, 0.8);
  b.say(`${o.name} incoming! Stagger ${b.name} or reach a safe zone.`, 'warning'); b.state2.aura = 1.2; b.cleanups.push(() => (b.state2.aura = 0));
  const tg = b.own(b.fx.telegraph('circle', c, o.r, { color: b.tele })); b.sound('boss.charge', c, 1.5, 0.6);
  // safe pockets
  const pockets: THREE.Vector3[] = []; if (o.safe !== false) for (let i = 0; i < 3; i++) { const a = yawOf(c, b.tpos()) + (i - 1) * 2.1 + 0.5 + rnd(0, 0.3); const p = b.onGround(c.clone().addScaledVector(dirOf(a), Math.min(o.r * 0.7, Math.max(b.radius + 15, b.distTo(b.tpos()))))); pockets.push(p); const s = b.own(b.fx.telegraph('circle', p, 7, { color: 0x40c0ff })); s.set(1); }
  b.ctx.render.fx.tint(E.glow, 0.08, T);
  yield b.over(T, (k, dt) => {
    tg.set(k); const core = b.sock('core');
    for (let i = 0; i < b.fx.n(3); i++) { const d = V(rnd(-1, 1), rnd(-0.5, 1), rnd(-1, 1)).normalize(); const p = core.clone().addScaledVector(d, b.H); b.fx.glowPuff(p, d.multiplyScalar(-b.H * 2), b.H * 0.08, 0.5, E.glow, { drag: 0, size1: b.H * 0.02 }); }
    if (Math.random() < dt * 10) { const a = rnd(0, 6.28); b.fx.rocks(c.clone().add(V(Math.cos(a) * b.radius * 1.5, 0, Math.sin(a) * b.radius * 1.5)), 4, 1, 10); }
    b.fx.shake(c, 0.15 + k * 0.3, 0.1, o.r * 2);
  });
  tg.end(); b.act('slam', 0.05, 0.5, 1);
  b.ctx.render.fx.flash(E.glow, 0.35, 0.6); b.ctx.render.fx.shockwave(c, 1, 1.2, o.r); b.sound(e === 'gamma' ? 'radiation.meltdown' : 'explosion.huge', c, 2);
  b.fx.impact(c, Math.min(35, o.r * 0.25), e, 1.6); b.fx.ringWave(c, b.radius, o.r, 1.2, e);
  for (let i = 0; i < 8; i++) { const a = (i / 8) * 6.283; const p = b.onGround(c.clone().add(V(Math.cos(a), 0, Math.sin(a)).multiplyScalar(o.r * rnd(0.4, 0.8)))); b.fx.after(i * 0.06, () => { b.fx.impact(p, Math.min(14, o.r * 0.1), e); b.wreck(p, o.r * 0.2, 1.5, ty(o)); }); }
  for (const h of b.hostiles(c, o.r)) { if (pockets.some((p) => Math.hypot(p.x - h.position.x, p.z - h.position.z) < 7.5)) continue; b.hurt(h, o.dmg, ty(o), { knock: 40, lift: 20, status: o.status, tags: ['ultimate', 'aoe'] }); }
  b.state2.aura = 0; yield 2;
});
