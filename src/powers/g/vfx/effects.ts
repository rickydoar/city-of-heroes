import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import { V, UP, rnd, randDir, type Decal, type Fx, type Handle, type Ice, type IceOpts } from './fx';
import type { ShapeKind } from './shapes';

const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const onFloor = (fx: Fx, p: Vec3) => { p.y = fx.floorAt(p); return p; };
const tilt = (x: number, z: number, k: number) => V(x * k, 1, z * k).normalize();

export interface Group extends Handle { pieces: Ice[]; decals: Decal[]; shatter(power?: number): void }
export function group(): Group {
  const g: Group = {
    alive: true, pieces: [], decals: [],
    stop(f = 1) { g.alive = false; g.pieces.forEach((p) => p.stop(f)); g.decals.forEach((d) => d.stop(f * 1.5)); },
    shatter(pw = 1) { g.alive = false; const n = g.pieces.length; g.pieces.forEach((p, i) => { if (n > 14 && i % Math.ceil(n / 14)) { p.alive = false; } else p.shatter(pw); }); },
  };
  return g;
}

/** A cluster of fractured ice erupting from the ground. `h` is the height of the main mass. */
export function cluster(fx: Fx, p: Vec3, h: number, o: IceOpts & { n?: number; spread?: number; g?: Group; lean?: Vec3; decal?: boolean; kind?: ShapeKind } = {}): Group {
  const g = o.g ?? group(); const n = o.n ?? Math.round(lerp(2, 6, Math.min(1, h / 8)));
  const spread = o.spread ?? h * 0.45, life = o.life ?? 5, delay = o.delay ?? 0;
  const base: IceOpts = { life, end: o.end ?? 'melt', frost: o.frost, clarity: o.clarity, dirt: o.dirt, glow: o.glow, grow: o.grow ?? 0.22 + h * 0.03, stress: o.stress };
  const main = o.kind ?? (h > 7 ? 'crag' : pick(['spire', 'blade', 'splinter', 'spire']));
  g.pieces.push(fx.ice(main, p, h, { ...base, delay, dir: o.lean ? tilt(o.lean.x, o.lean.z, 0.35) : tilt(rnd(-1, 1), rnd(-1, 1), 0.12) }));
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283 + rnd(-0.4, 0.4), d = spread * rnd(0.5, 1.1), cx = Math.cos(a), cz = Math.sin(a);
    const q = onFloor(fx, V(p.x + cx * d, p.y, p.z + cz * d));
    if (Math.abs(q.y - p.y) > h) q.y = p.y;
    const lx = cx + (o.lean?.x ?? 0), lz = cz + (o.lean?.z ?? 0);
    g.pieces.push(fx.ice(pick(['slab', 'splinter', 'blade', 'spire', 'slab']), q, h * rnd(0.3, 0.65), { ...base, delay: delay + rnd(0.02, 0.15), dir: tilt(lx, lz, rnd(0.3, 0.7)) }));
  }
  const fire = () => {
    fx.shards(V(p.x, p.y + h * 0.2, p.z), 6 + h * 2, 3 + h * 1.3, 0.05 + h * 0.035, { spread: spread, floor: p.y, up: 0.6 });
    fx.groundFog(p, Math.max(1.2, h * 0.8), 4 + h * 1.2, { alpha: 0.35 });
    fx.mist(V(p.x, p.y + h * 0.4, p.z), h * 0.3, 2 + h * 0.6, { size: h * 0.45, speed: 1 + h * 0.4, alpha: 0.3 });
  };
  if (delay > 0) fx.after(delay, fire); else fire();
  if (o.decal !== false) g.decals.push(fx.decal(p, h * 1.1 + 0.8, { life: life + 3, delay, grow: 0.7, kind: undefined }));
  return g;
}

