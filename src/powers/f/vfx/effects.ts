import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import { Fx, V, col, randDir, rnd, setBeam, type Col, type Handle } from './fx';

export interface Palette { main: Col; hot: Col; deep: Col; smoke: Col }
export const VOLT: Palette = { main: 0x7aa6ff, hot: 0xe6eeff, deep: 0x8a78e0, smoke: 0x4a4a4e };
export const GAMMA: Palette = { main: 0x7fd65a, hot: 0xf4ffd0, deep: 0x3f9c78, smoke: 0x4c4d45 };
export const FIRE: Palette = { main: 0xff7a2a, hot: 0xffd9a0, deep: 0xc8401a, smoke: 0x35312e };
export const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

/** Electric impact: flash, sparks, crawling arcs, scorch. s ~ 0.5 small .. 3 huge */
export function zapImpact(fx: Fx, p: Vec3, s = 1, pal: Palette = VOLT, ground?: number) {
  fx.flash(p, pal.main, 1.6 * s, 0.2, 2.2);
  fx.flash(p, pal.hot, 0.7 * s, 0.1, 6);
  fx.sparks(p, pal.main, 16 * s, 9 + 5 * s);
  for (let i = 0; i < 2 + s * 2; i++) fx.bolt(p, randDir().multiplyScalar(rnd(0.7, 1.8) * s).add(p), { color: pal.main, width: 0.06 * Math.sqrt(s) + 0.04, life: rnd(0.08, 0.22), jag: 0.28, branches: 2 });
  fx.light(p, pal.main, 1.5 * s, 12 + 6 * s, 0.25);
  if (s > 0.8) fx.smokePuff(p, 0.5 * s, 2, pal.smoke, 1.8, 0.35);
  if (ground !== undefined && p.y - ground < 2.5 * s) {
    const g = V(p.x, ground, p.z);
    fx.decal('scorch', g, 1.2 + s * 1.4, { color: 0xff8a40, color2: pal.hot, life: 8, power: 3, fadeOut: 3 });
    if (s >= 1.5) {
      fx.distort(V(g.x, g.y + 1, g.z), 5 * s, 0.8, 0.5);
      for (let i = 0; i < 5 + s * 2; i++) { const a = rnd(0, 6.28), l = rnd(2, 5) * s; fx.bolt(V(g.x, g.y + 0.1, g.z), V(g.x + Math.cos(a) * l, g.y + 0.08, g.z + Math.sin(a) * l), { color: pal.main, width: 0.14, life: rnd(0.25, 0.5), flat: true, jag: 0.22, branches: 3, grow: 0.06 }); }
    }
  }
}

/** Sky-to-ground lightning strike. s 1..5 */
export function skyStrike(fx: Fx, g: Vec3, s = 1, pal: Palette = VOLT, height = 80) {
  const top = V(g.x + rnd(-0.12, 0.12) * height, g.y + height, g.z + rnd(-0.12, 0.12) * height);
  const w = Math.min(1, height / 50) * 0.7 + 0.3;
  fx.bolt(top, g, { color: pal.main, width: 0.9 * s * w, life: 0.5 + s * 0.08, jag: 0.13, branches: 9, grow: 0.07, restrike: 0.08, intensity: 5 });
  for (let i = 1.5; i < s; i++) fx.bolt(top, V(g.x + rnd(-1.5, 1.5) * s, g.y, g.z + rnd(-1.5, 1.5) * s), { color: pal.main, width: 0.5 * s * w, life: 0.35, jag: 0.15, branches: 5, grow: 0.09 });
  fx.after(0.06, () => {
    const c = V(g.x, g.y + 0.6, g.z);
    zapImpact(fx, c, 1.5 + s, pal, g.y);
    fx.flash(V(g.x, g.y + 2 * s, g.z), pal.main, 4 * s, 0.3, 0.8);
    fx.burst(c, { kind: 'streak', count: 14 * s, color: 0xffb070, speed: [15, 40], up: 0.8, life: [0.3, 0.8], size: 0.04, intensity: 8, drag: 1, gravity: 15 });
    fx.burst(c, { kind: 'fire', count: 2 + s, color: 0xff9a50, speed: [2, 5 * s], up: 0.6, life: [0.25, 0.45], size: [0.4 * s, 0.8 * s], size1: 2, intensity: 1.3, drag: 3 });
    fx.dust(g, 3.5 * s, 12);
    fx.rubble(g, 8 * s, 8 + 3 * s, 0.1 + 0.06 * s);
    fx.after(0.2, () => fx.smokePuff(c, 1.3 * s, 5, pal.smoke, 3.5));
    fx.haze(V(g.x, g.y + 2, g.z), 3 * s, 0.5, 2);
    fx.light(V(g.x, g.y + 5, g.z), pal.main, 5 * s, 40 + 10 * s, 0.45);
    fx.sfx?.shockwave(c, 0.25 * s, 0.4, 8 * s);
  });
  fx.sound('thunder', g, Math.min(1, 0.5 + s * 0.2), rnd(0.9, 1.15));
}

