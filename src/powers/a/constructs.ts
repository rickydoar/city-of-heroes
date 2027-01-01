import * as THREE from 'three';
import type { Entity, Prop, Vec3 } from '@/contracts';
import { K, V, above, flat, mid, rand, isProp, type Hit } from './core';
import { surfaceMat } from './fx/assets';
import { chunkGeometry, randomSlab } from './fx/fracture';

/** A broken piece of concrete. */
export function chunkObj(k: K, r: number, mat: THREE.Material = surfaceMat('agg', 0xd0ccc6, { vc: true })) {
  const m = k.fx.mesh(k.ph.chunkGeos[(Math.random() * 3) | 0], mat);
  m.scale.setScalar(r); m.rotation.set(rand(0, 6), rand(0, 6), 0);
  return m;
}

/** A torn-out piece of pavement. */
export function slabObj(k: K, r: number, at: Vec3 = k.pos) {
  const m = new THREE.Mesh(k.ph.slabGeos[(Math.random() * 4) | 0], k.ph.slabMats(k.ph.topFor(at) === 'concrete' ? 'concrete' : 'asphalt'));
  m.scale.set(r, r, r); m.castShadow = m.receiveShadow = true;
  const g = new THREE.Group(); g.add(m); return g;
}

let blockGeos: THREE.BufferGeometry[] | null = null;
const tile = (g: THREE.BufferGeometry, k: number) => { const c = g.clone(), uv = c.attributes.uv; for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * k, uv.getY(i) * k); return c; };
/** A huge mass of roadbed: asphalt over layered concrete and sub-base, with rebar sticking out. */
export function blockObj(k: K, r: number) {
  blockGeos ??= [randomSlab(9, 1, 0.16), randomSlab(9, 0.96, 0.26), randomSlab(9, 0.8, 0.22), randomSlab(9, 0.6, 0.18), chunkGeometry(41, 3)].map((g) => tile(g, 3));
  const g = new THREE.Group(), vc = { vc: true };
  g.name = 'powersA.roadbed';
  const conc = surfaceMat('agg', 0xc8c4be, vc), grav = surfaceMat('gravel', 0xb0aaa2, vc), dirt = surfaceMat('dirt', 0xb0a8a0, vc);
  const layers: [THREE.Material[], number][] = [[k.ph.slabMats('asphalt'), 0.42], [[conc, conc], 0.3], [[grav, grav], 0.1], [[dirt, dirt], -0.07]];
  layers.forEach(([m, y], i) => {
    const s = new THREE.Mesh(blockGeos![i], m); s.scale.setScalar(r * 1.15); s.position.y = y * r;
    s.castShadow = s.receiveShadow = true; g.add(s);
  });
  for (let i = 0; i < 9; i++) {
    const c = k.fx.mesh(blockGeos[4], i % 2 ? conc : grav); c.scale.setScalar(r * rand(0.12, 0.2)); c.rotation.set(i, i * 2, 0);
    c.position.set(Math.cos(i * 0.7) * r * 0.45, -r * rand(0.05, 0.2), Math.sin(i * 0.7) * r * 0.35); g.add(c);
  }
  const bar = new THREE.CylinderGeometry(0.012, 0.012, 0.5, 5), rust = surfaceMat('rust');
  for (let i = 0; i < 14; i++) {
    const a = (i / 14) * 6.283 + rand(0, 0.3), b = new THREE.Mesh(bar, rust);
    b.scale.setScalar(r); b.position.set(Math.cos(a) * r * 0.7, rand(0.05, 0.25) * r, Math.sin(a) * r * 0.55);
    b.quaternion.setFromUnitVectors(V(0, 1, 0), V(Math.cos(a), rand(-0.5, 0.5), Math.sin(a)).normalize()); g.add(b);
  }
  return g;
}

/** Follow a thrown prop or enemy until it strikes something. */
export function trackThrown(k: K, o: Prop | Entity, onImpact: (at: Vec3) => void, tick?: (p: Vec3, v: Vec3, dt: number) => void, max = 4) {
  let last = 0, hit: Vec3 | null = null; const prev = o.position.clone(); const at = o.position.clone();
  const prop = isProp(o);
  // The city reports the exact contact of a thrown prop; the checks below cover everything else.
  const off = prop ? k.ctx.events.onAny?.('city:propImpact', (e: { prop: Prop; point: Vec3 }) => { if (e.prop === o && !hit) hit = e.point.clone(); }) : undefined;
  // A car's radius reaches its corners, so its centre rests far lower than that.
  const clear = prop ? Math.min(o.radius * 0.8, 0.5 + o.radius * 0.15) : 0.1;
  k.during(max, (dt, t) => {
    if (hit) { at.copy(hit); return false; }
    at.copy(o.position);
    const v = at.clone().sub(prev).divideScalar(Math.max(dt, 1e-3)); prev.copy(at);
    const sp = Math.max(v.length(), o.velocity.length());
    tick?.(at, v, dt);
    if (t < 0.08) { last = Math.max(last, sp); return; }
    const r = Math.min(o.radius, 2.5) + 0.8;
    const floor = k.ctx.world.floorHeight(at.x, at.z, at.y + 1);
    const struck = k.foes(at, r).some((e) => e !== o) || (t > 0.15 && v.y <= 0.5 && at.y - floor < clear + 0.2) || (last > 8 && sp < last * 0.4) || !o.object.parent;
    last = Math.max(last, sp);
    if (struck) return false;
  }, () => { off?.(); if (!k.dead) onImpact(at.clone()); });
}