/** A travelling ridge of erupting ice. Calls onStep as the front advances. */
export function ridge(fx: Fx, from: Vec3, dir: Vec3, len: number, h0: number, h1: number, o: IceOpts & { speed?: number; width?: number; onStep?: (p: Vec3, k: number) => void; g?: Group } = {}): Group {
  const g = o.g ?? group(); const d = V(dir.x, 0, dir.z).normalize(), side = V(-d.z, 0, d.x);
  const speed = o.speed ?? 28, life = o.life ?? 4;
  let s = 1.2, i = 0, y = from.y;
  while (s < len) {
    const k = s / len, h = lerp(h0, h1, k) * rnd(0.8, 1.2), w = (o.width ?? 1) * (0.4 + h * 0.35);
    const p = V(from.x + d.x * s + side.x * rnd(-w, w) * 0.5, y, from.z + d.z * s + side.z * rnd(-w, w) * 0.5);
    const fy = fx.floorAt(p); if (Math.abs(fy - y) > 3 + h) break; p.y = y = fy;
    const delay = s / speed;
    const kind: ShapeKind = h > 8 && i % 2 ? 'crag' : (['spire', 'splinter', 'slab', 'blade', 'splinter', 'block', 'spire'] as ShapeKind[])[i % 7];
    g.pieces.push(fx.ice(kind, p, kind === 'block' ? h * 0.55 : kind === 'slab' ? h * 0.7 : h, { sx: rnd(0.8, 1.4), life, delay, grow: 0.18 + h * 0.02, end: o.end, dirt: o.dirt, glow: o.glow, frost: o.frost, dir: tilt(d.x + rnd(-0.5, 0.5), d.z + rnd(-0.5, 0.5), 0.45) }));
    if (h > 1.5 || i % 2) for (const sg of [-1, 1]) {
      if (h < 3 && sg === (i % 2 ? 1 : -1)) continue;
      const q = p.clone().addScaledVector(side, sg * w * rnd(0.8, 1.5));
      g.pieces.push(fx.ice(pick(['slab', 'splinter', 'blade']), q, h * rnd(0.35, 0.6), { life, delay: delay + 0.05, end: o.end, dirt: o.dirt, glow: o.glow, dir: tilt(side.x * sg + d.x * 0.6, side.z * sg + d.z * 0.6, 0.7) }));
    }
    if (i % 3 === 0) g.decals.push(fx.decal(p, 1 + h * 0.6, { life: life + 3, delay, grow: 0.5, along: d, stretch: 1.5, glow: o.glow ? o.glow * 0.5 : 0, dirt: o.dirt }));
    const idx = i;
    fx.after(delay, () => {
      o.onStep?.(p, k);
      if (idx % 2 === 0) { fx.shards(V(p.x, p.y + 0.3, p.z), 3 + h, 3 + h, 0.05 + h * 0.03, { floor: p.y, up: 0.7 }); fx.groundFog(p, 1 + h * 0.5, 2 + h * 0.4, { alpha: 0.26 }); }
    });
    s += Math.max(0.8, h * 0.7); i++;
  }
  return g;
}

/** Small impact: shards, vapor puff, frost splat. */
export function impact(fx: Fx, p: Vec3, size = 1, normal?: Vec3, o: { decal?: boolean; dir?: Vec3 } = {}) {
  fx.shards(p, 8 + size * 8, 4 + size * 2.5, 0.05 + size * 0.05, { dir: normal ?? o.dir, spread: 0.15 * size });
  fx.mist(p, 0.3 * size, 3 + size * 3, { size: 0.6 + size * 0.6, speed: 2 + size * 1.5, life: 1.3 + size * 0.3, alpha: 0.4 });
  if (o.decal !== false) {
    if (normal && normal.y < 0.7) fx.decal(p, 0.9 + size * 0.9, { normal, grow: 0.35, life: 8 });
    else { const f = fx.floorAt(p); if (p.y - f < 2.5 + size) fx.decal(V(p.x, f, p.z), 1 + size * 1.2, { grow: 0.4, life: 8 }); }
  }
}