/** Layered explosion. r = radius in meters. */
export function explosion(fx: Fx, p: Vec3, r: number, pal: Palette = GAMMA, ground = p.y) {
  const g = V(p.x, ground, p.z), c = V(p.x, Math.max(p.y, ground + r * 0.3), p.z);
  fx.flash(c, pal.hot, r * 1.6, 0.25, 4);
  fx.flash(c, pal.main, r * 3, 0.5, 1.2);
  fx.shell('fireball', c, r * 0.45, { color: pal.main, color2: pal.hot, life: 0.9 + r * 0.06, grow: 2.3, power: 2 });
  fx.distort(c, r * 2.6, 1.2, 0.6);
  fx.haze(V(c.x, c.y + r * 0.5, c.z), r * 1.5, 0.6, 2.5);
  fx.burst(c, { kind: 'streak', count: 14 + r * 2, color: pal.hot, speed: [r * 3, r * 7], life: [0.25, 0.6], size: 0.03 + r * 0.006, intensity: 7, drag: 2.5, gravity: 6 });
  fx.sparks(c, pal.main, 24 + r * 3, 12 + r * 2);
  fx.burst(c, { kind: 'ember', count: 10 + r * 2, color: pal.main, speed: [2, r * 2], life: [1, 3], size: 0.06, intensity: 6, gravity: -1, spread: r * 0.5 });
  fx.after(0.5, () => fx.smokePuff(V(c.x, c.y + r * 0.4, c.z), r * 0.55, 4 + r * 0.6, pal.smoke, 3.5 + r * 0.15, 0.5));
  if (p.y - ground < r) {
    fx.decal('ring', g, r * 2, { color: pal.main, color2: pal.hot, life: 0.8, power: 2 });
    fx.decal('scorch', g, r * 1.3, { color: pal.main, color2: pal.hot, life: 12, power: 3, fadeOut: 4 });
    fx.dust(g, r * 1.2, 14 + r);
    fx.rubble(g, 10 + r * 2, 8 + r * 1.5, 0.08 + r * 0.03);
  }
  fx.light(V(c.x, c.y + r * 0.4, c.z), pal.main, 3 + r * 0.5, r * 6 + 10, 1);
  fx.sfx?.shockwave(c, Math.min(1, 0.2 + r * 0.06), 0.6, r * 2);
  fx.sound(r > 8 ? 'explosion.large' : 'explosion.small', c);
}

