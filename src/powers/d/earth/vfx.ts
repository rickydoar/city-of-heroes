import { v3, rnd, TAU, lerp, yawOf, DUST_DARK, type Fx, type V3, type Palette, type Rock } from '../fx';

const side = (d: V3) => v3(-d.z, 0, d.x);

/**
 * Tear a fissure from `a` along `dir`. At low mastery a cracked seam with a few shards;
 * at high mastery an open chasm flanked by heaved road slabs and towering crags.
 */
export function fissure(fx: Fx, a: V3, dir: V3, len: number, m: number, o: { speed?: number; heat?: Palette; onStep?: (p: V3, i: number, w: number) => void; onEnd?: (p: V3) => void; scale?: number; finale?: boolean; life?: number } = {}) {
  const sc = o.scale ?? 1; const speed = o.speed ?? lerp(28, 70, m);
  const w = lerp(0.35, 3.4, m * m * 0.6 + m * 0.4) * sc; // half width of the opening
  const start = fx.ground(a); const s = side(dir);
  // At high mastery the split runs on past the eruption point.
  let tail = o.finale !== false && m > 0.35 ? len * 0.45 * m : 0;
  const world = fx.ctx.world;
  if (tail > 0 && world?.raycast) { const hit = world.raycast(v3(start.x, start.y + 2, start.z), dir, len + tail); if (hit && hit.surface !== 'water' && Math.abs(hit.normal.y) < 0.6) tail = Math.max(0, hit.dist - len); }
  const total = len + tail; const end = start.clone().addScaledVector(dir, total);
  const life = o.life ?? 6 + m * 8;
  const ch = fx.chasm(start, end, w, { manual: true, life, heat: o.heat?.mid, depth: w * 3 + 1 });
  const stepLen = lerp(1.4, 4.6, m) * Math.max(0.7, sc);
  let next = 0, i = 0, done = false;
  const big = m > 0.35;
  const step = (d: number) => {
    const g = ch.at(d); const idx = i++;
    const grow = d > len ? 1.1 - 0.6 * ((d - len) / Math.max(tail, 1)) : 0.75 + 0.4 * (d / len);
    for (const sg of [-1, 1]) {
      // heaved slabs hinged on the outer edge, inner edge lifted
      const sz = (w * rnd(0.85, 1.25) + 0.4) * grow;
      const q = fx.ground(g.clone().addScaledVector(s, sg * (w * 1.15 + sz * 0.8)).addScaledVector(dir, rnd(-0.5, 0.5) * stepLen));
      const tilt = rnd(0.45, 1.0);
      fx.rocks.erupt(q, { shape: 'roadslab', width: sz, height: sz * rnd(0.8, 1.1), dir: v3(s.x * sg * tilt + dir.x * rnd(-0.3, 0.3), 1, s.z * sg * tilt + dir.z * rnd(-0.3, 0.3)), hold: life * rnd(0.7, 0.95), sink: 1.5, rise: 0.2, glow: o.heat?.mid });
      if (big && Math.random() < 0.35) { const q2 = fx.ground(q.clone().addScaledVector(s, sg * sz * 1.5)); fx.rocks.erupt(q2, { shape: 'roadslab', width: sz * 0.6, height: sz * 0.8, dir: v3(s.x * sg * 0.4, 1, s.z * sg * 0.4), hold: life * 0.8, sink: 1.5, delay: 0.08 }); }
      if (idx % 3 === (sg > 0 ? 1 : 0)) {
        const out = v3(s.x * sg + dir.x * rnd(0.2, 1.2), 0, s.z * sg + dir.z * rnd(0.2, 1.2)).normalize(); const L = (2 + w * 3.5) * rnd(0.7, 1.4);
        fx.decal(g.clone().addScaledVector(out, w + L * 0.8), { kind: 'fissure', size: 0.8 + w * 0.7, len: L * 0.8, yaw: yawOf(out), life: life + 2, grow: 0.35, glow: o.heat?.mid });
      }
    }
    const every = len > 60 ? 4 : 3;
    if (idx % every === every - 1 && d < len * 0.85 && (!big || d > len * 0.3)) {
      const sg = Math.floor(idx / every) % 2 ? 1 : -1;
      const h = lerp(1.6, 16, m) * sc * grow * rnd(0.75, 1.25);
      const q = g.clone().addScaledVector(s, sg * (w * 1.8 + h * 0.4));
      const lean = v3(dir.x * 0.25 + s.x * sg * 0.4, 1, dir.z * 0.25 + s.z * sg * 0.4);
      if (big) fx.crag(q, h, { dir: lean, n: m > 0.7 ? 3 : 2, hold: life * 0.6, glow: o.heat?.mid, delay: 0.1 });
      else fx.spike(q, h, { dir: lean, hold: 2.5, glow: o.heat?.mid, cluster: 1 });
    }
    const k = 0.5 + w;
    fx.rocks.debris(g, 5 + 8 * m, 8 + 16 * m, 0.12 + w * 0.16, { radius: w, glow: o.heat?.mid, trail: 0.05 + 0.08 * m, spread: 0.6 });
    if (big) fx.rocks.debris(g, 2 + 3 * m, 10 + 12 * m, 0.3 + w * 0.25, { shape: 'roadslab', radius: w, spread: 0.7 });
    fx.ejecta(g, 3 + 2 * m, 8 + 12 * m, 0.6 + k * 0.4, { radius: w });
    for (const sg of [-1, 1]) fx.dust(g.clone().addScaledVector(s, sg * w * 1.5), 0.8 + 0.3 * m, 3 + 5 * m, 0.6 + k * 0.45, { dir: v3(s.x * sg, 0.3, s.z * sg), spread: 0.6, up: 0.2, life: [1.2, 2 + m * 0.5], alpha: 0.35 });
    if (o.heat) { fx.flames(g, o.heat, 4, 5, k); if (idx % 3 === 0) fx.light(v3(g.x, g.y + 2, g.z), o.heat.mid, 60, 18, 1); }
    if (d <= len) o.onStep?.(g, idx, w);
  };
  fx.run((dt) => {
    ch.front = Math.min(total + 6, ch.front + speed * dt);
    while (next <= Math.min(total, ch.front)) { step(next); next += stepLen; }
    if (!done && ch.front >= len) {
      done = true; const e = ch.at(tail > 0 ? len : len * 0.93);
      if (o.finale !== false) eruption(fx, e, m, { heat: o.heat, scale: sc, dir, split: tail > 0 });
      o.onEnd?.(e);
    }
    return ch.front < total + 6;
  });
  return ch;
}