/** Radial burst of cold: fog ring, shards, creeping frost. */
export function nova(fx: Fx, p: Vec3, r: number, o: { spikes?: number; h?: number; life?: number; g?: Group; end?: IceOpts['end']; dirt?: number; glow?: number; kind?: 'frost' | 'glaze' } = {}): Group {
  const g = o.g ?? group(); const c = onFloor(fx, p.clone());
  g.decals.push(fx.decal(c, r * 1.15, { grow: 0.5 + r * 0.03, life: (o.life ?? 5) + 4, kind: o.kind, glow: o.glow, dirt: o.dirt }));
  if (r > 8) for (let i = 0; i < 5; i++) { const a = i * 1.257 + rnd(); g.decals.push(fx.decal(onFloor(fx, V(c.x + Math.cos(a) * r * 0.6, c.y, c.z + Math.sin(a) * r * 0.6)), r * 0.6, { grow: 0.8, delay: 0.15, life: (o.life ?? 5) + 4, dirt: o.dirt })); }
  fx.groundFog(c, r, 8 + r, { speed: r * 2.2, alpha: 0.3, size: Math.min(7, 0.8 + r * 0.22) });
  fx.mist(V(c.x, c.y + 1, c.z), r * 0.3, 4 + r * 0.6, { size: Math.min(6, 1 + r * 0.25), speed: r * 0.8, alpha: 0.3 });
  fx.shards(V(c.x, c.y + 0.5, c.z), 14 + r * 3, 5 + r * 1.1, 0.06 + r * 0.012, { floor: c.y, spread: 0.5 });
  const n = o.spikes ?? 0, h = o.h ?? 1 + r * 0.2;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283 + rnd(-0.2, 0.2), d = r * rnd(0.55, 0.95), cx = Math.cos(a), cz = Math.sin(a);
    g.pieces.push(fx.ice(pick(['spire', 'splinter', 'blade', 'slab']), onFloor(fx, V(c.x + cx * d, c.y, c.z + cz * d)), h * rnd(0.6, 1.3), { delay: (d / r) * 0.3, life: o.life ?? 4, dir: tilt(cx, cz, 0.6), end: o.end, dirt: o.dirt, glow: o.glow }));
  }
  return g;
}

/** A flying lance of ice trailing vapor. Move `.pos` and call `aim`. */
export function bolt(fx: Fx, p: Vec3, dir: Vec3, size = 0.5, o: IceOpts & { kind?: ShapeKind; trail?: number } = {}) {
  const c = fx.ice(o.kind ?? 'lance', p, size, { mode: 'scale', grow: 0.03, life: 10, dir, clarity: 0.6, frost: 0.45, ...o });
  const last = p.clone(); let acc = 0; const spin = rnd(-8, 8); const d = dir.clone().normalize(); const q = new THREE.Quaternion(); let roll = 0;
  const h = {
    pos: c.pos, ice: c, alive: true,
    aim(v: Vec3) { if (v.lengthSq() > 1e-6) d.copy(v).normalize(); },
    stop() { h.alive = false; c.alive = false; },
  };
  fx.run((dt) => {
    if (!h.alive || !c.alive) { h.alive = false; return false; }
    const mv = V().subVectors(c.pos, last); const dist = mv.length(); if (dist > 1e-3) d.lerp(mv.normalize(), 0.5).normalize();
    roll += spin * dt; c.quat.setFromUnitVectors(UP, d).multiply(q.setFromAxisAngle(UP, roll));
    acc += dist; const stepL = Math.max(0.4, size * 0.8) / (o.trail ?? 1);
    let n = 0;
    while (acc > stepL && n++ < 10) {
      acc -= stepL; const t = Math.random(); const x = lerp(last.x, c.pos.x, t), y = lerp(last.y, c.pos.y, t), z = lerp(last.z, c.pos.z, t);
      if (Math.random() < fx.scale) fx.emit({ kind: n % 2 ? 'wisp' : 'vapor', x, y, z, vx: rnd(-0.4, 0.4) - d.x, vy: rnd(-0.3, 0.3) - d.y, vz: rnd(-0.4, 0.4) - d.z, life: rnd(0.5, 1.0), size: size * 0.45, size1: size * 1.4, alpha: 0.3, drag: 2, grav: 0.4 });
      fx.emit({ kind: Math.random() < 0.5 ? 'glint' : 'flake', x: x + rnd(-0.2, 0.2) * size, y: y + rnd(-0.2, 0.2) * size, z: z + rnd(-0.2, 0.2) * size, vx: rnd(-1, 1), vy: rnd(-1, 1), vz: rnd(-1, 1), life: rnd(0.3, 0.8), size: 0.02 + size * 0.02, size1: 0.01, alpha: 1, grav: 3 });
    }
    acc = Math.min(acc, stepL); last.copy(c.pos);
  });
  return h;
}