/** Mushroom cloud. r ~ cap radius. */
export function mushroom(fx: Fx, g: Vec3, r: number, pal: Palette = GAMMA, life = 10) {
  const H = r * 1.9;
  const c = V(g.x, g.y + r * 0.3, g.z);
  fx.flash(c, 0xffffff, r * 5, 1, 6);
  fx.flash(c, pal.main, r * 4, 1.5, 1);
  fx.shell('fireball', c, r * 0.35, { color: pal.main, color2: pal.hot, grow: 2, life: 1.1, power: 2.2 });
  fx.distort(c, r * 5, 1.6, 1.4);
  fx.decal('ring', g, r * 4, { color: pal.main, color2: pal.hot, life: 1.8, power: 1.2 });
  fx.decal('molten', g, r * 1.1, { color: pal.deep, color2: pal.main, life: life + 6, power: 1.4, fadeOut: 4 });
  fx.decal('scorch', g, r * 2.6, { color: pal.main, color2: pal.hot, life: life + 8, power: 3, fadeOut: 5 });
  const rise = (t: number) => 1 - Math.pow(1 - Math.min(1, t / (life * 0.6)), 3);
  const heat = (t: number) => 0.45 + 2.4 * Math.exp(-t / (life * 0.25));
  const ease = (t: number) => Math.min(1, 0.3 + t / 1.0);
  const capY = (t: number) => g.y + r * 0.4 + H * rise(t);
  const capS = (t: number) => r * (0.4 + 0.6 * rise(t)) * ease(t);
  const smoke = new THREE.Color(pal.smoke).lerp(new THREE.Color(0x5a5048), 0.6);
  fx.cloud(g, r * 0.7, { torus: true, color: pal.main, color2: smoke, life, fadeIn: 0.3, fadeOut: 3.5, dark: 1, spin: 0.15,
    update: (h) => { const s = capS(h.t) * 1.05; h.pos.y = capY(h.t); h.obj.scale.set(s, s * 0.85, s); h.u.uPower.value = heat(h.t); } });
  const puffs = Math.round(8 + 8 * fx.scale);
  for (let i = 0; i < puffs; i++) {
    const a = (i / puffs) * Math.PI * 2 * 2.4, f = i / puffs, off = 0.15 + f * 0.95, yo = 0.5 - f * f * 0.6 + rnd(-0.08, 0.08), sz = rnd(0.42, 0.58);
    fx.cloud(g, 1, { color: pal.main, color2: smoke, life: life * rnd(0.92, 1.05), fadeIn: 0.4, fadeOut: 3.5, dark: 1,
      update: (h) => { const s = capS(h.t), aa = a + h.t * 0.08; h.pos.set(g.x + Math.cos(aa) * s * off, capY(h.t) + yo * s, g.z + Math.sin(aa) * s * off); h.obj.scale.setScalar(s * sz); h.u.uPower.value = heat(h.t) * (f > 0.6 ? 0.8 : 0.25); } });
  }
  const stems = 9;
  for (let i = 0; i < stems; i++) {
    const f = i / stems, jx = rnd(-0.06, 0.06), jz = rnd(-0.06, 0.06);
    fx.cloud(g, 1, { color: pal.main, color2: smoke, life, fadeIn: 0.8, fadeOut: 3.5, dark: 1,
      update: (h) => { const k = rise(h.t); h.pos.set(g.x + jx * r, g.y + (capY(h.t) - g.y) * f, g.z + jz * r); const w = r * (0.55 - Math.sin(Math.min(1, f * 1.1) * 3.14) * 0.27) * (0.6 + 0.4 * k); h.obj.scale.set(w, w * 1.1, w); h.u.uPower.value = heat(h.t) * (1.0 - f * 0.8); } });
  }
  // condensation collar
  fx.after(0.8, () => fx.cloud(V(g.x, g.y + H * 0.55, g.z), r * 0.6, { torus: true, color: pal.hot, color2: 0x8a8a88, life: 3, grow: 1.8, dark: 0.22, fadeIn: 0.5, fadeOut: 2.5, update: (h) => { h.obj.scale.y = h.obj.scale.x * 0.35; } }));
  for (let i = 0; i < 2; i++) fx.after(0.4 + i * 0.5, () => fx.dust(g, r * (1.4 + i * 0.6), 18, 0x6a6258, 0.4));
  fx.burst(c, { kind: 'streak', count: 90, color: 0xffc890, speed: [r * 3, r * 8], life: [0.5, 1.5], size: r * 0.006 + 0.05, intensity: 8, drag: 1.5, gravity: 9, up: 0.5 });
  fx.burst(c, { kind: 'ember', count: 120, color: pal.main, speed: [r, r * 4], life: [2, 5], size: 0.15, intensity: 6, gravity: -2, spread: r, up: 0.5 });
  fx.rubble(g, 50, 20 + r, 0.2 + r * 0.015);
  fx.haze(V(g.x, g.y + r, g.z), r * 2.5, 0.8, 5);
  fx.light(V(g.x, g.y + r, g.z), pal.main, 8, r * 6, 4);
  fx.run((dt, t) => {
    if (t > life * 0.5) return false;
    if (Math.random() < dt * 6) { const s = capS(t), o = V(g.x, capY(t), g.z); const a = randDir().multiplyScalar(s); a.y *= 0.4; const b = randDir().multiplyScalar(s * 1.2); b.y = -Math.abs(b.y); fx.bolt(o.clone().add(a), o.clone().add(b), { color: pal.hot, width: r * 0.03, life: 0.2 }); }
  });
  fx.sound('explosion.large', g, 1, 0.6);
}