/** A crack racing through the pavement, buckling plates upward as it goes. */
export function fissure(k: K, from: Vec3, dir: Vec3, len: number, o: { w?: number; dmg?: number; speed?: number; h?: number; main?: boolean; up?: number; d?: number; onStep?: (p: Vec3, i: number) => void; calm?: number; onEnd?: (p: Vec3) => void; st?: Hit['st']; type?: Hit['type'] } = {}) {
  const w = o.w ?? 2.5, speed = o.speed ?? 40, d = flat(dir), stepLen = Math.max(1.8, w * 0.9);
  const seen = new Set<Entity>(); let done = 0, i = 0; const start = k.ground(from); let cur = start.clone();
  k.fx.sfx('collapse', start, 0.5, 1.3);
  k.during(len / speed, (_dt, t) => {
    const target = Math.min(len, t * speed);
    while (done < target) {
      done += stepLen; i++;
      const p = start.clone().addScaledVector(d, done); p.y = k.ctx.world.floorHeight(p.x, p.z, cur.y + 4);
      if (Math.abs(p.y - cur.y) > 5) return false;
      // A crack that reaches a building breaks against its wall.
      if (k.inBuilding(p)) { k.smash(above(p, 2), w + 3, (o.d ?? 12) * 2, d); k.ph.chunks(above(cur, 1.5), 14, 10, 0.3, { dir: d.clone().negate(), kind: 2 }); k.ph.dustBurst(above(cur, 1), w, 4); return false; }
      cur = p;
      // `calm` keeps the first metres of the crack visually quiet around the hero.
      if (done > (o.calm ?? 0)) {
        k.ph.buckle(p, d, w, o.h ?? 2.5, 5);
        k.ph.chunks(p, 7, 10, 0.12 + w * 0.05, { r: w * 0.6 });
        k.ph.dustBurst(p, w * 0.8, o.calm ? 1 : 3, { a: 0.5, up: 3, life: 2.2 });
        k.ph.grit(p, 10, 12);
      }
      if (i % 2 === 0) k.ph.cracks(p, w * 2, 6);
      for (const e of k.foes(p, w + 1)) if (!seen.has(e)) { seen.add(e); k.hit(e, o.dmg ?? 25, { kb: 4, up: o.up ?? 13, dir: d, st: o.st, type: o.type, tags: o.main ? ['aoe'] : ['proc'] }); }
      for (const pr of k.props(p, w, 5000).slice(0, 2)) if (pr.velocity.lengthSq() < 100) k.fling(pr, V(rand(-4, 4), 12, rand(-4, 4)), 10);
      if (i % 4 === 0) k.smash(p, w + 1.5, o.d ?? 12, d);
      o.onStep?.(p, i);
    }
  }, () => { if (!k.dead) o.onEnd?.(cur); });
  k.fx.shake(0.3, len / speed);
}

/** Debris thrown outward in straight lines from an impact. */
export function shrapnel(k: K, at: Vec3, n: number, range: number, dmg: number, o: { dir?: Vec3; spread?: number; size?: number } = {}) {
  const from = above(at, 1);
  for (let i = 0; i < n; i++) {
    const a = o.dir ? Math.atan2(o.dir.z, o.dir.x) + rand(-1, 1) * (o.spread ?? 0.6) : (i / n) * 6.283 + rand(-0.3, 0.3);
    const d = V(Math.cos(a), 0, Math.sin(a)), to = from.clone().addScaledVector(d, range * rand(0.7, 1.1));
    to.y = k.ground(to).y + 0.6;
    k.shoot(from, to, { obj: chunkObj(k, (o.size ?? 0.3) * rand(0.7, 1.3)), speed: 55, arc: 0.8, r: 1.4, onHit: (p, e) => {
      if (e) k.hit(e, dmg, { kb: 10, up: 4, dir: d }); else k.smash(p, 1.5, 4);
      k.ph.chunks(p, 4, 6, 0.1); k.ph.dustBurst(p, 0.8, 2, { a: 0.4, life: 1 });
    } });
  }
}

/** Knock an enemy flying so its body bowls through others and breaks on walls. */
export function launchFoe(k: K, e: Entity, dir: Vec3, speed: number, dmg = 14) {
  if (k.heavy(e)) return;
  const d = flat(dir);
  e.velocity.set(0, 0, 0);
  k.push(e, d.clone().multiplyScalar(speed).setY(speed * 0.22));
  const seen = new Set<Entity>([e]);
  k.during(0.9, () => {
    for (const o of k.foes(e.position, 2.5)) if (!seen.has(o)) { seen.add(o); k.hit(o, dmg, { kb: 14, up: 6, dir: d, st: ['stun', 1] }); k.ph.strike(mid(o), d, 0.9, k.m * 0.5); }
    const w = k.ctx.world.raycast(mid(e), d, 1.5 + e.radius);
    if (w) { k.smash(w.point, 3.5, 20 + k.m * 15, d); k.hit(e, dmg, { st: ['stun', 1.5] }); k.ph.chunks(w.point, 16, 10, 0.25, { dir: w.normal, kind: 2 }); k.ph.dustBurst(w.point, 1.6, 5); k.ph.cracks(w.point, 2.5, 8, w.normal); return false; }
  });
}

/** Drive an enemy straight down; onLand fires when it reaches the ground. */
export function spikeDown(k: K, e: Entity, onLand: (g: Vec3) => void) {
  e.velocity.set(0, 0, 0); k.push(e, V(0, -60, 0));
  k.during(1, () => (e.position.y - k.ground(e.position).y < 0.3 ? false : undefined), () => { if (!k.dead) onLand(k.ground(e.position)); });
}