/** Sustained jet of freezing wind. Call `blow` every frame. */
export function jet(fx: Fx, from: Vec3, dir: Vec3, range: number, spread: number, dt: number, power = 1) {
  const sp = range * 2.2; const n = fx.n(45 * dt * (0.7 + power * 0.4)); const fl = fx.floorAt(from);
  for (let i = 0; i < n; i++) {
    const v = randDir().multiplyScalar(spread).add(dir).normalize().multiplyScalar(sp * rnd(0.7, 1.2));
    const o = rnd(0, dt);
    fx.emit({ kind: i % 3 ? 'wisp' : 'vapor', x: from.x + v.x * o, y: from.y + v.y * o, z: from.z + v.z * o, vx: v.x, vy: v.y, vz: v.z, life: rnd(0.7, 1.2), size: 0.15 + power * 0.1, size1: Math.min(5, range * spread * rnd(0.4, 0.8)) + 0.4, alpha: 0.2, drag: 2.2, floor: fl, turb: 4 });
  }
  const m = fx.n(160 * dt * (0.6 + power * 0.6)); const col = fx.lit(1.1);
  for (let i = 0; i < m; i++) {
    const v = randDir().multiplyScalar(spread * 0.9).add(dir).normalize().multiplyScalar(sp * rnd(0.8, 1.5));
    const st = i % 2 === 0;
    fx.emit({ kind: st ? 'streak' : 'glint', x: from.x, y: from.y, z: from.z, vx: v.x, vy: v.y, vz: v.z, life: rnd(0.3, 0.7), size: st ? 0.012 : 0.03, size1: st ? 0.01 : 0.02, alpha: st ? 0.5 : 1, drag: 1.5, floor: fl, ...(st ? col : {}) });
  }
}

/** Encase a body in clear ice. */
export function encase(fx: Fx, p: Vec3, radius: number, height: number, life: number, obj?: THREE.Object3D): Group {
  const g = group(); const h = height * 1.4; const w = Math.max(0.75, (radius * 1.35) / (h * 0.33));
  g.pieces.push(fx.ice('shell', p, h, { sx: w, sz: w, grow: 0.35, life, clarity: 1.6, frost: 0.22, stress: 0.2, thick: 0.6, end: 'shatter' }));
  for (let i = 0; i < 3; i++) { const a = i * 2.1 + rnd(0, 1), cx = Math.cos(a), cz = Math.sin(a); g.pieces.push(fx.ice(i ? 'slab' : 'splinter', V(p.x + cx * radius * 1.1, p.y, p.z + cz * radius * 1.1), height * rnd(0.5, 0.8), { dir: tilt(cx, cz, 0.35), grow: 0.3, delay: 0.08 * i, life, clarity: 0.9, end: 'shatter' })); }
  g.decals.push(fx.decal(p, radius * 2.5 + 1, { grow: 0.4, life: life + 3 }));
  fx.groundFog(p, radius + 1.5, 4, { alpha: 0.25 });
  fx.glints(V(p.x, p.y + height * 0.5, p.z), 16, 3, undefined, radius);
  if (obj) { const c = fx.coat(obj, height, { grow: 0.3, life, max: 0.85, opacity: 0.55 }); const st = g.stop, sh = g.shatter; g.stop = (f) => { c.stop(f); st(f); }; g.shatter = (pw) => { c.stop(0.2); sh(pw); }; }
  return g;
}