/** Storm cloud deck. `follow` optionally drags it horizontally. */
export function stormCloud(fx: Fx, center: Vec3, r: number, life: number, pal: Palette = VOLT, follow?: Vec3) {
  const puffs: Handle[] = [];
  const n = Math.round(16 + 20 * fx.scale);
  const f0 = follow?.clone() ?? V();
  for (let i = 0; i < n; i++) {
    const a = rnd(0, 6.28), d = Math.sqrt(Math.random()) * r, s = r * rnd(0.32, 0.5) * (1.15 - (d / r) * 0.4);
    const p = V(center.x + Math.cos(a) * d, center.y + rnd(-0.08, 0.1) * r + (1 - d / r) * r * 0.25, center.z + Math.sin(a) * d);
    puffs.push(fx.cloud(p, s, { color: pal.main, color2: i % 3 ? 0x3a3d44 : 0x4a4d55, life, fadeIn: 1.5, fadeOut: 2, dark: 0.95, power: 0,
      update: (h, dt) => {
        h.u.uT.value = Math.max(0, h.u.uT.value - dt * 5); const k = 0.6 + 0.4 * Math.min(1, h.t / 2);
        h.obj.scale.set(s * 1.2 * k, s * 0.75 * k, s * 1.2 * k); h.obj.rotation.y += dt * 0.05;
        if (follow) { h.pos.x = p.x + follow.x - f0.x; h.pos.z = p.z + follow.z - f0.z; }
      } }));
  }
  const flashAt = (p: Vec3) => { for (const h of puffs) { const d = Math.hypot(h.pos.x - p.x, h.pos.z - p.z); h.u.uT.value = Math.max(h.u.uT.value, 1.3 - d / (r * 0.4)); } };
  let dead = false;
  fx.run((dt, t) => {
    if (dead || t > life - 1) return false;
    if (Math.random() < dt * 4) { const a = puffs[(Math.random() * n) | 0].pos, b = puffs[(Math.random() * n) | 0].pos; flashAt(a); if (Math.random() < 0.5) fx.bolt(V(a.x, a.y - r * 0.15, a.z), V(b.x, b.y - r * 0.15, b.z), { color: pal.main, width: r * 0.015, life: 0.2, branches: 5 }); }
  });
  return { flashAt, stop: () => { dead = true; puffs.forEach((h) => h.stop(1.2)); } };
}

