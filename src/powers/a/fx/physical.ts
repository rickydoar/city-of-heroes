import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import type { Fx } from './fx';
import { surfaceMat, crackMat, type Surface } from './assets';
import { bedGeometry, chunkGeometry, fractureDisc, outline, randomSlab, slabGeometry } from './fracture';
import { Smoke, SIM } from './smoke';
import { BOOMS, Flipbooks } from './flipbook';
import { Distortion } from './distort';
import { geos, n3 } from './geo';
import { P } from './particles';
import { coneMaterial } from './shaders';

const rnd = Math.random, rr = (a: number, b: number) => a + (b - a) * rnd();
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const UP = V(0, 1, 0);

export const DUST = new THREE.Color(0.3, 0.27, 0.24);
export const VAPOR = new THREE.Color(0.85, 0.87, 0.9);
export const SOOT = new THREE.Color(0.09, 0.085, 0.08);

interface Body { p: THREE.Vector3; v: THREE.Vector3; q: THREE.Quaternion; w: THREE.Vector3; s: number; t: number; life: number; floor: number; rest: boolean; trail: number; flatY: number; burn: boolean }

class BodyPool {
  mesh: THREE.InstancedMesh; bodies: Body[] = []; head = 0; dirty = false;
  private m = new THREE.Matrix4(); private sv = V(); private dq = new THREE.Quaternion(); private ax = V();
  constructor(geo: THREE.BufferGeometry, mat: THREE.Material | THREE.Material[], cap: number, shadow: boolean) {
    this.mesh = new THREE.InstancedMesh(geo, mat, cap);
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage); this.mesh.frustumCulled = false;
    this.mesh.castShadow = shadow; this.mesh.receiveShadow = true;
    this.m.makeScale(0, 0, 0);
    const c = new THREE.Color();
    for (let i = 0; i < cap; i++) {
      this.bodies.push({ p: V(), v: V(), q: new THREE.Quaternion(), w: V(), s: 0, t: 0, life: 0, floor: 0, rest: true, trail: 0, flatY: 0.5, burn: false });
      this.mesh.setMatrixAt(i, this.m); this.mesh.setColorAt(i, c.setScalar(rr(0.85, 1.12)));
    }
  }
  spawn() { const b = this.bodies[this.head]; this.head = (this.head + 1) % this.bodies.length; b.t = 0; b.rest = false; b.trail = 0; b.burn = false; b.q.setFromEuler(new THREE.Euler(rnd() * 6, rnd() * 6, rnd() * 6)); return b; }
  clear() { this.m.makeScale(0, 0, 0); this.bodies.forEach((b, i) => { b.life = 0; this.mesh.setMatrixAt(i, this.m); }); this.mesh.instanceMatrix.needsUpdate = true; }
  update(dt: number, sys: Physical) {
    let any = false;
    for (let i = 0; i < this.bodies.length; i++) {
      const b = this.bodies[i]; if (!b.life) continue;
      b.t += dt;
      if (b.t > b.life) { b.life = 0; this.mesh.setMatrixAt(i, this.m.makeScale(0, 0, 0)); any = true; continue; }
      const fade = Math.min(1, (b.life - b.t) / 0.8);
      if (b.rest && fade >= 1 && !this.dirty) continue;
      any = true;
      if (!b.rest) {
        b.v.y -= 19 * dt; b.p.addScaledVector(b.v, dt);
        const w = b.w.length(); if (w > 1e-3) b.q.premultiply(this.dq.setFromAxisAngle(this.ax.copy(b.w).divideScalar(w), w * dt));
        if (b.trail > 0) { b.trail -= dt; for (let k = 0; k < 2; k++) sys.smoke.emit({ x: b.p.x - b.v.x * dt * k * 0.5, y: b.p.y - b.v.y * dt * k * 0.5, z: b.p.z - b.v.z * dt * k * 0.5, vx: b.v.x * 0.1, vy: b.v.y * 0.1, vz: b.v.z * 0.1, s0: b.s * 0.9, s1: b.s * 2.8 + 0.3, life: rr(0.6, 1.1), a: 0.22, sim: SIM.SOFT, ...sys.dustRGB(b.burn ? 0.8 : 0.9, b.burn ? SOOT : undefined), heat: b.burn ? 1.2 : 0, burn: 1.5, drag: 3, rise: 0.2 }); }
        const rest = b.floor + b.s * b.flatY;
        if (b.p.y < rest && b.v.y < 0) {
          b.p.y = rest;
          if (b.v.y < -7 && b.s > 0.18 && rnd() < 0.5) sys.smoke.emit({ x: b.p.x, y: b.floor + 0.2, z: b.p.z, vy: 0.8, s0: b.s, s1: b.s * 4 + 0.5, life: 1.4, a: 0.45, floor: b.floor, ...sys.dustRGB(1) });
          b.v.y *= -0.28; b.v.x *= 0.55; b.v.z *= 0.55; b.w.multiplyScalar(0.45);
          if (b.v.y < 1.2) { b.rest = true; }
        }
      }
      this.mesh.setMatrixAt(i, this.m.compose(b.p, b.q, this.sv.setScalar(b.s * fade)));
    }
    this.dirty = false;
    if (any) this.mesh.instanceMatrix.needsUpdate = true;
  }
}

export interface Crater { group: THREE.Group; kill(): void }

export class Physical {
  smoke: Smoke; flip: Flipbooks; distort = new Distortion();
  private pools: BodyPool[] = []; private slabPools: BodyPool[] = [];
  private craters: { kill(): void }[] = []; private cutN = 0;
  private decalGeo = new THREE.PlaneGeometry(2, 2).rotateX(-Math.PI / 2);
  /** Height of the floor near `at`, relative to at.y, ignoring walls and ledges. */
  relief(at: Vec3, x: number, z: number) {
    const w = this.fx.ctx.world; if (!w) return 0;
    const lim = 0.5 + Math.hypot(x, z) * 0.45; let h = w.floorHeight(at.x + x, at.z + z, at.y + lim) - at.y;
    if (Math.abs(h) > lim && w.groundHeight) h = w.groundHeight(at.x + x, at.z + z) - at.y;
    return Math.abs(h) > lim ? 0 : h;
  }
  /** A ground quad draped over the terrain. Dispose with dropDrape. */
  drape(at: Vec3, r: number, lift = 0.04) {
    const flatGround = [[1, 0], [-1, 0], [0, 1], [0, -1]].every(([x, z]) => Math.abs(this.relief(at, x * r, z * r)) < 0.03);
    const rot = rnd() * 6.283, c = Math.cos(rot), s = Math.sin(rot);
    if (flatGround) return { geo: this.decalGeo, scale: r, rot };
    const geo = new THREE.PlaneGeometry(2, 2, 8, 8).rotateX(-Math.PI / 2), p = geo.attributes.position;
    for (let i = 0; i < p.count; i++) { const x = p.getX(i) * r, z = p.getZ(i) * r, X = x * c - z * s, Z = x * s + z * c; p.setXYZ(i, X, this.relief(at, X, Z) + lift, Z); }
    geo.computeVertexNormals();
    return { geo, scale: 1, rot: 0 };
  }
  dropDrape(g: THREE.BufferGeometry) { if (g !== this.decalGeo) g.dispose(); }
  dust = DUST.clone();
  slabGeos = [1, 2, 3, 4].map((i) => randomSlab(i * 7, 1, 0.24));
  chunkGeos = [chunkGeometry(3, 5), chunkGeometry(8, 5, 1.2, 0.7, 0.85), chunkGeometry(5, 5, 0.9, 0.9, 0.85)];
  private bigPools: BodyPool[] = [];