/** Climactic burst of bedrock scaled by mastery. */
export function eruption(fx: Fx, at: V3, m: number, o: { heat?: Palette; scale?: number; dir?: V3; onBurst?: () => void; split?: boolean } = {}) {
  const g = fx.ground(at); const sc = o.scale ?? 1; const r = lerp(3, 13, m) * sc; const h = lerp(3, 32, m * m * 0.5 + m * 0.5) * sc;
  fx.quake(g, r, { heat: o.heat, slabs: 6 + 10 * m, debris: 14 + 50 * m, dust: 0.4 });
  const lean = o.dir ? v3(o.dir.x * 0.2, 1, o.dir.z * 0.2) : undefined;
  if (m < 0.3) { fx.spike(g, h, { dir: lean, hold: 2.5, glow: o.heat?.mid, cluster: 2, shatter: !!o.onBurst, onEnd: undefined }); if (o.onBurst) fx.after(2.7, o.onBurst); return; }
  const hold = o.onBurst ? 1.3 : 5;
  // With a chasm running through, the mass splits into two shoulders flanking the opening.
  const sd = o.dir ? side(o.dir) : v3(1, 0, 0);
  const root = o.split ? fx.ground(g.clone().addScaledVector(sd, r * 0.75)) : g;
  if (o.split) fx.crag(g.clone().addScaledVector(sd, -r * 0.75).addScaledVector(o.dir ?? sd, r * 0.3), h * 0.75, { dir: v3(-sd.x * 0.35, 1, -sd.z * 0.35), n: 4, hold, glow: o.heat?.mid, delay: 0.08 });
  fx.crag(root, h, { dir: o.split ? v3(sd.x * 0.3, 1, sd.z * 0.3) : lean, n: 6, hold, glow: o.heat?.mid, onEnd: o.onBurst ? () => {
    for (let i = 1; i <= 5; i++) fx.shatter(v3(root.x, g.y + (h * i) / 6, root.z), h * 0.08, o.heat?.mid);
    fx.rocks.debris(v3(root.x, g.y + h * 0.5, root.z), 24, 14 + h * 0.5, h * 0.045, { shape: 'boulder', radius: h * 0.12, trail: 0.3, spread: 1.2 });
    fx.sound('collapse', g, 1, 0.7); o.onBurst!();
  } : undefined });
  for (let i = 0; i < 4 + m * 6; i++) { let a = rnd(0, TAU); const d = r * rnd(0.45, 0.9); if (o.split && o.dir) { const along = Math.cos(a) * o.dir.x + Math.sin(a) * o.dir.z; if (Math.abs(along) > 0.75) a += 0.9; } fx.crag(v3(g.x + Math.cos(a) * d, g.y, g.z + Math.sin(a) * d), h * rnd(0.2, 0.4), { dir: v3(Math.cos(a) * 0.7, 1, Math.sin(a) * 0.7), n: 1, hold: 4, delay: 0.1 + d / r * 0.3, glow: o.heat?.mid }); }
  for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU + rnd(0, 0.6), out = v3(Math.cos(a), 0, Math.sin(a)); fx.decal(g.clone().addScaledVector(out, r * 1.3), { kind: 'fissure', size: r * 0.25, len: r * 0.6, yaw: yawOf(out), life: 14, grow: 0.5, glow: o.heat?.mid }); }
  fx.rocks.debris(g, 10 + 16 * m, 16 + 14 * m, 0.4 + 0.7 * m, { shape: 'boulder', radius: r * 0.4, trail: 0.35, up: 1.3, life: 4.5, glow: o.heat?.mid });
  fx.rocks.debris(g, 8 + 10 * m, 14 + 10 * m, 0.5 + 0.6 * m, { shape: 'roadslab', radius: r * 0.5, up: 1.2, life: 4 });
  fx.plume(o.dir ? g.clone().addScaledVector(o.dir, r * 0.8) : g, r * 0.6, h * 1.8, 1.2 + m);
  fx.wave(v3(g.x, g.y + 2, g.z), r * 2.2, 0.8, 1.2);
}