/** Lingering contamination: stained ground, low glowing vapour, heat shimmer, drifting motes. */
export function radZone(fx: Fx, g: Vec3, r: number, life: number, pal: Palette = GAMMA, follow?: Vec3) {
  const at = follow ?? g.clone();
  const upd = follow ? (h: Handle) => { h.pos.set(at.x, at.y + 0.07, at.z); } : undefined;
  const hs = [fx.decal('zone', at, r, { color: pal.main, color2: pal.hot, life, power: r > 12 ? 1.1 : 1.8, fadeIn: 0.5, fadeOut: 1.5, update: upd })];
  const l = fx.light(V(at.x, at.y + 3, at.z), pal.main, 1.2, r * 2.5, Infinity);
  let dead = false; const c1 = col(pal.main), c2 = col(pal.smoke).clone().lerp(new THREE.Color(0.3, 0.3, 0.3), 0.5), glow = c1.clone().multiplyScalar(0.9);
  let hz = 0;
  fx.run((dt, t) => {
    if (dead || t > life) { l?.release(); return false; }
    l?.position.set(at.x, at.y + 3, at.z);
    if ((hz -= dt) <= 0) { hz = 1.5; fx.haze(V(at.x, at.y + r * 0.25, at.z), r, 0.35, 3); }
    for (let i = fx.n((5 + r * 2.2) * dt); i > 0; i--) {
      const a = rnd(0, 6.28), d = Math.sqrt(Math.random()) * r * 0.85;
      const p = V(at.x + Math.cos(a) * d, at.y + 0.2, at.z + Math.sin(a) * d);
      const roll = Math.random();
      if (roll < 0.6) fx.emit({ kind: 'ember', p, v: V(rnd(-0.3, 0.3), rnd(0.6, 2.2), rnd(-0.3, 0.3)), life: rnd(1.5, 3), size: rnd(0.025, 0.06), color: c1, intensity: 7 });
      else if (roll < 0.8) fx.emit({ kind: 'wisp', p: p.setY(p.y + 0.5), v: V(0, rnd(0.4, 1.2), 0), life: rnd(1.5, 2.5), size: r * 0.15 + 0.4, size1: r * 0.3 + 0.8, color: c1, intensity: 0.8 });
      else fx.emit({ kind: 'smoke', p: p.setY(p.y + 0.4), v: V(rnd(-0.4, 0.4), rnd(0.3, 0.8), rnd(-0.4, 0.4)), life: rnd(2.5, 4), size: r * 0.18 + 0.5, size1: r * 0.35 + 1, color: c2, alpha: 0.22, glow, floor: at.y });
    }
  });
  return { stop: () => { dead = true; hs.forEach((h) => h.stop(0.6)); } };
}

/** Electrified ground/water patch. */
export function shockField(fx: Fx, g: Vec3, r: number, life: number, pal: Palette = VOLT) {
  const h = fx.decal('electric', g, r, { color: pal.main, life, power: 3, fadeOut: 0.4 });
  const l = fx.light(V(g.x, g.y + 3, g.z), pal.main, 1.5, r * 3, Infinity);
  const base = l?.intensity ?? 0;
  let dead = false;
  fx.run((dt, t) => {
    if (dead || t > life) { l?.release(); return false; }
    if (l) l.intensity = base * rnd(0.3, 1.3);
    if (Math.random() < dt * (10 + r * 2)) {
      const a = rnd(0, 6.28), d = rnd(0.3, 1) * r, s = V(g.x + rnd(-0.3, 0.3) * r, g.y + 0.08, g.z + rnd(-0.3, 0.3) * r);
      const e = V(g.x + Math.cos(a) * d, g.y + 0.08, g.z + Math.sin(a) * d);
      fx.bolt(s, e, { color: pal.main, width: 0.16 + r * 0.02, life: 0.16, flat: true, jag: 0.22, branches: 3 });
      if (Math.random() < 0.4) fx.sparks(e, pal.main, 4, 6);
    }
  });
  return { stop: () => { dead = true; h.stop(); } };
}