/** Ice gripping the legs. */
export function shackle(fx: Fx, p: Vec3, radius: number, life: number): Group {
  const g = group();
  for (let i = 0; i < 5; i++) { const a = i * 1.257 + rnd(); const cx = Math.cos(a), cz = Math.sin(a); g.pieces.push(fx.ice(i % 2 ? 'splinter' : 'spire', V(p.x + cx * radius, p.y, p.z + cz * radius), rnd(0.6, 1.1) * Math.max(1, radius * 1.4), { dir: tilt(-cx, -cz, 0.5), life, grow: 0.2, delay: i * 0.03, end: 'shatter' })); }
  g.decals.push(fx.decal(p, radius * 2 + 0.8, { grow: 0.3, life: life + 2 }));
  fx.groundFog(p, radius + 1, 4);
  return g;
}

/** A wall of fused ice slabs across `dir`. */
export function wall(fx: Fx, c: Vec3, dir: Vec3, width: number, h: number, life: number, o: IceOpts = {}): Group {
  const g = group(); const d = V(dir.x, 0, dir.z).normalize(), side = V(-d.z, 0, d.x);
  const n = Math.max(3, Math.round(width / (h * 0.45)));
  for (let i = 0; i < n; i++) {
    const t = i / (n - 1) - 0.5, bow = t * t * width * 0.25;
    const p = onFloor(fx, c.clone().addScaledVector(side, t * width).addScaledVector(d, -bow));
    const hh = h * (1 - Math.abs(t) * 0.7) * rnd(0.85, 1.15);
    g.pieces.push(fx.ice(i % 3 === 1 ? 'block' : i % 3 ? 'slab' : 'blade', p, i % 3 === 1 ? hh * 0.8 : hh * 1.15, { life, delay: Math.abs(t) * 0.3, grow: 0.3, dir: tilt(d.x + side.x * t, d.z + side.z * t, 0.18), sx: 1.2, ...o }));
    if (i % 2 === 0) g.pieces.push(fx.ice('splinter', p.clone().addScaledVector(d, h * 0.25), hh * 0.5, { life, delay: 0.1 + Math.abs(t) * 0.3, dir: tilt(d.x, d.z, 0.8), ...o }));
  }
  g.decals.push(fx.decal(c, width * 0.6, { life: life + 3, grow: 0.5 }));
  fx.groundFog(c, width * 0.5, 6 + width * 0.5, { alpha: 0.25 }); fx.shards(V(c.x, c.y + 0.5, c.z), 20, 6, 0.1, { spread: width * 0.3, floor: c.y });
  return g;
}

/** Falling mass of ice. */
export function fall(fx: Fx, target: Vec3, size: number, o: { height?: number; time?: number; kind?: ShapeKind; onHit?: () => void; slant?: Vec3; quietHit?: boolean; ice?: IceOpts } = {}) {
  const H = o.height ?? 30, T = o.time ?? 0.8; const start = target.clone().add(V(0, H, 0)); if (o.slant) start.add(o.slant);
  const kind = o.kind ?? 'lance'; const dir = V().subVectors(target, start).normalize();
  const b = bolt(fx, start, dir, size, { kind, ...o.ice });
  fx.run((_, t) => {
    const k = Math.min(1, t / T); b.pos.lerpVectors(start, target, k * k * 0.6 + k * 0.4);
    if (k >= 1) { b.stop(); if (!o.quietHit) impact(fx, target, Math.min(4, size * 1.2)); o.onHit?.(); return false; }
  });
  return b;
}