export interface Wall { rocks: Rock[]; a: V3; b: V3; mid: V3; n: V3; h: number; len: number; drop(): void; alive: boolean }
/** Raise a rampart of interlocked bedrock across `n`. */
export function raiseWall(fx: Fx, mid: V3, n: V3, len: number, h: number, life: number, o: { arc?: number; heat?: Palette; spiky?: boolean } = {}): Wall {
  const s = side(n); const rocks: Rock[] = []; const count = Math.max(3, Math.round(len / (h * 0.45)));
  const at = (f: number) => { const x = (f - 0.5) * len; return fx.ground(mid.clone().addScaledVector(s, x).addScaledVector(n, -(o.arc ?? 0) * (x * x) / len)); };
  for (let i = 0; i < count; i++) {
    const f = (i + 0.5) / count; const p = at(f); const edge = 1 - Math.abs(f - 0.5) * 0.7;
    const delay = Math.abs(f - 0.5) * 0.25;
    const hh = h * edge * rnd(0.9, 1.15);
    const sp = o.spiky ? i % 2 === 0 : i % 3 === 1;
    rocks.push(fx.rocks.erupt(p, { shape: 'crag', height: hh * (sp ? 1.9 : 1.5), width: h * (sp ? rnd(1.3, 1.6) : rnd(1.8, 2.2)), tilt: 0.16, hold: life, rise: 0.3, delay, glow: o.heat?.mid, sink: 0.9 }));
    rocks.push(fx.rocks.erupt(p.clone().addScaledVector(n, h * 0.22), { shape: 'boulder', height: h * rnd(0.3, 0.42), hold: life, rise: 0.3, delay: delay + 0.05, tilt: 0.5 }));
    fx.after(delay, () => { fx.dust(p, 1.5, 4, h * 0.25, { alpha: 0.3 }); fx.ejecta(p, 3, 8, h * 0.3); fx.rocks.debris(p, 4, 8, h * 0.05); });
  }
  fx.decal(mid, { kind: 'fissure', size: h * 0.8, len: len * 0.55, yaw: yawOf(s), life: life + 4 });
  const w: Wall = { rocks, a: at(0), b: at(1), mid: mid.clone(), n: n.clone(), h, len, alive: true, drop() {
    if (!w.alive) return; w.alive = false;
    for (const r of rocks) if (r.alive) { r.kill(); }
    for (let i = 0; i < count; i += 1) fx.shatter(at((i + 0.5) / count).setY(mid.y + h * 0.4), h * 0.3);
  } };
  fx.after(life + 0.3, () => { w.alive = false; });
  return w;
}