export interface Orb { pos: Vec3; stop(): void }
/** Moving projectile visual; caller moves `pos`. */
export function orb(fx: Fx, p: Vec3, r: number, pal: Palette = GAMMA, style: 'plasma' | 'rad' | 'dark' = 'rad'): Orb {
  const pos = p.clone(); let alive = true;
  const f = (h: Handle) => { h.pos.copy(pos); };
  const hs = [fx.shell(style === 'dark' ? 'dark' : 'orb', pos, r, { color: pal.main, color2: pal.hot, life: Infinity, power: style === 'dark' ? 1.5 : 2.4, update: f, spin: 3 })];
  if (style !== 'plasma') hs.push(fx.shell('aura', pos, r * 1.7, { color: pal.deep, color2: pal.main, life: Infinity, power: 1.6, update: f, spin: -2, disp: 0.25 }));
  const tr = fx.trail(() => (alive ? pos : null), pal.main, r * 0.9, 20, 2);
  const l = fx.light(pos, pal.main, 1.5 + r, 12 + r * 8, Infinity);
  const c = col(pal.main), sm = col(pal.smoke), gl = c.clone().multiplyScalar(1.2);
  if (style === 'plasma') fx.crackle(() => (alive ? pos : null), r * 1.7, Infinity, pal.main, 40, 0.05 + r * 0.07);
  let hz = 0;
  fx.run((dt) => {
    if (!alive) return false;
    l?.position.copy(pos);
    if ((hz -= dt) <= 0) { hz = 0.4; fx.haze(pos, r * 3, 0.5, 0.8, pos); }
    fx.emit({ kind: 'glow', p: pos, life: Math.max(0.034, dt * 1.01), size: r * (style === 'dark' ? 3 : 4.5), color: c, intensity: style === 'dark' ? 0.4 : 1 });
    for (let i = fx.n(dt * 50); i > 0; i--) {
      const q = randDir().multiplyScalar(r * 0.8).add(pos);
      if (style === 'plasma') fx.emit({ kind: 'spark', p: q, v: randDir().multiplyScalar(7), life: rnd(0.2, 0.5), size: 0.025, color: c, intensity: 8, drag: 2, gravity: 6 });
      else if (Math.random() < 0.6) fx.emit({ kind: 'ember', p: q, v: randDir().multiplyScalar(1.5), life: rnd(0.4, 1), size: 0.03 + r * 0.04, color: c, intensity: 6 });
      else fx.emit({ kind: 'smoke', p: q, v: randDir().multiplyScalar(0.8), life: rnd(0.6, 1.2), size: r * 0.8, size1: r * 1.8, color: sm, alpha: style === 'dark' ? 0.5 : 0.25, glow: gl });
    }
  });
  return { pos, stop: () => { if (!alive) return; alive = false; hs.forEach((h) => h.stop(0.08)); tr.stop(); l?.release(); } };
}