/** A swirling blizzard column. */
export function blizzard(fx: Fx, c: Vec3, r: number, dur: number, o: { follow?: Vec3; power?: number; height?: number } = {}): Handle & { center: Vec3 } {
  const center = c.clone(); const H = o.height ?? Math.min(30, 6 + r * 0.6), pw = o.power ?? 1;
  const field = (d: Float32Array, i: number, dt: number) => {
    const x = d[i] - center.x, z = d[i + 2] - center.z, l = Math.hypot(x, z) + 1e-3; if (l > r * 1.3 || d[i + 1] > center.y + H * 1.5) return;
    const s = (10 + r * 0.5) * pw * dt * 2.5; d[i + 3] += (-z / l - (x / l) * 0.25) * s; d[i + 5] += (x / l - (z / l) * 0.25) * s;
  };
  fx.vapor.fields.push(field); fx.bits.fields.push(field);
  const g = group();
  g.decals.push(fx.decal(center, r * 1.2, { kind: 'snow', grow: dur * 0.6, life: dur + 6, opacity: 0.8 }));
  const h = { alive: true, center, stop: (f = 1.5) => { if (!h.alive) return; h.alive = false; for (const P of [fx.vapor, fx.bits]) { const i = P.fields.indexOf(field); if (i >= 0) P.fields.splice(i, 1); } g.stop(f * 2); } };
  let acc = 0;
  fx.run((dt, t) => {
    if (!h.alive) return false;
    if (t > dur) { h.stop(); return false; }
    if (o.follow) center.lerp(o.follow, Math.min(1, dt * 3));
    const env = Math.min(1, t / 1.0, (dur - t) / 1.0 + 0.2);
    const area = Math.min(3, 0.5 + r / 12);
    const nv = fx.n(dt * 22 * area * env * pw);
    for (let i = 0; i < nv; i++) {
      const a = rnd(0, 6.283), d = r * Math.sqrt(rnd(0.05, 1)), cx = Math.cos(a), cz = Math.sin(a), s = Math.min(9, 1.5 + r * 0.22) * rnd(0.7, 1.3);
      const low = i % 3 !== 0;
      fx.emit({ kind: i % 3 ? 'wisp' : 'vapor', x: center.x + cx * d, y: center.y + (low ? s * 0.4 : rnd(1, H)), z: center.z + cz * d, vx: -cz * 12, vy: rnd(-0.5, 1), vz: cx * 12, life: rnd(1.5, 2.6), size: s * 0.7, size1: s * 1.4, alpha: low ? 0.22 : 0.12, drag: 1.2, floor: center.y });
    }
    const ns = fx.n(dt * 900 * area * env * pw); const col = fx.lit(1.4);
    for (let i = 0; i < ns; i++) {
      const a = rnd(0, 6.283), d = r * Math.sqrt(Math.random()) * 1.1, cx = Math.cos(a), cz = Math.sin(a), st = i % 2 === 0, s = rnd(0.04, 0.09) * (1 + r * 0.05);
      fx.emit({ kind: st ? 'streak' : 'flake', x: center.x + cx * d, y: center.y + Math.pow(Math.random(), 1.8) * H, z: center.z + cz * d, vx: -cz * 16, vy: -rnd(3, 8), vz: cx * 16, life: rnd(0.8, 1.6), size: st ? s * 0.5 : s, size1: st ? s * 0.5 : s, alpha: st ? 0.7 : 1, drag: 0.8, turb: 6, floor: center.y, ...(st ? col : {}) });
    }
    // flakes close to the camera sell the storm from inside
    const cp = fx.ctx.camera.position;
    if (Math.hypot(cp.x - center.x, cp.z - center.z) < r * 1.2) for (let i = fx.n(dt * 260 * env); i > 0; i--) {
      const s = rnd(0.02, 0.05); fx.emit({ kind: i % 2 ? 'streak' : 'flake', x: cp.x + rnd(-9, 9), y: cp.y + rnd(-3, 6), z: cp.z + rnd(-9, 9), vx: 10, vy: -5, vz: 6, life: rnd(0.5, 1), size: i % 2 ? s * 0.4 : s, size1: i % 2 ? s * 0.4 : s, alpha: i % 2 ? 0.6 : 0.9, drag: 0.5, ...(i % 2 ? col : {}) });
    }
    // storm ceiling
    acc += dt;
    if (acc > 0.25 && r > 10) { acc = 0; for (let i = 0; i < fx.n(3 * env + 0.5); i++) { const a = rnd(0, 6.283), d = r * Math.sqrt(Math.random()); fx.emit({ kind: 'vapor', x: center.x + Math.cos(a) * d, y: center.y + H + rnd(0, 6), z: center.z + Math.sin(a) * d, vx: -Math.sin(a) * 6, vz: Math.cos(a) * 6, life: 3.5, size: r * 0.35, size1: r * 0.5, alpha: 0.5, drag: 0.5, r: 0.62, g: 0.66, b: 0.72 }); } }
  });
  return h;
}

