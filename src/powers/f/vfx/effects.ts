import * as THREE from 'three';
import type { Vec3 } from '@/contracts';
import { SIM, type Sim } from './sims';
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
    fx.light(V(g.x, g.y + 6, g.z), pal.main, 2 + s, 30 + 6 * s, 0.4);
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

/** Nuclear detonation and mushroom cloud. r ~ cap radius. `pal` only tints the selective inner glow. */
export function mushroom(fx: Fx, g: Vec3, r: number, pal: Palette = GAMMA, life = 10) {
  const H = r * 2.4, c = V(g.x, g.y + r * 0.35, g.z);
  const accent = col(pal.main).clone(); { const m = Math.max(accent.r, accent.g, accent.b, 1e-3); accent.multiplyScalar(1 / m); accent.lerp(accent.clone().multiply(accent), 0.5); }
  const T = Math.min(1, r / 8) * 0.6 + 0.4; // small previews play faster
  const q = Math.max(0.45, fx.scale);

  // flash and blinding core
  fx.flash(c, 0xffffff, r * 6, 0.7 * T, 10);
  fx.emit({ kind: 'glow', p: c, life: 0.7 * T, size: r * 2.5, size1: r * 3.2, color: col(0xfff0d8), intensity: 5 });
  fx.emit({ kind: 'flare', p: c, life: 0.5 * T, size: r * 4, size1: r * 5, color: col(0xfff4e0), intensity: 3 });
  fx.light(V(g.x, g.y + r * 0.8, g.z), 0xfff0dc, 5, r * 8, 1.0);
  fx.light(V(g.x, g.y + r, g.z), 0xff8a40, 3, r * 5, 3 * T);
  fx.after(1.5 * T, () => fx.light(V(g.x, g.y + r * 0.4, g.z), accent, 2.5, r * 4, life * 0.6));

  // pressure wave
  fx.distort(c, r * 6, 2.2, 1.3 * T);
  fx.after(0.25 * T, () => fx.distort(c, r * 4, 1.2, 1.2 * T));
  fx.sfx?.shockwave(c, 2, 1.4, r * 5);
  // dust kicked up by the advancing front
  for (let i = 0; i < 6; i++) fx.after((0.1 + i * 0.12) * T, () => {
    const d = r * (1 + i * 0.7), n = Math.round(10 + i * 3);
    for (let j = 0; j < n; j++) { const a = (j / n) * 6.283 + rnd(0, 0.3); fx.emit({ kind: 'smoke', p: V(g.x + Math.cos(a) * d, g.y + r * 0.1, g.z + Math.sin(a) * d), v: V(Math.cos(a) * r * 1.5, r * 0.3, Math.sin(a) * r * 1.5), drag: 2.5, life: rnd(1.2, 2.2), size: r * 0.2, size1: r * 0.5, color: col(0x8a7c6c), alpha: 0.4, floor: g.y }); }
  });
  fx.decal('ring', g, r * 6, { color: 0xffc890, color2: 0xffffff, life: 1.5 * T, power: 1.5 });
  fx.decal('scorch', g, r * 2.6, { color: 0xff7a30, color2: 0xffd090, life: life + 8, power: 3, fadeOut: 5 });

  const rise = (t: number) => { const x = Math.min(1, t / (life * 0.5)); return 1 - Math.pow(1 - x, 2.4); };
  const capY = (t: number) => g.y + r * 0.45 + H * rise(t);
  const capS = (t: number) => r * (0.45 + 0.55 * (1 - Math.exp(-t / (life * 0.22))));
  const pop = (t: number) => 0.25 + 0.75 * (1 - Math.exp(-t * 7 / T));

  type Part = { s: Partial<Sim> & { pos: Vec3 }; f: (s: Sim, t: number) => void };
  const parts: Part[] = [];
  const add = (s: Partial<Sim>, f: Part['f']) => parts.push({ s: { pos: g.clone(), fire: accent, ...s }, f });
  const soot = (k = 1) => new THREE.Color(0.13 * k, 0.115 * k, 0.105 * k);
  const dustC = new THREE.Color(0.2, 0.175, 0.15);

  // initial fireball
  for (let i = 0; i < 7; i++) {
    const d = randDir(); d.y = Math.abs(d.y) * 0.8; const k = i ? rnd(0.5, 0.8) : 1, dl = i * 0.03;
    add({ sheet: i % 2 ? SIM.blast2 : SIM.blast, tint: soot(), mix: i === 3 ? 0.8 : 0.12, heat: 1.6 }, (s, t) => {
      const u = Math.max(0, t - dl) / (2.6 * T);
      s.pos.copy(c).addScaledVector(d, r * 0.55 * pop(t) * (i ? 1 : 0)); s.pos.y += r * 0.8 * u;
      s.size = r * 1.1 * k * pop(t) * (1 + u * 0.4); s.frame = 1 + u * 22; s.alpha = u < 1 ? 1 - Math.max(0, u - 0.7) / 0.3 : 0;
    });
  }
  // rolling toroidal cap
  const ring = Math.round(26 * q) + 6;
  for (let i = 0; i < ring; i++) {
    const a = (i / ring) * Math.PI * 2 + rnd(-0.1, 0.1), ph = rnd(0, 6.28), sz = rnd(0.5, 0.7), hot = i % 9 === 0, dl = rnd(0, 0.25);
    const cool = rnd(1.6, 3.4);
    add({ sheet: hot ? SIM.blast2 : SIM.blast, tint: soot(rnd(0.7, 1.3)), mix: hot ? 1 : 0, heat: hot ? 0.8 : 1.2 }, (s, t) => {
      const S = capS(t) * pop(t), roll = ph + t * 0.9, aa = a + t * 0.05;
      const rad = S * (1.0 + 0.28 * Math.cos(roll));
      s.pos.set(g.x + Math.cos(aa) * rad, capY(t) + S * 0.25 * Math.sin(roll), g.z + Math.sin(aa) * rad);
      s.size = S * sz * 1.1;
      s.frame = hot ? 5 + 4 * Math.min(1, t / life) + Math.sin(t * 2 + ph) : 2 + 17 * (1 - Math.exp(-t / (cool * T)));
      s.alpha = Math.min(1, Math.max(0, (t - dl) * 4));
      s.rot += 0.002;
    });
  }
  // dome
  const dome = Math.round(12 * q) + 4;
  for (let i = 0; i < dome; i++) {
    const a = i * 2.4, f = (i + 0.5) / dome, sz = rnd(0.6, 0.85), cool = rnd(1.2, 2.4);
    add({ sheet: SIM.blast, tint: soot(rnd(0.9, 1.4)), mix: 0, heat: 1.1 }, (s, t) => {
      const S = capS(t) * pop(t), rad = S * f * 0.95;
      s.pos.set(g.x + Math.cos(a) * rad, capY(t) + S * (0.5 - f * f * 0.4), g.z + Math.sin(a) * rad);
      s.size = S * sz; s.frame = 2 + 17 * (1 - Math.exp(-t / (cool * T))); s.alpha = Math.min(1, t * 3);
    });
  }
  // glowing heart under the cap
  for (let i = 0; i < 4; i++) {
    const a = i * 1.57;
    add({ sheet: SIM.blast2, tint: soot(0.8), mix: 1, heat: 1.0 }, (s, t) => {
      const S = capS(t) * pop(t);
      s.pos.set(g.x + Math.cos(a) * S * 0.3, capY(t) - S * 0.28, g.z + Math.sin(a) * S * 0.3);
      s.size = S * 0.7; s.frame = 4 + 5 * Math.min(1, t / life); s.alpha = Math.min(1, t * 2) * 0.95;
    });
  }
  // stem: smoke drawn upward
  const stem = Math.round(30 * q) + 12;
  for (let i = 0; i < stem; i++) {
    const f0 = i / stem, a = rnd(0, 6.28), hot = f0 < 0.25 && i % 3 === 0, j = rnd(0.85, 1.2);
    add({ sheet: hot ? SIM.blast : SIM.smoke, tint: soot(hot ? 1 : rnd(1, 1.6)), mix: hot ? 0.85 : 0, stretch: 1.25, rot: rnd(-0.4, 0.4) }, (s, t) => {
      const f = (f0 + t * 0.06) % 1, top = capY(t) - g.y;
      const w = r * (0.55 - 0.3 * Math.sin(Math.min(1, f * 1.05) * Math.PI)) * j * (0.6 + 0.4 * rise(t));
      s.pos.set(g.x + Math.cos(a + t * 0.3) * w * 0.35, g.y + top * f * 0.95, g.z + Math.sin(a + t * 0.3) * w * 0.35);
      s.size = w * 1.8;
      s.frame = hot ? 8 + 4 * Math.min(1, t / life) : 8 + 8 * Math.min(1, t / life);
      s.alpha = Math.min(1, Math.max(0, t - 0.3 * T) * 1.5) * Math.min(1, f * 8, (1 - f) * 6);
    });
  }
  // base surge racing outward
  const surge = Math.round(34 * q) + 8;
  for (let i = 0; i < surge; i++) {
    const a = (i / surge) * Math.PI * 2 + rnd(-0.08, 0.08), reach = rnd(2.4, 3.8), sz = rnd(0.35, 0.55), inner = i % 3 === 0;
    add({ sheet: SIM.dusty, heat: 0, tint: dustC.clone().multiplyScalar(rnd(0.8, 1.3)), stretch: 0.55, rot: rnd(-0.5, 0.5) }, (s, t) => {
      const u = 1 - Math.exp(-t / (0.9 * T + (inner ? 1 : 0)));
      const d = r * (0.4 + (inner ? 0.9 : reach) * u);
      s.size = r * sz * (0.6 + u * 1.2);
      s.pos.set(g.x + Math.cos(a) * d, g.y + s.size * 0.2, g.z + Math.sin(a) * d);
      s.frame = 10 + 10 * Math.min(1, t / (life * 0.7)); s.alpha = Math.min(1, t * 5) * (inner ? 0.85 : 0.6 * (1 - Math.min(1, t / (life * 0.5))));
    });
  }
  // condensation skirt
  for (let i = 0; i < 14 * q + 4; i++) {
    const a = (i / (14 * q + 4)) * Math.PI * 2;
    add({ sheet: SIM.dusty, heat: 0, tint: new THREE.Color(0.7, 0.7, 0.72), stretch: 0.4, rot: 0 }, (s, t) => {
      const u = (t - 0.5 * T) / (2.5 * T), d = r * (0.8 + 1.6 * Math.max(0, u));
      s.pos.set(g.x + Math.cos(a) * d, g.y + H * 0.55, g.z + Math.sin(a) * d); s.size = r * (0.5 + Math.max(0, u) * 0.5);
      s.frame = 12 + 8 * Math.max(0, Math.min(1, u)); s.alpha = u > 0 && u < 1 ? Math.sin(u * Math.PI) * 0.35 : 0;
    });
  }
  fx.simGroup(g, life, parts.map((p) => p.s), (s, i, t) => parts[i].f(s, t), Math.min(3.5, life * 0.35));

  // ejecta
  const sc = Math.max(0.15, r / 12);
  fx.burst(c, { kind: 'streak', count: 120, color: 0xffc890, speed: [r * 3, r * 9], life: [0.5, 1.6], size: 0.1 * sc + 0.02, intensity: 10, drag: 1.2, gravity: 9 * sc, up: 0.5 });
  fx.burst(c, { kind: 'ember', count: 80, color: accent, speed: [r * 0.5, r * 2.5], life: [2, 5], size: 0.12 * sc + 0.02, intensity: 7, gravity: -1.5 * sc, spread: r, up: 0.6 });
  fx.rubble(g, 60, (18 + r * 0.6) * Math.min(1, sc * 1.5), 0.1 + r * 0.012);
  fx.haze(V(g.x, g.y + r, g.z), r * 2.5, 1, 5);
  fx.run((dt, t) => {
    if (t > life * 0.55) return false;
    if (t > 0.6 && Math.random() < dt * 5) {
      const S = capS(t), o = V(g.x, capY(t), g.z), a = randDir().multiplyScalar(S); a.y *= 0.4;
      const b = randDir().multiplyScalar(S * 1.15); b.y = -Math.abs(b.y) * 0.8;
      fx.bolt(o.clone().add(a), o.clone().add(b), { color: accent, width: r * 0.035, life: 0.18, branches: 4 });
    }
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
    puffs.push(fx.cloud(p, s, { color: pal.main, color2: i % 3 ? 0x6a6e78 : 0x80848e, life, fadeIn: 1.5, fadeOut: 2, dark: 0.85, power: 0,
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
  const hs = [fx.decal('zone', at, r, { color: pal.main, color2: pal.hot, life, power: r > 12 ? 1.4 : 3, fadeIn: 0.5, fadeOut: 1.5, update: upd })];
  const l = fx.light(V(at.x, at.y + 3, at.z), pal.main, 1.2, r * 2.5, Infinity);
  let dead = false; const c1 = col(pal.main), c2 = col(pal.smoke).clone().lerp(new THREE.Color(0.3, 0.3, 0.3), 0.5), glow = c1.clone().multiplyScalar(1.8);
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
      else if (roll < 0.8) fx.emit({ kind: 'wisp', p: p.setY(p.y + 0.5), v: V(0, rnd(0.4, 1.2), 0), life: rnd(1.5, 2.5), size: r * 0.15 + 0.4, size1: r * 0.3 + 0.8, color: c1, intensity: 1.4 });
      else fx.emit({ kind: 'smoke', p: p.setY(p.y + 0.4), v: V(rnd(-0.4, 0.4), rnd(0.3, 0.8), rnd(-0.4, 0.4)), life: rnd(2.5, 4), size: r * 0.18 + 0.5, size1: r * 0.35 + 1, color: c2, alpha: 0.3, glow, floor: at.y });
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
  const hs = [fx.shell(style === 'dark' ? 'dark' : 'orb', pos, r, { color: pal.main, color2: pal.hot, life: Infinity, power: style === 'dark' ? 1.5 : 3.2, update: f, spin: 3 })];
  if (style !== 'plasma') hs.push(fx.shell('aura', pos, r * 1.7, { color: pal.deep, color2: pal.main, life: Infinity, power: 1.6, update: f, spin: -2, disp: 0.25 }));
  const tr = fx.trail(() => (alive ? pos : null), pal.main, r * 0.9, 20, 2);
  const l = fx.light(pos, pal.main, 1 + r, 10 + r * 6, Infinity);
  const c = col(pal.main), sm = col(pal.smoke), gl = c.clone().multiplyScalar(1.2);
  if (style === 'plasma') fx.crackle(() => (alive ? pos : null), r * 1.7, Infinity, pal.main, 40, 0.05 + r * 0.07);
  let hz = 0;
  fx.run((dt) => {
    if (!alive) return false;
    l?.position.copy(pos);
    if ((hz -= dt) <= 0) { hz = 0.4; fx.haze(pos, r * 3, 0.5, 0.8, pos); }
    fx.emit({ kind: 'glow', p: pos, life: Math.max(0.034, dt * 1.01), size: r * (style === 'dark' ? 3 : 4.5), color: c, intensity: style === 'dark' ? 0.4 : 1.5 });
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
  const k0 = 1.1;
  const layers: [Handle, number][] = electric ? [] : [
    [fx.beam(A, B, r * 0.35, { color: pal.hot, color2: 0xffffff, life: Infinity, power: 2.2 * k0 }), 0.35],
    [fx.beam(A, B, r * 1.1, { color: pal.deep, color2: pal.main, life: Infinity, power: 1.8 * k0 }), 1.1],
    [fx.beam(A, B, r * 2.2, { color: pal.deep, color2: pal.main, life: Infinity, power: 0.3 * k0 }), 2.2],
  ];
  const l = fx.light(B, pal.main, 3 + r * 2, 15 + r * 10, Infinity);
  const l2 = fx.light(A, pal.main, 0.2, 6, Infinity);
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
  fx.rubble(g, 6 + r * 0.5, 8 + r * 0.3, 0.12);
  fx.light(V(g.x, g.y + 3, g.z), pal.main, 2, Math.min(25, r * 2), 0.5);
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