  constructor(public fx: Fx) {
    const q = Math.max(0.4, fx.q);
    this.smoke = new Smoke(Math.floor(1400 * q));
    this.distort.enabled = fx.q >= 0.6;
    fx.root.add(this.smoke.mesh); this.flip = new Flipbooks(fx.root);
    const sh = fx.q >= 0.6;
    const add = (list: BodyPool[], g: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], n: number) => { const p = new BodyPool(g, m, Math.floor(n * q), sh); list.push(p); fx.root.add(p.mesh); };
    const vc = { vc: true }, agg = surfaceMat('agg', 0xd0ccc6, vc), tar = surfaceMat('tar', 0xc8c8c8, vc), cr = surfaceMat('cracked', 0xd8d4ce, vc);
    add(this.pools, chunkGeometry(11, 2, 1.1, 0.8, 0.9), agg, 200);
    add(this.pools, chunkGeometry(17, 2, 1, 0.75, 1), tar, 160);
    add(this.pools, chunkGeometry(23, 2, 1.15, 0.85, 0.9), cr, 140);
    [agg, cr, tar].forEach((m, i) => add(this.bigPools, this.chunkGeos[i], m, 40));
    for (let i = 0; i < 3; i++) add(this.slabPools, randomSlab(40 + i * 5, 1, 0.4), this.slabMats(i === 2 ? 'concrete' : 'asphalt'), 30);
  }
  slabMats(top: Surface = 'asphalt') {
    const vc = { vc: true };
    return top === 'asphalt' ? [surfaceMat('asphalt', 0xa8a8a8, vc), surfaceMat('tar', 0xd0d0d0, vc)] : [surfaceMat(top, 0xe0dcd6, vc), surfaceMat('agg', 0xc8c4be, vc)];
  }
  topFor(at: Vec3): Surface {
    const s = this.fx.ctx.world?.surfaceAt?.(at.x, at.z);
    return s === 'concrete' ? 'concrete' : s === 'dirt' || s === 'grass' ? 'dirt' : 'asphalt';
  }
  dustRGB(k = 1, c: THREE.Color = this.dust) { const v = k * rr(0.85, 1.12); return { r: c.r * v, g: c.g * v, b: c.b * v }; }

  update(dt: number, cam: Vec3) {
    for (const p of this.pools) p.update(dt, this);
    for (const p of this.slabPools) p.update(dt, this);
    for (const p of this.bigPools) p.update(dt, this);
    this.smoke.update(dt, cam); this.flip.update(dt, cam);
  }
  clear() { this.smoke.clear(); this.flip.clear(); for (const p of [...this.pools, ...this.slabPools, ...this.bigPools]) p.clear(); }

  // ---------- dust ----------
  /** Rolling ring of dust pushed out along the ground. */
  dustRing(at: Vec3, r: number, n = 24, o: { a?: number; life?: number; c?: THREE.Color; h?: number } = {}) {
    const cnt = Math.max(4, this.fx.n(n)), sz = Math.min(12, 0.4 + r * 0.18);
    for (let i = 0; i < cnt; i++) {
      const a = (i / cnt) * 6.283 + rr(-0.3, 0.3), sp = r * rr(1.8, 3.6), d0 = r * rr(0.15, 0.4);
      const cx = Math.cos(a), cz = Math.sin(a);
      this.smoke.emit({ x: at.x + cx * d0, y: at.y + sz * 0.4, z: at.z + cz * d0, vx: cx * sp, vy: rr(0.3, 1.5) * (o.h ?? 1) * (0.6 + r * 0.12), vz: cz * sp,
        s0: sz * rr(0.4, 0.7), s1: sz * rr(1.3, 2.3), life: (o.life ?? 3) * rr(0.7, 1.4), a: (o.a ?? 0.75) * rr(0.5, 0.9), drag: rr(2.6, 3.6), rise: rr(0.1, 0.8), floor: at.y, delay: rr(0, 0.12), aspect: rr(1.2, 1.7), spin: rr(-0.15, 0.15), rot: rr(-0.25, 0.25), ...this.dustRGB(rr(0.8, 1.1), o.c) });
    }
  }
  dustBurst(at: Vec3, size: number, n = 8, o: { a?: number; life?: number; c?: THREE.Color; up?: number; speed?: number; dir?: Vec3; floor?: number; heat?: number } = {}) {
    const cnt = Math.max(1, this.fx.n(n)), sp = o.speed ?? size * 2.5, fl = o.floor ?? this.fx.floorAt(at);
    for (let i = 0; i < cnt; i++) {
      const d = V(rr(-1, 1), rr(-0.3, 1), rr(-1, 1)).normalize();
      if (o.dir) d.multiplyScalar(0.6).add(o.dir).normalize();
      const k = sp * rr(0.4, 1.2);
      this.smoke.emit({ x: at.x + d.x * size * 0.3, y: at.y + Math.abs(d.y) * size * 0.3, z: at.z + d.z * size * 0.3, vx: d.x * k, vy: d.y * k + (o.up ?? 1) * rr(0.5, 1.5), vz: d.z * k,
        s0: size * rr(0.3, 0.5), s1: size * rr(0.9, 1.5), life: (o.life ?? 2.2) * rr(0.7, 1.3), a: (o.a ?? 0.7) * rr(0.75, 1.1), drag: 2.8, rise: 0.5, floor: o.floor ?? fl, heat: o.heat ?? 0, ...this.dustRGB(1, o.c) });
    }
  }
  /** Jets of ejecta: dirt fountains thrown up and out. */
  ejecta(at: Vec3, r: number, jets = 7, power = 1) {
    const cnt = Math.max(3, this.fx.n(jets));
    for (let j = 0; j < cnt; j++) {
      const a = rnd() * 6.283, el = rr(0.5, 1.25), sp = (8 + r * 2.2) * power * rr(0.7, 1.2);
      const d = V(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el));
      for (let i = 0; i < 14; i++) {
        const k = sp * (0.3 + i * 0.06);
        this.smoke.emit({ x: at.x + d.x * r * 0.2, y: at.y + 0.3, z: at.z + d.z * r * 0.2, vx: d.x * k + rr(-1, 1), vy: d.y * k, vz: d.z * k + rr(-1, 1),
          s0: 0.3 + r * 0.05, s1: (0.7 + r * 0.15) * (1.5 - i * 0.07), life: rr(0.8, 1.4), a: 0.4, drag: 2.6, rise: -2.5, floor: at.y, sim: SIM.BILLOW, ...this.dustRGB(0.6) });
      }
    }
  }

  // ---------- debris ----------
  chunks(at: Vec3, n: number, speed = 10, size = 0.2, o: { dir?: Vec3; r?: number; up?: number; trails?: number; slabs?: number; kind?: number; even?: boolean; burn?: boolean } = {}) {
    const floor = this.fx.floorAt(at), cnt = o.even ? Math.max(1, this.fx.n(n)) : this.fx.n(n);
    for (let i = 0; i < cnt; i++) {
      const slab = rnd() < (o.slabs ?? 0), s0 = size * (o.even ? rr(0.7, 1.3) : 0.3 + Math.pow(rnd(), 2) * 1.4);
      const pool = slab ? this.slabPools[i % 3] : (s0 > 0.3 ? this.bigPools : this.pools)[o.kind !== undefined ? (i % 2) * 2 : i % 3];
      const b = pool.spawn(), a = rnd() * 6.283, d = (o.r ?? 0.5) * Math.sqrt(rnd());
      b.p.set(at.x + Math.cos(a) * d, Math.max(at.y, floor) + 0.15, at.z + Math.sin(a) * d);
      const s = speed * rr(0.35, 1.15), out = rr(0.25, 0.9);
      b.v.set(Math.cos(a) * s * out, s * rr(0.6, 1.25) + (o.up ?? 0), Math.sin(a) * s * out);
      if (o.dir) b.v.multiplyScalar(0.45).addScaledVector(o.dir, s);
      b.s = s0 * (slab ? 1.2 : 1); b.burn = !!o.burn;
      b.flatY = slab ? 0.3 : 0.45;
      const w = 10 / (0.6 + b.s * 4); b.w.set(rr(-w, w), rr(-w, w), rr(-w, w));
      b.life = rr(3, 6); b.floor = floor; b.trail = rnd() < (o.trails ?? 0) ? rr(0.4, 0.9) : 0;
      pool.dirty = true;
    }
  }

  // ---------- ground damage ----------
  cracks(at: Vec3, r: number, life = 10, normal?: Vec3) {
    const max = this.fx.q < 0.5 ? 10 : 24;
    if (this.decals.length >= max) this.fx.kill(this.decals[0]);
    const d = normal ? { geo: this.decalGeo, scale: r, rot: rnd() * 6.28 } : this.drape(at, r);
    const m = new THREE.Mesh(d.geo, crackMat((rnd() * 3) | 0));
    m.position.copy(at); m.receiveShadow = true; m.renderOrder = 2; m.userData.fogged = true;
    if (normal) { m.quaternion.setFromUnitVectors(UP, normal); m.position.addScaledVector(normal, 0.03); } else m.position.y += 0.02 + rnd() * 0.01;
    m.rotateY(d.rot); m.scale.setScalar(d.scale); this.fx.root.add(m);
    const it = this.fx.anim(life, (_u, _dt, t) => {
      m.material.opacity = Math.min(1, t / 0.08, (life - t) / 1.5);
    }, () => { this.fx.root.remove(m); m.material.dispose(); this.dropDrape(d.geo); this.decals.splice(this.decals.indexOf(it), 1); });
    this.decals.push(it);
    return it;
  }
  private decals: ReturnType<Fx['anim']>[] = [];

  /** Shatters the pavement into interlocking slabs that heave, tilt and settle around a rubble bed. */
  crater(at: Vec3, R: number, o: { life?: number; heave?: number; top?: Surface } = {}): Crater {
    const max = this.fx.q < 0.5 ? 3 : 7;
    while (this.craters.length >= max) this.craters[0].kill();
    const life = o.life ?? 12, heave = o.heave ?? 1, seed = (rnd() * 1e5) | 0, edge = outline(seed);
    const top = o.top ?? this.topFor(at), w = this.fx.ctx.world;
    const group = new THREE.Group(); group.position.copy(at); this.fx.root.add(group);
    const bed = new THREE.Mesh(bedGeometry(R * 0.85, seed), surfaceMat('debris', 0x8c867e, { vc: true }));
    // Ask the destruction module for a real hole; the raised version below stands in when nothing answers.
    const onTerrain = !w?.groundHeight || Math.abs(w.groundHeight(at.x, at.z) - at.y) < 1;
    const cut = R >= 3 && onTerrain && !this.fx.quiet && this.fx.ctx.events ? `powersA.crater${++this.cutN}` : '';
    if (cut) this.fx.ctx.events.emitAny('ground:cut', { id: cut, x: at.x, z: at.z, r: R * 0.7, scorch: 0.3, duration: life });
    const bp = bed.geometry.attributes.position;
    for (let i = 0; i < bp.count; i++) bp.setY(i, bp.getY(i) + this.relief(at, bp.getX(i), bp.getZ(i)));
    bed.geometry.computeVertexNormals();
    bed.receiveShadow = true; bed.scale.set(0.2, 1, 0.2); group.add(bed);
    const mats = this.slabMats(top);
    const rings = this.fx.q < 0.5 ? 2 : R > 8 ? 4 : 3;
    const thick = Math.min(0.45, 0.14 + R * 0.035);
    // heave varies around the rim, so some sectors stand on end and others barely lift
    const ph = seed % 50, sector = (a: number) => n3(Math.cos(a) * 1.6 + ph, 7.7, Math.sin(a) * 1.6);
    const rel = (x: number, z: number) => Math.hypot(x, z) / (R * edge(Math.atan2(z, x)));
    const inWall = (x: number, z: number) => { const b = w?.buildings?.at(at.x + x, at.z + z); return !!b && b.topY > at.y + 1 && b.baseY < at.y + 1; };
    const shards0 = top === 'dirt' ? [] : fractureDisc(R, rings, seed).filter((s) => { const f = rel(s.c[0], s.c[1]); return !inWall(s.c[0], s.c[1]) && (f < 0.35 ? rnd() < 0.55 : f < 0.7 || rnd() < 0.25 + sector(Math.atan2(s.c[1], s.c[0])) * 0.8); });
    // a few loose plates thrown clear of the rim
    const loose = top === 'dirt' ? 0 : Math.round(2 + R * 0.4), fixed = shards0.length;
    for (let i = 0; i < loose; i++) {
      const a = rnd() * 6.283, d = R * edge(a) * rr(0.9, 1.5), cx = Math.cos(a) * d, cz = Math.sin(a) * d, sz = R * rr(0.06, 0.15) + 0.15;
      if (inWall(cx, cz)) continue;
      const n = 5 + ((rnd() * 3) | 0), el = rr(0.5, 1);
      shards0.push({ c: [cx, cz], r: d, area: sz * sz * 2, pts: Array.from({ length: n }, (_, k) => { const t = ((k + rnd() * 0.6) / n) * 6.283, q = sz * rr(0.7, 1.3); return [cx + Math.cos(t) * q, cz + Math.sin(t) * q * el] as [number, number]; }) });
    }
    const shards = shards0.map((s, i) => {
      const f = rel(s.c[0], s.c[1]), thrown = i >= fixed;
      const th = thick * rr(0.8, 1.4);
      const geo = slabGeometry(s.pts, s.c, th, seed + i, [at.x, at.z]);
      const mesh = new THREE.Mesh(geo, mats); mesh.castShadow = this.fx.q >= 0.6; mesh.receiveShadow = true;
      const dir = V(s.c[0], 0, s.c[1]).normalize(); if (s.r < 1e-3) dir.set(1, 0, 0);
      const axis = V().crossVectors(UP, dir).normalize(); // positive rotation lifts the inner edge
      axis.add(V(rr(-0.5, 0.5), 0, rr(-0.5, 0.5))).normalize();
      const inner = f < 0.35 || thrown, k = 0.4 + sector(Math.atan2(s.c[1], s.c[0])) * 1.5;
      const ext = Math.sqrt(s.area) * 0.6;
      const tilt = Math.min(1.25, (inner ? rr(0.2, 0.8) : f < 0.7 ? rr(0.25, 0.7) * k : rr(0.1, 0.4) * k) * heave) * (inner ? (rnd() < 0.5 ? -1 : 1) : rnd() < 0.35 ? -1 : 1);
      const push = thrown ? 0 : inner ? R * rr(0.35, 0.9) : R * rr(0.02, 0.12) * (1 - Math.min(1, f)) * heave;
      const lift = Math.abs(Math.sin(tilt)) * ext * 0.8 + th * (inner ? 0.9 : 0.5);
      const rest = V(s.c[0] + dir.x * push, Math.min(lift, 0.4 + R * 0.3), s.c[1] + dir.z * push);
      const hop = (inner ? rr(1.5, 4) + R * 0.4 : (1 - Math.min(1, f)) * rr(0.4, 1.4) * (0.6 + R * 0.18)) * heave;
      const fx0 = thrown ? s.c[0] * 0.3 : s.c[0], fz0 = thrown ? s.c[1] * 0.3 : s.c[1];
      const h0 = this.relief(at, fx0, fz0); rest.y += this.relief(at, rest.x, rest.z);
      mesh.position.set(fx0, h0 + 0.02, fz0); group.add(mesh);
      return { mesh, from: V(fx0, h0, fz0), rest, axis, tilt: inner && rnd() < 0.3 ? tilt + Math.PI : tilt, hop, delay: thrown ? 0 : f * 0.12, dur: inner ? rr(0.6, 1) : rr(0.3, 0.5), spin: inner ? rr(-1.5, 1.5) : rr(-0.2, 0.2) };
    });
    const q2 = new THREE.Quaternion(); let settled = false, probed = false;
    const handle = { group, kill: () => this.fx.kill(it) };
    // loose rubble strewn over the bed and beyond the rim
    const rub = new THREE.InstancedMesh(this.chunkGeos[1], surfaceMat('agg', 0xa8a298, { vc: true }), Math.floor((24 + R * 6) * Math.max(0.5, Math.min(1, this.fx.q))));
    const mm = new THREE.Matrix4(), qq = new THREE.Quaternion(), ee = new THREE.Euler();
    for (let i = 0; i < rub.count; i++) {
      const a = rnd() * 6.283, d = R * edge(a) * Math.pow(rnd(), 0.8) * 1.3, s = (0.06 + Math.pow(rnd(), 3) * 0.35) * (0.6 + R * 0.13);
      rub.setMatrixAt(i, mm.compose(V(Math.cos(a) * d, s * 0.25 + 0.03 + this.relief(at, Math.cos(a) * d, Math.sin(a) * d), Math.sin(a) * d), qq.setFromEuler(ee.set(rnd() * 3, rnd() * 3, rnd() * 3)), V(s, s, s)));
    }
    rub.receiveShadow = true; rub.castShadow = this.fx.q >= 1; group.add(rub);
    const it = this.fx.anim(life, (_u, _dt, t) => {
      if (!settled) {
        const grow = 0.2 + 0.8 * Math.min(1, t / 0.2); bed.scale.set(grow, 1, grow); rub.visible = t > 0.15;
        let all = true;
        for (const s of shards) {
          const u = Math.min(1, Math.max(0, (t - s.delay) / s.dur)); if (u < 1) all = false;
          const e = 1 - (1 - u) * (1 - u);
          s.mesh.position.lerpVectors(s.from, s.rest, e); s.mesh.position.y += Math.sin(u * Math.PI) * s.hop * (1 - u * 0.3);
          s.mesh.quaternion.setFromAxisAngle(s.axis, s.tilt * e).premultiply(q2.setFromAxisAngle(UP, s.spin * e));
        }
        settled = all;
      }
      if (cut && !probed && t > 0.3) {
        probed = true;
        const depth = w ? w.floorHeight(at.x, at.z, at.y + 0.5) - at.y : 0;
        if (depth < -0.25) { bed.visible = false; rub.visible = false; }
      }
      const end = life - t; if (end < 1.5) group.position.y = at.y - (1.5 - end) * (0.8 + R * 0.3);
    }, () => {
      if (cut) this.fx.ctx.events.emitAny('ground:cut', { id: cut, x: at.x, z: at.z, r: 0 });
      this.fx.root.remove(group); bed.geometry.dispose(); rub.dispose(); for (const s of shards) s.mesh.geometry.dispose();
      this.craters.splice(this.craters.indexOf(handle), 1);
    });
    this.craters.push(handle);
    return handle;
  }

  /** A run of pavement buckling upward along a line. */
  buckle(at: Vec3, dir: Vec3, w: number, h: number, life = 5) {
    const side = V(-dir.z, 0, dir.x), mats = this.slabMats(this.topFor(at) === 'concrete' ? 'concrete' : 'asphalt');
    for (const s of [-1, 1]) {
      const m = new THREE.Mesh(this.slabGeos[(rnd() * 4) | 0], mats);
      const sz = w * rr(0.55, 0.85); m.scale.set(sz, Math.min(sz, 0.8 + sz * 0.4), sz); m.castShadow = this.fx.q >= 0.6; m.receiveShadow = true;
      const piv = new THREE.Group(); piv.position.copy(at).addScaledVector(side, s * w * 0.55); piv.add(m);
      m.rotation.y = rnd() * 6;
      const out = side.clone().multiplyScalar(s), axis = V().crossVectors(UP, out).normalize();
      const tilt = Math.min(1.2, (h / (w + 0.5)) * rr(0.5, 0.9));
      this.fx.root.add(piv);
      this.fx.anim(life * rr(0.8, 1.2), (u, _d, t) => {
        const k = Math.min(1, t / 0.18), e = 1 - (1 - k) ** 3;
        piv.quaternion.setFromAxisAngle(axis, tilt * e);
        piv.position.y = at.y + Math.sin(tilt) * sz * 0.7 * e + 0.1 - Math.max(0, u - 0.85) * 6.7 * (sz + 0.5);
      }, () => this.fx.root.remove(piv));
    }
  }

  // ---------- air ----------
  /** Refracting pressure front. */
  pressure(at: Vec3, r: number, o: { k?: number; life?: number; ground?: boolean; dome?: boolean; delay?: number } = {}) {
    if (!this.distort.enabled) return;
    const m = this.distort.mesh(o.ground ? geos().flat : o.dome ? geos().dome : geos().sphere, o.ground ? 1 : 0);
    m.position.copy(at); if (o.ground) m.position.y += 0.4;
    m.scale.setScalar(0.01); m.visible = !o.delay; this.fx.root.add(m);
    const k = o.k ?? 1;
    this.fx.anim(o.life ?? 0.45, (u) => {
      m.visible = true; m.scale.setScalar(Math.max(0.01, r * (0.1 + 0.9 * (1 - (1 - u) ** 2.5))));
      m.material.uniforms.uK.value = k * (1 - u) ** 1.2; m.material.uniforms.uT.value = u;
    }, () => { this.fx.root.remove(m); m.material.dispose(); }, o.delay ?? 0);
  }
  haze(at: Vec3, r: number, life: number, k = 0.5, follow?: () => Vec3) {
    if (!this.distort.enabled) return null;
    const m = this.distort.mesh(geos().sphere, 2); m.position.copy(at); m.scale.setScalar(r); this.fx.root.add(m);
    return this.fx.anim(life, (u, _d, t) => { if (follow) m.position.copy(follow()); m.material.uniforms.uTime.value = t; m.material.uniforms.uK.value = k * Math.min(1, t * 4, life === Infinity ? 1 : (1 - u) * 3); }, () => { this.fx.root.remove(m); m.material.dispose(); });
  }
  /** Condensation ring: a broken torus of vapor racing outward perpendicular to `normal`. */
  vaporRing(at: Vec3, normal: Vec3, r: number, o: { n?: number; life?: number; a?: number; drift?: number; c?: THREE.Color } = {}) {
    const nrm = normal.clone().normalize();
    const t1 = V().crossVectors(nrm, Math.abs(nrm.y) > 0.9 ? V(1, 0, 0) : UP).normalize(), t2 = V().crossVectors(nrm, t1);
    const cnt = Math.max(8, this.fx.n(o.n ?? 22)), life = o.life ?? 0.7, ph = rnd() * 6, fl = this.fx.floorAt(at);
    for (let i = 0; i < cnt; i++) {
      const a = (i / cnt) * 6.283 + rr(-0.1, 0.1);
      const gap = 0.55 + 0.45 * Math.sin(a * 3 + ph) * Math.sin(a * 5 + ph * 2); if (gap < 0.3) continue;
      const d = t1.clone().multiplyScalar(Math.cos(a)).addScaledVector(t2, Math.sin(a));
      const sp = r * 4.2 * rr(0.9, 1.1);
      this.smoke.emit({ x: at.x + d.x * r * 0.15, y: at.y + d.y * r * 0.15, z: at.z + d.z * r * 0.15, vx: d.x * sp + nrm.x * (o.drift ?? 0), vy: d.y * sp + nrm.y * (o.drift ?? 0), vz: d.z * sp + nrm.z * (o.drift ?? 0),
        s0: r * 0.12, s1: r * rr(0.28, 0.4), life: life * rr(0.7, 1.2), a: (o.a ?? 0.4) * gap, drag: 4.5, rise: 0, floor: fl, ...this.dustRGB(1, o.c ?? VAPOR) });
    }
  }
  /** Condensation collar around a transonic body. `at` is the rear plane. */
  vaporCone(at: Vec3, dir: Vec3, r: number, o: { life?: number; a?: number; c?: THREE.Color; follow?: (pos: THREE.Vector3, dir: THREE.Vector3) => number } = {}) {
    const m = new THREE.Mesh(geos().bell, coneMaterial()); m.frustumCulled = false; m.renderOrder = 11;
    if (o.c) m.material.uniforms.uC.value.copy(o.c);
    const d = dir.clone().normalize(), a = o.a ?? 0.7; m.position.copy(at); m.quaternion.setFromUnitVectors(UP, d); m.scale.set(r, r * 1.1, r);
    this.fx.root.add(m);
    const it = this.fx.anim(o.life ?? 0.6, (u, _dt, t) => {
      let k = a * Math.min(1, t / 0.05) * (1 - u) ** 1.5, s = r * (0.7 + u * 0.8);
      if (o.follow) { k = a * o.follow(m.position, d); s = r; }
      m.visible = k > 0.01; m.quaternion.setFromUnitVectors(UP, d); m.scale.set(s, s * 1.1, s);
      m.material.uniforms.uA.value = k; m.material.uniforms.uTime.value = t;
    }, () => { this.fx.root.remove(m); m.material.dispose(); });
    return { stop: () => this.fx.kill(it) };
  }
  /** Thin fast streaks of disturbed air. */
  airStreaks(at: Vec3, dir: Vec3 | null, n: number, speed: number, o: { spread?: number; r?: number; len?: number; a?: number } = {}) {
    this.fx.burst(at, { n, kind: P.WISP, col: 0xd8dde2, i: 0.9, a: o.a ?? 0.5, dir: dir ?? undefined, flat: !dir, spread: o.spread ?? 0.5, r: o.r ?? 0.3, speed: [speed * 0.6, speed * 1.3], size: [0.02, 0.05], grow: 0.6, stretch: o.len ?? 0.06, life: [0.15, 0.35], drag: 4 });
  }
  sparks(at: Vec3, n: number, speed: number, dir?: Vec3) {
    this.fx.burst(at, { n, kind: P.STREAK, col: 0xffa04a, i: 7, speed: [speed * 0.3, speed * 1.2], life: [0.2, 0.65], size: [0.012, 0.025], grow: 0.5, drag: 1.8, grav: 12, dir, spread: 0.8, stretch: 0.035 });
  }
  grit(at: Vec3, n: number, speed: number, dir?: Vec3) {
    this.fx.burst(at, { n, kind: P.SHARD, smoke: true, col: 0x6e675f, speed: [speed * 0.4, speed * 1.2], life: [0.5, 1.1], size: [0.02, 0.055], grow: 1, drag: 0.8, grav: 16, dir: dir ?? UP, spread: dir ? 0.7 : 1.1 });
  }

  /** A travelling front of compressed air: refraction, condensation and dust scoured off the ground. */
  gust(o: Vec3, dir: Vec3, len: number, half = 0.5, k = 1) {
    const d = dir.clone().normalize(), side = V().crossVectors(d, Math.abs(d.y) > 0.95 ? V(1, 0, 0) : UP).normalize(), up = V().crossVectors(side, d);
    const steps = Math.max(3, Math.min(7, Math.round(len / 5)));
    for (let i = 0; i < steps; i++) {
      const f = (i + 0.5) / steps, at = o.clone().addScaledVector(d, len * f), w = 0.8 + len * f * Math.tan(half) * 0.8, delay = f * 0.22;
      if (i % 2 === 0 || this.fx.q >= 1) this.pressure(at, w * 1.1, { k: 1.3 * k * (1 - f * 0.5), life: 0.3 + f * 0.2, delay });
      this.fx.anim(0.001, () => {}, () => {
        if (i < 2) this.vaporRing(at, d, Math.min(w, 5) * 0.8, { n: 18, a: 0.18 * k, life: 0.45, drift: len * 0.8 });
        const fl = this.fx.floorAt(at);
        if (at.y - fl < w + 3) {
          const n = this.fx.n(3 + w);
          for (let j = 0; j < n; j++) {
            const s = rr(-1, 1) * w, sp = len * rr(0.5, 1.1);
            this.smoke.emit({ x: at.x + side.x * s, y: fl + 0.3, z: at.z + side.z * s, vx: d.x * sp + side.x * s, vy: rr(1, 4), vz: d.z * sp + side.z * s,
              s0: 0.6 + w * 0.12, s1: 1.4 + w * 0.35, life: rr(1.2, 2.4), a: 0.32 * Math.min(1.2, k), drag: 2.6, rise: 0.5, floor: fl, aspect: 1.5, rot: rr(-0.2, 0.2), spin: 0.1, ...this.dustRGB(1) });
          }
          if (k > 0.6) this.chunks(V(at.x, fl, at.z), 3 + w, 10 + len * 0.4, 0.08, { dir: d, r: w * 0.7 });
          this.grit(V(at.x, fl + 0.3, at.z), 12, 14 + len * 0.5, d);
        }
      }, delay);
    }
    for (let i = 0; i < this.fx.n(14 * k); i++) {
      const v = d.clone().addScaledVector(side, rr(-half, half)).addScaledVector(up, rr(-half, half) * 0.6).normalize().multiplyScalar(len * rr(1.5, 3));
      this.smoke.emit({ x: o.x, y: o.y, z: o.z, vx: v.x, vy: v.y, vz: v.z, s0: 0.4, s1: 1.2 + len * 0.08, life: rr(0.35, 0.7), a: 0.12, drag: 3.2, rise: 0, ...this.dustRGB(1, VAPOR) });
    }
    this.airStreaks(o, d, 30 * k + len, len * 3, { spread: half, len: 0.08, a: 0.45 });
  }
  /** One puff of a vapor or dust wake. */
  wake(at: Vec3, size: number, o: { a?: number; life?: number; c?: THREE.Color; v?: Vec3; grow?: number; heat?: number; burn?: number } = {}) {
    this.smoke.emit({ x: at.x + rr(-0.2, 0.2) * size, y: at.y + rr(-0.2, 0.2) * size, z: at.z + rr(-0.2, 0.2) * size, vx: (o.v?.x ?? 0) + rr(-0.6, 0.6), vy: (o.v?.y ?? 0) + rr(-0.6, 0.6), vz: (o.v?.z ?? 0) + rr(-0.6, 0.6),
      s0: size * 0.5, s1: size * (o.grow ?? 2.2), life: (o.life ?? 0.9) * rr(0.8, 1.2), a: o.a ?? 0.25, drag: 2, rise: 0.2, heat: o.heat ?? 0, burn: o.burn, ...this.dustRGB(1, o.c ?? VAPOR) });
  }
  /** Lay a wake along a segment so fast movers leave a continuous trail. */
  wakeLine(a: Vec3, b: Vec3, size: number, o: Parameters<Physical['wake']>[2] = {}) {
    const len = a.distanceTo(b), n = Math.min(24, Math.max(1, Math.ceil(len / (size * 0.6 / Math.max(0.5, this.fx.q)))));
    const s = Math.max(size, (len / n) * 1.4);
    for (let i = 0; i < n; i++) this.wake(a.clone().lerp(b, (i + rnd()) / n), s * rr(0.8, 1.3), o);
  }
  /** Spinning column of dust and condensation. */
  whirl(c: Vec3, r: number, h: number, dur: number, o: { c?: THREE.Color; heat?: number; a?: number } = {}) {
    let acc = 0;
    const it = this.fx.anim(dur, (u, dt, t) => {
      acc += dt * (40 + r * 6) * Math.max(0.4, this.fx.q) * Math.min(1, t * 2, (1 - u) * 6);
      while (acc >= 1) {
        acc--;
        // shaped like a dust devil: a dense skirt at the base and a loose column that thins with height
        const f = Math.pow(rnd(), 1.8), a = rnd() * 6.283, rad = r * (0.45 + f * 0.5 + Math.max(0, 0.15 - f) * 4) * rr(0.5, 1.1), sz = 1 + r * (0.3 + f * 0.35);
        const col = o.c ?? this.dust;
        this.smoke.emit({ x: c.x + Math.cos(a) * rad, y: c.y + f * h + sz * 0.4, z: c.z + Math.sin(a) * rad, vx: Math.cos(a) * 2, vy: rr(3, 7), vz: Math.sin(a) * 2,
          s0: sz * 0.7, s1: sz * 1.5, life: rr(0.8, 1.5), a: (o.a ?? 0.42) * (1.1 - f * 0.7), sim: f < 0.2 ? SIM.SOFT : SIM.WISP, drag: 1, rise: 4, floor: c.y, swirl: 5.5 - f * 2.5, cx: c.x, cz: c.z,
          aspect: 1.8, rot: rr(-0.2, 0.2), spin: 0.1, heat: o.heat ?? 0, burn: 1.2, ...this.dustRGB(o.c ? 1 : 0.85 + f * 0.5, col) });
      }
      if (rnd() < dt * 10) this.chunks(c, 2, 6, 0.12, { r: r * 0.8, up: 10 });
    });
    return { stop: () => this.fx.kill(it) };
  }
  /** Ground tremor: dust and grit hop off the pavement without a new crater. */
  tremor(at: Vec3, r: number, k = 1) {
    const g = at.clone(); g.y = this.fx.floorAt(at);
    this.pressure(g, r * 1.2, { ground: true, k: 0.7 * k, life: 0.5 });
    this.dustRing(g, r * 0.8, 10 + r, { a: 0.4, life: 2 });
    this.chunks(g, 8 + r * 1.5, 5 + r * 0.3, 0.08 + r * 0.008, { r: r * 0.6 });
    this.grit(g, 20 + r * 2, 8 + r * 0.5);
  }
  /** Dense simulated burst of dust. */
  burstCloud(at: Vec3, size: number, o: { v?: Vec3; life?: number; a?: number; c?: THREE.Color; k?: number; delay?: number; floor?: number } = {}) {
    this.smoke.emit({ x: at.x, y: at.y, z: at.z, vx: o.v?.x ?? 0, vy: o.v?.y ?? 0, vz: o.v?.z ?? 0, sim: SIM.BURST, s0: size * 0.4, s1: size, life: o.life ?? rr(1.6, 2.6), a: o.a ?? 0.9, drag: 2.5, rise: 0.6, floor: o.floor ?? this.fx.floorAt(at), delay: o.delay ?? 0, spin: rr(-0.2, 0.2), ...this.dustRGB(o.k ?? 1, o.c) });
  }
  /** Simulated fireball that cools into soot. Each lobe uses a different simulation, phase and proportion. */
  fireball(at: Vec3, r: number, o: { smoke?: boolean } = {}) {
    const fl = this.fx.floorAt(at), n = r > 8 ? 4 : r > 3 ? 2 : 1, first = (rnd() * BOOMS.length) | 0;
    const grounded = at.y - fl < r * 0.6;
    if (grounded) this.flip.play('gboom', V(at.x, fl, at.z), r * 1.7, { life: 2.4 + r * 0.1, grow: 1.2, start: 0.05 });
    for (let i = grounded ? 1 : 0; i < n + (grounded ? 1 : 0); i++) {
      const a = rnd() * 6.283, off = i ? r * rr(0.3, 0.7) : 0;
      this.flip.play(BOOMS[(first + i) % BOOMS.length], at.clone().add(V(Math.cos(a) * off, i ? rr(0, 0.6) * r : 0, Math.sin(a) * off)), r * (i ? rr(0.55, 0.85) : 1.15),
        { life: rr(1.7, 2.6) + r * 0.08, grow: rr(1.2, 1.5), delay: i ? rr(0.05, 0.3) : 0, start: i ? rr(0, 0.2) : 0, w: rr(0.85, 1.2), v: V(Math.cos(a) * r * 0.4, r * rr(0.3, 0.7), Math.sin(a) * r * 0.4), drag: 1 });
    }
    if (o.smoke !== false) for (let i = 0; i < this.fx.n(3 + r); i++) this.smoke.emit({ x: at.x + rr(-0.5, 0.5) * r, y: at.y + rr(0, 0.6) * r, z: at.z + rr(-0.5, 0.5) * r, vx: rr(-1, 1), vy: rr(2, 5) + r * 0.4, vz: rr(-1, 1), s0: r * 0.5, s1: r * 1.2, life: rr(3, 5), a: 0.6, drag: 1.2, rise: 2.5, floor: fl, delay: rr(0.5, 1.4), ...this.dustRGB(1.3, SOOT) });
    this.sparks(at, 12 + r * 3, 12 + r * 2.5);
    this.fx.burst(at, { n: 12 + r * 3, kind: P.EMBER, col: 0xff7a20, i: 6, speed: r * 2, r: r * 0.5, up: 4, life: [0.8, 2], size: [0.03, 0.07], drag: 1.5 });
    this.pressure(at, r * 1.6, { k: 1, life: 0.4 });
    this.haze(at, r, 1.5, 0.6);
  }
  /** One billow of burning gas that cools into soot as it travels. */
  burnPuff(at: Vec3, v: Vec3, size: number, o: { life?: number; heat?: number; burn?: number; delay?: number; floor?: number; rise?: number; drag?: number; a?: number } = {}) {
    this.smoke.emit({ x: at.x, y: at.y, z: at.z, vx: v.x, vy: v.y, vz: v.z, s0: size * 0.45, s1: size, life: o.life ?? rr(3, 5), a: (o.a ?? 0.8) * rr(0.85, 1.1), drag: o.drag ?? 1.8, rise: o.rise ?? 3,
      sim: rnd() < 0.5 ? SIM.BILLOW : SIM.SOFT, heat: o.heat ?? 1.3, burn: o.burn ?? 2.2, delay: o.delay ?? 0, floor: o.floor, ...this.dustRGB(0.9, SOOT) });
  }
  /** A blast the size of a city block: a rolling fireball that climbs on a stem of burning gas. */
  cataclysm(g: Vec3, R: number) {
    const n = (c: number) => Math.max(2, this.fx.n(c)), fl = g.y;
    // detonation on the ground
    this.flip.play('gboom', g, R * 1.5, { life: 5, grow: 1.3, start: 0.04, w: 1.15, i: 0.8 });
    this.flip.play('boom', g.clone().setY(fl + R * 0.4), R * 0.8, { life: 3.4, grow: 1.4, i: 0.75, start: 0.08, v: V(0, R * 0.5, 0), drag: 0.7 });
    this.flip.play('aboom', g.clone().add(V(R * 0.2, R * 0.9, -R * 0.15)), R * 0.85, { life: 4, grow: 1.4, delay: 0.35, start: 0.05, v: V(0, R * 0.4, 0), drag: 0.6 });
    // lobes of the fireball climb at different rates, each from its own simulation
    const lobes: [number, number, number, number][] = [[0.45, 0.3, 0.1, 0.5], [-0.4, 0.45, 0.55, 0.55], [0.1, 1.3, 0.9, 0.6], [-0.7, 0.15, 0.3, 0.35], [0.75, 0.2, 0.7, 0.4], [-0.15, 0.7, 1.3, 0.45]];
    const turn = rnd() * 6.283;
    lobes.forEach(([x, y, delay, sz], i) => {
      const a = turn + i * 2.4, o = V(Math.cos(a) * Math.abs(x) * R, y * R, Math.sin(a) * Math.abs(x) * R);
      this.flip.play((['boom3', 'boom2', 'aboom', 'boom4', 'boom', 'boom3'] as const)[i], g.clone().add(o), R * sz * 1.3, { life: rr(2.6, 3.8), grow: rr(1.3, 1.6), delay, start: rr(0, 0.12), w: rr(0.85, 1.25), v: V(o.x * 0.3, R * rr(0.25, 0.5), o.z * 0.3), drag: 0.8 });
    });
    // soot gathering above and around it
    for (let i = 0; i < n(30); i++) {
      const a = rnd() * 6.283, el = rr(0.2, 1.4), d = V(Math.cos(a) * Math.cos(el), Math.sin(el), Math.sin(a) * Math.cos(el)), sp = R * rr(0.6, 1.1);
      this.burnPuff(g.clone().setY(fl + R * 0.5).addScaledVector(d, R * 0.25), V(d.x * sp, d.y * sp + R * 0.6, d.z * sp), R * rr(0.4, 0.65),
        { life: rr(5, 8), heat: rr(0.2, 0.9) * (1.1 - d.y * 0.6), burn: rr(9, 12), delay: rr(0.5, 1.4), floor: fl, rise: R * 0.18, drag: 1.4, a: 0.6 });
    }
    // the stem feeding it
    const ns = n(24);
    for (let i = 0; i < ns; i++) {
      const t = i / ns, a = rnd() * 6.283, d = R * rr(0, 0.2);
      this.burnPuff(V(g.x + Math.cos(a) * d, fl + R * 0.1, g.z + Math.sin(a) * d), V(rr(-3, 3), R * rr(1, 1.5), rr(-3, 3)), R * rr(0.25, 0.4),
        { life: rr(3.5, 5), heat: rr(0.5, 1.2) * (1 - t * 0.8), burn: 7, delay: 0.6 + t * 2.4, floor: fl, rise: R * 0.25, drag: 1.1, a: 0.65 });
    }
    // fire racing out along the streets in uneven tongues
    const tongues = 7;
    for (let j = 0; j < tongues; j++) {
      const a = (j / tongues) * 6.283 + rr(-0.35, 0.35), reach = rr(0.6, 1.4);
      for (let i = 0; i < n(4); i++) {
        const sp = R * rr(1.2, 3) * reach, b = a + rr(-0.2, 0.2);
        this.burnPuff(V(g.x + Math.cos(b) * R * 0.2, fl + R * 0.08, g.z + Math.sin(b) * R * 0.2), V(Math.cos(b) * sp, rr(2, 8), Math.sin(b) * sp), R * rr(0.14, 0.26),
          { life: rr(2.5, 4), heat: rr(0.6, 1.2), burn: rr(3, 4), delay: rr(0, 0.2), floor: fl, rise: 2.5, drag: 2.2 });
      }
    }
    // burning wreckage arcing out
    this.chunks(g.clone().setY(fl + 2), 16, 26, 0.6, { r: R * 0.3, trails: 0.4, burn: true, even: true, up: 8 });
    this.fx.burst(g.clone().setY(fl + R * 0.3), { n: 260, kind: P.STREAK, col: 0xff8a30, i: 6, speed: [R, R * 3], life: [0.6, 1.8], size: [0.05, 0.12], grow: 0.5, drag: 1.2, grav: 12, up: R * 0.8, stretch: 0.05 });
    this.fx.burst(g.clone().setY(fl + R * 0.5), { n: 200, kind: P.EMBER, col: 0xff7a20, i: 6, speed: R, r: R * 0.6, up: 8, life: [2, 4.5], size: [0.08, 0.2], drag: 1.2 });
    this.pressure(g, R * 3, { dome: true, k: 1.4, life: 0.9 });
    this.haze(g.clone().setY(fl + R * 0.5), R, 4, 0.6);
  }
  /** Standing flames rooted at `at`. */
  flames(at: Vec3, size: number, n = 4, life = 0.9) {
    const fl = this.fx.floorAt(at), grounded = at.y - fl < 1;
    if (grounded && size > 1.4) this.flip.play('blaze', V(at.x, fl, at.z), size * rr(0.9, 1.5), { life: life * rr(0.8, 1.3), i: 1.8, w: rr(0.8, 1.4) });
    else for (let i = 0; i < Math.max(1, this.fx.n(n * 0.5)); i++) {
      const p = V(at.x + rr(-0.4, 0.4) * size, grounded ? fl : at.y - size * 0.3, at.z + rr(-0.4, 0.4) * size);
      this.flip.play('flame', p, size * rr(0.9, 1.4), { life: life * rr(0.8, 1.3), i: 2.2 });
    }
    if (rnd() < 0.5) this.smoke.emit({ x: at.x, y: at.y + size * 1.8, z: at.z, vy: 2.5, s0: size * 0.5, s1: size * 1.6, life: 2.2, a: 0.4, drag: 1, rise: 2.5, ...this.dustRGB(1.3, SOOT) });
  }
  /** Burning trail along a path. */
  fireTrail(a: Vec3, b: Vec3, size: number) {
    const n = Math.min(8, Math.max(1, Math.ceil(a.distanceTo(b) / (size * 0.8))));
    for (let i = 0; i < n; i++) {
      const p = a.clone().lerp(b, (i + rnd()) / n);
      this.flip.play(rnd() < 0.5 ? 'fireball' : 'fireball2', p, size * rr(0.7, 1.3), { life: rr(0.25, 0.45), grow: 0.6, i: 1.6 });
      if (rnd() < 0.5) this.wake(p, size * 1.3, { c: SOOT, a: 0.35, life: 1.6, grow: 2.5, heat: 0.8, burn: 4 });
    }
  }

  // ---------- composites ----------
  /** Heavy ground impact. r = gameplay radius. */
  slam(at: Vec3, r: number, m = 0.5, o: { crater?: boolean; power?: number; dust?: number } = {}) {
    const g = at.clone(); g.y = this.fx.floorAt(at);
    const R = Math.min(14, r * 0.55);
    const water = this.fx.ctx.world?.isWater?.(g.x, g.z);
    if (water) { this.splash(g, r); return; }
    this.cracks(g, Math.min(24, r * 0.95), 8 + r * 0.4);
    if (o.crater ?? r >= 4) this.crater(g, Math.max(1.6, R), { life: 8 + r * 0.4, heave: 0.7 + m * 0.5 });
    this.pressure(g, r * 1.1, { dome: true, k: 0.5 + m * 0.4, life: 0.35 + r * 0.01 });
    this.pressure(g, r * 1.5, { ground: true, k: 0.8, life: 0.5 + r * 0.02 });
    const dk = o.dust ?? 1;
    this.dustRing(g, r * 0.85, (10 + r) * dk, { life: 2.2 + r * 0.1, a: 0.42 });
    // broad low haze that binds the separate billows together
    for (let i = 0; i < this.fx.n((6 + r * 0.6) * dk); i++) { const a = rnd() * 6.283, sp = r * rr(0.6, 1.6); this.smoke.emit({ x: g.x + Math.cos(a) * R * 0.5, y: g.y + 0.6, z: g.z + Math.sin(a) * R * 0.5, vx: Math.cos(a) * sp, vy: 0.8, vz: Math.sin(a) * sp, s0: 1 + r * 0.1, s1: 2 + r * 0.28, life: rr(2.5, 4), a: 0.15, drag: 1.8, rise: 0.4, floor: g.y, aspect: 1.8, rot: rr(-0.15, 0.15), spin: 0, delay: rr(0.05, 0.3), ...this.dustRGB(1.1) }); }
    this.dustRing(g, r * 0.4, (4 + r * 0.4) * dk, { life: 1.8 + r * 0.08, h: 2, a: 0.4 });
    this.ejecta(g, R, 3 + Math.floor(r * 0.4), 0.8 + m * 0.5);
    // dense core of pulverised road, then billows rolling out around it
    const nb = Math.max(3, this.fx.n((3 + r * 0.3) * dk));
    for (let i = 0; i < nb; i++) {
      const a = (i / nb) * 6.283 + rr(-0.4, 0.4), sp = (3 + r * 0.9) * rr(0.5, 1.2), sz = (0.7 + r * 0.15) * rr(0.7, 1.3);
      this.burstCloud(V(g.x + Math.cos(a) * R * 0.4, g.y + sz * 0.35, g.z + Math.sin(a) * R * 0.4), sz, { v: V(Math.cos(a) * sp, rr(1, 4) + r * 0.2, Math.sin(a) * sp), floor: g.y, k: rr(0.7, 1.05), a: 0.75, delay: rr(0, 0.08) });
    }
    this.chunks(g, 20 + r * 4, 6 + r * 0.7, 0.09 + r * 0.016, { r: R * 0.6, trails: 0.03 + m * 0.04, slabs: 0.08 });
    // a handful of heavy pieces thrown well above the dust
    if (r >= 4) this.chunks(g, 4 + r * 0.4, 8 + r * 0.4, 0.2 + r * 0.03, { r: R * 0.5, trails: 0.4, slabs: 0.4, even: true, up: 3 });
    this.grit(g, 40 + r * 6, 10 + r);
    this.airStreaks(g.clone().setY(g.y + 0.5), null, 20 + r * 2, 20 + r * 3, { r: 1 });
    if (m > 0.5 && r > 8 && dk >= 1) {
      // lingering pall and a column of displaced dust
      for (let i = 0; i < this.fx.n(6 + r * 0.6); i++) this.smoke.emit({ x: g.x + rr(-R, R) * 0.5, y: g.y + 0.5, z: g.z + rr(-R, R) * 0.5, vx: rr(-3, 3), vy: rr(5, 8 + r * 0.9), vz: rr(-3, 3), s0: 0.8 + r * 0.05, s1: 2 + r * 0.2, life: rr(2.6, 4.5), a: 0.6, drag: 1.8, rise: 0.8, floor: g.y, delay: rr(0, 0.25), ...this.dustRGB(0.85) });
      this.fx.anim(0.25, () => {}, () => this.dustRing(g, r * 1.4, 10 + r * 0.7, { a: 0.35, life: 3.5 }));
    }
  }
  splash(at: Vec3, r: number) {
    const c = new THREE.Color(0.8, 0.85, 0.88);
    for (let i = 0; i < this.fx.n(30 + r * 3); i++) { const a = rnd() * 6.28, s = rr(2, 6) + r * 0.4; this.smoke.emit({ x: at.x, y: at.y, z: at.z, vx: Math.cos(a) * s, vy: rr(8, 14 + r * 1.5), vz: Math.sin(a) * s, s0: 0.5, s1: 1.5 + r * 0.2, life: rr(1.2, 2.2), a: 0.7, drag: 1.5, rise: -6, floor: at.y, ...this.dustRGB(1, c) }); }
    this.dustRing(at, r, 20, { c, a: 0.5 });
  }
  /** Body or object impact. */
  strike(at: Vec3, dir: Vec3, s = 1, m = 0) {
    const k = s * (0.7 + m * 0.9);
    this.pressure(at, 1.2 + k * 1.6, { k: 0.8 + k * 0.5, life: 0.22 + k * 0.05 });
    this.airStreaks(at, dir, 8 + k * 10, 14 + k * 10, { spread: 0.7 });
    this.dustBurst(at, 0.35 + k * 0.35, 2 + k * 3, { dir, a: 0.4, life: 0.7 + k * 0.3, speed: 3 + k * 3, up: 0.3 });
    this.grit(at, 6 + k * 8, 5 + k * 4, dir);
    if (k > 1.1) this.vaporRing(at.clone().addScaledVector(dir, 0.3), dir, 0.9 + k * 0.9, { n: 16, life: 0.4, a: 0.35, drift: 4 });
    if (m > 0.5 && s > 1) this.vaporRing(at.clone().addScaledVector(dir, 1.5), dir, 2 + k, { n: 20, life: 0.5, a: 0.25, drift: 10 });
  }
}