/** Plates of ice floating on water. */
export function floes(fx: Fx, c: Vec3, r: number, life = 12, g = group()): Group {
  g.decals.push(fx.decal(c, r, { kind: 'sheet', grow: 1.2, life }));
  const n = Math.round(4 + r * 0.8);
  for (let i = 0; i < Math.min(n, 24); i++) {
    const a = rnd(0, 6.283), d = r * Math.sqrt(rnd(0.1, 0.8)); const p = V(c.x + Math.cos(a) * d, c.y + 0.05, c.z + Math.sin(a) * d);
    if (fx.ctx.world?.isWater && !fx.ctx.world.isWater(p.x, p.z)) continue;
    g.pieces.push(fx.ice('floe', p, rnd(0.6, 1.6) * Math.min(3, 0.6 + r * 0.12), { life, delay: (d / r) * 1.0, grow: 0.5, dir: tilt(rnd(-1, 1), rnd(-1, 1), 0.12), frost: 0.5, end: 'sink' }));
  }
  fx.groundFog(c, r, 6 + r * 0.5, { life: 3.5, alpha: 0.28 });
  return g;
}

/** Frost creeping over nearby walls, found by probing outward. */
export function frostWalls(fx: Fx, c: Vec3, r: number, n = 6, life = 10) {
  const w = fx.ctx.world; if (!w?.raycast) return;
  const o = V(c.x, c.y + 1.5, c.z);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * 6.283 + rnd(-0.3, 0.3); const hit = w.raycast(o, V(Math.cos(a), rnd(-0.05, 0.12), Math.sin(a)).normalize(), r);
    if (!hit || Math.abs(hit.normal.y) > 0.5) continue;
    let s = Math.min(4, 1.5 + r * 0.15) * rnd(0.7, 1.2);
    const side = V(-hit.normal.z, 0, hit.normal.x).normalize(), back = hit.normal.clone().negate();
    // shrink until the patch lies on solid wall
    const solid = (k: number) => [[1.5, 0], [-1.5, 0], [0, 1], [1.5, 0.8], [-1.5, 0.8]].every(([a, b]) => { const q = hit.point.clone().addScaledVector(side, a * k).addScaledVector(UP, b * k).addScaledVector(hit.normal, 1); const h2 = w.raycast(q, back, 2); return !!h2 && h2.normal.dot(hit.normal) > 0.8; });
    while (s > 1.2 && !solid(s * 0.7)) s *= 0.6;
    if (s > 1.2) fx.decal(hit.point, s, { normal: hit.normal, grow: 1.2, delay: (hit.dist / r) * 0.6, life, opacity: 0.35, stretch: 1.5, along: side });
  }
}

/** Lingering cold breath over an area. */
export function linger(fx: Fx, c: Vec3, r: number, dur: number, rate = 6): Handle {
  const h: Handle = { alive: true, stop: () => { h.alive = false; } }; const p = c.clone();
  fx.run((dt, t) => { if (!h.alive || t > dur) { h.alive = false; return false; } const n = fx.n(rate * dt) / Math.max(fx.scale, 0.1); if (n > 0) fx.groundFog(p, r, n, { speed: 0.8, life: 3, alpha: 0.22, size: Math.min(4, 0.8 + r * 0.25) }); });
  return h;
}