/** Sustained layered beam. */
export function beamFx(fx: Fx, a: Vec3, b: Vec3, r: number, pal: Palette = GAMMA, electric = false) {
  const A = a.clone(), B = b.clone(); let alive = true; let t = 0;
  const k0 = 0.8;
  const layers: [Handle, number][] = electric ? [] : [
    [fx.beam(A, B, r * 0.5, { color: pal.hot, color2: 0xffffff, life: Infinity, power: 3 * k0 }), 0.5],
    [fx.beam(A, B, r * 1.1, { color: pal.main, color2: pal.hot, life: Infinity, power: 2 * k0 }), 1.1],
    [fx.beam(A, B, r * 2.2, { color: pal.deep, color2: pal.main, life: Infinity, power: 0.3 * k0 }), 2.2],
  ];
  const l = fx.light(B, pal.main, 3 + r * 2, 15 + r * 10, Infinity);
  const l2 = fx.light(A, pal.main, 0.6, 8, Infinity);
  if (electric) for (let i = 0; i < 3; i++) fx.bolt(A, B, { color: i ? pal.main : pal.hot, width: Math.min(0.8, r * (i ? 0.3 : 0.7)), life: Infinity, jag: i ? 0.04 + i * 0.015 : 0.015, branches: i ? 2 : 4, intensity: 3, restrike: 0.05, follow: () => (alive ? [A, B] : null) });
  const c = col(pal.main), hot = col(pal.hot);
  let tick = 0;
  fx.run((dt) => {
    if (!alive) return false;
    t += dt; l?.position.copy(B); l2?.position.copy(A);
    const w = 1 + Math.sin(t * 47) * 0.06 + rnd(-0.04, 0.04);
    for (const [h, k] of layers) setBeam(h, A, B, r * k * w);
    const life = Math.max(0.034, dt * 1.01);
    fx.emit({ kind: 'glow', p: B, life, size: Math.min(4, r * 5), color: c, intensity: 1 });
    fx.emit({ kind: 'glow', p: A, life, size: r * 2.5, color: hot, intensity: 0.8 });
    const back = V().subVectors(A, B).normalize();
    fx.sparks(B, pal.main, 4, 16, back);
    if ((tick -= dt) <= 0) {
      tick = 0.1;
      if (!electric || Math.random() < 0.3) fx.emit({ kind: 'fire', p: B, v: randDir().add(back).multiplyScalar(5), life: 0.45, size: Math.min(2, r * 1.2 + 0.3), size1: Math.min(4, r * 2.5 + 0.6), color: electric ? col(0xffa060) : c, intensity: 1.2, drag: 2 });
      fx.distort(B, r * 6 + 1, 0.5, 0.4);
      const len = A.distanceTo(B);
      fx.emit({ kind: 'streak', p: A.clone().addScaledVector(back, -rnd(0, len * 0.7)).add(randDir().multiplyScalar(r)), v: back.clone().multiplyScalar(-60), life: 0.25, size: 0.03, color: hot, intensity: 6 });
    }
  });
  return { set: (na: Vec3, nb: Vec3) => { A.copy(na); B.copy(nb); }, stop: () => { if (!alive) return; alive = false; layers.forEach(([h]) => h.stop(0.15)); l?.release(); l2?.release(); } };
}

/** Charge gathering at a point. */
export function chargeUp(fx: Fx, get: () => Vec3, r: number, dur: number, pal: Palette = GAMMA) {
  const c = col(pal.main);
  const h = fx.shell('orb', get(), r * 0.05, { color: pal.main, color2: pal.hot, life: dur, fadeOut: 0.05, power: 2.5, update: (h, _, k) => { h.pos.copy(get()); h.obj.scale.setScalar(r * (0.04 + 0.16 * k * k)); } });
  fx.run((dt, t) => {
    if (t > dur || !h.alive && t > 0.1) return false;
    const p = get();
    fx.emit({ kind: 'glow', p, life: Math.max(0.034, dt * 1.01), size: r * (0.4 + t / dur), color: c, intensity: 1.5 });
    fx.burst(p, { kind: 'streak', count: 1 + dt * 60, color: pal.hot, inward: true, spread: r * 1.3, life: 0.25, size: 0.015 + r * 0.006, intensity: 6 });
  });
  return h;
}