/** Churning sinkhole. */
export function sinkhole(fx: Fx, c: V3, r: number, dur: number, heat?: Palette) {
  const g = fx.ground(c);
  fx.decal(g, { kind: 'cracks', size: r * 1.45, life: dur + 5, alpha: 0.85 });
  const d = fx.decals.add(v3(g.x, g.y + 0.09, g.z), { kind: 'sand', size: r * 1.15, life: dur + 1, grow: 0.6, spin: 1.6, glow: heat?.mid, glowLife: dur });
  const rocks: Rock[] = []; const n = Math.round(10 + r * 2.2);
  for (let i = 0; i < fx.n(n) + 4; i++) {
    const a0 = rnd(0, TAU), ph = Math.random(), sz = r * rnd(0.04, 0.11);
    rocks.push(fx.rocks.add(i % 3 ? 'chunk' : 'roadslab', g, sz, (k, dt) => {
      const f = (ph + k.t * 0.22) % 1; const rad = r * (1 - f) * 0.95 + 0.2; const a = a0 + k.t * (0.8 + f * 2.5);
      k.pos.set(g.x + Math.cos(a) * rad, g.y + sz * 0.2 - f * f * sz, g.z + Math.sin(a) * rad);
      k.quat.x += dt * (1 + f * 3); k.quat.z += dt; k.quat.normalize();
      k.scale.setScalar(sz * Math.min(1, k.t * 3, (1 - f) * 5) + 0.001);
    }, sz < 0.7));
  }
  for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; fx.rocks.erupt(fx.ground(v3(g.x + Math.cos(a) * r, g.y, g.z + Math.sin(a) * r)), { shape: 'roadslab', width: r * 0.16, height: r * 0.16, dir: v3(-Math.cos(a) * 0.7, 1, -Math.sin(a) * 0.7), hold: dur, delay: i * 0.02 }); }
  fx.dustRing(g, r, 14, r * 0.16, { alpha: 0.3 });
  const stop = fx.during(dur, (dt) => {
    for (let i = fx.n(dt * 30); i > 0; i--) {
      const a = rnd(0, TAU), rad = r * rnd(0.5, 1.05);
      fx.s({ x: g.x + Math.cos(a) * rad, y: g.y + 0.4, z: g.z + Math.sin(a) * rad, vx: -Math.cos(a) * rad * 0.7, vy: rnd(0.3, 1.5), vz: -Math.sin(a) * rad * 0.7, life: rnd(1, 1.6), size: r * 0.08, size1: r * 0.2, color: 0x7a6c5c, alpha: 0.25, spr: 'wisp', spin: 1, floor: g.y }, { x: g.x, z: g.z, w: 1.8 });
    }
    if (heat) fx.embers(g, heat, dt * 30, 4, { radius: r * 0.6, up: 1 });
  });
  return () => { stop(); rocks.forEach((k) => k.kill()); d.life = Math.min(d.life, d.t + 1.2); };
}

/** Expanding rings of rupturing ground for the ultimate. */
export function upheavalRing(fx: Fx, c: V3, r: number, m: number, heat?: Palette) {
  const n = Math.round(6 + r * 0.7);
  for (let i = 0; i < n; i++) {
    const a = (i / n) * TAU + rnd(-0.2, 0.2); const p = fx.ground(v3(c.x + Math.cos(a) * r * rnd(0.9, 1.1), c.y, c.z + Math.sin(a) * r * rnd(0.9, 1.1)));
    const h = rnd(3, 7) * (0.7 + m * 0.8);
    if (i % 2) fx.spike(p, h, { dir: v3(Math.cos(a) * 0.5, 1, Math.sin(a) * 0.5), hold: rnd(2.5, 4), glow: heat?.mid, cluster: 1 });
    else { fx.rocks.erupt(p, { shape: 'slab', height: h * 0.45, width: h * 0.4, dir: v3(Math.cos(a), 1, Math.sin(a)), hold: 4, sink: 1.2, glow: heat?.mid }); fx.ejecta(p, 6, 14, 1.6); fx.dust(p, 3, 5, 2.4); fx.rocks.debris(p, 6, 14, 0.35); }
    if (i % 3 === 0) fx.decal(p, { size: 5, life: 12, glow: heat?.mid });
  }
  fx.dustRing(c, r * 1.1, 30, 3, { radius: r });
}

export function sandBlast(fx: Fx, from: V3, dir: V3, range: number, n = 20) {
  fx.burst(from, { n, speed: [range * 1.2, range * 2.4], dir, spread: 0.4, size: [0.4, 0.9], grow: 4, smoke: true, spr: 'wisp', color: 0x9a8468, alpha: 0.5, life: [0.6, 1.2], drag: 2.2 });
  fx.burst(from, { n: n * 2, speed: [range * 1.5, range * 3], dir, spread: 0.4, size: [0.03, 0.07], grow: 1, smoke: true, spr: 'grit', color: DUST_DARK, alpha: 0.9, life: [0.4, 0.8], drag: 1.5, grav: 4 });
}