/** Radial burst along the ground. */
export function nova(fx: Fx, g: Vec3, r: number, pal: Palette = GAMMA) {
  const c = V(g.x, g.y + 1.2, g.z);
  fx.flash(c, pal.hot, r * 0.5, 0.3, 3);
  fx.flash(c, pal.main, r, 0.5, 1);
  fx.distort(c, r * 1.2, 1.4, 0.7);
  fx.shell('shock', g, r * 0.2, { color: pal.main, color2: pal.hot, half: true, grow: 5, life: 0.6, power: 2 });
  fx.decal('ring', g, r * 1.15, { color: pal.main, color2: pal.hot, life: 0.7, power: 1.5 });
  fx.burst(c, { kind: 'streak', count: 40 + r * 2, color: pal.hot, flat: true, speed: [r * 2, r * 4.5], life: [0.3, 0.6], size: 0.04, intensity: 7, drag: 2 });
  const gl = col(pal.main).clone().multiplyScalar(1.5), dustC = col(0x7d746a);
  for (let i = 0, n = fx.n(18 + r); i < n; i++) {
    const a = (i / n) * 6.283 + rnd(-0.1, 0.1), d = V(Math.cos(a), 0.05, Math.sin(a));
    fx.emit({ kind: 'smoke', p: g.clone().addScaledVector(d, 1).setY(g.y + 0.6), v: d.multiplyScalar(r * rnd(2, 3)), drag: 2.6, life: rnd(1.2, 2.2), size: r * 0.06 + 0.4, size1: r * 0.2 + 1, color: dustC, alpha: 0.45, glow: i % 4 === 0 ? gl : undefined, floor: g.y });
  }
  if (pal === VOLT || col(pal.main).b > col(pal.main).r) for (let i = 0; i < 12; i++) { const a = (i / 12) * 6.283 + rnd(0, 0.4); fx.bolt(V(g.x, g.y + 0.3, g.z), V(g.x + Math.cos(a) * r, g.y + 0.1, g.z + Math.sin(a) * r), { color: pal.main, width: 0.25, life: 0.4, flat: true, grow: 0.15, branches: 3, jag: 0.15 }); }
  fx.rubble(g, 10 + r, 10 + r * 0.5, 0.15);
  fx.light(c, pal.main, 4, r * 3, 0.6);
  fx.sfx?.shockwave(c, 0.6, 0.6, r);
}

/** Energy coming off a body. */
export function aura(fx: Fx, get: () => Vec3 | null, height: number, life: number, pal: Palette, electric: boolean, strength = 1) {
  let dead = false; const c = col(pal.main), sm = col(pal.smoke), gl = c.clone().multiplyScalar(0.8);
  const w = height * 0.22;
  fx.run((dt, t) => {
    const p = get(); if (!p || dead || t > life) return false;
    if (electric && Math.random() < dt * 12 * strength) {
      const a = V(p.x + rnd(-w, w), p.y + rnd(0.2, height), p.z + rnd(-w, w));
      const b = Math.random() < 0.3 ? V(p.x + rnd(-1.5, 1.5) * height * 0.6, p.y, p.z + rnd(-1.5, 1.5) * height * 0.6) : V(p.x + rnd(-w, w) * 1.5, p.y + rnd(0.1, height), p.z + rnd(-w, w) * 1.5);
      fx.bolt(a, b, { color: pal.main, width: 0.06, life: rnd(0.06, 0.14), jag: 0.3, branches: 2 });
    }
    for (let i = fx.n(dt * (electric ? 8 : 16) * strength); i > 0; i--) {
      const q = V(p.x + rnd(-w, w), p.y + rnd(0.2, height), p.z + rnd(-w, w));
      if (electric || Math.random() < 0.6) fx.emit({ kind: 'ember', p: q, v: V(0, rnd(0.6, 1.8), 0), life: rnd(0.6, 1.4), size: 0.025 + height * 0.008, color: c, intensity: 6 });
      else fx.emit({ kind: 'smoke', p: q, v: V(0, rnd(0.8, 1.6), 0), life: rnd(0.8, 1.5), size: height * 0.15, size1: height * 0.4, color: sm, alpha: 0.18, glow: gl });
    }
  });
  return { stop: () => { dead = true; } };
}

/** Turbulent filaments shed along a path. */
export function helix(fx: Fx, a: Vec3, b: Vec3, r: number, life: number, color: Col, _turns = 4, strands = 2) {
  for (let i = 0; i < strands + 1; i++) fx.bolt(a, b, { color, width: r * 0.3, life, jag: Math.min(0.2, (r * 2) / Math.max(1, a.distanceTo(b))), branches: 1, intensity: 2 });
}
